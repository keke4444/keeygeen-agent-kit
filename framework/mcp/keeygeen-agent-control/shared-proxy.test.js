import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { createSharedProxy } from './shared-proxy.js';

const TOKEN = 'test-loopback-proxy-token-123456';
const KEY = 'host-only-upstream-key-must-not-leak';
async function mockUpstream(t, handler) {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    let bytes = ''; for await (const c of req) bytes += c;
    let body; try { body = JSON.parse(bytes); } catch { body = bytes; }
    calls.push({ path: req.url, headers: req.headers, body });
    await handler(req, res, body);
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise(done => { server.closeAllConnections?.(); server.close(done); }));
  return { calls, baseURL: 'http://127.0.0.1:' + server.address().port + '/v1' };
}
async function gateway(t, options = {}) {
  const proxy = await createSharedProxy({ token: TOKEN, resolve: async () => ({ source: 'custom', model: 'configured-model', protocol: 'openai-completions', maxTokens: 256, ...options.config }), ...options });
  t.after(() => proxy.close()); return proxy;
}
function json(res, body, status = 200) { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); }
async function call(proxy, endpoint, body, extra = {}) {
  return fetch(proxy.baseURL + endpoint, { method: 'POST', headers: { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json', ...extra }, body: JSON.stringify(body) });
}
const chat = (content = 'OK', calls = []) => ({ id: 'chat-upstream', object: 'chat.completion', created: 1, model: 'upstream-model', choices: [{ index: 0, message: { role: 'assistant', content, ...(calls.length ? { tool_calls: calls } : {}) }, finish_reason: calls.length ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 } });
const fnCall = { id: 'call-17', type: 'function', function: { name: 'read_status', arguments: '{"id":"task-1"}' } };
const responses = (content = 'OK', calls = []) => ({ id: 'resp-upstream', object: 'response', model: 'upstream-model', created_at: 2, status: 'completed', output: [...(content ? [{ type: 'message', id: 'msg-1', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: content, annotations: [] }] }] : []), ...calls], usage: { input_tokens: 5, output_tokens: 3, total_tokens: 8 } });

// Real HTTP mocks exercise the same protocol paths and request bodies used by CLIs.
test('same-protocol Chat forces Host model/token limit and never forwards client credentials', async t => {
  const up = await mockUpstream(t, (_req, res) => json(res, chat()));
  const proxy = await gateway(t, { config: { baseURL: up.baseURL, apiKey: KEY } });
  const response = await call(proxy, '/chat/completions', { model: 'client-model', max_tokens: 999999, max_output_tokens: 12, messages: [{ role: 'user', content: 'hello' }], api_key: 'client-key', base_url: 'http://untrusted' });
  assert.equal(response.status, 200); assert.equal((await response.json()).choices[0].message.content, 'OK');
  const request = up.calls[0]; assert.equal(request.path, '/v1/chat/completions'); assert.equal(request.headers.authorization, 'Bearer ' + KEY);
  assert.equal(request.body.model, 'configured-model'); assert.equal(request.body.max_tokens, 256); assert.equal(request.body.max_output_tokens, undefined); assert.equal(request.body.api_key, undefined); assert.equal(request.body.base_url, undefined);
  assert.equal(proxy.address.address, '127.0.0.1');
  const stats = proxy.stats(); assert.equal(stats.requests, 1); assert.equal(stats.lastRequest.status, 200); assert.equal(stats.lastRequest.model, 'configured-model');
  assert.doesNotMatch(JSON.stringify(stats), new RegExp(KEY + '|hello|client-key'));
  stats.lastRequest.model = 'mutated'; assert.equal(proxy.stats().lastRequest.model, 'configured-model'); assert.equal(proxy.contextWindowEnforced, false);
});

test('Chat max_completion_tokens also uses configured limit instead of client value', async t => {
  const up = await mockUpstream(t, (_req, res) => json(res, chat()));
  const proxy = await gateway(t, { config: { baseURL: up.baseURL, maxTokens: 77 } });
  assert.equal((await call(proxy, '/chat/completions', { messages: [], max_completion_tokens: 9999, max_tokens: 9999 })).status, 200);
  assert.equal(up.calls[0].body.max_completion_tokens, 77); assert.equal(up.calls[0].body.max_tokens, undefined);
});

test('same-protocol Responses JSON and SSE retain native wire format', async t => {
  const wire = 'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"yes"}\n\nevent: response.completed\ndata: {"type":"response.completed"}\n\n';
  const up = await mockUpstream(t, (_req, res, body) => { if (body.stream) { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end(wire); } else json(res, responses()); });
  const proxy = await gateway(t, { config: { protocol: 'openai-responses', baseURL: up.baseURL, maxTokens: 81 } });
  const r1 = await call(proxy, '/responses', { input: 'hello', model: 'wrong', max_output_tokens: 900 }); assert.equal(r1.status, 200); assert.equal((await r1.json()).id, 'resp-upstream');
  const r2 = await call(proxy, '/responses', { input: 'hello', stream: true }); assert.equal(await r2.text(), wire);
  assert.equal(up.calls[0].body.model, 'configured-model'); assert.equal(up.calls[0].body.max_output_tokens, 81); assert.equal(up.calls[1].body.stream, true);
});

test('same-protocol Chat SSE passes content/tool frames through without buffering conversion', async t => {
  const wire = 'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call-1","type":"function","function":{"name":"run","arguments":"{}"}}]}}]}\n\ndata: [DONE]\n\n';
  const up = await mockUpstream(t, (_req, res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end(wire); });
  const proxy = await gateway(t, { config: { baseURL: up.baseURL } });
  const response = await call(proxy, '/chat/completions', { messages: [], stream: true }); assert.equal(await response.text(), wire);
});

test('Responses client converts full function-call history to Chat and maps result/tool IDs back', async t => {
  const up = await mockUpstream(t, (_req, res) => json(res, chat('Answer', [fnCall])));
  const proxy = await gateway(t, { config: { baseURL: up.baseURL } });
  const response = await call(proxy, '/responses', { model: 'ignored', instructions: 'be exact', input: [{ role: 'user', content: [{ type: 'input_text', text: 'go' }] }, { type: 'function_call', call_id: 'prior-call', name: 'prior', arguments: '{"x":1}' }, { type: 'function_call_output', call_id: 'prior-call', output: 'prior-result' }], tools: [{ type: 'function', name: 'read_status', description: 'state', parameters: { type: 'object' } }], tool_choice: { type: 'function', name: 'read_status' }, max_output_tokens: 999 });
  assert.equal(response.status, 200); const result = await response.json();
  assert.equal(up.calls[0].path, '/v1/chat/completions'); assert.equal(up.calls[0].body.stream, false);
  assert.deepEqual(up.calls[0].body.messages[0], { role: 'system', content: 'be exact' });
  assert.equal(up.calls[0].body.messages[2].tool_calls[0].id, 'prior-call'); assert.equal(up.calls[0].body.messages[3].tool_call_id, 'prior-call');
  assert.equal(up.calls[0].body.tools[0].function.name, 'read_status'); assert.equal(up.calls[0].body.tool_choice.function.name, 'read_status');
  assert.equal(result.output.find(o => o.type === 'function_call').call_id, 'call-17'); assert.equal(result.output.find(o => o.type === 'function_call').arguments, fnCall.function.arguments);
  assert.equal(result.output[0].content[0].text, 'Answer'); assert.equal(result.usage.input_tokens, 4);
});

test('Chat client converts function calls/tool results to Responses input and preserves response calls', async t => {
  const outputCall = { type: 'function_call', id: 'fc-9', call_id: 'up-call', name: 'next', arguments: '{"n":2}', status: 'completed' };
  const up = await mockUpstream(t, (_req, res) => json(res, responses('', [outputCall])));
  const proxy = await gateway(t, { config: { protocol: 'responses', baseURL: up.baseURL } });
  const response = await call(proxy, '/chat/completions', { messages: [{ role: 'user', content: 'go' }, { role: 'assistant', content: null, tool_calls: [fnCall] }, { role: 'tool', tool_call_id: fnCall.id, content: 'done' }], tools: [{ type: 'function', function: { name: 'next', parameters: { type: 'object' } } }] });
  assert.equal(response.status, 200); const result = await response.json();
  assert.equal(up.calls[0].path, '/v1/responses'); assert.equal(up.calls[0].body.input[1].call_id, fnCall.id); assert.equal(up.calls[0].body.input[2].call_id, fnCall.id); assert.equal(up.calls[0].body.input[2].output, 'done');
  assert.equal(up.calls[0].body.tools[0].name, 'next'); assert.equal(result.choices[0].message.tool_calls[0].id, 'up-call'); assert.equal(result.choices[0].finish_reason, 'tool_calls');
});

test('cross-protocol streaming synthesizes Responses SSE with complete tool arguments and terminal response', async t => {
  const up = await mockUpstream(t, (_req, res) => json(res, chat('result', [fnCall])));
  const proxy = await gateway(t, { config: { baseURL: up.baseURL } });
  const r = await call(proxy, '/responses', { input: 'go', stream: true }); const wire = await r.text();
  assert.equal(up.calls[0].body.stream, false); assert.match(wire, /event: response.created/); assert.match(wire, /event: response.completed/); assert.match(wire, /response.function_call_arguments.delta/); assert.match(wire, /call-17/);
  const frames = wire.split('\n').filter(l => l.startsWith('data: ')).map(l => JSON.parse(l.slice(6)));
  assert.equal(frames.find(f => f.type === 'response.function_call_arguments.done').arguments, fnCall.function.arguments);
  assert.equal(frames.at(-1).response.output.find(o => o.type === 'function_call').call_id, 'call-17');
  assert.deepEqual(frames.map(f => f.sequence_number), frames.map((_, i) => i));
});

test('cross-protocol streaming synthesizes Chat SSE and [DONE] while preserving function calls', async t => {
  const up = await mockUpstream(t, (_req, res) => json(res, responses('reply', [{ type: 'function_call', id: 'fc', call_id: 'call-z', name: 'run', arguments: '{}' }])));
  const proxy = await gateway(t, { config: { protocol: 'openai-responses', baseURL: up.baseURL } });
  const response = await call(proxy, '/chat/completions', { messages: [], stream: true, stream_options: { include_usage: true } });
  const text = await response.text(); assert.match(text, /data: \[DONE\]/); assert.match(text, /"finish_reason":"tool_calls"/); assert.match(text, /"id":"call-z"/); assert.match(text, /"usage":/);
});

test('loopback authentication, Host/Origin fence, unsupported routes and methods reject before resolve', async t => {
  let resolved = 0; const proxy = await gateway(t, { resolve: async () => { resolved++; throw new Error('must not resolve'); } });
  assert.equal((await fetch(proxy.baseURL + '/responses', { method: 'POST', body: '{}' })).status, 401);
  assert.equal((await call(proxy, '/responses', {}, { Authorization: 'Bearer wrong' })).status, 401);
  assert.equal((await call(proxy, '/responses', {}, { Origin: 'https://evil.test' })).status, 403);
  const foreignHost = await new Promise((resolve, reject) => { const req = http.request({ host: '127.0.0.1', port: proxy.address.port, path: '/v1/responses', method: 'POST', headers: { Host: 'evil.test', Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json' } }, res => { res.resume(); res.on('end', () => resolve(res.statusCode)); }); req.on('error', reject); req.end('{}'); });
  assert.equal(foreignHost, 403);
  assert.equal((await call(proxy, '/missing', {})).status, 404);
  assert.equal((await fetch(proxy.baseURL + '/responses', { headers: { Authorization: 'Bearer ' + TOKEN } })).status, 405);
  assert.equal(resolved, 0);
});

test('body size and JSON validation stop malformed requests before model calls', async t => {
  let count = 0; const proxy = await gateway(t, { resolve: async () => { count++; throw new Error('must not resolve'); } });
  const bad = await fetch(proxy.baseURL + '/responses', { method: 'POST', headers: { Authorization: 'Bearer ' + TOKEN }, body: '{bad' }); assert.equal(bad.status, 400);
  const huge = await fetch(proxy.baseURL + '/responses', { method: 'POST', headers: { Authorization: 'Bearer ' + TOKEN }, body: 'x'.repeat(16 * 1024 * 1024 + 1) }); assert.equal(huge.status, 413);
  assert.equal(count, 0);
});

test('upstream errors/redirects never leak Host API key or upstream error body', async t => {
  const up = await mockUpstream(t, (_req, res) => json(res, { error: { message: KEY + ' private error detail' } }, 401));
  const proxy = await gateway(t, { config: { baseURL: up.baseURL, apiKey: KEY } });
  const r = await call(proxy, '/chat/completions', { messages: [] }); const text = await r.text(); assert.equal(r.status, 401); assert.doesNotMatch(text, new RegExp(KEY + '|private error detail')); assert.equal(proxy.stats().lastRequest.status, 401);
  let destinationCalls = 0;
  const redirectTarget = await mockUpstream(t, (_req, res) => { destinationCalls++; json(res, chat()); });
  const redirectSource = await mockUpstream(t, (_req, res) => { res.writeHead(302, { location: redirectTarget.baseURL + '/chat/completions' }); res.end(); });
  const redirectProxy = await gateway(t, { config: { baseURL: redirectSource.baseURL, apiKey: KEY } });
  const redirect = await call(redirectProxy, '/chat/completions', { messages: [] }); assert.equal(redirect.status, 502); assert.equal(destinationCalls, 0); assert.doesNotMatch(await redirect.text(), new RegExp(KEY));
});

test('timeout aborts upstream and close aborts active connections', async t => {
  const up = await mockUpstream(t, async (_req, _res) => {});
  const proxy = await gateway(t, { timeoutMs: 40, config: { baseURL: up.baseURL } });
  const response = await call(proxy, '/chat/completions', { messages: [] }); assert.equal(response.status, 504); assert.equal((await response.json()).error.code, 'UPSTREAM_TIMEOUT');
  const raw = await createSharedProxy({ token: TOKEN, timeoutMs: 10000, resolve: async () => ({ source: 'custom', model: 'm', protocol: 'chat', maxTokens: 2, baseURL: up.baseURL }) });
  const pending = call(raw, '/chat/completions', { messages: [] }).catch(e => e); await new Promise(done => setTimeout(done, 10)); await raw.close(); assert.ok((await pending) instanceof Error);
});

test('unsupported cross-protocol state and built-in tools fail explicitly without upstream calls', async t => {
  const up = await mockUpstream(t, (_req, res) => json(res, chat()));
  const proxy = await gateway(t, { config: { baseURL: up.baseURL } });
  const state = await call(proxy, '/responses', { previous_response_id: 'resp-old', input: 'new' }); assert.equal(state.status, 400); assert.equal((await state.json()).error.code, 'UNSUPPORTED_STATE');
  const tools = await call(proxy, '/responses', { input: 'go', tools: [{ type: 'web_search' }] }); assert.equal(tools.status, 400); assert.equal((await tools.json()).error.code, 'UNSUPPORTED_TOOL'); assert.equal(up.calls.length, 0);
});

test('source=dsh maps messages, tool schemas/results and output function calls without raw API credentials', async t => {
  const calls = [];
  const llm = { async *stream(options) { calls.push(options); yield { type: 'text-delta', index: 0, text: 'DSH ' }; yield { type: 'text-delta', index: 0, text: 'answer' }; yield { type: 'tool-call-delta', index: 1, id: 'dsh-call', name: 'read_status', argumentsDelta: '{"id":' }; yield { type: 'tool-call-delta', index: 1, id: 'dsh-call', argumentsDelta: '"t"}' }; yield { type: 'usage', usage: { inputTokens: 7, outputTokens: 4, totalTokens: 11 } }; yield { type: 'finish', reason: { kind: 'tool-calls' } }; } };
  const proxy = await gateway(t, { llm, resolve: async () => ({ source: 'dsh', provider: 'configured-provider', model: 'dsh-model', maxTokens: 33, contextWindow: 99999 }) });
  const r = await call(proxy, '/chat/completions', { model: 'wrong', max_tokens: 9999, messages: [{ role: 'system', content: 'system instruction' }, { role: 'user', content: 'task' }, { role: 'assistant', content: null, tool_calls: [fnCall] }, { role: 'tool', tool_call_id: fnCall.id, content: 'tool answer' }], tools: [{ type: 'function', function: { name: 'read_status', description: 'read', parameters: { type: 'object' } } }] });
  assert.equal(r.status, 200); const result = await r.json();
  assert.equal(calls[0].provider, 'configured-provider'); assert.equal(calls[0].model, 'dsh-model'); assert.equal(calls[0].maxTokens, 33); assert.equal(calls[0].system, 'system instruction'); assert.equal(calls[0].tools[0].name, 'read_status');
  assert.equal(calls[0].messages[1].content[0].type, 'tool-call'); assert.equal(calls[0].messages[2].toolCallId, fnCall.id);
  assert.equal(result.choices[0].message.content, 'DSH answer'); assert.equal(result.choices[0].message.tool_calls[0].function.arguments, '{"id":"t"}'); assert.equal(result.usage.total_tokens, 11); assert.doesNotMatch(JSON.stringify(calls), /apiKey|authorization/);
});

test('source=dsh supports Responses JSON/SSE and terminal block values override deltas', async t => {
  const llm = { async *stream() { yield { type: 'text-delta', index: 0, text: 'partial' }; yield { type: 'block-end', index: 0, block: { type: 'text', text: 'final text' } }; yield { type: 'block-end', index: 1, block: { type: 'tool-call', id: 'dsh-fn', name: 'run', arguments: '{}' } }; yield { type: 'finish', reason: { kind: 'stop' } }; } };
  const proxy = await gateway(t, { llm, resolve: async () => ({ source: 'dsh', provider: 'p', model: 'm', maxTokens: 8 }) });
  const jsonResult = await call(proxy, '/responses', { input: 'go' }); const output = await jsonResult.json(); assert.equal(output.output[0].content[0].text, 'final text'); assert.equal(output.output[1].call_id, 'dsh-fn');
  const streaming = await call(proxy, '/responses', { input: 'go', stream: true }); const text = await streaming.text(); assert.match(text, /event: response.completed/); assert.match(text, /dsh-fn/); assert.doesNotMatch(text, /partial/);
});

test('source=dsh with native credentials preserves strict Responses schema and never uses llm fallback', async t => {
  const schema = { type: 'json_schema', name: 'decision', strict: true, schema: { type: 'object', properties: { action: { type: 'string' } }, required: ['action'], additionalProperties: false } };
  const up = await mockUpstream(t, (_req, res) => json(res, responses('{"action":"done"}')));
  const proxy = await gateway(t, { llm: { stream: () => assert.fail('native DSH route must bypass llm fallback') }, resolve: async () => ({ source: 'dsh', provider: 'yun', model: 'chosen', protocol: 'openai-responses', baseURL: up.baseURL, apiKey: KEY, maxTokens: 88 }) });
  const r = await call(proxy, '/responses', { input: 'decide', text: { format: schema }, max_output_tokens: 9999 });
  assert.equal(r.status, 200); assert.deepEqual(up.calls[0].body.text.format, schema); assert.equal(up.calls[0].body.model, 'chosen'); assert.equal(up.calls[0].body.max_output_tokens, 88); assert.equal(proxy.stats().lastRequest.source, 'dsh'); assert.doesNotMatch(JSON.stringify(proxy.stats()), new RegExp(KEY));
});

test('source=dsh native Chat upstream converts Responses strict schema without dropping strict/schema/name', async t => {
  const schema = { type: 'json_schema', name: 'decision', strict: true, schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false } };
  const up = await mockUpstream(t, (_req, res) => json(res, chat('{"ok":true}')));
  const proxy = await gateway(t, { resolve: async () => ({ source: 'dsh', provider: 'custom', model: 'chosen', protocol: 'chat', baseURL: up.baseURL, apiKey: KEY, maxTokens: 44 }) });
  const r = await call(proxy, '/responses', { input: 'go', text: { format: schema } }); assert.equal(r.status, 200);
  assert.deepEqual(up.calls[0].body.response_format, { type: 'json_schema', json_schema: { name: 'decision', strict: true, schema: schema.schema } });
});

test('credential-free DSH fallback rejects strict schema for both protocols before model execution', async t => {
  let count = 0;
  const proxy = await gateway(t, { llm: { stream: () => { count++; assert.fail('must not call model for unsupported schema'); } }, resolve: async () => ({ source: 'dsh', provider: 'oauth-only', model: 'm', maxTokens: 20 }) });
  for (const [endpoint, body] of [['/responses', { input: 'go', text: { format: { type: 'json_schema', name: 'x', strict: true, schema: { type: 'object' } } } }], ['/chat/completions', { messages: [], response_format: { type: 'json_schema', json_schema: { name: 'x', strict: true, schema: { type: 'object' } } } }]]) {
    const r = await call(proxy, endpoint, body); assert.equal(r.status, 400); assert.equal((await r.json()).error.code, 'UNSUPPORTED_DSH_STRUCTURED_OUTPUT');
  }
  assert.equal(count, 0);
});

test('credential-free DSH json_object validates actual output rather than claiming schema enforcement', async t => {
  let output = '{"ok":true}', seen;
  const llm = { async *stream(options) { seen = options; yield { type: 'block-end', index: 0, block: { type: 'text', text: output } }; yield { type: 'finish', reason: { kind: 'stop' } }; } };
  const proxy = await gateway(t, { llm, resolve: async () => ({ source: 'dsh', provider: 'oauth-only', model: 'm', maxTokens: 20 }) });
  const r = await call(proxy, '/responses', { input: 'go', text: { format: { type: 'json_object' } } }); assert.equal(r.status, 200); assert.match(seen.system, /valid JSON object/);
  output = 'not json'; const invalid = await call(proxy, '/chat/completions', { messages: [], response_format: { type: 'json_object' } }); assert.equal(invalid.status, 502); assert.equal((await invalid.json()).error.code, 'INVALID_DSH_JSON_OUTPUT');
  output = '[]'; assert.equal((await call(proxy, '/responses', { input: 'go', text: { format: { type: 'json_object' } } })).status, 502);
});

test('source=dsh recursion, forced tool choice, unsupported image and incomplete/error stream reject honestly', async t => {
  let called = 0; const llm = { async *stream() { called++; yield { type: 'finish', reason: { kind: 'error', failure: { message: KEY, code: 'BAD' } } }; } };
  const recursive = await gateway(t, { llm, resolve: async () => ({ source: 'dsh', provider: 'keeygeen-local-agent', model: 'm', maxTokens: 2 }) });
  const recursion = await call(recursive, '/chat/completions', { messages: [] }); assert.equal(recursion.status, 400); assert.equal((await recursion.json()).error.code, 'RECURSIVE_DSH_ROUTE'); assert.equal(called, 0);
  const proxy = await gateway(t, { llm, resolve: async () => ({ source: 'dsh', provider: 'p', model: 'm', maxTokens: 2 }) });
  assert.equal((await call(proxy, '/chat/completions', { messages: [], tool_choice: 'required' })).status, 400);
  assert.equal((await call(proxy, '/responses', { input: [{ role: 'user', content: [{ type: 'input_image', image_url: 'https://image.test' }] }] })).status, 400);
  const error = await call(proxy, '/chat/completions', { messages: [] }); assert.equal(error.status, 502); assert.doesNotMatch(await error.text(), new RegExp(KEY));
  const incomplete = await gateway(t, { llm: { async *stream() { yield { type: 'text-delta', index: 0, text: 'unfinished' }; } }, resolve: async () => ({ source: 'dsh', provider: 'p', model: 'm', maxTokens: 2 }) });
  const end = await call(incomplete, '/responses', { input: 'go' }); assert.equal(end.status, 502); assert.equal((await end.json()).error.code, 'INCOMPLETE_DSH_STREAM');
});

import http from 'node:http';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';

const BODY_LIMIT = 16 * 1024 * 1024;
const CHAT = 'openai-chat';
const RESPONSES = 'openai-responses';
class ProxyError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const invalid = (code, message) => { throw new ProxyError(400, code, message); };
const id = prefix => prefix + randomUUID().replaceAll('-', '');
function protocolOf(protocol) {
  if (['openai-completions', 'openai-chat', 'openai-chat-completions', 'chat', 'chat-completions'].includes(protocol)) return CHAT;
  if (['openai-responses', 'responses'].includes(protocol)) return RESPONSES;
  invalid('UNSUPPORTED_PROTOCOL', 'The configured upstream protocol is not supported by this proxy.');
}
function authMatches(header, token) {
  if (typeof header !== 'string') return false;
  const expected = Buffer.from('Bearer ' + token), actual = Buffer.from(header);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
async function readBody(request, signal) {
  const advertised = request.headers['content-length'];
  if (advertised !== undefined && (!/^\d+$/.test(advertised) || Number(advertised) > BODY_LIMIT)) throw new ProxyError(413, 'BODY_TOO_LARGE', 'Request body exceeds 16 MiB.');
  let size = 0; const parts = [];
  for await (const part of request) {
    signal.throwIfAborted(); size += part.length;
    if (size > BODY_LIMIT) throw new ProxyError(413, 'BODY_TOO_LARGE', 'Request body exceeds 16 MiB.');
    parts.push(part);
  }
  let body; try { body = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { invalid('INVALID_JSON', 'Request body must be valid JSON.'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) invalid('INVALID_REQUEST', 'Request body must be an object.');
  if (body.stream !== undefined && typeof body.stream !== 'boolean') invalid('INVALID_REQUEST', 'stream must be boolean.');
  return body;
}
function configuredRequest(body, config, protocol) {
  const out = { ...body, model: config.model };
  delete out.max_tokens; delete out.max_completion_tokens; delete out.max_output_tokens;
  if (protocol === RESPONSES) out.max_output_tokens = config.maxTokens;
  else if ('max_completion_tokens' in body) out.max_completion_tokens = config.maxTokens;
  else out.max_tokens = config.maxTokens;
  // A client cannot provide upstream credentials or routing through request JSON.
  for (const field of ['apiKey', 'api_key', 'baseURL', 'base_url', 'provider']) delete out[field];
  return out;
}
function toolToResponses(tool) {
  if (tool?.type !== 'function' || !tool.function?.name) invalid('UNSUPPORTED_TOOL', 'Cross-protocol requests support function tools only.');
  return { type: 'function', ...tool.function };
}
function toolToChat(tool) {
  if (tool?.type !== 'function' || !tool.name) invalid('UNSUPPORTED_TOOL', 'Cross-protocol requests support function tools only.');
  const { type, ...fn } = tool; return { type: 'function', function: fn };
}
function choiceToResponses(choice) {
  if (choice === undefined || typeof choice === 'string') return choice;
  if (choice.type !== 'function' || !choice.function?.name) invalid('UNSUPPORTED_TOOL_CHOICE', 'Only function tool choice can be converted.');
  return { type: 'function', name: choice.function.name };
}
function choiceToChat(choice) {
  if (choice === undefined || typeof choice === 'string') return choice;
  if (choice.type !== 'function' || !choice.name) invalid('UNSUPPORTED_TOOL_CHOICE', 'Only function tool choice can be converted.');
  return { type: 'function', function: { name: choice.name } };
}
function contentToResponses(content, role) {
  if (typeof content === 'string') return [{ type: role === 'assistant' ? 'output_text' : 'input_text', text: content }];
  if (content == null) return [];
  if (!Array.isArray(content)) invalid('UNSUPPORTED_CONTENT', 'Message content must be text or supported image content.');
  return content.map(part => {
    if (part?.type === 'text' && typeof part.text === 'string') return { type: role === 'assistant' ? 'output_text' : 'input_text', text: part.text };
    if (part?.type === 'image_url' && typeof part.image_url?.url === 'string' && role === 'user') return { type: 'input_image', image_url: part.image_url.url, ...(part.image_url.detail ? { detail: part.image_url.detail } : {}) };
    invalid('UNSUPPORTED_CONTENT', 'This message content type cannot be converted to Responses.');
  });
}
function contentToChat(content) {
  if (typeof content === 'string') return content;
  if (content == null) return '';
  if (!Array.isArray(content)) invalid('UNSUPPORTED_CONTENT', 'Responses message content must be text or supported image content.');
  const parts = content.map(part => {
    if (['input_text', 'output_text', 'text'].includes(part?.type) && typeof part.text === 'string') return { type: 'text', text: part.text };
    if (part?.type === 'input_image' && typeof part.image_url === 'string') return { type: 'image_url', image_url: { url: part.image_url, ...(part.detail ? { detail: part.detail } : {}) } };
    invalid('UNSUPPORTED_CONTENT', 'This Responses content type cannot be converted to Chat Completions.');
  });
  return parts.every(p => p.type === 'text') ? parts.map(p => p.text).join('') : parts;
}
function commonControls(body) {
  const out = {};
  for (const field of ['temperature', 'top_p', 'parallel_tool_calls', 'metadata', 'user', 'service_tier']) if (body[field] !== undefined) out[field] = body[field];
  return out;
}
function chatToResponsesRequest(body) {
  if (!Array.isArray(body.messages)) invalid('INVALID_REQUEST', 'messages must be an array.');
  if (body.n !== undefined && body.n !== 1) invalid('UNSUPPORTED_REQUEST', 'Cross-protocol requests support n=1 only.');
  const input = [];
  for (const message of body.messages) {
    if (message?.role === 'tool') {
      if (typeof message.tool_call_id !== 'string') invalid('INVALID_TOOL_OUTPUT', 'tool_call_id is required.');
      input.push({ type: 'function_call_output', call_id: message.tool_call_id, output: typeof message.content === 'string' ? message.content : JSON.stringify(message.content ?? '') }); continue;
    }
    if (!['system', 'developer', 'user', 'assistant'].includes(message?.role)) invalid('UNSUPPORTED_ROLE', 'This message role cannot be converted.');
    const content = contentToResponses(message.content, message.role);
    if (content.length) input.push({ type: 'message', role: message.role, content });
    for (const call of message.tool_calls ?? []) {
      if (call?.type !== 'function' || !call.id || !call.function?.name) invalid('INVALID_TOOL_CALL', 'Only identified function tool calls can be converted.');
      input.push({ type: 'function_call', call_id: call.id, name: call.function.name, arguments: call.function.arguments ?? '{}' });
    }
  }
  const out = { ...commonControls(body), input, stream: false };
  if (body.tools !== undefined) out.tools = body.tools.map(toolToResponses);
  if (body.tool_choice !== undefined) out.tool_choice = choiceToResponses(body.tool_choice);
  if (body.response_format !== undefined) {
    const f = body.response_format;
    if (f.type === 'json_schema') out.text = { format: { type: 'json_schema', ...f.json_schema } };
    else if (['text', 'json_object'].includes(f.type)) out.text = { format: { type: f.type } };
    else invalid('UNSUPPORTED_FORMAT', 'This response format cannot be converted.');
  }
  if (body.stop !== undefined) invalid('UNSUPPORTED_REQUEST', 'The Responses protocol does not support Chat stop sequences.');
  return out;
}
function responsesToChatRequest(body) {
  if (body.previous_response_id) invalid('UNSUPPORTED_STATE', 'A Chat upstream cannot resolve previous_response_id; send explicit conversation input.');
  const messages = [];
  if (body.instructions) messages.push({ role: 'system', content: body.instructions });
  const input = typeof body.input === 'string' ? [{ role: 'user', content: body.input }] : body.input;
  if (!Array.isArray(input)) invalid('INVALID_REQUEST', 'input must be a string or an array.');
  for (const item of input) {
    if (item?.type === 'function_call') {
      if (!item.call_id || !item.name) invalid('INVALID_TOOL_CALL', 'function_call requires call_id and name.');
      const call = { id: item.call_id, type: 'function', function: { name: item.name, arguments: item.arguments ?? '{}' } };
      const previous = messages.at(-1);
      if (previous?.role === 'assistant') (previous.tool_calls ||= []).push(call);
      else messages.push({ role: 'assistant', content: null, tool_calls: [call] });
    } else if (item?.type === 'function_call_output') {
      if (!item.call_id) invalid('INVALID_TOOL_OUTPUT', 'function_call_output requires call_id.');
      messages.push({ role: 'tool', tool_call_id: item.call_id, content: typeof item.output === 'string' ? item.output : JSON.stringify(item.output ?? '') });
    } else if (item?.type === 'message' || item?.type === undefined) {
      if (!['system', 'developer', 'user', 'assistant'].includes(item.role)) invalid('UNSUPPORTED_ROLE', 'This Responses item role cannot be converted.');
      messages.push({ role: item.role, content: contentToChat(item.content) });
    } else invalid('UNSUPPORTED_INPUT_ITEM', 'This Responses input item cannot be converted to Chat Completions.');
  }
  const out = { ...commonControls(body), messages, stream: false };
  if (body.tools !== undefined) out.tools = body.tools.map(toolToChat);
  if (body.tool_choice !== undefined) out.tool_choice = choiceToChat(body.tool_choice);
  if (body.text?.format) {
    const { type, ...f } = body.text.format;
    out.response_format = type === 'json_schema' ? { type, json_schema: f } : { type };
  }
  if (body.background) invalid('UNSUPPORTED_REQUEST', 'Background Responses are not supported by a Chat upstream.');
  return out;
}
function chatToResponsesResult(chat, model) {
  const choice = chat.choices?.[0]; if (!choice?.message) throw new ProxyError(502, 'INVALID_UPSTREAM_RESPONSE', 'Chat upstream returned no assistant message.');
  const output = [];
  const message = choice.message;
  const content = [];
  if (typeof message.content === 'string' && message.content) content.push({ type: 'output_text', text: message.content, annotations: [] });
  if (message.refusal) content.push({ type: 'refusal', refusal: message.refusal });
  if (content.length) output.push({ type: 'message', id: id('msg_'), role: 'assistant', status: 'completed', content });
  for (const call of message.tool_calls ?? []) {
    if (call?.type !== 'function' || !call.function?.name) throw new ProxyError(502, 'INVALID_UPSTREAM_RESPONSE', 'Chat upstream returned an unsupported tool call.');
    output.push({ type: 'function_call', id: id('fc_'), call_id: call.id || id('call_'), name: call.function.name, arguments: call.function.arguments ?? '{}', status: 'completed' });
  }
  const usage = chat.usage;
  return { id: id('resp_'), object: 'response', created_at: chat.created ?? Math.floor(Date.now() / 1000), model, status: choice.finish_reason === 'length' ? 'incomplete' : 'completed', error: null, incomplete_details: choice.finish_reason === 'length' ? { reason: 'max_output_tokens' } : null, output, usage: usage ? { input_tokens: usage.prompt_tokens ?? 0, output_tokens: usage.completion_tokens ?? 0, total_tokens: usage.total_tokens ?? (usage.prompt_tokens ?? 0) + (usage.completion_tokens ?? 0), input_tokens_details: { cached_tokens: usage.prompt_tokens_details?.cached_tokens ?? 0 }, output_tokens_details: { reasoning_tokens: usage.completion_tokens_details?.reasoning_tokens ?? 0 } } : null };
}
function responsesToChatResult(response, model) {
  if (!Array.isArray(response.output)) throw new ProxyError(502, 'INVALID_UPSTREAM_RESPONSE', 'Responses upstream returned no output array.');
  const texts = [], calls = [], refusals = [];
  for (const item of response.output) {
    if (item.type === 'function_call') calls.push({ id: item.call_id || item.id || id('call_'), type: 'function', function: { name: item.name, arguments: item.arguments ?? '{}' } });
    if (item.type === 'message') for (const part of item.content ?? []) {
      if (part.type === 'output_text') texts.push(part.text ?? '');
      if (part.type === 'refusal') refusals.push(part.refusal ?? '');
    }
  }
  const message = { role: 'assistant', content: texts.length ? texts.join('') : calls.length ? null : '', ...(calls.length ? { tool_calls: calls } : {}), ...(refusals.length ? { refusal: refusals.join('') } : {}) };
  const usage = response.usage;
  return { id: id('chatcmpl-'), object: 'chat.completion', created: response.created_at ?? Math.floor(Date.now() / 1000), model, choices: [{ index: 0, message, finish_reason: response.status === 'incomplete' ? 'length' : calls.length ? 'tool_calls' : 'stop' }], ...(usage ? { usage: { prompt_tokens: usage.input_tokens ?? 0, completion_tokens: usage.output_tokens ?? 0, total_tokens: usage.total_tokens ?? (usage.input_tokens ?? 0) + (usage.output_tokens ?? 0), prompt_tokens_details: { cached_tokens: usage.input_tokens_details?.cached_tokens ?? 0 }, completion_tokens_details: { reasoning_tokens: usage.output_tokens_details?.reasoning_tokens ?? 0 } } } : {}) };
}
function* chatSse(chat, includeUsage) {
  const base = { id: chat.id, object: 'chat.completion.chunk', created: chat.created, model: chat.model };
  yield { ...base, choices: [{ index: 0, delta: { role: 'assistant' }, finish_reason: null }] };
  const message = chat.choices[0].message;
  if (message.content) yield { ...base, choices: [{ index: 0, delta: { content: message.content }, finish_reason: null }] };
  if (message.refusal) yield { ...base, choices: [{ index: 0, delta: { refusal: message.refusal }, finish_reason: null }] };
  if (message.tool_calls?.length) yield { ...base, choices: [{ index: 0, delta: { tool_calls: message.tool_calls.map((call, index) => ({ index, ...call })) }, finish_reason: null }] };
  yield { ...base, choices: [{ index: 0, delta: {}, finish_reason: chat.choices[0].finish_reason }] };
  if (includeUsage && chat.usage) yield { ...base, choices: [], usage: chat.usage };
}
function* responsesSse(response) {
  let sequence_number = 0;
  const wrap = (type, data) => ({ type, sequence_number: sequence_number++, ...data });
  const initial = { ...response, status: 'in_progress', output: [], usage: null };
  yield wrap('response.created', { response: initial }); yield wrap('response.in_progress', { response: initial });
  for (const [output_index, item] of response.output.entries()) {
    const initialItem = item.type === 'message' ? { ...item, status: 'in_progress', content: [] } : { ...item, status: 'in_progress', arguments: '' };
    yield wrap('response.output_item.added', { output_index, item: initialItem });
    if (item.type === 'function_call') {
      yield wrap('response.function_call_arguments.delta', { item_id: item.id, output_index, delta: item.arguments });
      yield wrap('response.function_call_arguments.done', { item_id: item.id, output_index, arguments: item.arguments, name: item.name });
    } else if (item.type === 'message') for (const [content_index, part] of item.content.entries()) {
      yield wrap('response.content_part.added', { item_id: item.id, output_index, content_index, part: part.type === 'output_text' ? { ...part, text: '' } : { ...part, refusal: '' } });
      if (part.type === 'output_text') {
        yield wrap('response.output_text.delta', { item_id: item.id, output_index, content_index, delta: part.text });
        yield wrap('response.output_text.done', { item_id: item.id, output_index, content_index, text: part.text });
      } else {
        yield wrap('response.refusal.delta', { item_id: item.id, output_index, content_index, delta: part.refusal });
        yield wrap('response.refusal.done', { item_id: item.id, output_index, content_index, refusal: part.refusal });
      }
      yield wrap('response.content_part.done', { item_id: item.id, output_index, content_index, part });
    }
    yield wrap('response.output_item.done', { output_index, item });
  }
  yield wrap(response.status === 'incomplete' ? 'response.incomplete' : 'response.completed', { response });
}
async function writePart(response, part, signal) {
  signal.throwIfAborted(); if (!response.write(part)) await once(response, 'drain', { signal });
}
async function sendResult(response, result, protocol, stream, includeUsage, signal) {
  if (!stream) { response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); response.end(JSON.stringify(result)); return; }
  response.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
  if (protocol === CHAT) { for (const chunk of chatSse(result, includeUsage)) await writePart(response, `data: ${JSON.stringify(chunk)}\n\n`, signal); await writePart(response, 'data: [DONE]\n\n', signal); }
  else for (const chunk of responsesSse(result)) await writePart(response, `event: ${chunk.type}\ndata: ${JSON.stringify(chunk)}\n\n`, signal);
  response.end();
}
function upstreamUrl(baseURL, protocol) {
  let url; try { url = new URL(baseURL); } catch { throw new ProxyError(502, 'INVALID_CONFIGURATION', 'Configured upstream URL is invalid.'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new ProxyError(502, 'INVALID_CONFIGURATION', 'Configured upstream URL must be an HTTP(S) base URL without credentials, query or fragment.');
  const root = url.pathname.replace(/\/+$/, '');
  if (/\/(?:chat\/completions|responses)$/.test(root)) throw new ProxyError(502, 'INVALID_CONFIGURATION', 'Configure the API base URL, not an individual generation endpoint.');
  url.pathname = root + (root === '' ? '/v1' : '') + (protocol === CHAT ? '/chat/completions' : '/responses');
  return url;
}
function dshMessages(chat) {
  const system = [], messages = [];
  for (const m of chat.messages) {
    if (['system', 'developer'].includes(m.role)) { if (typeof m.content !== 'string') invalid('UNSUPPORTED_DSH_CONTENT', 'DSH system instructions must be text.'); system.push(m.content); continue; }
    if (m.role === 'tool') { messages.push({ role: 'tool', id: id('msg_'), toolCallId: m.tool_call_id, source: { kind: 'tool', callId: m.tool_call_id }, content: [{ type: 'text', text: typeof m.content === 'string' ? m.content : JSON.stringify(m.content) }] }); continue; }
    const content = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content == null ? [] : m.content;
    if (!Array.isArray(content) || content.some(part => part.type !== 'text' || typeof part.text !== 'string')) invalid('UNSUPPORTED_DSH_CONTENT', 'This DSH proxy currently supports text and function tool messages only.');
    const blocks = content.map(part => ({ type: 'text', text: part.text }));
    if (m.role === 'assistant') for (const call of m.tool_calls ?? []) {
      if (call.type !== 'function') invalid('UNSUPPORTED_TOOL', 'DSH proxy supports function tools only.');
      blocks.push({ type: 'tool-call', id: call.id, name: call.function.name, arguments: call.function.arguments ?? '{}' });
    }
    if (!['user', 'assistant'].includes(m.role)) invalid('UNSUPPORTED_ROLE', 'Unsupported DSH message role.');
    messages.push({ role: m.role, content: blocks });
  }
  return { system: system.join('\n\n'), messages };
}
async function generateDsh(llm, config, body, targetProtocol, signal) {
  if (!llm || typeof llm.stream !== 'function') throw new ProxyError(503, 'DSH_UNAVAILABLE', 'DSH model service is unavailable.');
  if (!config.provider) throw new ProxyError(502, 'DSH_PROVIDER_REQUIRED', 'The DSH model route must include a provider.');
  if (config.provider === 'keeygeen-local-agent') throw new ProxyError(400, 'RECURSIVE_DSH_ROUTE', 'The local Agent bridge cannot be used as its own model provider.');
  const chat = targetProtocol === CHAT ? body : responsesToChatRequest(body);
  if (!Array.isArray(chat.messages)) invalid('INVALID_REQUEST', 'messages must be an array.');
  const format = chat.response_format;
  if (format?.type === 'json_schema' || format?.strict === true || format?.json_schema?.strict === true) invalid('UNSUPPORTED_DSH_STRUCTURED_OUTPUT', 'This credential-free DSH route cannot enforce JSON Schema; configure a native upstream route for structured output.');
  if (format !== undefined && !['text', 'json_object'].includes(format?.type)) invalid('UNSUPPORTED_DSH_STRUCTURED_OUTPUT', 'This DSH route does not support the requested response format.');
  const { system: originalSystem, messages } = dshMessages(chat);
  const jsonObject = format?.type === 'json_object';
  const system = jsonObject ? originalSystem + '\nReturn one valid JSON object only, without Markdown or surrounding prose.' : originalSystem;
  const tools = (chat.tools ?? []).map(tool => {
    if (tool.type !== 'function' || !tool.function?.name) invalid('UNSUPPORTED_TOOL', 'DSH proxy supports function tools only.');
    return { name: tool.function.name, description: tool.function.description ?? '', parameters: tool.function.parameters ?? { type: 'object', properties: {} } };
  });
  if (chat.tool_choice !== undefined && chat.tool_choice !== 'auto') invalid('UNSUPPORTED_DSH_TOOL_CHOICE', 'This DSH route cannot enforce a forced tool choice; use auto or omit tool_choice.');
  const chunks = llm.stream({ provider: config.provider, model: config.model, system, messages, tools, maxTokens: config.maxTokens, ...(body.temperature !== undefined ? { temperature: body.temperature } : {}), signal });
  const blocks = new Map(), deltas = new Map(); let usage, finish = 'stop', sawFinish = false;
  for await (const chunk of chunks) {
    signal.throwIfAborted();
    if (chunk.type === 'text-delta') deltas.set(chunk.index, (deltas.get(chunk.index) ?? '') + chunk.text);
    else if (chunk.type === 'tool-call-delta') {
      const block = blocks.get(chunk.index) ?? { type: 'tool-call', id: chunk.id, name: '', arguments: '' };
      block.id = chunk.id ?? block.id; block.name = chunk.name ?? block.name; block.arguments += chunk.argumentsDelta ?? ''; blocks.set(chunk.index, block);
    } else if (chunk.type === 'block-end') blocks.set(chunk.index, chunk.block);
    else if (chunk.type === 'usage') usage = chunk.usage;
    else if (chunk.type === 'finish') {
      sawFinish = true; const reason = chunk.reason?.kind;
      if (reason === 'error' || reason === 'aborted') throw new ProxyError(reason === 'aborted' ? 499 : 502, 'DSH_GENERATION_FAILED', 'DSH model generation failed.');
      finish = reason === 'max-tokens' ? 'length' : reason === 'tool-calls' ? 'tool_calls' : 'stop';
    }
  }
  if (!sawFinish) throw new ProxyError(502, 'INCOMPLETE_DSH_STREAM', 'DSH model stream ended without a terminal result.');
  for (const [index, text] of deltas) if (!blocks.has(index)) blocks.set(index, { type: 'text', text });
  const text = [], calls = [];
  for (const [, block] of [...blocks].sort((a, b) => a[0] - b[0])) {
    if (block.type === 'text') text.push(block.text);
    else if (block.type === 'tool-call') calls.push({ id: block.id, type: 'function', function: { name: block.name, arguments: typeof block.arguments === 'string' ? block.arguments : JSON.stringify(block.arguments) } });
  }
  if (jsonObject) {
    let value; try { value = JSON.parse(text.join('')); } catch { throw new ProxyError(502, 'INVALID_DSH_JSON_OUTPUT', 'DSH returned invalid JSON for json_object output.'); }
    if (!value || typeof value !== 'object' || Array.isArray(value) || calls.length) throw new ProxyError(502, 'INVALID_DSH_JSON_OUTPUT', 'DSH did not return one complete JSON object.');
  }
  const result = { id: id('chatcmpl-'), object: 'chat.completion', created: Math.floor(Date.now() / 1000), model: config.model, choices: [{ index: 0, message: { role: 'assistant', content: text.length ? text.join('') : calls.length ? null : '', ...(calls.length ? { tool_calls: calls } : {}) }, finish_reason: finish === 'length' ? finish : calls.length ? 'tool_calls' : finish }], ...(usage ? { usage: { prompt_tokens: usage.inputTokens ?? 0, completion_tokens: usage.outputTokens ?? 0, total_tokens: usage.totalTokens ?? (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0), prompt_tokens_details: { cached_tokens: usage.cacheReadTokens ?? 0 }, completion_tokens_details: { reasoning_tokens: usage.reasoningTokens ?? 0 } } } : {}) };
  return targetProtocol === CHAT ? result : chatToResponsesResult(result, config.model);
}

/**
 * DSH source prefers native forwarding when Host supplies baseURL and apiKey,
 * preserving provider-enforced structured outputs. Credential-free llm fallback
 * refuses json_schema; json_object uses an instruction plus actual JSON-object
 * validation, not a native provider guarantee. contextWindow is metadata only.
 * Loopback-only, per-process authenticated model gateway. resolve() owns all
 * upstream credentials and routing. Different-protocol SSE is synthesized after
 * one nonstream upstream response; same-protocol SSE is passed through directly.
 */
export async function createSharedProxy({ resolve, llm, port = 0, token, timeoutMs = 120000, fetch: doFetch = globalThis.fetch } = {}) {
  if (typeof resolve !== 'function') throw new TypeError('resolve is required');
  if (typeof token !== 'string' || token.length < 16 || /[\r\n]/.test(token)) throw new TypeError('token must contain at least 16 characters and no newlines');
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new TypeError('Invalid port');
  if (!(timeoutMs > 0) || !Number.isFinite(timeoutMs)) throw new TypeError('timeoutMs must be positive');
  const active = new Set();
  let requests = 0, lastRequest = null;
  const server = http.createServer(async (request, response) => {
    requests++; let observation = null;
    const controller = new AbortController(); active.add(controller);
    const timer = setTimeout(() => controller.abort(new ProxyError(504, 'UPSTREAM_TIMEOUT', 'Model gateway request timed out.')), timeoutMs); timer.unref?.();
    const disconnected = () => { if (!response.writableEnded) controller.abort(new Error('Client disconnected')); };
    request.on('aborted', disconnected); response.on('close', disconnected);
    try {
      if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress)) throw new ProxyError(403, 'LOOPBACK_ONLY', 'Model gateway accepts loopback clients only.');
      if (!authMatches(request.headers.authorization, token)) throw new ProxyError(401, 'UNAUTHORIZED', 'Model gateway authentication failed.');
      if (request.headers.origin) throw new ProxyError(403, 'BROWSER_ORIGIN_DENIED', 'Browser-origin requests are not accepted by this local gateway.');
      if (!/^127\.0\.0\.1(?::\d+)?$/.test(request.headers.host ?? '')) throw new ProxyError(403, 'INVALID_HOST', 'Model gateway Host must be its loopback address.');
      const url = new URL(request.url, 'http://127.0.0.1');
      if (request.method !== 'POST') throw new ProxyError(405, 'METHOD_NOT_ALLOWED', 'Only generation POST requests are supported.');
      const targetProtocol = url.pathname === '/v1/chat/completions' ? CHAT : url.pathname === '/v1/responses' ? RESPONSES : null;
      if (!targetProtocol || url.search) throw new ProxyError(404, 'NOT_FOUND', 'Model gateway route not found.');
      const body = await readBody(request, controller.signal);
      const config = await resolve(); controller.signal.throwIfAborted();
      if (!config || typeof config.model !== 'string' || !config.model || !Number.isSafeInteger(config.maxTokens) || config.maxTokens <= 0) throw new ProxyError(502, 'INVALID_CONFIGURATION', 'Model gateway requires a configured model and positive maxTokens.');
      observation = { at: new Date().toISOString(), model: config.model.slice(0, 200), source: String(config.source ?? 'custom').slice(0, 40), path: url.pathname, maxTokens: config.maxTokens, status: null };
      lastRequest = observation;
      if (config.source === 'dsh' && config.provider === 'keeygeen-local-agent') throw new ProxyError(400, 'RECURSIVE_DSH_ROUTE', 'The local Agent bridge cannot be used as its own model provider.');
      const hasNativeDshRoute = config.source === 'dsh' && typeof config.baseURL === 'string' && config.baseURL.length > 0 && typeof config.apiKey === 'string' && config.apiKey.length > 0;
      if (config.source === 'dsh' && !hasNativeDshRoute) {
        const result = await generateDsh(llm, config, body, targetProtocol, controller.signal);
        await sendResult(response, result, targetProtocol, body.stream === true, body.stream_options?.include_usage, controller.signal); return;
      }
      const upstreamProtocol = protocolOf(config.protocol);
      const same = upstreamProtocol === targetProtocol;
      const translated = same ? body : targetProtocol === CHAT ? chatToResponsesRequest(body) : responsesToChatRequest(body);
      const outbound = configuredRequest(translated, config, upstreamProtocol);
      const headers = { 'content-type': 'application/json', accept: same && body.stream ? 'text/event-stream' : 'application/json', ...(config.apiKey ? { authorization: 'Bearer ' + config.apiKey } : {}) };
      const upstream = await doFetch(upstreamUrl(config.baseURL, upstreamProtocol), { method: 'POST', headers, body: JSON.stringify(outbound), redirect: 'error', signal: controller.signal });
      if (!upstream.ok) { await upstream.body?.cancel(); throw new ProxyError(upstream.status >= 400 && upstream.status <= 599 ? upstream.status : 502, 'UPSTREAM_ERROR', 'Model provider rejected the generation request.'); }
      if (same && body.stream === true) {
        if (!upstream.headers.get('content-type')?.includes('text/event-stream')) { await upstream.body?.cancel(); throw new ProxyError(502, 'INVALID_UPSTREAM_STREAM', 'Model provider did not return an SSE stream.'); }
        response.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
        if (!upstream.body) throw new ProxyError(502, 'EMPTY_UPSTREAM_STREAM', 'Model provider returned no stream.');
        for await (const part of upstream.body) await writePart(response, part, controller.signal);
        response.end(); return;
      }
      let json; try { json = await upstream.json(); } catch { throw new ProxyError(502, 'INVALID_UPSTREAM_RESPONSE', 'Model provider returned invalid JSON.'); }
      const result = same ? json : targetProtocol === CHAT ? responsesToChatResult(json, config.model) : chatToResponsesResult(json, config.model);
      await sendResult(response, result, targetProtocol, body.stream === true, body.stream_options?.include_usage, controller.signal);
    } catch (caught) {
      const error = controller.signal.reason instanceof ProxyError ? controller.signal.reason : caught instanceof ProxyError ? caught : new ProxyError(502, 'GATEWAY_ERROR', 'Model gateway could not complete the request.');
      if (!response.destroyed && !response.writableEnded) {
        const payload = { error: { message: error.message, type: 'api_error', code: error.code } };
        if (response.headersSent) { response.write(`event: error\ndata: ${JSON.stringify(payload)}\n\n`); response.end(); }
        else { response.writeHead(error.status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); response.end(JSON.stringify(payload)); }
      }
    } finally { if (observation) observation.status = response.writableEnded ? response.statusCode : 499; clearTimeout(timer); active.delete(controller); request.off('aborted', disconnected); response.off('close', disconnected); }
  });
  server.headersTimeout = Math.max(timeoutMs, 1000); server.requestTimeout = Math.max(timeoutMs, 1000);
  await new Promise((resolveListen, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', () => { server.off('error', reject); resolveListen(); }); });
  const address = server.address();
  return { server, address, baseURL: `http://127.0.0.1:${address.port}/v1`, stats() { return { requests, lastRequest: lastRequest ? { ...lastRequest } : null }; }, contextWindowEnforced: false, async close() { for (const c of active) c.abort(new Error('Model gateway closed')); server.closeAllConnections?.(); await new Promise((done, reject) => server.close(e => e ? reject(e) : done())); } };
}

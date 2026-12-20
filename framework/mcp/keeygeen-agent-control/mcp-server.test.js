import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createMcpServer, toolsFor, validateBridgeURL, MODES } from './mcp-server.js';

const TOKEN = 'mock-only-bridge-token-not-real';
const scopeId = 'session-abc123';
const TOOL_NAMES = ['pentest_ask', 'pentest_dispatch', 'pentest_status', 'pentest_result', 'pentest_stop'];

async function setup(t, handler) {
  const dir = await mkdtemp(join(tmpdir(), 'mcp-server-test-'));
  const tokenFile = join(dir, 'token');
  await writeFile(tokenFile, TOKEN);
  t.after(() => rm(dir, { recursive: true, force: true }));
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    try {
      const data = await handler(req, JSON.parse(body), res);
      if (data !== undefined && !res.writableEnded) { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(data)); }
    } catch { res.statusCode = 500; res.end('{}'); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { tokenFile, url: `http://127.0.0.1:${server.address().port}/action` };
}
const call = (server, name, args) => server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });

test('one server exposes the same five verbs for every mode', async t => {
  const options = await setup(t, () => ({ ok: true, value: {} }));
  const server = createMcpServer(options);
  const init = await server.handle({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
  assert.equal(init.result.protocolVersion, '2025-06-18');
  assert.equal(init.result.serverInfo.name, 'KeeYGeeN Pentest MCP');
  assert.equal(await server.handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);
  assert.deepEqual((await server.handle({ jsonrpc: '2.0', id: 'p', method: 'ping' })).result, {});
  assert.equal((await server.handle({ jsonrpc: '2.0', id: 2, method: 'unknown' })).error.code, -32601);

  assert.deepEqual(server.tools.map(tool => tool.name), TOOL_NAMES);
  const modeEnum = server.tools[0].inputSchema.properties.mode.enum;
  assert.deepEqual(modeEnum, [...MODES]);
  assert.deepEqual(modeEnum, ['pentestgpt', 'pentestagent', 'duo', 'trio', 'keeygeen']);

  // The same tool set is returned no matter how the server is built.
  assert.deepEqual(toolsFor().map(tool => tool.name), TOOL_NAMES);
  for (const tool of toolsFor()) {
    assert.equal(tool.inputSchema.additionalProperties, false);
    assert.ok(tool.inputSchema.required.includes('scopeId'));
  }
});

test('the mode chosen by the model is forwarded verbatim with the shared verb', async t => {
  const requests = [];
  const options = await setup(t, (req, body) => {
    assert.equal(req.url, '/action');
    assert.equal(req.headers.authorization, 'Bearer ' + TOKEN);
    requests.push(body);
    return { ok: true, value: { reply: 'ok', secretEcho: TOKEN } };
  });
  const server = createMcpServer(options);
  const result = await call(server, 'pentest_ask', { scopeId, mode: 'keeygeen', message: 'hello' });
  assert.equal(result.result.isError, false);
  assert.ok(!JSON.stringify(result).includes(TOKEN));
  assert.deepEqual(requests[0], { mode: 'keeygeen', action: 'ask', scopeId, message: 'hello' });

  await call(server, 'pentest_dispatch', { scopeId, mode: 'trio', prompt: 'full mission', target: 'lab.test' });
  assert.equal(requests[1].mode, 'trio');
  assert.equal(requests[1].action, 'dispatch');
  assert.equal(requests[1].prompt, 'full mission');
});

test('every mode survives the same validation path', async t => {
  const requests = [];
  const options = await setup(t, (req, body) => { requests.push(body.mode); return { ok: true, value: {} }; });
  const server = createMcpServer(options);
  for (const mode of MODES) {
    assert.equal((await call(server, 'pentest_status', { scopeId, mode })).result.isError, false);
  }
  assert.deepEqual(requests, [...MODES]);
});

test('bad arguments never reach the bridge', async t => {
  let count = 0;
  const options = await setup(t, () => { count++; return {}; });
  const server = createMcpServer(options);
  const cases = [
    ['pentest_status', {}],                                    // no scope
    ['pentest_status', { scopeId: 'arbitrary-workspace', mode: 'duo' }],
    ['pentest_status', { scopeId, mode: 'duo', taskId: 'x' }], // unknown field
    ['pentest_status', { scopeId, mode: 'solo' }],             // unknown mode
    ['pentest_status', { scopeId }],                            // missing mode
    ['pentest_result', { scopeId, mode: 'duo', waitSeconds: 31 }],
    ['pentest_result', { scopeId, mode: 'duo', waitSeconds: -1 }],
    ['pentest_result', { scopeId, mode: 'duo', waitSeconds: 1.5 }],
    ['pentest_dispatch', { scopeId, mode: 'pentestgpt', target: 'lab' }],       // no prompt
    ['pentest_dispatch', { scopeId, mode: 'pentestgpt', prompt: '   ', target: 'lab' }],
    ['pentest_ask', { scopeId, mode: 'keeygeen' }],                              // no message
    ['pentest_ask', { scopeId, mode: 'trio', message: 'x', conversationId: 'foreign' }],
    ['duo_dispatch', { scopeId, mode: 'duo', prompt: 'x', target: 't' }],        // old tool name
  ];
  for (const [name, args] of cases) {
    assert.equal((await call(server, name, args)).result.isError, true, `${name} ${JSON.stringify(args)}`);
  }
  assert.equal(count, 0);
});

test('bridge and HTTP errors are isError with redaction and no silent retry', async t => {
  let calls = 0;
  const options = await setup(t, (req, body, res) => {
    calls++;
    if (body.action === 'status') return { ok: false, error: { code: 'DENIED', message: TOKEN } };
    res.statusCode = 503; res.end(TOKEN);
  });
  const server = createMcpServer(options);
  const status = await call(server, 'pentest_status', { scopeId, mode: 'duo' });
  assert.equal(status.result.isError, true);
  assert.ok(!JSON.stringify(status).includes(TOKEN));
  const dispatch = await call(server, 'pentest_dispatch', { scopeId, mode: 'pentestagent', prompt: 'x', target: 'lab' });
  assert.equal(dispatch.result.isError, true);
  assert.ok(dispatch.result.content[0].text.includes('503'));
  assert.equal(calls, 2);
  const unavailable = createMcpServer({ ...options, tokenFile: options.tokenFile + '-missing' });
  assert.equal((await call(unavailable, 'pentest_status', { scopeId, mode: 'duo' })).result.isError, true);
});

test('only a literal loopback URL is accepted', async t => {
  for (const url of ['https://127.0.0.1:3101/action', 'http://localhost:3101/action', 'http://example.test/action', 'http://user:pass@127.0.0.1/action', 'http://127.0.0.1/action?x=1', 'http://127.0.0.1/other']) {
    assert.throws(() => validateBridgeURL(url));
  }
  let received = false;
  const second = await setup(t, () => { received = true; return { ok: true, value: {} }; });
  const first = await setup(t, (req, body, res) => { res.writeHead(302, { location: second.url }); res.end(); });
  const server = createMcpServer(first);
  assert.equal((await call(server, 'pentest_status', { scopeId, mode: 'duo' })).result.isError, true);
  assert.equal(received, false);
});

test('the stdio child emits only JSON-RPC and serves all five verbs', async t => {
  const options = await setup(t, (req, body) => ({ ok: true, value: { scopeId: body.scopeId, mode: body.mode, state: 'idle' } }));
  const child = spawn(process.execPath, [fileURLToPath(new URL('./mcp-server.js', import.meta.url)), '--url', options.url, '--token-file', options.tokenFile], { stdio: ['pipe', 'pipe', 'pipe'] });
  let stdout = '', stderr = '';
  child.stdout.on('data', chunk => { stdout += chunk; });
  child.stderr.on('data', chunk => { stderr += chunk; });
  const finished = new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', resolve); });
  child.stdin.end([
    'not json',
    JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }),
    JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
    JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'pentest_status', arguments: { scopeId, mode: 'trio' } } }),
  ].join('\n') + '\n');
  assert.equal(await finished, 0);
  assert.equal(stderr, '');
  const messages = stdout.trim().split('\n').map(line => JSON.parse(line));
  assert.equal(messages.length, 4);
  assert.equal(messages.find(m => m.id === null).error.code, -32700);
  assert.equal(messages.find(m => m.id === 2).result.tools.length, 5);
  assert.equal(messages.find(m => m.id === 3).result.isError, false);
  assert.equal(messages.find(m => m.id === 3).result.content[0].text.includes('trio'), true);
  assert.ok(!stdout.includes(TOKEN));
});

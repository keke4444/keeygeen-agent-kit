import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SharedModelSettings, SHARED_MODEL_CREDENTIAL_REF } from './shared-model.js';
const SECRET = 'mock-only-secret-not-a-real-key';
async function setup(t, handler) {
  const dir = await mkdtemp(join(tmpdir(), 'shared-model-test-')); t.after(() => rm(dir, { recursive: true, force: true }));
  const values = new Map(); const credentials = { set: async (r, k) => values.set(r, k), resolve: async r => values.get(r), describe: async r => ({ configured: values.has(r) }) };
  let server; let baseURL;
  if (handler) { server = http.createServer(async (req, res) => { let body = ''; for await (const c of req) body += c; const data = await handler(req, body, res); if (data !== undefined && !res.writableEnded) { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(data)); } }); await new Promise(r => server.listen(0, '127.0.0.1', r)); baseURL = `http://127.0.0.1:${server.address().port}`; t.after(() => { server.closeAllConnections(); server.close(); }); }
  return { file: join(dir, 'model.json'), credentials, values, baseURL };
}
const custom = baseURL => ({ source: 'custom', provider: 'mock', model: 'model-one', protocol: 'openai-completions', baseURL, contextWindow: 1000, maxTokens: 128 });
test('read defaults backend; save keeps key in credential service, never disk or public result', async t => {
  const o = await setup(t); const s = new SharedModelSettings(o); assert.deepEqual(await s.read(), { source: 'backend', keyConfigured: false });
  const result = await s.save(custom('http://127.0.0.1:1234/v1'), SECRET);
  assert.equal(result.keyConfigured, true); assert.equal(o.values.get(SHARED_MODEL_CREDENTIAL_REF), SECRET);
  assert.ok(!(await readFile(o.file, 'utf8')).includes(SECRET)); assert.ok(!JSON.stringify(result).includes(SECRET)); assert.ok(!('apiKey' in result));
  await s.save({ source: 'local', model: 'local-model', baseURL: 'http://127.0.0.1:1234/v1', protocol: 'chat-completions' }, ''); assert.equal(o.values.get(SHARED_MODEL_CREDENTIAL_REF), SECRET);
  assert.equal((await s.read()).source, 'local');
});
test('settings validation rejects userinfo, bad protocols, tokens and oversized max', async t => {
  const s = new SharedModelSettings(await setup(t));
  for (const settings of [custom('http://user:pass@localhost/v1'), custom('file:///etc'), { ...custom('http://localhost'), maxTokens: 1001 }, { ...custom('http://localhost'), contextWindow: 1.5 }, { ...custom('http://localhost'), maxTokens: 0 }, { ...custom('http://localhost'), protocol: 'unknown' }, { source: 'custom' }]) await assert.rejects(s.save(settings), { code: 'INVALID_SETTINGS' });
});
test('DSH read redacts resolved credential and internal resolve preserves model routing', async t => {
  const o = await setup(t); const s = new SharedModelSettings({ ...o, resolveDsh: async () => ({ provider: 'yun', model: 'dsh-model', baseURL: 'https://model.test/v1', apiKey: SECRET, protocol: 'responses', contextWindow: 1000, maxTokens: 100 }) });
  const result = await s.save({ source: 'dsh' }); assert.equal(result.model, 'dsh-model'); assert.equal(result.keyConfigured, true); assert.ok(!JSON.stringify(result).includes(SECRET)); assert.equal((await s.resolve()).apiKey, SECRET);
  assert.ok(!(await readFile(o.file, 'utf8')).includes(SECRET));
});
test('discover GET base/models uses bearer key and bounded normalized model projection', async t => {
  const o = await setup(t, req => { assert.equal(req.url, '/v1/models'); assert.equal(req.headers.authorization, 'Bearer ' + SECRET); return { data: [{ id: 'm1', context_length: 4096, max_output_tokens: 512, apiKey: SECRET }, { id: 'm1' }, { id: SECRET }, { id: 'm2', contextWindow: -3 }] }; });
  const s = new SharedModelSettings(o); await s.save(custom(o.baseURL + '/v1'), SECRET);
  const d = await s.discover(); assert.equal(d.ok, true); assert.deepEqual(d.models, [{ id: 'm1', contextWindow: 4096, maxTokens: 512 }, { id: 'm2' }]); assert.ok(!JSON.stringify(d).includes(SECRET));
});
test('test invokes smallest chat completions and responses requests, redacts echoed credential', async t => {
  const paths = []; const o = await setup(t, (req, body) => { const j = JSON.parse(body); paths.push(req.url); assert.equal(j.stream, false); assert.equal(j.model, 'model-one'); if (req.url.endsWith('/responses')) { assert.equal(j.max_output_tokens, 32); return { output: [{ content: [{ text: 'OK ' + SECRET }] }] }; } assert.equal(j.max_tokens, 32); return { choices: [{ message: { content: 'OK' } }] }; });
  const s = new SharedModelSettings(o); const cfg = custom(o.baseURL + '/v1'); await s.save(cfg, SECRET);
  assert.deepEqual(await s.test(), { ok: true, status: 'completed', output: 'OK' });
  const r = await s.test({ ...cfg, protocol: 'openai-responses' }); assert.equal(r.output, 'OK [REDACTED]'); assert.deepEqual(paths, ['/v1/chat/completions', '/v1/responses']);
});
test('redirects never forward bearer to another origin', async t => {
  let leaked = false; const victim = await setup(t, () => { leaked = true; return { data: [] }; });
  const origin = await setup(t, (req, body, res) => { res.writeHead(302, { location: victim.baseURL + '/stolen' }); res.end(); });
  const s = new SharedModelSettings(origin); const r = await s.discover(custom(origin.baseURL), SECRET);
  assert.equal(r.ok, false); assert.equal(r.code, 'NETWORK_ERROR'); assert.equal(leaked, false); assert.ok(!JSON.stringify(r).includes(SECRET));
});
test('non2xx, invalid JSON, provider error, timeout and cancellation remain public and bounded', async t => {
  const o = await setup(t, (req, body, res) => { res.statusCode = 401; res.end(SECRET); }); const s = new SharedModelSettings(o);
  const r = await s.discover(custom(o.baseURL), SECRET); assert.equal(r.code, 'HTTP_ERROR'); assert.equal(r.status, 401); assert.ok(!JSON.stringify(r).includes(SECRET));
  const timeout = new SharedModelSettings({ ...o, timeoutMs: 10, fetch: async (url, init) => new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(Error(SECRET)), { once: true })) });
  // A short live timer keeps Node alive while AbortSignal.timeout drives the mock.
  const hold = setTimeout(() => {}, 1000); try { assert.equal((await timeout.discover(custom(o.baseURL), SECRET)).code, 'TIMEOUT'); } finally { clearTimeout(hold); }
  const invalid = new SharedModelSettings({ ...o, fetch: async () => new Response('bad-json') }); assert.equal((await invalid.discover(custom(o.baseURL), SECRET)).code, 'INVALID_RESPONSE');
  const providerError = new SharedModelSettings({ ...o, fetch: async () => Response.json({ error: { message: SECRET } }) }); assert.equal((await providerError.test(custom(o.baseURL), SECRET)).code, 'PROVIDER_ERROR');
});
test('backend makes no API calls; local discovers without selected model or key; excessive catalog truncates', async t => {
  const o = await setup(t); let calls = 0;
  const s = new SharedModelSettings({ ...o, fetch: async (url, init) => { calls++; assert.equal(init.headers.Authorization, undefined); return Response.json({ data: Array.from({ length: 250 }, (_, i) => ({ id: 'm' + i })) }); } });
  assert.equal((await s.discover({ source: 'backend' })).code, 'UNSUPPORTED_SOURCE'); assert.equal((await s.test({ source: 'local' })).ok, false); assert.equal(calls, 0);
  const local = { source: 'local', baseURL: 'http://localhost:11434/v1', protocol: 'chat-completions' };
  const d = await s.discover(local); assert.equal(d.ok, true); assert.equal(d.models.length, 200); assert.equal(d.truncated, true);
  const customUnselected = { ...local, source: 'custom', model: '' }; assert.equal((await s.discover(customUnselected)).ok, true);
  assert.equal((await s.test(local)).ok, false);
});

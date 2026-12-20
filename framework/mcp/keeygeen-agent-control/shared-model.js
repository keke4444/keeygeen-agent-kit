import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';

export const SHARED_MODEL_CREDENTIAL_REF = 'KEEYGEEN_SHARED_MODEL_API_KEY';
export class SharedModelError extends Error {
  constructor(code, message) { super(message); this.name = 'SharedModelError'; this.code = code; }
}
const sources = new Set(['backend', 'local', 'custom', 'dsh']);
const protocols = new Set(['openai-completions', 'openai-chat-completions', 'chat-completions', 'openai-responses', 'responses']);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
function endpointURL(value) {
  let url; try { url = new URL(value); } catch { throw new SharedModelError('INVALID_SETTINGS', 'baseURL must be a valid HTTP(S) URL'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new SharedModelError('INVALID_SETTINGS', 'baseURL must be HTTP(S), without credentials, query or fragment');
  return url.href.replace(/\/+$/, '');
}
function clean(settings, { requireModel = true } = {}) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new SharedModelError('INVALID_SETTINGS', 'Model settings must be an object');
  const source = settings.source ?? 'backend';
  if (!sources.has(source)) throw new SharedModelError('INVALID_SETTINGS', 'Unknown model source');
  const out = { source };
  for (const k of ['provider', 'model']) if (settings[k] !== undefined) {
    if (typeof settings[k] !== 'string' || settings[k].length > 512 || /[\r\n\0]/.test(settings[k])) throw new SharedModelError('INVALID_SETTINGS', `${k} must be bounded text`);
    out[k] = settings[k].trim();
  }
  if (settings.baseURL !== undefined && settings.baseURL !== '') out.baseURL = endpointURL(settings.baseURL);
  if (settings.protocol !== undefined) {
    if (!protocols.has(settings.protocol)) throw new SharedModelError('INVALID_SETTINGS', 'Unsupported model protocol');
    out.protocol = settings.protocol;
  }
  for (const k of ['contextWindow', 'maxTokens']) if (settings[k] !== undefined) {
    if (!Number.isSafeInteger(settings[k]) || settings[k] <= 0) throw new SharedModelError('INVALID_SETTINGS', `${k} must be a positive safe integer`);
    out[k] = settings[k];
  }
  if (out.maxTokens !== undefined && out.contextWindow !== undefined && out.maxTokens > out.contextWindow) throw new SharedModelError('INVALID_SETTINGS', 'maxTokens cannot exceed contextWindow');
  if (['custom', 'local'].includes(source) && (!out.baseURL || !out.protocol || requireModel && !out.model)) throw new SharedModelError('INVALID_SETTINGS', 'API source needs baseURL, protocol and a model before generation');
  return out;
}
function redactText(value, key, limit = 240) {
  let text = typeof value === 'string' ? value : '';
  if (key) text = text.split(key).join('[REDACTED]');
  return text.replace(/\b(?:sk|key)-[A-Za-z0-9_\-]{8,}/g, '[REDACTED]').slice(0, limit);
}
async function boundedJSON(response, maxBytes = 1024 * 1024) {
  if (!response.body) throw new SharedModelError('INVALID_RESPONSE', 'Provider returned an empty response');
  const reader = response.body.getReader(); const chunks = []; let size = 0;
  try {
    while (true) { const { done, value } = await reader.read(); if (done) break; size += value.byteLength; if (size > maxBytes) { await reader.cancel(); throw new SharedModelError('RESPONSE_TOO_LARGE', 'Provider response exceeded the size limit'); } chunks.push(value); }
  } finally { reader.releaseLock(); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new SharedModelError('INVALID_RESPONSE', 'Provider returned invalid JSON'); }
}

/** Shared model configuration; read/save/discover/test never expose API keys.
 * credentials contract: async set(ref, string), resolve(ref)->string|undefined,
 * describe(ref)->boolean|{set?:boolean,configured?:boolean,exists?:boolean}.
 * resolve() is Host-internal and deliberately returns apiKey for adapter wiring.
 */
export class SharedModelSettings {
  constructor({ file, credentials, resolveDsh, timeoutMs = 15000, fetch: fetchImpl = globalThis.fetch } = {}) {
    if (typeof file !== 'string' || !file) throw new TypeError('file is required');
    if (!credentials || typeof credentials.set !== 'function' || typeof credentials.resolve !== 'function') throw new TypeError('credentials.set/resolve are required');
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) throw new TypeError('timeoutMs must be positive');
    this.file = file; this.credentials = credentials; this.resolveDsh = resolveDsh; this.timeoutMs = timeoutMs; this.fetch = fetchImpl; this.saves = Promise.resolve();
  }
  async stored() {
    try { const parsed = JSON.parse(await readFile(this.file, 'utf8')); return clean(parsed); }
    catch (e) { if (e.code === 'ENOENT') return { source: 'backend' }; if (e instanceof SharedModelError) throw e; throw new SharedModelError('STORAGE_ERROR', 'Cannot read shared model settings'); }
  }
  async keyConfigured() {
    try {
      if (typeof this.credentials.describe === 'function') { const d = await this.credentials.describe(SHARED_MODEL_CREDENTIAL_REF); if (typeof d === 'boolean') return d; if (d && typeof d === 'object') { for (const k of ['set', 'configured', 'exists']) if (typeof d[k] === 'boolean') return d[k]; } }
      return Boolean(await this.credentials.resolve(SHARED_MODEL_CREDENTIAL_REF));
    } catch { throw new SharedModelError('CREDENTIAL_ERROR', 'Cannot inspect shared model credential'); }
  }
  async read() {
    const s = await this.stored();
    if (s.source === 'dsh') {
      const resolved = await this.resolve(s);
      const { apiKey, ...safe } = resolved;
      return { ...safe, keyConfigured: Boolean(apiKey) };
    }
    return { ...s, keyConfigured: await this.keyConfigured() };
  }
  save(settings, apiKey) {
    const operation = this.saves.then(async () => {
      const safe = clean(settings);
      if (apiKey !== undefined && typeof apiKey !== 'string') throw new SharedModelError('INVALID_SETTINGS', 'API key must be a string');
      const key = apiKey?.trim();
      if (key && /[\r\n\0]/.test(key)) throw new SharedModelError('INVALID_SETTINGS', 'API key contains invalid characters');
      if (key) { try { await this.credentials.set(SHARED_MODEL_CREDENTIAL_REF, key); } catch { throw new SharedModelError('CREDENTIAL_ERROR', 'Cannot store shared model credential'); } }
      const temp = this.file + '.' + randomUUID() + '.tmp';
      try { await mkdir(dirname(this.file), { recursive: true }); await writeFile(temp, JSON.stringify(safe, null, 2) + '\n', { mode: 0o600, flag: 'wx' }); await rename(temp, this.file); }
      catch { throw new SharedModelError('STORAGE_ERROR', 'Cannot save shared model settings'); }
      return this.read();
    });
    this.saves = operation.catch(() => {}); return operation;
  }
  async resolve(settings, { requireModel = true } = {}) {
    const s = settings === undefined ? await this.stored() : clean(settings, { requireModel });
    if (s.source === 'backend') return { ...s, apiKey: undefined };
    if (s.source === 'dsh') {
      if (typeof this.resolveDsh !== 'function') throw new SharedModelError('DSH_UNAVAILABLE', 'DSH model configuration is unavailable');
      let d; try { d = await this.resolveDsh(); } catch { throw new SharedModelError('DSH_UNAVAILABLE', 'Cannot resolve DSH model configuration'); }
      if (!d || typeof d !== 'object') throw new SharedModelError('DSH_UNAVAILABLE', 'DSH returned no model configuration');
      const safe = clean({ ...d, source: 'dsh' });
      return { ...safe, apiKey: typeof d.apiKey === 'string' ? d.apiKey : undefined };
    }
    let apiKey; try { apiKey = await this.credentials.resolve(SHARED_MODEL_CREDENTIAL_REF); } catch { throw new SharedModelError('CREDENTIAL_ERROR', 'Cannot resolve shared model credential'); }
    return { ...s, apiKey: typeof apiKey === 'string' ? apiKey : undefined };
  }
  async #call(settings, key, { signal, path, body } = {}) {
    try {
      const resolved = await this.resolve(settings, { requireModel: path !== '/models' });
      if (!resolved.baseURL || resolved.source === 'backend') throw new SharedModelError('UNSUPPORTED_SOURCE', 'This source uses backend-owned model configuration');
      const apiKey = typeof key === 'string' && key.trim() ? key.trim() : resolved.apiKey;
      if (apiKey && /[\r\n\0]/.test(apiKey)) throw new SharedModelError('INVALID_SETTINGS', 'Invalid API key');
      const timeout = AbortSignal.timeout(this.timeoutMs);
      let response;
      try {
        response = await this.fetch(endpointURL(resolved.baseURL) + path, { method: body ? 'POST' : 'GET', headers: { ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body(resolved)) : undefined, redirect: 'error', signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
      } catch { throw new SharedModelError(timeout.aborted ? 'TIMEOUT' : signal?.aborted ? 'ABORTED' : 'NETWORK_ERROR', 'Provider request did not complete; redirects are not followed'); }
      if (!response.ok) { try { await response.body?.cancel(); } catch {} return { ok: false, code: 'HTTP_ERROR', status: response.status, message: `Provider returned HTTP ${response.status}` }; }
      return { ok: true, data: await boundedJSON(response), resolved, apiKey };
    } catch (e) { return { ok: false, code: e instanceof SharedModelError ? e.code : 'REQUEST_ERROR', message: e instanceof SharedModelError ? e.message : 'Model request failed' }; }
  }
  async discover(settings, key, { signal } = {}) {
    const r = await this.#call(settings, key, { signal, path: '/models' });
    if (!r.ok) return r;
    const items = r.data?.data ?? r.data?.models;
    if (!Array.isArray(items)) return { ok: false, code: 'INVALID_RESPONSE', message: 'Provider response contains no model list' };
    const seen = new Set(); const models = [];
    for (const entry of items) {
      const id = typeof entry === 'string' ? entry : entry?.id;
      if (typeof id !== 'string' || !id.trim() || id.length > 512 || seen.has(id) || id === r.apiKey || /[\r\n\0]/.test(id)) continue;
      seen.add(id); const model = { id: redactText(id, r.apiKey, 512) };
      for (const [dest, aliases] of [['contextWindow', ['contextWindow', 'context_window', 'context_length']], ['maxTokens', ['maxTokens', 'max_tokens', 'max_output_tokens']]]) {
        for (const a of aliases) if (Number.isSafeInteger(entry?.[a]) && entry[a] > 0) { model[dest] = entry[a]; break; }
      }
      models.push(model); if (models.length >= 200) break;
    }
    return { ok: true, models, truncated: items.length > models.length };
  }
  async test(settings, key, { signal } = {}) {
    let s; try { s = await this.resolve(settings); } catch (e) { return { ok: false, code: e.code || 'REQUEST_ERROR', message: 'Cannot resolve model configuration' }; }
    if (!s.model || !s.protocol) return { ok: false, code: 'INVALID_SETTINGS', message: 'Model and protocol are required for a generation test' };
    const responses = ['responses', 'openai-responses'].includes(s.protocol);
    const r = await this.#call(settings, key, { signal, path: responses ? '/responses' : '/chat/completions', body: cfg => responses ? { model: cfg.model, input: 'Reply with only OK.', max_output_tokens: Math.min(cfg.maxTokens ?? 32, 32), stream: false } : { model: cfg.model, messages: [{ role: 'user', content: 'Reply with only OK.' }], max_tokens: Math.min(cfg.maxTokens ?? 32, 32), stream: false } });
    if (!r.ok) return r;
    if (r.data?.error) return { ok: false, code: 'PROVIDER_ERROR', message: 'Provider returned a model error' };
    const output = responses ? r.data.output_text ?? r.data.output?.flatMap(x => x.content ?? []).map(x => x.text ?? '').join('') : r.data.choices?.[0]?.message?.content;
    if (typeof output !== 'string' || !output.trim()) return { ok: false, code: 'INVALID_RESPONSE', message: 'Provider returned no generated text' };
    return { ok: true, status: 'completed', output: redactText(output, r.apiKey) };
  }
}
export default SharedModelSettings;

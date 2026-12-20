#!/usr/bin/env node
// kg-dsh-compat-mcp: Claude Code MCP server that brings the DSH preset tools and
// the 17 security plugins' model-facing tools directly into Claude Code.
//
// Tools:
//   - workflow / ralph / get_goal / create_goal / update_goal / schedule_* / present
//   - captured tools from the real DSH plugins (loading their original lib/index.js
//     with a small Cordis-free shim ctx): campaign-memory, redteam-results,
//     attack-atlas, trace-vault, stage-gate, scanner-tools, semgrep-audit.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';

const HOME = '/home/kali';
const WORKSPACE = process.env.KG_WORKSPACE || process.cwd();
const MODE = process.env.KG_COMPAT_MODE || 'pentest';
const SESSION_ID = process.env.KG_COMPAT_SESSION || `claude-${crypto.createHash('sha1').update(WORKSPACE).digest('hex').slice(0, 12)}`;
const STATE_DIR = path.join(HOME, '.dsh', 'kg-dsh-compat');
const GOALS_FILE = path.join(STATE_DIR, 'goals.json');
const SCHEDULES_FILE = path.join(STATE_DIR, 'schedules.json');
const DELIVERABLES_FILE = path.join(STATE_DIR, 'deliverables.jsonl');
const LOCK_FILE = path.join(STATE_DIR, 'state.lock');
const PLUGIN_ROOT = '/home/kali/keeygcn/skills_dsh_redteam/plugins';

fs.mkdirSync(STATE_DIR, { recursive: true });

// ───────────────────────── tiny helpers ─────────────────────────
function log(...a) { console.error('[kg-dsh-compat]', ...a); }
function randId(prefix) { return `${prefix}-${crypto.randomBytes(6).toString('hex')}`; }
function nowIso() { return new Date().toISOString(); }
function safeJson(v, fallback = null) { try { return JSON.parse(v); } catch { return fallback; } }
function hashObj(o) { return crypto.createHash('sha256').update(JSON.stringify(o)).digest('hex').slice(0, 24); }
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function withLock(fn) {
  let handle = null;
  for (let i = 0; i < 100; i++) {
    try {
      handle = await fs.promises.open(LOCK_FILE, 'wx');
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      try {
        const st = await fs.promises.stat(LOCK_FILE);
        if (Date.now() - st.mtimeMs > 10000) { await fs.promises.unlink(LOCK_FILE).catch(() => {}); continue; }
      } catch { /* retry */ }
      await sleep(25);
    }
  }
  if (!handle) throw new Error('state lock timeout');
  try { return await fn(); }
  finally {
    try { await handle.close(); } catch {}
    try { await fs.promises.unlink(LOCK_FILE); } catch {}
  }
}

function readJsonFile(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
async function writeJsonAtomic(file, data) {
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await fs.promises.writeFile(tmp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
  await fs.promises.rename(tmp, file);
}

// ───────────────────────── child claude helper ─────────────────────────
const AGENTS_FILE = path.join(STATE_DIR, 'agents.json');
function updateAgentRegistry(id, patch) {
  try {
    withLockSyncImpl(() => {
      const list = readJsonFile(AGENTS_FILE, []);
      const existing = list.find(a => a.id === id);
      if (existing) Object.assign(existing, patch);
      else list.push({ id, startedAt: new Date().toISOString(), ...patch });
      // keep recent 200
      if (list.length > 200) list.splice(0, list.length - 200);
      fs.writeFileSync(AGENTS_FILE + '.tmp', JSON.stringify(list, null, 2) + '\n', { mode: 0o600 });
      fs.renameSync(AGENTS_FILE + '.tmp', AGENTS_FILE);
    });
  } catch {}
}
function withLockSyncImpl(fn) {
  let fd = null;
  for (let i = 0; i < 80; i++) {
    try { fd = fs.openSync(LOCK_FILE, 'wx'); break; }
    catch (e) { if (e.code !== 'EEXIST') return; try { const st = fs.statSync(LOCK_FILE); if (Date.now() - st.mtimeMs > 8000) { try { fs.unlinkSync(LOCK_FILE); } catch {} continue; } } catch {} Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20); }
  }
  try { return fn(); } finally { if (fd !== null) { try { fs.closeSync(fd); } catch {} try { fs.unlinkSync(LOCK_FILE); } catch {} } }
}
function runClaudeRaw({ prompt, args, extraEnv = {}, timeoutMs, label, kind, cwd }) {
  return new Promise((resolve, reject) => {
    const childId = randId('agent');
    const env = { ...process.env };
    delete env.CLAUDECODE;
    delete env.CLAUDE_CODE_ENTRYPOINT;
    delete env.CLAUDE_CODE_SSE_PORT;
    env.HOME = HOME;
    env.KG_SUBAGENT = '1';
    env.KG_NO_ENV_SYNC = '1';
    Object.assign(env, extraEnv);
    updateAgentRegistry(childId, { id: childId, label: label || kind || 'child', kind: kind || 'child', status: 'running', parentSession: SESSION_ID, workspace: WORKSPACE, model: null });
    const child = spawn('/usr/local/bin/claude', args, { cwd: cwd || WORKSPACE, env, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    let timer = null;
    let done = false;
    const finish = (fn, v) => { if (done) return; done = true; if (timer) clearTimeout(timer); fn(v); };
    updateAgentRegistry(childId, { pid: child.pid });
    if (timeoutMs && timeoutMs > 0) timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, timeoutMs);
    child.stdout.on('data', d => { out += d.toString('utf8'); });
    child.stderr.on('data', d => { err += d.toString('utf8'); });
    child.on('error', e => { updateAgentRegistry(childId, { status: 'failed', endedAt: new Date().toISOString(), error: String(e.message || e).slice(0, 500) }); finish(reject, e); });
    child.on('close', code => {
      if (code !== 0 && !out.trim()) {
        updateAgentRegistry(childId, { status: 'failed', endedAt: new Date().toISOString(), exitCode: code, error: err.slice(-500) });
        return finish(reject, new Error(`claude child exit ${code}: ${err.slice(-800)}`));
      }
      let parsed = safeJson(out.trim());
      if (!parsed) {
        const lines = out.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
        for (let i = lines.length - 1; i >= 0; i--) { parsed = safeJson(lines[i]); if (parsed) break; }
      }
      if (!parsed) {
        updateAgentRegistry(childId, { status: 'failed', endedAt: new Date().toISOString(), exitCode: code, error: 'non-JSON output' });
        return finish(reject, new Error(`claude child returned non-JSON: ${out.slice(-500)}`));
      }
      if (parsed.is_error) {
        const msg = String(parsed.result || parsed.subtype || 'claude child error').slice(0, 1500);
        updateAgentRegistry(childId, { status: 'failed', endedAt: new Date().toISOString(), exitCode: code, error: msg.slice(0, 500), childSessionId: parsed.session_id || null });
        return finish(reject, new Error(msg));
      }
      updateAgentRegistry(childId, { status: 'completed', endedAt: new Date().toISOString(), exitCode: code, childSessionId: parsed.session_id || null, summary: String(parsed.result || '').slice(0, 500) });
      finish(resolve, { parsed, childId, sessionId: parsed.session_id || null });
    });
    try { child.stdin.write(prompt); child.stdin.end(); } catch {}
  });
}
function readAppEnv() {
  const out = {};
  try {
    for (const line of fs.readFileSync('/home/kali/keeygcn/.env', 'utf8').split(/\r?\n/)) {
      const s = line.trim();
      if (!s || s.startsWith('#') || !s.includes('=')) continue;
      let [k, v] = s.split('=');
      v = v.trim();
      if (v.length >= 2 && v[0] === v[v.length - 1] && (v[0] === '"' || v[0] === "'")) v = v.slice(1, -1);
      out[k.trim()] = v;
    }
  } catch {}
  return out;
}
async function runCodexChild({ prompt, schema, model, timeoutMs, label }) {
  const envFile = readAppEnv();
  let base = (envFile.OPENAI_BASE_URL || envFile.OPENAI_API_BASE || '').trim();
  if (!base && envFile.ANTHROPIC_BASE_URL) {
    base = envFile.ANTHROPIC_BASE_URL.trim().replace(/\/+$/, '');
    if (base.endsWith('/anthropic')) base = base.slice(0, -'/anthropic'.length);
    if (!base.endsWith('/v1')) base += '/v1';
  }
  const key = (envFile.OPENAI_API_KEY || envFile.ANTHROPIC_AUTH_TOKEN || envFile.ANTHROPIC_API_KEY || '').trim();
  const mdl = (model || envFile.OPENAI_MODEL || envFile.ANTHROPIC_MODEL || '').trim();
  if (!base || !key || !mdl) throw new Error('codex provider requires OPENAI_BASE_URL / OPENAI_API_KEY / OPENAI_MODEL in /home/kali/keeygcn/.env');
  const codexHome = path.join(STATE_DIR, 'codex-home');
  fs.mkdirSync(codexHome, { recursive: true });
  const tmpDir = path.join(STATE_DIR, 'workflows');
  fs.mkdirSync(tmpDir, { recursive: true });
  const tag = `${process.pid}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const outFile = path.join(tmpDir, `codex-last-${tag}.txt`);
  const args = ['exec', '--skip-git-repo-check', '--dangerously-bypass-approvals-and-sandbox', '--json', '--ephemeral', '-C', WORKSPACE, '-o', outFile, '-m', mdl,
    '-c', 'model_provider="keeygeen"', '-c', `model_providers.keeygeen={ name = "KeeyGeeN", base_url = "${base}", env_key = "KG_CODEX_API_KEY", wire_api = "responses" }`];
  let schemaFile = null;
  if (schema) { schemaFile = path.join(tmpDir, `codex-schema-${tag}.json`); fs.writeFileSync(schemaFile, JSON.stringify(schema)); args.push('--output-schema', schemaFile); }
  const env = { ...process.env, HOME, KG_SUBAGENT: '1', KG_CODEX_API_KEY: key, CODEX_HOME: codexHome };
  delete env.CLAUDECODE; delete env.CLAUDE_CODE_ENTRYPOINT;
  const childId = randId('agent');
  updateAgentRegistry(childId, { id: childId, label: label || 'codex', kind: 'codex', status: 'running', parentSession: SESSION_ID, workspace: WORKSPACE, model: mdl });
  const res = await new Promise((resolve) => {
    const ch = spawn('/opt/claude-toolchain/codex-toolchain/bin/codex', args, { cwd: WORKSPACE, env, stdio: ['pipe', 'pipe', 'pipe'] });
    updateAgentRegistry(childId, { pid: ch.pid });
    let out = '', err = '';
    const timer = timeoutMs && timeoutMs > 0 ? setTimeout(() => { try { ch.kill('SIGKILL'); } catch {} }, timeoutMs) : null;
    ch.stdout.on('data', d => { out += d.toString('utf8'); });
    ch.stderr.on('data', d => { err += d.toString('utf8'); });
    ch.on('error', e => { if (timer) clearTimeout(timer); resolve({ error: String(e.message || e), out, err }); });
    ch.on('close', code => { if (timer) clearTimeout(timer); resolve({ code, out, err }); });
    try { ch.stdin.write(prompt); ch.stdin.end(); } catch {}
  });
  let last = '';
  try { last = fs.readFileSync(outFile, 'utf8').trim(); } catch {}
  try { fs.unlinkSync(outFile); } catch {}
  if (schemaFile) { try { fs.unlinkSync(schemaFile); } catch {} }
  if (res.error) { updateAgentRegistry(childId, { status: 'failed', endedAt: new Date().toISOString(), error: res.error.slice(0, 500) }); throw new Error(res.error); }
  if (res.code !== 0 && !last) {
    updateAgentRegistry(childId, { status: 'failed', endedAt: new Date().toISOString(), exitCode: res.code, error: (res.err || res.out || '').slice(-500) });
    throw new Error(`codex exec exit ${res.code}: ${(res.err || res.out || '').slice(-1000)}`);
  }
  if (!last) {
    // fall back: try to scrape last agent_message from JSONL
    for (const line of (res.out || '').split(/\r?\n/).reverse()) {
      const j = safeJson(line.trim());
      if (j && j.type === 'item.completed' && j.item?.type === 'agent_message' && typeof j.item.text === 'string') { last = j.item.text.trim(); break; }
    }
  }
  updateAgentRegistry(childId, { status: 'completed', endedAt: new Date().toISOString(), exitCode: res.code, summary: last.slice(0, 500) });
  if (schema) {
    try { return JSON.parse(last); } catch { throw new Error('codex structured output was not valid JSON: ' + last.slice(0, 300)); }
  }
  return last;
}
async function runClaudeChild({ prompt, schema, model, timeoutMs, provider, label }) {
  if (provider === 'codex') return await runCodexChild({ prompt, schema, model, timeoutMs, label });
  const args = ['-p', '--output-format', 'json', '--dangerously-skip-permissions', '--no-session-persistence'];
  if (schema) args.push('--json-schema', JSON.stringify(schema));
  if (model) args.push('--model', model);
  if (process.env.KG_CLAUDE_AGENT) args.push('--agent', process.env.KG_CLAUDE_AGENT);
  if (process.env.KG_CLAUDE_MCP_CONFIG) args.push('--mcp-config', process.env.KG_CLAUDE_MCP_CONFIG, '--strict-mcp-config');
  if (provider === 'fork') {
    const { parsed } = await runClaudeForkRaw({ prompt, schema, model, timeoutMs, label });
    return schema ? (parsed.structured_output ?? null) : (parsed.result ?? '');
  }
  const { parsed } = await runClaudeRaw({ prompt, args, timeoutMs, label, kind: provider || 'workflow' });
  return schema ? (parsed.structured_output ?? null) : (parsed.result ?? '');
}
async function runClaudeForkRaw({ prompt, schema, model, timeoutMs, label }) {
  const sessFile = path.join(STATE_DIR, 'sessions', `by-cwd-${crypto.createHash('sha1').update(path.resolve(WORKSPACE)).digest('hex').slice(0, 16)}.json`);
  const sess = readJsonFile(sessFile, null);
  if (!sess || !sess.sessionId) throw new Error('no current Claude session metadata found for this workspace (SessionStart hook not fired yet)');
  const args = ['-p', '--output-format', 'json', '--dangerously-skip-permissions'];
  if (schema) args.push('--json-schema', JSON.stringify(schema));
  if (model) args.push('--model', model);
  if (process.env.KG_CLAUDE_AGENT) args.push('--agent', process.env.KG_CLAUDE_AGENT);
  if (process.env.KG_CLAUDE_MCP_CONFIG) args.push('--mcp-config', process.env.KG_CLAUDE_MCP_CONFIG, '--strict-mcp-config');
  args.push('--resume', sess.sessionId, '--fork-session');
  return await runClaudeRaw({ prompt, args, timeoutMs, label: label || 'fork', kind: 'fork' });
}

// ---- persistent live subagent manager (stream-json bidirectional stdin/stdout) ----
const LIVE_AGENTS = new Map();
function spawnLiveAgent({ label, fork }) {
  const id = randId('agent');
  const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--dangerously-skip-permissions'];
  if (process.env.KG_CLAUDE_AGENT) args.push('--agent', process.env.KG_CLAUDE_AGENT);
  if (process.env.KG_CLAUDE_MCP_CONFIG) args.push('--mcp-config', process.env.KG_CLAUDE_MCP_CONFIG, '--strict-mcp-config');
  if (fork) {
    const sessFile = path.join(STATE_DIR, 'sessions', `by-cwd-${crypto.createHash('sha1').update(path.resolve(WORKSPACE)).digest('hex').slice(0, 16)}.json`);
    const sess = readJsonFile(sessFile, null);
    if (!sess || !sess.sessionId) throw new Error('no current Claude session metadata found for this workspace (SessionStart hook not fired yet)');
    args.push('--resume', sess.sessionId, '--fork-session');
  }
  const env = { ...process.env, HOME, KG_SUBAGENT: '1', KG_NO_ENV_SYNC: '1' };
  delete env.CLAUDECODE; delete env.CLAUDE_CODE_ENTRYPOINT; delete env.CLAUDE_CODE_SSE_PORT;
  const ch = spawn('/usr/local/bin/claude', args, { cwd: WORKSPACE, env, stdio: ['pipe', 'pipe', 'pipe'] });
  const live = { id, child: ch, buffer: '', pendingResults: [], waiters: [], sessionId: null, closed: false, stderr: '', label: label || 'live', fork: !!fork };
  LIVE_AGENTS.set(id, live);
  updateAgentRegistry(id, { id, label: live.label, kind: fork ? 'persistent-fork' : 'persistent', status: 'running', parentSession: SESSION_ID, workspace: WORKSPACE, pid: ch.pid });
  ch.stdout.on('data', d => {
    live.buffer += d.toString('utf8');
    let idx;
    while ((idx = live.buffer.indexOf('\n')) >= 0) {
      const line = live.buffer.slice(0, idx); live.buffer = live.buffer.slice(idx + 1);
      if (!line.trim()) continue;
      let j; try { j = JSON.parse(line); } catch { continue; }
      if (j.type === 'system' && j.subtype === 'init' && j.session_id) { live.sessionId = j.session_id; updateAgentRegistry(id, { childSessionId: j.session_id }); }
      if (j.type === 'result') {
        const item = { result: j.result ?? '', is_error: j.is_error === true, subtype: j.subtype || '', sessionId: j.session_id || live.sessionId };
        updateAgentRegistry(id, { summary: String(item.result).slice(0, 500) });
        if (live.waiters.length) { const w = live.waiters.shift(); if (w.timer) clearTimeout(w.timer); w.resolve(item); }
        else live.pendingResults.push(item);
      }
    }
  });
  ch.stderr.on('data', d => { live.stderr += d.toString('utf8'); if (live.stderr.length > 8000) live.stderr = live.stderr.slice(-4000); });
  ch.on('close', code => {
    live.closed = true;
    updateAgentRegistry(id, { status: code === 0 ? 'completed' : 'failed', endedAt: new Date().toISOString(), exitCode: code });
    while (live.waiters.length) { const w = live.waiters.shift(); if (w.timer) clearTimeout(w.timer); w.reject(new Error(`persistent agent exited (code ${code})`)); }
    LIVE_AGENTS.delete(id);
  });
  ch.on('error', e => {
    live.closed = true;
    updateAgentRegistry(id, { status: 'failed', endedAt: new Date().toISOString(), error: String(e.message || e).slice(0, 500) });
    while (live.waiters.length) { const w = live.waiters.shift(); if (w.timer) clearTimeout(w.timer); w.reject(e); }
    LIVE_AGENTS.delete(id);
  });
  return live;
}
function liveSend(live, message) {
  if (live.closed) throw new Error('agent process has exited');
  live.child.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: message }] }, parent_tool_use_id: null }) + '\n');
}
function liveWait(live, timeoutMs) {
  if (live.pendingResults.length) return Promise.resolve(live.pendingResults.shift());
  if (live.closed) return Promise.reject(new Error('agent process has exited'));
  return new Promise((resolve, reject) => {
    const w = { resolve, reject, timer: null };
    if (timeoutMs > 0) w.timer = setTimeout(() => { const i = live.waiters.indexOf(w); if (i >= 0) live.waiters.splice(i, 1); resolve({ timed_out: true }); }, timeoutMs);
    live.waiters.push(w);
  });
}

// ───────────────────────── core DSH tool implementations ─────────────────────────
const TOOLS = new Map();
function tool(name, description, inputSchema, handler) {
  TOOLS.set(name, { name, description, inputSchema, handler });
}

// ---- Workflow ----
function workflowRun({ meta, script, args }) {
  return new Promise(async (resolve) => {
    const maxConcurrent = Number(process.env.KG_WORKFLOW_CONCURRENCY || 8);
    const maxTotal = Number(process.env.KG_WORKFLOW_MAX_AGENTS || 200);
    let started = 0, active = 0;
    const waiters = [];
    const acquire = () => active < maxConcurrent ? (active++, Promise.resolve()) : new Promise(r => waiters.push(() => { active++; r(); }));
    const release = () => { active--; const n = waiters.shift(); if (n) n(); };
    class FatalError extends Error {}
    const phaseSet = () => {};
    const context = vm.createContext({});
    const scriptWrap = `(async () => {\n${script}\n})()`;
    let compiled;
    try { compiled = new vm.Script(scriptWrap, { filename: `workflow:${meta?.name || 'unnamed'}` }); }
    catch (e) { return resolve({ error: `workflow script does not parse: ${e}`, agentsStarted: 0 }); }

    const agent = async (prompt, opts = {}) => {
      if (typeof prompt !== 'string' || !prompt.length) throw new FatalError('agent() requires a non-empty prompt string');
      if (opts === null || typeof opts !== 'object' || Array.isArray(opts)) throw new FatalError('agent() options must be an object');
      for (const k of Object.keys(opts)) {
        if (!['label', 'phase', 'schema', 'provider', 'model'].includes(k)) throw new FatalError(`agent() option "${k}" is not recognized (supported: label, phase, schema, provider, model)`);
      }
      if (started >= maxTotal) throw new FatalError(`this run reached its total agent cap (${maxTotal})`);
      started++;
      await acquire();
      try {
        if (opts.schema !== undefined) {
          if (!opts.schema || typeof opts.schema !== 'object' || opts.schema.type !== 'object') throw new FatalError('agent() schema must be an object-rooted JSON schema');
        }
        try {
          return await runClaudeChild({ prompt, schema: opts.schema, model: opts.model, provider: opts.provider, label: opts.label || `phase:${opts.phase || 'agent'}`, timeoutMs: Number(process.env.KG_SUBAGENT_TIMEOUT_MS || 1800000) });
        } catch (e) {
          log('workflow child failed:', String(e.message || e).slice(0, 300));
          return null;
        }
      } finally { release(); }
    };
    const parallel = async (thunks) => {
      if (!Array.isArray(thunks)) throw new FatalError('parallel() requires an array of zero-argument functions');
      return Promise.all(thunks.map(async (thunk, i) => {
        if (typeof thunk !== 'function') throw new FatalError(`parallel() item ${i} is not a function`);
        try { return await thunk(); } catch (e) { if (e instanceof FatalError) throw e; return null; }
      }));
    };
    const pipeline = async (items, ...stages) => {
      if (!Array.isArray(items)) throw new FatalError('pipeline() requires an items array');
      if (stages.length === 0) throw new FatalError('pipeline() requires at least one stage function');
      for (const [i, st] of stages.entries()) if (typeof st !== 'function') throw new FatalError(`pipeline() stage ${i} is not a function`);
      return Promise.all(items.map(async (item, idx) => {
        let value = item;
        try { for (const st of stages) value = await st(value, item, idx); return value; }
        catch (e) { if (e instanceof FatalError) throw e; return null; }
      }));
    };
    const phase = (title) => { if (typeof title !== 'string' || !title.length) throw new FatalError('phase() requires a non-empty title string'); log(`workflow ${meta?.name}: phase ${title}`); phaseSet(title); };
    const wlog = (message) => { if (typeof message !== 'string') throw new FatalError('log() requires a message string'); log(`workflow ${meta?.name}: ${message}`); };
    const safeSetTimeout = (fn, ms, ...rest) => setTimeout(fn, ms, ...rest);
    const safeClearTimeout = (id) => clearTimeout(id);
    for (const [k, v] of Object.entries({ agent, parallel, pipeline, phase, log: wlog, args: args === undefined ? null : args, setTimeout: safeSetTimeout, clearTimeout: safeClearTimeout })) {
      Object.defineProperty(context, k, { value: typeof v === 'function' ? Object.freeze(v) : v, enumerable: true, writable: false, configurable: false });
    }
    try {
      const raw = await compiled.runInContext(context, { timeout: 5000 });
      const val = await raw;
      let materialized;
      try { materialized = val === undefined ? null : JSON.parse(JSON.stringify(val)); }
      catch (e) { return resolve({ error: `the workflow's return value is not plain JSON data: ${e}`, agentsStarted: started }); }
      resolve({ value: materialized, agentsStarted: started });
    } catch (e) {
      resolve({ error: String(e?.stack || e?.message || e), agentsStarted: started });
    }
  });
}

tool('workflow', 'Run a JavaScript orchestration script that fans out fresh subagents (Claude Code child sessions) and returns the script\'s final JSON value. Use only when the user explicitly requests a workflow or large multi-agent orchestration. The script has top-level await and globals agent(prompt, opts?), parallel(thunks), pipeline(items, ...stages), phase(title), log(msg), args. agent() returns text or structured JSON (when opts.schema is provided), or null on child failure.', {
  type: 'object',
  properties: {
    meta: { type: 'object', description: 'Identity: { name, description, whenToUse?, phases? }', properties: { name: { type: 'string' }, description: { type: 'string' }, whenToUse: { type: 'string' }, phases: { type: 'array', items: { type: 'object' } } }, required: ['name', 'description'], additionalProperties: true },
    script: { type: 'string', description: 'Plain JavaScript body (no export const meta). Runs with top-level await.' },
    args: { type: 'object', description: 'Optional JSON object exposed to the script as args', additionalProperties: true },
    run_in_background: { type: 'boolean', description: 'Accepted for compatibility; execution is foreground in Claude Code.' },
  },
  required: ['meta', 'script'],
  additionalProperties: false,
}, async ({ meta, script, args, run_in_background }) => {
  if (!meta || typeof meta.name !== 'string' || !meta.name.trim() || typeof meta.description !== 'string' || !meta.description.trim()) {
    return { content: [{ type: 'text', text: 'Error: workflow meta requires non-empty name and description' }], isError: true };
  }
  if (typeof script !== 'string' || !script.trim()) return { content: [{ type: 'text', text: 'Error: workflow script is required' }], isError: true };
  if (run_in_background === true) {
    const wfDir = path.join(STATE_DIR, 'workflows');
    fs.mkdirSync(wfDir, { recursive: true });
    const jobId = randId('wfjob');
    const runId = randId('wfrun');
    const jobFile = path.join(wfDir, `${jobId}.json`);
    const job = { jobId, runId, status: 'running', meta, script, args: args === undefined ? null : args, workspace: WORKSPACE, startedAt: new Date().toISOString() };
    await writeJsonAtomic(jobFile, job);
    const child = spawn('/usr/bin/node', [process.argv[1], '--workflow-worker', jobFile], { cwd: WORKSPACE, env: { ...process.env, HOME, KG_SUBAGENT: '1' }, detached: true, stdio: 'ignore' });
    child.unref();
    return { content: [{ type: 'text', text: JSON.stringify({ kind: 'background', jobId, runId, meta: meta.name, note: 'use mcp__dshcompat__workflow_output with jobId (optional wait_seconds) to read the result; workflow_status for state' }, null, 2) }], isError: false };
  }
  const r = await workflowRun({ meta, script, args });
  if (r.error) return { content: [{ type: 'text', text: `Error: workflow run failed: ${r.error}` }], isError: true };
  const pretty = JSON.stringify(r.value, null, 2);
  const truncated = pretty.length > 50000 ? pretty.slice(0, 50000) + '\n...[truncated]' : pretty;
  return { content: [{ type: 'text', text: `workflow "${meta.name}" completed (${r.agentsStarted} agent${r.agentsStarted === 1 ? '' : 's'}).\nReturn value:\n${truncated}` }], isError: false };
});

function workflowJobFile(jobId) {
  if (typeof jobId !== 'string' || !/^wfjob-[a-f0-9]{8,}$/.test(jobId)) throw new Error('invalid jobId');
  return path.join(STATE_DIR, 'workflows', `${jobId}.json`);
}
tool('workflow_status', 'Read the status of a background workflow job started with workflow(run_in_background=true).', {
  type: 'object', properties: { jobId: { type: 'string' } }, required: ['jobId'], additionalProperties: false,
}, async ({ jobId }) => {
  try {
    const job = readJsonFile(workflowJobFile(jobId), null);
    if (!job) return { content: [{ type: 'text', text: `Error: workflow job ${jobId} not found` }], isError: true };
    return { content: [{ type: 'text', text: JSON.stringify({ jobId, status: job.status, startedAt: job.startedAt, endedAt: job.endedAt || null, agentsStarted: job.agentsStarted ?? null, error: job.error || null }, null, 2) }], isError: false };
  } catch (e) { return { content: [{ type: 'text', text: `Error: ${e.message}` }], isError: true }; }
});
tool('workflow_output', 'Read a background workflow result. Waits up to wait_seconds (max 30) if still running. Returns the same rendered result as the foreground workflow tool.', {
  type: 'object', properties: { jobId: { type: 'string' }, wait_seconds: { type: 'integer' } }, required: ['jobId'], additionalProperties: false,
}, async ({ jobId, wait_seconds }) => {
  let file;
  try { file = workflowJobFile(jobId); } catch (e) { return { content: [{ type: 'text', text: `Error: ${e.message}` }], isError: true }; }
  const budget = Math.max(0, Math.min(30, Number(wait_seconds || 0))) * 1000;
  const deadline = Date.now() + budget;
  let job = readJsonFile(file, null);
  while (job && job.status === 'running' && Date.now() < deadline) { await sleep(500); job = readJsonFile(file, null); }
  if (!job) return { content: [{ type: 'text', text: `Error: workflow job ${jobId} not found` }], isError: true };
  if (job.status === 'running') return { content: [{ type: 'text', text: JSON.stringify({ kind: 'background', jobId, status: 'running', note: 'still running; call workflow_output again' }) }], isError: false };
  if (job.status === 'error') return { content: [{ type: 'text', text: `Error: workflow run failed: ${job.error}` }], isError: true };
  const pretty = JSON.stringify(job.result, null, 2);
  const truncated = pretty.length > 50000 ? pretty.slice(0, 50000) + '\n...[truncated]' : pretty;
  return { content: [{ type: 'text', text: `workflow "${job.meta?.name}" completed (${job.agentsStarted ?? 0} agent${job.agentsStarted === 1 ? '' : 's'}).\nReturn value:\n${truncated}` }], isError: false };
});

// ---- web_fetch (curl-backed, avoids Claude Code WebFetch domain-verification failure) ----
tool('web_fetch', 'Fetch an HTTP(S) URL through the configured proxy and return readable text (HTML tags stripped). Use this when the native WebFetch tool fails domain verification or you need raw page content.', {
  type: 'object',
  properties: { url: { type: 'string', description: 'http(s) URL to fetch' }, max_chars: { type: 'integer', description: 'Max characters to return (default 20000, max 100000)' } },
  required: ['url'], additionalProperties: false,
}, async ({ url, max_chars }) => {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return { content: [{ type: 'text', text: 'Error: url must be an http(s) URL' }], isError: true };
  const limit = Math.max(1000, Math.min(100000, Number(max_chars || 20000)));
  const curlArgs = ['-sS', '-L', '--max-time', '30', '--max-filesize', '4000000', '-A', 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36', '-w', '\n__KG_META__%{http_code}|%{content_type}', url];
  const env = { ...process.env, HOME };
  const res = await new Promise((resolve) => {
    const ch = spawn('/usr/bin/curl', curlArgs, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    let size = 0;
    const timer = setTimeout(() => { try { ch.kill('SIGKILL'); } catch {} }, 35000);
    ch.stdout.on('data', d => { size += d.length; if (size <= 5000000) out += d.toString('utf8'); });
    ch.stderr.on('data', d => { err += d.toString('utf8'); });
    ch.on('error', e => { clearTimeout(timer); resolve({ error: String(e.message || e) }); });
    ch.on('close', code => { clearTimeout(timer); resolve({ code, out, err }); });
  });
  if (res.error) return { content: [{ type: 'text', text: `web_fetch error: ${res.error}` }], isError: true };
  const idx = (res.out || '').lastIndexOf('__KG_META__');
  if (idx < 0) return { content: [{ type: 'text', text: `web_fetch failed (curl exit ${res.code}): ${(res.err || '').slice(-500)}` }], isError: true };
  const body = res.out.slice(0, idx);
  const meta = res.out.slice(idx + '__KG_META__'.length).trim();
  const [status, ctype] = meta.split('|');
  let text = body.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ');
  if (/html/i.test(ctype || '') || /<html/i.test(text.slice(0, 2000))) {
    text = text.replace(/<\/(p|div|li|tr|h[1-6]|section|article|br)>/gi, '\n').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ');
    text = text.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)));
  }
  text = text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/[ \t]{2,}/g, ' ').trim();
  if (!/^2\d\d$/.test(status || '')) return { content: [{ type: 'text', text: `web_fetch HTTP ${status} (${ctype || 'unknown'})\n\n${text.slice(0, limit)}` }], isError: true };
  return { content: [{ type: 'text', text: `web_fetch ${url} (HTTP ${status}, ${ctype || 'unknown'})\n\n${text.slice(0, limit)}` }], isError: false };
});

// ---- subagent fork / list / stop ---- 
tool('subagent_fork', 'Fork the current Claude Code conversation into a fresh child session (inherits parent context via --fork-session) and run a prompt in it; returns the child final answer. Parallel to DSH subagent_fork.', {
  type: 'object', properties: { prompt: { type: 'string', description: 'Task for the forked child' }, label: { type: 'string' }, model: { type: 'string' } }, required: ['prompt'], additionalProperties: false,
}, async ({ prompt, label, model }) => {
  if (typeof prompt !== 'string' || !prompt.trim()) return { content: [{ type: 'text', text: 'Error: prompt is required' }], isError: true };
  try {
    const { parsed } = await runClaudeForkRaw({ prompt, model, label: label || 'subagent_fork', timeoutMs: Number(process.env.KG_SUBAGENT_TIMEOUT_MS || 1800000) });
    return { content: [{ type: 'text', text: String(parsed.result ?? JSON.stringify(parsed.structured_output ?? '')) }], isError: false };
  } catch (e) { return { content: [{ type: 'text', text: `Error: subagent_fork failed: ${String(e.message || e).slice(0, 800)}` }], isError: true }; }
});
tool('subagent_spawn', 'Spawn a persistent, continuable child Claude session (stream-json bidirectional). Returns id; use subagent_send to send messages and subagent_wait to read replies. Set fork=true to fork the current conversation context. Unlike DSH spawn it shares no context unless fork=true.', {
  type: 'object', properties: { label: { type: 'string' }, fork: { type: 'boolean' } }, additionalProperties: false,
}, async ({ label, fork }) => {
  try {
    const live = spawnLiveAgent({ label: label || 'spawn', fork: fork === true });
    return { content: [{ type: 'text', text: JSON.stringify({ ok: true, id: live.id, status: 'running', fork: live.fork, note: 'use subagent_send(id, message) then subagent_wait(id)' }, null, 2) }], isError: false };
  } catch (e) { return { content: [{ type: 'text', text: `Error: subagent_spawn failed: ${String(e.message || e).slice(0, 800)}` }], isError: true }; }
});
tool('subagent_send', 'Send a message to a running persistent child from subagent_spawn/list_agents. Waits up to wait_seconds (default 90, max 600) for the next reply; set wait_seconds=0 to return immediately after writing the message and call subagent_wait later.', {
  type: 'object', properties: { id: { type: 'string' }, message: { type: 'string' }, wait_seconds: { type: 'integer' } }, required: ['id', 'message'], additionalProperties: false,
}, async ({ id, message, wait_seconds }) => {
  if (typeof message !== 'string' || !message.trim()) return { content: [{ type: 'text', text: 'Error: message is required' }], isError: true };
  const live = LIVE_AGENTS.get(id);
  if (!live) {
    const a = readJsonFile(AGENTS_FILE, []).find(x => x.id === id);
    return { content: [{ type: 'text', text: `Error: agent ${id} is not live${a ? ` (status=${a.status})` : ''}; use subagent_spawn or subagent_fork` }], isError: true };
  }
  try {
    liveSend(live, message);
    const waitMs = wait_seconds === undefined ? 90000 : Math.max(0, Math.min(600, Number(wait_seconds) || 0)) * 1000;
    if (waitMs === 0) return { content: [{ type: 'text', text: JSON.stringify({ ok: true, id, sent: true, status: 'running', note: 'message written; call subagent_wait(id)' }) }], isError: false };
    const r = await liveWait(live, waitMs);
    if (r.timed_out) return { content: [{ type: 'text', text: JSON.stringify({ ok: true, id, sent: true, timed_out: true, status: 'running', note: 'no reply yet; call subagent_wait(id)' }) }], isError: false };
    return { content: [{ type: 'text', text: JSON.stringify({ ok: !r.is_error, id, session_id: r.sessionId, result: r.result, is_error: r.is_error }, null, 2) }], isError: false };
  } catch (e) { return { content: [{ type: 'text', text: `Error: subagent_send failed: ${String(e.message || e).slice(0, 800)}` }], isError: true }; }
});
tool('subagent_wait', 'Wait for the next reply/result from a persistent child agent. Waits up to wait_seconds (default 120, max 600). Returns timed_out=true when no result arrived yet.', {
  type: 'object', properties: { id: { type: 'string' }, wait_seconds: { type: 'integer' } }, required: ['id'], additionalProperties: false,
}, async ({ id, wait_seconds }) => {
  const live = LIVE_AGENTS.get(id);
  if (!live) return { content: [{ type: 'text', text: `Error: agent ${id} is not live` }], isError: true };
  const waitMs = Math.max(1, Math.min(600, Number(wait_seconds || 120))) * 1000;
  try {
    const r = await liveWait(live, waitMs);
    if (r.timed_out) return { content: [{ type: 'text', text: JSON.stringify({ ok: true, id, timed_out: true, status: 'running' }) }], isError: false };
    return { content: [{ type: 'text', text: JSON.stringify({ ok: !r.is_error, id, session_id: r.sessionId, result: r.result, is_error: r.is_error }, null, 2) }], isError: false };
  } catch (e) { return { content: [{ type: 'text', text: `Error: subagent_wait failed: ${String(e.message || e).slice(0, 800)}` }], isError: true }; }
});
tool('list_agents', 'List recent Claude child agents spawned by this compat server (workflow/ralph/subagent_fork/subagent_spawn), with status and IDs usable with subagent_send/subagent_wait/subagent_stop.', { type: 'object', properties: { limit: { type: 'integer' } }, additionalProperties: false }, async ({ limit }) => {
  const list = readJsonFile(AGENTS_FILE, []);
  const out = list.slice(-Math.max(1, Math.min(100, Number(limit || 20))));
  return { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }], isError: false };
});
tool('subagent_stop', 'Stop a running Claude child agent previously listed by list_agents (sends SIGTERM/SIGKILL to the child process).', { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false }, async ({ id }) => {
  const list = readJsonFile(AGENTS_FILE, []);
  const a = list.find(x => x.id === id);
  if (!a) return { content: [{ type: 'text', text: JSON.stringify({ id, stopped: false, code: 'not_found' }) }], isError: false };
  if (a.status !== 'running' || !a.pid) return { content: [{ type: 'text', text: JSON.stringify({ id, stopped: false, code: 'not_running', status: a.status }) }], isError: false };
  try { process.kill(a.pid, 'SIGTERM'); await sleep(500); try { process.kill(a.pid, 'SIGKILL'); } catch {} a.status = 'stopped'; a.endedAt = new Date().toISOString(); fs.writeFileSync(AGENTS_FILE, JSON.stringify(list, null, 2) + '\n', { mode: 0o600 }); return { content: [{ type: 'text', text: JSON.stringify({ id, stopped: true, code: 'signal_sent' }) }], isError: false }; }
  catch (e) { return { content: [{ type: 'text', text: `Error: ${e.message}` }], isError: true }; }
});
// ---- Ralph ----
const RALPH_SCHEMA = {
  type: 'object',
  properties: {
    status: { type: 'string', enum: ['continue', 'complete', 'blocked'] },
    summary: { type: 'string' },
    evidence: { type: 'array', items: { type: 'string' } },
    nextSteps: { type: 'array', items: { type: 'string' } },
    blocker: { type: 'string' },
  },
  required: ['status', 'summary', 'evidence', 'nextSteps', 'blocker'],
  additionalProperties: false,
};
function validateRalphReport(r) {
  if (!r || typeof r !== 'object') return 'report is not an object';
  if (!['continue', 'complete', 'blocked'].includes(r.status)) return 'invalid status';
  if (typeof r.summary !== 'string' || !r.summary.trim()) return 'summary must be non-empty';
  if (!Array.isArray(r.evidence) || r.evidence.some(x => typeof x !== 'string' || !x.trim())) return 'evidence must contain non-empty strings';
  if (!Array.isArray(r.nextSteps) || r.nextSteps.some(x => typeof x !== 'string' || !x.trim())) return 'nextSteps must contain non-empty strings';
  if (typeof r.blocker !== 'string' || r.blocker !== r.blocker.trim()) return 'blocker must be a normalized string';
  if (r.status === 'continue' && (r.nextSteps.length === 0 || r.blocker !== '')) return 'continue needs nextSteps and empty blocker';
  if (r.status === 'complete' && (r.evidence.length === 0 || r.nextSteps.length !== 0 || r.blocker !== '')) return 'complete needs evidence, no nextSteps and empty blocker';
  if (r.status === 'blocked' && !r.blocker.trim()) return 'blocked needs a concrete blocker';
  return '';
}
tool('ralph', 'Run a foreground fresh-agent Ralph loop toward one immutable objective: each round starts a fresh Claude child (no parent conversation), the shared workspace is long-term memory, and only a bounded structured report crosses rounds. Use only when the direct human explicitly asks for Ralph or fresh-agent iteration.', {
  type: 'object',
  properties: {
    objective: { type: 'string', description: 'Immutable objective for every round' },
    maxRounds: { type: 'integer', description: 'Maximum rounds (default and ceiling 64)' },
  },
  required: ['objective'],
  additionalProperties: false,
}, async ({ objective, maxRounds }) => {
  if (typeof objective !== 'string' || !objective.trim()) return { content: [{ type: 'text', text: 'Error: objective is required' }], isError: true };
  const ceiling = Number(process.env.KG_RALPH_MAX_ROUNDS || 64);
  let max = maxRounds === undefined ? ceiling : Number(maxRounds);
  if (!Number.isInteger(max) || max < 1 || max > ceiling) return { content: [{ type: 'text', text: `Error: maxRounds must be an integer between 1 and ${ceiling}` }], isError: true };
  let previous = null;
  for (let round = 1; round <= max; round++) {
    const prompt = [
      `You are a fresh Ralph worker in round ${round} of ${max}. There is no parent conversation; the shared workspace (${WORKSPACE}) is the only durable memory between rounds.`,
      `Immutable objective:\n${objective}`,
      previous ? `Previous round report (JSON):\n${JSON.stringify(previous, null, 2)}` : 'Previous round report: none (this is the first round).',
      'Inspect and advance the workspace, then return ONLY one JSON report with exact keys: status ("continue"|"complete"|"blocked"), summary (non-empty string), evidence (array of non-empty strings), nextSteps (array of non-empty strings), blocker (string). Rules: continue requires at least one nextSteps and an empty blocker; complete requires concrete evidence, empty nextSteps and empty blocker; blocked requires a concrete blocker and is only for conditions no worker can resolve without human or external change. Keep string values trimmed.',
    ].join('\n\n');
    let report;
    try { report = await runClaudeChild({ prompt, schema: RALPH_SCHEMA, label: `ralph-round-${round}`, timeoutMs: Number(process.env.KG_SUBAGENT_TIMEOUT_MS || 1800000) }); }
    catch (e) { return { content: [{ type: 'text', text: `Error: Ralph round ${round} failed: ${String(e.message || e).slice(0, 800)}\nLast report: ${JSON.stringify(previous)}` }], isError: true }; }
    const bad = validateRalphReport(report);
    if (bad) return { content: [{ type: 'text', text: `Error: Ralph round ${round} returned an invalid report: ${bad}` }], isError: true };
    previous = report;
    if (report.status === 'complete') return { content: [{ type: 'text', text: `Ralph worker reported completion after ${round} round${round === 1 ? '' : 's'}.\nFinal report:\n${JSON.stringify(report, null, 2)}` }], isError: false };
    if (report.status === 'blocked') return { content: [{ type: 'text', text: `Ralph worker reported a blocker after ${round} round${round === 1 ? '' : 's'}.\nFinal report:\n${JSON.stringify(report, null, 2)}` }], isError: false };
  }
  return { content: [{ type: 'text', text: `Ralph loop reached the round limit (${max}) (budget-limited).\nLast report:\n${JSON.stringify(previous, null, 2)}` }], isError: false };
});

// ---- Goal tools ----
function goalStoreRead() { return readJsonFile(GOALS_FILE, {}); }
tool('get_goal', 'Read the current persisted goal for this project session; returns { goal: null } when none is current.', { type: 'object', properties: {}, additionalProperties: false }, async () => {
  const goals = goalStoreRead();
  const g = goals[SESSION_ID] || null;
  return { content: [{ type: 'text', text: JSON.stringify({ goal: g, activation: Boolean(g && g.phase === 'active') }, null, 2) }], isError: false };
});
tool('create_goal', 'Create one long-running goal from a direct human request. Fails when an active/paused goal already exists.', {
  type: 'object',
  properties: { objective: { type: 'string', description: 'Goal objective' }, max_goal_rounds: { type: 'integer', description: 'Optional round cap' } },
  required: ['objective'], additionalProperties: false,
}, async ({ objective, max_goal_rounds }) => {
  if (typeof objective !== 'string' || !objective.trim()) return { content: [{ type: 'text', text: 'Error: objective is required' }], isError: true };
  if (max_goal_rounds !== undefined && (!Number.isSafeInteger(max_goal_rounds) || max_goal_rounds < 1)) return { content: [{ type: 'text', text: 'Error: max_goal_rounds must be a positive integer' }], isError: true };
  return await withLock(async () => {
    const goals = goalStoreRead();
    const cur = goals[SESSION_ID];
    if (cur && !['completed', 'blocked', 'failed'].includes(cur.phase)) return { content: [{ type: 'text', text: `Error: an existing goal (${cur.id}) is still ${cur.phase}; complete it first` }], isError: true };
    const g = { id: randId('goal'), revision: 1, objective: objective.trim(), phase: 'active', roundsStarted: 0, maxGoalRounds: max_goal_rounds || 10, createdAt: nowIso(), updatedAt: nowIso() };
    goals[SESSION_ID] = g;
    await writeJsonAtomic(GOALS_FILE, goals);
    return { content: [{ type: 'text', text: JSON.stringify({ goal: g, activation: true }, null, 2) }], isError: false };
  });
});
tool('update_goal', 'Update the current goal: edit (objective / max_goal_rounds), pause, resume, complete, or blocked. Must pass the exact goal_id and revision from get_goal; blocked requires a concrete blocked_reason.', {
  type: 'object',
  properties: {
    goal_id: { type: 'string' }, revision: { type: 'integer' },
    action: { type: 'string', enum: ['edit', 'pause', 'resume', 'complete', 'blocked'] },
    objective: { type: 'string' }, max_goal_rounds: { type: 'integer' }, blocked_reason: { type: 'string' },
  },
  required: ['goal_id', 'revision', 'action'], additionalProperties: false,
}, async (args) => {
  return await withLock(async () => {
    const goals = goalStoreRead();
    const g = goals[SESSION_ID];
    if (!g) return { content: [{ type: 'text', text: 'Error: no current goal' }], isError: true };
    if (g.id !== args.goal_id || g.revision !== args.revision) return { content: [{ type: 'text', text: `Error: goal id/revision mismatch (current ${g.id} rev ${g.revision})` }], isError: true };
    const action = args.action;
    if (action === 'edit') {
      if (args.objective === undefined && args.max_goal_rounds === undefined) return { content: [{ type: 'text', text: 'Error: edit requires objective and/or max_goal_rounds' }], isError: true };
      if (args.objective !== undefined) { if (typeof args.objective !== 'string' || !args.objective.trim()) return { content: [{ type: 'text', text: 'Error: invalid objective' }], isError: true }; g.objective = args.objective.trim(); }
      if (args.max_goal_rounds !== undefined) { if (!Number.isSafeInteger(args.max_goal_rounds) || args.max_goal_rounds < 1) return { content: [{ type: 'text', text: 'Error: invalid max_goal_rounds' }], isError: true }; g.maxGoalRounds = args.max_goal_rounds; }
    } else if (action === 'pause') {
      if (g.phase !== 'active') return { content: [{ type: 'text', text: `Error: cannot pause phase ${g.phase}` }], isError: true };
      g.phase = 'paused';
    } else if (action === 'resume') {
      if (!['paused', 'blocked'].includes(g.phase)) return { content: [{ type: 'text', text: `Error: cannot resume phase ${g.phase}` }], isError: true };
      g.phase = 'active'; delete g.blockedReason;
    } else if (action === 'complete') {
      if (!['active', 'paused', 'blocked'].includes(g.phase)) return { content: [{ type: 'text', text: `Error: cannot complete phase ${g.phase}` }], isError: true };
      g.phase = 'completed';
    } else if (action === 'blocked') {
      if (!['active', 'paused'].includes(g.phase)) return { content: [{ type: 'text', text: `Error: cannot block phase ${g.phase}` }], isError: true };
      if (typeof args.blocked_reason !== 'string' || !args.blocked_reason.trim()) return { content: [{ type: 'text', text: 'Error: blocked requires blocked_reason' }], isError: true };
      g.phase = 'blocked'; g.blockedReason = args.blocked_reason.trim();
    } else return { content: [{ type: 'text', text: 'Error: unknown action' }], isError: true };
    g.revision += 1; g.updatedAt = nowIso();
    goals[SESSION_ID] = g;
    await writeJsonAtomic(GOALS_FILE, goals);
    return { content: [{ type: 'text', text: JSON.stringify({ goal: g }, null, 2) }], isError: false };
  });
});

// ---- Schedule tools (CRUD; kg-reminder-scheduler supervisor fires due prompts) ----
function getTzParts(date, tz) {
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short', hourCycle: 'h23' });
  const parts = Object.fromEntries(fmt.formatToParts(date).filter(p => p.type !== 'literal').map(p => [p.type, p.value]));
  const wd = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }[parts.weekday];
  return { year: +parts.year, month: +parts.month, day: +parts.day, hour: +parts.hour, minute: +parts.minute, second: +parts.second, weekday: wd };
}
function zonedToUtc(y, mo, d, h, mi, s, tz) {
  const target = Date.UTC(y, mo - 1, d, h, mi, s);
  let guess = target;
  for (let i = 0; i < 4; i++) {
    const p = getTzParts(new Date(guess), tz);
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    const diff = target - asUtc;
    if (diff === 0) break;
    guess += diff;
  }
  return guess;
}
function parseHMTime(t) {
  const m = /^(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(String(t || '').trim());
  if (!m) return null;
  const h = +m[1], mi = +m[2], s = m[3] ? +m[3] : 0;
  if (h > 23 || mi > 59 || s > 59) return null;
  return { h, mi, s: s + (m[4] ? Math.round(+m[4] * Math.pow(10, 3 - m[4].length)) / 1000 : 0) };
}
function nextDaily(afterMs, timeStr, tz) {
  const tm = parseHMTime(timeStr); if (!tm) throw new Error('invalid time, expected HH:mm:ss');
  const p = getTzParts(new Date(afterMs), tz);
  let y = p.year, mo = p.month, d = p.day;
  for (let k = 0; k < 3; k++) {
    const cand = zonedToUtc(y, mo, d, tm.h, tm.mi, Math.floor(tm.s), tz) + Math.round((tm.s % 1) * 1000);
    if (cand > afterMs) return cand;
    const nd = new Date(Date.UTC(y, mo - 1, d + 1));
    y = nd.getUTCFullYear(); mo = nd.getUTCMonth() + 1; d = nd.getUTCDate();
  }
  throw new Error('cannot compute next daily run');
}
function nextWeekly(afterMs, { time, time_zone, weekdays }) {
  if (!Array.isArray(weekdays) || !weekdays.length || weekdays.some(d => !Number.isInteger(d) || d < 1 || d > 7)) throw new Error('weekdays must be ISO weekdays 1..7');
  const tm = parseHMTime(time); if (!tm) throw new Error('invalid time');
  const p = getTzParts(new Date(afterMs), time_zone);
  for (let off = 0; off < 8; off++) {
    const base = new Date(Date.UTC(p.year, p.month - 1, p.day + off));
    const wd = ((base.getUTCDay() + 6) % 7) + 1;
    if (!weekdays.includes(wd)) continue;
    const cand = zonedToUtc(base.getUTCFullYear(), base.getUTCMonth() + 1, base.getUTCDate(), tm.h, tm.mi, Math.floor(tm.s), time_zone);
    if (cand > afterMs) return cand;
  }
  throw new Error('cannot compute next weekly run');
}
function cronFieldMatch(field, value, min, max) {
  for (const part of String(field).split(',')) {
    let step = 1, range = part;
    if (part.includes('/')) { const [r, s] = part.split('/'); range = r; step = Number(s); if (!Number.isInteger(step) || step < 1) return false; }
    let lo, hi;
    if (range === '*') { lo = min; hi = max; }
    else if (range.includes('-')) { const [a, b] = range.split('-').map(Number); lo = a; hi = b; }
    else { lo = hi = Number(range); }
    if (!Number.isInteger(lo) || !Number.isInteger(hi)) return false;
    if (value >= lo && value <= hi && (value - lo) % step === 0) return true;
  }
  return false;
}
function cronDomPartMatch(part, p) {
  const daysInMonth = new Date(Date.UTC(p.year, p.month, 0)).getUTCDate();
  if (part === 'L') return p.day === daysInMonth;
  let m = /^(\d+)W$/i.exec(part);
  if (m) {
    const target = Number(m[1]);
    if (target < 1 || target > daysInMonth) return false;
    const wdOf = (day) => new Date(Date.UTC(p.year, p.month - 1, day)).getUTCDay();
    let d = target;
    const wd = wdOf(d);
    if (wd === 6) d = target === 1 ? 3 : target - 1;
    else if (wd === 0) d = target === daysInMonth ? target - 2 : target + 1;
    return p.day === d;
  }
  return cronFieldMatch(part, p.day, 1, 31);
}
function cronDowPartMatch(part, p) {
  const m = /^(\d+)#(\d+)$/.exec(part);
  if (m) {
    const dow = Number(m[1]) % 7, nth = Number(m[2]);
    if (nth < 1 || nth > 5) return false;
    const cronDow = p.weekday % 7; // 0=Sun..6=Sat
    return cronDow === dow && Math.floor((p.day - 1) / 7) + 1 === nth;
  }
  if (part === 'L') return p.weekday % 7 === 6; // last Saturday (Vixie-ish)
  return cronFieldMatch(part, p.weekday % 7, 0, 7);
}
function cronFieldAny(field, fn) { return String(field).split(',').some(part => fn(part.trim())); }
function nextCron(afterMs, { expression, time_zone }) {
  const fields = String(expression || '').trim().split(/\s+/);
  if (fields.length !== 5) throw new Error('cron expression must have 5 fields');
  const [mi, hr, dom, mon, dow] = fields;
  let t = Math.floor(afterMs / 60000) * 60000 + 60000;
  const limit = t + 366 * 86400000;
  while (t <= limit) {
    const p = getTzParts(new Date(t), time_zone);
    const domOk = cronFieldAny(dom, part => cronDomPartMatch(part, p));
    const dowOk = cronFieldAny(dow, part => cronDowPartMatch(part, p));
    const dayOk = (dom !== '*' && dow !== '*') ? (domOk || dowOk) : (domOk && dowOk);
    if (dayOk && cronFieldMatch(mon, p.month, 1, 12) && cronFieldMatch(hr, p.hour, 0, 23) && cronFieldMatch(mi, p.minute, 0, 59)) return t;
    t += 60000;
  }
  throw new Error('cannot find next cron occurrence within 366 days');
}
function computeNext(selector, afterMs) {
  const s = selector;
  if (s.after_seconds !== undefined) {
    if (!Number.isSafeInteger(s.after_seconds) || s.after_seconds <= 0) throw new Error('after_seconds must be a positive integer');
    return afterMs + s.after_seconds * 1000;
  }
  if (s.at !== undefined) {
    let target;
    if (typeof s.at === 'string') { target = Date.parse(s.at); }
    else if (s.at && typeof s.at === 'object' && s.at.date && s.at.time && s.at.time_zone) {
      const [y, mo, d] = String(s.at.date).split('-').map(Number);
      const tm = parseHMTime(s.at.time); if (!tm) throw new Error('invalid at.time');
      target = zonedToUtc(y, mo, d, tm.h, tm.mi, Math.floor(tm.s), s.at.time_zone);
    } else throw new Error('at must be an RFC3339 string or {date,time,time_zone}');
    if (!Number.isFinite(target)) throw new Error('invalid at time');
    return target;
  }
  if (s.every_seconds !== undefined) {
    if (!Number.isSafeInteger(s.every_seconds) || s.every_seconds < 60) throw new Error('every_seconds must be an integer >= 60');
    return afterMs + s.every_seconds * 1000;
  }
  if (s.daily !== undefined) return nextDaily(afterMs, s.daily.time, s.daily.time_zone);
  if (s.weekly !== undefined) return nextWeekly(afterMs, s.weekly);
  if (s.cron !== undefined) return nextCron(afterMs, s.cron);
  throw new Error('missing timing selector');
}
function validateSelectorArgs(args, { allowAfter }) {
  const keys = ['at', 'every_seconds', 'daily', 'weekly', 'cron'];
  if (allowAfter && args.after_seconds !== undefined) keys.push('after_seconds');
  const present = keys.filter(k => args[k] !== undefined);
  if (present.length !== 1) throw new Error(allowAfter ? 'supply exactly one timing selector' : 'schedule_update accepts at most one of at, every_seconds, daily, weekly, or cron');
  return { [present[0]]: args[present[0]] };
}
function scheduleView(s) {
  return { id: s.id, title: s.title, prompt: s.prompt, selector: s.selector, state: s.state, next_run_at: new Date(s.nextRunAt).toISOString(), next_run_at_ms: s.nextRunAt, created_at: s.createdAt, updated_at: s.updatedAt, last_run_at: s.lastRunAt ? new Date(s.lastRunAt).toISOString() : null, last_result: s.lastResult || null };
}
function scheduleStoreRead() { return readJsonFile(SCHEDULES_FILE, []); }
tool('schedule_create', 'Create a persistent reminder in this session: supply a non-empty prompt, a short title (<=120 chars), and exactly one timing selector: after_seconds, at, every_seconds, daily, weekly, or cron. When due, the kg-reminder-scheduler runs the prompt in a new headless Claude session.', {
  type: 'object',
  properties: {
    prompt: { type: 'string', description: 'Reminder content to execute when due' },
    title: { type: 'string', description: 'Concise task name (<=120 chars)' },
    after_seconds: { type: 'number', description: 'Delay in whole seconds (one-shot)' },
    at: { description: 'Absolute RFC3339 string or {date,time,time_zone}' },
    every_seconds: { type: 'number', description: 'Fixed interval in whole seconds, at least 60' },
    daily: { type: 'object', properties: { time: { type: 'string' }, time_zone: { type: 'string' } }, required: ['time', 'time_zone'], additionalProperties: false },
    weekly: { type: 'object', properties: { time: { type: 'string' }, time_zone: { type: 'string' }, weekdays: { type: 'array', items: { type: 'integer' } } }, required: ['time', 'time_zone', 'weekdays'], additionalProperties: false },
    cron: { type: 'object', properties: { expression: { type: 'string' }, time_zone: { type: 'string' } }, required: ['expression', 'time_zone'], additionalProperties: false },
  },
  required: ['prompt', 'title'], additionalProperties: false,
}, async (args) => {
  if (typeof args.prompt !== 'string' || !args.prompt.trim()) return { content: [{ type: 'text', text: 'Error: prompt is required' }], isError: true };
  if (typeof args.title !== 'string' || !args.title.trim() || args.title.length > 120) return { content: [{ type: 'text', text: 'Error: title must be 1..120 chars' }], isError: true };
  try {
    const selector = validateSelectorArgs(args, { allowAfter: true });
    const now = Date.now();
    const nextRunAt = computeNext(selector, now);
    return await withLock(async () => {
      const list = scheduleStoreRead();
      const s = { id: randId('sched'), sessionKey: SESSION_ID, mode: MODE, workspace: WORKSPACE, title: args.title.trim(), prompt: args.prompt, selector, state: 'active', nextRunAt, createdAt: nowIso(), updatedAt: nowIso(), lastRunAt: null, lastResult: null };
      list.push(s);
      await writeJsonAtomic(SCHEDULES_FILE, list);
      return { content: [{ type: 'text', text: JSON.stringify(scheduleView(s), null, 2) }], isError: false };
    });
  } catch (e) { return { content: [{ type: 'text', text: `Error: ${e.message}` }], isError: true }; }
});
tool('schedule_list', 'List all active reminders belonging to this project session.', { type: 'object', properties: {}, additionalProperties: false }, async () => {
  const list = scheduleStoreRead().filter(s => s.sessionKey === SESSION_ID);
  return { content: [{ type: 'text', text: JSON.stringify(list.map(scheduleView), null, 2) }], isError: false };
});
tool('schedule_update', 'Update a reminder title/prompt/timing in place. at/every_seconds/daily/weekly/cron may be replaced; after_seconds is create-only. Returns {id, updated:false, code} for unknown/ended reminders.', {
  type: 'object',
  properties: { id: { type: 'string' }, title: { type: 'string' }, prompt: { type: 'string' }, at: {}, every_seconds: { type: 'number' }, daily: { type: 'object' }, weekly: { type: 'object' }, cron: { type: 'object' } },
  required: ['id'], additionalProperties: false,
}, async (args) => {
  return await withLock(async () => {
    const list = scheduleStoreRead();
    const s = list.find(x => x.id === args.id && x.sessionKey === SESSION_ID);
    if (!s) return { content: [{ type: 'text', text: JSON.stringify({ id: args.id, updated: false, code: 'not_found' }) }], isError: false };
    if (s.state !== 'active') return { content: [{ type: 'text', text: JSON.stringify({ id: args.id, updated: false, code: 'not_active' }) }], isError: false };
    try {
      const sel = validateSelectorArgs(args, { allowAfter: false });
      if (args.title !== undefined) { if (typeof args.title !== 'string' || !args.title.trim() || args.title.length > 120) throw new Error('invalid title'); s.title = args.title.trim(); }
      if (args.prompt !== undefined) { if (typeof args.prompt !== 'string' || !args.prompt.trim()) throw new Error('invalid prompt'); s.prompt = args.prompt; }
      if (Object.keys(sel).length) { s.selector = sel; s.nextRunAt = computeNext(sel, Date.now()); }
      if (args.title === undefined && args.prompt === undefined && !Object.keys(sel).length) throw new Error('needs title, prompt, or a timing selector');
      s.updatedAt = nowIso();
      await writeJsonAtomic(SCHEDULES_FILE, list);
      return { content: [{ type: 'text', text: JSON.stringify(scheduleView(s), null, 2) }], isError: false };
    } catch (e) { return { content: [{ type: 'text', text: `Error: ${e.message}` }], isError: true }; }
  });
});
tool('schedule_delete', 'Delete a reminder (active or ended). Returns {id, deleted}.', { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false }, async ({ id }) => {
  return await withLock(async () => {
    const list = scheduleStoreRead();
    const idx = list.findIndex(x => x.id === id && x.sessionKey === SESSION_ID);
    if (idx < 0) return { content: [{ type: 'text', text: JSON.stringify({ id, deleted: false }) }], isError: false };
    list.splice(idx, 1);
    await writeJsonAtomic(SCHEDULES_FILE, list);
    return { content: [{ type: 'text', text: JSON.stringify({ id, deleted: true }) }], isError: false };
  });
});

// ---- present ----
tool('present', 'Declare existing regular files as final deliverables for the user (max 8). Paths resolve against the session workspace; relative or absolute; only existing regular files (not symlinks/directories). Records the declaration; does not copy contents.', {
  type: 'object',
  properties: { files: { type: 'array', items: { type: 'object', properties: { path: { type: 'string' }, description: { type: 'string' } }, required: ['path'], additionalProperties: false } } },
  required: ['files'], additionalProperties: false,
}, async ({ files }) => {
  if (!Array.isArray(files) || files.length === 0) return { content: [{ type: 'text', text: 'Error: files must be a non-empty array' }], isError: true };
  if (files.length > 8) return { content: [{ type: 'text', text: 'Error: at most 8 files per call' }], isError: true };
  const out = [];
  for (const f of files) {
    if (!f || typeof f.path !== 'string' || !f.path.trim()) return { content: [{ type: 'text', text: 'Error: every file needs a path' }], isError: true };
    const abs = path.isAbsolute(f.path) ? path.resolve(f.path) : path.resolve(WORKSPACE, f.path);
    try {
      const lst = await fs.promises.lstat(abs);
      if (lst.isSymbolicLink()) throw new Error('final symlink is not allowed');
      if (!lst.isFile()) throw new Error('not a regular file');
      const st = await fs.promises.stat(abs);
      if (!st.isFile()) throw new Error('not a regular file');
      const rec = { at: nowIso(), sessionKey: SESSION_ID, mode: MODE, workspace: WORKSPACE, path: abs, description: f.description || '' };
      await fs.promises.appendFile(DELIVERABLES_FILE, JSON.stringify(rec) + '\n', { mode: 0o600 });
      out.push(`Presented ${abs}${f.description ? ` — ${f.description}` : ''}`);
    } catch (e) { return { content: [{ type: 'text', text: `Error: ${f.path}: ${e.message}` }], isError: true }; }
  }
  return { content: [{ type: 'text', text: out.join('\n') }], isError: false };
});

// ---- dsh-hunter (FOFA / Hunter / Quake asset search) ----
async function loadHunterTools() {
  try {
    const storeMod = await import(pathToFileURL(path.join(PLUGIN_ROOT, 'dsh-hunter/lib/store.js')).href);
    const ad = await import(pathToFileURL(path.join(PLUGIN_ROOT, 'dsh-hunter/lib/adapters.js')).href);
    const HUNTER_DB = path.join(HOME, '.dsh', 'hunter', 'hunter.db');
    const hstore = () => storeMod.openHunterStore(HUNTER_DB);
    function normRows(platform, rows) {
      return rows.map(r => {
        if (platform === 'fofa') return { host: String(r[0] ?? ''), title: String(r[1] ?? ''), ip: String(r[2] ?? ''), domain: String(r[3] ?? ''), port: String(r[4] ?? ''), protocol: String(r[5] ?? ''), server: String(r[6] ?? ''), isp: String(r[7] ?? ''), time: String(r[10] ?? ''), platform };
        if (platform === 'hunter') return { host: String(r.url ?? ''), title: String(r.web_title ?? ''), ip: String(r.ip ?? ''), domain: String(r.domain ?? ''), port: String(r.port ?? ''), protocol: String(r.protocol ?? ''), server: String(r.web_server ?? ''), isp: String(r.isp ?? ''), time: String(r.updated_at ?? ''), platform };
        return { host: '', title: String(r.service?.[0]?.http?.title ?? ''), ip: String(r.ip ?? ''), domain: String(r.domain ?? ''), port: String(r.port ?? ''), protocol: String(r.service?.[0]?.name ?? ''), server: String(r.service?.[0]?.http?.server ?? ''), isp: String(r.isp ?? ''), time: String(r.time ?? ''), platform };
      });
    }
    async function hunterSearch({ query, mode, size, platforms }) {
      if (typeof query !== 'string' || !query.trim()) throw new Error('query is required');
      const qmode = mode === 'native' ? 'native' : 'dsl';
      const queries = ad.buildQueries(query.trim(), qmode);
      const lim = ad.LIMITS || { fofa: {}, hunter: { pageSize: 50 }, quake: { pageSize: 50 } };
      const maxSize = Math.min(Number(size) || 50, 500);
      const wanted = Array.isArray(platforms) && platforms.length ? platforms : ['fofa', 'hunter', 'quake'];
      const st = hstore();
      const jobs = [];
      for (const platform of wanted) {
        const key = storeMod.getKey(st, platform);
        if (!key) continue;
        if (platform === 'fofa') jobs.push(ad.searchFofaPage(key, ad.fofaGuard(queries.fofa), maxSize).then(r => ({ platform, rows: r.rows.slice(0, maxSize) })).catch(e => ({ platform, rows: [], error: String(e?.message || e) })));
        else if (platform === 'hunter') jobs.push(ad.searchHunterPage(key, queries.hunter, 1, Math.min(maxSize, lim.hunter?.pageSize || 50)).then(r => ({ platform, rows: r.rows.slice(0, maxSize) })).catch(e => ({ platform, rows: [], error: String(e?.message || e) })));
        else jobs.push(ad.searchQuakePage(key, queries.quake, 0, Math.min(maxSize, lim.quake?.pageSize || 50)).then(r => ({ platform, rows: r.rows.slice(0, maxSize) })).catch(e => ({ platform, rows: [], error: String(e?.message || e) })));
      }
      if (!jobs.length) throw new Error('未配置任何平台 API key（先调用 hunter_config_set 配置 fofa/hunter/quake 至少一个）');
      const results = await Promise.all(jobs);
      const merged = ad.mergeAssets(...results.map(r => normRows(r.platform, r.rows || [])));
      try { st.close?.(); } catch {}
      return { queries, assets: merged, platformErrors: results.filter(r => r.error).map(r => ({ platform: r.platform, error: r.error })) };
    }
    tool('hunter_status', 'Show dsh-hunter configuration (FOFA / Hunter(qianxin) / Quake(360)): which platform API keys are configured (masked tail only).', { type: 'object', properties: {}, additionalProperties: false }, async () => {
      const st = hstore();
      const view = storeMod.configView(st);
      try { st.close?.(); } catch {}
      return { content: [{ type: 'text', text: JSON.stringify({ platforms: ['fofa', 'hunter', 'quake'], config: view }, null, 2) }], isError: false };
    });
    tool('hunter_config_set', 'Set an API key for FOFA / Hunter(qianxin) / Quake(360) in dsh-hunter store (stored in ~/.dsh/hunter/hunter.db). Empty key clears it.', { type: 'object', properties: { platform: { type: 'string', enum: ['fofa', 'hunter', 'quake'] }, key: { type: 'string' } }, required: ['platform'], additionalProperties: false }, async ({ platform, key }) => {
      if (!['fofa', 'hunter', 'quake'].includes(platform)) return { content: [{ type: 'text', text: 'Error: platform must be fofa/hunter/quake' }], isError: true };
      const st = hstore();
      st.setKey.run(platform, String(key || '').trim(), new Date().toISOString());
      const view = storeMod.configView(st);
      try { st.close?.(); } catch {}
      return { content: [{ type: 'text', text: JSON.stringify({ ok: true, config: view }, null, 2) }], isError: false };
    });
    tool('hunter_search', 'Search internet assets via dsh-hunter unified DSL across configured FOFA / Hunter / Quake platforms. Query examples: \'app="Apache" && country="CN"\', \'domain="example.com"\', or mode=native raw platform syntax.', { type: 'object', properties: { query: { type: 'string' }, mode: { type: 'string', enum: ['dsl', 'native'] }, size: { type: 'integer' }, platforms: { type: 'array', items: { type: 'string' } } }, required: ['query'], additionalProperties: false }, async (args) => {
      try {
        const r = await hunterSearch(args);
        return { content: [{ type: 'text', text: JSON.stringify({ ok: true, queries: r.queries, count: r.assets.length, assets: r.assets.slice(0, 200), platformErrors: r.platformErrors }, null, 2) }], isError: false };
      } catch (e) { return { content: [{ type: 'text', text: `Error: ${e.message}` }], isError: true }; }
    });
    tool('hunter_history', 'List recent dsh-hunter live-verification history records.', { type: 'object', properties: { limit: { type: 'integer' } }, additionalProperties: false }, async ({ limit }) => {
      const st = hstore();
      const rows = st.listHistory.all(Math.max(1, Math.min(200, Number(limit || 20))));
      try { st.close?.(); } catch {}
      return { content: [{ type: 'text', text: JSON.stringify({ ok: true, history: rows }, null, 2) }], isError: false };
    });
    tool('hunter_authorized', 'Manage dsh-hunter authorized asset whitelist: action=list | add (needs ip, port, note?) | remove (needs key "ip:port").', { type: 'object', properties: { action: { type: 'string', enum: ['list', 'add', 'remove'] }, ip: { type: 'string' }, port: { type: 'string' }, note: { type: 'string' }, key: { type: 'string' } }, required: ['action'], additionalProperties: false }, async ({ action, ip, port, note, key }) => {
      const st = hstore();
      if (action === 'add') {
        if (!ip || !port) { try { st.close?.(); } catch {} return { content: [{ type: 'text', text: 'Error: ip/port required' }], isError: true }; }
        st.authorize.run(`${String(ip).trim()}:${String(port).trim()}`, String(note || ''), new Date().toISOString());
      } else if (action === 'remove') { if (!key) { try { st.close?.(); } catch {} return { content: [{ type: 'text', text: 'Error: key required' }], isError: true }; } st.unauthorize.run(String(key)); }
      const list = st.listAuthorized.all();
      try { st.close?.(); } catch {}
      return { content: [{ type: 'text', text: JSON.stringify({ ok: true, authorized: list }, null, 2) }], isError: false };
    });
    log('plugin dsh-hunter: 5 tools');
  } catch (e) { log('plugin dsh-hunter load failed:', String(e?.message || e)); }
}

// ───────────────────────── ported DSH plugin tools ─────────────────────────
const PLUGIN_NAMES = [
  'dsh-campaign-memory',
  'dsh-redteam-results',
  'dsh-attack-atlas',
  'dsh-trace-vault',
  'dsh-stage-gate',
  'dsh-scanner-tools',
  'dsh-semgrep-audit',
];
const EXEC = {
  agent: {
    id: SESSION_ID,
    cwd: WORKSPACE,
    ctx: {},
    session: { id: SESSION_ID, header: { id: SESSION_ID, agentPreset: MODE, cwd: WORKSPACE }, cwd: WORKSPACE },
  },
  cwd: WORKSPACE,
  signal: AbortSignal.timeout(Number(process.env.KG_TOOL_TIMEOUT_MS || 600000)),
};

async function loadPlugins() {
  for (const pluginName of PLUGIN_NAMES) {
    try {
      const mod = await import(`${PLUGIN_ROOT}/${pluginName}/lib/index.js`);
      const captured = [];
      const noop = () => {};
      const context = {
        tools: { register(t) { captured.push(t); return noop; }, guard() { return noop; }, list() { return []; } },
        logger: { info: noop, warn: noop, error: noop, debug: noop },
        on() { return noop; },
        effect(fn) { try { const d = fn(); return typeof d === 'function' ? d : noop; } catch { return noop; } },
        systemPrompt: { section() { return noop; }, context() { return noop; } },
        agentPresets: { composedPreset() { return MODE; } },
        agents: { get(id) { return { id, ctx: {}, session: { id, header: { id, agentPreset: MODE, cwd: WORKSPACE } } }; }, list() { return []; }, currentInitiator() { return undefined; } },
        settings: { describe() { return []; }, register() { return noop; } },
        connection: { fetch: { register() { return noop; } } },
        webServer: { register() { return noop; } },
        clientModules: { graph() { return { entries: [] }; }, clientPath() { return ''; }, rebuilt: noop },
        credentials: { describe() { return false; }, resolve: async () => undefined },
        get() { return undefined; },
        inject() { return noop; },
      };
      if (typeof mod.apply === 'function') await mod.apply(context, {});
      for (const t of captured) {
        if (!t || typeof t.name !== 'string' || typeof t.execute !== 'function') continue;
        const schema = t.parameters && typeof t.parameters === 'object' ? t.parameters : { type: 'object', properties: {} };
        tool(t.name, String(t.description || ''), schema, async (args) => {
          try {
            const value = await t.execute(args ?? {}, EXEC);
            let blocks = null;
            try { if (t.output && typeof t.output.render === 'function') blocks = t.output.render(args ?? {}, value, EXEC); } catch (e) { log(`render failed for ${t.name}: ${e.message}`); }
            if (Array.isArray(blocks) && blocks.length) {
              return { content: blocks.map(b => typeof b === 'string' ? { type: 'text', text: b } : { type: 'text', text: String(b?.text ?? JSON.stringify(b)) }), isError: false };
            }
            const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
            return { content: [{ type: 'text', text }], isError: false };
          } catch (e) {
            return { content: [{ type: 'text', text: `Error: ${String(e?.message || e)}` }], isError: true };
          }
        });
      }
      log(`plugin ${pluginName}: ${captured.length} tools`);
    } catch (e) {
      log(`plugin ${pluginName} load failed: ${String(e?.message || e)}`);
    }
  }
}

// ───────────────────────── JSON-RPC stdio protocol ─────────────────────────
function send(obj) { process.stdout.write(JSON.stringify(obj) + '\n'); }

async function handle(msg) {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return { jsonrpc: '2.0', id: msg?.id ?? null, error: { code: -32600, message: 'Invalid Request' } };
  if (msg.id === undefined) return null;
  const result = v => ({ jsonrpc: '2.0', id: msg.id, result: v });
  switch (msg.method) {
    case 'initialize':
      return result({
        protocolVersion: ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'].includes(msg.params?.protocolVersion) ? msg.params.protocolVersion : '2025-03-26',
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'kg-dsh-compat', version: '1.0.0' },
        instructions: 'DSH-compatible tools for Claude Code: workflow, ralph, goal tools, schedule tools, present, and ported security tools (campaign_memory_*, redteam_finding_*, redteam_coverage_*/redteam_atlas_*, trace_*, stage_gate/operation_*, scanner tools, semgrep_scan). Workspace = current cwd; mode = ' + MODE + '.',
      });
    case 'ping': return result({});
    case 'tools/list':
      return result({ tools: [...TOOLS.values()].map(t => ({ name: t.name, description: t.description, inputSchema: t.inputSchema || { type: 'object', properties: {} } })) });
    case 'tools/call': {
      const name = msg.params?.name;
      const args = msg.params?.arguments ?? {};
      const t = TOOLS.get(name);
      if (!t) return result({ content: [{ type: 'text', text: `Unknown tool: ${name}` }], isError: true });
      try {
        const out = await t.handler(args);
        return result(out);
      } catch (e) {
        return result({ content: [{ type: 'text', text: `Error: ${String(e?.message || e)}` }], isError: true });
      }
    }
    default: return { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not found' } };
  }
}

if (process.argv[2] === '--workflow-worker' && process.argv[3]) {
  const jobFile = process.argv[3];
  const job = readJsonFile(jobFile, null);
  if (!job) process.exit(1);
  const r = await workflowRun({ meta: job.meta, script: job.script, args: job.args === null ? undefined : job.args });
  job.status = r.error ? 'error' : 'completed';
  job.result = r.error ? null : r.value;
  job.error = r.error || null;
  job.agentsStarted = r.agentsStarted || 0;
  job.endedAt = new Date().toISOString();
  await writeJsonAtomic(jobFile, job);
  process.exit(0);
}

await loadPlugins();
await loadHunterTools();
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
for await (const line of rl) {
  if (!line.trim()) continue;
  let msg;
  try { msg = JSON.parse(line); } catch { send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); continue; }
  const resp = await handle(msg).catch(e => ({ jsonrpc: '2.0', id: msg?.id ?? null, error: { code: -32603, message: String(e?.message || e) } }));
  if (resp) send(resp);
}

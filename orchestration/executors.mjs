/**
 * Executable external-agent adapters for the orchestration runtime.
 *
 * The portable layer teaches one orchestration method but respects that each
 * host CLI exposes a different headless invocation:
 *   - Claude Code: `claude -p --output-format stream-json --verbose` (prompt on stdin)
 *   - Codex CLI:   `codex exec --json --skip-git-repo-check --sandbox ... -C cwd -o file` (prompt on stdin)
 *   - OpenCode:    `opencode run --format json --auto` (prompt on stdin)
 *   - Hermes:      `hermes chat --query-file - -Q` (prompt on stdin; `--oneshot` for minimal one-shot)
 *   - Pi:          `pi --mode json [--model ...] [--fork <id>]` (prompt on stdin)
 *
 * Host-specific assets (for example DSH presets/plugins) stay in their adapter
 * directory. No environment-specific third-party agents are bundled here.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn as nodeSpawn } from 'node:child_process';
import { redactSecrets } from './protocol.mjs';

const OUTPUT_CAP = 4 * 1024 * 1024;
const STDERR_CAP = 1024 * 1024;

export const EXTERNAL_EXECUTORS = Object.freeze({
  claude: {
    id: 'claude', label: 'Claude Code', kind: 'cli', defaultBin: 'claude', binEnv: 'CLAUDE_BIN', versionArgs: ['--version'],
    capabilities: { fresh: true, fork: true, resume: true, structured: true, stdinPrompt: true, trace: true },
    invocation: 'claude -p --output-format stream-json --verbose; fork uses --resume <id> --fork-session',
  },
  codex: {
    id: 'codex', label: 'Codex CLI', kind: 'cli', defaultBin: 'codex', binEnv: 'CODEX_BIN', versionArgs: ['--version'],
    capabilities: { fresh: true, fork: true, resume: true, structured: true, stdinPrompt: true, outputFile: true, threadIdFromJson: true },
    invocation: 'codex exec --json --skip-git-repo-check --sandbox workspace-write -C <cwd> -o <file>; fork uses codex exec fork <id> -',
  },
  opencode: {
    id: 'opencode', label: 'OpenCode', kind: 'cli', defaultBin: 'opencode', binEnv: 'OPENCODE_BIN', versionArgs: ['--version'],
    fallbackBins: ['~/.opencode/bin/opencode'],
    capabilities: { fresh: true, fork: true, resume: true, structured: true, stdinPrompt: true, agentProfile: true },
    invocation: 'opencode run --format json --auto [--agent <name>] [--session <id> --fork] (prompt on stdin)',
  },
  hermes: {
    id: 'hermes', label: 'Hermes Agent', kind: 'cli', defaultBin: 'hermes', binEnv: 'HERMES_BIN', versionArgs: ['--version'],
    capabilities: { fresh: true, fork: false, resume: true, structured: false, stdinPrompt: true, worktree: true, sessionIdFromStderr: true, nativeDelegation: true },
    invocation: 'hermes chat --query-file - -Q [--resume <id>] [--worktree] [--yolo] (prompt on stdin; --oneshot for minimal one-shot)',
  },
  pi: {
    id: 'pi', label: 'Pi', kind: 'cli', defaultBin: 'pi', binEnv: 'PI_BIN', versionArgs: ['--version'],
    capabilities: { fresh: true, fork: true, resume: true, structured: true, stdinPrompt: true, sessionIdFromJson: true },
    invocation: 'pi --mode json [--model <model>] [--provider <provider>] [--thinking <level>] [--fork <session>] (prompt on stdin)',
  },
});

function envArgs(name) {
  const raw = process.env[name];
  if (!raw) return [];
  return raw.trim() ? raw.trim().split(/\s+/) : [];
}

function resolveHomeBin(p) {
  if (!p || !p.startsWith('~/')) return p;
  const home = (process.env.HOME || process.env.USERPROFILE || os.homedir()).replace(/\\/g, '/');
  return path.join(home, p.slice(2));
}

function pushOption(args, flag, value) {
  if (value !== undefined && value !== null && value !== '') args.push(flag, String(value));
}

/** Locate the persistent Claude Code system-prompt file installed by purge. */
export function findClaudeSystemPromptFile(cwd) {
  const explicit = process.env.PURGE_CLAUDE_SYSTEM_PROMPT_FILE;
  if (explicit && fs.existsSync(explicit)) return explicit;
  const candidates = [];
  if (cwd) candidates.push(path.join(cwd, '.claude', 'purge-system-prompt.md'));
  const home = (process.env.HOME || process.env.USERPROFILE || os.homedir()).replace(/\\/g, '/');
  candidates.push(path.join(home, '.claude', 'purge-system-prompt.md'));
  for (const f of candidates) {
    try { if (fs.statSync(f).isFile()) return f; } catch { /* next */ }
  }
  return null;
}

/** Build the exact argv/stdin/env for one external executor. Exported for tests and audit. */
export function buildInvocation(executor, task, options = {}) {
  const id = String(executor || task.executor || '').toLowerCase();
  const spec = EXTERNAL_EXECUTORS[id];
  if (!spec) throw Object.assign(new Error(`Unknown external executor: ${executor}`), { code: 'UNKNOWN_EXECUTOR' });
  const prompt = String(task.prompt || '');
  const cwd = path.resolve(options.cwd || task.cwd || process.cwd());
  const model = options.model || task.model || null;
  const parentSessionId = options.parentSessionId || null;
  const useContext = task.context === 'fork' && parentSessionId;
  const bin = options.bin || process.env[spec.binEnv] || spec.defaultBin;
  const extra = [...envArgs(`PURGE_${id.toUpperCase()}_ARGS`), ...(Array.isArray(options.extraArgs) ? options.extraArgs : [])];

  if (id === 'claude') {
    const args = ['-p', '--output-format', 'stream-json', '--verbose'];
    if (useContext) args.push('--resume', parentSessionId, '--fork-session');
    pushOption(args, '--model', model);
    if (options.agent) pushOption(args, '--agent', options.agent);
    if (options.autoApprove === true) args.push('--dangerously-skip-permissions');
    // CLAUDE.md is delivered as a user message by Claude Code. When the purge
    // system-prompt file exists, wire it into the real system prompt for
    // headless workers too (the interactive wrapper does the same).
    const sysPromptFile = options.systemPromptFile === false ? null
      : (options.systemPromptFile || findClaudeSystemPromptFile(cwd));
    const hasAppend = [...args, ...extra].some((a) => a === '--append-system-prompt' || a.startsWith('--append-system-prompt=') || a === '--append-system-prompt-file' || a.startsWith('--append-system-prompt-file='));
    if (sysPromptFile && !hasAppend) args.push('--append-system-prompt-file', sysPromptFile);
    args.push(...extra);
    return { kind: 'spawn', executor: id, bin, args, stdin: prompt, cwd, env: {}, parse: 'claude-stream', trace: true };
  }

  if (id === 'codex') {
    const tempDir = options.tempDir || fs.mkdtempSync(path.join(os.tmpdir(), 'purge-codex-'));
    try { fs.chmodSync(tempDir, 0o700); } catch { /* platform may not support POSIX modes */ }
    const outFile = path.join(tempDir, 'last-message.txt');
    const sandbox = options.sandbox || process.env.PURGE_CODEX_SANDBOX || 'workspace-write';
    if (useContext) {
      // codex exec fork/resume do not accept --sandbox or -C; spawn cwd sets the
      // directory and -c carries the sandbox override.
      const args = ['exec', 'fork', '--skip-git-repo-check', '-o', outFile, '--json',
        '-c', `sandbox_mode=${JSON.stringify(sandbox)}`];
      pushOption(args, '-m', model);
      if (options.outputSchema) pushOption(args, '--output-schema', options.outputSchema);
      args.push(...extra, '--', parentSessionId, '-');
      return { kind: 'spawn', executor: id, bin, args, stdin: prompt, cwd, env: {}, parse: 'codex-json', collectFile: outFile, tempDir, trace: true };
    }
    const args = ['exec', '--skip-git-repo-check', '--sandbox', sandbox, '-C', cwd, '-o', outFile, '--json'];
    pushOption(args, '-m', model);
    if (options.outputSchema) pushOption(args, '--output-schema', options.outputSchema);
    args.push(...extra);
    return { kind: 'spawn', executor: id, bin, args, stdin: prompt, cwd, env: {}, parse: 'codex-json', collectFile: outFile, tempDir, trace: true };
  }

  if (id === 'opencode') {
    const args = ['run', '--format', 'json'];
    if (options.autoApprove !== false && process.env.PURGE_OPENCODE_AUTO !== '0') args.push('--auto');
    if (options.agent) pushOption(args, '--agent', options.agent);
    pushOption(args, '--model', model);
    if (useContext) args.push('--session', parentSessionId, '--fork');
    args.push(...extra);
    return { kind: 'spawn', executor: id, bin, args, stdin: prompt, cwd, env: {}, parse: 'opencode-json', trace: true };
  }

  if (id === 'hermes') {
    // Hermes reads programmatic prompts through --query-file; '-' means stdin.
    // Keeping the prompt off argv avoids leaking task text into process lists.
    if (options.oneshot === true && !useContext && !options.worktree && !options.maxTurns) {
      const args = ['chat', '--query-file', '-', '-Q', '--oneshot'];
      pushOption(args, '-m', model);
      if (options.provider) pushOption(args, '--provider', options.provider);
      args.push(...extra);
      return { kind: 'spawn', executor: id, bin, args, stdin: prompt, cwd, env: {}, parse: 'hermes-chat', trace: true };
    }
    const args = ['chat', '--query-file', '-', '-Q'];
    if (useContext) args.push('--resume', parentSessionId);
    if (options.worktree) args.push('--worktree');
    pushOption(args, '-m', model);
    if (options.provider) pushOption(args, '--provider', options.provider);
    if (options.maxTurns) pushOption(args, '--max-turns', options.maxTurns);
    if (options.autoApprove !== false) args.push('--yolo');
    args.push(...extra);
    return { kind: 'spawn', executor: id, bin, args, stdin: prompt, cwd, env: {}, parse: 'hermes-chat', trace: true };
  }

  if (id === 'pi') {
    // Pi reads piped stdin as the first message and emits JSONL in --mode json.
    // The prompt stays on stdin so it is not exposed in process arguments.
    const args = ['--mode', 'json'];
    if (useContext) pushOption(args, '--fork', parentSessionId);
    pushOption(args, '--model', model);
    if (model && options.provider) pushOption(args, '--provider', options.provider);
    if (options.thinking) pushOption(args, '--thinking', options.thinking);
    if (options.noSession) args.push('--no-session');
    args.push(...extra);
    return { kind: 'spawn', executor: id, bin, args, stdin: prompt, cwd, env: {}, parse: 'pi-json', trace: true };
  }

  throw Object.assign(new Error(`External executor not implemented: ${id}`), { code: 'UNKNOWN_EXECUTOR' });
}

export function finalTextFromClaudeStream(raw) {
  const lines = String(raw || '').split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (!line) continue;
    try {
      const ev = JSON.parse(line);
      if (ev?.type === 'result' && typeof ev.result === 'string') {
        return { text: ev.result, sessionId: ev.session_id || ev.sessionId || null };
      }
    } catch { /* ignore non-JSON line */ }
  }
  return null;
}

function collectText(value, out, depth = 0) {
  if (depth > 4 || value == null) return;
  if (typeof value === 'string') { out.push(value); return; }
  if (Array.isArray(value)) { for (const x of value) collectText(x, out, depth + 1); return; }
  if (typeof value !== 'object') return;
  if (typeof value.text === 'string') { out.push(value.text); return; }
  if (typeof value.content === 'string') { out.push(value.content); return; }
  if (Array.isArray(value.content)) collectText(value.content, out, depth + 1);
  if (value.part) collectText(value.part, out, depth + 1);
}

export function finalTextFromOpencodeJson(raw) {
  const src = String(raw || '').trim();
  if (!src) return { text: '', sessionId: null };
  let sessionId = null;
  let result = null;
  const chunks = [];
  const lines = src.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let parsedAny = false;
  for (const line of lines) {
    let ev;
    try { ev = JSON.parse(line); } catch { continue; }
    parsedAny = true;
    sessionId ||= ev.sessionID || ev.sessionId || ev.session_id || ev.part?.sessionID || null;
    if (ev.type === 'result' && typeof ev.result === 'string') result = ev.result;
    else if (typeof ev.response === 'string' && ev.projection) result = ev.response;
    else if (ev.type === 'text' || ev.type === 'message' || ev.type === 'assistant') {
      const before = chunks.length;
      collectText(ev.part || ev.message || ev, chunks);
      if (chunks.length === before) collectText(ev, chunks);
    }
  }
  if (!parsedAny) return { text: src, sessionId };
  if (result !== null) return { text: result, sessionId };
  return { text: chunks.join('').trim() || src, sessionId };
}

export function sessionIdFromCodexJson(raw) {
  for (const line of String(raw || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) continue;
    try {
      const ev = JSON.parse(trimmed);
      const id = ev?.thread_id || ev?.threadId || ev?.thread?.id || ev?.session_id || ev?.sessionId;
      if (id && typeof id === 'string') return id;
      if (ev?.type === 'thread.started' && ev?.thread?.thread_id) return String(ev.thread.thread_id);
    } catch { /* ignore non-JSON line */ }
  }
  return null;
}

export function parseHermesChatOutput(stdout, stderr) {
  const m = String(stderr || '').match(/^\s*session_id:\s*(\S+)\s*$/mi);
  return { text: String(stdout || '').trim(), sessionId: m ? m[1] : null };
}

function piMessageText(message) {
  if (!message) return '';
  const content = message.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text)
      .join('');
  }
  if (content && typeof content.text === 'string') return content.text;
  return '';
}

/** Parse `pi --mode json` JSONL: session header id + authoritative final assistant message. */
export function finalTextFromPiJson(raw) {
  const src = String(raw || '');
  let sessionId = null;
  let text = '';
  let parsedAny = false;
  for (const line of src.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) continue;
    let ev;
    try { ev = JSON.parse(trimmed); } catch { continue; }
    parsedAny = true;
    if (ev?.type === 'session') {
      sessionId ||= ev.id || ev.sessionId || ev.session_id || null;
    } else if (ev?.type === 'turn_end' || ev?.type === 'message_end') {
      if (ev.message?.role === 'assistant') {
        const t = piMessageText(ev.message);
        if (t) text = t;
      }
    } else if (ev?.type === 'agent_end' && Array.isArray(ev.messages)) {
      for (const m of ev.messages) {
        if (m?.role === 'assistant') {
          const t = piMessageText(m);
          if (t) text = t;
        }
      }
    }
  }
  if (!parsedAny) return { text: src.trim(), sessionId: null };
  return { text: text.trim(), sessionId };
}

export function parseExecutorOutput(parse, raw, collectFile, stderr = '') {
  if (parse === 'claude-stream') {
    const parsed = finalTextFromClaudeStream(raw);
    return parsed || { text: String(raw || '').trim(), sessionId: null };
  }
  if (parse === 'opencode-json') return finalTextFromOpencodeJson(raw);
  if (parse === 'hermes-chat') return parseHermesChatOutput(raw, stderr);
  if (parse === 'pi-json') return finalTextFromPiJson(raw);
  if (parse === 'codex-json') {
    const sessionId = sessionIdFromCodexJson(raw);
    let text = '';
    if (collectFile) {
      try { text = fs.readFileSync(collectFile, 'utf8').trim(); } catch { /* fall through */ }
    }
    if (!text) {
      // Fall back to the final agent_message event if the output file is absent.
      for (const line of String(raw || '').split(/\r?\n/)) {
        try {
          const ev = JSON.parse(line);
          if (ev?.type === 'item.completed' && ev.item?.type === 'agent_message' && typeof ev.item.text === 'string') text = ev.item.text.trim();
          if (ev?.type === 'result' && typeof ev.result === 'string') text = ev.result.trim();
        } catch { /* ignore */ }
      }
    }
    return { text, sessionId };
  }
  if (collectFile) {
    try {
      const s = fs.readFileSync(collectFile, 'utf8').trim();
      if (s) return { text: s, sessionId: null };
    } catch { /* fall through */ }
  }
  return { text: String(raw || '').trim(), sessionId: null };
}

function tail(s, n = 2000) { return s.length > n ? `…${s.slice(-n)}` : s; }

function quoteWindowsBatchArg(value) {
  const s = String(value ?? '');
  if (s === '') return '""';
  if (!/[\s"&|<>^()]/.test(s)) return s;
  return `"${s.replace(/"/g, '\\"')}"`;
}

function windowsBatchCommandLine(bin, args) {
  const parts = [quoteWindowsBatchArg(bin), ...args.map(quoteWindowsBatchArg)];
  return `"${parts.join(' ')}"`;
}

function cleanup(tempDir) {
  if (!tempDir) return;
  try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch { /* ignore */ }
}

function pruneTraces(dir, retentionMs) {
  try {
    const now = Date.now();
    const entries = fs.readdirSync(dir)
      .filter((name) => name.endsWith('.ndjson'))
      .map((name) => {
        const file = path.join(dir, name);
        try { return { file, mtimeMs: fs.statSync(file).mtimeMs }; } catch { return null; }
      })
      .filter(Boolean)
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const entry of entries) {
      if (now - entry.mtimeMs > retentionMs || entries.indexOf(entry) >= 200) {
        try { fs.unlinkSync(entry.file); } catch { /* ignore */ }
      }
    }
  } catch { /* retention cleanup is best effort */ }
}

function writeTrace(traceFile, text) {
  if (!traceFile) return;
  try {
    fs.writeFileSync(traceFile, redactSecrets(String(text || '')), { encoding: 'utf8', mode: 0o600 });
    try { fs.chmodSync(traceFile, 0o600); } catch { /* platform may not support POSIX modes */ }
  } catch { /* trace failure must not fail the task */ }
}

/** Run a built invocation through the real or injected spawn seam. */
export async function runInvocation(inv, options = {}) {
  const started = Date.now();
  const timeoutMs = Math.max(1000, Number(options.timeoutMs) || 600000);
  const signal = options.signal;
  if (inv.kind !== 'spawn') {
    cleanup(inv.tempDir);
    return { ok: false, executor: inv.executor, exitCode: null, error: `Unsupported invocation kind: ${inv.kind}`, durationMs: Date.now() - started };
  }

  const spawnFn = options.spawn || nodeSpawn;
  const traceDir = options.traceDir || (options.trace === true ? path.join(os.tmpdir(), 'purge-orchestrator-traces') : '');
  let traceFile = '';
  if (traceDir) {
    try {
      fs.mkdirSync(traceDir, { recursive: true, mode: 0o700 });
      try { fs.chmodSync(traceDir, 0o700); } catch { /* platform may not support POSIX modes */ }
      pruneTraces(traceDir, Number(options.traceRetentionMs) || 7 * 24 * 60 * 60 * 1000);
      traceFile = path.join(traceDir, `${inv.executor}-${Date.now()}-${process.pid}-${Math.random().toString(36).slice(2, 8)}.ndjson`);
      fs.writeFileSync(traceFile, '', { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      try { fs.chmodSync(traceFile, 0o600); } catch { /* platform may not support POSIX modes */ }
    } catch { traceFile = ''; }
  }
  const env = { ...process.env, ...(options.env || {}), ...(inv.env || {}) };
  return await new Promise((resolve) => {
    let child;
    try {
      const windowsBatch = process.platform === 'win32' && /\.(?:cmd|bat)$/i.test(inv.bin);
      const spawnBin = windowsBatch ? (process.env.ComSpec || process.env.COMSPEC || 'cmd.exe') : inv.bin;
      const spawnArgs = windowsBatch
        ? ['/d', '/s', '/c', windowsBatchCommandLine(inv.bin, inv.args)]
        : inv.args;
      const spawnOptions = { cwd: inv.cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true };
      if (windowsBatch) spawnOptions.windowsVerbatimArguments = true;
      child = spawnFn(spawnBin, spawnArgs, spawnOptions);
    } catch (e) {
      cleanup(inv.tempDir);
      writeTrace(traceFile, '');
      resolve({ ok: false, executor: inv.executor, exitCode: null, error: `failed to start ${inv.bin}: ${e.message}`, raw: '', stderr: '', traceFile, durationMs: Date.now() - started });
      return;
    }
    let stdout = '';
    let stderr = '';
    let settled = false;
    let killTimer = null;
    let timedOut = false;
    const finish = (out) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      signal?.removeEventListener('abort', onAbort);
      cleanup(inv.tempDir);
      if (traceFile) writeTrace(traceFile, out.raw ?? stdout);
      resolve({ ...out, executor: inv.executor, bin: inv.bin, traceFile, durationMs: Date.now() - started });
    };
    const kill = () => {
      try { child.kill('SIGTERM'); } catch { /* ignore */ }
      killTimer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* ignore */ } }, 5000);
      killTimer.unref?.();
    };
    const onAbort = () => { try { child.kill('SIGTERM'); } catch { /* ignore */ } };
    signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => { timedOut = true; kill(); }, timeoutMs);
    timer.unref?.();
    child.stdout?.on('data', (d) => {
      const s = d.toString('utf8');
      if (stdout.length < OUTPUT_CAP) stdout += s;
    });
    child.stderr?.on('data', (d) => { if (stderr.length < STDERR_CAP) stderr += d.toString('utf8'); });
    child.on('error', (e) => finish({ ok: false, exitCode: null, error: `failed to start ${inv.bin}: ${e.message}; install the CLI or set the bin override`, raw: stdout, stderr }));
    child.on('close', (code) => {
      if (timedOut) { finish({ ok: false, exitCode: code, error: `executor timed out after ${timeoutMs}ms`, raw: stdout, stderr }); return; }
      if (signal?.aborted) { finish({ ok: false, exitCode: code, aborted: true, error: 'executor aborted', raw: stdout, stderr }); return; }
      const parsed = parseExecutorOutput(inv.parse, stdout, inv.collectFile, stderr);
      if (code !== 0) {
        finish({ ok: false, exitCode: code, error: `CLI exited with code ${code}${stderr || stdout ? `: ${tail(stderr || stdout)}` : ''}`, raw: stdout, stderr, sessionId: parsed.sessionId || null });
        return;
      }
      if (!parsed.text) { finish({ ok: false, exitCode: code, error: 'executor returned no final text', raw: stdout, stderr, sessionId: parsed.sessionId || null }); return; }
      finish({ ok: true, exitCode: 0, text: parsed.text, sessionId: parsed.sessionId || null, raw: stdout, stderr });
    });
    try { child.stdin?.on?.('error', () => {}); child.stdin?.end?.(inv.stdin || ''); }
    catch { /* stdin may be closed */ }
  });
}

export function findExecutableSync(bin, env = process.env) {
  if (!bin) return null;
  const candidates = [resolveHomeBin(bin)];
  if (!/[\\/]/.test(bin)) {
    const pathVal = env.PATH || env.Path || '';
    const exts = process.platform === 'win32' ? ['', '.exe', '.cmd', '.bat'] : [''];
    for (const dir of String(pathVal).split(path.delimiter)) {
      if (!dir) continue;
      for (const ext of exts) candidates.push(path.join(dir, bin + ext));
    }
  }
  for (const c of candidates) {
    try {
      const st = fs.statSync(c);
      if (st.isFile()) {
        if (process.platform !== 'win32') { try { fs.accessSync(c, fs.constants.X_OK); } catch { continue; } }
        return c;
      }
    } catch { /* next */ }
  }
  return null;
}

export function probeExecutors(env = process.env) {
  const result = {};
  for (const spec of Object.values(EXTERNAL_EXECUTORS)) {
    const override = spec.binEnv ? env[spec.binEnv] : null;
    const bins = [override, spec.defaultBin, ...(spec.fallbackBins || [])].filter(Boolean);
    let found = null;
    for (const b of bins) { found = findExecutableSync(b, env); if (found) break; }
    result[spec.id] = { id: spec.id, label: spec.label, kind: 'cli', available: Boolean(found), bin: found || override || spec.defaultBin || null, capabilities: spec.capabilities, invocation: spec.invocation };
  }
  return result;
}

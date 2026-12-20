/**
 * Executable external-agent adapters for the orchestration runtime.
 *
 * Learned from the DSH container:
 *   - DSH product subagents spawn Claude Code (`claude -p --output-format stream-json --verbose`)
 *     and Codex (`codex exec --skip-git-repo-check --sandbox ... -C cwd -o file`).
 *   - The three DSH native backends are KeeYGeeN (HTTP :8000 /api/chat),
 *     PentestGPT (CLI wrapper / HTTP :8085 runner) and PentestAgent (CLI run / HTTP :8085 runner).
 *
 * This module adds the same direct invocation seams for the portable orchestration board:
 *   claude | codex | opencode | hermes | keeygeen | pentestgpt | pentestagent
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn as nodeSpawn } from 'node:child_process';

const OUTPUT_CAP = 4 * 1024 * 1024;
const STDERR_CAP = 1024 * 1024;
const TERMINAL_TASK_STATES = new Set([
  'completed', 'done', 'success', 'succeeded', 'finished', 'idle',
  'failed', 'error', 'aborted', 'cancelled', 'canceled', 'stopped', 'rejected', 'expired',
]);
const BACKGROUND_CONVERSATION_STATES = new Set(['running', 'pending', 'queued', 'solving']);
const FAILED_TASK_STATES = new Set(['failed', 'error', 'aborted', 'cancelled', 'canceled', 'stopped', 'rejected', 'expired']);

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
    capabilities: { fresh: true, fork: true, resume: true, structured: true, stdinPrompt: false, agentProfile: true },
    invocation: 'opencode run --format json --auto [--agent <name>] [--session <id> --fork] -- <prompt>',
  },
  hermes: {
    id: 'hermes', label: 'Hermes Agent', kind: 'cli', defaultBin: 'hermes', binEnv: 'HERMES_BIN', versionArgs: ['--version'],
    capabilities: { fresh: true, fork: false, resume: true, structured: false, stdinPrompt: false, worktree: true, sessionIdFromStderr: true, nativeDelegation: true },
    invocation: 'hermes chat -q <prompt> -Q [--resume <id>] [--worktree] [--yolo] (or hermes -z <prompt> for a minimal one-shot)',
  },
  keeygeen: {
    id: 'keeygeen', label: 'KeeYGeeN CTF Agent', kind: 'http', defaultBin: null, env: 'PURGE_KEEYGEEN_URL',
    capabilities: { fresh: true, fork: false, resume: true, structured: false, http: true, nativeBackend: 'DSH container :8000' },
    invocation: 'POST /api/chat {conversation_id,message,model_mode}; poll /api/conversations while background',
  },
  pentestgpt: {
    id: 'pentestgpt', label: 'PentestGPT', kind: 'cli', defaultBin: 'pentestgpt', binEnv: 'PENTESTGPT_BIN', versionArgs: ['--help'],
    capabilities: { fresh: true, fork: false, resume: true, structured: false, cli: true, httpRunner: true, nativeBackend: 'DSH container :8085 / CLI wrapper' },
    invocation: 'pentestgpt --goal <prompt> --target <target> [--backend claude|codex] [--model ...] [--run-id ...] [--resume] (or HTTP runner :8085)',
  },
  pentestagent: {
    id: 'pentestagent', label: 'PentestAgent', kind: 'cli', defaultBin: 'pentestagent', binEnv: 'PENTESTAGENT_BIN', versionArgs: ['--help'],
    capabilities: { fresh: true, fork: false, resume: false, structured: false, cli: true, httpRunner: true, nativeBackend: 'DSH container :8085 / CLI wrapper' },
    invocation: 'pentestagent run --target <target> [--model ...] [--max-loops N] <task> (or HTTP runner :8085)',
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

export function targetForTask(task, options = {}) {
  const target = options.target || task.metadata?.target || task.metadata?.targets || process.env.PURGE_PENTEST_TARGET;
  if (!target) throw Object.assign(new Error(`${task.executor} requires task.metadata.target (or options.target)`), { code: 'EXECUTOR_INPUT' });
  return String(target);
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
    args.push(...extra);
    return { kind: 'spawn', executor: id, bin, args, stdin: prompt, cwd, env: {}, parse: 'claude-stream', trace: true };
  }

  if (id === 'codex') {
    const tempDir = options.tempDir || fs.mkdtempSync(path.join(os.tmpdir(), 'purge-codex-'));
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
    args.push('--', prompt);
    return { kind: 'spawn', executor: id, bin, args, stdin: '', cwd, env: {}, parse: 'opencode-json', trace: true };
  }

  if (id === 'hermes') {
    // `hermes -z` ignores --resume/--worktree (oneshot.py only receives model,
    // provider and toolsets). Use `hermes chat -q ... -Q`, which prints the
    // final response on stdout and `session_id: <id>` on stderr, when we need
    // resume/worktree/session capture. Minimal one-shot remains available via oneshot:true.
    if (!useContext && !options.worktree && !options.maxTurns && options.oneshot === true) {
      const args = [];
      pushOption(args, '-m', model);
      if (options.provider) pushOption(args, '--provider', options.provider);
      args.push(...extra, '-z', prompt);
      return { kind: 'spawn', executor: id, bin, args, stdin: '', cwd, env: {}, parse: 'text', trace: true };
    }
    const args = ['chat', '-q', prompt, '-Q'];
    if (useContext) args.push('--resume', parentSessionId);
    if (options.worktree) args.push('--worktree');
    pushOption(args, '-m', model);
    if (options.provider) pushOption(args, '--provider', options.provider);
    if (options.maxTurns) pushOption(args, '--max-turns', options.maxTurns);
    if (options.autoApprove !== false) args.push('--yolo');
    args.push(...extra);
    return { kind: 'spawn', executor: id, bin, args, stdin: '', cwd, env: {}, parse: 'hermes-chat', trace: true };
  }

  if (id === 'pentestgpt' || id === 'pentestagent') {
    const target = targetForTask(task, options);
    const useHttp = options.transport === 'http' || Boolean(options.baseURL);
    if (useHttp) {
      const httpPrompt = String(options.httpPrompt ?? task.metadata?.httpPrompt ?? prompt);
      if ([...httpPrompt.trim()].length > 800) {
        throw Object.assign(new Error(`${id} HTTP runner accepts at most 800 characters; set task.metadata.httpPrompt to a shorter operator prompt`), { code: 'EXECUTOR_INPUT' });
      }
      const baseURL = String(options.baseURL || process.env.PURGE_PENTEST_RUNNER_URL || 'http://127.0.0.1:8085').replace(/\/$/, '');
      return {
        kind: 'http', executor: id, mode: id, baseURL, target, prompt: httpPrompt,
        timeoutMs: Number(options.timeoutMs) || 600000, parse: `${id}-http`,
      };
    }
    if (id === 'pentestgpt') {
      const args = ['--goal', prompt, '--target', target];
      if (options.backend) pushOption(args, '--backend', options.backend);
      pushOption(args, '--model', model);
      if (options.effort) pushOption(args, '--effort', options.effort);
      if (options.runId) pushOption(args, '--run-id', options.runId);
      if (options.runsRoot) pushOption(args, '--runs-root', options.runsRoot);
      if (options.workspaceRoot) pushOption(args, '--workspace-root', options.workspaceRoot);
      if (options.maxDecisions) pushOption(args, '--max-decisions', options.maxDecisions);
      if (options.resume) args.push('--resume');
      args.push(...extra);
      return { kind: 'spawn', executor: id, bin, args, stdin: '', cwd, env: {}, parse: 'text', trace: true };
    }
    const args = ['run', '--target', target];
    pushOption(args, '--model', model);
    if (options.playbook) pushOption(args, '--playbook', options.playbook);
    if (options.maxLoops) pushOption(args, '--max-loops', options.maxLoops);
    if (options.report) pushOption(args, '--report', options.report);
    args.push(...extra, prompt);
    return { kind: 'spawn', executor: id, bin, args, stdin: '', cwd, env: {}, parse: 'text', trace: true };
  }

  if (id === 'keeygeen') {
    const baseURL = String(options.baseURL || process.env.PURGE_KEEYGEEN_URL || 'http://127.0.0.1:8000').replace(/\/$/, '');
    return {
      kind: 'http', executor: id,
      baseURL,
      conversationId: useContext || options.resume ? parentSessionId || task.sessionId || `purge-${task.id}` : `purge-${task.id}`,
      prompt, model: model || 'auto', timeoutMs: Number(options.timeoutMs) || 600000,
      parse: 'keeygeen-http',
    };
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

export function parseExecutorOutput(parse, raw, collectFile, stderr = '') {
  if (parse === 'claude-stream') {
    const parsed = finalTextFromClaudeStream(raw);
    return parsed || { text: String(raw || '').trim(), sessionId: null };
  }
  if (parse === 'opencode-json') return finalTextFromOpencodeJson(raw);
  if (parse === 'hermes-chat') return parseHermesChatOutput(raw, stderr);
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

function cleanup(tempDir) {
  if (!tempDir) return;
  try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch { /* ignore */ }
}

/** Run a built invocation through the real or injected spawn/fetch seam. */
export async function runInvocation(inv, options = {}) {
  const started = Date.now();
  const timeoutMs = Math.max(1000, Number(options.timeoutMs) || 600000);
  const signal = options.signal;
  if (inv.kind === 'http') return await runHttpInvocation(inv, { ...options, timeoutMs, started });

  const spawnFn = options.spawn || nodeSpawn;
  const traceDir = options.traceDir || path.join(os.tmpdir(), 'purge-orchestrator-traces');
  let traceFile = '';
  if (inv.executor !== 'pentestgpt' && inv.executor !== 'pentestagent') {
    try {
      fs.mkdirSync(traceDir, { recursive: true });
      traceFile = path.join(traceDir, `${inv.executor}-${Date.now()}-${process.pid}-${Math.random().toString(36).slice(2, 8)}.ndjson`);
    } catch { traceFile = ''; }
  }
  const env = { ...process.env, ...(options.env || {}), ...(inv.env || {}) };
  return await new Promise((resolve) => {
    let child;
    try {
      child = spawnFn(inv.bin, inv.args, { cwd: inv.cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    } catch (e) {
      cleanup(inv.tempDir);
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
      if (traceFile) { try { fs.appendFileSync(traceFile, s); } catch { /* ignore */ } }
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

function abortableTimeout(signal, timeoutMs) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(new Error('timeout')); }, timeoutMs);
  timer.unref?.();
  const onAbort = () => controller.abort(signal?.reason || new Error('aborted'));
  if (signal?.aborted) onAbort();
  else signal?.addEventListener('abort', onAbort, { once: true });
  return {
    signal: controller.signal,
    get timedOut() { return timedOut; },
    cleanup() { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); },
  };
}

function wait(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) { resolve(); return; }
    const timer = setTimeout(done, ms);
    function done() { clearTimeout(timer); signal?.removeEventListener('abort', done); resolve(); }
    signal?.addEventListener('abort', done, { once: true });
  });
}

function extractHttpTaskText(task) {
  if (!task || typeof task !== 'object') return '';
  for (const key of ['final', 'final_response', 'finalResponse', 'result', 'output', 'summary', 'text', 'report', 'message']) {
    const value = task[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (value && typeof value === 'object') {
      const inner = extractHttpTaskText(value);
      if (inner) return inner;
    }
  }
  return '';
}

async function runHttpInvocation(inv, options) {
  const fetchImpl = options.fetch || globalThis.fetch;
  const started = options.started || Date.now();
  const to = abortableTimeout(options.signal, inv.timeoutMs);
  const signal = to.signal;
  try {
    if (inv.executor === 'keeygeen') {
      let data;
      try {
        const response = await fetchImpl(`${inv.baseURL}/api/chat`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
          body: JSON.stringify({ conversation_id: inv.conversationId, message: inv.prompt, model_mode: inv.model || 'auto' }),
          signal,
        });
        try { data = await response.json(); } catch { data = null; }
        if (!response.ok || !data || data.ok === false) {
          return { ok: false, executor: inv.executor, exitCode: null, error: `KeeYGeeN HTTP ${response.status}: ${data?.reply || data?.error || 'request failed'}`, durationMs: Date.now() - started };
        }
      } catch (e) {
        return { ok: false, executor: inv.executor, exitCode: null, error: `KeeYGeeN request failed: ${e.message}`, durationMs: Date.now() - started };
      }
      const initialReply = typeof data.reply === 'string' ? data.reply.trim() : '';
      const sessionId = data.conversation_id || inv.conversationId;
      let latest = initialReply;
      let conversation = null;
      try {
        const r = await fetchImpl(`${inv.baseURL}/api/conversations`, { signal });
        if (r.ok) {
          const rows = await r.json();
          conversation = Array.isArray(rows) ? rows.find((x) => x.conversation_id === sessionId) || null : null;
        }
      } catch { /* conversation read is best-effort when reply already exists */ }
      const isBackground = Boolean(conversation && BACKGROUND_CONVERSATION_STATES.has(conversation.status));
      if (isBackground) {
        while (!signal.aborted && Date.now() - started < inv.timeoutMs) {
          try {
            const r = await fetchImpl(`${inv.baseURL}/api/conversations`, { signal });
            if (r.ok) {
              const rows = await r.json();
              conversation = Array.isArray(rows) ? rows.find((x) => x.conversation_id === sessionId) || null : conversation;
              const text = conversation ? [...(conversation.messages || [])].reverse().find((m) => m.role === 'assistant' && typeof m.text === 'string')?.text?.trim() : '';
              if (text) latest = text;
              if (conversation && TERMINAL_TASK_STATES.has(conversation.status)) break;
            }
          } catch { /* retry until deadline */ }
          await wait(options.pollMs || 1500, signal);
        }
        if (conversation && !TERMINAL_TASK_STATES.has(conversation.status) && !signal.aborted) {
          return { ok: false, executor: inv.executor, exitCode: null, sessionId, error: `KeeYGeeN conversation did not finish within ${inv.timeoutMs}ms`, durationMs: Date.now() - started };
        }
      }
      if (!latest) return { ok: false, executor: inv.executor, exitCode: null, sessionId, error: 'KeeYGeeN returned no final reply', durationMs: Date.now() - started };
      return { ok: true, executor: inv.executor, exitCode: 0, text: latest, sessionId, durationMs: Date.now() - started };
    }

    if (inv.executor === 'pentestgpt' || inv.executor === 'pentestagent') {
      let submitted;
      try {
        const response = await fetchImpl(`${inv.baseURL}/api/tasks`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ mode: inv.mode, target: inv.target, params: { prompt: inv.prompt } }),
          signal,
        });
        try { submitted = await response.json(); } catch { submitted = null; }
        if (!response.ok || !submitted || submitted.ok === false || !submitted.task?.id || submitted.task.mode !== inv.mode) {
          return { ok: false, executor: inv.executor, exitCode: null, error: `${inv.executor} HTTP runner rejected the task (HTTP ${response.status})`, durationMs: Date.now() - started };
        }
      } catch (e) {
        return { ok: false, executor: inv.executor, exitCode: null, error: `${inv.executor} HTTP runner request failed: ${e.message}`, durationMs: Date.now() - started };
      }
      const taskId = String(submitted.task.id);
      let task = submitted.task;
      while (!signal.aborted && Date.now() - started < inv.timeoutMs) {
        const state = String(task?.status || '').toLowerCase();
        if (TERMINAL_TASK_STATES.has(state)) {
          const text = extractHttpTaskText(task);
          if (FAILED_TASK_STATES.has(state)) {
            return { ok: false, executor: inv.executor, exitCode: null, sessionId: taskId, error: `${inv.executor} task ${taskId} ended ${state}${text ? `: ${tail(text, 1000)}` : ''}`, durationMs: Date.now() - started };
          }
          return { ok: true, executor: inv.executor, exitCode: 0, sessionId: taskId, text: text || JSON.stringify(task, null, 2), durationMs: Date.now() - started };
        }
        await wait(options.pollMs || 1000, signal);
        if (signal.aborted) break;
        try {
          const r = await fetchImpl(`${inv.baseURL}/api/tasks/${encodeURIComponent(taskId)}`, { signal });
          if (!r.ok) continue;
          const d = await r.json();
          if (d?.task?.id === taskId) task = d.task;
        } catch { /* retry until deadline */ }
      }
      return { ok: false, executor: inv.executor, exitCode: null, sessionId: taskId, error: signal.aborted ? `${inv.executor} HTTP runner request timed out or was aborted` : `${inv.executor} task ${taskId} did not finish within ${inv.timeoutMs}ms`, durationMs: Date.now() - started };
    }
    return { ok: false, executor: inv.executor, exitCode: null, error: `Unsupported HTTP executor: ${inv.executor}`, durationMs: Date.now() - started };
  } finally {
    to.cleanup();
  }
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
    if (spec.kind === 'http') {
      const baseURL = (spec.id === 'keeygeen' ? env.PURGE_KEEYGEEN_URL : env[spec.env]) || 'http://127.0.0.1:8000';
      result[spec.id] = { id: spec.id, label: spec.label, kind: 'http', available: true, endpoint: baseURL, capabilities: spec.capabilities, invocation: spec.invocation };
    } else {
      result[spec.id] = { id: spec.id, label: spec.label, kind: 'cli', available: Boolean(found), bin: found || override || spec.defaultBin || null, capabilities: spec.capabilities, invocation: spec.invocation };
    }
  }
  return result;
}

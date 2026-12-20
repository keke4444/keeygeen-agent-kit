/**
 * Worker bridge: claim a queued task, launch the configured external agent CLI/HTTP
 * backend, then submit the result envelope back to the parent inbox automatically.
 */
import { buildInvocation, runInvocation, EXTERNAL_EXECUTORS } from './executors.mjs';

function clipped(s, max = 60000) {
  const str = String(s || '');
  return str.length <= max ? str : `${str.slice(0, max - 80)}\n[output clipped to ${max} characters]`;
}

/**
 * Run one task through an external executor and settle it on the team board.
 * @returns {Promise<{ok:boolean, taskId:string, executor:string, task:object|null, run:object}>}
 */
export async function runTask(runtime, taskId, options = {}) {
  const state = runtime.store.read();
  const existing = state.tasks[taskId];
  if (!existing) throw Object.assign(new Error(`Task not found: ${taskId}`), { code: 'TASK_NOT_FOUND' });
  if (existing.parentId === null) throw Object.assign(new Error('Root coordinator cannot be executed as an external worker'), { code: 'ROOT_NOT_CLAIMABLE' });
  const executor = String(options.executor || existing.executor || '').toLowerCase();
  if (executor === 'host' || !EXTERNAL_EXECUTORS[executor]) {
    throw Object.assign(new Error(`Task ${taskId} needs an external executor (claude, codex, opencode, hermes, keeygeen, pentestgpt, pentestagent); got ${executor}`), { code: 'EXECUTOR_UNSET' });
  }
  if (existing.executor !== 'host' && existing.executor !== executor) {
    throw Object.assign(new Error(`Task ${taskId} was dispatched for ${existing.executor}, not ${executor}`), { code: 'EXECUTOR_MISMATCH' });
  }
  const parent = existing.parentId ? state.tasks[existing.parentId] : null;
  const metadata = existing.metadata && typeof existing.metadata === 'object' ? existing.metadata : {};
  const runOptions = { ...metadata, ...options };
  const parentSessionId = existing.context === 'fork'
    ? (runOptions.parentSessionId || parent?.sessionId || existing.parentSessionId || null)
    : null;

  const claimed = runtime.claim(taskId, { taskId });
  let run;
  try {
    const inv = buildInvocation(executor, { ...claimed, executor }, { ...runOptions, cwd: runOptions.cwd || claimed.cwd || process.cwd(), parentSessionId, timeoutMs: runOptions.timeoutMs || claimed.timeoutMs || 600000 });
    run = await runInvocation(inv, {
      ...runOptions,
      timeoutMs: runOptions.timeoutMs || claimed.timeoutMs || 600000,
      traceDir: runOptions.traceDir,
    });
  } catch (e) {
    run = { ok: false, executor, error: String(e?.message || e), exitCode: null, durationMs: 0 };
  }

  if (run.ok && run.text && run.text.trim()) {
    let task;
    try {
      task = runtime.complete(taskId, {
        workerId: taskId,
        summary: clipped(run.text.trim(), 60000),
        evidence: [],
        artifacts: [],
        sessionId: run.sessionId || null,
      });
    } catch (e) {
      const failed = runtime.fail(taskId, { workerId: taskId, error: `result rejected: ${e.message}`, recoverable: true, sessionId: run.sessionId || null });
      return { ok: false, taskId, executor, task: failed, run: { ...run, error: `result rejected: ${e.message}` } };
    }
    const after = runtime.store.read().tasks[taskId];
    return { ok: true, taskId, executor, task: after || task, run: { executor, exitCode: run.exitCode, sessionId: run.sessionId || null, traceFile: run.traceFile || '', durationMs: run.durationMs } };
  }

  const error = run.error || 'executor returned no result';
  const failed = runtime.fail(taskId, {
    workerId: taskId,
    error: clipped(error, 8000),
    recoverable: true,
    sessionId: run.sessionId || null,
  });
  return { ok: false, taskId, executor, task: failed, run: { executor, exitCode: run.exitCode ?? null, sessionId: run.sessionId || null, traceFile: run.traceFile || '', durationMs: run.durationMs || 0, error } };
}

/** Pick and execute the next dependency-ready queued task for an external executor. */
export async function runNext(runtime, options = {}) {
  const state = runtime.store.read();
  const executor = options.executor ? String(options.executor).toLowerCase() : null;
  const candidates = runtime.nextWork({ executor, limit: 50 }).filter((t) => {
    if (executor) return t.executor === executor;
    return t.executor !== 'host' && Boolean(EXTERNAL_EXECUTORS[t.executor]);
  });
  if (!candidates.length) return null;
  return await runTask(runtime, candidates[0].id, options);
}

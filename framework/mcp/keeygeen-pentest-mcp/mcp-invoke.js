// Unified pentest action surface. Maps the shared verb set
// (ask / dispatch / status / result / stop) plus a `mode` onto the existing
// coordination objects. No planning, no fabricated results.
const ALL_BACKENDS = Object.freeze(['keeygeen-ctf', 'pentestgpt', 'pentestagent']);
const MODE_BACKENDS = Object.freeze({
  keeygeen: Object.freeze(['keeygeen-ctf']),
  pentestgpt: Object.freeze(['pentestgpt']),
  pentestagent: Object.freeze(['pentestagent']),
  duo: Object.freeze(['pentestgpt', 'pentestagent']),
  trio: ALL_BACKENDS,
});

export class InvokeError extends Error {
  constructor(code, message, details = {}) { super(message); this.name = 'InvokeError'; this.code = code; Object.assign(this, details); }
}
function required(value, key, max) {
  if (typeof value !== 'string' || !value.trim()) throw new InvokeError('INVALID_INPUT', `${key} is required`);
  if (max && value.length > max) throw new InvokeError('INVALID_INPUT', `${key} exceeds ${max} characters`);
  return value;
}
const CATEGORIES = new Map(['Web', 'Pwn', 'Reverse', 'Crypto', 'Misc', 'Forensics'].map(name => [name.toLowerCase(), name]));
function categoryOf(value, fallback = 'Misc') { return CATEGORIES.get(String(value ?? fallback).toLowerCase()) || 'Misc'; }
function bounded(value, bytes = 16000) {
  let out; try { out = JSON.stringify(value); } catch { return { unserializable: true }; }
  return out.length <= bytes ? value : { truncated: true, bytes: out.length, preview: out.slice(0, bytes) };
}
export function summarizeRun(run) {
  return {
    runId: run.runId, backend: run.backend, missionId: run.missionId || null,
    name: run.name, target: run.target, status: run.status, state: run.state,
    terminal: run.terminal === true, approvalRequired: run.approvalRequired === true,
    taskId: run.handle?.taskId || null, workspace: run.handle?.workspace || null,
    summary: run.summary ? bounded(run.summary, 6000) : null,
    error: run.error || null, errorCode: run.errorCode || null,
    submittedAt: run.submittedAt, observedAt: run.observedAt,
    stopRequested: run.stopRequested === true, stopConfirmed: run.stopConfirmed === true,
  };
}
function scopeRecord(records, scopeId) {
  const record = records[scopeId];
  if (!record) throw new InvokeError('SCOPE_NOT_FOUND', 'No Host record for this session; open a conversation first');
  return record;
}
function runsOf(record, mode) {
  const runs = Array.isArray(record.groups?.runs) ? record.groups.runs : [];
  const allowed = MODE_BACKENDS[mode] || ALL_BACKENDS;
  return runs.filter(run => allowed.includes(run.backend));
}
function pickRun(record, mode, runId) {
  if (runId === undefined || runId === null) return null;
  const run = runsOf(record, mode).find(item => item.runId === runId);
  if (!run) throw new InvokeError('RUN_NOT_FOUND', `runId does not belong to mode ${mode} in this session`);
  return run;
}
async function poll(predicate, { waitSeconds, signal }) {
  const budget = Math.min(Math.max(waitSeconds || 0, 0), 30) * 1000;
  const deadline = Date.now() + budget;
  for (;;) {
    const value = await predicate();
    const settled = value.every(item => item.terminal);
    if (settled || Date.now() >= deadline) return { value, timedOut: !settled };
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, Math.min(1500, Math.max(deadline - Date.now(), 50)));
      signal?.addEventListener('abort', () => { clearTimeout(timer); reject(new InvokeError('ABORTED', 'Request cancelled')); }, { once: true });
    });
  }
}

export function createMcpInvoker({ coordinator, conversation, records, save }) {
  // Single-backend and pair modes share the coordinator's run book.
  async function dispatchRun(record, mode, args, signal) {
    const backends = MODE_BACKENDS[mode];
    const prompt = required(args.prompt ?? args.message, 'prompt');
    if (backends.length === 1) {
      const backend = backends[0];
      const target = required(args.target ?? prompt, 'target', 2048);
      if (backend !== 'keeygeen-ctf') {
        const dispatch = {
          sessionId: record.id, backend, target,
          description: prompt, name: args.name, requestId: args.requestId,
          category: categoryOf(args.category, record.category),
        };
        return { runs: [summarizeRun(await coordinator.dispatch(record, dispatch, { signal }))] };
      }
      const handle = await coordinator.adapter('keeygeen-ctf').submit({
        name: args.name || `MCP-${Date.now()}`, category: categoryOf(args.category, record.category),
        description: prompt, prompt, url: /^https?:\/\//i.test(target) ? target : '',
      }, { signal });
      return { workspace: handle.workspace, backend, state: handle.state ?? 'submitted' };
    }
    // duo: DSH-style assignment of both workers. trio: all three plan themselves.
    if (mode === 'duo') {
      const results = [];
      for (const backend of backends) {
        const dispatch = {
          sessionId: record.id, backend, target: required(args.target ?? prompt, 'target', 2048),
          description: prompt, name: args.name, requestId: args.requestId ? `${args.requestId}-${backend}` : undefined,
          category: categoryOf(args.category, record.category),
        };
        results.push(summarizeRun(await coordinator.dispatch(record, dispatch, { signal })));
      }
      return { runs: results };
    }
    const mission = prompt;
    const target = args.target || mission.match(/https?:\/\/[^\s<>"'，。；]+/i)?.[0] || mission.match(/\b(?:\d{1,3}\.){3}\d{1,3}(?:\/\d{1,2})?\b/)?.[0] || mission;
    const group = await coordinator.launchAutonomous(record, { mission, target, category: categoryOf(args.category, record.category) }, { signal });
    return { missionId: group.missionId, runs: runsOf(record, mode).map(summarizeRun) };
  }

  async function ask(record, mode, args, signal) {
    const message = required(args.message ?? args.prompt, 'message');
    if (mode === 'keeygeen') {
      const reply = await conversation.chat(record, message, { signal, save });
      return { reply: reply.text, conversationId: reply.conversationId, background: reply.background === true, mode: reply.mode, model: reply.model };
    }
    return dispatchRun(record, mode, { ...args, prompt: message }, signal);
  }

  return async function invoke(args, signal) {
    if (!args || typeof args !== 'object') throw new InvokeError('INVALID_INPUT', 'Invocation body is required');
    const mode = args.mode;
    if (!Object.hasOwn(MODE_BACKENDS, mode)) throw new InvokeError('INVALID_INPUT', `mode must be one of ${Object.keys(MODE_BACKENDS).join(', ')}`);
    const scopeId = required(args.scopeId, 'scopeId', 200);
    const action = required(args.action, 'action');
    const record = scopeRecord(records, scopeId);
    record.id = scopeId;

    switch (action) {
      case 'ask':
        return ask(record, mode, args, signal);
      case 'dispatch':
        return dispatchRun(record, mode, args, signal);
      case 'status': {
        const group = await coordinator.status(record, { signal });
        await save();
        const selected = pickRun(record, mode, args.runId);
        return selected
          ? { run: summarizeRun(selected), groupStatus: group.status }
          : { mode, status: group.status, runs: runsOf(record, mode).map(summarizeRun) };
      }
      case 'result': {
        const read = async () => {
          await coordinator.status(record, { signal });
          await save();
          return runsOf(record, mode).map(summarizeRun);
        };
        const { value, timedOut } = await poll(read, { waitSeconds: args.waitSeconds, signal });
        const selected = args.runId ? value.filter(item => item.runId === args.runId) : value;
        if (args.runId && !selected.length) throw new InvokeError('RUN_NOT_FOUND', 'runId does not belong to this session');
        return { mode, timedOut, runs: selected };
      }
      case 'stop': {
        const targets = args.runId ? [pickRun(record, mode, args.runId)] : runsOf(record, mode).filter(run => !run.terminal);
        for (const run of targets) await coordinator.stop(record, run.runId, { signal });
        const group = await coordinator.status(record, { signal });
        await save();
        return { mode, status: group.status, runs: runsOf(record, mode).map(summarizeRun) };
      }
      default:
        throw new InvokeError('UNKNOWN_ACTION', `Unknown action: ${action}`);
    }
  };
}

export { MODE_BACKENDS };
export default createMcpInvoker;

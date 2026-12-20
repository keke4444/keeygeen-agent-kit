import { createHash, randomUUID } from 'node:crypto';

/** Pure orchestration. Adapters execute; this module never plans or approves.
 * `mode` selects which backends a dispatch may reach; the single
 * keeygeen-pentest preset exposes all of them through one MCP server. */
export const MODE_BACKENDS = Object.freeze({
  keeygeen: Object.freeze(['keeygeen-ctf']),
  pentestgpt: Object.freeze(['pentestgpt']),
  pentestagent: Object.freeze(['pentestagent']),
  duo: Object.freeze(['pentestgpt', 'pentestagent']),
  trio: Object.freeze(['keeygeen-ctf', 'pentestgpt', 'pentestagent']),
});
const ALL = MODE_BACKENDS.trio;
const DUO = MODE_BACKENDS.duo;
const TERMINAL = new Set(['completed', 'done', 'succeeded', 'failed', 'error', 'aborted', 'cancelled', 'canceled', 'stopped', 'rejected', 'expired']);
const APPROVAL = new Set(['pending_approval', 'waiting_approval', 'awaiting_approval']);
const CATEGORY = new Map(['Web', 'Pwn', 'Reverse', 'Crypto', 'Misc', 'Forensics'].map(value => [value.toLowerCase(), value]));
export class GroupError extends Error {
  constructor(code, message, details = {}) { super(message); this.name = 'GroupError'; this.code = code; Object.assign(this, details); }
}
function requireText(value, key) { if (typeof value !== 'string' || !value.trim()) throw new GroupError('INVALID_INPUT', `${key} is required`); return value; }
function categoryOf(value = 'Misc') { const category = CATEGORY.get(String(value).toLowerCase()); if (!category) throw new GroupError('INVALID_INPUT', 'Unsupported category'); return category; }
function stateOf(value) { return typeof value === 'string' && value ? value : 'unknown'; }
function setState(run, state, terminal = false) { run.status = run.state = stateOf(state); run.terminal = terminal === true || TERMINAL.has(run.status); run.approvalRequired = APPROVAL.has(run.status); }
function errorOn(run, operation, error) {
  run.error = String(error?.message || error).slice(0, 1600);
  run.errorCode = error?.code || `${operation.toUpperCase()}_FAILED`;
  run.lastErrorOperation = operation;
  run.errors ||= [];
  run.errors.push({ operation, code: run.errorCode, message: run.error, ...(error?.mutationOutcome ? { mutationOutcome: error.mutationOutcome } : {}) });
  run.errors = run.errors.slice(-8);
}
function groupsOf(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) throw new GroupError('INVALID_RECORD', 'A session-owned record is required');
  record.groups ||= { version: 1, runs: [], missions: [] };
  if (record.groups.version !== 1 || !Array.isArray(record.groups.runs) || !Array.isArray(record.groups.missions)) throw new GroupError('INVALID_RECORD', 'Unsupported groups state');
  return record.groups;
}
function summarize(task) {
  if (!task || typeof task !== 'object') return null;
  const out = {};
  for (const key of ['id', 'task_id', 'status', 'stage', 'phase', 'name', 'target', 'exit_code', 'exitCode', 'returncode', 'flag', 'error', 'result', 'summary', 'approval_required']) {
    const value = task[key];
    if (value === null || ['number', 'boolean'].includes(typeof value)) out[key] = value;
    else if (typeof value === 'string') out[key] = value.slice(0, 1500);
  }
  return out;
}
function aggregateStatus(runs) {
  if (!runs.length) return 'idle';
  if (runs.some(run => run.status === 'submission-unknown')) return 'submission-unknown';
  if (runs.some(run => run.status === 'submitting')) return 'submitting';
  if (runs.some(run => !run.terminal && !run.approvalRequired)) return 'running';
  if (runs.some(run => !run.terminal)) return 'pending_approval';
  if (runs.every(run => ['completed', 'done', 'succeeded'].includes(run.status))) return 'completed';
  if (runs.every(run => ['aborted', 'cancelled', 'canceled', 'stopped', 'rejected'].includes(run.status))) return 'stopped';
  return 'settled-with-errors';
}
function view(record) {
  const groups = groupsOf(record);
  return { status: aggregateStatus(groups.runs), terminal: groups.runs.length > 0 && groups.runs.every(run => run.terminal), runs: groups.runs.map(run => ({ runId: run.runId, backend: run.backend, missionId: run.missionId || null, name: run.name, target: run.target, status: run.status, state: run.state, terminal: run.terminal === true, approvalRequired: run.approvalRequired === true, taskId: run.handle?.taskId || null, workspace: run.handle?.workspace || null, summary: run.summary || null, error: run.error || null, errorCode: run.errorCode || null, lastErrorOperation: run.lastErrorOperation || null, submittedAt: run.submittedAt, observedAt: run.observedAt, stopRequested: run.stopRequested === true, stopConfirmed: run.stopConfirmed === true })), missions: groups.missions.map(mission => ({ missionId: mission.missionId, name: mission.name, target: mission.target, createdAt: mission.createdAt, runIds: [...mission.runIds] })) };
}

/**
 * record.groups = {version:1,runs:Run[],missions:Mission[]} is owned by Host.
 * save receives a detached complete record snapshot and is awaited before I/O.
 * Return values are detached: dispatch -> saved Run; other methods -> aggregate.
 */
export class GroupCoordinator {
  constructor({ adapters, save, now = Date.now } = {}) {
    if (!adapters || typeof adapters !== 'object') throw new TypeError('adapters is required');
    if (typeof save !== 'function') throw new TypeError('save(record) is required');
    if (typeof now !== 'function') throw new TypeError('now must be a function');
    this.adapters = adapters; this.save = save; this.now = now;
    this.recordQueues = new WeakMap(); this.saveTail = Promise.resolve();
  }
  queue(record, operation) {
    groupsOf(record);
    const previous = this.recordQueues.get(record) || Promise.resolve();
    const pending = previous.catch(() => {}).then(operation);
    this.recordQueues.set(record, pending);
    return pending.finally(() => { if (this.recordQueues.get(record) === pending) this.recordQueues.delete(record); });
  }
  async persist(record) {
    const groups = groupsOf(record); groups.updatedAt = this.now(); groups.status = aggregateStatus(groups.runs);
    const snapshot = structuredClone(record);
    const pending = this.saveTail.then(() => this.save(snapshot));
    this.saveTail = pending.catch(() => {});
    await pending;
  }
  adapter(backend) { const adapter = this.adapters[backend]; if (!adapter) throw new GroupError('BACKEND_UNAVAILABLE', `No adapter for ${backend}`); return adapter; }
  normalized(input, allowed) {
    const backend = requireText(input?.backend, 'backend');
    if (!allowed.includes(backend)) throw new GroupError('BACKEND_NOT_ALLOWED', `${backend} is not a member of this preset`);
    const description = requireText(input.description || input.prompt, 'description');
    const supplemental = typeof input.prompt === 'string' ? input.prompt : '';
    const prompt = supplemental && supplemental !== description ? `${description}\n\n${supplemental}` : description;
    const target = requireText(input.target || description, 'target');
    const name = typeof input.name === 'string' && input.name.trim() ? input.name : `DSH-${backend}-${this.now()}`;
    const category = categoryOf(input.category);
    const requestId = input.requestId === undefined ? null : requireText(input.requestId, 'requestId');
    const fingerprint = createHash('sha256').update(JSON.stringify({ backend, name: input.name || '', description, target, category, prompt })).digest('hex');
    return { backend, name, description, target, category, prompt, requestId, fingerprint };
  }
  findDuplicate(record, input) {
    const runs = groupsOf(record).runs;
    if (input.requestId) {
      const existing = runs.find(run => run.backend === input.backend && run.requestId === input.requestId);
      if (existing) {
        if (existing.fingerprint !== input.fingerprint) throw new GroupError('REQUEST_ID_CONFLICT', 'requestId already identifies a different assignment');
        return existing;
      }
    }
    const pending = runs.find(run => run.backend === input.backend && !run.terminal);
    if (!pending) return null;
    if (pending.fingerprint === input.fingerprint) return pending;
    throw new GroupError('BACKEND_BUSY', `${input.backend} has a pending or active assignment; observe or stop it before assigning another`, { runId: pending.runId });
  }
  placeholder(record, input, missionId = null) {
    const run = { runId: randomUUID(), backend: input.backend, requestId: input.requestId, fingerprint: input.fingerprint, missionId, name: input.name, description: input.description, target: input.target, category: input.category, prompt: input.prompt, handle: null, state: 'submitting', status: 'submitting', terminal: false, approvalRequired: false, summary: null, error: null, errors: [], submittedAt: this.now(), observedAt: null, stopRequested: false, stopConfirmed: false };
    groupsOf(record).runs.push(run); return run;
  }
  async submit(record, run, { signal } = {}) {
    try {
      if (run.backend !== 'keeygeen-ctf' && [...run.prompt.trim()].length > 800) throw new GroupError('INVALID_INPUT', 'CLI prompt limit is 800 characters; original task is retained and will not be truncated');
      const adapter = this.adapter(run.backend);
      run.handle = run.backend === 'keeygeen-ctf'
        ? await adapter.submit({ name: run.name, category: run.category, description: run.description, prompt: run.prompt, url: /^https?:\/\//i.test(run.target) ? run.target : '' }, { signal })
        : await adapter.submit({ target: run.target, prompt: run.prompt }, { signal });
      setState(run, run.handle?.state || 'submitted'); run.observedAt = this.now();
    } catch (error) {
      setState(run, error?.mutationOutcome === 'unknown' ? 'submission-unknown' : 'failed', error?.mutationOutcome !== 'unknown');
      errorOn(run, 'submit', error);
    }
    try { await this.persist(record); } catch (error) {
      errorOn(run, 'persist', error);
      throw new GroupError('PERSISTENCE_ERROR', 'Submission outcome could not be persisted; do not resubmit', { runId: run.runId, mutationOutcome: 'unknown', receipt: structuredClone(run) });
    }
    return structuredClone(run);
  }
  dispatch(record, input, options = {}) {
    return this.queue(record, async () => {
      const normalized = this.normalized(input, DUO);
      const duplicate = this.findDuplicate(record, normalized); if (duplicate) return structuredClone(duplicate);
      const run = this.placeholder(record, normalized);
      try { await this.persist(record); } catch (error) { setState(run, 'failed', true); errorOn(run, 'persist', error); throw new GroupError('PERSISTENCE_ERROR', 'Could not persist assignment; backend was not called', { runId: run.runId }); }
      return this.submit(record, run, options);
    });
  }
  launchAutonomous(record, { mission, target, name, category } = {}, options = {}) {
    return this.queue(record, async () => {
      requireText(mission, 'mission');
      const groups = groupsOf(record);
      const fingerprint = createHash('sha256').update(JSON.stringify({ mission, target: target || mission, category: categoryOf(category) })).digest('hex');
      const existing = groups.missions.find(item => item.fingerprint === fingerprint && item.runIds.some(id => groups.runs.some(run => run.runId === id && !run.terminal)));
      if (existing) return { missionId: existing.missionId, ...view(record), runs: view(record).runs.filter(run => run.missionId === existing.missionId) };
      // Reject conflicting pending workers before reserving a new mission. This
      // does not turn a long task into a planner-generated abbreviated task.
      for (const backend of ALL) if (groups.runs.some(run => run.backend === backend && !run.terminal)) throw new GroupError('BACKEND_BUSY', `${backend} already has a pending or active assignment`);
      const missionId = randomUUID();
      const inputs = ALL.map(backend => this.normalized({ backend, name: name || `DSH-trio-${missionId.slice(0, 8)}-${backend}`, description: mission, prompt: mission, target: target || mission, category }, ALL));
      const runs = inputs.map(input => this.placeholder(record, input, missionId));
      groups.missions.push({ missionId, fingerprint, mission, target: target || mission, name: name || `DSH-trio-${missionId.slice(0, 8)}`, category: categoryOf(category), createdAt: this.now(), runIds: runs.map(run => run.runId) });
      try { await this.persist(record); } catch (error) { for (const run of runs) { setState(run, 'failed', true); errorOn(run, 'persist', error); } throw new GroupError('PERSISTENCE_ERROR', 'Could not persist mission; no backend was called', { missionId }); }
      // All members receive the exact original mission and launch independently.
      // One failed/rejected/unknown member never cancels or retries other members.
      const settled = await Promise.allSettled(runs.map(run => this.submit(record, run, options)));
      const rejected = settled.find(result => result.status === 'rejected');
      if (rejected) throw rejected.reason;
      return { missionId, ...view(record), runs: view(record).runs.filter(run => run.missionId === missionId) };
    });
  }
  status(record, { signal } = {}) {
    return this.queue(record, async () => {
      await Promise.all(groupsOf(record).runs.filter(run => run.handle && (!run.terminal || run.summary === null || (run.stopRequested && !run.stopConfirmed))).map(async run => {
        try {
          const result = await this.adapter(run.backend).status(run.handle, { signal });
          run.handle = result.handle || run.handle;
          run.approvalRequired = result.task?.approval_required === true || result.state === 'pending_approval'; setState(run, result.state, result.terminal === true);
          run.summary = summarize(result.task); run.observedAt = this.now(); run.error = null; run.errorCode = null;
          // Only an explicit backend process observation confirms a stop. A status
          // label or accepted stop request alone is not process-exit evidence.
          if (run.stopRequested && run.terminal && result.running === false) run.stopConfirmed = true;
        } catch (error) { errorOn(run, 'status', error); }
      }));
      await this.persist(record); return view(record);
    });
  }
  stop(record, runId, { signal } = {}) {
    return this.queue(record, async () => {
      const selected = groupsOf(record).runs.filter(run => runId === undefined || run.runId === runId);
      if (runId !== undefined && !selected.length) throw new GroupError('RUN_NOT_FOUND', 'runId does not belong to this session record');
      await Promise.all(selected.filter(run => !run.terminal).map(async run => {
        if (!run.handle) { errorOn(run, 'stop', new GroupError('UNASSOCIATED_TASK', 'No correlated backend handle; cannot safely stop this assignment')); return; }
        try {
          const result = await this.adapter(run.backend).stop(run.handle, { signal });
          run.stopRequested = result.requested === true; run.stopConfirmed = result.confirmed === true;
          run.stopResult = structuredClone(result); setState(run, result.state || 'stop-requested', result.terminal === true); run.error = null; run.errorCode = null;
        } catch (error) { errorOn(run, 'stop', error); }
      }));
      await this.persist(record); return view(record);
    });
  }
}
export default GroupCoordinator;

export { view as groupView };

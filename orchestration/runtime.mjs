/**
 * TeamRuntime — portable parent/child task board for security-research agents.
 *
 * The runtime is transport-agnostic. It can be driven by:
 *   - the orchestration MCP server (team_* tools),
 *   - the purge CLI (purge team ...),
 *   - a DSH preset using native subagent/subagent_fork,
 *   - Claude Code / Codex / OpenCode / ZCode / Hermes calls to the same tools.
 *
 * Handoff model:
 *   parent --dispatch--> queued task --claim--> running child
 *   child  --complete--> awaiting_review --review(accept)--> verified_success
 *                                      \--review(rework)--> needs_rework
 *   child result / parent message / rework notice are delivered as inbox events.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { OrchestrationStore } from './store.mjs';
import {
  ACTIVE_STATUSES, OPEN_STATUSES, COMPLETED_STATUSES, TERMINAL_STATUSES,
  newId, nowIso, text, oneOf, redactSecrets, withExecutionContract,
  parseResultSignals, validateResultOutput, normalizeEvidence, normalizeArtifacts,
  normalizeAcceptance, normalizeExecutor, normalizeContext, normalizePreset,
  resultEnvelope, PROTOCOL_VERSION,
} from './protocol.mjs';

function fail(code, message, extra = {}) {
  return Object.assign(new Error(message), { code, ...extra });
}

function clone(v) { return JSON.parse(JSON.stringify(v)); }

function verifyArtifact(artifact, cwd) {
  const claimed = String(artifact.sha256 || '').toLowerCase();
  const absolutePath = path.resolve(cwd || process.cwd(), artifact.path);
  const result = { ...artifact, path: absolutePath, submittedBy: 'child', verifiedByOrchestrator: false };
  if (!/^[a-f0-9]{64}$/.test(claimed)) return { ...result, verification: 'missing_or_invalid_hash' };
  let fd;
  try {
    fd = fs.openSync(absolutePath, 'r');
    const before = fs.fstatSync(fd);
    if (!before.isFile()) return { ...result, verification: 'not_a_regular_file' };
    const hash = crypto.createHash('sha256');
    const buffer = Buffer.allocUnsafe(64 * 1024);
    let bytes;
    while ((bytes = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) hash.update(buffer.subarray(0, bytes));
    const after = fs.fstatSync(fd);
    if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ino !== after.ino || before.dev !== after.dev) {
      return { ...result, actualSha256: hash.digest('hex'), verification: 'file_changed_during_hash' };
    }
    const actualSha256 = hash.digest('hex');
    const verified = actualSha256 === claimed;
    return { ...result, actualSha256, verification: verified ? 'verified' : 'hash_mismatch', verifiedByOrchestrator: verified };
  } catch (error) {
    return { ...result, verification: error?.code === 'ENOENT' ? 'file_missing' : 'read_error', verificationError: String(error?.code || error?.message || 'read error') };
  } finally {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch { /* already closed */ } }
  }
}

function validatePlatformReceipt(receipt) {
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt) || receipt.parseError) {
    return { valid: false, reason: 'receipt must be a JSON object' };
  }
  const hasOutcome = typeof receipt.correct === 'boolean'
    || (typeof receipt.status === 'string' && receipt.status.trim().length > 0);
  const hasPlatform = typeof receipt.platform === 'string' && receipt.platform.trim().length > 0;
  const hasReceiptId = typeof receipt.receiptId === 'string' || typeof receipt.id === 'string';
  const scoreValid = receipt.score === undefined || (typeof receipt.score === 'number' && Number.isFinite(receipt.score));
  if ((!hasOutcome && !hasPlatform) || !scoreValid || (receipt.timestamp !== undefined && !Number.isFinite(Date.parse(receipt.timestamp)))) {
    return { valid: false, reason: 'receipt needs a platform or outcome, with valid optional score/timestamp fields' };
  }
  return { valid: true, reason: '', receiptId: hasReceiptId ? String(receipt.receiptId || receipt.id) : null };
}

function getTeam(state, idOrTaskId) {
  if (state.teams[idOrTaskId]) return state.teams[idOrTaskId];
  const task = state.tasks[idOrTaskId];
  if (task && state.teams[task.teamId]) return state.teams[task.teamId];
  throw fail('TEAM_NOT_FOUND', `Team not found: ${idOrTaskId}`);
}

function getTask(state, id) {
  const t = state.tasks[id];
  if (!t) throw fail('TASK_NOT_FOUND', `Task not found: ${id}`);
  return t;
}

function isAncestor(state, ancestorId, taskId) {
  let cur = state.tasks[taskId];
  const seen = new Set();
  while (cur && cur.parentId && !seen.has(cur.parentId)) {
    if (cur.parentId === ancestorId) return true;
    seen.add(cur.parentId);
    cur = state.tasks[cur.parentId];
  }
  return false;
}

function validateDependencyOrder(assignments) {
  const keys = new Set();
  for (const a of assignments) {
    if (keys.has(a.key)) throw fail('DUPLICATE_KEY', `Duplicate assignment key: ${a.key}`);
    keys.add(a.key);
  }
  for (const a of assignments) {
    for (const dep of a.dependsOn) {
      if (!keys.has(dep)) throw fail('UNKNOWN_DEPENDENCY', `Assignment ${a.key} depends on unknown key ${dep}`);
      if (dep === a.key) throw fail('DEPENDENCY_CYCLE', `Assignment ${a.key} depends on itself`);
    }
  }
  const state = new Map(); // 0 visiting, 1 done
  const visit = (key) => {
    if (state.get(key) === 1) return;
    if (state.get(key) === 0) throw fail('DEPENDENCY_CYCLE', `Dependency cycle at ${key}`);
    state.set(key, 0);
    const a = assignments.find((x) => x.key === key);
    for (const dep of a.dependsOn) visit(dep);
    state.set(key, 1);
  };
  for (const a of assignments) visit(a.key);
}

function viewTask(task) {
  return clone(task);
}

export class TeamRuntime {
  constructor(options = {}) {
    this.store = new OrchestrationStore(options);
    this.now = options.now || Date.now;
  }

  _event(state, type, to, data = {}, from = null) {
    return this.store.pushEvent(state, { type, from, to, ...data });
  }

  openTeam(input = {}) {
    const objective = text(input.objective, 'objective', { max: 16000 });
    const preset = normalizePreset(input.preset);
    const maxConcurrent = Math.min(32, Math.max(1, Number(input.maxConcurrent) || 4));
    const maxDepth = Math.min(8, Math.max(1, Number(input.maxDepth) || 3));
    const adapter = String(input.adapter || 'generic').toLowerCase();
    const name = String(input.name || objective.slice(0, 80)).trim();
    const rootId = newId('root');
    const at = nowIso(this.now());
    return this.store.update((state) => {
      state.groups ||= {};
      const team = {
        id: rootId, rootId, name, objective, preset, adapter,
        status: 'active', maxConcurrent, maxDepth,
        createdAt: at, updatedAt: at,
      };
      const root = {
        id: rootId, teamId: rootId, rootId, parentId: null, key: 'root',
        title: name, executor: 'host', context: 'root', depth: 0,
        prompt: objective, acceptance: ['Final objective delivered with reproducible evidence'],
        dependsOn: [], status: 'running', workerId: rootId, attempt: 1,
        createdAt: at, updatedAt: at, startedAt: at, endedAt: null,
        result: null, review: null, history: [{ at, action: 'team.opened' }],
      };
      state.teams[rootId] = team;
      state.tasks[rootId] = root;
      this._event(state, 'team.opened', rootId, { teamId: rootId, preset });
      return { teamId: rootId, rootId, team: clone(team), root: viewTask(root) };
    });
  }

  status(idOrRoot) {
    const state = this.store.read();
    const team = getTeam(state, idOrRoot);
    const tasks = Object.values(state.tasks).filter((t) => t.teamId === team.id);
    const counts = {};
    for (const t of tasks) counts[t.status] = (counts[t.status] || 0) + 1;
    const running = tasks.filter((t) => t.parentId !== null && ACTIVE_STATUSES.includes(t.status)).length;
    return {
      protocolVersion: PROTOCOL_VERSION,
      team: clone(team),
      root: viewTask(getTask(state, team.rootId)),
      counts,
      capacity: { maxConcurrent: team.maxConcurrent, running, available: Math.max(0, team.maxConcurrent - running) },
      unresolved: tasks.filter((t) => t.id !== team.rootId && (OPEN_STATUSES.includes(t.status) || t.status === 'failed')).map((t) => t.id),
      tasks: tasks.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)) || a.id.localeCompare(b.id)).map(viewTask),
    };
  }

  listTeams() {
    const state = this.store.read();
    return Object.values(state.teams).map((team) => ({
      id: team.id, name: team.name, preset: team.preset, status: team.status,
      objective: team.objective, createdAt: team.createdAt, updatedAt: team.updatedAt,
    }));
  }

  dispatch(parentId, input = {}) {
    const assignments = input.assignments;
    if (!Array.isArray(assignments) || assignments.length === 0 || assignments.length > 32) {
      throw fail('INVALID_ASSIGNMENTS', 'assignments must contain 1-32 items');
    }
    const normalized = assignments.map((a, i) => {
      if (!a || typeof a !== 'object') throw fail('INVALID_ASSIGNMENT', `assignments[${i}] must be an object`);
      const key = text(a.key || `t${i + 1}`, `assignments[${i}].key`, { max: 80 });
      const prompt = text(a.prompt, `assignments[${i}].prompt`, { max: 32000 });
      const acceptance = normalizeAcceptance(a.acceptance);
      const executor = normalizeExecutor(a.executor || 'host');
      const context = normalizeContext(a.context || 'fresh');
      if (context === 'root') throw fail('INVALID_CONTEXT', 'child task context must be fresh or fork');
      const dependsOn = Array.isArray(a.dependsOn) ? a.dependsOn.map((d) => String(d)) : [];
      return {
        key, prompt, acceptance, executor, context, dependsOn,
        title: String(a.title || a.label || key).slice(0, 200),
        timeoutMs: a.timeoutMs === undefined ? null : Math.max(1000, Math.min(3600000, Number(a.timeoutMs) || 600000)),
        model: a.model || null,
        cwd: a.cwd || null,
        metadata: a.metadata && typeof a.metadata === 'object' ? clone(a.metadata) : {},
      };
    });
    validateDependencyOrder(normalized);
    const requestId = input.requestId ? text(input.requestId, 'requestId', { max: 200 }) : null;
    const fingerprint = crypto.createHash('sha256').update(JSON.stringify({ assignments: normalized, objective: input.objective || '' })).digest('hex');
    return this.store.update((state) => {
      state.groups ||= {};
      const parent = getTask(state, parentId);
      const team = getTeam(state, parent.teamId);
      if (team.status !== 'active') throw fail('TEAM_FINALIZED', `Team ${team.id} is not active`);
      if (['cancelled', 'expired'].includes(parent.status)) throw fail('PARENT_CLOSED', `Parent task ${parentId} is closed`);
      const depth = parent.depth + 1;
      if (depth > team.maxDepth) throw fail('MAX_DEPTH', `Task depth ${depth} exceeds team maxDepth ${team.maxDepth}`);
      if (requestId) {
        const old = Object.values(state.groups).find((g) => g.parentId === parentId && g.requestId === requestId);
        if (old) {
          if (old.fingerprint !== fingerprint) throw fail('REQUEST_ID_CONFLICT', `requestId ${requestId} was used for a different plan`);
          return { groupId: old.id, tasks: old.tasks.map((id) => viewTask(getTask(state, id))), reused: true };
        }
      }
      const at = nowIso(this.now());
      const ids = Object.fromEntries(normalized.map((a) => [a.key, newId('task')]));
      const created = normalized.map((a) => {
        const task = {
          id: ids[a.key], teamId: team.id, rootId: team.rootId, parentId, key: a.key,
          title: a.title, executor: a.executor, context: a.context, depth,
          prompt: withExecutionContract(a.prompt), acceptance: a.acceptance,
          dependsOn: a.dependsOn.map((k) => ids[k]), timeoutMs: a.timeoutMs,
          model: a.model, cwd: a.cwd, metadata: a.metadata,
          status: 'queued', workerId: null, attempt: 0, createdAt: at, updatedAt: at,
          startedAt: null, endedAt: null, heartbeatAt: null, progressNote: '',
          result: null, review: null, reviewCount: 0,
          history: [{ at, action: 'task.dispatched', parentId }],
        };
        state.tasks[task.id] = task;
        return task;
      });
      const groupId = newId('group');
      state.groups[groupId] = {
        id: groupId, teamId: team.id, parentId, objective: String(input.objective || '').slice(0, 8000),
        requestId, fingerprint, createdAt: at, tasks: created.map((t) => t.id),
      };
      team.updatedAt = at;
      this._event(state, 'tasks.dispatched', parentId, {
        groupId, tasks: created.map((t) => ({ id: t.id, key: t.key, status: t.status })),
      }, parentId);
      return { groupId, tasks: created.map(viewTask), reused: false, meaning: 'Accepted for scheduling only; results require team_complete and team_review.' };
    });
  }

  _depsSatisfied(state, task) {
    return task.dependsOn.every((id) => {
      const t = state.tasks[id];
      return t && COMPLETED_STATUSES.includes(t.status);
    });
  }

  nextWork(options = {}) {
    const state = this.store.read();
    const executor = options.executor ? String(options.executor).toLowerCase() : null;
    return Object.values(state.tasks)
      .filter((t) => t.parentId !== null && t.status === 'queued' && (!executor || t.executor === executor) && this._depsSatisfied(state, t))
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
      .slice(0, Math.max(1, Math.min(100, Number(options.limit) || 20)))
      .map((t) => ({ id: t.id, teamId: t.teamId, key: t.key, title: t.title, executor: t.executor, context: t.context, depth: t.depth }));
  }

  claim(workerId, options = {}) {
    const wid = text(workerId, 'workerId', { max: 200 });
    const taskId = options.taskId ? String(options.taskId) : null;
    return this.store.update((state) => {
      const at = nowIso(this.now());
      let task = null;
      if (taskId) {
        task = getTask(state, taskId);
        if (task.parentId === null) throw fail('ROOT_NOT_CLAIMABLE', 'Root coordinator task cannot be claimed');
        if (!['queued', 'needs_rework'].includes(task.status)) {
          throw fail('TASK_NOT_CLAIMABLE', `Task ${taskId} is ${task.status}`);
        }
        if (task.status === 'queued' && !this._depsSatisfied(state, task)) {
          throw fail('DEPENDENCIES_PENDING', `Task ${taskId} still has dependencies in progress`);
        }
      } else {
        task = Object.values(state.tasks)
          .filter((t) => t.parentId !== null && t.status === 'queued' && this._depsSatisfied(state, t) && (!options.executor || t.executor === String(options.executor).toLowerCase()))
          .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)) || a.id.localeCompare(b.id))[0] || null;
        if (!task) return null;
      }
      const team = getTeam(state, task.teamId);
      if (team.status !== 'active') throw fail('TEAM_FINALIZED', `Team ${team.id} is not active`);
      const parent = getTask(state, task.parentId);
      if (['cancelled', 'expired'].includes(parent.status)) throw fail('PARENT_CLOSED', `Parent task ${parent.id} is closed`);
      const running = Object.values(state.tasks).filter((t) => t.teamId === team.id && t.parentId !== null && ACTIVE_STATUSES.includes(t.status)).length;
      if (running >= team.maxConcurrent) {
        throw fail('TEAM_CAPACITY', `Team concurrency limit reached (${team.maxConcurrent} running tasks)`);
      }
      task.status = 'running';
      task.workerId = wid;
      task.attempt += 1;
      task.startedAt = at;
      task.heartbeatAt = at;
      task.endedAt = null;
      task.updatedAt = at;
      task.history.push({ at, action: 'task.claimed', workerId: wid, attempt: task.attempt });
      team.updatedAt = at;
      this._event(state, 'task.started', task.parentId, { taskId: task.id, workerId: wid, attempt: task.attempt, key: task.key }, task.parentId);
      return viewTask(task);
    });
  }

  heartbeat(taskId, input = {}) {
    const workerId = input.workerId ? String(input.workerId) : null;
    return this.store.update((state) => {
      const task = getTask(state, taskId);
      if (task.status !== 'running') throw fail('TASK_NOT_RUNNING', `Task ${taskId} is ${task.status}`);
      if (workerId && task.workerId && workerId !== task.workerId) throw fail('WORKER_MISMATCH', 'workerId does not own this task');
      const at = nowIso(this.now());
      task.heartbeatAt = at;
      task.updatedAt = at;
      if (input.note !== undefined) task.progressNote = String(input.note || '').slice(0, 2000);
      if (input.progress !== undefined) task.progress = input.progress;
      task.history.push({ at, action: 'task.heartbeat', note: task.progressNote });
      return { ok: true, taskId: task.id, status: task.status, heartbeatAt: at };
    });
  }

  complete(taskId, input = {}) {
    const workerId = input.workerId ? String(input.workerId) : null;
    const summary = text(input.summary, 'summary', { max: 60000 });
    const guard = validateResultOutput(summary);
    if (!guard.ok) throw fail('INVALID_OUTPUT', `${guard.code}: ${guard.reason}`, { guard });
    const evidence = normalizeEvidence(input.evidence);
    const artifacts = normalizeArtifacts(input.artifacts);
    return this.store.update((state) => {
      const task = getTask(state, taskId);
      if (task.status !== 'running') throw fail('TASK_NOT_RUNNING', `Task ${taskId} is ${task.status}, cannot complete`);
      if (workerId && task.workerId && workerId !== task.workerId) throw fail('WORKER_MISMATCH', 'workerId does not own this task');
      const team = getTeam(state, task.teamId);
      const at = nowIso(this.now());
      const signals = parseResultSignals(summary);
      const dedupeArtifacts = [...artifacts];
      for (const a of signals.artifacts) {
        if (!dedupeArtifacts.some((x) => x.path === a.path && x.sha256 === a.sha256)) dedupeArtifacts.push(a);
      }
      const dedupeEvidence = [...evidence];
      for (const ref of signals.evidenceRefs) {
        if (!dedupeEvidence.some((x) => x.ref === ref)) dedupeEvidence.push({ ref });
      }
      const checkedArtifacts = dedupeArtifacts.map((artifact) => verifyArtifact(artifact, task.cwd));
      const verifiedArtifacts = checkedArtifacts.filter((artifact) => artifact.verifiedByOrchestrator === true);
      const childEvidence = dedupeEvidence.map((item) => ({ ...item, submittedBy: 'child', verifiedByOrchestrator: false }));
      const platformReceipts = signals.platform.map((receipt) => ({
        receipt,
        submittedBy: 'child',
        verification: validatePlatformReceipt(receipt),
        verifiedByOrchestrator: false,
      }));
      const verified = verifiedArtifacts.length > 0;
      const result = {
        summary,
        kind: signals.negatives.length > 0 && dedupeEvidence.length === 0 ? 'negative' : 'result',
        artifacts: checkedArtifacts,
        verifiedArtifacts,
        evidence: childEvidence,
        signals: { ...signals, platformReceipts },
        outputGuard: guard,
        verified,
        verificationNote: verified
          ? 'Orchestrator recomputed SHA-256 for at least one existing artifact and matched the child claim'
          : 'Child claims were recorded but not independently verified; attach an existing artifact with a matching SHA-256',
        submittedBy: workerId || task.workerId,
        submittedAt: at,
      };
      if (input.sessionId) task.sessionId = String(input.sessionId).slice(0, 400);
      task.result = result;
      task.review = null;
      task.status = 'awaiting_review';
      task.endedAt = at;
      task.updatedAt = at;
      task.history.push({ at, action: 'task.completed', verified: result.verified, artifacts: dedupeArtifacts.length, evidence: dedupeEvidence.length });
      team.updatedAt = at;
      if (task.parentId) {
        this._event(state, 'task.result', task.parentId, { taskId: task.id, key: task.key, envelope: resultEnvelope(task, result) }, task.id);
      }
      return viewTask(task);
    });
  }

  fail(taskId, input = {}) {
    const error = redactSecrets(text(input.error, 'error', { max: 8000 }));
    const workerId = input.workerId ? String(input.workerId) : null;
    return this.store.update((state) => {
      const task = getTask(state, taskId);
      if (task.status !== 'running') throw fail('TASK_NOT_RUNNING', `Task ${taskId} is ${task.status}, cannot fail`);
      if (workerId && task.workerId && workerId !== task.workerId) throw fail('WORKER_MISMATCH', 'workerId does not own this task');
      const at = nowIso(this.now());
      task.status = 'failed';
      task.error = error;
      if (input.sessionId) task.sessionId = String(input.sessionId).slice(0, 400);
      task.recoverable = input.recoverable === true;
      task.endedAt = at;
      task.updatedAt = at;
      task.history.push({ at, action: 'task.failed', error, recoverable: task.recoverable });
      if (task.parentId) {
        this._event(state, 'task.failed', task.parentId, { taskId: task.id, key: task.key, error, recoverable: task.recoverable }, task.id);
      }
      return viewTask(task);
    });
  }

  send(fromId, toId, message, input = {}) {
    const msg = redactSecrets(text(message, 'message', { max: 16000 }));
    return this.store.update((state) => {
      const from = getTask(state, fromId);
      const to = getTask(state, toId);
      if (from.teamId !== to.teamId) throw fail('CROSS_TEAM', 'Tasks belong to different teams');
      if (!(isAncestor(state, fromId, toId) || isAncestor(state, toId, fromId))) {
        throw fail('NOT_RELATED', 'Messages are only allowed between a coordinator/task and its ancestors or descendants');
      }
      const at = nowIso(this.now());
      const kind = String(input.kind || 'message').slice(0, 40);
      const event = this._event(state, 'message', toId, { fromId, message: msg, kind }, fromId);
      from.updatedAt = at;
      return { ...event, fromId, toId, message: msg, kind };
    });
  }

  inbox(ownerId, input = {}) {
    const since = Number.isFinite(Number(input.since)) ? Math.max(0, Math.trunc(Number(input.since))) : 0;
    const unreadOnly = input.unreadOnly === true;
    return this.store.update((state) => {
      const owner = getTask(state, ownerId);
      const at = nowIso(this.now());
      const events = state.events.filter((e) => e.to === ownerId && e.seq > since && (!unreadOnly || !e.readBy?.[ownerId]));
      if (input.markRead !== false) {
        for (const e of events) {
          e.readBy ||= {};
          e.readBy[ownerId] = at;
        }
      }
      const cursor = events.length ? events[events.length - 1].seq : since;
      return { ownerId, cursor, unreadOnly, markRead: input.markRead !== false, events: clone(events) };
    });
  }

  review(taskId, input = {}) {
    const reviewerId = text(input.reviewerId, 'reviewerId', { max: 200 });
    const disposition = oneOf(String(input.disposition || '').toLowerCase(), ['accept', 'rework'], 'disposition');
    const note = String(input.note || '').slice(0, 8000);
    const evidence = normalizeEvidence(input.evidence);
    return this.store.update((state) => {
      const task = getTask(state, taskId);
      if (task.parentId === null) throw fail('ROOT_NOT_REVIEWABLE', 'Root task is finalized via team_finalize');
      if (!isAncestor(state, reviewerId, task.id)) {
        throw fail('FORBIDDEN_REVIEWER', 'Only the parent or an ancestor coordinator can review this task');
      }
      if (task.status !== 'awaiting_review') throw fail('TASK_NOT_REVIEWABLE', `Task ${taskId} is ${task.status}`);
      const at = nowIso(this.now());
      const team = getTeam(state, task.teamId);
      if (disposition === 'accept') {
        const verified = task.result?.verified === true;
        let outcome = 'accepted';
        if (verified) outcome = task.result?.kind === 'negative' ? 'verified_negative' : 'verified_success';
        task.status = outcome;
        task.review = { disposition, reviewerId, note, evidence, at, verified, outcome };
        task.history.push({ at, action: 'task.accepted', reviewerId, outcome, verified });
      } else {
        task.status = 'needs_rework';
        task.review = { disposition, reviewerId, note, evidence, at, verified: false };
        task.endedAt = null;
        task.reviewCount += 1;
        task.history.push({ at, action: 'task.rework', reviewerId, note });
        this._event(state, 'review.rework', task.id, { taskId: task.id, note, evidence, reviewCount: task.reviewCount }, reviewerId);
      }
      task.updatedAt = at;
      team.updatedAt = at;
      return viewTask(task);
    });
  }

  cancel(taskId, input = {}) {
    const by = String(input.cancelledBy || input.reviewerId || '').trim();
    const reason = String(input.reason || 'cancelled').slice(0, 2000);
    return this.store.update((state) => {
      const task = getTask(state, taskId);
      if (task.parentId === null) throw fail('ROOT_NOT_CANCELLABLE', 'Root task is managed by team_finalize');
      if (TERMINAL_STATUSES.includes(task.status)) throw fail('TASK_ALREADY_TERMINAL', `Task ${taskId} is already ${task.status}`);
      if (by && !(by === task.parentId || isAncestor(state, by, task.id))) {
        throw fail('FORBIDDEN_CANCEL', 'Only the parent or an ancestor coordinator can cancel this task');
      }
      const at = nowIso(this.now());
      const team = getTeam(state, task.teamId);
      task.status = 'cancelled';
      task.cancelledAt = at;
      task.endedAt = at;
      task.updatedAt = at;
      task.cancelReason = reason;
      task.history.push({ at, action: 'task.cancelled', by: by || null, reason });
      team.updatedAt = at;
      if (task.parentId) this._event(state, 'task.cancelled', task.parentId, { taskId: task.id, key: task.key, reason }, by || null);
      return viewTask(task);
    });
  }

  finalize(teamIdOrRoot, input = {}) {
    const summary = text(input.summary, 'summary', { max: 32000 });
    const evidence = normalizeEvidence(input.evidence);
    const force = input.force === true;
    return this.store.update((state) => {
      const team = getTeam(state, teamIdOrRoot);
      if (team.status === 'finalized' && !force) throw fail('ALREADY_FINALIZED', `Team ${team.id} is already finalized`);
      const tasks = Object.values(state.tasks).filter((t) => t.teamId === team.id && t.id !== team.rootId);
      const unresolved = tasks.filter((t) => OPEN_STATUSES.includes(t.status) || t.status === 'failed');
      if (unresolved.length && !force) {
        throw fail('UNRESOLVED_TASKS', `Cannot finalize: unresolved child tasks remain (${unresolved.map((t) => t.id).join(', ')})`, { unresolved: unresolved.map((t) => t.id) });
      }
      const at = nowIso(this.now());
      const root = getTask(state, team.rootId);
      const verified = tasks.some((task) => task.status === 'verified_success' || task.status === 'verified_negative');
      root.result = {
        summary, evidence: evidence.map((item) => ({ ...item, submittedBy: 'coordinator', verifiedByOrchestrator: false })), verified, finalized: true,
        unresolvedForced: unresolved.map((t) => t.id), submittedAt: at,
      };
      root.status = verified ? 'verified_success' : 'accepted';
      root.endedAt = at;
      root.updatedAt = at;
      root.history.push({ at, action: 'team.finalized', force, unresolvedForced: unresolved.length });
      team.status = 'finalized';
      team.summary = summary;
      team.evidence = root.result.evidence;
      team.finalizedAt = at;
      team.updatedAt = at;
      this._event(state, 'team.finalized', team.rootId, { teamId: team.id, summary, evidence, force }, team.rootId);
      return { team: clone(team), root: viewTask(root), unresolvedForced: unresolved.map((t) => t.id) };
    });
  }
}

export { OrchestrationStore };

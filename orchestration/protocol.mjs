/**
 * Portable multi-agent orchestration protocol.
 *
 * Distilled from the DSH research setup:
 *   - main/root coordinator
 *   - fresh (spawn) vs inherited-context (fork) workers
 *   - durable task contract per child
 *   - one-way result envelopes back to the parent inbox
 *   - independent evidence verification before acceptance
 *   - explicit rework, cancellation and finalization gates
 */
import crypto from 'node:crypto';

export const PROTOCOL_VERSION = 1;

export const TASK_STATUSES = Object.freeze([
  'queued', 'running', 'awaiting_review', 'needs_rework',
  'verified_success', 'verified_negative', 'accepted',
  'failed', 'cancelled', 'expired',
]);

export const ACTIVE_STATUSES = Object.freeze(['running']);
export const OPEN_STATUSES = Object.freeze(['queued', 'running', 'awaiting_review', 'needs_rework']);
export const COMPLETED_STATUSES = Object.freeze(['verified_success', 'verified_negative', 'accepted']);
export const TERMINAL_STATUSES = Object.freeze([
  'verified_success', 'verified_negative', 'accepted', 'failed', 'cancelled', 'expired',
]);

export const CONTEXT_MODES = Object.freeze(['fresh', 'fork', 'root']);
export const PRESETS = Object.freeze(['ctf', 'pentest', 'both', 'general']);
export const EXECUTORS = Object.freeze([
  'host', 'dsh', 'claude', 'codex', 'opencode', 'hermes', 'zcode',
  'keeygeen', 'pentestgpt', 'pentestagent', 'manual',
]);

export function newId(prefix = 'task') {
  return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
}

export function nowIso(now = Date.now()) {
  return new Date(now).toISOString();
}

export function text(value, name, { required = true, max = 32000 } = {}) {
  const s = typeof value === 'string' ? value.trim() : '';
  if (required && !s) throw new Error(`${name} must be a non-empty string`);
  if (s.length > max) throw new Error(`${name} exceeds ${max} characters`);
  return s;
}

export function oneOf(value, allowed, name) {
  if (!allowed.includes(value)) {
    throw new Error(`${name} must be one of: ${allowed.join(', ')}`);
  }
  return value;
}

export function redactSecrets(value) {
  return String(value || '')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[REDACTED]')
    .replace(/\b(sk|ghp|gho|ghs|github_pat)-[A-Za-z0-9_-]{12,}\b/g, '[REDACTED]')
    .replace(/((?:api[_-]?key|token|password|secret)\s*[=:]\s*)[^\s,;]+/gi, '$1[REDACTED]');
}

/** The prompt suffix sent with every child task. Keeps the handoff contract explicit. */
export const EXECUTION_CONTRACT = [
  '',
  '## Orchestration execution contract',
  '1. Work only on the assigned task and the stated acceptance criteria.',
  '2. Keep observable evidence: exact commands, raw output snippets, request/response pairs, hashes, timestamps.',
  '3. Do not claim a command ran unless you ran it; do not claim a result you did not observe.',
  '4. If blocked, classify the cause (missing tool, format mismatch, no result, timeout, dependency, budget) and return 2-3 alternatives.',
  '5. Return a concrete final report. Required final lines when applicable:',
  '   - artifact:<absolute-or-workspace-path> sha256:<64-hex>',
  '   - evidence:<short reproducible evidence reference>',
  '   - platform:<raw platform receipt JSON>',
  '   - negative:<reproducible ruled-out branch>',
  '6. Separate execution state (finished command) from knowledge state (verified finding) and conclusion state (verified/negative).',
].join('\n');

export function withExecutionContract(prompt) {
  const p = String(prompt || '').trim();
  if (p.includes('## Orchestration execution contract')) return p;
  return p + '\n' + EXECUTION_CONTRACT;
}

/** Extract machine-readable result signals from a natural-language child report. */
export function parseResultSignals(summary) {
  const s = String(summary || '');
  const artifacts = [];
  const negatives = [];
  const platform = [];
  const evidenceRefs = [];
  const lines = s.split(/\r?\n/);
  for (const line of lines) {
    const artifact = line.match(/^\s*artifact:\s*(.+?)\s+sha256:\s*([a-fA-F0-9]{64})\s*$/);
    if (artifact) artifacts.push({ path: artifact[1].trim(), sha256: artifact[2].toLowerCase() });
    const neg = line.match(/^\s*negative:\s*(.+)\s*$/);
    if (neg) negatives.push(neg[1].trim());
    const ev = line.match(/^\s*evidence:\s*(.+)\s*$/);
    if (ev) evidenceRefs.push(ev[1].trim());
    const pl = line.match(/^\s*platform:\s*(\{.*\})\s*$/);
    if (pl) {
      try { platform.push(JSON.parse(pl[1])); }
      catch { platform.push({ raw: pl[1], parseError: true }); }
    }
  }
  return { artifacts, negatives, platform, evidenceRefs };
}

/** Conservative output guard mirrored from the DSH runtime. */
export function validateResultOutput(summary) {
  const s = String(summary || '').trim();
  if (!s) return { ok: false, code: 'EMPTY_OUTPUT', reason: 'summary is empty' };
  if (s.length < 16) return { ok: false, code: 'TOO_SHORT', reason: 'summary is shorter than 16 characters' };
  if (/<\/?dsml|<\|tool_calls?\|>|```json\s*\{[\s\S]*"name"\s*:\s*"[^"]+"\s*,\s*"arguments"/.test(s)) {
    return { ok: false, code: 'INVALID_TOOL_OUTPUT', reason: 'raw tool-call markup returned instead of a final report' };
  }
  const trimmed = s.replace(/```[\s\S]*?```/g, '').trim();
  if (/^\s*\{\s*"(name|tool|function_call|arguments)"\s*:/.test(trimmed)) {
    return { ok: false, code: 'INVALID_TOOL_OUTPUT', reason: 'unexecuted tool-call JSON returned as final answer' };
  }
  return { ok: true, code: 'OK', reason: '' };
}

export function normalizeEvidence(evidence) {
  const list = Array.isArray(evidence) ? evidence : (evidence ? [evidence] : []);
  return list.map((item, index) => {
    if (typeof item === 'string') return { ref: text(item, `evidence[${index}]`, { max: 4000 }) };
    if (!item || typeof item !== 'object') throw new Error(`evidence[${index}] must be a string or object`);
    return JSON.parse(JSON.stringify(item));
  });
}

export function normalizeArtifacts(artifacts) {
  const list = Array.isArray(artifacts) ? artifacts : (artifacts ? [artifacts] : []);
  return list.map((item, index) => {
    if (typeof item === 'string') {
      return { path: text(item, `artifacts[${index}]`, { max: 2000 }), sha256: null };
    }
    if (!item || typeof item !== 'object') throw new Error(`artifacts[${index}] must be a string or object`);
    const path = text(item.path, `artifacts[${index}].path`, { max: 2000 });
    const sha256 = item.sha256 ? String(item.sha256).toLowerCase() : null;
    if (sha256 && !/^[a-f0-9]{64}$/.test(sha256)) {
      throw new Error(`artifacts[${index}].sha256 must be a 64-character hex digest`);
    }
    return { ...item, path, sha256 };
  });
}

export function normalizeAcceptance(acceptance) {
  if (!Array.isArray(acceptance) || acceptance.length === 0) {
    throw new Error('acceptance must be a non-empty array of verifiable criteria');
  }
  return acceptance.map((item, i) => text(item, `acceptance[${i}]`, { max: 2000 }));
}

export function normalizeExecutor(executor) {
  return oneOf(String(executor || 'host').toLowerCase(), EXECUTORS, 'executor');
}

export function normalizeContext(context) {
  return oneOf(String(context || 'fresh').toLowerCase(), CONTEXT_MODES, 'context');
}

export function normalizePreset(preset) {
  return oneOf(String(preset || 'general').toLowerCase(), PRESETS, 'preset');
}

export function resultEnvelope(task, result) {
  return {
    type: 'task.result',
    taskId: task.id,
    parentId: task.parentId,
    teamId: task.teamId,
    key: task.key,
    executor: task.executor,
    status: task.status,
    summary: result.summary,
    artifacts: result.artifacts,
    evidence: result.evidence,
    signals: result.signals,
    verified: result.verified,
    completedAt: task.endedAt,
  };
}

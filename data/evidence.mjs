/**
 * Evidence ledger — the claimed → observed verification chain (JSON on disk).
 *
 * Extracted from lib/redteam/evidence-ledger.mjs in dsh-purge (507 lines, SQLite).
 * Core mechanics retained: content-addressed ev_id (SHA-256 over canonical semantics)
 * + four confidence tiers + open question registration.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const nowIso = () => new Date().toISOString();

/** Four confidence tiers: claimed must be verified before it can be upgraded */
export const EVIDENCE_CONFIDENCE = ['claimed', 'observed', 'derived', 'inferred'];
export const EVIDENCE_AUTHORITY = [
  'tool-output', 'database-record', 'screenshot', 'request-replay',
  'subagent-report', 'operator-input', 'manual',
];
/** These two tiers may not be reported as "obtained" */
export const NEEDS_VERIFICATION = ['claimed', 'inferred'];

/** Canonical JSON: keys sorted by code point, so equal semantics always hash equal */
function canonicalize(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalize).join(',') + ']';
  const keys = Object.keys(value).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalize(value[k])).join(',') + '}';
}

/** Content-addressed id: same content hashes the same, one character change alters the hash */
export function evidenceId(semantic) {
  return 'ev_' + createHash('sha256').update(canonicalize(semantic), 'utf8').digest('hex');
}

export class EvidenceLedger {
  constructor(root) {
    this.root = path.resolve(root || path.join(process.cwd(), '.keeygeen'));
    this.file = path.join(this.root, 'evidence.json');
    this._d = null;
  }

  _load() {
    if (this._d) return this._d;
    try {
      this._d = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (!Array.isArray(this._d.entries)) this._d.entries = [];
      if (!Array.isArray(this._d.unknowns)) this._d.unknowns = [];
    } catch {
      this._d = { schema: 1, entries: [], unknowns: [] };
    }
    return this._d;
  }

  _save() {
    const d = this._load();
    d.updated_at = nowIso();
    fs.mkdirSync(this.root, { recursive: true });
    const tmp = this.file + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(d, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, this.file);
  }

  /**
   * Record one piece of evidence. Identical content is recognized (duplicate=true).
   */
  record(input = {}) {
    const d = this._load();
    const operation = String(input.operation || '').trim();
    if (!operation) throw new Error('evidence.operation is required');
    const confidence = EVIDENCE_CONFIDENCE.includes(input.confidence) ? input.confidence : 'observed';
    const params = input.parameters || {};
    const result = input.result ?? '';

    const evId = evidenceId({ operation, parameters: params, result });

    const exist = d.entries.find((e) => e.ev_id === evId);
    if (exist) return { ev_id: evId, duplicate: true, confidence: exist.confidence };

    const entry = {
      ev_id: evId,
      confidence,
      authority: EVIDENCE_AUTHORITY.includes(input.authority) ? input.authority : 'manual',
      operation,
      parameters: params,
      result,
      limitations: input.limitations || [],
      supporting_ev_ids: input.supporting_ev_ids || [],
      source_agent: input.source_agent || '',
      recorded_by: input.recorded_by || '',
      recorded_at: nowIso(),
      engagement: input.engagement || '',
      verified: confidence === 'observed' || confidence === 'derived',
      upgraded_from: input.upgraded_from || null,
    };
    d.entries.push(entry);
    this._save();
    return { ev_id: evId, duplicate: false, confidence, needs_verification: NEEDS_VERIFICATION.includes(confidence) };
  }

  get(evId) {
    return this._load().entries.find((e) => e.ev_id === evId) || null;
  }

  list(filter = {}) {
    let list = this._load().entries;
    if (filter.confidence) list = list.filter((e) => e.confidence === filter.confidence);
    if (filter.operation) list = list.filter((e) => e.operation.includes(filter.operation));
    if (filter.engagement) list = list.filter((e) => e.engagement === filter.engagement);
    const limit = Math.min(Number(filter.limit) || 50, 500);
    return { total: list.length, items: list.slice(-limit) };
  }

  /**
   * Verification: the subagent claims A — does the ledger actually record A (at hash level).
   */
  verify(input = {}) {
    const claimedId = input.claimed_ev_id || input.ev_id;
    const claimed = this.get(claimedId);
    if (!claimed) throw new Error(`Evidence not found: ${claimedId}`);
    const actualId = evidenceId({
      operation: input.operation ?? claimed.operation,
      parameters: input.parameters ?? claimed.parameters,
      result: input.result ?? claimed.result,
    });
    return {
      claimed_ev_id: claimedId,
      actual_ev_id: actualId,
      matched: claimedId === actualId,
      note: claimedId === actualId
        ? 'Report matches the ledger'
        : 'Mismatch: the subagent changed its story, exaggerated, or this entry is not in the ledger',
    };
  }

  /** Upgrade claimed/inferred to observed (the verification result is mandatory) */
  upgrade(input = {}) {
    const d = this._load();
    const id = input.claimed_ev_id || input.ev_id;
    const e = d.entries.find((x) => x.ev_id === id);
    if (!e) throw new Error(`Evidence not found: ${id}`);
    if (!input.verified_result) {
      throw new Error('upgrade requires verified_result (the output/data you verified yourself)');
    }
    if (e.confidence === 'observed') return { ev_id: id, already: true };
    e.confidence = 'observed';
    e.verified = true;
    e.verified_result = input.verified_result;
    e.verified_at = nowIso();
    const newId = evidenceId({ operation: e.operation, parameters: e.parameters, result: input.verified_result });
    // The upgraded observed entry links back to the original claimed one; the audit chain stays intact
    e.upgraded_from = id;
    this._save();
    return { ev_id: id, confidence: 'observed', verified_result: input.verified_result, derived_ev_id: newId };
  }

  /** Count of unverified entries (claimed + inferred) */
  unverifiedCount(engagement) {
    let list = this._load().entries;
    if (engagement) list = list.filter((e) => e.engagement === engagement);
    const n = list.filter((e) => NEEDS_VERIFICATION.includes(e.confidence)).length;
    return {
      count: n,
      must_report: n > 0,
      hint: n > 0 ? `${n} entries are still unverified; the report must call this out` : 'All verified',
    };
  }

  // ── Open questions (the red team semantics of ResidualUnknown) ──
  recordUnknown(input = {}) {
    const d = this._load();
    const question = String(input.question || '').trim();
    if (!question) throw new Error('unknown.question is required');
    const domain = input.domain || 'general';
    const exist = d.unknowns.find((u) => u.question === question && u.domain === domain && u.status !== 'resolved');
    if (exist) return { unk_id: exist.unk_id, duplicate: true };
    const u = {
      unk_id: 'unk_' + createHash('sha256').update(question + domain).digest('hex').slice(0, 12),
      question, domain,
      status: 'open',
      severity: input.severity || 'medium',
      supporting_ev_ids: input.supporting_ev_ids || [],
      recommended_probe: input.recommended_probe || '',
      created_at: nowIso(),
      engagement: input.engagement || '',
    };
    d.unknowns.push(u);
    this._save();
    return { unk_id: u.unk_id, duplicate: false };
  }

  resolveUnknown(input = {}) {
    const d = this._load();
    const u = d.unknowns.find((x) => x.unk_id === input.unk_id);
    if (!u) throw new Error(`Open question not found: ${input.unk_id}`);
    const status = ['resolved', 'contradicted', 'withdrawn', 'blocked'].includes(input.status)
      ? input.status : 'resolved';
    u.status = status;
    u.resolution = input.resolution || '';
    u.resolved_at = nowIso();
    this._save();
    return u;
  }

  listUnknown(filter = {}) {
    let list = this._load().unknowns;
    if (filter.status) list = list.filter((u) => u.status === filter.status);
    if (filter.openOnly) list = list.filter((u) => u.status === 'open' || u.status === 'investigating');
    return { total: list.length, items: list };
  }

  stats() {
    const d = this._load();
    const byConf = {};
    for (const e of d.entries) byConf[e.confidence] = (byConf[e.confidence] || 0) + 1;
    return {
      total: d.entries.length,
      by_confidence: byConf,
      unverified: d.entries.filter((e) => NEEDS_VERIFICATION.includes(e.confidence)).length,
      unknowns_open: d.unknowns.filter((u) => u.status === 'open' || u.status === 'investigating').length,
      unknowns_total: d.unknowns.length,
    };
  }
}

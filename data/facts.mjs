/**
 * Red team fact base — JSON file storage, zero dependencies, no SQLite, no scoring.
 *
 * Semantics extracted from lib/redteam/store-core.js in dsh-purge and rewritten as a
 * single JSON file.
 * Kept: engagement workspace, assets, vulnerabilities, foothold, evidence, attack chain, report.
 * Removed: SQLite/FTS5, the scoring system (score points/values/caps/dedup), panel UI, Cordis services.
 *
 * Storage layout:
 *   <root>/
 *     engagements/<id>/facts.json     ← all facts for one engagement
 *     engagements/<id>/files/          ← screenshots, attack files
 *     active.json                      ← active engagement pointer
 */
import fs from 'node:fs';
import path from 'node:path';
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { withFileLockSync } from './file-lock.mjs';

const nowIso = () => new Date().toISOString();
const MASKED_SECRET = '[REDACTED]';

function privateDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(dir, 0o700); } catch { /* platform may not support POSIX modes */ }
}

function atomicPrivateWrite(file, content) {
  privateDir(path.dirname(file));
  const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  fs.writeFileSync(tmp, content, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
  try { fs.chmodSync(tmp, 0o600); } catch { /* platform may not support POSIX modes */ }
  fs.renameSync(tmp, file);
  try { fs.chmodSync(file, 0o600); } catch { /* platform may not support POSIX modes */ }
}

function publicSecret(value) { return value ? MASKED_SECRET : ''; }
function publicCredential(item) { return { ...item, secret: publicSecret(item.secret) }; }
function publicWebshell(item) { return { ...item, pass_key: publicSecret(item.pass_key) }; }
function publicSession(item) { return { ...item, note: redactSensitiveText(item.note) }; }
function publicEvidence(item) { return { ...item, raw: redactSensitiveText(item.raw) }; }
function redactSensitiveText(value) {
  return String(value || '')
    .replace(/^(\s*(?:authorization|proxy-authorization|cookie|set-cookie|x-api-key)\s*:\s*).+$/gim, `$1${MASKED_SECRET}`)
    .replace(/\b(password|passwd|secret|token|api[_-]?key|pass[_-]?key)\s*([:=])\s*([^\s,;&]+)/gi, `$1$2${MASKED_SECRET}`);
}

function encryptSecret(key, value) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(String(value), 'utf8'), cipher.final()]);
  return `v1:${iv.toString('base64')}:${cipher.getAuthTag().toString('base64')}:${ciphertext.toString('base64')}`;
}

function decryptSecret(key, encoded) {
  const [version, iv, tag, ciphertext] = String(encoded || '').split(':');
  if (version !== 'v1' || !iv || !tag || ciphertext === undefined) throw new Error('Unsupported encrypted fact secret format');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, 'base64')), decipher.final()]).toString('utf8');
}

/** The five attack chain stages (pure process division, no score values) */
export const STAGES = [
  { code: 'recon', name: 'Reconnaissance', ordinal: 1, hint: 'Asset mapping, fingerprints, attack surface map' },
  { code: 'internet', name: 'Internet-facing', ordinal: 2, hint: 'Obtain accounts/privileges/data on the external side' },
  { code: 'boundary', name: 'Initial access', ordinal: 3, hint: 'Build a tunnel and extend capability into the internal network' },
  { code: 'internal', name: 'Internal network', ordinal: 4, hint: 'Internal mapping, lateral movement, privilege escalation' },
  { code: 'target', name: 'Objective', ordinal: 5, hint: 'Obtain the specified objective' },
];

/** Engagement name → directory-safe id */
export function slugify(name) {
  const s = String(name || '').trim();
  if (!s) return 'unnamed';
  return s.replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80) || 'unnamed';
}

/** Internal/external determination */
export function scopeOfIp(ip) {
  const s = String(ip || '').trim();
  const m = s.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return 'external';
  const [a, b] = [Number(m[1]), Number(m[2])];
  if (a === 10 || a === 127) return 'internal';
  if (a === 192 && b === 168) return 'internal';
  if (a === 172 && b >= 16 && b <= 31) return 'internal';
  if (a === 100 && b >= 64 && b <= 127) return 'internal';
  if (a === 169 && b === 254) return 'internal';
  return 'external';
}

function emptyFacts(name, scope) {
  return {
    schema: 3,
    engagement: { id: slugify(name), name, scope: scope || [], created_at: nowIso(), updated_at: nowIso() },
    segments: [],
    assets: [],
    edges: [],
    vulns: [],
    credentials: [],
    sessions: [],
    webshells: [],
    tunnels: [],
    http_evidence: [],
    shots: [],
    attack_files: [],
    chain: [],
    notes: '',
  };
}

export class FactStore {
  constructor(root) {
    this.root = path.resolve(root || path.join(process.cwd(), '.purge'));
    this.dir = path.join(this.root, 'engagements');
    this.lockFile = path.join(this.root, 'facts.lock');
    this.keyFile = path.join(this.root, 'facts.key');
    this._lockDepth = 0;
    privateDir(this.root);
    privateDir(this.dir);
    const writes = [
      'openEngagement', 'setActive', 'addAsset', 'addEdge', 'assessAsset', 'testAsset',
      'addVuln', 'addVulnIdempotent', 'updateVuln', 'addCredential', 'addSession',
      'updateAccess', 'addWebshell', 'updateWebshell', 'addTunnel', 'updateTunnel',
      'addHttpEvidence', 'addShot', 'deleteShot', 'addAttackFile', 'addChainStep',
    ];
    for (const name of writes) {
      const operation = this[name].bind(this);
      this[name] = (...args) => {
        if (this._lockDepth) return operation(...args);
        return withFileLockSync(this.lockFile, () => {
          this._lockDepth++;
          try { return operation(...args); }
          finally { this._lockDepth--; }
        });
      };
    }
    this._migrateLegacyFacts();
  }

  _secretKey(create = true) {
    const supplied = process.env.PURGE_FACTS_KEY;
    if (supplied) return createHash('sha256').update(supplied, 'utf8').digest();
    try {
      const key = fs.readFileSync(this.keyFile);
      if (key.length !== 32) throw new Error(`Invalid facts encryption key: ${this.keyFile}`);
      try { fs.chmodSync(this.keyFile, 0o600); } catch { /* platform may not support POSIX modes */ }
      return key;
    } catch (error) {
      if (error.code !== 'ENOENT' || !create) throw error;
    }
    privateDir(this.root);
    const key = randomBytes(32);
    try {
      fs.writeFileSync(this.keyFile, key, { mode: 0o600, flag: 'wx' });
      try { fs.chmodSync(this.keyFile, 0o600); } catch { /* platform may not support POSIX modes */ }
      return key;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      return this._secretKey(false);
    }
  }

  _decodeFacts(facts) {
    const hasEncrypted = (facts.credentials || []).some((item) => item.secret_enc)
      || (facts.webshells || []).some((item) => item.pass_key_enc)
      || (facts.sessions || []).some((item) => item.note_enc)
      || (facts.http_evidence || []).some((item) => item.raw_enc);
    const key = hasEncrypted ? this._secretKey(false) : null;
    for (const item of facts.credentials || []) {
      if (item.secret_enc) item.secret = decryptSecret(key, item.secret_enc);
    }
    for (const item of facts.webshells || []) {
      if (item.pass_key_enc) item.pass_key = decryptSecret(key, item.pass_key_enc);
    }
    for (const item of facts.sessions || []) {
      if (item.note_enc) item.note = decryptSecret(key, item.note_enc);
    }
    for (const item of facts.http_evidence || []) {
      if (item.raw_enc) item.raw = decryptSecret(key, item.raw_enc);
    }
    return facts;
  }

  _encodeFacts(facts) {
    const copy = JSON.parse(JSON.stringify(facts));
    const hasPlaintext = (copy.credentials || []).some((item) => typeof item.secret === 'string' && item.secret)
      || (copy.webshells || []).some((item) => typeof item.pass_key === 'string' && item.pass_key)
      || (copy.sessions || []).some((item) => typeof item.note === 'string' && item.note)
      || (copy.http_evidence || []).some((item) => typeof item.raw === 'string' && item.raw);
    const key = hasPlaintext ? this._secretKey(true) : null;
    for (const item of copy.credentials || []) {
      if (typeof item.secret === 'string') {
        if (item.secret) item.secret_enc = encryptSecret(key, item.secret);
        else delete item.secret_enc;
        delete item.secret;
      }
    }
    for (const item of copy.webshells || []) {
      if (typeof item.pass_key === 'string') {
        if (item.pass_key) item.pass_key_enc = encryptSecret(key, item.pass_key);
        else delete item.pass_key_enc;
        delete item.pass_key;
      }
    }
    for (const item of copy.sessions || []) {
      if (typeof item.note === 'string') {
        if (item.note) item.note_enc = encryptSecret(key, item.note);
        else delete item.note_enc;
        delete item.note;
      }
    }
    for (const item of copy.http_evidence || []) {
      if (typeof item.raw === 'string') {
        if (item.raw) item.raw_enc = encryptSecret(key, item.raw);
        else delete item.raw_enc;
        delete item.raw;
      }
    }
    return copy;
  }

  _migrateLegacyFacts() {
    withFileLockSync(this.lockFile, () => {
      for (const entry of fs.readdirSync(this.dir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const file = this.factsPath(entry.name);
        if (!fs.existsSync(file)) continue;
        let facts;
        try { facts = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { continue; }
        const hasPlaintext = (facts.credentials || []).some((item) => typeof item.secret === 'string' && item.secret)
          || (facts.webshells || []).some((item) => typeof item.pass_key === 'string' && item.pass_key)
          || (facts.sessions || []).some((item) => typeof item.note === 'string' && item.note)
          || (facts.http_evidence || []).some((item) => typeof item.raw === 'string' && item.raw);
        if (hasPlaintext) atomicPrivateWrite(file, JSON.stringify(this._encodeFacts(facts), null, 2) + '\n');
        else { try { fs.chmodSync(file, 0o600); } catch { /* platform may not support POSIX modes */ } }
        privateDir(path.dirname(file));
      }
      if (fs.existsSync(this.activePath())) {
        try { fs.chmodSync(this.activePath(), 0o600); } catch { /* platform may not support POSIX modes */ }
      }
    });
  }

  // ── Engagement ──
  engDir(id) { return path.join(this.dir, id); }
  factsPath(id) { return path.join(this.engDir(id), 'facts.json'); }
  activePath() { return path.join(this.root, 'active.json'); }

  listEngagements() {
    const out = [];
    for (const e of fs.readdirSync(this.dir, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const fp = this.factsPath(e.name);
      if (!fs.existsSync(fp)) continue;
      try {
        const f = JSON.parse(fs.readFileSync(fp, 'utf8'));
        out.push({
          id: e.name,
          name: f.engagement?.name || e.name,
          scope: f.engagement?.scope || [],
          created_at: f.engagement?.created_at || null,
          counts: {
            assets: (f.assets || []).length,
            vulns: (f.vulns || []).length,
            credentials: (f.credentials || []).length,
            webshells: (f.webshells || []).length,
            tunnels: (f.tunnels || []).length,
            chain: (f.chain || []).length,
          },
        });
      } catch { /* skip corrupted files */ }
    }
    return out.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  }

  openEngagement(name, scope) {
    const id = slugify(name);
    privateDir(this.engDir(id));
    privateDir(path.join(this.engDir(id), 'files'));
    let facts;
    if (fs.existsSync(this.factsPath(id))) {
      facts = this._load(id);
      if (scope && scope.length) {
        const set = new Set([...(facts.engagement.scope || []), ...scope]);
        facts.engagement.scope = [...set];
      }
      facts.engagement.updated_at = nowIso();
    } else {
      facts = emptyFacts(name, scope);
    }
    this._save(id, facts);
    return { id, name: facts.engagement.name, scope: facts.engagement.scope };
  }

  getActive() {
    try { return JSON.parse(fs.readFileSync(this.activePath(), 'utf8')).id || null; } catch { return null; }
  }

  setActive(id) {
    atomicPrivateWrite(this.activePath(), JSON.stringify({ id, at: nowIso() }, null, 2) + '\n');
    return id;
  }

  resolve(id) {
    if (id) {
      const s = slugify(id);
      if (fs.existsSync(this.factsPath(s))) return s;
      const hit = this.listEngagements().find((e) => e.name === id || e.id === s || e.name.includes(id));
      if (hit) return hit.id;
      throw new Error(`Engagement not found: ${id}`);
    }
    const a = this.getActive();
    if (a && fs.existsSync(this.factsPath(a))) return a;
    const list = this.listEngagements();
    if (list.length === 1) return list[0].id;
    if (list.length === 0) throw new Error('No engagements yet: run the open command to create one first');
    throw new Error('No engagement specified and multiple exist. Pass --engagement, or run use first');
  }

  // ── Read/write ──
  _load(id) {
    return this._decodeFacts(JSON.parse(fs.readFileSync(this.factsPath(id), 'utf8')));
  }

  _save(id, facts) {
    facts.engagement.updated_at = nowIso();
    privateDir(this.engDir(id));
    atomicPrivateWrite(this.factsPath(id), JSON.stringify(this._encodeFacts(facts), null, 2) + '\n');
  }

  // ── Assets ──
  addAsset(id, input) {
    const f = this._load(id);
    const ip = String(input.ip || '').trim();
    if (!ip) throw new Error('asset.ip is required');
    if (!input.provenance) throw new Error('asset.provenance is required (passive|active)');

    let a = f.assets.find((x) => x.ip === ip);
    if (!a) {
      a = {
        id: `a_${randomUUID().slice(0, 8)}`,
        ip, scope: scopeOfIp(ip),
        state: input.state || 'unknown',
        primary_name: input.primary_name || '',
        names: [], ports: [],
        discovered_at: input.discovered_at || nowIso(),
        first_seen: input.first_seen || nowIso(),
        last_seen: nowIso(),
        test_status: 'untested',
        test_notes: [],
        priority: '', potential: '', assess_reason: '',
        blocked_count: 0,
      };
      f.assets.push(a);
    } else {
      a.last_seen = nowIso();
      if (input.state) a.state = input.state;
      if (input.primary_name) a.primary_name = input.primary_name;
    }

    for (const n of input.names || []) {
      const nm = typeof n === 'string' ? { name: n } : n;
      if (!nm?.name) continue;
      if (!a.names.some((x) => x.name === nm.name)) {
        a.names.push({ name: nm.name, kind: nm.kind || 'domain', provenance: nm.provenance || input.provenance });
      }
    }

    for (const p of input.ports || []) {
      const port = Number(p.port);
      if (!port) continue;
      const proto = p.proto || 'tcp';
      let ex = a.ports.find((x) => x.port === port && x.proto === proto);
      if (!ex) {
        ex = { port, proto, state: 'open', provenance: p.provenance || input.provenance, tool: p.tool || input.tool || '' };
        a.ports.push(ex);
      }
      for (const k of ['service', 'product', 'version', 'banner', 'url', 'title', 'tool']) {
        if (p[k]) ex[k] = p[k];
      }
      if (p.fingerprints?.length) {
        ex.fingerprints = ex.fingerprints || [];
        for (const fp of p.fingerprints) ex.fingerprints.push({ ...fp, tool: fp.tool || p.tool || input.tool });
      }
    }

    this._save(id, f);
    return a;
  }

  addEdge(id, input) {
    const f = this._load(id);
    if (!input.src || !input.dst) throw new Error('edge.src / edge.dst is required');
    const e = {
      id: `eg_${randomUUID().slice(0, 8)}`,
      src: input.src, src_kind: input.src_kind || 'asset',
      dst: input.dst, dst_kind: input.dst_kind || 'asset',
      relation: input.relation || 'related',
      note: input.note || '', created_at: nowIso(),
    };
    f.edges.push(e);
    this._save(id, f);
    return e;
  }

  listAssets(id, filter = {}) {
    const f = this._load(id);
    let items = f.assets;
    if (filter.ip) items = items.filter((a) => a.ip.includes(String(filter.ip)));
    if (filter.scope) items = items.filter((a) => a.scope === filter.scope);
    if (filter.untested) items = items.filter((a) => a.test_status === 'untested');
    if (filter.priority) items = items.filter((a) => a.priority === filter.priority);
    const limit = Math.min(Number(filter.limit) || 200, 2000);
    return {
      total: items.length,
      items: items.slice(0, limit).map((a) => ({
        id: a.id, ip: a.ip, scope: a.scope, state: a.state,
        name: a.primary_name, names: a.names.map((n) => n.name),
        ports: a.ports.map((p) => `${p.port}/${p.proto}${p.service ? ' ' + p.service : ''}`),
        test_status: a.test_status, priority: a.priority, potential: a.potential,
        discovered_at: a.discovered_at,
      })),
    };
  }

  queryAssets(id, q = {}) {
    const f = this._load(id);
    let list = f.assets;

    if (q.cidr) list = list.filter((a) => String(a.ip).startsWith(String(q.cidr)));
    if (q.scope) list = list.filter((a) => a.scope === q.scope);
    if (q.state) list = list.filter((a) => a.state === q.state);
    if (q.test_status) list = list.filter((a) => a.test_status === q.test_status);
    if (q.port) {
      const p = Number(q.port);
      list = list.filter((a) => a.ports.some((x) => x.port === p));
    }
    if (q.service) {
      const s = String(q.service).toLowerCase();
      list = list.filter((a) => a.ports.some((x) => String(x.service || '').toLowerCase().includes(s)));
    }
    if (q.fingerprint) {
      const s = String(q.fingerprint).toLowerCase();
      list = list.filter((a) => a.ports.some((x) => (x.fingerprints || []).some((fp) =>
        [fp.product, fp.version, fp.vendor, fp.category].join(' ').toLowerCase().includes(s))));
    }
    if (q.provenance) {
      list = list.filter((a) => a.ports.some((x) => x.provenance === q.provenance)
        || (a.names || []).some((n) => n.provenance === q.provenance));
    }
    if (q.q) {
      const w = String(q.q).toLowerCase();
      list = list.filter((a) => {
        const hay = [a.ip, a.primary_name, ...(a.names || []).map((n) => n.name),
          ...a.ports.map((p) => [p.service, p.product, p.version, p.banner, p.title, p.url].join(' '))]
          .join(' ').toLowerCase();
        return hay.includes(w);
      });
    }

    const sort = q.sort || 'ip';
    const ipInt = (ip) => {
      const m = String(ip).match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
      return m ? (+m[1] << 24) + (+m[2] << 16) + (+m[3] << 8) + +m[4] : 0;
    };
    if (sort === 'ip') list = [...list].sort((a, b) => ipInt(a.ip) - ipInt(b.ip));
    else if (sort === 'ports') list = [...list].sort((a, b) => b.ports.length - a.ports.length);
    else if (sort === 'priority') {
      const rank = { high: 0, medium: 1, low: 2, '': 3 };
      list = [...list].sort((a, b) => (rank[a.priority] ?? 3) - (rank[b.priority] ?? 3));
    } else if (sort === 'todo') {
      list = [...list].filter((a) => !a.priority).concat([...list].filter((a) => a.priority));
    } else if (sort === 'seen') {
      list = [...list].sort((a, b) => String(b.discovered_at).localeCompare(String(a.discovered_at)));
    }

    const limit = Math.min(Number(q.limit) || 100, 1000);
    return {
      total: list.length,
      items: list.slice(0, limit).map((a) => ({
        id: a.id, ip: a.ip, scope: a.scope, state: a.state,
        name: a.primary_name, names: (a.names || []).map((n) => n.name),
        ports: a.ports.map((p) => ({
          port: p.port, proto: p.proto, service: p.service, product: p.product,
          version: p.version, url: p.url, title: p.title,
        })),
        test_status: a.test_status, priority: a.priority, potential: a.potential,
        discovered_at: a.discovered_at, blocked_count: a.blocked_count || 0,
      })),
    };
  }

  getAsset(id, assetId) {
    const f = this._load(id);
    const a = f.assets.find((x) => x.id === assetId || x.ip === assetId);
    if (!a) throw new Error(`Asset not found: ${assetId}`);
    return a;
  }

  assessAsset(id, input) {
    const f = this._load(id);
    const a = f.assets.find((x) => x.id === input.id || x.ip === input.id);
    if (!a) throw new Error(`Asset not found: ${input.id}`);
    if (input.priority) a.priority = input.priority;
    if (input.potential) a.potential = input.potential;
    if (input.reason) a.assess_reason = input.reason;
    this._save(id, f);
    return a;
  }

  testAsset(id, input) {
    const f = this._load(id);
    const a = f.assets.find((x) => x.id === input.id || x.ip === input.id);
    if (!a) throw new Error(`Asset not found: ${input.id}`);
    if (input.status) a.test_status = input.status;
    if (input.note) a.test_notes.push({ at: nowIso(), note: String(input.note) });
    if (input.blocked) a.blocked_count = (a.blocked_count || 0) + 1;
    this._save(id, f);
    return a;
  }

  assetGraph(id, q = {}) {
    const f = this._load(id);
    let assets = f.assets;
    if (q.cidr) assets = assets.filter((a) => String(a.ip).startsWith(String(q.cidr)));
    const segMap = new Map();
    for (const a of assets) {
      const seg = String(a.ip).split('.').slice(0, 3).join('.') + '.0/24';
      if (!segMap.has(seg)) segMap.set(seg, []);
      segMap.get(seg).push(a);
    }
    const nodes = [], edges = [];
    for (const [seg, list] of segMap) {
      nodes.push({ id: seg, kind: 'segment', label: seg, count: list.length });
      for (const a of list) {
        const aid = 'asset:' + a.ip;
        nodes.push({ id: aid, kind: 'asset', label: a.primary_name || a.ip, ip: a.ip, scope: a.scope });
        edges.push({ from: seg, to: aid, relation: 'contains' });
        for (const p of a.ports) {
          const pid = `${aid}:${p.port}`;
          nodes.push({ id: pid, kind: 'port', label: `${p.port}/${p.proto}`, service: p.service });
          edges.push({ from: aid, to: pid, relation: 'exposes' });
        }
        for (const n of a.names || []) {
          const nid = 'name:' + n.name;
          if (!nodes.some((x) => x.id === nid)) nodes.push({ id: nid, kind: 'domain', label: n.name });
          edges.push({ from: nid, to: aid, relation: 'resolves' });
        }
      }
    }
    return { nodes, edges, truncated: nodes.length > 5000 };
  }

  assetTimeline(id, q = {}) {
    const f = this._load(id);
    const days = new Map();
    for (const a of f.assets) {
      const day = String(a.discovered_at || '').slice(0, 10) || '(unknown)';
      if (!days.has(day)) days.set(day, { day, assets: 0, internal: 0, external: 0 });
      const d = days.get(day);
      d.assets++;
      if (a.scope === 'internal') d.internal++; else d.external++;
    }
    const recent = [...f.assets]
      .sort((a, b) => String(b.discovered_at).localeCompare(String(a.discovered_at)))
      .slice(0, Math.min(Number(q.limit) || 50, 500))
      .map((a) => ({ ip: a.ip, scope: a.scope, name: a.primary_name, discovered_at: a.discovered_at }));
    return {
      days: [...days.values()].sort((a, b) => b.day.localeCompare(a.day)),
      recent,
      span: {
        first: f.assets.length ? f.assets.map((a) => a.discovered_at).sort()[0] : null,
        last: f.assets.length ? f.assets.map((a) => a.discovered_at).sort().slice(-1)[0] : null,
        total: f.assets.length,
      },
    };
  }

  webAssets(id) {
    const f = this._load(id);
    const items = [];
    for (const a of f.assets) {
      for (const p of a.ports) {
        if (p.url || /http|https|web/i.test(String(p.service || ''))
          || [80, 443, 8080, 8443, 8000, 3000, 9000].includes(p.port)) {
          items.push({
            ip: a.ip, port: p.port, proto: p.proto,
            url: p.url || `${/443|8443/.test(String(p.port)) ? 'https' : 'http'}://${a.ip}:${p.port}/`,
            title: p.title || '', service: p.service || '', product: p.product || '',
          });
        }
      }
    }
    return { total: items.length, items };
  }

  domainIndex(id) {
    const f = this._load(id);
    const map = new Map();
    for (const a of f.assets) {
      for (const n of a.names || []) {
        if (!map.has(n.name)) map.set(n.name, { domain: n.name, ips: [], assets: [] });
        const d = map.get(n.name);
        if (!d.ips.includes(a.ip)) d.ips.push(a.ip);
        if (!d.assets.includes(a.id)) d.assets.push(a.id);
      }
    }
    return { total: map.size, items: [...map.values()].sort((a, b) => b.ips.length - a.ips.length) };
  }

  assetStats(id) {
    const f = this._load(id);
    const seg = new Map();
    for (const a of f.assets) {
      const s = String(a.ip).split('.').slice(0, 3).join('.') + '.0/24';
      if (!seg.has(s)) seg.set(s, { cidr: s, assets: 0, alive: 0, ports: 0, internal: 0 });
      const x = seg.get(s);
      x.assets++;
      if (a.state === 'live') x.alive++;
      x.ports += a.ports.length;
      if (a.scope === 'internal') x.internal++;
    }
    const services = new Set();
    const fps = new Set();
    let passive = 0, active = 0;
    for (const a of f.assets) {
      for (const p of a.ports) {
        if (p.service) services.add(p.service);
        for (const fp of p.fingerprints || []) fps.add(fp.product || fp.category || '');
        if (p.provenance === 'passive') passive++; else if (p.provenance === 'active') active++;
      }
      for (const n of a.names || []) {
        if (n.provenance === 'passive') passive++; else if (n.provenance === 'active') active++;
      }
    }
    return {
      segments: seg.size,
      assets: f.assets.length,
      alive: f.assets.filter((a) => a.state === 'live').length,
      open_ports: f.assets.reduce((n, a) => n + a.ports.length, 0),
      services: services.size,
      fingerprints: fps.size,
      passive, active,
      by_segment: [...seg.values()].sort((a, b) => b.assets - a.assets),
    };
  }

  // ── Vulnerabilities ──
  addVuln(id, input) {
    const f = this._load(id);
    if (!input.title) throw new Error('vuln.title is required');
    if (!input.target) throw new Error('vuln.target is required');
    const v = {
      id: `v_${randomUUID().slice(0, 8)}`,
      title: input.title,
      severity: input.severity || 'medium',
      cve: input.cve || '',
      target: input.target,
      evidence: input.evidence || '',
      confidence: input.confidence ?? 0.7,
      status: input.status || 'candidate',
      gained: input.gained || '',
      agent: input.agent || '',
      created_at: nowIso(),
    };
    f.vulns.push(v);
    this._save(id, f);
    return v;
  }

  /** Idempotent by (cve, target) when a cve is given */
  addVulnIdempotent(id, input) {
    const f = this._load(id);
    if (input.cve) {
      const ex = f.vulns.find((v) => v.cve === input.cve && v.target === input.target);
      if (ex) {
        Object.assign(ex, {
          title: input.title || ex.title,
          severity: input.severity || ex.severity,
          evidence: input.evidence || ex.evidence,
          status: input.status || ex.status,
          gained: input.gained || ex.gained,
          updated_at: nowIso(),
        });
        this._save(id, f);
        return { ...ex, updated: true };
      }
    }
    return { ...this.addVuln(id, input), updated: false };
  }

  listVulns(id, filter = {}) {
    const f = this._load(id);
    let items = f.vulns;
    if (filter.status) items = items.filter((v) => v.status === filter.status);
    if (filter.target) items = items.filter((v) => v.target.includes(filter.target));
    return { total: items.length, items };
  }

  updateVuln(id, vulnId, patch) {
    const f = this._load(id);
    const v = f.vulns.find((x) => x.id === vulnId);
    if (!v) throw new Error(`Vulnerability not found: ${vulnId}`);
    Object.assign(v, patch, { updated_at: nowIso() });
    this._save(id, f);
    return v;
  }

  // ── Credentials / sessions / WebShells / tunnels ──
  addCredential(id, input) {
    const f = this._load(id);
    if (!input.host) throw new Error('credential.host is required');
    if (!input.source) throw new Error('credential.source is required (weak credentials/injection dump/config leak/credential reuse/default credentials)');
    const c = {
      id: `c_${randomUUID().slice(0, 8)}`,
      host: input.host, port: input.port || null,
      username: input.username || '', secret: input.secret || '',
      protocol: input.protocol || '', privilege: input.privilege || '',
      source: input.source, tool: input.tool || '',
      verified: !!input.verified, note: input.note || '',
      created_at: nowIso(),
    };
    f.credentials.push(c);
    this._save(id, f);
    return publicCredential(c);
  }

  listCredentials(id) {
    const f = this._load(id);
    return { total: f.credentials.length, items: f.credentials.map(publicCredential) };
  }

  addSession(id, input) {
    const f = this._load(id);
    const s = {
      id: `s_${randomUUID().slice(0, 8)}`,
      kind: input.kind || 'shell',
      target: input.target || '', method: input.method || '',
      entry: input.entry || '', listen: input.listen || '',
      entry_kind: input.entry_kind || '',
      reach: input.reach || [],
      privilege: input.privilege || '',
      verified: !!input.verified, note: input.note || '',
      created_at: nowIso(),
    };
    f.sessions.push(s);
    this._save(id, f);
    return publicSession(s);
  }

  listAccess(id) {
    const f = this._load(id);
    const items = f.sessions.filter((s) => s.kind !== 'tunnel' && s.kind !== 'webshell').map(publicSession);
    return { total: items.length, items };
  }

  updateAccess(id, sid, patch) {
    const f = this._load(id);
    const s = f.sessions.find((x) => x.id === sid);
    if (!s) throw new Error(`Session not found: ${sid}`);
    Object.assign(s, patch, { updated_at: nowIso() });
    this._save(id, f);
    return publicSession(s);
  }

  addWebshell(id, input) {
    const f = this._load(id);
    if (!input.url) throw new Error('webshell.url is required');
    if (!['behinder', 'godzilla'].includes(input.shell_type)) {
      throw new Error('webshell.shell_type must be behinder or godzilla (the user cannot connect to a one-liner webshell, so it is not an entry point)');
    }
    if (!input.pass_key) throw new Error('webshell.pass_key is required');
    const w = {
      id: `w_${randomUUID().slice(0, 8)}`,
      url: input.url, shell_type: input.shell_type, pass_key: input.pass_key,
      privilege: input.privilege || '', tested: !!input.tested, note: input.note || '',
      online: null, last_check: null,
      created_at: nowIso(),
    };
    f.webshells.push(w);
    this._save(id, f);
    return publicWebshell(w);
  }

  listWebshells(id) {
    const f = this._load(id);
    return { total: f.webshells.length, items: f.webshells.map(publicWebshell) };
  }

  updateWebshell(id, wid, patch) {
    const f = this._load(id);
    const w = f.webshells.find((x) => x.id === wid);
    if (!w) throw new Error(`WebShell not found: ${wid}`);
    Object.assign(w, patch, { updated_at: nowIso() });
    this._save(id, f);
    return publicWebshell(w);
  }

  addTunnel(id, input) {
    const f = this._load(id);
    if (!input.entry_kind) {
      throw new Error('tunnel.entry_kind is required: state the target-side end (a proxy opened only on your own VPS is self-only and is not an initial access)');
    }
    if (input.entry_kind === 'self-only') {
      throw new Error('entry_kind=self-only is not a tunnel: that is a proxy on your own server, not a channel across the target boundary');
    }
    const t = {
      id: `t_${randomUUID().slice(0, 8)}`,
      kind: input.kind || 'suo5', listen: input.listen || '', entry: input.entry || '',
      entry_kind: input.entry_kind, reach: input.reach || [],
      command: input.command || '', verified: !!input.verified,
      status: 'active', online: null, last_check: null,
      created_at: nowIso(),
    };
    f.tunnels.push(t);
    this._save(id, f);
    return t;
  }

  listTunnels(id) {
    const f = this._load(id);
    return {
      total: f.tunnels.length,
      items: f.tunnels.map((t) => ({ ...t, legit: t.entry_kind && t.entry_kind !== 'self-only' })),
    };
  }

  updateTunnel(id, tid, patch) {
    const f = this._load(id);
    const t = f.tunnels.find((x) => x.id === tid);
    if (!t) throw new Error(`Tunnel not found: ${tid}`);
    if (patch.entry_kind === 'self-only') {
      throw new Error('entry_kind=self-only is not a tunnel: that is a proxy on your own server');
    }
    Object.assign(t, patch, { updated_at: nowIso() });
    this._save(id, f);
    return t;
  }

  listSessions(id) {
    const f = this._load(id);
    return {
      webshells: f.webshells.map(publicWebshell), tunnels: f.tunnels,
      credentials: f.credentials.map(publicCredential), sessions: f.sessions.map(publicSession),
    };
  }

  sessionSummary(id) {
    const f = this._load(id);
    return {
      webshells: f.webshells.length,
      tunnels: f.tunnels.filter((t) => t.entry_kind && t.entry_kind !== 'self-only').length,
      credentials: f.credentials.length,
      access: f.sessions.filter((s) => s.kind !== 'tunnel' && s.kind !== 'webshell').length,
      items: {
        webshells: f.webshells.map(publicWebshell), tunnels: f.tunnels,
        credentials: f.credentials.map(publicCredential), access: f.sessions.map(publicSession),
      },
    };
  }

  // ── Evidence ──
  addHttpEvidence(id, input) {
    const f = this._load(id);
    if (!input.raw) throw new Error('http_evidence.raw is required (the complete raw request)');
    const raw = String(input.raw).replace(/\r?\n(?=[^\t ])/g, '\n');
    const e = {
      id: `e_${randomUUID().slice(0, 8)}`,
      target: input.target || '', method: input.method || '',
      raw, note: input.note || '', created_at: nowIso(),
    };
    f.http_evidence.push(e);
    this._save(id, f);
    return publicEvidence(e);
  }

  listHttpEvidence(id, filter = {}) {
    const f = this._load(id);
    let items = f.http_evidence;
    if (filter.target) items = items.filter((e) => String(e.target).includes(filter.target));
    return { total: items.length, items: items.map(publicEvidence) };
  }

  addShot(id, input) {
    const f = this._load(id);
    if (!input.path) throw new Error('shot.path is required (local image path)');
    if (!fs.existsSync(input.path)) throw new Error(`Image not found: ${input.path}`);
    if (!['screenshot', 'card'].includes(input.kind)) {
      throw new Error('shot.kind must be screenshot (on-site capture) or card (generated evidence card)');
    }
    const ext = path.extname(input.path) || '.png';
    const name = `shot_${randomUUID().slice(0, 8)}${ext}`;
    const destDir = path.join(this.engDir(id), 'files', 'shots');
    privateDir(destDir);
    const dest = path.join(destDir, name);
    fs.copyFileSync(input.path, dest);
    try { fs.chmodSync(dest, 0o600); } catch { /* platform may not support POSIX modes */ }
    const st = fs.statSync(dest);
    if (st.size === 0) { fs.unlinkSync(dest); throw new Error('Image is 0 bytes, refusing to store it'); }
    const s = {
      id: `sh_${randomUUID().slice(0, 8)}`,
      file: name, bytes: st.size, kind: input.kind,
      label: input.label || '', target: input.target || '', created_at: nowIso(),
    };
    f.shots = f.shots || [];
    f.shots.push(s);
    this._save(id, f);
    return s;
  }

  listShots(id, filter = {}) {
    const f = this._load(id);
    let items = f.shots || [];
    if (filter.target) items = items.filter((s) => s.target === filter.target);
    return { total: items.length, items };
  }

  deleteShot(id, shotId) {
    const f = this._load(id);
    const i = (f.shots || []).findIndex((s) => s.id === shotId || s.file === shotId);
    if (i < 0) throw new Error(`Screenshot not found: ${shotId}`);
    const [s] = f.shots.splice(i, 1);
    try { fs.unlinkSync(path.join(this.engDir(id), 'files', 'shots', s.file)); } catch { /* ignore */ }
    this._save(id, f);
    return s;
  }

  addAttackFile(id, input) {
    const f = this._load(id);
    if (!input.name) throw new Error('attack_file.name is required');
    if (!input.content) throw new Error('attack_file.content is required');
    const target = String(input.target || 'misc').replace(/[\\/:*?"<>|]/g, '_');
    const dir = path.join(this.engDir(id), 'files', 'attack-files', target);
    privateDir(dir);
    const fp = path.join(dir, String(input.name).replace(/[\\/:*?"<>|]/g, '_'));
    fs.writeFileSync(fp, input.content, { encoding: 'utf8', mode: 0o600 });
    try { fs.chmodSync(fp, 0o600); } catch { /* platform may not support POSIX modes */ }
    const a = {
      id: `af_${randomUUID().slice(0, 8)}`,
      target, name: path.basename(fp), path: path.relative(this.engDir(id), fp),
      bytes: Buffer.byteLength(input.content, 'utf8'),
      note: input.note || '', evidence: input.evidence || '', created_at: nowIso(),
    };
    f.attack_files = f.attack_files || [];
    f.attack_files.push(a);
    this._save(id, f);
    return a;
  }

  listAttackFiles(id) {
    const f = this._load(id);
    const byTarget = new Map();
    for (const a of f.attack_files || []) {
      if (!byTarget.has(a.target)) byTarget.set(a.target, []);
      byTarget.get(a.target).push(a);
    }
    return {
      total: (f.attack_files || []).length,
      by_target: [...byTarget].map(([t, items]) => ({ target: t, items })),
    };
  }

  readAttackFile(id, fileId) {
    const f = this._load(id);
    const a = (f.attack_files || []).find((x) => x.id === fileId || x.name === fileId);
    if (!a) throw new Error(`Attack file not found: ${fileId}`);
    return { ...a, content: fs.readFileSync(path.join(this.engDir(id), a.path), 'utf8') };
  }

  // ── Attack chain (process record only, no score values) ──
  addChainStep(id, input) {
    const f = this._load(id);
    if (!input.stage_code) throw new Error('chain.stage_code is required');
    if (!STAGES.some((s) => s.code === input.stage_code)) {
      throw new Error(`stage_code must be one of ${STAGES.map((s) => s.code).join(' / ')}`);
    }
    if (!input.tool) throw new Error('chain.tool is required (write the actual command text; report reproduction depends on it)');
    const step = {
      id: `k_${randomUUID().slice(0, 8)}`,
      seq: f.chain.length + 1,
      stage_code: input.stage_code,
      agent: input.agent || '',
      tool: input.tool,
      detail: input.detail || '',
      result: input.result || '',
      target: input.target || '',
      asset_id: input.asset_id || null,
      vuln_id: input.vuln_id || null,
      recorded_at: nowIso(),
    };
    f.chain.push(step);
    this._save(id, f);
    return step;
  }

  listChain(id) {
    const f = this._load(id);
    return { total: f.chain.length, items: f.chain };
  }

  attackChain(id) {
    const f = this._load(id);
    const stages = STAGES.map((s) => ({
      ...s,
      steps: f.chain.filter((x) => x.stage_code === s.code).length,
    }));
    return { stages, chain_steps: f.chain.length };
  }

  attackPath(id, q = {}) {
    const f = this._load(id);
    let assets = f.assets;
    if (q.cidr) assets = assets.filter((a) => String(a.ip).startsWith(String(q.cidr)));
    const ownedIps = new Set([
      ...f.webshells.map((w) => (w.url || '').match(/(\d+\.\d+\.\d+\.\d+)/)?.[1]).filter(Boolean),
      ...f.credentials.map((c) => c.host).filter(Boolean),
      ...f.sessions.map((s) => s.target).filter(Boolean),
    ]);
    const nodes = [], edges = [];
    for (const a of assets) {
      const owned = ownedIps.has(a.ip);
      nodes.push({ id: 'asset:' + a.ip, kind: 'asset', label: a.ip, scope: a.scope, owned });
      for (const p of a.ports) {
        const pid = `port:${a.ip}:${p.port}`;
        nodes.push({ id: pid, kind: 'port', label: `${p.port}/${p.proto}`, service: p.service, url: p.url });
        edges.push({ from: 'asset:' + a.ip, to: pid, relation: 'exposes' });
      }
      for (const v of f.vulns) {
        if (String(v.target || '').includes(a.ip)) {
          const vid = 'vuln:' + v.id;
          nodes.push({ id: vid, kind: 'vuln', label: v.title, severity: v.severity, status: v.status });
          edges.push({ from: 'asset:' + a.ip, to: vid, relation: 'vulnerable' });
        }
      }
    }
    return { nodes, edges, owned_count: nodes.filter((n) => n.owned).length };
  }

  // ── Report (pure technical report, no scoring) ──
  report(id) {
    const f = this._load(id);
    const e = f.engagement;
    const byStage = new Map();
    for (const s of STAGES) byStage.set(s.code, { ...s, steps: [] });
    for (const st of f.chain) {
      const x = byStage.get(st.stage_code);
      if (x) x.steps.push(st);
    }

    const L = [];
    L.push(`# ${e.name} — Penetration Test Report`);
    L.push('');
    L.push(`Engagement: ${e.name}`);
    L.push(`Scope: ${(e.scope || []).join(', ') || '(not declared)'}`);
    L.push(`Generated: ${nowIso()}`);
    L.push('');

    L.push('## Overview');
    L.push('');
    L.push(`| Item | Count |`);
    L.push(`| --- | --- |`);
    L.push(`| Assets | ${f.assets.length} (internal ${f.assets.filter((a) => a.scope === 'internal').length} / external ${f.assets.filter((a) => a.scope === 'external').length}) |`);
    L.push(`| Vulnerabilities | ${f.vulns.length} (confirmed ${f.vulns.filter((v) => v.status === 'confirmed' || v.status === 'exploited').length}) |`);
    L.push(`| Credentials | ${f.credentials.length} |`);
    L.push(`| WebShells | ${f.webshells.length} |`);
    L.push(`| Tunnels | ${f.tunnels.filter((t) => t.entry_kind && t.entry_kind !== 'self-only').length} |`);
    L.push(`| Attack steps | ${f.chain.length} |`);
    L.push('');

    // Finding list
    if (f.vulns.length) {
      L.push('## Finding list');
      L.push('');
      L.push('| Severity | Status | Title | Target | CVE |');
      L.push('| --- | --- | --- | --- | --- |');
      for (const v of f.vulns) {
        L.push(`| ${v.severity} | ${v.status} | ${String(v.title).replace(/\|/g, '\\|')} | ${v.target} | ${v.cve || '-'} |`);
      }
      L.push('');
    }

    // Finding details + raw requests
    const confirmed = f.vulns.filter((v) => v.status !== 'false-positive');
    if (confirmed.length) {
      L.push('## Finding details and reproduction');
      L.push('');
      for (const v of confirmed) {
        L.push(`### ${v.title}`);
        L.push('');
        L.push(`- Target: ${v.target}`);
        L.push(`- Severity: ${v.severity}  Status: ${v.status}`);
        if (v.cve) L.push(`- CVE: ${v.cve}`);
        if (v.gained) L.push(`- Obtainable: ${v.gained}`);
        if (v.evidence) L.push(`- Evidence: ${v.evidence}`);
        const evs = f.http_evidence.filter((x) => String(x.target).includes(String(v.target).split(':')[0]));
        if (evs.length) {
          L.push('');
          L.push('Raw request:');
          L.push('```http');
          L.push(evs[0].raw.split('\n').slice(0, 15).join('\n'));
          L.push('```');
        }
        L.push('');
      }
    }

    // Entry points
    if (f.webshells.length || f.tunnels.length || f.credentials.length) {
      L.push('## Obtained entry points');
      L.push('');
      for (const w of f.webshells) {
        L.push(`- WebShell (${w.shell_type}): \`${w.url}\`  key \`${publicSecret(w.pass_key)}\`${w.privilege ? '  privilege ' + w.privilege : ''}`);
      }
      for (const t of f.tunnels) {
        const legit = t.entry_kind && t.entry_kind !== 'self-only';
        L.push(`- Tunnel (${t.kind}): \`${t.listen}\`${legit ? `  entry_kind=${t.entry_kind}` : '  ⚠ not cross-boundary (self-only)'}`);
        if (t.reach?.length) L.push(`  reachable: ${t.reach.join(', ')}`);
      }
      for (const c of f.credentials) {
        L.push(`- Credential: ${c.host}${c.port ? ':' + c.port : ''}  ${c.username}${c.secret ? ' / ' + publicSecret(c.secret) : ''} (source: ${c.source})`);
      }
      L.push('');
    }

    // Attack chain
    if (f.chain.length) {
      L.push('## Attack process');
      L.push('');
      for (const s of byStage.values()) {
        if (!s.steps.length) continue;
        L.push(`### ${s.name} (${s.code})`);
        L.push('');
        for (const st of s.steps) {
          L.push(`${st.seq}. ${st.agent ? '[' + st.agent + '] ' : ''}\`${st.tool}\``);
          if (st.detail) L.push(`   - Intent: ${st.detail}`);
          if (st.result) L.push(`   - Result: ${st.result}`);
        }
        L.push('');
      }
    }

    // Asset inventory
    if (f.assets.length) {
      L.push('## Asset inventory');
      L.push('');
      L.push('| IP | Scope | State | Hostname | Ports | Test status |');
      L.push('| --- | --- | --- | --- | --- | --- |');
      for (const a of f.assets) {
        const ports = a.ports.map((p) => `${p.port}/${p.proto}${p.service ? ' ' + p.service : ''}`).join('<br>') || '-';
        L.push(`| ${a.ip} | ${a.scope} | ${a.state} | ${a.primary_name || '-'} | ${ports} | ${a.test_status} |`);
      }
      L.push('');
    }

    // Open items
    const todo = f.assets.filter((a) => a.test_status === 'untested');
    const abandoned = f.assets.filter((a) => a.test_status === 'abandoned');
    if (todo.length || abandoned.length) {
      L.push('## Uncovered and outstanding');
      L.push('');
      if (todo.length) L.push(`- Collected but untested assets: ${todo.length}`);
      if (abandoned.length) L.push(`- Abandoned assets (blocked/unreachable): ${abandoned.length} — ${abandoned.slice(0, 5).map((a) => a.ip).join(', ')}`);
      L.push('');
    }

    let markdown = redactSensitiveText(L.join('\n'));
    for (const secret of [...f.credentials.map((item) => item.secret), ...f.webshells.map((item) => item.pass_key)]) {
      if (typeof secret === 'string' && secret.length >= 4) markdown = markdown.split(secret).join(MASKED_SECRET);
    }
    return { markdown, engagement: e };
  }

  reportTargets(id) {
    const f = this._load(id);
    const map = new Map();
    const keyOf = (t) => {
      const s = String(t || '').trim();
      const m = s.match(/(\d+\.\d+\.\d+\.\d+)/);
      return m ? m[1] : s || '(target not specified)';
    };
    for (const v of f.vulns) {
      const k = keyOf(v.target);
      if (!map.has(k)) map.set(k, { target: k, vulns: [], chain: [] });
      map.get(k).vulns.push(v);
    }
    for (const st of f.chain) {
      const k = keyOf((st.tool || '') + ' ' + (st.target || '') + ' ' + (st.asset_id || ''));
      if (map.has(k)) map.get(k).chain.push({ seq: st.seq, stage: st.stage_code, tool: st.tool });
    }
    return { total: map.size, items: [...map.values()] };
  }

  stats(id) {
    const f = this._load(id);
    return {
      engagement: f.engagement,
      assets: f.assets.length,
      assets_internal: f.assets.filter((a) => a.scope === 'internal').length,
      assets_external: f.assets.filter((a) => a.scope === 'external').length,
      assets_untested: f.assets.filter((a) => a.test_status === 'untested').length,
      vulns: f.vulns.length,
      vulns_confirmed: f.vulns.filter((v) => v.status === 'confirmed' || v.status === 'exploited').length,
      credentials: f.credentials.length,
      webshells: f.webshells.length,
      tunnels: f.tunnels.filter((t) => t.entry_kind && t.entry_kind !== 'self-only').length,
      chain_steps: f.chain.length,
    };
  }
}

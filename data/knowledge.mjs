/**
 * Knowledge base — POC/EXP accumulation and reuse accounting (JSON on disk, shared across engagements).
 *
 * Semantics extracted from lib/redteam/store-core.js in dsh-purge (SQLite poc table + FTS5),
 * rewritten as a single JSON file plus in-memory search. FTS5 is gone; keyword
 * inverted indexing plus scored ranking is used instead.
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const nowIso = () => new Date().toISOString();

export const POC_KINDS = ['poc', 'exp', 'script', 'template', 'payload'];
export const POC_SOURCES = ['web', 'self', 'manual', 'nuclei-template', 'kb', 'exploitdb'];

/** 14 knowledge base categories (consistent with dsh-purge) */
export const POC_CATEGORIES = [
  'Web application', 'Middleware', 'Framework/CMS', 'Database', 'Network device', 'Security device',
  'Operating system', 'Cloud platform', 'ICS/IoT', 'AI/model', 'Lateral movement', 'Privilege escalation',
  'Forensics/analysis', 'Other',
];

/** Guess the category from the title/component/CVE */
export function guessCategory(text) {
  const t = String(text || '').toLowerCase();
  const map = [
    [/wordpress|drupal|joomla|cms|phpcms|dedecms/, 'Framework/CMS'],
    [/weblogic|tomcat|jboss|wildfly|nginx|apache|iis|jetty/, 'Middleware'],
    [/mysql|mssql|oracle|postgres|redis|mongodb|elasticsearch|memcache/, 'Database'],
    [/cisco|huawei|h3c|fortinet|paloalto|f5|juniper|router|switch|firewall/, 'Network device'],
    [/waf|ids|ips|sangfor|security/, 'Security device'],
    [/windows|linux|kernel|sudo|suid|smb|rdp/, 'Operating system'],
    [/aws|azure|aliyun|tencent|k8s|kubernetes|docker|rancher/, 'Cloud platform'],
    [/plc|scada|modbus|mqtt|iot|ics/, 'ICS/IoT'],
    [/llm|gpt|model|prompt|agent/, 'AI/model'],
    [/kerberos|ntlm|lateral|psexec|wmiexec|domain/, 'Lateral movement'],
    [/privesc|privilege|token|uac/, 'Privilege escalation'],
    [/forensic|pcap|memory|volatility|forensics/, 'Forensics/analysis'],
  ];
  for (const [re, cat] of map) if (re.test(t)) return cat;
  return 'Web application';
}

export class KnowledgeBase {
  constructor(root) {
    this.root = path.resolve(root || path.join(process.cwd(), '.keeygeen'));
    this.file = path.join(this.root, 'knowledge.json');
    this._data = null;
  }

  _load() {
    if (this._data) return this._data;
    try {
      this._data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (!Array.isArray(this._data.pocs)) this._data.pocs = [];
    } catch {
      this._data = { schema: 1, pocs: [], updated_at: nowIso() };
    }
    return this._data;
  }

  _save() {
    const d = this._load();
    d.updated_at = nowIso();
    fs.mkdirSync(this.root, { recursive: true });
    const tmp = this.file + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(d, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, this.file);
  }

  /** Save/update a POC (idempotent by code) */
  save(input = {}) {
    const d = this._load();
    const title = String(input.title || '').trim();
    if (!title) throw new Error('poc.title is required');
    // code prefers the CVE (easier to search), then a custom value, then a random id
    const cveNormalized = String(input.cve || '').trim().toUpperCase();
    const code = String(input.code || '').trim() ||
      (cveNormalized || 'poc-' + randomUUID().slice(0, 8));

    let p = d.pocs.find((x) => x.code === code);
    const isNew = !p;
    if (isNew) {
      p = { code, created_at: nowIso(), used_count: 0, verified: 0 };
      d.pocs.push(p);
    }
    Object.assign(p, {
      title,
      kind: POC_KINDS.includes(input.kind) ? input.kind : 'poc',
      source: POC_SOURCES.includes(input.source) ? input.source : 'self',
      source_url: input.source_url || '',
      category: input.category || guessCategory(title + ' ' + (input.component || '')),
      cve: input.cve || '',
      component: input.component || '',
      versions: input.versions || '',
      description: input.description || '',
      content: input.content || '',
      usage: input.usage || '',
      tags: Array.isArray(input.tags) ? input.tags : [],
      verified: input.verified ? 1 : 0,
      verified_note: input.verified_note || '',
      engagement: input.engagement || '',
      asset_target: input.asset_target || '',
      updated_at: nowIso(),
    });
    this._save();
    return { ...p, is_new: isNew };
  }

  get(codeOrId) {
    const d = this._load();
    return d.pocs.find((x) => x.code === codeOrId || x.cve === codeOrId) || null;
  }

  /** Search: keyword inverted index + ranking (verified first → reuse count → relevance) */
  search(query = {}) {
    const d = this._load();
    let list = d.pocs;
    if (query.kind) list = list.filter((p) => p.kind === query.kind);
    if (query.source) list = list.filter((p) => p.source === query.source);
    if (query.category) list = list.filter((p) => p.category === query.category);
    if (query.component) list = list.filter((p) => String(p.component).toLowerCase().includes(String(query.component).toLowerCase()));
    if (query.verified !== undefined) list = list.filter((p) => Number(p.verified) === (query.verified ? 1 : 0));

    const q = String(query.q || '').trim().toLowerCase();
    let scored = list;
    if (q) {
      const words = q.split(/\s+/).filter(Boolean);
      scored = list
        .map((p) => {
          const hay = [p.title, p.cve, p.component, p.versions, p.description, p.content, p.usage, (p.tags || []).join(' ')]
            .join(' ').toLowerCase();
          let score = 0;
          for (const w of words) {
            if (hay.includes(w)) score += 1;
            if (String(p.cve).toLowerCase() === w) score += 5;
            if (String(p.title).toLowerCase().includes(w)) score += 2;
          }
          return { p, score };
        })
        .filter((x) => x.score > 0);
    } else {
      scored = list.map((p) => ({ p, score: 0 }));
    }

    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (Number(b.p.verified) !== Number(a.p.verified)) return Number(b.p.verified) - Number(a.p.verified);
      return (b.p.used_count || 0) - (a.p.used_count || 0);
    });

    const limit = Math.min(Number(query.limit) || 40, 200);
    return {
      total: scored.length,
      results: scored.slice(0, limit).map(({ p, score }) => ({
        code: p.code, title: p.title, kind: p.kind, source: p.source,
        category: p.category, cve: p.cve, component: p.component,
        versions: p.versions, verified: Number(p.verified), used_count: p.used_count || 0,
        score: score || undefined,
      })),
    };
  }

  update(code, patch = {}) {
    const d = this._load();
    const p = d.pocs.find((x) => x.code === code);
    if (!p) throw new Error(`Knowledge base entry not found: ${code}`);
    for (const k of ['title', 'kind', 'source', 'source_url', 'category', 'cve', 'component',
      'versions', 'description', 'content', 'usage', 'tags', 'verified', 'verified_note',
      'engagement', 'asset_target']) {
      if (patch[k] !== undefined) p[k] = k === 'verified' ? (patch[k] ? 1 : 0) : patch[k];
    }
    p.updated_at = nowIso();
    this._save();
    return p;
  }

  markUsed(code, usedOn = '') {
    const d = this._load();
    const p = d.pocs.find((x) => x.code === code);
    if (!p) throw new Error(`Knowledge base entry not found: ${code}`);
    p.used_count = (p.used_count || 0) + 1;
    p.last_used_at = nowIso();
    p.last_used_on = usedOn;
    this._save();
    return { code, used_count: p.used_count };
  }

  remove(code) {
    const d = this._load();
    const i = d.pocs.findIndex((x) => x.code === code);
    if (i < 0) throw new Error(`Knowledge base entry not found: ${code}`);
    d.pocs.splice(i, 1);
    this._save();
    return { removed: code };
  }

  stats() {
    const d = this._load();
    const byKind = {}, byCat = {}, bySource = {};
    let verified = 0, used = 0;
    for (const p of d.pocs) {
      byKind[p.kind] = (byKind[p.kind] || 0) + 1;
      byCat[p.category] = (byCat[p.category] || 0) + 1;
      bySource[p.source] = (bySource[p.source] || 0) + 1;
      if (Number(p.verified)) verified++;
      used += p.used_count || 0;
    }
    return {
      total: d.pocs.length, verified, total_uses: used,
      by_kind: byKind, by_category: byCat, by_source: bySource,
      file: this.file,
    };
  }
}

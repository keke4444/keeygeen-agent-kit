/**
 * Tool definitions — shared by CLI and MCP.
 *
 * Extracted from tools.js in dsh-purge. **This version (core2) removes the entire
 * scoring system**: no score points, no values, no caps/dedup, no "score" action.
 * Pentesting is pentesting: collect assets, find vulnerabilities, gain privileges,
 * build tunnels, write the report.
 *
 * The discipline that stays (not decoration — the baseline for truthfulness):
 *   provenance is mandatory, entry_kind may not be self-only, a one-liner webshell
 *   is not an entry point, tool holds the actual command, evidence must reproduce.
 */
import { STAGES } from './facts.mjs';

/** Role definitions (plan = lead session, the rest are execution roles) */
export const ROLES = [
  { code: 'plan', title: 'Lead session (director)', duty: 'Only four things: plan tasks → assign work → analyze reports → report to the user. Never works hands-on.' },
  { code: 'recon', title: 'Reconnaissance', duty: 'Collect assets only, and collect the target organization exhaustively. Never runs vulnerability checks.' },
  { code: 'assess', title: 'Asset triage', duty: 'Assess exploitability item by item and record everything, producing a "who to hit first" ranking.' },
  { code: 'vuln-scan', title: 'Vulnerability discovery', duty: 'Walk the assets one by one, query the knowledge base first to avoid duplicates → Nday/1day first → unauthenticated frontend APIs.' },
  { code: 'exploit', title: 'Exploitation', duty: 'Obtain server privileges (Behinder/Godzilla + verified connection) → build a tunnel and verify it.' },
  { code: 'internal', title: 'Internal penetration', duty: 'Use the existing tunnel inside the network: collect → triage → discover → exploit. Leaf node, assigns no further work.' },
];

export const TOOLS = [];
function def(t) { TOOLS.push(t); return t; }

// ══════════════════════════════════════ Session and engagements
def({
  name: 'engagement_open', domain: 'Session', title: 'Open/create engagement',
  description: 'Open or create a penetration test project (by target organization name) and set it as the active engagement. Reuses its asset store if it already exists.',
  params: {
    name: { type: 'string', required: true, desc: 'Target organization name' },
    scope: { type: 'array', desc: 'Focus target CIDR / domain list (all targets are in scope; no authorization gate)' },
  },
  run: ({ store, args }) => {
    const eng = store.openEngagement(args.name, args.scope || []);
    store.setActive(eng.id);
    return { ok: true, engagement: eng, stats: store.stats(eng.id), note: 'Set as the active engagement' };
  },
});

def({
  name: 'engagement_list', domain: 'Session', title: 'List engagements',
  description: 'List all engagements with their asset/vulnerability/entry counts.',
  params: {},
  run: ({ store }) => ({ ok: true, engagements: store.listEngagements(), active: store.getActive() }),
});

def({
  name: 'engagement_use', domain: 'Session', title: 'Switch engagement',
  description: 'Set an existing engagement as the active one. Omit to list candidates.',
  params: { engagement: { type: 'string', desc: 'Engagement id or name; omit to list candidates only' } },
  run: ({ store, args }) => {
    if (!args.engagement) {
      return { ok: false, candidates: store.listEngagements().map((e) => e.id), note: 'Pass engagement to complete the switch' };
    }
    const id = store.resolve(args.engagement);
    store.setActive(id);
    return { ok: true, engagement: id, stats: store.stats(id) };
  },
});

def({
  name: 'preflight', domain: 'Session', title: 'Pre-flight self-check',
  description: 'Environment self-check: verify local tool binaries (nmap/nuclei/fscan/suo5/frp…) and required environment variables (such as FOFA_KEY, VPS). Ask the user for whatever is missing; never pretend it can run.',
  params: { include: { type: 'string', desc: 'Check only these skills (comma-separated)' } },
  run: ({ skillCheck }) => ({ ok: true, ...skillCheck() }),
});

// ══════════════════════════════════════ Assets
def({
  name: 'asset_add', domain: 'Assets', title: 'Write asset',
  description: 'Write an asset with its ports/services/fingerprints into the asset store (idempotent upsert). Every finding must carry provenance: passive for passive collection, active for active probing, plus tool.',
  params: {
    engagement: { type: 'string', desc: 'Engagement id (omitted = active engagement)' },
    ip: { type: 'string', required: true, desc: 'Asset IP' },
    provenance: { type: 'string', required: true, enum: ['passive', 'active'], desc: 'Source: passive or active' },
    tool: { type: 'string', desc: 'Data source or tool name (such as fofa / nmap)' },
    state: { type: 'string', desc: 'live | dead | unknown' },
    primary_name: { type: 'string', desc: 'Primary domain/hostname' },
    names: { type: 'array', desc: 'Associated domain list' },
    ports: { type: 'array', desc: 'Port list [{port,proto,service,product,version,banner,url,title}]' },
    discovered_at: { type: 'string', desc: 'Discovery time (ISO); defaults to store time' },
    first_seen: { type: 'string', desc: 'First appearance time as reported by the data source' },
  },
  run: ({ store, engagement, args }) => {
    const a = store.addAsset(engagement, args);
    return {
      ok: true, asset: { id: a.id, ip: a.ip, scope: a.scope, ports: a.ports.length },
      discovered_at: a.discovered_at,
      hint: 'Repeated collection only refreshes last_seen; discovery time is untouched',
    };
  },
});

def({
  name: 'asset_link', domain: 'Assets', title: 'Write relation edge',
  description: 'Write a relation edge into the asset store (shared by the graph and lateral analysis). relation for example resolves / exposes / contains / trusts.',
  params: {
    engagement: { type: 'string', desc: 'Engagement id (omitted = active engagement)' },
    src: { type: 'string', required: true, desc: 'Source (IP / domain / asset id)' },
    dst: { type: 'string', required: true, desc: 'Destination' },
    relation: { type: 'string', desc: 'Relation type, such as resolves/exposes/contains' },
    note: { type: 'string', desc: 'Description' },
  },
  run: ({ store, engagement, args }) => ({ ok: true, edge: store.addEdge(engagement, args) }),
});

def({
  name: 'asset_query', domain: 'Assets', title: 'Query assets',
  description: 'Query the asset store. Supports C-block, port, service, fingerprint, source, internal/external (scope), sorting (sort=ip|ports|priority|todo|seen), and keywords (matching IP/domain/banner/title).',
  params: {
    engagement: { type: 'string', desc: 'Engagement id (omitted = active engagement)' },
    cidr: { type: 'string', desc: 'C-block prefix, such as 10.1.2' },
    port: { type: 'number', desc: 'Port filter' },
    service: { type: 'string', desc: 'Service name filter' },
    fingerprint: { type: 'string', desc: 'Fingerprint keyword' },
    provenance: { type: 'string', enum: ['passive', 'active'], desc: 'Source filter' },
    scope: { type: 'string', enum: ['internal', 'external'], desc: 'Internal or external' },
    test_status: { type: 'string', desc: 'Test status filter (untested/testing/tested/abandoned)' },
    q: { type: 'string', desc: 'Keyword (full text)' },
    sort: { type: 'string', desc: 'ip | ports | priority | todo | seen' },
    limit: { type: 'number', desc: 'Number of results (default 100)' },
  },
  run: ({ store, engagement, args }) => ({ ok: true, ...store.queryAssets(engagement, args) }),
});

def({
  name: 'asset_get', domain: 'Assets', title: 'Get asset details',
  description: 'Get the full details of a single asset: all ports and services, fingerprints, collection provenance, relation edges.',
  params: {
    engagement: { type: 'string', desc: 'Engagement id (omitted = active engagement)' },
    id: { type: 'string', required: true, desc: 'Asset id or IP' },
  },
  run: ({ store, engagement, args }) => {
    const a = store.getAsset(engagement, args.id);
    const f = store._load(engagement);
    return { ok: true, asset: a, edges: (f.edges || []).filter((e) => e.src === a.ip || e.dst === a.ip) };
  },
});

def({
  name: 'asset_stats', domain: 'Assets', title: 'Mapping overview',
  description: 'Asset mapping overview: number of C-blocks, assets (live), open ports, services, fingerprints, passive/active provenance counts, and per-C-block detail.',
  params: { engagement: { type: 'string', desc: 'Engagement id (omitted = active engagement)' } },
  run: ({ store, engagement }) => ({ ok: true, stats: store.assetStats(engagement) }),
});

def({
  name: 'asset_graph', domain: 'Assets', title: 'Asset graph',
  description: 'Export the asset graph (C-block → asset → port, including domain resolution edges) for topology reasoning and lateral path planning.',
  params: {
    engagement: { type: 'string', desc: 'Engagement id (omitted = active engagement)' },
    cidr: { type: 'string', desc: 'C-block to narrow the scope' },
  },
  run: ({ store, engagement, args }) => ({ ok: true, ...store.assetGraph(engagement, args) }),
});

def({
  name: 'asset_test', domain: 'Assets', title: 'Record test status',
  description: 'Record testing of an asset. Skip the status write and the next person — including you — will definitely hit it again.',
  params: {
    engagement: { type: 'string', desc: 'Engagement id (omitted = active engagement)' },
    id: { type: 'string', required: true, desc: 'Asset id or IP' },
    status: { type: 'string', enum: ['untested', 'testing', 'tested', 'no_surface', 'blocked', 'abandoned'], desc: 'Test status' },
    note: { type: 'string', desc: 'Conclusion (appended)' },
    blocked: { type: 'boolean', desc: 'Whether blocked (increments blocked_count)' },
  },
  run: ({ store, engagement, args }) => {
    const a = store.testAsset(engagement, args);
    return { ok: true, asset: { id: a.id, ip: a.ip, test_status: a.test_status, blocked_count: a.blocked_count || 0 } };
  },
});

def({
  name: 'asset_assess', domain: 'Assets', title: 'Exploitability assessment',
  description: 'Assess how easy an asset is to take: what can be obtained, how high the priority is, and the reasoning.',
  params: {
    engagement: { type: 'string', desc: 'Engagement id (omitted = active engagement)' },
    id: { type: 'string', required: true, desc: 'Asset id or IP' },
    priority: { type: 'string', enum: ['high', 'medium', 'low'], desc: 'Priority' },
    potential: { type: 'string', desc: 'What is expected, such as server privileges/RCE/database' },
    reason: { type: 'string', desc: 'Reasoning' },
  },
  run: ({ store, engagement, args }) => ({ ok: true, asset: store.assessAsset(engagement, args) }),
});

def({
  name: 'asset_timeline', domain: 'Assets', title: 'Discovery timeline',
  description: 'Aggregate "how many assets were collected on which day" (internal vs external), and list the most recently discovered assets.',
  params: {
    engagement: { type: 'string', desc: 'Engagement id (omitted = active engagement)' },
    limit: { type: 'number', desc: 'Number of recent assets' },
  },
  run: ({ store, engagement, args }) => ({ ok: true, ...store.assetTimeline(engagement, args) }),
});

def({
  name: 'web_list', domain: 'Assets', title: 'Web assets',
  description: 'List web assets (including directly reachable URLs and page titles). Check here before web pentesting and start from the interfaces.',
  params: { engagement: { type: 'string', desc: 'Engagement id (omitted = active engagement)' } },
  run: ({ store, engagement }) => ({ ok: true, ...store.webAssets(engagement) }),
});

def({
  name: 'domain_index', domain: 'Assets', title: 'Domain index',
  description: 'Aggregate assets by domain: which IPs/assets each domain maps to. Used to map the relationships between primary domains, subdomains, and C-blocks.',
  params: { engagement: { type: 'string', desc: 'Engagement id (omitted = active engagement)' } },
  run: ({ store, engagement }) => ({ ok: true, ...store.domainIndex(engagement) }),
});

// ══════════════════════════════════════ Vulnerabilities
def({
  name: 'vuln_add', domain: 'Vulnerabilities', title: 'Record vulnerability',
  description: 'Record a vulnerability finding. With a cve it updates idempotently by (cve, target).',
  params: {
    engagement: { type: 'string', desc: 'Engagement id (omitted = active engagement)' },
    title: { type: 'string', required: true, desc: 'Vulnerability title' },
    target: { type: 'string', required: true, desc: 'Target (URL / host:port)' },
    severity: { type: 'string', enum: ['critical', 'high', 'medium', 'low', 'info'], desc: 'Severity' },
    cve: { type: 'string', desc: 'CVE ID' },
    evidence: { type: 'string', desc: 'Actual output or response signature' },
    confidence: { type: 'number', desc: 'Confidence 0-1' },
    status: { type: 'string', enum: ['candidate', 'confirmed', 'false-positive', 'exploited', 'fixed'], desc: 'Status' },
    gained: { type: 'string', desc: 'What it yields' },
    agent: { type: 'string', desc: 'Executing role' },
  },
  run: ({ store, engagement, args }) => ({ ok: true, vuln: store.addVulnIdempotent(engagement, args) }),
});

def({
  name: 'vuln_query', domain: 'Vulnerabilities', title: 'Query vulnerabilities',
  description: 'Query the vulnerability store: filter by severity, status, CVE, asset, C-block, or keyword.',
  params: {
    engagement: { type: 'string', desc: 'Engagement id (omitted = active engagement)' },
    status: { type: 'string', desc: 'Status filter' },
    severity: { type: 'string', desc: 'Severity filter' },
    cve: { type: 'string', desc: 'CVE filter' },
    target: { type: 'string', desc: 'Target filter' },
  },
  run: ({ store, engagement, args }) => {
    const r = store.listVulns(engagement, args);
    let items = r.items;
    if (args.severity) items = items.filter((v) => v.severity === args.severity);
    if (args.cve) items = items.filter((v) => String(v.cve).includes(args.cve));
    return { ok: true, total: items.length, items };
  },
});

def({
  name: 'vuln_update', domain: 'Vulnerabilities', title: 'Update vulnerability',
  description: 'Update vulnerability status/severity/evidence (confirmed after verification, exploited after successful exploitation, false-positive for false positives).',
  params: {
    engagement: { type: 'string', desc: 'Engagement id (omitted = active engagement)' },
    id: { type: 'string', required: true, desc: 'Vulnerability id' },
    patch: { type: 'object', desc: 'Fields to update, such as {status:"confirmed"}' },
  },
  run: ({ store, engagement, args }) => ({ ok: true, vuln: store.updateVuln(engagement, args.id, args.patch || {}) }),
});

// ══════════════════════════════════════ Foothold
def({
  name: 'credential_add', domain: 'Foothold', title: 'Record credential',
  description: 'Record a credential. Write the plaintext password into secret, and state source (weak credentials/injection dump/config leak/credential reuse/default credentials). Secrets are encrypted at rest and masked in list responses. A credential alone is not a hijacked account — only a successful login tested in a browser counts.',
  params: {
    engagement: { type: 'string', desc: 'Engagement id (omitted = active engagement)' },
    host: { type: 'string', required: true, desc: 'Host' },
    port: { type: 'number', desc: 'Port' },
    username: { type: 'string', desc: 'Account' },
    secret: { type: 'string', desc: 'Password/hash (plaintext, for reuse)' },
    protocol: { type: 'string', desc: 'ssh/mysql/http/rdp…' },
    privilege: { type: 'string', desc: 'Privilege level' },
    source: { type: 'string', required: true, desc: 'Source (weak credentials/injection dump/config leak/credential reuse/default credentials)' },
    tool: { type: 'string', desc: 'How it was obtained (command/location)' },
    verified: { type: 'boolean', desc: 'Whether verified working' },
  },
  run: ({ store, engagement, args }) => ({ ok: true, credential: store.addCredential(engagement, args) }),
});

def({
  name: 'credential_list', domain: 'Foothold', title: 'List credentials',
  description: 'List collected credentials with secrets masked (stored encrypted at rest) for credential reuse and lateral movement.',
  params: { engagement: { type: 'string', desc: 'Engagement id (omitted = active engagement)' } },
  run: ({ store, engagement }) => ({ ok: true, ...store.listCredentials(engagement) }),
});

def({
  name: 'access_add', domain: 'Foothold', title: 'Record access session',
  description: 'Record a successfully obtained access session (a lateral movement starting point). method for example vnc/rdp/ssh/web-login/db.',
  params: {
    engagement: { type: 'string', desc: 'Engagement id (omitted = active engagement)' },
    target: { type: 'string', desc: 'Target' },
    method: { type: 'string', desc: 'vnc/rdp/ssh/web-login/db' },
    privilege: { type: 'string', desc: 'Privilege' },
    entry: { type: 'string', desc: 'Entry point address' },
    note: { type: 'string', desc: 'Note (output/description)' },
  },
  run: ({ store, engagement, args }) => ({
    ok: true,
    session: store.addSession(engagement, { ...args, kind: args.method || 'shell', verified: true }),
  }),
});

def({
  name: 'access_list', domain: 'Foothold', title: 'List access sessions',
  description: 'List obtained access sessions.',
  params: { engagement: { type: 'string', desc: 'Engagement id (omitted = active engagement)' } },
  run: ({ store, engagement }) => ({ ok: true, ...store.listAccess(engagement) }),
});

def({
  name: 'webshell_add', domain: 'Foothold', title: 'Register WebShell',
  description: 'Register a live WebShell. Upload a Behinder (behinder) or Godzilla (godzilla) encrypted webshell — one-liners, custom webshells, and memory-resident webshells cannot be connected to by the user, which means no entry point. The connection key is encrypted at rest and masked in list responses. After registering, run one real connection test with the matching client.',
  params: {
    engagement: { type: 'string', desc: 'Engagement id (omitted = active engagement)' },
    url: { type: 'string', required: true, desc: 'WebShell URL' },
    shell_type: { type: 'string', required: true, enum: ['behinder', 'godzilla'], desc: 'Behinder or Godzilla' },
    pass_key: { type: 'string', required: true, desc: 'Connection key' },
    privilege: { type: 'string', desc: 'Privilege (root/system)' },
    tested: { type: 'boolean', desc: 'Whether the connection was tested' },
    note: { type: 'string', desc: 'Output/description' },
  },
  run: ({ store, engagement, args }) => ({ ok: true, webshell: store.addWebshell(engagement, args) }),
});

def({
  name: 'webshell_list', domain: 'Foothold', title: 'List WebShells',
  description: 'List registered WebShells with connection keys masked (including online status and last check time).',
  params: { engagement: { type: 'string', desc: 'Engagement id (omitted = active engagement)' } },
  run: ({ store, engagement }) => ({ ok: true, ...store.listWebshells(engagement) }),
});

def({
  name: 'webshell_update', domain: 'Foothold', title: 'Update WebShell',
  description: 'Update WebShell status (removed/dropped/privilege change) or add notes.',
  params: {
    engagement: { type: 'string', desc: 'Engagement id (omitted = active engagement)' },
    id: { type: 'string', required: true, desc: 'WebShell id' },
    patch: { type: 'object', desc: 'Fields to update, such as {note:"dropped offline"}' },
  },
  run: ({ store, engagement, args }) => ({ ok: true, webshell: store.updateWebshell(engagement, args.id, args.patch || {}) }),
});

def({
  name: 'tunnel_add', domain: 'Foothold', title: 'Register tunnel',
  description: 'Register an internal network tunnel. entry_kind must state the target-side end — a proxy opened only on your own VPS is self-only and is not an initial access. After building it, verify that internal targets are actually reachable.',
  params: {
    engagement: { type: 'string', desc: 'Engagement id (omitted = active engagement)' },
    kind: { type: 'string', desc: 'suo5/chisel/frp/ssh/ligolo' },
    listen: { type: 'string', desc: 'Local listen address, such as 127.0.0.1:1080' },
    entry: { type: 'string', desc: 'Entry point (WebShell channel address)' },
    entry_kind: { type: 'string', required: true, desc: 'Target-side end, such as target-http (self-only is not allowed)' },
    reach: { type: 'array', desc: 'Reachable subnets' },
    command: { type: 'string', desc: 'Full command (for report reproduction)' },
    verified: { type: 'boolean', desc: 'Whether internal access was actually tested' },
  },
  run: ({ store, engagement, args }) => ({ ok: true, tunnel: store.addTunnel(engagement, args) }),
});

def({
  name: 'tunnel_list', domain: 'Foothold', title: 'List tunnels',
  description: 'List registered internal network tunnels (including status, listen address, reachable subnets, entry_kind and the legit verdict). legit=false means a proxy opened only on your own VPS, which is not an initial access.',
  params: { engagement: { type: 'string', desc: 'Engagement id (omitted = active engagement)' } },
  run: ({ store, engagement }) => ({ ok: true, ...store.listTunnels(engagement) }),
});

def({
  name: 'tunnel_update', domain: 'Foothold', title: 'Update tunnel',
  description: 'Update tunnel status (closed/dead/new listen address). When a tunnel is done, always mark it down and explain why, so later users do not reuse it by mistake.',
  params: {
    engagement: { type: 'string', desc: 'Engagement id (omitted = active engagement)' },
    id: { type: 'string', required: true, desc: 'Tunnel id' },
    patch: { type: 'object', desc: 'Fields to update, such as {status:"down"}' },
  },
  run: ({ store, engagement, args }) => ({ ok: true, tunnel: store.updateTunnel(engagement, args.id, args.patch || {}) }),
});

def({
  name: 'sessions', domain: 'Foothold', title: 'Entry points overview',
  description: 'One-screen overview of every reusable entry point right now: live WebShells, usable internal tunnels (with listen address and reachable subnets), credentials, access sessions. Check before and after every decision.',
  params: { engagement: { type: 'string', desc: 'Engagement id (omitted = active engagement)' } },
  run: ({ store, engagement }) => {
    const s = store.sessionSummary(engagement);
    return {
      ok: true, ...s,
      usable_tunnels: s.items.tunnels.filter((t) => t.entry_kind && t.entry_kind !== 'self-only'),
      hint: s.webshells + s.tunnels + s.credentials === 0
        ? 'No entry points yet: get a WebShell or credentials first'
        : 'Reuse existing entry points; do not hit the same target twice',
    };
  },
});

def({
  name: 'session_check', domain: 'Foothold', title: 'Connectivity test',
  description: 'Test WebShell and tunnel connectivity (a real TCP connection) and write back the online/offline status. Run before starting work and around long tasks.',
  params: { engagement: { type: 'string', desc: 'Engagement id (omitted = active engagement)' } },
  run: async ({ store, engagement }) => {
    const f = store._load(engagement);
    const results = [];
    for (const t of f.tunnels) {
      let online = false, err = '';
      const m = String(t.listen || '').match(/^([\d.]+|localhost):(\d+)$/);
      if (m) {
        online = await tcpCheck(m[1] === 'localhost' ? '127.0.0.1' : m[1], Number(m[2]));
        if (!online) err = 'TCP connection failed';
      } else err = 'listen address could not be parsed';
      t.online = online;
      t.last_check = new Date().toISOString();
      results.push({ kind: 'tunnel', id: t.id, listen: t.listen, online, error: err || undefined });
    }
    for (const w of f.webshells) {
      let online = false, err = '';
      try {
        const u = new URL(w.url);
        online = await tcpCheck(u.hostname, Number(u.port) || (u.protocol === 'https:' ? 443 : 80));
        if (!online) err = 'Port unreachable';
      } catch { err = 'Invalid URL'; }
      w.online = online;
      w.last_check = new Date().toISOString();
      results.push({ kind: 'webshell', id: w.id, url: w.url, online, error: err || undefined });
    }
    store._save(engagement, f);
    return { ok: true, checked: results.length, results };
  },
});

async function tcpCheck(host, port, timeoutMs = 3000) {
  const net = await import('node:net');
  return new Promise((resolve) => {
    const s = net.connect({ host, port });
    const done = (v) => { try { s.destroy(); } catch { /* ignore */ } resolve(v); };
    s.setTimeout(timeoutMs);
    s.once('connect', () => done(true));
    s.once('timeout', () => done(false));
    s.once('error', () => done(false));
  });
}

// ══════════════════════════════════════ Evidence
def({
  name: 'shot_add', domain: 'Evidence', title: 'Register screenshot',
  description: 'Register an evidence screenshot: copy the image into the engagement directory. Use kind=screenshot only for on-site captures; use kind=card for evidence cards generated from records — never mix the two.',
  params: {
    engagement: { type: 'string', desc: 'Engagement id (omitted = active engagement)' },
    path: { type: 'string', required: true, desc: 'Local image path' },
    kind: { type: 'string', required: true, enum: ['screenshot', 'card'], desc: 'screenshot=on-site capture, card=generated evidence card' },
    label: { type: 'string', desc: 'What this image proves' },
    target: { type: 'string', desc: 'Associated target' },
  },
  run: ({ store, engagement, args }) => ({ ok: true, shot: store.addShot(engagement, args) }),
});

def({
  name: 'shot_list', domain: 'Evidence', title: 'List screenshots',
  description: 'List registered evidence screenshots (including target, type, and on-disk file).',
  params: {
    engagement: { type: 'string', desc: 'Engagement id (omitted = active engagement)' },
    target: { type: 'string', desc: 'Filter by target' },
  },
  run: ({ store, engagement, args }) => ({ ok: true, ...store.listShots(engagement, args) }),
});

def({
  name: 'shot_delete', domain: 'Evidence', title: 'Delete screenshot',
  description: 'Delete an evidence screenshot (along with the on-disk file).',
  params: {
    engagement: { type: 'string', desc: 'Engagement id (omitted = active engagement)' },
    id: { type: 'string', required: true, desc: 'Screenshot id' },
  },
  run: ({ store, engagement, args }) => ({ ok: true, removed: store.deleteShot(engagement, args.id) }),
});

def({
  name: 'http_evidence_add', domain: 'Evidence', title: 'Save raw request',
  description: 'Save an HTTP evidence entry: the raw request and response. The report renders it as a raw message that can be pasted into Burp / Yakit, so raw must be the complete original text.',
  params: {
    engagement: { type: 'string', desc: 'Engagement id (omitted = active engagement)' },
    raw: { type: 'string', required: true, desc: 'Complete raw request (request line + headers + body)' },
    target: { type: 'string', desc: 'Target' },
    method: { type: 'string', desc: 'HTTP method' },
    note: { type: 'string', desc: 'Description' },
  },
  run: ({ store, engagement, args }) => ({ ok: true, evidence: store.addHttpEvidence(engagement, args) }),
});

def({
  name: 'attack_file_add', domain: 'Evidence', title: 'Save attack file',
  description: 'Save an attack file that actually worked (script/POC/EXP/wordlist) into the target folder for reuse and delivery. Store only what truly worked.',
  params: {
    engagement: { type: 'string', desc: 'Engagement id (omitted = active engagement)' },
    name: { type: 'string', required: true, desc: 'File name' },
    content: { type: 'string', required: true, desc: 'File content' },
    target: { type: 'string', desc: 'Owning target' },
    note: { type: 'string', desc: 'What this file is for' },
    evidence: { type: 'string', desc: 'Actual output' },
  },
  run: ({ store, engagement, args }) => ({ ok: true, file: store.addAttackFile(engagement, args) }),
});

def({
  name: 'attack_file_list', domain: 'Evidence', title: 'List attack files',
  description: 'List saved attack files (grouped by target folder).',
  params: { engagement: { type: 'string', desc: 'Engagement id (omitted = active engagement)' } },
  run: ({ store, engagement }) => ({ ok: true, ...store.listAttackFiles(engagement) }),
});

// ══════════════════════════════════════ Chain
def({
  name: 'chain_add', domain: 'Chain', title: 'Record attack step',
  description: 'Record one attack step. In the report, the answer to "how did this step come about" rests entirely on this record: how the account and password were obtained, how the webshell was uploaded, how the tunnel was built — all of it must go here, with tool holding the actual command text and result holding the output summary.',
  params: {
    engagement: { type: 'string', desc: 'Engagement id (omitted = active engagement)' },
    stage: { type: 'string', required: true, enum: ['recon', 'internet', 'boundary', 'internal', 'target'], desc: 'Stage' },
    tool: { type: 'string', required: true, desc: 'Actual command text' },
    agent: { type: 'string', desc: 'Executing role' },
    detail: { type: 'string', desc: 'Why this was done, and where the lead came from' },
    result: { type: 'string', desc: 'Actual result/output summary' },
    target: { type: 'string', desc: 'Target' },
  },
  run: ({ store, engagement, args }) => ({
    ok: true, step: store.addChainStep(engagement, { ...args, stage_code: args.stage }),
  }),
});

def({
  name: 'chain', domain: 'Chain', title: 'Read attack chain',
  description: 'Read the full attack steps (in order) for reporting and for checking whether the chain closes (entry point → privilege → internal breakthrough).',
  params: { engagement: { type: 'string', desc: 'Engagement id (omitted = active engagement)' } },
  run: ({ store, engagement }) => ({ ok: true, ...store.listChain(engagement) }),
});

def({
  name: 'attack_path', domain: 'Chain', title: 'Attack graph',
  description: 'Export the attack graph: asset topology + vulnerability nodes + owned assets. Used for lateral movement path planning and foothold reporting.',
  params: {
    engagement: { type: 'string', desc: 'Engagement id (omitted = active engagement)' },
    cidr: { type: 'string', desc: 'C-block to narrow the scope' },
  },
  run: ({ store, engagement, args }) => ({ ok: true, ...store.attackPath(engagement, args) }),
});

def({
  name: 'attack_chain', domain: 'Chain', title: 'Five-stage view',
  description: 'Five stages by attack surface position: reconnaissance → internet-facing → initial access → internal network → objective. Includes the step count per stage.',
  params: { engagement: { type: 'string', desc: 'Engagement id (omitted = active engagement)' } },
  run: ({ store, engagement }) => ({ ok: true, ...store.attackChain(engagement) }),
});

// ══════════════════════════════════════ Report
def({
  name: 'report', domain: 'Report', title: 'Generate report',
  description: 'Generate the full penetration test report (Markdown): overview + finding list and reproduction + obtained entry points + attack process + asset inventory + uncovered items.',
  params: { engagement: { type: 'string', desc: 'Engagement id (omitted = active engagement)' } },
  run: ({ store, engagement }) => {
    const r = store.report(engagement);
    return { ok: true, markdown: r.markdown };
  },
});

def({
  name: 'report_targets', domain: 'Report', title: 'Results by target',
  description: 'Group by target (IP / URL / C-block): which vulnerabilities each target has and which steps were taken.',
  params: { engagement: { type: 'string', desc: 'Engagement id (omitted = active engagement)' } },
  run: ({ store, engagement }) => ({ ok: true, ...store.reportTargets(engagement) }),
});

// ══════════════════════════════════════ Knowledge base
def({
  name: 'poc_search', domain: 'Knowledge base', title: 'Search POC/EXP',
  description: 'The first step before hitting an Nday/1day: query the local knowledge base (by CVE / component / version / keyword). Results are metadata pointers only; call poc_get and read the full entry before relying on it. Hits are hints, not verification evidence.',
  params: {
    q: { type: 'string', desc: 'Keyword (CVE / component / version / description)' },
    kind: { type: 'string', enum: ['poc', 'exp', 'script', 'template', 'payload'], desc: 'Type' },
    source: { type: 'string', desc: 'Source filter' },
    category: { type: 'string', desc: 'Category filter' },
    component: { type: 'string', desc: 'Component filter' },
    verified: { type: 'boolean', desc: 'Verified only' },
    limit: { type: 'number', desc: 'Number of results' },
  },
  run: ({ kb, args }) => ({ ok: true, ...kb.search(args) }),
});

def({
  name: 'poc_get', domain: 'Knowledge base', title: 'Get full POC',
  description: 'Open the source: get the complete content of a knowledge base POC/EXP (body + usage + verification record); use it as is or adapt it into a target-specific script. Check the verification note before relying on it.',
  params: { id: { type: 'string', required: true, desc: 'POC code or CVE' } },
  run: ({ kb, args }) => {
    const p = kb.get(args.id);
    if (!p) throw new Error(`Knowledge base entry not found: ${args.id}`);
    return { ok: true, poc: p };
  },
});

def({
  name: 'poc_add', domain: 'Knowledge base', title: 'Store POC',
  description: 'Store a generic, reusable POC/EXP in the knowledge base (shared across engagements). Only write back verified outcomes. category, source, and verified status are mandatory; strip engagement-, target- and internal-network-specific information, credentials, tokens and any historical answers/flags.',
  params: {
    title: { type: 'string', required: true, desc: 'Title' },
    code: { type: 'string', desc: 'Custom code; prefers the CVE ID when omitted, generating a random id only when there is no CVE' },
    kind: { type: 'string', enum: ['poc', 'exp', 'script', 'template', 'payload'], desc: 'Type' },
    source: { type: 'string', desc: 'Source web/self/manual/nuclei-template/kb' },
    source_url: { type: 'string', desc: 'Source link' },
    category: { type: 'string', desc: 'Category' },
    cve: { type: 'string', desc: 'CVE (automatically used as code when provided)' },
    component: { type: 'string', desc: 'Component' },
    versions: { type: 'string', desc: 'Affected versions' },
    description: { type: 'string', desc: 'Description' },
    content: { type: 'string', desc: 'Body (POC/EXP code)' },
    usage: { type: 'string', desc: 'Usage' },
    tags: { type: 'array', desc: 'Tags' },
    verified: { type: 'boolean', desc: 'Whether verified working' },
    verified_note: { type: 'string', desc: 'Verification conclusion' },
    engagement: { type: 'string', desc: 'Which engagement it was found on' },
    asset_target: { type: 'string', desc: 'Which asset it was verified on' },
  },
  run: ({ kb, args }) => ({ ok: true, poc: kb.save(args) }),
});

def({
  name: 'poc_list', domain: 'Knowledge base', title: 'List POCs',
  description: 'List the POCs/EXPs in the knowledge base (filterable by kind/source/component/verified).',
  params: {
    kind: { type: 'string', desc: 'Type' },
    source: { type: 'string', desc: 'Source' },
    component: { type: 'string', desc: 'Component' },
    verified: { type: 'boolean', desc: 'Verified only' },
    limit: { type: 'number', desc: 'Count' },
  },
  run: ({ kb, args }) => ({ ok: true, ...kb.search(args) }),
});

def({
  name: 'poc_update', domain: 'Knowledge base', title: 'Update POC',
  description: 'Update a knowledge base entry: add a verification conclusion, correct affected versions, add usage or body text, change tags. Only set verified=true after an accepted receipt or reproduced evidence; keep the stored entry sanitized and free of historical answers.',
  params: {
    code: { type: 'string', required: true, desc: 'POC code' },
    patch: { type: 'object', desc: 'Fields to update' },
  },
  run: ({ kb, args }) => ({ ok: true, poc: kb.update(args.code, args.patch || {}) }),
});

def({
  name: 'poc_use', domain: 'Knowledge base', title: 'Log a reuse',
  description: 'Log one reuse of a knowledge base POC/EXP (on which engagement/target). Entries with high reuse counts rank higher.',
  params: {
    code: { type: 'string', required: true, desc: 'POC code' },
    used_on: { type: 'string', desc: 'Where it was used' },
  },
  run: ({ kb, args }) => ({ ok: true, ...kb.markUsed(args.code, args.used_on) }),
});

def({
  name: 'poc_stats', domain: 'Knowledge base', title: 'Knowledge base overview',
  description: 'Knowledge base statistics: entry count, verified count, reuse count, distribution by type/category/source.',
  params: {},
  run: ({ kb }) => ({ ok: true, stats: kb.stats() }),
});

// ══════════════════════════════════════ Roles
def({
  name: 'roles', domain: 'Roles', title: 'List roles',
  description: 'List the penetration testing roles and their duties.',
  params: {},
  run: () => ({ ok: true, roles: ROLES }),
});

def({
  name: 'role_prompt', domain: 'Roles', title: 'Get role prompt',
  description: 'Get the currently effective system prompt for a role, for viewing only. When assigning work, do not copy the full text into the task — just write role: <code> on the first line of the subtask.',
  params: { role: { type: 'string', required: true, desc: 'Role code', enum: ROLES.map((r) => r.code) } },
  run: ({ rolePrompt, args }) => ({ ok: true, role: args.role, content: rolePrompt(args.role) }),
});

def({
  name: 'role_prompt_reset', domain: 'Roles', title: 'Reset role prompt',
  description: 'Restore a role system prompt to the built-in default.',
  params: { role: { type: 'string', desc: 'Role code; omit to reset all' } },
  run: ({ args }) => ({ ok: true, reset: args.role || 'all', note: 'Role prompts follow the built-in version' }),
});

// ══════════════════════════════════════ Evidence ledger
def({
  name: 'evidence_record', domain: 'Ledger', title: 'Record evidence',
  description: 'Record one piece of operational evidence. confidence must be filled in truthfully: claimed (verbal report, must not be taken at face value) / observed (personally verified) / derived (reasoned from observed) / inferred (speculation).',
  params: {
    engagement: { type: 'string', desc: 'Engagement id (omitted = active engagement)' },
    operation: { type: 'string', required: true, desc: 'Operation name, such as nmap_scan' },
    result: { type: 'object', desc: 'Normalized result (part of the hash)' },
    parameters: { type: 'object', desc: 'Call parameters' },
    confidence: { type: 'string', enum: ['claimed', 'observed', 'derived', 'inferred'], desc: 'Confidence (state it truthfully)' },
    authority: { type: 'string', desc: 'tool-output/database-record/screenshot/request-replay/subagent-report/operator-input' },
    limitations: { type: 'array', desc: 'Known limitations' },
    source_agent: { type: 'string', desc: 'Source role' },
  },
  run: ({ ledger, engagement, args }) => ({ ok: true, ...ledger.record({ ...args, engagement }) }),
});

def({
  name: 'evidence_verify', domain: 'Ledger', title: 'Verify evidence',
  description: 'Check whether a subagent report matches the evidence ledger (at hash level). matched=false means the subagent changed its story, exaggerated, or the entry is not in the ledger.',
  params: {
    claimed_ev_id: { type: 'string', required: true, desc: 'Claimed evidence id' },
    operation: { type: 'string', desc: 'Actual operation name' },
    result: { type: 'object', desc: 'Actual result' },
  },
  run: ({ ledger, args }) => ({ ok: true, ...ledger.verify(args) }),
});

def({
  name: 'evidence_upgrade', domain: 'Ledger', title: 'Upgrade evidence',
  description: 'Upgrade claimed / inferred evidence to observed. verified_result is mandatory (the output/data you verified yourself).',
  params: {
    claimed_ev_id: { type: 'string', required: true, desc: 'Evidence id to upgrade' },
    verified_result: { type: 'string', required: true, desc: 'The result you verified yourself' },
  },
  run: ({ ledger, args }) => ({ ok: true, ...ledger.upgrade(args) }),
});

def({
  name: 'evidence_list', domain: 'Ledger', title: 'List evidence',
  description: 'List evidence ledger entries, filterable by operation / confidence. Before reporting, confirm no claimed entries remain un-upgraded.',
  params: {
    confidence: { type: 'string', desc: 'Confidence filter' },
    operation: { type: 'string', desc: 'Operation name filter' },
    limit: { type: 'number', desc: 'Count' },
  },
  run: ({ ledger, engagement, args }) => ({ ok: true, ...ledger.list({ ...args, engagement }) }),
});

def({
  name: 'unverified_count', domain: 'Ledger', title: 'Unverified count',
  description: 'How many claimed/inferred entries on the active engagement are still not closed out. A value > 0 means the report must call out the unverified count.',
  params: {},
  run: ({ ledger, engagement }) => ({ ok: true, ...ledger.unverifiedCount(engagement) }),
});

// ══════════════════════════════════════ Open questions
def({
  name: 'unknown_record', domain: 'Ledger', title: 'Record open question',
  description: 'Record an unresolved operational question (for example "port 22 on this machine may be SSH but no credential has worked yet"). Identical question+domain is deduplicated.',
  params: {
    question: { type: 'string', required: true, desc: 'Question description' },
    domain: { type: 'string', desc: 'Domain, such as network/web/credential' },
    severity: { type: 'string', enum: ['low', 'medium', 'high', 'critical'], desc: 'Severity' },
    recommended_probe: { type: 'string', desc: 'Recommended next probe' },
  },
  run: ({ ledger, engagement, args }) => ({ ok: true, ...ledger.recordUnknown({ ...args, engagement }) }),
});

def({
  name: 'unknown_resolve', domain: 'Ledger', title: 'Close open question',
  description: 'Mark an open question as resolved / contradicted / withdrawn / blocked.',
  params: {
    unk_id: { type: 'string', required: true, desc: 'Open question id' },
    status: { type: 'string', enum: ['resolved', 'contradicted', 'withdrawn', 'blocked'], desc: 'New status' },
    resolution: { type: 'string', desc: 'Conclusion' },
  },
  run: ({ ledger, args }) => ({ ok: true, unknown: ledger.resolveUnknown(args) }),
});

def({
  name: 'unknown_list', domain: 'Ledger', title: 'List open questions',
  description: 'List unresolved operational questions; check the open items before assigning work.',
  params: {
    status: { type: 'string', desc: 'Status filter' },
    openOnly: { type: 'boolean', desc: 'Open only' },
  },
  run: ({ ledger, args }) => ({ ok: true, ...ledger.listUnknown(args) }),
});

export function toolsByDomain() {
  const m = new Map();
  for (const t of TOOLS) {
    if (!m.has(t.domain)) m.set(t.domain, []);
    m.get(t.domain).push(t);
  }
  return m;
}

export { STAGES };

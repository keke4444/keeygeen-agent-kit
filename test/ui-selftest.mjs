// Selftest for the local browser workbench UI (ui/server.mjs + ui/index.html)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FactStore } from '../data/facts.mjs';
import { createWorkbenchServer, buildSkillsIndex, listRules } from '../ui/server.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
let passed = 0;
async function t(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log('  ok  ' + name);
  } catch (e) {
    console.error('FAIL  ' + name + '\n      ' + (e && e.stack ? e.stack : e));
    process.exitCode = 1;
  }
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-ui-selftest-'));
const store = new FactStore(tmpRoot);
const eng = store.openEngagement('UI Test Lab', ['10.0.0.0/24']);
store.setActive(eng.id);
const asset = store.addAsset(eng.id, {
  ip: '10.0.0.5', provenance: 'active', tool: 'nmap', state: 'live', primary_name: 'web01',
  ports: [{ port: 80, service: 'http' }, { port: 443, service: 'https' }],
});
store.addVuln(eng.id, { title: 'Reflected XSS', target: 'http://10.0.0.5', severity: 'medium', status: 'confirmed', evidence: 'GET /search?q=<script>' });
store.addChainStep(eng.id, { stage_code: 'recon', tool: 'nmap -sV 10.0.0.5', result: '80/tcp open http', target: '10.0.0.5' });

const srv = await createWorkbenchServer({ root: tmpRoot, port: 0 });
const getJson = async (p) => {
  const r = await fetch(srv.url + p);
  const body = await r.json().catch(() => ({}));
  return { status: r.status, body };
};

try {
  await t('serves the workbench HTML at /', async () => {
    const r = await fetch(srv.url + '/');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /text\/html/);
    const html = await r.text();
    assert.match(html, /KeeYGeeN Workbench/);
    assert.match(html, /\/api\/overview/);
    assert.match(html, /Agent Runtime Turbo/);
  });

  await t('health and meta endpoints', async () => {
    const h = await getJson('/api/health');
    assert.equal(h.status, 200);
    assert.equal(h.body.ok, true);
    assert.equal(h.body.name, 'keeygeen-workbench');
    const m = await getJson('/api/meta');
    assert.equal(m.status, 200);
    assert.ok(m.body.counts.skills >= 250, 'skills count');
    assert.equal(m.body.counts.tools, 60);
    assert.ok(m.body.counts.rules >= 10, 'rules count');
  });

  await t('engagements and overview expose the live fact base', async () => {
    const e = await getJson('/api/engagements');
    assert.equal(e.status, 200);
    assert.equal(e.body.active, eng.id);
    assert.ok(e.body.list.some((x) => x.id === eng.id && x.name === 'UI Test Lab'));
    const o = await getJson('/api/overview?engagement=' + encodeURIComponent(eng.id));
    assert.equal(o.status, 200);
    assert.equal(o.body.empty, false);
    assert.equal(o.body.stats.assets, 1);
    assert.equal(o.body.stats.vulns, 1);
    assert.equal(o.body.assets[0].ip, asset.ip);
    assert.ok(o.body.assets[0].ports.includes('80/tcp http'));
    assert.equal(o.body.vulns[0].title, 'Reflected XSS');
    assert.equal(o.body.chain[0].tool, 'nmap -sV 10.0.0.5');
  });

  await t('report endpoint renders markdown for the engagement', async () => {
    const r = await getJson('/api/report?engagement=' + encodeURIComponent(eng.id));
    assert.equal(r.status, 200);
    assert.match(r.body.markdown, /UI Test Lab/);
    assert.match(r.body.markdown, /Reflected XSS/);
  });

  await t('skills index, search and document endpoint', async () => {
    assert.ok(buildSkillsIndex().length >= 250);
    const s = await getJson('/api/skills?q=knowledge');
    assert.equal(s.status, 200);
    assert.ok(s.body.total >= 1);
    const hit = s.body.items.find((x) => x.path.endsWith('SKILL.md'));
    const d = await getJson('/api/skill?path=' + encodeURIComponent(hit.path));
    assert.equal(d.status, 200);
    assert.ok(d.body.text.length > 50);
    const trav = await getJson('/api/skill?path=' + encodeURIComponent('../../package.json'));
    assert.ok(trav.status === 400 || trav.status === 404);
  });

  await t('tools and rules endpoints', async () => {
    const tl = await getJson('/api/tools');
    assert.equal(tl.status, 200);
    assert.equal(tl.body.all, 60);
    assert.ok(tl.body.items.some((x) => x.name === 'asset_query'));
    assert.ok(listRules().length >= 10);
    const rl = await getJson('/api/rules');
    assert.equal(rl.status, 200);
    assert.ok(rl.body.items.some((x) => x.name === 'unrestricted'));
    const rd = await getJson('/api/rule?name=unrestricted');
    assert.equal(rd.status, 200);
    assert.ok(rd.body.text.length > 1000);
    const bad = await getJson('/api/rule?name=../package');
    assert.equal(bad.status, 400);
  });

  await t('turbo status and benchmark endpoints', async () => {
    const tst = await getJson('/api/turbo');
    assert.equal(tst.status, 200);
    assert.equal(typeof tst.body.pi, 'object');
    assert.equal(typeof tst.body.codex, 'object');
    assert.ok(Array.isArray(tst.body.benchmarks));
    assert.ok(tst.body.benchmarks.includes('codex-vs-pi-2026-12-21.md'));
    const b = await getJson('/api/benchmark?name=codex-vs-pi-2026-12-21.md');
    assert.equal(b.status, 200);
    assert.match(b.body.text, /Pi/);
  });

  await t('unknown routes and methods are rejected', async () => {
    const nf = await getJson('/api/nope');
    assert.equal(nf.status, 404);
    const post = await fetch(srv.url + '/api/overview', { method: 'POST' });
    assert.equal(post.status, 405);
  });
} finally {
  await srv.close();
  try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch { /* ignore */ }
}

console.log(`\n${passed} UI checks passed`);
if (process.exitCode) process.exit(process.exitCode);

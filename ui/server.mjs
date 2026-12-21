#!/usr/bin/env node
/**
 * KeeYGeeN Workbench — local browser workbench UI server.
 * Zero dependencies. Binds to 127.0.0.1 by default.
 *
 * Usage: node ui/server.mjs [--root <data-root>] [--port 8787] [--no-open]
 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { FactStore } from '../data/facts.mjs';
import { ToolRunner, TOOLS, toolsByDomain } from '../data/runner.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '..');
export const SKILLS_DIR = path.join(ROOT, 'skills');
export const RULES_DIR = path.join(ROOT, 'rules');
export const TURBO_DIR = path.join(ROOT, 'turbo');
const VERSION = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version; }
  catch { return '0.0.0'; }
})();

function parseFrontmatter(text) {
  if (!text.startsWith('---')) return {};
  const end = text.indexOf('\n---', 3);
  if (end < 0) return {};
  const out = {};
  for (const line of text.slice(3, end).split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z0-9_-]+)\s*:\s*(.*?)\s*$/);
    if (!m) continue;
    let v = m[2];
    if (v.length >= 2 && v[0] === v[v.length - 1] && (v[0] === '"' || v[0] === "'")) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  return out;
}

function walkFiles(dir, predicate, acc = []) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return acc; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walkFiles(full, predicate, acc);
    else if (predicate(full, e.name)) acc.push(full);
  }
  return acc;
}

export function buildSkillsIndex() {
  const files = walkFiles(SKILLS_DIR, (_p, name) => name.toLowerCase() === 'skill.md');
  const items = [];
  for (const file of files) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');
    const parts = rel.split('/');
    let text = '';
    try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
    const fm = parseFrontmatter(text);
    items.push({
      name: fm.name || parts[parts.length - 2] || parts[0],
      description: (fm.description || '').replace(/\s+/g, ' ').slice(0, 320),
      group: parts.length > 2 ? parts[1] : 'root',
      path: rel,
      size: text.length,
    });
  }
  return items.sort((a, b) => (a.group + '/' + a.name).localeCompare(b.group + '/' + b.name));
}

export function listRules() {
  let entries = [];
  try { entries = fs.readdirSync(RULES_DIR, { withFileTypes: true }); } catch { return []; }
  return entries.filter((e) => e.isFile() && e.name.endsWith('.md')).map((e) => {
    const p = path.join(RULES_DIR, e.name);
    let firstHeading = '';
    let size = 0;
    try {
      const text = fs.readFileSync(p, 'utf8');
      size = text.length;
      const m = text.match(/^#\s+(.+)$/m);
      firstHeading = m ? m[1].trim() : '';
    } catch { /* ignore */ }
    return { name: e.name.replace(/\.md$/, ''), file: e.name, title: firstHeading || e.name, size };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

export function turboStatus() {
  const home = os.homedir();
  const exists = (p) => { try { return fs.existsSync(p); } catch { return false; } };
  const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };
  const piDir = process.env.PI_CODING_AGENT_DIR
    ? path.resolve(process.env.PI_CODING_AGENT_DIR)
    : path.join(home, '.pi', 'agent');
  const codexHome = process.env.CODEX_HOME ? path.resolve(process.env.CODEX_HOME) : path.join(home, '.codex');
  let curatedCount = 0;
  try { curatedCount = fs.readdirSync(path.join(piDir, 'skills-curated')).length; } catch { /* ignore */ }
  let codexProtocol = false;
  try {
    const cfg = fs.readFileSync(path.join(codexHome, 'config.toml'), 'utf8');
    codexProtocol = cfg.includes('codex-turbo-instructions.md');
  } catch { /* ignore */ }
  let benchmarks = [];
  const bdir = path.join(TURBO_DIR, 'benchmark');
  try { benchmarks = fs.readdirSync(bdir).filter((f) => f.endsWith('.md')).sort(); } catch { /* ignore */ }
  return {
    pi: {
      config: exists(path.join(piDir, 'pi-turbo.json')),
      configData: readJson(path.join(piDir, 'pi-turbo.json')),
      extension: exists(path.join(piDir, 'extensions', 'pi-turbo', 'index.js')),
      curated_skills: curatedCount,
      rule_bridge: exists(path.join(piDir, 'extensions', 'purge-system-prompt.js')),
    },
    codex: {
      state: exists(path.join(codexHome, 'codex-turbo-state.json')),
      protocol_enabled: codexProtocol,
      instructions_copy: exists(path.join(codexHome, 'codex-turbo-instructions.md')),
      config: exists(path.join(codexHome, 'config.toml')),
    },
    benchmarks,
  };
}

function json(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function safeInside(baseDir, relPath) {
  const abs = path.resolve(baseDir, relPath);
  const base = path.resolve(baseDir) + path.sep;
  return abs.startsWith(base) ? abs : null;
}

export function createWorkbenchServer({ root, port = 8787, host = '127.0.0.1' } = {}) {
  const dataRoot = root || process.env.PURGE_ROOT || path.join(os.homedir(), '.purge');
  const store = new FactStore(dataRoot);
  const skills = buildSkillsIndex();
  const rules = listRules();
  const indexHtml = fs.readFileSync(path.join(HERE, 'index.html'), 'utf8');

  const handler = (req, res) => {
    try {
      const u = new URL(req.url || '/', 'http://127.0.0.1');
      const p = u.pathname;
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        return json(res, 405, { error: 'method not allowed' });
      }
      if (p === '/' || p === '/index.html') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(indexHtml);
        return;
      }
      if (p === '/api/health') {
        return json(res, 200, { ok: true, name: 'keeygeen-workbench', version: VERSION, data_root: dataRoot });
      }
      if (p === '/api/meta') {
        return json(res, 200, {
          name: 'KeeYGeeN Workbench',
          version: VERSION,
          data_root: dataRoot,
          counts: { skills: skills.length, rules: rules.length, tools: TOOLS.length },
          domains: Object.keys(toolsByDomain()),
        });
      }
      if (p === '/api/engagements') {
        let active = null;
        try { active = store.getActive(); } catch { /* ignore */ }
        return json(res, 200, { active, list: store.listEngagements() });
      }
      if (p === '/api/overview') {
        const list = store.listEngagements();
        if (!list.length) return json(res, 200, { empty: true, engagements: [] });
        const want = u.searchParams.get('engagement') || '';
        const id = store.resolve(want || undefined);
        const stats = store.stats(id);
        const assets = store.listAssets(id, { limit: 300 });
        const vulns = store.listVulns(id);
        const chain = store.listChain(id);
        return json(res, 200, {
          empty: false,
          engagement: stats.engagement,
          id,
          stats,
          assets: assets.items,
          assets_total: assets.total,
          vulns: vulns.items,
          chain: chain.items,
        });
      }
      if (p === '/api/report') {
        const want = u.searchParams.get('engagement') || '';
        const id = store.resolve(want || undefined);
        const r = store.report(id);
        return json(res, 200, { id, markdown: r.markdown || '', total: r.total ?? null });
      }
      if (p === '/api/skills') {
        const q = (u.searchParams.get('q') || '').trim().toLowerCase();
        const group = (u.searchParams.get('group') || '').trim();
        let items = skills;
        if (group) items = items.filter((s) => s.group === group);
        if (q) items = items.filter((s) => (s.name + ' ' + s.description + ' ' + s.group).toLowerCase().includes(q));
        return json(res, 200, { total: items.length, all: skills.length, groups: [...new Set(skills.map((s) => s.group))].sort(), items: items.slice(0, 400) });
      }
      if (p === '/api/skill') {
        const rel = (u.searchParams.get('path') || '').replace(/\\/g, '/');
        if (!rel.endsWith('.md')) return json(res, 400, { error: 'path must be a markdown skill file' });
        if (!rel.startsWith('skills/')) return json(res, 400, { error: 'path must be under skills/' });
        const abs = safeInside(ROOT, rel);
        if (!abs || !abs.startsWith(path.resolve(SKILLS_DIR) + path.sep) || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
          return json(res, 404, { error: 'skill not found' });
        }
        const text = fs.readFileSync(abs, 'utf8');
        return json(res, 200, { path: rel.replace(/\\/g, '/'), text: text.slice(0, 200000), truncated: text.length > 200000 });
      }
      if (p === '/api/tools') {
        const q = (u.searchParams.get('q') || '').trim().toLowerCase();
        const runner = new ToolRunner({ dataRoot });
        let items = runner.listTools();
        if (q) items = items.filter((t) => (t.name + ' ' + t.title + ' ' + t.description + ' ' + t.domain).toLowerCase().includes(q));
        return json(res, 200, { total: items.length, all: TOOLS.length, domains: Object.keys(toolsByDomain()), items });
      }
      if (p === '/api/rules') {
        return json(res, 200, { total: rules.length, items: rules });
      }
      if (p === '/api/rule') {
        const name = u.searchParams.get('name') || '';
        if (!/^[a-z0-9._-]+$/i.test(name)) return json(res, 400, { error: 'invalid rule name' });
        const abs = safeInside(RULES_DIR, name + '.md');
        if (!abs || !fs.existsSync(abs)) return json(res, 404, { error: 'rule not found' });
        const text = fs.readFileSync(abs, 'utf8');
        return json(res, 200, { name, text: text.slice(0, 200000), truncated: text.length > 200000 });
      }
      if (p === '/api/turbo') {
        return json(res, 200, { ...turboStatus(), data_root: dataRoot });
      }
      if (p === '/api/benchmark') {
        const name = u.searchParams.get('name') || '';
        if (!/^[a-z0-9._-]+$/i.test(name)) return json(res, 400, { error: 'invalid benchmark name' });
        const abs = safeInside(path.join(TURBO_DIR, 'benchmark'), name);
        if (!abs || !fs.existsSync(abs)) return json(res, 404, { error: 'benchmark not found' });
        return json(res, 200, { name, text: fs.readFileSync(abs, 'utf8') });
      }
      return json(res, 404, { error: 'not found' });
    } catch (e) {
      return json(res, 400, { error: e && e.message ? e.message : String(e) });
    }
  };

  const server = http.createServer(handler);
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      const addr = server.address();
      const actualPort = typeof addr === 'object' && addr ? addr.port : port;
      resolve({
        server,
        port: actualPort,
        url: `http://${host}:${actualPort}`,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}

function openBrowser(url) {
  try {
    const cmd = process.platform === 'win32' ? 'cmd' : process.platform === 'darwin' ? 'open' : 'xdg-open';
    const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
    child.unref();
  } catch { /* ignore */ }
}

export async function startWorkbench({ root, port = 8787, noOpen = false, host = '127.0.0.1' } = {}) {
  const s = await createWorkbenchServer({ root, port, host });
  console.log(`KeeYGeeN Workbench v${VERSION}`);
  console.log(`  URL:       ${s.url}`);
  console.log(`  Data root: ${root || process.env.PURGE_ROOT || path.join(os.homedir(), '.purge')}`);
  console.log('  Press Ctrl+C to stop.');
  if (!noOpen) openBrowser(s.url);
  const stop = async () => { try { await s.close(); } catch { /* ignore */ } process.exit(0); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  return s;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2);
  const opt = (name, dflt) => {
    const i = args.indexOf(name);
    return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : dflt;
  };
  const root = opt('--root', process.env.PURGE_ROOT || path.join(os.homedir(), '.purge'));
  const port = Number(opt('--port', '8787')) || 8787;
  const noOpen = args.includes('--no-open');
  startWorkbench({ root, port, noOpen }).catch((e) => {
    console.error(`[workbench] ${e.message}`);
    process.exit(1);
  });
}

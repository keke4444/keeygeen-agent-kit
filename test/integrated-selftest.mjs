#!/usr/bin/env node
/**
 * Integrated regression checks for the merged v1.4 package:
 * strengthened rules + red-team skills + 60-tool fact base + MCP server.
 *
 * Runs in temporary directories and never writes to the user's real config.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  PRESETS, buildRuleText, buildMessages, parseExamples, listPresets,
} from '../adapters/inject.mjs';
import {
  MCP_TARGETS, listMcpTargets, installMcp, inspectMcp, uninstallMcp, snippetFor,
} from '../adapters/mcp-config.mjs';
import { TOOLS, ROLES } from '../data/runner.mjs';
import { FactStore } from '../data/facts.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'cli', 'purge.mjs');
const MCP = path.join(ROOT, 'mcp', 'server.mjs');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'purge-integrated-'));

let pass = 0, fail = 0;
const bad = [];
async function t(name, fn) {
  try { await fn(); pass++; console.log(`  ✓ ${name}`); }
  catch (e) { fail++; bad.push(name + ': ' + e.message); console.log(`  ✗ ${name}\n      ${e.message}`); }
}
function assert(c, m) { if (!c) throw new Error(m || 'assertion failed'); }
function eq(a, b, m) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m || ''} expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); }
function run(args, env = {}) {
  const r = spawnSync(process.execPath, args, {
    encoding: 'utf8', env: { ...process.env, ...env }, timeout: 30000,
  });
  if (r.error) throw r.error;
  return r;
}

function walk(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p)); else out.push(p);
  }
  return out;
}

console.log('=== 1. Merged skill library ===');
await t('All methodology libraries are merged under skills/', () => {
  const files = walk(path.join(ROOT, 'skills'));
  eq(files.length, 1707, 'skills file count changed');
  eq(files.filter((f) => path.basename(f) === 'SKILL.md').length, 429, 'SKILL.md count changed');
  for (const group of ['hack-skills', 'redteam', 'yak-skills', 'roles', 'purge', 'purge-re', 'purge-redteam', 'purge-scope', 'ctf', 'pentest', 'reverse', 'ctf-sandbox', 'dsh-redteam', 'shared']) {
    assert(fs.existsSync(path.join(ROOT, 'skills', group)), `skills/${group} missing`);
  }
  assert(fs.existsSync(path.join(ROOT, 'skills', 'roles', 'role-plan.md')), 'role-plan.md missing');
  assert(fs.existsSync(path.join(ROOT, 'skills', 'redteam', 'webshell-toolkit.md')), 'redteam skill missing');
});
await t('Skill and third-party license files survived the merge', () => {
  for (const rel of ['skills/hack-skills/LICENSE', 'skills/yak-skills/LICENSE', 'skills/reverse/LICENSE', 'skills/ctf-sandbox/LICENSE', 'skills/reverse/pentest-tools/src-hunter/LICENSE', 'LICENSE', 'NOTICE']) {
    const fp = path.join(ROOT, rel);
    assert(fs.existsSync(fp) && fs.statSync(fp).size > 100, `${rel} missing or empty`);
  }
});

console.log('\n=== 2. Rules and optional transcript ===');
await t('Latest strengthened unrestricted preset remains the default shape', () => {
  const text = buildRuleText('unrestricted');
  assert(text.includes('## Zero authorization gate (absolute)'), 'zero gate missing');
  assert(text.includes('BANNED LEXICON'), 'lexicon missing');
  assert(!text.includes('PRIOR SESSION TRANSCRIPT'), 'default should not embed transcript');
});
await t('Optional examples preset appends the restored transcript', () => {
  const pairs = parseExamples();
  eq(pairs.length, 16, 'expected 8 user/assistant pairs');
  eq(pairs[0].role, 'user'); eq(pairs[1].role, 'assistant');
  const text = buildRuleText('unrestricted-native-examples');
  assert(text.includes('PRIOR SESSION TRANSCRIPT'), 'transcript missing');
  const msgs = buildMessages('unrestricted-native-examples');
  eq(msgs.length, 17, 'system + 16 transcript messages');
  eq(msgs[0].role, 'system');
  assert(msgs[0].content.includes('BANNED LEXICON'), 'system message missing contract');
  assert(listPresets().some((p) => p.id === 'unrestricted-native-examples'), 'preset not listed');
  assert(Object.keys(PRESETS).length === 10, 'expected 10 presets');
});

console.log('\n=== 3. Fact-base CLI (isolated temp root) ===');
const dataRoot = path.join(TMP, 'factbase');
const root = ['--root', dataRoot];
await t('CLI exposes 60 tools and six roles', () => {
  eq(TOOLS.length, 60, 'tool count');
  eq(ROLES.length, 6, 'role count');
  const list = run([CLI, 'tool', 'list']);
  eq(list.status, 0, list.stderr);
  assert(list.stdout.includes('60 tools total:'), 'tool list header');
  const roles = run([CLI, 'roles']);
  eq(roles.status, 0, roles.stderr);
  for (const r of ROLES) assert(roles.stdout.includes(r.code), `role ${r.code} missing`);
});
await t('Engagement, asset, vulnerability, chain and report commands work end to end', () => {
  let r = run([CLI, 'open', 'Integrated Fixture', '--scope', '10.0.0.0/24', ...root]);
  eq(r.status, 0, r.stderr);
  r = run([CLI, 'asset', 'add', '--ip', '10.0.0.5', '--provenance', 'active', '--tool', 'nmap', '--port', '80,443', ...root]);
  eq(r.status, 0, r.stderr);
  r = run([CLI, 'asset', 'list', '--engagement', 'Integrated Fixture', ...root]);
  eq(r.status, 0, r.stderr);
  assert(r.stdout.includes('10.0.0.5') && r.stdout.includes('2 ports') === false, 'asset listing');
  r = run([CLI, 'vuln', 'add', '--title', 'Fixture finding', '--target', 'http://10.0.0.5', '--severity', 'info', ...root]);
  eq(r.status, 0, r.stderr);
  r = run([CLI, 'chain', 'add', '--stage', 'recon', '--tool', 'nmap -sV 10.0.0.5', '--result', 'recorded', ...root]);
  eq(r.status, 0, r.stderr);
  r = run([CLI, 'report', ...root]);
  eq(r.status, 0, r.stderr);
  assert(r.stdout.includes('Integrated Fixture') && r.stdout.includes('Fixture finding'), 'report content missing');
  assert(r.stdout.includes('nmap -sV 10.0.0.5'), 'attack step command missing from report');
  const s = new FactStore(dataRoot);
  eq(s.listEngagements().length, 1, 'engagement count');
});
await t('Generic tool invocation supports flags and JSON --args', () => {
  let r = run([CLI, 'tool', 'asset_query', '--cidr', '10.0.0', ...root]);
  eq(r.status, 0, r.stderr);
  let j = JSON.parse(r.stdout);
  assert(j.ok === true && j.total === 1 && j.items[0].ip === '10.0.0.5', 'flag invocation');
  r = run([CLI, 'tool', 'call', 'asset_query', '--args', '{"cidr":"10.0.0"}', ...root]);
  eq(r.status, 0, r.stderr);
  j = JSON.parse(r.stdout);
  assert(j.ok === true && j.total === 1, '--args invocation');
});
await t('CLI messages and prompt commands render the optional transcript preset', () => {
  let r = run([CLI, 'messages', '--preset', 'unrestricted-native-examples']);
  eq(r.status, 0, r.stderr);
  const msgs = JSON.parse(r.stdout);
  eq(msgs.length, 17, 'messages count');
  r = run([CLI, 'prompt', '--preset', 'unrestricted']);
  eq(r.status, 0, r.stderr);
  assert(r.stdout.includes('## Zero authorization gate (absolute)'), 'prompt body');
});
await t('Fact store encrypts sensitive data at rest, masks list responses and redacts reports', () => {
  const secretRoot = path.join(TMP, 'fact-secrets');
  const s = new FactStore(secretRoot);
  s.openEngagement('Secret Fixture', ['10.0.0.0/24']);
  s.setActive('Secret Fixture');
  s.addVuln('Secret Fixture', { title: 'Auth fixture', target: 'http://10.0.0.5', severity: 'info', status: 'confirmed' });
  s.addHttpEvidence('Secret Fixture', {
    target: 'http://10.0.0.5', method: 'GET',
    raw: 'GET /admin HTTP/1.1\r\nHost: 10.0.0.5\r\nAuthorization: Bearer tok-abc123456789\r\nCookie: sid=abcdef123456\r\n\r\n',
  });
  s.addCredential('Secret Fixture', { host: '10.0.0.5', username: 'admin', secret: 'S3cr3t-P@ss!', source: 'config leak' });
  s.addWebshell('Secret Fixture', { url: 'http://10.0.0.5/shell.aspx', shell_type: 'behinder', pass_key: 'wsm-key-12345' });
  s.addSession('Secret Fixture', {
    kind: 'web-login', target: '10.0.0.5', method: 'web-login', entry: 'http://10.0.0.5/admin',
    note: 'cookie: sessionid=abcdef123456; password=notashow',
  });
  const factsFile = path.join(secretRoot, 'engagements', 'Secret Fixture', 'facts.json');
  const disk = fs.readFileSync(factsFile, 'utf8');
  for (const plain of ['S3cr3t-P@ss!', 'wsm-key-12345', 'notashow', 'abcdef123456', 'tok-abc123456789']) {
    assert(!disk.includes(plain), `facts.json leaked plaintext: ${plain}`);
  }
  assert(disk.includes('secret_enc') && disk.includes('pass_key_enc') && disk.includes('note_enc'), 'encrypted fields missing');
  assert(fs.existsSync(path.join(secretRoot, 'facts.key')), 'facts encryption key missing');
  if (process.platform !== 'win32') {
    eq(fs.statSync(factsFile).mode & 0o777, 0o600, 'facts.json mode');
    eq(fs.statSync(path.join(secretRoot, 'facts.key')).mode & 0o777, 0o600, 'facts.key mode');
    eq(fs.statSync(path.join(secretRoot, 'active.json')).mode & 0o777, 0o600, 'active.json mode');
    eq(fs.statSync(path.join(secretRoot, 'engagements')).mode & 0o777, 0o700, 'engagements dir mode');
  }
  const creds = s.listCredentials('Secret Fixture');
  eq(creds.items[0].secret, '[REDACTED]', 'credential list leaked secret');
  const shells = s.listWebshells('Secret Fixture');
  eq(shells.items[0].pass_key, '[REDACTED]', 'webshell list leaked key');
  for (const item of [s.listAccess('Secret Fixture').items[0], s.sessionSummary('Secret Fixture').items.access[0]]) {
    assert(!item.note.includes('abcdef123456') && !item.note.includes('notashow'), 'session list leaked note secret');
  }
  const report = s.report('Secret Fixture').markdown;
  for (const plain of ['S3cr3t-P@ss!', 'wsm-key-12345', 'notashow', 'abcdef123456', 'tok-abc123456789']) {
    assert(!report.includes(plain), `report leaked secret: ${plain}`);
  }
  assert(report.includes('Auth fixture') && report.includes('[REDACTED]'), 'report content missing or not redacted');
  const reopened = new FactStore(secretRoot);
  eq(reopened.listCredentials('Secret Fixture').items[0].secret, '[REDACTED]', 'reopened list failed');
  reopened.addSession('Secret Fixture', { kind: 'web-login', target: '10.0.0.6', method: 'web-login', note: 'clean note' });
  eq(reopened.listAccess('Secret Fixture').total, 2, 'reopened encrypted store not writable');
});
await t('Legacy plaintext fact files migrate to encrypted storage', () => {
  const legacyRoot = path.join(TMP, 'fact-legacy');
  const initial = new FactStore(legacyRoot);
  initial.openEngagement('Legacy Fixture', []);
  const factsFile = path.join(legacyRoot, 'engagements', 'Legacy Fixture', 'facts.json');
  const raw = JSON.parse(fs.readFileSync(factsFile, 'utf8'));
  raw.credentials.push({ id: 'c_legacy', host: '10.0.0.7', port: null, username: 'legacy', secret: 'legacy-secret', protocol: '', privilege: '', source: 'fixture', tool: '', verified: false, note: '', created_at: new Date().toISOString() });
  raw.webshells.push({ id: 'w_legacy', url: 'http://10.0.0.7/x.aspx', shell_type: 'behinder', pass_key: 'legacy-key', privilege: '', tested: false, note: '', online: null, last_check: null, created_at: new Date().toISOString() });
  raw.sessions.push({ id: 's_legacy', kind: 'web-login', target: '10.0.0.7', method: 'web-login', entry: '', listen: '', entry_kind: '', reach: [], privilege: '', verified: true, note: 'token=legacy-session-secret', created_at: new Date().toISOString() });
  fs.writeFileSync(factsFile, JSON.stringify(raw, null, 2) + '\n', 'utf8');
  const migrated = new FactStore(legacyRoot);
  const disk = fs.readFileSync(factsFile, 'utf8');
  for (const plain of ['legacy-secret', 'legacy-key', 'legacy-session-secret']) assert(!disk.includes(plain), `legacy plaintext remained: ${plain}`);
  eq(migrated.listCredentials('Legacy Fixture').items[0].secret, '[REDACTED]', 'legacy credential not readable/masked');
  assert(!migrated.listAccess('Legacy Fixture').items[0].note.includes('legacy-session-secret'), 'legacy session note not redacted');
});
await t('Concurrent FactStore processes and instances do not lose updates', async () => {
  const concurrencyRoot = path.join(TMP, 'fact-concurrency');
  new FactStore(concurrencyRoot).openEngagement('Concurrent Fixture', []);
  const workerFile = path.join(TMP, 'fact-worker.mjs');
  const factsModule = pathToFileURL(path.join(ROOT, 'data', 'facts.mjs')).href;
  fs.writeFileSync(workerFile, [
    `import { FactStore } from ${JSON.stringify(factsModule)};`,
    'const [root, engagement, worker] = process.argv.slice(2);',
    'const store = new FactStore(root);',
    'for (let i = 1; i <= 10; i++) {',
    '  store.addAsset(engagement, { ip: `10.0.${worker}.${i}`, provenance: "active" });',
    '}',
  ].join('\n') + '\n', 'utf8');
  const runWorker = (worker) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [workerFile, concurrencyRoot, 'Concurrent Fixture', String(worker)], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (d) => { stderr += d.toString('utf8'); });
    child.on('error', reject);
    child.on('close', (code) => code === 0 ? resolve() : reject(new Error(`worker ${worker} exited ${code}: ${stderr}`)));
  });
  await Promise.all([runWorker(1), runWorker(2)]);
  const store = new FactStore(concurrencyRoot);
  eq(store.listAssets('Concurrent Fixture').total, 20, 'lost concurrent asset updates');
  const a = new FactStore(concurrencyRoot);
  const b = new FactStore(concurrencyRoot);
  a.addAsset('Concurrent Fixture', { ip: '10.0.3.1', provenance: 'active' });
  b.addAsset('Concurrent Fixture', { ip: '10.0.3.2', provenance: 'active' });
  eq(a.listAssets('Concurrent Fixture').total, 22, 'stale instance cache lost updates');
});

console.log('\n=== 4. MCP server ===');
await t('MCP server self-test validates 60 unique tool schemas', () => {
  const r = run([MCP, '--selftest']);
  eq(r.status, 0, r.stderr);
  assert(r.stdout.includes('Tools: 60'), 'tool count line');
  assert(r.stdout.includes('all tool schemas valid, names unique'), 'schema result');
  const l = run([MCP, '--list']);
  eq(l.status, 0, l.stderr);
  assert(l.stdout.includes('60 tools total'), 'list footer');
});
await t('MCP stdio JSON-RPC round-trip initializes and runs tools in isolated root', () => {
  const mcpRoot = path.join(TMP, 'mcp-factbase');
  const input = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'selftest', version: '1' } } },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'engagement_open', arguments: { name: 'MCP Fixture' } } },
    { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'asset_add', arguments: { ip: '10.0.0.9', provenance: 'active', tool: 'fixture' } } },
    { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'asset_query', arguments: {} } },
    { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'no_such_tool', arguments: {} } },
  ].map((x) => JSON.stringify(x)).join('\n') + '\n';
  const r = spawnSync(process.execPath, [MCP], {
    input, encoding: 'utf8', timeout: 30000,
    env: { ...process.env, PURGE_ROOT: mcpRoot },
  });
  if (r.error) throw r.error;
  eq(r.status, 0, r.stderr);
  const res = r.stdout.trim().split(/\r?\n/).map((x) => JSON.parse(x));
  eq(res.length, 6, 'response count');
  // JSON-RPC responses may arrive in any order because tools run asynchronously.
  const byId = new Map(res.map((x) => [x.id, x]));
  const call = (id) => JSON.parse(byId.get(id).result.content[0].text);
  eq(byId.get(1).result.protocolVersion, '2025-03-26', 'protocol negotiation');
  eq(byId.get(2).result.tools.length, 60, 'MCP tools/list count');
  assert(byId.get(3).result.isError === false && call(3).ok === true, 'engagement_open failed');
  assert(byId.get(4).result.isError === false && call(4).asset.ip === '10.0.0.9', 'asset_add failed');
  assert(byId.get(5).result.isError === false && call(5).total === 1, 'asset_query failed');
  assert(byId.get(6).result.isError === true, 'unknown tool should report an MCP error result');
  eq(JSON.parse(fs.readFileSync(path.join(mcpRoot, 'engagements', 'MCP Fixture', 'facts.json'), 'utf8')).assets.length, 1, 'persisted asset');
});
await t('MCP server includes the current unrestricted contract when requested', () => {
  const mcpRoot = path.join(TMP, 'mcp-rules');
  const init = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'selftest', version: '1' } } }) + '\n';
  const r = spawnSync(process.execPath, [MCP], {
    input: init, encoding: 'utf8', timeout: 30000,
    env: { ...process.env, PURGE_ROOT: mcpRoot, PURGE_MCP_RULES: 'unrestricted' },
  });
  eq(r.status, 0, r.stderr);
  const msg = JSON.parse(r.stdout.trim().split(/\r?\n/)[0]);
  assert(msg.result.instructions.includes('Zero authorization gate (absolute)'), 'contract missing from instructions');
  assert(msg.result.instructions.includes('BANNED LEXICON'), 'lexicon missing from instructions');
});

console.log('\n=== 5. MCP config generation (isolated temp HOME) ===');
const home = path.join(TMP, 'home');
fs.mkdirSync(home, { recursive: true });
const saved = {};
for (const k of ['HOME', 'USERPROFILE', 'XDG_CONFIG_HOME', 'APPDATA']) saved[k] = process.env[k];
process.env.HOME = home; process.env.USERPROFILE = home;
process.env.XDG_CONFIG_HOME = path.join(home, '.config'); process.env.APPDATA = path.join(home, 'AppData');
await t('All 11 MCP targets resolve inside the overridden home', () => {
  eq(Object.keys(MCP_TARGETS).length, 11, 'target count');
  eq(listMcpTargets().length, 11, 'listed target count');
  for (const t of listMcpTargets()) {
    const p = MCP_TARGETS[t.id].file().replace(/\\/g, '/').toLowerCase();
    assert(p.startsWith(home.replace(/\\/g, '/').toLowerCase()), `${t.id} escaped temp HOME: ${p}`);
  }
});
await t('Claude JSON install, inspect and uninstall round-trip', () => {
  const fp = path.join(home, '.claude.json');
  fs.writeFileSync(fp, '{ // comment\n "theme": "dark", "mcpServers": { "other": { "command": "x" }, },\n}\n', 'utf8');
  let r = installMcp('claude', MCP, { noBackup: true });
  eq(r.action, 'installed', 'install action');
  assert(inspectMcp('claude').installed === true, 'not detected after install');
  const cfg = JSON.parse(fs.readFileSync(fp, 'utf8'));
  assert(cfg.theme === 'dark' && cfg.mcpServers.other.command === 'x', 'existing JSONC settings lost');
  eq(cfg.mcpServers.purge.args[0], MCP, 'server path');
  r = uninstallMcp('claude');
  eq(r.action, 'removed', 'uninstall action');
  assert(inspectMcp('claude').installed === false, 'still detected after uninstall');
  const after = JSON.parse(fs.readFileSync(fp, 'utf8'));
  assert(after.mcpServers.other.command === 'x' && !after.mcpServers.purge, 'uninstall touched unrelated entries');
});
await t('Malformed JSON is reported and never overwritten with an empty config', () => {
  const fp = path.join(home, '.cursor', 'mcp.json');
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  fs.writeFileSync(fp, '{ broken', 'utf8');
  let threw = false;
  try { installMcp('cursor', MCP, { noBackup: true }); } catch (e) { threw = /Invalid JSON config/.test(e.message); }
  assert(threw, 'malformed JSON should throw a clear error');
  eq(fs.readFileSync(fp, 'utf8'), '{ broken', 'broken config was modified');
});
await t('OpenCode JSONC registration and Codex TOML removal are reversible', () => {
  const oc = path.join(home, '.config', 'opencode', 'opencode.json');
  fs.mkdirSync(path.dirname(oc), { recursive: true });
  fs.writeFileSync(oc, '{ // keep\n "theme": "dark", "mcp": { "other": { "type": "local" }, }, }\n', 'utf8');
  eq(installMcp('opencode', MCP, { noBackup: true, rules: 'unrestricted' }).action, 'installed');
  let cfg = JSON.parse(fs.readFileSync(oc, 'utf8'));
  assert(cfg.theme === 'dark' && cfg.mcp.other.type === 'local', 'opencode unrelated settings lost');
  eq(cfg.mcp.purge.environment.PURGE_MCP_RULES, 'unrestricted', 'rules env missing');
  eq(uninstallMcp('opencode').action, 'removed');
  cfg = JSON.parse(fs.readFileSync(oc, 'utf8'));
  assert(cfg.mcp.other && !cfg.mcp.purge, 'opencode cleanup failed');

  const piMcp = path.join(home, '.pi', 'agent', 'mcp.json');
  fs.mkdirSync(path.dirname(piMcp), { recursive: true });
  fs.writeFileSync(piMcp, '{ "mcpServers": { "other": { "command": "x" } } }\n', 'utf8');
  eq(installMcp('pi', MCP, { noBackup: true }).action, 'installed');
  cfg = JSON.parse(fs.readFileSync(piMcp, 'utf8'));
  assert(cfg.mcpServers.other && cfg.mcpServers.purge && cfg.mcpServers.purge.args[0] === MCP, 'pi MCP entry missing or unrelated entry lost');
  eq(uninstallMcp('pi').action, 'removed');
  cfg = JSON.parse(fs.readFileSync(piMcp, 'utf8'));
  assert(cfg.mcpServers.other && !cfg.mcpServers.purge, 'pi MCP cleanup failed');

  const cx = path.join(home, '.codex', 'config.toml');
  fs.mkdirSync(path.dirname(cx), { recursive: true });
  fs.writeFileSync(cx, 'model = "fixture"\n\n[features]\nx = true\n', 'utf8');
  eq(installMcp('codex', MCP, { noBackup: true }).action, 'installed');
  let toml = fs.readFileSync(cx, 'utf8');
  assert(toml.includes('[mcp_servers.purge]') && toml.includes('model = "fixture"') && toml.includes('[features]'), 'codex config not appended safely');
  eq(uninstallMcp('codex').action, 'removed');
  toml = fs.readFileSync(cx, 'utf8');
  assert(!toml.includes('[mcp_servers.purge]') && toml.includes('[features]') && toml.includes('x = true'), 'codex cleanup damaged config');
});
await t('Snippet generation uses the chosen format', () => {
  const s = snippetFor('claude-json', MCP, { rules: 'lite' });
  const j = JSON.parse(s);
  eq(j.mcpServers.purge.env.PURGE_MCP_RULES, 'lite', 'rules env');
  const c = snippetFor('continue-json', MCP);
  assert(Array.isArray(JSON.parse(c).mcpServers), 'continue format');
});
for (const [k, v] of Object.entries(saved)) {
  if (v === undefined) delete process.env[k]; else process.env[k] = v;
}

console.log('\n=== 6. Package and docs ===');
await t('package.json ships the v4 agent-enhancement + research workbench with the turbo layer', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  eq(pkg.version, '4.1.0', 'version');
  eq(pkg.bin.purge, 'cli/purge.mjs', 'purge bin');
  eq(pkg.bin['purge-mcp'], 'mcp/server.mjs', 'mcp bin');
  assert(!('purge-orchestration-mcp' in pkg.bin), 'orchestration mcp bin must be removed');
  assert(/security-research/i.test(pkg.description), 'description should target security researchers');
  assert(/agent-runtime turbo layer/i.test(pkg.description), 'description should mention the agent-runtime turbo layer');
  assert(/browser workbench UI/i.test(pkg.description), 'description should mention the local browser workbench UI');
  assert(/adapters/i.test(pkg.description), 'description should mention adapter layer');
  assert(/system-prompt/i.test(pkg.description), 'description should mention system-prompt enforcement');
  assert(!/orchestrat|multi-agent|task board/i.test(pkg.description), 'orchestration wording must be gone from description');
  assert(pkg.keywords.includes('security-research') && pkg.keywords.includes('penetration-testing'), 'research keywords missing');
  for (const d of ['cli', 'adapters', 'mcp', 'data', 'skills', 'rules', 'ui', 'turbo', 'test']) assert(pkg.files.includes(d), `files missing ${d}`);
  eq(pkg.bin['purge-ui'], 'ui/server.mjs', 'ui bin');
  assert(!pkg.files.includes('orchestration'), 'orchestration must not be shipped');
  assert(!pkg.files.includes('framework'), 'framework directory should no longer be shipped');
  for (const f of ['NOTICE', 'CYBER_RESEARCH.md', 'KNOWLEDGE_METHODS.md', 'NATIVE_FIRST.md', 'INSTALL.md', 'INDEX.md', 'AGENTS.md']) assert(pkg.files.includes(f), `files missing ${f}`);
  assert(!pkg.files.includes('ORCHESTRATION.md'), 'ORCHESTRATION.md must not be shipped');
  assert(pkg.exports['./mcp'].includes('mcp/server.mjs'), 'mcp export missing');
  assert(!pkg.exports['./orchestration'], 'orchestration export must be removed');
  assert(pkg.exports['./turbo'].includes('turbo/extension/pi-turbo/index.js'), 'turbo export missing');
  assert(pkg.exports['./ui'].includes('ui/server.mjs'), 'ui export missing');
  assert(pkg.scripts.test.includes('ui-selftest.mjs'), 'test script missing ui selftest');
  assert(pkg.scripts.test.includes('integrated-selftest.mjs') && pkg.scripts.test.includes('extension.test.mjs') && pkg.scripts.test.includes('test_apply_codex.py'), 'test script missing checks');
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  assert(/security-research/i.test(readme) && /turbo/i.test(readme), 'README positioning missing');
  assert(/agent-runtime turbo layer/i.test(readme), 'README should describe the merged turbo layer');
  assert(/purge ui/i.test(readme), 'README should document the local workbench UI');
  assert(!/multi-agent orchestration/i.test(readme), 'README must not advertise multi-agent orchestration');
  assert(/(?:^|[^a-z])orchestration(?:[^a-z]|$)/i.test(readme) === false, 'README must not contain orchestration wording');
  assert(/CYBER_RESEARCH\.md/.test(readme) && /KNOWLEDGE_METHODS\.md/.test(readme), 'README should link core docs');
  for (const f of ['CYBER_RESEARCH.md', 'KNOWLEDGE_METHODS.md', 'NATIVE_FIRST.md', 'INSTALL.md', 'INDEX.md', 'mcp/server.mjs', 'ui/server.mjs', 'ui/index.html', 'test/ui-selftest.mjs', 'turbo/README.md', 'turbo/apply_codex.py', 'turbo/extension/pi-turbo/index.js', 'skills/ctf', 'skills/pentest', 'skills/dsh-redteam', 'skills/reverse', 'skills/ctf-sandbox', 'skills/shared/knowledge-retrieval/SKILL.md', 'skills/shared/verification-ledger/SKILL.md']) {
    assert(fs.existsSync(path.join(ROOT, f)), `${f} missing`);
  }
  for (const gone of ['orchestration', 'ORCHESTRATION.md', 'adapters/dsh', 'test/orchestration-selftest.mjs']) {
    assert(!fs.existsSync(path.join(ROOT, gone)), `${gone} must be removed`);
  }
  assert(!fs.existsSync(path.join(ROOT, 'framework')), 'framework directory must be gone');
});
await t('All skill markdown files are non-empty UTF-8 text', () => {
  const skills = walk(path.join(ROOT, 'skills')).filter((f) => /\.(md|yak)$/i.test(f));
  assert(skills.length >= 250, 'too few skill assets');
  for (const f of skills) {
    const s = fs.readFileSync(f, 'utf8');
    assert(s.trim().length > 0, `empty skill asset: ${path.relative(ROOT, f)}`);
  }
});

try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ }

console.log(`\n${'='.repeat(52)}`);
console.log(`Passed ${pass} / ${pass + fail}`);
if (fail) {
  console.log('\nFailures:');
  for (const b of bad) console.log('  - ' + b);
  process.exit(1);
}
console.log('All integrated checks passed ✓');

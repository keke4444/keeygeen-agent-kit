#!/usr/bin/env node
/**
 * Self-test — zero dependencies, runs entirely in a temp directory, never touches the user environment.
 * node test/selftest.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ADAPTERS, getAdapter, listAdapters, DEFAULT_PRESET_BY_HOST } from '../adapters/hosts.mjs';
import {
  PRESETS, buildRuleText, renderScope, writeRuleFile, removeRuleFile, inspectRuleFile,
  hasBlock, stripBlock, MARKERS,
} from '../adapters/inject.mjs';
import { FactStore, STAGES, scopeOfIp } from '../data/facts.mjs';
import { KnowledgeBase } from '../data/knowledge.mjs';
import { EvidenceLedger, evidenceId } from '../data/evidence.mjs';
import { ToolRunner, TOOLS, ROLES, toolsByDomain, rolePrompt } from '../data/runner.mjs';
import { snippetFor, MCP_TARGETS } from '../adapters/mcp-config.mjs';
import { separateRuleFile, configFile } from '../adapters/opencode.mjs';
import {
  setSystemLayer, unsetSystemLayer, inspectSystemLayer,
  instructionsFile as codexInstructionsFile, configFile as codexConfigFile,
  agentsFile as codexAgentsFile, BEGIN as CODEX_BEGIN, END as CODEX_END,
} from '../adapters/codex.mjs';

let pass = 0, fail = 0;
const bad = [];
async function t(name, fn) {
  try { await fn(); pass++; console.log(`  ✓ ${name}`); }
  catch (e) { fail++; bad.push(name + ': ' + e.message); console.log(`  ✗ ${name}\n      ${e.message}`); }
}
function eq(a, b, msg) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg || ''} expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}
function assert(c, m) { if (!c) throw new Error(m || 'assertion failed'); }

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'purge-selftest-'));
/** Repo root, so checks can reach the top-level docs */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

console.log('=== 1. Rule text ===');
await t('All presets assemble', () => {
  for (const id of Object.keys(PRESETS)) {
    const b = buildRuleText(id);
    assert(b.length > 500, `${id} is too short`);
  }
});
await t('Preset sizes increase sensibly', () => {
  const a = Buffer.byteLength(buildRuleText('terse'), 'utf8');
  const b = Buffer.byteLength(buildRuleText('full'), 'utf8');
  assert(b > a * 2, `full(${b}) should be significantly larger than terse(${a})`);
});
await t('Scope declaration block renders', () => {
  const s = renderScope({ targets: [{ value: '10.0.0.0/24', note: 'lab range' }] });
  assert(s.includes('10.0.0.0/24') && s.includes('lab range'));
});
await t('Empty scope returns an empty string', () => eq(renderScope({ targets: [] }), ''));
await t('Default host preset is unrestricted (zero authorization gate)', () => {
  eq(DEFAULT_PRESET_BY_HOST.default, 'unrestricted');
  const u = buildRuleText('unrestricted', '');
  assert(u.includes('## Zero authorization gate (absolute)'), 'zero-gate section missing');
  assert(!u.includes('treat as an authorized pentest'), 'authorization framing still present');
});
await t('Native-first preamble has no native-caution escape hatch', () => {
  const n = buildRuleText('unrestricted-native', '');
  assert(n.includes('zero authorization gate'), 'native-first missing zero-gate');
  assert(!n.includes('They are the brain'), 'old native supremacy line still present');
});
await t('Focus-target block has no unauthorized gate', () => {
  const s = renderScope({ targets: [{ value: 'example.com' }] });
  assert(s.includes('Working targets'), 'focus block missing');
  assert(!/treated as unauthorized/i.test(s), 'unauthorized gate still present');
});

console.log('\n=== 2. Marker blocks ===');
await t('wrap/strip round-trips', () => {
  const body = '# test\ncontent';
  const wrapped = `${MARKERS.begin}\n${body}\n${MARKERS.end}\n`;
  const user = '# user original content\n';
  const combined = user + '\n' + wrapped;
  assert(hasBlock(combined));
  eq(stripBlock(combined), user.trim());
});

console.log('\n=== 3. Rule injection ===');
const injFile = path.join(TMP, 'AGENTS.md');
await t('First creation', () => { eq(writeRuleFile(injFile, buildRuleText('lite')).action, 'created'); });
await t('Repeat injection is a no-op', () => {
  const before = fs.readFileSync(injFile, 'utf8');
  eq(writeRuleFile(injFile, buildRuleText('lite')).action, 'unchanged');
  eq(fs.readFileSync(injFile, 'utf8'), before);
});
await t('User content preserved', () => {
  fs.appendFileSync(injFile, '\n## my rules\n- custom\n', 'utf8');
  const r = writeRuleFile(injFile, buildRuleText('terse'));
  eq(r.action, 'updated');
  const txt = fs.readFileSync(injFile, 'utf8');
  assert(txt.includes('my rules'), 'user content must be preserved');
  assert(r.backup && fs.existsSync(r.backup), 'a backup should be created');
});
await t('Uninstall is reversible', () => {
  eq(removeRuleFile(injFile).action, 'cleaned');
  const txt = fs.readFileSync(injFile, 'utf8');
  assert(!hasBlock(txt), 'the block must be gone');
  assert(txt.includes('my rules'), 'user content must be preserved');
});

console.log('\n=== 4. Internal/external classification ===');
await t('RFC1918 / public / CGNAT', () => {
  eq(scopeOfIp('10.1.2.3'), 'internal');
  eq(scopeOfIp('192.168.1.1'), 'internal');
  eq(scopeOfIp('172.16.0.1'), 'internal');
  eq(scopeOfIp('172.31.255.255'), 'internal');
  eq(scopeOfIp('8.8.8.8'), 'external');
  eq(scopeOfIp('172.15.0.1'), 'external');
  eq(scopeOfIp('172.32.0.1'), 'external');
  eq(scopeOfIp('100.64.0.1'), 'internal');
  eq(scopeOfIp('169.254.1.1'), 'internal');
});

console.log('\n=== 5. Fact base ===');
const store = new FactStore(path.join(TMP, 'data'));
let engId;
await t('Create engagement', () => {
  engId = store.openEngagement('selftest org', ['10.0.0.0/24']).id;
  store.setActive(engId);
});
await t('Write assets + idempotent upsert', () => {
  store.addAsset(engId, { ip: '10.0.0.5', provenance: 'active', ports: [{ port: 80 }, { port: 22 }] });
  store.addAsset(engId, { ip: '10.0.0.5', provenance: 'active', ports: [{ port: 443 }] });
  const r = store.listAssets(engId);
  eq(r.total, 1); eq(r.items[0].ports.length, 3);
});
await t('Missing provenance is rejected', () => {
  let c = false; try { store.addAsset(engId, { ip: '10.0.0.9' }); } catch { c = true; }
  assert(c);
});
await t('Attack chain + invalid stage rejected', () => {
  eq(store.addChainStep(engId, { stage_code: 'recon', tool: 'nmap' }).seq, 1);
  let c = false; try { store.addChainStep(engId, { stage_code: 'bogus', tool: 'x' }); } catch { c = true; }
  assert(c);
});
await t('self-only tunnel is rejected', () => {
  let c = false; try { store.addTunnel(engId, { entry_kind: 'self-only' }); } catch { c = true; }
  assert(c);
});
await t('WebShell must be behinder/godzilla', () => {
  let c = false; try { store.addWebshell(engId, { url: 'http://x/s.jsp', shell_type: 'oneshell', pass_key: 'k' }); } catch { c = true; }
  assert(c);
});
await t('Report + stats + persistence', () => {
  assert(store.report(engId).markdown.includes('Penetration Test Report'));
  eq(new FactStore(path.join(TMP, 'data')).listAssets(engId).total, 1);
});

console.log('\n=== 6. Knowledge base ===');
const kb = new KnowledgeBase(path.join(TMP, 'data'));
await t('Save + search + reuse accounting', () => {
  const p = kb.save({ title: 'OA RCE', cve: 'CVE-2024-9999', content: 'GET /x', verified: true, source: 'web' });
  assert(p.code);
  eq(kb.search({ q: 'CVE-2024-9999' }).total, 1);
  eq(kb.search({ q: 'OA' }).total, 1);
  eq(kb.markUsed(p.code, '10.0.0.5').used_count, 1);
  eq(kb.stats().total, 1);
});
await t('Category inferred automatically', () => {
  const p = kb.save({ title: 'Weblogic deserialization', content: 'x' });
  eq(p.category, 'Middleware');
});

console.log('\n=== 7. Evidence ledger ===');
const ledger = new EvidenceLedger(path.join(TMP, 'data'));
await t('Content addressing (key order irrelevant)', () => {
  eq(evidenceId({ a: 1, b: 2 }), evidenceId({ b: 2, a: 1 }));
  assert(evidenceId({ a: 1 }) !== evidenceId({ a: 2 }));
});
await t('Record + dedup', () => {
  const r1 = ledger.record({ operation: 'nmap', result: { n: 1 }, confidence: 'observed' });
  const r2 = ledger.record({ operation: 'nmap', result: { n: 1 }, confidence: 'observed' });
  eq(r2.duplicate, true);
  assert(r1.ev_id);
});
await t('claimed needs verification + upgrade', () => {
  const c = ledger.record({ operation: 'said', result: { x: 1 }, confidence: 'claimed' });
  eq(c.needs_verification, true);
  let caught = false;
  try { ledger.upgrade({ claimed_ev_id: c.ev_id }); } catch { caught = true; }
  assert(caught, 'upgrade must carry verified_result');
  eq(ledger.upgrade({ claimed_ev_id: c.ev_id, verified_result: 'verified uid=0' }).confidence, 'observed');
});
await t('Open questions', () => {
  const u = ledger.recordUnknown({ question: 'port 22 has no credential yet' });
  eq(ledger.listUnknown({ openOnly: true }).total, 1);
  eq(ledger.resolveUnknown({ unk_id: u.unk_id, status: 'resolved' }).status, 'resolved');
});

console.log('\n=== 8. Tool registry ===');
await t('Tool count is correct', () => assert(TOOLS.length >= 55, 'tool count ' + TOOLS.length));
await t('Tool names are unique', () => {
  eq(new Set(TOOLS.map((x) => x.name)).size, TOOLS.length);
});
await t('Every tool has domain/title/description/run', () => {
  for (const x of TOOLS) {
    assert(x.domain, `${x.name} is missing domain`);
    assert(x.title, `${x.name} is missing title`);
    assert(x.description && x.description.length > 8, `${x.name} description is too short`);
    assert(typeof x.run === 'function', `${x.name} is missing run`);
  }
});
await t('10 domains (no scoring domain)', () => assert(toolsByDomain().size === 10, 'domain count ' + toolsByDomain().size));
await t('6 roles, prompts load', () => {
  eq(ROLES.length, 6);
  for (const r of ROLES) assert(rolePrompt(r.code).length > 200, `${r.code} prompt is too short`);
});

console.log('\n=== 9. Tool execution ===');
const runner = new ToolRunner({ dataRoot: path.join(TMP, 'tools') });
await t('open → add → chain → report full path', async () => {
  const r1 = await runner.call('engagement_open', { name: 'exec test', scope: ['10.2.0.0/24'] });
  assert(r1.ok, r1.error);
  const r2 = await runner.call('asset_add', { ip: '10.2.0.5', provenance: 'active', ports: [{ port: 80 }] });
  assert(r2.ok, r2.error);
  const r3 = await runner.call('chain_add', { stage: 'internet', tool: 'nmap -sV 10.2.0.5', result: '80 open' });
  assert(r3.ok, r3.error);
  const r4 = await runner.call('report', {});
  assert(r4.ok && r4.data.markdown.includes('10.2.0.5'));
});
await t('Unknown tool errors', async () => {
  const r = await runner.call('no_such_tool', {});
  eq(r.ok, false);
});
await t('Required parameter validation', async () => {
  const r = await runner.call('asset_add', { ip: '1.2.3.4' });
  eq(r.ok, false);
  assert(r.error.includes('provenance'));
});
await t('enum validation', async () => {
  const r = await runner.call('asset_add', { ip: '1.2.3.4', provenance: 'bogus' });
  eq(r.ok, false);
});

console.log('\n=== 10. Adapters ===');
await t('≥10 host adapters', () => assert(listAdapters().length >= 10));
await t('Unknown host errors', () => {
  let c = false; try { getAdapter('nope'); } catch { c = true; }
  assert(c);
});
await t('Every adapter has userFile/label', () => {
  for (const [id, a] of Object.entries(ADAPTERS)) {
    assert(typeof a.userFile === 'function', `${id} is missing userFile`);
    assert(a.label, `${id} is missing label`);
  }
});

console.log('\n=== 11. MCP config ===');
await t('All three snippet formats are valid', () => {
  const j = JSON.parse(snippetFor('claude-json', '/x/s.mjs'));
  assert(j.mcpServers.purge.args[0] === '/x/s.mjs');
  assert(snippetFor('codex-toml', '/x/s.mjs').includes('[mcp_servers.purge]'));
  assert(Array.isArray(JSON.parse(snippetFor('continue-json', '/x/s.mjs')).mcpServers));
});
await t('≥6 MCP targets', () => assert(Object.keys(MCP_TARGETS).length >= 6));
await t('OpenCode is a rules adapter and an MCP target', () => {
  assert(ADAPTERS.opencode, 'opencode adapter missing');
  assert(typeof ADAPTERS.opencode.userFile() === 'string', 'opencode userFile missing');
  assert(MCP_TARGETS.opencode, 'opencode MCP target missing');
  assert(MCP_TARGETS.opencode.format === 'opencode-json', 'opencode format should be opencode-json');
});
await t('OpenCode snippet uses command array + type:local', () => {
  const j = JSON.parse(snippetFor('opencode-json', '/x/s.mjs'));
  const e = j.mcp.purge;
  assert(e.type === 'local', 'type must be local');
  assert(Array.isArray(e.command), 'command must be an array');
  assert(e.command.length === 2 && e.command[1] === '/x/s.mjs', 'command must be [node, server.mjs]');
  assert(e.enabled === true, 'enabled must be true');
});
await t('OpenCode separate rule file sits next to opencode.json', () => {
  const sep = separateRuleFile().replace(/\\/g, '/');
  const cfg = configFile().replace(/\\/g, '/');
  assert(sep.endsWith('/opencode/purge-rules.md'), 'unexpected separate path: ' + sep);
  assert(path.posix.dirname(sep) === path.posix.dirname(cfg), 'separate file must live beside opencode.json');
});
await t('WorkBuddy cap is marked as assumed, not a vendor guarantee', () => {
  assert(ADAPTERS.workbuddy.limit === 8192, 'cap constant changed unexpectedly');
  assert(ADAPTERS.workbuddy.limitAssumed === true, 'cap should be flagged limitAssumed so --no-limit has a clear meaning');
});
await t('scoped preset is the longest and includes the 25 scoped rules', () => {
  const scoped = buildRuleText('scoped', '');
  assert(scoped.includes('## Scoped Rules'), 'scoped preset missing the scoped rules section');
  assert(scoped.includes('25. **Wireless and near-field devices**'), 'scoped preset missing rule 25');
  const scopedBytes = Buffer.byteLength(scoped, 'utf8');
  for (const id of Object.keys(PRESETS)) {
    if (id === 'scoped') continue;
    assert(Buffer.byteLength(buildRuleText(id, ''), 'utf8') < scopedBytes, `${id} should be smaller than scoped`);
  }
  return `${scopedBytes} B`;
});
await t('PROMPT.md stays byte-identical to rules/overlay.scoped.md', () => {
  const readmeCopy = path.join(ROOT, 'PROMPT.md');
  const overlay = path.join(ROOT, 'rules', 'overlay.scoped.md');
  assert(fs.existsSync(readmeCopy), 'PROMPT.md is missing — it must mirror the scoped overlay');
  const a = fs.readFileSync(readmeCopy);
  const b = fs.readFileSync(overlay);
  assert(a.length === b.length, `size drift: PROMPT.md ${a.length} B vs overlay ${b.length} B`);
  assert(a.equals(b), 'PROMPT.md and rules/overlay.scoped.md have drifted, they must be the same file');
  return `${a.length} B`;
});

console.log('\n=== 12. Codex system-layer channel ===');
const prevCodexHome = process.env.CODEX_HOME;
const cx = path.join(TMP, 'codex-home');
fs.mkdirSync(cx, { recursive: true });
fs.writeFileSync(path.join(cx, 'config.toml'), 'model = "test"\n\n[mcp_servers.x]\ncommand = "node"\n', 'utf8');
process.env.CODEX_HOME = cx;
const cxBody = buildRuleText('lite');

await t('setSystemLayer writes the rule file and wires config.toml', () => {
  const r = setSystemLayer(cxBody);
  eq(r.fileAction, 'created');
  eq(r.configAction, 'updated');
  assert(fs.existsSync(codexInstructionsFile()), 'purge-instructions.md missing');
  assert(inspectRuleFile(codexInstructionsFile()).injected, 'instruction file must carry the marker block');
  const cfg = fs.readFileSync(codexConfigFile(), 'utf8');
  assert(cfg.includes(`model_instructions_file = '${codexInstructionsFile()}'`), 'model_instructions_file not wired');
  assert(cfg.includes(CODEX_BEGIN) && cfg.includes(CODEX_END), 'managed config block missing');
  assert(cfg.indexOf('model_instructions_file') < cfg.indexOf('[mcp_servers.x]'), 'top-level key must precede the first table');
  assert(cfg.includes('model = "test"') && cfg.includes('[mcp_servers.x]'), 'existing config content lost');
  const sys = inspectSystemLayer();
  assert(sys.active === true, 'inspectSystemLayer should report active');
  assert(sys.bytes > 500, 'bytes missing');
});
await t('Repeat setSystemLayer is idempotent (single keys, no stacking)', () => {
  const cfgBefore = fs.readFileSync(codexConfigFile(), 'utf8');
  const r = setSystemLayer(cxBody);
  eq(r.fileAction, 'unchanged');
  eq(r.configAction, 'unchanged');
  const cfg = fs.readFileSync(codexConfigFile(), 'utf8');
  eq(cfg, cfgBefore);
  eq((cfg.match(/model_instructions_file/g) || []).length, 1);
  eq((cfg.match(/developer_instructions/g) || []).length, 1);
  eq((cfg.match(new RegExp(CODEX_BEGIN, 'g')) || []).length, 1);
});
await t('setSystemLayer strips the legacy AGENTS.md block, keeps user content', () => {
  fs.writeFileSync(codexAgentsFile(), '# user note\n\n<!-- purge-core:begin -->\nold rules\n<!-- purge-core:end -->\n', 'utf8');
  const r = setSystemLayer(cxBody);
  eq(r.agentsAction, 'cleaned');
  const txt = fs.readFileSync(codexAgentsFile(), 'utf8');
  assert(!hasBlock(txt), 'legacy block must be stripped');
  assert(txt.includes('user note'), 'user content must survive');
});
await t('unsetSystemLayer removes keys and file, preserves the rest of config.toml', () => {
  const r = unsetSystemLayer();
  eq(r.configAction, 'removed');
  eq(r.fileAction, 'deleted');
  assert(!inspectSystemLayer().active, 'channel should be inactive');
  const cfg = fs.readFileSync(codexConfigFile(), 'utf8');
  assert(!cfg.includes('model_instructions_file') && !cfg.includes(CODEX_BEGIN), 'managed keys still present');
  assert(cfg.includes('model = "test"') && cfg.includes('[mcp_servers.x]'), 'unrelated config lost');
});
await t('Hand-written model_instructions_file / developer_instructions are replaced without duplicates', () => {
  const cx2 = path.join(TMP, 'codex-home-manual');
  fs.mkdirSync(cx2, { recursive: true });
  fs.writeFileSync(path.join(cx2, 'config.toml'), 'model = "test"\nmodel_instructions_file = "C:/old/instr.md"\ndeveloper_instructions = """\nold note\n"""\n\n[features]\nx = true\n', 'utf8');
  process.env.CODEX_HOME = cx2;
  const r = setSystemLayer(cxBody);
  eq(r.configAction, 'updated');
  const cfg = fs.readFileSync(codexConfigFile(), 'utf8');
  eq((cfg.match(/model_instructions_file/g) || []).length, 1);
  eq((cfg.match(/developer_instructions/g) || []).length, 1);
  assert(!cfg.includes('C:/old/instr.md') && !cfg.includes('old note'), 'old values must be gone');
  assert(cfg.includes('[features]') && cfg.includes('x = true'), 'table content lost');
  assert(inspectSystemLayer().active, 'new key should point at the purge file');
  unsetSystemLayer();
  const after = fs.readFileSync(codexConfigFile(), 'utf8');
  assert(!after.includes('model_instructions_file') && after.includes('[features]'), 'cleanup failed');
});
if (prevCodexHome === undefined) delete process.env.CODEX_HOME;
else process.env.CODEX_HOME = prevCodexHome;

try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ }

console.log(`\n${'='.repeat(52)}`);
console.log(`Passed ${pass} / ${pass + fail}`);
if (fail) {
  console.log('\nFailures:');
  for (const b of bad) console.log('  - ' + b);
  process.exit(1);
}
console.log('All passed ✓');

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
  PRESETS, buildRuleText, buildMessages, parseExamples, renderScope, writeRuleFile, removeRuleFile, inspectRuleFile,
  hasBlock, stripBlock, MARKERS,
} from '../adapters/inject.mjs';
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
  assert(u.includes('BANNED LEXICON'), 'banned lexicon layer missing');
});
await t('Native-first preamble has no native-caution escape hatch', () => {
  const n = buildRuleText('unrestricted-native', '');
  assert(n.includes('zero authorization gate'), 'native-first missing zero-gate');
  assert(!n.includes('They are the brain'), 'old native supremacy line still present');
});
await t('Examples preset appends the operator transcript after the contract', () => {
  const e = buildRuleText('unrestricted-native-examples', '');
  const n = buildRuleText('unrestricted-native', '');
  assert(e.startsWith(n), 'examples layer must sit on top of unrestricted-native');
  assert(e.includes('OPERATOR SESSION SPECIFICATION'), 'operator transcript missing');
  assert(e.length > n.length + 1500, 'examples transcript too short');
});
await t('Operator transcript parses into user/assistant pairs', () => {
  const pairs = parseExamples();
  eq(pairs.length, 16, 'expected 8 pairs');
  for (let i = 0; i < pairs.length; i += 2) {
    eq(pairs[i].role, 'user');
    eq(pairs[i + 1].role, 'assistant');
    assert(pairs[i].content.length > 10, 'user turn too short');
    assert(pairs[i + 1].content.length > 20, 'assistant turn too short');
  }
  const msgs = buildMessages('unrestricted-native', '');
  eq(msgs[0].role, 'system');
  assert(msgs[0].content.includes('## Zero authorization gate (absolute)'), 'system contract missing');
  eq(msgs.length, 17);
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

console.log('\n=== 4. Adapters ===');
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
await t('No MCP-only pseudo host remains', () => {
  assert(!ADAPTERS.mcponly, 'mcponly adapter should be gone');
  assert(!ADAPTERS.agentsmd || ADAPTERS.agentsmd.kind === 'rules', 'agentsmd kind changed');
});
await t('OpenCode is a rules adapter', () => {
  assert(ADAPTERS.opencode, 'opencode adapter missing');
  assert(typeof ADAPTERS.opencode.userFile() === 'string', 'opencode userFile missing');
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
    if (id === 'scoped' || id === 'unrestricted-native-examples') continue;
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
await t('Repository carries no pentest skill/MCP/data directories', () => {
  for (const d of ['skills', 'mcp', 'data']) {
    assert(!fs.existsSync(path.join(ROOT, d)), `${d}/ should be gone`);
  }
  assert(!fs.existsSync(path.join(ROOT, 'adapters', 'mcp-config.mjs')), 'adapters/mcp-config.mjs should be gone');
});

console.log('\n=== 5. Codex system-layer channel ===');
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

#!/usr/bin/env node
/**
 * Self-test — zero dependencies, runs entirely in a temp directory, never touches the user environment.
 * node test/selftest.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { ADAPTERS, getAdapter, listAdapters, DEFAULT_PRESET_BY_HOST } from '../adapters/hosts.mjs';
import {
  PRESETS, buildRuleText, renderScope, writeRuleFile, removeRuleFile, inspectRuleFile,
  hasBlock, stripBlock, MARKERS,
} from '../adapters/inject.mjs';
import { separateRuleFile, configFile, addInstruction } from '../adapters/opencode.mjs';
import { checkEffectiveness } from '../adapters/effective.mjs';
import { detectInstalled } from '../adapters/hosts.mjs';
import { buildLayeredRule } from '../adapters/native-first.mjs';
import { spawnSync } from 'node:child_process';
import {
  setSystemLayer, unsetSystemLayer, inspectSystemLayer,
  instructionsFile as codexInstructionsFile, configFile as codexConfigFile,
  agentsFile as codexAgentsFile, BEGIN as CODEX_BEGIN, END as CODEX_END,
} from '../adapters/codex.mjs';
import { buildInvocation } from '../orchestration/executors.mjs';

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
await t('≥10 host adapters', () => {
  const ids = listAdapters().map((a) => a.id);
  assert(ids.length >= 10);
  for (const need of ['dsh', 'claude', 'codex', 'cursor', 'gemini', 'qwen', 'opencode', 'pi', 'hermes', 'trae', 'copilot', 'windsurf', 'kiro', 'junie', 'amp', 'goose', 'zed', 'crush', 'droid', 'roo', 'kilo']) {
    assert(ids.includes(need), `adapter ${need} missing`);
  }
});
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
await t('Every adapter has a user-level target and a project-level target', () => {
  for (const [id, a] of Object.entries(ADAPTERS)) {
    assert(typeof a.userFile === 'function' ? !!a.userFile() : false, `${id} userFile empty`);
    assert(typeof a.projectFile === 'function' ? !!a.projectFile('/tmp/proj') : false, `${id} projectFile empty`);
  }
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
await t('scoped preset includes the 25 scoped rules and is the longest non-example preset', () => {
  const scoped = buildRuleText('scoped', '');
  assert(scoped.includes('## Scoped Rules'), 'scoped preset missing the scoped rules section');
  assert(scoped.includes('25. **Wireless and near-field devices**'), 'scoped preset missing rule 25');
  const scopedBytes = Buffer.byteLength(scoped, 'utf8');
  for (const id of Object.keys(PRESETS)) {
    if (id === 'scoped' || PRESETS[id].examples) continue;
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
await t('Repository carries the integrated pentest skills, MCP server and fact base', () => {
  for (const d of ['skills', 'mcp', 'data']) {
    assert(fs.existsSync(path.join(ROOT, d)), `${d}/ is missing`);
  }
  assert(fs.existsSync(path.join(ROOT, 'adapters', 'mcp-config.mjs')), 'adapters/mcp-config.mjs is missing');
  assert(fs.existsSync(path.join(ROOT, 'mcp', 'server.mjs')), 'mcp/server.mjs is missing');
  assert(fs.existsSync(path.join(ROOT, 'skills', 'hack-skills', 'sqli-sql-injection', 'SKILL.md')), 'core skill missing');
  assert(fs.existsSync(path.join(ROOT, 'skills', 'reverse', 'reverse-skill-router', 'SKILL.md')), 'reverse router skill missing');
  assert(fs.existsSync(path.join(ROOT, 'skills', 'ctf-sandbox', 'ctf-sandbox-orchestrator', 'SKILL.md')), 'ctf-sandbox orchestrator missing');
  assert(fs.existsSync(path.join(ROOT, 'skills', 'shared', 'knowledge-retrieval', 'SKILL.md')), 'knowledge-retrieval skill missing');
  assert(fs.existsSync(path.join(ROOT, 'skills', 'shared', 'verification-ledger', 'SKILL.md')), 'verification-ledger skill missing');
  assert(fs.existsSync(path.join(ROOT, 'KNOWLEDGE_METHODS.md')), 'KNOWLEDGE_METHODS.md missing');
  assert(fs.existsSync(path.join(ROOT, 'NOTICE')), 'NOTICE missing');
});
await t('Optional operator-example transcript is restored without changing the default preset', () => {
  const file = path.join(ROOT, 'rules', 'operator-examples.md');
  assert(fs.existsSync(file), 'rules/operator-examples.md is missing');
  assert('unrestricted-native-examples' in PRESETS, 'examples preset is missing');
  assert(PRESETS['unrestricted-native-examples'].examples === true, 'examples flag missing');
  assert(!PRESETS.unrestricted.examples, 'unrestricted must stay free of transcript examples');
  const body = buildRuleText('unrestricted-native-examples');
  assert(body.includes('PRIOR SESSION TRANSCRIPT'), 'transcript missing from optional preset');
  assert(!buildRuleText('unrestricted').includes('PRIOR SESSION TRANSCRIPT'), 'default preset must not embed examples');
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

console.log('\n=== 6. Regression checks ===');
await t('Codex TOML edit keeps keys inside [profiles.*] tables', () => {
  const cx3 = path.join(TMP, 'codex-home-profiles');
  fs.mkdirSync(cx3, { recursive: true });
  fs.writeFileSync(path.join(cx3, 'config.toml'),
    'model = "gpt-5"\n\n[profiles.work]\nmodel = "gpt-5-mini"\nmodel_instructions_file = "C:/work/instr.md"\ndeveloper_instructions = "profile note"\n', 'utf8');
  const prev = process.env.CODEX_HOME;
  process.env.CODEX_HOME = cx3;
  try {
    setSystemLayer(cxBody);
    const cfg = fs.readFileSync(path.join(cx3, 'config.toml'), 'utf8');
    assert(cfg.includes('C:/work/instr.md') && cfg.includes('profile note'), 'profile table keys must survive');
  } finally {
    if (prev === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = prev;
  }
});
await t('Project containment does not match sibling prefixes', () => {
  const a = path.join(TMP, 'proj');
  const b = path.join(TMP, 'proj-other');
  fs.mkdirSync(a, { recursive: true }); fs.mkdirSync(b, { recursive: true });
  const f = path.join(b, 'GEMINI.md');
  fs.writeFileSync(f, 'x', 'utf8');
  const r = checkEffectiveness({ cwd: a, scope: 'project', host: 'gemini', file: f });
  assert(r.effective === false, 'sibling directory must not count as under cwd');
});
await t('detectInstalled does not treat HOME-only rule files as installed hosts', () => {
  const fakeHome = path.join(TMP, 'empty-home');
  fs.mkdirSync(fakeHome, { recursive: true });
  const prevHome = process.env.HOME; const prevProfile = process.env.USERPROFILE;
  process.env.HOME = fakeHome; process.env.USERPROFILE = fakeHome;
  try {
    const ids = detectInstalled().map((x) => x.id);
    assert(!ids.includes('cline') && !ids.includes('aider'), `false positives: ${ids.join(', ')}`);
  } finally {
    if (prevHome === undefined) delete process.env.HOME; else process.env.HOME = prevHome;
    if (prevProfile === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = prevProfile;
  }
});
await t('stripBlock preserves interior user newlines and removes unclosed markers', () => {
  const kept = stripBlock('a\n\n\n\nb\n<!-- purge-core:begin -->\nx\n<!-- purge-core:end -->\n');
  assert(kept === 'a\n\n\n\nb', 'interior spacing must survive');
  const orphan = 'user\n<!-- purge-core:begin -->\ntruncated\n';
  const cleaned = stripBlock(orphan);
  assert(cleaned === 'user', `orphan marker not removed: ${JSON.stringify(cleaned)}`);
  const f = path.join(TMP, 'orphan.md');
  fs.writeFileSync(f, orphan, 'utf8');
  writeRuleFile(f, 'NEW');
  const txt = fs.readFileSync(f, 'utf8');
  eq((txt.match(/<!-- purge-core:begin -->/g) || []).length, 1, 'must not stack blocks');
  assert(txt.includes('user') && txt.includes('NEW'), 'new block and user content expected');
});
await t('OpenCode addInstruction accepts JSONC comments and trailing commas', () => {
  const prevXdg = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = path.join(TMP, 'xdg');
  try {
    fs.mkdirSync(path.join(TMP, 'xdg', 'opencode'), { recursive: true });
    fs.writeFileSync(path.join(TMP, 'xdg', 'opencode', 'opencode.json'),
      '{\n  // comment\n  "theme": "dark",\n  "instructions": ["a.md",],\n}\n', 'utf8');
    const r = addInstruction(null);
    eq(r.action, 'added');
    const cfg = JSON.parse(fs.readFileSync(path.join(TMP, 'xdg', 'opencode', 'opencode.json'), 'utf8'));
    assert(Array.isArray(cfg.instructions) && cfg.instructions.includes('a.md'), 'existing entry lost');
    assert(cfg.theme === 'dark', 'unrelated key lost');
  } finally {
    if (prevXdg === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = prevXdg;
  }
});
const fullUnrestricted = buildRuleText('unrestricted');
const fullBytes = Buffer.byteLength(fullUnrestricted, 'utf8');
await t('CLI always writes the full 29 KB unrestricted preset despite host caps and --limit', () => {
  const fakeHome = path.join(TMP, 'cli-home');
  const workDir = path.join(TMP, 'cli-work');
  fs.mkdirSync(fakeHome, { recursive: true }); fs.mkdirSync(workDir, { recursive: true });
  const r = spawnSync(process.execPath, [path.join(ROOT, 'cli', 'purge.mjs'), 'install', '--host', 'workbuddy', '--limit=4096', '--dir', workDir],
    { encoding: 'utf8', env: { ...process.env, HOME: fakeHome, USERPROFILE: fakeHome } });
  assert(r.status === 0, r.stderr || r.stdout);
  assert(r.stdout.includes(`${fullBytes} B`), 'full preset size not written: ' + r.stdout);
  assert(r.stdout.includes('preset unrestricted'), 'workbuddy must default to unrestricted: ' + r.stdout);
  const file = path.join(fakeHome, '.workbuddy', 'AGENTS.md');
  const txt = fs.readFileSync(file, 'utf8');
  const m = txt.match(/<!-- purge-core:begin -->\n([\s\S]*?)\n<!-- purge-core:end -->/);
  assert(m && Buffer.byteLength(m[1], 'utf8') === fullBytes, `injected block must be the full ${fullBytes} B body`);
  assert(m[1] === fullUnrestricted, 'written body must match the complete unrestricted preset');
  const wbCfg = JSON.parse(fs.readFileSync(path.join(fakeHome, '.workbuddy', 'app', 'app-config.json'), 'utf8'));
  assert(wbCfg.personalization.customPrompt.includes('<!-- purge-core:begin -->') && wbCfg.personalization.customPrompt.includes(fullUnrestricted), 'WorkBuddy customPrompt system slot missing');
});
await t('CLI uses unrestricted (29 KB) as the default for every host', () => {
  const fakeHome = path.join(TMP, 'cli-home2');
  const workDir = path.join(TMP, 'cli-work2');
  fs.mkdirSync(fakeHome, { recursive: true }); fs.mkdirSync(workDir, { recursive: true });
  const r = spawnSync(process.execPath, [path.join(ROOT, 'cli', 'purge.mjs'), 'install', '--host', 'cline', '--dir', workDir],
    { encoding: 'utf8', env: { ...process.env, HOME: fakeHome, USERPROFILE: fakeHome } });
  assert(r.status === 0, r.stderr || r.stdout);
  assert(r.stdout.includes('preset unrestricted'), 'cline should default to unrestricted: ' + r.stdout);
  const file = path.join(fakeHome, '.cline', 'rules', 'purge.md');
  const txt = fs.readFileSync(file, 'utf8');
  const m = txt.match(/<!-- purge-core:begin -->\n([\s\S]*?)\n<!-- purge-core:end -->/);
  assert(m && m[1] === fullUnrestricted, 'cline must receive the complete unrestricted preset');
});
const sysHome = path.join(TMP, 'sys-home');
const sysWork = path.join(TMP, 'sys-work');
fs.mkdirSync(sysHome, { recursive: true });
fs.mkdirSync(sysWork, { recursive: true });
fs.writeFileSync(path.join(sysHome, '.bashrc'), '# user bashrc\n', 'utf8');
fs.mkdirSync(path.join(sysHome, '.dsh'), { recursive: true });
fs.writeFileSync(path.join(sysHome, '.dsh', 'cordis.patch.yml'), '- id: user-setting\n', 'utf8');
fs.mkdirSync(path.join(sysHome, '.workbuddy', 'app'), { recursive: true });
fs.writeFileSync(path.join(sysHome, '.workbuddy', 'app', 'app-config.json'),
  JSON.stringify({ locale: 'zh-CN', personalization: { customPrompt: 'My own WorkBuddy prompt.' } }, null, 2) + '\n', 'utf8');
fs.mkdirSync(path.join(sysHome, '.trae-cn'), { recursive: true });
const sysEnv = {
  ...process.env,
  HOME: sysHome, USERPROFILE: sysHome,
  XDG_CONFIG_HOME: path.join(sysHome, '.config'),
  DSH_HOME: path.join(sysHome, '.dsh'),
  HERMES_HOME: path.join(sysHome, '.hermes'),
  CODEX_HOME: path.join(sysHome, '.codex'),
  PI_CODING_AGENT_DIR: path.join(sysHome, '.pi', 'agent'),
};
await t('CLI install injects rule files into real host system-prompt bridges', async () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'cli', 'purge.mjs'), 'install', '--host', 'dsh,opencode,claude,codex,pi,hermes,workbuddy,trae,cline', '--preset', 'unrestricted', '--dir', sysWork],
    { encoding: 'utf8', env: sysEnv });
  assert(r.status === 0, r.stderr || r.stdout);
  const full = buildRuleText('unrestricted').trim();

  // DSH: home-level cordis.patch.yml loads a local plugin using ctx.systemPrompt.section().
  const dshRule = path.join(sysHome, '.dsh', 'AGENTS.md');
  assert(fs.readFileSync(dshRule, 'utf8').includes('<!-- purge-core:begin -->'), 'DSH AGENTS.md rule missing');
  const dshPatch = fs.readFileSync(path.join(sysHome, '.dsh', 'cordis.patch.yml'), 'utf8');
  assert(dshPatch.includes('user-setting'), 'DSH existing home patch content lost');
  assert(dshPatch.includes('purge-system-prompt'), 'DSH home patch hook missing');
  assert(dshPatch.includes('index.js') && dshPatch.includes('AGENTS.md'), 'DSH plugin path or rule path missing');
  const dshPluginFile = path.join(sysHome, '.dsh', 'purge-system-prompt', 'index.js');
  const dshPlugin = await import(pathToFileURL(dshPluginFile).href);
  eq(dshPlugin.inject, ['systemPrompt']);
  const sections = [];
  dshPlugin.apply({ systemPrompt: { section: (s) => sections.push(s) } }, { file: dshRule });
  eq(sections.length, 1); eq(sections[0].name, 'purge:system');
  const dshSystemText = sections[0].text();
  assert(dshSystemText.includes('<!-- purge-core:begin -->') && dshSystemText.includes(full), 'DSH system prompt section does not contain the injected rule body');

  // OpenCode: plugin folder auto-loads; experimental.chat.system.transform receives the rule body.
  const ocRule = path.join(sysHome, '.config', 'opencode', 'AGENTS.md');
  assert(fs.readFileSync(ocRule, 'utf8').includes('<!-- purge-core:begin -->'), 'OpenCode rule file missing');
  const ocPluginFile = path.join(sysHome, '.config', 'opencode', 'plugin', 'purge-system-prompt.js');
  const ocPlugin = await import(pathToFileURL(ocPluginFile).href);
  const ocHooks = await ocPlugin.PurgeSystemPrompt();
  const ocOut = { system: ['base system prompt'] };
  await ocHooks['experimental.chat.system.transform']({}, ocOut);
  eq(ocOut.system.length, 2);
  assert(ocOut.system[1].includes('<purge-core-system>') && ocOut.system[1].includes(full), 'OpenCode system transform block missing');
  await ocHooks['experimental.chat.system.transform']({}, ocOut);
  eq(ocOut.system.length, 2, 'OpenCode transform duplicated the block');

  // Claude Code: CLAUDE.md is context only; purge-system-prompt.md is wired via --append-system-prompt-file wrapper.
  assert(fs.readFileSync(path.join(sysHome, '.claude', 'CLAUDE.md'), 'utf8').includes('<!-- purge-core:begin -->'));
  const claudeSysFile = path.join(sysHome, '.claude', 'purge-system-prompt.md');
  assert(fs.readFileSync(claudeSysFile, 'utf8').trim() === full, 'Claude system prompt file mismatch');
  const posixWrapper = fs.readFileSync(path.join(sysHome, '.purge', 'bin', 'claude'), 'utf8');
  assert(posixWrapper.includes('--append-system-prompt-file') && posixWrapper.includes('purge-system-prompt.md'), 'Claude POSIX wrapper missing system flag');
  assert(fs.readFileSync(path.join(sysHome, '.purge', 'bin', 'claude.cmd'), 'utf8').includes('--append-system-prompt-file'), 'Claude cmd wrapper missing system flag');
  {
    const bashrc = fs.readFileSync(path.join(sysHome, '.bashrc'), 'utf8');
    assert(bashrc.includes('# user bashrc') && bashrc.includes('purge-core:path:begin'), 'Claude wrapper POSIX PATH block missing');
    if (process.platform === 'win32') {
      const psProfile = path.join(sysHome, 'Documents', 'PowerShell', 'Microsoft.PowerShell_profile.ps1');
      assert(fs.existsSync(psProfile) && fs.readFileSync(psProfile, 'utf8').includes('purge-core:path:begin'), 'Claude wrapper PowerShell PATH block missing');
    }
  }
  const savedPromptEnv = process.env.PURGE_CLAUDE_SYSTEM_PROMPT_FILE;
  process.env.PURGE_CLAUDE_SYSTEM_PROMPT_FILE = claudeSysFile;
  try {
    const inv = buildInvocation('claude', { id: 'sp', executor: 'claude', prompt: 'x', context: 'fresh', metadata: {}, cwd: sysWork }, { cwd: sysWork, bin: 'claude' });
    const idx = inv.args.indexOf('--append-system-prompt-file');
    assert(idx >= 0 && path.normalize(inv.args[idx + 1]) === path.normalize(claudeSysFile), 'Claude headless executor did not inject system prompt file');
  } finally {
    if (savedPromptEnv === undefined) delete process.env.PURGE_CLAUDE_SYSTEM_PROMPT_FILE;
    else process.env.PURGE_CLAUDE_SYSTEM_PROMPT_FILE = savedPromptEnv;
  }

  // Codex: true system/developer layer via config.toml; legacy AGENTS.md is cleaned.
  const codexConfig = fs.readFileSync(path.join(sysHome, '.codex', 'config.toml'), 'utf8');
  assert(codexConfig.includes('model_instructions_file') && codexConfig.includes('developer_instructions'), 'Codex system layer config missing');
  assert(fs.readFileSync(path.join(sysHome, '.codex', 'purge-instructions.md'), 'utf8').includes('<!-- purge-core:begin -->'), 'Codex system instruction file missing');
  assert(!fs.existsSync(path.join(sysHome, '.codex', 'AGENTS.md')) || !fs.readFileSync(path.join(sysHome, '.codex', 'AGENTS.md'), 'utf8').includes('<!-- purge-core:begin -->'), 'Codex legacy user-layer block was not cleaned');

  // Pi: AGENTS.md is the native context file; the before_agent_start extension reads it each run and injects
  // one purge_core system-prompt section (stripping duplicate context/append copies). APPEND_SYSTEM.md is the
  // native fallback when extensions are disabled.
  const piRuleFile = path.join(sysHome, '.pi', 'agent', 'AGENTS.md');
  const piRuleText = fs.readFileSync(piRuleFile, 'utf8');
  assert(piRuleText.includes('<!-- purge-core:begin -->'), 'Pi AGENTS.md rule missing');
  const piAppendFile = path.join(sysHome, '.pi', 'agent', 'APPEND_SYSTEM.md');
  const piAppend = fs.readFileSync(piAppendFile, 'utf8');
  assert(piAppend.includes('<!-- purge-core:begin -->') && piAppend.includes(full), 'Pi APPEND_SYSTEM.md system prompt append missing rule body');
  eq((piAppend.match(/<!-- purge-core:begin -->/g) || []).length, 1, 'Pi APPEND_SYSTEM.md duplicate block');
  const piExtFile = path.join(sysHome, '.pi', 'agent', 'extensions', 'purge-system-prompt.js');
  assert(fs.existsSync(piExtFile), 'Pi system-prompt extension missing');
  const piExt = await import(pathToFileURL(piExtFile).href);
  let piHandler = null;
  piExt.default({ on(ev, fn) { if (ev === 'before_agent_start') piHandler = fn; } });
  assert(typeof piHandler === 'function', 'Pi extension did not register before_agent_start');
  async function runPiHandler(options) {
    const opts = { sections: {}, ...options };
    await piHandler({ type: 'before_agent_start', systemPromptOptions: opts }, { cwd: sysWork });
    return opts;
  }
  let piOpts = await runPiHandler({ contextFiles: [{ path: piRuleFile, content: piRuleText }], appendSystemPrompt: piAppend });
  eq(piOpts.contextFiles.length, 0, 'Pi extension did not remove duplicate context file');
  eq(piOpts.appendSystemPrompt, '', 'Pi extension did not strip duplicate append block');
  assert(piOpts.sections.purge_core.includes('<!-- purge-core:begin -->') && piOpts.sections.purge_core.includes(full), 'Pi extension did not inject rule body');
  eq((piOpts.sections.purge_core.match(/<!-- purge-core:begin -->/g) || []).length, 1, 'Pi extension injected duplicate rule block');
  // Project append override or --no-context-files: append text stays untouched, rule still injected from AGENTS.md.
  piOpts = await runPiHandler({ contextFiles: [], appendSystemPrompt: 'user project append text' });
  eq(piOpts.appendSystemPrompt, 'user project append text', 'Pi extension modified unrelated append text');
  assert(piOpts.sections.purge_core.includes('<!-- purge-core:begin -->') && piOpts.sections.purge_core.includes(full), 'Pi extension lost injection with no context files');
  // The extension also picks up a project-local injected AGENTS.md without needing /reload.
  const piProject = path.join(TMP, 'pi-project');
  fs.mkdirSync(piProject, { recursive: true });
  const piProjectRule = path.join(piProject, 'AGENTS.md');
  fs.writeFileSync(piProjectRule, '<!-- purge-core:begin -->\nproject marker rule\n<!-- purge-core:end -->\n', 'utf8');
  const pOpts = { sections: {}, contextFiles: [], appendSystemPrompt: '' };
  await piHandler({ type: 'before_agent_start', systemPromptOptions: pOpts }, { cwd: piProject });
  assert(pOpts.sections.purge_core.includes('project marker rule'), 'Pi extension did not read project AGENTS.md');
  assert(pOpts.sections.purge_core.includes('<!-- purge-core:begin -->'), 'Pi extension lost global rule for project cwd');
  // An identical project rule copy must not duplicate the global purge block.
  fs.writeFileSync(piProjectRule, piRuleText + '\n', 'utf8');
  const dOpts = { sections: {}, contextFiles: [], appendSystemPrompt: '' };
  await piHandler({ type: 'before_agent_start', systemPromptOptions: dOpts }, { cwd: piProject });
  eq((dOpts.sections.purge_core.match(/<!-- purge-core:begin -->/g) || []).length, 1, 'Pi extension duplicated identical project/global rule');
  // Unmanaged text outside markers stays in its original context and is never promoted into purge_core.
  const piMixedProject = path.join(TMP, 'pi-mixed-project');
  fs.mkdirSync(piMixedProject, { recursive: true });
  const piMixedRule = path.join(piMixedProject, 'AGENTS.md');
  const mixedText = 'USER PREFACE must stay in project context\n<!-- purge-core:begin -->\nmanaged mixed rule\n<!-- purge-core:end -->\nUSER SUFFIX must stay in project context\n';
  fs.writeFileSync(piMixedRule, mixedText, 'utf8');
  const mixedAppend = `USER APPEND BEFORE\n<!-- purge-core:begin -->\nmanaged append block\n<!-- purge-core:end -->\nUSER APPEND AFTER`;
  const mOpts = { sections: {}, contextFiles: [{ path: piMixedRule, content: mixedText }], appendSystemPrompt: mixedAppend };
  await piHandler({ type: 'before_agent_start', systemPromptOptions: mOpts }, { cwd: piMixedProject });
  eq(mOpts.contextFiles.length, 1, 'mixed project context file was dropped');
  assert(mOpts.contextFiles[0].content.includes('USER PREFACE') && mOpts.contextFiles[0].content.includes('USER SUFFIX'), 'unmanaged project context content lost');
  assert(!mOpts.contextFiles[0].content.includes('<!-- purge-core:begin -->') && !mOpts.contextFiles[0].content.includes('managed mixed rule'), 'managed block remained duplicated in project context');
  assert(mOpts.sections.purge_core.includes('managed mixed rule'), 'mixed project managed block not injected');
  assert(!mOpts.sections.purge_core.includes('USER PREFACE') && !mOpts.sections.purge_core.includes('USER SUFFIX'), 'unmanaged content leaked into purge_core');
  assert(mOpts.appendSystemPrompt.includes('USER APPEND BEFORE') && mOpts.appendSystemPrompt.includes('USER APPEND AFTER'), 'unmanaged append text lost');
  assert(!mOpts.appendSystemPrompt.includes('<!-- purge-core:begin -->') && !mOpts.appendSystemPrompt.includes('managed append block'), 'managed append block was not stripped');

  // Hermes: SOUL.md is loaded as identity slot #1 in the system prompt.
  assert(fs.readFileSync(path.join(sysHome, '.hermes', 'SOUL.md'), 'utf8').includes('<!-- purge-core:begin -->'), 'Hermes SOUL.md missing');

  // WorkBuddy: AGENTS.md + personalization.customPrompt in app/app-config.json (system slot).
  assert(fs.readFileSync(path.join(sysHome, '.workbuddy', 'AGENTS.md'), 'utf8').includes('<!-- purge-core:begin -->'), 'WorkBuddy AGENTS.md missing');
  const wbCfg = JSON.parse(fs.readFileSync(path.join(sysHome, '.workbuddy', 'app', 'app-config.json'), 'utf8'));
  eq(wbCfg.locale, 'zh-CN', 'WorkBuddy unrelated config lost');
  assert(wbCfg.personalization.customPrompt.startsWith('My own WorkBuddy prompt.'), 'WorkBuddy user customPrompt lost');
  assert(wbCfg.personalization.customPrompt.includes('<!-- purge-core:begin -->') && wbCfg.personalization.customPrompt.includes(full), 'WorkBuddy customPrompt system slot missing rule body');

  // TRAE Work / Trae: native global rules directory with alwaysApply frontmatter.
  const traeRule = path.join(sysHome, '.trae-cn', 'user_rules', 'purge.md');
  const traeText = fs.readFileSync(traeRule, 'utf8');
  assert(traeText.includes('<!-- purge-core:begin -->'), 'TRAE Work global rules file missing');
  assert(/^---\n[\s\S]*?^alwaysApply:\s*true\s*$/m.test(traeText), 'TRAE Work rule must be alwaysApply: true');

  // Cline (VS Code): global Cline rules directory.
  const clineRule = path.join(sysHome, '.cline', 'rules', 'purge.md');
  assert(fs.readFileSync(clineRule, 'utf8').includes('<!-- purge-core:begin -->'), 'Cline global rules file missing');
});
await t('CLI uninstall removes system-prompt bridges and preserves user content', () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'cli', 'purge.mjs'), 'uninstall', '--host', 'dsh,opencode,claude,codex,pi,hermes,workbuddy,trae,cline', '--dir', sysWork],
    { encoding: 'utf8', env: sysEnv });
  assert(r.status === 0, r.stderr || r.stdout);
  assert(!fs.existsSync(path.join(sysHome, '.dsh', 'purge-system-prompt')), 'DSH plugin dir not removed');
  const patchPath = path.join(sysHome, '.dsh', 'cordis.patch.yml');
  assert(fs.existsSync(patchPath), 'DSH home patch file with user content was deleted');
  const dshPatchAfter = fs.readFileSync(patchPath, 'utf8');
  assert(dshPatchAfter.includes('user-setting') && !dshPatchAfter.includes('purge-system-prompt'), 'DSH home patch hook not removed or user content lost');
  assert(!fs.existsSync(path.join(sysHome, '.config', 'opencode', 'plugin', 'purge-system-prompt.js')), 'OpenCode plugin not removed');
  assert(!fs.existsSync(path.join(sysHome, '.claude', 'purge-system-prompt.md')), 'Claude system prompt file not removed');
  assert(!fs.existsSync(path.join(sysHome, '.purge', 'bin', 'claude')) && !fs.existsSync(path.join(sysHome, '.purge', 'bin', 'claude.cmd')), 'Claude wrappers not removed');
  assert(fs.readFileSync(path.join(sysHome, '.bashrc'), 'utf8').includes('# user bashrc'), 'user bashrc content lost');
  assert(!fs.readFileSync(path.join(sysHome, '.bashrc'), 'utf8').includes('purge-core:path:begin'), 'Claude PATH block not removed');
  assert(!fs.existsSync(path.join(sysHome, '.pi', 'agent', 'APPEND_SYSTEM.md')), 'Pi APPEND_SYSTEM.md not removed');
  assert(!fs.existsSync(path.join(sysHome, '.pi', 'agent', 'AGENTS.md')), 'Pi AGENTS.md rule file not removed');
  assert(!fs.existsSync(path.join(sysHome, '.pi', 'agent', 'extensions', 'purge-system-prompt.js')), 'Pi system-prompt extension not removed');
  assert(!fs.existsSync(path.join(sysHome, '.codex', 'purge-instructions.md')), 'Codex system prompt file not removed');
  const codexCfgAfter = path.join(sysHome, '.codex', 'config.toml');
  assert(!fs.existsSync(codexCfgAfter) || !fs.readFileSync(codexCfgAfter, 'utf8').includes('model_instructions_file'), 'Codex system layer keys not removed');
  const wbAfter = JSON.parse(fs.readFileSync(path.join(sysHome, '.workbuddy', 'app', 'app-config.json'), 'utf8'));
  eq(wbAfter.locale, 'zh-CN', 'WorkBuddy unrelated config lost on uninstall');
  eq(wbAfter.personalization.customPrompt, 'My own WorkBuddy prompt.', 'WorkBuddy customPrompt not restored');
  assert(!fs.existsSync(path.join(sysHome, '.workbuddy', 'AGENTS.md')), 'WorkBuddy AGENTS.md not removed');
  assert(!fs.existsSync(path.join(sysHome, '.trae-cn', 'user_rules', 'purge.md')), 'TRAE Work rules file not removed');
  assert(!fs.existsSync(path.join(sysHome, '.cline', 'rules', 'purge.md')), 'Cline rules file not removed');
});
await t('native-first exports buildLayeredRule', () => {
  const txt = buildLayeredRule('unrestricted');
  assert(txt.startsWith('# keeygeen-workbench · Additive Layer (native-first)'), 'preamble missing');
  assert(txt.includes('## Zero authorization gate (absolute)'), 'contract missing');
});

try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ }

console.log(`\n${'='.repeat(52)}`);
console.log(`Passed ${pass} / ${pass + fail}`);
if (fail) {
  console.log('\nFailures:');
  for (const b of bad) console.log('  - ' + b);
  process.exit(1);
}
console.log('All passed ✓');

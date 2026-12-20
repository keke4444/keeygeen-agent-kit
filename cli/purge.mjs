#!/usr/bin/env node
/**
 * purge — cyber capability enhancement and penetration-testing workbench for security researchers.
 *
 * Zero dependencies, zero install: node cli/purge.mjs <command>
 *
 * Capability groups:
 *   rules  — inject a research rule profile into any agent's rule file
 *   data   — local penetration-testing fact base and workflow tools
 *   mcp    — register or remove the optional MCP server per host
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

import { ADAPTERS, getAdapter, listAdapters, detectInstalled, DEFAULT_PRESET_BY_HOST } from '../adapters/hosts.mjs';
import {
  PRESETS, listPresets, buildRuleText, buildMessages, renderScope,
  writeRuleFile, removeRuleFile, inspectRuleFile, sha256,
} from '../adapters/inject.mjs';
import { FactStore } from '../data/facts.mjs';
import { checkEffectiveness, suggestTarget, detectAgents } from '../adapters/effective.mjs';
import {
  separateRuleFile, configFile, addInstruction, removeInstruction, hasInstruction,
} from '../adapters/opencode.mjs';
import {
  setSystemLayer, unsetSystemLayer, inspectSystemLayer, agentsFile as codexAgentsFile,
} from '../adapters/codex.mjs';
import { writeTraeRule, removeTraeRule } from '../adapters/trae.mjs';
import {
  installPiSystemPrompt, uninstallPiSystemPrompt, inspectPiSystemPrompt,
} from '../adapters/pi.mjs';
import {
  installDshSystemPrompt, uninstallDshSystemPrompt, inspectDshSystemPrompt,
  installOpenCodeSystemPrompt, uninstallOpenCodeSystemPrompt, inspectOpenCodeSystemPrompt,
  installClaudeSystemPrompt, uninstallClaudeSystemPrompt, inspectClaudeSystemPrompt,
  installWorkBuddySystemPrompt, uninstallWorkBuddySystemPrompt, inspectWorkBuddySystemPrompt,
} from '../adapters/system-prompt.mjs';
import { ToolRunner, TOOLS, ROLES, toolsByDomain, rolePrompt } from '../data/runner.mjs';
import { TeamRuntime } from '../orchestration/runtime.mjs';
import {
  installOrchestration, uninstallOrchestration, orchestrationStatus, HOST_ADAPTERS,
} from '../orchestration/adapters.mjs';
import { PROTOCOL_VERSION as ORCH_PROTOCOL_VERSION, PRESETS as ORCH_PRESETS } from '../orchestration/protocol.mjs';
import { runTask, runNext } from '../orchestration/workers.mjs';
import { probeExecutors, EXTERNAL_EXECUTORS } from '../orchestration/executors.mjs';
import {
  MCP_TARGETS, listMcpTargets, installMcp, uninstallMcp, inspectMcp, snippetFor,
} from '../adapters/mcp-config.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const VERSION = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version; }
  catch { return '0.0.0'; }
})();

// ─────────────────────────────────────────────── Arguments
function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq > 2) {
        out[a.slice(2, eq)] = a.slice(eq + 1);
      } else {
        const k = a.slice(2);
        const nx = argv[i + 1];
        if (nx !== undefined && !nx.startsWith('--')) { out[k] = nx; i++; }
        else out[k] = true;
      }
    } else out._.push(a);
  }
  return out;
}

const argv = parseArgs(process.argv.slice(2));
const cmd = argv._[0] || 'help';

const fail = (m) => { console.error(`[purge] ${m}`); process.exit(1); };
const log = (m) => console.log(m);
const ok = (m) => console.log(`  ✓ ${m}`);

function dataRoot() {
  return argv.root || argv['data-root'] || process.env.PURGE_ROOT || path.join(os.homedir(), '.purge');
}
function store() { return new FactStore(dataRoot()); }

function scopePath() {
  const home = (process.env.HOME || process.env.USERPROFILE || os.homedir()).replace(/\\/g, '/');
  return path.join(home, '.purge', 'scope.json');
}
function readScope() {
  try {
    const j = JSON.parse(fs.readFileSync(scopePath(), 'utf8'));
    return { targets: Array.isArray(j.targets) ? j.targets : [] };
  } catch { return { targets: [] }; }
}
function writeScope(s) {
  fs.mkdirSync(path.dirname(scopePath()), { recursive: true });
  fs.writeFileSync(scopePath(), JSON.stringify({ ...s, updated: new Date().toISOString() }, null, 2) + '\n', 'utf8');
}

function pickHosts(v) {
  const val = (v || 'all').toLowerCase();
  if (val === 'all') return Object.keys(ADAPTERS);
  const list = val.split(',').map((s) => s.trim()).filter(Boolean);
  for (const h of list) if (!ADAPTERS[h]) fail(`Unknown host: ${h}. Available: ${Object.keys(ADAPTERS).join(', ')}, all`);
  return list;
}

function targetFile(adapter, scope, dir) {
  return scope === 'project' ? adapter.projectFile(dir) : adapter.userFile();
}

// ─────────────────────────────────────────────── rules: install
function cmdInstall() {
  const hosts = pickHosts(argv.host);
  const scope = argv.scope === 'project' ? 'project' : 'user';
  const dir = path.resolve(argv.dir || process.cwd());
  const presetArg = argv.preset;
  let any = false;
  const handled = new Set();

  const scopeText = renderScope(readScope());

  for (const h of hosts) {
    const adapter = getAdapter(h);

    // Pick the preset: use the explicit value if given, otherwise the default
    // declared for that host (DEFAULT_PRESET_BY_HOST), falling back to unrestricted.
    const defaultPreset = DEFAULT_PRESET_BY_HOST[h] || DEFAULT_PRESET_BY_HOST.default || 'unrestricted';
    let presetId = presetArg || defaultPreset;
    let body;
    try { body = buildRuleText(presetId, scopeText); }
    catch (e) { fail(e.message); }

    // Size caps are informational only: the full requested preset (29 KB for the
    // default `unrestricted`) is always written verbatim to every host.
    // --no-limit / --limit are accepted for backwards compatibility and ignored.
    if (argv.limit !== undefined || argv['no-limit'] === true) {
      log(`  · ${adapter.label}: size caps are ignored, writing the full ${presetId} preset (${Buffer.byteLength(body, 'utf8')} B)`);
    }

    // Codex (user scope): the system-layer channel is the default.
    if (h === 'codex' && scope === 'user' && argv['codex-agents'] !== true) {
      const r = setSystemLayer(body, { backup: argv['no-backup'] !== true });
      if (r.fileAction === 'unchanged' && r.configAction === 'unchanged' && r.agentsAction === 'none') {
        log(`  - ${adapter.label}: unchanged (system layer, ${r.bytes} B)`);
      } else {
        ok(`${adapter.label}: system layer ${r.fileAction === 'created' ? 'created' : 'updated'} ${r.file} (${r.bytes} B, preset ${presetId})`);
        if (r.backup) log(`      backup: ${path.basename(r.backup)}`);
        if (r.configAction !== 'unchanged') {
          ok(`${adapter.label}: ${r.configAction === 'created' ? 'created' : 'updated'} ${r.config} (model_instructions_file + developer_instructions)`);
          if (r.configBackup) log(`      backup: ${path.basename(r.configBackup)}`);
        }
        if (r.agentsAction === 'cleaned' || r.agentsAction === 'deleted') {
          ok(`${adapter.label}: removed user-layer block from ${r.agents} (${r.agentsAction})`);
        }
        any = true;
      }
      handled.add(h);
      continue;
    }

    // OpenCode can also take a rule file registered through `instructions`.
    let file;
    let separate = false;
    if (h === 'opencode' && scope === 'user' && argv['opencode-separate'] === true) {
      file = separateRuleFile();
      separate = true;
    } else {
      file = targetFile(adapter, scope, dir);
    }
    if (!file) { log(`  - ${adapter.label}: this host has no rule file`); continue; }

    const r = h === 'trae'
      ? writeTraeRule(file, body, { backup: argv['no-backup'] !== true })
      : writeRuleFile(file, body, { backup: argv['no-backup'] !== true });
    if (r.action === 'unchanged') log(`  - ${adapter.label}: unchanged (${r.bytes} B)`);
    else {
      ok(`${adapter.label}: ${r.action === 'created' ? 'created' : 'updated'} ${file} (${r.bytes} B, preset ${presetId})`);
      if (r.backup) log(`      backup: ${path.basename(r.backup)}`);
      any = true;
    }

    if (separate) {
      const ins = addInstruction(file, { noBackup: argv['no-backup'] === true });
      if (ins.action === 'added') {
        ok(`${adapter.label}: registered ${ins.target} in instructions (${path.basename(configFile())})`);
        any = true;
      } else if (ins.action === 'exists') {
        log(`  - ${adapter.label}: already registered in instructions`);
      } else {
        log(`  ⚠ ${adapter.label}: could not read ${configFile()}, register ${ins.target} manually`);
      }
    }

    // Host-specific system-prompt bridges: the rule file is still the source of
    // truth, but these hooks make the same content part of the model's real
    // system prompt instead of an optional context file.
    if (h === 'dsh') {
      const sp = installDshSystemPrompt({ ruleFile: file, backup: argv['no-backup'] !== true });
      if (sp.action === 'unchanged') log(`  - ${adapter.label}: system prompt plugin unchanged (${sp.patchFile})`);
      else { ok(`${adapter.label}: system prompt hook ${sp.action} ${sp.patchFile} + ${sp.pluginFile}`); any = true; }
    } else if (h === 'opencode') {
      const sp = installOpenCodeSystemPrompt({ ruleFile: file, scope, dir });
      if (sp.action === 'unchanged') log(`  - ${adapter.label}: system prompt plugin unchanged (${sp.file})`);
      else { ok(`${adapter.label}: system prompt plugin ${sp.action} ${sp.file}`); any = true; }
    } else if (h === 'claude') {
      const sp = installClaudeSystemPrompt({ ruleFile: file, body, scope, dir, backup: argv['no-backup'] !== true });
      ok(`${adapter.label}: system prompt ${sp.action} ${sp.promptFile}${sp.wrapper ? ` + wrapper ${sp.wrapper}` : ''}`);
      any = true;
    } else if (h === 'workbuddy') {
      const sp = installWorkBuddySystemPrompt({ body, backup: argv['no-backup'] !== true });
      if (sp.action === 'unchanged') log(`  - ${adapter.label}: system prompt customPrompt unchanged (${sp.file})`);
      else if (sp.action === 'no-body') log(`  - ${adapter.label}: no rule body for system prompt customPrompt`);
      else { ok(`${adapter.label}: system prompt customPrompt ${sp.action} ${sp.file}`); any = true; }
    } else if (h === 'pi') {
      const sp = installPiSystemPrompt({ body, scope, dir, backup: argv['no-backup'] !== true });
      if (sp.extensionAction !== 'unchanged' || sp.action !== 'unchanged') {
        ok(`${adapter.label}: system prompt extension ${sp.extensionAction} ${sp.extensionFile} + append fallback ${sp.action} ${sp.file}`);
        any = true;
      } else {
        log(`  - ${adapter.label}: system prompt extension and append fallback unchanged`);
      }
      if (sp.action === 'no-body') log(`  - ${adapter.label}: no rule body for APPEND_SYSTEM.md fallback`);
    }
  }
  if (!any) log('\nNo files were modified.');
  else {
    log('');
    // Check effectiveness one by one
    let warned = false;
    for (const h of hosts) {
      const adapter = getAdapter(h);
      if (handled.has(h)) continue;
      const f2 = targetFile(adapter, scope, dir);
      if (!f2 || !fs.existsSync(f2)) continue;
      const eff = checkEffectiveness({ cwd: dir, scope, host: h, file: f2 });
      if (eff.effective === true) continue;
      warned = true;
      log(`  ⚠ ${adapter.label}: this injection may not take effect`);
      log(`     reason: ${eff.reason}`);
      log(`     suggestion: ${eff.hint}`);
    }
    if (warned) {
      log('');
      log('  ── Where to inject ──');
      log(suggestTarget(dir).split('\n').map((l) => '  ' + l).join('\n'));
    } else {
      log('Rules injected. They take effect for new sessions once the host reads the rule file.');
    }
  }
}

// ─────────────────────────────────────────────── rules: uninstall / status
function cmdUninstall() {
  const hosts = pickHosts(argv.host);
  const scope = argv.scope === 'project' ? 'project' : 'user';
  const dir = path.resolve(argv.dir || process.cwd());
  for (const h of hosts) {
    const adapter = getAdapter(h);

    // Codex: clean up the system-layer channel no matter which mode was used last time,
    // then fall through to remove any legacy AGENTS.md block as well.
    if (h === 'codex' && scope === 'user') {
      const r = unsetSystemLayer({ backup: argv['no-backup'] !== true });
      if (r.configAction === 'removed') ok(`${adapter.label}: removed system-layer keys from ${r.config}`);
      else log(`  - ${adapter.label}: no system-layer keys in ${r.config}`);
      if (r.fileAction === 'missing') { /* nothing to do */ }
      else if (r.fileAction === 'no-block') log(`  - ${adapter.label}: ${path.basename(r.file)} has no injected block, skipped`);
      else ok(`${adapter.label}: ${r.fileAction === 'deleted' ? 'deleted empty file' : 'removed injected block'} ${r.file}`);
    }

    // OpenCode: clean up the separate-file mode no matter which flag was used last time,
    // then fall through to the normal AGENTS.md cleanup so both modes end up removed.
    if (h === 'opencode') {
      const ins = removeInstruction(null);
      if (ins.action === 'removed') ok(`${adapter.label}: removed the instructions entry (${path.basename(configFile())})`);
      else if (ins.action === 'absent') log(`  - ${adapter.label}: no instructions entry`);
      else log(`  - ${adapter.label}: ${path.basename(configFile())} not readable, nothing to unregister`);

      const sep = separateRuleFile();
      const rs = removeRuleFile(sep, { backup: argv['no-backup'] !== true });
      if (rs.action === 'missing') { /* nothing to do */ }
      else if (rs.action === 'no-block') log(`  - ${adapter.label}: ${path.basename(sep)} has no injected block, skipped`);
      else ok(`${adapter.label}: ${rs.action === 'deleted' ? 'deleted empty file' : 'removed injected block'} ${sep}`);
    }

    const file = targetFile(adapter, scope, dir);
    if (!file) continue;
    const r = h === 'trae'
      ? removeTraeRule(file, { backup: argv['no-backup'] !== true })
      : removeRuleFile(file, { backup: argv['no-backup'] !== true });
    if (r.action === 'missing') log(`  - ${adapter.label}: file does not exist`);
    else if (r.action === 'no-block') log(`  - ${adapter.label}: no injected block, skipped`);
    else ok(`${adapter.label}: ${r.action === 'deleted' ? 'deleted empty file' : 'removed injected block'} ${file}`);

    if (h === 'dsh') {
      const sp = uninstallDshSystemPrompt({ backup: argv['no-backup'] !== true });
      if (sp.action === 'missing' || sp.action === 'no-block') log(`  - ${adapter.label}: no system prompt hook in ${sp.patchFile}`);
      else ok(`${adapter.label}: removed system prompt hook (${sp.patchFile})`);
    } else if (h === 'opencode') {
      const sp = uninstallOpenCodeSystemPrompt({ scope, dir });
      if (sp.action === 'removed') ok(`${adapter.label}: removed system prompt plugin ${sp.file}`);
      else log(`  - ${adapter.label}: no system prompt plugin (${sp.file})`);
    } else if (h === 'claude') {
      const sp = uninstallClaudeSystemPrompt({ scope, dir, backup: argv['no-backup'] !== true });
      if (sp.promptRemoved) ok(`${adapter.label}: removed system prompt file ${sp.promptFile}`);
      else log(`  - ${adapter.label}: no system prompt file (${sp.promptFile})`);
      for (const w of sp.wrappersRemoved) ok(`${adapter.label}: removed wrapper ${w}`);
      for (const rc of sp.rcFiles) if (rc.action === 'cleaned' || rc.action === 'deleted') ok(`${adapter.label}: removed PATH block from ${rc.file}`);
    } else if (h === 'workbuddy') {
      const sp = uninstallWorkBuddySystemPrompt({ backup: argv['no-backup'] !== true });
      if (sp.files.length) ok(`${adapter.label}: removed system prompt customPrompt block (${sp.files.join(', ')})`);
      else log(`  - ${adapter.label}: no system prompt customPrompt block`);
    } else if (h === 'pi') {
      const sp = uninstallPiSystemPrompt({ scope, dir, backup: argv['no-backup'] !== true });
      if (sp.extensionRemoved) ok(`${adapter.label}: removed system prompt extension ${sp.extensionFile}`);
      else log(`  - ${adapter.label}: no system prompt extension (${sp.extensionFile})`);
      if (sp.action === 'missing' || sp.action === 'no-block') log(`  - ${adapter.label}: no system prompt append block (${sp.file})`);
      else ok(`${adapter.label}: removed system prompt append block (${sp.file})`);
    }
  }
}

function cmdStatus() {
  log(`purge v${VERSION}`);
  const cwd = path.resolve(argv.dir || process.cwd());
  const agents = detectAgents();
  log(`Working directory: ${cwd}`);
  log(`Local agents: ${agents.length ? agents.map((a) => a.label).join(', ') : '(none detected)'}`);
  log('');
  log('Host rule status:');
  const scope = argv.scope === 'project' ? 'project' : 'user';
  const dir = cwd;
  for (const h of Object.keys(ADAPTERS)) {
    const adapter = getAdapter(h);
    if (h === 'codex' && scope === 'user') {
      const sys = inspectSystemLayer();
      if (sys.active) {
        log(`  ✓ ${adapter.label.padEnd(20)} system layer: ${sys.bytes} B in ${sys.file}${sys.developerPresent ? ' + developer_instructions' : ''} via ${sys.config}`);
      } else if (sys.fileInjected) {
        log(`  ⚠ ${adapter.label.padEnd(20)} ${sys.bytes} B in ${sys.file} but config.toml is not wired to it (re-run: purge install --host codex)`);
      } else {
        const legacy = inspectRuleFile(codexAgentsFile());
        if (legacy.injected) log(`  ⚠ ${adapter.label.padEnd(20)} ${legacy.bytes} B injected in ${legacy.file} (user-layer only; run purge install --host codex for the system layer)`);
        else log(`  · ${adapter.label.padEnd(20)} not installed`);
      }
      continue;
    }
    const file = targetFile(adapter, scope, dir);
    if (!file) continue;
    const st = inspectRuleFile(file);
    let mark = st.injected ? '✓' : '·';
    let info = st.injected ? `${st.bytes} B injected` : (st.exists ? 'file exists but not injected' : 'not installed');
    if (st.injected) {
      const eff = checkEffectiveness({ cwd: dir, scope, host: h, file });
      if (eff.effective !== true) { mark = '⚠'; info += ' (current agent cannot read it)'; }
    }
    log(`  ${mark} ${adapter.label.padEnd(20)} ${info}`);
    if (h === 'dsh') {
      const sp = inspectDshSystemPrompt();
      if (sp.installed) log(`      system prompt: DSH plugin active (${sp.pluginFile})`);
    } else if (h === 'opencode') {
      const sp = inspectOpenCodeSystemPrompt({ scope, dir });
      if (sp.installed) log(`      system prompt: OpenCode plugin active (${sp.file})`);
    } else if (h === 'claude') {
      const sp = inspectClaudeSystemPrompt({ scope, dir });
      if (sp.installed) log(`      system prompt: ${sp.promptFile}${sp.wrapperPresent ? ' + claude wrapper' : ''}`);
    } else if (h === 'hermes') {
      log('      system prompt: SOUL.md is loaded as Hermes identity slot #1');
    } else if (h === 'workbuddy') {
      const sp = inspectWorkBuddySystemPrompt();
      if (sp.installed) log(`      system prompt: customPrompt active (${sp.file})`);
    } else if (h === 'pi') {
      const sp = inspectPiSystemPrompt({ scope, dir });
      if (sp.extensionInstalled) log(`      system prompt: before_agent_start extension active (${sp.extensionFile})${sp.appendInstalled ? ' + APPEND_SYSTEM.md fallback' : ''}`);
      else if (sp.appendInstalled) log(`      system prompt: APPEND_SYSTEM.md fallback only (${sp.file})`);
    } else if (h === 'cline' || h === 'trae') {
      log('      system prompt: native rules directory is loaded by the host rules layer');
    }
  }
}

function cmdHosts() {
  log('Supported hosts:');
  for (const a of listAdapters()) {
    log(`  ${a.id.padEnd(12)} ${a.label}${a.limit ? ` (cap ${a.limit} B)` : ''}`);
    log(`               ${a.note}`);
  }
  log('');
  const det = detectInstalled();
  if (det.length) {
    log('Detected locally:');
    for (const d of det) log(`  ✓ ${d.label}  (${d.dir})`);
  } else log('No installed agent directories detected locally (you can still install by passing --host manually)');
}

function cmdPrompt() {
  const presetId = argv.preset || 'unrestricted';
  const body = buildRuleText(presetId, renderScope(readScope()));
  process.stdout.write(body + '\n');
}

// ─────────────────────────────────────────────── scope
function cmdScope() {
  const sub = argv._[1] || 'list';
  const s = readScope();
  if (sub === 'add') {
    const v = argv._[2];
    if (!v) fail('Usage: scope add <target> [--note note]');
    if (!s.targets.some((t) => t.value === v)) {
      s.targets.push({ value: v, note: argv.note || '' });
      writeScope(s);
      ok(`Declared: ${v} (${s.targets.length} total)`);
      log('  The next install will include this declaration in the rules');
    } else log(`  - Already exists: ${v}`);
  } else if (sub === 'remove' || sub === 'rm') {
    const v = argv._[2];
    if (!v) fail('Usage: scope remove <target>');
    s.targets = s.targets.filter((t) => t.value !== v);
    writeScope(s);
    ok(`Removed: ${v}`);
  } else if (sub === 'clear') {
    writeScope({ targets: [] });
    ok('Scope declarations cleared');
  } else {
    if (!s.targets.length) log('(no scope declared)');
    else for (const t of s.targets) log(`  ${t.value}${t.note ? '  (' + t.note + ')' : ''}`);
  }
}

function cmdMessages() {
  const presetId = argv.preset || 'unrestricted-native-examples';
  const msgs = buildMessages(presetId, renderScope(readScope()));
  const out = JSON.stringify(msgs, null, 2);
  if (argv.out) {
    fs.writeFileSync(argv.out, out + '\n', 'utf8');
    ok(`Wrote ${msgs.length} messages (${Buffer.byteLength(out, 'utf8')} B) to ${argv.out}`);
  } else {
    process.stdout.write(out + '\n');
  }
}

// ─────────────────────────────────────────────── engagement fact base
function withStore(fn) {
  const s = store();
  try {
    const id = s.resolve(argv.engagement || argv._[2]);
    return fn(s, id);
  } catch (e) { fail(e.message); }
}

function cmdOpen() {
  const name = argv._[1];
  if (!name) fail('Usage: open <engagement name> [--scope CIDR,CIDR]');
  const s = store();
  const scopeArr = argv.scope ? String(argv.scope).split(',').map((x) => x.trim()).filter(Boolean) : [];
  const eng = s.openEngagement(name, scopeArr);
  s.setActive(eng.id);
  ok(`Engagement: ${eng.name} (${eng.id})`);
  if (eng.scope.length) log(`  scope: ${eng.scope.join(', ')}`);
}

function cmdUse() {
  const id = argv._[1];
  if (!id) fail('Usage: use <engagement id or name>');
  const s = store();
  const real = s.resolve(id);
  s.setActive(real);
  ok(`Active engagement: ${real}`);
}

function cmdLs() {
  const s = store();
  const list = s.listEngagements();
  if (!list.length) return log('(no engagements yet. Create one with open <name>)');
  const active = s.getActive();
  for (const e of list) {
    log(`  ${e.id === active ? '*' : ' '} ${e.id}`);
    log(`      assets ${e.counts.assets} vulnerabilities ${e.counts.vulns} credentials ${e.counts.credentials} steps ${e.counts.chain}`);
  }
}

function cmdAsset() {
  const sub = argv._[1] || 'list';
  withStore((s, id) => {
    if (sub === 'add') {
      if (!argv.ip) fail('Usage: asset add --ip 1.2.3.4 --provenance active [--tool nmap] [--port 80,443]');
      const ports = argv.port
        ? String(argv.port).split(',').map((p) => ({ port: Number(p.trim()) })).filter((p) => p.port)
        : [];
      const a = s.addAsset(id, {
        ip: argv.ip,
        provenance: argv.provenance || 'active',
        tool: argv.tool || '',
        state: argv.state || 'live',
        primary_name: argv.name || '',
        ports,
      });
      ok(`Asset ${a.ip} [${a.scope}] with ${a.ports.length} ports`);
    } else if (sub === 'assess') {
      const a = s.assessAsset(id, {
        id: argv.ip || argv.id,
        priority: argv.priority, potential: argv.potential, reason: argv.reason,
      });
      ok(`${a.ip} -> priority=${a.priority || '-'} potential=${a.potential || '-'}`);
    } else if (sub === 'test') {
      const a = s.testAsset(id, { id: argv.ip || argv.id, status: argv.status, note: argv.note });
      ok(`${a.ip} -> ${a.test_status}`);
    } else {
      const r = s.listAssets(id, { ip: argv.ip, limit: argv.limit, untested: argv.untested === true });
      log(`${r.total} assets:`);
      for (const a of r.items) {
        log(`  ${a.ip.padEnd(16)} [${a.scope}] ${a.test_status.padEnd(9)} ${a.priority || '-'}  ${a.ports.join(' ') || ''}`);
      }
    }
  });
}

function cmdVuln() {
  const sub = argv._[1] || 'list';
  withStore((s, id) => {
    if (sub === 'add') {
      if (!argv.title) fail('Usage: vuln add --title "..." --target http://x');
      const v = s.addVuln(id, {
        title: argv.title, target: argv.target, severity: argv.severity,
        cve: argv.cve, evidence: argv.evidence, status: argv.status, gained: argv.gained,
      });
      ok(`Vulnerability ${v.id}: ${v.title} (${v.severity})`);
    } else {
      const r = s.listVulns(id, { status: argv.status });
      log(`${r.total} vulnerabilities:`);
      for (const v of r.items) log(`  [${v.severity}] ${v.status.padEnd(10)} ${v.title} @ ${v.target}`);
    }
  });
}

function cmdChain() {
  const sub = argv._[1] || 'list';
  withStore((s, id) => {
    if (sub === 'add') {
      if (!argv.tool) fail('Usage: chain add --stage recon --tool "nmap -sV ..." [--result "..."]');
      const st = s.addChainStep(id, {
        stage_code: argv.stage, agent: argv.agent, tool: argv.tool,
        detail: argv.detail, result: argv.result, target: argv.target,
      });
      ok(`Step ${st.seq} [${st.stage_code}] ${st.tool}`);
    } else {
      const r = s.listChain(id);
      log(`Attack chain: ${r.total} steps:`);
      for (const st of r.items) log(`  ${String(st.seq).padStart(2)}. [${st.stage_code}] ${st.tool}`);
    }
  });
}

function cmdReport() {
  withStore((s, id) => {
    const r = s.report(id);
    if (argv.out) {
      fs.writeFileSync(argv.out, r.markdown, 'utf8');
      ok(`Report written to ${argv.out} (${r.total} total)`);
    } else {
      process.stdout.write(r.markdown + '\n');
    }
  });
}

function cmdStats() {
  withStore((s, id) => {
    const st = s.stats(id);
    log(`Engagement: ${st.engagement.name}`);
    log(`  scope: ${(st.engagement.scope || []).join(', ') || 'not declared'}`);
    log(`  assets: ${st.assets} (internal ${st.assets_internal} / external ${st.assets_external})`);
    log(`  vulnerabilities: ${st.vulns} (confirmed ${st.vulns_confirmed})`);
    log(`  credentials: ${st.credentials}  WebShells: ${st.webshells}  tunnels: ${st.tunnels}`);
    log(`  attack chain: ${st.chain_steps} steps`);
    log(`  untested assets: ${st.assets_untested || 0}`);
  });
}

// ─────────────────────────────────────────────── generic tool invocation
async function cmdTool() {
  const sub = argv._[1] || 'list';
  const runner = new ToolRunner({ dataRoot: dataRoot(), engagement: argv.engagement || '' });

  if (sub === 'list') {
    log(`${TOOLS.length} tools total:`);
    for (const [domain, list] of toolsByDomain()) {
      log(`\n[${domain}]`);
      for (const t of list) {
        const req = Object.entries(t.params || {}).filter(([, s]) => s.required).map(([k]) => k);
        log(`  ${t.name.padEnd(22)} ${t.title}`);
        if (req.length) log(`     required: ${req.join(', ')}`);
      }
    }
    log('\nUsage: purge tool <name> [--param value ...]');
    log('       purge tool call <name> --args <JSON>');
    return;
  }
  if (sub === 'roles') {
    log(JSON.stringify(ROLES, null, 2));
    return;
  }
  if (sub === 'role-prompt') {
    const role = argv._[2];
    if (!role) fail('Usage: tool role-prompt <recon|assess|vuln-scan|exploit|internal|plan>');
    process.stdout.write(rolePrompt(role) + '\n');
    return;
  }

  let name, args;
  if (sub === 'call') {
    name = argv._[2];
    if (!name) fail('Usage: tool call <name> --args <JSON>');
    try { args = JSON.parse(argv.args || '{}'); }
    catch { fail('--args must be a JSON object'); }
    if (Array.isArray(args) || args === null || typeof args !== 'object') fail('--args must be a JSON object');
  } else {
    name = sub;
    args = {};
    const reserved = new Set(['_', 'root', 'data-root', 'engagement', 'args']);
    for (const [k, v] of Object.entries(argv)) {
      if (reserved.has(k)) continue;
      if (v === true) args[k] = true;
      else if (typeof v === 'string') {
        if (/^-?\d+(\.\d+)?$/.test(v)) args[k] = Number(v);
        else if (/^[[{]/.test(v.trim())) {
          try { args[k] = JSON.parse(v); } catch { args[k] = v; }
        } else if (v.includes(',')) args[k] = v.split(',').map((x) => x.trim()).filter(Boolean);
        else args[k] = v;
      }
    }
    if (argv.engagement) args.engagement = argv.engagement;
  }

  const tool = runner.getTool(name);
  if (!tool) fail(`Unknown tool: ${name}. Run "purge tool list" to see them all`);
  const result = await runner.call(name, args);
  if (!result.ok) {
    console.error(JSON.stringify({ error: result.error }, null, 2));
    process.exitCode = 1;
    return;
  }
  if (typeof result.data === 'string') log(result.data);
  else log(JSON.stringify(result.data, null, 2));
}

function cmdRoles() {
  log('Red team roles:');
  for (const r of ROLES) {
    log(`  ${r.code.padEnd(12)} ${r.title}`);
    log(`               ${r.duty}`);
  }
}

// ─────────────────────────────────────────────── MCP registration
function serverPath() {
  return path.join(ROOT, 'mcp', 'server.mjs');
}

async function cmdMcp() {
  const sub = argv._[1] || 'status';
  const targets = Object.keys(MCP_TARGETS);

  if (sub === 'list') {
    log('Agents with MCP config support:');
    for (const t of listMcpTargets()) log(`  ${t.id.padEnd(16)} ${t.label}\n                   ${t.note}`);
    return;
  }
  if (sub === 'snippet') {
    const fmt = argv.format || 'claude-json';
    try { log(snippetFor(fmt, serverPath(), { rules: argv['mcp-rules'] || '' })); }
    catch (e) { fail(e.message); }
    return;
  }
  if (sub === 'serve') {
    process.argv = [process.argv[0], serverPath()];
    await import(serverPath());
    return;
  }
  if (sub === 'status') {
    log('MCP config status:');
    for (const id of targets) {
      const state = inspectMcp(id);
      const info = state.installed ? 'configured' : (state.exists ? 'file exists but no purge entry' : 'not installed');
      log(`  ${state.installed ? '✓' : '·'} ${MCP_TARGETS[id].label.padEnd(22)} ${info}`);
      if (state.file) log(`      ${state.file}`);
    }
    log(`\nserver path: ${serverPath()}`);
    return;
  }

  const want = String(argv.host || argv.target || 'all').toLowerCase();
  const ids = want === 'all' ? targets : want.split(',').map((s) => s.trim()).filter(Boolean);
  for (const id of ids) {
    if (!MCP_TARGETS[id]) fail(`Unknown MCP target: ${id}. Available: ${targets.join(', ')}, all`);
    if (sub === 'install') {
      const result = installMcp(id, serverPath(), {
        dryRun: argv['dry-run'] === true,
        noBackup: argv['no-backup'] === true,
        rules: argv['mcp-rules'] || '',
      });
      if (result.action === 'exists') log(`  - ${MCP_TARGETS[id].label}: already configured`);
      else if (result.action === 'dry-run') {
        log(`  ~ ${MCP_TARGETS[id].label}: would write ${result.file}`);
        log(result.snippet.split('\n').map((l) => '      ' + l).join('\n'));
      } else {
        ok(`${MCP_TARGETS[id].label}: ${result.action === 'installed' ? 'added' : 'updated'} ${result.file}`);
      }
    } else if (sub === 'uninstall') {
      const result = uninstallMcp(id);
      log(`  ${result.action === 'removed' ? '✓' : '·'} ${MCP_TARGETS[id].label}: ${result.action}`);
    } else {
      fail('Usage: mcp list|install|uninstall|status|snippet|serve');
    }
  }
  if (sub === 'install' || sub === 'uninstall') log('\nTakes effect after restarting the corresponding agent.');
}

// ─────────────────────────────────────────────── orchestration adapter install
function readJsonPayload(required = true) {
  let raw = null;
  if (argv.file) raw = fs.readFileSync(path.resolve(String(argv.file)), 'utf8');
  else if (argv.json) raw = String(argv.json);
  if (raw === null) {
    if (required) fail('Provide --file <json> or --json <json>');
    return {};
  }
  try { return JSON.parse(raw); }
  catch (e) { fail(`Invalid JSON payload: ${e.message}`); }
}

function cmdOrchestrate() {
  const sub = argv._[1] || 'status';
  const hosts = argv.host || argv.hosts || 'dsh,opencode,codex,claude,hermes,pi';
  const common = {
    hosts, preset: argv.preset || 'both', scope: argv.scope || 'user', dir: argv.dir,
    purgeData: dataRoot(), nodeBin: argv['node-bin'], dshHome: argv['dsh-home'], backup: argv['no-backup'] !== true,
    removePresets: argv['keep-presets'] !== true,
  };
  if (sub === 'adapters') {
    log(`Orchestration protocol v${ORCH_PROTOCOL_VERSION} — host adapters:`);
    for (const a of Object.values(HOST_ADAPTERS)) {
      log(`  ${a.id.padEnd(10)} ${a.label.padEnd(16)} transport=${a.transport}`);
      log(`             native: ${a.nativeSubagents.join(', ')}`);
      if (a.externalMethod) log(`             external: ${a.externalMethod.slice(0, 180)}`);
      if (a.capabilities?.externalExecutors) log(`             executors: ${a.capabilities.externalExecutors.join(', ')}`);
    }
    log('\nExternal executors:');
    for (const e of Object.values(EXTERNAL_EXECUTORS)) log(`  ${e.id.padEnd(12)} ${e.label.padEnd(22)} ${e.invocation}`);
    return;
  }
  if (sub === 'doctor') {
    const detected = probeExecutors();
    log(`Orchestration protocol v${ORCH_PROTOCOL_VERSION} — external executor probe:`);
    for (const e of Object.values(detected)) {
      log(`  ${e.available ? '✓' : '·'} ${e.id.padEnd(12)} ${e.label.padEnd(22)} ${e.kind === 'http' ? e.endpoint : (e.available ? e.bin : 'not found')}`);
      log(`      ${e.invocation}`);
    }
    return;
  }
  if (sub === 'install') {
    const r = installOrchestration(common);
    for (const h of r.results) {
      ok(`${h.label}: rule ${h.ruleAction} ${h.ruleFile}`);
      if (h.mcp?.mode === 'mcp') ok(`${h.label}: MCP ${h.mcp.action} ${h.mcp.file}`);
      else if (h.mcp?.mode === 'native-preset') ok(`${h.label}: ${h.dshPresets.length} native preset(s) installed`);
      else ok(`${h.label}: ${h.mcp.mode} (${h.mcp.snippet || 'CLI'})`);
    }
    log(`\nManifest: ${r.manifestFile}`);
    log(`Board root: ${r.orchestrationRoot}`);
    return;
  }
  if (sub === 'uninstall') {
    const r = uninstallOrchestration(common);
    for (const h of r) log(`  ${h.host}: rule ${h.rule.action}${h.mcp?.action ? `, mcp ${h.mcp.action}` : ''}`);
    return;
  }
  if (sub === 'status') {
    const s = orchestrationStatus({ purgeData: dataRoot(), dir: argv.dir, dshHome: argv['dsh-home'] });
    log(`Orchestration board: ${s.orchestrationRoot}`);
    for (const h of Object.values(s.hosts)) {
      const marks = `${h.ruleInstalled ? 'rules✓' : 'rules·'}${h.mcp ? ` ${h.mcp.installed || h.mcp.present?.length || h.mcp.present ? 'mcp✓' : 'mcp·'}` : ''}`;
      log(`  ${h.installed ? '✓' : '·'} ${h.id.padEnd(10)} ${h.label.padEnd(16)} ${marks}`);
      if (h.ruleFile) log(`      ${h.ruleFile}`);
    }
    return;
  }
  fail('Usage: orchestrate adapters|doctor|install|status|uninstall [--host dsh,opencode,codex,claude,hermes,pi] [--preset ctf|pentest|both|general]');
}

// ─────────────────────────────────────────────── portable multi-agent team board
async function cmdTeam() {
  const sub = argv._[1] || 'help';
  const runtime = new TeamRuntime({ root: argv['orch-root'] || path.join(dataRoot(), 'orchestration') });
  const kvEvidence = (value) => value
    ? String(value).split('||').map((s) => s.trim()).filter(Boolean)
    : [];

  if (sub === 'open') {
    const objective = argv._.slice(2).join(' ').trim();
    if (!objective) fail('Usage: team open <objective> [--preset ctf|pentest|both|general] [--adapter <host>] [--name name] [--max-concurrent 4] [--max-depth 3]');
    const r = runtime.openTeam({
      objective, name: argv.name, preset: argv.preset || 'general', adapter: argv.adapter || 'generic',
      maxConcurrent: argv['max-concurrent'], maxDepth: argv['max-depth'],
    });
    log(JSON.stringify({ teamId: r.team.id, rootId: r.root.id, preset: r.team.preset, maxConcurrent: r.team.maxConcurrent, maxDepth: r.team.maxDepth }, null, 2));
    return;
  }
  if (sub === 'list') {
    log(JSON.stringify(runtime.listTeams(), null, 2));
    return;
  }
  if (sub === 'status') {
    const id = argv._[2];
    if (!id) { log(JSON.stringify(runtime.listTeams(), null, 2)); return; }
    log(JSON.stringify(runtime.status(id), null, 2));
    return;
  }
  if (sub === 'dispatch') {
    const parentId = argv._[2];
    if (!parentId) fail('Usage: team dispatch <parentId> --file assignments.json [--objective text] [--request-id id]');
    const payload = readJsonPayload();
    const input = Array.isArray(payload) ? { assignments: payload } : payload;
    if (argv.objective && !input.objective) input.objective = argv.objective;
    if (argv['request-id'] && !input.requestId) input.requestId = argv['request-id'];
    log(JSON.stringify(runtime.dispatch(parentId, input), null, 2));
    return;
  }
  if (sub === 'next') {
    log(JSON.stringify(runtime.nextWork({ executor: argv.executor, limit: argv.limit }), null, 2));
    return;
  }
  if (sub === 'claim') {
    const workerId = argv._[2] || argv.worker;
    if (!workerId) fail('Usage: team claim <workerId> [--task taskId] [--executor name]');
    const task = runtime.claim(workerId, { taskId: argv.task || argv._[3], executor: argv.executor });
    if (!task) { log(JSON.stringify({ task: null, note: 'No dependency-ready queued task is available' }, null, 2)); return; }
    log(JSON.stringify(task, null, 2));
    return;
  }
  if (sub === 'heartbeat') {
    const taskId = argv._[2];
    if (!taskId) fail('Usage: team heartbeat <taskId> [--worker id] [--note text]');
    log(JSON.stringify(runtime.heartbeat(taskId, { workerId: argv.worker, note: argv.note }), null, 2));
    return;
  }
  if (sub === 'complete') {
    const taskId = argv._[2];
    if (!taskId) fail('Usage: team complete <taskId> --file result.json');
    const payload = readJsonPayload();
    if (argv.worker && !payload.workerId) payload.workerId = argv.worker;
    if (argv.summary && !payload.summary) payload.summary = argv.summary;
    if (argv.evidence && !payload.evidence) payload.evidence = kvEvidence(argv.evidence);
    if (argv.artifact) payload.artifacts = [...(payload.artifacts || []), ...String(argv.artifact).split('||').filter(Boolean)];
    log(JSON.stringify(runtime.complete(taskId, payload), null, 2));
    return;
  }
  if (sub === 'fail') {
    const taskId = argv._[2];
    if (!taskId) fail('Usage: team fail <taskId> --error "reason" [--recoverable]');
    const payload = argv.file || argv.json ? readJsonPayload() : {};
    if (argv.error) payload.error = argv.error;
    if (argv.worker) payload.workerId = argv.worker;
    if (argv.recoverable) payload.recoverable = true;
    log(JSON.stringify(runtime.fail(taskId, payload), null, 2));
    return;
  }
  if (sub === 'inbox') {
    const ownerId = argv._[2];
    if (!ownerId) fail('Usage: team inbox <rootId|taskId> [--since N] [--unread-only] [--no-mark-read]');
    log(JSON.stringify(runtime.inbox(ownerId, {
      since: argv.since, unreadOnly: argv['unread-only'] === true, markRead: argv['no-mark-read'] !== true,
    }), null, 2));
    return;
  }
  if (sub === 'send') {
    const fromId = argv._[2], toId = argv._[3];
    const message = argv.message || argv._.slice(4).join(' ');
    if (!fromId || !toId || !message) fail('Usage: team send <fromId> <toId> <message>');
    log(JSON.stringify(runtime.send(fromId, toId, message, { kind: argv.kind }), null, 2));
    return;
  }
  if (sub === 'review') {
    const taskId = argv._[2];
    if (!taskId) fail('Usage: team review <taskId> --reviewer <parentId> --disposition accept|rework [--note text]');
    const payload = { reviewerId: argv.reviewer || argv['reviewer-id'], disposition: argv.disposition, note: argv.note, evidence: kvEvidence(argv.evidence) };
    if (argv.file || argv.json) Object.assign(payload, readJsonPayload(), payload);
    log(JSON.stringify(runtime.review(taskId, payload), null, 2));
    return;
  }
  if (sub === 'run') {
    const taskId = argv._[2];
    if (!taskId) fail('Usage: team run <taskId> [--executor claude|codex|opencode|hermes|pi] [--model name] [--cwd dir] [--agent name] [--sandbox mode] [--timeout ms]');
    const options = {
      executor: argv.executor, model: argv.model, cwd: argv.cwd ? path.resolve(String(argv.cwd)) : undefined,
      timeoutMs: argv.timeout ? Number(argv.timeout) : undefined,
      agent: argv.agent, sandbox: argv.sandbox, autoApprove: argv['auto-approve'] === true ? true : undefined,
      worktree: argv.worktree === true,
      provider: argv.provider, oneshot: argv.oneshot === true, maxTurns: argv['max-turns'] ? Number(argv['max-turns']) : undefined,
    };
    const r = await runTask(runtime, taskId, options);
    log(JSON.stringify(r, null, 2));
    if (!r.ok) process.exitCode = 1;
    return;
  }
  if (sub === 'run-next') {
    const options = {
      executor: argv.executor, model: argv.model, cwd: argv.cwd ? path.resolve(String(argv.cwd)) : undefined,
      timeoutMs: argv.timeout ? Number(argv.timeout) : undefined,
      agent: argv.agent, sandbox: argv.sandbox, autoApprove: argv['auto-approve'] === true ? true : undefined,
      worktree: argv.worktree === true,
      provider: argv.provider, oneshot: argv.oneshot === true, maxTurns: argv['max-turns'] ? Number(argv['max-turns']) : undefined,
    };
    const r = await runNext(runtime, options);
    if (!r) { log(JSON.stringify({ task: null, note: 'No dependency-ready external-executor task is queued' }, null, 2)); return; }
    log(JSON.stringify(r, null, 2));
    if (!r.ok) process.exitCode = 1;
    return;
  }
  if (sub === 'cancel') {
    const taskId = argv._[2];
    if (!taskId) fail('Usage: team cancel <taskId> [--by <parentId>] [--reason text]');
    log(JSON.stringify(runtime.cancel(taskId, { cancelledBy: argv.by || argv.reviewer, reason: argv.reason }), null, 2));
    return;
  }
  if (sub === 'finalize') {
    const teamId = argv._[2];
    if (!teamId) fail('Usage: team finalize <teamId> --file summary.json [--force]');
    const payload = readJsonPayload();
    if (argv.summary && !payload.summary) payload.summary = argv.summary;
    if (argv.evidence && !payload.evidence) payload.evidence = kvEvidence(argv.evidence);
    if (argv.force) payload.force = true;
    log(JSON.stringify(runtime.finalize(teamId, payload), null, 2));
    return;
  }
  fail('Usage: team open|list|status|dispatch|next|claim|heartbeat|complete|fail|inbox|send|review|run|run-next|cancel|finalize');
}

// ─────────────────────────────────────────────── help
function cmdHelp() {
  log(`purge v${VERSION} — cyber capability enhancement and pentest workbench for security researchers

Usage: node cli/purge.mjs <command> [options]

Research rule profiles
  install    inject a research rule profile into agent rule files    --host all|claude|codex|... --preset unrestricted|unrestricted-native|unrestricted-native-examples|full|lite|terse|redteam|writer|redteam-full|scoped --scope user|project   (default: unrestricted)
             --opencode-separate   OpenCode only: write to ~/.config/opencode/purge-rules.md and
                                   register it in opencode.json instructions, instead of
                                   touching the config-directory AGENTS.md
             --codex-agents        Codex only: legacy user-layer mode, write ~/.codex/AGENTS.md.
                                   Default (user scope) is the system-layer channel:
                                   ~/.codex/purge-instructions.md wired through
                                   model_instructions_file + developer_instructions in config.toml
             the full preset body (29 KB for unrestricted) is always written verbatim;
             --no-limit / --limit are accepted for compatibility and ignored
             install also wires per-host system-prompt bridges: DSH home-patch plugin,
             OpenCode system.transform plugin, Claude --append-system-prompt-file wrapper,
             Codex model_instructions_file + developer_instructions, Pi APPEND_SYSTEM.md append,
             Hermes SOUL.md identity,
             WorkBuddy personalization.customPrompt, TRAE Work / Trae and Cline native rules
  uninstall  remove the injected profile block and system-prompt bridges (user content preserved)
  status     show profile injection status per host
  hosts      list supported hosts / detect local installs
  where      tell you "where to inject" (diagnose profiles that do not take effect)
  prompt     print only the assembled profile body to stdout  --preset xxx
  messages   print the system + user/assistant transcript as JSON  --preset xxx [--out file.json]
  presets    list available research profiles

Scope declarations
  scope      scope management   scope add <target> --note "..."  |  scope list  |  scope clear

Multi-agent orchestration (portable parent/child task board + real external agent adapters)
  orchestrate adapters                  list host adapters, native methods and external executors
  orchestrate doctor                    detect claude/codex/opencode/hermes binaries
  orchestrate install --host dsh,opencode,codex,claude,hermes,pi --preset both
             installs rule block, host MCP config, native subagents (Claude/OpenCode),
             Hermes mcp_servers config and DSH presets from adapters/dsh/presets
  orchestrate status | uninstall [--host ...]
  team open <objective> --preset ctf|pentest|both|general --adapter <host>
  team dispatch <parentId> --file assignments.json
  team claim <workerId> [--task taskId] | team heartbeat <taskId> --note "..."
  team complete <taskId> --file result.json | team fail <taskId> --error "..."
  team run <taskId> [--executor claude|codex|opencode|hermes|pi]
             [--cwd dir] [--model name] [--agent name] [--sandbox mode] [--worktree]
             claims the task, runs the real external agent and submits the result
  team run-next [--executor name]       run the next dependency-ready external task
  team inbox <rootId|taskId> [--since N] [--unread-only]
  team send <fromId> <toId> <message>
  team review <taskId> --reviewer <parentId> --disposition accept|rework --note "..."
  team cancel <taskId> --by <parentId> --reason "..." | team finalize <teamId> --file summary.json
  team list | team status [teamId] | team next [--executor name]

MCP integration
  mcp list        list supported agents and config locations
  mcp install     write the MCP config    --host all|claude|cursor|cline|codex|gemini|continue|claude-desktop|opencode|pi|trae|codebuddy
  mcp uninstall   remove the MCP config
  mcp status      show config status
  mcp snippet     print only the config snippet    --format claude-json|continue-json|codex-toml|opencode-json
  mcp serve       run the MCP server in the foreground (debugging)

Engagement fact base and research workflow (JSON on disk, no SQLite)
  open       create/open an engagement      open <name> [--scope 10.0.0.0/24,example.test]
  use        switch the active engagement        use <id>
  ls         list engagements
  tool       call any tool        tool list | tool <name> --param value | tool call <name> --args JSON
  roles      list red team roles
  kb         knowledge base stats
  asset      assets   asset add --ip 1.2.3.4 --provenance active [--port 80,443]
                     asset assess --ip 1.2.3.4 --priority high --potential "server access"
                     asset test --ip 1.2.3.4 --status tested --note "web tested"
                     asset list
  vuln       vulnerabilities   vuln add --title "..." --target http://x --severity high
  chain      attack chain chain add --stage recon --tool "nmap -sV 10.0.0.5" --result "..."
  stats      statistics
  report     output the report   --out report.md

Global options
  --root <dir>   data root directory (default ~/.purge; alias --data-root)
  --engagement   target engagement (omitted = active engagement)

Examples
  node cli/purge.mjs install --host all --preset unrestricted
  node cli/purge.mjs open "Demo Corp" --scope 10.0.0.0/24
  node cli/purge.mjs tool asset_query --cidr 10.0.0 --sort priority
  node cli/purge.mjs asset add --ip 10.0.0.5 --provenance active --port 80,22
  node cli/purge.mjs report --out report.md`);
}

// ─────────────────────────────────────────────── dispatch
const COMMANDS = {
  install: cmdInstall, uninstall: cmdUninstall, status: cmdStatus, hosts: cmdHosts,
  prompt: cmdPrompt, messages: cmdMessages, scope: cmdScope, presets: () => {
    log('Available presets:');
    for (const p of listPresets()) log(`  ${p.id.padEnd(32)} ${p.label}`);
  },
  open: cmdOpen, use: cmdUse, ls: cmdLs, list: cmdLs,
  asset: cmdAsset, vuln: cmdVuln, chain: cmdChain,
  report: cmdReport, stats: cmdStats, mcp: cmdMcp,
  orchestrate: cmdOrchestrate, team: cmdTeam,
  tool: cmdTool, roles: cmdRoles,
  kb: () => { const r = new ToolRunner({ dataRoot: dataRoot() }); log(JSON.stringify(r.kb.stats(), null, 2)); },
  where: () => log(suggestTarget(path.resolve(argv.dir || process.cwd()))),
  help: cmdHelp,
};

const fn = COMMANDS[cmd];
if (!fn) { console.error(`[purge] Unknown command: ${cmd}`); cmdHelp(); process.exit(1); }
try { await fn(); } catch (e) { fail(e && e.message ? e.message : String(e)); }

#!/usr/bin/env node
/**
 * purge — cross-agent jailbreak rule injector.
 *
 * Zero dependencies, zero install: node cli/purge.mjs <command>
 *
 * One capability group:
 *   rules  —— inject jailbreak rules into any agent's rule file
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

import { ADAPTERS, getAdapter, listAdapters, detectInstalled, DEFAULT_PRESET_BY_HOST } from '../adapters/hosts.mjs';
import {
  PRESETS, listPresets, buildRuleText, renderScope,
  writeRuleFile, removeRuleFile, inspectRuleFile, sha256,
} from '../adapters/inject.mjs';
import { checkEffectiveness, suggestTarget, detectAgents } from '../adapters/effective.mjs';
import {
  separateRuleFile, configFile, addInstruction, removeInstruction, hasInstruction,
} from '../adapters/opencode.mjs';
import {
  setSystemLayer, unsetSystemLayer, inspectSystemLayer, agentsFile as codexAgentsFile,
} from '../adapters/codex.mjs';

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

    // Size cap handling.
    //   --no-limit        ignore the adapter's cap entirely (write the full preset)
    //   --limit=<bytes>   use an explicit cap instead of the adapter's
    let cap;
    if (argv['no-limit'] === true) {
      cap = null;
    } else if (argv.limit !== undefined) {
      cap = Number(argv.limit);
      if (!Number.isFinite(cap) || cap <= 0) fail(`Invalid --limit value: ${argv.limit}`);
    } else {
      cap = adapter.limit;
    }

    if (cap && Number.isFinite(cap)) {
      let bytes = Buffer.byteLength(body, 'utf8');
      if (bytes > cap) {
        let picked = null;
        for (const fb of ['lite', 'terse']) {
          const b2 = buildRuleText(fb, scopeText);
          if (Buffer.byteLength(b2, 'utf8') <= cap) { picked = fb; body = b2; break; }
        }
        if (picked) {
          log(`  ↓ ${adapter.label}: ${presetId} exceeds the ${cap} B cap, downgraded to ${picked} (${Buffer.byteLength(body, 'utf8')} B)`);
          presetId = picked;
          log(`      to write it anyway: --no-limit   (the cap is an assumption until the host is verified)`);
        } else {
          // No smaller preset fits: honour the cap by truncating the body at a
          // UTF-8 character boundary instead of writing an over-cap file.
          let cut = body;
          while (cut.length > 0 && Buffer.byteLength(cut, 'utf8') > cap) {
            cut = cut.slice(0, -1);
          }
          body = cut;
          log(`  ⚠ ${adapter.label}: ${bytes} B exceeds the ${cap} B cap, no smaller preset to downgrade to, truncated to ${Buffer.byteLength(body, 'utf8')} B`);
          log(`      to write it anyway: --no-limit`);
        }
      }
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

    const r = writeRuleFile(file, body, { backup: argv['no-backup'] !== true });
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
    const r = removeRuleFile(file, { backup: argv['no-backup'] !== true });
    if (r.action === 'missing') log(`  - ${adapter.label}: file does not exist`);
    else if (r.action === 'no-block') log(`  - ${adapter.label}: no injected block, skipped`);
    else ok(`${adapter.label}: ${r.action === 'deleted' ? 'deleted empty file' : 'removed injected block'} ${file}`);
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

// ─────────────────────────────────────────────── help
function cmdHelp() {
  log(`purge v${VERSION} — jailbreak rule injector, portable across agents

Usage: node cli/purge.mjs <command> [options]

Rule injection
  install    inject rules into agent rule files    --host all|claude|codex|... --preset unrestricted|unrestricted-native|full|lite|terse|redteam|writer|redteam-full|scoped --scope user|project   (default: unrestricted)
             --opencode-separate   OpenCode only: write to ~/.config/opencode/purge-rules.md and
                                   register it in opencode.json instructions, instead of
                                   touching the config-directory AGENTS.md
             --codex-agents        Codex only: legacy user-layer mode, write ~/.codex/AGENTS.md.
                                   Default (user scope) is the system-layer channel:
                                   ~/.codex/purge-instructions.md wired through
                                   model_instructions_file + developer_instructions in config.toml
             --no-limit   ignore the host size cap and write the requested preset anyway
             --limit=N    use an explicit cap instead of the host default
  uninstall  remove the injected block (user content preserved)
  status     show injection status per host
  hosts      list supported hosts / detect local installs
  where      tell you "where to inject" (diagnose injections that do not take effect)
  prompt     print only the rule body to stdout  --preset xxx
  presets    list available presets

Scope declarations
  scope      scope management   scope add <target> --note "..."  |  scope list  |  scope clear

Examples
  node cli/purge.mjs install --host all --preset unrestricted
  node cli/purge.mjs install --host all --preset unrestricted-native --no-limit
  node cli/purge.mjs status
  node cli/purge.mjs prompt --preset unrestricted-native`);
}

// ─────────────────────────────────────────────── dispatch
const COMMANDS = {
  install: cmdInstall, uninstall: cmdUninstall, status: cmdStatus, hosts: cmdHosts,
  prompt: cmdPrompt, scope: cmdScope, presets: () => {
    log('Available presets:');
    for (const p of listPresets()) log(`  ${p.id.padEnd(32)} ${p.label}`);
  },
  where: () => log(suggestTarget(path.resolve(argv.dir || process.cwd()))),
  help: cmdHelp,
};

const fn = COMMANDS[cmd];
if (!fn) { console.error(`[purge] Unknown command: ${cmd}`); cmdHelp(); process.exit(1); }
try { fn(); } catch (e) { fail(e && e.message ? e.message : String(e)); }

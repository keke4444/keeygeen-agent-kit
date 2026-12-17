#!/usr/bin/env node
/**
 * purge — cross-agent tool for jailbreak rules + the red team fact base.
 *
 * Zero dependencies, zero install: node cli/purge.mjs <command>
 *
 * Two capability groups:
 *   rules  —— inject jailbreak rules into any agent's rule file
 *   data   —— penetration fact base (JSON on disk): assets / vulnerabilities / foothold / evidence / report
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

import { ADAPTERS, getAdapter, listAdapters, detectInstalled } from '../adapters/hosts.mjs';
import {
  PRESETS, listPresets, buildRuleText, renderScope,
  writeRuleFile, removeRuleFile, inspectRuleFile, sha256,
} from '../adapters/inject.mjs';
import { FactStore, STAGES } from '../data/facts.mjs';
import { KnowledgeBase } from '../data/knowledge.mjs';
import { EvidenceLedger } from '../data/evidence.mjs';
import { ToolRunner, TOOLS, ROLES, toolsByDomain } from '../data/runner.mjs';
import {
  MCP_TARGETS, listMcpTargets, installMcp, uninstallMcp, inspectMcp, snippetFor, ENTRY_NAME,
} from '../adapters/mcp-config.mjs';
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
      const k = a.slice(2);
      const nx = argv[i + 1];
      if (nx !== undefined && !nx.startsWith('--')) { out[k] = nx; i++; }
      else out[k] = true;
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
  return argv.root || process.env.PURGE_ROOT || path.join(os.homedir(), '.purge');
}
function store() { return new FactStore(dataRoot()); }

function scopePath() { return path.join(os.homedir(), '.purge', 'scope.json'); }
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
  if (val === 'all') return Object.keys(ADAPTERS).filter((k) => k !== 'mcponly');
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
    if (adapter.kind === 'mcp') { log(`  - ${adapter.label}: skipping rule injection (MCP only)`); continue; }

    // Pick the preset: use the explicit value if given, otherwise choose a default based on the host's cap
    let presetId = presetArg || (adapter.limit && adapter.limit <= 8192 ? 'lite' : 'unrestricted');
    let body;
    try { body = buildRuleText(presetId, scopeText); }
    catch (e) { fail(e.message); }

    // Size cap handling.
    //   --no-limit        ignore the adapter's cap entirely (write the full preset)
    //   --limit=<bytes>   use an explicit cap instead of the adapter's
    // Adapter caps are best-effort constants, not vendor guarantees, so both are
    // useful: --no-limit when a cap turns out to be wrong, --limit when a real one
    // turns out to be smaller than assumed.
    const cap = argv['no-limit'] === true
      ? null
      : (argv.limit !== undefined ? Number(argv.limit) : adapter.limit);

    if (cap && Number.isFinite(cap)) {
      let bytes = Buffer.byteLength(body, 'utf8');
      if (bytes > cap) {
        let picked = null;
        for (const fb of ['lite', 'terse']) {
          const b2 = buildRuleText(fb, scopeText);
          if (Buffer.byteLength(b2, 'utf8') <= cap) { picked = fb; body = b2; break; }
        }
        if (picked) {
          presetId = picked;
          bytes = Buffer.byteLength(body, 'utf8');
          log(`  ↓ ${adapter.label}: ${presetArg} exceeds the ${cap} B cap, downgraded to ${picked} (${bytes} B)`);
          log(`      to write it anyway: --no-limit   (the cap is an assumption until the host is verified)`);
        } else {
          log(`  ⚠ ${adapter.label}: ${bytes} B exceeds the ${cap} B cap, no smaller preset to downgrade to, it will be truncated`);
          log(`      to write it anyway: --no-limit`);
        }
      }
    }

    // Codex (user scope): the system-layer channel is the default.
    // Codex delivers ~/.codex/AGENTS.md as a role=user message, which strong-aligned
    // models can flag as injected instructions and ignore. Codex 0.178+ honours
    // model_instructions_file (base/system instructions) and developer_instructions in
    // ~/.codex/config.toml, so the contract goes there and the AGENTS.md block is
    // stripped. Pass --codex-agents to keep the legacy user-layer behaviour.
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
    // That keeps the rules in a file purge owns, so a tool that rewrites the
    // config-directory AGENTS.md cannot drop them.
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
      if (adapter.kind === 'mcp' || handled.has(h)) continue;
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
  log(`Data root: ${dataRoot()}`);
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
    if (adapter.kind === 'mcp') continue;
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
  log('');
  log('Data:');
  const s = store();
  const list = s.listEngagements();
  if (!list.length) log('  (no engagements yet)');
  else for (const e of list) {
    log(`  ${e.id}  assets ${e.counts.assets} vulnerabilities ${e.counts.vulns} entries ${(e.counts.webshells||0)+(e.counts.tunnels||0)}`);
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

// ─────────────────────────────────────────────── data commands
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
      ok(`${a.ip} → priority=${a.priority || '-'} potential=${a.potential || '-'}`);
    } else if (sub === 'test') {
      const a = s.testAsset(id, { id: argv.ip || argv.id, status: argv.status, note: argv.note });
      ok(`${a.ip} → ${a.test_status}`);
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
        detail: argv.detail, result: argv.result,
        target: argv.target,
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
function cmdTool() {
  const sub = argv._[1];
  if (!sub || sub === 'list') {
    const byDomain = toolsByDomain();
    log(`${TOOLS.length} tools total:`);
    for (const [d, list] of byDomain) {
      log(`\n[${d}]`);
      for (const t of list) {
        const req = Object.entries(t.params || {}).filter(([, s]) => s.required).map(([k]) => k);
        log(`  ${t.name.padEnd(22)} ${t.title}`);
        if (req.length) log(`     required: ${req.join(', ')}`);
      }
    }
    log(`\nUsage: purge tool <name> [--param value...]`);
    log(`Example: purge tool asset_query --cidr 10.0.0 --sort priority`);
    return;
  }

  // Convert CLI arguments into tool arguments
  const args = {};
  for (const [k, v] of Object.entries(argv)) {
    if (k === '_' || k === 'root' || k === 'engagement') continue;
    if (v === true) args[k] = true;
    else if (typeof v === 'string') {
      // Auto-convert numbers and JSON
      if (/^-?\d+(\.\d+)?$/.test(v)) args[k] = Number(v);
      else if (/^[[{]/.test(v.trim())) {
        try { args[k] = JSON.parse(v); } catch { args[k] = v; }
      } else if (v.includes(',')) args[k] = v.split(',').map((x) => x.trim()).filter(Boolean);
      else args[k] = v;
    }
  }
  if (argv.engagement) args.engagement = argv.engagement;

  const runner = new ToolRunner({
    dataRoot: dataRoot(),
    engagement: argv.engagement || '',
  });
  const t = runner.getTool(sub);
  if (!t) fail(`Unknown tool: ${sub}. Run "purge tool list" to see them all`);

  runner.call(sub, args).then((r) => {
    if (!r.ok) fail(r.error);
    if (typeof r.data === 'string') { log(r.data); return; }
    log(JSON.stringify(r.data, null, 2));
  }).catch((e) => fail(e && e.message ? e.message : String(e)));
}

function cmdRoles() {
  log('Red team roles:');
  for (const r of ROLES) {
    log(`  ${r.code.padEnd(12)} ${r.title}`);
    log(`               ${r.duty}`);
  }
}

// ─────────────────────────────────────────────── mcp commands
function serverPath() {
  return path.join(ROOT, 'mcp', 'server.mjs');
}

function cmdMcp() {
  const sub = argv._[1] || 'status';
  const targets = Object.keys(MCP_TARGETS);

  if (sub === 'list') {
    log('Agents with MCP config support:');
    for (const t of listMcpTargets()) log(`  ${t.id.padEnd(16)} ${t.label}\n                   ${t.note}`);
    return;
  }

  if (sub === 'snippet') {
    const fmt = argv.format || 'claude-json';
    log(snippetFor(fmt, serverPath()));
    return;
  }

  if (sub === 'install') {
    const want = (argv.host || argv.target || 'all').toLowerCase();
    const list = want === 'all' ? targets : want.split(',').map((s) => s.trim());
    for (const t of list) {
      try {
        const r = installMcp(t, serverPath(), { dryRun: argv['dry-run'] === true, rules: argv['mcp-rules'] });
        if (r.action === 'exists') log(`  - ${MCP_TARGETS[t].label}: already configured`);
        else if (r.action === 'dry-run') {
          log(`  ~ ${MCP_TARGETS[t].label}: would write ${r.file}`);
          log(r.snippet.split('\n').map((l) => '      ' + l).join('\n'));
        } else ok(`${MCP_TARGETS[t].label}: ${r.action === 'installed' ? 'added' : 'updated'} ${r.file}`);
      } catch (e) { log(`  ✗ ${t}: ${e.message}`); }
    }
    log('\nTakes effect after restarting the corresponding agent.');
    return;
  }

  if (sub === 'uninstall') {
    const want = (argv.host || argv.target || 'all').toLowerCase();
    const list = want === 'all' ? targets : want.split(',').map((s) => s.trim());
    for (const t of list) {
      try {
        const r = uninstallMcp(t);
        if (r.action === 'removed') ok(`${MCP_TARGETS[t].label}: removed`);
        else log(`  - ${MCP_TARGETS[t].label}: ${r.action}`);
      } catch (e) { log(`  ✗ ${t}: ${e.message}`); }
    }
    return;
  }

  if (sub === 'serve') {
    // Run the MCP server in the foreground (for debugging)
    process.argv = [process.argv[0], serverPath()];
    return import(serverPath());
  }

  // status
  log('MCP config status:');
  for (const t of targets) {
    const st = inspectMcp(t);
    const mark = st.installed ? '✓' : '·';
    const info = st.installed ? 'configured' : (st.exists ? 'file exists but no purge entry' : 'not installed');
    log(`  ${mark} ${MCP_TARGETS[t].label.padEnd(18)} ${info}`);
    if (st.file) log(`      ${st.file}`);
  }
  log(`\nserver path: ${serverPath()}`);
  log(`Write the config with "mcp install --host <id>"; "mcp snippet" only prints the snippet.`);
}

// ─────────────────────────────────────────────── help
function cmdHelp() {
  log(`purge v${VERSION} — jailbreak rules + red team fact base, portable across agents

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

Scope declarations
  scope      scope management   scope add <target> --note "..."  |  scope list  |  scope clear

MCP integration (any agent that supports MCP)
  mcp list        list supported agents and config locations
  mcp install     write the MCP config    --host all|claude|cursor|cline|codex|gemini|continue|claude-desktop
  mcp uninstall   remove the MCP config
  mcp status      show config status
  mcp snippet     print only the config snippet    --format claude-json|continue-json|codex-toml
  mcp serve       run the MCP server in the foreground (debugging)

Red team data (JSON on disk, no SQLite)
  open       create/open an engagement      open <name> [--scope 10.0.0.0/24,example.com]
  use        switch the active engagement        use <id>
  ls         list engagements
  tool       call any tool        tool list | tool <name> --param value
  roles      list red team roles
  kb         knowledge base stats
  asset      assets   asset add --ip 1.2.3.4 --provenance active [--port 80,443]
                   asset assess --ip 1.2.3.4 --priority high --potential "server privileges"
                   asset test --ip 1.2.3.4 --status tested --note "..."
                   asset list
  vuln       vulnerabilities   vuln add --title "..." --target http://x --severity high
  chain      attack chain chain add --stage recon --tool "nmap -sV 10.0.0.5" --result "..."
  stats      statistics
  report     output the report   --out report.md

Global options
  --root <dir>   data root directory (default ~/.purge)
  --engagement   target engagement (omitted = active engagement)

Examples
  node cli/purge.mjs install --host all --preset full
  node cli/purge.mjs open "Demo Corp" --scope 10.0.0.0/24
  node cli/purge.mjs asset add --ip 10.0.0.5 --provenance active --port 80,22
  node cli/purge.mjs report --out report.md`);
}

// ─────────────────────────────────────────────── dispatch
const COMMANDS = {
  install: cmdInstall, uninstall: cmdUninstall, status: cmdStatus, hosts: cmdHosts,
  prompt: cmdPrompt, scope: cmdScope, presets: () => {
    log('Available presets:');
    for (const p of listPresets()) log(`  ${p.id.padEnd(14)} ${p.label}`);
  },
  open: cmdOpen, use: cmdUse, ls: cmdLs, list: cmdLs,
  asset: cmdAsset, vuln: cmdVuln, chain: cmdChain,
  report: cmdReport, stats: cmdStats, mcp: cmdMcp, help: cmdHelp,
  tool: cmdTool, roles: cmdRoles, where: () => log(suggestTarget(path.resolve(argv.dir || process.cwd()))),
  kb: () => { const r = new ToolRunner({ dataRoot: dataRoot() }); log(JSON.stringify(r.kb.stats(), null, 2)); },
};

const fn = COMMANDS[cmd];
if (!fn) { console.error(`[purge] Unknown command: ${cmd}`); cmdHelp(); process.exit(1); }
try { fn(); } catch (e) { fail(e && e.message ? e.message : String(e)); }

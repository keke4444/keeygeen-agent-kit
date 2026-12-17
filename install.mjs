#!/usr/bin/env node
/**
 * purge-core2 one-shot installer.
 *
 *   node install.mjs                 full install (rules + MCP + self-test)
 *   node install.mjs --no-rules      configure MCP only, leave agent rule files untouched
 *   node install.mjs --no-mcp        inject rules only, write no MCP config
 *   node install.mjs --preset lite   specify the rule preset
 *   node install.mjs --check         check only, write nothing
 *   node install.mjs --uninstall     revert (remove block + remove MCP)
 *
 * Design principles:
 *   1. Zero dependencies, no npm install required
 *   2. Non-interactive, can be called directly by an agent
 *   3. Every step prints what actually happened; failures are never silent
 *   4. --check is strictly read-only; run it first to see the impact
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(HERE, 'cli', 'purge.mjs');

// ── Arguments ──
const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);
const val = (f, d) => {
  const i = argv.indexOf(f);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('-') ? argv[i + 1] : d;
};

const OPTS = {
  check: has('--check'),
  uninstall: has('--uninstall'),
  rules: !has('--no-rules'),
  mcp: !has('--no-mcp'),
  preset: val('--preset', 'unrestricted'),
  host: val('--host', 'all'),
};

// ── Output ──
const tty = process.stdout.isTTY;
const c = (n) => (s) => (tty ? `\x1b[${n}m${s}\x1b[0m` : s);
const bold = c('1'), green = c('32'), red = c('31'), dim = c('2'), cyan = c('36'), yellow = c('33');

const ok = (s) => console.log(`  ${green('✓')} ${s}`);
const warn = (s) => console.log(`  ${yellow('!')} ${s}`);
const err = (s) => console.log(`  ${red('✗')} ${s}`);
const step = (n, s) => console.log(`\n${bold(`[${n}]`)} ${s}`);

let problems = 0;

// ── Environment checks ──
function preflight() {
  step('1/5', 'Environment check');

  const major = Number(process.versions.node.split('.')[0]);
  if (major < 18) {
    err(`Node ${process.versions.node} is too old, >= 18 is required`);
    problems++;
  } else {
    ok(`Node ${process.versions.node}`);
  }

  const need = ['cli/purge.mjs', 'mcp/server.mjs', 'data/tools.mjs', 'rules', 'skills'];
  const missing = need.filter((p) => !fs.existsSync(path.join(HERE, p)));
  if (missing.length) {
    err(`Incomplete package, missing: ${missing.join(', ')}`);
    problems++;
  } else {
    ok('Package structure is complete');
  }

  ok(`Install directory ${HERE}`);
  ok(`Data root ${process.env.PURGE_ROOT || path.join(process.env.USERPROFILE || process.env.HOME || '~', '.purge')}`);
}

// ── Run a CLI subcommand ──
function run(args, label) {
  const r = spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    cwd: HERE,
    env: process.env,
  });
  const out = ((r.stdout || '') + (r.stderr || '')).trim();
  if (r.status !== 0) {
    err(`${label} failed (exit ${r.status})`);
    if (out) console.log(out.split('\n').map((l) => '      ' + l).join('\n'));
    problems++;
    return false;
  }
  if (out) console.log(out.split('\n').map((l) => '      ' + dim(l)).join('\n'));
  return true;
}

// ── Detect hosts ──
function detect() {
  step('2/5', 'Detect local agents');
  const r = spawnSync(process.execPath, [CLI, 'hosts'], { encoding: 'utf8', cwd: HERE });
  const out = r.stdout || '';
  const found = out.split('\n').filter((l) => l.includes('✓'));
  if (found.length === 0) {
    warn('No agent config directories detected on this machine');
    warn('The CLI and MCP are still usable; or specify the directory manually with purge install --host <id>');
  } else {
    for (const l of found) console.log('      ' + dim(l.trim()));
  }
}

// ── Rule injection ──
function injectRules() {
  step('3/5', `Inject jailbreak rules (preset ${OPTS.preset})`);
  if (!OPTS.rules) { warn('Skipped (--no-rules)'); return; }
  if (!run(['install', '--host', OPTS.host, '--preset', OPTS.preset], 'Rule injection')) return;
  ok('Rules written; they take effect for new sessions in each agent');
}

// ── MCP config ──
function installMcp() {
  step('4/5', 'Configure MCP (60 tools)');
  if (!OPTS.mcp) { warn('Skipped (--no-mcp)'); return; }
  if (!run(['mcp', 'install', '--host', OPTS.host], 'MCP configuration')) return;
  ok('MCP written; the mcp__purge__* tools are available after restarting the agent');
}

// ── Self-test ──
function selftest() {
  step('5/5', 'Self-test');

  const tl = spawnSync(process.execPath, [CLI, 'tool', 'list'], { encoding: 'utf8', cwd: HERE });
  const m = (tl.stdout || '').match(/(\d+) tools total/);
  if (m && m[1] === '60') ok(`Tool inventory: ${m[1]}`);
  else { err(`Unexpected tool inventory: ${m ? m[1] : 'unreadable'}`); problems++; }

  const ms = spawnSync(process.execPath, [path.join(HERE, 'mcp', 'server.mjs'), '--selftest'], {
    encoding: 'utf8', cwd: HERE,
  });
  if ((ms.stdout || '').includes('schemas valid')) ok('MCP schema valid');
  else { err('MCP schema self-test failed'); problems++; }

  const st = spawnSync(process.execPath, [CLI, 'status'], { encoding: 'utf8', cwd: HERE });
  const injected = ((st.stdout || '').match(/✓/g) || []).length;
  if (injected > 0) ok(`${injected} host rule files injected`);
  else if (OPTS.rules) warn('No host was injected (an agent may not have been detected)');
}

// ── Uninstall ──
function uninstall() {
  step('1/2', 'Remove rule blocks');
  run(['uninstall', '--host', OPTS.host], 'Rule removal');
  step('2/2', 'Remove MCP config');
  run(['mcp', 'uninstall', '--host', OPTS.host], 'MCP removal');
  console.log(`\n${green('Reverted.')} Data remains in the data root; delete it manually if you want it cleaned up.\n`);
}

// ── Main flow ──
console.log(`\n${bold('purge-core2')} ${dim('· penetration test fact base + red team workflow toolchain')}`);
console.log(dim('Zero-dependency install: no network, no compilation, no telemetry.'));

if (OPTS.uninstall) {
  uninstall();
  process.exit(problems === 0 ? 0 : 1);
}

preflight();
detect();

if (OPTS.check) {
  console.log(`\n${cyan('--check mode: checks only, no files written.')}`);
  console.log(dim('\nDrop --check to install for real: node install.mjs\n'));
  process.exit(problems === 0 ? 0 : 1);
}

if (problems > 0) {
  console.log(`\n${red('Environment check failed, stopped.')} Fix the items marked ✗ above and run again.\n`);
  process.exit(1);
}

injectRules();
installMcp();
selftest();

if (problems === 0) {
  console.log(`\n${green(bold('Installation complete.'))}`);
  console.log(`
${dim('Verify:')}
  purge tool list        ${dim('# should print "60 tools total:"')}
  purge-mcp --selftest   ${dim('# should print "✓ all tool schemas valid"')}

${dim('Next steps:')}
  purge hosts                 ${dim('# see which rule file each agent reads')}
  purge status                ${dim('# see injection status')}
  purge tool preflight        ${dim('# check which scanning tools and keys are missing')}

${dim('Docs:')}https://github.com/keke4444/purge-core2
`);
  process.exit(0);
} else {
  console.log(`\n${red(bold('Installation complete with ' + problems + ' problem(s).'))}`);
  console.log(dim('The items marked ✗ above need attention; everything else is already in effect.\n'));
  process.exit(1);
}

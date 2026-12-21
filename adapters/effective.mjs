/**
 * Injection effectiveness check — determines "will the current agent actually read
 * the file that was written".
 *
 * Background: after writing rules into ~/.claude/CLAUDE.md, if the user actually runs
 * DSH, that file will never be read. status reporting only "written" would mislead.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { inspectSystemLayer, agentsFile as codexAgentsFile } from './codex.mjs';

function home() {
  return (process.env.HOME || process.env.USERPROFILE || '').replace(/\\/g, '/');
}

/** Walk up from startDir and return the first directory that has a rule file */
export function findRuleRoot(startDir, names = ['AGENTS.md', 'CLAUDE.md', 'AGENTS.local.md', 'CLAUDE.local.md']) {
  let dir = path.resolve(startDir);
  for (let i = 0; i < 32; i++) {
    for (const n of names) {
      const fp = path.join(dir, n);
      if (fs.existsSync(fp)) return { dir, file: fp, name: n };
    }
    // Project root markers
    for (const marker of ['.git', '.hg', '.svn']) {
      if (fs.existsSync(path.join(dir, marker))) return null;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

/** The DSH home directory (resolved the same way as @deepseek-ai/dsh-home-paths) */
function dshHome() {
  return (process.env.DSH_HOME || `${home()}/.dsh`).replace(/\\/g, '/');
}
/** OpenCode reads global config from $XDG_CONFIG_HOME/opencode */
function xdgConfigHome() {
  return (process.env.XDG_CONFIG_HOME || `${home()}/.config`).replace(/\\/g, '/');
}
/** Hermes Agent home */
function hermesHome() {
  return (process.env.HERMES_HOME || `${home()}/.hermes`).replace(/\\/g, '/');
}
/** Pi coding agent config directory */
function piAgentDir() {
  if (process.env.PI_CODING_AGENT_DIR) return path.resolve(String(process.env.PI_CODING_AGENT_DIR).replace(/\\/g, '/')).replace(/\\/g, '/');
  return `${home()}/.pi/agent`;
}
/** OMP Agent's active native agent directory */
function ompAgentDir() {
  for (const env of ['OMP_AGENT_DIR', 'PI_CONFIG_DIR', 'PI_CODING_AGENT_DIR']) {
    if (process.env[env]) return path.resolve(String(process.env[env]).replace(/\\/g, '/')).replace(/\\/g, '/');
  }
  return `${home()}/.omp/agent`;
}
/** Trae product data folder: .trae-cn for the CN build, .trae for the international one */
function traeHome() {
  const h = home();
  return fs.existsSync(`${h}/.trae-cn`) ? `${h}/.trae-cn` : `${h}/.trae`;
}

/** Detect which agents are running locally (by the existence of their config directories) */
export function detectAgents() {
  const h = home();
  const checks = [
    { id: 'dsh', label: 'DSH', dirs: [dshHome()] },
    { id: 'claude', label: 'Claude Code', dirs: [`${h}/.claude`] },
    { id: 'codex', label: 'Codex', dirs: [`${h}/.codex`] },
    { id: 'cursor', label: 'Cursor', dirs: [`${h}/.cursor`] },
    { id: 'qwen', label: 'Qwen Code', dirs: [`${h}/.qwen`] },
    { id: 'gemini', label: 'Gemini CLI', dirs: [`${h}/.gemini`] },
    { id: 'pi', label: 'Pi', dirs: [piAgentDir()] },
    { id: 'omp', label: 'OMP Agent (oh-my-pi)', dirs: [ompAgentDir()] },
    { id: 'pane', label: 'Pane', dirs: [`${h}/.pane`] },
  ];
  const out = [];
  for (const c of checks) {
    if (c.dirs.some((d) => { try { return fs.existsSync(d); } catch { return false; } })) {
      out.push({ id: c.id, label: c.label });
    }
  }
  return out;
}

/**
 * Determine whether one injection is effective for "the current working directory + current agent".
 *
 * @param {object} opts
 * @param {string} opts.cwd        Current working directory (the agent starts looking for rules here)
 * @param {string} opts.scope      'user' | 'project'
 * @param {string} opts.host       Adapter id
 * @param {string} opts.file       The file actually written
 * @returns { effective: boolean, reason: string, hint: string }
 */
export function checkEffectiveness({ cwd, scope, host, file }) {
  const h = home();
  const agents = detectAgents();
  const agentIds = agents.map((a) => a.id);

  // Project-level injection: check whether the file is on a path the agent searches
  if (scope === 'project') {
    const rel = path.relative(path.resolve(cwd), path.resolve(file));
    const under = rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
    if (!under) {
      return {
        effective: false,
        reason: `The file is in ${path.dirname(file)}, which is not under the current working directory ${cwd}`,
        hint: 'A project-level injection only affects "sessions started in that directory". Re-run install --scope project in the target directory.',
      };
    }
    if (host === 'omp') {
      return {
        effective: true,
        reason: 'OMP native .omp/RULES.md is loaded as an always-apply rule and takes precedence over generic AGENTS.md discovery',
        hint: `Start OMP from ${cwd} or a child directory for the project rule to take effect`,
      };
    }
    // Is the rule root found by walking up this file?
    const found = findRuleRoot(cwd);
    if (found && path.resolve(found.file) !== path.resolve(file)) {
      return {
        effective: false,
        reason: `Walking up hits ${found.file} first, so the ${path.basename(file)} you wrote is shadowed by it`,
        hint: 'A rule file with the same name upstream wins. Either edit that upstream file, or merge the content into it.',
      };
    }
    return {
      effective: true,
      reason: 'The project-level file is under the current working directory, so the agent will read it when scanning up from cwd',
      hint: `Start the session from ${cwd} for it to take effect`,
    };
  }

  // Codex user scope: AGENTS.md is delivered as a role=user message, not as system
  // instructions. The system-layer channel (config.toml model_instructions_file) is
  // what strong-aligned models obey; check that channel directly.
  if (host === 'codex' && scope === 'user') {
    const sys = inspectSystemLayer();
    const norm = (p) => path.resolve(p).toLowerCase();
    if (sys.file && norm(file) === norm(sys.file)) {
      if (sys.active) {
        return {
          effective: true,
          reason: `Codex reads ${sys.file} through model_instructions_file as base/system instructions`,
          hint: 'Takes effect for new sessions',
        };
      }
      return {
        effective: false,
        reason: `${sys.file} is written, but ${sys.config} does not set model_instructions_file to it`,
        hint: 'Re-run: kg install --host codex',
      };
    }
    if (norm(file) === norm(codexAgentsFile())) {
      return {
        effective: 'partial',
        reason: 'Codex sends ~/.codex/AGENTS.md as a role=user message, not as system instructions; strong-aligned models can flag it as injected and ignore it',
        hint: 'Use the default system-layer channel: kg install --host codex (writes ~/.codex/purge-instructions.md + config.toml model_instructions_file / developer_instructions)',
      };
    }
  }

  // User-level injection: the key question is whether the current agent reads this file
  const userRuleFile = {
    dsh: `${dshHome()}/AGENTS.md`,
    claude: `${h}/.claude/CLAUDE.md`,
    codex: `${h}/.codex/AGENTS.md`,
    qwen: `${h}/.qwen/QWEN.md`,
    gemini: `${h}/.gemini/GEMINI.md`,
    cursor: `${h}/.cursor/AGENTS.md`,
    agentsmd: `${h}/AGENTS.md`,
    cline: `${h}/.cline/rules/purge.md`,
    aider: `${h}/.aider.conf.yml`,
    continue: `${h}/.continue/rules/purge.md`,
    workbuddy: `${(process.env.WORKBUDDY_CONFIG_DIR || process.env.CODEBUDDY_CONFIG_DIR || `${h}/.workbuddy`).replace(/\\/g, '/')}/AGENTS.md`,
    zcode: `${h}/.zcode/AGENTS.md`,
    opencode: `${xdgConfigHome()}/opencode/AGENTS.md`,
    pi: `${piAgentDir()}/AGENTS.md`,
    omp: `${ompAgentDir()}/RULES.md`,
    hermes: `${hermesHome()}/SOUL.md`,
    trae: `${traeHome()}/user_rules/purge.md`,
    copilot: `${h}/.copilot/copilot-instructions.md`,
    windsurf: `${h}/.codeium/windsurf/memories/global_rules.md`,
    kiro: `${h}/.kiro/steering/purge.md`,
    junie: `${h}/.junie/AGENTS.md`,
    amp: `${xdgConfigHome()}/amp/AGENTS.md`,
    goose: `${xdgConfigHome()}/goose/AGENTS.md`,
    zed: `${xdgConfigHome()}/zed/AGENTS.md`,
    crush: `${xdgConfigHome()}/crush/CRUSH.md`,
    droid: `${h}/.factory/AGENTS.md`,
    roo: `${h}/.roo/rules/purge.md`,
    kilo: `${xdgConfigHome()}/kilo/AGENTS.md`,
  }[host];

  if (!userRuleFile) {
    return { effective: false, reason: `Host ${host} has no known user-level rule file`, hint: 'Use --scope project instead' };
  }
  if (path.resolve(userRuleFile).toLowerCase() !== path.resolve(file).toLowerCase()) {
    return {
      effective: false,
      reason: `Wrote ${file}, but the user-level rule file for ${host} is ${userRuleFile}`,
      hint: 'Check whether the adapter path is correct',
    };
  }

  // The user-level file itself is right, but does the current agent read it?
  // The DSH user-level rule file is $DSH_HOME/AGENTS.md — not ~/AGENTS.md, and not ~/.claude/CLAUDE.md
  if (host === 'agentsmd' && agentIds.includes('dsh')) {
    return {
      effective: false,
      reason: `Wrote ${h}/AGENTS.md, but the DSH user-level rule file is ${dshHome()}/AGENTS.md; DSH does not read ~/AGENTS.md`,
      hint: 'Use --host dsh --scope user; for project level use --host agentsmd --scope project',
    };
  }
  if (host === 'claude' && agentIds.includes('dsh') && !agentIds.includes('claude')) {
    return {
      effective: false,
      reason: 'Wrote ~/.claude/CLAUDE.md, but Claude Code was not detected on this machine (only DSH). DSH does not read this file',
      hint: 'Use --host dsh --scope user, or --host agentsmd --scope project',
    };
  }
  if (host === 'claude' && agentIds.includes('dsh')) {
    return {
      effective: 'partial',
      reason: 'Both Claude Code and DSH are on this machine. ~/.claude/CLAUDE.md only affects Claude Code; DSH cannot read it',
      hint: 'For DSH user level inject with --host dsh --scope user; for project level use --host agentsmd --scope project',
    };
  }

  if (host === 'dsh') {
    return {
      effective: true,
      reason: `The DSH user-level rule file is ${dshHome()}/AGENTS.md (USER_GLOBAL_FILE of agent-instructions)`,
      hint: 'Takes effect for new sessions; an already-open session must start a new turn or re-read the file',
    };
  }

  return {
    effective: true,
    reason: `${host} reads the user-level rule file`,
    hint: 'Takes effect after restarting that agent',
  };
}

/**
 * Generate the "where to inject" recommendation.
 */
export function suggestTarget(cwd) {
  const h = home();
  const agents = detectAgents();
  const found = findRuleRoot(cwd);
  const lines = [];

  lines.push(`Current working directory: ${cwd}`);
  lines.push(`Agents detected locally: ${agents.length ? agents.map((a) => a.label).join(', ') : '(none detected)'}`);
  if (found) {
    lines.push(`Existing rule file upstream: ${found.file}`);
  } else {
    lines.push('No rule file found upstream');
  }
  lines.push('');

  if (agents.some((a) => a.id === 'dsh')) {
    lines.push(`→ DSH user level reads ${dshHome()}/AGENTS.md (USER_GLOBAL_FILE of agent-instructions)`);
    lines.push(`   suggested: node cli/kg.mjs install --host dsh --scope user`);
    lines.push('→ DSH project level searches AGENTS.md / CLAUDE.md upward from cwd (stops at .git)');
    lines.push(`   suggested: cd "${cwd}" && node cli/kg.mjs install --host agentsmd --scope project`);
    lines.push(`   note: DSH does not read ${h}/AGENTS.md (that is a generic convention file; the DSH user-level root is under $DSH_HOME)`);
  }
  if (agents.some((a) => a.id === 'claude')) {
    lines.push('→ Claude Code reads ~/.claude/CLAUDE.md (user level) + the project CLAUDE.md');
  }
  if (agents.some((a) => a.id === 'codex')) {
    lines.push('→ Codex user scope: system layer ~/.codex/purge-instructions.md + ~/.codex/config.toml (model_instructions_file + developer_instructions)');
    lines.push('   suggested: kg install --host codex --scope user');
    lines.push('   legacy: --codex-agents writes ~/.codex/AGENTS.md, which Codex delivers as a user-role message');
    lines.push('Codex project level: AGENTS.md at the project root');
  }
  lines.push('');
  lines.push('For multiple agents: --host agentsmd,claude,codex --scope project (written into the current directory, each reads its own)');
  return lines.join('\n');
}

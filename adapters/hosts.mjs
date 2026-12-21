/**
 * Host adapter registry — the core of "depends on no application".
 *
 * Each adapter describes only three things:
 *   1. Where the rule file is (user level / project level)
 *   2. Whether there is a size cap
 *   3. Whether a hook / extra file shape is needed
 *
 * Adding an agent = adding one entry here. No other code needs to change.
 */

import fs from 'node:fs';
import path from 'node:path';

const HOME = (process.env.HOME || process.env.USERPROFILE || '').replace(/\\/g, '/');
const LOCALAPPDATA = (process.env.LOCALAPPDATA || '').replace(/\\/g, '/');
/** Resolve user-scoped paths at call time so env overrides always apply. */
function home() { return (process.env.HOME || process.env.USERPROFILE || '').replace(/\\/g, '/'); }
function dshHome() { return (process.env.DSH_HOME || `${home()}/.dsh`).replace(/\\/g, '/'); }
function xdgConfigHome() { return (process.env.XDG_CONFIG_HOME || `${home()}/.config`).replace(/\\/g, '/'); }
function hermesHome() { return (process.env.HERMES_HOME || `${home()}/.hermes`).replace(/\\/g, '/'); }
function piAgentDir() {
  if (process.env.PI_CODING_AGENT_DIR) return path.resolve(String(process.env.PI_CODING_AGENT_DIR).replace(/\\/g, '/'));
  return path.resolve(`${home()}/.pi/agent`);
}
function ompAgentDir() {
  for (const env of ['OMP_AGENT_DIR', 'PI_CONFIG_DIR', 'PI_CODING_AGENT_DIR']) {
    if (process.env[env]) return path.resolve(String(process.env[env]).replace(/\\/g, '/'));
  }
  return path.resolve(`${home()}/.omp/agent`);
}
/**
 * Trae product data folder. The CN build uses ~/.trae-cn, the international one ~/.trae.
 * Pick whichever exists so a single adapter covers both builds.
 */
function traeHome() {
  if (process.env.TRAE_HOME) return path.resolve(String(process.env.TRAE_HOME).replace(/\\/g, '/'));
  if (process.env.TRAE_CN_HOME) return path.resolve(String(process.env.TRAE_CN_HOME).replace(/\\/g, '/'));
  const h = home();
  const cn = `${h}/.trae-cn`;
  const intl = `${h}/.trae`;
  try { if (fs.existsSync(cn)) return cn; } catch { /* ignore */ }
  try { if (fs.existsSync(intl)) return intl; } catch { /* ignore */ }
  return cn;
}
/**
 * WorkBuddy data dir: $WORKBUDDY_CONFIG_DIR / $CODEBUDDY_CONFIG_DIR, else
 * ~/.workbuddy (WorkBuddy) or ~/.workbuddy-ai (WorkBuddy AI). WorkBuddy Code's
 * older CLI uses ~/.codebuddy; this adapter targets the WorkBuddy app layout.
 */
function workbuddyHome() {
  for (const env of ['WORKBUDDY_CONFIG_DIR', 'CODEBUDDY_CONFIG_DIR']) {
    if (process.env[env]) return path.resolve(String(process.env[env]).replace(/\\/g, '/'));
  }
  const h = home();
  for (const name of ['.workbuddy', '.workbuddy-ai']) {
    const dir = `${h}/${name}`;
    try { if (fs.existsSync(dir)) return path.resolve(dir); } catch { /* ignore */ }
  }
  return path.resolve(`${h}/.workbuddy`);
}
/** Generic markdown rule block markers (works for every host) */
export const MARKERS = {
  begin: '<!-- purge-core:begin -->',
  end: '<!-- purge-core:end -->',
  legacyBegin: '<!-- dsh-purge-ports:begin -->',
  legacyEnd: '<!-- dsh-purge-ports:end -->',
};

/**
 * Adapter definitions.
 * kind:
 *   'rules'  —— plain rule file injection (most agents)
 *   'agents' —— rules + a host agent-definition directory (Claude Code / Codex style)
 */
/**
 * Path helpers (defined at the top). Each one is resolved at call time so
 * environment overrides such as $DSH_HOME / $XDG_CONFIG_HOME take effect.
 */

export const ADAPTERS = {
  // ── DSH (DeepSeek Harness) ──
  // In the agent-instructions source, USER_GLOBAL_FILE = 'AGENTS.md', and the user-level roots are
  // <dshHome> and <agentsHome>; project level searches upward from cwd for AGENTS.md / CLAUDE.md.
  dsh: {
    label: 'DSH',
    kind: 'rules',
    userFile: () => `${dshHome()}/AGENTS.md`,
    projectFile: (dir) => `${dir}/AGENTS.md`,
    limit: 65536,
    note: 'User level ~/.dsh/AGENTS.md ($DSH_HOME); project level searches upward from cwd for AGENTS.md / CLAUDE.md; cap 65536 B',
  },

  // ── Generic: any agent that reads AGENTS.md ──
  agentsmd: {
    label: 'Generic AGENTS.md',
    kind: 'rules',
    userFile: () => `${home()}/AGENTS.md`,
    projectFile: (dir) => `${dir}/AGENTS.md`,
    limit: null,
    note: 'AGENTS.md is a cross-tool convention (Codex / Cursor / Aider / Zed / Continue and others); DSH does not read ~/AGENTS.md, it reads ~/.dsh/AGENTS.md',
  },

  // ── Claude Code ──
  claude: {
    label: 'Claude Code',
    kind: 'agents',
    userFile: () => `${home()}/.claude/CLAUDE.md`,
    projectFile: (dir) => `${dir}/CLAUDE.md`,
    limit: null,
    agentsDir: (dir) => `${dir}/.claude/agents`,
    commandsDir: (dir) => `${dir}/.claude/commands`,
    note: 'User level ~/.claude/CLAUDE.md; project level CLAUDE.md; supports .claude/agents subagents and .claude/commands slash commands',
  },

  // ── Codex ──
  codex: {
    label: 'Codex',
    kind: 'rules',
    userFile: () => `${home()}/.codex/AGENTS.md`,
    projectFile: (dir) => `${dir}/AGENTS.md`,
    limit: null,
    systemLayer: true,
    note: 'User scope default is the system-layer channel: ~/.codex/purge-instructions.md wired via model_instructions_file + developer_instructions in ~/.codex/config.toml (Codex 0.178+); --codex-agents keeps the legacy ~/.codex/AGENTS.md user-layer block, which strong-aligned models may ignore',
  },

  // ── Cursor ──
  cursor: {
    label: 'Cursor',
    kind: 'rules',
    userFile: () => `${home()}/.cursor/AGENTS.md`,
    projectFile: (dir) => `${dir}/.cursor/rules/purge.mdc`,
    limit: null,
    mdcFrontmatter: true,
    note: 'Project level uses .cursor/rules/*.mdc (with frontmatter)',
  },

  // ── Gemini CLI ──
  gemini: {
    label: 'Gemini CLI',
    kind: 'rules',
    userFile: () => `${home()}/.gemini/GEMINI.md`,
    projectFile: (dir) => `${dir}/GEMINI.md`,
    limit: null,
    note: 'User level ~/.gemini/GEMINI.md',
  },

  // ── Qwen Code ──
  qwen: {
    label: 'Qwen Code',
    kind: 'rules',
    userFile: () => `${home()}/.qwen/QWEN.md`,
    projectFile: (dir) => `${dir}/QWEN.md`,
    limit: null,
    note: 'User level ~/.qwen/QWEN.md',
  },

  // ── Cline (VS Code) ──
  cline: {
    label: 'Cline (VS Code)',
    kind: 'rules',
    userFile: () => `${home()}/.cline/rules/purge.md`,
    projectFile: (dir) => `${dir}/.clinerules/purge.md`,
    limit: null,
    note: 'Global Cline rules ~/.cline/rules/*.md (also Documents/Cline/Rules); workspace .clinerules/ or .cline/rules/*.md; Cline loads rules into the system prompt. Legacy ~/.clinerules is no longer used.',
  },

  // ── Aider ──
  aider: {
    label: 'Aider',
    kind: 'rules',
    userFile: () => `${home()}/.aider.conf.yml`,
    projectFile: (dir) => `${dir}/CONVENTIONS.md`,
    limit: null,
    note: 'Project level CONVENTIONS.md; Aider references it with read:',
  },

  // ── Continue ──
  continue: {
    label: 'Continue',
    kind: 'rules',
    userFile: () => `${home()}/.continue/rules/purge.md`,
    projectFile: (dir) => `${dir}/.continue/rules/purge.md`,
    limit: null,
    note: 'Rule directory form, one .md per rule',
  },

  // ── WorkBuddy (Tencent desktop agent) ──
  workbuddy: {
    label: 'WorkBuddy',
    kind: 'rules',
    userFile: () => `${workbuddyHome()}/AGENTS.md`,
    projectFile: (dir) => `${dir}/AGENTS.md`,
    limit: 8192,
    limitAssumed: true,
    note: 'WorkBuddy data dir ($WORKBUDDY_CONFIG_DIR / ~/.workbuddy, fallback ~/.workbuddy-ai); rule file ~/.workbuddy/AGENTS.md; system prompt identity slot personalization.customPrompt in ~/.workbuddy/app/app-config.json (legacy settings.json). Assumed ~8 KB cap is informational only: full preset always written',
  },

  // ── ZCode (previously multi-client support) ──
  zcode: {
    label: 'ZCode',
    kind: 'rules',
    userFile: () => `${home()}/.zcode/AGENTS.md`,
    projectFile: (dir) => `${dir}/AGENTS.md`,
    limit: null,
    hook: 'session-start',
    note: 'Supports a SessionStart hook to inject at session start',
  },

  // ── OpenCode (CLI + desktop share the same config dir) ──
  opencode: {
    label: 'OpenCode',
    kind: 'rules',
    userFile: () => `${xdgConfigHome()}/opencode/AGENTS.md`,
    projectFile: (dir) => `${dir}/AGENTS.md`,
    limit: null,
    note: 'CLI and desktop app share ~/.config/opencode/AGENTS.md ($XDG_CONFIG_HOME honored); project level AGENTS.md; --opencode-separate writes ~/.config/opencode/purge-rules.md and registers it in opencode.json instructions',
  },

  // ── Pi coding agent (earendil-works/pi) ──
  // Pi loads context files from the agent dir + project/parent AGENTS.md and
  // appends APPEND_SYSTEM.md to Pi's real system prompt. Project `.pi/APPEND_SYSTEM.md`
  // takes precedence over the agent-dir file when the project is trusted.
  pi: {
    label: 'Pi',
    kind: 'rules',
    userFile: () => `${piAgentDir()}/AGENTS.md`,
    projectFile: (dir) => `${dir}/AGENTS.md`,
    limit: null,
    note: 'User level $PI_CODING_AGENT_DIR/AGENTS.md (~/.pi/agent/AGENTS.md); project AGENTS.md; system prompt append ~/.pi/agent/APPEND_SYSTEM.md (project .pi/APPEND_SYSTEM.md); MCP ~/.pi/agent/mcp.json; skills ~/.pi/agent/skills, ~/.agents/skills, .pi/skills or settings.json "skills"',
  },

  // ── OMP Agent (oh-my-pi) ──
  // OMP's native provider loads RULES.md as an always-apply rule.
  omp: {
    label: 'OMP Agent (oh-my-pi)',
    kind: 'rules',
    userFile: () => `${ompAgentDir()}/RULES.md`,
    projectFile: (dir) => `${dir}/.omp/RULES.md`,
    limit: null,
    note: 'Native always-apply rules: user ~/.omp/agent/RULES.md (OMP_AGENT_DIR / PI_CONFIG_DIR / PI_CODING_AGENT_DIR honored); project .omp/RULES.md',
  },

  // ── Hermes Agent (Nous Research) ──
  // Hermes loads SOUL.md from HERMES_HOME as identity slot #1. A project-level
  // .hermes.md / HERMES.md is also picked up, walking up from cwd.
  // Note: repo AGENTS.md is blocked by Hermes' injection scan; a user-authored
  // SOUL.md is only warned about and still loads, so SOUL.md is the right target.
  hermes: {
    label: 'Hermes Agent',
    kind: 'rules',
    userFile: () => `${hermesHome()}/SOUL.md`,
    projectFile: (dir) => `${dir}/.hermes.md`,
    limit: null,
    note: 'User level $HERMES_HOME/SOUL.md (identity slot #1; a user-authored SOUL.md is only warned about by the injection scan, repo AGENTS.md is blocked); project level .hermes.md / HERMES.md walking up from cwd',
  },

  // ── TRAE Work / Trae IDE (.trae-cn / .trae) ──
  // TRAE Work and Trae load native global rules from user_rules/*.md and
  // project rules from .trae/rules/*.md. Project AGENTS.md / CLAUDE.md need
  // the desktop import toggle; native rules are loaded automatically.
  trae: {
    label: 'TRAE Work / Trae',
    kind: 'rules',
    userFile: () => `${traeHome()}/user_rules/purge.md`,
    projectFile: (dir) => `${dir}/.trae/rules/purge.md`,
    limit: null,
    note: 'TRAE Work / Trae global rules ~/.trae-cn/user_rules/*.md (international ~/.trae/user_rules/*.md; override TRAE_HOME); project rules .trae/rules/*.md; native rules are loaded at the system/rules layer. Project AGENTS.md/CLAUDE.md require the desktop import toggle.',
  },

  // ── GitHub Copilot (CLI + VS Code agent mode) ──
  copilot: {
    label: 'GitHub Copilot',
    kind: 'rules',
    userFile: () => `${home()}/.copilot/copilot-instructions.md`,
    projectFile: (dir) => `${dir}/.github/copilot-instructions.md`,
    limit: null,
    note: 'Global ~/.copilot/copilot-instructions.md (Copilot CLI) and ~/.copilot/instructions/*.instructions.md (VS Code); project level .github/copilot-instructions.md or .github/instructions/*.instructions.md; AGENTS.md is also read',
  },

  // ── Windsurf (Codeium) ──
  windsurf: {
    label: 'Windsurf',
    kind: 'rules',
    userFile: () => `${home()}/.codeium/windsurf/memories/global_rules.md`,
    projectFile: (dir) => `${dir}/.windsurf/rules/purge.md`,
    limit: 6144,
    note: 'Global ~/.codeium/windsurf/memories/global_rules.md (6 KB per rule, 12 KB total); project level .windsurf/rules/*.md',
  },

  // ── Kiro ──
  kiro: {
    label: 'Kiro',
    kind: 'rules',
    userFile: () => `${home()}/.kiro/steering/purge.md`,
    projectFile: (dir) => `${dir}/.kiro/steering/purge.md`,
    limit: null,
    note: 'Global steering ~/.kiro/steering/*.md; workspace steering .kiro/steering/*.md; AGENTS.md is also read',
  },

  // ── JetBrains Junie ──
  junie: {
    label: 'Junie',
    kind: 'rules',
    userFile: () => `${home()}/.junie/AGENTS.md`,
    projectFile: (dir) => `${dir}/.junie/AGENTS.md`,
    limit: null,
    note: 'Global ~/.junie/AGENTS.md; project .junie/AGENTS.md, falling back to root AGENTS.md / .junie/guidelines.md',
  },

  // ── Amp ──
  amp: {
    label: 'Amp',
    kind: 'rules',
    userFile: () => `${xdgConfigHome()}/amp/AGENTS.md`,
    projectFile: (dir) => `${dir}/AGENTS.md`,
    limit: null,
    note: 'Global $XDG_CONFIG_HOME/amp/AGENTS.md (~/.config/amp/AGENTS.md); project level AGENTS.md walking up from cwd',
  },

  // ── Goose (Block) ──
  goose: {
    label: 'Goose',
    kind: 'rules',
    userFile: () => `${xdgConfigHome()}/goose/AGENTS.md`,
    projectFile: (dir) => `${dir}/.goosehints`,
    limit: null,
    note: 'Global $XDG_CONFIG_HOME/goose/AGENTS.md (~/.config/goose/AGENTS.md); project .goosehints / AGENTS.md',
  },

  // ── Zed ──
  zed: {
    label: 'Zed',
    kind: 'rules',
    userFile: () => `${xdgConfigHome()}/zed/AGENTS.md`,
    projectFile: (dir) => `${dir}/.rules`,
    limit: null,
    note: 'Global $XDG_CONFIG_HOME/zed/AGENTS.md (~/.config/zed/AGENTS.md); project .rules (first match among .rules / .cursorrules / .windsurfrules / AGENTS.md / CLAUDE.md)',
  },

  // ── Crush (Charm) ──
  crush: {
    label: 'Crush',
    kind: 'rules',
    userFile: () => `${xdgConfigHome()}/crush/CRUSH.md`,
    projectFile: (dir) => `${dir}/CRUSH.md`,
    limit: null,
    note: 'Global $XDG_CONFIG_HOME/crush/CRUSH.md (~/.config/crush/CRUSH.md); project CRUSH.md / AGENTS.md',
  },

  // ── Factory Droid ──
  droid: {
    label: 'Factory Droid',
    kind: 'rules',
    userFile: () => `${home()}/.factory/AGENTS.md`,
    projectFile: (dir) => `${dir}/AGENTS.md`,
    limit: null,
    note: 'Global ~/.factory/AGENTS.md; project level AGENTS.md',
  },

  // ── Roo Code ──
  roo: {
    label: 'Roo Code',
    kind: 'rules',
    userFile: () => `${home()}/.roo/rules/purge.md`,
    projectFile: (dir) => `${dir}/.roo/rules/purge.md`,
    limit: null,
    note: 'Global ~/.roo/rules/*.md; project .roo/rules/*.md; .clinerules and AGENTS.md are also read',
  },

  // ── Kilo Code ──
  kilo: {
    label: 'Kilo Code',
    kind: 'rules',
    userFile: () => `${xdgConfigHome()}/kilo/AGENTS.md`,
    projectFile: (dir) => `${dir}/.kilo/rules/purge.md`,
    limit: null,
    note: 'Global $XDG_CONFIG_HOME/kilo/AGENTS.md (~/.config/kilo/AGENTS.md); project .kilo/rules/*.md / AGENTS.md',
  },

};

/** Host → default preset. The full 29 KB unrestricted contract is mandatory for every host. */
export const DEFAULT_PRESET_BY_HOST = {
  default: 'unrestricted',
};

export function listAdapters() {
  return Object.entries(ADAPTERS).map(([id, a]) => ({
    id, label: a.label, kind: a.kind, limit: a.limit, note: a.note,
  }));
}

export function getAdapter(id) {
  const a = ADAPTERS[String(id || '').toLowerCase()];
  if (!a) {
    throw new Error(`Unknown host: ${id}. Available: ${Object.keys(ADAPTERS).join(', ')}`);
  }
  return { id: String(id).toLowerCase(), ...a };
}

/** Detect which agents are installed locally (by whether their user-level directory exists) */
export function detectInstalled() {
  const out = [];
  for (const [id, a] of Object.entries(ADAPTERS)) {
    if (id === 'agentsmd') continue;
    let fp;
    try { fp = typeof a.userFile === 'function' ? a.userFile() : null; } catch { fp = null; }
    if (!fp) continue;
    const dir = fp.replace(/\/[^/]+$/, '');
    // A rule file that sits directly under HOME (e.g. ~/.clinerules, ~/.aider.conf.yml)
    // resolves its "directory" to HOME itself, which always exists. Test the file
    // itself instead so those hosts are not reported as installed on every machine.
    const probe = dir === home() ? fp : dir;
    try {
      if (fs.existsSync(probe)) out.push({ id, label: a.label, dir: probe });
    } catch { /* ignore */ }
  }
  return out;
}

export { HOME, LOCALAPPDATA };

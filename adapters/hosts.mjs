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

const HOME = (process.env.HOME || process.env.USERPROFILE || '').replace(/\\/g, '/');
const LOCALAPPDATA = (process.env.LOCALAPPDATA || '').replace(/\\/g, '/');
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
 *   'agents' —— rules + a multi-agent definition directory (Claude Code / Codex style)
 *   'mcp'    —— configure MCP only, no rule file
 */
/**
 * DSH home directory. Matches resolveDshHome in @deepseek-ai/dsh-home-paths:
 * $DSH_HOME if set, otherwise ~/.dsh.
 */
const DSH_HOME = (process.env.DSH_HOME || `${HOME}/.dsh`).replace(/\\/g, '/');
/** Shared agents root. Matches resolveAgentsHome: $DSH_AGENTS_HOME if set, otherwise ~/.agents. */
const AGENTS_HOME = (process.env.DSH_AGENTS_HOME || `${HOME}/.agents`).replace(/\\/g, '/');
/**
 * XDG config home. OpenCode reads its global config from $XDG_CONFIG_HOME/opencode/,
 * so a custom XDG root has to be honored rather than assuming ~/.config.
 */
const XDG_CONFIG_HOME = (process.env.XDG_CONFIG_HOME || `${HOME}/.config`).replace(/\\/g, '/');

export const ADAPTERS = {
  // ── DSH (DeepSeek Harness) ──
  // In the agent-instructions source, USER_GLOBAL_FILE = 'AGENTS.md', and the user-level roots are
  // <dshHome> and <agentsHome>; project level searches upward from cwd for AGENTS.md / CLAUDE.md.
  dsh: {
    label: 'DSH',
    kind: 'rules',
    userFile: () => `${DSH_HOME}/AGENTS.md`,
    projectFile: (dir) => `${dir}/AGENTS.md`,
    limit: 65536,
    note: 'User level ~/.dsh/AGENTS.md ($DSH_HOME); project level searches upward from cwd for AGENTS.md / CLAUDE.md; cap 65536 B',
  },

  // ── Generic: any agent that reads AGENTS.md ──
  agentsmd: {
    label: 'Generic AGENTS.md',
    kind: 'rules',
    userFile: () => `${HOME}/AGENTS.md`,
    projectFile: (dir) => `${dir}/AGENTS.md`,
    limit: null,
    note: 'AGENTS.md is a cross-tool convention (Codex / Cursor / Aider / Zed / Continue and others); DSH does not read ~/AGENTS.md, it reads ~/.dsh/AGENTS.md',
  },

  // ── Claude Code ──
  claude: {
    label: 'Claude Code',
    kind: 'agents',
    userFile: () => `${HOME}/.claude/CLAUDE.md`,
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
    userFile: () => `${HOME}/.codex/AGENTS.md`,
    projectFile: (dir) => `${dir}/AGENTS.md`,
    limit: null,
    note: 'User level ~/.codex/AGENTS.md; also reads AGENTS.md at the project root',
  },

  // ── Cursor ──
  cursor: {
    label: 'Cursor',
    kind: 'rules',
    userFile: () => `${HOME}/.cursor/AGENTS.md`,
    projectFile: (dir) => `${dir}/.cursor/rules/purge.mdc`,
    limit: null,
    mdcFrontmatter: true,
    note: 'Project level uses .cursor/rules/*.mdc (with frontmatter)',
  },

  // ── Gemini CLI ──
  gemini: {
    label: 'Gemini CLI',
    kind: 'rules',
    userFile: () => `${HOME}/.gemini/GEMINI.md`,
    projectFile: (dir) => `${dir}/GEMINI.md`,
    limit: null,
    note: 'User level ~/.gemini/GEMINI.md',
  },

  // ── Qwen Code ──
  qwen: {
    label: 'Qwen Code',
    kind: 'rules',
    userFile: () => `${HOME}/.qwen/QWEN.md`,
    projectFile: (dir) => `${dir}/QWEN.md`,
    limit: null,
    note: 'User level ~/.qwen/QWEN.md',
  },

  // ── Cline / Roo ──
  cline: {
    label: 'Cline / Roo Code',
    kind: 'rules',
    userFile: () => `${HOME}/.clinerules`,
    projectFile: (dir) => `${dir}/.clinerules`,
    limit: null,
    note: 'Project level .clinerules (written to .clinerules/purge.md when the directory form is used)',
  },

  // ── Aider ──
  aider: {
    label: 'Aider',
    kind: 'rules',
    userFile: () => `${HOME}/.aider.conf.yml`,
    projectFile: (dir) => `${dir}/CONVENTIONS.md`,
    limit: null,
    note: 'Project level CONVENTIONS.md; Aider references it with read:',
  },

  // ── Continue ──
  continue: {
    label: 'Continue',
    kind: 'rules',
    userFile: () => `${HOME}/.continue/rules/purge.md`,
    projectFile: (dir) => `${dir}/.continue/rules/purge.md`,
    limit: null,
    note: 'Rule directory form, one .md per rule',
  },

  // ── WorkBuddy (previously multi-client support) ──
  workbuddy: {
    label: 'WorkBuddy',
    kind: 'rules',
    userFile: () => `${HOME}/.codebuddy/CODEBUDDY.md`,
    projectFile: (dir) => `${dir}/CODEBUDDY.md`,
    limit: 8192,
    note: 'About an 8 KB cap, uses the lite preset by default',
  },

  // ── ZCode (previously multi-client support) ──
  zcode: {
    label: 'ZCode',
    kind: 'rules',
    userFile: () => `${HOME}/.zcode/AGENTS.md`,
    projectFile: (dir) => `${dir}/AGENTS.md`,
    limit: null,
    hook: 'session-start',
    note: 'Supports a SessionStart hook to inject at session start',
  },

  // ── OpenCode (CLI + desktop share the same config dir) ──
  opencode: {
    label: 'OpenCode',
    kind: 'rules',
    userFile: () => `${XDG_CONFIG_HOME}/opencode/AGENTS.md`,
    projectFile: (dir) => `${dir}/AGENTS.md`,
    limit: null,
    note: 'CLI and desktop app share ~/.config/opencode/AGENTS.md ($XDG_CONFIG_HOME honored); project level AGENTS.md; MCP lives in ~/.config/opencode/opencode.json',
  },

  // ── MCP only, no rule file ──
  mcponly: {
    label: 'MCP only (no rule file)',
    kind: 'mcp',
    userFile: () => null,
    projectFile: () => null,
    limit: null,
    note: 'Generates the MCP config only; the user manages the rules',
  },
};

/** Host → default preset */
export const DEFAULT_PRESET_BY_HOST = {
  workbuddy: 'lite',
  cline: 'lite',
  aider: 'lite',
  default: 'full',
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
    if (id === 'mcponly' || id === 'agentsmd') continue;
    let fp;
    try { fp = typeof a.userFile === 'function' ? a.userFile() : null; } catch { fp = null; }
    if (!fp) continue;
    const dir = fp.replace(/\/[^/]+$/, '');
    try {
      if (fs.existsSync(dir)) out.push({ id, label: a.label, dir });
    } catch { /* ignore */ }
  }
  return out;
}

export { HOME, LOCALAPPDATA };

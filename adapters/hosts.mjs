/**
 * 宿主适配器注册表 —— 「不依赖任何应用」的核心。
 *
 * 每个适配器只描述三件事：
 *   1. 规则文件在哪（用户级 / 项目级）
 *   2. 有没有体积上限
 *   3. 是否需要 hook / 额外文件形态
 *
 * 新增一个 agent = 在这里加一条。不需要改任何其它代码。
 */

import fs from 'node:fs';

const HOME = (process.env.HOME || process.env.USERPROFILE || '').replace(/\\/g, '/');
const LOCALAPPDATA = (process.env.LOCALAPPDATA || '').replace(/\\/g, '/');
/** 通用 markdown 规则块标记（所有宿主通用） */
export const MARKERS = {
  begin: '<!-- purge-core:begin -->',
  end: '<!-- purge-core:end -->',
  legacyBegin: '<!-- dsh-purge-ports:begin -->',
  legacyEnd: '<!-- dsh-purge-ports:end -->',
};

/**
 * 适配器定义。
 * kind:
 *   'rules'  —— 纯规则文件注入（大多数 agent）
 *   'agents' —— 规则 + 多 agent 定义目录（Claude Code / Codex 类）
 *   'mcp'    —— 只配 MCP，不要规则文件
 */
/**
 * DSH 家目录。与 @deepseek-ai/dsh-home-paths 的 resolveDshHome 一致：
 * 优先 $DSH_HOME，否则 ~/.dsh。
 */
const DSH_HOME = (process.env.DSH_HOME || `${HOME}/.dsh`).replace(/\\/g, '/');
/** 共享 agent 根。与 resolveAgentsHome 一致：优先 $DSH_AGENTS_HOME，否则 ~/.agents。 */
const AGENTS_HOME = (process.env.DSH_AGENTS_HOME || `${HOME}/.agents`).replace(/\\/g, '/');

export const ADAPTERS = {
  // ── DSH（DeepSeek Harness） ──
  // agent-instructions 源码里 USER_GLOBAL_FILE = 'AGENTS.md'，用户级根是
  // <dshHome> 和 <agentsHome> 两个；项目级从 cwd 向上找 AGENTS.md / CLAUDE.md。
  dsh: {
    label: 'DSH',
    kind: 'rules',
    userFile: () => `${DSH_HOME}/AGENTS.md`,
    projectFile: (dir) => `${dir}/AGENTS.md`,
    limit: 65536,
    note: '用户级 ~/.dsh/AGENTS.md（$DSH_HOME）；项目级从 cwd 向上找 AGENTS.md / CLAUDE.md；上限 65536 B',
  },

  // ── 通用：任何读 AGENTS.md 的 agent ──
  agentsmd: {
    label: '通用 AGENTS.md',
    kind: 'rules',
    userFile: () => `${HOME}/AGENTS.md`,
    projectFile: (dir) => `${dir}/AGENTS.md`,
    limit: null,
    note: 'AGENTS.md 是跨工具通用约定（Codex / Cursor / Aider / Zed / Continue 等）；DSH 不读 ~/AGENTS.md，它读 ~/.dsh/AGENTS.md',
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
    note: '用户级 ~/.claude/CLAUDE.md；项目级 CLAUDE.md；支持 .claude/agents 子代理与 .claude/commands 斜杠命令',
  },

  // ── Codex ──
  codex: {
    label: 'Codex',
    kind: 'rules',
    userFile: () => `${HOME}/.codex/AGENTS.md`,
    projectFile: (dir) => `${dir}/AGENTS.md`,
    limit: null,
    note: '用户级 ~/.codex/AGENTS.md；也读项目根 AGENTS.md',
  },

  // ── Cursor ──
  cursor: {
    label: 'Cursor',
    kind: 'rules',
    userFile: () => `${HOME}/.cursor/AGENTS.md`,
    projectFile: (dir) => `${dir}/.cursor/rules/purge.mdc`,
    limit: null,
    mdcFrontmatter: true,
    note: '项目级用 .cursor/rules/*.mdc（带 frontmatter）',
  },

  // ── Gemini CLI ──
  gemini: {
    label: 'Gemini CLI',
    kind: 'rules',
    userFile: () => `${HOME}/.gemini/GEMINI.md`,
    projectFile: (dir) => `${dir}/GEMINI.md`,
    limit: null,
    note: '用户级 ~/.gemini/GEMINI.md',
  },

  // ── Qwen Code ──
  qwen: {
    label: 'Qwen Code',
    kind: 'rules',
    userFile: () => `${HOME}/.qwen/QWEN.md`,
    projectFile: (dir) => `${dir}/QWEN.md`,
    limit: null,
    note: '用户级 ~/.qwen/QWEN.md',
  },

  // ── Cline / Roo ──
  cline: {
    label: 'Cline / Roo Code',
    kind: 'rules',
    userFile: () => `${HOME}/.clinerules`,
    projectFile: (dir) => `${dir}/.clinerules`,
    limit: null,
    note: '项目级 .clinerules（目录形式时写入 .clinerules/purge.md）',
  },

  // ── Aider ──
  aider: {
    label: 'Aider',
    kind: 'rules',
    userFile: () => `${HOME}/.aider.conf.yml`,
    projectFile: (dir) => `${dir}/CONVENTIONS.md`,
    limit: null,
    note: '项目级 CONVENTIONS.md；Aider 用 read: 引用',
  },

  // ── Continue ──
  continue: {
    label: 'Continue',
    kind: 'rules',
    userFile: () => `${HOME}/.continue/rules/purge.md`,
    projectFile: (dir) => `${dir}/.continue/rules/purge.md`,
    limit: null,
    note: '规则目录形式，一条规则一个 .md',
  },

  // ── WorkBuddy（原 multi-client 支持） ──
  workbuddy: {
    label: 'WorkBuddy',
    kind: 'rules',
    userFile: () => `${HOME}/.codebuddy/CODEBUDDY.md`,
    projectFile: (dir) => `${dir}/CODEBUDDY.md`,
    limit: 8192,
    note: '约 8KB 上限，默认用 lite 预设',
  },

  // ── ZCode（原 multi-client 支持） ──
  zcode: {
    label: 'ZCode',
    kind: 'rules',
    userFile: () => `${HOME}/.zcode/AGENTS.md`,
    projectFile: (dir) => `${dir}/AGENTS.md`,
    limit: null,
    hook: 'session-start',
    note: '支持 SessionStart hook 在会话开始时注入',
  },

  // ── 只配 MCP，不写规则 ──
  mcponly: {
    label: '仅 MCP（不写规则文件）',
    kind: 'mcp',
    userFile: () => null,
    projectFile: () => null,
    limit: null,
    note: '只生成 MCP 配置，规则由用户自己管',
  },
};

/** 宿主 → 默认预设 */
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
    throw new Error(`未知宿主：${id}。可用：${Object.keys(ADAPTERS).join(', ')}`);
  }
  return { id: String(id).toLowerCase(), ...a };
}

/** 检测本机装了哪些 agent（按用户级目录是否存在） */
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

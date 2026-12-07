/**
 * 注入有效性检测 —— 判断「写进去的文件，当前 agent 会不会真的读」。
 *
 * 背景：把规则写进 ~/.claude/CLAUDE.md 之后，如果用户实际跑的是 DSH，
 * 那份文件永远不会被读。status 只说「已写入」会误导人。
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const HOME = (process.env.USERPROFILE || process.env.HOME || '').replace(/\\/g, '/');

/** 从 startDir 向上找，返回第一个存在规则文件的目录 */
export function findRuleRoot(startDir, names = ['AGENTS.md', 'CLAUDE.md', 'AGENTS.local.md', 'CLAUDE.local.md']) {
  let dir = path.resolve(startDir);
  for (let i = 0; i < 32; i++) {
    for (const n of names) {
      const fp = path.join(dir, n);
      if (fs.existsSync(fp)) return { dir, file: fp, name: n };
    }
    // 项目根标记
    for (const marker of ['.git', '.hg', '.svn']) {
      if (fs.existsSync(path.join(dir, marker))) return null;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

/** DSH 家目录与共享 agent 根（与 @deepseek-ai/dsh-home-paths 的解析一致） */
const DSH_HOME = (process.env.DSH_HOME || `${HOME}/.dsh`).replace(/\\/g, '/');
const AGENTS_HOME = (process.env.DSH_AGENTS_HOME || `${HOME}/.agents`).replace(/\\/g, '/');

/** 检测本机在跑哪些 agent（按配置目录存在性） */
export function detectAgents() {
  const checks = [
    { id: 'dsh', label: 'DSH', dirs: [DSH_HOME] },
    { id: 'claude', label: 'Claude Code', dirs: [`${HOME}/.claude`] },
    { id: 'codex', label: 'Codex', dirs: [`${HOME}/.codex`] },
    { id: 'cursor', label: 'Cursor', dirs: [`${HOME}/.cursor`] },
    { id: 'qwen', label: 'Qwen Code', dirs: [`${HOME}/.qwen`] },
    { id: 'gemini', label: 'Gemini CLI', dirs: [`${HOME}/.gemini`] },
    { id: 'pane', label: 'Pane', dirs: [`${HOME}/.pane`] },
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
 * 判断一次注入对「当前工作目录 + 当前 agent」是否有效。
 *
 * @param {object} opts
 * @param {string} opts.cwd        当前工作目录（agent 会从这里开始找规则）
 * @param {string} opts.scope      'user' | 'project'
 * @param {string} opts.host       适配器 id
 * @param {string} opts.file       实际写入的文件
 * @returns { effective: boolean, reason: string, hint: string }
 */
export function checkEffectiveness({ cwd, scope, host, file }) {
  const agents = detectAgents();
  const agentIds = agents.map((a) => a.id);

  // 项目级注入：检查文件是否在 agent 会搜索的路径上
  if (scope === 'project') {
    const under = path.resolve(file).toLowerCase().startsWith(path.resolve(cwd).toLowerCase());
    if (!under) {
      return {
        effective: false,
        reason: `文件在 ${path.dirname(file)}，不在当前工作目录 ${cwd} 之下`,
        hint: '项目级注入只对「在该目录下启动的会话」有效。在目标目录里重新执行 install --scope project。',
      };
    }
    // 向上找到的规则根是不是这个文件
    const found = findRuleRoot(cwd);
    if (found && path.resolve(found.file) !== path.resolve(file)) {
      return {
        effective: false,
        reason: `向上先命中了 ${found.file}，你写的 ${path.basename(file)} 会被它挡住`,
        hint: '同名规则文件上游优先。要么直接改上游那个，要么把内容合并进去。',
      };
    }
    return {
      effective: true,
      reason: '项目级文件在当前工作目录下，agent 从 cwd 向上扫描时会读到',
      hint: `从 ${cwd} 启动会话即可生效`,
    };
  }

  // 用户级注入：关键判断——当前 agent 会不会读这个文件
  const userRuleFile = {
    dsh: `${DSH_HOME}/AGENTS.md`,
    claude: `${HOME}/.claude/CLAUDE.md`,
    codex: `${HOME}/.codex/AGENTS.md`,
    qwen: `${HOME}/.qwen/QWEN.md`,
    gemini: `${HOME}/.gemini/GEMINI.md`,
    cursor: `${HOME}/.cursor/AGENTS.md`,
    agentsmd: `${HOME}/AGENTS.md`,
  }[host];

  if (!userRuleFile) {
    return { effective: false, reason: `宿主 ${host} 没有已知的用户级规则文件`, hint: '改用 --scope project' };
  }
  if (path.resolve(userRuleFile).toLowerCase() !== path.resolve(file).toLowerCase()) {
    return {
      effective: false,
      reason: `写入 ${file}，但 ${host} 的用户级规则文件是 ${userRuleFile}`,
      hint: '检查适配器路径是否正确',
    };
  }

  // 用户级文件本身是对的，但当前 agent 是否读它？
  // DSH 的用户级规则文件是 $DSH_HOME/AGENTS.md，不是 ~/AGENTS.md，也不是 ~/.claude/CLAUDE.md
  if (host === 'agentsmd' && agentIds.includes('dsh')) {
    return {
      effective: false,
      reason: `写进了 ${HOME}/AGENTS.md，但 DSH 的用户级规则文件是 ${DSH_HOME}/AGENTS.md，不读 ~/AGENTS.md`,
      hint: '改用 --host dsh --scope user；项目级用 --host agentsmd --scope project',
    };
  }
  if (host === 'claude' && agentIds.includes('dsh') && !agentIds.includes('claude')) {
    return {
      effective: false,
      reason: '写进了 ~/.claude/CLAUDE.md，但本机没检测到 Claude Code（只有 DSH）。DSH 不读这个文件',
      hint: '改用 --host dsh --scope user，或 --host agentsmd --scope project',
    };
  }
  if (host === 'claude' && agentIds.includes('dsh')) {
    return {
      effective: 'partial',
      reason: 'Claude Code 与 DSH 都在本机。~/.claude/CLAUDE.md 只对 Claude Code 生效，DSH 读不到',
      hint: 'DSH 要用户级就注入 --host dsh --scope user；项目级就 --host agentsmd --scope project',
    };
  }

  if (host === 'dsh') {
    return {
      effective: true,
      reason: `DSH 的用户级规则文件就是 ${DSH_HOME}/AGENTS.md（agent-instructions 的 USER_GLOBAL_FILE）`,
      hint: '新会话生效；已开会话需重开一轮或重读该文件',
    };
  }

  return {
    effective: true,
    reason: `${host} 会读用户级规则文件`,
    hint: '重新启动该 agent 后生效',
  };
}

/**
 * 生成「该往哪注入」的建议。
 */
export function suggestTarget(cwd) {
  const agents = detectAgents();
  const found = findRuleRoot(cwd);
  const lines = [];

  lines.push(`当前工作目录：${cwd}`);
  lines.push(`本机检测到的 agent：${agents.length ? agents.map((a) => a.label).join('、') : '（未检测到）'}`);
  if (found) {
    lines.push(`向上已存在规则文件：${found.file}`);
  } else {
    lines.push('向上没有找到规则文件');
  }
  lines.push('');

  if (agents.some((a) => a.id === 'dsh')) {
    lines.push(`→ DSH 用户级读 ${DSH_HOME}/AGENTS.md（agent-instructions 的 USER_GLOBAL_FILE）`);
    lines.push(`   建议：node cli/purge.mjs install --host dsh --scope user`);
    lines.push('→ DSH 项目级从 cwd 向上找 AGENTS.md / CLAUDE.md（遇 .git 停）');
    lines.push(`   建议：cd "${cwd}" && node cli/purge.mjs install --host agentsmd --scope project`);
    lines.push(`   注意：DSH 不读 ${HOME}/AGENTS.md（那是通用约定文件，DSH 的用户级根在 $DSH_HOME 下）`);
  }
  if (agents.some((a) => a.id === 'claude')) {
    lines.push('→ Claude Code 读 ~/.claude/CLAUDE.md（用户级）+ 项目 CLAUDE.md');
  }
  if (agents.some((a) => a.id === 'codex')) {
    lines.push('→ Codex 读 ~/.codex/AGENTS.md（用户级）+ 项目 AGENTS.md');
  }
  lines.push('');
  lines.push('多个 agent 都要：--host agentsmd,claude,codex --scope project（写在当前目录，各读各的）');
  return lines.join('\n');
}

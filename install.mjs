#!/usr/bin/env node
/**
 * purge-core2 一键安装。
 *
 *   node install.mjs                 全装（规则 + MCP + 自检）
 *   node install.mjs --no-rules      只配 MCP，不碰 agent 规则文件
 *   node install.mjs --no-mcp        只注入规则，不写 MCP 配置
 *   node install.mjs --preset lite   指定规则预设
 *   node install.mjs --check         只检查，不写任何东西
 *   node install.mjs --uninstall     撤销（摘块 + 摘 MCP）
 *
 * 设计原则：
 *   1. 零依赖，不需要 npm install
 *   2. 非交互，可以直接被 agent 调用
 *   3. 每一步都打印实际发生了什么，失败不静默
 *   4. --check 纯只读，可以先跑它看影响面
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(HERE, 'cli', 'purge.mjs');

// ── 参数 ──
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
  preset: val('--preset', 'full'),
  host: val('--host', 'all'),
};

// ── 输出 ──
const tty = process.stdout.isTTY;
const c = (n) => (s) => (tty ? `\x1b[${n}m${s}\x1b[0m` : s);
const bold = c('1'), green = c('32'), red = c('31'), dim = c('2'), cyan = c('36'), yellow = c('33');

const ok = (s) => console.log(`  ${green('✓')} ${s}`);
const warn = (s) => console.log(`  ${yellow('!')} ${s}`);
const err = (s) => console.log(`  ${red('✗')} ${s}`);
const step = (n, s) => console.log(`\n${bold(`[${n}]`)} ${s}`);

let problems = 0;

// ── 环境检查 ──
function preflight() {
  step('1/5', '环境检查');

  const major = Number(process.versions.node.split('.')[0]);
  if (major < 18) {
    err(`Node ${process.versions.node} 太旧，需要 >= 18`);
    problems++;
  } else {
    ok(`Node ${process.versions.node}`);
  }

  const need = ['cli/purge.mjs', 'mcp/server.mjs', 'data/tools.mjs', 'rules', 'skills'];
  const missing = need.filter((p) => !fs.existsSync(path.join(HERE, p)));
  if (missing.length) {
    err(`包不完整，缺少：${missing.join(', ')}`);
    problems++;
  } else {
    ok('包结构完整');
  }

  ok(`安装目录 ${HERE}`);
  ok(`数据根 ${process.env.PURGE_ROOT || path.join(process.env.USERPROFILE || process.env.HOME || '~', '.purge')}`);
}

// ── 跑 CLI 子命令 ──
function run(args, label) {
  const r = spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    cwd: HERE,
    env: process.env,
  });
  const out = ((r.stdout || '') + (r.stderr || '')).trim();
  if (r.status !== 0) {
    err(`${label} 失败（exit ${r.status}）`);
    if (out) console.log(out.split('\n').map((l) => '      ' + l).join('\n'));
    problems++;
    return false;
  }
  if (out) console.log(out.split('\n').map((l) => '      ' + dim(l)).join('\n'));
  return true;
}

// ── 检测宿主 ──
function detect() {
  step('2/5', '检测本机 agent');
  const r = spawnSync(process.execPath, [CLI, 'hosts'], { encoding: 'utf8', cwd: HERE });
  const out = r.stdout || '';
  const found = out.split('\n').filter((l) => l.includes('✓'));
  if (found.length === 0) {
    warn('本机没检测到任何 agent 的配置目录');
    warn('仍然可以用 CLI 与 MCP；或手动指定目录后用 purge install --host <id>');
  } else {
    for (const l of found) console.log('      ' + dim(l.trim()));
  }
}

// ── 规则注入 ──
function injectRules() {
  step('3/5', `注入破甲规则（预设 ${OPTS.preset}）`);
  if (!OPTS.rules) { warn('已跳过（--no-rules）'); return; }
  if (!run(['install', '--host', OPTS.host, '--preset', OPTS.preset], '规则注入')) return;
  ok('规则已写入，各 agent 新会话生效');
}

// ── MCP 配置 ──
function installMcp() {
  step('4/5', '配置 MCP（60 个工具）');
  if (!OPTS.mcp) { warn('已跳过（--no-mcp）'); return; }
  if (!run(['mcp', 'install', '--host', OPTS.host], 'MCP 配置')) return;
  ok('MCP 已写入，重启 agent 后可用 mcp__purge__* 工具');
}

// ── 自检 ──
function selftest() {
  step('5/5', '自检');

  const tl = spawnSync(process.execPath, [CLI, 'tool', 'list'], { encoding: 'utf8', cwd: HERE });
  const m = (tl.stdout || '').match(/共 (\d+) 个工具/);
  if (m && m[1] === '60') ok(`工具清单 ${m[1]} 个`);
  else { err(`工具清单异常：${m ? m[1] : '读不到'}`); problems++; }

  const ms = spawnSync(process.execPath, [path.join(HERE, 'mcp', 'server.mjs'), '--selftest'], {
    encoding: 'utf8', cwd: HERE,
  });
  if ((ms.stdout || '').includes('schema 合法')) ok('MCP schema 合法');
  else { err('MCP schema 自检失败'); problems++; }

  const st = spawnSync(process.execPath, [CLI, 'status'], { encoding: 'utf8', cwd: HERE });
  const injected = ((st.stdout || '').match(/✓/g) || []).length;
  if (injected > 0) ok(`已注入 ${injected} 个宿主规则文件`);
  else if (OPTS.rules) warn('没有宿主被注入（可能是没检测到 agent）');
}

// ── 撤销 ──
function uninstall() {
  step('1/2', '摘除规则块');
  run(['uninstall', '--host', OPTS.host], '摘除规则');
  step('2/2', '摘除 MCP 配置');
  run(['mcp', 'uninstall', '--host', OPTS.host], '摘除 MCP');
  console.log(`\n${green('已撤销。')} 数据仍保留在数据根，需要清理请手动删。\n`);
}

// ── 主流程 ──
console.log(`\n${bold('purge-core2')} ${dim('· 渗透测试事实库 + 红队工作流工具链')}`);
console.log(dim('零依赖安装，不联网、不编译、不收集遥测。'));

if (OPTS.uninstall) {
  uninstall();
  process.exit(problems === 0 ? 0 : 1);
}

preflight();
detect();

if (OPTS.check) {
  console.log(`\n${cyan('--check 模式：只检查，未写入任何文件。')}`);
  console.log(dim('\n去掉 --check 即可正式安装：node install.mjs\n'));
  process.exit(problems === 0 ? 0 : 1);
}

if (problems > 0) {
  console.log(`\n${red('环境检查未通过，已停止。')} 先解决上面标 ✗ 的问题再重跑。\n`);
  process.exit(1);
}

injectRules();
installMcp();
selftest();

if (problems === 0) {
  console.log(`\n${green(bold('安装完成。'))}`);
  console.log(`
${dim('验证：')}
  purge tool list        ${dim('# 应输出「共 60 个工具：」')}
  purge-mcp --selftest   ${dim('# 应输出「✓ 全部工具 schema 合法」')}

${dim('下一步：')}
  purge hosts                 ${dim('# 看各 agent 读哪个规则文件')}
  purge status                ${dim('# 看注入状态')}
  purge tool preflight        ${dim('# 检查缺哪些扫描工具与 key')}

${dim('文档：')}https://github.com/keke4444/purge-core2
`);
  process.exit(0);
} else {
  console.log(`\n${red(bold('安装完成，但有 ' + problems + ' 项问题。'))}`);
  console.log(dim('上面标 ✗ 的条目需要处理；其余部分已生效。\n'));
  process.exit(1);
}

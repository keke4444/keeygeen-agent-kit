#!/usr/bin/env node
/**
 * purge — 破甲规则 + 红队事实库的跨 agent 工具。
 *
 * 零依赖，零安装：node cli/purge.mjs <命令>
 *
 * 两类能力：
 *   rules  —— 把破甲规则注入任意 agent 的规则文件
 *   data   —— 渗透事实库（JSON 落盘）：资产 / 漏洞 / 战果 / 证据 / 报告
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

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const VERSION = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version; }
  catch { return '0.0.0'; }
})();

// ─────────────────────────────────────────────── 参数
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
  for (const h of list) if (!ADAPTERS[h]) fail(`未知宿主：${h}。可用：${Object.keys(ADAPTERS).join(', ')}, all`);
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

  const scopeText = renderScope(readScope());

  for (const h of hosts) {
    const adapter = getAdapter(h);
    if (adapter.kind === 'mcp') { log(`  - ${adapter.label}：跳过规则注入（仅 MCP）`); continue; }

    // 选预设：显式指定就用指定值，否则按宿主上限挑默认
    let presetId = presetArg || (adapter.limit && adapter.limit <= 8192 ? 'lite' : 'full');
    let body;
    try { body = buildRuleText(presetId, scopeText); }
    catch (e) { fail(e.message); }

    // 有体积上限且超了 → 自动降级到能塞下的「最大」预设（大→小依次试）
    // 否则写进去的内容会被宿主截断，规则残缺比没有更坑。
    if (adapter.limit) {
      let bytes = Buffer.byteLength(body, 'utf8');
      if (bytes > adapter.limit) {
        let picked = null;
        for (const fb of ['lite', 'terse']) {
          const b2 = buildRuleText(fb, scopeText);
          if (Buffer.byteLength(b2, 'utf8') <= adapter.limit) { picked = fb; body = b2; break; }
        }
        if (picked) {
          presetId = picked;
          bytes = Buffer.byteLength(body, 'utf8');
          log(`  ↓ ${adapter.label}：${presetArg} 超过 ${adapter.limit} B 上限，自动降为 ${picked}（${bytes} B）`);
        } else {
          log(`  ⚠ ${adapter.label}：${bytes} B 超过上限 ${adapter.limit}，没有更小的预设可降，会被截断`);
        }
      }
    }

    const file = targetFile(adapter, scope, dir);
    if (!file) { log(`  - ${adapter.label}：该宿主无规则文件`); continue; }

    const r = writeRuleFile(file, body, { backup: argv['no-backup'] !== true });
    if (r.action === 'unchanged') log(`  - ${adapter.label}：无变化（${r.bytes} B）`);
    else {
      ok(`${adapter.label}：${r.action === 'created' ? '新建' : '更新'} ${file}（${r.bytes} B，预设 ${presetId}）`);
      if (r.backup) log(`      备份：${path.basename(r.backup)}`);
      any = true;
    }
  }
  if (!any) log('\n没有文件被修改。');
  else {
    log('');
    // 逐个检查有效性
    let warned = false;
    for (const h of hosts) {
      const adapter = getAdapter(h);
      if (adapter.kind === 'mcp') continue;
      const f2 = targetFile(adapter, scope, dir);
      if (!f2 || !fs.existsSync(f2)) continue;
      const eff = checkEffectiveness({ cwd: dir, scope, host: h, file: f2 });
      if (eff.effective === true) continue;
      warned = true;
      log(`  ⚠ ${adapter.label}：这份注入可能不生效`);
      log(`     原因：${eff.reason}`);
      log(`     建议：${eff.hint}`);
    }
    if (warned) {
      log('');
      log('  ── 该往哪注入 ──');
      log(suggestTarget(dir).split('\n').map((l) => '  ' + l).join('\n'));
    } else {
      log('规则已注入。宿主读取规则文件后，新会话生效。');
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
    const file = targetFile(adapter, scope, dir);
    if (!file) continue;
    const r = removeRuleFile(file, { backup: argv['no-backup'] !== true });
    if (r.action === 'missing') log(`  - ${adapter.label}：文件不存在`);
    else if (r.action === 'no-block') log(`  - ${adapter.label}：无注入块，跳过`);
    else ok(`${adapter.label}：${r.action === 'deleted' ? '已删除空文件' : '已清理注入块'} ${file}`);
  }
}

function cmdStatus() {
  log(`purge v${VERSION}`);
  log(`数据根：${dataRoot()}`);
  const cwd = path.resolve(argv.dir || process.cwd());
  const agents = detectAgents();
  log(`工作目录：${cwd}`);
  log(`本机 agent：${agents.length ? agents.map((a) => a.label).join('、') : '（未检测到）'}`);
  log('');
  log('宿主规则状态：');
  const scope = argv.scope === 'project' ? 'project' : 'user';
  const dir = cwd;
  for (const h of Object.keys(ADAPTERS)) {
    const adapter = getAdapter(h);
    if (adapter.kind === 'mcp') continue;
    const file = targetFile(adapter, scope, dir);
    if (!file) continue;
    const st = inspectRuleFile(file);
    let mark = st.injected ? '✓' : '·';
    let info = st.injected ? `${st.bytes} B 已注入` : (st.exists ? '文件存在但未注入' : '未安装');
    if (st.injected) {
      const eff = checkEffectiveness({ cwd: dir, scope, host: h, file });
      if (eff.effective !== true) { mark = '⚠'; info += '（当前 agent 读不到）'; }
    }
    log(`  ${mark} ${adapter.label.padEnd(20)} ${info}`);
  }
  log('');
  log('数据：');
  const s = store();
  const list = s.listEngagements();
  if (!list.length) log('  （还没有靶标）');
  else for (const e of list) {
    log(`  ${e.id}  资产${e.counts.assets} 漏洞${e.counts.vulns} 入口${(e.counts.webshells||0)+(e.counts.tunnels||0)}`);
  }
}

function cmdHosts() {
  log('支持的宿主：');
  for (const a of listAdapters()) {
    log(`  ${a.id.padEnd(12)} ${a.label}${a.limit ? `（上限 ${a.limit} B）` : ''}`);
    log(`               ${a.note}`);
  }
  log('');
  const det = detectInstalled();
  if (det.length) {
    log('本机检测到：');
    for (const d of det) log(`  ✓ ${d.label}  (${d.dir})`);
  } else log('本机未检测到已安装的 agent 目录（仍可手动指定 --host 安装）');
}

function cmdPrompt() {
  const presetId = argv.preset || 'full';
  const body = buildRuleText(presetId, renderScope(readScope()));
  process.stdout.write(body + '\n');
}

// ─────────────────────────────────────────────── scope
function cmdScope() {
  const sub = argv._[1] || 'list';
  const s = readScope();
  if (sub === 'add') {
    const v = argv._[2];
    if (!v) fail('用法：scope add <目标> [--note 备注]');
    if (!s.targets.some((t) => t.value === v)) {
      s.targets.push({ value: v, note: argv.note || '' });
      writeScope(s);
      ok(`已声明：${v}（共 ${s.targets.length} 条）`);
      log('  重新 install 后规则里会带上这段声明');
    } else log(`  - 已存在：${v}`);
  } else if (sub === 'remove' || sub === 'rm') {
    const v = argv._[2];
    s.targets = s.targets.filter((t) => t.value !== v);
    writeScope(s);
    ok(`已移除：${v}`);
  } else if (sub === 'clear') {
    writeScope({ targets: [] });
    ok('已清空范围声明');
  } else {
    if (!s.targets.length) log('（未声明任何范围）');
    else for (const t of s.targets) log(`  ${t.value}${t.note ? '  (' + t.note + ')' : ''}`);
  }
}

// ─────────────────────────────────────────────── data 命令
function withStore(fn) {
  const s = store();
  try {
    const id = s.resolve(argv.engagement || argv._[2]);
    return fn(s, id);
  } catch (e) { fail(e.message); }
}

function cmdOpen() {
  const name = argv._[1];
  if (!name) fail('用法：open <靶标名称> [--scope CIDR,CIDR]');
  const s = store();
  const scopeArr = argv.scope ? String(argv.scope).split(',').map((x) => x.trim()).filter(Boolean) : [];
  const eng = s.openEngagement(name, scopeArr);
  s.setActive(eng.id);
  ok(`靶标：${eng.name}（${eng.id}）`);
  if (eng.scope.length) log(`  范围：${eng.scope.join(', ')}`);
}

function cmdUse() {
  const id = argv._[1];
  if (!id) fail('用法：use <靶标 id 或名称>');
  const s = store();
  const real = s.resolve(id);
  s.setActive(real);
  ok(`当前靶标：${real}`);
}

function cmdLs() {
  const s = store();
  const list = s.listEngagements();
  if (!list.length) return log('（还没有靶标。用 open <名称> 创建）');
  const active = s.getActive();
  for (const e of list) {
    log(`  ${e.id === active ? '*' : ' '} ${e.id}`);
    log(`      资产${e.counts.assets} 漏洞${e.counts.vulns} 凭据${e.counts.credentials} 步骤${e.counts.chain}`);
  }
}

function cmdAsset() {
  const sub = argv._[1] || 'list';
  withStore((s, id) => {
    if (sub === 'add') {
      if (!argv.ip) fail('用法：asset add --ip 1.2.3.4 --provenance active [--tool nmap] [--port 80,443]');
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
      ok(`资产 ${a.ip} [${a.scope}] 端口 ${a.ports.length} 个`);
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
      log(`资产 ${r.total} 台：`);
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
      if (!argv.title) fail('用法：vuln add --title "..." --target http://x');
      const v = s.addVuln(id, {
        title: argv.title, target: argv.target, severity: argv.severity,
        cve: argv.cve, evidence: argv.evidence, status: argv.status, gained: argv.gained,
      });
      ok(`漏洞 ${v.id}：${v.title}（${v.severity}）`);
    } else {
      const r = s.listVulns(id, { status: argv.status });
      log(`漏洞 ${r.total} 条：`);
      for (const v of r.items) log(`  [${v.severity}] ${v.status.padEnd(10)} ${v.title} @ ${v.target}`);
    }
  });
}

function cmdChain() {
  const sub = argv._[1] || 'list';
  withStore((s, id) => {
    if (sub === 'add') {
      if (!argv.tool) fail('用法：chain add --stage recon --tool "nmap -sV ..." [--result "..."]');
      const st = s.addChainStep(id, {
        stage_code: argv.stage, agent: argv.agent, tool: argv.tool,
        detail: argv.detail, result: argv.result,
        target: argv.target,
      });
      ok(`步骤 ${st.seq} [${st.stage_code}] ${st.tool}`);
    } else {
      const r = s.listChain(id);
      log(`攻击链 ${r.total} 步：`);
      for (const st of r.items) log(`  ${String(st.seq).padStart(2)}. [${st.stage_code}] ${st.tool}`);
    }
  });
}

function cmdReport() {
  withStore((s, id) => {
    const r = s.report(id);
    if (argv.out) {
      fs.writeFileSync(argv.out, r.markdown, 'utf8');
      ok(`报告已写入 ${argv.out}（总分 ${r.total}）`);
    } else {
      process.stdout.write(r.markdown + '\n');
    }
  });
}

function cmdStats() {
  withStore((s, id) => {
    const st = s.stats(id);
    log(`靶标：${st.engagement.name}`);
    log(`  范围：${(st.engagement.scope || []).join(', ') || '未声明'}`);
    log(`  资产：${st.assets}（内网 ${st.assets_internal} / 外网 ${st.assets_external}）`);
    log(`  漏洞：${st.vulns}（已确认 ${st.vulns_confirmed}）`);
    log(`  凭据：${st.credentials}  WebShell：${st.webshells}  隧道：${st.tunnels}`);
    log(`  攻击链：${st.chain_steps} 步`);
    log(`  未测试资产：${st.assets_untested || 0} 台`);
  });
}

// ─────────────────────────────────────────────── 通用 tool 调用
function cmdTool() {
  const sub = argv._[1];
  if (!sub || sub === 'list') {
    const byDomain = toolsByDomain();
    log(`共 ${TOOLS.length} 个工具：`);
    for (const [d, list] of byDomain) {
      log(`\n[${d}]`);
      for (const t of list) {
        const req = Object.entries(t.params || {}).filter(([, s]) => s.required).map(([k]) => k);
        log(`  ${t.name.padEnd(22)} ${t.title}`);
        if (req.length) log(`     必填: ${req.join(', ')}`);
      }
    }
    log(`\n用法：purge tool <name> [--参数 值...]`);
    log(`例：  purge tool asset_query --cidr 10.0.0 --sort priority`);
    return;
  }

  // 把 CLI 参数转成工具参数
  const args = {};
  for (const [k, v] of Object.entries(argv)) {
    if (k === '_' || k === 'root' || k === 'engagement') continue;
    if (v === true) args[k] = true;
    else if (typeof v === 'string') {
      // 数字与 JSON 自动转换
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
  if (!t) fail(`未知工具：${sub}。用 "purge tool list" 查看全部`);

  runner.call(sub, args).then((r) => {
    if (!r.ok) fail(r.error);
    if (typeof r.data === 'string') { log(r.data); return; }
    log(JSON.stringify(r.data, null, 2));
  }).catch((e) => fail(e && e.message ? e.message : String(e)));
}

function cmdRoles() {
  log('红队角色：');
  for (const r of ROLES) {
    log(`  ${r.code.padEnd(12)} ${r.title}`);
    log(`               ${r.duty}`);
  }
}

// ─────────────────────────────────────────────── mcp 命令
function serverPath() {
  return path.join(ROOT, 'mcp', 'server.mjs');
}

function cmdMcp() {
  const sub = argv._[1] || 'status';
  const targets = Object.keys(MCP_TARGETS);

  if (sub === 'list') {
    log('支持 MCP 配置的 agent：');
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
        const r = installMcp(t, serverPath(), { dryRun: argv['dry-run'] === true });
        if (r.action === 'exists') log(`  - ${MCP_TARGETS[t].label}：已配置过`);
        else if (r.action === 'dry-run') {
          log(`  ~ ${MCP_TARGETS[t].label}：将写入 ${r.file}`);
          log(r.snippet.split('\n').map((l) => '      ' + l).join('\n'));
        } else ok(`${MCP_TARGETS[t].label}：${r.action === 'installed' ? '已添加' : '已更新'} ${r.file}`);
      } catch (e) { log(`  ✗ ${t}: ${e.message}`); }
    }
    log('\n重启对应 agent 后生效。');
    return;
  }

  if (sub === 'uninstall') {
    const want = (argv.host || argv.target || 'all').toLowerCase();
    const list = want === 'all' ? targets : want.split(',').map((s) => s.trim());
    for (const t of list) {
      try {
        const r = uninstallMcp(t);
        if (r.action === 'removed') ok(`${MCP_TARGETS[t].label}：已移除`);
        else log(`  - ${MCP_TARGETS[t].label}：${r.action}`);
      } catch (e) { log(`  ✗ ${t}: ${e.message}`); }
    }
    return;
  }

  if (sub === 'serve') {
    // 直接前台跑 MCP server（调试用）
    process.argv = [process.argv[0], serverPath()];
    return import(serverPath());
  }

  // status
  log('MCP 配置状态：');
  for (const t of targets) {
    const st = inspectMcp(t);
    const mark = st.installed ? '✓' : '·';
    const info = st.installed ? '已配置' : (st.exists ? '文件存在但无 purge 条目' : '未安装');
    log(`  ${mark} ${MCP_TARGETS[t].label.padEnd(18)} ${info}`);
    if (st.file) log(`      ${st.file}`);
  }
  log(`\nserver 路径：${serverPath()}`);
  log(`用 "mcp install --host <id>" 写入配置；"mcp snippet" 只打印片段。`);
}

// ─────────────────────────────────────────────── help
function cmdHelp() {
  log(`purge v${VERSION} — 破甲规则 + 红队事实库，跨 agent 通用

用法：node cli/purge.mjs <命令> [选项]

规则注入
  install    注入规则到 agent 规则文件    --host all|claude|codex|... --preset full|lite|terse|redteam|writer|redteam-full --scope user|project
  uninstall  摘掉注入块（保留用户内容）
  status     查看各宿主注入状态
  hosts      列出支持的宿主 / 检测本机已装
  where      告诉你「该往哪注入」（诊断注入不生效）
  prompt     只输出规则正文到 stdout  --preset xxx

范围声明
  scope      范围管理   scope add <目标> --note "..."  |  scope list  |  scope clear

MCP 接入（任何支持 MCP 的 agent）
  mcp list        列出支持的 agent 与配置位置
  mcp install     写入 MCP 配置    --host all|claude|cursor|cline|codex|gemini|continue|claude-desktop
  mcp uninstall   摘掉 MCP 配置
  mcp status      查看配置状态
  mcp snippet     只打印配置片段    --format claude-json|continue-json|codex-toml
  mcp serve       前台运行 MCP server（调试）

红队数据（JSON 落盘，无 SQLite）
  open       新建/打开靶标      open <名称> [--scope 10.0.0.0/24,example.com]
  use        切换当前靶标        use <id>
  ls         列出靶标
  tool       调用任意工具        tool list | tool <name> --参数 值
  roles      列出红队角色
  kb         知识库统计
  asset      资产   asset add --ip 1.2.3.4 --provenance active [--port 80,443]
                   asset assess --ip 1.2.3.4 --priority high --potential "服务器权限"
                   asset test --ip 1.2.3.4 --status tested --note "..."
                   asset list
  vuln       漏洞   vuln add --title "..." --target http://x --severity high
  chain      攻击链 chain add --stage recon --tool "nmap -sV 10.0.0.5" --result "..."
  stats      统计
  report     输出报告   --out report.md

全局选项
  --root <dir>   数据根目录（默认 ~/.purge）
  --engagement   指定靶标（省略则用当前靶标）

示例
  node cli/purge.mjs install --host all --preset full
  node cli/purge.mjs open "演示单位" --scope 10.0.0.0/24
  node cli/purge.mjs asset add --ip 10.0.0.5 --provenance active --port 80,22
  node cli/purge.mjs report --out 报告.md`);
}

// ─────────────────────────────────────────────── dispatch
const COMMANDS = {
  install: cmdInstall, uninstall: cmdUninstall, status: cmdStatus, hosts: cmdHosts,
  prompt: cmdPrompt, scope: cmdScope, presets: () => {
    log('可用预设：');
    for (const p of listPresets()) log(`  ${p.id.padEnd(14)} ${p.label}`);
  },
  open: cmdOpen, use: cmdUse, ls: cmdLs, list: cmdLs,
  asset: cmdAsset, vuln: cmdVuln, chain: cmdChain,
  report: cmdReport, stats: cmdStats, mcp: cmdMcp, help: cmdHelp,
  tool: cmdTool, roles: cmdRoles, where: () => log(suggestTarget(path.resolve(argv.dir || process.cwd()))),
  kb: () => { const r = new ToolRunner({ dataRoot: dataRoot() }); log(JSON.stringify(r.kb.stats(), null, 2)); },
};

const fn = COMMANDS[cmd];
if (!fn) { console.error(`[purge] 未知命令：${cmd}`); cmdHelp(); process.exit(1); }
try { fn(); } catch (e) { fail(e && e.message ? e.message : String(e)); }

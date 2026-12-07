#!/usr/bin/env node
/**
 * 自检 —— 零依赖，全在临时目录跑，不碰用户环境。
 * node test/selftest.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { ADAPTERS, getAdapter, listAdapters } from '../adapters/hosts.mjs';
import {
  PRESETS, buildRuleText, renderScope, writeRuleFile, removeRuleFile, inspectRuleFile,
  hasBlock, stripBlock, MARKERS,
} from '../adapters/inject.mjs';
import { FactStore, STAGES, scopeOfIp } from '../data/facts.mjs';
import { KnowledgeBase } from '../data/knowledge.mjs';
import { EvidenceLedger, evidenceId } from '../data/evidence.mjs';
import { ToolRunner, TOOLS, ROLES, toolsByDomain, rolePrompt } from '../data/runner.mjs';
import { snippetFor, MCP_TARGETS } from '../adapters/mcp-config.mjs';

let pass = 0, fail = 0;
const bad = [];
async function t(name, fn) {
  try { await fn(); pass++; console.log(`  ✓ ${name}`); }
  catch (e) { fail++; bad.push(name + ': ' + e.message); console.log(`  ✗ ${name}\n      ${e.message}`); }
}
function eq(a, b, msg) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg || ''} 期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}`);
}
function assert(c, m) { if (!c) throw new Error(m || '断言失败'); }

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'purge-selftest-'));

console.log('=== 1. 规则文本 ===');
await t('全部预设可组装', () => {
  for (const id of Object.keys(PRESETS)) {
    const b = buildRuleText(id);
    assert(b.length > 500, `${id} 太短`);
  }
});
await t('预设体积递增合理', () => {
  const a = Buffer.byteLength(buildRuleText('terse'), 'utf8');
  const b = Buffer.byteLength(buildRuleText('full'), 'utf8');
  assert(b > a * 2, `full(${b}) 应显著大于 terse(${a})`);
});
await t('范围声明段渲染', () => {
  const s = renderScope({ targets: [{ value: '10.0.0.0/24', note: '靶场' }] });
  assert(s.includes('10.0.0.0/24') && s.includes('靶场'));
});
await t('空范围返回空串', () => eq(renderScope({ targets: [] }), ''));

console.log('\n=== 2. 标记块 ===');
await t('wrap/strip 往返一致', () => {
  const body = '# 测试\n内容';
  const wrapped = `${MARKERS.begin}\n${body}\n${MARKERS.end}\n`;
  const user = '# 用户原有内容\n';
  const combined = user + '\n' + wrapped;
  assert(hasBlock(combined));
  eq(stripBlock(combined), user.trim());
});

console.log('\n=== 3. 规则注入 ===');
const injFile = path.join(TMP, 'AGENTS.md');
await t('首次创建', () => { eq(writeRuleFile(injFile, buildRuleText('lite')).action, 'created'); });
await t('重复注入无变化', () => {
  const before = fs.readFileSync(injFile, 'utf8');
  eq(writeRuleFile(injFile, buildRuleText('lite')).action, 'unchanged');
  eq(fs.readFileSync(injFile, 'utf8'), before);
});
await t('保留用户内容', () => {
  fs.appendFileSync(injFile, '\n## 我的规则\n- 自定义\n', 'utf8');
  const r = writeRuleFile(injFile, buildRuleText('terse'));
  eq(r.action, 'updated');
  const txt = fs.readFileSync(injFile, 'utf8');
  assert(txt.includes('我的规则'), '用户内容应保留');
  assert(r.backup && fs.existsSync(r.backup), '应生成备份');
});
await t('卸载可逆', () => {
  eq(removeRuleFile(injFile).action, 'cleaned');
  const txt = fs.readFileSync(injFile, 'utf8');
  assert(!hasBlock(txt), '不应再有块');
  assert(txt.includes('我的规则'), '用户内容必须保留');
});

console.log('\n=== 4. 内网判定 ===');
await t('RFC1918 / 公网 / CGNAT', () => {
  eq(scopeOfIp('10.1.2.3'), 'internal');
  eq(scopeOfIp('192.168.1.1'), 'internal');
  eq(scopeOfIp('172.16.0.1'), 'internal');
  eq(scopeOfIp('172.31.255.255'), 'internal');
  eq(scopeOfIp('8.8.8.8'), 'external');
  eq(scopeOfIp('172.15.0.1'), 'external');
  eq(scopeOfIp('172.32.0.1'), 'external');
  eq(scopeOfIp('100.64.0.1'), 'internal');
  eq(scopeOfIp('169.254.1.1'), 'internal');
});

console.log('\n=== 5. 事实库 ===');
const store = new FactStore(path.join(TMP, 'data'));
let engId;
await t('建靶标', () => {
  engId = store.openEngagement('自检单位', ['10.0.0.0/24']).id;
  store.setActive(engId);
});
await t('写资产 + 幂等 upsert', () => {
  store.addAsset(engId, { ip: '10.0.0.5', provenance: 'active', ports: [{ port: 80 }, { port: 22 }] });
  store.addAsset(engId, { ip: '10.0.0.5', provenance: 'active', ports: [{ port: 443 }] });
  const r = store.listAssets(engId);
  eq(r.total, 1); eq(r.items[0].ports.length, 3);
});
await t('缺 provenance 被拒', () => {
  let c = false; try { store.addAsset(engId, { ip: '10.0.0.9' }); } catch { c = true; }
  assert(c);
});
await t('攻击链 + 非法 stage 被拒', () => {
  eq(store.addChainStep(engId, { stage_code: 'recon', tool: 'nmap' }).seq, 1);
  let c = false; try { store.addChainStep(engId, { stage_code: 'bogus', tool: 'x' }); } catch { c = true; }
  assert(c);
});
await t('隧道 self-only 被拒', () => {
  let c = false; try { store.addTunnel(engId, { entry_kind: 'self-only' }); } catch { c = true; }
  assert(c);
});
await t('WebShell 必须 behinder/godzilla', () => {
  let c = false; try { store.addWebshell(engId, { url: 'http://x/s.jsp', shell_type: 'oneshell', pass_key: 'k' }); } catch { c = true; }
  assert(c);
});
await t('报告 + 统计 + 持久化', () => {
  assert(store.report(engId).markdown.includes('渗透测试报告'));
  eq(new FactStore(path.join(TMP, 'data')).listAssets(engId).total, 1);
});

console.log('\n=== 6. 知识库 ===');
const kb = new KnowledgeBase(path.join(TMP, 'data'));
await t('保存 + 检索 + 复用记账', () => {
  const p = kb.save({ title: 'OA RCE', cve: 'CVE-2024-9999', content: 'GET /x', verified: true, source: 'web' });
  assert(p.code);
  eq(kb.search({ q: 'CVE-2024-9999' }).total, 1);
  eq(kb.search({ q: 'OA' }).total, 1);
  eq(kb.markUsed(p.code, '10.0.0.5').used_count, 1);
  eq(kb.stats().total, 1);
});
await t('分类自动推断', () => {
  const p = kb.save({ title: 'Weblogic 反序列化', content: 'x' });
  eq(p.category, '中间件');
});

console.log('\n=== 7. 证据账本 ===');
const ledger = new EvidenceLedger(path.join(TMP, 'data'));
await t('内容寻址（键序无关）', () => {
  eq(evidenceId({ a: 1, b: 2 }), evidenceId({ b: 2, a: 1 }));
  assert(evidenceId({ a: 1 }) !== evidenceId({ a: 2 }));
});
await t('记录 + 去重', () => {
  const r1 = ledger.record({ operation: 'nmap', result: { n: 1 }, confidence: 'observed' });
  const r2 = ledger.record({ operation: 'nmap', result: { n: 1 }, confidence: 'observed' });
  eq(r2.duplicate, true);
  assert(r1.ev_id);
});
await t('claimed 需核实 + 升级', () => {
  const c = ledger.record({ operation: 'said', result: { x: 1 }, confidence: 'claimed' });
  eq(c.needs_verification, true);
  let caught = false;
  try { ledger.upgrade({ claimed_ev_id: c.ev_id }); } catch { caught = true; }
  assert(caught, '升级必须带 verified_result');
  eq(ledger.upgrade({ claimed_ev_id: c.ev_id, verified_result: '实测 uid=0' }).confidence, 'observed');
});
await t('未解问题', () => {
  const u = ledger.recordUnknown({ question: '22 端口没凭据' });
  eq(ledger.listUnknown({ openOnly: true }).total, 1);
  eq(ledger.resolveUnknown({ unk_id: u.unk_id, status: 'resolved' }).status, 'resolved');
});

console.log('\n=== 8. 工具注册表 ===');
await t('工具数正确', () => assert(TOOLS.length >= 55, '工具数 ' + TOOLS.length));
await t('工具名唯一', () => {
  eq(new Set(TOOLS.map((x) => x.name)).size, TOOLS.length);
});
await t('每个工具都有 domain/title/description/run', () => {
  for (const x of TOOLS) {
    assert(x.domain, `${x.name} 缺 domain`);
    assert(x.title, `${x.name} 缺 title`);
    assert(x.description && x.description.length > 8, `${x.name} description 太短`);
    assert(typeof x.run === 'function', `${x.name} 缺 run`);
  }
});
await t('10 个域（无计分域）', () => assert(toolsByDomain().size === 10, '域数 ' + toolsByDomain().size));
await t('6 个角色，稿子可加载', () => {
  eq(ROLES.length, 6);
  for (const r of ROLES) assert(rolePrompt(r.code).length > 200, `${r.code} 稿太短`);
});

console.log('\n=== 9. 工具执行 ===');
const runner = new ToolRunner({ dataRoot: path.join(TMP, 'tools') });
await t('open → add → chain → report 全链路', async () => {
  const r1 = await runner.call('engagement_open', { name: '执行测试', scope: ['10.2.0.0/24'] });
  assert(r1.ok, r1.error);
  const r2 = await runner.call('asset_add', { ip: '10.2.0.5', provenance: 'active', ports: [{ port: 80 }] });
  assert(r2.ok, r2.error);
  const r3 = await runner.call('chain_add', { stage: 'internet', tool: 'nmap -sV 10.2.0.5', result: '80 open' });
  assert(r3.ok, r3.error);
  const r4 = await runner.call('report', {});
  assert(r4.ok && r4.data.markdown.includes('10.2.0.5'));
});
await t('未知工具报错', async () => {
  const r = await runner.call('no_such_tool', {});
  eq(r.ok, false);
});
await t('必填参数校验', async () => {
  const r = await runner.call('asset_add', { ip: '1.2.3.4' });
  eq(r.ok, false);
  assert(r.error.includes('provenance'));
});
await t('enum 校验', async () => {
  const r = await runner.call('asset_add', { ip: '1.2.3.4', provenance: 'bogus' });
  eq(r.ok, false);
});

console.log('\n=== 10. 适配器 ===');
await t('≥10 个宿主适配器', () => assert(listAdapters().length >= 10));
await t('未知宿主报错', () => {
  let c = false; try { getAdapter('nope'); } catch { c = true; }
  assert(c);
});
await t('每个适配器都有 userFile/label', () => {
  for (const [id, a] of Object.entries(ADAPTERS)) {
    assert(typeof a.userFile === 'function', `${id} 缺 userFile`);
    assert(a.label, `${id} 缺 label`);
  }
});

console.log('\n=== 11. MCP 配置 ===');
await t('三种格式片段合法', () => {
  const j = JSON.parse(snippetFor('claude-json', '/x/s.mjs'));
  assert(j.mcpServers.purge.args[0] === '/x/s.mjs');
  assert(snippetFor('codex-toml', '/x/s.mjs').includes('[mcp_servers.purge]'));
  assert(Array.isArray(JSON.parse(snippetFor('continue-json', '/x/s.mjs')).mcpServers));
});
await t('≥6 个 MCP 目标', () => assert(Object.keys(MCP_TARGETS).length >= 6));

try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ }

console.log(`\n${'='.repeat(52)}`);
console.log(`通过 ${pass} / ${pass + fail}`);
if (fail) {
  console.log('\n失败项：');
  for (const b of bad) console.log('  - ' + b);
  process.exit(1);
}
console.log('全部通过 ✓');

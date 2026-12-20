#!/usr/bin/env node
/**
 * Regression suite for v2.0 multi-agent orchestration:
 *   protocol, task lifecycle, inbox handoff, review/rework, persistence,
 *   MCP server and six host adapters (DSH / OpenCode / ZCode / Codex / Claude / Hermes).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  TeamRuntime, parseResultSignals, validateResultOutput, withExecutionContract,
  redactSecrets, installOrchestration, uninstallOrchestration, orchestrationStatus,
  HOST_ADAPTERS, ORCH_START, ORCH_END,
} from '../orchestration/index.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'cli', 'purge.mjs');
const MCP = path.join(ROOT, 'orchestration', 'mcp-server.mjs');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'purge-orchestration-selftest-'));

let pass = 0, fail = 0;
const bad = [];
async function t(name, fn) {
  try { await fn(); pass++; console.log(`  ✓ ${name}`); }
  catch (e) { fail++; bad.push(name + ': ' + e.message); console.log(`  ✗ ${name}\n      ${e.message}`); }
}
function assert(c, m) { if (!c) throw new Error(m || 'assertion failed'); }
function eq(a, b, m) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m || ''} expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); }
function throwsCode(fn, code) {
  let err;
  try { fn(); } catch (e) { err = e; }
  if (!err) throw new Error(`expected error ${code}, but call succeeded`);
  if (code && err.code !== code) throw new Error(`expected code ${code}, got ${err.code}: ${err.message}`);
  return err;
}
function run(args, env = {}, input) {
  const r = spawnSync(process.execPath, args, { encoding: 'utf8', env: { ...process.env, ...env }, input, timeout: 30000 });
  if (r.error) throw r.error;
  return r;
}

console.log('=== 1. Orchestration protocol ===');
await t('Child prompts receive the execution/result contract once', () => {
  const a = withExecutionContract('Do recon');
  const b = withExecutionContract(a);
  eq(a, b, 'contract must be idempotent');
  assert(a.includes('## Orchestration execution contract'));
  assert(a.includes('artifact:<absolute-or-workspace-path> sha256:<64-hex>'));
});
await t('Result signal extraction reads artifact, evidence, negative and platform lines', () => {
  const hash = 'a'.repeat(64);
  const s = `Verified the finding.\nartifact:/tmp/report.md sha256:${hash}\nevidence:nmap raw output\nnegative:stale cache path ruled out\nplatform:{"correct":true,"score":100}`;
  const sig = parseResultSignals(s);
  eq(sig.artifacts.length, 1); eq(sig.artifacts[0].sha256, hash);
  eq(sig.evidenceRefs, ['nmap raw output']);
  eq(sig.negatives, ['stale cache path ruled out']);
  eq(sig.platform[0].correct, true);
});
await t('Output guard rejects empty text, short text and raw tool-call output', () => {
  eq(validateResultOutput('').ok, false);
  eq(validateResultOutput('short').ok, false);
  eq(validateResultOutput('{"name":"shell","arguments":{"cmd":"id"}}').code, 'INVALID_TOOL_OUTPUT');
  eq(validateResultOutput('<dsml><tool_calls></dsml>').code, 'INVALID_TOOL_OUTPUT');
  eq(validateResultOutput('A complete technical report with reproducible evidence.').ok, true);
});
await t('Secret-bearing strings are redacted from task errors and messages', () => {
  const s = redactSecrets('Authorization: Bearer abcdef1234567890 token=supersecret sk-abcdefghijklmnopqrstuvwx');
  assert(!s.includes('abcdef1234567890') && !s.includes('supersecret') && !s.includes('sk-abcdefghijklmnopqrstuvwx'));
});

console.log('\n=== 2. Task board lifecycle ===');
const boardRoot = path.join(TMP, 'board');
const rt = new TeamRuntime({ root: boardRoot });
let teamId, rootId, taskRecon, taskVerify;
await t('Open team creates a running root coordinator', () => {
  const r = rt.openTeam({ objective: 'Assess lab target', preset: 'pentest', adapter: 'dsh', maxConcurrent: 2, maxDepth: 2, name: 'Lab team' });
  teamId = r.team.id; rootId = r.root.id;
  eq(r.root.status, 'running'); eq(r.root.depth, 0); eq(r.team.preset, 'pentest');
  eq(rt.status(teamId).capacity.available, 2);
});
await t('Dispatch validates keys, dependencies, cycles and maxDepth', () => {
  throwsCode(() => rt.dispatch(rootId, { assignments: [{ key: 'dup', prompt: 'x', acceptance: ['a'] }, { key: 'dup', prompt: 'y', acceptance: ['b'] }] }), 'DUPLICATE_KEY');
  throwsCode(() => rt.dispatch(rootId, { assignments: [{ key: 'a', prompt: 'x', acceptance: ['ok'], dependsOn: ['missing'] }] }), 'UNKNOWN_DEPENDENCY');
  throwsCode(() => rt.dispatch(rootId, {
    assignments: [
      { key: 'a', prompt: 'x', acceptance: ['ok'], dependsOn: ['b'] },
      { key: 'b', prompt: 'y', acceptance: ['ok'], dependsOn: ['a'] },
    ],
  }), 'DEPENDENCY_CYCLE');
  const child = rt.dispatch(rootId, { assignments: [{ key: 'c', prompt: 'deep', acceptance: ['ok'] }] }).tasks[0];
  const grand = rt.dispatch(child.id, { assignments: [{ key: 'd', prompt: 'deeper', acceptance: ['ok'] }] }).tasks[0];
  throwsCode(() => rt.dispatch(grand.id, { assignments: [{ key: 'e', prompt: 'too deep', acceptance: ['ok'] }] }), 'MAX_DEPTH');
  rt.cancel(grand.id, { cancelledBy: rootId, reason: 'depth test cleanup' });
  rt.cancel(child.id, { cancelledBy: rootId, reason: 'depth test cleanup' });
});
await t('Dispatch creates queued contracts and deduplicates requestId', () => {
  const input = {
    requestId: 'batch-1',
    assignments: [
      { key: 'recon', title: 'Recon', prompt: 'Map the lab host', acceptance: ['asset inventory with provenance', 'endpoints recorded'] },
      { key: 'verify', title: 'Verify', prompt: 'Verify the candidate finding', acceptance: ['reproducible request/response'], dependsOn: ['recon'] },
    ],
  };
  const r = rt.dispatch(rootId, input);
  eq(r.tasks.length, 2); eq(r.reused, false);
  taskRecon = r.tasks.find((x) => x.key === 'recon'); taskVerify = r.tasks.find((x) => x.key === 'verify');
  eq(taskRecon.status, 'queued'); eq(taskVerify.status, 'queued');
  assert(taskRecon.prompt.includes('## Orchestration execution contract'));
  assert(taskVerify.dependsOn[0] === taskRecon.id);
  const again = rt.dispatch(rootId, input);
  eq(again.reused, true); eq(again.groupId, r.groupId);
  throwsCode(() => rt.dispatch(rootId, { requestId: 'batch-1', assignments: [{ key: 'x', prompt: 'different plan', acceptance: ['ok'] }] }), 'REQUEST_ID_CONFLICT');
});
await t('Dependency-ready queue excludes blocked tasks; direct claim rejects pending dependency', () => {
  eq(rt.nextWork().map((x) => x.id), [taskRecon.id]);
  throwsCode(() => rt.claim(taskVerify.id, { taskId: taskVerify.id }), 'DEPENDENCIES_PENDING');
});
let reconResult;
await t('Child claim, complete with evidence, parent inbox and accept -> verified_success', () => {
  const claimed = rt.claim(taskRecon.id, { taskId: taskRecon.id });
  eq(claimed.status, 'running'); eq(claimed.workerId, taskRecon.id); eq(claimed.attempt, 1);
  throwsCode(() => rt.complete(taskRecon.id, { workerId: 'wrong-worker', summary: 'A complete report with evidence.\nevidence:x' }), 'WORKER_MISMATCH');
  throwsCode(() => rt.complete(taskRecon.id, { workerId: taskRecon.id, summary: '' }));
  throwsCode(() => rt.complete(taskRecon.id, { workerId: taskRecon.id, summary: '{"name":"tool","arguments":{}}' }), 'INVALID_OUTPUT');
  reconResult = rt.complete(taskRecon.id, {
    workerId: taskRecon.id,
    summary: 'Recon complete: one lab host and two endpoints recorded with provenance.\nevidence:assets.md#provenance',
    evidence: ['assets.md#provenance'],
    artifacts: [{ path: 'assets.md', sha256: 'b'.repeat(64) }],
  });
  eq(reconResult.status, 'awaiting_review'); eq(reconResult.result.verified, true);
  const inbox = rt.inbox(rootId);
  const ev = inbox.events.find((e) => e.type === 'task.result' && e.taskId === taskRecon.id);
  assert(ev, 'task.result missing from parent inbox');
  eq(ev.envelope.taskId, taskRecon.id); eq(ev.envelope.evidence.length, 1);
  assert(inbox.cursor > 0);
  const nextPoll = rt.inbox(rootId, { since: inbox.cursor });
  eq(nextPoll.events.length, 0);
  const accepted = rt.review(taskRecon.id, { reviewerId: rootId, disposition: 'accept', note: 'inventory checked' });
  eq(accepted.status, 'verified_success');
  eq(rt.nextWork().map((x) => x.id), [taskVerify.id], 'dependent task becomes claimable after accept');
});
await t('Review without reproducible evidence stays accepted (unverified), not verified_success', () => {
  const t2 = rt.dispatch(rootId, { assignments: [{ key: 'note', prompt: 'Quick note task', acceptance: ['note delivered'] }] }).tasks[0];
  rt.claim(t2.id, { taskId: t2.id });
  const c = rt.complete(t2.id, { workerId: t2.id, summary: 'Completed a quick note task without attached evidence.' });
  eq(c.result.verified, false);
  const r = rt.review(t2.id, { reviewerId: rootId, disposition: 'accept', note: 'seen' });
  eq(r.status, 'accepted');
});
await t('Rework notice reaches child inbox and same task can be reclaimed and verified', () => {
  rt.claim(taskVerify.id, { taskId: taskVerify.id });
  const c1 = rt.complete(taskVerify.id, { workerId: taskVerify.id, summary: 'Initial verification attempt. Finding appears valid.\nevidence:first-request' });
  eq(c1.status, 'awaiting_review');
  const rew = rt.review(taskVerify.id, { reviewerId: rootId, disposition: 'rework', note: 'add independent second request evidence' });
  eq(rew.status, 'needs_rework'); eq(rew.reviewCount, 1);
  const childInbox = rt.inbox(taskVerify.id);
  assert(childInbox.events.some((e) => e.type === 'review.rework' && e.note.includes('second request')));
  throwsCode(() => rt.review(taskVerify.id, { reviewerId: rootId, disposition: 'accept' }), 'TASK_NOT_REVIEWABLE');
  throwsCode(() => rt.review(taskVerify.id, { reviewerId: taskVerify.id, disposition: 'accept' }), 'FORBIDDEN_REVIEWER');
  const re = rt.claim(taskVerify.id, { taskId: taskVerify.id });
  eq(re.status, 'running'); eq(re.attempt, 2);
  rt.complete(taskVerify.id, { workerId: taskVerify.id, summary: 'Finding verified twice with independent requests.\nevidence:evidence-index.md#E1\nnegative:stale-cache path ruled out' });
  const acc = rt.review(taskVerify.id, { reviewerId: rootId, disposition: 'accept', note: 'rework evidence checked' });
  eq(acc.status, 'verified_success');
});
await t('Ancestor/descendant messaging only, delivered to recipient inbox', () => {
  const child = rt.dispatch(rootId, { assignments: [{ key: 'deep', prompt: 'Deep task', acceptance: ['ok'] }] }).tasks[0];
  const grand = rt.dispatch(child.id, { assignments: [{ key: 'leaf', prompt: 'Leaf task', acceptance: ['ok'] }] }).tasks[0];
  const sibling = rt.dispatch(rootId, { assignments: [{ key: 'sib', prompt: 'Sibling task', acceptance: ['ok'] }] }).tasks[0];
  throwsCode(() => rt.send(child.id, sibling.id, 'not related'), 'NOT_RELATED');
  rt.send(rootId, grand.id, 'focus on evidence E2');
  const gi = rt.inbox(grand.id);
  assert(gi.events.some((e) => e.type === 'message' && e.message === 'focus on evidence E2' && e.fromId === rootId));
  rt.send(grand.id, rootId, 'acknowledged');
  const ri = rt.inbox(rootId);
  assert(ri.events.some((e) => e.type === 'message' && e.fromId === grand.id && e.message === 'acknowledged'));
  rt.cancel(grand.id, { cancelledBy: rootId, reason: 'test cleanup' });
  rt.cancel(child.id, { cancelledBy: rootId, reason: 'test cleanup' });
  rt.cancel(sibling.id, { cancelledBy: rootId, reason: 'test cleanup' });
});
await t('Finalize blocks on open tasks; force finalizes and records overrides', () => {
  const team2 = rt.openTeam({ objective: 'Test finalization gate', preset: 'ctf', maxConcurrent: 1 });
  const a = rt.dispatch(team2.team.id, { assignments: [{ key: 'a', prompt: 'Unfinished task', acceptance: ['done'] }] }).tasks[0];
  const err = throwsCode(() => rt.finalize(team2.team.id, { summary: 'Premature final report', evidence: ['report.md'] }), 'UNRESOLVED_TASKS');
  assert(err.unresolved.includes(a.id));
  const forced = rt.finalize(team2.team.id, { summary: 'Forced close with explicit override', force: true });
  eq(forced.team.status, 'finalized'); assert(forced.unresolvedForced.includes(a.id));
});
await t('Negative result with ruled-out branch verifies as verified_negative', () => {
  const t3 = rt.openTeam({ objective: 'Test negative branch', preset: 'ctf', maxConcurrent: 2 });
  const a = rt.dispatch(t3.team.id, { assignments: [{ key: 'neg', prompt: 'Test hypothesis', acceptance: ['ruled out or confirmed'] }] }).tasks[0];
  rt.claim(a.id, { taskId: a.id });
  rt.complete(a.id, { workerId: a.id, summary: 'Hypothesis rejected by two reproducible tests.\nnegative:JWT alg none rejected by verifier\nartifact:notes.md sha256:' + 'c'.repeat(64) });
  const r = rt.review(a.id, { reviewerId: t3.team.id, disposition: 'accept' });
  eq(r.status, 'verified_negative');
  eq(rt.finalize(t3.team.id, { summary: 'Negative branch documented', evidence: ['notes.md'] }).team.status, 'finalized');
});
await t('Concurrency limit is enforced on child claims while root coordinator does not consume slot', () => {
  const t4 = rt.openTeam({ objective: 'Capacity test', preset: 'general', maxConcurrent: 1 });
  const d = rt.dispatch(t4.team.id, { assignments: [{ key: 'a', prompt: 'Task A', acceptance: ['ok'] }, { key: 'b', prompt: 'Task B', acceptance: ['ok'] }] });
  rt.claim(d.tasks[0].id, { taskId: d.tasks[0].id });
  throwsCode(() => rt.claim('w2', { taskId: d.tasks[1].id }), 'TEAM_CAPACITY');
});
await t('Failed task is reported to parent inbox and blocks non-forced finalize', () => {
  const t5 = rt.openTeam({ objective: 'Failure inbox test', preset: 'general', maxConcurrent: 1 });
  const a = rt.dispatch(t5.team.id, { assignments: [{ key: 'a', prompt: 'Fail now', acceptance: ['ok'] }] }).tasks[0];
  rt.claim(a.id, { taskId: a.id });
  rt.fail(a.id, { workerId: a.id, error: 'missing tool with token=secretvalue', recoverable: true });
  const inbox = rt.inbox(t5.team.id);
  const f = inbox.events.find((e) => e.type === 'task.failed' && e.taskId === a.id);
  assert(f && f.recoverable === true); assert(!f.error.includes('secretvalue'));
  throwsCode(() => rt.finalize(t5.team.id, { summary: 'Not ready' }), 'UNRESOLVED_TASKS');
});
await t('Persistent board reloads identical state and finalizes main team', () => {
  const rt2 = new TeamRuntime({ root: boardRoot });
  eq(rt2.status(rootId).team.id, teamId);
  const fin = rt2.finalize(teamId, { summary: 'Lab assessment complete with verified and unverified items tracked', evidence: ['report.md'] });
  eq(fin.team.status, 'finalized'); eq(fin.root.status, 'verified_success');
  throwsCode(() => rt2.finalize(teamId, { summary: 'again', evidence: ['x'] }), 'ALREADY_FINALIZED');
});

console.log('\n=== 3. MCP orchestration server ===');
await t('MCP server self-test and tool list pass', () => {
  const r = run([MCP, '--selftest']);
  eq(r.status, 0, r.stderr);
  assert(r.stdout.includes('tools=14') && r.stdout.includes('all orchestration tool schemas valid'));
  const l = run([MCP, '--list']);
  eq(l.status, 0, l.stderr);
  assert(l.stdout.includes('14 orchestration tools total'));
});
await t('MCP stdio round-trip runs the full team lifecycle', () => {
  const mcpRoot = path.join(TMP, 'mcp-board');
  const calls = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'orch-selftest', version: '1' } } },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'team_open', arguments: { objective: 'MCP lab research', preset: 'ctf', adapter: 'claude', maxConcurrent: 2 } } },
  ];
  let r = run([MCP], { PURGE_ORCH_ROOT: mcpRoot }, calls.map((x) => JSON.stringify(x)).join('\n') + '\n');
  eq(r.status, 0, r.stderr);
  let res = r.stdout.trim().split(/\r?\n/).map((x) => JSON.parse(x));
  let byId = new Map(res.map((x) => [x.id, x]));
  eq(byId.get(2).result.tools.length, 14);
  const open = JSON.parse(byId.get(3).result.content[0].text);
  const rootId = open.rootId;
  const seq = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'orch-selftest', version: '1' } } },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'team_dispatch', arguments: { parentId: rootId, assignments: [{ key: 'solve', prompt: 'Solve the CTF challenge', acceptance: ['flag independently verified', 'write-up recorded'] }] } } },
    { jsonrpc: '2.0', id: 11, method: 'tools/list', params: {} },
  ];
  // dispatch, then claim/complete/review using task id from first call
  r = run([MCP], { PURGE_ORCH_ROOT: mcpRoot }, seq.filter((x) => x.id !== 11).map((x) => JSON.stringify(x)).join('\n') + '\n');
  res = r.stdout.trim().split(/\r?\n/).map((x) => JSON.parse(x)); byId = new Map(res.map((x) => [x.id, x]));
  const dispatch = JSON.parse(byId.get(10).result.content[0].text);
  const taskId = dispatch.tasks[0].id;
  const seq2 = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'orch-selftest', version: '1' } } },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 20, method: 'tools/call', params: { name: 'team_claim', arguments: { workerId: taskId, taskId } } },
    { jsonrpc: '2.0', id: 21, method: 'tools/call', params: { name: 'team_complete', arguments: { taskId, workerId: taskId, summary: 'Solved challenge and validated flag independently.\nartifact:writeup.md sha256:' + 'd'.repeat(64), artifacts: [{ path: 'writeup.md', sha256: 'd'.repeat(64) }] } } },
    { jsonrpc: '2.0', id: 22, method: 'tools/call', params: { name: 'team_inbox', arguments: { ownerId: rootId } } },
    { jsonrpc: '2.0', id: 23, method: 'tools/call', params: { name: 'team_review', arguments: { taskId, reviewerId: rootId, disposition: 'accept' } } },
    { jsonrpc: '2.0', id: 24, method: 'tools/call', params: { name: 'team_finalize', arguments: { teamId: rootId, summary: 'CTF ready', evidence: ['writeup.md'] } } },
  ];
  r = run([MCP], { PURGE_ORCH_ROOT: mcpRoot }, seq2.map((x) => JSON.stringify(x)).join('\n') + '\n');
  eq(r.status, 0, r.stderr);
  res = r.stdout.trim().split(/\r?\n/).map((x) => JSON.parse(x)); byId = new Map(res.map((x) => [x.id, x]));
  const claim = JSON.parse(byId.get(20).result.content[0].text);
  eq(claim.status, 'running');
  const inbox = JSON.parse(byId.get(22).result.content[0].text);
  assert(inbox.events.some((e) => e.type === 'task.result' && e.envelope && e.envelope.taskId === taskId));
  const rev = JSON.parse(byId.get(23).result.content[0].text);
  eq(rev.status, 'verified_success');
  const fin = JSON.parse(byId.get(24).result.content[0].text);
  eq(fin.team.status, 'finalized');
});

console.log('\n=== 4. Host adapters (isolated temp HOME) ===');
const fakeHome = path.join(TMP, 'home');
fs.mkdirSync(fakeHome, { recursive: true });
const savedEnv = {};
for (const k of ['HOME', 'USERPROFILE', 'XDG_CONFIG_HOME', 'APPDATA', 'HERMES_HOME', 'DSH_HOME', 'PURGE_ROOT']) savedEnv[k] = process.env[k];
process.env.HOME = fakeHome; process.env.USERPROFILE = fakeHome;
process.env.XDG_CONFIG_HOME = path.join(fakeHome, '.config');
process.env.APPDATA = path.join(fakeHome, 'AppData');
process.env.HERMES_HOME = path.join(fakeHome, '.hermes');
process.env.DSH_HOME = path.join(fakeHome, '.dsh');
delete process.env.PURGE_ROOT;
const dataRoot = path.join(fakeHome, '.purge');
const preFiles = {
  '.codex/AGENTS.md': '# my codex note\n',
  '.claude/CLAUDE.md': '# my claude note\n',
  '.config/opencode/AGENTS.md': '# my opencode note\n',
  '.zcode/AGENTS.md': '# my zcode note\n',
  '.hermes/SOUL.md': '# my hermes soul\n',
  '.dsh/AGENTS.md': '# my dsh note\n',
  '.codex/config.toml': 'model = "fixture"\n\n[features]\nx = true\n',
  '.claude.json': '{ "theme": "dark", "mcpServers": { "other": { "command": "x" } } }\n',
  '.config/opencode/opencode.json': '{ // keep\n "theme": "dark", "mcp": { "other": { "type": "local" } } }\n',
};
for (const [rel, content] of Object.entries(preFiles)) {
  const fp = path.join(fakeHome, rel);
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  fs.writeFileSync(fp, content, 'utf8');
}
let installOut;
await t('Install orchestration for dsh, opencode, zcode, codex, claude, hermes', () => {
  installOut = installOrchestration({ hosts: 'dsh,opencode,zcode,codex,claude,hermes', preset: 'both', purgeData: dataRoot, dshHome: path.join(fakeHome, '.dsh') });
  eq(installOut.results.length, 6);
  assert(fs.existsSync(installOut.manifestFile));
  const m = JSON.parse(fs.readFileSync(installOut.manifestFile, 'utf8'));
  for (const h of ['dsh', 'opencode', 'zcode', 'codex', 'claude', 'hermes']) assert(m.hosts[h], `manifest missing ${h}`);
});
await t('Rule blocks are idempotent, keep user content and contain handoff instructions', () => {
  const files = [
    ['.dsh/AGENTS.md', 'my dsh note'], ['.config/opencode/AGENTS.md', 'my opencode note'], ['.zcode/AGENTS.md', 'my zcode note'],
    ['.codex/AGENTS.md', 'my codex note'], ['.claude/CLAUDE.md', 'my claude note'], ['.hermes/SOUL.md', 'my hermes soul'],
  ];
  for (const [rel, marker] of files) {
    const s = fs.readFileSync(path.join(fakeHome, rel), 'utf8');
    assert(s.includes(marker), `${rel} lost user content`);
    assert(s.includes(ORCH_START) && s.includes(ORCH_END), `${rel} missing orchestration markers`);
    assert(s.includes('team_dispatch') && s.includes('team_inbox') && s.includes('team_review'), `${rel} missing protocol text`);
    eq((s.match(new RegExp(ORCH_START, 'g')) || []).length, 1, `${rel} duplicate block`);
  }
  installOrchestration({ hosts: 'codex,claude', preset: 'both', purgeData: dataRoot, dshHome: path.join(fakeHome, '.dsh') });
  const cx = fs.readFileSync(path.join(fakeHome, '.codex/AGENTS.md'), 'utf8');
  eq((cx.match(new RegExp(ORCH_START, 'g')) || []).length, 1, 'second install stacked block');
});
await t('MCP registrations are installed for Claude, Codex and OpenCode with separate entry name', () => {
  const claude = JSON.parse(fs.readFileSync(path.join(fakeHome, '.claude.json'), 'utf8'));
  assert(claude.theme === 'dark' && claude.mcpServers.other.command === 'x', 'claude unrelated entries lost');
  assert(claude.mcpServers['purge-orchestration'], 'claude orchestration MCP missing');
  eq(claude.mcpServers['purge-orchestration'].env.PURGE_ORCH_ROOT, path.join(dataRoot, 'orchestration'));
  const cx = fs.readFileSync(path.join(fakeHome, '.codex/config.toml'), 'utf8');
  assert(cx.includes('[mcp_servers.purge-orchestration]') && cx.includes('PURGE_ORCH_ROOT ='), 'codex TOML orchestration entry missing');
  assert(cx.includes('model = "fixture"') && cx.includes('[features]'), 'codex unrelated config lost');
  const oc = JSON.parse(fs.readFileSync(path.join(fakeHome, '.config/opencode/opencode.json'), 'utf8'));
  assert(oc.theme === 'dark' && oc.mcp.other && oc.mcp['purge-orchestration'], 'opencode MCP missing or unrelated config lost');
});
await t('DSH receives both native presets with local paths rendered', () => {
  for (const id of ['keeygeen-ctf', 'keeygeen-pentest']) {
    const dir = path.join(fakeHome, '.dsh', '.agent-presets', id);
    for (const f of ['agent.cordis.yml', 'preset.yml']) assert(fs.existsSync(path.join(dir, f)), `${id}/${f} missing`);
  }
  const ctf = fs.readFileSync(path.join(fakeHome, '.dsh', '.agent-presets', 'keeygeen-ctf', 'agent.cordis.yml'), 'utf8');
  const pentest = fs.readFileSync(path.join(fakeHome, '.dsh', '.agent-presets', 'keeygeen-pentest', 'agent.cordis.yml'), 'utf8');
  assert(!/__NODE_BIN__|__PURGE_ROOT__|__PURGE_DATA__|__DSH_HOME__/.test(ctf + pentest), 'unrendered DSH placeholder');
  assert(ctf.includes('mcp-orchestration') && pentest.includes('mcp-orchestration'), 'orchestration MCP row missing');
  assert(ctf.includes('tool-subagent-fork') || ctf.includes('subagent_fork'), 'DSH subagent_fork missing');
  assert(pentest.includes('tool-ralph') && pentest.includes('framework/skills/dsh-redteam'), 'DSH pentest delegation/skill dirs missing');
  assert(fs.readFileSync(path.join(fakeHome, '.dsh', '.agent-presets', 'keeygeen-ctf', 'preset.yml'), 'utf8').includes('KeeYGeeN CTF Agent'));
});
await t('ZCode and Hermes get CLI-bridge MCP snippets and adapters report capabilities', () => {
  for (const h of ['zcode', 'hermes']) {
    const snippet = path.join(dataRoot, 'orchestration', 'hosts', `${h}.mcp.json`);
    assert(fs.existsSync(snippet), `${h} snippet missing`);
    const j = JSON.parse(fs.readFileSync(snippet, 'utf8'));
    assert(j.mcpServers['purge-orchestration'].args[0].endsWith(path.join('orchestration', 'mcp-server.mjs')));
  }
  for (const h of ['dsh', 'opencode', 'zcode', 'codex', 'claude', 'hermes']) {
    assert(HOST_ADAPTERS[h] && HOST_ADAPTERS[h].capabilities.freshContext === true, `adapter ${h} capability missing`);
  }
});
await t('Status reports installed hosts and uninstall is clean/reversible', () => {
  const st = orchestrationStatus({ purgeData: dataRoot, dshHome: path.join(fakeHome, '.dsh') });
  for (const h of ['dsh', 'opencode', 'zcode', 'codex', 'claude', 'hermes']) {
    assert(st.hosts[h].installed && st.hosts[h].ruleInstalled, `${h} status not installed`);
  }
  assert(st.hosts.dsh.mcp.present.length === 2, 'DSH preset status missing');
  uninstallOrchestration({ hosts: 'dsh,opencode,zcode,codex,claude,hermes', purgeData: dataRoot, dshHome: path.join(fakeHome, '.dsh') });
  for (const [rel, marker] of [['.dsh/AGENTS.md', 'my dsh note'], ['.claude/CLAUDE.md', 'my claude note'], ['.hermes/SOUL.md', 'my hermes soul'], ['.zcode/AGENTS.md', 'my zcode note']]) {
    const s = fs.readFileSync(path.join(fakeHome, rel), 'utf8');
    assert(s.includes(marker) && !s.includes(ORCH_START), `${rel} uninstall failed`);
  }
  const cx = fs.readFileSync(path.join(fakeHome, '.codex/config.toml'), 'utf8');
  assert(!cx.includes('mcp_servers.purge-orchestration') && cx.includes('[features]'), 'codex MCP uninstall failed');
  const claude = JSON.parse(fs.readFileSync(path.join(fakeHome, '.claude.json'), 'utf8'));
  assert(claude.mcpServers.other && !claude.mcpServers['purge-orchestration'], 'claude MCP uninstall failed');
  assert(!fs.existsSync(path.join(fakeHome, '.dsh', '.agent-presets', 'keeygeen-ctf')), 'DSH preset not removed');
});
for (const [k, v] of Object.entries(savedEnv)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }

console.log('\n=== 5. CLI integration ===');
await t('CLI orchestrate install + team lifecycle works against an isolated data root', () => {
  const cliHome = path.join(TMP, 'cli-home');
  fs.mkdirSync(path.join(cliHome, '.hermes'), { recursive: true });
  const env = { HOME: cliHome, USERPROFILE: cliHome, XDG_CONFIG_HOME: path.join(cliHome, '.config'), APPDATA: path.join(cliHome, 'AppData'), HERMES_HOME: path.join(cliHome, '.hermes'), DSH_HOME: path.join(cliHome, '.dsh') };
  const root = path.join(cliHome, '.purge');
  let r = run([CLI, 'orchestrate', 'install', '--host', 'hermes', '--preset', 'both', '--root', root, '--no-backup'], env);
  eq(r.status, 0, r.stderr);
  assert(fs.readFileSync(path.join(cliHome, '.hermes', 'SOUL.md'), 'utf8').includes(ORCH_START));
  r = run([CLI, 'team', 'open', 'CLI research objective', '--preset', 'pentest', '--adapter', 'hermes', '--root', root], env);
  eq(r.status, 0, r.stderr);
  const open = JSON.parse(r.stdout);
  r = run([CLI, 'team', 'dispatch', open.rootId, '--json', JSON.stringify({ assignments: [{ key: 'work', prompt: 'Do the bounded work', acceptance: ['evidence recorded'] }] }), '--root', root], env);
  eq(r.status, 0, r.stderr);
  const tid = JSON.parse(r.stdout).tasks[0].id;
  r = run([CLI, 'team', 'claim', tid, '--task', tid, '--root', root], env); eq(r.status, 0, r.stderr);
  const resultFile = path.join(TMP, 'cli-result.json');
  fs.writeFileSync(resultFile, JSON.stringify({ workerId: tid, summary: 'CLI worker completed with reproducible evidence.\nevidence:cli-output.log', evidence: ['cli-output.log'] }));
  r = run([CLI, 'team', 'complete', tid, '--file', resultFile, '--root', root], env); eq(r.status, 0, r.stderr);
  r = run([CLI, 'team', 'inbox', open.rootId, '--root', root], env); eq(r.status, 0, r.stderr);
  assert(JSON.parse(r.stdout).events.some((e) => e.type === 'task.result'));
  r = run([CLI, 'team', 'review', tid, '--reviewer', open.rootId, '--disposition', 'accept', '--root', root], env); eq(r.status, 0, r.stderr);
  eq(JSON.parse(r.stdout).status, 'verified_success');
  const summaryFile = path.join(TMP, 'cli-summary.json');
  fs.writeFileSync(summaryFile, JSON.stringify({ summary: 'CLI orchestration run complete', evidence: ['report.md'] }));
  r = run([CLI, 'team', 'finalize', open.rootId, '--file', summaryFile, '--root', root], env); eq(r.status, 0, r.stderr);
  eq(JSON.parse(r.stdout).team.status, 'finalized');
});

try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ }

console.log(`\n${'='.repeat(52)}`);
console.log(`Passed ${pass} / ${pass + fail}`);
if (fail) {
  console.log('\nFailures:');
  for (const b of bad) console.log('  - ' + b);
  process.exit(1);
}
console.log('All orchestration checks passed ✓');

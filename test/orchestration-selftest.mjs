#!/usr/bin/env node
/**
 * Regression suite for v2.0 multi-agent orchestration:
 *   protocol, task lifecycle, inbox handoff, review/rework, persistence,
 *   MCP server and six host adapters (DSH / OpenCode / ZCode / Codex / Claude / Hermes).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  TeamRuntime, parseResultSignals, validateResultOutput, withExecutionContract,
  redactSecrets, installOrchestration, uninstallOrchestration, orchestrationStatus,
  HOST_ADAPTERS, ORCH_START, ORCH_END,
  buildInvocation, runInvocation, parseExecutorOutput, parseHermesChatOutput,
  EXTERNAL_EXECUTORS, probeExecutors, runTask, runNext,
} from '../orchestration/index.mjs';
import { installPiSystemPrompt, uninstallPiSystemPrompt, piExtensionFile } from '../adapters/pi.mjs';
import { acquireFileLockSync, releaseFileLockSync } from '../data/file-lock.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'cli', 'purge.mjs');
const MCP = path.join(ROOT, 'orchestration', 'mcp-server.mjs');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'purge-orchestration-selftest-'));

function makeArtifact(dir, name, content) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  fs.writeFileSync(file, content, 'utf8');
  return { path: file, sha256: crypto.createHash('sha256').update(content, 'utf8').digest('hex') };
}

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

console.log('\n=== 1b. File lock ownership ===');
await t('Dead-owner locks are recovered, live-owner locks are not stolen, and release checks ownership', () => {
  const lockRoot = path.join(TMP, 'locks');
  fs.mkdirSync(lockRoot, { recursive: true });
  const deadLock = path.join(lockRoot, 'dead.lock');
  fs.writeFileSync(deadLock, JSON.stringify({ pid: 999999, token: 'dead-owner', at: Date.now() }), { mode: 0o600 });
  const old = new Date(Date.now() - 10000);
  fs.utimesSync(deadLock, old, old);
  const recovered = acquireFileLockSync(deadLock, { staleMs: 1000, timeoutMs: 2000 });
  assert(fs.existsSync(deadLock), 'recovered lock file missing while held');
  releaseFileLockSync(recovered);
  assert(!fs.existsSync(deadLock), 'recovered lock not released');

  const liveLock = path.join(lockRoot, 'live.lock');
  fs.writeFileSync(liveLock, JSON.stringify({ pid: process.pid, token: 'live-owner', at: Date.now() }), { mode: 0o600 });
  fs.utimesSync(liveLock, old, old);
  let timedOut = false;
  try { acquireFileLockSync(liveLock, { staleMs: 1000, timeoutMs: 1000 }); }
  catch (e) { timedOut = /timeout/i.test(e.message); }
  assert(timedOut, 'live owner lock was stolen instead of timing out');
  assert(fs.existsSync(liveLock) && JSON.parse(fs.readFileSync(liveLock, 'utf8')).token === 'live-owner', 'live lock was modified');
  fs.unlinkSync(liveLock);

  const owned = acquireFileLockSync(path.join(lockRoot, 'owned.lock'), { staleMs: 1000, timeoutMs: 1000 });
  fs.unlinkSync(owned.file);
  fs.writeFileSync(owned.file, JSON.stringify({ pid: process.pid, token: 'new-owner', at: Date.now() }), { mode: 0o600 });
  releaseFileLockSync(owned);
  assert(fs.existsSync(owned.file) && JSON.parse(fs.readFileSync(owned.file, 'utf8')).token === 'new-owner', 'release removed a replacement owner lock');
  fs.unlinkSync(owned.file);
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
  const reconArtifact = makeArtifact(path.join(TMP, 'board-artifacts'), 'assets.md', '# Asset inventory\n10.0.0.5: 80/tcp, 443/tcp\n');
  reconResult = rt.complete(taskRecon.id, {
    workerId: taskRecon.id,
    summary: 'Recon complete: one lab host and two endpoints recorded with provenance.\nevidence:assets.md#provenance',
    evidence: ['assets.md#provenance'],
    artifacts: [reconArtifact],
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
await t('Review without independently verified artifacts stays accepted (unverified), not verified_success', () => {
  const t2 = rt.dispatch(rootId, { assignments: [{ key: 'note', prompt: 'Quick note task', acceptance: ['note delivered'] }] }).tasks[0];
  rt.claim(t2.id, { taskId: t2.id });
  const invented = path.join(TMP, 'invented-artifact.md');
  const c = rt.complete(t2.id, {
    workerId: t2.id,
    summary: `Completed a quick note task with self-reported claims.\nevidence:self-reported-ref\nplatform:{"correct":true,"score":100}\nartifact:${invented} sha256:${'e'.repeat(64)}`,
    evidence: ['self-reported-ref'],
    artifacts: [{ path: invented, sha256: 'e'.repeat(64) }],
  });
  eq(c.result.verified, false);
  eq(c.result.artifacts[0].verification, 'file_missing');
  eq(c.result.evidence[0].verifiedByOrchestrator, false);
  eq(c.result.signals.platformReceipts[0].verification.valid, true);
  eq(c.result.signals.platformReceipts[0].verifiedByOrchestrator, false);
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
  const verifyArtifact = makeArtifact(path.join(TMP, 'board-artifacts'), 'evidence-index.md', '# Evidence\nE1: first request\nE2: independent second request\n');
  rt.complete(taskVerify.id, {
    workerId: taskVerify.id,
    summary: 'Finding verified twice with independent requests.\nevidence:evidence-index.md#E1\nnegative:stale-cache path ruled out',
    artifacts: [verifyArtifact],
  });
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
  eq(forced.root.status, 'accepted');
  eq(forced.root.result.verified, false);
});
await t('Negative result with ruled-out branch verifies as verified_negative', () => {
  const t3 = rt.openTeam({ objective: 'Test negative branch', preset: 'ctf', maxConcurrent: 2 });
  const a = rt.dispatch(t3.team.id, { assignments: [{ key: 'neg', prompt: 'Test hypothesis', acceptance: ['ruled out or confirmed'] }] }).tasks[0];
  rt.claim(a.id, { taskId: a.id });
  const negArtifact = makeArtifact(path.join(TMP, 'negative-artifacts'), 'notes.md', 'Negative branch notes: verifier rejected alg none.\n');
  rt.complete(a.id, { workerId: a.id, summary: `Hypothesis rejected by two reproducible tests.\nnegative:JWT alg none rejected by verifier\nartifact:${negArtifact.path} sha256:${negArtifact.sha256}` });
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
  assert(r.stdout.includes('tools=16') && r.stdout.includes('all orchestration tool schemas valid'));
  const l = run([MCP, '--list']);
  eq(l.status, 0, l.stderr);
  assert(l.stdout.includes('16 orchestration tools total'));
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
  eq(byId.get(2).result.tools.length, 16);
  const mcpTools = new Map(byId.get(2).result.tools.map((t) => [t.name, t]));
  for (const name of ['team_run', 'team_run_next']) {
    assert(mcpTools.get(name).inputSchema.properties.executor.enum.includes('pi'), `${name} executor enum missing pi`);
  }
  assert(mcpTools.get('team_dispatch').inputSchema.properties.assignments.items.properties.executor.enum.includes('pi'), 'team_dispatch executor enum missing pi');
  assert(mcpTools.get('team_run').description.includes('pi'), 'team_run description missing pi');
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
  const writeup = makeArtifact(mcpRoot, 'writeup.md', '# CTF write-up\nflag validated independently.\n');
  const seq2 = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'orch-selftest', version: '1' } } },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 20, method: 'tools/call', params: { name: 'team_claim', arguments: { workerId: taskId, taskId } } },
    { jsonrpc: '2.0', id: 21, method: 'tools/call', params: { name: 'team_complete', arguments: { taskId, workerId: taskId, summary: `Solved challenge and validated flag independently.\nartifact:${writeup.path} sha256:${writeup.sha256}`, artifacts: [writeup] } } },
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

console.log('\n=== 3b. External executors and worker bridge ===');
function fakeSpawn(handler) {
  const calls = [];
  const spawn = (bin, args, opts) => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = new PassThrough();
    let stdin = '';
    let closed = false;
    child.stdin.on('data', (d) => { stdin += d.toString('utf8'); });
    child.kill = (sig) => {
      child.killed = sig;
      if (!closed) { closed = true; setImmediate(() => child.emit('close', 143)); }
    };
    const record = { bin, args, opts, stdin: '' };
    calls.push(record);
    setTimeout(async () => {
      if (closed) return;
      record.stdin = stdin;
      try {
        const res = (await handler({ bin, args, opts, stdin })) || {};
        if (res.error) { child.emit('error', new Error(res.error)); return; }
        if (res.stdout) child.stdout.write(res.stdout);
        if (res.stderr) child.stderr.write(res.stderr);
        await new Promise((r) => setImmediate(r));
        if (!closed) { closed = true; child.emit('close', res.code ?? 0); }
      } catch (e) { child.emit('error', e); }
    }, 5);
    return child;
  };
  return { spawn, calls };
}
const exCwd = path.join(TMP, 'exec-cwd');
fs.mkdirSync(exCwd, { recursive: true });

await t('Invocation builders emit real CLI flags and stdin for the five portable external executors', () => {
  const base = { id: 'task-1', prompt: 'Do the bounded work', context: 'fresh', metadata: {}, cwd: exCwd };
  const claude = buildInvocation('claude', { ...base, executor: 'claude' }, { cwd: exCwd, model: 'sonnet', agent: 'purge-ctf' });
  eq(claude.kind, 'spawn'); eq(claude.stdin, base.prompt);
  assert(claude.args.includes('-p') && claude.args.includes('stream-json') && claude.args.includes('--verbose'));
  assert(claude.args.includes('--agent') && claude.args.includes('purge-ctf') && claude.args.includes('--model'));
  const claudeFork = buildInvocation('claude', { ...base, executor: 'claude', context: 'fork' }, { cwd: exCwd, parentSessionId: 'claude-parent-1' });
  assert(claudeFork.args.includes('--resume') && claudeFork.args.includes('claude-parent-1') && claudeFork.args.includes('--fork-session'));

  const codexTemp = path.join(TMP, 'codex-build-temp');
  const codex = buildInvocation('codex', { ...base, executor: 'codex' }, { cwd: exCwd, tempDir: codexTemp });
  eq(codex.kind, 'spawn'); eq(codex.stdin, base.prompt);
  assert(codex.args.slice(0, 2).join(' ') === 'exec --skip-git-repo-check');
  assert(codex.args.includes('--sandbox') && codex.args.includes('workspace-write') && codex.args.includes('-C') && codex.args.includes(exCwd));
  assert(codex.args.includes('-o') && codex.args.includes('--json') && codex.parse === 'codex-json');
  const codexFork = buildInvocation('codex', { ...base, executor: 'codex', context: 'fork' }, { cwd: exCwd, parentSessionId: 'thread-parent-1', tempDir: path.join(TMP, 'codex-fork-temp') });
  assert(codexFork.args.slice(0, 2).join(' ') === 'exec fork');
  assert(!codexFork.args.includes('--sandbox') && !codexFork.args.includes('-C'), 'codex fork rejects --sandbox and -C');
  assert(codexFork.args.includes('-c') && codexFork.args.some((a) => a.startsWith('sandbox_mode=')));
  assert(codexFork.args.includes('thread-parent-1') && codexFork.args.at(-1) === '-');

  const opencode = buildInvocation('opencode', { ...base, executor: 'opencode' }, { cwd: exCwd, agent: 'purge-pentest', model: 'provider/model' });
  assert(opencode.args.slice(0, 3).join(' ') === 'run --format json');
  assert(opencode.args.includes('--auto') && opencode.args.includes('--agent') && opencode.args.includes('purge-pentest'));
  eq(opencode.stdin, base.prompt);
  assert(!opencode.args.includes(base.prompt), 'opencode prompt must not appear in argv');
  const opencodeFork = buildInvocation('opencode', { ...base, executor: 'opencode', context: 'fork' }, { cwd: exCwd, parentSessionId: 'ses-parent-1' });
  assert(opencodeFork.args.includes('--session') && opencodeFork.args.includes('ses-parent-1') && opencodeFork.args.includes('--fork'));

  const hermes = buildInvocation('hermes', { ...base, executor: 'hermes' }, { cwd: exCwd, model: 'anthropic/claude-sonnet-4' });
  assert(hermes.args.slice(0, 3).join(' ') === 'chat --query-file -');
  assert(hermes.args.includes('-Q') && hermes.args.includes('--yolo') && hermes.args.includes('-m'));
  eq(hermes.stdin, base.prompt);
  assert(!hermes.args.includes(base.prompt), 'hermes prompt must not appear in argv');
  const hermesResume = buildInvocation('hermes', { ...base, executor: 'hermes', context: 'fork' }, { cwd: exCwd, parentSessionId: '20261220_abc', worktree: true });
  assert(hermesResume.args.includes('--resume') && hermesResume.args.includes('20261220_abc') && hermesResume.args.includes('--worktree'));
  const hermesOne = buildInvocation('hermes', { ...base, executor: 'hermes' }, { cwd: exCwd, oneshot: true });
  assert(hermesOne.args.includes('--oneshot') && !hermesOne.args.includes('--yolo') && !hermesOne.args.includes('-z'));
  eq(hermesOne.stdin, base.prompt);
  assert(!hermesOne.args.includes(base.prompt), 'hermes oneshot prompt must not appear in argv');

  const pi = buildInvocation('pi', { ...base, executor: 'pi' }, { cwd: exCwd, model: 'anthropic/claude-sonnet-4', provider: 'anthropic', thinking: 'high' });
  eq(pi.kind, 'spawn'); eq(pi.parse, 'pi-json');
  assert(pi.args.slice(0, 2).join(' ') === '--mode json');
  assert(pi.args.includes('--model') && pi.args.includes('anthropic/claude-sonnet-4'));
  assert(pi.args.includes('--provider') && pi.args.includes('--thinking') && pi.args.includes('high'));
  eq(pi.stdin, base.prompt);
  assert(!pi.args.includes(base.prompt), 'pi prompt must not appear in argv');
  const piFork = buildInvocation('pi', { ...base, executor: 'pi', context: 'fork' }, { cwd: exCwd, parentSessionId: 'pi-session-parent-1' });
  assert(piFork.args.includes('--fork') && piFork.args.includes('pi-session-parent-1'));

  for (const legacy of ['keeygeen', 'pentestgpt', 'pentestagent']) throwsCode(() => buildInvocation(legacy, { ...base, executor: legacy }, { cwd: exCwd }), 'UNKNOWN_EXECUTOR');
  const probed = probeExecutors({});
  for (const id of ['claude', 'codex', 'opencode', 'hermes', 'pi']) assert(probed[id], `probe missing ${id}`);
  eq(Object.keys(EXTERNAL_EXECUTORS).length, 5);
});

await t('Windows .cmd/.bat executor shims run with stdin prompt and quoted args', async () => {
  if (process.platform !== 'win32') return;
  const dir = path.join(TMP, 'cmd-shim');
  fs.mkdirSync(dir, { recursive: true });
  const script = path.join(dir, 'shim.mjs');
  fs.writeFileSync(script, "let s='';process.stdin.on('data',d=>s+=d);process.stdin.on('end',()=>console.log(JSON.stringify({args:process.argv.slice(2),stdin:s})));\n", 'utf8');
  const shim = path.join(dir, 'shim.cmd');
  fs.writeFileSync(shim, `@echo off\r\n"${process.execPath}" "${script}" %*\r\n`, 'utf8');
  const inv = buildInvocation('claude', { id: 'cmd1', executor: 'claude', prompt: 'cmd shim stdin prompt', context: 'fresh', metadata: {}, cwd: exCwd }, { cwd: exCwd, bin: shim, extraArgs: ['--extra', 'hello world'] });
  const r = await runInvocation(inv, { timeoutMs: 15000 });
  eq(r.ok, true, r.error);
  const parsed = JSON.parse(r.text);
  assert(parsed.args.includes('--extra') && parsed.args.includes('hello world'), 'shim args not preserved');
  eq(parsed.stdin, 'cmd shim stdin prompt');
});

await t('Claude stream-json run captures final result, session id, stdin and trace', async () => {
  const fake = fakeSpawn(() => ({
    stdout: [
      JSON.stringify({ type: 'system', subtype: 'init', session_id: 'claude-session-9' }),
      JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'working' }] } }),
      JSON.stringify({ type: 'result', subtype: 'success', result: 'Claude finished the task with evidence.', session_id: 'claude-session-9' }),
    ].join('\n') + '\n',
  }));
  const inv = buildInvocation('claude', { id: 'c1', executor: 'claude', prompt: 'claude stdin prompt', context: 'fresh', metadata: {}, cwd: exCwd }, { cwd: exCwd });
  const traceDir = path.join(TMP, 'claude-traces');
  const r = await runInvocation(inv, { spawn: fake.spawn, traceDir });
  eq(r.ok, true, r.error); eq(r.text, 'Claude finished the task with evidence.'); eq(r.sessionId, 'claude-session-9');
  eq(fake.calls.length, 1); eq(fake.calls[0].bin, 'claude'); eq(fake.calls[0].args.slice(0, 4), ['-p', '--output-format', 'stream-json', '--verbose']);
  eq(fake.calls[0].stdin, 'claude stdin prompt');
  assert(r.traceFile && fs.existsSync(r.traceFile), 'trace file missing');
  assert(fs.readFileSync(r.traceFile, 'utf8').includes('claude-session-9'));
});

await t('Executor traces are disabled by default; opt-in traces are redacted with private permissions', async () => {
  const fake = fakeSpawn(() => ({
    stdout: [
      JSON.stringify({ type: 'result', result: 'Finished with token=super-secret-token-value', session_id: 'trace-session-1' }),
    ].join('\n') + '\n',
  }));
  const inv = buildInvocation('claude', { id: 'c2', executor: 'claude', prompt: 'trace privacy prompt', context: 'fresh', metadata: {}, cwd: exCwd }, { cwd: exCwd });
  const noTrace = await runInvocation(inv, { spawn: fake.spawn });
  eq(noTrace.ok, true, noTrace.error);
  eq(noTrace.traceFile, '');
  const traceDir = path.join(TMP, 'private-traces');
  const traced = await runInvocation(inv, { spawn: fake.spawn, traceDir });
  eq(traced.ok, true, traced.error);
  assert(traced.traceFile && fs.existsSync(traced.traceFile), 'opt-in trace missing');
  const traceText = fs.readFileSync(traced.traceFile, 'utf8');
  assert(!traceText.includes('super-secret-token-value') && traceText.includes('[REDACTED]'), 'trace did not redact secret');
  if (process.platform !== 'win32') {
    eq(fs.statSync(traceDir).mode & 0o777, 0o700, 'trace dir mode');
    eq(fs.statSync(traced.traceFile).mode & 0o777, 0o600, 'trace file mode');
  }
});

await t('Codex run reads -o file, captures thread id from JSONL and removes its temp dir', async () => {
  const fake = fakeSpawn(({ args }) => {
    const out = args[args.indexOf('-o') + 1];
    fs.writeFileSync(out, 'Codex final message with evidence.\n', 'utf8');
    return { stdout: JSON.stringify({ type: 'thread.started', thread_id: 'codex-thread-42' }) + '\n' };
  });
  const inv = buildInvocation('codex', { id: 'x1', executor: 'codex', prompt: 'codex stdin prompt', context: 'fresh', metadata: {}, cwd: exCwd }, { cwd: exCwd });
  const tempDir = inv.tempDir;
  assert(fs.existsSync(tempDir), 'codex temp dir should exist before run');
  const r = await runInvocation(inv, { spawn: fake.spawn });
  eq(r.ok, true, r.error); eq(r.text, 'Codex final message with evidence.'); eq(r.sessionId, 'codex-thread-42');
  assert(!fs.existsSync(tempDir), 'codex temp dir was not cleaned');
  assert(fake.calls[0].args.includes('--json'));
});

await t('OpenCode JSON event stream, Hermes quiet chat output and Pi JSONL are parsed', async () => {
  const ocFake = fakeSpawn(() => ({
    stdout: [
      JSON.stringify({ type: 'step_start', sessionID: 'ses-oc-1', part: { type: 'step-start' } }),
      JSON.stringify({ type: 'text', sessionID: 'ses-oc-1', part: { type: 'text', text: 'OpenCode ' } }),
      JSON.stringify({ type: 'text', sessionID: 'ses-oc-1', part: { type: 'text', text: 'final answer' } }),
      JSON.stringify({ type: 'step_finish', sessionID: 'ses-oc-1', part: { type: 'step-finish' } }),
    ].join('\n') + '\n',
  }));
  const ocInv = buildInvocation('opencode', { id: 'o1', executor: 'opencode', prompt: 'oc prompt', context: 'fresh', metadata: {}, cwd: exCwd }, { cwd: exCwd });
  const oc = await runInvocation(ocInv, { spawn: ocFake.spawn });
  eq(oc.ok, true, oc.error); eq(oc.text, 'OpenCode final answer'); eq(oc.sessionId, 'ses-oc-1');
  eq(ocFake.calls[0].stdin, 'oc prompt');
  assert(!ocFake.calls[0].args.includes('oc prompt'), 'OpenCode prompt leaked into argv');

  const hmFake = fakeSpawn(() => ({ stdout: 'Hermes final answer with evidence.\n', stderr: '\nsession_id: 20261220_abc123\n' }));
  const hmInv = buildInvocation('hermes', { id: 'h1', executor: 'hermes', prompt: 'hermes prompt', context: 'fresh', metadata: {}, cwd: exCwd }, { cwd: exCwd });
  const hm = await runInvocation(hmInv, { spawn: hmFake.spawn });
  eq(hm.ok, true, hm.error); eq(hm.text, 'Hermes final answer with evidence.'); eq(hm.sessionId, '20261220_abc123');
  eq(hmFake.calls[0].stdin, 'hermes prompt');
  assert(!hmFake.calls[0].args.includes('hermes prompt'), 'Hermes prompt leaked into argv');
  const parsed = parseHermesChatOutput('answer\n', '\nnoise\nsession_id: sid_9\n');
  eq(parsed.sessionId, 'sid_9'); eq(parsed.text, 'answer');
  const ocParsed = parseExecutorOutput('opencode-json', JSON.stringify({ type: 'result', sessionID: 's', result: 'direct result' }));
  eq(ocParsed.text, 'direct result'); eq(ocParsed.sessionId, 's');

  const piFake = fakeSpawn(() => ({
    stdout: [
      JSON.stringify({ type: 'session', version: 3, id: 'pi-session-77', timestamp: '2026-12-20T00:00:00.000Z', cwd: exCwd }),
      JSON.stringify({ type: 'agent_start' }),
      JSON.stringify({ type: 'turn_start' }),
      JSON.stringify({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta: 'partial' } }),
      JSON.stringify({ type: 'message_end', message: { role: 'assistant', content: [{ type: 'text', text: 'Pi final answer with evidence.' }] } }),
      JSON.stringify({ type: 'turn_end', message: { role: 'assistant', content: [{ type: 'text', text: 'Pi final answer with evidence.' }] }, toolResults: [] }),
      JSON.stringify({ type: 'agent_end', messages: [] }),
      JSON.stringify({ type: 'agent_settled', aborted: false }),
    ].join('\n') + '\n',
  }));
  const piInv = buildInvocation('pi', { id: 'p1', executor: 'pi', prompt: 'pi prompt', context: 'fresh', metadata: {}, cwd: exCwd }, { cwd: exCwd });
  const piRun = await runInvocation(piInv, { spawn: piFake.spawn });
  eq(piRun.ok, true, piRun.error); eq(piRun.text, 'Pi final answer with evidence.'); eq(piRun.sessionId, 'pi-session-77');
  eq(piFake.calls[0].stdin, 'pi prompt');
  assert(!piFake.calls[0].args.includes('pi prompt'), 'Pi prompt leaked into argv');
  const piParsed = parseExecutorOutput('pi-json', JSON.stringify({ type: 'session', id: 'sess-2' }) + '\n' + JSON.stringify({ type: 'agent_end', messages: [{ role: 'assistant', content: [{ type: 'text', text: 'direct pi result' }] }] }) + '\n');
  eq(piParsed.text, 'direct pi result'); eq(piParsed.sessionId, 'sess-2');
});

await t('Non-zero CLI exit returns a structured failure with stderr tail', async () => {
  const fake = fakeSpawn(() => ({ code: 2, stderr: 'hermes backend failed: model unavailable\n' }));
  const inv = buildInvocation('hermes', { id: 'h2', executor: 'hermes', prompt: 'fail', context: 'fresh', metadata: {}, cwd: exCwd }, { cwd: exCwd });
  const r = await runInvocation(inv, { spawn: fake.spawn });
  eq(r.ok, false); eq(r.exitCode, 2); assert(r.error.includes('CLI exited with code 2') && r.error.includes('model unavailable'));
});

await t('Worker bridge claims, launches, completes and reports to parent inbox (fresh and fork)', async () => {
  const wroot = path.join(TMP, 'worker-board');
  const wrt = new TeamRuntime({ root: wroot });
  const opened = wrt.openTeam({ objective: 'External worker bridge test', preset: 'pentest', adapter: 'claude', maxConcurrent: 4 });
  const wid = opened.team.id;
  const dispatched = wrt.dispatch(wid, {
    assignments: [
      { key: 'fresh', title: 'Fresh external worker', prompt: 'Run fresh external task', acceptance: ['result delivered'], executor: 'claude' },
      { key: 'forked', title: 'Forked external worker', prompt: 'Run forked external task', acceptance: ['result delivered'], executor: 'claude', context: 'fork', metadata: { parentSessionId: 'parent-claude-session' } },
    ],
  });
  const freshTask = dispatched.tasks.find((x) => x.key === 'fresh');
  const forkTask = dispatched.tasks.find((x) => x.key === 'forked');
  const workerArtifact = makeArtifact(path.join(TMP, 'worker-artifacts'), 'worker-log.md', '# Worker log\nBounded task completed.\n');
  const fake = fakeSpawn(({ bin, args }) => {
    if (bin === 'claude') return {
      stdout: JSON.stringify({ type: 'result', result: `External Claude completed the bounded task with reproducible evidence.\nevidence:worker-log#1\nartifact:${workerArtifact.path} sha256:${workerArtifact.sha256}`, session_id: args.includes('--fork-session') ? 'child-fork-session' : 'child-fresh-session' }) + '\n',
    };
    return { code: 1, stderr: 'unexpected binary' };
  });
  const traceDir = path.join(TMP, 'worker-traces');
  let r = await runTask(wrt, freshTask.id, { spawn: fake.spawn, traceDir });
  eq(r.ok, true, r.run.error || ''); eq(r.task.status, 'awaiting_review'); eq(r.task.sessionId, 'child-fresh-session');
  eq(r.task.result.verified, true); eq(r.task.result.evidence[0].ref, 'worker-log#1');
  r = await runNext(wrt, { executor: 'claude', spawn: fake.spawn, traceDir });
  eq(r.ok, true, r.run.error || ''); eq(r.taskId, forkTask.id); eq(r.task.sessionId, 'child-fork-session');
  const forkCall = fake.calls.find((c) => c.args.includes('--fork-session'));
  assert(forkCall && forkCall.args.includes('--resume') && forkCall.args.includes('parent-claude-session'), 'fork session id was not passed to claude');
  const inbox = wrt.inbox(wid);
  assert(inbox.events.some((e) => e.type === 'task.result' && e.taskId === freshTask.id));
  assert(inbox.events.some((e) => e.type === 'task.result' && e.taskId === forkTask.id));
});

await t('Worker bridge marks CLI failure and rejected short output as failed with inbox notice', async () => {
  const wroot = path.join(TMP, 'worker-board-fail');
  const wrt = new TeamRuntime({ root: wroot });
  const opened = wrt.openTeam({ objective: 'External worker failure test', preset: 'general', adapter: 'hermes', maxConcurrent: 3 });
  const wid = opened.team.id;
  const d = wrt.dispatch(wid, {
    assignments: [
      { key: 'broken', prompt: 'External CLI fails', acceptance: ['result'], executor: 'hermes' },
      { key: 'tiny', prompt: 'External CLI returns too little', acceptance: ['result'], executor: 'opencode' },
    ],
  });
  const broken = d.tasks.find((x) => x.key === 'broken');
  const tiny = d.tasks.find((x) => x.key === 'tiny');
  const fake = fakeSpawn(({ bin }) => {
    if (bin === 'hermes') return { code: 2, stderr: 'hermes failed hard\n' };
    if (bin === 'opencode') return { stdout: JSON.stringify({ type: 'text', sessionID: 'ses-bad', part: { type: 'text', text: 'tiny' } }) + '\n' };
    return { code: 1, stderr: 'unexpected' };
  });
  const traceDir = path.join(TMP, 'worker-traces-fail');
  let r = await runTask(wrt, broken.id, { spawn: fake.spawn, traceDir });
  eq(r.ok, false); eq(r.task.status, 'failed'); assert(r.run.error.includes('hermes failed hard'));
  r = await runTask(wrt, tiny.id, { spawn: fake.spawn, traceDir });
  eq(r.ok, false); eq(r.task.status, 'failed'); assert(r.run.error.includes('result rejected'));
  const inbox = wrt.inbox(wid);
  assert(inbox.events.filter((e) => e.type === 'task.failed').length >= 2, 'failure events missing from parent inbox');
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
  '.hermes/config.yaml': 'model: fixture\nmcp_servers:\n  existing:\n    command: /usr/bin/example\n    args:\n    - serve\n    timeout: 180\ntheme: dark\n',
  '.pi/agent/AGENTS.md': '# my pi note\n',
  '.pi/agent/settings.json': '{\n  "theme": "light",\n  "skills": ["./my-skills"]\n}\n',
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
await t('Install orchestration for dsh, opencode, zcode, codex, claude, hermes, pi', () => {
  installOut = installOrchestration({ hosts: 'dsh,opencode,zcode,codex,claude,hermes,pi', preset: 'both', purgeData: dataRoot, dshHome: path.join(fakeHome, '.dsh') });
  eq(installOut.results.length, 7);
  assert(fs.existsSync(installOut.manifestFile));
  const m = JSON.parse(fs.readFileSync(installOut.manifestFile, 'utf8'));
  for (const h of ['dsh', 'opencode', 'zcode', 'codex', 'claude', 'hermes', 'pi']) assert(m.hosts[h], `manifest missing ${h}`);
});
await t('Rule blocks are idempotent, keep user content and contain handoff instructions', () => {
  const files = [
    ['.dsh/AGENTS.md', 'my dsh note'], ['.config/opencode/AGENTS.md', 'my opencode note'], ['.zcode/AGENTS.md', 'my zcode note'],
    ['.codex/AGENTS.md', 'my codex note'], ['.claude/CLAUDE.md', 'my claude note'], ['.hermes/SOUL.md', 'my hermes soul'],
    ['.pi/agent/AGENTS.md', 'my pi note'],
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
  const piCfg = JSON.parse(fs.readFileSync(path.join(fakeHome, '.pi', 'agent', 'mcp.json'), 'utf8'));
  assert(piCfg.mcpServers['purge-orchestration'] && piCfg.mcpServers['purge-orchestration'].env.PURGE_ORCH_ROOT === path.join(dataRoot, 'orchestration'), 'pi orchestration MCP missing');
  assert(fs.existsSync(path.join(fakeHome, '.pi', 'agent', 'extensions', 'purge-system-prompt.js')), 'pi system-prompt extension missing after orchestrate install');
  const piSettings = JSON.parse(fs.readFileSync(path.join(fakeHome, '.pi', 'agent', 'settings.json'), 'utf8'));
  eq(piSettings.theme, 'light', 'Pi unrelated settings lost');
  assert(piSettings.skills.includes('./my-skills'), 'Pi user skills entry lost');
  assert(piSettings.skills.some((s) => s.replace(/\\/g, '/').toLowerCase() === path.resolve(ROOT, 'skills').replace(/\\/g, '/').toLowerCase()), 'Pi repository skills directory not mounted');
});
await t('DSH adapter installs both DSH-native presets with local paths rendered and no Kali-specific backends', () => {
  for (const id of ['purge-ctf', 'purge-pentest']) {
    const dir = path.join(fakeHome, '.dsh', '.agent-presets', id);
    for (const f of ['agent.cordis.yml', 'preset.yml']) assert(fs.existsSync(path.join(dir, f)), `${id}/${f} missing`);
  }
  const ctf = fs.readFileSync(path.join(fakeHome, '.dsh', '.agent-presets', 'purge-ctf', 'agent.cordis.yml'), 'utf8');
  const pentest = fs.readFileSync(path.join(fakeHome, '.dsh', '.agent-presets', 'purge-pentest', 'agent.cordis.yml'), 'utf8');
  assert(!/__NODE_BIN__|__PURGE_ROOT__|__PURGE_DATA__|__DSH_HOME__/.test(ctf + pentest), 'unrendered DSH placeholder');
  assert(ctf.includes('mcp-orchestration') && pentest.includes('mcp-orchestration'), 'orchestration MCP row missing');
  assert(ctf.includes('mcp-purge') && pentest.includes('mcp-purge'), 'purge MCP row missing');
  assert(ctf.includes('subagent') && ctf.includes('subagent_fork') && ctf.includes('tool-ralph'), 'DSH native delegation missing from CTF preset');
  assert(pentest.includes('tool-ralph') && pentest.includes('skills/dsh-redteam') && pentest.includes('skills/pentest') && pentest.includes('skills/ctf') && pentest.includes('skills/reverse') && pentest.includes('skills/ctf-sandbox'), 'DSH pentest delegation/skill dirs missing');
  assert(ctf.includes('skills/reverse') && ctf.includes('skills/ctf-sandbox'), 'DSH CTF reverse/competition skill dirs missing');
  assert(pentest.includes('tool-subagent-codex') && pentest.includes('tool-subagent-claude-code'), 'optional DSH product-provider rows missing');
  assert(!/keeygeen|pentestgpt|pentestagent|mcp-kali-server|framework\//i.test(ctf + pentest), 'DSH preset still contains environment-specific agent/Kali/framework references');
  assert(fs.readFileSync(path.join(fakeHome, '.dsh', '.agent-presets', 'purge-ctf', 'preset.yml'), 'utf8').includes('Purge CTF Coordinator'));
  assert(fs.readFileSync(path.join(fakeHome, '.dsh', '.agent-presets', 'purge-pentest', 'preset.yml'), 'utf8').includes('Purge Pentest Coordinator'));
});
await t('Claude and OpenCode receive native custom subagent definitions', () => {
  const ctfClaude = path.join(fakeHome, '.claude', 'agents', 'purge-ctf.md');
  const pentestClaude = path.join(fakeHome, '.claude', 'agents', 'purge-pentest.md');
  const ctfOpen = path.join(fakeHome, '.config', 'opencode', 'agent', 'purge-ctf.md');
  const pentestOpen = path.join(fakeHome, '.config', 'opencode', 'agent', 'purge-pentest.md');
  for (const f of [ctfClaude, pentestClaude, ctfOpen, pentestOpen]) assert(fs.existsSync(f), `native agent file missing: ${f}`);
  const cc = fs.readFileSync(ctfClaude, 'utf8');
  assert(cc.includes('name: purge-ctf') && cc.includes('description:') && cc.includes('CTF-solving subagent'));
  const oc = fs.readFileSync(pentestOpen, 'utf8');
  assert(oc.includes('description:') && oc.includes('mode: subagent') && oc.includes('full-chain security assessment'));
  assert(!fs.existsSync(path.join(fakeHome, '.config', 'opencode', 'agents', 'purge-ctf.md')), 'OpenCode plural agents dir is not loaded by CLI 1.19.6');
});
await t('Hermes config.yaml gets purge-orchestration under mcp_servers while preserving existing servers', () => {
  const yaml = fs.readFileSync(path.join(fakeHome, '.hermes', 'config.yaml'), 'utf8');
  assert(yaml.includes('model: fixture') && yaml.includes('theme: dark'), 'hermes unrelated config lost');
  assert(yaml.includes('  existing:') && yaml.includes('    command: /usr/bin/example'), 'hermes existing MCP server lost');
  assert(yaml.includes('mcp_servers:') && yaml.includes('  purge-orchestration:'), 'hermes orchestration MCP entry missing');
  assert(yaml.includes('PURGE_ORCH_ROOT') && yaml.includes('orchestration/mcp-server.mjs') && yaml.includes('timeout: 900'));
  installOrchestration({ hosts: 'hermes', preset: 'both', purgeData: dataRoot });
  const again = fs.readFileSync(path.join(fakeHome, '.hermes', 'config.yaml'), 'utf8');
  eq((again.match(/^ {2}purge-orchestration:/gm) || []).length, 1, 'hermes MCP entry duplicated');
});
await t('ZCode/Hermes get MCP snippets and adapters report truthful capabilities', () => {
  for (const h of ['zcode', 'hermes']) {
    const snippet = path.join(dataRoot, 'orchestration', 'hosts', `${h}.mcp.json`);
    assert(fs.existsSync(snippet), `${h} snippet missing`);
    const j = JSON.parse(fs.readFileSync(snippet, 'utf8'));
    assert(j.mcpServers['purge-orchestration'].args[0].endsWith(path.join('orchestration', 'mcp-server.mjs')));
  }
  for (const h of ['dsh', 'opencode', 'zcode', 'codex', 'claude', 'hermes', 'pi']) {
    assert(HOST_ADAPTERS[h] && HOST_ADAPTERS[h].capabilities.freshContext === true, `adapter ${h} capability missing`);
  }
  eq(HOST_ADAPTERS.pi.capabilities.forkContext, true, 'Pi supports --fork');
  eq(HOST_ADAPTERS.pi.capabilities.externalExecutors.includes('pi'), true);
  eq(HOST_ADAPTERS.opencode.capabilities.nativeAgentDir, '~/.config/opencode/agent');
  eq(HOST_ADAPTERS.hermes.capabilities.forkContext, false, 'Hermes delegate_task has no context fork');
  eq(HOST_ADAPTERS.hermes.capabilities.externalExecutors.includes('hermes'), true);
  eq(HOST_ADAPTERS.dsh.capabilities.nativePresets.join(','), 'purge-ctf,purge-pentest');
  for (const legacy of ['keeygeen', 'pentestgpt', 'pentestagent']) {
    assert(!HOST_ADAPTERS.claude.capabilities.externalExecutors.includes(legacy), `${legacy} should not be a portable executor`);
  }
  for (const h of ['opencode', 'codex', 'claude', 'hermes', 'dsh']) {
    assert(HOST_ADAPTERS[h].nativeChildMethod.includes(h === 'hermes' ? 'delegate_task' : h === 'codex' ? 'codex exec' : h === 'claude' ? 'Task/Agent' : h === 'opencode' ? 'subagent tool' : 'subagent_fork'), `${h} native child method missing`);
  }
});
await t('Status reports installed hosts and uninstall is clean/reversible', () => {
  const st = orchestrationStatus({ purgeData: dataRoot, dshHome: path.join(fakeHome, '.dsh') });
  for (const h of ['dsh', 'opencode', 'zcode', 'codex', 'claude', 'hermes', 'pi']) {
    assert(st.hosts[h].installed && st.hosts[h].ruleInstalled, `${h} status not installed`);
  }
  assert(st.hosts.pi.skills?.installed === true, 'Pi skills mount not reported');
  assert(st.hosts.pi.mcp?.installed === true, 'Pi orchestration MCP not reported');
  assert(st.hosts.dsh.mcp.present.length === 2, 'DSH preset status missing');
  assert(st.hosts.hermes.mcp.installed === true, 'Hermes config MCP status missing');
  assert(st.hosts.claude.nativeAgents.length === 2 && st.hosts.claude.nativeAgents.every((a) => a.present), 'Claude native agents not reported');
  assert(st.hosts.opencode.nativeAgents.length === 2 && st.hosts.opencode.nativeAgents.every((a) => a.present), 'OpenCode native agents not reported');
  assert(st.hosts.claude.externalExecutors.length === 5, 'external executor list missing from status');
  uninstallOrchestration({ hosts: 'dsh,opencode,zcode,codex,claude,hermes,pi', purgeData: dataRoot, dshHome: path.join(fakeHome, '.dsh') });
  for (const [rel, marker] of [['.dsh/AGENTS.md', 'my dsh note'], ['.claude/CLAUDE.md', 'my claude note'], ['.hermes/SOUL.md', 'my hermes soul'], ['.zcode/AGENTS.md', 'my zcode note'], ['.pi/agent/AGENTS.md', 'my pi note']]) {
    const s = fs.readFileSync(path.join(fakeHome, rel), 'utf8');
    assert(s.includes(marker) && !s.includes(ORCH_START), `${rel} uninstall failed`);
  }
  const cx = fs.readFileSync(path.join(fakeHome, '.codex/config.toml'), 'utf8');
  assert(!cx.includes('mcp_servers.purge-orchestration') && cx.includes('[features]'), 'codex MCP uninstall failed');
  const claude = JSON.parse(fs.readFileSync(path.join(fakeHome, '.claude.json'), 'utf8'));
  assert(claude.mcpServers.other && !claude.mcpServers['purge-orchestration'], 'claude MCP uninstall failed');
  assert(!fs.existsSync(path.join(fakeHome, '.dsh', '.agent-presets', 'purge-ctf')), 'DSH preset not removed');
  for (const rel of ['.claude/agents/purge-ctf.md', '.claude/agents/purge-pentest.md', '.config/opencode/agent/purge-ctf.md', '.config/opencode/agent/purge-pentest.md']) {
    assert(!fs.existsSync(path.join(fakeHome, rel)), `${rel} not removed on uninstall`);
  }
  const hy = fs.readFileSync(path.join(fakeHome, '.hermes', 'config.yaml'), 'utf8');
  assert(!hy.includes('purge-orchestration') && hy.includes('  existing:') && hy.includes('model: fixture') && hy.includes('theme: dark'), 'hermes MCP uninstall failed or removed user config');
  const piMcpAfter = JSON.parse(fs.readFileSync(path.join(fakeHome, '.pi', 'agent', 'mcp.json'), 'utf8'));
  assert(!piMcpAfter.mcpServers['purge-orchestration'], 'pi MCP uninstall failed');
  const piSettingsAfter = JSON.parse(fs.readFileSync(path.join(fakeHome, '.pi', 'agent', 'settings.json'), 'utf8'));
  eq(piSettingsAfter.theme, 'light', 'Pi settings lost on uninstall');
  assert(piSettingsAfter.skills.includes('./my-skills') && piSettingsAfter.skills.length === 1, 'Pi skills mount not removed cleanly');
  assert(!fs.existsSync(path.join(fakeHome, '.pi', 'agent', 'extensions', 'purge-system-prompt.js')), 'Pi system-prompt extension left after orchestration uninstall');
  assert(!fs.existsSync(path.join(fakeHome, '.pi', 'agent', 'extensions', 'purge-system-prompt.js.owners.json')), 'Pi extension ownership residue left after uninstall');
});
await t('Pi system-prompt ownership is shared, removable, and scope-specific', () => {
  const piBase = path.join(TMP, 'pi-lifecycle');
  const piAgent = path.join(piBase, 'agent');
  const piProject = path.join(piBase, 'project');
  const userExt = piExtensionFile({ scope: 'user', agentDir: piAgent });
  const projectExt = piExtensionFile({ scope: 'project', dir: piProject, agentDir: piAgent });
  assert(userExt !== projectExt, 'user and project extension paths must differ');
  installPiSystemPrompt({ body: 'rule body for lifecycle test', scope: 'user', agentDir: piAgent, backup: false });
  assert(fs.existsSync(userExt), 'user extension missing after rule install');
  installPiSystemPrompt({ body: '', scope: 'user', agentDir: piAgent, owner: 'orchestration', backup: false });
  uninstallPiSystemPrompt({ scope: 'user', agentDir: piAgent, owner: 'orchestration', removeAppend: false, backup: false });
  assert(fs.existsSync(userExt), 'orchestration uninstall removed extension still owned by rules');
  assert(fs.existsSync(path.join(piAgent, 'APPEND_SYSTEM.md')), 'orchestration uninstall removed rules append fallback');
  uninstallPiSystemPrompt({ scope: 'user', agentDir: piAgent, owner: 'rules', backup: false });
  assert(!fs.existsSync(userExt), 'rules uninstall left shared extension behind');
  assert(!fs.existsSync(`${userExt}.owners.json`), 'rules uninstall left ownership file behind');
  installPiSystemPrompt({ body: 'project rule body', scope: 'project', dir: piProject, agentDir: piAgent, backup: false });
  assert(fs.existsSync(projectExt), 'project extension missing');
  assert(!fs.existsSync(userExt), 'project install wrote user extension');
  uninstallPiSystemPrompt({ scope: 'project', dir: piProject, agentDir: piAgent, backup: false });
  assert(!fs.existsSync(projectExt), 'project extension not removed');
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
  const cliArtifact = makeArtifact(path.join(TMP, 'cli-artifacts'), 'cli-output.log', 'CLI worker completed with reproducible evidence.\n');
  fs.writeFileSync(resultFile, JSON.stringify({
    workerId: tid,
    summary: `CLI worker completed with reproducible evidence.\nevidence:cli-output.log\nartifact:${cliArtifact.path} sha256:${cliArtifact.sha256}`,
    evidence: ['cli-output.log'],
    artifacts: [cliArtifact],
  }));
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
await t('CLI team run launches the external executor and reports a structured failure when the binary is absent', () => {
  const cliHome = path.join(TMP, 'cli-run-home');
  fs.mkdirSync(cliHome, { recursive: true });
  const env = { HOME: cliHome, USERPROFILE: cliHome, XDG_CONFIG_HOME: path.join(cliHome, '.config'), APPDATA: path.join(cliHome, 'AppData'), HERMES_HOME: path.join(cliHome, '.hermes'), DSH_HOME: path.join(cliHome, '.dsh') };
  const root = path.join(cliHome, '.purge');
  let r = run([CLI, 'team', 'open', 'External CLI failure path', '--preset', 'general', '--adapter', 'claude', '--root', root], env);
  eq(r.status, 0, r.stderr);
  const open = JSON.parse(r.stdout);
  r = run([CLI, 'team', 'dispatch', open.rootId, '--json', JSON.stringify({ assignments: [{ key: 'worker', prompt: 'Run external task', acceptance: ['result recorded'], executor: 'claude' }] }), '--root', root], env);
  eq(r.status, 0, r.stderr);
  const tid = JSON.parse(r.stdout).tasks[0].id;
  r = run([CLI, 'team', 'run', tid, '--executor', 'claude', '--root', root], { ...env, CLAUDE_BIN: path.join(TMP, 'missing-claude-binary') });
  eq(r.status, 1, 'team run should exit 1 on failed executor');
  const out = JSON.parse(r.stdout);
  eq(out.ok, false); eq(out.task.status, 'failed'); assert(String(out.run.error).includes('failed to start'));
  assert(out.task.error.includes('failed to start'), 'task failure did not record executor error');
  r = run([CLI, 'team', 'status', open.rootId, '--root', root], env);
  eq(r.status, 0, r.stderr);
  assert(JSON.parse(r.stdout).counts.failed === 1, 'failed worker count missing');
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

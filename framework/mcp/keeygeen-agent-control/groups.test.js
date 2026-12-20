import test from 'node:test';
import assert from 'node:assert/strict';
import { GroupCoordinator, MODE_BACKENDS } from './groups.js';

function fixture() {
  const calls = [], snapshots = [];
  const adapters = Object.fromEntries(['keeygeen-ctf', 'pentestgpt', 'pentestagent'].map(backend => [backend, {
    async submit(input) { calls.push({ op: 'submit', backend, input }); return { backend, taskId: `${backend}-${calls.length}`, state: backend === 'pentestgpt' ? 'pending_approval' : 'running' }; },
    async status(handle) { calls.push({ op: 'status', backend, handle }); return { handle, state: handle.state, terminal: false, task: { id: handle.taskId, status: handle.state, thoughts: 'private', result: 'r'.repeat(8000) } }; },
    async stop(handle) { calls.push({ op: 'stop', backend, handle }); return { taskId: handle.taskId, requested: true, confirmed: false, state: 'stop-requested' }; },
  }]));
  let now = 1000;
  const coordinator = new GroupCoordinator({ adapters, now: () => ++now, save: async snapshot => snapshots.push(snapshot) });
  return { calls, adapters, snapshots, coordinator };
}
const assigned = { backend: 'pentestagent', name: 'explicit assignment', description: 'Inspect the fixture.', target: 'lab.test', prompt: 'Return evidence.', requestId: 'request-1' };

test('duo dispatch uses only explicitly selected backend and saves placeholder before submit', async () => {
  const f = fixture(), record = { engine: 'dsh' };
  const original = f.adapters.pentestagent.submit;
  f.adapters.pentestagent.submit = async input => { assert.equal(f.snapshots[0].groups.runs[0].status, 'submitting'); assert.equal(f.snapshots[0].groups.runs[0].handle, null); return original(input); };
  const run = await f.coordinator.dispatch(record, assigned);
  assert.equal(f.calls.length, 1); assert.equal(f.calls[0].backend, 'pentestagent'); assert.equal(f.calls[0].input.prompt, 'Inspect the fixture.\n\nReturn evidence.');
  assert.equal(run.handle.taskId, 'pentestagent-1'); assert.equal(record.groups.runs.length, 1);
  run.handle.taskId = 'caller mutation'; assert.equal(record.groups.runs[0].handle.taskId, 'pentestagent-1');
  await assert.rejects(f.coordinator.dispatch(record, { ...assigned, backend: 'keeygeen-ctf' }), { code: 'BACKEND_NOT_ALLOWED' });
});
test('duo preserves pending approval without any approve call', async () => {
  const f = fixture(), record = {};
  const run = await f.coordinator.dispatch(record, { ...assigned, backend: 'pentestgpt' });
  assert.equal(run.status, 'pending_approval'); assert.equal(run.approvalRequired, true); assert.equal(run.terminal, false);
  assert.equal((await f.coordinator.status(record)).status, 'pending_approval'); assert.ok(f.calls.every(call => call.op !== 'approve'));
});
test('duplicate requestId is idempotent even concurrently; changed assignment conflicts', async () => {
  const f = fixture(), record = {};
  const [a, b] = await Promise.all([f.coordinator.dispatch(record, assigned), f.coordinator.dispatch(record, assigned)]);
  assert.equal(a.runId, b.runId); assert.equal(f.calls.filter(c => c.op === 'submit').length, 1);
  await assert.rejects(f.coordinator.dispatch(record, { ...assigned, description: 'different' }), { code: 'REQUEST_ID_CONFLICT' });
});
test('unknown mutation outcome prevents duplicate or alternate pending dispatch and is never retried', async () => {
  const f = fixture(), record = {}; let calls = 0;
  f.adapters.pentestagent.submit = async () => { calls++; throw Object.assign(new Error('timeout'), { code: 'TIMEOUT', mutationOutcome: 'unknown' }); };
  const a = await f.coordinator.dispatch(record, { ...assigned, requestId: undefined });
  assert.equal(a.status, 'submission-unknown'); assert.equal(a.terminal, false);
  const b = await f.coordinator.dispatch(record, { ...assigned, requestId: undefined }); assert.equal(a.runId, b.runId);
  await assert.rejects(f.coordinator.dispatch(record, { ...assigned, requestId: 'other', description: 'other assignment' }), { code: 'BACKEND_BUSY' });
  await f.coordinator.status(record); assert.equal(calls, 1);
});
test('trio sends exact original mission to all three without planner subtasks', async () => {
  const f = fixture(), record = {}, mission = ' Original goal\nwith evidence requirements. ';
  const result = await f.coordinator.launchAutonomous(record, { mission, target: 'http://127.0.0.1:9999', category: 'misc' });
  assert.deepEqual(new Set(f.calls.map(c => c.backend)), new Set(MODE_BACKENDS.trio));
  assert.ok(f.calls.every(c => c.input.prompt === mission)); assert.equal(record.groups.missions[0].mission, mission);
  assert.equal(result.runs.length, 3); assert.equal(result.runs.find(r => r.backend === 'pentestgpt').approvalRequired, true);
  const again = await f.coordinator.launchAutonomous(record, { mission, target: 'http://127.0.0.1:9999', category: 'Misc' });
  assert.equal(again.missionId, result.missionId); assert.equal(f.calls.filter(c => c.op === 'submit').length, 3);
});
test('long trio mission is preserved for KeeYGeeN while each constrained CLI fails independently', async () => {
  const f = fixture(), record = {}, mission = 'x'.repeat(1000);
  const result = await f.coordinator.launchAutonomous(record, { mission, target: 'lab' });
  assert.equal(f.calls.length, 1); assert.equal(f.calls[0].backend, 'keeygeen-ctf'); assert.equal(f.calls[0].input.prompt.length, 1000);
  assert.equal(record.groups.missions[0].mission, mission);
  for (const r of result.runs.filter(r => r.backend !== 'keeygeen-ctf')) { assert.equal(r.status, 'failed'); assert.equal(r.errorCode, 'INVALID_INPUT'); }
  assert.equal(result.runs.find(r => r.backend === 'keeygeen-ctf').terminal, false);
});
test('partial trio failure retains successful handles without rollback or retry', async () => {
  const f = fixture(), record = {}; let attempts = 0;
  f.adapters.pentestagent.submit = async () => { attempts++; throw Object.assign(new Error('503'), { code: 'HTTP_ERROR', mutationOutcome: 'unknown' }); };
  const result = await f.coordinator.launchAutonomous(record, { mission: 'goal', target: 'lab' });
  assert.equal(result.status, 'submission-unknown'); assert.equal(result.runs.length, 3);
  assert.equal(record.groups.runs.filter(run => run.handle).length, 2); assert.equal(f.calls.filter(c => c.op === 'stop').length, 0);
  await f.coordinator.status(record); assert.equal(attempts, 1);
});
test('failed pre-submit persistence makes no backend calls', async () => {
  const f = fixture(), coordinator = new GroupCoordinator({ adapters: f.adapters, save: async () => { throw Error('disk'); } });
  const record = {}; await assert.rejects(coordinator.dispatch(record, assigned), { code: 'PERSISTENCE_ERROR' }); assert.equal(f.calls.length, 0);
  await assert.rejects(coordinator.launchAutonomous({}, { mission: 'goal', target: 'lab' }), { code: 'PERSISTENCE_ERROR' }); assert.equal(f.calls.length, 0);
});
test('post-submit persistence failure retains receipt and warns against resubmission', async () => {
  const f = fixture(); let saves = 0; const record = {};
  const coordinator = new GroupCoordinator({ adapters: f.adapters, save: async () => { if (++saves > 1) throw Error('disk'); } });
  await assert.rejects(coordinator.dispatch(record, assigned), error => error.code === 'PERSISTENCE_ERROR' && error.mutationOutcome === 'unknown' && error.receipt.handle.taskId === 'pentestagent-1');
  assert.ok(record.groups.runs[0].handle); assert.equal(f.calls.filter(c => c.op === 'submit').length, 1);
});
test('status bounds task summary and preserves last-known state on independent read errors', async () => {
  const f = fixture(), record = {}; await f.coordinator.launchAutonomous(record, { mission: 'goal', target: 'lab' });
  f.adapters.pentestgpt.status = async () => { throw Error('offline'); };
  const result = await f.coordinator.status(record);
  const gpt = result.runs.find(r => r.backend === 'pentestgpt'); assert.equal(gpt.status, 'pending_approval'); assert.equal(gpt.error, 'offline'); assert.equal(gpt.terminal, false);
  const agent = result.runs.find(r => r.backend === 'pentestagent'); assert.equal(agent.summary.thoughts, undefined); assert.equal(agent.summary.result.length, 1500);
});
test('scoped stop uses only this record and retains independent errors', async () => {
  const f = fixture(), first = {}, other = {};
  const run = await f.coordinator.dispatch(first, assigned); const unrelated = await f.coordinator.dispatch(other, { ...assigned, requestId: 'other' });
  await assert.rejects(f.coordinator.stop(first, unrelated.runId), { code: 'RUN_NOT_FOUND' }); assert.equal(f.calls.filter(c => c.op === 'stop').length, 0);
  let result = await f.coordinator.stop(first, run.runId); assert.equal(result.runs[0].stopRequested, true); assert.equal(result.runs[0].stopConfirmed, false); assert.equal(result.runs[0].terminal, false);
  f.adapters.pentestagent.status = async handle => ({ handle, state: 'stopped', terminal: true, running: false, task: {} });
  result = await f.coordinator.status(first); assert.equal(result.runs[0].stopConfirmed, true); assert.equal(result.terminal, true);
});
test('one failed stop never cancels or hides other members stop outcomes', async () => {
  const f = fixture(), record = {}; await f.coordinator.launchAutonomous(record, { mission: 'goal', target: 'lab' });
  f.adapters.pentestgpt.stop = async () => { throw Object.assign(new Error('cannot stop'), { code: 'HTTP_ERROR' }); };
  const result = await f.coordinator.stop(record);
  assert.equal(result.runs.find(r => r.backend === 'pentestgpt').error, 'cannot stop'); assert.equal(result.runs.find(r => r.backend === 'pentestagent').status, 'stop-requested');
  assert.equal(result.runs.find(r => r.backend === 'keeygeen-ctf').status, 'stop-requested'); assert.equal(result.terminal, false);
});

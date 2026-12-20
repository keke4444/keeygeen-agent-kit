import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMcpInvoker, InvokeError, summarizeRun, MODE_BACKENDS } from './mcp-invoke.js';

const RUN = (runId, backend = 'pentestagent') => ({ runId, backend, name: 'n', target: 't', status: 'running', state: 'running', terminal: false, approvalRequired: false, handle: { taskId: 'T-' + runId }, submittedAt: 1, observedAt: 2 });

function harness({ runs = [] } = {}) {
  const records = { 'session-a': { engine: 'dsh', category: 'misc', groups: { version: 1, runs: runs.map(r => ({ ...r })), missions: [] } } };
  const calls = [];
  const coordinator = {
    adapter: backend => ({
      async submit(input) { calls.push(['adapter.submit', backend, input]); return { workspace: 'local-abc', backend: 'keeygeen', state: 'submitted' }; },
    }),
    async dispatch(record, input) { calls.push(['dispatch', input.backend, input]); const run = RUN('new-' + input.backend, input.backend); record.groups.runs.push(run); return run; },
    async status(record) { calls.push(['status']); return { status: 'running', runs: record.groups.runs.map(r => ({ runId: r.runId })) }; },
    async stop(record, runId) { calls.push(['stop', runId]); for (const run of record.groups.runs) if (runId === undefined || run.runId === runId) { run.status = 'stopped'; run.terminal = true; } return { status: 'stopped', runs: [] }; },
    async launchAutonomous(record, input) { calls.push(['launchAutonomous', input]); for (const b of ['keeygeen-ctf', 'pentestgpt', 'pentestagent']) record.groups.runs.push(RUN('r-' + b, b)); return { missionId: 'm-1', status: 'running' }; },
  };
  const conversation = { async chat(record, message) { calls.push(['chat', message]); return { text: 'real reply', conversationId: 'dsh-x', mode: 'auto', background: false, model: 'm1' }; } };
  const saves = [];
  const invoke = createMcpInvoker({ coordinator, conversation, records, save: async () => { saves.push(1); } });
  return { invoke, calls, records, saves };
}

test('all five modes are declared', () => {
  assert.deepEqual(Object.keys(MODE_BACKENDS), ['keeygeen', 'pentestgpt', 'pentestagent', 'duo', 'trio']);
});

test('rejects unknown mode, missing scope and missing action', async () => {
  const { invoke } = harness();
  await assert.rejects(() => invoke({ mode: 'solo', scopeId: 'session-a', action: 'status' }), /mode must be one of/);
  await assert.rejects(() => invoke({ mode: 'trio', action: 'status' }), /scopeId is required/);
  await assert.rejects(() => invoke({ mode: 'trio', scopeId: 'session-a' }), /action is required/);
});

test('an unknown session never gets an invented record', async () => {
  const { invoke, records } = harness();
  await assert.rejects(() => invoke({ mode: 'duo', scopeId: 'session-missing', action: 'status' }), /No Host record for this session/);
  assert.equal(records['session-missing'], undefined);
});

test('keeygeen mode asks the real conversation', async () => {
  const { invoke, calls } = harness();
  const reply = await invoke({ mode: 'keeygeen', scopeId: 'session-a', action: 'ask', message: '你好' });
  assert.equal(reply.reply, 'real reply');
  assert.deepEqual(calls[0], ['chat', '你好']);
});

test('pentestgpt mode dispatches exactly one worker with the whole prompt', async () => {
  const { invoke, calls } = harness();
  const result = await invoke({ mode: 'pentestgpt', scopeId: 'session-a', action: 'dispatch', prompt: 'assess the login flow', target: 'https://t.example' });
  assert.equal(result.runs.length, 1);
  assert.equal(result.runs[0].backend, 'pentestgpt');
  assert.equal(calls[0][1], 'pentestgpt');
  assert.equal(calls[0][2].description, 'assess the login flow');
  assert.equal(calls[0][2].target, 'https://t.example');
});

test('pentestagent mode dispatches only pentestagent', async () => {
  const { invoke, calls } = harness();
  await invoke({ mode: 'pentestagent', scopeId: 'session-a', action: 'dispatch', prompt: 'p', target: 't' });
  assert.equal(calls.filter(c => c[0] === 'dispatch').length, 1);
  assert.equal(calls[0][1], 'pentestagent');
});

test('duo mode dispatches both workers and no keeygeen', async () => {
  const { invoke, calls } = harness();
  const result = await invoke({ mode: 'duo', scopeId: 'session-a', action: 'dispatch', prompt: 'p', target: 't', requestId: 'req1' });
  const backends = calls.filter(c => c[0] === 'dispatch').map(c => c[1]);
  assert.deepEqual(backends.sort(), ['pentestagent', 'pentestgpt']);
  assert.equal(result.runs.length, 2);
});

test('trio mode keeps the complete mission for every worker', async () => {
  const { invoke, calls } = harness();
  const mission = '对 https://victim.example/login 做完整评估，先指纹再验证越权，不要爆破';
  const result = await invoke({ mode: 'trio', scopeId: 'session-a', action: 'dispatch', prompt: mission });
  assert.equal(calls[0][0], 'launchAutonomous');
  assert.equal(calls[0][1].mission, mission);
  assert.equal(calls[0][1].target, 'https://victim.example/login');
  assert.equal(result.missionId, 'm-1');
});

test('trio derives an IP target when no URL is present', async () => {
  const { invoke, calls } = harness();
  await invoke({ mode: 'trio', scopeId: 'session-a', action: 'dispatch', prompt: '打 10.0.0.5 的 8080' });
  assert.equal(calls[0][1].target, '10.0.0.5');
});

test('dispatch validates the prompt before touching a backend', async () => {
  const { invoke, calls } = harness();
  await assert.rejects(() => invoke({ mode: 'pentestgpt', scopeId: 'session-a', action: 'dispatch', target: 't' }), /prompt is required/);
  assert.deepEqual(calls, []);
});

test('dispatch falls back to the prompt when no target is given', async () => {
  const { invoke, calls } = harness();
  await invoke({ mode: 'pentestgpt', scopeId: 'session-a', action: 'dispatch', prompt: 'https://t.example/login needs review' });
  assert.equal(calls[0][2].target, 'https://t.example/login needs review');
});

test('status filters runs to the requested mode', async () => {
  const { invoke } = harness({ runs: [RUN('r1', 'pentestgpt'), RUN('r2', 'keeygeen-ctf')] });
  const view = await invoke({ mode: 'pentestgpt', scopeId: 'session-a', action: 'status' });
  assert.deepEqual(view.runs.map(r => r.runId), ['r1']);
});

test('a runId from another mode fails closed', async () => {
  const { invoke } = harness({ runs: [RUN('r1', 'keeygeen-ctf')] });
  await assert.rejects(() => invoke({ mode: 'pentestgpt', scopeId: 'session-a', action: 'status', runId: 'r1' }), /does not belong to mode pentestgpt/);
});

test('result reports a timeout without claiming completion', async () => {
  const { invoke } = harness({ runs: [RUN('r1')] });
  const result = await invoke({ mode: 'pentestagent', scopeId: 'session-a', action: 'result', waitSeconds: 0 });
  assert.equal(result.timedOut, true);
  assert.equal(result.runs[0].terminal, false);
});

test('stop only touches runs of the requested mode', async () => {
  const { invoke, calls } = harness({ runs: [RUN('r1', 'pentestgpt'), RUN('r2', 'pentestagent')] });
  await invoke({ mode: 'pentestgpt', scopeId: 'session-a', action: 'stop' });
  assert.deepEqual(calls.filter(c => c[0] === 'stop'), [['stop', 'r1']]);
});

test('every mode requires its own prompt text', async () => {
  const { invoke } = harness();
  for (const mode of ['keeygeen', 'pentestgpt', 'pentestagent', 'duo', 'trio']) {
    await assert.rejects(() => invoke({ mode, scopeId: 'session-a', action: 'ask', message: '   ' }), /message is required/);
  }
});

test('summarizeRun keeps evidence fields and never invents a task id', () => {
  const summary = summarizeRun(RUN('r9', 'pentestgpt'));
  assert.equal(summary.runId, 'r9');
  assert.equal(summary.taskId, 'T-r9');
  assert.equal(summarizeRun({ ...RUN('r8'), handle: null }).taskId, null);
});

test('InvokeError carries a stable code', () => {
  const error = new InvokeError('SCOPE_NOT_FOUND', 'x');
  assert.equal(error.code, 'SCOPE_NOT_FOUND');
  assert.equal(error.name, 'InvokeError');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { waitForLocalResult } from './results.js';

const receipt = { backend: 'keeygeen', workspace: 'local-test', category: 'Misc', challenge: 'test', taskId: null };
const id = 'local-test:Misc:test';
const handle = { ...receipt, taskId: id };
const event = (seq, payload, taskId = id) => ({ seq, task_id: taskId, payload });
const page = (events, cursor, has_more = false) => ({ events, cursor, has_more });
const state = (s, task = {}, h = handle) => ({ state: s, task, handle: h, terminal: ['completed', 'failed', 'stopped', 'rejected', 'done'].includes(s) });
async function collect(adapter, h = receipt, options = {}) { const out = []; for await (const item of waitForLocalResult(adapter, h, { intervalMs: 0, ...options })) out.push(item); return out; }

test('waits for task registration and uses only exact ID resolved by status for timeline', async () => {
  let statuses = 0; const requests = [];
  const adapter = {
    async status(h) { statuses++; return statuses === 1 ? state('awaiting-registration', null, receipt) : state('completed', { result: 'Public answer' }); },
    async request(path) { requests.push(path); return page([], 0); },
  };
  const out = await collect(adapter);
  assert.equal(statuses, 2); assert.equal(requests.length, 1);
  assert.equal(requests[0], `/api/tasks/${encodeURIComponent(id)}/timeline?after=0&limit=500`);
  assert.equal(out.at(-1).kind, 'result'); assert.equal(out.at(-1).text, 'Public answer'); assert.equal(out.at(-1).handle.taskId, id);
});

test('drains every timeline page and run_finished is not an answer', async () => {
  const calls = []; let index = 0;
  const pages = [page([event(1, { stage: 'autonomous step 1: tool inspect', tool: 'inspect', thought: 'PRIVATE THOUGHT', text: 'private live content' })], 1, true), page([event(2, { stage: 'autonomous step 2: stop', thought: 'PRIVATE THOUGHT', conclusion: 'Verified public conclusion', observation: 'Evidence' })], 2, true), page([event(3, { stage: 'run_finished', text: '本轮执行已结束' })], 3)];
  const adapter = { status: async () => state('completed'), request: async p => { calls.push(p); return pages[index++]; } };
  const out = await collect(adapter);
  assert.match(calls[1], /after=1&limit=500$/); assert.match(calls[2], /after=2&limit=500$/);
  assert.equal(out.at(-1).text, 'Verified public conclusion');
  const all = JSON.stringify(out); assert.doesNotMatch(all, /PRIVATE THOUGHT|private live content|本轮执行已结束/); assert.match(all, /inspect/);
});

test('continues cursor across polls without repeating previous rows', async () => {
  let s = 0; const after = [];
  const adapter = { status: async () => state(++s === 1 ? 'running' : 'completed'), request: async p => { after.push(p); return s === 1 ? page([event(1, { stage: 'scan', tool: 'tool-a', observation: 'nonfinal' })], 1) : page([event(2, { stage: 'final', observation: 'Final answer' })], 2); } };
  const out = await collect(adapter); assert.equal(out.at(-1).text, 'Final answer'); assert.match(after[1], /after=1&/);
  assert.equal(out.filter(i => i.kind === 'result').length, 1);
});

test('pending approval remains progress and never calls approve or submit', async () => {
  const calls = []; let n = 0;
  const adapter = { status: async () => { calls.push('status'); return { state: ++n < 3 ? 'pending_approval' : 'rejected', handle: { backend: 'pentestgpt', taskId: 'p1' }, terminal: n === 3, task: {}, running: false }; }, submit: () => assert.fail('must not submit'), approve: () => assert.fail('must not approve') };
  const out = await collect(adapter, { backend: 'pentestgpt', taskId: 'p1' });
  assert.equal(out.filter(i => i.kind === 'progress' && i.state === 'pending_approval').length, 1);
  assert.match(out[0].text, /等待人工批准/); assert.equal(out.at(-1).state, 'rejected'); assert.match(out.at(-1).text, /停止或被拒绝/); assert.equal(calls.length, 3);
});

test('CLI final output tail is bounded and structured thought fields are excluded', async () => {
  const h = { backend: 'pentestagent', taskId: 'p1' };
  const adapter = { status: async () => ({ state: 'done', terminal: true, handle: h, task: { output: ['old line', { type: 'reasoning', text: 'SECRET REASONING' }, { text: 'public line', thought: 'SECRET THOUGHT' }, 'OK final'] } }) };
  const out = await collect(adapter, h, { maxLogLines: 3 }); const text = out.at(-1).text;
  assert.match(text, /public line/); assert.match(text, /OK final/); assert.doesNotMatch(text, /SECRET|old line/);
  const long = { status: async () => ({ state: 'done', terminal: true, handle: h, task: { output: ['x'.repeat(1000)] } }) };
  const bounded = await collect(long, h, { maxTextChars: 128 }); assert.ok(bounded.at(-1).text.length < 160); assert.match(bounded.at(-1).text, /truncated/);
});

test('completed task with only end marker or thought never fabricates an answer', async () => {
  const adapter = { status: async () => state('completed', { thought: 'SECRET' }), request: async () => page([event(1, { stage: 'final', thought: 'SECRET' }), event(2, { stage: 'run_finished', text: '本轮执行已结束' })], 2) };
  const out = await collect(adapter); assert.match(out.at(-1).text, /没有返回可确认的最终回答/); assert.doesNotMatch(out.at(-1).text, /SECRET|本轮执行已结束/);
});

test('failure status and backend error are preserved even when an earlier final exists', async () => {
  const adapter = { status: async () => state('failed', { error: { message: 'not allowlisted', error: 'Provider unavailable', thought: 'SECRET' }, flag: 'flag{candidate}' }), request: async () => page([event(1, { stage: 'result', conclusion: 'Partial output' })], 1) };
  const out = await collect(adapter); assert.match(out.at(-1).text, /执行失败/); assert.match(out.at(-1).text, /Provider unavailable/); assert.match(out.at(-1).text, /flag\{candidate\}/); assert.doesNotMatch(JSON.stringify(out), /SECRET/);
});

test('pre-aborted signal makes no calls and throws cancellation reason', async () => {
  const c = new AbortController(), reason = new Error('cancelled by user'); c.abort(reason);
  await assert.rejects(collect({ status: async () => assert.fail('must not read') }, receipt, { signal: c.signal }), e => e === reason);
});

test('abort during polling delay throws and does not cancel or resubmit backend implicitly', async () => {
  const c = new AbortController(), reason = new Error('stop waiting'); let count = 0;
  const a = { status: async () => { count++; return { state: 'running', terminal: false, handle: { backend: 'pentestagent', taskId: 't' }, task: {} }; }, stop: () => assert.fail('explicit stop belongs to caller'), submit: () => assert.fail('must not submit') };
  const g = waitForLocalResult(a, { backend: 'pentestagent', taskId: 't' }, { signal: c.signal, intervalMs: 10000 });
  assert.equal((await g.next()).value.kind, 'progress'); const pending = g.next(); c.abort(reason);
  await assert.rejects(pending, e => e === reason); assert.equal(count, 1);
});

test('timeout preserves actual last running state and does not report completion', async () => {
  let n = 0, calls = 0;
  const a = { status: async () => { calls++; return { state: 'running', terminal: false, handle: { backend: 'pentestagent', taskId: 'p' }, task: {} }; } };
  await assert.rejects(collect(a, { backend: 'pentestagent', taskId: 'p' }, { maxMs: 3, now: () => n++ }), e => e.code === 'RESULT_TIMEOUT' && e.lastKnown.state === 'running' && e.taskMayStillBeRunning === true);
  assert.equal(calls, 1);
});

test('status and timeline errors propagate rather than silently marking success', async () => {
  const failure = Object.assign(new Error('backend disconnected'), { code: 'NETWORK_ERROR' });
  await assert.rejects(collect({ status: async () => { throw failure; } }), e => e === failure);
  await assert.rejects(collect({ status: async () => state('completed'), request: async () => { throw failure; } }), e => e === failure);
});

test('abort between terminal progress and final result never publishes a result', async () => {
  const c = new AbortController(), reason = new Error('cancel before final');
  const h = { backend: 'pentestagent', taskId: 'p' };
  const g = waitForLocalResult({ status: async () => ({ state: 'done', terminal: true, handle: h, task: { result: 'answer' } }) }, h, { signal: c.signal });
  assert.equal((await g.next()).value.kind, 'progress'); c.abort(reason); await assert.rejects(g.next(), e => e === reason);
});

test('resolved handle cannot change workspace or previously correlated task ID', async () => {
  await assert.rejects(collect({ status: async () => state('running', {}, { ...handle, workspace: 'local-other' }) }), e => e.code === 'TASK_IDENTITY_CHANGED');
  await assert.rejects(collect({ status: async () => state('running', {}, { ...handle, taskId: 'other' }) }, handle), e => e.code === 'TASK_IDENTITY_CHANGED');
});

test('malformed paging and foreign task identity fail closed', async () => {
  const a = p => ({ status: async () => state('completed'), request: async () => p });
  await assert.rejects(collect(a(page([], 0, true))), e => e.code === 'INVALID_RESPONSE');
  await assert.rejects(collect(a(page([event(1, { stage: 'final', conclusion: 'wrong task' }, 'other')], 1))), e => e.code === 'TASK_IDENTITY_CHANGED');
  await assert.rejects(collect(a(page([event(2, { stage: 'final', conclusion: 'answer' })], 1))), e => e.code === 'INVALID_RESPONSE');
});

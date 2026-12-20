import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveExecutionRoute as route } from './route.js';

const normal = { provider: 'yun', model: 'deepseek-v4.1-flash' };

test('switch back to DSH restores saved route from persisted local header', () => {
  assert.deepEqual(route({ selected: { provider: 'keeygeen-local-agent', model: 'keeygeen-ctf' }, engine: 'dsh', presetId: 'keeygeen-ctf', lastDshModel: normal, defaultModel: normal }).route, normal);
});

test('local route preserves original DSH selection across subsequent turns', () => {
  const r = route({ selected: { provider: 'keeygeen-local-agent', model: 'keeygeen-ctf' }, engine: 'local', presetId: 'keeygeen-ctf', lastDshModel: normal, defaultModel: normal });
  assert.deepEqual(r.lastDshModel, normal);
  assert.equal(r.route.provider, 'keeygeen-local-agent');
});

test('DSH selected model changes are retained', () => {
  const selected = { provider: 'other', model: 'new', maxTokens: 900 };
  assert.deepEqual(route({ selected, engine: 'dsh', presetId: 'keeygeen-ctf', defaultModel: normal }).route, selected);
});

test('the pentest preset always keeps the real DSH model', () => {
  const local = { provider: 'keeygeen-local-agent', model: 'keeygeen-pentest' };
  const r = route({ selected: local, engine: 'local', presetId: 'keeygeen-pentest', lastDshModel: normal, defaultModel: normal });
  assert.deepEqual(r.route, normal);
  assert.equal(r.pentest, true);
  assert.deepEqual(r.lastDshModel, normal);
});

test('the pentest preset never takes an in-process local route', () => {
  const r = route({ selected: normal, engine: 'local', presetId: 'keeygeen-pentest', lastDshModel: normal, defaultModel: normal });
  assert.equal(r.route.provider, 'yun');
  assert.equal(r.route.model, 'deepseek-v4.1-flash');
});

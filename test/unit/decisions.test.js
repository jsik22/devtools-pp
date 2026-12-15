import test from 'node:test';
import assert from 'node:assert/strict';
import { createDecisions } from '../../extension/panel/crawl/decisions.js';

const fakeStorage = (data = {}) => ({
  data,
  get: async (key) => (key in data ? { [key]: structuredClone(data[key]) } : {}),
  set: async (items) => { Object.assign(data, structuredClone(items)); },
});

test('결정을 사이트별로 적고, 한 번만 쓰는 허락은 한 번만 쓴다', async () => {
  const storage = fakeStorage();
  const d = createDecisions({ storage, origin: 'https://h.io' });
  await d.load();
  await d.set('k1', 'send', true);
  assert.equal(d.get('k1'), 'send');
  assert.deepEqual(Object.keys(storage.data), ['decisions:https://h.io']);
  assert.equal(storage.data['decisions:https://h.io'].k1.d, 'send');
  assert.equal(typeof storage.data['decisions:https://h.io'].k1.t, 'number');
  d.allowOnce('k2');
  assert.equal(d.get('k2'), 'send');
  assert.equal(d.get('k2'), undefined);
  await d.set('k3', 'drop', false);
  assert.equal(d.get('k3'), 'drop');
  assert.equal(storage.data['decisions:https://h.io'].k3, undefined);
  await d.remove('k1');
  assert.equal(d.get('k1'), undefined);
  assert.equal(storage.data['decisions:https://h.io'].k1, undefined);
});

test('적어 둔 결정은 다음에 다시 읽힌다. 다른 사이트의 것은 보지 않는다', async () => {
  const storage = fakeStorage();
  const a = createDecisions({ storage, origin: 'https://h.io' });
  await a.load();
  await a.set('k1', 'send', true);
  await a.set('k2', 'drop', true);
  await a.set('k3', 'drop', false);
  const b = createDecisions({ storage, origin: 'https://h.io' });
  assert.equal(b.get('k1'), undefined);                  // 읽기 전
  await b.load();
  assert.deepEqual([b.get('k1'), b.get('k2'), b.get('k3')], ['send', 'drop', undefined]);
  assert.deepEqual(b.list().map((x) => [x.key, x.d]).sort(), [['k1', 'send'], ['k2', 'drop']]);
  const other = createDecisions({ storage, origin: 'https://other.io' });
  await other.load();
  assert.deepEqual([other.get('k1'), other.list()], [undefined, []]);
});

test('이번 Crawl 에만 쓰는 결정은 끝나면 잊는다', async () => {
  const d = createDecisions({ storage: fakeStorage(), origin: 'https://h.io' });
  await d.load();
  await d.set('k1', 'drop', false);
  await d.set('k2', 'send', true);
  d.allowOnce('k3');
  d.endRun();
  assert.deepEqual([d.get('k1'), d.get('k2'), d.get('k3')], [undefined, 'send', undefined]);
});

test('저장소가 망가졌거나 읽히지 않아도 돈다', async (t) => {
  t.mock.method(console, 'warn', () => {});
  for (const bad of ['text', 7, null, [1], { k1: 'send', k2: { d: 'maybe', t: 1 }, k3: { d: 'drop', t: 2 } }]) {
    const d = createDecisions({ storage: fakeStorage({ 'decisions:https://h.io': bad }), origin: 'https://h.io' });
    await d.load();
    assert.equal(d.get('k1'), undefined);
    assert.equal(d.get('k2'), undefined);
  }
  const d = createDecisions({ storage: { get: async () => { throw new Error('no storage'); }, set: async () => { throw new Error('quota'); } }, origin: 'https://h.io' });
  await d.load();
  await d.set('k1', 'send', true);
  assert.equal(d.get('k1'), 'send');                     // 적지 못해도 이번에는 따른다
});

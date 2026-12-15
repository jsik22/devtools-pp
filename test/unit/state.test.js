import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../../extension/panel/state.js';

test('더하면 번호를 매기고 알린다', () => {
  const s = createStore();
  const seen = [];
  s.on('record', (r) => seen.push(r.id));
  const a = s.add({ url: 'a' });
  const b = s.add({ url: 'b' });
  assert.deepEqual([a.id, b.id, seen], [1, 2, [1, 2]]);
  assert.equal(s.get(2).url, 'b');
  assert.deepEqual(s.records.map((r) => r.id), [1, 2]);
});

test('고치면 changed 를 낸다', () => {
  const s = createStore();
  const changed = [];
  s.on('changed', (id) => changed.push(id));
  s.add({ url: 'a', body: null });
  s.patch(1, { body: 'x' });
  assert.equal(s.get(1).body, 'x');
  assert.deepEqual(changed, [1]);
  assert.equal(s.patch(99, { body: 'y' }), undefined);
  assert.deepEqual(changed, [1]);
});

test('버리면 찾을 수 없고 removed 를 낸다', () => {
  const s = createStore();
  let gone = null;
  s.on('removed', (ids) => { gone = ids; });
  s.add({}); s.add({}); s.add({});
  s.remove([1, 3]);
  assert.equal(s.get(1), undefined);
  assert.deepEqual(s.records.map((r) => r.id), [2]);
  assert.deepEqual(gone, [1, 3]);
});

test('비우면 번호는 이어 가고 버린 수는 0 이 된다', () => {
  const s = createStore();
  let cleared = 0;
  s.on('cleared', () => { cleared++; });
  s.add({}); s.dropped = 4;
  s.clear();
  assert.deepEqual([s.records.length, s.dropped, cleared], [0, 0, 1]);
  assert.equal(s.add({}).id, 2);
});

test('듣기를 그만둘 수 있다', () => {
  const s = createStore();
  let n = 0;
  const off = s.on('record', () => { n++; });
  s.add({}); off(); s.add({});
  assert.equal(n, 1);
});

test('듣는 쪽 하나가 던져도 다른 쪽은 불린다', () => {
  const errors = [];
  const s = createStore({ report: (e) => errors.push(e.message) });
  let n = 0;
  s.on('record', () => { throw new Error('boom'); });
  s.on('record', () => { n++; });
  s.add({});
  assert.deepEqual([n, errors], [1, ['boom']]);
});

test('화면 상태를 고치면 ui 를 낸다', () => {
  const s = createStore();
  let n = 0;
  s.on('ui', () => { n++; });
  s.setUi({ view: 'findings', selected: 3 });
  assert.deepEqual([s.ui.view, s.ui.selected, s.ui.search, n], ['findings', 3, '', 1]);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { createVerdicts } from '../../extension/panel/detect/verdicts.js';

function fakeStorage(initial = {}) {
  const data = { ...initial };
  return { data, get: async (key) => ({ [key]: data[key] }), set: async (items) => { Object.assign(data, JSON.parse(JSON.stringify(items))); } };
}

test('정탐·오탐을 적고 읽는다. 저장해 두어 다시 열어도 남는다', async () => {
  const storage = fakeStorage();
  const v = createVerdicts({ storage });
  await v.load();
  assert.equal(v.get('rrn GET h.io /a'), '');
  await v.set('rrn GET h.io /a', 'fp');
  await v.set('phone GET h.io /a', 'tp');
  assert.deepEqual([v.get('rrn GET h.io /a'), v.get('phone GET h.io /a'), v.isFalse('rrn GET h.io /a'), v.isFalse('phone GET h.io /a')], ['fp', 'tp', true, false]);
  const again = createVerdicts({ storage });
  await again.load();
  assert.equal(again.get('rrn GET h.io /a'), 'fp');
});

test('판정을 거두면 지워진다. 바뀔 때마다 version 이 오른다', async () => {
  const storage = fakeStorage();
  const v = createVerdicts({ storage });
  await v.set('k', 'fp');
  const before = v.version;
  await v.set('k', '');
  assert.deepEqual([v.get('k'), v.version > before, storage.data.verdicts], ['', true, {}]);
});

test('깨진 저장값은 버린다. 저장이 실패해도 던지지 않는다', async () => {
  const v = createVerdicts({ storage: fakeStorage({ verdicts: { a: { v: 'fp', t: 1 }, b: { v: 'weird' }, c: null } }) });
  await v.load();
  assert.deepEqual([v.get('a'), v.get('b'), v.get('c')], ['fp', '', '']);
  const broken = createVerdicts({ storage: { get: async () => { throw new Error('x'); }, set: async () => { throw new Error('x'); } } });
  await broken.load();
  await broken.set('k', 'tp');
  assert.equal(broken.get('k'), 'tp');
});

test('해당 없음(na): 맞게 잡았지만 문제는 아닌 것. 오탐과 함께 목록에서 빼 두는 쪽(isMuted)이고, 오탐(isFalse)은 아니다', async () => {
  const storage = fakeStorage();
  const v = createVerdicts({ storage });
  await v.set('phone GET h.io /', 'na');
  await v.set('rrn GET h.io /a', 'fp');
  await v.set('email GET h.io /a', 'tp');
  assert.deepEqual(['phone GET h.io /', 'rrn GET h.io /a', 'email GET h.io /a', 'none'].map((k) => [v.get(k), v.isMuted(k), v.isFalse(k)]),
    [['na', true, false], ['fp', true, true], ['tp', false, false], ['', false, false]]);
  const again = createVerdicts({ storage });
  await again.load();
  assert.equal(again.get('phone GET h.io /'), 'na');
});

test('창이 둘이어도 서로의 판정을 지우지 않는다: 적기 전에 저장된 것을 다시 읽어 합친다', async () => {
  const storage = fakeStorage();
  const a = createVerdicts({ storage });
  const b = createVerdicts({ storage });
  await a.load(); await b.load();
  await a.set('k1', 'tp');
  await b.set('k2', 'na');
  assert.deepEqual(Object.fromEntries(Object.entries(storage.data.verdicts).map(([k, v]) => [k, v.v])), { k1: 'tp', k2: 'na' });
  assert.equal(b.get('k1'), 'tp');
  await a.set('k2', '');           // 다른 창이 적은 것도 거둘 수 있다
  assert.deepEqual(Object.keys(storage.data.verdicts), ['k1']);
});

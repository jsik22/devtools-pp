import test from 'node:test';
import assert from 'node:assert/strict';
import { createRunner } from '../../extension/panel/detect/runner.js';
import { startDetection } from '../../extension/panel/detection.js';
import { createStore } from '../../extension/panel/state.js';
import { scanRecord } from '../../extension/panel/detect/scan.js';

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (test_, ms = 1000) => { const t0 = Date.now(); while (!test_() && Date.now() - t0 < ms) await tick(2); };

// 가짜 워커. answer(message) 가 돌려준 것을 다음 틱에 답한다. undefined 면 답하지 않는다.
function fakeWorkers(answer) {
  const state = { made: 0, terminated: 0, got: [] };
  state.make = () => {
    state.made++;
    const worker = {
      onmessage: null,
      onerror: null,
      dead: false,
      postMessage(message) {
        state.got.push(message);
        setTimeout(() => {
          if (worker.dead) return;
          const out = answer(message, worker);
          if (out !== undefined) worker.onmessage({ data: out });
        }, 0);
      },
      terminate() { worker.dead = true; state.terminated++; },
    };
    return worker;
  };
  return state;
}

test('차례대로 보내고 답을 돌려준다', async () => {
  const results = [];
  const workers = fakeWorkers((m) => ({ id: m.id, hits: [{ rule: 'x' }], pii: [] }));
  const runner = createRunner({ makeWorker: workers.make, onResult: (r) => results.push(r) });
  for (const id of [1, 2, 3]) runner.scan({ id, url: 'https://h.io/' + id, body: 'b', note: '탐지에 쓰지 않는 칸' }, { firstParty: 'h.io' });
  assert.equal(runner.pending, 3);
  await until(() => results.length === 3);
  assert.deepEqual(results.map((r) => r.id), [1, 2, 3]);
  assert.deepEqual([workers.made, workers.got.length, runner.pending], [1, 3, 0]);
  assert.deepEqual([workers.got[0].record.url, workers.got[0].record.note, workers.got[0].opts], ['https://h.io/1', undefined, { firstParty: 'h.io' }]);
});

test('답이 없으면 워커를 갈고 다음 것을 이어 간다', async () => {
  const results = [];
  const workers = fakeWorkers((m) => (m.id === 2 ? undefined : { id: m.id, hits: [] }));
  const runner = createRunner({ makeWorker: workers.make, onResult: (r) => results.push(r), timeoutMs: 20 });
  for (const id of [1, 2, 3]) runner.scan({ id });
  await until(() => results.length === 3);
  assert.deepEqual(results.map((r) => [r.id, r.error || 'ok']), [[1, 'ok'], [2, 'timeout'], [3, 'ok']]);
  assert.deepEqual(results[1], { id: 2, hits: [], error: 'timeout' });
  assert.equal(workers.made, 2); assert.equal(workers.terminated, 1);
});

test('워커가 오류를 내도 멈추지 않는다', async () => {
  const results = [];
  const workers = fakeWorkers((m, worker) => { if (m.id === 1) { worker.onerror({ message: 'boom' }); return undefined; } return { id: m.id, hits: [] }; });
  const runner = createRunner({ makeWorker: workers.make, onResult: (r) => results.push(r) });
  runner.scan({ id: 1 }); runner.scan({ id: 2 });
  await until(() => results.length === 2);
  assert.deepEqual(results.map((r) => [r.id, r.error || 'ok']), [[1, 'worker'], [2, 'ok']]);
});

test('듣는 쪽이 던지거나, 늦은 답이 와도 이어 간다. 치우면 더 보내지 않는다', async () => {
  const results = [];
  const workers = fakeWorkers((m) => ({ id: m.id, hits: [] }));
  const runner = createRunner({ makeWorker: workers.make, onResult: (r) => { results.push(r.id); if (r.id === 1) throw new Error('listener'); }, report() {} });
  runner.scan({ id: 1 }); runner.scan({ id: 2 });
  await until(() => results.length === 2);
  assert.deepEqual(results, [1, 2]);
  runner.scan({ id: 3 }); runner.dispose(); runner.scan({ id: 4 });
  await tick(10);
  assert.deepEqual([results, runner.pending, workers.terminated], [[1, 2], 0, 1]);
});

// ── 연결: 저장소의 기록을 훑고, 발견과 화면 대조로 잇는다 ──
function setup({ screenText = '김철수 총무과 010-****-5678', page = 'https://h.io/member/view.do' } = {}) {
  const store = createStore({ report: (e) => { throw e; } });
  const state = { reads: 0, changes: 0, page, screenText };
  // 워커 대신 같은 일을 그 자리에서 하는 실행기
  const makeRunner = (onResult) => ({
    scan(record, opts) { setTimeout(() => onResult({ id: record.id, ...scanRecord(record, opts) }), 0); },
    dispose() {},
  });
  const detection = startDetection({
    store,
    makeRunner,
    readScreen: (done) => { state.reads++; done(state.screenText); },
    getPage: () => state.page,
    onChange: () => { state.changes++; },
    delayMs: 5,
  });
  const add = (fields) => store.add({ method: 'GET', url: 'https://h.io/api/member/7', host: 'h.io', template: 'GET h.io /api/member/{n}', inScope: true, page: state.page,
    reqHeaders: [], resHeaders: [['Cache-Control', 'no-store']], reqBody: null, status: 200, mime: 'application/json', type: 'xhr', body: null, bodyState: 'pending', hits: [], ...fields });
  const rules = () => detection.findings.list().groups.flatMap((g) => g.findings).map((f) => [f.rule, f.tag?.text || '']);
  return { store, state, detection, add, rules };
}
const MEMBER = JSON.stringify({ name: '김철수', mobile: '010-1234-5678', rrn: '900101-1234568', role: 'ADMIN' });

test('본문이 온 기록을 훑어 발견에 넣고, 화면을 읽어 견준다', async () => {
  const { store, state, add, rules } = setup();
  const record = add({});
  await tick(10);
  assert.deepEqual([rules(), state.reads], [[], 0]);                    // 본문을 기다리는 동안에는 훑지 않는다
  store.patch(record.id, { body: MEMBER, bodyState: 'text' });
  await until(() => rules().some((r) => r[1]));
  assert.deepEqual(rules(), [['rrn', 'not on screen'], ['phone', 'masked on screen'], ['name', ''], ['field', ''], ['id', '']]);
  assert.deepEqual(record.hits.map((h) => h.rule), ['rrn', 'phone', 'name', 'id']);
  assert.equal(state.reads, 1);
  assert.ok(state.changes >= 2);
});

test('잇달아 온 기록은 화면을 한 번만 읽는다. 범위 밖 기록은 훑지 않는다', async () => {
  const { state, add, rules } = setup();
  for (let i = 0; i < 5; i++) add({ body: MEMBER, bodyState: 'text' });
  add({ body: MEMBER, bodyState: 'text', inScope: false, light: true, template: 'GET x.io /a', host: 'x.io' });
  await until(() => state.reads > 0);
  await tick(30);
  assert.equal(state.reads, 1);
  assert.deepEqual(rules().find((r) => r[0] === 'phone'), ['phone', 'masked on screen']);
  assert.equal(rules().length, 5);
});

test('다른 화면으로 넘어간 뒤에 읽은 글과는 견주지 않는다', async () => {
  const { state, add, rules } = setup();
  add({ body: MEMBER, bodyState: 'text' });
  state.page = 'https://h.io/other.do';
  await until(() => state.reads > 0);
  await tick(10);
  assert.deepEqual(rules().find((r) => r[0] === 'phone'), ['phone', '']);
});

test('기록을 버리거나 비우면 발견도 빠진다', async () => {
  const { store, add, rules } = setup();
  const a = add({ body: MEMBER, bodyState: 'text' });
  add({ body: '{"email":"lee@example.kr"}', bodyState: 'text', url: 'https://h.io/api/x', template: 'GET h.io /api/x' });
  await until(() => rules().length >= 6);
  store.remove([a.id]);
  assert.deepEqual(rules().map((r) => r[0]), ['email']);
  store.clear();
  assert.deepEqual(rules(), []);
});

test('늦게 온 본문은 다시 훑는다', async () => {
  const { store, add, rules } = setup();
  const record = add({ bodyState: 'missing', early: true });
  await until(() => rules().length === 1);
  store.patch(record.id, { body: '{"email":"lee@example.kr"}', bodyState: 'text', early: false });
  await until(() => rules().length > 1);
  assert.deepEqual(rules().map((r) => r[0]), ['email', 'id']);
});

test('내 규칙이 붙든 기록은 내 규칙 없이 다시 훑어 기본 규칙의 발견을 살리고, 느렸다고 알린다', async () => {
  const results = [];
  const slow = [];
  // 내 규칙이 실린 것에는 답하지 않는다(정규식이 붙든 것)
  const workers = fakeWorkers((message) => (message.opts.custom?.length ? undefined : { id: message.id, hits: [{ rule: 'rrn' }] }));
  const runner = createRunner({ makeWorker: workers.make, onResult: (r) => results.push(r), onSlow: (id) => slow.push(id), timeoutMs: 20 });
  runner.scan({ id: 1, url: 'https://h.io/a' }, { firstParty: 'h.io', custom: [{ id: 'r1', pattern: '(a+)+$' }] });
  runner.scan({ id: 2, url: 'https://h.io/b' }, { firstParty: 'h.io', custom: [] });
  await until(() => results.length === 2);
  assert.deepEqual(results.map((r) => [r.id, r.hits.length, r.error || '']), [[1, 1, ''], [2, 1, '']]);
  assert.deepEqual(slow, [1]);
  assert.deepEqual(workers.got.map((m) => [m.id, m.opts.custom.length]), [[1, 1], [1, 0], [2, 0]]);
  runner.dispose();
});

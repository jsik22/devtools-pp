import test from 'node:test';
import assert from 'node:assert/strict';
import { createReplay } from '../../extension/panel/replay/replay.js';
import { createStore } from '../../extension/panel/state.js';
import { rawRequest } from '../../extension/panel/lib/http.js';

const tick = () => new Promise((resolve) => setImmediate(resolve));
const RECORD = { id: 1, method: 'GET', url: 'https://h.io/api/order/1', httpVersion: 'HTTP/1.1', reqBody: null,
  reqHeaders: [['Accept', '*/*'], ['Cookie', 'sid=abc']], status: 200, body: '{"id":1}' };
const entry = (url, method = 'GET', started = Date.now()) => ({ startedDateTime: new Date(started).toISOString(), request: { url, method } });

// 가짜 탭: fetch 를 시작시키는 글을 받아 두고, 시험이 답(answer)을 주면 다음 물음에 그 답을 돌려준다.
function rig({ busy = () => '', attachFails = false } = {}) {
  const store = createStore();
  store.add({ ...RECORD });
  const r = { store, evals: [], dbgLog: [], answer: null, listeners: new Set(), lost: null, slept: 0 };
  const dbg = {
    attached: false,
    async acquire(user) { r.dbgLog.push(`acquire ${user}`); if (attachFails) throw new Error('Cannot attach'); dbg.attached = true; },
    async release(user) { r.dbgLog.push(`release ${user}`); dbg.attached = false; },
    send(method, params) { r.dbgLog.push(`${method}${params?.requestId ? ` ${params.requestId}` : ''}${params?.headers ? ` ${JSON.stringify(params.headers)}` : ''}`); return Promise.resolve({}); },
    on(fn) { r.listeners.add(fn); return () => r.listeners.delete(fn); },
    onLost(fn) { r.lost = fn; return () => {}; },
  };
  r.fire = (method, params) => Promise.all([...r.listeners].map((fn) => fn(method, params, undefined)));
  r.replay = createReplay({
    store, dbg, busy,
    evalInTab: async (expression) => {
      r.evals.push(expression);
      if (expression.includes('fetch(')) return 'started';
      if (expression.startsWith('delete ')) return true;
      return r.answer;
    },
    sleep: async () => { r.slept += 1; await tick(); },
    timeoutMs: 2000, pollMs: 200,
  });
  return r;
}
const text = (fn = (x) => x) => fn(rawRequest(RECORD).text);

test('평범한 전송: 탭의 fetch 로 보내고, 캡처에 잡힌 기록을 결과로 삼는다. 디버거는 붙이지 않는다', async () => {
  const r = rig();
  const sending = r.replay.send(r.store.get(1), text((x) => x.replace('/order/1', '/order/2')));
  await tick();
  assert.equal(r.replay.of(1).state, 'sending');
  assert.match(r.evals[0], /fetch\("https:\/\/h\.io\/api\/order\/2",/);
  assert.match(r.evals[0], /"credentials":"include"/);
  // 다른 요청은 내 것이 아니다. 주소와 메서드가 같은 첫 요청만 내 것이다
  assert.equal(r.replay.claim(entry('https://h.io/api/other')), false);
  assert.equal(r.replay.claim(entry('https://h.io/api/order/2', 'OPTIONS')), false);
  assert.equal(r.replay.claim(entry('https://h.io/api/order/2')), true);
  r.store.add({ id: null, by: 'replay', url: 'https://h.io/api/order/2', method: 'GET', status: 403 });
  assert.equal(r.replay.claim(entry('https://h.io/api/order/2')), false);
  r.answer = JSON.stringify({ ok: true, status: 403 });
  await sending;
  const run = r.replay.of(1);
  assert.deepEqual([run.state, run.resultId, run.error, r.dbgLog], ['done', 2, '', []]);
  assert.equal(r.store.get(2).replayOf, 1);
});

test('잠긴 헤더를 고쳤으면 그 한 번 동안 디버거를 붙여 맞는 요청만 바꿔 보내고, 끄고 뗀다', async () => {
  const r = rig();
  const sending = r.replay.send(r.store.get(1), text((x) => x.replace('sid=abc', 'sid=other')));
  await tick();
  assert.deepEqual(r.dbgLog.slice(0, 3), ['acquire replay', 'Fetch.enable', 'Network.setBypassServiceWorker']);
  await r.fire('Fetch.requestPaused', { requestId: 'x', request: { url: 'https://h.io/static/a.js', method: 'GET', headers: {} } });
  await r.fire('Fetch.requestPaused', { requestId: 'y', request: { url: 'https://h.io/api/order/1', method: 'GET', headers: { Accept: '*/*', cookie: 'sid=abc' } } });
  await r.fire('Fetch.requestPaused', { requestId: 'z', request: { url: 'https://h.io/api/order/1', method: 'GET', headers: { cookie: 'sid=abc' } } });
  assert.deepEqual(r.dbgLog.slice(3), ['Fetch.continueRequest x', 'Fetch.continueRequest y [{"name":"Accept","value":"*/*"},{"name":"Cookie","value":"sid=other"}]', 'Fetch.continueRequest z']);
  r.replay.claim(entry('https://h.io/api/order/1'));
  r.store.add({ id: null, by: 'replay' });
  r.answer = JSON.stringify({ ok: true, status: 200 });
  await sending;
  assert.deepEqual(r.dbgLog.slice(-3), ['Fetch.disable', 'Network.setBypassServiceWorker', 'release replay']);
  assert.equal(r.replay.of(1).state, 'done');
});

test('답이 오지 않으면 한도에서 그만두고, 붙였던 디버거를 뗀다', async () => {
  const r = rig();
  await r.replay.send(r.store.get(1), text((x) => x.replace('sid=abc', 'sid=other')));
  const run = r.replay.of(1);
  assert.deepEqual([run.state, run.error, r.dbgLog.at(-1), r.slept], ['failed', 'timeout', 'release replay', 10]);
  assert.ok(r.evals.at(-1).startsWith('delete '));
});

test('fetch 가 실패하면 까닭을 적는다. 캡처에 잡힌 것이 있으면 그것을 보인다', async () => {
  const r = rig();
  r.answer = JSON.stringify({ ok: false, error: 'Failed to fetch' });
  await r.replay.send(r.store.get(1), text());
  assert.deepEqual([r.replay.of(1).state, r.replay.of(1).error, r.replay.of(1).resultId], ['failed', 'Failed to fetch', null]);
  const sending = r.replay.send(r.store.get(1), text());
  await tick();
  r.replay.claim(entry('https://h.io/api/order/1'));
  r.store.add({ id: null, by: 'replay', status: 0 });
  await sending;
  assert.deepEqual([r.replay.of(1).state, r.replay.of(1).resultId], ['failed', 2]);
});

test('읽을 수 없는 원문, 바쁜 때(Crawl 중), 붙지 못한 디버거는 보내지 않고 까닭을 적는다', async () => {
  const r = rig();
  await r.replay.send(r.store.get(1), 'not a request');
  assert.deepEqual([r.replay.of(1).state, r.replay.of(1).error, r.evals.length], ['failed', 'parse', 0]);
  const busy = rig({ busy: (locked) => (locked ? '' : 'crawl is running') });
  await busy.replay.send(busy.store.get(1), text());
  assert.deepEqual([busy.replay.of(1).error, busy.evals.length], ['crawl is running', 0]);
  const bad = rig({ attachFails: true });
  await bad.replay.send(bad.store.get(1), text((x) => x.replace('sid=abc', 'sid=other')));
  assert.deepEqual([bad.replay.of(1).state, bad.replay.of(1).error, bad.evals.length], ['failed', 'Cannot attach', 0]);
});

test('보내는 중에는 또 보내지 않는다. 늦게 온 결과는 보낸 요청에만 붙는다', async () => {
  const r = rig();
  r.store.add({ ...RECORD, id: 5, url: 'https://h.io/api/b' });
  const first = r.replay.send(r.store.get(1), text());
  await tick();
  await r.replay.send(r.store.get(5), rawRequest(r.store.get(5)).text);
  assert.equal(r.replay.of(5), null);                       // 두 번째는 시작되지 않았다
  r.replay.claim(entry('https://h.io/api/order/1'));
  r.store.add({ id: null, by: 'replay' });
  r.answer = JSON.stringify({ ok: true, status: 200 });
  await first;
  assert.deepEqual([r.replay.of(1).resultId, r.replay.of(5)], [6, null]);
});

test('고친 글을 요청별로 기억하고, 적용하지 못한 헤더를 결과에 적는다', async () => {
  const r = rig();
  assert.equal(r.replay.text(1), null);
  r.replay.setText(1, 'draft');
  assert.equal(r.replay.text(1), 'draft');
  r.answer = JSON.stringify({ ok: true, status: 200 });
  await r.replay.send(r.store.get(1), text((x) => `${x}\nSec-Fetch-Site: none`));
  assert.deepEqual(r.replay.of(1).ignored, ['Sec-Fetch-Site']);
  r.store.clear();
  assert.deepEqual([r.replay.text(1), r.replay.of(1)], [null, null]);
});

test('fetch 의 답이 캡처보다 먼저 와도, 뒤에 온 기록이 결과로 이어진다', async () => {
  const r = rig();
  r.answer = JSON.stringify({ ok: true, status: 200 });
  await r.replay.send(r.store.get(1), text());
  assert.deepEqual([r.replay.of(1).state, r.replay.of(1).resultId, r.replay.sending], ['done', null, null]);
  assert.equal(r.replay.claim(entry('https://h.io/api/order/1')), true);
  r.store.add({ id: null, by: 'replay' });
  assert.equal(r.replay.of(1).resultId, 2);
});

test('보내기 직전에 화면이 같은 주소로 보낸 요청은 내 것이 아니다(늦게 도착한 HAR 을 결과로 잡지 않는다)', async () => {
  const r = rig();
  const before = Date.now() - 30;
  const sending = r.replay.send(r.store.get(1), text((x) => x));
  await tick();
  assert.equal(r.replay.claim(entry('https://h.io/api/order/1', 'GET', before)), false);
  assert.equal(r.replay.claim(entry('https://h.io/api/order/1', 'GET', Date.now())), true);
  r.answer?.();
  await Promise.race([sending, tick(50)]);
});

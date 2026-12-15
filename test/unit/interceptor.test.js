import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createInterceptor } from '../../extension/panel/crawl/interceptor.js';
import { createBodyCache } from '../../extension/panel/crawl/bodies.js';
import { judge as gateJudge } from '../../extension/panel/crawl/gate.js';

const b64 = (text) => Buffer.from(text, 'utf8').toString('base64');
let calls, replies, listeners, blocked, skipped, downloads, sockets, bodies, i, n;

// 가짜 디버거: send 를 적고, fire 로 사건을 낸다
function fakeDbg() {
  return {
    send(method, params = {}, sessionId) {
      calls.push({ method, params, sessionId });
      const r = replies[method];
      if (r instanceof Error) return Promise.reject(r);
      return Promise.resolve(typeof r === 'function' ? r(params) : r || {});
    },
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}
const sent = (method) => calls.filter((c) => c.method === method);
const reply = (method, result) => { replies[method] = result; };
const fire = (method, params, sessionId) => Promise.all([...listeners].map((fn) => fn(method, params, sessionId)));
const paused = (method, url, type = 'XHR', more = {}) => ({ requestId: `r${++n}`, resourceType: type, request: { method, url, headers: {} }, ...more });
const answered = () => sent('Fetch.continueRequest').length + sent('Fetch.failRequest').length;
const headers = (pairs) => pairs.map(([name, value]) => ({ name, value }));
const ctx = { inScope: (u) => u.includes('//h.io'), decision: () => undefined };

function make(over = {}) {
  i = createInterceptor({
    dbg: fakeDbg(),
    judge: (request) => gateJudge(request, ctx),
    bodies,
    onBlocked: (item) => blocked.push(item),
    onSkipped: (host) => skipped.push(host),
    onDownload: (url) => downloads.push(url),
    onSocket: (url) => sockets.push(url),
    ...over,
  });
  return i;
}

beforeEach(async () => {
  calls = []; replies = {}; listeners = new Set(); blocked = []; skipped = []; downloads = []; sockets = []; n = 0;
  bodies = createBodyCache({ now: () => 0 });
  make();
  await i.start();
});

test('결정 없는 쓰기는 한 번도 보내기로 끝나지 않는다', async () => {
  const reqs = [];
  for (const m of ['POST', 'PUT', 'PATCH', 'DELETE', 'LOCK']) {
    for (const type of ['Document', 'XHR', 'Fetch', 'Ping', 'Other']) reqs.push(paused(m, 'https://h.io/api/' + m + type, type));
  }
  for (const p of reqs) await fire('Fetch.requestPaused', p);
  assert.equal(sent('Fetch.continueRequest').length, 0);
  assert.equal(sent('Fetch.failRequest').length, reqs.length);
  assert.equal(blocked.length, reqs.length);
});

test('판정이 던지면 막는다', async () => {
  listeners.clear();
  await make({ judge: () => { throw new Error('x'); } }).start();
  calls = [];
  await fire('Fetch.requestPaused', paused('POST', 'https://h.io/a'));
  assert.deepEqual(sent('Fetch.failRequest').map((c) => c.params.errorReason), ['BlockedByClient']);
  assert.equal(sent('Fetch.continueRequest').length, 0);
});

test('알리는 쪽이 던져도, 사건이 깨져 있어도 막는다', async (t) => {
  t.mock.method(console, 'error', () => {});
  listeners.clear();
  await make({ onBlocked: () => { throw new Error('x'); } }).start();
  calls = [];
  await fire('Fetch.requestPaused', paused('POST', 'https://h.io/a'));
  await fire('Fetch.requestPaused', { requestId: 'odd' });
  await fire('Fetch.requestPaused', { requestId: 'odd2', request: { url: 'https://h.io/a' } });
  assert.deepEqual([sent('Fetch.failRequest').length, sent('Fetch.continueRequest').length], [3, 0]);
});

test('붙잡은 요청에는 반드시 답한다', async () => {
  for (const p of [paused('GET', 'https://h.io/a'), paused('POST', 'https://h.io/b'), paused('GET', 'https://h.io/c', 'Document', { responseStatusCode: 200 })]) await fire('Fetch.requestPaused', p);
  assert.equal(answered(), 3);
  // 답하다 오류가 나도(세션이 사라졌다) 던지지 않는다
  reply('Fetch.continueRequest', new Error('gone')); reply('Fetch.failRequest', new Error('gone'));
  await fire('Fetch.requestPaused', paused('GET', 'https://h.io/a'));
  await fire('Fetch.requestPaused', paused('POST', 'https://h.io/b'));
  assert.equal(answered(), 5);
});

test('막은 것을 본문과 함께 알린다. 답은 받은 세션으로 한다', async () => {
  const p = paused('POST', 'https://h.io/api/order/7', 'XHR');
  p.request.postData = '{"qty":2}';
  p.request.headers = { 'content-type': 'application/json' };
  await fire('Fetch.requestPaused', p, 's9');
  assert.equal(blocked.length, 1);
  const { at, ...item } = blocked[0];
  assert.deepEqual(item, { key: 'POST h.io /api/order/{n} {qty}', method: 'POST', url: 'https://h.io/api/order/7', body: '{"qty":2}', mime: 'application/json', guess: { label: "can't tell", why: 'nothing in the name says' } });
  assert.equal(typeof at, 'number');
  assert.deepEqual(sent('Fetch.failRequest')[0], { method: 'Fetch.failRequest', params: { requestId: p.requestId, errorReason: 'BlockedByClient' }, sessionId: 's9' });
});

test('사건에 실리지 않은 본문은 물어서 받는다', async () => {
  reply('Fetch.getRequestPostData', { postData: 'cmd=save&a=1', base64Encoded: false });
  const p = paused('POST', 'https://h.io/svc', 'Document');
  p.request.hasPostData = true;
  await fire('Fetch.requestPaused', p);
  assert.equal(blocked[0].key, 'POST h.io /svc {a,cmd=save}');
  reply('Fetch.getRequestPostData', new Error('no data'));
  const q = paused('POST', 'https://h.io/svc', 'Document');
  q.request.hasPostData = true;
  await fire('Fetch.requestPaused', q);
  assert.deepEqual([blocked[1].key, sent('Fetch.failRequest').length], ['POST h.io /svc {}', 2]);
});

test('범위 밖 쓰기는 묻지 않고 막고 호스트를 알린다. 결정으로 막은 것은 알리지 않는다', async () => {
  await fire('Fetch.requestPaused', paused('POST', 'https://ads.net/collect', 'Ping'));
  assert.deepEqual([blocked.length, skipped, sent('Fetch.failRequest').length], [0, ['ads.net'], 1]);
  listeners.clear();
  await make({ judge: (request) => gateJudge(request, { ...ctx, decision: () => 'drop' }) }).start();
  await fire('Fetch.requestPaused', paused('POST', 'https://h.io/a'));
  assert.deepEqual([blocked.length, skipped.length, sent('Fetch.failRequest').length], [0, 1, 2]);
});

test('읽는 요청과 서버로 가지 않는 주소는 보낸다', async () => {
  await fire('Fetch.requestPaused', paused('GET', 'https://h.io/a'));
  await fire('Fetch.requestPaused', paused('GET', 'https://cdn.net/lib.js', 'Other'));
  await fire('Fetch.requestPaused', paused('POST', 'blob:https://h.io/3f2a', 'Fetch'));
  await fire('Fetch.requestPaused', paused('GET', 'data:text/plain,hi', 'Fetch'));
  assert.deepEqual([sent('Fetch.continueRequest').length, sent('Fetch.failRequest').length, blocked.length], [4, 0, 0]);
});

test('응답 단계에서 글 본문을 받아 둔다', async () => {
  reply('Fetch.getResponseBody', { body: b64('{"a":1}'), base64Encoded: true });
  await fire('Fetch.requestPaused', paused('GET', 'https://h.io/api/a', 'XHR', { responseStatusCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }] }));
  assert.equal(bodies.take({ method: 'GET', url: 'https://h.io/api/a', status: 200, size: 7 }), '{"a":1}');
  assert.equal(answered(), 1);
  // 본문을 받지 못해도 응답은 보낸다
  reply('Fetch.getResponseBody', new Error('no body'));
  await fire('Fetch.requestPaused', paused('GET', 'https://h.io/api/b', 'XHR', { responseStatusCode: 200, responseHeaders: headers([['content-type', 'application/json']]) }));
  assert.deepEqual([answered(), sent('Fetch.failRequest').length], [2, 0]);
});

test('받지 않는 본문: 스트림, 큰 것, 글이 아닌 것, 옮김 응답', async () => {
  for (const hs of [[['Content-Type', 'text/event-stream']], [['Content-Type', 'application/json'], ['Content-Length', String(3 * 1024 * 1024)]], [['Content-Type', 'image/png']]]) {
    await fire('Fetch.requestPaused', paused('GET', 'https://h.io/s', 'Fetch', { responseStatusCode: 200, responseHeaders: headers(hs) }));
  }
  await fire('Fetch.requestPaused', paused('GET', 'https://h.io/r', 'Document', { responseStatusCode: 302, responseHeaders: [] }));
  assert.equal(sent('Fetch.getResponseBody').length, 0);
  assert.equal(sent('Fetch.continueRequest').length, 4);
  await fire('Fetch.requestPaused', paused('GET', 'https://h.io/e', 'XHR', { responseErrorReason: 'Failed' }));
  await fire('Fetch.requestPaused', paused('HEAD', 'https://h.io/h', 'XHR', { responseStatusCode: 200, responseHeaders: headers([['Content-Type', 'text/html']]) }));
  await fire('Fetch.requestPaused', paused('GET', 'https://h.io/n', 'XHR', { responseStatusCode: 204, responseHeaders: headers([['Content-Type', 'text/html']]) }));
  assert.deepEqual([sent('Fetch.getResponseBody').length, sent('Fetch.continueRequest').length], [0, 7]);
});

test('내려받기로 이어지는 응답은 끊고 주소를 알린다', async () => {
  await fire('Fetch.requestPaused', paused('GET', 'https://h.io/file/down?id=3', 'Document', { responseStatusCode: 200, responseHeaders: [{ name: 'Content-Disposition', value: 'attachment; filename="a.hwp"' }] }));
  assert.deepEqual(downloads, ['https://h.io/file/down?id=3']);
  assert.equal(sent('Fetch.failRequest').length, 1);
  await fire('Fetch.requestPaused', paused('GET', 'https://h.io/file/a.zip', 'Document', { responseStatusCode: 200, responseHeaders: headers([['Content-Type', 'application/zip']]) }));
  assert.equal(downloads.length, 2);
  // 화면, 그림, PDF, 유형 없는 문서, XHR 로 받는 첨부는 내려받기가 아니다
  for (const [type, hs] of [['Document', [['Content-Type', 'text/html; charset=utf-8']]], ['Document', [['Content-Type', 'image/png']]], ['Document', [['Content-Type', 'application/pdf']]],
    ['Document', []], ['Document', [['Content-Disposition', 'inline; filename="a.html"'], ['Content-Type', 'text/html']]], ['XHR', [['Content-Disposition', 'attachment'], ['Content-Type', 'application/zip']]]]) {
    await fire('Fetch.requestPaused', paused('GET', 'https://h.io/x', type, { responseStatusCode: 200, responseHeaders: headers(hs) }));
  }
  assert.deepEqual([downloads.length, sent('Fetch.failRequest').length], [2, 2]);
});

test('켤 때 빠져나가는 길을 막는다', async () => {
  assert.deepEqual(sent('Network.setBypassServiceWorker')[0].params, { bypass: true });
  assert.deepEqual(sent('Target.setAutoAttach')[0].params, { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
  const patterns = sent('Fetch.enable')[0].params.patterns;
  assert.deepEqual(patterns.filter((p) => p.requestStage === 'Request').map((p) => p.resourceType), ['Document', 'XHR', 'Fetch', 'Ping', 'CSPViolationReport', 'Other']);
  assert.deepEqual(patterns.filter((p) => p.requestStage === 'Response').map((p) => p.resourceType), ['Document', 'XHR', 'Fetch']);
  assert.equal(calls[0].method, 'Fetch.enable');           // 붙잡기부터 켠다
});

test('다른 사이트 프레임의 세션에도 Fetch 를 켜고, 어떤 대상이든 풀어 준다', async () => {
  await fire('Target.attachedToTarget', { sessionId: 's1', targetInfo: { type: 'iframe' }, waitingForDebugger: true });
  await fire('Target.attachedToTarget', { sessionId: 's2', targetInfo: { type: 'worker' }, waitingForDebugger: true });
  assert.deepEqual(sent('Fetch.enable').map((c) => c.sessionId), [undefined, 's1']);
  assert.deepEqual(sent('Runtime.runIfWaitingForDebugger').map((c) => c.sessionId), ['s1', 's2']);
  // 켜다가 오류가 나도 풀어 준다(멈춰 둔 프레임이 그대로 서 있지 않게)
  reply('Fetch.enable', new Error('x'));
  await fire('Target.attachedToTarget', { sessionId: 's3', targetInfo: { type: 'iframe' }, waitingForDebugger: true });
  assert.equal(sent('Runtime.runIfWaitingForDebugger').at(-1).sessionId, 's3');
});

test('WebSocket 이 열리면 알린다', async () => {
  await fire('Network.webSocketCreated', { requestId: '1', url: 'wss://h.io/ws' });
  assert.deepEqual(sockets, ['wss://h.io/ws']);
  assert.equal(sent('Network.enable').length, 1);
});

test('끄면 사건을 더 듣지 않고, 켰던 것을 끈다', async () => {
  await i.stop();
  assert.equal(listeners.size, 0);
  assert.deepEqual(sent('Fetch.disable').length, 1);
  assert.deepEqual(sent('Network.setBypassServiceWorker').at(-1).params, { bypass: false });
  assert.equal(sent('Target.setAutoAttach').at(-1).params.autoAttach, false);
  // 떨어진 뒤라 명령이 듣지 않아도 던지지 않는다
  listeners.clear(); make(); await i.start();
  for (const m of ['Fetch.disable', 'Network.setBypassServiceWorker', 'Target.setAutoAttach']) reply(m, new Error('not attached'));
  await i.stop();
});

test('끌 때, 판정을 기다리던 요청이 그대로 나가지 않는다', async () => {
  let release;
  reply('Fetch.getRequestPostData', () => new Promise((resolve) => { release = resolve; }));
  const p = paused('POST', 'https://h.io/svc', 'XHR');
  p.request.hasPostData = true;
  const firing = fire('Fetch.requestPaused', p);
  const stopping = i.stop();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(sent('Fetch.disable').length, 0);            // 답하기 전에는 끄지 않는다(끄면 멈춰 둔 요청이 나간다)
  release({ postData: 'a=1' });
  await firing; await stopping;
  const order = calls.map((c) => c.method).filter((m) => m === 'Fetch.failRequest' || m === 'Fetch.disable');
  assert.deepEqual(order, ['Fetch.failRequest', 'Fetch.disable']);
});

// ── 전체 검토에서 나온 것 ──

test('다른 사이트 프레임의 세션에도 서비스 워커를 거치지 않게 한다', async () => {
  await fire('Target.attachedToTarget', { sessionId: 's1', targetInfo: { type: 'iframe' }, waitingForDebugger: true });
  assert.deepEqual(sent('Network.setBypassServiceWorker').map((c) => [c.sessionId, c.params.bypass]), [[undefined, true], ['s1', true]]);
  const order = calls.filter((c) => c.sessionId === 's1').map((c) => c.method);
  assert.ok(order.indexOf('Network.setBypassServiceWorker') < order.indexOf('Runtime.runIfWaitingForDebugger'), order.join(' '));
});

test('끝나지 않는 응답의 본문은 한도까지만 기다린다. stop 도 끝난다', async () => {
  make({ bodyMs: 20 });
  await i.start();
  reply('Fetch.getResponseBody', () => new Promise(() => {}));
  const res = paused('GET', 'https://h.io/api/stream', 'Fetch', { responseStatusCode: 200, responseHeaders: headers([['Content-Type', 'text/plain']]) });
  const work = fire('Fetch.requestPaused', res);
  const out = await Promise.race([i.stop().then(() => 'stopped'), new Promise((r) => setTimeout(() => r('hung'), 1000))]);
  await work;
  assert.equal(out, 'stopped');
  assert.ok(sent('Fetch.continueRequest').some((c) => c.params.requestId === res.requestId));
  assert.equal(sent('Fetch.disable').length, 1);
});

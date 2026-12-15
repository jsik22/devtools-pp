import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recordFromHar, bodyPlan, shareKey, pickEvictions, LIMITS, startCapture } from '../../extension/panel/capture.js';
import { createStore } from '../../extension/panel/state.js';
import { parseScope } from '../../extension/panel/lib/scope.js';

// Chrome 이 주는 HAR 항목의 모양. content 를 주면 getContent 가 그것을 돌려준다.
function har({ url = 'https://h.io/api/a', method = 'GET', status = 200, mime = 'application/json', type = 'xhr', post, error,
  headers = [], reqHeaders = [], size = 10, started = '2026-12-14T10:00:00.000Z', content } = {}) {
  const pairs = (hs) => hs.map(([name, value]) => ({ name, value }));
  const entry = {
    startedDateTime: started, time: 12.4,
    request: { method, url, httpVersion: 'http/2.0', headers: pairs(reqHeaders), postData: post },
    response: { status, statusText: status === 200 ? 'OK' : '', httpVersion: status ? 'http/2.0' : '', headers: pairs(headers), content: { size, mimeType: mime }, _error: error },
    _resourceType: type,
    _initiator: { type: 'script' },
  };
  if (content !== undefined) { entry.calls = 0; entry.getContent = (cb) => { entry.calls++; cb(...content); }; }
  return entry;
}
const ctx = { id: 1, by: 'you', page: 'https://h.io/', inScope: true };

test('HAR 항목을 기록으로 바꾼다', () => {
  const r = recordFromHar(har({ url: 'https://Portal.Example.com/api/order/20411?x=1', method: 'GET', status: 200, mime: 'application/json', type: 'xhr' }),
    { id: 7, by: 'you', page: 'https://portal.example.com/main', inScope: true });
  assert.deepEqual([r.id, r.by, r.host, r.path, r.template], [7, 'you', 'portal.example.com', '/api/order/20411?x=1', 'GET portal.example.com /api/order/{n}']);
  assert.deepEqual([r.status, r.notSent, r.bodyState, r.body, r.mime, r.type], [200, false, 'pending', null, 'application/json', 'xhr']);
  assert.deepEqual([r.time, r.ms, r.httpVersion, r.page, r.size], ['2026-12-14T10:00:00.000Z', 12, 'HTTP/2', 'https://portal.example.com/main', 10]);
  assert.deepEqual([r.hits, r.note, r.inScope], [[], '', true]);
});

test('헤더는 차례와 겹침을 그대로 둔다', () => {
  const r = recordFromHar(har({ headers: [['Set-Cookie', 'a=1'], ['Set-Cookie', 'b=2']], reqHeaders: [['Accept', '*/*']] }), ctx);
  assert.deepEqual(r.resHeaders, [['Set-Cookie', 'a=1'], ['Set-Cookie', 'b=2']]);
  assert.deepEqual(r.reqHeaders, [['Accept', '*/*']]);
});

test('디버거가 막은 요청은 not sent 이고 요청 본문이 남는다', () => {
  const r = recordFromHar(har({ method: 'POST', status: 0, mime: 'x-unknown', error: 'net::ERR_BLOCKED_BY_CLIENT.Inspector', post: { mimeType: 'application/json', text: '{"b":1}' } }), ctx);
  assert.deepEqual([r.notSent, r.error, r.reqBody, r.reqMime, r.bodyState], [true, 'net::ERR_BLOCKED_BY_CLIENT.Inspector', '{"b":1}', 'application/json', 'none']);
  assert.equal(r.httpVersion, 'HTTP/2');   // 응답에 없으면 요청의 것을 쓴다
});

test('막힌 문서 요청(폼 제출)은 까닭에 .Inspector 가 붙지 않는다. 그래도 not sent 이고 본문을 읽지 않는다', () => {
  const r = recordFromHar(har({ method: 'POST', status: 0, mime: 'x-unknown', error: 'net::ERR_BLOCKED_BY_CLIENT', post: { mimeType: 'application/x-www-form-urlencoded', text: 'title=a' } }), ctx);
  assert.deepEqual([r.notSent, r.bodyState, r.reqBody], [true, 'none', 'title=a']);
});

test('다른 까닭으로 실패한 요청은 not sent 가 아니다', () => {
  const r = recordFromHar(har({ status: 0, error: 'net::ERR_CONNECTION_REFUSED' }), ctx);
  assert.deepEqual([r.notSent, r.error], [false, 'net::ERR_CONNECTION_REFUSED']);
});

test('웹 주소가 아니면 기록하지 않고, 깨진 항목에도 던지지 않는다', () => {
  assert.equal(recordFromHar(har({ url: 'data:image/png;base64,AAAA' }), ctx), null);
  assert.equal(recordFromHar(har({ url: 'chrome-extension://abc/x.js' }), ctx), null);
  assert.equal(recordFromHar({ request: {}, response: {} }, ctx), null);
  assert.equal(recordFromHar({}, ctx), null);
  assert.equal(recordFromHar(null, ctx), null);
});

test('범위 밖 기록은 본문을 기다리지 않는다', () => {
  const r = recordFromHar(har({}), { ...ctx, inScope: false });
  assert.deepEqual([r.bodyState, r.light], ['none', true]);
});

test('본문을 둘지 가른다', () => {
  assert.equal(bodyPlan({ mime: 'application/json', type: 'xhr', size: 10 }, LIMITS), 'text');
  assert.equal(bodyPlan({ mime: 'image/png', type: 'image', size: 10 }, LIMITS), 'binary');
  assert.equal(bodyPlan({ mime: 'text/html', type: 'document', size: 3 * 1024 * 1024 }, LIMITS), 'too-big');
});

test('주소와 크기가 같은 정적 응답은 본문을 나눠 쓴다', () => {
  assert.equal(shareKey({ type: 'script', url: 'https://h/a.js', size: 9 }), 'https://h/a.js|9');
  assert.equal(shareKey({ type: 'xhr', url: 'https://h/a', size: 9 }), null);
});

test('상한을 넘으면 가장 오래된 정적 자원부터 버린다', () => {
  const rs = [{ id: 1, type: 'xhr' }, { id: 2, type: 'script' }, { id: 3, type: 'image' }, { id: 4, type: 'xhr' }, { id: 5, type: 'fetch' }];
  assert.deepEqual(pickEvictions(rs, 3), [2, 3]);
  assert.deepEqual(pickEvictions(rs.filter((r) => r.type !== 'script' && r.type !== 'image'), 2), [1]);
  assert.deepEqual(pickEvictions(rs, 1), [2, 3, 1, 4]);
  assert.deepEqual(pickEvictions(rs, 5), []);
});

// ── startCapture: 가짜 chrome.devtools 로 본다 ──────────────────────────

function fakeDevtools() {
  const fin = []; const nav = [];
  const dev = {
    har: [],
    network: {
      onRequestFinished: { addListener: (f) => fin.push(f) },
      onNavigated: { addListener: (f) => nav.push(f) },
      getHAR: (cb) => cb({ entries: dev.har }),
    },
    inspectedWindow: { eval: (expr, cb) => cb('https://h.io/start', undefined) },
    finish: (entry) => fin.forEach((f) => f(entry)),
    navigate: (url) => nav.forEach((f) => f(url)),
  };
  return dev;
}

function begin({ scope = '', limits, takeBody, by = 'you' } = {}) {
  const devtools = fakeDevtools();
  const store = createStore();
  const parsed = parseScope(scope);
  const who = { by };
  const start = () => startCapture({ devtools, store, getScope: () => parsed, getBy: () => who.by, takeBody, limits });
  return { devtools, store, who, start };
}

test('끝난 요청을 적고 본문을 그 자리에서 읽는다', () => {
  const { devtools, store, start } = begin();
  start();
  const entry = har({ content: ['{"a":1}', ''] });
  devtools.finish(entry);
  const r = store.records[0];
  assert.deepEqual([r.id, r.by, r.page, r.body, r.bodyState, entry.calls], [1, 'you', 'https://h.io/start', '{"a":1}', 'text', 1]);
});

test('본문이 오면 changed 를 낸다', () => {
  const { devtools, store, start } = begin();
  const changed = [];
  store.on('changed', (id) => changed.push(id));
  start();
  devtools.finish(har({ content: ['x', ''] }));
  assert.deepEqual(changed, [1]);
});

test('화면이 넘어가 본문을 못 받으면 missing 이다', () => {
  const { devtools, store, start } = begin();
  start();
  devtools.finish(har({ content: [null, ''] }));
  assert.deepEqual([store.records[0].body, store.records[0].bodyState], [null, 'missing']);
});

test('빈 본문은 none 이다', () => {
  const { devtools, store, start } = begin();
  start();
  devtools.finish(har({ status: 204, size: 0, content: ['', ''] }));
  assert.equal(store.records[0].bodyState, 'none');
});

test('base64 로 온 글 본문을 푼다', () => {
  const { devtools, store, start } = begin();
  start();
  devtools.finish(har({ mime: 'text/html', type: 'document', headers: [['Content-Type', 'text/html; charset=euc-kr']], content: ['yKux5rW/', 'base64'] }));
  assert.deepEqual([store.records[0].body, store.records[0].bodyState], ['홍길동', 'text']);
});

test('그림의 본문은 읽지 않는다', () => {
  const { devtools, store, start } = begin();
  start();
  const entry = har({ url: 'https://h.io/a.png', mime: 'image/png', type: 'image', content: ['AAAA', 'base64'] });
  devtools.finish(entry);
  assert.deepEqual([store.records[0].bodyState, store.records[0].body, entry.calls], ['binary', null, 0]);
});

test('받고 보니 상한보다 큰 본문은 두지 않는다', () => {
  const { devtools, store, start } = begin({ limits: { ...LIMITS, maxBody: 8 } });
  start();
  devtools.finish(har({ size: 0, content: ['123456789', ''] }));
  assert.deepEqual([store.records[0].bodyState, store.records[0].body], ['too-big', null]);
});

test('범위 밖 요청은 가볍게 적는다', () => {
  const { devtools, store, start } = begin({ scope: 'h.io' });
  start();
  const entry = har({ url: 'https://cdn.io/lib.js', type: 'script', content: ['x', ''] });
  devtools.finish(entry);
  const r = store.records[0];
  assert.deepEqual([r.inScope, r.light, r.bodyState, r.body, entry.calls], [false, true, 'none', null, 0]);
});

test('패널이 열리기 전의 요청을 채운다. 본문은 받지 못한다', () => {
  const { devtools, store, start } = begin();
  devtools.har = [har({ url: 'https://h.io/early' }), har({ url: 'data:text/plain,x' })];
  start();
  devtools.finish(har({ url: 'https://h.io/later', content: ['y', ''] }));
  assert.deepEqual(store.records.map((r) => [r.path, r.bodyState, r.early === true]), [['/early', 'missing', true], ['/later', 'text', false]]);
});

test('채운 요청이 한 번 더 오면 겹쳐 적지 않고 본문만 받는다', () => {
  const { devtools, store, start } = begin();
  devtools.har = [har({ url: 'https://h.io/early' })];
  start();
  devtools.finish(har({ url: 'https://h.io/early', content: ['x', ''] }));
  assert.deepEqual(store.records.map((r) => [r.path, r.bodyState, r.body, r.early === true]), [['/early', 'text', 'x', false]]);
});

test('멈추면 적지 않고, 다시 켜면 적는다', () => {
  const { devtools, store, start } = begin();
  const cap = start();
  cap.stop();
  devtools.finish(har({ content: ['x', ''] }));
  assert.deepEqual([store.records.length, cap.capturing], [0, false]);
  cap.resume();
  devtools.finish(har({ content: ['x', ''] }));
  assert.deepEqual([store.records.length, cap.capturing], [1, true]);
});

test('디버거가 받아 둔 본문이 있으면 그것을 쓴다', () => {
  const { devtools, store, start } = begin({ takeBody: (r) => (r.path === '/api/a' ? 'from debugger' : null) });
  start();
  const entry = har({ content: [null, ''] });
  devtools.finish(entry);
  assert.deepEqual([store.records[0].body, store.records[0].bodyState, entry.calls], ['from debugger', 'text', 0]);
});

test('누가 일으켰는지 적는다', () => {
  const { devtools, store, who, start } = begin();
  start();
  who.by = 'crawl';
  devtools.finish(har({ content: ['x', ''] }));
  assert.equal(store.records[0].by, 'crawl');
});

test('같은 정적 자원의 본문은 한 번만 읽는다', () => {
  const { devtools, store, start } = begin();
  start();
  const a = har({ url: 'https://h.io/app.js', mime: 'application/javascript', type: 'script', size: 5, started: '2026-12-14T10:00:01.000Z', content: ['var a', ''] });
  const b = har({ url: 'https://h.io/app.js', mime: 'application/javascript', type: 'script', size: 5, started: '2026-12-14T10:00:02.000Z', content: ['var a', ''] });
  devtools.finish(a); devtools.finish(b);
  assert.deepEqual([a.calls, b.calls, store.records[1].body, store.records[1].bodyState], [1, 0, 'var a', 'text']);
});

test('상한을 넘으면 오래된 것부터 버리고 수를 적는다', () => {
  const { devtools, store, start } = begin({ limits: { ...LIMITS, maxRecords: 5, slack: 2 } });
  start();
  for (let i = 1; i <= 6; i++) devtools.finish(har({ url: 'https://h.io/api/' + i, started: '2026-12-14T10:00:0' + i + '.000Z', content: ['x', ''] }));
  assert.deepEqual(store.records.map((r) => r.path), ['/api/4', '/api/5', '/api/6']);
  assert.equal(store.dropped, 3);
});

test('범위 밖 기록은 따로 세어 오래된 것부터 버린다', () => {
  const { devtools, store, start } = begin({ scope: 'h.io', limits: { ...LIMITS, maxLight: 3, slack: 1 } });
  start();
  devtools.finish(har({ url: 'https://h.io/keep', content: ['x', ''] }));
  for (let i = 1; i <= 4; i++) devtools.finish(har({ url: 'https://cdn.io/' + i, started: '2026-12-14T10:00:0' + i + '.000Z' }));
  assert.deepEqual(store.records.map((r) => r.path), ['/keep', '/3', '/4']);
});

test('화면이 넘어가면 그 뒤 요청의 page 가 바뀐다', () => {
  const { devtools, store, start } = begin();
  start();
  devtools.navigate('https://h.io/next');
  devtools.finish(har({ content: ['x', ''] }));
  assert.equal(store.records[0].page, 'https://h.io/next');
});

test('깨진 항목이 와도 다음 것을 받는다', () => {
  const { devtools, store, start } = begin();
  start();
  devtools.finish({});
  devtools.finish(undefined);
  devtools.finish(har({ content: ['x', ''] }));
  assert.equal(store.records.length, 1);
});

test('다시 보낸 요청(replay)은 캡처를 멈췄어도, 범위 밖이어도 본문까지 적는다', () => {
  const devtools = fakeDevtools();
  const store = createStore();
  const scope = parseScope('h.io');
  const capture = startCapture({ devtools, store, getScope: () => scope, getBy: (entry) => (entry.request.url.includes('/replayed') ? 'replay' : 'you') });
  capture.stop();
  devtools.finish(har({ url: 'https://h.io/api/plain', content: ['{}', ''] }));
  devtools.finish(har({ url: 'https://other.net/replayed', content: ['{"a":1}', ''] }));
  assert.deepEqual(store.records.map((r) => [r.by, r.url, r.inScope, r.body]), [['replay', 'https://other.net/replayed', true, '{"a":1}']]);
});

test('서버가 글꼴을 text/html 로 내려도 글로 읽지 않는다(브라우저가 글꼴로 쓴 응답)', () => {
  const { devtools, store, start } = begin();
  start();
  const entry = har({ url: 'https://h.io/fonts/a.woff', mime: 'text/html', type: 'font', content: ['AAAA', 'base64'] });
  devtools.finish(entry);
  assert.deepEqual([store.records[0].bodyState, store.records[0].body, entry.calls], ['binary', null, 0]);
});

test('유형은 글인데 받고 보니 글이 아닌 본문은 두지 않는다', () => {
  const { devtools, store, start } = begin();
  start();
  const bytes = Buffer.from(Array.from({ length: 600 }, (_, i) => (i * 73 + 129) % 256));       // 압축된 자료 같은 바이트
  devtools.finish(har({ url: 'https://h.io/download?id=1', mime: 'text/plain', type: 'xhr', content: [bytes.toString('base64'), 'base64'] }));
  devtools.finish(har({ url: 'https://h.io/ko', mime: 'text/html', type: 'document', started: '2026-12-14T10:00:01.000Z', content: ['한글 본문과 탭\t줄바꿈\r\n이 있는 글 "password":"x"', ''] }));
  assert.deepEqual(store.records.map((r) => [r.bodyState, r.body === null]), [['binary', true], ['text', false]]);
});

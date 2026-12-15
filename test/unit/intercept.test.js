import test from 'node:test';
import assert from 'node:assert/strict';
import { createIntercept } from '../../extension/panel/intercept/intercept.js';

const b64 = (text) => Buffer.from(text, 'utf8').toString('base64');
const unb64 = (text) => Buffer.from(text, 'base64').toString('utf8');

function rig({ busy = () => '', responseBody = { body: '{"a":1}', base64Encoded: false } } = {}) {
  const r = { log: [], sent: [], listeners: new Set(), lost: null };
  const dbg = {
    attached: false,
    async acquire(user) { r.log.push(`acquire ${user}`); dbg.attached = true; },
    async release(user) { r.log.push(`release ${user}`); dbg.attached = false; },
    send(method, params = {}, sessionId) {
      r.log.push(`${method}${params.requestId ? ` ${params.requestId}` : ''}${sessionId ? ` @${sessionId}` : ''}`);
      r.sent.push({ method, params, sessionId });
      if (method === 'Fetch.getResponseBody') return Promise.resolve(responseBody);
      if (method === 'Fetch.getRequestPostData') return Promise.resolve({ postData: 'big=1' });
      return Promise.resolve({});
    },
    on(fn) { r.listeners.add(fn); return () => r.listeners.delete(fn); },
    onLost(fn) { r.lost = fn; return () => {}; },
  };
  r.dbg = dbg;
  r.icpt = createIntercept({ dbg, inScope: (url) => url.startsWith('https://h.io'), busy });
  r.icpt.setRules({ stages: { request: true, response: false } });      // 시험의 대부분은 요청 단계만 본다(기본은 두 단계 모두다)
  r.fire = (method, params, sessionId) => Promise.all([...r.listeners].map((fn) => fn(method, params, sessionId)));
  r.request = (requestId, method, url, more = {}) => r.fire('Fetch.requestPaused', { requestId, resourceType: 'XHR', request: { method, url, headers: { Accept: '*/*', 'Content-Type': 'application/json' }, ...more.request }, ...more.event });
  r.response = (requestId, method, url, status, headers = [{ name: 'Content-Type', value: 'application/json' }, { name: 'Content-Encoding', value: 'gzip' }]) => r.fire('Fetch.requestPaused',
    { requestId, resourceType: 'XHR', request: { method, url, headers: {} }, responseStatusCode: status, responseStatusText: 'OK', responseHeaders: headers });
  r.last = (method) => r.sent.filter((s) => s.method === method).at(-1)?.params;
  return r;
}

test('켜면 디버거를 붙이고 요청 단계를 붙잡는다. 범위 안의 요청을 멈춰 목록에 올린다', async () => {
  const r = rig();
  await r.icpt.start();
  assert.deepEqual(r.log.slice(0, 3), ['acquire intercept', 'Fetch.enable', 'Network.setBypassServiceWorker']);
  assert.deepEqual(r.last('Fetch.enable').patterns.map((p) => `${p.resourceType} ${p.requestStage}`), ['Document Request', 'XHR Request', 'Fetch Request', 'Other Request']);
  await r.request('a', 'POST', 'https://h.io/api/save', { request: { postData: '{"id":1}' } });
  await r.request('b', 'GET', 'https://ads.example.net/x');
  await r.request('c', 'GET', 'blob:https://h.io/1');
  assert.deepEqual(r.log.slice(-2), ['Fetch.continueRequest b', 'Fetch.continueRequest c']);
  const held = r.icpt.state.held;
  assert.deepEqual(held.map((i) => [i.id, i.stage, i.method, i.url, i.body]), [['i1', 'request', 'POST', 'https://h.io/api/save', '{"id":1}']]);
  assert.equal(held[0].raw, 'POST /api/save HTTP/1.1\nHost: h.io\nAccept: */*\nContent-Type: application/json\n\n{"id":1}');
  assert.equal(r.icpt.state.on, true);
});

test('메서드와 상관없이 멈춘다. 사건에 실리지 않은 본문은 받아 온다', async () => {
  const r = rig();
  await r.icpt.start();
  await r.request('a', 'GET', 'https://h.io/api/list');
  await r.request('b', 'POST', 'https://h.io/api/save', { request: { hasPostData: true } });
  assert.deepEqual(r.icpt.state.held.map((i) => [i.method, i.body]), [['GET', ''], ['POST', 'big=1']]);
});

test('처음에는 요청과 응답 두 단계를 모두 멈춘다', async () => {
  const dbg = { attached: false, sent: [], async acquire() {}, async release() {}, send(method, params) { dbg.sent.push([method, params]); return Promise.resolve({}); }, on: () => () => {}, onLost() {} };
  const icpt = createIntercept({ dbg, inScope: () => true });
  assert.deepEqual(icpt.state.stages, { request: true, response: true });
  await icpt.start();
  assert.deepEqual(dbg.sent.find(([method]) => method === 'Fetch.enable')[1].patterns.map((p) => p.requestStage).sort(), ['Request', 'Request', 'Request', 'Request', 'Response', 'Response', 'Response', 'Response']);
});

test('그대로 보내기, 버리기', async () => {
  const r = rig();
  await r.icpt.start();
  await r.request('a', 'POST', 'https://h.io/a');
  await r.request('b', 'POST', 'https://h.io/b');
  assert.equal(await r.icpt.forward('i1'), '');
  assert.equal(await r.icpt.drop('i2'), '');
  assert.deepEqual(r.log.slice(-2), ['Fetch.continueRequest a', 'Fetch.failRequest b']);
  assert.deepEqual([r.last('Fetch.continueRequest'), r.last('Fetch.failRequest').errorReason, r.icpt.state.held], [{ requestId: 'a' }, 'BlockedByClient', []]);
  assert.equal(await r.icpt.forward('i1'), 'gone');
});

test('고쳐 보내기: 주소, 메서드, 헤더, 본문을 바꿔 보낸다. Host 와 Content-Length 는 싣지 않는다', async () => {
  const r = rig();
  await r.icpt.start();
  await r.request('a', 'POST', 'https://h.io/api/save', { request: { postData: '{"id":1}' } });
  assert.equal(await r.icpt.forward('i1', 'PUT /api/save/2 HTTP/1.1\nHost: h.io\nContent-Length: 3\nX-Role: admin\n\n{"id":2,"이름":"가"}'), '');
  const sent = r.last('Fetch.continueRequest');
  assert.deepEqual([sent.requestId, sent.url, sent.method, sent.headers, unb64(sent.postData)], ['a', 'https://h.io/api/save/2', 'PUT', [{ name: 'X-Role', value: 'admin' }], '{"id":2,"이름":"가"}']);
  // 읽을 수 없는 글이면 보내지 않고 그대로 둔다
  await r.request('b', 'POST', 'https://h.io/api/save');
  assert.equal(await r.icpt.forward('i2', 'broken'), 'parse');
  assert.equal(r.icpt.state.held.length, 1);
});

test('가짜 응답: 서버로 보내지 않고 적은 응답을 화면에 준다', async () => {
  const r = rig();
  await r.icpt.start();
  await r.request('a', 'GET', 'https://h.io/api/me');
  assert.equal(await r.icpt.mock('i1', 'HTTP/1.1 200 OK\nContent-Type: application/json\n\n{"role":"admin"}'), '');
  const sent = r.last('Fetch.fulfillRequest');
  assert.deepEqual([sent.requestId, sent.responseCode, sent.responseHeaders, unb64(sent.body)], ['a', 200, [{ name: 'Content-Type', value: 'application/json' }], '{"role":"admin"}']);
  assert.equal(await r.icpt.mock('i1', 'x'), 'gone');
});

test('응답 단계: 본문을 받아 멈추고, 고친 응답을 화면에 준다(압축·길이 헤더는 뺀다)', async () => {
  const r = rig();
  r.icpt.setRules({ stages: { request: false, response: true } });
  await r.icpt.start();
  assert.deepEqual(r.last('Fetch.enable').patterns.map((p) => p.requestStage), ['Response', 'Response', 'Response', 'Response']);
  await r.response('a', 'GET', 'https://h.io/api/me', 200);
  const item = r.icpt.state.held[0];
  assert.deepEqual([item.stage, item.status, item.raw], ['response', 200, 'HTTP/1.1 200 OK\nContent-Type: application/json\nContent-Encoding: gzip\n\n{"a":1}']);
  assert.equal(await r.icpt.forward('i1', item.raw.replace('{"a":1}', '{"a":2}').replace('200 OK', '403 Forbidden')), '');
  const sent = r.last('Fetch.fulfillRequest');
  assert.deepEqual([sent.responseCode, sent.responsePhrase, sent.responseHeaders, unb64(sent.body)], [403, 'Forbidden', [{ name: 'Content-Type', value: 'application/json' }], '{"a":2}']);
  // 고치지 않으면 받은 그대로 준다
  await r.response('b', 'GET', 'https://h.io/api/me', 200);
  await r.icpt.forward('i2');
  assert.equal(r.log.at(-1), 'Fetch.continueRequest b');
});

test('글이 아닌 응답과 오류로 끝난 응답은 멈추지 않는다', async () => {
  const r = rig();
  r.icpt.setRules({ stages: { request: false, response: true } });
  await r.icpt.start();
  await r.response('a', 'GET', 'https://h.io/logo.bin', 200, [{ name: 'Content-Type', value: 'application/octet-stream' }]);
  await r.fire('Fetch.requestPaused', { requestId: 'b', request: { method: 'GET', url: 'https://h.io/x', headers: {} }, responseErrorReason: 'Failed' });
  assert.deepEqual([r.icpt.state.held, r.log.slice(-2)], [[], ['Fetch.continueRequest a', 'Fetch.continueRequest b']]);
});

test('끄면 멈춰 둔 것을 그대로 보내고, 붙잡기를 끄고, 디버거를 뗀다', async () => {
  const r = rig();
  await r.icpt.start();
  await r.request('a', 'POST', 'https://h.io/a');
  await r.request('b', 'POST', 'https://h.io/b');
  await r.icpt.stop();
  assert.deepEqual(r.log.slice(-6), ['Fetch.continueRequest a', 'Fetch.continueRequest b', 'Fetch.disable', 'Target.setAutoAttach', 'Network.setBypassServiceWorker', 'release intercept']);
  assert.deepEqual([r.icpt.state.on, r.icpt.state.held, r.listeners.size], [false, [], 0]);
});

test('모두 보내기, 모두 버리기', async () => {
  const r = rig();
  await r.icpt.start();
  for (const id of ['a', 'b', 'c']) await r.request(id, 'POST', `https://h.io/${id}`);
  await r.icpt.forward('i2');
  await r.icpt.dropAll();
  assert.deepEqual(r.log.slice(-3), ['Fetch.continueRequest b', 'Fetch.failRequest a', 'Fetch.failRequest c']);
  await r.request('d', 'POST', 'https://h.io/d');
  await r.icpt.forwardAll();
  assert.deepEqual([r.log.at(-1), r.icpt.state.held], ['Fetch.continueRequest d', []]);
});

test('켠 채로 규칙을 바꾸면 붙잡는 단계가 바뀐다. 둘 다 끄면 요청 단계로 둔다', async () => {
  const r = rig();
  await r.icpt.start();
  await r.icpt.setRules({ stages: { request: true, response: true } });
  assert.equal(r.last('Fetch.enable').patterns.length, 8);
  await r.icpt.setRules({ stages: { request: false, response: false } });
  assert.deepEqual(r.icpt.state.stages, { request: true, response: false });
});

test('바쁠 때(Crawl 중)는 켜지 않고 까닭을 적는다. 디버거가 떨어지면 꺼진 것으로 한다', async () => {
  const busy = rig({ busy: () => 'A crawl is running.' });
  await busy.icpt.start();
  assert.deepEqual([busy.icpt.state.on, busy.icpt.state.note, busy.log], [false, 'A crawl is running.', []]);
  const r = rig();
  await r.icpt.start();
  await r.request('a', 'POST', 'https://h.io/a');
  r.dbg.attached = false;
  r.lost('canceled_by_user');
  assert.deepEqual([r.icpt.state.on, r.icpt.state.held, r.icpt.state.note, r.listeners.size], [false, [], 'lost', 0]);
});

test('다른 사이트 프레임의 세션에도 붙잡기를 켜고, 그 요청은 그 세션으로 답한다', async () => {
  const r = rig();
  r.icpt = createIntercept({ dbg: r.dbg, inScope: () => true });
  r.icpt.setRules({ stages: { request: true, response: false } });
  await r.icpt.start();
  await r.fire('Target.attachedToTarget', { sessionId: 's1', targetInfo: { type: 'iframe' }, waitingForDebugger: true });
  assert.ok(r.log.includes('Fetch.enable @s1') && r.log.includes('Runtime.runIfWaitingForDebugger @s1'));
  await r.fire('Fetch.requestPaused', { requestId: 'f', request: { method: 'POST', url: 'https://partner.net/track', headers: {} } }, 's1');
  await r.icpt.forward('i1');
  assert.equal(r.log.at(-1), 'Fetch.continueRequest f @s1');
});

test('스크립트는 처음에는 멈추지 않고, 켜면 요청·응답 단계에서 함께 멈춘다', async () => {
  const dbg = { attached: false, sent: [], async acquire() {}, async release() {}, send(method, params) { dbg.sent.push([method, params]); return Promise.resolve({}); }, on: () => () => {}, onLost() {} };
  const icpt = createIntercept({ dbg, inScope: () => true });
  const scripts = () => dbg.sent.filter(([method]) => method === 'Fetch.enable').at(-1)[1].patterns.filter((p) => p.resourceType === 'Script').map((p) => p.requestStage).sort();
  assert.equal(icpt.state.scripts, false);
  await icpt.start();
  assert.deepEqual(scripts(), []);
  await icpt.setRules({ scripts: true });
  assert.deepEqual([icpt.state.scripts, scripts()], [true, ['Request', 'Response']]);
  assert.deepEqual(icpt.state.stages, { request: true, response: true });       // 단계는 그대로다
  await icpt.setRules({ stages: { request: true, response: false } });
  assert.deepEqual([icpt.state.scripts, scripts()], [true, ['Request']]);
  await icpt.setRules({ scripts: false });
  assert.deepEqual(scripts(), []);
});

// ── 검토에서 나온 것(2026-12-15) ──
test('끄는 중에 다시 켜도 차례대로 처리되어, 켜짐으로 보이면 정말 붙잡고 있다', async () => {
  const r = rig();
  await r.icpt.start();
  const off = r.icpt.stop();
  const on = r.icpt.start();
  await Promise.all([off, on]);
  assert.deepEqual([r.icpt.state.on, r.listeners.size, r.dbg.attached], [true, 1, true]);
  await r.request('a', 'POST', 'https://h.io/api/save');
  assert.equal(r.icpt.state.held.length, 1);
});

test('끄는 중이나 끈 뒤, 디버거가 떨어진 뒤에 늦게 온 것은 목록에 올리지 않고 그대로 보낸다', async () => {
  let release;
  const slow = new Promise((resolve) => { release = resolve; });
  const r = rig();
  const send = r.dbg.send;
  r.dbg.send = (method, params, sessionId) => (method === 'Fetch.getResponseBody' ? (r.log.push('Fetch.getResponseBody'), slow) : send(method, params, sessionId));
  await r.icpt.setRules({ stages: { request: true, response: true } });
  await r.icpt.start();
  const reading = r.response('a', 'GET', 'https://h.io/api/a', 200, [{ name: 'Content-Type', value: 'application/json' }]);
  await r.icpt.stop();
  release({ body: '{}', base64Encoded: false });
  await reading;
  assert.deepEqual([r.icpt.state.on, r.icpt.state.held.length], [false, 0]);

  const lost = rig();
  await lost.icpt.start();
  await lost.request('a', 'POST', 'https://h.io/api/save');
  lost.lost();
  await lost.request('b', 'POST', 'https://h.io/api/save');
  assert.deepEqual([lost.icpt.state.note, lost.icpt.state.held.length], ['lost', 0]);
});

test('고쳐 보내기를 Chrome 이 거절하면 failed 를 돌려주고 멈춘 것은 목록에 남는다. 그대로 보내기·버리기가 실패하면 이미 없는 것이다', async () => {
  const r = rig();
  await r.icpt.start();
  await r.request('a', 'POST', 'https://h.io/api/save', { request: { postData: 'id=1' } });
  const send = r.dbg.send;
  r.dbg.send = (method, params, sessionId) => (/continueRequest|fulfillRequest|failRequest/.test(method) ? Promise.reject(new Error('Invalid header')) : send(method, params, sessionId));
  assert.equal(await r.icpt.forward('i1', r.icpt.state.held[0].raw.replace('id=1', 'id=999')), 'failed');
  assert.equal(r.icpt.state.held.length, 1);
  assert.equal(await r.icpt.mock('i1', 'HTTP/1.1 200 OK\n\nx'), 'failed');
  assert.equal(r.icpt.state.held.length, 1);
  assert.equal(await r.icpt.drop('i1'), 'gone');
  assert.equal(r.icpt.state.held.length, 0);
  r.dbg.send = send;
  await r.request('b', 'POST', 'https://h.io/api/save');
  r.dbg.send = () => Promise.reject(new Error('Invalid InterceptionId'));
  assert.equal(await r.icpt.forward('i2'), 'gone');
  assert.equal(r.icpt.state.held.length, 0);
});

test('입력 칸이 CRLF 를 LF 로 바꿔 돌려줘도 고치지 않은 것은 그대로 보낸다. 고쳤으면 본문의 CRLF 를 되살린다', async () => {
  const r = rig();
  await r.icpt.start();
  const body = '--B\r\nContent-Disposition: form-data; name="a"\r\n\r\n1\r\n--B--\r\n';
  await r.request('a', 'POST', 'https://h.io/upload', { request: { postData: body, headers: { 'Content-Type': 'multipart/form-data; boundary=B' } } });
  const shown = r.icpt.state.held[0].raw.replace(/\r\n/g, '\n');      // textarea 가 돌려주는 글
  assert.equal(await r.icpt.forward('i1', shown), '');
  assert.deepEqual(Object.keys(r.last('Fetch.continueRequest')), ['requestId']);
  await r.request('b', 'POST', 'https://h.io/upload', { request: { postData: body, headers: { 'Content-Type': 'multipart/form-data; boundary=B' } } });
  assert.equal(await r.icpt.forward('i2', shown.replace('\n1\n', '\n2\n')), '');
  assert.equal(unb64(r.last('Fetch.continueRequest').postData), body.replace('\r\n1\r\n', '\r\n2\r\n'));
});

test('고친 응답은 UTF-8 로 나가므로 Content-Type 의 charset 을 utf-8 로 바꿔 준다', async () => {
  const r = rig({ responseBody: { body: '<p>한글</p>', base64Encoded: false } });
  await r.icpt.setRules({ stages: { request: false, response: true } });
  await r.icpt.start();
  await r.response('a', 'GET', 'https://h.io/page', 200, [{ name: 'Content-Type', value: 'text/html; charset=euc-kr' }]);
  assert.equal(await r.icpt.forward('i1', r.icpt.state.held[0].raw.replace('한글', '한글!')), '');
  const sent = r.last('Fetch.fulfillRequest');
  assert.deepEqual(sent.responseHeaders.filter((h) => h.name.toLowerCase() === 'content-type'), [{ name: 'Content-Type', value: 'text/html; charset=utf-8' }]);
  assert.equal(unb64(sent.body), '<p>한글!</p>');
});

test('요청 단계에서 멈춰 둔 것을 워커에 알려, 패널이 닫힐 때 오래 멈춰 둔 것도 막게 한다', async () => {
  const r = rig();
  const told = [];
  r.dbg.tellWorker = (message) => told.push(JSON.parse(JSON.stringify(message)));
  await r.icpt.setRules({ stages: { request: true, response: true } });
  await r.icpt.start();
  await r.request('a', 'POST', 'https://h.io/api/delete', {}, 's1');
  await r.response('b', 'GET', 'https://h.io/api/a', 200, [{ name: 'Content-Type', value: 'application/json' }]);
  assert.deepEqual(told.at(-1), { t: 'held', items: [{ requestId: 'a' }] });
  await r.icpt.drop('i1');
  assert.deepEqual(told.at(-1), { t: 'held', items: [] });
});

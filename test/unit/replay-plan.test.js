import test from 'node:test';
import assert from 'node:assert/strict';
import { replayPlan } from '../../extension/panel/replay/plan.js';
import { parseRawRequest } from '../../extension/panel/lib/rawhttp.js';
import { rawRequest } from '../../extension/panel/lib/http.js';

const ORIGINAL = { method: 'POST', url: 'https://h.io/api/order/1?x=1', httpVersion: 'HTTP/1.1', reqMime: 'application/json', reqBody: '{"id":1}',
  reqHeaders: [['Accept', '*/*'], ['Content-Type', 'application/json'], ['Cookie', 'sid=abc'], ['Origin', 'https://h.io'], ['Referer', 'https://h.io/order'],
    ['User-Agent', 'UA/1'], ['Sec-Fetch-Site', 'same-origin'], ['Content-Length', '8'], ['X-Token', 't1']] };
const edit = (fn) => parseRawRequest(fn(rawRequest(ORIGINAL).text));
const plan = (fn) => replayPlan(ORIGINAL, edit(fn));

test('고치지 않고 보내면 브라우저가 정하는 헤더는 맡기고 나머지만 싣는다', () => {
  const p = plan((text) => text);
  assert.deepEqual(p, { url: 'https://h.io/api/order/1?x=1',
    init: { method: 'POST', headers: { Accept: '*/*', 'Content-Type': 'application/json', 'X-Token': 't1' }, body: '{"id":1}', credentials: 'include' },
    override: [], ignored: [], notes: [] });
});

test('주소, 평범한 헤더, 본문을 고친 것이 그대로 실린다', () => {
  const p = plan((text) => text.replace('/api/order/1?x=1', '/api/order/2').replace('X-Token: t1', 'X-Token: t2\nX-New: n').replace('{"id":1}', '{"id":2}'));
  assert.deepEqual([p.url, p.init.headers['X-Token'], p.init.headers['X-New'], p.init.body, p.override, p.ignored], ['https://h.io/api/order/2', 't2', 'n', '{"id":2}', [], []]);
});

test('Cookie, Origin, Referer, User-Agent 의 값을 고치면 디버거로 바꿔 보낼 것에 든다', () => {
  const p = plan((text) => text.replace('sid=abc', 'sid=other').replace('UA/1', 'UA/2').replace('Origin: https://h.io', 'Origin: https://evil.example').replace('h.io/order', 'h.io/else'));
  assert.deepEqual(p.override, [['Cookie', 'sid=other'], ['Origin', 'https://evil.example'], ['Referer', 'https://h.io/else'], ['User-Agent', 'UA/2']]);
  assert.deepEqual([p.init.credentials, p.ignored], ['include', []]);
  // 원래 없던 잠긴 헤더를 더해도 같다
  const none = { ...ORIGINAL, reqBody: null, reqHeaders: [['Accept', '*/*']] };
  assert.deepEqual(replayPlan(none, parseRawRequest(`${rawRequest(none).text}\nCookie: a=1`)).override, [['Cookie', 'a=1']]);
});

test('Cookie 줄을 지우면 쿠키 없이, Referer 줄을 지우면 Referer 없이 보낸다(디버거 없이)', () => {
  const p = plan((text) => text.replace('Cookie: sid=abc\n', '').replace('Referer: https://h.io/order\n', ''));
  assert.deepEqual([p.init.credentials, p.init.referrer, p.override], ['omit', '', []]);
});

test('Host 를 고치면 주소의 호스트가 바뀐다. 시작 줄에 주소 전체를 적으면 그 주소다', () => {
  assert.equal(plan((text) => text.replace('Host: h.io', 'Host: api.h.io:8443')).url, 'https://api.h.io:8443/api/order/1?x=1');
  assert.equal(plan((text) => text.replace('POST /api/order/1?x=1', 'POST http://other.test/z')).url, 'http://other.test/z');
});

test('바꿀 수 없는 헤더를 고치거나 더하면 적용하지 못한 것으로 알린다', () => {
  const p = plan((text) => text.replace('same-origin', 'cross-site').replace('Content-Length: 8', 'Content-Length: 999').replace('X-Token: t1', 'X-Token: t1\nConnection: close'));
  assert.deepEqual(p.ignored, ['Sec-Fetch-Site', 'Content-Length', 'Connection']);
  assert.deepEqual(Object.keys(p.init.headers), ['Accept', 'Content-Type', 'X-Token']);
});

test('GET·HEAD 는 본문을 싣지 않고 알린다. 모르는 메서드는 그대로 둔다', () => {
  const get = plan((text) => text.replace('POST ', 'GET '));
  assert.deepEqual([get.init.method, 'body' in get.init, get.notes], ['GET', false, ['body']]);
  assert.equal(plan((text) => text.replace('POST ', 'PROPFIND ')).init.method, 'PROPFIND');
  assert.equal(plan((text) => text.replace('{"id":1}', '')).init.body, undefined);
});

test('같은 이름의 헤더가 여럿이면 쉼표로 합친다', () => {
  assert.equal(plan((text) => text.replace('X-Token: t1', 'X-Token: t1\nX-Token: t2')).init.headers['X-Token'], 't1, t2');
});

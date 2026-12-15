import test from 'node:test';
import assert from 'node:assert/strict';
import { scanRequest, requestFields } from '../../extension/panel/detect/request.js';
import { addressTemplate } from '../../extension/panel/lib/url.js';

function rec(method, path, reqBody = null, reqHeaders = []) {
  const url = path.startsWith('http') ? path : 'https://h.io' + path;
  return { id: 1, method, url, host: 'h.io', template: addressTemplate(method, url), reqHeaders, reqBody,
    reqMime: reqBody && /^\s*[{[]/.test(reqBody) ? 'application/json' : reqBody ? 'application/x-www-form-urlencoded' : '' };
}
const get = (path, headers) => rec('GET', path, null, headers);
const post = (path, body, headers) => rec('POST', path, body, headers);
const hit = (r, rule) => scanRequest(r).find((x) => x.rule === rule);
const vals = (r, rule) => hit(r, rule)?.values ?? [];
const names = (r, rule) => vals(r, rule).map((v) => v[0]);
const has = (r, rule) => !!hit(r, rule);

test('번호 식별자: 경로와 매개변수', () => {
  assert.deepEqual(vals(get('/api/order/20411'), 'id'), [['path', '20411']]);
  assert.deepEqual(vals(get('/member/view?memberNo=1042&page=2'), 'id'), [['memberNo', '1042']]);
  assert.equal(hit(get('/api/order/20411'), 'id').place, 'GET h.io /api/order/{n}');
});

test('번호가 아닌 것은 식별자로 보지 않는다', () => {
  for (const p of ['/v/20261214', '/t/1797253420', '/t/1797253420123', '/api/v2/list', '/x?pageNo=3', '/x?requestId=77', '/x?impressionId=8', '/x?id=abc',
    '/x?session_id=12345', '/x?valid=1', '/x?menuNo=3', '/x?regDate=20261214', '/x?count=5']) {
    assert.deepEqual(vals(get(p), 'id'), [], p);
  }
});

test('본문의 식별자와 잡은 자리', () => {
  const r = post('/api/member/view?bbsId=7', '{"memberNo":1042,"filter":{"deptSeq":"12"},"name":"x"}');
  assert.deepEqual(vals(r, 'id'), [['bbsId', '7'], ['memberNo', '1042'], ['deptSeq', '12']]);
  const marks = hit(r, 'id').marks;
  assert.deepEqual(marks.map((m) => [m.part, (m.part === 'req.url' ? r.url : r.reqBody).slice(m.start, m.end)]),
    [['req.url', '7'], ['req.body', '1042'], ['req.body', '12']]);
  const p = get('/api/order/20411/items/3');
  assert.deepEqual(hit(p, 'id').marks.map((m) => p.url.slice(m.start, m.end)), ['20411', '3']);
});

test('권한 꼴 칸과 손대 볼 매개변수', () => {
  const r = post('/api/member/update', '{"memberNo":1042,"role":"USER","redirectUrl":"/main"}');
  assert.deepEqual(names(r, 'trust'), ['role']);
  assert.deepEqual(names(r, 'param'), ['redirectUrl']);
  assert.deepEqual(names(get('/x?isBackForward=1&profile=a&domainLookupStart=3'), 'param'), []);
  assert.deepEqual(names(post('/pay', 'amount=1000&adminYn=N&file_path=a.txt&q='), 'trust'), ['amount', 'adminYn']);
  assert.deepEqual(names(post('/pay', 'amount=1000&adminYn=N&file_path=a.txt&q='), 'param'), ['file_path']);
});

test('손대 볼 매개변수: 모든 낱말이 사전에 있어야 하고 소음은 거른다', () => {
  assert.deepEqual(names(get('/x?redirect_uri=a&file-path=b&domain=c&returnUrl=d&cmd=e'), 'param'), ['redirect_uri', 'file-path', 'domain', 'returnUrl', 'cmd']);
  assert.deepEqual(names(get('/x?redirectStart=1&redirectEnd=2&open_graph=3&operating_system=4&research=5&domainName=6'), 'param'), []);
  // 같은 칸에 id 나 trust 가 걸렸으면 내지 않는다
  assert.deepEqual(names(get('/x?docId=12'), 'param'), []);
});

test('CSRF: 쿠키가 실린 쓰기에 토큰이 없을 때만', () => {
  assert.equal(has(post('/api/save', 'a=1', [['Cookie', 'JSESSIONID=x']]), 'csrf'), true);
  assert.equal(has(post('/api/save', 'a=1&_csrf=t', [['Cookie', 'JSESSIONID=x']]), 'csrf'), false);
  assert.equal(has(post('/api/save', 'a=1', [['Cookie', 'JSESSIONID=x'], ['X-XSRF-TOKEN', 't']]), 'csrf'), false);
  assert.equal(has(post('/api/save', 'a=1'), 'csrf'), false);
  assert.equal(has(get('/api/list', [['Cookie', 'JSESSIONID=x']]), 'csrf'), false);
  assert.equal(has(post('/api/save', '{"a":1,"csrfToken":"t"}', [['Cookie', 'JSESSIONID=x']]), 'csrf'), false);
});

test('주소에 실린 세션', () => {
  const r = get('/main;jsessionid=8F3A61D0C21?x=1');
  assert.equal(has(r, 'session-url'), true);
  assert.equal(r.url.slice(hit(r, 'session-url').marks[0].start, hit(r, 'session-url').marks[0].end), '8F3A61D0C21');
  assert.equal(has(get('/cb?access_token=ya29abcdefghijklmnop'), 'session-url'), true);
  assert.equal(has(get('/x?token_type=Bearer&_csrf=abcdefgh1234'), 'session-url'), false);
  assert.equal(has(post('/login', 'access_token=ya29abcdefghijklmnop'), 'session-url'), false);   // 본문에 실린 것은 아니다
});

test('요청의 칸을 편다', () => {
  const r = post('/a/7?x=%EA%B9%80&y', 'p=1&q=a+b');
  assert.deepEqual(requestFields(r).map((f) => [f.where, f.name, f.value]),
    [['path', '', 'a'], ['path', '', '7'], ['query', 'x', '김'], ['query', 'y', ''], ['body', 'p', '1'], ['body', 'q', 'a b']]);
});

test('깨진 주소나 본문에도 던지지 않는다', () => {
  assert.deepEqual(scanRequest({ id: 1, method: 'GET', url: 'data:text/plain,x', template: 'GET - data:', reqHeaders: [] }), []);
  assert.deepEqual(scanRequest({ id: 2 }), []);
  assert.ok(Array.isArray(scanRequest(post('/x', '{"a":'))));
  const t0 = performance.now();
  scanRequest(post('/x?' + 'a=1&'.repeat(1 << 16), '"'.repeat(1 << 20)));
  assert.ok(performance.now() - t0 < 2000);
});

test('쪽 번호로 쓰인 매개변수는 손대 볼 것이 아니다', () => {
  assert.deepEqual(names(post('/api/list', '{"page":1,"size":20,"sort":"name"}'), 'param'), ['sort']);
  assert.deepEqual(names(get('/view?page=about.php&pageIndex=2'), 'param'), ['page']);
});

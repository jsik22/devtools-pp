// 응답 규칙. apix tests/test_rules.py 에서 응답 쪽 규칙의 시험을 옮겼다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { scanResponse } from '../../extension/panel/detect/response.js';
import { addressTemplate } from '../../extension/panel/lib/url.js';
import { mediaType } from '../../extension/panel/lib/http.js';

const b64 = (s) => Buffer.from(s).toString('base64url');
const jwt = (header, payload) => `${b64(JSON.stringify(header))}.${b64(JSON.stringify(payload))}.c2ln`;
const BIG = '<p>내용</p>'.repeat(400);          // 3,600자
const REDIRECT = '<script>location.href="/uat/uia/egovLoginUsr.do";</script><form><input type="text" name="q"></form>';
let body = '';

function rec(method, path, { status = 200, headers = [], text = '', reqHeaders = [], type = '', origin = 'https://h.io' } = {}) {
  body = text;
  const url = origin + path;
  return { id: 1, method, url, host: 'h.io', path, template: addressTemplate(method, url), reqHeaders, resHeaders: headers,
    status, mime: mediaType(headers), type, body: text, bodyState: text ? 'text' : 'none' };
}
const json = (method, path, obj, headers = [], more = {}) => rec(method, path, { headers: [['Content-Type', 'application/json'], ...headers],
  text: typeof obj === 'string' ? obj : JSON.stringify(obj), ...more });
const html = (path, text, headers = [], more = {}) => rec('GET', path, { headers: [['Content-Type', 'text/html; charset=utf-8'], ...headers], text, ...more });
const js = (path, text) => rec('GET', path, { headers: [['Content-Type', 'application/javascript']], text, type: 'script' });
const rules = (r) => scanResponse(r).hits.map((x) => x.rule).sort();
const hit = (r, rule) => scanResponse(r).hits.find((x) => x.rule === rule);
const span = (hits, rule) => { const m = hits.find((x) => x.rule === rule).marks[0]; return [m.start, m.end]; };
const NOSTORE = [['Cache-Control', 'no-store']];

test('값 규칙은 종류별로 따로 낸다', () => {
  const { hits } = scanResponse(json('POST', '/api/member/list', { list: [{ rrn: '900101-1234568', hp: '010-1234-5678' }] }));
  assert.deepEqual(hits.map((x) => x.rule).sort(), ['cache', 'phone', 'rrn']);
  assert.equal(hits.find((x) => x.rule === 'rrn').place, 'POST h.io /api/member/list');
  assert.equal(body.slice(...span(hits, 'rrn')), '900101-1234568');
  assert.deepEqual(hits.find((x) => x.rule === 'rrn').values, [['rrn', '900101-1234568']]);
  assert.equal(hits.find((x) => x.rule === 'rrn').marks[0].part, 'res.body');
});

test('화면 대조에 쓸 개인정보와 문서 여부를 함께 준다', () => {
  const out = scanResponse(html('/me', '<html><body><table><tr><th>성명</th><td>김철수</td></tr></table>02-555-0001</body></html>', NOSTORE));
  assert.deepEqual(out.pii.map((d) => [d.kind, d.value]), [['name', '김철수']]);     // 약한 것(유선 번호)은 견주지 않는다
  assert.equal(out.doc, true);
  assert.equal(scanResponse(json('GET', '/a', { ok: true })).doc, false);
  assert.equal(scanResponse(html('/e', '<html><body>x</body></html>', [], { status: 500 })).doc, false);
});

test('JWT 는 풀어서 약한 점을 적는다', () => {
  const h = hit(json('POST', '/api/auth', { accessToken: jwt({ alg: 'none' }, { sub: 1 }) }), 'jwt');
  assert.deepEqual(h.info.weak, ['alg none', 'no exp']);
  const ok = hit(json('POST', '/api/auth', { accessToken: jwt({ alg: 'HS256' }, { sub: 1, exp: 1800000000 }) }), 'jwt');
  assert.deepEqual([ok.info.weak, ok.info.alg, ok.info.exp], [[], 'HS256', 1800000000]);
  // 더 긴 토큰 값 안의 JWT
  const t = 'eyJhbGciOiJub25lIn0.eyJleHAiOjEsImVtYWlsIjoiYSJ9.';
  const inner = json('GET', '/v1/t', `{"accessToken":"Bearer ${t}"}`);
  const got = hit(inner, 'jwt');
  assert.deepEqual([got.info.weak, got.values], [['alg none'], [['jwt', t]]]);
  assert.equal(body.slice(got.marks[0].start, got.marks[0].end), t);
  assert.equal(rules(inner).includes('token'), false);                               // JWT 는 token 으로 또 세지 않는다
});

test('hidden 입력: 권한·식별자 꼴은 잡고 CSRF 는 뺀다', () => {
  const h = hit(html('/member/view', '<input type="hidden" name="role" value="USER"><input type=hidden name=memberNo value=1042><input type="hidden" name="_csrf" value="' + 'a'.repeat(32) + '"><input type="hidden" name="pageIndex" value="3"><input type="text" name="grade" value="A">'), 'hidden');
  assert.deepEqual(h.info.fields, ['role', 'memberNo']);
  assert.deepEqual(h.marks.map((m) => body.slice(m.start, m.end)), ['USER', '1042']);
});

test('버전 헤더와 쿠키의 자리', () => {
  const hits = scanResponse(html('/main', '<p>x</p>', [['Server', 'Apache/2.4.49'], ['Set-Cookie', 'JSESSIONID=abc; Path=/; Secure']])).hits;
  assert.equal(hits.find((x) => x.rule === 'version').place, 'h.io');
  assert.equal(hits.find((x) => x.rule === 'cookie').place, 'h.io JSESSIONID');
  assert.deepEqual(hits.find((x) => x.rule === 'cookie').info.missing, ['HttpOnly']);
  assert.deepEqual(hits.find((x) => x.rule === 'version').marks, [{ part: 'res.header', index: 1, start: 0, end: 13, label: 'Server' }]);
  assert.deepEqual(hits.find((x) => x.rule === 'cookie').marks[0], { part: 'res.header', index: 2, start: 0, end: 14, label: 'JSESSIONID' });
});

test('본문이 없어도 던지지 않는다', () => assert.deepEqual(scanResponse({ ...json('GET', '/a', {}), body: null, bodyState: 'missing' }).hits.filter((x) => x.place !== 'h.io'), []));

test('헤더 규칙: 버전, 내부 주소, 쿠키', () => {
  const r = html('/', '<html></html>', [['Server', 'Apache/2.4.41'], ['X-Backend', '10.0.0.5'], ['Set-Cookie', 'JSESSIONID=abc; Path=/'], ['X-Powered-By', 'Express']]);
  assert.deepEqual(rules(r), ['cookie', 'header-internal', 'version']);
  assert.deepEqual(hit(r, 'header-internal').values, [['private_ip', '10.0.0.5']]);
  assert.deepEqual(hit(r, 'cookie').info.missing, ['HttpOnly', 'Secure']);
  assert.deepEqual(hit(r, 'version').values, [['version', 'Server: Apache/2.4.41']]);
  assert.deepEqual(rules(html('/', '<html></html>', [['Set-Cookie', 'JSESSIONID=abc; Secure; HttpOnly']])), []);
  // 호스트 이름만 적힌 내부 주소, 지우는 쿠키
  assert.deepEqual(rules(html('/', '<html></html>', [['Via', '1.1 proxy.internal'], ['Set-Cookie', 'JSESSIONID=; Max-Age=0; Path=/']])), ['header-internal']);
});

test('CSRF 쿠키는 세션 쿠키가 아니다. http 에서는 Secure 를 묻지 않는다', () => {
  const plain = { origin: 'http://h.io' };
  assert.deepEqual(rules(html('/', '<html></html>', [['Set-Cookie', 'XSRF-TOKEN=abc123def456; Path=/'], ['Set-Cookie', 'csrftoken=abc123def456'], ['Set-Cookie', 'sidebar_collapsed=1; Path=/']], plain)), []);
  assert.deepEqual(hit(html('/', '<html></html>', [['Set-Cookie', 'connect.sid=s%3Aabc; Path=/']], plain), 'cookie').info.missing, ['HttpOnly']);
});

test('한 헤더에 합쳐 온 쿠키도 하나씩 본다', () => {
  const hits = scanResponse(html('/', '<html></html>', [['Set-Cookie', 'theme=dark; Path=/\nJSESSIONID=abc; Path=/'],
    ['Set-Cookie', 'a=1; Expires=Wed, 09 Dec 2026 10:00:00 GMT, PHPSESSID=x1; Path=/; Secure']])).hits.filter((x) => x.rule === 'cookie');
  assert.deepEqual(hits.map((x) => [x.place, x.info.missing]), [['h.io JSESSIONID', ['HttpOnly', 'Secure']], ['h.io PHPSESSID', ['HttpOnly']]]);
});

test('CORS: 요청의 Origin 을 되돌리며 자격 증명을 허용할 때만', () => {
  const W = 'https://www.example.kr';
  const cors = [['Access-Control-Allow-Origin', W], ['Access-Control-Allow-Credentials', 'true']];
  const a = json('GET', '/v1/x', { ok: true }, cors, { reqHeaders: [['Origin', W]] });
  assert.deepEqual(rules(a), ['cors']);
  assert.equal(hit(a, 'cors').place, 'h.io');
  assert.equal(hit(a, 'cors').marks.length, 2);
  assert.deepEqual(rules(json('GET', '/v1/y', { ok: true }, [['Access-Control-Allow-Origin', '*']], { reqHeaders: [['Origin', W]] })), []);
  assert.deepEqual(rules(json('GET', '/v1/z', { ok: true }, cors)), []);
});

test('캐시: 개인정보나 비밀값이 든 응답에 no-store 도 private 도 없을 때', () => {
  assert.deepEqual(rules(json('GET', '/v1/a', { tel: '010-1234-5678' })), ['cache', 'phone']);
  assert.deepEqual(rules(json('GET', '/v1/b', { tel: '010-1234-5678' }, NOSTORE)), ['phone']);
  assert.deepEqual(rules(json('GET', '/v1/c', { tel: '010-1234-5678' }, [['Cache-Control', 'private, max-age=0']])), ['phone']);
  const h = hit(json('GET', '/v1/a', { tel: '010-1234-5678' }, [['Cache-Control', 'max-age=60']]), 'cache');
  assert.deepEqual([h.place, h.info.template, h.values], ['h.io', 'GET h.io /v1/a', [['phone', '010-1234-5678']]]);
  assert.equal(h.marks[0].part, 'res.header');
});

test('비밀값: 해시, 평문 비밀번호', () => {
  assert.deepEqual(hit(json('GET', '/v1/me', { passwordHash: '$2b$12$' + 'a'.repeat(53) }, NOSTORE), 'secret').values.map((v) => v[0]), ['password_hash']);
  assert.deepEqual(hit(json('GET', '/v1/user', '{"password":"qwerty"}', NOSTORE), 'secret').values, [['password', 'qwerty']]);
});

test('키는 비밀값 꼴이지만 값은 화면 문구나 표시값인 것은 뺀다', () => {
  assert.deepEqual(rules(js('/i18n.js', 'var m={"password":"비밀번호를 입력하세요","passwordConfirm":"Password","apiSecret":"Confirm your secret"};')), []);
  assert.deepEqual(rules(json('GET', '/v1/labels', '{"password":"비밀번호를 입력하세요"}')), []);
  assert.deepEqual(rules(json('GET', '/v1/post', '{"secret":"false","isSecret":"TRUE","token":"null"}')), []);
});

test('스크립트와 스타일 응답에는 secret 과 internal 만 건다', () => {
  const t = 'var c="dev@example.kr 010-1234-5678"; var k="AKIAIOSFODNN7EXAMPLE"; var h="10.1.2.3";';
  assert.deepEqual(rules(js('/app.js', t)), ['secret', 'internal'].sort());
  assert.deepEqual(scanResponse(js('/app.js', t)).pii, []);
  assert.deepEqual(rules(rec('GET', '/a.css', { headers: [['Content-Type', 'text/css']], text: '/* dev@example.kr 900101-1234568 */', type: 'stylesheet' })), []);
});

test('스택은 오류 응답이거나 프레임이 있어야 한다', () => {
  const e = html('/v1/err', 'java.lang.NullPointerException\n\tat com.example.Foo.bar(Foo.java:42) upstream 10.20.30.40', [], { status: 500 });
  assert.deepEqual(rules(e), ['internal', 'stack']);
  assert.deepEqual(hit(e, 'internal').values, [['private_ip', '10.20.30.40']]);
  assert.deepEqual(rules(html('/main.do', '<html><!-- egovframework.com.cmm --></html>')), []);
  assert.deepEqual(rules(html('/e1.do', '<html>org.springframework.web.util</html>', [], { status: 500 })), ['stack']);
  assert.deepEqual(rules(html('/e2.do', '<pre>at a.b.C.run(C.java:7)</pre>')), ['stack']);
});

test('약한 개인정보는 사람을 가리키는 값과 함께 있을 때만 센다', () => {
  // 기관·지점 안내: 이름은 일반 키, 전화는 유선, 주소
  const offices = Array.from({ length: 12 }, (_, i) => ({ name: '강남지점', tel: '02-555-' + String(i).padStart(4, '0'), address: '서울특별시 강남구 테헤란로 ' + i }));
  assert.deepEqual(rules(json('GET', '/v1/offices', offices)), []);
  assert.deepEqual(rules(json('GET', '/v1/i18n', { address: '주소', birthday: '생년월일', name: '이름' })), []);
  assert.deepEqual(rules(json('GET', '/v1/codes', [{ code: '00', name: '서울' }, { code: '01', name: '부산' }])), []);
  assert.deepEqual(rules(html('/v1/form', '<input name="name" value="홍길동">')), []);
  // 사람을 가리키는 값과 함께면 모두 센다
  const r = json('GET', '/v1/member', { hp: '010-1234-5678', tel: '02-555-0001', addr: '서울', brthdy: '19900101' }, NOSTORE);
  assert.deepEqual(rules(r), ['address', 'birth', 'phone']);
  assert.deepEqual(hit(r, 'phone').values, [['phone', '010-1234-5678'], ['phone', '02-555-0001']]);
  assert.deepEqual(scanResponse(r).pii.map((d) => d.value), ['010-1234-5678', '19900101']);
  // 사람을 가리키는 키의 이름은 혼자서도 센다
  assert.deepEqual(rules(json('GET', '/v1/me', { userNm: '김철수' }, NOSTORE)), ['name']);
  assert.deepEqual(rules(html('/me.do', '<table><tr><th>성명</th><td>김철수</td></tr></table>', NOSTORE)), ['name']);
});

test('토큰: hidden 입력, 인라인 스크립트, 응답의 토큰 이름 칸. CSRF 는 뺀다', () => {
  const tok = '9f86d081884c7d659a2feaa0c55ad015';
  const a = html('/a.do', `<input type="hidden" name="evalToken" value="${tok}">`);
  assert.deepEqual([rules(a), hit(a, 'token').values, hit(a, 'token').info.fields], [['token'], [['token', tok]], ['evalToken']]);
  assert.deepEqual(rules(html('/b.do', `<input value="${tok}" name="_csrf" type="hidden">`)), []);
  const s = html('/s.do', '<html><script>var u={"accessToken":"abcd1234efgh5678","_csrf":"zzzz1111yyyy2222"};</script></html>');
  assert.deepEqual(hit(s, 'token').values, [['token', 'abcd1234efgh5678']]);
  assert.deepEqual(hit(json('POST', '/api/login', { accessToken: 'abcd1234efgh5678', tokenType: 'Bearer' }), 'token').info.fields, ['accessToken']);
});

test('HTML 주석 안의 값', () => {
  const r = html('/c.do', '<html><!-- 담당 010-1234-5678 db 10.0.0.9 --><p>ok</p></html>', NOSTORE);
  assert.deepEqual(hit(r, 'comment').values, [['phone', '010-1234-5678'], ['private_ip', '10.0.0.9']]);
  assert.equal(hit(html('/d.do', '<html><p>010-1234-5678</p><!-- todo --></html>', NOSTORE), 'comment'), undefined);
});

test('스크립트로만 막은 화면', () => {
  const g = hit(html('/evl/list.do', '<html>' + REDIRECT + BIG + '</html>'), 'gate');
  assert.deepEqual([g.place, g.info.to, g.info.conditional], ['GET h.io /evl/list.do', '/uat/uia/egovLoginUsr.do', false]);
  assert.equal(body.slice(g.marks[0].start, g.marks[0].end), 'location.href="/uat/uia/egovLoginUsr.do"');
  assert.equal(hit(html('/login.do', REDIRECT + '<input type="password">' + BIG), 'gate'), undefined);   // 로그인 화면
  assert.equal(hit(html('/short.do', REDIRECT), 'gate'), undefined);                                     // 내용이 없다
  assert.equal(hit(html('/plain.do', '<form></form>' + BIG), 'gate'), undefined);
  assert.equal(hit(json('GET', '/v1/help', { html: "<script>location.href='/login.do';</script><form></form>" + BIG }), 'gate'), undefined);
});

test('막았다면서 본문이 큰 응답', () => {
  const b = hit(html('/admin/main.do', '<table></table>' + BIG, [], { status: 403 }), 'blocked');
  assert.deepEqual([b.place, b.info.status], ['GET h.io /admin/main.do', 403]);
  assert.equal(hit(html('/admin/none.do', 'Forbidden', [], { status: 403 }), 'blocked'), undefined);
  assert.equal(hit(html('/login', '<input type="password">' + BIG, [], { status: 401 }), 'blocked'), undefined);
  assert.equal(hit(html('/ok', BIG), 'blocked'), undefined);
});

test('깨끗한 응답에는 아무것도 없다', () => {
  assert.deepEqual(rules(json('GET', '/notice.json', { ok: true, items: [{ title: '공지' }] }, NOSTORE)), []);
  assert.deepEqual(rules(json('GET', '/none', { error: 'not found' }, [], { status: 404 })), []);
  assert.deepEqual(rules(json('GET', '/bad', '{"a":', NOSTORE)), []);
});

test('닫히지 않은 <input 이 되풀이되는 큰 응답에도 느려지지 않는다', () => {
  const text = `<html><body>${'<input '.repeat(20000)}</body></html>`;      // 140KB
  const from = performance.now();
  scanResponse(html('/big', text));
  const ms = performance.now() - from;
  assert.ok(ms < 500, `${Math.round(ms)}ms`);
});

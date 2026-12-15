import test from 'node:test';
import assert from 'node:assert/strict';
import { RULES } from '../../extension/panel/detect/rules.js';
import { createFindings } from '../../extension/panel/detect/findings.js';
import { scanRecord } from '../../extension/panel/detect/scan.js';
import { addressTemplate } from '../../extension/panel/lib/url.js';
import { mediaType } from '../../extension/panel/lib/http.js';

function rec(method, url, { status = 200, headers = [], text = '', id = 1, type = '' } = {}) {
  const full = url.startsWith('http') ? url : 'https://h.io' + url;
  const u = new URL(full);
  return { id, method, url: full, host: u.host, path: u.pathname + u.search, template: addressTemplate(method, full), reqHeaders: [], resHeaders: headers,
    reqBody: null, status, mime: mediaType(headers), type, body: text, bodyState: text ? 'text' : 'none', inScope: true };
}
const html = (path, text, headers = [], id = 1, more = {}) => rec('GET', path, { headers: [['Content-Type', 'text/html'], ...headers], text: `<html><body>${text}</body></html>`, id, ...more });
const json = (method, path, obj, id = 1, headers = []) => rec(method, path, { headers: [['Content-Type', 'application/json'], ...headers], text: JSON.stringify(obj), id });
const get = (url) => rec('GET', url);
const put = (f, r) => f.put(r, scanRecord(r, { firstParty: 'h.io' }));
const all = (f) => f.list().groups.flatMap((g) => g.findings);
const findAll = (f, rule) => all(f).filter((x) => x.rule === rule);
const find = (f, rule) => findAll(f, rule)[0];
const NOSTORE = [['Cache-Control', 'no-store']];
const FOOTER = '<div id="footer"><address>대표전화 044-123-4567 팩스 044-123-4568</address><a href="mailto:webmaster@example.kr">webmaster@example.kr</a></div>';

test('같은 규칙과 자리는 한 줄이다', () => {
  const f = createFindings();
  for (let i = 1; i <= 40; i++) put(f, html('/p' + i, '<p>x</p>', [['Server', 'Apache/2.4.49']], i));
  const config = f.list().groups.find((g) => g.id === 'config').findings;
  assert.deepEqual(config.map((x) => [x.rule, x.place, x.records.length]), [['version', 'h.io', 40]]);
  assert.deepEqual([config[0].title, config[0].kind, config[0].host, config[0].key], ['Server version in header', 'VERSION', 'h.io', 'version h.io']);
});

test('서로 다른 값과 응답의 수를 센다', () => {
  const f = createFindings();
  put(f, json('POST', '/api/member/list', { list: [{ hp: '010-1234-5678' }, { hp: '010-2222-3333' }] }, 1));
  put(f, json('POST', '/api/member/list', { list: [{ hp: '010-1234-5678' }] }, 2));
  const x = find(f, 'phone');
  assert.deepEqual([x.distinct, x.records], [2, [1, 2]]);
  assert.deepEqual([x.title, x.group, x.place, x.host], ['Phone number', 'exposed', 'POST h.io /api/member/list', 'h.io']);
  assert.equal(typeof x.why, 'string');
  assert.ok(x.why.length > 10);
});

test('묶음은 기본 셋에 내 규칙이 뒤따르고, 규칙에 적힌 차례, 그다음 자리 이름순이다', () => {
  const f = createFindings();
  put(f, json('GET', '/b', { email: 'kim@example.kr', hp: '010-1234-5678' }, 1));
  put(f, json('GET', '/a', { email: 'lee@example.kr' }, 2));
  put(f, rec('GET', '/api/order/20411', { id: 3 }));
  const { groups } = f.list();
  assert.deepEqual(groups.map((g) => [g.id, g.title]), [['exposed', 'Exposed in responses'], ['config', 'Headers & cookies'], ['testing', 'Worth testing'], ['custom', 'My rules']]);
  assert.deepEqual(groups[0].findings.map((x) => [x.rule, x.place]), [['phone', 'GET h.io /b'], ['email', 'GET h.io /a'], ['email', 'GET h.io /b']]);
  assert.deepEqual(groups[2].findings.map((x) => [x.rule, x.title]), [['id', 'Sequential identifier']]);
  assert.equal(groups[1].findings[0].rule, 'cache');
});

test('여러 화면에 똑같이 나오는 연락처는 접어 둔다', () => {
  const f = createFindings();
  for (let i = 1; i <= 6; i++) put(f, html('/page' + i, '<footer>대표전화 02-1234-5678</footer><p>담당 010-9999-000' + i + '</p>', [], i));
  assert.deepEqual(f.list().common.map((c) => [c.kind, c.value, c.pages]), [['phone', '02-1234-5678', 6]]);
  assert.equal(findAll(f, 'phone').every((x) => !x.values.some((v) => v[1] === '02-1234-5678')), true);
  assert.equal(findAll(f, 'phone').length, 6);
});

test('바닥글의 연락처만 있는 화면은 발견이 아니다', () => {
  const f = createFindings();
  for (let i = 1; i <= 6; i++) put(f, html(`/p${i}.do`, FOOTER, [], i));
  put(f, html('/staff.do', '<td>010-2222-3333</td>' + FOOTER, [], 7));
  put(f, json('GET', '/site.json', { tel: '044-123-4567' }, 8));
  assert.deepEqual(all(f).map((x) => [x.rule, x.place, x.records, x.values]),
    [['phone', 'GET h.io /staff.do', [7], [['phone', '010-2222-3333']]], ['cache', 'h.io', [7], [['phone', '010-2222-3333']]]]);
  assert.deepEqual(f.list().common.map((c) => c.value).sort(), ['044-123-4567', '044-123-4568', 'webmaster@example.kr']);
});

test('오류 답과 몇 화면에만 나오는 값은 공통 값이 아니다', () => {
  const few = createFindings();                       // 네 틀뿐이면 공통 영역으로 보지 않는다
  for (let i = 1; i <= 4; i++) put(few, html(`/p${i}.do`, FOOTER, [], i));
  assert.equal(findAll(few, 'email').length, 4);
  const minority = createFindings();                  // 다섯 틀에 나오지만 문서 틀의 절반이 안 된다
  for (let i = 1; i <= 5; i++) put(minority, html(`/member/tab${i}.do`, '010-2222-3333', [], i));
  for (let i = 6; i <= 11; i++) put(minority, html(`/etc${i}.do`, '본문', [], i));
  assert.equal(findAll(minority, 'phone').length, 5);
  const errors = createFindings();                    // 오류 화면은 문서 틀로 세지 않는다
  for (let i = 1; i <= 6; i++) put(errors, html(`/p${i}.do`, FOOTER, [], i));
  for (let i = 7; i <= 20; i++) put(errors, html(`/guess${i}`, 'Not found', [], i, { status: 404 }));
  assert.deepEqual(all(errors), []);
});

test('모든 화면에 되풀이되는 사람의 값은 남는다', () => {
  const f = createFindings();
  const user = '<script>var loginUser = {"userNm":"김철수","ihidnum":"900101-1234568","mbtlnum":"010-1234-5678"};</script>';
  for (let i = 1; i <= 6; i++) put(f, html(`/tab${i}.do`, user + FOOTER, NOSTORE, i));
  assert.deepEqual([...new Set(all(f).map((x) => x.rule))], ['rrn', 'name']);
  assert.equal(findAll(f, 'rrn').length, 6);
});

test('사이트가 주소로 쓰는 첫 마디 아래의 경로는 서버 경로가 아니다', () => {
  const f = createFindings();
  put(f, html('/home/kor/main.do', '<script>$.ajax({url:"/home/kor/api/list.do"});</script><!-- /home/kor/bbs/old/list.do -->', [], 1));
  put(f, rec('GET', '/js/app.js', { headers: [['Content-Type', 'application/javascript']], text: 'fetch("/home/kor/api/items");var v="/home/kor/bbs/view.do";', id: 2, type: 'script' }));
  assert.deepEqual(all(f), []);
  put(f, html('/home/kor/err.do', '<pre>File not found: /home/tomcat/webapps/ROOT/WEB-INF/jsp/x.jsp</pre>', [], 3));
  put(f, json('GET', '/v1/conf', { uploadDir: '/srv/app/upload/files' }, 4, NOSTORE));
  assert.deepEqual(findAll(f, 'internal').map((x) => [x.place, x.values]), [
    ['GET h.io /home/kor/err.do', [['server_path', '/home/tomcat/webapps/ROOT/WEB-INF/jsp/x.jsp']]],
    ['GET h.io /v1/conf', [['server_path', '/srv/app/upload/files']]]]);
});

test('기록을 버리면 발견에서도 빠진다', () => {
  const f = createFindings(); put(f, json('GET', '/a', { email: 'kim@example.kr' }, 1)); f.remove(1);
  assert.equal(f.list().groups.every((g) => g.findings.length === 0), true);
});

test('NEW 는 markSeen 뒤에 생긴 것에만 붙는다', () => {
  const f = createFindings(); put(f, json('GET', '/a', { email: 'kim@example.kr' }, 1));
  assert.equal(f.list().groups[0].findings[0].isNew, false);
  f.markSeen();
  put(f, json('GET', '/b', { email: 'lee@example.kr' }, 2));
  assert.deepEqual(f.list().groups[0].findings.map((x) => [x.place, x.isNew]), [['GET h.io /a', false], ['GET h.io /b', true]]);
});

test('쿠키의 제목은 빠진 속성에 맞춘다', () => {
  const f = createFindings();
  put(f, html('/', 'x', [['Set-Cookie', 'JSESSIONID=abc; Path=/; Secure']], 1));
  put(f, html('/b', 'x', [['Set-Cookie', 'PHPSESSID=abc; Path=/']], 2));
  assert.deepEqual(findAll(f, 'cookie').map((x) => [x.place, x.title]),
    [['h.io JSESSIONID', 'Session cookie without HttpOnly'], ['h.io PHPSESSID', 'Session cookie without HttpOnly and Secure']]);
});

test('규칙마다 묶음, 종류, 제목, 까닭이 있다', () => {
  for (const [rule, def] of Object.entries(RULES)) {
    assert.ok(['exposed', 'config', 'testing'].includes(def.group), rule);
    assert.match(def.kind, /^[A-Z]+$/, rule);
    const sample = { rule, place: 'GET h.io /a', host: 'h.io', records: [1], distinct: 1, values: [['x', 'y']], infos: [{ missing: ['HttpOnly'], weak: [], fields: ['a'], status: 403, length: 4000, to: '/login', template: 'GET h.io /a', cacheControl: '' }] };
    assert.equal(typeof (typeof def.title === 'function' ? def.title(sample) : def.title), 'string', rule);
    assert.ok(def.why(sample).length > 10, rule);
  }
});

test('요청 쪽 힌트는 검사 중인 사이트의 요청에만 낸다', () => {
  assert.deepEqual(scanRecord(get('https://ads.example.net/x?userId=7'), { firstParty: 'h.io' }).hits.filter((x) => RULES[x.rule].group === 'testing'), []);
  assert.deepEqual(scanRecord(get('https://api.h.io/x?userId=7'), { firstParty: 'h.io' }).hits.map((x) => x.rule), ['id']);
  assert.deepEqual(scanRecord(get('https://ads.example.net/x?userId=7'), {}).hits.map((x) => x.rule), ['id']);
});

test('규칙이 던져도 기록 하나만 건너뛴다', () => {
  assert.deepEqual(scanRecord({ id: 1 }, { firstParty: 'h.io' }).hits, []);
  const bad = { get url() { throw new Error('boom'); } };
  const out = scanRecord(bad, { firstParty: 'h.io' });
  assert.deepEqual([out.hits, out.pii, typeof out.error], [[], [], 'string']);
  const f = createFindings(); f.put({ id: 9, host: 'h.io', template: 'GET h.io /a' }, out);
  assert.deepEqual(all(f), []);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { extractAddresses, uncalled, createLinks } from '../../extension/panel/crawl/links.js';
import { addressTemplate } from '../../extension/panel/lib/url.js';

const rec = (method, url, more = {}) => ({ method, url, template: addressTemplate(method, url), ...more });
const pairs = (list) => list.map((a) => [a.url, a.kind]);
const JS = 'fetch("/api/member/detail?id="+id); var u = \'/board/list.do\'; axios.post(`/api/order/save`); x = "https://cdn.io/a.js"; y = "/static/app.css"; z = "a/b"; w = "/";';

test('따옴표 안의 주소 꼴 글을 뽑는다', () => {
  assert.deepEqual(pairs(extractAddresses(JS, 'https://h.io/main')), [['https://h.io/api/member/detail', 'api'], ['https://h.io/board/list.do', 'page'], ['https://h.io/api/order/save', 'api']]);
});

test('주소 꼴이 아닌 것은 받지 않는다', () => {
  const js = 'a = "/"; b = "//cdn.io/x"; c = "/a b"; d = "/img/logo.PNG"; e = "</div>"; f = "/^[a-z]+$/"; g = "/*"; h = "/\\\\d+/g"; i = "/a/b" + "/c/d"; j = "/x/../../etc"; k = "/api/v1/list#top";';
  assert.deepEqual(pairs(extractAddresses(js, 'https://h.io/main')), [['https://h.io/a/b', 'api'], ['https://h.io/c/d', 'api'], ['https://h.io/api/v1/list', 'api']]);
});

test('같은 주소는 한 번만. 템플릿의 변수 자리는 숫자 자리로 본다', () => {
  const js = 'a("/api/user/list"); b("/api/user/list?x=1"); c(`/api/user/${id}/detail`); d(`/view/${name}.jsp`); e("\\/api\\/esc\\/path");';
  assert.deepEqual(pairs(extractAddresses(js, 'https://h.io/main')), [['https://h.io/api/user/list', 'api'], ['https://h.io/api/user/0/detail', 'api'], ['https://h.io/view/0.jsp', 'page'], ['https://h.io/api/esc/path', 'api']]);
});

test('HTML 의 속성에 적힌 주소도 뽑는다. 웹 주소가 아닌 바탕에서는 뽑지 않는다', () => {
  assert.deepEqual(pairs(extractAddresses('<a href="/notice/view.do?id=3">x</a><form action=\'/login/proc.jsp\'>', 'https://h.io:8443/a/b')), [['https://h.io:8443/notice/view.do', 'page'], ['https://h.io:8443/login/proc.jsp', 'page']]);
  assert.deepEqual(extractAddresses(JS, 'about:blank'), []);
  assert.deepEqual(extractAddresses(null, 'https://h.io/'), []);
});

test('한 번도 불리지 않은 것만 남긴다', () => {
  const found = extractAddresses(JS, 'https://h.io/main');
  assert.deepEqual(uncalled(found, [rec('GET', 'https://h.io/api/member/detail?id=3')]).map((u) => u.template), ['GET h.io /board/list.do', 'GET h.io /api/order/save']);
  // 메서드가 달라도 불린 것이다. 다른 호스트의 같은 경로는 불린 것이 아니다
  assert.deepEqual(uncalled(found, [rec('POST', 'https://h.io/api/order/save'), rec('GET', 'https://x.io/board/list.do')]).map((u) => [u.template, u.kind]), [['GET h.io /api/member/detail', 'api'], ['GET h.io /board/list.do', 'page']]);
  // 틀이 같으면 불린 것이다
  assert.deepEqual(uncalled(extractAddresses('a(`/api/user/${id}/detail`)', 'https://h.io/'), [rec('GET', 'https://h.io/api/user/77/detail')]), []);
});

test('큰 스크립트도 1초 안에 훑는다', () => {
  const chunk = 'function f(a){return a+"x"+\'y\'+`z`+"/api/item/list"+/ab+c/.test(a)}var s="' + 'q'.repeat(400) + '";\n';
  const big = chunk.repeat(Math.ceil(2 * 1024 * 1024 / chunk.length)) + '"' + '/a'.repeat(200000);
  const t = performance.now();
  const out = extractAddresses(big, 'https://h.io/');
  assert.ok(performance.now() - t < 1000, `${Math.round(performance.now() - t)} ms`);
  assert.deepEqual(pairs(out), [['https://h.io/api/item/list', 'api']]);
});

test('모아 두기: 스크립트와 HTML 응답만, 기록마다 한 번 훑는다', () => {
  const links = createLinks();
  const doc = { id: 1, url: 'https://h.io/main', type: 'document', mime: 'text/html', body: '<a href="/board/list.do">', bodyState: 'text' };
  const js = { id: 2, url: 'https://h.io/js/app.js', type: 'script', mime: 'application/javascript', body: 'f("/api/a/b")', bodyState: 'text' };
  const json = { id: 3, url: 'https://h.io/api/x', type: 'xhr', mime: 'application/json', body: '{"u":"/api/secret/path"}', bodyState: 'text' };
  const pending = { id: 4, url: 'https://h.io/js/b.js', type: 'script', mime: 'text/javascript', body: null, bodyState: 'pending' };
  assert.deepEqual([doc, js, json, pending].map((r) => links.scan(r)), [true, true, false, false]);
  assert.equal(links.scan(js), false);
  pending.body = 'g("/api/c/d")'; pending.bodyState = 'text';
  assert.equal(links.scan(pending), true);
  assert.deepEqual(links.found().map((a) => a.url), ['https://h.io/board/list.do', 'https://h.io/api/a/b', 'https://h.io/api/c/d']);
  links.clear();
  assert.deepEqual(links.found(), []);
});

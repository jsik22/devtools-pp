import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitUrl, isId, pathTemplate, addressTemplate, bare, sameSite } from '../../extension/panel/lib/url.js';

test('식별자 꼴 조각을 자리 표시로 바꾼다', () => {
  assert.equal(pathTemplate('/api/order/20411'), '/api/order/{n}');
  assert.equal(pathTemplate('/u/3f2a9c1e-8b7d-4e2a-9c1e-3f2a9c1e8b7d/x'), '/u/{id}/x');
  assert.equal(pathTemplate('/f/0123456789abcdef0123'), '/f/{id}');
  assert.equal(pathTemplate('/cal/2026-12-01'), '/cal/{id}');
  assert.equal(pathTemplate('/bbs/BBSMSTR_000000000001'), '/bbs/{id}');
  assert.equal(pathTemplate('/api/getUserInfoV2ForMobileApp'), '/api/getUserInfoV2ForMobileApp');
  assert.equal(pathTemplate('/a;jsessionid=ABC123/b'), '/a/b');
  assert.equal(pathTemplate(''), '/');
});

test('식별자가 아닌 조각은 그대로 둔다', () => {
  for (const seg of ['v2', 'list', 'main.do', 'a1b2', 'order-items', 'deadbeef', '1.5', ''])
    assert.equal(isId(seg), false, seg);
  for (const seg of ['7', '0042', '3f2a9c1e-8b7d-4e2a-9c1e-3f2a9c1e8b7d', 'A1B2C3D4E5F60718', 'eyJhbGciOiJIUzI1NiJ9x9', '2026.12', 'FILE_000000000000123'])
    assert.equal(isId(seg), true, seg);
});

test('주소 틀은 메서드, 호스트, 경로 틀이다', () => {
  assert.equal(addressTemplate('get', 'https://Portal.Example.com/api/order/7?x=1#f'), 'GET portal.example.com /api/order/{n}');
  assert.equal(addressTemplate('POST', 'http://h:8080/a'), 'POST h:8080 /a');
  assert.equal(addressTemplate('GET', 'https://h:443/a'), 'GET h /a');
  assert.equal(addressTemplate('GET', 'not a url'), 'GET - not a url');
});

test('주소를 나눈다', () => {
  assert.deepEqual(splitUrl('https://Portal.Example.com:8443/a/b;jsessionid=X?x=1&y=2#frag'),
    { scheme: 'https', host: 'portal.example.com:8443', hostname: 'portal.example.com', port: '8443', pathname: '/a/b;jsessionid=X', search: '?x=1&y=2', hash: '#frag' });
  assert.equal(splitUrl('http://h').pathname, '/');
  assert.equal(splitUrl('wss://h/socket').scheme, 'wss');
});

test('웹 주소가 아니면 null 이다', () => {
  for (const u of ['data:text/plain,hi', 'blob:https://h/1', 'chrome-extension://abc/x.js', 'about:blank', '', 'http://', null, undefined, 42])
    assert.equal(splitUrl(u), null, String(u));
});

test('쿼리, 조각, 세션 조각을 뗀 주소', () => {
  assert.equal(bare('https://H.io/a;jsessionid=8F3A?x=1#f'), 'https://h.io/a');
  assert.equal(bare('http://h.io:8080/'), 'http://h.io:8080/');
  assert.equal(bare('nope'), 'nope');
});

test('같은 사이트인지 본다', () => {
  assert.equal(sameSite('api.example.co.kr', 'www.example.co.kr'), true);
  assert.equal(sameSite('a.example.com', 'example.com'), true);
  assert.equal(sameSite('example.com', 'notexample.com'), false);
  assert.equal(sameSite('a.co.kr', 'b.co.kr'), false);
  assert.equal(sameSite('127.0.0.1:3000', '127.0.0.1:3000'), true);
  assert.equal(sameSite('127.0.0.1', 'localhost'), false);
  assert.equal(sameSite('portal.example.com:8443', 'api.example.com'), true);
});

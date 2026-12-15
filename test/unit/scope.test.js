import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseScope, hostScope, addToScope } from '../../extension/panel/lib/scope.js';

const t = (scope, url) => parseScope(scope).test(url);

test('비우면 전부다', () => {
  assert.equal(parseScope('  ').empty, true);
  assert.equal(parseScope(' , ').empty, true);
  assert.equal(t('', 'https://x.io/'), true);
  assert.equal(parseScope('a.com').empty, false);
});

test('호스트는 통째로 같거나 점 뒤쪽이 같아야 한다', () => {
  assert.equal(t('example.com', 'https://example.com/x'), true);
  assert.equal(t('example.com', 'https://www.example.com/'), true);
  assert.equal(t('example.com', 'http://example.com:8080/'), true);
  assert.equal(t('Example.COM', 'https://example.com/'), true);
  assert.equal(t('example.com', 'https://notexample.com/'), false);
  assert.equal(t('example.com', 'https://example.com.evil.net/'), false);
  assert.equal(t('example.com', 'https://evil.net/example.com/'), false);
  assert.equal(t('example.com', 'https://evil.net/?u=example.com'), false);
});

test('*. 은 아래 호스트만이다', () => {
  assert.equal(t('*.example.com', 'https://www.example.com/'), true);
  assert.equal(t('*.example.com', 'https://a.b.example.com/'), true);
  assert.equal(t('*.example.com', 'https://example.com/'), false);
  assert.equal(t('*.example.com', 'https://notexample.com/'), false);
});

test('호스트 가운데의 별표', () => {
  assert.equal(t('api*.example.com', 'https://api2.example.com/'), true);
  assert.equal(t('api*.example.com', 'https://www.example.com/'), false);
  assert.equal(t('*', 'https://anything.io/x'), true);
});

test('경로 무늬와 포트', () => {
  assert.equal(t('api.example.com/v1/*', 'https://api.example.com/v1/users'), true);
  assert.equal(t('api.example.com/v1/*', 'https://api.example.com/v2/users'), false);
  assert.equal(t('api.example.com/v1', 'https://api.example.com/v1'), true);
  assert.equal(t('api.example.com/v1', 'https://api.example.com/v1/users?x=1'), true);
  assert.equal(t('api.example.com/v1', 'https://api.example.com/v10'), false);
  assert.equal(t('api.example.com/v1/', 'https://api.example.com/v1/users'), true);
  assert.equal(t('api.example.com/*/admin', 'https://api.example.com/x/admin/users'), true);
  assert.equal(t('example.com:8443', 'https://example.com/'), false);
  assert.equal(t('example.com:8443', 'https://example.com:8443/'), true);
  assert.equal(t('example.com:443', 'https://example.com/'), true);
  assert.equal(t('example.com:80', 'http://example.com/'), true);
});

test('붙여 넣은 주소도 무늬로 받는다', () => {
  assert.equal(t('https://portal.example.com/app/', 'https://portal.example.com/app/main'), true);
  assert.equal(t('https://portal.example.com/app/', 'https://portal.example.com/other'), false);
});

test('쉼표로 여럿, 웹 주소가 아니면 범위 밖', () => {
  assert.equal(t('a.com, b.com', 'https://b.com/'), true);
  assert.equal(t('a.com,b.com', 'https://c.com/'), false);
  assert.equal(t('a.com', 'data:text/plain,a.com'), false);
  assert.equal(t('', 'data:text/plain,hi'), false);
  assert.equal(t('a.com', 'not a url'), false);
});

test('정규식 글자가 든 무늬에도 던지지 않는다', () => {
  assert.equal(t('a.com/(x', 'https://a.com/(x/y'), true);
  assert.equal(t('[', 'https://a.com/'), false);
  assert.equal(t('a+b.com', 'https://aab.com/'), false);
});

test('화면 주소에서 범위를 만든다', () => {
  assert.equal(hostScope('https://Portal.Example.com:8443/main?x=1'), 'portal.example.com:8443');
  assert.equal(hostScope('about:blank'), '');
});

test('범위에 호스트를 더한다', () => {
  assert.equal(addToScope('a.com', 'api.b.com'), 'a.com, api.b.com');
  assert.equal(addToScope('', 'b.com'), 'b.com');
  assert.equal(addToScope('a.com, b.com', 'www.b.com'), 'a.com, b.com');
});

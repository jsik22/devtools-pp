import { test } from 'node:test';
import assert from 'node:assert/strict';
import { headerValue, headerValues, mediaType, textLike, looksBinary, parseSetCookies, formatBytes, rawRequest, rawResponse } from '../../extension/panel/lib/http.js';

const rec = {
  method: 'POST', url: 'https://h.io/api/x?y=1', httpVersion: 'HTTP/2',
  reqHeaders: [[':authority', 'h.io'], [':method', 'POST'], ['Content-Type', 'application/json']],
  reqBody: '{"a":1}',
  status: 200, statusText: 'OK',
  resHeaders: [['content-type', 'Application/JSON; charset=utf-8'], ['set-cookie', 'A=1; Path=/; HttpOnly\nB=2; Secure']],
  body: '{"ok":true}',
};

test('헤더 찾기는 대소문자를 가리지 않는다', () => {
  assert.equal(headerValue(rec.resHeaders, 'Content-Type'), 'Application/JSON; charset=utf-8');
  assert.equal(headerValue(rec.resHeaders, 'x-none'), null);
  assert.equal(headerValue(undefined, 'x'), null);
  assert.deepEqual(headerValues([['Set-Cookie', 'a=1'], ['X', 'y'], ['set-cookie', 'b=2']], 'SET-COOKIE'), ['a=1', 'b=2']);
  assert.equal(mediaType(rec.resHeaders), 'application/json');
  assert.equal(mediaType([]), '');
});

test('글로 볼 본문인지 가른다', () => {
  for (const [m, ty, want] of [
    ['application/json', 'xhr', true], ['application/vnd.api+json', 'fetch', true], ['text/html', 'document', true],
    ['application/x-www-form-urlencoded', 'xhr', true], ['TEXT/HTML; charset=euc-kr', 'document', true],
    ['', 'script', true], ['', 'xhr', true], ['x-unknown', 'fetch', true], ['', 'image', false], ['', 'other', false],
    ['image/png', 'image', false], ['image/svg+xml', 'image', false], ['font/woff2', 'font', false],
    ['application/octet-stream', 'fetch', false], ['video/mp4', 'media', false], ['application/pdf', 'document', false]])
    assert.equal(textLike(m, ty), want, m + ' ' + ty);
});

test('Set-Cookie 를 쿠키별로 나눈다', () => {
  assert.deepEqual(parseSetCookies('A=1; Path=/; HttpOnly\nB=2; Secure').map((c) => [c.name, c.value, c.attrs.map((a) => a.toLowerCase())]),
    [['A', '1', ['path=/', 'httponly']], ['B', '2', ['secure']]]);
  assert.deepEqual(parseSetCookies('S=a; Expires=Wed, 21 Oct 2026 07:28:00 GMT; Secure').map((c) => c.name), ['S']);
  assert.deepEqual(parseSetCookies('a=1, b=x=y; HttpOnly').map((c) => [c.name, c.value]), [['a', '1'], ['b', 'x=y']]);
  assert.deepEqual(parseSetCookies(''), []);
  assert.deepEqual(parseSetCookies(null), []);
});

test('크기를 읽기 좋게 적는다', () => {
  assert.deepEqual([0, 512, 1536, 3 * 1048576, -1, null].map(formatBytes), ['0 B', '512 B', '1.5 KB', '3.0 MB', '', '']);
});

test('요청 원문: 가짜 헤더는 빼고 Host 를 넣는다', () => {
  const raw = rawRequest(rec);
  assert.equal(raw.text, 'POST /api/x?y=1 HTTP/2\nHost: h.io\nContent-Type: application/json\n\n{"a":1}');
  assert.equal(raw.text.slice(raw.bodyStart), '{"a":1}');
  assert.deepEqual(raw.offsetOf({ part: 'req.body', start: 1, end: 4 }).map((n) => n - raw.bodyStart), [1, 4]);
  const [s, e] = raw.offsetOf({ part: 'req.url', start: 'https://h.io/api/x?'.length, end: 'https://h.io/api/x?y=1'.length });
  assert.equal(raw.text.slice(s, e), 'y=1');
  const [hs, he] = raw.offsetOf({ part: 'req.header', index: 2, start: 0, end: 11 });
  assert.equal(raw.text.slice(hs, he), 'application');
  assert.equal(raw.offsetOf({ part: 'req.header', index: 0, start: 0, end: 2 }), null);   // 원문에 없는 가짜 헤더
  assert.equal(raw.offsetOf({ part: 'req.header', index: 9, start: 0, end: 2 }), null);
  assert.equal(raw.offsetOf({ part: 'res.body', start: 0, end: 1 }), null);
});

test('요청 원문: Host 헤더가 있으면 그대로 두고, 본문이 없으면 헤더에서 끝난다', () => {
  const raw = rawRequest({ method: 'GET', url: 'http://h.io:8080/a#frag', httpVersion: 'HTTP/1.1', reqHeaders: [['Host', 'h.io:8080'], ['Accept', '*/*']], reqBody: null });
  assert.equal(raw.text, 'GET /a HTTP/1.1\nHost: h.io:8080\nAccept: */*');
  assert.equal(raw.bodyStart, raw.text.length);
  assert.equal(rawRequest({ method: 'GET', url: 'https://h.io', reqHeaders: [] }).text, 'GET / HTTP/1.1\nHost: h.io');
});

test('응답 원문', () => {
  const raw = rawResponse(rec);
  assert.equal(raw.text, 'HTTP/2 200 OK\ncontent-type: Application/JSON; charset=utf-8\nset-cookie: A=1; Path=/; HttpOnly\nset-cookie: B=2; Secure\n\n{"ok":true}');
  assert.equal(raw.text.slice(raw.bodyStart), '{"ok":true}');
  const [s, e] = raw.offsetOf({ part: 'res.body', start: 2, end: 4 });
  assert.equal(raw.text.slice(s, e), 'ok');
  assert.equal(rawResponse({ ...rec, notSent: true, status: 0, resHeaders: [], body: null }).text, '');
  assert.equal(rawResponse({ ...rec, statusText: '', body: null, resHeaders: [] }).text, 'HTTP/2 200');
});

test('줄바꿈으로 합쳐 온 Set-Cookie 의 자리도 맞게 옮긴다', () => {
  const raw = rawResponse(rec);
  const joined = rec.resHeaders[1][1];
  const at = joined.indexOf('B=2');
  const [s, e] = raw.offsetOf({ part: 'res.header', index: 1, start: at, end: at + 3 });
  assert.equal(raw.text.slice(s, e), 'B=2');
  const [s2, e2] = raw.offsetOf({ part: 'res.header', index: 1, start: 0, end: 3 });
  assert.equal(raw.text.slice(s2, e2), 'A=1');
  const [s3, e3] = raw.offsetOf({ part: 'res.header', index: 0 });           // 범위가 없으면 값 전체
  assert.equal(raw.text.slice(s3, e3), 'Application/JSON; charset=utf-8');
});

test('글꼴·그림·미디어로 쓰인 응답은 유형이 글이어도 글로 보지 않는다', () => {
  for (const type of ['font', 'Font', 'image', 'media']) assert.equal(textLike('text/html', type), false, type);
  assert.equal(textLike('text/html', 'document'), true);
});

test('깨진 글자와 제어 문자가 많은 글은 글이 아니다', () => {
  assert.equal(looksBinary('wOFF\u0000\u0001\u0000\u0000��\u0003�\u0010�'.repeat(20)), true);
  assert.equal(looksBinary('{"a":"한글","b":[1,2,3]}\n\t<html>\r\n'), false);
  assert.equal(looksBinary('정상 글 가운데 깨진 글자 � 하나'.repeat(5)), false);
  assert.equal(looksBinary(''), false);
});

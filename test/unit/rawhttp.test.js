import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRawRequest, parseRawResponse } from '../../extension/panel/lib/rawhttp.js';
import { rawRequest, rawResponse } from '../../extension/panel/lib/http.js';

test('요청 원문을 나눈다', () => {
  const r = parseRawRequest('POST /api/save?x=1 HTTP/1.1\nHost: h.io\nContent-Type: application/json\nX-Time: 12:30:00\n\n{"a":1}\n\n{"b":2}');
  assert.deepEqual(r, { method: 'POST', target: '/api/save?x=1', version: 'HTTP/1.1',
    headers: [['Host', 'h.io'], ['Content-Type', 'application/json'], ['X-Time', '12:30:00']], body: '{"a":1}\n\n{"b":2}' });
});

test('CRLF 로 적은 글, 본문 없는 글, 판 번호 없는 시작 줄', () => {
  assert.deepEqual(parseRawRequest('GET /a HTTP/2\r\nHost: h.io\r\n\r\n'), { method: 'GET', target: '/a', version: 'HTTP/2', headers: [['Host', 'h.io']], body: '' });
  assert.deepEqual(parseRawRequest('PROPFIND https://h.io/dav/'), { method: 'PROPFIND', target: 'https://h.io/dav/', version: 'HTTP/1.1', headers: [], body: '' });
  assert.deepEqual(parseRawRequest('GET /a b HTTP/1.1\nA:1').target, '/a b');          // 주소의 빈칸은 그대로 둔다
  assert.deepEqual(parseRawRequest('GET /a\nA:1\nB:   two  ').headers, [['A', '1'], ['B', 'two']]);
});

test('읽을 수 없는 요청 원문은 null', () => {
  for (const text of ['', '   ', 'GET', '/only/path', 'GET /a HTTP/1.1\nno colon here\n\nx', 'GET /a\n: empty-name']) assert.equal(parseRawRequest(text), null, JSON.stringify(text));
});

test('만든 원문을 다시 읽으면 같은 요청이다', () => {
  const record = { method: 'POST', url: 'https://h.io:8443/a/b?c=d', httpVersion: 'HTTP/1.1', reqHeaders: [['Content-Type', 'text/plain'], ['Cookie', 'a=1; b=2']], reqBody: 'line1\n\nline3' };
  const back = parseRawRequest(rawRequest(record).text);
  assert.deepEqual(back, { method: 'POST', target: '/a/b?c=d', version: 'HTTP/1.1', headers: [['Host', 'h.io:8443'], ...record.reqHeaders], body: record.reqBody });
});

test('응답 원문을 나눈다', () => {
  assert.deepEqual(parseRawResponse('HTTP/1.1 404 Not Found\nContent-Type: text/html\nSet-Cookie: a=1\nSet-Cookie: b=2\n\n<p>x</p>'),
    { version: 'HTTP/1.1', status: 404, statusText: 'Not Found', headers: [['Content-Type', 'text/html'], ['Set-Cookie', 'a=1'], ['Set-Cookie', 'b=2']], body: '<p>x</p>' });
  assert.deepEqual(parseRawResponse('HTTP/2 204'), { version: 'HTTP/2', status: 204, statusText: '', headers: [], body: '' });
  const record = { httpVersion: 'HTTP/1.1', status: 200, statusText: 'OK', resHeaders: [['Content-Type', 'application/json']], body: '{"a":1}' };
  assert.deepEqual(parseRawResponse(rawResponse(record).text), { version: 'HTTP/1.1', status: 200, statusText: 'OK', headers: record.resHeaders, body: record.body });
  for (const text of ['', 'OK', 'HTTP/1.1 abc', 'HTTP/1.1 99', 'HTTP/1.1 200 OK\nbroken']) assert.equal(parseRawResponse(text), null, JSON.stringify(text));
});

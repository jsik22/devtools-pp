import test from 'node:test';
import assert from 'node:assert/strict';
import { exportFile, importFile, exportName } from '../../extension/panel/lib/exchange.js';

const rec = (id, more = {}) => ({ id, by: 'you', time: '2026-12-15T01:00:00.000Z', ms: 12, method: 'POST', url: `https://h.io/api/a/${id}?x=1`, host: 'h.io', path: `/api/a/${id}?x=1`,
  template: 'POST h.io /api/a/{n}', inScope: true, page: 'https://h.io/', reqHeaders: [['Cookie', 'S=1'], ['Cookie', 'T=2']], resHeaders: [['Content-Type', 'application/json']],
  reqBody: '{"a":1}', reqMime: 'application/json', status: 200, statusText: 'OK', httpVersion: 'HTTP/1.1', error: '', notSent: false, mime: 'application/json', type: 'xhr', size: 9,
  body: '{"ok":"한글"}', bodyState: 'text', initiator: [{ fn: 'send', url: 'https://h.io/app.js', line: 1, col: 2, async: '' }], note: '', hits: [{ rule: 'x', place: 'p', marks: [], values: [] }], ...more });
const finding = (more = {}) => ({ key: 'rrn POST h.io /api/a/{n}', rule: 'rrn', kind: 'PII', group: 'exposed', title: 'Resident registration no.', place: 'POST h.io /api/a/{n}',
  records: [1, 2], values: [['rrn', '900101-1234568']], distinct: 1, tag: { text: 'not on screen', tone: 'red' }, ...more });
const list = (findings) => ({ groups: [{ id: 'exposed', title: 'Exposed', hint: '', findings }], common: [] });
const base = () => ({ records: [rec(1, { note: '메모' }), rec(2), rec(3, { inScope: false, light: true, body: null, bodyState: 'none' })], findings: list([finding()]),
  verdictOf: (key) => (key.startsWith('rrn') ? 'tp' : ''), customRules: [{ id: 'r1', name: '사번', pattern: 'KM\\d+', where: { res: true, req: false, headers: false } }],
  crawlLines: ['crawl started'], scope: 'h.io', page: 'https://h.io/', extensionVersion: '0.23.0', now: new Date('2026-12-15T09:30:00Z') });

test('내보낸 파일에는 형식 번호, 요청(원문 그대로), 발견과 판정, 내 규칙, 크롤 기록이 든다', () => {
  const file = exportFile(base());
  assert.deepEqual([file.format, file.version, file.exportedAt, file.extensionVersion, file.scope, file.page], ['devtools-pp', 1, '2026-12-15T09:30:00.000Z', '0.23.0', 'h.io', 'https://h.io/']);
  assert.equal(file.requests.length, 3);
  const r = file.requests[0];
  assert.deepEqual([r.id, r.url, r.reqHeaders, r.reqBody, r.body, r.note, r.initiator[0].fn], [1, 'https://h.io/api/a/1?x=1', [['Cookie', 'S=1'], ['Cookie', 'T=2']], '{"a":1}', '{"ok":"한글"}', '메모', 'send']);
  for (const derived of ['hits', 'host', 'path', 'template', 'inScope', 'light']) assert.ok(!(derived in r), derived);
  assert.deepEqual(file.findings, [{ key: 'rrn POST h.io /api/a/{n}', rule: 'rrn', kind: 'PII', group: 'exposed', title: 'Resident registration no.', place: 'POST h.io /api/a/{n}',
    verdict: 'tp', tag: 'not on screen', values: [['rrn', '900101-1234568']], requests: [1, 2] }]);
  assert.deepEqual([file.customRules.length, file.crawlLog], [1, ['crawl started']]);
});

test('고른 요청만 내보내면 발견도 그 요청에 걸린 것만 남는다', () => {
  const file = exportFile({ ...base(), findings: list([finding(), finding({ key: 'phone GET h.io /b', rule: 'phone', records: [9] })]), only: new Set([2]) });
  assert.deepEqual([file.requests.map((r) => r.id), file.findings.map((f) => [f.rule, f.requests])], [[2], [['rrn', [2]]]]);
});

test('내보낸 것을 다시 읽으면 기록이 그대로 돌아온다. 주소에서 나오는 칸은 다시 셈한다', () => {
  const back = importFile(JSON.stringify(exportFile(base())));
  assert.equal(back.error, '');
  assert.deepEqual([back.kind, back.scope, back.records.length, back.crawlLines], ['new', 'h.io', 3, ['crawl started']]);
  const r = back.records[0];
  assert.deepEqual([r.id, r.host, r.path, r.template, r.body, r.bodyState, r.note, r.by, r.imported, r.hits], [1, 'h.io', '/api/a/1?x=1', 'POST h.io /api/a/{n}', '{"ok":"한글"}', 'text', '메모', 'you', true, []]);
  assert.deepEqual(back.verdicts, [['rrn POST h.io /api/a/{n}', 'tp']]);
  assert.deepEqual(back.customRules.map((x) => x.name), ['사번']);
});

test('예전 형식(요청만)을 읽는다', () => {
  const old = { exportedAt: '2026-06-01T00:00:00Z', extensionVersion: '0.19.2', scope: 'old.io', totalRequests: 2, items: [
    { request: { method: 'post', url: 'https://old.io/login', status: 302, statusText: 'Found', mimeType: 'text/html', type: 'document', size: 0, time: 31.7, startedDateTime: '2026-06-01T00:00:00Z' },
      requestHeaders: { 'Content-Type': 'application/x-www-form-urlencoded' }, requestPostData: { mimeType: 'application/x-www-form-urlencoded', text: 'id=a&pw=b' },
      responseHeaders: { Location: '/home' }, responseBody: null, userNote: '로그인' },
    { request: { method: 'GET', url: 'https://old.io/api/me', status: 200, mimeType: 'application/json', type: 'xhr' }, requestHeaders: {}, requestPostData: 'raw',
      responseHeaders: { 'Content-Type': 'application/json' }, responseBody: btoa('{"a":1}'), responseBase64: true, responseBodyLoaded: true },
    { request: { url: 'chrome://x' } }, null,
  ] };
  const back = importFile(JSON.stringify(old));
  assert.deepEqual([back.error, back.kind, back.scope, back.records.length], ['', 'old', 'old.io', 2]);
  const [a, b] = back.records;
  assert.deepEqual([a.method, a.status, a.reqHeaders, a.reqBody, a.reqMime, a.resHeaders, a.note, a.ms, a.body, a.bodyState, a.template],
    ['POST', 302, [['Content-Type', 'application/x-www-form-urlencoded']], 'id=a&pw=b', 'application/x-www-form-urlencoded', [['Location', '/home']], '로그인', 32, null, 'none', 'POST old.io /login']);
  assert.deepEqual([b.reqBody, b.body, b.bodyState, b.mime, b.type], ['raw', '{"a":1}', 'text', 'application/json', 'xhr']);
});

test('읽을 수 없는 파일은 까닭을 준다. 깨진 요청은 건너뛴다', () => {
  assert.equal(importFile('not json').error, 'json');
  assert.equal(importFile('{"hello":1}').error, 'format');
  assert.equal(importFile(JSON.stringify({ format: 'devtools-pp', version: 99, requests: [] })).error, 'version');
  const back = importFile(JSON.stringify({ format: 'devtools-pp', version: 1, requests: [null, { url: 'nope' }, { id: 5, method: 'GET', url: 'https://h.io/a', bodyState: 'pending' }, { id: 5, method: 'GET', url: 'https://h.io/b' }] }));
  assert.deepEqual([back.error, back.records.map((r) => [r.id, r.bodyState, r.reqHeaders])], ['', [[5, 'missing', []], [null, 'none', []]]]);
});

test('파일 이름에는 호스트와 시각이 든다', () => {
  assert.equal(exportName('https://der.example.kr/a', new Date(2026, 11, 15, 9, 5)), 'devtools-pp-der.example.kr-20261215-0905.json');
  assert.equal(exportName('', new Date(2026, 11, 15, 9, 5)), 'devtools-pp-20261215-0905.json');
});

test('해당 없음(na) 판정도 내보내고 가져온다. 모르는 판정은 버린다', () => {
  const text = JSON.stringify({ format: 'devtools-pp', version: 1, requests: [], findings: [
    { key: 'phone GET h.io /', verdict: 'na' }, { key: 'rrn GET h.io /a', verdict: 'fp' }, { key: 'x', verdict: 'weird' }, { key: 'y', verdict: '' }] });
  assert.deepEqual(importFile(text).verdicts, [['phone GET h.io /', 'na'], ['rrn GET h.io /a', 'fp']]);
});

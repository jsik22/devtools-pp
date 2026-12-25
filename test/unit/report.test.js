import test from 'node:test';
import assert from 'node:assert/strict';
import { reportFile, reportName } from '../../extension/panel/lib/report.js';
import { setLang } from '../../extension/panel/lib/lang.js';

const PLACE = 'GET h.io /api/a/{n}';
const BODY = ['line one', 'line two', 'line three', 'line four', 'line five', 'rrn 900101-1234568 here', 'line seven', 'line eight', 'line nine', 'line ten'].join('\n');
const AT = BODY.indexOf('900101');
const mark = (more = {}) => ({ part: 'res.body', start: AT, end: AT + 14, label: 'rrn', ...more });
const rec = (id, more = {}) => ({ id, by: 'you', time: `2026-12-18T01:0${id % 10}:00.000Z`, method: 'GET', url: `https://h.io/api/a/${id}`, host: 'h.io',
  template: PLACE, reqHeaders: [['Accept', '*/*']], resHeaders: [['Content-Type', 'text/plain'], ['Server', 'nginx/1.2']], reqBody: null, status: 200,
  body: BODY, bodyState: 'text', note: '', hits: [{ rule: 'rrn', place: PLACE, values: [['rrn', '900101-1234568']], marks: [mark()], info: {} }], ...more });
const finding = (more = {}) => ({ key: `rrn ${PLACE}`, rule: 'rrn', kind: 'PII', group: 'exposed', title: 'Resident registration no.', place: PLACE, why: 'Why it matters.',
  records: [1], values: [['rrn', '900101-1234568']], distinct: 1, tag: { text: 'not on screen', tone: 'red' }, ...more });
const list = (findings, common = []) => ({ groups: [{ id: 'exposed', title: 'Exposed', hint: '', findings }], common });
const base = (more = {}) => ({ records: [rec(1)], findings: list([finding()]), verdictOf: () => '', scope: 'h.io', page: 'https://h.io/',
  extensionVersion: '1.1.0', now: new Date('2026-12-18T05:20:00Z'), ...more });
const other = (rule, title) => finding({ key: `${rule} ${PLACE}`, rule, title, records: [] });

test('보고서에는 머리, 요약, 판정별 발견이 든다', () => {
  const verdict = { rrn: 'tp', phone: '', email: 'fp', name: 'na' };
  const out = reportFile(base({ records: [rec(1), rec(2, { by: 'crawl' })],
    findings: list([finding(), other('phone', 'Phone number'), other('email', 'Email address'), other('name', 'Person name')]),
    verdictOf: (key) => verdict[key.split(' ')[0]] }));
  assert.deepEqual([out.shown, out.setAside], [2, 2]);
  for (const has of ['Resident registration no.', 'Phone number', PLACE, 'h.io', '1.1.0', 'Why it matters.', 'not on screen', '2 requests', '1 by crawl']) assert.ok(out.html.includes(has), has);
  for (const not of ['Email address', 'Person name']) assert.ok(!out.html.includes(not), not);
  assert.match(out.html, /<details open[^>]*>\s*<summary>[^]*?Resident registration no\./);
  assert.match(out.html, /<details>\s*<summary>[^]*?Phone number/);
  assert.match(out.html, /^<!doctype html>/);
});

test('캡처한 글은 이스케이프된다', () => {
  const evil = '</pre><script>alert(1)</script>&"';
  const body = `a ${evil} b`;
  const out = reportFile(base({
    records: [rec(1, { url: `https://h.io/a?x=${evil}`, note: evil, body, hits: [{ rule: 'rrn', place: PLACE, values: [], marks: [{ part: 'res.body', start: 2, end: 2 + evil.length, label: 'x' }], info: {} }] })],
    findings: list([finding({ values: [['rrn', evil]], title: evil, why: evil })]), scope: evil }));
  assert.ok(!out.html.includes('<script'));
  assert.ok(out.html.includes('&lt;script&gt;') && out.html.includes('&amp;') && out.html.includes('&quot;'));
});

test('잡은 자리는 앞뒤 3줄과 함께 칠해진다', () => {
  const { html } = reportFile(base());
  for (const has of ['line three', 'line four', 'line five', 'line seven', 'line eight', 'line nine']) assert.ok(html.includes(has), has);
  for (const not of ['line two', 'line ten']) assert.ok(!html.includes(not), not);
  assert.ok(html.includes('rrn <mark>900101-1234568</mark> here'));
});

test('헤더에서 잡은 자리는 그 헤더 줄에 칠한다', () => {
  const hit = { rule: 'version', place: 'h.io', values: [['Server', 'nginx/1.2']], marks: [{ part: 'res.header', index: 1, start: 0, end: 5, label: 'Server' }], info: {} };
  const { html } = reportFile(base({ records: [rec(1, { hits: [hit] })], findings: list([finding({ key: 'version h.io', rule: 'version', place: 'h.io' })]) }));
  assert.ok(html.includes('Server: <mark>nginx</mark>/1.2'));
});

test('긴 줄은 잡힌 값 앞뒤 150자만 싣는다', () => {
  const body = `${'a'.repeat(50000)}SECRETVALUE${'b'.repeat(50000)}`;
  const { html } = reportFile(base({ records: [rec(1, { body, hits: [{ rule: 'rrn', place: PLACE, values: [], marks: [{ part: 'res.body', start: 50000, end: 50011, label: 'x' }], info: {} }] })] }));
  assert.ok(html.length < 20000, String(html.length));
  assert.ok(html.includes(`…${'a'.repeat(150)}<mark>SECRETVALUE</mark>${'b'.repeat(150)}…`));
  assert.ok(!html.includes('a'.repeat(151)));
});

test('본문이 없거나 사라진 기록은 건너뛴다', () => {
  const out = reportFile(base({ records: [rec(1), rec(2, { body: null, bodyState: 'too-big' })], findings: list([finding({ records: [1, 2, 99] })]) }));
  assert.equal(out.shown, 1);
  assert.ok(out.html.includes('https://h.io/api/a/2') && !out.html.includes('#99'));
  assert.equal(out.html.split('<pre').length - 1, 1);
});

test('발견이 없어도 파일이 나온다', () => {
  const out = reportFile(base({ records: [], findings: list([]) }));
  assert.equal(out.shown, 0);
  assert.ok(out.html.includes('No findings'));
  setLang('ko');
  try {
    const ko = reportFile(base({ records: [], findings: list([]) })).html;
    assert.ok(ko.includes('발견 없음') && ko.includes('<html lang="ko">'));
  } finally { setLang('en'); }
});

test('상한을 넘으면 나머지 수를 적는다', () => {
  const records = Array.from({ length: 25 }, (_, i) => rec(i + 1));
  const values = Array.from({ length: 60 }, (_, i) => ['rrn', `value-${String(i).padStart(2, '0')}-end`]);
  const { html } = reportFile(base({ records, findings: list([finding({ records: records.map((r) => r.id), values, distinct: 60 })]) }));
  assert.ok(html.includes('value-49-end') && !html.includes('value-50-end') && html.includes('and 10 more'));
  assert.ok(html.includes('https://h.io/api/a/20<') && !html.includes('https://h.io/api/a/21<') && html.includes('and 5 more'));
  assert.equal(html.split('<pre').length - 1, 3);
  assert.ok(html.includes('and 22 more'));       // 자리 25곳 가운데 3곳만
});

test('모든 화면에 나오는 값은 접어서 싣는다', () => {
  const { html } = reportFile(base({ findings: list([finding()], [{ host: 'h.io', kind: 'phone', value: '02-123-4567', pages: 7 }]) }));
  assert.match(html, /<details>\s*<summary>Values on every page \(1\)<\/summary>[^]*02-123-4567/);
});

test('파일 이름', () => {
  assert.equal(reportName('https://h.io/a', new Date(2026, 11, 18, 14, 5)), 'devtools-pp-report-h.io-20261218-1405.html');
  assert.equal(reportName('', new Date(2026, 11, 18, 14, 5)), 'devtools-pp-report-20261218-1405.html');
});

test('바깥 자원을 부르지 않는다', () => {
  const { html } = reportFile(base());
  for (const not of ['<link', 'src=', 'url(', '<script', 'http-equiv']) assert.ok(!html.includes(not), not);
  assert.equal(html.split('<style>').length - 1, 1);
});

test('잡힌 값이 길면 값도 300자에서 자른다', () => {
  const body = `{"a":"${'x'.repeat(100000)}"}`;
  const { html } = reportFile(base({ records: [rec(1, { body, hits: [{ rule: 'rrn', place: PLACE, values: [], marks: [{ part: 'res.body', start: 0, end: body.length, label: 'x' }], info: {} }] })] }));
  assert.ok(html.length < 20000, String(html.length));
  assert.ok(html.includes(`<mark>{&quot;a&quot;:&quot;${'x'.repeat(294)}…</mark>`));
});

test('싣지 않을 자리의 발췌는 만들지 않는다', () => {
  const body = Array.from({ length: 2000 }, (_, i) => `line ${i} ${'y'.repeat(80)}`).join('\n');
  const marks = Array.from({ length: 100 }, (_, i) => ({ part: 'res.body', start: i * 90, end: i * 90 + 4, label: 'x' }));
  const records = Array.from({ length: 500 }, (_, i) => rec(i + 1, { body, hits: [{ rule: 'rrn', place: PLACE, values: [], marks, info: {} }] }));
  const began = Date.now();
  const { html } = reportFile(base({ records, findings: list([finding({ records: records.map((r) => r.id) })]) }));
  assert.ok(Date.now() - began < 1000, `${Date.now() - began}ms`);
  assert.ok(html.includes('and 49997 more') && html.split('<pre').length - 1 === 3);
});

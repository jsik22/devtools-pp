import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules, checkPattern, scanCustom, matchesIn, customDef } from '../../extension/panel/detect/custom.js';
import { scanRecord } from '../../extension/panel/detect/scan.js';
import { createFindings } from '../../extension/panel/detect/findings.js';

const emp = { id: 'r1', name: '사번', pattern: String.raw`\bKM\d{6}\b`, where: { res: true, req: false, headers: false } };
const record = (more = {}) => ({ id: 1, method: 'GET', url: 'https://h.io/api/emp?no=KM000111', host: 'h.io', template: 'GET h.io /api/emp',
  reqHeaders: [['X-Emp', 'KM000222']], resHeaders: [['Content-Type', 'application/json'], ['X-Owner', 'by KM000333']], reqBody: null, status: 200, mime: 'application/json', type: 'xhr',
  body: '{"emp":"KM123456","boss":"KM654321","again":"KM123456"}', ...more });

test('저장된 규칙을 다듬는다: 깨진 것과 못 쓰는 정규식은 버리고, 볼 곳이 없으면 응답 본문으로 둔다', () => {
  const rules = normalizeRules([emp, { id: 'r2', name: ' 코드 ', pattern: 'A+', where: {} }, { id: 'r3', name: 'bad', pattern: '(' }, { id: 'r4', name: '', pattern: 'x' }, null, 'x',
    { id: 'r1', name: '겹친 id', pattern: 'y' }]);
  // 체크 칸이 생기기 전에 저장한 규칙은 대소문자를 가리는 정규식이다
  assert.deepEqual(rules, [{ ...emp, regex: true, ignoreCase: false }, { id: 'r2', name: '코드', pattern: 'A+', regex: true, ignoreCase: false, where: { res: true, req: false, headers: false } }]);
  assert.deepEqual(normalizeRules('nope'), []);
});

test('정규식을 살핀다: 못 쓰는 것, 빈 글에도 맞는 것은 까닭을 준다', () => {
  assert.equal(checkPattern(String.raw`\d{6}`), '');
  assert.equal(checkPattern(''), 'empty');
  assert.equal(checkPattern('('), 'invalid');
  assert.equal(checkPattern('a*'), 'matches-empty');
});

test('응답 본문에서 잡아 자리와 값을 낸다. 같은 값은 한 번만 값으로 센다', () => {
  const hits = scanCustom(record(), [emp]);
  assert.deepEqual(hits, [{ rule: 'custom:r1', place: 'GET h.io /api/emp', values: [['사번', 'KM123456'], ['사번', 'KM654321']],
    marks: [{ part: 'res.body', start: 8, end: 16, label: '사번' }, { part: 'res.body', start: 26, end: 34, label: '사번' }, { part: 'res.body', start: 45, end: 53, label: '사번' }], info: {} }]);
});

test('요청(주소·본문)과 헤더(요청·응답)도 볼 수 있다', () => {
  const all = { ...emp, where: { res: false, req: true, headers: true } };
  const [hit] = scanCustom(record({ reqBody: 'emp=KM000444' }), [all]);
  assert.deepEqual(hit.values.map((v) => v[1]), ['KM000111', 'KM000444', 'KM000222', 'KM000333']);
  assert.deepEqual(hit.marks, [{ part: 'req.url', start: 24, end: 32, label: '사번' }, { part: 'req.body', start: 4, end: 12, label: '사번' },
    { part: 'req.header', index: 0, start: 0, end: 8, label: '사번' }, { part: 'res.header', index: 1, start: 3, end: 11, label: '사번' }]);
});

test('맞는 것이 없으면 내지 않는다. 본문이 없어도, 규칙이 없어도 던지지 않는다', () => {
  assert.deepEqual(scanCustom(record({ body: null }), [emp]), []);
  assert.deepEqual(scanCustom(record(), undefined), []);
  assert.deepEqual(scanCustom(record(), [{ ...emp, pattern: '(' }]), []);
});

test('한 응답에서 잡는 자리는 상한까지만이다', () => {
  const [hit] = scanCustom(record({ body: 'KM111111 '.repeat(1000) }), [emp]);
  assert.deepEqual([hit.marks.length, hit.values.length], [200, 1]);
});

test('시험 칸: 글에서 맞는 범위를 준다', () => {
  assert.deepEqual(matchesIn('a KM000001, KM000002', emp.pattern), [[2, 10], [12, 20]]);
  assert.deepEqual(matchesIn('x', '('), []);
});

test('정규식을 끄면 기호를 글자 그대로 찾고, 대소문자 무시를 켜면 가리지 않는다', () => {
  const plain = { regex: false };
  assert.equal(checkPattern('getUser(', plain), '');
  assert.equal(checkPattern('a*', plain), '');
  assert.equal(checkPattern('', plain), 'empty');
  assert.deepEqual(matchesIn('10x20 10.20', '10.20', 200, plain), [[6, 11]]);
  assert.deepEqual(matchesIn(String.raw`a\d+[0] a1`, String.raw`\d+[0]`, 200, plain), [[1, 7]]);
  assert.deepEqual(matchesIn('admin ADMIN', 'admin'), [[0, 5]]);
  assert.deepEqual(matchesIn('admin ADMIN', 'admin', 200, { ignoreCase: true }), [[0, 5], [6, 11]]);
  assert.deepEqual(matchesIn('A.B a.b axb', 'a.b', 200, { regex: false, ignoreCase: true }), [[0, 3], [4, 7]]);
  const [rule] = normalizeRules([{ id: 'p', name: '글', pattern: 'km123456"', regex: false, ignoreCase: true, where: { res: true } }]);
  assert.deepEqual([rule.regex, rule.ignoreCase], [false, true]);
  assert.equal(scanCustom(record(), [rule])[0].marks.length, 2);
  assert.equal(normalizeRules([{ id: 'p', name: '글', pattern: '(', regex: false }]).length, 1);
});

test('기록을 훑을 때 내 규칙이 함께 돈다', () => {
  const out = scanRecord(record(), { custom: [emp] });
  assert.ok(out.hits.some((h) => h.rule === 'custom:r1'));
  assert.ok(!scanRecord(record(), {}).hits.some((h) => h.rule.startsWith('custom:')));
});

test('내 규칙으로 잡은 것은 "내 규칙" 묶음의 발견이 된다. 규칙이 지워지면 발견도 사라진다', () => {
  const findings = createFindings();
  findings.setCustom([emp]);
  const r = record();
  findings.put(r, scanRecord(r, { custom: [emp] }));
  const group = findings.list().groups.find((g) => g.id === 'custom');
  assert.deepEqual(group.findings.map((f) => [f.key, f.kind, f.title, f.distinct, f.host]), [['custom:r1 GET h.io /api/emp', 'CUSTOM', '사번', 2, 'h.io']]);
  assert.match(group.findings[0].why, /KM\\d\{6\}/);
  assert.equal(customDef(emp).group, 'custom');
  findings.setCustom([]);
  assert.deepEqual(findings.list().groups.find((g) => g.id === 'custom').findings, []);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { spotsOf, stepSpot, stepResponse, dotsOf, countText } from '../../extension/panel/views/spots.js';
import { buildTree, filterFindings } from '../../extension/panel/views/tree-model.js';

const PLACE = 'GET h.io /a';
const m = (start, end, part = 'res.body') => ({ part, start, end, index: 0, label: '' });
const hit = (rule, marks, place = PLACE) => ({ rule, place, values: [], marks, info: {} });
const finding = (rule, records, place = PLACE) => ({ key: `${rule} ${place}`, rule, place, records });
const storeWith = (byId) => ({ get: (id) => (byId[id] ? { id, hits: byId[id] } : undefined) });

const spots = spotsOf(finding('phone', [1, 2]), storeWith({ 1: [hit('phone', [m(40, 53), m(10, 23)])], 2: [hit('phone', [m(5, 18)]), hit('rrn', [m(1, 2)])] }));

test('잡은 자리를 기록 차례, 원문 차례로 편다', () => {
  assert.deepEqual(spots.map((s) => [s.recordId, s.mark.start]), [[1, 10], [1, 40], [2, 5]]);
});

test('자리와 응답을 넘긴다', () => {
  assert.equal(stepSpot(spots, 2, 1), 0); assert.equal(stepSpot(spots, 0, -1), 2);
  assert.equal(stepSpot(spots, 0, 1), 1);
  assert.equal(stepResponse(spots, 0, 1), 2); assert.equal(stepResponse(spots, 2, 1), 0);
  assert.equal(stepResponse(spots, 1, 1), 2); assert.equal(stepResponse(spots, 2, -1), 0); assert.equal(stepResponse(spots, 1, -1), 2);
  assert.equal(stepSpot([], 0, 1), 0); assert.equal(stepResponse([], 0, 1), 0);
});

test('요청, 헤더, 본문의 차례다. 다른 자리의 것과 사라진 기록은 뺀다', () => {
  const store = storeWith({
    1: [hit('id', [m(30, 32, 'req.body'), m(20, 24, 'req.url')]), hit('id', [m(1, 2)], 'GET h.io /b')],
    3: [hit('cookie', [{ ...m(0, 5, 'res.header'), index: 4 }, { ...m(0, 5, 'res.header'), index: 2 }], 'h.io SID')],
  });
  assert.deepEqual(spotsOf(finding('id', [1, 2]), store).map((s) => [s.recordId, s.mark.part, s.mark.start]), [[1, 'req.url', 20], [1, 'req.body', 30]]);
  assert.deepEqual(spotsOf(finding('cookie', [3], 'h.io SID'), store).map((s) => s.mark.index), [2, 4]);
});

test('표시할 자리가 없는 발견도 응답마다 한 자리가 있다', () => {
  const store = storeWith({ 1: [hit('csrf', [])], 2: [] });
  assert.deepEqual(spotsOf(finding('csrf', [1]), store), [{ recordId: 1, mark: null }]);
  assert.deepEqual(spotsOf(finding('field', [2]), store), [{ recordId: 2, mark: null }]);        // 화면 대조에서 나온 발견은 기록에 Hit 이 없다
});

test('요청 줄의 점: 걸린 발견의 묶음', () => {
  assert.deepEqual(dotsOf({ hits: [hit('id', []), hit('phone', []), hit('cookie', []), hit('email', [])] }), ['exposed', 'config', 'testing']);
  assert.deepEqual(dotsOf({ hits: [hit('version', [])] }), []);          // 모든 응답에 실리는 것은 찍지 않는다
  assert.deepEqual(dotsOf({}), []);
});

test('건수를 글로', () => {
  assert.equal(countText({ group: 'exposed', distinct: 20, records: [1, 2, 3] }), '20 values · 3 responses');
  assert.equal(countText({ group: 'exposed', distinct: 1, records: [1] }), '1 value · 1 response');
  assert.equal(countText({ group: 'exposed', distinct: 0, records: [1, 2] }), '2 responses');
  assert.equal(countText({ group: 'testing', distinct: 3, records: [1, 2] }), '3 values · 2 requests');
});

const rec = (id, url, hits = [], inScope = true) => {
  const u = new URL(url);
  return { id, method: 'GET', url, host: u.host, template: `GET ${u.host} ${u.pathname}`, inScope, hits };
};

test('나무의 가지에 점을 찍는다', () => {
  const nodes = buildTree([rec(1, 'https://h.io/api/a', [hit('phone', [])]), rec(2, 'https://h.io/api/b', [hit('id', [])]), rec(3, 'https://h.io/x')]);
  assert.deepEqual(nodes.map((n) => [n.label, n.dots || []]), [['h.io', ['exposed', 'testing']], ['api/', ['exposed', 'testing']], ['a', ['exposed']], ['b', ['testing']], ['x', []]]);
});

test('나무에서 고른 가지로 발견을 거른다', () => {
  const list = [{ host: 'h.io', place: 'GET h.io /api/a' }, { host: 'h.io', place: 'h.io' }, { host: 'h.io', place: 'h.io SID' }, { host: 'x.io', place: 'GET x.io /api/a' }];
  const pick = (treeKey) => list.filter(filterFindings(treeKey)).map((f) => f.place);
  assert.deepEqual(pick(null).length, 4);
  assert.deepEqual(pick('h:h.io'), ['GET h.io /api/a', 'h.io', 'h.io SID']);
  assert.deepEqual(pick('d:h.io /api'), ['GET h.io /api/a']);
  assert.deepEqual(pick('t:GET h.io /api/a'), ['GET h.io /api/a']);
  assert.deepEqual(pick('other'), []);
});

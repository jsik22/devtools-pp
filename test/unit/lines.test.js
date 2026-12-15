import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitLines, lineIndexOf, marksInLine } from '../../extension/panel/lib/lines.js';

test('줄을 나누고 원문의 범위를 준다', () => {
  const ls = splitLines('ab\ncd\r\n\nef');
  assert.deepEqual(ls.map((l) => [l.no, l.start, l.end]), [[1, 0, 2], [2, 3, 5], [3, 7, 7], [4, 8, 10]]);
  assert.equal(ls.every((l) => l.cont === false), true);
});

test('빈 글은 빈 줄 하나다', () => {
  assert.deepEqual(splitLines(''), [{ no: 1, start: 0, end: 0, cont: false }]);
  assert.deepEqual(splitLines('a\n').map((l) => [l.no, l.start, l.end]), [[1, 0, 1], [2, 2, 2]]);
});

test('긴 줄은 토막 낸다', () => {
  const ls = splitLines('x'.repeat(10000), 4000);
  assert.deepEqual(ls.map((l) => [l.no, l.end - l.start, l.cont]), [[1, 4000, false], [1, 4000, true], [1, 2000, true]]);
  assert.deepEqual(splitLines('abcdef\ngh', 4).map((l) => [l.no, l.start, l.end, l.cont]), [[1, 0, 4, false], [1, 4, 6, true], [2, 7, 9, false]]);
});

test('토막이 글자 하나를 둘로 가르지 않는다', () => {
  const text = 'ab' + '😀' + 'cd';            // 😀 는 코드 단위 둘이다
  const ls = splitLines(text, 3);
  assert.deepEqual(ls.map((l) => text.slice(l.start, l.end)), ['ab😀', 'cd']);
});

test('줄바꿈 없는 2MB 도 1초 안에 나눈다', () => {
  const t0 = performance.now();
  const ls = splitLines('{"a":1},'.repeat(262144));
  assert.ok(performance.now() - t0 < 1000);
  assert.ok(ls.every((l) => l.end - l.start <= 4000));
  assert.equal(ls[ls.length - 1].end, 262144 * 8);
});

test('자리가 든 줄을 찾는다', () => {
  const ls = splitLines('ab\ncdef\ngh');
  assert.deepEqual([0, 2, 3, 4, 7, 8, 99].map((at) => lineIndexOf(ls, at)), [0, 0, 1, 1, 1, 2, 2]);
});

test('범위를 줄 안의 범위로 자른다', () => {
  const ls = splitLines('ab\ncdef\ngh');
  assert.deepEqual(marksInLine(ls[1], [{ start: 1, end: 5, label: 'a' }, { start: 6, end: 9, label: 'b' }]),
    [{ start: 0, end: 2, label: 'a', i: 0 }, { start: 3, end: 4, label: 'b', i: 1 }]);
  assert.deepEqual(marksInLine(ls[0], [{ start: 3, end: 5, label: 'a' }]), []);
  assert.deepEqual(marksInLine(ls[2], [{ start: 1, end: 5, label: 'a' }, { start: 6, end: 9, label: 'b' }]), [{ start: 0, end: 1, label: 'b', i: 1 }]);
});

test('범위가 많아도 그 줄에 걸친 것만 본다', () => {
  const ranges = [];
  for (let i = 0; i < 100000; i++) ranges.push({ start: i * 10, end: i * 10 + 4, label: 'x' });
  const line = { no: 1, start: 500000, end: 500025, cont: false };
  const t0 = performance.now();
  for (let k = 0; k < 2000; k++) marksInLine(line, ranges);
  assert.ok(performance.now() - t0 < 500);
  assert.deepEqual(marksInLine(line, ranges).map((m) => [m.start, m.end, m.i]), [[0, 4, 50000], [10, 14, 50001], [20, 24, 50002]]);
});

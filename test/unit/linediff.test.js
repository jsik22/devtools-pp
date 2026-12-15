import test from 'node:test';
import assert from 'node:assert/strict';
import { diffLines, bodyForDiff } from '../../extension/panel/lib/linediff.js';

const signs = (d) => d.hunks.map((h) => h.sign + h.text);

test('같은 글은 차이가 없다', () => {
  assert.deepEqual(diffLines('a\nb', 'a\nb'), { same: true, added: 0, removed: 0, hunks: [], truncated: false });
});

test('바뀐 줄을 앞뒤 한 줄과 함께 모은다', () => {
  const d = diffLines('a\nb\nc\nd\ne\nf', 'a\nb\nX\nd\ne\nf\ng');
  assert.deepEqual([d.same, d.added, d.removed], [false, 2, 1]);
  assert.deepEqual(signs(d), [' b', '-c', '+X', ' d', ' f', '+g']);
});

test('한쪽이 비었을 때', () => {
  assert.deepEqual(signs(diffLines('', 'a\nb')), ['+a', '+b']);
  assert.deepEqual(signs(diffLines('a', '')), ['-a']);
});

test('아주 긴 글은 앞부분만 견주고 그 사실을 알린다', () => {
  const a = Array.from({ length: 6000 }, (_, i) => `l${i}`).join('\n');
  const b = a.replace('l10\n', 'x\n');
  const d = diffLines(a, b, { max: 100 });
  assert.deepEqual([d.truncated, d.added, d.removed], [true, 1, 1]);
});

test('JSON 은 펴서 견준다. JSON 이 아니면 그대로', () => {
  assert.equal(bodyForDiff('{"a":1,"b":[1,2]}'), '{\n  "a": 1,\n  "b": [\n    1,\n    2\n  ]\n}');
  assert.equal(bodyForDiff('<p>{x}</p>'), '<p>{x}</p>');
  assert.equal(bodyForDiff(null), '');
  const d = diffLines(bodyForDiff('{"id":1,"name":"a"}'), bodyForDiff('{"id":2,"name":"a"}'));
  assert.deepEqual(signs(d), [' {', '-  "id": 1,', '+  "id": 2,', '   "name": "a"']);
});

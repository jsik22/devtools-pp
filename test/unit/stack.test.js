import test from 'node:test';
import assert from 'node:assert/strict';
import { framesOf } from '../../extension/panel/lib/stack.js';

const frame = (functionName, url, lineNumber, columnNumber) => ({ functionName, scriptId: '1', url, lineNumber, columnNumber });

test('콜스택을 위에서 아래로 편다. 비동기 부모는 그 이름을 첫 줄에 적는다', () => {
  const initiator = { type: 'script', stack: { callFrames: [frame('send', 'https://h.io/app.js', 9, 4), frame('', 'https://h.io/app.js', 30, 0)],
    parent: { description: 'await', callFrames: [frame('load', 'https://h.io/main.js', 2, 1)], parent: { description: 'setTimeout', callFrames: [frame('boot', '', 0, 0)] } } } };
  assert.deepEqual(framesOf(initiator), [
    { fn: 'send', url: 'https://h.io/app.js', line: 9, col: 4, async: '' },
    { fn: '', url: 'https://h.io/app.js', line: 30, col: 0, async: '' },
    { fn: 'load', url: 'https://h.io/main.js', line: 2, col: 1, async: 'await' },
    { fn: 'boot', url: '', line: 0, col: 0, async: 'setTimeout' },
  ]);
});

test('파서가 부른 요청은 그 자리 한 줄이다. 스택이 없으면 빈 목록', () => {
  assert.deepEqual(framesOf({ type: 'parser', url: 'https://h.io/', lineNumber: 12 }), [{ fn: '', url: 'https://h.io/', line: 12, col: 0, async: '' }]);
  for (const none of [null, undefined, {}, { type: 'other' }, { type: 'script', stack: {} }, 'x']) assert.deepEqual(framesOf(none), []);
});

test('아주 깊은 스택은 상한까지만 둔다. 깨진 프레임은 건너뛴다', () => {
  const deep = { type: 'script', stack: { callFrames: [null, ...Array.from({ length: 100 }, (_, i) => frame(`f${i}`, 'https://h.io/a.js', i, 0))] } };
  const frames = framesOf(deep, 10);
  assert.deepEqual([frames.length, frames[0].fn, frames[9].fn], [10, 'f0', 'f9']);
});

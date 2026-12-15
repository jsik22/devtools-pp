import { test } from 'node:test';
import assert from 'node:assert/strict';
import { visibleRange } from '../../extension/panel/lib/vlist.js';

test('보이는 줄의 범위', () => {
  assert.deepEqual(visibleRange(0, 220, 22, 1000, 8), [0, 18]);
  assert.deepEqual(visibleRange(2200, 220, 22, 1000, 8), [92, 118]);
  assert.deepEqual(visibleRange(99999, 220, 22, 5, 8), [0, 5]);
  assert.deepEqual(visibleRange(0, 220, 22, 0, 8), [0, 0]);
  assert.deepEqual(visibleRange(-50, 220, 22, 100, 0), [0, 10]);
  assert.deepEqual(visibleRange(21780, 220, 22, 1000, 8), [982, 1000]);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { READ_SCRIPT, locateScript, clickScript, GUARD_SCRIPT, UNGUARD_SCRIPT } from '../../extension/panel/crawl/page-script.js';

test('스크립트가 문법에 맞는다', () => {
  for (const s of [READ_SCRIPT, locateScript('a|b'), clickScript('a"b'), GUARD_SCRIPT, UNGUARD_SCRIPT]) new Function(s);
});

test('열쇠에 따옴표가 있어도 안전하게 넣는다', () => {
  const key = 'a"\'\\b</script>\u2028';
  assert.ok(locateScript(key).includes(JSON.stringify(key)));
  assert.ok(clickScript(key).includes(JSON.stringify(key)));
});

test('폼에 값을 채우는 코드는 없다', () => {
  for (const s of [READ_SCRIPT, locateScript('k'), clickScript('k')]) assert.doesNotMatch(s, /\.value\s*=|set\.call|'test'/);
});

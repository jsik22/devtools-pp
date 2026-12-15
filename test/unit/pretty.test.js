import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prettyJson } from '../../extension/panel/lib/pretty.js';

test('JSON 을 펴고 자리를 옮겨 준다', () => {
  const src = '{"a":[1,{"b":"x y"}],"c":null,"d":"q\\"{[,:"}';
  const p = prettyJson(src);
  assert.equal(p.text, JSON.stringify(JSON.parse(src), null, 2));
  for (const piece of ['"x y"', 'null', '"q\\"{[,:"', '1'])
    assert.equal(p.text.slice(p.map(src.indexOf(piece)), p.map(src.indexOf(piece)) + piece.length), piece);
});

test('값 안의 범위를 편 글의 범위로 옮긴다', () => {
  const src = '{"list":[{"hp":"010-1234-5678"},{"hp":"010-2222-3333"}]}';
  const p = prettyJson(src);
  for (const value of ['010-1234-5678', '010-2222-3333']) {
    const at = src.indexOf(value);
    const [s, e] = p.mapRange(at, at + value.length);
    assert.equal(p.text.slice(s, e), value);
  }
  const at = src.lastIndexOf('"010-2222-3333"');          // 닫는 괄호 바로 앞에서 끝나는 범위
  const [s, e] = p.mapRange(at, at + 15);
  assert.equal(p.text.slice(s, e), '"010-2222-3333"');
});

test('JSON 이 아니면 null', () => {
  for (const s of ['', 'hello', '{"a":', '<html>', '[1,2', '"str"', '42', 'null', null, undefined])
    assert.equal(prettyJson(s), null, String(s));
});

test('빈 객체와 배열, 긴 숫자를 그대로 둔다', () => {
  assert.equal(prettyJson('{"a":{},"b":[],"n":12345678901234567890}').text, '{\n  "a": {},\n  "b": [],\n  "n": 12345678901234567890\n}');
  assert.equal(prettyJson(' { "a" : [ ] ,\n "b":{ } } ').text, '{\n  "a": [],\n  "b": {}\n}');
  assert.equal(prettyJson('[]').text, '[]');
});

test('문자열 안의 글자는 바꾸지 않는다', () => {
  const src = '{"k":"\\u0041\\\\","e":"a\\\\\\"b"}';
  assert.equal(prettyJson(src).text, '{\n  "k": "\\u0041\\\\",\n  "e": "a\\\\\\"b"\n}');
});

test('2MB JSON 도 2초 안에 편다', () => {
  const src = '[' + '{"name":"홍길동","hp":"010-1234-5678","n":1},'.repeat(45000) + '{}]';
  const t0 = performance.now();
  const p = prettyJson(src);
  assert.ok(performance.now() - t0 < 2000);
  assert.equal(p.text.length > src.length, true);
  const at = src.lastIndexOf('010-1234-5678');
  assert.equal(p.text.slice(...p.mapRange(at, at + 13)), '010-1234-5678');
});

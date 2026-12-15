import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeBody, base64ToBytes } from '../../extension/panel/lib/charset.js';

const utf8 = (text) => new TextEncoder().encode(text);
const euckr = new Uint8Array([0xC8, 0xAB, 0xB1, 0xE6, 0xB5, 0xBF]);   // 홍길동
const join = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };

test('EUC-KR 본문을 푼다', () => {
  assert.equal(decodeBody(euckr, 'text/html; charset=EUC-KR'), '홍길동');
  assert.equal(decodeBody(euckr, 'text/html'), '홍길동');                       // 머리글에 없어도
  assert.equal(decodeBody(utf8('<meta charset="euc-kr">'), 'text/html'), '<meta charset="euc-kr">');
  assert.equal(decodeBody(utf8('홍길동'), 'application/json'), '홍길동');
});

test('머리글의 약한 charset 은 믿지 않는다', () => {
  assert.equal(decodeBody(euckr, 'text/html; charset=ISO-8859-1'), '홍길동');
  assert.equal(decodeBody(utf8('홍길동'), 'text/html;charset=iso-8859-1'), '홍길동');
});

test('meta 와 BOM 을 본다', () => {
  assert.equal(decodeBody(join(utf8('<html><head><meta http-equiv="Content-Type" content="text/html; charset=euc-kr"></head>'), euckr), ''),
    '<html><head><meta http-equiv="Content-Type" content="text/html; charset=euc-kr"></head>홍길동');
  assert.equal(decodeBody(new Uint8Array([0xEF, 0xBB, 0xBF, 0x61]), 'text/plain'), 'a');
  assert.equal(decodeBody(new Uint8Array([0xFF, 0xFE, 0x61, 0x00]), ''), 'a');
});

test('모르는 이름이나 깨진 바이트에도 던지지 않는다', () => {
  assert.equal(decodeBody(utf8('ok'), 'text/html; charset=bogus-9'), 'ok');
  assert.equal(decodeBody(new Uint8Array(0), 'text/html'), '');
  assert.equal(typeof decodeBody(new Uint8Array([0xFF, 0x00, 0xC8, 0xFF, 0x80]), 'text/html'), 'string');
});

test('base64 를 바이트로', () => {
  assert.deepEqual([...base64ToBytes('yKux5rW/')], [0xC8, 0xAB, 0xB1, 0xE6, 0xB5, 0xBF]);
  assert.deepEqual([...base64ToBytes('')], []);
  assert.equal(base64ToBytes('%%%'), null);
});

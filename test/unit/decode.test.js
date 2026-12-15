import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeValue } from '../../extension/panel/lib/decode.js';

const b64 = (text) => Buffer.from(text, 'utf8').toString('base64');
const kinds = (text) => decodeValue(text).map((d) => d.kind);

test('URL 인코딩을 푼다. 풀어도 같은 글이면 내지 않는다', () => {
  assert.deepEqual(decodeValue('name%3D%ED%99%8D%EA%B8%B8%EB%8F%99%26a%3D1'), [{ kind: 'URL', text: 'name=홍길동&a=1' }]);
  assert.deepEqual(decodeValue('q=a+b%20c'), [{ kind: 'URL', text: 'q=a b c' }]);
  assert.deepEqual(decodeValue('plain text'), []);
  assert.deepEqual(decodeValue('100%'), []);
});

test('Base64 를 푼다(URL 안전 꼴, 채움 없는 꼴 포함). 글이 아닌 바이트는 내지 않는다', () => {
  assert.deepEqual(decodeValue(b64('{"role":"admin","이름":"홍"}')), [{ kind: 'Base64', text: '{"role":"admin","이름":"홍"}' }]);
  assert.deepEqual(decodeValue(b64('user:pass??>>').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')), [{ kind: 'Base64', text: 'user:pass??>>' }]);
  assert.deepEqual(kinds(Buffer.from([0, 1, 2, 250, 251, 252, 9, 8, 7, 6, 5, 4]).toString('base64')), []);
  assert.deepEqual(kinds('password'), []);        // 우연히 Base64 글자로만 된 낱말
  assert.deepEqual(kinds('abc'), []);
});

test('JWT 는 머리와 내용을 편다', () => {
  const jwt = `${b64('{"alg":"HS256"}').replace(/=+$/, '')}.${b64('{"sub":"1","exp":1800000000}').replace(/=+$/, '')}.c2ln`;
  const [d] = decodeValue(jwt);
  assert.equal(d.kind, 'JWT');
  assert.match(d.text, /"alg":"HS256"[\s\S]*"sub": "1"[\s\S]*exp 2027-01-15T08:00:00Z/);
});

test('겹쳐 싼 것은 한 겹씩 푼다: URL 인코딩 안의 Base64', () => {
  const inner = b64('id=1042&role=user');
  assert.deepEqual(decodeValue(encodeURIComponent(inner)), [{ kind: 'URL', text: inner }, { kind: 'URL → Base64', text: 'id=1042&role=user' }]);
});

test('16진수로 적은 글을 푼다', () => {
  assert.deepEqual(decodeValue(Buffer.from('admin=true').toString('hex')), [{ kind: 'Hex', text: 'admin=true' }]);
  assert.deepEqual(kinds('8F3A61D0C21B4E7A9D10'), []);       // 글이 아닌 16진수(세션 값)
});

test('앞뒤 공백과 따옴표는 떼고 본다. 빈 글, 너무 긴 글은 보지 않는다', () => {
  assert.deepEqual(decodeValue(`  "${b64('hello world!')}" `), [{ kind: 'Base64', text: 'hello world!' }]);
  assert.deepEqual(decodeValue(''), []);
  assert.deepEqual(decodeValue('%41'.repeat(40000)), []);
});

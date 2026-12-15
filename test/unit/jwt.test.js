import test from 'node:test';
import assert from 'node:assert/strict';
import { findJwt, jwtInfo } from '../../extension/panel/detect/jwt.js';

const b64 = (s) => Buffer.from(s).toString('base64url');
const jwt = (header, payload, sig = 'c2ln') => `${b64(JSON.stringify(header))}.${b64(JSON.stringify(payload))}.${sig}`;
const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln';

test('JWT 를 풀어 약한 점을 볼 재료를 준다', () => {
  const info = jwtInfo(jwt({ alg: 'HS256' }, { sub: '1042', role: 'USER', exp: 1800000000 }));
  assert.deepEqual([info.alg, info.exp, info.claims], ['HS256', 1800000000, ['sub', 'role', 'exp']]);
  assert.deepEqual(info.header, { alg: 'HS256' });
  assert.equal(info.payload.role, 'USER');
  assert.equal(jwtInfo('eyJ.eyJ.x'), null);
});

test('알고리즘, 만료, 담긴 항목의 이름', () => {
  const a = jwtInfo(JWT);
  assert.deepEqual([a.alg, a.exp, a.claims], ['HS256', null, ['sub']]);
  const b = jwtInfo('eyJhbGciOiJub25lIn0.eyJleHAiOjEsImVtYWlsIjoiYSJ9.');
  assert.deepEqual([b.alg, b.exp, b.claims], ['none', 1, ['exp', 'email']]);
  assert.equal(jwtInfo('not.a.jwt'), null);
  assert.equal(jwtInfo(`${b64('[1]')}.${b64('{}')}.x`), null);
});

test('거친 내용에도 던지지 않는다', () => {
  const head = b64('{"alg":"HS256"}');
  assert.equal(jwtInfo(`${head}.${b64('{"exp":1e999}')}.x`).exp, null);
  assert.equal(jwtInfo(`${head}.${b64('{"exp":true}')}.x`).exp, null);
  assert.equal(jwtInfo(`${head}.${b64('['.repeat(100000) + ']'.repeat(100000))}.x`), null);
  assert.equal(jwtInfo(`${b64('{"typ":"JWT"}')}.${b64('{}')}.x`).alg, '');
});

test('글에서 첫 JWT 를 찾는다', () => {
  assert.equal(findJwt(`Bearer ${JWT}`), JWT);
  assert.equal(findJwt('no token here'), null);
});

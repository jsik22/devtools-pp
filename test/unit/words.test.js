import test from 'node:test';
import assert from 'node:assert/strict';
import { WORDS, normKey, keyMatches } from '../../extension/panel/lib/words.js';

test('키 이름을 고르고 낱말 묶음에 견준다', () => {
  assert.equal(normKey('login_Pwd'), 'loginpwd');
  assert.equal(keyMatches('password', 'userPw'), true);
  assert.equal(keyMatches('password', 'passport'), false);
  assert.equal(keyMatches('csrf', 'X-XSRF-TOKEN'), true);
});

test('한글 키는 남기고 기호는 버린다', () => {
  assert.equal(normKey('주민 번호(앞)'), '주민번호앞');
  assert.equal(normKey('_csrf.headerName'), 'csrfheadername');
  assert.equal(normKey(''), '');
});

test('exact, contains, suffix, regex 가운데 하나에 걸리면 된다', () => {
  assert.equal(keyMatches('password', 'pass'), true);            // exact
  assert.equal(keyMatches('password', 'loginPasswd'), true);     // contains
  assert.equal(keyMatches('password', 'mbrPwd'), true);          // suffix
  assert.equal(keyMatches('password', 'pw2'), true);             // regex: 확인용 칸
  assert.equal(keyMatches('password', 'userPass'), true);        // regex: 앞말 + pass
  assert.equal(keyMatches('token', 'JSESSIONID'), true);
  assert.equal(keyMatches('rrn_keys', 'ihidnum'), true);
});

test('except 의 말이 들었거나 이름이 비면 걸리지 않는다', () => {
  assert.equal(keyMatches('password', '암호화방식'), false);
  assert.equal(keyMatches('password', 'bypassMode'), false);
  assert.equal(keyMatches('password', 'compass'), false);
  assert.equal(keyMatches('password', ''), false);
  assert.equal(keyMatches('password', '---'), false);
});

test('목록 꼴의 묶음도 들어 있다', () => {
  assert.ok(WORDS.name_keys.includes('usernm'));
  assert.ok(WORDS.internal_tlds.includes('internal'));
  assert.ok(WORDS.meta_suffix.includes('type'));
});

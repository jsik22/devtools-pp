import test from 'node:test';
import assert from 'node:assert/strict';
import { createBodyCache } from '../../extension/panel/crawl/bodies.js';

const b64 = (text) => Buffer.from(text, 'utf8').toString('base64');
const make = () => { const clock = { t: 1000 }; return { clock, b: createBodyCache({ now: () => clock.t }) }; };
const entry = (url, text, more = {}) => ({ method: 'GET', url, status: 200, base64: b64(text), contentType: 'text/plain', ...more });

test('본문 창고: 주소와 상태와 크기가 맞는 가장 오래된 것을 준다', () => {
  const { b, clock } = make();
  b.put(entry('https://h.io/a', 'one'));
  b.put(entry('https://h.io/a', 'second'));
  assert.equal(b.take({ method: 'GET', url: 'https://h.io/a', status: 200, size: 6 }), 'second');
  assert.equal(b.take({ method: 'GET', url: 'https://h.io/a', status: 200, size: 3 }), 'one');
  assert.equal(b.take({ method: 'GET', url: 'https://h.io/a', status: 200, size: 3 }), null);
  clock.t += 31000; b.put(entry('https://h.io/z', 'x'));
  clock.t += 31000; assert.equal(b.take({ method: 'GET', url: 'https://h.io/z', status: 200, size: 1 }), null);
});

test('본문 창고: 메서드나 상태가 다르면 주지 않는다. 크기를 모르는 기록에는 가장 오래된 것을 준다', () => {
  const { b } = make();
  b.put(entry('https://h.io/a', 'one'));
  b.put(entry('https://h.io/a', 'two!'));
  assert.equal(b.take({ method: 'POST', url: 'https://h.io/a', status: 200, size: 3 }), null);
  assert.equal(b.take({ method: 'GET', url: 'https://h.io/a', status: 404, size: 3 }), null);
  assert.equal(b.take({ method: 'GET', url: 'https://h.io/a', status: 200, size: 99 }), null);
  assert.equal(b.take({ method: 'get', url: 'https://h.io/a', status: 200, size: 0 }), 'one');
  assert.equal(b.take({ method: 'GET', url: 'https://h.io/a', status: 200, size: 0 }), 'two!');
});

test('본문 창고: 문자 집합에 맞게 풀고, 글로 온 본문도 받는다', () => {
  const { b } = make();
  const euckr = Buffer.from([0xB0, 0xA1, 0xB3, 0xAA]).toString('base64');       // "가나" (EUC-KR)
  b.put({ method: 'GET', url: 'https://h.io/k', status: 200, base64: euckr, contentType: 'text/html; charset=euc-kr' });
  assert.equal(b.take({ method: 'GET', url: 'https://h.io/k', status: 200, size: 4 }), '가나');
  b.put({ method: 'GET', url: 'https://h.io/t', status: 200, text: '한글 text', contentType: 'text/plain' });
  assert.equal(b.take({ method: 'GET', url: 'https://h.io/t', status: 200, size: 11 }), '한글 text');
  b.put({ method: 'GET', url: 'https://h.io/bad', status: 200, base64: '***', contentType: 'text/plain' });
  assert.equal(b.take({ method: 'GET', url: 'https://h.io/bad', status: 200, size: 0 }), null);
});

test('본문 창고: 쌓아 두는 수에 한도가 있다', () => {
  const { b } = make();
  for (let i = 0; i < 260; i++) b.put(entry(`https://h.io/${i}`, 'x'));
  assert.equal(b.take({ method: 'GET', url: 'https://h.io/0', status: 200, size: 1 }), null);
  assert.equal(b.take({ method: 'GET', url: 'https://h.io/259', status: 200, size: 1 }), 'x');
});

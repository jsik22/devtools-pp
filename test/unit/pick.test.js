import test from 'node:test';
import assert from 'node:assert/strict';
import { pick, charge, createSessionWatch, learn } from '../../extension/panel/crawl/pick.js';
import { btn, link } from './fake-site.js';

test('차례대로 고르고, 고른 것은 다시 고르지 않는다', () => {
  const items = [btn('a'), btn('b'), btn('c')];
  assert.equal(pick(items, new Set(), new Map(), 3).key, 'a');
  assert.equal(pick(items, new Set(['a']), new Map(), 3).key, 'b');
  assert.equal(pick(items, new Set(['a', 'b', 'c']), new Map(), 3), null);
  assert.equal(pick([], new Set(), new Map(), 3), null);
});

test('같은 모양은 세 번까지 누른다', () => {
  const rows = Array.from({ length: 10 }, (_, i) => btn(`row${i}`, { shape: 'button|row-btn|call(S,S)' }));
  const done = new Set();
  const counts = new Map();
  const clicked = [];
  for (;;) {
    const it = pick(rows, done, counts, 3);
    if (!it) break;
    done.add(it.key);
    charge(counts, it.shape, clicked.length === 0);             // 첫 번째만 새 주소 틀을 냈다
    clicked.push(it.key);
  }
  assert.deepEqual(clicked, ['row0', 'row1', 'row2']);
});

test('위험 낱말이 든 것, 링크, 비밀번호 폼의 단추는 고르지 않는다', () => {
  const items = [btn('bye', { label: '로그아웃' }), btn('exit', { label: '종료', danger: '종료 doLogout()' }), btn('del', { label: '삭제' }),
    btn('rm', { danger: 'btnDelete fn_delete(3)' }), link('/nav'), btn('login', { kind: 'submit', label: '로그인', password: true }), btn('ok')];
  assert.equal(pick(items, new Set(), new Map(), 3).key, 'ok');
});

test('처음은 세고, 그 뒤로 새것을 낸 누름은 세지 않는다', () => {
  const counts = new Map();
  for (const novel of [true, true, false, true, false]) charge(counts, 's', novel);
  assert.equal(counts.get('s'), 3);                             // 처음 1, 새것을 낸 둘은 0, 허탕 둘은 1씩
});

test('비밀번호 화면이 세 번 이어지면 알린다', () => {
  const w = createSessionWatch(3);
  assert.deepEqual([true, true, false, true, true, true].map((x) => w.seen(x)), [false, false, false, false, false, true]);
  const two = createSessionWatch(2);
  assert.deepEqual([true, true].map((x) => two.seen(x)), [false, true]);
});

test('눌러 일어난 일이 다른 화면에서도 같으면 안다', () => {
  const seen = new Map();
  const settled = new Set();
  assert.equal(learn(seen, settled, 'logo', '/home'), false);
  assert.equal(learn(seen, settled, 'logo', '/home'), true);
  assert.equal(settled.has('logo'), true);
  assert.equal(learn(seen, settled, 'next', '/a?page=2'), false);
  assert.equal(learn(seen, settled, 'next', '/b?page=2'), false);       // 화면마다 다른 일이 일어난다
  assert.equal(learn(seen, settled, 'next', '/b?page=2'), false);       // 한 번 달랐으면 계속 누른다
  assert.equal(settled.has('next'), false);
});

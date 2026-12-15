import test from 'node:test';
import assert from 'node:assert/strict';
import { createPad, noteBlock } from '../../extension/panel/lib/pad.js';

function fakeStorage(initial = {}) {
  const data = { ...initial };
  return { data, sets: 0, get: async (key) => ({ [key]: data[key] }), async set(items) { this.sets++; Object.assign(data, items); } };
}
const tick = (ms) => new Promise((done) => setTimeout(done, ms));

test('메모장의 글을 저장해 두고 다시 읽는다. 치는 동안에는 모아서 한 번 적는다', async () => {
  const storage = fakeStorage({ notes: '어제 적은 것' });
  const pad = createPad({ storage, delayMs: 20 });
  await pad.load();
  assert.equal(pad.text, '어제 적은 것');
  pad.set('a'); pad.set('ab'); pad.set('abc');
  assert.equal(storage.sets, 0);
  await tick(50);
  assert.deepEqual([storage.sets, storage.data.notes, pad.text], [1, 'abc', 'abc']);
});

test('덧붙이면 빈 줄을 두고 끝에 붙고, 듣는 쪽에 알린다', async () => {
  const pad = createPad({ storage: fakeStorage({ notes: '첫 줄' }), delayMs: 5 });
  await pad.load();
  let told = 0;
  pad.on(() => { told++; });
  await pad.append('둘째 토막');
  assert.deepEqual([pad.text, told], ['첫 줄\n\n둘째 토막\n', 1]);
  const empty = createPad({ storage: fakeStorage(), delayMs: 5 });
  await empty.load();
  await empty.append('처음');
  assert.equal(empty.text, '처음\n');
});

test('요청을 메모장에 보낼 토막: 메서드·주소·상태, 요청별 메모, 요청의 원문', () => {
  const record = { method: 'POST', url: 'https://h.io/api/save?x=1', host: 'h.io', path: '/api/save?x=1', status: 200, httpVersion: 'HTTP/1.1',
    reqHeaders: [['Host', 'h.io'], ['Content-Type', 'application/json']], reqBody: '{"id":1}', note: 'IDOR 의심' };
  assert.equal(noteBlock(record), '## POST https://h.io/api/save?x=1 → 200\nIDOR 의심\n\n```http\nPOST /api/save?x=1 HTTP/1.1\nHost: h.io\nContent-Type: application/json\n\n{"id":1}\n```');
  assert.match(noteBlock({ ...record, note: '', status: 0, reqBody: null }), /^## POST https:\/\/h\.io\/api\/save\?x=1 → —\n\n```http\n/);
});

test('창이 둘이어도 덧붙이기가 다른 창의 글을 지우지 않는다. 다른 창이 바꾼 글은 sync 로 받는다', async () => {
  const data = {};
  const storage = { get: async (key) => ({ [key]: data[key] }), set: async (items) => { Object.assign(data, items); } };
  const a = createPad({ storage, delayMs: 5 });
  const b = createPad({ storage, delayMs: 5 });
  await a.load(); await b.load();
  a.set('from A');
  await new Promise((resolve) => setTimeout(resolve, 20));
  await b.append('## block');
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(data.notes, 'from A\n\n## block\n');
  let told = 0;
  a.on(() => { told++; });
  await a.sync();
  assert.deepEqual([a.text, told], ['from A\n\n## block\n', 1]);
  await a.sync();
  assert.equal(told, 1);            // 달라진 것이 없으면 알리지 않는다
  a.set('typing…');                 // 치는 중(아직 저장 전)에는 남의 글로 덮지 않는다
  data.notes = 'other';
  await a.sync();
  assert.equal(a.text, 'typing…');
});

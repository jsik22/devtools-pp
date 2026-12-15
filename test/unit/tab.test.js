import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTab } from '../../extension/panel/crawl/tab.js';
import { GUARD_SCRIPT } from '../../extension/panel/crawl/page-script.js';
import { fakeClock } from './fake-clock.js';

let calls, queue, listeners, dialogs, opened, clock, tab, created, removed;
const value = (v) => ({ result: { value: v } });
const sent = (method) => calls.filter((c) => c.method === method);
const reply = (method, ...results) => { queue[method] = [...(queue[method] || []), ...results]; };
const rejectNext = (method, message) => reply(method, new Error(message));
const fire = (method, params = {}, sessionId) => { for (const fn of [...listeners]) fn(method, params, sessionId); };
const tick = () => new Promise((resolve) => setImmediate(resolve));
const settled = async (p) => { let done = false; p.then(() => { done = true; }, () => { done = true; }); await tick(); return done; };
const will = (requestId, method, url, type = 'XHR') => fire('Network.requestWillBeSent', { requestId, request: { method, url }, type });
const got = (requestId, status = 200, more = {}) => fire('Network.responseReceived', { requestId, type: more.type || 'XHR', response: { status, ...more } });

function fakeDbg() {
  return {
    send(method, params = {}, sessionId) {
      calls.push({ method, params, sessionId });
      const next = queue[method]?.shift();
      if (next instanceof Error) return Promise.reject(next);
      if (typeof next === 'function') return next(params);
      return Promise.resolve(next || {});
    },
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}
const fakeTabs = () => ({
  onCreated: { addListener: (fn) => created.add(fn), removeListener: (fn) => created.delete(fn) },
  remove: async (id) => { removed.push(id); },
});

beforeEach(async () => {
  calls = []; queue = {}; listeners = new Set(); dialogs = []; opened = []; created = new Set(); removed = [];
  clock = fakeClock();
  tab = createTab({ dbg: fakeDbg(), clock, tabs: fakeTabs(), tabId: 7, onDialog: (type, message) => dialogs.push([type, message]), onOpen: (url) => opened.push(url) });
  reply('Page.addScriptToEvaluateOnNewDocument', { identifier: 'g1' });
  await tab.start();
});

test('켤 때 화면에 넣는 것들', () => {
  for (const m of ['Page.enable', 'Network.enable', 'Runtime.enable']) assert.equal(sent(m).length, 1, m);
  assert.deepEqual(sent('Runtime.addBinding')[0].params, { name: '__dtppOpen' });
  assert.deepEqual(sent('Page.addScriptToEvaluateOnNewDocument')[0].params, { source: GUARD_SCRIPT });
  assert.deepEqual(sent('Emulation.setFocusEmulationEnabled')[0].params, { enabled: true });
  assert.deepEqual(sent('Page.setInterceptFileChooserDialog')[0].params, { enabled: true });       // 파일 고르는 창이 뜨지 않게
});

test('가운데를 눌러 사람이 누른 것처럼 보낸다', async () => {
  reply('Runtime.evaluate', value({ x: 120, y: 48, covered: false }));
  assert.equal(await tab.press({ key: 'k' }), 'ok');
  assert.deepEqual(sent('Input.dispatchMouseEvent').map((c) => [c.params.type, c.params.x, c.params.y]), [['mouseMoved', 120, 48], ['mousePressed', 120, 48], ['mouseReleased', 120, 48]]);
  assert.deepEqual(sent('Input.dispatchMouseEvent').slice(1).map((c) => [c.params.button, c.params.clickCount]), [['left', 1], ['left', 1]]);
});

test('덮여 있으면 click() 으로 물러서고, 사라졌으면 gone', async () => {
  reply('Runtime.evaluate', value({ covered: true }), value('ok'));
  assert.equal(await tab.press({ key: 'k' }), 'ok');
  assert.equal(sent('Input.dispatchMouseEvent').length, 0);
  reply('Runtime.evaluate', value('gone'));
  assert.equal(await tab.press({ key: 'k' }), 'gone');
  reply('Runtime.evaluate', value({ covered: true }), value('gone'));
  assert.equal(await tab.press({ key: 'k' }), 'gone');
});

test('요청이 잦아들기를 기다린다', async () => {
  will('1', 'GET', 'https://h.io/a');
  const p = tab.waitQuiet(500, 8000);
  clock.advance(400); fire('Network.loadingFinished', { requestId: '1' }); clock.advance(499);
  assert.equal(await settled(p), false);
  clock.advance(2);
  assert.equal(await settled(p), true);
  assert.equal(await p, true);
});

test('잦아들지 않아도 한도에서 돌아온다', async () => {
  const p = tab.waitQuiet(500, 8000);
  for (let n = 0; n < 40; n++) { will(`r${n}`, 'GET', `https://h.io/poll/${n}`); clock.advance(199); }
  assert.equal(await settled(p), false);
  clock.advance(100);
  assert.equal(await p, false);
});

test('오래 열어 두는 연결은 잦아들기를 막지 않는다. 불린 때부터 적어도 quiet 만큼은 기다린다', async () => {
  const first = tab.waitQuiet(500, 8000);
  clock.advance(499); assert.equal(await settled(first), false);
  clock.advance(1); assert.equal(await first, true);
  will('long', 'GET', 'https://h.io/events', 'EventSource');
  clock.advance(5001);
  const p = tab.waitQuiet(500, 8000);
  clock.advance(500);
  assert.equal(await p, true);
});

test('화면을 연다: 다 열릴 때까지 기다리고, 못 갔으면 오류 글을 준다', async () => {
  reply('Page.navigate', { loaderId: 'L1' });
  const p = tab.navigate('https://h.io/a', 30000);
  await tick(); assert.equal(await settled(p), false);
  fire('Page.loadEventFired', {}, 's1');                   // 프레임의 것은 아니다
  assert.equal(await settled(p), false);
  fire('Page.loadEventFired', {});
  assert.equal(await p, '');
  reply('Page.navigate', { errorText: 'net::ERR_ABORTED' });
  assert.equal(await tab.navigate('https://h.io/b', 30000), 'net::ERR_ABORTED');
  rejectNext('Page.navigate', 'Cannot navigate to invalid URL');
  assert.match(await tab.navigate('nope', 30000), /invalid URL/);
  reply('Page.navigate', {});                              // 같은 문서 안의 이동(#)은 기다리지 않는다
  assert.equal(await tab.navigate('https://h.io/a#x', 30000), '');
});

test('열리지 않는 화면은 참는 한도에서 그만 기다린다', async () => {
  reply('Page.navigate', { loaderId: 'L1' });
  const p = tab.navigate('https://h.io/slow', 30000);
  await tick(); clock.advance(30000);
  assert.equal(await p, '');                               // 답이 늦는지는 waitAnswers 가 본다
  reply('Page.navigate', () => new Promise(() => {}));     // 명령 자체가 돌아오지 않는다
  const q = tab.navigate('https://h.io/dead', 30000);
  await tick(); clock.advance(30000);
  assert.equal(await q, 'timed out');
  assert.equal(sent('Page.stopLoading').length, 1);
});

test('누른 뒤의 요청에 답이 오기를 기다린다', async () => {
  will('0', 'GET', 'https://h.io/before');
  const mark = tab.mark();
  will('1', 'POST', 'https://h.io/api/a'); will('2', 'GET', 'https://h.io/img.png', 'Image'); will('3', 'GET', 'https://h.io/poll', 'Fetch');
  const p = tab.waitAnswers(mark, 30000, (method, url) => url.endsWith('/poll'));
  will('4', 'GET', 'https://h.io/later');                  // 이 뒤에 새로 나간 것은 보지 않는다
  assert.equal(await settled(p), false);
  got('1');
  assert.deepEqual(await p, []);
  const mark2 = tab.mark();
  will('5', 'GET', 'https://h.io/slow'); will('6', 'GET', 'https://h.io/failed');
  fire('Network.loadingFailed', { requestId: '6', errorText: 'net::ERR_FAILED' });
  const q = tab.waitAnswers(mark2, 30000);
  clock.advance(30000);
  assert.deepEqual(await q, [{ method: 'GET', url: 'https://h.io/slow' }]);
});

test('서버에 닿은 요청이 있었는지. 막힌 것과 캐시에서 나온 것은 닿은 것이 아니다', async () => {
  const mark = tab.mark();
  assert.equal(tab.sent(mark), false);
  will('1', 'POST', 'https://h.io/api/save');
  fire('Network.loadingFailed', { requestId: '1', errorText: 'net::ERR_BLOCKED_BY_CLIENT' });
  will('2', 'GET', 'https://h.io/app.js', 'Script'); fire('Network.requestServedFromCache', { requestId: '2' });
  will('3', 'GET', 'https://h.io/c.css', 'Stylesheet'); got('3', 200, { fromDiskCache: true, type: 'Stylesheet' });
  will('4', 'GET', 'data:text/plain,hi');
  assert.equal(tab.sent(mark), false);
  assert.deepEqual(tab.requests(mark), [
    { method: 'POST', url: 'https://h.io/api/save', type: 'XHR', blocked: true },
    { method: 'GET', url: 'https://h.io/app.js', type: 'Script', blocked: false },
    { method: 'GET', url: 'https://h.io/c.css', type: 'Stylesheet', blocked: false },
  ]);
  will('5', 'GET', 'https://h.io/api/list');
  assert.equal(tab.sent(mark), true);
  assert.equal(tab.sent(tab.mark()), false);
});

test('그만 보내라는 답', () => {
  const mark = tab.mark();
  will('1', 'GET', 'https://h.io/api/a'); got('1', 404);
  will('2', 'GET', 'https://h.io/logo.png', 'Image'); got('2', 503, { type: 'Image' });
  will('3', 'GET', 'https://cdn.net/x'); got('3', 503);
  assert.equal(tab.refused(mark, (url) => url.includes('//h.io')), null);
  assert.deepEqual(tab.refused(mark), { status: 503, method: 'GET', url: 'https://cdn.net/x' });
  will('4', 'POST', 'https://h.io/api/b'); got('4', 429);
  assert.deepEqual(tab.refused(mark, (url) => url.includes('//h.io')), { status: 429, method: 'POST', url: 'https://h.io/api/b' });
  assert.equal(tab.refused(tab.mark()), null);
});

test('쉬는 것은 서버에 나간 요청이 있었을 때뿐이다', async () => {
  assert.equal(await settled(tab.rest(1000)), true);        // 나간 것이 없다
  will('1', 'GET', 'https://h.io/a');
  const p = tab.rest(1000);
  clock.advance(999); assert.equal(await settled(p), false);
  clock.advance(1); assert.equal(await settled(p), true);
  assert.equal(await settled(tab.rest(1000)), true);
});

test('대화상자: alert 는 확인, confirm 과 prompt 는 취소, 글은 알린다', async () => {
  for (const type of ['alert', 'confirm', 'prompt', 'beforeunload']) fire('Page.javascriptDialogOpening', { type, message: 'm-' + type });
  assert.deepEqual(sent('Page.handleJavaScriptDialog').map((c) => c.params.accept), [true, false, false, true]);
  assert.deepEqual(dialogs, [['alert', 'm-alert'], ['confirm', 'm-confirm'], ['prompt', 'm-prompt']]);
  fire('Page.javascriptDialogOpening', { type: 'alert', message: 'in frame' }, 's1');
  assert.equal(sent('Page.handleJavaScriptDialog').at(-1).sessionId, 's1');
});

test('열려던 새 창의 주소를 알린다', () => {
  fire('Runtime.bindingCalled', { name: '__dtppOpen', payload: 'https://h.io/popup/notice' });
  fire('Runtime.bindingCalled', { name: 'other', payload: 'https://h.io/x' });
  assert.deepEqual(opened, ['https://h.io/popup/notice']);
});

test('그래도 뜬 새 탭은 주소를 알리고 닫는다', async () => {
  fire('Page.windowOpen', { url: 'https://h.io/popup/real' });
  for (const fn of created) fn({ id: 31, openerTabId: 7 });
  for (const fn of created) fn({ id: 32, openerTabId: 9 });       // 다른 탭이 연 것
  for (const fn of created) fn({ id: 33 });                       // 사람이 연 것
  await tick();
  assert.deepEqual([opened, removed], [['https://h.io/popup/real'], [31]]);
});

test('다른 사이트 프레임의 세션에도 지킴 스크립트를 넣는다', () => {
  fire('Target.attachedToTarget', { sessionId: 's1', targetInfo: { type: 'iframe' }, waitingForDebugger: true });
  fire('Target.attachedToTarget', { sessionId: 's2', targetInfo: { type: 'worker' }, waitingForDebugger: true });
  assert.deepEqual(sent('Page.addScriptToEvaluateOnNewDocument').map((c) => c.sessionId), [undefined, 's1']);
  assert.deepEqual(sent('Runtime.addBinding').map((c) => c.sessionId), [undefined, 's1']);
});

test('화면을 읽는다. 화면이 넘어가는 중이라 스크립트가 실패하면 던진다', async () => {
  reply('Runtime.evaluate', value({ items: [{ key: 'a' }], password: 1 }));
  assert.deepEqual(await tab.read(), { items: [{ key: 'a' }], password: true });
  rejectNext('Runtime.evaluate', 'Execution context was destroyed');
  await assert.rejects(tab.read(), /context/);
  reply('Runtime.evaluate', { exceptionDetails: { text: 'Uncaught', exception: { description: 'TypeError: x is not a function\n    at <anonymous>' } } });
  await assert.rejects(tab.read(), /TypeError: x is not a function$/);
  reply('Runtime.evaluate', value('nope'));
  await assert.rejects(tab.read(), /could not read/);
  reply('Runtime.evaluate', () => new Promise(() => {}));           // 멈춘 화면
  const p = tab.read();
  await tick(); clock.advance(10000);
  await assert.rejects(p, /timed out/);
  reply('Runtime.evaluate', value('https://h.io/now'));
  assert.equal(await tab.url(), 'https://h.io/now');
});

test('끄면 넣은 것을 거두고, 기다리던 것을 놓아 준다', async () => {
  const waiting = tab.waitQuiet(500, 8000);
  will('1', 'GET', 'https://h.io/a');
  await tab.stop();
  assert.equal(await waiting, false);
  assert.deepEqual(sent('Page.removeScriptToEvaluateOnNewDocument')[0].params, { identifier: 'g1' });
  assert.deepEqual(sent('Emulation.setFocusEmulationEnabled').at(-1).params, { enabled: false });
  assert.deepEqual(sent('Page.setInterceptFileChooserDialog').at(-1).params, { enabled: false });
  assert.match(sent('Runtime.evaluate').at(-1).params.expression, /__dtppRestore/);
  assert.deepEqual([listeners.size, created.size, clock.pending], [0, 0, 0]);
});

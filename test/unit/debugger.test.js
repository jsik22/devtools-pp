import test from 'node:test';
import assert from 'node:assert/strict';
import { createDebugger } from '../../extension/panel/debugger.js';
import { fakeChrome } from './fake-chrome.js';

const tabId = 7;
const beats = (port) => port.sent.filter((m) => m.t === 'beat').length;

test('첫 쓰임에 붙고 마지막 쓰임에 뗀다', async () => {
  const f = fakeChrome();
  const d = createDebugger({ chrome: f.chrome, tabId });
  await d.acquire('crawl'); await d.acquire('replay'); await d.acquire('crawl');
  assert.deepEqual([f.calls('attach'), d.attached], [1, true]);
  await d.release('crawl'); assert.equal(f.calls('detach'), 0);
  await d.release('replay'); assert.deepEqual([f.calls('detach'), d.attached], [1, false]);
  await d.release('replay'); assert.equal(f.calls('detach'), 1);
  // 깔끔하게 뗄 때는 워커에 알리고 끈을 끊는다(워커가 뒷정리를 하지 않게)
  assert.deepEqual([f.port().sent.at(-1), f.port().open], [{ t: 'bye' }, false]);
});

test('함께 들어온 쓰임은 한 번만 붙는다. 붙지 못하면 던지고 쓰임을 비운다', async () => {
  const f = fakeChrome();
  const d = createDebugger({ chrome: f.chrome, tabId });
  await Promise.all([d.acquire('crawl'), d.acquire('intercept')]);
  assert.equal(f.calls('attach'), 1);
  await d.release('crawl'); await d.release('intercept');       // 신호 타이머를 남기지 않는다
  const bad = fakeChrome({ fail: { attach: 'Cannot attach' } });
  const e = createDebugger({ chrome: bad.chrome, tabId });
  await assert.rejects(e.acquire('crawl'), /Cannot attach/);
  assert.deepEqual([e.attached, bad.ports.length], [false, 0]);
});

test('붙어 있는 동안 신호를 보내고, 끈이 끊기면 다시 잇는다', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const f = fakeChrome();
  const d = createDebugger({ chrome: f.chrome, tabId });
  await d.acquire('crawl');
  assert.equal(f.port().name, 'dtpp:7');
  t.mock.timers.tick(10000); t.mock.timers.tick(10000);
  assert.equal(beats(f.port()), 2);
  d.tellWorker({ t: 'crawl', startUrl: 'https://h.io/main' });
  f.port().drop();                                        // 워커가 꺼졌다
  assert.equal(f.calls('connect'), 2);
  assert.deepEqual(f.port().sent, [{ t: 'crawl', startUrl: 'https://h.io/main' }]);     // 새 워커는 Crawl 중인 것을 모른다. 다시 알린다
  d.tellWorker({ t: 'crawl-end' });
  f.port().drop();
  assert.deepEqual([f.calls('connect'), f.port().sent], [3, []]);
  await d.release('crawl');
  const last = f.port();
  t.mock.timers.tick(10000);
  assert.equal(beats(last), 0);
  last.drop();
  assert.equal(f.calls('connect'), 3);                    // 뗀 뒤에는 다시 잇지 않는다
});

test('명령을 보내고, 이 탭의 사건만 듣는다', async () => {
  const f = fakeChrome({ fail: { 'Fetch.failRequest': 'Invalid InterceptionId' } });
  const d = createDebugger({ chrome: f.chrome, tabId });
  const got = [];
  const off = d.on((method, params, sessionId) => got.push([method, params.n, sessionId]));
  await d.acquire('crawl');
  await d.send('Fetch.enable', {});
  await d.send('Fetch.continueRequest', { requestId: 'r1' }, 's1');
  assert.deepEqual(f.log.slice(-2), ['Fetch.enable', 'Fetch.continueRequest r1 @s1']);
  await assert.rejects(d.send('Fetch.failRequest', { requestId: 'x' }), /Invalid InterceptionId/);
  f.fire('onEvent', { tabId }, 'Page.loadEventFired', { n: 1 });
  f.fire('onEvent', { tabId, sessionId: 's1' }, 'Fetch.requestPaused', { n: 2 });
  f.fire('onEvent', { tabId: 8 }, 'Page.loadEventFired', { n: 3 });       // 다른 탭의 사건은 흘려보낸다
  off();
  f.fire('onEvent', { tabId }, 'Page.loadEventFired', { n: 4 });
  assert.deepEqual(got, [['Page.loadEventFired', 1, undefined], ['Fetch.requestPaused', 2, 's1']]);
  await d.release('crawl');
  await assert.rejects(d.send('Fetch.enable', {}), /not attached/);
});

test('예기치 않게 떨어지면 알리고 쓰임을 비운다', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const f = fakeChrome();
  const d = createDebugger({ chrome: f.chrome, tabId });
  const lost = [];
  d.onLost((reason) => lost.push(reason));
  f.fire('onDetach', { tabId }, 'target_closed');               // 붙어 있지 않을 때의 것은 흘려보낸다
  await d.acquire('crawl');
  f.fire('onDetach', { tabId: 8 }, 'canceled_by_user');
  f.fire('onDetach', { tabId }, 'canceled_by_user');
  assert.deepEqual(lost, ['canceled_by_user']); assert.equal(d.attached, false);
  assert.equal(f.calls('detach'), 0);
  assert.equal(f.port().open, false);
  t.mock.timers.tick(10000);
  assert.equal(beats(f.port()), 0);
  await d.acquire('crawl');                                     // 다시 붙을 수 있다
  assert.deepEqual([f.calls('attach'), d.attached], [2, true]);
  await d.release('crawl');
  assert.deepEqual(lost, ['canceled_by_user']);                 // 스스로 뗀 것은 알리지 않는다
});

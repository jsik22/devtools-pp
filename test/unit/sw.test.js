import test from 'node:test';
import assert from 'node:assert/strict';
import { createCleanup } from '../../extension/sw.js';
import { fakeChrome, fakePort } from './fake-chrome.js';

const paused = (requestId, method, more = {}) => ({ requestId, request: { method }, ...more });

test('워커: 끈이 끊기면 걸려 있던 쓰기를 막고, 떼고, 시작 화면으로 돌린다', async () => {
  const f = fakeChrome();
  const c = createCleanup({ chrome: f.chrome });
  const port = fakePort('dtpp:7');
  c.onPort(port); port.emit({ t: 'beat' }); port.emit({ t: 'crawl', startUrl: 'https://h.io/main' });
  c.onEvent({ tabId: 7 }, 'Fetch.requestPaused', paused('a', 'POST'));
  c.onEvent({ tabId: 7 }, 'Fetch.requestPaused', paused('b', 'GET'));
  c.onEvent({ tabId: 8 }, 'Fetch.requestPaused', paused('c', 'POST'));
  c.onEvent({ tabId: 7 }, 'Fetch.requestPaused', paused('d', 'POST', { responseStatusCode: 200 }));     // 응답 단계: 이미 서버에 닿았다
  c.onEvent({ tabId: 7 }, 'Network.requestWillBeSent', paused('e', 'POST'));
  await port.drop();
  // 읽는 메서드도 막는다(주소에 위험한 낱말이 든 GET 이 걸려 있을 수 있다)
  assert.deepEqual(f.log, ['Fetch.failRequest a', 'Fetch.failRequest b', 'detach 7', 'tabs.update 7 https://h.io/main']);
});

test('워커: Crawl 중이 아니었으면 탭을 건드리지 않는다', async () => {
  const f = fakeChrome();
  const c = createCleanup({ chrome: f.chrome });
  const port = fakePort('dtpp:7');
  c.onPort(port); port.emit({ t: 'crawl', startUrl: 'https://h.io/main' }); port.emit({ t: 'crawl-end' });
  await port.drop();
  assert.deepEqual(f.log, ['detach 7']);
});

test('워커: 패널이 깔끔하게 뗀 뒤 끊은 끈에는 아무것도 하지 않는다', async () => {
  const f = fakeChrome();
  const c = createCleanup({ chrome: f.chrome });
  const port = fakePort('dtpp:7');
  c.onPort(port); port.emit({ t: 'crawl', startUrl: 'https://h.io/main' });
  c.onEvent({ tabId: 7 }, 'Fetch.requestPaused', paused('a', 'POST'));
  port.emit({ t: 'bye' });
  await port.drop();
  assert.deepEqual(f.log, []);
});

test('워커: 다른 사이트 프레임의 세션에 걸린 것은 그 세션으로 막는다. 오류는 삼킨다', async () => {
  const f = fakeChrome({ fail: { 'Fetch.failRequest': 'Invalid InterceptionId', detach: 'not attached' } });
  const c = createCleanup({ chrome: f.chrome });
  const port = fakePort('dtpp:7');
  c.onPort(port);
  c.onEvent({ tabId: 7, sessionId: 's1' }, 'Fetch.requestPaused', paused('a', 'PUT'));
  c.onEvent({ tabId: 7 }, 'Fetch.requestPaused', paused('b', 'delete'));
  await port.drop();
  assert.deepEqual(f.log, ['Fetch.failRequest a @s1', 'Fetch.failRequest b', 'detach 7']);
});

test('워커: 적어 두는 것은 탭마다 300개, 60초까지다. 이름이 다른 끈은 받지 않는다', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000000 });
  const f = fakeChrome();
  const c = createCleanup({ chrome: f.chrome });
  const port = fakePort('dtpp:7');
  c.onPort(port);
  c.onEvent({ tabId: 7 }, 'Fetch.requestPaused', paused('old', 'POST'));
  t.mock.timers.tick(61000);
  for (let i = 0; i < 305; i++) c.onEvent({ tabId: 7 }, 'Fetch.requestPaused', paused(`r${i}`, 'POST'));
  await port.drop();
  const failed = f.log.filter((line) => line.startsWith('Fetch.failRequest')).map((line) => line.split(' ')[1]);
  assert.deepEqual([failed.length, failed[0], failed.at(-1)], [300, 'r5', 'r304']);

  const other = fakePort('something-else');
  c.onPort(other);
  await other.drop();
  assert.equal(f.calls('detach'), 1);
});

test('워커: 패널이 멈춰 두었다고 알린 요청은 오래됐어도, 다른 요청 300개가 지나갔어도 막는다', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  const f = fakeChrome();
  const c = createCleanup({ chrome: f.chrome });
  const port = fakePort('dtpp:7');
  c.onPort(port);
  c.onEvent({ tabId: 7 }, 'Fetch.requestPaused', paused('old', 'POST'));
  c.onEvent({ tabId: 7, sessionId: 's1' }, 'Fetch.requestPaused', paused('frame', 'POST'));
  port.emit({ t: 'held', items: [{ requestId: 'old' }, { requestId: 'frame', sessionId: 's1' }] });
  for (let i = 0; i < 400; i++) c.onEvent({ tabId: 7 }, 'Fetch.requestPaused', paused(`n${i}`, 'GET'));
  t.mock.timers.tick(10 * 60000);
  await port.drop();
  assert.deepEqual(f.log, ['Fetch.failRequest old', 'Fetch.failRequest frame @s1', 'detach 7']);
  // 답했다고 알린 것은 더 막지 않는다
  const g = fakeChrome();
  const c2 = createCleanup({ chrome: g.chrome });
  const port2 = fakePort('dtpp:7');
  c2.onPort(port2);
  port2.emit({ t: 'held', items: [{ requestId: 'a' }] });
  port2.emit({ t: 'held', items: [] });
  await port2.drop();
  assert.deepEqual(g.log, ['detach 7']);
});

// 디버거를 붙이고 떼는 한 곳. 다른 코드는 이 모듈을 거쳐서만 chrome.debugger 를 쓴다(설계서 8.2절).
// 쓰는 쪽(crawl, intercept, replay)을 세어 첫 쓰임에 붙고 마지막 쓰임이 끝나면 뗀다.
// 붙어 있는 동안 서비스 워커와 끈을 잇고 신호를 보낸다. DevTools 가 닫혀 패널이 사라지면 워커가 뒷정리를 한다.

export function createDebugger({ chrome, tabId, beatMs = 10000 }) {
  const target = { tabId };
  const users = new Set();
  const listeners = new Set();
  const lostListeners = new Set();
  let attached = false;
  let attaching = null;       // 붙는 중이면 그 약속
  let port = null;
  let beat = null;
  let crawlTold = null;       // 워커에 알려 둔 Crawl 상태. 워커가 새로 뜨면 다시 알린다

  function connect() {
    port = chrome.runtime.connect({ name: `dtpp:${tabId}` });
    const mine = port;
    mine.onDisconnect.addListener(() => {
      if (port !== mine || !attached) return;
      connect();                                    // 워커가 꺼졌다. 바로 다시 잇는다
      if (crawlTold) tell(crawlTold);
    });
  }

  function tell(message) {
    try { port?.postMessage(message); } catch { /* 끊긴 끈이다. onDisconnect 가 다시 잇는다 */ }
  }

  // 워커와의 끈을 깔끔하게 닫는다. 워커는 bye 를 받은 끈에는 뒷정리를 하지 않는다.
  function close() {
    clearInterval(beat);
    beat = null;
    attached = false;
    crawlTold = null;
    const mine = port;
    port = null;
    if (!mine) return;
    try { mine.postMessage({ t: 'bye' }); } catch { /* 이미 끊겼다 */ }
    try { mine.disconnect(); } catch { /* 이미 끊겼다 */ }
  }

  chrome.debugger.onEvent.addListener((source, method, params) => {
    if (source.tabId !== tabId) return;
    for (const fn of [...listeners]) {
      try { fn(method, params || {}, source.sessionId); } catch (error) { console.error('[DevTools++] debugger', error); }
    }
  });

  // 스스로 떼지 않았는데 떨어졌다(경고 막대의 취소, 탭 닫힘).
  chrome.debugger.onDetach.addListener((source, reason) => {
    if (source.tabId !== tabId || !attached) return;
    users.clear();
    close();
    for (const fn of [...lostListeners]) {
      try { fn(reason); } catch (error) { console.error('[DevTools++] debugger', error); }
    }
  });

  return {
    get attached() { return attached; },

    async acquire(user) {
      users.add(user);
      if (attached) return;
      if (!attaching) {
        attaching = chrome.debugger.attach(target, '1.3').then(() => {
          attached = true;
          connect();
          beat = setInterval(() => tell({ t: 'beat' }), beatMs);
        }).finally(() => { attaching = null; });
      }
      try { await attaching; } catch (error) { users.clear(); throw error; }
    },

    async release(user) {
      if (!users.delete(user) || users.size || !attached) return;
      attached = false;                             // onDetach 가 "예기치 않게 떨어졌다"고 알리지 않게 먼저 적는다
      try { await chrome.debugger.detach(target); } catch { /* 이미 떨어졌다 */ }
      close();
    },

    send(method, params = {}, sessionId) {
      if (!attached) return Promise.reject(new Error(`debugger not attached: ${method}`));
      return chrome.debugger.sendCommand(sessionId ? { tabId, sessionId } : target, method, params);
    },

    // fn(method, params, sessionId): 이 탭의 디버거 사건
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    // fn(reason): 예기치 않게 떨어졌다
    onLost(fn) { lostListeners.add(fn); return () => lostListeners.delete(fn); },

    // 워커에 Crawl 상태를 알린다: { t: 'crawl', startUrl } 또는 { t: 'crawl-end' }
    tellWorker(message) {
      if (message.t === 'crawl') crawlTold = message;
      else if (message.t === 'crawl-end') crawlTold = null;
      tell(message);
    },
  };
}

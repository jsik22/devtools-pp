// 서비스 워커. 하는 일은 뒷정리 하나다(설계서 8.2절).
// 패널이 디버거를 붙인 채 사라지면(DevTools 닫기) 디버거는 탭에 남는다. 패널과 이은 끈이 끊길 때
// 붙잡힌 채 답을 못 받은 요청을 막고, 디버거를 떼고, Crawl 중이었으면 탭을 시작 화면으로 돌린다.
// 멈춰 둔 요청은 디버거가 떨어지면 그대로 서버에 닿으므로(설계서 6절 4번) 떼기 전에 막는다.

const KEEP = 300;          // 탭마다 적어 두는 붙잡힌 요청의 수
const FRESH = 60000;       // 이보다 오래된 것은 이미 답한 것으로 본다(ms)
const PORT = /^dtpp:(\d+)$/;

export function createCleanup({ chrome }) {
  const paused = new Map();     // tabId → Map<requestId, { sessionId, at }>: 요청 단계에서 붙잡힌 요청(읽는 메서드도 든다. 주소에 위험한 낱말이 든 GET 이 있다)
  const quiet = (promise) => Promise.resolve(promise).catch(() => {});      // 이미 답한 요청, 이미 떨어진 디버거

  // held: 패널이 지금 멈춰 두었다고 알린 요청(인터셉트). 사람이 들여다보는 동안 몇 분씩 멈춰 있으므로 나이를 따지지 않고 막는다.
  async function cleanup(tabId, startUrl, held = []) {
    const now = Date.now();
    const done = new Set();
    for (const { requestId, sessionId } of held) {
      done.add(requestId);
      await quiet(chrome.debugger.sendCommand(sessionId ? { tabId, sessionId } : { tabId }, 'Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }));
    }
    for (const [requestId, { sessionId, at }] of paused.get(tabId) || []) {
      if (now - at > FRESH || done.has(requestId)) continue;
      await quiet(chrome.debugger.sendCommand(sessionId ? { tabId, sessionId } : { tabId }, 'Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }));
    }
    paused.delete(tabId);
    await quiet(chrome.debugger.detach({ tabId }));
    if (startUrl) await quiet(chrome.tabs.update(tabId, { url: startUrl }));
  }

  return {
    // chrome.debugger.onEvent: 패널이 붙인 디버거의 사건이 워커에도 온다(설계서 6절 13번).
    onEvent(source, method, params) {
      if (method !== 'Fetch.requestPaused' || !params?.requestId) return;
      if (params.responseStatusCode !== undefined || params.responseErrorReason !== undefined) return;    // 응답 단계
      let list = paused.get(source.tabId);
      if (!list) { list = new Map(); paused.set(source.tabId, list); }
      list.set(params.requestId, { sessionId: source.sessionId, at: Date.now() });
      if (list.size > KEEP) list.delete(list.keys().next().value);
    },

    // chrome.runtime.onConnect: 패널이 디버거를 붙이며 잇는 끈. 이름은 dtpp:<tabId> 다.
    onPort(port) {
      const m = PORT.exec(port.name || '');
      if (!m) return;
      const tabId = Number(m[1]);
      let startUrl = null;      // Crawl 중이면 시작 화면의 주소
      let clean = false;        // 패널이 스스로 떼고 끊는다고 알렸다
      let held = [];            // 패널이 멈춰 두었다고 알린 요청: [{ requestId, sessionId? }]
      port.onMessage.addListener((message) => {
        if (message?.t === 'crawl') startUrl = typeof message.startUrl === 'string' ? message.startUrl : null;
        else if (message?.t === 'crawl-end') startUrl = null;
        else if (message?.t === 'bye') clean = true;
        else if (message?.t === 'held') held = Array.isArray(message.items) ? message.items.filter((item) => item && typeof item.requestId === 'string').slice(0, 500) : [];
      });
      port.onDisconnect.addListener(() => {
        if (clean) { paused.delete(tabId); return undefined; }
        return cleanup(tabId, startUrl, held);
      });
    },
  };
}

// 워커로 떴을 때만 잇는다(시험은 createCleanup 만 쓴다).
if (globalThis.chrome?.runtime?.onConnect && globalThis.chrome?.debugger) {
  const cleanup = createCleanup({ chrome: globalThis.chrome });
  globalThis.chrome.runtime.onConnect.addListener(cleanup.onPort);
  globalThis.chrome.debugger.onEvent.addListener(cleanup.onEvent);
}

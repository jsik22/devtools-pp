// 탭 다루기. 디버거로 탭을 옮기고, 화면을 읽고, 누르고, 요청이 잦아들기와 답이 오기를 기다린다.
// 네트워크 사건을 따라 적어, 어느 때(mark) 뒤로 무슨 요청이 나가 어떻게 됐는지를 답한다.
import { READ_SCRIPT, locateScript, clickScript, GUARD_SCRIPT, UNGUARD_SCRIPT } from './page-script.js';

const STALE = 5000;                 // 이보다 오래 끝나지 않는 요청은 오래 열어 두는 연결로 보고 기다리지 않는다(ms)
const SCRIPT_PATIENCE = 10000;      // 스크립트 하나의 답을 기다리는 한도(ms)
const KEEP = 3000;                  // 적어 두는 요청의 수
const ANSWER_TYPES = new Set(['Document', 'XHR', 'Fetch']);     // 답이 오기를 기다려 줄 요청
const REFUSALS = new Set([429, 502, 503, 504]);                 // 그만 보내라는 답, 뒤의 서버가 답하지 못한다는 답
const WEB = /^https?:/i;
const BINDING = '__dtppOpen';
const realClock = { now: () => performance.now(), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (id) => clearTimeout(id) };

// dbg: createDebugger 가 준 것. clock: { now, setTimeout, clearTimeout }. tabs: chrome.tabs(그래도 뜬 새 탭을 닫는다), tabId: 이 탭.
// onDialog(type, message): 닫은 대화상자. onOpen(url): 열려던 새 창의 주소.
export function createTab({ dbg, clock = realClock, tabs = null, tabId = null, onDialog, onOpen }) {
  let off = null;
  let guardId = null;
  let order = 0;                    // 요청에 매기는 차례. mark() 가 돌려주는 것이 이 값이다
  let entries = [];                 // 적어 둔 요청(차례대로)
  const byId = new Map();           // 세션|requestId → 요청
  let lastActivity = -Infinity;
  let loads = 0;                    // 주 문서의 load 횟수
  let rested = 0;                   // 쉴지를 마지막으로 정한 때의 차례
  const waiters = new Set();        // 기다리는 것들: { step, release }

  const quiet = (promise) => Promise.resolve(promise).catch(() => {});
  const tell = (fn, ...args) => { try { fn?.(...args); } catch (error) { console.error('[DevTools++] tab', error); } };
  const idOf = (params, sessionId) => `${sessionId || ''}|${params.requestId}`;

  // check() 가 참을 줄 때까지 기다린다. 사건이 올 때마다 다시 본다. check 가 수를 주면 그만큼 뒤에 다시 본다.
  // 참이 되면 true, maxMs 가 지나거나 탭 다루기가 꺼지면 false.
  function until(check, maxMs) {
    return new Promise((resolve) => {
      const began = clock.now();
      let timer = null;
      const waiter = {};
      const done = (value) => { waiters.delete(waiter); clock.clearTimeout(timer); resolve(value); };
      waiter.release = () => done(false);
      waiter.step = () => {
        clock.clearTimeout(timer);
        const need = check();
        if (need === true) return done(true);
        const left = maxMs - (clock.now() - began);
        if (left <= 0) return done(false);
        timer = clock.setTimeout(waiter.step, typeof need === 'number' ? Math.min(Math.max(need, 0), left) : left);
        return undefined;
      };
      waiters.add(waiter);
      waiter.step();
    });
  }

  // promise 를 ms 까지만 기다린다. 넘으면 'timed out' 으로 던진다.
  function within(promise, ms) {
    let timer = null;
    const late = new Promise((_, reject) => { timer = clock.setTimeout(() => reject(new Error('timed out')), ms); });
    return Promise.race([promise, late]).finally(() => clock.clearTimeout(timer));
  }

  async function evaluate(expression) {
    const got = await within(dbg.send('Runtime.evaluate', { expression, returnByValue: true }), SCRIPT_PATIENCE);
    if (got?.exceptionDetails) {
      const detail = got.exceptionDetails;
      throw new Error(String(detail.exception?.description || detail.text || 'script error').split('\n')[0]);
    }
    return got?.result?.value;
  }

  const since = (token) => entries.filter((e) => e.order > token);
  const inflight = () => { const now = clock.now(); return entries.some((e) => !e.done && now - e.started <= STALE); };

  function onRequest(params, sessionId) {
    const url = String(params.request?.url || '');
    if (!WEB.test(url)) return;                     // data:, blob: 은 서버로 가지 않는다
    const id = idOf(params, sessionId);
    const method = String(params.request?.method || 'GET').toUpperCase();
    const old = byId.get(id);
    lastActivity = clock.now();
    if (old) {                                      // 옮김 응답을 따라간 다음 걸음이다
      Object.assign(old, { method, url, answered: false, status: 0, started: clock.now() });
      return;
    }
    const entry = { order: ++order, method, url, type: String(params.type || 'Other'), started: clock.now(), answered: false, done: false, blocked: false, cached: false, status: 0 };
    byId.set(id, entry);
    entries.push(entry);
    if (entries.length > KEEP) {
      const gone = entries.splice(0, entries.length - KEEP);
      for (const [key, value] of byId) if (gone.includes(value)) byId.delete(key);
    }
  }

  function onEvent(method, params, sessionId) {
    if (method === 'Network.requestWillBeSent') {
      onRequest(params, sessionId);
    } else if (method === 'Network.requestServedFromCache') {
      const e = byId.get(idOf(params, sessionId));
      if (e) e.cached = true;
    } else if (method === 'Network.responseReceived') {
      const e = byId.get(idOf(params, sessionId));
      if (e) {
        e.answered = true;
        e.status = Number(params.response?.status) || 0;
        if (params.response?.fromDiskCache || params.response?.fromPrefetchCache) e.cached = true;
        lastActivity = clock.now();
      }
    } else if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed') {
      const e = byId.get(idOf(params, sessionId));
      if (e) {
        e.done = true;
        if (params.errorText === 'net::ERR_BLOCKED_BY_CLIENT' || params.blockedReason) e.blocked = true;
        byId.delete(idOf(params, sessionId));
        lastActivity = clock.now();
      }
    } else if (method === 'Page.loadEventFired') {
      if (!sessionId) loads++;
    } else if (method === 'Page.javascriptDialogOpening') {
      // 확인 창과 입력 창은 취소한다. 받아들이면 사람이 고르지 않은 동작이 나간다
      const accept = params.type === 'alert' || params.type === 'beforeunload';
      quiet(dbg.send('Page.handleJavaScriptDialog', { accept }, sessionId));
      if (params.type !== 'beforeunload') tell(onDialog, String(params.type), String(params.message || ''));
    } else if (method === 'Runtime.bindingCalled') {
      if (params.name === BINDING) tell(onOpen, String(params.payload || ''));
    } else if (method === 'Page.windowOpen') {
      tell(onOpen, String(params.url || ''));       // 지킴 스크립트를 지나 진짜로 열린 창
    } else if (method === 'Target.attachedToTarget') {
      // 다른 사이트 프레임에도 지킴 스크립트를 넣는다. 붙잡기(interceptor)가 프레임을 풀어 주기 전에 닿도록 기다리지 않고 보낸다
      if (params.targetInfo?.type === 'iframe') {
        const s = params.sessionId;
        quiet(dbg.send('Page.enable', {}, s));
        quiet(dbg.send('Runtime.addBinding', { name: BINDING }, s));
        quiet(dbg.send('Page.addScriptToEvaluateOnNewDocument', { source: GUARD_SCRIPT }, s));
      }
    } else {
      return;
    }
    for (const waiter of [...waiters]) waiter.step();
  }

  // 이 탭이 연 새 탭은 닫는다. 주소는 Page.windowOpen 이 알린다.
  function onCreated(created) {
    if (created?.openerTabId === tabId && created.id != null) quiet(tabs.remove(created.id));
  }

  return {
    async start() {
      off = dbg.on(onEvent);
      await dbg.send('Page.enable', {});
      await dbg.send('Network.enable', {});
      await dbg.send('Runtime.enable', {});
      await dbg.send('Runtime.addBinding', { name: BINDING });
      guardId = (await dbg.send('Page.addScriptToEvaluateOnNewDocument', { source: GUARD_SCRIPT }))?.identifier ?? null;
      await quiet(dbg.send('Emulation.setFocusEmulationEnabled', { enabled: true }));       // 창이 뒤에 있어도 화면이 돌게
      await quiet(dbg.send('Page.setInterceptFileChooserDialog', { enabled: true }));       // 파일 고르는 창이 뜨지 않게
      tabs?.onCreated.addListener(onCreated);
    },

    async stop() {
      tabs?.onCreated.removeListener(onCreated);
      off?.();
      off = null;
      for (const waiter of [...waiters]) waiter.release();
      if (guardId !== null) await quiet(dbg.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: guardId }));
      guardId = null;
      await quiet(dbg.send('Emulation.setFocusEmulationEnabled', { enabled: false }));
      await quiet(dbg.send('Page.setInterceptFileChooserDialog', { enabled: false }));
      await quiet(dbg.send('Runtime.removeBinding', { name: BINDING }));
      await quiet(evaluate(UNGUARD_SCRIPT));          // 지금 떠 있는 문서에 넣은 것도 거둔다
    },

    // 탭을 옮긴다. 다 열렸거나 참는 한도까지 기다렸으면 '', 못 갔으면 오류 글.
    async navigate(url, patienceMs) {
      const began = clock.now();
      const before = loads;
      let got;
      try {
        got = await within(dbg.send('Page.navigate', { url }), patienceMs);
      } catch (error) {
        if (error.message === 'timed out') quiet(dbg.send('Page.stopLoading', {}));
        return String(error?.message || error);
      }
      if (got?.errorText) return String(got.errorText);
      // 다른 문서로 갔다. 같은 문서 안의 이동(#)에는 loaderId 가 없다
      if (got?.loaderId) await until(() => loads > before, patienceMs - (clock.now() - began));
      return '';
    },

    url: () => evaluate('location.href').then(String),

    // 화면을 읽는다: { items, password }. 읽지 못하면 던진다(화면이 넘어가는 중이다).
    async read() {
      const got = await evaluate(READ_SCRIPT);
      if (!got || typeof got !== 'object') throw new Error('could not read the page');
      return { items: Array.isArray(got.items) ? got.items : [], password: Boolean(got.password) };
    },

    // 요소를 누른다. 화면에서 사라졌으면 'gone'. 가운데에 진짜 마우스 사건을 보내고, 덮여 있으면 요소에 직접 보낸다.
    async press(item) {
      const at = await evaluate(locateScript(item.key));
      if (!at || at === 'gone') return 'gone';
      if (at.covered) return (await evaluate(clickScript(item.key))) === 'gone' ? 'gone' : 'ok';
      const point = { x: at.x, y: at.y };
      try {
        await within(dbg.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point }), SCRIPT_PATIENCE);
        await within(dbg.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 }), SCRIPT_PATIENCE);
        await within(dbg.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 }), SCRIPT_PATIENCE);
      } catch { /* 누르자마자 화면이 넘어가면 답이 오류로 온다. 누른 것으로 친다 */ }
      return 'ok';
    },

    // 지금. 이 뒤로 나가는 요청을 가리키는 표다.
    mark: () => order,

    // 요청이 잦아들면 true, 한도가 지나면 false. 불린 때부터 적어도 quietMs 는 기다린다.
    waitQuiet(quietMs, maxMs) {
      const called = clock.now();
      return until(() => {
        if (inflight()) return false;
        const left = quietMs - (clock.now() - Math.max(lastActivity, called));
        return left <= 0 ? true : left;
      }, maxMs);
    },

    // token 부터 지금까지 나간 요청(문서, XHR, Fetch)에 답(응답 헤더)이 오기를 기다린다. 끝내 답이 없는 것들을 준다.
    // 이 뒤에 새로 나가는 요청은 보지 않는다. isHeld(method, url) 가 참인 요청(긴 연결)은 기다리지 않는다.
    async waitAnswers(token, patienceMs, isHeld) {
      const upTo = order;
      const late = () => entries.filter((e) => e.order > token && e.order <= upTo && !e.answered && !e.done && ANSWER_TYPES.has(e.type) && !isHeld?.(e.method, e.url));
      await until(() => late().length === 0, patienceMs);
      return late().map((e) => ({ method: e.method, url: e.url }));
    },

    // token 뒤로 서버에 나간 요청이 있는가. 붙잡기가 막은 요청과 캐시에서 나온 응답은 나간 것이 아니다.
    sent: (token) => since(token).some((e) => !e.blocked && !e.cached),

    // token 뒤로 시작된 요청들: [{ method, url, type, blocked }]
    requests: (token) => since(token).map((e) => ({ method: e.method, url: e.url, type: e.type, blocked: e.blocked })),

    // token 뒤로 온 "그만 보내라"는 답(429, 502, 503, 504) 가운데 첫 번째. inside(url) 로 범위를 거른다.
    refused(token, inside) {
      const e = since(token).find((x) => REFUSALS.has(x.status) && ANSWER_TYPES.has(x.type) && (!inside || inside(x.url)));
      return e ? { status: e.status, method: e.method, url: e.url } : null;
    },

    // 동작 사이에 쉰다. 지난번에 쉴지를 정한 뒤로 서버에 나간 요청이 없으면 쉬지 않는다(대상이 한 일이 없으면 쉬어 줄 까닭도 없다).
    async rest(ms) {
      const from = rested;
      rested = order;
      if (since(from).some((e) => !e.blocked && !e.cached)) await until(() => false, ms);
    },
  };
}

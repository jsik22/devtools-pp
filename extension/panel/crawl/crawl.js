// Crawl 조립. 디버거, 붙잡기, 탭 다루기, 탐색 흐름을 이어 한 번의 Crawl 을 돌리고, 화면이 볼 상태를 쥔다(설계서 8.3절).
import { splitUrl } from '../lib/url.js';
import { hostScope } from '../lib/scope.js';
import { t } from '../lib/lang.js';
import { judge, guess } from './gate.js';
import { createFrontier } from './frontier.js';
import { createTab } from './tab.js';
import { createInterceptor } from './interceptor.js';
import { createExplorer, LIMITS } from './explorer.js';

const MAX_LINES = 3000;
// 열지 않은 주소의 까닭(frontier 의 값)을 기록에 적는 글로
const whyNot = (why) => ({
  'not a web address': t('not a web address', '웹 주소가 아님'),
  'out of scope': t('out of scope', '범위 밖'),
  'looks like logout or delete': t('looks like logout or delete', '로그아웃이나 삭제로 보임'),
  file: t('file', '파일'),
  'endless path': t('endless path', '끝없이 이어지는 경로'),
  'same shape': t('same shape', '같은 모양'),
}[why] || why);
// 시작 창이 묻는 것: 지금 주소와, 보이는 비밀번호 칸이 있는지
const PROBE = '({ url: location.href, password: Array.prototype.some.call(document.querySelectorAll("input[type=password]"), function (e) { return e.getClientRects().length > 0; }) })';

const requestOf = (record) => ({ method: record.method, url: record.url, body: record.reqBody || '', mime: record.reqMime || '', type: record.type });

// 캡처에 이미 있고 서버에 닿았으며 정하지 않은 쓰기를 열쇠별로 하나씩 모은다(Crawl 을 돌기 전에 먼저 묻는 것).
// 토큰 갱신처럼 세션을 이어 주는 요청이 첫 바퀴에서 막혀 로그인이 풀리는 일을 줄인다.
export function seenWrites(records, { inScope, decision, writes }) {
  const items = new Map();
  for (const record of records) {
    if (record.notSent || !record.status) continue;
    const request = requestOf(record);
    const verdict = judge(request, { inScope, decision, writes });
    if (verdict.action !== 'ask' || items.has(verdict.key)) continue;
    items.set(verdict.key, { key: verdict.key, ...request, guess: guess(request), at: 0 });
  }
  return [...items.values()];
}

// 끝 요약. run: { pages, clicks, requests, notSent(Set), skipped, newFindings, reason }
export function summarize(run) {
  return {
    pages: run.pages, clicks: run.clicks, requests: run.requests,
    heldEndpoints: run.notSent.size, skippedHosts: { ...run.skipped }, newFindings: run.newFindings, reason: run.reason,
  };
}

// dbg: createDebugger 가 준 것. store: 기록 저장소. findings: 발견 저장소. makeDecisions(origin) → 그 사이트의 결정.
// scope: { get() → parseScope 가 준 것, set(text) }. devtools: chrome.devtools. tabs: chrome.tabs, tabId: 검사 중인 탭.
// capture: { resume() }. bodies: 본문 창고. parts: 시험이 부품을 바꿔 끼우는 자리. blocked() → 시작할 수 없는 까닭(없으면 '').
export function createCrawl({ dbg, store, findings, makeDecisions, scope, devtools, tabs, tabId, capture, bodies, limits = LIMITS, parts = {}, blocked = () => '' }) {
  const makeTab = parts.makeTab || ((opts) => createTab({ tabs, tabId, ...opts }));
  const makeInterceptor = parts.makeInterceptor || ((opts) => createInterceptor({ bodies, ...opts }));
  const makeExplorer = parts.makeExplorer || createExplorer;

  // phase: idle, asking-before, running, waiting, paused, done
  const state = { phase: 'idle', reason: '', note: '', startUrl: '', held: [], doing: '', lines: [], summary: null };
  const listeners = new Set();
  let decisions = null;
  let tab = null;
  let interceptor = null;
  let explorer = null;
  let frontier = null;
  let busy = false;                 // start() 가 도는 중이다
  let queue = [];                   // 붙잡기가 물어야 해서 막은 쓰기. 탐색이 걸음마다 가져간다
  let waiting = null;               // 사람의 결정을 기다리는 것: { resolve, send }
  let userStop = false;
  let pendingPause = '';            // 탐색을 멈추게 한 까닭(websocket)
  let socketAsked = false;
  let fence = null;                 // 이번 Crawl 의 울타리: { live }. 디버거가 떨어지면 live 가 꺼지고, 그 Crawl 의 부품은 더는 명령을 보내지 못한다
  let attached = false;             // 디버거를 붙여 두었다
  let notSent = new Set();          // 막고 보내지 않은 쓰기의 열쇠
  let writes = 'ask';               // 이번 Crawl 이 정하지 않은 쓰기를 다루는 법: ask, block, send
  let autoSent = new Set();         // 묻지 않고 보낸 쓰기의 열쇠(기록에 한 번씩 적는다)
  let skipped = {};                 // 범위 밖이라 묻지 않고 막은 호스트 → 건수
  let baseId = -Infinity;           // 시작할 때의 마지막 기록 번호
  let activeMs = 0;
  let activeFrom = null;

  // 빈 Scope 는 '전부'라는 뜻이지만 Crawl 은 그렇게 돌지 않는다(시작할 때 채운다. 도는 중에 칸이 비워져도 바깥으로 나가지 않는다)
  const inScope = (url) => { const now = scope.get(); return !now.empty && now.test(url); };
  const emit = () => { for (const fn of [...listeners]) { try { fn(); } catch (error) { console.error('[DevTools++] crawl', error); } } };
  const line = (text) => { state.lines.push(String(text)); if (state.lines.length > MAX_LINES) state.lines.splice(0, state.lines.length - MAX_LINES); };
  const evalInTab = (expression) => new Promise((resolve) => {
    try { devtools.inspectedWindow.eval(expression, (value, exception) => resolve(exception ? null : value)); } catch { resolve(null); }
  });

  function setPhase(phase, reason = '') {
    const active = phase === 'running' || phase === 'waiting';
    if (active && activeFrom === null) activeFrom = Date.now();
    if (!active && activeFrom !== null) { activeMs += Date.now() - activeFrom; activeFrom = null; }
    state.phase = phase;
    state.reason = reason;
    emit();
  }

  const requestCount = () => store.records.reduce((n, r) => n + (r.by === 'crawl' && r.id > baseId ? 1 : 0), 0);
  const newFindings = () => findings.list().groups.reduce((n, g) => n + g.findings.filter((f) => f.isNew).length, 0);
  const stats = () => ({
    pages: explorer?.pages ?? 0, clicks: explorer?.clicks ?? 0, requests: requestCount(),
    elapsedMs: activeMs + (activeFrom !== null ? Date.now() - activeFrom : 0),
  });

  function build() {
    const f = { live: true };
    fence = f;
    // 떨어진 뒤에 뒤늦게 돌아온 앞의 탐색이, 그 사이 새로 붙인 디버거에 명령을 보내지 못하게 한다
    const fenced = {
      send: (method, params, sessionId) => (f.live ? dbg.send(method, params, sessionId) : Promise.reject(new Error(`crawl ended: ${method}`))),
      on: (fn) => dbg.on(fn),
    };
    frontier = createFrontier({ inScope, perShape: limits.perShape });
    interceptor = makeInterceptor({
      dbg: fenced,
      judge(request) {
        const verdict = judge(request, { inScope, decision: (key) => decisions.get(key), writes });
        // 묻지 않고 정한 것은 무엇을 했는지 주소마다 한 번씩 적어 둔다
        if (verdict.auto && verdict.action === 'pass' && !autoSent.has(verdict.key)) {
          autoSent.add(verdict.key);
          line(t(`  sent without asking: ${request.method} ${request.url}`, `  묻지 않고 보냄: ${request.method} ${request.url}`));
        } else if (verdict.auto && verdict.action === 'block' && !notSent.has(verdict.key)) {
          notSent.add(verdict.key);
          line(verdict.danger
            ? t(`  not sent (looks like logout or delete): ${request.method} ${request.url}`, `  보내지 않음(로그아웃이나 삭제로 보임): ${request.method} ${request.url}`)
            : t(`  not sent (writes are blocked): ${request.method} ${request.url}`, `  보내지 않음(쓰기를 막는 중): ${request.method} ${request.url}`));
        }
        return verdict;
      },
      onBlocked(item) {
        if (state.phase !== 'running' && state.phase !== 'waiting') return;      // 끝내는 중에 막힌 것은 묻지 않는다
        if (!notSent.has(item.key)) line(t(`  blocked, asking: ${item.method} ${item.url}`, `  막고 묻는 중: ${item.method} ${item.url}`));
        notSent.add(item.key);
        if (!queue.some((q) => q.key === item.key)) queue.push(item);
      },
      onSkipped(host) { if (!skipped[host]) line(t(`  write to a host outside the scope blocked: ${host}`, `  범위 밖 호스트로 가는 쓰기를 막음: ${host}`)); skipped[host] = (skipped[host] || 0) + 1; },
      onDownload(url) { line(t(`  download not taken: ${url}`, `  내려받기를 받지 않음: ${url}`)); },
      onSocket(url) {
        if (!inScope(String(url).replace(/^ws/i, 'http'))) { line(t(`  WebSocket outside the scope, left alone: ${url}`, `  범위 밖의 WebSocket, 그대로 둠: ${url}`)); return; }
        line(t(`  WebSocket opened: ${url}`, `  WebSocket 이 열림: ${url}`));
        if (socketAsked) return;
        // WebSocket 으로 나가는 것은 붙잡지 못한다. 한 번 멈추고 알린다
        socketAsked = true;
        pendingPause = 'websocket';
        explorer?.stop();
      },
    });
    const real = makeTab({
      dbg: fenced,
      onDialog(type, message) { line(t(`  dialog closed (${type}): ${message}`, `  대화상자를 닫음 (${type}): ${message}`)); },
      onOpen(url) { if (frontier.add(url)) line(t(`  new window not opened, queued instead: ${url}`, `  새 창은 열지 않고 갈 곳에 넣음: ${url}`)); },
    });
    // 무엇을 하는 중인지 상태 막대에 보인다
    tab = Object.assign(Object.create(real), {
      navigate(url, patienceMs) { state.doing = `opening ${splitUrl(url)?.pathname || url}`; emit(); return real.navigate(url, patienceMs); },
      press(item) { state.doing = t(`pressing “${item.label || item.key}”`, `“${item.label || item.key}” 누르는 중`); line(t(`  press: ${item.label || item.key}`, `  누름: ${item.label || item.key}`)); emit(); return real.press(item); },
    });
    explorer = makeExplorer({
      tab, frontier, limits, inScope,
      takeBlocked: () => queue.splice(0),
      decide,
      log: (text) => { line(text); emit(); },
    });
  }

  // 탐색이 막힌 쓰기를 들고 와 사람의 결정을 기다린다. 다 정하면 { redo } 를 준다(보내라고 한 것이 있으면 그 걸음을 다시 한다).
  function decide(items) {
    for (const item of items) if (!state.held.some((h) => h.key === item.key)) state.held.push(item);
    if (!state.held.length) return Promise.resolve({ redo: false });
    return new Promise((resolve) => {
      waiting = { resolve, send: false };
      setPhase('waiting');
    });
  }

  function settle(redo) {
    const w = waiting;
    waiting = null;
    state.held = [];
    w?.resolve({ redo });
  }

  async function attach() {
    await dbg.acquire('crawl');
    attached = true;
    dbg.tellWorker({ t: 'crawl', startUrl: state.startUrl });
    await interceptor.start();
    await tab.start();
  }

  // 붙잡기와 탭 다루기를 끄고 디버거를 뗀다.
  async function detach(ended) {
    try {
      await interceptor.stop();
      await tab.stop();
    } finally {
      if (ended) dbg.tellWorker({ t: 'crawl-end' });
      attached = false;
      await dbg.release('crawl');
    }
  }

  function close(reason) {
    decisions?.endRun();
    state.doing = '';
    state.held = [];
    line(t(`Ended (${reason}): ${explorer?.pages ?? 0} screens, ${explorer?.clicks ?? 0} clicks`, `끝 (${reason}): 화면 ${explorer?.pages ?? 0}, 클릭 ${explorer?.clicks ?? 0}`));
    for (const [why, n] of Object.entries(frontier?.skipped || {})) line(t(`  addresses not opened (${whyNot(why)}): ${n}`, `  열지 않은 주소 (${whyNot(why)}): ${n}`));
    if (notSent.size) line(t(`  write endpoints not sent: ${notSent.size}`, `  보내지 않은 쓰기 주소: ${notSent.size}`));
    state.summary = summarize({ ...stats(), notSent, skipped, newFindings: newFindings(), reason });
    setPhase('done', reason);
  }

  // 끝낸다: 요청이 잦아들기를 기다리고, 탭을 시작 화면으로 되돌리고(막힌 요청을 다시 보내려던 화면의 타이머를 함께 없앤다),
  // Fetch 를 끄고, 디버거를 뗀다.
  async function finish(f, reason) {
    state.doing = 'finishing';
    emit();
    try {
      await tab.waitQuiet(limits.quietMs, limits.settleMs);
      await tab.navigate(state.startUrl, limits.patienceMs);
      await detach(true);
    } catch (error) {
      console.error('[DevTools++] crawl', error);
    }
    if (f.live) close(reason);
  }

  // 멈춘다. 세션이 끊겼을 때만 디버거를 뗀다(사람이 탭에서 로그인해야 한다). 상한과 WebSocket 으로 멈출 때는 붙여 둔다:
  // 방금 막힌 요청을 화면이 다시 보내려 할 수 있고, 떼면 그것이 나간다.
  async function pause(f, reason) {
    state.doing = '';
    if (reason === 'session-lost') {
      try { await detach(false); } catch (error) { console.error('[DevTools++] crawl', error); }
    }
    if (f.live) setPhase('paused', reason);
  }

  async function drive(startUrl) {
    const f = fence;
    let reason;
    try {
      reason = await explorer.run(startUrl);
    } catch (error) {
      console.error('[DevTools++] crawl', error);
      line(t(`stopped by an error: ${String(error?.message || error)}`, `오류로 멈춤: ${String(error?.message || error)}`));
      reason = 'stopped';
    }
    if (!f.live) return undefined;        // 도는 사이 디버거가 떨어졌다. 뒷정리는 그때 했다
    const why = userStop ? '' : pendingPause;
    pendingPause = '';
    if (why) return pause(f, why);
    if (!userStop && (reason === 'session-lost' || reason.startsWith('limit:'))) return pause(f, reason);
    return finish(f, userStop ? 'stopped' : reason);
  }

  // 막대의 취소나 탭이 닫혀 디버거가 떨어졌다. 더는 막을 수 없다. 바로 멈추고, 탭이 하던 일을 끊고, 시작 화면으로 돌린다.
  dbg.onLost((why) => {
    const active = state.phase === 'running' || state.phase === 'waiting';
    if (!fence?.live || !(active || (state.phase === 'paused' && attached))) return;
    fence.live = false;
    attached = false;
    explorer?.stop();
    // 듣던 것을 거두고 기다림을 푼다(탐색이 바로 돌아오게). 떨어진 디버거에는 명령이 닿지 않는다
    Promise.allSettled([Promise.resolve().then(() => interceptor.stop()), Promise.resolve().then(() => tab.stop())]);
    if (why !== 'target_closed') evalInTab(`window.stop(); location.replace(${JSON.stringify(state.startUrl)})`);
    line(t(`debugger detached (${why})`, `디버거가 떨어짐 (${why})`));
    state.note = t('The debugger was detached. A request from the last press may have been sent.', '디버거가 떨어졌습니다. 마지막으로 누른 것의 요청은 나갔을 수 있습니다.');
    const w = waiting;
    close('detached');
    w?.resolve({ redo: false });
    waiting = null;
  });

  return {
    state,
    stats,
    get decisions() { return decisions; },
    // 캡처가 새 기록에 적을 것: Crawl 이 도는 동안 나간 요청은 crawl 이다.
    by: () => (state.phase === 'running' || state.phase === 'waiting' ? 'crawl' : 'you'),
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    // 시작 창이 보일 것: { url, password }
    async probe() {
      const got = await evalInTab(PROBE);
      return { url: String(got?.url || ''), password: Boolean(got?.password) };
    },

    // opts.writes: 정하지 않은 쓰기를 어떻게 할지. 'ask'(기본), 'block'(묻지 않고 막기), 'send'(묻지 않고 보내기). 이번 한 번에만 쓴다.
    async start(opts = {}) {
      if (busy || !(state.phase === 'idle' || state.phase === 'done')) return;
      // 인터셉트가 켜져 있거나 Replay 가 가는 중이면 시작하지 않는다(같은 디버거의 Fetch 를 함께 쓰면 막아야 할 쓰기가 나간다)
      const why = blocked();
      if (why) { state.note = why; emit(); return; }
      busy = true;
      let setup = true;               // 돌기 전의 준비 중이다
      try {
        const { url } = await this.probe();
        if (!/^https?:/i.test(url) || !splitUrl(url)) {
          state.note = t('Open a web page in this tab first.', '먼저 이 탭에서 웹 페이지를 여세요.');
          emit();
          return;
        }
        Object.assign(state, { startUrl: url, note: '', held: [], doing: '', lines: [], summary: null });
        writes = opts.writes === 'block' || opts.writes === 'send' ? opts.writes : 'ask';
        queue = []; notSent = new Set(); autoSent = new Set(); skipped = {}; userStop = false; pendingPause = ''; socketAsked = false;
        activeMs = 0; activeFrom = null;
        if (scope.get().empty) scope.set(hostScope(url));
        capture?.resume();
        decisions = makeDecisions(new URL(url).origin);
        await decisions.load();

        // 돌기 전에: 사람이 돌아다니는 동안 화면이 이미 보낸 쓰기 가운데 정하지 않은 것을 먼저 묻는다
        if (writes === 'send') line(t('Writes: sent without asking (except what looks like logout or delete)', '쓰기 요청: 묻지 않고 보냄(로그아웃이나 삭제로 보이는 것은 빼고)'));
        if (writes === 'block') line(t('Writes: blocked without asking', '쓰기 요청: 묻지 않고 막음'));
        const before = seenWrites(store.records, { inScope, decision: (key) => decisions.get(key), writes });
        if (before.length) {
          state.held = before;
          const go = await new Promise((resolve) => { waiting = { resolve, send: false }; setPhase('asking-before'); });
          if (!go) { setPhase('idle'); return; }
        }

        baseId = store.records.reduce((max, r) => (r.id > max ? r.id : max), -Infinity);
        build();
        setPhase('running');
        await attach();
        findings.markSeen();
        setup = false;
        busy = false;
        await drive(url);
      } catch (error) {
        console.error('[DevTools++] crawl', error);
        // 붙인 뒤에 실패했으면 붙잡기를 끄고 뗀다. 그대로 두면 탭의 쓰기가 소리 없이 막힌 채 남는다
        if (attached) await detach(true).catch(() => {});
        if (fence) fence.live = false;
        state.note = t(`Crawl could not start: ${String(error?.message || error)}`, `크롤을 시작하지 못했습니다: ${String(error?.message || error)}`);
        setPhase('idle');
      } finally {
        if (setup) busy = false;
      }
    },

    // 결정 하나. remember 가 꺼져 있으면 Send 는 한 번만, Drop 은 이번 Crawl 동안만이다.
    async answer(key, decision, remember) {
      const index = state.held.findIndex((h) => h.key === key);
      if (index < 0 || !waiting) return;
      state.held.splice(index, 1);
      // 저장을 기다리는 사이에 다음 줄을 정할 수 있다. 먼저 적어 둔다
      if (decision === 'send') { notSent.delete(key); waiting.send = true; } else { notSent.add(key); }
      if (remember) await decisions.set(key, decision, true);
      else if (decision === 'send') decisions.allowOnce(key);
      else await decisions.set(key, 'drop', false);
      if (!waiting) return;
      if (state.held.length) { emit(); return; }
      if (state.phase === 'asking-before') {
        const w = waiting;
        waiting = null;
        w.resolve(true);
        return;
      }
      const redo = waiting.send;
      setPhase('running');
      settle(redo);
    },

    async stop() {
      if (state.phase === 'asking-before') {
        const w = waiting;
        waiting = null;
        state.held = [];
        w?.resolve(false);
      } else if (state.phase === 'running' || state.phase === 'waiting') {
        userStop = true;
        explorer.stop();
        if (waiting) settle(false);
      } else if (state.phase === 'paused' && attached) {
        await finish(fence, 'stopped');
      } else if (state.phase === 'paused') {
        // 디버거는 이미 떼었다. 탭만 시작 화면으로 돌린다
        await evalInTab(`location.replace(${JSON.stringify(state.startUrl)})`);
        close('stopped');
      }
    },

    // 멈춘 자리에서 이어 간다. 디버거를 다시 붙인다.
    async resume() {
      if (state.phase !== 'paused') return;
      const why = state.reason;
      setPhase('running');
      if (!attached) {
        try {
          await attach();
        } catch (error) {
          if (attached) await detach(false).catch(() => {});
          state.note = t(`Could not attach the debugger: ${String(error?.message || error)}`, `디버거를 붙이지 못했습니다: ${String(error?.message || error)}`);
          setPhase('paused', why);
          return;
        }
      }
      await drive();
    },

    // 상한을 늘리고 이어 간다.
    async extend() {
      if (state.phase !== 'paused') return;
      explorer.extend();
      await this.resume();
    },
  };
}

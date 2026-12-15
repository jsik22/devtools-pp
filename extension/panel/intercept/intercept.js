// Intercept: 켜 둔 동안 범위 안의 요청(과 응답)을 멈춰 Held 에 올리고, 사람이 그대로 보내거나 고쳐 보내거나
// 버리거나 가짜 응답을 준다(설계서 8.4절). 사람이 직접 일으킨 요청이라 멈춰 둔다(Crawl 처럼 먼저 막지 않는다).
// 막대의 취소로 디버거가 떨어지면 멈춰 둔 요청은 그대로 나간다.
import { rawRequest, rawResponse, textLike } from '../lib/http.js';
import { parseRawRequest, parseRawResponse } from '../lib/rawhttp.js';
import { decodeBody, base64ToBytes } from '../lib/charset.js';
import { splitUrl } from '../lib/url.js';

// 그림·스타일·글꼴·미디어·스크립트는 멈추지 않는다(화면이 뜨지 않는다)
const TYPES = ['Document', 'XHR', 'Fetch', 'Other'];
const AUTO_ATTACH = { autoAttach: true, waitForDebuggerOnStart: true, flatten: true };
const WEB = /^https?:/i;
const MAX_HELD = 200;                 // 이보다 많이 쌓이면 새것은 멈추지 않는다
const BODY_MS = 5000;                 // 응답 본문을 기다리는 한도(끝나지 않는 응답)
const NOT_SENT = new Set(['host', 'content-length']);                                       // 고쳐 보낼 때 브라우저가 정하는 것
const NOT_GIVEN = new Set(['content-length', 'content-encoding', 'transfer-encoding']);     // 고친 응답에는 맞지 않는 것(본문은 푼 글이다)

function toBase64(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
const pairsOf = (headers) => (Array.isArray(headers) ? headers.map((h) => [String(h.name), String(h.value ?? '')]) : Object.entries(headers || {}).map(([name, value]) => [name, String(value)]));
const headerOf = (pairs, name) => pairs.find(([n]) => n.toLowerCase() === name)?.[1] || '';
const named = (pairs, skip) => pairs.filter(([name]) => !skip.has(name.toLowerCase())).map(([name, value]) => ({ name, value }));

// dbg: createDebugger 가 준 것. inScope(url): 범위 안인가. busy() → 켤 수 없는 까닭(없으면 '').
export function createIntercept({ dbg, inScope, busy = () => '' }) {
  // held 의 항목: { id, stage: 'request' | 'response', method, url, body, mime, raw, at, status? }
  //   raw 는 사람이 고칠 글이다(요청 단계는 요청의 원문, 응답 단계는 응답의 원문). note: 'lost'(디버거가 떨어짐)이거나 켜지 못한 까닭.
  // turning: 켜거나 끄는 중이다(그동안 Crawl 을 시작하지 않게 밖에서 본다)
  const state = { on: false, turning: false, stages: { request: true, response: true }, scripts: false, held: [], note: '' };
  const where = new Map();            // id → { requestId, sessionId }
  const listeners = new Set();
  let off = null;
  let seq = 0;
  // 켜기와 끄기는 차례대로 한다. 끄는 중에 또 누른 켜기가 끄기의 뒷부분에 지워지지 않게
  let chain = Promise.resolve();
  const serial = (work) => {
    const run = chain.then(async () => { state.turning = true; try { await work(); } finally { state.turning = false; emit(); } });
    chain = run.catch(() => {});
    return run;
  };
  // 요청 단계에서 멈춰 둔 것을 워커에 알린다. 패널이 닫히면 워커가 이것들을 막는다(오래 멈춰 둔 것도)
  const tellHeld = () => dbg.tellWorker?.({ t: 'held', items: state.held.filter((item) => item.stage === 'request').map((item) => where.get(item.id)).filter(Boolean).map(({ requestId, sessionId }) => ({ requestId, sessionId })) });
  const sameText = (a, b) => a.replace(/\r\n/g, '\n') === b.replace(/\r\n/g, '\n');       // 입력 칸은 CRLF 를 LF 로 바꿔 돌려준다
  const recrlf = (text, original) => (original.includes('\r\n') ? text.replace(/\r?\n/g, '\r\n') : text);

  const emit = () => { for (const fn of [...listeners]) { try { fn(); } catch (error) { console.error('[DevTools++] intercept', error); } } };
  const quiet = (promise) => Promise.resolve(promise).catch(() => {});
  // 스크립트(JS 파일)는 켰을 때만 멈춘다: 화면 하나가 수십 개를 받는다
  const types = () => (state.scripts ? [...TYPES, 'Script'] : TYPES);
  const patterns = () => [
    ...(state.stages.request ? types().map((resourceType) => ({ urlPattern: '*', resourceType, requestStage: 'Request' })) : []),
    ...(state.stages.response ? types().map((resourceType) => ({ urlPattern: '*', resourceType, requestStage: 'Response' })) : []),
  ];
  const pass = (requestId, sessionId) => quiet(dbg.send('Fetch.continueRequest', { requestId }, sessionId));

  function hold(item, requestId, sessionId) {
    item.id = `i${++seq}`;
    item.at = Date.now();
    where.set(item.id, { requestId, sessionId });
    state.held.push(item);
    tellHeld();
    emit();
  }

  // 멈춘 항목을 목록에서 뺀다. 이미 없으면 null.
  function take(id) {
    const at = state.held.findIndex((item) => item.id === id);
    const spot = where.get(id);
    if (at < 0 || !spot) return null;
    const [item] = state.held.splice(at, 1);
    where.delete(id);
    tellHeld();
    return { item, ...spot };
  }

  async function onRequest(params, sessionId) {
    const req = params.request || {};
    const url = String(req.url || '');
    const method = String(req.method || '').toUpperCase();
    if (!state.on || !state.stages.request || !WEB.test(url) || !inScope(url) || state.held.length >= MAX_HELD) return pass(params.requestId, sessionId);
    let body = typeof req.postData === 'string' ? req.postData : '';
    if (!body && req.hasPostData) body = await dbg.send('Fetch.getRequestPostData', { requestId: params.requestId }, sessionId).then((r) => String(r?.postData ?? ''), () => '');
    if (!state.on) return pass(params.requestId, sessionId);        // 본문을 읽는 사이 꺼졌다
    const headers = pairsOf(req.headers);
    const raw = rawRequest({ method, url, httpVersion: 'HTTP/1.1', reqHeaders: headers, reqBody: body }).text;
    hold({ stage: 'request', method, url, body, mime: headerOf(headers, 'content-type'), raw }, params.requestId, sessionId);
    return undefined;
  }

  async function onResponse(params, sessionId) {
    const req = params.request || {};
    const url = String(req.url || '');
    const method = String(req.method || '').toUpperCase();
    const status = params.responseStatusCode;
    const headers = pairsOf(params.responseHeaders);
    const contentType = headerOf(headers, 'content-type');
    // 오류로 끝난 응답, 글이 아닌 응답은 고칠 것이 없다
    if (!state.on || !state.stages.response || typeof status !== 'number' || !WEB.test(url) || !inScope(url)
      || state.held.length >= MAX_HELD || (contentType && !textLike(contentType, params.resourceType))) return pass(params.requestId, sessionId);
    let timer = null;
    const got = await Promise.race([
      dbg.send('Fetch.getResponseBody', { requestId: params.requestId }, sessionId).catch(() => null),      // 본문이 없는 응답(204, 리다이렉트)은 실패한다
      new Promise((resolve) => { timer = setTimeout(resolve, BODY_MS, null); }),
    ]);
    clearTimeout(timer);
    if (!state.on) return pass(params.requestId, sessionId);        // 본문을 읽는 사이 꺼졌다
    let body = '';
    if (got && typeof got.body === 'string') {
      const bytes = got.base64Encoded ? base64ToBytes(got.body) : null;
      body = got.base64Encoded ? (bytes ? decodeBody(bytes, contentType) : '') : got.body;
    }
    const raw = rawResponse({ httpVersion: 'HTTP/1.1', status, statusText: String(params.responseStatusText || ''), resHeaders: headers, body }).text;
    hold({ stage: 'response', method, url, body, mime: contentType, raw, status }, params.requestId, sessionId);
    return undefined;
  }

  // 다른 사이트 프레임의 세션에도 켠다(crawl/interceptor.js 와 같은 까닭)
  async function onAttached(params) {
    const { sessionId } = params;
    try {
      if (params.targetInfo?.type === 'iframe') {
        await dbg.send('Fetch.enable', { patterns: patterns() }, sessionId);
        await quiet(dbg.send('Network.setBypassServiceWorker', { bypass: true }, sessionId));
        await quiet(dbg.send('Target.setAutoAttach', AUTO_ATTACH, sessionId));
      }
    } catch { /* 그 사이 사라진 프레임 */ }
    if (params.waitingForDebugger) await quiet(dbg.send('Runtime.runIfWaitingForDebugger', {}, sessionId));
  }

  function onEvent(method, params, sessionId) {
    if (method === 'Fetch.requestPaused') {
      const response = params.responseStatusCode !== undefined || params.responseErrorReason !== undefined;
      const work = response ? onResponse(params, sessionId) : onRequest(params, sessionId);
      return work.catch(() => pass(params.requestId, sessionId));        // 읽다 실패한 것은 그대로 보낸다
    }
    if (method === 'Target.attachedToTarget') return onAttached(params);
    return undefined;
  }

  dbg.onLost(() => {
    if (!state.on) return;
    off?.();
    off = null;
    where.clear();
    Object.assign(state, { on: false, held: [], note: 'lost' });
    emit();
  });

  async function turnOn() {
    if (state.on) return;
    const why = busy();
    if (why) { state.note = why; emit(); return; }
    state.note = '';
    try {
      await dbg.acquire('intercept');
      off = dbg.on(onEvent);
      await dbg.send('Fetch.enable', { patterns: patterns() });
      await quiet(dbg.send('Network.setBypassServiceWorker', { bypass: true }));
      await quiet(dbg.send('Target.setAutoAttach', AUTO_ATTACH));
      state.on = true;
    } catch (error) {
      off?.();
      off = null;
      state.note = String(error?.message || error);
      await quiet(dbg.release('intercept'));
    }
    emit();
  }

  async function turnOff() {
    if (!state.on) return;
    state.on = false;
    await api.forwardAll();
    await quiet(dbg.send('Fetch.disable', {}));
    off?.();
    off = null;
    await quiet(dbg.send('Target.setAutoAttach', { autoAttach: false, waitForDebuggerOnStart: false, flatten: true }));
    await quiet(dbg.send('Network.setBypassServiceWorker', { bypass: false }));
    await quiet(dbg.release('intercept'));
    // 그사이 올라온 것이 있으면 이미 나갔다(Fetch 를 끄면 멈춘 것은 그대로 간다)
    where.clear();
    state.held = [];
    tellHeld();
    emit();
  }

  const api = {
    state,

    start() { return serial(turnOn); },
    // 끈다. 멈춰 둔 것은 그대로 보낸다.
    stop() { return serial(turnOff); },

    // { stages: { request, response }, scripts }. 둘 다 끄면 요청 단계로 둔다. 켠 채로 바꾸면 붙잡는 단계를 다시 건다.
    async setRules({ stages, scripts } = {}) {
      if (scripts !== undefined) state.scripts = !!scripts;
      if (stages) state.stages = stages.request || stages.response ? { request: !!stages.request, response: !!stages.response } : { request: true, response: false };
      if (state.on) await quiet(dbg.send('Fetch.enable', { patterns: patterns() }));
      emit();
    },

    // 보낸다. text 가 있으면 고친 글대로 보낸다(요청 단계는 요청을, 응답 단계는 응답을).
    // → ''(됐다), 'gone'(이미 없다), 'parse'(읽을 수 없는 글. 그대로 둔다), 'failed'(Chrome 이 고친 것을 받지 않았다. 그대로 둔다)
    async forward(id, text) {
      const found = state.held.find((item) => item.id === id);
      const spot = where.get(id);
      if (!found || !spot) return 'gone';
      if (typeof text !== 'string' || sameText(text, found.raw)) {
        // 그대로 보내기가 실패하면 그 요청은 이미 없다(화면이 거뒀거나 탭이 옮겨 갔다)
        take(id);
        emit();
        const ok = await dbg.send('Fetch.continueRequest', { requestId: spot.requestId }, spot.sessionId).then(() => true, () => false);
        return ok ? '' : 'gone';
      }
      if (found.stage === 'response') return api.mock(id, text);
      const edited = parseRawRequest(text);
      if (!edited) return 'parse';
      const base = splitUrl(found.url);
      const url = /^https?:\/\//i.test(edited.target) ? edited.target : `${base?.scheme || 'https'}://${headerOf(edited.headers, 'host') || base?.host || ''}${edited.target}`;
      const params = { requestId: spot.requestId, url, method: edited.method, headers: named(edited.headers, NOT_SENT) };
      if (edited.body !== '') params.postData = toBase64(recrlf(edited.body, found.body));
      try { await dbg.send('Fetch.continueRequest', params, spot.sessionId); } catch { return 'failed'; }
      take(id);
      emit();
      return '';
    },

    // 서버의 답 대신 적은 응답을 화면에 준다. 요청 단계에서는 요청이 서버로 가지 않는다.
    async mock(id, text) {
      const found = state.held.find((item) => item.id === id);
      const spot = where.get(id);
      if (!found || !spot) return 'gone';
      const edited = parseRawResponse(text);
      if (!edited) return 'parse';
      // 본문은 UTF-8 로 나간다. 다른 문자 집합이 적혀 있으면 화면이 깨진 글로 읽는다
      const headers = named(edited.headers, NOT_GIVEN).map(({ name, value }) => (name.toLowerCase() === 'content-type' ? { name, value: value.replace(/(charset\s*=\s*)["']?[\w-]+["']?/i, '$1utf-8') } : { name, value }));
      const body = found.stage === 'response' ? recrlf(edited.body, found.body) : edited.body;
      const params = { requestId: spot.requestId, responseCode: edited.status, responseHeaders: headers, body: toBase64(body) };
      if (edited.statusText) params.responsePhrase = edited.statusText;
      try { await dbg.send('Fetch.fulfillRequest', params, spot.sessionId); } catch { return 'failed'; }
      take(id);
      emit();
      return '';
    },

    // 버린다. 실패하면 그 요청은 이미 없다.
    async drop(id) {
      const spot = where.get(id);
      if (!spot || !state.held.some((item) => item.id === id)) return 'gone';
      take(id);
      emit();
      const ok = await dbg.send('Fetch.failRequest', { requestId: spot.requestId, errorReason: 'BlockedByClient' }, spot.sessionId).then(() => true, () => false);
      return ok ? '' : 'gone';
    },

    async forwardAll() { for (const item of [...state.held]) await api.forward(item.id); },
    async dropAll() { for (const item of [...state.held]) await api.drop(item.id); },

    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
  return api;
}

// 붙잡기. 디버거가 붙은 동안 탭이 보내는 요청을 Fetch 도메인으로 붙잡아, 보내도 되는 것만 서버로 보낸다(설계서 8.3절).
// - 요청 단계: 판정해서 보내거나(continueRequest) 막는다(failRequest). 멈춰 두지 않는다. 멈춰 둔 요청은 디버거가
//   떨어지면 그대로 서버에 닿기 때문이다. 판정하지 못한 것, 판정하다 오류가 난 것도 막는다.
// - 응답 단계: 글 본문을 받아 창고(bodies)에 둔다. 내려받기로 이어지는 문서 응답은 끊는다.
// - 켤 때 빠져나가는 길을 막는다: 대상의 서비스 워커를 거치지 않게 하고, 다른 사이트 프레임의 세션에도 Fetch 를 켠다.
import { splitUrl } from '../lib/url.js';
import { textLike } from '../lib/http.js';
import { guess } from './gate.js';

const REQUEST_TYPES = ['Document', 'XHR', 'Fetch', 'Ping', 'CSPViolationReport', 'Other'];
const RESPONSE_TYPES = ['Document', 'XHR', 'Fetch'];
const PATTERNS = [
  ...REQUEST_TYPES.map((resourceType) => ({ urlPattern: '*', resourceType, requestStage: 'Request' })),
  ...RESPONSE_TYPES.map((resourceType) => ({ urlPattern: '*', resourceType, requestStage: 'Response' })),
];
const AUTO_ATTACH = { autoAttach: true, waitForDebuggerOnStart: true, flatten: true };
const MAX_BODY = 2 * 1024 * 1024;       // 이보다 크다고 적힌 응답은 받아 두지 않는다
const WEB = /^https?:/i;

const header = (list, name) => {
  for (const h of list || []) if (String(h.name).toLowerCase() === name) return String(h.value ?? '');
  return '';
};
const bare = (mime) => mime.split(';')[0].trim().toLowerCase();

// dbg: createDebugger 가 준 것(send, on). judge(request) → { action, key, why, outside }.
// onBlocked(item): 물어야 해서 막은 쓰기. item = { key, method, url, body, mime, guess, at }
// onSkipped(host): 범위 밖이라 묻지 않고 막은 쓰기. onDownload(url): 끊은 내려받기. onSocket(url): 열린 WebSocket.
// bodyMs: 응답 본문을 기다리는 한도. 끝나지 않는 응답(스트림)이 붙잡기와 끄기를 붙들지 않게 한다.
export function createInterceptor({ dbg, judge, bodies, onBlocked, onSkipped, onDownload, onSocket, bodyMs = 5000 }) {
  let off = null;
  const inflight = new Set();     // 답하는 중인 요청들

  const quiet = (promise) => Promise.resolve(promise).catch(() => {});      // 세션이 사라졌거나 이미 답한 요청
  const tell = (fn, arg) => { try { fn?.(arg); } catch (error) { console.error('[DevTools++] interceptor', error); } };
  const block = (requestId, sessionId, errorReason = 'BlockedByClient') => quiet(dbg.send('Fetch.failRequest', { requestId, errorReason }, sessionId));
  const pass = (requestId, sessionId) => quiet(dbg.send('Fetch.continueRequest', { requestId }, sessionId));

  async function onRequest(params, sessionId) {
    const { requestId } = params;
    let verdict = null;
    let item = null;
    try {
      const req = params.request;
      const url = String(req.url);
      if (!WEB.test(url)) return await pass(requestId, sessionId);       // blob:, data: 는 서버로 가지 않는다
      let body = typeof req.postData === 'string' ? req.postData : '';
      if (!body && req.hasPostData) {
        // 큰 본문이나 파일이 든 본문은 사건에 실리지 않는다
        body = await dbg.send('Fetch.getRequestPostData', { requestId }, sessionId).then((r) => String(r?.postData ?? ''), () => '');
      }
      const names = Object.keys(req.headers || {});
      const mime = String(req.headers?.[names.find((name) => name.toLowerCase() === 'content-type')] ?? '');
      const request = { method: String(req.method || '').toUpperCase(), url, body, mime, type: params.resourceType };
      verdict = judge(request);
      if (verdict.action === 'ask') item = { key: verdict.key, method: request.method, url, body, mime, guess: guess(request), at: Date.now() };
    } catch {
      verdict = null;                 // 판정하지 못한 요청은 보내지 않는다
    }
    if (verdict?.action === 'pass') return pass(requestId, sessionId);
    await block(requestId, sessionId);
    if (item) tell(onBlocked, item);
    else if (verdict?.outside) tell(onSkipped, splitUrl(params.request?.url)?.host || '');
    return undefined;
  }

  async function onResponse(params, sessionId) {
    const { requestId } = params;
    try {
      const status = params.responseStatusCode;
      const headers = params.responseHeaders;
      const url = String(params.request?.url || '');
      const method = String(params.request?.method || '').toUpperCase();
      const contentType = header(headers, 'content-type');
      const mime = bare(contentType);
      if (typeof status === 'number' && status >= 200 && status < 300 && status !== 204 && method !== 'HEAD') {
        // 문서 응답이 첨부이거나 화면으로 그릴 수 없는 유형이면 브라우저가 내려받는다. 끊고 주소만 알린다
        const showable = !mime || textLike(mime, 'document') || mime.startsWith('image/') || mime === 'application/pdf';
        if (params.resourceType === 'Document' && (/^\s*attachment/i.test(header(headers, 'content-disposition')) || !showable)) {
          await block(requestId, sessionId, 'Aborted');
          tell(onDownload, url);
          return;
        }
        const length = Number(header(headers, 'content-length') || 0);
        if (textLike(mime, params.resourceType) && mime !== 'text/event-stream' && !(length > MAX_BODY)) {
          let timer = null;
          const got = await Promise.race([
            dbg.send('Fetch.getResponseBody', { requestId }, sessionId).catch(() => null),
            new Promise((resolve) => { timer = setTimeout(resolve, bodyMs, null); }),
          ]);
          clearTimeout(timer);
          if (got && typeof got.body === 'string') {
            bodies.put({ method, url, status, contentType, ...(got.base64Encoded ? { base64: got.body } : { text: got.body }) });
          }
        }
      }
    } catch (error) {
      console.error('[DevTools++] interceptor', error);
    }
    await pass(requestId, sessionId);
  }

  // 다른 사이트 프레임(따로 도는 프로세스)의 세션. 거기에도 Fetch 를 켜야 그 프레임의 요청이 잡힌다.
  // 전용 워커의 요청은 탭의 Fetch 에 그대로 잡히므로 워커에는 켜지 않는다. 멈춰 둔 대상은 무엇이든 풀어 준다.
  async function onAttached(params) {
    const { sessionId } = params;
    try {
      if (params.targetInfo?.type === 'iframe') {
        await dbg.send('Fetch.enable', { patterns: PATTERNS }, sessionId);
        // 그 프레임의 출처가 서비스 워커를 쓰면 프레임의 요청이 워커를 거쳐 나가 붙잡히지 않는다(검토에서 실측)
        await quiet(dbg.send('Network.setBypassServiceWorker', { bypass: true }, sessionId));
        await quiet(dbg.send('Network.enable', {}, sessionId));
        await quiet(dbg.send('Target.setAutoAttach', AUTO_ATTACH, sessionId));      // 그 안의 프레임까지
      }
    } catch { /* 그 사이 사라진 프레임 */ }
    if (params.waitingForDebugger) await quiet(dbg.send('Runtime.runIfWaitingForDebugger', {}, sessionId));
  }

  function onEvent(method, params, sessionId) {
    let work = null;
    if (method === 'Fetch.requestPaused') {
      const response = params.responseStatusCode !== undefined || params.responseErrorReason !== undefined;
      work = response ? onResponse(params, sessionId) : onRequest(params, sessionId);
    } else if (method === 'Target.attachedToTarget') {
      work = onAttached(params);
    } else if (method === 'Network.webSocketCreated') {
      tell(onSocket, String(params.url || ''));
    }
    if (!work) return undefined;
    inflight.add(work);
    return work.finally(() => inflight.delete(work));
  }

  return {
    // 디버거가 붙은 뒤에 부른다. 붙잡기부터 켠다.
    async start() {
      off = dbg.on(onEvent);
      await dbg.send('Fetch.enable', { patterns: PATTERNS });
      await dbg.send('Network.setBypassServiceWorker', { bypass: true });
      await dbg.send('Network.enable', {});
      await dbg.send('Target.setAutoAttach', AUTO_ATTACH);
    },

    // 끈다. Fetch 를 끄면 멈춰 있던 요청이 그대로 나가므로, 답하던 것을 모두 마친 뒤에 끈다.
    async stop() {
      while (inflight.size) await Promise.allSettled([...inflight]);
      await quiet(dbg.send('Fetch.disable', {}));
      off?.();
      off = null;
      await quiet(dbg.send('Target.setAutoAttach', { autoAttach: false, waitForDebuggerOnStart: false, flatten: true }));
      await quiet(dbg.send('Network.setBypassServiceWorker', { bypass: false }));
    },
  };
}

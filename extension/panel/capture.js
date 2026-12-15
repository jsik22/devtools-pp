// 캡처: chrome.devtools.network 가 주는 HAR 항목을 요청 기록으로 바꿔 저장소에 넣는다.
// 본문은 항목이 온 그 자리에서 읽는다. 화면이 다른 문서로 넘어가면 Chrome 이 앞 화면의
// 본문을 돌려주지 못하기 때문이다(설계서 6절 9번).
import { splitUrl, addressTemplate } from './lib/url.js';
import { textLike, looksBinary, headerValue } from './lib/http.js';
import { decodeBody, base64ToBytes } from './lib/charset.js';
import { framesOf } from './lib/stack.js';

export const LIMITS = {
  maxRecords: 10000,              // 범위 안의 요청
  maxBody: 2 * 1024 * 1024,       // 글 본문 하나
  maxLight: 2000,                 // 범위 밖의 가벼운 기록
  slack: 500,                     // 상한에 닿으면 이만큼 더 버려, 매번 버리지 않게 한다
};

const STATIC = new Set(['script', 'stylesheet', 'image', 'font', 'media']);

function pairs(headers) {
  const out = [];
  for (const h of Array.isArray(headers) ? headers : []) {
    if (h && typeof h.name === 'string') out.push([h.name, String(h.value ?? '')]);
  }
  return out;
}

function version(text) {
  const v = String(text || '').toLowerCase();
  if (v === 'h2' || v.startsWith('http/2')) return 'HTTP/2';
  if (v === 'h3' || v.startsWith('http/3')) return 'HTTP/3';
  if (v === 'http/1.0') return 'HTTP/1.0';
  return 'HTTP/1.1';
}

// HAR 항목 → 기록. 웹 주소가 아니거나 깨진 항목이면 null. 던지지 않는다.
export function recordFromHar(entry, { id, by, page, inScope }) {
  try {
    const req = entry.request;
    const res = entry.response || {};
    const u = splitUrl(req.url);
    if (!u) return null;
    const method = String(req.method || 'GET').toUpperCase();
    const error = String(res._error || '');
    // 디버거가 막은 요청. 문서 요청(폼 제출)이 막히면 까닭에 .Inspector 가 붙지 않고, 읽히는 본문은 Chrome 의 오류 화면이다
    const notSent = error.includes('ERR_BLOCKED_BY_CLIENT');
    const content = res.content || {};
    const record = {
      id,
      by,
      time: entry.startedDateTime || null,
      ms: typeof entry.time === 'number' && entry.time >= 0 ? Math.round(entry.time) : null,
      method,
      url: req.url,
      host: u.host,
      path: u.pathname + u.search,
      template: addressTemplate(method, req.url),
      inScope: !!inScope,
      page: page || '',
      reqHeaders: pairs(req.headers),
      resHeaders: pairs(res.headers),
      reqBody: typeof req.postData?.text === 'string' ? req.postData.text : null,
      reqMime: String(req.postData?.mimeType || ''),
      status: Number(res.status) || 0,
      statusText: String(res.statusText || ''),
      httpVersion: version(res.httpVersion || req.httpVersion),
      error,
      notSent,
      mime: String(content.mimeType || '').split(';')[0].trim().toLowerCase(),
      type: String(entry._resourceType || 'other').toLowerCase(),
      size: Math.max(Number(content.size) || 0, 0),
      body: null,
      bodyState: inScope && !notSent ? 'pending' : 'none',
      initiator: framesOf(entry._initiator),      // 요청을 만든 콜스택(줄의 목록)
      note: '',
      hits: [],
    };
    if (!inScope) record.light = true;   // 범위 밖이라 본문과 탐지 없이 적은 기록
    return record;
  } catch {
    return null;
  }
}

// 본문을 글로 둘지: 글이 아니면 binary, 너무 크면 too-big.
export function bodyPlan(record, limits) {
  if (!textLike(record.mime, record.type)) return 'binary';
  if (record.size > limits.maxBody) return 'too-big';
  return 'text';
}

// 주소와 크기가 같은 정적 응답은 본문을 한 번만 둔다.
export function shareKey(record) {
  return STATIC.has(record.type) ? `${record.url}|${record.size}` : null;
}

// 상한을 넘는 만큼 버릴 기록의 id. 가장 오래된 정적 자원부터, 모자라면 오래된 차례로.
export function pickEvictions(records, max) {
  let over = records.length - max;
  if (over <= 0) return [];
  const ids = [];
  for (const pass of [true, false]) {
    for (const r of records) {
      if (over === 0) return ids;
      if (STATIC.has(r.type) === pass) { ids.push(r.id); over--; }
    }
  }
  return ids;
}

export function startCapture({ devtools, store, getScope, getBy, takeBody, limits = LIMITS }) {
  let capturing = true;
  let page = '';
  let backfilled = false;
  const seen = new Map();      // 패널이 뜨던 때의 요청: 열쇠 → id (겹쳐 적지 않으려고)
  const shared = new Map();    // 정적 자원: 열쇠 → 본문을 가진 기록의 id

  const keyOf = (entry) => `${entry?.request?.method}|${entry?.request?.url}|${entry?.response?.status}|${entry?.startedDateTime}`;

  function setBody(record, text) {
    if (text.length > limits.maxBody) return store.patch(record.id, { body: null, bodyState: 'too-big' });
    if (looksBinary(text)) return store.patch(record.id, { body: null, bodyState: 'binary' });      // 유형은 글인데 내용은 글이 아니다
    return store.patch(record.id, { body: text === '' ? null : text, bodyState: text === '' ? 'none' : 'text', early: false });
  }

  function readBody(record, entry) {
    const plan = bodyPlan(record, limits);
    if (plan !== 'text') return store.patch(record.id, { bodyState: plan });

    const taken = takeBody ? takeBody(record) : null;   // 디버거가 응답 단계에서 받아 둔 본문(조각 2)
    if (typeof taken === 'string') return setBody(record, taken);

    const key = shareKey(record);
    const first = key ? store.get(shared.get(key)) : null;
    if (first && typeof first.body === 'string') return store.patch(record.id, { body: first.body, bodyState: 'text' });

    if (typeof entry.getContent !== 'function') return store.patch(record.id, { bodyState: 'missing', early: true });
    entry.getContent((content, encoding) => {
      if (!store.get(record.id)) return;
      if (content == null) return store.patch(record.id, { bodyState: 'missing' });
      let text = content;
      if (encoding === 'base64') {
        const bytes = base64ToBytes(content);
        if (!bytes) return store.patch(record.id, { bodyState: 'missing' });
        text = decodeBody(bytes, headerValue(record.resHeaders, 'content-type'));
      }
      setBody(record, text);
      if (key && record.bodyState === 'text') shared.set(key, record.id);
    });
    return record;
  }

  function enforce() {
    const all = store.records;
    if (all.length <= Math.min(limits.maxRecords, limits.maxLight)) return;
    const kept = [];
    const light = [];
    for (const r of all) (r.inScope ? kept : light).push(r);
    if (kept.length > limits.maxRecords) {
      const ids = pickEvictions(kept, limits.maxRecords - limits.slack);
      store.dropped += ids.length;
      store.remove(ids);
    }
    if (light.length > limits.maxLight) {
      store.remove(light.slice(0, light.length - (limits.maxLight - limits.slack)).map((r) => r.id));
    }
  }

  // getBy(entry): 누가 보낸 요청인가('you', 'crawl', 'replay'). Replay 것은 사람이 방금 보낸 것이라
  // 캡처를 멈췄어도, 범위 밖이어도 본문까지 적는다.
  function handle(entry, early) {
    const url = entry?.request?.url;
    if (typeof url !== 'string') return;
    const key = keyOf(entry);
    if (seen.has(key)) {
      // 채워 넣은 요청이 한 번 더 왔다. 이번 항목으로는 본문을 읽을 수 있다.
      const old = store.get(seen.get(key));
      if (old && old.early && !early && capturing) readBody(old, entry);
      return;
    }
    const by = early ? 'you' : getBy(entry);
    if (!capturing && !early && by !== 'replay') return;
    const record = recordFromHar(entry, { id: null, by, page, inScope: by === 'replay' || getScope().test(url) });
    if (!record) return;
    store.add(record);
    if (!backfilled) seen.set(key, record.id);
    if (record.bodyState === 'pending') readBody(record, entry);
    enforce();
  }

  const safely = (fn) => (...args) => { try { fn(...args); } catch (error) { console.error('[DevTools++] capture', error); } };

  devtools.inspectedWindow.eval('location.href', (value) => { if (typeof value === 'string' && !page) page = value; });
  devtools.network.onNavigated.addListener((url) => { page = url; });
  devtools.network.onRequestFinished.addListener(safely((entry) => handle(entry, false)));
  // 패널은 처음 눌렀을 때에야 뜬다. 그 전에 지나간 요청을 채운다(본문은 받지 못한다).
  devtools.network.getHAR(safely((log) => {
    for (const entry of log?.entries || []) handle(entry, true);
    backfilled = true;
  }));
  store.on('cleared', () => { seen.clear(); shared.clear(); });

  return {
    stop() { capturing = false; },
    resume() { capturing = true; },
    get capturing() { return capturing; },
    get page() { return page; },         // 검사 중인 화면의 주소(마지막으로 넘어간 문서)
  };
}

// Replay 계획(순수). 원래 기록과 사람이 고친 원문을 받아, 탭의 fetch 로 보낼 것과 디버거로 바꿔 보낼 것을 가른다(설계서 8.6절).
// fetch 는 일부 헤더를 스스로 정한다(금지 헤더). 그 가운데 Cookie·Origin·Referer·User-Agent 는 디버거로 바꿀 수 있고(override),
// 나머지는 바꿀 수 없다(ignored). 고치지 않은 금지 헤더는 브라우저가 지금 값으로 채운다.
import { splitUrl } from '../lib/url.js';

const FORBIDDEN = new Set(['accept-charset', 'accept-encoding', 'connection', 'content-length', 'cookie', 'cookie2', 'date', 'dnt', 'expect', 'host',
  'keep-alive', 'origin', 'referer', 'set-cookie', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'via', 'user-agent']);
const LOCKED = new Set(['cookie', 'origin', 'referer', 'user-agent']);
const NO_BODY = new Set(['GET', 'HEAD']);

const forbidden = (lower) => FORBIDDEN.has(lower) || lower.startsWith('sec-') || lower.startsWith('proxy-') || lower.startsWith('access-control-request-');

// 같은 이름의 값을 모은다: 소문자 이름 → { name, values }
function collect(headers) {
  const map = new Map();
  for (const [name, value] of headers || []) {
    const lower = String(name).toLowerCase();
    if (lower.startsWith(':')) continue;
    if (!map.has(lower)) map.set(lower, { name: String(name), values: [] });
    map.get(lower).values.push(String(value));
  }
  return map;
}

// original: 기록({ url, reqHeaders, … }). edited: parseRawRequest 의 결과.
// → { url, init, override: [[name, value]], ignored: [name], notes: ['body'] }
//   init 은 fetch 의 둘째 인자다. notes 의 'body' 는 GET·HEAD 라 본문을 싣지 않았다는 뜻이다.
export function replayPlan(original, edited) {
  const before = collect(original.reqHeaders);
  const after = collect(edited.headers);
  const base = splitUrl(original.url);

  let url;
  if (/^https?:\/\//i.test(edited.target)) url = edited.target;
  else {
    const host = after.get('host')?.values[0] || base?.host || '';
    url = `${base?.scheme || 'https'}://${host}${edited.target}`;
  }

  const init = { method: edited.method, headers: {}, credentials: 'include' };
  const override = [];
  const ignored = [];
  const notes = [];

  for (const [lower, { name, values }] of after) {
    const value = values.join(', ');
    if (!forbidden(lower)) { init.headers[name] = value; continue; }
    if (lower === 'host') continue;                                   // 주소로 옮겼다
    const was = before.get(lower)?.values.join(', ');
    if (was === value) continue;                                      // 고치지 않았다. 브라우저에 맡긴다
    if (LOCKED.has(lower)) override.push([name, lower === 'cookie' ? values.join('; ') : value]);
    else ignored.push(name);
  }
  // 지운 것: Cookie 는 쿠키 없이, Referer 는 Referer 없이 보낸다
  if (before.has('cookie') && !after.has('cookie')) init.credentials = 'omit';
  if (before.has('referer') && !after.has('referer')) init.referrer = '';

  if (edited.body !== '') {
    if (NO_BODY.has(edited.method)) notes.push('body');
    else init.body = edited.body;
  }
  return { url, init, override, ignored, notes };
}

// 응답 규칙: 기록 하나의 응답에서 볼 만한 것을 잡아 Hit 으로 낸다. 순수.
// 값 규칙은 종류마다 따로 낸다. 자리는 규칙에 따라 주소 틀, 호스트, '호스트 쿠키이름' 이다.
import { headerValue, headerValues, mediaType, parseSetCookies } from '../lib/http.js';
import { WORDS, normKey, keyMatches } from '../lib/words.js';
import { detectText, internalAddresses } from './detect.js';
import { htmlInputs } from './pairs.js';
import { findJwt, jwtInfo } from './jwt.js';
import { loginRedirect } from './redirect.js';

const BIG = 3000;
const CONTENT = /<(?:form|textarea|select|button)\b|<input\b[^<>]*\btype\s*=\s*["']?(?:text|number|date|hidden|submit)\b/i;
const PASSWORD_INPUT = /\btype\s*=\s*["']?password\b/i;
const DOCUMENT = /<(?:html|body)\b/i;
const VERSION = /\d+\.\d+/;
const VERSION_HEADERS = new Set(['server', 'x-powered-by', 'x-aspnet-version', 'x-aspnetmvc-version']);
const MAYBE_INTERNAL = new RegExp(String.raw`\d+\.\d+\.\d+\.\d+|\.(?:${WORDS.internal_tlds.join('|')})\b`, 'i');
const STRONG_STACK = /^at\s|Exception|Apache Tomcat\/|Traceback/;
const LABELISH = /\s|[가-힣]/;
const FLAG_VALUES = new Set(['true', 'false', 'null', 'none', 'undefined']);
const LETTERS = /^\p{L}+$/u;
const GENERIC_NAME_KEYS = new Set(['name', 'nm']);
const ID_NAME = /(?:id|no|seq|idx|sn)$/;
const ID_VALUE = /^(?:\d{1,12}|[A-Z][A-Z_]{2,15}_\d{6,})$/;
const SCRIPT_BLOCK = /<script\b[^>]*>([\s\S]*?)(?:<\/script\s*>|$)/gi;
const PII_RULES = ['rrn', 'card', 'phone', 'email', 'name', 'address', 'birth'];

// 키는 비밀값 꼴이지만 값은 화면 문구나 표시값인 것("password": "비밀번호를 입력하세요", "secret": "false").
function notAValue(d, script) {
  if (d.key === null || !['password', 'secret', 'token'].includes(d.kind)) return false;
  return LABELISH.test(d.value) || FLAG_VALUES.has(d.value.toLowerCase()) || (script && LETTERS.test(d.value));
}

// 사람의 것인지 기관·화면의 것인지 값만으로는 가릴 수 없는 것. 사람을 가리키는 값과 함께 있을 때만 센다.
function weakPii(d) {
  if (d.kind === 'name') return d.key !== null && GENERIC_NAME_KEYS.has(normKey(d.key));   // name·nm 은 메뉴·코드 이름에도 쓰인다
  if (d.kind === 'phone') return !d.value.replace(/\D/g, '').startsWith('01');             // 유선 번호는 대표전화·부서 전화다
  if (d.kind === 'birth') return d.value.replace(/\D/g, '').length < 4;                    // 날짜가 아니라 "생년월일" 같은 문구
  return d.kind === 'address';                                                             // 기관·지점 주소와 가를 수 없다
}

const pairs = (dets) => dets.map((d) => [d.kind, d.value]);
const bodyMarks = (dets) => dets.map((d) => ({ part: 'res.body', start: d.start, end: d.end, label: d.kind }));
const headerMark = (index, name, start, end) => ({ part: 'res.header', index, start, end, label: name });

function headerRules(record, hits) {
  const headers = record.resHeaders || [];
  const host = record.host;

  const versions = [];
  headers.forEach(([name, value], i) => {
    if (VERSION_HEADERS.has(String(name).toLowerCase()) && VERSION.test(value)) versions.push([i, name, String(value)]);
  });
  if (versions.length) {
    hits.push({ rule: 'version', place: host, values: versions.map(([, n, v]) => ['version', `${n}: ${v}`]),
      marks: versions.map(([i, n, v]) => headerMark(i, n, 0, v.length)), info: {} });
  }

  const inside = { values: [], marks: [] };
  headers.forEach(([name, raw], i) => {
    const value = String(raw);
    if (!MAYBE_INTERNAL.test(value)) return;
    for (const found of internalAddresses(value)) {
      const at = value.indexOf(found);
      inside.values.push([/^\d/.test(found) ? 'private_ip' : 'internal_host', found]);
      inside.marks.push(headerMark(i, name, at, at + found.length));
    }
  });
  if (inside.values.length) hits.push({ rule: 'header-internal', place: host, ...inside, info: {} });

  const https = String(record.url).slice(0, 6).toLowerCase() === 'https:';
  headers.forEach(([name, raw], i) => {
    if (String(name).toLowerCase() !== 'set-cookie') return;
    const value = String(raw);
    for (const cookie of parseSetCookies(value)) {
      // 값이 빈 것은 지우는 쿠키다. CSRF 쿠키는 스크립트가 읽으라고 주는 것이라 HttpOnly 를 달지 않는다
      if (!cookie.value || !keyMatches('session_cookies', cookie.name) || keyMatches('csrf', cookie.name)) continue;
      const have = new Set(cookie.attrs.map((a) => a.split('=')[0].trim().toLowerCase()));
      const missing = [['HttpOnly', true], ['Secure', https]].filter(([a, needed]) => needed && !have.has(a.toLowerCase())).map(([a]) => a);
      if (!missing.length) continue;
      const at = Math.max(0, value.indexOf(`${cookie.name}=`));
      hits.push({ rule: 'cookie', place: `${host} ${cookie.name}`, values: [['cookie', cookie.name]],
        marks: [headerMark(i, cookie.name, at, at + cookie.name.length + 1 + cookie.value.length)], info: { missing } });
    }
  });

  const origin = headerValue(record.reqHeaders, 'origin');
  if (origin) {
    const allow = (headerValue(headers, 'access-control-allow-origin') || '').trim();
    const creds = (headerValue(headers, 'access-control-allow-credentials') || '').trim().toLowerCase();
    if (creds === 'true' && (allow === origin.trim() || allow === 'null')) {
      const marks = [];
      headers.forEach(([name, value], i) => {
        const n = String(name).toLowerCase();
        if (n === 'access-control-allow-origin' || n === 'access-control-allow-credentials') marks.push(headerMark(i, name, 0, String(value).length));
      });
      hits.push({ rule: 'cors', place: host, values: [['origin', allow]], marks, info: { origin: allow } });
    }
  }
}

// HTML 주석의 범위들. 닫히지 않은 주석은 끝까지다.
function commentSpans(text) {
  const out = [];
  for (let at = text.indexOf('<!--'); at >= 0;) {
    const close = text.indexOf('-->', at + 4);
    if (close < 0) { out.push([at + 4, text.length]); break; }
    out.push([at + 4, close]);
    at = text.indexOf('<!--', close + 3);
  }
  return out;
}

// 기록 하나의 응답을 본다. hits 는 잡은 것, pii 는 화면 대조에 쓸 개인정보(약한 것은 뺀다),
// doc 은 2xx 로 온 HTML 문서인가, contacts 는 그 문서에 적힌 전화번호·이메일이다(여러 화면에 똑같이 나오는 값을 거를 때 쓴다).
export function scanResponse(record) {
  const hits = [];
  const out = { hits, pii: [], doc: false, contacts: [] };
  headerRules(record, hits);

  const place = record.template;
  const status = record.status || 0;
  const mime = record.mime || mediaType(record.resHeaders);
  const script = /javascript|ecmascript|css/.test(mime) || record.type === 'script' || record.type === 'stylesheet';
  const text = typeof record.body === 'string' ? record.body : '';
  if (!text) return out;
  const dets = detectText(text);

  const secrets = dets.filter((d) => d.group === 'secret' && !notAValue(d, script));
  const internal = dets.filter((d) => d.kind === 'private_ip' || d.kind === 'internal_host' || d.kind === 'server_path');
  if (secrets.length) hits.push({ rule: 'secret', place, values: pairs(secrets), marks: bodyMarks(secrets), info: {} });
  if (internal.length) hits.push({ rule: 'internal', place, values: pairs(internal), marks: bodyMarks(internal), info: {} });
  if (script) return out;                             // 스크립트와 스타일 응답에는 위 둘만 건다

  const html = mime.includes('html') || (!mime && text.trimStart()[0] === '<');
  const passwordForm = PASSWORD_INPUT.test(text);
  if (status === 200 && html && text.length > BIG && !passwordForm && CONTENT.test(text)) {
    const redirect = loginRedirect(text);
    if (redirect) {
      hits.push({ rule: 'gate', place, values: [], marks: [{ part: 'res.body', start: redirect.start, end: redirect.end, label: 'redirect' }],
        info: { to: redirect.to, conditional: redirect.conditional, length: text.length } });
    }
  }
  // 3xx 의 본문은 Chrome 이 주지 않으므로 401·403 만 본다
  if ((status === 401 || status === 403) && text.length > BIG && !passwordForm) {
    hits.push({ rule: 'blocked', place, values: [], marks: [], info: { status, length: text.length } });
  }

  const pii = dets.filter((d) => d.group === 'pii');
  const sure = pii.filter((d) => !weakPii(d));
  out.doc = status >= 200 && status < 300 && DOCUMENT.test(text);   // 오류 답에 딸린 HTML 은 사이트의 화면이 아니다
  if (out.doc) out.contacts = pairs(pii.filter((d) => d.kind === 'phone' || d.kind === 'email'));
  if (sure.length) {
    out.pii = sure;
    for (const rule of PII_RULES) {
      const of = pii.filter((d) => d.kind === rule);
      if (of.length) hits.push({ rule, place, values: pairs(of), marks: bodyMarks(of), info: { weak: of.filter(weakPii).map((d) => d.value) } });
    }
  }

  // 패키지 이름만 있는 정상 응답은 뺀다. 오류 응답이거나 스택 프레임·예외 이름이 있어야 한다.
  const stack = dets.filter((d) => d.kind === 'stack_trace');
  if (stack.length && (status >= 400 || stack.some((d) => STRONG_STACK.test(d.value)))) {
    hits.push({ rule: 'stack', place, values: pairs(stack), marks: bodyMarks(stack), info: {} });
  }

  const jwts = { values: [], marks: [], weak: new Set(), first: null };
  const tokens = { values: [], marks: [], fields: [] };
  for (const d of dets) {
    if (d.group !== 'token') continue;
    const token = findJwt(d.value);
    const info = token ? jwtInfo(token) : null;
    if (info) {
      const at = d.enc ? d.start : d.start + d.value.indexOf(token);
      jwts.values.push(['jwt', token]);
      jwts.marks.push({ part: 'res.body', start: at, end: d.enc ? d.end : at + token.length, label: 'jwt' });
      if (info.alg.toLowerCase() === 'none') jwts.weak.add('alg none');
      if (info.exp === null) jwts.weak.add('no exp');
      jwts.first = jwts.first || info;
    } else if (!notAValue(d, false) && !(d.key && keyMatches('csrf', d.key))) {
      tokens.values.push(['token', d.value]);
      tokens.marks.push({ part: 'res.body', start: d.start, end: d.end, label: 'token' });
      if (d.key && !tokens.fields.includes(d.key)) tokens.fields.push(d.key);
    }
  }
  if (jwts.values.length) {
    hits.push({ rule: 'jwt', place, values: jwts.values, marks: jwts.marks,
      info: { weak: ['alg none', 'no exp'].filter((w) => jwts.weak.has(w)), alg: jwts.first.alg, exp: jwts.first.exp, claims: jwts.first.claims } });
  }
  // 인라인 스크립트의 토큰 꼴 값은 값이 글자뿐이면 문구로 본다
  if (tokens.values.length && html) {
    const scripts = [...text.matchAll(SCRIPT_BLOCK)].map((m) => [m.index, m.index + m[0].length]);
    const drop = new Set();
    tokens.marks.forEach((m, i) => {
      if (scripts.some(([a, b]) => a <= m.start && m.start < b) && LETTERS.test(tokens.values[i][1])) drop.add(i);
    });
    tokens.values = tokens.values.filter((_, i) => !drop.has(i));
    tokens.marks = tokens.marks.filter((_, i) => !drop.has(i));
  }
  if (tokens.values.length) hits.push({ rule: 'token', place, values: tokens.values, marks: tokens.marks, info: { fields: tokens.fields } });

  if (html) {
    const hidden = { values: [], marks: [], fields: [] };
    for (const { attrs } of htmlInputs(text)) {
      if ((attrs.type || [''])[0].toLowerCase() !== 'hidden' || !attrs.value || !attrs.value[0]) continue;
      const name = (attrs.name || attrs.id || [''])[0];
      const key = normKey(name);
      if (!key || keyMatches('csrf', name)) continue;
      const rightsLike = keyMatches('trust_keys', name) || keyMatches('internal_keys', name);
      const idLike = ID_NAME.test(key) && !keyMatches('nav_keys', name) && ID_VALUE.test(attrs.value[0]);
      if (!rightsLike && !idLike) continue;
      hidden.values.push(['hidden', name]);
      hidden.marks.push({ part: 'res.body', start: attrs.value[1], end: attrs.value[2], label: name });
      if (!hidden.fields.includes(name)) hidden.fields.push(name);
    }
    if (hidden.values.length) hits.push({ rule: 'hidden', place, values: hidden.values, marks: hidden.marks, info: { fields: hidden.fields } });

    const spans = commentSpans(text);
    if (spans.length) {
      const inComment = dets.filter((d) => ['pii', 'secret', 'internal'].includes(d.group) && d.kind !== 'stack_trace'
        && spans.some(([a, b]) => a <= d.start && d.start < b));
      if (inComment.length) hits.push({ rule: 'comment', place, values: pairs(inComment), marks: bodyMarks(inComment), info: {} });
    }
  }

  // Google API 키(AIza…)는 브라우저용이면 화면에 싣는 것을 전제로 한 값이라 캐시 규칙에서는 뺀다
  const kept = [...sure, ...secrets.filter((d) => !(d.kind === 'cloud_key' && d.value.startsWith('AIza')))];
  if (kept.length) {
    const cache = headerValues(record.resHeaders, 'cache-control').join(' ').toLowerCase();
    if (!cache.includes('no-store') && !cache.includes('private')) {
      const marks = [];
      (record.resHeaders || []).forEach(([name, value], i) => {
        if (String(name).toLowerCase() === 'cache-control') marks.push(headerMark(i, name, 0, String(value).length));
      });
      hits.push({ rule: 'cache', place: record.host, values: pairs(kept), marks, info: { cacheControl: cache, template: place } });
    }
  }
  return out;
}

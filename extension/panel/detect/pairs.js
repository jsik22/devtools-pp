// 이름과 값의 쌍 뽑기: JSON 문자열 쌍, 폼·쿼리 쌍, XML 요소, HTML(입력값과 이름표 다음 칸).
// 키 이름으로 종류를 가른다. 후보를 [[우선순위, Detection], …] 으로 내고 겹침은 detect.js 가 정리한다. 순수.
import { WORDS, normKey, keyMatches } from '../lib/words.js';
import { GROUPS, SHAPE_ORDER, fullShape } from './shapes.js';

export const BY_KEY = SHAPE_ORDER.length;           // 키 이름으로 잡은 것은 값의 꼴 다음이다

const NAME_KEYS = new Set(WORDS.name_keys);
const ADDRESS_KEYS = new Set(WORDS.address_keys);
const MASKED = /^.{0,4}\*{3}\(\d+\)$/;
const HANGUL_NAME = /^[가-힣]{2,4}$/;
const RRN_VALUE = /^\d\d(\d\d)(\d\d)-?[1-8]\d{6}$/;
const PHONE_VALUE = /^0\d{1,2}[- .)]?\d{3,4}[- .]?\d{4}$/;
const PIN_VALUE = /^\d{4,8}$/;
const SECRET_KINDS = ['password', 'secret', 'token', 'csrf'];

// 가릴 만한 비밀값인가. 너무 짧은 값과 이미 가려진 값(****, abcd***(16))은 뺀다.
function real(v) {
  return v.length >= 4 && v.replace(/\*/g, '') !== '' && !MASKED.test(v);
}

// 키 이름과 값으로 종류를 가른다. 가르지 못하면 null.
export function byKey(key, value) {
  const k = normKey(key);
  const v = String(value).trim();
  if (!k || !v) return null;
  if (keyMatches('rrn_keys', key)) {
    const m = RRN_VALUE.exec(v);
    if (m && +m[1] >= 1 && +m[1] <= 12 && +m[2] >= 1 && +m[2] <= 31) return 'rrn';
  }
  if (keyMatches('phone_keys', key) && PHONE_VALUE.test(v)) return 'phone';
  if (NAME_KEYS.has(k) && HANGUL_NAME.test(v)) return 'name';
  if (ADDRESS_KEYS.has(k)) return 'address';
  if (keyMatches('birth', key)) return 'birth';
  if (real(v)) {
    for (const kind of SECRET_KINDS) {
      // tokenType, passwordChangeDate 처럼 비밀값을 설명하는 키는 뺀다. 목록에 그대로 있는 키는 예외다.
      if (keyMatches(kind, key) && ((WORDS[kind].exact || []).includes(k) || !WORDS.meta_suffix.some((w) => k.endsWith(w)))) {
        return kind === 'csrf' ? 'token' : kind;    // csrf 는 키를 남기고, 걸러 내는 일은 규칙이 한다
      }
    }
  }
  if (keyMatches('login_pin', key) && PIN_VALUE.test(v)) return 'password';
  return null;
}

const det = (kind, start, end, value, key = null, enc = '') => ({ kind, group: GROUPS[kind], start, end, value, key, enc });

// 키·값 쌍 하나를 본다. 키로 가르지 못했고 인코딩을 푼 값이면 값 전체의 꼴을 본다(안 푼 값은 값의 꼴이 이미 본다).
function addPair(out, key, value, start, end, enc) {
  let kind = byKey(key, value);
  let priority = BY_KEY;
  if (kind === null && enc) {
    kind = fullShape(value);
    if (kind) priority = SHAPE_ORDER.indexOf(kind);
  }
  if (kind) out.push([priority, det(kind, start, end, value, key, enc)]);
}

// ── JSON 문자열 쌍 ──
const JSON_PAIR = /"((?:[^"\\\n]|\\.){1,128})"\s*:\s*"((?:[^"\\\n]|\\.)*)"/g;

function unjson(literal) {
  if (!literal.includes('\\')) return literal;
  try {
    return JSON.parse(`"${literal}"`).toWellFormed();       // 짝 없는 서로게이트는 바꿔 둔다
  } catch {
    return literal;
  }
}

export function jsonPairs(text, out) {
  for (const m of text.matchAll(JSON_PAIR)) {
    const raw = m[2];
    const value = unjson(raw);
    const end = m.index + m[0].length - 1;          // 값은 닫는 따옴표 바로 앞에서 끝난다
    addPair(out, unjson(m[1]), value, end - raw.length, end, value !== raw ? 'json' : '');
  }
}

// ── 폼·쿼리 쌍 ──
const JSESSIONID = /;jsessionid=([^;/?#&\s"'<>]{4,})/gi;
const FORM_PAIR = /(?:^|(?<=[?&#]))(?:amp;)?([^=&?#\s"'<>]{1,64})=([^&#\s"'<>]+)/g;
const PATH_SEGMENT = /(?<=\/)[^/?#&=\s"'<>]*%[0-9A-Fa-f]{2}[^/?#&=\s"'<>]*/g;
const HEX2 = /^[0-9A-Fa-f]{2}$/;
const utf8 = new TextEncoder();

// 퍼센트 인코딩을 푼다. UTF-8 로 먼저 풀고, 안 되면 EUC-KR 로 푼다(옛 사이트는 폼을 EUC-KR 로 보낸다).
export function unquote(raw, plus = true) {
  if (!raw.includes('%') && !(plus && raw.includes('+'))) return raw;
  const bytes = [];
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (c === '%' && HEX2.test(raw.slice(i + 1, i + 3))) {
      bytes.push(parseInt(raw.slice(i + 1, i + 3), 16));
      i += 2;
    } else if (c === '+' && plus) {
      bytes.push(32);
    } else if (c.charCodeAt(0) < 128) {
      bytes.push(c.charCodeAt(0));
    } else {
      const cp = raw.codePointAt(i);
      bytes.push(...utf8.encode(String.fromCodePoint(cp)));
      if (cp > 0xffff) i++;
    }
  }
  const data = Uint8Array.from(bytes);
  for (const codec of ['utf-8', 'euc-kr']) {
    try {
      return new TextDecoder(codec, { fatal: true }).decode(data);
    } catch { /* 다음 것으로 */ }
  }
  return new TextDecoder('utf-8').decode(data);
}

export function formPairs(text, out) {
  for (const m of text.matchAll(JSESSIONID)) {     // 주소 경로에 실린 세션 값
    const end = m.index + m[0].length;
    out.push([BY_KEY, det('token', end - m[1].length, end, m[1], 'jsessionid')]);
  }
  for (const m of text.matchAll(FORM_PAIR)) {
    const raw = m[2];
    const value = unquote(raw);
    const end = m.index + m[0].length;
    addPair(out, unquote(m[1]), value, end - raw.length, end, value !== raw ? 'url' : '');
  }
}

// 주소 경로 조각에 퍼센트 인코딩으로 실린 개인정보(/users/kim%40example.kr).
export function pathSegments(text, out) {
  for (const m of text.matchAll(PATH_SEGMENT)) {
    if (m[0].length > 400) continue;
    const value = unquote(m[0], false);
    const kind = fullShape(value);
    if (kind) out.push([SHAPE_ORDER.indexOf(kind), det(kind, m.index, m.index + m[0].length, value, null, 'url')]);
  }
}

// ── XML 요소 ──
const ELEMENT = /<((?:[A-Za-z_][\p{L}\p{N}_.-]{0,63}:)?)([A-Za-z_가-힣][\p{L}\p{N}_.-]{0,63})(?:\s[^<>]{0,500})?>(?:<!\[CDATA\[(.{1,200}?)\]\]>|([^<]{1,200}))<\/\1\2\s*>/dgsu;
const HTML_DOC = /<(?:!doctype\s+html|html|body|div|script)\b/i;
const HTML_ELEMENTS = new Set(['address', 'code']);  // 키 목록의 말과 이름이 같은 HTML 요소
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function unescapeHtml(text) {
  if (!text.includes('&')) return text;
  return text.replace(/&(?:#(\d{1,7})|#[xX]([0-9A-Fa-f]{1,6})|([A-Za-z]{2,6}));/g, (all, dec, hex, name) => {
    if (name) return ENTITIES[name.toLowerCase()] ?? all;
    const cp = dec ? +dec : parseInt(hex, 16);
    return cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : all;
  });
}

// <키>값</키>. 요소 이름을 키로 본다. 값의 꼴은 shapes 가 이미 본다.
export function xmlElements(text, out) {
  let isHtml = null;
  for (const m of text.matchAll(ELEMENT)) {
    const g = m[3] !== undefined ? 3 : 4;
    const raw = m[g];
    const key = m[2];
    const value = (g === 3 ? raw : unescapeHtml(raw)).trim();
    const kind = byKey(key, value);
    if (kind === null) continue;
    if (HTML_ELEMENTS.has(key.toLowerCase())) {
      if (isHtml === null) isHtml = HTML_DOC.test(text);
      if (isHtml) continue;                         // 바닥글의 <address> 는 기관 주소다
    }
    const [from, to] = m.indices[g];
    out.push([BY_KEY, det(kind, from + raw.length - raw.trimStart().length, to - (raw.length - raw.trimEnd().length), value, key)]);
  }
}

// ── HTML ──
const INPUT = /<input\b/gi;
const INPUT_MAX = 2000;
const ATTR = /([A-Za-z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/dg;
const HEX = /^[0-9a-fA-F]{32,64}$/;
const CELL = /<(th|td|label|dt)\b[^<>]{0,500}>(.{0,120}?)<\/\1\s*>/gis;
const CELL_NOISE = /<[^>]*>|&nbsp;|[\s:*·]/g;
const PAREN = /[(（[][^)）\]]*[)）\]]/g;
const NEXT_CELL = /\s*<(?!\/)[^<>]{0,500}>(?:\s|<(?!\/)[^<>]{0,500}>){0,20}([가-힣]{2,4})\s*</dy;
const NEXT_TEXT = /\s*<(?!\/)[^<>]{0,500}>(?:\s|<(?!\/)[^<>]{0,500}>){0,20}([^<\s][^<]{0,199}?)\s*</dy;
const HEADER_NEXT = /^\s*<th\b/i;
const EXACT_LABELS = [['address', new Set(WORDS.address_labels)], ['birth', new Set(WORDS.birth_labels)]];

// <input> 태그마다 속성을 { attrs: { 이름(소문자): [값, 시작, 끝] } } 으로 준다. 같은 이름이 겹치면 첫 것이다.
export function htmlInputs(text) {
  const out = [];
  for (const m of text.matchAll(INPUT)) {
    const close = text.indexOf('>', m.index);
    if (close < 0) break;                           // 닫는 꺾쇠가 더는 없다
    if (close - m.index - m[0].length > INPUT_MAX) continue;
    const attrs = {};
    for (const a of text.slice(m.index, close + 1).matchAll(ATTR)) {
      const g = a[2] !== undefined ? 2 : a[3] !== undefined ? 3 : 4;
      const name = a[1].toLowerCase();
      if (!(name in attrs)) attrs[name] = [a[g], m.index + a.indices[g][0], m.index + a.indices[g][1]];
    }
    out.push({ attrs });
  }
  return out;
}

function after(re, text, at) {
  re.lastIndex = at;
  return re.exec(text);
}

export function htmlValues(text, out) {
  for (const { attrs } of htmlInputs(text)) {
    const [raw, start, end] = attrs.value || ['', 0, 0];
    if (!raw) continue;
    const value = unescapeHtml(raw);
    const name = (attrs.name || attrs.id || [''])[0];
    const type = (attrs.type || [''])[0].toLowerCase();
    let kind = name ? byKey(name, value) : null;
    if (type === 'password' && real(value)) kind = 'password';       // 비밀번호 칸에 값이 채워져 왔다. 이름과 상관없다
    else if (kind === null && type === 'hidden' && HEX.test(value)) kind = 'token';   // 이름과 상관없이 긴 16진수 hidden 값
    if (kind) out.push([BY_KEY, det(kind, start, end, value, name || null)]);
  }
  if (!text.includes('</')) return;
  for (const m of text.matchAll(CELL)) {
    const label = m[2].replace(CELL_NOISE, '').replace(PAREN, '');   // 주소(자택) → 주소
    const at = m.index + m[0].length;
    if (HEADER_NEXT.test(text.slice(at, at + 60))) continue;        // 가로 표의 머리말 줄이다. 옆 칸은 값이 아니라 다른 머리말이다
    if (label.length <= 8 && WORDS.name_labels.some((w) => label.endsWith(w))) {
      const n = after(NEXT_CELL, text, at);
      if (n) out.push([BY_KEY, det('name', n.indices[1][0], n.indices[1][1], n[1])]);
    }
    for (const [kind, labels] of EXACT_LABELS) {                     // 주소·생년월일은 이름표가 꼭 그 말일 때만
      const n = labels.has(label) ? after(NEXT_TEXT, text, at) : null;
      if (n) out.push([BY_KEY, det(kind, n.indices[1][0], n.indices[1][1], n[1])]);
    }
  }
}

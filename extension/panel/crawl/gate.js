// 쓰기 판정. 요청 하나를 보내도 되는지 본다(설계서 8.3절). 순수.
// 읽는 메서드(GET, HEAD, OPTIONS)는 보낸다. 그 밖은 모르는 메서드까지 모두 쓰기로 보고, 사람이 정한 결정이 있을 때만 보낸다.
// 읽기·쓰기 추측(guess)은 사람이 볼 꼬리표일 뿐 판정에 쓰지 않는다.
import { splitUrl, addressTemplate, pathTemplate, isId } from '../lib/url.js';
import { WORDS, normKey } from '../lib/words.js';
import { unquote } from '../detect/pairs.js';
import { dangerInAddress, dangerWord } from './danger.js';
import { queryNames } from './shapes.js';
import { t } from '../lib/lang.js';

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const DISPATCH = new Set(WORDS.dispatch_params);
const WRITE_WORDS = new Set(WORDS.write_words);
const READ_WORDS = new Set(WORDS.read_words);
const SKIP_EXT = new Set(WORDS.skip_ext);
const EMBEDDED = new Set(['image', 'stylesheet', 'font', 'media', 'script']);     // 화면이 제 꾸밈으로 받는 것(CDP 의 resourceType, 캡처의 type. 소문자로 견준다)
const TOKEN = /[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+|[가-힣]+/g;
const KEY_FIELDS = 80;        // 열쇠에 넣는 칸 이름의 수
const VALUE_MAX = 40;         // 열쇠에 넣는 기능 값의 길이
const SCAN_MAX = 512 * 1024;  // 칸 이름을 찾아보는 본문의 길이
const ITEMS_MAX = 50;         // 배열에서 들여다보는 항목의 수
// 긴 기능 값은 앞부분과 전체의 해시로 적는다(앞 40자가 같은 긴 서비스 이름이 한 열쇠로 묶이지 않게).
function clip(value) {
  if (value.length <= VALUE_MAX) return value;
  let h = 5381;
  for (let i = 0; i < value.length; i++) h = ((h * 33) ^ value.charCodeAt(i)) >>> 0;
  return `${value.slice(0, VALUE_MAX)}~${h.toString(36)}`;
}
const XML_TAG = /<([A-Za-z_][\w:.-]*)((?:\s[^<>]*)?)\/?>/g;
const XML_ID = /\sid\s*=\s*["']([^"']*)["']/i;
const PART_NAME = /content-disposition:\s*form-data;[^\r\n]*?\bname="([^"]*)"/gi;
const CONTROL = /[\u0000-\u0008\u000e-\u001f]/;

const tokens = (text) => (String(text).match(TOKEN) || []).map((t) => t.toLowerCase());

// JSON 의 칸 이름. 깊이 둘까지, 식별자 꼴의 키는 {id} 로 적는다. 맨 바깥의 기능 값(method: "save")은 valued 면 값까지 적는다.
function jsonNames(doc, valued, out) {
  const walk = (value, prefix, depth) => {
    if (Array.isArray(value)) {
      for (const item of value.slice(0, ITEMS_MAX)) walk(item, `${prefix}[]`, depth);
      return;
    }
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      const name = isId(key) ? '{id}' : key;
      const path = prefix ? `${prefix}.${name}` : name;
      const stated = valued && depth === 1 && !prefix && DISPATCH.has(normKey(key)) && (typeof child === 'string' || typeof child === 'number');
      out.add(stated ? `${path}=${clip(String(child))}` : path);
      if (depth < 2) walk(child, path, depth + 1);
    }
  };
  walk(doc, '', 1);
}

function formNames(text, valued, out) {
  for (const pair of text.split('&')) {
    if (!pair) continue;
    const eq = pair.indexOf('=');
    const name = unquote(eq < 0 ? pair : pair.slice(0, eq)).trim();
    if (!name) continue;
    out.add(valued && eq >= 0 && DISPATCH.has(normKey(name)) ? `${name}=${clip(unquote(pair.slice(eq + 1)))}` : name);
  }
}

function names(body, mime, valued) {
  const text = typeof body === 'string' ? body : '';
  const type = String(mime || '').toLowerCase();
  const out = new Set();
  const head = text.trimStart().slice(0, 1);
  if (!text) return [];
  if (type.includes('json') || head === '{' || head === '[') {
    try { jsonNames(JSON.parse(text), valued, out); } catch { /* JSON 이 아니다. 칸을 모른다 */ }
  } else if (type.includes('multipart') || (text.startsWith('--') && /content-disposition:/i.test(text.slice(0, 2048)))) {
    for (const m of text.slice(0, SCAN_MAX).matchAll(PART_NAME)) out.add(m[1]);
  } else if (type.includes('xml') || head === '<') {
    // 요소 이름. id 가 붙은 것은 id 까지 적는다(넥사크로의 Parameter, Dataset 은 id 가 칸 이름이다)
    for (const m of text.slice(0, SCAN_MAX).matchAll(XML_TAG)) {
      const id = XML_ID.exec(m[2]);
      out.add(id ? `${m[1]}#${id[1]}` : m[1]);
    }
  } else if (type.includes('urlencoded') || (text.includes('=') && !CONTROL.test(text.slice(0, 2048)) && !/\s/.test(text.slice(0, text.indexOf('='))))) {
    formNames(text.slice(0, SCAN_MAX), valued, out);
  }
  return [...out].sort();
}

// 본문의 칸 이름들(가나다순, 겹치지 않게). 유형을 모르면 본문의 꼴로 본다. 읽을 수 없는 본문은 빈 목록.
export function fieldNames(body, mime) {
  return names(body, mime, false);
}

// 결정의 열쇠: 메서드, 호스트, 경로 틀, 쿼리의 이름, 본문의 칸 이름. 기능을 가르는 이름(method, action, cmd)은 값까지 넣는다.
// 값만 다른 같은 요청은 한 열쇠가 되어, 한 번 정하면 다시 묻지 않는다.
export function decisionKey({ method, url, body, mime }) {
  const u = splitUrl(url);
  const query = u ? queryNames(u.search, DISPATCH) : [];
  // 값까지 적은 칸(기능을 가르는 것)은 상한과 상관없이 모두 넣는다. 이름뿐인 칸만 상한까지 넣는다
  const all = names(body, mime, true);
  const fields = [...all.filter((name) => name.includes('=')), ...all.filter((name) => !name.includes('=')).slice(0, KEY_FIELDS)].sort();
  return `${addressTemplate(method, url)}${query.length ? ` ?${query.join('&')}` : ''} {${fields.join(',')}}`;
}

// 읽기인지 쓰기인지의 추측. 경로의 마지막 두 마디와 기능 값을 낱말로 나눠 견준다. 꼬리표로만 쓴다.
export function guess({ method, url, body, mime }) {
  const m = String(method || '').toUpperCase();
  if (m === 'PUT' || m === 'PATCH' || m === 'DELETE') return { label: 'write?', why: t(`${m} request`, `${m} 요청`) };
  const u = splitUrl(url);
  const segs = u ? pathTemplate(u.pathname).split('/').filter((seg) => seg && seg !== '{n}' && seg !== '{id}').slice(-2) : [];
  const stated = [...(u ? queryNames(u.search, DISPATCH) : []), ...names(body, mime, true)].filter((name) => name.includes('=')).map((name) => name.slice(name.indexOf('=') + 1));
  const words = [...segs.map((seg) => unquote(seg, false)), ...stated].flatMap(tokens);
  const write = words.find((w) => WRITE_WORDS.has(w));
  if (write) return { label: 'write?', why: t(`"${write}" in the name`, `이름에 "${write}"`) };
  const read = words.find((w) => READ_WORDS.has(w));
  if (read) return { label: 'read?', why: t(`"${read}" in the name`, `이름에 "${read}"`) };
  return { label: "can't tell", why: t('nothing in the name says', '이름으로는 알 수 없음') };
}

// ── 묻지 않고 보낼 때(writes: send)만 쓰는 넓은 판정 ──
// 사람이 보지 않고 나가므로, 누르지 않을 것을 고를 때(danger.js)보다 넓게 잡는다. 잘못 잡으면 보내지 않을 뿐이다.
const GLUED = ['delete', 'remove', 'logout', 'logoff', 'signout', 'withdraw', 'destroy', 'erase', 'unregister', 'deactivate'];   // 붙여 쓴 이름 속에서도 찾는다(deletefile, filedelete)
const MORE = new Set(['cancel', 'leave', 'truncate', 'terminate', 'invalidate', 'clear', 'purge', 'revoke', 'unsubscribe', 'wipe', 'slo']);
const NAME_EXT = /\.[A-Za-z0-9]{1,5}$/;
const PART_VALUE = /content-disposition:\s*form-data;\s*name="([^"]*)"(;[^\r\n]*)?\r?\n(?:[^\r\n]+\r?\n)*\r?\n([^\r\n]{0,200})/gi;
const XML_VALUE = /<([A-Za-z_][\w:.-]*)((?:\s[^<>]*)?)>([^<]{1,200})<\//g;
const isDispatch = (name) => DISPATCH.has(normKey(name)) || normKey(name) === 'operationname';

// 본문에서 기능을 가르는 칸의 값들(multipart, XML, 안쪽 JSON 까지).
function dispatchValues(body, mime) {
  const text = typeof body === 'string' ? body.slice(0, SCAN_MAX) : '';
  const type = String(mime || '').toLowerCase();
  const head = text.trimStart().slice(0, 1);
  const out = [];
  if (!text) return out;
  if (type.includes('json') || head === '{' || head === '[') {
    const walk = (value, depth) => {
      if (!value || typeof value !== 'object' || depth > 4) return;
      if (Array.isArray(value)) { for (const item of value.slice(0, ITEMS_MAX)) walk(item, depth + 1); return; }
      for (const [key, child] of Object.entries(value)) {
        if (isDispatch(key)) for (const v of Array.isArray(child) ? child.slice(0, ITEMS_MAX) : [child]) { if (typeof v === 'string' || typeof v === 'number') out.push(String(v)); }
        walk(child, depth + 1);
      }
    };
    try { walk(JSON.parse(text), 1); } catch { /* JSON 이 아니다 */ }
  } else if (type.includes('multipart') || (text.startsWith('--') && /content-disposition:/i.test(text.slice(0, 2048)))) {
    for (const m of text.matchAll(PART_VALUE)) if (isDispatch(m[1]) && !/filename=/i.test(m[2] || '')) out.push(m[3]);
  } else if (type.includes('xml') || head === '<') {
    for (const m of text.matchAll(XML_VALUE)) { const id = XML_ID.exec(m[2]); if (isDispatch(id ? id[1] : m[1])) out.push(m[3].trim()); }
  }
  return out;
}

// 로그아웃·삭제·취소 꼴의 말. 없으면 null.
function looseDanger(text) {
  const found = dangerWord(text);
  if (found) return found;
  const list = tokens(text);
  for (let i = 0; i < list.length; i++) {
    const token = list[i];
    if (MORE.has(token) || GLUED.some((word) => token.includes(word))) return token;
    if (token === 'out' && i > 0 && i === list.length - 1) return `${list[i - 1]}Out`;      // memberOut, signOut
  }
  return null;
}

function sendDanger(request, u) {
  const stated = [...queryNames(u.search, DISPATCH), ...names(request.body, request.mime, true)].filter((name) => name.includes('=')).map((name) => name.slice(name.indexOf('=') + 1));
  const texts = [...u.pathname.split('/').filter(Boolean).map((seg) => unquote(seg, false).replace(NAME_EXT, '')), ...stated, ...dispatchValues(request.body, request.mime)];
  for (const text of texts) { const word = looseDanger(text); if (word) return word; }
  return null;
}

// 화면이 꾸밈으로 받는 정적 파일인가(단추 그림 btn_delete.gif). 이름의 말로 가르지 않는다.
function decoration(type, pathname) {
  const name = pathname.slice(pathname.lastIndexOf('/') + 1);
  return EMBEDDED.has(String(type || '').toLowerCase()) && name.includes('.') && SKIP_EXT.has(name.slice(name.lastIndexOf('.') + 1).toLowerCase());
}

// 요청 하나를 어떻게 할지. request: { method, url, body, mime, type }(type 은 CDP 의 resourceType, 없어도 된다).
// inScope(url): 범위 안인가. decision(key): 사람이 정한 것('send' | 'drop'), 없으면 undefined.
// writes: 정하지 않은 쓰기를 어떻게 할지. 'ask'(기본, 막고 묻는다), 'block'(묻지 않고 막는다), 'send'(묻지 않고 보낸다).
//   'send' 여도 로그아웃·삭제 꼴(주소, 기능 값, DELETE)은 보내지 않는다. 사람이 정해 둔 결정은 어느 쪽이든 그대로 따른다.
// → { action: 'pass' | 'block' | 'ask', key, why }. 범위 밖이라 막은 것에는 outside: true 가, 묻지 않고 정한 것에는 auto: true 가,
//   로그아웃·삭제 꼴이라 막은 것에는 danger(그 낱말)가 붙는다.
export function judge(request, { inScope, decision, writes = 'ask' }) {
  const method = String(request.method || '').toUpperCase();
  const u = splitUrl(request.url);
  let why = '';
  let danger = null;
  if (READ_METHODS.has(method)) {
    const word = u && !decoration(request.type, u.pathname) ? dangerInAddress(u.pathname, u.search) : null;
    if (!word) return { action: 'pass', key: '', why: 'read method' };
    why = `"${word}" in the address`;          // 로그아웃·삭제 꼴의 주소는 GET 이어도 쓰기처럼 다룬다
    danger = word;
  }
  const key = decisionKey({ ...request, method });
  if (!u || !inScope(request.url)) return { action: 'block', key, why: 'outside the scope', outside: true };
  const decided = decision(key);
  if (decided === 'send') return { action: 'pass', key, why: 'allowed' };
  if (decided === 'drop') return { action: 'block', key, why: 'dropped by your decision' };
  if (writes !== 'block' && writes !== 'send') return { action: 'ask', key, why: why || `${method || 'unknown method'}, no decision yet` };
  danger = danger || (method === 'DELETE' ? 'DELETE' : null) || dangerInAddress(u.pathname, u.search) || sendDanger(request, u);
  if (writes === 'send' && !danger) return { action: 'pass', key, why: 'sent without asking', auto: true };
  return { action: 'block', key, why: danger ? `"${danger}" looks like logout or delete` : 'writes are blocked', auto: true, ...(danger ? { danger } : {}) };
}

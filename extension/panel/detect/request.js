// 요청 쪽 힌트: 요청 하나에서 손대 볼 자리를 찾는다. 증거가 아니라 시험할 재료다. 순수.
// 자리는 모두 주소 틀이다.
import { headerValue } from '../lib/http.js';
import { normKey, keyMatches } from '../lib/words.js';
import { detectText } from './detect.js';
import { unquote } from './pairs.js';

const SMALL_NUMBER = /^\d{1,9}$/;
const DATED = /^20\d\d(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/;
const ID_SUFFIX = /(?:id|no|seq|idx)$/;
const NOT_ID = new Set(['valid', 'invalid', 'paid', 'unpaid', 'prepaid', 'void', 'grid', 'android', 'hybrid']);
const SESSION_KEY = /^(?:session[_-]?id|session[_-]?token|auth[_-]?token)$/i;
// 식별자처럼 보이지만 분석·추적용인 이름(예전 Detection 의 목록)
const TRACKING = new Set(['impressionid', 'impid', 'torosimpid', 'torospagemetaid', 'teslacontentid', 'pageviewid',
  'clickid', 'trackingid', 'logid', 'anonymousid', 'eventid', 'requestid']);
// 손대 볼 만한 매개변수 이름의 낱말(예전 Detection 의 HUNT 사전). 서버 로직에 닿을 법한 이름이다
const PARAM_WORDS = new Set(('query search filter sort where select order keyword column field report row '
  + 'file path dir directory document template doc folder root pdf pg style page include '
  + 'url redirect dest destination callback return next host domain uri forward navigate open feed ref continue '
  + 'cmd exec command shell execute run '
  + 'debug test dbg config toggle enable disable reset adm cfg').split(' '));
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const JSON_FIELD = /"((?:[^"\\\n]|\\.){1,128})"\s*:\s*(?:"((?:[^"\\\n]|\\.)*)"|(-?\d[\d.eE+-]{0,30}|true|false|null))/g;

// 이름을 낱말로 나눈다: filePath, file_path, file-path, data.id.
function tokenize(name) {
  return name.replace(/([a-z\d])([A-Z])/g, '$1_$2').toLowerCase().split(/[_\-.]/).filter(Boolean);
}

// 모든 낱말이 사전에 있어야 한다. isBackForward, open_graph 처럼 섞인 이름은 다른 뜻이다.
function paramWorthTrying(name) {
  const tokens = tokenize(name);
  if (!tokens.length || !tokens.every((t) => PARAM_WORDS.has(t))) return false;
  if (tokens.includes('domain') && tokens.length !== 1) return false;                       // domainLookupStart
  if (tokens.includes('redirect') && tokens.some((t) => ['start', 'end', 'time', 'duration'].includes(t))) return false;
  return true;
}

function smallNumber(value) {
  return SMALL_NUMBER.test(value) && !DATED.test(value);
}

function idName(name) {
  const key = normKey(name);
  if (!ID_SUFFIX.test(key) || NOT_ID.has(key) || TRACKING.has(key)) return false;
  return !SESSION_KEY.test(name) && !keyMatches('nav_keys', name);
}

function splitPairs(text, base, where, out) {
  let at = 0;
  for (const piece of text.split('&')) {
    const eq = piece.indexOf('=');
    const name = unquote(eq < 0 ? piece : piece.slice(0, eq));
    if (name && name.length <= 128) {
      const start = base + at + (eq < 0 ? piece.length : eq + 1);
      out.push({ where, name, value: eq < 0 ? '' : unquote(piece.slice(eq + 1)), start, end: base + at + piece.length });
    }
    at += piece.length + 1;
  }
}

// 요청의 칸을 편다: 경로 마디, 쿼리, 본문(JSON 과 폼). start·end 는 값이 적힌 범위다(경로·쿼리는 주소에서, 본문은 본문에서).
export function requestFields(record) {
  const out = [];
  const url = String(record?.url ?? '');
  const scheme = url.indexOf('://');
  if (scheme > 0 && /^(?:https?|wss?)$/i.test(url.slice(0, scheme))) {
    const hash = url.indexOf('#');
    const end = hash < 0 ? url.length : hash;
    const slash = url.indexOf('/', scheme + 3);
    const mark = url.indexOf('?');
    const pathEnd = mark >= 0 && mark < end ? mark : end;
    if (slash >= 0 && slash < pathEnd) {
      let at = slash + 1;
      for (const seg of url.slice(slash + 1, pathEnd).split('/')) {
        const bare = seg.split(';')[0];
        if (bare) out.push({ where: 'path', name: '', value: bare, start: at, end: at + bare.length });
        at += seg.length + 1;
      }
    }
    if (mark >= 0 && mark < end) splitPairs(url.slice(mark + 1, end), mark + 1, 'query', out);
  }
  const body = typeof record?.reqBody === 'string' ? record.reqBody : '';
  if (!body) return out;
  if (/^\s*[{[]/.test(body)) {
    for (const m of body.matchAll(JSON_FIELD)) {
      const raw = m[2] !== undefined ? m[2] : m[3];
      const end = m.index + m[0].length - (m[2] !== undefined ? 1 : 0);
      out.push({ where: 'body', name: m[1], value: raw, start: end - raw.length, end });
    }
  } else if (!String(record.reqMime || '').includes('multipart') && body.includes('=') && !/[\r\n<]/.test(body.slice(0, 2000))) {
    splitPairs(body, 0, 'body', out);
  }
  return out;
}

export function scanRequest(record) {
  const hits = [];
  if (!record || typeof record.url !== 'string') return hits;
  const place = record.template;
  const fields = requestFields(record);
  const markOf = (f) => ({ part: f.where === 'body' ? 'req.body' : 'req.url', start: f.start, end: f.end, label: f.name || 'path' });
  const group = () => ({ values: [], marks: [] });
  const id = group();
  const trust = group();
  const param = group();
  let csrfField = false;

  for (const f of fields) {
    if (f.where === 'path') {
      if (smallNumber(f.value)) { id.values.push(['path', f.value]); id.marks.push(markOf(f)); }
      continue;
    }
    if (keyMatches('csrf', f.name)) { csrfField = true; continue; }
    if (idName(f.name) && smallNumber(f.value)) {
      id.values.push([f.name, f.value]); id.marks.push(markOf(f));
    } else if (keyMatches('trust_keys', f.name) && f.value !== '') {
      trust.values.push([f.name, f.value]); trust.marks.push(markOf(f));
    } else if (paramWorthTrying(f.name) && !(keyMatches('nav_keys', f.name) && /^\d*$/.test(f.value))) {      // page=2 는 쪽 번호다
      param.values.push([f.name, f.value]); param.marks.push(markOf(f));
    }
  }
  if (id.values.length) hits.push({ rule: 'id', place, ...id, info: {} });
  if (trust.values.length) hits.push({ rule: 'trust', place, ...trust, info: {} });
  if (param.values.length) hits.push({ rule: 'param', place, ...param, info: {} });

  const method = String(record.method || '').toUpperCase();
  if (method && !SAFE_METHODS.has(method) && headerValue(record.reqHeaders, 'cookie')
      && !csrfField && !(record.reqHeaders || []).some((h) => keyMatches('csrf', String(h?.[0] ?? '')))) {
    hits.push({ rule: 'csrf', place, values: [], marks: [], info: {} });
  }

  // 주소에 실린 세션 값: 경로의 ;jsessionid= 와 쿼리의 토큰 이름. 주소는 로그와 Referer 에 남는다
  const carried = record.url.length <= 8192 ? detectText(record.url).filter((d) => d.group === 'token' && !(d.key && keyMatches('csrf', d.key))) : [];
  if (carried.length) {
    hits.push({ rule: 'session-url', place, values: carried.map((d) => ['token', d.value]),
      marks: carried.map((d) => ({ part: 'req.url', start: d.start, end: d.end, label: d.key || d.kind })), info: {} });
  }
  return hits;
}

// 내보내기와 가져오기: 모은 것을 JSON 파일 하나로 내고, 다시 읽는다(설계서 8.7절). 순수.
// 파일에는 형식 번호, 요청(원문 그대로), 발견과 판정, 내 규칙, Crawl 기록이 든다. 가리지 않는다.
// 주소에서 나오는 칸(host, path, template)과 탐지 결과(hits)는 싣지 않고, 읽을 때 다시 셈한다.
import { splitUrl, addressTemplate } from './url.js';
import { decodeBody, base64ToBytes } from './charset.js';
import { looksBinary } from './http.js';
import { normalizeRules } from '../detect/custom.js';

const FORMAT = 'devtools-pp';
const VERSION = 1;
const KEPT = ['id', 'by', 'time', 'ms', 'method', 'url', 'page', 'reqHeaders', 'reqBody', 'reqMime', 'resHeaders', 'status', 'statusText', 'httpVersion',
  'error', 'notSent', 'mime', 'type', 'size', 'body', 'bodyState', 'initiator', 'note', 'replayOf'];
const BODY_STATES = new Set(['text', 'none', 'binary', 'too-big', 'missing']);
const two = (n) => String(n).padStart(2, '0');

// 파일 이름: devtools-pp-<호스트>-YYYYMMDD-HHMM.json
export function exportName(page, now = new Date()) {
  const host = splitUrl(page)?.host?.replace(/[^\w.-]/g, '_') || '';
  return `devtools-pp-${host ? `${host}-` : ''}${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}.json`;
}

// findings 는 createFindings().list() 가 준 것, verdictOf(key) 는 'tp'·'fp'·'na'·''. only 는 낼 기록 번호의 집합(없으면 전부).
export function exportFile({ records, findings, verdictOf = () => '', customRules = [], crawlLines = [], scope = '', page = '', extensionVersion = '', now = new Date(), only = null }) {
  const picked = only ? records.filter((r) => only.has(r.id)) : records;
  const ids = new Set(picked.map((r) => r.id));
  const found = [];
  for (const group of findings?.groups || []) {
    for (const f of group.findings) {
      const requests = f.records.filter((id) => ids.has(id));
      if (only && !requests.length) continue;
      found.push({ key: f.key, rule: f.rule, kind: f.kind, group: f.group, title: f.title, place: f.place, verdict: verdictOf(f.key) || '', tag: f.tag?.text || '', values: f.values, requests });
    }
  }
  return {
    format: FORMAT, version: VERSION, exportedAt: now.toISOString(), extensionVersion, scope, page,
    requests: picked.map((r) => { const out = {}; for (const name of KEPT) if (r[name] !== undefined) out[name] = r[name]; return out; }),
    findings: found,
    customRules,
    crawlLog: crawlLines,
  };
}

const pairsOf = (headers) => (Array.isArray(headers)
  ? headers.filter((h) => Array.isArray(h) ? h.length >= 2 : h && typeof h === 'object').map((h) => (Array.isArray(h) ? [String(h[0]), String(h[1] ?? '')] : [String(h.name), String(h.value ?? '')]))
  : Object.entries(headers && typeof headers === 'object' ? headers : {}).map(([name, value]) => [name, String(value ?? '')]));
const textOrNull = (value) => (typeof value === 'string' && value !== '' ? value : null);

// 파일의 요청 하나를 기록으로 채운다. 웹 주소가 아니면 null.
function complete(saved, seen) {
  if (!saved || typeof saved !== 'object' || typeof saved.url !== 'string') return null;
  const u = splitUrl(saved.url);
  if (!u) return null;
  const method = String(saved.method || 'GET').toUpperCase();
  const body = textOrNull(saved.body);
  let id = Number.isInteger(saved.id) && saved.id > 0 && !seen.has(saved.id) ? saved.id : null;      // 겹치거나 없는 번호는 새로 매긴다
  if (id) seen.add(id);
  let bodyState = BODY_STATES.has(saved.bodyState) ? saved.bodyState : (body ? 'text' : saved.bodyState === 'pending' ? 'missing' : 'none');
  if (bodyState === 'text' && !body) bodyState = 'none';
  return {
    id, by: String(saved.by || 'you'), time: saved.time || null, ms: typeof saved.ms === 'number' ? saved.ms : null,
    method, url: saved.url, host: u.host, path: u.pathname + u.search, template: addressTemplate(method, saved.url), page: String(saved.page || ''),
    reqHeaders: pairsOf(saved.reqHeaders), resHeaders: pairsOf(saved.resHeaders), reqBody: textOrNull(saved.reqBody), reqMime: String(saved.reqMime || ''),
    status: Number(saved.status) || 0, statusText: String(saved.statusText || ''), httpVersion: String(saved.httpVersion || 'HTTP/1.1'),
    error: String(saved.error || ''), notSent: !!saved.notSent, mime: String(saved.mime || '').split(';')[0].trim().toLowerCase(), type: String(saved.type || 'other').toLowerCase(),
    size: Math.max(Number(saved.size) || 0, 0), body: bodyState === 'text' ? body : null, bodyState,
    initiator: Array.isArray(saved.initiator) ? saved.initiator.filter((f) => f && typeof f === 'object' && typeof f.url === 'string') : [],
    note: String(saved.note || ''), hits: [], imported: true,
    ...(Number.isInteger(saved.replayOf) ? { replayOf: saved.replayOf } : {}),
  };
}

// 예전 형식(0.19 까지)의 항목 → 새 형식의 요청
function fromOld(item) {
  const q = item?.request;
  if (!q || typeof q !== 'object') return null;
  const post = item.requestPostData;
  let body = null;
  if (typeof item.responseBody === 'string' && item.responseBody) {
    if (item.responseBase64) {
      const bytes = base64ToBytes(item.responseBody);
      const type = pairsOf(item.responseHeaders).find(([name]) => name.toLowerCase() === 'content-type')?.[1] || '';
      body = bytes ? decodeBody(bytes, type) : null;
    } else body = item.responseBody;
    if (body && looksBinary(body)) body = null;
  }
  return {
    method: q.method, url: q.url, status: q.status, statusText: q.statusText, mime: q.mimeType, type: q.type, size: q.size,
    ms: typeof q.time === 'number' && q.time >= 0 ? Math.round(q.time) : null, time: q.startedDateTime || null,
    reqHeaders: item.requestHeaders, resHeaders: item.responseHeaders,
    reqBody: typeof post === 'string' ? post : post?.text, reqMime: typeof post === 'object' && post ? post.mimeType : '',
    body, note: item.userNote || '',
  };
}

// 파일의 글을 읽는다. → { error, kind: 'new' | 'old', scope, records, verdicts: [[열쇠, 'tp'|'fp'|'na']], customRules, crawlLines }
// error 는 ''(읽었다), 'json'(JSON 이 아니다), 'format'(이 도구의 파일이 아니다), 'version'(더 새 형식이다).
export function importFile(text) {
  const out = { error: '', kind: 'new', scope: '', records: [], verdicts: [], customRules: [], crawlLines: [] };
  let file;
  try { file = JSON.parse(text); } catch { return { ...out, error: 'json' }; }
  if (!file || typeof file !== 'object') return { ...out, error: 'format' };
  let saved;
  if (file.format === FORMAT) {
    if (!(file.version <= VERSION)) return { ...out, error: 'version' };
    saved = Array.isArray(file.requests) ? file.requests : [];
    for (const f of Array.isArray(file.findings) ? file.findings : []) {
      if (f && typeof f.key === 'string' && (f.verdict === 'tp' || f.verdict === 'fp' || f.verdict === 'na')) out.verdicts.push([f.key, f.verdict]);
    }
    out.customRules = normalizeRules(file.customRules);
    out.crawlLines = Array.isArray(file.crawlLog) ? file.crawlLog.filter((line) => typeof line === 'string') : [];
  } else if (Array.isArray(file.items)) {
    out.kind = 'old';
    saved = file.items.map(fromOld);
  } else return { ...out, error: 'format' };
  out.scope = typeof file.scope === 'string' ? file.scope : '';
  const seen = new Set();
  for (const one of saved) {
    const record = complete(one, seen);
    if (record) out.records.push(record);
  }
  return out;
}

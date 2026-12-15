// HTTP 도우미: 헤더 찾기, 본문의 종류 가르기, Set-Cookie 나누기, 요청·응답의 원문 조립.
// 헤더는 [[이름, 값], …] 이고 받은 차례와 겹침을 그대로 둔다. 순수 함수만 둔다.

export function headerValues(headers, name) {
  const want = String(name).toLowerCase();
  const out = [];
  for (const pair of headers || []) {
    if (pair && String(pair[0]).toLowerCase() === want) out.push(String(pair[1] ?? ''));
  }
  return out;
}

export function headerValue(headers, name) {
  const all = headerValues(headers, name);
  return all.length ? all[0] : null;
}

// Content-Type 의 유형만(매개변수를 떼고 소문자로).
export function mediaType(headers) {
  return bareType(headerValue(headers, 'content-type'));
}

function bareType(mime) {
  return String(mime || '').split(';')[0].trim().toLowerCase();
}

const TEXT_MARKS = ['json', 'xml', 'javascript', 'ecmascript', 'x-www-form-urlencoded', 'graphql'];
const TEXT_TYPES = new Set(['document', 'script', 'stylesheet', 'xhr', 'fetch']);
const NOT_TEXT_TYPES = new Set(['font', 'image', 'media']);

// 받고 보니 글이 아닌 본문인가(유형은 글인데 내용은 바이너리). 앞부분에서 깨진 글자와 제어 문자의 비율을 본다.
export function looksBinary(text) {
  const head = String(text ?? '').slice(0, 4096);
  if (!head) return false;
  let bad = 0;
  for (let i = 0; i < head.length; i++) {
    const c = head.charCodeAt(i);
    if (c === 0xfffd || c === 0x7f || (c < 0x20 && c !== 9 && c !== 10 && c !== 13 && c !== 12)) bad++;
  }
  return bad / head.length > 0.1;
}

// 글로 보고 탐지할 본문인가. mime 은 응답의 유형, type 은 HAR 의 _resourceType.
export function textLike(mime, type) {
  const m = bareType(mime);
  // 브라우저가 글꼴·그림·미디어로 쓴 응답은 서버가 유형을 text/html 로 잘못 적었어도 글이 아니다
  if (NOT_TEXT_TYPES.has(String(type || '').toLowerCase())) return false;
  if (/^(image|font|video|audio)\//.test(m)) return false;
  if (m.startsWith('text/')) return true;
  if (TEXT_MARKS.some((mark) => m.includes(mark))) return true;
  if (!m || m === 'x-unknown') return TEXT_TYPES.has(String(type || '').toLowerCase());
  return false;
}

// Set-Cookie 값 하나(또는 줄바꿈·쉼표로 합쳐 온 여럿)를 쿠키별로 나눈다.
// 쉼표는 뒤에 '이름=' 이 올 때만 경계다(Expires 의 날짜에 쉼표가 있다).
export function parseSetCookies(value) {
  const out = [];
  for (const line of String(value ?? '').split('\n')) {
    for (const one of line.split(/,(?=\s*[^=;,\s]+=)/)) {
      const parts = one.split(';').map((p) => p.trim());
      const eq = parts[0].indexOf('=');
      if (eq <= 0) continue;
      out.push({ name: parts[0].slice(0, eq).trim(), value: parts[0].slice(eq + 1).trim(), attrs: parts.slice(1).filter(Boolean) });
    }
  }
  return out;
}

export function formatBytes(n) {
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(1)} MB`;
}

// 헤더 줄을 쌓으며 자리를 적는다. 값에 줄바꿈이 있으면(합쳐 온 Set-Cookie) 줄을 나눈다.
// 가짜 헤더(':' 로 시작)는 원문에 넣지 않고 자리만 비워 둔다.
function addHeaders(lines, at, headers) {
  const spots = [];
  let pos = at;
  for (const pair of headers || []) {
    const name = String(pair?.[0] ?? '');
    const value = String(pair?.[1] ?? '');
    if (!name || name.startsWith(':')) { spots.push(null); continue; }
    const spot = { name: null, value: null, pieces: [] };
    let from = 0;
    for (const piece of value.split('\n')) {
      const line = `${name}: ${piece}`;
      const textAt = pos + name.length + 2;
      if (!spot.name) spot.name = [pos, pos + name.length];
      spot.pieces.push([from, textAt, piece.length]);
      spot.value = [spot.value ? spot.value[0] : textAt, textAt + piece.length];
      lines.push(line);
      pos += line.length + 1;
      from += piece.length + 1;
    }
    spots.push(spot);
  }
  return spots;
}

// 값 안의 범위를 원문의 범위로. 범위가 없으면 값 전체.
function headerRange(spot, mark) {
  if (!spot) return null;
  if (typeof mark.start !== 'number' || typeof mark.end !== 'number') return spot.value.slice();
  for (const [from, textAt, len] of spot.pieces) {
    if (mark.start >= from && mark.start <= from + len) {
      return [textAt + (mark.start - from), textAt + Math.min(mark.end - from, len)];
    }
  }
  return null;
}

function finish(lines, headers, body, parts) {
  const head = lines.join('\n');
  const hasBody = typeof body === 'string' && body !== '';
  const text = hasBody ? `${head}\n\n${body}` : head;
  const bodyStart = hasBody ? head.length + 2 : text.length;
  return {
    text,
    bodyStart,
    headers,
    offsetOf(mark) {
      if (!mark) return null;
      if (mark.part === parts.body) {
        if (!hasBody) return null;
        return [Math.min(bodyStart + mark.start, text.length), Math.min(bodyStart + mark.end, text.length)];
      }
      if (mark.part === parts.header) return headerRange(headers[mark.index], mark);
      if (parts.url && mark.part === 'req.url') return parts.url(mark);
      return null;
    },
  };
}

const EMPTY = { text: '', bodyStart: 0, headers: [], offsetOf: () => null };

// 요청의 원문. 시작 줄에는 경로와 쿼리만 적고 Host 헤더가 없으면 넣는다.
export function rawRequest(record) {
  if (!record) return EMPTY;
  const url = String(record.url ?? '');
  const scheme = url.indexOf('://');
  const slash = scheme < 0 ? -1 : url.indexOf('/', scheme + 3);
  const hostEnd = slash < 0 ? url.length : slash;
  const target = slash < 0 ? '/' : url.slice(slash).split('#')[0];
  const method = String(record.method || 'GET');
  const lines = [`${method} ${target} ${record.httpVersion || 'HTTP/1.1'}`];
  let at = lines[0].length + 1;
  const hasHost = (record.reqHeaders || []).some((h) => String(h?.[0]).toLowerCase() === 'host');
  if (!hasHost && scheme >= 0) {
    const line = `Host: ${url.slice(scheme + 3, hostEnd).replace(/^[^@/]*@/, '')}`;
    lines.push(line);
    at += line.length + 1;
  }
  const headers = addHeaders(lines, at, record.reqHeaders);
  const targetAt = method.length + 1;
  return finish(lines, headers, record.reqBody, {
    body: 'req.body',
    header: 'req.header',
    // 주소 전체에서의 범위를 시작 줄 안의 범위로. 호스트 쪽을 짚은 것은 옮기지 못한다.
    url(mark) {
      if (slash < 0 || mark.start < slash || mark.end > slash + target.length) return null;
      return [targetAt + (mark.start - slash), targetAt + (mark.end - slash)];
    },
  });
}

// 응답의 원문. 서버에 닿지 않은 요청은 응답이 없다.
export function rawResponse(record) {
  if (!record || record.notSent) return EMPTY;
  const noHeaders = !(record.resHeaders || []).length;
  if (!record.status && noHeaders && typeof record.body !== 'string') return EMPTY;
  const lines = [`${record.httpVersion || 'HTTP/1.1'} ${record.status ?? ''} ${record.statusText || ''}`.trim()];
  const headers = addHeaders(lines, lines[0].length + 1, record.resHeaders);
  return finish(lines, headers, record.body, { body: 'res.body', header: 'res.header' });
}

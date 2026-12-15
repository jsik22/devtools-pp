// 원문 읽기: 사람이 고친 요청·응답의 글을 시작 줄, 헤더, 본문으로 나눈다. 순수.
// lib/http.js 의 rawRequest·rawResponse 가 만든 글을 다시 읽으면 같은 것이 나온다. 읽을 수 없으면 null.

const VERSION = /^HTTP\/\d(?:\.\d)?$/i;

// 글을 머리 줄들과 본문으로 나눈다. 첫 빈 줄이 경계다.
function split(text) {
  const normal = String(text ?? '').replace(/\r\n/g, '\n');
  const cut = normal.indexOf('\n\n');
  const head = cut < 0 ? normal : normal.slice(0, cut);
  const body = cut < 0 ? '' : normal.slice(cut + 2);
  return { lines: head.split('\n'), body };
}

// 'Name: value' 줄들. 콜론이 없거나 이름이 빈 줄이 있으면 null.
function headersOf(lines) {
  const out = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    const colon = line.indexOf(':');
    const name = colon < 0 ? '' : line.slice(0, colon).trim();
    if (!name || /\s/.test(name)) return null;
    out.push([name, line.slice(colon + 1).trim()]);
  }
  return out;
}

// → { method, target, version, headers: [[name, value]], body }. target 은 경로(와 쿼리)나 주소 전체다.
export function parseRawRequest(text) {
  const { lines, body } = split(text);
  const first = lines[0].trim();
  const space = first.indexOf(' ');
  if (space <= 0) return null;
  const method = first.slice(0, space);
  let target = first.slice(space + 1).trim();
  let version = 'HTTP/1.1';
  const last = target.lastIndexOf(' ');
  if (last > 0 && VERSION.test(target.slice(last + 1))) { version = target.slice(last + 1).toUpperCase(); target = target.slice(0, last).trim(); }
  if (!/^[A-Za-z]+$/.test(method) || !(target.startsWith('/') || /^https?:\/\//i.test(target))) return null;
  const headers = headersOf(lines.slice(1));
  if (!headers) return null;
  return { method: method.toUpperCase(), target, version, headers, body };
}

// → { version, status, statusText, headers, body }
export function parseRawResponse(text) {
  const { lines, body } = split(text);
  const m = /^(HTTP\/\d(?:\.\d)?)\s+(\d{3})(?:\s+(.*))?$/i.exec(lines[0].trim());
  if (!m) return null;
  const status = Number(m[2]);
  if (status < 100) return null;
  const headers = headersOf(lines.slice(1));
  if (!headers) return null;
  return { version: m[1].toUpperCase(), status, statusText: (m[3] || '').trim(), headers, body };
}

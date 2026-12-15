// Scope: 호스트와 경로의 무늬를 쉼표로 여럿 적는다. 비우면 전부다.
// 호스트는 통째로 같거나 점으로 이어진 뒤쪽이 같아야 맞는다. Crawl 이 이 범위를 믿고 누른다.
import { splitUrl } from './url.js';

const DEFAULT_PORT = { http: '80', https: '443', ws: '80', wss: '443' };

function escapeRe(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// 별표만 뜻이 있는 무늬를 정규식 조각으로 바꾼다.
function wild(text) {
  return text.split('*').map(escapeRe).join('.*');
}

function compile(pattern) {
  let text = pattern.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');   // 붙여 넣은 주소의 scheme 은 버린다
  const slash = text.indexOf('/');
  const hostPart = (slash < 0 ? text : text.slice(0, slash)).toLowerCase();
  const pathPart = slash < 0 ? '' : text.slice(slash);
  const m = /^(.*?)(?::(\d+))?$/.exec(hostPart);
  const name = m[1];
  const port = m[2] || '';
  if (!name) return null;

  const hostRe = name.includes('*')
    ? new RegExp(`^${wild(name)}$`)
    : new RegExp(`^(?:.*\\.)?${escapeRe(name)}$`);

  let pathRe = null;
  if (pathPart && pathPart !== '/') {
    const open = pathPart.endsWith('*') || pathPart.endsWith('/');
    pathRe = new RegExp(`^${wild(pathPart)}${open ? '' : '(?=$|/)'}`);
  }
  return { hostRe, port, pathRe };
}

export function parseScope(input) {
  const text = String(input ?? '');
  const patterns = text.split(',').map((p) => p.trim()).filter(Boolean).map(compile).filter(Boolean);
  const empty = text.split(',').every((p) => !p.trim());
  return {
    input: text,
    empty,
    test(url) {
      const u = splitUrl(url);
      if (!u) return false;
      if (empty) return true;
      const port = u.port || DEFAULT_PORT[u.scheme];
      return patterns.some((p) => p.hostRe.test(u.hostname)
        && (!p.port || p.port === port)
        && (!p.pathRe || p.pathRe.test(u.pathname)));
    },
  };
}

// 지금 화면의 호스트로 범위를 만든다(Crawl 이 빈 Scope 를 채울 때).
export function hostScope(url) {
  const u = splitUrl(url);
  return u ? u.host : '';
}

// 범위에 호스트를 더한다. 이미 들어 있으면 그대로 둔다.
export function addToScope(input, host) {
  const text = String(input ?? '').trim();
  if (!text) return host;
  if (parseScope(text).test(`http://${host}/`) || parseScope(text).test(`https://${host}/`)) return text;
  return `${text}, ${host}`;
}

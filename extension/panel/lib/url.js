// 주소를 나누고, 식별자 꼴 조각을 자리 표시로 바꿔 "주소 틀"을 만든다.
// 순수 함수만 둔다(chrome 과 DOM 을 부르지 않는다).

const WEB = new Set(['http:', 'https:', 'ws:', 'wss:']);

// 웹 주소가 아니거나 깨진 주소면 null. host 는 소문자이고 기본 포트는 빠져 있다.
export function splitUrl(url) {
  if (typeof url !== 'string' || !url) return null;
  let u;
  try { u = new URL(url); } catch { return null; }
  if (!WEB.has(u.protocol) || !u.hostname) return null;
  return {
    scheme: u.protocol.slice(0, -1),
    host: u.host,
    hostname: u.hostname,
    port: u.port,
    pathname: u.pathname,
    search: u.search,
    hash: u.hash,
  };
}

const NUM = /^\d+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX = /^[0-9a-f]{16,}$/i;
const EGOV = /^[A-Z][A-Z_]{2,15}_\d{6,}$/;          // 전자정부 프레임워크의 순번(BBSMSTR_000000000001)
const DATE = /^\d{4}[-._]\d{1,2}(?:[-._]\d{1,2})?$/;
const TOKEN = /^[A-Za-z0-9_-]{20,}$/;

// 경로 조각이나 값이 식별자 꼴인가: 숫자, UUID, 긴 16진수, 순번, 날짜, 숫자가 섞인 긴 토큰.
export function isId(segment) {
  if (typeof segment !== 'string' || !segment) return false;
  if (NUM.test(segment) || UUID.test(segment) || HEX.test(segment) || EGOV.test(segment) || DATE.test(segment)) return true;
  return TOKEN.test(segment) && (segment.match(/\d/g) || []).length >= 2;
}

const JSESSION = /;jsessionid=[^/?#;]*/gi;

// '/api/order/20411' → '/api/order/{n}'. 숫자는 {n}, 그 밖의 식별자는 {id}.
export function pathTemplate(pathname) {
  const path = String(pathname || '').replace(JSESSION, '');
  if (!path || path === '/') return '/';
  return path.split('/').map((seg) => (NUM.test(seg) ? '{n}' : isId(seg) ? '{id}' : seg)).join('/');
}

// 'GET portal.example.com /api/order/{n}'. 쿼리와 조각은 버린다.
export function addressTemplate(method, url) {
  const m = String(method ?? '').toUpperCase() || '?';
  const u = splitUrl(url);
  if (!u) return `${m} - ${String(url)}`;
  return `${m} ${u.host} ${pathTemplate(u.pathname)}`;
}

// 쿼리, 조각, 세션 조각을 뗀 주소. 같은 화면인지 견줄 때 쓴다.
export function bare(url) {
  const u = splitUrl(url);
  if (!u) return String(url);
  return `${u.scheme}://${u.host}${u.pathname.replace(JSESSION, '')}`;
}

const SECOND = new Set(['co', 'or', 'go', 'ac', 'ne', 're', 'pe', 'com', 'net', 'org', 'gov', 'edu']);

// 호스트가 속한 사이트(등록 도메인의 근사). 공개 접미사 목록을 싣지 않으려고
// 국가 코드 아래의 흔한 둘째 마디만 따로 본다. IP 와 마디 하나짜리 이름은 통째로 본다.
function siteOf(host) {
  let name = String(host || '').toLowerCase();
  if (name.startsWith('[')) return name.slice(0, name.indexOf(']') + 1);
  name = name.replace(/:\d+$/, '');
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(name)) return name;
  const labels = name.split('.');
  if (labels.length <= 2) return name;
  const n = labels[labels.length - 1].length === 2 && SECOND.has(labels[labels.length - 2]) ? 3 : 2;
  return labels.slice(-n).join('.');
}

export function sameSite(hostA, hostB) {
  const a = siteOf(hostA);
  return a !== '' && a === siteOf(hostB);
}

// 화면과 요청의 모양. 같은 종류면 같은 글이 나온다(/notice/view?id=3 과 ?id=12). 순수.
import { splitUrl, pathTemplate, isId } from '../lib/url.js';
import { WORDS, normKey } from '../lib/words.js';
import { unquote } from '../detect/pairs.js';

const KIND = new Set([...WORDS.dispatch_params, ...WORDS.kind_params]);
const JSESSION = /;jsessionid=[^/?#;]*/gi;
const DEEP = 20;        // 경로의 마디가 이보다 많거나
const REPEATS = 3;      // 같은 마디가 이만큼 들었으면 끝없이 깊어지는 주소로 본다

// 조각이 길 노릇을 하면(#/orders, #!/orders) 그대로, 아니면 빈 글.
function route(hash) {
  const fragment = String(hash || '').replace(/^#/, '');
  return fragment.startsWith('/') || fragment.startsWith('!/') ? fragment : '';
}

// 쿼리의 이름들. 종류를 가르는 매개변수(menuNo, bbsId, method)는 값까지 적는다. valued 는 값까지 적을 이름의 모음이다.
export function queryNames(search, valued = KIND) {
  const names = new Set();
  for (const pair of String(search || '').replace(/^\?/, '').split('&')) {
    if (!pair) continue;
    const eq = pair.indexOf('=');
    const name = unquote(eq < 0 ? pair : pair.slice(0, eq), true);
    names.add(valued.has(normKey(name)) ? `${name}=${eq < 0 ? '' : unquote(pair.slice(eq + 1), true)}` : name);
  }
  return [...names].sort();
}

// 화면의 모양: '호스트 /경로틀?이름&이름#길'. 경로의 숫자·식별자·날짜 마디는 자리 표시로 바뀐다.
export function pageShape(url) {
  const u = splitUrl(url);
  if (!u) return String(url);
  const names = queryNames(u.search);
  const way = route(u.hash);
  return `${u.host} ${pathTemplate(u.pathname)}${names.length ? `?${names.join('&')}` : ''}${way ? `#${way}` : ''}`;
}

// 요청의 모양. 화면의 모양을 보는 눈으로 보되 메서드를 가른다.
export function requestShape(method, url) {
  return `${String(method || '').toUpperCase()} ${pageShape(url)}`;
}

// 갈 곳을 셀 때 쓰는 모양. 날짜마다 화면이 있는 달력은 "다음 날" 링크로 끝없이 이어지므로 날짜 꼴의 마디를
// 하나로 묶어야 하는데, 경로 틀이 이미 날짜 꼴을 자리 표시로 바꾸므로 화면의 모양과 같다.
export function crawlShape(url) {
  return pageShape(url);
}

// 끝없이 깊어지는 주소의 경로인가. 같은 마디가 세 번 들었거나(/sub/sub/sub/) 마디가 스무 개를 넘는다.
// 없는 주소에도 같은 화면을 주는 사이트에서는 상대 링크 하나가 이런 주소를 끝없이 만든다.
// 식별자 꼴의 마디(/board/1/1/1)는 되풀이로 세지 않는다.
export function looping(pathname) {
  const segs = String(pathname || '').split('/').filter(Boolean);
  if (segs.length > DEEP) return true;
  const counts = new Map();
  for (const seg of segs) {
    if (isId(seg)) continue;
    counts.set(seg, (counts.get(seg) || 0) + 1);
    if (counts.get(seg) >= REPEATS) return true;
  }
  return false;
}

// 견줄 주소. 조각(길 노릇을 하는 것은 빼고)과 jsessionid 만 다른 주소는 같은 화면이다.
export function screenKey(url) {
  const u = splitUrl(url);
  if (!u) return String(url);
  const way = route(u.hash);
  return `${u.scheme}://${u.host}${u.pathname.replace(JSESSION, '')}${u.search}${way ? `#${way}` : ''}`;
}

export function sameScreen(urlA, urlB) {
  return screenKey(urlA) === screenKey(urlB);
}

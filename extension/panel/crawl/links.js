// 스크립트와 HTML 의 글에서 주소 꼴의 글을 뽑는다. 글만 본다. 요청은 하지 않고, Crawl 도 이 주소를 열지 않는다
// (링크의 글이 없어 로그아웃·탈퇴 꼴인지 가릴 수 없다. 설계서 8.3절).
// 스크립트를 토큰으로 쪼개지 않는다. "따옴표, / 로 시작하는 공백 없는 글, 같은 따옴표"를 자리마다 찾는다(apix 의 extract 와 같은 방식).
import { WORDS } from '../lib/words.js';
import { splitUrl, addressTemplate } from '../lib/url.js';

// 앞을 내다보기만 한다. 닫는 따옴표를 여는 것으로 잘못 짚어도 다음 자리에서 다시 본다
const QUOTED = /(?=(["'`])(\/[^\s"'`<>|^\\*]{1,300})\1)/g;
const TPL_VAR = /\$\{[^{}]*\}/g;
const SHAPED = /^((?:\/[0-9A-Za-z가-힣_.~%@:-]+)+\/?)(?:[?#].*)?$/;
const SKIP = new Set(WORDS.skip_ext);
const PAGE = new Set(WORDS.page_ext);
const MAX_FOUND = 5000;

function extOf(path) {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot < 0 ? '' : name.slice(dot + 1).toLowerCase();
}

// text 에 적힌 주소들. 적힌 차례대로, 같은 것은 한 번만. 쿼리와 조각은 뗀다. 템플릿의 변수 자리(${…})는 숫자 자리로 본다.
// kind: 화면을 내주는 확장자(.do, .jsp …)면 page, 아니면 api.
export function extractAddresses(text, baseUrl) {
  const base = splitUrl(baseUrl);
  if (!base || typeof text !== 'string') return [];
  const code = text.includes('\\/') ? text.replaceAll('\\/', '/') : text;      // JSON 에 박힌 글은 빗금을 이렇게 적는다
  const origin = `${base.scheme}://${base.host}`;
  const found = new Map();
  let done = 0;
  for (const m of code.matchAll(QUOTED)) {
    if (m.index < done) continue;
    done = m.index + m[2].length + 2;
    const shaped = SHAPED.exec(m[2].replace(TPL_VAR, '0'));
    if (!shaped) continue;
    const path = shaped[1];
    if (path.split('/').some((seg) => seg === '.' || seg === '..')) continue;
    const ext = extOf(path);
    if (SKIP.has(ext)) continue;
    const url = origin + path;
    if (!found.has(url)) found.set(url, { url, kind: PAGE.has(ext) ? 'page' : 'api' });
  }
  return [...found.values()];
}

const sansMethod = (template) => template.slice(template.indexOf(' ') + 1);

// 찾은 주소 가운데 한 번도 불리지 않은 것. 메서드는 보지 않고 호스트와 경로 틀로 견준다.
// template 은 나무에 올릴 자리다(메서드는 모르므로 GET 으로 적는다).
export function uncalled(found, records) {
  const called = new Set();
  for (const r of records) called.add(sansMethod(r.template));
  const out = new Map();
  for (const a of found) {
    const template = addressTemplate('GET', a.url);
    if (!called.has(sansMethod(template)) && !out.has(template)) out.set(template, { template, kind: a.kind });
  }
  return [...out.values()];
}

// 캡처한 스크립트와 HTML 응답을 기록마다 한 번 훑어, 찾은 주소를 모아 둔다.
export function createLinks() {
  const scanned = new Set();     // 훑은 기록의 번호
  const found = new Map();       // 주소 → { url, kind }
  return {
    // 훑었으면 true.
    scan(record) {
      if (record.bodyState !== 'text' || typeof record.body !== 'string' || scanned.has(record.id)) return false;
      if (!(record.type === 'script' || record.type === 'document' || /javascript|html/.test(record.mime || ''))) return false;
      scanned.add(record.id);
      for (const a of extractAddresses(record.body, record.url)) {
        if (found.size >= MAX_FOUND) break;
        if (!found.has(a.url)) found.set(a.url, a);
      }
      return true;
    },
    found: () => [...found.values()],
    clear() { scanned.clear(); found.clear(); },
  };
}

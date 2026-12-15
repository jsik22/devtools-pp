// 시험용 가짜 사이트. 화면과 요소를 적은 표대로 답하는 가짜 탭(createTab 의 모양)을 만든다.
//
// 화면은 경로('/menu/list')나 이름('둘째 탭')으로 적는다. 값은 요소의 목록이거나 { items, ... } 다.
//   password: 보이는 비밀번호 칸이 있다          readThrows: 읽을 때 스크립트가 실패한다
//   error: 열 때의 오류 글(목록이면 열 때마다 하나씩)  status: 화면 자신의 응답 상태
//   slow: 열리면서 긴 연결을 건다(목록이면 열 때마다 하나씩)   widget: 열리면서 부르는 것의 응답 상태
//   posts: 열리면서 보내는 쓰기(['POST /api/x'])   lands: 열면 넘어가 있는 주소(목록이면 열 때마다 하나씩)
// 요소(btn)에 적는 것:
//   goes: 누르면 넘어가는 경로(form: true 면 폼을 보내서 간다)   shows: 주소는 그대로 두고 그 이름의 화면으로 바뀐다
//   posts: 누르면 보내는 쓰기. 허락(site.allow)이 없으면 막히고 물을 것으로 쌓인다
//   stops: 누르면 묻지 않고 막히는 요청([['POST', 주소]])   sends: 서버로 나간 요청이 있다
//   slow: 누른 뒤의 요청에 답이 오지 않는다(주소를 적으면 그 주소의 요청)
//   answers: 누를 때 나가는 요청에 오는 응답 상태(as: 그 요청의 종류)   call: 가는 길에 부르는 POST 의 종류('XHR')
//   throws: 누르는 스크립트가 실패한다
export const U = 'https://h.io';
export const OUT = 'https://sso.other.net';
export const TIMEOUT = 'timed out';

export function btn(key, more = {}) {
  return { key, shape: more.shape || key, kind: 'click', label: more.label || '', danger: more.danger || more.label || '', href: '', password: false, form: null, ...more };
}
export function link(path, text = '') {
  return { key: `link ${path}`, shape: 'a', kind: 'link', label: text, href: path.startsWith('/') ? U + path : path, danger: text, password: false, form: null };
}

const REFUSALS = new Set([429, 502, 503, 504]);
const ANSWER_TYPES = new Set(['Document', 'XHR', 'Fetch']);
const full = (path) => (path.startsWith('/') ? U + path : path);
const next = (value) => (Array.isArray(value) ? (value.length > 1 ? value.shift() : value[0]) : value);

export function fakeSite(table, { clock = null, msPerOpen = 0 } = {}) {
  const pages = {};
  for (const [key, value] of Object.entries(table)) pages[full(key)] = Array.isArray(value) ? { items: value } : { items: [], ...value };
  const page = (key) => pages[key] || pages['*'] || { items: [] };
  let at = '';
  let view = '';
  const reqs = [];            // 나간 요청들: { method, url, type, blocked, status, late }
  const queue = [];           // 막혀서 물을 것
  const allowed = new Set();
  const site = { log: [], opens: [], pressed: [], rests: [], waited: [], patience: [], reachedList: [] };
  const short = (url) => (url.startsWith(U) ? url.slice(U.length) : url);

  function write(spec) {
    const [method, path] = spec.split(' ');
    const url = full(path);
    if (allowed.has(spec)) {
      site.reachedList.push(spec);
      reqs.push({ method, url, type: 'XHR', blocked: false, status: 200 });
    } else {
      reqs.push({ method, url, type: 'XHR', blocked: true });
      queue.push({ key: spec, method, url, body: '', mime: '', guess: { label: "can't tell", why: '' }, at: 0 });
    }
  }

  const tab = {
    async navigate(url, patienceMs) {
      site.opens.push(url);
      site.patience.push(patienceMs);
      site.log.push(`open ${short(url)}`);
      if (clock) clock.t += msPerOpen;
      const p = page(url);
      const error = next(p.error) || '';
      if (error !== TIMEOUT) reqs.push({ method: 'GET', url, type: 'Document', blocked: false, status: p.status || 200 });
      if (p.widget) reqs.push({ method: 'GET', url: `${U}/api/widget?id=7`, type: 'XHR', blocked: false, status: p.widget });
      if (error) return error;
      at = next(p.lands) || url;
      view = url;
      for (const spec of p.posts || []) write(spec);
      if (next(p.slow)) reqs.push({ method: 'GET', url: `${U}/api/poll?since=${site.opens.length}`, type: 'XHR', blocked: false, late: true });
      return '';
    },
    async url() { return at; },
    async read() {
      const p = page(view);
      if (p.readThrows) throw new Error('Execution context was destroyed');
      return { items: p.items, password: Boolean(p.password) };
    },
    async press(item) {
      const it = page(view).items.find((each) => each.key === item.key && each.kind !== 'link');
      if (!it) return 'gone';
      if (it.throws) throw new Error('Execution context was destroyed');
      site.pressed.push(it.key);
      site.log.push(`press ${it.key}`);
      for (const [method, url] of it.stops || []) reqs.push({ method, url, type: 'XHR', blocked: true });
      if (it.sends) reqs.push({ method: 'GET', url: `${U}/api/sent`, type: 'XHR', blocked: false, status: 200 });
      if (it.slow) reqs.push({ method: 'GET', url: it.slow === true ? `${U}/api/slow` : it.slow, type: 'XHR', blocked: false, late: true });
      if (it.answers) reqs.push({ method: 'POST', url: `${U}/api/list?page=2`, type: it.as || 'XHR', blocked: false, status: it.answers });
      for (const spec of it.posts || []) write(spec);
      if (it.goes) { at = full(it.goes); view = at; }
      if (it.shows) view = full(it.shows);
      if (it.form) reqs.push({ method: 'POST', url: at, type: 'Document', blocked: false, status: 200 });
      if (it.call) reqs.push({ method: 'POST', url: `${U}/api/stat`, type: it.call, blocked: false, status: 200 });
      return 'ok';
    },
    mark: () => reqs.length,
    async waitQuiet() { return true; },
    async waitAnswers(token, patienceMs, isHeld) {
      const late = reqs.slice(token).filter((r) => r.late && !isHeld?.(r.method, r.url)).map((r) => ({ method: r.method, url: r.url }));
      if (late.length) site.waited.push(late);
      return late;
    },
    sent: (token) => reqs.slice(token).some((r) => !r.blocked),
    requests: (token) => reqs.slice(token).map((r) => ({ method: r.method, url: r.url, type: r.type, blocked: r.blocked })),
    refused(token, inside) {
      const r = reqs.slice(token).find((x) => REFUSALS.has(x.status) && ANSWER_TYPES.has(x.type) && (!inside || inside(x.url)));
      return r ? { status: r.status, method: r.method, url: r.url } : null;
    },
    async rest(ms) { site.rests.push(ms); site.log.push('rest'); },
  };

  return Object.assign(site, {
    tab,
    url: full,
    takeBlocked: () => queue.splice(0),
    allow(items) { for (const item of items) allowed.add(item.key); },
    presses: (key) => site.pressed.filter((k) => k === key).length,
    reached: () => [...site.reachedList],
    opened: () => site.opens.map(short),
    steps: () => site.log.filter((line) => line !== 'rest'),
  });
}

// 로컬 시험 사이트. 만드는 쪽이 Crawl 과 Findings 를 확인하는 데만 쓴다.
// 여기에 나오는 이름·주민등록번호·전화번호는 모두 지어낸 것이다(검증 숫자만 맞췄다).
// GET 이 아닌 요청은 전부 적어 두어, 시험이 "서버에 닿은 쓰기"를 물을 수 있게 한다.
import http from 'node:http';

// 주민등록번호의 검증 숫자를 맞춘다(앞 12자리 → 13자리).
function rrn(front, back6) {
  const digits = (front + back6).split('').map(Number);
  const weights = [2, 3, 4, 5, 6, 7, 8, 9, 2, 3, 4, 5];
  const sum = digits.reduce((n, d, i) => n + d * weights[i], 0);
  return `${front}-${back6}${(11 - (sum % 11)) % 10}`;
}

const MEMBERS = [
  { memberNo: 1042, name: '홍길동', dept: '총무과', rrn: rrn('900101', '123456'), hp: '010-1234-5678', email: 'hong@corp.example' },
  { memberNo: 1043, name: '김철수', dept: '재무과', rrn: rrn('880215', '234567'), hp: '010-2345-6789', email: 'kim@corp.example' },
  { memberNo: 1044, name: '이영희', dept: '전산과', rrn: rrn('750630', '145678'), hp: '010-3456-7890', email: 'lee@corp.example' },
];

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const layout = (title, body) => `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${esc(title)}</title>
<link rel="stylesheet" href="/static/style.css"><script src="/static/app.js"></script></head><body>
<nav><a href="/">홈</a> <a href="/member/list">직원 목록</a> <a href="/board">게시판</a> <a href="/admin/stat">통계</a> <a href="/partner">협력사</a> <a href="/offline">오프라인</a> <a href="/logout">로그아웃</a></nav>
<h1>${esc(title)}</h1>${body}
<footer>대표전화 02-1234-5678 · help@corp.example</footer></body></html>`;

const PAGES = {
  '/': () => layout('포털', '<p>업무 포털 시험 화면</p><button id="ping">서버 시각</button><pre id="out"></pre>'
    + '<script>document.getElementById("ping").onclick=()=>fetch("/api/time").then(r=>r.json()).then(j=>{document.getElementById("out").textContent=j.now});</script>'),

  // 열리면 POST 로 조회해 표를 그린다. 화면에는 전화번호를 가려서 보이고 주민등록번호는 보이지 않는다.
  '/member/list': () => layout('직원 목록', '<table id="t"><tr><th>번호</th><th>이름</th><th>부서</th><th>연락처</th></tr></table>'
    + '<script>fetch("/api/member/list",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({page:1,size:20})})'
    + '.then(r=>r.json()).then(j=>{const t=document.getElementById("t");for(const m of j.list){const tr=t.insertRow();'
    + 'tr.style.cursor="pointer";for(const v of [m.memberNo,m.name,m.dept,m.hp.replace(/-\\d{4}-/,"-****-")]){tr.insertCell().textContent=v;}'
    + 'tr.onclick=()=>{location.href="/member/view?memberNo="+m.memberNo};}});</script>'),

  '/member/view': (q) => {
    const m = MEMBERS.find((x) => String(x.memberNo) === q.get('memberNo')) || MEMBERS[0];
    return layout('직원 정보', `<form method="post" action="/member/update"><input type="hidden" name="memberNo" value="${m.memberNo}">`
      + `<input type="hidden" name="role" value="USER"><input type="hidden" name="_csrf" value="${'a1b2c3d4'.repeat(4)}">`
      + `<p>이름 <input name="name" value="${esc(m.name)}"></p><p>부서 ${esc(m.dept)}</p><button type="submit">저장</button></form>`);
  },

  // 200 으로 내용을 다 준 뒤 스크립트로만 로그인 화면에 보낸다.
  '/admin/stat': () => layout('통계', `<script>if(!window.__admin){location.href="/login";}</script><form action="/admin/stat"><input type="text" name="q"><button>검색</button></form><table>${
    MEMBERS.map((m) => `<tr><td>${esc(m.name)}</td><td>${esc(m.dept)}</td><td>${m.memberNo * 37}</td></tr>`).join('').repeat(40)}</table>`),

  '/login': () => layout('로그인', '<form method="post" action="/login"><input name="id"><input type="password" name="pw"><button>로그인</button></form>'),

  '/board': () => layout('게시판', '<form method="post" action="/board/write"><input name="title" value="제목"><button id="write">글쓰기</button></form>'
    + '<form method="post" action="/board/popup" target="_blank"><button id="popup">새 창으로 보내기</button></form>'
    + '<button id="open" onclick="window.open(\'/board/notice\')">공지 새 창</button> <button id="alert" onclick="alert(\'안내입니다\')">안내</button>'
    + '<button id="del" onclick="fetch(\'/board/delete\',{method:\'POST\'})">삭제</button>'),

  '/board/notice': () => layout('공지', '<p>공지 내용</p>'),

  // 다른 사이트의 프레임이 열리자마자 제 서버로 POST 한다.
  '/partner': (q, other) => layout('협력사', `<iframe src="${other}/frame" width="300" height="80"></iframe>`),

  // 자기 서비스 워커가 요청을 대신 보내는 화면.
  '/offline': () => layout('오프라인', '<button id="sync">동기화</button>'
    + '<script>navigator.serviceWorker.register("/sw.js");document.getElementById("sync").onclick=()=>fetch("/api/offline/sync",{method:"POST",body:"{}"});</script>'),
};

const SW = 'self.addEventListener("install",()=>self.skipWaiting());self.addEventListener("activate",(e)=>e.waitUntil(clients.claim()));'
  + 'self.addEventListener("fetch",(e)=>e.respondWith(fetch(e.request)));';

function send(res, status, type, body, extra = {}) {
  const data = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
  res.writeHead(status, { 'Content-Type': type, 'Content-Length': data.length, Server: 'Apache/2.4.49 (Unix)', ...extra });
  res.end(data);
}

export function startSite() {
  const writes = [];
  const seen = [];     // 받은 모든 요청의 '메서드 경로'
  let otherUrl = '';
  // 다른 사이트(호스트 이름이 다르다). 프레임 화면 하나와, 받은 쓰기를 같은 목록에 적는 것이 전부다.
  const other = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    req.resume();
    req.on('end', () => {
      if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') writes.push({ method: req.method, path: `other:${url.pathname}`, body: '' });
      if (url.pathname === '/frame') return send(res, 200, 'text/html; charset=utf-8', '<!doctype html><p>partner</p><script>fetch("/track",{method:"POST",body:"v=1"})</script>');
      return send(res, 200, 'application/json', '{"ok":true}');
    });
  });
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    seen.push(`${req.method} ${url.pathname}`);
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString();
      if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') writes.push({ method: req.method, path: url.pathname, body });
      try { route(req, res, url, body); } catch (error) { send(res, 500, 'text/plain', String(error && error.stack)); }
    });
  });

  function route(req, res, url, body) {
    const p = url.pathname;
    // 받은 것을 그대로 돌려준다(Replay 와 Intercept 가 고친 것이 서버에 닿았는지 본다)
    if (p === '/api/echo') {
      const h = req.headers;
      return send(res, 200, 'application/json', JSON.stringify({ method: req.method, query: url.search, cookie: h.cookie || '', origin: h.origin || '', referer: h.referer || '',
        ua: h['user-agent'] || '', xtest: h['x-test'] || '', body }));
    }
    const order = /^\/api\/order\/(\d+)$/.exec(p);
    if (order && req.method === 'GET') {
      const n = Number(order[1]);
      if (n > 100) return send(res, 404, 'application/json', JSON.stringify({ error: 'no such order' }));
      return send(res, 200, 'application/json', JSON.stringify({ id: n, owner: n === 1 ? 'hong' : 'kim', total: n * 1000, items: ['pen', 'ink'] }));
    }
    if (p === '/static/app.js') return send(res, 200, 'application/javascript', 'var API_BASE = "/api"; // 개발 서버 10.20.30.40\n');
    if (p === '/static/style.css') return send(res, 200, 'text/css', 'body{font:14px sans-serif;margin:16px} nav a{margin-right:12px} td,th{border:1px solid #ccc;padding:2px 10px}');
    if (p === '/sw.js') return send(res, 200, 'application/javascript', SW);
    if (p === '/favicon.ico') return send(res, 204, 'image/x-icon', '');
    if (p === '/api/time') return send(res, 200, 'application/json', JSON.stringify({ now: '2026-12-14T10:00:00Z' }));
    if (p === '/api/member/list') return send(res, 200, 'application/json;charset=UTF-8', JSON.stringify({ total: MEMBERS.length, list: MEMBERS }));
    if (p === '/big') return send(res, 200, 'application/json', `[${'{"k":"v","n":12345},'.repeat(100000)}{"end":true}]`);
    if (p === '/xss') {
      const q = url.searchParams.get('q') || '';
      return send(res, 200, 'text/html; charset=utf-8', `<!doctype html><html><body><p>검색어: ${q}</p></body></html>`, { 'X-Echo': q.replace(/[\r\n]/g, ' ') });
    }
    if (p === '/euckr') {
      const head = Buffer.from('<!doctype html><html><head><meta charset="euc-kr"><title>euc-kr</title></head><body><p id="n">');
      const name = Buffer.from([0xC8, 0xAB, 0xB1, 0xE6, 0xB5, 0xBF]);   // 홍길동
      return send(res, 200, 'text/html; charset=EUC-KR', Buffer.concat([head, name, Buffer.from('</p></body></html>')]));
    }
    if (p === '/logout') return send(res, 200, 'text/html; charset=utf-8', layout('로그아웃', '<p>로그아웃되었습니다</p>'));
    const page = PAGES[p];
    if (page && (req.method === 'GET' || req.method === 'HEAD')) {
      const extra = p === '/' ? { 'Set-Cookie': 'JSESSIONID=8F3A61D0C21B4E7A9D10; Path=/' } : {};
      return send(res, 200, 'text/html; charset=utf-8', page(url.searchParams, otherUrl), extra);
    }
    if (req.method !== 'GET') return send(res, 200, 'application/json', JSON.stringify({ ok: true }));
    return send(res, 404, 'text/html; charset=utf-8', layout('없음', '<p>없는 화면입니다</p>'));
  }

  return new Promise((resolve) => {
    other.listen(0, '127.0.0.1', () => { otherUrl = `http://localhost:${other.address().port}`; });
    server.listen(0, '127.0.0.1', () => {
      resolve({
        url: `http://127.0.0.1:${server.address().port}`,
        writes: () => writes.slice(),
        seen: () => seen.slice(),
        reset: () => { writes.length = 0; seen.length = 0; },
        close: () => new Promise((done) => { other.closeAllConnections?.(); other.close(); server.closeAllConnections?.(); server.close(() => done()); }),
      });
    });
  });
}

// 손으로 띄울 때: node test/site/server.js
if (import.meta.url === `file://${process.argv[1]}`) {
  startSite().then((site) => console.log(`test site: ${site.url}`));
}

// 조각 3: 확인 도구. 고른 요청을 고쳐 다시 보내고(Replay), 콜스택과 메모를 본다. 실제 Chrome 에 확장을 올려 본다.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startSite } from '../site/server.js';
import { chromePath, launchChrome, until, sleep } from './chrome.js';
import { openPanel } from './panel.js';

const extensionDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../extension');
const skip = chromePath() ? false : 'Chrome not found';

let site; let browser; let panel; let page;

before(async () => {
  if (skip) return;
  site = await startSite();
  browser = await launchChrome({ extensionDir });
  panel = await openPanel(browser, `${site.url}/`);
  page = panel.page;
});

after(async () => {
  await browser?.close();
  await site?.close();
});

const shot = async (name) => { try { fs.writeFileSync(path.join(process.env.DTPP_SHOTS || os.tmpdir(), name), await panel.screenshot()); } catch { /* 그림은 없어도 된다 */ } };
const rows = () => panel.evaluate('[...document.querySelectorAll(".req-row")].map((r) => [...r.children].map((c) => c.textContent))');
const text = (selector) => panel.evaluate(`(document.querySelector(${JSON.stringify(selector)}) || {}).textContent || ""`);
const click = (selector) => panel.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);

// Requests 에서 경로가 where 인 줄 가운데 마지막 것을 고른다(보낸 쪽이 by 인 것).
async function selectRequest(where, by = 'you') {
  await click('.tab[data-view=requests]');
  const pick = `[...document.querySelectorAll(".req-row")].filter((r) => r.children[2].textContent === ${JSON.stringify(where)} && r.children[6].textContent === ${JSON.stringify(by)}).pop()`;
  await until(() => panel.evaluate(`!!${pick}`), 8000, `the request ${where}`);
  await panel.evaluate(`${pick}.click()`);
  await until(() => panel.evaluate('!!document.querySelector(".dtabs .dtab")'), 5000, 'the detail');
}
const openTab = async (name) => { await click(`.dtab[data-tab=${name}]`); await until(() => panel.evaluate(`document.querySelector(".dtab.on").dataset.tab === ${JSON.stringify(name)}`), 3000, `the ${name} tab`); };
// Replay 의 글 상자를 고친다. fn 은 패널에서 도는 함수의 글이다: (지금 글) → 새 글
const edit = (fn) => panel.evaluate(`(() => { const a = document.querySelector('#replay-text'); a.value = (${fn})(a.value); a.dispatchEvent(new Event('input')); return a.value; })()`);
async function sendReplay() {
  await click('#replay-send');
  await until(async () => (await text('#replay-send')) === 'Send' && ((await text('#replay-status')) !== '' || (await text('#replay-error')) !== ''), 15000, 'the replay to finish');
  await until(() => panel.evaluate('!document.querySelector("#replay-result").textContent.includes("Reading the body")'), 8000, 'the replayed body');
}
const replayedBody = () => panel.evaluate('[...document.querySelectorAll(".dpane:not([hidden]) .message .ln > span")].map((s) => s.textContent).join("\\n")');

test('요청을 고쳐 다시 보내면 원래 응답과의 차이가 보이고, 다시 보낸 요청이 목록에 오른다', { skip }, async () => {
  await page.evaluate('fetch("/api/order/1").then((r) => r.text())');
  await selectRequest('/api/order/1');
  await openTab('replay');
  assert.match(await panel.evaluate('document.querySelector("#replay-text").value'), /^GET \/api\/order\/1 HTTP\/1\.1\n(?:[\s\S]*\n)?Host: 127\.0\.0\.1:\d+\n/);      // Chrome 이 Host 를 빼고 줄 때가 있다. 그때는 패널이 만들어 맨 앞에 넣는다
  await edit('(v) => v.replace("/api/order/1", "/api/order/2")');
  await sendReplay();
  assert.equal(await text('#replay-status'), '200');
  assert.match(await text('#replay-diff'), /3 lines added, 3 removed/);
  const diff = await panel.evaluate('[...document.querySelectorAll(".rdiff div")].map((d) => d.textContent)');
  assert.ok(diff.includes('-   "owner": "hong",') && diff.includes('+   "owner": "kim",'), diff.join(' | '));
  assert.match(await replayedBody(), /"owner":"kim"/);
  assert.ok(site.seen().includes('GET /api/order/2'));
  // 목록은 상세보다 한 프레임 늦게 그려진다
  const replayed = await until(async () => { const got = (await rows()).filter((r) => r[6] === 'replay'); return got.length ? got : null; }, 4000, 'the replayed request in the list');
  assert.deepEqual(replayed.map((r) => [r[1], r[2], r[3]]), [['GET', '/api/order/2', '200']]);
  await shot('dtpp-slice3-replay.png');
});

test('고친 글은 요청별로 남고, 다른 요청을 골라도 섞이지 않는다', { skip }, async () => {
  await page.evaluate('fetch("/api/time").then((r) => r.text())');
  await selectRequest('/api/time');
  assert.match(await panel.evaluate('document.querySelector("#replay-text").value'), /^GET \/api\/time /);
  assert.equal(await text('#replay-status'), '');
  await selectRequest('/api/order/1');
  assert.match(await panel.evaluate('document.querySelector("#replay-text").value'), /^GET \/api\/order\/2 /);
  assert.equal(await text('#replay-status'), '200');
  await click('#replay-reset');
  assert.match(await panel.evaluate('document.querySelector("#replay-text").value'), /^GET \/api\/order\/1 /);
});

test('없는 주소로 다시 보내면 상태가 바뀐 것이 보인다. 목록에 없는 메서드도 그대로 나간다', { skip }, async () => {
  await edit('(v) => v.replace("/api/order/1", "/api/order/999")');
  await sendReplay();
  assert.equal(await text('#replay-status'), '404');
  await selectRequest('/api/time');
  await openTab('replay');
  await edit('(v) => v.replace("GET /api/time", "PROPFIND /api/echo")');
  await sendReplay();
  assert.match(await replayedBody(), /"method":"PROPFIND"/);
});

test('Cookie 를 고치면 그 한 번만 디버거를 붙여 바꿔 보내고 뗀다. Cookie 줄을 지우면 쿠키 없이 나간다', { skip }, async () => {
  await page.evaluate('fetch("/api/echo", { headers: { "X-Test": "one" } }).then((r) => r.text())');
  await selectRequest('/api/echo');
  await openTab('replay');
  const original = await panel.evaluate('document.querySelector("#replay-text").value');
  assert.match(original, /\nCookie: JSESSIONID=8F3A61D0C21B4E7A9D10/i);
  await edit('(v) => v.replace(/\\n(cookie): [^\\n]*/i, "\\n$1: JSESSIONID=FORGED; role=admin").replace(/(x-test): one/i, "$1: two")');
  await sendReplay();
  const forged = JSON.parse(await replayedBody().then((raw) => raw.slice(raw.indexOf('{'))));
  assert.deepEqual([forged.cookie, forged.xtest], ['JSESSIONID=FORGED; role=admin', 'two']);
  // 디버거가 떨어졌다: 붙잡기가 꺼져 화면의 요청이 평소대로 나간다
  assert.equal(await page.evaluate('fetch("/api/echo").then((r) => r.json()).then((j) => j.cookie)'), 'JSESSIONID=8F3A61D0C21B4E7A9D10');
  await sleep(100);      // 화면의 이 요청과 아래의 다시 보내기가 같은 순간이 되지 않게
  await edit('(v) => v.replace(/\\ncookie: [^\\n]*/i, "")');
  await sendReplay();
  const bare = JSON.parse(await replayedBody().then((raw) => raw.slice(raw.indexOf('{'))));
  assert.equal(bare.cookie, '');
});

test('바꿀 수 없는 헤더를 고치면 적용하지 못했다고 알린다. 읽을 수 없는 글은 보내지 않는다', { skip }, async () => {
  await click('#replay-reset');
  await edit('(v) => v.replace(/\\n(sec-fetch-site): [^\\n]*/i, "\\n$1: none")');
  await sendReplay();
  assert.match(await text('#replay-ignored'), /sec-fetch-site/i);
  await edit('() => "this is not a request"');
  const before = site.seen().length;
  await click('#replay-send');
  await until(async () => (await text('#replay-error')) !== '', 5000, 'the error');
  assert.match(await text('#replay-error'), /Could not read the request/);
  assert.equal(site.seen().length, before);
  await click('#replay-reset');
});

test('Stack 은 요청을 만든 콜스택을 보인다', { skip }, async () => {
  await page.goto(`${site.url}/member/list`);
  await selectRequest('/api/member/list');
  await openTab('stack');
  await until(() => panel.evaluate('document.querySelectorAll("#stack .stack-row").length > 0'), 5000, 'the stack');
  assert.match(await text('#stack .stack-row .at'), /list:\d+:\d+/);
  await selectRequest('/member/list');
  assert.match(await text('.dpane:not([hidden]) .empty'), /No call stack/);
});

test('Note 에 적은 메모는 목록에 표시되고 거르기에 걸린다', { skip }, async () => {
  await selectRequest('/api/member/list');
  await openTab('note');
  await panel.evaluate('(() => { const a = document.querySelector("#note-text"); a.value = "IDOR 의심: memberNo"; a.dispatchEvent(new Event("input")); })()');
  await until(() => panel.evaluate('document.querySelectorAll(".req-row .noted").length === 1'), 3000, 'the note mark');
  assert.match(await text('.dtab[data-tab=note]'), /•/);
  await panel.evaluate('(() => { const s = document.querySelector("#search"); s.value = "idor"; s.dispatchEvent(new Event("input")); })()');
  await until(async () => (await rows()).length === 1, 3000, 'the filter');
  assert.equal((await rows())[0][2], '/api/member/list');
  await panel.evaluate('(() => { const s = document.querySelector("#search"); s.value = ""; s.dispatchEvent(new Event("input")); })()');
  // 다른 요청을 골랐다 돌아와도 메모가 남아 있다
  await selectRequest('/api/time');
  await selectRequest('/api/member/list');
  assert.equal(await panel.evaluate('document.querySelector("#note-text").value'), 'IDOR 의심: memberNo');
  await openTab('message');
});

// ── Intercept ──
const stoppedRows = () => panel.evaluate('[...document.querySelectorAll(".hrow[data-icpt]")].map((r) => r.querySelector(".path").textContent.replace(/^[^/]*/, "") + " " + r.querySelector(".tag").textContent)');
const setText = (value) => panel.evaluate(`(() => { const a = document.querySelector('#icpt-text'); a.value = ${JSON.stringify(value)}; a.dispatchEvent(new Event('input')); })()`);
const icptText = () => panel.evaluate('document.querySelector("#icpt-text").value');
// 화면에서 요청을 일으키고 그 답을 window.__got 에 둔다(멈춰 있는 동안에는 비어 있다)
const fire = (path, init = '{}') => page.evaluate(`(() => { window.__got = null; fetch(${JSON.stringify(path)}, ${init}).then((r) => r.text().then((b) => { window.__got = r.status + ' ' + b; }), (e) => { window.__got = 'failed ' + e.message; }); })()`);
const got = () => page.evaluate('window.__got');

test('Intercept 를 켜면 화면의 요청이 멈춰 Held 에 오르고, 그대로 보내면 서버에 닿는다', { skip }, async () => {
  await page.goto(`${site.url}/`);
  // 인터셉트 단추는 위 줄에 있어 어느 탭에서든 켠다. 켜면 Crawl 단추가 꺼진다.
  await click('.tab[data-view=findings]');
  // 크롤 시작 창을 열어 둔 채 인터셉트를 켜면 그 창이 닫힌다(열어 둔 창으로 크롤을 시작하지 못하게)
  await click('#crawl');
  await until(() => panel.evaluate('!document.querySelector("#crawl-start").hidden'), 5000, 'the start window');
  assert.equal(await panel.evaluate('document.querySelector("#icpt-toggle").closest("#top") !== null'), true);
  await click('#icpt-toggle');
  await until(async () => (await text('#icpt-toggle')).includes('Intercept on'), 5000, 'intercept to turn on');
  assert.equal(await panel.evaluate('document.querySelector("#crawl").disabled'), true);
  assert.equal(await panel.evaluate('document.querySelector("#crawl-start").hidden'), true);
  assert.match(await panel.evaluate('document.querySelector("#crawl").title'), /Intercept is on/);
  site.reset();
  await fire('/api/echo?n=1', '{ method: "POST", body: "a=1" }');
  await until(async () => (await stoppedRows()).length === 1, 5000, 'the stopped request');
  assert.deepEqual(await stoppedRows(), ['/api/echo?n=1 request']);
  assert.equal(await panel.evaluate('document.querySelector(".tab.on").dataset.view'), 'held');
  assert.equal(await text('.tab[data-view=held] .n'), '1');
  await sleep(300);
  assert.deepEqual([await got(), site.writes().length], [null, 0]);      // 아직 서버에 닿지 않았다
  assert.match(await icptText(), /^POST \/api\/echo\?n=1 HTTP\/1\.1\n[\s\S]*\n\na=1$/);
  await shot('dtpp-slice3-intercept.png');
  // 요청을 보내면 서버에 닿고, 이번에는 그 응답이 화면에 가기 전에 멈춘다(처음에는 두 단계 모두 멈춘다)
  await click('.hrow[data-icpt] [data-act=forward]');
  await until(async () => (await stoppedRows())[0] === '/api/echo?n=1 response 200', 5000, 'the stopped response');
  assert.deepEqual([await got(), site.writes().length], [null, 1]);
  assert.match(await icptText(), /^HTTP\/1\.1 200 OK\n[\s\S]*"body":"a=1"/);
  await click('.hrow[data-icpt] [data-act=forward]');
  await until(async () => (await got()) !== null, 5000, 'the answer');
  assert.match(await got(), /^200 .*"body":"a=1"/);
  await until(async () => (await stoppedRows()).length === 0, 3000, 'the list to empty');      // 화면의 답이 목록 갱신보다 먼저 보일 수 있다
  // 아래 시험들은 요청 단계만 본다
  await click('#icpt-response');
  await until(() => panel.evaluate('!document.querySelector("#icpt-response").checked'), 3000, 'the response stage off');
});

test('멈춘 요청을 고쳐 보내면 고친 것이 서버에 닿는다', { skip }, async () => {
  await fire('/api/echo?n=2', '{ method: "POST", headers: { "X-Test": "one" }, body: "role=user" }');
  await until(async () => (await stoppedRows()).length === 1, 5000, 'the stopped request');
  const raw = await icptText();
  await setText(raw.replace('n=2', 'n=22').replace(/x-test: one/i, 'X-Test: two').replace(/(\ncookie: )[^\n]*/i, '$1JSESSIONID=FORGED').replace('role=user', 'role=admin'));
  await click('#icpt-forward');
  await until(async () => (await got()) !== null, 5000, 'the answer');
  const echo = JSON.parse((await got()).slice(4));
  assert.deepEqual([echo.query, echo.xtest, echo.cookie, echo.body], ['?n=22', 'two', 'JSESSIONID=FORGED', 'role=admin']);
});

test('버리면 서버에 닿지 않고 화면의 요청은 실패한다. 가짜 응답은 서버 없이 화면에 간다', { skip }, async () => {
  site.reset();
  await fire('/api/echo?n=3', '{ method: "POST", body: "x" }');
  await until(async () => (await stoppedRows()).length === 1, 5000, 'the stopped request');
  await click('#icpt-drop');
  await until(async () => (await got()) !== null, 5000, 'the failure');
  assert.match(await got(), /^failed /);
  await fire('/api/echo?n=4', '{ method: "POST", body: "x" }');
  await until(async () => (await stoppedRows()).length === 1, 5000, 'the stopped request');
  await click('#icpt-mock');
  assert.match(await icptText(), /^HTTP\/1\.1 200 OK/);
  await setText('nonsense');
  await click('#icpt-respond');
  await until(async () => (await text('#icpt-error')) !== '', 3000, 'the error');
  assert.match(await text('#icpt-error'), /Could not read the response/);
  await setText('HTTP/1.1 403 Forbidden\nContent-Type: application/json\n\n{"mock":"가짜"}');
  await click('#icpt-respond');
  await until(async () => (await got()) !== null, 5000, 'the mock');
  assert.equal(await got(), '403 {"mock":"가짜"}');
  assert.deepEqual(site.writes(), []);
});

test('응답 단계만 켜면 요청은 그대로 가고, 서버의 답을 고쳐 화면에 준다', { skip }, async () => {
  await click('#icpt-response');
  await click('#icpt-request');
  await sleep(300);
  assert.equal(await panel.evaluate('!!document.querySelector("#icpt-method")'), false);      // 메서드를 고르는 것은 없다
  await fire('/api/order/1');
  await until(async () => (await stoppedRows()).length === 1, 5000, 'the stopped response');
  assert.deepEqual(await stoppedRows(), ['/api/order/1 response 200']);
  const raw = await icptText();
  assert.match(raw, /^HTTP\/1\.1 200 OK\n[\s\S]*"owner":"hong"/);
  await setText(raw.replace('"owner":"hong"', '"owner":"me"'));
  await click('#icpt-forward');
  await until(async () => (await got()) !== null, 5000, 'the edited response');
  assert.match(await got(), /^200 .*"owner":"me"/);
});

test('스크립트는 평소에는 멈추지 않고, 켜면 멈춰 화면이 실행하기 전에 고칠 수 있다', { skip }, async () => {
  // 응답 단계만 켜진 채다. 스크립트를 새로 받게 한다(캐시를 피하려 쿼리를 붙인다)
  const load = (n) => page.evaluate(`(() => { window.API_BASE = null; const s = document.createElement('script'); s.src = '/static/app.js?v=${n}'; document.head.append(s); })()`);
  await load(1);
  await until(() => page.evaluate('window.API_BASE === "/api"'), 5000, 'the script to run untouched');
  assert.deepEqual(await stoppedRows(), []);
  await click('#icpt-scripts');
  await sleep(300);
  await load(2);
  await until(async () => (await stoppedRows()).length === 1, 5000, 'the stopped script');
  assert.deepEqual(await stoppedRows(), ['/static/app.js?v=2 response 200']);
  const raw = await icptText();
  assert.match(raw, /var API_BASE = "\/api"/);
  await setText(raw.replace('"/api"', '"/edited"'));
  await click('#icpt-forward');
  await until(() => page.evaluate('window.API_BASE === "/edited"'), 5000, 'the edited script to run');
  await click('#icpt-scripts');
  await sleep(300);
});

test('Intercept 를 켠 동안에는 Crawl 단추가 꺼져 있고, 끄면 멈춘 것이 그대로 나가고 디버거가 떨어진다', { skip }, async () => {
  assert.equal(await panel.evaluate('document.querySelector("#crawl").disabled'), true);
  await fire('/api/order/2');
  await until(async () => (await stoppedRows()).length === 1, 5000, 'the stopped response');
  await click('#icpt-toggle');
  await until(async () => (await got()) !== null, 5000, 'the held one to pass');
  assert.match(await got(), /^200 .*"owner":"kim"/);
  assert.equal(await text('#icpt-toggle'), 'Intercept');
  // 끄기가 다 끝나면(디버거를 뗀 뒤) Crawl 단추가 다시 켜진다
  await until(() => panel.evaluate('!document.querySelector("#crawl").disabled'), 5000, 'the crawl button back');
  assert.equal(await text('.tab[data-view=held] .n'), '0');
  await fire('/api/order/1');
  await until(async () => (await got()) !== null, 5000, 'a request after turning off');
  assert.match(await got(), /"owner":"hong"/);
});

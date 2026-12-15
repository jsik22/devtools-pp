// 조각 0: 요청이 목록에 오르고 원문이 열린다. 실제 Chrome 에 확장을 올려 본다.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startSite } from '../site/server.js';
import { chromePath, launchChrome, until } from './chrome.js';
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
  await panel.evaluate('document.querySelector(".tab[data-view=requests]").click()');     // 첫 화면은 Findings 다
});

after(async () => {
  await browser?.close();
  await site?.close();
});

const rows = () => panel.evaluate('[...document.querySelectorAll(".req-row")].map((r) => r.textContent)');

// 주소에 글이 든 줄을 눌러 원문을 연다.
async function openRow(text) {
  await until(async () => (await rows()).some((r) => r.includes(text)), 8000, `a row with ${text}`);
  await panel.evaluate(`[...document.querySelectorAll(".req-row")].find((r) => r.textContent.includes(${JSON.stringify(text)})).click()`);
  await until(() => panel.evaluate('!!document.querySelector(".message .ln")'), 8000, 'the message to open');
}
const message = () => panel.evaluate('document.querySelector(".message").textContent');

test('요청이 목록에 오르고 원문이 열린다', { skip }, async () => {
  await page.goto(`${site.url}/member/list`);
  await openRow('/api/member/list');
  const text = await message();
  assert.match(text, /POST \/api\/member\/list HTTP/);
  assert.match(text, /"page":1/);                 // 요청 본문
  assert.match(text, /900101-1234568/);           // 응답 본문은 가리지 않고 그대로 보인다
});

test('왼쪽 나무에 호스트와 경로 틀이 묶여 나온다', { skip }, async () => {
  const labels = await panel.evaluate('[...document.querySelectorAll(".tree-row .label")].map((e) => e.textContent)');
  assert.ok(labels.some((l) => l.startsWith('127.0.0.1:')), labels.join(' | '));
  assert.ok(labels.includes('member/list'), labels.join(' | '));
});

test('나무에서 가지를 고르면 목록이 걸러진다', { skip }, async () => {
  const all = (await rows()).length;
  await panel.evaluate('[...document.querySelectorAll(".tree-row")].find((r) => r.querySelector(".label").textContent === "static/").click()');
  const picked = await until(async () => { const r = await rows(); return r.length < all && r.length > 0 ? r : null; }, 4000, 'the list to filter');
  assert.ok(picked.every((r) => r.includes('/static/')), picked.join(' | '));
  await panel.evaluate('document.querySelector(".tree-row.sel").click()');     // 다시 누르면 풀린다
  await until(async () => (await rows()).length === all, 4000, 'the filter to clear');
});

test('대상이 보낸 글은 글자로만 보인다', { skip }, async () => {
  const payload = '<img src=x onerror=window.__pwned=1>';
  await page.goto(`${site.url}/xss?q=${encodeURIComponent(payload)}`);
  await openRow('/xss');
  assert.equal(await panel.evaluate('document.querySelector("img[src=x]") === null && window.__pwned === undefined'), true);
  assert.ok((await message()).includes(payload));   // 헤더(X-Echo)와 본문에 글자 그대로
});

test('EUC-KR 본문이 깨지지 않는다', { skip }, async () => {
  await page.goto(`${site.url}/euckr`);
  await openRow('/euckr');
  assert.match(await message(), /홍길동/);
});

test('줄바꿈 없는 2MB 응답을 열어도 패널이 답한다', { skip }, async () => {
  await page.goto(`${site.url}/big`);
  await openRow('/big');
  const t0 = Date.now();
  assert.equal(await panel.evaluate('1 + 1'), 2);
  assert.ok(Date.now() - t0 < 1000);
  assert.match(await message(), /"k":"v"/);
  const drawn = await panel.evaluate('document.querySelectorAll(".message .ln").length');
  assert.ok(drawn < 400, `보이는 줄만 그려야 한다: ${drawn}`);
});

test('캡처를 멈추면 새 요청이 오르지 않는다', { skip }, async () => {
  await panel.evaluate('document.querySelector("#capture").click()');
  const n = (await rows()).length;
  await page.goto(`${site.url}/board`);
  assert.equal((await rows()).length, n);
  await panel.evaluate('document.querySelector("#capture").click()');
  await page.goto(`${site.url}/board`);
  await until(async () => (await rows()).some((r) => r.includes('/board')), 8000, 'capture to resume');
});

test('패널은 바깥으로 요청을 내보내지 않는다(CSP)', { skip }, async () => {
  const probe = `${site.url}/probe-from-panel`;
  const blocked = await panel.evaluate(`fetch(${JSON.stringify(probe)}, { mode: 'no-cors' }).then(() => false, () => true)`);
  await panel.evaluate(`new Promise((done) => { const img = new Image(); img.onload = img.onerror = () => done(1); img.src = ${JSON.stringify(`${probe}.png`)}; setTimeout(() => done(0), 800); })`);
  assert.equal(blocked, true);
  assert.deepEqual(site.seen().filter((line) => line.includes('probe-from-panel')), []);
});

test('언어를 한글로 바꿨다 되돌려도 캡처한 것은 그대로다', { skip }, async () => {
  const look = () => panel.evaluate(`({
    lang: document.documentElement.lang,
    tabs: [...document.querySelectorAll('.tab')].map((el) => el.firstChild.textContent),
    head: document.querySelector('.rhead span').textContent,
    button: document.querySelector('#lang').textContent,
    requests: document.querySelector('.tab[data-view=requests] .n').textContent,
  })`);
  const before = await look();
  assert.deepEqual([before.lang, before.tabs, before.head, before.button], ['en', ['Findings', 'Requests', 'Held', 'Notes'], 'Time', '한국어']);
  await panel.evaluate('document.querySelector("#lang").click()');
  await until(async () => (await look()).lang === 'ko', 3000, 'Korean');
  const ko = await look();
  assert.deepEqual([ko.tabs, ko.head, ko.button, ko.requests], [['발견', '요청', '보류', '메모장'], '시각', 'English', before.requests]);
  assert.ok(Number(ko.requests) > 0);
  await panel.evaluate('document.querySelector("#lang").click()');
  await until(async () => (await look()).lang === 'en', 3000, 'English');
  assert.deepEqual((await look()).tabs, ['Findings', 'Requests', 'Held', 'Notes']);
});

// 조각 1: 돌아다니면 발견이 묶여 나오고, 누르면 원문의 잡은 자리가 보인다. 실제 Chrome 에 확장을 올려 본다.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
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

const titles = () => panel.evaluate('[...document.querySelectorAll(".finding-row .title")].map((e) => e.textContent)');
// 제목이 같은 줄들 가운데 자리에 where 가 든 줄.
const rowOf = (title, where = '') => `[...document.querySelectorAll(".finding-row")].find((r) => r.querySelector(".title").textContent === ${JSON.stringify(title)} && r.querySelector(".place").textContent.includes(${JSON.stringify(where)}))`;
const rowText = (title, where) => panel.evaluate(`(${rowOf(title, where)} || {}).textContent || ""`);
const focused = () => panel.evaluate('(document.querySelector(".message mark.focus") || {}).textContent || ""');

async function clickFinding(title, where) {
  await until(async () => (await rowText(title, where)) !== '', 8000, `the finding ${title}`);
  await panel.evaluate(`${rowOf(title, where)}.click()`);
  await until(() => panel.evaluate('!!document.querySelector(".message .ln")'), 8000, 'the message to open');
}

test('Findings 가 첫 화면이다', { skip }, async () => {
  const first = await until(() => panel.evaluate('document.querySelector(".tab.on")?.dataset.view'), 4000, 'the first tab');      // 탭 표시는 다음 프레임에 그려진다
  assert.equal(first, 'findings');
});

test('돌아다니면 발견이 묶여 나온다', { skip }, async () => {
  for (const p of ['/', '/member/list', '/member/view?memberNo=1042', '/admin/stat']) await page.goto(site.url + p);
  await until(() => panel.evaluate('document.querySelectorAll(".finding-row").length >= 4'), 8000, 'findings to appear');
  await until(async () => { const t = await titles(); return t.includes('Resident registration no.') && t.includes('Hidden form values'); }, 8000, 'the findings');
  await sleep(500);
  const found = await titles();
  for (const t of ['Resident registration no.', 'Phone number', 'Hidden form values', 'Server version in header', 'Session cookie without HttpOnly']) assert.ok(found.includes(t), `${t}: ${found.join(' | ')}`);
  assert.equal(found.filter((t) => t === 'Server version in header').length, 1);
  assert.match(await rowText('Resident registration no.'), /3 values · \d+ responses?/);
  assert.equal(await panel.evaluate('document.querySelector(".tab[data-view=findings] .n").textContent'), String(found.length));
});

test('발견을 누르면 원문의 잡은 자리가 보인다', { skip }, async () => {
  await clickFinding('Resident registration no.');
  await until(async () => /^\d{6}-\d{7}$/.test(await focused()), 8000, 'the focused match');
  assert.equal(await panel.evaluate('document.querySelector(".dhead .ftitle").textContent'), 'Resident registration no.');
  assert.match(await panel.evaluate('document.querySelector(".dhead .why").textContent'), /13 digits/);
});

test('자리를 넘기면 다음 값으로 간다', { skip }, async () => {
  const first = await focused();
  assert.equal(await panel.evaluate('document.querySelector("#spot-at").textContent.replace(/of \\d+/, "of n")'), 'Match 1 of n');
  await panel.evaluate('document.querySelector("#spot-next").click()');
  const second = await until(async () => { const t = await focused(); return t && t !== first ? t : null; }, 4000, 'the next match');
  assert.match(second, /^\d{6}-\d{7}$/);
  await panel.evaluate('document.querySelector("#spot-prev").click()');
  await until(async () => (await focused()) === first, 4000, 'the previous match');
});

test('화면에 가린 값에는 꼬리표가 붙는다', { skip }, async () => {
  await page.goto(`${site.url}/member/list`);      // 화면 글은 응답이 온 뒤 1초쯤 뒤에 읽는다. 그동안 이 화면에 머문다
  await until(async () => (await rowText('Phone number', '/api/member/list')).includes('masked on screen'), 10000, 'the masked tag');
  assert.match(await rowText('Resident registration no.'), /not on screen/);
  await clickFinding('Phone number', '/api/member/list');
  assert.match(await panel.evaluate('document.querySelector(".dhead").textContent'), /Compared with the page as it was when captured\./);
});

test('묶음 칩과 나무로 거른다', { skip }, async () => {
  const all = (await titles()).length;
  await panel.evaluate('document.querySelector(".chip[data-group=config]").click()');
  const config = await until(async () => { const t = await titles(); return t.length < all ? t : null; }, 4000, 'the group filter');
  assert.ok(config.includes('Server version in header') && !config.includes('Phone number'), config.join(' | '));
  await panel.evaluate('document.querySelector(".chip[data-group=all]").click()');
  await until(async () => (await titles()).length === all, 4000, 'the filter to clear');
  await panel.evaluate('[...document.querySelectorAll(".tree-row")].find((r) => r.querySelector(".label").textContent.endsWith("member/list") && (r.querySelector(".m") || {}).textContent === "POST").click()');
  const picked = await until(async () => { const t = await titles(); return t.length < all ? t : null; }, 4000, 'the tree filter');
  assert.ok(picked.includes('Resident registration no.') && !picked.includes('Hidden form values'), picked.join(' | '));
  await panel.evaluate('document.querySelector(".tree-row.sel").click()');
  await until(async () => (await titles()).length === all, 4000, 'the tree filter to clear');
});

test('Requests 의 줄과 나무에 점이 찍히고, 요청에서 발견으로 갈 수 있다', { skip }, async () => {
  await panel.evaluate('document.querySelector(".tab[data-view=requests]").click()');
  await until(() => panel.evaluate('[...document.querySelectorAll(".req-row")].some((r) => r.textContent.includes("/api/member/list") && r.querySelector(".dot.exposed"))'), 6000, 'a dotted request row');
  assert.equal(await panel.evaluate('!!document.querySelector(".tree-row .dot.exposed")'), true);
  await panel.evaluate('[...document.querySelectorAll(".req-row")].find((r) => r.textContent.includes("/api/member/list")).click()');
  await until(() => panel.evaluate('document.querySelectorAll(".dfinds .kind").length > 0'), 4000, 'findings on the request');
  const on = await panel.evaluate('[...document.querySelectorAll(".dfinds .kind")].map((e) => e.textContent)');
  assert.ok(on.includes('Phone number'), on.join(' | '));
  assert.ok(await panel.evaluate('document.querySelectorAll(".message mark").length') >= 3);
  await panel.evaluate('[...document.querySelectorAll(".dfinds .kind")].find((e) => e.textContent === "Phone number").click()');
  await until(async () => /^010-\d{4}-\d{4}$/.test(await focused()), 4000, 'the finding to open');
  await until(() => panel.evaluate('document.querySelector(".tab.on").dataset.view === "findings"'), 4000, 'the Findings tab');      // 탭 표시는 상세보다 한 프레임 늦다
});

test('Clear 를 누르면 발견도 비워진다', { skip }, async () => {
  await panel.evaluate('document.querySelector("#clear").click()');
  await until(async () => (await titles()).length === 0, 4000, 'findings to clear');
  assert.match(await panel.evaluate('document.querySelector("#mid .view:not([hidden]) .empty").textContent'), /No findings yet/);
});

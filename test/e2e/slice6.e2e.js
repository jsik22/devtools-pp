// 조각 4의 나머지: 원문에서 고른 값을 풀어 보기, 메모장. 실제 Chrome 에 확장을 올려 본다.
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
const text = (selector) => panel.evaluate(`(document.querySelector(${JSON.stringify(selector)}) || {}).textContent || ""`);
const click = (selector) => panel.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
// 원문에서 글 한 토막을 끌어 고른 것처럼 고른다
const select = (piece) => panel.evaluate(`(() => {
  const walker = document.createTreeWalker(document.querySelector('.message'), NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const at = node.data.indexOf(${JSON.stringify(piece)});
    if (at < 0) continue;
    const range = document.createRange();
    range.setStart(node, at); range.setEnd(node, at + ${piece.length});
    const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(range);
    return true;
  }
  return false;
})()`);

test('원문에서 Base64 값을 고르면 아래에 푼 것이 보이고, 풀 것이 없는 글을 고르면 사라진다', { skip }, async () => {
  const value = Buffer.from('role=admin&id=1042').toString('base64');
  await page.evaluate(`fetch("/api/echo?d=${encodeURIComponent(value)}").then((r) => r.text())`);
  await click('.tab[data-view=requests]');
  const row = '[...document.querySelectorAll(".req-row")].find((r) => r.children[2].textContent.startsWith("/api/echo"))';
  await until(() => panel.evaluate(`!!${row}`), 8000, 'the request');
  await panel.evaluate(`${row}.click()`);
  await until(() => panel.evaluate('document.querySelectorAll(".message .ln").length > 5'), 5000, 'the message');
  assert.equal(await panel.evaluate('document.querySelector("#decoded").hidden'), true);
  const picked = encodeURIComponent(value);
  await until(() => select(picked), 5000, 'the value in the message');
  await until(() => panel.evaluate('!document.querySelector("#decoded").hidden'), 3000, 'the decoded strip');
  assert.match(await text('#decoded'), /DECODED · Base64role=admin&id=1042/);
  await select('echo');
  await until(() => panel.evaluate('document.querySelector("#decoded").hidden'), 3000, 'the strip to hide');
});

test('메모장에 적은 글은 저장되고, 요청을 메모장으로 보낼 수 있다', { skip }, async () => {
  await click('.tab[data-view=notes]');
  assert.equal(await panel.evaluate('document.querySelector(".tab[data-view=notes] .n").hidden'), true);
  await panel.evaluate('(() => { const a = document.querySelector("#pad-text"); a.value = "1일차: 로그인 흐름 확인"; a.dispatchEvent(new Event("input")); })()');
  await until(() => panel.evaluate('new Promise((done) => chrome.storage.local.get("notes", (v) => done(v.notes === "1일차: 로그인 흐름 확인")))'), 5000, 'the notes to be saved');
  await click('.tab[data-view=requests]');
  await panel.evaluate('[...document.querySelectorAll(".req-row")].find((r) => r.children[2].textContent.startsWith("/api/echo")).click()');
  await click('.dtab[data-tab=note]');
  await panel.evaluate('(() => { const a = document.querySelector("#note-text"); a.value = "값이 Base64"; a.dispatchEvent(new Event("input")); })()');
  await click('#note-send');
  assert.match(await text('#toast'), /Added to Notes/);
  await click('.tab[data-view=notes]');
  const pad = await panel.evaluate('document.querySelector("#pad-text").value');
  assert.match(pad, /^1일차: 로그인 흐름 확인\n\n## GET http:\/\/127\.0\.0\.1:\d+\/api\/echo\?d=\S+ → 200\n값이 Base64\n\n```http\nGET \/api\/echo\?d=\S+ HTTP\/1\.1\n[\s\S]*```\n$/);
  await sleep(900);
  assert.equal(await panel.evaluate('new Promise((done) => chrome.storage.local.get("notes", (v) => done(v.notes.includes("값이 Base64"))))'), true);
});

test('요청과 응답의 복사 단추는 지금 보이는 글을 통째로 복사한다', { skip }, async () => {
  // 시험이 사용자의 클립보드를 덮어쓰지 않도록, 복사 명령만 가짜로 바꿔 실리는 글을 본다
  await panel.evaluate(`(() => { window.copied = []; document.execCommand = (name) => {
    const e = new ClipboardEvent('copy', { clipboardData: new DataTransfer(), bubbles: true, cancelable: true });
    document.dispatchEvent(e); copied.push([name, e.defaultPrevented, e.clipboardData.getData('text/plain')]); return true; }; })()`);
  const last = () => panel.evaluate('copied.at(-1)');
  await click('.tab[data-view=requests]');
  await page.evaluate('fetch("/api/copy-me", { method: "POST", body: "memo=first" }).then((r) => r.text())');
  const row = '[...document.querySelectorAll(".req-row")].find((r) => r.children[2].textContent === "/api/copy-me")';
  await until(() => panel.evaluate(`!!${row}`), 8000, 'the request');
  await panel.evaluate(`${row}.click()`);
  await click('.dtab[data-tab=message]');
  await until(async () => (await text('.mv.res')).includes('{"ok":true}'), 8000, 'the response body');
  await click('.message .copy[data-side=req]');
  let [name, handled, got] = await last();
  assert.deepEqual([name, handled], ['copy', true]);
  assert.match(got, /^POST \/api\/copy-me HTTP\/1\.1\n[\s\S]*\n\nmemo=first$/);
  assert.equal(await text('.message .copy[data-side=req]'), 'Copied');
  await until(async () => (await text('.message .copy[data-side=req]')) === 'Copy', 4000, 'the label to return');
  await click('.message .copy[data-side=res]');
  [, , got] = await last();
  assert.match(got, /^HTTP\/1\.1 200[\s\S]*\n\n\{"ok":true\}$/);
  // Pretty 로 보고 있으면 펼친 글이 복사된다
  await panel.evaluate('[...document.querySelectorAll(".mh .seg button")].filter((b) => b.textContent === "Pretty").at(1).click()');
  await click('.message .copy[data-side=res]');
  [, , got] = await last();
  assert.match(got, /\n\n\{\n +"ok": true\n\}$/);
  await panel.evaluate('[...document.querySelectorAll(".mh .seg button")].filter((b) => b.textContent === "Raw").at(1).click()');
  await panel.evaluate('delete document.execCommand');
  await shot('dtpp-slice6-copy.png');
});

test('검색은 요청과 응답의 본문도 본다. 검색해 둔 동안 새로 온 요청의 본문도 걸린다', { skip }, async () => {
  const search = (q) => panel.evaluate(`(() => { const s = document.querySelector("#search"); s.value = ${JSON.stringify(q)}; s.dispatchEvent(new Event("input")); })()`);
  const paths = () => panel.evaluate('[...document.querySelectorAll(".req-row")].map((r) => r.children[2].textContent)');
  const only = (want) => until(async () => JSON.stringify(await paths()) === JSON.stringify(want), 4000, `only ${want}`);
  await click('.tab[data-view=requests]');
  await search('"total":77000');
  await until(async () => (await paths()).length === 0, 4000, 'an empty list');
  await page.evaluate('fetch("/api/order/77").then((r) => r.text())');
  await only(['/api/order/77']);
  await page.evaluate('fetch("/api/save", { method: "POST", body: "memo=Needle-In-Request" }).then((r) => r.text())');
  await search('needle-in-request');
  await only(['/api/save']);
  await search('');
});

test('요청 목록: 검색 칸에는 Search 만 적혀 있고, 유형 차림에서 체크를 풀면 그 유형이 목록에서 빠진다', { skip }, async () => {
  await click('.tab[data-view=requests]');
  await page.goto(`${site.url}/`);
  const types = () => panel.evaluate('[...new Set([...document.querySelectorAll(".req-row")].map((r) => r.children[4].textContent))].sort()');
  await until(async () => { const got = await types(); return got.includes('script') && got.includes('stylesheet') && got.includes('document'); }, 8000, 'the page resources');
  assert.equal(await panel.evaluate('document.querySelector("#search").placeholder'), 'Search');
  assert.equal(await text('#type-filter'), 'Type ▾');
  assert.equal(await panel.evaluate('document.querySelector("#type-menu").hidden'), true);
  await click('#type-filter');
  assert.deepEqual(await panel.evaluate('[document.querySelector("#type-menu").hidden, [...document.querySelectorAll("#type-menu input")].map((i) => [i.dataset.type, i.checked])]'),
    [false, [['doc', true], ['api', true], ['script', true], ['style', true], ['image', true], ['font', true], ['media', true], ['other', true]]]);
  // 차림이 목록 위에 제대로 떠 있다(가려지거나 화면 밖이 아니다)
  assert.equal(await panel.evaluate('(() => { const m = document.querySelector("#type-menu").getBoundingClientRect(); const b = document.querySelector("#type-filter").getBoundingClientRect(); return m.width > 100 && m.top >= b.bottom - 2 && m.top < b.bottom + 20 && document.elementFromPoint(m.left + 20, m.top + 16).closest("#type-menu") !== null; })()'), true);
  await click('#type-menu input[data-type=script]');
  await click('#type-menu input[data-type=style]');
  await until(async () => { const got = await types(); return !got.includes('script') && !got.includes('stylesheet'); }, 3000, 'the types to leave');
  assert.ok((await types()).includes('document'));
  assert.equal(await text('#type-filter'), 'Type 6/8 ▾');
  assert.match(await text('#req-count'), /^\d+ of \d+ requests$/);
  await click('#type-api');
  await until(async () => (await types()).every((type) => ['document', 'xhr', 'fetch'].includes(type)), 3000, 'docs and API only');
  await click('#type-all');
  await until(async () => (await types()).includes('script'), 3000, 'everything back');
  assert.equal(await text('#type-filter'), 'Type ▾');
  // 바깥을 누르면 닫힌다
  await panel.evaluate('document.querySelector("#req-count").click()');
  assert.equal(await panel.evaluate('document.querySelector("#type-menu").hidden'), true);
});

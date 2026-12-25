// 조각 4의 내보내기·가져오기: 모은 것을 파일로 내고, 지운 뒤 다시 읽으면 요청·발견·판정·메모가 돌아온다. 실제 Chrome 에 확장을 올려 본다.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startSite } from '../site/server.js';
import { chromePath, launchChrome, until } from './chrome.js';
import { openPanel } from './panel.js';

const extensionDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../extension');
const skip = chromePath() ? false : 'Chrome not found';

let site; let browser; let panel; let page; let exported;

before(async () => {
  if (skip) return;
  site = await startSite();
  browser = await launchChrome({ extensionDir });
  panel = await openPanel(browser, `${site.url}/`);
  page = panel.page;
  // 내려받기 대신, 내보낸 글을 잡아 둔다
  await panel.evaluate('(() => { window.__files = []; const make = URL.createObjectURL.bind(URL); URL.createObjectURL = (blob) => { blob.text().then((text) => window.__files.push(text)); return make(blob); }; })()');
});

after(async () => {
  await browser?.close();
  await site?.close();
});

const API = '/api/member/list';
const text = (selector) => panel.evaluate(`(document.querySelector(${JSON.stringify(selector)}) || {}).textContent || ""`);
const click = (selector) => panel.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
const count = async (view) => Number(await text(`.tab[data-view=${view}] .n`));
const rowOf = (title) => `[...document.querySelectorAll(".finding-row")].find((r) => r.querySelector(".title").textContent === ${JSON.stringify(title)} && r.querySelector(".place").textContent.endsWith(${JSON.stringify(API)}))`;
const lastFile = async () => { await until(() => panel.evaluate('window.__files.length > 0'), 5000, 'the exported file'); return JSON.parse(await panel.evaluate('window.__files.pop()')); };
// 파일을 고른 것처럼 가져오기 칸에 넣는다
const feed = (content) => panel.evaluate(`(() => { const dt = new DataTransfer(); dt.items.add(new File([${JSON.stringify(content)}], 'x.json', { type: 'application/json' })); const input = document.querySelector('#import-file'); input.files = dt.files; input.dispatchEvent(new Event('change')); })()`);

test('내보내면 요청, 발견과 판정, 메모가 파일 하나에 든다', { skip }, async () => {
  await page.goto(`${site.url}/member/list`);
  await until(() => panel.evaluate(`!!${rowOf('Phone number')}`), 8000, 'the findings');
  await panel.evaluate(`${rowOf('Phone number')}.click()`);
  await until(async () => (await text('.dhead .ftitle')) === 'Phone number', 5000, 'the detail');
  await click('.vbtn.fp');
  await until(() => panel.evaluate('!!document.querySelector("#dismissed")'), 5000, 'the verdict');
  await click('.tab[data-view=requests]');
  await panel.evaluate(`[...document.querySelectorAll(".req-row")].find((r) => r.children[2].textContent === ${JSON.stringify(API)}).click()`);
  await click('.dtab[data-tab=note]');
  await panel.evaluate('(() => { const a = document.querySelector("#note-text"); a.value = "확인 필요"; a.dispatchEvent(new Event("input")); })()');
  // 내보내기와 가져오기는 위 줄의 파일 단추 아래에 있다
  await click('#file');
  assert.deepEqual(await panel.evaluate('[document.querySelector("#file-pop").hidden, [...document.querySelectorAll("#file-pop .btn")].map((b) => b.id)]'), [false, ['export', 'report', 'import']]);
  await click('#export');
  exported = await lastFile();
  assert.deepEqual([exported.format, exported.version], ['devtools-pp', 1]);
  const api = exported.requests.find((r) => r.url.endsWith(API));
  assert.deepEqual([api.method, api.note, /"rrn":"\d{6}-\d{7}"/.test(api.body), api.reqBody], ['POST', '확인 필요', true, '{"page":1,"size":20}']);
  const phone = exported.findings.find((f) => f.rule === 'phone' && f.place.endsWith(API));
  assert.deepEqual([phone.verdict, phone.values.length, phone.requests], ['fp', 3, [api.id]]);
  assert.match(await text('#toast'), /Exported \d+ requests and \d+ findings/);
});

test('나무에서 가지를 골라 두면 거른 것만 낼 수 있다', { skip }, async () => {
  await click('.tab[data-view=requests]');
  await panel.evaluate('[...document.querySelectorAll(".tree-row")].find((r) => r.textContent.includes("api/")).click()');
  await click('#export');
  await until(() => panel.evaluate('!document.querySelector("#export-pop").hidden'), 3000, 'the choice');
  await click('#export-filtered');
  const some = await lastFile();
  assert.ok(some.requests.length > 0 && some.requests.length < exported.requests.length && some.requests.every((r) => r.url.includes('/api/')), JSON.stringify(some.requests.map((r) => r.url)));
  assert.ok(some.findings.every((f) => f.requests.length > 0));
});

test('지운 뒤 가져오면 요청, 발견, 판정, 메모가 돌아오고 캡처는 멈춰 있다', { skip }, async () => {
  const before = { requests: exported.requests.length, findings: await count('findings') };
  await click('#clear');
  await panel.evaluate('chrome.storage.local.set({ verdicts: {} })');
  await until(async () => (await count('findings')) === 0, 5000, 'the clear');
  await feed(JSON.stringify(exported));
  await until(async () => /Imported \d+ requests/.test(await text('#toast')), 5000, 'the import');
  await until(async () => (await count('findings')) === before.findings, 8000, 'the findings to come back');
  assert.match(await text('#toast'), new RegExp(`Imported ${before.requests} requests`));
  assert.match(await text('#dismissed .common-head'), /false positives and N\/A \(1\)/);
  assert.equal(await text('#capture'), 'Paused');
  await click('.tab[data-view=requests]');
  await until(() => panel.evaluate('document.querySelectorAll(".req-row .noted").length === 1'), 5000, 'the note mark');
  // 멈춰 있어 새 요청이 섞이지 않는다
  const shown = await count('requests');
  await page.evaluate('fetch("/api/time").then((r) => r.text())');
  await new Promise((done) => setTimeout(done, 700));
  assert.equal(await count('requests'), shown);
});

test('이 도구의 파일이 아니면 알리고 지금 것을 건드리지 않는다', { skip }, async () => {
  const shown = await count('requests');
  await feed('{"hello":1}');
  await until(async () => /not a DevTools\+\+ export file/.test(await text('#toast')), 5000, 'the error');
  await feed('garbage');
  await until(async () => /not JSON/.test(await text('#toast')), 5000, 'the error');
  assert.equal(await count('requests'), shown);
});

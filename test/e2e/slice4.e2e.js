// 조각 4: 발견의 정탐·오탐 처리와 내 규칙. 실제 Chrome 에 확장을 올려 본다.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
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
});

after(async () => {
  await browser?.close();
  await site?.close();
});

const shot = async (name) => { try { fs.writeFileSync(path.join(process.env.DTPP_SHOTS || os.tmpdir(), name), await panel.screenshot()); } catch { /* 그림은 없어도 된다 */ } };
const text = (selector) => panel.evaluate(`(document.querySelector(${JSON.stringify(selector)}) || {}).textContent || ""`);
const click = (selector) => panel.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
const type = (selector, value) => panel.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('input')); })()`);
// 위쪽 목록(오탐으로 접어 둔 것은 빼고)의 발견 제목
// '제목 @ 자리의 경로'
const listed = () => panel.evaluate('[...document.querySelectorAll("#findings > .finding-row")].map((r) => r.querySelector(".title").textContent + " @ " + r.querySelector(".place").textContent.split(" ").pop())');
const tabCount = async () => Number(await text('.tab[data-view=findings] .n'));
const API = '/api/member/list';
const rowOf = (title, where = API) => `[...document.querySelectorAll(".finding-row")].find((r) => r.querySelector(".title").textContent === ${JSON.stringify(title)} && r.querySelector(".place").textContent.endsWith(${JSON.stringify(where)}))`;
async function pick(title, where = API) {
  await until(() => panel.evaluate(`!!${rowOf(title, where)}`), 8000, `the finding ${title}`);
  await panel.evaluate(`${rowOf(title, where)}.click()`);
  await until(async () => (await text('.dhead .ftitle')) === title, 5000, 'the detail');
}

test('오탐으로 처리하면 목록과 수에서 빠져 아래에 접히고, 되돌릴 수 있다', { skip }, async () => {
  await page.goto(`${site.url}/member/list`);
  await until(async () => (await listed()).includes(`Email address @ ${API}`), 8000, 'the findings');
  const before = await tabCount();
  await pick('Email address');
  await click('.vbtn.fp');
  await until(async () => !(await listed()).includes(`Email address @ ${API}`), 5000, 'the finding to leave the list');
  assert.equal(await tabCount(), before - 1);
  assert.match(await text('#dismissed .common-head'), /Set aside: false positives and N\/A \(1\)/);
  assert.equal(await panel.evaluate('document.querySelector(".vbtn.fp").classList.contains("on")'), true);
  // 저장되어 있다(다시 열어도 남는다)
  const saved = await panel.evaluate('new Promise((done) => chrome.storage.local.get("verdicts", (v) => done(Object.entries(v.verdicts).map(([k, x]) => [k.split(" ")[0], x.v]))))');
  assert.deepEqual(saved, [['email', 'fp']]);
  // 접힌 것을 펴서 고르고, 다시 눌러 거둔다
  await click('#dismissed .common-head');
  await pick('Email address');
  await click('.vbtn.fp');
  await until(async () => (await listed()).includes(`Email address @ ${API}`), 5000, 'the finding to come back');
  assert.equal(await tabCount(), before);
  assert.equal(await panel.evaluate('!!document.querySelector("#dismissed")'), false);
});

test('해당 없음으로 처리하면 오탐처럼 목록과 수에서 빠지고, 접힌 줄에 해당 없음이라고 적힌다', { skip }, async () => {
  const before = await tabCount();
  await pick('Email address');
  assert.deepEqual(await panel.evaluate('[...document.querySelectorAll(".vbtn")].map((b) => b.textContent)'), ['Confirmed', 'False positive', 'N/A']);
  await click('.vbtn.na');
  await until(async () => !(await listed()).includes(`Email address @ ${API}`), 5000, 'the finding to leave the list');
  assert.equal(await tabCount(), before - 1);
  assert.match(await text('#dismissed .common-head'), /Set aside: false positives and N\/A \(1\)/);
  const saved = await panel.evaluate('new Promise((done) => chrome.storage.local.get("verdicts", (v) => done(Object.entries(v.verdicts).map(([k, x]) => [k.split(" ")[0], x.v]))))');
  assert.deepEqual(saved, [['email', 'na']]);
  if (!(await panel.evaluate('!!document.querySelector("#dismissed .finding-row")'))) await click('#dismissed .common-head');      // 앞의 시험이 펴 두었을 수 있다
  assert.equal(await panel.evaluate('document.querySelector("#dismissed .finding-row .verdict").textContent'), 'N/A');
  await pick('Email address');
  await click('.vbtn.na');
  await until(async () => (await listed()).includes(`Email address @ ${API}`), 5000, 'the finding to come back');
  assert.equal(await tabCount(), before);
});

test('정탐으로 표시하면 줄에 표시가 붙는다', { skip }, async () => {
  await pick('Resident registration no.');
  await click('.vbtn.tp');
  await until(() => panel.evaluate(`!!${rowOf('Resident registration no.')}.querySelector(".verdict")`), 5000, 'the mark');
  assert.match(await panel.evaluate(`${rowOf('Resident registration no.')}.querySelector(".verdict").textContent`), /confirmed/);
  assert.equal(await panel.evaluate('document.querySelector(".vbtn.tp").classList.contains("on")'), true);
});

test('내 규칙을 더하면 이미 모은 요청에서도 잡아 발견으로 보인다', { skip }, async () => {
  await click('#rules-open');
  await until(() => panel.evaluate('!document.querySelector("#rules").hidden'), 3000, 'the rules dialog');
  assert.equal(await panel.evaluate('document.querySelector("#rule-save").disabled'), true);
  await type('#rule-name', 'Corp mail');
  await type('#rule-pattern', '(');
  assert.match(await text('#rule-error'), /not a valid regular expression/);
  assert.equal(await panel.evaluate('document.querySelector("#rule-save").disabled'), true);
  await type('#rule-pattern', '[a-z]+@corp\\.example');
  await type('#rule-test', 'to hong@corp.example and kim@corp.example, not x@other.example');
  assert.match(await text('#rule-hits'), /Catches 2: hong@corp\.example, kim@corp\.example/);
  await shot('dtpp-slice4-rules.png');
  await click('#rule-save');
  assert.match(await text('#rules-list'), /Corp mail.*\/\[a-z\]\+@corp\\\.example\/.*response body/);
  await click('#rules-close');
  await pick('Corp mail');
  assert.equal(await text('.dhead .kind'), 'CUSTOM');
  assert.match(await panel.evaluate(`${rowOf('Corp mail')}.textContent`), /3 values/);
  await until(async () => /@corp\.example$/.test(await text('.message mark.focus')), 5000, 'the match in the message');
  assert.match(await text('.chip[data-group=custom]'), /My rules 2/);
  await shot('dtpp-slice4-custom.png');
});

test('규칙의 정규식 칸을 끄면 글자 그대로, 대소문자 무시를 켜면 가리지 않고 찾는다', { skip }, async () => {
  await click('#rules-open');
  assert.deepEqual(await panel.evaluate('[document.querySelector("#rule-regex").checked, document.querySelector("#rule-nocase").checked]'), [true, false]);
  await type('#rule-name', 'Plain');
  await type('#rule-test', 'a.b(1) A.B(1) axb1');
  await type('#rule-pattern', 'A.B(');
  assert.match(await text('#rule-error'), /not a valid regular expression/);
  await click('#rule-regex');
  assert.equal(await text('#rule-error'), '');
  assert.match(await text('#rule-hits'), /Catches 1: A\.B\(/);
  await click('#rule-nocase');
  assert.match(await text('#rule-hits'), /Catches 2: a\.b\(, A\.B\(/);
  await shot('dtpp-slice4-plain.png');
  await click('#rule-save');
  const row = '[...document.querySelectorAll("#rules-list .rules-row")].find((r) => r.textContent.includes("Plain"))';
  assert.match(await panel.evaluate(`${row}.textContent`), /“A\.B\(”.*ignore case/);
  // 고치기로 열면 체크 칸도 돌아온다
  await panel.evaluate(`${row}.querySelector('[data-act=edit]').click()`);
  assert.deepEqual(await panel.evaluate('[document.querySelector("#rule-regex").checked, document.querySelector("#rule-nocase").checked]'), [false, true]);
  await panel.evaluate(`${row}.querySelector('[data-act=delete]').click()`);
  await click('#rules-close');
});

test('새로 들어오는 응답에도 걸리고, 규칙을 지우면 발견이 사라진다', { skip }, async () => {
  await page.goto(`${site.url}/member/view?memberNo=1042`);
  await until(async () => (await listed()).includes('Corp mail @ /member/view'), 8000, 'the new place');
  await click('#rules-open');
  await click('#rules-list [data-act=delete]');
  await click('#rules-close');
  await until(async () => !(await listed()).some((line) => line.startsWith('Corp mail')), 8000, 'the custom findings to go');
  assert.equal(await panel.evaluate('!!document.querySelector(".chip[data-group=custom]")'), false);
  assert.deepEqual(await panel.evaluate('new Promise((done) => chrome.storage.local.get("customRules", (v) => done(v.customRules)))'), []);
});

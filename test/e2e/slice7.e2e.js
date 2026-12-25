// 보고서: 파일 단추의 "보고서 (HTML)"을 누르면 발견과 잡은 자리가 든 HTML 파일 하나가 나온다. 실제 Chrome 에 확장을 올려 본다.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { writeFileSync } from 'node:fs';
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
  // 내려받기 대신, 낸 글과 파일 이름을 잡아 둔다
  await panel.evaluate(`(() => {
    window.__files = []; window.__names = [];
    const make = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob) => { blob.text().then((text) => window.__files.push(text)); return make(blob); };
    const press = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () { if (this.download) window.__names.push(this.download); return press.call(this); };
  })()`);
});

after(async () => {
  await browser?.close();
  await site?.close();
});

const API = '/api/member/list';
const text = (selector) => panel.evaluate(`(document.querySelector(${JSON.stringify(selector)}) || {}).textContent || ""`);
const click = (selector) => panel.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
const rowOf = (title) => `[...document.querySelectorAll(".finding-row")].find((r) => r.querySelector(".title").textContent === ${JSON.stringify(title)} && r.querySelector(".place").textContent.endsWith(${JSON.stringify(API)}))`;

test('보고서를 누르면 발견과 잡은 자리가 든 HTML 파일이 나온다', { skip }, async () => {
  await page.goto(`${site.url}/member/list`);
  await until(() => panel.evaluate(`!!${rowOf('Phone number')}`), 8000, 'the findings');
  await click('#file');
  await click('#report');
  await until(() => panel.evaluate('window.__files.length > 0'), 5000, 'the report file');
  const html = await panel.evaluate('window.__files.pop()');
  if (process.env.REPORT_OUT) writeFileSync(process.env.REPORT_OUT, html);
  assert.match(html, /^<!doctype html>/);
  assert.ok(html.includes('Phone number') && html.includes(API));
  assert.match(html, /<mark>[^<]+<\/mark>/);
  assert.ok(!html.includes('<script'));
  assert.match(await panel.evaluate('window.__names.pop()'), /^devtools-pp-report-.*\.html$/);
  assert.match(await text('#toast'), /Report saved: \d+ findings/);
  assert.equal(await panel.evaluate('document.querySelector("#file-pop").hidden'), true);
});

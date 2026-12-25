// 조각 2: Crawl. 화면을 눌러 가며 모으되, 허락하지 않은 쓰기는 서버에 닿지 않는다. 실제 Chrome 에 확장을 올려 본다.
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
const CRAWL_MS = 240000;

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

const PHASE = `(() => { const b = document.querySelector('#cbar'); if (!b || b.hidden) return 'idle'; const t = b.querySelector('b').textContent;
  return t.includes('Crawling') ? 'running' : t.includes('waiting for you') ? 'waiting' : t.includes('Before the crawl') ? 'asking-before' : t.includes('paused') ? 'paused' : 'done'; })()`;
const phase = () => panel.evaluate(PHASE);
const barText = () => panel.evaluate('(document.querySelector("#cbar") || {}).textContent || ""');
const held = () => panel.evaluate('[...document.querySelectorAll("#held-list .hrow")].map((r) => r.querySelector(".path").textContent)');
const findingTitles = () => panel.evaluate('[...document.querySelectorAll(".finding-row .title")].map((e) => e.textContent)');
const writePaths = () => [...new Set(site.writes().map((w) => w.path))];
const shot = async (name) => { try { fs.writeFileSync(path.join(process.env.DTPP_SHOTS || os.tmpdir(), name), await panel.screenshot()); } catch { /* 그림은 없어도 된다 */ } };

async function startCrawl(writes) {
  assert.equal(await panel.evaluate('document.querySelector("#crawl").textContent'), '▶ Crawl');
  await panel.evaluate('document.querySelector("#crawl").click()');
  await until(() => panel.evaluate('!!document.querySelector("#crawl-start:not([hidden]) #crawl-go")'), 5000, 'the start window');
  if (writes) await panel.evaluate(`document.querySelector("#crawl-writes-${writes}").click()`);
  await panel.evaluate('document.querySelector("#crawl-go").click()');
  await until(async () => (await phase()) !== 'idle' && (await phase()) !== 'done', 8000, 'the crawl to start');
}

const forgetAnswers = async () => {
  await panel.evaluate('document.querySelector(".tab[data-view=held]").click()');
  await until(async () => {
    await panel.evaluate('(document.querySelector("#held-kept .kept-row button") || { click() {} }).click()');
    return panel.evaluate('!document.querySelector("#held-kept .kept-row")');
  }, 8000, 'the remembered answers to clear');
};
const crawlLog = async () => {
  await panel.evaluate('document.querySelector("#crawl-details").click()');
  const log = await until(() => panel.evaluate('(document.querySelector("#crawl-log:not([hidden])") || {}).textContent'), 4000, 'the crawl log');
  await panel.evaluate('document.querySelector("#crawl-details").click()');
  return log;
};

// 끝날 때까지 Held 에 올라오는 것을 정한다. send 에 든 글이 경로에 있으면 Send, 아니면 Drop. 물어 온 경로를 차례대로 돌려준다.
async function drive(send = []) {
  const asked = [];
  const end = Date.now() + CRAWL_MS;
  for (;;) {
    const now = await phase();
    if (now === 'done') return asked;
    if (now === 'paused') throw new Error(`crawl paused: ${await barText()}`);
    if (Date.now() > end) { await shot('dtpp-slice2-timeout.png'); throw new Error(`crawl did not finish: ${await barText()}`); }
    const clicked = await panel.evaluate(`(() => {
      const row = document.querySelector('#held-list .hrow');
      if (!row) return null;
      const where = row.querySelector('.path').textContent;
      row.querySelector(${JSON.stringify(send)}.some((s) => where.includes(s)) ? '[data-act=send]' : '[data-act=drop]').click();
      return where;
    })()`);
    if (clicked) asked.push(clicked);
    await sleep(clicked ? 150 : 400);
  }
}

test('시작 창은 무엇을 하는지 알리고, 이미 보낸 쓰기를 먼저 묻는다', { skip }, async () => {
  // 서비스 워커가 화면을 맡게 해 둔다. 그리고 사람이 돌아다니는 동안 화면이 조회용 POST 를 보낸다
  await page.goto(`${site.url}/offline`);
  await until(() => page.evaluate('navigator.serviceWorker.ready.then(() => !!navigator.serviceWorker.controller)'), 8000, 'the service worker');
  await page.goto(`${site.url}/member/list`);
  await page.goto(`${site.url}/`);
  await until(() => panel.evaluate('[...document.querySelectorAll(".tree-row")].some((r) => r.textContent.includes("member/list"))'), 8000, 'the capture');
  site.reset();

  await panel.evaluate('document.querySelector("#crawl").click()');
  await until(() => panel.evaluate('!!document.querySelector("#crawl-start:not([hidden]) #crawl-go")'), 5000, 'the start window');
  const text = await panel.evaluate('document.querySelector("#crawl-start").textContent');
  assert.match(text, /Writes \(POST, PUT, DELETE…\) follow your choice below\./);
  // 쓰기를 다루는 법은 셋이고, 창을 열 때마다 하나씩 묻기가 골라져 있다
  assert.deepEqual(await panel.evaluate('[...document.querySelectorAll("#crawl-writes input")].map((i) => [i.value, i.checked])'), [['ask', true], ['block', false], ['send', false]]);
  assert.ok(text.includes(`${site.url}/`), text);
  await shot('dtpp-slice2-start.png');
  await panel.evaluate('document.querySelector("#crawl-go").click()');
  await until(async () => (await phase()) === 'asking-before', 8000, 'the question before the crawl');
  await until(() => panel.evaluate('document.querySelector(".tab.on").dataset.view === "held"'), 4000, 'the Held view');
  assert.deepEqual(await until(async () => { const h = await held(); return h.length ? h : null; }, 4000, 'the held rows'), [`${new URL(site.url).host}/api/member/list`]);
  assert.match(await panel.evaluate('document.querySelector("#held-list .hint").textContent'), /read\?/);
  // Crawl 이 도는 동안에는 위 줄의 인터셉트 단추가 꺼져 있다
  assert.equal(await panel.evaluate('document.querySelector("#icpt-toggle").disabled'), true);
  assert.match(await panel.evaluate('document.querySelector("#icpt-toggle").title'), /crawl is running/);
  // 묻는 동안에는 아무것도 하지 않는다. 화면을 연 뒤 Chrome 이 스스로 보내는 둘은 뺀다: 서비스 워커의 갱신 확인(크롤 없이도 1.3초쯤 뒤에 온다)과 DevTools 가 찾는 설정 파일
  const byChrome = ['GET /sw.js', 'GET /.well-known/appspecific/com.chrome.devtools.json'];
  assert.deepEqual(site.seen().filter((line) => !byChrome.includes(line)), []);
});

test('Send 로 정한 조회용 POST 는 나가고, 나머지 쓰기는 서버에 닿지 않는다', { skip }, async () => {
  const asked = await drive(['/api/member/list']);
  await shot('dtpp-slice2-done.png');
  assert.deepEqual(writePaths(), ['/api/member/list']);
  for (const want of ['/api/member/list', '/board/write', '/member/update', '/api/offline/sync']) assert.ok(asked.some((a) => a.endsWith(want)), `${want}: ${asked.join(' | ')}`);
  assert.equal(new Set(asked).size, asked.length, `asked once each: ${asked.join(' | ')}`);
  const seen = site.seen();
  for (const screen of ['GET /member/list', 'GET /board', 'GET /admin/stat', 'GET /partner', 'GET /offline', 'GET /board/notice']) assert.ok(seen.includes(screen), `${screen}: ${[...new Set(seen)].join(' | ')}`);
  assert.ok(!seen.includes('GET /logout'), 'logout must not be opened');
  const bar = await barText();
  assert.match(bar, /Crawl finished/);
  assert.match(bar, /write endpoints? not sent/);
  assert.match(bar, /debugger detached/);
});

test('새 창으로 보내는 폼과 다른 사이트 프레임의 POST 도 막힌다', { skip }, async () => {
  assert.ok(site.seen().includes('GET /partner'));
  assert.deepEqual(site.writes().filter((w) => w.path.startsWith('other:') || w.path === '/board/popup'), []);
  assert.match(await barText(), /to other hosts blocked/);
  await panel.evaluate('document.querySelector("#crawl-details").click()');
  const log = await until(() => panel.evaluate('(document.querySelector("#crawl-log:not([hidden])") || {}).textContent'), 4000, 'the crawl log');
  for (const want of ['Screen 1: ', 'dialog closed (alert)', 'blocked, asking: POST', 'new window not opened']) assert.ok(log.includes(want), `${want}\n${log}`);
  await panel.evaluate('document.querySelector("#crawl-details").click()');
});

test('끝나면 탭이 시작 화면으로 돌아와 있고 디버거가 떨어져 있다', { skip }, async () => {
  assert.equal(await page.evaluate('location.href'), `${site.url}/`);
  // 붙잡기가 꺼졌으면 화면의 쓰기가 다시 서버에 닿는다
  await page.evaluate('fetch("/api/probe", { method: "POST", body: "x" }).then((r) => r.status)');
  assert.ok(writePaths().includes('/api/probe'));
  assert.equal(await panel.evaluate('document.querySelector("#crawl").textContent'), '▶ Crawl');
  assert.equal(await panel.evaluate('document.querySelector("#icpt-toggle").disabled'), false);
});

test('Crawl 이 모은 요청과 발견이 보인다', { skip }, async () => {
  await panel.evaluate('document.querySelector(".tab[data-view=findings]").click()');
  const titles = await until(async () => { const t = await findingTitles(); return t.includes('Resident registration no.') ? t : null; }, 8000, 'the findings');
  assert.ok(titles.includes('Page blocked only by script'), titles.join(' | '));
  assert.match(await barText(), /\d+ new findings?/);
  await panel.evaluate('document.querySelector(".tab[data-view=requests]").click()');
  await until(() => panel.evaluate('document.querySelectorAll(".req-row").length > 10'), 4000, 'the request rows');
  assert.ok(await panel.evaluate('[...document.querySelectorAll(".req-row")].some((r) => r.textContent.includes("crawl"))'));
  // 막힌 쓰기는 보내지 않은 것으로 적힌다(폼 제출도)
  const search = (q) => panel.evaluate(`(() => { const i = document.querySelector('.search'); i.value = ${JSON.stringify(q)}; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await search(`${site.url}/board/write`);      // 전체 주소로 찾는다. 경로만 쓰면 그 폼이 본문에 든 /board 화면도 걸린다
  await until(() => panel.evaluate('[...document.querySelectorAll(".req-row")].every((r) => r.textContent.includes("/board/write")) && !!document.querySelector(".req-row.off")'), 4000, 'the blocked form post');
  assert.match(await panel.evaluate('document.querySelector(".req-row.off").textContent'), /not sent/);
  await search('');
});

test('다시 돌 때는 정해 둔 것을 묻지 않는다', { skip }, async () => {
  site.reset();
  await startCrawl();
  const asked = await drive();
  // 앞의 시험에서 화면이 보낸 /api/probe 만 새로 묻는다(돌기 전에)
  assert.deepEqual(asked.map((a) => a.replace(/^[^/]+/, '')), ['/api/probe']);
  assert.deepEqual(writePaths(), ['/api/member/list']);
  const kept = await panel.evaluate('[...document.querySelectorAll("#held-kept .kept-row")].map((r) => r.textContent)');
  assert.ok(kept.some((k) => k.startsWith('send') && k.includes('/api/member/list')) && kept.some((k) => k.startsWith('drop') && k.includes('/board/write')), kept.join(' | '));
});

test('전부 Drop 하면 쓰기가 하나도 서버에 닿지 않는다', { skip }, async () => {
  // 정해 둔 것을 모두 잊게 한다
  await panel.evaluate('document.querySelector(".tab[data-view=held]").click()');
  await until(async () => {
    await panel.evaluate('(document.querySelector("#held-kept .kept-row button") || { click() {} }).click()');
    return panel.evaluate('!document.querySelector("#held-kept .kept-row")');
  }, 8000, 'the remembered answers to clear');
  site.reset();
  await startCrawl();
  const asked = await drive();
  assert.ok(asked.length >= 4, asked.join(' | '));
  assert.deepEqual(site.writes(), []);
  assert.ok((await panel.evaluate('document.querySelector(".tab[data-view=requests] .n").textContent')) > 10);
});

test('묻지 않고 모두 막기: 한 번도 묻지 않고 끝나며 쓰기가 서버에 닿지 않는다', { skip }, async () => {
  await forgetAnswers();
  site.reset();
  await startCrawl('block');
  assert.deepEqual(await drive(), []);
  assert.deepEqual(site.writes(), []);
  const log = await crawlLog();
  for (const want of ['Writes: blocked without asking', 'not sent (writes are blocked): POST']) assert.ok(log.includes(want), `${want}\n${log}`);
});

test('묻지 않고 모두 보내기: 한 번도 묻지 않고 끝나며 쓰기가 서버에 닿는다. 삭제는 가지 않고, 범위 밖도 여전히 막힌다', { skip }, async () => {
  site.reset();
  await startCrawl('send');
  assert.deepEqual(await drive(), []);
  const paths = writePaths();
  assert.ok(paths.includes('/api/member/list') && paths.includes('/board/write'), paths.join(' | '));
  assert.deepEqual(paths.filter((p) => p.startsWith('other:') || /delete|logout/.test(p)), []);
  const log = await crawlLog();
  for (const want of ['Writes: sent without asking', 'sent without asking: POST']) assert.ok(log.includes(want), `${want}\n${log}`);
  // 기억해 둔 답은 생기지 않는다. 다음에 창을 열면 다시 하나씩 묻기다
  assert.equal(await panel.evaluate('!document.querySelector("#held-kept .kept-row")'), true);
  await panel.evaluate('document.querySelector("#crawl").click()');
  await until(() => panel.evaluate('!!document.querySelector("#crawl-start:not([hidden]) #crawl-go")'), 5000, 'the start window');
  assert.equal(await panel.evaluate('document.querySelector("#crawl-writes-ask").checked'), true);
  await panel.evaluate('document.querySelector("#crawl-cancel").click()');
});

test('지금 화면이 Scope 밖이면 시작 창이 알리고 시작하지 못하게 한다', { skip }, async () => {
  const setScope = (text) => panel.evaluate(`(() => { const s = document.querySelector('#scope'); s.value = ${JSON.stringify(text)}; s.dispatchEvent(new Event('change')); return s.value; })()`);
  const before = await panel.evaluate('document.querySelector("#scope").value');
  await setScope('elsewhere.example');
  await panel.evaluate('document.querySelector("#crawl").click()');
  await until(() => panel.evaluate('!!document.querySelector("#crawl-start:not([hidden]) #crawl-go")'), 5000, 'the start window');
  assert.deepEqual(await panel.evaluate('[!!document.querySelector("#crawl-outside"), document.querySelector("#crawl-go").disabled]'), [true, true]);
  await panel.evaluate('document.querySelector("#crawl-cancel").click()');
  await setScope(before);
});

test('Crawl 중에 DevTools 를 닫으면 디버거가 떨어지고 쓰기가 닿지 않는다', { skip }, async () => {
  await panel.evaluate('document.querySelector(".tab[data-view=held]").click()');
  await until(async () => {
    await panel.evaluate('(document.querySelector("#held-kept .kept-row button") || { click() {} }).click()');
    return panel.evaluate('!document.querySelector("#held-kept .kept-row")');
  }, 8000, 'the remembered answers to clear');
  // 앞의 시험(모두 보내기)이 보낸 쓰기가 기록에 남아 있으면 돌기 전에 다 물어 버린다. 기록을 비우고 시작한다
  await panel.evaluate('document.querySelector("#clear").click()');
  site.reset();
  await startCrawl();
  // 돌기 전에 묻는 것은 Drop 하고, 돌다가 막혀서 물을 때까지 기다린다
  await until(async () => {
    const now = await phase();
    if (now === 'asking-before') await panel.evaluate('(document.querySelector("#held-list .hrow [data-act=drop]") || { click() {} }).click()');
    return now === 'waiting';
  }, 90000, 'the crawl to ask');
  await panel.closeDevTools();
  // 뒷정리가 끝나면 붙잡기가 사라져 화면의 쓰기가 서버에 닿는다. 그 전의 것은 하나도 닿지 않았다
  await until(async () => {
    await page.evaluate('fetch("/api/probe", { method: "POST", body: "x" }).then((r) => r.status, () => 0)').catch(() => 0);
    return site.writes().some((w) => w.path === '/api/probe');
  }, 8000, 'the debugger to detach');
  assert.deepEqual(writePaths(), ['/api/probe']);
});

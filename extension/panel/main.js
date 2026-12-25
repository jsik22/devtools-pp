// 패널 조립. 저장소를 만들고, 캡처를 켜고, 화면을 붙인다.
import { createStore } from './state.js';
import { startCapture } from './capture.js';
import { startDetection, SCREEN_TEXT } from './detection.js';
import { createRunner } from './detect/runner.js';
import { createBodyCache } from './crawl/bodies.js';
import { createDebugger } from './debugger.js';
import { createDecisions } from './crawl/decisions.js';
import { createCrawl } from './crawl/crawl.js';
import { createLinks, uncalled } from './crawl/links.js';
import { createReplay } from './replay/replay.js';
import { createIntercept } from './intercept/intercept.js';
import { createVerdicts } from './detect/verdicts.js';
import { normalizeRules } from './detect/custom.js';
import { mountRules } from './views/rules.js';
import { setMuted } from './views/spots.js';
import { exportFile, importFile, exportName } from './lib/exchange.js';
import { reportFile, reportName } from './lib/report.js';
import { mountExchange } from './views/exchange.js';
import { filterRecords } from './views/tree-model.js';
import { createPad, noteBlock } from './lib/pad.js';
import { mountNotes } from './views/notes.js';
import { mountDecodeBar } from './views/decodebar.js';
import { mountInterceptBar } from './views/interceptbar.js';
import { parseScope, addToScope } from './lib/scope.js';
import { h, throttled } from './lib/dom.js';
import { getLang, setLang, t } from './lib/lang.js';
import { mountTopbar } from './views/topbar.js';
import { mountTree } from './views/tree.js';
import { mountRequests } from './views/requests.js';
import { mountFindings } from './views/findings.js';
import { mountDetail } from './views/detail.js';
import { mountHeld } from './views/held.js';
import { mountCrawlBar } from './views/crawlbar.js';
import { mountCrawlStart } from './views/crawlstart.js';

const $ = (id) => document.getElementById(id);
const store = createStore();
let scope = parseScope('');
let capture = null;
const bodies = createBodyCache({ now: Date.now });      // 디버거가 붙은 동안 응답 단계에서 받아 둔 본문

// ── 테마: DevTools 를 따른다 ──
function applyTheme(name) {
  document.documentElement.classList.toggle('dark', name === 'dark');
}
applyTheme(chrome.devtools.panels.themeName);
chrome.devtools.panels.setThemeChangeHandler?.(applyTheme);

// ── 화면 ──
const topbar = mountTopbar($('top'), store, {
  setScope,
  toggleCapture() {
    if (capture.capturing) capture.stop(); else capture.resume();
    return capture.capturing;
  },
  clear() { store.setUi({ selected: null, treeKey: null }); store.clear(); },
  fileMenu() { exchange.menuClicked(); },
  toggleLang() { applyLang(getLang() === 'ko' ? 'en' : 'ko'); chrome.storage.local.set({ lang: getLang() }); },
  crawl() {
    const { phase } = crawl.state;
    if (phase === 'idle' || phase === 'done') { if (crawlStart.shown) crawlStart.close(); else crawlStart.open(); } else crawl.stop();
  },
});
// 스크립트와 HTML 에 적혀 있으나 한 번도 불리지 않은 주소를 나무에 흐리게 올린다
const links = createLinks();
const tree = mountTree($('side'), store, {
  addHost: (host) => setScope(addToScope(scope.input, host)),
  uncalled: () => uncalled(links.found().filter((a) => scope.test(a.url)), store.records),
});

const refreshLists = throttled(() => {
  topbar.refresh({
    findings: detection.findings.list().groups.reduce((n, g) => n + g.findings.filter((f) => !verdicts.isMuted(f.key)).length, 0),
    requests: store.records.reduce((n, r) => n + (r.inScope ? 1 : 0), 0),
    held: crawl.state.held.length + intercept.state.held.length,
  });
  tree.refresh();
  findingsView.show(store.ui.view === 'findings');
  requests.show(store.ui.view === 'requests');
  heldView.show(store.ui.view === 'held');
  notesView.show(store.ui.view === 'notes');
  findingsView.refresh();
  requests.refresh();
  heldView.refresh();
  if (store.ui.selected?.type === 'finding') detail.refresh();     // 고른 발견에 응답이 더 붙었을 수 있다
});
for (const event of ['record', 'removed', 'cleared', 'reset']) store.on(event, refreshLists);
store.on('ui', () => { refreshLists(); detail.refresh(); });
store.on('changed', (id) => { detail.changed(id); const record = store.get(id); if (record && links.scan(record)) refreshLists(); });
store.on('cleared', () => links.clear());
store.on('removed', () => detail.refresh());
store.on('cleared', () => detail.refresh());

// ── 탐지: 워커에서 훑고, 화면 글과 견준다 ──
const detection = startDetection({
  store,
  makeRunner: (onResult) => createRunner({
    onSlow() {
      if (slowTold) return;
      slowTold = true;       // 규칙을 고칠 때까지 한 번만 알린다
      exchange.notify(t('One of your rules is too slow on some responses, so those were checked without your rules. Simplify the pattern (avoid nested repeats like (a+)+).', '내 규칙 가운데 느린 것이 있어, 일부 응답은 내 규칙 없이 살폈습니다. 정규식을 단순하게 고치세요((a+)+ 처럼 겹친 반복을 피합니다).'), true);
    },
    makeWorker: () => new Worker(new URL('./detect/worker.js', import.meta.url), { type: 'module' }),
    onResult,
  }),
  readScreen(done) {
    chrome.devtools.inspectedWindow.eval(SCREEN_TEXT, (value, exception) => done(exception || typeof value !== 'string' ? null : value));
  },
  getPage: () => capture?.page || '',
  onChange: refreshLists,
});

// 가운데 칸: Findings 와 Requests 가 자리를 나눠 쓴다
const views = { findings: h('div', { class: 'view' }), requests: h('div', { class: 'view', hidden: true }), held: h('div', { class: 'view', hidden: true }), notes: h('div', { class: 'view', hidden: true }) };
$('mid').append(views.findings, views.requests, views.held, views.notes);
// 메모장: 확장 저장소에 남는 글 하나
const pad = createPad({ storage: chrome.storage.local });
const notesView = mountNotes(views.notes, pad, (text) => download(`devtools-pp-notes-${new Date().toISOString().slice(0, 10)}.md`, text, 'text/markdown'));
pad.load().then(() => notesView.refresh());
// 정탐·오탐 판정과 내 규칙. 둘 다 저장해 두어 다시 열어도 남는다
const verdicts = createVerdicts({ storage: chrome.storage.local });
setMuted((key) => verdicts.isMuted(key));
let customRules = [];
let slowTold = false;
const rulesView = mountRules(document.querySelector('.app'), {
  list: () => customRules,
  save(rules) {
    customRules = normalizeRules(rules);
    slowTold = false;
    chrome.storage.local.set({ customRules });
    detection.setCustom(customRules);
  },
});
const findingsView = mountFindings(views.findings, store, detection.findings, { verdicts, openRules: () => (rulesView.shown ? rulesView.close() : rulesView.open()) });
const requests = mountRequests(views.requests, store);

// ── Crawl: 디버거를 붙여 화면을 눌러 가며 모은다. 쓰기 요청은 막고 묻는다 ──
const tabId = chrome.devtools.inspectedWindow.tabId;
const dbg = createDebugger({ chrome, tabId });
const crawl = createCrawl({
  dbg, store, bodies, tabId,
  findings: detection.findings,
  makeDecisions: (origin) => createDecisions({ storage: chrome.storage.local, origin }),
  scope: { get: () => scope, set: setScope },
  devtools: chrome.devtools,
  tabs: chrome.tabs,
  capture: { resume() { capture.resume(); topbar.setCapturing(true); } },
  blocked: () => (intercept.state.on || intercept.state.turning ? t('Intercept is on. Turn it off to start a crawl.', '인터셉트가 켜져 있습니다. 크롤을 시작하려면 인터셉트를 끄세요.')
    : replay.sending !== null ? t('A request is being resent. Start the crawl when it is done.', '요청을 다시 보내는 중입니다. 끝난 뒤에 크롤을 시작하세요.') : ''),
});
// ── Replay: 고친 요청을 검사 중인 탭이 다시 보낸다 ──
const evalInTab = (expression) => new Promise((resolve) => {
  try { chrome.devtools.inspectedWindow.eval(expression, (value, exception) => resolve(exception ? null : value)); } catch { resolve(null); }
});
const crawling = () => !(crawl.state.phase === 'idle' || crawl.state.phase === 'done');
// ── Intercept: 켜 둔 동안 범위 안의 요청을 멈춰 Held 에 올린다. Crawl 과 함께 돌리지 않는다 ──
const intercept = createIntercept({
  dbg,
  inScope: (url) => scope.test(url),
  busy: () => (crawling() ? t('A crawl is running. Stop it before turning Intercept on.', '크롤이 도는 중입니다. 인터셉트를 켜려면 먼저 크롤을 멈추세요.')
    : replay.sending !== null ? t('A request is being resent. Turn Intercept on when it is done.', '요청을 다시 보내는 중입니다. 끝난 뒤에 인터셉트를 켜세요.') : ''),
});
// 인터셉트의 단추는 위 줄의 Crawl 옆에 둔다(어느 탭에서든 보인다)
const interceptBar = mountInterceptBar(document.querySelector('.app'), intercept, (text, bad) => exchange.notify(text, bad));
$('crawl').after(...interceptBar.buttons);
const replay = createReplay({
  evalInTab, dbg, store,
  busy(locked) {
    if (crawling()) return t('A crawl is running. Stop it first.', '크롤이 도는 중입니다. 먼저 멈추세요.');
    // 잠긴 헤더를 바꾸려면 붙잡기를 따로 걸어야 하는데, 인터셉트가 이미 걸어 쓰고 있다
    if (locked && (intercept.state.on || intercept.state.turning)) return t('Intercept is on. Turn it off to resend with a changed Cookie, Origin, Referer or User-Agent — or change them in the stopped request instead.',
      '인터셉트가 켜져 있습니다. Cookie, Origin, Referer, User-Agent 를 바꿔 다시 보내려면 인터셉트를 끄세요 — 또는 멈춘 요청에서 바꾸세요.');
    return '';
  },
});
const detail = mountDetail($('detail'), store, detection.findings, {
  held: (key) => crawl.state.held.find((item) => item.key === key) || null,
  replay,
  intercept,
  verdicts,
  setVerdict: async (key, verdict) => { await verdicts.set(key, verdict); store.emit('reset'); detail.refresh(); },
  openResource: (url, line, col) => chrome.devtools.panels.openResource(url, line, col, () => {}),
  noteChanged: () => refreshLists(),
  async sendToNotes(record) {
    await pad.append(noteBlock(record));
    exchange.notify(t('Added to Notes.', '메모장에 붙였습니다.'));
  },
});
mountDecodeBar($('detail'));
const heldView = mountHeld(views.held, store, crawl, intercept);
const crawlBar = mountCrawlBar($('crawlbar'), crawl, { review: () => store.setUi({ view: 'held' }) });
const crawlStart = mountCrawlStart(document.querySelector('.app'), { probe: () => crawl.probe(), scopeText: () => scope.input, start: async (writes) => {
  await crawl.start({ writes });
  if (crawl.state.phase === 'idle' && crawl.state.note) exchange.notify(crawl.state.note, true);
} });
let heldBefore = 0;
crawl.on(() => {
  const { phase, held } = crawl.state;
  topbar.setCrawling(!(phase === 'idle' || phase === 'done'));
  interceptBar.setBlocked(crawling());          // Crawl 이 도는 동안에는 인터셉트를 켤 수 없다
  // 물을 것이 새로 생기면 Held 로 데려간다
  if (held.length && !heldBefore) store.setUi({ view: 'held', selected: { type: 'held', key: held[0].key } });
  else if (store.ui.selected?.type === 'held' && !held.some((item) => item.key === store.ui.selected.key)) store.setUi({ selected: held.length ? { type: 'held', key: held[0].key } : null });
  heldBefore = held.length;
  crawlBar.refresh();
  refreshLists();
  detail.refresh();
});

let stoppedBefore = 0;
let lostTold = false;
intercept.on(() => {
  const { held } = intercept.state;
  interceptBar.refresh();
  topbar.setCrawlBlocked(intercept.state.on || intercept.state.turning);
  if (intercept.state.on && crawlStart.shown) crawlStart.close();       // 열어 둔 시작 창으로 Crawl 을 시작하지 못하게     // 인터셉트가 켜져 있으면 Crawl 을 시작할 수 없다
  if (intercept.state.note === 'lost' && !lostTold) exchange.notify(t('The debugger was detached, so Intercept turned off. What it was holding went through.', '디버거가 떨어져 인터셉트가 꺼졌습니다. 멈춰 두었던 것은 그대로 나갔습니다.'), true);
  lostTold = intercept.state.note === 'lost';
  const sel = store.ui.selected;
  // 처음 멈춘 것이 생기면 Held 로 데려간다. 보던 것이 나가면 다음 것을 고른다.
  if (held.length && !stoppedBefore) store.setUi({ view: 'held', selected: { type: 'icpt', key: held[0].id } });
  else if (sel?.type === 'icpt' && !held.some((item) => item.id === sel.key)) store.setUi({ selected: held.length ? { type: 'icpt', key: held[0].id } : null });
  stoppedBefore = held.length;
  refreshLists();
  detail.refresh();
});

// ── 내보내기·가져오기: 모은 것을 JSON 파일 하나로 내고 다시 읽는다 ──
function download(name, text, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
const exchange = mountExchange(document.querySelector('.app'), {
  counts() {
    const filtered = store.ui.treeKey || store.ui.search || store.ui.hideTypes?.length ? filterRecords(store.records, store.ui).length : null;
    return { all: store.records.length, filtered };
  },
  exportNow(onlyFiltered) {
    const only = onlyFiltered ? new Set(filterRecords(store.records, store.ui).map((r) => r.id)) : null;
    const page = capture?.page || '';
    const file = exportFile({ records: store.records, findings: detection.findings.list(), verdictOf: (key) => verdicts.get(key), customRules, crawlLines: crawl.state.lines,
      scope: scope.input, page, extensionVersion: chrome.runtime.getManifest().version, only });
    download(exportName(page || file.requests[0]?.url || ''), JSON.stringify(file));
    exchange.notify(t(`Exported ${file.requests.length} requests and ${file.findings.length} findings. Nothing is masked — the file holds cookies and bodies as captured.`,
      `요청 ${file.requests.length}개와 발견 ${file.findings.length}개를 내보냈습니다. 가린 것이 없습니다 — 쿠키와 본문이 캡처한 그대로 들어 있습니다.`));
  },
  // 보고서: 발견과 판정, 잡은 자리를 HTML 파일 하나로. 늘 전부를 낸다
  reportNow() {
    const page = capture?.page || '';
    const { html, shown, setAside } = reportFile({ records: store.records, findings: detection.findings.list(), verdictOf: (key) => verdicts.get(key),
      scope: scope.input, page, extensionVersion: chrome.runtime.getManifest().version });
    download(reportName(page || store.records[0]?.url || ''), html, 'text/html');
    exchange.notify(t(`Report saved: ${shown} findings (${setAside} set aside). Nothing is masked.`, `보고서를 저장했습니다: 발견 ${shown}개(제외 ${setAside}개). 가린 것이 없습니다.`));
  },
  async importText(text) {
    const got = importFile(text);
    const bad = { json: t('This file is not JSON.', 'JSON 파일이 아닙니다.'), format: t('This is not a DevTools++ export file.', 'DevTools++ 가 내보낸 파일이 아닙니다.'),
      version: t('This file was made by a newer DevTools++. Update the extension to open it.', '더 새 DevTools++ 가 만든 파일입니다. 확장을 올린 뒤 여세요.') }[got.error];
    if (bad) return exchange.notify(bad, true);
    if (!got.records.length) return exchange.notify(t('The file has no requests.', '파일에 요청이 없습니다.'), true);
    if (crawling() || intercept.state.on) return exchange.notify(t('Stop the crawl and turn Intercept off before importing.', '가져오기 전에 크롤을 멈추고 인터셉트를 끄세요.'), true);
    // 지금 것과 섞이지 않게 캡처를 멈추고 비운 뒤 채운다
    capture.stop();
    topbar.setCapturing(false);
    store.setUi({ selected: null, treeKey: null });
    store.clear();
    const mine = new Set(customRules.map((rule) => rule.id));
    const added = got.customRules.filter((rule) => !mine.has(rule.id));
    if (added.length) {
      customRules = normalizeRules([...customRules, ...added]);
      chrome.storage.local.set({ customRules });
      detection.setCustom(customRules);
    }
    for (const [key, verdict] of got.verdicts) await verdicts.set(key, verdict);
    setScope(got.scope);
    for (const record of got.records) {
      record.inScope = scope.test(record.url);
      if (!record.inScope) record.light = true;
      store.add(record);
    }
    store.setUi({ view: 'findings' });
    return exchange.notify(t(`Imported ${got.records.length} requests${got.kind === 'old' ? ' (old format: requests only)' : ''}. Capture is paused so new traffic does not mix in; press Paused to resume.`,
      `요청 ${got.records.length}개를 가져왔습니다${got.kind === 'old' ? '(예전 형식: 요청만)' : ''}. 새 요청이 섞이지 않게 캡처를 멈췄습니다. 이어서 캡처하려면 멈춤 단추를 누르세요.`));
  },
});

// ── 언어: 영어와 한글을 오간다. 캡처한 것과 Crawl 은 그대로 두고 글만 다시 그린다 ──
function applyLang(next) {
  setLang(next);
  document.documentElement.lang = getLang();
  detection.findings.retitle();
  if (crawlStart.shown) crawlStart.open();
  if (rulesView.shown) rulesView.open();
  crawlBar.refresh();
  refreshLists();
  detail.refresh();
}

// ── Scope ──
function setScope(text) {
  scope = parseScope(text);
  topbar.setScopeText(scope.input);
  chrome.storage.local.set({ scope: scope.input });
  for (const record of store.records) record.inScope = scope.test(record.url);
  store.emit('reset');
}

// ── 칸 너비: 사이의 띠를 끌어 바꾼다 ──
function wireGutters(saved) {
  const body = $('body');
  for (const [name, value] of Object.entries(saved || {})) body.style.setProperty(`--${name}`, value);
  for (const gutter of body.querySelectorAll('.gutter')) {
    gutter.addEventListener('pointerdown', (down) => {
      const which = gutter.dataset.gutter;
      gutter.setPointerCapture(down.pointerId);
      gutter.classList.add('drag');
      const move = (e) => {
        const box = body.getBoundingClientRect();
        const px = which === 'side' ? e.clientX - box.left : box.right - e.clientX;
        body.style.setProperty(`--${which}`, `${Math.max(140, Math.min(px, box.width - 320))}px`);
      };
      const up = () => {
        gutter.removeEventListener('pointermove', move);
        gutter.classList.remove('drag');
        chrome.storage.local.set({ layout: { side: body.style.getPropertyValue('--side'), detail: body.style.getPropertyValue('--detail') } });
      };
      gutter.addEventListener('pointermove', move);
      gutter.addEventListener('pointerup', up, { once: true });
    });
  }
}

// ── 시작: 저장해 둔 Scope 를 읽은 뒤에 캡처를 켠다(처음 채우는 요청부터 범위가 맞도록) ──
// 다른 DevTools 창이 저장한 판정·메모장·내 규칙을 받는다(서로 덮어쓰지 않게)
chrome.storage.onChanged?.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.verdicts) verdicts.load().then(() => { refreshLists(); detail.refresh(); });
  if (changes.notes) pad.sync();
  if (changes.customRules) {
    const next = normalizeRules(changes.customRules.newValue);
    if (JSON.stringify(next) !== JSON.stringify(customRules)) { customRules = next; slowTold = false; detection.setCustom(customRules); }
  }
});
chrome.storage.local.get(['scope', 'layout', 'lang', 'customRules'], (saved) => {
  customRules = normalizeRules(saved?.customRules);
  detection.setCustom(customRules);
  verdicts.load().then(() => { refreshLists(); detail.refresh(); });
  applyLang(saved?.lang || (String(navigator.language).toLowerCase().startsWith('ko') ? 'ko' : 'en'));
  scope = parseScope(saved?.scope || '');
  topbar.setScopeText(scope.input);
  wireGutters(Object.fromEntries(Object.entries(saved?.layout || {}).filter(([, v]) => v)));
  capture = startCapture({
    devtools: chrome.devtools,
    store,
    getScope: () => scope,
    getBy: (entry) => (replay.claim(entry) ? 'replay' : crawl.by()),
    takeBody: (record) => bodies.take(record),
  });
  refreshLists();
  detail.refresh();
});

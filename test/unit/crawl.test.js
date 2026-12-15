import test from 'node:test';
import assert from 'node:assert/strict';
import { seenWrites, summarize, createCrawl } from '../../extension/panel/crawl/crawl.js';
import { createDecisions } from '../../extension/panel/crawl/decisions.js';
import { parseScope } from '../../extension/panel/lib/scope.js';

const tick = () => new Promise((resolve) => setImmediate(resolve));
const rec = (method, path, status, by, more = {}) => ({ method, url: `https://h.io${path}`, status, by, inScope: true, reqBody: null, reqMime: '', notSent: false, ...more });
const item = (key, more = {}) => ({ key, method: 'POST', url: 'https://h.io/api/x', body: '', mime: '', guess: { label: "can't tell", why: '' }, at: 0, ...more });

test('이미 보낸 쓰기를 열쇠별로 하나씩 모은다', () => {
  const rs = [rec('POST', '/api/menu/list', 200, 'you'), rec('POST', '/api/menu/list', 200, 'you'), rec('POST', '/api/save', 0, 'you', { notSent: true }), rec('GET', '/main', 200, 'you'), rec('POST', '/api/auth/refresh', 200, 'you')];
  assert.deepEqual(seenWrites(rs, { inScope: () => true, decision: () => undefined }).map((i) => i.key), ['POST h.io /api/menu/list {}', 'POST h.io /api/auth/refresh {}']);
  assert.deepEqual(seenWrites(rs, { inScope: () => true, decision: () => 'send' }), []);
  assert.deepEqual(seenWrites(rs, { inScope: () => false, decision: () => undefined }), []);
  const one = seenWrites([rec('POST', '/svc', 200, 'you', { reqBody: 'cmd=save&a=1', reqMime: 'application/x-www-form-urlencoded' })], { inScope: () => true, decision: () => undefined })[0];
  assert.deepEqual([one.key, one.method, one.url, one.body, one.guess.label], ['POST h.io /svc {a,cmd=save}', 'POST', 'https://h.io/svc', 'cmd=save&a=1', 'write?']);
});

test('끝 요약', () => {
  const run = { pages: 31, clicks: 118, requests: 412, notSent: new Set(['a', 'b', 'c', 'd']), skipped: { 'ads.net': 7 }, newFindings: 9, reason: 'done' };
  assert.deepEqual(summarize(run), { pages: 31, clicks: 118, requests: 412, heldEndpoints: 4, skippedHosts: { 'ads.net': 7 }, newFindings: 9, reason: 'done' });
});

// ── 조립: 가짜 부품으로 차례와 상태를 본다 ──

function rig({ runs = ['done'], records = [], password = false, url = 'https://h.io/main', scopeText = 'h.io' } = {}) {
  const order = [];
  const evals = [];
  const r = { order, evals, lost: null, hooks: {}, explorerRuns: [], scopeText, capturing: 0, decided: [], frontier: null };
  const dbg = {
    acquire: async (user) => { order.push(`acquire ${user}`); },
    release: async (user) => { order.push(`release ${user}`); },
    tellWorker: (message) => { order.push(`worker ${message.t}`); },
    onLost: (fn) => { r.lost = fn; return () => { r.lost = null; }; },
    send: async () => ({}),
    on: () => () => {},
  };
  const parts = {
    makeTab: (opts) => {
      r.hooks.tab = opts;
      return {
        start: async () => { order.push('tab.start'); if (r.failTabStart) throw new Error('Page.enable refused'); },
        stop: async () => { order.push('tab.stop'); },
        navigate: async (to) => { order.push(`navigate ${to}`); return ''; },
        waitQuiet: async () => { order.push('waitQuiet'); return true; },
        press: async () => 'ok',
      };
    },
    makeInterceptor: (opts) => {
      r.hooks.interceptor = opts;
      return { start: async () => { order.push('interceptor.start'); }, stop: async () => { order.push('interceptor.stop'); } };
    },
    makeExplorer: (opts) => {
      r.hooks.explorer = opts;
      r.frontier = opts.frontier;
      return {
        pages: 3, clicks: 7,
        run: async (startUrl) => {
          order.push(`run ${startUrl ?? ''}`.trim());
          r.explorerRuns.push(startUrl);
          const next = runs.shift() ?? 'done';
          return typeof next === 'function' ? next(opts) : next;
        },
        stop: () => { order.push('explorer.stop'); r.stopHook?.(); },
        extend: () => { order.push('explorer.extend'); },
      };
    },
  };
  const storage = { data: {}, get: async (key) => (key in storage.data ? { [key]: storage.data[key] } : {}), set: async (items) => { Object.assign(storage.data, items); } };
  r.storage = storage;
  r.crawl = createCrawl({
    blocked: () => r.busy || '',
    dbg, parts,
    store: { records },
    findings: { markSeen: () => order.push('markSeen'), list: () => ({ groups: [{ findings: [{ isNew: true }, { isNew: false }, { isNew: true }] }], common: [] }) },
    makeDecisions: (origin) => createDecisions({ storage, origin }),
    scope: { get: () => parseScope(r.scopeText), set: (text) => { r.scopeText = text; } },
    devtools: { inspectedWindow: { eval: (expression, done) => { evals.push(expression); done?.(expression.includes('password') ? { url, password } : url); } } },
    tabs: {}, tabId: 7,
    capture: { resume: () => { r.capturing += 1; } },
  });
  return r;
}

test('시작의 차례: 붙이고, 워커에 알리고, 붙잡기와 탭을 켜고, 지금 발견을 본 것으로 치고, 돈다', async () => {
  const r = rig();
  await r.crawl.start();
  assert.deepEqual(r.order.slice(0, 6), ['acquire crawl', 'worker crawl', 'interceptor.start', 'tab.start', 'markSeen', 'run https://h.io/main']);
  assert.equal(r.capturing, 1);
});

test('끝날 때의 차례: 잦아들기, 시작 화면으로, Fetch 끄기, 떼기', async () => {
  const r = rig();
  await r.crawl.start();
  assert.deepEqual(r.order.slice(6), ['waitQuiet', 'navigate https://h.io/main', 'interceptor.stop', 'tab.stop', 'worker crawl-end', 'release crawl']);
  assert.deepEqual([r.crawl.state.phase, r.crawl.state.reason], ['done', 'done']);
  assert.deepEqual(r.crawl.state.summary, { pages: 3, clicks: 7, requests: 0, heldEndpoints: 0, skippedHosts: {}, newFindings: 2, reason: 'done' });
});

test('Scope 가 비어 있으면 지금 화면의 호스트로 채운다. 웹 화면이 아니면 시작하지 않는다', async () => {
  const r = rig({ scopeText: '' });
  await r.crawl.start();
  assert.equal(r.scopeText, 'h.io');
  const off = rig({ url: 'chrome://newtab/' });
  await off.crawl.start();
  assert.deepEqual([off.crawl.state.phase, off.order], ['idle', []]);
  assert.match(off.crawl.state.note, /web page/);
});

test('시작 창에 줄 것: 지금 주소와 보이는 비밀번호 칸', async () => {
  const r = rig({ password: true });
  assert.deepEqual(await r.crawl.probe(), { url: 'https://h.io/main', password: true });
});

test('이미 보낸 쓰기 가운데 정하지 않은 것이 있으면 돌기 전에 먼저 묻는다', async () => {
  const r = rig({ records: [rec('POST', '/api/auth/refresh', 200, 'you'), rec('POST', '/api/menu/list', 200, 'you')] });
  const starting = r.crawl.start();
  await tick();
  assert.deepEqual([r.crawl.state.phase, r.crawl.state.held.map((h) => h.key), r.order], ['asking-before', ['POST h.io /api/auth/refresh {}', 'POST h.io /api/menu/list {}'], []]);
  await r.crawl.answer('POST h.io /api/auth/refresh {}', 'send', true);
  await tick();
  assert.equal(r.crawl.state.phase, 'asking-before');
  await r.crawl.answer('POST h.io /api/menu/list {}', 'drop', true);
  await starting;
  assert.equal(r.order[0], 'acquire crawl');
  assert.deepEqual(Object.entries(r.storage.data['decisions:https://h.io']).map(([key, v]) => [key, v.d]), [['POST h.io /api/auth/refresh {}', 'send'], ['POST h.io /api/menu/list {}', 'drop']]);
  assert.equal(r.crawl.state.summary.heldEndpoints, 1);
});

test('먼저 묻는 동안 Stop 을 누르면 시작하지 않는다', async () => {
  const r = rig({ records: [rec('POST', '/api/auth/refresh', 200, 'you')] });
  const starting = r.crawl.start();
  await tick();
  await r.crawl.stop();
  await starting;
  assert.deepEqual([r.crawl.state.phase, r.order, r.crawl.state.held], ['idle', [], []]);
});

test('막힌 쓰기를 묻는 동안은 waiting 이고, 다 정하면 다시 할지를 돌려준다', async () => {
  let answer;
  let got;
  const r = rig({ runs: [async (opts) => {
    answer = await opts.decide([item('k1'), item('k2'), item('k1')]);
    const d = r.crawl.decisions;
    got = [d.get('k1'), d.get('k2'), d.get('k2')];
    return 'done';
  }] });
  const starting = r.crawl.start();
  await tick();
  assert.deepEqual([r.crawl.state.phase, r.crawl.state.held.map((h) => h.key), r.crawl.by()], ['waiting', ['k1', 'k2'], 'crawl']);
  await r.crawl.answer('k1', 'drop', true);
  assert.equal(r.crawl.state.phase, 'waiting');
  await r.crawl.answer('k2', 'send', false);
  await starting;
  assert.deepEqual(answer, { redo: true });
  assert.deepEqual(got, ['drop', 'send', undefined]);      // Remember 를 끄고 보낸 것은 한 번만 쓰는 허락이다
  assert.equal(r.crawl.state.summary.heldEndpoints, 1);
});

test('모두 Drop 이면 다시 하지 않는다. 묻는 동안 Stop 을 누르면 탐색을 멈춘다', async () => {
  let answer;
  let r = rig({ runs: [async (opts) => { answer = await opts.decide([item('k1')]); return 'done'; }] });
  let starting = r.crawl.start();
  await tick();
  await r.crawl.answer('k1', 'drop', false);
  await starting;
  assert.deepEqual(answer, { redo: false });
  assert.equal(r.crawl.decisions.get('k1'), undefined);                 // 끝나면 이번에만 쓰던 것을 잊는다

  r = rig({ runs: [async (opts) => { answer = await opts.decide([item('k1')]); return 'stopped'; }] });
  starting = r.crawl.start();
  await tick();
  await r.crawl.stop();
  await starting;
  assert.deepEqual([answer, r.order.includes('explorer.stop'), r.crawl.state.phase, r.crawl.state.reason], [{ redo: false }, true, 'done', 'stopped']);
});

test('붙잡기가 막은 것을 탐색이 가져간다. 같은 열쇠는 한 번만', async () => {
  let taken;
  const r = rig({ runs: [async (opts) => { r.hooks.interceptor.onBlocked(item('k1')); r.hooks.interceptor.onBlocked(item('k1')); r.hooks.interceptor.onBlocked(item('k2')); taken = [opts.takeBlocked(), opts.takeBlocked()]; return 'done'; }] });
  await r.crawl.start();
  assert.deepEqual(taken.map((list) => list.map((i) => i.key)), [['k1', 'k2'], []]);
});

test('세션이 끊겨 멈추면 디버거를 떼고, Resume 에서 다시 붙인다', async () => {
  const r = rig({ runs: ['session-lost', 'done'] });
  await r.crawl.start();
  assert.deepEqual([r.crawl.state.phase, r.crawl.state.reason, r.crawl.by()], ['paused', 'session-lost', 'you']);
  assert.deepEqual(r.order.slice(6), ['interceptor.stop', 'tab.stop', 'release crawl']);        // 시작 화면으로 돌리지 않는다(사람이 그 자리에서 로그인한다)
  r.order.length = 0;
  await r.crawl.resume();
  assert.deepEqual(r.order.slice(0, 5), ['acquire crawl', 'worker crawl', 'interceptor.start', 'tab.start', 'run']);
  assert.equal(r.crawl.state.phase, 'done');
  assert.equal(r.order.filter((line) => line === 'markSeen').length, 0);                       // 새 발견의 기준은 처음 시작한 때다
});

test('상한에 닿으면 멈추고, Continue 면 늘려서 이어 간다', async () => {
  const r = rig({ runs: ['limit:pages', 'done'] });
  await r.crawl.start();
  assert.deepEqual([r.crawl.state.phase, r.crawl.state.reason], ['paused', 'limit:pages']);
  r.order.length = 0;
  await r.crawl.extend();
  assert.deepEqual([r.order[0], r.order.includes('run'), r.crawl.state.phase], ['explorer.extend', true, 'done']);
});

test('상한·WebSocket 으로 멈춘 동안에는 디버거를 붙여 둔다(화면이 막힌 쓰기를 다시 보내지 못하게)', async () => {
  const r = rig({ runs: ['limit:time', 'done'] });
  await r.crawl.start();
  assert.deepEqual([r.crawl.state.phase, r.order.includes('release crawl'), r.order.includes('interceptor.stop')], ['paused', false, false]);
  r.order.length = 0;
  await r.crawl.extend();
  assert.equal(r.order.includes('acquire crawl'), false);          // 다시 붙이지 않는다
  assert.equal(r.crawl.state.phase, 'done');
});

test('붙인 채 멈춰 있을 때 Stop 을 누르면 끝내는 차례를 밟는다', async () => {
  const r = rig({ runs: ['limit:time'] });
  await r.crawl.start();
  r.order.length = 0;
  await r.crawl.stop();
  assert.deepEqual([r.crawl.state.phase, r.crawl.state.reason], ['done', 'stopped']);
  assert.deepEqual(r.order, ['waitQuiet', 'navigate https://h.io/main', 'interceptor.stop', 'tab.stop', 'worker crawl-end', 'release crawl']);
});

test('세션이 끊겨 멈춰 있을 때 Stop 을 누르면 탭을 시작 화면으로 돌리고 끝낸다', async () => {
  const r = rig({ runs: ['session-lost'] });
  await r.crawl.start();
  await r.crawl.stop();
  assert.deepEqual([r.crawl.state.phase, r.crawl.state.reason], ['done', 'stopped']);
  assert.match(r.evals.at(-1), /location\.replace\("https:\/\/h\.io\/main"\)/);
});

test('붙인 채 멈춰 있다가 디버거가 떨어지면 끝난 것으로 한다', async () => {
  const r = rig({ runs: ['limit:pages'] });
  await r.crawl.start();
  r.lost('canceled_by_user');
  assert.deepEqual([r.crawl.state.phase, r.crawl.state.reason], ['done', 'detached']);
});

test('붙인 뒤 시작이 실패하면 붙잡기를 끄고 디버거를 뗀다', async (t) => {
  t.mock.method(console, 'error', () => {});
  const r = rig();
  r.failTabStart = true;
  await r.crawl.start();
  assert.equal(r.crawl.state.phase, 'idle');
  assert.match(r.crawl.state.note, /could not start/);
  assert.deepEqual(r.order.slice(-4), ['interceptor.stop', 'tab.stop', 'worker crawl-end', 'release crawl']);
});

test('떨어진 뒤 곧바로 다시 시작해도, 앞의 탐색이 뒤늦게 돌아와 새 Crawl 을 건드리지 않는다', async () => {
  let endOld;
  const r = rig({ runs: [() => new Promise((resolve) => { endOld = resolve; }), () => new Promise(() => {})] });
  const first = r.crawl.start();
  await tick();
  r.lost('canceled_by_user');
  await tick();
  r.order.length = 0;
  r.crawl.start();
  await tick();
  assert.deepEqual([r.crawl.state.phase, r.order.includes('acquire crawl')], ['running', true]);     // 앞의 탐색이 돌아오기 전에도 시작된다
  r.order.length = 0;
  endOld('stopped');
  await first;
  await tick();
  assert.deepEqual([r.order, r.crawl.state.phase], [[], 'running']);
});

test('두 줄을 저장이 끝나기 전에 잇달아 정해도 Send 한 걸음을 다시 한다', async () => {
  let answer;
  const r = rig({ runs: [async (opts) => { answer = await opts.decide([item('k1'), item('k2')]); return 'done'; }] });
  const slow = r.storage.set;
  r.storage.set = async (items) => { await new Promise((resolve) => setTimeout(resolve, 5)); return slow(items); };
  const starting = r.crawl.start();
  await tick();
  await Promise.all([r.crawl.answer('k1', 'drop', true), r.crawl.answer('k2', 'send', true)]);
  await starting;
  assert.deepEqual(answer, { redo: true });
});

test('Crawl 중에 Scope 칸이 비워져도 바깥으로 나가지 않는다', async () => {
  let seen;
  const r = rig({ runs: [async (opts) => { r.scopeText = ''; seen = [opts.inScope('https://other.net/a'), opts.inScope('https://h.io/a')]; r.scopeText = 'h.io'; seen.push(opts.inScope('https://h.io/a')); return 'done'; }] });
  await r.crawl.start();
  assert.deepEqual(seen, [false, false, true]);
});

test('답하지 않는 대상이면 끝낸다', async () => {
  const r = rig({ runs: ['unresponsive'] });
  await r.crawl.start();
  assert.deepEqual([r.crawl.state.phase, r.crawl.state.reason, r.order.at(-1)], ['done', 'unresponsive', 'release crawl']);
});

test('도중에 디버거가 떨어지면 멈추고 탭을 끊고 시작 화면으로 돌린다', async () => {
  let finish;
  const r = rig({ runs: [() => new Promise((resolve) => { finish = resolve; })] });
  const starting = r.crawl.start();
  await tick();
  r.evals.length = 0;
  r.lost('canceled_by_user');
  assert.equal(r.crawl.state.phase, 'done');
  assert.equal(r.crawl.state.reason, 'detached');
  assert.match(r.evals[0], /window\.stop\(\)/);
  assert.match(r.evals[0], /location\.replace/);
  assert.match(r.crawl.state.note, /may have been sent/);
  assert.ok(r.order.includes('explorer.stop'));
  finish('stopped');
  await starting;
  assert.deepEqual([r.crawl.state.phase, r.crawl.state.reason, r.order.includes('navigate https://h.io/main'), r.order.includes('release crawl')], ['done', 'detached', false, false]);
});

test('탭이 닫혀 떨어졌으면 탭에 아무것도 보내지 않는다', async () => {
  const r = rig({ runs: [() => new Promise(() => {})] });
  r.crawl.start();
  await tick();
  r.evals.length = 0;
  r.lost('target_closed');
  assert.deepEqual([r.crawl.state.reason, r.evals], ['detached', []]);
});

test('Crawl 이 도는 동안 나간 요청은 by 가 crawl 이다', async () => {
  const seen = [];
  const r = rig({ runs: [async () => { seen.push(r.crawl.by()); return 'done'; }] });
  seen.push(r.crawl.by());
  await r.crawl.start();
  seen.push(r.crawl.by());
  assert.deepEqual(seen, ['you', 'crawl', 'you']);
});

test('WebSocket 이 열리면 한 번 멈추고 묻는다. 계속하면 다시 묻지 않는다', async () => {
  const r = rig({ runs: [async () => { r.hooks.interceptor.onSocket('wss://h.io/ws'); r.hooks.interceptor.onSocket('wss://h.io/ws2'); return 'stopped'; },
    async () => { r.hooks.interceptor.onSocket('wss://h.io/ws'); return 'done'; }] });
  await r.crawl.start();
  assert.deepEqual([r.crawl.state.phase, r.crawl.state.reason, r.order.filter((line) => line === 'explorer.stop').length], ['paused', 'websocket', 1]);
  await r.crawl.resume();
  assert.deepEqual([r.crawl.state.phase, r.crawl.state.reason], ['done', 'done']);
});

test('범위 밖의 WebSocket 은 적기만 한다', async () => {
  const r = rig({ runs: [async () => { r.hooks.interceptor.onSocket('wss://chat.vendor.net/ws'); return 'done'; }] });
  await r.crawl.start();
  assert.deepEqual([r.crawl.state.phase, r.crawl.state.reason], ['done', 'done']);
  assert.ok(r.crawl.state.lines.some((line) => line.includes('chat.vendor.net')));
});

test('알려 오는 것을 적는다: 범위 밖이라 막은 호스트, 내려받기, 대화상자, 열려던 새 창', async () => {
  const r = rig({ runs: [async (opts) => {
    r.hooks.interceptor.onSkipped('ads.net'); r.hooks.interceptor.onSkipped('ads.net'); r.hooks.interceptor.onSkipped('log.io');
    r.hooks.interceptor.onDownload('https://h.io/file/down?id=3');
    r.hooks.tab.onDialog('confirm', 'Really?');
    r.hooks.tab.onOpen('https://h.io/popup/notice');
    r.hooks.tab.onOpen('https://other.net/x');
    opts.log('Screen 1: https://h.io/main');
    return 'done';
  }] });
  await r.crawl.start();
  assert.deepEqual(r.crawl.state.summary.skippedHosts, { 'ads.net': 2, 'log.io': 1 });
  assert.equal(r.frontier.pop(), 'https://h.io/popup/notice');
  assert.equal(r.frontier.pop(), null);
  const lines = r.crawl.state.lines.join('\n');
  for (const want of ['Screen 1: https://h.io/main', 'download not taken: https://h.io/file/down?id=3', 'dialog closed (confirm): Really?']) assert.ok(lines.includes(want), want);
});

test('상태가 바뀌면 듣는 쪽에 알린다. 도는 중에는 다시 시작하지 않는다', async () => {
  let finish;
  const r = rig({ runs: [() => new Promise((resolve) => { finish = resolve; })] });
  const phases = [];
  const off = r.crawl.on(() => { if (phases.at(-1) !== r.crawl.state.phase) phases.push(r.crawl.state.phase); });
  const starting = r.crawl.start();
  await tick();
  await r.crawl.start();
  assert.equal(r.order.filter((line) => line === 'acquire crawl').length, 1);
  finish('done');
  await starting;
  assert.deepEqual(phases, ['running', 'done']);
  off();
});

test('이미 받은 꾸밈 파일(삭제 단추 그림)은 먼저 묻는 목록에 넣지 않는다', () => {
  const rs = [rec('GET', '/img/btn_delete.gif', 200, 'you', { type: 'image' }), rec('GET', '/js/remove.js', 200, 'you', { type: 'script' }),
    rec('GET', '/board/delete.do', 200, 'you', { type: 'document' }), rec('GET', '/member/logout.do', 200, 'you', { type: 'image' })];
  assert.deepEqual(seenWrites(rs, { inScope: () => true, decision: () => undefined }).map((i) => i.url), ['https://h.io/board/delete.do', 'https://h.io/member/logout.do']);
});

test('쓰기를 묻지 않는 크롤: 돌기 전에 묻지 않고, 묻지 않고 보낸 것과 막은 것을 기록에 한 번씩 적는다', async () => {
  const seen = [{ id: 1, method: 'POST', url: 'https://h.io/api/token', status: 200, reqBody: '', type: 'xhr' }];
  let verdicts;
  const r = rig({ records: seen, runs: [async () => {
    const j = r.hooks.interceptor.judge;
    verdicts = [
      j({ method: 'POST', url: 'https://h.io/api/save', body: 'a=1', mime: '' }),
      j({ method: 'POST', url: 'https://h.io/api/save', body: 'a=2', mime: '' }),
      j({ method: 'POST', url: 'https://h.io/api/member/delete', body: '', mime: '' }),
      j({ method: 'GET', url: 'https://h.io/api/list', body: '', mime: '' }),
    ].map((v) => v.action);
    return 'done';
  }] });
  await r.crawl.start({ writes: 'send' });
  assert.deepEqual(verdicts, ['pass', 'pass', 'block', 'pass']);
  assert.equal(r.crawl.state.phase, 'done');
  const lines = r.crawl.state.lines.map((l) => l.text ?? l).join('\n');
  assert.equal(lines.match(/sent without asking: POST https:\/\/h\.io\/api\/save/g).length, 1);
  assert.match(lines, /not sent \(looks like logout or delete\): POST https:\/\/h\.io\/api\/member\/delete/);
  assert.match(lines, /Writes: sent without asking/);
  assert.equal(r.crawl.state.summary.heldEndpoints, 1);

  const b = rig({ records: seen, runs: [async () => { verdicts = [b.hooks.interceptor.judge({ method: 'POST', url: 'https://h.io/api/save', body: 'a=1', mime: '' }).action]; return 'done'; }] });
  await b.crawl.start({ writes: 'block' });
  assert.deepEqual([verdicts, b.crawl.state.phase, b.crawl.state.held.length], [['block'], 'done', 0]);
  assert.match(b.crawl.state.lines.map((l) => l.text ?? l).join('\n'), /not sent \(writes are blocked\): POST https:\/\/h\.io\/api\/save/);
});

test('인터셉트가 켜져 있거나 다시 보내는 중이면(busy) Crawl 은 시작하지 않고 까닭을 적는다', async () => {
  const r = rig();
  r.busy = 'Intercept is on.';
  await r.crawl.start({ writes: 'send' });
  assert.deepEqual([r.crawl.state.phase, r.crawl.state.note, r.order], ['idle', 'Intercept is on.', []]);
  r.busy = '';
  await r.crawl.start();
  assert.equal(r.crawl.state.phase, 'done');
});

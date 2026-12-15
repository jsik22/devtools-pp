import test from 'node:test';
import assert from 'node:assert/strict';
import { createExplorer, LIMITS } from '../../extension/panel/crawl/explorer.js';
import { createFrontier } from '../../extension/panel/crawl/frontier.js';
import { fakeSite, btn, link, U, OUT, TIMEOUT } from './fake-site.js';
import { fakeClock } from './fake-clock.js';

const inScope = (url) => String(url).startsWith(U);
const MENUS = Array.from({ length: 8 }, (_, i) => `/menu${i}/list`);
const ALL = ['/', ...MENUS];
const NO_BODY = 'net::ERR_HTTP_RESPONSE_CODE_FAILURE';
const HOME = '/home/main';
const each = (paths, make) => Object.fromEntries(paths.map((path, i) => [path, make(path, i)]));

// 탐색기를 만든다. more 의 주소는 갈 곳에 미리 넣는다.
function explorer(site, over = {}, more = []) {
  const frontier = createFrontier({ inScope });
  for (const path of more) frontier.add(site.url(path));
  const notes = [];
  const ex = createExplorer({
    tab: site.tab, frontier, limits: LIMITS, inScope, takeBlocked: site.takeBlocked,
    decide: async () => ({ redo: false }), log: (line) => notes.push(line), clock: fakeClock(), ...over,
  });
  return Object.assign(ex, { notes, frontier });
}
const run = async (table, { over, more = [], start = '/' } = {}) => {
  const site = fakeSite(table);
  const ex = explorer(site, over, more);
  const reason = await ex.run(site.url(start));
  return { site, ex, reason };
};

test('상한의 기본값', () => {
  assert.deepEqual(LIMITS, { maxPages: 150, maxClicks: 600, perPage: 40, perShape: 3, maxMs: 1200000, quietMs: 500, settleMs: 8000, delayMs: 1000, patienceMs: 30000, strikes: 3, redo: 3 });
});

test('링크를 따라가고 단추를 누른다(너비 우선)', async () => {
  const { site, ex, reason } = await run({ '/': [link('/a'), btn('x'), link('/b')], '/a': [btn('y'), link('/c')], '/b': [], '/c': [link('/')] });
  assert.equal(reason, 'done');
  assert.deepEqual(site.steps(), ['open /', 'press x', 'open /a', 'press y', 'open /b', 'open /c']);
  assert.deepEqual([ex.pages, ex.clicks], [4, 2]);
});

// ── 막힌 쓰기를 묻고 다시 하기 ──

test('막힌 쓰기가 있으면 멈춰서 묻고, Send 면 그 걸음을 한 번 다시 한다', async () => {
  const site = fakeSite({ '/': { items: [btn('Members', { posts: ['POST /api/member/list'] })] } });
  const asked = [];
  const ex = explorer(site, { decide: async (items) => { asked.push(items.map((i) => i.key)); site.allow(items); return { redo: true }; } });
  assert.equal(await ex.run(site.url('/')), 'done');
  assert.equal(asked.length, 1);
  assert.deepEqual(site.presses('Members'), 2);
  assert.deepEqual(site.reached(), ['POST /api/member/list']);
  assert.equal(ex.clicks, 2);
});

test('Drop 이면 다시 하지 않고 다음으로 간다', async () => {
  const site = fakeSite({ '/': [btn('Save', { posts: ['POST /api/save'] }), btn('Next')] });
  const asked = [];
  const ex = explorer(site, { decide: async (items) => { asked.push(items.length); return { redo: false }; } });
  assert.equal(await ex.run(site.url('/')), 'done');
  assert.deepEqual([asked, site.pressed, site.reached()], [[1], ['Save', 'Next'], []]);
});

test('다시 해서 새 쓰기가 또 나오면 또 묻되 세 번까지만 다시 한다', async () => {
  const site = fakeSite({ '/': [btn('Flaky', { posts: ['POST /api/never'] })] });
  let asked = 0;
  const ex = explorer(site, { decide: async () => { asked++; return { redo: true }; } });      // 허락했다지만 계속 막힌다
  assert.equal(await ex.run(site.url('/')), 'done');
  assert.deepEqual([asked, site.presses('Flaky')], [4, 4]);
});

test('화면을 여는 것만으로 막힌 쓰기도 묻고 다시 연다', async () => {
  const site = fakeSite({ '/': { items: [btn('a')], posts: ['POST /api/menu/tree'] } });
  const ex = explorer(site, { decide: async (items) => { site.allow(items); return { redo: true }; } });
  assert.equal(await ex.run(site.url('/')), 'done');
  assert.deepEqual([site.opened(), site.reached(), site.pressed], [['/', '/'], ['POST /api/menu/tree'], ['a']]);
});

test('다시 할 때, 눌러서 넘어간 뒤였으면 원래 화면을 다시 열고 누른다', async () => {
  const site = fakeSite({ '/': [btn('Go', { posts: ['POST /api/go'], goes: '/blocked' })], '/blocked': [] });
  const ex = explorer(site, { decide: async (items) => { site.allow(items); return { redo: true }; } });
  assert.equal(await ex.run(site.url('/')), 'done');
  assert.deepEqual(site.steps().slice(0, 4), ['open /', 'press Go', 'open /', 'press Go']);
  assert.deepEqual(site.reached(), ['POST /api/go']);
});

test('묻는 동안 멈추라고 하면 다시 하지 않고 멈춘다', async () => {
  const site = fakeSite({ '/': [btn('Save', { posts: ['POST /api/save'] }), btn('Next')] });
  const ex = explorer(site, { decide: async () => { ex.stop(); return { redo: true }; } });
  assert.equal(await ex.run(site.url('/')), 'stopped');
  assert.deepEqual(site.pressed, ['Save']);
});

// ── 누르지 않는 것 ──

test('누르는 도중 화면이 넘어가 읽기가 실패하면 그 화면만 건너뛴다', async () => {
  const site = fakeSite({ '/': { items: [link('/a'), link('/b')] }, '/a': { readThrows: true }, '/b': { items: [] } });
  assert.equal(await explorer(site).run(site.url('/')), 'done');
  assert.deepEqual(site.opened(), ['/', '/a', '/b']);
});

test('누르는 스크립트가 실패해도 그 화면만 건너뛴다', async () => {
  const { site, reason } = await run({ '/': [btn('boom', { throws: true }), btn('after'), link('/b')], '/b': [btn('ok')] });
  assert.equal(reason, 'done');
  assert.deepEqual(site.steps(), ['open /', 'open /b', 'press ok']);
});

test('위험 낱말이 든 것과 비밀번호 폼의 제출 단추는 누르지 않는다', async () => {
  const { site, reason } = await run({ '/': [btn('out', { label: '로그아웃' }), btn('del', { label: 'Delete' }), btn('quit', { danger: 'btn-exit' }),
    btn('login', { kind: 'submit', password: true, form: { method: 'post', text: 'loginForm' } }), link('/member/logout.do'), link('/x', '회원 탈퇴')] });
  assert.deepEqual([reason, site.pressed, site.opened()], ['done', [], ['/']]);
});

test('가려진 요소는 화면에 보일 때만 누르고, 그새 사라진 요소는 누른 것으로 세지 않는다', async () => {
  const { site, ex } = await run({ '/': [btn('tab', { shows: 'second' }), btn('a')], second: [btn('b')] });
  assert.deepEqual([site.pressed, ex.clicks], [['tab', 'b'], 2]);
  const gone = fakeSite({ '/': [btn('a'), btn('b')] });
  const press = gone.tab.press;
  gone.tab.press = async (item) => (item.key === 'a' ? 'gone' : press(item));
  const ex2 = explorer(gone);
  await ex2.run(gone.url('/'));
  assert.deepEqual([gone.pressed, ex2.clicks], [['b'], 1]);
});

// ── 범위 밖 화면과 끊긴 세션 ──

test('범위 밖 화면으로 넘어가면 누르지 않는다', async () => {
  const { site, ex, reason } = await run({ '*': { lands: `${OUT}/sso/agree`, items: [btn('b')] } }, { more: MENUS.slice(0, 5) });
  assert.deepEqual([reason, site.pressed, ex.clicks, site.opens.length], ['done', [], 0, 6]);
});

test('한 번 누른 뒤로 범위 밖 화면이면 더 누르지 않는다', async () => {
  const { site, ex } = await run({ '/menu/list': { items: [btn('b0', { goes: `${OUT}/sso/login` }), btn('b1'), btn('b2')], lands: [undefined, `${OUT}/sso/login`] } }, { start: '/menu/list' });
  assert.deepEqual([site.pressed, ex.clicks], [['b0'], 1]);
});

test('비밀번호 화면이 세 번 이어지면 session-lost', async () => {
  const { site, reason } = await run({ '*': { password: true, items: [btn('b')] } }, { more: MENUS });
  // 끊긴 줄 알기 전의 두 화면에서는 비밀번호 폼이 아닌 단추를 눌렀다
  assert.deepEqual([reason, site.opens.length, site.pressed], ['session-lost', 3, ['b', 'b']]);
});

test('범위 밖의 로그인 화면이 이어져도 session-lost. 그 뒤에 이어 하면 그 화면들부터 다시 본다', async () => {
  const table = { '*': { lands: `${OUT}/sso/login`, password: true, items: [btn('b')] } };
  const site = fakeSite(table);
  const ex = explorer(site, {}, MENUS.slice(0, 3));
  assert.deepEqual([await ex.run(site.url('/')), site.opened()], ['session-lost', ['/', '/menu0/list', '/menu1/list']]);
  table['*'] = null;
  const again = fakeSite({ '*': [btn('ok')] });
  Object.assign(site.tab, again.tab);                                     // 다시 로그인했다
  assert.equal(await ex.run(), 'done');
  assert.deepEqual(again.opened(), ['/', '/menu0/list', '/menu1/list', '/menu2/list']);
});

test('비밀번호 칸이 있는 화면이 사이사이 있는 것은 끊긴 것이 아니다', async () => {
  const { reason, site } = await run({ '/': [], '/menu0/list': { password: true }, '/menu1/list': { password: true }, '/menu2/list': [], '/menu3/list': { password: true } }, { more: MENUS.slice(0, 4) });
  assert.deepEqual([reason, site.opens.length], ['done', 5]);
});

// ── 답하지 않는 대상 ──

test('열리지 않는 화면이 세 번 이어지면 unresponsive', async () => {
  const { site, reason } = await run({ '*': { error: TIMEOUT } }, { more: MENUS });
  assert.deepEqual([reason, site.opens.length], ['unresponsive', 3]);
});

test('열리는 화면이 나오면 다시 센다', async () => {
  const table = each(MENUS, (path, i) => (i % 3 !== 2 ? { error: TIMEOUT } : []));      // 둘 실패, 하나 성공
  const { site, reason } = await run({ '/': [], ...table }, { more: MENUS });
  assert.deepEqual([reason, site.opens.length], ['done', 9]);
});

test('붙잡기가 끊은 주소와 본문 없는 오류 응답은 대상의 탓이 아니다', async () => {
  for (const error of ['net::ERR_ABORTED', 'net::ERR_BLOCKED_BY_CLIENT']) {
    const { site, reason } = await run({ '*': { error } }, { more: MENUS });
    assert.deepEqual([reason, site.opens.length], ['done', 9], error);
  }
  const { site, reason } = await run({ '*': { error: NO_BODY, status: 404 } }, { more: MENUS });
  assert.deepEqual([reason, site.opens.length], ['done', 9]);
});

test('그만 보내라는 답을 한 화면은 세고, 누르지 않는다', async () => {
  for (const status of [429, 502, 503, 504]) {
    const { site, reason } = await run({ '*': { status, items: [btn('a')] } }, { more: MENUS });
    assert.deepEqual([reason, site.opens.length, site.pressed], ['unresponsive', 3, []], String(status));
  }
  const { site, reason } = await run({ '*': { error: NO_BODY, status: 503 } }, { more: MENUS });
  assert.deepEqual([reason, site.opens.length], ['unresponsive', 3]);
});

test('다른 오류 화면은 그냥 화면이다', async () => {
  for (const status of [403, 404, 500]) {
    const { site, reason } = await run({ '*': { status, items: [btn('a')] } }, { more: MENUS });
    assert.deepEqual([reason, site.opens.length, site.pressed.length], ['done', 9, 9], String(status));
  }
});

test('돌아갈 화면이 다시 열리지 않는 것도 센다', async () => {
  const table = each(ALL, (path) => ({ items: [btn('a', { goes: `${path}?tab=2` }), btn('b')], error: ['', TIMEOUT] }));
  const { site, reason } = await run(table, { more: MENUS });
  assert.deepEqual([reason, site.pressed], ['unresponsive', ['a', 'a', 'a']]);
  assert.deepEqual(site.opened(), ['/', '/', MENUS[0], MENUS[0], MENUS[1], MENUS[1]]);
});

test('화면을 기다리는 한도는 patienceMs 다', async () => {
  const { site } = await run({ '/': [] }, { over: { limits: { ...LIMITS, patienceMs: 7000 } } });
  assert.deepEqual(site.patience, [7000]);
});

test('누른 것에 답이 오지 않으면 그 화면에서는 더 누르지 않는다', async () => {
  const { site, ex, reason } = await run({ '/': [btn('a', { slow: true }), btn('b'), btn('c')] });
  assert.deepEqual([site.pressed, reason], [['a'], 'done']);
  assert.ok(ex.notes.some((line) => line.includes('slow to answer')));
});

test('열리면서 거는 긴 연결은 늦는 것이 아니다', async () => {
  const { site, ex, reason } = await run({ '/': { items: [btn('a'), link(MENUS[0])], slow: true }, [MENUS[0]]: [btn('b')] });
  assert.deepEqual([site.opened(), site.pressed, reason], [['/', MENUS[0]], ['a', 'b'], 'done']);
  assert.ok(!ex.notes.some((line) => line.includes('slow to answer')));
  // 무엇을 긴 연결로 봤는지 알린다. 쿼리는 싣지 않는다
  assert.deepEqual(ex.notes.filter((line) => line.includes('long-lived')).map((line) => line.trim()), ['treated as a long-lived connection, not waited for: GET h.io /api/poll']);
});

test('화면마다 긴 연결이 있어도 멈추지 않는다. 끝까지 기다려 보는 것은 처음 한 번이다', async () => {
  const { site, ex, reason } = await run(each(ALL, () => ({ items: [btn('a')], slow: true })), { more: MENUS });
  assert.deepEqual([reason, site.opens.length, site.pressed.length], ['done', 9, 9]);
  assert.deepEqual([site.waited.length, ex.notes.filter((line) => line.includes('long-lived')).length], [1, 1]);
});

test('누른 뒤에 다시 걸린 긴 연결은 늦은 답이 아니다', async () => {
  const { site, reason } = await run({ '/': { items: [btn('a', { slow: `${U}/api/poll?since=77` }), btn('b')], slow: true } });
  assert.deepEqual([site.pressed, reason], [['a', 'b'], 'done']);
});

test('돌아간 화면이 그때 처음 긴 연결을 걸어도 늦는 것으로 세지 않는다', async () => {
  const { site, ex, reason } = await run({ '/': { items: [btn('a', { goes: MENUS[0] }), btn('b')], slow: [false, true] } });
  assert.deepEqual([site.pressed, reason], [['a', 'b'], 'done']);
  assert.ok(!ex.notes.some((line) => line.includes('slow to answer')));
});

test('답 없는 화면이 세 번 이어지면 unresponsive', async () => {
  const { site, reason } = await run(each(ALL, () => [btn('a', { slow: true }), btn('b')]), { more: MENUS });
  assert.deepEqual([reason, site.opens.length, site.pressed], ['unresponsive', 3, ['a', 'a', 'a']]);
});

test('느린 화면과 죽은 화면은 함께 센다', async () => {
  const { site, reason } = await run({ '/': [btn('a', { slow: true })], [MENUS[0]]: { error: TIMEOUT }, [MENUS[1]]: [btn('a', { slow: true })] }, { more: MENUS });
  assert.deepEqual([reason, site.opens.length], ['unresponsive', 3]);
});

// ── 그만 보내라는 답 ──

test('누른 것이 거절되면 그 화면은 거기까지다', async () => {
  const { site, ex, reason } = await run({ '/': [btn('a', { answers: 429 }), btn('b')] });
  assert.deepEqual([site.pressed, reason], [['a'], 'done']);
  assert.deepEqual(ex.notes.filter((line) => line.includes('refused')).map((line) => line.trim()), ['target refused (429): POST h.io /api/list']);
});

test('누른 것을 거절하는 화면이 세 번 이어지면 멈춘다', async () => {
  for (const status of [429, 502, 503, 504]) {
    for (const as of ['XHR', 'Fetch', 'Document']) {
      const { site, reason } = await run(each(ALL, () => [btn('a', { answers: status, as }), btn('b')]), { more: MENUS });
      assert.deepEqual([reason, site.opens.length, site.pressed], ['unresponsive', 3, ['a', 'a', 'a']], `${status} ${as}`);
    }
  }
});

test('다른 오류 답은 그냥 답이다. 꾸밈 파일이 거절된 것은 세지 않는다', async () => {
  for (const status of [400, 401, 403, 404, 500]) {
    const { site, reason } = await run({ '/': [btn('a', { answers: status }), btn('b')] });
    assert.deepEqual([site.pressed, reason], [['a', 'b'], 'done'], String(status));
  }
  const { site } = await run({ '/': [btn('a', { answers: 503, as: 'Script' }), btn('b')] });
  assert.deepEqual(site.pressed, ['a', 'b']);
});

test('화면이 스스로 부르는 것이 거절돼도 세고, 누르지 않는다', async () => {
  const { site, ex, reason } = await run(each(ALL, () => ({ items: [btn('a')], widget: 503 })), { more: MENUS });
  assert.deepEqual([reason, site.opens.length, site.pressed], ['unresponsive', 3, []]);
  assert.deepEqual([...new Set(ex.notes.filter((line) => line.includes('refused')).map((line) => line.trim()))], ['target refused (503): GET h.io /api/widget']);
});

test('거절된 화면은 한 번만 세고 다음 화면을 망치지 않는다', async () => {
  const { site, reason } = await run({ '/': { status: 503, items: [btn('a')] }, [MENUS[0]]: { status: 503, items: [btn('a')] }, [MENUS[1]]: [btn('a')] }, { more: MENUS.slice(0, 2) });
  assert.deepEqual([site.pressed, reason], [['a'], 'done']);
});

test('다른 호스트가 거절한 것은 대상의 답이 아니다', async () => {
  const site = fakeSite({ '/': [btn('a'), btn('b')] });
  const refused = site.tab.refused;
  site.tab.refused = (token, inside) => (inside(`${OUT}/sso/check`) ? { status: 503, method: 'GET', url: `${OUT}/sso/check` } : refused(token, inside));
  await explorer(site).run(site.url('/'));
  assert.deepEqual(site.pressed, ['a', 'b']);
});

// ── 쉬는 자리 ──

test('첫 동작을 뺀 모든 동작 앞에서 한 번씩 쉰다', async () => {
  const { site } = await run({ '/': [btn('a'), btn('b')], [MENUS[0]]: [btn('c')] }, { more: [MENUS[0]], over: { limits: { ...LIMITS, delayMs: 2500 } } });
  assert.deepEqual(site.log, ['open /', 'rest', 'press a', 'rest', 'press b', 'rest', 'open /menu0/list', 'rest', 'press c']);
  assert.deepEqual([...new Set(site.rests)], [2500]);
});

test('떠났던 화면으로 돌아가기 전에도 쉰다', async () => {
  const { site } = await run({ '/': [btn('a', { goes: '/other/list' }), btn('b')] });
  assert.deepEqual(site.log, ['open /', 'rest', 'press a', 'rest', 'open /', 'rest', 'press b', 'rest', 'open /other/list']);
});

// ── 막히기만 하는 단추 ──

const SHARE = [['POST', `${U}/api/share/send.do`]];
const NAMES = ['notice', 'faq', 'event', 'press', 'data'];
const BOARDS = NAMES.map((name) => `/board/list?bbsId=${name}`);        // 한 프로그램이 그리는 화면들. 경로는 같고 종류만 다르다
const walls = (table) => { const paths = Object.keys(table).filter((key) => key.startsWith('/')); return run(table, { start: paths[0], more: paths.slice(1) }); };

test('두 화면에서 같은 것이 막히기만 한 단추는 더 누르지 않는다', async () => {
  const { site, ex } = await walls(each(BOARDS, (path, i) => [btn('share', { stops: SHARE }), btn(`own${i}`)]));
  assert.deepEqual(site.pressed, ['share', 'own0', 'share', 'own1', 'own2', 'own3', 'own4']);
  // 무엇이 막혔는지만 주소 틀로 알린다. 요소의 글자는 찍지 않는다
  assert.deepEqual(ex.notes.filter((line) => line.includes('only ever blocked')).map((line) => line.trim()),
    ['only ever blocked: not pressed again on screens of the same path — POST h.io /api/share/send.do']);
});

test('화면마다 다른 것이 막히면 계속 누른다', async () => {
  const { site } = await walls(each(BOARDS, (path, i) => [btn('query', { stops: [['POST', `${U}/${NAMES[i]}/select.do`]] })]));
  assert.deepEqual(site.pressed, Array(5).fill('query'));
});

test('서버로 나간 것도 있으면 막히기만 한 것이 아니다', async () => {
  const { site } = await walls(each(BOARDS, () => [btn('load', { stops: [['POST', `${U}/log/click.do`]], sends: true })]));
  assert.deepEqual(site.pressed, Array(5).fill('load'));
});

test('보내지도 막히지도 않는 것(탭, 펼치기)은 계속 누른다', async () => {
  const { site } = await walls(each(BOARDS, () => [btn('fold')]));
  assert.deepEqual(site.pressed, Array(5).fill('fold'));
});

test('한 화면에서는 넘어가고 다른 화면에서는 막힌 것은 같은 일이 아니다', async () => {
  const table = each(BOARDS, () => [btn('go', { stops: SHARE })]);
  table[BOARDS[0]] = [btn('go', { goes: HOME })];
  assert.deepEqual((await walls(table)).site.pressed, Array(5).fill('go'));
});

test('한 화면에서 막혔다고 어디로 넘기는지 배운 것이 없어지지 않는다', async () => {
  const table = each(BOARDS, () => [btn('menu', { goes: HOME })]);
  table[BOARDS[1]] = [btn('menu', { stops: SHARE })];
  assert.deepEqual((await walls(table)).site.pressed, Array(3).fill('menu'));
});

test('새것을 보여 준 것은 막히기만 한 것이 아니다', async () => {
  const table = {};
  BOARDS.forEach((path, i) => {
    table[path] = [btn('more', { shows: `펼친 화면 ${i}`, stops: [['POST', `${OUT}/collect`]] })];
    table[`펼친 화면 ${i}`] = [...table[path], btn(`found${i}`)];
  });
  assert.deepEqual((await walls(table)).site.pressed, [0, 1, 2, 3, 4].flatMap((i) => ['more', `found${i}`]));
});

test('한 경로의 화면에서 배운 것을 다른 경로로 가져가지 않는다', async () => {
  const table = {};
  for (const kind of ['board', 'member']) for (const n of [1, 2, 3]) table[`/${kind}/view?no=${n}`] = [btn('send', { stops: [['POST', `${U}/api/${kind}/send`]] })];
  assert.deepEqual((await walls(table)).site.steps(), ['open /board/view?no=1', 'press send', 'open /board/view?no=2', 'press send', 'open /board/view?no=3',
    'open /member/view?no=1', 'press send', 'open /member/view?no=2', 'press send', 'open /member/view?no=3']);
});

// ── 원래 화면으로 돌아가기 ──

test('더 누를 것이 없으면 돌아가지 않는다', async () => {
  const { site } = await run({ '/': [btn('a'), btn('b', { goes: HOME })] });
  assert.deepEqual([site.pressed, site.opened()], [['a', 'b'], ['/', HOME]]);
});

test('그 화면의 몫을 다 썼으면 돌아가지 않는다', async () => {
  const { site } = await run({ '/': [btn('a', { goes: HOME }), btn('b')] }, { over: { limits: { ...LIMITS, perPage: 1 } } });
  assert.deepEqual([site.pressed, site.opened()], [['a'], ['/', HOME]]);
});

test('앞서 누른 것이 가린 것을 누르러 돌아간다', async () => {
  const first = [btn('t1', { shows: '/tabs' }), btn('t2', { shows: '둘째 탭' }), btn('a'), btn('b')];
  const second = [btn('t1', { shows: '/tabs' }), btn('t2', { shows: '둘째 탭' }), btn('go', { goes: HOME })];
  const { site } = await run({ '/tabs': first, '둘째 탭': second }, { start: '/tabs' });
  assert.deepEqual([site.pressed, site.opened()], [['t1', 't2', 'go', 'a', 'b'], ['/tabs', '/tabs', HOME]]);
});

test('두 화면에서 같은 데로 넘긴 것(로고, 메뉴)은 더 누르지 않는다', async () => {
  const menus = MENUS.slice(0, 4);
  const { site } = await run(each(menus, (path, i) => [btn('logo', { goes: HOME }), btn(`own${i}`)]), { start: menus[0], more: menus.slice(1) });
  assert.deepEqual(site.pressed, ['logo', 'own0', 'logo', 'own1', 'own2', 'own3']);
  assert.deepEqual(site.opened(), [menus[0], menus[0], menus[1], menus[1], menus[2], menus[3], HOME]);
});

test('화면마다 다른 데로 넘기는 것(검색, 다음 쪽)은 계속 누른다', async () => {
  const menus = MENUS.slice(0, 4);
  const { site } = await run(each(menus, (path, i) => [btn('next', { goes: `${path}?page=2` }), btn(`own${i}`)]), { start: menus[0], more: menus.slice(1) });
  assert.equal(site.presses('next'), 4);
});

test('제출 단추와 폼을 보내서 간 것에서는 배우지 않는다', async () => {
  const menus = MENUS.slice(0, 3);
  const submit = (to) => btn('search', { kind: 'submit', form: { method: 'post', text: 'searchForm' }, goes: to });
  let got = await run({ [menus[0]]: [submit('/bbs/result')], [menus[1]]: [submit('/bbs/result')], [menus[2]]: [submit('/faq/result')] }, { start: menus[0], more: menus.slice(1) });
  assert.equal(got.site.presses('search'), 3);              // 두 화면에서 같은 데로 갔어도 셋째 화면에서 누른다
  const script = (to) => btn('fn_search()', { goes: to, form: true });
  got = await run({ [menus[0]]: [script('/bbs/result')], [menus[1]]: [script('/bbs/result')], [menus[2]]: [script('/faq/result')] }, { start: menus[0], more: menus.slice(1) });
  assert.equal(got.site.presses('fn_search()'), 3);
});

test('앞서 폼을 보냈어도, 가는 길에 무엇을 불러도 로고는 두 번이면 안다', async () => {
  const menus = MENUS.slice(0, 4);
  const table = each(menus.slice(1), (path, i) => [btn('logo', { goes: HOME }), btn(`own${i}`)]);
  let got = await run({ [menus[0]]: [btn('fn_search()', { goes: '/bbs/result', form: true })], ...table }, { start: menus[0], more: menus.slice(1) });
  assert.equal(got.site.presses('logo'), 2);
  got = await run(each(menus.slice(0, 3), (path, i) => [btn('logo', { goes: HOME, call: 'XHR' }), btn(`own${i}`)]), { start: menus[0], more: menus.slice(1, 3) });
  assert.equal(got.site.presses('logo'), 2);
});

test('넘어가는 그곳에서 눌러도 배운 것이 없어지지 않는다', async () => {
  const table = each(MENUS.slice(0, 3), (path, i) => [btn('logo', { goes: HOME }), btn(`own${i}`)]);
  table[HOME] = [btn('logo', { goes: HOME })];              // 대문에서 누르면 그 자리다
  const { site } = await run(table, { start: MENUS[0], more: [HOME, MENUS[1], MENUS[2]] });
  assert.deepEqual(site.pressed, ['logo', 'own0', 'logo', 'logo', 'own1', 'own2']);
});

// ── 상한, 멈춤, 이어 하기 ──

const bigSite = (n) => fakeSite({ '/': Array.from({ length: n }, (_, i) => link(`/p${i}/view`)), '*': [btn('x')] });

test('상한에서 멈추고 extend 뒤에 같은 만큼 더 돈다', async () => {
  const site = bigSite(400);
  const ex = explorer(site, { limits: { ...LIMITS, maxPages: 5 } });
  assert.equal(await ex.run(site.url('/')), 'limit:pages');
  assert.equal(ex.pages, 5);
  ex.extend();
  assert.equal(await ex.run(), 'limit:pages');
  assert.equal(ex.pages, 10);
  assert.equal(new Set(site.opens).size, 10);               // 같은 화면을 다시 열지 않았다
});

test('누름 수 상한: 그 화면에서 멈췄다가, 이어 하면 남은 것을 누른다', async () => {
  const site = fakeSite({ '/': [btn('a'), btn('b'), btn('c'), btn('d')] });
  const ex = explorer(site, { limits: { ...LIMITS, maxClicks: 2 } });
  assert.deepEqual([await ex.run(site.url('/')), site.pressed], ['limit:clicks', ['a', 'b']]);
  assert.equal(await ex.run(), 'limit:clicks');             // 늘리지 않으면 그대로다
  ex.extend();
  assert.deepEqual([await ex.run(), site.pressed, ex.clicks], ['done', ['a', 'b', 'c', 'd'], 4]);
});

test('시간 상한. 사람의 결정을 기다린 시간은 세지 않는다', async () => {
  const clock = fakeClock();
  const site = fakeSite({ '/': MENUS.map((path) => link(path)), '*': [] }, { clock, msPerOpen: 400000 });
  const ex = explorer(site, { clock });
  assert.deepEqual([await ex.run(site.url('/')), site.opens.length], ['limit:time', 4]);

  const clock2 = fakeClock();
  const site2 = fakeSite({ '/': { items: MENUS.map((path) => link(path)), posts: ['POST /api/a'] }, '*': [] }, { clock: clock2, msPerOpen: 100000 });
  const ex2 = explorer(site2, { clock: clock2, decide: async () => { clock2.t += 5000000; return { redo: false }; } });
  assert.equal(await ex2.run(site2.url('/')), 'done');
});

test('stop 을 부르면 지금 걸음 뒤에 멈추고, 다시 run 하면 이어 간다', async () => {
  const site = fakeSite({ '/': [btn('a'), btn('b'), btn('c'), link('/n')], '/n': [] });
  const ex = explorer(site);
  const press = site.tab.press;
  site.tab.press = async (item) => { if (item.key === 'b') ex.stop(); return press(item); };
  assert.deepEqual([await ex.run(site.url('/')), site.pressed], ['stopped', ['a', 'b']]);
  assert.deepEqual([await ex.run(), site.pressed, site.opened()], ['done', ['a', 'b', 'c'], ['/', '/', '/n']]);
});

test('다 돈 뒤에 다시 run 해도 done 이다', async () => {
  const site = fakeSite({ '/': [] });
  const ex = explorer(site);
  assert.equal(await ex.run(site.url('/')), 'done');
  assert.deepEqual([await ex.run(), site.opens.length], ['done', 1]);
});

// ── 전체 검토에서 나온 것 ──

test('누르다 멈춘 화면이 이어 갈 때 열리지 않으면 한 번만 다시 열고 나머지로 간다', async () => {
  // 처음에는 열리고, 이어 갈 때부터는 열리지 않는다
  const site = fakeSite({ '/': { items: [btn('a'), btn('b'), btn('c'), link('/menu0/list')], error: ['', 'net::ERR_ABORTED'] }, '/menu0/list': [] });
  const ex = explorer(site, { limits: { ...LIMITS, maxClicks: 2 } });
  assert.equal(await ex.run(site.url('/')), 'limit:clicks');
  ex.extend();
  const reason = await ex.run();
  assert.equal(reason, 'done');
  assert.ok(site.opened().filter((path) => path === '/').length <= 3, site.opened().join(' '));
  assert.ok(site.opened().includes('/menu0/list'));
});

test('누르다 멈춘 화면을 다시 여는 도중에 멈춰도, 다음에 이어 갈 때 이미 누른 것은 다시 누르지 않는다', async () => {
  // 열릴 때마다 쓰기를 보내려는 화면. 물음에 답하는 동안 멈춤이 들어온다(WebSocket 물음 등)
  const site = fakeSite({ '/': { items: [btn('a'), btn('b'), btn('c')], posts: ['POST /api/x'] } });
  let stopAtAsk = false;
  const ex = explorer(site, { limits: { ...LIMITS, maxClicks: 2 }, decide: async () => { if (stopAtAsk) ex.stop(); return { redo: false }; } });
  assert.equal(await ex.run(site.url('/')), 'limit:clicks');
  ex.extend();
  stopAtAsk = true;
  assert.equal(await ex.run(), 'stopped');
  stopAtAsk = false;
  assert.equal(await ex.run(), 'done');
  assert.deepEqual(site.pressed, ['a', 'b', 'c']);
});

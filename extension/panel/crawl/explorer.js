// 탐색 흐름. 범위 안의 화면을 차례로 열고(너비 우선), 화면마다 누를 수 있는 것을 눌러 요청을 끌어낸다.
// 누른 것이 무엇을 보내는지는 여기서 가리지 않는다. 보내도 되는지는 붙잡기(interceptor)가 정한다.
// 붙잡기가 물어야 해서 막은 쓰기가 있으면 걸음마다 멈춰 사람의 결정을 기다리고, 보내라고 하면 그 걸음을 다시 한다.
import { addressTemplate } from '../lib/url.js';
import { pageShape, requestShape, sameScreen, screenKey } from './shapes.js';
import { t } from '../lib/lang.js';
import { pick, charge, createSessionWatch, learn } from './pick.js';

export const LIMITS = {
  maxPages: 150,        // 여는 화면 수
  maxClicks: 600,       // 누르는 횟수
  perPage: 40,          // 한 화면에서 누르는 횟수
  perShape: 3,          // 같은 모양의 화면·요소를 보는 횟수
  maxMs: 1200000,       // 20분
  quietMs: 500,         // 요청이 이만큼 조용하면 잦아든 것으로 본다
  settleMs: 8000,       // 잦아들기를 기다리는 한도
  delayMs: 1000,        // 동작(화면 열기, 누르기) 사이에 쉬는 시간
  patienceMs: 30000,    // 화면이 열리기를, 열거나 누른 뒤의 요청에 답이 오기를 기다리는 한도
  strikes: 3,           // 열리지 않거나, 답이 늦거나, 받지 않는 화면이 이만큼 이어지면 멈춘다
  redo: 3,              // 한 걸음을 다시 하는 횟수
};

// 이동은 실패했어도 대상의 탓이 아닌 경우: 붙잡기가 끊은 주소·내려받기·204, 본문 없는 오류 응답(404 등)
const ANSWERED = new Set(['net::ERR_ABORTED', 'net::ERR_HTTP_RESPONSE_CODE_FAILURE', 'net::ERR_BLOCKED_BY_CLIENT']);
const STATIC = new Set(['Script', 'Stylesheet', 'Font', 'Image', 'Media']);
const realClock = { now: () => performance.now() };
const templates = (list) => [...new Set(list.map((r) => addressTemplate(r.method, r.url)))].sort().join(', ');

// tab: createTab 의 모양. frontier: createFrontier 가 준 것. inScope(url). takeBlocked() → 물어야 해서 막힌 쓰기들.
// decide(items) → Promise<{ redo }>: 사람의 결정을 기다린다. redo 면 그 걸음을 다시 한다. log(line): 진행 글 한 줄.
export function createExplorer({ tab, frontier, limits = LIMITS, inScope, takeBlocked, decide, log = () => {}, clock = realClock }) {
  const budget = { maxPages: limits.maxPages, maxClicks: limits.maxClicks, maxMs: limits.maxMs };
  let pages = 0;
  let clicks = 0;
  let strikes = 0;
  let reason = '';                  // 멈춘 까닭. 비어 있으면 도는 중이다
  let stopRequested = false;
  let started = false;
  let spent = 0;                    // 앞선 run 들이 쓴 시간
  let began = 0;                    // 이번 run 을 시작한 때
  let idle = 0;                     // 이번 run 에서 사람의 결정을 기다린 시간
  let next = null;                  // 상한에 걸려 열지 못한 주소
  let interrupted = null;           // 누르다 멈춘 화면: { url, done }
  let again = [];                   // 세션이 끊겨 제대로 보지 못한 주소들
  let lost = [];                    // 비밀번호 화면이 이어지는 동안 연 주소들
  const watch = createSessionWatch(limits.strikes);
  const held = new Set();           // 긴 연결로 본 요청의 모양. 답을 기다리지 않는다
  const seenTemplates = new Set();  // 범위 안에서 본 요청의 주소 틀
  const visited = new Set();        // 가 본 화면의 모양
  const countsBy = new Map();       // 화면 모양 → (요소 모양 → 누른 수)
  const wallsBy = new Map();        // 경로 틀 → { walls: Map, walled: Set }. 막히기만 하는 요소
  const lands = new Map();          // 요소 → 넘어간 곳
  const fixed = new Set();          // 어느 화면에서 눌러도 같은 데로 가는 요소

  const elapsed = () => spent + (clock.now() - began) - idle;
  const overtime = () => (elapsed() > budget.maxMs ? 'limit:time' : '');

  // 대상이 답하지 않는데 계속 두드리지 않는다. 이어서 세 번이면 멈춘다.
  function strike() {
    strikes += 1;
    if (strikes >= limits.strikes) reason = 'unresponsive';
  }

  async function ask(blocked) {
    const from = clock.now();
    try { return await decide(blocked); } finally { idle += clock.now() - from; }
  }

  // 화면을 연다. 열렸으면 참. 대상이 답하지 않거나 받지 않으면 센다.
  async function open(url, mark) {
    const error = await tab.navigate(url, limits.patienceMs);
    const refused = tab.refused(mark, inScope);
    if (refused && refused.url === url) {
      log(t(`  target refused (${refused.status}): not pressing`, `  대상이 거절함 (${refused.status}): 누르지 않음`));
      strike();
      return false;
    }
    if (error) {
      log(t(`  could not open: ${error}`, `  열지 못함: ${error}`));
      if (!ANSWERED.has(error)) strike();
      return false;
    }
    return true;
  }

  // 요청이 잦아들고 mark 뒤로 나간 요청에 답이 오기를 기다린다. 이 화면에서 더 눌러도 되면 참.
  // opening 은 화면을 연 뒤라는 뜻이다. 그때 끝내 답이 없는 요청은 화면이 걸어 두는 긴 연결로 본다.
  async function settle(mark, opening = false) {
    await tab.waitQuiet(limits.quietMs, limits.settleMs);
    const late = await tab.waitAnswers(mark, limits.patienceMs, (method, url) => held.has(requestShape(method, url)));
    const refused = tab.refused(mark, inScope);
    if (refused) {
      // 화면은 열렸어도 그 뒤의 요청을 받지 않는다. 더 누르면 그만 보내라는 대상을 계속 두드리게 된다
      log(t(`  target refused (${refused.status}): ${addressTemplate(refused.method, refused.url)}`, `  대상이 거절함 (${refused.status}): ${addressTemplate(refused.method, refused.url)}`));
      strike();
      return false;
    }
    if (!late.length) return true;
    if (opening) {
      // 롱폴링은 서버가 일부러 답을 미룬다. 늦는 것이 아니다. 같은 모양의 요청은 이 뒤로 기다리지 않는다
      for (const r of late) held.add(requestShape(r.method, r.url));
      log(t(`  treated as a long-lived connection, not waited for: ${templates(late)}`, `  긴 연결로 보고 기다리지 않음: ${templates(late)}`));
      return true;
    }
    // 답이 오지 않는데 더 누르면 느린 서버에 요청이 쌓인다
    log(t(`  slow to answer (${templates(late)}): leaving this screen here`, `  답이 늦음 (${templates(late)}): 이 화면은 여기까지 봄`));
    strike();
    return false;
  }

  function links(view) {
    for (const it of view.items) if (it.kind === 'link') frontier.add(String(it.href || ''), String(it.danger || ''));
  }

  // 비밀번호 화면이 이어지는지 본다. 끊겼으면 참.
  function sessionLost(url, password) {
    if (password) lost.push(url); else lost = [];
    if (!watch.seen(password)) return false;
    reason = 'session-lost';
    again = lost;
    lost = [];
    return true;
  }

  async function visit(url) {
    pages += 1;
    log(t(`Screen ${pages}: ${url}`, `화면 ${pages}: ${url}`));
    const before = strikes;
    try {
      let answered = false;
      for (let tries = 0; ; tries++) {
        const mark = tab.mark();
        if (!(await open(url, mark))) return;
        answered = await settle(mark, true);
        const blocked = takeBlocked();        // 화면이 열리면서 보내려던 쓰기
        if (!blocked.length) break;
        const answer = await ask(blocked);
        if (stopRequested) { next = url; return; }
        if (!answer?.redo || tries >= limits.redo || reason) break;
        await tab.rest(limits.delayMs);
      }
      if (!reason || reason === 'unresponsive') await work(url, answered);
    } catch (error) {
      // 화면을 읽거나 누르다가 스크립트가 실패했다(화면이 넘어가는 중이었다). 이 화면은 여기까지 본다
      log(t(`  script failed (${String(error?.message || error).slice(0, 80)}): leaving this screen here`, `  스크립트 실패 (${String(error?.message || error).slice(0, 80)}): 이 화면은 여기까지 봄`));
    } finally {
      if (strikes === before) strikes = 0;    // 이 화면은 제대로 답했다
    }
  }

  async function work(opened, answered) {
    const home = await tab.url();             // 이 화면의 원래 자리. 열자마자 다른 곳으로 넘기는 화면이 있다
    if (!inScope(home)) {
      // 범위 밖(SSO 등)의 화면으로 넘어갔다. 거기서는 누르지 않는다. 세션이 끊겨 로그인 화면으로 넘어가는 것인지만 본다
      log(t('  moved to a screen outside the scope: not pressing', '  범위 밖의 화면으로 넘어감: 누르지 않음'));
      sessionLost(opened, (await tab.read()).password);
      return;
    }
    if (!sameScreen(home, opened)) frontier.mark(home);
    visited.add(pageShape(home));
    let view = await tab.read();
    if (sessionLost(opened, view.password)) return;
    links(view);
    if (!answered || reason) return;          // 읽기만 한다

    const shape = pageShape(home);
    if (!countsBy.has(shape)) countsBy.set(shape, new Map());
    const counts = countsBy.get(shape);
    const place = addressTemplate('GET', home);       // 경로가 같으면 같은 프로그램이 그리는 화면이다
    if (!wallsBy.has(place)) wallsBy.set(place, { walls: new Map(), walled: new Set() });
    const { walls, walled } = wallsBy.get(place);
    // 눌러 보지 않아도 무슨 일이 일어날지 아는 요소는 누른 것으로 친다
    const done = new Set([...fixed, ...walled, ...(interrupted && sameScreen(interrupted.url, home) ? interrupted.done : [])]);
    interrupted = null;
    const seen = new Map();                   // 이 화면에서 본 요소. 누른 것(탭)에 가려져 지금은 보이지 않는 것도 든다
    let pressed = 0;
    const pause = (why) => { reason = why; interrupted = { url: home, done }; };

    while (pressed < limits.perPage) {
      for (const each of view.items) if (!seen.has(each.key)) seen.set(each.key, each);
      const it = pick(view.items, done, counts, limits.perShape);
      if (!it) return;
      const stop = stopRequested ? 'stopped' : clicks >= budget.maxClicks ? 'limit:clicks' : overtime();
      if (stop) return pause(stop);
      await tab.rest(limits.delayMs);         // 쉬는 자리는 동작 바로 앞이다. 화면을 연 뒤의 첫 누름 앞에서도 쉰다
      if (!inScope(await tab.url())) return;  // 그새 범위 밖 화면으로 넘어갔다. 거기서는 누르지 않는다
      done.add(it.key);
      const shown = new Set(view.items.map((each) => each.key));
      const known = seenTemplates.size;
      let mark = 0;
      let gone = false;
      let posted = false;
      for (let tries = 0; ; tries++) {
        mark = tab.mark();
        if ((await tab.press(it)) === 'gone') { gone = true; break; }     // 그새 사라진 요소다
        clicks += 1;
        pressed += 1;
        const settled = await settle(mark);
        const asked = tab.requests(mark);
        for (const r of asked) if (!STATIC.has(r.type) && inScope(r.url)) seenTemplates.add(addressTemplate(r.method, r.url));
        posted = asked.some((r) => r.type === 'Document' && r.method !== 'GET');
        const blocked = takeBlocked();
        const answer = blocked.length ? await ask(blocked) : null;
        if (stopRequested) return pause('stopped');
        if (!settled || reason) return;
        if (!answer?.redo || tries >= limits.redo) break;
        // 보내라고 했다. 이 걸음을 다시 한다. 눌러서 다른 화면으로 넘어갔으면 원래 화면부터 다시 연다
        await tab.rest(limits.delayMs);
        if (!sameScreen(await tab.url(), home)) {
          const reopen = tab.mark();
          if (!(await open(home, reopen)) || !(await settle(reopen, true))) return;
        }
      }
      if (gone) continue;

      const now = await tab.url();
      const moved = !sameScreen(now, home);   // 화면 안에서 건너뛴 것(#)은 옮긴 것이 아니다
      const novel = seenTemplates.size > known || (moved && !visited.has(pageShape(now)));
      charge(counts, it.shape, novel);
      if (moved) {
        visited.add(pageShape(now));
        frontier.add(now);
        walls.set(it.key, null);              // 넘어가기도 하는 요소다. 다른 화면에서 막히더라도 같은 일이 아니다
        // 폼을 보내서 간 곳은 폼이 정한 곳이다. 생김새가 같은 검색 단추도 화면마다 다른 폼을 보낸다
        if (it.kind !== 'submit' && !posted) learn(lands, fixed, it.key, screenKey(now));
        // 더 누를 것이 없으면 돌아가지 않는다. 다시 여는 것도 대상에게는 요청이다
        if (pressed >= limits.perPage || !pick([...seen.values()], done, counts, limits.perShape)) return;
        await tab.rest(limits.delayMs);
        const back = tab.mark();
        if (!(await open(home, back)) || !(await settle(back, true))) return;    // 원래 자리가 다시 열리지 않는다
      }
      view = await tab.read();
      links(view);
      if (!moved && !tab.sent(mark) && shown.size === view.items.length && view.items.every((each) => shown.has(each.key))) {
        // 서버로 간 것도 화면에 새로 생긴 것도 없다. 막히기만 했다면, 경로가 같은 화면마다 같은 것이 막히는 단추는
        // 더 눌러도 새것이 없다
        const stops = templates(tab.requests(mark).filter((r) => r.blocked));
        // 요소의 글자는 적지 않는다. 화면의 글자라 개인정보가 섞일 수 있다
        if (stops && learn(walls, walled, it.key, stops)) log(t(`  only ever blocked: not pressed again on screens of the same path — ${stops}`, `  막히기만 함: 같은 경로의 화면에서는 다시 누르지 않음 — ${stops}`));
      }
    }
  }

  return {
    get pages() { return pages; },
    get clicks() { return clicks; },

    // 시작 주소부터 돈다. 멈춘 까닭을 돌려준다: done, stopped, limit:pages, limit:clicks, limit:time, session-lost, unresponsive.
    // 주소 없이 다시 부르면 멈춘 자리에서 이어 간다.
    async run(startUrl) {
      began = clock.now();
      idle = 0;
      reason = '';
      stopRequested = false;
      strikes = 0;
      let url = null;
      if (!started) {
        started = true;
        frontier.mark(startUrl);              // 시작 주소는 거르지 않는다
        url = startUrl;
      }
      try {
        for (;;) {
          if (url === null) url = interrupted?.url ?? again.shift() ?? next ?? frontier.pop();
          next = null;
          if (url === null) reason = 'done';
          else if (stopRequested) reason = 'stopped';
          else if (pages >= budget.maxPages) reason = 'limit:pages';
          else if (clicks >= budget.maxClicks) reason = 'limit:clicks';
          else reason = overtime();
          if (reason) {
            if (url !== null && url !== interrupted?.url) next = url;
            return reason;
          }
          if (pages) await tab.rest(limits.delayMs);
          await visit(url);
          if (reason) return reason;
          // 누르다 멈춘 화면은 한 번만 다시 연다. 다시 열리지 않았으면(오류, 범위 밖으로 넘어감) 남은 곳으로 간다.
          // 여는 도중에 멈춤이 들어온 것이면 그대로 두어, 이어 갈 때 이미 누른 것을 다시 누르지 않게 한다
          if (url === interrupted?.url && !stopRequested) interrupted = null;
          url = null;
        }
      } finally {
        spent += clock.now() - began - idle;
      }
    },

    // 지금 걸음 뒤에 멈춘다.
    stop() { stopRequested = true; },

    // 상한을 처음 정한 만큼 늘린다.
    extend() {
      budget.maxPages += limits.maxPages;
      budget.maxClicks += limits.maxClicks;
      budget.maxMs += limits.maxMs;
    },
  };
}

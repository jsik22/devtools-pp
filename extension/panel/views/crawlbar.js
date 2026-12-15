// Crawl 상태 막대. 도는 중은 파랑, 사람을 기다리면 노랑, 끝나면 초록이다. 그때그때 Stop, Resume, Continue 를 보인다.
// Details 는 Crawl 기록을 글로 보인다: 연 화면, 누른 것, 열지 않은 주소의 까닭별 수, 막은 쓰기, 닫은 대화상자, 받지 않은 내려받기.
import { h, add, clear } from '../lib/dom.js';
import { t, count, plural } from '../lib/lang.js';

const clock = (ms) => { const s = Math.floor(ms / 1000); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };

// 멈춘 까닭 → [제목, 설명, 단추]
const paused = (reason) => ({
  'session-lost': [t('Crawl paused — three login screens in a row', '크롤 멈춤 — 로그인 화면이 세 번 이어짐'),
    t('Log in in the tab, then resume. The debugger is detached meanwhile.', '탭에서 로그인한 뒤 이어 가세요. 그동안 디버거는 떼어 둡니다.'), t('Resume', '이어 가기')],
  'limit:pages': [t('Crawl paused — 150 screens opened', '크롤 멈춤 — 화면 150개를 열었음'), t('Continue to go on for as many again.', '계속하면 그만큼 더 갑니다.'), t('Continue', '계속')],
  'limit:clicks': [t('Crawl paused — 600 clicks', '크롤 멈춤 — 600번 눌렀음'), t('Continue to go on for as many again.', '계속하면 그만큼 더 갑니다.'), t('Continue', '계속')],
  'limit:time': [t('Crawl paused — 20 minutes', '크롤 멈춤 — 20분이 지남'), t('Continue to go on for as long again.', '계속하면 그만큼 더 갑니다.'), t('Continue', '계속')],
  websocket: [t('Crawl paused — the page opened a WebSocket', '크롤 멈춤 — 화면이 WebSocket 을 열었음'),
    t('What goes out over a WebSocket cannot be blocked. Continue only if that is acceptable.', 'WebSocket 으로 나가는 것은 막을 수 없습니다. 그래도 괜찮을 때만 계속하세요.'), t('Continue', '계속')],
}[reason] || [t('Crawl paused', '크롤 멈춤'), '', t('Resume', '이어 가기')]);
const ended = (reason) => ({
  done: t('✓ Crawl finished', '✓ 크롤 끝'),
  unresponsive: t('■ Crawl stopped — the site did not answer three screens in a row', '■ 크롤 중지 — 사이트가 세 화면 연속으로 답하지 않음'),
  detached: t('■ Crawl stopped — the debugger was detached', '■ 크롤 중지 — 디버거가 떨어짐'),
}[reason] || t('■ Crawl stopped', '■ 크롤 중지'));

// actions: { review() } — Held 화면으로 간다
export function mountCrawlBar(root, crawl, actions) {
  const bar = h('div', { class: 'cbar', id: 'cbar', hidden: true });
  const log = h('pre', { class: 'clog mono', id: 'crawl-log', hidden: true, tabIndex: 0 });
  root.append(bar, log);
  let timer = null;
  let open = false;             // Details 를 펼쳤다
  let dismissed = false;        // 끝난 막대를 닫았다

  const button = (id, label, fn, cls = '') => h('button', { class: `btn sm ${cls}`.trim(), id, on: { click: fn } }, label);
  const details = () => button('crawl-details', open ? t('Hide details', '기록 접기') : t('Details', '기록'), () => { open = !open; refresh(); });
  const statsText = () => { const s = crawl.stats(); return `${count(s.pages, 'screen', '화면')} · ${count(s.clicks, 'click', '클릭')} · ${count(s.requests, 'request', '요청')} · ${clock(s.elapsedMs)}`; };

  function refresh() {
    const { phase, reason, note, held, doing, summary } = crawl.state;
    const active = phase === 'running' || phase === 'waiting';
    if (active && !timer) timer = setInterval(refresh, 1000);
    if (!active && timer) { clearInterval(timer); timer = null; }
    if (phase !== 'done' && phase !== 'idle') dismissed = false;

    clear(bar);
    bar.hidden = false;
    const shows = open && phase !== 'idle' && !(phase === 'done' && dismissed);
    log.hidden = !shows;
    if (shows) {
      const atEnd = log.scrollTop + log.clientHeight >= log.scrollHeight - 4;
      log.textContent = crawl.state.lines.join('\n') || t('Nothing yet.', '아직 없습니다.');
      if (atEnd) log.scrollTop = log.scrollHeight;       // 끝을 보고 있었으면 따라 내려간다
    }
    const stop = button('crawl-stop', t('Stop', '중지'), () => crawl.stop(), 'danger');
    const n = held.length;
    if (phase === 'asking-before') {
      bar.className = 'cbar wait';
      add(bar, h('b', null, t('⏸ Before the crawl starts', '⏸ 크롤을 시작하기 전에')),
        h('span', null, t(`${plural(n, 'write request')} this page already sent — choose which the crawl may send`, `이 화면이 이미 보낸 쓰기 요청 ${n}개 — 크롤이 보내도 되는 것을 고르세요`)),
        h('span', { class: 'grow' }), button('crawl-review', t('Review', '보기'), actions.review), button('crawl-stop', t('Cancel', '취소'), () => crawl.stop()));
    } else if (phase === 'running') {
      bar.className = 'cbar run';
      add(bar, h('b', null, t('● Crawling', '● 크롤 중')), h('span', { class: 'doing' }, doing), h('span', { class: 'grow' }), h('span', { class: 'st' }, statsText()), details(), stop);
    } else if (phase === 'waiting') {
      bar.className = 'cbar wait';
      add(bar, h('b', null, t('⏸ Crawl is waiting for you', '⏸ 크롤이 결정을 기다립니다')), h('span', null, t(`${plural(n, 'write request')} blocked — nothing was sent`, `쓰기 요청 ${n}개를 막았습니다 — 보낸 것은 없습니다`)),
        h('span', { class: 'grow' }), h('span', { class: 'st' }, statsText()), button('crawl-review', t('Review', '보기'), actions.review), details(), stop);
    } else if (phase === 'paused') {
      const [title, text, label] = paused(reason);
      bar.className = 'cbar wait';
      add(bar, h('b', null, `⏸ ${title}`), h('span', null, note || text), h('span', { class: 'grow' }), h('span', { class: 'st' }, statsText()),
        button('crawl-resume', label, () => (reason.startsWith('limit:') ? crawl.extend() : crawl.resume()), 'primary'), details(), stop);
    } else if (phase === 'done' && summary && !dismissed) {
      const blocked = Object.values(summary.skippedHosts).reduce((a, b) => a + b, 0);
      bar.className = `cbar ${reason === 'done' ? 'done' : 'wait'}`;
      add(bar, h('b', null, ended(reason)), h('span', { class: 'st' }, statsText()),
        summary.heldEndpoints ? h('span', null, t(`${plural(summary.heldEndpoints, 'write endpoint')} not sent`, `보내지 않은 쓰기 주소 ${summary.heldEndpoints}`)) : null,
        h('span', null, count(summary.newFindings, 'new finding', '새 발견')),
        blocked ? h('span', { title: Object.entries(summary.skippedHosts).map(([host, times]) => `${host}: ${times}`).join('\n') }, t(`${plural(blocked, 'write')} to other hosts blocked`, `다른 호스트로 가는 쓰기 ${blocked}개를 막음`)) : null,
        note ? h('span', null, note) : null,
        h('span', { class: 'grow' }), h('span', { class: 'st' }, t('debugger detached', '디버거를 뗐음')), details(),
        button('crawl-dismiss', '✕', () => { dismissed = true; refresh(); }, 'ghost'));
    } else if (phase === 'idle' && note && !dismissed) {
      bar.className = 'cbar wait';
      add(bar, h('b', null, t('Crawl', '크롤')), h('span', null, note), h('span', { class: 'grow' }), button('crawl-dismiss', '✕', () => { dismissed = true; refresh(); }, 'ghost'));
    } else {
      bar.hidden = true;
    }
  }

  return { refresh };
}

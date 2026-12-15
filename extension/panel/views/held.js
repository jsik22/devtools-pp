// Held: 사람의 결정을 기다리는 요청이 모이는 곳. 위에는 Intercept 가 멈춘 것(사람이 일으킨 요청), 아래에는 Crawl 이 막고 묻는 쓰기 요청.
// 요청을 여기에 올리는 쪽(Crawl, Intercept)을 켜고 끄는 것은 위 줄에 있다.
// Crawl 것은 줄마다 메서드, 경로, 추측 꼬리표, 본문의 앞부분과 Send · Drop 이 있다(설계서 8.4절).
// 아래에는 이 사이트에 정해 둔 것의 목록이 있고 지울 수 있다. 캡처한 글은 글 노드로만 넣는다.
import { h, add, clear } from '../lib/dom.js';
import { splitUrl } from '../lib/url.js';
import { t, live, liveAttr } from '../lib/lang.js';

const HINT = { 'read?': 'read', 'write?': 'write' };
// 추측 꼬리표(gate.js 의 guess)를 화면 글로
export const guessLabel = (label) => ({ 'read?': t('read?', '읽기?'), 'write?': t('write?', '쓰기?'), "can't tell": t("can't tell", '알 수 없음') }[label] || label || '');
const methodClass = (method) => `m-${['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method) ? method : 'OTHER'}`;

export function mountHeld(root, store, crawl, intercept) {
  const remember = h('input', { type: 'checkbox', id: 'held-remember', checked: true });
  const rememberLabel = liveAttr(h('label', { class: 'remember' }, remember, live('Remember', '기억')), 'title',
    'On: your answer is saved for this site and not asked again. Off: Send applies once, Drop until this crawl ends.',
    '켜면: 답을 이 사이트에 저장해 다시 묻지 않습니다. 끄면: 보내기는 이번 한 번, 막기는 이번 크롤이 끝날 때까지만 적용됩니다.');
  const bar = h('div', { class: 'bar' }, h('b', null, live('Held', '보류')), h('span', { class: 'dim' }, live('requests waiting for your decision — blocked by Crawl or stopped by Intercept', '결정을 기다리는 요청 — 크롤이 막았거나 인터셉트가 멈춘 것')), h('span', { class: 'grow' }), rememberLabel);
  const list = h('div', { class: 'scroll', id: 'held-list' });
  root.append(bar, list);

  const answer = (key, decision) => crawl.answer(key, decision, remember.checked);

  function row(item) {
    const u = splitUrl(item.url);
    const selected = store.ui.selected?.type === 'held' && store.ui.selected.key === item.key;
    return h('div', { class: `hrow${selected ? ' sel' : ''}`, dataset: { key: item.key }, on: { click: () => store.setUi({ selected: { type: 'held', key: item.key } }) } },
      h('span', { class: methodClass(item.method) }, item.method),
      h('div', { class: 'hmain' },
        h('div', { class: 'hp' }, h('span', { class: 'mono path', title: item.url }, u ? u.host + u.pathname + u.search : item.url),
          h('span', { class: `hint ${HINT[item.guess?.label] || ''}`.trim(), title: t(`A guess from the name (${item.guess?.why || ''}). It never decides.`, `이름을 보고 추측한 것입니다(${item.guess?.why || ''}). 판정에는 쓰지 않습니다.`) }, guessLabel(item.guess?.label))),
        h('div', { class: 'hb mono' }, item.body ? item.body.slice(0, 300) : t('(no body)', '(본문 없음)'))),
      h('div', { class: 'acts' },
        h('button', { class: 'btn sm primary', dataset: { act: 'send' }, on: { click: (e) => { e.stopPropagation(); answer(item.key, 'send'); } } }, t('Send', '보내기')),
        h('button', { class: 'btn sm', dataset: { act: 'drop' }, on: { click: (e) => { e.stopPropagation(); answer(item.key, 'drop'); } } }, t('Drop', '막기'))));
  }

  // Intercept 가 멈춘 것 하나
  function stopped(item) {
    const u = splitUrl(item.url);
    const selected = store.ui.selected?.type === 'icpt' && store.ui.selected.key === item.id;
    const act = (run) => ({ click: (e) => { e.stopPropagation(); run(item.id); } });
    return h('div', { class: `hrow${selected ? ' sel' : ''}`, dataset: { icpt: item.id }, on: { click: () => store.setUi({ selected: { type: 'icpt', key: item.id } }) } },
      h('span', { class: methodClass(item.method) }, item.method),
      h('div', { class: 'hmain' },
        h('div', { class: 'hp' }, h('span', { class: 'mono path', title: item.url }, u ? u.host + u.pathname + u.search : item.url),
          h('span', { class: 'tag gray' }, item.stage === 'response' ? t(`response ${item.status}`, `응답 ${item.status}`) : t('request', '요청'))),
        h('div', { class: 'hb mono' }, item.body ? item.body.slice(0, 300) : t('(no body)', '(본문 없음)'))),
      h('div', { class: 'acts' },
        h('button', { class: 'btn sm primary', dataset: { act: 'forward' }, on: act((id) => intercept.forward(id)) }, t('Forward', '보내기')),
        h('button', { class: 'btn sm', dataset: { act: 'drop' }, on: act((id) => intercept.drop(id)) }, t('Drop', '버리기'))));
  }

  function intercepted() {
    const items = intercept.state.held;
    const { note } = intercept.state;
    return [
      note ? h('div', { class: 'hnote', id: 'icpt-note' }, note === 'lost'
        ? t('The debugger was detached, so Intercept turned off. What it was holding went through.', '디버거가 떨어져 인터셉트가 꺼졌습니다. 멈춰 두었던 것은 그대로 나갔습니다.') : note) : null,
      items.length ? h('div', { class: 'ghead' }, t('Stopped by Intercept', '인터셉트가 멈춘 것'), h('span', null, `${items.length}`), h('span', { class: 'grow' }),
        items.length > 1 ? [h('button', { class: 'btn sm', id: 'icpt-forward-all', on: { click: () => intercept.forwardAll() } }, t('Forward all', '모두 보내기')),
          h('button', { class: 'btn sm', id: 'icpt-drop-all', on: { click: () => intercept.dropAll() } }, t('Drop all', '모두 버리기'))] : null) : null,
      items.map(stopped),
      items.length ? h('div', { class: 'hfoot' }, t('The page is waiting for these. Forward sends one as it is; select one to edit it or to answer it yourself.',
        '화면이 이 요청들의 답을 기다리고 있습니다. 보내기는 그대로 보냅니다. 줄을 고르면 고쳐 보내거나 직접 응답할 수 있습니다.')) : null,
    ];
  }

  function decided() {
    const kept = crawl.decisions?.list() || [];
    if (!kept.length) return null;
    return h('div', { class: 'kept', id: 'held-kept' },
      h('div', { class: 'ghead' }, t('Remembered for this site', '이 사이트에 기억해 둔 결정'), h('span', null, `${kept.length}`)),
      kept.sort((a, b) => b.t - a.t).map((d) => h('div', { class: 'kept-row' },
        h('span', { class: `tag ${d.d === 'send' ? 'gray' : 'red'}` }, d.d === 'send' ? t('send', '보내기') : t('drop', '막기')),
        h('span', { class: 'mono', title: d.key }, d.key),
        h('button', { class: 'btn sm', on: { click: async () => { await crawl.decisions.remove(d.key); refresh(); } } }, t('Forget', '잊기')))));
  }

  function refresh() {
    const { held, phase } = crawl.state;
    const { on } = intercept.state;
    clear(list);
    add(list, intercepted());
    if (held.length) add(list, h('div', { class: 'ghead' }, t('Blocked by Crawl', '크롤이 막은 것'), h('span', null, `${held.length}`)));
    if (!held.length && intercept.state.held.length) { /* 멈춘 것만 있다 */ } else if (!held.length) {
      add(list, h('div', { class: 'empty' }, on ? t('Intercept is on. Requests in scope stop here as the page sends them.', '인터셉트가 켜져 있습니다. 화면이 보내는 범위 안의 요청이 여기에 멈춥니다.') : phase === 'running' ? t('Nothing left to decide. The crawl goes on.', '더 정할 것이 없습니다. 크롤이 이어집니다.')
        : t('Nothing is held. A crawl stops here when it meets a write request it has not asked about. Turn on Intercept in the top bar to stop your own requests.', '막아 둔 것이 없습니다. 크롤은 아직 묻지 않은 쓰기 요청을 만나면 여기서 멈춥니다. 직접 보내는 요청을 멈추려면 위 줄의 인터셉트를 켜세요.')));
    } else {
      add(list, held.map(row),
        h('div', { class: 'hfoot' }, phase === 'asking-before'
          ? t('The page sent these while you browsed. Send lets the crawl send them too (a token refresh keeps you logged in). Drop blocks them during the crawl.',
            '둘러보는 동안 화면이 보낸 요청들입니다. 보내기를 고르면 크롤도 이 요청을 보냅니다(토큰 갱신은 보내야 로그인이 유지됩니다). 막기를 고르면 크롤 동안 막습니다.')
          : t('Blocked the first time each write endpoint appears — nothing reached the server. Send lets the crawl repeat that step; Drop keeps it blocked.',
            '쓰기 주소를 처음 만날 때마다 막습니다 — 서버에 닿은 것은 없습니다. 보내기를 고르면 크롤이 그 걸음을 다시 해서 보내고, 막기를 고르면 계속 막습니다.'),
        h('br'), t('The tag (read? / write?) is a guess from the name. It never decides.', '꼬리표(읽기? / 쓰기?)는 이름을 보고 추측한 것입니다. 판정에는 쓰지 않습니다.')));
    }
    add(list, decided());
  }

  return {
    refresh,
    show(on) { root.hidden = !on; },
  };
}

// Crawl 시작 창. 고를 것은 없다. 무엇을 하고 무엇을 하지 않는지 알리고 Start 만 둔다(설계서 8.3절).
import { h, add, clear } from '../lib/dom.js';
import { hostScope, parseScope } from '../lib/scope.js';
import { t } from '../lib/lang.js';

// actions: { probe() → Promise<{ url, password }>, scopeText() → string, start() }
export function mountCrawlStart(root, actions) {
  const box = h('div', { class: 'pop', id: 'crawl-start', hidden: true });
  root.append(box);

  function close() { box.hidden = true; clear(box); }

  async function open() {
    const { url, password } = await actions.probe();
    const web = /^https?:/i.test(url);
    const scope = actions.scopeText().trim();
    const outside = web && Boolean(scope) && !parseScope(scope).test(url);     // Scope 는 사이트마다 따로 두지 않는다. 다른 사이트에서 남아 있을 수 있다
    clear(box);
    // 정하지 않은 쓰기를 어떻게 할지. 창을 열 때마다 '하나씩 묻기'로 돌아온다(모두 보내기가 켜진 채 잊히지 않게)
    const choice = (value, en, ko, noteEn, noteKo, risky) => h('label', { class: 'remember' },
      h('input', { type: 'radio', name: 'crawl-writes', id: `crawl-writes-${value}`, value, checked: value === 'ask' }),
      h('span', null, h('b', null, t(en, ko)), h('span', { class: risky ? 'risk' : 'dim' }, t(noteEn, noteKo))));
    const writes = h('div', { class: 'icpt-stages', id: 'crawl-writes' },
      choice('ask', 'Ask one by one', '하나씩 묻기', ' — blocked until you choose Send or Drop. Asked once per endpoint.', ' — 보내기와 막기를 고를 때까지 막습니다. 주소마다 한 번만 묻습니다.'),
      choice('block', 'Block all, without asking', '묻지 않고 모두 막기', ' — nothing is written to the server. Screens filled by POST stay empty.', ' — 서버에 아무것도 쓰지 않습니다. POST 로 채우는 화면은 비어 보입니다.'),
      choice('send', 'Send all, without asking', '묻지 않고 모두 보내기', ' — save, register and send buttons really run. Requests whose name says logout, delete or cancel are held back, but a name does not always say.', ' — 저장·등록·발송이 실제로 실행됩니다. 이름에 로그아웃·삭제·취소가 드러난 요청은 보내지 않지만, 이름만으로는 알 수 없는 것도 있습니다.', true));
    add(box,
      h('h3', null, t('Crawl this tab', '이 탭을 크롤')),
      h('dl', null,
        h('dt', null, t('Start at', '시작 화면')), h('dd', null, h('span', { class: 'mono' }, web ? url : '—'), h('span', { class: 'dim' }, web ? t(' — the page you are on. It is reloaded first.', ' — 지금 보고 있는 화면입니다. 먼저 새로 고칩니다.') : '')),
        h('dt', null, t('Stay in', '범위')), h('dd', null, h('span', { class: 'mono' }, scope || hostScope(url) || '—'), h('span', { class: 'dim' }, scope ? t(' — your Scope', ' — 적어 둔 범위') : t(' — this host (Scope is empty)', ' — 이 호스트(범위가 비어 있음)')))),
      h('ul', null,
        h('li', null, t('Presses menus, buttons and links the way you would, and records every request.', '사람이 하듯 메뉴·단추·링크를 누르며 모든 요청을 기록합니다.')),
        h('li', null, h('b', null, t('Reads go through. Writes (POST, PUT, DELETE…) follow your choice below.', '읽기는 보냅니다. 쓰기(POST·PUT·DELETE 등)는 아래에서 고른 대로 합니다.')),
          t(' Answers you saved for this site are followed either way.', ' 이 사이트에 기억해 둔 답은 어느 쪽이든 그대로 따릅니다.')),
        h('li', null, t('Does not press things that look like logout or delete, and does not fill in forms.', '로그아웃이나 삭제로 보이는 것은 누르지 않고, 폼을 채우지 않습니다.')),
        h('li', null, t('Pauses and asks if a login screen appears, or before going past 150 screens, 600 clicks or 20 minutes.', '로그인 화면이 나오거나 화면 150개·클릭 600번·20분을 넘기기 전에 멈추고 묻습니다.')),
        h('li', null, t('While it runs, Chrome shows a “started debugging this browser” bar on every window. Cancel on that bar stops the crawl.', '도는 동안 Chrome 이 모든 창에 “이 브라우저의 디버깅을 시작했습니다” 막대를 띄웁니다. 그 막대의 취소를 누르면 크롤이 멈춥니다.'))),
      h('h4', null, t('Write requests', '쓰기 요청')), writes,
      !web ? h('p', { class: 'warn' }, t('Open a web page in this tab first.', '먼저 이 탭에서 웹 페이지를 여세요.')) : null,
      outside ? h('p', { class: 'warn', id: 'crawl-outside' }, t('This page is outside your Scope, so the crawl would not press anything. Clear the Scope or add this host to it, then start.', '이 화면은 적어 둔 범위 밖이라 크롤이 아무것도 누르지 않습니다. 범위를 비우거나 이 호스트를 더한 뒤 시작하세요.')) : null,
      web && password ? h('p', { class: 'warn', id: 'crawl-login' }, t('This looks like a login screen. Log in first so the crawl runs inside your session — or start anyway.', '로그인 화면으로 보입니다. 먼저 로그인해야 크롤이 로그인한 상태로 돕니다. 그대로 시작할 수도 있습니다.')) : null,
      h('div', { class: 'row' },
        h('button', { class: 'btn', id: 'crawl-cancel', on: { click: close } }, t('Cancel', '취소')),
        h('button', { class: 'btn primary', id: 'crawl-go', disabled: !web || outside, on: { click: () => { const picked = writes.querySelector('input:checked')?.value || 'ask'; close(); actions.start(picked); } } }, password ? t('Start anyway', '그대로 시작') : t('Start crawl', '크롤 시작'))));
    box.hidden = false;
  }

  return { open, close, get shown() { return !box.hidden; } };
}

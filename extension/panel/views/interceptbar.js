// 인터셉트의 켜고 끄기와 설정. 위 줄에 둔다: 인터셉트는 Crawl 처럼 보류(Held)에 요청을 올리는 출처의 하나다(설계서 8.4절).
// 단추는 어느 탭에서든 보이고, 켜져 있으면 빨갛다. 옆의 ▾ 는 어느 단계에서 멈출지(요청, 응답)와 스크립트도 멈출지를 고르는 작은 창을 연다.
import { h } from '../lib/dom.js';
import { t, live, liveAttr, onLang } from '../lib/lang.js';

// root: 작은 창을 붙일 곳(.app). notify(text, bad): 켜지 못한 까닭을 알린다.
// → { buttons: [켜고 끄기, ▾], refresh(), setBlocked(on) }  setBlocked: Crawl 이 도는 동안에는 켤 수 없다
export function mountInterceptBar(root, intercept, notify = () => {}) {
  let blocked = false;
  const toggle = h('button', { class: 'btn', id: 'icpt-toggle', on: { click: async () => {
    if (intercept.state.on) { await intercept.stop(); return; }
    await intercept.start();
    if (!intercept.state.on && intercept.state.note) notify(intercept.state.note, true);
  } } });
  const stage = (name) => h('input', { type: 'checkbox', id: `icpt-${name}`, on: { change: () => intercept.setRules({ stages: { request: stageReq.checked, response: stageRes.checked } }) } });
  const stageReq = stage('request');
  const stageRes = stage('response');
  const scripts = h('input', { type: 'checkbox', id: 'icpt-scripts', on: { change: () => intercept.setRules({ scripts: scripts.checked }) } });
  const box = h('div', { class: 'pop', id: 'icpt-pop', hidden: true },
    h('h3', null, live('Where Intercept stops', '인터셉트가 멈추는 단계')),
    h('div', { class: 'icpt-stages' },
      h('label', { class: 'remember' }, stageReq, live('Requests — before they reach the server', '요청 — 서버에 닿기 전')),
      h('label', { class: 'remember' }, stageRes, live('Responses — before the page gets them', '응답 — 화면이 받기 전')),
      liveAttr(h('label', { class: 'remember' }, scripts, live('Also stop scripts (JS files)', '스크립트(JS 파일)도 멈춤')), 'title',
        'Off by default: one page loads dozens of scripts. Turn on to edit a script before the page runs it.', '기본은 꺼짐: 화면 하나가 스크립트 수십 개를 받습니다. 화면이 실행하기 전에 스크립트를 고치려면 켜세요.')),
    h('p', { class: 'dim rules-lead' }, live('Every request in scope stops, whatever its method. Images, styles and fonts never do. Changes apply at once.',
      '범위 안의 요청은 메서드와 상관없이 모두 멈춥니다. 그림·스타일·글꼴은 멈추지 않습니다. 바꾸면 바로 적용됩니다.')),
    h('div', { class: 'row' }, h('button', { class: 'btn', id: 'icpt-pop-close', on: { click: () => { box.hidden = true; } } }, live('Close', '닫기'))));
  root.append(box);
  const more = h('button', { class: 'btn caret', id: 'icpt-more', on: { click: () => { box.hidden = !box.hidden; } } }, '▾');
  liveAttr(more, 'title', 'Choose where Intercept stops: requests, responses', '인터셉트가 멈추는 단계를 고릅니다: 요청, 응답');

  function refresh() {
    const { on, stages } = intercept.state;
    toggle.textContent = on ? t('■ Intercept on', '■ 인터셉트 켜짐') : t('Intercept', '인터셉트');
    toggle.classList.toggle('danger', on);
    toggle.disabled = blocked && !on;
    toggle.title = toggle.disabled ? t('A crawl is running. Intercept cannot be turned on until it ends.', '크롤이 도는 중입니다. 크롤이 끝나야 인터셉트를 켤 수 있습니다.')
      : t('Stop this tab’s requests and responses on the way, so you can edit, drop or answer them. They wait under Held.', '이 탭의 요청과 응답을 중간에 멈춰, 고치거나 버리거나 직접 응답할 수 있게 합니다. 멈춘 것은 보류 탭에서 기다립니다.');
    stageReq.checked = stages.request;
    stageRes.checked = stages.response;
    scripts.checked = intercept.state.scripts;
  }
  onLang(refresh);
  refresh();
  return { buttons: [toggle, more], refresh, setBlocked(on) { blocked = on; refresh(); } };
}

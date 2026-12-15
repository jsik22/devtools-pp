// Stack: 요청을 만든 콜스택. 줄을 누르면 Sources 패널에서 그 자리를 연다(설계서 8.6절).
import { h, add, clear } from '../lib/dom.js';
import { t } from '../lib/lang.js';

const fileOf = (url) => { const cut = url.split(/[?#]/)[0]; return cut.slice(cut.lastIndexOf('/') + 1) || cut; };

// open(url, line, col): Sources 에서 연다
export function mountStack(root, open) {
  return {
    show(record) {
      clear(root);
      const frames = record.initiator || [];
      if (!frames.length) {
        add(root, h('div', { class: 'empty' }, t('No call stack for this request. It was started by a navigation, by the page’s markup, or before this panel was opened.',
          '이 요청에는 콜스택이 없습니다. 화면 이동이나 화면의 마크업이 일으킨 요청이거나, 이 패널을 열기 전의 요청입니다.')));
        return;
      }
      add(root, h('div', { class: 'stack-hint dim' }, t('The call stack that made this request (bottom to top). Click a line to open it in Sources.',
        '이 요청을 만든 콜스택입니다(아래에서 위로). 줄을 누르면 Sources 에서 엽니다.')),
      h('div', { class: 'stack mono', id: 'stack' }, frames.map((f) => [
        f.async ? h('div', { class: 'stack-async' }, `— ${f.async} —`) : null,
        h('div', { class: `stack-row${f.url ? '' : ' off'}`, title: f.url || null, on: f.url ? { click: () => open(f.url, f.line, f.col) } : null },
          h('span', { class: 'fn' }, f.fn || t('(anonymous)', '(이름 없음)')),
          h('span', { class: 'at' }, f.url ? `${fileOf(f.url)}:${f.line + 1}:${f.col + 1}` : '')),
      ])));
    },
  };
}

// 메모장: 진단하며 적는 글 하나. 확장 저장소에 남고, 파일로 내려받을 수 있다(설계서 8.8절).
import { h } from '../lib/dom.js';
import { live, liveAttr } from '../lib/lang.js';

// pad: createPad 가 준 것. download(text): 파일로 내려받는다.
export function mountNotes(root, pad, download) {
  const area = liveAttr(h('textarea', { class: 'pad-text', id: 'pad-text', spellcheck: false }), 'placeholder',
    'Notes for this engagement. Saved as you type and kept after the panel closes.', '진단하며 적는 메모. 치는 대로 저장되고 패널을 닫아도 남습니다.');
  const save = h('button', { class: 'btn sm', id: 'pad-download', on: { click: () => download(pad.text) } }, live('Download .md', '.md 로 내려받기'));
  root.append(h('div', { class: 'bar' }, h('b', null, live('Notes', '메모장')),
    h('span', { class: 'dim' }, live('one notepad, kept in the extension. Send a request here from its Note tab.', '메모장 하나를 확장에 저장합니다. 요청의 메모 탭에서 이리로 보낼 수 있습니다.')),
    h('span', { class: 'grow' }), save), area);
  area.addEventListener('input', () => pad.set(area.value));
  const fill = () => { if (area.value !== pad.text) area.value = pad.text; };
  pad.on(fill);
  return { refresh: fill, show(on) { root.hidden = !on; if (on) fill(); } };
}

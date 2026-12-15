// Note: 요청별 메모. 기록의 note 에 둔다. 메모가 있는 요청은 Requests 에 표시되고 검색에 걸린다(설계서 8.6절).
import { h } from '../lib/dom.js';
import { liveAttr, live } from '../lib/lang.js';

// changed(): 메모가 바뀌었다(목록의 표시를 다시 그린다). send(record): 이 요청을 메모장으로 보낸다.
export function mountNote(root, changed, send) {
  const area = liveAttr(h('textarea', { class: 'note-text', id: 'note-text', spellcheck: false }), 'placeholder', 'Your memo for this request…', '이 요청에 대한 메모…');
  root.append(h('div', { class: 'stack-hint dim' }, live('Kept while this panel is open. Requests with a memo are marked in the list and found by the filter.',
    '이 패널이 열려 있는 동안 남습니다. 메모가 있는 요청은 목록에 표시되고 거르기에 걸립니다.')), area,
    send ? h('div', { class: 'note-foot' }, liveAttr(h('button', { class: 'btn sm', id: 'note-send', on: { click: () => { if (record) send(record); } } }, live('Send to Notes', '메모장으로 보내기')),
      'title', 'Append this request (line, memo, raw request) to the notepad, which is kept after the panel closes', '이 요청(줄, 메모, 요청 원문)을 메모장 끝에 붙입니다. 메모장은 패널을 닫아도 남습니다')) : null);
  let record = null;
  area.addEventListener('input', () => {
    if (!record) return;
    record.note = area.value;
    changed();
  });
  return {
    show(next) {
      if (record !== next) area.value = next.note || '';
      record = next;
    },
  };
}

// 값 풀어 보기: 원문에서 글을 끌어 고르면, URL 인코딩·Base64·JWT·16진수로 보이는 것을 풀어 상세 칸 아래에 보인다(설계서 8.6절).
// 캡처한 글은 글 노드로만 넣는다.
import { h, add, clear } from '../lib/dom.js';
import { decodeValue } from '../lib/decode.js';
import { t } from '../lib/lang.js';

export function mountDecodeBar(root) {
  const bar = h('div', { class: 'decbar', id: 'decoded', hidden: true });
  root.append(bar);
  let shown = '';

  function update() {
    const selection = document.getSelection();
    const node = selection?.anchorNode;
    const inside = node && root.contains(node) && !bar.contains(node) && (node.nodeType === 1 ? node : node.parentElement)?.closest('.message');
    const text = inside ? selection.toString() : '';
    if (bar.contains(node)) return;                // 푼 글을 고르는 중(복사하려고)
    if (text === shown) return;
    shown = text;
    const found = text ? decodeValue(text) : [];
    bar.hidden = !found.length;
    clear(bar);
    add(bar, found.map((d) => h('div', { class: 'dec-item' }, h('u', null, t(`DECODED · ${d.kind}`, `풀어 본 내용 · ${d.kind}`)), h('pre', { class: 'mono' }, d.text))));
  }
  document.addEventListener('selectionchange', update);
}

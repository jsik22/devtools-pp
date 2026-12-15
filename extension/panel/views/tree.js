// 왼쪽 나무(SITE): 호스트 아래에 경로 틀을 묶어 보인다. 고르면 가운데 목록을 거른다.
import { h } from '../lib/dom.js';
import { createVirtualList } from '../lib/vlist.js';
import { buildTree } from './tree-model.js';
import { t, live } from '../lib/lang.js';

// actions: { addHost(host), uncalled() → [{ template, kind }] }
export function mountTree(root, store, actions) {
  const toggled = new Set();
  let nodes = [];
  const viewport = h('div', { class: 'scroll' });
  root.append(h('h4', null, live('SITE', '사이트')), viewport);

  function render(i) {
    const node = nodes[i];
    const folds = node.kind !== 'leaf';
    const row = h('div', {
      class: `tree-row ${node.kind}${node.outside ? ' outside' : ''}${node.ghost ? ' ghost' : ''}${store.ui.treeKey === node.key ? ' sel' : ''}`,
      title: node.ghost ? t(`${node.label} — written in a script or page, never requested. The crawl does not open it.`, `${node.label} — 스크립트나 화면에 적혀 있지만 요청된 적이 없습니다. 크롤은 이 주소를 열지 않습니다.`) : node.label,
      style: { 'padding-left': `${8 + node.depth * 14}px` },
      on: { click: () => store.setUi({ treeKey: store.ui.treeKey === node.key ? null : node.key }) },
    },
    h('span', { class: `caret${folds ? (node.open ? ' open' : ' shut') : ''}`, on: folds ? { click: (e) => { e.stopPropagation(); toggle(node.key); } } : null }),
    node.method ? h('span', { class: 'm' }, node.method) : null,
    h('span', { class: 'label' }, node.label),
    node.dots ? h('span', { class: 'dots' }, node.dots.map((group) => h('i', { class: `dot ${group}` }))) : null,
    node.outside ? h('button', { class: 'btn sm add', title: t('Add this host to Scope', '이 호스트를 범위에 더하기'),
      on: { click: (e) => { e.stopPropagation(); actions.addHost(node.label); } } }, t('+ scope', '+ 범위')) : null,
    h('span', { class: 'c' }, node.ghost ? t('not called', '안 불림') : String(node.count)));
    return row;
  }

  const list = createVirtualList({ viewport, rowHeight: 22, count: () => nodes.length, render });

  function toggle(key) {
    if (toggled.has(key)) toggled.delete(key); else toggled.add(key);
    refresh();
  }

  function refresh() {
    nodes = buildTree(store.records, { toggled, uncalled: actions.uncalled() });
    list.refresh();
  }

  return { refresh };
}

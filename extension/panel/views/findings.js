// Findings: 발견 목록. 세 묶음으로 나눠 보이고, 줄을 고르면 오른쪽에 잡은 자리가 열린다.
// 캡처한 글(자리, 값)은 글 노드로만 넣는다.
import { h, add, clear } from '../lib/dom.js';
import { filterFindings } from './tree-model.js';
import { countText } from './spots.js';
import { t, onLang } from '../lib/lang.js';

// deps: { verdicts(createVerdicts), openRules() }
export function mountFindings(root, store, findings, { verdicts, openRules = () => {} } = {}) {
  const chips = h('div', { class: 'bar fbar' });
  const empty = h('div', { class: 'empty', hidden: true });
  const viewport = h('div', { class: 'scroll flist', id: 'findings', tabIndex: 0 });
  root.append(chips, empty, viewport);

  let lastList = null;
  let lastSig = '';
  let order = [];            // 보이는 발견의 열쇠, 위에서 아래로
  let commonOpen = false;
  let falseOpen = false;     // 오탐으로 처리한 것을 펴 두었는가
  onLang(() => { lastList = null; });      // 언어가 바뀌면 다시 그린다

  const select = (key) => store.setUi({ selected: { type: 'finding', key, at: 0 } });

  function chip(group, label, count) {
    return h('button', { class: `chip${(store.ui.findingGroup || null) === group ? ' on' : ''}`, dataset: { group: group || 'all' },
      on: { click: () => store.setUi({ findingGroup: group }) } }, `${label} ${count}`);
  }

  function row(f, selected) {
    return h('div', { class: `finding-row${selected ? ' sel' : ''}`, dataset: { key: f.key, rule: f.rule }, on: { click: () => select(f.key) } },
      h('span', { class: `kind k-${f.group}` }, f.kind),
      h('div', { class: 'what' },
        h('div', { class: 't' }, h('span', { class: 'title' }, f.title), f.isNew ? h('span', { class: 'new' }, t('NEW', '새로 나옴')) : null),
        h('div', { class: 's' }, h('span', { class: 'count' }, countText(f)), f.tag ? h('span', { class: `tag ${f.tag.tone}` }, f.tag.text) : null,
          verdicts?.get(f.key) === 'tp' ? h('span', { class: 'tag green verdict' }, t('✔ confirmed', '✔ 정탐')) : verdicts?.get(f.key) === 'fp' ? h('span', { class: 'tag gray verdict' }, t('false positive', '오탐'))
            : verdicts?.get(f.key) === 'na' ? h('span', { class: 'tag gray verdict' }, t('N/A', '해당 없음')) : null)),
      h('span', { class: 'place mono', title: f.place }, f.place));
  }

  // 여러 화면에 똑같이 나와 발견에서 뺀 값(바닥글의 대표전화 따위). 접어 두고, 누르면 편다.
  function commonBlock(common) {
    const box = h('div', { class: 'common' },
      h('button', { class: `common-head${commonOpen ? ' open' : ''}`, on: { click: () => { commonOpen = !commonOpen; refresh(); } } },
        t(`Values on every page (${common.length})`, `모든 화면에 나오는 값 (${common.length})`), h('span', null, t('left out of the findings above', '위의 발견에서는 뺐습니다'))));
    if (commonOpen) {
      for (const c of common) {
        box.append(h('div', { class: 'common-row' }, h('span', { class: 'dim' }, c.kind), h('span', { class: 'mono' }, c.value),
          h('span', { class: 'dim' }, `${t(`${c.pages} pages`, `화면 ${c.pages}개`)} · ${c.host}`)));
      }
    }
    return box;
  }

  function refresh() {
    const list = findings.list();
    const ui = store.ui;
    const selectedKey = ui.selected?.type === 'finding' ? ui.selected.key : '';
    const sig = `${ui.findingGroup}|${ui.treeKey}|${selectedKey}|${commonOpen}|${falseOpen}|${verdicts?.version}`;
    if (list === lastList && sig === lastSig) return;      // 달라진 것이 없으면 다시 그리지 않는다
    lastList = list;
    lastSig = sig;

    const pick = filterFindings(ui.treeKey);
    const isFalse = (f) => !!verdicts?.isMuted(f.key);       // 오탐이거나 해당 없음
    const dismissed = list.groups.flatMap((g) => g.findings.filter((f) => pick(f) && isFalse(f)));      // 오탐·해당 없음으로 처리한 것은 아래에 접어 둔다
    const groups = list.groups.map((g) => ({ ...g, findings: g.findings.filter((f) => pick(f) && !isFalse(f)) }));
    const total = groups.reduce((n, g) => n + g.findings.length, 0);
    clear(chips);
    // 칸이 좁으면 묶음 단추가 잘리고, 내 규칙 단추는 늘 보인다
    add(chips, h('span', { class: 'fchips' }, chip(null, t('All', '전체'), total), groups.filter((g) => g.id !== 'custom' || g.findings.length).map((g) => chip(g.id, g.title, g.findings.length))),
      h('button', { class: 'btn sm', id: 'rules-open', title: t('Rules you write yourself, e.g. your organization’s employee numbers', '직접 적는 규칙(기관의 사번 체계 등)'), on: { click: openRules } }, t('+ My rule', '+ 내 규칙')));

    order = [];
    const frag = document.createDocumentFragment();
    for (const g of groups) {
      if ((ui.findingGroup && ui.findingGroup !== g.id) || !g.findings.length) continue;
      frag.append(h('div', { class: 'ghead' }, g.title, h('span', null, `${g.findings.length} · ${g.hint}`)));
      for (const f of g.findings) { order.push(f.key); frag.append(row(f, f.key === selectedKey)); }
    }
    const common = ui.treeKey ? list.common.filter((c) => pick({ host: c.host, place: c.host })) : list.common;
    if (common.length) frag.append(commonBlock(common));
    if (dismissed.length) {
      const box = h('div', { class: 'common', id: 'dismissed' },
        h('button', { class: `common-head${falseOpen ? ' open' : ''}`, on: { click: () => { falseOpen = !falseOpen; refresh(); } } },
          t(`Set aside: false positives and N/A (${dismissed.length})`, `빼 둔 것: 오탐·해당 없음 (${dismissed.length})`), h('span', null, t('not counted above; select one to undo', '위에서는 세지 않습니다. 골라서 되돌릴 수 있습니다'))));
      if (falseOpen) for (const f of dismissed) { order.push(f.key); box.append(row(f, f.key === selectedKey)); }
      frag.append(box);
    }

    const all = list.groups.reduce((n, g) => n + g.findings.length, 0);
    empty.hidden = order.length > 0 || common.length > 0 || dismissed.length > 0;
    if (!empty.hidden) {
      empty.textContent = all
        ? t('Nothing here for this filter.', '거른 조건에 맞는 것이 없습니다.')
        : t('No findings yet. Use the site with this panel open: responses are checked as they arrive. Reload the page to check what it loaded before the panel opened.', '아직 발견이 없습니다. 이 패널을 연 채로 사이트를 쓰면 들어오는 응답을 살핍니다. 패널을 열기 전에 불러온 것까지 살피려면 화면을 새로 고치세요.');
    }
    viewport.hidden = !empty.hidden;
    viewport.replaceChildren(frag);
  }

  // 위아래 화살표로 고른 줄을 옮긴다.
  viewport.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const at = order.indexOf(store.ui.selected?.type === 'finding' ? store.ui.selected.key : '');
    const next = order[Math.max(0, Math.min(order.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))];
    if (next === undefined) return;
    select(next);
    viewport.querySelector('.finding-row.sel')?.scrollIntoView({ block: 'nearest' });
  });

  return { refresh, show(on) { root.hidden = !on; } };
}

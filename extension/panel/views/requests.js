// Requests: 요청 표. 경로가 첫 자리이고 호스트는 왼쪽 나무가 맡는다. 보이는 줄만 그린다.
import { h } from '../lib/dom.js';
import { createVirtualList } from '../lib/vlist.js';
import { formatBytes } from '../lib/http.js';
import { filterRecords, TYPE_GROUPS } from './tree-model.js';
import { dotsOf } from './spots.js';
import { t, live, liveAttr } from '../lib/lang.js';

const KNOWN = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);

function clock(iso) {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  const two = (n) => String(n).padStart(2, '0');
  return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
}

// 누가 보낸 요청인지(you, crawl)를 화면 글로
export const byLabel = (by) => ({ you: t('you', '사람'), crawl: t('crawl', '크롤'), replay: t('replay', '재전송') }[by] || by || '');

export function statusOf(record) {
  if (record.notSent) return { text: t('not sent', '안 보냄'), cls: 'dim', title: t('Blocked before it reached the server', '서버에 닿기 전에 막혔습니다') };
  if (!record.status) return { text: t('failed', '실패'), cls: 's0', title: record.error || t('No response', '응답 없음') };
  return { text: String(record.status), cls: `s${String(record.status)[0]}`, title: record.statusText };
}

export function mountRequests(root, store) {
  let shown = [];
  const search = h('input', { id: 'search', class: 'search', type: 'search', on: { input: () => store.setUi({ search: search.value }) } });
  liveAttr(search, 'placeholder', 'Search', '검색');
  liveAttr(search, 'title', 'Matches the URL (path included), request and response bodies, method, status and note', 'URL(경로 포함)·요청과 응답 본문·메서드·상태·메모에서 찾습니다');
  // 유형 거르기: 누르면 묶음마다 체크 칸이 있는 작은 차림이 열린다. 체크를 풀면 그 유형이 목록에서 빠진다
  const hidden = () => new Set(store.ui.hideTypes || []);
  const setHidden = (set) => store.setUi({ hideTypes: TYPE_GROUPS.map((g) => g.id).filter((id) => set.has(id)) });
  const boxes = TYPE_GROUPS.map((g) => {
    const box = h('input', { type: 'checkbox', dataset: { type: g.id }, on: { change: () => { const set = hidden(); if (box.checked) set.delete(g.id); else set.add(g.id); setHidden(set); } } });
    return { g, box, label: h('label', { class: 'remember' }, box, live(g.en, g.ko)) };
  });
  const typeMenu = h('div', { class: 'pop typemenu', id: 'type-menu', hidden: true },
    boxes.map((b) => b.label),
    h('div', { class: 'row' },
      h('button', { class: 'btn sm', id: 'type-all', on: { click: () => setHidden(new Set()) } }, live('All', '모두')),
      h('button', { class: 'btn sm', id: 'type-api', title: t('Documents and XHR / Fetch only', '문서와 XHR·Fetch 만'), on: { click: () => setHidden(new Set(TYPE_GROUPS.map((g) => g.id).filter((id) => id !== 'doc' && id !== 'api'))) } }, live('Docs & API only', '문서·API만'))));
  const typeBtn = h('button', { class: 'btn sm typebtn', id: 'type-filter', on: { click: (e) => { e.stopPropagation(); typeMenu.hidden = !typeMenu.hidden; } } });
  typeMenu.addEventListener('click', (e) => e.stopPropagation());
  document.addEventListener('click', () => { typeMenu.hidden = true; });
  function showTypes() {
    const set = hidden();
    for (const b of boxes) b.box.checked = !set.has(b.g.id);
    typeBtn.textContent = set.size ? t(`Type ${TYPE_GROUPS.length - set.size}/${TYPE_GROUPS.length} ▾`, `유형 ${TYPE_GROUPS.length - set.size}/${TYPE_GROUPS.length} ▾`) : t('Type ▾', '유형 ▾');
    typeBtn.classList.toggle('on', set.size > 0);
  }
  const count = h('span', { class: 'dim', id: 'req-count' });
  const viewport = h('div', { class: 'scroll', tabIndex: 0 });
  const empty = h('div', { class: 'empty', hidden: true });
  const foot = h('div', { class: 'foot', hidden: true });

  root.append(
    h('div', { class: 'bar' }, count, typeBtn, search),
    typeMenu,
    h('div', { class: 'rhead' }, h('span', null, live('Time', '시각')), h('span', null, live('Method', '메서드')), h('span', null, live('Path', '경로')),
      h('span', null, live('Status', '상태')), h('span', null, live('Type', '유형')), h('span', null, live('Size', '크기')), h('span', null, live('By', '보낸 쪽')), h('span')),
    empty, viewport, foot);

  const selectedId = () => (store.ui.selected?.type === 'request' ? store.ui.selected.id : null);

  function render(i) {
    const r = shown[i];
    const st = statusOf(r);
    return h('div', { class: `req-row${r.id === selectedId() ? ' sel' : ''}${r.notSent ? ' off' : ''}`, dataset: { id: r.id },
      on: { click: () => store.setUi({ selected: { type: 'request', id: r.id } }) } },
    h('span', { class: 'dim' }, clock(r.time)),
    h('span', { class: KNOWN.has(r.method) ? `m-${r.method}` : 'm-OTHER' }, r.method),
    h('span', { class: 'p', title: r.url }, r.path),
    h('span', { class: st.cls, title: st.title }, st.text),
    h('span', { class: 'dim' }, r.type),
    h('span', { class: 'dim' }, formatBytes(r.size)),
    h('span', { class: 'dim' }, byLabel(r.by)),
    h('span', { class: 'dots', title: r.note ? r.note.slice(0, 300) : t('Findings on this request', '이 요청에 걸린 발견') }, r.note ? h('b', { class: 'noted' }, '✎') : null, dotsOf(r).map((group) => h('i', { class: `dot ${group}` }))));
  }

  const list = createVirtualList({ viewport, rowHeight: 25, count: () => shown.length, render });

  // 위아래 화살표로 고른 줄을 옮긴다.
  viewport.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const at = shown.findIndex((r) => r.id === selectedId());
    const next = Math.max(0, Math.min(shown.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)));
    if (!shown[next]) return;
    store.setUi({ selected: { type: 'request', id: shown[next].id } });
    list.scrollTo(next);
  });

  function refresh() {
    const follow = list.atBottom();
    shown = filterRecords(store.records, store.ui);
    showTypes();
    const total = store.records.length;
    count.textContent = shown.length === total ? t(`${total} requests`, `요청 ${total}`) : t(`${shown.length} of ${total} requests`, `요청 ${shown.length} / ${total}`);
    empty.hidden = shown.length > 0;
    viewport.hidden = shown.length === 0;
    if (!shown.length) {
      empty.textContent = total
        ? t('Nothing matches the filter.', '거른 조건에 맞는 것이 없습니다.')
        : t('No requests yet. They appear here while this panel is open. Reload the page to capture what it loaded before the panel opened.', '아직 요청이 없습니다. 이 패널이 열려 있는 동안의 요청이 여기에 쌓입니다. 패널을 열기 전에 불러온 것까지 캡처하려면 화면을 새로 고치세요.');
    }
    foot.hidden = store.dropped === 0;
    if (store.dropped) foot.textContent = t(`${store.dropped} older requests dropped to stay under the limit.`, `상한을 넘지 않도록 오래된 요청 ${store.dropped}개를 버렸습니다.`);
    list.refresh();
    if (follow) list.toBottom();
  }

  return { refresh, show(on) { root.hidden = !on; } };
}

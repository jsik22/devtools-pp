// 줄 높이가 같은 가상 목록. 보이는 줄만 그린다.
import { h } from './dom.js';

// [start, end): 그릴 줄의 범위. overscan 만큼 위아래로 더 그린다.
export function visibleRange(scrollTop, viewHeight, rowHeight, count, overscan = 8) {
  if (count <= 0) return [0, 0];
  const first = Math.min(Math.floor(Math.max(scrollTop, 0) / rowHeight), count - 1);
  const start = Math.max(0, first - overscan);
  const end = Math.min(count, first + Math.ceil(viewHeight / rowHeight) + overscan);
  return [start, Math.max(start, end)];
}

// viewport: 스크롤되는 요소. count(): 줄 수. render(i): i 번째 줄의 요소.
export function createVirtualList({ viewport, rowHeight, count, render }) {
  const rows = h('div', { class: 'vl-rows' });
  const spacer = h('div', { class: 'vl-spacer' }, rows);
  viewport.append(spacer);
  let from = -1;
  let to = -1;

  function draw(force) {
    const n = count();
    spacer.style.height = `${n * rowHeight}px`;
    const [start, end] = visibleRange(viewport.scrollTop, viewport.clientHeight, rowHeight, n);
    if (!force && start === from && end === to) return;
    from = start;
    to = end;
    rows.style.transform = `translateY(${start * rowHeight}px)`;
    const frag = document.createDocumentFragment();
    for (let i = start; i < end; i++) frag.append(render(i));
    rows.replaceChildren(frag);
  }

  viewport.addEventListener('scroll', () => draw(false), { passive: true });
  new ResizeObserver(() => draw(false)).observe(viewport);

  return {
    refresh() { draw(true); },
    // i 번째 줄이 보이게 한다. 이미 보이면 그대로 둔다.
    scrollTo(i, align = 'nearest') {
      const top = i * rowHeight;
      const view = viewport.clientHeight;
      if (align === 'center') viewport.scrollTop = Math.max(0, top - (view - rowHeight) / 2);
      else if (top < viewport.scrollTop) viewport.scrollTop = top;
      else if (top + rowHeight > viewport.scrollTop + view) viewport.scrollTop = top + rowHeight - view;
      draw(false);
    },
    atBottom() { return viewport.scrollTop + viewport.clientHeight >= viewport.scrollHeight - rowHeight; },
    toBottom() { viewport.scrollTop = viewport.scrollHeight; draw(false); },
  };
}

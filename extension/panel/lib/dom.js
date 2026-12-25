// DOM 도우미. 캡처한 글은 언제나 글 노드로만 들어간다(HTML 로 해석되지 않는다).

// h('div', { class: 'row', dataset: { id: 3 }, on: { click: fn } }, '글', 자식…)
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value == null || value === false) continue;
      if (key === 'class') el.className = value;
      else if (key === 'dataset') Object.assign(el.dataset, value);
      else if (key === 'on') { for (const [type, fn] of Object.entries(value)) el.addEventListener(type, fn); }
      else if (key === 'style') { for (const [name, v] of Object.entries(value)) el.style.setProperty(name, v); }
      else if (key === 'innerHTML' || key === 'outerHTML') throw new Error('HTML 로 넣지 않는다');
      else if (key in el) el[key] = value;
      else el.setAttribute(key, value === true ? '' : String(value));
    }
  }
  append(el, children);
  return el;
}

// 자식을 붙인다. 배열은 펴고 null·false 는 건너뛴다(DOM 의 append 는 둘 다 글자로 넣는다).
export function add(el, ...children) {
  append(el, children);
  return el;
}

function append(el, children) {
  for (const child of children) {
    if (child == null || child === false) continue;
    if (Array.isArray(child)) append(el, child);
    else el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

export function clear(el) {
  el.replaceChildren();
}

// 화면을 다시 그리는 일을 한 프레임에 한 번으로 모은다.
export function throttled(fn) {
  let waiting = false;
  return () => {
    if (waiting) return;
    waiting = true;
    requestAnimationFrame(() => { waiting = false; fn(); });
  };
}

// 글을 클립보드에 넣는다. 단추를 누른 그 자리에서 부른다. 되었으면 true.
// copy 사건에 글을 바로 실어, 화면에서 골라 둔 글이 풀리지 않는다.
export function copyText(text) {
  const put = (e) => { e.clipboardData.setData('text/plain', text); e.preventDefault(); };
  document.addEventListener('copy', put, { once: true });
  try { return document.execCommand('copy'); } finally { document.removeEventListener('copy', put); }
}

// 위 줄: 화면 고르기, Scope, Crawl, 캡처 켜고 끄기, Clear. 지금 되는 것만 둔다.
import { h } from '../lib/dom.js';
import { t, live, liveAttr, onLang } from '../lib/lang.js';

// actions: { setScope(text), toggleCapture() → boolean(capturing), clear(), crawl(), toggleLang(), fileMenu() }
export function mountTopbar(root, store, actions) {
  const tabs = new Map();
  const tab = (view, label) => {
    const n = h('span', { class: 'n' }, '0');
    const el = h('button', { class: 'tab', dataset: { view }, on: { click: () => store.setUi({ view }) } }, label, n);
    tabs.set(view, { el, n });
    return el;
  };

  const scope = h('input', { id: 'scope', type: 'text', spellcheck: false,
    on: {
      change: () => actions.setScope(scope.value),
      keydown: (e) => { if (e.key === 'Enter') scope.blur(); },
    } });

  liveAttr(scope, 'placeholder', 'all hosts', '모든 호스트');
  liveAttr(scope, 'title', 'Hosts and paths to keep, comma separated. Example: example.com, api.example.com/v1/*', '남길 호스트와 경로를 쉼표로 나눠 적습니다. 예: example.com, api.example.com/v1/*');

  const dot = h('i');
  const capLabel = h('span');
  const capture = h('button', { id: 'capture', class: 'pill', on: { click: () => setCapturing(actions.toggleCapture()) } }, dot, capLabel);
  liveAttr(capture, 'title', 'Pause or resume capture', '캡처를 멈추거나 다시 켭니다');
  let capturing = true;
  function setCapturing(on) {
    capturing = on;
    capture.classList.toggle('off', !on);
    capLabel.textContent = on ? t('Capturing', '캡처 중') : t('Paused', '멈춤');
  }
  const crawl = h('button', { id: 'crawl', class: 'btn primary', on: { click: () => actions.crawl() } });
  let crawling = false;
  let crawlBlocked = false;      // 인터셉트가 켜져 있어 Crawl 을 시작할 수 없다
  // on: Crawl 이 돌거나 멈춰 기다리는 중이다
  function setCrawling(on) {
    crawling = on;
    crawl.textContent = on ? t('■ Stop crawl', '■ 크롤 중지') : t('▶ Crawl', '▶ 크롤');
    crawl.className = on ? 'btn danger' : 'btn primary';
    crawl.disabled = crawlBlocked && !on;
    crawl.title = crawl.disabled ? t('Intercept is on. Turn it off to start a crawl.', '인터셉트가 켜져 있습니다. 크롤을 시작하려면 인터셉트를 끄세요.')
      : t('Press through this site and record every request', '이 사이트의 화면을 눌러 가며 모든 요청을 기록합니다');
  }
  // 누르면 바뀔 언어의 이름을 보인다
  const lang = h('button', { id: 'lang', class: 'btn', on: { click: () => actions.toggleLang() } }, live('한국어', 'English'));
  liveAttr(lang, 'title', '화면 글을 한국어로 바꿉니다', 'Switch the interface to English');
  const clearBtn = h('button', { id: 'clear', class: 'btn', on: { click: () => actions.clear() } }, live('Clear', '지우기'));
  liveAttr(clearBtn, 'title', 'Remove everything captured so far', '지금까지 캡처한 것을 모두 지웁니다');
  const fileBtn = h('button', { id: 'file', class: 'btn', on: { click: () => actions.fileMenu() } }, live('File ▾', '파일 ▾'));
  liveAttr(fileBtn, 'title', 'Export what is captured to a file, or import a file', '모은 것을 파일로 내보내거나 파일을 가져옵니다');
  setCapturing(true);
  setCrawling(false);
  onLang(() => { setCapturing(capturing); setCrawling(crawling); });

  root.append(
    h('div', { class: 'brand' }, 'DevTools', h('b', null, '++')),
    h('nav', { class: 'nav', id: 'nav' }, tab('findings', live('Findings', '발견')), tab('requests', live('Requests', '요청')), tab('held', live('Held', '보류')), tab('notes', live('Notes', '메모장'))),
    h('div', { class: 'grow' }),
    h('label', { class: 'scope' }, live('Scope', '범위'), scope),
    crawl,
    capture,
    clearBtn,
    fileBtn,
    lang,
  );

  return {
    setScopeText(text) { scope.value = text; },
    setCapturing,
    setCrawling,
    setCrawlBlocked(on) { crawlBlocked = on; setCrawling(crawling); },
    // counts: { findings: n, requests: n, held: n }
    refresh(counts) {
      for (const [view, { el, n }] of tabs) {
        el.classList.toggle('on', store.ui.view === view);
        n.textContent = String(counts[view] ?? 0);
        n.hidden = counts[view] === undefined;         // 세는 것이 없는 탭(메모장)
        if (view === 'held') el.classList.toggle('warn', (counts.held ?? 0) > 0);
      }
    },
  };
}

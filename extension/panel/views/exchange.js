// 내보내기·가져오기의 화면 쪽: 고를 것이 있을 때의 작은 창, 파일 고르기, 잠깐 뜨는 알림(설계서 8.7절).
import { h, add, clear } from '../lib/dom.js';
import { t, live, liveAttr } from '../lib/lang.js';

// actions: { counts() → { all, filtered }(거른 것이 없으면 filtered 는 null), exportNow(onlyFiltered), reportNow(), importText(text) }
export function mountExchange(root, actions) {
  const box = h('div', { class: 'pop', id: 'export-pop', hidden: true });
  const file = h('input', { type: 'file', id: 'import-file', accept: '.json,application/json', hidden: true });
  const toast = h('div', { class: 'toast', id: 'toast', hidden: true });
  // 위 줄의 파일 단추가 여는 작은 차림: 내보내기, 보고서, 가져오기
  const pick = (id, en, ko, titleEn, titleKo, run) => liveAttr(h('button', { class: 'btn', id, on: { click: () => { menu.hidden = true; run(); } } }, live(en, ko)), 'title', titleEn, titleKo);
  const menu = h('div', { class: 'pop filemenu', id: 'file-pop', hidden: true },
    pick('export', 'Export…', '내보내기…', 'Save requests, findings, verdicts and notes as one JSON file', '요청·발견·판정·메모를 JSON 파일 하나로 저장합니다', () => api.exportClicked()),
    pick('report', 'Report (HTML)', '보고서 (HTML)', 'Save the findings, your verdicts and where each was caught as one HTML file', '발견과 판정, 잡은 자리를 HTML 파일 하나로 저장합니다', () => actions.reportNow()),
    pick('import', 'Import…', '가져오기…', 'Open an exported file. It replaces what is captured now.', '내보낸 파일을 엽니다. 지금 캡처한 것을 대신합니다.', () => api.importClicked()));
  root.append(box, menu, file, toast);
  let timer = null;

  const close = () => { box.hidden = true; clear(box); };
  file.addEventListener('change', async () => {
    const picked = file.files?.[0];
    file.value = '';                       // 같은 파일을 다시 골라도 change 가 나게
    if (!picked) return;
    let text = null;
    try { text = await picked.text(); } catch { /* 읽지 못한 파일 */ }
    actions.importText(text ?? '');
  });

  const api = {
    menuClicked() { menu.hidden = !menu.hidden; },
    // 거른 것이 있으면 전부와 거른 것 가운데 고르게 한다. 없으면 바로 낸다.
    exportClicked() {
      if (!box.hidden) { close(); return; }
      const { all, filtered } = actions.counts();
      if (filtered === null || filtered === all) { actions.exportNow(false); return; }
      const go = (only) => () => { close(); actions.exportNow(only); };
      clear(box);
      add(box, h('h3', null, t('Export', '내보내기')),
        h('p', { class: 'dim rules-lead' }, t('One JSON file: requests as captured (nothing masked), findings with your verdicts, notes, your rules and the crawl log.',
          'JSON 파일 하나로 냅니다: 캡처한 그대로의 요청(가리지 않음), 발견과 판정, 메모, 내 규칙, 크롤 기록.')),
        h('div', { class: 'row' },
          h('button', { class: 'btn', on: { click: close } }, t('Cancel', '취소')),
          h('button', { class: 'btn', id: 'export-filtered', on: { click: go(true) } }, t(`Only what is listed (${filtered})`, `지금 거른 것만 (${filtered})`)),
          h('button', { class: 'btn primary', id: 'export-all', on: { click: go(false) } }, t(`Everything (${all})`, `전부 (${all})`))));
      box.hidden = false;
    },
    importClicked() { file.click(); },
    notify(text, bad = false) {
      toast.textContent = text;
      toast.classList.toggle('bad', bad);
      toast.hidden = false;
      clearTimeout(timer);
      timer = setTimeout(() => { toast.hidden = true; }, 7000);
    },
  };
  return api;
}

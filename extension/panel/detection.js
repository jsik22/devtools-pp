// 탐지 연결: 저장소에 들어온 기록을 훑어 발견으로 묶고, 화면 글을 읽어 견준다.
import { splitUrl } from './lib/url.js';
import { createFindings } from './detect/findings.js';
import { createScreens, examine } from './detect/screen.js';

const WAITING = 500;      // 화면 글을 기다리는 기록의 수. 넘으면 오래된 것부터 잊는다

// 검사 중인 화면에서 돌려 보이는 글을 읽는 식(inspectedWindow.eval). 보이는 입력 칸의 값을 잇고, 같은 출처의 프레임 안도 읽는다.
// 비밀번호 칸과 hidden 칸은 읽지 않는다.
export const SCREEN_TEXT = `(() => {
  const out = [];
  const read = (win, depth) => {
    let doc;
    try { doc = win.document; } catch (e) { return; }
    if (!doc || !doc.body) return;
    out.push(doc.body.innerText || '');
    for (const el of doc.querySelectorAll('input, textarea, select')) {
      if (el.type === 'hidden' || el.type === 'password' || !el.getClientRects().length) continue;
      const value = el.tagName === 'SELECT' ? (el.selectedOptions[0] ? el.selectedOptions[0].text : '') : el.value;
      if (value) out.push(value);
    }
    if (depth < 3) for (let i = 0; i < win.frames.length && i < 30; i++) read(win.frames[i], depth + 1);
  };
  read(window, 0);
  return out.join('\\n').slice(0, 2000000);
})()`;

// makeRunner(onResult) 는 { scan(record, opts), dispose() } 를 준다. readScreen(done) 은 화면 글을 읽어 done(글 또는 null) 을 부른다.
// getPage() 는 검사 중인 화면의 주소다. 발견이 달라지면 onChange 를 부른다.
export function startDetection({ store, makeRunner, readScreen, getPage, onChange = () => {}, delayMs = 1000 }) {
  const findings = createFindings();
  const screens = createScreens();
  const scannedBody = new WeakMap();    // 기록 → 훑었을 때의 본문(같은 것을 두 번 훑지 않으려고)
  const waiting = new Map();            // 화면 글과 견주기를 기다리는 기록: 번호 → 개인정보 탐지값
  let timer = null;
  let firstAsked = 0;
  let lastId = 0;
  let custom = [];                      // 내 규칙(normalizeRules 를 거친 것)

  function read() {
    timer = null;
    firstAsked = 0;
    const afterId = lastId;
    readScreen((text) => {
      const page = getPage();
      if (typeof text === 'string' && page) screens.add({ url: page, text, afterId });
      let changed = false;
      for (const [id, pii] of [...waiting]) {
        const record = store.get(id);
        const outcome = record ? examine(record, pii, screens) : null;
        if (outcome) { findings.outcome(id, outcome); changed = true; }
        if (outcome || !record) waiting.delete(id);
      }
      if (changed) onChange();
    });
  }

  // 조금 뒤에 화면을 읽는다. 그사이 또 오면 다시 기다리되, 요청이 끊이지 않는 화면에서도 읽도록 다섯 번까지만 미룬다.
  function askScreen() {
    const now = Date.now();
    firstAsked = firstAsked || now;
    if (timer && now - firstAsked > 5 * delayMs) return;
    clearTimeout(timer);
    timer = setTimeout(read, delayMs);
  }

  function onResult(result) {
    const record = store.get(result.id);
    if (!record) return;
    store.patch(record.id, { hits: result.hits || [] });
    findings.put(record, result);
    const pii = result.pii || [];
    // 개인정보가 잡혔거나 JSON 이면 화면과 견준다(JSON 은 화면에 보인 적 없는 권한·내부용 칸을 본다)
    if (typeof record.body === 'string' && (pii.length || /^\s*[{[]/.test(record.body))) {
      waiting.delete(record.id);
      waiting.set(record.id, pii);
      if (waiting.size > WAITING) waiting.delete(waiting.keys().next().value);
      askScreen();
    }
    onChange();
  }

  const runner = makeRunner(onResult);

  // 본문이 온 기록(본문이 없을 기록은 바로)을 훑는다. 범위 밖의 가벼운 기록은 훑지 않는다.
  function consider(record) {
    if (!record || record.light || !record.inScope || record.bodyState === 'pending') return;
    if (scannedBody.has(record) && scannedBody.get(record) === record.body) return;
    scannedBody.set(record, record.body);
    // 가져온 기록은 그것을 캡처하던 때의 화면을 기준으로 한다(모르면 요청 쪽 힌트를 모두 낸다)
    runner.scan(record, { firstParty: splitUrl(record.imported ? record.page : getPage())?.host || '', custom });
  }

  const off = [
    store.on('record', (record) => { if (record.id > lastId) lastId = record.id; consider(record); }),
    store.on('changed', (id) => consider(store.get(id))),
    store.on('removed', (ids) => {
      for (const id of ids) { findings.remove(id); waiting.delete(id); }
      onChange();
    }),
    store.on('cleared', () => { findings.clear(); waiting.clear(); onChange(); }),
  ];

  return {
    findings,
    screens,
    // 내 규칙이 바뀌었다. 이미 모은 기록도 다시 훑는다.
    setCustom(rules) {
      custom = rules || [];
      findings.setCustom(custom);
      for (const record of store.records) { scannedBody.delete(record); consider(record); }
      onChange();
    },
    dispose() {
      for (const stop of off) stop();
      clearTimeout(timer);
      runner.dispose();
    },
  };
}

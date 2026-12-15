// 오른쪽 상세: 머리(무엇을, 어디서)와 원문. 발견을 고르면 잡은 자리를 넘겨 가며 보고, 요청을 고르면 그 요청을 본다.
import { h, add, clear } from '../lib/dom.js';
import { formatBytes } from '../lib/http.js';
import { splitUrl } from '../lib/url.js';
import { findJwt, jwtInfo } from '../detect/jwt.js';
import { mountMessage } from './message.js';
import { statusOf, byLabel } from './requests.js';
import { spotsOf, stepSpot, stepResponse, countText } from './spots.js';
import { guessLabel } from './held.js';
import { t, onLang } from '../lib/lang.js';
import { mountReplay } from './replay.js';
import { mountStack } from './stack.js';
import { mountNote } from './note.js';
import { mountIntercepted } from './intercepted.js';

// JWT 를 푼 글. 풀 수 없으면 null.
function decoded(record, mark) {
  const source = mark.part === 'res.body' ? record.body : mark.part === 'req.url' ? record.url : null;
  if (typeof source !== 'string') return null;
  let text = source.slice(mark.start, mark.end);
  let token = findJwt(text);
  if (!token) { try { text = decodeURIComponent(text); } catch { return null; } token = findJwt(text); }
  const info = token ? jwtInfo(token) : null;
  if (!info) return null;
  const exp = info.exp === null ? t('no exp claim', 'exp 클레임 없음') : `exp ${new Date(info.exp * 1000).toISOString().replace('.000Z', 'Z')}`;
  return `${JSON.stringify(info.header)}\n${JSON.stringify(info.payload, null, 2)}\n${exp}`;
}

// 탭의 이름. 기록 하나를 보는 여러 방법이다
const TABS = [['message', () => t('Message', '원문')], ['replay', () => t('Replay', '다시 보내기')], ['stack', () => t('Stack', '콜스택')], ['note', () => t('Note', '메모')]];

// deps: { held(key) → Held 에 올라 있는 막힌 요청(없으면 null), replay(createReplay), intercept(createIntercept), openResource(url, line, col), noteChanged() }
export function mountDetail(root, store, findings, { held = () => null, replay, intercept, verdicts, setVerdict = () => {}, openResource = () => {}, noteChanged = () => {}, sendToNotes } = {}) {
  const head = h('div', { class: 'dhead' });
  const tabs = h('div', { class: 'dtabs' });
  const empty = h('div', { class: 'empty' });
  root.append(empty, head, tabs);
  const message = mountMessage(root);
  const panes = { replay: h('div', { class: 'dpane', hidden: true }), stack: h('div', { class: 'dpane scroll', hidden: true }), note: h('div', { class: 'dpane', hidden: true }) };
  const stoppedPane = h('div', { class: 'dpane', hidden: true });
  root.append(panes.replay, panes.stack, panes.note, stoppedPane);
  const stoppedView = intercept ? mountIntercepted(stoppedPane, intercept) : null;
  const replayView = replay ? mountReplay(panes.replay, store, replay) : null;
  const stackView = mountStack(panes.stack, openResource);
  // 메모가 생기거나 없어지면 탭의 표시도 바뀐다
  const noteView = mountNote(panes.note, () => { noteChanged(); shownSig = ''; refresh(); }, sendToNotes);

  // 탭 줄과 그 아래를 그린다. 기록이 없거나 Crawl 이 막은 요청이면 원문만 있다.
  function body(record, opts, single = false) {
    const names = single || !replayView ? ['message'] : TABS.map(([name]) => name);
    const on = names.includes(store.ui.dtab) ? store.ui.dtab : 'message';
    stoppedPane.hidden = true;
    clear(tabs);
    add(tabs, TABS.filter(([name]) => names.includes(name)).map(([name, label]) => h('button', { class: `dtab${name === on ? ' on' : ''}`, dataset: { tab: name },
      on: { click: () => store.setUi({ dtab: name }) } }, label(), name === 'note' && record.note ? ' •' : null)));
    for (const [name, pane] of Object.entries(panes)) pane.hidden = name !== on;
    if (on === 'message') message.show(record, opts); else message.clear();
    if (on === 'replay') replayView.show(record); else replayView?.hide();
    if (on === 'stack') stackView.show(record);
    if (on === 'note') noteView.show(record);
  }
  function noBody() {
    clear(tabs);
    for (const pane of Object.values(panes)) pane.hidden = true;
    stoppedPane.hidden = true;
    replayView?.hide();
    message.clear();
  }
  let shownId = null;
  let shownSig = '';
  onLang(() => { shownSig = ''; });       // 언어가 바뀌면 다시 그린다

  function findingByKey(key) {
    for (const g of findings.list().groups) for (const f of g.findings) if (f.key === key) return f;
    return null;
  }

  function requestLine(record) {
    const st = statusOf(record);
    return [h('span', null, record.method), h('span', { class: 'path', title: record.url }, record.host + record.path), h('span', { class: st.cls, title: st.title }, st.text)];
  }

  function showFinding(f, sel) {
    const spots = spotsOf(f, store);
    const at = Math.max(0, Math.min(sel.at || 0, spots.length - 1));
    const spot = spots[at];
    const record = spot ? store.get(spot.recordId) : null;
    const sig = `f|${f.key}|${at}|${spots.length}|${record?.id}|${record?.bodyState}|${f.tag?.text}|${f.distinct}|${f.records.length}|${store.ui.dtab}|${verdicts?.get(f.key)}`;
    if (sig === shownSig) return;
    shownSig = sig;
    shownId = record ? record.id : null;
    // 정탐·오탐: 눌러 둔 것을 다시 누르면 판정을 거둔다
    const verdict = verdicts?.get(f.key) || '';
    const mark = (value, label, title) => h('button', { class: `btn sm vbtn ${value}${verdict === value ? ' on' : ''}`, dataset: { verdict: value }, title,
      on: { click: () => setVerdict(f.key, verdict === value ? '' : value) } }, label);

    const go = (next) => store.setUi({ selected: { type: 'finding', key: f.key, at: next } });
    const step = (id, label, next, title) => h('button', { class: 'btn sm', id, title, disabled: spots.length < 2, on: { click: () => go(next) } }, label);
    const responses = [...new Set(spots.map((s) => s.recordId))];
    const marked = spots.filter((s) => s.mark);

    clear(head);
    add(head, 
      h('div', { class: 'dtitle' }, h('span', { class: `kind k-${f.group}` }, f.kind), h('span', { class: 'ftitle' }, f.title),
        f.tag ? h('span', { class: `tag ${f.tag.tone}` }, f.tag.text) : null,
        verdicts ? [h('span', { class: 'grow' }),
          mark('tp', t('Confirmed', '정탐'), t('Mark as a real finding. Click again to clear.', '실제 발견으로 표시합니다. 다시 누르면 거둡니다.')),
          mark('fp', t('False positive', '오탐'), t('Wrongly detected. Moves it out of the list. Remembered for this site. Click again to clear.', '잘못 잡은 것입니다. 목록에서 빼 둡니다. 이 사이트에 기억합니다. 다시 누르면 거둡니다.')),
          mark('na', t('N/A', '해당 없음'), t('Correctly detected but not a problem, e.g. a public contact number. Moves it out of the list. Click again to clear.', '맞게 잡았지만 문제는 아닌 것입니다(공개된 대표번호 등). 목록에서 빼 둡니다. 다시 누르면 거둡니다.'))] : null),
      h('div', { class: 'dsub' }, h('span', { class: 'mono' }, f.place), h('span', null, '·'), h('span', null, countText(f))),
      h('p', { class: 'why' }, f.why),
      f.tag ? h('p', { class: 'why dim' }, t('Compared with the page as it was when captured.', '캡처할 때의 화면과 견준 결과입니다.')) : null);
    if (!record) {
      add(head, h('p', { class: 'why dim' }, t('The requests behind this finding are no longer kept.', '이 발견의 바탕이 된 요청은 이제 남아 있지 않습니다.')));
      noBody();
      return;
    }
    add(head, h('div', { class: 'evnav' },
      marked.length > 1 ? [
        step('spot-prev', '◂', stepSpot(spots, at, -1), t('Previous match', '앞 자리')),
        step('spot-next', '▸', stepSpot(spots, at, 1), t('Next match', '다음 자리')),
        h('span', { id: 'spot-at' }, spot.mark ? t(`Match ${marked.indexOf(spot) + 1} of ${marked.length}`, `잡은 자리 ${marked.indexOf(spot) + 1} / ${marked.length}`) : t(`${marked.length} matches`, `잡은 자리 ${marked.length}`)),
        h('span', { class: 'sep' }),
      ] : null,
      responses.length > 1 ? [
        step('res-prev', '◂', stepResponse(spots, at, -1), t('Previous response', '앞 응답')),
        step('res-next', '▸', stepResponse(spots, at, 1), t('Next response', '다음 응답')),
      ] : null,
      h('span', { id: 'res-at' }, `${f.group === 'testing' ? t('Request', '요청') : t('Response', '응답')} ${responses.indexOf(spot.recordId) + 1} ${t('of', '/')} ${responses.length}`),
      h('span', { class: 'evreq mono' }, requestLine(record))));
    if (f.rule === 'jwt' && spot.mark) {
      const text = decoded(record, spot.mark);
      if (text) add(head, h('div', { class: 'dec mono' }, h('u', null, t('DECODED', '풀어 본 내용')), `\n${text}`));
    }
    const mine = spots.filter((s) => s.recordId === record.id && s.mark);
    body(record, { marks: mine.map((s) => s.mark), focus: mine.indexOf(spot) });
  }

  function showRequest(record) {
    // 이 요청에 걸린 발견들
    const on = [];
    for (const hit of record.hits || []) {
      const f = findingByKey(`${hit.rule} ${hit.place}`);
      if (f && !on.includes(f)) on.push(f);
    }
    const sig = `r|${record.id}|${record.bodyState}|${(record.hits || []).length}|${on.map((f) => f.title).join('|')}|${store.ui.dtab}`;
    if (sig === shownSig) return;
    shownSig = sig;
    shownId = record.id;

    clear(head);
    add(head, 
      h('div', { class: 'dtitle' }, requestLine(record).slice(0, 2)),
      h('div', { class: 'dsub' },
        requestLine(record)[2],
        record.size ? h('span', null, formatBytes(record.size)) : null,
        record.ms != null ? h('span', null, `${record.ms} ms`) : null,
        record.time ? h('span', null, new Date(record.time).toLocaleTimeString()) : null,
        h('span', null, t(`by ${byLabel(record.by)}`, `보낸 쪽: ${byLabel(record.by)}`))),
      on.length ? h('div', { class: 'dfinds' }, on.map((f) => h('button', { class: `kind k-${f.group}`, title: t('Open this finding', '이 발견 열기'),
        on: { click: () => store.setUi({ view: 'findings', selected: { type: 'finding', key: f.key, at: Math.max(0, spotsOf(f, store).findIndex((s) => s.recordId === record.id)) } }) } }, f.title))) : null);
    body(record, { marks: (record.hits || []).flatMap((hit) => hit.marks) });
  }

  // Crawl 이 막은 쓰기 요청. 서버에 닿지 않았으므로 요청의 원문만 있다.
  function showHeld(item) {
    const sig = `h|${item.key}`;
    if (sig === shownSig) return;
    shownSig = sig;
    shownId = null;
    const u = splitUrl(item.url);
    clear(head);
    add(head,
      h('div', { class: 'dtitle' }, h('span', null, item.method), h('span', { class: 'path', title: item.url }, u ? u.host + u.pathname + u.search : item.url)),
      h('div', { class: 'dsub' }, h('span', null, t('Blocked by Crawl — it did not reach the server', '크롤이 막았습니다 — 서버에 닿지 않았습니다')), h('span', null, '·'), h('span', null, `${guessLabel(item.guess?.label)} (${item.guess?.why || t('a guess', '추측')})`)),
      h('p', { class: 'why dim' }, t('Send lets the crawl repeat the step that made this request. Drop keeps it blocked.', '보내기를 고르면 크롤이 이 요청을 만든 걸음을 다시 합니다. 막기를 고르면 계속 막습니다.')));
    body({
      id: null, method: item.method, url: item.url, host: u?.host || '', path: u ? u.pathname + u.search : item.url, httpVersion: 'HTTP/1.1',
      reqHeaders: item.mime ? [['Content-Type', item.mime]] : [], reqBody: item.body || null, reqMime: item.mime || '',
      resHeaders: [], status: 0, statusText: '', error: '', notSent: true, mime: '', type: 'xhr', size: 0, body: null, bodyState: 'none', hits: [],
    }, { marks: [] }, true);
  }

  // Intercept 가 멈춘 요청(또는 응답). 고쳐 보내는 글 상자가 뜬다.
  function showStopped(item) {
    const sig = `i|${item.id}`;
    if (sig !== shownSig) {
      shownSig = sig;
      shownId = null;
      const u = splitUrl(item.url);
      clear(head);
      add(head,
        h('div', { class: 'dtitle' }, h('span', null, item.method), h('span', { class: 'path', title: item.url }, u ? u.host + u.pathname + u.search : item.url)),
        h('div', { class: 'dsub' }, h('span', null, item.stage === 'response'
          ? t('Stopped by Intercept — the server answered, the page has not received it yet', '인터셉트가 멈췄습니다 — 서버는 답했고, 화면은 아직 받지 못했습니다')
          : t('Stopped by Intercept — it has not reached the server yet', '인터셉트가 멈췄습니다 — 아직 서버에 닿지 않았습니다'))));
      noBody();
    }
    stoppedPane.hidden = false;
    stoppedView.show(item);
  }

  function refresh() {
    const sel = store.ui.selected;
    const finding = sel?.type === 'finding' ? findingByKey(sel.key) : null;
    const record = sel?.type === 'request' ? store.get(sel.id) : null;
    const blocked = sel?.type === 'held' ? held(sel.key) : null;
    const stopped = sel?.type === 'icpt' && intercept ? intercept.state.held.find((item) => item.id === sel.key) : null;
    const any = !!(finding || record || blocked || stopped);
    empty.hidden = any;
    head.hidden = !any;
    tabs.hidden = !any || !!stopped;
    if (!stopped) stoppedView?.hide();
    if (stopped) return showStopped(stopped);
    if (finding) return showFinding(finding, sel);
    if (record) return showRequest(record);
    if (blocked) return showHeld(blocked);
    empty.textContent = store.ui.view === 'findings' ? t('Select a finding to see where it was found.', '발견을 고르면 어디서 잡았는지 보입니다.')
      : store.ui.view === 'held' ? t('Select a held request to see what it would send.', '막아 둔 요청을 고르면 무엇을 보내려 했는지 보입니다.') : t('Select a request to see its raw message.', '요청을 고르면 원문이 보입니다.');
    shownId = null;
    shownSig = '';
    noBody();
    return undefined;
  }

  return {
    refresh,
    // 보고 있는 요청이 바뀌었을 때만(본문이 도착했을 때) 다시 그린다.
    changed(id) { if (id === shownId) refresh(); },
  };
}

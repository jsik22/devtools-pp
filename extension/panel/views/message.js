// Message: 요청과 응답의 원문. 줄 번호, Raw·Pretty, 잡은 자리 표시, 고른 자리로 스크롤.
// 캡처한 글은 글 노드로만 넣는다. 긴 줄은 토막 내어 보이는 줄만 그린다.
import { h, copyText } from '../lib/dom.js';
import { createVirtualList } from '../lib/vlist.js';
import { splitLines, lineIndexOf, marksInLine } from '../lib/lines.js';
import { prettyJson } from '../lib/pretty.js';
import { rawRequest, rawResponse, formatBytes } from '../lib/http.js';
import { t, live, liveAttr } from '../lib/lang.js';

const LINE = 17;
const mode = { req: 'raw', res: 'raw' };   // 고른 보기는 다음 요청에도 이어진다

function looksJson(body) {
  if (typeof body !== 'string') return false;
  const c = body.trimStart()[0];
  return c === '{' || c === '[';
}

// 본문이 없는 까닭을 글로.
function bodyNote(record) {
  if (record.notSent) return t('Not sent. This request was blocked before it reached the server.', '보내지 않았습니다. 이 요청은 서버에 닿기 전에 막혔습니다.');
  if (!record.status && record.error) return t(`Failed: ${record.error}`, `실패: ${record.error}`);
  switch (record.bodyState) {
    case 'pending': return t('Reading the body…', '본문을 읽는 중…');
    case 'binary': return t(`Body not kept: ${record.mime || 'binary'} (${formatBytes(record.size)}).`, `본문을 남기지 않음: ${record.mime || 'binary'} (${formatBytes(record.size)}).`);
    case 'too-big': return t(`Body not kept: larger than 2 MB (${formatBytes(record.size)}).`, `본문을 남기지 않음: 2 MB 보다 큼 (${formatBytes(record.size)}).`);
    case 'missing': return record.early
      ? t('Body not captured: this request finished before the panel was opened. Reload the page to capture it.', '본문을 캡처하지 못함: 패널을 열기 전에 끝난 요청입니다. 화면을 새로 고치면 캡처됩니다.')
      : t('Body not captured: the page navigated away before it could be read.', '본문을 캡처하지 못함: 읽기 전에 화면이 다른 곳으로 넘어갔습니다.');
    case 'none': return record.light ? t('Body not captured: this host was outside Scope.', '본문을 캡처하지 않음: 범위 밖의 호스트입니다.') : '';
    default: return '';
  }
}

// 요청·응답 한쪽을 그리는 칸.
function createSide(key, title) {
  const info = h('span');
  const rawBtn = h('button', { on: { click: () => setMode('raw') } }, 'Raw');
  const prettyBtn = h('button', { on: { click: () => setMode('pretty') } }, 'Pretty');
  // 지금 보이는 글(Raw 또는 Pretty)을 통째로 복사한다
  const copyLabel = live('Copy', '복사');
  const copyBtn = h('button', { class: 'btn sm copy', dataset: { side: key }, on: { click: () => {
    copyBtn.textContent = copyText(text) ? t('Copied', '복사됨') : t('Copy failed', '복사 실패');
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => copyBtn.replaceChildren(copyLabel), 1500);
  } } }, copyLabel);
  let copyTimer = null;
  liveAttr(copyBtn, 'title', 'Copy the text as shown (Raw or Pretty)', '지금 보이는 글(Raw 또는 Pretty)을 복사합니다');
  const head = h('div', { class: 'mh' }, title, info, h('div', { class: 'seg' }, rawBtn, prettyBtn), copyBtn);
  const viewport = h('div', { class: `mv ${key}`, tabIndex: 0 });
  const note = h('div', { class: 'mnote', hidden: true });

  let src = null;          // { raw, body }: 지금 보이는 요청·응답
  let marks = [];          // Mark[] 가운데 이쪽 것 [{ mark, i }]
  let focus = -1;
  let text = '';
  let lines = [];
  let ranges = [];         // 보이는 글에서의 범위, start 차례
  let bodyStart = 0;

  function render(i) {
    const line = lines[i];
    const hits = marksInLine(line, ranges);
    const row = h('div', { class: `ln${hits.length ? ' hit' : ''}` }, h('i', null, line.cont ? '' : String(line.no)));
    const span = h('span');
    const lineText = text.slice(line.start, line.end);
    let at = 0;
    // 머리글 부분: 첫 줄과 헤더 이름에 색을 준다
    if (line.start < bodyStart && !line.cont) {
      if (i === 0 && !hits.length) { span.append(h('span', { class: 'fl' }, lineText)); at = lineText.length; }
      else if (i > 0) {
        const colon = lineText.indexOf(': ');
        if (colon > 0 && (!hits.length || hits[0].start >= colon)) { span.append(h('span', { class: 'hn' }, lineText.slice(0, colon))); at = colon; }
      }
    }
    for (const hit of hits) {
      const start = Math.max(hit.start, at);
      if (hit.end <= start) continue;                       // 앞 표시에 덮였다
      if (start > at) span.append(lineText.slice(at, start));
      span.append(h('mark', { class: ranges[hit.i].focus ? 'focus' : null, title: hit.label || null }, lineText.slice(start, hit.end)));
      at = hit.end;
    }
    if (at < lineText.length) span.append(lineText.slice(at));
    if (!lineText) span.append(' ');
    row.append(span);
    return row;
  }

  const list = createVirtualList({ viewport, rowHeight: LINE, count: () => lines.length, render });

  function build() {
    const raw = src.raw;
    let pretty = null;
    if (mode[key] === 'pretty' && looksJson(src.body)) pretty = prettyJson(src.body);
    text = pretty ? raw.text.slice(0, raw.bodyStart) + pretty.text : raw.text;
    bodyStart = raw.bodyStart;
    lines = text ? splitLines(text) : [];
    ranges = [];
    for (const { mark, i } of marks) {
      let range = raw.offsetOf(mark);
      if (!range) continue;
      if (pretty && range[0] >= raw.bodyStart) {
        range = pretty.mapRange(range[0] - raw.bodyStart, range[1] - raw.bodyStart).map((n) => n + raw.bodyStart);
      }
      ranges.push({ start: range[0], end: range[1], label: mark.label, focus: i === focus });
    }
    ranges.sort((a, b) => a.start - b.start);
    rawBtn.classList.toggle('on', !pretty);
    prettyBtn.classList.toggle('on', !!pretty);
    prettyBtn.disabled = !looksJson(src.body);
    viewport.hidden = lines.length === 0;
    copyBtn.disabled = !text;
    list.refresh();
  }

  function setMode(next) {
    if (!src || mode[key] === next) return;
    mode[key] = next;
    build();
    reveal();
  }

  // 고른 자리가 보이게 한다.
  function reveal() {
    const target = ranges.find((r) => r.focus);
    if (!target) return false;
    list.scrollTo(lineIndexOf(lines, target.start), 'center');
    viewport.querySelector('mark.focus')?.scrollIntoView({ block: 'nearest', inline: 'center' });
    return true;
  }

  return {
    head, viewport, note,
    show(next, nextMarks, nextFocus, infoText, noteText) {
      const same = src && next && src.id === next.id && src.raw.text === next.raw.text;
      src = next;
      marks = nextMarks;
      focus = nextFocus;
      info.textContent = infoText;
      note.textContent = noteText;
      note.hidden = !noteText;
      const top = viewport.scrollTop;
      build();
      if (!reveal()) viewport.scrollTop = same ? top : 0;
    },
    clear() { src = null; text = ''; lines = []; ranges = []; list.refresh(); },
  };
}

// only: 'res' 면 응답 쪽만 보인다(Replay 의 결과)
export function mountMessage(root, { only = '' } = {}) {
  const req = createSide('req', live('Request', '요청'));
  const res = createSide('res', live('Response', '응답'));
  const box = h('div', { class: 'message' }, only === 'res' ? null : [req.head, req.viewport], res.head, res.note, res.viewport);
  root.append(box);

  return {
    // marks: Mark[] (잡은 자리), focus: 그 가운데 화면에 끌어올 것의 번호
    show(record, { marks = [], focus = -1 } = {}) {
      box.hidden = false;
      const mine = (prefix) => marks.map((mark, i) => ({ mark, i })).filter((m) => m.mark.part.startsWith(prefix));
      req.show({ id: record.id, raw: rawRequest(record), body: record.reqBody }, mine('req.'), focus, '', '');
      const size = typeof record.body === 'string' ? formatBytes(record.size || record.body.length) : '';
      res.show({ id: record.id, raw: rawResponse(record), body: record.body }, mine('res.'), focus,
        [record.mime, size].filter(Boolean).join(' · '), bodyNote(record));
    },
    clear() { box.hidden = true; req.clear(); res.clear(); },
  };
}

// Replay: 고른 요청의 원문을 고쳐 다시 보내고, 원래 응답과 견준다(설계서 8.6절).
// 보내는 것은 검사 중인 탭이다(같은 세션). 결과는 캡처에 잡힌 기록이다. 캡처한 글은 글 노드로만 넣는다.
import { h, add, clear } from '../lib/dom.js';
import { rawRequest, formatBytes } from '../lib/http.js';
import { diffLines, bodyForDiff } from '../lib/linediff.js';
import { t } from '../lib/lang.js';
import { mountMessage } from './message.js';
import { statusOf } from './requests.js';

const MAX_HUNK = 200;       // 차이 토막에 보이는 줄의 수

// 보내지 못한 까닭을 화면 글로
function errorText(error) {
  if (error === 'parse') return t('Could not read the request. The first line must look like “GET /path HTTP/1.1”, then “Name: value” lines, a blank line, and the body.',
    '요청을 읽을 수 없습니다. 첫 줄은 “GET /path HTTP/1.1” 꼴이고, 그 아래에 “이름: 값” 줄들, 빈 줄, 본문이 와야 합니다.');
  if (error === 'timeout') return t('No answer in 30 seconds.', '30초 동안 답이 없습니다.');
  return t(`The tab could not send it: ${error}. A page’s fetch fails on CORS, on the site’s content security policy, or when the server is unreachable.`,
    `탭이 보내지 못했습니다: ${error}. 화면의 fetch 는 CORS, 사이트의 콘텐츠 보안 정책, 서버에 닿지 못하는 경우에 실패합니다.`);
}

export function mountReplay(root, store, replay) {
  const text = h('textarea', { class: 'rtext mono', id: 'replay-text', spellcheck: false });
  const send = h('button', { class: 'btn sm primary', id: 'replay-send' });
  const reset = h('button', { class: 'btn sm', id: 'replay-reset' });
  const hint = h('span', { class: 'dim' });
  const result = h('div', { class: 'rresult', id: 'replay-result' });
  root.append(h('div', { class: 'rbar' }, send, reset, hint), text, result);
  const message = mountMessage(root, { only: 'res' });
  let record = null;

  text.addEventListener('input', () => { if (record) replay.setText(record.id, text.value); });
  send.addEventListener('click', () => { if (record) replay.send(record, text.value); });
  reset.addEventListener('click', () => {
    if (!record) return;
    text.value = rawRequest(record).text;
    replay.setText(record.id, text.value);
  });

  function summary(original, got) {
    const was = statusOf(original);
    const now = statusOf(got);
    const line = h('div', { class: 'rsum' },
      h('span', { class: was.cls }, was.text), h('span', { class: 'dim' }, '→'), h('b', { class: now.cls, id: 'replay-status' }, now.text),
      got.size ? h('span', { class: 'dim' }, formatBytes(got.size)) : null,
      got.ms != null ? h('span', { class: 'dim' }, `${got.ms} ms`) : null);
    if (got.bodyState === 'pending') return [line, h('div', { class: 'dim' }, t('Reading the body…', '본문을 읽는 중…'))];
    if (typeof original.body !== 'string' || typeof got.body !== 'string') {
      return [line, h('div', { class: 'dim', id: 'replay-diff' }, typeof original.body !== 'string' && typeof got.body !== 'string'
        ? t('Neither response has a text body to compare.', '견줄 글 본문이 양쪽 다 없습니다.')
        : t('One of the two responses has no text body, so the bodies are not compared.', '한쪽 응답에 글 본문이 없어 본문은 견주지 않았습니다.'))];
    }
    const diff = diffLines(bodyForDiff(original.body), bodyForDiff(got.body));
    if (diff.same) return [line, h('div', { class: 'dim', id: 'replay-diff' }, t('The body is identical to the original response.', '본문이 원래 응답과 같습니다.'))];
    const shown = diff.hunks.slice(0, MAX_HUNK);
    return [line,
      h('div', { id: 'replay-diff' }, h('b', null, t(`${diff.added} lines added, ${diff.removed} removed`, `더해진 줄 ${diff.added}, 빠진 줄 ${diff.removed}`)),
        h('span', { class: 'dim' }, t(' compared with the original response', ' — 원래 응답과 견줌'),
          diff.truncated ? t(' (first 4000 lines only)', ' (앞 4000줄만)') : '')),
      h('div', { class: 'rdiff mono' }, shown.map((line2) => h('div', { class: line2.sign === '+' ? 'add' : line2.sign === '-' ? 'del' : null }, `${line2.sign} ${line2.text}`)),
        diff.hunks.length > MAX_HUNK ? h('div', { class: 'dim' }, t(`… ${diff.hunks.length - MAX_HUNK} more lines`, `… ${diff.hunks.length - MAX_HUNK}줄 더 있음`)) : null)];
  }

  function render() {
    if (!record) return;
    const run = replay.of(record.id);
    const busy = replay.sending !== null;
    send.textContent = busy && replay.sending === record.id ? t('Sending…', '보내는 중…') : t('Send', '보내기');
    send.disabled = busy;
    reset.textContent = t('Reset', '되돌리기');
    hint.textContent = t('Sent from the inspected tab, with its session.', '검사 중인 탭이 보냅니다(같은 세션).');
    clear(result);
    const got = run?.resultId != null ? store.get(run.resultId) : null;
    if (!run) {
      add(result, h('div', { class: 'dim' }, t('Edit the request above and press Send. Changing Cookie, Origin, Referer or User-Agent attaches the debugger for that one request.',
        '위의 요청을 고친 뒤 보내기를 누르세요. Cookie, Origin, Referer, User-Agent 를 고치면 그 한 번 동안 디버거를 붙입니다.')));
    } else if (run.state === 'sending' && !got) {
      add(result, h('div', { class: 'dim' }, t('Sending…', '보내는 중…')));
    } else {
      if (run.state === 'failed') add(result, h('div', { class: 'rerr', id: 'replay-error' }, errorText(run.error)));
      if (got) add(result, summary(record, got));
      else if (run.state === 'done') add(result, h('div', { class: 'dim' }, t('Sent. The response has not been captured yet.', '보냈습니다. 응답이 아직 캡처되지 않았습니다.')));
      if (run.ignored.length) add(result, h('div', { class: 'dim', id: 'replay-ignored' }, t(`Not applied — the browser sets these itself: ${run.ignored.join(', ')}`, `적용하지 못함 — 브라우저가 스스로 정하는 헤더입니다: ${run.ignored.join(', ')}`)));
      if (run.notes.includes('body')) add(result, h('div', { class: 'dim' }, t('GET and HEAD carry no body, so it was left out.', 'GET 과 HEAD 는 본문을 싣지 않아 본문을 뺐습니다.')));
    }
    if (got) message.show(got, { marks: [] }); else message.clear();
  }

  replay.on(render);
  store.on('changed', (id) => { if (record && replay.of(record.id)?.resultId === id) render(); });

  return {
    show(next) {
      if (!record || record.id !== next.id) text.value = replay.text(next.id) ?? rawRequest(next).text;
      record = next;
      render();
    },
    hide() { record = null; message.clear(); },
  };
}

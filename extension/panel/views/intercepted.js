// Intercept 가 멈춰 둔 요청(또는 응답) 하나를 고쳐 보내는 자리(설계서 8.4절). 상세 칸에 뜬다.
// 요청 단계에서는 요청의 원문을 고쳐 보내거나, 서버로 보내지 않고 가짜 응답을 준다. 응답 단계에서는 응답의 원문을 고쳐 준다.
import { h, add, clear } from '../lib/dom.js';
import { t } from '../lib/lang.js';

const MOCK = 'HTTP/1.1 200 OK\nContent-Type: application/json\n\n{}';

export function mountIntercepted(root, intercept) {
  const bar = h('div', { class: 'rbar' });
  const text = h('textarea', { class: 'rtext mono grow', id: 'icpt-text', spellcheck: false });
  const error = h('div', { class: 'rerr icpt-err', id: 'icpt-error', hidden: true });
  root.append(bar, text, error);
  const drafts = new Map();          // id → { text, mock }  고치던 글(다른 줄을 골랐다 돌아와도 남는다)
  let item = null;
  let mocking = false;

  const draft = () => { if (item) drafts.set(item.id, { ...drafts.get(item.id), [mocking ? 'mock' : 'text']: text.value }); };
  text.addEventListener('input', draft);

  function fail(code) {
    error.hidden = code !== 'parse' && code !== 'failed';
    if (code === 'failed') {
      error.textContent = t('Chrome did not accept the edited message, so nothing was sent and it is still stopped. Check the header names and values, or forward it unchanged.', 'Chrome 이 고친 글을 받지 않아 아무것도 보내지 않았고, 아직 멈춰 있습니다. 헤더 이름과 값을 확인하거나 그대로 보내세요.');
    } else if (code === 'parse') {
      error.textContent = mocking || item?.stage === 'response'
        ? t('Could not read the response. The first line must look like “HTTP/1.1 200 OK”, then “Name: value” lines, a blank line, and the body.', '응답을 읽을 수 없습니다. 첫 줄은 “HTTP/1.1 200 OK” 꼴이고, 그 아래에 “이름: 값” 줄들, 빈 줄, 본문이 와야 합니다.')
        : t('Could not read the request. The first line must look like “POST /path HTTP/1.1”, then “Name: value” lines, a blank line, and the body.', '요청을 읽을 수 없습니다. 첫 줄은 “POST /path HTTP/1.1” 꼴이고, 그 아래에 “이름: 값” 줄들, 빈 줄, 본문이 와야 합니다.');
    }
  }
  const act = (run) => async () => { if (item) fail(await run(item.id, text.value)); };
  function setMocking(on) {
    draft();
    mocking = on;
    text.value = on ? drafts.get(item.id)?.mock ?? MOCK : drafts.get(item.id)?.text ?? item.raw;
    fail('');
    render();
  }

  function render() {
    clear(bar);
    if (!item) return;
    const button = (id, cls, label, click) => h('button', { class: `btn sm ${cls}`.trim(), id, on: { click } }, label);
    if (mocking) {
      add(bar, button('icpt-respond', 'primary', t('Respond', '응답 주기'), act((id, value) => intercept.mock(id, value))),
        button('icpt-back', '', t('Back to the request', '요청으로 돌아가기'), () => setMocking(false)),
        h('span', { class: 'dim' }, t('The request is not sent. The page gets this response.', '요청은 서버로 가지 않습니다. 화면은 이 응답을 받습니다.')));
    } else {
      add(bar, button('icpt-forward', 'primary', t('Forward', '보내기'), act((id, value) => intercept.forward(id, value))),
        button('icpt-drop', '', t('Drop', '버리기'), act((id) => intercept.drop(id))),
        item.stage === 'request' ? button('icpt-mock', '', t('Mock response…', '가짜 응답…'), () => setMocking(true)) : null,
        h('span', { class: 'dim' }, item.stage === 'request' ? t('Edit it, then Forward. Unchanged, it goes as it is.', '고친 뒤 보내기를 누르세요. 고치지 않으면 그대로 갑니다.')
          : t('Edit the response, then Forward. The page gets your version.', '응답을 고친 뒤 보내기를 누르세요. 화면은 고친 것을 받습니다.')));
    }
  }

  intercept.on(() => { for (const id of [...drafts.keys()]) if (!intercept.state.held.some((held) => held.id === id)) drafts.delete(id); });

  return {
    show(next) {
      if (item?.id !== next.id) {
        item = next;
        mocking = false;
        text.value = drafts.get(next.id)?.text ?? next.raw;
        fail('');
      }
      render();
    },
    hide() { item = null; },
  };
}

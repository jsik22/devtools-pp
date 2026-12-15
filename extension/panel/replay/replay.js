// Replay 실행. 고친 원문을 검사 중인 탭의 fetch 로 보낸다(같은 세션이 실린다). 결과는 fetch 의 답이 아니라
// 캡처에 잡힌 기록에서 읽는다(by: 'replay'). 그래서 다시 보낸 요청이 Requests 에 오르고 탐지도 돈다(설계서 8.6절).
// 잠긴 헤더(Cookie, Origin, Referer, User-Agent)를 고쳤을 때만 그 한 번 동안 디버거를 붙여 바꿔 보낸다.
import { parseRawRequest } from '../lib/rawhttp.js';
import { replayPlan } from './plan.js';

const href = (url) => { try { return new URL(url).href; } catch { return String(url); } };

// 탭에서 돌릴 글. fetch 를 시작하고, 끝나면 window[token] 에 결과를 글로 둔다.
// redirect 는 따라가지 않는다(302 자체를 본다). cache 는 쓰지 않는다(서버에 닿아야 한다).
function fetchExpression(token, plan) {
  const init = JSON.stringify({ ...plan.init, redirect: 'manual', cache: 'no-store' });
  return `(function () { var k = ${JSON.stringify(token)}; window[k] = null;
    function done(v) { window[k] = JSON.stringify(v); }
    try { fetch(${JSON.stringify(plan.url)}, ${init}).then(function (r) { done({ ok: true, status: r.status }); }, function (e) { done({ ok: false, error: String((e && e.message) || e) }); }); }
    catch (e) { done({ ok: false, error: String((e && e.message) || e) }); }
    return 'started'; })()`;
}

// evalInTab(expression) → Promise<값>(실패하면 null). dbg: createDebugger 가 준 것. store: 기록 저장소.
// busy(locked) → 보낼 수 없는 까닭(없으면 ''). locked 는 디버거가 필요한 전송인가.
// sleep(ms), timeoutMs, pollMs: 답을 기다리는 방법과 한도.
export function createReplay({ evalInTab, dbg, store, busy = () => '', sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), timeoutMs = 30000, pollMs = 200 }) {
  const runs = new Map();       // 원래 기록의 id → { state, resultId, error, ignored, notes }
  const texts = new Map();      // 원래 기록의 id → 고치던 글
  const listeners = new Set();
  let pending = null;           // 보내는 중인 것: { id, url, method, at, run, claimed }
  let last = null;              // 방금 보낸 것. fetch 의 답이 캡처보다 먼저 오면, 뒤에 오는 기록을 여기에 잇는다
  let seq = 0;

  const emit = () => { for (const fn of [...listeners]) { try { fn(); } catch (error) { console.error('[DevTools++] replay', error); } } };
  const quiet = (promise) => Promise.resolve(promise).catch(() => {});

  // 캡처가 방금 적은 기록이 내가 보낸 것이면 결과로 잇는다
  store.on('record', (record) => {
    if (!last?.claimed || last.run.resultId !== null || record.by !== 'replay') return;
    last.run.resultId = record.id;
    record.replayOf = last.id;
    emit();
  });
  store.on('cleared', () => { runs.clear(); texts.clear(); last = null; emit(); });
  store.on('removed', (ids) => { for (const id of ids) { runs.delete(id); texts.delete(id); } });

  // 디버거로 잠긴 헤더를 바꿔 보낼 채비. 끄는 함수를 돌려준다.
  async function arm(plan) {
    await dbg.acquire('replay');
    let used = false;
    const off = dbg.on((method, params, sessionId) => {
      if (method !== 'Fetch.requestPaused') return undefined;
      const req = params.request || {};
      if (used || sessionId || req.method !== plan.init.method || href(req.url) !== href(plan.url)) {
        return quiet(dbg.send('Fetch.continueRequest', { requestId: params.requestId }, sessionId));
      }
      used = true;
      const names = new Set(plan.override.map(([name]) => name.toLowerCase()));
      const headers = Object.entries(req.headers || {}).filter(([name]) => !names.has(name.toLowerCase())).map(([name, value]) => ({ name, value: String(value) }));
      for (const [name, value] of plan.override) headers.push({ name, value });
      return quiet(dbg.send('Fetch.continueRequest', { requestId: params.requestId, headers }));
    });
    const disarm = async () => {
      off();
      if (!dbg.attached) return;
      await quiet(dbg.send('Fetch.disable', {}));
      await quiet(dbg.send('Network.setBypassServiceWorker', { bypass: false }));
      await quiet(dbg.release('replay'));
    };
    try {
      await dbg.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });
      await quiet(dbg.send('Network.setBypassServiceWorker', { bypass: true }));
    } catch (error) {
      await disarm();
      throw error;
    }
    return disarm;
  }

  return {
    // record: 원래 기록. text: 고친 원문. 끝나면(성공이든 실패든) 풀린다. 상태는 of(record.id) 로 본다.
    async send(record, text) {
      if (pending) return;
      const run = { state: 'sending', resultId: null, error: '', ignored: [], notes: [] };
      const fail = (error) => { run.state = 'failed'; run.error = error; runs.set(record.id, run); emit(); };
      const edited = parseRawRequest(text);
      if (!edited) { fail('parse'); return; }
      const plan = replayPlan(record, edited);
      run.ignored = plan.ignored;
      run.notes = plan.notes;
      const why = busy(plan.override.length > 0);
      if (why) { fail(why); return; }

      pending = { id: record.id, url: href(plan.url), method: plan.init.method, at: Date.now(), run, claimed: false };
      last = pending;
      runs.set(record.id, run);
      emit();
      let disarm = null;
      const token = `__dtpp_replay_${Date.now()}_${++seq}`;
      try {
        if (plan.override.length) disarm = await arm(plan);
        await evalInTab(fetchExpression(token, plan));
        let answer = null;
        for (let waited = 0; waited < timeoutMs && answer === null; waited += pollMs) {
          await sleep(pollMs);
          const raw = await evalInTab(`window[${JSON.stringify(token)}]`);
          if (typeof raw === 'string') { try { answer = JSON.parse(raw); } catch { answer = { ok: false, error: 'bad answer' }; } }
        }
        await quiet(evalInTab(`delete window[${JSON.stringify(token)}]`));
        if (!answer) { run.state = 'failed'; run.error = 'timeout'; }
        else if (!answer.ok) { run.state = 'failed'; run.error = String(answer.error || 'failed'); }
        else run.state = 'done';
      } catch (error) {
        run.state = 'failed';
        run.error = String(error?.message || error);
      } finally {
        if (disarm) await disarm();
        pending = null;
        emit();
      }
    },

    // 캡처가 묻는다: 이 HAR 항목이 방금 다시 보낸 요청인가. 주소와 메서드가 같은 첫 요청 하나만 내 것이다.
    claim(entry) {
      if (!last || last.claimed) return false;
      const req = entry?.request || {};
      if (String(req.method || '').toUpperCase() !== last.method || href(req.url) !== last.url) return false;
      const started = Date.parse(entry.startedDateTime || '');
      if (Number.isFinite(started) && (started < last.at - 5 || started > last.at + timeoutMs)) return false;       // 보내기 전에(화면이 방금 같은 주소로 보낸 것), 또는 한참 뒤에 시작된 요청이다. 5ms 는 시각의 반올림 몫
      last.claimed = true;
      return true;
    },

    get sending() { return pending ? pending.id : null; },
    of(recordId) { return runs.get(recordId) || null; },
    text(recordId) { return texts.has(recordId) ? texts.get(recordId) : null; },
    setText(recordId, text) { texts.set(recordId, text); },
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}

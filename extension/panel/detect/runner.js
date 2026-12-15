// 탐지 실행기: 기록을 워커에 한 번에 하나씩 보내고 답을 돌려준다.
// 정해 둔 시간 안에 답이 없으면 워커를 죽이고 새로 만들어 다음 기록을 이어 간다(정규식이 붙든 기록 하나가 패널을 멈추지 않게).

// 워커에 보내는 것은 기록에서 탐지에 쓰는 칸만이다.
const FIELDS = ['id', 'method', 'url', 'host', 'template', 'reqHeaders', 'resHeaders', 'reqBody', 'reqMime', 'status', 'mime', 'type', 'body'];

// onSlow(id): 내 규칙이 붙들어 그 기록은 내 규칙 없이 다시 훑었다.
export function createRunner({ makeWorker, onResult, onSlow = () => {}, timeoutMs = 5000, report = (error) => console.error('[DevTools++] detect', error) }) {
  const queue = [];
  let worker = null;
  let current = null;
  let timer = null;
  let disposed = false;

  function drop() {
    if (worker) { try { worker.terminate(); } catch { /* 이미 죽었다 */ } }
    worker = null;
  }

  function finish(result) {
    if (!current || !result || result.id !== current.id) return;    // 이미 포기한 기록의 늦은 답
    clearTimeout(timer);
    current = null;
    try { onResult(result); } catch (error) { report(error); }
    next();
  }

  function fail(error) {
    drop();
    // 시간 안에 못 끝낸 까닭이 내 규칙(사람이 적은 정규식)일 수 있다. 내 규칙을 빼고 한 번 더 훑어 기본 규칙의 발견은 살린다
    if (error === 'timeout' && current.opts?.custom?.length) {
      const again = { ...current, opts: { ...current.opts, custom: [] } };
      clearTimeout(timer);
      current = null;
      queue.unshift(again);
      try { onSlow(again.id); } catch (e) { report(e); }
      next();
      return;
    }
    finish({ id: current.id, hits: [], error });
  }

  function next() {
    if (disposed || current || !queue.length) return;
    current = queue.shift();
    timer = setTimeout(() => fail('timeout'), timeoutMs);
    try {
      if (!worker) {
        worker = makeWorker();
        worker.onmessage = (event) => finish(event.data);
        worker.onerror = (event) => { event?.preventDefault?.(); if (current) fail('worker'); };
      }
      worker.postMessage(current);
    } catch (error) {
      report(error);
      fail('worker');
    }
  }

  return {
    // opts 는 scanRecord 에 그대로 넘긴다({ firstParty }).
    scan(record, opts = {}) {
      if (disposed) return;
      const picked = {};
      for (const name of FIELDS) picked[name] = record[name];
      queue.push({ id: record.id, record: picked, opts });
      next();
    },
    get pending() { return queue.length + (current ? 1 : 0); },
    dispose() {
      disposed = true;
      queue.length = 0;
      current = null;
      clearTimeout(timer);
      drop();
    },
  };
}

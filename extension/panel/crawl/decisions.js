// 쓰기 요청에 사람이 정한 결정(Send / Drop). 사이트(origin)마다 따로 적는다(설계서 8.3절).
// 저장 자리는 chrome.storage.local 의 `decisions:<origin>`, 값은 { [열쇠]: { d: 'send' | 'drop', t: 시각 } } 다.

// storage: chrome.storage.local 꼴(get(key) → Promise<{ [key]: 값 }>, set(items) → Promise)
export function createDecisions({ storage, origin }) {
  const place = `decisions:${origin}`;
  let kept = {};                  // 적어 둔 것
  const run = new Map();          // 이번 Crawl 에만 쓰는 것(Remember 를 끄고 정한 것)
  const once = new Set();         // 한 번만 쓰는 허락(Send 를 누른 그 걸음을 다시 할 때)

  async function save() {
    try { await storage.set({ [place]: kept }); } catch (error) { console.warn('[DevTools++] decisions not saved', error); }
  }

  return {
    async load() {
      kept = {};
      let raw;
      try { raw = (await storage.get(place))?.[place]; } catch { return; }
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
      for (const [key, value] of Object.entries(raw)) {
        if (value && (value.d === 'send' || value.d === 'drop')) kept[key] = { d: value.d, t: Number(value.t) || 0 };
      }
    },

    // 그 열쇠의 결정. 한 번만 쓰는 허락은 여기서 쓰고 지운다.
    get(key) {
      if (once.delete(key)) return 'send';
      return run.get(key) ?? kept[key]?.d;
    },

    // remember 가 참이면 적어 두고, 아니면 이번 Crawl 이 끝날 때까지만 기억한다.
    async set(key, value, remember) {
      if (!remember) { run.set(key, value); return; }
      run.delete(key);
      kept[key] = { d: value, t: Date.now() };
      await save();
    },

    allowOnce(key) { once.add(key); },

    // 적어 둔 결정들: [{ key, d, t }]
    list() { return Object.entries(kept).map(([key, { d, t }]) => ({ key, d, t })); },

    async remove(key) {
      run.delete(key);
      once.delete(key);
      if (!(key in kept)) return;
      delete kept[key];
      await save();
    },

    // Crawl 이 끝났다. 이번에만 쓰던 것을 잊는다.
    endRun() { run.clear(); once.clear(); },
  };
}

// 발견에 사람이 내린 판정: 정탐(tp) · 오탐(fp) · 해당 없음(na, 맞게 잡았지만 문제는 아닌 것. 사이트에 원래 실린 대표번호 따위).
// 오탐과 해당 없음은 목록과 수에서 빼 둔다. chrome.storage.local 의 `verdicts` 에 적어 다시 열어도 남는다.
// 열쇠는 발견의 열쇠('규칙 자리')다. 자리에 호스트가 들어 있어 사이트마다 따로 적힌다.

// storage: chrome.storage.local 꼴(get(key) → Promise<{ [key]: 값 }>, set(items) → Promise)
const KNOWN = new Set(['tp', 'fp', 'na']);

export function createVerdicts({ storage }) {
  let kept = {};          // 열쇠 → { v: 'tp' | 'fp' | 'na', t: 시각 }
  let version = 0;

  // 저장된 것을 읽어 온다. 읽지 못했거나 꼴이 아니면 null.
  async function read() {
    const raw = (await storage.get('verdicts'))?.verdicts;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const out = {};
    for (const [key, value] of Object.entries(raw)) {
      if (value && KNOWN.has(value.v)) out[key] = { v: value.v, t: Number(value.t) || 0 };
    }
    return out;
  }
  const apply = (map, key, verdict) => { if (KNOWN.has(verdict)) map[key] = { v: verdict, t: Date.now() }; else delete map[key]; };

  return {
    async load() {
      let got;
      try { got = await read(); } catch { return; }
      if (!got) return;
      kept = got;
      version++;
    },
    // 'tp', 'fp', 'na', 또는 ''(판정 없음)
    get(key) { return kept[key]?.v || ''; },
    isFalse(key) { return kept[key]?.v === 'fp'; },
    // 목록과 수에서 빼 둘 것인가: 오탐이거나 해당 없음
    isMuted(key) { return kept[key]?.v === 'fp' || kept[key]?.v === 'na'; },
    // verdict 가 'tp'·'fp'·'na' 가 아니면 판정을 거둔다.
    async set(key, verdict) {
      apply(kept, key, verdict);
      version++;
      try {
        // 다른 DevTools 창이 그사이 적은 판정을 지우지 않게, 저장된 것을 다시 읽어 이 하나만 바꾼다
        const fresh = await read();
        if (fresh) { apply(fresh, key, verdict); kept = fresh; }
        await storage.set({ verdicts: kept });
      } catch (error) { console.warn('[DevTools++] verdicts not saved', error); }
    },
    get version() { return version; },
  };
}

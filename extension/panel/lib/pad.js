// 메모장: 진단하며 적는 글 하나. chrome.storage.local 의 `notes` 에 두어 패널을 닫아도 남는다(설계서 8.8절).
import { rawRequest } from './http.js';

// storage: chrome.storage.local 꼴(get(key) → Promise<{ [key]: 값 }>, set(items) → Promise)
export function createPad({ storage, delayMs = 600 }) {
  let text = '';
  let timer = null;
  const listeners = new Set();

  const save = () => { timer = null; Promise.resolve().then(() => storage.set({ notes: text })).catch((error) => console.warn('[DevTools++] notes not saved', error)); };
  const later = () => { clearTimeout(timer); timer = setTimeout(save, delayMs); };

  const read = async () => { try { const raw = (await storage.get('notes'))?.notes; return typeof raw === 'string' ? raw : null; } catch { return null; } };
  const tell = () => { for (const fn of [...listeners]) fn(); };

  return {
    async load() {
      try { const raw = (await storage.get('notes'))?.notes; if (typeof raw === 'string') text = raw; } catch { /* 처음이거나 읽지 못함 */ }
    },
    get text() { return text; },
    // 사람이 친 글. 치는 동안에는 모아서 한 번 적는다.
    set(next) { text = String(next ?? ''); later(); },
    // 끝에 토막을 붙인다(요청에서 보내기). 듣는 쪽(메모장 화면)에 알린다.
    // 다른 DevTools 창이 그사이 적은 글을 지우지 않게, 치던 것이 없으면 저장된 글을 다시 읽고 붙인다.
    async append(block) {
      if (!timer) { const saved = await read(); if (saved !== null) text = saved; }
      text = `${text.trimEnd()}${text.trim() ? '\n\n' : ''}${block}\n`;
      later();
      tell();
    },
    // 다른 창이 저장한 글을 받는다. 치는 중(아직 저장 전)이면 덮지 않는다. 달라졌을 때만 듣는 쪽에 알린다.
    async sync() {
      if (timer) return;
      const saved = await read();
      if (saved === null || saved === text || timer) return;
      text = saved;
      tell();
    },
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}

// 요청 하나를 메모장에 보낼 토막(마크다운): 제목 줄, 요청별 메모, 요청의 원문
export function noteBlock(record) {
  return `## ${record.method} ${record.url} → ${record.status || '—'}\n${record.note ? `${record.note}\n` : ''}\n\`\`\`http\n${rawRequest(record).text}\n\`\`\``;
}

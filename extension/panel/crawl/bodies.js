// 본문 창고. 디버거가 붙은 동안 응답 단계에서 받아 둔 본문을 잠깐 두었다가, 캡처가 그 요청을 적을 때 내준다.
// 화면이 넘어가면 DevTools 의 getContent 가 비어 오기 때문이다(설계서 6절). 순수.
import { decodeBody, base64ToBytes } from '../lib/charset.js';

const MAX_ENTRIES = 250;
const encoder = new TextEncoder();

// base64 글이 풀리면 몇 바이트인가
function base64Size(text) {
  const pad = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0;
  return Math.max(Math.floor(text.length * 3 / 4) - pad, 0);
}

export function createBodyCache({ now, ttlMs = 30000 }) {
  let entries = [];       // 오래된 것부터

  function expire() {
    const limit = now() - ttlMs;
    if (entries.length && entries[0].at < limit) entries = entries.filter((e) => e.at >= limit);
  }

  return {
    // base64(바이트) 또는 text(이미 글) 가운데 하나를 준다.
    put({ method, url, status, base64, text, contentType }) {
      expire();
      const isText = typeof text === 'string';
      entries.push({
        method: String(method || '').toUpperCase(), url, status, contentType, at: now(),
        base64: isText ? null : String(base64 ?? ''), text: isText ? text : null,
        size: isText ? encoder.encode(text).length : base64Size(String(base64 ?? '')),
      });
      if (entries.length > MAX_ENTRIES) entries.shift();
    },

    // 기록(record)에 맞는 본문을 꺼내 준다. 없으면 null. 같은 주소를 여러 번 받았으면 크기가 맞는 가장 오래된 것이다.
    take(record) {
      expire();
      const method = String(record.method || '').toUpperCase();
      const index = entries.findIndex((e) => e.method === method && e.url === record.url && e.status === record.status && (!record.size || e.size === record.size));
      if (index < 0) return null;
      const [entry] = entries.splice(index, 1);
      if (entry.text !== null) return entry.text;
      const bytes = base64ToBytes(entry.base64);
      return bytes ? decodeBody(bytes, entry.contentType) : null;
    },
  };
}

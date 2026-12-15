// 바이트로 받은 본문을 글로 푼다. 한국 사이트의 EUC-KR 본문이 깨지지 않게 하는 것이 목적이다.

// 서버가 기본값으로 붙이곤 하는 이름. 실제 본문과 다를 때가 많아 믿지 않는다.
const WEAK = new Set(['iso-8859-1', 'iso8859-1', 'latin1', 'us-ascii', 'ascii']);

function decodeAs(bytes, label, fatal) {
  try { return new TextDecoder(label, { fatal }).decode(bytes); } catch { return null; }
}

function labelIn(text) {
  const m = /charset\s*=\s*["']?\s*([\w.:-]+)/i.exec(text) || /<\?xml[^>]*encoding\s*=\s*["']([\w.:-]+)/i.exec(text);
  return m ? m[1].toLowerCase() : '';
}

// 차례: 머리글의 charset, BOM, 앞 2KB 의 meta, UTF-8(엄격), EUC-KR(엄격), 끝으로 UTF-8(너그럽게).
export function decodeBody(bytes, contentType) {
  if (!bytes || !bytes.length) return '';
  const named = labelIn(String(contentType || ''));
  if (named && !WEAK.has(named)) {
    const text = decodeAs(bytes, named, false);
    if (text !== null) return text;
  }
  if (bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) return decodeAs(bytes, 'utf-8', false);
  if (bytes[0] === 0xFF && bytes[1] === 0xFE) return decodeAs(bytes, 'utf-16le', false);
  if (bytes[0] === 0xFE && bytes[1] === 0xFF) return decodeAs(bytes, 'utf-16be', false);

  const head = decodeAs(bytes.subarray(0, 2048), 'latin1', false) || '';
  const meta = /<meta[^>]*charset/i.test(head) || head.startsWith('<?xml') ? labelIn(head) : '';
  if (meta && !WEAK.has(meta)) {
    const text = decodeAs(bytes, meta, false);
    if (text !== null) return text;
  }
  return decodeAs(bytes, 'utf-8', true) ?? decodeAs(bytes, 'euc-kr', true) ?? decodeAs(bytes, 'utf-8', false) ?? '';
}

// 잘못된 base64 면 null.
export function base64ToBytes(text) {
  try {
    const bin = atob(String(text ?? ''));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch { return null; }
}

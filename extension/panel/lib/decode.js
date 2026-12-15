// 값 풀어 보기: 원문에서 고른 글이 URL 인코딩·Base64·JWT·16진수로 보이면 푼 것을 낸다(설계서 8.6절). 순수.
// 풀어서 사람이 읽을 글이 나올 때만 낸다(우연히 Base64 글자로만 된 낱말, 글이 아닌 바이트는 내지 않는다).
import { jwtInfo } from '../detect/jwt.js';
import { t } from './lang.js';

const MAX = 50000;
const JWT = /^[\w-]{4,}\.[\w-]{4,}\.[\w-]*$/;
const BASE64 = /^[A-Za-z0-9+/_-]{8,}={0,2}$/;
const HEX = /^(?:[0-9a-fA-F]{2}){4,}$/;
const ESCAPED = /%[0-9a-fA-F]{2}/;
const UNREADABLE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f�]/;

// 바이트가 읽을 수 있는 UTF-8 글이면 그 글, 아니면 null
function readable(bytes) {
  if (bytes.length < 3) return null;
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return null; }
  return UNREADABLE.test(text) ? null : text;
}

function fromBase64(text) {
  if (!BASE64.test(text)) return null;
  const bare = text.replace(/=+$/, '').replace(/-/g, '+').replace(/_/g, '/');
  if (bare.length % 4 === 1) return null;
  let binary;
  try { binary = atob(bare + '='.repeat((4 - (bare.length % 4)) % 4)); } catch { return null; }
  return readable(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
}

function fromHex(text) {
  if (!HEX.test(text)) return null;
  const bytes = new Uint8Array(text.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(text.substr(i * 2, 2), 16);
  return readable(bytes);
}

function fromJwt(text) {
  if (!JWT.test(text)) return null;
  const info = jwtInfo(text);
  if (!info) return null;
  const exp = info.exp === null ? t('no exp claim', 'exp 클레임 없음') : `exp ${new Date(info.exp * 1000).toISOString().replace('.000Z', 'Z')}`;
  return `${JSON.stringify(info.header)}\n${JSON.stringify(info.payload, null, 2)}\n${exp}`;
}

// 한 겹을 푼다: [{ kind, text }] (JWT 면 그것만)
function once(text) {
  const jwt = fromJwt(text);
  if (jwt) return [{ kind: 'JWT', text: jwt }];
  const base64 = fromBase64(text);
  if (base64 !== null) return [{ kind: 'Base64', text: base64 }];
  const hex = fromHex(text);
  if (hex !== null) return [{ kind: 'Hex', text: hex }];
  return [];
}

// 고른 글 → [{ kind: 'URL' | 'Base64' | 'JWT' | 'Hex' | 'URL → …', text }]. 풀 것이 없으면 빈 목록.
export function decodeValue(selected) {
  const text = String(selected ?? '').trim().replace(/^["']|["']$/g, '');
  if (!text || text.length > MAX) return [];
  if (ESCAPED.test(text)) {
    let plain;
    try { plain = decodeURIComponent(text.replace(/\+/g, ' ')); } catch { return []; }
    if (plain === text) return [];
    return [{ kind: 'URL', text: plain }, ...once(plain.trim()).map((d) => ({ kind: `URL → ${d.kind}`, text: d.text }))];
  }
  return once(text);
}

// JWT 찾기와 풀기. 서명은 확인하지 않는다(열쇠가 없다). 순수.
import { JWT } from './shapes.js';

const FIRST = new RegExp(JWT.source);

export function findJwt(text) {
  const m = FIRST.exec(text);
  return m ? m[0] : null;
}

function part(text) {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
}

const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// JWT 의 알고리즘, 만료, 담긴 항목의 이름, 푼 머리와 내용. JWT 가 아니면 null.
export function jwtInfo(token) {
  const parts = String(token).split('.');
  if (parts.length !== 3) return null;
  let header;
  let payload;
  try {
    header = part(parts[0]);
    payload = part(parts[1]);
  } catch {
    return null;                                    // base64 나 JSON 이 아니다. 너무 깊은 JSON 도 여기로 온다
  }
  if (!plain(header) || !plain(payload)) return null;
  const exp = typeof payload.exp === 'number' && Number.isFinite(payload.exp) ? Math.trunc(payload.exp) : null;
  return { alg: String(header.alg ?? ''), exp, claims: Object.keys(payload), header, payload };
}

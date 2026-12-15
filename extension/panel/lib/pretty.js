// JSON 을 읽기 좋게 편다. 값을 다시 만들지 않고 원문의 토큰을 그대로 옮겨 적는다.
// 숫자와 문자열의 글자가 바뀌지 않아야 원문에서 잡은 자리를 편 글로 옮길 수 있다.

const WS = new Set([32, 9, 10, 13]);

// { text, map(offset), mapRange(start, end) } 또는 JSON 객체·배열이 아니면 null.
export function prettyJson(text) {
  if (typeof text !== 'string') return null;
  const n = text.length;
  let i = 0;
  const skip = () => { while (i < n && WS.has(text.charCodeAt(i))) i++; };
  skip();
  if (text[i] !== '{' && text[i] !== '[') return null;
  try { JSON.parse(text); } catch { return null; }

  const out = [];
  const src = [];       // 토큰이 원문에서 시작하는 자리
  const srcEnd = [];
  const dst = [];       // 편 글에서 시작하는 자리
  let len = 0;
  let depth = 0;
  const pads = ['\n'];
  const pad = (d) => { while (pads.length <= d) pads.push(pads[pads.length - 1] + '  '); return pads[d]; };
  const put = (piece) => { out.push(piece); len += piece.length; };
  const token = (from, to, piece) => { src.push(from); srcEnd.push(to); dst.push(len); put(piece ?? text.slice(from, to)); };

  while (i < n) {
    const ch = text[i];
    if (ch === '{' || ch === '[') {
      const open = i;
      i += 1; skip();
      if (text[i] === '}' || text[i] === ']') { token(open, i + 1, ch + text[i]); i += 1; }   // 빈 것은 붙여 적는다
      else { token(open, open + 1); depth += 1; put(pad(depth)); }
    } else if (ch === '}' || ch === ']') {
      depth -= 1; put(pad(depth)); token(i, i + 1); i += 1;
    } else if (ch === ',') {
      token(i, i + 1); put(pad(depth)); i += 1;
    } else if (ch === ':') {
      token(i, i + 1); put(' '); i += 1;
    } else if (ch === '"') {
      let j = i + 1;
      for (;;) {
        j = text.indexOf('"', j);
        if (j < 0) return null;
        let k = j - 1;
        while (text[k] === '\\') k -= 1;
        if ((j - 1 - k) % 2 === 0) break;    // 앞의 역슬래시가 짝수면 닫는 따옴표다
        j += 1;
      }
      token(i, j + 1); i = j + 1;
    } else {
      let j = i + 1;
      while (j < n && !',}]'.includes(text[j]) && !WS.has(text.charCodeAt(j))) j++;
      token(i, j); i = j;
    }
    skip();
  }

  const result = out.join('');

  // 원문의 자리 → 편 글의 자리. 토큰 사이의 빈칸을 짚으면 다음 토큰의 처음으로 옮긴다.
  function map(offset) {
    let lo = 0;
    let hi = src.length - 1;
    let t = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (src[mid] <= offset) { t = mid; lo = mid + 1; } else hi = mid - 1;
    }
    if (offset >= srcEnd[t]) return t + 1 < dst.length ? dst[t + 1] : len;
    const pieceLen = (t + 1 < dst.length ? dst[t + 1] : len) - dst[t];
    return dst[t] + Math.min(offset - src[t], pieceLen);
  }

  return {
    text: result,
    map,
    mapRange(start, end) { return [map(start), end > start ? map(end - 1) + 1 : map(start)]; },
  };
}

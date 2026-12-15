// 줄 단위 차이(순수). Replay 가 원래 응답과 다시 받은 응답을 견줄 때 쓴다.
import { prettyJson } from './pretty.js';

// JSON 이면 편 글, 아니면 그대로. 한 줄로 온 JSON 도 줄 단위로 견줄 수 있게 한다.
export function bodyForDiff(text) {
  if (typeof text !== 'string') return '';
  const c = text.trimStart()[0];
  if (c !== '{' && c !== '[') return text;
  const pretty = prettyJson(text);
  return pretty ? pretty.text : text;
}

// a(원래)에서 b(새것)로의 차이. 바뀐 줄과 그 앞뒤 한 줄씩만 hunks 에 담는다.
// 줄이 max 를 넘으면 앞의 max 줄만 견준다(truncated). → { same, added, removed, hunks: [{ sign, text }], truncated }
export function diffLines(a, b, { max = 4000 } = {}) {
  if (a === b) return { same: true, added: 0, removed: 0, hunks: [], truncated: false };
  let x = a === '' ? [] : String(a).split('\n');
  let y = b === '' ? [] : String(b).split('\n');
  const truncated = x.length > max || y.length > max;
  if (truncated) { x = x.slice(0, max); y = y.slice(0, max); }

  // 앞뒤의 같은 줄을 먼저 걷어 내고, 가운데만 LCS 로 푼다
  let head = 0;
  while (head < x.length && head < y.length && x[head] === y[head]) head++;
  let tail = 0;
  while (tail < x.length - head && tail < y.length - head && x[x.length - 1 - tail] === y[y.length - 1 - tail]) tail++;
  const p = x.slice(head, x.length - tail);
  const q = y.slice(head, y.length - tail);

  const ops = [];           // 가운데의 연산: [sign, text]
  if (p.length * q.length > 4000000) {
    for (const line of p) ops.push(['-', line]);         // 너무 크면 통째로 바뀐 것으로 본다
    for (const line of q) ops.push(['+', line]);
  } else {
    const w = q.length + 1;
    const lcs = new Uint32Array((p.length + 1) * w);
    for (let i = p.length - 1; i >= 0; i--) {
      for (let j = q.length - 1; j >= 0; j--) {
        lcs[i * w + j] = p[i] === q[j] ? lcs[(i + 1) * w + j + 1] + 1 : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < p.length || j < q.length) {
      if (i < p.length && j < q.length && p[i] === q[j]) { ops.push([' ', p[i]]); i++; j++; }
      else if (i < p.length && (j >= q.length || lcs[(i + 1) * w + j] >= lcs[i * w + j + 1])) { ops.push(['-', p[i]]); i++; }
      else { ops.push(['+', q[j]]); j++; }
    }
  }

  const all = [...x.slice(0, head).map((line) => [' ', line]), ...ops, ...x.slice(x.length - tail).map((line) => [' ', line])];
  const hunks = [];
  let added = 0;
  let removed = 0;
  for (let k = 0; k < all.length; k++) {
    const [sign, text] = all[k];
    if (sign === '+') added++;
    else if (sign === '-') removed++;
    const near = sign !== ' ' || (all[k - 1] && all[k - 1][0] !== ' ') || (all[k + 1] && all[k + 1][0] !== ' ');
    if (near) hunks.push({ sign, text });
  }
  return { same: added === 0 && removed === 0, added, removed, hunks, truncated };
}

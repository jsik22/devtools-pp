// 요청을 만든 콜스택(HAR 의 _initiator)을 줄의 목록으로 편다. 순수.
// 줄과 칸은 0부터 센 값 그대로 둔다(Sources 에서 열 때 그 값을 쓴다). 보일 때 1을 더한다.

// → [{ fn, url, line, col, async }]. async 는 비동기 경계의 이름(await, setTimeout)으로, 그 경계 아래 첫 줄에만 적는다.
export function framesOf(initiator, max = 40) {
  const out = [];
  if (!initiator || typeof initiator !== 'object') return out;
  let stack = initiator.stack;
  let label = '';
  while (stack && typeof stack === 'object' && out.length < max) {
    let first = true;
    for (const f of Array.isArray(stack.callFrames) ? stack.callFrames : []) {
      if (!f || typeof f !== 'object') continue;
      if (out.length >= max) break;
      out.push({ fn: String(f.functionName || ''), url: String(f.url || ''), line: Number(f.lineNumber) || 0, col: Number(f.columnNumber) || 0, async: first ? label : '' });
      first = false;
    }
    label = String(stack.parent?.description || 'async');
    stack = stack.parent;
  }
  if (!out.length && initiator.type === 'parser' && typeof initiator.url === 'string' && initiator.url) {
    out.push({ fn: '', url: initiator.url, line: Number(initiator.lineNumber) || 0, col: 0, async: '' });
  }
  return out;
}

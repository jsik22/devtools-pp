// 원문을 화면에 그릴 줄로 나눈다. 줄바꿈이 없는 몇 MB 짜리 응답도 그릴 수 있게
// 긴 줄은 토막 낸다(같은 줄 번호, cont: true). 순수 함수만 둔다.

// [{ no, start, end, cont }]. start·end 는 원문에서의 범위이고 줄바꿈 글자는 빠진다.
export function splitLines(text, maxLen = 4000) {
  const src = String(text ?? '');
  const out = [];
  let no = 1;
  let pos = 0;
  for (;;) {
    const nl = src.indexOf('\n', pos);
    const stop = nl < 0 ? src.length : nl;
    const end = stop > pos && src.charCodeAt(stop - 1) === 13 ? stop - 1 : stop;   // \r\n
    let at = pos;
    let cont = false;
    do {
      let cut = Math.min(at + maxLen, end);
      // 코드 단위 둘로 된 글자를 가르지 않는다
      if (cut < end && (src.charCodeAt(cut) & 0xFC00) === 0xDC00) cut += 1;
      out.push({ no, start: at, end: cut, cont });
      at = cut;
      cont = true;
    } while (at < end);
    if (nl < 0) break;
    pos = nl + 1;
    no += 1;
  }
  return out;
}

// offset 이 든 줄(토막)의 번호. 줄바꿈 자리는 그 앞줄로, 범위를 넘으면 마지막 줄로 본다.
export function lineIndexOf(lines, offset) {
  let lo = 0;
  let hi = lines.length - 1;
  let found = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].start <= offset) { found = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return found;
}

// 범위들 가운데 이 줄에 걸친 것을 줄 안의 범위로 잘라 준다. ranges 는 start 차례여야 한다.
// i 는 ranges 에서의 번호다.
export function marksInLine(line, ranges) {
  let lo = 0;
  let hi = ranges.length;
  while (lo < hi) {                       // start >= line.start 인 첫 범위
    const mid = (lo + hi) >> 1;
    if (ranges[mid].start < line.start) lo = mid + 1; else hi = mid;
  }
  let from = lo;
  // 앞줄에서 시작해 이 줄까지 걸친 범위(겹침이 깊지 않으므로 몇 개만 되돌아본다)
  for (let back = 0; from > 0 && back < 32; back++) {
    if (ranges[from - 1].end > line.start) from -= 1; else break;
  }
  const out = [];
  for (let i = from; i < ranges.length && ranges[i].start < line.end; i++) {
    const start = Math.max(ranges[i].start, line.start);
    const end = Math.min(ranges[i].end, line.end);
    if (end > start) out.push({ start: start - line.start, end: end - line.start, label: ranges[i].label, i });
  }
  return out;
}

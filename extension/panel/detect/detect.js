// 글 탐지: 값의 꼴과 이름·값 쌍에서 나온 후보를 모아 겹침을 정리한다. 순수.
import { findShapes, internalAddresses } from './shapes.js';
import { jsonPairs, formPairs, pathSegments, xmlElements, htmlValues } from './pairs.js';

export { internalAddresses };

function collect(text) {
  const found = findShapes(text);
  pathSegments(text, found);
  jsonPairs(text, found);
  formPairs(text, found);
  if (text.includes('<')) {
    xmlElements(text, found);
    htmlValues(text, found);
  }
  return found;
}

// 겹치는 것 가운데 하나만 남긴다. 긴 것부터, 길이가 같으면 값의 꼴부터 자리를 잡는다.
// 먼저 자리 잡은 것이 더 길거나 같으므로, 겹치는지는 새 것의 처음과 끝 글자만 보면 된다.
function settle(found, size) {
  found.sort((a, b) => (b[1].end - b[1].start) - (a[1].end - a[1].start) || a[0] - b[0] || a[1].start - b[1].start);
  const taken = new Uint8Array(size);
  const kept = [];
  for (const [, d] of found) {
    if (d.end <= d.start || taken[d.start] || taken[d.end - 1]) continue;
    taken.fill(1, d.start, d.end);
    kept.push(d);
  }
  return kept;
}

// 글에서 찾은 것을 시작 자리순으로 준다.
// 같은 묶음끼리 겹치면 긴 범위 하나만 남긴다. 내부 정보와 그 안의 개인정보는 둘 다 남는다(경로 속 주민등록번호).
// 다만 범위가 똑같으면 값 전체가 경로나 주소라는 뜻이므로 키 이름으로 잡은 쪽을 버린다.
export function detectText(text) {
  if (!text) return [];
  const found = collect(text);
  const internal = settle(found.filter((f) => f[1].group === 'internal'), text.length);
  const spans = new Set(internal.map((d) => `${d.start}:${d.end}`));
  const rest = settle(found.filter((f) => f[1].group !== 'internal' && !spans.has(`${f[1].start}:${f[1].end}`)), text.length);
  return [...internal, ...rest].sort((a, b) => a.start - b.start || a.end - b.end);
}

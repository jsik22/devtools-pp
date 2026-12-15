// 발견이 잡은 자리를 펴고 넘기는 셈(순수). Findings 화면과 상세가 함께 쓴다.
import { RULES } from '../detect/rules.js';
import { count } from '../lib/lang.js';

const PART = { 'req.url': 0, 'req.header': 1, 'req.body': 2, 'res.header': 3, 'res.body': 4 };
const GROUP_ORDER = ['exposed', 'config', 'testing', 'custom'];

// 오탐으로 처리한 발견인가(열쇠 → 참·거짓). 점을 찍을 때 뺀다. main 이 정탐·오탐 저장소를 잇는다.
let muted = () => false;
export function setMuted(fn) { muted = fn; }

// 발견이 잡은 자리를 기록 차례, 원문 차례로 편다: [{ recordId, mark }].
// 표시할 자리가 없는 기록(자리 없는 규칙, 화면 대조에서 나온 발견)은 mark 가 null 인 한 자리다.
export function spotsOf(finding, store) {
  const out = [];
  for (const recordId of finding.records) {
    const record = store.get(recordId);
    if (!record) continue;
    const marks = [];
    for (const hit of record.hits || []) {
      if (hit.rule === finding.rule && hit.place === finding.place) marks.push(...hit.marks);
    }
    marks.sort((a, b) => PART[a.part] - PART[b.part] || (a.index || 0) - (b.index || 0) || a.start - b.start);
    if (!marks.length) out.push({ recordId, mark: null });
    for (const mark of marks) out.push({ recordId, mark });
  }
  return out;
}

// 다음(앞) 자리. 끝에서 처음으로 돈다.
export function stepSpot(spots, at, delta) {
  return spots.length ? (at + delta + spots.length) % spots.length : 0;
}

// 다음(앞) 응답의 첫 자리. 끝에서 처음으로 돈다.
export function stepResponse(spots, at, delta) {
  if (!spots.length) return 0;
  const ids = [...new Set(spots.map((s) => s.recordId))];
  const next = ids[(ids.indexOf(spots[at]?.recordId) + delta + ids.length) % ids.length];
  return spots.findIndex((s) => s.recordId === next);
}

// 요청 줄과 나무에 찍는 점: 그 기록에 걸린 발견의 묶음들. 모든 응답에 실리는 서버 버전은 찍지 않는다.
export function dotsOf(record) {
  const have = new Set();
  for (const hit of record.hits || []) {
    const group = hit.rule === 'version' ? null : hit.rule.startsWith('custom:') ? 'custom' : RULES[hit.rule]?.group;
    if (group && !muted(`${hit.rule} ${hit.place}`)) have.add(group);
  }
  return GROUP_ORDER.filter((g) => have.has(g));
}

// 발견의 건수: '20 values · 3 responses'. 요청 쪽 힌트는 requests 로 센다.
export function countText(finding) {
  const seen = finding.group === 'testing' ? count(finding.records.length, 'request', '요청') : count(finding.records.length, 'response', '응답');
  return finding.distinct ? `${count(finding.distinct, 'value', '값')} · ${seen}` : seen;
}

// 내 규칙: 사람이 적은 정규식으로 잡는 것(기관의 사번 체계 같은, 기본 규칙이 모르는 꼴). 순수.
// 규칙은 { id, name, pattern, where: { res, req, headers } } 다. res 는 응답 본문, req 는 요청의 주소와 본문, headers 는 요청·응답 헤더의 값이다.
// 잡은 것은 규칙 이름이 'custom:<id>' 인 Hit 으로 내, 기본 규칙과 같은 길로 발견에 묶인다.
import { t, plural } from '../lib/lang.js';

const MAX_RULES = 50;
const MAX_MARKS = 200;          // 기록 하나에서 규칙 하나가 잡는 자리의 상한
const MAX_VALUE = 200;          // 값으로 적는 글의 길이

export const ruleKey = (rule) => `custom:${rule.id}`;

function compile(pattern) {
  try { return new RegExp(pattern, 'g'); } catch { return null; }
}

// 정규식을 쓸 수 있는가: ''(쓸 수 있다), 'empty', 'invalid', 'matches-empty'(빈 글에도 맞아 모든 자리를 잡는다)
export function checkPattern(pattern) {
  if (typeof pattern !== 'string' || !pattern) return 'empty';
  const re = compile(pattern);
  if (!re) return 'invalid';
  return re.test('') ? 'matches-empty' : '';
}

// 저장해 둔 것을 쓸 수 있는 규칙의 목록으로 다듬는다.
export function normalizeRules(raw) {
  const out = [];
  const ids = new Set();
  for (const r of Array.isArray(raw) ? raw : []) {
    if (!r || typeof r !== 'object' || out.length >= MAX_RULES) continue;
    const id = String(r.id || '');
    const name = String(r.name || '').trim().slice(0, 60);
    if (!id || ids.has(id) || !name || checkPattern(r.pattern)) continue;
    const where = { res: !!r.where?.res, req: !!r.where?.req, headers: !!r.where?.headers };
    if (!where.res && !where.req && !where.headers) where.res = true;
    ids.add(id);
    out.push({ id, name, pattern: r.pattern, where });
  }
  return out;
}

// 글에서 맞는 범위들: [[start, end]]. 시험 칸과 훑기가 함께 쓴다.
export function matchesIn(text, pattern, max = MAX_MARKS) {
  const re = compile(pattern);
  const out = [];
  if (!re || typeof text !== 'string' || !text) return out;
  for (let m = re.exec(text); m && out.length < max; m = re.exec(text)) {
    if (m[0] === '') { re.lastIndex++; continue; }
    out.push([m.index, m.index + m[0].length]);
  }
  return out;
}

// 기록 하나에 내 규칙들을 건다. → Hit 의 목록
export function scanCustom(record, rules) {
  const hits = [];
  if (!record || !Array.isArray(rules)) return hits;
  for (const rule of rules) {
    const values = [];
    const marks = [];
    const seen = new Set();
    const look = (text, mark) => {
      if (typeof text !== 'string' || !text || marks.length >= MAX_MARKS) return;
      for (const [start, end] of matchesIn(text, rule.pattern, MAX_MARKS - marks.length)) {
        marks.push({ ...mark, start, end, label: rule.name });
        const value = text.slice(start, Math.min(end, start + MAX_VALUE));
        if (!seen.has(value)) { seen.add(value); values.push([rule.name, value]); }
      }
    };
    if (rule.where?.res) look(record.body, { part: 'res.body' });
    if (rule.where?.req) {
      look(record.url, { part: 'req.url' });
      look(record.reqBody, { part: 'req.body' });
    }
    if (rule.where?.headers) {
      (record.reqHeaders || []).forEach(([, value], index) => look(String(value ?? ''), { part: 'req.header', index }));
      (record.resHeaders || []).forEach(([, value], index) => look(String(value ?? ''), { part: 'res.header', index }));
    }
    if (marks.length) hits.push({ rule: ruleKey(rule), place: record.template, values, marks, info: {} });
  }
  return hits;
}

// 볼 곳을 화면 글로
export function whereText(where) {
  return [where?.res ? t('response body', '응답 본문') : '', where?.req ? t('request', '요청') : '', where?.headers ? t('headers', '헤더') : ''].filter(Boolean).join(', ');
}

// 발견 목록이 쓰는 규칙 정의(rules.js 의 RULES 와 같은 꼴)
export function customDef(rule) {
  return { group: 'custom', kind: 'CUSTOM', title: () => rule.name,
    why: (f) => t(`Your rule “${rule.name}” — /${rule.pattern}/ in ${whereText(rule.where)}. Found ${plural(f.distinct, 'distinct value')} at this endpoint.`,
      `내 규칙 “${rule.name}” — ${whereText(rule.where)}에서 /${rule.pattern}/ 을(를) 찾습니다. 이 주소에서 서로 다른 값 ${f.distinct}개를 찾았습니다.`) };
}

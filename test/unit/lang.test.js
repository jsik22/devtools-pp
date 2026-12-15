import test from 'node:test';
import assert from 'node:assert/strict';
import { t, count, getLang, setLang, onLang } from '../../extension/panel/lib/lang.js';
import { RULES, GROUPS } from '../../extension/panel/detect/rules.js';
import { createFindings } from '../../extension/panel/detect/findings.js';
import { guess } from '../../extension/panel/crawl/gate.js';

test('처음은 영어다. 바꾸면 t 와 count 가 그 언어의 글을 준다', () => {
  assert.deepEqual([getLang(), t('Send', '보내기'), count(1, 'screen', '화면'), count(3, 'screen', '화면')], ['en', 'Send', '1 screen', '3 screens']);
  setLang('ko');
  try {
    assert.deepEqual([getLang(), t('Send', '보내기'), count(3, 'screen', '화면'), count(2, 'match', '자리', 'matches')], ['ko', '보내기', '화면 3', '자리 2']);
  } finally { setLang('en'); }
  assert.equal(count(2, 'match', '자리', 'matches'), '2 matches');
  setLang('xx');
  assert.equal(getLang(), 'en');
});

test('언어가 바뀌면 듣는 쪽에 알린다. 같은 언어면 알리지 않는다', () => {
  let calls = 0;
  const off = onLang(() => { calls += 1; });
  setLang('ko'); setLang('ko'); setLang('en');
  off();
  setLang('ko'); setLang('en');
  assert.equal(calls, 2);
});

test('모든 규칙과 묶음에 두 언어의 제목과 까닭이 있다', () => {
  const f = { place: 'GET h.io /a', records: [1, 2], distinct: 2, values: [['private_ip', '10.0.0.1'], ['path', '7']], infos: [{ fields: ['a'], missing: ['HttpOnly'], weak: ['no exp'], status: 403, length: 5000, template: 'GET h.io /a', to: '/login' }] };
  const texts = () => [...Object.values(RULES).flatMap((def) => [typeof def.title === 'function' ? def.title(f) : def.title, def.why(f)]), ...GROUPS.flatMap((g) => [g.title(), g.hint()])];
  const en = texts();
  setLang('ko');
  let ko;
  try { ko = texts(); } finally { setLang('en'); }
  for (const [i, text] of en.entries()) {
    assert.ok(text && !/undefined|[가-힣]{2}/.test(text.replace('성명', '')), `en: ${text}`);
    assert.ok(ko[i] && !ko[i].includes('undefined') && /[가-힣]/.test(ko[i]) && ko[i] !== text, `ko: ${ko[i]}`);
  }
});

test('발견 목록은 언어를 바꾼 뒤 다시 지으면 그 언어로 나온다', () => {
  const findings = createFindings();
  findings.put({ id: 1, host: 'h.io', template: 'GET h.io /a' }, { hits: [{ rule: 'stack', place: 'GET h.io /a', values: [], marks: [], info: {} }] });
  const title = () => findings.list().groups.flatMap((g) => g.findings)[0].title;
  assert.equal(title(), 'Stack trace');
  setLang('ko');
  try { findings.retitle(); assert.equal(title(), '스택 트레이스'); assert.equal(findings.list().groups[0].title, '응답에 드러난 것'); } finally { setLang('en'); }
});

test('읽기·쓰기 추측의 꼬리표는 언어와 상관없이 같은 값이다(화면이 옮긴다)', () => {
  setLang('ko');
  try { assert.equal(guess({ method: 'POST', url: 'https://h.io/api/save.do', body: '', mime: '' }).label, 'write?'); } finally { setLang('en'); }
});

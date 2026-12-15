import test from 'node:test';
import assert from 'node:assert/strict';
import { createScreens, examine, tagOf, fitting, fields, hiddenSpans } from '../../extension/panel/detect/screen.js';
import { detectText } from '../../extension/panel/detect/detect.js';
import { createFindings } from '../../extension/panel/detect/findings.js';
import { scanRecord } from '../../extension/panel/detect/scan.js';

const U = 'https://h.io';
const P = U + '/member/view.do';
const Q = U + '/board/list.do';
const SCREEN = '연락처 010 1234 5678 / 금액 1,234,567원 / 가입 2026.12.09 / 생일 1990년 1월 1일 / KIM@EXAMPLE.KR / 총무과 김철수님 / '
  + '정기 점검은 토요일 새벽 두 시부터 네 시까지…';
const MEMBER = { id: 7, active: true, name: '김철수', dept: '총무과', mobile: '010-1234-5678', email: 'kim@example.kr',
  rrn: '900101-1234568', role: 'ADMIN', memo: '내부 메모입니다' };
const ROSTER = `<html><body><h1>명단</h1>
<ul><li data-tel="010-7777-3333">박민수 <span>010-****-3333</span><input type="hidden" name="tel" value="010-5555-4444"></li>
<li>최지우</li></ul>
<a href="mailto:help@example.kr">문의</a>
<script>var rows = [{"tel": "010-7777-3333"}];</script></body></html>`;

const rec = (id, page, body = '', mime = 'application/json') => ({ id, page, status: 200, mime, body: typeof body === 'string' ? body : JSON.stringify(body) });
const pii = (kind, value, key = null) => ({ kind, group: 'pii', start: 0, end: value.length, value, key });
const piiOf = (text) => detectText(text).filter((d) => d.group === 'pii');
const screensOf = (...list) => { const s = createScreens(); for (const [url, text, afterId] of list) s.add({ url, text, afterId }); return s; };
const look = (record, s) => examine(record, piiOf(record.body), s);
const masksOf = (text) => { const s = screensOf([P, text, 1]); return (kind, value) => fitting(s.masks(rec(1, P)), kind, value); };

test('화면에 가려서 보이는 값은 masked, 없는 값은 not on screen', () => {
  const s = createScreens(); s.add({ url: 'https://h.io/member/list', text: '홍길동 총무팀 010-****-5678', afterId: 5 });
  const out = examine(rec(5, 'https://h.io/member/list'), [pii('phone', '010-1234-5678'), pii('rrn', '900101-1234568')], s);
  assert.deepEqual(out.masked.map((m) => [m[0], m[3]]), [['phone', '010-****-5678']]);
  assert.deepEqual(out.unseen.map((u) => u[0]), ['rrn']);
  assert.deepEqual(tagOf([out], 'phone'), { text: 'masked on screen', tone: 'amber' });
  assert.deepEqual(tagOf([out], 'rrn'), { text: 'not on screen', tone: 'red' });
});

test('그 응답 뒤에 읽은 화면이 없으면 견주지 않는다', () => {
  const s = createScreens(); s.add({ url: 'https://h.io/a', text: 'x', afterId: 3 });
  assert.equal(examine(rec(9, 'https://h.io/a'), [pii('phone', '010-1234-5678')], s), null);
  assert.equal(examine(rec(2, 'https://h.io/other'), [pii('phone', '010-1234-5678')], s), null);
  assert.equal(examine(rec(2, ''), [], s), null);
  assert.equal(tagOf([null], 'phone'), null);
});

test('화면에 그대로 있으면 on screen', () => {
  const s = createScreens(); s.add({ url: 'https://h.io/a', text: '연락처 010-1234-5678', afterId: 2 });
  const out = examine(rec(2, 'https://h.io/a'), [pii('phone', '010-1234-5678')], s);
  assert.deepEqual(out.seen, [['phone', '010-1234-5678']]);
  assert.deepEqual(tagOf([out], 'phone'), { text: 'on screen', tone: 'gray' });
  assert.equal(tagOf([out], 'email'), null);
});

test('다른 꼴로 그린 값도 화면에 있는 것이다', () => {
  const s = screensOf([P, SCREEN, 1]);
  for (const v of ['010-1234-5678', 1234567, 5678, '1234567', '123-456', '2026-12-09T01:02:03', '20261209010203', '19900101', 'kim@example.kr',
    '김철수', '<b>총무과</b>', '총무과&nbsp;김철수님', '  김철수\n', '정기 점검은 토요일 새벽 두 시부터 네 시까지 합니다. 그동안 접속이 끊길 수 있습니다']) {
    assert.equal(s.shows(v), true, String(v));
  }
  for (const v of ['010-9999-5678', 'lee@example.kr', 7654321, '2025-01-01', '박민수', 12345.5, '주문1234567번', '12-34-5',
    '정기 점검은 일요일 새벽 두 시부터 네 시까지 합니다. 그동안 접속이 끊길 수 있습니다']) {
    assert.equal(s.shows(v), false, String(v));
  }
  for (const v of [true, false, null, undefined, '', '   ', 'Y', 'ab', 12, 123, 1.5, '<b></b>', { a: 1 }, ['김철수']]) {
    assert.equal(s.shows(v), null, String(v));
  }
});

test('전각·대소문자·공백·날짜 적는 법은 따지지 않는다', () => {
  const s = screensOf([P, SCREEN, 1], [Q, 'ＡＢＣ상사　０１０－２２２２－３３３３\n박민수\n   과장 / 등록 25.03.07 / 번호 261340', 2]);
  for (const v of ['abc상사', 'ABC상사', '010-2222-3333', '박민수 과장', '2025-03-07', '2025-03-07 10:00:00', '김철수']) assert.equal(s.shows(v), true, v);
  assert.equal(s.shows('20261340'), false);            // 13월 40일은 날짜가 아니다
});

test('많은 값을 큰 화면 글에서 찾아도 빠르다', () => {
  const s = screensOf([Q, Array.from({ length: 110000 }, (_, n) => `글${String(n).padStart(7, '0')}`).join(' '), 2]);
  s.shows('찾을 글을 준비한다');
  const t0 = performance.now();
  const seen = new Set();
  for (let n = 0; n < 1500; n++) { seen.add(s.shows(`값-${n}-없음`)); seen.add(s.shows(`987-6543-${String(n).padStart(4, '0')}`)); }
  assert.ok(performance.now() - t0 < 500);
  assert.deepEqual([[...seen], s.shows('글0109999'), s.shows('글0110000')], [[false], true, false]);
});

test('화면 글은 300개까지 두고 오래된 것부터 버린다', () => {
  const s = createScreens();
  for (let i = 0; i < 320; i++) s.add({ url: `${U}/p${i}`, text: `화면글${1000 + i}`, afterId: i });
  s.add({ url: `${U}/p319`, text: '화면글1319', afterId: 400 });     // 같은 글을 다시 읽어도 늘지 않는다
  s.add({ url: `${U}/p319`, text: '   ', afterId: 401 });
  assert.equal(s.size, 300);
  assert.deepEqual([s.shows('화면글1000'), s.shows('화면글1319')], [false, true]);
});

test('화면이 가린 값', () => {
  const fit = masksOf('010-****-5678 kimc******@example.kr 900101-1****** 김*수 4111-xxxx-xxxx-1111 02)●●●-4567 ****@example.com');
  for (const [kind, value, shown] of [['phone', '010-1234-5678', '010-****-5678'], ['phone', '01012345678', '010-****-5678'],
    ['email', 'kimchulsoo@example.kr', 'kimc******@example.kr'], ['email', 'KIMCHULSOO@EXAMPLE.KR', 'kimc******@example.kr'],
    ['rrn', '900101-1234568', '900101-1******'], ['card', '4111-1111-1111-1111', '4111-xxxx-xxxx-1111'], ['phone', '02-123-4567', '02)●●●-4567']]) {
    assert.equal(fit(kind, value), shown, value);
  }
  for (const [kind, value] of [['name', '김철수'], ['phone', '010-1234-9999'], ['phone', '011-1234-5678'], ['email', 'leechulsoo@example.kr'],
    ['email', 'kimchulsoo@example.com'], ['rrn', '900101-2234568'], ['card', '4111-1111-1111-1112'], ['phone', ''], ['phone', '5678'],
    ['email', 'kimchulsoo@eyample.kr']]) {
    assert.equal(fit(kind, value), null, value);
  }
});

test('값을 서로 가르는 글자만 센다', () => {
  const fit = masksOf('010-****-**78 010-***-5678 ki***@example.kr ****@example.kr 4111-11xx-xxxx-xxxx '
    + '1990-**-** Alex***** 010-98**-**32 leech***@example.kr ch**********.kr');
  for (const [kind, value] of [['phone', '010-1234-5678'], ['email', 'kim@example.kr'], ['email', 'kihyun@example.kr'], ['email', 'help@example.kr'],
    ['email', 'choi@example.kr'], ['card', '4111-1111-1111-1111'], ['birth', '1990-01-01'], ['name', 'Alexander']]) {
    assert.equal(fit(kind, value), null, value);
  }
  assert.equal(fit('phone', '010-9876-5432'), '010-98**-**32');
  assert.equal(fit('email', 'leechulsoo@example.kr'), 'leech***@example.kr');
});

test('남은 글자가 적으면 맞추지 않는다', () => {
  const fit = masksOf('1**4 ab***f ***-****-56 k***** ****5678 x**** 031-123-456* pq***rs pq***rst');
  for (const v of ['1234', 'abcdef', '010-1234-56', 'kimchi', 'exact', '031-123-4567', 'pqxrs', 'pqrst', 'pqxrstu', '912345678']) assert.equal(fit('other', v), null, v);
  assert.equal(fit('other', '12345678'), '****5678');
  assert.equal(fit('other', 'pqxrst'), 'pq***rst');
  assert.equal(masksOf('0109876****')('phone', '010-9876-5432'), '0109876****');
});

test('가림 사이에 남은 글은 차례대로 맞아야 한다', () => {
  const fit = masksOf('ab**cd**ef');
  for (const v of ['abxxxcdyef', 'abxcdyyyef', 'AB-x-CD-y-EF']) assert.equal(fit('other', v), 'ab**cd**ef', v);
  for (const v of ['abcdxef', 'abxcdef', 'abxefycd', 'abxcdy', 'xabxcdyef']) assert.equal(fit('other', v), null, v);
});

test('다른 글에 붙은 가림도 읽는다', () => {
  const fit = masksOf('연락처:010-****-5678로 인증번호를 보냈습니다. 메일(kimc******@example.kr), 주민번호 900101-1******.');
  assert.deepEqual([fit('phone', '010-1234-5678'), fit('email', 'kimchulsoo@example.kr'), fit('rrn', '900101-1234568')],
    ['010-****-5678', 'kimc******@example.kr', '900101-1******']);
});

test('가림은 그 응답 뒤에 그 화면을 처음 읽은 글에서만 본다', () => {
  const TEXT = '010-****-5678 kimc******@example.kr';
  const s = screensOf([P, TEXT, 1], [Q, '목록', 2]);
  const fit = (r) => fitting(s.masks(r), 'phone', '010-1234-5678');
  assert.deepEqual([fit(rec(1, P)), fit(rec(2, Q)), fit(rec(5, P))], ['010-****-5678', null, null]);
  s.add({ url: P, text: TEXT, afterId: 5 });            // 다시 읽었다
  assert.equal(fit(rec(5, P)), '010-****-5678');
  // 해시로 화면을 바꾸는 앱은 화면의 주소가 하나다. 나중에 읽은 글은 다른 자료를 그린 화면일 수 있다
  const admin = U + '/admin/';
  const h = screensOf([admin + '#/orders', '주문 목록', 2], [admin + '#/members', '회원 목록 010-****-5678 010-****-5678', 3]);
  assert.deepEqual([rec(2, admin + '#/orders'), rec(3, admin + '#/members')].map((r) => h.masks(r).map((m) => m.shown)), [[], ['010-****-5678']]);
});

test('JSON 의 키 경로', () => {
  assert.deepEqual([...fields({ data: { list: [{ name: 'a', tags: ['x', 'y'] }], total: 3 }, ok: true })],
    [['data.list[].name', 'a'], ['data.list[].tags[]', 'x'], ['data.list[].tags[]', 'y'], ['data.total', 3], ['ok', true]]);
  assert.deepEqual([...fields([{ a: 1 }])], [['[].a', 1]]);
  assert.deepEqual([...fields({ a: {}, b: [], c: null, d: [[1, 2]] })], [['c', null], ['d[][]', 1], ['d[][]', 2]]);
  assert.deepEqual([...fields('글')], [['', '글']]);
  // 식별자로 키를 단 맵은 식별자마다 다른 칸이 아니다
  const doc = { users: { 100000: { role: 'A' }, a8f3c2d1e4b5a69788f3c2d1e4b5a697: { role: 'C' }, '550e8400-e29b-41d4-a716-446655440000': { role: 'D' } }, v2: { total: 3 } };
  assert.deepEqual([...fields(doc)], [['users.{id}.role', 'A'], ['users.{id}.role', 'C'], ['users.{id}.role', 'D'], ['v2.total', 3]]);
  const deep = {}; let leaf = deep;
  for (let i = 0; i < 200; i++) { leaf.a = {}; leaf = leaf.a; }
  leaf.a = '끝'; deep.b = 1;
  assert.deepEqual([...fields(deep)], [['b', 1]]);
});

test('HTML 에서 화면에 그려지지 않는 자리', () => {
  const hidden = hiddenSpans(ROSTER).map(([a, b]) => ROSTER.slice(a, b)).join(' | ');
  assert.equal(hidden.split('010-7777-3333').length - 1, 2);
  assert.ok(hidden.includes('010-5555-4444') && hidden.includes('var rows'));
  for (const shown of ['박민수', '최지우', '010-****-3333', 'help@example.kr', '명단']) assert.ok(!hidden.includes(shown), shown);
  assert.deepEqual(hiddenSpans('<p>글</p>'), []);
  const odd = '<INPUT TYPE=\'HIDDEN\' VALUE=\'a\'><input type=hidden value=b><input type="text" value="c"><div DATA-ID=7 data-x=\'y\'>';
  assert.deepEqual(hiddenSpans(odd).map(([a, b]) => odd.slice(a, b)), ["<INPUT TYPE='HIDDEN' VALUE='a'>", '<input type=hidden value=b>', '7', "'y'"]);
  assert.deepEqual(hiddenSpans('<script>var a = 1;'), [[8, 18]]);
  const inside = '<script>var t = \'<input type="hidden" value="x"><i data-a="b">\';</script><p>글</p>';
  assert.deepEqual(hiddenSpans(inside).map(([a, b]) => inside.slice(a, b)), ['var t = \'<input type="hidden" value="x"><i data-a="b">\';']);
  const t0 = performance.now();
  hiddenSpans('<script>'.repeat(1 << 15)); hiddenSpans('<a data-x='.repeat(1 << 15));
  assert.ok(performance.now() - t0 < 2000);
});

test('응답에는 있고 화면에는 없는 것', () => {
  const out = look(rec(1, P, MEMBER), screensOf([P, '김철수 총무과 010-****-5678', 1]));
  assert.deepEqual(out.masked, [['phone', '010-1234-5678', 'mobile', '010-****-5678']]);
  assert.deepEqual(out.unseen, [['email', 'kim@example.kr', 'email'], ['rrn', '900101-1234568', 'rrn']]);
  assert.deepEqual(out.named, ['role', 'memo']);
  // 미디어 타입은 text/html 인데 본문은 JSON 이어도 같다
  const asPage = look(rec(1, P, MEMBER, 'text/html'), screensOf([P, '김철수 총무과 010-****-5678', 1]));
  assert.deepEqual([asPage.masked.map((m) => m[2]), asPage.unseen.map((u) => u[2]), asPage.named], [['mobile'], ['email', 'rrn'], ['role', 'memo']]);
});

test('값을 거의 남기지 않은 가림은 근거가 아니다', () => {
  const out = look(rec(1, P, { email: 'kihyun@example.kr', mobile: '010-1234-5678' }), screensOf([P, '메일 ki***@example.kr 연락처 010-****-**78', 1]));
  assert.deepEqual([out.masked, out.unseen], [[], [['email', 'kihyun@example.kr', 'email'], ['phone', '010-1234-5678', 'mobile']]]);
});

test('우연으로도 맞을 만한 수는 확정하지 않는다', () => {
  const one = [...Array.from({ length: 59 }, (_, n) => ({ tel: `010-${2000 + n}-${1000 + n * 7}` })), { tel: '010-1234-5678' }];
  let out = look(rec(1, P, { rows: one }), screensOf([P, '내 번호 010-****-5678', 1]));
  assert.deepEqual([out.masked, out.unseen.length, out.unseen[59]], [[], 60, ['phone', '010-1234-5678', 'rows[].tel']]);

  const numbers = Array.from({ length: 100 }, (_, n) => `010-${3000 + n}-${4000 + n * 13}`);
  const shown = Array.from({ length: 20 }, (_, n) => `010-****-${4000 + n * 13}`).join(' ');
  out = look(rec(1, P, { rows: numbers.slice(0, 20).map((tel) => ({ tel })) }), screensOf([P, shown, 1]));
  assert.deepEqual([out.masked.map((m) => m[1]), out.unseen], [numbers.slice(0, 20), []]);
  out = look(rec(1, P, { rows: numbers.map((tel) => ({ tel })) }), screensOf([P, shown, 1]));
  assert.deepEqual([out.masked.map((m) => m[1]), out.unseen.map((u) => u[1])], [numbers.slice(0, 20), numbers.slice(20)]);
  assert.deepEqual(out.masked[0], ['phone', '010-3000-4000', 'rows[].tel', '010-****-4000']);

  const few = '010-****-5678 ' + Array.from({ length: 9 }, (_, n) => `010-****-${6000 + n}`).join(' ');
  out = look(rec(1, P, { tel: '010-1234-5678' }), screensOf([P, few + ' 김*수 ab** 192.168.***.***', 1]));
  assert.deepEqual(out.masked, [['phone', '010-1234-5678', 'tel', '010-****-5678']]);
  out = look(rec(1, P, { tel: '010-1234-5678' }), screensOf([P, few + ' 010-****-6100', 1]));
  assert.deepEqual([out.masked, out.unseen], [[], [['phone', '010-1234-5678', 'tel']]]);

  const many = [...Array.from({ length: 199 }, (_, n) => ({ tel: `010-${2000 + n}-${1000 + n}` })), { tel: '010-1111-7003' }];
  out = look(rec(1, P, { rows: many }), screensOf([P, Array.from({ length: 150 }, (_, n) => `010-****-${7000 + n}`).join(' '), 1]));
  assert.deepEqual([out.masked, out.unseen.length], [[], 200]);
});

test('칸 이름: 목록 안, 더 긴 글 안, 같은 값', () => {
  const s = screensOf([P, '목록', 1]);
  let out = look(rec(1, P, { data: { rows: [{ tel: '010-1234-5678', note: '연락처는 010-9876-5432 입니다' }, { tel: '010-1234-5678' }] } }), s);
  assert.deepEqual(out.unseen, [['phone', '010-1234-5678', 'data.rows[].tel'], ['phone', '010-9876-5432', 'data.rows[].note']]);
  out = look(rec(1, P, { note: '번호는 010-1234-5678 입니다', tel: '010-1234-5678' }), s);
  assert.deepEqual(out.unseen, [['phone', '010-1234-5678', 'tel']]);
  out = look(rec(1, P, { a: '010-1234-5678', b: '010-1234-5678' }), s);
  assert.deepEqual(out.unseen, [['phone', '010-1234-5678', 'a']]);
  // JSON 이 아니면 탐지기가 준 키 이름. 너무 짧아 견줄 수 없는 값은 말하지 않는다
  out = examine(rec(1, P, 'name=x', 'text/plain'), [pii('name', '김구', 'name'), pii('phone', '010-9876-5432', 'tel')], s);
  assert.deepEqual([out.unseen, out.masked], [[['phone', '010-9876-5432', 'tel']], []]);
});

test('HTML 은 화면에 그려지지 않는 자리만 본다', () => {
  const out = look(rec(1, P, ROSTER, 'text/html'), screensOf([P, '박민수 최지우 010-****-3333 문의', 1]));
  assert.deepEqual(out.masked, [['phone', '010-7777-3333', '', '010-****-3333']]);
  assert.deepEqual(out.unseen, [['phone', '010-5555-4444', '']]);
  assert.deepEqual(out.named, []);
});

test('깨지거나 너무 깊은 JSON 에도 멈추지 않는다', () => {
  const s = screensOf([P, '목록', 9]);
  // 깨진 것은 칸 이름을 모른다. 아주 깊은 것은 파서가 읽어 내면 이름까지 찾는다
  for (const [text, name] of [['{"tel": "010-1234-5678", "a": ', ''], ['{"tel": "010-1234-5678", "a": ' + '['.repeat(100000) + ']'.repeat(100000) + '}', 'tel']]) {
    const out = examine(rec(1, P, text), [pii('phone', '010-1234-5678')], s);
    assert.deepEqual([out.named, out.masked, out.unseen], [[], [], [['phone', '010-1234-5678', name]]]);
  }
});

test('권한·내부용 이름의 칸', () => {
  const s = screensOf([P, '목록 12345', 1]);
  const doc = { isAdmin: false, adminYn: 'N', authLevel: 3, grade: 'A', level: 12345, active: true, useYn: 'Y', role: null, memo: '', roles: [], perm: {} };
  assert.deepEqual(look(rec(1, P, doc), s).named, ['isAdmin', 'adminYn', 'authLevel', 'grade']);       // 값이 없는 것과 화면에 보인 것은 뺀다
  assert.deepEqual(look(rec(1, P, { data: { grade: 'A', adminInfo: { title: '없는 글입니다' } } }), s).named, ['data.grade']);
  assert.deepEqual(look(rec(1, P, { user: { roles: ['ROLE_ADMIN', 'ROLE_USER'], tags: ['공지사항'] } }), s).named, ['user.roles[]']);
  const rows = { rows: [{ adminYn: 'N', role: 'A' }, { adminYn: 'Y', role: 'MANAGER' }, { adminYn: null, role: null }] };
  assert.deepEqual(look(rec(1, P, rows), s).named, ['rows[].adminYn', 'rows[].role']);
  assert.deepEqual(look(rec(1, P, rows), screensOf([P, '목록 Manager', 1])).named, ['rows[].adminYn']);
  // 목록은 칸마다 다섯 값까지만 견준다. 견줄 수 없는 값은 그 수에 넣지 않는다
  const sample = screensOf([P, '이름003 님 관리자용', 1]);
  assert.deepEqual(look(rec(1, P, { rows: Array.from({ length: 100 }, (_, n) => ({ role: `이름00${n}` })) }), sample).named, []);
  assert.deepEqual(look(rec(1, P, { rows: Array.from({ length: 90 }, (_, n) => ({ role: `이름0${n + 10}` })) }), sample).named, ['rows[].role']);
  assert.deepEqual(look(rec(1, P, { rows: [...Array(20).fill({ role: 'Y' }), { role: '관리자용' }] }), sample).named, []);
});

test('발견에 대조 결과가 붙는다', () => {
  const f = createFindings();
  const record = { ...rec(1, P, MEMBER), method: 'GET', url: U + '/api/member/7', host: 'h.io', template: 'GET h.io /api/member/{n}', reqHeaders: [], resHeaders: [['Cache-Control', 'no-store']] };
  const scanned = scanRecord(record, {});
  f.put(record, scanned);
  const by = () => Object.fromEntries(f.list().groups.flatMap((g) => g.findings).map((x) => [x.rule, x]));
  assert.deepEqual([by().phone.tag, by().field], [null, undefined]);
  f.outcome(1, examine(record, scanned.pii, screensOf([P, '김철수 총무과 010-****-5678 kim@example.kr', 1])));
  assert.deepEqual(by().phone.tag, { text: 'masked on screen', tone: 'amber' });
  assert.deepEqual(by().rrn.tag, { text: 'not on screen', tone: 'red' });
  assert.deepEqual(by().email.tag, { text: 'on screen', tone: 'gray' });
  assert.deepEqual([by().field.place, by().field.values, by().field.title, by().id.tag], ['GET h.io /api/member/{n}', [['field', 'role'], ['field', 'memo']], 'Response field never shown on screen', null]);
  f.outcome(1, null);
  assert.equal(by().field, undefined);
  f.remove(1);
  assert.deepEqual(by(), {});
});

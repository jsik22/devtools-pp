// 값의 꼴 시험. apix tests/test_detect.py 의 값의 꼴 부분을 옮겼다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { findShapes, fullShape, luhn, rrnOk, GROUPS, SHAPE_ORDER } from '../../extension/panel/detect/shapes.js';

const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln';
const BCRYPT = '$2b$12$' + 'a'.repeat(53);

const found = (text) => findShapes(text).map(([, d]) => d).sort((a, b) => a.start - b.start || a.end - b.end);
const kinds = (text) => found(text).map((d) => d.kind);
const only = (text, kind) => found(text).filter((d) => d.kind === kind).map((d) => d.value);

test('주민등록번호: 날짜가 맞아야 하고 붙여 쓴 꼴은 검증식도 맞아야 한다', () => {
  assert.deepEqual(only('주민번호 900101-1234568 입니다', 'rrn'), ['900101-1234568']);
  assert.deepEqual(only('x 9001011234568 y', 'rrn'), ['9001011234568']);
  assert.deepEqual(only('900101-1234567', 'rrn'), ['900101-1234567']);   // 붙임표가 있으면 검증식이 틀려도 잡는다
  assert.deepEqual(only('9001011234567', 'rrn'), []);                    // 붙여 쓴 꼴은 검증식이 맞아야 한다
  assert.deepEqual(only('991301-1234567', 'rrn'), []);                   // 13월은 없다
  assert.deepEqual(only('12345678901234567890', 'rrn'), []);             // 긴 숫자의 일부는 아니다
});

test('카드번호: Luhn', () => {
  assert.deepEqual(only('card 4111-1111-1111-1111', 'card'), ['4111-1111-1111-1111']);
  assert.deepEqual(only('card 4111111111111111', 'card'), ['4111111111111111']);
  assert.deepEqual(only('card 4111-1111-1111-1112', 'card'), []);
  // 2로 시작하는 카드도 있다(22~27). 20으로 시작해도 날짜로 읽히지 않으면 그대로 잡는다(13월은 없다)
  assert.deepEqual(only('a 2221000000000009 b 2099130100000002', 'card'), ['2221000000000009', '2099130100000002']);
});

test('전화번호', () => {
  const text = 'a 010-1234-5678 b 01012345678 c 02-123-4567 d 0212345678 e 20261209030405';
  assert.deepEqual(only(text, 'phone'), ['010-1234-5678', '01012345678', '02-123-4567']);
});

test('이메일: 파일 이름 꼴은 뺀다', () => {
  assert.deepEqual(only('to a.b+c@example.co.kr, icon@2x.png', 'email'), ['a.b+c@example.co.kr']);
  // 지금 Detection 의 목록에만 있던 확장자도 거른다
  assert.deepEqual(only('bg@3x.avif font@v2.woff2 clip@hd.mp4 a@b.zip', 'email'), []);
});

test('비밀값의 꼴: 해시, JWT, 클라우드 키, 개인키', () => {
  const got = new Set(kinds('h=' + BCRYPT + ' t=' + JWT + ' k=AKIAIOSFODNN7EXAMPLE\n-----BEGIN RSA PRIVATE KEY-----'));
  assert.deepEqual(got, new Set(['password_hash', 'jwt', 'cloud_key', 'private_key']));
});

test('GitHub 토큰과 클라우드 키', () => {
  assert.deepEqual(kinds('t=ghp_' + 'a1B2'.repeat(9)), ['cloud_key']);
  assert.deepEqual(kinds('AKIAIOSFODNN7EXAMPLE'), ['cloud_key']);
  assert.deepEqual(kinds('xghp_' + 'a1B2'.repeat(9)), []);               // 다른 낱말의 한가운데
});

test('JWT 는 퍼센트 인코딩 바로 뒤에 와도 잡는다', () => {
  assert.deepEqual(only('next=%2Fcb%3Ftoken%3D' + JWT + '&x=1', 'jwt'), [JWT]);
  assert.deepEqual(only('abc' + JWT, 'jwt'), []);
});

test('내부 정보: 사설 IP, 내부 호스트, 스택, 서버 경로', () => {
  const t = 'upstream 10.20.30.40 host db01.corp.local at com.example.Foo.bar(Foo.java:42) '
    + '/var/www/app/config.php org.springframework.web';
  assert.deepEqual(new Set(kinds(t)), new Set(['private_ip', 'internal_host', 'stack_trace', 'server_path']));
  assert.deepEqual(new Set(found(t).map((d) => d.group)), new Set(['internal']));
  assert.deepEqual(found('버전 1.2.3.4 주소 8.8.8.8 과 127.0.0.1 그리고 /about/us'), []);
});

test('Node 의 스택 프레임', () => {
  const t = 'TypeError: x is not a function\n    at Object.<anonymous> (/srv/app/routes/member.js:42:13)\n'
    + '    at async /srv/app/server.js:10:5\n    at Module._compile (node:internal/modules/cjs/loader:1105:14)';
  assert.equal(only(t, 'stack_trace').length, 3);
  assert.equal(only(t, 'stack_trace')[0], 'at Object.<anonymous> (/srv/app/routes/member.js:42:13)');
  // 글 속의 at 과 시각은 프레임이 아니다
  assert.deepEqual(only('meet at /cafe/3 around 10:30:00, look at Object.keys(x)', 'stack_trace'), []);
});

test('카드번호 오탐: 날짜·시각, 날짜에 순번을 붙인 번호, 에포크 밀리초, 소수 자리', () => {
  for (const s of ['20261209030406', '20261210987651', '202612319999999', '2026121000012344', '1765249445120', '0.4111111111111111']) {
    assert.deepEqual(only('v ' + s + ' w', 'card'), [], s);
  }
  assert.deepEqual(only('<a href="https://news.example.kr/article/20261210987651">기사</a>', 'card'), []);
});

test('긴 16진수 값 한가운데의 숫자는 번호가 아니다', () => {
  for (const [kind, digits] of [['card', '4111111111111111'], ['phone', '01012345678'], ['rrn', '9001011234568']]) {
    const blob = 'a3f9c0'.repeat(8) + 'd' + digits + 'e' + '7b20e1'.repeat(8);
    assert.deepEqual(only('rsa.setPublic("' + blob + '", "10001");', kind), [], kind);
    assert.deepEqual(only('v ' + digits + ' w', kind), [digits], kind);   // 따로 떨어진 것은 그대로 잡는다
  }
});

test('한쪽에만 글자가 붙은 숫자는 그대로 잡는다', () => {
  assert.deepEqual(only('next=%2Fpay%3Fcard%3D4111111111111111%26x%3D1', 'card'), ['4111111111111111']);
  assert.deepEqual(only('{"memo":"a\\n4111111111111111\\nb"}', 'card'), ['4111111111111111']);
  assert.deepEqual(only('HP01012345678', 'phone'), ['01012345678']);
  assert.deepEqual(only('a900101-1234568b', 'rrn'), ['900101-1234568']);  // 붙임표가 있으면 한 토막이 아니다
});

test('소수 자리는 전화번호도 주민등록번호도 아니다', () => {
  assert.deepEqual(kinds('x 0.01012345678 y 0.9001011234568'), []);
  assert.deepEqual(only('Tel.010-1234-5678', 'phone'), ['010-1234-5678']);
});

test('서버 경로와 사이트 주소를 가른다', () => {
  let t = '<a href="/home/board/list.do">a</a> <img src="/etc/designs/a/b.png"> {"u":"/home/main.do"}';
  assert.deepEqual(only(t, 'server_path'), []);
  t = 'java.io.FileNotFoundException: /home/tomcat/webapps/ROOT/WEB-INF/x.xml C:\\\\app\\\\conf\\\\db.properties';
  assert.deepEqual(only(t, 'server_path'), ['/home/tomcat/webapps/ROOT/WEB-INF/x.xml', 'C:\\\\app\\\\conf\\\\db.properties']);
  // 한글 파일 이름도 경로의 일부다
  assert.deepEqual(only('open /var/www/upload/보고서.hwp failed', 'server_path'), ['/var/www/upload/보고서.hwp']);
});

test('개인키 블록은 하나로 잡는다', () => {
  const t = 'k="-----BEGIN PRIVATE KEY-----\\nMIIEvQIBADANBg\\n-----END PRIVATE KEY-----" x';
  const d = found(t).filter((x) => x.kind === 'private_key');
  assert.equal(d.length, 1);
  assert.ok(t.slice(d[0].start, d[0].end).endsWith('-----END PRIVATE KEY-----'));
});

test('내부 호스트는 문맥이 있어야 한다', () => {
  // 스크립트의 속성 접근(this.local)은 호스트가 아니다. 따옴표·주소 안이거나 조각에 숫자·붙임표가 있어야 한다.
  const t = 'var t=this.local,e=opts.internal;u="https://api.internal/v1";h="gitlab.internal";x=redis-01.lan';
  assert.deepEqual(only(t, 'internal_host'), ['api.internal', 'gitlab.internal', 'redis-01.lan']);
});

test('값 전체의 꼴: 개인정보 값이 통째일 때만', () => {
  assert.equal(fullShape('kim@example.kr'), 'email');
  assert.equal(fullShape('900101-1234568'), 'rrn');
  assert.equal(fullShape('010-1234-5678'), 'phone');
  assert.equal(fullShape('tel 010-1234-5678'), null);
  assert.equal(fullShape('10.20.30.40'), null);                          // 내부 정보는 여기서 보지 않는다
  assert.equal(fullShape('a@b.kr' + 'x'.repeat(80)), null);
});

test('검증식과 묶음', () => {
  assert.equal(luhn('4111111111111111'), true);
  assert.equal(luhn('4111-1111-1111-1112'), false);
  assert.equal(rrnOk('01', '01', '9001011234568', false), true);
  assert.equal(rrnOk('01', '01', '9001011234567', false), false);
  assert.equal(rrnOk('01', '01', '9001011234567', true), true);
  assert.equal(rrnOk('13', '01', '9913011234567', true), false);
  assert.equal(GROUPS.rrn, 'pii');
  assert.equal(GROUPS.cloud_key, 'secret');
  assert.equal(GROUPS.server_path, 'internal');
  assert.ok(SHAPE_ORDER.indexOf('rrn') < SHAPE_ORDER.indexOf('card'));
  assert.deepEqual(found('010-1234-5678')[0], { kind: 'phone', group: 'pii', start: 0, end: 13, value: '010-1234-5678', key: null, enc: '' });
});

test('주민등록번호: 붙여 쓴 숫자가 더 긴 이름의 일부면 아니다(시각으로 지은 파일 이름 1303194750906_1)', () => {
  assert.deepEqual(only('"FILENAME":"1303194750906_1","SAVEPATH":"site/2011"', 'rrn'), []);
  assert.deepEqual(only('img_1303194750906.jpg', 'rrn'), []);
  assert.deepEqual(only('f1303194750906', 'rrn'), []);
  assert.deepEqual(only('"rrn":"1303194750906"', 'rrn'), ['1303194750906']);          // 따로 떨어져 있으면 잡는다(2013년생)
  assert.deepEqual(only('jumin=1303194750906&x=1', 'rrn'), ['1303194750906']);
  assert.deepEqual(only('no_130319-4750906_x', 'rrn'), ['130319-4750906']);          // 붙임표가 있으면 꼴만으로 잡는다
});

test('주민등록번호: 뒷자리 첫 숫자가 말하는 세기로 보아 없는 날짜, 아직 오지 않은 날짜는 아니다', () => {
  const now = new Date(2026, 11, 15);
  assert.equal(rrnOk('03', '19', '1303194750906', false, now), true);       // 2013-03-19, 4 는 2000년대 여성
  assert.equal(rrnOk('01', '01', '9001011234568', false, now), true);       // 1990-01-01
  assert.equal(rrnOk('01', '01', '4501013234567', true, now), false);       // 2045년생은 아직 없다
  assert.equal(rrnOk('12', '31', '2612314234567', true, now), false);       // 2026-12-31 은 아직 오지 않았다
  assert.equal(rrnOk('12', '15', '2612154234567', true, now), true);
  assert.equal(rrnOk('02', '30', '9002301234567', true, now), false);       // 2월 30일은 없다
  assert.equal(rrnOk('02', '29', '0002293234567', true, now), true);        // 2000-02-29 는 있다
  assert.equal(rrnOk('02', '29', '0002291234567', true, now), false);       // 1900-02-29 는 없다
  assert.equal(rrnOk('01', '01', '4501015234567', true, now), true);        // 외국인 1945년생
});

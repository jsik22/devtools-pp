// 글 탐지 시험. apix tests/test_detect.py 에서 값의 꼴을 뺀 나머지를 옮겼다(가림 전용 동작은 옮기지 않았다).
import test from 'node:test';
import assert from 'node:assert/strict';
import { detectText, internalAddresses } from '../../extension/panel/detect/detect.js';
import { byKey, htmlInputs } from '../../extension/panel/detect/pairs.js';

const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln';
const kinds = (text) => detectText(text).map((d) => [d.kind, d.value]);
const only = (text, kind) => detectText(text).filter((d) => d.kind === kind).map((d) => d.value);

test('JSON: 키 이름으로 가른다', () => {
  const t = '{"userNm":"김철수","addr":"서울시 중구 세종대로 1","brthdy":"19900101","productName":"노트북",'
    + '"userName":"kim01","password":"x9!abcd","accessToken":"abc.def-123456","apiSecret":"s3cr3t-value"}';
  const got = Object.fromEntries(detectText(t).map((d) => [d.key, [d.kind, d.group]]));
  assert.deepEqual(got, { userNm: ['name', 'pii'], addr: ['address', 'pii'], brthdy: ['birth', 'pii'],
    password: ['password', 'secret'], accessToken: ['token', 'token'], apiSecret: ['secret', 'secret'] });
});

test('CSRF 키는 토큰으로 잡고 키를 남긴다', () => {
  assert.deepEqual(detectText('{"_csrf":"zzzz1111yyyy2222"}').map((x) => [x.kind, x.key, x.value]), [['token', '_csrf', 'zzzz1111yyyy2222']]);
});

test('JSON 이스케이프로 적힌 값', () => {
  const t = '{"userNm":"\\uae40\\ucca0\\uc218"}';
  const d = detectText(t).find((x) => x.kind === 'name');
  assert.deepEqual([d.value, d.enc, t.slice(d.start, d.end)], ['김철수', 'json', '\\uae40\\ucca0\\uc218']);
});

test('폼·쿼리 쌍', () => {
  const t = 'userNm=%EA%B9%80%EC%B2%A0%EC%88%98&email=kim%40example.kr&tel=010-1234-5678&page=2';
  assert.deepEqual(new Set(detectText(t).map((d) => `${d.kind}|${d.value}|${d.enc}`)),
    new Set(['name|김철수|url', 'email|kim@example.kr|url', 'phone|010-1234-5678|']));
});

test('EUC-KR 로 퍼센트 인코딩한 값', () => {
  assert.deepEqual(detectText('userNm=%B1%E8%C3%B6%BC%F6&x=1').map((d) => [d.kind, d.value, d.enc]), [['name', '김철수', 'url']]);
});

test('주소 안의 쿼리와 HTML 의 &amp;', () => {
  const t = '<a href="/v.do?mberNm=%EA%B9%80%EC%B2%A0%EC%88%98&amp;addr=%EC%84%9C%EC%9A%B8">x</a>';
  assert.deepEqual(kinds(t), [['name', '김철수'], ['address', '서울']]);
});

test('HTML: 이름표 다음 칸과 입력값', () => {
  const t = '<tr><th>성명</th><td>김철수</td></tr><input type="hidden" name="mberNm" value="이영희"><td>공지사항</td>';
  assert.deepEqual(only(t, 'name'), ['김철수', '이영희']);
});

test('이름표 칸 다음에 이름표 칸이 와도 된다', () => {
  const t = '<tr><td>번호</td><td>성명</td><td>김철수</td><td>신청자 이름</td><td><span>이영희</span></td></tr>';
  assert.deepEqual(only(t, 'name'), ['김철수', '이영희']);
});

test('주소와 생년월일은 이름표가 꼭 그 말일 때만', () => {
  const t = '<tr><th>주소</th><td>서울시 중구 세종대로 110</td></tr><tr><th>생년월일</th><td> 1990-01-01 </td></tr>'
    + '<tr><th>홈페이지 주소</th><td>www.example.kr</td></tr>';
  assert.deepEqual(kinds(t), [['address', '서울시 중구 세종대로 110'], ['birth', '1990-01-01']]);
  const u = '<tr><th>예금주</th><td>김철수</td></tr><tr><th>주소(자택)</th><td>서울시 중구 세종대로 1</td></tr>'
    + '<tr><th>배송지</th><td>부산시 해운대구 우동 1</td></tr><tr><th>상품명</th><td>노트북</td></tr>';
  assert.deepEqual(kinds(u), [['address', '서울시 중구 세종대로 1'], ['address', '부산시 해운대구 우동 1']]);
});

test('hidden 입력의 긴 16진수는 토큰이다', () => {
  const t = '<input type="hidden" name="evalKey" value="9f86d081884c7d659a2feaa0c55ad015"><input name="q" value="abc">';
  assert.deepEqual(kinds(t), [['token', '9f86d081884c7d659a2feaa0c55ad015']]);
});

test('비밀번호 칸에 값이 채워져 오면 이름과 상관없이 잡는다', () => {
  const t = '<input type="password" name="gateWord" value="S3cret!pw"><input type="password" name="x">';
  assert.deepEqual(kinds(t), [['password', 'S3cret!pw']]);
});

test('XML 요소: 요소 이름을 키로 본다', () => {
  const t = '<member><userNm>김철수</userNm><memberName>이영희</memberName><homeAddr>서울시 중구 세종대로 1</homeAddr>'
    + '<ns2:mbtlnum>01012345678</ns2:mbtlnum><memo><![CDATA[박민수]]></memo><writer><![CDATA[최지우]]></writer></member>';
  assert.deepEqual(kinds(t), [['name', '김철수'], ['address', '서울시 중구 세종대로 1'], ['phone', '01012345678']]);
  // HTML 문서의 <address> 는 기관 주소다
  assert.deepEqual(kinds('<html><body><address>서울시 중구 세종대로 110</address></body></html>'), []);
});

test('겹치면 하나만 남긴다', () => {
  assert.deepEqual(kinds('{"userPw":"' + JWT + '"}'), [['jwt', JWT]]);                 // 같은 범위면 값의 꼴이 이긴다
  assert.deepEqual(detectText('{"addr":"서울시 중구 010-1234-5678"}').map((x) => x.kind), ['address']);  // 겹치면 긴 범위가 이긴다
});

test('겹치지 않는 이웃은 모두 남는다', () => {
  const t = '{"addr":"서울시 중구","userNm":"김철수","email":"kim@example.kr"}';
  assert.deepEqual(detectText(t).map((d) => d.kind), ['address', 'name', 'email']);
});

test('시작 자리순으로 준다', () => {
  const starts = detectText('b@example.kr 010-1234-5678 a@example.kr').map((d) => d.start);
  assert.deepEqual(starts, [...starts].sort((a, b) => a - b));
  assert.equal(starts.length, 3);
});

test('키 이름이 알려 주는 주민등록번호와 전화번호', () => {
  const t = '{"ihidnum":"2101014234567","telNo":"0212345678","seq":"0212345678"}';
  assert.deepEqual(detectText(t).map((d) => [d.kind, d.key]), [['rrn', 'ihidnum'], ['phone', 'telNo']]);
});

test('비밀값을 설명하는 키는 비밀값이 아니다', () => {
  const t = '{"token_type":"Bearer","expires_in":"3600","passwordChangeDate":"2026-01-01","tokenId":"abc12345",'
    + '"secretKeyName":"prod-signing","_csrf.headerName":"X-CSRF-TOKEN","access_token":"abcd1234efgh",'
    + '"JSESSIONID":"0123456789ABCDEF"}';
  assert.deepEqual(detectText(t).map((d) => [d.kind, d.key]), [['token', 'access_token'], ['token', 'JSESSIONID']]);
});

test('넓은 비밀번호 이름과 PIN', () => {
  assert.deepEqual(kinds('{"userPass":"S3cret!pw","pw2":"S3cret!pw","pin":"123456","pinned":"2026"}'),
    [['password', 'S3cret!pw'], ['password', 'S3cret!pw'], ['password', '123456']]);
});

test('가릴 때만 쓰던 넓은 이름은 발견이 아니다', () => {
  for (const t of [
    '{"receiverName":"이영희","receiverAddr":"부산시 해운대구 우동 1","ordererNm":"박민수","writer":"최지우",'
      + '"mb_addr1":"서울시 중구","deliveryAddress":"대구시 수성구","ipAddr":"203.0.113.5","fileName":"report.pdf"}',
    '{"tokenId":"AQIC5wM2LY4SfcxVh7jKp0aaBB11","tokenType":"Bearer","sessionKey":"k9Zx81LmQp27VbTn0Wc5","code":"200"}',
    '{"encKey":"AQIC5wM2LY4SfcxvdWvsB0A1","pwHash":"AQIC5wM2LY4SfcxvdWvsB0A1","nonce":"AQIC5wM2LY4SfcxvdWvsB0A1"}',
    '{"암호화방식":"SHA256","bypassMode":"true1","passportNo":"M12345678","encryptSalt":"x"}',
    '{"password":"****","pwd":"abcd***(16)","secret":"abc"}',
  ]) assert.deepEqual(kinds(t), [], t);
});

test('내부 정보는 그 안의 개인정보를 삼키지 않는다', () => {
  const t = '{"error":"java.io.FileNotFoundException: /var/www/upload/cert/900101-1234568.pdf (No such file)",'
    + '"home":"/home/kim@example.kr/public_html/data","tmp":"/var/spool/sms/01012345678/out.txt"}';
  const got = kinds(t).map((p) => p.join('|'));
  for (const pair of ['rrn|900101-1234568', 'email|kim@example.kr', 'phone|01012345678', 'server_path|/var/www/upload/cert/900101-1234568.pdf']) {
    assert.ok(got.includes(pair), pair);
  }
  // 값 전체가 경로면 비밀값이 아니라 경로다
  assert.deepEqual(kinds('{"secretKeyPath":"/etc/ssl/private/key.pem"}').map((p) => p[0]), ['server_path']);
});

test('인코딩된 값: 경로 조각, JSON 이스케이프, 조각 주소', () => {
  assert.deepEqual(kinds('GET api.example.kr /v1/users/kim%40example.kr/orders/7'), [['email', 'kim@example.kr']]);
  assert.deepEqual(kinds('/files/report%20final.pdf /a/b%2Fc'), []);
  assert.deepEqual(kinds('{"memo":"kim\\u0040example.kr","x":"900101\\u002d1234568"}'), [['email', 'kim@example.kr'], ['rrn', '900101-1234568']]);
  assert.deepEqual(kinds('{"memo":"kim@example.kr","x":"900101-1234568"}'), [['email', 'kim@example.kr'], ['rrn', '900101-1234568']]);
  assert.deepEqual(kinds('https://www.example.kr/app#access_token=ya29abcdefghijklmnop&token_type=Bearer'), [['token', 'ya29abcdefghijklmnop']]);
  assert.deepEqual(detectText('/main;jsessionid=8F3A61D0C21?x=1').map((d) => [d.kind, d.key, d.value]), [['token', 'jsessionid', '8F3A61D0C21']]);
});

test('byKey 와 htmlInputs', () => {
  assert.equal(byKey('userNm', '김철수'), 'name');
  assert.equal(byKey('userNm', 'kim'), null);
  assert.equal(byKey('_csrf', 'zzzz1111yyyy2222'), 'token');
  assert.equal(byKey('', 'x'), null);
  const t = '<p><INPUT type=hidden name="memberNo" value=\'1042\'><input name=a name=b>';
  const got = htmlInputs(t);
  assert.deepEqual(got[0].attrs, { type: ['hidden', 15, 21], name: ['memberNo', 28, 36], value: ['1042', 45, 49] });
  assert.deepEqual(got[1].attrs.name[0], 'a');
});

test('헤더 값 속의 내부 주소는 문맥 없이 찾는다', () => {
  assert.deepEqual(internalAddresses('1.1 proxy.local, 10.1.2.3'), ['10.1.2.3', 'proxy.local']);
  assert.deepEqual(internalAddresses('nginx 300.1.1.1'), []);
});

test('쓰레기 입력에도 던지지 않는다', () => {
  assert.ok(Array.isArray(detectText('\x00�{"a":'.repeat(1000))));
  assert.deepEqual(detectText(''), []);
  assert.ok(Array.isArray(detectText('{"a":"\\ud800","b":"%E0%A4%A"}&x=%ZZ')));
});

// 한도는 워커의 제한 시간(5초)보다 짧게 잡는다. 한가한 기계에서는 가장 느린 입력(1MB 숫자)이 1초쯤이다
test('거친 입력에도 4초 안에 끝난다', () => {
  for (const s of ['1'.repeat(1 << 20), 'a@'.repeat(1 << 19), '"'.repeat(1 << 20), '<input '.repeat(1 << 17), 'eyJ'.repeat(1 << 18),
    '{"a":"' + '\\'.repeat(1 << 19), 'x=' + '%'.repeat(1 << 19), '<td '.repeat(1 << 18), '-----BEGIN PRIVATE KEY-----'.repeat(1 << 13),
    '<td>성명</td>' + '<b>'.repeat(1 << 18), 'at '.repeat(1 << 18), '/var/' .repeat(1 << 18)]) {
    const t0 = performance.now(); detectText(s); assert.ok(performance.now() - t0 < 4000, s.slice(0, 8));
  }
});

test('표의 머리말 줄에서 옆 머리말을 값으로 읽지 않는다', () => {
  const kinds = (html) => detectText(html).map((d) => [d.kind, d.value]);
  assert.deepEqual(kinds('<table><tr><th>번호</th><th>이름</th><th>부서</th><th>주소</th><th>연락처</th></tr></table>'), []);
  assert.deepEqual(kinds('<table><tr><TH>성명</TH>\n <TH scope="col">직급</TH></tr></table>'), []);
  assert.deepEqual(kinds('<table><tr><th>이름</th><td>홍길동</td></tr><tr><th>주소</th><td>서울시 중구 세종대로 110</td></tr></table>'),
    [['name', '홍길동'], ['address', '서울시 중구 세종대로 110']]);
});

// 규칙의 목록: 묶음, 종류 배지, 제목, 까닭. 적힌 차례가 목록에 보이는 차례다. 순수.
// title 과 why 는 묶인 발견({ place, records, distinct, values, infos })을 받아 고른 언어의 글을 준다(lib/lang.js).
import { t, plural as n } from '../lib/lang.js';

const fields = (f) => [...new Set(f.infos.flatMap((i) => i.fields || []))];
const listed = (items, max = 5) => items.slice(0, max).join(', ') + (items.length > max ? t(`, and ${items.length - max} more`, ` 외 ${items.length - max}개`) : '');
const missing = (f) => ['HttpOnly', 'Secure'].filter((a) => f.infos.some((i) => (i.missing || []).includes(a)));
const responses = (f) => n(f.records.length, 'response');
const value = (en, ko, shapeEn, shapeKo) => ({ group: 'exposed', kind: 'PII', title: () => t(en, ko),
  why: (f) => t(`${shapeEn} Found ${n(f.distinct, 'distinct value')} in ${responses(f)} from this endpoint.`,
    `${shapeKo} 이 주소의 응답 ${f.records.length}개에서 서로 다른 값 ${f.distinct}개를 찾았습니다.`) });
const INTERNAL = {
  private_ip: () => t('A private IP', '사설 IP'),
  internal_host: () => t('An internal host name', '내부 호스트 이름'),
  server_path: () => t('A server file path', '서버 파일 경로'),
};

export const RULES = {
  rrn: value('Resident registration no.', '주민등록번호',
    '13 digits with a valid birth date; unhyphenated ones also pass the check digit.', '생년월일이 맞는 13자리 숫자입니다. 하이픈이 없는 것은 검증 숫자까지 맞아야 셉니다.'),
  card: value('Card number', '카드번호',
    'A 13–16 digit number that passes the Luhn check and is not a date or part of a longer hex value.', 'Luhn 검증을 통과하는 13~16자리 숫자입니다. 날짜이거나 더 긴 16진수 값의 일부인 것은 뺍니다.'),
  phone: value('Phone number', '전화번호',
    'Korean mobile and landline numbers. Landlines are counted only next to a personal value.', '국내 휴대전화와 유선전화 번호입니다. 유선전화는 개인을 가리키는 값 옆에 있을 때만 셉니다.'),
  email: value('Email address', '이메일 주소',
    'Email addresses, excluding file names like logo@2x.png.', '이메일 주소입니다. logo@2x.png 같은 파일 이름은 뺍니다.'),
  name: value('Personal name', '사람 이름',
    'A Korean name under a key or table label that names a person (userNm, 성명).', '사람을 가리키는 키나 표 머리(userNm, 성명) 아래에 있는 한글 이름입니다.'),
  address: value('Home address', '주소',
    'A value under an address key or label, counted only next to a personal value.', '주소를 뜻하는 키나 표 머리 아래의 값입니다. 개인을 가리키는 값 옆에 있을 때만 셉니다.'),
  birth: value('Date of birth', '생년월일',
    'A value under a birth-date key or label.', '생년월일을 뜻하는 키나 표 머리 아래의 값입니다.'),
  secret: { group: 'exposed', kind: 'SECRET', title: () => t('Secret in response', '응답에 든 비밀 값'),
    why: (f) => {
      const kinds = listed([...new Set(f.values.map((v) => v[0].replace('_', ' ')))]);
      return t(`The response carries ${kinds}: a value under a password or secret key, a password hash, a cloud key or a private key block.`,
        `응답에 ${kinds} 이(가) 들어 있습니다. 비밀번호·비밀 키 이름 아래의 값, 비밀번호 해시, 클라우드 키, 개인 키 블록 가운데 하나입니다.`);
    } },
  jwt: { group: 'exposed', kind: 'TOKEN', title: () => t('JWT in response body', '응답 본문의 JWT'),
    why: (f) => {
      const weak = [...new Set(f.infos.flatMap((i) => i.weak || []))];
      return t(`A JSON Web Token, decoded under the line it was found on.${weak.length ? ` Weak points: ${weak.join(', ')}.` : ''}`,
        `JSON Web Token 입니다. 찾은 줄 아래에 풀어서 보입니다.${weak.length ? ` 약한 점: ${weak.join(', ')}.` : ''}`);
    } },
  token: { group: 'exposed', kind: 'TOKEN', title: () => t('Token in response', '응답에 든 토큰'),
    why: (f) => t(`A token-like value${fields(f).length ? ` under ${listed(fields(f))}` : ''} in a response field, hidden input or inline script. CSRF tokens are left out.`,
      `응답의 칸, hidden 입력, 인라인 스크립트에 토큰 꼴의 값이 있습니다${fields(f).length ? `(${listed(fields(f))})` : ''}. CSRF 토큰은 뺍니다.`) },
  hidden: { group: 'exposed', kind: 'HIDDEN', title: () => t('Hidden form values', '숨은 폼 값'),
    why: (f) => t(`Hidden inputs the page sends back but never shows: ${listed(fields(f))}. Names that look like an identifier, a role or an amount are things the server should decide.`,
      `화면에는 보이지 않지만 폼이 다시 보내는 hidden 입력입니다: ${listed(fields(f))}. 식별자·권한·금액 꼴의 이름은 서버가 정해야 하는 값입니다.`) },
  field: { group: 'exposed', kind: 'FIELD', title: () => t('Response field never shown on screen', '화면에 보인 적 없는 응답 칸'),
    why: (f) => {
      const names = listed([...new Set(f.values.map((v) => v[1]))]);
      return t(`${names}: the response carries these role- or internal-looking fields, but their values never appeared on any page read in this tab.`,
        `${names}: 권한이나 내부용으로 보이는 칸이 응답에 실려 오지만, 그 값은 이 탭에서 읽은 어느 화면에도 나온 적이 없습니다.`);
    } },
  internal: { group: 'exposed', kind: 'LEAK', title: () => t('Internal address', '내부 주소'),
    why: (f) => {
      const kinds = listed([...new Set(f.values.map((v) => (INTERNAL[v[0]] ? INTERNAL[v[0]]() : v[0])))]);
      return t(`${kinds} in the response body.`, `응답 본문에 ${kinds} 이(가) 있습니다.`);
    } },
  stack: { group: 'exposed', kind: 'LEAK', title: () => t('Stack trace', '스택 트레이스'),
    why: () => t('The response prints a stack frame or a framework error as is. Counted only on error responses or when a frame is present.',
      '응답이 스택 프레임이나 프레임워크 오류를 그대로 찍습니다. 오류 응답이거나 프레임이 있을 때만 셉니다.') },
  comment: { group: 'exposed', kind: 'LEAK', title: () => t('Sensitive value in HTML comment', 'HTML 주석에 든 민감한 값'),
    why: () => t('A personal value, secret or internal address left inside an HTML comment.', 'HTML 주석 안에 개인정보, 비밀 값, 내부 주소가 남아 있습니다.') },
  gate: { group: 'exposed', kind: 'GATE', title: () => t('Page blocked only by script', '스크립트로만 막은 화면'),
    why: (f) => {
      const info = f.infos[0] || {};
      const conditional = f.infos.every((i) => i.conditional);
      return t(`The server answered 200 with the full page; a script then sends the browser to ${info.to || 'the login page'}. The data is already in the response.`
        + (conditional ? ' The redirect sits behind a condition, so check that it really runs on load.' : ''),
      `서버는 200 으로 화면 전체를 내려 주고, 그 뒤 스크립트가 브라우저를 ${info.to || '로그인 화면'}(으)로 보냅니다. 데이터는 이미 응답에 들어 있습니다.`
        + (conditional ? ' 이동이 조건문 안에 있으므로, 화면이 열릴 때 실제로 실행되는지 확인하세요.' : ''));
    } },
  blocked: { group: 'exposed', kind: 'GATE', title: () => t('Blocked response with a large body', '본문이 큰 거절 응답'),
    why: (f) => {
      const status = [...new Set(f.infos.map((i) => i.status))].join('/');
      const length = Math.max(...f.infos.map((i) => i.length || 0));
      return t(`Status ${status} usually comes with a short message; this body is ${length} characters long.`, `상태 ${status} 는 보통 짧은 안내만 주는데, 이 본문은 ${length}자입니다.`);
    } },

  cookie: { group: 'config', kind: 'COOKIE', title: (f) => t(`Session cookie without ${missing(f).join(' and ')}`, `${missing(f).join('·')} 없는 세션 쿠키`),
    why: (f) => (missing(f).includes('HttpOnly') ? t('Scripts on the page can read the session cookie. ', '화면의 스크립트가 세션 쿠키를 읽을 수 있습니다. ') : '')
      + (missing(f).includes('Secure') ? t('The cookie can travel over plain HTTP. ', '쿠키가 암호화되지 않은 HTTP 로도 나갈 수 있습니다. ') : '')
      + t(`Seen in ${responses(f)}.`, `응답 ${f.records.length}개에서 보았습니다.`) },
  cors: { group: 'config', kind: 'CORS', title: () => t('Credentials allowed for echoed Origin', '되돌려 준 Origin 에 자격 증명 허용'),
    why: () => t('The response repeats the request Origin and allows credentials. Send it again with another Origin to see whether any origin is accepted.',
      '응답이 요청의 Origin 을 그대로 되돌려 주면서 자격 증명을 허용합니다. 다른 Origin 으로 다시 보내, 아무 출처나 받아 주는지 확인하세요.') },
  cache: { group: 'config', kind: 'CACHE', title: () => t('Sensitive response may be cached', '민감한 응답이 캐시될 수 있음'),
    why: (f) => {
      const where = listed([...new Set(f.infos.map((i) => i.template))], 3);
      return t(`Responses with personal values or secrets carry neither no-store nor private. Endpoints: ${where}.`, `개인정보나 비밀 값이 든 응답에 no-store 도 private 도 없습니다. 주소: ${where}.`);
    } },
  'header-internal': { group: 'config', kind: 'LEAK', title: () => t('Internal address in header', '헤더에 든 내부 주소'),
    why: (f) => {
      const what = listed([...new Set(f.values.map((v) => v[1]))]);
      return t(`A response header carries ${what}.`, `응답 헤더에 ${what} 이(가) 있습니다.`);
    } },
  version: { group: 'config', kind: 'VERSION', title: () => t('Server version in header', '헤더의 서버 버전'),
    why: (f) => {
      const what = listed([...new Set(f.values.map((v) => v[1]))], 3);
      return t(`${what}. Responses from this host carry the same header, so it is listed once.`, `${what}. 이 호스트의 응답마다 같은 헤더가 실리므로 한 번만 적습니다.`);
    } },

  id: { group: 'testing', kind: 'ID', title: () => t('Sequential identifier', '차례로 매긴 식별자'),
    why: (f) => {
      const seen = listed([...new Set(f.values.map((v) => v[1]))]);
      const where = listed([...new Set(f.values.map((v) => (v[0] === 'path' ? t('the path', '경로') : v[0])))]);
      return t(`Seen ${seen} — small numbers in ${where}. Ask for a number you were not given.`, `${where} 에 작은 수(${seen})가 쓰입니다. 받은 적 없는 번호로 요청해 보세요.`);
    } },
  trust: { group: 'testing', kind: 'ROLE', title: () => t('Role-like field in request', '요청에 든 권한 꼴의 칸'),
    why: (f) => {
      const names = listed([...new Set(f.values.map((v) => v[0]))]);
      return t(`The browser sends ${names} itself. Change it in Replay and see whether the server decides on its own.`, `브라우저가 ${names} 을(를) 직접 보냅니다. Replay 에서 값을 바꿔, 서버가 스스로 판단하는지 확인하세요.`);
    } },
  param: { group: 'testing', kind: 'PARAM', title: () => t('Parameter worth tampering', '바꿔 볼 만한 파라미터'),
    why: (f) => {
      const names = listed([...new Set(f.values.map((v) => v[0]))]);
      return t(`${names}: names that often reach a query, a file path, a URL fetch or a command on the server.`, `${names}: 서버에서 쿼리, 파일 경로, URL 호출, 명령으로 이어지기 쉬운 이름입니다.`);
    } },
  csrf: { group: 'testing', kind: 'CSRF', title: () => t('Write request without CSRF token', 'CSRF 토큰 없는 쓰기 요청'),
    why: () => t('A write request authenticated by a cookie with no CSRF token in its fields or headers. SameSite cookies or a custom header may still protect it.',
      '쿠키로 인증되는 쓰기 요청인데 칸에도 헤더에도 CSRF 토큰이 없습니다. SameSite 쿠키나 별도 헤더로 막고 있을 수는 있습니다.') },
  'session-url': { group: 'testing', kind: 'SESSION', title: () => t('Session token in URL', 'URL 에 든 세션 토큰'),
    why: () => t('A session or token value travels in the URL, where it ends up in server logs, Referer headers and browser history.',
      '세션이나 토큰 값이 URL 에 실려 다닙니다. URL 은 서버 로그, Referer 헤더, 브라우저 방문 기록에 남습니다.') },
};

export const GROUPS = [
  { id: 'exposed', title: () => t('Exposed in responses', '응답에 드러난 것'), hint: () => t('values that came back in a response', '응답에 실려 온 값') },
  { id: 'config', title: () => t('Headers & cookies', '헤더·쿠키'), hint: () => t('server settings', '서버 설정') },
  { id: 'testing', title: () => t('Worth testing', '시험해 볼 것'), hint: () => t('request-side hints, not proof', '요청에서 본 단서(증거는 아님)') },
  { id: 'custom', title: () => t('My rules', '내 규칙'), hint: () => t('matched by a rule you wrote', '직접 적은 규칙으로 잡은 것') },
];

// 값의 꼴: 글에서 개인정보·비밀값·토큰·내부 정보처럼 생긴 범위를 정규식과 검증식으로 찾는다.
// 여기서는 겹침을 정리하지 않은 후보를 낸다. 정리는 detect.js 가 한다. 순수.
// 무늬와 거르는 조건은 apix 의 detect.py 가 실제 대상에서 다듬은 것이다.
import { WORDS } from '../lib/words.js';

export const GROUPS = {
  rrn: 'pii', card: 'pii', phone: 'pii', email: 'pii', name: 'pii', address: 'pii', birth: 'pii',
  password: 'secret', password_hash: 'secret', secret: 'secret', cloud_key: 'secret', private_key: 'secret',
  jwt: 'token', token: 'token',
  private_ip: 'internal', internal_host: 'internal', server_path: 'internal', stack_trace: 'internal',
};
// 값의 꼴끼리 같은 범위를 다투면 앞에 있는 종류가 이긴다. 키 이름으로 잡은 것은 그 뒤다.
export const SHAPE_ORDER = ['rrn', 'card', 'phone', 'email', 'password_hash', 'jwt', 'cloud_key', 'private_key',
  'private_ip', 'internal_host', 'server_path', 'stack_trace'];
const SHAPE_MAX = 80;           // 값 전체의 꼴을 볼 때 받는 길이. 개인정보 값은 이보다 짧다

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// (?<!\d\.) 는 소수 자리(0.0101234…)를 번호로 잡지 않기 위한 것이다.
const RRN = /(?<!\d)(?<!\d\.)(\d\d)(\d\d)(\d\d)(-?)([1-8]\d{6})(?!\d)/g;
const CARD_SEP = /(?<![\d-])\d{4}([- ])\d{4}\1\d{4}\1\d{1,4}(?![\d-])/g;
const CARD_RAW = /(?<!\d)(?<!\d\.)[234569]\d{12,15}(?!\d)/g;
const DATED = /^20\d\d(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])/;       // 날짜(YYYYMMDD)로 시작한다
const MOBILE = /(?<![\d-])(?<!\d\.)01[016789][- .]?\d{3,4}[- .]?\d{4}(?![\d-])/g;
const LANDLINE = /(?<![\d-])(?<!\d\.)(?:02|0[3-6][1-5]|070)-\d{3,4}-\d{4}(?![\d-])/g;
const EMAIL = /[A-Za-z0-9][A-Za-z0-9._%+-]{0,63}@(?:[A-Za-z0-9-]+\.)+([A-Za-z]{2,24})(?![A-Za-z0-9-])/g;
// 이메일의 끝이 최상위 도메인이 아니라 파일 확장자인 것(logo@2x.png). apix 와 예전 Detection 의 목록을 합쳤다
const NOT_EMAIL_TLD = new Set(('png jpg jpeg gif svg webp ico bmp tiff tif avif pdf doc docx xls xlsx ppt pptx txt rtf csv '
  + 'wav avi mov webm mkv ogg flac aac zip rar tar gz tgz css scss sass less js mjs jsx ts tsx vue map html htm jsp php '
  + 'json xml yaml yml env lock woff ttf eot otf').split(' '));
const PWHASH = new RegExp([
  String.raw`\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}`,
  String.raw`\$argon2(?:id|i|d)\$[A-Za-z0-9+/=$,.-]{16,}`,
  String.raw`pbkdf2_sha(?:1|256|512)\$\d+\$[A-Za-z0-9+/=.$-]{8,}`,
].join('|'), 'g');
// 퍼센트 인코딩 바로 뒤(token%3DeyJ…)에서도 시작할 수 있다. 예전 Detection 의 조건이다
export const JWT = /(?:(?<![A-Za-z0-9_-])|(?<=%[0-9A-Fa-f]{2}))eyJ[A-Za-z0-9_-]{4,}\.eyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]*/g;
// AWS 키, Google API 키, GitHub 토큰(예전 Detection 에서 옮김)
const CLOUD_KEY = /(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])|AIza[0-9A-Za-z_-]{35}|(?<![A-Za-z0-9])gh[pos]_[A-Za-z0-9]{36,}/g;
// 끝 표시를 찾는 거리에 상한을 둔다. 시작 표시만 잔뜩 든 글에서 시간이 제곱으로 늘지 않게 한다
const PRIVATE_KEY = /-----BEGIN ((?:[A-Z0-9]+ )*)PRIVATE KEY-----(?:[\s\S]{0,10000}?-----END \1PRIVATE KEY-----)?/g;
const PRIVATE_IP = /(?<![\d.])(?:10\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])|192\.168)\.\d{1,3}\.\d{1,3}(?!\d|\.\d)/g;
// 경로에는 한글 이름도 온다. \w 대신 글자·숫자의 유니코드 묶음을 쓴다
const SERVER_PATH = /(?<![\p{L}\p{N}_./-])\/(home|usr|var|opt|etc|srv|WEB-INF)((?:\/[\p{L}\p{N}_.@+-]+)+)/gu;
const WIN_PATH = /(?<![A-Za-z0-9])[A-Za-z]:\\{1,2}(?:[\p{L}\p{N}_.$-]+\\{1,2})+[\p{L}\p{N}_.$-]+/gu;
const URL_ATTR = /(?:href|src|action|url)\s*[=(]\s*["']?$/i;
const INTERNAL_HOST = new RegExp(
  String.raw`(?<![A-Za-z0-9._-])(?:[A-Za-z0-9][A-Za-z0-9-]{0,62}\.)+(?:` + WORDS.internal_tlds.map(esc).join('|')
  + String.raw`)(?![A-Za-z0-9_(-]|\.[A-Za-z0-9])`, 'g');
const HOST_CONTEXT = new Set(['"', "'", '`', '/', '@']);
const HOSTISH = /[0-9-]/;
const STACK = new RegExp([
  ...WORDS.stack_words.map(esc),
  // Java: at com.example.Foo.bar(Foo.java:42)
  String.raw`\bat\s+[\w$]+(?:\.[\w$<>]+)+\((?:[\w$]+\.(?:java|kt|scala|groovy):\d+|Native Method|Unknown Source)\)`,
  // Node: at Object.<anonymous> (/srv/app/server.js:10:5), at async /srv/app/server.js:10:5
  String.raw`\bat (?:async )?(?:[^\n()]{1,200} \()?(?:\/|[A-Za-z]:\\|node:|file:\/\/)[^\s()]{1,300}:\d+:\d+\)?`,
  String.raw`Apache Tomcat/\d+\.\d+\.\d+`,
].join('|'), 'g');
const PRIORITY = Object.fromEntries(SHAPE_ORDER.map((kind, i) => [kind, i]));

export function luhn(text) {
  let total = 0;
  let i = 0;
  for (let p = text.length - 1; p >= 0; p--) {
    const d = text.charCodeAt(p) - 48;
    if (d < 0 || d > 9) continue;
    total += i % 2 === 0 ? d : (d > 4 ? d * 2 - 9 : d * 2);
    i++;
  }
  return total % 10 === 0;
}

// 날짜가 맞아야 한다. 붙여 쓴 꼴은 검증식도 맞아야 한다(붙임표가 있으면 꼴만으로 충분하다).
// 날짜는 뒷자리 첫 숫자가 말하는 세기로 본다(1·2·5·6 은 1900년대, 3·4·7·8 은 2000년대). 없는 날짜와 아직 오지 않은 날짜는 아니다.
export function rrnOk(month, day, digits, hyphen, now = new Date()) {
  if (!(+month >= 1 && +month <= 12 && +day >= 1 && +day <= 31)) return false;
  const year = ('3478'.includes(digits[6]) ? 2000 : 1900) + +digits.slice(0, 2);
  const born = new Date(year, +month - 1, +day);
  if (born.getMonth() !== +month - 1 || born > now) return false;
  if (hyphen) return true;
  const weights = [2, 3, 4, 5, 6, 7, 8, 9, 2, 3, 4, 5];
  let total = 0;
  for (let i = 0; i < 12; i++) total += (digits.charCodeAt(i) - 48) * weights[i];
  return (11 - (total % 11)) % 10 === digits.charCodeAt(12) - 48;
}

const LETTER = /^[A-Za-z]$/;
const DIGITS = /^\d+$/;
// 붙여 쓴 숫자 줄의 앞뒤가 모두 영문자다. 16진수로 적은 키·해시 같은 긴 값의 한가운데이고, 번호가 아니다.
function midToken(text, start, end) {
  return LETTER.test(text[start - 1] || '') && LETTER.test(text[end] || '') && DIGITS.test(text.slice(start, end));
}

// 붙여 쓴 숫자 줄이 영문자나 밑줄에 바로 붙어 있다. 더 긴 이름의 일부이고(시각으로 지은 파일 이름 1303194750906_1), 번호가 아니다.
const JOINED = /^[A-Za-z_]$/;
function glued(text, start, end) {
  return JOINED.test(text[start - 1] || '') || JOINED.test(text[end] || '');
}

// 글에서 값의 꼴을 찾아 [[우선순위, Detection], …] 으로 준다. 겹침은 정리하지 않는다.
export function findShapes(text) {
  const out = [];
  const add = (kind, start, end) => out.push([PRIORITY[kind],
    { kind, group: GROUPS[kind], start, end, value: text.slice(start, end), key: null, enc: '' }]);
  const span = (m) => [m.index, m.index + m[0].length];

  for (const m of text.matchAll(RRN)) {
    const [start, end] = span(m);
    if (rrnOk(m[2], m[3], m[0].replace('-', ''), !!m[4]) && !(m[4] ? false : glued(text, start, end))) add('rrn', start, end);
  }
  for (const m of text.matchAll(CARD_SEP)) {
    if (luhn(m[0])) add('card', ...span(m));
  }
  for (const m of text.matchAll(CARD_RAW)) {
    // 날짜로 시작하는 숫자는 뺀다. 날짜·시각이거나 날짜에 순번을 붙인 번호(기사, 접수)다.
    // 주요 카드사의 번호는 20으로 시작하지 않는다(2로 시작하는 것은 22~27)
    const [start, end] = span(m);
    if (!DATED.test(m[0]) && luhn(m[0]) && !midToken(text, start, end)) add('card', start, end);
  }
  for (const re of [MOBILE, LANDLINE]) {
    for (const m of text.matchAll(re)) {
      const [start, end] = span(m);
      if (!midToken(text, start, end)) add('phone', start, end);
    }
  }
  for (const m of text.matchAll(EMAIL)) {
    if (!NOT_EMAIL_TLD.has(m[1].toLowerCase())) add('email', ...span(m));
  }
  for (const [kind, re] of [['password_hash', PWHASH], ['jwt', JWT], ['cloud_key', CLOUD_KEY],
    ['private_key', PRIVATE_KEY], ['server_path', WIN_PATH], ['stack_trace', STACK]]) {
    for (const m of text.matchAll(re)) add(kind, ...span(m));
  }
  for (const m of text.matchAll(INTERNAL_HOST)) {
    // 스크립트의 속성 접근(this.local)과 가르려고 문맥을 본다.
    // 따옴표·주소 안이거나, 조각에 숫자나 붙임표가 있어야 호스트로 본다.
    if (HOST_CONTEXT.has(text[m.index - 1]) || HOSTISH.test(m[0])) add('internal_host', ...span(m));
  }
  for (const m of text.matchAll(PRIVATE_IP)) {
    if (m[0].split('.').every((o) => +o <= 255)) add('private_ip', ...span(m));
  }
  for (const m of text.matchAll(SERVER_PATH)) {
    const depth = 1 + m[2].split('/').length - 1;
    if (depth < (m[1] === 'etc' || m[1] === 'WEB-INF' ? 2 : 3)) continue;        // /home/main.do 같은 사이트 주소
    if (URL_ATTR.test(text.slice(Math.max(0, m.index - 12), m.index))) continue;  // href="/etc/designs/…"
    add('server_path', ...span(m));
  }
  return out;
}

// 값 전체가 개인정보 값의 꼴인지 본다. 인코딩을 푼 값에 쓴다.
export function fullShape(value) {
  if (value.length > SHAPE_MAX) return null;
  const found = findShapes(value).sort((a, b) => a[0] - b[0]);
  for (const [, d] of found) {
    if (d.group === 'pii' && d.start === 0 && d.end === value.length) return d.kind;
  }
  return null;
}

// 사설 IP와 내부 호스트 이름을 문맥 조건 없이 찾는다. 헤더 값처럼 스크립트가 아닌 짧은 글에 쓴다.
export function internalAddresses(text) {
  const ips = [...text.matchAll(PRIVATE_IP)].map((m) => m[0]).filter((ip) => ip.split('.').every((o) => +o <= 255));
  return [...ips, ...[...text.matchAll(INTERNAL_HOST)].map((m) => m[0])];
}

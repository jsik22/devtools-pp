// 화면 대조: 응답에 든 값을, 그 응답 뒤에 사람이 본 화면 글과 견준다. 순수.
// "화면에 보였다"는 넓게 잡는다(이 탭에서 읽은 화면 글 어디에든). "화면에 없다"는 말을 덜 틀리게 하려는 것이다.
// 가린 조각은 좁게 본다(그 응답 뒤에 그 화면을 처음 읽은 글에서만). apix 의 compare.py 에서 신원 갈래를 뺀 것이다.
import { bare, isId } from '../lib/url.js';
import { keyMatches } from '../lib/words.js';
import { unescapeHtml } from './pairs.js';
import { t } from '../lib/lang.js';

const KEEP = 300;       // 두는 화면 글의 수. 넘으면 오래된 것부터 버린다
const DEPTH = 64;       // JSON 을 걷는 깊이
const SAMPLE = 5;       // 키 경로 하나에서 견주는 값의 수
const SPACES = /\s+/g;
const TAG = /<[^<>]*>/g;
const NOT_DIGIT = /\D+/g;
const LETTER = /\p{L}/u;
const ALNUM = /[\p{L}\p{N}]/u;
const DATE = /^((?:19|20)\d\d)(?:-(\d\d)-(\d\d)(?:[t ].*)?|(\d\d)(\d\d)(?:\d{4}|\d{6})?)$/;
const MASKS = '*●•○';                                 // NFKC 로 고르면 `＊` 는 `*` 가 된다
const X_MASKED = /^[0-9xX().-]+$/;                    // 숫자·구분자·x 만으로 된 조각에서는 x 도 가림 글자다
const RUN = /[0-9A-Za-z@._+\-()*●•○]+/g;             // 가린 글 조각이 될 수 있는 글자가 이어진 묶음
const SEPARATORS = '-. ()';
const LEAD = { phone: 3, card: 6 };                   // 값이 달라도 같기 쉬운 앞자리: 010·통신사 번호, 카드 발급사 번호
const UNFITTED = new Set(['name', 'birth']);          // 남은 글자로는 누구의 값인지 가릴 수 없는 종류
const ODDS = 10000;                                   // 다른 값인데 남은 글자 넷이 같을 확률의 역수
const SCRIPT = /<script\b[^>]*>([\s\S]*?)(?:<\/script\s*>|$)/gi;
const OPEN_TAG = /<[a-zA-Z][^<>]*>/g;
const HIDDEN_TYPE = /\btype\s*=\s*["']?hidden\b/i;
const DATA_ATTR = /\bdata-[\w.:-]*\s*=\s*("[^"]*"|'[^']*'|[^\s"'<>]+)/gi;
const PII = new Set(['rrn', 'card', 'phone', 'email', 'name', 'address', 'birth']);

// 견줄 꼴. NFKC 로 고르고 소문자로 바꾸고 공백 묶음을 한 칸으로 줄인다.
function norm(text) {
  return text.normalize('NFKC').toLowerCase().replace(SPACES, ' ').trim();
}

// 값을 찾을 꼴로 바꾼다: [고른 글, 숫자만 남긴 꼴 또는 '', 날짜로 본 숫자 꼴들]. 견줄 수 없는 값이면 null.
function forms(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    const text = String(value);
    const digits = text.replace(NOT_DIGIT, '');
    return digits.length >= 4 ? [text, digits, []] : null;       // 1234567 은 화면에 1,234,567 로 그려진다
  }
  if (typeof value !== 'string') return null;
  const text = norm(unescapeHtml(value.replace(TAG, ' ')));
  if (text.length < 3) return null;
  const digits = text.replace(NOT_DIGIT, '');
  const dates = [];
  const m = DATE.exec(text);
  if (m) {
    const year = m[1];
    const month = m[2] || m[4];
    const day = m[3] || m[5];
    if (month >= '01' && month <= '12' && day >= '01' && day <= '31') dates.push(year.slice(2) + month + day, `${year}${+month}${+day}`);   // 25.03.07, 2025. 3. 7.
  }
  return [text, digits.length >= 6 && !LETTER.test(text) ? digits : '', dates];
}

// 찾을 글 하나. 글에 없는 값을 다 훑지 않고 걸러 내려고, 이어진 k 글자마다 지문을 적어 둔다.
function hay(text, k, slots) {
  const mask = slots - 1;                             // slots 는 2의 거듭제곱이다
  const marks = new Uint8Array(slots);
  const gram = (s, i) => {
    let h = 0;
    for (let j = 0; j < k; j++) h = (Math.imul(h, 31) + s.charCodeAt(i + j)) | 0;
    return h & mask;
  };
  for (let i = 0; i + k <= text.length; i++) marks[gram(text, i)] = 1;
  return (needle) => {
    for (let i = 0; i + k <= needle.length; i++) if (!marks[gram(needle, i)]) return false;     // 그 값의 한 토막이 글에 없다
    return text.includes(needle);
  };
}

// 가리지 않은 글 조각들. 가림 묶음에서 끊는다(`ki***@a.kr` → ['ki', '@a.kr']).
function partsOf(cells) {
  const parts = [''];
  let masked = false;
  for (const [ch, m] of cells) {
    if (!m) parts[parts.length - 1] += ch;
    else if (!masked) parts.push('');
    masked = m;
  }
  return parts;
}

// 가림 묶음을 "한 글자 이상"으로 보고, 가리지 않은 조각들이 text 에 차례로 맞는가(앞뒤 조각은 앞뒤 끝에).
function looseFit(parts, text) {
  const last = parts[parts.length - 1];
  if (!text.startsWith(parts[0]) || !text.endsWith(last)) return false;
  let at = parts[0].length;
  for (const part of parts.slice(1, -1)) {
    at = text.indexOf(part, at + 1);
    if (at < 0) return false;
    at += part.length;
  }
  return at < text.length - last.length;
}

// 화면에 가려서 그린 글 조각 하나.
function makeMask(shown) {
  const marks = MASKS + (X_MASKED.test(shown) ? 'x' : '');
  const cells = Array.from(shown.toLowerCase(), (ch) => [ch, marks.includes(ch)]);       // [글자, 가림 글자인가]
  const plain = cells.filter(([ch, m]) => m || !SEPARATORS.includes(ch));
  const shapes = [cells, plain].map((form) => [form, partsOf(form)]);                    // 그대로, 그리고 구분자를 뺀 꼴
  const keptMemo = {};
  // 그 종류의 값을 서로 가르는 남은 글자의 수. 전화번호는 앞 세 자리를, 카드번호는 앞 여섯 자리를 빼고 센다.
  // 이메일은 `@` 앞만 센다(`@` 가 가려졌으면 첫 가림 앞만).
  const kept = (kind) => {
    if (!(kind in keptMemo)) {
      let of = plain;
      if (kind === 'email') {
        let at = of.findIndex(([ch, m]) => ch === '@' && !m);
        if (at < 0) at = of.findIndex(([, m]) => m);
        of = of.slice(0, at < 0 ? of.length : at);
      }
      keptMemo[kind] = of.slice(LEAD[kind] || 0).filter(([ch, m]) => !m && ALNUM.test(ch)).length;
    }
    return keptMemo[kind];
  };
  // 이 조각이 그 종류의 값을 가린 것으로 보이는가. 남은 글자가 너무 적으면 아니라고 한다.
  const fits = (kind, texts) => {
    const left = kept(kind);
    if (left < 4) return false;
    return shapes.some(([form, parts], i) => {
      const text = texts[i];
      if (form.length === text.length && form.every(([ch, m], j) => m || ch === text[j])) return true;   // 길이가 같고 가리지 않은 자리가 모두 같다
      return left >= 5 && ALNUM.test(parts[0]) && looseFit(parts, text.join(''));                        // 길이는 달라도 앞뒤 글이 맞는다
    });
  };
  return { shown, kept, fits };
}

// 화면 글에서 가려서 그린 조각들. 영문·숫자·구분자·가림 글자가 이어진 묶음 가운데 가림 글자가 둘 이상 든 것이다.
// 공백으로 끊지 않는 것은 `010-****-5678로`, `연락처:010-****-5678` 처럼 다른 글에 붙여 그리는 화면 때문이다.
function masksIn(text) {
  const out = [];
  for (let piece of text.normalize('NFKC').match(RUN) || []) {
    piece = piece.replace(/^[-.()]+|[-.()]+$/g, '');
    const marks = MASKS + (X_MASKED.test(piece) ? 'xX' : '');
    let count = 0;
    for (const ch of piece) if (marks.includes(ch)) count++;
    if (count >= 2) out.push(makeMask(piece));
  }
  return out;
}

// 가린 조각들 가운데 그 종류의 그 값을 가린 것으로 보이는 조각의 꼴(`010-****-5678`). 없으면 null.
export function fitting(masks, kind, value) {
  if (UNFITTED.has(kind)) return null;
  const whole = Array.from(String(value).normalize('NFKC').trim().toLowerCase());
  const texts = [whole, whole.filter((ch) => !SEPARATORS.includes(ch))];
  for (const mask of masks) if (mask.fits(kind, texts)) return mask.shown;
  return null;
}

// 화면에 없는 값 values 개 가운데 fitted 개가 가린 조각 masks 개의 어느 것과 맞은 것이 우연으로도 있을 만한 일인가.
// 서로 다른 값인데 남은 글자가 같을 확률을 만 분의 일로 잡는다. 그런 짝이 fitted 개 이상 생길 확률이 천 분의 일을 넘으면
// 있을 만한 일로 본다(푸아송 분포의 꼬리를 위에서 막는 값).
function byChance(values, fitted, masks) {
  const mean = values * masks / ODDS;
  if (mean >= fitted) return true;
  if (mean <= 0) return false;
  let logFactorial = 0;
  for (let i = 2; i <= fitted; i++) logFactorial += Math.log(i);
  return Math.exp(fitted * Math.log(mean) - mean - logFactorial) / (1 - mean / (fitted + 1)) > 0.001;
}

// 읽어 둔 화면 글. add 로 넣고, shows 와 masks 로 찾는다.
export function createScreens() {
  let entries = [];               // { page, text, norm, times(오름차순) }. 처음 읽은 차례다
  let lookup = null;              // [화면 글에서 찾는 함수, 숫자만 남긴 글에서 찾는 함수]. 처음 찾을 때 만든다
  const memo = new Map();         // 값의 꼴 → 보였는가
  const maskMemo = new Map();     // 화면 글 → 가려서 그린 조각들

  // 그 기록이 나간 화면을 그 기록 뒤에 읽은 글들. 글마다 [그 뒤에 처음 읽은 때, 글]이다.
  function after(record) {
    if (!record || typeof record.page !== 'string' || !record.page || !record.status) return [];
    const page = bare(record.page);
    const out = [];
    for (const e of entries) {
      if (e.page !== page) continue;
      const time = e.times.find((t) => t >= record.id);
      if (time !== undefined) out.push([time, e.text]);
    }
    return out;
  }

  return {
    // url 의 화면에서 text 를 읽었다. afterId 는 그때까지 받은 마지막 기록의 번호다.
    add({ url, text, afterId }) {
      if (typeof url !== 'string' || typeof text !== 'string' || !text.trim() || !Number.isFinite(afterId)) return;
      const page = bare(url);
      const again = entries.find((e) => e.page === page && e.text === text);
      if (again) {
        if (!again.times.includes(afterId)) { again.times.push(afterId); again.times.sort((a, b) => a - b); }
        return;
      }
      entries.push({ page, text, norm: norm(text), times: [afterId] });
      if (entries.length > KEEP) {
        const dropped = entries.slice(0, entries.length - KEEP);
        entries = entries.slice(-KEEP);
        for (const e of dropped) if (!entries.some((x) => x.text === e.text)) maskMemo.delete(e.text);
      }
      lookup = null;
      memo.clear();
    },
    get size() { return entries.length; },
    // 견줄 수 있는 기록인가. 답을 받았고, 그 화면을 그 답 뒤에 읽은 글이 있어야 한다.
    comparable(record) {
      return after(record).length > 0;
    },
    // 그 기록의 답 뒤에 그 화면을 처음 읽은 글에 가려서 그려져 있는 조각들. 같은 꼴은 하나로 친다.
    // 더 나중에 읽은 글은 보지 않는다. 주소가 같아도 다른 자료를 그린 화면일 수 있다(해시로 화면을 바꾸는 앱).
    masks(record) {
      const read = after(record);
      const first = Math.min(...read.map(([time]) => time));
      const found = new Map();
      for (const [time, text] of read) {
        if (time !== first) continue;
        if (!maskMemo.has(text)) maskMemo.set(text, masksIn(text));
        for (const mask of maskMemo.get(text)) if (!found.has(mask.shown)) found.set(mask.shown, mask);
      }
      return [...found.values()];
    },
    // 읽은 화면 어디에든 그 값이 있었는가. 견줄 수 없는 값(너무 짧은 글, 불리언 등)이면 null.
    shows(value) {
      const f = forms(value);
      if (f === null) return null;
      const key = `${f[0]}\u0000${f[1]}\u0000${f[2].join(' ')}`;
      if (!memo.has(key)) {
        if (!lookup) {
          const texts = [...new Set(entries.map((e) => e.norm))];
          lookup = [hay(texts.join('\n'), 3, 1 << 22), hay(texts.map((t) => t.replace(NOT_DIGIT, '')).join('\n'), 6, 1 << 20)];
        }
        const [inText, inDigits] = lookup;
        // 긴 글은 앞 스무 자만 본다(화면이 잘라 그린다)
        memo.set(key, inText(f[0].slice(0, 20)) || (!!f[1] && inDigits(f[1])) || f[2].some((d) => inDigits(d)));
      }
      return memo.get(key);
    },
  };
}

// JSON 을 걸어 [키 경로, 끝값]을 준다. 배열은 `[]` 로, 식별자 꼴의 키는 `{id}` 로 적는다(data.list[].name, users.{id}.role).
// 너무 깊은 곳은 가지 않는다.
export function* fields(doc, path = '', depth = 0) {
  if (Array.isArray(doc)) {
    if (depth < DEPTH) for (const value of doc) yield* fields(value, `${path}[]`, depth + 1);
  } else if (doc !== null && typeof doc === 'object') {
    if (depth >= DEPTH) return;
    for (const [raw, value] of Object.entries(doc)) {
      const key = isId(raw) ? '{id}' : raw;           // 식별자로 키를 단 맵은 식별자마다 다른 칸이 아니다
      yield* fields(value, path ? `${path}.${key}` : key, depth + 1);
    }
  } else {
    yield [path, doc];
  }
}

// 정렬된 범위들 가운데 at 보다 앞에서 시작한 마지막 범위의 번호. 없으면 -1.
function lastBefore(starts, at) {
  let lo = 0;
  let hi = starts.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (starts[mid] <= at) lo = mid + 1; else hi = mid;
  }
  return lo - 1;
}

// HTML 에서 화면에 그려지지 않는 자리: <script> 의 안, type=hidden 인 태그, data-… 속성의 값.
export function hiddenSpans(html) {
  const scripts = [];
  for (const m of html.matchAll(SCRIPT)) {
    if (m[1]) { const start = m.index + m[0].indexOf('>') + 1; scripts.push([start, start + m[1].length]); }
  }
  const starts = scripts.map(([a]) => a);
  const spans = [...scripts];
  for (const m of html.matchAll(OPEN_TAG)) {
    const i = lastBefore(starts, m.index);
    if (i >= 0 && m.index < scripts[i][1]) continue;  // 스크립트 안에 적힌 태그 꼴의 글이다
    if (HIDDEN_TYPE.test(m[0])) spans.push([m.index, m.index + m[0].length]);
    else for (const a of m[0].matchAll(DATA_ATTR)) { const end = m.index + a.index + a[0].length; spans.push([end - a[1].length, end]); }
  }
  return spans.sort((a, b) => a[0] - b[0]);
}

// 본문이 JSON 객체나 배열이면 풀어서 준다. 아니거나, 깨졌거나, 너무 깊으면 undefined.
function parseJson(text) {
  const head = text.trimStart()[0];
  if (head !== '{' && head !== '[') return undefined;
  try { return JSON.parse(text); } catch { return undefined; }
}

// JSON 에서 값이 처음 나온 키 경로를 찾아 주는 함수. 값이 더 긴 글 안에 들어 있어도 찾는다.
function finder(doc) {
  const exact = new Map();
  const paths = [];
  const ends = [];
  const parts = [];
  let size = 0;
  for (const [path, leaf] of fields(doc)) {
    if (typeof leaf !== 'string' || !leaf) continue;
    if (!exact.has(leaf)) exact.set(leaf, path);
    paths.push(path);
    parts.push(leaf);
    size += leaf.length + 1;
    ends.push(size);
  }
  const joined = parts.join('\n');
  return (value) => {
    if (exact.has(value)) return exact.get(value);
    const at = joined.indexOf(value);
    return at >= 0 ? paths[lastBefore(ends, at) + 1] : '';
  };
}

// 견줄 수 있는 기록 한 건을 본다. pii 는 그 응답에서 찾은 개인정보 탐지값이다. 그 기록 뒤에 그 화면을 읽은 글이 없으면 null.
// 본문이 JSON 이면(미디어 타입이 html 이어도) 칸마다 본다. 권한·내부용 이름의 칸은 값이 짧아 견줄 수 없어도 화면에
// 보인 적이 없는 것으로 친다(named). HTML 이면 화면에 그려지지 않는 자리에 든 탐지값만 본다(그려진 글은 화면에 있다).
// 화면에 없는 값이 가린 조각과 맞으면 masked 에, 아니면 unseen 에 넣는다. 맞은 수가 우연으로도 있을 만하면 그 종류는 모두 unseen 이다.
export function examine(record, pii, screens) {
  if (!screens.comparable(record)) return null;
  const out = { masked: [], unseen: [], seen: [], named: [] };
  const text = typeof record.body === 'string' ? record.body : '';
  let dets = pii || [];
  let find = null;
  const doc = parseJson(text);
  if (doc !== undefined) {
    find = finder(doc);
    const paths = new Map();    // 키 경로 → 화면에 보였는가. 값은 있는데 견줄 수 있는 꼴이 하나도 없으면 null
    const tried = new Map();
    for (const [path, leaf] of fields(doc)) {
      if (paths.get(path) || (tried.get(path) || 0) >= SAMPLE) continue;
      const seen = screens.shows(leaf);
      if (seen !== null) {
        tried.set(path, (tried.get(path) || 0) + 1);
        paths.set(path, seen);
      } else if (leaf !== null && leaf !== '' && !paths.has(path)) {
        paths.set(path, null);
      }
    }
    for (const [path, seen] of paths) if (!seen && keyMatches('internal_keys', path.split('.').pop())) out.named.push(path);
  } else if (String(record.mime || '').includes('html') && dets.length) {
    const spans = hiddenSpans(text);
    const starts = spans.map(([a]) => a);
    dets = dets.filter((d) => { const i = lastBefore(starts, d.start); return i >= 0 && d.end <= spans[i][1]; });
  }
  const told = new Set();
  const rows = [];
  const masks = screens.masks(record);
  for (const d of dets) {
    const key = `${d.kind}\u0000${d.value}`;
    if (told.has(key)) continue;
    told.add(key);
    const shown = screens.shows(d.value);
    if (shown) out.seen.push([d.kind, d.value]);
    if (shown !== false) continue;
    rows.push([d.kind, d.value, (find ? find(d.value) : '') || d.key || '', fitting(masks, d.kind, d.value)]);
  }
  // 가린 조각과 맞은 값이 우연으로도 있을 만한 수면 그 종류는 확정하지 않는다(값이 많은 응답, 가린 조각이 많은 화면)
  const chance = new Set();
  for (const kind of new Set(rows.filter((r) => r[3]).map((r) => r[0]))) {
    const mine = rows.filter((r) => r[0] === kind);
    if (byChance(mine.length, mine.filter((r) => r[3]).length, masks.filter((m) => m.kept(kind) >= 4).length)) chance.add(kind);
  }
  for (const [kind, value, name, shown] of rows) {
    if (shown && !chance.has(kind)) out.masked.push([kind, value, name, shown]);
    else out.unseen.push([kind, value, name]);
  }
  return out;
}

// 발견 한 줄에 붙일 대조 결과. outcomes 는 그 발견에 든 기록들의 examine 결과다(견주지 못한 것은 null).
export function tagOf(outcomes, rule) {
  if (!PII.has(rule)) return null;
  let unseen = false;
  let seen = false;
  for (const o of outcomes) {
    if (!o) continue;
    if (o.masked.some((m) => m[0] === rule)) return { text: t('masked on screen', '화면에서는 가려짐'), tone: 'amber' };
    unseen = unseen || o.unseen.some((u) => u[0] === rule);
    seen = seen || o.seen.some((s) => s[0] === rule);
  }
  if (unseen) return { text: t('not on screen', '화면에 없음'), tone: 'red' };
  return seen ? { text: t('on screen', '화면에 있음'), tone: 'gray' } : null;
}

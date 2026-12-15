// 위험 낱말: 누르거나 열면 세션이 끊기거나 무엇이 지워질 수 있는 말(logout, delete, 탈퇴). 순수.
// Crawl 은 이 말이 든 것을 누르지 않고, 이 말이 든 주소는 GET 이어도 쓰기처럼 다룬다.
import { WORDS } from '../lib/words.js';
import { unquote } from '../detect/pairs.js';

const TOKEN = /[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+|[가-힣]+/g;      // camelCase 와 구분 글자에서 끊는다
const WORD = new Set(WORDS.danger_words.word);
const LAST = new Set(WORDS.danger_words.last);
// "해지"는 "따뜻해지는", "친해지기" 같은 말에도 들어 있다. 그런 끝이 붙은 것은 뺀다
const KOREAN = WORDS.danger_words.korean.map((w) => [w, w === '해지' ? /해지(?![는고면며도기서다니네요죠])/ : null]);
// removeClass, removeAttribute 는 화면을 바꾸는 코드다
const REMOVE_OF = new Set(['class', 'attr', 'attribute', 'event', 'listener', 'child']);
const EXT = /\.[A-Za-z0-9]{1,5}$/;

// 글에 든 위험 낱말. 없으면 null. 영문은 낱말이 통째로 같을 때만(undeleted, Delivery 는 아니다), 한글은 들어 있기만 하면 건다.
export function dangerWord(text) {
  const s = String(text ?? '');
  if (!s) return null;
  const packed = s.replace(/\s+/g, '');             // "접속 종료", "회원 탈퇴"
  for (const [word, pattern] of KOREAN) {
    if (pattern ? pattern.test(packed) : packed.includes(word)) return word;
  }
  const tokens = (s.match(TOKEN) || []).map((t) => t.toLowerCase());
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (WORD.has(t) && !(t === 'remove' && REMOVE_OF.has(tokens[i + 1]))) return t;
    if (i + 1 < tokens.length && WORD.has(t + tokens[i + 1])) return t + tokens[i + 1];     // "Log out", "sign-out"
  }
  const last = tokens[tokens.length - 1];
  return LAST.has(last) ? last : null;
}

// 주소에 든 위험 낱말. 퍼센트로 적은 글자는 풀어서 본다.
// 경로의 마디와 쿼리의 이름·값을 따로 본다. 이어 붙여 보면 /blog?offset=1 이 logoff 가 된다.
export function dangerInAddress(pathname, search) {
  for (const seg of String(pathname || '').split('/')) {
    const word = seg ? dangerWord(unquote(seg).replace(EXT, '')) : null;      // exit.do 의 끝 낱말은 exit 다
    if (word) return word;
  }
  for (const pair of String(search || '').replace(/^\?/, '').split('&')) {
    for (const piece of pair.split('=')) {
      const word = piece ? dangerWord(unquote(piece, true)) : null;
      if (word) return word;
    }
  }
  return null;
}

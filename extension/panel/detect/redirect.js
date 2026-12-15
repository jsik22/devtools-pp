// 화면을 열 때 스스로 도는 로그인 이동을 HTML 에서 찾는다. 순수.
// 로그인 단추에 단 처리기(onclick, 이름 있는 함수, 클릭·AJAX 콜백), 세션 만료 타이머, 주석·문자열 안의 글과,
// 서버가 끼워 넣어 화면을 열 때 도는 이동을 가른다. apix 의 rules.py 가 실제 대상에서 다듬은 판정이다.

const LOGIN_REDIRECT = /(?<![\w$])location(?:\.href\s*=(?!=)|\s*=(?!=)|\.(?:replace|assign)\s*\()\s*(?:[\w$.[\]]+(?:\(\))?\s*\+\s*)*["']([^"'\n]*(?:login|LoginUsr|actionLogin)[^"'\n]*)["']/gi;
// HTML 주석 안의 <script> 는 돌지 않는다. 주석과 스크립트 블록을 적힌 차례대로 본다
const BLOCK = /<!--[\s\S]*?(?:-->|$)|<script\b([^>]*)>([\s\S]*?)(?:<\/script\s*>|$)/gi;
const SCRIPT_TYPE = /\btype\s*=\s*["']?([^"'\s>]*)/i;
const JS_TOKEN = /"(?:[^"\\\n]|\\[\s\S])*"|'(?:[^'\\\n]|\\[\s\S])*'|`(?:[^`\\]|\\[\s\S])*`|\/\/[^\n]*|\/\*[\s\S]*?\*\/|<!--[^\n]*|[{}]/g;
const IDENT_TAIL = /[A-Za-z_$][\w$]*$/;
const COND_WORDS = new Set(['if', 'while', 'for', 'switch', 'catch', 'else']);
const PLAIN_WORDS = new Set(['try', 'finally', 'do', 'return']);
const LITERAL_TAIL = ['=', ':', '(', ',', '[', '?', '|', '&'];       // 뒤에 오는 { 는 객체 리터럴이다
const ON_LOAD = ['$(', 'jQuery(', '$(document).ready(', 'jQuery(document).ready(', '$(window).load(', 'onload=',
  '"DOMContentLoaded",', "'DOMContentLoaded',", '"load",', "'load',"];
const IIFE_TAIL = /(?:^|[^\w$)\]])(?:\(|!|\+|-|~|void)$/;           // (function(){…})(), !function(){…}()
const DELAY = /\s*(?:,\s*([^,)]*?)\s*)?\)/y;                         // setTimeout 의 함수가 닫힌 뒤: `, 1800000)` 또는 `)`
const NUMBERS = /^\d+(?:\.\d+)?(?:\s*\*\s*\d+(?:\.\d+)?)*$/;
const SOON = 3000;      // 이 시간(ms) 안에 도는 타이머는 화면을 열 때 도는 것으로 본다. 더 길면 세션 만료 안내다
// 이동문 앞에 붙어도 되는 것: 창을 가리키는 이름에서 시작한 사슬(window.top., parent.frames['main'].)
const WINDOW = /^(?:(?:window|document|top|parent|self|opener|frames)(?:\.[\w$]+|\[[^\]]*\])*\.)?$/;
const CONTINUES = /(?:\b(?:else|return|do|typeof|void|new)|[|&?:=+\-*/%,(<>!~^[])$/;
const SPACES = /\s+/g;

// <script> 의 type 이 돌아가는 스크립트인가. text/template 같은 것은 브라우저가 돌리지 않는다.
function isJs(attrs) {
  const m = SCRIPT_TYPE.exec(attrs);
  const kind = m ? m[1].toLowerCase() : '';
  return !kind || kind === 'module' || kind.includes('javascript') || kind.includes('ecmascript');
}

// 문자열 안과 주석을 같은 길이의 공백으로 바꾼다. 따옴표와 그 밖의 글자는 제자리에 남는다.
function blank(code) {
  return code.replace(JS_TOKEN, (token) => {
    if (token === '{' || token === '}') return token;
    if (token[0] === '"' || token[0] === "'" || token[0] === '`') return token[0] + ' '.repeat(token.length - 2) + token[token.length - 1];
    return ' '.repeat(token.length);
  });
}

// `)` 로 끝나는 글에서 그 짝인 `(` 의 자리. 못 찾으면 -1.
function parenStart(text) {
  let depth = 0;
  for (let i = text.length - 1; i >= 0; i--) {
    if (text[i] === ')') depth++;
    else if (text[i] === '(' && --depth === 0) return i;
  }
  return -1;
}

// 이름 없는 함수 앞의 글을 보고 그 함수가 언제 도는지 본다: on_load(화면을 열 때), timer(setTimeout), other.
function wrapper(before) {
  const tail = before.slice(-80).replace(SPACES, '');
  if (tail.endsWith('setTimeout(')) return 'timer';
  return ON_LOAD.some((w) => tail.endsWith(w)) || IIFE_TAIL.test(tail) ? 'on_load' : 'other';
}

// `{` 를 연 것: on_load, timer, cond(조건·반복), plain(객체·그냥 블록), other.
function opener(code, brace) {
  let head = code.slice(Math.max(0, brace - 300), brace).trimEnd();
  if (head.endsWith('=>')) {
    head = head.slice(0, -2).trimEnd();
    if (head.endsWith(')')) {
      const start = parenStart(head);
      if (start < 0) return 'other';
      head = head.slice(0, start);
    } else {
      head = head.replace(IDENT_TAIL, '');
    }
    return wrapper(head);
  }
  if (!head.endsWith(')')) {
    const m = IDENT_TAIL.exec(head);
    const word = m ? m[0] : '';
    if (word === 'else') return 'cond';
    return !head || PLAIN_WORDS.has(word) || LITERAL_TAIL.some((t) => head.endsWith(t)) ? 'plain' : 'other';
  }
  const start = parenStart(head);
  if (start < 0) return 'other';
  head = head.slice(0, start).trimEnd();
  const m = IDENT_TAIL.exec(head);
  const word = m ? m[0] : '';
  if (COND_WORDS.has(word)) return 'cond';
  if (word === 'function') return wrapper(head.slice(0, m.index));
  return 'other';                                     // function 이름(…) 선언, 메서드
}

// setTimeout 에 넘긴 함수를 지연 시간으로 가른다. 곧 돌면 on_load, 한참 뒤면 other, 읽을 수 없으면 cond.
function timer(clean, close) {
  if (close === undefined) return 'cond';
  DELAY.lastIndex = close + 1;
  const m = DELAY.exec(clean);
  if (!m) return 'cond';
  if (!m[1]) return 'on_load';                        // 지연을 적지 않았다
  if (!NUMBERS.test(m[1])) return 'cond';             // 변수나 식이다. 언제 도는지 알 수 없다
  const delay = m[1].split('*').reduce((n, part) => n * parseFloat(part), 1);
  return delay <= SOON ? 'on_load' : 'other';
}

// 이동문 앞, 같은 문장에 적힌 것: none(없다), cond(조건이 붙었다), skip(다른 객체의 location 이다).
function lead(clean, start) {
  const cut = Math.max(clean.lastIndexOf(';', start - 1), clean.lastIndexOf('{', start - 1), clean.lastIndexOf('}', start - 1));
  const segment = clean.slice(cut + 1, start);
  const nl = segment.lastIndexOf('\n');
  const before = (nl < 0 ? '' : segment.slice(0, nl)).trimEnd();
  const line = nl < 0 ? segment : segment.slice(nl + 1);
  // 쌍반점 없이 줄을 바꿨을 때, 앞줄이 끝난 문장(alert(…))인지 이어지는 조건(if (x), a ||)인지 가른다
  let joined;
  if (before.endsWith(')')) {
    const opened = parenStart(before);
    const word = IDENT_TAIL.exec(before.slice(0, Math.max(opened, 0)).trimEnd());
    joined = opened < 0 || !!(word && COND_WORDS.has(word[0]));
  } else {
    joined = CONTINUES.test(before);
  }
  const text = ((joined ? before : '') + line).replace(SPACES, '');
  if (WINDOW.test(text)) return 'none';
  return text.endsWith('.') ? 'skip' : 'cond';        // if (x) location…, a || (location…, c ? 1 : location…
}

// 화면을 열 때 도는 로그인 이동을 찾아 { to, conditional, start, end } 를 준다. 없으면 null.
// conditional 이 참이면 조건문 안이거나 지연 시간을 읽을 수 없어, 실제로 도는지는 확실하지 않다.
export function loginRedirect(html) {
  let found = null;
  for (const block of String(html || '').matchAll(BLOCK)) {
    if (block[1] === undefined || !isJs(block[1])) continue;
    const code = block[2];
    const hits = [...code.matchAll(LOGIN_REDIRECT)];
    if (!hits.length) continue;
    const base = block.index + '<script'.length + block[1].length + 1;
    const clean = blank(code);
    // 한 번 훑어 괄호의 짝과, 이동문마다 그때 열려 있던 가장 안쪽 `{` 를 구한다
    const closes = new Map();
    const stack = [];
    const inner = [];
    let i = 0;
    for (const b of clean.matchAll(/[{}]/g)) {
      while (i < hits.length && hits[i].index < b.index) { inner.push(stack[stack.length - 1] || null); i++; }
      if (b[0] === '{') stack.push({ at: b.index, parent: stack[stack.length - 1] || null, verdict: null });
      else if (stack.length) closes.set(stack.pop().at, b.index);
    }
    while (i++ < hits.length) inner.push(stack[stack.length - 1] || null);
    // 감싼 `{` 들의 판정: other 가 하나라도 있으면 other, 아니면 cond 가 있으면 cond, 아니면 none
    const verdict = (node) => {
      const chain = [];
      for (let n = node; n && n.verdict === null; n = n.parent) chain.push(n);
      for (let k = chain.length - 1; k >= 0; k--) {
        const n = chain[k];
        const up = n.parent ? n.parent.verdict : 'none';
        let kind = opener(code, n.at);
        if (kind === 'timer') kind = timer(clean, closes.get(n.at));
        n.verdict = up === 'other' || kind === 'other' ? 'other' : up === 'cond' || kind === 'cond' ? 'cond' : 'none';
      }
      return node ? node.verdict : 'none';
    };
    for (let h = 0; h < hits.length; h++) {
      const m = hits[h];
      if (clean[m.index] !== code[m.index]) continue;   // 주석이나 문자열 안에 적힌 글이다
      const around = verdict(inner[h]);
      if (around === 'other') continue;
      const before = lead(clean, m.index);
      if (before === 'skip') continue;
      const at = { to: m[1], start: base + m.index, end: base + m.index + m[0].length };
      if (around === 'none' && before === 'none') return { ...at, conditional: false };
      found = found || { ...at, conditional: true };
    }
  }
  return found;
}

// 화면 글의 언어. 글마다 영어와 한글을 나란히 적고(t), 고른 언어의 것을 쓴다. 순수(DOM 을 쓰는 것은 live 뿐이다).
// 처음은 영어다. 패널이 저장해 둔 것이나 브라우저의 언어로 정한다(main.js).

let lang = 'en';
const listeners = new Set();

export const getLang = () => lang;

// 고른 언어의 글.
export const t = (en, ko) => (lang === 'ko' ? ko : en);

// 영어 글 안의 수와 낱말: '1 screen', '3 screens'.
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// 수와 낱말: '3 screens' / '화면 3'. 영어의 복수형이 s 로 끝나지 않으면 many 에 적는다.
export function count(n, one, ko, many = `${one}s`) {
  return lang === 'ko' ? `${ko} ${n}` : plural(n, one, many);
}

// 언어를 바꾸고 듣는 쪽에 알린다. 모르는 값은 영어다.
export function setLang(next) {
  const to = next === 'ko' ? 'ko' : 'en';
  if (to === lang) return;
  lang = to;
  for (const fn of [...listeners]) fn();
}

// fn(): 언어가 바뀌었다. 끊는 함수를 돌려준다.
export function onLang(fn) { listeners.add(fn); return () => listeners.delete(fn); }

// 한 번만 그리는 자리의 글 노드. 언어를 바꾸면 따라 바뀐다. 다시 그리는 자리에는 쓰지 않는다(쌓인다).
export function live(en, ko) {
  const node = document.createTextNode(t(en, ko));
  listeners.add(() => { node.data = t(en, ko); });
  return node;
}

// 한 번만 만드는 요소의 속성(title, placeholder)을 언어에 맞춘다.
export function liveAttr(el, name, en, ko) {
  const apply = () => { el[name] = t(en, ko); };
  apply();
  listeners.add(apply);
  return el;
}

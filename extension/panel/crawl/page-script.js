// 대상 페이지 안에서 도는 스크립트(글). 디버거의 Runtime.evaluate 로 넣는다. 페이지의 것이라 옛 문법(var)으로 쓴다.
// - READ_SCRIPT: 화면의 요소(갈 곳과 누를 후보)와, 보이는 비밀번호 칸이 있는지를 읽는다.
// - locateScript(key): 누를 요소를 화면 안으로 끌어와 가운데 좌표를 준다. 진짜 마우스 사건을 그 자리에 보낸다.
// - clickScript(key): 다른 것에 덮여 좌표로 누를 수 없을 때 요소에 직접 사건을 보낸다.
// - GUARD_SCRIPT: 문서가 뜰 때마다 넣는다. 새 창이 열리지 않게 한다(새 창의 요청은 붙잡지 못한다).
// 폼에 값을 채우지 않는다.

const LIB = String.raw`
var CLICKY = 'button,input[type=button],input[type=submit],input[type=image],'
           + '[role=button],[role=tab],[role=menuitem],[role=link],[onclick]';
function attr(e, n){ return e.getAttribute(n) || ''; }
function squash(s){ return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }
function shown(e){ return e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden'; }
function pointer(e){
  // 화면 전체에 손가락 커서를 건 곳이 있다. 문서 전체를 단추로 보지 않는다
  if (e === document.documentElement || e === document.body) return false;
  if (getComputedStyle(e).cursor !== 'pointer') return false;
  return !e.parentElement || getComputedStyle(e.parentElement).cursor !== 'pointer';
}
function absolute(u){ try { return new URL(u, document.baseURI).href; } catch (x) { return u; } }
function label(e){
  var img = e.querySelector('img[alt]');
  return (squash(e.innerText) || squash(e.value) || squash(attr(e, 'aria-label')) || squash(attr(e, 'title'))
          || squash(attr(e, 'alt')) || squash(img ? attr(img, 'alt') : '')).slice(0, 40);
}
function controls(form){
  var out = [], all = document.querySelectorAll('input,textarea,select');
  for (var i = 0; i < all.length; i++) if (all[i].form === form) out.push(all[i]);
  return out;
}
function scan(){
  var items = [], els = [], seen = {}, links = 0, cands = 0, last = null, explicit;
  var all = document.querySelectorAll('*');
  for (var i = 0; i < all.length; i++) {
    var e = all[i], tag = e.tagName.toLowerCase(), kind, url = '';
    var href = attr(e, 'href').trim(), onclick = attr(e, 'onclick');
    var anchor = (tag === 'a' || tag === 'area') && e.hasAttribute('href');
    if ((tag === 'iframe' || tag === 'frame') && e.hasAttribute('src')) {
      kind = 'link'; url = absolute(attr(e, 'src'));
    } else if (anchor && !/^(javascript:|#)/i.test(href) && !onclick) {
      kind = 'link'; url = absolute(href);
    } else {
      if (cands >= 400 || (last && last.contains(e))) continue;
      explicit = anchor || e.matches(CLICKY);
      if (!explicit && !(e.getClientRects().length && pointer(e))) continue;
      if (e.disabled || !shown(e)) continue;
      kind = (e.form && (tag === 'button' || tag === 'input') && (e.type === 'submit' || e.type === 'image'))
        ? 'submit' : 'click';
    }
    if (kind === 'link') { if (links >= 2000) continue; links++; }
    // 다른 후보 안에 든 요소는 뺀다. 다만 손가락 커서뿐인 요소(li 등)는 안에 든 진짜 단추·링크를 가리지 않는다
    else { cands++; if (explicit) last = e; }
    var lab = label(e), cls = attr(e, 'class');
    var handler = onclick || (/^javascript:/i.test(href) ? href : '');
    var shape = handler ? [tag, cls, handler.replace(/'[^']*'|"[^"]*"/g, 'S').replace(/\d+/g, 'N')].join('|')
                        : [tag, cls, lab.replace(/\d+/g, 'N')].join('|');
    var key = [tag, attr(e, 'id'), attr(e, 'name'), lab, href.slice(0, 80), onclick.slice(0, 80)].join('|');
    seen[key] = (seen[key] || 0) + 1;
    if (seen[key] > 1) key += '#' + seen[key];
    var it = {key: key, shape: shape, kind: kind, label: lab, href: url, password: false, form: null,
              danger: [lab, attr(e, 'id'), attr(e, 'name'), cls, attr(e, 'title'), attr(e, 'aria-label'),
                       href, onclick].join(' ')};
    if (kind === 'submit') {
      // 폼의 속성은 getAttribute 로 읽는다. form.method 같은 이름은 같은 이름의 입력 칸에 가려진다
      var f = e.form, text = [attr(f, 'action'), attr(f, 'id'), attr(f, 'name'), attr(f, 'class')], cs = controls(f);
      for (var j = 0; j < cs.length; j++) {
        text.push(attr(cs[j], 'name'), attr(cs[j], 'id'), attr(cs[j], 'placeholder'));
        if (cs[j].type === 'password') it.password = true;
      }
      it.form = {method: (attr(f, 'method') || 'get').trim().toLowerCase(), text: text.join(' ')};
      it.danger += ' ' + attr(f, 'action');
    }
    items.push(it); els.push(e);
  }
  return {items: items, els: els};
}
function read(){
  var pw = document.querySelectorAll('input[type=password]'), visible = false;
  for (var i = 0; i < pw.length; i++) if (shown(pw[i])) visible = true;
  return {items: scan().items, password: visible};
}
function find(key){
  var s = scan();
  for (var i = 0; i < s.items.length; i++) {
    if (s.items[i].key === key && s.items[i].kind !== 'link') return s.els[i];
  }
  return null;
}
function locate(key){
  var e = find(key);
  if (!e) return 'gone';
  e.scrollIntoView({block: 'center', inline: 'center', behavior: 'instant'});
  var r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
  // 그 자리의 맨 위 요소가 이 요소나 그 안팎이 아니면 다른 것에 덮여 있다
  var top = document.elementFromPoint(x, y);
  var covered = !top || !(top === e || e.contains(top) || top.contains(e));
  return {x: Math.round(x), y: Math.round(y), covered: covered};
}
function click(key){
  var e = find(key);
  if (!e) return 'gone';
  var o = {bubbles: true, cancelable: true, view: window};
  e.dispatchEvent(new MouseEvent('mousedown', o));
  e.dispatchEvent(new MouseEvent('mouseup', o));
  e.click();
  return 'ok';
}
`;

const call = (expression) => `(function(){${LIB}return ${expression};})()`;

export const READ_SCRIPT = call('read()');
export const locateScript = (key) => call(`locate(${JSON.stringify(String(key))})`);
export const clickScript = (key) => call(`click(${JSON.stringify(String(key))})`);

// 새 창으로 가는 길을 막는다. 새 창(다른 탭)의 요청은 이 탭의 디버거로 붙잡을 수 없기 때문이다.
// - window.open 은 열지 않고 주소를 __dtppOpen(디버거의 binding)으로 알린다. 이 창이나 있는 프레임으로 여는 것은 그대로 둔다.
// - 링크와 폼이 새 창을 가리키면(_blank, 없는 이름, <base target>, formtarget) 이 창으로 돌린다.
// - 인쇄 창은 띄우지 않는다.
export const GUARD_SCRIPT = String.raw`(function(){
  if (window.__dtppRestore) return;
  var realOpen = window.open, realPrint = window.print, realSubmit = HTMLFormElement.prototype.submit;
  function named(n){
    if (window.name === n) return true;
    try { if (window.frames[n]) return true; } catch (x) {}
    try { if (window.top.frames[n]) return true; } catch (x) { return true; }
    try { if (window.parent.frames[n]) return true; } catch (x) { return true; }
    return false;
  }
  function away(target){
    var t = String(target || '');
    if (!t) return false;
    var low = t.toLowerCase();
    if (low === '_self' || low === '_top' || low === '_parent') return false;
    return low === '_blank' || !named(t);
  }
  function base(){ var b = document.querySelector('base[target]'); return b ? b.getAttribute('target') : ''; }
  function keep(e, name){ if (away(e.getAttribute(name) || base())) e.setAttribute(name, '_self'); }
  function tell(u){
    try { window.__dtppOpen(new URL(String(u == null ? '' : u), document.baseURI).href); } catch (x) {}
  }
  function open(u, target){
    if (!away(target || '_blank')) return realOpen.apply(window, arguments);
    tell(u);
    return null;
  }
  function submit(){ keep(this, 'target'); return realSubmit.apply(this, arguments); }
  function onClick(ev){
    var e = ev.target && ev.target.closest ? ev.target.closest('a[href],area[href]') : null;
    if (e) keep(e, 'target');
  }
  function onSubmit(ev){
    var f = ev.target, s = ev.submitter;
    if (s && s.hasAttribute && s.hasAttribute('formtarget') && away(s.getAttribute('formtarget'))) s.setAttribute('formtarget', '_self');
    if (f && f.getAttribute) keep(f, 'target');
  }
  window.open = open;
  window.print = function(){};
  HTMLFormElement.prototype.submit = submit;
  document.addEventListener('click', onClick, true);
  document.addEventListener('submit', onSubmit, true);
  window.__dtppRestore = function(){
    if (window.open === open) window.open = realOpen;
    window.print = realPrint;
    if (HTMLFormElement.prototype.submit === submit) HTMLFormElement.prototype.submit = realSubmit;
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('submit', onSubmit, true);
    delete window.__dtppRestore;
  };
})()`;

// Crawl 이 끝난 뒤, 지금 떠 있는 문서에서 위의 것을 거둔다.
export const UNGUARD_SCRIPT = '(function(){ if (window.__dtppRestore) window.__dtppRestore(); })()';

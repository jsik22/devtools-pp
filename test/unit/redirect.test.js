// 화면을 열 때 스스로 도는 로그인 이동 찾기. apix tests/test_rules.py 의 판정 시험을 옮겼다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loginRedirect } from '../../extension/panel/detect/redirect.js';

const LOGIN = 'location.href="/login.do";';
const page = (script) => `<html><body>${script}<form></form></body></html>`;
// 'sure'(조건 없이 돈다), 'maybe'(조건이 붙었거나 언제 도는지 모른다), null(돌지 않는다)
const kind = (script) => {
  const r = loginRedirect(page(script));
  return r ? (r.conditional ? 'maybe' : 'sure') : null;
};
const all = (scripts) => scripts.map(kind);

test('찾은 이동문의 주소와 자리를 준다', () => {
  const html = page(`<script>${LOGIN}</script>`);
  const r = loginRedirect(html);
  assert.equal(r.to, '/login.do');
  assert.equal(r.conditional, false);
  assert.equal(html.slice(r.start, r.end), 'location.href="/login.do"');
  assert.equal(loginRedirect('<p>no script</p>'), null);
  assert.equal(loginRedirect(''), null);
});

test('로그인 단추의 처리기는 화면을 열 때 돌지 않는다', () => {
  assert.deepEqual(all([
    '<a href="#" onclick="location.href=\'/login.do\'">로그인</a>',
    `<script>function fn_login(){ ${LOGIN} }</script>`,
    `<script>$(function(){ $("#btnLogin").on("click", function(){ ${LOGIN} }); });</script>`,
    `<script>$.ajax({url:"/x.do", error:function(x){ if(x.status==401){ ${LOGIN} } }});</script>`,
    `<script>var goLogin = function(){ ${LOGIN} };</script>`,
    `<script>var timer = setInterval(function(){ if(--left <= 0){ ${LOGIN} } }, 1000);</script>`,
    `<script>var help = "{"; function fn_a(){ return 1; } var o = {go(){ ${LOGIN} }};</script>`,
  ]), [null, null, null, null, null, null, null]);
});

test('화면을 열 때 도는 묶음 안의 이동', () => {
  assert.deepEqual(all([
    `<script>alert('로그인이 필요합니다.'); ${LOGIN}</script>`,
    `<script>$(document).ready(function(){ alert('x'); ${LOGIN} });</script>`,
    `<script>$(function(){ ${LOGIN} });</script>`,
    `<script>window.onload = function(){ ${LOGIN} };</script>`,
    `<script>(function(){ ${LOGIN} })();</script>`,
    `<script>setTimeout(function(){ ${LOGIN} }, 100);</script>`,
    `<script>document.addEventListener('DOMContentLoaded', () => { ${LOGIN} });</script>`,
    `<script>// 안내 {\n/* { */ var s = '{'; ${LOGIN}</script>`,
  ]), Array(8).fill('sure'));
});

test('조건이 붙은 이동은 확실하지 않다', () => {
  assert.deepEqual(all([
    `<script>if(confirm("로그인 하시겠습니까?")){ ${LOGIN} } else { history.back(); }</script>`,
    `<script>$(function(){ if(!isLogin){ ${LOGIN} } });</script>`,
    `<script>if (needLogin) ${LOGIN}</script>`,
    `<script>if (needLogin)\n    ${LOGIN}</script>`,
    "<script>isLogin || (location.href='/login.do');</script>",
    "<script>var ok = isLogin ? 1 : location.replace('/login.do');</script>",
    `<script>if (a) { b(); } else ${LOGIN}</script>`,
  ]), Array(7).fill('maybe'));
});

test('세션 만료 타이머는 아니다. 짧거나 읽을 수 없는 지연은 가른다', () => {
  assert.deepEqual(all([
    `<script>setTimeout(function(){ alert('세션이 만료되었습니다.'); ${LOGIN} }, 1800000);</script>`,
    `<script>setTimeout(function(){ ${LOGIN} }, 30 * 60 * 1000);</script>`,
    `<script>$(function(){ setTimeout(function(){ ${LOGIN} }, 1800000); });</script>`,
    `<script>setTimeout(() => { ${LOGIN} }, 600000);</script>`,
  ]), [null, null, null, null]);
  assert.deepEqual(all([
    `<script>setTimeout(function(){ ${LOGIN} }, 100);</script>`,
    `<script>setTimeout(function(){ ${LOGIN} });</script>`,
    `<script>setTimeout(function(){ ${LOGIN} }, sessionTimeout);</script>`,
    `<script>setTimeout(function(){ ${LOGIN} }, 1000 * left);</script>`,
  ]), ['sure', 'sure', 'maybe', 'maybe']);
});

test('돌지 않는 코드', () => {
  assert.deepEqual(all([
    `<script>// ${LOGIN}\nvar a = 1;</script>`,
    `<script>/* 예전 방식\n ${LOGIN} */ var a = 1;</script>`,
    '<script>var tpl = `<a onclick="location.href=\'/login.do\'">로그인</a>`;</script>',
    '<script type="text/template"><a onclick="location.href=\'/login.do\'">로그인</a></script>',
    `<script type='text/x-handlebars-template'>{{#if x}}<b onclick="${LOGIN}">{{/if}}</script>`,
    `<!-- <script>${LOGIN}</script> -->`,
    "<script>geo.location = '/login-area';</script>",
  ]), Array(7).fill(null));
});

test('도는 스크립트의 type', () => {
  assert.deepEqual(all([
    `<script type="text/javascript">${LOGIN}</script>`,
    `<script type=module>${LOGIN}</script>`,
    `<script language="javascript"><!--\n${LOGIN}\n//--></script>`,
  ]), ['sure', 'sure', 'sure']);
});

test('이동을 적는 다른 꼴', () => {
  assert.deepEqual(all([
    "<script>window.location = '/login.do';</script>",
    "<script>location.assign('/login.do');</script>",
    "<script>location.href = contextPath + '/login.do';</script>",
    '<script>document.location.href = "/login.do";</script>',
    "<script>top.location.replace('/member/login.jsp');</script>",
    '<script>alert(\'로그인 후 이용하세요\'); window.top.location.href = ctx + "/uat/uia/egovLoginUsr.do";</script>',
    "<script>parent.frames['main'].location.href = '/login.do';</script>",
    "<script>top.frames[0].location.replace('/login.do');</script>",
    "<script>frames.main.location = '/login.do';</script>",
  ]), Array(9).fill('sure'));
  assert.equal(kind("<script>this.map.location = '/login-area';</script>"), null);
});

test('쌍반점 없이 줄을 바꾼 스크립트', () => {
  assert.deepEqual(all([
    "<script>\nalert('로그인이 필요합니다')\nlocation.href = '/login.do'\n</script>",
    "<script>\nvar a = 1\n// 안내\nlocation.href = '/login.do'\n</script>",
    "<script>\nvar ok = isLogin ||\n  location.replace('/login.do')\n</script>",
    "<script>\nif (a) { b() }\nelse\n  location.href = '/login.do'\n</script>",
    "<script>\nwhile (wait(1) &&\n  more)\n  location.href = '/login.do'\n</script>",
  ]), ['sure', 'sure', 'maybe', 'maybe', 'maybe']);
});

test('이동문이 수천 개여도 멈추지 않는다', () => {
  const t0 = performance.now();
  assert.equal(loginRedirect(page(`<script>function f(){${LOGIN.repeat(3000)}}</script>`)), null);
  assert.ok(performance.now() - t0 < 2000);
  for (const s of ['<script>'.repeat(1 << 16), '<!--'.repeat(1 << 18), '<script>' + '{'.repeat(1 << 18) + LOGIN]) {
    const t1 = performance.now(); loginRedirect(s); assert.ok(performance.now() - t1 < 2000, s.slice(0, 8));
  }
});

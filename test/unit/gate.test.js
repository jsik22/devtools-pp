import test from 'node:test';
import assert from 'node:assert/strict';
import { fieldNames, decisionKey, guess, judge } from '../../extension/panel/crawl/gate.js';

const req = (method, url, body = '', mime = '', type) => ({ method, url, body, mime, type });
const ctx = (dec = {}) => ({ inScope: (u) => u.includes('//h.io'), decision: (k) => dec[k] });

test('읽는 메서드는 지나간다', () => { for (const m of ['GET', 'HEAD', 'OPTIONS', 'get']) assert.equal(judge(req(m, 'https://h.io/api/list'), ctx()).action, 'pass'); });
test('위험 낱말이 든 GET 은 쓰기처럼 묻는다', () => {
  const r = req('GET', 'https://h.io/member/logout.do');
  assert.equal(judge(r, ctx()).action, 'ask');
  assert.match(judge(r, ctx()).why, /logout/);
  assert.equal(judge(r, ctx({ [decisionKey(r)]: 'send' })).action, 'pass');
  assert.equal(judge(req('GET', 'https://h.io/main.do?cmd=logout'), ctx()).action, 'ask');
  assert.equal(judge(req('GET', 'https://ads.net/unregister'), ctx()).action, 'block');
});
test('화면이 꾸밈으로 받는 파일은 이름으로 가르지 않는다', () => {
  assert.equal(judge(req('GET', 'https://h.io/img/btn_delete.gif', '', '', 'Image'), ctx()).action, 'pass');
  assert.equal(judge(req('GET', 'https://h.io/js/jquery.remove.js', '', '', 'Script'), ctx()).action, 'pass');
  assert.equal(judge(req('GET', 'https://h.io/member/logout.do', '', '', 'Image'), ctx()).action, 'ask');      // 그림으로 부른 로그아웃
  assert.equal(judge(req('GET', 'https://h.io/files/delete/photo.png', '', '', 'XHR'), ctx()).action, 'ask');
  assert.equal(judge(req('POST', 'https://h.io/img/a.png', '', '', 'Image'), ctx()).action, 'ask');
});
test('결정이 없는 쓰기는 지나가지 않는다', () => {
  for (const m of ['POST', 'PUT', 'PATCH', 'DELETE', 'PROPFIND', 'post', '']) assert.notEqual(judge(req(m, 'https://h.io/api/x', '{}'), ctx()).action, 'pass', m);
  assert.notEqual(judge(req('POST', 'http://[bad', 'a=1'), ctx()).action, 'pass');
  assert.notEqual(judge({ method: 'POST', url: 'https://h.io/a' }, ctx()).action, 'pass');
});
test('결정대로 한다', () => {
  const r = req('POST', 'https://h.io/api/member/list', '{"page":1,"size":20}', 'application/json');
  const k = decisionKey(r);
  assert.deepEqual(judge(r, ctx({ [k]: 'send' })), { action: 'pass', key: k, why: 'allowed' });
  assert.equal(judge(r, ctx({ [k]: 'drop' })).action, 'block');
  assert.equal(judge(r, ctx()).key, k);
});
test('범위 밖 쓰기는 묻지 않고 막는다. 결정이 있어도 그렇다', () => {
  const r = req('POST', 'https://ads.net/collect', 'a=1');
  assert.equal(judge(r, ctx({ [decisionKey(r)]: 'send' })).action, 'block');
});
test('열쇠: 메서드, 호스트, 경로 틀, 칸 이름', () => {
  assert.equal(decisionKey(req('POST', 'https://h.io/api/order/7?x=1', '{"qty":2,"memo":"a"}', 'application/json')), 'POST h.io /api/order/{n} ?x {memo,qty}');
  assert.equal(decisionKey(req('POST', 'https://h.io/api/order/9?x=2', '{"memo":"b","qty":5}', 'application/json')), 'POST h.io /api/order/{n} ?x {memo,qty}');
  assert.notEqual(decisionKey(req('POST', 'https://h.io/svc', 'method=list&a=1')), decisionKey(req('POST', 'https://h.io/svc', 'method=save&a=1')));
  assert.equal(decisionKey(req('POST', 'https://h.io/svc?cmd=list', 'a=1')), 'POST h.io /svc ?cmd=list {a}');
  assert.equal(decisionKey(req('post', 'https://h.io/svc', '{"method":"save","menuNo":"3"}')), 'POST h.io /svc {menuNo,method=save}');
  assert.equal(decisionKey(req('DELETE', 'https://h.io/api/item/3')), 'DELETE h.io /api/item/{n} {}');
  assert.notEqual(decisionKey(req('POST', 'https://h.io/a', 'x=1')), decisionKey(req('PUT', 'https://h.io/a', 'x=1')));
  const many = Array.from({ length: 200 }, (_, i) => `f${String(i).padStart(3, '0')}=1`).join('&');
  assert.equal(decisionKey(req('POST', 'https://h.io/a', many)).split(',').length, 80);
});
test('본문의 칸 이름을 유형에 맞게 뽑는다', () => {
  assert.deepEqual(fieldNames('b=1&a=2&a=3', 'application/x-www-form-urlencoded'), ['a', 'b']);
  assert.deepEqual(fieldNames('{"p":{"q":1},"r":[{"s":1}]}', 'application/json'), ['p', 'p.q', 'r', 'r[].s']);
  assert.deepEqual(fieldNames('<Root><Parameter id="svc">x</Parameter><Dataset id="ds_in"/></Root>', 'text/xml'), ['Dataset#ds_in', 'Parameter#svc', 'Root']);
  assert.deepEqual(fieldNames('--b\r\nContent-Disposition: form-data; name="file"; filename="a.txt"\r\n\r\nx\r\n--b--', 'multipart/form-data; boundary=b'), ['file']);
  assert.deepEqual(fieldNames('\u0000\u0001garbage', 'application/octet-stream'), []);
  // 깊이는 둘까지, 식별자 꼴의 키는 한 이름으로
  assert.deepEqual(fieldNames('{"a":{"b":{"c":{"d":1}}},"items":{"1042":{"n":1},"1043":{"n":2}}}', 'application/json'), ['a', 'a.b', 'items', 'items.{id}']);
  assert.deepEqual(fieldNames('[{"a":1},{"b":2}]', 'application/json'), ['[].a', '[].b']);
  assert.deepEqual(fieldNames('{"a":', 'application/json'), []);
  assert.deepEqual(fieldNames('', ''), []);
  assert.deepEqual(fieldNames(null, undefined), []);
  assert.deepEqual(fieldNames('{"a":1}', ''), ['a']);            // 유형이 없으면 꼴로 본다
  assert.deepEqual(fieldNames('<a><b/></a>', ''), ['a', 'b']);
  assert.deepEqual(fieldNames('q=%EA%B0%80&%EC%9D%B4%EB%A6%84=1', ''), ['q', '이름']);
  assert.deepEqual(fieldNames('just some text', 'text/plain'), []);
});
test('추측은 꼬리표일 뿐이다', () => {
  assert.equal(guess(req('POST', 'https://h.io/api/member/list', '{}')).label, 'read?');
  assert.equal(guess(req('POST', 'https://h.io/api/member/update', '{}')).label, 'write?');
  assert.equal(guess(req('POST', 'https://h.io/api/common/code', '{}')).label, "can't tell");
  assert.equal(guess(req('POST', 'https://h.io/board/selectBoardList.do', '')).label, 'read?');
  assert.equal(guess(req('POST', 'https://h.io/svc.do', 'method=save&a=1')).label, 'write?');
  assert.equal(guess(req('POST', 'https://h.io/svc.do?cmd=list', 'a=1')).label, 'read?');
  assert.equal(guess(req('POST', 'https://h.io/board/list/delete', '')).label, 'write?');             // 둘 다 있으면 쓰기다
  assert.equal(guess(req('DELETE', 'https://h.io/api/list/3', '')).label, 'write?');
  assert.equal(guess(req('POST', 'https://h.io/update/a/b/c', '')).label, "can't tell");              // 마지막 두 마디만 본다
  assert.equal(typeof guess(req('POST', 'https://h.io/api/member/list', '{}')).why, 'string');
  const r = req('POST', 'https://h.io/api/member/list', '{}');
  assert.equal(judge(r, ctx()).action, 'ask');                                                       // 읽기 같아 보여도 묻는다
});

// ── 전체 검토에서 나온 것 ──

test('칸이 아주 많아도 기능 값은 열쇠에서 빠지지 않는다', () => {
  const many = Array.from({ length: 90 }, (_, n) => `a${String(n).padStart(2, '0')}=1`).join('&');
  const key = (method) => decisionKey({ method: 'POST', url: 'https://h.io/svc.do', body: `${many}&method=${method}`, mime: 'application/x-www-form-urlencoded' });
  assert.notEqual(key('selectList'), key('deleteAll'));
  assert.ok(key('selectList').includes('method=selectList'));
  assert.ok(key('selectList').length < 1200);
});

test('긴 기능 값도 앞부분이 같다고 한 열쇠가 되지 않는다', () => {
  const long = 'com.corp.portal.member.service.MemberAdminService.';
  const key = (name) => decisionKey({ method: 'POST', url: 'https://h.io/svc.do', body: `cmd=${long}${name}`, mime: 'application/x-www-form-urlencoded' });
  assert.notEqual(key('selectList'), key('deleteAll'));
  assert.equal(key('selectList'), key('selectList'));
  const json = (name) => decisionKey({ method: 'POST', url: 'https://h.io/svc', body: JSON.stringify({ method: long + name }), mime: 'application/json' });
  assert.notEqual(json('selectList'), json('deleteAll'));
});

test('쓰기를 묻지 않고 모두 막기(writes: block): 정하지 않은 쓰기는 묻지 않고 막는다. 정해 둔 것은 그대로 따른다', () => {
  const r = req('POST', 'https://h.io/api/member/list', '{"page":1}', 'application/json');
  const v = judge(r, { ...ctx(), writes: 'block' });
  assert.deepEqual([v.action, v.auto, v.key], ['block', true, decisionKey(r)]);
  assert.equal(judge(r, { ...ctx({ [decisionKey(r)]: 'send' }), writes: 'block' }).action, 'pass');
  assert.equal(judge(req('GET', 'https://h.io/api/list'), { ...ctx(), writes: 'block' }).action, 'pass');
  assert.equal(judge(req('GET', 'https://h.io/member/logout.do'), { ...ctx(), writes: 'block' }).action, 'block');
});

test('쓰기를 묻지 않고 모두 보내기(writes: send): 정하지 않은 쓰기를 보낸다. 로그아웃·삭제 꼴은 묻지 않고 막는다', () => {
  const r = req('POST', 'https://h.io/api/member/save', '{"name":"a"}', 'application/json');
  const v = judge(r, { ...ctx(), writes: 'send' });
  assert.deepEqual([v.action, v.auto, v.key], ['pass', true, decisionKey(r)]);
  assert.equal(judge(r, { ...ctx({ [decisionKey(r)]: 'drop' }), writes: 'send' }).action, 'block');      // 막기로 정해 둔 것은 막는다
  for (const danger of [
    req('POST', 'https://h.io/api/member/delete', '{"id":1}', 'application/json'),
    req('DELETE', 'https://h.io/api/member/1'),
    req('GET', 'https://h.io/member/logout.do'),
    req('POST', 'https://h.io/main.do?cmd=logout'),
    req('POST', 'https://h.io/svc.do', 'action=deleteMember&id=1', 'application/x-www-form-urlencoded'),
    req('POST', 'https://h.io/svc.do', '{"method":"회원탈퇴"}', 'application/json'),
  ]) {
    const d = judge(danger, { ...ctx(), writes: 'send' });
    assert.deepEqual([d.action, d.auto, !!d.danger], ['block', true, true], `${danger.method} ${danger.url} ${danger.body}`);
    assert.equal(judge(danger, { ...ctx({ [decisionKey(danger)]: 'send' }), writes: 'send' }).action, 'pass');   // 사람이 보내기로 정해 둔 것은 보낸다
  }
  assert.equal(judge(req('POST', 'https://ads.net/track'), { ...ctx(), writes: 'send' }).action, 'block');   // 범위 밖은 여전히 막는다
  assert.equal(judge(r, { ...ctx(), writes: 'ask' }).action, 'ask');
});

test('모두 보내기: 기능 값은 multipart·XML·안쪽 JSON 에서도 보고, 붙여 쓴 이름과 취소·해지 꼴의 말도 막는다', () => {
  const send = (r) => judge(r, { ...ctx(), writes: 'send' });
  const multipart = '--B\r\nContent-Disposition: form-data; name="cmd"\r\n\r\ndelete\r\n--B\r\nContent-Disposition: form-data; name="id"\r\n\r\n7\r\n--B--\r\n';
  for (const danger of [
    req('POST', 'https://h.io/svc.do', multipart, 'multipart/form-data; boundary=B'),
    req('POST', 'https://h.io/svc.do', '<Root><Parameters><Parameter id="method">deleteUser</Parameter></Parameters></Root>', 'text/xml'),
    req('POST', 'https://h.io/svc.do', '<req><action>removeAll</action></req>', 'application/xml'),
    req('POST', 'https://h.io/svc.do', '{"data":{"action":"delete"}}', 'application/json'),
    req('POST', 'https://h.io/svc.do', '[{"action":"delete"}]', 'application/json'),
    req('POST', 'https://h.io/svc.do', '{"action":["delete"]}', 'application/json'),
    req('POST', 'https://h.io/graphql', '{"operationName":"DeleteUser","query":"mutation DeleteUser { deleteUser(id: 1) }"}', 'application/json'),
    req('POST', 'https://h.io/file/deletefile.do'),
    req('POST', 'https://h.io/file/DELETEFILE.do'),
    req('POST', 'https://h.io/file/filedelete.do'),
    req('POST', 'https://h.io/bbs/deleteok.php'),
    req('POST', 'https://h.io/svc.do', 'action=deleteuser', 'application/x-www-form-urlencoded'),
    req('POST', 'https://h.io/order/cancel'),
    req('POST', 'https://h.io/member/leave'),
    req('POST', 'https://h.io/member/memberOut.do'),
    req('POST', 'https://h.io/db/truncate'),
    req('POST', 'https://h.io/account/terminate'),
    req('POST', 'https://h.io/session/invalidate'),
    req('POST', 'https://h.io/cart/clear'),
    req('POST', 'https://h.io/board/purge'),
  ]) assert.deepEqual([send(danger).action, !!send(danger).danger], ['block', true], `${danger.url} ${danger.body}`);
  // 평범한 조회·저장은 나간다
  for (const fine of [
    req('POST', 'https://h.io/api/member/list', '{"page":1,"filter":{"mode":"all"}}', 'application/json'),
    req('POST', 'https://h.io/svc.do', '<Root><Parameters><Parameter id="method">selectUserList</Parameter></Parameters></Root>', 'text/xml'),
    req('POST', 'https://h.io/board/write', 'title=a&content=delete+me', 'application/x-www-form-urlencoded'),
    req('POST', 'https://h.io/api/delivery/search', '{"q":"model"}', 'application/json'),
    req('POST', 'https://h.io/api/about/checkout'),
  ]) assert.equal(send(fine).action, 'pass', `${fine.url} ${fine.body}`);
});

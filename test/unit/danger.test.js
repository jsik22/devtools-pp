import test from 'node:test';
import assert from 'node:assert/strict';
import { dangerWord, dangerInAddress } from '../../extension/panel/crawl/danger.js';

test('위험 낱말은 낱말 단위로 본다', () => {
  for (const [t, want] of [['로그아웃', '로그아웃'], ['Log out', 'logout'], ['btnDelete', 'delete'], ['회원탈퇴', '탈퇴'], ['삭제', '삭제'], ['fn_remove(3)', 'remove']]) assert.equal(dangerWord(t), want, t);
  for (const t of ['blog offset', 'Delivery', 'undeleted items list', '목록', 'exit-intent', 'Settings']) assert.equal(dangerWord(t), null, t);
});

test('주소는 경로와 쿼리를 따로 본다', () => {
  assert.equal(dangerInAddress('/member/logout.do', ''), 'logout');
  assert.equal(dangerInAddress('/board/delete', '?id=3'), 'delete');
  assert.equal(dangerInAddress('/blog', '?offset=1'), null);
  assert.equal(dangerInAddress('/a', '?cmd=%EC%82%AD%EC%A0%9C'), '삭제');
});

test('로그아웃·탈퇴 꼴의 말', () => {
  for (const t of ['로그아웃', 'Log Out', '회원 탈퇴', '/uat/uia/actionLogout.do', 'sign-out', 'btn btn-logoff', 'gnbOut btn-logout 로그아웃',
    '나가기', '접속 종료', '세션종료', 'Exit', 'btn-exit', 'QUIT', '계정 해지', '서비스 해지 신청', '문서 폐기', 'destroySession()', 'deactivate', 'LOGOUT']) {
    assert.notEqual(dangerWord(t), null, t);
  }
  for (const t of ['목록', 'login', 'checkout', '/member/list', '', 'flex-item flexitem', 'exited', '따뜻해지는 봄', '편해지는 방법', '친해지기',
    'dropdown-toggle', 'drop-down menu', 'dropDownMenu', "$(this).removeClass('on')", 'el.removeAttribute("hidden")', 'catalog outlet', 'backdrop']) {
    assert.equal(dangerWord(t), null, t);
  }
  assert.equal(dangerWord(null), null);
});

test('주소의 여러 꼴', () => {
  for (const [path, search] of [['/uat/uia/actionLogout.do', ''], ['/main.do', '?cmd=logout'], ['/index.php', '?r=site/logout'], ['/index.php', '?route=account%2Flogout'],
    ['/doku.php', '?do=logout'], ['/index.php', '?logout=1'], ['/%6Cogout', ''], ['/upload/logout.png', ''], ['/exit.do', ''], ['/member/withdraw', ''], ['/api/user/3/remove', '']]) {
    assert.notEqual(dangerInAddress(path, search), null, path + search);
  }
  for (const [path, search] of [['/member/list', '?page=2'], ['/api/dropdown/list', ''], ['/exit-survey/view', ''], ['/a', '?q=%E0%A4%A'], ['/', '']]) {
    assert.equal(dangerInAddress(path, search), null, path + search);
  }
});

// 전체 검토에서 나온 것: del 로 줄여 쓴 삭제
test('del 로 줄여 쓴 삭제와 제거·초기화', () => {
  for (const t of ['btn-del', 'fn_del(3)', 'boardDel', '선택 제거', '비밀번호 초기화', 'withdrawal']) assert.notEqual(dangerWord(t), null, t);
  assert.equal(dangerInAddress('/board/del.do', '?seq=3'), 'del');
  for (const t of ['model', 'delta', 'Delivery', 'delay', 'ideal']) assert.equal(dangerWord(t), null, t);
});

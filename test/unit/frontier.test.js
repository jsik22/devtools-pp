import test from 'node:test';
import assert from 'node:assert/strict';
import { pageShape, requestShape, crawlShape, looping, sameScreen } from '../../extension/panel/crawl/shapes.js';
import { createFrontier } from '../../extension/panel/crawl/frontier.js';

const U = 'http://www.example.kr';
const OUT = 'http://other.example.com';
const frontier = (perShape = 3) => createFrontier({ inScope: (url) => new URL(url).host === 'www.example.kr', perShape });

test('화면의 모양', () => {
  const s = pageShape;
  assert.equal(s(U + '/notice/view?id=3'), s(U + '/notice/view?id=12'));
  assert.equal(s(U + '/board/list?nttId=1&page=2'), s(U + '/board/list?page=9&nttId=7'));
  assert.notEqual(s(U + '/board/list?nttId=1'), s(U + '/board/list'));
  assert.notEqual(s(U + '/board.do?method=list'), s(U + '/board.do?method=view'));               // 분기 매개변수는 값까지 본다
  assert.notEqual(s(U + '/contents.do?menuNo=200011'), s(U + '/contents.do?menuNo=200012'));     // 화면을 가르는 매개변수도
  assert.notEqual(s(U + '/bbs/list.do?bbs_id=B1'), s(U + '/bbs/list.do?bbs_id=B2'));
  assert.equal(s(U + '/api/items/3'), s(U + '/api/items/77'));
  assert.notEqual(s(U + '/app#/orders'), s(U + '/app#/users'));                                  // 조각이 길 노릇을 하는 화면
  assert.equal(s(U + '/app#top'), s(U + '/app'));
  assert.equal(s(U + '/a.do;jsessionid=AB12CD34EF56?x=1'), s(U + '/a.do?x=2'));
  assert.notEqual(s(U + '/app'), s('http://api.example.kr/app'));
  assert.equal(typeof s('http://[bad'), 'string');
});

test('요청의 모양은 메서드를 가른다', () => {
  assert.notEqual(requestShape('GET', U + '/a?x=1'), requestShape('post', U + '/a?x=1'));
  assert.equal(requestShape('post', U + '/a?x=1'), requestShape('POST', U + '/a?x=2'));
});

test('조각과 세션 표식만 다른 주소는 같은 화면이다', () => {
  assert.equal(sameScreen(U + '/a?x=1#top', U + '/a;jsessionid=AB12CD34EF56?x=1'), true);
  assert.equal(sameScreen(U + '/app#/orders', U + '/app#/users'), false);
  assert.equal(sameScreen(U + '/a?x=1', U + '/a?x=2'), false);
  assert.equal(sameScreen('http://[bad', 'http://[bad'), true);
});

test('범위 안의 화면을 한 번씩 받는다', () => {
  const f = frontier();
  assert.equal(f.add(U + '/notice/list'), true);
  assert.equal(f.add(U + '/notice/list'), false);
  assert.equal(f.add(U + '/notice/list#top'), false);
  assert.equal(f.add(U + '/notice/list;jsessionid=AB12CD34EF56'), false);      // 세션 표식만 다른 주소
  assert.equal(f.add(U + '/app#/orders'), true);
  f.mark(U + '/login');                                                        // 이미 본 것으로 친다
  assert.equal(f.add(U + '/login'), false);
  assert.equal(f.add(U + '/blog?offset=10'), true);                            // 경로와 쿼리를 이어 붙이면 logoff 가 된다
  assert.equal(f.size, 3);
  assert.deepEqual([f.pop(), f.pop(), f.pop(), f.pop()], [U + '/notice/list', U + '/app#/orders', U + '/blog?offset=10', null]);
  assert.deepEqual(f.skipped, {});
});

test('받지 않는 주소를 까닭별로 센다', () => {
  const f = frontier();
  const cases = [[OUT + '/other', ''], ['mailto:a@example.kr', ''], ['javascript:void(0)', ''], ['ftp://www.example.kr/a', ''],
    ['http://[bad', ''], [U + '/member/logout.do', ''], [U + '/main.do?cmd=logout', ''], [U + '/x', '로그아웃'],
    [U + '/y', '회원 탈퇴'], [U + '/files/guide.pdf', ''], [U + '/down/a.HWP?x=1', ''], [U + '/img/a.png', ''],
    [U + '/%6Cogout', ''], [U + '/index.php?r=site%2Flogout', ''], [U + '/exit.do', ''], [U + '/z', '나가기'], [U + '/board/delete?id=3', '']];
  for (let round = 0; round < 2; round++) {                                    // 같은 주소는 한 번만 센다
    for (const [url, text] of cases) assert.equal(f.add(url, text), false, url);
  }
  assert.equal(f.pop(), null);
  assert.deepEqual(f.skipped, { 'out of scope': 1, 'not a web address': 4, 'looks like logout or delete': 9, file: 3 });
});

test('같은 모양은 세 번까지 받는다', () => {
  const f = frontier();
  assert.deepEqual(Array.from({ length: 12 }, (_, i) => f.add(U + `/notice/view?id=${i + 1}`)), [true, true, true, ...Array(9).fill(false)]);
  assert.deepEqual(f.skipped, { 'same shape': 9 });
  assert.equal(f.add(U + '/notice/list?page=2'), true);
});

test('끝없이 깊어지는 경로', () => {
  const deep = '/' + Array.from({ length: 21 }, (_, i) => `s${i}`).join('/');
  for (const p of ['/sub/sub/sub/', '/a/b/a/b/a/', '/x/sub/y/sub/sub', deep]) assert.equal(looping(p), true, p);
  // 식별자 꼴의 조각은 되풀이로 세지 않는다(/board/1/1/1)
  for (const p of ['', '/', '/sub/sub/', '/a/b/a/b', '/board/1/1/1', '/ko/news/ko-kr/news.do', deep.slice(0, deep.lastIndexOf('/'))]) assert.equal(looping(p), false, p);
  const f = frontier();
  assert.equal(f.add(U + '/t/sub/'), true);
  assert.equal(f.add(U + '/t/sub/sub/'), true);
  assert.equal(f.add(U + '/t/sub/sub/sub/'), false);
  assert.equal(f.add(U + '/t/sub/sub/sub/;jsessionid=AB12CD34EF56?x=1'), false);
  assert.deepEqual(f.skipped, { 'endless path': 2 });
});

test('경로의 날짜는 갈 곳을 셀 때 한 모양이다', () => {
  assert.equal(crawlShape(U + '/cal/2026-12-01'), crawlShape(U + '/cal/2026-12-31'));
  assert.equal(crawlShape(U + '/cal/2026.12/list?page=2'), crawlShape(U + '/cal/2027.1/list?page=9'));
  assert.notEqual(crawlShape(U + '/cal/2026-12-01'), crawlShape(U + '/cal/today'));
  assert.notEqual(crawlShape(U + '/v/1.2.3'), crawlShape(U + '/v/1.2.4'));          // 판 번호는 날짜가 아니다
  const f = frontier();
  assert.deepEqual([1, 2, 3, 4, 5].map((day) => f.add(U + `/cal/2026.12.0${day}`)), [true, true, true, false, false]);
  assert.deepEqual(f.skipped, { 'same shape': 2 });
});

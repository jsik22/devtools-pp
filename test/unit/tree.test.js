import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTree, filterRecords, TYPE_GROUPS } from '../../extension/panel/views/tree-model.js';
import { addressTemplate, splitUrl } from '../../extension/panel/lib/url.js';

const r = (method, url, inScope = true, extra = {}) => {
  const u = splitUrl(url);
  return { method, url, host: u.host, path: u.pathname + u.search, template: addressTemplate(method, url), inScope, status: 200, ...extra };
};
const rs = [
  r('GET', 'https://p.io/main'), r('POST', 'https://p.io/api/member/list'),
  r('GET', 'https://p.io/api/order/1'), r('GET', 'https://p.io/api/order/2'),
  r('GET', 'https://cdn.io/a.js', false),
];
const shape = (tree) => tree.map((n) => [n.depth, n.kind, n.label, n.method || '', n.count]);

test('호스트 아래에 경로 틀을 묶는다', () => {
  assert.deepEqual(shape(buildTree(rs)), [
    [0, 'host', 'p.io', '', 4], [1, 'dir', 'api/', '', 3], [2, 'leaf', 'member/list', 'POST', 1], [2, 'leaf', 'order/{n}', 'GET', 2], [1, 'leaf', 'main', 'GET', 1],
    [0, 'other', 'Other hosts (1)', '', 1], [1, 'host', 'cdn.io', '', 1]]);
});

test('가지마다 고를 열쇠가 있다', () => {
  assert.deepEqual(buildTree(rs).map((n) => n.key),
    ['h:p.io', 'd:p.io /api', 't:POST p.io /api/member/list', 't:GET p.io /api/order/{n}', 't:GET p.io /main', 'other', 'h:cdn.io']);
});

test('첫 마디 아래에 틀이 하나뿐이면 폴더를 만들지 않는다', () => {
  const tree = buildTree([r('GET', 'https://p.io/'), r('GET', 'https://p.io/board/list'), r('POST', 'https://p.io/board/list'), r('GET', 'https://p.io/about/us')]);
  assert.deepEqual(shape(tree), [
    [0, 'host', 'p.io', '', 4], [1, 'dir', 'board/', '', 2], [2, 'leaf', 'list', 'GET', 1], [2, 'leaf', 'list', 'POST', 1],
    [1, 'leaf', '/', 'GET', 1], [1, 'leaf', 'about/us', 'GET', 1]]);
});

test('접은 가지의 아래는 내지 않는다', () => {
  assert.deepEqual(shape(buildTree(rs, { toggled: new Set(['d:p.io /api', 'other']) })), [
    [0, 'host', 'p.io', '', 4], [1, 'dir', 'api/', '', 3], [1, 'leaf', 'main', 'GET', 1], [0, 'other', 'Other hosts (1)', '', 1]]);
  assert.equal(buildTree(rs, { toggled: new Set(['d:p.io /api']) })[1].open, false);
  assert.equal(buildTree(rs)[1].open, true);
});

test('범위 밖 호스트는 접힌 채 나오고, 펴면 경로가 보인다', () => {
  const tree = buildTree(rs, { toggled: new Set(['h:cdn.io']) });
  assert.deepEqual(shape(tree).slice(-2), [[1, 'host', 'cdn.io', '', 1], [2, 'leaf', 'a.js', 'GET', 1]]);
});

test('범위 밖 요청이 없으면 Other hosts 가 없다', () => {
  assert.equal(buildTree(rs.filter((x) => x.inScope)).some((n) => n.kind === 'other'), false);
  assert.deepEqual(buildTree([]), []);
});

test('나무와 검색으로 거른다', () => {
  assert.equal(filterRecords(rs, { treeKey: 't:GET p.io /api/order/{n}', search: '' }).length, 2);
  assert.deepEqual(filterRecords(rs, { treeKey: 'd:p.io /api', search: 'member' }).map((x) => x.path), ['/api/member/list']);
  assert.equal(filterRecords(rs, { treeKey: null, search: '' }).length, 4);   // 범위 밖은 그 가지를 골랐을 때만 보인다
  assert.deepEqual(filterRecords(rs, { treeKey: 'other', search: '' }).map((x) => x.host), ['cdn.io']);
  assert.deepEqual(filterRecords(rs, { treeKey: 'h:cdn.io', search: '' }).map((x) => x.path), ['/a.js']);
  assert.equal(filterRecords(rs, { treeKey: 'h:p.io', search: '' }).length, 4);
});

test('검색은 메서드, 주소, 상태를 본다', () => {
  const list = [r('GET', 'https://p.io/a', true, { status: 404 }), r('POST', 'https://p.io/b')];
  assert.deepEqual(filterRecords(list, { treeKey: null, search: 'post' }).map((x) => x.path), ['/b']);
  assert.deepEqual(filterRecords(list, { treeKey: null, search: '404' }).map((x) => x.path), ['/a']);
  assert.deepEqual(filterRecords(list, { treeKey: null, search: 'P.IO/A' }).map((x) => x.path), ['/a']);
});

test('불리지 않은 주소는 범위 안 호스트 아래에 흐린 잎으로 올린다', () => {
  const tree = buildTree(rs, { uncalled: [{ template: 'GET p.io /api/order/save', kind: 'api' }, { template: 'GET p.io /board/list.do', kind: 'page' }, { template: 'GET new.io /x/y', kind: 'api' }] });
  assert.deepEqual(tree.map((n) => [n.depth, n.kind, n.label, n.method || '', n.count, !!n.ghost]), [
    [0, 'host', 'p.io', '', 4, false], [1, 'dir', 'api/', '', 3, false], [2, 'leaf', 'member/list', 'POST', 1, false], [2, 'leaf', 'order/save', '', 0, true], [2, 'leaf', 'order/{n}', 'GET', 2, false],
    [1, 'leaf', 'board/list.do', '', 0, true], [1, 'leaf', 'main', 'GET', 1, false],
    [0, 'host', 'new.io', '', 0, false], [1, 'leaf', 'x/y', '', 0, true],
    [0, 'other', 'Other hosts (1)', '', 1, false], [1, 'host', 'cdn.io', '', 1, false]]);
  assert.equal(tree[3].key, 'u:p.io /api/order/save');
});

test('검색은 요청의 메모도 본다', () => {
  const rs = [{ id: 1, inScope: true, method: 'GET', url: 'https://h.io/a', status: 200, note: 'IDOR 의심' }, { id: 2, inScope: true, method: 'GET', url: 'https://h.io/b', status: 200, note: '' }];
  assert.deepEqual(filterRecords(rs, { search: 'idor' }).map((r) => r.id), [1]);
});

test('검색은 경로와 요청·응답 본문의 글도 본다. 대소문자는 가리지 않고, 기호는 글자 그대로 찾는다', () => {
  const base = { inScope: true, method: 'POST', status: 200 };
  const rs = [
    { ...base, id: 1, url: 'https://h.io/member/list', reqBody: null, body: null },
    { ...base, id: 2, url: 'https://h.io/a', reqBody: 'userId=Hong&x=a.b(1)', body: '{"ok":true}' },
    { ...base, id: 3, url: 'https://h.io/b', reqBody: null, body: '{"owner":"김철수","role":"ADMIN"}' },
  ];
  const ids = (search) => filterRecords(rs, { search }).map((r) => r.id);
  assert.deepEqual(ids('/member/'), [1]);
  assert.deepEqual(ids('userid=hong'), [2]);
  assert.deepEqual(ids('김철수'), [3]);
  assert.deepEqual(ids('admin'), [3]);
  assert.deepEqual(ids('a.b(1)'), [2]);
  assert.deepEqual(ids('a.b(2)'), []);
  assert.deepEqual(ids('null'), []);       // 본문이 없는 것을 글로 읽지 않는다
});

test('폴더와 이름이 같은 주소(/api)는 그 폴더 아래에 제 이름으로 보인다("/"는 /api/ 다)', () => {
  const rs = ['/api', '/api/', '/api/list'].map((p, i) => ({ id: i + 1, inScope: true, method: 'GET', host: 'h.io', url: `https://h.io${p}`, template: `GET h.io ${p}`, hits: [] }));
  const nodes = buildTree(rs).filter((n) => n.kind === 'leaf').map((n) => n.label);
  assert.deepEqual(nodes, ['/', 'api', 'list']);
});

test('유형으로 거른다: 숨긴 묶음의 요청은 빠진다. 모르는 유형은 기타다', () => {
  const rs = ['document', 'xhr', 'fetch', 'script', 'stylesheet', 'image', 'font', 'media', 'websocket', 'other', undefined]
    .map((type, i) => ({ id: i, type, method: 'GET', url: `https://p.io/${i}`, host: 'p.io', template: `GET p.io /${i}`, status: 200, inScope: true }));
  const left = (hideTypes) => filterRecords(rs, { treeKey: null, search: '', hideTypes }).map((r) => r.type);
  assert.equal(left([]).length, 11);
  assert.deepEqual(left(['image', 'font', 'style', 'media', 'script', 'other']), ['document', 'xhr', 'fetch']);
  assert.deepEqual(left(['doc', 'api', 'script', 'style', 'image', 'font', 'media']), ['websocket', 'other', undefined]);
  assert.deepEqual(TYPE_GROUPS.map((g) => g.id), ['doc', 'api', 'script', 'style', 'image', 'font', 'media', 'other']);
});

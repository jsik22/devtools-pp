// 왼쪽 나무의 모양을 셈한다(순수). 호스트 아래에 경로 틀을 묶는다.
// 범위 안의 요청이 하나라도 있는 호스트는 위에, 나머지는 "Other hosts" 아래에 둔다.
import { dotsOf } from './spots.js';
import { t } from '../lib/lang.js';

const BIT = { exposed: 1, config: 2, testing: 4, custom: 8 };
const bitsOf = (record) => dotsOf(record).reduce((bits, group) => bits | BIT[group], 0);
const dotsFrom = (bits) => Object.keys(BIT).filter((group) => bits & BIT[group]);

function pathOf(template) {
  return template.slice(template.indexOf(' ', template.indexOf(' ') + 1) + 1);   // 'GET host /path' → '/path'
}

function firstSegment(path) {
  const end = path.indexOf('/', 1);
  return end < 0 ? path.slice(1) : path.slice(1, end);
}

const byLabel = (a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : (a.method || '') < (b.method || '') ? -1 : 1);

// 열림의 기본값: 범위 안 호스트·폴더·Other hosts 는 열림, Other 아래의 호스트는 닫힘. toggled 는 그것을 뒤집은 열쇠들.
// uncalled: 스크립트에 적혀 있으나 한 번도 불리지 않은 주소 [{ template }]. 범위 안 호스트 아래에 흐린 잎(ghost)으로 올린다.
export function buildTree(records, { toggled = new Set(), uncalled = [] } = {}) {
  const hosts = new Map();   // host → { main, count, templates: Map<template, { method, path, count }> }
  for (const r of records) {
    let host = hosts.get(r.host);
    if (!host) { host = { main: false, count: 0, bits: 0, templates: new Map() }; hosts.set(r.host, host); }
    const bits = bitsOf(r);          // 걸린 발견의 묶음. 가지에 점으로 찍는다
    host.bits |= bits;
    if (r.inScope) host.main = true;
    host.count += 1;
    let leaf = host.templates.get(r.template);
    if (!leaf) { leaf = { method: r.method, path: pathOf(r.template), count: 0, bits: 0 }; host.templates.set(r.template, leaf); }
    leaf.count += 1;
    leaf.bits |= bits;
  }

  for (const u of uncalled) {
    const [, name, path] = u.template.split(' ');
    let host = hosts.get(name);
    if (!host) { host = { main: true, count: 0, bits: 0, templates: new Map() }; hosts.set(name, host); }
    if (!host.main) continue;
    (host.ghosts ||= []).push(path);
  }

  const out = [];
  const isOpen = (key, byDefault) => (toggled.has(key) ? !byDefault : byDefault);

  function leaves(hostName, host, depth, grouped) {
    const dirs = new Map();     // 첫 마디 → 잎들
    const flat = [];
    for (const [template, leaf] of host.templates) {
      const seg = firstSegment(leaf.path);
      const node = { key: `t:${template}`, depth, kind: 'leaf', method: leaf.method, count: leaf.count, open: false, seg, path: leaf.path, bits: leaf.bits };
      if (grouped && seg) { if (!dirs.has(seg)) dirs.set(seg, []); dirs.get(seg).push(node); } else flat.push(node);
    }
    for (const path of host.ghosts || []) {
      const seg = firstSegment(path);
      const node = { key: `u:${hostName} ${path}`, depth, kind: 'leaf', ghost: true, count: 0, open: false, seg, path, bits: 0 };
      if (seg) { if (!dirs.has(seg)) dirs.set(seg, []); dirs.get(seg).push(node); } else flat.push(node);
    }
    const dirNodes = [];
    for (const [seg, list] of dirs) {
      if (list.length < 2) { flat.push(list[0]); continue; }   // 틀이 하나뿐이면 폴더를 만들지 않는다
      dirNodes.push({ seg, list });
    }
    dirNodes.sort((a, b) => (a.seg < b.seg ? -1 : 1));
    for (const { seg, list } of dirNodes) {
      const key = `d:${hostName} /${seg}`;
      const open = isOpen(key, true);
      out.push({ key, depth, kind: 'dir', label: `${seg}/`, count: list.reduce((n, l) => n + l.count, 0), open, bits: list.reduce((n, l) => n | l.bits, 0) });
      if (!open) continue;
      for (const leaf of list) { leaf.depth = depth + 1; leaf.label = leaf.path === `/${seg}` ? seg : leaf.path.slice(seg.length + 2) || '/'; }      // /api 는 'api', /api/ 는 '/'
      list.sort(byLabel);
      out.push(...list);
    }
    for (const leaf of flat) leaf.label = leaf.path === '/' ? '/' : leaf.path.slice(1);
    flat.sort(byLabel);
    out.push(...flat);
  }

  const others = [];
  for (const [name, host] of hosts) {
    if (!host.main) { others.push([name, host]); continue; }
    const key = `h:${name}`;
    const open = isOpen(key, true);
    out.push({ key, depth: 0, kind: 'host', label: name, count: host.count, open, bits: host.bits });
    if (open) leaves(name, host, 1, true);
  }

  if (others.length) {
    others.sort((a, b) => (a[0] < b[0] ? -1 : 1));
    const open = isOpen('other', true);
    out.push({ key: 'other', depth: 0, kind: 'other', label: t(`Other hosts (${others.length})`, `다른 호스트 (${others.length})`), count: others.reduce((n, o) => n + o[1].count, 0), open });
    if (open) {
      for (const [name, host] of others) {
        const key = `h:${name}`;
        const hostOpen = isOpen(key, false);
        out.push({ key, depth: 1, kind: 'host', label: name, count: host.count, open: hostOpen, outside: true, bits: host.bits });
        if (hostOpen) leaves(name, host, 2, false);
      }
    }
  }
  for (const node of out) {
    if (node.bits) node.dots = dotsFrom(node.bits);
    delete node.seg; delete node.path; delete node.bits;
  }
  return out;
}

// 나무에서 고른 가지와 검색어로 요청을 거른다. 고른 것이 없으면 범위 안의 요청 전부다.
// 요청 목록에서 유형으로 거르는 묶음. types 는 캡처가 적는 유형(소문자). 어디에도 없는 유형은 기타다.
export const TYPE_GROUPS = [
  { id: 'doc', en: 'Document', ko: '문서', types: ['document'] },
  { id: 'api', en: 'XHR / Fetch', ko: 'XHR · Fetch', types: ['xhr', 'fetch'] },
  { id: 'script', en: 'Script', ko: '스크립트', types: ['script'] },
  { id: 'style', en: 'Stylesheet', ko: '스타일', types: ['stylesheet'] },
  { id: 'image', en: 'Image', ko: '이미지', types: ['image'] },
  { id: 'font', en: 'Font', ko: '폰트', types: ['font'] },
  { id: 'media', en: 'Media', ko: '미디어', types: ['media'] },
  { id: 'other', en: 'Other', ko: '기타', types: [] },
];
const GROUP_OF = new Map(TYPE_GROUPS.flatMap((g) => g.types.map((type) => [type, g.id])));

// hideTypes: 숨길 유형 묶음의 id 들
export function filterRecords(records, { treeKey = null, search = '', hideTypes = [] } = {}) {
  let inTree;
  if (!treeKey) inTree = (r) => r.inScope;
  else if (treeKey === 'other') {
    const main = new Set();
    for (const r of records) if (r.inScope) main.add(r.host);
    inTree = (r) => !main.has(r.host);
  } else if (treeKey.startsWith('h:')) {
    const host = treeKey.slice(2);
    inTree = (r) => r.host === host;
  } else if (treeKey.startsWith('d:')) {
    const cut = treeKey.indexOf(' /');
    const host = treeKey.slice(2, cut);
    const seg = treeKey.slice(cut + 2);
    inTree = (r) => r.host === host && firstSegment(pathOf(r.template)) === seg;
  } else if (treeKey.startsWith('t:')) {
    const template = treeKey.slice(2);
    inTree = (r) => r.template === template;
  } else inTree = () => false;
  const hidden = new Set(hideTypes || []);
  const pick = hidden.size ? (r) => inTree(r) && !hidden.has(GROUP_OF.get(r.type) || 'other') : inTree;

  const q = String(search || '').trim();
  if (!q) return records.filter(pick);
  // 본문은 클 수 있어 소문자 사본을 만들지 않고 정규식으로 찾는다
  const found = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  return records.filter((r) => pick(r) && (found.test(`${r.method} ${r.url} ${r.status} ${r.note || ''}`) || found.test(r.reqBody || '') || found.test(r.body || '')));
}

// 나무에서 고른 가지에 드는 발견인지 가리는 함수. 호스트를 고르면 그 호스트의 것 전부, 폴더나 틀을 고르면 그 주소의 것이다.
export function filterFindings(treeKey) {
  if (!treeKey) return () => true;
  if (treeKey.startsWith('h:')) {
    const host = treeKey.slice(2);
    return (f) => f.host === host;
  }
  if (treeKey.startsWith('d:')) {
    const cut = treeKey.indexOf(' /');
    const host = treeKey.slice(2, cut);
    const seg = treeKey.slice(cut + 2);
    return (f) => f.host === host && f.place.split(' ').length === 3 && firstSegment(pathOf(f.place)) === seg;
  }
  if (treeKey.startsWith('t:')) {
    const template = treeKey.slice(2);
    return (f) => f.place === template;
  }
  return () => false;       // Other hosts: 범위 밖의 요청은 훑지 않는다
}

// 점검 결과 보고서: 발견과 판정, 잡은 자리를 HTML 파일 하나로 짓는다. 순수.
// 싣는 것: 머리(호스트·시각·범위), 요약, 정탐과 미판정인 발견(값·요청·잡은 자리·메모), 모든 화면에 나오는 값.
// 싣지 않는 것: 오탐과 해당 없음(건수만), 요청·응답의 원문 전체(JSON 내보내기가 맡는다). 값은 가리지 않는다.
// 캡처한 글은 모두 esc 를 거친다. 스크립트와 바깥 자원은 넣지 않는다.
import { splitUrl } from './url.js';
import { splitLines, lineIndexOf } from './lines.js';
import { spotsOf } from '../views/spots.js';
import { t, count, getLang } from './lang.js';

const MAX_VALUES = 50;
const MAX_REQUESTS = 20;
const MAX_SPOTS = 3;
const AROUND = 3;          // 잡힌 줄의 앞뒤 줄 수
const LONG = 300;          // 이보다 긴 줄은 자른다
const NEAR = 150;          // 긴 줄에서 잡힌 값 앞뒤로 남기는 글자 수
const two = (n) => String(n).padStart(2, '0');
const stamp = (d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (text) => String(text ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
const more = (n) => (n > 0 ? `<p class="dim">${esc(t(`and ${n} more`, `외 ${n}개`))}</p>` : '');

const STYLE = `
body { font: 14px/1.6 -apple-system, "Segoe UI", "Malgun Gothic", sans-serif; color: #1f2328; max-width: 1080px; margin: 24px auto; padding: 0 20px; }
h1 { font-size: 20px; margin: 0 0 4px; } h2 { font-size: 16px; margin: 28px 0 8px; border-bottom: 1px solid #d0d7de; padding-bottom: 4px; }
h3 { font-size: 13px; margin: 14px 0 4px; }
table { width: 100%; border-collapse: collapse; margin: 4px 0; }
th, td { text-align: left; vertical-align: top; padding: 3px 8px; border-bottom: 1px solid #eaeef2; word-break: break-all; }
th:first-child, td:first-child { white-space: nowrap; word-break: normal; }
details { border: 1px solid #d0d7de; border-radius: 6px; margin: 8px 0; padding: 0 12px; }
details[open] { padding-bottom: 10px; }
summary { cursor: pointer; padding: 8px 0; font-weight: 600; }
summary .place { font-weight: 400; }
pre { background: #f6f8fa; border-radius: 6px; padding: 8px 10px; margin: 4px 0 10px; white-space: pre-wrap; word-break: break-all; font: 12px/1.5 ui-monospace, Menlo, Consolas, monospace; }
mark { background: #ffd33d; padding: 0 1px; }
.mono { font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 12px; }
.dim { color: #656d76; } .kind, .verdict { display: inline-block; font-size: 11px; font-weight: 600; border-radius: 10px; padding: 0 8px; margin-right: 6px; }
.kind { background: #ddf4ff; color: #0969da; } .verdict.tp { background: #dafbe1; color: #1a7f37; } .verdict.none { background: #eaeef2; color: #57606a; }
.where { margin: 8px 0 0; }
`;

// 파일 이름: devtools-pp-report-<호스트>-YYYYMMDD-HHMM.html
export function reportName(page, now = new Date()) {
  const host = splitUrl(page)?.host?.replace(/[^\w.-]/g, '_') || '';
  return `devtools-pp-report-${host ? `${host}-` : ''}${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}.html`;
}

// 자리가 가리키는 글: { text, lead }. lead 는 헤더 줄의 '이름: '. 글이 없으면 null.
function partOf(record, mark) {
  if (mark.part === 'req.url') return { text: record.url, lead: '' };
  if (mark.part === 'req.body') return { text: record.reqBody, lead: '' };
  if (mark.part === 'res.body') return { text: record.body, lead: '' };
  const pair = (mark.part === 'req.header' ? record.reqHeaders : record.resHeaders)?.[mark.index];
  return pair ? { text: pair[1], lead: `${pair[0]}: ` } : null;
}

// 그 자리에 실을 글이 있는가(본문을 남기지 않은 기록, 사라진 헤더는 없다).
function hasText(record, mark) {
  const part = record && mark ? partOf(record, mark) : null;
  return !!part && typeof part.text === 'string' && part.text !== '';
}

// 잡힌 줄의 앞뒤 줄을 싣고 잡힌 값을 칠한다. hasText 가 참인 자리에만 부른다.
function excerpt(record, mark) {
  const { text, lead } = partOf(record, mark);
  const lines = splitLines(text, Infinity);
  const at = lineIndexOf(lines, mark.start);
  const out = [];
  for (let i = Math.max(0, at - AROUND); i <= Math.min(lines.length - 1, at + AROUND); i++) {
    const line = lines[i];
    if (i !== at) {
      out.push(esc(text.slice(line.start, Math.min(line.end, line.start + LONG))) + (line.end - line.start > LONG ? '…' : ''));
      continue;
    }
    const start = Math.min(Math.max(mark.start, line.start), line.end);
    const end = Math.min(Math.max(mark.end, start), line.end);
    const long = line.end - line.start > LONG;
    const from = long ? Math.max(line.start, start - NEAR) : line.start;
    const to = long ? Math.min(line.end, end + NEAR) : line.end;
    const shown = Math.min(end, start + LONG);       // 잡힌 값이 길면 값도 자른다(줄 전체를 잡는 내 규칙)
    out.push(`${from > line.start ? '…' : ''}${esc(lead)}${esc(text.slice(from, start))}<mark>${esc(text.slice(start, shown))}${shown < end ? '…' : ''}</mark>${esc(text.slice(end, to))}${to < line.end ? '…' : ''}`);
  }
  return out.join('\n');
}

function findingBlock(f, verdict, byId) {
  const records = f.records.map((id) => byId.get(id)).filter(Boolean);
  // 발췌는 실을 자리(앞의 몇 곳)에만 만든다. 나머지는 수만 센다
  const spots = spotsOf(f, { get: (id) => byId.get(id) }).filter((s) => hasText(byId.get(s.recordId), s.mark));
  const notes = records.filter((r) => r.note);
  const values = f.values || [];
  const parts = [
    f.why ? `<p>${esc(f.why)}</p>` : '',
    f.tag?.text ? `<p class="dim">${esc(f.tag.text)}</p>` : '',
  ];
  if (values.length) {
    parts.push(`<h3>${esc(t('Values', '잡은 값'))} (${values.length})</h3><table>`,
      ...values.slice(0, MAX_VALUES).map(([kind, value]) => `<tr><td class="dim">${esc(kind)}</td><td class="mono">${esc(value)}</td></tr>`),
      '</table>', more(values.length - MAX_VALUES));
  }
  if (records.length) {
    parts.push(`<h3>${esc(t('Requests', '요청'))} (${records.length})</h3><table>`,
      ...records.slice(0, MAX_REQUESTS).map((r) => `<tr><td>#${r.id}</td><td>${esc(r.method)}</td><td class="mono">${esc(r.url)}</td><td>${esc(r.status || '—')}</td><td class="dim">${esc(r.time ? stamp(new Date(r.time)) : '')}</td></tr>`),
      '</table>', more(records.length - MAX_REQUESTS));
  }
  if (spots.length) {
    parts.push(`<h3>${esc(t('Where it was caught', '잡은 자리'))} (${spots.length})</h3>`,
      ...spots.slice(0, MAX_SPOTS).map((s) => `<p class="where dim">#${s.recordId}</p><pre>${excerpt(byId.get(s.recordId), s.mark)}</pre>`), more(spots.length - MAX_SPOTS));
  }
  if (notes.length) {
    parts.push(`<h3>${esc(t('Notes', '메모'))}</h3>`, ...notes.map((r) => `<p>#${r.id}: ${esc(r.note)}</p>`));
  }
  const label = verdict === 'tp' ? `<span class="verdict tp">${esc(t('✔ confirmed', '✔ 정탐'))}</span>` : `<span class="verdict none">${esc(t('not judged', '미판정'))}</span>`;
  return `<details${verdict === 'tp' ? ' open' : ''}>\n<summary><span class="kind">${esc(f.kind)}</span>${label}${esc(f.title)} <span class="place mono dim">${esc(f.place)}</span></summary>\n${parts.filter(Boolean).join('\n')}\n</details>`;
}

// findings 는 createFindings().list() 가 준 것, verdictOf(key) 는 'tp'·'fp'·'na'·''.
// { html, shown(본문에 실은 발견 수), setAside(오탐·해당 없음 수) } 를 준다.
export function reportFile({ records = [], findings, verdictOf = () => '', scope = '', page = '', extensionVersion = '', now = new Date() }) {
  const byId = new Map(records.map((r) => [r.id, r]));
  const tally = { tp: 0, '': 0, fp: 0, na: 0 };
  const sections = [];
  for (const group of findings?.groups || []) {
    const blocks = [];
    for (const f of group.findings) {
      const verdict = verdictOf(f.key) || '';
      tally[verdict] = (tally[verdict] || 0) + 1;
      if (verdict === 'tp' || verdict === '') blocks.push(findingBlock(f, verdict, byId));
    }
    if (blocks.length) sections.push(`<h2>${esc(group.title)} (${blocks.length})</h2>`, ...blocks);
  }
  const shown = tally.tp + tally[''];
  const setAside = tally.fp + tally.na;
  const host = splitUrl(page)?.host || splitUrl(records[0]?.url || '')?.host || '';
  const times = records.map((r) => (r.time ? Date.parse(r.time) : NaN)).filter(Number.isFinite);
  const span = times.length ? `${stamp(new Date(Math.min(...times)))} – ${stamp(new Date(Math.max(...times)))}` : '—';
  const crawled = records.reduce((n, r) => n + (r.by === 'crawl' ? 1 : 0), 0);
  const row = (name, value) => `<tr><td class="dim">${esc(name)}</td><td>${value}</td></tr>`;
  const common = findings?.common || [];
  const title = `${t('Check results', '점검 결과')}${host ? ` — ${host}` : ''}`;

  const html = [
    '<!doctype html>', `<html lang="${getLang()}">`, '<head>', '<meta charset="utf-8">', `<title>${esc(title)}</title>`, `<style>${STYLE}</style>`, '</head>', '<body>',
    `<h1>${esc(title)}</h1>`,
    `<p class="dim">${esc(t('Made', '만든 시각'))} ${esc(stamp(now))} · DevTools++ ${esc(extensionVersion)}</p>`,
    '<table>',
    row(t('Page', '점검 주소'), `<span class="mono">${esc(page || '—')}</span>`),
    row(t('Scope', '범위'), `<span class="mono">${esc(scope || t('(empty: everything)', '(비어 있음: 전부)'))}</span>`),
    row(t('Checked', '점검한 시간'), esc(span)),
    row(t('Requests', '요청'), esc(`${count(records.length, 'request', '요청')} · ${t(`${crawled} by crawl`, `크롤 ${crawled}`)}`)),
    row(t('Findings', '발견'), esc(t(`${shown} listed: ${tally.tp} confirmed, ${tally['']} not judged`, `${shown}개: 정탐 ${tally.tp}, 미판정 ${tally['']}`))),
    row(t('Set aside', '제외'), esc(t(`${tally.fp} false positives, ${tally.na} N/A (not listed below)`, `오탐 ${tally.fp}, 해당 없음 ${tally.na} (아래 목록에 없음)`))),
    row(t('Masking', '가림'), esc(t('None. Values are shown as captured.', '없음. 값은 캡처한 그대로입니다.'))),
    '</table>',
    ...(shown ? sections : [`<p>${esc(t('No findings.', '발견 없음.'))}</p>`]),
    common.length ? `<h2>${esc(t('Left out', '발견에서 뺀 것'))}</h2>\n<details>\n<summary>${esc(t(`Values on every page (${common.length})`, `모든 화면에 나오는 값 (${common.length})`))}</summary>\n<table>${
      common.map((c) => `<tr><td class="dim">${esc(c.kind)}</td><td class="mono">${esc(c.value)}</td><td class="dim">${esc(`${t(`${c.pages} pages`, `화면 ${c.pages}개`)} · ${c.host}`)}</td></tr>`).join('')}</table>\n</details>` : '',
    '</body>', '</html>',
  ].filter(Boolean).join('\n');
  return { html, shown, setAside };
}

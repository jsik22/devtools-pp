// 발견 묶기: 기록마다 잡은 것(Hit)을 (규칙, 자리)로 묶고, 다 모아야 알 수 있는 것을 걷어 낸다. 순수.
// 가진 것은 기록별로 훑은 결과뿐이고, 목록은 달라졌을 때만 다시 셈한다.
import { RULES, GROUPS } from './rules.js';
import { tagOf } from './screen.js';
import { ruleKey, customDef } from './custom.js';

const PII_RULES = new Set(['rrn', 'card', 'phone', 'email', 'name', 'address', 'birth']);
const HOST_RULES = new Set(['version', 'header-internal', 'cors', 'cache', 'cookie']);
// 전화번호·이메일 값이 HTML 문서 틀 다섯 개 이상에, 그리고 그 호스트 문서 틀의 절반 이상에 똑같이 나오면
// 사이트의 공통 영역(바닥글의 대표전화)으로 보고 뺀다. 주민등록번호·이름 같은 것은 빼지 않는다.
const COMMON_MIN = 5;
const SERVER_MARKERS = ['WEB-INF', '/webapps/'];
const ORDER = Object.fromEntries(Object.keys(RULES).map((rule, i) => [rule, i]));
const SEP = '\u0000';

export function createFindings() {
  const scans = new Map();        // 기록 번호 → { host, template, root, hits, doc, contacts }
  const outcomes = new Map();     // 기록 번호 → 화면 대조 결과
  let seen = null;                // markSeen 때 있던 발견의 열쇠
  let cached = null;
  let custom = new Map();         // 내 규칙: 'custom:<id>' → 규칙 정의(RULES 와 같은 꼴)

  function build() {
    const documents = new Map();  // 호스트 → 문서 틀
    const shared = new Map();     // 호스트·종류·값 → 그 값이 적힌 문서 틀
    const roots = new Map();      // 호스트 → 요청 경로의 첫 마디
    for (const s of scans.values()) {
      if (!roots.has(s.host)) roots.set(s.host, new Set());
      roots.get(s.host).add(s.root);
      if (!s.doc) continue;
      if (!documents.has(s.host)) documents.set(s.host, new Set());
      documents.get(s.host).add(s.template);
      for (const [kind, value] of s.contacts) {
        const key = s.host + SEP + kind + SEP + value;
        if (!shared.has(key)) shared.set(key, new Set());
        shared.get(key).add(s.template);
      }
    }
    const common = new Map();
    for (const [key, templates] of shared) {
      if (templates.size >= COMMON_MIN && 2 * templates.size >= documents.get(key.split(SEP)[0]).size) common.set(key, templates.size);
    }
    const isCommon = (host, pair) => common.has(host + SEP + pair[0] + SEP + pair[1]);
    // 사이트가 주소로 쓰는 첫 마디(/home/…) 아래면 서버 경로가 아니라 사이트 주소다
    const sitePath = (host, value) => value.startsWith('/') && (roots.get(host) || new Set()).has(value.split('/')[1])
      && !SERVER_MARKERS.some((m) => value.includes(m));

    const found = new Map();
    for (const id of [...scans.keys()].sort((a, b) => a - b)) {
      const s = scans.get(id);
      // 공통 값을 걷어 낸 뒤에도 사람을 가리키는 값이 남아야 그 응답의 개인정보를 센다
      const personal = s.hits.some((h) => PII_RULES.has(h.rule)
        && h.values.some((pair) => !isCommon(s.host, pair) && !(h.info.weak || []).includes(pair[1])));
      // 화면에 보인 적 없는 권한·내부용 이름의 칸은 대조 결과에서 나온다
      const named = outcomes.get(id)?.named || [];
      const hits = named.length ? [...s.hits, { rule: 'field', place: s.template, values: named.map((path) => ['field', path]), info: {} }] : s.hits;
      for (const hit of hits) {
        let values = hit.values;
        if (PII_RULES.has(hit.rule)) {
          if (!personal) continue;
          values = values.filter((pair) => !isCommon(s.host, pair));
          if (!values.length) continue;
        } else if (hit.rule === 'cache') {
          values = values.filter((pair) => !isCommon(s.host, pair));
          if (!values.length) continue;
        } else if (hit.rule === 'internal' || hit.rule === 'comment') {
          values = values.filter((pair) => !(pair[0] === 'server_path' && sitePath(s.host, pair[1])));
          if (!values.length) continue;
        }
        const key = `${hit.rule} ${hit.place}`;
        let f = found.get(key);
        if (!f) {
          f = { key, rule: hit.rule, place: hit.place, records: [], values: [], infos: [], has: new Set() };
          found.set(key, f);
        }
        if (f.records[f.records.length - 1] !== id) f.records.push(id);
        f.infos.push(hit.info || {});
        for (const pair of values) {
          const k = pair[0] + SEP + pair[1];
          if (!f.has.has(k)) { f.has.add(k); f.values.push(pair); }
        }
      }
    }

    const groups = GROUPS.map((g) => ({ id: g.id, title: g.title(), hint: g.hint(), findings: [] }));
    for (const f of found.values()) {
      const def = RULES[f.rule] || custom.get(f.rule);
      if (!def) continue;                  // 지운 내 규칙으로 잡았던 것
      const finding = {
        key: f.key, rule: f.rule, group: def.group, kind: def.kind, place: f.place,
        host: HOST_RULES.has(f.rule) ? f.place.split(' ')[0] : (f.place.split(' ')[1] || ''),
        records: f.records, distinct: f.values.length, values: f.values, infos: f.infos,
        tag: tagOf(f.records.map((id) => outcomes.get(id)), f.rule), isNew: seen !== null && !seen.has(f.key),
      };
      finding.title = def.title(finding);
      finding.why = def.why(finding);
      groups.find((g) => g.id === def.group).findings.push(finding);
    }
    for (const g of groups) g.findings.sort((a, b) => (ORDER[a.rule] ?? 999) - (ORDER[b.rule] ?? 999) || (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0) || (a.place < b.place ? -1 : a.place > b.place ? 1 : 0));
    const commonList = [...common].map(([key, pages]) => {
      const [host, kind, value] = key.split(SEP);
      return { host, kind, value, pages };
    }).sort((a, b) => b.pages - a.pages || (a.value < b.value ? -1 : 1));
    return { groups, common: commonList };
  }

  return {
    // record 는 기록, scanned 는 scanRecord 가 준 것이다.
    put(record, scanned) {
      const path = String(record.template || '').split(' ')[2] || '';
      scans.set(record.id, { host: record.host || '', template: record.template || '', root: path.startsWith('/') ? path.split('/')[1] : '',
        hits: scanned?.hits || [], doc: !!scanned?.doc, contacts: scanned?.contacts || [] });
      cached = null;
    },
    remove(recordId) {
      outcomes.delete(recordId);
      if (scans.delete(recordId)) cached = null;
    },
    // 기록 하나를 화면과 견준 결과(examine). 견주지 못했으면 null 이다.
    outcome(recordId, outcome) {
      if (outcome) outcomes.set(recordId, outcome); else outcomes.delete(recordId);
      cached = null;
    },
    clear() {
      scans.clear();
      outcomes.clear();
      cached = null;
    },
    // 화면 글의 언어가 바뀌었다. 제목과 까닭을 다시 짓게 한다.
    retitle() { cached = null; },
    // 내 규칙의 목록(normalizeRules 를 거친 것)
    setCustom(rules) {
      custom = new Map((rules || []).map((rule) => [ruleKey(rule), customDef(rule)]));
      cached = null;
    },
    list() {
      cached = cached || build();
      return cached;
    },
    // 지금 있는 발견을 본 것으로 친다. 이 뒤에 새로 생긴 발견에 NEW 가 붙는다(Crawl 을 시작할 때 부른다).
    markSeen() {
      seen = new Set(this.list().groups.flatMap((g) => g.findings.map((f) => f.key)));
      cached = null;
    },
  };
}

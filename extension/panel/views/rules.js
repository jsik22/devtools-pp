// 내 규칙 창: 기본 규칙이 모르는 꼴(기관의 사번 체계 따위)을 정규식이나 글로 적어 발견으로 잡게 한다.
// 캡처한 글과 사람이 적은 글은 글 노드로만 넣는다.
import { h, add, clear } from '../lib/dom.js';
import { t } from '../lib/lang.js';
import { checkPattern, matchesIn, whereText, patternText } from '../detect/custom.js';

// actions: { list() → 규칙의 목록, save(rules) }
export function mountRules(root, actions) {
  const box = h('div', { class: 'pop rules', id: 'rules', hidden: true });
  root.append(box);
  let editing = null;        // 고치는 규칙의 id(새 규칙이면 null)
  let draft = null;          // 적던 것: { name, pattern, regex, ignoreCase, where, sample }

  const blank = () => ({ name: '', pattern: '', regex: true, ignoreCase: false, where: { res: true, req: false, headers: false }, sample: '' });
  function close() { box.hidden = true; clear(box); }

  function patternError(code) {
    return { invalid: t('This is not a valid regular expression.', '쓸 수 없는 정규식입니다.'),
      'matches-empty': t('This matches empty text, so it would match everywhere. Make it require at least one character.', '빈 글에도 맞아 모든 자리가 잡힙니다. 한 글자 이상에 맞도록 고치세요.') }[code] || '';
  }

  function render() {
    const rules = actions.list();
    clear(box);
    const name = h('input', { class: 'rin', id: 'rule-name', value: draft.name, placeholder: t('Employee number', '사번'), maxLength: 60 });
    const pattern = h('input', { class: 'rin mono', id: 'rule-pattern', value: draft.pattern, spellcheck: false });
    const sample = h('textarea', { class: 'rin mono', id: 'rule-test', spellcheck: false, placeholder: t('Paste sample text here to see what the rule catches', '여기에 글을 붙여 넣으면 규칙이 무엇을 잡는지 보입니다') });
    sample.value = draft.sample;
    const error = h('div', { class: 'rerr', id: 'rule-error' });
    const found = h('div', { class: 'dim', id: 'rule-hits' });
    const save = h('button', { class: 'btn primary', id: 'rule-save' }, editing ? t('Save changes', '고친 것 저장') : t('Add rule', '규칙 추가'));
    const tick = (of, key, id, label) => h('label', { class: 'remember' }, h('input', { type: 'checkbox', id, checked: of[key], on: { change: (e) => { of[key] = e.target.checked; check(); } } }), label);

    function check() {
      pattern.placeholder = draft.regex ? String.raw`\bKM\d{6}\b` : 'internal-api';
      const code = draft.pattern ? checkPattern(draft.pattern, draft) : '';
      error.textContent = patternError(code);
      const ok = draft.name.trim() && draft.pattern && !code && (draft.where.res || draft.where.req || draft.where.headers);
      save.disabled = !ok;
      if (!draft.sample || !draft.pattern || code) { found.textContent = ''; return; }
      const spans = matchesIn(draft.sample, draft.pattern, undefined, draft);
      const values = [...new Set(spans.map(([start, end]) => draft.sample.slice(start, end)))];
      found.textContent = spans.length
        ? t(`Catches ${spans.length}: `, `${spans.length}곳을 잡습니다: `) + values.slice(0, 8).join(', ') + (values.length > 8 ? ' …' : '')
        : t('Catches nothing in this text.', '이 글에서는 잡는 것이 없습니다.');
    }
    name.addEventListener('input', () => { draft.name = name.value; check(); });
    pattern.addEventListener('input', () => { draft.pattern = pattern.value; check(); });
    sample.addEventListener('input', () => { draft.sample = sample.value; check(); });
    save.addEventListener('click', () => {
      const rule = { id: editing || `r${Date.now().toString(36)}`, name: draft.name.trim(), pattern: draft.pattern, regex: draft.regex, ignoreCase: draft.ignoreCase, where: { ...draft.where } };
      actions.save(editing ? rules.map((r) => (r.id === editing ? rule : r)) : [...rules, rule]);
      editing = null;
      draft = blank();
      render();
    });

    add(box,
      h('h3', null, t('My rules', '내 규칙')),
      h('p', { class: 'dim rules-lead' }, t('Write a regular expression, or plain text with “regular expression” off, for a shape the built-in rules do not know, such as your organization’s employee numbers. Matches show up under Findings. Requests already captured are checked again.',
        '기본 규칙이 모르는 꼴(기관의 사번 체계 등)을 정규식으로 적으세요. “정규식”을 끄면 글자 그대로 찾습니다. 잡힌 것은 발견에 나옵니다. 이미 모은 요청도 다시 살핍니다.')),
      rules.length ? h('div', { class: 'rules-list', id: 'rules-list' }, rules.map((r) => h('div', { class: `rules-row${r.id === editing ? ' sel' : ''}`, dataset: { id: r.id } },
        h('b', { title: r.name }, r.name), h('span', { class: 'mono', title: r.pattern }, patternText(r)), h('span', { class: 'dim' }, whereText(r.where)),
        h('button', { class: 'btn sm', dataset: { act: 'edit' }, on: { click: () => { editing = r.id; draft = { name: r.name, pattern: r.pattern, regex: r.regex, ignoreCase: r.ignoreCase, where: { ...r.where }, sample: draft.sample }; render(); } } }, t('Edit', '고치기')),
        h('button', { class: 'btn sm', dataset: { act: 'delete' }, on: { click: () => { actions.save(rules.filter((x) => x.id !== r.id)); if (editing === r.id) { editing = null; draft = blank(); } render(); } } }, t('Delete', '지우기'))))) : null,
      h('div', { class: 'rules-form' },
        h('label', null, t('Name', '이름')), name,
        h('label', null, t('Find', '찾을 것')), h('div', null, pattern,
          h('div', { class: 'rules-where' }, tick(draft, 'regex', 'rule-regex', t('regular expression', '정규식')), tick(draft, 'ignoreCase', 'rule-nocase', t('ignore case', '대소문자 무시'))), error),
        h('label', null, t('Look in', '볼 곳')), h('div', { class: 'rules-where' }, tick(draft.where, 'res', 'rule-res', t('response body', '응답 본문')), tick(draft.where, 'req', 'rule-req', t('request (URL, body)', '요청(주소·본문)')), tick(draft.where, 'headers', 'rule-headers', t('headers', '헤더'))),
        h('label', null, t('Try it', '시험')), h('div', null, sample, found)),
      h('div', { class: 'row' },
        editing ? h('button', { class: 'btn', id: 'rule-cancel', on: { click: () => { editing = null; draft = blank(); render(); } } }, t('Cancel edit', '고치기 취소')) : null,
        h('button', { class: 'btn', id: 'rules-close', on: { click: close } }, t('Close', '닫기')), save));
    check();
  }

  return {
    open() { draft = draft || blank(); render(); box.hidden = false; },
    close,
    get shown() { return !box.hidden; },
  };
}

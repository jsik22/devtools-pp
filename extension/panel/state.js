// 기록 저장소. 요청 기록과 화면 상태를 한곳에 두고, 바뀌면 듣는 쪽에 알린다.
// 사건: record(더함), changed(고침, id), removed(ids), cleared, ui(화면 상태가 바뀜).

export function createStore({ report = (error) => console.error(error) } = {}) {
  const records = [];            // 들어온 차례
  const byId = new Map();
  const listeners = new Map();   // 사건 이름 → Set<fn>
  let seq = 0;

  const store = {
    records,
    dropped: 0,                  // 상한 때문에 버린 요청의 수
    // selected: { type: 'finding', key, at } | { type: 'request', id } | null. findingGroup: 거르는 묶음(null 이면 전부)
    ui: { view: 'findings', selected: null, treeKey: null, search: '', hideTypes: [], findingGroup: null },

    get(id) { return byId.get(id); },

    add(record) {
      if (record.id == null) record.id = ++seq;
      else if (record.id > seq) seq = record.id;
      records.push(record);
      byId.set(record.id, record);
      store.emit('record', record);
      return record;
    },

    patch(id, fields) {
      const record = byId.get(id);
      if (!record) return undefined;
      Object.assign(record, fields);
      store.emit('changed', id);
      return record;
    },

    remove(ids) {
      const gone = new Set(ids);
      if (!gone.size) return;
      let keep = 0;
      for (const record of records) {
        if (gone.has(record.id)) byId.delete(record.id);
        else records[keep++] = record;
      }
      records.length = keep;
      store.emit('removed', [...gone]);
    },

    clear() {
      records.length = 0;
      byId.clear();
      store.dropped = 0;
      store.emit('cleared');
    },

    setUi(fields) {
      Object.assign(store.ui, fields);
      store.emit('ui');
    },

    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(fn);
      return () => listeners.get(event).delete(fn);
    },

    // 듣는 쪽 하나가 던져도 나머지는 불린다.
    emit(event, payload) {
      for (const fn of [...(listeners.get(event) || [])]) {
        try { fn(payload); } catch (error) { report(error); }
      }
    },
  };
  return store;
}

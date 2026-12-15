// 시험용 가짜 chrome: debugger, runtime.connect, tabs. 부른 것을 차례대로 적는다.
export function fakePort(name) {
  const listeners = { message: [], disconnect: [] };
  const port = {
    name,
    sent: [],
    open: true,
    postMessage(message) { if (!port.open) throw new Error('port closed'); port.sent.push(message); },
    onMessage: { addListener: (fn) => listeners.message.push(fn) },
    onDisconnect: { addListener: (fn) => listeners.disconnect.push(fn) },
    // 이쪽에서 끊는다(상대의 onDisconnect 는 시험이 따로 부른다)
    disconnect() { port.open = false; },
    // 상대가 끊었다: 듣는 쪽을 부르고, 돌려준 약속을 모아 준다
    drop() { port.open = false; return Promise.all(listeners.disconnect.map((fn) => fn(port))); },
    emit(message) { for (const fn of listeners.message) fn(message, port); },
  };
  return port;
}

export function fakeChrome({ fail = {} } = {}) {
  const log = [];
  const ports = [];
  const events = { onEvent: [], onDetach: [] };
  const event = (name) => ({ addListener: (fn) => events[name].push(fn), removeListener: (fn) => { events[name] = events[name].filter((f) => f !== fn); } });
  const call = (line, name) => {
    log.push(line);
    return fail[name] ? Promise.reject(new Error(fail[name])) : Promise.resolve({});
  };
  const chrome = {
    debugger: {
      attach: (target) => call(`attach ${target.tabId}`, 'attach'),
      detach: (target) => call(`detach ${target.tabId}`, 'detach'),
      sendCommand: (target, method, params) => call(`${method} ${params?.requestId ?? ''}${target.sessionId ? ` @${target.sessionId}` : ''}`.trim(), method),
      onEvent: event('onEvent'),
      onDetach: event('onDetach'),
    },
    runtime: { connect: ({ name }) => { const port = fakePort(name); ports.push(port); log.push(`connect ${name}`); return port; } },
    tabs: { update: (tabId, props) => call(`tabs.update ${tabId} ${props.url}`, 'tabs.update') },
  };
  return {
    chrome, log, ports,
    calls: (prefix) => log.filter((line) => line.startsWith(prefix)).length,
    port: () => ports[ports.length - 1],
    fire: (name, ...args) => { for (const fn of events[name]) fn(...args); },
  };
}

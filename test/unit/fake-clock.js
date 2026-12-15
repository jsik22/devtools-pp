// 시험용 가짜 시계. advance(ms) 로 시간을 보내면 그 사이의 타이머가 차례로 돈다.
export function fakeClock(start = 0) {
  let seq = 0;
  const timers = new Map();
  const clock = {
    t: start,
    now: () => clock.t,
    setTimeout(fn, ms) { timers.set(++seq, { at: clock.t + Math.max(ms, 0), fn }); return seq; },
    clearTimeout(id) { timers.delete(id); },
    advance(ms) {
      const end = clock.t + ms;
      for (;;) {
        let next = null;
        for (const [id, timer] of timers) if (timer.at <= end && (!next || timer.at < next.timer.at)) next = { id, timer };
        if (!next) break;
        timers.delete(next.id);
        clock.t = next.timer.at;
        next.timer.fn();
      }
      clock.t = end;
    },
    get pending() { return timers.size; },
  };
  return clock;
}

// 누를 것 고르기. 순수.
import { dangerWord } from './danger.js';

// 다음에 누를 요소. 링크, 이미 고른 것, 위험 낱말이 든 것, 비밀번호 폼의 단추, 같은 모양을 넉넉히 본 것은 건너뛴다.
// done: 고른 열쇠의 Set. counts: 모양 → 누른 수(Map).
export function pick(items, done, counts, perShape) {
  for (const it of items) {
    if (it.kind === 'link' || done.has(it.key) || it.password) continue;
    if (dangerWord(it.danger || '') || (counts.get(it.shape) || 0) >= perShape) continue;
    return it;
  }
  return null;
}

// 누른 것을 센다. 누를 때마다 새것이 나오는 모양(메뉴)은 계속 누르고, 같은 것만 나오는 모양(목록의 줄)은 멈추게 한다.
export function charge(counts, shape, novel) {
  const n = counts.get(shape) || 0;
  if (!(novel && n >= 1)) counts.set(shape, n + 1);
}

// 비밀번호 칸이 보이는 화면이 잇달아 나오는지 본다. 로그인해서 도는 중이라면 세션이 끊겼다는 표시다.
export function createSessionWatch(limit = 3) {
  let streak = 0;
  return {
    seen(passwordScreen) {
      streak = passwordScreen ? streak + 1 : 0;
      return streak >= limit;
    },
  };
}

// 요소를 눌러 일어난 일을 seen(Map)에 적는다. 다른 화면에서 눌러도 같으면 settled(Set)에 넣고 참을 준다. 그 뒤로는 누르지 않는다.
// 넘어간 곳이 같으면 로고나 메뉴이고, 막힌 요청이 같으면 화면마다 붙어 있는 단추(공유하기)다.
export function learn(seen, settled, key, outcome) {
  if (!seen.has(key)) {
    seen.set(key, outcome);
  } else if (seen.get(key) === outcome) {
    settled.add(key);
    return true;
  } else {
    seen.set(key, null);        // 화면마다 다른 일이 일어난다(검색, 다음 쪽). 계속 누른다
  }
  return false;
}

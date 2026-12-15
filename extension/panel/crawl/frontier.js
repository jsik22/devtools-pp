// 갈 곳 목록. 범위 안의 새 화면만 받고, 받지 않은 주소는 까닭별로 센다. 순수.
import { splitUrl } from '../lib/url.js';
import { WORDS } from '../lib/words.js';
import { crawlShape, looping, screenKey } from './shapes.js';
import { dangerWord, dangerInAddress } from './danger.js';

const SKIP_EXT = new Set(WORDS.skip_ext);
const JSESSION = /;jsessionid=[^/?#;]*/gi;

// inScope(url): 범위 안의 주소인가. perShape: 같은 모양의 화면을 받는 수.
export function createFrontier({ inScope, perShape = 3 }) {
  const seen = new Set();
  const shapes = new Map();     // 모양 → 받은 수
  const queue = [];
  const skipped = {};

  function refuse(url, text) {
    const u = splitUrl(url);
    if (!u || (u.scheme !== 'http' && u.scheme !== 'https')) return 'not a web address';
    if (!inScope(url)) return 'out of scope';
    if (dangerInAddress(u.pathname, u.search) || dangerWord(text)) return 'looks like logout or delete';
    const path = u.pathname.replace(JSESSION, '');
    const name = path.slice(path.lastIndexOf('/') + 1);
    if (name.includes('.') && SKIP_EXT.has(name.slice(name.lastIndexOf('.') + 1).toLowerCase())) return 'file';
    if (looping(path)) return 'endless path';
    if ((shapes.get(crawlShape(url)) || 0) >= perShape) return 'same shape';
    return '';
  }

  return {
    skipped,
    get size() { return queue.length; },
    // 갈 곳으로 받았으면 참. text 는 그 주소로 가는 요소에 적힌 글과 이름이다.
    add(url, text = '') {
      const key = screenKey(url);
      if (seen.has(key)) return false;
      seen.add(key);
      const reason = refuse(url, text);
      if (reason) { skipped[reason] = (skipped[reason] || 0) + 1; return false; }
      const shape = crawlShape(url);
      shapes.set(shape, (shapes.get(shape) || 0) + 1);
      queue.push(url);
      return true;
    },
    // 그 주소를 이미 본 것으로 적는다.
    mark(url) { seen.add(screenKey(url)); },
    // 먼저 받은 주소부터 준다(너비 우선).
    pop() { return queue.length ? queue.shift() : null; },
  };
}

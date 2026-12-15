// 기록 하나를 훑는다: 응답 규칙과 요청 쪽 힌트. 던지지 않는다. 순수.
import { sameSite } from '../lib/url.js';
import { scanResponse } from './response.js';
import { scanRequest } from './request.js';
import { scanCustom } from './custom.js';

// firstParty 는 검사 중인 화면의 호스트다. 요청 쪽 힌트는 그 사이트의 요청에만 낸다(광고·분석 요청의 id 를 거른다).
// 모르면(가져온 파일) 모두 낸다. custom 은 내 규칙의 목록이다.
export function scanRecord(record, { firstParty, custom } = {}) {
  try {
    const out = scanResponse(record);
    if (!firstParty || sameSite(record.host, firstParty)) out.hits.push(...scanRequest(record));
    if (custom?.length) out.hits.push(...scanCustom(record, custom));
    return out;
  } catch (e) {
    return { hits: [], pii: [], doc: false, contacts: [], error: String(e?.message || e) };
  }
}

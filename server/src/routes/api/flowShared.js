/**
 * routes/api/flowShared.js — 세 지도(데이터 흐름 · 통신 · 3단) 라우트가 같이 쓰는 입력 · 캐시 조각(v3.131.1).
 * dataFlow.js ↔ commMap.js 가 서로를 import 하지 않게 여기 둔다.
 */
import { listCollectors, registryLoadError } from '../../collector/registry.js';
import { summarizeRegistryError } from '../../util/registryCore.js';

/**
 * 수집 서버 등록부 — **못 읽었으면 그 사실을 sourceErrors 에 싣는다**(v3.131.1 · 세 지도 공용).
 *   `listCollectors()` 는 파일 손상 · 읽기 오류에서 던지지 않고 빈 목록을 돌려준다(collector/registry.js loadCollectors — 오류는 `registryLoadError()` 에 세운다).
 *   예전에는 `try/catch` 만 있어 그때 sourceErrors 가 비었고, 지도는 표지 없이 전 엣지를 '등록부에 없음' 으로(기록도 없으면 '수집 서버가 없습니다' 로) 그렸다(재현).
 *   문구는 요약만(`summarizeRegistryError` — 등록부가 토큰 파일이라 JSON.parse 오류 조각을 싣지 않는다) · 예외도 원문 대신 고정 문구(v2.744 규약).
 *   같은 source 를 두 번 싣지 않는다(3단 지도는 이 함수를 두 입력에서 부른다).
 */
export function collectorsOrError(sourceErrors) {
  const push = (code, error) => { if (!sourceErrors.some((x) => x?.source === 'collectors')) sourceErrors.push({ source: 'collectors', code, error }); };
  let collectors = [];
  try { collectors = listCollectors(); } catch { push('exception', '수집 서버 등록부를 읽는 중 오류가 났습니다(사유는 서버 로그)'); return []; }
  let err = null;
  try { err = summarizeRegistryError(registryLoadError({ skipLoad: true })); } catch { err = { text: '사유 미상' }; }
  if (err) push('registry-unreadable', `수집 서버 등록부를 읽지 못했습니다 — ${err.text || '사유 미상'}`);
  return collectors;
}
/** 등록부를 못 읽은 응답인가 — 화면이 '등록부에 없음' 을 '등록 여부 모름' 으로 바꿔 말하는 데 쓴다. */
export const registryUnreadableIn = (sourceErrors) => (sourceErrors || []).some((x) => x?.source === 'collectors');
/**
 * 계측기에서 만든 응답의 세대 조각(v3.131.1) — memoJson 의 `genKey` 로 넘긴다.
 *   세 지도(데이터 흐름 · 통신 · 3단)는 스냅샷이 아니라 **인메모리 계측기**에서 나온다. memoJson 의 열쇠(= ETag)는 스냅샷 세대 + URL 이라,
 *   계측이 바뀌어도 스냅샷 세대가 그대로면 폴링 화면은 304 로 옛 지도를 붙들었다(재현 — 조건 없는 요청은 12초에, 화면과 같은 조건부 요청은 31초에 새 값 ·
 *   긴급 중단처럼 세대가 멈추면 끝없이 304). 서버는 그동안 새 지도를 조립해 놓고 버렸다. TTL 과 같은 길이의 시간 버킷을 세대에 붙여 열쇠가 계측 변화보다 늦지 않게 한다.
 */
export const INSTRUMENT_TTL_MS = 12_000;
export const instrumentGen = (now = Date.now()) => `t${Math.floor(now / INSTRUMENT_TTL_MS)}`;

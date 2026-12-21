/**
 * storage/edgeOps.js — 엣지가 메인의 '바로 수집' 요청을 받아 하는 일(v3.114 — 아이실론 du `isidu/edgeOps.js` 와 같은 길:
 * POST {엣지}/api/collector/storage-run, X-Collector-Token). 라우트(`routes/collector.js`)는 토큰 검사만 하고 여기를 부른다.
 *
 * 사용자 신고(2026-12-21): "엣지에 연결된 스토리지 — 아이실론 비밀번호를 수정해도 업데이트가 안 되고 수집 버튼도 반응이 없다" ·
 *   "다음 수집주기까지 기다리지 않고 바로 수집하는 기능". 예전 경로는 중앙이 큐에 요청을 남기고 엣지가 **다음 설정 pull(기본 5분)** 때
 *   가져가는 것뿐이었다 — 비밀번호도 그 pull 로만 엣지에 닿는다.
 *
 *  · nudge: 중앙 설정을 **지금** 다시 받는다(장비 목록 — 새 비밀번호 포함 · '지금 수집' 요청). 요청된 장비는 그 pull 이 단일비행 작업에 넣어
 *    곧바로 수집하고 push 한다(`agent/storageConfigPull.js enqueueCollect`). **본문의 장비 id 를 믿지 않는다** — 무엇을 수집할지는 여전히
 *    중앙 pull(claim→ack 큐)이 정한다. 다른 pull 이 진행 중이면 그것이 끝난 뒤 한 번 더 받는다(그 pull 은 요청이 큐에 들어가기 전에
 *    시작했을 수 있다 — isidu 와 같은 이유).
 *  · 결과는 **pull 의 결과 그대로**다 — pull 이 실패하면(중앙 거절 · 등록부 쓰기 실패 등) 그 사유를 돌려준다. 예전에는 그 실패가 엣지 콘솔에만
 *    남아 중앙 화면은 '요청 등록' 이라고만 했다(사용자는 수집 버튼이 반응하지 않는다고 봤다).
 */
import { config, currentVersion } from '../config.js';
import { pullStorageConfigNow } from '../agent/storageConfigPull.js';

/**
 * 시한 산수(v3.114 반증 B — 시험이 고정): 겹친 pull 을 기다리는 상한 + 이 nudge 의 pull 한 번(재시도 0) < 중앙이 기다리는 시한
 * (`central/storageRemote.js NUDGE_TIMEOUT_MS`). 넘기면 중앙은 '시한 초과 · 다음 pull 때' 라고 말하는데 엣지는 그 뒤에 요청을 가져가 수집한다(문구가 틀린다).
 */
export const NUDGE_WAIT_MS = 15_000;
export const NUDGE_PULL = Object.freeze({ timeoutMs: 15_000, retries: 0 });
export const EDGE_NUDGE_BUDGET_MS = NUDGE_WAIT_MS + NUDGE_PULL.timeoutMs;
let _last = null;   // 엣지 로그·진단용 마지막 원격 요청

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const s300 = (v) => String(v ?? '').slice(0, 300);

/**
 * @returns {Promise<{ok:boolean, node:string, version?:string, applied?:boolean, count?:number, collectRequested?:number, collectQueued?:number, reason?:string}>}
 * ok 는 '설정을 다시 받았다' 이고 수집 성공이 아니다 — 수집 결과는 push 로 올라간다.
 */
export async function edgeStorageNudge({ waitMs = NUDGE_WAIT_MS, pull = () => pullStorageConfigNow(NUDGE_PULL) } = {}) {
  const node = config.agent.name || '';
  if (!config.agent.centralUrl || !config.agent.centralToken) {
    _last = { at: Date.now(), op: 'nudge', ok: false, reason: 'no-central' };
    return { ok: false, node, reason: '이 노드는 중앙 설정 pull 이 꺼져 있습니다(CENTRAL_URL/CENTRAL_TOKEN 미설정) — 메인이 정한 장비와 수집 요청을 받을 수 없습니다.' };
  }
  const until = Date.now() + Math.max(0, Number(waitMs) || 0);
  let r;
  let waitedBusy = false;
  for (;;) {
    r = await pull();
    if (r?.ok || !r?.busy || Date.now() >= until) break;
    waitedBusy = true;
    await sleep(400);
  }
  r = r && typeof r === 'object' ? r : { ok: false, reason: 'pull 결과가 없습니다' };
  _last = { at: Date.now(), op: 'nudge', ok: !!r.ok, ...(waitedBusy ? { waitedBusy: true } : {}),
    ...(r.ok ? { applied: !!r.applied, collectRequested: Number(r.collectRequested) || 0, collectQueued: Number(r.collectQueued) || 0, collectAlready: Number(r.collectAlready) || 0 } : { reason: s300(r.reason).slice(0, 200), ...(r.busy ? { busy: true } : {}) }) };
  if (!r.ok) console.warn(`[storage-config] 메인의 바로 수집 요청을 처리하지 못했습니다: ${s300(r.reason)}`);
  return {
    ok: !!r.ok, node, version: currentVersion(),
    ...(r.ok
      ? { applied: !!r.applied, count: Number(r.count) || 0, collectRequested: Number(r.collectRequested) || 0, collectQueued: Number(r.collectQueued) || 0, collectAlready: Number(r.collectAlready) || 0 }
      : { reason: s300(r.reason) || '중앙 설정을 받지 못했습니다', ...(r.busy ? { busy: true } : {}) }),
  };
}

export function storageEdgeOpsStatus() { return { ...(_last || {}) }; }
export function _resetForTest() { _last = null; }

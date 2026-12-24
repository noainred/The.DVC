/**
 * commmap/pushEvidence.js — 엣지 한 곳의 push(엣지 → 중앙) 판정 **근거를 고른다**(순수 · v3.130.1 반증 2차 E1).
 *
 * ── 왜 ───────────────────────────────────────────────────────────────────
 *  수신 통계(`ingestStats`)와 거부 기록(`ingestReject`)의 행은 **이름**이 키다. 개별 토큰 요청은 이름이 토큰의 것(검증됨)이지만,
 *  공유 토큰 요청은 이름을 **주장**할 뿐이다 — 같은 이름의 행에 그대로 합쳐진다. 통신 지도는 행의 `lastAt`(검증 · 미검증 섞임)으로 판정해
 *   · 공유 토큰 거부 한 건이 개별 토큰으로 건강하게 올리는 엣지를 '거부됨 → 장애' 로 만들었고(반증 2차 E1 — 재현),
 *   · 공유 토큰 수신 한 건이 2시간 전에 끊긴 엣지를 '정상' 으로 되돌렸다(같은 재현의 반대 방향).
 *  이름이 대소문자만 다른 행(별칭으로 같은 엣지에 접힌다)도 같았다 — '마지막이 가장 늦은 행' 을 통째로 골랐기 때문이다.
 *
 * ── 규칙(데이터 흐름 지도 `dataflow/build.js` 와 같다) ───────────────────────
 *  **개별 토큰으로 확인된 근거가 하나라도 있으면 그것만으로 판정한다.** 없을 때만 미검증 근거로 판정하고 그 사실을 싣는다(`verified:false`).
 *   · 확인된 수신 시각 = 경로별 `lastVerifiedAt` 의 최댓값(행의 `verified` 표지는 '한 번이라도' 라 시각이 아니다).
 *   · 신선 경계의 간격 = 확인된 수신끼리의 간격(`intervalSecVerified`) — 섞인 간격으로 경계를 잡으면 공유 토큰 한 건이 경계를 늘린다.
 *   · 확인된 거부 = 경로별 마지막 거부의 `verified` 칸(시각 · 종류 · 사유) 가운데 가장 늦은 것 · 건수는 `verifiedTotal`.
 *   · 그때 뺀 미검증 기록은 **숨기지 않고** `claimed` 로 밝힌다(거부 수 · 확인된 것보다 뒤에 온 수신 · 거부의 시각).
 *   · '확인된 근거' 는 **그 엣지의 중앙 쪽 요청 전부**에서 찾는다 — 확인된 수신 · 확인된 거부 · **확인된 pull**(`verifiedPull`). 반증 3차 F1: 예전에는 수신 · 거부에서만
 *     찾아, 개별 토큰으로 가져가기(GET)만 한 엣지(중앙 재시작 뒤 첫 올림 전 · 올리지 않는 엣지)는 공유 토큰 거부 한 건으로 '장애' 가, 수신 한 건으로 '정상' 이 됐다
 *     (같은 응답에서 데이터 흐름 지도는 그 요청을 '주장만 한 연결' 로 뺐다 — 두 지도의 규칙 범위가 달랐다). 확인된 pull 만 있으면 push 는 '기록 없음' 이고 뺀 기록은 claimed 다.
 *  표시용 수치(횟수 · 바이트 · 평균 간격 · 경로 표)는 고른 행의 값 그대로다 — 같은 이름의 미검증 요청이 섞여 있다(판정에는 쓰지 않는다).
 *
 * ⚠ 개별 토큰을 회수하면 그 이름의 검증 표지를 내린다(`central/verifiedEvidence.js`) — 안 그러면 공유 토큰으로 내려간 엣지가 옛 검증 기록으로 판정된다.
 */
const pos = (v) => { const x = Number(v); return Number.isFinite(x) && x > 0 ? x : 0; };
const latestRow = (rows) => rows.reduce((m, r) => (!m || pos(r?.lastAt) > pos(m?.lastAt) ? r : m), null);

/**
 * @param {Array} ingRows 이 엣지로 접힌 수신 행들(`getIngestStats().rows` — 이름 · id 별칭마다 한 행)
 * @param {Array} rejRows 이 엣지로 접힌 거부 행들(`rejectStats().rows`)
 * @param {{verifiedPull?: boolean}} [opt] verifiedPull — 이 엣지가 개별 토큰으로 확인된 pull(GET) 기록을 갖고 있는가(`verifiedPullAgents`)
 * @returns {{verified:boolean, ing:object|null, okAt:number|null, intervalSec:number|null,
 *            rej:{total:number,lastAt:number,lastKind:string,lastReason:string}|null,
 *            claimed:{rejects:number,lastRejectAt:number|null,lastPushAt:number|null}|null}}
 */
export function pushEvidence(ingRows, rejRows, { verifiedPull = false } = {}) {
  const ings = (Array.isArray(ingRows) ? ingRows : []).filter((r) => r && typeof r === 'object');
  const rejs = (Array.isArray(rejRows) ? rejRows : []).filter((r) => r && typeof r === 'object');
  let vOkAt = 0; let vIng = null;
  for (const r of ings) {
    for (const e of (Array.isArray(r.byEndpoint) ? r.byEndpoint : [])) { const at = pos(e?.lastVerifiedAt); if (at > vOkAt) { vOkAt = at; vIng = r; } }
  }
  let vRej = null; let vRejTotal = 0; let rejTotal = 0;
  for (const r of rejs) {
    rejTotal += pos(r.total); vRejTotal += pos(r.verifiedTotal);
    const by = r.lastByEndpoint && typeof r.lastByEndpoint === 'object' ? r.lastByEndpoint : {};
    for (const k of Object.keys(by)) { const v = by[k]?.verified; if (v && pos(v.at) > pos(vRej?.at)) vRej = v; }
  }
  const lastIng = latestRow(ings); const lastRej = latestRow(rejs);
  if (!vOkAt && !vRej && verifiedPull !== true) {
    return {
      verified: false, ing: lastIng, okAt: lastIng ? (Number(lastIng.lastAt) || 0) : null, intervalSec: lastIng?.intervalSec ?? null,
      rej: lastRej ? { total: Number(lastRej.total) || 0, lastAt: Number(lastRej.lastAt) || 0, lastKind: lastRej.lastKind, lastReason: lastRej.lastReason } : null,
      claimed: null,
    };
  }
  const vRejAt = pos(vRej?.at);
  const claimedRejects = Math.max(0, rejTotal - vRejTotal);
  const laterPushAt = ings.reduce((m, r) => Math.max(m, pos(r.lastAt)), 0);
  const laterRejAt = rejs.reduce((m, r) => Math.max(m, pos(r.lastAt)), 0);
  const claimed = {
    rejects: claimedRejects,
    lastRejectAt: claimedRejects > 0 && laterRejAt > vRejAt ? laterRejAt : null,
    lastPushAt: laterPushAt > vOkAt ? laterPushAt : null, // 확인된 마지막 수신보다 뒤에 온 수신 = 미검증 요청
  };
  return {
    // 간격도 확인된 수신끼리의 것만(없으면 null — 신선 경계는 바닥값으로). 행의 intervalSec 은 미검증 수신이 섞인 값이라 쓰지 않는다.
    verified: true, ing: vIng, okAt: vOkAt || null, intervalSec: vIng ? (vIng.intervalSecVerified ?? null) : null,
    rej: vRej ? { total: Math.max(1, vRejTotal), lastAt: vRejAt, lastKind: vRej.kind || '', lastReason: vRej.reason || '' } : null,
    claimed: claimed.rejects > 0 || claimed.lastPushAt ? claimed : null,
  };
}

/**
 * 개별 토큰으로 확인된 pull(GET) 기록이 있는 이름들(`pullStats().rows` — 경로별 `lastVerifiedAt`). 호출부가 엣지 id 로 접는다.
 *  행의 `verified` 표지는 쓰지 않는다 — 경로별 시각이 하나라도 있어야 '확인된 요청이 있었다' 이다(표지와 시각은 회수 때 함께 내려간다).
 * @returns {string[]}
 */
export function verifiedPullAgents(pullRows) {
  const out = [];
  for (const r of (Array.isArray(pullRows) ? pullRows : [])) {
    if (!r || typeof r !== 'object' || typeof r.agent !== 'string') continue;
    if ((Array.isArray(r.byEndpoint) ? r.byEndpoint : []).some((e) => pos(e?.lastVerifiedAt) > 0)) out.push(r.agent);
  }
  return out;
}

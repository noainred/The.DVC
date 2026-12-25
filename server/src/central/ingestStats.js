/**
 * 중앙 수신(ingest) 트래픽 통계 — 어떤 에이전트가 어떤 데이터를 얼마나 보내는지 추적한다.
 * 사이트 위임 인벤토리 push 등 에이전트→중앙 POST의 '와이어 바이트(Content-Length, 압축 포함)'와
 * 페이로드 요약(vCenter·호스트·VM 수)을 에이전트·엔드포인트별로 집계한다. iftop에서 특정 에이전트
 * 트래픽이 비정상적으로 높을 때 '무엇을 보내는지'를 화면에서 바로 확인하기 위함. 인메모리(재시작 시 초기화).
 */

import { envPositive } from '../util/envNumber.js';   // 99회차: env 수치는 공용 해석기로(Infinity · 음수 · 숫자 아님 → 기본값)
import { capStr, capTrim } from '../util/capStr.js';

const byAgent = new Map(); // agent -> { agent, firstAt, lastAt, pushes, wireBytes, byEndpoint: Map, last }
const MAX_AGENTS = 500;

function ewma(prev, sample, alpha = 0.3) { return prev == null ? sample : prev * (1 - alpha) + sample * alpha; }

/**
 * 한 건의 수신 기록.
 * @param agent     에이전트 이름(없으면 '(unknown)')
 * @param endpoint  중앙 경로(예: /inventory)
 * @param wireBytes 와이어 바이트(Content-Length; gzip이면 압축 크기)
 * @param summary   페이로드 요약(선택) { vcenterId, hosts, vms, datastores, networks, alarms, gzip }
 * @param now       기록 시각(시험용 — 운영 호출은 주지 않는다)
 */
export function recordIngest(agent, endpoint, { wireBytes = 0, summary = null, verified = false, now = Date.now() } = {}) {
  // v2.591(PR-1): 키 길이 상한 — 호출부도 자르지만 저장소가 스스로 지킨다(본문 문자열이 Map 키가 되던 결함).
  // v2.606(감사 TIM2606-02): `.slice` 만으로는 SlicedString 이 원문(최대 16MB 본문)을 붙잡는다 — capStr 가 평탄화한다.
  const key = capTrim(agent, 64) || '(unknown)';
  const ep = capStr(endpoint, 200);
  let a = byAgent.get(key);
  if (!a) {
    if (byAgent.size >= MAX_AGENTS) { // 백스톱: 오래된 항목 정리
      // v2.593(감사 R2593-04): 검증된(개별 토큰) 행은 밀어내지 않는다 — v2.589 pullStats 와 같은 규칙. 공유 토큰 보유자가
      //   본문 이름 500개로 개별 토큰 엣지의 수신 기록을 밀어내면 통신 지도·데이터 흐름 지도가 그 엣지를 '기록 없음' 으로 그린다.
      let oldest = null; for (const [k, v] of byAgent) if (!v.verifiedPushes && (!oldest || v.lastAt < oldest[1].lastAt)) oldest = [k, v];
      if (!oldest) return; // 전부 검증된 행이면 새 미검증 이름을 세지 않는다(상한은 지킨다)
      byAgent.delete(oldest[0]);
    }
    a = { agent: key, firstAt: now, lastAt: now, pushes: 0, verifiedPushes: 0, wireBytes: 0, intervalMsEwma: null, lastVerifiedAt: 0, intervalMsEwmaVerified: null, byEndpoint: new Map(), last: null };
    byAgent.set(key, a);
  }
  if (a.lastAt && now > a.lastAt) a.intervalMsEwma = ewma(a.intervalMsEwma, now - a.lastAt);
  a.lastAt = now; a.pushes++; a.wireBytes += wireBytes;
  if (verified) {
    a.verifiedPushes = (a.verifiedPushes || 0) + 1; // 개별 토큰으로 온 push — 데이터 흐름 지도가 '이름 검증됨' 을 가른다
    // v3.131.1(반증 2차 E1): **검증된 push 끼리의** 이름 단위 간격 — 통신 지도의 신선 경계(간격 × 배수)가 쓴다. 위 `intervalMsEwma` 는 같은 이름을 쓴
    //   공유 토큰 push 도 섞는다(2시간 끊긴 엣지에 공유 토큰 한 건 → 간격 표본 7,200초 → 경계가 늘어 '정상' 으로 되돌아갔다 — 재현).
    if (a.lastVerifiedAt && now > a.lastVerifiedAt) a.intervalMsEwmaVerified = ewma(a.intervalMsEwmaVerified, now - a.lastVerifiedAt);
    a.lastVerifiedAt = now;
  }
  let e = a.byEndpoint.get(ep);
  if (!e) {
    if (a.byEndpoint.size >= 200) return; // 경로 수 상한(라우터 선언 경로 수보다 넉넉하게) — 그 이상은 세지 않는다
    e = { endpoint: ep, count: 0, wireBytes: 0, firstAt: now, lastAt: 0, lastBytes: 0, intervalMsEwma: null, lastVerifiedAt: 0, intervalMsEwmaVerified: null }; a.byEndpoint.set(ep, e);
  }
  // v3.131.1: 이 push 가 개별 토큰으로 검증됐을 때만 오르는 경로별 시각 — 같은 이름을 쓴 공유 토큰 push 가 검증된 연결의 '정상' 을 갱신하지 못하게(pullStats 와 같은 규칙).
  //   반증 D1: 검증된 push **끼리의 간격**도 따로 든다 — 아래 `intervalMsEwma` 는 공유 토큰 push 를 섞어, 검증된 근거로 판정하는 연결의 '낡음' 경계를
  //   공유 토큰 보유자가 움직일 수 있었다(재현 — 40건으로 1시간 주기 연결이 '낡음', 한 건으로 죽은 엣지가 '정상').
  //   v3.137.0 부터 '낡음' 은 간격이 아니라 선언 주기(`dataflow/cadence.js`)로 판정한다 — 이 두 간격은 화면의 '간격' 칸에만 쓴다.
  if (verified) {
    if (e.lastVerifiedAt && now > e.lastVerifiedAt) e.intervalMsEwmaVerified = ewma(e.intervalMsEwmaVerified, now - e.lastVerifiedAt);
    e.lastVerifiedAt = now;
  }
  // v2.587 — 경로별 간격(데이터 흐름 지도의 '간격' 칸). 에이전트 전체 간격은 경로가 섞여 짧게 나온다.
  if (e.lastAt && now > e.lastAt) e.intervalMsEwma = ewma(e.intervalMsEwma, now - e.lastAt);
  e.count++; e.wireBytes += wireBytes; e.lastAt = now; e.lastBytes = wireBytes;
  if (summary) a.last = { at: now, endpoint: ep, wireBytes, ...summary };
}

/** 에이전트별 수신 통계(와이어 바이트 내림차순). UI/진단용. */
export function getIngestStats() {
  const now = Date.now();
  const rows = [];
  for (const a of byAgent.values()) {
    const spanSec = Math.max(1, (a.lastAt - a.firstAt) / 1000);
    rows.push({
      agent: a.agent,
      pushes: a.pushes,
      verified: (a.verifiedPushes || 0) > 0,
      wireBytes: a.wireBytes,
      avgBytes: Math.round(a.wireBytes / a.pushes),
      bytesPerSec: Math.round(a.wireBytes / spanSec),  // 추적기간 평균 수신율
      intervalSec: a.intervalMsEwma != null ? Math.round(a.intervalMsEwma / 1000) : null, // push 평균 간격
      intervalSecVerified: a.intervalMsEwmaVerified != null ? Math.round(a.intervalMsEwmaVerified / 1000) : null, // 개별 토큰 push 끼리의 간격(없으면 null)
      firstAt: a.firstAt, lastAt: a.lastAt, ageSec: Math.round((now - a.lastAt) / 1000),
      byEndpoint: [...a.byEndpoint.values()].sort((x, z) => z.wireBytes - x.wireBytes),
      last: a.last,
    });
  }
  rows.sort((x, z) => z.wireBytes - x.wireBytes);
  const totalBytes = rows.reduce((s, r) => s + r.wireBytes, 0);
  return { rows, totalBytes, agents: rows.length, since: rows.length ? Math.min(...rows.map((r) => r.firstAt)) : null };
}

/**
 * 이 이름의 검증 표지를 내린다(개별 토큰 회수 — `central/verifiedEvidence.js`). 기록(횟수 · 바이트 · 시각)은 그대로 두고 미검증 근거로 돌린다.
 *  반증 5차 뒤(재현): **대소문자만 다른 칸도 함께** 내린다 — 토큰 이름은 대소문자를 가리지 않고 하나인데(발급 · 회수 · 지도의 엣지 접기) 기록 칸의 키는 글자 그대로라,
 *  이름의 대소문자를 달리해 재발급(회전)한 뒤 회수하면 옛 글자 칸의 표지가 남았다(그 엣지가 공유 토큰으로 내려가도 옛 확인 기록으로 판정됐다).
 */
export function forgetVerifiedIngest(agent) {
  const want = capTrim(agent, 64).toLowerCase();
  if (!want) return false;
  let hit = false;
  for (const [key, a] of byAgent) {
    if (key.toLowerCase() !== want) continue;
    a.verifiedPushes = 0; a.lastVerifiedAt = 0; a.intervalMsEwmaVerified = null;
    for (const e of a.byEndpoint.values()) { e.lastVerifiedAt = 0; e.intervalMsEwmaVerified = null; }
    hit = true;
  }
  return hit;
}

/** 통계 초기화(진단 리셋용). */
export function resetIngestStats() { byAgent.clear(); plainState.clear(); }

// ── 무압축 대형 push 경고 승격(v2.344, 성능 점검 #12) ─────────────────────────────
// 구버전 엣지(gzip push 미지원)나 AGENT_PUSH_GZIP=false 엣지는 인벤토리를 push당 5~10배
// 크기로 보낸다(WAN·중앙 파싱 5~10배). 종전엔 진단 표의 '무압축' 표기뿐이라 관리자가 그
// 화면을 열어야만 알 수 있었다 → 알림 채널(Slack/Teams/웹훅)로 승격한다.
// 판정은 상태전이 방식: 임계 크기 이상 무압축 push 가 '연속 N회(기본 3)'면 경고 1회(일시
// gzip 폴백 오탐 방지), 이후 gzip push 관측 시 해소 1회. 소형 push(빈 엣지 등)는 무압축이어도
// 실해가 없어 무시한다. 상태는 인메모리(재시작 시 초기화 — 무압축이 지속되면 재경고돼 무해).
const PLAIN_WARN_BYTES = envPositive(process.env.INGEST_PLAIN_WARN_BYTES, 512 * 1024); // 판정 최소 크기(와이어)
const PLAIN_WARN_STREAK = Math.max(1, envPositive(process.env.INGEST_PLAIN_WARN_STREAK, 3));
const plainState = new Map(); // agent -> { streak, warned, lastBytes }

export function ingestPlainThresholds() { return { bytes: PLAIN_WARN_BYTES, streak: PLAIN_WARN_STREAK }; }

/**
 * 인벤토리 push 1건의 압축 상태를 추적하고, 알릴 전이가 생기면 이벤트를 반환한다(없으면 null).
 * 경고는 에이전트당 1회(warned 래치) — 재발화 억제는 notify 의 전역 억제 창과 별개로 여기서 보장.
 * @returns {null | {type:'warned'|'resolved', agent, wireBytes, streak}}
 */
export function noteInventoryCompression(agent, { gzip, wireBytes = 0 } = {}) {
  const key = String(agent || '(unknown)');
  let s = plainState.get(key);
  if (!s) {
    if (plainState.size >= MAX_AGENTS) plainState.clear(); // 백스톱(위조 agent 이름 폭주 대비)
    s = { streak: 0, warned: false, lastBytes: 0 };
    plainState.set(key, s);
  }
  if (gzip) {
    const wasWarned = s.warned;
    s.streak = 0; s.warned = false; s.lastBytes = wireBytes;
    return wasWarned ? { type: 'resolved', agent: key, wireBytes, streak: 0 } : null;
  }
  if (wireBytes < PLAIN_WARN_BYTES) return null; // 소형 무압축은 무해 — streak 유지(대형 지속에만 경고)
  s.streak++; s.lastBytes = wireBytes;
  if (!s.warned && s.streak >= PLAIN_WARN_STREAK) {
    s.warned = true;
    return { type: 'warned', agent: key, wireBytes, streak: s.streak };
  }
  return null;
}

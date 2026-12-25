/**
 * central/pullStats.js — 엣지가 중앙에서 **가져가는**(GET) 요청의 기록(v2.587, 데이터 흐름 지도).
 *
 * ⚠ 왜 필요한가: `ingestStats.js` 는 POST(엣지 → 중앙 push)만 센다(`routes/central.js` 집계
 *   미들웨어가 `req.method === 'POST'` 일 때만 기록). 그래서 설정 pull 9종(`*-config`)과 작업 인출
 *   (`*-jobs`·`assignment`·`log-queries`)은 **언제·누가 가져갔는지 중앙 어디에도 남지 않았다** —
 *   '설정을 바꿨는데 엣지가 안 가져간다' 를 중앙에서 볼 수 없었다.
 *
 * 규칙:
 *  · 경로 키는 **매칭된 라우트의 선언 경로**(`req.route.path`)다 — 요청 문자열을 쓰면 없는 경로로
 *    키를 무한히 만들 수 있다(v2.583 ingestReject 상한 사고와 같은 유형). 매칭되지 않은 요청은 세지 않는다.
 *  · 이름은 **인증된 값이 먼저**다(`req.centralAuth.agent`, 개별 토큰). 공유 토큰이면 요청이 주장한
 *    이름이고 `verified:false` 로 남긴다 — 화면이 그 사실을 말한다(v2.570 규약).
 *  · 실패(4xx/5xx)도 기록한다 — 성공만 세면 '안 가져갔다' 와 '가져가려다 막혔다' 가 구분되지 않는다.
 *  · 인메모리(재시작 시 초기화). 진실의 원천이 아니라 계측기다 — 화면이 기록 시작 시각을 밝힌다.
 */

import { capTrim } from '../util/capStr.js';

const MAX_AGENTS = 500;
/** 인증에 실패한 GET 은 주장한 이름 대신 이 한 칸에 센다(v2.589 — 이름 위조·LRU 밀어내기 차단). */
export const PULL_UNAUTH_KEY = '(인증 실패)';
const MAX_ENDPOINTS = 64;
const ewma = (prev, sample, a = 0.3) => (prev == null ? sample : prev * (1 - a) + sample * a);

const byAgent = new Map();
const startedAt = Date.now();

/**
 * @param agent    에이전트 이름
 * @param endpoint 라우트 선언 경로(예: /storage-config)
 * @param opts     { status, bytes, verified }
 */
export function recordPull(agent, endpoint, { status = 0, bytes = 0, verified = false, now = Date.now() } = {}) {
  // v2.606(감사 TIM2606-02): capTrim — `.slice` 는 SlicedString 으로 원문을 붙잡는다.
  const key = capTrim(agent, 64) || '(unknown)';
  const ep = capTrim(endpoint, 128);
  if (!ep) return;
  let a = byAgent.get(key);
  if (!a) {
    if (byAgent.size >= MAX_AGENTS) {
      // 검증된 행은 밀어내지 않는다 — 공유 토큰 보유자가 이름을 바꿔 가며 불려도 개별 토큰 엣지의 기록은 남는다.
      let oldest = null;
      // v3.131.1(반증 D6): 인증 실패 칸(PULL_UNAUTH_KEY)도 밀어내지 않는다 — 미검증 행이라 이름 폭주에 밀려나면 '막힌 pull 이 있었다' 는 사실이 지도에서 사라진다
      //   (거부 기록은 `pinned` 로 이미 지킨다 — ingestReject.js).
      for (const [k, v] of byAgent) if (!v.verified && k !== PULL_UNAUTH_KEY && (!oldest || v.lastAt < oldest[1].lastAt)) oldest = [k, v];
      if (!oldest) return;
      byAgent.delete(oldest[0]);
    }
    a = { agent: key, verified: false, firstAt: now, lastAt: now, lastVerifiedOkAt: 0, byEndpoint: new Map() };
    byAgent.set(key, a);
  }
  if (verified) a.verified = true;
  a.lastAt = now;
  // v2.781(점검 G2 A-B1): **이 요청이** 개별 토큰으로 검증됐고 성공했을 때만 오르는 시각. 행의 verified 는 한 번 켜지면 끝까지 남고
  //   byEndpoint.lastOkAt 은 같은 이름의 공유 토큰 pull(X-Agent-Name — routes/central.js)도 올린다 — 둘을 합쳐 '새 개별 토큰을 받아들였다' 로
  //   읽으면 공유 pull 이 그 근거가 된다(tokenApplyJob acceptedSince 거짓 '적용됨'·회수 누락). 엔드포인트 상한(아래 return)보다 먼저 찍는다.
  const st = Number(status) || 0;
  if (verified && st && st < 400 && now > (a.lastVerifiedOkAt || 0)) a.lastVerifiedOkAt = now;
  let e = a.byEndpoint.get(ep);
  if (!e) {
    if (a.byEndpoint.size >= MAX_ENDPOINTS) return;
    e = { endpoint: ep, count: 0, okCount: 0, failCount: 0, firstAt: now, lastAt: 0, lastOkAt: 0, lastFailAt: 0, lastStatus: 0, lastBytes: 0, intervalMsEwma: null,
      lastVerifiedOkAt: 0, lastVerifiedFailAt: 0, lastVerifiedFailStatus: 0, lastVerifiedAt: 0, intervalMsEwmaVerified: null };
    a.byEndpoint.set(ep, e);
  }
  if (e.lastAt && now > e.lastAt) e.intervalMsEwma = ewma(e.intervalMsEwma, now - e.lastAt);
  // bytes: null = 이 요청은 본문을 보내지 않았다(HEAD) — 크기 칸을 0 으로 덮지 않고 직전 값을 둔다(반증 3차 F5).
  e.count++; e.lastAt = now; e.lastStatus = Number(status) || 0; if (bytes !== null) e.lastBytes = Number(bytes) || 0;
  const ok = !!e.lastStatus && e.lastStatus < 400;
  if (ok) { e.okCount++; e.lastOkAt = now; } else { e.failCount++; e.lastFailAt = now; }
  // v3.131.1: **이 요청이** 개별 토큰으로 검증됐을 때만 오르는 경로별 시각. `lastOkAt` · `lastFailAt` 은 같은 이름을 쓴 공유 토큰 요청도 올린다 —
  //   행의 verified 표지와 합쳐 읽으면 공유 토큰 보유자가 죽은 엣지의 선을 '정상' 으로(또는 산 엣지의 선을 '실패' 로) 바꿀 수 있었다(위 v2.781 과 같은 유형).
  if (verified) {
    if (ok) e.lastVerifiedOkAt = now; else { e.lastVerifiedFailAt = now; e.lastVerifiedFailStatus = e.lastStatus; }
    // v3.131.1(반증 D1): **검증된 요청끼리의** 간격을 따로 든다. 위 `intervalMsEwma` 는 같은 이름을 쓴 공유 토큰 요청도 섞는다 — 검증된 근거로 판정하는
    //   연결의 '낡음' 경계(간격 × 배수)를 그 값으로 잡으면 공유 토큰 보유자가 요청 40건으로 1시간 주기 연결을 '낡음' 으로, 한 건으로 죽은 엣지를 '정상' 으로 바꿨다(재현).
    //   v3.138.0 부터 '낡음' 은 선언 주기(`dataflow/cadence.js`)로 판정한다 — 간격은 화면의 '간격' 칸에만 쓴다.
    if (e.lastVerifiedAt && now > e.lastVerifiedAt) e.intervalMsEwmaVerified = ewma(e.intervalMsEwmaVerified, now - e.lastVerifiedAt);
    e.lastVerifiedAt = now;
  }
}

export function pullStats() {
  const rows = [...byAgent.values()].map((a) => ({
    agent: a.agent, verified: a.verified, firstAt: a.firstAt, lastAt: a.lastAt, lastVerifiedOkAt: a.lastVerifiedOkAt || 0,
    byEndpoint: [...a.byEndpoint.values()].map((e) => ({ ...e, intervalMs: e.intervalMsEwma == null ? null : Math.round(e.intervalMsEwma),
      intervalMsVerified: e.intervalMsEwmaVerified == null ? null : Math.round(e.intervalMsEwmaVerified) })),
  })).sort((x, z) => z.lastAt - x.lastAt);
  return { rows, since: startedAt };
}

/** 이 이름의 검증 표지를 내린다(개별 토큰 회수 — `central/verifiedEvidence.js`). 기록은 그대로 두고 미검증 근거로 돌린다. */
export function forgetVerifiedPulls(agent) {
  const want = capTrim(agent, 64).toLowerCase();   // 대소문자만 다른 칸도 함께(ingestStats.forgetVerifiedIngest 의 설명과 같다)
  if (!want) return false;
  let hit = false;
  for (const [key, a] of byAgent) {
    if (key.toLowerCase() !== want || a.agent === PULL_UNAUTH_KEY) continue;
    a.verified = false; a.lastVerifiedOkAt = 0;
    for (const e of a.byEndpoint.values()) { e.lastVerifiedOkAt = 0; e.lastVerifiedFailAt = 0; e.lastVerifiedFailStatus = 0; e.lastVerifiedAt = 0; e.intervalMsEwmaVerified = null; }
    hit = true;
  }
  return hit;
}

export function resetPullStats() { byAgent.clear(); }

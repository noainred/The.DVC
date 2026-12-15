/**
 * util/loadGovernor.js — 과부하 보호(설계 `docs/design/cpu-stability` R2 — 사용자 신고 'node 한 프로세스 CPU 가 상시 높다', 2026-12-16).
 *
 * 왜: 폴러는 메인 루프가 포화여도 제 주기에 그대로 발화한다. 밀린 타이머가 줄지어 실행되면 포화가 길어지고, 그동안 화면 · 엣지 pull ·
 *   알림이 같이 느려진다. 이 모듈은 **부하 상태 하나**를 판정하고, **명시적으로 동의한(opt-in) 폴러만** 과부하일 때 이번 틱을 미룬다.
 *
 * 판정: 1초마다 이벤트 루프 이용률(ELU — 메인 스레드가 일한 시간 비율)을 재고 최근 5초 평균으로
 *   정상(ok) / 바쁨(busy) / 과부하(overload). 과부하 진입은 평균 ≥ overloadPct(기본 90), 이탈은 overloadPct − 10 미만(흔들림 방지).
 *
 * 미루기 규칙(`deferDecision`):
 *  - 과부하가 아니면 미루지 않는다(그리고 그 폴러의 '미루는 중' 을 푼다).
 *  - 과부하면 이번 틱을 retryMs(주기와 30초 중 작은 값, 하한 5초) 뒤로 미룬다.
 *  - **시한 필수**: 연속으로 미룬 시간이 min(주기 × 2, 10분)을 넘으면 그대로 실행한다(보류에는 반드시 시한 — 루트 CLAUDE.md).
 *    상시 과부하에서는 그 폴러가 '주기 + 시한' 마다 한 번 돈다 — 멈추지는 않는다.
 *  - 미룬 사실은 폴러별로 센다(서비스 점검 · 성능 화면이 보여 준다). 미뤄진 동안 그 데이터는 '오래됨' 으로 읽힌다.
 *
 * 대상이 아닌 것(호출부가 opt-in 하지 않는다): vCenter 수집 · 엣지 push/pull · 알람 · 장비 상태 수집 · 백업 실행 · 예약 · 정한 시각 메일.
 *
 * `LOAD_GOVERNOR=0` 이면 시작하지 않는다(항상 ok — 아무것도 미루지 않는다). 시작 전에도 항상 ok 다(테스트 · 도구 스크립트에 영향 없음).
 */
import { performance } from 'node:perf_hooks';

const MIN = 60_000;
const SAMPLE_MS = 1_000;
const RING = 5;

const clampPct = (v, d) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.min(99, Math.max(60, Math.round(n))) : d; };
export const CFG = Object.freeze({
  overloadPct: clampPct(process.env.LOAD_GOVERNOR_OVERLOAD_PCT, 90),
});
const busyPctOf = (cfg) => Math.max(40, cfg.overloadPct - 20);

let started = false;
let timer = null;
let prevElu = null;
let ring = [];
let state = 'ok';
let stateSince = Date.now();
let lastAvg = null;
let overloadEpisodes = 0;
const pollers = new Map();   // name -> { deferred, forced, deferringSince, lastDeferAt, lastForcedAt, periodMs }

/** 순수 판정 — 직전 상태 + 최근 평균 → 다음 상태(히스테리시스). */
export function nextState(prev, avgPct, cfg = CFG) {
  if (!Number.isFinite(avgPct)) return prev;
  const busy = busyPctOf(cfg);
  if (avgPct >= cfg.overloadPct) return 'overload';
  if (prev === 'overload' && avgPct >= cfg.overloadPct - 10) return 'overload';
  return avgPct >= busy ? 'busy' : 'ok';
}

/** 표본 하나를 넣는다(1초마다 — 테스트는 직접 부른다). */
export function feedLoadSample(pct, now = Date.now()) {
  if (!Number.isFinite(pct)) return state;
  ring.push(pct);
  if (ring.length > RING) ring = ring.slice(-RING);
  lastAvg = Math.round((ring.reduce((a, b) => a + b, 0) / ring.length) * 10) / 10;
  const n = nextState(state, lastAvg);
  if (n !== state) {
    if (n === 'overload') {
      overloadEpisodes += 1;
      try { console.warn(`[load-governor] 과부하 — 메인 스레드 이용률 최근 5초 평균 ${lastAvg}% · 미루기에 동의한 폴러는 이번 틱을 미룹니다(시한 안에서)`); } catch { /* */ }
    } else if (state === 'overload') {
      try { console.log(`[load-governor] 과부하 해소 — 최근 5초 평균 ${lastAvg}% · 약 ${Math.round((now - stateSince) / 1000)}초 지속`); } catch { /* */ }
    }
    state = n; stateSince = now;
  }
  return state;
}

/** 부팅 시 1회. 재호출 · 비활성 · 오류에 안전(no-op). */
export function startLoadGovernor() {
  if (started || process.env.LOAD_GOVERNOR === '0') return false;
  if (typeof performance.eventLoopUtilization !== 'function') return false;
  try {
    prevElu = performance.eventLoopUtilization();
    timer = setInterval(() => {
      try {
        const cur = performance.eventLoopUtilization();
        const d = performance.eventLoopUtilization(cur, prevElu);
        prevElu = cur;
        feedLoadSample(Math.round(d.utilization * 1000) / 10);
      } catch { /* 계측 실패는 무시 — 상태는 직전 값 */ }
    }, SAMPLE_MS);
    timer.unref?.();
    started = true;
    return true;
  } catch { return false; }
}

/** 지금 부하 상태. 시작 전이면 항상 ok(아무것도 미루지 않는다). */
export const loadState = () => (started ? state : 'ok');

/**
 * 미루기에 동의한 폴러가 틱마다 묻는다.
 * @returns { defer:boolean, retryMs?:number, forced?:boolean }
 */
export function deferDecision(name, periodMs, now = Date.now()) {
  const key = String(name || '(이름 없음)').slice(0, 80);
  let e = pollers.get(key);
  if (!e) {
    if (pollers.size >= 200) return { defer: false };   // 이름 상한 — 넘치면 미루지 않는다(안전 쪽)
    e = { deferred: 0, forced: 0, deferringSince: null, lastDeferAt: null, lastForcedAt: null, periodMs: null };
    pollers.set(key, e);
  }
  const p = Number(periodMs);
  e.periodMs = Number.isFinite(p) && p > 0 ? p : null;
  if (loadState() !== 'overload') { e.deferringSince = null; return { defer: false }; }
  const cap = e.periodMs ? Math.min(e.periodMs * 2, 10 * MIN) : 10 * MIN;
  if (e.deferringSince == null) e.deferringSince = now;
  if (now - e.deferringSince >= cap) {
    e.forced += 1; e.lastForcedAt = now; e.deferringSince = null;
    return { defer: false, forced: true };
  }
  e.deferred += 1; e.lastDeferAt = now;
  const retryMs = Math.max(5_000, Math.min(30_000, e.periodMs || 30_000));
  return { defer: true, retryMs };
}

/** 서비스 점검 · 성능 화면용. */
export function loadGovernorStatus() {
  return {
    enabled: process.env.LOAD_GOVERNOR !== '0', started, state: loadState(), since: stateSince, avgPct: lastAvg,
    overloadPct: CFG.overloadPct, busyPct: busyPctOf(CFG), overloadEpisodes,
    pollers: [...pollers.entries()].map(([name, e]) => ({ name, ...e })).sort((a, b) => (b.lastDeferAt || 0) - (a.lastDeferAt || 0)),
  };
}

/** 테스트용 — started 를 켜고 상태를 비운다(타이머 없이 feedLoadSample 로 몬다). */
export function _resetLoadGovernorForTest({ start = true } = {}) {
  if (timer) clearInterval(timer);
  timer = null; prevElu = null; ring = []; state = 'ok'; stateSince = Date.now(); lastAvg = null; overloadEpisodes = 0;
  pollers.clear(); started = !!start;
}

/**
 * focusmon/bench/live.js — ‘이 서버의 디스크를 지금 재고 있나’ 를 다른 모듈(알림 · 사건 띠 · 디스크 점검 접수)에 알려 주는 작은 창구.
 * 의존이 없는 모듈이라 순환 import 가 생기지 않는다 — 값은 bench/service.js 가 등록한다(등록 전 · 실패는 '재고 있지 않음').
 */
let probe = null;
/** t(대상)를 주면 같은 주소 · 같은 노드의 다른 항목에 걸린 작업도 busy 로 본다. @param {(tid:string, t?:object)=>({mode:string, from:number|null, to:number|null, busy:boolean}|null)} fn  to 가 null 이면 재는 중 · busy = 작업이 있음(기다림 포함) */
export function setBenchProbe(fn) { probe = typeof fn === 'function' ? fn : null; }
export function benchState(tid, t = null) { try { return probe ? probe(String(tid), t) || null : null; } catch { return null; } }

/** 측정이 끝나지 않은 채 남아도 보류가 영원하지 않게 하는 상한 — 서버당 시한 15분 + 정리 여유 1분. */
export const HOLD_MAX_MS = 16 * 60_000;
/**
 * 디스크 지속 알림을 보류할 때인가 — 재는 동안, 그리고 끝난 뒤 판정 구간(durMs)에 측정 시간의 표본이 남아 있는 동안.
 * 판정 상태를 그대로 두고 건너뛰는 것이라, 진짜 장애라면 구간이 지난 뒤 그대로 울린다(시한 있는 보류).
 */
export function holdsDiskAlert(tid, durMs, now, t = null) {   // t 를 주면 같은 기계의 다른 항목이 잰 것도 본다
  const s = benchState(tid, t);
  if (!s || !Number.isFinite(s.from)) return false;
  const end = Math.min(Number.isFinite(s.to) ? s.to : now, s.from + HOLD_MAX_MS);
  return now >= s.from && now - end <= Math.max(0, Number(durMs) || 0) + 60_000;
}
/** 보류하는 알림 지표 — 측정이 직접 끌어올리는 것만(메모리 · 파일시스템 · 네트워크는 그대로 판정한다). */
export const HOLD_METRICS = Object.freeze(['disk', 'wa', 'iow']);

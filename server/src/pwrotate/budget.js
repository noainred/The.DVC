/**
 * pwrotate/budget.js — 대상 한 대와 묶음의 시한(잎 — 아무것도 import 하지 않는다).
 *  실행(`exec.js`)과 엣지 위임(`edgeOps.js` 의 회신 시한)이 같은 산수를 쓴다. 엣지 위임이 이것 때문에 실행 모듈을 부르면
 *  저장 갱신(`credsync.js`)까지 셋이 서로를 부르는 고리가 된다(`test/arch2579` 가 막는다).
 */

/** 대상 한 대의 시한. 검증은 로그인 계정으로 들어가 점검 · 승격 확인 · 계정마다 해시 대조를 한다 — 게스트 통로는 실행 한 번이 왕복 열댓 번이라 왕복 800ms 에서 세 계정이 60초에 가깝다. */
export const TARGET_MS = Object.freeze({ precheck: 90_000, change: 180_000, verify: 120_000 });
export const BATCH_MAX = 10;
/** 묶음 전체 시한(대상 수 · 동시 실행 수로 계산) — 엣지 위임 회신 시한이 이 값을 쓴다. */
export function batchBudgetMs(mode, n, concurrency = 4) {
  const per = TARGET_MS[mode] || TARGET_MS.change;
  return Math.ceil(Math.max(1, n) / Math.max(1, concurrency)) * per + 20_000;
}

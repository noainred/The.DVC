/**
 * collector/pullTarget.js — pull 대상 수집 서버 판정 하나(v3.74.1). 주기 pull · 즉시 당김(puller.js) · 서비스 점검 '전력 수집' 행의
 *   판정 증거(health/powerEvidence.js)가 같은 함수를 쓴다(비활성 · 데모 수집기의 남은 상태를 출처로 세지 않게 — 반증 3회차 R1 · E2).
 *
 * 따로 둔 까닭(반증 4회차): 판정 증거는 스냅샷을 만드는 store.js 가 모은다 — puller.js 는 무거운 import 그래프(엣지 export 정제 · 전력 DB ·
 *   데모 시드)를 끌고 오므로 store 쪽 그래프에 넣지 않는다. 이 파일은 데모 판정(mock/demo/edge.js — leaf)만 쓴다. puller.js 는 다시 내보낸다.
 */
import { isDemoCollector } from '../mock/demo/edge.js';

/**
 * 활성 · URL 있음 · 데모 엣지 아님.
 * @param {object} c 등록부 항목
 */
export function isPullTarget(c) {
  return !!c && typeof c === 'object' && c.enabled !== false && !!c.url && !isDemoCollector(c);
}

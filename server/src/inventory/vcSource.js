/**
 * inventory/vcSource.js — 'REST 로 받은 vCenter 인가'(Tools 보고 guestDetailedData 를 읽지 않는 수집) 판정 한 벌(v3.70 · 5축 L13).
 * 실제 OS 집계(osActual) · 점검 카드(osProbe) · 기록기(osRecorder)가 같은 술어를 쓴다 — 예전에는 네 곳에 같은 식이 따로 있었다.
 * 잎 모듈(의존 없음).
 */
export function restCollected(vc) {
  return !!vc && typeof vc === 'object' && (vc.collectSource === 'rest' || vc.collectMethod === 'rest');
}

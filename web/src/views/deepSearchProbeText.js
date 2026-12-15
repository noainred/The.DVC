/**
 * 13회차(사용자 결정 1 — 심층 검색 게스트 탐침도 포탈 전체 계정 장부): 탐침 결과의 오류 목록을 화면에 나누어 보인다(순수).
 *
 * 서버(server/src/search/deepSearch.js guestProbe)는 VM 마다의 오류(vm 칸이 있음)를 먼저 쌓고, 계정 판정으로 건너뛴 사유 · 로그인 실패 ·
 * vCLS 제외 같은 **vCenter · 전체 단위 사유(vm 칸 없음)를 맨 뒤에** 붙인다. 예전 화면은 앞 3건만 보여 '게스트 로그인 실패' 넷 뒤에 있는
 * '그 계정을 멈췄습니다 — VM 496대는 탐침하지 않았습니다' 를 가렸다(조용한 건너뜀과 같다). 이제 사유 줄은 모두 먼저, VM 오류는 수와 앞 몇 건만.
 */
export const REASON_MAX = 20;   // vCenter 64곳 × 사유 다섯 — 화면은 앞 20줄 + 남은 수
export const VM_ERR_SHOW = 3;

export function probeErrorView(errors) {
  const all = Array.isArray(errors) ? errors.filter((e) => e && typeof e === 'object' && typeof e.error === 'string') : [];
  const reasons = all.filter((e) => !e.vm);
  const vmErrs = all.filter((e) => e.vm);
  return {
    reasons: reasons.slice(0, REASON_MAX).map((e) => (e.vcenterId ? `${e.vcenterId}: ${e.error}` : e.error)),
    reasonsMore: Math.max(0, reasons.length - REASON_MAX),
    vmCount: vmErrs.length,
    vmSample: vmErrs.slice(0, VM_ERR_SHOW).map((e) => `${e.vm} — ${e.error}`),
  };
}

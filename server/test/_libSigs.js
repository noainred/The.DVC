/**
 * 반증 13회차 I(L13-1 · L13-2): install.sh 교체 구간(# 2) Runtime ~ # 4) Config)은 lib(release-verify-lib.sh)의 **끝내는 신호 표** 하나를 쓴다
 *   (vp_trap_term_sigs vp_swap_trap → 구간 끝에서 vp_trap_term_sigs vp_sig_stop). 구간만 떼어 돌리는 옛 시험(ossecDbg1I · 2I · 3I · packagingAudit109 · rebut113)은
 *   lib 를 통째로 source 하지 않고 필요한 함수만 싣는다 — 그 꼴 그대로 신호 표 함수 셋과 표 초기화 한 줄을 함께 싣는다(한 벌 — 이 헬퍼).
 */
const NAMES = ['vp_term_sigs_init', 'vp_trap_term_sigs', 'vp_sig_stop'];

/** lib 원문 → 신호 표 함수 셋 + 초기화 호출(셸 원문). 함수가 없으면 던진다(시험이 조용히 빈 글을 싣지 않게). */
export function libSigText(libText) {
  const t = String(libText);
  const fns = NAMES.map((n) => {
    const a = t.indexOf(`\n${n}() {`);
    const b = a < 0 ? -1 : t.indexOf('\n}\n', a + 1);
    if (a < 0 || b < 0) throw new Error(`release-verify-lib.sh 에 ${n} 가 없다`);
    return t.slice(a + 1, b + 3);
  });
  return `VP_TERM_SIGNAMES=(); VP_TERM_SIGNUMS=()\n${fns.join('')}vp_term_sigs_init\n`;
}

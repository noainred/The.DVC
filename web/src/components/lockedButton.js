/**
 * components/lockedButton.js — 누르는 동안 잠그는 단추의 속성 한 벌. 랙 실장도 화면(rackView.js)에서 떼어 냈다(2026-12-23 · VM 성격 지정 디버깅 4회차):
 *   그 모듈은 77KB 라 다른 화면이 이 함수 하나 때문에 끌어오지 않게. rackView.js 는 같은 이름으로 다시 내보낸다(기존 시험 · 호출부 그대로).
 */

/**
 * 누르는 동안 잠그는 단추의 속성(31회차 R31W-1 — 그 전부터 · A/B 재현): 누른 단추에 `disabled` 를 걸면 브라우저가 초점을 문서(body)로 떨어뜨려
 *   키보드 사용자가 처음부터 다시 Tab 해야 했다(랙 — 되돌리기 확인 · 저장 · 엑셀 받기 · 기록 정리 / VM 성격 지정 — 저장 · 다시 확인함 · 목록 다시 받기). 잠금은 `aria-disabled` + 누름 무시로 — 초점은 그 단추에 남는다.
 *   판 목록 단추 · '취소' 처럼 잠그는 동안 누를 일이 없는 단추는 `disabled` 그대로다(30회차가 고정).
 *   모양(흐림 · 금지 커서)은 style 을 넘기면 **같은 잠금 값으로** 여기서 만든다(32회차 — 모양을 부르는 쪽이 따로 주면 둘이 어긋날 수 있었고
 *   시험이 그 어긋남을 잡지 못했다: 웹 변이 W7~W10 생존). style 을 넘기지 않으면 예전처럼 속성만 돌려준다.
 * @param {boolean} locked
 * @param {Function} onClick
 * @param {object} [style]  단추 기본 모양 — 주면 잠금일 때 흐림 · 금지 커서를 얹어 style 로 함께 돌려준다
 * @returns {{ 'aria-disabled'?: true, onClick: Function | undefined, style?: object }}
 */
export function lockedButtonProps(locked, onClick, style) {
  const p = locked ? { 'aria-disabled': true, onClick: undefined } : { onClick };
  if (style !== undefined) p.style = locked ? { ...style, opacity: 0.5, cursor: 'not-allowed' } : style;
  return p;
}

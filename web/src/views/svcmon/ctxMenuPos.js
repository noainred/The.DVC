/**
 * svcmon/ctxMenuPos.js — 우클릭 메뉴를 화면 안에 놓는다(순수 · v3.133).
 *
 * 시안 대조(2026-12-22 monitoring-autoreg ⑧-b · B29)에서 찾은 결함: 메뉴 높이가 약 410px(v2.960 사용 · 중지 세 줄 + 구분선이 더해짐)인데
 * 위치는 `innerHeight - 320` 으로만 보정해, 1440×900 에서 트리 아래쪽을 우클릭하면 메뉴 아래 약 90px 가 화면 밖으로 나갔다.
 * 메뉴는 position:fixed 라 스크롤로도 닿지 않아 '폴더 이름 변경 · 폴더 삭제' 를 누를 수 없었다.
 *
 * 규약: 높이 · 폭은 **그려진 메뉴를 잰 값**으로 받는다(숫자를 박지 않는다 — 메뉴 줄은 권한 · 대상 · 폴더에 따라 늘고 준다).
 * 화면보다 메뉴가 크면 위 여백에 붙이고 maxHeight 로 줄여 메뉴 안에서 스크롤하게 한다(어느 항목도 화면 밖에 남지 않는다).
 * 잰 값이 없으면(첫 그리기 전) 0 으로 보고 누른 자리에 둔다 — 그 뒤 잰 값으로 다시 놓는다(useLayoutEffect · 그리기 전에 끝난다).
 */
export const MENU_MARGIN = 8;

const fin = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/**
 * @param {{ x:number, y:number, w?:number, h?:number, vw:number, vh:number, margin?:number }} a — x · y 는 누른 자리(clientX · clientY), w · h 는 잰 메뉴 크기, vw · vh 는 창 크기
 * @returns {{ left:number, top:number, maxHeight:number }}
 */
export function fitMenu({ x, y, w, h, vw, vh, margin = MENU_MARGIN } = {}) {
  const W = Math.max(0, fin(w));
  const H = Math.max(0, fin(h));
  const VW = Math.max(0, fin(vw));
  const VH = Math.max(0, fin(vh));
  const maxHeight = Math.max(0, VH - margin * 2);
  const shown = Math.min(H, maxHeight);   // 화면보다 크면 줄어든 높이로 놓는다
  const left = Math.max(margin, Math.min(fin(x), VW - W - margin));
  const top = Math.max(margin, Math.min(fin(y), VH - shown - margin));
  return { left, top, maxHeight };
}

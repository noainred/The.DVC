/**
 * deviceFlowLayout.js — '3단 지도(장비 → 엣지 → 메인)' 의 배치(v2.588, 순수).
 *
 * 한 줄 = 엣지 하나: [장비 묶음 칩들] ── [엣지 카드] ── [메인]. 맨 위 줄은 메인 직접 수집 장비(엣지 칸은 비운다).
 * 메인은 모든 줄을 세로로 덮는 긴 카드라, 엣지 → 메인 선은 거의 수평이다(28곳이어도 선이 서로 엉키지 않는다).
 * 폭은 **상자를 재서** 맞춘다(v3.130.1 — `geometry(폭)`): 예전에는 1344px 로 박아 '1440px 본문 안' 이라 적었는데, 그 본문 폭은 왼쪽 메뉴를 접었을 때 값이다.
 *   메뉴를 편 기본 화면(1440)의 상자는 1154px(실측)라 **메인 카드가 오른쪽에서 잘려** 있었다(화면 판독 — 데이터 흐름 지도에서 같은 날 고친 결함의 형제).
 *   `MIN_W` ~ `W` 사이에서 상자를 따라가며 칩 ↔ 엣지 ↔ 메인 사이 간격만 줄인다(카드 폭은 그대로). 그보다 좁으면 그래프 상자만 가로 스크롤 + 화면의 안내.
 */
import { worstTone } from './deviceFlowText.js';

export const W = 1344;
export const HEAD_H = 26;
export const TOP = HEAD_H + 6;
export const CHIP_X = 0;
export const CHIP_W = 84;
export const CHIP_GAP = 6;
export const CHIP_H = 46;
export const CHIPS_MAX_X = CHIP_X + 5 * CHIP_W + 4 * CHIP_GAP; // 종류 5개가 다 있어도 들어간다
export const EDGE_X = 540;
export const EDGE_W = 260;
export const ROW_H = 58;
export const ROW_GAP = 10;
export const MAIN_X = 1064;
export const MAIN_W = 280;
// 가장 좁은 그래프 폭 = 칩 5개(444) + 간격 32 + 엣지(260) + 간격 88 + 메인(280). 간격이 이보다 줄면 엣지 → 메인 선이 읽히지 않는다.
export const MIN_W = 1104;

/**
 * 그래프 폭에 맞춘 열 자리(v3.130.1). 폭이 없으면(시험 · 첫 그리기) 기본 `W`.
 *  · 줄이는 몫은 두 간격(칩 끝 ↔ 엣지 · 엣지 ↔ 메인)에 원래 비율대로 나눈다.
 *  · `fits` = 요청한 폭 안에 다 들어간다(false 면 화면이 가로 스크롤 안내를 낸다).
 */
export function geometry(widthIn) {
  const asked = Number.isFinite(widthIn) && widthIn > 0 ? Math.floor(widthIn) : W;
  const width = Math.max(MIN_W, Math.min(W, asked));
  const cut = W - width;
  const gapA = EDGE_X - CHIPS_MAX_X; const gapB = MAIN_X - (EDGE_X + EDGE_W);
  const cutA = Math.round((cut * gapA) / (gapA + gapB));
  return { width, edgeX: EDGE_X - cutA, mainX: MAIN_X - cut, fits: asked >= width };
}
// v2.599: 240 이면 엣지 0~2곳에서 메인 카드 내용(실측 scrollHeight 256px + 테두리 2px)이 잘려 선 범례의
//   마지막 줄 '기록 없음' 이 보이지 않았다(Chromium 판독에서 발견 — 수치로는 안 잡혔다). 카드 줄을 늘리면 다시 잴 것.
export const MAIN_MIN_H = 264;

const curve = (x1, y1, x2, y2) => {
  const mx = (x1 + x2) / 2;
  return `M${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`;
};

/**
 * @param data  서버 응답(main·edges)
 * @param sel   null | {type:'edge', id} | {type:'main'} | {type:'group', where, edgeId, kind}
 * @param opt   {width?: number}  그래프가 쓸 수 있는 폭(상자 안쪽). 없으면 기본 폭
 */
export function layoutDeviceFlow(data = {}, sel = null, { width } = {}) {
  const G = geometry(width);
  const EX = G.edgeX; const MX = G.mainX;
  const edges = data.edges || [];
  const mainGroups = data.main?.groups || [];
  const selRow = sel?.type === 'edge' ? `edge:${sel.id}` : sel?.type === 'main' ? 'main' : sel?.type === 'group' ? (sel.where === 'main' ? 'main' : sel.where === 'edge' ? `edge:${sel.edgeId}` : null) : null;

  const rows = [];
  const rowOf = (key, kind, groups, edge) => {
    const i = rows.length;
    const y = TOP + i * (ROW_H + ROW_GAP);
    const cy = y + ROW_H / 2;
    const chips = groups.map((g, j) => ({ kind: g.kind, group: g, x: CHIP_X + j * (CHIP_W + CHIP_GAP), y: cy - CHIP_H / 2, w: CHIP_W, h: CHIP_H }));
    const chipsEnd = chips.length ? chips[chips.length - 1].x + CHIP_W : CHIP_X;
    const tone = worstTone(groups);
    const dim = selRow ? selRow !== key : false;
    const row = { key, kind, y, h: ROW_H, cy, chips, dim, edgeId: edge?.id ?? null };
    if (kind === 'direct') {
      // 메인 직접 — 엣지 칸을 지나 메인으로 곧장(점선 아님: 실제 수집 경로다)
      row.inLine = chips.length ? { d: `M${chipsEnd} ${cy} L${MX} ${cy}`, tone } : null;
      row.outLine = null;
    } else {
      row.inLine = chips.length ? { d: curve(chipsEnd, cy, EX, cy), tone } : null;
      row.outLine = { d: `M${EX + EDGE_W} ${cy} L${MX} ${cy}`, state: edge.line || 'none', dashed: (edge.line || 'none') === 'none' };
      row.edge = { x: EX, y, w: EDGE_W, h: ROW_H };
    }
    rows.push(row);
  };
  rowOf('main', 'direct', mainGroups, null);
  for (const e of edges) rowOf(`edge:${e.id}`, 'edge', e.groups || [], e);

  /*
   * v2.599(감사 WEB2599-06): 엣지가 0곳이면 가운데 '② 엣지' 열이 설명 없이 비었다(형제 데이터 흐름 지도는
   *   '엣지가 없습니다' 를 말한다). 엣지 한 줄 자리에 안내 상자를 둔다 — 줄(rows)로 넣지 않는다(엣지가 아니다).
   */
  const emptyEdges = edges.length === 0
    ? { x: EX, y: TOP + rows.length * (ROW_H + ROW_GAP), w: EDGE_W, h: ROW_H * 2 }
    : null;
  const last = rows[rows.length - 1];
  const bottom = Math.max(last.y + last.h, emptyEdges ? emptyEdges.y + emptyEdges.h : 0);
  const mainH = Math.max(MAIN_MIN_H, bottom - TOP);
  const height = TOP + mainH + 16;
  return { width: G.width, fits: G.fits, height, rows, emptyEdges, main: { x: MX, y: TOP, w: MAIN_W, h: mainH }, cols: { chips: CHIP_X, edge: EX, main: MX } };
}

/**
 * commMapLayout.js — 통신 지도 라디얼 배치(순수, vitest 고정, v2.584).
 *
 * 형태(사용자 캡처): 중앙 허브 → 안쪽 링(엣지) → 바깥 링(각 엣지가 위임받은 자원). 엣지마다 바깥 링에
 * **부채꼴(sector)** 을 자원 수에 비례해 배정하고 엣지 노드를 그 부채꼴 가운데 각도에 둔다 — 그래야
 * 안쪽 노드와 그 자원이 방사형으로 맞물린다. 중앙 직접 자원은 허브 전용 부채꼴에 둔다.
 *
 * 규칙:
 *  · 좌표계는 viewBox 정사각(`size`), 중심 (size/2, size/2). 반지름은 비율(`R_EDGE`·`R_RES`)로 잡는다.
 *  · 바깥 노드가 `LABEL_MAX` 를 넘으면 라벨을 끄고(겹침) 툴팁만 남긴다 — 그 사실은 `labelsHidden` 으로 밝힌다.
 *  · 서버가 이미 종류별 상한으로 잘랐다(`omitted`). 여기서는 그 개수를 ‘+N’ 노드로 그린다(조용한 상한 금지).
 *  · 엣지가 0곳이어도 허브와 직접 자원은 그린다(화면이 비지 않게).
 *  · **엣지 부채꼴에는 최소 각**이 있다(v3.130.1 — `MIN_EDGE_ARC`): 이웃 엣지 노드가 서로 덮지 않을 만큼. 예전에는 자원 수 비례뿐이라
 *    직접 자원이 많은 설치에서 자원이 적은 엣지들의 부채꼴이 1° 남짓이 되어 **노드가 거의 한 자리에 겹쳤다**(실측: 직접 자원 약 300 · 자원 0개 엣지 3곳 →
 *    노드 중심 간격 약 10 · 반지름 15 — 아래 노드는 마우스로 누를 수 없었다). 최소 각을 먼저 주고 나머지를 자원 수에 비례해 나눈다.
 *    엣지가 너무 많아 최소 각의 합이 원을 넘으면 최소 각을 줄인다(그때는 겹칠 수 있다 — `edgeCrowded`).
 */
export const R_EDGE = 0.30;   // 엣지 링 반지름(size 대비)
export const R_RES = 0.455;   // 자원 링 반지름
export const HUB_R = 0.075;   // 허브 반지름
export const LABEL_MAX = 72;  // 바깥 라벨을 그릴 최대 노드 수
export const MIN_SECTOR_W = 1; // 부채꼴 가중치 하한(자원 0개 엣지도 자리를 갖는다)
export const EDGE_NODE_R = 0.019;  // 엣지 노드 반지름(선택했을 때 — size 대비). 화면(CommMap.jsx)의 r=19 와 같다(시험이 대조).
export const MIN_EDGE_ARC = 0.046; // 이웃 엣지 노드 중심 사이의 최소 호 길이(size 대비) = 노드 지름 + 여유
export const EDGE_ARC_SHARE = 0.85; // 최소 각들의 합이 원에서 차지할 수 있는 최대 몫(나머지는 자원 수 비례 · 직접 자원 부채꼴)

const TAU = Math.PI * 2;
const KINDS = ['vcenter', 'storage', 'sanswitch', 'pdu'];

/** 부채꼴 안에 n개를 고르게 — 양 끝에 여백을 둬 이웃 부채꼴과 붙지 않게. */
function spread(a0, a1, n) {
  if (n <= 0) return [];
  const w = a1 - a0; const pad = Math.min(w * 0.12, 0.05);
  const s = a0 + pad; const e = a1 - pad;
  if (n === 1) return [(s + e) / 2];
  const step = (e - s) / (n - 1);
  return Array.from({ length: n }, (_, i) => s + step * i);
}

function polar(cx, cy, r, a) { return { x: +(cx + r * Math.cos(a)).toFixed(2), y: +(cy + r * Math.sin(a)).toFixed(2) }; }

/** 자원 목록을 종류 순서로 평탄화 + ‘+N’ 자리표시. */
function flattenResources(res) {
  const out = []; let omitted = 0;
  for (const k of KINDS) {
    const g = res?.[k]; if (!g) continue;
    for (const it of g.items || []) out.push({ ...it, kind: k });
    omitted += Number(g.omitted) || 0;
  }
  return { list: out, omitted };
}

/**
 * @param {object} data  `/tools/comm-map` 응답
 * @param {{size?:number}} opt
 */
export function layoutCommMap(data, { size = 1000 } = {}) {
  const cx = size / 2; const cy = size / 2;
  const rEdge = size * R_EDGE; const rRes = size * R_RES; const hubR = size * HUB_R;
  const edges = Array.isArray(data?.edges) ? data.edges : [];
  const direct = flattenResources(data?.hub?.direct);

  // 부채꼴 가중치: 자원 수 + 1(라벨 자리). 직접 자원은 허브의 부채꼴(엣지가 있을 때만 별도 자리).
  const groups = edges.map((e) => ({ kind: 'edge', e, res: flattenResources(e.resources), w: 0 }));
  if (direct.list.length || direct.omitted) groups.push({ kind: 'direct', e: null, res: direct, w: 0 });
  for (const g of groups) g.w = Math.max(MIN_SECTOR_W, g.res.list.length + (g.res.omitted ? 1 : 0) + 1);
  // 부채꼴 각: 엣지에 최소 각을 먼저 주고(이웃 노드가 겹치지 않게) 나머지를 가중치에 비례해 나눈다. 비례 몫이 최소 각보다 작은 엣지를 최소 각에 고정하고
  //   남은 각을 다시 나누기를, 더 고정할 것이 없을 때까지 되풀이한다(엣지 수만큼만 돈다).
  const nEdge = edges.length;
  const wantA = MIN_EDGE_ARC / R_EDGE;
  const minA = nEdge ? Math.min(wantA, (TAU * EDGE_ARC_SHARE) / nEdge) : 0;
  const pinned = new Set();
  for (let guard = 0; guard <= groups.length; guard++) {
    const freeW = groups.reduce((s, g) => s + (pinned.has(g) ? 0 : g.w), 0);
    const freeA = TAU - pinned.size * minA;
    let added = false;
    for (const g of groups) {
      if (g.kind !== 'edge' || pinned.has(g)) continue;
      if (freeW <= 0 || freeA * (g.w / freeW) < minA) { pinned.add(g); added = true; }
    }
    if (!added) { for (const g of groups) g.a = pinned.has(g) ? minA : (freeW > 0 ? freeA * (g.w / freeW) : 0); break; }
  }

  let a = -Math.PI / 2; // 12시 방향부터 시계 방향
  const edgeNodes = []; const resNodes = []; const moreNodes = []; let directSector = null;
  for (const g of groups) {
    const a0 = a; const a1 = a + g.a; a = a1;
    const mid = (a0 + a1) / 2;
    const slots = g.res.list.length + (g.res.omitted ? 1 : 0);
    const angles = spread(a0, a1, slots);
    const owner = g.kind === 'edge' ? g.e.id : '(central)';
    g.res.list.forEach((r, i) => {
      const ang = angles[i];
      resNodes.push({ ...polar(cx, cy, rRes, ang), angle: ang, id: `${owner}|${r.kind}|${r.id}`, owner, kind: r.kind, name: r.name, state: r.state, raw: r });
    });
    if (g.res.omitted) {
      const ang = angles[slots - 1];
      moreNodes.push({ ...polar(cx, cy, rRes, ang), angle: ang, owner, count: g.res.omitted });
    }
    if (g.kind === 'edge') edgeNodes.push({ ...polar(cx, cy, rEdge, mid), angle: mid, sector: [a0, a1], id: g.e.id, name: g.e.name, state: g.e.state, raw: g.e });
    else directSector = { angle: mid, sector: [a0, a1], count: g.res.list.length, omitted: g.res.omitted };
  }
  const outerCount = resNodes.length + moreNodes.length;
  return {
    size, cx, cy, rEdge, rRes, hubR,
    hub: { x: cx, y: cy, r: hubR },
    edges: edgeNodes, resources: resNodes, more: moreNodes, directSector,
    labelsHidden: outerCount > LABEL_MAX, outerCount,
    edgeCrowded: nEdge > 0 && minA < wantA, // 엣지가 많아 최소 간격을 지키지 못했다(노드가 겹칠 수 있다)
  };
}

/** 두 점 사이의 살짝 휜 경로(입자 애니메이션의 mpath). `bend` 부호로 두 가닥을 나눈다. */
export function arcPath(x1, y1, x2, y2, bend = 0.08) {
  const mx = (x1 + x2) / 2; const my = (y1 + y2) / 2;
  const dx = x2 - x1; const dy = y2 - y1; const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len; const ny = dx / len; // 법선
  const qx = +(mx + nx * len * bend).toFixed(2); const qy = +(my + ny * len * bend).toFixed(2);
  return `M ${x1} ${y1} Q ${qx} ${qy} ${x2} ${y2}`;
}

/** 라벨 정렬 — 오른쪽 반원은 시작 정렬, 왼쪽 반원은 끝 정렬(라벨이 안쪽으로 파고들지 않게). */
/** 글자 폭 추정(viewBox 단위) — 한글 · 한자 · 가나는 1em, 그 밖은 0.62em(굵은 글꼴 기준으로 넉넉히). 실측이 아니라 겹침을 피하기 위한 어림이다. */
export function estTextWidth(text, fontSize) {
  let w = 0;
  for (const ch of String(text ?? '')) w += (ch.codePointAt(0) > 0x2e7f ? 1 : 0.62) * fontSize;
  return w;
}

export const LABEL_GAP = 26; // 엣지 노드 중심 → 이름의 기준점(0단)

/**
 * 엣지 이름의 자리(v3.130.1) — 이웃 이름의 추정 상자가 겹치면 **바깥으로 한 단씩** 민다.
 * 예전에는 모든 이름이 노드에서 같은 거리(26)에 있어, 위 · 아래쪽에서 이웃한 엣지의 이름이 서로 덮였다(화면 실측).
 *  · 각도 순서대로 놓으며, 이미 놓인 이름과 겹치지 않는 가장 안쪽 단을 고른다(엣지 수의 제곱 — 엣지는 수십 곳).
 *  · 단은 바깥 링을 넘지 않는다(`room` = 두 링 사이). 빈 단이 없으면 0단에 두고 `crowded` 로 밝힌다(화면이 그 사실을 적는다).
 * @param {Array<{id:string,name:string,x:number,y:number,angle:number}>} edgeNodes  `layoutCommMap().edges`
 * @param {{fontSize?:number, room?:number}} opt
 * @returns {{labels: Array<{id:string,x:number,y:number,anchor:string,level:number}>, crowded:boolean}}
 */
export function placeEdgeLabels(edgeNodes, { fontSize = 21, room = 155 } = {}) {
  const nodes = Array.isArray(edgeNodes) ? edgeNodes : [];
  const step = fontSize * 1.4; const pad = 4;
  const maxLevel = Math.max(0, Math.floor((room - LABEL_GAP - fontSize) / step));
  const placed = []; const labels = []; let crowded = false;
  const at = (e, level, anchor, w) => {
    const d = LABEL_GAP + level * step;
    const x = e.x + Math.cos(e.angle) * d; const y = e.y + Math.sin(e.angle) * d + 7;
    const x0 = anchor === 'start' ? x : anchor === 'end' ? x - w : x - w / 2;
    return { level, x, y, box: { x0: x0 - pad, x1: x0 + w + pad, y0: y - fontSize, y1: y + fontSize * 0.28 } };
  };
  const hits = (b) => placed.some((p) => p.x0 < b.x1 && b.x0 < p.x1 && p.y0 < b.y1 && b.y0 < p.y1);
  for (const e of nodes) {
    const anchor = labelAnchor(e.angle); const w = estTextWidth(e.name, fontSize);
    let pick = null;
    for (let level = 0; level <= maxLevel; level++) { const c = at(e, level, anchor, w); if (!hits(c.box)) { pick = c; break; } }
    if (!pick) { pick = at(e, 0, anchor, w); crowded = true; }
    placed.push(pick.box);
    labels.push({ id: e.id, x: +pick.x.toFixed(2), y: +pick.y.toFixed(2), anchor, level: pick.level });
  }
  return { labels, crowded };
}

export function labelAnchor(angle) {
  const c = Math.cos(angle);
  if (Math.abs(c) < 0.12) return 'middle';
  return c > 0 ? 'start' : 'end';
}

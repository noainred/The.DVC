import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { layoutCommMap, arcPath, labelAnchor, placeEdgeLabels, estTextWidth, LABEL_GAP, LABEL_MAX, R_EDGE, R_RES, EDGE_NODE_R, MIN_EDGE_ARC, EDGE_ARC_SHARE } from './commMapLayout.js';

const res = (n, kind = 'storage', omitted = 0) => ({ [kind]: { items: Array.from({ length: n }, (_, i) => ({ id: `${kind}${i}`, name: `${kind}${i}`, state: 'registered' })), total: n + omitted, omitted } });
const data = (edges, direct = {}) => ({ edges, hub: { direct } });

describe('layoutCommMap', () => {
  it('엣지 노드는 자기 부채꼴 가운데에 있고 자원은 그 부채꼴 안에 있다', () => {
    const L = layoutCommMap(data([{ id: 'a', name: 'A', state: 'ok', resources: res(3) }, { id: 'b', name: 'B', state: 'ok', resources: res(1, 'vcenter') }]), { size: 1000 });
    expect(L.edges).toHaveLength(2);
    for (const e of L.edges) {
      expect(e.angle).toBeCloseTo((e.sector[0] + e.sector[1]) / 2, 9);
      for (const r of L.resources.filter((x) => x.owner === e.id)) { expect(r.angle).toBeGreaterThan(e.sector[0]); expect(r.angle).toBeLessThan(e.sector[1]); }
      expect(Math.hypot(e.x - 500, e.y - 500)).toBeCloseTo(1000 * R_EDGE, 0);
    }
    expect(L.resources).toHaveLength(4);
    for (const r of L.resources) expect(Math.hypot(r.x - 500, r.y - 500)).toBeCloseTo(1000 * R_RES, 0);
    expect(L.labelsHidden).toBe(false);
    expect(L.directSector).toBeNull();
  });
  it('부채꼴 폭은 자원 수에 비례하고 전체 합은 2π 다', () => {
    const L = layoutCommMap(data([{ id: 'big', name: 'B', state: 'ok', resources: res(9) }, { id: 'small', name: 'S', state: 'ok', resources: {} }]));
    const w = (e) => e.sector[1] - e.sector[0];
    const big = L.edges.find((e) => e.id === 'big'); const small = L.edges.find((e) => e.id === 'small');
    expect(w(big)).toBeGreaterThan(w(small));
    expect(w(big) + w(small)).toBeCloseTo(Math.PI * 2, 9);
    expect(w(small)).toBeGreaterThan(0); // 자원 0개 엣지도 자리를 갖는다
  });
  it('생략(omitted)은 +N 노드로 그리고, 직접 자원은 허브 부채꼴에 둔다', () => {
    const L = layoutCommMap(data([{ id: 'a', name: 'A', state: 'ok', resources: res(2, 'storage', 5) }], res(3, 'vcenter', 1)));
    expect(L.more.map((m) => [m.owner, m.count])).toEqual([['a', 5], ['(central)', 1]]);
    expect(L.directSector.count).toBe(3); expect(L.directSector.omitted).toBe(1);
    expect(L.resources.filter((r) => r.owner === '(central)')).toHaveLength(3);
  });
  it('바깥 노드가 LABEL_MAX 를 넘으면 labelsHidden 이고 개수를 밝힌다', () => {
    const L = layoutCommMap(data([{ id: 'a', name: 'A', state: 'ok', resources: res(LABEL_MAX + 1) }]));
    expect(L.labelsHidden).toBe(true); expect(L.outerCount).toBe(LABEL_MAX + 1);
  });
  // v3.131.1 — 화면에서 본 결함: 직접 자원이 많고 자원이 적은 엣지가 이웃하면 엣지 노드가 한 자리에 겹쳐 아래 노드를 누를 수 없었다.
  it('이웃 엣지 노드는 서로 덮지 않는다 — 자원이 0개인 엣지들 옆에 직접 자원이 300개 있어도', () => {
    const edges = ['a', 'b', 'c'].map((id) => ({ id, name: id, state: 'ok', resources: {} }));
    const L = layoutCommMap(data(edges, res(300, 'pdu')), { size: 1000 });
    const d = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
    const dia = 2 * EDGE_NODE_R * 1000;
    for (let i = 0; i < L.edges.length; i++) for (let j = i + 1; j < L.edges.length; j++) {
      expect(d(L.edges[i], L.edges[j]), `${L.edges[i].id}-${L.edges[j].id}`).toBeGreaterThanOrEqual(dia);
    }
    expect(L.edgeCrowded).toBe(false);
    // 전체 합은 여전히 2π · 직접 자원 부채꼴이 나머지를 갖는다 · 자원은 자기 부채꼴 안
    const sum = L.edges.reduce((s, e) => s + (e.sector[1] - e.sector[0]), 0) + (L.directSector.sector[1] - L.directSector.sector[0]);
    expect(sum).toBeCloseTo(Math.PI * 2, 9);
    for (const e of L.edges) expect(e.sector[1] - e.sector[0]).toBeCloseTo(MIN_EDGE_ARC / R_EDGE, 9);
    expect(L.resources).toHaveLength(300);
    for (const r of L.resources) { expect(r.angle).toBeGreaterThan(L.directSector.sector[0]); expect(r.angle).toBeLessThan(L.directSector.sector[1]); }
  });
  it('최소 각은 작은 부채꼴만 넓힌다 — 큰 엣지끼리의 비율은 자원 수 그대로다', () => {
    const big = (id, n) => ({ id, name: id, state: 'ok', resources: res(n) });
    const L = layoutCommMap(data([big('x', 99), { id: 's1', name: 's1', state: 'ok', resources: {} }, big('y', 49), { id: 's2', name: 's2', state: 'ok', resources: res(1, 'vcenter') }]));
    const w = (id) => { const e = L.edges.find((z) => z.id === id); return e.sector[1] - e.sector[0]; };
    expect(w('x') / w('y')).toBeCloseTo(100 / 50, 9);          // 가중치 = 자원 수 + 1
    expect(w('s1')).toBeCloseTo(MIN_EDGE_ARC / R_EDGE, 9);
    expect(w('s2')).toBeCloseTo(MIN_EDGE_ARC / R_EDGE, 9);
    expect(w('x') + w('y') + w('s1') + w('s2')).toBeCloseTo(Math.PI * 2, 9);
    // 최소 각은 엣지 노드를 위한 것이다 — 직접 자원 부채꼴(노드가 없다)은 작아도 비례 그대로 둔다
    const L3 = layoutCommMap(data([big('p', 200), big('q', 200)], res(1, 'pdu')));
    expect(L3.directSector.sector[1] - L3.directSector.sector[0]).toBeCloseTo((Math.PI * 2 * 2) / (201 + 201 + 2), 9);
    expect(L3.directSector.sector[1] - L3.directSector.sector[0]).toBeLessThan(MIN_EDGE_ARC / R_EDGE);
    // 엣지 28곳(운영 규모) — 자원 수가 들쭉날쭉해도 이웃 노드가 덮지 않는다
    const many = Array.from({ length: 28 }, (_, i) => big(`e${i}`, i % 5 === 0 ? 40 : 1));
    const L2 = layoutCommMap(data(many, res(120, 'pdu')));
    const ordered = L2.edges;
    for (let i = 0; i < ordered.length; i++) {
      const p = ordered[i]; const q = ordered[(i + 1) % ordered.length];
      expect(Math.hypot(p.x - q.x, p.y - q.y), `${p.id}-${q.id}`).toBeGreaterThanOrEqual(2 * EDGE_NODE_R * 1000);
    }
    expect(L2.edgeCrowded).toBe(false);
  });
  it('엣지가 너무 많으면 최소 각을 줄이고 그 사실을 밝힌다(합은 여전히 2π · 각이 음수가 되지 않는다)', () => {
    const many = Array.from({ length: 80 }, (_, i) => ({ id: `e${i}`, name: `e${i}`, state: 'ok', resources: {} }));
    const L = layoutCommMap(data(many, res(300, 'pdu')));
    expect(L.edgeCrowded).toBe(true);
    const ws = L.edges.map((e) => e.sector[1] - e.sector[0]);
    expect(Math.min(...ws)).toBeGreaterThan(0);
    expect(ws.reduce((s, x) => s + x, 0)).toBeCloseTo(Math.PI * 2 * EDGE_ARC_SHARE, 9);
    expect(L.directSector.sector[1] - L.directSector.sector[0]).toBeCloseTo(Math.PI * 2 * (1 - EDGE_ARC_SHARE), 9);
    // 직접 자원이 적으면 비례 몫이 (줄인) 최소 각보다 크다 — 그때는 비례 그대로(최소 각은 하한일 뿐 몫을 깎지 않는다)
    const L1 = layoutCommMap(data(many, res(10, 'pdu')));
    expect(L1.edgeCrowded).toBe(true);
    for (const e of L1.edges) expect(e.sector[1] - e.sector[0]).toBeCloseTo((Math.PI * 2) / (80 + 11), 9);
    // 엣지만 있고 전부 자원 0개 — 고르게 나눈다
    const L2 = layoutCommMap(data(many.slice(0, 4)));
    for (const e of L2.edges) expect(e.sector[1] - e.sector[0]).toBeCloseTo(Math.PI / 2, 9);
  });
  it('배치의 노드 반지름은 화면이 그리는 반지름과 같다(화면이 키우면 최소 간격도 따라가야 한다)', () => {
    const src = fs.readFileSync(new URL('./CommMap.jsx', import.meta.url), 'utf8');
    const m = src.match(/r=\{selected\.id === e\.id \? (\d+) : (\d+)\}/);
    expect(m, '엣지 노드의 반지름 식').toBeTruthy();
    expect(Math.max(Number(m[1]), Number(m[2])) / 1000).toBe(EDGE_NODE_R);
    expect(MIN_EDGE_ARC).toBeGreaterThanOrEqual(2 * EDGE_NODE_R);
  });
  it('데이터가 없거나 엣지가 0곳이어도 허브는 있다', () => {
    expect(layoutCommMap(null).hub).toEqual({ x: 500, y: 500, r: 75 });
    expect(layoutCommMap(data([])).edges).toEqual([]);
  });
});

// v3.131.1 — 화면에서 본 결함: 이웃한 엣지의 이름이 서로 덮였다(모든 이름이 노드에서 같은 거리).
describe('placeEdgeLabels', () => {
  const boxOf = (l, name, fs) => {
    const w = estTextWidth(name, fs);
    const x0 = l.anchor === 'start' ? l.x : l.anchor === 'end' ? l.x - w : l.x - w / 2;
    return { x0, x1: x0 + w, y0: l.y - fs, y1: l.y + fs * 0.28 };
  };
  const overlap = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
  const noOverlap = (L, fs) => {
    const P = placeEdgeLabels(L.edges, { fontSize: fs, room: L.rRes - L.rEdge });
    const boxes = P.labels.map((l, i) => boxOf(l, L.edges[i].name, fs));
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      expect(overlap(boxes[i], boxes[j]), `${L.edges[i].name} × ${L.edges[j].name}`).toBe(false);
    }
    return P;
  };
  it('이웃한 이름이 겹치면 바깥 단으로 민다 — 자원 0개 엣지 3곳 + 직접 자원 300개(겹치던 그 배치)', () => {
    const edges = ['Demo-Seoul', 'Demo-Virginia', 'Demo-Warsaw'].map((n) => ({ id: n.toLowerCase(), name: n, state: 'ok', resources: {} }));
    const L = layoutCommMap(data(edges, res(300, 'pdu')), { size: 1000 });
    // 전제: 한 단에만 두면 겹친다(이 시험이 가르는 것)
    const flat = L.edges.map((e) => boxOf({ x: e.x + Math.cos(e.angle) * LABEL_GAP, y: e.y + Math.sin(e.angle) * LABEL_GAP + 7, anchor: labelAnchor(e.angle) }, e.name, 21));
    expect(overlap(flat[0], flat[1]) || overlap(flat[1], flat[2])).toBe(true);
    const P = noOverlap(L, 21);
    expect(P.crowded).toBe(false);
    expect(P.labels[0].level).toBe(0);                       // 첫 이름은 제자리
    expect(Math.max(...P.labels.map((l) => l.level))).toBeGreaterThan(0);
    // 이름은 자기 노드의 바깥 방향에 있고 바깥 링을 넘지 않는다
    P.labels.forEach((l, i) => {
      const e = L.edges[i]; const d = Math.hypot(l.x - e.x, l.y - 7 - e.y);
      expect(d).toBeGreaterThanOrEqual(LABEL_GAP - 0.01);
      expect(L.rEdge + d + 21).toBeLessThanOrEqual(L.rRes + 0.01);
    });
  });
  it('엣지 28곳(운영 규모) — 큰 글자(좁은 화면)에서도 겹치지 않거나, 못 피하면 그 사실을 밝힌다', () => {
    const many = Array.from({ length: 28 }, (_, i) => ({ id: `e${i}`, name: `Edge-Site-${String(i).padStart(2, '0')}`, state: 'ok', resources: i % 5 === 0 ? res(40) : res(1, 'vcenter') }));
    const L = layoutCommMap(data(many, res(120, 'pdu')));
    const P21 = noOverlap(L, 21);
    expect(P21.crowded).toBe(false);
    const P30 = placeEdgeLabels(L.edges, { fontSize: 30, room: L.rRes - L.rEdge });
    expect(P30.labels).toHaveLength(28);
    if (!P30.crowded) noOverlap(L, 30);
    // 못 피한 이름은 0단(예전 자리)에 둔다 — 단을 지어내 바깥 링 밖으로 밀지 않는다
    for (const l of P30.labels) expect(LABEL_GAP + l.level * 30 * 1.4 + 30).toBeLessThanOrEqual(L.rRes - L.rEdge + 0.01);
  });
  it('겹치지 않는 배치는 건드리지 않는다(전부 0단 = 예전 자리) · 빈 입력', () => {
    const L = layoutCommMap(data(['A', 'B', 'C', 'D'].map((n) => ({ id: n, name: n, state: 'ok', resources: res(5) }))));
    const P = placeEdgeLabels(L.edges, { fontSize: 21, room: L.rRes - L.rEdge });
    expect(P.labels.map((l) => l.level)).toEqual([0, 0, 0, 0]);
    P.labels.forEach((l, i) => {
      const e = L.edges[i];
      expect(l.x).toBeCloseTo(e.x + Math.cos(e.angle) * 26, 1);
      expect(l.y).toBeCloseTo(e.y + Math.sin(e.angle) * 26 + 7, 1);
      expect(l.anchor).toBe(labelAnchor(e.angle));
    });
    expect(placeEdgeLabels(null)).toEqual({ labels: [], crowded: false });
    expect(placeEdgeLabels([])).toEqual({ labels: [], crowded: false });
  });
  it('글자 폭 어림 — 한글은 1em · 그 밖은 0.62em · 값이 없으면 0', () => {
    expect(estTextWidth('가나', 20)).toBe(40);
    expect(estTextWidth('ab', 20)).toBeCloseTo(24.8, 9);
    expect(estTextWidth(null, 20)).toBe(0);
    expect(estTextWidth(undefined, 20)).toBe(0);
  });
  it('화면이 이 배치를 쓴다 — 이름의 자리를 노드에서 같은 거리로 박아 두지 않는다', () => {
    const src = fs.readFileSync(new URL('./CommMap.jsx', import.meta.url), 'utf8');
    expect(src).toMatch(/placeEdgeLabels\(layout\.edges, \{ fontSize: fontEdge, room: layout\.rRes - layout\.rEdge \}\)/);
    expect(src).not.toMatch(/Math\.cos\(e\.angle\) \* 26/);
    expect(src).toMatch(/edgeLabels\.crowded/); // 못 피했으면 화면이 밝힌다
    expect(src).toMatch(/<title>\{`\$\{e\.name\} — \$\{edgeSummary\(e\.raw, now\)\}`\}<\/title>/); // 겹친 이름은 마우스를 올려 읽는다 — 툴팁에 이름이 있어야 한다
  });
});

describe('arcPath / labelAnchor', () => {
  it('두 점을 잇는 2차 곡선이고 bend 부호로 두 가닥이 갈린다', () => {
    expect(arcPath(0, 0, 100, 0, 0.1)).toBe('M 0 0 Q 50 10 100 0');
    expect(arcPath(100, 0, 0, 0, 0.1)).toBe('M 100 0 Q 50 -10 0 0');
  });
  it('오른쪽은 start · 왼쪽은 end · 위아래는 middle', () => {
    expect(labelAnchor(0)).toBe('start'); expect(labelAnchor(Math.PI)).toBe('end');
    expect(labelAnchor(-Math.PI / 2)).toBe('middle'); expect(labelAnchor(Math.PI / 2)).toBe('middle');
  });
});

/** 다발의 좌표 — 가닥 수가 자료와 맞고, 조회마다 흔들리지 않고, 꼬리표가 통로를 벗어나지 않는지 본다. */
import { describe, it, expect } from 'vitest';
import { flow, usual, POLL, M, box, wide, narrow } from '../../../test/_flowKit.js';
import { buildBoardModel } from './boardModel.js';
import { buildGeom, spotlight, placePills, estWidth, fitOf, twoColumns, WIDE_MIN, MID_MIN } from './boardGeom.js';
import { lightsAt, drawFlow, clearFlow } from './flowLight.js';

const model = (d) => buildBoardModel(d, { pollMs: POLL });
const nums = (d) => (d.match(/-?\d+(\.\d+)?/g) || []).map(Number);
const curves = (d) => (d.match(/C/g) || []).length;

describe('buildGeom', () => {
  const m = model(usual(28)), g = buildGeom(wide(28), m);
  it('좌표에 셀 수 없는 값(NaN · undefined)이 없다', () => {
    const all = [...g.ok, ...g.hot, ...Object.values(g.strands), ...Object.values(g.ticks), g.crosses, ...Object.values(g.leads)].join('');
    expect(all).not.toMatch(/NaN|undefined|Infinity/); expect(all.length).toBeGreaterThan(5000);
  });
  it('흰 가닥 수 = 경로마다 ceil(정상 연결 / 비례) + 목록 쪽 칸마다 ceil(정상 연결 / 비례)', () => {
    const L = m.routes.reduce((a, r) => a + Math.ceil(r.ok / g.perL), 0);
    const R = m.edges.reduce((a, e) => a + e.gok.reduce((b, n) => b + Math.ceil(n / g.perR), 0), 0);
    expect(g.whites).toBe(L + R);
    expect(g.ok.reduce((a, d) => a + curves(d), 0)).toBe(g.whites);
    expect(g.perL).toBe(Math.ceil(28 / 8));
  });
  it('낡음 · 실패는 묶음 쪽 하나씩 + 목록 쪽 하나씩의 색 가닥이고, 그 경로의 나머지 정상 연결은 흰 가닥으로 남는다', () => {
    expect(curves(g.strands.fail)).toBe(2); expect(curves(g.strands.stale)).toBe(2);
    const ex = m.routes.find((r) => r.path === '/export'); expect(ex.state).toBe('fail'); expect(ex.ok).toBe(27);
    expect(g.okL[ex.i]).toHaveLength(Math.ceil(27 / g.perL));
  });
  it('판정하지 않은 연결만 있는 경로는 점선 · 흐린 눈금이다 — 흰 가닥(정상)으로 그리지 않는다', () => {
    const s = model(flow({ out: [{ e: 'e01', path: '/token-check', ago: 10 }] })), gs = buildGeom(wide(3), s); expect(s.totals.skip).toBe(1);
    expect(gs.whites).toBe(0); expect(gs.ok.join('')).toBe(''); expect(gs.ticks.ok).toBe(''); expect(curves(gs.strands.none)).toBe(s.routes.length + 3 * 6);
  });
  it('✕ 표는 실패한 경로의 눈금에만', () => { expect((g.crosses.match(/M/g) || []).length).toBe(2 * m.routes.filter((r) => r.state === 'fail').length); });
  it('눈금은 경로마다 하나이고 축 안에 있으며 순서대로 내려간다', () => {
    const t = m.routes.map((r) => g.tick(r));
    for (let i = 1; i < t.length; i++) expect(t[i]).toBeGreaterThan(t[i - 1]);
    expect(t[0]).toBeGreaterThan(0); expect(t[t.length - 1]).toBeLessThan(572);
    expect(Object.values(g.ticks).reduce((a, d) => a + (d.match(/M/g) || []).length, 0)).toBe(m.routes.length);
  });
  it('연결 하나가 실패로 바뀌어도 다른 경로의 가닥은 같은 자리다', () => {
    const m2 = model(usual(28, { out: [{ e: 'e05', m: 'POST', path: '/bmstor-collect', failAgo: 10, err: 'x' }] })), g2 = buildGeom(wide(28), m2);
    const same = m.routes.filter((r) => r.path !== '/bmstor-collect');
    for (const r of same) expect(g2.left[r.i]).toMatchObject({ m: g.left[r.i].m, c: g.left[r.i].c });
  });
  it('엣지 0곳 · 묶음에 경로가 없는 응답에서도 죽지 않는다', () => {
    const m0 = model(flow({ collectors: [] })); expect(m0.edges).toHaveLength(0);
    const g0 = buildGeom(wide(0), m0); expect(g0.whites).toBe(0); expect(g0.flow).toEqual([]);
    const few = model(flow({ routes: [{ side: 'central', method: 'POST', path: '/inventory' }], push: [{ e: 'e01', ep: '/inventory', ago: 10 }] }));
    const gf = buildGeom(wide(3), few); expect(gf.band.filter(Boolean)).toHaveLength(1); expect(gf.ok.join('')).not.toMatch(/NaN|Infinity/);
  });
  it('좁은 판 — 목록 쪽 가닥은 그리지 않고 좌표가 폭 안에 있다', () => {
    const gn = buildGeom(narrow(28), m); expect(gn.right).toBe(null);
    const xs = nums(gn.ok.join('')).filter((_, i) => i % 2 === 0); expect(Math.max(...xs)).toBeLessThanOrEqual(376); expect(Math.min(...xs)).toBeGreaterThanOrEqual(0);
  });
  it('둘째 열의 줄에는 이음선이 있고 첫째 열에는 없다 · 색은 그 엣지의 상태', () => {
    const rows = Array.from({ length: 28 }, (_, i) => box(1045 + (i % 2 ? 190 : 0), 41 + i * 18, 178, 18));
    const g2 = buildGeom(wide(28, { rows }), m);
    expect((g2.leads.ok.match(/M/g) || []).length + (g2.leads.fail.match(/M/g) || []).length + (g2.leads.stale.match(/M/g) || []).length).toBe(14);
    expect(g2.leads.fail).not.toBe(''); // e02 = 둘째 열의 실패
    expect(g.leads).toEqual({ ok: '', stale: '', fail: '' });
  });
});

describe('spotlight', () => {
  const m = model(usual(28)), g = buildGeom(wide(28), m);
  it('비추는 선은 그 경로의 눈금을 지나 그 엣지의 줄에서 끝난다', () => {
    const l = m.bad[0], s = spotlight(g, l), row = g.geo.rows[l.e.i], n = nums(s.spot);
    expect(n.slice(-2)).toEqual([1043, Number((row.y + row.h / 2).toFixed(1))]);
    expect(s.spot).toContain('L888.0'); // 축의 목록 쪽(862 + 20 + 6)에서 다시 나간다
    expect(s.act).toBe(''); // 실패를 비출 때는 묶음을 덧칠하지 않는다
  });
  it('같은 경로의 다른 엣지가 실패해도 정상 연결을 비출 때는 흰 가닥을 따라간다(색 가닥을 파랑으로 덮지 않는다)', () => {
    const l = m.links.find((x) => x.r.path === '/export' && x.state === 'ok'), s = spotlight(g, l);
    expect(s.spot.startsWith(g.okL[l.r.i][0].m + g.okL[l.r.i][0].c)).toBe(true);
    expect(s.spot).not.toContain(g.left[l.r.i].c); expect(s.act).not.toBe('');
  });
  it('비출 것이 없으면 빈 선이다', () => { expect(spotlight(g, null)).toEqual({ spot: '', act: '', tick: '', lead: '' }); expect(spotlight(null, m.bad[0]).spot).toBe(''); });
});

describe('placePills', () => {
  const m = model(usual(28)), g = buildGeom(wide(28), m);
  const tag = (r, cur = false, pre = '') => ({ r, cur, pre, body: `↑ ${r.path}`, preShort: pre ? '✕ ' : '' });
  it('겹치지 않고 판 아래로 넘치지 않는다 — 맨 아래 경로 다섯이 몰려도', () => {
    const ups = m.routes.filter((r) => r.up).slice(-5);
    const ys = placePills(g, ups.map((r) => tag(r))).pills.map((p) => p.pos.top).sort((a, b) => a - b);
    expect(ys).toHaveLength(5); for (let i = 1; i < ys.length; i++) expect(ys[i] - ys[i - 1]).toBeGreaterThanOrEqual(19 - 1e-9);
    expect(ys[ys.length - 1]).toBeLessThanOrEqual(572 - 12 - 8);
  });
  it('판 가운데의 이웃한 경로 셋도 아래로 밀어 겹치지 않는다 · 자리가 있으면 제 눈금 높이 그대로', () => {
    const ups = m.routes.filter((r) => r.up && r.g === 1).slice(0, 3); expect(g.tick(ups[2]) - g.tick(ups[0])).toBeLessThan(19 * 2); // 전제 — 그대로 두면 겹친다
    const ys = placePills(g, ups.map((r) => tag(r))).pills.map((p) => p.pos.top);
    expect(ys[0]).toBeCloseTo(g.tick(ups[0]) - 8); expect(ys[1] - ys[0]).toBeGreaterThanOrEqual(19 - 1e-9); expect(ys[2] - ys[1]).toBeGreaterThanOrEqual(19 - 1e-9);
  });
  it('폭은 통로 안으로 자른다 — 묶음 쪽은 묶음 이름 끝까지, 목록 쪽은 목록 앞까지', () => {
    const [u, d] = [m.routes.find((r) => r.up), m.routes.find((r) => !r.up)];
    const { pills } = placePills(g, [tag(u), tag(d)]);
    const a = pills.find((p) => p.left), b = pills.find((p) => !p.left);
    expect(a.pos.left - a.maxWidth).toBeGreaterThanOrEqual(700); expect(b.pos.left + b.maxWidth).toBeLessThanOrEqual(1044);
  });
  it('자리가 모자라면 접두어를 먼저 줄이고 전체 글자는 title 에 둔다', () => {
    const r = { ...m.routes.find((x) => x.up), path: '/capacity-report-long' };
    const p = placePills(g, [tag(r, true, '✕ 실패 ')]).pills[0];
    expect(estWidth(`✕ 실패 ↑ ${r.path}`)).toBeGreaterThan(p.maxWidth); expect(p.label.startsWith('✕ ↑')).toBe(true); expect(p.title.startsWith('✕ 실패 ↑')).toBe(true);
  });
});

describe('흐르는 빛', () => {
  it('조회 주기 안에 관측된 연결이 없으면 빛도 없다 · 오래된 연결만 있는 가닥에는 지나가지 않는다', () => {
    const m = model(flow({ push: [{ e: 'e01', ep: '/inventory', ago: 5 * M }] })); expect(m.totals.ok).toBe(1);
    expect(buildGeom(wide(3), m).flow).toEqual([]);
  });
  it('방향 — 올리는 경로는 거꾸로(목록 → 묶음), 가져가는 경로는 앞으로', () => {
    const up = buildGeom(wide(3), model(flow({ push: [{ e: 'e01', ep: '/inventory', ago: 5 }] }))).flow; expect(up.length).toBe(2); expect(up.every((f) => f.rev)).toBe(true);
    const down = buildGeom(wide(3), model(flow({ pull: [{ e: 'e01', ep: '/users-config', ago: 5 }] }))).flow; expect(down.length).toBe(2); expect(down.some((f) => f.rev)).toBe(false);
  });
  it('같은 시각에는 같은 그림 · 한 주기 뒤에도 같은 그림(주기가 이어지는 자리에서 튀지 않는다)', () => {
    const g = buildGeom(wide(28), model(usual(28))); expect(g.flow.length).toBeGreaterThan(20);
    const a = lightsAt(g.flow, g.period, 4321), b = lightsAt(g.flow, g.period, 4321 + g.period); expect(a.length).toBeGreaterThan(0);
    expect(b.map((x) => [x.f, x.head.toFixed(6)])).toEqual(a.map((x) => [x.f, x.head.toFixed(6)]));
    for (const x of a) { expect(x.head).toBeGreaterThanOrEqual(0); expect(x.head).toBeLessThanOrEqual(1.3 + 1e-9); }
  });
  it('캔버스 — 긋기는 빛의 수와 무관하게 세 번 · 화소 배율은 최대 2 · 캔버스가 없으면 아무 일도 없다', () => {
    const calls = { stroke: 0, line: 0 }, ctx = { setTransform() {}, clearRect() {}, beginPath() {}, moveTo() {}, lineTo(x, y) { calls.line++; if (!Number.isFinite(x + y)) throw new Error('좌표'); }, stroke() { calls.stroke++; } };
    const canvas = { width: 0, height: 0, getContext: () => ctx }, g = buildGeom(wide(28), model(usual(28)));
    drawFlow(canvas, g, 4321, 5); expect(calls.stroke).toBe(3); expect(calls.line).toBeGreaterThan(50);
    expect([canvas.width, canvas.height]).toEqual([(1044 - 646) * 2, 572 * 2]);
    expect(() => { drawFlow(null, g, 0, 1); drawFlow(canvas, null, 0, 1); clearFlow(null); clearFlow(canvas); }).not.toThrow();
  });
});

describe('화면 맞춤', () => {
  it('넓은 판 — 비율대로 확대 · 축소하되 최소 배율 아래로는 줄이지 않고 세로로 굴린다', () => {
    expect(fitOf({ w: 1440, h: 900, sb: 0 })).toMatchObject({ mode: 'wide', k: 1, scrollY: false, rootW: 1440, rootH: 900 });
    expect(fitOf({ w: 2880, h: 1800, sb: 0 }).k).toBe(2);
    const s = fitOf({ w: 1280, h: 600, sb: 15 }); expect(s.k).toBe(0.8); expect(s.scrollY).toBe(true); expect(s.rootW).toBeCloseTo((1280 - 15) / 0.8); expect(s.rootH).toBe(900);
  });
  it('폭 경계 — 넓은 판 · 중간 판 · 좁은 판', () => {
    expect(fitOf({ w: WIDE_MIN, h: 900 }).mode).toBe('wide'); expect(fitOf({ w: WIDE_MIN - 1, h: 900 }).mode).toBe('mid');
    expect(fitOf({ w: MID_MIN, h: 900 }).mode).toBe('mid'); expect(fitOf({ w: MID_MIN - 1, h: 900 }).mode).toBe('narrow');
  });
  it('두 열 — 한 열의 줄 높이로 정한다 · 띠가 떴다고 두 열로 바뀌지 않는다 · 줄이 잘릴 정도면 바뀐다', () => {
    const geo = (o) => ({ ...wide(1), ...o }); // 쓸 수 있는 높이 = 572 - 40 - 2 = 530
    expect(twoColumns(geo(), 31)).toBe(false); expect(twoColumns(geo(), 32)).toBe(true);
    expect(twoColumns(geo({ listBox: box(1044, 0, 372, 540), bannerH: 32 }), 31)).toBe(false);
    expect(twoColumns(geo({ listBox: box(1044, 0, 372, 480), bannerH: 92 }), 31)).toBe(true);
    expect(twoColumns(null, 99)).toBe(false); expect(twoColumns({ ...narrow(1) }, 99)).toBe(false);
  });
});

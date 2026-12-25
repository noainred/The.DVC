import { describe, it, expect } from 'vitest';
import {
  layoutDataFlow, W, EDGE_X, BUS_X, EDGE_COLS, MAIN_X, MAIN_MIN_H, MAIN_BASE_H, MAIN_ROW_H, UP_KINDS, DOWN_KINDS, edgeDirections, mainSummary,
} from './dataFlowLayout.js';
import {
  edgeBadge, innerItemText, sinceNote, linkText, seenOf, routePath, edgeLasts, LEGEND, legendLines, KIND_LABEL, STATE_LABEL,
  dirCellText, dirSumText, DIR_LABEL, DIR_KINDS_TEXT, shortEdgeLabels, unauthNote, claimedMark, unverifiedText,
} from './dataFlowText.js';

const data = {
  cats: [{ id: 'inv', label: '인벤토리', routes: 2 }, { id: 'gpu', label: 'GPU', routes: 1 }],
  routes: [
    { id: 'central:POST /inventory', side: 'central', path: '/inventory', kind: 'push', cat: 'inv', state: 'ok' },
    { id: 'collector:GET /export', side: 'collector', path: '/export', kind: 'cpull', cat: 'inv', state: 'fail' },
    { id: 'central:POST /gpu-guest-data', side: 'central', path: '/gpu-guest-data', kind: 'push', cat: 'gpu', state: 'none' },
  ],
  edges: [{ id: 'a', name: 'A', registered: true, used: 2, ok: 1, fail: 1 }, { id: 'b', name: 'B', registered: true, used: 0 }],
  links: [
    { edge: 'a', route: 'central:POST /inventory', state: 'ok', okAt: 100, lastAt: 100 },
    { edge: 'a', route: 'collector:GET /export', state: 'fail', okAt: 50, failAt: 90, lastAt: 90 },
  ],
};

describe('dataFlowLayout', () => {
  it('주장만 한 연결(claimed)은 선에 표지가 실린다 — 화면이 점선으로 그린다(반증 2차 X01: 소스 글자만 보던 것을 출력으로 고정)', () => {
    const d2 = { ...data, links: [{ ...data.links[0], claimed: true }, data.links[1]] };
    const l = layoutDataFlow(d2);
    const byRoute = Object.fromEntries(l.outLines.map((x) => [x.route, x.claimed]));
    expect(byRoute).toEqual({ 'central:POST /inventory': true, 'collector:GET /export': false });
    expect(layoutDataFlow(data).outLines.every((x) => x.claimed === false)).toBe(true);
  });
  it('선은 기록 있는 연결만, 들어오는 선은 경로마다 1개', () => {
    const l = layoutDataFlow(data);
    expect(l.inLines).toHaveLength(3);
    expect(l.outLines).toHaveLength(2);
    expect(l.width).toBe(W);
    expect(l.ticks.map((t) => t.state)).toEqual(['ok', 'fail', 'none']);
    for (const p of l.edgePos.values()) expect(p.x).toBeGreaterThanOrEqual(EDGE_X);
    expect(l.bus.top).toBeLessThan(l.bus.bottom);
    expect(BUS_X).toBeLessThan(EDGE_X);
  });
  it('실패 선은 마지막에 그린다(묻히지 않게)', () => {
    const l = layoutDataFlow(data);
    expect(l.outLines[l.outLines.length - 1].state).toBe('fail');
  });
  it('엣지 선택 — 그 엣지의 선만 강조, 그 엣지가 쓴 경로의 들어오는 선도 강조', () => {
    const l = layoutDataFlow(data, { type: 'edge', id: 'a' });
    expect(l.outLines.every((x) => x.hot)).toBe(true);
    expect(l.inLines.filter((x) => x.hot).map((x) => x.route)).toEqual(['central:POST /inventory', 'collector:GET /export']);
    const lb = layoutDataFlow(data, { type: 'edge', id: 'b' });
    expect(lb.outLines.every((x) => x.dim)).toBe(true);
  });
  it('종류 선택 — 그 종류 경로의 선만 강조', () => {
    const l = layoutDataFlow(data, { type: 'cat', id: 'gpu' });
    expect(l.inLines.filter((x) => x.hot).map((x) => x.route)).toEqual(['central:POST /gpu-guest-data']);
    expect(l.outLines.every((x) => x.dim)).toBe(true);
  });
  it('빈 데이터에서도 죽지 않는다', () => {
    const l = layoutDataFlow({});
    expect(l.inLines).toEqual([]); expect(l.height).toBeGreaterThan(0);
  });
});

describe('dataFlowText', () => {
  it('엣지 배지 — 기록 없음은 정상이 아니다', () => {
    expect(edgeBadge({ registered: true, used: 0 }).text).toBe('기록 없음');
    expect(edgeBadge({ registered: false }).tone).toBe('bad');
    expect(edgeBadge({ registered: true, used: 3, fail: 1 }).text).toBe('실패 1');
    expect(edgeBadge({ registered: true, used: 3 }).tone).toBe('ok');
  });
  it('내부 수집 항목 — 시각·오류가 없으면 정상이라 말하지 않는다', () => {
    expect(innerItemText({ ok: true, value: {} }).text).toMatch('실행 기록 없음');
    expect(innerItemText({ ok: true, value: { last: { at: Date.now(), ok: false, status: 403, reason: '개별 토큰만' } } }).text).toMatch('개별 토큰만');
    expect(innerItemText({ ok: true, value: { lastRun: { at: Date.now(), skipped: '비활성' } } }).text).toMatch('건너뜀');
    expect(innerItemText({ ok: true, value: { last: { at: Date.now(), errors: ['a'] } } }).tone).toBe('bad');
    expect(innerItemText({ ok: true, value: { lastRunTs: 0 } }).tone).toBe('muted');
    expect(innerItemText({ ok: true, value: {} }).tone).toBe('muted');
    expect(innerItemText({ ok: false, error: 'x 없음' }).tone).toBe('bad');
    expect(innerItemText({ ok: true, value: { lastError: { detail: '403' } } }).tone).toBe('bad');
    const t = innerItemText({ ok: true, value: { lastAt: Date.now() - 60_000 } });
    expect(t.tone).toBe('ok'); expect(t.text).toMatch('마지막');
    expect(innerItemText({ ok: true, value: { lastAt: '' } }).tone).toBe('muted'); // '' 를 0 시각으로 읽지 않는다
  });
  it('v2.591 C1: 최상위 {at, ok:false, reason} 은 실패 · ISO generatedAt 은 시각 · 숫자 문자열은 Date.parse 하지 않는다', () => {
    const now = Date.now();
    const sr = innerItemText({ ok: true, value: { at: now - 120_000, ok: false, status: 400, reason: '요청 IP가 루프백입니다' } }, now);
    expect(sr.tone).toBe('bad'); expect(sr.text).toMatch('루프백');
    expect(innerItemText({ ok: true, value: { at: now, ok: false, status: 413 } }, now).text).toMatch('HTTP 413');
    const inv = innerItemText({ ok: true, value: { generatedAt: new Date(now - 30_000).toISOString() } }, now);
    expect(inv.tone).toBe('ok'); expect(inv.text).toMatch('마지막');
    expect(innerItemText({ ok: true, value: { generatedAt: '12345' } }, now).tone).toBe('muted');
    expect(innerItemText({ ok: true, value: { at: now, ok: true } }, now).tone).toBe('ok');
  });
  it('문구 — 기록 시작·미검증·경로 접두', () => {
    expect(sinceNote({ since: Date.now() - 60_000 })).toMatch('정상으로 칠하지 않습니다');
    expect(sinceNote({ rejectsWithoutTime: 3 })).toMatch('거부 3건');
    expect(linkText({ state: 'fail', lastAt: Date.now(), reason: '토큰 불일치', unverified: true })).toMatch('이름 미검증');
    // v3.131.1: 횟수는 관측한 요청 수(seen) — 거부만 있는 push 연결(count 0)이 ‘0회’ 로 빠지지 않는다 · 없으면 count
    expect(linkText({ state: 'fail', lastAt: Date.now(), count: 0, failCount: 3, seen: 3 })).toMatch('3회');
    expect(linkText({ state: 'ok', lastAt: Date.now(), count: 5 })).toMatch('5회');
    expect(seenOf({ count: 4, failCount: 2, seen: 6 })).toBe(6);
    expect(seenOf({ count: 5, failCount: 2 })).toBe(5); // 더하지 않는다(count 가 실패를 포함하는 방향이 있다)
    expect(seenOf({})).toBe(null); expect(seenOf({ seen: '' })).toBe(null);
    expect(routePath({ side: 'collector', path: '/export' })).toBe('/api/collector/export');
    expect(routePath({ side: 'central', path: '/inventory' })).toBe('/api/central/inventory');
  });
  it('엣지별 마지막 시각은 성공만 본다', () => {
    const byId = new Map(data.routes.map((r) => [r.id, r]));
    const x = edgeLasts('a', data.links, byId);
    expect(x.up).toBe(100); expect(x.central).toBe(50);
  });
  it('문구에 백틱 없음', () => {
    const all = [...LEGEND, ...Object.values(KIND_LABEL), ...Object.values(STATE_LABEL)];
    for (const s of all) expect(s.includes('`')).toBe(false);
  });
});

describe('legendLines', () => {
  it('낡음 경계는 서버 값으로 채우고, 없으면 숫자를 지어내지 않는다', () => {
    expect(legendLines({ staleFactor: 4, staleMinMs: 15 * 60_000 })[0]).toMatch('4배(하한 15분)');
    const blank = legendLines({})[0];
    expect(blank).toMatch('서버 설정'); expect(blank.includes('{')).toBe(false);
  });
});

// ── v2.591 엣지 ↔ MAIN ──
const ROUTES6 = [
  { id: 'r-push', kind: 'push', cat: 'inv', state: 'ok' },
  { id: 'r-reply', kind: 'reply', cat: 'ops', state: 'ok' },
  { id: 'r-cpull', kind: 'cpull', cat: 'inv', state: 'ok' },
  { id: 'r-pull', kind: 'pull', cat: 'reg', state: 'ok' },
  { id: 'r-job', kind: 'job', cat: 'ops', state: 'ok' },
  { id: 'r-cpush', kind: 'cpush', cat: 'ops', state: 'ok' },
];
const edgesN = (n) => Array.from({ length: n }, (_, i) => ({ id: `e${i}`, name: `EDGE-${i}`, registered: true, used: 1 }));
/** 'M x y H x V y H x' 경로를 선분으로. */
function segs(d) {
  const t = d.trim().split(/\s+/); let x = 0, y = 0; const out = [];
  for (let i = 0; i < t.length; i++) {
    const c = t[i][0], v = t[i].length > 1 ? Number(t[i].slice(1)) : null;
    if (c === 'M') { x = v ?? Number(t[++i]); y = Number(t[++i]); continue; }
    if (c === 'H') { const nx = v ?? Number(t[++i]); out.push({ x1: x, y1: y, x2: nx, y2: y }); x = nx; continue; }
    if (c === 'V') { const ny = v ?? Number(t[++i]); out.push({ x1: x, y1: y, x2: x, y2: ny }); y = ny; continue; }
    throw new Error(`알 수 없는 명령 ${t[i]}`);
  }
  return out;
}
const crosses = (sg, r) => {
  const lo = (a, b) => Math.min(a, b), hi = (a, b) => Math.max(a, b);
  if (sg.y1 === sg.y2) return sg.y1 > r.y && sg.y1 < r.y + r.h && hi(sg.x1, sg.x2) > r.x && lo(sg.x1, sg.x2) < r.x + r.w;
  return sg.x1 > r.x && sg.x1 < r.x + r.w && hi(sg.y1, sg.y2) > r.y && lo(sg.y1, sg.y2) < r.y + r.h;
};

describe('엣지 ↔ MAIN(v2.591 — 데이터 방향)', () => {
  it('방향 집합은 서버 종류 6개를 정확히 한 번씩 나눈다(데이터가 가는 쪽)', () => {
    expect([...UP_KINDS, ...DOWN_KINDS].sort()).toEqual(Object.keys(KIND_LABEL).sort());
    expect(UP_KINDS.filter((k) => DOWN_KINDS.includes(k))).toEqual([]);
    expect(UP_KINDS).toContain('cpull');   // 메인이 엣지에서 가져온 자료는 메인을 향한다
    expect(DOWN_KINDS).toContain('pull');  // 엣지가 가져간 설정은 엣지를 향한다
  });
  it('방향 상태는 가장 나쁜 것 · 기록이 없으면 none(정상 아님)', () => {
    const byId = new Map(ROUTES6.map((r) => [r.id, r]));
    const links = [
      { edge: 'a', route: 'r-push', state: 'ok', okAt: 100, lastAt: 100 },
      { edge: 'a', route: 'r-cpull', state: 'stale', okAt: 50, lastAt: 50 },
      { edge: 'a', route: 'r-pull', state: 'fail', okAt: 10, failAt: 90, lastAt: 90, reason: '토큰 불일치' },
      { edge: 'b', route: 'r-job', state: 'ok', okAt: 70, lastAt: 70 },
    ];
    const a = edgeDirections('a', links, byId);
    expect(a.up.state).toBe('stale'); expect(a.up.links).toBe(2); expect(a.up.okAt).toBe(100);
    expect(a.down.state).toBe('fail'); expect(a.down.reason).toBe('토큰 불일치'); expect(a.down.failAt).toBe(90);
    const b = edgeDirections('b', links, byId);
    expect(b.up.state).toBe('none'); expect(b.up.links).toBe(0);
    expect(b.down.state).toBe('ok');
    const s = mainSummary({ routes: ROUTES6, edges: [{ id: 'a' }, { id: 'b' }, { id: 'c' }], links });
    expect(s.upSum).toEqual({ ok: 0, stale: 1, fail: 0, none: 2 });
    expect(s.downSum).toEqual({ ok: 1, stale: 0, fail: 1, none: 1 });
  });
  it('엣지마다 두 가닥 · 다른 카드를 가로지르지 않는다 · 끝점은 MAIN 카드 높이 안(1·7·8·28곳)', () => {
    for (const n of [1, 7, 8, 28]) {
      const l = layoutDataFlow({ routes: ROUTES6, edges: edgesN(n), links: [] });
      expect(l.mainLines).toHaveLength(n * 2);
      const cards = [...l.edgePos.entries()];
      for (const m of l.mainLines) {
        const own = l.edgePos.get(m.edge);
        for (const sg of segs(m.d)) {
          for (const [id, r] of cards) expect(crosses(sg, r), `${n}곳 ${m.key} ↔ ${id}`).toBe(false);
          expect(crosses(sg, l.main), `${n}곳 ${m.key} ↔ MAIN`).toBe(false);
          for (const v of [sg.x1, sg.x2]) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(W); }
        }
        expect(m.mainY).toBeGreaterThan(l.main.y); expect(m.mainY).toBeLessThan(l.main.y + l.main.h);
        const ss = segs(m.d);
        // 엣지 쪽 끝점은 x 뿐 아니라 y 도 **자기 카드의 높이 안**이어야 한다(v2.591 검토 — x 만 보면 다른 행 카드를 가리켜도 통과했다).
        const inOwn = (y) => y > own.y && y < own.y + own.h;
        if (m.dir === 'up') { expect(ss[0].x1).toBe(own.x + own.w); expect(inOwn(ss[0].y1)).toBe(true); expect(ss[ss.length - 1].x2).toBe(MAIN_X); }
        else { expect(ss[0].x1).toBe(MAIN_X); expect(ss[ss.length - 1].x2).toBe(own.x + own.w); expect(inOwn(ss[ss.length - 1].y2)).toBe(true); }
      }
      // 높이는 MAIN 카드와 마지막 행 간격을 모두 담는다.
      expect(l.height).toBeGreaterThanOrEqual(l.main.y + l.main.h);
      expect(l.main.h).toBeGreaterThanOrEqual(MAIN_MIN_H);
      for (const p of l.edgePos.values()) expect(p.x + p.w).toBeLessThan(MAIN_X);
    }
    expect(EDGE_COLS).toBe(2);
  });
  it('같은 통로의 세로 선이 행끼리 겹치지 않는다(28곳)', () => {
    const l = layoutDataFlow({ routes: ROUTES6, edges: edgesN(28), links: [] });
    const vert = l.mainLines.flatMap((m) => segs(m.d).filter((sg) => sg.x1 === sg.x2).map((sg) => ({ ...sg, key: m.key })));
    for (let i = 0; i < vert.length; i++) for (let j = i + 1; j < vert.length; j++) {
      const a = vert[i], b = vert[j];
      if (a.x1 !== b.x1) continue;
      const overlap = Math.min(Math.max(a.y1, a.y2), Math.max(b.y1, b.y2)) - Math.max(Math.min(a.y1, a.y2), Math.min(b.y1, b.y2));
      expect(overlap, `${a.key} ↔ ${b.key}`).toBeLessThanOrEqual(0);
    }
  });
  it('선 색 = 방향 상태 · MAIN 선택은 MAIN 선만, 엣지 선택은 그 엣지 두 가닥만 강조', () => {
    const links = [{ edge: 'e0', route: 'r-push', state: 'fail', okAt: 1, failAt: 2, lastAt: 2 }];
    const l = layoutDataFlow({ routes: ROUTES6, edges: edgesN(3), links });
    const up0 = l.mainLines.find((m) => m.key === 'up:e0');
    expect(up0.state).toBe('fail');
    expect(l.mainLines.find((m) => m.key === 'down:e0').state).toBe('none');
    expect(l.mainLines[l.mainLines.length - 1].state).toBe('fail'); // 실패를 맨 위에
    const lm = layoutDataFlow({ routes: ROUTES6, edges: edgesN(3), links }, { type: 'main', id: 'main' });
    expect(lm.mainLines.every((m) => m.hot && !m.dim)).toBe(true);
    expect(lm.outLines.every((x) => x.dim)).toBe(true);
    expect(lm.inLines.every((x) => x.dim)).toBe(true);
    const le = layoutDataFlow({ routes: ROUTES6, edges: edgesN(3), links }, { type: 'edge', id: 'e1' });
    expect(le.mainLines.filter((m) => m.hot).map((m) => m.key).sort()).toEqual(['down:e1', 'up:e1']);
    const lc = layoutDataFlow({ cats: [{ id: 'inv' }], routes: ROUTES6, edges: edgesN(3), links }, { type: 'cat', id: 'inv' });
    expect(lc.mainLines.every((m) => m.dim)).toBe(true);
  });
  it('엣지 0곳이면 MAIN 선이 없고 죽지 않는다', () => {
    const l = layoutDataFlow({ routes: ROUTES6 });
    expect(l.mainLines).toEqual([]); expect(l.summary.rows).toEqual([]);
    expect(l.main.h).toBe(MAIN_MIN_H);
  });
  it('방향 칸 문구 — 기록 없음은 —, 실패는 사유와 함께, 정상은 마지막 성공 시각', () => {
    const now = 10_000_000;
    expect(dirCellText({ state: 'none', links: 0 }, now).text).toBe('—');
    expect(dirCellText({ state: 'none', links: 0 }, now).title).toMatch('정상이라는 뜻이 아닙니다');
    const f = dirCellText({ state: 'fail', links: 2, ok: 1, fail: 1, okAt: now - 600_000, failAt: now - 60_000, lastAt: now - 60_000, reason: '소유권 충돌' }, now);
    expect(f.text).toBe('실패'); expect(f.title).toMatch('소유권 충돌'); expect(f.title).toMatch('가장 최근 성공');
    const o = dirCellText({ state: 'ok', links: 1, ok: 1, okAt: now - 30_000, lastAt: now - 30_000 }, now);
    expect(o.text).toMatch('전'); expect(o.state).toBe('ok');
    expect(o.short.endsWith('전')).toBe(false); expect(o.short).toMatch('초');
    expect(dirSumText({ ok: 3, none: 1 })).toBe('정상 3 · 낡음 0 · 실패 0 · 없음 1');
    for (const x of [...Object.values(DIR_LABEL), ...Object.values(DIR_KINDS_TEXT), f.title, o.title]) expect(x.includes('`')).toBe(false);
  });
});

describe('v2.591 검토 반영', () => {
  const byId = new Map(ROUTES6.map((r) => [r.id, r]));
  it('낡음 칸의 시각은 낡은 연결의 마지막 성공이다(다른 연결의 최근 성공이 아니다)', () => {
    const now = 100_000_000;
    const links = [
      { edge: 'a', route: 'r-pull', state: 'ok', okAt: now - 30_000, lastAt: now - 30_000 },
      { edge: 'a', route: 'r-job', state: 'stale', okAt: now - 2 * 3_600_000, lastAt: now - 2 * 3_600_000 },
    ];
    const d = edgeDirections('a', links, byId).down;
    expect(d.state).toBe('stale'); expect(d.okAt).toBe(now - 30_000); expect(d.worstOkAt).toBe(now - 2 * 3_600_000);
    const x = dirCellText(d, now);
    expect(x.short).toMatch('시간'); expect(x.short).not.toMatch('초');
    expect(x.title).toMatch('낡은 연결의 마지막 성공');
  });
  it('실패 사유는 서로 다른 것을 전부 든다 · 이름 미검증을 밝힌다', () => {
    const links = [
      { edge: 'a', route: 'r-push', state: 'fail', failAt: 3, reason: '소유권 충돌' },
      { edge: 'a', route: 'r-reply', state: 'fail', failAt: 5, reason: '토큰 불일치', unverified: true },
      { edge: 'a', route: 'r-cpull', state: 'fail', failAt: 4, reason: '소유권 충돌' },
    ];
    const d = edgeDirections('a', links, byId).up;
    expect(d.reasons).toEqual(['토큰 불일치', '소유권 충돌']);
    expect(d.worstUnverified).toBe(1);
    const t = dirCellText(d, 10).title;
    expect(t).toMatch('토큰 불일치 / 소유권 충돌'); expect(t).toMatch('이름 미검증');
  });
  it('고른 엣지가 사라지면 선택을 버린다(선이 전부 흐린 채 남지 않게)', () => {
    const l = layoutDataFlow({ routes: ROUTES6, edges: edgesN(2), links: [] }, { type: 'edge', id: 'GONE' });
    expect(l.sel).toBe(null);
    expect(l.mainLines.some((m) => m.dim)).toBe(false);
    expect(layoutDataFlow({ cats: [], routes: ROUTES6, edges: edgesN(1) }, { type: 'cat', id: 'x' }).sel).toBe(null);
    expect(layoutDataFlow({ routes: ROUTES6, edges: edgesN(1) }, { type: 'main', id: 'main' }).sel?.type).toBe('main');
  });
  it('MAIN 카드는 엣지 목록이 다 들어가는 높이다(엣지 3~4곳에서 마지막 행이 잘리던 것)', () => {
    for (const n of [1, 3, 4, 5, 6, 28]) {
      const l = layoutDataFlow({ routes: ROUTES6, edges: edgesN(n), links: [] });
      expect(l.main.h).toBeGreaterThanOrEqual(MAIN_BASE_H + n * MAIN_ROW_H);
    }
    expect(MAIN_MIN_H).toBe(MAIN_BASE_H);
  });
  it('짧은 이름 — 앞부분이 겹치면 뒷부분으로 구분하고, 짧은 이름은 그대로', () => {
    expect(shortEdgeLabels(['LGES-HG01', 'LGES-HG02'], 10)).toEqual(['LGES-HG01', 'LGES-HG02']);
    const x = shortEdgeLabels(['EDGE-IN-MUMBAI-DC2', 'EDGE-IN-MUMBAI-DC3', 'EDGE-PL-WROCLAW'], 10);
    expect(new Set(x).size).toBe(3);
    expect(x[0]).toMatch(/DC2$/); expect(x[2]).toBe('EDGE-PL-W…');
    for (const v of x) expect(v.length).toBeLessThanOrEqual(10);
    // 뒷부분까지 같으면 원래 이름(말줄임은 화면이 한다) — 지어낸 구분을 만들지 않는다.
    expect(shortEdgeLabels(['AAAAAAAAAAAAAXYZ', 'AAAAAAAAAAAAAXYZ'], 10)).toEqual(['AAAAAAAAAAAAAXYZ', 'AAAAAAAAAAAAAXYZ']);
  });
});

describe('v2.600 WEB2600-04 — 인증 실패 집계 칸', () => {
  const now = Date.UTC(2026, 8, 24, 2, 30, 0);
  it('있으면 개수·경로 수를 말하고 토큰 점검을 가리킨다', () => {
    const t = unauthNote({ unauth: { count: 7, lastAt: now - 60_000, routes: [{}, {}] } }, now);
    expect(t).toContain('인증에 실패한 요청 7건');
    expect(t).toContain('경로 2개');
    expect(t).toContain('토큰 점검');
    expect(sinceNote({ since: now - 3_600_000, unauth: { count: 7, routes: [] } }, now)).toContain('인증에 실패한 요청 7건');
  });
  it('없으면 빈 문자열', () => {
    expect(unauthNote({}, now)).toBe('');
    expect(unauthNote({ unauth: { count: 0 } }, now)).toBe('');
  });
});

const { sharedUrlNote, sharedMark } = await import('./dataFlowText.js');
const { headerNote } = await import('./deviceFlowText.js');
describe('같은 주소 엣지 안내 (v2.601 WEB2601-02)', () => {
  const data = {
    edges: [{ id: 'a', name: 'edge-a', sharedUrlWith: ['b'] }, { id: 'b', name: 'edge-b', sharedUrlWith: ['a'] }, { id: 'c', name: 'edge-c' }],
    sharedUrl: [{ origin: 'http://gw', edges: ['a', 'b'], routes: ['/api/collector/token-check', '/api/collector/edge-log'], count: 5 }],
  };
  it('머리말 한 번 — 곳 수·이름·선에 넣지 않은 호출 수를 밝힌다', () => {
    const t = sharedUrlNote(data);
    expect(t).toContain('같은 주소를 쓰는 엣지 2곳');
    expect(t).toContain('edge-a, edge-b');
    expect(t).toContain('5회(경로 2개)');
    expect(t).not.toContain('`');
    expect(headerNote(data)).toContain('같은 주소를 쓰는 엣지 2곳');
  });
  it('구분 못 한 기록이 없으면 그렇게 말하고, 공유가 없으면 빈 문자열', () => {
    expect(sharedUrlNote({ ...data, sharedUrl: [] })).toContain('모르는 기록은 지금 없습니다');
    expect(sharedUrlNote({ edges: [{ id: 'c' }] })).toBe('');
  });
  it('카드 표지는 짧게', () => {
    expect(sharedMark(data.edges[0])).toBe('주소 공유');
    expect(sharedMark(data.edges[2])).toBe('');
  });
});

// ── v3.131.1 점검 2차(독립 검토에서 재현한 것) ──────────────────────────────────────────────────────────
const { okPctText, dirLastOkAt, namesCell, sourceErrorsText, unregisteredText } = await import('./dataFlowText.js');
const { bytesText: bytesText2 } = await import('./commMapText.js');
describe('v3.131.1 — 화면이 만들던 거짓', () => {
  const now = 1_800_000_000_000;
  it('‘N% 정상’ 은 전부 정상일 때만 100 이다(반올림으로 실패가 가려지지 않는다)', () => {
    expect(okPctText({ ok: 200, stale: 0, fail: 0 })).toBe('100% 정상');
    expect(okPctText({ ok: 199, stale: 0, fail: 1 })).toBe('99% 정상');
    expect(okPctText({ ok: 999, stale: 1, fail: 0 })).toBe('99% 정상');
    expect(okPctText({ ok: 0, stale: 0, fail: 3 })).toBe('0% 정상');
    expect(okPctText({ ok: 0, stale: 0, fail: 0 })).toBe('기록 없음');
    expect(okPctText({})).toBe('기록 없음');
  });
  it('방향 표의 마지막 성공 — 낡음·실패는 그 상태인 연결의 것(다른 연결의 방금 성공이 아니다)', () => {
    expect(dirLastOkAt({ state: 'stale', okAt: now - 30_000, worstOkAt: now - 7_200_000 })).toBe(now - 7_200_000);
    expect(dirLastOkAt({ state: 'fail', okAt: now - 30_000, worstOkAt: 0 })).toBe(0);
    expect(dirLastOkAt({ state: 'ok', okAt: now - 30_000, worstOkAt: now - 90_000 })).toBe(now - 30_000);
    expect(dirLastOkAt({ state: 'none' })).toBe(0);
    // 실제 방향 요약으로: 낡은 연결 하나 + 방금 성공한 연결 하나
    const rb = new Map([['r1', { kind: 'push' }], ['r2', { kind: 'push' }]]);
    const d = edgeDirections('a', [
      { edge: 'a', route: 'r1', state: 'stale', okAt: now - 7_200_000, lastAt: now - 7_200_000 },
      { edge: 'a', route: 'r2', state: 'ok', okAt: now - 30_000, lastAt: now - 30_000 },
    ], rb).up;
    expect(d.state).toBe('stale');
    expect(dirLastOkAt(d)).toBe(now - 7_200_000);
  });
  it('이름 목록 칸 — 많으면 앞 몇 곳 + 외 N곳, 전체는 title', () => {
    const many = Array.from({ length: 27 }, (_, i) => `edge-${i}`);
    const c = namesCell(many, 8);
    expect(c.text).toContain('edge-7 외 19곳');
    expect(c.text).not.toContain('edge-8');
    expect(namesCell(many).text).toContain('edge-3 외 23곳');   // 기본은 4곳 — 긴 이름 8개면 한 칸이 네 줄이었다(Chromium 판독)
    expect(c.title).toContain('edge-26');
    expect(namesCell(['a', 'b'])).toEqual({ text: 'a, b', title: '' });
    expect(namesCell([])).toEqual({ text: '—', title: '' });
    expect(namesCell(null)).toEqual({ text: '—', title: '' });
  });
  it('등록부를 못 읽은 응답 — ‘등록부에 없음’ 이라 단정하지 않는다', () => {
    expect(unregisteredText({ registryUnreadable: true })).toBe('등록 여부 모름');
    expect(unregisteredText({})).toBe('등록부에 없음');
    // 카드 배지는 등록 여부로 판정하지 않고 관측한 상태를 보인다(등록 여부는 배너 · 상세가 말한다 — 전 카드에 같은 배지를 달지 않는다)
    expect(edgeBadge({ registered: false, used: 3, fail: 2 }, { registryUnreadable: true })).toEqual({ text: '실패 2', tone: 'bad' });
    expect(edgeBadge({ registered: false, used: 3 }, { registryUnreadable: true })).toEqual({ text: '정상', tone: 'ok' });
    expect(edgeBadge({ registered: false, used: 0 }, { registryUnreadable: true })).toEqual({ text: '기록 없음', tone: 'muted' });
    expect(edgeBadge({ registered: false, used: 3, fail: 2 })).toEqual({ text: '등록부에 없음', tone: 'bad' });
    expect(edgeBadge({ registered: false })).toEqual({ text: '등록부에 없음', tone: 'bad' });
    const t = sourceErrorsText([{ source: 'collectors', code: 'registry-unreadable', error: '수집 서버 등록부를 읽지 못했습니다 — JSON 형식 오류' }]);
    expect(t).toContain('수집 서버 등록부를 읽지 못했습니다 — JSON 형식 오류');
    expect(t).not.toContain('collectors —');
    expect(t).toContain('엣지가 없다는 뜻이 아닙니다');
    expect(sourceErrorsText([{ source: 'idrac', error: '읽기 오류(EACCES)' }])).toBe('idrac — 읽기 오류(EACCES)');
    expect(sourceErrorsText([])).toBe('');
    expect(sourceErrorsText(null)).toBe('');
    expect(sourceErrorsText([null, 'x'])).toBe('');
  });
  it('배지 — 비활성 엣지의 실패를 가리지 않는다', () => {
    expect(edgeBadge({ registered: true, enabled: false, used: 3, fail: 2 })).toEqual({ text: '비활성 · 실패 2', tone: 'muted' });
    expect(edgeBadge({ registered: true, enabled: false, used: 3, fail: 0 })).toEqual({ text: '비활성', tone: 'muted' });
  });
  it('내부 수집 항목 — 불리언 표지를 건수로 읽지 않는다', () => {
    const at = now - 60_000;
    expect(innerItemText({ ok: true, value: { last: { at, failed: true } } }, now).text).not.toContain('실패 1');
    expect(innerItemText({ ok: true, value: { last: { at, failed: 3 } } }, now).text).toContain('실패 3');
    expect(innerItemText({ ok: true, value: { last: { at, failed: '2' } } }, now).text).toContain('실패 2');
    expect(innerItemText({ ok: true, value: { last: { at, failed: '' } } }, now).text).not.toContain('실패');
  });
  it('도우미의 빈 입력 — 던지지 않고 ‘undefined’ 를 화면에 내지 않는다', () => {
    expect(routePath(null)).toBe('/api/central');
    expect(routePath(undefined)).toBe('/api/central');
    expect(routePath({ side: 'collector', path: 5 })).toBe('/api/collector');
    expect(linkText({}, now)).not.toContain('undefined');
    expect(linkText({}, now)).toContain('상태 모름');
  });
  it('인증 실패 묶음 — 경로를 가르지 못한 건수를 밝힌다', () => {
    const t = unauthNote({ unauth: { count: 12, otherCount: 5, routes: [{}, {}], lastAt: now - 1000 } }, now);
    expect(t).toContain('인증에 실패한 요청 12건');
    expect(t).toContain('그중 5건은 경로를 가르지 못함');
    expect(unauthNote({ unauth: { count: 3, routes: [{}] } }, now)).not.toContain('가르지 못함');
  });
  it('머리말 — since 는 중앙(기록기)이 시작된 시각이다(가장 오래된 기록의 시각이라 말하지 않는다 — 반증 D5)', () => {
    // 서버 since = 요청 · 호출 기록기가 로드된 시각. 기록이 하나도 없어도 값이 있다 — ‘가장 오래된 기록 3일 전’ 은 연결 0개인 화면에서 거짓이었다.
    const t = sinceNote({ since: now - 3_600_000, links: [] }, now);
    expect(t).toContain('기록은 중앙이 시작된 뒤(1시간 전)부터만 있습니다');
    expect(t).not.toContain('가장 오래된 기록');
    expect(sinceNote({}, now)).toContain('아직 기록이 없습니다');
  });
  it('주장만 한 연결(claimed · 반증 D3) — 카드 표지 · 연결 표지 · 방향 요약 · 카드 시각', () => {
    expect(claimedMark({})).toBe(null);
    expect(claimedMark({ claimed: 0, claimedFail: 0 })).toBe(null);
    expect(claimedMark({ claimed: '2' })).toMatchObject({ text: '미검증 2' });
    const m = claimedMark({ claimed: 3, claimedFail: 2 });
    expect(m.text).toBe('미검증 3');
    expect(m.title).toContain('연결 3개(실패 2)');
    expect(m.title).toContain('카드의 상태 · 시각에 넣지 않았습니다');
    expect(m.title).not.toContain('`');
    expect(unverifiedText({})).toBe('');
    expect(unverifiedText({ unverified: true })).toBe('이름 미검증');
    expect(unverifiedText({ unverified: true, claimed: true })).toBe('이름 미검증 · 이 엣지의 상태에서 제외');
    expect(linkText({ state: 'fail', lastAt: now - 1000, reason: 'x', unverified: true, claimed: true }, now)).toContain('이 엣지의 상태에서 제외');
    // 방향 요약 · 카드 시각 — 주장만 한 연결은 상태 · 시각 · 사유에 넣지 않는다
    const routes = new Map([
      ['p1', { id: 'p1', kind: 'push' }], ['p2', { id: 'p2', kind: 'push' }], ['g1', { id: 'g1', kind: 'pull' }],
    ]);
    const links = [
      { edge: 'e', route: 'p1', state: 'ok', okAt: now - 600_000, lastAt: now - 600_000 },
      { edge: 'e', route: 'p2', state: 'fail', okAt: now - 1_000, failAt: now - 500, lastAt: now - 500, reason: '남이 만든 거부', unverified: true, claimed: true },
      { edge: 'e', route: 'g1', state: 'ok', okAt: now - 2_000, lastAt: now - 2_000, unverified: true, claimed: true },
    ];
    const d = edgeDirections('e', links, routes);
    expect([d.up.state, d.up.links, d.up.fail, d.up.okAt, d.up.claimed]).toEqual(['ok', 1, 0, now - 600_000, 1]);
    expect(d.up.reasons).toEqual([]);
    expect([d.down.state, d.down.links, d.down.claimed]).toEqual(['none', 0, 1]);
    expect(dirCellText(d.up, now).title).toContain('확인되지 않은 연결 1개는 뺌');
    expect(dirCellText(d.down, now).text).toBe('—');
    expect(dirCellText(d.down, now).title).toContain('미검증 연결 1개');
    expect(dirCellText(edgeDirections('e', links.slice(0, 1), routes).up, now).title).not.toContain('뺌');
    expect(edgeLasts('e', links, routes)).toEqual({ up: now - 600_000, down: 0, central: 0 });
  });
  it('범례 — 버튼 위치·미검증 규칙이 화면과 같다 · 백틱 없음', () => {
    const all = LEGEND.join('\n');
    expect(all).toContain('‘내부 수집 가져오기’');
    expect(all).not.toContain('엣지 카드의 ‘내부 수집’ 버튼');
    expect(all).toContain('개별 토큰으로 확인된 기록이 있는 연결은 그 기록만으로 판정');
    expect(all).not.toContain('`');
  });
  it('크기 문구 — 단위는 반올림한 뒤에 고른다', () => {
    expect(bytesText2(1023.6)).toBe('1.0 KB');
    expect(bytesText2(1023.4)).toBe('1023 B');
    expect(bytesText2(1024 ** 2 - 1)).toBe('1.0 MB');
    expect(bytesText2(1024 ** 3 - 1)).toBe('1.00 GB');
    expect(bytesText2(0)).toBe('0 B');
    expect(bytesText2(null)).toBe('—');
    expect(bytesText2('')).toBe('—');
  });
});

// ── v3.131.1 배치: 폭에 맞춘 가로 좌표 · 오른쪽 열 선의 길 ────────────────────────────────────────────
const { geometry, MIN_W, EDGE_W: EW2, EDGE_H: EH2, EDGE_GAP_Y: EGY2, BUS_W: BW2, CAT_W: CW2, MAIN_W: MW2 } = await import('./dataFlowLayout.js');

/** 경로 d(M · C · H · V · Q)를 점으로 푼다 — 곡선은 잘게 나눠 표본을 낸다(시험용). */
function samplePath(d) {
  const tok = d.replace(/,/g, ' ').match(/[MCHVQ]|-?\d+(?:\.\d+)?/g) || [];
  const pts = []; let i = 0, x = 0, y = 0;
  const num = () => Number(tok[i++]);
  while (i < tok.length) {
    const c = tok[i++];
    if (c === 'M') { x = num(); y = num(); pts.push([x, y]); }
    else if (c === 'H') { const nx = num(); for (let k = 1; k <= 20; k++) pts.push([x + ((nx - x) * k) / 20, y]); x = nx; }
    else if (c === 'V') { const ny = num(); for (let k = 1; k <= 20; k++) pts.push([x, y + ((ny - y) * k) / 20]); y = ny; }
    else if (c === 'C') {
      const [x1, y1, x2, y2, x3, y3] = [num(), num(), num(), num(), num(), num()];
      for (let k = 1; k <= 60; k++) { const t = k / 60, u = 1 - t; pts.push([u ** 3 * x + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t ** 3 * x3, u ** 3 * y + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t ** 3 * y3]); }
      x = x3; y = y3;
    } else if (c === 'Q') {
      const [x1, y1, x2, y2] = [num(), num(), num(), num()];
      for (let k = 1; k <= 12; k++) { const t = k / 12, u = 1 - t; pts.push([u * u * x + 2 * u * t * x1 + t * t * x2, u * u * y + 2 * u * t * y1 + t * t * y2]); }
      x = x2; y = y2;
    } else throw new Error(`모르는 경로 명령: ${c}`);
  }
  return pts;
}

describe('v3.131.1 — 배치가 화면 폭을 따른다', () => {
  const many = (n) => {
    const routes = Array.from({ length: 12 }, (_, i) => ({ id: `r${i}`, side: 'central', path: `/p${i}`, kind: i % 2 ? 'pull' : 'push', cat: i % 3 ? 'inv' : 'gpu', state: 'ok' }));
    const edges = Array.from({ length: n }, (_, i) => ({ id: `e${i}`, name: `edge-${i}`, registered: true, used: 12 }));
    const links = edges.flatMap((e) => routes.map((r) => ({ edge: e.id, route: r.id, state: 'ok', okAt: 100, lastAt: 100 })));
    return { cats: [{ id: 'inv', label: '인벤토리', routes: 8 }, { id: 'gpu', label: 'GPU', routes: 4 }], routes, edges, links };
  };
  it('기본 폭이면 예전 좌표 그대로', () => {
    const g = geometry(W);
    expect(g).toMatchObject({ width: W, busX: BUS_X, edgeX: EDGE_X, mainX: MAIN_X, fits: true });
    for (const v of [undefined, null, NaN, 0, -5, '1100', 5000]) expect(geometry(v).width).toBe(W);
    expect(layoutDataFlow(data).width).toBe(W);
  });
  it('메뉴를 편 1440 화면(본문 1139 − 여백 24 = 1115)에 MAIN 카드까지 들어간다', () => {
    const g = geometry(1115);
    expect(g.width).toBe(1115);
    expect(g.fits).toBe(true);
    expect(g.mainX + g.mainW).toBe(1115);
    expect(g.mainW).toBe(MW2);                                   // 카드 폭은 줄이지 않는다
    expect(g.busX - CW2).toBeGreaterThanOrEqual(110);            // 선 다발이 지날 간격이 남는다
    expect(g.edgeX - (g.busX + BW2)).toBeGreaterThanOrEqual(110);
    const l = layoutDataFlow(many(7), null, { width: 1115 });
    expect(l.width).toBe(1115);
    expect(l.main.x + l.main.w).toBe(1115);
    for (const p of l.edgePos.values()) { expect(p.x).toBeGreaterThanOrEqual(g.edgeX); expect(p.x + p.w).toBeLessThanOrEqual(g.mainX); }
    expect(l.bus.x).toBe(g.busX);
  });
  it('최소 폭보다 좁으면 줄이지 않고 들어가지 않는다고 말한다(가로로 민다)', () => {
    const g = geometry(900);
    expect(g.width).toBe(MIN_W);
    expect(g.fits).toBe(false);
    expect(geometry(MIN_W).fits).toBe(true);
    expect(geometry(MIN_W - 1).fits).toBe(false);
  });
  for (const width of [W, 1115, MIN_W]) {
    it(`버스 → 엣지 선은 어떤 엣지 카드 속도 지나지 않는다(폭 ${width} · 엣지 7곳)`, () => {
      const l = layoutDataFlow(many(7), null, { width });
      const rects = [...l.edgePos.entries()].map(([id, p]) => ({ id, ...p }));
      let checked = 0;
      for (const ln of l.outLines) {
        const pts = samplePath(ln.d);
        const end = pts[pts.length - 1];
        const target = l.edgePos.get(ln.edge);
        // 끝점은 그 엣지 카드의 테두리(왼쪽 열은 왼쪽 변 · 오른쪽 열은 윗변)
        if (target.col === 0) { expect(end[0]).toBe(target.x); expect(end[1]).toBeGreaterThan(target.y); expect(end[1]).toBeLessThan(target.y + target.h); }
        else { expect(end[1]).toBe(target.y); expect(end[0]).toBeGreaterThan(target.x); expect(end[0]).toBeLessThan(target.x + target.w); }
        for (const [x, y] of pts) {
          for (const r of rects) {
            const inside = x > r.x + 0.5 && x < r.x + r.w - 0.5 && y > r.y + 0.5 && y < r.y + r.h - 0.5;
            if (inside) throw new Error(`선 ${ln.key} 이 카드 ${r.id} 속을 지난다 (${x.toFixed(1)}, ${y.toFixed(1)})`);
          }
          checked += 1;
        }
      }
      expect(checked).toBeGreaterThan(1000);
    });
  }
  it('오른쪽 열 선은 행 간격의 가운데로 — MAIN 두 가닥과 같은 높이에 겹치지 않는다', () => {
    const l = layoutDataFlow(many(6), null, { width: 1115 });
    for (const ln of l.outLines) {
      const p = l.edgePos.get(ln.edge);
      if (p.col === 0) continue;
      const gy = p.y - EGY2 / 2;
      expect(ln.d).toContain(` ${gy} `);
      expect(gy).toBeGreaterThanOrEqual(0);
      for (const m of l.mainLines) expect(Math.abs(m.mainY - gy)).toBeGreaterThanOrEqual(4);
    }
    // 왼쪽 열의 MAIN 가닥은 그 카드 **아래** 행 간격 안에 있다
    for (const m of l.mainLines) {
      const p = l.edgePos.get(m.edge);
      if (p.col !== 0) continue;
      expect(m.mainY).toBeGreaterThan(p.y + EH2); expect(m.mainY).toBeLessThan(p.y + EH2 + EGY2);
    }
    expect(EW2).toBeGreaterThan(0);
  });
});

const { splitTail } = await import('./dataFlowText.js');
describe('v3.131.1 — 카드 이름의 가운데 말줄임', () => {
  it('긴 이름은 꼬리를 따로 — 앞부분이 같은 이름이 꼬리로 갈린다', () => {
    const a = splitTail('ESS-KR-OCHANG-EDGE01'), b = splitTail('ESS-KR-OCHANG-EDGE02');
    expect(a).toEqual({ head: 'ESS-KR-OCHANG-', tail: 'EDGE01' });
    expect(a.head).toBe(b.head);
    expect(a.tail).not.toBe(b.tail);
    expect(a.head + a.tail).toBe('ESS-KR-OCHANG-EDGE01');
    const k = splitTail('폴란드 브로츠와프 1공장 엣지');
    expect(k.tail).toBe('1공장 엣지');
    expect(k.head + k.tail).toBe('폴란드 브로츠와프 1공장 엣지');
  });
  it('짧은 이름 · 빈 값은 통째로(쪼개서 얻을 것이 없다)', () => {
    expect(splitTail('edge-a')).toEqual({ head: 'edge-a', tail: '' });
    expect(splitTail('abcdefghij')).toEqual({ head: 'abcdefghij', tail: '' });
    expect(splitTail('abcdefghijk')).toEqual({ head: 'abcde', tail: 'fghijk' });
    expect(splitTail('')).toEqual({ head: '', tail: '' });
    expect(splitTail(null)).toEqual({ head: '', tail: '' });
    expect(splitTail(undefined)).toEqual({ head: '', tail: '' });
    expect(splitTail(123)).toEqual({ head: '123', tail: '' });
  });
});

describe('v3.131.1 — 짧은 이름: 앞도 뒤도 겹치는 이름(가운데가 다르다)', () => {
  const NAMES = ['ESS-KR-OCHANG-EDGE01', 'ESS-KR-OCHANG-EDGE02', 'ESS-PL-WROCLAW-EDGE01', 'ESS-PL-WROCLAW-EDGE02', 'ESS-CN-NANJING-EDGE01', 'ESS-CN-NANJING-EDGE02',
    '폴란드 브로츠와프 1공장 엣지', '폴란드 브로츠와프 2공장 엣지', 'edge-id-karawang', 'edge-in-pune', 'edge-us-ohio', 'edge-us-tennessee', 'edge-us-arizona', 'edge-kr-seoul-hq'];
  for (const max of [9, 10, 14]) {
    it(`전부 서로 다르고 ${max}자를 넘지 않는다`, () => {
      const x = shortEdgeLabels(NAMES, max);
      expect(new Set(x).size).toBe(NAMES.length);
      for (const v of x) expect(Array.from(v).length).toBeLessThanOrEqual(max);
      // 지어낸 글자가 없다 — 말줄임표를 뺀 앞 · 뒤 조각이 원래 이름의 앞 · 뒤다
      x.forEach((v, i) => { const [h, t = ''] = v.split('…'); expect(NAMES[i].startsWith(h)).toBe(true); expect(NAMES[i].endsWith(t)).toBe(true); });
    });
  }
  it('앞도 뒤도 길게 같고 가운데 번호만 다르면 ‘…가운데…’ — 번호가 든 낱말부터 남긴다(v3.137.0)', () => {
    const N = Array.from({ length: 28 }, (_, i) => `EDGE-Illinois-Will ${String(i).padStart(2, '0')} 미국 일리노이 물류센터`);
    for (const max of [4, 6, 9, 14, 20, 30]) { const x = shortEdgeLabels([...N, 'EDGE-B'], max); expect(new Set(x).size).toBe(29); x.slice(0, 28).forEach((v, i) => { expect(Array.from(v).length).toBeLessThanOrEqual(max); expect(v).toContain(String(i).padStart(2, '0')); expect(N[i]).toContain(v.replace(/^…|…$/g, '')); }); }
    expect(shortEdgeLabels(N, 9)[7]).toBe('…07 미국 일…'); expect(shortEdgeLabels(N, 3)).toEqual(N); // 두 자리도 못 남기는 칸에서는 지어내지 않고 원래 이름
  });
  it('가운데로 남긴 글자가 다른 이름에도 있으면 그 이름과 갈리는 글자까지 왼쪽을 더 남긴다', () => {
    const A = [1, 2, 3].map((i) => `SITE-AAA 0${i} 미국 일리노이 물류센터`), B = [1, 2, 3].map((i) => `SITE-AAA-X 0${i} 미국 일리노이 물류창고`), x = shortEdgeLabels([...A, ...B], 9);
    expect(x.slice(0, 3)).toEqual(['…A 01 미국…', '…A 02 미국…', '…A 03 미국…']); expect(x.slice(3)).toEqual(['…X 01 미국…', '…X 02 미국…', '…X 03 미국…']);
  });
  it('낱말이 창보다 길면 갈리는 끝자리가 다 들어올 때까지 오른쪽으로 옮긴다', () => {
    const N = Array.from({ length: 28 }, (_, i) => `EDGEPOLANDWROCLAW${String(i).padStart(2, '0')}DATACENTERPRIMARY`); for (const max of [4, 9]) { const x = shortEdgeLabels(N, max); expect(new Set(x).size).toBe(28); x.forEach((v, i) => { expect(v).toContain(String(i).padStart(2, '0')); expect(v).toHaveLength(max); }); }
  });
  it('번호가 둘인 이름 — 두 번호가 다 들어올 때만 가운데를 남긴다(하나만 남기고 창을 밀어 글자만 다르게 만들지 않는다)', () => {
    const z = (i) => String(i).padStart(2, '0'), N = Array.from({ length: 28 }, (_, i) => `KR-Ochang-Line${z(1 + i % 7)}-Bldg${z(1 + Math.floor(i / 7))}-Server`);
    for (let max = 4; max <= 28; max++) shortEdgeLabels(N, max).forEach((v, i) => { const mid = /^…(.+)…$/.exec(v)?.[1]; if (mid) expect(N.filter((n) => n.includes(mid))).toEqual([N[i]]); else if (v !== N[i]) { const [a, b] = v.split('…'); expect(N[i].startsWith(a) && N[i].endsWith(b)).toBe(true); } });
    expect(shortEdgeLabels(N, 9)).toEqual(N); expect(shortEdgeLabels(N, 15)[8]).toBe('…Line02-Bldg02…');
  });
  it('묶음에 못 가르는 이름이 하나 있어도 나머지는 가른다 — 하나 때문에 모두 같은 글자로 돌아가지 않는다', () => {
    // A1 은 어느 가운데 토막도 마지막 이름에 들어 있고 앞 · 뒤는 A2 · A3 와 같다
    expect(shortEdgeLabels(['EX-Site-A1-Datacenter', 'EX-Site-A2-Datacenter', 'EX-Site-A3-Datacenter', 'Old EX-Site-A1-Datacenter'], 9)).toEqual(['EX-Site-A1-Datacenter', '…A2-Data…', '…A3-Data…', 'Old EX-S…']);
    // 이름마다 따로 가를 때도 ‘앞…뒤’ 를 먼저 본다(CC 만 앞이 다르다)
    expect(shortEdgeLabels(['AA-Site-1-Datacenter', 'AA-Site-2-Datacenter', 'CC-Site-1-Datacenter', 'CC-Site-9-Office'], 9)).toEqual(['AA-Site-1-Datacenter', 'AA-Site-2-Datacenter', 'CC-Site…r', '…9-Office']);
    // 묶음째 갈리면 같은 모양으로 — BB 는 ‘BB-Site…r’ 로도 갈리지만 옆 이름과 자리를 맞춘다
    expect(shortEdgeLabels(['AA-Site-1-Datacenter', 'AA-Site-1-Officer', 'BB-Site-1-Datacenter', 'BB-Site-1-Lab'], 9)).toEqual(['AA-Si…ter', '…-Officer', 'BB-Si…ter', '…te-1-Lab']);
  });
  it('줄인 이름표가 가리키는 이름은 하나뿐이다 — 앞 번호와 가운데 번호가 함께 바뀌는 이름 여섯 규칙 · 못 가르면 원래 이름', () => {
    const z = (i) => String(i).padStart(2, '0'), RULES = [(a, b) => `PL${z(a)}-Wroclaw-Bldg${z(b)}-Server`, (a, b) => `KR-Ochang-Line${z(a)}-Bldg${z(b)}-Server`, (a, b) => `${a}공장 오창 데이터센터 ${b}동 엣지 서버`, (a, b) => `EX-${['MI', 'HG', 'WA', 'TJ'][a - 1]}-Datacenter-${b}-Collector`, (a, b) => `EX-WROCLAW-DC${a}-VC${b}-EDGE01`, (a, b) => `E${z(a)}-poland-wroclaw-${z(b)}`];
    // 이름표의 조각(…로 나눈 글자)을 차례로 품은 이름
    const means = (lab, name) => { if (lab === name) return true; const ps = lab.split('…'); if (!name.startsWith(ps[0]) || !name.endsWith(ps.at(-1))) return false; let at = 0; return ps.every((q) => { const i = name.indexOf(q, at); at = i + q.length; return i >= 0; }); };
    let cut = 0;
    for (const f of RULES) for (const max of [9, 12, 14, 16, 20]) { const N = []; for (let a = 1; a <= 4; a++) for (let b = 1; b <= 4; b++) N.push(f(a, b)); shortEdgeLabels(N, max).forEach((v, i) => { if (v === N[i]) return; cut += 1; expect([v, N.filter((n) => means(v, n))]).toEqual([v, [N[i]]]); }); }
    expect(cut).toBeGreaterThan(200); // 모두 포기해서 통과하는 것이 아니다
  });
  it('같은 이름 둘은 어떤 자르기로도 못 가른다 — 원래 이름 그대로(지어내지 않는다)', () => {
    expect(shortEdgeLabels(['SITE-AAAAAAAA-EDGE01', 'SITE-AAAAAAAA-EDGE01', 'short'], 9)).toEqual(['SITE-AAAAAAAA-EDGE01', 'SITE-AAAAAAAA-EDGE01', 'short']);
  });
  it('빈 값 · 글자가 아닌 값에 던지지 않는다', () => {
    expect(shortEdgeLabels([], 9)).toEqual([]);
    expect(shortEdgeLabels([null, undefined, 12345678901], 9)).toEqual(['', '', '12345678…']);
  });
});

const { linkCountCell } = await import('./dataFlowText.js');
describe('v3.131.1 — 방향 표의 연결 칸', () => {
  it('전부 정상이면 숫자만, 아니면 정상이 아닌 것만 — 전체 내역은 title', () => {
    expect(linkCountCell({ links: 12, ok: 12, stale: 0, fail: 0 })).toEqual({ text: '12', title: '연결 12개 — 정상 12 · 낡음 0 · 실패 0' });
    expect(linkCountCell({ links: 12, ok: 1, stale: 0, fail: 11 }).text).toBe('12 (실패 11)');
    expect(linkCountCell({ links: 12, ok: 9, stale: 3, fail: 0 }).text).toBe('12 (낡음 3)');
    expect(linkCountCell({ links: 12, ok: 8, stale: 3, fail: 1 }).text).toBe('12 (실패 1 · 낡음 3)');
  });
  it('기록이 없으면 — (0 을 정상처럼 적지 않는다)', () => {
    expect(linkCountCell({ links: 0 })).toEqual({ text: '—', title: '' });
    expect(linkCountCell({})).toEqual({ text: '—', title: '' });
    expect(linkCountCell()).toEqual({ text: '—', title: '' });
  });
});

// ── v3.131.1 컴포넌트 배선(소스 대조) — 순수 함수만 고치고 화면이 옛 식을 그대로 쓰는 회귀를 막는다 ──────────
const fsMod = await import('node:fs');
const { stripComments } = await import('../../test/_stripComments.js');
const readSrc = (rel) => stripComments(fsMod.readFileSync(new URL(rel, import.meta.url), 'utf8'));
describe('v3.131.1 — DataFlow.jsx 배선', () => {
  const src = readSrc('./DataFlow.jsx');
  it('상태 열은 세 표 모두 심각도 순으로 정렬한다(글자순 금지)', () => {
    expect(src).not.toMatch(/data-sort=\{[a-z]\.state\}/);
    expect(src.match(/data-sort=\{SEVERITY_SORT\[/g)?.length).toBeGreaterThanOrEqual(3);
  });
  it('값이 없는 칸의 정렬 키는 빈 값이다(0 을 주면 ‘—’ 가 오름차순 맨 앞에 선다)', () => {
    expect(src).not.toMatch(/data-sort=\{[^}]*\|\| 0\}/);
  });
  it('방향 표의 마지막 성공 · 연결 칸 · 종류별 정상 비율은 문구 모듈의 함수를 쓴다', () => {
    expect(src).toMatch(/dirLastOkAt\(d\)/);
    expect(src).not.toMatch(/data-sort=\{d\.okAt/);
    expect(src).toMatch(/linkCountCell\(d\)\.text/);
    expect(src).toMatch(/okPctText\(c\)/);
    expect(src).not.toMatch(/Math\.round\(\(c\.ok/);
  });
  it('권한 거부(403)는 직전 값을 계속 보이지 않고 권한 안내로 바꾼다 — 판정은 데이터 유무보다 먼저', () => {
    const a = src.indexOf('if (errorInfo) return <ErrorBox'), b = src.indexOf('if (error && !data) return');
    expect(a).toBeGreaterThan(0); expect(b).toBeGreaterThan(a);
  });
  it('지도 폭을 재는 효과는 데이터 유무가 의존성이다(반증 T3 — 마운트 1회 효과면 상자가 아직 없어 영영 재지 못한다)', () => {
    const i = src.indexOf('useLayoutEffect(() => {');
    expect(i).toBeGreaterThan(0);
    const body = src.slice(i, src.indexOf('const lay = useMemo', i));
    expect(body).toMatch(/boxRef\.current/);
    expect(body).toMatch(/\}, \[hasData\]\);\s*$/);
    expect(src).toMatch(/const hasData = !!data;/);
  });
  it('주장만 한 연결 — 카드에 표지를 달고 선은 점선 · 표는 문구 함수를 쓴다', () => {
    expect(src).toMatch(/const cm = claimedMark\(e\)/);
    expect(src).toMatch(/\{cm && <span[^>]*title=\{cm\.title\}>\{cm\.text\}<\/span>\}/);
    expect(src).toMatch(/strokeDasharray=\{l\.claimed \? '4 3' : undefined\}/);
    expect(src).toMatch(/unverifiedText\(l\)/);
    expect(src).not.toMatch(/l\.unverified \? '이름 미검증'/);
  });
  it('사라진 선택은 상태에서도 버린다(다시 나타난 조회에서 저절로 되살아나지 않게)', () => {
    expect(src).toMatch(/if \(sel && lay && !lay\.sel\) setSel\(null\)/);
  });
  it('최근 관측은 자른 사실을 밝힌다 · 지도 폭은 상자를 재서 넘긴다 · 고르면 아래에 상세가 있다고 알린다', () => {
    expect(src).toMatch(/recentAll\.length > RECENT_SHOWN/);
    expect(src).toMatch(/layoutDataFlow\(data, sel, \{ width:/);
    expect(src).toMatch(/new ResizeObserver\(/);
    expect(src).toMatch(/role="status"/);
    // 알림 영역은 글자만 감싼다 — 버튼은 그 밖(형제)에 둔다
    expect(src).toMatch(/<span role="status"[^>]*>선택: <b>\{selName\}<\/b>/);
    expect(src).not.toMatch(/<div role="status"/);
    expect(src).toMatch(/var\(--statusbar-h/);          // 하단 상태바 높이는 셸이 재서 준다(숫자를 박지 않는다)
    expect(src).not.toMatch(/\bW \+ 24\b/);
  });
  it('훅은 조기 return 위에 있다(React #310)', () => {
    const firstReturn = src.indexOf('if (errorInfo) return');
    for (const h of ['useLayoutEffect(', 'useEffect(', 'useMemo(', 'useRef(', 'useState(']) {
      const body = src.slice(src.indexOf('export default function DataFlow'));
      const cut = body.indexOf('if (errorInfo) return');
      expect(body.slice(cut).includes(h)).toBe(false);
    }
    expect(firstReturn).toBeGreaterThan(0);
  });
  it('세 지도가 같은 원천 오류 문구를 쓴다', () => {
    for (const f of ['./DataFlow.jsx', './DeviceFlow.jsx', './CommMap.jsx']) {
      const t = readSrc(f);
      expect(t).toMatch(/sourceErrorsText\(data\.sourceErrors\)/);
      expect(t).not.toMatch(/sourceErrors\.map\(/);
    }
  });
});

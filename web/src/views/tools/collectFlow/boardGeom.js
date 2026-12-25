/**
 * boardGeom.js — 관제판 다발(가닥 · 눈금 · 이음선)의 좌표(순수). 화면이 잰 상자(geo)와 자료(model)만 받는다.
 *
 * 규칙(시안 README 6절):
 *  · 묶음 쪽: 경로마다 포트 구간의 제 자리 → 제 눈금. 흰 가닥 수 = ceil(그 경로의 정상 연결 / perL), perL = ceil(목록 줄 수 / 8).
 *  · 목록 쪽: 엣지 × 묶음마다 묶음 띠 → 그 엣지 줄. 흰 가닥 수 = ceil(그 칸의 정상 연결 / perR), perR = ceil(가장 큰 묶음의 경로 수 / 6).
 *  · 낡음 · 실패는 색 가닥 하나, 기록 없음 · 판정 안 함은 점선 하나. 한 경로에 실패가 있어도 나머지 엣지의 정상 연결은 흰 가닥으로 그린다.
 *  · 모양의 씨앗은 경로 · 엣지 번호에서만 나온다 — 연결 하나가 바뀌어도 다른 가닥이 흔들리지 않는다.
 * geo = { w, h, narrow, rail, spine, listBox, ports[], rows[] } — 전부 본문 상자 기준 좌표(확대 전).
 */

/** 씨앗 → 0~1. */
export const hash01 = (i, s) => { const x = Math.sin(i * 127.1 + s * 311.7) * 43758.5453; return x - Math.floor(x); };

const drawn = (s) => (s === 'skip' ? 'none' : s); // 판정 안 함과 기록 없음은 선 · 눈금에서 같은 점선이다(칸 모양이 둘을 가른다)

export function buildGeom(geo, model) {
  const { G, routes, edges } = model;
  const N = routes.length, nar = geo.narrow, sp = geo.spine, NG = G.length;
  const H = nar ? geo.w : geo.h;
  const railEnd = nar ? geo.rail.y + geo.rail.h : geo.rail.x + geo.rail.w;
  const spA = nar ? sp.y : sp.x, spB = nar ? sp.y + sp.h : sp.x + sp.w;
  const listStart = nar ? geo.listBox.y : geo.listBox.x;
  const c0 = nar ? sp.x : sp.y, cl = nar ? sp.w : sp.h, pad = 8, gapU = 3;
  const pitch = (cl - pad * 2) / (N + (NG - 1) * gapU);
  const tick = (r) => c0 + pad + (r.i + r.g * gapU + 0.5) * pitch;
  // 경로가 하나도 없는 묶음은 띠가 없다(그리지 않는다).
  const band = G.map((g) => (g.rs.length ? { a: tick(g.rs[0]) - pitch / 2, b: tick(g.rs[g.rs.length - 1]) + pitch / 2 } : null));
  const XY = (m, c) => (nar ? [c, m] : [m, c]); // m = 흐르는 방향 좌표, c = 가로지르는 좌표
  const P = (m, c) => { const q = XY(m, c); return `${q[0].toFixed(1)} ${q[1].toFixed(1)}`; };
  const lim = (v) => Math.max(6, Math.min(H - 6, v));
  const kAmp = nar ? 0.2 : 0.36;
  // 휘는 정도는 대부분 작고 일부만 크며, 넷에 하나쯤은 S 자로 휜다(같은 꽃잎 무늬가 반복되지 않게).
  const curve = (m0, a0, m1, a1, i) => {
    const L = m1 - m0, big = hash01(i, 2);
    const amp = (hash01(i, 1) < 0.5 ? -1 : 1) * H * (0.015 + kAmp * big * big);
    const amp2 = (hash01(i, 6) < 0.27 ? -1 : 1) * amp * (0.2 + 0.8 * hash01(i, 5));
    const q1 = [m0 + L * (0.16 + 0.44 * hash01(i, 3)), lim(a0 + amp)], q2 = [m1 - L * (0.16 + 0.44 * hash01(i, 4)), lim(a1 + amp2)];
    return { m: `M${P(m0, a0)}`, c: `C${P(q1[0], q1[1])} ${P(q2[0], q2[1])} ${P(m1, a1)}`, p0: [m0, a0], p1: [m1, a1], q1, q2, seed: i };
  };
  const points = (q) => {
    if (q.pts) return q.pts;
    const n = 18, out = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n, u = 1 - t;
      const b0 = u * u * u, b1 = 3 * u * u * t, b2 = 3 * u * t * t, b3 = t * t * t;
      out.push(XY(b0 * q.p0[0] + b1 * q.q1[0] + b2 * q.q2[0] + b3 * q.p1[0], b0 * q.p0[1] + b1 * q.q1[1] + b2 * q.q2[1] + b3 * q.p1[1]));
    }
    q.pts = out;
    return out;
  };
  const portOf = (g) => { const p = geo.ports[g]; return nar ? { a: p.x, b: p.x + p.w } : { a: p.y, b: p.y + p.h }; };
  const nE = edges.length; // ‘엣지 수’ 는 어디서나 목록 줄 수다(등록부에 없는 이름 · 비활성 포함)
  const perL = Math.max(1, Math.ceil(nE / 8));
  const perR = Math.max(1, Math.ceil(Math.max(1, ...G.map((g) => g.rs.length)) / 6));
  const cnt = G.map(() => 0);

  const okL = [], okR = [];
  const left = routes.map((r) => {
    const p = portOf(r.g), j = cnt[r.g]++;
    const seg = (p.b - p.a - 6) / G[r.g].rs.length;
    const a0 = p.a + 3 + (j + 0.5) * seg;
    const main = curve(railEnd + 1, a0, spA - 6, tick(r), r.i);
    const fan = [];
    for (let x = 0; x < Math.ceil(r.ok / perL); x++) fan.push(curve(railEnd + 1, a0 + (hash01(r.i * 13 + x, 7) - 0.5) * Math.min(seg * 3, 9), spA - 6, tick(r), 5000 + r.i * 17 + x * 131));
    okL.push(r.state === 'ok' ? [main, ...fan.slice(1)] : fan);
    return main;
  });
  // 둘째 열의 줄은 첫째 열 줄 사이 높이에 놓인다 — 선은 목록 왼쪽에서 그 높이로 끝나고, 이음선이 줄 사이를 따라 둘째 열까지 간다.
  const leadOf = (row) => (!nar && row && row.x - geo.listBox.x > 30 ? `M${P(listStart, row.y + row.h / 2)}L${P(row.x - 1, row.y + row.h / 2)}` : '');
  const leads = { ok: '', stale: '', fail: '' };
  const right = nar ? null : edges.map((e) => {
    okR.push(G.map(() => []));
    const row = geo.rows[e.i];
    if (!row) return null;
    const lead = leadOf(row);
    if (lead) leads[e.fail ? 'fail' : e.stale ? 'stale' : 'ok'] += lead;
    return G.map((g, gi) => {
      const bd = band[gi];
      if (!bd) return null;
      const mid = (bd.a + bd.b) / 2, w = bd.b - bd.a, sprd = Math.min(w, 60);
      const main = curve(spB + 6, mid + ((e.i + 0.5) / nE - 0.5) * sprd, listStart - 1, row.y + row.h / 2, 1000 + e.i * 7 + gi);
      const fan = [];
      for (let x = 0; x < Math.ceil(e.gok[gi] / perR); x++) fan.push(curve(spB + 6, bd.a + 2 + hash01(e.i * 29 + gi * 7 + x, 8) * Math.max(1, w - 4), listStart - 1, row.y + row.h / 2, 9000 + e.i * 53 + gi * 11 + x * 211));
      okR[e.i][gi] = e.gs[gi] === 'ok' ? [main, ...fan.slice(1)] : fan;
      return main;
    });
  });

  // 눈금 — 굵기는 눈금 간격보다 1px 이상 얇게(경로가 늘어도 띠가 되지 않게).
  const tickWidth = (c) => Math.max(0.6, Math.min(c, pitch - 1));
  const ticks = { none: '', ok: '', stale: '', fail: '' };
  let crosses = '';
  for (const r of routes) {
    const t = tick(r), s = drawn(r.state);
    const ex = s === 'fail' ? 7 : s === 'stale' ? 5 : 3;
    ticks[s] += `M${P(spA - ex, t)}L${P(spB + ex, t)}`;
    if (s === 'fail') crosses += `M${P(spA - 21, t - 5)}L${P(spA - 11, t + 5)}M${P(spA - 21, t + 5)}L${P(spA - 11, t - 5)}`;
  }

  // 흰 가닥을 담는 요소(여섯) · 덧칠(셋)도 가닥 자신의 씨앗으로 정한다 — 한 요소 안에서는 겹쳐도 밝아지지 않으므로 나눠 담는다(screen).
  const strands = { none: '', stale: '', fail: '' }, ok = ['', '', '', '', '', ''], hot = ['', '', ''];
  let whites = 0;
  const addOk = (q) => {
    const d = q.m + q.c; whites += 1;
    ok[Math.floor(hash01(q.seed, 9) * 6) % 6] += d;
    if (hash01(q.seed, 10) < 0.3) hot[Math.floor(hash01(q.seed, 11) * 3) % 3] += d;
  };
  for (const r of routes) {
    const s = drawn(r.state);
    if (s !== 'ok') strands[s] += left[r.i].m + left[r.i].c;
    okL[r.i].forEach(addOk);
  }
  if (right) for (const e of edges) {
    if (!right[e.i]) continue;
    G.forEach((g, gi) => {
      const q = right[e.i][gi];
      if (!q) return;
      const s = drawn(e.gs[gi]);
      if (s !== 'ok') strands[s] += q.m + q.c;
      okR[e.i][gi].forEach(addOk);
    });
  }

  // 흐르는 빛 — 조회 주기 안에 새로 관측된 정상 연결이 있는 가닥에만, 관측된 만큼 자료 방향으로 지나간다.
  const flow = [], period = model.pollMs;
  const addFlow = (ss, n, rev, sb) => { for (let j = 0; j < n; j++) flow.push({ pts: points(ss[j % ss.length]), off: hash01(sb + j * 7, 12) * period, dur: 1900 + 1500 * hash01(sb + j * 7, 13), rev }); };
  for (const r of routes) {
    const ss = okL[r.i];
    if (!ss.length || !r.fresh) continue;
    addFlow(ss.slice(0, Math.min(ss.length, Math.ceil(r.fresh / perL))), Math.ceil(r.pulses / perL), r.up, 100 + r.i * 31);
  }
  if (right) for (const e of edges) {
    if (!right[e.i]) continue;
    G.forEach((g, gi) => {
      const ss = okR[e.i][gi];
      if (!ss.length || !e.gfresh[gi]) return;
      addFlow(ss.slice(0, Math.min(ss.length, Math.ceil(e.gfresh[gi] / perR))), Math.ceil(e.gpulses[gi] / perR), e.gup[gi] >= 0, 50000 + e.i * 67 + gi * 13);
    });
  }
  // 빛 층은 다발 구역(묶음 머리 ~ 목록 왼쪽)만 덮는다.
  const flowBox = nar ? { x: 0, y: geo.rail.y, w: geo.w, h: Math.max(1, geo.listBox.y - geo.rail.y) } : { x: geo.rail.x, y: 0, w: Math.max(1, geo.listBox.x - geo.rail.x), h: geo.h };
  return { geo, model, H, nar, left, right, okL, tick, band, spA, spB, railEnd, listStart, P, curve, leadOf, leads, strands, ok, hot, whites, ticks, crosses, tickWidth, perL, perR, flow, flowBox, period };
}

const isBad = (s) => s === 'fail' || s === 'stale';

/** 비추는 연결 하나의 선들 — 그 연결의 곡선 · 묶음 덧칠 · 눈금 · 둘째 열 이음선. */
export function spotlight(g, cur) {
  if (!g || !cur) return { spot: '', act: '', tick: '', lead: '' };
  const { r, e } = cur, { geo, model, P } = g;
  const t = g.tick(r);
  // 정상 연결을 비출 때 그 경로의 주 가닥이 다른 엣지 때문에 색 가닥이면, 색 가닥을 덮지 않고 흰 가닥 하나를 따라간다.
  const ql = !isBad(cur.state) && isBad(r.state) && g.okL[r.i].length ? g.okL[r.i][0] : g.left[r.i];
  let spot = ql.m + ql.c, lead = '';
  const row = geo.rows[e.i];
  if (g.right && row) {
    const qr = g.curve(g.spB + 6, t, g.listStart - 1, row.y + row.h / 2, 1000 + e.i * 7 + r.g); // 축은 그 경로의 눈금 높이에서 수평으로만 건넌다
    spot += `L${P(qr.p0[0], qr.p0[1])}${qr.c}`;
    lead = g.leadOf(row);
  }
  let act = '';
  if (!isBad(cur.state)) { // 묶음 덧칠은 정상 가닥에만 한다(낡음 · 실패 가닥을 파랑으로 덮지 않는다)
    for (const x of model.routes) if (x.g === r.g && x.state === 'ok') act += g.left[x.i].m + g.left[x.i].c;
    if (g.right) for (const x of model.edges) { const q = g.right[x.i]?.[r.g]; if (q && x.gs[r.g] === 'ok') act += q.m + q.c; }
  }
  return { spot, act, tick: `M${P(g.spA - 8, t)}L${P(g.spB + 8, t)}`, lead };
}

/** 모노 글꼴 글자 폭 어림(px) — 한글 등 전각 10.5 · 그 밖 6.3. 꼬리표가 통로를 넘는지 보는 데만 쓴다. */
export function estWidth(text, base = 12) {
  let w = base;
  for (const ch of text) w += ch.codePointAt(0) > 0x2e7f ? 10.5 : 6.3;
  return w;
}

/**
 * 꼬리표 자리 — 중앙으로 오는 종류는 축의 묶음 쪽, 엣지로 가는 종류는 목록 쪽. 겹치면 아래로 밀고, 아래로 넘치면 위로 되밀어 쌓는다.
 * ⚠ 꼬리표는 통로(묶음 이름 끝 ~ 축 · 축 ~ 목록) 안에만 둔다 — 폭을 자르지 않으면 긴 경로가 묶음 이름 · 목록의 줄 번호를 덮는다.
 * @param tags [{ r, cur, pre, body }]  pre = ‘✕ 실패 ’ 같은 접두어 · body = 화살표 + 경로 · preShort = 자리가 모자랄 때 쓰는 접두어
 */
export function placePills(g, tags) {
  if (!g) return { pills: [], lead: '' };
  const raw = tags.map((q) => ({ ...q, t: g.tick(q.r), lt: q.r.up }));
  const gap = g.nar ? 70 : 19, maxY = g.nar ? g.geo.w - 150 : g.H - 12;
  const pills = []; let lead = '';
  for (const side of [true, false]) {
    const xs = raw.filter((q) => q.lt === side).sort((a, b) => a.t - b.t);
    const ys = []; let last = -999;
    for (const q of xs) { const y = Math.max(q.t, last + gap); ys.push(y); last = y; }
    let top = maxY;
    for (let i = ys.length - 1; i >= 0; i--) { if (ys[i] > top) ys[i] = top; top = ys[i] - gap; }
    xs.forEach((q, i) => {
      const y = ys[i], m = side ? g.spA - 24 : g.spB + 24;
      const pos = g.nar ? { left: Math.max(2, y - 30), top: side ? g.spA - 30 : g.spB + 8 } : { left: m, top: y - 8 };
      const avail = Math.floor(g.nar ? g.geo.w - Math.max(2, y - 30) - 4 : (side ? m - g.railEnd : g.listStart - m) - 4);
      const full = `${q.pre}${q.body}`;
      // 자리가 모자라면 접두어를 먼저 줄인다(‘✕ 실패’ → ‘✕’ — 경로 글자를 살린다). 그래도 모자라면 말줄임이고 전체 글자는 title 에 있다.
      const label = q.preShort && estWidth(full) > avail ? `${q.preShort}${q.body}` : full;
      pills.push({ key: q.r.id, cur: q.cur, left: side && !g.nar, pos, maxWidth: Math.max(36, avail), label, title: full });
      if (!g.nar) lead += `M${g.P(side ? g.spA - 8 : g.spB + 8, q.t)}L${g.P(m, y)}`;
    });
  }
  return { pills, lead };
}

/** 화면 맞춤 — 폭 1152 이상은 논리 1440×900 을 통째 확대 · 축소, 그 아래는 흐르는 배치. */
export const WIDE_MIN = 1152;
export const MID_MIN = 700;
const LOGIC_W = 1440, LOGIC_H = 900, K_MIN = 0.8, K_MAX = 3;
export function fitOf(vp) {
  const mode = vp.w >= WIDE_MIN ? 'wide' : vp.w >= MID_MIN ? 'mid' : 'narrow';
  if (mode !== 'wide') return { mode, k: 1, scrollY: false, rootW: 0, rootH: 0 };
  const k = Math.max(K_MIN, Math.min(vp.w / LOGIC_W, vp.h / LOGIC_H, K_MAX));
  const scrollY = vp.h / k < LOGIC_H - 0.5;
  return { mode, k, scrollY, rootW: (vp.w - (scrollY ? vp.sb || 0 : 0)) / k, rootH: Math.max(vp.h / k, LOGIC_H) };
}

/**
 * 목록을 두 열로 놓는가 — 줄 수가 아니라 ‘한 열로 놓았을 때 줄 높이가 최소 높이 아래로 떨어지는가’ 로 정한다.
 * 높이는 띠가 없을 때의 값이다 — 조회가 실패해 띠가 뜨는 순간 목록이 두 열로 바뀌면 줄 자리가 전부 옮겨 간다.
 *   다만 띠 때문에 한 열의 줄이 잘릴 정도(15.5px 아래)면 두 열로 넘긴다(줄이 잘리는 것보다 배치가 바뀌는 편이 낫다).
 */
const ROW_MIN = 17, ROW_CLIP = 15.5;
export function twoColumns(geo, nRows) {
  if (!geo || geo.narrow || !geo.hasBody) return false;
  const avail = geo.listBox.h - geo.lsTop - 2 + (geo.bannerH || 0);
  return avail > 0 && (nRows * ROW_MIN > avail || nRows * ROW_CLIP > avail - (geo.bannerH || 0));
}

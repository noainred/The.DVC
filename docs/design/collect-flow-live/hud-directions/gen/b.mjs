// 방향 B — 지구: 세계 지도 위에 엣지를 실제 자리에 두고 MAIN(서울)으로 가는 호를 그린다.
import { createRequire } from 'node:module';
import { C, P, arc, f, esc, num, gsvg, gi, GROUPS, edges, totals, gtot, routes, R_FAIL, topBar, legend, attRows, recRows, page, rname } from './model.mjs';
const rq = createRequire(new URL('../../../../../web/package.json', import.meta.url)); // d3-geo · topojson-client · world-atlas 는 웹 의존성에 이미 있다
const d3 = rq('d3-geo'), topo = rq('topojson-client'), landTopo = rq('world-atlas/land-110m.json');

export function buildB() {
  const W = 1600, H = 900, X0 = 344, X1 = 1256, Y0 = 84, Y1 = 600;
  const proj = d3.geoEqualEarth().rotate([-160, 0]).fitExtent([[X0, Y0], [X1, Y1]], { type: 'Sphere' });
  const gp = d3.geoPath(proj), land = topo.feature(landTopo, landTopo.objects.land);
  let s = '';
  // 땅 = 점 격자(엇갈림)
  let dots = ''; const STEP = 7.2; let row = 0, nd = 0;
  for (let y = Y0; y <= Y1; y += STEP * 0.87, row += 1) for (let x = X0 + (row % 2 ? STEP / 2 : 0); x <= X1; x += STEP) {
    const ll = proj.invert([x, y]); if (!ll) continue; const back = proj(ll); if (!back || Math.hypot(back[0] - x, back[1] - y) > 0.6) continue;
    if (d3.geoContains(land, ll)) { dots += `M${f(x)} ${f(y)}h0`; nd += 1; }
  }
  s += `<path d="${gp({ type: 'Sphere' })}" fill="rgba(73,191,255,.025)" stroke="${C.line}" stroke-opacity=".22"/>`;
  s += `<path d="${gp(d3.geoGraticule().step([30, 30])())}" stroke="${C.line}" stroke-opacity=".08"/>`;
  s += `<path d="${dots}" stroke="#57c6ff" stroke-opacity=".62" stroke-width="2.7" stroke-linecap="round"/>`;
  // 엣지 자리 — 가까운 것은 밀어 벌린다(진짜 자리에는 작은 점 + 이음선)
  const main = proj([126.98, 37.57]);
  const pts = edges.map((e) => { const p = proj([e.lon, e.lat]); return { e, tx: p[0], ty: p[1], x: p[0], y: p[1] }; });
  const MIN = 17, MAINR = 24;
  for (let it = 0; it < 80; it += 1) {
    for (const a of pts) { const d = Math.hypot(a.x - main[0], a.y - main[1]); if (d < MAINR) { const ang = d < 0.5 ? (a.e.i * 2.4) : Math.atan2(a.y - main[1], a.x - main[0]); a.x = main[0] + Math.cos(ang) * (d + (MAINR - d) * 0.5 + 0.5); a.y = main[1] + Math.sin(ang) * (d + (MAINR - d) * 0.5 + 0.5); } }
    for (let i = 0; i < pts.length; i += 1) for (let j = i + 1; j < pts.length; j += 1) { const a = pts[i], b = pts[j]; let dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy); if (d >= MIN) continue; if (d < 0.5) { dx = 1; dy = 0.3; d = 1; } const k = (MIN - d) / 2 / d * 0.6; a.x -= dx * k; a.y -= dy * k; b.x += dx * k; b.y += dy * k; }
  }
  let arcs = '', marks = '', labels = '', spot = '';
  const LAB = { 'Edge-Warsaw': [-14, -44, 'middle'], 'Edge-São Paulo': [-22, 34, 'end'], 'Edge-Dublin': [-38, 62, 'start'], 'Edge-Dubai': [-34, 46, 'middle'] };
  for (const p of pts) {
    const { e } = p, dx = main[0] - p.x, dy = main[1] - p.y, dist = Math.hypot(dx, dy), lift = dist * 0.2 + 6;
    const mx = (p.x + main[0]) / 2, my = (p.y + main[1]) / 2 - lift, d = `M${f(p.x)} ${f(p.y)}Q${f(mx)} ${f(my)} ${f(main[0])} ${f(main[1])}`;
    if (e.state === 'ok') arcs += `<path d="${d}" stroke="${C.line}" stroke-opacity=".3"/><path class="fl" d="${d}" stroke="#c6ecff" stroke-width="1.5" style="animation-delay:-${((e.i * 41) % 30) / 10}s"/>`;
    else if (e.state === 'stale') arcs += `<path d="${d}" stroke="${C.stale}" stroke-width="1.4" stroke-opacity=".95"/>`;
    else if (e.state === 'fail') spot = `<path d="${d}" stroke="${C.fail}" stroke-width="2" filter="url(#gl)"/><circle cx="${f(p.x)}" cy="${f(p.y)}" r="11" stroke="${C.fail}" style="animation:hd-pulse 1.6s ease-in-out infinite"/>`;
    else if (e.state === 'skip') arcs += `<path d="${d}" stroke="${C.skip}" stroke-opacity=".85" stroke-dasharray="1 4"/>`;
    else arcs += `<path d="${d}" stroke="${C.none}" stroke-opacity=".6" stroke-dasharray="3 6"/>`;
    if (Math.hypot(p.x - p.tx, p.y - p.ty) > 3) marks += `<path d="M${f(p.tx)} ${f(p.ty)}L${f(p.x)} ${f(p.y)}" stroke="${C.line}" stroke-opacity=".45"/><circle cx="${f(p.tx)}" cy="${f(p.ty)}" r="1.4" fill="${C.line}"/>`;
    marks += `<circle cx="${f(p.x)}" cy="${f(p.y)}" r="7.5" fill="#04101d" fill-opacity=".85"/>` + gsvg(e.state, p.x, p.y, 4.6);
    const L = LAB[e.id];
    if (L) { const lx = p.x + L[0], ly = p.y + L[1]; const col = C[e.state];
      labels += `<path d="M${f(p.x)} ${f(p.y + (L[1] < 0 ? -8 : 8))}L${f(lx)} ${f(ly + (L[1] < 0 ? 6 : -14))}" stroke="${col}" stroke-opacity=".7"/><text x="${f(lx)}" y="${f(ly)}" text-anchor="${L[2]}" font-size="12" fill="${C.ink}" paint-order="stroke" stroke="#04101d" stroke-width="4" stroke-linejoin="round">${esc(e.id)} <tspan fill="${col}" font-size="11">${esc(e.note)}</tspan></text>`; }
  }
  s += arcs + spot;
  s += `<circle cx="${f(main[0])}" cy="${f(main[1])}" r="19" stroke="${C.line}" stroke-opacity=".5" style="transform-origin:${f(main[0])}px ${f(main[1])}px;animation:hd-pulse 2.4s ease-in-out infinite"/><circle cx="${f(main[0])}" cy="${f(main[1])}" r="11" fill="#04101d" stroke="${C.line}" stroke-width="1.6" filter="url(#gl)"/><circle cx="${f(main[0])}" cy="${f(main[1])}" r="4" fill="#eaf8ff"/>`;
  s += `<text x="${f(main[0] + 4)}" y="${f(main[1] - 30)}" text-anchor="middle" font-size="12" font-weight="500" letter-spacing="3" fill="#eaf8ff" paint-order="stroke" stroke="#04101d" stroke-width="4">MAIN</text>`;
  s += marks + labels;
  // 묶음 계기 6개 — 눈금 하나 = 선언한 경로 하나
  const DW = (X1 - X0) / GROUPS.length, DY = 742, DR0 = 44, DR1 = 58;
  GROUPS.forEach((g, gi2) => {
    const cx = X0 + DW * (gi2 + 0.5), rs = routes.filter((r) => r.group === g.id), step = 180 / rs.length, t = gtot[g.id];
    s += `<path d="${arc(cx, DY, DR0 - 7, -90, 90)}" stroke="${C.line}" stroke-opacity=".25"/>`;
    rs.forEach((r, j) => { const a = -90 + (j + 0.5) * step, hw = Math.min(3, step * 0.3);
      const poly = (r0, r1) => [P(cx, DY, r0, a - hw), P(cx, DY, r1, a - hw), P(cx, DY, r1, a + hw), P(cx, DY, r0, a + hw)].map(([x, y]) => `${f(x)} ${f(y)}`).join(' ');
      if (r.state === 'none') s += `<polygon points="${poly(DR0, DR0 + 5)}" fill="${C.tick}" opacity=".85"/>`;
      else if (r.state === 'skip') s += `<polygon points="${poly(DR0 + 0.5, DR1 - 0.5)}" stroke="${C.skip}" stroke-width="1"/>`;
      else if (r.state === 'ok') s += `<polygon points="${poly(DR0, DR1)}" fill="${C.ok}" opacity=".9"/>`;
      else s += `<polygon points="${poly(DR0, DR1 + 6)}" fill="${C[r.state]}" filter="url(#gl)"/>`; });
    s += `<text class="num" x="${f(cx)}" y="${DY - 6}" text-anchor="middle" font-size="26" font-weight="500" fill="#fff">${num(t.ok)}</text>`;
    s += `<text x="${f(cx)}" y="${DY + 20}" text-anchor="middle" font-size="12" letter-spacing="1.5" fill="${C.ink}">${esc(g.short)}</text>`;
    const bits = [t.stale ? `<tspan fill="${C.stale}">▲ 낡음 ${t.stale}</tspan>` : '', t.fail ? `<tspan fill="${C.fail}">◆ 실패 ${t.fail}</tspan>` : '', t.skip ? `<tspan fill="${C.skip}">○ ${t.skip}</tspan>` : ''].filter(Boolean).join('<tspan>  </tspan>');
    s += `<text x="${f(cx)}" y="${DY + 38}" text-anchor="middle" font-size="10.5" fill="${C.faint}">${bits || `경로 ${g.routes}`}</text>`;
  });
  s += `<path d="M${X0} ${DY - 78}H${X1}" stroke="${C.line}" stroke-opacity=".12"/>`;
  s += `<text x="${X0}" y="${DY - 86}" font-size="11" letter-spacing="2" fill="${C.dim}">묶음별 · 눈금 하나 = 선언한 경로 하나</text>`;

  const svg = `<svg class="hd-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" fill="none"><defs><filter id="gl" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="2.4" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>${s}</svg>`;
  const css = `
.fl{stroke-dasharray:4 56;animation:hd-flow2 2.6s linear infinite}
.el{display:grid;grid-template-columns:14px minmax(0,1fr) auto;column-gap:8px;align-items:center;height:23.4px;font-size:12px;border-bottom:1px solid rgba(73,191,255,.06);white-space:nowrap}
.el .n{overflow:hidden;text-overflow:ellipsis;color:${C.ink}} .el .q{font-size:10.5px;color:${C.faint}}
.el.hot{background:linear-gradient(90deg,rgba(255,92,114,.16),transparent)}
.tb{display:grid;grid-template-columns:1.1fr 1fr 1.25fr;gap:6px 10px;margin-bottom:20px}
.tb div{display:flex;flex-direction:column;border-left:1px solid rgba(73,191,255,.2);padding-left:9px;min-width:0}
.tb .k{font-size:10.5px;color:${C.dim};white-space:nowrap;display:flex;align-items:center;gap:5px}
.tb .v{font-size:24px;font-weight:500;line-height:1.08;color:#fff}
.tb .big{grid-row:1 / 3} .tb .big .v{font-size:46px;margin-top:8px}
`;
  const tot = (st, k, v, cls = '') => `<div class="${cls}"><span class="k">${gi(st, 3.6)}${k}</span><span class="v num" style="color:${v && (st === 'stale' || st === 'fail') ? C[st] : st === 'ok' ? C.ok : '#fff'}">${num(v)}</span></div>`;
  const list = edges.map((e) => `<div class="el${e.state === 'fail' ? ' hot' : ''}">${gi(e.state)}<span class="n"${e.state === 'none' ? ` style="color:${C.dim}"` : ''}>${esc(e.id)}</span><span class="q"${e.state === 'ok' ? '' : ` style="color:${C[e.state]}"`}>${esc(e.note)}</span></div>`).join('');
  const body = `${svg}${topBar()}
<div class="hd-pn" style="left:28px;top:84px;width:288px"><div class="hd-h">엣지<small><b>${edges.length}</b> 곳</small></div>${list}</div>
<div class="hd-pn" style="right:28px;top:84px;width:288px">
 <div class="hd-h">합계<small>연결 <b>${num(totals.links)}</b></small></div>
 <div class="tb">${tot('ok', '정상', totals.ok, 'big')}${tot('stale', '낡음', totals.stale)}${tot('fail', '실패', totals.fail)}${tot('skip', '판정 안 함', totals.skip)}${tot('none', '기록 없는 엣지', totals.noEdge)}</div>
 <div class="hd-h">확인이 필요한 연결<small><b>${totals.fail + totals.stale}</b></small></div>${attRows()}
 <div class="hd-h" style="margin-top:22px">최근 통신<small>새것이 위</small></div>${recRows(9)}
 <div class="hd-h" style="margin-top:22px">기호</div>${legend()}
</div>
<div class="spot" style="left:${X0}px;right:${W - X1}px;top:826px"><span class="spot-k">지금 비추는 연결</span><span class="spot-v">${gi('fail', 4)}</span><span class="spot-v" style="margin-left:-6px">Edge-Warsaw <span class="mono" style="opacity:.85">← ${esc(rname(R_FAIL))}</span></span><span class="spot-n">실패 · HTTP 504 · 12초 전</span></div>`;
  return page('방향 B — 지구(세계 지도)', W, H, css, body);
}

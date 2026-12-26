// 방향 A — 코어: MAIN 을 가운데 두고 경로 126개를 눈금 고리로, 엣지를 궤도에 둔다.
import { C, P, arc, f, esc, num, gsvg, gi, GROUPS, edges, totals, gtot, routes, R_FAIL, ST_LABEL, topBar, legend, attRows, recRows, page, rname } from './model.mjs';

export function buildA() {
  const W = 1600, H = 900, cx = 800, cy = 456;
  const RC = 88, RG = 130, RT0 = 144, RT1 = 170, RL = 186, RB = 214, RO = 308;
  const GAP = 5, USE = 360 - GAP * GROUPS.length, NR = routes.length;
  let a = GAP / 2; const sec = {};
  for (const g of GROUPS) { const span = USE * g.routes / NR; sec[g.id] = { a0: a, a1: a + span }; a += span + GAP; }
  const tickAt = new Map(); let s = '';
  // ── 바탕 장식(값이 아닌 것): 궤도 점선 · 위아래 각도 눈금
  s += `<circle cx="${cx}" cy="${cy}" r="${RO}" fill="none" stroke="${C.line}" stroke-opacity=".16" stroke-dasharray="1 7"/>`;
  s += `<circle cx="${cx}" cy="${cy}" r="${RB}" fill="none" stroke="${C.line}" stroke-opacity=".10"/>`;
  for (const [b0, b1] of [[-17, 17], [163, 197]]) {
    s += `<path d="${arc(cx, cy, RO + 34, b0, b1)}" fill="none" stroke="${C.line}" stroke-opacity=".4"/>`;
    for (let d = b0; d <= b1; d += 2) { const [x0, y0] = P(cx, cy, RO + 34, d), [x1, y1] = P(cx, cy, RO + (d % 10 === (b0 < 0 ? -7 + 10 : 3) % 10 ? 44 : 39), d); s += `<path d="M${f(x0)} ${f(y0)}L${f(x1)} ${f(y1)}" stroke="${C.line}" stroke-opacity=".35"/>`; }
  }
  // ── 경로 눈금 고리(126개 = 선언한 경로 하나씩)
  s += `<circle cx="${cx}" cy="${cy}" r="${(RT0 + RT1) / 2}" fill="none" stroke="${C.line}" stroke-opacity=".05" stroke-width="${RT1 - RT0}"/>`;
  for (const g of GROUPS) {
    const rs = routes.filter((r) => r.group === g.id), { a0, a1 } = sec[g.id], step = (a1 - a0) / rs.length;
    rs.forEach((r, j) => {
      const t = a0 + (j + 0.5) * step, hw = Math.min(0.78, step * 0.3); tickAt.set(r.id, t);
      const poly = (r0, r1) => [P(cx, cy, r0, t - hw), P(cx, cy, r1, t - hw), P(cx, cy, r1, t + hw), P(cx, cy, r0, t + hw)].map(([x, y]) => `${f(x)} ${f(y)}`).join(' ');
      if (r.state === 'none') s += `<polygon points="${poly(RT0, RT0 + 9)}" fill="${C.tick}" opacity=".8"/>`;
      else if (r.state === 'skip') s += `<polygon points="${poly(RT0 + 0.6, RT1 - 0.6)}" fill="none" stroke="${C.skip}" stroke-width="1.1"/>`;
      else if (r.state === 'ok') s += `<polygon points="${poly(RT0, RT1)}" fill="${C.ok}" opacity=".9"/>`;
      else s += `<polygon points="${poly(RT0, RT1 + 9)}" fill="${C[r.state]}" filter="url(#gl)"/>`;
    });
    // 묶음 호 + 굽은 이름
    // 묶음 호는 바탕(정상 색)만 — 문제는 그 경로의 자리에만 짧게 올린다(호 전체를 물들이면 123 중 1 이 전부처럼 보인다)
    s += `<path d="${arc(cx, cy, RG, a0, a1)}" fill="none" stroke="${C.ok}" stroke-width="3" stroke-opacity="${gtot[g.id].ok ? 0.5 : 0.15}"/>`;
    for (const r of rs) if (r.state === 'fail' || r.state === 'stale') { const t = tickAt.get(r.id); s += `<path d="${arc(cx, cy, RG, t - 2.6, t + 2.6)}" fill="none" stroke="${C[r.state]}" stroke-width="5" filter="url(#gl)"/>`; }
    const mid = (a0 + a1) / 2, top = Math.cos(mid * Math.PI / 180) >= 0;
    s += `<path id="ga-${g.id}" d="${top ? arc(cx, cy, RL, a0, a1) : arc(cx, cy, RL + 9, a1, a0)}" fill="none"/>`;
    s += `<text font-size="11" letter-spacing="2.5" fill="${C.dim}"><textPath href="#ga-${g.id}" startOffset="50%" text-anchor="middle">${esc(g.short)}</textPath></text>`;
  }
  // ── 엣지 궤도
  const half = Math.ceil(edges.length / 2), SPAN = 132, step = SPAN / (half - 1);
  let beams = '', nodes = '', spot = '';
  edges.forEach((e, i) => {
    const left = i < half, j = left ? i : i - half, ang = left ? 360 - (90 - SPAN / 2) - j * step : (90 - SPAN / 2) + j * step;
    const [nx, ny] = P(cx, cy, RO, ang), [bx, by] = P(cx, cy, RO - 10, ang), [ex, ey] = P(cx, cy, RB, ang);
    const d = `M${f(bx)} ${f(by)}L${f(ex)} ${f(ey)}`;
    if (e.state === 'ok') { beams += `<path d="${d}" stroke="${C.line}" stroke-opacity=".26"/><path class="fl" d="${d}" stroke="#bfeaff" stroke-width="1.4" style="animation-delay:-${((i * 37) % 16) / 10}s"/>`; }
    else if (e.state === 'stale') beams += `<path d="${d}" stroke="${C.stale}" stroke-width="1.3" stroke-opacity=".9"/>`;
    else if (e.state === 'fail') beams += `<path d="${d}" stroke="${C.fail}" stroke-width="1" stroke-opacity=".5"/>`;
    else if (e.state === 'skip') beams += `<path d="${d}" stroke="${C.skip}" stroke-opacity=".8" stroke-dasharray="1 4"/>`;
    else beams += `<path d="${d}" stroke="${C.none}" stroke-opacity=".55" stroke-dasharray="3 6"/>`;
    nodes += gsvg(e.state, nx, ny, 5);
    const col = e.state === 'ok' ? C.faint : C[e.state], nm = `<tspan fill="${e.state === 'none' ? C.dim : C.ink}" font-size="12.5">${esc(e.id)}</tspan>`, nt = `<tspan fill="${col}" font-size="10.5">${esc(e.note)}</tspan>`;
    nodes += left ? `<text x="${f(nx - 14)}" y="${f(ny + 4.2)}" text-anchor="end">${nt}<tspan> </tspan>${nm}</text>` : `<text x="${f(nx + 14)}" y="${f(ny + 4.2)}">${nm}<tspan> </tspan>${nt}</text>`;
    if (e.id === 'Edge-Warsaw') {
      const ta = tickAt.get(R_FAIL.id), [tx, ty] = P(cx, cy, RT1 + 12, ta), [qx, qy] = P(cx, cy, RB + 6, ang);
      spot = `<path d="M${f(bx)} ${f(by)}Q${f(qx)} ${f(qy)} ${f(tx)} ${f(ty)}" fill="none" stroke="${C.fail}" stroke-width="2" filter="url(#gl)"/><circle cx="${f(nx)}" cy="${f(ny)}" r="11" fill="none" stroke="${C.fail}" stroke-width="1" style="animation:hd-pulse 1.6s ease-in-out infinite"/>`;
    }
  });
  s += beams + spot + nodes;
  // ── 코어
  const need = totals.fail + totals.stale;
  s += `<circle cx="${cx}" cy="${cy}" r="${RC + 18}" fill="url(#core)"/><circle cx="${cx}" cy="${cy}" r="${RC}" fill="none" stroke="${C.line}" stroke-opacity=".55"/>`;
  s += `<g style="transform-origin:${cx}px ${cy}px;animation:hd-spin 9s linear infinite"><path d="${arc(cx, cy, RC - 8, 0, 80)}" fill="none" stroke="${C.line}" stroke-width="2.2" filter="url(#gl)"/><path d="${arc(cx, cy, RC - 8, 180, 215)}" fill="none" stroke="${C.line}" stroke-width="1.2" stroke-opacity=".6"/></g>`;
  s += `<circle cx="${cx}" cy="${cy}" r="${RC - 16}" fill="none" stroke="${C.line}" stroke-opacity=".18" stroke-dasharray="2 5"/>`;
  s += `<text x="${cx}" y="${cy - 34}" text-anchor="middle" font-size="11.5" letter-spacing="4" fill="${C.dim}">확인 필요</text>`;
  s += `<text class="num" x="${cx}" y="${cy + 22}" text-anchor="middle" font-size="76" font-weight="600" fill="#fff" filter="url(#gl)">${need}</text>`;
  s += `${gsvg('fail', cx - 47, cy + 43, 4)}<text x="${cx - 39}" y="${cy + 47}" font-size="11.5" fill="${C.fail}">실패 ${totals.fail}</text>${gsvg('stale', cx + 9, cy + 43, 4)}<text x="${cx + 17}" y="${cy + 47}" font-size="11.5" fill="${C.stale}">낡음 ${totals.stale}</text>`;

  const svg = `<svg class="hd-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" fill="none"><defs><filter id="gl" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="2.4" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
<radialGradient id="core"><stop offset="0" stop-color="#0f3554" stop-opacity=".9"/><stop offset=".7" stop-color="#082038" stop-opacity=".5"/><stop offset="1" stop-color="#082038" stop-opacity="0"/></radialGradient></defs>${s}</svg>`;
  const gRows = GROUPS.map((g) => { const t = gtot[g.id], n = t.ok + t.stale + t.fail + t.skip, w = (k) => (n ? Math.max(t[k] ? 3 : 0, Math.round(t[k] / n * 118)) : 0);
    return `<div class="gr"><span class="gr-n">${esc(g.short)}</span><span class="gr-b"><i style="width:${w('ok')}px;background:${C.ok}"></i><i style="width:${w('stale')}px;background:${C.stale}"></i><i style="width:${w('fail')}px;background:${C.fail}"></i><i class="hx" style="width:${w('skip')}px"></i></span><span class="gr-c num">${num(t.ok)}${t.stale ? `<em class="stale-c"> ▲${t.stale}</em>` : ''}${t.fail ? `<em class="fail-c"> ◆${t.fail}</em>` : ''}</span></div>`; }).join('');
  const css = `
.fl{stroke-dasharray:3 25;animation:hd-flow 1.6s linear infinite}
.sweep{position:absolute;left:${cx - RO}px;top:${cy - RO}px;width:${RO * 2}px;height:${RO * 2}px;border-radius:50%;background:conic-gradient(from -6deg,rgba(73,191,255,0),rgba(73,191,255,.14) 14%,rgba(73,191,255,0) 14.2%,rgba(73,191,255,0) 100%);
 -webkit-mask-image:radial-gradient(circle,transparent ${RB - 4}px,#000 ${RB}px);mask-image:radial-gradient(circle,transparent ${RB - 4}px,#000 ${RB}px);animation:hd-spin 16s linear infinite;pointer-events:none}
.gr{display:grid;grid-template-columns:62px 118px minmax(0,1fr);column-gap:10px;align-items:center;height:25px;font-size:12px}
.gr-n{color:${C.ink};white-space:nowrap}
.gr-b{display:flex;height:5px;background:rgba(73,191,255,.10);gap:1px}
.gr-b i{display:block;height:5px}
.gr-b .hx{background:repeating-linear-gradient(135deg,${C.skip} 0 1.5px,transparent 1.5px 4px)}
.gr-c{font-size:15px;font-weight:500;text-align:right;color:${C.ink};white-space:nowrap}
.gr-c em{font-style:normal;font-size:12px}
.tt{display:grid;grid-template-columns:1fr 1fr;gap:10px 14px;margin-bottom:22px}
.tt div{display:flex;flex-direction:column;border-left:1px solid rgba(73,191,255,.2);padding-left:10px}
.tt .k{font-size:11px;color:${C.dim};letter-spacing:.06em;display:flex;align-items:center;gap:6px}
.tt .v{font-size:30px;font-weight:500;line-height:1.05;color:#fff}
.tt .big{grid-column:1 / 3} .tt .big .v{font-size:46px;color:${C.ok}}
`;
  const tot = (st, k, v, cls = '') => `<div class="${cls}"><span class="k">${gi(st)}${k}</span><span class="v num"${st === 'stale' && v ? ` style="color:${C.stale}"` : st === 'fail' && v ? ` style="color:${C.fail}"` : ''}>${num(v)}</span></div>`;
  const body = `<div class="sweep"></div>${svg}${topBar()}
<div class="hd-pn" style="left:28px;top:92px;width:292px">
 <div class="hd-h">확인이 필요한 연결<small><b>${need}</b></small></div>${attRows()}
 <div class="hd-h" style="margin-top:26px">묶음별 연결<small>정상 · ▲ 낡음 · ◆ 실패</small></div>${gRows}
 <div class="hd-h" style="margin-top:26px">기호</div>${legend()}
 <div style="margin-top:12px;font-size:11px;color:${C.faint};line-height:1.6">고리의 눈금 하나 = 선언한 경로 하나(${routes.length}개).<br>궤도의 점 하나 = 엣지 한 곳. 흐르는 빛 = 정상 통신.</div>
</div>
<div class="hd-pn" style="right:28px;top:92px;width:292px">
 <div class="hd-h">합계<small>연결 <b>${num(totals.links)}</b></small></div>
 <div class="tt">${tot('ok', '정상', totals.ok, 'big')}${tot('stale', '낡음', totals.stale)}${tot('fail', '실패', totals.fail)}${tot('skip', '판정 안 함', totals.skip)}${tot('none', '기록 없는 엣지', totals.noEdge)}</div>
 <div class="hd-h">최근 통신<small>새것이 위</small></div>${recRows(14)}
</div>
<div class="spot" style="left:472px;right:472px;top:826px"><span class="spot-k">지금 비추는 연결</span><span class="spot-v">${gi('fail', 4)}</span><span class="spot-v" style="margin-left:-6px">Edge-Warsaw <span class="mono" style="opacity:.85">← ${esc(rname(R_FAIL))}</span></span><span class="spot-n">실패 · HTTP 504 · 12초 전</span></div>`;
  return page('방향 A — 코어(동심 고리)', W, H, css, body);
}

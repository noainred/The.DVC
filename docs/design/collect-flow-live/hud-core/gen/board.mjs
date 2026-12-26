// 관제판(코어) — 무대(고리 · 궤도) + 왼쪽 · 오른쪽 칸 + 비추는 연결 줄. 상태는 모델(data.mjs)이 정한다.
import { C, P, arc, f, esc, num, gsvg, gi, ico, MARK, ST_LABEL, legend, page } from './kit.mjs';
import { GROUPS, rname } from './data.mjs';

export const SW = 976, SH = 744, CX = 488, CY = 372;
const RC = 88, RG = 130, RT0 = 144, RT1 = 170, RL = 186, RB = 214, RO = 300;

/** 궤도 배치 — 한쪽 n 곳. ① 등각(±66°) ② 세로 등간격(±66°) ③ 부채를 ±78° 로 넓힌 세로 등간격 ④ 그래도 좁으면 이름을 문제 · 비추는 엣지에만. */
export function orbitPlan(n) {
  const rad = Math.PI / 180;
  const even = (half) => { const yT = -RO * Math.cos((90 - half) * rad), pitch = n > 1 ? (-2 * yT) / (n - 1) : 99; return { pitch, at: (j) => Math.acos(Math.max(-1, Math.min(1, -(yT + j * pitch) / RO))) / rad }; };
  if (n <= 1) return { mode: 'angle', half: 66, pitch: 99, at: () => 90, names: 'all' };
  const stepA = 132 / (n - 1), dyMin = RO * stepA * rad * Math.sin(24 * rad);
  if (dyMin >= 17) return { mode: 'angle', half: 66, pitch: dyMin, at: (j) => 24 + j * stepA, names: 'all' };
  const e1 = even(66); if (e1.pitch >= 15.5) return { mode: 'even', half: 66, ...e1, names: 'all' };
  const e2 = even(78); return { mode: 'wide', half: 78, ...e2, names: e2.pitch >= 14.5 ? 'all' : 'bad' };
}

export function renderStage(m, { labels = true, deco = true, sweep = true, tscale = 1 } = {}) {
  const cx = CX, cy = CY; let s = ''; const tickAt = new Map(); const routes = m.routes;
  const GAP = 5, USE = 360 - GAP * GROUPS.length, NR = routes.length; let a = GAP / 2; const sec = {};
  for (const g of GROUPS) { const span = USE * g.routes / NR; sec[g.id] = { a0: a, a1: a + span }; a += span + GAP; }
  // 바탕 장식(값이 아닌 것)
  s += `<circle cx="${cx}" cy="${cy}" r="${RO}" fill="none" stroke="${C.line}" stroke-opacity=".16" stroke-dasharray="1 7"/><circle cx="${cx}" cy="${cy}" r="${RB}" fill="none" stroke="${C.line}" stroke-opacity=".10"/>`;
  const E = m.edges, nL = Math.ceil(E.length / 2), nR = E.length - nL, planL = orbitPlan(nL), planR = orbitPlan(nR);
  const wide = planL.mode === 'wide' || planR.mode === 'wide';
  if (deco && !wide) for (const [b0, b1] of [[-17, 17], [163, 197]]) {
    s += `<path d="${arc(cx, cy, RO + 34, b0, b1)}" fill="none" stroke="${C.line}" stroke-opacity=".4"/>`;
    for (let d = b0; d <= b1; d += 2) { const [x0, y0] = P(cx, cy, RO + 34, d), [x1, y1] = P(cx, cy, RO + ((d - b0) % 10 === 0 ? 44 : 39), d); s += `<path d="M${f(x0)} ${f(y0)}L${f(x1)} ${f(y1)}" stroke="${C.line}" stroke-opacity=".35"/>`; }
  }
  // 경로 눈금 고리 — 눈금 하나 = 선언한 경로 하나. 몸통 = 정상 연결이 있음, 위에 얹은 색 = 그 경로의 실패 · 낡음(엣지 수에 비례).
  s += `<circle cx="${cx}" cy="${cy}" r="${(RT0 + RT1) / 2}" fill="none" stroke="${C.line}" stroke-opacity=".05" stroke-width="${RT1 - RT0}"/>`;
  for (const g of GROUPS) {
    const rs = routes.filter((r) => r.group === g.id), { a0, a1 } = sec[g.id], step = (a1 - a0) / rs.length;
    rs.forEach((r, j) => {
      const t = a0 + (j + 0.5) * step, hw = Math.min(0.78, step * 0.3); tickAt.set(r.id, t);
      const poly = (r0, r1) => [P(cx, cy, r0, t - hw), P(cx, cy, r1, t - hw), P(cx, cy, r1, t + hw), P(cx, cy, r0, t + hw)].map(([x, y]) => `${f(x)} ${f(y)}`).join(' ');
      if (!r.n) { s += `<polygon points="${poly(RT0, RT0 + 9)}" fill="${C.tick}" opacity=".8"/>`; return; }
      if (!r.ok && !r.stale && !r.fail) { s += `<polygon points="${poly(RT0 + 0.6, RT1 - 0.6)}" fill="none" stroke="${C.skip}" stroke-width="1.1"/>`; return; }
      if (!r.ok) { s += `<polygon points="${poly(RT0, RT1 + 10)}" fill="${C[r.fail ? 'fail' : 'stale']}" filter="url(#gl)"/>`; return; }
      s += `<polygon points="${poly(RT0, RT1)}" fill="${C.ok}" opacity=".9"/>`; let top = RT1 + 1.5;
      for (const k of ['fail', 'stale']) if (r[k]) { const h = 4 + 8 * r[k] / r.n; s += `<polygon points="${poly(top, top + h)}" fill="${C[k]}" filter="url(#gl)"/>`; top += h + 1; }
    });
    const gt = m.gtot[g.id];
    s += `<path d="${arc(cx, cy, RG, a0, a1)}" fill="none" stroke="${C.ok}" stroke-width="3" stroke-opacity="${gt.ok ? 0.5 : 0.15}"/>`;
    for (const r of rs) if (r.fail || r.stale) { const t = tickAt.get(r.id); s += `<path d="${arc(cx, cy, RG, t - 2.6, t + 2.6)}" fill="none" stroke="${C[r.fail ? 'fail' : 'stale']}" stroke-width="5" filter="url(#gl)"/>`; }
    const mid = (a0 + a1) / 2, top = Math.cos(mid * Math.PI / 180) >= 0;
    s += `<path id="ga-${g.id}" d="${top ? arc(cx, cy, RL + (tscale > 1 ? 3 : 0), a0, a1) : arc(cx, cy, RL + 9 * tscale + (tscale > 1 ? 3 : 0), a1, a0)}" fill="none"/><text font-size="${f(11 * tscale)}" letter-spacing="${tscale > 1 ? 0.5 : 2.5}" fill="${C.dim}"><textPath href="#ga-${g.id}" startOffset="50%" text-anchor="middle">${esc(g.short)}</textPath></text>`;
  }
  // 엣지 궤도 — 점 하나 = 엣지 한 곳, 선 위의 칸 여섯 = 묶음(안쪽부터)
  const pitch = Math.min(planL.pitch, planR.pitch), namesMode = planL.names === 'bad' || planR.names === 'bad' ? 'bad' : 'all';
  const fs = pitch >= 20 ? [12.5, 10.5] : pitch >= 15.5 ? [11.5, 10] : [11, 10]; const dense = pitch < 20; const ps = dense ? 3.6 : 4.6, pgap = dense ? 5.6 : 7;
  let beams = '', nodes = '', spot = '', run = '', lab = ''; let shown = 0, spotAng = null;
  E.forEach((e, i) => {
    const left = i < nL, j = left ? i : i - nL, ar = (left ? planL : planR).at(j), ang = left ? 360 - ar : ar;
    const [nx, ny] = P(cx, cy, RO, ang), [bx, by] = P(cx, cy, RO - 10, ang), [ex, ey] = P(cx, cy, RB, ang), [mx, my] = P(cx, cy, RO - 18 - 5 * pgap - 6, ang);
    const d = `M${f(mx)} ${f(my)}L${f(ex)} ${f(ey)}`, whole = `M${f(bx)} ${f(by)}L${f(ex)} ${f(ey)}`;
    beams += `<path d="${whole}" stroke="${C.line}" stroke-opacity=".10"/>`;
    if (e.state === 'ok') beams += `<path d="${d}" stroke="${C.line}" stroke-opacity=".26"/><path class="fl" d="${d}" stroke="#bfeaff" stroke-width="1.4" style="animation-delay:-${((i * 37) % 16) / 10}s"/>`;
    else if (e.state === 'stale') beams += `<path d="${d}" stroke="${C.stale}" stroke-width="1.3" stroke-opacity=".9"/>`;
    else if (e.state === 'fail') beams += `<path d="${d}" stroke="${C.fail}" stroke-width="1.2" stroke-opacity=".7"/>`;
    else if (e.state === 'skip') beams += `<path d="${d}" stroke="${C.skip}" stroke-opacity=".8" stroke-dasharray="1 4"/>`;
    else beams += `<path d="${d}" stroke="${C.none}" stroke-opacity=".55" stroke-dasharray="3 6"/>`;
    GROUPS.forEach((g, k) => { const st = e.g[g.id].state, [px, py] = P(cx, cy, RO - 18 - (5 - k) * pgap, ang);
      if (st === 'ok') beams += `<rect x="${f(px - ps / 2)}" y="${f(py - ps / 2)}" width="${ps}" height="${ps}" fill="${C.ok}" fill-opacity=".55" transform="rotate(${f(ang)} ${f(px)} ${f(py)})"/>`;
      else if (st === 'skip') beams += `<rect x="${f(px - ps / 2 + 0.5)}" y="${f(py - ps / 2 + 0.5)}" width="${ps - 1}" height="${ps - 1}" fill="none" stroke="${C.skip}" stroke-width="1" transform="rotate(${f(ang)} ${f(px)} ${f(py)})"/>`;
      else if (st === 'none') beams += `<circle cx="${f(px)}" cy="${f(py)}" r="1" fill="${C.tick}"/>`;
      else beams += gsvg(st, px, py, dense ? 3 : 3.4); });
    nodes += `<g><title>${esc(e.id)} · ${esc(e.note)}</title><circle cx="${f(nx)}" cy="${f(ny)}" r="9" fill="transparent"/>${gsvg(e.state, nx, ny, dense ? 4 : 5)}</g>`;
    const isSpot = m.spot && m.spot.edge === e.id, isBad = e.fail || e.stale;
    if (labels && (namesMode === 'all' || isBad || isSpot)) {
      shown += 1; const col = e.state === 'ok' ? C.faint : C[e.state];
      const tags = e.tags.map(([t, full]) => `<span class="el-t" title="${esc(full)}">${esc(t)}</span>`).join('');
      const nm = `<span class="el-n" style="color:${e.state === 'none' ? C.dim : C.ink}" title="${esc(e.id)}">${esc(e.id)}</span>`, nt = pitch < 15.5 && e.state === 'ok' ? '' : `<span class="el-s" style="color:${col}">${esc(e.note)}</span>`;
      const mw = Math.max(60, Math.floor(left ? nx - 13 - 6 : SW - 6 - (nx + 13)));
      lab += left ? `<div class="el l" style="right:${f(SW - (nx - 13))}px;top:${f(ny - 9)}px;max-width:${mw}px;font-size:${fs[0]}px">${nt}${tags}${nm}</div>`
        : `<div class="el r" style="left:${f(nx + 13)}px;top:${f(ny - 9)}px;max-width:${mw}px;font-size:${fs[0]}px">${nm}${tags}${nt}</div>`;
    }
    if (isSpot) {
      spotAng = ang; const col = m.spot.st === 'ok' ? '#bfeaff' : C[m.spot.st]; let pd = whole;
      if (m.spot.rid) { // 엣지 → 고리(RB)를 따라 → 그 경로의 눈금. 가운데를 가로지르지 않는다.
        const ta = tickAt.get(m.spot.rid), dd = ((ta - ang + 540) % 360) - 180, [r1x, r1y] = P(cx, cy, RB, ang + dd), [tx, ty] = P(cx, cy, RT1 + 13, ta);
        pd = `M${f(bx)} ${f(by)}L${f(ex)} ${f(ey)}A${RB} ${RB} 0 0 ${dd > 0 ? 1 : 0} ${f(r1x)} ${f(r1y)}L${f(tx)} ${f(ty)}`;
      }
      spot = `<path d="${pd}" fill="none" stroke="${col}" stroke-width="2" stroke-linejoin="round" filter="url(#gl)"/><circle cx="${f(nx)}" cy="${f(ny)}" r="11" fill="none" stroke="${col}" stroke-width="1" style="animation:hd-pulse 1.6s ease-in-out infinite"/>`;
      if (m.spot.st === 'ok') run = `<div class="run" style="offset-path:path('${pd}')"></div>`;
    }
  });
  s += beams + spot + nodes;
  // 코어
  const t = m.totals, need = m.need;
  s += `<circle cx="${cx}" cy="${cy}" r="${RC + 18}" fill="url(#core)"/><circle cx="${cx}" cy="${cy}" r="${RC}" fill="none" stroke="${C.line}" stroke-opacity=".55"/>`;
  s += `<g style="transform-origin:${cx}px ${cy}px;animation:hd-spin 9s linear infinite"><path d="${arc(cx, cy, RC - 8, 0, 80)}" fill="none" stroke="${C.line}" stroke-width="2.2" filter="url(#gl)"/><path d="${arc(cx, cy, RC - 8, 180, 215)}" fill="none" stroke="${C.line}" stroke-width="1.2" stroke-opacity=".6"/></g>`;
  s += `<circle cx="${cx}" cy="${cy}" r="${RC - 16}" fill="none" stroke="${C.line}" stroke-opacity=".18" stroke-dasharray="2 5"/>`;
  const big = tscale > 1;
  s += `<text x="${cx}" y="${cy - (big ? 36 : 34)}" text-anchor="middle" font-size="${f(11.5 * tscale)}" letter-spacing="${big ? 2 : 4}" fill="${C.dim}">확인 필요</text>`;
  if (!t.judged) s += `<text class="num" x="${cx}" y="${cy + (big ? 32 : 20)}" text-anchor="middle" font-size="64" font-weight="500" fill="${C.dim}">—</text>${big ? '' : `<text x="${cx}" y="${cy + 47}" text-anchor="middle" font-size="11" fill="${C.dim}">판정한 연결 없음</text>`}`;
  else {
    s += `<text class="num" x="${cx}" y="${cy + (big ? 34 : 22)}" text-anchor="middle" font-size="${need > 99 ? 62 : 76}" font-weight="600" fill="${need ? '#fff' : '#bfe6f5'}" ${need ? 'filter="url(#gl)"' : ''} ${m.lost ? 'opacity=".6"' : ''}>${num(need)}</text>`;
    if (big) { /* 좁은 판: 나눔은 아래 합계가 보여 준다 */ } else if (need) { const parts = [['fail', t.fail], ['stale', t.stale]].filter((q) => q[1]); const w = parts.reduce((acc, q) => acc + 44 + String(q[1]).length * 7, 0) + (parts.length - 1) * 10; let x = cx - w / 2;
      for (const [k, v] of parts) { s += `${gsvg(k, x + 5, cy + 43, 4)}<text x="${f(x + 13)}" y="${cy + 47}" font-size="11.5" fill="${C[k]}">${ST_LABEL[k]} ${num(v)}</text>`; x += 44 + String(v).length * 7 + 10; } }
    else s += `<text x="${cx}" y="${cy + 41}" text-anchor="middle" font-size="11" fill="${C.dim}">판정한 연결 ${num(t.judged)}</text><text x="${cx}" y="${cy + 56}" text-anchor="middle" font-size="11" fill="${C.ok}">모두 정상</text>`;
  }
  const svg = `<svg class="hd-svg" width="${SW}" height="${SH}" viewBox="0 0 ${SW} ${SH}" fill="none" role="img" aria-label="수집 흐름 — 가운데 MAIN, 고리의 눈금은 선언한 경로, 바깥 점은 엣지"><defs><filter id="gl" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="2.4" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
<radialGradient id="core"><stop offset="0" stop-color="#0f3554" stop-opacity=".9"/><stop offset=".7" stop-color="#082038" stop-opacity=".5"/><stop offset="1" stop-color="#082038" stop-opacity="0"/></radialGradient></defs>${s}</svg>`;
  // 쓸고 가는 빛 — 멈춰 있을 때(움직임 줄이기)는 밝은 끝이 지금 비추는 엣지에 놓인다
  const sw = sweep ? `<div class="sweep" style="left:${cx - RO}px;top:${cy - RO}px;background:conic-gradient(from ${f((spotAng == null ? 44 : spotAng) - 50.4)}deg,rgba(73,191,255,0),rgba(73,191,255,.14) 14%,rgba(73,191,255,0) 14.2%,rgba(73,191,255,0) 100%)"></div>` : '';
  return { html: `${sw}${svg}${run}${lab}`, shown, total: E.length, namesMode, pitch, plan: planL.mode };
}

export const STAGE_CSS = `
.stage{position:absolute;width:${SW}px;height:${SH}px}
.fl{stroke-dasharray:3 25;animation:hd-flow 1.6s linear infinite}
.sweep{position:absolute;width:${RO * 2}px;height:${RO * 2}px;border-radius:50%;
 -webkit-mask-image:radial-gradient(circle,transparent ${RB - 4}px,#000 ${RB}px);mask-image:radial-gradient(circle,transparent ${RB - 4}px,#000 ${RB}px);animation:hd-spin 16s linear infinite;pointer-events:none}
.run{position:absolute;left:0;top:0;width:7px;height:7px;margin:-3.5px;border-radius:50%;background:#fff;box-shadow:0 0 10px 3px rgba(191,234,255,.9);offset-distance:58%;animation:hd-run 1.15s linear infinite}
.el{position:absolute;display:flex;align-items:baseline;gap:6px;height:18px;line-height:18px;white-space:nowrap;min-width:0}
.el.l{justify-content:flex-end}
.el-n{min-width:0;overflow:hidden;text-overflow:ellipsis}
.el-s{flex:none;font-size:10.5px}
.el-t{flex:none;font-size:10.5px;line-height:13px;padding:0 4px;border:1px solid rgba(154,171,196,.5);border-radius:2px;color:${C.skip};align-self:center}
`;
export const PANEL_CSS = `
.at{display:flex;gap:9px;padding:7px 6px 8px 0;border-bottom:1px solid rgba(73,191,255,.08);border-left:2px solid transparent;padding-left:6px;margin-left:-8px}
.at.on{border-left-color:${C.line};background:linear-gradient(90deg,rgba(73,191,255,.12),rgba(73,191,255,0))}
.at .gi{margin-top:3px}
.at-b{min-width:0;flex:1}
.at-1{display:flex;align-items:baseline;gap:8px;font-size:13px;color:#eef9ff}
.at-1 b{font-weight:500;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.at-1 span{font-size:11px;margin-left:auto;white-space:nowrap}
.at-2{font-size:11px;color:${C.ink};opacity:.86;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.at-3{font-size:11px;color:${C.dim}}
.at-pin{font-size:10.5px;color:${C.line};border:1px solid rgba(73,191,255,.5);border-radius:2px;padding:0 4px;margin-left:0!important}
.ft{font-size:11px;color:${C.dim};line-height:1.55;margin-top:7px}
.ft p{margin:0 0 3px}
.empty{font-size:12px;color:${C.dim};line-height:1.6;padding:6px 0 4px}
.gr{display:grid;grid-template-columns:50px minmax(0,1fr) 46px 74px;column-gap:8px;align-items:center;height:25px;font-size:12px}
.gr.h{height:18px;font-size:10.5px;color:${C.faint};letter-spacing:.02em}
.gr-n{color:${C.ink};white-space:nowrap}
.gr-b{display:flex;height:5px;background:rgba(73,191,255,.10);gap:1px}
.gr-b i{display:block;height:5px}
.gr-b .hx{background:repeating-linear-gradient(135deg,${C.skip} 0 1.5px,transparent 1.5px 4px)}
.gr-r{font-size:12.5px;color:${C.dim};text-align:right;white-space:nowrap}
.gr-c{font-size:15px;font-weight:500;text-align:right;color:${C.ink};white-space:nowrap}
.gr-c em{font-style:normal;font-size:12px}
.tt{display:grid;grid-template-columns:1fr 1fr;gap:9px 14px;margin-bottom:20px}
.tt div{display:flex;flex-direction:column;border-left:1px solid rgba(73,191,255,.2);padding-left:10px}
.tt .k{font-size:11px;color:${C.dim};letter-spacing:.06em;display:flex;align-items:center;gap:6px}
.tt .v{font-size:30px;font-weight:500;line-height:1.05;color:#fff}
.tt .big{grid-column:1 / 3} .tt .big .v{font-size:46px;color:${C.ok}}
.sn{display:grid;grid-template-columns:1fr 1fr;gap:3px 14px;margin:8px 0 20px;font-size:11px;color:${C.dim}}
.sn span{display:flex;justify-content:space-between;gap:8px;white-space:nowrap}
.sn b{font-family:"Rajdhani";font-size:14px;font-weight:600;color:${C.ink}}
.sb{display:flex;height:4px;gap:2px}
.sb i{display:block;height:4px;background:${C.line}}
.rc{display:grid;grid-template-columns:12px 52px minmax(0,1fr) auto;column-gap:6px;align-items:center;height:22px;font-size:11px;white-space:nowrap;border-left:2px solid transparent;padding-left:6px;margin-left:-8px}
.rc.on{border-left-color:${C.line};background:linear-gradient(90deg,rgba(73,191,255,.12),rgba(73,191,255,0))}
.rc .t{color:${C.faint};font-size:10.5px}
.rc .e{color:${C.ink};overflow:hidden;text-overflow:ellipsis}
.rc .p{color:${C.dim};font-size:10.5px;overflow:hidden;text-overflow:ellipsis;text-align:right;max-width:98px}
.rc.bad .e,.rc.bad .p{color:${C.fail}}
.spot{display:flex;align-items:center;gap:12px;padding:0 14px;height:38px;border:1px solid rgba(73,191,255,.45);border-radius:2px;background:linear-gradient(90deg,rgba(73,191,255,.12),rgba(73,191,255,.03));min-width:0}
.spot.fail{border-color:rgba(255,92,114,.45);background:linear-gradient(90deg,rgba(255,92,114,.12),rgba(255,92,114,.03))}
.spot.stale{border-color:rgba(255,180,84,.45);background:linear-gradient(90deg,rgba(255,180,84,.12),rgba(255,180,84,.03))}
.spot-k{font-size:10.5px;letter-spacing:.16em;color:${C.dim};white-space:nowrap}
.spot-v{font-size:13px;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;display:flex;align-items:center;gap:7px}
.spot-v .mono{font-size:12px;opacity:.85;overflow:hidden;text-overflow:ellipsis}
.spot-n{font-size:11.5px;white-space:nowrap;margin-left:auto}
.spot.stk{display:block;height:auto;padding:9px 12px 10px}
.spot.stk .spot-k{display:flex;margin-bottom:5px}
.spot.stk .spot-n{margin:3px 0 0;white-space:normal}
.spot-c{font-size:11px;color:${C.faint};text-align:center;margin-top:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
`;

export function topBar(m, { compact = false } = {}) {
  const sub = `엣지<b>${m.registered}</b>곳${m.extraNames ? ` + 등록부 밖 이름<b>${m.extraNames}</b>` : ''} · 선언한 경로<b>${m.routes.length}</b>개 · 기록 시작 ${m.sinceText}`;
  const mid = m.auto === 'on' ? `<button type="button" class="hd-btn on" aria-pressed="true">${ico.pause}자동 넘김</button>` : m.auto === 'paused' ? `<button type="button" class="hd-btn" aria-pressed="false">${ico.play}재생</button>` : `<button type="button" class="hd-btn" disabled>자동 넘김 꺼짐</button>`;
  const nav = m.nav ? '' : ' disabled';
  const btns = `<div class="hd-btns"><button type="button" class="hd-btn" aria-label="이전 연결"${nav}>${ico.prev}</button>${mid}<button type="button" class="hd-btn" aria-label="다음 연결"${nav}>${ico.next}</button><button type="button" class="hd-btn">${ico.close}닫기</button></div>`;
  const clock = `<div class="hd-clock${m.lost ? ' lost' : ''}">조회<b>${m.CLOCK}</b>${m.agoText}</div>`;
  if (compact) return { sub, btns, clock };
  return `<div class="hd-top">${MARK}<div class="hd-ttl">수집 흐름 관제</div><div class="hd-sub">${sub}</div><div class="hd-sp"></div>${clock}${btns}</div>`;
}

export function leftPanel(m, { rows: nrow = 3 } = {}) {
  const rows = m.attention.slice(0, nrow).map((a) => { const on = m.spot && m.spot.edge === a.edge && (a.grouped ? !m.spot.rid : m.spot.rid === a.link.route);
    return `<div class="at${on ? ' on' : ''}">${gi(a.st, 5)}<div class="at-b"><div class="at-1"><b>${esc(a.edge)}</b>${on && m.spot.pinned ? '<span class="at-pin">고정</span>' : ''}<span class="${a.st}-c">${a.grouped ? esc(a.head) : ST_LABEL[a.st]}</span></div>${a.grouped ? `<div class="at-2">${esc(a.l1)}</div><div class="at-3">${esc(a.l2)}</div>` : `<div class="at-2 mono">${esc(rname(a.r))}</div><div class="at-3">${esc(a.l1)} · ${esc(a.l2)}</div>`}</div></div>`; }).join('');
  const ft = []; const more = m.attention.length - nrow; if (more > 0) ft.push(`외 ${more}건`);
  if (m.totals.skip) ft.push(`판정 안 함 ${num(m.totals.skip)}개 — 정상에도 낡음에도 넣지 않습니다(요청할 때만 오거나 지금은 정기가 아닌 경로).`);
  if (m.unauth) ft.push(`인증 실패 묶음 ${num(m.unauth.count)}건 · 마지막 ${m.unauth.last} — 토큰 점검에서 대조하세요.`);
  if (m.claimed) ft.push(`이름을 확인하지 못해 판정에서 뺀 연결 ${m.claimed.n}개(실패 ${m.claimed.fail}).`);
  if (m.shared) ft.push(`주소를 함께 쓰는 엣지 ${m.shared.edges}곳의 중앙 호출 ${m.shared.calls}회는 어느 엣지 것인지 몰라 넣지 않았습니다.`);
  if (m.orphan) ft.push(`라우터에 없는 경로의 기록 ${m.orphan}개 · 경로나 시각을 모르는 거부 ${m.rejects}건.`);
  const empty = m.attention.length ? '' : `<div class="empty">${m.note ? `실패 · 낡음으로 판정된 연결이 없습니다. ${esc(m.note)}` : m.totals.links ? '실패 · 낡음으로 판정된 연결이 없습니다.' : '연결 기록이 없습니다.'}</div>`;
  const gRows = GROUPS.map((g) => { const t = m.gtot[g.id], n = t.ok + t.stale + t.fail + t.skip, w = (k) => (n ? `${Math.max(t[k] ? 3 : 0, t[k] / n * 100)}%` : '0');
    return `<div class="gr"><span class="gr-n">${esc(g.short)}</span><span class="gr-b"><i style="width:${w('ok')};background:${C.ok}"></i><i style="width:${w('stale')};background:${C.stale}"></i><i style="width:${w('fail')};background:${C.fail}"></i><i class="hx" style="width:${w('skip')}"></i></span><span class="gr-r num">${t.used} / ${g.routes}</span><span class="gr-c num">${num(t.ok)}${t.stale ? `<em class="stale-c"> ▲${t.stale}</em>` : ''}${t.fail ? `<em class="fail-c"> ◆${t.fail}</em>` : ''}</span></div>`; }).join('');
  return `<div class="hd-h">확인이 필요한 연결<small><b>${m.totals.judged ? num(m.need) : '—'}</b></small></div>${rows}${empty}${ft.length ? `<div class="ft">${ft.map((x) => `<p>${esc(x)}</p>`).join('')}</div>` : ''}
 <div class="hd-h" style="margin-top:22px">묶음별 연결</div><div class="gr h"><span>묶음</span><span>연결 상태</span><span style="text-align:right">쓰는 경로</span><span style="text-align:right">정상</span></div>${gRows}
 <div class="hd-h" style="margin-top:22px">기호</div>${legend()}
 <div style="margin-top:10px;font-size:11px;color:${C.faint};line-height:1.6">고리의 눈금 하나 = 선언한 경로 하나(${m.routes.length}개) · 눈금 위에 얹은 색 = 그 경로의 실패 · 낡음.<br>궤도의 점 하나 = 엣지 한 곳 · 선 위의 칸 여섯 = 묶음(안쪽부터 ${GROUPS.map((g) => g.short).join(' · ')}).<br>흐르는 빛 = 정상 통신.</div>`;
}

export function rightPanel(m, { rows = 10 } = {}) {
  const t = m.totals, tot = (st, k, v, cls = '') => `<div class="${cls}"><span class="k">${gi(st)}${k}</span><span class="v num"${st === 'stale' && v ? ` style="color:${C.stale}"` : st === 'fail' && v ? ` style="color:${C.fail}"` : ''}>${num(v)}</span></div>`;
  const sn = m.seen, sw = (k) => (sn.total ? `${Math.max(1, sn[k] / sn.total * 100)}%` : '0');
  const rec = m.recent.slice(0, rows).map((q) => { const on = m.spot && m.spot.edge === q.edge && m.spot.rid === q.rid; return `<div class="rc${q.st === 'fail' ? ' bad' : ''}${on ? ' on' : ''}">${gi(q.st, 3.6)}<span class="t mono">${q.at}</span><span class="e">${esc(q.edge)}</span><span class="p mono" title="${esc(q.route)}">${esc(q.path)}</span></div>`; }).join('');
  return `<div class="hd-h">합계<small>연결 <b>${num(t.links)}</b></small></div>
 <div class="tt">${tot('ok', '정상', t.ok, 'big')}${tot('stale', '낡음', t.stale)}${tot('fail', '실패', t.fail)}${tot('skip', '판정 안 함', t.skip)}${tot('none', '기록 없는 엣지', m.regUnread ? null : t.noEdge)}</div>
 <div class="hd-h">관측한 요청<small>성공 + 실패 <b>${num(sn.total)}</b></small></div>
 <div class="sb"><i style="width:${sw('up')}"></i><i style="width:${sw('down')};opacity:.7"></i><i style="width:${sw('job')};opacity:.45"></i><i style="width:${sw('central')};opacity:.28"></i></div>
 <div class="sn"><span>자료 올림 · 회신<b>${num(sn.up)}</b></span><span>설정 · 자료 가져감<b>${num(sn.down)}</b></span><span>작업 인출<b>${num(sn.job)}</b></span><span>중앙 → 엣지<b>${num(sn.central)}</b></span></div>
 <div class="hd-h">최근 통신<small>새것이 위</small></div>${rec || '<div class="empty">최근 통신이 없습니다.</div>'}
 ${m.recent.length ? `<div class="ft"><p>최신 ${Math.min(rows, m.recent.length)} / ${num(m.totals.links - m.jobLinks)}개 연결 · 작업 인출 연결 ${num(m.jobLinks)}개는 뺐습니다.</p></div>` : ''}`;
}

export function spotStrip(m, { stack = false } = {}) {
  if (!m.spot) return `<div class="spot${stack ? ' stk' : ''}"><span class="spot-k">지금 비추는 연결</span><span class="spot-v" style="color:${C.dim}">비출 연결이 없습니다</span></div><div class="spot-c">기록이 생기면 확인이 필요한 연결과 최근 통신을 차례로 비춥니다</div>`;
  const r = m.spot.rid ? m.RT.get(m.spot.rid) : null, st = m.spot.st, arrow = r && (r.kind === 'push' || r.kind === 'reply') ? '→' : '←';
  const cap = m.auto === 'off' ? '자동 넘김이 꺼져 있습니다 — 이전 · 다음 단추로 직전 값을 봅니다' : m.spot.pinned ? '이 연결에 고정했습니다 — 같은 줄을 다시 누르거나 재생 · 이전 · 다음을 누르면 풀립니다' : `확인이 필요한 연결 ${m.queue.a} + 최근 통신 ${m.queue.b} 을 차례로 비춥니다`;
  const what = r ? `<span class="mono">${arrow} ${esc(rname(r))}</span>` : '';
  const k = `<span class="num" style="font-size:13px;color:${C.ink}">${m.spot.k} / ${m.queue.n}</span>`;
  if (stack) return `<div class="spot stk ${st === 'ok' ? '' : st}"><div class="spot-k">지금 비추는 연결<span style="margin-left:auto;letter-spacing:0">${k}</span></div><div class="spot-v">${gi(st, 4)}<span>${esc(m.spot.edge)}</span></div>${what ? `<div class="spot-v" style="font-size:12px">${what}</div>` : ''}<div class="spot-n ${st === 'ok' ? '' : st + '-c'}" ${st === 'ok' ? `style="color:${C.dim}"` : ''}>${esc(m.spot.text)}</div></div><div class="spot-c" style="white-space:normal">${cap}</div>`;
  return `<div class="spot ${st === 'ok' ? '' : st}"><span class="spot-k">지금 비추는 연결</span><span class="spot-v">${gi(st, 4)}<span>${esc(m.spot.edge)}</span>${what}</span><span class="spot-n ${st === 'ok' ? '' : st + '-c'}" ${st === 'ok' ? `style="color:${C.dim}"` : ''}>${esc(m.spot.text)}</span></div>
<div class="spot-c">${k} · ${cap}</div>`;
}

/** 넓은 판 — 논리 크기 1600×900 */
export function buildWide(m, title, { scale = 1 } = {}) {
  const st = renderStage(m), nb = m.bands.length, pt = 74 + 26 * Math.max(1, nb);
  const bands = m.bands.map((b, i) => `<div class="band" style="position:absolute;left:28px;right:28px;top:${68 + 26 * i}px;height:22px;min-height:0;white-space:nowrap">${ico.warn}<span style="overflow:hidden;text-overflow:ellipsis">${esc(b)}</span></div>`).join('');
  const hint = st.namesMode === 'bad' ? `<div style="position:absolute;left:312px;width:976px;top:${nb > 1 ? 124 : 100}px;text-align:center;font-size:11px;color:${C.faint}">이름 ${st.shown} / ${st.total}곳 — 엣지가 많아 문제가 있는 엣지와 지금 비추는 엣지에만 이름을 적습니다(전체 이름은 데이터 흐름 지도)</div>` : '';
  const body = `<div class="stage" style="left:312px;top:78px">${renderStage(m, { deco: nb < 2 && st.namesMode !== 'bad' }).html}</div>${topBar(m)}${bands}${hint}
<div class="hd-pn" style="left:28px;top:${pt}px;width:284px">${leftPanel(m, { rows: nb > 1 ? 2 : 3 })}</div>
<div class="hd-pn" style="right:28px;top:${pt}px;width:284px">${rightPanel(m, { rows: nb > 1 ? 9 : 10 })}</div>
<div style="position:absolute;left:430px;right:430px;top:818px">${spotStrip(m)}</div>`;
  if (scale === 1) return page(title, 1600, 900, STAGE_CSS + PANEL_CSS, body);
  const W = Math.round(1600 * scale), H = Math.round(900 * scale);
  return page(title, W, H, STAGE_CSS + PANEL_CSS + `.fit{position:absolute;left:0;top:0;width:1600px;height:900px;transform:scale(${scale});transform-origin:0 0}`, `<div class="hud grid fit">${body}</div>`, { cls: 'hud' });
}

// ───────────────────────── 좁은 판 · 중간 배치 · 안내 판
const pipRow = (e) => `<svg width="50" height="12" viewBox="0 0 50 12" aria-hidden="true">${GROUPS.map((g, k) => { const st = e.g[g.id].state, x = 5 + k * 8;
  return st === 'ok' ? `<rect x="${x - 2.5}" y="3.5" width="5" height="5" fill="${C.ok}" fill-opacity=".6"/>` : st === 'skip' ? `<rect x="${x - 2}" y="4" width="4" height="4" fill="none" stroke="${C.skip}"/>` : st === 'none' ? `<circle cx="${x}" cy="6" r="1" fill="${C.tick}"/>` : gsvg(st, x, 6, 3.2); }).join('')}</svg>`;
const rank = { fail: 0, stale: 1, none: 2, skip: 3, ok: 4 };
export function edgeList(m, { cap = 12 } = {}) {
  const sorted = [...m.edges].sort((a, b) => rank[a.state] - rank[b.state] || a.i - b.i), notOk = sorted.filter((e) => e.state !== 'ok').slice(0, 20);
  const rows = [...notOk, ...sorted.filter((e) => e.state === 'ok').slice(0, Math.max(0, cap - notOk.length))], rest = m.edges.length - rows.length;
  return `<div class="hd-h">엣지<small><b>${m.edges.length}</b>곳</small></div>${rows.map((e) => `<div class="er">${gi(e.state, 4)}<span class="er-n" title="${esc(e.id)}">${esc(e.id)}</span>${e.tags.map(([t, full]) => `<span class="el-t" title="${esc(full)}">${esc(t)}</span>`).join('')}<span class="er-p">${pipRow(e)}</span><span class="er-s" style="color:${e.state === 'ok' ? C.faint : C[e.state]}">${esc(e.note)}</span></div>`).join('')}
<div class="ft"><p>${rest > 0 ? `나머지 ${rest}곳은 정상입니다. ` : ''}가운데 칸 여섯 = 묶음(${GROUPS.map((g) => g.short).join(' · ')} 순).</p></div>`;
}
const NARROW_CSS = `
.nw{padding:12px 14px 22px}
.nw-top{display:flex;align-items:center;gap:10px;padding-bottom:9px;border-bottom:1px solid rgba(73,191,255,.14);position:relative}
.nw-top::after{content:"";position:absolute;left:0;bottom:-1px;width:80px;height:1px;background:${C.line};box-shadow:0 0 10px ${C.line}}
.nw-top .hd-ttl{font-size:16px;letter-spacing:.14em}
.nw-sub{font-size:11.5px;color:${C.dim};margin:8px 0 6px;line-height:1.55}
.nw-sub b{font-family:"Rajdhani";font-weight:600;font-size:14px;color:${C.ink};margin:0 1px 0 3px}
.nw-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px}
.nw-bar .hd-clock b{font-size:19px}
.nw .band{margin-bottom:6px;padding:5px 10px;align-items:flex-start}
.nw .band svg{margin-top:3px}
.nw-stage{position:relative;margin:0 auto;overflow:hidden}
.nw-sec{margin-top:22px;min-width:0}
.nw-cols{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:0 28px}
.er{display:flex;align-items:center;gap:7px;height:24px;font-size:12px;min-width:0;border-bottom:1px solid rgba(73,191,255,.06)}
.er-n{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:${C.ink}}
.er-p{margin-left:auto;flex:none;display:flex}
.er-s{flex:none;width:58px;text-align:right;font-size:10.5px;white-space:nowrap}
.nt{margin:60px auto 0;max-width:620px;border:1px solid rgba(73,191,255,.3);border-radius:2px;background:rgba(73,191,255,.05);padding:26px 30px;text-align:center}
.nt h2{margin:0 0 10px;font-size:17px;font-weight:500;color:#eef9ff}
.nt p{margin:0 0 16px;font-size:12.5px;color:${C.dim};line-height:1.7}
`;
const miniStage = (m, size) => { const R = 316, k = size / (R * 2); return `<div class="nw-stage" style="width:${size}px;height:${size}px"><div class="stage" style="left:${f(-(CX - R) * k)}px;top:${f(-(CY - R) * k)}px;transform:scale(${f(k * 1000) / 1000});transform-origin:0 0">${renderStage(m, { labels: false, deco: false, tscale: Math.min(2, 0.92 / k) }).html}</div></div>`; };

/** 좁은 판(700 미만 한 열 · 700~1007 두 열) — 세로로 흐르는 문서. 궤도는 축소판이고 이름은 아래 ‘엣지’ 목록이 맡는다. */
export function buildNarrow(m, title, { W = 400, H = 2400 } = {}) {
  const tb = topBar(m, { compact: true }), two = W >= 700, size = Math.min(two ? 520 : 372, W - 28);
  const bands = m.bands.map((b) => `<div class="band">${ico.warn}<span>${esc(b)}</span></div>`).join('');
  const sec = (h) => `<div class="nw-sec">${h}</div>`;
  const L = leftPanel(m), cut = L.indexOf('<div class="hd-h" style="margin-top:22px">묶음별 연결'), cut2 = L.indexOf('<div class="hd-h" style="margin-top:22px">기호');
  const att = L.slice(0, cut), grp = L.slice(cut, cut2).replace('style="margin-top:22px"', ''), leg = L.slice(cut2).replace('style="margin-top:22px"', '');
  const R = rightPanel(m, { rows: 6 }), rc = R.indexOf('<div class="hd-h">최근 통신'), sums = R.slice(0, rc), rec = R.slice(rc);
  const lists = two ? `<div class="nw-cols"><div>${sec(att)}${sec(edgeList(m, { cap: 14 }))}${sec(leg)}</div><div>${sec(sums)}${sec(grp)}${sec(rec)}</div></div>` : `${sec(att)}${sec(sums)}${sec(grp)}${sec(edgeList(m))}${sec(rec)}${sec(leg)}`;
  const body = `<div class="nw"><div class="nw-top">${MARK}<div class="hd-ttl">수집 흐름 관제</div><div class="hd-sp"></div><button type="button" class="hd-btn">${ico.close}닫기</button></div>
<div class="nw-sub">${tb.sub}</div><div class="nw-bar">${tb.clock}<div class="hd-sp"></div>${tb.btns.replace(/<button type="button" class="hd-btn">.*?닫기<\/button>/, '')}</div>${bands}
${miniStage(m, size)}<div style="margin-top:8px${two ? ';max-width:700px;margin-left:auto;margin-right:auto' : ''}">${spotStrip(m, { stack: !two })}</div>${lists}</div>`;
  return page(title, W, H, STAGE_CSS + PANEL_CSS + NARROW_CSS, body, { fluid: true });
}

/** 중간 배치(1008 ~ 1279) — 무대는 제 크기 그대로(이름 포함), 칸 셋은 그 아래로 흐른다. */
export function buildMid(m, title, { W = 1024, H = 1400 } = {}) {
  const tb = topBar(m, { compact: true }), st = renderStage(m, { deco: true });
  const bands = m.bands.map((b) => `<div class="band">${ico.warn}<span>${esc(b)}</span></div>`).join('');
  const L = leftPanel(m), cut = L.indexOf('<div class="hd-h" style="margin-top:22px">묶음별 연결'), cut2 = L.indexOf('<div class="hd-h" style="margin-top:22px">기호');
  const att = L.slice(0, cut), grp = L.slice(cut, cut2).replace('style="margin-top:22px"', ''), leg = L.slice(cut2);
  const R = rightPanel(m, { rows: 10 }), rc = R.indexOf('<div class="hd-h">최근 통신'), sums = R.slice(0, rc), rec = R.slice(rc);
  const body = `<div class="nw" style="padding:14px 24px 26px"><div class="nw-top">${MARK}<div class="hd-ttl" style="font-size:19px;letter-spacing:.2em">수집 흐름 관제</div><div class="hd-sub">${tb.sub}</div><div class="hd-sp"></div>${tb.clock}</div>
<div class="nw-bar" style="margin-top:9px"><div class="hd-sp"></div>${tb.btns}</div>${bands}
<div style="position:relative;width:${SW}px;height:${SH - 30}px;margin:-14px auto 0"><div class="stage" style="left:0;top:-14px">${st.html}</div></div>
<div style="max-width:740px;margin:0 auto">${spotStrip(m)}</div>
<div style="display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) minmax(0,1fr);gap:0 30px;margin-top:8px"><div class="nw-sec">${att}${leg}</div><div class="nw-sec">${sums}${grp}</div><div class="nw-sec">${rec}</div></div></div>`;
  return page(title, W, H, STAGE_CSS + PANEL_CSS + NARROW_CSS, body, { fluid: true });
}

/** 응답에 묶음 정보가 없을 때(옛 중앙) — 빈 고리를 그리지 않고 안내만 한다. */
export function buildNotice(m, title) {
  const body = `${topBar({ ...m, auto: 'off', nav: false })}<div class="nt" style="margin-top:300px"><h2>관제판을 그릴 수 없습니다</h2><p>중앙 응답에 묶음 정보가 없습니다 — 중앙 포탈이 이 화면보다 옛 판일 수 있습니다.<br>연결 자체는 데이터 흐름 지도에서 그대로 볼 수 있습니다.</p><button type="button" class="hd-btn on">데이터 흐름 지도로 돌아가기</button></div>`;
  return page(title, 1600, 900, STAGE_CSS + PANEL_CSS + NARROW_CSS, body);
}

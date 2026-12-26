// 방향 C — 격자: 엣지(줄) × 묶음(칸) 에 연결 하나하나를 눈금으로 세운다. 가장 촘촘하고 가장 읽기 쉬운 쪽.
import { C, f, esc, num, gi, GROUPS, edges, totals, gtot, routes, rstat, R_FAIL, ST_LABEL, topBar, legend, attRows, recRows, page, rname } from './model.mjs';

export function buildC() {
  const W = 1600, H = 900, X = 40, NAMEW = 206, CW = 124, GX = X + NAMEW, TX = GX + CW * GROUPS.length, RIGHT = TX + 62, Y0 = 158, RH = 22.4;
  const TW = 6, TG = 2.6, TH = 12;
  let s = '', sweeps = '';
  // 머리(묶음 이름 · 경로 수 · 합)
  GROUPS.forEach((g, k) => {
    const x = GX + CW * k, t = gtot[g.id];
    s += `<path d="M${x} 96V${f(Y0 + RH * edges.length)}" stroke="${C.line}" stroke-opacity=".10"/>`;
    s += `<text x="${x + 8}" y="113" font-size="12.5" font-weight="500" letter-spacing="1.5" fill="#dff3ff">${esc(g.short)}</text>`;
    s += `<text x="${x + 8}" y="130" font-size="10.5" fill="${C.faint}">경로 ${g.routes}</text>`;
    s += `<text class="num" x="${x + CW - 10}" y="129" text-anchor="end" font-size="20" font-weight="500" fill="${C.ink}">${num(t.ok)}</text>`;
    const bad = [t.stale ? `<tspan fill="${C.stale}">▲${t.stale}</tspan>` : '', t.fail ? `<tspan fill="${C.fail}">◆${t.fail}</tspan>` : ''].filter(Boolean).join(' ');
    if (bad) s += `<text x="${x + CW - 10}" y="109" text-anchor="end" font-size="11">${bad}</text>`;
  });
  s += `<path d="M${TX} 96V${f(Y0 + RH * edges.length)}" stroke="${C.line}" stroke-opacity=".10"/>`;
  s += `<text x="${X + 30}" y="113" font-size="12.5" font-weight="500" letter-spacing="1.5" fill="#dff3ff">엣지</text><text x="${X + 30}" y="130" font-size="10.5" fill="${C.faint}">${edges.length}곳 · 이름순</text>`;
  s += `<text x="${RIGHT - 4}" y="113" text-anchor="end" font-size="12.5" font-weight="500" letter-spacing="1.5" fill="#dff3ff">연결</text><text x="${RIGHT - 4}" y="130" text-anchor="end" font-size="10.5" fill="${C.faint}">개</text>`;
  s += `<path d="M${X} 141H${RIGHT}" stroke="${C.line}" stroke-opacity=".3"/><path d="M${X} 141h70" stroke="${C.line}" filter="url(#gl)"/>`;
  edges.forEach((e, i) => {
    const y = Y0 + RH * i, my = y + RH / 2, hot = e.id === 'Edge-Warsaw';
    if (i % 2 === 0) s += `<rect x="${X}" y="${f(y)}" width="${RIGHT - X}" height="${RH}" fill="${C.line}" fill-opacity=".028"/>`;
    if (hot) s += `<rect x="${X + 0.5}" y="${f(y + 0.5)}" width="${RIGHT - X - 1}" height="${RH - 1}" fill="${C.fail}" fill-opacity=".10" stroke="${C.fail}" stroke-opacity=".8"/>`;
    s += `<text class="num" x="${X + 20}" y="${f(my + 4)}" text-anchor="end" font-size="11" fill="${C.faint}">${String(i + 1).padStart(2, '0')}</text>`;
    s += `<g transform="translate(${X + 36} ${f(my)})">${gi(e.state).replace('<svg class="gi" width="14" height="14" viewBox="-7 -7 14 14" aria-hidden="true">', '').replace('</svg>', '')}</g>`;
    s += `<text x="${X + 50}" y="${f(my + 4.2)}" font-size="12.5" fill="${e.state === 'none' ? C.dim : C.ink}">${esc(e.id)}</text>`;
    GROUPS.forEach((g, k) => {
      const c = e.g[g.id], x0 = GX + CW * k + 9; let x = x0;
      const put = (n, st) => { for (let q = 0; q < n; q += 1) {
        if (st === 'ok') s += `<rect x="${f(x)}" y="${f(my - TH / 2)}" width="${TW}" height="${TH}" fill="${C.ok}" opacity=".88"/>`;
        else if (st === 'skip') s += `<rect x="${f(x + 0.6)}" y="${f(my - TH / 2 + 0.6)}" width="${TW - 1.2}" height="${TH - 1.2}" stroke="${C.skip}" stroke-width="1.1"/>`;
        else s += `<rect x="${f(x)}" y="${f(my - TH / 2 - 2.5)}" width="${TW}" height="${TH + 5}" fill="${C[st]}" filter="url(#gl)"/>`;
        x += TW + TG; } };
      put(c.fail, 'fail'); put(c.stale, 'stale'); put(c.ok, 'ok'); put(c.skip, 'skip');
      if (x === x0) s += `<path d="M${x0} ${f(my)}h10" stroke="${C.none}" stroke-dasharray="2 3"/>`;
    });
    s += `<text class="num" x="${RIGHT - 4}" y="${f(my + 4.5)}" text-anchor="end" font-size="13" font-weight="500" fill="${e.used ? C.ink : C.none}">${e.used ? e.used : '—'}</text>`;
    if (e.state === 'ok') sweeps += `<i class="sw" style="top:${f(y)}px;animation-delay:-${((i * 53) % 60) / 10}s"></i>`;
  });
  s += `<path d="M${X} ${f(Y0 + RH * edges.length + 0.5)}H${RIGHT}" stroke="${C.line}" stroke-opacity=".3"/>`;
  // 오른쪽 — 선언한 경로 126개 띠
  const RX = RIGHT + 44, RW = W - 28 - RX; let strip = ''; let rx = 0; const tw = (RW - 5 * 9) / routes.length;
  GROUPS.forEach((g, k) => { const rs = routes.filter((r) => r.group === g.id), gx0 = rx;
    for (const r of rs) { const h = r.state === 'none' ? 6 : r.state === 'ok' || r.state === 'skip' ? 20 : 27, col = r.state === 'none' ? C.tick : C[r.state];
      strip += r.state === 'skip' ? `<rect x="${f(rx + 0.5)}" y="${f(30 - h + 0.5)}" width="${f(tw - 1.6)}" height="${h - 1}" stroke="${col}" stroke-width="1"/>` : `<rect x="${f(rx)}" y="${f(30 - h)}" width="${f(tw - 1.1)}" height="${h}" fill="${col}"${r.state === 'none' ? ' opacity=".8"' : r.state === 'ok' ? ' opacity=".9"' : ' filter="url(#gl2)"'}/>`; rx += tw; }
    strip += `<text x="${f(gx0)}" y="46" font-size="10.5" fill="${C.dim}">${esc(g.short)}</text>`; rx += 9; if (k < 0) rx += 0; });
  const css = `
.sw{position:absolute;left:${GX}px;width:${TX - GX}px;height:${RH}px;overflow:hidden;pointer-events:none}
.sw::after{content:"";position:absolute;top:3px;bottom:3px;left:0;width:26%;background:linear-gradient(90deg,transparent,rgba(190,236,255,.30),transparent);animation:hd-sweep 6s linear infinite;animation-delay:inherit}
.tc{display:grid;grid-template-columns:1.5fr 1fr 1fr 1.25fr 1.5fr;gap:0 12px;margin-bottom:8px}
.tc div{display:flex;flex-direction:column;border-left:1px solid rgba(73,191,255,.2);padding-left:10px;min-width:0}
.tc .k{font-size:11px;color:${C.dim};white-space:nowrap;display:flex;align-items:center;gap:5px}
.tc .v{font-size:38px;font-weight:500;line-height:1.08;color:#fff}
.atw .at{padding:6px 0 7px}
`;
  const tot = (st, k, v) => `<div><span class="k">${gi(st, 3.8)}${k}</span><span class="v num" style="color:${v && (st === 'stale' || st === 'fail') ? C[st] : st === 'ok' ? C.ok : '#fff'}">${num(v)}</span></div>`;
  const svg = `<svg class="hd-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" fill="none"><defs><filter id="gl" x="-80%" y="-80%" width="260%" height="260%"><feGaussianBlur stdDeviation="2.2" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>${s}</svg>`;
  const body = `${svg}${sweeps}${topBar()}
<div class="hd-pn" style="left:${RX}px;top:92px;width:${RW}px">
 <div class="hd-h">합계<small>연결 <b>${num(totals.links)}</b></small></div>
 <div class="tc">${tot('ok', '정상', totals.ok)}${tot('stale', '낡음', totals.stale)}${tot('fail', '실패', totals.fail)}${tot('skip', '판정 안 함', totals.skip)}${tot('none', '기록 없는 엣지', totals.noEdge)}</div>
 <div class="hd-h" style="margin-top:20px">선언한 경로<small>눈금 하나 = 경로 하나 · 쓰인 경로 <b>${routes.length - (rstat.none || 0)}</b> / ${routes.length}</small></div>
 <svg width="${RW}" height="50" viewBox="0 0 ${RW} 50" fill="none" style="display:block"><defs><filter id="gl2" x="-200%" y="-50%" width="500%" height="200%"><feGaussianBlur stdDeviation="2" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>${strip}</svg>
 <div class="hd-h" style="margin-top:22px">확인이 필요한 연결<small><b>${totals.fail + totals.stale}</b></small></div><div class="atw">${attRows()}</div>
 <div class="hd-h" style="margin-top:22px">최근 통신<small>새것이 위</small></div>${recRows(9, 'rc2')}
</div>
<div class="hd-pn" style="left:${X}px;top:804px;width:${RIGHT - X}px;display:flex;align-items:center;gap:22px">${legend()}<span style="font-size:11px;color:${C.faint};white-space:nowrap">눈금 하나 = 연결 하나(엣지 × 경로) · 지나가는 빛 = 정상 통신이 있는 엣지</span></div>
<div class="spot" style="left:${X}px;width:${RIGHT - X}px;top:838px"><span class="spot-k">지금 비추는 연결</span><span class="spot-v">${gi('fail', 4)}</span><span class="spot-v" style="margin-left:-6px">Edge-Warsaw <span class="mono" style="opacity:.85">← ${esc(rname(R_FAIL))}</span></span><span class="spot-n">실패 · HTTP 504 · 12초 전</span></div>`;
  return page('방향 C — 격자(엣지 × 묶음)', W, H, css, body);
}

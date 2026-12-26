// 지도 맛보기 — 포탈 안의 ‘데이터 흐름 지도’ 에 같은 말씨(선 · 틀 · 기호 · 글자)를 입힌 조각. 배치는 다음 단계에서 정한다.
import { C, f, esc, num, gi, GROUPS, edges, totals, gtot, routes, R_FAIL, R_ST1, MARK, legend, page, rname, dur, df } from './model.mjs';

export function buildT() {
  const W = 1192, H = 700;
  const pick = ['Edge-Seoul', 'Edge-Warsaw', 'Edge-Dubai', 'Edge-Dublin'].map((id) => edges.find((e) => e.id === id));
  const CY0 = 96, CH = 46, CG = 8, EY0 = 92, EH = 74, EG = 12, BUS = 344, EX = 420, EW = 320, MX = 900, MW = 264, MY = 110, MH = 296;
  const lk = (r) => df.links.find((l) => l.route === r.id) || {}; const cad = (r) => (lk(r).periodMs ? `주기 ${dur(lk(r).periodMs)}` : r.cadence === 'ondemand' ? '요청할 때만' : '지금은 정기 아님');
  const agoOf = (e) => (e.state === 'skip' ? '4분 전' : e.ago ? `${e.ago}초 전` : '—');
  let s = `<path d="M${BUS} ${CY0 + CH / 2}V${CY0 + (CH + CG) * 5 + CH / 2}" stroke="${C.line}" stroke-opacity=".35"/>`;
  GROUPS.forEach((g, k) => { const y = CY0 + (CH + CG) * k + CH / 2; s += `<path d="M268 ${y}H${BUS}" stroke="${C.line}" stroke-opacity=".35"/><circle cx="${BUS}" cy="${y}" r="2" fill="${C.line}"/>`; });
  pick.forEach((e, k) => {
    const y = EY0 + (EH + EG) * k + EH / 2, d = `M${BUS} ${y}H${EX}`, my = MY + 98 + k * 52, d2 = `M${EX + EW} ${y}C${EX + EW + 70} ${y} ${MX - 70} ${my} ${MX} ${my}`;
    const sty = e.state === 'ok' ? `stroke="${C.ok}" stroke-opacity=".7"` : e.state === 'fail' ? `stroke="${C.fail}" stroke-width="1.8" filter="url(#gl)"` : e.state === 'skip' ? `stroke="${C.skip}" stroke-dasharray="1 4"` : `stroke="${C.none}" stroke-dasharray="4 5" stroke-opacity=".8"`;
    s += `<path d="${d}" ${sty}/><path d="${d2}" ${sty}/>`;
    if (e.state === 'ok') s += `<path class="fl" d="${d2}" stroke="#d8fff6" stroke-width="1.6"/>`;
    s += `<path d="M${MX - 7} ${my - 4}L${MX} ${my}L${MX - 7} ${my + 4}" stroke="${e.state === 'none' ? C.none : C[e.state]}"/>`;
  });
  const svg = `<svg class="hd-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" fill="none"><defs><filter id="gl" x="-60%" y="-200%" width="220%" height="500%"><feGaussianBlur stdDeviation="2.2" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>${s}</svg>`;
  const cnt = (t) => `<span class="cn">${gi('ok', 3.4)}<b class="num">${num(t.ok)}</b>${gi('stale', 3.4)}<b class="num${t.stale ? ' stale-c' : ''}">${t.stale}</b>${gi('fail', 3.4)}<b class="num${t.fail ? ' fail-c' : ''}">${t.fail}</b>${gi('skip', 3.4)}<b class="num">${t.skip}</b></span>`;
  const chips = GROUPS.map((g, k) => `<div class="fr chip" style="top:${CY0 + (CH + CG) * k}px"><span class="nm">${esc(g.short)}<small>경로 ${g.routes}</small></span>${cnt(gtot[g.id])}</div>`).join('');
  const badge = { ok: ['정상', C.ok], fail: ['실패 1', C.fail], skip: ['판정 안 함', C.skip], none: ['기록 없음', C.none] };
  const cards = pick.map((e, k) => { const n = e.used || 1, w = (x) => (e[x] ? Math.max(4, Math.round(e[x] / n * 284)) : 0), [bt, bc] = badge[e.state];
    return `<div class="fr card${e.state === 'fail' ? ' bad' : ''}" style="top:${EY0 + (EH + EG) * k}px"><div class="c1">${gi(e.state, 5)}<b>${esc(e.id)}</b><span class="bd" style="color:${bc};border-color:${bc}">${bt}</span></div>
<div class="bar"><i style="width:${w('fail')}px;background:${C.fail}"></i><i style="width:${w('stale')}px;background:${C.stale}"></i><i style="width:${w('ok')}px;background:${C.ok}"></i><i class="hx" style="width:${w('skip')}px"></i></div>
<div class="c3">${e.used ? `연결 <b class="num">${e.used}</b> · 정상 <b class="num">${e.ok}</b>${e.fail ? ` · <span class="fail-c">실패 <b class="num">${e.fail}</b></span>` : ''} · 판정 안 함 <b class="num">${e.skip}</b>` : '기록이 없습니다'}<span class="ago">${agoOf(e)}</span></div></div>`; }).join('');
  const mrows = pick.map((e) => `<div class="mr">${gi(e.state, 4)}<span>${esc(e.id)}</span><em style="color:${e.state === 'ok' ? C.dim : C[e.state]}">${e.state === 'ok' ? agoOf(e) : e.note}</em></div>`).join('');
  const trs = [[R_FAIL, 'fail', '실패', 'Edge-Warsaw', '12초 전', 'HTTP 504 · 연속 3회'], [R_ST1, 'stale', '낡음', 'Edge-São Paulo', '47분 전', '한도 15분을 넘김'], [routes.find((r) => r.path === '/fleet'), 'ok', '정상', 'Edge-Seoul', '1초 전', ''], [routes.find((r) => r.state === 'skip'), 'skip', '판정 안 함', 'Edge-Dubai', '4분 전', '낡았는지 묻지 않음']];
  const table = trs.map(([r, st, lb, ed, ago, note]) => `<div class="tr${st === 'fail' ? ' bad' : ''}"><span class="st ${st}-c">${gi(st, 4)}${lb}</span><span>${esc(ed)}</span><span class="mono rt">${esc(rname(r))}</span><span>${cad(r)}</span><span class="r">${ago}</span><span class="nt">${note}</span></div>`).join('');
  const css = `
.fl{stroke-dasharray:4 30;animation:hd-flow2 2.2s linear infinite}
.t-top{position:absolute;left:28px;right:28px;top:16px;height:44px;display:flex;align-items:center;gap:14px;border-bottom:1px solid rgba(73,191,255,.14)}
.t-top::after{content:"";position:absolute;left:0;bottom:-1px;width:120px;height:1px;background:${C.line};box-shadow:0 0 10px ${C.line}}
.fr{position:absolute;border:1px solid rgba(73,191,255,.24);background:linear-gradient(180deg,rgba(13,40,66,.55),rgba(6,20,36,.55))}
.fr::before{content:"";position:absolute;left:-1px;top:-1px;width:14px;height:14px;border-left:2px solid ${C.line};border-top:2px solid ${C.line}}
.fr::after{content:"";position:absolute;right:-1px;bottom:-1px;width:9px;height:9px;border-right:1px solid ${C.line};border-bottom:1px solid ${C.line}}
.chip{left:28px;width:240px;height:${CH}px;display:flex;align-items:center;justify-content:space-between;padding:0 12px 0 14px}
.chip .nm{font-size:13px;color:#e6f6ff;display:flex;flex-direction:column;line-height:1.3;letter-spacing:.06em} .chip .nm small{font-size:10px;color:${C.faint};letter-spacing:0}
.cn{display:flex;align-items:center;gap:3px;font-size:14px} .cn b{font-weight:500;margin-right:6px;color:${C.ink}}
.card{left:${EX}px;width:${EW}px;height:${EH}px;padding:9px 16px 0 16px}
.card.bad{border-color:rgba(255,92,114,.7);background:linear-gradient(180deg,rgba(80,20,34,.45),rgba(20,10,20,.5))} .card.bad::before,.card.bad::after{border-color:${C.fail}}
.c1{display:flex;align-items:center;gap:8px;font-size:13.5px;color:#eef9ff} .c1 b{font-weight:500;letter-spacing:.02em}
.bd{margin-left:auto;font-size:10.5px;border:1px solid;border-radius:2px;padding:0 7px;line-height:17px;white-space:nowrap}
.bar{display:flex;gap:1px;height:5px;margin:9px 0 7px;background:rgba(73,191,255,.10)} .bar i{display:block;height:5px} .bar .hx{background:repeating-linear-gradient(135deg,${C.skip} 0 1.5px,transparent 1.5px 4px)}
.c3{font-size:11px;color:${C.dim};display:flex;gap:4px;white-space:nowrap} .c3 b{font-size:13px;font-weight:500;color:${C.ink}} .c3 .ago{margin-left:auto;color:${C.faint}}
.main{left:${MX}px;top:${MY}px;width:${MW}px;height:${MH}px;padding:14px 16px}
.main h4{margin:0 0 4px;font-size:15px;font-weight:500;letter-spacing:.3em;color:#fff}
.main .sub{font-size:11px;color:${C.dim};margin-bottom:10px}
.mr{display:grid;grid-template-columns:14px minmax(0,1fr) auto;gap:8px;align-items:center;height:52px;font-size:12px;border-top:1px solid rgba(73,191,255,.10);white-space:nowrap} .mr em{font-style:normal;font-size:11px}
.tbl{position:absolute;left:28px;right:28px;top:470px}
.th,.tr{display:grid;grid-template-columns:116px 150px minmax(0,1fr) 110px 80px 190px;column-gap:14px;align-items:center;white-space:nowrap}
.th{height:28px;font-size:11px;letter-spacing:.14em;color:${C.dim};border-bottom:1px solid rgba(73,191,255,.3)}
.tr{height:32px;font-size:12px;border-bottom:1px solid rgba(73,191,255,.08)} .tr .st{display:flex;align-items:center;gap:7px} .tr .rt{font-size:11.5px;color:${C.ink};overflow:hidden;text-overflow:ellipsis} .tr .r{text-align:right;color:${C.dim}} .tr .nt{color:${C.dim};font-size:11px}
.tr.bad{background:linear-gradient(90deg,rgba(255,92,114,.14),transparent 70%)}
.th .r{text-align:right}
`;
  const body = `${svg}
<div class="t-top">${MARK}<div class="hd-ttl" style="font-size:17px">데이터 흐름 지도</div><div class="hd-sub">엣지<b>${edges.length}</b>곳 · 연결<b>${num(totals.links)}</b>개</div><div class="hd-sp"></div><div class="hd-btns"><button type="button" class="hd-btn on">관제판으로 보기</button><button type="button" class="hd-btn">새로 고침</button></div></div>
${chips}${cards}
<div class="fr main"><h4>MAIN</h4><div class="sub">엣지에서 들어오는 선 · 선 모양 = 그 방향의 상태</div>${mrows}</div>
<div class="tbl"><div class="hd-h" style="margin-bottom:0">연결<small>제목을 누르면 정렬</small></div>
<div class="th"><span>상태 ▾</span><span>엣지</span><span>경로</span><span>주기</span><span class="r">마지막</span><span>비고</span></div>${table}
<div style="margin-top:12px">${legend()}</div></div>`;
  return page('지도 맛보기 — 데이터 흐름 지도에 같은 말씨를 입힌 조각', W, H, css, body);
}

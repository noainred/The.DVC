// 방향 시안 공통 — 데모 모델 · 색 · 기호 · 글 조각.  실제 응답(df.json — 목 서버)에서 경로 126개 · 묶음 6개를 그대로 쓴다.
import fs from 'node:fs';
// 실행: node gen.mjs [a b c t] — 결과는 HUD_OUT(없으면 이 폴더의 out/)에 쓴다.
export const S = new URL('.', import.meta.url).pathname.replace(/\/$/, '');
export const df = JSON.parse(fs.readFileSync(new URL('./df-sample.json', import.meta.url), 'utf8'));
export const C = { ok: '#3fe8c8', stale: '#ffb454', fail: '#ff5c72', skip: '#9aabc4', none: '#7890ab', tick: '#51667f', line: '#49bfff', ink: '#d6efff', dim: '#86a9c4', faint: '#7399b8' };
export const ST_LABEL = { ok: '정상', stale: '낡음', fail: '실패', skip: '판정 안 함', none: '기록 없음' };
export const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const f = (n) => String(Math.round(n * 10) / 10);
export const P = (cx, cy, r, a) => [cx + r * Math.sin(a * Math.PI / 180), cy - r * Math.cos(a * Math.PI / 180)];
export const arc = (cx, cy, r, a0, a1) => { const [x0, y0] = P(cx, cy, r, a0), [x1, y1] = P(cx, cy, r, a1); return `M${f(x0)} ${f(y0)}A${r} ${r} 0 ${Math.abs(a1 - a0) > 180 ? 1 : 0} ${a1 > a0 ? 1 : 0} ${f(x1)} ${f(y1)}`; };
export const num = (n) => Number(n).toLocaleString('en-US');

/** 상태 기호 — 색만으로 가르지 않는다: 정상 ● · 낡음 ▲ · 실패 ◆ · 판정 안 함 ○ · 기록 없음 ◌ */
export const gsvg = (st, x, y, s = 5) => {
  if (st === 'ok') return `<circle cx="${f(x)}" cy="${f(y)}" r="${f(s)}" fill="${C.ok}"/>`;
  if (st === 'stale') return `<path d="M${f(x)} ${f(y - s * 1.2)}L${f(x + s * 1.15)} ${f(y + s * 0.85)}H${f(x - s * 1.15)}Z" fill="${C.stale}"/>`;
  if (st === 'fail') return `<path d="M${f(x)} ${f(y - s * 1.3)}L${f(x + s * 1.3)} ${f(y)}L${f(x)} ${f(y + s * 1.3)}L${f(x - s * 1.3)} ${f(y)}Z" fill="${C.fail}"/>`;
  if (st === 'skip') return `<circle cx="${f(x)}" cy="${f(y)}" r="${f(s - 0.75)}" fill="none" stroke="${C.skip}" stroke-width="1.5"/>`;
  return `<circle cx="${f(x)}" cy="${f(y)}" r="${f(s - 0.75)}" fill="none" stroke="${C.none}" stroke-width="1.2" stroke-dasharray="2 2"/>`;
};
export const gi = (st, s = 4.5) => `<svg class="gi" width="14" height="14" viewBox="-7 -7 14 14" aria-hidden="true">${gsvg(st, 0, 0, s)}</svg>`;

const CITIES = [['Seoul', 37.57, 126.98], ['Busan', 35.18, 129.08], ['Tokyo', 35.68, 139.69], ['Osaka', 34.69, 135.5], ['Shanghai', 31.23, 121.47], ['Shenzhen', 22.54, 114.06], ['Taipei', 25.03, 121.57],
  ['Hanoi', 21.03, 105.85], ['Bangkok', 13.76, 100.5], ['Singapore', 1.35, 103.82], ['Jakarta', -6.21, 106.85], ['Sydney', -33.87, 151.21], ['Mumbai', 19.08, 72.88], ['Bengaluru', 12.97, 77.59],
  ['Dubai', 25.2, 55.27], ['Istanbul', 41.01, 28.98], ['Warsaw', 52.23, 21.01], ['Frankfurt', 50.11, 8.68], ['Paris', 48.86, 2.35], ['London', 51.51, -0.13], ['Madrid', 40.42, -3.7], ['Dublin', 53.35, -6.26],
  ['Virginia', 39.04, -77.49], ['Chicago', 41.88, -87.63], ['Dallas', 32.78, -96.8], ['San Jose', 37.33, -121.89], ['Mexico City', 19.43, -99.13], ['São Paulo', -23.55, -46.63]];

export const GROUPS = df.groups.map((g) => ({ id: g.id, name: g.name, short: g.short, routes: g.routes }));
// 엣지 한 곳의 연결 모양 — 목 서버의 실제 엣지(mock-Edge-Frankfurt)와 같다: [정상, 판정 안 함]
const SHAPE = { vc: [4, 0], server: [5, 0], storage: [2, 0], switch: [2, 0], ops: [3, 1], watch: [9, 3] };
const worst = (x) => (x.fail ? 'fail' : x.stale ? 'stale' : x.ok ? 'ok' : x.skip ? 'skip' : 'none');
export const edges = CITIES.map(([city, lat, lon], i) => {
  const g = {}; for (const k of Object.keys(SHAPE)) g[k] = { ok: SHAPE[k][0], stale: 0, fail: 0, skip: SHAPE[k][1] };
  if (i % 7 === 3) g.storage.ok = 0; if (i % 9 === 5) g.switch.ok = 0; if (i % 5 === 2) g.server.ok = 4;
  if (city === 'Dublin') for (const k of Object.keys(g)) g[k] = { ok: 0, stale: 0, fail: 0, skip: 0 };
  if (city === 'Dubai') for (const k of Object.keys(g)) g[k].ok = 0;
  if (city === 'Warsaw') { g.vc.ok -= 1; g.vc.fail = 1; }
  if (city === 'São Paulo') { g.storage = { ok: 1, stale: 1, fail: 0, skip: 0 }; g.server.ok -= 1; g.server.stale = 1; }
  const sum = (k) => Object.values(g).reduce((a, x) => a + x[k], 0);
  const e = { id: 'Edge-' + city, city, lat, lon, g, i, ok: sum('ok'), stale: sum('stale'), fail: sum('fail'), skip: sum('skip') };
  e.used = e.ok + e.stale + e.fail + e.skip; e.state = worst(e);
  for (const k of Object.keys(g)) g[k].state = worst(g[k]);
  e.ago = e.state === 'none' ? null : ((i * 7) % 9) + 1;
  e.note = e.fail ? `실패 ${e.fail}` : e.stale ? `낡음 ${e.stale}` : e.state === 'skip' ? '판정 안 함' : e.state === 'none' ? '기록 없음' : `${e.ago}초 전`;
  return e;
});
export const totals = { ok: 0, stale: 0, fail: 0, skip: 0 };
for (const e of edges) for (const k of Object.keys(totals)) totals[k] += e[k];
totals.links = totals.ok + totals.stale + totals.fail + totals.skip; totals.noEdge = edges.filter((e) => !e.used).length;
export const gtot = Object.fromEntries(GROUPS.map((g) => { const t = { ok: 0, stale: 0, fail: 0, skip: 0 }; for (const e of edges) for (const k of Object.keys(t)) t[k] += e.g[g.id][k]; t.state = worst(t); return [g.id, t]; }));

// 경로 126개 — 목 서버의 상태에 데모의 실패 1 · 낡음 2 를 입힌다
export const routes = df.routes.map((r) => ({ id: r.id, side: r.side, method: r.method, path: r.path, kind: r.kind, group: r.group, cadence: r.cadence, state: r.state }));
const rt = (p, side) => routes.find((r) => r.path === p && (!side || r.side === side));
export const R_FAIL = rt('/export'); export const R_ST1 = rt('/storage-data'); export const R_ST2 = rt('/pdu-data');
R_FAIL.state = 'fail'; R_ST1.state = 'stale'; R_ST2.state = 'stale';
export const rstat = routes.reduce((a, r) => { a[r.state] = (a[r.state] || 0) + 1; return a; }, {});
const lk = (r) => df.links.find((l) => l.route === r.id) || {};
export const dur = (ms) => (ms == null ? '—' : ms < 60e3 ? `${Math.round(ms / 1e3)}초` : ms < 3600e3 ? `${Math.round(ms / 60e3)}분` : `${Math.round(ms / 3600e3)}시간`);
export const rname = (r) => `${r.method} ${r.side === 'collector' ? '/api/collector' : '/api/agent'}${r.path}`;
export const attention = [
  { st: 'fail', edge: 'Edge-Warsaw', r: R_FAIL, l1: '중앙이 호출 · HTTP 504', l2: '12초 전 · 연속 3회' },
  { st: 'stale', edge: 'Edge-São Paulo', r: R_ST1, l1: `47분 전`, l2: `주기 ${dur(lk(R_ST1).periodMs)} · 한도 ${dur(lk(R_ST1).boundMs)}` },
  { st: 'stale', edge: 'Edge-São Paulo', r: R_ST2, l1: `52분 전`, l2: `주기 ${dur(lk(R_ST2).periodMs)} · 한도 ${dur(lk(R_ST2).boundMs)}` },
];
const size = (b) => (b == null ? '—' : b < 1024 ? `${b}B` : b < 1048576 ? `${(b / 1024).toFixed(1)}KB` : `${(b / 1048576).toFixed(1)}MB`);
const live = edges.filter((e) => e.state === 'ok');
let t = 14 * 3600 + 32 * 60 + 8;
export const CLOCK = '14:32:08';
export const recent = df.recent.slice(0, 14).map((q, i) => {
  t -= [0, 1, 0, 2, 1, 1, 3, 0, 2, 1, 4, 1, 2, 3][i]; const r = df.routes.find((x) => x.id === q.route) || {};
  const hh = String(Math.floor(t / 3600)).padStart(2, '0'), mm = String(Math.floor(t / 60) % 60).padStart(2, '0'), ss = String(t % 60).padStart(2, '0');
  return { at: `${hh}:${mm}:${ss}`, edge: live[(i * 5 + 3) % live.length].id, route: `${r.method} ${r.path}`, path: r.path, size: size(q.bytes), st: 'ok', kind: r.kind };
});
recent[1] = { at: recent[1].at, edge: 'Edge-Warsaw', route: `${R_FAIL.method} ${R_FAIL.path}`, path: R_FAIL.path, size: '—', st: 'fail', kind: R_FAIL.kind };

export const FONT = '<link href="https://fonts.googleapis.com/css2?family=Rajdhani:wght@400;500;600;700&amp;family=JetBrains+Mono:wght@400;500&amp;family=Noto+Sans+KR:wght@300;400;500;700&amp;display=swap" rel="stylesheet">';
export const BASE_CSS = `
html,body{margin:0;background:#02060c}
.hud{position:relative;box-sizing:border-box;overflow:hidden;color:${C.ink};font-family:"Noto Sans KR","Apple SD Gothic Neo","Malgun Gothic",sans-serif;font-weight:400;font-size:12px;line-height:1.45;
 background:radial-gradient(ellipse 72% 64% at 50% 50%,#0a2138 0%,#051222 46%,#02070e 100%)}
.hud *{box-sizing:border-box}
.hud::before{content:"";position:absolute;inset:0;background-image:radial-gradient(rgba(73,191,255,.11) 1px,transparent 1.3px);background-size:28px 28px;pointer-events:none;
 -webkit-mask-image:radial-gradient(ellipse 85% 85% at 50% 50%,#000 25%,transparent 100%);mask-image:radial-gradient(ellipse 85% 85% at 50% 50%,#000 25%,transparent 100%)}
.hud svg text{font-family:inherit}
.hud .num,.hud svg .num{font-family:"Rajdhani","Noto Sans KR",sans-serif;font-variant-numeric:tabular-nums}
.hud .mono,.hud svg .mono{font-family:"JetBrains Mono",ui-monospace,Menlo,Consolas,monospace}
.hud .gi{flex:none;display:block}
.hd-svg{position:absolute;left:0;top:0;display:block}
.hd-top{position:absolute;left:28px;right:28px;top:16px;height:46px;display:flex;align-items:center;gap:14px;border-bottom:1px solid rgba(73,191,255,.14)}
.hd-top::after{content:"";position:absolute;left:0;bottom:-1px;width:120px;height:1px;background:${C.line};box-shadow:0 0 10px ${C.line}}
.hd-mark{width:26px;height:26px;flex:none}
.hd-ttl{font-size:19px;font-weight:500;letter-spacing:.2em;color:#eef9ff;white-space:nowrap}
.hd-sub{font-size:12px;color:${C.dim};letter-spacing:.03em;white-space:nowrap}
.hd-sub b{font-family:"Rajdhani";font-weight:600;font-size:15px;color:${C.ink};margin:0 1px 0 3px}
.hd-sp{flex:1;min-width:0}
.hd-clock{font-size:11.5px;color:${C.dim};white-space:nowrap;display:flex;align-items:baseline;gap:8px}
.hd-clock b{font-family:"Rajdhani";font-size:22px;font-weight:500;color:${C.ink};letter-spacing:.08em}
.hd-btns{display:flex;gap:6px}
.hd-btn{font:inherit;margin:0;cursor:pointer;height:28px;min-width:32px;padding:0 9px;display:inline-flex;align-items:center;justify-content:center;gap:6px;border:1px solid rgba(73,191,255,.34);border-radius:2px;background:rgba(73,191,255,.06);color:${C.ink};font-size:11.5px;white-space:nowrap}
.hd-btn.on{border-color:${C.line};background:rgba(73,191,255,.16);box-shadow:0 0 12px rgba(73,191,255,.25) inset}
.hd-pn{position:absolute}
.hd-h{display:flex;align-items:baseline;gap:8px;font-size:12px;font-weight:500;letter-spacing:.18em;color:#c9ebff;padding-bottom:7px;border-bottom:1px solid rgba(73,191,255,.14);position:relative;margin-bottom:8px;white-space:nowrap}
.hd-h::after{content:"";position:absolute;left:0;bottom:-1px;width:30px;height:1px;background:${C.line};box-shadow:0 0 8px ${C.line}}
.hd-h small{margin-left:auto;font-size:11px;font-weight:400;letter-spacing:.02em;color:${C.faint}}
.hd-h small b{font-family:"Rajdhani";font-size:15px;font-weight:600;color:${C.ink}}
.at{display:flex;gap:9px;padding:7px 0 8px;border-bottom:1px solid rgba(73,191,255,.08)}
.at .gi{margin-top:3px}
.at-b{min-width:0;flex:1}
.at-1{display:flex;align-items:baseline;gap:8px;font-size:13px;color:#eef9ff}
.at-1 span{font-size:11px;margin-left:auto;white-space:nowrap}
.at-2{font-size:11px;color:${C.ink};opacity:.86;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.at-3{font-size:11px;color:${C.dim}}
.fail-c{color:${C.fail}} .stale-c{color:${C.stale}} .skip-c{color:${C.skip}} .none-c{color:${C.none}} .ok-c{color:${C.ok}}
.rc{display:grid;grid-template-columns:14px 56px minmax(0,1fr) minmax(0,104px);column-gap:7px;align-items:center;height:22px;font-size:11px;white-space:nowrap}
.rc .t{color:${C.faint};font-size:10.5px}
.rc .e{color:${C.ink};overflow:hidden;text-overflow:ellipsis}
.rc .p{color:${C.dim};font-size:10px;overflow:hidden;text-overflow:ellipsis;text-align:right}
.rc .z{color:${C.dim};font-size:10.5px;text-align:right}
.rc2{display:grid;grid-template-columns:14px 58px minmax(0,104px) minmax(0,1fr) 50px;column-gap:8px;align-items:center;height:23px;font-size:11.5px;white-space:nowrap}
.rc2 .t{color:${C.faint};font-size:10.5px} .rc2 .e{color:${C.ink};overflow:hidden;text-overflow:ellipsis} .rc2 .p{color:${C.dim};font-size:10.5px;overflow:hidden;text-overflow:ellipsis} .rc2 .z{color:${C.dim};font-size:10.5px;text-align:right}
.rc.bad .e,.rc2.bad .e,.rc.bad .p,.rc2.bad .p{color:${C.fail}}
.lg{display:flex;flex-wrap:wrap;gap:5px 14px;font-size:11px;color:${C.dim}}
.lg span{display:inline-flex;align-items:center;gap:5px;white-space:nowrap}
.spot{position:absolute;display:flex;align-items:center;gap:12px;padding:9px 14px;border:1px solid rgba(255,92,114,.45);border-radius:2px;background:linear-gradient(90deg,rgba(255,92,114,.12),rgba(255,92,114,.03));min-width:0}
.spot-k{font-size:10.5px;letter-spacing:.16em;color:${C.dim};white-space:nowrap}
.spot-v{font-size:13px;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.spot-v .mono{font-size:12px}
.spot-n{font-size:11.5px;color:${C.fail};white-space:nowrap;margin-left:auto}
@keyframes hd-flow{to{stroke-dashoffset:-56}}
@keyframes hd-flow2{to{stroke-dashoffset:-120}}
@keyframes hd-spin{to{transform:rotate(360deg)}}
@keyframes hd-pulse{0%,100%{opacity:.5}50%{opacity:1}}
@keyframes hd-sweep{0%{transform:translateX(-30%);opacity:0}15%{opacity:.9}100%{transform:translateX(330%);opacity:0}}
@media (prefers-reduced-motion:reduce){.hud *{animation:none!important}}
`;
export const MARK = `<svg class="hd-mark" viewBox="-13 -13 26 26" aria-hidden="true"><circle r="11" fill="none" stroke="${C.line}" stroke-width="1" opacity=".5"/><path d="${arc(0, 0, 11, -40, 70)}" fill="none" stroke="${C.line}" stroke-width="2"/><path d="${arc(0, 0, 7, 120, 300)}" fill="none" stroke="${C.line}" stroke-width="1.4" opacity=".8"/><circle r="2.6" fill="${C.line}"/></svg>`;
export const topBar = (extra = '') => `<div class="hd-top">${MARK}<div class="hd-ttl">수집 흐름 관제</div><div class="hd-sub">엣지<b>${edges.length}</b>곳 · 선언한 경로<b>${routes.length}</b>개 · 기록 시작 3시간 12분 전</div>${extra}<div class="hd-sp"></div>
<div class="hd-clock">조회<b>${CLOCK}</b></div><div class="hd-btns"><button type="button" class="hd-btn" aria-label="이전 연결"><svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M8 1L2 5l6 4z" fill="currentColor"/></svg></button><button type="button" class="hd-btn on" aria-pressed="true"><svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 1h2v8H2zM6 1h2v8H6z" fill="currentColor"/></svg>자동 넘김</button><button type="button" class="hd-btn" aria-label="다음 연결"><svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 1l6 4-6 4z" fill="currentColor"/></svg></button><button type="button" class="hd-btn"><svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M1.5 1.5l7 7M8.5 1.5l-7 7" stroke="currentColor" stroke-width="1.4"/></svg>닫기</button></div></div>`;
export const legend = () => `<div class="lg">${['ok', 'stale', 'fail', 'skip', 'none'].map((s) => `<span>${gi(s)}${ST_LABEL[s]}</span>`).join('')}</div>`;
export const attRows = () => attention.map((a) => `<div class="at">${gi(a.st, 5)}<div class="at-b"><div class="at-1"><b style="font-weight:500">${esc(a.edge)}</b><span class="${a.st}-c">${ST_LABEL[a.st]}</span></div><div class="at-2 mono">${esc(rname(a.r))}</div><div class="at-3">${esc(a.l1)} · ${esc(a.l2)}</div></div></div>`).join('');
export const recRows = (n, cls = 'rc') => recent.slice(0, n).map((q) => (cls === 'rc'
  ? `<div class="rc${q.st === 'fail' ? ' bad' : ''}">${gi(q.st, 3.6)}<span class="t mono">${q.at}</span><span class="e">${esc(q.edge)}</span><span class="p mono" title="${esc(q.route)}">${esc(q.path)}</span></div>`
  : `<div class="rc2${q.st === 'fail' ? ' bad' : ''}">${gi(q.st, 3.6)}<span class="t mono">${q.at}</span><span class="e">${esc(q.edge)}</span><span class="p mono">${esc(q.route)}</span><span class="z mono">${q.size}</span></div>`)).join('');
export const page = (title, W, H, css, body) => `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
${FONT}
<style>${BASE_CSS}${css}</style>
</helmet>
<div class="hud" style="width:${W}px;height:${H}px">
${body}
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"$preview":{"width":${W},"height":${H}}}'>
class Component extends DCLogic {
renderVals() {
return {};
}
}
</script>
</body>
</html>
`;

// 코어 방향 전체 시안 — 공통: 색 · 기호 · 글꼴 · 바탕 CSS · 아트보드 틀.
export const C = { ok: '#3fe8c8', stale: '#ffb454', fail: '#ff5c72', skip: '#9aabc4', none: '#7890ab', tick: '#51667f', line: '#49bfff', ink: '#d6efff', dim: '#86a9c4', faint: '#7399b8' };
export const ST_LABEL = { ok: '정상', stale: '낡음', fail: '실패', skip: '판정 안 함', none: '기록 없음' };
export const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const f = (n) => String(Math.round(n * 10) / 10);
export const P = (cx, cy, r, a) => [cx + r * Math.sin(a * Math.PI / 180), cy - r * Math.cos(a * Math.PI / 180)];
export const arc = (cx, cy, r, a0, a1) => { const [x0, y0] = P(cx, cy, r, a0), [x1, y1] = P(cx, cy, r, a1); return `M${f(x0)} ${f(y0)}A${r} ${r} 0 ${Math.abs(a1 - a0) > 180 ? 1 : 0} ${a1 > a0 ? 1 : 0} ${f(x1)} ${f(y1)}`; };
export const num = (n) => (n == null ? '—' : Number(n).toLocaleString('en-US'));
export const dur = (ms) => (ms == null ? '—' : ms < 60e3 ? `${Math.round(ms / 1e3)}초` : ms < 3600e3 ? `${Math.round(ms / 60e3)}분` : `${Math.round(ms / 3600e3)}시간`);

/** 상태 기호 — 색만으로 가르지 않는다: 정상 ● · 낡음 ▲ · 실패 ◆ · 판정 안 함 ○ · 기록 없음 ◌ */
export const gsvg = (st, x, y, s = 5) => {
  if (st === 'ok') return `<circle cx="${f(x)}" cy="${f(y)}" r="${f(s)}" fill="${C.ok}"/>`;
  if (st === 'stale') return `<path d="M${f(x)} ${f(y - s * 1.2)}L${f(x + s * 1.15)} ${f(y + s * 0.85)}H${f(x - s * 1.15)}Z" fill="${C.stale}"/>`;
  if (st === 'fail') return `<path d="M${f(x)} ${f(y - s * 1.3)}L${f(x + s * 1.3)} ${f(y)}L${f(x)} ${f(y + s * 1.3)}L${f(x - s * 1.3)} ${f(y)}Z" fill="${C.fail}"/>`;
  if (st === 'skip') return `<circle cx="${f(x)}" cy="${f(y)}" r="${f(s - 0.75)}" fill="none" stroke="${C.skip}" stroke-width="1.5"/>`;
  return `<circle cx="${f(x)}" cy="${f(y)}" r="${f(s - 0.75)}" fill="none" stroke="${C.none}" stroke-width="1.2" stroke-dasharray="2 2"/>`;
};
export const gi = (st, s = 4.5) => `<svg class="gi" width="14" height="14" viewBox="-7 -7 14 14" aria-hidden="true">${gsvg(st, 0, 0, s)}</svg>`;
export const ico = {
  prev: '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M8 1L2 5l6 4z" fill="currentColor"/></svg>',
  next: '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 1l6 4-6 4z" fill="currentColor"/></svg>',
  pause: '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 1h2v8H2zM6 1h2v8H6z" fill="currentColor"/></svg>',
  play: '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M2.5 1l6 4-6 4z" fill="currentColor"/></svg>',
  close: '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M1.5 1.5l7 7M8.5 1.5l-7 7" stroke="currentColor" stroke-width="1.4"/></svg>',
  warn: `<svg width="13" height="13" viewBox="-7 -7 14 14" aria-hidden="true"><path d="M0 -5.6L5.8 4.6H-5.8Z" fill="none" stroke="${C.stale}" stroke-width="1.3"/><path d="M0 -2v3.2M0 2.8v.4" stroke="${C.stale}" stroke-width="1.3"/></svg>`,
};
export const MARK = `<svg class="hd-mark" viewBox="-13 -13 26 26" aria-hidden="true"><circle r="11" fill="none" stroke="${C.line}" stroke-width="1" opacity=".5"/><path d="${arc(0, 0, 11, -40, 70)}" fill="none" stroke="${C.line}" stroke-width="2"/><path d="${arc(0, 0, 7, 120, 300)}" fill="none" stroke="${C.line}" stroke-width="1.4" opacity=".8"/><circle r="2.6" fill="${C.line}"/></svg>`;

export const FONT = '<link href="https://fonts.googleapis.com/css2?family=Rajdhani:wght@400;500;600;700&amp;family=JetBrains+Mono:wght@400;500&amp;family=Noto+Sans+KR:wght@300;400;500;700&amp;display=swap" rel="stylesheet">';
export const BASE_CSS = `
html,body{margin:0;background:#02060c}
.hud{position:relative;box-sizing:border-box;overflow:hidden;color:${C.ink};font-family:"Noto Sans KR","Apple SD Gothic Neo","Malgun Gothic",sans-serif;font-weight:400;font-size:12px;line-height:1.45;
 background:radial-gradient(ellipse 72% 64% at 50% 50%,#0a2138 0%,#051222 46%,#02070e 100%)}
.hud *{box-sizing:border-box}
.hud.grid::before{content:"";position:absolute;inset:0;background-image:radial-gradient(rgba(73,191,255,.11) 1px,transparent 1.3px);background-size:28px 28px;pointer-events:none;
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
.hd-sub{font-size:12px;color:${C.dim};letter-spacing:.03em;white-space:nowrap;min-width:0;overflow:hidden;text-overflow:ellipsis}
.hd-sub b{font-family:"Rajdhani";font-weight:600;font-size:15px;color:${C.ink};margin:0 1px 0 3px}
.hd-sp{flex:1;min-width:0}
.hd-clock{font-size:11.5px;color:${C.dim};white-space:nowrap;display:flex;align-items:baseline;gap:8px}
.hd-clock b{font-family:"Rajdhani";font-size:22px;font-weight:500;color:${C.ink};letter-spacing:.08em}
.hd-clock.lost b{color:${C.stale}} .hd-clock.lost{color:${C.stale}}
.hd-btns{display:flex;gap:6px;flex-wrap:wrap}
.hd-btn{font:inherit;margin:0;cursor:pointer;height:28px;min-width:32px;padding:0 9px;display:inline-flex;align-items:center;justify-content:center;gap:6px;border:1px solid rgba(73,191,255,.34);border-radius:2px;background:rgba(73,191,255,.06);color:${C.ink};font-size:11.5px;white-space:nowrap}
.hd-btn.on{border-color:${C.line};background:rgba(73,191,255,.16);box-shadow:0 0 12px rgba(73,191,255,.25) inset}
.hd-btn[disabled]{cursor:default;color:${C.faint};border-color:rgba(73,191,255,.16);background:transparent}
.hd-btn[disabled][aria-label]{opacity:.38}
.hd-pn{position:absolute}
.hd-h{display:flex;align-items:baseline;gap:8px;font-size:12px;font-weight:500;letter-spacing:.18em;color:#c9ebff;padding-bottom:7px;border-bottom:1px solid rgba(73,191,255,.14);position:relative;margin-bottom:8px;white-space:nowrap}
.hd-h::after{content:"";position:absolute;left:0;bottom:-1px;width:30px;height:1px;background:${C.line};box-shadow:0 0 8px ${C.line}}
.hd-h small{margin-left:auto;font-size:11px;font-weight:400;letter-spacing:.02em;color:${C.faint}}
.hd-h small b{font-family:"Rajdhani";font-size:15px;font-weight:600;color:${C.ink}}
.fail-c{color:${C.fail}} .stale-c{color:${C.stale}} .skip-c{color:${C.skip}} .none-c{color:${C.none}} .ok-c{color:${C.ok}}
.lg{display:flex;flex-wrap:wrap;gap:5px 14px;font-size:11px;color:${C.dim}}
.lg span{display:inline-flex;align-items:center;gap:5px;white-space:nowrap}
.band{display:flex;align-items:center;gap:9px;padding:0 12px;min-height:24px;border:1px solid rgba(255,180,84,.5);border-radius:2px;background:linear-gradient(90deg,rgba(255,180,84,.13),rgba(255,180,84,.03));font-size:12px;color:#ffe2b8;line-height:1.5}
.band svg{flex:none}
@keyframes hd-flow{to{stroke-dashoffset:-56}}
@keyframes hd-spin{to{transform:rotate(360deg)}}
@keyframes hd-pulse{0%,100%{opacity:.5}50%{opacity:1}}
@keyframes hd-run{from{offset-distance:0%}to{offset-distance:100%}}
@media (prefers-reduced-motion:reduce){.hud *{animation:none!important}}
`;
export const legend = () => `<div class="lg">${['ok', 'stale', 'fail', 'skip', 'none'].map((s) => `<span>${gi(s)}${ST_LABEL[s]}</span>`).join('')}</div>`;
/** 아트보드 한 장. root = 맨 바깥 상자의 class · style, expand = 페이지형(세로로 흐름) */
export const page = (title, W, H, css, body, { cls = 'hud grid', style = '', fluid = false } = {}) => `<!doctype html>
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
<div class="${cls}" style="width:${W}px;${fluid ? `min-height:${H}px` : `height:${H}px`};${style}">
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

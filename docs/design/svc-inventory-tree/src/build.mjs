// 시안 빌드(2판 — 지금 화면 v3.132.0 기준). 지금 화면의 컨펌된 시안(../svc-inventory-vcenter-tree/Split*.dc.html)에서
//   스타일 · 위 두 줄 · 오른쪽 칸을 그대로 가져오고, 왼쪽 칸(한 트리)과 도구 줄의 ‘법인별 | 서비스별’ 단추만 바꾼다.
// 쓰는 법: node src/build.mjs <출력 폴더> <만든 시각 ISO>      (끝나면 node check.mjs <출력 폴더> · node preview.mjs <출력 폴더>)
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { render } from './mini.mjs';

const SRC = new URL('.', import.meta.url).pathname;
const REF = SRC + '../../svc-inventory-vcenter-tree/';
const OUT = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href ? process.argv[2] : null;
export const VER = 'v3.132.0';

/* ── 컨펌된 시안에서 잘라 오기 ── */
function cut(name) {
  const h = fs.readFileSync(REF + name + '.dc.html', 'utf8'); const a = h.indexOf('<style>') + 7; const b = h.indexOf('</style>'); const c = h.indexOf('</helmet>') + 9; const d = h.lastIndexOf('</x-dc>');
  if (a < 7 || b < 0 || c < 9 || d < 0) throw new Error(name + ' 의 틀을 읽지 못했다');
  return { css: h.slice(a, b).trim(), body: h.slice(c, d).trim(), link: (h.match(/<link[^>]*>/) || [''])[0] };
}
function divEnd(s, at) { const re = /<div\b|<\/div>/g; re.lastIndex = at; let depth = 0; let m; while ((m = re.exec(s))) { if (m[0] === '</div>') { depth -= 1; if (!depth) return re.lastIndex; } else depth += 1; } throw new Error('div 짝이 맞지 않는다'); }
function split(body, two = true) {
  const a = body.indexOf('<div class="pane"'); if (a < 0) throw new Error('칸을 찾지 못했다'); const ae = divEnd(body, a);
  if (!two) return { pre: body.slice(0, a), left: body.slice(a, ae), post: body.slice(ae) };
  const b = body.indexOf('<div class="pane"', ae); if (b < 0) throw new Error('오른쪽 칸을 찾지 못했다'); const be = divEnd(body, b);
  return { pre: body.slice(0, a), left: body.slice(a, ae), mid: body.slice(ae, b), right: body.slice(b, be), post: body.slice(be) };
}
const SEG = /<span class="seg" role="tablist" aria-label="보는 기준">(?:<span[^>]*>[^<]*<\/span>)+<\/span>/;
const noSeg = (s) => { if (!SEG.test(s)) throw new Error('‘법인별 | 서비스별’ 단추를 찾지 못했다'); return s.replace(SEG, ''); };
const R = Object.fromEntries(['SplitFolder', 'SplitAll', 'SplitCorp', 'SplitSvcAll', 'SplitSvc', 'SplitUnread', 'SplitFind', 'SplitNarrow', 'SplitNarrowTree'].map((n) => [n, cut(n)]));
for (const [n, r] of Object.entries(R)) if (r.body.includes('{{') || r.body.includes('<sc-')) throw new Error(n + ' 에 틀 문법이 섞여 있다');
const BASE_CSS = R.SplitFolder.css; for (const [n, r] of Object.entries(R)) if (r.css !== BASE_CSS) throw new Error(n + ' 의 스타일이 다르다');
export const CSS = BASE_CSS + '\n' + fs.readFileSync(SRC + 'style.css', 'utf8').trim();
export const LINK = R.SplitFolder.link;
const WRAP_FONT = (R.SplitFolder.body.match(/font-family: ([^;]+);/) || [])[1];

/* ── 예시 자료 — 컨펌된 시안의 왼쪽 칸에서 이름 · 수 · 색을 뽑는다 ── */
const num = (t) => { const v = Number(String(t).replace(/,/g, '').trim()); return Number.isFinite(v) && String(t).trim() !== '' ? v : null; };
function leftRows(left) {
  return [...left.matchAll(/<div class="(r(?: [a-z]+)*)"[^>]*>(.*?)<\/div>/gs)].map(([, cls, inner]) => ({
    cls, n: (inner.match(/class="nm" title="([^"]*)"/) || [])[1], color: (inner.match(/class="sq" style="background: (#[0-9a-fA-F]+)"/) || [])[1] || '',
    cts: [...inner.matchAll(/class="ct"[^>]*>([^<]*)</g)].map((x) => x[1].trim()), warn: (inner.match(/class="w"[^>]*>([^<]*)</) || [])[1] || '' }));
}
/** total 을 weights 비율로 나눈다(합이 total 이 되게 — 큰 나머지 순). */
function share(total, weights) {
  const sum = weights.reduce((a, b) => a + b, 0) || 1; const raw = weights.map((w) => (total * w) / sum); const out = raw.map(Math.floor); let left = total - out.reduce((a, b) => a + b, 0);
  raw.map((v, i) => [v - Math.floor(v), i]).sort((x, y) => y[0] - x[0]).forEach(([, i]) => { if (left > 0) { out[i] += 1; left -= 1; } }); return out;
}
const SVC_ROWS = leftRows(split(R.SplitSvcAll.body).left).map((r) => ({ n: r.n, color: r.color, places: num(r.cts[0].replace('법인', '')), vm: num(r.cts[1]) }));
const SVC = Object.fromEntries(SVC_ROWS.map((s) => [s.n, s]));
// 서비스가 있는 법인(읽은 법인의 순번 — ‘법인 N’ 수와 맞춘 예시). 20.Commerce 는 컨펌된 시안(SplitSvc 의 법인 표)의 아홉 곳 · 수 · vCenter 이름 그대로.
const HAS = { '20.Commerce': [0, 1, 2, 3, 4, 5, 6, 7, 8], '10.Platform': [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], '40.Internal': [0, 1, 2, 3, 4, 5, 9, 12, 13, 14, 15], '30.Data': [0, 1, 2, 4, 6, 10, 16], '90.Sandbox': [0, 1, 3, 8, 11, 17], '50.Analytics': [1, 2, 4], '60.Media': [1, 5] };
for (const [k, v] of Object.entries(HAS)) if (!SVC[k] || SVC[k].places !== v.length) throw new Error('서비스 ‘' + k + '’ 의 법인 수가 컨펌된 시안과 다르다');
const COMMERCE = { 'KR-Central 법인': ['vcenter-kr-central-01', 212], 'EU-West 법인': ['vcenter-eu-west-01', 198], 'US-East 법인': ['vcenter-us-east-01', 176], 'EU-Central 법인': ['vcenter-eu-central-01', 161], 'IN-West 법인': ['vcenter-in-west-02', 143],
  'AP-South 법인': ['vcenter-ap-south-01', 118], 'CN-North 법인': ['vcenter-cn-north-01', 92], 'KR-South 법인': ['vcenter-kr-south-01', 64], 'AP-Southeast 법인': ['vcenter-ap-southeast-01', 50] };
{ const t = R.SplitSvc.body.replace(/<svg[\s\S]*?<\/svg>/g, '›').replace(/<[^>]+>/g, '|').replace(/\s*\|[\s|]*/g, '|');
  for (const [c, [vc, vm]] of Object.entries(COMMERCE)) if (!t.includes(c + '|' + vc + ' › 20.Commerce|') || !t.includes('|' + vm + '|')) throw new Error(c + ' 의 20.Commerce 가 컨펌된 시안과 다르다');
  if (Object.values(COMMERCE).reduce((a, x) => a + x[1], 0) !== SVC['20.Commerce'].vm) throw new Error('20.Commerce 의 합이 다르다'); }
// 작은 서비스 둘은 폴더 합이 서비스 수와 같게 고정한다(50.Analytics 97 · 60.Media 79). 나머지는 비율로 나눈 예시 — 컨펌된 시안의 법인 합(3,417)과 서비스 합(3,602)이 서로 달라 다 맞출 수는 없다.
const FIXED = { 'EU-West 법인': { '50.Analytics': 38, '60.Media': 46 }, 'EU-Central 법인': { '50.Analytics': 36 }, 'US-East 법인': { '50.Analytics': 23 }, 'AP-South 법인': { '60.Media': 33 } };
const leaf = (names, vms, bms) => names.map((n, i) => ({ n, vm: vms[i], bm: bms[i] }));
const kids = (total, bm, names, w) => leaf(names, share(total, w), share(bm, w));
const KR_FOLDERS = ['10.Platform', '20.Commerce', '30.Data', '40.Internal', '90.Sandbox'];
const KR = [   // 컨펌된 시안(SplitFolder)의 왼쪽 칸 그대로 + 그 시안에 없는 하위 줄(지어낸 예시)
  { n: 'vcenter-kr-central-01', kind: 'vc', vm: 534, bm: 38, ch: [
    { n: '10.Platform', vm: 148, bm: 12, ch: kids(148, 12, ['K8s', 'Gateway', 'Auth', 'Monitoring'], [61, 37, 29, 21]) },
    { n: '20.Commerce', vm: 212, bm: 9, ch: [{ n: 'Web', vm: 74, bm: 0 }, { n: 'Order', vm: 52, bm: 3, ch: kids(52, 3, ['Order-API', 'Order-Worker'], [31, 21]) }, { n: 'Payment', vm: 38, bm: 4, ch: kids(38, 4, ['Gateway', 'Ledger'], [22, 16]) }, { n: 'Search', vm: 31, bm: 2 }, { n: 'Batch', vm: 17, bm: 0 }] },
    { n: '30.Data', vm: 84, bm: 11, ch: kids(84, 11, ['Warehouse', 'Stream'], [47, 37]) },
    { n: '40.Internal', vm: 57, bm: 4, ch: kids(57, 4, ['Groupware', 'Wiki'], [34, 23]) },
    { n: '90.Sandbox', vm: 33, bm: 2, ch: kids(33, 2, ['Dev', 'QA'], [20, 13]) }] },
  { n: 'vcenter-kr-central-02', kind: 'vc', vm: 147, bm: 13, ch: kids(147, 13, ['10.Platform', '30.Data', '40.Internal', '90.Sandbox'], [62, 41, 28, 16]) },
  { n: 'vcenter-kr-central-dr', kind: 'vc', vm: 55, bm: 4, ch: kids(55, 4, ['10.Platform', '30.Data'], [34, 21]) },
];
function makeData() {
  const rows = leftRows(split(R.SplitAll.body).left).filter((r) => r.cls.includes('cpr'));
  if (rows.length !== 20 || rows[0].n !== 'KR-Central 법인') throw new Error('컨펌된 시안의 법인 줄이 예상과 다르다');
  const read = rows.filter((r) => num(r.cts[0]) != null && r.n !== '법인 미지정'); const restBm = share(200, read.slice(1).map((r) => num(r.cts[0])).concat(num(rows.find((r) => r.n === '법인 미지정').cts[0])));
  let ri = 0;
  const corps = rows.map((r) => {
    const vm = num(r.cts[0]); const slug = r.n.replace(/ 법인$/, '').toLowerCase();
    if (vm == null) return { n: r.n, color: r.color, kind: 'corp', off: true, warn: r.warn || '읽지 못함', vm: 0, bm: 0, ch: [{ n: 'vcenter-' + slug + '-01', kind: 'vc', off: true, warn: '읽지 못함', vm: 0, bm: 0 }] };
    if (r.n === 'KR-Central 법인') { ri += 1; return { n: r.n, color: r.color, kind: 'corp', vm, bm: 55, ch: KR }; }
    const none = r.n === '법인 미지정'; const idx = none ? -1 : ri; if (!none) ri += 1; const bm = restBm[none ? restBm.length - 1 : idx - 1];
    if (none) return { n: r.n, color: r.color, kind: 'corp', none, vm, bm, ch: [{ n: 'vcenter-lab-01', kind: 'vc', vm, bm, ch: kids(vm, bm, ['10.Platform', '90.Sandbox'], [3, 2]) }] };
    const cm = COMMERCE[r.n]; const names = SVC_ROWS.map((x) => x.n).filter((k) => k !== '20.Commerce' && HAS[k].includes(idx)).sort(); const rest = vm - (cm ? cm[1] : 0); const cmBm = cm ? Math.round((bm * cm[1]) / vm) : 0;
    const fx = FIXED[r.n] || {}; const free = names.filter((k) => !(k in fx)); const fv = share(rest - Object.values(fx).reduce((x, y) => x + y, 0), free.map((k) => SVC[k].vm));
    const vms = names.map((k) => (k in fx ? fx[k] : fv[free.indexOf(k)])); const bms = share(bm - cmBm, vms); const others = names.map((k, i) => ({ n: k, vm: vms[i], bm: bms[i] })); if (!cm) return { n: r.n, color: r.color, kind: 'corp', vm, bm, vcn: 'vcenter-' + slug + '-01', ch: others };
    const sub = r.n === 'EU-West 법인' ? kids(cm[1], cmBm, ['Web', 'Order', 'Payment', 'Search', 'Batch'], [71, 48, 21, 34, 24]) : undefined;   // Payment 21 — 찾기 시안의 둘째 줄
    const com = { n: '20.Commerce', vm: cm[1], bm: cmBm, ch: sub };
    if (cm[0].endsWith('-02')) return { n: r.n, color: r.color, kind: 'corp', vm, bm, ch: [{ n: 'vcenter-' + slug + '-01', kind: 'vc', vm: rest, bm: bm - cmBm, ch: others }, { n: cm[0], kind: 'vc', vm: cm[1], bm: cmBm, ch: [com] }] };
    return { n: r.n, color: r.color, kind: 'corp', vm, bm, vcn: cm[0], ch: [...others, com].sort((x, y) => (x.n < y.n ? -1 : 1)) };   // vCenter 하나뿐 — 법인 줄과 한 줄(지금 코드의 규칙)
  });
  const svcBm = share(255, SVC_ROWS.map((s) => s.vm)); const svcs = SVC_ROWS.map((s, i) => ({ ...s, bm: svcBm[i] }));
  const krOf = (k, f) => KR.reduce((a, vc) => a + (vc.ch.find((x) => x.n === k)?.[f] || 0), 0); const krSum = KR_FOLDERS.map((k) => krOf(k, 'vm')); const krBm = KR_FOLDERS.map((k) => krOf(k, 'bm'));
  const corpSvcs = { 'KR-Central 법인': KR_FOLDERS.map((k, i) => ({ n: k, color: SVC[k].color, vm: krSum[i], bm: krBm[i] })).sort((a, b) => b.vm - a.vm) };
  return { corps, svcs, corpSvcs, nCorp: corps.filter((c) => !c.none).length };
}
export const DATA = makeData();
const K = 'C/KR-Central 법인'; const V1 = K + '/vcenter-kr-central-01'; const F = V1 + '/20.Commerce';
const REFS = { folder: F, corp: K, svc: 'S/20.Commerce', unread: 'C/AP-Northeast 법인' };

/* ── 틀 ── */
const svg = (d, s = 14, w = 1.8) => `<svg aria-hidden="true" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" style="flex: none">${d}</svg>`;
const IC = {
  CHEV_DOWN: svg('<path d="m6 9 6 6 6-6"/>', 12, 2.4), CHEV_RIGHT: svg('<path d="m9 6 6 6-6 6"/>', 12, 2.4),
  I_FOLDER: svg('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>'),
  I_NET: svg('<rect x="3" y="4" width="18" height="6" rx="1.5"/><rect x="3" y="14" width="18" height="6" rx="1.5"/><path d="M7 7h.01M7 17h.01"/>'),
  I_LAYERS: svg('<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>', 15), I_CORP: svg('<path d="M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16M16 9h2a2 2 0 0 1 2 2v10M2 21h20M8 7h4M8 11h4M8 15h4"/>', 15),
  I_NET15: svg('<rect x="3" y="4" width="18" height="6" rx="1.5"/><rect x="3" y="14" width="18" height="6" rx="1.5"/><path d="M7 7h.01M7 17h.01"/>', 15),
  I_DEV: svg('<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>'),
};
for (const k of ['CHEV_DOWN', 'CHEV_RIGHT', 'I_FOLDER', 'I_NET']) if (!R.SplitFolder.body.includes(IC[k])) throw new Error(k + ' 아이콘이 컨펌된 시안의 것과 다르다');
const TREE = fs.readFileSync(SRC + 'tree.html', 'utf8').trim().replace(/<!--(\w+)-->/g, (_, k) => { if (!IC[k]) throw new Error('아이콘 없음: ' + k); return IC[k]; });
export const PANE_W = 336;   // 왼쪽 칸의 안쪽 폭(컨펌된 값 — 2026-12-25 결정 9. 지금 화면은 320)
const HINT = '<div style="padding: 8px 12px; border-top: 1px solid #1b2740; font-size: 12px; color: #8b9bb4; flex: none">줄을 누르면 닫히고 아래에 그 자원이 나옵니다</div>';
const leftTpl = (how = '') => `<div class="pane" style="${how === 'narrow' ? 'margin-top: 6px; flex: 1 1 0' : how === 'panel' ? 'height: 468px' : 'flex: 0 0 ' + PANE_W + 'px'}">
<div class="ph"><span style="flex: 1 1 auto">탐색</span><span style="font-weight: 400; color: #8b9bb4">{{ unit }}</span></div>
<div class="sc" style="flex: 1 1 0; min-height: 0; padding: ${how === 'narrow' ? '6px 4px' : '6px 4px 6px 6px'}">
${TREE}
</div>${how === 'narrow' ? HINT : ''}
</div>`;
const RIGHTS = [['rAll', 'SplitAll'], ['rFolder', 'SplitFolder'], ['rCorp', 'SplitCorp'], ['rSvcAll', 'SplitSvcAll'], ['rSvc', 'SplitSvc'], ['rUnread', 'SplitUnread']];
const rightTpl = () => `<div style="flex: 1 1 0; min-width: 0; min-height: 0; display: flex; flex-direction: column">
<sc-if value="{{ hasNote }}" hint-placeholder-val="{{ false }}"><div class="mk"><b>시안 주석</b> · {{ note }}</div></sc-if>
${RIGHTS.map(([k, n]) => `<sc-if value="{{ ${k} }}" hint-placeholder-val="{{ ${k === 'rFolder'} }}">${split(R[n].body).right}</sc-if>`).join('\n')}
</div>`;

/* ── 로직(눌러 보는 판 · 정적 그림 모두 같은 것으로 줄을 만든다) ── */
const LOGIC = fs.readFileSync(SRC + 'logic.js', 'utf8').trim();
export const logicFor = (init, cfg, data = DATA) => LOGIC.replace('__INIT__', () => JSON.stringify(init)).replace('__CFG__', () => JSON.stringify(cfg)).replace('__DATA__', () => JSON.stringify(data));
export function component(init, cfg, data = DATA) {
  class DCLogic { constructor() { this.props = {}; } setState(p) { this.state = { ...this.state, ...(typeof p === 'function' ? p(this.state) : p) }; } }
  return new (new Function('DCLogic', logicFor(init, cfg, data) + '\nreturn Component;')(DCLogic))();
}
export const cfgOf = (o = {}) => ({ view: 'all', corp: '', refs: REFS, ...o });
const openTo = { [K]: true, [V1]: true, [F]: true };
const ST = {
  folder: { sel: F, open: { S: false, C: true, ...openTo } },
  first: { sel: 'C', open: { S: false, C: true } },
  svc: { sel: 'S/20.Commerce', open: { S: true, C: true } },
};
const staticLeft = (st, cfg, how, data) => render(leftTpl(how), component(st, cfgOf(cfg), data).renderVals());

/* ── 보드 ── */
const page = (title, body, script, props) => `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<title>${title}</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
${LINK}
<style>
${CSS}
</style>
</helmet>
${body}
</x-dc>
<script type="text/x-dc" data-dc-script data-props='${JSON.stringify(props)}'>
${script}
</script>
</body>
</html>
`;
const EMPTY = 'class Component extends DCLogic {\nrenderVals() {\nreturn {};\n}\n}';
function live(refName, st) { const P = split(noSeg(R[refName].body)); return { body: P.pre + leftTpl() + P.mid + rightTpl() + P.post, script: logicFor(st, cfgOf()), init: st }; }
/** 미리 보기 · 검사용 — 보드의 본문을 값으로 푼 정적 HTML(눌러 보는 판은 st 상태로). */
export function staticBody(b, st) { const m = b.make(); return m.init ? render(m.body, component(st || m.init, cfgOf()).renderVals()) : m.body; }
function still(refName, left) { const P = split(noSeg(R[refName].body)); return { body: P.pre + left + P.mid + P.right + P.post, script: EMPTY }; }
function foundLeft() {   // 찾는 중 — 찾은 줄은 컨펌된 시안 그대로, 머리 글과 수의 모양(알약)만 바뀐다
  let l = split(R.SplitFind.body).left; const was = '지우면 폴더 구조로 돌아갑니다'; if (!l.includes(was) || !l.includes('class="ct"')) throw new Error('찾는 중 시안의 왼쪽 칸이 예상과 다르다');
  const wide = 'class="pane" style="flex: 0 0 320px"'; if (!l.includes(wide)) throw new Error('찾는 중 시안의 칸 폭이 예상과 다르다');
  const gt = '<div style="padding: 9px 10px 4px; font-size: 11.5px; color: #8b9bb4; font-weight: '; if (l.split(gt).length < 3) throw new Error('찾는 중 시안의 묶음 제목이 예상과 다르다');   // 묶음 제목의 높이를 정해 둔다(30px — 지금 화면의 .svp-gt 와 같다. 글꼴에 따라 달라지지 않게)
  return l.replace(wide, `class="pane" style="flex: 0 0 ${PANE_W}px"`).replace(was, '지우면 트리로 돌아갑니다').replace(/<span class="ct">([^<]+)<\/span>/g, '<span class="pl">$1</span>').split(gt).join('<div style="box-sizing: border-box; height: 30px; padding: 9px 10px 4px; font-size: 11.5px; line-height: 17px; color: #8b9bb4; font-weight: ');
}
function narrowTree() { const b = noSeg(R.SplitNarrowTree.body); const P = split(b, false); return { body: P.pre + staticLeft(ST.folder, {}, 'narrow') + P.post, script: EMPTY }; }

/* 상태 그림 — 트리 칸만 열한 가지 */
function statesBoard() {
  const panel = (no, title, text, pane) => `<div><div class="stc"><b>${no} ${title}</b>${text}</div>${pane}</div>`;
  const P = (st, cfg, data) => staticLeft(st, cfg, 'panel', data);
  // ④ 길게 내려 본 모습 — 머리 두 줄이 위에 붙은 그림(정적 그림이라 줄을 잘라 붙였다)
  const deep = component({ sel: F + '/Payment', open: { S: true, C: true, ...openTo, [F + '/Payment']: true } }, cfgOf()); const dv = deep.renderVals(); const at = dv.rows.findIndex((r) => r.id === F + '/Order');
  const stuck = render(leftTpl('panel'), { ...dv, rows: [dv.rows.find((r) => r.id === 'S'), dv.rows.find((r) => r.id === 'C'), ...dv.rows.slice(at)] });
  // ⑦ 읽지 못함 — 법인 몇 곳만 추린 모습 · 일부만 읽은 서비스 하나
  const few = ['KR-Central 법인', 'AP-Northeast 법인', 'CN-North 법인', '법인 미지정']; const d7 = { ...DATA, corps: DATA.corps.filter((c) => few.includes(c.n)), svcs: DATA.svcs.map((s) => (s.n === '30.Data' ? { ...s, part: true } : s)) };
  // ⑧ 찾는 중 — 서비스도 찾는다(제안)
  const mk = (t) => t.replace(/media/i, (m) => `<mark style="background: rgba(252,211,77,.28); color: inherit; border-radius: 3px">${m}</mark>`);
  const fr = (icon, name, path, pill, sel) => `<div class="r${sel ? ' sel' : ''}" style="height: 46px; padding-left: 10px; gap: 9px"><span class="fo">${icon}</span><span class="nm" style="line-height: 1.3"><span style="display: block; overflow: hidden; text-overflow: ellipsis">${mk(name)}</span><span style="display: block; font-size: 11.5px; color: #8b9bb4; font-weight: 400; overflow: hidden; text-overflow: ellipsis">${path}</span></span>${pill ? `<span class="pl">${pill}</span>` : ''}</div>`;
  const gt = (t, dim) => `<div style="box-sizing: border-box; height: 30px; padding: 9px 10px 4px; font-size: 11.5px; line-height: 17px; color: #8b9bb4; font-weight: ${dim ? 400 : 600}">${t}</div>`;   // 높이 30px — 지금 화면의 묶음 제목(.svp-gt)과 같다(글꼴에 따라 달라지지 않게)
  const mediaAt = (corp) => String(DATA.corps.find((c) => c.n === corp).ch.find((f) => f.n === '60.Media').vm);
  const found = `<div class="pane" style="height: 468px"><div class="ph"><span style="flex: 1 1 auto">찾은 것 6</span><span style="font-weight: 400; color: #8b9bb4">지우면 트리로 돌아갑니다</span></div><div class="sc" style="flex: 1 1 0; min-height: 0; padding: 6px 4px 6px 6px">`
    + gt('서비스 1') + fr(IC.I_LAYERS.replace('width="15" height="15"', 'width="14" height="14"'), '60.Media', '서비스 · 법인 2곳의 이름이 같은 폴더', '79', true)
    + gt('폴더 2') + fr(IC.I_FOLDER, '60.Media', 'EU-West 법인 › vcenter-eu-west-01', mediaAt('EU-West 법인')) + fr(IC.I_FOLDER, '60.Media', 'AP-South 법인 › vcenter-ap-south-01', mediaAt('AP-South 법인'))
    + gt('장비 3') + fr(IC.I_DEV, 'euw-media-enc-01', 'EU-West 법인 › vcenter-eu-west-01 › 60.Media', '') + fr(IC.I_DEV, 'euw-media-enc-02', 'EU-West 법인 › vcenter-eu-west-01 › 60.Media', '') + fr(IC.I_DEV, 'aps-media-cdn-01', 'AP-South 법인 › vcenter-ap-south-01 › 60.Media', '')
    + '</div></div>';
  // ⑨ 법인 묶음이 없을 때 — vCenter 가 맨 위 줄이다(법인 목록을 읽지 못했거나 법인을 정하지 않은 포탈). 서비스의 '있는 곳' 도 vCenter 로 센다
  const vcsK = DATA.corps.find((c) => c.n === 'KR-Central 법인').ch; const lab = DATA.corps.find((c) => c.none).ch[0]; const flatVcs = [...vcsK, lab]; const by = new Map();
  for (const v of flatVcs) for (const f of v.ch || []) { const e = by.get(f.n) || { n: f.n, vm: 0, bm: 0, places: 0 }; e.vm += f.vm; e.bm += f.bm || 0; e.places += 1; by.set(f.n, e); }
  const VC3 = ['#3b82f6', '#0d9488', '#9887ef']; const d9 = { corps: flatVcs, svcs: [...by.values()].sort((a, b) => b.vm - a.vm).map((s, i) => ({ ...s, color: VC3[i % 3] })), corpSvcs: {}, nCorp: flatVcs.length };
  // ⑩ 가져온 것이 아직 없을 때 — 머리는 그대로 두고 그 아래에 지금 화면의 빈 글을 적는다(vCenter 가 하나도 없는 포탈 — 법인 묶음도 없으므로 둘째 머리는 ‘vCenter별’)
  const none = P({ sel: 'C', open: { S: true, C: true } }, { flat: true }, { corps: [], svcs: [], corpSvcs: {}, nCorp: 0 }); const g2 = '<div class="ln gh g2">'; const tail = '\n</div>\n</div>';
  if (none.split(g2).length !== 2 || !none.endsWith(tail)) throw new Error('빈 상태의 틀이 예상과 다르다');
  const en = (t) => `<div class="en">${t}</div>\n`; const blank = none.slice(0, -tail.length).replace(g2, en('이름이 같은 폴더를 모을 서비스가 없습니다') + g2) + '\n' + en('아직 가져온 폴더가 없습니다').trimEnd() + tail;
  // ⑪ 서비스를 아직 알 수 없을 때 — 서비스는 vCenter 의 1단계 폴더에서 나온다. 하나도 없는데 값을 받지 못한 vCenter 가 있으면 ‘0개 · 없습니다’ 가 아니라 ‘—’ 와 까닭이다
  const lostCorp = (n, color) => ({ n, color, kind: 'corp', off: true, warn: '읽지 못함', vm: 0, bm: 0, ch: [{ n: 'vcenter-' + n.split(' ')[0].toLowerCase() + '-01', kind: 'vc', off: true, warn: '읽지 못함', vm: 0, bm: 0 }] });
  const unk0 = P({ sel: 'C', open: { S: true, C: true } }, {}, { corps: [lostCorp('KR-Central 법인', '#3b82f6'), lostCorp('EU-West 법인', '#0d9488')], svcs: [], corpSvcs: {}, nCorp: 2 });
  if (unk0.split('>0개<').length !== 2 || unk0.split(g2).length !== 2) throw new Error('서비스를 알 수 없는 상태의 틀이 예상과 다르다');
  const unk = unk0.replace('>0개<', '>—<').replace('title="이름이 같은 폴더를 모은 서비스"', 'title="서비스를 알 수 없습니다 — vCenter 읽지 못함"').replace(g2, en('서비스를 알 수 없습니다 — vCenter 읽지 못함') + g2);
  const cells = [
    panel('①', '처음 들어온 모습', '‘법인별’ 은 펴고 ‘서비스별’ 은 접어 둡니다. ‘법인별’ 머리를 고른 것으로 시작해 오른쪽에 전체 요약이 나옵니다(지금 처음 화면과 같은 내용).', P(ST.first)),
    panel('②', '‘서비스별’ 을 펴고 서비스를 고름', '‘서비스별’ 아래는 지금의 서비스 목록 그대로(이름 · ‘법인 N’ · 수). 고른 줄은 지금처럼 파란 테두리, 알약도 파랗게.', P(ST.svc)),
    panel('③', '둘 다 접은 모습', '머리의 화살표는 접기 · 펴기만 합니다. 머리 글을 누르면 그 묶음의 전체 보기가 오른쪽에 나오고, 접혀 있었으면 펴집니다.', P({ sel: 'C', open: { S: false, C: false } })),
    panel('④', '길게 내려 본 모습', '머리 두 줄은 스크롤해도 위에 붙어 있습니다. 붙은 머리를 누르면 그 묶음의 전체 보기로 가고(지금의 ‘법인별 | 서비스별’ 단추가 하던 일), 묶음의 줄이 화면 밖이면 첫 줄로 스크롤합니다. 접어도 보던 줄은 되도록 제자리에 둡니다.', stuck),
    panel('⑤', '법인 고르기로 한 법인만 볼 때', '지금처럼 그 법인 것만 남습니다 — ‘서비스별’ 은 그 법인의 서비스(‘법인 N’ 글 없음), ‘법인별’ 은 그 법인의 vCenter · 폴더. 머리 오른쪽에 법인 이름.', P({ sel: 'C', open: { S: true, C: true, 'C/vcenter-kr-central-01': true } }, { corp: 'KR-Central 법인' })),
    panel('⑥', '보기 = ‘물리 서버만’', '지금처럼 수가 물리 서버 수로 바뀌고 칸 머리의 오른쪽 글이 ‘물리 서버’ 가 됩니다. 알약 모양은 같습니다.', P({ sel: 'C', open: { S: true, C: true } }, { view: 'bm' })),
    panel('⑦', '읽지 못한 곳 · 일부만 읽은 수', '읽지 못한 줄은 알약 없이 ‘—’ 와 노란 글(지금과 같음). 일부만 읽은 서비스의 수(지금은 점선 밑줄)는 점선 알약. <em>법인 네 곳만 추린 그림입니다.</em>', P({ sel: 'C/AP-Northeast 법인', open: { S: true, C: true, 'C/AP-Northeast 법인': true } }, {}, d7)),
    panel('⑧', '찾는 중 — 맨 위에 ‘서비스’ 묶음', '찾은 것이 트리 자리에 나옵니다(지금과 같음). 지금은 폴더 · 장비만 찾습니다 — 서비스 이름도 함께 찾습니다(‘media’ 를 찾은 예).', found),
    panel('⑨', '법인 묶음이 없을 때', '법인 목록을 읽지 못했거나 정하지 않았으면 vCenter 가 맨 위 줄입니다 — 둘째 머리는 ‘vCenter별’, 서비스의 ‘있는 곳’ 도 vCenter 수. 법인이 하나뿐인 포탈도 머리는 ‘vCenter별’ 입니다(서비스 줄은 지금처럼 ‘법인 1’).', P({ sel: 'C', open: { S: true, C: true, 'C/vcenter-kr-central-01': true } }, { flat: true }, d9)),
    panel('⑩', '가져온 것이 아직 없을 때', '머리는 그대로 두고 그 아래에 지금 화면의 빈 글을 적습니다. 수는 읽어서 0 인 것이라 ‘0개’ · ‘0곳’ 입니다. <em>둘 다 편 그림입니다(처음에는 ‘서비스별’ 이 접혀 있습니다).</em>', blank),
    panel('⑪', '서비스를 알 수 없을 때', '서비스가 하나도 없는데 값을 받지 못한 vCenter 가 있으면 ‘0개’ 가 아니라 ‘—’ 와 까닭(읽지 못함 · 첫 수집 전 · 수집 꺼짐 …)을 적습니다. 오른쪽 칸도 같은 말을 합니다. <em>둘 다 편 그림입니다.</em>', unk),
  ];
  const body = `<div style="box-sizing: border-box; background: #0a0e17; color: #e6edf6; font-family: ${WRAP_FONT}; font-size: 14px; -webkit-font-smoothing: antialiased; padding: 24px 20px 28px">
<h1 style="margin: 0 0 4px; font-size: 19px; font-weight: 700; letter-spacing: -.015em">왼쪽 트리 — 상태 열한 가지</h1>
<div style="font-size: 12.5px; color: #9fb0c9; margin-bottom: 18px">트리 칸(폭 ${PANE_W}px)만 그렸습니다 · 이름과 수는 예시 · <span style="color: #f9a8d4">분홍 글 = 시안 주석(구현하지 않음)</span></div>
<div class="stg">${cells.join('\n')}</div>
</div>`;
  return { body, script: EMPTY };
}

export const BOARDS = [
  { file: 'Main.dc.html', title: `한 트리 — 폴더를 고른 화면 (${VER} 기준 · 1440 · 눌러 보기)`, w: 1440, h: 900, live: true, make: () => live('SplitFolder', ST.folder) },
  { file: 'MainFirst.dc.html', title: '한 트리 — 처음 들어온 화면 (1440 · 눌러 보기)', w: 1440, h: 900, live: true, make: () => live('SplitAll', ST.first) },
  { file: 'MainSvc.dc.html', title: '한 트리 — 서비스를 고른 화면 (1440 · 눌러 보기)', w: 1440, h: 900, live: true, make: () => live('SplitSvc', ST.svc) },
  { file: 'MainFind.dc.html', title: '한 트리 — 찾는 중 (1440)', w: 1440, h: 900, make: () => still('SplitFind', foundLeft()) },
  { file: 'States.dc.html', title: '한 트리 — 왼쪽 트리 상태 열한 가지', w: 1860, h: 1900, make: statesBoard },
  { file: 'Narrow.dc.html', title: '한 트리 400px — 트리 칸을 접은 화면', w: 400, h: 816, make: () => ({ body: noSeg(R.SplitNarrow.body), script: EMPTY }) },
  { file: 'NarrowTree.dc.html', title: '한 트리 400px — 트리 칸을 편 화면', w: 400, h: 816, make: narrowTree },
];
// 지금 화면 캡처(목 서버 v3.132.0 · DATA_SOURCE=mock · 포탈 틀 포함 1440×1000 · 400×900 · 원본 그림은 저장소에 두지 않는다 — 다시 찍는 법은 README) — 그림 한 장짜리 보드. 그림 주소는 src/blobs.json(캔버스에 올린 뒤의 주소)
export const SHOTS = [
  { file: 'Current.dc.html', title: `⓪ 지금 화면 — 법인별 · 폴더를 고름 (${VER} · 1440)`, w: 1440, h: 1000, src: '__BLOB_NOW_CORP__', alt: '지금의 서비스 인벤토리 화면. 도구 줄 맨 앞에 ‘법인별 | 서비스별’ 단추가 있고, 왼쪽 칸에 법인 · 폴더 트리, 오른쪽 칸에 고른 폴더의 요약과 서버 표가 있다.' },
  { file: 'CurrentSvc.dc.html', title: `⓪ 지금 화면 — 서비스별 · 서비스를 고름 (${VER} · 1440)`, w: 1440, h: 1000, src: '__BLOB_NOW_SVC__', alt: '지금의 서비스 인벤토리 화면에서 ‘서비스별’ 을 고른 모습. 왼쪽 칸이 서비스 목록으로 바뀌고 오른쪽 칸에 고른 서비스의 법인별 요약이 있다.' },
  { file: 'CurrentNarrow.dc.html', title: `⓪ 지금 화면 — 400px · 폴더를 고름 (${VER})`, w: 400, h: 900, src: '__BLOB_NOW_NARROW__', alt: '지금의 서비스 인벤토리 화면을 400px 폭으로 본 모습. 도구 단추가 두 줄이다 — 첫 줄에 ‘법인별 | 서비스별’ 단추와 법인 고르기, 둘째 줄에 보기와 추가 자료. 그 아래 찾기 칸, 경로 단추, 요약 칸, 서버 표가 있다.' },
  { file: 'CurrentNarrowTree.dc.html', title: `⓪ 지금 화면 — 400px · 폴더 칸을 폄 (${VER})`, w: 400, h: 900, src: '__BLOB_NOW_NARROW_TREE__', alt: '지금의 서비스 인벤토리 화면을 400px 폭으로 보고 경로 단추를 눌러 폴더 칸을 편 모습. 칸 머리에 ‘법인 · vCenter · 폴더’ 가 적혀 있고 법인 줄 아래에 폴더 줄이 있다. 오른쪽에 수가 맨 글자로 적혀 있다.' },
];

if (OUT) {
  fs.mkdirSync(OUT, { recursive: true });
  let blobs = {}; try { blobs = JSON.parse(fs.readFileSync(SRC + 'blobs.json', 'utf8')); } catch { /* 올리기 전 */ }
  const made = [];
  for (const b of BOARDS) { const m = b.make(); fs.writeFileSync(OUT + '/' + b.file, page(b.title, m.body, m.script, { $preview: { width: b.w, height: b.h } })); made.push({ file: b.file, title: b.title, w: b.w, h: b.h, live: !!b.live, init: m.init || null }); }
  for (const s of SHOTS) {
    const src = blobs[s.src] || s.src;
    fs.writeFileSync(OUT + '/' + s.file, page(s.title, `<div style="width: ${s.w}px; height: ${s.h}px; overflow: hidden; background: #0a0e17">\n<img src="${src}" alt="${s.alt}" style="display: block; width: ${s.w}px; height: ${s.h}px">\n</div>`, EMPTY, { $preview: { width: s.w, height: s.h } }));
  }
  // 캔버스 — 왼쪽 열 = 지금 화면 · 1행: 지금 | 새 시안(폴더 고름) | 처음 화면 · 2행: 지금(서비스별) | 새 시안(서비스 고름) | 찾는 중 · 3행: 지금 400px 둘 | 새 400px 둘 | 상태
  const Y2 = 1160; const Y3 = 2320; const X2 = 1520; const X3 = 3040;
  const pos = { 'Current.dc.html': [0, 0], 'Main.dc.html': [X2, 0], 'MainFirst.dc.html': [X3, 0], 'CurrentSvc.dc.html': [0, Y2], 'MainSvc.dc.html': [X2, Y2], 'MainFind.dc.html': [X3, Y2],
    'CurrentNarrow.dc.html': [0, Y3], 'CurrentNarrowTree.dc.html': [480, Y3], 'Narrow.dc.html': [X2, Y3], 'NarrowTree.dc.html': [X2 + 480, Y3], 'States.dc.html': [X3, Y3] };
  const boards = {};
  for (const b of [...BOARDS, ...SHOTS]) { const [x, y] = pos[b.file]; boards[b.file] = { x, y, w: b.w, h: b.h, title: b.title }; if (b.live) boards[b.file].is_interactive = true; }
  const notes = JSON.parse(fs.readFileSync(SRC + 'notes.json', 'utf8'));
  const canvas = { v: 3, createdOnFiles: { v: 1, at: process.argv[3] }, title: '서비스 인벤토리 — 폴더 트리 탐색 시안', launch: { view: 'canvas' }, pages: [], boards,
    order: ['Main.dc.html', 'MainFirst.dc.html', 'MainSvc.dc.html', 'MainFind.dc.html', 'States.dc.html', 'Narrow.dc.html', 'NarrowTree.dc.html', 'Current.dc.html', 'CurrentSvc.dc.html', 'CurrentNarrow.dc.html', 'CurrentNarrowTree.dc.html'],
    notes: {
      head: { x: 0, y: -300, text: `서비스 인벤토리 — 탐색을 한 트리로 (2판 · 지금 화면 ${VER} 기준)`, kind: 'title1', maxW: 4480 },
      how: { x: -620, y: 0, w: 520, size: 'm', fill: 'blue', text: notes.how.join('\n') },
      ask: { x: -620, y: 1160, w: 520, size: 'm', fill: 'orange', text: notes.ask.join('\n') },
    }, designSystems: [] };
  fs.writeFileSync(OUT + '/canvas.json', JSON.stringify(canvas, null, 1));
  fs.writeFileSync(OUT + '/boards.json', JSON.stringify(made, null, 1));
  console.log('built', [...BOARDS, ...SHOTS].map((b) => b.file).join(' '));
}

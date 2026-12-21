// 게시 전 미리 보기 — 같은 마크업(body.html)을 작은 틀 엔진으로 풀어 정적 HTML 로 만들고 Chromium 으로 찍는다(레이아웃 확인용 · 실제 런타임은 아니다).
import fs from 'node:fs';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const D = new URL('.', import.meta.url).pathname;
const { bodyHtml, cssSrc, logicSrc } = await import(D + 'src/tpl.mjs');
const css = cssSrc(); const tpl = bodyHtml(); const logic = logicSrc();
const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
function parse(src) { // sc-for / sc-if 트리
  const re = /<(\/?)(sc-for|sc-if)\b([^>]*)>/g; const root = { kids: [] }; const st = [root]; let last = 0; let m;
  while ((m = re.exec(src))) { const top = st[st.length - 1]; if (m.index > last) top.kids.push(src.slice(last, m.index)); last = re.lastIndex;
    if (m[1]) st.pop(); else { const a = {}; for (const x of m[3].matchAll(/([\w-]+)="([^"]*)"/g)) a[x[1]] = x[2]; const n = { tag: m[2], a, kids: [] }; top.kids.push(n); st.push(n); } }
  if (last < src.length) root.kids.push(src.slice(last)); if (st.length !== 1) throw new Error('unbalanced sc-*'); return root;
}
const look = (path, sc) => { path = path.trim(); if (path === 'true') return true; if (path === 'false') return false; const [h, ...r] = path.split('.'); let v; for (let i = sc.length - 1; i >= 0; i--) if (h in sc[i]) { v = sc[i][h]; break; } for (const k of r) v = v == null ? undefined : v[k]; return v; };
function text(s, sc) {
  s = s.replace(/\s(on[A-Z]\w+)="\{\{[^}]+\}\}"/g, ''); // 이벤트 속성은 뺀다
  return s.replace(/\{\{([^}]+)\}\}/g, (_, p) => { const v = look(p, sc); return v == null || v === false ? '' : esc(v); });
}
function run(n, sc) { let o = ''; for (const k of n.kids) { if (typeof k === 'string') o += text(k, sc); else if (k.tag === 'sc-if') { const v = look(k.a.value.replace(/[{}]/g, ''), sc); if (v && !(Array.isArray(v) && !v.length)) o += run(k, sc); } else { const l = look(k.a.list.replace(/[{}]/g, ''), sc) || []; l.forEach((it, i) => { o += run(k, [...sc, { [k.a.as]: it, $index: i }]); }); } } return o; }
class DCLogic { constructor() { this.props = {}; } setState(p) { this.state = { ...this.state, ...(typeof p === 'function' ? p(this.state) : p) }; } }
const tree = parse(tpl);
const openA = { g: false, q: true, c: true, 'c:AE1': true, 'f:AE1:업무시스템': true };
const mk = (cfg, init, props = {}) => { const C = new Function('DCLogic', logic.replace('__INIT__', JSON.stringify(init)).replace('__CFG__', JSON.stringify(cfg)) + '\nreturn Component;')(DCLogic); const c = new C(); c.props = props; return c; };
const A = (o = {}, narrow = false, props) => mk({ variant: 'A', narrow, mode: 'app', tag: 'A안' }, { sel: 'c:AE1', view: 'svc', axis: 'corp', open: openA, q: '', mine: false, nav: false, ...o }, props);
const B = (o = {}, narrow = false) => mk({ variant: 'B', narrow, mode: 'app', tag: 'B안' }, { sel: 'c:AE1', view: 'svc', axis: 'corp', open: { 'c:AE1': true, 'f:AE1:업무시스템': true }, q: '', mine: false, nav: false, ...o });
const only = process.argv[2];
const SHOTS = [
  ['a-corp', 1440, A()], ['a-matrix', 1440, A({ sel: 'g', open: { ...openA, g: true } })], ['a-global', 1440, A({ sel: 'g:ERP', open: { ...openA, g: true } })], ['a-q', 1440, A({ sel: 'q' })],
  ['a-un', 1440, A({ sel: 'u:AE1', view: 'un' })], ['a-unmapped', 1440, A({ sel: 'q:unmapped' })], ['a-review', 1440, A({ sel: 'q:review' })], ['a-rules', 1440, A({ sel: 'rules' })],
  ['a-folder', 1440, A({ sel: 'f:AE1:업무시스템' })], ['a-svc', 1440, A({ sel: 's:AE1/ERP' })], ['a-all', 1440, A({ sel: 'c' })], ['a-unlinked', 1440, A({ sel: 'unlinked', open: { ...openA, g: true } })],
  ['a-find', 1440, A({ q: 'erp' })], ['a-region', 1440, A({}, false, { region: true })],
  ['b-corp', 1440, B()], ['b-svc', 1440, B({ axis: 'svc', sel: 'g' })], ['b-svc-one', 1440, B({ axis: 'svc', sel: 'g:ERP' })], ['b-un', 1440, B({ view: 'un' })], ['b-rules', 1440, B({ view: 'rules' })],
  ['na-closed', 400, A({}, true)], ['na-open', 400, A({ nav: true }, true)], ['na-matrix', 400, A({ sel: 'g' }, true)], ['nb-corp', 400, B({ open: { 'c:AE1': true } }, true)], ['nb-svc', 400, B({ axis: 'svc', sel: 'g' }, true)],
  ['states', 1440, mk({ variant: 'A', narrow: false, mode: 'states', tag: '상태 · 선택 제안' }, { sel: '', view: 'svc', axis: 'corp', open: {}, q: '', mine: false, nav: false })],
].filter((x) => !only || x[0].startsWith(only));
const FONT = 'https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700;800&family=Noto+Sans+KR:wght@400;500;700;800&family=JetBrains+Mono:wght@400;500&display=swap';
fs.mkdirSync(D + 'pv', { recursive: true });
const br = await chromium.launch(); const rep = [];
for (const [name, w, comp] of SHOTS) {
  const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><link rel="stylesheet" href="${FONT}"><style>${css}</style></head><body>${run(tree, [comp.renderVals()])}</body></html>`;
  const pg = await br.newPage({ viewport: { width: w, height: 900 }, deviceScaleFactor: 1 }); const errs = []; pg.on('pageerror', (e) => errs.push(e.message));
  await pg.setContent(html, { waitUntil: 'networkidle' }).catch(() => {}); await pg.evaluate(() => document.fonts.ready);
  const m = await pg.evaluate(() => { const de = document.documentElement; const left = [...document.body.innerHTML.matchAll(/\{\{[^}]*\}\}/g)].length;
    const clip = [...document.querySelectorAll('.tn .nm')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent.trim()).slice(0, 8);
    const over = [...document.querySelectorAll('.card,.kpi,.hd,.tn,.tabs,.row,.cbs')].filter((e) => { const r = e.getBoundingClientRect(); return r.right > de.clientWidth + 1; }).length;
    return { h: de.scrollHeight, sw: de.scrollWidth, cw: de.clientWidth, left, clip, over, font: getComputedStyle(document.body).fontFamily.slice(0, 24), fontOk: document.fonts.check('13px Inter') }; });
  await pg.screenshot({ path: `${D}pv/${name}.png`, fullPage: true }); await pg.close();
  rep.push(`${name.padEnd(12)} w${w} h${m.h} sw${m.sw} holes${m.left} over${m.over} err${errs.length} inter${m.fontOk} clip${JSON.stringify(m.clip)}`);
}
await br.close(); console.log(rep.join('\n'));

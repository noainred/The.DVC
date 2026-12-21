// 게시 전 미리 보기 — 같은 마크업(body.html)을 작은 틀 엔진으로 풀어 정적 HTML 로 만들고 Chromium 으로 찍는다(레이아웃 확인용 · 실제 런타임은 아니다).
import fs from 'node:fs';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const D = new URL('.', import.meta.url).pathname;
const { bodyHtml, cssSrc, component } = await import(D + 'src/tpl.mjs');
const { BOARDS } = await import(D + 'src/build.mjs');
const css = cssSrc(); const tpl = bodyHtml();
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
const tree = parse(tpl);
const bd = (f) => BOARDS.find((b) => b.file === f);
const mainA = bd('Main.dc.html'); const mainB = bd('OptionB.dc.html'); const nar = bd('NarrowA.dc.html'); const K = 'vc-ap-northeast';
const A = (o = {}, props) => component({ ...mainA.init, ...o }, mainA.cfg, props);
const B = (o = {}) => component({ ...mainB.init, ...o }, mainB.cfg);
const N = (o = {}) => component({ ...nar.init, ...o }, nar.cfg);
const only = process.argv[2];
const SHOTS = [
  ...BOARDS.map((b) => ['board-' + b.file.replace('.dc.html', ''), b.w, component(b.init, b.cfg, { region: false })]),
  ['a-global', 1440, A({ sel: 'g:0', open: { ...mainA.init.open, g: true } })], ['a-list', 1440, A({ sel: 'g', gtab: 'list' })], ['a-fold', 1440, A({ sel: 'g', mfold: true })], ['a-todo-all', 1440, A({ sel: 't' })],
  ['a-nocorp', 1440, A({ sel: 'u:-' })], ['a-folder', 1440, A({ sel: 'f:' + K + ':업무' })], ['a-svc', 1440, A({ sel: 's:0' })], ['a-all', 1440, A({ sel: 'c' })], ['a-ro', 1440, A({ sel: 'c:vc-br-sao', open: { c: true, 'c:vc-br-sao': true } })],
  ['a-orphan', 1440, A({ sel: 'c:vc-me-uae' })], ['a-find', 1440, A({ q: 'erp' })], ['a-mine', 1440, A({ mine: true })], ['a-region', 1440, A({}, { region: true })],
  ['b-svc', 1440, B({ axis: 'svc', sel: 'g' })], ['b-svc-one', 1440, B({ axis: 'svc', sel: 'g:0' })], ['b-todo', 1440, B({ view: 'todo' })], ['b-un', 1440, B({ sel: 'u:' + K, view: 'todo' })], ['b-all', 1440, B({ sel: 'c' })],
  ['na-matrix', 400, N({ sel: 'g' })], ['na-todo', 400, N({ sel: 't:' + K })], ['na-global', 400, N({ sel: 'g:0' })],
].filter((x) => !only || x[0].startsWith(only));
const FONT = 'https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700;800&family=Noto+Sans+KR:wght@400;500;700;800&family=JetBrains+Mono:wght@400;500&display=swap';
fs.mkdirSync(D + 'pv', { recursive: true });
const br = await chromium.launch(); const rep = [];
for (const [name, w, comp] of SHOTS) {
  const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><link rel="stylesheet" href="${FONT}"><style>${css}</style></head><body>${run(tree, [comp.renderVals()])}</body></html>`;
  const pg = await br.newPage({ viewport: { width: w, height: 900 }, deviceScaleFactor: 1 }); const errs = []; pg.on('pageerror', (e) => errs.push(e.message));
  await pg.setContent(html, { waitUntil: 'networkidle' }).catch(() => {}); await pg.evaluate(() => document.fonts.ready);
  const m = await pg.evaluate(() => { const de = document.documentElement; const left = [...document.body.innerHTML.matchAll(/\{\{[^}]*\}\}/g)].length;
    const clipAll = [...document.querySelectorAll('.tn .nm')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent.trim()); const clip = clipAll.slice(0, 6).concat(clipAll.length > 6 ? ['+' + (clipAll.length - 6)] : []);
    const over = [...document.querySelectorAll('.card,.kpi,.hd,.tn,.tabs,.row,.cbs')].filter((e) => { const r = e.getBoundingClientRect(); return r.right > de.clientWidth + 1; }).length;
    return { h: de.scrollHeight, sw: de.scrollWidth, cw: de.clientWidth, left, clip, over, font: getComputedStyle(document.body).fontFamily.slice(0, 24), fontOk: document.fonts.check('13px Inter') }; });
  await pg.screenshot({ path: `${D}pv/${name}.png`, fullPage: true }); await pg.close();
  rep.push(`${name.padEnd(12)} w${w} h${m.h} sw${m.sw} holes${m.left} over${m.over} err${errs.length} inter${m.fontOk} clip${JSON.stringify(m.clip)}`);
}
await br.close(); console.log(rep.join('\n'));

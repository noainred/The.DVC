// Node 검사 — 스텁 DCLogic 으로 각 아트보드의 renderVals 를 돌리고, 템플릿 hole 이 값에 있는지 대조하고, 트리 행을 전부 눌러 본다.
import fs from 'node:fs';
const OUT = process.argv[2];
const boards = JSON.parse(fs.readFileSync(OUT + '/boards.json', 'utf8'));
let bad = 0;
for (const b of boards) {
  const html = fs.readFileSync(OUT + '/' + b.file, 'utf8');
  const m = html.match(/<script type="text\/x-dc"[^>]*>([\s\S]*?)<\/script>/);
  const src = m[1];
  class DCLogic { constructor() { this.props = {}; } setState(p) { this.state = { ...this.state, ...(typeof p === 'function' ? p(this.state) : p) }; this._n = (this._n || 0) + 1; } }
  const Component = new Function('DCLogic', src + '\nreturn Component;')(DCLogic);
  const c = new Component(); c.props = { region: false };
  let v;
  try { v = c.renderVals(); } catch (e) { console.log(b.file, 'renderVals THROW', e.stack.split('\n').slice(0, 4).join(' | ')); bad++; continue; }
  // 1) 최상위 hole 대조
  const body = html.slice(html.indexOf('</helmet>'), html.indexOf('</x-dc>'));
  const holes = [...body.matchAll(/\{\{\s*([^}]+?)\s*\}\}/g)].map((x) => x[1]);
  const loopVars = new Set([...body.matchAll(/as="(\w+)"/g)].map((x) => x[1]));
  const top = new Set(holes.map((h) => h.split('.')[0]).filter((h) => !loopVars.has(h) && h !== 'true' && h !== 'false'));
  const miss = [...top].filter((k) => !(k in v));
  if (miss.length) { console.log(b.file, 'MISSING top keys', miss); bad++; }
  // 2) 반복 항목의 필드 대조(템플릿이 쓰는 필드가 undefined 인 행)
  const need = {}; for (const h of holes) { const [a, f] = h.split('.'); if (loopVars.has(a) && f) (need[a] ||= new Set()).add(f); }
  const lists = { p: v.panels, kp: [...(v.kpisTop || []), ...(v.kpisIn || [])], ax: v.axisTabs, cb: v.crumb, ht: v.headTabs, tl: v.tools, sec: v.sections, no: v.navOpts };
  lists.row = (v.panels || []).flatMap((p) => p.rows || []);
  lists.r = (v.sections || []).flatMap((s) => s.rows || []); lists.c = lists.r.flatMap((r) => r.cells || []);
  lists.st = (v.sections || []).flatMap((s) => s.steps || []); lists.sb = (v.sections || []).flatMap((s) => s.btns || []);
  lists.it = (v.sections || []).flatMap((s) => s.items || []); lists.gp = (v.sections || []).flatMap((s) => s.groups || []);
  lists.bd = lists.c.flatMap((c) => c.badges || []); lists.br = lists.c.flatMap((c) => c.bars || []); lists.fo = lists.c.flatMap((c) => c.foot || []);
  const und = {};
  for (const [a, fs2] of Object.entries(need)) for (const it of (lists[a] || [])) for (const f of fs2) if (it[f] === undefined) (und[a + '.' + f] = (und[a + '.' + f] || 0) + 1);
  // 3) 트리 행 전부 눌러 보기
  let clicks = 0, thrown = 0; const seen = new Set();
  for (let round = 0; round < 4; round++) {
    const rows = (c.renderVals().panels || []).flatMap((p) => p.rows || []);
    for (const r of rows) { if (seen.has(r.id) || typeof r.pick !== 'function') continue; seen.add(r.id);
      try { r.pick(); const vv = c.renderVals(); clicks++; if (b.interactive && !(vv.sections || []).length && !(vv.kpisIn || []).length) { console.log(b.file, 'EMPTY main for', r.id); bad++; } } catch (e) { thrown++; console.log(b.file, 'click THROW', r.id, e.message); } }
  }
  // 머리 탭 · KPI · 축 탭 · 본문 링크
  let extra = 0;
  for (const k of ['headTabs', 'kpisIn', 'kpisTop', 'axisTabs', 'navOpts']) for (let i = 0; i < 8; i++) { const it = (c.renderVals()[k] || [])[i]; if (!it || typeof it.pick !== 'function') continue; try { it.pick(); c.renderVals(); extra++; } catch (e) { thrown++; console.log(b.file, k, 'THROW', e.message); } }
  if (c.renderVals().navShow) { c.renderVals().navPick(); const os = c.renderVals().navOpts || []; if (!os.length) { console.log(b.file, 'navOpts EMPTY'); bad++; } for (const o of os) { try { o.pick(); c.renderVals(); extra++; } catch (e) { thrown++; console.log(b.file, 'nav THROW', o.id, e.message); } } }
  // 매트릭스 탭 · 지역 접기 · 뒤로
  try { c.setState({ sel: 'g', gtab: 'matrix', mfold: false }); let vv = c.renderVals(); for (const t of vv.headTabs) { t.pick(); c.renderVals(); extra++; } c.setState({ gtab: 'matrix' }); vv = c.renderVals(); vv.sections[0].ctrlPick(); vv = c.renderVals(); if (vv.sections[0].groups.some((g) => g.span !== 1 && g.t)) { console.log(b.file, 'matrix fold FAIL'); bad++; } c.setState({ sel: 'g:0' }); vv = c.renderVals(); if (!vv.hasBack) { console.log(b.file, 'no back'); bad++; } vv.backPick(); extra += 3; } catch (e) { if (b.interactive) { thrown++; console.log(b.file, 'global THROW', e.message); } }
  const links = (c.renderVals().sections || []).flatMap((s) => s.rows || []).flatMap((r) => r.cells || []).filter((x) => typeof x.pick === 'function');
  for (const l of links.slice(0, 12)) { try { l.pick(); c.renderVals(); extra++; } catch (e) { thrown++; console.log(b.file, 'link THROW', e.message); } }
  bad += thrown;
  console.log(b.file, '| top holes', top.size, '| panels', (v.panels || []).length, '| rows', lists.row.length, '| sections', (v.sections || []).length, '| clicks', clicks, '+', extra, '| undefined fields', JSON.stringify(und));
}
console.log(bad ? 'FAIL ' + bad : 'OK');

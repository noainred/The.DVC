// 게시 전 미리 보기 — 보드마다 본문을 정적 HTML 로 풀어 Chromium 으로 찍는다(레이아웃 확인용 · 캔버스의 실제 런타임은 아니다).
// 쓰는 법: node preview.mjs [이름 앞글자]      결과: pv/*.png (.gitignore)
import fs from 'node:fs';
import { createRequire } from 'node:module';
const { chromium } = createRequire('/opt/node22/lib/node_modules/playwright/package.json')('playwright');
const D = new URL('.', import.meta.url).pathname;
const { BOARDS, CSS, LINK, staticBody, DATA } = await import(D + 'src/build.mjs');
const only = process.argv[2];
const K = 'C/KR-Central 법인'; const V1 = K + '/vcenter-kr-central-01'; const F = V1 + '/20.Commerce'; const main = BOARDS.find((b) => b.file === 'Main.dc.html');
const st = (sel, open) => ({ sel, open: { S: false, C: true, ...open } });
const SHOTS = [
  ...BOARDS.map((b) => ['board-' + b.file.replace('.dc.html', ''), b.w, b.h, staticBody(b)]),
  // 눌러 보는 판의 다른 상태들 — 오른쪽 칸이 종류에 맞게 바뀌는지
  ['x-svcAll', 1440, 900, staticBody(main, st('S', { S: true }))], ['x-corp', 1440, 900, staticBody(main, st(K, { [K]: true }))], ['x-unread', 1440, 900, staticBody(main, st('C/AP-Northeast 법인', { 'C/AP-Northeast 법인': true }))],
  ['x-other', 1440, 900, staticBody(main, st('C/IN-West 법인/vcenter-in-west-02/20.Commerce', { 'C/EU-West 법인': true, 'C/EU-West 법인/20.Commerce': true, 'C/IN-West 법인': true, 'C/IN-West 법인/vcenter-in-west-02': true }))],
  ['x-deep', 1440, 900, staticBody(main, st(F + '/Payment/Gateway', { S: true, [K]: true, [V1]: true, [F]: true, [F + '/Payment']: true, [V1 + '/10.Platform']: true }))],
  ['x-allopen', 1440, 900, staticBody(main, st('C', Object.fromEntries([['S', true], ...DATA.corps.map((c) => ['C/' + c.n, true])])))],
].filter((x) => !only || x[0].startsWith(only));
fs.mkdirSync(D + 'pv', { recursive: true });
const br = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] }); const rep = [];
for (const [name, w, h, body] of SHOTS) {
  const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8">${LINK}<style>${CSS}</style></head><body>${body}</body></html>`;
  const pg = await br.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 }); const errs = []; pg.on('pageerror', (e) => errs.push(e.message));
  await pg.setContent(html, { waitUntil: 'networkidle' }).catch(() => {}); await pg.evaluate(() => document.fonts.ready);
  const m = await pg.evaluate(() => {
    const de = document.documentElement; const holes = [...document.body.innerHTML.matchAll(/\{\{[^}]*\}\}|<sc-/g)].length;
    const clipAll = [...document.querySelectorAll('.ln .nm')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent.trim() + ' ' + e.clientWidth + '/' + e.scrollWidth);
    const out = [...document.querySelectorAll('.ln .r')].filter((e) => { const p = e.closest('.pane').getBoundingClientRect(); const r = e.getBoundingClientRect(); return r.right > p.right + 0.5; }).length;
    const row = document.querySelector('.ln .r:not(.gh)'); const gh = document.querySelector('.ln .r.gh'); const pane = document.querySelector('.pane');
    return { h: de.scrollHeight, sw: de.scrollWidth, cw: de.clientWidth, holes, clip: clipAll.slice(0, 5).concat(clipAll.length > 5 ? ['+' + (clipAll.length - 5)] : []), out, rows: document.querySelectorAll('.ln').length, rowH: row ? Math.round(row.getBoundingClientRect().height) : 0, ghH: gh ? Math.round(gh.getBoundingClientRect().height) : 0, paneW: pane ? Math.round(pane.getBoundingClientRect().width) : 0, sel: document.querySelectorAll('.ln .r.sel').length, inter: document.fonts.check('13px Inter') };
  });
  await pg.screenshot({ path: `${D}pv/${name}.png`, fullPage: true }); await pg.close();
  rep.push(`${name.padEnd(18)} w${w} h${m.h} sw${m.sw} holes${m.holes} out${m.out} err${errs.length} rows${m.rows} rowH${m.rowH} ghH${m.ghH} paneW${m.paneW} sel${m.sel} inter${m.inter} clip${JSON.stringify(m.clip)}`);
}
await br.close(); console.log(rep.join('\n'));

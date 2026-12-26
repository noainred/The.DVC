// 새 모습(HUD)을 입힌 실제 지도 화면을 정적 HTML + 쓰인 CSS 로 뜬다(시안 아트보드의 재료).
import fs from 'node:fs';
import { launch, open, measure, MUT } from './mlib.mjs';
import { cut } from './mcut.mjs';
const b = await launch();
const ROOT = "() => document.querySelector('.fhud')";
const panel = (t) => `() => [...document.querySelectorAll('.fhud .fh-panel')].reverse().find((e) => { const x = e.querySelector(':scope > div > b'); return x && x.textContent.trim() === ${JSON.stringify(t)}; })`;
const save = async (k, p, pick = ROOT) => { const o = await cut(p, pick); if (!o) { console.log(k, '구역을 찾지 못함'); return; } fs.writeFileSync(`snap/${k}.json`, JSON.stringify(o)); const m = await measure(p);
  console.log(k, `${o.w}×${o.h}`, 'html', o.html.length, 'css', o.css.length, '| 페이지 넘침', m.page[0] - m.page[1], '최소 글자', m.minF, '글꼴', m.fam.join('/'), '| 오류', p.errs.length, p.errs.slice(0, 2).join(' ; ').slice(0, 160)); };
const jobs = process.argv.slice(2); const want = (k) => !jobs.length || jobs.includes(k);
const warn = (x) => { const y = MUT.mix(x); y.unauth = { count: 7, lastAt: Date.now() - 3 * 60e3, routes: ['/push', '/fleet'] }; y.rejectsWithoutTime = 3; return y; };

if (want('map')) { const p = await open(b, 1440, 900, 'data-flow'); await save('Map', p);
  await p.click("button[title^='mock-Edge-Singapore']"); await p.waitForTimeout(600); await save('MapEdge', p);
  await p.click("button[title^='운영 작업']"); await p.waitForTimeout(600); await save('MapCat', p, panel('운영 작업'));
  await p.click("button[title^='MAIN']"); await p.waitForTimeout(600); await save('MapMain', p, panel('MAIN · 중앙 포탈')); await p.context().close(); }
if (want('warn')) { const p = await open(b, 1440, 900, 'data-flow', { mut: warn, fail: true }); await p.waitForSelector('.fhud .banner.warn', { timeout: 40000 }); await p.waitForTimeout(400); await save('MapWarn', p); await p.context().close(); }
if (want('map400')) { const p = await open(b, 400, 860, 'data-flow'); await save('Map400', p); await p.context().close(); }
if (want('tier')) { const p = await open(b, 1440, 900, 'device-flow'); await save('Tier', p);
  await p.click('text=mock-Edge-Singapore'); await p.waitForTimeout(600); await save('TierEdge', p);
  await p.locator("button[title^='iDRAC']").nth(1).click(); await p.waitForTimeout(600); await save('TierGroup', p); await p.context().close(); }
if (want('tier400')) { const p = await open(b, 400, 860, 'device-flow'); await save('Tier400', p); await p.context().close(); }
await b.close();

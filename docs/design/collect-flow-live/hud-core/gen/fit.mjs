// 아트보드를 구판 런타임으로 띄워 찍는다. 글꼴은 프록시로 받아 본다(실패하면 대체 글꼴).
import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
const rq = createRequire('/opt/node22/lib/node_modules/playwright/package.json'); const { chromium } = rq('playwright');
const HERE = new URL('.', import.meta.url).pathname, D = process.env.DIR || HERE + '..', NM = process.env.HUD_NM || HERE + 'node_modules' /* react · react-dom 18.3.1 이 있는 node_modules */;
const SUP = fs.readFileSync(HERE + '../../../server-temp/support.js', 'utf8');
const px = process.env.HUD_PROXY; // 글꼴을 받는 데 프록시가 필요한 환경이면 그 주소
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'], ...(px ? { proxy: { server: px } } : {}) });
const files = process.argv.slice(2); const HF = HERE + 'heights.json'; const HT = fs.existsSync(HF) ? JSON.parse(fs.readFileSync(HF, 'utf8')) : {}; const scale = Number(process.env.DSF || 1);
for (const file of files) {
  const html = fs.readFileSync(path.join(D, file), 'utf8'); const m = html.match(/"width":(\d+),"height":(\d+)/); const W = +m[1], H = +m[2];
  const c = await b.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: scale, serviceWorkers: 'block', ignoreHTTPSErrors: true }); const p = await c.newPage(); const errs = []; let fontOk = 0, fontBad = 0;
  p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (q) => { if (q.type() === 'error') errs.push(q.text().slice(0, 160)); });
  p.on('response', (r) => { if (/fonts\.(googleapis|gstatic)\.com/.test(r.url())) { if (r.ok()) fontOk += 1; else fontBad += 1; } });
  await p.route('http://mock.local/**', (route) => { const u = new URL(route.request().url()); if (u.pathname.endsWith('/support.js')) return route.fulfill({ contentType: 'text/javascript', body: SUP }); if (!u.pathname.endsWith('.html')) return route.fulfill({ status: 404, body: '' }); return route.fulfill({ contentType: 'text/html', body: html }); });
  const lib = { 'react@18.3.1/umd/react.production.min.js': 'react/umd/react.production.min.js', 'react-dom@18.3.1/umd/react-dom.production.min.js': 'react-dom/umd/react-dom.production.min.js', '@babel/standalone@7.29.0/babel.min.js': '@babel/standalone/babel.min.js' };
  await p.route('https://unpkg.com/**', (route) => { const k = Object.keys(lib).find((x) => route.request().url().includes(x)); return k ? route.fulfill({ contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: fs.readFileSync(path.join(NM, lib[k]), 'utf8') }) : route.abort(); });
  await p.goto('http://mock.local/' + file);
  const SEL = process.env.SEL || '.hud'; try { await p.waitForSelector(SEL, { timeout: 20000 }); } catch { console.log(file, '그려지지 않음', errs.slice(0, 3)); }
  try { await p.evaluate(() => document.fonts.ready); } catch { /* 글꼴 없이 */ }
  await p.waitForTimeout(1200);
  const h = await p.evaluate(() => { const e = document.querySelector('.hud'); e.style.minHeight = '0'; e.style.height = 'auto'; return Math.ceil(e.getBoundingClientRect().height); });
  HT[file.replace('.dc.html', '')] = h; console.log(file, '문서 높이', h);
  await c.close();
}
await b.close(); fs.writeFileSync(HF, JSON.stringify(HT));

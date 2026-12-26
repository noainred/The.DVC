import { createRequire } from 'node:module';
import { MUT, MUTV, recount } from './lib2.mjs';
const rq = createRequire('/opt/node22/lib/node_modules/playwright/package.json');
export const { chromium } = rq('playwright');
export const FONTS = 'https://fonts.googleapis.com/css2?family=Rajdhani:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&family=Noto+Sans+KR:wght@400;500;700&display=swap';
export const APP = 'http://127.0.0.1:47983';
const px = process.env.HUD_PROXY; // 글꼴을 받는 데 프록시가 필요한 환경이면 그 주소
export const launch = () => chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'], ignoreDefaultArgs: ['--hide-scrollbars'], ...(px ? { proxy: { server: px, bypass: '127.0.0.1,localhost' } } : {}) });
export { MUT, MUTV, recount };
/** 화면 열기 — mut(지도 응답 바꾸기) · mutv(3단 지도 응답 바꾸기) 는 함수 */
export async function open(b, w, h, tool, { mut = MUT.mix, mutv = MUTV.mix, dsf = 1, fail = false } = {}) {
  const c = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dsf, serviceWorkers: 'block', ignoreHTTPSErrors: true, bypassCSP: true }); const p = await c.newPage(); p.errs = []; p.fonts = new Set();
  p.on('pageerror', (e) => p.errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') p.errs.push(m.text().slice(0, 200)); });
  p.on('response', (r) => { const u = r.url(); if (/fonts\.gstatic\.com/.test(u) && r.status() === 200) p.fonts.add(u.split('/')[4]); });
  let n = 0;
  await p.route('**/api/tools/data-flow', async (route) => { n += 1; if (fail && n > 1) return route.fulfill({ status: 502, json: { error: 'Bad Gateway' } }); const r = await route.fetch(); const j = await r.json(); route.fulfill({ response: r, json: mut(j) }); });
  await p.route('**/api/tools/device-flow', async (route) => { const r = await route.fetch(); const j = await r.json(); route.fulfill({ response: r, json: mutv(j) }); });
  await p.goto(`${APP}/#/tools/${tool}`); await p.waitForSelector('.fhud', { timeout: 20000 }); await p.addStyleTag({ url: FONTS }); await p.waitForTimeout(600); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(1500);
  return p;
}
export const measure = (p) => p.evaluate(() => { const d = document.documentElement, h = document.querySelector('.fhud'); const r = h.getBoundingClientRect();
  const fam = new Set(); for (const e of h.querySelectorAll('*')) { if (e.childElementCount === 0 && e.textContent.trim()) fam.add(getComputedStyle(e).fontFamily.split(',')[0].trim()); }
  let minF = 99; for (const e of h.querySelectorAll('*')) { if ([...e.childNodes].some((x) => x.nodeType === 3 && x.textContent.trim())) { const s = parseFloat(getComputedStyle(e).fontSize); if (s < minF) minF = s; } }
  return { page: [d.scrollWidth, d.clientWidth], hud: [Math.round(r.width), Math.round(r.height)], hudOver: h.scrollWidth - h.clientWidth, n: h.querySelectorAll('*').length, fam: [...fam], minF, plex: /IBM Plex/.test(h.innerHTML), stars: /\*\*/.test(h.innerText), backtick: /`/.test(h.innerText) }; });

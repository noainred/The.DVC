import { createRequire } from 'node:module';
const rq = createRequire('/opt/node22/lib/node_modules/playwright/package.json');
export const { chromium } = rq('playwright');
export const APP = process.env.APP || 'http://127.0.0.1:47981';
export const launch = () => chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
/** 연결에서 종류 · 경로 · 엣지 · 합계를 다시 센다(응답을 바꾼 뒤 앞뒤가 맞게). */
export function recount(x) {
  const R = new Map(x.routes.map((r) => [r.id, r]));
  const Z = () => ({ ok: 0, stale: 0, fail: 0, skip: 0 });
  for (const r of x.routes) Object.assign(r, Z());
  for (const e of x.edges) Object.assign(e, Z(), { used: 0 });
  const E = new Map(x.edges.map((e) => [e.id, e]));
  for (const l of x.links) { const r = R.get(l.route), e = E.get(l.edge); if (r) r[l.state] += 1; if (e && !l.claimed) { e[l.state] += 1; e.used += 1; } }
  for (const r of x.routes) r.state = r.fail ? 'fail' : r.stale ? 'stale' : r.ok ? 'ok' : r.skip ? 'skip' : 'none';
  for (const c of x.cats) { Object.assign(c, Z(), { none: 0 }); for (const r of x.routes) if (r.cat === c.id) { c.ok += r.ok; c.stale += r.stale; c.fail += r.fail; c.skip += r.skip; if (r.state === 'none') c.none += 1; } }
  const t = Z(); for (const l of x.links) t[l.state] += 1;
  x.totals = { ...x.totals, ...t, links: x.links.length, routesNone: x.routes.filter((r) => r.state === 'none').length };
  return x;
}
export const MUT = {
  real: (x) => x,
  /** 드문 경우 모음 — Virginia: 요청형 경로 기록뿐(판정 안 함만) · Singapore: 낡음 2 + 실패 1 */
  mix: (x) => {
    const R = new Map(x.routes.map((r) => [r.id, r]));
    x.links = x.links.filter((l) => l.edge !== 'mock-Edge-Virginia' || l.state === 'skip');
    const sg = x.links.filter((l) => l.edge === 'mock-Edge-Singapore' && l.state === 'ok');
    for (const l of sg.filter((q) => R.get(q.route)?.kind === 'push').slice(0, 2)) { l.state = 'stale'; l.okAt -= 47 * 60e3; l.lastAt = l.okAt; }
    for (const l of sg.filter((q) => R.get(q.route)?.kind === 'pull').slice(0, 1)) { l.state = 'fail'; l.failAt = l.okAt + 4000; l.lastAt = l.failAt; l.reason = 'HTTP 502'; l.failCount = 3; }
    return recount(x);
  },
};
export const MUTV = {
  real: (v) => v,
  mix: (v) => {
    const e = v.edges.find((q) => q.id === 'mock-Edge-Virginia');
    for (const k of ['up', 'down', 'cpull']) { const c = e.channels[k]; c.routes = c.skipRoutes = k === 'cpull' ? 2 : 1; c.state = 'skip'; c.count = c.seen = c.routes * 4; }
    e.line = 'skip';
    const s = v.edges.find((q) => q.id === 'mock-Edge-Singapore'); s.channels.up.state = 'stale'; s.channels.up.staleRoutes = 2; s.channels.down.state = 'fail'; s.channels.down.failRoutes = 1; s.channels.down.lastFailAt = Date.now() - 20e3; s.line = 'fail';
    v.totals.byLine = { fail: 1, stale: 0, ok: 3, skip: 1, none: 0 };
    return v;
  },
};
export async function open(b, w, h, tool, mut = 'real', app = APP) {
  const c = await b.newContext({ viewport: { width: w, height: h }, serviceWorkers: 'block' }); const p = await c.newPage(); p.errs = [];
  p.on('pageerror', (e) => p.errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') p.errs.push(m.text().slice(0, 200)); });
  await p.route('**/api/tools/data-flow', async (route) => { const r = await route.fetch(); const j = await r.json(); route.fulfill({ response: r, json: MUT[mut](j) }); });
  await p.route('**/api/tools/device-flow', async (route) => { const r = await route.fetch(); const j = await r.json(); route.fulfill({ response: r, json: MUTV[mut](j) }); });
  await p.goto(`${app}/#/tools/${tool}`); await p.waitForTimeout(3500);
  return p;
}

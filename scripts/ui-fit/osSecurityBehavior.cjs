#!/usr/bin/env node
// scripts/ui-fit/osSecurityBehavior.cjs — 'OS 보안 점검' 화면(#/tools/os-security)의 **동작** 회귀 시험(v3.78 디버깅 3회차 · 개발 도구 — 포탈 동작과 무관).
//
// 왜: 이 화면의 판정은 osSecurityState.js(vitest)가, 구조는 osSecurityToolSweep.test.js(소스 확인)가 본다. 그런데 '구조는 같은데 동작이 틀린' 화면 변이
//   (숨긴 탭 언마운트 · 실패 수를 세지 않음 · effect deps 에서 새로 읽기 번호를 뺌 · 받은 시각을 안 적음 …)는 둘 다 못 잡았다 — 반증 2회차에서 28개 중 24개 생존.
//   web 시험 환경은 node(jsdom 없음)라 이 화면을 그릴 수 없으므로, 실제 Chromium 에서 화면을 돌려 동작을 본다.
//
// 결정적으로: 잠(sleep)에 기대지 않는다.
//   - /api/tools/os-security* 응답은 전부 이 스크립트가 만든다(page.route) — 목 서버의 보안 DB 상태 · 회차 속도와 무관하다. 목 서버는 화면(정적 파일)과 나머지 셸 API 만 준다.
//   - 응답 순서 · 지연 · 실패는 '붙들기(hold)' 로 직접 정한다(요청이 닿으면 붙들었다가 시험이 정한 때에 답한다).
//   - 진행 폴링의 시간은 Playwright 의 가짜 시계(page.clock)로 앞당긴다 — 3초 · 6초 · 12초 간격을 실제로 기다리지 않는다.
//   - 기다림은 '요청 수가 N 이 될 때까지' · '요소 상태가 될 때까지' 꼴. '요청이 가지 않았다' 는 React 가 일을 끝낼 메시지 차례를 몇 번 흘려 보낸 뒤 센다.
//   - 서비스 워커는 막는다(앱의 sw.js 가 정적 파일을 서버에서 직접 받는다).
//
// 쓰는 법(저장소 루트):
//   (cd web && npx vite build)
//   (cd server && mkdir -p tmp && CONFIG_DIR=tmp DATA_SOURCE=mock AUTH_ENABLED=false PORT=4797 node src/index.js &)   # 끝나면 PID 로 종료
//   node scripts/ui-fit/osSecurityBehavior.cjs [포트=4797] [스크린샷 폴더] [시험 이름 앞부분(골라 돌리기)]
// 결과: 시험마다 '통과' · '실패 — 무엇이 틀렸는지' 한 줄. 하나라도 실패하면 종료 코드 1(실패 화면은 스크린샷 폴더에).
// Playwright · Chromium 은 realOsTables.cjs 와 같다(UI_FIT_PLAYWRIGHT · UI_FIT_CHROMIUM). CI(.github/workflows/ci.yml 'ui-fit' 작업)가 표 폭 측정 뒤에 돌린다.
'use strict';
const fs = require('fs');
const path = require('path');
const { createRequire } = require('module');
const pwFrom = process.env.UI_FIT_PLAYWRIGHT || '/opt/node22/lib/node_modules/playwright/package.json';
const { chromium } = createRequire(pwFrom)('playwright');
const CHROMIUM = process.env.UI_FIT_CHROMIUM || (fs.existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
const PORT = process.argv[2] || '4797';
const SHOTS = process.argv[3] || '';
const ONLY = process.argv[4] || '';
const BASE = `http://127.0.0.1:${PORT}`;
const WAIT_MS = 15_000;   // 기다림 하나의 상한(실제 시간) — 넘으면 그 시험 실패

// ── 응답 재료(보안 서비스 응답의 모양 — server/src/routes/api/osSecurity.js) ───────────────────────────────────
const T0 = Date.UTC(2026, 11, 7, 3, 0, 0);
const CATALOG = [{ id: 'L-AC-01', os: 'linux', area: 'account', severity: 'high', title: '빈 암호 계정 없음' }, { id: 'W-AC-01', os: 'windows', area: 'account', severity: 'high', title: 'Guest 계정 끔' }];
const runOf = (id, done = 10) => ({ id, trigger: 'manual', actor: 'x', started: T0 - 60_000, planned: 100, done });
function base({ running = null, canWrite = true, detail = true } = {}) {
  return {
    ok: true, catalog: CATALOG, detail, canWrite, vcNames: { vc1: 'vc-one' }, runner: { running, last: null }, supervisor: { mode: 'systemd' },
    overview: {
      totals: { targets: 3, ok: 3, unread: 0, busy: 0, highFail: 2, highFailTargets: 1, insufficient: 0, noAdmin: 0, unreadKnownHighFail: 0 },
      avg: { all: 70, linux: 70, linuxN: 3, windows: null, windowsN: 0 }, delta: null, unreadReasons: [],
      byVcenter: [{ vcenterId: 'vc1', targets: 3, ok: 3, unread: 0, insufficient: 0, avg: 70, highFail: 2, highFailTargets: 1 }],
      lastRun: null, limits: { maxDays: 365, scoreMinRatio: 2 / 3 }, lifecycle: { label: '내장 표' },
    },
    service: { up: true, health: { app: '3.78.0', uptimeMs: 60_000 }, status: { okAt: T0 } },
  };
}
const svcBody = (running = null, last = null) => ({ ok: true, up: true, health: { app: '3.78.0', uptimeMs: 60_000, pid: 1 }, status: { okAt: T0 }, runner: { running, last }, supervisor: { mode: 'systemd' } });
const ROWS = ['a', 'b', 'c'].map((x, i) => ({ targetId: `t-${x}`, name: `vm-${x}`, vcenterId: 'vc1', os: 'linux', guestOS: 'Rocky 9', state: 'ok', scoreState: 'ok', score: 50 + i, prevScore: null, highFail: 1, fail: 2, unread: 0, at: T0 - 3_600_000, reason: '', idStable: true }));
function target(id, extra = {}) {
  const r = ROWS.find((x) => x.targetId === id) || ROWS[0];
  return { ...r, rev: 1, pass: 5, fail: 2, na: 0, exception: 0, admin: true, ms: 3000, history: [],
    items: [{ id: 'L-AC-01', result: 'fail', severity: 'high', title: '빈 암호 계정 없음', observed: '1개', expected: '0개', why: '왜', fix: '조치', readHow: '읽는 법', basis: ['KISA'] }], ...extra };
}
const checks = () => ({ ok: true, targets: 3, checks: [{ id: 'L-AC-01', os: 'linux', title: '빈 암호 계정 없음', areaLabel: '계정', severity: 'high', pass: 1, fail: 2, unread: 0, na: 0, exception: 0, newFail: 0 }] });
const check = () => ({ ok: true, check: { expected: '0개', why: '왜', fix: '조치', readHow: '읽는 법', basis: ['KISA'] }, observedTop: [], byVcenter: [{ vcenterId: 'vc1', fail: 2 }], failing: [], failingTruncated: false });
function settings(rev, { exclusions = [] } = {}) {
  return { ok: true, config: { v: 1, rev, enabled: false, schedule: { weekday: 2, hour: 2 }, concurrency: 4, targetTimeoutSec: 120, vcenters: {}, exclusions, exceptions: [] },
    vcenters: [{ vcenterId: 'vc1', name: 'vc-one', skip: null, vms: 3, poweredOn: 3, windows: 0 }], delegated: 0, notDirect: 0, candidates: [], candidatesTruncated: false,
    runner: { running: null, last: null }, offsetMin: 540, nextScheduledAt: null, catchupMs: 3 * 3_600_000, limits: { concurrency: { min: 1, max: 16 }, targetTimeoutSec: { min: 30, max: 600 } } };
}
const EXCL = { id: 'x1', targetId: 't-c', name: 'vm-c', vcenterId: 'vc1', reason: '교체 예정', until: T0 + 10 * 86_400_000, by: 'tester', at: T0 - 86_400_000 };

// ── 가짜 API ──────────────────────────────────────────────────────────────────────────────────────────────
class FakeApi {
  constructor() { this.reqs = []; this.waiters = []; this.holds = {}; this.rev = 1; this.handlers = {}; }
  /** 기본 응답 — 시험이 handlers 로 덮는다. 돌려주는 것: { status, body } 또는 'abort'. */
  respond(e) {
    const h = this.handlers[e.key] || this.handlers[e.p];
    if (h) return h(e);
    switch (e.key) {
      case 'GET /': return { status: 200, body: base() };
      case 'GET /service': return { status: 200, body: svcBody() };
      case 'GET /targets': return { status: 200, body: { ok: true, total: ROWS.length, rows: ROWS, vcNames: { vc1: 'vc-one' } } };
      case 'GET /target': return { status: 200, body: target(e.q.id, { rev: this.rev }) };
      case 'GET /checks': return { status: 200, body: checks() };
      case 'GET /check': return { status: 200, body: check() };
      case 'GET /settings': return { status: 200, body: settings(this.rev) };
      case 'PUT /settings': {
        if (e.body?.req?.rev !== this.rev) return { status: 409, body: { ok: false, error: 'rev-mismatch', message: '다른 사람이 먼저 설정을 바꿨습니다 — 화면을 새로 읽고 다시 저장하세요' } };
        this.rev += 1; return { status: 200, body: { ok: true, config: settings(this.rev).config } };
      }
      case 'POST /run': return { status: 202, body: { ok: true, started: true, runId: 'r9', planned: 1, skipped: {} } };
      default: return { status: 404, body: { ok: false, error: 'not-found' } };
    }
  }
  async install(page) {
    await page.route((u) => u.pathname.startsWith('/api/tools/os-security'), async (route) => {
      const req = route.request(); const u = new URL(req.url());
      const p = u.pathname.slice('/api/tools/os-security'.length) || '/';
      let body = null; try { body = req.postDataJSON(); } catch { body = null; }
      const e = { key: `${req.method()} ${p}`, p, q: Object.fromEntries(u.searchParams), body };
      this.reqs.push(e);
      this.waiters = this.waiters.filter((w) => { if (this.count(w.key) >= w.n) { w.resolve(); return false; } return true; });
      const h = (this.holds[e.key] || []).shift();
      let r;
      if (h) { h.arrive(e); r = await h.done; } else r = this.respond(e);
      if (r === 'abort') return route.abort('connectionreset').catch(() => {});
      return route.fulfill({ status: r.status, contentType: 'application/json', body: JSON.stringify(r.body) }).catch(() => {});
    });
  }
  count(key) { return this.reqs.filter((e) => e.key === key).length; }
  /** 그 요청이 n 번째까지 올 때까지(실제 시간 상한 WAIT_MS). */
  waitCount(key, n) {
    if (this.count(key) >= n) return Promise.resolve();
    return withLimit(new Promise((resolve) => this.waiters.push({ key, n, resolve })), `요청 ${key} 이 ${n}번 오지 않았습니다(지금 ${this.count(key)}번)`);
  }
  /** 다음 그 요청을 붙든다 — 돌려주는 것: { arrived(요청이 닿으면 풀림), reply(status, body | 'abort') }. */
  hold(key) {
    const h = {};
    h.arrived = withLimit(new Promise((r) => { h.arrive = r; }), `붙든 요청 ${key} 이 오지 않았습니다`);
    h.done = new Promise((r) => { h.reply = (status, body) => r(status === 'abort' ? 'abort' : { status, body }); });
    (this.holds[key] ||= []).push(h);
    return h;
  }
}
function withLimit(p, msg) {
  let t; const lim = new Promise((_, rej) => { t = setTimeout(() => rej(new Error(msg)), WAIT_MS); });
  return Promise.race([p, lim]).finally(() => clearTimeout(t));
}
class Fail extends Error {}
const check1 = (ok, msg) => { if (!ok) throw new Fail(msg); };

// ── 화면 도우미 ───────────────────────────────────────────────────────────────────────────────────────────
/**
 * React 가 이번 일(그리기 · effect · 그 effect 가 보낸 요청)을 끝낼 차례를 흘려 보낸다 — 메시지 채널 한 차례 + 가짜 시계 1ms(0ms 타이머 — 대상 목록의
 * setTimeout(load, 0) — 를 돌리려고). 잠이 아니다: 실제 시간을 기다리지 않는다.
 */
async function settle(page, rounds = 6) {
  for (let i = 0; i < rounds; i += 1) {
    await page.clock.runFor(1);
    await page.evaluate(() => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); }));
  }
}
/** 화면(가짜 시계)이 그 요청을 보낸 시각들 — fetch 를 감싼 기록(아래 open 의 init script). */
const sentTimes = (page, part) => page.evaluate((x) => (window.__ossSent || []).filter((e) => e.p === x).map((e) => e.t), part);
/**
 * 가짜 시계를 step 씩 흘리며 그 요청이 한 번 더 갈 때까지 — 돌려주는 것: 앞 요청과의 간격(화면 시각 ms). 응답은 시계가 멈춘 채 반영되므로(settle)
 * 간격은 폴링 타이머의 값 그대로다(step 만큼의 눈금). maxMs 를 넘으면 실패.
 */
async function advanceUntilNext(page, api, key, part, maxMs, step = 250) {
  const n = api.count(key);
  for (let t = 0; t <= maxMs; t += step) {
    await page.clock.runFor(step); await settle(page, 3);
    if (api.count(key) > n) { await api.waitCount(key, n + 1); await settle(page, 4); const ts = await sentTimes(page, part); return ts[ts.length - 1] - ts[ts.length - 2]; }
  }
  throw new Fail(`${key} 이 화면 시각 ${maxMs}ms 안에 다시 가지 않았습니다`);
}
const el = (page, sel, opt) => page.locator(sel, opt).first();
const visible = (page, sel, opt) => el(page, sel, opt).isVisible();
async function waitVisible(page, sel, opt, msg) { try { await el(page, sel, opt).waitFor({ state: 'visible', timeout: WAIT_MS }); } catch { throw new Fail(msg || `${sel} 이 보이지 않습니다`); } }
async function waitHidden(page, sel, opt, msg) { try { await el(page, sel, opt).waitFor({ state: 'hidden', timeout: WAIT_MS }); } catch { throw new Fail(msg || `${sel} 이 사라지지 않습니다`); } }
async function waitDisabled(page, loc, want, msg) {
  try { await page.waitForFunction(([s, txt, w]) => { const b = [...document.querySelectorAll(s)].find((x) => x.offsetParent !== null && x.textContent.trim() === txt); return !!b && b.disabled === w; }, loc.concat([want]), { timeout: WAIT_MS }); } catch { throw new Fail(msg); }
}
const tab = async (page, label) => { await page.locator('.oss-tab', { hasText: label }).first().click(); await settle(page); };
const head = (page, label) => page.locator('.oss-head button', { hasText: label }).first();
const pane = (page) => page.locator('.oss-pane:not([hidden])').first();

async function open(browser, api, { clock = true } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console: ${m.text().slice(0, 160)}`); });
  // 가짜 시계 — 멈춘 채로 시작한다(시간은 시험이 runFor 로만 흐르게: 폴링 간격을 실제로 기다리지 않고 · 실제 시간 흐름에 따라 갈리지 않게)
  if (clock) { await page.clock.install({ time: T0 }); await page.clock.pauseAt(T0 + 1000); }
  // 화면이 보낸 시각(가짜 시계) 기록 — 폴링 간격을 화면 시각으로 잰다
  await page.addInitScript(() => {
    const f = window.fetch; window.__ossSent = [];
    window.fetch = function (input, init) {
      try { const u = new URL(typeof input === 'string' ? input : input.url, location.href); if (u.pathname.startsWith('/api/tools/os-security')) window.__ossSent.push({ p: u.pathname.slice('/api/tools/os-security'.length) || '/', t: Date.now() }); } catch { /* 기록만 */ }
      return f.call(this, input, init);
    };
  });
  await api.install(page);
  await page.goto(`${BASE}/#/tools/os-security`);
  try { await page.locator('.oss-head').first().waitFor({ state: 'visible', timeout: 60_000 }); } catch { throw new Fail('화면 머리(.oss-head)가 60초 안에 뜨지 않았습니다'); }   // 빈 설정 폴더로 갓 띄운 목 서버는 데모 자료를 채우느라 느리다(반증 2회차 실측)
  return { ctx, page, errors };
}

// ── 시험 ─────────────────────────────────────────────────────────────────────────────────────────────────
const TESTS = [];
const test = (name, fn, setup = null) => TESTS.push({ name, fn, setup });

test('처음 · 다시 읽기 — 진행 상태를 묻는다(K28 · K29)', async ({ page, api }) => {
  await api.waitCount('GET /service', 1);
  await api.waitCount('GET /', 1);
  await head(page, '다시 읽기').click();
  await api.waitCount('GET /', 2);
  await api.waitCount('GET /service', 2);
});

const live = { running: null };
test('도는 회차 — 띠 · 지금 점검 잠금 · 3초 폴링 · 끝나면 다시 읽기(K7 · K31 · R1)', async ({ page, api }) => {
  await waitVisible(page, '.oss-run', undefined, '도는 회차인데 진행 띠가 없습니다');
  await waitDisabled(page, ['.oss-head button', '지금 점검'], true, "도는 중인데 '지금 점검' 이 열려 있습니다(K7)");
  await api.waitCount('GET /service', 1); await settle(page);
  const gap = await advanceUntilNext(page, api, 'GET /service', '/service', 10_000);
  check1(gap >= 3_000 && gap <= 3_250, `도는 중 진행 조회 간격이 3초가 아닙니다(${gap}ms)`);
  const n0 = api.count('GET /');
  live.running = null;
  await advanceUntilNext(page, api, 'GET /service', '/service', 10_000);
  await api.waitCount('GET /', n0 + 1);   // 회차 끝 — 전체 현황을 다시 읽는다
  await waitHidden(page, '.oss-run', undefined, '회차가 끝났는데 진행 띠가 남았습니다');
  await waitDisabled(page, ['.oss-head button', '지금 점검'], false, "회차가 끝났는데 '지금 점검' 이 잠겨 있습니다");
  const m = api.count('GET /service');
  await page.clock.runFor(60_000); await settle(page);
  check1(api.count('GET /service') === m, `돌지 않는데 진행을 계속 물었습니다(${api.count('GET /service') - m}번)`);
}, (api) => {
  live.running = runOf('r1');
  api.handlers['GET /service'] = () => ({ status: 200, body: svcBody(live.running, null) });
  api.handlers['GET /'] = () => ({ status: 200, body: base({ running: live.running }) });
});

test('진행 폴링 실패 — 간격이 3 → 6 → 12초로 넓어지고 성공하면 3초로 · 403 이면 멈춘다(K4 · K5 · K6)', async ({ page, api }) => {
  await api.waitCount('GET /service', 1); await settle(page);   // ok
  const step = async (ms, label) => {
    const gap = await advanceUntilNext(page, api, 'GET /service', '/service', ms + 5_000);
    check1(gap >= ms && gap <= ms + 250, `${label}: 다음 진행 조회 간격이 ${ms}ms 가 아니라 ${gap}ms 입니다`);
  };
  await step(3_000, '성공 뒤');          // → 500(실패 1)
  await step(3_000, '실패 1번 뒤');      // → 500(실패 2)
  await step(6_000, '실패 2번 뒤');      // → 500(실패 3)
  await step(12_000, '실패 3번 뒤');     // → ok(실패 수 0)
  await step(3_000, '다시 성공한 뒤');   // → 403
  const n = api.count('GET /service');
  await page.clock.runFor(60_000); await settle(page);
  check1(api.count('GET /service') === n, `403 뒤에도 진행을 물었습니다(${api.count('GET /service') - n}번)`);
  await waitVisible(page, '.oss-run', { hasText: '권한이 없어 더 묻지 않습니다' }, '403 뒤 띠에 권한 안내가 없습니다');
}, (api) => {
  const seq = ['ok', 500, 500, 500, 'ok', 403];
  let i = 0;
  api.handlers['GET /service'] = () => { const s = seq[Math.min(i, seq.length - 1)]; i += 1; return s === 'ok' ? { status: 200, body: svcBody(runOf('r1'), null) } : { status: s, body: { ok: false, error: 'x' } }; };
  api.handlers['GET /'] = () => ({ status: 200, body: base({ running: runOf('r1') }) });
});

test('N1 — 회차 시작 전에 보낸 전체 현황이 늦게 닿아도 띠 · 잠금이 풀리지 않는다', async ({ page, api }) => {
  await api.waitCount('GET /service', 1);
  const old = api.hold('GET /');
  await head(page, '다시 읽기').click();
  await old.arrived;                                    // 서버는 이때 '안 돎' 을 읽었다
  await page.clock.runFor(50);                          // 그 뒤에 회차를 시작한다(보낸 시각이 갈리게)
  api.handlers['GET /service'] = () => ({ status: 200, body: svcBody(runOf('r9', 8), null) });
  await head(page, '지금 점검').click();
  await api.waitCount('POST /run', 1);
  await waitVisible(page, '.oss-run', undefined, '202 뒤 진행 띠가 없습니다');
  await page.clock.runFor(50);
  old.reply(200, base({ running: null }));              // 옛 전체 현황이 이제 닿는다(받은 시각은 /service 보다 늦다)
  await settle(page, 10);
  check1(await visible(page, '.oss-run'), '늦게 닿은 옛 전체 현황이 진행 띠를 지웠습니다(N1)');
  await waitDisabled(page, ['.oss-head button', '지금 점검'], true, "늦게 닿은 옛 전체 현황이 '지금 점검' 을 풀었습니다(N1)");
});

test('지켜보는 회차 — 나중에 보낸 전체 현황의 안 돎도 띠를 지우지 않고(끝은 /service 만) · 같은 회차의 진행 수는 뒤로 가지 않는다(N1 ② ③)', async ({ page, api }) => {
  await waitVisible(page, '.oss-run', { hasText: '52 / 100대' }, '도는 회차(52/100)의 띠가 없습니다');
  await page.clock.runFor(500);                         // 이 뒤에 보내는 전체 현황이 더 최신
  api.handlers['GET /'] = () => ({ status: 200, body: base({ running: runOf('r1', 46) }) });
  const g = api.count('GET /');
  // 다시 읽기는 /service 도 묻는다 — 그 응답은 붙들어 두어(늦음) 화면이 가진 /service 는 앞서 보낸 것으로 남게(전체 현황이 더 최신)
  const s1 = api.hold('GET /service');
  await head(page, '다시 읽기').click(); await api.waitCount('GET /', g + 1); await s1.arrived; await settle(page, 10);
  check1(await visible(page, '.oss-run', { hasText: '52 / 100대' }), `같은 회차인데 진행 수가 뒤로 갔습니다(띠: ${await el(page, '.oss-run').innerText().catch(() => '없음')} — N1 ③)`);
  api.handlers['GET /'] = () => ({ status: 200, body: base({ running: null }) });
  await page.clock.runFor(500);
  const s2 = api.hold('GET /service');
  await head(page, '다시 읽기').click(); await api.waitCount('GET /', g + 2); await s2.arrived; await settle(page, 10);
  check1(await visible(page, '.oss-run'), "지켜보는 회차가 있고 /service 가 살아 있는데 전체 현황의 '안 돎' 이 띠를 지웠습니다(N1 ②)");
  s1.reply(200, svcBody(runOf('r1', 52), null)); s2.reply(200, svcBody(runOf('r1', 53), null));
}, (api) => {
  // /service 는 첫 번만 52 로 답하고 그 뒤 조회는 붙들지 않되 시계를 흘리지 않으므로 다시 묻지 않는다(폴링 3초 전)
  api.handlers['GET /service'] = () => ({ status: 200, body: svcBody(runOf('r1', 52), null) });
});

test('R6 — /service 를 못 읽는 동안 다시 읽은 전체 현황이 이긴다(오래된 진행이 잠금을 붙잡지 않음 · K15 · K16)', async ({ page, api }) => {
  await waitVisible(page, '.oss-run', undefined, '도는 회차인데 진행 띠가 없습니다');
  await api.waitCount('GET /service', 1); await settle(page);
  await advanceUntilNext(page, api, 'GET /service', '/service', 10_000);
  await advanceUntilNext(page, api, 'GET /service', '/service', 10_000);
  await waitVisible(page, '.oss-run', { hasText: '진행 상태를 읽지 못하고 있습니다' }, '연속 실패인데 띠에 못 읽음 표시가 없습니다');
  const g = api.count('GET /');
  await head(page, '다시 읽기').click();               // (시계는 runFor 로 6초 넘게 흘렀다 — 이 전체 현황이 첫 /service 보다 나중에 보낸 것)
  await api.waitCount('GET /', g + 1);
  await waitHidden(page, '.oss-run', undefined, '다시 읽은 전체 현황(안 돎)이 오래된 진행 띠를 지우지 못했습니다(R6 · K15 · K16)');
  await waitDisabled(page, ['.oss-head button', '지금 점검'], false, "다시 읽은 전체 현황(안 돎)인데 '지금 점검' 이 잠겨 있습니다");
}, (api) => {
  let n = 0;
  api.handlers['GET /service'] = () => { n += 1; return n === 1 ? { status: 200, body: svcBody(runOf('r1', 40), null) } : { status: 500, body: { ok: false } }; };
  // 처음 전체 현황은 /service 보다 먼저 보낸다(시계가 멈춰 있어 같은 시각 — /service 가 이긴다)
});

test('다시 읽기 실패 — 화면 · 탭이 남고 한 줄이 뜨며 성공하면 사라진다 · 응답 없음이면 앞 현황을 지운다 · 403 은 권한 안내(K2 · K3 · K26 · N3)', async ({ page, api }) => {
  await waitVisible(page, '.oss-kpi');
  api.handlers['GET /'] = () => ({ status: 500, body: { ok: false } });
  await head(page, '다시 읽기').click();
  await waitVisible(page, '.oss-stale', undefined, '다시 읽기 실패에 한 줄이 없습니다(K2)');
  check1(await page.locator('.oss-tab').count() === 5, '다시 읽기 실패로 탭이 사라졌습니다(K2)');
  delete api.handlers['GET /'];
  await page.locator('.oss-stale button', { hasText: '다시 읽기' }).click();
  await waitHidden(page, '.oss-stale', undefined, '다시 읽기가 성공했는데 한 줄이 남았습니다(K3)');
  api.handlers['GET /'] = () => ({ status: 503, body: { ...base(), ok: false, error: 'ossec-unavailable', overview: undefined, message: '보안 서비스가 응답하지 않습니다' } });
  await head(page, '다시 읽기').click();
  await waitVisible(page, '.oss-down', undefined, '503(응답 없음)인데 알림이 없습니다');
  await waitHidden(page, '.oss-kpi', undefined, '응답 없음인데 앞 전체 현황 값이 남았습니다(K26)');
  delete api.handlers['GET /'];
  await head(page, '다시 읽기').click(); await waitVisible(page, '.oss-kpi');
  api.handlers['GET /'] = () => ({ status: 403, body: { ok: false, error: 'forbidden', reason: '이 도구를 볼 권한이 없습니다' } });
  await head(page, '다시 읽기').click();
  await waitHidden(page, '.oss-tab', undefined, '다시 읽기가 403 인데 탭이 남았습니다(N3 — 권한 안내로 바뀌어야)');
});

test('숨긴 탭 — 편집이 남고 숨긴 동안 요청을 보내지 않으며 다시 열 때 한 번 읽는다(K1 · K1b · R14)', async ({ page, api }) => {
  await tab(page, '설정 · 예외'); await api.waitCount('GET /settings', 1);
  const hour = pane(page).locator('.oss-field', { hasText: '시각' }).locator('select');
  await hour.waitFor({ state: 'visible', timeout: WAIT_MS });
  await hour.selectOption('9');
  await tab(page, '전체 현황');
  const s = api.count('GET /settings'); const g = api.count('GET /');
  await head(page, '다시 읽기').click();
  await api.waitCount('GET /', g + 1); await settle(page, 10);
  check1(api.count('GET /settings') === s, `숨긴 설정 탭이 다시 읽기에 요청을 보냈습니다(${api.count('GET /settings') - s}번)`);
  await tab(page, '설정 · 예외');
  await api.waitCount('GET /settings', s + 1);
  await settle(page);
  check1(await hour.inputValue() === '9', `탭을 옮겼다 돌아오니 저장하지 않은 시각 편집이 사라졌습니다(값 ${await hour.inputValue()} — K1 · K1b)`);
  check1(await visible(page, 'text=저장하지 않은 바꿈이 있습니다'), "탭을 옮긴 뒤 '저장하지 않은 바꿈' 글이 사라졌습니다");
});

test('새로 읽기 — 보이는 탭(대상 목록 · 상세 · 항목별 · 항목 상세 · 설정)이 다시 읽기를 따른다(K10 · K11 · K12 · K35)', async ({ page, api }) => {
  await tab(page, '대상별'); await api.waitCount('GET /targets', 1);
  await page.locator('.oss-row', { hasText: 'vm-a' }).click(); await api.waitCount('GET /target', 1);
  await waitVisible(page, '.oss-detail .oss-kpis');
  await head(page, '다시 읽기').click(); await settle(page);
  await api.waitCount('GET /targets', 2); await api.waitCount('GET /target', 2);
  await tab(page, '항목별'); await api.waitCount('GET /checks', 1);
  await pane(page).locator('.oss-row').first().click(); await api.waitCount('GET /check', 1);
  await head(page, '다시 읽기').click(); await settle(page);
  await api.waitCount('GET /checks', 2); await api.waitCount('GET /check', 2);
  await tab(page, '설정 · 예외'); await api.waitCount('GET /settings', 1);
  await head(page, '다시 읽기').click(); await settle(page);
  await api.waitCount('GET /settings', 2);
});

test('쓰기 — 저장 중 버튼 잠금 · 성공 뒤 전체 현황과 보이는 탭을 다시 읽는다(K13 · K14)', async ({ page, api }) => {
  await tab(page, '설정 · 예외'); await api.waitCount('GET /settings', 1);
  await waitVisible(page, '.oss-pane:not([hidden]) button', { hasText: '끔' });
  const g = api.count('GET /'); const s = api.count('GET /settings');
  const put = api.hold('PUT /settings');
  await pane(page).locator('button', { hasText: '끔' }).first().click();
  await put.arrived;
  await waitDisabled(page, ['.oss-pane:not([hidden]) button', '고른 대상만…'], true, '저장을 보내는 중인데 다른 쓰기 버튼이 열려 있습니다(K13)');
  api.rev += 1; put.reply(200, { ok: true, config: settings(api.rev).config });
  await api.waitCount('GET /', g + 1);
  await api.waitCount('GET /settings', s + 1);   // K14: 쓰기 성공 뒤 이 탭도 다시 읽는다
});

test('결과 글 — 누른 상세 안에 · 다른 대상으로 옮기면 머리에 대상 이름과 함께(K8 · K8b · K34 · N6)', async ({ page, api }) => {
  await tab(page, '대상별'); await page.locator('.oss-row', { hasText: 'vm-a' }).click();
  await waitVisible(page, '.oss-detail .oss-kpis');
  api.handlers['POST /run'] = () => ({ status: 409, body: { ok: false, error: 'no-targets', message: '점검할 대상이 없습니다 — 건너뜀: 뺀 대상 1' } });
  const sv = api.count('GET /service');
  await page.locator('.oss-detail button', { hasText: '이 대상만 다시 점검' }).click();
  await api.waitCount('GET /service', sv + 1);   // 409 뒤 진행 상태를 다시 묻는다(남이 돌리는 회차를 띠로 — K32)
  await waitVisible(page, '.oss-detail .oss-msg', { hasText: '점검할 대상이 없습니다' }, '상세에서 누른 다시 점검의 거절 글이 상세 안에 없습니다(K8)');
  check1(!(await visible(page, '.oss > .oss-msg')), '거절 글이 상세와 머리에 함께 보입니다');
  await page.locator('.oss-row', { hasText: 'vm-b' }).click(); await waitVisible(page, '.oss-detail h3', { hasText: 'vm-b' });
  check1(!(await visible(page, '.oss-detail .oss-msg', { hasText: '점검할 대상이 없습니다' })), '다른 대상(vm-b)의 상세에 vm-a 의 결과 글이 보입니다(K34)');
  await waitVisible(page, '.oss > .oss-msg', { hasText: 'vm-a — 점검할 대상이 없습니다' }, '다른 대상으로 옮긴 뒤 머리의 결과 글에 대상 이름이 없습니다(N6)');
  // 시작(202) 알림도 누른 상세 안에(진행 조회는 붙들어 회차가 끝나지 않게)
  delete api.handlers['POST /run'];
  const svc = api.hold('GET /service');
  await page.locator('.oss-detail button', { hasText: '이 대상만 다시 점검' }).click();
  await waitVisible(page, '.oss-detail .oss-msg', { hasText: '점검을 시작했습니다' }, '상세에서 시작한 회차의 시작 알림이 상세 안에 없습니다(K8b)');
  await svc.arrived; svc.reply(200, svcBody(runOf('r9'), null));
});

test('대상을 바꾸면 상세 폼이 닫히고 앞 대상의 입력이 넘어가지 않는다(J1 key)', async ({ page, api }) => {
  await tab(page, '대상별'); await page.locator('.oss-row', { hasText: 'vm-a' }).click();
  await waitVisible(page, '.oss-detail .oss-kpis');
  await page.locator('.oss-detail button', { hasText: '점검에서 빼기' }).click();
  await page.locator('.oss-form .oss-field', { hasText: '사유' }).locator('input').fill('앞 대상 사유');
  await page.locator('.oss-row', { hasText: 'vm-b' }).click(); await waitVisible(page, '.oss-detail h3', { hasText: 'vm-b' });
  await settle(page);
  check1(await page.locator('.oss-detail .oss-form').count() === 0, '대상을 바꿨는데 앞 대상의 빼기 폼이 남았습니다(J1)');
});

test('N2 — 숨긴 탭에서 돌아오면 새로 읽기가 끝날 때까지 저장을 잠근다(옛 판으로 409 없음)', async ({ page, api }) => {
  await tab(page, '대상별'); await page.locator('.oss-row', { hasText: 'vm-a' }).click();
  await waitVisible(page, '.oss-detail .oss-kpis');
  await page.locator('.oss-detail button', { hasText: '점검에서 빼기' }).click();
  await page.locator('.oss-form .oss-field', { hasText: '사유' }).locator('input').fill('돌아와 저장');
  await tab(page, '설정 · 예외'); await waitVisible(page, '.oss-pane:not([hidden]) button', { hasText: '끔' });
  const s = api.count('GET /settings');
  await pane(page).locator('button', { hasText: '끔' }).first().click();
  await api.waitCount('GET /settings', s + 1);          // 판 2
  const t = api.hold('GET /target');
  await tab(page, '대상별');
  await t.arrived;
  await waitDisabled(page, ['.oss-form button', '저장'], true, '돌아와 새로 읽는 중인데 저장 버튼이 열려 있습니다(N2)');
  t.reply(200, target('t-a', { rev: api.rev }));
  await waitDisabled(page, ['.oss-form button', '저장'], false, '새로 읽기가 끝났는데 저장 버튼이 잠겨 있습니다');
  const p = api.count('PUT /settings');
  await page.locator('.oss-form button', { hasText: '저장' }).click();
  await api.waitCount('PUT /settings', p + 1);
  await waitVisible(page, '.oss-detail .oss-msg', { hasText: '점검에서 뺐습니다' }, '돌아와 저장했는데 성공 글이 없습니다(옛 판 409?)');
});

test('N2 — 설정 탭도 돌아와 새로 읽는 동안 쓰기 버튼을 잠근다', async ({ page, api }) => {
  await tab(page, '설정 · 예외'); await waitVisible(page, '.oss-pane:not([hidden]) button', { hasText: '끔' });
  await tab(page, '전체 현황');
  const g = api.count('GET /');
  await head(page, '다시 읽기').click(); await api.waitCount('GET /', g + 1); await settle(page);
  const h = api.hold('GET /settings');
  await tab(page, '설정 · 예외');
  await h.arrived;
  await waitDisabled(page, ['.oss-pane:not([hidden]) button', '끔'], true, '돌아와 새로 읽는 중인데 설정의 쓰기 버튼이 열려 있습니다(N2)');
  h.reply(200, settings(api.rev));
  await waitDisabled(page, ['.oss-pane:not([hidden]) button', '끔'], false, '새로 읽기가 끝났는데 설정의 쓰기 버튼이 잠겨 있습니다');
});

test('연장 폼 — 열면 남고, 그 빼기를 풀면 닫힌다(K9 · R13)', async ({ page, api }) => {
  let excl = [EXCL];
  api.handlers['GET /settings'] = () => ({ status: 200, body: settings(api.rev, { exclusions: excl }) });
  api.handlers['PUT /settings'] = (e) => { if (e.body?.req?.op === 'exclude-remove') excl = []; api.rev += 1; return { status: 200, body: { ok: true, config: settings(api.rev, { exclusions: excl }).config } }; };
  await tab(page, '설정 · 예외'); await waitVisible(page, '.oss-pane:not([hidden]) tr', { hasText: '교체 예정' });
  const row = pane(page).locator('tr', { hasText: '교체 예정' });
  await row.locator('button', { hasText: '연장' }).click(); await settle(page);
  check1(await visible(page, '.oss-form', { hasText: '연장 — vm-c' }), '연장 폼이 열리지 않았거나 곧바로 닫혔습니다(K9)');
  await row.locator('button', { hasText: '풀기' }).click();
  await waitHidden(page, '.oss-form', { hasText: '연장' }, '그 빼기를 풀었는데 연장 폼이 남았습니다(R13)');
});

test('권한이 줄면 없어진 탭에서 남은 탭으로 옮긴다(K20)', async ({ page, api }) => {
  await tab(page, '설정 · 예외'); await api.waitCount('GET /settings', 1);
  api.handlers['GET /'] = () => ({ status: 200, body: base({ canWrite: false }) });
  await head(page, '다시 읽기').click();
  try { await page.locator('.oss-tab.on', { hasText: '전체 현황' }).waitFor({ timeout: WAIT_MS }); } catch { throw new Fail('설정 탭이 없어졌는데 첫 탭으로 옮기지 않았습니다(K20)'); }
});

test('범위 밖 다시 점검 — 끈 vCenter 는 잠그고 인벤토리 사유는 연다(R17 · N4)', async ({ page, api }) => {
  let reason = 'off';
  api.handlers['GET /target'] = (e) => ({ status: 200, body: target(e.q.id, { gone: true, goneReason: reason, goneAt: null }) });
  await tab(page, '대상별'); await page.locator('.oss-row', { hasText: 'vm-a' }).click();
  await waitVisible(page, '.oss-detail .oss-kpis');
  await waitDisabled(page, ['.oss-detail button', '이 대상만 다시 점검'], true, '끈 vCenter 의 대상인데 다시 점검이 열려 있습니다(R17)');
  reason = 'inventory';
  await page.locator('.oss-row', { hasText: 'vm-b' }).click(); await waitVisible(page, '.oss-detail h3', { hasText: 'vm-b' });
  await waitDisabled(page, ['.oss-detail button', '이 대상만 다시 점검'], false, '인벤토리 사유의 대상인데 다시 점검이 잠겨 있습니다(N4)');
});

// ── 실행 ────────────────────────────────────────────────────────────────────────────────────────────────
(async () => {
  const t0 = Date.now();
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
  try { const r = await fetch(`${BASE}/api/health`); if (!r.ok) throw new Error(String(r.status)); } catch (e) { console.error(`[os-sec] 목 서버(${BASE})에 닿지 않습니다: ${e.message}`); process.exit(2); }
  const browser = await chromium.launch({ executablePath: CHROMIUM, args: ['--no-sandbox'] });
  let failed = 0; let ran = 0;
  for (const t of TESTS) {
    if (ONLY && !t.name.startsWith(ONLY)) continue;
    ran += 1;
    const api = new FakeApi();
    let ctx; let page; let errors = [];
    const s = Date.now();
    try {
      if (t.setup) t.setup(api);
      ({ ctx, page, errors } = await open(browser, api));
      await t.fn({ page, api });
      await settle(page);
      if (errors.length) throw new Fail(`화면 오류 ${errors.length}건 — ${errors[0]}`);
      console.log(`통과 · ${t.name} (${((Date.now() - s) / 1000).toFixed(1)}초)`);
    } catch (e) {
      failed += 1;
      console.log(`실패 · ${t.name} — ${e instanceof Fail ? e.message : `예외: ${String(e?.message || e).split('\n')[0]}`}`);
      if (SHOTS && page) await page.screenshot({ path: path.join(SHOTS, `os-sec-fail-${ran}.png`) }).catch(() => {});
    } finally { if (ctx) await ctx.close().catch(() => {}); }
  }
  await browser.close();
  if (!ran) { console.error(`[os-sec] 고른 시험이 없습니다('${ONLY}')`); process.exit(2); }
  console.log(`[os-sec] ${ran}개 중 실패 ${failed}개 · ${((Date.now() - t0) / 1000).toFixed(1)}초`);
  process.exit(failed ? 1 : 0);
})();

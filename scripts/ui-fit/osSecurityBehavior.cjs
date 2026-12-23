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
//   - 폴링 간격은 **화면이 건 타이머의 지연값 자체**로 잰다(setTimeout 을 감싸 그 타이머가 보낸 요청에 지연값을 붙인다 — 반증 3회차 W3-1:
//     요청이 간 화면 시각의 차로 재면, 앞 응답의 반영이 실제 시간으로 늦는 동안 시계가 더 흘러 +584ms 가 나왔다 · 82회 중 2회).
//   - '이 응답이 화면에 반영됐다' 는 표지로 확인한다(전체 현황 응답마다 다른 항목 수 → 머리 글 '높음 항목 N개'). '요청이 가지 않았다' 는 표지가 보인 뒤 센다.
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
/** mark: 이 응답의 표지 — 항목 목록 길이(머리 글 '높음 항목 N개')로 화면에 반영됐는지 본다(기본 2). */
const catalogOf = (mark) => (mark && mark !== CATALOG.length ? Array.from({ length: mark }, (_, i) => ({ id: `L-X-${i}`, os: 'linux', area: 'account', severity: 'high', title: `항목 ${i}` })) : CATALOG);
function base({ running = null, canWrite = true, detail = true, mark = null } = {}) {
  return {
    ok: true, catalog: catalogOf(mark), detail, canWrite, vcNames: { vc1: 'vc-one' }, runner: { running, last: null }, supervisor: { mode: 'systemd' },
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
      // 계약 C8 보강(반증 12회차 — 메인 결정 2026-12-13): 서버는 지금 점검 202 에 그 POST 의 표지(clientRef)를 돌려준다 — 시험이 칸을 직접 정하지 않았으면 그렇게
      if (e.key === 'POST /run' && r.status === 202 && r.body && typeof r.body === 'object' && typeof e.body?.clientRef === 'string' && !Object.hasOwn(r.body, 'clientRef')) r = { ...r, body: { ...r.body, clientRef: e.body.clientRef } };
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
/** 화면이 보낸 그 요청들의 기록 — { t: 화면 시각, timer: 그 요청을 보낸 타이머의 지연값(타이머가 보낸 것이 아니면 null) }(아래 open 의 init script). */
const sentLog = (page, part) => page.evaluate((x) => (window.__ossSent || []).filter((e) => e.p === x), part);
/**
 * 가짜 시계를 흘려 그 요청이 한 번 더 가게 한다 — 돌려주는 것: **그 요청을 보낸 타이머의 지연값**(화면이 setTimeout 에 준 값 그대로).
 * 시계를 얼마나 흘렸는지 · 응답 반영이 실제 시간으로 얼마나 늦었는지와 무관하다(W3-1). maxMs(화면 시각)를 흘려도 안 가면 실패.
 */
async function fireNext(page, api, key, part, maxMs = 30_000, step = 500) {
  const n = api.count(key);
  for (let t = 0; t <= maxMs; t += step) {
    await page.clock.runFor(step); await settle(page, 2);
    if (api.count(key) > n) {
      await api.waitCount(key, n + 1);
      const log = await sentLog(page, part);
      return log.length ? log[log.length - 1].timer : null;
    }
  }
  throw new Fail(`${key} 이 화면 시각 ${maxMs}ms 를 흘려도 다시 가지 않았습니다`);
}
/** 그 경로로 동시에 간 요청 수의 최댓값(화면 기록). */
const maxActive = (page, part) => page.evaluate((x) => (window.__ossMaxActive || {})[x] || 0, part);
/** 그 전체 현황 응답(표지 mark)이 화면에 반영될 때까지 — 머리 글 '높음 항목 N개'. */
async function waitMark(page, mark, msg) {
  try { await page.locator('.oss-title p', { hasText: `높음 항목 ${mark}개` }).first().waitFor({ state: 'visible', timeout: WAIT_MS }); } catch { throw new Fail(msg || `전체 현황 응답(표지 ${mark})이 화면에 반영되지 않았습니다`); }
  await settle(page);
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

async function open(browser, api, { clock = true, headWait = true } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console: ${m.text().slice(0, 160)}`); });
  // 가짜 시계 — 멈춘 채로 시작한다(시간은 시험이 runFor 로만 흐르게: 폴링 간격을 실제로 기다리지 않고 · 실제 시간 흐름에 따라 갈리지 않게)
  if (clock) { await page.clock.install({ time: T0 }); await page.clock.pauseAt(T0 + 1000); }
  // 화면이 보낸 요청의 기록 — 화면 시각과 **그 요청을 보낸 타이머의 지연값**. setTimeout 은 가짜 시계가 깐 것을 감싼다(이 스크립트가 시계 뒤에 실린다 —
  // 감싼 타이머가 아니면 timer 가 null 로 남아 간격 시험이 실패한다: 순서가 바뀌어도 조용히 통과하지 않는다).
  await page.addInitScript(() => {
    const st = window.setTimeout; let cur = null;
    window.setTimeout = function (fn, delay, ...rest) {
      const d = Number(delay) || 0;
      const g = typeof fn === 'function' ? function (...a) { const prev = cur; cur = d; try { return fn.apply(this, a); } finally { cur = prev; } } : fn;
      return st.call(this, g, delay, ...rest);
    };
    // 같은 경로로 **동시에 가는** 요청 수의 최댓값도 센다(앞 응답이 오기 전에 다음을 보내는지 — W4-7: 지연값만 보면 겹침이 안 보였다)
    const f = window.fetch; window.__ossSent = []; window.__ossActive = {}; window.__ossMaxActive = {}; window.__ossAborted = {};
    window.fetch = function (input, init) {
      let p = null;
      try { const u = new URL(typeof input === 'string' ? input : input.url, location.href); if (u.pathname.startsWith('/api/tools/os-security')) { p = u.pathname.slice('/api/tools/os-security'.length) || '/'; window.__ossSent.push({ p, t: Date.now(), timer: cur }); } } catch { /* 기록만 */ }
      if (p == null) return f.call(this, input, init);
      window.__ossActive[p] = (window.__ossActive[p] || 0) + 1;
      window.__ossMaxActive[p] = Math.max(window.__ossMaxActive[p] || 0, window.__ossActive[p]);
      const done = () => { window.__ossActive[p] -= 1; };
      // 화면이 끊은 요청(AbortError)도 센다 — 대체된 요청을 실제로 끊는지(I1)
      return f.call(this, input, init).then((r) => { done(); return r; }, (e) => { done(); if (e && e.name === 'AbortError') window.__ossAborted[p] = (window.__ossAborted[p] || 0) + 1; throw e; });
    };
  });
  await api.install(page);
  await page.goto(`${BASE}/#/tools/os-security`);
  if (!headWait) return { ctx, page, errors };   // 전체 현황을 붙든 시험(W6-2) — 머리는 시험이 답한 뒤에 뜬다
  try { await page.locator('.oss-head').first().waitFor({ state: 'visible', timeout: 60_000 }); } catch { throw new Fail('화면 머리(.oss-head)가 60초 안에 뜨지 않았습니다'); }   // 빈 설정 폴더로 갓 띄운 목 서버는 데모 자료를 채우느라 느리다(반증 2회차 실측)
  return { ctx, page, errors };
}

// ── 시험 ─────────────────────────────────────────────────────────────────────────────────────────────────
const TESTS = [];
const test = (name, fn, setup = null, opts = {}) => TESTS.push({ name, fn, setup, opts });

test('처음 · 다시 읽기 — 진행 상태를 묻는다(K28 · K29)', async ({ page, api }) => {
  await api.waitCount('GET /service', 1);
  await api.waitCount('GET /', 1);
  await head(page, '다시 읽기').click();
  await api.waitCount('GET /', 2);
  await api.waitCount('GET /service', 2);
});

const live = { running: null, mark: null, r6: false, svcHold: null, baseHold: null };
test('도는 회차 — 띠 · 지금 점검 잠금 · 3초 폴링 · 끝나면 다시 읽기(K7 · K31 · R1)', async ({ page, api }) => {
  await waitVisible(page, '.oss-run', undefined, '도는 회차인데 진행 띠가 없습니다');
  await waitDisabled(page, ['.oss-head button', '지금 점검'], true, "도는 중인데 '지금 점검' 이 열려 있습니다(K7)");
  await api.waitCount('GET /service', 1); await settle(page);
  const gap = await fireNext(page, api, 'GET /service', '/service');
  check1(gap === 3_000, `도는 중 진행 조회 타이머가 3초가 아닙니다(${gap}ms)`);
  const n0 = api.count('GET /');
  live.running = null; live.mark = 21;
  await fireNext(page, api, 'GET /service', '/service');
  await api.waitCount('GET /', n0 + 1);   // 회차 끝 — 전체 현황을 다시 읽는다
  await waitMark(page, 21, '회차 끝의 전체 현황 다시 읽기가 반영되지 않았습니다');
  await waitHidden(page, '.oss-run', undefined, '회차가 끝났는데 진행 띠가 남았습니다');
  await waitDisabled(page, ['.oss-head button', '지금 점검'], false, "회차가 끝났는데 '지금 점검' 이 잠겨 있습니다");
  const m = api.count('GET /service');
  await page.clock.runFor(60_000); await settle(page);
  check1(api.count('GET /service') === m, `돌지 않는데 진행을 계속 물었습니다(${api.count('GET /service') - m}번)`);
}, (api) => {
  live.running = runOf('r1'); live.mark = null;
  api.handlers['GET /service'] = () => ({ status: 200, body: svcBody(live.running, null) });
  api.handlers['GET /'] = () => ({ status: 200, body: base({ running: live.running, mark: live.mark }) });
});

test('진행 폴링 실패 — 간격이 3 → 6 → 12초로 넓어지고 성공하면 3초로 · 403 이면 멈춘다(K4 · K5 · K6)', async ({ page, api }) => {
  await api.waitCount('GET /service', 1); await settle(page);   // ok
  const step = async (ms, label) => {
    const gap = await fireNext(page, api, 'GET /service', '/service');
    check1(gap === ms, `${label}: 다음 진행 조회 타이머가 ${ms}ms 가 아니라 ${gap}ms 입니다`);
  };
  await step(3_000, '성공 뒤');          // → 500(실패 1)
  await step(3_000, '실패 1번 뒤');      // → 500(실패 2)
  await step(6_000, '실패 2번 뒤');      // → 500(실패 3)
  await step(12_000, '실패 3번 뒤');     // → ok(실패 수 0)
  await step(3_000, '다시 성공한 뒤');   // → 500(성공이 실패 수를 지웠으면 실패 1 — K4)
  await step(3_000, '성공 뒤 다시 실패 1번 뒤');   // → 403
  // 403 이 화면에 반영된 뒤(띠의 권한 안내)에 시계를 흘린다 — 반영 전에 흘리면 걸릴 타이머를 놓친다
  await waitVisible(page, '.oss-run', { hasText: '권한이 없어 더 묻지 않습니다' }, '403 뒤 띠에 권한 안내가 없습니다');
  await settle(page);
  const n = api.count('GET /service');
  await page.clock.runFor(60_000); await settle(page);
  check1(api.count('GET /service') === n, `403 뒤에도 진행을 물었습니다(${api.count('GET /service') - n}번)`);
}, (api) => {
  const seq = ['ok', 500, 500, 500, 'ok', 500, 403];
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
  old.reply(200, base({ running: null, mark: 31 }));    // 옛 전체 현황이 이제 닿는다(받은 시각은 /service 보다 늦다)
  await waitMark(page, 31);
  check1(await visible(page, '.oss-run'), '늦게 닿은 옛 전체 현황이 진행 띠를 지웠습니다(N1)');
  await waitDisabled(page, ['.oss-head button', '지금 점검'], true, "늦게 닿은 옛 전체 현황이 '지금 점검' 을 풀었습니다(N1)");
});

test('지켜보는 회차 — 나중에 보낸 전체 현황의 안 돎도 띠를 지우지 않고(끝은 /service 만) · 같은 회차의 진행 수는 뒤로 가지 않는다(N1 ② ③)', async ({ page, api }) => {
  await waitVisible(page, '.oss-run', { hasText: '52 / 100대' }, '도는 회차(52/100)의 띠가 없습니다');
  await page.clock.runFor(500);                         // 이 뒤에 보내는 전체 현황이 더 최신
  api.handlers['GET /'] = () => ({ status: 200, body: base({ running: runOf('r1', 46), mark: 41 }) });
  const g = api.count('GET /');
  // 다시 읽기는 /service 도 묻는다 — 그 응답은 붙들어 두어(늦음) 화면이 가진 /service 는 앞서 보낸 것으로 남게(전체 현황이 더 최신)
  const s1 = api.hold('GET /service');
  await head(page, '다시 읽기').click(); await api.waitCount('GET /', g + 1); await s1.arrived; await waitMark(page, 41);
  check1(await visible(page, '.oss-run', { hasText: '52 / 100대' }), `같은 회차인데 진행 수가 뒤로 갔습니다(띠: ${await el(page, '.oss-run').innerText().catch(() => '없음')} — N1 ③)`);
  api.handlers['GET /'] = () => ({ status: 200, body: base({ running: null, mark: 42 }) });
  await page.clock.runFor(500);
  const s2 = api.hold('GET /service');
  await head(page, '다시 읽기').click(); await api.waitCount('GET /', g + 2); await s2.arrived; await waitMark(page, 42);
  check1(await visible(page, '.oss-run'), "지켜보는 회차가 있고 /service 가 살아 있는데 전체 현황의 '안 돎' 이 띠를 지웠습니다(N1 ②)");
  s1.reply(200, svcBody(runOf('r1', 52), null)); s2.reply(200, svcBody(runOf('r1', 53), null));
}, (api) => {
  // /service 는 첫 번만 52 로 답하고 그 뒤 조회는 붙들지 않되 시계를 흘리지 않으므로 다시 묻지 않는다(폴링 3초 전)
  api.handlers['GET /service'] = () => ({ status: 200, body: svcBody(runOf('r1', 52), null) });
});

test('R6 — /service 를 못 읽는 동안 다시 읽은 전체 현황이 이긴다(오래된 진행이 잠금을 붙잡지 않음 · K15 · K16)', async ({ page, api }) => {
  await waitVisible(page, '.oss-run', undefined, '도는 회차인데 진행 띠가 없습니다');
  await api.waitCount('GET /service', 1); await settle(page);
  await fireNext(page, api, 'GET /service', '/service');
  await fireNext(page, api, 'GET /service', '/service');
  await waitVisible(page, '.oss-run', { hasText: '진행 상태를 읽지 못하고 있습니다' }, '연속 실패인데 띠에 못 읽음 표시가 없습니다');
  // 띠의 진행 수(41)는 자동으로 다시 읽은 전체 현황의 값 — 시각도 그 요청을 보낸 때(관찰 · V13 — 전엔 마지막 /service 시각이었다)
  await waitVisible(page, '.oss-run', { hasText: '41 / 100대' }, '자동으로 다시 읽은 전체 현황의 진행 수가 띠에 없습니다');
  const baseAt = await page.evaluate(() => { const l = (window.__ossSent || []).filter((e) => e.p === '/'); return new Date(l[l.length - 1].t).toLocaleString('ko-KR'); });
  const bandTxt = await el(page, '.oss-run').innerText();
  check1(bandTxt.includes(`(진행 수는 ${baseAt}에 보낸 전체 현황의 값)`), `띠의 기준 시각이 진행 수를 준 응답의 시각이 아닙니다('${bandTxt.slice(-70)}' · 기대 ${baseAt} — V13)`);
  const g = api.count('GET /');
  live.r6 = true;                                       // 이제 서버는 '안 돎'
  await head(page, '다시 읽기').click();               // (시계는 runFor 로 6초 넘게 흘렀다 — 이 전체 현황이 첫 /service 보다 나중에 보낸 것)
  await api.waitCount('GET /', g + 1);
  await waitHidden(page, '.oss-run', undefined, '다시 읽은 전체 현황(안 돎)이 오래된 진행 띠를 지우지 못했습니다(R6 · K15 · K16)');
  await waitDisabled(page, ['.oss-head button', '지금 점검'], false, "다시 읽은 전체 현황(안 돎)인데 '지금 점검' 이 잠겨 있습니다");
}, (api) => {
  let n = 0;
  api.handlers['GET /service'] = () => { n += 1; return n === 1 ? { status: 200, body: svcBody(runOf('r1', 40), null) } : { status: 500, body: { ok: false } }; };
  // 처음 전체 현황은 '안 돎'(회차는 /service 가 처음 봄 — 그래야 '시작 뒤에 보낸 /service' 가 있어 보낸 시각 비교(N1 표)를 탄다 · K15 · K16).
  // 못 읽음 문턱에서 화면이 스스로 다시 읽는 전체 현황(W3-2)은 아직 도는 중 — 띠가 '못 읽음' 으로 남는다. 사용자가 다시 읽을 때 '안 돎'(아래 시험 본문).
  let g = 0;
  api.handlers['GET /'] = () => { g += 1; return { status: 200, body: base({ running: g === 1 || live.r6 ? null : runOf('r1', 41) }) }; };
  live.r6 = false;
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
  // 사유(reason) 칸이 없는 403 — 권한 안내는 api.js 가 남긴 원본 오류(상태 403)로 알아본다. 화면이 글로 바꿔 넘기면 그 표지를 잃는다(Q26)
  api.handlers['GET /'] = () => ({ status: 403, body: { ok: false, error: 'forbidden' } });
  await head(page, '다시 읽기').click();
  await waitHidden(page, '.oss-tab', undefined, '다시 읽기가 403 인데 탭이 남았습니다(N3 — 권한 안내로 바뀌어야)');
  await waitVisible(page, '.access-denied .ad-title', { hasText: '권한이 없습니다' }, '다시 읽기 403 인데 권한 안내(접근 제어 화면)가 아닙니다(Q26)');
});

test('숨긴 탭 — 편집이 남고 숨긴 동안 요청을 보내지 않으며 다시 열 때 한 번 읽는다(K1 · K1b · R14)', async ({ page, api }) => {
  await tab(page, '설정 · 예외'); await api.waitCount('GET /settings', 1);
  const hour = pane(page).locator('.oss-field', { hasText: '시각' }).locator('select');
  await hour.waitFor({ state: 'visible', timeout: WAIT_MS });
  await hour.selectOption('9');
  await tab(page, '전체 현황');
  const s = api.count('GET /settings'); const g = api.count('GET /');
  api.handlers['GET /'] = () => ({ status: 200, body: base({ mark: 51 }) });
  await head(page, '다시 읽기').click();
  await api.waitCount('GET /', g + 1); await waitMark(page, 51);   // 다시 읽기가 반영된 뒤(같은 차례에 숨긴 탭이 보냈다면 이미 왔다)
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
  await waitVisible(page, '.oss-form', { hasText: '새로 읽는 중입니다 — 끝나면 저장할 수 있습니다.' }, '새로 읽는 동안 상세 폼에 이유 글이 없습니다(Q29)');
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
  await waitVisible(page, '.oss-pane:not([hidden]) .oss-reloading', { hasText: '새로 읽는 중입니다 — 끝나면 저장할 수 있습니다.' }, '새로 읽는 동안 설정 탭에 이유 글이 없습니다(W3-7)');
  h.reply(200, settings(api.rev));
  await waitDisabled(page, ['.oss-pane:not([hidden]) button', '끔'], false, '새로 읽기가 끝났는데 설정의 쓰기 버튼이 잠겨 있습니다');
  await waitHidden(page, '.oss-pane:not([hidden]) .oss-reloading', undefined, '새로 읽기가 끝났는데 설정 탭의 이유 글이 남았습니다');
});

test('연장 폼 — 열면 남고, 그 빼기를 풀면 닫힌다(K9 · R13)', async ({ page, api }) => {
  let excl = [EXCL];
  api.handlers['GET /settings'] = () => ({ status: 200, body: settings(api.rev, { exclusions: excl }) });
  api.handlers['PUT /settings'] = (e) => { if (e.body?.req?.op === 'exclude-remove') excl = []; api.rev += 1; return { status: 200, body: { ok: true, config: settings(api.rev, { exclusions: excl }).config } }; };
  await tab(page, '설정 · 예외'); await waitVisible(page, '.oss-pane:not([hidden]) tr', { hasText: '교체 예정' });
  const row = pane(page).locator('tr', { hasText: '교체 예정' });
  await row.locator('button', { hasText: '연장' }).click();
  await waitVisible(page, '.oss-form', { hasText: '연장 — vm-c' }, '연장 폼이 열리지 않았습니다');
  await settle(page, 10);
  check1(await visible(page, '.oss-form', { hasText: '연장 — vm-c' }), '연장 폼이 열리자마자 닫혔습니다(K9)');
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

test('W3-2 — 202 뒤 /service 를 못 읽으면 진행 수 없이 점검 중 · 잠금 · 못 읽음이 쌓이면 스스로 다시 읽어 풀린다', async ({ page, api }) => {
  await api.waitCount('GET /service', 1); await settle(page);
  api.handlers['GET /service'] = () => ({ status: 500, body: { ok: false } });
  const svc = api.hold('GET /service');                 // 202 직후의 /service — 붙들어 '묻는 중' 을 본다
  await head(page, '지금 점검').click();
  await svc.arrived;
  await waitVisible(page, '.oss-run', { hasText: '점검 중 — 진행 상태를 묻는 중입니다' }, '202 뒤 진행을 묻는 동안 띠가 없습니다(W3-2)');
  // (이 동안 '지금 점검' 은 '보내는 중…' — 202 를 받고 첫 진행 조회를 기다린다. 잠금은 아래 실패 뒤에 본다)
  svc.reply(500, { ok: false });
  await waitVisible(page, '.oss-run', { hasText: '점검 중 — 진행 상태를 읽지 못하고 있습니다' }, '202 뒤 /service 실패인데 띠가 없습니다(W3-2)');
  await waitVisible(page, '.oss-head .oss-actions .oss-dim', { hasText: '지금 도는 회차(진행 상태를 아직 읽지 못함)' }, '진행 모름인데 머리 글이 보통 회차 글입니다(W20)');
  check1(!/\d+ \/ \d+대/.test(await el(page, '.oss-run').innerText()), '진행을 못 읽었는데 띠에 진행 수가 있습니다');
  await waitDisabled(page, ['.oss-head button', '지금 점검'], true, "202 뒤 /service 실패인데 '지금 점검' 이 열려 있습니다(W3-2)");
  // 두 번째 실패(못 읽음 문턱) — 화면이 전체 현황을 스스로 다시 읽고, 그 '안 돎' 으로 풀린다
  const g = api.count('GET /');
  api.handlers['GET /'] = () => ({ status: 200, body: base({ mark: 61 }) });
  await fireNext(page, api, 'GET /service', '/service');
  await api.waitCount('GET /', g + 1);
  await waitMark(page, 61);
  await waitHidden(page, '.oss-run', undefined, "못 읽음 뒤 다시 읽은 전체 현황(안 돎)인데 '점검 중' 이 남았습니다(W3-2 — 남는 길)");
  await waitDisabled(page, ['.oss-head button', '지금 점검'], false, "못 읽음 뒤 다시 읽은 전체 현황(안 돎)인데 '지금 점검' 이 잠겨 있습니다");
  // 풀린 뒤에는 지켜보기도 끝 — /service 폴링 · 자동 전체 현황 요청이 이어지지 않는다(W4-3)
  await settle(page);
  const g2 = api.count('GET /'); const v2 = api.count('GET /service');
  await page.clock.runFor(120_000); await settle(page);
  check1(api.count('GET /') === g2 && api.count('GET /service') === v2, `풀린 뒤에도 요청이 이어졌습니다(전체 현황 +${api.count('GET /') - g2} · 진행 +${api.count('GET /service') - v2} — W4-3)`);
  check1(!(await visible(page, '.oss > .oss-msg', { hasText: '점검을 시작했습니다' })), '풀린 뒤에도 시작 알림이 남았습니다(W4-3)');
});

test('X1 · R1 — 202 직후 첫 /service 가 벌써 끝이면 끝 처리(전체 현황 다시 읽기 · 시작 알림 치움)가 돈다', async ({ page, api }) => {
  await api.waitCount('GET /service', 1); await settle(page);
  api.handlers['GET /service'] = () => ({ status: 200, body: svcBody(null, { id: 'r9', finished: T0 }) });
  api.handlers['GET /'] = () => ({ status: 200, body: base({ mark: 71 }) });
  const g = api.count('GET /');
  await head(page, '지금 점검').click();
  await api.waitCount('POST /run', 1);
  await api.waitCount('GET /', g + 1);
  await waitMark(page, 71, '빨리 끝난 회차의 끝 처리(전체 현황 다시 읽기)가 돌지 않았습니다(X1)');
  await waitHidden(page, '.oss > .oss-msg', { hasText: '점검을 시작했습니다' }, '빨리 끝난 회차의 시작 알림이 남았습니다(X1)');
});

// (반증 7회차 뒤) 409 busy 알림은 이제 그 지켜보기와 함께 사라진다(W7-3) — '앞 알림을 지운다' 는 지켜보기와 무관한 거절(409 no-targets)로 본다
test('X3 — 지금 점검을 누르면 보내는 동안 앞 알림을 지운다', async ({ page, api }) => {
  api.handlers['POST /run'] = () => ({ status: 409, body: { ok: false, error: 'no-targets', message: '점검할 대상이 없습니다 — 건너뜀: 끈 vCenter 3' } });
  await head(page, '지금 점검').click();
  await waitVisible(page, '.oss > .oss-msg', { hasText: '점검할 대상이 없습니다' });
  await settle(page);
  const p = api.hold('POST /run');
  await head(page, '지금 점검').click();
  await p.arrived;
  await waitHidden(page, '.oss > .oss-msg', { hasText: '점검할 대상이 없습니다' }, '다시 누른 뒤 보내는 동안 앞 알림이 남았습니다(X3)');
  p.reply(409, { ok: false, error: 'no-targets', message: '점검할 대상이 없습니다 — 건너뜀: 끈 vCenter 3' });
}, (api) => { api.handlers['GET /service'] = () => ({ status: 200, body: svcBody(null, null) }); });

test('W3-4 — 늦게 닿은 옛 전체 현황(도는 중)은 더 새 /service(안 돎)가 있으면 지켜보기를 심지 않는다(군더더기 끝 처리 없음) · 어긋난 두 응답은 확인 읽기 한 번(I13)', async ({ page, api }) => {
  await api.waitCount('GET /service', 1); await settle(page);
  const old = api.hold('GET /');
  await head(page, '다시 읽기').click();
  await old.arrived;                                    // 서버는 이때 x1 이 도는 중을 읽었다
  await api.waitCount('GET /service', 2); await settle(page);   // 같은 때 보낸 /service 는 곧바로 '안 돎'
  old.reply(200, base({ running: runOf('x1', 5), mark: 81 }));
  await waitMark(page, 81);
  const g = api.count('GET /'); const v = api.count('GET /service');
  check1(!(await visible(page, '.oss-run')), '옛 전체 현황 때문에 진행 띠가 떴습니다');
  // 두 응답이 어긋났다(옛 전체 현황은 도는 중 · 더 새 /service 는 안 돎 — 두 요청이 서버에 닿은 사이에 회차가 시작했거나 끝났다) — 지켜보기는 심지 않고
  // 확인 읽기를 한 번(I13 다 · 반증 10회차 살아남 검사: 그 사이 시작한 회차를 2분 동안 띠 없이 두었다). 그 확인이 둘 다 안 돎이면 더 묻지 않는다
  await page.clock.runFor(20_000); await settle(page);
  check1(api.count('GET /') === g + 1 && api.count('GET /service') === v + 1, `어긋난 두 응답의 확인 읽기가 한 번이 아닙니다(전체 현황 +${api.count('GET /') - g} · 진행 +${api.count('GET /service') - v} — W3-4 · I13)`);
  check1(!(await visible(page, '.oss-run')), '확인 읽기가 안 돎인데 진행 띠가 떴습니다');
  await page.clock.runFor(60_000); await settle(page);
  check1(api.count('GET /') === g + 1 && api.count('GET /service') === v + 1, `확인 읽기가 둘 다 안 돎인데 더 물었습니다(상시 폴링 — I10 · 전체 현황 +${api.count('GET /') - g - 1} · 진행 +${api.count('GET /service') - v - 1})`);
});

test('I13 다 — 늦게 닿은 옛 전체 현황이 보인 회차가 실제로 도는 중이면(그 사이 시작) 확인 읽기가 지켜보기를 연다(서버는 도는데 띠 없이 멈추지 않음)', async ({ page, api }) => {
  await api.waitCount('GET /service', 1); await settle(page);
  const old = api.hold('GET /');
  await head(page, '다시 읽기').click();
  await old.arrived;
  await api.waitCount('GET /service', 2); await settle(page);   // 이 /service 는 회차가 시작하기 전에 닿음 — 안 돎
  api.handlers['GET /service'] = () => ({ status: 200, body: svcBody(runOf('x2', 3), null) });
  api.handlers['GET /'] = () => ({ status: 200, body: base({ running: runOf('x2', 3), mark: 181 }) });
  old.reply(200, base({ running: runOf('x2', 1), mark: 82 }));
  await waitMark(page, 82);
  check1(!(await visible(page, '.oss-run')), '옛 전체 현황 하나로 진행 띠가 떴습니다(W3-4 — 더 새 /service 는 안 돎)');
  await page.clock.runFor(4_000); await settle(page, 10);
  await waitMark(page, 181, '어긋난 두 응답의 확인 읽기(전체 현황)가 가지 않았습니다(I13)');
  await waitVisible(page, '.oss-run', { hasText: '3 / 100대' }, '확인 읽기가 그 회차(x2)를 보였는데 진행 띠가 없습니다(I13)');
});

test('W3-5 · W3-6 — 403 회복 때 보이는 탭만 읽고 · 403 화면에서 다른 사유의 실패는 그 사유로', async ({ page, api }) => {
  await tab(page, '항목별'); await api.waitCount('GET /checks', 1);
  await tab(page, '설정 · 예외'); await api.waitCount('GET /settings', 1);
  await tab(page, '대상별'); await api.waitCount('GET /targets', 1);
  api.handlers['GET /'] = () => ({ status: 403, body: { ok: false, error: 'forbidden', reason: '이 도구를 볼 권한이 없습니다' } });
  await head(page, '다시 읽기').click();
  await waitVisible(page, '.access-denied .ad-title', { hasText: '권한이 없습니다' }, '403 인데 권한 안내가 없습니다');
  // 403 화면에서 다시 읽기가 연결 끊김 — 권한 안내가 아니라 그 사유
  api.handlers['GET /'] = () => 'abort';
  await page.locator('.oss .oss-actions button', { hasText: '다시 읽기' }).click();
  await waitHidden(page, '.access-denied .ad-title', { hasText: '권한이 없습니다' }, '403 화면에서 다시 읽기가 연결 끊김으로 실패했는데 권한 안내가 그대로입니다(W3-6)');
  // 회복 — 보이는 탭(대상별)만 읽고 가 본 항목별 · 설정은 읽지 않는다
  const c = api.count('GET /checks'); const s = api.count('GET /settings'); const t = api.count('GET /targets');
  api.handlers['GET /'] = () => ({ status: 200, body: base({ mark: 91 }) });
  await page.locator('.oss .oss-actions button', { hasText: '다시 읽기' }).click();
  await waitMark(page, 91);
  await api.waitCount('GET /targets', t + 1);
  await settle(page, 6);
  check1(api.count('GET /checks') === c && api.count('GET /settings') === s, `403 회복 때 숨긴 탭이 요청을 보냈습니다(항목별 +${api.count('GET /checks') - c} · 설정 +${api.count('GET /settings') - s} — W3-5)`);
  // 회복한 탭(대상별)에서 곧바로 편집 → 처음 떠났다 돌아와도 남는다(W4-1 — 회복 때 기억에 다시 넣지 않아 첫 이동에 언마운트됐다)
  await page.locator('.oss-row', { hasText: 'vm-a' }).click(); await waitVisible(page, '.oss-detail .oss-kpis');
  await page.locator('.oss-detail button', { hasText: '점검에서 빼기' }).click();
  await page.locator('.oss-form .oss-field', { hasText: '사유' }).locator('input').fill('회복 뒤 편집');
  await tab(page, '전체 현황'); await tab(page, '대상별');
  const kept = await page.locator('.oss-pane:not([hidden]) .oss-form .oss-field', { hasText: '사유' }).locator('input').inputValue().catch(() => '(폼 없음)');
  check1(kept === '회복 뒤 편집', `오류 상자에서 회복한 뒤 탭을 오가니 편집이 사라졌습니다('${kept}' — W4-1)`);
  await tab(page, '설정 · 예외'); await api.waitCount('GET /settings', s + 1);   // 숨겨 두었던 설정은 다시 열 때 그때 읽는다(W3-5)
});

test('W3-8 — 대상 하나 다시 점검의 409 는 그 대상의 사유(다른 VM 수를 싣지 않음)', async ({ page, api }) => {
  api.handlers['POST /run'] = () => ({ status: 409, body: { ok: false, error: 'no-targets', message: '점검할 대상이 없습니다 — 건너뜀: 요청하지 않음 5630', skipped: { off: 0, notSelected: 0, excluded: 0, excludedExpired: 0, notCollectable: 0, notRequested: 5630, delegated: 0, system: 2 } } });
  await tab(page, '대상별'); await page.locator('.oss-row', { hasText: 'vm-a' }).click();
  await waitVisible(page, '.oss-detail .oss-kpis');
  await page.locator('.oss-detail button', { hasText: '이 대상만 다시 점검' }).click();
  await waitVisible(page, '.oss-detail .oss-msg', { hasText: '요청한 대상이 지금 점검 후보에 없습니다(인벤토리에 없음 · 템플릿 · 직접 수집하지 않는 vCenter · 시스템 VM)' }, '409 글이 그 대상의 사유가 아닙니다(W3-8 · 템플릿 — V12)');
  check1(!(await visible(page, '.oss-detail .oss-msg', { hasText: '5630' })), "409 글에 다른 VM 수('요청하지 않음 5630')가 있습니다");
});

test('W3-9 · X2 — 보안 서비스 탭: /service 실패 본문의 판 다름 · 다시 읽기 실패 알림', async ({ page, api }) => {
  await tab(page, '보안 서비스');
  await waitVisible(page, '.oss-kpi', { hasText: '판이 다름' }, '/service 가 판 다름(code)인데 탭이 판 다름이 아닙니다(W3-9)');
  api.handlers['GET /service'] = () => ({ status: 500, body: { ok: false } });
  await head(page, '다시 읽기').click();
  await waitVisible(page, 'p.oss-dim', { hasText: '보안 서비스 상태를 새로 읽지 못하고 있습니다' }, '/service 다시 읽기가 실패했는데 탭에 알림이 없습니다(X2)');
}, (api) => { api.handlers['GET /service'] = () => ({ status: 200, body: { ok: true, up: false, error: 'ossec-unavailable', code: 'version-mismatch', message: '포탈과 보안 서비스의 판이 다릅니다 — 둘 다 다시 시작하세요', status: {}, runner: { running: null, last: null }, supervisor: { mode: 'systemd' } } }); });

test('X4 — 응답 없음(503)을 받은 시각을 기준 시각으로 적는다', async ({ page, api }) => {
  await waitVisible(page, '.oss-kpi');
  await page.clock.runFor(60_000);
  api.handlers['GET /'] = () => ({ status: 503, body: { ...base(), ok: false, error: 'ossec-unavailable', overview: undefined, message: '보안 서비스가 응답하지 않습니다' } });
  const sentAt = await page.evaluate(() => Date.now());
  await head(page, '다시 읽기').click();
  await waitVisible(page, '.oss-down');
  api.handlers['GET /'] = () => ({ status: 500, body: { ok: false } });
  await head(page, '다시 읽기').click();
  await waitVisible(page, '.oss-stale');
  const want = await page.evaluate((t) => new Date(t).toLocaleString('ko-KR'), sentAt);
  const got = await el(page, '.oss-stale').innerText();
  check1(got.includes(`보이는 값은 ${want} 기준`), `한 줄의 기준 시각이 응답 없음을 받은 때(${want})가 아닙니다 — '${got.slice(0, 80)}'(X4)`);
});

test('Q14 · Q20 — 거르기에 판정할 항목 없음 · 상세의 버려진 응답은 새로 읽는 중을 풀지 않는다', async ({ page, api }) => {
  await tab(page, '대상별'); await api.waitCount('GET /targets', 1);
  const opts = await pane(page).locator('.oss-field', { hasText: '상태' }).locator('option').allInnerTexts();
  check1(opts.includes('판정할 항목 없음'), `상태 거르기에 '판정할 항목 없음' 이 없습니다(Q14 — ${opts.join(',')})`);
  await page.locator('.oss-row', { hasText: 'vm-a' }).click(); await waitVisible(page, '.oss-detail .oss-kpis');
  await page.locator('.oss-detail button', { hasText: '점검에서 빼기' }).click();
  await page.locator('.oss-form .oss-field', { hasText: '사유' }).locator('input').fill('버려진 응답 시험');
  const h1 = api.hold('GET /target'); const h2 = api.hold('GET /target');
  await head(page, '다시 읽기').click(); await h1.arrived;
  await head(page, '다시 읽기').click(); await h2.arrived;
  h1.reply(200, target('t-a', { rev: api.rev }));       // 앞 응답(버려짐)이 먼저 닿는다
  await settle(page, 10);
  await waitDisabled(page, ['.oss-form button', '저장'], true, '버려진 앞 응답이 새로 읽는 중을 풀었습니다(Q20)');
  h2.reply(200, target('t-a', { rev: api.rev }));
  await waitDisabled(page, ['.oss-form button', '저장'], false, '뒤 응답이 닿았는데 저장 버튼이 잠겨 있습니다');
});

test('W4-2 — 409 busy 의 runId 를 지켜봐 /service 를 못 읽어도 점검 중 · 잠금', async ({ page, api }) => {
  await api.waitCount('GET /service', 1); await settle(page);
  api.handlers['POST /run'] = () => ({ status: 409, body: { ok: false, error: 'busy', message: '점검이 이미 돌고 있습니다', runId: 'x9' } });
  api.handlers['GET /service'] = () => ({ status: 500, body: { ok: false } });
  await head(page, '지금 점검').click();
  await waitVisible(page, '.oss-run', { hasText: '점검 중 — 진행 상태를 읽지 못하고 있습니다' }, '409 busy 뒤 /service 실패인데 띠가 없습니다(W4-2)');
  await waitDisabled(page, ['.oss-head button', '지금 점검'], true, "409 busy 뒤 /service 실패인데 '지금 점검' 이 열려 있습니다(W4-2)");
});

test('W4-4 · E1 — /service 403 이면 전체 현황을 한 번 스스로 읽고 · 다시 읽기 한 번에 전체 현황은 한 건', async ({ page, api }) => {
  await api.waitCount('GET /service', 1); await settle(page);
  api.handlers['GET /service'] = () => ({ status: 403, body: { ok: false, error: 'forbidden' } });
  api.handlers['GET /'] = () => ({ status: 200, body: base({ running: runOf('r9', 3), mark: 101 }) });
  const g = api.count('GET /');
  await head(page, '지금 점검').click();
  await api.waitCount('GET /', g + 1);                  // 403 — 한 번 스스로 읽음(E1)
  await waitMark(page, 101);
  api.handlers['GET /'] = () => ({ status: 200, body: base({ running: runOf('r9', 4), mark: 102 }) });
  await head(page, '다시 읽기').click();
  await waitMark(page, 102); await api.waitCount('GET /service', 3); await settle(page, 10);
  check1(api.count('GET /') === g + 2, `/service 403 + 지켜보는 중의 다시 읽기 한 번에 전체 현황이 ${api.count('GET /') - g - 1}건 갔습니다(W4-4)`);
});

test('W4-7 — 앞 /service 응답이 오기 전에는 다음을 보내지 않는다(202 직후 겹침 없음)', async ({ page, api }) => {
  await api.waitCount('GET /service', 1); await settle(page);
  const h = api.hold('GET /service');
  await head(page, '지금 점검').click();
  await h.arrived;
  const n = api.count('GET /service');
  await page.clock.runFor(10_000); await settle(page);   // 3초 폴링 타이머가 지나도
  check1(api.count('GET /service') === n, `앞 /service 응답이 오기 전에 다음을 보냈습니다(+${api.count('GET /service') - n} — W4-7)`);
  h.reply(200, svcBody(runOf('r9', 1), null));
  const gap = await fireNext(page, api, 'GET /service', '/service');
  check1(gap === 3_000, `앞 응답이 온 뒤 다음 조회 타이머가 3초가 아닙니다(${gap})`);
  check1(await maxActive(page, '/service') === 1, `/service 가 ${await maxActive(page, '/service')}건 겹쳐 갔습니다(W4-7)`);
});

test('W9 · W8 — 지켜보지 않으면 /service 실패에 전체 현황을 읽지 않고 · 지켜보는 동안은 2 · 5번째 실패에서만', async ({ page, api }) => {
  await api.waitCount('GET /service', 1); await settle(page);
  // 지켜보지 않음 — 409 no-targets 뒤의 진행 조회(전체 현황을 함께 보내지 않는 길)가 두 번 실패해도 전체 현황을 읽지 않는다(W9)
  api.handlers['GET /service'] = () => ({ status: 500, body: { ok: false } });
  api.handlers['POST /run'] = () => ({ status: 409, body: { ok: false, error: 'no-targets', message: '점검할 대상이 없습니다', skipped: { off: 1 } } });
  let g = api.count('GET /');
  for (let i = 0; i < 2; i += 1) {
    const v = api.count('GET /service');
    await head(page, '지금 점검').click(); await api.waitCount('GET /service', v + 1); await settle(page, 8);
  }
  check1(api.count('GET /') === g, `지켜보지 않는데 /service 실패가 전체 현황을 불렀습니다(+${api.count('GET /') - g} — W9)`);
  delete api.handlers['POST /run'];
  api.handlers['GET /service'] = () => ({ status: 500, body: { ok: false } });
  // 지켜보는 중(202) — 전체 현황은 도는 중이라 풀리지 않음 · 실패 1~5 에서 전체 현황 요청은 2 · 5번째에만
  api.handlers['GET /'] = () => ({ status: 200, body: base({ running: runOf('r9', 2) }) });
  const s0 = api.count('GET /service');
  await head(page, '지금 점검').click(); await api.waitCount('GET /service', s0 + 1); await settle(page);   // 실패 1(앞의 실패 수 3 에 이어서 4)
  const per = [];
  for (let i = 0; i < 4; i += 1) { const b = api.count('GET /'); await fireNext(page, api, 'GET /service', '/service', 60_000); await settle(page, 4); per.push(api.count('GET /') - b); }
  check1(per.reduce((a, b) => a + b, 0) <= 2 && per.filter((x) => x > 0).length >= 1, `지켜보는 동안 실패마다 전체 현황을 읽었습니다(${per.join(',')} — W8)`);
});

test('W4 · W6 — 202 전에 보낸 현황은 시작 뒤 것으로 세지 않고(가는 중이어도 자동 다시 읽기를 막지 않음) · 202 뒤의 도는 중 현황 값을 띠에', async ({ page, api }) => {
  await api.waitCount('GET /service', 1); await settle(page);
  api.handlers['GET /service'] = () => ({ status: 500, body: { ok: false } });
  const old = api.hold('GET /');
  await head(page, '다시 읽기').click(); await old.arrived;   // 202 전에 보낸 현황(아직 가는 중)
  await api.waitCount('GET /service', 2); await settle(page);   // 함께 보낸 /service 는 실패 1
  api.handlers['GET /'] = () => ({ status: 200, body: base({ running: runOf('r9', 7), mark: 112 }) });
  const g = api.count('GET /');
  await head(page, '지금 점검').click(); await api.waitCount('POST /run', 1);
  // 202 뒤 첫 /service 실패가 못 읽음 문턱(전체 실패 2) — 그 자리에서 전체 현황을 스스로 읽는다(반증 7회차 관찰 — 한 박자 늦지 않게) · 가는 옛 현황은 시작 전 것이라 막지 않음
  await api.waitCount('GET /', g + 1).catch(() => { throw new Fail('202 전에 보낸 현황을 시작 뒤 것으로 세어 자동 다시 읽기를 막았습니다(W4 · W5-2)'); });
  await waitMark(page, 112);
  await waitVisible(page, '.oss-run', { hasText: '7 / 100대' }, '202 뒤에 보낸 도는 중 현황의 값이 띠에 없습니다(W6)');
  old.reply(200, base({ running: null, mark: 111 }));         // 옛 현황(안 돎)은 버려진다
  await settle(page, 8);
  check1(await visible(page, '.oss-run', { hasText: '7 / 100대' }), "202 전에 보낸 '안 돎' 현황이 띠를 풀었습니다(W4)");
});

test('W14 — 대상 하나 다시 점검의 202 글에 다른 VM 수를 싣지 않는다', async ({ page, api }) => {
  api.handlers['POST /run'] = () => ({ status: 202, body: { ok: true, started: true, runId: 'r9', planned: 1, skipped: { notRequested: 5630, notCollectable: 0, system: 2 } } });
  api.handlers['GET /service'] = () => ({ status: 200, body: svcBody(runOf('r9'), null) });
  await tab(page, '대상별'); await page.locator('.oss-row', { hasText: 'vm-a' }).click(); await waitVisible(page, '.oss-detail .oss-kpis');
  await page.locator('.oss-detail button', { hasText: '이 대상만 다시 점검' }).click();
  await waitVisible(page, '.oss-detail .oss-msg', { hasText: '점검을 시작했습니다 — 대상 1대' });
  const t = await el(page, '.oss-detail .oss-msg', { hasText: '점검을 시작했습니다' }).innerText();
  check1(!/5,630|5630|고르지 않음|시스템 VM/.test(t), `대상 하나 202 글에 다른 VM 수가 실렸습니다('${t}' — W14)`);
});

test('W17 · W28 — 범위 표기는 한 줄 · 칸 이름은 낱말 가운데서 갈리지 않음(계산 스타일 · 줄 수)', async ({ page, api }) => {
  await tab(page, '설정 · 예외'); await waitVisible(page, '.oss-pane:not([hidden]) .oss-nowrap');
  const r = await page.evaluate(() => {
    const nw = document.querySelector('.oss-pane:not([hidden]) .oss-nowrap');
    const sp = nw.parentElement;
    return { ws: getComputedStyle(nw).whiteSpace, rects: nw.getClientRects().length, wb: getComputedStyle(sp).wordBreak };
  });
  check1(r.ws === 'nowrap' && r.rects === 1, `범위 표기가 한 줄이 아닙니다(white-space ${r.ws} · 줄 조각 ${r.rects} — W17)`);
  check1(r.wb === 'keep-all', `칸 이름이 낱말 가운데서 줄을 바꿀 수 있습니다(word-break ${r.wb} — W28)`);
});

test('W5-1 — 409 busy 의 runId 가 null(서버가 회차를 세우는 중)이면 끝으로 보지 않고 세우는 중 띠 · 잠금 → 도는 회차가 보이면 그 값', async ({ page, api }) => {
  await api.waitCount('GET /service', 1); await settle(page);
  let phase = 'starting';
  api.handlers['POST /run'] = () => ({ status: 409, body: { ok: false, error: 'busy', message: '점검이 이미 돌고 있습니다', runId: null } });
  api.handlers['GET /service'] = () => ({ status: 200, body: phase === 'starting' ? { ...svcBody(null, null), runner: { running: null, last: null, starting: true } } : svcBody(runOf('r5', 9), null) });
  await head(page, '지금 점검').click();
  await waitVisible(page, '.oss-run', { hasText: '점검 중 — 회차를 세우는 중입니다' }, "runId null 인 409 뒤 /service 가 '세우는 중' 인데 띠가 없습니다(W5-1)");
  await waitDisabled(page, ['.oss-head button', '지금 점검'], true, "회차를 세우는 중인데 '지금 점검' 이 열려 있습니다(W5-1)");
  phase = 'running';
  await fireNext(page, api, 'GET /service', '/service');
  await waitVisible(page, '.oss-run', { hasText: '9 / 100대' }, '세운 뒤 도는 회차의 값이 띠에 없습니다(W5-1)');
});

test('W6-1 — 세우는 중을 본 뒤 /service 를 못 읽으면 더 새 전체 현황(도는 중)이 띠를 정하고 못 읽음을 알린다', async ({ page, api }) => {
  await api.waitCount('GET /service', 1); await settle(page);
  let phase = 'starting';
  api.handlers['POST /run'] = () => ({ status: 409, body: { ok: false, error: 'busy', message: '점검이 이미 돌고 있습니다', runId: null } });
  api.handlers['GET /service'] = () => (phase === 'starting' ? { status: 200, body: { ...svcBody(null, null), runner: { running: null, last: null, starting: true } } } : { status: 500, body: { ok: false } });
  api.handlers['GET /'] = () => ({ status: 200, body: base({ running: runOf('r5', 34), mark: 181 }) });
  await head(page, '지금 점검').click();
  await waitVisible(page, '.oss-run', { hasText: '점검 중 — 회차를 세우는 중입니다' }, "runId null 인 409 뒤 '세우는 중' 띠가 없습니다");
  phase = 'fail';
  const g = api.count('GET /');
  await fireNext(page, api, 'GET /service', '/service');      // 실패 1
  await fireNext(page, api, 'GET /service', '/service');      // 실패 2 — 못 읽음 문턱 · 전체 현황을 스스로 읽는다
  await api.waitCount('GET /', g + 1); await waitMark(page, 181);
  await waitVisible(page, '.oss-run', { hasText: '34 / 100대' }, "세우는 중을 본 뒤 /service 를 못 읽는데 더 새 전체 현황의 진행 수가 띠에 없습니다(W6-1 — '세우는 중' 에 머묾)");
  const t = await el(page, '.oss-run').innerText();
  check1(t.includes('진행 상태를 읽지 못하고 있습니다') && !t.includes('세우는 중'), `띠에 못 읽음 글이 없거나 '세우는 중' 이 남았습니다('${t}' — W6-1)`);
});

test('W6-2 — 들어올 때 /service 403 이 전체 현황보다 먼저 닿아도 요청은 한 건씩 · 띠는 처음부터 권한 안내', async ({ page, api }) => {
  await api.waitCount('GET /service', 1); await live.baseHold.arrived;
  // /service 403 응답이 화면에 반영될 때까지(그 fetch 가 끝나고 메시지 차례를 흘림) — 그 뒤에 전체 현황을 답한다
  try { await page.waitForFunction(() => (window.__ossActive || {})['/service'] === 0, null, { timeout: WAIT_MS }); } catch { throw new Fail('/service 403 응답이 화면에 닿지 않았습니다'); }
  await settle(page);
  live.baseHold.reply(200, base({ running: runOf('r1', 3), mark: 191 }));
  await waitMark(page, 191);
  await waitVisible(page, '.oss-run', undefined, '도는 회차(전체 현황)인데 띠가 없습니다');
  const t = await el(page, '.oss-run').innerText();
  check1(t.includes('권한이 없어 더 묻지 않습니다'), `403 을 먼저 받았는데 처음 띠에 권한 안내가 없습니다('${t}' — W6-2)`);
  await page.clock.runFor(10_000); await settle(page, 8);
  check1(api.count('GET /service') === 1 && api.count('GET /') === 1, `403 이 먼저 닿은 뒤 요청이 더 갔습니다(진행 ${api.count('GET /service')} · 전체 현황 ${api.count('GET /')} — 각 1이어야 · W6-2)`);
}, (api) => { live.baseHold = api.hold('GET /'); api.handlers['GET /service'] = () => ({ status: 403, body: { ok: false, error: 'forbidden' } }); }, { headWait: false });

test('W6-3 — 세우는 중일 때 띠 · 머리 · 지금 점검 설명 · 알림이 같은 말(회차를 세우는 중)', async ({ page, api }) => {
  await api.waitCount('GET /service', 1); await settle(page);
  api.handlers['POST /run'] = () => ({ status: 409, body: { ok: false, error: 'busy', message: '점검이 이미 돌고 있습니다', runId: null } });
  api.handlers['GET /service'] = () => ({ status: 200, body: { ...svcBody(null, null), runner: { running: null, last: null, starting: true } } });
  await head(page, '지금 점검').click();
  await waitVisible(page, '.oss-run', { hasText: '회차를 세우는 중' }, '세우는 중 띠가 없습니다');
  await settle(page);
  const got = await page.evaluate(() => {
    const btn = [...document.querySelectorAll('.oss-head button')].find((b) => b.textContent.trim() === '지금 점검');
    return { band: document.querySelector('.oss-run')?.innerText || '', head: document.querySelector('.oss-head .oss-actions .oss-dim')?.innerText || '', title: btn?.title || '', msg: document.querySelector('.oss > .oss-msg')?.innerText || '' };
  });
  const bad = Object.entries(got).filter(([, v]) => !v.includes('회차를 세우는 중')).map(([k, v]) => `${k}='${v}'`);
  check1(!bad.length, `세우는 중을 곳마다 다르게 말합니다(${bad.join(' · ')} — W6-3)`);
  check1(!/지금 도는 회차|이미 돌고 있습니다/.test(got.head + got.title + got.msg), `세우는 중인데 '도는 회차' · '이미 돌고 있습니다' 가 보입니다(${JSON.stringify(got)})`);
});

test('I1 — 가던 요청을 새 요청이 대체하면 앞 요청을 끊는다(같은 경로는 동시에 하나) · 끊긴 응답은 버린다', async ({ page, api }) => {
  await api.waitCount('GET /service', 1); await api.waitCount('GET /', 1); await settle(page);
  const h1 = api.hold('GET /service'); const b1 = api.hold('GET /');
  await head(page, '다시 읽기').click(); await h1.arrived; await b1.arrived;
  await head(page, '다시 읽기').click();                      // 둘 다 다시 — 가던 둘은 대체된다
  await api.waitCount('GET /', 3); await api.waitCount('GET /service', 3); await settle(page);
  const ab = await page.evaluate(() => window.__ossAborted || {});
  check1(ab['/service'] === 1 && ab['/'] === 1, `대체된 요청을 끊지 않았습니다(끊음 ${JSON.stringify(ab)} — 각 1이어야 · I1)`);
  h1.reply(200, svcBody(runOf('x1', 1), null)); b1.reply(200, base({ running: runOf('x1', 1), mark: 201 }));   // 끊긴 요청의 응답(도는 중)이 늦게 와도
  await settle(page, 8);
  check1(!(await visible(page, '.oss-run')), '끊긴 옛 응답(도는 중)이 띠를 띄웠습니다(I2)');
  check1(!(await visible(page, '.oss-title p', { hasText: '높음 항목 201개' })), '끊긴 옛 전체 현황이 화면에 반영됐습니다(I2)');
});

test('I2 — 아무것도 바꾸지 않는 사건(지금 점검 503 · 시작 막힘)은 요청을 보내지 않는다', async ({ page, api }) => {
  await api.waitCount('GET /service', 1); await api.waitCount('GET /', 1); await settle(page);
  const h1 = api.hold('GET /service'); const b1 = api.hold('GET /');
  await head(page, '다시 읽기').click(); await h1.arrived; await b1.arrived;   // 다시 읽기의 두 요청이 가는 중
  api.handlers['POST /run'] = () => ({ status: 503, body: { ok: false, error: 'registry-unreadable', message: '점검을 시작하지 않았습니다 — vCenter 등록부를 읽지 못했습니다' } });
  await head(page, '지금 점검').click(); await api.waitCount('POST /run', 1);
  await waitVisible(page, '.oss > .oss-msg', { hasText: '점검을 시작하지 않았습니다' });
  await settle(page, 8);
  check1(api.count('GET /') === 2 && api.count('GET /service') === 2, `상태를 바꾸지 않는 503 뒤에 요청이 더 갔습니다(전체 현황 ${api.count('GET /')} · 진행 ${api.count('GET /service')} — 각 2여야)`);
  h1.reply(200, svcBody(null, null)); b1.reply(200, base({ mark: 202 })); await waitMark(page, 202);
});

test('W7-1 — POST 가 가는 동안 그 회차가 돌고 끝났으면 늦게 닿은 202 는 다시 지켜보지 않는다(끝 처리 한 번 · 알림은 이미 끝남)', async ({ page, api }) => {
  await tab(page, '대상별'); await api.waitCount('GET /targets', 1);
  await api.waitCount('GET /service', 1); await settle(page);
  const post = api.hold('POST /run');
  await head(page, '지금 점검').click(); await post.arrived;          // POST 가 늦다(서버가 회차를 세우고 답하기까지)
  let running = true;                                                  // 그동안 r9 가 돌고(다시 읽기로 봄) 끝난다
  api.handlers['GET /service'] = () => ({ status: 200, body: svcBody(running ? runOf('r9', 3) : null, running ? null : { id: 'r9' }) });
  api.handlers['GET /'] = () => ({ status: 200, body: base({ running: running ? runOf('r9', 3) : null, mark: running ? 211 : 212 }) });
  await head(page, '다시 읽기').click(); await waitMark(page, 211);
  await waitVisible(page, '.oss-run', { hasText: '3 / 100대' }, 'POST 가 가는 동안 다시 읽은 도는 회차의 띠가 없습니다');
  running = false;
  const t0 = api.count('GET /targets');
  await fireNext(page, api, 'GET /service', '/service');               // 끝 — 끝 처리(전체 현황 · 보이는 탭 다시 읽기)
  await waitMark(page, 212); await waitHidden(page, '.oss-run');
  await api.waitCount('GET /targets', t0 + 1); await settle(page, 6);
  const g = api.count('GET /'); const t1 = api.count('GET /targets');
  post.reply(202, { ok: true, started: true, runId: 'r9', planned: 1, skipped: {} });   // 이제 닿은 202(이미 끝 처리한 r9)
  await waitVisible(page, '.oss > .oss-msg', { hasText: '그 회차는 그 사이 끝났습니다' }, '이미 끝난 회차의 202 인데 알림이 그 사실을 말하지 않습니다(W7-1)');
  await settle(page, 8); await page.clock.runFor(10_000); await settle(page, 6);
  check1(!(await visible(page, '.oss-run')), '이미 끝 처리한 회차의 늦은 202 가 띠를 다시 띄웠습니다(W7-1)');
  check1(api.count('GET /') === g && api.count('GET /targets') === t1, `늦게 닿은 202 뒤 끝 처리가 한 번 더 돌았습니다(전체 현황 +${api.count('GET /') - g} · 대상 목록 +${api.count('GET /targets') - t1} — W7-1)`);
});

test('W7-1 — POST 가 가는 동안 새로 본 회차(r5)는 늦게 닿은 202(r6 — 그 사이 끝난 회차)가 바꾸지 않는다(POST 를 보낸 때의 값)', async ({ page, api }) => {
  await api.waitCount('GET /service', 1); await settle(page);
  const post = api.hold('POST /run');
  await head(page, '지금 점검').click(); await post.arrived;
  api.handlers['GET /service'] = () => ({ status: 200, body: svcBody(runOf('r5', 5), null) });
  api.handlers['GET /'] = () => ({ status: 200, body: base({ running: runOf('r5', 5), mark: 231 }) });
  await head(page, '다시 읽기').click(); await waitMark(page, 231);
  await waitVisible(page, '.oss-run', { hasText: '5 / 100대' }, 'POST 가 가는 동안 다시 읽은 도는 회차(r5)의 띠가 없습니다');
  await settle(page, 6);
  const g = api.count('GET /');
  post.reply(202, { ok: true, started: true, runId: 'r6', planned: 1, skipped: {} });
  await waitVisible(page, '.oss > .oss-msg', { hasText: '점검을 시작했습니다' });
  await settle(page, 8);
  check1(await visible(page, '.oss-run', { hasText: '5 / 100대' }), `늦게 닿은 202(r6)가 POST 뒤에 본 회차(r5)의 띠를 바꿨습니다('${await el(page, '.oss-run').innerText().catch(() => '띠 없음')}' — W7-1)`);
  check1(api.count('GET /') === g, `늦게 닿은 202 가 지켜보던 r5 를 끝 처리했습니다(전체 현황 +${api.count('GET /') - g} — W7-1)`);
});

// 반증 11회차 W11-2: 이 장면의 기대값이 바뀌었다 — 예전에는 202(r9)가 곧바로 이겨 r8 을 끝 처리했다(보낸 차례로 견줌). 보낸 차례는 서버에 닿은 차례가 아니라
// 거꾸로 닿으면 같은 회차를 두 번 끝냈다. 이제 202 는 지켜보기를 바꾸지 않고 그 뒤 /service 가 정한다(그 /service 가 r9 를 보이면 그때 r8 끝 · r9 · 알림 묶임)
test('W8-1 · W11-2 — POST 전에 보낸 /service 가 남의 회차(r8)를 보이면 202(r9)는 띠를 바꾸지 않고, 그 뒤 진행 조회가 r9 를 보이면 그때 바꾸며 내 시작 알림이 남는다', async ({ page, api }) => {
  await api.waitCount('GET /service', 1); await api.waitCount('GET /', 1); await settle(page);
  const sv = api.hold('GET /service');
  await head(page, '다시 읽기').click(); await sv.arrived;             // 다시 읽기의 /service 가 가는 중(그때 서버는 r8 50대)
  const post = api.hold('POST /run');
  await head(page, '지금 점검').click(); await post.arrived;            // 그 뒤에 POST
  sv.reply(200, svcBody(runOf('r8', 50), null));                        // POST 전에 보낸 응답 — r8 을 지켜봄
  await waitVisible(page, '.oss-run', { hasText: '50 / 100대' }, 'POST 전에 보낸 /service 의 r8 띠가 없습니다');
  await settle(page, 6);
  const g = api.count('GET /');
  const sv2 = api.hold('GET /service');                                  // 202 뒤의 진행 조회(202 를 받은 뒤에 보냄 — 서버에도 POST 뒤에 닿는다)를 붙든다
  post.reply(202, { ok: true, started: true, runId: 'r9', planned: 1, skipped: {} });   // 내 회차 r9
  await sv2.arrived; await settle(page, 6);
  check1(await visible(page, '.oss-run', { hasText: '50 / 100대' }), `202(r9)가 그 뒤 진행 조회 전에 지켜보는 r8 의 띠를 바꿨습니다('${await el(page, '.oss-run').innerText().catch(() => '띠 없음')}' — W11-2)`);
  check1(api.count('GET /') === g, `202(r9)가 그 뒤 진행 조회 전에 r8 을 끝 처리했습니다(전체 현황 +${api.count('GET /') - g} — W11-2)`);
  check1(await visible(page, '.oss > .oss-msg', { hasText: '점검을 시작했습니다' }), '202(r9) 뒤 시작 알림이 보이지 않습니다(W8-1)');
  sv2.reply(200, svcBody(runOf('r9', 1), null));
  api.handlers['GET /service'] = () => ({ status: 200, body: svcBody(runOf('r9', 1), null) });
  await waitVisible(page, '.oss-run', { hasText: '1 / 100대' }, '202 뒤 진행 조회가 r9 를 보였는데 띠가 내 회차가 아닙니다(W8-1)');
  await api.waitCount('GET /', g + 1);                                   // r8 끝 처리 한 번(전체 현황 다시 읽기)
  await settle(page, 8);
  check1(api.count('GET /') === g + 1, `r8 → r9 에 끝 처리가 한 번이 아닙니다(전체 현황 +${api.count('GET /') - g})`);
  check1(await visible(page, '.oss > .oss-msg', { hasText: '점검을 시작했습니다' }), '내가 시작한 회차를 지켜보는데 시작 알림이 사라졌습니다(W8-1)');
  check1(!(await visible(page, '.oss > .oss-msg', { hasText: '그 사이 끝났습니다' })), '내 회차 r9 가 도는데 알림이 그 사이 끝났다고 합니다');
});

test('W11-2 — 먼저 보냈지만 서버에 늦게 닿은 진행 조회가 보인 다른 회차(r2)를 늦은 202(r1)가 끝 처리하지 않는다 — r2 가 끝날 때 끝 처리는 한 번 · 알림은 그 사이 끝남', async ({ page, api }) => {
  await api.waitCount('GET /service', 1); await api.waitCount('GET /', 1); await settle(page);
  const sv = api.hold('GET /service');
  await head(page, '다시 읽기').click(); await sv.arrived;             // 이 /service 는 POST 보다 먼저 보냈다
  const post = api.hold('POST /run');
  await head(page, '지금 점검').click(); await post.arrived;
  // 서버에서는: POST 가 r1 을 만들고 r1 이 곧 끝났고, 다른 사람이 r2 를 시작했고, 그 뒤에야 먼저 보낸 /service 가 닿아 r2 를 보였다
  sv.reply(200, svcBody(runOf('r2', 0), null));
  await waitVisible(page, '.oss-run', { hasText: '0 / 100대' }, '먼저 보낸 /service 의 r2 띠가 없습니다');
  await settle(page, 6);
  const g = api.count('GET /');
  let r2 = 3;
  api.handlers['GET /service'] = () => ({ status: 200, body: svcBody(r2 == null ? null : runOf('r2', r2), null) });
  api.handlers['GET /'] = () => ({ status: 200, body: base({ running: r2 == null ? null : runOf('r2', r2), mark: r2 == null ? 262 : 261 }) });
  post.reply(202, { ok: true, started: true, runId: 'r1', planned: 1, skipped: {} });
  await waitVisible(page, '.oss > .oss-msg', { hasText: '그 회차는 그 사이 끝났습니다' }, '202 뒤 진행 조회가 r2 를 보였는데 내 r1 알림이 그 사이 끝났다고 하지 않습니다(N4)');
  await waitVisible(page, '.oss-run', { hasText: '3 / 100대' }, '띠가 도는 회차 r2 의 진행이 아닙니다');
  check1(api.count('GET /') === g, `늦은 202(r1)가 도는 회차 r2 를 끝 처리했습니다(전체 현황 +${api.count('GET /') - g} — W11-2: 예전에는 r2 → r1 → r2 로 끝 처리 세 번)`);
  r2 = null;                                                            // r2 가 실제로 끝남
  await fireNext(page, api, 'GET /service', '/service');
  await waitMark(page, 262); await waitHidden(page, '.oss-run');
  await page.clock.runFor(30_000); await settle(page, 6);
  check1(api.count('GET /') === g + 1, `r2 가 끝날 때 끝 처리가 한 번이 아닙니다(전체 현황 +${api.count('GET /') - g} — I3)`);
});

test('W8-2 — 끝 처리 뒤에 닿은 409 busy null 의 알림은 새로 읽기가 세우는 중을 보이면 그 지켜보기와 함께 남는다', async ({ page, api }) => {
  await api.waitCount('GET /service', 1); await settle(page);
  const post = api.hold('POST /run');
  await head(page, '지금 점검').click(); await post.arrived;
  let phase = 'run';                                                     // POST 가 가는 동안 r1 이 돌고 끝난다
  api.handlers['GET /service'] = () => ({ status: 200, body: phase === 'run' ? svcBody(runOf('r1', 4), null) : phase === 'idle' ? svcBody(null, { id: 'r1' }) : { ...svcBody(null, null), runner: { running: null, last: null, starting: true } } });
  api.handlers['GET /'] = () => ({ status: 200, body: base({ running: phase === 'run' ? runOf('r1', 4) : null, mark: phase === 'run' ? 241 : 242 }) });
  await head(page, '다시 읽기').click(); await waitMark(page, 241); await waitVisible(page, '.oss-run', { hasText: '4 / 100대' });
  phase = 'idle';
  await fireNext(page, api, 'GET /service', '/service'); await waitMark(page, 242); await waitHidden(page, '.oss-run');
  phase = 'starting';                                                    // 새로 읽기 때 서버는 회차를 세우는 중
  post.reply(409, { ok: false, error: 'busy', message: '점검이 이미 돌고 있습니다', runId: null });
  await waitVisible(page, '.oss-run', { hasText: '회차를 세우는 중' }, '늦은 409 busy null 뒤 새로 읽기의 세우는 중 띠가 없습니다');
  await settle(page, 8);
  check1(await visible(page, '.oss > .oss-msg', { hasText: '누른 때 서버가 회차를 세우는 중이었습니다' }), '세우는 중 지켜보기가 생기자 409 알림이 사라졌습니다(W8-2)');
});

test('W8-4 J2 — 늦게 닿은 409 busy 가 이미 끝 처리한 회차면 알림이 그 사실을 말한다', async ({ page, api }) => {
  await api.waitCount('GET /service', 1); await settle(page);
  const post = api.hold('POST /run');
  await head(page, '지금 점검').click(); await post.arrived;
  let running = true;
  api.handlers['GET /service'] = () => ({ status: 200, body: svcBody(running ? runOf('r9', 3) : null, running ? null : { id: 'r9' }) });
  api.handlers['GET /'] = () => ({ status: 200, body: base({ running: running ? runOf('r9', 3) : null, mark: running ? 251 : 252 }) });
  await head(page, '다시 읽기').click(); await waitMark(page, 251); await waitVisible(page, '.oss-run', { hasText: '3 / 100대' });
  running = false;
  await fireNext(page, api, 'GET /service', '/service'); await waitMark(page, 252); await waitHidden(page, '.oss-run');
  const sv = api.hold('GET /service');                                   // 409 뒤의 진행 조회를 붙든다 — 그 응답이 오기 전에 이미 끝남이어야 한다(409 하나로 정함)
  post.reply(409, { ok: false, error: 'busy', message: '점검이 이미 돌고 있습니다', runId: 'r9' });
  await sv.arrived;
  await waitVisible(page, '.oss > .oss-msg', { hasText: '점검이 이미 돌고 있습니다 — 그 회차는 그 사이 끝났습니다' }, '이미 끝 처리한 회차의 늦은 409 알림이 그 사실을 말하지 않습니다(J2)');
  sv.reply(200, svcBody(null, { id: 'r9' }));
  await settle(page, 6);
  check1(await visible(page, '.oss > .oss-msg', { hasText: '점검이 이미 돌고 있습니다 — 그 회차는 그 사이 끝났습니다' }), '진행 조회 뒤 이미 끝남 알림이 사라졌습니다(J2)');
  check1(!(await visible(page, '.oss-run')), '이미 끝 처리한 회차의 늦은 409 가 띠를 다시 띄웠습니다');
});

test('W8-3 — 이미 끝 처리한 회차를 끝 뒤에 보낸 진행 조회가 돈다고 하면 되살려 지켜보고 알림에 이미 끝남을 붙이지 않는다', async ({ page, api }) => {
  await api.waitCount('GET /service', 1); await settle(page);
  const post = api.hold('POST /run');
  await head(page, '지금 점검').click(); await post.arrived;
  let running = true;
  api.handlers['GET /service'] = () => ({ status: 200, body: svcBody(running ? runOf('r9', 3) : null, running ? null : { id: 'r9' }) });
  api.handlers['GET /'] = () => ({ status: 200, body: base({ running: running ? runOf('r9', 3) : null, mark: running ? 261 : 262 }) });
  await head(page, '다시 읽기').click(); await waitMark(page, 261); await waitVisible(page, '.oss-run', { hasText: '3 / 100대' });
  running = false;
  await fireNext(page, api, 'GET /service', '/service'); await waitMark(page, 262); await waitHidden(page, '.oss-run');
  api.handlers['GET /service'] = () => ({ status: 200, body: svcBody(runOf('r9', 7), null) });   // 끝 처리가 틀렸다 — 끝 뒤에 보낸 진행 조회가 r9 가 돈다고 함
  post.reply(202, { ok: true, started: true, runId: 'r9', planned: 1, skipped: {} });
  await waitVisible(page, '.oss-run', { hasText: '7 / 100대' }, '끝 뒤에 보낸 진행 조회가 r9 가 돈다고 하는데 다시 지켜보지 않습니다(W8-3)');
  await settle(page, 6);
  check1(await visible(page, '.oss > .oss-msg', { hasText: '점검을 시작했습니다' }), '되살린 회차의 시작 알림이 없습니다(W8-3)');
  check1(!(await visible(page, '.oss > .oss-msg', { hasText: '그 사이 끝났습니다' })), '되살려 지켜보는 회차인데 알림이 이미 끝났다고 합니다(W8-3)');
});

test('W7-2 — 오류 상자 동안 끝난 회차의 시작 알림이 회복 뒤 남지 않는다', async ({ page, api }) => {
  await api.waitCount('GET /service', 1); await settle(page);
  api.handlers['GET /service'] = () => ({ status: 200, body: svcBody(runOf('r9', 2), null) });
  await head(page, '지금 점검').click();
  await waitVisible(page, '.oss > .oss-msg', { hasText: '점검을 시작했습니다' });
  await waitVisible(page, '.oss-run', { hasText: '2 / 100대' });
  api.handlers['GET /'] = () => ({ status: 403, body: { ok: false, error: 'forbidden' } });
  await head(page, '다시 읽기').click();
  await waitVisible(page, '.access-denied .ad-title', { hasText: '권한이 없습니다' }, '다시 읽기 403 인데 오류 상자가 아닙니다');
  api.handlers['GET /service'] = () => ({ status: 200, body: svcBody(null, { id: 'r9' }) });   // 그동안 회차가 끝남
  api.handlers['GET /'] = () => ({ status: 200, body: base({ mark: 221 }) });
  await page.locator('.oss .oss-actions button', { hasText: '다시 읽기' }).click();
  await waitMark(page, 221);
  check1(!(await visible(page, '.oss-run')), '회복한 전체 현황은 안 돎인데 띠가 있습니다');
  check1(!(await visible(page, '.oss > .oss-msg', { hasText: '점검을 시작했습니다' })), '오류 상자 동안 끝난 회차의 시작 알림이 회복 뒤 남았습니다(W7-2)');
});

test('W7-3 — 409 busy null 뒤 /service 를 못 읽어도 띠 · 머리 · 설명 · 알림이 같은 말(세우는 중) · 돌기 시작하면 세우는 중 알림을 치운다', async ({ page, api }) => {
  await api.waitCount('GET /service', 1); await settle(page);
  api.handlers['POST /run'] = () => ({ status: 409, body: { ok: false, error: 'busy', message: '점검이 이미 돌고 있습니다', runId: null } });
  let phase = 'fail';
  api.handlers['GET /service'] = () => (phase === 'fail' ? { status: 500, body: { ok: false } } : { status: 200, body: svcBody(runOf('r5', 4), null) });
  await head(page, '지금 점검').click();
  await waitVisible(page, '.oss-run', { hasText: '진행 상태를 읽지 못하고 있습니다' }, '409 busy null 뒤 /service 실패인데 띠에 못 읽음 글이 없습니다');
  await settle(page);
  const got = await page.evaluate(() => {
    const btn = [...document.querySelectorAll('.oss-head button')].find((b) => b.textContent.trim() === '지금 점검');
    return { band: document.querySelector('.oss-run')?.innerText || '', head: document.querySelector('.oss-head .oss-actions .oss-dim')?.innerText || '', title: btn?.title || '', msg: document.querySelector('.oss > .oss-msg')?.innerText || '' };
  });
  const bad = Object.entries(got).filter(([, v]) => !v.includes('회차를 세우는 중')).map(([k, v]) => `${k}='${v}'`);
  check1(!bad.length, `409 busy null 뒤 /service 실패 — 같은 상태를 곳마다 다르게 말합니다(${bad.join(' · ')} — W7-3)`);
  phase = 'run';
  await fireNext(page, api, 'GET /service', '/service');
  await waitVisible(page, '.oss-run', { hasText: '4 / 100대' }, '세운 회차가 돌기 시작했는데 띠에 진행 수가 없습니다');
  await waitHidden(page, '.oss > .oss-msg', { hasText: '회차를 세우는 중' }, '회차가 돌기 시작했는데 세우는 중 알림이 남았습니다(W7-3)');
});

test('M15 — 화면을 떠난 뒤 닿은 지금 점검 응답은 요청을 보내지 않는다(실행기 alive)', async ({ page, api }) => {
  await api.waitCount('GET /service', 1); await settle(page);
  const post = api.hold('POST /run');
  await head(page, '지금 점검').click(); await post.arrived;
  await page.evaluate(() => { location.hash = '#/tools'; });
  await waitHidden(page, '.oss-head', undefined, 'OS 보안 점검 화면을 떠나지 않았습니다');
  await settle(page, 6);
  const v = api.count('GET /service'); const g = api.count('GET /');
  post.reply(202, { ok: true, started: true, runId: 'r9', planned: 1, skipped: {} });
  await settle(page, 10); await page.clock.runFor(10_000); await settle(page, 6);
  check1(api.count('GET /service') === v && api.count('GET /') === g, `화면을 떠난 뒤 닿은 202 가 요청을 보냈습니다(진행 +${api.count('GET /service') - v} · 전체 현황 +${api.count('GET /') - g} — M15)`);
});

test('W5-2 — 지켜보기 전에 보낸 전체 현황이 가는 중이어도 못 읽음 문턱의 자동 다시 읽기는 간다', async ({ page, api }) => {
  await api.waitCount('GET /service', 1); await settle(page);
  api.handlers['GET /service'] = () => ({ status: 500, body: { ok: false } });
  const old = api.hold('GET /');
  await head(page, '다시 읽기').click(); await old.arrived;   // 202 전에 보낸 현황 — 오래 걸림
  await api.waitCount('GET /service', 2); await settle(page);   // 함께 보낸 /service 는 실패 1
  api.handlers['GET /'] = () => ({ status: 200, body: base({ running: runOf('r9', 3), mark: 132 }) });
  const g = api.count('GET /');
  await head(page, '지금 점검').click(); await api.waitCount('POST /run', 1);
  await api.waitCount('GET /', g + 1);                       // 못 읽음이 된 첫 실패(전체 실패 2) — 가는 중인 옛 현황이 막지 않는다
  await waitMark(page, 132);
  await waitVisible(page, '.oss-run', { hasText: '3 / 100대' }, '자동으로 다시 읽은 전체 현황의 진행 수가 띠에 없습니다');
  old.reply(200, base({ mark: 131 }));
});

test('W5-2 · W4-4 — 지켜보기 시작 뒤에 보낸 전체 현황이 가는 중이면 자동 다시 읽기는 겹쳐 보내지 않는다', async ({ page, api }) => {
  await api.waitCount('GET /service', 1); await settle(page);
  api.handlers['GET /service'] = () => ({ status: 500, body: { ok: false } });
  api.handlers['GET /'] = () => ({ status: 200, body: base({ running: runOf('r9', 3) }) });   // 회차는 도는 중(끝나지 않게)
  await head(page, '지금 점검').click(); await api.waitCount('POST /run', 1);
  await waitVisible(page, '.oss-run', { hasText: '진행 상태를 읽지 못하고 있습니다' });   // 실패 1
  await fireNext(page, api, 'GET /service', '/service');   // 실패 2 → 스스로 다시 읽음(곧바로 답)
  await fireNext(page, api, 'GET /service', '/service');   // 실패 3
  const held = api.hold('GET /');
  await head(page, '다시 읽기').click(); await held.arrived;   // 시작 뒤에 보낸 현황 — 가는 중(함께 보낸 조회는 실패 4 · 스스로 읽지 않음)
  await api.waitCount('GET /service', api.count('GET /service')); await settle(page);
  const g = api.count('GET /');
  await fireNext(page, api, 'GET /service', '/service', 30_000);   // 실패 5(다시 읽기 차례) — 화면 시각 12초(요청 시한 20초 안)
  check1(api.count('GET /') === g, `시작 뒤에 보낸 현황이 가는 중인데 자동 다시 읽기가 겹쳐 갔습니다(+${api.count('GET /') - g} — W5-2 표지)`);
  held.reply(200, base({ running: runOf('r9', 4), mark: 171 })); await waitMark(page, 171);
});

test('W5-3 — 전체 현황으로 끝낸 뒤 다음 회차는 실패 수를 새로 센다(3초 폴링) · 여전히 못 읽으면 첫 실패에서 곧바로 다시 읽기', async ({ page, api }) => {
  await api.waitCount('GET /service', 1); await settle(page);
  api.handlers['GET /service'] = () => ({ status: 500, body: { ok: false } });
  api.handlers['GET /'] = () => ({ status: 200, body: base({ mark: 141 }) });
  await head(page, '지금 점검').click(); await api.waitCount('POST /run', 1);
  await waitVisible(page, '.oss-run', { hasText: '진행 상태를 읽지 못하고 있습니다' });   // 202 직후 조회의 실패 1 이 반영된 뒤
  await fireNext(page, api, 'GET /service', '/service');      // 실패 2 → 다시 읽기(안 돎)로 끝
  await waitMark(page, 141); await waitHidden(page, '.oss-run');
  // 둘째 회차 — /service 는 여전히 못 읽음(전체 실패 2 이상): 첫 실패에서 곧바로 전체 현황을 읽고(반증 7회차 관찰) 폴링은 새로 센다(3초)
  // 서버는 회차마다 새 id 를 준다(끝낸 r9 를 다시 주면 화면은 이미 끝난 회차로 본다 — W7-1)
  api.handlers['POST /run'] = () => ({ status: 202, body: { ok: true, started: true, runId: 'r10', planned: 1, skipped: {} } });
  api.handlers['GET /'] = () => ({ status: 200, body: base({ running: runOf('r10', 5), mark: 142 }) });
  const g = api.count('GET /');
  await head(page, '지금 점검').click(); await api.waitCount('POST /run', 2);
  await api.waitCount('GET /', g + 1).catch(() => { throw new Fail('못 읽는 채로 시작한 다음 회차의 첫 실패에서 전체 현황을 읽지 않았습니다(W5-3 · 반증 7회차 관찰)'); });
  await waitMark(page, 142); await waitVisible(page, '.oss-run', { hasText: '5 / 100대' });
  const gap = await fireNext(page, api, 'GET /service', '/service');
  check1(gap === 3_000, `다음 회차의 첫 실패 뒤 폴링 타이머가 3초가 아니라 ${gap}ms 입니다(앞 회차 실패 수가 남음 — W5-3)`);
});

test('R9 — 처음 들어올 때 /service 403 이어도 전체 현황은 한 건', async ({ page, api }) => {
  await api.waitCount('GET /', 1);
  await waitVisible(page, '.oss-run');                       // 전체 현황(도는 중)으로 지켜보기 시작
  live.svcHold.reply(403, { ok: false, error: 'forbidden' });
  await waitVisible(page, '.oss-run', { hasText: '권한이 없어 더 묻지 않습니다' });
  await settle(page, 8);
  check1(api.count('GET /') === 1, `처음 들어올 때 전체 현황이 ${api.count('GET /')}건 갔습니다(처음 조회는 전체 현황을 함께 보냈다 — R9)`);
}, (api) => { live.svcHold = api.hold('GET /service'); api.handlers['GET /'] = () => ({ status: 200, body: base({ running: runOf('r1', 3) }) }); });

test('R13 · R16 — 전체 현황으로 지켜보기를 끝내면 보이는 탭을 다시 읽고 시작 알림을 치운다(403 하나로도 못 읽음)', async ({ page, api }) => {
  await tab(page, '대상별'); await api.waitCount('GET /targets', 1); await settle(page);
  api.handlers['GET /service'] = () => ({ status: 403, body: { ok: false, error: 'forbidden' } });
  api.handlers['GET /'] = () => ({ status: 200, body: base({ mark: 151 }) });
  const t = api.count('GET /targets');
  await head(page, '지금 점검').click(); await api.waitCount('POST /run', 1);
  await waitMark(page, 151);                                  // 403 → 한 번 스스로 읽음 · 안 돎
  await waitHidden(page, '.oss > .oss-msg', { hasText: '점검을 시작했습니다' }, '403 뒤 다시 읽은 현황(안 돎)인데 지켜보기를 안 끝냈습니다 — 시작 알림이 남음(R16)');
  await api.waitCount('GET /targets', t + 1).catch(() => { throw new Fail('지켜보기를 끝낼 때 보이는 탭(대상 목록)을 다시 읽지 않았습니다(R13)'); });
});

test('R17 — 403 뒤 /service 가 살아나면 못 읽음으로 보지 않는다(살아 있는 /service 가 있으면 전체 현황이 끝내지 않음)', async ({ page, api }) => {
  await api.waitCount('GET /service', 1); await settle(page);
  let svc = 'run';
  api.handlers['GET /service'] = () => (svc === 'run' ? { status: 200, body: svcBody(runOf('r9', 5), null) } : { status: 403, body: { ok: false, error: 'forbidden' } });
  api.handlers['GET /'] = () => ({ status: 200, body: base({ running: runOf('r9', 5), mark: 161 }) });
  await head(page, '지금 점검').click(); await waitVisible(page, '.oss-run', { hasText: '5 / 100대' });
  svc = '403';
  await fireNext(page, api, 'GET /service', '/service');
  await waitVisible(page, '.oss-run', { hasText: '권한이 없어 더 묻지 않습니다' });
  svc = 'run';
  await head(page, '다시 읽기').click(); await waitMark(page, 161);
  await waitHidden(page, '.oss-run', { hasText: '권한이 없어' });   // /service 가 살아남
  api.handlers['GET /'] = () => ({ status: 200, body: base({ running: null, mark: 162 }) });
  const h = api.hold('GET /service');                          // 이 다시 읽기의 /service 는 늦게(앞의 살아 있는 응답이 남아 있음)
  await page.clock.runFor(500);
  await head(page, '다시 읽기').click(); await waitMark(page, 162);
  check1(await visible(page, '.oss-run'), "/service 가 살아 있는데 전체 현황의 '안 돎' 이 지켜보기를 끝냈습니다(403 상태가 남음 — R17)");
  h.reply(200, svcBody(runOf('r9', 6), null));
});

test('W10-1 — 오류 상자의 다시 읽기는 /service 도 묻는다 · 권한이 돌아오면 띠에 권한 안내 없이 3초 폴링 · 보안 서비스 탭도 새 값', async ({ page, api }) => {
  await waitVisible(page, '.oss-run', { hasText: '5 / 100대' }, '도는 회차인데 진행 띠가 없습니다');
  // 도구 거부 — 전체 현황 · /service 둘 다 403(권한 안내)
  api.handlers['GET /'] = () => ({ status: 403, body: { ok: false, error: 'forbidden', reason: '이 도구를 볼 권한이 없습니다' } });
  api.handlers['GET /service'] = () => ({ status: 403, body: { ok: false, error: 'forbidden' } });
  const v0 = api.count('GET /service');
  await head(page, '다시 읽기').click();
  await api.waitCount('GET /service', v0 + 1);
  await waitVisible(page, '.access-denied .ad-title', { hasText: '권한이 없습니다' }, '403 인데 권한 안내가 없습니다');
  await settle(page);
  // 권한 회복 — 오류 상자의 다시 읽기(사람의 동작)는 두 경로를 묻는다
  api.handlers['GET /'] = () => ({ status: 200, body: base({ running: runOf('r1', 6), mark: 171 }) });
  api.handlers['GET /service'] = () => ({ status: 200, body: svcBody(runOf('r1', 7), null) });
  const v = api.count('GET /service');
  await page.locator('.oss .oss-actions button', { hasText: '다시 읽기' }).click();
  await api.waitCount('GET /service', v + 1).catch(() => { throw new Fail('오류 상자의 다시 읽기가 /service 를 묻지 않았습니다(W10-1)'); });
  await waitMark(page, 171); await settle(page, 10);
  await waitVisible(page, '.oss-run', undefined, '회복했는데 진행 띠가 없습니다');
  check1(!(await visible(page, '.oss-run', { hasText: '권한이 없어' })), "권한이 돌아왔는데 띠에 '권한이 없어 더 묻지 않습니다' 가 남았습니다(W10-1)");
  const gap = await fireNext(page, api, 'GET /service', '/service');
  check1(gap === 3_000, `회복한 뒤 진행 조회 타이머가 3초가 아닙니다(${gap}ms — /service 403 이 남으면 묻지 않는다)`);
  await waitVisible(page, '.oss-run', { hasText: '7 / 100대' }, '회복한 뒤 띠가 /service 의 진행 수(7)를 보이지 않습니다');
  await tab(page, '보안 서비스');
  check1(!(await visible(page, 'p.oss-dim', { hasText: '새로 읽지 못하고 있습니다' })), '회복한 뒤 보안 서비스 탭이 새로 읽지 못한다고 합니다(W10-1)');
}, (api) => {
  api.handlers['GET /service'] = () => ({ status: 200, body: svcBody(runOf('r1', 5), null) });
  api.handlers['GET /'] = () => ({ status: 200, body: base({ running: runOf('r1', 5) }) });
});

test('W10-2 — 실제 401(그 요청을 보낸 뒤 토큰이 바뀜)은 화면을 두고 세션이 바뀌었다는 한 줄 · 진행 조회는 3초 뒤 다시(거절로 멈추지 않음)', async ({ page, api }) => {
  await waitVisible(page, '.oss-run', { hasText: '5 / 100대' }, '도는 회차인데 진행 띠가 없습니다');
  // 그 요청이 가는 동안 다른 창에서 다시 로그인한 꼴 — api.js 는 그 401 에 세션을 끝내지 않고 상태 없는 오류를 던진다(expireSession)
  const swap = () => page.evaluate(() => localStorage.setItem('vmportal.token', 'w10-2-new-token'));
  const hs = api.hold('GET /service');
  await fireNext(page, api, 'GET /service', '/service').catch(() => {});
  await hs.arrived; await swap();
  hs.reply(401, { ok: false, error: 'unauthorized' });
  await settle(page, 8);
  check1(!(await visible(page, '.oss-run', { hasText: '권한이 없어' })), '실제 401 을 권한 거절로 보아 띠에 권한 안내가 떴습니다(W10-2)');
  const gap = await fireNext(page, api, 'GET /service', '/service');
  check1(gap === 3_000, `실제 401 뒤 진행 조회 타이머가 3초가 아닙니다(${gap}ms — 거절로 멈추면 묻지 않는다)`);
  const hb = api.hold('GET /');
  await head(page, '다시 읽기').click(); await hb.arrived;
  await page.evaluate(() => localStorage.setItem('vmportal.token', 'w10-2-newer-token'));
  hb.reply(401, { ok: false, error: 'unauthorized' });
  await waitVisible(page, '.oss-stale', { hasText: '로그인 세션이 바뀌어 그 요청이 거절됐습니다' }, "전체 현황의 실제 401 에 '세션이 바뀌었다' 는 한 줄이 없습니다(W10-2 — 예전: '응답이 늦거나 연결이 끊겼습니다')");
  check1(await page.locator('.oss-tab').count() === 5, '실제 401 에 탭이 사라졌습니다(가진 화면을 둬야 — 오류 상자 아님)');
  await page.evaluate(() => localStorage.removeItem('vmportal.token'));
}, (api) => {
  api.handlers['GET /service'] = () => ({ status: 200, body: svcBody(runOf('r1', 5), null) });
  api.handlers['GET /'] = () => ({ status: 200, body: base({ running: runOf('r1', 5) }) });
});

// ── 반증 11회차 W11-1 · W11-3 · W11-4 · W11-6 · W11-7 · L-1 — 10회차에 메인이 더한 화면의 배선과 그 수정 ──────────────────────────────────────
/** 그 요청들의 본문(JSON 글) — 차례대로. */
/** 그 요청들의 본문(JSON 글) — 차례대로. 표지(clientRef)는 무작위라 꼴을 본 뒤 '<ref>' 로(꼴이 틀리면 'BAD:…' — 기대값과 달라 실패한다). */
const bodies = (api, key) => api.reqs.filter((e) => e.key === key).map((e) => JSON.stringify(e.body ?? null, (k, v) => (k === 'clientRef' ? (typeof v === 'string' && /^[A-Za-z0-9_-]{8,40}$/.test(v) ? '<ref>' : `BAD:${v}`) : v)));
/** 그 요청들의 표지(있는 것만). */
const refsOf = (api) => api.reqs.filter((e) => e.key === 'POST /run' && typeof e.body?.clientRef === 'string').map((e) => e.body.clientRef);
const runBox = (page) => page.locator('.oss-head .oss-check input[type=checkbox]').first();
/** base() 에 전체 현황 칸을 덧댄다(겹침 · 판정 기준 · 마지막 회차 · limits). */
function baseOv(opts, ov = {}) {
  const b = base(opts);
  return { ...b, overview: { ...b.overview, ...ov, limits: { ...b.overview.limits, ...(ov.limits || {}) } } };
}

test('W11-1 · W11-6 — 정지 대상 선택: 고른 동안 글 · 시작하지 못하면 남고 · 시작(202)하면 풀려 다음 본문은 {} · 도는 동안 잠김 · 대상 하나 다시 점검에는 실리지 않음', async ({ page, api }) => {
  await api.waitCount('GET /service', 1); await settle(page);
  check1(await page.locator('.oss-head .oss-check input[type=checkbox]').count() === 1, '쓰기 권한 화면에 정지 대상 선택이 없습니다');
  check1(!(await visible(page, '.oss > p.oss-dim', { hasText: '정지 대상도 다시 시도 —' })), '고르기 전에 정지 대상 글이 보입니다');
  await runBox(page).check(); await settle(page);
  await waitVisible(page, '.oss > p.oss-dim', { hasText: '다음 전체 ‘지금 점검’ 한 번만' }, '고른 동안 정지 대상 글이 없습니다(J11)');
  // ① 시작하지 못함(409 no-targets) — 선택은 남는다 · 보내는 동안 잠김
  let post = api.hold('POST /run');
  await head(page, '지금 점검').click(); await post.arrived;
  check1(await runBox(page).isDisabled(), '보내는 동안 정지 대상 선택이 열려 있습니다(J1)');
  post.reply(409, { ok: false, error: 'no-targets', message: '점검할 대상이 없습니다', skipped: {} });
  await waitVisible(page, '.oss > .oss-msg', { hasText: '점검할 대상이 없습니다' }); await settle(page, 6);
  check1(await runBox(page).isChecked(), '시작하지 못한 점검(409)인데 정지 대상 선택이 풀렸습니다(W11-1)');
  // ② 시작함(202) — 그 본문에 실리고, 시작하면 풀린다 · 도는 동안 잠김
  let running = runOf('r9', 2);
  api.handlers['GET /service'] = () => ({ status: 200, body: svcBody(running, null) });
  api.handlers['GET /'] = () => ({ status: 200, body: base({ running, mark: running ? 271 : 272 }) });
  post = api.hold('POST /run');
  await head(page, '지금 점검').click(); await post.arrived;
  post.reply(202, { ok: true, started: true, runId: 'r9', planned: 100, skipped: {} });
  await waitVisible(page, '.oss-run', { hasText: '2 / 100대' }, '202 뒤 도는 회차 띠가 없습니다');
  await settle(page, 6);
  check1(!(await runBox(page).isChecked()), '선택을 실은 전체 점검이 시작됐는데 선택이 남았습니다(W11-1 — 다음 전체 점검이 또 정지 대상을 두드린다)');
  check1(await runBox(page).isDisabled(), '도는 동안 정지 대상 선택이 열려 있습니다(J1)');
  check1(!(await visible(page, '.oss > p.oss-dim', { hasText: '정지 대상도 다시 시도 —' })), '선택이 풀렸는데 정지 대상 글이 남았습니다');
  running = null;
  await fireNext(page, api, 'GET /service', '/service'); await waitMark(page, 272); await waitHidden(page, '.oss-run');
  await waitDisabled(page, ['.oss-head button', '지금 점검'], false, "회차가 끝났는데 '지금 점검' 이 잠겨 있습니다");
  check1(!(await runBox(page).isDisabled()), '회차가 끝났는데 정지 대상 선택이 잠겨 있습니다');
  // ③ 건드리지 않고 다시 지금 점검 — 본문에 선택이 없다
  delete api.handlers['GET /service']; delete api.handlers['GET /'];
  api.handlers['POST /run'] = () => ({ status: 409, body: { ok: false, error: 'no-targets', message: '점검할 대상이 없습니다', skipped: {} } });
  const n0 = api.count('POST /run');
  await head(page, '지금 점검').click(); await api.waitCount('POST /run', n0 + 1); await settle(page, 6);
  // ④ 다시 고르고 대상 하나 다시 점검 — 그 본문에는 선택이 없고 선택은 남는다
  await runBox(page).check(); await settle(page);
  await tab(page, '대상별'); await page.locator('.oss-row', { hasText: 'vm-a' }).click(); await waitVisible(page, '.oss-detail .oss-kpis');
  await page.locator('.oss-detail button', { hasText: '이 대상만 다시 점검' }).click(); await api.waitCount('POST /run', n0 + 2); await settle(page, 6);
  const got = bodies(api, 'POST /run');
  // (13회차 메인 결정 ①: 표지는 모든 POST 에 — 예전 기대값 '{}' · '{"targetIds":["t-a"]}')
  const want = ['{"retryStopped":true,"clientRef":"<ref>"}', '{"retryStopped":true,"clientRef":"<ref>"}', '{"clientRef":"<ref>"}', '{"targetIds":["t-a"],"clientRef":"<ref>"}'];
  check1(JSON.stringify(got) === JSON.stringify(want), `지금 점검 본문이 다릅니다 — ${got.join(' · ')}(기대 ${want.join(' · ')} — J2 · J3 · J13 · W11-1 · 표지)`);
  check1(new Set(refsOf(api)).size === 4, `POST 마다 표지가 새로가 아닙니다(${refsOf(api).join(' · ')})`);
  check1(await runBox(page).isChecked(), '대상 하나 다시 점검이 정지 대상 선택을 건드렸습니다');
});

test('W11-6 J10 — 쓰기 권한이 없으면 정지 대상 선택 · 그 글이 없다', async ({ page }) => {
  await waitVisible(page, '.oss-kpi');
  check1(await page.locator('.oss-check input[type=checkbox]').count() === 0, '쓰기 권한이 없는데 정지 대상 선택이 보입니다(J10)');
  check1(!(await visible(page, '.oss > p.oss-dim', { hasText: '정지 대상도 다시 시도' })), '쓰기 권한이 없는데 정지 대상 글이 보입니다');
}, (api) => { api.handlers['GET /'] = () => ({ status: 200, body: base({ canWrite: false }) }); });

test('W11-6 · W11-3 · W11-7 — 전체 현황: 겹침 열은 busy · 판정 기준은 서버의 다시 판정 주기(없으면 숫자 없음) · 머리는 멈춘 회차를 모든 탭에서 밝힌다', async ({ page, api }) => {
  await waitVisible(page, '.oss-kpi');
  const heads = await page.locator('.oss-card .oss-t thead th').allInnerTexts();
  const cells = await page.locator('.oss-card .oss-t tbody tr').first().locator('td').allInnerTexts();
  const at = heads.findIndex((h) => h.trim().startsWith('겹침'));
  check1(at >= 0 && cells[at]?.trim() === '7', `vCenter 표 겹침 칸이 busy(7)가 아닙니다('${cells[at]}' — J4 · 머리 ${heads.join('|')})`);
  await waitVisible(page, '.oss p.oss-dim', { hasText: '6시간마다 그때 시각으로 다시 판정' }, '판정 기준 줄이 서버의 다시 판정 주기(6시간)를 쓰지 않습니다(J5 · W11-3)');
  check1(!(await visible(page, '.oss p.oss-dim', { hasText: '하루 한 번' })), "판정 기준 줄이 '하루 한 번' 을 박았습니다(W11-3)");
  const headText = async () => el(page, '.oss-head .oss-actions span.oss-dim').innerText();
  for (const label of ['전체 현황', '보안 서비스', '항목별']) {
    await tab(page, label);
    const h = await headText();
    check1(/마지막 회차\(끝까지 돌지 못하고 멈춤\)/.test(h) && /1,200 \/ 4,917대/.test(h), `'${label}' 탭 머리가 멈춘 회차를 밝히지 않습니다('${h}' — W11-7)`);
  }
  // 서버 값이 없으면 주기 숫자를 쓰지 않는다
  api.handlers['GET /'] = () => ({ status: 200, body: baseOv({ mark: 281 }, { lifecycleBasisAt: T0 - 3_600_000, lastRun: null, limits: { lifeRejudgeHours: undefined } }) });
  await tab(page, '전체 현황'); await head(page, '다시 읽기').click(); await waitMark(page, 281);
  const line = await el(page, '.oss p.oss-dim', { hasText: '지원 종료 판정은' }).innerText();
  check1(/주기적으로 그때 시각으로 다시 판정/.test(line) && !/\d+시간마다|하루/.test(line), `서버 주기 값이 없는데 숫자를 박았습니다('${line}' — W11-3)`);
}, (api) => {
  api.handlers['GET /'] = () => ({ status: 200, body: baseOv({}, {
    byVcenter: [{ vcenterId: 'vc1', targets: 3, ok: 3, unread: 3, busy: 7, insufficient: 0, avg: 70, highFail: 2, highFailTargets: 1 }],
    lifecycleBasisAt: T0 - 3_600_000, limits: { lifeRejudgeHours: 6 },
    lastRun: { id: 'r7', trigger: 'manual', started: T0 - 7_200_000, finished: T0 - 3_600_000, planned: 4917, done: 1200, cut: true },
  }) });
});

test('W11-6 · W11-3 — 대상 상세: 판정 기준은 그 대상의 점검 시각 · 서버 주기 · 빼기 저장 글에 지운 지난 예외 수(서버 보관 일수)', async ({ page, api }) => {
  await tab(page, '대상별'); await page.locator('.oss-row', { hasText: 'vm-a' }).click(); await waitVisible(page, '.oss-detail .oss-kpis');
  const headSpan = await el(page, '.oss-detail .oss-detail-head span.oss-dim').innerText();
  const m = /점검 ([^(·]+?)(?: \(| ·|$)/.exec(headSpan);
  check1(!!m, `상세 머리에서 점검 시각을 찾지 못했습니다('${headSpan}')`);
  const dd = await page.locator('.oss-detail dt', { hasText: '판정 기준' }).locator('xpath=following-sibling::dd[1]').first().innerText().catch(() => '');
  check1(dd.includes(`(읽은 판은 점검 ${m[1].trim()} 때의 값)`), `항목 판정 기준이 그 대상의 점검 시각을 쓰지 않습니다('${dd}' · 머리 '${m[1]}' — J6)`);
  check1(/12시간마다 그때 시각으로 다시 판정/.test(dd), `항목 판정 기준이 서버의 다시 판정 주기(12시간)를 쓰지 않습니다('${dd}' — W11-3)`);
  await page.locator('.oss-detail button', { hasText: '점검에서 빼기' }).click();
  await page.locator('.oss-form .oss-field', { hasText: '사유' }).locator('input').fill('교체 예정 장비');
  await page.locator('.oss-form button', { hasText: '저장' }).click();
  await waitVisible(page, '.oss-detail .oss-msg', { hasText: '점검에서 뺐습니다' });
  await waitVisible(page, '.oss-detail .oss-msg', { hasText: '기한이 지난 지 30일이 넘은 예외 2건을 지웠습니다' }, '빼기 저장 글에 지운 지난 예외 수가 없습니다(J7)');
}, (api) => {
  api.handlers['GET /'] = () => ({ status: 200, body: baseOv({}, { limits: { lifeRejudgeHours: 12, exceptionKeepDays: 30 } }) });
  api.handlers['GET /target'] = (e) => ({ status: 200, body: target(e.q.id, { rev: api.rev, at: T0 - 3_600_000, items: [{ id: 'L-PT-02', result: 'fail', severity: 'high', title: '지원 종료 OS 아님', observed: 'CentOS 7', expected: '지원 중', why: '왜', fix: '조치', readHow: '읽는 법', basis: ['KISA'], lifeBasisAt: T0 - 600_000 }] }) });
  api.handlers['PUT /settings'] = () => { api.rev += 1; return { status: 200, body: { ok: true, config: settings(api.rev).config, prunedExceptions: 2 } }; };
});

test('W11-6 — 설정 탭: 저장 글에 지운 지난 예외 수 · 지난 예외가 있으면 서버 보관 일수로 정리 글(J7 · J12)', async ({ page, api }) => {
  await tab(page, '설정 · 예외'); await api.waitCount('GET /settings', 1);
  await waitVisible(page, '.oss-pane:not([hidden]) p.oss-dim', { hasText: '지난 지 45일이 넘은 것은 다음 예외 등록 때 지웁니다' }, '지난 예외가 있는데 정리 글이 없습니다(J12)');
  await pane(page).locator('button', { hasText: '끔' }).first().click();
  await waitVisible(page, '.oss-pane:not([hidden]) .oss-msg', { hasText: '기한이 지난 지 45일이 넘은 예외 1건을 지웠습니다' }, '설정 저장 글에 지운 지난 예외 수가 없습니다(J7)');
}, (api) => {
  api.handlers['GET /'] = () => ({ status: 200, body: baseOv({}, { limits: { exceptionKeepDays: 45 } }) });
  const withExc = (rev) => { const s = settings(rev); s.config.exceptions = [{ id: 'e1', targetId: 't-a', name: 'vm-a', vcenterId: 'vc1', checkId: 'L-AC-01', reason: '보류', until: T0 - 86_400_000, by: 'tester', at: T0 - 10 * 86_400_000 }]; return s; };
  api.handlers['GET /settings'] = () => ({ status: 200, body: withExc(api.rev) });
  api.handlers['PUT /settings'] = () => { api.rev += 1; return { status: 200, body: { ok: true, config: withExc(api.rev).config, prunedExceptions: 1 } }; };
});

test('W11-6 — 보안 서비스 탭: 진단 줄(넘쳐 끊음이 있으면 경고 색 · 없으면 아님)', async ({ page, api }) => {
  await tab(page, '보안 서비스');
  await waitVisible(page, 'p.oss-dim', { hasText: '서비스가 켜진 뒤 — 연결 3 / 상한 96' }, '진단 줄이 없습니다(J8)');
  const style = await el(page, 'p.oss-dim', { hasText: '서비스가 켜진 뒤 —' }).getAttribute('style');
  check1(/var\(--amber\)/.test(style || ''), `넘쳐 끊음이 있는데 진단 줄이 경고 색이 아닙니다(style '${style}')`);
  api.handlers['GET /service'] = () => ({ status: 200, body: { ...svcBody(), health: { app: '3.78.0', uptimeMs: 60_000, pid: 1, conn: { max: 96, open: 1, peakOpen: 4, waited: 0, peakWaiting: 0, refused: 0, waitTimeouts: 0, readFails: 0 }, errors: { count: 0, lastAt: null } } } });
  await head(page, '다시 읽기').click();
  await waitVisible(page, 'p.oss-dim', { hasText: '서비스가 켜진 뒤 — 연결 1 / 상한 96' });
  const calm = await el(page, 'p.oss-dim', { hasText: '서비스가 켜진 뒤 —' }).getAttribute('style');
  check1(!/var\(--amber\)/.test(calm || ''), `문제가 없는데 진단 줄이 경고 색입니다(style '${calm}')`);
}, (api) => {
  api.handlers['GET /service'] = () => ({ status: 200, body: { ...svcBody(), health: { app: '3.78.0', uptimeMs: 60_000, pid: 1, conn: { max: 96, open: 3, peakOpen: 40, waited: 2, peakWaiting: 1, refused: 2, waitTimeouts: 0, readFails: 0 }, errors: { count: 0, lastAt: null } } } });
});

test('W11-6 J9 — 설치 안내: 명령 아래 공유 위 폴더 글(서버가 준 설치 폴더)', async ({ page, api }) => {
  await waitVisible(page, '.oss-down', undefined, '설치 필요 알림이 없습니다');
  await page.locator('.oss-down button', { hasText: '설치 방법 보기' }).click(); await settle(page);
  await waitVisible(page, 'pre.oss-cmd', { hasText: 'install.sh' }, '설치 명령이 없습니다');
  await waitVisible(page, '.oss-install .oss-dim', { hasText: '/opt/vp 를 찾아가는 위 폴더 길을' }, '설치 명령 아래 공유 위 폴더 글이 없습니다(J9)');
}, (api) => {
  const sup = { mode: 'not-installed', reason: 'not-installed', install: { command: 'sudo ./install.sh --prefix /opt/vp --user vmportal --port 8443', prefix: '/opt/vp', version: '3.87.0', package: 'vp-3.87.0.tar.gz', manifest: 'vp-3.87.0.sig' } };
  api.handlers['GET /'] = () => ({ status: 503, body: { ...base(), ok: false, error: 'ossec-not-installed', reason: 'not-installed', overview: undefined, supervisor: sup } });
  api.handlers['GET /service'] = () => ({ status: 200, body: { ok: false, up: false, error: 'ossec-not-installed', supervisor: sup, runner: { running: null, last: null } } });
});

test('W11-4 — 쓰기의 401(그 요청을 보낸 뒤 토큰이 바뀜)도 세션이 바뀌었다는 글 · 연결이 끊긴 쓰기는 연결 실패 글(저장 · 지금 점검 — 읽기와 같은 판정)', async ({ page, api }) => {
  const swap = (v) => page.evaluate((x) => localStorage.setItem('vmportal.token', x), v);
  await tab(page, '설정 · 예외'); await api.waitCount('GET /settings', 1);
  const put = api.hold('PUT /settings');
  await pane(page).locator('button', { hasText: '끔' }).first().click(); await put.arrived;
  await swap('w11-4-a'); put.reply(401, { ok: false, error: 'unauthorized' });
  await waitVisible(page, '.oss-pane:not([hidden]) .oss-msg', { hasText: '로그인 세션이 바뀌어 그 요청이 거절됐습니다' }, "설정 저장의 401 이 '세션이 바뀌었다' 가 아닙니다(W11-4 — 예전: '세션이 만료되었습니다.')");
  check1(!(await visible(page, '.oss-pane:not([hidden]) .oss-msg', { hasText: '세션이 만료되었습니다' })), "설정 저장의 401 에 '세션이 만료되었습니다' 가 남았습니다");
  // 연결이 끊긴 쓰기 — 브라우저 영문 글 'Failed to fetch' 를 싣지 않음(11회차 W 수정 중 발견). 반증 12회차 W12-2: 답이 없는 쓰기는 결과를 모른다 —
  // 읽기의 연결 실패 글('…끊겼습니다 — 다시 해 보세요')이 아니라 '…끊겨 저장됐는지 모릅니다 — 다시 읽기로 확인'(예전 기대값은 읽기와 같은 글이었다)
  const put2 = api.hold('PUT /settings');
  await pane(page).locator('button', { hasText: '끔' }).first().click(); await put2.arrived;
  put2.reply('abort');
  await waitVisible(page, '.oss-pane:not([hidden]) .oss-msg', { hasText: '응답이 늦거나 연결이 끊겨 저장됐는지 모릅니다' }, '연결이 끊긴 설정 저장에 결과 모름 글이 없습니다');
  check1(!(await visible(page, '.oss-pane:not([hidden]) .oss-msg', { hasText: 'Failed to fetch' })), "연결이 끊긴 설정 저장에 브라우저 영문 글 'Failed to fetch' 가 보입니다");
  const post = api.hold('POST /run');
  await head(page, '지금 점검').click(); await post.arrived;
  await swap('w11-4-b'); post.reply(401, { ok: false, error: 'unauthorized' });
  await waitVisible(page, '.oss > .oss-msg', { hasText: '로그인 세션이 바뀌어 그 요청이 거절됐습니다' }, "지금 점검의 401 이 '세션이 바뀌었다' 가 아닙니다(W11-4)");
  check1(await page.locator('.oss-tab').count() === 5, '쓰기 401 에 화면이 남지 않았습니다');
  await page.evaluate(() => localStorage.removeItem('vmportal.token'));
});

test('L-2(사용자 결정 2026-12-12) — 확인 읽기가 실패하면 3 · 6 · 12초 뒤에도 36초마다 이어 읽고, 성공하면 스스로 회복한 뒤 그 시계는 없다', async ({ page, api }) => {
  await api.waitCount('GET /service', 1); await settle(page);
  const post = api.hold('POST /run');
  await head(page, '지금 점검').click(); await post.arrived;
  let phase = 'run';                                                     // POST 가 가는 동안 r1 이 돌고 끝난다
  api.handlers['GET /service'] = () => (phase === 'down' ? { status: 500, body: { ok: false } } : { status: 200, body: phase === 'run' ? svcBody(runOf('r1', 4), null) : phase === 'idle' ? svcBody(null, { id: 'r1' }) : { ...svcBody(null, null), runner: { running: null, last: null, starting: true } } });
  // 전체 현황도 같은 서버 상태(세우는 중이면 runner.starting) — 두 경로가 어긋나지 않게
  api.handlers['GET /'] = () => (phase === 'down' ? { status: 500, body: { ok: false } } : { status: 200, body: (() => { const b = base({ running: phase === 'run' ? runOf('r1', 4) : null, mark: phase === 'run' ? 301 : phase === 'idle' ? 302 : 303 }); return phase === 'starting' ? { ...b, runner: { running: null, last: null, starting: true } } : b; })() });
  await head(page, '다시 읽기').click(); await waitMark(page, 301); await waitVisible(page, '.oss-run', { hasText: '4 / 100대' });
  phase = 'idle';
  await fireNext(page, api, 'GET /service', '/service'); await waitMark(page, 302); await waitHidden(page, '.oss-run');
  phase = 'down';                                                        // 끝 뒤에 닿은 409 busy null — 새로 읽기가 실패한다
  const s0 = api.count('GET /service');
  post.reply(409, { ok: false, error: 'busy', message: '점검이 이미 돌고 있습니다', runId: null });
  await api.waitCount('GET /service', s0 + 1); await settle(page, 8);
  const gaps = [];
  for (let i = 0; i < 5; i += 1) gaps.push(await fireNext(page, api, 'GET /service', '/service', 60_000));
  check1(JSON.stringify(gaps) === JSON.stringify([3000, 6000, 12000, 36000, 36000]), `확인 읽기 간격이 3 · 6 · 12 · 36 · 36초가 아닙니다(${gaps.join(' · ')} — L-2: 예전에는 세 번 뒤 멈췄다)`);
  phase = 'starting';                                                    // 통신이 돌아옴 — 서버는 회차를 세우는 중
  await fireNext(page, api, 'GET /service', '/service', 60_000);
  await waitVisible(page, '.oss-run', { hasText: '회차를 세우는 중' }, '이어 읽기가 성공했는데 세우는 중 띠가 없습니다(L-2 — 스스로 회복)');
  await waitVisible(page, '.oss > .oss-msg', { hasText: '누른 때 서버가 회차를 세우는 중이었습니다' }, '회복한 뒤 409 알림이 그 지켜보기에 묶여 남지 않았습니다');
  const gap = await fireNext(page, api, 'GET /service', '/service');
  check1(gap === 3_000, `회복한 뒤에는 지켜보기의 3초 진행 조회여야 합니다(${gap}ms)`);
  phase = 'idle';                                                        // 세우기가 끝남(대상 0) — 지켜보기 끝 · 그 뒤 시계 없음
  await fireNext(page, api, 'GET /service', '/service'); await waitHidden(page, '.oss-run');
  const m = api.count('GET /service');
  await page.clock.runFor(120_000); await settle(page, 6);
  check1(api.count('GET /service') === m, `회복 · 끝 뒤에도 진행을 계속 물었습니다(${api.count('GET /service') - m}번 — 상시 폴링 없음)`);
});

test('L-1 — 오류 상자가 뜬 순간 가던 저장이 성공해 회복하면 /service 도 다시 묻는다(권한이 돌아왔는데 권한 안내 · 36초가 남지 않음)', async ({ page, api }) => {
  await waitVisible(page, '.oss-run', { hasText: '5 / 100대' }, '도는 회차인데 진행 띠가 없습니다');
  await tab(page, '설정 · 예외'); await api.waitCount('GET /settings', 1);
  const put = api.hold('PUT /settings');
  await pane(page).locator('button', { hasText: '끔' }).first().click(); await put.arrived;   // 저장이 가는 중
  api.handlers['GET /'] = () => ({ status: 403, body: { ok: false, error: 'forbidden' } });
  api.handlers['GET /service'] = () => ({ status: 403, body: { ok: false, error: 'forbidden' } });
  await head(page, '다시 읽기').click();
  await waitVisible(page, '.access-denied .ad-title', { hasText: '권한이 없습니다' }, '403 인데 권한 안내(오류 상자)가 없습니다');
  await settle(page, 6);
  // 권한이 돌아온 뒤 가던 저장이 성공 — 쓰기 성공의 다시 읽기(reloadBase)
  api.handlers['GET /'] = () => ({ status: 200, body: base({ running: runOf('r1', 6), mark: 291 }) });
  api.handlers['GET /service'] = () => ({ status: 200, body: svcBody(runOf('r1', 7), null) });
  const v = api.count('GET /service');
  api.rev += 1; put.reply(200, { ok: true, config: settings(api.rev).config });
  await api.waitCount('GET /service', v + 1).catch(() => { throw new Fail('오류 상자 중의 쓰기 성공이 /service 를 다시 묻지 않았습니다(L-1)'); });
  await waitMark(page, 291); await settle(page, 10);
  await waitVisible(page, '.oss-run', undefined, '회복했는데 진행 띠가 없습니다');
  check1(!(await visible(page, '.oss-run', { hasText: '권한이 없어' })), "권한이 돌아왔는데 띠에 '권한이 없어 더 묻지 않습니다' 가 남았습니다(L-1)");
  const gap = await fireNext(page, api, 'GET /service', '/service');
  check1(gap === 3_000, `회복한 뒤 진행 조회 타이머가 3초가 아닙니다(${gap}ms — /service 403 이 남으면 묻지 않는다 · L-1)`);
}, (api) => {
  api.handlers['GET /service'] = () => ({ status: 200, body: svcBody(runOf('r1', 5), null) });
  api.handlers['GET /'] = () => ({ status: 200, body: base({ running: runOf('r1', 5) }) });
});

// 반증 11회차 S11-1 의 화면 몫(S 가 더한 칸 — 대상 prevAt · 이력 cut · basis · 회차 resumeOf). 이 사본에는 S 서버 변경이 없어 응답 꼴을 흉내 낸다
const H_NOW = T0 - 3_600_000; const H_CUT = T0 - 2 * 86_400_000; const H_PREV = T0 - 7 * 86_400_000;
const histRow = (at, score, extra = {}) => ({ at, state: 'ok', score, scoreState: 'ok', pass: 5, fail: 2, highFail: 1, ...extra });
test('S11-1 화면 — 대상 상세: 지난 점검은 견준 판정의 시각과 함께 · 이력 줄에 끊긴 회차 · 지난 점검으로 견준 줄 · 마지막 회차 줄에 같은 슬롯 한 번 더', async ({ page, api }) => {
  await waitVisible(page, '.oss p.oss-dim', { hasText: '끊긴 앞 회차를 같은 슬롯에서 다시 돈 회차' }, '마지막 회차가 같은 슬롯 한 번 더(resumeOf)인데 줄에 그 사실이 없습니다');
  await tab(page, '대상별'); await page.locator('.oss-row', { hasText: 'vm-a' }).click(); await waitVisible(page, '.oss-detail .oss-kpis');
  const kpi = await el(page, '.oss-detail .oss-kpi', { hasText: '점수' }).innerText();
  const hist = await el(page, '.oss-detail p.oss-dim', { hasText: '점검 이력:' }).innerText();
  // 견준 판정(이력의 basis 줄)의 시각이 점수 칸의 '지난 점검 100(…)' 괄호와 같다
  const m = /지난 점검 100\(([^)]+)\)/.exec(kpi);
  check1(!!m, `점수 칸에 견준 판정의 시각이 없습니다('${kpi.replace(/\s+/g, ' ')}')`);
  check1(hist.includes(`${m[1]} 100(지난 점검으로 견줌)`), `이력의 견준 줄이 점수 칸의 지난 점검 시각과 다르거나 표지가 없습니다('${hist}' · 점수 칸 '${m[1]}')`);
  check1(/ 83\(끊긴 회차\)/.test(hist), `이력에 끊긴 회차의 83 이 표지 없이 보입니다('${hist}')`);
  check1(!/ 90\(/.test(hist), `이번 판정(90)에 표지가 붙었습니다('${hist}')`);
}, (api) => {
  api.handlers['GET /'] = () => ({ status: 200, body: baseOv({}, { lastRun: { id: 'r7', trigger: 'schedule', started: T0 - 3_700_000, finished: T0 - 3_000_000, planned: 3, done: 3, resumeOf: 'r6' } }) });
  api.handlers['GET /target'] = (e) => ({ status: 200, body: target(e.q.id, { rev: api.rev, score: 90, prevScore: 100, prevAt: H_PREV,
    history: [histRow(H_NOW, 90, { cut: false, basis: false }), histRow(H_CUT, 83, { cut: true, basis: false }), histRow(H_PREV, 100, { cut: false, basis: true })] }) });
});

test('S11-1 화면 — 칸이 없는 옛 응답이면 지금처럼(괄호 · 표지 · 한 번 더 글을 지어내지 않음)', async ({ page, api }) => {
  await waitVisible(page, '.oss p.oss-dim', { hasText: '마지막 회차:' });
  check1(!(await visible(page, '.oss p.oss-dim', { hasText: '같은 슬롯에서 다시 돈' })), 'resumeOf 칸이 없는데 한 번 더 글이 보입니다');
  await tab(page, '대상별'); await page.locator('.oss-row', { hasText: 'vm-a' }).click(); await waitVisible(page, '.oss-detail .oss-kpis');
  const kpi = await el(page, '.oss-detail .oss-kpi', { hasText: '점수' }).innerText();
  const hist = await el(page, '.oss-detail p.oss-dim', { hasText: '점검 이력:' }).innerText();
  check1(/지난 점검 100/.test(kpi) && !/지난 점검 100\(/.test(kpi), `prevAt 이 없는데 점수 칸에 괄호가 생겼습니다('${kpi.replace(/\s+/g, ' ')}')`);
  check1(!/끊긴 회차|견줌/.test(hist), `cut · basis 칸이 없는데 이력에 표지가 생겼습니다('${hist}')`);
}, (api) => {
  api.handlers['GET /'] = () => ({ status: 200, body: baseOv({}, { lastRun: { id: 'r7', trigger: 'schedule', started: T0 - 3_700_000, finished: T0 - 3_000_000, planned: 3, done: 3 } }) });
  api.handlers['GET /target'] = (e) => ({ status: 200, body: target(e.q.id, { rev: api.rev, score: 90, prevScore: 100, history: [histRow(H_NOW, 90), histRow(H_CUT, 83), histRow(H_PREV, 100)] }) });
});

// 반증 12회차 S12-1(S 가 넘김): 같은 슬롯 한 번 더가 못 읽은 대상의 지난 판정은 가장 새 판정(끊긴 회차일 수 있음) — 그 줄에 '견줌' 을 붙이지 않는다
test('S12-1 화면 — 못 읽은 대상의 지난 판정 줄은 \'알려진 지난 판정\'(끊긴 회차여도) · 판정된 대상이 끊긴 회차와 견주면 \'지난 점검으로 견줌\'', async ({ page, api }) => {
  await tab(page, '대상별'); await page.locator('.oss-row', { hasText: 'vm-a' }).click(); await waitVisible(page, '.oss-detail .oss-kpis');
  let hist = await el(page, '.oss-detail p.oss-dim', { hasText: '점검 이력:' }).innerText();
  let kpi = await el(page, '.oss-detail .oss-kpi', { hasText: '점수' }).innerText();
  check1(/ 83\(끊긴 회차 · 알려진 지난 판정\)/.test(hist) && !/견줌/.test(hist), `못 읽은 대상의 지난 판정 줄 표지가 다릅니다('${hist}')`);
  check1(/못 읽음/.test(kpi) && /지난 점검 83\(/.test(kpi), `못 읽은 대상의 점수 칸에 알려진 지난 판정이 없습니다('${kpi.replace(/\s+/g, ' ')}')`);
  await waitVisible(page, '.oss-detail .oss-msg', { hasText: '이번에는 읽지 못해 고쳐졌는지 모릅니다' }, '못 읽은 대상에 알려진 실패 줄이 없습니다');
  // 판정된 대상(끊긴 회차 뒤의 다음 회차)이 끊긴 회차의 판정과 견줌 — 두 표지가 한 줄에(맞는 말)
  await page.locator('.oss-row', { hasText: 'vm-b' }).click(); await waitVisible(page, '.oss-detail .oss-kpis');
  await page.waitForFunction(() => /vm-b/.test(document.querySelector('.oss-detail h3')?.textContent || ''), null, { timeout: 15000 });
  hist = await el(page, '.oss-detail p.oss-dim', { hasText: '점검 이력:' }).innerText();
  check1(/ 83\(끊긴 회차 · 지난 점검으로 견줌\)/.test(hist), `판정된 대상이 끊긴 회차와 견준 줄의 표지가 다릅니다('${hist}')`);
}, (api) => {
  api.handlers['GET /target'] = (e) => (e.q.id === 't-a'
    ? { status: 200, body: target('t-a', { rev: api.rev, state: 'unread', reason: 'Tools 응답 없음', score: null, scoreState: null, pass: null, fail: null, prevScore: 83, prevAt: H_CUT,
      lastJudged: { at: H_CUT, items: [{ id: 'L-AC-01', title: '빈 암호 계정 없음', severity: 'high', observed: '1개' }] },
      history: [histRow(H_NOW, null, { state: 'unread', cut: false, basis: false }), histRow(H_CUT, 83, { cut: true, basis: true }), histRow(H_PREV, 100, { cut: false, basis: false })] }) }
    : { status: 200, body: target(e.q.id, { rev: api.rev, score: 83, prevScore: 83, prevAt: H_CUT,
      history: [histRow(H_NOW, 83, { cut: false, basis: false }), histRow(H_CUT, 83, { cut: true, basis: true }), histRow(H_PREV, 100, { cut: false, basis: false })] }) });
});

// ── 반증 12회차 W12-1 · W12-2 · W12-4 · 시제 — 정지 대상 선택은 서버가 그 선택을 실은 회차를 보이면 풀림 · 쓰기 결과는 writeOutcome 한 벌 · 쓰기 성공은 전체 현황만 ──────────────
// 이 사본에는 R · S 의 서버 칸(runner 의 retryStopped · 202 의 retryStopped — 계약 C8)이 아직 없어 응답 꼴을 흉내 낸다. 메인이 합친 뒤 실제 서버로 다시 본다
/** 그 POST 의 표지를 가진(그 선택을 실은) 회차 — 계약 C8 보강의 runner 칸. */
const retryRun = (id, done, ref) => ({ ...runOf(id, done), retryStopped: true, clientRef: ref });
test('W12-1 — 정지 대상 선택: 202 를 잃어도 서버가 그 선택을 실은 회차를 보이면 풀린다 · 선택 없는 다른 회차로는 풀지 않고 아직 모른다고 밝힌다 · 자동으로 다시 보내지 않는다', async ({ page, api }) => {
  await api.waitCount('GET /service', 1); await settle(page);
  let running = null;
  api.handlers['GET /service'] = () => ({ status: 200, body: svcBody(running, null) });
  api.handlers['GET /'] = () => ({ status: 200, body: base({ running }) });
  // ① 응답을 잃음 — 서버는 그 선택을 실은 r5 를 시작했다. 화면은 진행을 한 번 묻고(사람의 동작) 그 회차를 보면 푼다
  await runBox(page).check(); await settle(page);
  let post = api.hold('POST /run');
  await head(page, '지금 점검').click(); const sentE = await post.arrived;
  const s0 = api.count('GET /service');
  running = retryRun('r5', 3, sentE.body?.clientRef);
  post.reply('abort');
  await api.waitCount('GET /service', s0 + 1).catch(() => { throw new Fail('결과를 모르는 지금 점검 뒤에 진행을 묻지 않았습니다(W12-1)'); });
  await waitVisible(page, '.oss-run', { hasText: '3 / 100대' }, '응답을 잃은 뒤 진행 조회가 서버의 회차를 띠로 보이지 않았습니다');
  await settle(page, 6);
  check1(!(await runBox(page).isChecked()), '서버가 그 선택을 실은 회차를 보였는데 선택이 남았습니다(W12-1 — 다음 전체 점검에 또 실린다)');
  check1(!(await visible(page, '.oss > p.oss-dim', { hasText: '정지 대상도 다시 시도 —' })), '선택이 풀렸는데 정지 대상 글이 남았습니다');
  running = null;
  await fireNext(page, api, 'GET /service', '/service'); await waitHidden(page, '.oss-run');
  check1(api.count('POST /run') === 1, `응답을 잃은 지금 점검을 스스로 다시 보냈습니다(POST ${api.count('POST /run')}번)`);
  api.handlers['POST /run'] = () => ({ status: 409, body: { ok: false, error: 'no-targets', message: '점검할 대상이 없습니다', skipped: {} } });
  await head(page, '지금 점검').click(); await api.waitCount('POST /run', 2); await settle(page, 6);
  // ② 응답을 잃음 — 서버가 보인 것은 선택이 없는 다른 회차(주기 — 내 POST 는 겹침이었다). 선택은 남고 '아직 모른다' 를 밝힌다(계약 C8)
  delete api.handlers['POST /run'];
  await runBox(page).check(); await settle(page);
  post = api.hold('POST /run');
  await head(page, '지금 점검').click(); await post.arrived;
  running = { ...runOf('s1', 4), trigger: 'schedule' };
  post.reply('abort');
  await waitVisible(page, '.oss-run', { hasText: '4 / 100대' }, '응답을 잃은 뒤 진행 조회가 서버의 회차를 띠로 보이지 않았습니다');
  await settle(page, 6);
  check1(await runBox(page).isChecked(), '선택이 없는 다른 회차를 봤는데 선택이 풀렸습니다(계약 C8 — 내 선택은 쓰이지 않았다)');
  await waitVisible(page, '.oss > p.oss-dim', { hasText: '응답을 받지 못해 이 선택이 실렸는지 아직 모릅니다' }, '결과를 모르는 동안의 글이 없습니다');
  // 그 회차가 끝난 뒤 다시 누르면 — 13회차 메인 결정 ②: 앞 선택 POST 의 결과를 아직 모르므로 선택을 싣지 않고(글로 밝힘) 선택은 남는다.
  // (예전 기대값: 넷째 POST 가 선택을 싣고 그 202 가 풀었다 — 앞 POST 가 이미 정지 대상을 시도했다면 두 번이 된다)
  running = null;
  await fireNext(page, api, 'GET /service', '/service'); await waitHidden(page, '.oss-run');
  check1(await runBox(page).isChecked(), '회차가 끝났는데 선택이 풀렸습니다');
  await waitVisible(page, '.oss > p.oss-dim', { hasText: '결과를 확인할 때까지 누르는 전체 ‘지금 점검’ 에는 싣지 않습니다' }, '결과를 모르는 선택 POST 가 있는데 다음 점검에 싣지 않는다는 글이 없습니다(메인 결정 ②)');
  api.handlers['POST /run'] = () => ({ status: 202, body: { ok: true, started: true, runId: 'r7', planned: 100, skipped: {}, retryStopped: false } });
  running = { ...runOf('r7', 1), retryStopped: false };   // 서버: 선택 없는 r7 이 돈다(시작 알림은 그 회차를 지켜보는 동안 보인다)
  await head(page, '지금 점검').click(); await api.waitCount('POST /run', 4);
  await waitVisible(page, '.oss > .oss-msg', { hasText: '점검을 시작했습니다 — 대상 100대 · 이 요청에는 정지 대상도 다시 시도를 싣지 않았습니다(앞서 보낸 지금 점검이 그 선택을 실었는지 아직 모름)' }, '선택을 싣지 않은 POST 의 결과 글에 그 사실이 없습니다(메인 결정 ②)');
  await settle(page, 6);
  check1(await runBox(page).isChecked(), '선택을 싣지 않은 POST 의 202 인데 선택이 풀렸습니다');
  // 사람이 선택을 풀었다가 다시 고르면 다시 싣는다 — 그 202(retryStopped:true · 그 POST 의 표지)가 푼다
  running = null; await fireNext(page, api, 'GET /service', '/service');
  await waitHidden(page, '.oss-run', undefined, '끝난 r7 의 띠가 남았습니다'); await settle(page, 4);
  await runBox(page).uncheck(); await runBox(page).check(); await settle(page);
  check1(!(await visible(page, '.oss > p.oss-dim', { hasText: '에는 싣지 않습니다' })), '선택을 다시 골랐는데 싣지 않는다는 글이 남았습니다');
  api.handlers['POST /run'] = () => ({ status: 202, body: { ok: true, started: true, runId: 'r8', planned: 100, skipped: {}, retryStopped: true } });
  await head(page, '지금 점검').click(); await api.waitCount('POST /run', 5); await settle(page, 6);
  check1(!(await runBox(page).isChecked()), '선택을 실은 회차의 202(retryStopped:true · 그 POST 의 표지)인데 선택이 남았습니다');
  const got = bodies(api, 'POST /run');
  const want = ['{"retryStopped":true,"clientRef":"<ref>"}', '{"clientRef":"<ref>"}', '{"retryStopped":true,"clientRef":"<ref>"}', '{"clientRef":"<ref>"}', '{"retryStopped":true,"clientRef":"<ref>"}'];
  check1(JSON.stringify(got) === JSON.stringify(want), `지금 점검 본문이 다릅니다 — ${got.join(' · ')}(기대 ${want.join(' · ')} — W12-1 · 메인 결정 ① ②)`);
  check1(new Set(refsOf(api)).size === 5, `POST 마다 표지가 새로가 아닙니다(${refsOf(api).join(' · ')})`);
});

test('W12-1(메인 결정 — 표지 · 시한) — 응답을 잃은 뒤 서버가 남의 표지(선택을 실은 남의 회차)만 보이면 풀지 않고, 시한까지 내 회차가 보이지 않으면 기다림을 내려 \'시작하지 않은 것으로 보입니다(확인 못 함)\' · 선택은 남는다 · 그 뒤 요청 없음', async ({ page, api }) => {
  await api.waitCount('GET /service', 1); await settle(page);
  let running = null;
  // 가짜 서버는 표지를 실은 최근 회차 목록(recentRefs — 메인 5a0329bda)도 싣는다 — 여기에는 남의 표지만
  let refs = [];
  const withRefs = (b) => ({ ...b, runner: { ...b.runner, recentRefs: refs } });
  api.handlers['GET /service'] = () => ({ status: 200, body: withRefs(svcBody(running, null)) });
  api.handlers['GET /'] = () => ({ status: 200, body: withRefs(base({ running })) });
  await runBox(page).check(); await settle(page);
  const post = api.hold('POST /run');
  await head(page, '지금 점검').click(); await post.arrived;
  running = { ...runOf('x1', 4), retryStopped: true, clientRef: 'someoneelse0001' };   // 남이 같은 때 누른 회차(선택을 실음) — 내 POST 는 겹침이었다
  refs = [{ clientRef: 'someoneelse0001', retryStopped: true, id: 'x1', started: running.started }];
  const s0 = api.count('GET /service');
  post.reply('abort');
  await api.waitCount('GET /service', s0 + 1);
  await waitVisible(page, '.oss-run', { hasText: '4 / 100대' }, '응답을 잃은 뒤 진행 조회가 서버의 회차를 띠로 보이지 않았습니다');
  await settle(page, 6);
  check1(await runBox(page).isChecked(), '남의 표지를 가진 회차를 내 선택을 실은 회차로 보았습니다(P1 — 표지 대조)');
  await waitVisible(page, '.oss > p.oss-dim', { hasText: '이 선택이 실렸는지 아직 모릅니다' }, '결과를 모르는 동안의 글이 없습니다');
  running = null;                                                         // 남의 회차가 끝남 — 지켜보기 끝
  await fireNext(page, api, 'GET /service', '/service'); await waitHidden(page, '.oss-run'); await settle(page, 8);
  // 시한(서버 실행 상태에 보일 만큼)까지 내 회차가 보이지 않음 — 마지막으로 한 번 읽고 기다림을 내린다
  const b0 = api.count('GET /'); const v0 = api.count('GET /service');
  for (let i = 0; i < 16 && !(await visible(page, '.oss > p.oss-dim', { hasText: '시작하지 않은 것으로 보입니다' })); i += 1) { await page.clock.runFor(5_000); await settle(page, 3); }
  await waitVisible(page, '.oss > p.oss-dim', { hasText: '회차를 시작하지 않은 것으로 보입니다(확인 못 함) — 선택은 그대로 두었습니다' }, '시한이 지났는데 기다림을 내리지 않았습니다(P4)');
  check1(api.count('GET /') === b0 + 1 && api.count('GET /service') === v0 + 1, `시한의 마지막 읽기가 두 경로 한 번씩이 아닙니다(전체 현황 ${api.count('GET /') - b0} · 진행 ${api.count('GET /service') - v0})`);
  check1(await runBox(page).isChecked(), '시한으로 기다림을 내렸는데 선택이 풀렸습니다(선택은 남겨야 한다)');
  check1(!(await visible(page, '.oss > p.oss-dim', { hasText: '아직 모릅니다' })), "기다림을 내렸는데 '아직 모릅니다' 가 남았습니다");
  const b1 = api.count('GET /'); const v1 = api.count('GET /service');
  await page.clock.runFor(180_000); await settle(page, 6);
  check1(api.count('GET /') === b1 && api.count('GET /service') === v1 && api.count('POST /run') === 1, `기다림을 내린 뒤에도 요청이 갔습니다(전체 현황 ${api.count('GET /') - b1} · 진행 ${api.count('GET /service') - v1} · POST ${api.count('POST /run')})`);
  // 사람이 선택을 바꾸면 그 글은 지운다
  await runBox(page).uncheck(); await runBox(page).check(); await settle(page);
  check1(!(await visible(page, '.oss > p.oss-dim', { hasText: '시작하지 않은 것으로 보입니다' })), '선택을 다시 골랐는데 시한 글이 남았습니다');
});

test('W12-1(recentRefs) — 응답을 잃은 사이 내 회차가 끝나고 다른 회차까지 끝나 running · last 에서 밀려나도, 표지를 실은 최근 회차 목록에 내 표지가 있으면 풀린다', async ({ page, api }) => {
  await api.waitCount('GET /service', 1); await settle(page);
  let refs = []; let last = null;
  const body = () => ({ ...svcBody(null, last), runner: { running: null, last, recentRefs: refs } });
  api.handlers['GET /service'] = () => ({ status: 200, body: body() });
  api.handlers['GET /'] = () => { const b = base({}); return { status: 200, body: { ...b, runner: { running: null, last, recentRefs: refs } } }; };
  await runBox(page).check(); await settle(page);
  const post = api.hold('POST /run');
  await head(page, '지금 점검').click(); const sentE = await post.arrived;
  // 서버: 내 회차 r5(선택 · 내 표지)가 돌고 끝났고, 그 뒤 주기 회차 r6 이 돌고 끝났다 — last 는 r6 · 목록에는 내 표지
  last = { ...runOf('r6', 100), trigger: 'schedule', finished: T0 };
  refs = [{ clientRef: sentE.body?.clientRef, retryStopped: true, id: 'r5', started: T0 - 120_000 }];
  const s0 = api.count('GET /service');
  post.reply('abort');
  await api.waitCount('GET /service', s0 + 1); await settle(page, 8);
  check1(!(await runBox(page).isChecked()), '목록(recentRefs)에 내 표지가 있는데 선택이 남았습니다(running · last 에서 밀려난 내 회차를 못 찾음)');
  check1(!(await visible(page, '.oss > p.oss-dim', { hasText: '정지 대상도 다시 시도 —' })), '선택이 풀렸는데 정지 대상 글이 남았습니다');
  check1(!(await visible(page, '.oss-run')), '돌지 않는 서버인데 띠가 떴습니다');
});

test('W12-2 — 쓰기의 결과는 writeOutcome 한 벌: 앞단이 303 으로 넘긴 PUT(같은 주소의 GET 200) · JSON 아닌 200 · 넘긴 지금 점검은 성공 글이 아니라 \'모릅니다 — 다시 읽기로 확인\'', async ({ page, api }) => {
  let mode = '303';
  await page.route((u) => u.pathname === '/api/tools/os-security/settings' || u.pathname === '/api/tools/os-security/run', async (route) => {
    const m = route.request().method();
    if ((m !== 'PUT' && m !== 'POST') || !mode) return route.fallback();
    if (mode === '303') return route.fulfill({ status: 303, headers: { location: new URL(route.request().url()).pathname } });
    return route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body>maintenance</body></html>' });
  });
  const note = () => pane(page).locator('.oss-msg').allInnerTexts();
  // 설정 저장 — 303 → 같은 주소의 GET(설정 본문 200)
  await tab(page, '설정 · 예외'); await api.waitCount('GET /settings', 1); await settle(page);
  await pane(page).locator('button', { hasText: /^저장$/ }).first().click();
  await waitVisible(page, '.oss-pane:not([hidden]) .oss-msg', { hasText: '요청이 다른 주소로 넘겨져' }, '303 으로 넘긴 설정 저장에 결과 모름 글이 없습니다(W12-2)');
  check1(!(await note()).some((t) => /저장했습니다/.test(t)), `서버가 저장하지 않았는데 '저장했습니다' 가 떴습니다(${(await note()).join(' | ')})`);
  check1(api.count('PUT /settings') === 0, `가짜 서버가 PUT 을 받았습니다(${api.count('PUT /settings')})`);
  // JSON 이 아닌 200(앞단의 안내 쪽)
  mode = 'html';
  await pane(page).locator('button', { hasText: '끔' }).first().click();
  await waitVisible(page, '.oss-pane:not([hidden]) .oss-msg', { hasText: '응답을 알아볼 수 없어(HTTP 200)' }, 'JSON 이 아닌 200 에 결과 모름 글이 없습니다(W12-2)');
  check1(!(await note()).some((t) => /vc-one — 끔/.test(t)), '서버 답이 JSON 이 아닌데 바꾸기 성공 글이 떴습니다');
  // 대상 상세의 예외 등록 — 303
  mode = '303';
  await tab(page, '대상별'); await page.locator('.oss-row', { hasText: 'vm-a' }).click(); await waitVisible(page, '.oss-detail .oss-kpis');
  await page.locator('.oss-detail button', { hasText: '예외 등록' }).first().click(); await settle(page);
  await page.locator('.oss-form .oss-field', { hasText: '사유' }).locator('input').fill('시험 사유'); await settle(page);
  await page.locator('.oss-form button', { hasText: /^저장$/ }).click();
  await waitVisible(page, '.oss-detail .oss-msg', { hasText: '요청이 다른 주소로 넘겨져' }, '303 으로 넘긴 예외 등록에 결과 모름 글이 없습니다(W12-2)');
  check1(!(await page.locator('.oss-detail .oss-msg').allInnerTexts()).some((t) => /예외를 등록했습니다/.test(t)), "서버가 저장하지 않았는데 '예외를 등록했습니다' 가 떴습니다");
  check1(await visible(page, '.oss-detail .oss-form'), '결과를 모르는데 폼이 닫혔습니다(다시 하려면 다시 써야 한다)');
  // 지금 점검 — 303(같은 주소의 GET 은 404) · 결과 모름 글 · 진행을 한 번 묻는다
  const v0 = api.count('GET /service');
  await head(page, '지금 점검').click();
  await waitVisible(page, '.oss > .oss-msg', { hasText: '점검을 시작했는지 모릅니다' }, '넘긴 지금 점검에 결과 모름 글이 없습니다(W12-2)');
  await api.waitCount('GET /service', v0 + 1).catch(() => { throw new Fail('결과를 모르는 지금 점검 뒤에 진행을 묻지 않았습니다'); });
  check1(!(await visible(page, '.oss > .oss-msg', { hasText: '점검을 시작했습니다' })), '넘긴 지금 점검에 시작 글이 떴습니다');
  mode = null;
});

test('W12-4 — /service 가 403 인 동안 쓰기 성공은 전체 현황만 다시 읽는다(/service 는 사람의 다시 읽기에만 — I9 · reloadBase)', async ({ page, api }) => {
  await api.waitCount('GET /service', 1); await api.waitCount('GET /', 1); await settle(page);
  await tab(page, '설정 · 예외'); await api.waitCount('GET /settings', 1); await settle(page);
  const v0 = api.count('GET /service'); const b0 = api.count('GET /');
  await pane(page).locator('button', { hasText: '끔' }).first().click();
  await waitVisible(page, '.oss-pane:not([hidden]) .oss-msg', { hasText: 'vc-one — 끔' }, '설정 저장이 성공하지 않았습니다');
  await api.waitCount('GET /', b0 + 1); await settle(page, 10);
  check1(api.count('GET /service') === v0, `/service 403 인데 쓰기 성공이 /service 를 다시 물었습니다(${api.count('GET /service') - v0}번 — W12-4)`);
  // 사람의 다시 읽기는 /service 도 묻는다
  await head(page, '다시 읽기').click(); await api.waitCount('GET /service', v0 + 1);
}, (api) => { api.handlers['GET /service'] = () => ({ status: 403, body: { ok: false, error: 'forbidden' } }); });

test('W12 판독 — 한 번 더 도는 회차가 도는 중이면 마지막 회차 줄은 \'다시 도는 회차\'', async ({ page }) => {
  await waitVisible(page, '.oss-run');
  const line = await el(page, 'p.oss-dim', { hasText: '마지막 회차:' }).innerText();
  check1(/12 \/ 100대 · 진행 중 · 끊긴 앞 회차를 같은 슬롯에서 다시 도는 회차/.test(line), `도는 중인데 '다시 도는 회차' 가 아닙니다('${line}')`);
}, (api) => {
  const r = { ...runOf('r1', 12), trigger: 'schedule' };
  api.handlers['GET /service'] = () => ({ status: 200, body: svcBody(r, null) });
  api.handlers['GET /'] = () => { const b = base({ running: r }); b.overview.lastRun = { id: 'r1', trigger: 'schedule', started: r.started, finished: null, planned: 100, done: 0, cut: false, resumeOf: 'r0', skipped: {}, note: '' }; return { status: 200, body: b }; };
});

// ── 반증 13회차 W13-1 · W13-2 · W13-3 · W13-4 · 사용자 결정 3 — 실제 서버 장면(pick.cjs s4 · s5)을 응답 꼴 그대로 · 회차 표지 · 설정 '모름' 뒤 견줌 ──────────────
/** 실행 상태 칸을 시험이 바꾸는 가짜 서버(running · last · recentRefs · 끊김) — 실제 서버의 runnerStatus 꼴(계약 C8 · 메인 5a0329bda). */
function liveServer(api, { lastRun = () => null } = {}) {
  const sv = { running: null, last: null, refs: [], cut: false, cutSvcOnce: false };
  const rn = () => ({ running: sv.running, last: sv.last, starting: false, recentRefs: sv.refs });
  api.handlers['GET /service'] = () => { if (sv.cut || sv.cutSvcOnce) { sv.cutSvcOnce = false; return 'abort'; } return { status: 200, body: { ...svcBody(sv.running, sv.last), runner: rn() } }; };
  api.handlers['GET /'] = () => { if (sv.cut) return 'abort'; const b = base({ running: sv.running }); b.runner = rn(); b.overview.lastRun = lastRun(sv); return { status: 200, body: b }; };
  return sv;
}
const refEntry = (r) => ({ clientRef: r.clientRef, retryStopped: r.retryStopped === true, id: r.id, started: r.started });
const pickText = (page) => page.locator('.oss > p.oss-dim', { hasText: '정지 대상도 다시 시도 —' });
test('W13-1 ① · W13-3 · 결정 3 — 응답을 잃고 읽기가 시한 넘게 끊겨 \'확인하지 못했습니다\' 로 내린 뒤, 다시 읽기가 내 표지의 회차를 보이면 풀리고 모름 알림은 확인 글 · 마지막 회차에 \'정지 대상도 시도\' · 다음 본문은 {}(실제 서버 s4 장면)', async ({ page, api }) => {
  await api.waitCount('GET /service', 1); await settle(page);
  const sv = liveServer(api, { lastRun: (x) => (x.last ? { id: x.last.id, trigger: 'manual', started: x.last.started, finished: x.last.finished, planned: 100, done: 100, cut: false, skipped: {}, note: '' } : null) });
  await runBox(page).check(); await settle(page);
  const post = api.hold('POST /run');
  await head(page, '지금 점검').click(); const sentE = await post.arrived;
  const ref = sentE.body?.clientRef;
  // 서버는 그 POST 로 r5(선택 · 그 표지)를 시작했다 — 화면은 응답을 잃고 망도 끊겼다
  sv.running = retryRun('r5', 3, ref); sv.refs = [refEntry(sv.running)]; sv.cut = true;
  post.reply('abort');
  await waitVisible(page, '.oss > .oss-msg', { hasText: '점검을 시작했는지 모릅니다' }, '응답을 잃은 지금 점검에 결과 모름 글이 없습니다');
  for (let i = 0; i < 20 && !(await visible(page, '.oss > p.oss-dim', { hasText: '확인하지 못했습니다' })); i += 1) { await page.clock.runFor(5_000); await settle(page, 3); }
  await waitVisible(page, '.oss > p.oss-dim', { hasText: '진행 상태를 읽지 못해 확인하지 못했습니다' }, '읽기가 시한 넘게 끊겼는데 기다림을 내리지 않았습니다(P4)');
  check1(await runBox(page).isChecked(), '시한으로 내렸는데 선택이 풀렸습니다');
  // 망 회복 · 그 사이 r5 는 끝났다(last · 목록에 그 표지) — 사람이 다시 읽기
  sv.cut = false; sv.last = { ...sv.running, done: 100, finished: T0 + 30_000 }; sv.running = null;
  await head(page, '다시 읽기').click(); await settle(page, 10);
  check1(!(await runBox(page).isChecked()), '시한으로 내린 뒤 다시 읽기가 내 표지의 회차를 보였는데 선택이 남았습니다(W13-1 — 다음 전체 점검에 또 실린다)');
  check1(!(await visible(page, '.oss > p.oss-dim', { hasText: '정지 대상도 다시 시도 —' })), '선택이 풀렸는데 정지 대상 글이 남았습니다');
  await waitVisible(page, '.oss > .oss-msg', { hasText: '응답을 받지 못한 점검 요청을 서버가 시작한 것을 확인했습니다 — 정지 대상도 다시 시도를 실은 회차라 선택을 풀었습니다.' }, "서버가 그 POST 의 회차를 보였는데 '시작했는지 모릅니다' 가 남았습니다(W13-3)");
  check1(!(await visible(page, '.oss > .oss-msg', { hasText: '모릅니다' })), "확인했는데 '모릅니다' 글이 남았습니다(W13-3)");
  // 결정 3 — 머리 · 전체 현황 마지막 회차 줄에 그 회차의 표지
  await waitVisible(page, '.oss-head .oss-dim', { hasText: '마지막 회차 ' }, '머리에 마지막 회차가 없습니다');
  const headLine = await el(page, '.oss-head .oss-dim', { hasText: '마지막 회차 ' }).innerText();
  check1(/ · 수동 · 정지 대상도 시도 · 대상 100대/.test(headLine), `머리 마지막 회차에 정지 대상 표지가 없습니다('${headLine}' — 결정 3)`);
  const ovLine = await el(page, 'p.oss-dim', { hasText: '마지막 회차:' }).innerText();
  check1(/ · 수동 · 정지 대상도 시도 · 100 \/ 100대/.test(ovLine), `전체 현황 마지막 회차 줄에 정지 대상 표지가 없습니다('${ovLine}' — 결정 3)`);
  // 다음 지금 점검 — 선택이 실리지 않는다
  api.handlers['POST /run'] = () => ({ status: 409, body: { ok: false, error: 'no-targets', message: '점검할 대상이 없습니다', skipped: {} } });
  await head(page, '지금 점검').click(); await api.waitCount('POST /run', 2); await settle(page, 6);
  const got = bodies(api, 'POST /run');
  check1(JSON.stringify(got) === JSON.stringify(['{"retryStopped":true,"clientRef":"<ref>"}', '{"clientRef":"<ref>"}']), `지금 점검 본문이 다릅니다 — ${got.join(' · ')}(W13-1 — 쓰인 선택이 또 실림)`);
});
test('W13-1 ② · 결정 3 — 응답을 잃고 진행 조회도 끊긴 뒤 곧바로 다시 누름 → 409 busy(도는 것은 앞 POST 의 회차): 그 회차의 진행 응답이 앞 표지를 보이면 풀린다 · 띠에 \'정지 대상도 시도\' · 끝난 뒤 본문은 {}(실제 서버 s5 장면)', async ({ page, api }) => {
  await api.waitCount('GET /service', 1); await settle(page);
  const sv = liveServer(api);
  await runBox(page).check(); await settle(page);
  const post = api.hold('POST /run');
  await head(page, '지금 점검').click(); const sentE = await post.arrived;
  sv.running = retryRun('r5', 2, sentE.body?.clientRef); sv.refs = [refEntry(sv.running)]; sv.cutSvcOnce = true;
  const v0 = api.count('GET /service');
  post.reply('abort');
  await waitVisible(page, '.oss > .oss-msg', { hasText: '점검을 시작했는지 모릅니다' });
  await api.waitCount('GET /service', v0 + 1); await settle(page, 6);
  check1(await runBox(page).isChecked() && !(await visible(page, '.oss-run')), '진행 조회가 끊겼는데 선택이 풀렸거나 띠가 떴습니다(장면 전제)');
  // 곧바로 다시 누름 — 서버: 이미 r5 가 돈다 · 메인 결정 ②: 앞 POST 의 결과를 모르므로 이 POST 에는 선택을 싣지 않는다(글로 밝힘)
  await waitVisible(page, '.oss > p.oss-dim', { hasText: '결과를 확인할 때까지 누르는 전체 ‘지금 점검’ 에는 싣지 않습니다' }, '결과를 모르는 선택 POST 가 있는데 다시 누르면 싣지 않는다는 글이 없습니다(메인 결정 ②)');
  api.handlers['POST /run'] = () => ({ status: 409, body: { ok: false, error: 'busy', message: '점검이 이미 돌고 있습니다', runId: 'r5' } });
  await head(page, '지금 점검').click(); await api.waitCount('POST /run', 2);
  await waitVisible(page, '.oss > .oss-msg', { hasText: '점검이 이미 돌고 있습니다 · 이 요청에는 정지 대상도 다시 시도를 싣지 않았습니다' }, '선택을 싣지 않은 다시 누름의 결과 글에 그 사실이 없습니다(메인 결정 ②)');
  await waitVisible(page, '.oss-run', { hasText: '2 / 100대' }, '409 busy 뒤 그 회차의 띠가 없습니다'); await settle(page, 6);
  check1(!(await runBox(page).isChecked()), '도는 회차가 앞 POST 의 표지 · 선택을 보이는데 선택이 남았습니다(W13-1 — 그 회차가 끝나면 다음 전체 점검에 또 실린다)');
  const band = await el(page, '.oss-run').innerText();
  check1(/점검 중 · 수동 · 정지 대상도 시도 · 시작 /.test(band), `선택을 실은 회차의 띠에 표지가 없습니다('${band}' — 결정 3)`);
  // 끝 — 다음 지금 점검은 선택을 싣지 않는다
  sv.last = { ...sv.running, done: 100, finished: T0 + 30_000 }; sv.running = null;
  await fireNext(page, api, 'GET /service', '/service'); await waitHidden(page, '.oss-run'); await settle(page, 6);
  api.handlers['POST /run'] = () => ({ status: 409, body: { ok: false, error: 'no-targets', message: '점검할 대상이 없습니다', skipped: {} } });
  await head(page, '지금 점검').click(); await api.waitCount('POST /run', 3); await settle(page, 6);
  const got = bodies(api, 'POST /run');
  // (13회차 메인 결정 ① ②: 다시 누른 POST 는 선택 없이 표지만 · 끝난 뒤 POST 도 표지만 — 예전 기대값은 둘째가 선택을 실었고 셋째는 '{}')
  const want = ['{"retryStopped":true,"clientRef":"<ref>"}', '{"clientRef":"<ref>"}', '{"clientRef":"<ref>"}'];
  check1(JSON.stringify(got) === JSON.stringify(want), `지금 점검 본문이 다릅니다 — ${got.join(' · ')}(기대 ${want.join(' · ')} — W13-1 · 메인 결정 ②)`);
  check1(new Set(refsOf(api)).size === 3, `POST 마다 표지가 새로가 아닙니다(${refsOf(api).join(' · ')})`);
});
test('W13-2 — 남의 회차를 지켜보는 동안 시한 전에 보낸 폴링이 시한 뒤에 닿으면 내리지 않고, 다음 폴링(시한 뒤에 보냄)이 \'시작하지 않은 것으로 보입니다\' 로 내린다(읽기는 모두 성공)', async ({ page, api }) => {
  await api.waitCount('GET /service', 1); await settle(page);
  const sv = liveServer(api);
  await runBox(page).check(); await settle(page);
  const post = api.hold('POST /run');
  await head(page, '지금 점검').click(); await post.arrived;
  // 내 POST 는 서버에 닿지 않았다 · 그 사이 남이 선택을 실은 회차 x1 을 시작
  sv.running = { ...runOf('x1', 1), retryStopped: true, clientRef: 'someoneelse0001' }; sv.refs = [refEntry(sv.running)];
  post.reply('abort');
  await waitVisible(page, '.oss-run', { hasText: '1 / 100대' }, '응답을 잃은 뒤 남의 회차 띠가 없습니다');
  const until = (await page.evaluate(() => Date.now())) + 60_000;   // 결과를 모른 응답 + 시한(PICK_SETTLE_MS — 결과 모름 글이 뜬 화면 시각 · 가짜 시계는 멈춰 있다)
  // 다음 폴링(3초 뒤 — 앞 응답에서 건 시계)이 시한 전 마지막 폴링이 될 때까지 흘린다
  for (let i = 0; i < 40 && (await page.evaluate(() => Date.now())) + 6_000 < until; i += 1) await fireNext(page, api, 'GET /service', '/service');
  const h = api.hold('GET /service'); const c0 = api.count('GET /service');
  for (let t = 0; t < 4_000 && api.count('GET /service') === c0; t += 100) { await page.clock.runFor(100); await settle(page, 1); }
  await h.arrived;
  const log = await sentLog(page, '/service'); const sentAt = log[log.length - 1].t;
  check1(sentAt < until, `장면 전제 — 붙든 폴링이 시한 전에 가지 않았습니다(${sentAt - until}ms)`);
  await page.clock.runFor(until - sentAt + 300); await settle(page, 2);   // 시한을 넘긴 뒤에 답한다
  h.reply(200, { ...svcBody(sv.running, null), runner: { running: sv.running, last: null, starting: false, recentRefs: sv.refs } });
  await settle(page, 8);
  check1(!(await visible(page, '.oss > p.oss-dim', { hasText: '확인하지 못했습니다' })), "읽기가 성공했는데 '진행 상태를 읽지 못해 확인하지 못했습니다' 로 내렸습니다(W13-2)");
  await waitVisible(page, '.oss > p.oss-dim', { hasText: '아직 모릅니다' }, '시한 전에 보낸 응답 하나로 기다림을 내렸습니다(W13-2 — 다음 폴링이 정해야)');
  await fireNext(page, api, 'GET /service', '/service'); await settle(page, 8);
  await waitVisible(page, '.oss > p.oss-dim', { hasText: '회차를 시작하지 않은 것으로 보입니다(확인 못 함)' }, "시한 뒤에 보낸 폴링이 성공했는데 '보이지 않음' 으로 내리지 않았습니다(W13-2)");
  check1(await runBox(page).isChecked(), '시한으로 내렸는데 선택이 풀렸습니다');
});
test('W13-4 — 주기 설정 저장의 응답을 잃은 뒤 다시 읽기: 서버 값이 보낸 값과 같으면 \'저장돼 있습니다\' · 바꿈 표시를 내림 · 다르면 지금 서버 값을 보이고 바꿈 표시를 둔다', async ({ page, api }) => {
  const cfg = settings(1).config;
  api.handlers['GET /settings'] = () => ({ status: 200, body: { ...settings(cfg.rev), config: { ...cfg } } });
  let other = null;
  api.handlers['PUT /settings'] = (e) => {   // 서버는 저장하고(판이 맞으면) 응답만 잃는다 · other 가 있으면 그 뒤 다른 사람이 바꾼다
    const q = e.body?.req;
    if (q?.rev === cfg.rev && q.op === 'schedule') { Object.assign(cfg, { enabled: q.enabled, schedule: { ...q.schedule }, concurrency: q.concurrency, targetTimeoutSec: q.targetTimeoutSec, rev: cfg.rev + 1 }); if (other) Object.assign(cfg, other, { rev: cfg.rev + 1 }); }
    return 'abort';
  };
  await tab(page, '설정 · 예외'); await api.waitCount('GET /settings', 1); await settle(page);
  const conc = () => pane(page).locator('.oss-field', { hasText: 'vCenter 마다 동시에 점검' }).locator('input');
  const save = async () => { await pane(page).locator('button', { hasText: /^저장$/ }).first().click(); await waitVisible(page, '.oss-pane:not([hidden]) .oss-msg', { hasText: '저장됐는지 모릅니다' }, '응답을 잃은 저장에 결과 모름 글이 없습니다'); };
  // ① 같음
  await conc().fill('3'); await settle(page); await save();
  check1(await visible(page, '.oss-pane:not([hidden]) .oss-dim', { hasText: '저장하지 않은 바꿈이 있습니다' }), '결과를 모르는데 바꿈 표시가 없습니다(그 전 동작)');
  const g = api.count('GET /settings');
  await head(page, '다시 읽기').click(); await api.waitCount('GET /settings', g + 1); await settle(page, 8);
  await waitVisible(page, '.oss-pane:not([hidden]) .oss-msg', { hasText: '다시 읽은 서버 값이 보낸 주기 점검 설정과 같습니다 — 저장돼 있습니다.' }, "저장된 값을 다시 읽었는데 '저장돼 있습니다' 가 없습니다(W13-4)");
  check1(!(await visible(page, '.oss-pane:not([hidden]) .oss-dim', { hasText: '저장하지 않은 바꿈이 있습니다' })), "서버에 저장됐는데 '저장하지 않은 바꿈이 있습니다' 가 남았습니다(W13-4)");
  check1(await conc().inputValue() === '3', `칸 값이 서버 값이 아닙니다(${await conc().inputValue()})`);
  check1(!(await visible(page, '.oss-pane:not([hidden]) .oss-msg', { hasText: '모릅니다' })), "확인했는데 '모릅니다' 가 남았습니다");
  // ② 다름 — 저장된 뒤 다른 사람이 동시에 점검을 6 으로
  other = { concurrency: 6 };
  await conc().fill('5'); await settle(page); await save();
  const g2 = api.count('GET /settings');
  await head(page, '다시 읽기').click(); await api.waitCount('GET /settings', g2 + 1); await settle(page, 8);
  await waitVisible(page, '.oss-pane:not([hidden]) .oss-msg', { hasText: '보낸 주기 점검 설정과 다릅니다 — 지금 서버 값: 자동 점검 꺼짐 · 화요일 02시(한국 시각) · 동시에 점검 6 · 대상 하나 시한 120초' }, '다시 읽은 값이 보낸 값과 다른데 서버 값을 보이지 않았습니다(W13-4)');
  check1(await visible(page, '.oss-pane:not([hidden]) .oss-dim', { hasText: '저장하지 않은 바꿈이 있습니다' }), '서버 값이 칸과 다른데 바꿈 표시가 사라졌습니다');
  check1(await conc().inputValue() === '5', `다른데 칸이 서버 값으로 덮였습니다(${await conc().inputValue()})`);
});

// ── 13회차 메인 결정 ① ③ — 선택 없는 점검 요청의 '모릅니다' 도 그 표지의 회차로 확인(선택 해제와 섞지 않음) · 마지막 회차 표지는 회차 기록 칸으로도 ──────────────
test('메인 결정 ① — 선택 없는 전체 점검 · 대상 하나 다시 점검의 응답을 잃어도 서버가 그 표지의 회차를 보이면 \'모릅니다\' 가 확인 글로(선택은 건드리지 않음)', async ({ page, api }) => {
  await api.waitCount('GET /service', 1); await settle(page);
  const sv = liveServer(api);
  // 전체 점검(선택 없음) — 응답을 잃음 · 서버는 그 표지로 r5 를 시작(선택 없음)
  let post = api.hold('POST /run');
  await head(page, '지금 점검').click(); let sentE = await post.arrived;
  check1(typeof sentE.body?.clientRef === 'string' && sentE.body.retryStopped === undefined, `선택 없는 전체 점검 본문이 다릅니다(${JSON.stringify(sentE.body)})`);
  sv.running = { ...runOf('r5', 2), retryStopped: false, clientRef: sentE.body.clientRef }; sv.refs = [refEntry(sv.running)];
  post.reply('abort');
  await waitVisible(page, '.oss > .oss-msg', { hasText: '응답을 받지 못한 점검 요청을 서버가 시작한 것을 확인했습니다.' }, "선택 없는 점검의 회차가 보였는데 '모릅니다' 가 남았습니다(메인 결정 ①)");
  check1(!(await visible(page, '.oss > .oss-msg', { hasText: '선택을 풀었습니다' })), '선택 없는 점검인데 선택을 풀었다고 합니다');
  sv.last = { ...sv.running, done: 100, finished: T0 + 10_000 }; sv.running = null;
  await fireNext(page, api, 'GET /service', '/service'); await waitHidden(page, '.oss-run'); await settle(page, 4);
  // 대상 하나 다시 점검(상세) — 선택을 고른 채(선택은 대상 하나에 실리지 않는다) 응답을 잃음 · 서버는 그 표지로 r6
  await runBox(page).check(); await settle(page);
  await tab(page, '대상별'); await page.locator('.oss-row', { hasText: 'vm-a' }).click(); await waitVisible(page, '.oss-detail .oss-kpis');
  post = api.hold('POST /run');
  await page.locator('.oss-detail button', { hasText: '이 대상만 다시 점검' }).click(); sentE = await post.arrived;
  check1(JSON.stringify(Object.keys(sentE.body || {})) === '["targetIds","clientRef"]', `대상 하나 다시 점검 본문이 다릅니다(${JSON.stringify(sentE.body)} — 메인 결정 ①)`);
  sv.running = { ...runOf('r6', 0), planned: 1, retryStopped: false, clientRef: sentE.body.clientRef }; sv.refs = [refEntry(sv.running), ...sv.refs];
  post.reply('abort');
  await waitVisible(page, '.oss-detail .oss-msg', { hasText: '응답을 받지 못한 점검 요청을 서버가 시작한 것을 확인했습니다.' }, "대상 하나 다시 점검의 회차가 보였는데 상세의 '모릅니다' 가 남았습니다(메인 결정 ①)");
  check1(await runBox(page).isChecked(), '선택 없는 회차의 표지로 정지 대상 선택이 풀렸습니다(선택 해제와 섞임)');
});
test('메인 결정 ③ — 실행기 칸이 비어도(포탈 재시작 뒤) 현황 마지막 회차 기록의 retryStopped 로 \'정지 대상도 시도\' · 칸이 없는 옛 응답 · false 면 표지 없음', async ({ page }) => {
  await waitVisible(page, 'p.oss-dim', { hasText: '마지막 회차:' });
  const line = await el(page, 'p.oss-dim', { hasText: '마지막 회차:' }).innerText();
  check1(/ · 수동 · 정지 대상도 시도 · 100 \/ 100대/.test(line), `회차 기록 칸(retryStopped:true)인데 표지가 없습니다('${line}')`);
  const headLine = await el(page, '.oss-head .oss-dim', { hasText: '마지막 회차 ' }).innerText();
  check1(/ · 수동 · 정지 대상도 시도 · 대상 100대/.test(headLine), `머리 마지막 회차에 표지가 없습니다('${headLine}')`);
}, (api) => {
  api.handlers['GET /'] = () => { const b = base({}); b.runner = { running: null, last: null, starting: false, recentRefs: [] }; b.overview.lastRun = { id: 'r1', trigger: 'manual', started: T0 - 60_000, finished: T0, planned: 100, done: 100, cut: false, skipped: {}, note: '', retryStopped: true }; return { status: 200, body: b }; };
  api.handlers['GET /service'] = () => ({ status: 200, body: { ...svcBody(null, null), runner: { running: null, last: null, starting: false, recentRefs: [] } } });
});
test('메인 결정 ③ — 회차 기록 칸이 없거나 false 면(옛 응답) 표지 없음 · 실행기 칸이 있으면 그것이 먼저', async ({ page, api }) => {
  await waitVisible(page, 'p.oss-dim', { hasText: '마지막 회차:' });
  let line = await el(page, 'p.oss-dim', { hasText: '마지막 회차:' }).innerText();
  check1(!/정지 대상도 시도/.test(line), `칸이 없는 옛 응답인데 표지가 붙었습니다('${line}')`);
  // 실행기 칸(last · retryStopped:false)이 기록 칸(true)보다 먼저
  api.handlers['GET /'] = () => { const b = base({}); b.runner = { running: null, last: { id: 'r1', trigger: 'manual', started: T0 - 60_000, finished: T0, retryStopped: false, clientRef: null }, starting: false, recentRefs: [] }; b.overview.lastRun = { id: 'r1', trigger: 'manual', started: T0 - 60_000, finished: T0, planned: 100, done: 100, cut: false, skipped: {}, note: '', retryStopped: true }; return { status: 200, body: b }; };
  await head(page, '다시 읽기').click(); await settle(page, 8);
  line = await el(page, 'p.oss-dim', { hasText: '마지막 회차:' }).innerText();
  check1(!/정지 대상도 시도/.test(line), `실행기 칸(false)이 있는데 기록 칸(true)으로 표지가 붙었습니다('${line}')`);
}, (api) => {
  api.handlers['GET /'] = () => { const b = base({}); b.overview.lastRun = { id: 'r1', trigger: 'manual', started: T0 - 60_000, finished: T0, planned: 100, done: 100, cut: false, skipped: {}, note: '' }; return { status: 200, body: b }; };
});

// ── 반증 14회차 W14-1 · W14-2 · W14-3 · W14-4(디버깅 16회차 수정) — 재현 A1 ~ A4(scratchpad dbg14/W/beh14.cjs)를 회귀 시험으로 ──────────────
const agedText = (page) => page.locator('.oss > p.oss-dim', { hasText: '하루가 지나 선택을 내렸습니다' });
test('W14-1(사용자 결정 16회차 — 하루 뒤 선택 내림) — 결과를 모르는 선택 POST 뒤 \'싣지 않습니다\' 화면을 하루 넘게 두고 누르면 싣지 않고 선택을 내린다 · 내린 글 · 다시 고르면 싣는다', async ({ page, api }) => {
  await api.waitCount('GET /service', 1); await settle(page);
  liveServer(api);
  await runBox(page).check(); await settle(page);
  api.handlers['POST /run'] = () => 'abort';            // 응답을 잃음(서버에 닿았는지 모름)
  await head(page, '지금 점검').click(); await api.waitCount('POST /run', 1); await settle(page, 8);
  check1(api.reqs.filter((e) => e.key === 'POST /run')[0].body.retryStopped === true, '첫 POST 에 선택이 실리지 않았습니다');
  await page.clock.runFor(61_000); await settle(page, 8);   // 시한 — 마지막 읽기(목록에 내 표지 없음) → '보이지 않음'
  await page.clock.runFor(2_000); await settle(page, 8);
  const t1 = await pickText(page).innerText();
  check1(/에는 싣지 않습니다/.test(t1) && /시작하지 않은 것으로 보입니다/.test(t1), `시한 뒤 글이 다릅니다('${t1.slice(0, 120)}')`);
  await page.clock.fastForward(24 * 3_600_000 + 5_000); await settle(page, 4);   // 화면을 하루 넘게 그대로 둠(사건 없음 — 다시 그렸으면 내린 글, 아니면 그린 때의 글)
  const before = await page.locator('.oss > p.oss-dim', { hasText: /정지 대상도 다시 시도 —|하루가 지나 선택을 내렸습니다/ }).first().innerText();
  check1(/에는 싣지 않습니다|하루가 지나 선택을 내렸습니다/.test(before), `하루 뒤 누르기 전 글이 싣는다고 합니다('${before.slice(0, 120)}')`);
  api.handlers['POST /run'] = (e) => ({ status: 202, body: { ok: true, started: true, runId: 'r9', planned: 1, skipped: {}, retryStopped: e.body?.retryStopped === true } });
  await head(page, '지금 점검').click(); await api.waitCount('POST /run', 2); await settle(page, 8);
  const body = api.reqs.filter((e) => e.key === 'POST /run')[1].body;
  check1(body.retryStopped === undefined && typeof body.clientRef === 'string', `하루가 지났는데 누른 POST 가 정지 대상 다시 시도를 실었습니다(${JSON.stringify(body)} — W14-1)`);
  await waitVisible(page, '.oss > p.oss-dim', { hasText: '하루가 지나 선택을 내렸습니다 — 필요하면 다시 고르세요' }, "하루가 지나 내린 글이 없습니다(사용자 결정 16회차의 글)");
  check1(!(await runBox(page).isChecked()), '하루가 지났는데 체크가 고른 채입니다');
  check1(!(await pickText(page).count()), '내린 뒤에도 고른 동안 글이 보입니다');
  // 다시 고르면 내린 글은 없어지고 다음 전체 점검이 싣는다(사람의 새 판단)
  api.handlers['GET /service'] = () => ({ status: 200, body: { ...svcBody(null, null), runner: { running: null, last: null, starting: false, recentRefs: [] } } });
  await page.clock.runFor(30_000); await settle(page, 8);   // r9 회차 지켜보기가 끝나 잠금이 풀리게
  await waitDisabled(page, ['.oss-head button', '지금 점검'], false, '회차가 끝났는데 지금 점검이 잠겨 있습니다');
  await runBox(page).check(); await settle(page);
  check1(!(await agedText(page).count()), '다시 골랐는데 내린 글이 남았습니다');
  const t2 = await pickText(page).innerText();
  check1(/누르는 다음 전체 ‘지금 점검’ 한 번만/.test(t2), `다시 고른 뒤 글이 다릅니다('${t2.slice(0, 120)}')`);
  await head(page, '지금 점검').click(); await api.waitCount('POST /run', 3); await settle(page, 8);
  check1(api.reqs.filter((e) => e.key === 'POST /run')[2].body.retryStopped === true, '다시 고른 뒤 누른 POST 에 선택이 실리지 않았습니다');
});
test('W14-2 — 주기 설정 저장이 가는 동안 보낸 읽기(서버가 저장보다 먼저 처리 — 옛 값)가 모름 뒤에 닿아도 견주지 않는다 · 그 뒤에 보낸 다시 읽기가 \'저장돼 있습니다\' 로 바로잡는다', async ({ page, api }) => {
  const cfg = settings(1).config;
  api.handlers['GET /settings'] = () => ({ status: 200, body: { ...settings(cfg.rev), config: { ...cfg, schedule: { ...cfg.schedule } } } });
  await tab(page, '설정 · 예외'); await api.waitCount('GET /settings', 1); await settle(page);
  const conc = () => pane(page).locator('.oss-field', { hasText: 'vCenter 마다 동시에 점검' }).locator('input');
  await conc().fill('3'); await settle(page);
  const hp = api.hold('PUT /settings');
  await pane(page).locator('button', { hasText: /^저장$/ }).first().click(); await hp.arrived;
  const oldBody = { ...settings(cfg.rev), config: { ...cfg, schedule: { ...cfg.schedule } } };   // 저장보다 먼저 처리된 읽기의 값(동시에 점검 4 · 판 1)
  const hg = api.hold('GET /settings');
  await head(page, '다시 읽기').click(); await hg.arrived;
  Object.assign(cfg, { concurrency: 3, rev: 2 });       // 그 뒤 서버가 저장을 적용
  hp.reply('abort'); await settle(page, 8);            // 저장 응답은 잃음
  await waitVisible(page, '.oss-pane:not([hidden]) .oss-msg', { hasText: '저장됐는지 모릅니다' }, '결과 모름 글이 없습니다');
  hg.reply(200, oldBody); await settle(page, 10);      // 먼저 보낸 읽기의 옛 값이 이제 닿음
  const note1 = await pane(page).locator('.oss-msg').first().innerText();
  check1(!/다릅니다 — 지금 서버 값/.test(note1) && /저장됐는지 모릅니다/.test(note1), `모름 응답보다 먼저 보낸 읽기로 견줬습니다('${note1.slice(0, 120)}' — W14-2)`);
  check1(await visible(page, '.oss-pane:not([hidden]) .oss-dim', { hasText: '저장하지 않은 바꿈이 있습니다' }), '먼저 보낸 읽기가 닿았을 뿐인데 바꿈 표시가 사라졌습니다');
  const g = api.count('GET /settings');
  await head(page, '다시 읽기').click(); await api.waitCount('GET /settings', g + 1); await settle(page, 10);   // 모름 뒤에 보낸 읽기(서버 값 3 · 판 2)
  await waitVisible(page, '.oss-pane:not([hidden]) .oss-msg', { hasText: '다시 읽은 서버 값이 보낸 주기 점검 설정과 같습니다 — 저장돼 있습니다.' }, "모름 뒤에 보낸 다시 읽기가 '저장돼 있습니다' 로 바로잡지 않았습니다(W14-2)");
  check1(!(await visible(page, '.oss-pane:not([hidden]) .oss-dim', { hasText: '저장하지 않은 바꿈이 있습니다' })), "서버에 저장됐는데 '저장하지 않은 바꿈이 있습니다' 가 남았습니다(W14-2)");
  check1(await conc().inputValue() === '3', `칸 값이 서버 값이 아닙니다(${await conc().inputValue()})`);
});
test('W14-3 — 결과를 모르는 선택 POST 뒤 다시 누른(선택을 싣지 않은 — held) 요청의 모름 알림이 확인 글로 바뀌어도 \'이 요청에는 … 싣지 않았습니다\' 가 남는다', async ({ page, api }) => {
  api.handlers['GET /'] = () => { const b = base({}); b.runner = { running: null, last: null, starting: false, recentRefs: [] }; return { status: 200, body: b }; };
  api.handlers['GET /service'] = () => 'abort';
  await api.waitCount('GET /', 1); await settle(page);
  await runBox(page).check(); await settle(page);
  api.handlers['POST /run'] = () => 'abort';            // 첫 POST — 서버에 닿지 않음
  await head(page, '지금 점검').click(); await api.waitCount('POST /run', 1); await settle(page, 8);
  await head(page, '지금 점검').click(); await api.waitCount('POST /run', 2); await settle(page, 8);   // 다시 누름 — held(선택 없음) · 서버는 이 회차를 시작하고 응답만 잃음
  const b2 = api.reqs.filter((e) => e.key === 'POST /run')[1].body;
  check1(b2.retryStopped === undefined && typeof b2.clientRef === 'string', `다시 누른 POST 본문이 다릅니다(${JSON.stringify(b2)})`);
  const m1 = await el(page, '.oss > .oss-msg').innerText();
  check1(/이 요청에는 정지 대상도 다시 시도를 싣지 않았습니다\(앞서 보낸 지금 점검이 그 선택을 실었는지 아직 모름\)/.test(m1), `held 요청의 모름 글에 꼬리가 없습니다('${m1}')`);
  const r9 = { ...runOf('r9', 5), retryStopped: false, clientRef: b2.clientRef };
  api.handlers['GET /service'] = () => ({ status: 200, body: { ...svcBody(r9, null), runner: { running: r9, last: null, starting: false, recentRefs: [refEntry(r9)] } } });
  await head(page, '다시 읽기').click(); await settle(page, 10);
  await waitVisible(page, '.oss > .oss-msg', { hasText: '응답을 받지 못한 점검 요청을 서버가 시작한 것을 확인했습니다.' }, '그 표지의 회차가 보였는데 확인 글이 아닙니다');
  const m2 = await el(page, '.oss > .oss-msg').innerText();
  check1(m2 === '응답을 받지 못한 점검 요청을 서버가 시작한 것을 확인했습니다. 이 요청에는 정지 대상도 다시 시도를 싣지 않았습니다(보낸 때에는 앞서 보낸 지금 점검이 그 선택을 실었는지 몰랐습니다).', `확인 글로 바뀌며 held 꼬리가 사라졌거나 다릅니다('${m2}' — W14-3)`);
  check1(await runBox(page).isChecked(), '선택을 싣지 않은 회차로 선택이 풀렸습니다');
});
test('W14-4(메인 결정 16회차) — 보안 서비스 탭의 \'이 포탈이 마지막으로 돌린 회차\' 줄에도 그 회차의 \'정지 대상도 시도\'(전체 현황 줄과 같은 말) · 싣지 않은 회차 · 칸 없는 옛 응답은 표지 없음', async ({ page, api }) => {
  const mk = (rs) => ({ id: 'r1', trigger: 'manual', started: T0 - 60_000, finished: T0, planned: 100, done: 100, ...(rs === undefined ? {} : { retryStopped: rs }), clientRef: null });
  let last = mk(true);
  api.handlers['GET /'] = () => { const b = base({}); b.runner = { running: null, last, starting: false, recentRefs: [] }; b.overview.lastRun = { ...last, cut: false, skipped: {}, note: '' }; return { status: 200, body: b }; };
  api.handlers['GET /service'] = () => ({ status: 200, body: { ...svcBody(null, last), runner: { running: null, last, starting: false, recentRefs: [] } } });
  await head(page, '다시 읽기').click(); await settle(page, 10);
  const ov = await el(page, 'p.oss-dim', { hasText: '마지막 회차:' }).innerText();
  await tab(page, '보안 서비스');
  const line = () => el(page, 'p.oss-dim', { hasText: '이 포탈이 마지막으로 돌린 회차' }).innerText();
  const l1 = await line();
  check1(/ · 수동 · 정지 대상도 시도 · /.test(ov) && / · 수동 · 정지 대상도 시도 · 100 \/ 100대$/.test(l1), `보안 서비스 탭 줄에 표지가 없거나 전체 현황 줄과 다릅니다('${ov}' / '${l1}' — W14-4)`);
  for (const rs of [false, undefined]) {
    last = mk(rs);
    await head(page, '다시 읽기').click(); await settle(page, 10);
    const l2 = await line();
    check1(!/정지 대상도 시도/.test(l2) && / · 수동 · 100 \/ 100대$/.test(l2), `retryStopped ${rs} 인데 표지가 붙었습니다('${l2}')`);
  }
});

// ── 반증 16회차 W16-1(디버깅 17회차 수정) — 재현(scratchpad dbg16r/W/behW16.cjs 'W16-shot')을 회귀 시험으로 ──────────────
test('W16-1 — 하루가 지나 선택을 내린 뒤 다시 읽기가 \'선택을 실은 내 회차\' 를 보이면 알림 · 내린 글이 그 사실과 \'한 번 더 시도\' 를 말한다(내림 · 체크는 그대로 — 사용자 결정 16회차)', async ({ page, api }) => {
  await api.waitCount('GET /service', 1); await settle(page);
  const sv = liveServer(api, { lastRun: (x) => (x.last ? { id: x.last.id, trigger: 'manual', started: x.last.started, finished: x.last.finished, planned: 100, done: 100, cut: false, skipped: {}, note: '', retryStopped: true } : null) });
  await runBox(page).check(); await settle(page);
  api.handlers['POST /run'] = () => 'abort';            // 응답을 잃음
  sv.cut = true;                                        // 그 뒤 읽기도 모두 끊김
  await head(page, '지금 점검').click(); await api.waitCount('POST /run', 1); await settle(page, 8);
  const ref = api.reqs.filter((e) => e.key === 'POST /run')[0].body.clientRef;
  check1(typeof ref === 'string' && api.reqs.filter((e) => e.key === 'POST /run')[0].body.retryStopped === true, '첫 POST 에 선택 · 표지가 실리지 않았습니다');
  await page.clock.runFor(61_000); await settle(page, 8); await page.clock.runFor(2_000); await settle(page, 8);
  await page.clock.fastForward(24 * 3_600_000 + 5_000); await settle(page, 4);   // 화면을 하루 넘게 둠
  // 서버는 그 POST 로 선택을 실은 회차를 돌렸고(끝남 · 목록에 그 표지) 이제 읽힌다 — 사람의 다시 읽기
  sv.cut = false;
  const r9 = { ...runOf('r9', 100), retryStopped: true, clientRef: ref, finished: T0 + 600_000 };
  sv.last = r9; sv.refs = [refEntry(r9)];
  await head(page, '다시 읽기').click(); await settle(page, 12);
  await waitVisible(page, '.oss > .oss-msg', { hasText: '정지 대상도 다시 시도를 실은 회차입니다' }, "하루 뒤 닿은 증거의 알림이 그 회차가 선택을 실었다는 사실을 말하지 않습니다(W16-1 — '시작한 것을 확인했습니다' 뿐)");
  const m = await el(page, '.oss > .oss-msg').innerText();
  check1(m === '응답을 받지 못한 점검 요청을 서버가 시작한 것을 확인했습니다 — 정지 대상도 다시 시도를 실은 회차입니다(그 회차가 정지 대상도 시도합니다 — 다시 실으면 한 번 더 시도합니다).', `알림 글이 다릅니다('${m}')`);
  const aged = await agedText(page).innerText();
  check1(aged === '하루가 지나 선택을 내렸습니다 — 서버가 이 선택을 실은 회차를 보였습니다(앞서 보낸 지금 점검이 정지 대상도 시도하는 회차를 시작했습니다). 다시 고르면 다음 전체 ‘지금 점검’ 이 정지 대상을 한 번 더 시도합니다 — 계정을 고친 뒤에 고르세요', `내린 글이 그 회차를 말하지 않습니다('${aged}' — W16-1: '필요하면 다시 고르세요' 가 두 번째 시도를 권함)`);
  check1(!(await runBox(page).isChecked()), '하루가 지났는데 체크가 고른 채입니다(내림은 사용자 결정 16회차 그대로)');
  check1(!(await pickText(page).count()), '내린 뒤에도 고른 동안 글이 보입니다');
  const line = await el(page, 'p.oss-dim', { hasText: '마지막 회차:' }).innerText();
  check1(/ · 수동 · 정지 대상도 시도/.test(line), `전체 현황 마지막 회차 줄에 표지가 없습니다('${line}')`);
  // 사람이 그 글을 읽고 다시 고르면 내린 글은 없어지고 다음 전체 점검이 싣는다(사람의 판단 — 자동으로 막지 않는다)
  await runBox(page).check(); await settle(page);
  check1(!(await agedText(page).count()), '다시 골랐는데 내린 글이 남았습니다');
  api.handlers['POST /run'] = (e) => ({ status: 202, body: { ok: true, started: true, runId: 'r10', planned: 1, skipped: {}, retryStopped: e.body?.retryStopped === true, clientRef: e.body?.clientRef } });
  await head(page, '지금 점검').click(); await api.waitCount('POST /run', 2); await settle(page, 8);
  check1(api.reqs.filter((e) => e.key === 'POST /run')[1].body.retryStopped === true, '다시 고른 뒤 누른 POST 에 선택이 실리지 않았습니다');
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
      ({ ctx, page, errors } = await open(browser, api, t.opts));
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

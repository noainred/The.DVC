#!/usr/bin/env node
// scripts/ui-fit/osNature.cjs — 'VM 성격 수동 지정' 화면(#/tools/guestos/actual · #/tools/guestos/manual)의 표 폭 · 알림 자리 · 잠금 회귀 시험(개발 도구 — 포탈 동작과 무관).
//
// 왜: 디버깅 1 ~ 3회차에 같은 종류의 결함이 되풀이됐다 — 1440px 에서 표가 넘쳐 '상태' 칸이 가로 스크롤 뒤로 숨음 · 저장 거절 알림이 400px 화면 밖 · 저장하는 중 보기를 오가면 잠금이 풀림 ·
//   고른 VM 이 새 목록에 없으면 모든 체크박스가 잠긴 채 남음 · 단추 글이 '…지' ⏎ '정' 으로 갈림. 셋 다 판정(vitest)은 맞는데 화면이 틀린 것이라 web 시험(node — jsdom 없음)이 못 잡는다.
//
// 결정적으로: /api/tools/guest-os/{actual-vms,nature*} 응답은 전부 이 스크립트가 만든다(page.route) — 목 서버는 화면(정적 파일)과 나머지 셸 API 만 준다. 지연은 '붙들기(hold)' 로 직접 정하고,
//   기다림은 '요청이 N 번 올 때까지' · '요소가 그 상태가 될 때까지' 꼴이다(잠에 기대지 않는다). 세로 스크롤 막대를 보이게 하고 잰다(Windows 와 같은 폭 — realOsTables.cjs 와 같은 까닭).
//
// 쓰는 법(저장소 루트):
//   (cd web && npx vite build)
//   (cd server && mkdir -p tmp && CONFIG_DIR=tmp DATA_SOURCE=mock AUTH_ENABLED=false PORT=4797 node src/index.js &)   # 끝나면 PID 로 종료
//   node scripts/ui-fit/osNature.cjs [포트=4797] [스크린샷 폴더] [시험 이름 앞부분(골라 돌리기)]
// 결과: 시험마다 '통과' · '실패 — 무엇이 틀렸는지' 한 줄. 하나라도 실패하면 종료 코드 1(실패 화면은 스크린샷 폴더에).
// Playwright · Chromium 은 realOsTables.cjs 와 같다(UI_FIT_PLAYWRIGHT · UI_FIT_CHROMIUM). CI(.github/workflows/ci.yml 'ui-fit' 작업)가 돌린다.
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
const VMS = '#/tools/guestos/actual'; const LIST = '#/tools/guestos/manual';

// ── 응답 재료(server/src/inventory/osActual.js buildOsActualVms · natureView.js natureRows 의 모양) ──────────────────────
const DAY = 86_400_000; const T0 = Date.UTC(2026, 11, 20, 3, 0, 0);
const VC = [['vc-kr', 'vcsa01.kr-seoul.corp.example.com'], ['vc-pl', 'vcsa02.pl-warsaw.corp.example.com']];
const uuid = (i) => `42000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
const vm = (i, o = {}) => ({ id: `${VC[i % 2][0]}:vm-${i}`, name: `KR-SEOUL-APP-PROD-${String(i).padStart(3, '0')}`, vcenterId: VC[i % 2][0], vcenterName: VC[i % 2][1], powerState: i % 5 ? 'POWERED_ON' : 'POWERED_OFF', template: false,
  os: 'CentOS Linux', kind: 'centos', version: '7.9', kernel: '3.10.0-1160.119.1.el7.x86_64', build: null, point: null, status: 'ended', end: '2024-06-30', configOs: 'CentOS 7 (64-bit)', configDiffers: false,
  nature: 'general', product: null, uuid: uuid(i), source: 'tools', observedAt: T0, uncertain: false, liveUnsure: false, newerUnsure: false, reason: null, ...o });
const manual = (nature, i, o = {}) => ({ manual: nature, auto: nature === 'general' ? 'appliance' : 'general', autoProduct: nature === 'general' ? { vendor: 'Acme Systems', name: 'Acme Gate Virtual Appliance', version: '12.4.1' } : null, manualRev: 1000 + i, manualAt: T0 - i * DAY, manualBy: 'kim.operator', manualReason: '제조사 확인', ...o });
/** VM 목록 줄 — 시안의 상태마다 하나씩(현실 모양의 긴 이름 · 커널 · 설정값). */
const VM_ROWS = [
  vm(1), vm(2, { os: 'Windows Server', kind: 'windows-server', version: '2012 R2', kernel: null, build: 9600, point: '9600.22775', status: 'ended', end: '2023-10-10', configOs: 'Microsoft Windows Server 2012 (64-bit)' }),
  vm(3, { os: 'Red Hat Enterprise Linux', kind: 'rhel', version: '8.8', kernel: '4.18.0-477.27.1.el8_8.x86_64', status: 'notLatestMinor', end: null, configOs: 'Red Hat Enterprise Linux 9 (64-bit)', configDiffers: true }),
  vm(4, { os: 'Oracle Linux', kind: 'oracle', version: '7.9', kernel: '5.4.17-2136.330.7.1.el7uek.x86_64', status: 'standardEnded', end: '2024-12-31' }),
  vm(5, { nature: 'appliance', status: 'vendor', generalStatus: 'ended', end: null, product: { vendor: 'Acme Systems', name: 'Acme Gate Virtual Appliance', version: null }, ...manual('appliance', 5) }),
  vm(6, { nature: 'general', ...manual('general', 6) }),
  vm(7, { nature: 'appliance', status: 'vendor', end: null, product: { vendor: 'VMware, Inc.', name: 'VMware vCenter Server Appliance', version: '8.0.3.00300' } }),
  vm(8, { os: null, kind: null, version: null, kernel: null, status: null, end: null, reason: 'toolsOff', configOs: 'Ubuntu Linux (64-bit)', source: null, observedAt: null }),
  vm(9, { nature: 'system', configOs: 'Other 5.x Linux (64-bit)' }), vm(10, { uuid: undefined, noKey: true, manualUnused: 'appliance' }), vm(11, { ro: true }),
  vm(12, { source: 'stored', observedAt: T0 - 40 * DAY, liveUnsure: true, productUnread: true }), ...Array.from({ length: 12 }, (_, k) => vm(20 + k)),
];
/** 극단값 — 게스트 · vCenter · 사람이 넣을 수 있는 긴 값(공백 없는 이름 · 64자 지정자 · 200자 사유 · 100자 제품). */
const LONG = 'VeryLongVirtualMachineNameWithoutAnySeparatorsAtAll0123456789ABCDEF';
const VM_EXTREME = [vm(40, { name: LONG, vcenterName: `${LONG}.example.com`, kernel: '6.4.0-150600.23.25-default-very-long-kernel-string-without-breaks', version: '15.6.20261130.1234', os: 'SUSE Linux Enterprise Server', kind: 'sles', configOs: 'SUSE openSUSE Leap (64-bit) very long configured name' }),
  vm(41, { nature: 'appliance', status: 'vendor', end: null, product: { vendor: 'P'.repeat(100), name: 'N'.repeat(100), version: 'V'.repeat(60) }, ...manual('appliance', 41, { manualBy: 'u'.repeat(64) }) }),
  vm(42, { ...manual('general', 42, { manualBy: 'very.long.operator.name@subsidiary.example.com', autoProduct: { vendor: 'Q'.repeat(80), name: 'R'.repeat(80), version: '1' } }), dupKey: true, manualUnused: 'general' })];
const vmBody = (items, o = {}) => ({ ok: true, asOf: '2026-12-01', chip: 'all', nature: 'all', counts: { all: items.length, ended: 9, standardEnded: 1, notLatestMinor: 1, configDiff: 1, unconfirmed: 1, manual: 2 }, natureTotal: 17,
  kinds: [{ kind: 'centos', name: 'CentOS Linux', count: 12 }], total: items.length, items, omitted: 0, canDesignate: true, natureLimits: { batchMax: 500, reasonMax: 200, productMax: 100 }, ...o });
const lrow = (i, o = {}) => ({ vcenterId: VC[i % 2][0], vcenterName: VC[i % 2][1], uuid: uuid(i), vmId: `${VC[i % 2][0]}:vm-${i}`, vmName: `KR-SEOUL-LB-PROD-${String(i).padStart(3, '0')}`, present: true, nature: 'appliance', product: 'Acme Gate', rev: 1000 + i,
  at: T0 - i * DAY, reviewedAt: null, by: 'kim.operator', reason: '보안 장비 — 제조사 업데이트로만 올립니다', reviewedBy: null, vm: { os: 'CentOS Linux', kind: 'centos', version: '7.9', uncertain: false, status: 'vendor', generalStatus: 'ended', end: null, nature: 'appliance', powerState: 'POWERED_ON' },
  auto: 'general', autoProduct: null, state: 'ok', why: [], osChange: null, osChangeUnread: false, lastSeenAt: null, writable: true, ...o });
const LIST_ROWS = [
  lrow(1), lrow(2, { reviewedAt: T0 - DAY, reviewedBy: 'lee' }), lrow(3, { state: 'review', why: ['old'], at: T0 - 400 * DAY }),
  lrow(4, { state: 'review', why: ['osChanged', 'old'], at: T0 - 500 * DAY, reviewedAt: T0 - 380 * DAY, osChange: { kind: 'around', from: 'CentOS 7', to: 'Rocky Linux 9.4', at: T0 - 3 * DAY, prevAt: T0 - 390 * DAY } }),
  lrow(5, { nature: 'general', product: null, auto: 'appliance', autoProduct: { vendor: 'Acme Systems', name: 'Acme Gate Virtual Appliance', version: '12.4.1' }, productNew: true, vm: { os: 'Red Hat Enterprise Linux', kind: 'rhel', version: '7.9', uncertain: false, status: 'standardEnded', generalStatus: null, end: '2024-06-30', nature: 'general', powerState: 'POWERED_ON' } }),
  lrow(6, { state: 'cleanup', why: ['missing'], present: false, vm: null, auto: null, lastSeenAt: T0 - 60 * DAY }), lrow(7, { state: 'cleanup', why: ['sameAsAuto'], auto: 'appliance', autoProduct: { vendor: 'Acme', name: 'Gate', version: null } }),
  lrow(8, { state: 'unknown', why: ['uuidUnread'], present: null, vm: null, auto: null }), lrow(9, { state: 'unknown', why: ['productUnread'], auto: null }), lrow(10, { writable: false }),
];
const LIST_EXTREME = [lrow(40, { vmName: LONG, vcenterName: `${LONG}.example.com`, by: 'u'.repeat(64), reason: '가'.repeat(200), product: 'P'.repeat(100), state: 'review', why: ['osChanged', 'old'], reviewedAt: T0 - DAY, reviewedBy: 'v'.repeat(64),
  osChange: { kind: 'around', from: 'SUSE Linux Enterprise Server 12 SP5', to: 'SUSE Linux Enterprise Server 15 SP6', at: T0, prevAt: T0 - 9 * DAY }, auto: 'appliance', autoProduct: { vendor: 'Q'.repeat(80), name: 'R'.repeat(80), version: 'S'.repeat(40) }, productNew: true })];
const listBody = (rows, o = {}) => ({ ok: true, rows, unreadable: false, canDesignate: true, detail: true, central: true, max: 3000, batchMax: 500, reasonMax: 200, productMax: 100, reviewAfterDays: 365, total: rows.length, ...o });
const PREVIEW = { ok: true, before: { ended: 9, standardEnded: 1, notLatestMinor: 1, appliance: 436 }, after: { ended: 7, standardEnded: 1, notLatestMinor: 1, appliance: 438 }, out: { ended: 2, standardEnded: 0, notLatestMinor: 0 }, in: { ended: 0, standardEnded: 0, notLatestMinor: 0 }, targets: 2 };

// ── 가짜 API ─────────────────────────────────────────────────────────────────────────────────────────────────
class Fail extends Error {}
const must = (ok, msg) => { if (!ok) throw new Fail(msg); };
function withLimit(p, msg) { let t; const lim = new Promise((_, rej) => { t = setTimeout(() => rej(new Fail(msg)), WAIT_MS); }); return Promise.race([p, lim]).finally(() => clearTimeout(t)); }
class FakeApi {
  constructor() { this.reqs = []; this.waiters = []; this.holds = {}; this.vms = () => vmBody(VM_ROWS); this.list = () => listBody(LIST_ROWS); this.put = (e) => ({ status: 200, body: { ok: true, changed: e.body.targets.length, items: [] } }); }
  respond(e) {
    switch (e.key) {
      case 'GET /actual-vms': return { status: 200, body: e.q.limit === '1' ? { ...this.vms(e), items: [] } : this.vms(e) };
      case 'GET /nature': return { status: 200, body: this.list(e) };
      case 'POST /nature/preview': return { status: 200, body: PREVIEW };
      case 'PUT /nature': case 'POST /nature/review': return this.put(e);
      default: return { status: 404, body: { ok: false } };
    }
  }
  async install(page) {
    await page.route((u) => u.pathname.startsWith('/api/tools/guest-os/'), async (route) => {
      const req = route.request(); const u = new URL(req.url()); let body = null; try { body = req.postDataJSON(); } catch { body = null; }
      const e = { key: `${req.method()} ${u.pathname.slice('/api/tools/guest-os'.length)}`, q: Object.fromEntries(u.searchParams), body };
      this.reqs.push(e); this.waiters = this.waiters.filter((w) => { if (this.count(w.key) < w.n) return true; w.resolve(); return false; });
      const h = (this.holds[e.key] || []).shift(); if (h) h.arrive(e);
      const r = h ? await h.done : this.respond(e);
      await route.fulfill({ status: r.status, contentType: 'application/json', body: JSON.stringify(r.body) }).catch(() => {});
    });
  }
  count(key) { return this.reqs.filter((e) => e.key === key).length; }
  waitCount(key, n) { return this.count(key) >= n ? Promise.resolve() : withLimit(new Promise((resolve) => this.waiters.push({ key, n, resolve })), `요청 ${key} 이 ${n}번 오지 않았습니다(지금 ${this.count(key)}번)`); }
  /** 다음 그 요청을 붙든다 — { arrived, reply(status, body) }. */
  hold(key) { const h = {}; h.arrived = withLimit(new Promise((r) => { h.arrive = r; }), `붙든 요청 ${key} 이 오지 않았습니다`); h.done = new Promise((r) => { h.reply = (status, body) => r({ status, body }); }); (this.holds[key] ||= []).push(h); return h; }
}

// ── 화면 도우미 ──────────────────────────────────────────────────────────────────────────────────────────────
async function open(browser, api, { w = 1440, hash = VMS } = {}) {
  const ctx = await browser.newContext({ viewport: { width: w, height: w < 481 ? 860 : 1000 }, deviceScaleFactor: 1, serviceWorkers: 'block' });
  const page = await ctx.newPage(); const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console: ${m.text().slice(0, 160)}`); });
  await api.install(page); await page.goto(`${BASE}/${hash}`); await ready(page, hash);
  return { ctx, page, errors };
}
const ready = async (page, hash) => { await shown(page.getByText(hash === LIST ? '수동 지정에는 기한이 없습니다' : '설정값이 실제 OS 와 다른 종류면').first(), `${hash} 화면이 뜨지 않았습니다`, 60_000); };
async function shown(loc, msg, timeout = WAIT_MS) { try { await loc.waitFor({ state: 'visible', timeout }); } catch { throw new Fail(msg); } }
async function gone(loc, msg) { try { await loc.waitFor({ state: 'hidden', timeout: WAIT_MS }); } catch { throw new Fail(msg); } }
/** 조건이 참이 될 때까지 다시 묻는다(실제 시간 상한 WAIT_MS). */
async function until(fn, msg) { const end = Date.now() + WAIT_MS; for (;;) { if (await fn()) return; if (Date.now() > end) throw new Fail(typeof msg === 'function' ? msg() : msg); await new Promise((r) => setTimeout(r, 40)); } }
const go = async (page, hash) => { await page.evaluate((h) => { location.hash = h; }, hash); await ready(page, hash); };
const btn = (page, name) => page.getByRole('button', { name, exact: true }).first();
const openBtn = (page, w) => btn(page, w < 481 ? '성격 지정' : '선택한 VM 성격 지정');
const box = (page, name) => page.locator('table tbody tr', { hasText: name }).first().locator('input[type=checkbox]');
const VMN = (i) => `KR-SEOUL-APP-PROD-${String(i).padStart(3, '0')}`; const LBN = (i) => `KR-SEOUL-LB-PROD-${String(i).padStart(3, '0')}`;
const panel = (page) => page.locator('[role=radiogroup][aria-label="성격"]').first();
const saveBtn = (page) => page.getByRole('button', { name: /^(\d+대를 (어플라이언스로|일반 VM 으로) 지정|\d+대 되돌리기|저장하는 중…)$/ }).first();
/** 페이지 가로 넘침 · 보이는 표의 넘침(표를 감싼 스크롤 상자). */
const measure = (page) => page.evaluate(() => ({ page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  tables: [...document.querySelectorAll('table')].filter((t) => t.offsetParent).map((t) => ({ head: (t.querySelector('thead th:nth-child(2)')?.textContent || '').trim(), over: t.parentElement.scrollWidth - t.parentElement.clientWidth, seat: t.parentElement.clientWidth })) }));
/** 낱말 **가운데**에서 줄이 갈린 단추 · 배지('어플라이언' ⏎ '스' · '…지' ⏎ '정') — 띄어쓰기에서 두 줄이 되는 긴 배지는 정상이다. 글자마다 줄 위치를 재어 앞뒤가 모두 글자인데 줄이 바뀐 곳을 찾는다. */
const brokenLines = (page) => page.evaluate(() => [...document.querySelectorAll('button, .badge')].filter((e) => e.offsetParent && !e.closest('aside, nav, header, .sidebar, .topbar')).filter((e) => {
  const tw = document.createTreeWalker(e, NodeFilter.SHOW_TEXT); const g = document.createRange();
  for (let x = tw.nextNode(); x; x = tw.nextNode()) {
    let prev = null;
    for (let i = 0; i < x.data.length; i += 1) {
      if (/\s/.test(x.data[i])) { prev = null; continue; }
      g.setStart(x, i); g.setEnd(x, i + 1); const r = g.getBoundingClientRect(); if (!r.width) continue;
      if (prev != null && r.top - prev > r.height / 2) return true;
      prev = r.top;
    }
  }
  return false;
}).map((e) => e.textContent.trim().slice(0, 40)));
/** 요소가 고정 머리줄 아래 · 상태바 위(보이는 자리)에 다 들어 있는가. */
const seat = (loc) => loc.evaluate((el) => { const r = el.getBoundingClientRect(); const v = (k, d) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(k)) || d;
  return { top: Math.round(r.top), bottom: Math.round(r.bottom), min: v('--topbar-h', 56), max: innerHeight - v('--statusbar-h', 34), left: r.left, right: r.right, vw: document.documentElement.clientWidth }; });
const inSeat = (s) => s.top >= s.min - 1 && s.bottom <= s.max + 1 && s.left >= -1 && s.right <= s.vw + 1;
/** 고르고 지정 칸을 열어 사유까지 적는다. */
async function fill(page, w, picks, reason = 'ISO 로 설치한 보안 장비') {
  for (const i of picks) await box(page, VMN(i)).check();
  await openBtn(page, w).click(); await shown(panel(page), '지정 칸이 열리지 않았습니다'); await page.getByLabel('사유').fill(reason);
}

// ── 시험 ─────────────────────────────────────────────────────────────────────────────────────────────────────
const TESTS = []; const test = (name, opt, fn) => TESTS.push({ name, opt, fn });
for (const [what, extra] of [['현실 모양', false], ['극단값', true]]) {
  test(`1440 표 폭 — VM 목록 · 지정 목록이 넘치지 않는다(${what})`, { setup: (api) => { if (!extra) return; api.vms = () => vmBody([...VM_EXTREME, ...VM_ROWS]); api.list = () => listBody([...LIST_EXTREME, ...LIST_ROWS]); } }, async ({ page }) => {
    for (const h of [VMS, LIST]) {
      await go(page, h); const m = await measure(page); const t = m.tables.find((x) => x.head.startsWith('VM'));
      must(t, `${h}: 목록 표가 없습니다(${JSON.stringify(m.tables)})`); must(t.over <= 0, `${h}: 표가 ${t.over}px 넘칩니다(자리 ${t.seat}px) — 끝 칸이 가로 스크롤 뒤로 숨습니다`); must(m.page <= 0, `${h}: 페이지가 가로로 ${m.page}px 넘칩니다`);
      const bad = await brokenLines(page); must(!bad.length, `${h}: 낱말 가운데서 갈린 단추 · 배지: ${bad.join(' | ')}`);
    }
  });
  test(`400 폭 — 페이지는 넘치지 않고 단추 · 배지 글이 낱말 가운데서 갈리지 않는다(${what})`, { w: 400, setup: (api) => { if (!extra) return; api.vms = () => vmBody([...VM_EXTREME, ...VM_ROWS]); api.list = () => listBody([...LIST_EXTREME, ...LIST_ROWS]); } }, async ({ page, w }) => {
    await fill(page, w, [1, 2], extra ? '가'.repeat(200) : undefined); await shown(page.getByText(/지원 상태 경고에서 2대가 빠집니다/).first(), '미리 보기 글이 없습니다');
    for (const h of [VMS, LIST]) {
      await go(page, h); const m = await measure(page); must(m.page <= 0, `${h}: 페이지가 가로로 ${m.page}px 넘칩니다`);
      const bad = await brokenLines(page); must(!bad.length, `${h}: 낱말 가운데서 갈린 단추 · 배지: ${bad.join(' | ')}`);
      if (h === LIST) { await box(page, LBN(1)).check(); await btn(page, '고른 것 자동 판정으로 되돌리기').click(); await shown(page.getByText(/고른 1건의 수동 지정을 지우고/), '되돌리기 확인 줄이 없습니다'); const m2 = await measure(page); must(m2.page <= 0, `확인 줄: 페이지가 ${m2.page}px 넘칩니다`); }
    }
  });
}
for (const w of [1440, 400]) {
  test(`${w} 저장 거절 — 사유가 누른 단추 아래 · 화면 안에 보이고 칸과 적은 글이 남는다`, { w, setup: (api) => { api.put = () => ({ status: 400, body: { ok: false, reason: 'VM 고유 ID 를 읽지 못한 VM 1대는 지정할 수 없습니다 — 아무것도 바꾸지 않았습니다.', code: 'x' } }); } }, async ({ page, api }) => {
    await fill(page, w, [1, 2]); await saveBtn(page).scrollIntoViewIfNeeded(); await saveBtn(page).click(); await api.waitCount('PUT /nature', 1);
    const al = page.getByRole('alert').filter({ hasText: '지정할 수 없습니다' }).first(); await shown(al, '거절 사유가 보이지 않습니다');
    await until(async () => inSeat(await seat(al)), '거절 사유가 화면 밖(또는 고정 머리줄 · 상태바 뒤)에 있습니다');
    const a = await seat(al); const b = await seat(saveBtn(page)); must(a.top >= b.bottom - 1 && a.top - b.bottom < 40, `거절 사유가 저장 단추 바로 아래가 아닙니다(단추 끝 ${b.bottom} · 알림 ${a.top})`);
    must(await panel(page).isVisible() && await page.getByLabel('사유').inputValue() === 'ISO 로 설치한 보안 장비', '거절 뒤 지정 칸이나 적은 사유가 사라졌습니다');
  });
  test(`${w} 단추 줄 — 한 줄의 칩 · 단추가 가운데 선에 맞고 고른 칩도 같은 높이다(지정 칸 · 되돌리기 확인 줄도)`, { w }, async ({ page }) => {
    await fill(page, w, [1]);
    for (const h of [VMS, LIST]) {
      if (h === LIST) { await go(page, h); await box(page, LBN(1)).check(); await btn(page, '고른 것 자동 판정으로 되돌리기').click(); await shown(btn(page, '1건 되돌리기'), '되돌리기 확인 줄이 없습니다'); }
      // 단추마다 가장 가까운 '단추가 둘 이상 든 flex 줄' 로 묶는다(표가 든 화면 안만 — 포탈 틀의 단추는 보지 않는다)
      const rows = await page.evaluate(() => {
        const seat = document.querySelector('.flex.gap.wrap [aria-pressed]').closest('.flex.gap.wrap').parentElement; const g = new Map();
        for (const x of seat.querySelectorAll('button')) {
          if (!x.offsetParent) continue;
          let p = x.parentElement; while (p !== seat && !(/flex/.test(getComputedStyle(p).display) && p.querySelectorAll('button').length > 1)) p = p.parentElement;
          if (p === seat) continue;
          const q = x.getBoundingClientRect(); if (!g.has(p)) g.set(p, []); g.get(p).push({ t: x.textContent.trim().slice(0, 16), mid: q.top + q.height / 2, h: q.height, chip: x.hasAttribute('aria-pressed') });
        }
        return [...g.values()];
      });
      const all = rows.flat(); must(all.filter((x) => x.chip).length >= 4, `${h}: 칩이 없습니다`);
      for (const t of h === LIST ? ['취소', '1건 되돌리기'] : ['취소', '1대를 어플라이언스로 지정'.slice(0, 16)]) must(all.some((x) => x.t === t), `${h}: '${t}' 단추를 재지 못했습니다`);
      for (const r of rows) for (const x of r) for (const y of r) {
        const d = Math.abs(x.mid - y.mid); must(!(d > 0.6 && d < 12), `${h}: '${x.t}' 와 '${y.t}' 의 가운데 선이 ${d.toFixed(1)}px 어긋났습니다`);
        must(!x.chip || !y.chip || Math.abs(x.h - y.h) < 0.6, `${h}: 칩 '${x.t}'(${x.h}px) 와 '${y.t}'(${y.h}px) 의 높이가 다릅니다 — 누를 때마다 줄이 밀립니다`);
      }
    }
  });
}
test('저장하는 중 — 두 화면의 고르기 · 단추가 잠기고 보기를 오가도 풀리지 않는다 · 끝나면 두 목록을 다시 받는다', {}, async ({ page, api, w }) => {
  await fill(page, w, [1, 2]); const put = api.hold('PUT /nature'); await saveBtn(page).click(); await put.arrived;
  await until(async () => await box(page, VMN(3)).isDisabled() && await saveBtn(page).isDisabled(), '저장하는 중인데 체크박스 · 저장 단추가 열려 있습니다');
  await go(page, LIST); await until(async () => await box(page, LBN(1)).isDisabled(), '지정 목록의 고르기가 열려 있습니다(다른 화면에서 저장하는 중)');
  await shown(page.getByText('성격 지정을 저장하는 중입니다').first(), '지정 목록에 잠근 까닭이 없습니다');
  await go(page, VMS); await until(async () => await box(page, VMN(3)).isDisabled(), '보기를 오가자 잠금이 풀렸습니다');
  must(api.count('PUT /nature') === 1, `저장을 ${api.count('PUT /nature')}번 보냈습니다`);
  const v0 = api.count('GET /actual-vms'); put.reply(200, { ok: true, changed: 2, items: [] });
  await shown(page.getByRole('status').filter({ hasText: '2대를 어플라이언스로 지정했습니다' }).first(), '저장 결과가 보이지 않습니다'); await api.waitCount('GET /actual-vms', v0 + 1);
  await until(async () => await box(page, VMN(3)).isEnabled(), '저장이 끝났는데 고르기가 잠겨 있습니다');
  const l0 = api.count('GET /nature'); await go(page, LIST); await api.waitCount('GET /nature', l0 + 1);
});
test('칸을 연 채 고르기 — 줄을 더하고 빼도 적던 글이 남고 · 단추를 다시 누르면 고른 성격으로 초점 · 모두 빼면 닫힌다', {}, async ({ page, w }) => {
  await fill(page, w, [1]); await box(page, VMN(2)).check(); await shown(page.getByText('선택한 VM 2대의 성격 지정'), '칸을 연 채 고른 줄이 칸에 더해지지 않았습니다');
  await box(page, VMN(1)).uncheck(); await shown(page.getByText('선택한 VM 1대의 성격 지정'), '칸을 연 채 뺀 줄이 칸에 남았습니다');
  must(await page.getByLabel('사유').inputValue() === 'ISO 로 설치한 보안 장비', '줄을 바꾸자 적던 사유가 사라졌습니다');
  await openBtn(page, w).click(); await until(() => page.evaluate(() => document.activeElement?.getAttribute('name') === 'vm-nature' && document.activeElement.value === 'appliance'), '단추를 다시 눌러도 고른 성격으로 초점이 가지 않습니다');
  await box(page, VMN(2)).uncheck(); await gone(panel(page), '고른 줄이 없는데 지정 칸이 남았습니다'); must(await box(page, VMN(1)).isEnabled(), '칸이 닫혔는데 체크박스가 잠겨 있습니다');
});
test('판이 바뀜(409) — 고른 VM 이 새 목록에 없으면 칸이 닫히고 고르기가 풀린다 · 까닭은 화면에 남는다', {}, async ({ page, api, w }) => {
  await fill(page, w, [1]); api.vms = () => vmBody(VM_ROWS.filter((r) => r.name !== VMN(1))); api.put = () => ({ status: 409, body: { ok: false, code: 'nature-changed', reason: '그 사이 다른 사람이 1대의 지정을 바꿨습니다' } });
  await saveBtn(page).click(); await gone(panel(page), '고른 VM 이 없어졌는데 지정 칸이 남았습니다');
  await shown(page.getByRole('alert').filter({ hasText: '그 사이 다른 사람이 지정을 바꿨습니다' }).first(), '바꾸지 못한 까닭이 사라졌습니다');
  await until(async () => await box(page, VMN(2)).isEnabled(), '모든 체크박스가 잠긴 채 남았습니다'); must(await openBtn(page, w).isDisabled(), '고른 것이 없는데 지정 단추가 열려 있습니다');
});
test('저장이 막힌 파일 — 단추를 잠그고 까닭을 말하며 ‘목록 다시 받기’ 로 풀린다', { setup: (api) => { api.vms = () => vmBody(VM_ROWS, { natureDropped: 2 }); api.list = () => listBody(LIST_ROWS, { dropped: 2 }); } }, async ({ page, api, w }) => {
  await fill(page, w, [1]); must(await saveBtn(page).isDisabled(), '서버가 모든 저장을 거절하는데 저장 단추가 열려 있습니다'); await shown(page.getByText('지정 파일에 고칠 항목이 있어 지금은 저장할 수 없습니다').first(), '저장할 수 없는 까닭이 없습니다');
  await go(page, LIST); await box(page, LBN(1)).check(); must(await btn(page, '고른 것 다시 확인함').isDisabled(), '지정 목록의 쓰기 단추가 열려 있습니다');
  api.vms = () => vmBody(VM_ROWS); api.list = () => listBody(LIST_ROWS); await btn(page, '목록 다시 받기').click();
  await until(async () => await btn(page, '고른 것 다시 확인함').isEnabled(), '고친 뒤 목록을 다시 받아도 단추가 잠겨 있습니다'); must(await box(page, LBN(1)).isChecked(), '목록을 다시 받자 고른 줄이 풀렸습니다');
});
test('지정 목록 되돌리기 — 확인을 거쳐 보내고 · 실패하면 확인 줄이 닫히고 까닭이 보인다', { hash: LIST, setup: (api) => { api.put = () => ({ status: 503, body: { ok: false, code: 'natureWriteFailed', reason: '지정 파일을 쓰지 못해 저장하지 않았습니다(아무것도 바뀌지 않았습니다)' } }); } }, async ({ page, api }) => {
  await box(page, LBN(1)).check(); await btn(page, '고른 것 자동 판정으로 되돌리기').click(); must(api.count('PUT /nature') === 0, '확인하기 전에 되돌리기를 보냈습니다'); await btn(page, '1건 되돌리기').click(); await api.waitCount('PUT /nature', 1);
  const e = api.reqs.find((x) => x.key === 'PUT /nature'); must(e.body.nature === 'auto' && e.body.targets.length === 1 && e.body.targets[0].uuid === uuid(1) && e.body.targets[0].expectRev === 1001, `되돌리기 본문이 다릅니다: ${JSON.stringify(e.body)}`);
  await shown(page.getByRole('alert').filter({ hasText: '지정 파일을 쓰지 못해' }).first(), '되돌리지 못한 까닭이 없습니다'); await gone(page.getByText(/고른 1건의 수동 지정을 지우고/), '실패한 뒤에도 확인 줄이 남아 다시 묻는 것처럼 보입니다');
});

// 빌드가 소스보다 오래되면 옛 화면을 잰다 — 멈춘다(realOsTables.cjs 와 같은 까닭)
{
  const root = path.resolve(__dirname, '../..'); const at = (f) => { try { return fs.statSync(path.join(root, f)).mtimeMs; } catch { return 0; } };
  const newest = (d) => fs.readdirSync(d, { withFileTypes: true }).reduce((m, e) => Math.max(m, e.isDirectory() ? newest(path.join(d, e.name)) : /\.test\.jsx?$/.test(e.name) ? 0 : fs.statSync(path.join(d, e.name)).mtimeMs), 0);
  if (!(at('web/dist/index.html') >= Math.max(newest(path.join(root, 'web/src')), at('web/index.html'), at('web/vite.config.js')))) { console.error('[ui-fit] web/dist 가 web 소스보다 오래됐습니다 — (cd web && npx vite build) 뒤에 다시 하세요.'); process.exit(2); }
}
(async () => {
  const run = TESTS.filter((t) => !ONLY || t.name.startsWith(ONLY)); if (!run.length) { console.error(`[ui-fit] '${ONLY}' 로 시작하는 시험이 없습니다`); process.exit(2); }
  const browser = await chromium.launch({ ...(CHROMIUM ? { executablePath: CHROMIUM } : {}), args: ['--no-sandbox'], ignoreDefaultArgs: ['--hide-scrollbars'] });
  let failed = 0;
  for (const [i, t] of run.entries()) {
    const api = new FakeApi(); const w = t.opt.w || 1440; let o = null; const s = Date.now();
    try {
      if (t.opt.setup) t.opt.setup(api);
      o = await open(browser, api, { w, hash: t.opt.hash || VMS }); await t.fn({ page: o.page, api, w });
      must(!o.errors.length, `화면 오류 ${o.errors.length}건: ${o.errors[0]}`); console.log(`통과  ${t.name} (${Date.now() - s}ms)`);
    } catch (e) {
      failed += 1; console.log(`실패  ${t.name} — ${e instanceof Fail ? e.message : `시험 스크립트 오류: ${String(e?.message || e).slice(0, 400)}`}${o?.errors.length ? ` · 화면 오류: ${o.errors[0]}` : ''}`);
      if (SHOTS && o) await o.page.screenshot({ path: path.join(SHOTS, `os-nature-${i + 1}.png`) }).catch(() => {});
    }
    if (o) await o.ctx.close();
  }
  await browser.close(); console.log(`[ui-fit] VM 성격 지정 화면 — ${run.length - failed}/${run.length} 통과`); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('[ui-fit] 실행 실패:', e); process.exit(2); });

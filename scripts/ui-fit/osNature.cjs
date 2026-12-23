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
  vm(5, { nature: 'appliance', status: 'vendor', generalStatus: 'ended', end: null, product: { vendor: null, name: 'Acme Gate Virtual Appliance', version: null, manual: true }, ...manual('appliance', 5) }),
  vm(6, { nature: 'general', ...manual('general', 6) }),
  vm(7, { nature: 'appliance', status: 'vendor', end: null, product: { vendor: 'VMware, Inc.', name: 'VMware vCenter Server Appliance', version: '8.0.3.00300' } }),
  vm(8, { os: null, kind: null, version: null, kernel: null, status: null, end: null, reason: 'toolsOff', configOs: 'Ubuntu Linux (64-bit)', source: null, observedAt: null }),
  vm(9, { nature: 'system', configOs: 'Other 5.x Linux (64-bit)' }), vm(10, { uuid: undefined, noKey: true, manualUnused: 'appliance' }), vm(11, { ro: true }),
  vm(12, { source: 'stored', observedAt: T0 - 40 * DAY, liveUnsure: true, productUnread: true }), vm(15, { os: 'Ubuntu', kind: 'ubuntu', version: '22.04 LTS', kernel: '5.15.0-91-lowlatency', status: 'supported', end: '2027-04-30' }), vm(16, { source: 'guest', observedAt: Date.UTC(2026, 11, 8, 3) }),
  vm(17, { os: 'SUSE Linux Enterprise Server', kind: 'sles', version: '15.6', kernel: '6.4.0-150600.23.25-default', status: 'notLatestMinor', end: null, configOs: 'SUSE Linux Enterprise 15 (64-bit)' }), vm(18, { os: 'Ubuntu', kind: 'ubuntu', version: '24.04 LTS', kernel: '6.8.0-31-lowlatency', status: 'supported', end: '2029-05-31' }),
  vm(19, { os: 'openEuler', kind: 'openeuler', version: '22.03', kernel: '5.10.0-60.18.0.50.oe2203.loongarch64', status: null, end: null }), ...Array.from({ length: 12 }, (_, k) => vm(20 + k)),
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
/** 시안 real-os-nature ① ② 의 줄 그대로 — 이 값이면 1440px 에서 시안처럼 놓여야 한다(긴 실제 값에서는 접히는 것이 정상이라 따로 본다). */
const S = { powerState: 'POWERED_ON', kernel: '3.10.0-1160.el7', os: 'CentOS', version: '7', vcenterName: 'AZ', source: 'live', observedAt: null };
const DESIGN_VM = [
  vm(1, { ...S, name: 'sec-proxy-01' }), vm(2, { ...S, name: 'nac-mgr-01', os: 'Rocky Linux', kind: 'rocky', version: '8.5', kernel: '4.18.0-348.el8', status: 'notLatestMinor', end: '2029-05-31', configOs: 'Other 4.x or later Linux (64-bit)', configDiffers: true }),
  vm(3, { ...S, name: 'log-gw-03', vcenterName: 'OC2', nature: 'appliance', status: 'vendor', end: null, product: { name: '[제품 이름]' }, ...manual('appliance', 3, { manualBy: '김운영' }) }),
  vm(4, { ...S, name: 'web-ubuntu-031', vcenterName: 'AZ-IRS', os: 'Ubuntu', kind: 'ubuntu', version: '20.04', kernel: '5.4.0-216-generic', status: 'standardEnded', end: '2025-05-31', configOs: 'Ubuntu Linux (64-bit)', ...manual('general', 4, { manualBy: '김운영', autoProduct: { name: '[제품 이름]' } }) }),
  vm(5, { ...S, name: 'vcsa-oc2', vcenterName: 'OC2', os: 'VMware Photon OS', kind: 'photon', version: '4.0', kernel: '5.10.252-4.ph4', nature: 'appliance', status: 'vendor', end: null, product: { vendor: 'VMware, Inc.', name: 'VMware vCenter Server Appliance', version: '8.0.3' } }),
  vm(6, { ...S, name: 'old-mon-003', vcenterName: 'KR2', powerState: 'POWERED_OFF', source: 'guest', observedAt: Date.UTC(2026, 10, 28, 3), uuid: undefined, noKey: true }),
];
const DESIGN_LIST = [lrow(1, { vmName: 'log-gw-03', vcenterName: 'OC2', by: '김운영', product: '[제품 이름]', reason: 'ISO 로 설치한 로그 수집 장비 — 제조사 패치로만 올림', vm: { ...LIST_ROWS[0].vm, os: 'CentOS', version: '7' } }),
  lrow(2, { vmName: 'web-ubuntu-031', vcenterName: 'AZ-IRS', by: '김운영', nature: 'general', product: null, auto: 'appliance', autoProduct: { vendor: 'Acme', name: '[제품 이름]' }, reason: '이미지 파일(OVA)로 배포한 웹 서버 — OS 는 운영팀이 직접 올림', vm: { ...LIST_ROWS[0].vm, os: 'Ubuntu', kind: 'ubuntu', version: '20.04', status: 'standardEnded', generalStatus: null } })];
const PREVIEW = { ok: true, before: { ended: 9, standardEnded: 1, notLatestMinor: 1, appliance: 436 }, after: { ended: 7, standardEnded: 1, notLatestMinor: 1, appliance: 438 }, out: { ended: 2, standardEnded: 0, notLatestMinor: 0 }, in: { ended: 0, standardEnded: 0, notLatestMinor: 0 }, targets: 2 };

// ── 가짜 API ─────────────────────────────────────────────────────────────────────────────────────────────────
class Fail extends Error {}
const must = (ok, msg) => { if (!ok) throw new Fail(msg); };
function withLimit(p, msg) { let t; const lim = new Promise((_, rej) => { t = setTimeout(() => rej(new Fail(msg)), WAIT_MS); }); return Promise.race([p, lim]).finally(() => clearTimeout(t)); }
class FakeApi {
  constructor() { this.reqs = []; this.waiters = []; this.holds = {}; this.down = () => false; this.vms = () => vmBody(VM_ROWS); this.list = () => listBody(LIST_ROWS); this.put = (e) => ({ status: 200, body: { ok: true, changed: e.body.targets.length, items: [] } }); }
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
      const r = h ? await h.done : this.down(e) ? { status: 502, body: { ok: false } } : this.respond(e);   // down — 그 요청이 앞단에서 실패한다(화면은 세 번까지 다시 부른다)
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
/** 낱말 **가운데**에서 줄이 갈린 단추 · 배지('어플라이언' ⏎ '스' · '…지' ⏎ '정') — 띄어쓰기에서 두 줄이 되는 긴 배지는 정상이다. 글자마다 줄 위치를 재어 앞뒤가 모두 글자인데 줄이 바뀐 곳을 찾는다.
 *  sel · glue — 볼 요소 · 한 낱말로 볼 글자(표 칸은 글자 · 수만: 커널은 구분 글자 뒤에서 갈리는 것이 정상이다). */
const brokenLines = (page, sel = 'button, .badge', glue = '\\S') => page.evaluate(([q, one]) => [...document.querySelectorAll(q)].filter((e) => e.offsetParent && !e.closest('aside, nav, header, .sidebar, .topbar')).filter((e) => {
  const tw = document.createTreeWalker(e, NodeFilter.SHOW_TEXT); const g = document.createRange(); const re = new RegExp(one);
  // 조각(React 의 글 · <wbr>)이 나뉘어도 한 줄 흐름이면 이어서 본다 — 조각마다 새로 보면 <wbr> 에서 갈린 낱말을 놓쳤다(변이 U31 · U32)
  const flow = (x) => { let q = x.parentElement; while (q !== e && getComputedStyle(q).display === 'inline') q = q.parentElement; return q; };
  let prev = null; let at = null;
  for (let x = tw.nextNode(); x; x = tw.nextNode()) {
    const f = flow(x); if (f !== at) { prev = null; at = f; }
    for (let i = 0; i < x.data.length; i += 1) {
      if (!re.test(x.data[i])) { prev = null; continue; }
      g.setStart(x, i); g.setEnd(x, i + 1); const r = g.getBoundingClientRect(); if (!r.width) continue;
      if (prev != null && r.top - prev > r.height / 2) return true;
      prev = r.top;
    }
  }
  return false;
}).map((e) => e.textContent.trim().slice(0, 40)), [sel, glue]);
/** 요소 안의 글을 줄마다 묶어 돌려준다(그려진 그대로 — 글자 크기가 다른 조각도 가운데가 가까우면 한 줄). 화살표(↕)는 뺀다. */
const linesOf = (loc) => loc.evaluate((el) => {
  const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); const g = document.createRange(); const out = [];
  for (let x = tw.nextNode(); x; x = tw.nextNode()) for (let i = 0; i < x.data.length; i += 1) {
    if (/[\s\u2195]/.test(x.data[i]) && !out.length) continue;
    g.setStart(x, i); g.setEnd(x, i + 1); const r = g.getBoundingClientRect(); if (!r.width) continue;
    const mid = r.top + r.height / 2; const last = out[out.length - 1];
    if (last && Math.abs(last.mid - mid) < 6) last.t += x.data[i]; else out.push({ mid, t: x.data[i] });
  }
  return out.map((l) => l.t.replace(/[\s\u2195]+/g, ' ').trim()).filter(Boolean);
});
/** 요소가 고정 머리줄 아래 · 상태바 위(보이는 자리)에 다 들어 있는가. */
const seat = (loc) => loc.evaluate((el) => { const r = el.getBoundingClientRect(); const v = (k, d) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(k)) || d;
  return { top: Math.round(r.top), bottom: Math.round(r.bottom), min: v('--topbar-h', 56), max: innerHeight - v('--statusbar-h', 34), left: r.left, right: r.right, vw: document.documentElement.clientWidth }; });
/** 여러 요소의 자리를 **한 번에** 잰다 — 따로 재면 그 사이 화면이 움직여(미리 보기 글이 다시 옴 등) 어긋난 값끼리 견준다(변이 시험 부하에서 실제로 흔들렸다). */
const rectsOf = async (page, locs) => page.evaluate((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, mid: r.top + r.height / 2 }; }), await Promise.all(locs.map((l) => l.elementHandle())));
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
      // 긴 실제 이름 · 커널이 섞여도 배지와 날짜는 한 줄 · 종류 이름과 커널 낱말은 가운데서 갈리지 않는다(디버깅 4회차)
      if (h === VMS && !extra) {
        const at = (i, col) => linesOf(page.locator('table tbody tr', { hasText: VMN(i) }).first().locator('td').nth(col));
        const [life, name, kern, seen] = [await at(1, 5), await at(3, 3), await at(15, 4), await at(16, 3)];
        must(seen.at(-1) === '게스트 조회 2026-12-08', `마지막 확인 줄이 갈렸습니다(${seen.join(' ⏎ ')})`);
        must(life.join('|') === '지원 종료 2024-06', `배지와 날짜가 한 줄이 아닙니다(${life.join(' ⏎ ')})`);
        must(name.join(' ') === 'Red Hat Enterprise Linux 8.8', `종류 이름이 낱말 가운데서 갈렸습니다(${name.join(' ⏎ ')})`);
        must(kern.some((x) => x.includes('lowlatency')), `커널이 낱말 가운데서 갈렸습니다(${kern.join(' ⏎ ')})`);
        // 갈리는 자리는 칸 폭에 달려 있어 한 폭만 보면 놓친다(변이 U31 · U32 — 낱말 가운데의 줄바꿈 자리 — 가 살아남았다). 표 자리를 최소 폭부터 넓혀 가며 모든 줄의 '실제 OS' · '커널' 칸을 본다
        const cut = new Set();
        for (let px = 930; px <= 1140; px += 15) {
          await page.evaluate((w) => { const t = [...document.querySelectorAll('table')].find((x) => x.offsetParent); t.parentElement.style.maxWidth = `${w}px`; }, px);
          for (const x of await brokenLines(page, 'table tbody td:nth-child(4), table tbody td:nth-child(5)', '[A-Za-z0-9]')) cut.add(`${px}px ${x}`);
        }
        must(!cut.size, `낱말 가운데서 갈린 실제 OS · 커널: ${[...cut].slice(0, 6).join(' | ')}`);
      }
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
    let gap = null; await until(async () => { const [a, b] = await rectsOf(page, [al, saveBtn(page)]); gap = a.top - b.bottom; return gap >= -1 && gap < 40; }, () => `거절 사유가 저장 단추 바로 아래가 아닙니다(단추 끝에서 ${gap?.toFixed(0)}px)`);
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
test('1440 시안의 배치 — 필터와 고르기 단추가 한 줄 · 배지와 날짜 한 줄 · 두 배지 나란히 · 머리글 한 줄 · 고정폭 커널 · 전원 점의 이름(시안 값 그대로)', { setup: (api) => { api.vms = () => vmBody(DESIGN_VM); api.list = () => listBody(DESIGN_LIST); } }, async ({ page, w }) => {
  const cell = (name, col) => page.locator('table tbody tr', { hasText: name }).first().locator('td').nth(col);
  const same = async (loc, want, what) => { const got = await linesOf(loc); must(JSON.stringify(got) === JSON.stringify(want), `${what}: 줄이 ${JSON.stringify(got)} — 시안은 ${JSON.stringify(want)}`); };
  const heads = async (what) => { for (const h of await page.locator('table thead th').all()) { const l = await linesOf(h); must(l.length <= 1, `${what}: 머리글이 두 줄입니다(${l.join(' ⏎ ')})`); } };
  await box(page, 'sec-proxy-01').check();
  const mids = (await rectsOf(page, [page.getByLabel('실제 OS 종류'), page.getByLabel('VM 이름'), btn(page, '선택 풀기'), openBtn(page, w)])).map((r) => r.mid);
  must(Math.max(...mids) - Math.min(...mids) < 3, `필터와 고르기 단추가 한 줄이 아닙니다(가운데 ${mids.map((x) => x.toFixed(0)).join(' · ')})`);
  await heads('VM 목록');
  await same(cell('sec-proxy-01', 5), ['지원 종료 2024-06'], '지원 상태'); await same(cell('nac-mgr-01', 5), ['최신 마이너 아님'], '최신 마이너 아님에는 날짜가 없다');
  await same(cell('web-ubuntu-031', 5), ['표준 지원 종료', '2025-05'], '표준 지원 종료'); await same(cell('web-ubuntu-031', 6), ['Ubuntu Linux (64-bit)'], '설정값');
  await same(cell('old-mon-003', 3), ['CentOS 7', '게스트 조회 2026-11-28'], '실제 OS'); await same(cell('log-gw-03', 7), ['어플라이언스수동 지정', '[제품 이름] · 김운영 · 2026-12-17'], '성격 · 제품');
  await same(cell('old-mon-003', 7), ['일반 VM', 'VM 고유 ID 를 읽지 못해 지정할 수 없음'], '고를 수 없는 이유');
  must(!/VMware, Inc/.test(await cell('vcsa-oc2', 7).innerText()), '제품 글에 제조사가 겹칩니다');
  const dots = await page.locator('table tbody [role=img]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label'))); must(dots.length === 6 && dots.filter((x) => x === '켜짐').length === 5 && dots[5] === '꺼짐', `전원 점의 이름: ${dots.join(' · ')}`);
  const font = (loc) => loc.evaluate((e) => getComputedStyle(e).fontFamily); must(/Mono/.test(await font(cell('sec-proxy-01', 4))), '커널 칸이 고정폭이 아닙니다'); must(/Mono/.test(await font(cell('sec-proxy-01', 3).locator('span').first())), '버전이 고정폭이 아닙니다');
  await go(page, LIST); await heads('지정 목록');
  await same(cell('log-gw-03', 3), ['CentOS 7', '제조사 관리', '지원 종료를 경고에서 뺌'], '지정 목록 실제 OS'); await same(cell('web-ubuntu-031', 3), ['Ubuntu 20.04', '표준 지원 종료', '경고에 포함'], '지정 목록 실제 OS');
  await same(cell('web-ubuntu-031', 1), ['web-ubuntu-031'], '지정 목록 VM'); await same(cell('web-ubuntu-031', 5), ['어플라이언스', '[제품 이름]'], '자동 판정(지금)');
});
test('1280 VM 목록 — 표가 밀리지 않고 두 배지가 나란히(사이드바 열림 · 현실 모양)', { w: 1280 }, async ({ page }) => {
  const m = await measure(page); const t = m.tables.find((x) => x.head.startsWith('VM')); must(t && t.over <= 0 && m.page <= 0, `표가 ${t?.over}px 넘칩니다(자리 ${t?.seat}px)`);
  const l = await linesOf(page.locator('table tbody tr', { hasText: VMN(5) }).first().locator('td').nth(7)); must(l[0] === '어플라이언스수동 지정', `두 배지가 나란하지 않습니다(${l.join(' ⏎ ')})`);
});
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
test('판이 바뀜(409) — 고른 VM 이 새 목록에 없으면 칸이 닫히고 고르기가 풀린다 · 까닭과 빠진 VM 의 이름은 화면에 남는다', {}, async ({ page, api, w }) => {
  await fill(page, w, [1]); api.vms = () => vmBody(VM_ROWS.filter((r) => r.name !== VMN(1))); api.put = () => ({ status: 409, body: { ok: false, code: 'nature-changed', reason: '그 사이 1대의 지정이 바뀌었습니다' } });
  await saveBtn(page).click(); await gone(panel(page), '고른 VM 이 없어졌는데 지정 칸이 남았습니다');
  const al = page.getByRole('alert').filter({ hasText: '그 사이 지정이 바뀌었습니다' }).first(); await shown(al, '바꾸지 못한 까닭이 사라졌습니다');
  let t = ''; await until(async () => { t = await al.innerText(); return t.includes('목록을 다시 받았습니다') && t.includes(`고른 것에서 뺐습니다 — ${VMN(1)}`); }, () => `알림이 목록을 다시 받은 것 · 빠진 VM 을 말하지 않습니다: ${t}`);
  await until(async () => await box(page, VMN(2)).isEnabled(), '모든 체크박스가 잠긴 채 남았습니다'); must(await openBtn(page, w).isDisabled(), '고른 것이 없는데 지정 단추가 열려 있습니다');
});
for (const w of [1440, 400]) {
  test(`${w} VM id 를 다른 VM 이 다시 받음(409) — 고른 것 · 적은 사유가 그 VM 으로 옮겨 가지 않는다 · 빠진 VM 의 이름을 화면 안에서 말한다`, { w, setup: (api) => { api.vms = () => vmBody([VM_EXTREME[0], ...VM_ROWS]); } }, async ({ page, api }) => {
    const OTHER = 'KR-SEOUL-DB-NEW-777'; await box(page, LONG).check(); await fill(page, w, [1, 2]);
    api.vms = () => vmBody(VM_ROWS.map((r) => (r.name === VMN(1) ? { ...r, name: OTHER, uuid: uuid(777) } : r)));   // 긴 이름의 VM 은 지워지고, 001 의 VM id 는 다른 VM 이 받았다
    api.put = () => ({ status: 409, body: { ok: false, code: 'nature-vm-changed', reason: `그 사이 VM 1대가 다른 VM 으로 바뀌었습니다(같은 VM id 를 지금은 다른 VM 이 씁니다 — 지금 그 VM: ${OTHER}) — 아무것도 바꾸지 않았습니다.` } });
    await saveBtn(page).click(); await shown(page.getByText('선택한 VM 1대의 성격 지정'), '새 목록에 없는 VM 이 지정 칸에 남았습니다');
    const al = page.getByRole('alert').filter({ hasText: '다른 VM 으로 바뀌었습니다' }).first(); await shown(al, '바꾸지 못한 까닭이 없습니다');
    const t = await al.innerText(); must(t.includes('목록을 다시 받았습니다') && /2대를 고른 것에서 뺐습니다/.test(t) && t.includes(VMN(1)) && t.includes(LONG), `빠진 VM 을 말하지 않습니다: ${t}`);
    await until(async () => inSeat(await seat(al)), '까닭이 화면 밖(또는 고정 머리줄 · 상태바 뒤)에 있습니다'); const m = await measure(page); must(m.page <= 0, `페이지가 가로로 ${m.page}px 넘칩니다`);
    must(!(await box(page, OTHER).isChecked()), '같은 VM id 를 받은 다른 VM 이 고른 것으로 남았습니다'); must(await page.getByLabel('사유').inputValue() === 'ISO 로 설치한 보안 장비', '적은 사유가 사라졌습니다');
    api.put = () => ({ status: 200, body: { ok: true, changed: 1, items: [] } }); await saveBtn(page).click(); await api.waitCount('PUT /nature', 2);
    const e = api.reqs.filter((x) => x.key === 'PUT /nature').at(-1); must(e.body.targets.length === 1 && e.body.targets[0].uuid === uuid(2), `남은 VM 이 아닌 것을 보냈습니다: ${JSON.stringify(e.body.targets)}`);
  });
  test(`${w} 저장 뒤 목록을 다시 받지 못함 — 받았다고 하지 않고 화면 안에서 말하며 그 단추로 다시 받는다`, { w }, async ({ page, api }) => {
    await fill(page, w, [1]); let cut = true; api.down = (e) => cut && e.key === 'GET /actual-vms'; await saveBtn(page).click();
    const al = page.getByRole('alert').filter({ hasText: '목록은 다시 받지 못했습니다' }).first(); await shown(al, '목록을 다시 받지 못한 것을 말하지 않습니다');
    const t = await al.innerText(); must(t.includes('1대를 어플라이언스로 지정했습니다') && !t.includes('목록을 다시 받았습니다'), `저장 결과와 함께 말하지 않습니다: ${t}`); must(!(await page.getByText('목록을 다시 읽지 못했습니다').count()), '같은 실패를 두 번 말합니다');
    await until(async () => inSeat(await seat(al)), '알림이 화면 밖(또는 고정 머리줄 · 상태바 뒤)에 있습니다');
    cut = false; const n = api.count('GET /actual-vms'); await al.getByRole('button', { name: '목록 다시 받기' }).click(); await api.waitCount('GET /actual-vms', n + 1);
    await gone(page.getByText('목록은 다시 받지 못했습니다').first(), '다시 받았는데 실패한 것으로 남았습니다'); await shown(page.getByRole('status').filter({ hasText: '1대를 어플라이언스로 지정했습니다' }).first(), '저장 결과가 사라졌습니다');
  });
}
const BOOT = () => vmBody([], { initial: true, counts: { all: 0 }, kinds: [], natureTotal: 17 });   // 중앙을 다시 띄운 직후 — 첫 수집이 끝나기 전(server/src/routes/api/toolsInfo.js initial)
for (const w of [1440, 400]) {
  test(`${w} 재시작 직후 — 빈 목록을 0대라 하지 않고 · 수집이 끝난 뒤 그 단추로 다시 받는다`, { w, setup: (api) => { api.vms = BOOT; } }, async ({ page, api }) => {
    await shown(page.getByText('첫 수집 중입니다 — VM 목록이 아직 비어 있을 수 있습니다.').first(), '첫 수집 중이라고 말하지 않습니다'); await shown(page.getByText('첫 수집이 끝난 뒤 목록을 다시 받으면 보입니다.').first(), '빈 표가 까닭을 말하지 않습니다');
    const chips = await page.locator('button[aria-pressed]').allInnerTexts(); must(chips.some((t) => t.trim() === '전체 —') && !chips.some((t) => / 0$/.test(t.trim())), `칩이 0 을 보입니다: ${chips.join(' | ')}`); must(!(await page.getByText('조건에 맞는 VM 이 없습니다').count()), '첫 수집 전인데 VM 이 없다고 합니다');
    const m = await measure(page); must(m.page <= 0, `페이지가 가로로 ${m.page}px 넘칩니다`);
    api.vms = () => vmBody(VM_ROWS); await btn(page, '목록 다시 받기').click(); await shown(box(page, VMN(1)), '다시 받아도 목록이 비어 있습니다'); await gone(page.getByText('첫 수집 중입니다').first(), '목록이 왔는데 첫 수집 안내가 남았습니다');
  });
  test(`${w} 저장하려는 순간 중앙이 다시 떴다 — 칸 · 적은 사유 · 고른 VM 이 남고(보이지 않는 VM 은 이름으로 말한다) · 목록이 돌아오면 그대로 저장된다`, { w }, async ({ page, api }) => {
    await fill(page, w, [1, 2]); const v0 = api.count('GET /actual-vms');
    api.put = () => ({ status: 409, body: { ok: false, code: 'nature-vc-unread', reason: '첫 수집이 아직 끝나지 않아 고른 VM 을 찾을 수 없습니다(수집이 끝난 뒤 다시 시도하세요) — 아무것도 바꾸지 않았습니다.' } });
    await saveBtn(page).click(); const al = page.getByRole('alert').filter({ hasText: '첫 수집이 아직 끝나지 않아' }).first(); await shown(al, '바꾸지 못한 까닭이 없습니다'); await until(async () => inSeat(await seat(al)), '까닭이 화면 밖에 있습니다');
    must(api.count('GET /actual-vms') === v0, '첫 수집 전의 빈 목록을 스스로 다시 받았습니다 — 고른 것을 잃습니다');
    // 같은 때 다른 까닭으로 목록을 다시 받으면(503) 빈 목록이 온다 — 없어진 VM 으로 읽지 않는다
    api.vms = BOOT; api.put = () => ({ status: 503, body: { ok: false, code: 'natureWriteFailed', reason: '지정 파일을 쓰지 못해 저장하지 않았습니다(아무것도 바뀌지 않았습니다)' } }); await saveBtn(page).click(); await api.waitCount('GET /actual-vms', v0 + 1);
    const held = page.getByText(/고른 것 가운데 2대는 지금 목록에 보이지 않습니다/).first(); await shown(held, '보이지 않는 고른 VM 을 말하지 않습니다'); const t = await held.innerText(); must(t.includes(VMN(1)) && t.includes(VMN(2)), `이름이 없습니다: ${t}`);
    must(await page.getByLabel('사유').inputValue() === 'ISO 로 설치한 보안 장비' && await page.getByText('선택한 VM 2대의 성격 지정').isVisible(), '칸 · 적은 사유 · 고른 VM 이 사라졌습니다'); const m = await measure(page); must(m.page <= 0, `페이지가 가로로 ${m.page}px 넘칩니다`);
    api.vms = () => vmBody(VM_ROWS); api.put = () => ({ status: 200, body: { ok: true, changed: 2, items: [] } }); await btn(page, '목록 다시 받기').click(); await gone(held, '목록이 돌아왔는데 안내가 남았습니다');
    must(await box(page, VMN(1)).isChecked() && await box(page, VMN(2)).isChecked(), '돌아온 목록에서 고른 줄이 풀렸습니다'); const p0 = api.count('PUT /nature'); await saveBtn(page).click(); await api.waitCount('PUT /nature', p0 + 1);
    const e = api.reqs.filter((x) => x.key === 'PUT /nature').at(-1); must(e.body.reason === 'ISO 로 설치한 보안 장비' && e.body.targets.map((x) => x.uuid).join() === [uuid(1), uuid(2)].join(), `보낸 것이 다릅니다: ${JSON.stringify(e.body)}`);
  });
  test(`${w} 이미 지정한 VM 을 다시 고치기 — 지금 성격 · 제품 이름 · 사유로 시작하고 · 비우거나 뒤집으면 무엇이 지워지는지 칸에서 말한다`, { w }, async ({ page, api }) => {
    await box(page, VMN(5)).check(); await openBtn(page, w).click(); await shown(panel(page), '지정 칸이 열리지 않았습니다');
    const NAME = 'Acme Gate Virtual Appliance'; const [pn, rs] = [page.getByLabel('제품 이름'), page.getByLabel('사유')]; const why = await rs.inputValue();
    must(await panel(page).locator('input[value=appliance]').isChecked() && await pn.inputValue() === NAME && why.startsWith('제조'), `지금 지정으로 시작하지 않습니다: '${await pn.inputValue()}' · '${why}'`);
    /** 빈칸 글이 칸 안에 다 보이는가(잘리지 않음 · 한 번에 고를 수 있는 500대의 수까지). */
    const fits = async (loc, want) => { const r = await loc.evaluate((x) => { const c = document.createElement('canvas').getContext('2d'); const st = getComputedStyle(x); c.font = st.font; return { v: x.value, p: x.placeholder, w: c.measureText(x.placeholder.replace(/\d+/, '500')).width, room: x.clientWidth - parseFloat(st.paddingLeft) - parseFloat(st.paddingRight) }; });
      must(r.v === '' && r.p === want, `빈칸 글이 '${r.p}' 입니다(값 '${r.v}' · 바라는 글 '${want}')`); must(r.w <= r.room + 0.5, `빈칸 글이 잘립니다(글 ${r.w.toFixed(0)}px · 자리 ${r.room.toFixed(0)}px): ${r.p}`); };
    await pn.fill(''); await fits(pn, '적어 둔 이름 1건 — 비우면 지워집니다'); await panel(page).locator('input[value=general]').check(); await fits(pn, '적어 둔 이름 1건은 지워집니다'); await fits(rs, '적어 둔 사유 1건은 새 사유로 바뀝니다');
    must(await saveBtn(page).isDisabled(), '성격을 뒤집었는데 앞 사유로 저장할 수 있습니다'); await panel(page).locator('input[value=appliance]').check(); await pn.fill(NAME); await rs.fill('담당 부서 이름을 고침'); await saveBtn(page).click(); await api.waitCount('PUT /nature', 1);
    const e = api.reqs.find((x) => x.key === 'PUT /nature'); must(e.body.nature === 'appliance' && e.body.product === NAME && e.body.reason === '담당 부서 이름을 고침' && e.body.targets[0].expectRev === 1005, `보낸 것이 다릅니다: ${JSON.stringify(e.body)}`);
  });
}
test('초점 — 누른 단추가 잠기거나 사라져도 문서 처음으로 떨어지지 않는다(저장 · 취소 · 되돌리기 · 실패한 다시 받기)', {}, async ({ page, api, w }) => {
  let at = ''; const focusOn = (want, msg) => until(async () => { at = await page.evaluate(() => { const a = document.activeElement; return !a || a === document.body ? '문서 처음(BODY)' : a.id || a.textContent.trim().slice(0, 40) || a.getAttribute('aria-label') || a.tagName; }); return at === want; }, () => `${msg}: 초점이 '${at}' 에 있습니다(바라는 곳 '${want}')`);
  const press = async (loc) => { await loc.focus(); await page.keyboard.press('Enter'); };
  await fill(page, w, [1]); const put = api.hold('PUT /nature'); await press(saveBtn(page)); await put.arrived; await focusOn('저장하는 중…', '저장하는 중');
  put.reply(200, { ok: true, changed: 1, items: [] }); await gone(panel(page), '저장했는데 칸이 남았습니다'); await focusOn('guestos-nature-pick', '저장하고 칸이 닫힌 뒤');
  await fill(page, w, [2]); await press(btn(page, '취소')); await focusOn('guestos-nature-pick', '취소로 칸이 닫힌 뒤');
  await go(page, LIST); await box(page, LBN(1)).check(); await press(btn(page, '고른 것 자동 판정으로 되돌리기')); const rv = api.hold('PUT /nature'); await press(btn(page, '1건 되돌리기')); await rv.arrived; await focusOn('되돌리는 중…', '되돌리는 중');
  let cut = true; api.down = (e) => cut && e.key === 'GET /nature'; rv.reply(200, { ok: true, changed: 1, items: [] }); await gone(page.getByText(/고른 1건의 수동 지정을 지우고/), '되돌렸는데 확인 줄이 남았습니다'); await focusOn('guestos-nature-revert', '되돌리고 확인 줄이 닫힌 뒤');
  const again = page.getByRole('alert').getByRole('button', { name: '목록 다시 받기' }).first(); await shown(again, '목록을 다시 받지 못했는데 단추가 없습니다'); cut = false; await press(again); await gone(again, '다시 받았는데 단추가 남았습니다'); await focusOn('guestos-nature-revert', '다시 받아 단추가 사라진 뒤');
});
test('지정 목록에서 칩의 수를 받지 못함 — 칩은 그대로 있고(수 없이) 까닭과 단추를 보이며 다시 받으면 수가 온다', { hash: LIST, setup: (api) => { api.cut = true; api.down = (e) => api.cut && e.key === 'GET /actual-vms'; } }, async ({ page, api }) => {
  await shown(page.getByText('위 칩의 수를 받지 못했습니다').first(), '칩의 수를 받지 못한 것을 말하지 않습니다'); const chip = page.locator('button[aria-pressed=true]').first(); let t = (await chip.innerText()).trim(); must(t === '수동 지정 —', `칩: '${t}'`);
  api.cut = false; await btn(page, '목록 다시 받기').click(); await until(async () => { t = (await chip.innerText()).trim(); return t === '수동 지정 17'; }, () => `다시 받아도 칩이 '${t}' 입니다`); await gone(page.getByText('위 칩의 수를').first(), '수가 왔는데 까닭이 남았습니다');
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

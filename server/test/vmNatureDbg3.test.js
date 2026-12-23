import './_isolateConfig.js';   // 첫 import — 이 시험은 설정 폴더에 지정 파일 · DB 를 쓴다
/**
 * vmNatureDbg3.test.js — 실제 OS · VM 성격 수동 지정, 디버깅 3회차(2026-12-23) 확정 결함 고정. 앞 회차는 vmNature380.test.js, VM id 재사용(게스트 조회 저장소)은 osGuestVmReuse.test.js.
 *   P 제품 정보를 읽지 못함 ≠ 없음 — 자동 판정 근거 하나(autoProductOf) · 기록기가 저장된 제품 정보를 지우지 않음 · 세 집계 · 지정 상태
 *   B Summary 배너의 칸(natureReview.effect) — 합 = 지정 수 · '뺀 수 − 넣은 수' 가 실제 경고 수 차이와 같다(무작위) · 까닭마다 한 칸
 *   O '지정한 뒤 OS 가 바뀜' — 지정할 때 본 OS 와 견줌(확인 출처 전환 · 늦게 들어온 관측 · 새 DB · 되돌린 VM · 지정 무렵) · 오래된 화면(expectOs)
 *   L '마지막으로 본 날' — VM 수량 이력의 명단
 *   F 지정 파일 · 저장 — 옮기지 못한 손상 · 손상 뒤 새 지정 · 글 정리 고정점 · 범위 계정의 판 · 상한 · 묶어 읽기 실패 · 겹친 줄 · 판 회복 · 감사 이름 · 세대 열쇠 · 미리 보기
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';

const DIR = process.env.CONFIG_DIR;
Object.assign(process.env, { DB_DIR: DIR, AUTH_ENABLED: 'true', DATA_SOURCE: 'mock', API_RATE_DISABLED: 'true' });
delete process.env.CENTRAL_URL;

const H = 3_600_000; const DAY = 24 * H;
const NOW = Math.floor(Date.now() / H) * H;   // 정시 경계(docs/rules/common.md)
fs.writeFileSync(path.join(DIR, 'vcenters.json'), JSON.stringify({ vcenters: ['vc-1', 'vc-2', 'vc-3'].map((id) => ({ id, name: id, host: '127.0.0.1' })) }));

const express = (await import('express')).default;
const { store } = await import('../src/store.js');
const { normalizeGos } = await import('../src/inventory/guestDetail.js');
const { decideNature, natureKey, autoProductOf, VAPP_UNREAD } = await import('../src/inventory/vmNature.js');
const NM = await import('../src/inventory/natureManual.js');
const { buildOsActual, buildOsActualVms, WARN_STATUS } = await import('../src/inventory/osActual.js');
const { buildOsProbe } = await import('../src/inventory/osProbe.js');
const { NATURE_BUCKETS, osChangeOf, natureStateOf, shownOsDiffers, labelText } = await import('../src/inventory/natureView.js');
const { osDb, FILE: OS_DB_FILE, _resetOsDb } = await import('../src/inventory/osDb.js');
const REC = await import('../src/inventory/osRecorder.js');
const OSS = await import('../src/inventory/osStore.js');
const VT = await import('../src/vmtrack/db.js');
const { listAudit } = await import('../src/audit.js');
const { cleanLine } = await import('../src/util/visibleText.js');
const WEB_VT = await import('../../web/src/visibleText.js');   // 웹 한 벌(번들 경계)
const JFR = await import('../src/util/jsonFileRead.js');
const { scopedOsProbe } = await import('../src/routes/admin/opsSettings.js');

const D = (distroName, distroVersion, prettyName) => ({ familyName: 'Linux', distroName, distroVersion, prettyName, architecture: 'X86', bitness: '64' });
const C7 = D('CentOS Linux', '7', 'CentOS Linux 7 (Core)');
const U20 = D('Ubuntu', '20.04', 'Ubuntu 20.04.6 LTS');
const U24 = D('Ubuntu', '24.04', 'Ubuntu 24.04.1 LTS');
const R810 = D('Rocky Linux', '8.10', 'Rocky Linux 8.10 (Green Obsidian)');
const R94 = D('Rocky Linux', '9.4', 'Rocky Linux 9.4 (Blue Onyx)');
const PROD = { name: 'Fancy Proxy', vendor: 'Acme', version: '3.1' };
/** Tools 보고 하나 — at 관측 시각 · vapp 제품 정보 · unread 제품 정보 읽기 거부. */
const gosAt = (d, at, { vapp = null, unread = false } = {}) => ({ ...normalizeGos({ at, asked: true, parse: 'ok', detailed: d, vapp }), ...(unread ? { vappUnreadable: true } : {}) });
const uuidOf = (id) => `uu-${id.replace(/[^a-z0-9]/gi, '')}`;
const vm = (id, name, d, more = {}) => {
  const { at = NOW - H, vapp = null, unread = false, ...rest } = more;
  return { id, vcenterId: id.split(':')[0], name, instanceUuid: uuidOf(id), powerState: 'POWERED_ON', template: false, guestOS: 'Other Linux (64-bit)', cpuCount: 2, memMB: 4096, storageGB: 40,
    toolsStatus: 'RUNNING', toolsVersion: 12352, toolsRunningStatus: 'guestToolsRunning', ...(d ? { gos: gosAt(d, at, { vapp, unread }) } : {}), ...rest };
};
/** Tools 11 — 자세한 OS 보고가 없는 VM(게스트 조회가 필요하다). */
const oldTools = (id, name) => ({ ...vm(id, name, null), toolsVersion: 11270, gos: { at: NOW - H, detailed: null, parse: null } });

let snapSeq = 0;
const SNAP = (vms, more = {}) => ({
  generatedAt: new Date(NOW + (snapSeq += 1)).toISOString(), source: 'mock',
  vcenters: [{ id: 'vc-1', name: 'Seoul', status: 'connected' }, { id: 'vc-2', name: 'Warsaw', status: 'connected' }, { id: 'vc-3', name: 'Rest', status: 'connected', collectMethod: 'rest' }],
  hosts: [{ id: 'h1', vcenterId: 'vc-1', name: 'esx1' }, { id: 'h2', vcenterId: 'vc-2', name: 'esx2' }], datastores: [], alarms: [], networks: [], vms, ...more,
});
const USERS = {
  fadm: { username: 'fadm', role: 'admin' },
  sadm: { username: 'sadm', role: 'admin', scope: { vcenters: ['vc-1'] } },
};
const { api } = await import('../src/routes/api.js');
const app = express();
app.use(express.json());
app.use((req, _res, next) => { if (req.headers['x-u']) req.user = USERS[req.headers['x-u']] || null; next(); });
app.use('/api', api);
const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
test.after(() => { srv.close(); });

function send(user, method, url, body) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const req = http.request({ host: '127.0.0.1', port: srv.address().port, path: url, method, headers: { 'x-u': user, ...(data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {}) } }, (res) => {
      let t = ''; res.setEncoding('utf8'); res.on('data', (c) => { t += c; });
      res.on('end', () => { let j = null; try { j = JSON.parse(t); } catch { /* */ } resolve({ status: res.statusCode, body: j }); });
    });
    req.setTimeout(20_000, () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    if (data) req.write(data); req.end();
  });
}
const URL = '/api/tools/guest-os/nature';
const SUM = '/api/summary/os-actual';
const VMS = '/api/tools/guest-os/actual-vms';
const FILE = path.join(DIR, NM.NATURE_FILE_NAME);
const BASE = path.basename(FILE);
const sibs = () => fs.readdirSync(DIR).filter((n) => n.startsWith(`${BASE}.corrupt`));
const wipeOsDb = () => { _resetOsDb(); for (const f of [OS_DB_FILE(), `${OS_DB_FILE()}-wal`, `${OS_DB_FILE()}-shm`]) fs.rmSync(f, { recursive: true, force: true }); };
function reset(vms = []) {
  fs.rmSync(FILE, { recursive: true, force: true }); for (const n of sibs()) fs.rmSync(path.join(DIR, n), { recursive: true });
  NM._resetNaturesForTest(); OSS._resetOsStore(); REC._resetOsRecorder(); wipeOsDb(); fs.rmSync(path.join(DIR, 'os-inventory.json'), { force: true });
  store.snapshot = SNAP(vms);
}
const revOf = (vc, uuid) => { const e = NM.natureLookup().map.get(natureKey(vc, uuid)); return e ? NM.natureRev(e) : null; };
const entryOf = (vc, uuid) => NM.natureLookup().map.get(natureKey(vc, uuid));
const T = (v, more = {}) => ({ vcenterId: v.vcenterId, vmId: v.id, expectRev: revOf(v.vcenterId, v.instanceUuid), ...more });
const put = (nature, vms, more = {}, user = 'fadm') => send(user, 'PUT', URL, { nature, reason: 'r', targets: vms.map((v) => T(v)), ...more });
const rowsOf = async (user = 'fadm') => { const r = await send(user, 'GET', URL); assert.equal(r.status, 200); return new Map(r.body.rows.map((x) => [x.uuid, x])); };
const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
/** 칸 가운데 0 이 아닌 것. */
const some = (o) => Object.fromEntries(Object.entries(o).filter(([, n]) => n));
/** 결정적 난수(mulberry32) — 무작위 시험이 돌 때마다 같은 입력. */
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// ── P 제품 정보를 읽지 못함 ≠ 없음 ─────────────────────────────────────────────

test('P1 자동 판정 근거 하나 — 지금 읽은 것 → 저장된 것 → 모름(undefined). 읽었고 없음은 저장된 제품을 쓰지 않는다', () => {
  const row = { vapp_name: 'Old Proxy', vapp_vendor: 'Acme', vapp_version: '1' };
  const stored = { name: 'Old Proxy', vendor: 'Acme', version: '1' };
  let asked = 0; const of = (r) => () => { asked += 1; return r; };
  assert.deepEqual(autoProductOf({ vapp: PROD }, of(row)), PROD);
  assert.equal(autoProductOf({ vapp: null }, of(row)), null, '지금 읽었고 없다 — 저장된 옛 제품으로 어플라이언스라 하지 않는다');
  assert.equal(asked, 0, '지금 읽었으면 저장소를 묻지 않는다');
  assert.deepEqual(autoProductOf({ vapp: null, vappUnreadable: true }, of(row)), stored, '읽기 거부 — 마지막으로 읽은 것');
  assert.deepEqual(autoProductOf(null, of(row)), stored, '수집 전 · REST — 마지막으로 읽은 것');
  const none = { vapp_name: null, vapp_vendor: null, vapp_version: null };
  assert.equal(autoProductOf(null, of(none)), null, '저장된 없음(NULL)');
  for (const [g, r] of [[null, of({ ...none, vapp_name: VAPP_UNREAD })], [null, of(null)], [null, null], [{ vappUnreadable: true }, null], [{ vappUnreadable: true }, of(undefined)]]) assert.equal(autoProductOf(g, r), undefined, '모름은 없음이 아니다');
  // 판정 — 자동 판정을 모르면 '같다' 고 하지 않는다 · 지금 판정을 바꾸는가는 '지정이 없으면 일반 VM 으로 셈' 과 견준다
  const g = decideNature(undefined, { nature: 'general' }); const a = decideNature(undefined, { nature: 'appliance' });
  assert.deepEqual([g.auto, g.same, g.changes, g.appliance], [null, false, false, false]);
  assert.deepEqual([a.auto, a.same, a.changes, a.appliance], [null, false, true, true]);
  assert.deepEqual([decideNature(null, { nature: 'general' }).same, decideNature(null, { nature: 'general' }).changes], [true, false]);
  assert.deepEqual([decideNature(PROD, { nature: 'general' }).same, decideNature(PROD, { nature: 'general' }).changes], [false, true]);
  assert.deepEqual([decideNature(undefined, null).auto, decideNature(undefined, null).changes], [null, false]);
});

test('P2 기록기 — 제품 정보 읽기가 거부된 관측은 저장된 제품 정보를 지우지 않는다 · 처음부터 거부면 \'읽은 적 없음\' · 읽었고 없으면 없음', async () => {
  const id = 'vc-1:p';
  reset();
  const v = (at, more) => vm(id, 'proxy', C7, { at, ...more });
  const row = () => REC.osLatestByKey('vc-1', uuidOf(id));
  const tick = (x, now) => REC.runOsRecordOnce({ now, snap: SNAP([x]) });
  await tick(v(NOW - 12 * H, { unread: true }), NOW - 12 * H);
  assert.deepEqual([row().vapp_name, autoProductOf(null, row)], [VAPP_UNREAD, undefined], '읽은 적 없음 — 없음(NULL)과 다르다');
  await tick(v(NOW - 8 * H, { vapp: PROD }), NOW - 8 * H);   // 간격은 REWRITE_MIN_MS(3시간) 넘게 — 같은 원문의 잦은 관측은 쓰지 않는다
  assert.deepEqual([row().vapp_name, row().vapp_vendor, row().vapp_version], [PROD.name, PROD.vendor, PROD.version]);
  await tick(vm(id, 'proxy', R94, { at: NOW - 4 * H, unread: true }), NOW - 4 * H);   // OS 는 새로 읽었고 제품 정보만 거부
  assert.deepEqual([row().distro_ver, row().vapp_name, row().vapp_vendor], ['9.4', PROD.name, PROD.vendor], 'OS 칸은 새것 · 제품 정보는 그대로');
  await tick(v(NOW, {}), NOW);
  assert.deepEqual([row().vapp_name, autoProductOf(null, row)], [null, null], '읽었고 없음');
});

test('P3 세 집계 · 지정 상태 — 읽기 거부 VM 은 저장된 제품 정보로 셋이 같게 · 읽은 적 없으면 자동 판정을 모른다(지워도 같다고 하지 않는다)', async () => {
  const known = vm('vc-1:k', 'known-proxy', C7, { vapp: PROD, at: NOW - 8 * H }); const never = vm('vc-1:n', 'never-read', C7, { unread: true });
  reset();
  await REC.runOsRecordOnce({ now: NOW - 8 * H, snap: SNAP([known]) });
  const denied = vm('vc-1:k', 'known-proxy', C7, { unread: true });   // 그 뒤 읽기 권한이 빠졌다
  store.snapshot = SNAP([denied, never]);
  const three = async () => {
    const s = (await send('fadm', 'GET', SUM)).body; const l = (await send('fadm', 'GET', VMS)).body; const p = scopedOsProbe(USERS.fadm, store.get(), { now: Date.now() });
    return { s, l, p, n: [s.support.appliance, l.items.filter((x) => x.nature === 'appliance').length, p.classify.summary.appliance] };
  };
  let r = await three();
  assert.deepEqual(r.n, [1, 1, 1], '셋 다 저장된 제품 정보로');
  const li = (name) => r.l.items.find((x) => x.name === name);
  assert.deepEqual([li('known-proxy').nature, li('known-proxy').product?.name, li('known-proxy').productUnread], ['appliance', PROD.name, undefined]);
  assert.deepEqual([li('never-read').nature, li('never-read').product, li('never-read').productUnread], ['general', null, true]);
  // 일반 VM 으로 지정 — 어플라이언스이던 VM 은 판정을 바꾸고, 모르는 VM 은 지금 판정을 바꾸지 않는다('정리 대상' 도 아니다)
  assert.equal((await put('general', [denied, never])).status, 200);
  assert.deepEqual([entryOf('vc-1', denied.instanceUuid).seenAuto, entryOf('vc-1', never.instanceUuid).seenAuto], ['appliance', undefined], '모르는 자동 판정은 적지 않는다');
  r = await three();
  assert.deepEqual(r.n, [0, 0, 0]);
  assert.deepEqual([r.s.support.manual, r.p.natureManual], [{ appliance: 0, general: 1 }, { appliance: 0, general: 1 }]);
  assert.deepEqual(some(r.s.natureReview.effect), { inWarn: 1, productUnread: 1 });
  let rows = await rowsOf();
  assert.deepEqual([rows.get(denied.instanceUuid).state, rows.get(denied.instanceUuid).auto], ['ok', 'appliance']);
  assert.deepEqual([rows.get(never.instanceUuid).state, rows.get(never.instanceUuid).why, rows.get(never.instanceUuid).auto], ['unknown', ['productUnread'], null], '제품 정보를 모르는데 \'지워도 판정이 같습니다\' 라 하지 않는다');
  // 어플라이언스로 지정 — 모르는 VM 도 지금 판정(일반 VM)을 바꾼다
  assert.equal((await put('appliance', [never])).status, 200);
  r = await three();
  assert.deepEqual([r.s.support.manual, some(r.s.natureReview.effect)], [{ appliance: 1, general: 1 }, { inWarn: 1, outWarn: 1 }]);
  assert.equal((await rowsOf()).get(never.instanceUuid).state, 'unknown');
  // 지정한 뒤 제품 정보가 생김 — 지정할 때 '없음' 이라고 읽은 VM 만(그때 몰랐던 VM · 그때부터 있던 VM 은 '생김' 이 아니다)
  const plain = vm('vc-1:q', 'plain', C7); store.snapshot = SNAP([denied, never, plain]);
  assert.equal((await put('appliance', [plain])).status, 200);
  assert.equal(entryOf('vc-1', plain.instanceUuid).seenAuto, 'general');
  store.snapshot = SNAP([denied, { ...never, gos: gosAt(C7, NOW - H, { vapp: PROD }) }, { ...plain, gos: gosAt(C7, NOW - H, { vapp: PROD }) }]);
  rows = await rowsOf();
  const nw = (v) => [rows.get(v.instanceUuid).state, rows.get(v.instanceUuid).autoProduct?.name, rows.get(v.instanceUuid).productNew];
  assert.deepEqual([nw(plain), nw(never), nw(denied)], [['cleanup', PROD.name, true], ['cleanup', PROD.name, undefined], ['ok', PROD.name, undefined]]);
});

test('P4 붙지 않은 지정의 까닭 — REST 수집 · 데모 vCenter · 고유 ID 를 못 읽음 · VM 목록은 \'지정이 있지만 쓰지 못함\' 을 밝힌다', async () => {
  const a = vm('vc-1:a', 'proxy-a', C7); const e = vm('vc-2:e', 'proxy-e', C7); const g = vm('vc-3:g', 'proxy-g', C7);
  reset([a, e]);
  assert.equal((await put('appliance', [a, e])).status, 200);
  assert.equal(NM.setNatures([{ vcenterId: 'vc-3', uuid: g.instanceUuid, vmId: g.id, vmName: g.name, expectRev: null }], { nature: 'appliance', reason: 'r' }, 'x').ok, true);   // SOAP 로 받던 때 한 지정
  store.snapshot = SNAP([{ ...a, instanceUuid: '' }, e, g]);
  let rows = await rowsOf();
  assert.deepEqual([rows.get(a.instanceUuid).why, rows.get(g.instanceUuid).why, rows.get(e.instanceUuid).state], [['uuidUnread'], ['restNoKey'], 'ok']);
  assert.deepEqual([rows.get(a.instanceUuid).state, rows.get(g.instanceUuid).state, rows.get(g.instanceUuid).present], ['unknown', 'unknown', null]);
  const l = (await send('fadm', 'GET', VMS)).body.items;
  const of = (n) => { const x = l.find((i) => i.name === n); return [x.nature, x.manual, x.noKey, x.manualUnused]; };
  assert.deepEqual([of('proxy-a'), of('proxy-g'), of('proxy-e')], [['general', undefined, true, 'appliance'], ['general', undefined, true, 'appliance'], ['appliance', 'appliance', undefined, undefined]]);
  assert.deepEqual(some((await send('fadm', 'GET', SUM)).body.natureReview.effect), { outWarn: 1, noKey: 2 });
  // 데모로 채운 vCenter — 없음 · 같음을 말하지 않는다
  store.snapshot = SNAP([e, g], { vcenters: [{ id: 'vc-1', name: 'Seoul', status: 'connected', mock: true }, ...SNAP([]).vcenters.slice(1)] });
  rows = await rowsOf();
  assert.deepEqual([rows.get(a.instanceUuid).state, rows.get(a.instanceUuid).why], ['unknown', ['mockVc']]);
  assert.deepEqual(some((await send('fadm', 'GET', SUM)).body.natureReview.effect), { outWarn: 1, noKey: 1, mock: 1 });
});

// ── B Summary 배너의 칸 ───────────────────────────────────────────────────────

test('B1 무작위 — \'넣은 수 − 뺀 수\' 가 지정 전후의 실제 경고 수 차이와 같다(조건 필터 18가지) · 칸은 지정마다 하나 · 미리 보기 재료(statusOut)도 같은 수', () => {
  const OS = [C7, U20, U24, D('Acme OS', '3', 'Acme OS 3'), null];   // 지원 종료 · 표준 지원 종료 · 지원 중 · 모르는 종류 · 확인 안 됨 — 함대 최신 마이너에 기대지 않는 것만(그 효과는 배너가 아니라 미리 보기가 센다)
  const vcs = [{ id: 'vc-1', name: 'a', status: 'connected' }];
  const warnings = (o) => WARN_STATUS.reduce((n, k) => n + o.support[k], 0);
  let moved = 0;
  for (let round = 0; round < 60; round += 1) {
    const r = rng(1000 + round); const pick = (a) => a[Math.floor(r() * a.length)];
    const natures = new Map(); const vms = [];
    for (let i = 0; i < 25; i += 1) {
      const id = `vc-1:${round}x${i}`; const how = r();
      vms.push(vm(id, `v${i}`, pick(OS), { ...(how < 0.35 ? { vapp: PROD } : how < 0.5 ? { unread: true } : {}), powerState: r() < 0.7 ? 'POWERED_ON' : 'POWERED_OFF', template: r() < 0.15,
        ...(r() < 0.15 ? { cfg: { managedBy: { extensionKey: 'com.vmware.vcls', type: 'x' } } } : {}) }));
      if (r() < 0.6) natures.set(natureKey('vc-1', uuidOf(id)), { vcenterId: 'vc-1', uuid: uuidOf(id), nature: r() < 0.5 ? 'appliance' : 'general', at: NOW, rev: NOW });
    }
    for (const power of ['all', 'on', 'off']) for (const kind of ['all', 'vm', 'template']) for (const nature of ['all', 'general', 'special']) {
      const f = { power, kind, nature, now: NOW };
      const natureOut = { now: new Map(), bucket: new Map() }; const statusOut = new Map();
      const w = buildOsActual(vms, vcs, { ...f, natures, natureOut, statusOut }); const n = buildOsActual(vms, vcs, { ...f, natures: new Map() });
      const c = Object.fromEntries(NATURE_BUCKETS.map((k) => [k, 0]));
      for (const b of natureOut.bucket.values()) { assert.ok(Object.hasOwn(c, b), b); c[b] += 1; }
      const at = `seed ${1000 + round} ${power}/${kind}/${nature}`;
      assert.equal(c.inWarn - c.outWarn, warnings(w) - warnings(n), at);
      assert.equal(natureOut.bucket.size, natures.size, `${at} — 지정마다 한 칸`);
      assert.equal(statusOut.size, warnings(w), `${at} — 경고에 든 VM`);
      assert.equal(w.support.manual.appliance + w.support.manual.general, [...natures.values()].filter((e) => {   // 판정을 바꾼 지정(이 화면의 VM) — Summary 가 말하는 '수동 지정'
        const v = vms.find((x) => x.instanceUuid === e.uuid); const auto = !!v.gos?.vapp; const appl = e.nature === 'appliance'; const managed = !!v.cfg;
        return v.gos && appl !== auto && (power === 'all' || (power === 'on') === (v.powerState === 'POWERED_ON')) && (kind === 'all' || (kind === 'template') === v.template)
          && (nature === 'all' || (nature === 'special') === (appl || managed));
      }).length, `${at} — 판정을 바꾼 지정`);
      moved += c.inWarn + c.outWarn;
    }
  }
  assert.ok(moved > 500, `경고가 실제로 움직인 경우가 충분하다(${moved})`);
});

test('B2 까닭마다 한 칸 — 합은 지정 수와 같고, 성격 필터로 가려진 지정을 \'영향 없음\' 으로 옮기지 않는다', async () => {
  const V = {
    outWarn: vm('vc-1:w1', 'eol-proxy', C7), outOther: vm('vc-1:w2', 'fresh-proxy', U24), inWarn: vm('vc-1:w3', 'ova-app', U20, { vapp: PROD }), inOther: vm('vc-1:w4', 'ova-new', U24, { vapp: PROD }),
    same: vm('vc-1:w5', 'plain', C7), unconfirmed: vm('vc-1:w6', 'no-report', null), productUnread: vm('vc-1:w7', 'denied', C7, { unread: true }), gone: vm('vc-1:w8', 'gone', C7), noKey: vm('vc-1:w9', 'uuid-lost', C7), dupKey: vm('vc-1:wa', 'dup', C7),
    unread: vm('vc-2:wb', 'half-read', C7),
  };
  reset(Object.values(V));
  assert.equal((await put('appliance', [V.outWarn, V.outOther, V.unconfirmed, V.gone, V.noKey, V.dupKey, V.unread])).status, 200);
  assert.equal((await put('general', [V.inWarn, V.inOther, V.same, V.productUnread])).status, 200);
  assert.equal(NM.setNatures([{ vcenterId: 'vc-9', uuid: 'uu-nine', vmId: 'vc-9:x', vmName: 'x', expectRev: null }], { nature: 'appliance', reason: 'r' }, 'x').ok, true);   // 등록에서 빠진 vCenter
  const { gone, unread, ...left } = V; void gone; void unread;
  store.snapshot = SNAP([...Object.values(left).map((v) => (v === V.noKey ? { ...v, instanceUuid: '' } : v)), vm('vc-1:wz', 'dup-2', C7, { instanceUuid: V.dupKey.instanceUuid })],
    { vcenters: SNAP([]).vcenters.map((v) => (v.id === 'vc-2' ? { ...v, status: 'error' } : v)) });
  const eff = async (q = '') => { const b = (await send('fadm', 'GET', `${SUM}${q}`)).body.natureReview; assert.equal(sum(b.effect), b.total, q || '전체'); return some(b.effect); };
  assert.deepEqual(await eff(), { outWarn: 1, outOther: 1, inWarn: 1, inOther: 1, same: 1, unconfirmed: 1, productUnread: 1, gone: 2, noKey: 1, dupKey: 1, unread: 1 });
  // 일반 VM 만 — 어플라이언스로 지정한 VM 은 그 지정 때문에 화면에 없다: 경고에서 뺀 것이 맞다('조건 밖' 이 아니다)
  assert.deepEqual(await eff('?nature=general'), { outWarn: 1, outOther: 1, inWarn: 1, inOther: 1, same: 1, unconfirmed: 1, productUnread: 1, gone: 2, noKey: 1, dupKey: 1, unread: 1 });
  assert.deepEqual(await eff('?power=off'), { filtered: 7, gone: 2, noKey: 1, dupKey: 1, unread: 1 });
  assert.deepEqual(await eff('?vcenterId=vc-1'), { outWarn: 1, outOther: 1, inWarn: 1, inOther: 1, same: 1, unconfirmed: 1, productUnread: 1, gone: 1, noKey: 1, dupKey: 1 });
  // 이름 있는 칸이 빠지지 않게 — 응답의 칸은 늘 전부다(없는 것은 0)
  assert.deepEqual(Object.keys((await send('fadm', 'GET', SUM)).body.natureReview.effect), [...NATURE_BUCKETS]);
});

// ── O 지정한 뒤 OS 가 바뀜 ────────────────────────────────────────────────────

const L = { c7: 'centos|7|', r8: 'rocky|8.10|', r93: 'rocky|9.3|', r94: 'rocky|9.4|', unk: '?Acme OS|3.1|', unk4: '?Acme OS|4.0|', unkG: '?Acme Linux|4.0|' };

test('O1 견줌(순수) — 지정 때 본 OS 와 지금 OS · 언제 바뀌었는지는 아는 만큼만 · 견줄 수 없으면 이력 · 모르면 모른다', () => {
  const base = NOW - 10 * DAY;
  const ch = (at, prevAt, from, to, src = 'tools') => ({ at, prev_at: prevAt, src, from_label: from, to_label: to, from_text: from, to_text: to });
  let asked = 0;
  const run = ({ seen = null, src = 'tools', cur = null, curSrc = 'tools', noVm = false, rows = [], unread = false }) => {
    asked = 0;
    const o = { cur: noVm ? null : { label: cur, src: cur ? curSrc : null }, changesOf: () => { asked += 1; return unread ? undefined : rows; }, base };
    const e = { at: base, ...(seen ? { seenOs: seen, seenOsSrc: src } : {}) };
    const full = osChangeOf(e, o); const n = asked; const brief = osChangeOf(e, { ...o, detail: false });
    assert.deepEqual([!!brief.change, brief.unread], [!!full.change, full.unread], '세기만 하는 쪽(Summary)과 목록이 같은 답');
    return [full.change ? `${full.change.kind} ${full.change.from} → ${full.change.to}` : null, full.unread, n];
  };
  const after = ch(base + 5 * DAY, base + 4 * DAY, L.c7, L.r94); const around = ch(base + H, base - 5 * H, L.c7, L.r94);
  assert.deepEqual(run({ seen: L.c7, cur: L.c7 }), [null, false, 0], '같다 — 저장소를 묻지 않는다');
  assert.deepEqual(run({ seen: L.r93, cur: L.r94 }), [null, false, 0], '마이너는 바뀜이 아니다');
  assert.deepEqual(run({ seen: L.c7, cur: L.r94, rows: [after] }), ['after CentOS 7 → Rocky Linux 9.4', false, 1], '앞 관측도 지정보다 뒤 — 지정한 뒤가 맞다');
  assert.deepEqual(run({ seen: L.c7, cur: L.r94, rows: [around] }), ['around CentOS 7 → Rocky Linux 9.4', false, 1], '지정이 두 관측 사이 — 언제인지 모른다');
  assert.deepEqual(run({ seen: L.c7, cur: L.r94, rows: [ch(base + H, null, L.c7, L.r94)] })[0], 'around CentOS 7 → Rocky Linux 9.4', '앞 관측 시각을 모름 — 단정하지 않는다');
  assert.deepEqual(run({ seen: L.c7, cur: L.r94, curSrc: 'guest' }), ['differs CentOS 7 → Rocky Linux 9.4', false, 1], '확인 출처가 바뀌어 이력이 없어도');
  assert.deepEqual(run({ seen: L.c7, cur: L.r94, rows: [ch(base - H, base - 2 * H, L.c7, L.r94)] })[0], 'differs CentOS 7 → Rocky Linux 9.4', '지정보다 앞선 시각으로 늦게 들어온 관측');
  assert.deepEqual(run({ seen: L.r8, cur: L.r8, rows: [ch(base + DAY, base + H, L.r8, L.r94), ch(base + 2 * DAY, base + DAY + H, L.r94, L.r8)] }), [null, false, 0], '올렸다가 되돌린 VM — 바뀐 것이 아니다');
  assert.deepEqual(run({ cur: L.r8, rows: [ch(base + DAY, base + H, L.r8, L.r94), ch(base + 2 * DAY, base + DAY + H, L.r94, L.r8)] }), [null, false, 1], '본 OS 가 없는 옛 지정도');
  assert.deepEqual(run({ cur: L.r94, rows: [after] }), ['after CentOS 7 → Rocky Linux 9.4', false, 1], '옛 지정 — 첫 변경의 앞 OS 와 견준다');
  assert.deepEqual(run({ cur: L.r94 }), [null, false, 1], '옛 지정 · 이력 없음 — 바뀌지 않음(말할 근거가 없는 것과 가를 수 없다)');
  assert.deepEqual(run({ cur: L.r94, unread: true }), [null, true, 1], '이력을 못 읽음 — 모른다');
  assert.deepEqual(run({ seen: L.c7, cur: L.r94, unread: true })[0], 'differs CentOS 7 → Rocky Linux 9.4', '이력을 못 읽어도 바뀐 것은 안다');
  // 모르는 종류 — 이름이 출처마다 다르다: 같은 출처끼리만 견준다
  assert.deepEqual(run({ seen: L.unk, cur: L.unk4 }), ['differs Acme OS 3.1 → Acme OS 4.0', false, 1]);
  assert.deepEqual(run({ seen: L.unk4, cur: L.unkG, curSrc: 'guest' }), [null, true, 1], '출처가 다른 모르는 종류 — 바뀜이라 하지 않고 모른다고');
  assert.deepEqual(run({ seen: L.unk, cur: L.r94 }), [null, true, 1], '포탈이 그 사이 종류를 배웠을 수 있다');
  assert.deepEqual(run({ seen: L.unk, cur: L.r94, rows: [ch(base + DAY, base + H, L.c7, L.r94)] })[0], 'after CentOS 7 → Rocky Linux 9.4', '견줄 수 없으면 이력의 앞 · 뒤로');
  assert.deepEqual(run({ seen: L.c7, cur: null }), [null, true, 1], '지금 OS 를 모름 — 정상이라 하지 않는다');
  assert.deepEqual(run({ seen: L.c7, cur: null, rows: [after] })[0], 'after CentOS 7 → Rocky Linux 9.4', '지금은 모르지만 마지막으로 읽은 OS 가 다르다');
  const twice = [ch(base + DAY, base + H, L.c7, L.r8), ch(base + 2 * DAY, base + DAY + H, L.r8, L.r94)];
  assert.deepEqual([run({ noVm: true, rows: twice })[0], run({ seen: L.c7, noVm: true, rows: twice })[0]], Array(2).fill('after CentOS 7 → Rocky Linux 9.4'), 'VM 이 없으면 마지막으로 읽은 OS 까지 — 첫 변경의 뒤가 아니다');
  assert.deepEqual(run({ seen: L.c7, noVm: true }), [null, false, 1], 'VM 이 없는 지정 — OS 를 모르는 것을 따로 말하지 않는다(까닭은 VM 쪽)');
  assert.deepEqual([labelText('windows-legacy|8.1|'), labelText('?Acme OS|8.|'), labelText('rocky||'), labelText(null)], ['Windows 8.1', 'Acme OS 8', 'Rocky Linux', null]);
  assert.deepEqual([shownOsDiffers(L.c7, L.r94), shownOsDiffers(L.r93, L.r94), shownOsDiffers(L.unk, L.r94), shownOsDiffers(L.c7, null), shownOsDiffers(undefined, L.r94), shownOsDiffers(7, L.r94)], [true, false, false, false, false, false]);
});

test('O2 지정할 때 본 OS 를 적는다 — 화면이 보인 것 그대로(출처까지) · 확실하지 않으면 적지 않음 · 다시 확인이 새로 적음 · 모르면 앞의 것을 둠', async () => {
  const a = vm('vc-1:a', 'a', C7); const g = oldTools('vc-1:g', 'g'); const n = vm('vc-1:n', 'n', null);
  const u = vm('vc-1:u', 'u', D('CentOS Linux', '', 'CentOS Linux'));   // 종류만 알고 판을 모름 — 확실한 판정이 아니다
  reset([a, g, n, u]);
  OSS.upsertOs(g, { os: 'CentOS Linux 7 (Core)', osId: 'centos', osVersion: '7', family: 'RHEL', kernel: '3.10' });
  assert.equal((await put('appliance', [a, g, n, u])).status, 200);
  const seen = (v) => { const e = entryOf(v.vcenterId, v.instanceUuid); return [e.seenOs, e.seenOsSrc, e.seenAuto]; };
  assert.deepEqual([seen(a), seen(g), seen(n), seen(u)], [['centos|7|', 'tools', 'general'], ['centos|7|', 'guest', 'general'], [undefined, undefined, undefined], [undefined, undefined, 'general']]);
  const saved = JSON.parse(fs.readFileSync(FILE, 'utf8')).items;
  assert.deepEqual(saved.map((e) => [Object.hasOwn(e, 'seenOs'), Object.hasOwn(e, 'seenAuto')]), [[true, true], [true, true], [false, false], [false, true]], '모르는 칸은 두지 않는다(null 로도)');
  NM._resetNaturesForTest();
  assert.deepEqual([seen(a), NM.natureState().altered], [['centos|7|', 'tools', 'general'], 0], '재시작 뒤에도 그대로 · 고쳐 읽은 것으로 세지 않는다');
  // OS 가 바뀐 뒤 다시 확인 — 지금 OS 로 새로 적어 정상으로 돌아온다. 자동 판정(지정할 때의 것)은 그대로
  const a9 = { ...a, gos: gosAt(R94, NOW - H, { vapp: PROD }) }; store.snapshot = SNAP([a9, g, n]);
  assert.deepEqual([(await rowsOf()).get(a.instanceUuid).why], [['osChanged', 'sameAsAuto']]);
  const rv = await send('fadm', 'POST', `${URL}/review`, { targets: [a, g].map((v) => ({ vcenterId: 'vc-1', uuid: v.instanceUuid, expectRev: revOf('vc-1', v.instanceUuid) })) });
  assert.equal(rv.status, 200);
  assert.deepEqual([seen(a), seen(g)], [['rocky|9.4|', 'tools', 'general'], ['centos|7|', 'guest', 'general']]);
  assert.deepEqual((await rowsOf()).get(a.instanceUuid).why, ['sameAsAuto'], '확인한 뒤에는 바뀜이 아니다');
  // VM 이 사라진 지정의 다시 확인 — 지금 OS 를 모르므로 앞서 본 것을 둔다
  store.snapshot = SNAP([g, n]);
  assert.equal((await send('fadm', 'POST', `${URL}/review`, { targets: [{ vcenterId: 'vc-1', uuid: a.instanceUuid, expectRev: revOf('vc-1', a.instanceUuid) }] })).status, 200);
  assert.deepEqual(seen(a), ['rocky|9.4|', 'tools', 'general']);
});

test('O3 실제 기록기 · 게스트 조회로 — 확인 출처 전환 · 지정보다 앞선 관측 · 새로 만든 저장소 · 되돌린 VM · Summary \'다시 확인\' 수 = 목록', async () => {
  const base = Date.now();
  const V = { a: oldTools('vc-1:a', 'src-switch'), b: vm('vc-1:b', 'late', C7, { at: base - 7 * H }), c: vm('vc-1:c', 'reverted', R810, { at: base - 7 * H }), d: vm('vc-1:d', 'control', C7, { at: base - 7 * H }), e: vm('vc-1:e', 'steady', C7, { at: base - 7 * H }) };
  reset(Object.values(V));
  OSS.upsertOs(V.a, { os: 'CentOS Linux 7 (Core)', osId: 'centos', osVersion: '7', family: 'RHEL', kernel: '3.10' });
  await REC.runOsRecordOnce({ now: base - 7 * H, snap: store.get() });
  assert.equal((await put('appliance', Object.values(V))).status, 200);
  const at = entryOf('vc-1', V.b.instanceUuid).at;
  // a: Tools 를 올려 이제 Tools 보고로 Rocky 9(게스트 조회와 견준 이력이 없다) · b: 지정보다 1분 앞선 관측이 늦게 들어옴 · c: 올렸다가 되돌림 · d: 지정 뒤 두 관측 사이에 바뀜
  const with_ = (o) => SNAP(Object.entries(V).map(([k, v]) => (o[k] ? { ...v, toolsVersion: 12352, gos: gosAt(o[k][0], o[k][1]) } : v)));
  const steps = [{ b: [R94, at - 60_000], c: [R94, at + H], d: [C7, at + H] }, { a: [R94, at + 2 * H], b: [R94, at + 2 * H], c: [R810, at + 2 * H], d: [R94, at + 2 * H] }];
  for (const [i, s] of steps.entries()) { store.snapshot = with_(s); await REC.runOsRecordOnce({ now: at + (i + 1) * H, snap: store.get() }); }
  const kinds = async () => { const rows = await rowsOf(); const out = {}; for (const [k, v] of Object.entries(V)) { const r = rows.get(v.instanceUuid); out[k] = [r.state, r.osChange && `${r.osChange.kind} ${r.osChange.from} → ${r.osChange.to}`]; } return out; };
  const C = 'CentOS 7 → Rocky Linux 9.4';
  assert.deepEqual(await kinds(), { a: ['review', `differs ${C}`], b: ['review', `differs ${C}`], c: ['ok', null], d: ['review', `after ${C}`], e: ['ok', null] });
  const review = async () => { const s = (await send('fadm', 'GET', SUM)).body.natureReview.review; const n = [...(await rowsOf()).values()].filter((r) => r.state === 'review').length; return [s, n]; };
  assert.deepEqual(await review(), [3, 3], 'Summary 링크를 따라간 목록과 같은 수');
  // 저장소를 새로 만듦(백업 · 이전에는 이 파일이 없다) — 이력이 없어도 바뀐 것은 안다
  REC._resetOsRecorder(); wipeOsDb(); store.snapshot = with_(steps[1]);
  assert.deepEqual(await kinds(), { a: ['review', `differs ${C}`], b: ['review', `differs ${C}`], c: ['ok', null], d: ['review', `differs ${C}`], e: ['ok', null] });
  assert.deepEqual(await review(), [3, 3]);
});

test('O4 오래 열어 둔 화면 — 화면이 보이던 OS 와 지금 OS 의 종류 · 주 버전이 다르면 409(아무것도 바꾸지 않음) · 싣지 않았거나 모르면 막지 않는다', async () => {
  const a = vm('vc-1:a', 'web-01', C7); const b = vm('vc-1:b', 'web-02', C7);
  reset([{ ...a, gos: gosAt(R94, NOW - H) }, b]);
  const go = (expectOs, nature = 'appliance') => send('fadm', 'PUT', URL, { nature, reason: 'r', targets: [T(a, expectOs === undefined ? {} : { expectOs }), T(b, { expectOs: 'centos|7|' })] });
  const bad = await go('centos|7|');
  assert.deepEqual([bad.status, bad.body.code, NM.natureLookup().map.size], [409, 'nature-os-changed', 0]);
  assert.match(bad.body.reason, /web-01 — CentOS 7 → Rocky Linux 9\.4/);
  assert.match(bad.body.reason, /아무것도 바꾸지 않았습니다/);
  for (const ok of [undefined, null, 7, '', '?Acme|1.0|', 'rocky|9.1|']) { const r = await go(ok); assert.equal(r.status, 200, JSON.stringify([ok, r.body])); assert.equal((await put('auto', [a, b])).status, 200); }
  // 지우기는 OS 를 견주지 않는다(지정을 치울 길) · 다시 확인은 견준다
  assert.equal((await go('rocky|9.4|')).status, 200);
  assert.equal((await go('centos|7|', 'auto')).status, 200);
  assert.equal((await go('rocky|9.4|')).status, 200);
  const rv = (expectOs) => send('fadm', 'POST', `${URL}/review`, { targets: [{ vcenterId: 'vc-1', uuid: a.instanceUuid, expectRev: revOf('vc-1', a.instanceUuid), expectOs }] });
  assert.deepEqual([(await rv('centos|7|')).body.code, (await rv('rocky|9.4|')).status], ['nature-os-changed', 200]);
});

// ── L 마지막으로 본 날 ────────────────────────────────────────────────────────

test('L1 마지막으로 본 날 — VM 수량 이력의 명단에 마지막으로 있던 스냅샷(Tools 보고 시각이 아니다) · 같은 이름으로 다시 등록되면 이어 보고 · 다른 VM 이 그 id 를 받아도 앞 VM 의 날', async () => {
  const S0 = NOW - 40 * 12 * H; const at = (i) => S0 + i * 12 * H;   // 하루 두 번
  const m = (id, name) => ({ vmId: id, name, powerState: 'POWERED_ON' });
  const roster = new Map(); let i = 0;
  const snap = async (list, vc = 'vc-1') => {   // 명단의 차이만 적는다(실제 서비스와 같은 모양)
    const key = (x) => x.vmId; const now = new Map(list.map((x) => [key(x), x])); const was = roster.get(vc) || new Map();
    const added = roster.has(vc) ? list.filter((x) => !was.has(key(x))) : []; const removed = [...was.values()].filter((x) => !now.has(key(x)));
    const r = await VT.commitSnapshot({ slot: `s${String(i).padStart(3, '0')}`, ts: at(i), perVc: [{ vcenterId: vc, total: list.length, onCount: list.length, added, removed, poweredOn: [], poweredOff: [], live: list, baseline: !roster.has(vc) }], totalRow: { total: 0, onCount: 0, added: 0, removed: 0 } });
    assert.equal(r.ok, true, r.reason); roster.set(vc, now); i += 1; return at(i - 1);
  };
  const a = m('vc-1:a', 'gone-a'); const b = m('vc-1:b', 'moved-b'); const c = m('vc-1:c', 'back-c'); const d = m('vc-1:d', 'reused-d'); const e = m('vc-1:e', 'late-e');
  const t0 = await snap([a, b, c, d, e]);                                            // 0
  const t1 = await snap([a, b, c, d, e]);                                            // 1 — a 를 마지막으로 본 때
  const t2 = await snap([m('vc-1:b2', 'moved-b'), d, e]);                             // 2 — a 사라짐 · b 는 새 id 로 다시 등록 · c 도 사라짐
  await snap([m('vc-1:b2', 'moved-b'), c, m('vc-1:d', 'other-d'), e]);               // 3 — c 돌아옴(같은 id · 같은 이름) — d 의 id 는 명단에서 이름만 바뀜(차이로 잡히지 않는다)
  const t4 = await snap([m('vc-1:b2', 'moved-b'), c, e]);                             // 4 — d 사라짐 · e 까지
  await snap([c, m('vc-1:a', 'other-a'), e]);                                        // 5 — b2 사라짐 · a 의 id 를 다른 VM 이 받음
  const t6 = await snap([c, m('vc-1:a', 'other-a'), e]);                              // 6 — 마지막 스냅샷
  const q = (list) => VT.lastSeenInRoster('vc-1', list.map(([key, vmId, since = t0]) => ({ key, vmId, since })));
  const got = Object.fromEntries(await q([['a', 'vc-1:a'], ['b', 'vc-1:b'], ['c', 'vc-1:c'], ['d', 'vc-1:d'], ['e', 'vc-1:e'], ['none', 'vc-1:zz'], ['noid', null]]));
  assert.deepEqual(got, { a: { at: t1, name: 'gone-a' }, b: { at: t4, name: 'moved-b' }, c: { at: t6, name: 'back-c' }, d: { at: t2 + 12 * H, name: 'other-d' }, e: { at: t6, name: 'late-e' } }, '모르는 VM(명단에 없던 id · id 없음)은 날짜가 없다');
  // 지정 뒤의 행만 — 그 id 가 앞서 다른 VM 의 것이던 때의 사라짐을 이 지정의 것으로 읽지 않는다
  assert.deepEqual((await q([['a', 'vc-1:a', t2]])).get('a'), { at: t6, name: 'other-a' }, '지정(t2) 뒤에 사라진 적이 없다 — 마지막 스냅샷까지 있었다');
  assert.deepEqual([VT.goneRowOf([]), VT.goneRowOf([{ kind: 'removed', name: 'x', ts: 1 }, { kind: 'added', name: 'x', ts: 2 }]), VT.goneRowOf([{ kind: 'removed', name: 'x', ts: 1 }, { kind: 'added', name: 'y', ts: 2 }, { kind: 'removed', name: 'y', ts: 3 }])?.ts], [null, null, 1]);
  // 지정 목록 — 사라진 VM 에만 · 모르면 null
  reset([]);
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-a', vmId: 'vc-1:a', vmName: 'gone-a', expectRev: null }, { vcenterId: 'vc-1', uuid: 'uu-z', vmId: 'vc-1:zz', vmName: 'never', expectRev: null }], { nature: 'appliance', reason: 'r' }, 'x', t0).ok, true);
  const live = vm('vc-1:e', 'late-e', C7); store.snapshot = SNAP([live]); assert.equal((await put('appliance', [live])).status, 200);
  const rows = await rowsOf();
  assert.deepEqual(['uu-a', 'uu-z', live.instanceUuid].map((u) => [rows.get(u).state, rows.get(u).lastSeenAt]), [['cleanup', t1], ['cleanup', null], ['ok', null]]);
});

// ── F 지정 파일 · 저장 ────────────────────────────────────────────────────────

test('F1 손상된 파일을 옮기지 못하면 — 저장 503(원본을 덮지 않는다) · 옛 보존 파일의 이름을 이번 것이라 하지 않는다 · 콘솔은 한 줄 · 폴더를 고치면 저절로 풀림', async () => {
  const a = vm('vc-1:a', 'a', C7);
  reset([a]);
  fs.writeFileSync(path.join(DIR, `${BASE}.corrupt.${NOW - 30 * DAY}`), '{ 옛 보존본');   // 한 달 전 것
  const raw = '{ "items": [ 잘림'; fs.writeFileSync(FILE, raw);
  let mono = 0; NM._resetNaturesForTest(); NM._setNaturesRacyMsForTest(0); NM._setNaturesClockForTest(() => mono);
  const rename = fs.renameSync; const warn = console.warn; const err = console.error; const said = [];
  console.warn = (...x) => said.push(x.join(' ')); console.error = () => {};
  fs.renameSync = (x, y) => { if (String(y).includes('.corrupt.')) { const e = new Error('EACCES'); e.code = 'EACCES'; throw e; } return rename(x, y); };
  try {
    const s = (await send('fadm', 'GET', SUM)).body; const l = (await send('fadm', 'GET', URL)).body; const v = (await send('fadm', 'GET', VMS)).body;
    assert.deepEqual([s.natureCorrupt, s.natureCorruptInPlace, s.natureCorruptFile, v.natureCorruptInPlace], [true, true, undefined, true]);
    assert.deepEqual([l.corrupt, l.corruptInPlace, l.corruptFile], [true, true, undefined]);
    const w = await put('appliance', [a]);
    assert.deepEqual([w.status, w.body.code, fs.readFileSync(FILE, 'utf8')], [503, 'natureUnreadable', raw], '원본 그대로');
    assert.match(w.body.reason, /다른 이름으로 옮기지 못해/);
    assert.equal(NM.reviewNatures([{ vcenterId: 'vc-1', uuid: 'uu-x', expectRev: 1 }], 'x').status, 503);
    assert.equal(said.filter((x) => x.includes('옮기지 못했습니다')).length, 1, said.join('\n'));
    const key = NM.natureGenKey();
    fs.renameSync = rename; mono += 31_000;   // 폴더 권한을 고쳤다 — 화면은 다음 다시 읽기(30초)에
    assert.notEqual(NM.natureGenKey(), key, '옮긴 뒤의 응답은 앞의 응답(제자리 손상)과 다른 캐시 열쇠다');
    const l2 = (await send('fadm', 'GET', `${URL}?x=1`)).body;
    assert.deepEqual([l2.corrupt, l2.corruptInPlace, l2.corruptFile?.at > NOW - DAY, fs.existsSync(FILE)], [true, undefined, true, false]);
    assert.equal(fs.readFileSync(path.join(DIR, l2.corruptFile.name), 'utf8'), raw, '이번 손상의 원본이 보존 파일에');
    // 저장은 기다리지 않는다 — 누를 때 다시 옮겨 본다
    for (const n of sibs()) fs.rmSync(path.join(DIR, n)); fs.writeFileSync(FILE, raw); NM._resetNaturesForTest();
    fs.renameSync = (x, y) => { if (String(y).includes('.corrupt.')) throw new Error('EACCES'); return rename(x, y); };
    assert.equal((await put('appliance', [a])).status, 503);
    fs.renameSync = rename;
    assert.equal((await put('appliance', [a])).status, 200, '보존본이 따로 생긴 뒤에 저장된다');
    assert.deepEqual(sibs().map((n) => fs.readFileSync(path.join(DIR, n), 'utf8')), [raw]);
  } finally { fs.renameSync = rename; console.warn = warn; console.error = err; NM._setNaturesRacyMsForTest(); NM._setNaturesClockForTest(); reset(); }
});

test('F2 손상 뒤에 새로 정한 지정 수를 알린다(보존 파일을 되돌리면 덮인다) — 범위 계정에는 범위 안 수만', async () => {
  const a = vm('vc-1:a', 'a', C7); const e = vm('vc-2:e', 'e', C7); const f = vm('vc-2:f', 'f', C7);
  reset([a, e, f]);
  fs.writeFileSync(path.join(DIR, `${BASE}.corrupt.${NOW}`), '{ 깨짐'); NM._resetNaturesForTest();
  const now = async (u) => { const s = (await send(u, 'GET', SUM)).body; const l = (await send(u, 'GET', URL)).body; return [s.natureCorrupt, s.natureCorruptNow, l.corrupt, l.corruptNow]; };
  assert.deepEqual(await now('fadm'), [true, undefined, true, undefined], '새 지정 없음');
  assert.equal((await put('appliance', [e, f])).status, 200);
  assert.deepEqual([await now('fadm'), await now('sadm')], [[true, 2, true, 2], [true, undefined, true, undefined]]);
  assert.equal((await put('appliance', [a])).status, 200);
  assert.deepEqual([await now('fadm'), await now('sadm')], [[true, 3, true, 3], [true, 1, true, 1]]);
  for (const n of sibs()) fs.rmSync(path.join(DIR, n)); NM._resetNaturesForTest();
  assert.deepEqual(await now('fadm'), [undefined, undefined, undefined, undefined], '손상이 아니면 싣지 않는다');
});

test('F3 손으로 적은 글자 칸 — 제어 문자는 빈칸으로 · 수는 글자로 · 배열 · 객체는 버림 · 바꾼 항목은 모두 센다 · 포탈이 쓴 항목은 다시 읽어도 그대로', () => {
  const E = (more) => ({ vcenterId: 'vc-1', uuid: 'uu-x', nature: 'appliance', reason: '사유', by: 'kim', at: NOW, vmName: 'x', ...more });
  const read = (raw) => { reset(); fs.writeFileSync(FILE, JSON.stringify({ items: [raw] })); NM._resetNaturesForTest(); const st = NM.natureState(); return [st.altered, [...st.map.values()][0]]; };
  const warn = console.warn; console.warn = () => {};
  try {
    for (const [more, want, altered] of [
      [{}, { reason: '사유' }, 0], [{ reason: '  사유  ' }, { reason: '사유' }, 0], [{ reason: undefined }, { reason: '' }, 0], [{ product: null }, { product: null }, 0],
      [{ reason: 20261201 }, { reason: '20261201' }, 1], [{ by: 10023 }, { by: '10023' }, 1], [{ reason: ['티켓 1', '티켓 2'] }, { reason: '' }, 1], [{ product: { name: 'Acme' } }, { product: null }, 1],
      [{ reason: 'a\nb\u0000c' }, { reason: 'a b c' }, 1], [{ reason: '\u200B' }, { reason: '' }, 1], [{ reason: '\u202E거꾸로 사유' }, { reason: '거꾸로 사유' }, 1], [{ by: 'admin\nroot' }, { by: 'admin root' }, 1], [{ product: '\u3164' }, { product: null }, 1],
      [{ vmName: 'web\u202Egpj.exe' }, { vmName: 'webgpj.exe' }, 1], [{ vmId: 7 }, { vmId: null }, 1],
      [{ seenOs: 'centos|7|', seenOsSrc: 'tools', seenAuto: 'general' }, { seenOs: 'centos|7|', seenOsSrc: 'tools', seenAuto: 'general' }, 0],
      [{ seenOs: 'CentOS 7', seenOsSrc: 'tools' }, { seenOs: undefined, seenOsSrc: undefined }, 1], [{ seenOs: 'centos|7|', seenOsSrc: 'esxi' }, { seenOs: undefined }, 1], [{ seenAuto: 'system' }, { seenAuto: undefined }, 1], [{ seenOs: `centos|7|${'x'.repeat(400)}`, seenOsSrc: 'tools' }, { seenOs: undefined }, 1],
    ]) { const [n, e] = read(E(more)); assert.equal(n, altered, JSON.stringify(more)); for (const [k, v] of Object.entries(want)) assert.equal(e[k], v, `${JSON.stringify(more)} ${k}`); }
  } finally { console.warn = warn; }
  // 고정점 — 어떤 글이 들어와도 포탈이 쓴 항목은 다음 읽기에서 '고쳐 읽음' 이 아니다(읽은 항목 = 쓴 항목)
  const r = rng(7); const bits = ['a', ' ', '\u200B', '\u202E', '\t', '\n', '가', '😀', '\u3164', '|', 'é', '\u0301', '9'];
  const word = (n) => Array.from({ length: Math.floor(r() * n) }, () => bits[Math.floor(r() * bits.length)]).join('');
  for (let i = 0; i < 300; i += 1) {
    const s = word(260); const c = cleanLine(s); assert.equal(cleanLine(c), c, JSON.stringify(s));
    // 화면의 입력칸(웹 typedLine)을 거쳐 온 글도 서버의 정리(cleanLine)와 같은 글 — 적는 동안 걷어 낸 것이 저장할 때의 뜻을 바꾸지 않는다
    assert.equal(cleanLine(WEB_VT.typedLine(s)), c, JSON.stringify(s)); assert.equal(WEB_VT.cleanLine(s), c, JSON.stringify(s));
    const f = NM.natureField(s, 100); assert.equal(NM.natureField(f, 100), f, JSON.stringify(s));
  }
  reset();
  for (let i = 0; i < 40; i += 1) assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: `uu-${i}`, vmId: `vc-1:${i}`, vmName: word(260), expectRev: null, seen: { auto: 'general', label: 'centos|7|', src: 'tools' } }], { nature: 'appliance', product: `p${word(30).replace(/[\t\n\u202E]/g, '')}`, reason: `r${word(60).replace(/[\t\n\u202E]/g, '')}` }, word(150) || 'u').ok, true);
  const wrote = [...NM.natureLookup().map.values()];
  NM._resetNaturesForTest(); const st = NM.natureState();
  assert.deepEqual([st.altered, st.dropped, st.map.size], [0, 0, 40]);
  assert.deepEqual([...st.map.values()], wrote);
});

test('F4 점검 JSON 의 판 번호 — 범위 계정에는 범위 안 지정의 판만(범위 밖 법인의 지정이 바뀐 것이 보이지 않게)', async () => {
  const a = vm('vc-1:a', 'a', C7); const e = vm('vc-2:e', 'e', C7);
  reset([a, e]);
  const rev = (u) => scopedOsProbe(USERS[u], store.get(), { now: NOW }).natureRev;
  assert.deepEqual([rev('fadm'), rev('sadm')], [null, null], '지정이 없다');
  assert.equal((await put('appliance', [e])).status, 200);
  assert.deepEqual([rev('fadm'), rev('sadm')], [revOf('vc-2', e.instanceUuid), null], '범위 밖 지정만 있다');
  assert.equal((await put('appliance', [a])).status, 200);
  const mine = revOf('vc-1', a.instanceUuid);
  assert.equal((await put('general', [e])).status, 200);
  assert.deepEqual([rev('fadm'), rev('sadm')], [revOf('vc-2', e.instanceUuid), mine], '범위 밖이 바뀌어도 그대로');
  assert.ok(rev('fadm') > mine);
});

test('F5 포탈 전체 상한에 닿음 — 범위 계정에는 전체 수를 말하지 않고 할 일을 알린다', async () => {
  const a = vm('vc-1:a', 'a', C7);
  reset([a]);
  fs.writeFileSync(FILE, JSON.stringify({ items: Array.from({ length: NM.NATURE_MAX }, (_, i) => ({ vcenterId: 'vc-2', uuid: `uu-${i}`, nature: 'appliance', reason: 'r', by: 'x', at: NOW - DAY })) })); NM._resetNaturesForTest();
  const s = await put('appliance', [a], {}, 'sadm'); const f = await put('appliance', [a]);
  assert.deepEqual([s.status, s.body.code, f.status, f.body.code], [400, 'nature-full', 400, 'nature-full']);
  assert.match(f.body.reason, new RegExp(`${NM.NATURE_MAX}건까지`));
  assert.doesNotMatch(s.body.reason, /\d/);
  assert.match(s.body.reason, /전체 범위 관리자/);
  assert.equal(NM.natureLookup().map.size, NM.NATURE_MAX);
});

test('F6 저장소 묶어 읽기가 한 번 실패해도 — 그 vCenter 의 나머지 VM 을 \'행 없음\' 으로 읽지 않는다(점 조회로) · 점 조회도 실패하면 못 읽음', async () => {
  const vms = Array.from({ length: 30 }, (_, i) => vm(`vc-1:m${i}`, `m${i}`, C7));
  reset(vms);
  await REC.runOsRecordOnce({ now: NOW, snap: store.get() });
  const x = osDb(); const { latestOfVc, latestOf } = x.st;
  const boom = { all() { throw new Error('database is locked'); }, get() { throw new Error('database is locked'); } };
  try {
    x.st.latestOfVc = boom;
    let of = REC.osLatestBatch();
    assert.equal(vms.filter((v) => of(v)?.distro_ver === '7').length, 30, '묶음 실패 — 30대 모두 읽힌다');
    x.st.latestOf = boom; of = REC.osLatestBatch();
    let threw = 0; let none = 0; for (const v of vms) { try { if (of(v) === null) none += 1; } catch { threw += 1; } }
    assert.deepEqual([threw, none], [30, 0], '못 읽은 VM 을 \'행 없음\' 이라 하지 않는다');
  } finally { Object.assign(x.st, { latestOfVc, latestOf }); }
  const of = REC.osLatestBatch(); let calls = 0; x.st.latestOfVc = { all: (...a) => { calls += 1; return latestOfVc.all(...a); } };
  try { assert.equal(vms.filter((v) => of(v)).length, 30); assert.equal(calls, 1, '평소에는 vCenter 마다 한 번 묶어 읽는다'); } finally { x.st.latestOfVc = latestOfVc; }
});

test('F7 고유 ID 가 겹친 지정 — 목록은 지정에 적힌 이름 · VM id(스냅샷의 첫 VM 이 아니다) · VM 칸은 비운다', async () => {
  const a = vm('vc-1:a', 'gw-main', C7);
  reset([a]);
  assert.equal((await put('appliance', [a])).status, 200);
  store.snapshot = SNAP([vm('vc-1:z', 'restore-test', R94, { instanceUuid: a.instanceUuid }), a]);
  const r = (await rowsOf()).get(a.instanceUuid);
  assert.deepEqual([r.vmName, r.vmId, r.vm, r.why, r.state, r.auto], ['gw-main', 'vc-1:a', null, ['dupKey'], 'unknown', null]);
  assert.deepEqual((await send('fadm', 'GET', VMS)).body.items.map((x) => [x.name, x.dupKey, x.manual, x.manualUnused]).sort(), [['gw-main', true, undefined, 'appliance'], ['restore-test', true, undefined, 'appliance']]);
});

test('F8 판 상한에 막힌 뒤 지정 파일을 지우거나(없음) 손상으로 옮겨지면 다시 저장된다', () => {
  const warn = console.warn; const err = console.error; console.warn = () => {}; console.error = () => {};
  NM._setNaturesRacyMsForTest(0);
  try {
    for (const end of [() => fs.rmSync(FILE), () => fs.writeFileSync(FILE, '{ 깨짐')]) {
      reset();
      fs.writeFileSync(FILE, JSON.stringify({ items: [], lastRev: 2 ** 52 - 3 })); NM._resetNaturesForTest();
      const go = (u) => NM.setNatures([{ vcenterId: 'vc-1', uuid: u, expectRev: revOf('vc-1', u) }], { nature: 'appliance', reason: 'r' }, 'x', NOW);
      assert.deepEqual([go('uu-1').ok, go('uu-2').ok, go('uu-3').code], [true, true, 'nature-rev-exhausted']);
      end();
      const r = go('uu-3');
      assert.equal(r.ok, true, JSON.stringify(r));
      assert.ok(revOf('vc-1', 'uu-3') < 2 ** 51, '보통 판으로 돌아온다');
    }
  } finally { NM._setNaturesRacyMsForTest(); console.warn = warn; console.error = err; reset(); }
});

test('F9 감사 — 이름 끝 빈칸 · 방향 제어 문자 때문에 바뀌지 않은 이름을 \'지정 때 이름\' 이라 하지 않는다 · 대상에도 정리한 이름', async () => {
  const names = ['trail-space ', 'web\u202Egpj.exe', 'plain']; const vms = names.map((n, i) => vm(`vc-1:n${i}`, n, C7));
  reset(vms);
  const lines = () => listAudit({ limit: 500 }).items.filter((x) => x.action === 'os.nature').map((x) => `${x.target} ${x.detail}`);
  const review = () => send('fadm', 'POST', `${URL}/review`, { targets: vms.map((v) => ({ vcenterId: 'vc-1', uuid: v.instanceUuid, expectRev: revOf('vc-1', v.instanceUuid) })) });
  const n0 = lines().length;
  assert.equal((await put('appliance', vms)).status, 200);
  assert.equal((await review()).status, 200);
  const got = lines().slice(0, lines().length - n0);
  assert.equal(got.length, 6);
  assert.equal(got.some((x) => x.includes('지정 때 이름')), false, got.join('\n'));
  assert.equal(got.some((x) => /\u202E/.test(x)), false);
  assert.equal(got.filter((x) => x.startsWith('vc-1/webgpj.exe ')).length, 2);
  store.snapshot = SNAP([{ ...vms[2], name: 'renamed ' }, vms[0], vms[1]]);
  assert.equal((await review()).status, 200);
  assert.equal(lines().filter((x) => x.startsWith('vc-1/renamed ') && x.includes('지정 때 이름 plain')).length, 1, '정말 바뀐 이름은 덧붙인다');
});

test('F10 응답 캐시 열쇠(natureGenKey) — 읽기 오류 동안 마지막 지정으로 · 표지가 열쇠에 · 같은 내용으로 돌아오면 앞의 열쇠 · 기동부터 못 읽었으면 돌아올 때 세대가 오른다', () => {
  reset();
  let clock = 1_000_000; let mono = 0;
  JFR._setJsonFileLoadClockForTest(() => clock); NM._setNaturesClockForTest(() => mono); NM._setNaturesRacyMsForTest(0);
  const pass = () => { clock += 31_000; mono += 31_000; };
  const kept = `${FILE}.kept`; const hide = () => { fs.renameSync(FILE, kept); fs.mkdirSync(FILE); }; const show = () => { fs.rmdirSync(FILE); fs.renameSync(kept, FILE); };
  try {
    const go = (u) => NM.setNatures([{ vcenterId: 'vc-1', uuid: u, expectRev: null }], { nature: 'appliance', reason: 'r' }, 'x', NOW);
    assert.equal(go('uu-1').ok, true);
    const k0 = NM.natureGenKey(); const g0 = NM.natureGeneration();
    hide(); pass();
    const k1 = NM.natureGenKey(); const st = NM.natureState();
    assert.notEqual(k1, k0); assert.deepEqual([st.unreadable, st.neverRead, st.map.size, st.gen], [true, false, 1, g0], '못 읽는 동안 마지막 지정 · 세대 그대로');
    assert.equal(go('uu-2').status, 503);
    show(); pass();
    assert.deepEqual([NM.natureGenKey(), NM.natureGeneration(), NM.natureState().unreadable], [k0, g0, false], '같은 내용 — 앞의 열쇠');
    NM._resetNaturesForTest(); hide(); pass();
    const k2 = NM.natureGenKey(); assert.deepEqual([NM.natureState().neverRead, NM.natureState().map.size], [true, 0]);
    const g2 = NM.natureGeneration(); show(); pass();
    assert.notEqual(NM.natureGenKey(), k2); assert.ok(NM.natureGeneration() > g2); assert.equal(NM.natureState().map.size, 1);
  } finally { JFR._setJsonFileLoadClockForTest(); NM._setNaturesClockForTest(); NM._setNaturesRacyMsForTest(); fs.rmSync(kept, { force: true }); reset(); }
});

test('F11 미리 보기 — 빠지는 VM 과 들어가는 VM 수가 같아도(합이 그대로) 둘을 따로 센다', async () => {
  const a = vm('vc-1:a', 'eol', C7); const c = vm('vc-1:c', 'ova-eol', C7, { vapp: PROD }); const s = vm('vc-1:s', 'fine', U24);
  reset([a, c, s]);
  assert.equal((await put('appliance', [a, s])).status, 200); assert.equal((await put('general', [c])).status, 200);
  const pv = (nature, vms) => send('fadm', 'POST', `${URL}/preview`, { nature, targets: vms.map((v) => ({ vcenterId: v.vcenterId, vmId: v.id })) }).then((r) => r.body);
  const Z = { ended: 0, standardEnded: 0, notLatestMinor: 0 };
  const back = await pv('auto', [a, c]);   // a 는 경고로 돌아오고 c 는 다시 어플라이언스로 빠진다
  assert.deepEqual([back.before, back.out, back.in], [back.after, { ...Z, ended: 1 }, { ...Z, ended: 1 }]);
  const one = await pv('auto', [a]);
  assert.deepEqual([one.out, one.in, one.after.ended - one.before.ended], [Z, { ...Z, ended: 1 }, 1]);
  assert.deepEqual([(await pv('auto', [s])).out, (await pv('auto', [s])).in], [Z, Z], '지원 중인 VM 은 경고 수에 영향이 없다');
});

test('F12 상태 함수 — 목록과 Summary 가 같은 답을 낸다(무작위 · 세기만 하는 쪽이 저장소를 덜 묻는다)', () => {
  const r = rng(42); const pick = (a) => a[Math.floor(r() * a.length)]; const labels = [null, ...Object.values(L)];
  let changed = 0;
  for (let i = 0; i < 4000; i += 1) {
    const at = NOW - Math.floor(r() * 500) * DAY; const seen = pick(labels);
    const e = { vcenterId: 'vc-1', uuid: 'u', nature: pick(['appliance', 'general']), at, ...(r() < 0.3 ? { reviewedAt: at + Math.floor(r() * 100) * DAY } : {}), ...(seen ? { seenOs: seen, seenOsSrc: pick(['tools', 'guest']) } : {}) };
    const label = pick(labels); const cur = r() < 0.8 ? { auto: pick(['appliance', 'general', null]), label, src: label ? pick(['tools', 'guest']) : null } : null;
    const rows = r() < 0.15 ? undefined : Array.from({ length: Math.floor(r() * 3) }, (_, k) => ({ at: at + (k + 1) * DAY, prev_at: at + k * DAY - H, src: 'tools', from_label: pick(labels), to_label: pick(labels) }));
    const why = pick(['missing', 'uuidUnread', 'unread', 'dupKey', 'vcRemoved', 'restNoKey', 'mockVc']);
    const o = { cur, presenceOf: () => ({ vm: null, present: why === 'missing' || why === 'vcRemoved' ? false : null, why }), changesOf: () => rows, now: NOW };
    const full = natureStateOf(e, o); const brief = natureStateOf(e, { ...o, detail: false });
    assert.deepEqual([brief.state, brief.why], [full.state, full.why], JSON.stringify([e, cur, rows]));
    if (full.osChange) changed += 1;
    // 모르는 것을 정상이라 하지 않는다
    if (full.state === 'ok') assert.ok(cur && cur.auto && cur.auto !== e.nature && !full.osChange && !full.osChangeUnread);
  }
  assert.ok(changed > 300, String(changed));
});

test('F13 VM 목록(함수) — 지정 목록에만 쓰는 칸은 달라고 할 때만 싣는다(일반 응답에 고유 ID · 본 OS 를 흘리지 않는다) · 점검 카드도 저장된 제품 정보로', () => {
  const v = vm('vc-1:a', 'a', C7); const natures = new Map([[natureKey('vc-1', v.instanceUuid), { vcenterId: 'vc-1', uuid: v.instanceUuid, nature: 'appliance', at: NOW }]]);
  const vcs = [{ id: 'vc-1', name: 'x', status: 'connected' }];
  const plain = buildOsActualVms([v], vcs, { now: NOW, natures }).items[0]; const rich = buildOsActualVms([v], vcs, { now: NOW, natures, manualSeen: true }).items[0];
  assert.deepEqual([plain.uuid, plain.osLabel, plain.osSrc], [undefined, undefined, undefined]);
  assert.deepEqual([rich.uuid, rich.osLabel, rich.osSrc], [v.instanceUuid, 'centos|7|', 'tools']);
  const d = vm('vc-1:d', 'd', C7, { unread: true }); const row = { vapp_name: 'P', vapp_vendor: null, vapp_version: null };
  const n = (latestOf) => buildOsProbe([d], vcs, [], { now: NOW, latestOf }).classify.summary.appliance;
  assert.deepEqual([n(() => row), n(null), n(() => { throw new Error('locked'); })], [1, 0, 0]);
});

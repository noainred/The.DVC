// v3.95 — 비밀번호 일괄 변경 '미구현으로 남긴 것' 구현의 회귀 시험.
//   ① 공통 값 갱신 3곳(게스트 공용 계정 · 게스트 조사 작업 계정 · iDRAC 공통 계정) ② 다른 접근 경로 표시(안정성 5번) ③ 도는 회차 · 엣지 묶음을 업그레이드가 기다린다.
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { stripComments } from './_stripComments.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwleft95-'));
process.env.CONFIG_DIR = tmp;
delete process.env.DATA_SOURCE;
process.env.SSRF_ALLOW_LOOPBACK = 'true';
const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));

const O = await import('../src/pwrotate/ops.js');
const R = await import('../src/pwrotate/runner.js');
const X = await import('../src/pwrotate/exec.js');
const E = await import('../src/pwrotate/edgeOps.js');
const Lg = await import('../src/pwrotate/ledger.js');
const C = await import('../src/pwrotate/credsync.js');
const T = await import('../src/pwrotate/targets.js');
const IF = await import('../src/pwrotate/inflight.js');
const W = await import('../src/agent/pwrotateWorker.js');
const UPG = await import('../src/upgrade/manager.js');
const G = await import('../src/gpu/settings.js');
const AG = await import('../src/central/agentGpuGuestConfig.js');
const GS = await import('../src/security/guestScanScheduler.js');
const { config } = await import('../src/config.js');

/* ── 가짜 통로 · 회차 ── */
let gate = null;   // 걸어 두면 통로 열기가 그 약속을 기다린다
const fakeCh = () => ({
  ssh: {
    kind: 'ssh',
    async open() { if (gate) await gate; return { login: 'unreachable' }; },
    async validate() { return 'unknown'; },
  },
});
function rowsOf(keys, { corp = 'vcA', kind = 'vm-linux', channel = 'ssh', exec = 'local' } = {}) {
  return keys.map((key, i) => ({ key, kind, family: kind === 'idrac' ? 'device' : /windows/.test(kind) ? 'windows' : 'linux', channel, noChannel: '', name: `srv-${i}`, hostName: `srv-${i}`, ip: `10.9.0.${i + 1}`, port: 22, corp, corpName: corp, vcenterId: corp, datacenterId: '', exec, ad: 'unknown', adDc: null, laps: null, source: 'test', account: kind === 'idrac' ? 'root' : '' }));
}
const mkOp = (name, rows, extra = {}) => O.createOp({ campaign: name, kind: 'os', method: 'single', singleScope: 'all', candidates: ['Old#Pass1'], accounts: { linuxLogin: ['root'] }, pilotCount: 5, ...extra }, { by: 'alice', _targets: { rows } });
const resetRun = () => { gate = null; X._setChannelsForTest(fakeCh); E._resetForTest(); R._resetRunnerForTest(); IF._resetPwrotateInflightForTest(); };
async function verifyInLedger(op, campaign, key, account, value) {
  await Lg.planValues(op.id, campaign, [{ key, account, value, name: key, ip: '', corp: 'vcA', kind: 'vm-linux' }], { by: 'alice' });
  await Lg.markSent(op.id, key, account);
  assert.equal((await Lg.commitVerified(op.id, campaign, key, account, {})).ok, true);
}
const vm = (vc, n, o = {}) => ({ id: `${vc}:vm-${n}`, vcenterId: vc, name: `vm${n}`, guestOS: 'Rocky Linux 9 (64-bit)', powerState: 'POWERED_ON', toolsStatus: 'RUNNING', ...o });
// OS 분기의 서버 등록부 쪽은 이 시험의 관심사가 아니다 — 빈 등록부로
const OS_BASE = { bmstor: { registryLoadError: () => null, listBmServersRaw: () => [] }, keyStore: { keyStoreLoadError: () => null, accountById: () => null, accountFamily: () => 'linux' }, refs: { effectiveAccountOf: () => null }, saveAccountChecked: async () => ({ ok: true }) };
const NO_SCANS = { guestScansReadError: () => null, guestScansUndecryptable: () => 0, guestScanCredJobs: () => [], setGuestScanPassword: () => ({ ok: true }) };
const NO_GPU = { gpu: { gpuGuestSettingsLoadError: () => null, loadGpuGuestSettings: () => ({ vcenters: {} }), saveGpuGuestSettings: () => {} }, agentGpu: { gpuGuestConfigLoadError: () => null, listAssignedGpuGuestAgents: () => [], getAssignedGpuGuest: () => null, setAssignedGpuGuest: () => {} } };

/* ── ① 게스트 공용 계정 ── */
test('게스트 공용 계정 — 그 vCenter 에서 그 계정을 쓰는 VM 이 전부(꺼진 VM 포함) 같은 새 값으로 검증된 단일 비밀번호 회차만 갱신한다', async () => {
  resetRun();
  const NEW = 'New#Guest-Value1';
  const vms = [vm('vcA', 1), vm('vcA', 2), vm('vcA', 3, { powerState: 'POWERED_OFF' }), vm('vcA', 4, { guestOS: 'Microsoft Windows Server 2022' }),
    vm('vcA', 5, { template: true }), vm('vcA', 6, { name: 'vCLS-11' }), vm('vcA', 7),                // 7 은 VM 별 다른 계정
    vm('vcB', 1), vm('vcB', 2), vm('vcC', 1), vm('vcE', 1)];
  const central = { vcenters: {
    vcA: { username: 'Root', password: 'old', winUsername: 'Administrator', winPassword: 'old',
      vms: { 'vcA:vm-1': { username: 'root', password: NEW }, 'vcA:vm-2': { username: 'root', password: '', passwordless: true }, 'vcA:vm-7': { username: 'svc', password: 'x' } } },
    vcB: { username: 'root', password: 'old' },
    vcD: { username: 'root', password: 'old' },                                                         // 스냅샷에 VM 이 없는 vCenter
    vcE: { username: 'root', password: '' },                                                            // 저장 비밀번호가 없다
  } };
  const edgeCopy = { vcenters: { vcC: { username: 'root', password: 'old' } } };
  const saved = [];
  const deps = (over = {}) => ({ ...OS_BASE, guestScans: NO_SCANS,
    store: { get: () => ({ vms: structuredClone(vms) }) },
    gpu: { gpuGuestSettingsLoadError: () => null, loadGpuGuestSettings: () => structuredClone(central), saveGpuGuestSettings: (p) => { saved.push(['central', p]); } },
    agentGpu: { gpuGuestConfigLoadError: () => null, listAssignedGpuGuestAgents: () => [{ agent: 'edge-c' }], getAssignedGpuGuest: (a) => (a === 'edge-c' ? structuredClone(edgeCopy) : null), setAssignedGpuGuest: (a, p) => { saved.push([a, p]); return {}; } },
    ...over });
  const keys = vms.map((v) => `vm:${v.id}`);
  const op = await mkOp('게스트 단일', rowsOf(keys));
  // vcA Linux: vm-1 · vm-2 만 검증(꺼진 vm-3 은 아님) → 낡음 · vcA Windows: vm-4 검증 → 갱신 · vcB: 한 대만 → 낡음 · vcC(엣지 배포 사본): 전부 → 갱신
  // vcE: 계정 이름만 있고 저장 비밀번호가 없다 — 전부 검증됐어도 없던 저장 값을 만들지 않는다
  for (const k of ['vm:vcA:vm-1', 'vm:vcA:vm-2', 'vm:vcB:vm-1', 'vm:vcC:vm-1', 'vm:vcE:vm-1']) await verifyInLedger(op, '게스트 단일', k, 'root', NEW);
  await verifyInLedger(op, '게스트 단일', 'vm:vcA:vm-4', 'Administrator', NEW);
  let r = await C.syncSharedForOp(op.id, { by: 'alice', _deps: deps() });
  assert.deepEqual(r.guestShared, { updated: 2, stale: 2, failed: 0 });
  assert.deepEqual(r.errors, [], '이 회차가 건드리지 않은 vCenter(vcD — 스냅샷에 VM 없음)는 확인 못 함으로 세지 않는다');
  assert.deepEqual(saved, [['central', { vcenters: { vcA: { winPassword: NEW } } }], ['edge-c', { vcenters: { vcC: { password: NEW } } }]], '계정 이름은 보내지 않는다(바뀌면 저장소가 비밀번호를 버린다) · 엣지 위임 vCenter 는 배포 사본에');
  assert.match(C.sharedSyncNote(r), /게스트 공용 계정 — 갱신 2 · 건너뜀 2/);
  assert.equal(JSON.stringify(r).includes(NEW), false, '요약에 값이 없다');
  // 꺼진 VM 까지 검증되면 Linux 공용도 갱신 — 공용과 이름 · 값이 같아진 VM 전용 항목은 지운다(비밀번호 없는 계정 표지 · 다른 계정 항목은 그대로)
  saved.length = 0;
  await verifyInLedger(op, '게스트 단일', 'vm:vcA:vm-3', 'root', NEW);
  r = await C.syncSharedForOp(op.id, { _deps: deps() });
  assert.deepEqual(saved.find((x) => x[1].vcenters.vcA?.password), ['central', { vcenters: { vcA: { password: NEW, vms: { 'vcA:vm-1': null } } } }]);
  assert.equal(r.guestShared.updated, 3); assert.equal(r.guestShared.stale, 1);
  // 저장이 던지면 갱신으로 세지 않는다 · 설정을 못 읽었으면 건드리지 않고 오류로
  r = await C.syncSharedForOp(op.id, { _deps: deps({ gpu: { ...deps().gpu, saveGpuGuestSettings: () => { throw Object.assign(new Error('x'), { code: 'settings-unreadable' }); } } }) });
  assert.equal(r.guestShared.failed, 2); assert.equal(r.guestShared.updated, 1);
  saved.length = 0;
  r = await C.syncSharedForOp(op.id, { _deps: deps({ gpu: { ...deps().gpu, gpuGuestSettingsLoadError: () => ({ reason: 'x' }) }, agentGpu: { ...deps().agentGpu, gpuGuestConfigLoadError: () => ({ reason: 'x' }) } }) });
  assert.deepEqual(r.guestShared, { updated: 0, stale: 0, failed: 0 }); assert.equal(saved.length, 0); assert.ok(r.errors.includes('registry-unreadable'));
  await R.closeOp(op.id, { cancel: true });
  // 단일 비밀번호 방식이 아니면(서버마다 다른 값) 전부 검증됐어도 갱신하지 않는다
  saved.length = 0;
  const op2 = await mkOp('게스트 무작위', rowsOf(['vm:vcC:vm-1']), { method: 'random' });
  await verifyInLedger(op2, '게스트 무작위', 'vm:vcC:vm-1', 'root', NEW);
  r = await C.syncSharedForOp(op2.id, { _deps: deps() });
  assert.deepEqual(r.guestShared, { updated: 0, stale: 1, failed: 0 }); assert.equal(saved.length, 0);
  await R.closeOp(op2.id, { cancel: true });
});

test('게스트 공용 계정 — 검증 직후 VM 전용 항목 만들기: Windows VM 이 Linux 공용 계정으로 풀린 조합에는 만들지 않는다(도구들이 쓰지 않는 조합)', async () => {
  G.saveGpuGuestSettings({ vcenters: { vcW: { enabled: true, username: 'root', password: 'Old#1' } } });
  const win = { key: 'vm:vcW:vm-1', vcenterId: 'vcW', family: 'windows' };
  assert.deepEqual(await C.storedUses(win, 'root'), [], '쓰는 곳으로 세지 않는다');
  let r = await C.syncStored(win, 'root', 'New#1');
  assert.deepEqual(r.updated, []);
  assert.equal(G.loadGpuGuestSettings().vcenters.vcW.vms?.['vcW:vm-1'], undefined, '전용 항목을 만들면 Linux 계정이 그 Windows VM 에 쓰이기 시작한다');
  assert.equal((await C.syncStored(win, 'root', 'New#1', { match: 'host' })).skipped[0].code, 'not-found');
  // Linux VM 은 예전 그대로 전용 항목으로 적는다 · Windows 공용 계정이 있으면 Windows VM 도 적는다
  r = await C.syncStored({ key: 'vm:vcW:vm-2', vcenterId: 'vcW', family: 'linux' }, 'root', 'New#1');
  assert.deepEqual(r.updated, ['gpu-guest']);
  G.saveGpuGuestSettings({ vcenters: { vcW: { winUsername: 'Administrator', winPassword: 'Old#W' } } });
  r = await C.syncStored(win, 'Administrator', 'New#W');
  assert.deepEqual(r.updated, ['gpu-guest']);
  C.flushGuestCopies();   // v3.116(B1): 자기 설정도 모아서 쓴다 — 비운 뒤에 파일에 있다
  assert.equal(G.loadGpuGuestSettings().vcenters.vcW.vms['vcW:vm-1'].password, 'New#W');
});

/* ── ① 게스트 조사 작업 계정 ── */
test('게스트 조사 작업 계정 — 작업의 vCenter · OS 쪽 VM 이 전부 검증됐을 때만 그 작업의 비밀번호만 바꾼다(다른 칸 · 계정이 바뀐 작업은 그대로)', async () => {
  resetRun();
  const NEW = 'New#Scan-Value1';
  const vms = [vm('vcS', 1), vm('vcS', 2, { guestOS: 'Microsoft Windows Server 2019' }), vm('vcT', 1), vm('vcT', 2)];
  const jobs = [{ id: 'j1', vcenterId: 'vcS', os: 'linux', guestUser: 'root' }, { id: 'j2', vcenterId: 'vcS', os: 'all', guestUser: 'root' }, { id: 'j3', vcenterId: 'vcT', os: 'all', guestUser: 'root' }, { id: 'j4', vcenterId: 'vcNone', os: 'all', guestUser: 'root' }];
  const set = [];
  const deps = (over = {}) => ({ ...OS_BASE, ...NO_GPU, store: { get: () => ({ vms: structuredClone(vms) }) },
    guestScans: { ...NO_SCANS, guestScanCredJobs: () => structuredClone(jobs), setGuestScanPassword: (id, user, v) => { set.push([id, user, v]); return { ok: true }; }, ...over } });
  const op = await mkOp('조사 단일', rowsOf(vms.map((v) => `vm:${v.id}`)));
  // j1(vcS · Linux): vm-1 검증 → 갱신 · j2(vcS · 전부): Windows VM 은 root 로 검증되지 않았다 → 낡음 · j3(vcT): 한 대만 → 낡음 · j4: 스냅샷에 VM 없음 → 세지 않음
  for (const k of ['vm:vcS:vm-1', 'vm:vcT:vm-1']) await verifyInLedger(op, '조사 단일', k, 'root', NEW);
  let r = await C.syncSharedForOp(op.id, { _deps: deps() });
  assert.deepEqual(r.guestScans, { updated: 1, stale: 2, failed: 0 });
  assert.deepEqual(set, [['j1', 'root', NEW]]);
  assert.match(C.sharedSyncNote(r), /게스트 조사 작업 계정 — 갱신 1 · 건너뜀 2/);
  r = await C.syncSharedForOp(op.id, { _deps: deps({ setGuestScanPassword: () => ({ ok: false, code: 'other-account' }) }) });
  assert.deepEqual(r.guestScans, { updated: 0, stale: 3, failed: 1 });
  r = await C.syncSharedForOp(op.id, { _deps: deps({ guestScansUndecryptable: () => 2 }) });
  assert.deepEqual(r.guestScans, { updated: 0, stale: 0, failed: 0 }); assert.ok(r.errors.includes('registry-unreadable'));
  await R.closeOp(op.id, { cancel: true });
});

test('게스트 조사 작업 — 비밀번호 전용 저장(실제 저장소): 이름 · 종류 · vCenter · 주기는 그대로 · 계정이 다르면 거절 · 계정 없는 작업은 목록에 없다', () => {
  const a = GS.saveGuestScan({ name: '로그인 실패 조사', type: 'net-issues', vcenterId: 'vcS', os: 'linux', intervalMin: 1440, days: 30, maxVms: 50, enabled: false, guestUser: 'root', guestPass: 'Old#Scan1' });
  const b = GS.saveGuestScan({ name: '공용 계정 작업', vcenterId: 'vcS' });
  assert.deepEqual(GS.guestScanCredJobs(), [{ id: a.id, vcenterId: 'vcS', os: 'linux', guestUser: 'root' }], '비밀번호는 싣지 않는다 · 계정 없는 작업(공용 계정 사용)은 없다');
  assert.deepEqual(GS.setGuestScanPassword(a.id, 'root', 'New#Scan1'), { ok: true });
  const after = GS.listGuestScans().find((x) => x.id === a.id);
  assert.deepEqual([after.name, after.type, after.vcenterId, after.os, after.intervalMin, after.days, after.maxVms, after.enabled], ['로그인 실패 조사', 'net-issues', 'vcS', 'linux', 1440, 30, 50, false]);
  const disk = fs.readFileSync(path.join(tmp, 'guest-scans.json'), 'utf8');
  assert.equal(disk.includes('New#Scan1'), false, '봉인해서 쓴다'); assert.equal(disk.includes('Old#Scan1'), false);
  assert.equal(GS.setGuestScanPassword(a.id, 'admin', 'x1').code, 'other-account');
  assert.equal(GS.setGuestScanPassword(b.id, '', 'x1').code, 'other-account', '계정 없는 작업에 비밀번호를 만들지 않는다');
  assert.equal(GS.setGuestScanPassword('nope', 'root', 'x1').code, 'not-found');
  assert.equal(GS.setGuestScanPassword(a.id, 'root', '').code, 'no-value');
});

/* ── ① iDRAC 공통 계정 ── */
test('iDRAC 공통 계정 — 사본을 둔 장비(지금 등록부에 있는 Dell)가 전부 같은 새 값으로 검증됐을 때만 갱신(지워진 사본 id 는 세지 않는다 · 계정을 바꾼 장비는 검증 안 됨)', async () => {
  resetRun();
  const NEW = 'New#IdracAcc-1';
  const devs = [{ id: 'd1', host: 'https://10.3.0.1', username: 'root' }, { id: 'd2', host: 'https://10.3.0.2', username: 'ROOT' }, { id: 'd3', host: 'https://10.3.0.3', username: 'root' },
    { id: 'd4', host: 'https://10.3.0.4', username: 'root' }, { id: 'd5', host: 'https://10.3.0.5', username: 'other' }, { id: 'd6', host: 'https://10.3.0.6', username: 'Administrator', vendor: 'hpe' }, { id: 'om', host: 'https://10.3.0.9', username: 'root', type: 'ome' }];
  const accounts = [{ id: 'a1', kind: 'idrac', username: 'root', password: 'old', copies: ['d1', 'd2', 'gone', 'd6', 'om'] }, { id: 'a2', kind: 'idrac', username: 'root', password: 'old', copies: ['d3', 'd4'] },
    { id: 'a3', kind: 'idrac', username: 'root', password: 'old', copies: ['d5'] }, { id: 'a4', kind: 'os', username: 'root', password: 'old', copies: ['d1'] }, { id: 'a5', kind: 'idrac', username: 'root', password: 'old', copies: ['gone'] }];
  const saved = []; const marks = [];
  const deps = (over = {}) => ({
    scanRanges: { scanRangesLoadError: () => null, listScanRanges: () => [], getScanRangeRaw: () => null, saveScanRanges: () => ({ ok: true }) },
    idrac: { registryLoadError: () => null, loadRegistry: () => structuredClone(devs), isHpeEntry: (s) => s.vendor === 'hpe', makeScanReplaceScope: () => () => false },
    refs: { markIdracCopies: (o) => { marks.push(o); return { ok: true }; } },
    keyStore: { keyStoreLoadError: () => null, listAccountsRaw: () => structuredClone(accounts), saveAccount: (b, o) => { saved.push([b, o]); return { ok: true, copiesStale: 2 }; }, ...over } });
  const op = await O.createOp({ campaign: '계정 단일', kind: 'idrac', method: 'single', singleScope: 'all', candidates: ['Old#Pass1'], pilotCount: 5 }, { by: 'alice', _targets: { rows: rowsOf(devs.map((d) => `idrac:${d.id}`), { kind: 'idrac', channel: 'idrac' }).map((r, i) => ({ ...r, ip: devs[i].host })) } });
  for (const k of ['idrac:d1', 'idrac:d2', 'idrac:d3']) await verifyInLedger(op, '계정 단일', k, 'root', NEW);
  await verifyInLedger(op, '계정 단일', 'idrac:d5', 'other', NEW);
  let r = await C.syncSharedForOp(op.id, { by: 'alice', _deps: deps() });
  // a1: d1 · d2 검증(HPE · OME · 지워진 id 는 세지 않는다) → 갱신 · a2: d4 미검증 → 낡음 · a3: 장비 계정이 다르다 → 이 값으로 검증된 장비가 없다(세지 않는다 — 스캔 대역과 같은 규칙) · a4: OS 계정 — 이 길로 쓰지 않는다 · a5: 남은 사본 없음
  assert.deepEqual(r.idracAccounts, { updated: 1, stale: 1, failed: 0 });
  assert.deepEqual(saved, [[{ id: 'a1', password: NEW }, { by: 'alice' }]]); assert.deepEqual(marks, [{ accountId: 'a1', clear: ['gone', 'd6', 'om'] }], '이 회차가 바꾸지 않은 사본(HPE 등)의 표지를 지운다 — 온보딩 적용이 새 값으로 덮지 않게(2026-12-22)');
  assert.match(C.sharedSyncNote(r), /iDRAC 공통 계정 — 갱신 1 · 건너뜀 1/); assert.equal(JSON.stringify(r).includes(NEW), false);
  r = await C.syncSharedForOp(op.id, { _deps: deps({ saveAccount: () => ({ ok: true, droppedSecrets: ['password'] }) }) });
  assert.deepEqual(r.idracAccounts, { updated: 0, stale: 2, failed: 1 }, '저장소가 비밀번호를 버렸다고 답하면 갱신이 아니다');
  r = await C.syncSharedForOp(op.id, { _deps: deps({ keyStoreLoadError: () => ({ reason: 'x' }) }) });
  assert.deepEqual(r.idracAccounts, { updated: 0, stale: 0, failed: 0 }); assert.ok(r.errors.includes('registry-unreadable'));
  await R.closeOp(op.id, { cancel: true });
});

/* ── ② 다른 접근 경로 ── */
test('다른 접근 경로 — VM 은 vCenter 수집 상태로, 물리 · ESXi 는 등록된 iDRAC(이름 · 호스트 이름 · 서비스 태그)으로. 못 읽은 것은 찾지 못함이 아니라 확인 못 함', () => {
  const vcenters = [{ id: 'vc1', name: 'A' }, { id: 'vc2', name: 'B' }, { id: 'vc3', name: 'C' }, { id: 'vc4', name: 'D' }];
  const execMap = new Map(vcenters.map((v) => [v.id, { where: 'local' }]));
  const vcState = new Map([['vc1', { status: 'ok', stale: false }], ['vc2', { status: 'unreachable', stale: true }], ['vc3', { status: 'maintenance' }]]);
  const idracAlt = [
    { name: 'bm-app-01', hostNames: ['esx01.corp.example'], serviceTag: 'ABC1234', vcenterId: 'vc1' },
    { name: 'bm-other-corp', hostNames: [], vcenterId: 'vc2' },
    { name: 'bm-nocorp', hostNames: [] },
    { name: 'ome-1', type: 'ome', hostNames: ['bm-ome-managed'] },
    { name: 'generic', serviceTag: 'To Be Filled By O.E.M.', vcenterId: 'vc1' },
  ];
  const vms = [{ id: 'vc1:vm-1', vcenterId: 'vc1', name: 'v1', guestOS: 'Rocky Linux', powerState: 'POWERED_ON', toolsStatus: 'RUNNING' }, { id: 'vc2:vm-1', vcenterId: 'vc2', name: 'v2', guestOS: 'Rocky Linux', powerState: 'POWERED_ON', toolsStatus: 'RUNNING' },
    { id: 'vc3:vm-1', vcenterId: 'vc3', name: 'v3', guestOS: 'Rocky Linux', powerState: 'POWERED_ON', toolsStatus: 'RUNNING' }, { id: 'vc4:vm-1', vcenterId: 'vc4', name: 'v4', guestOS: 'Rocky Linux', powerState: 'POWERED_ON', toolsStatus: 'RUNNING' },
    { id: 'vc1:vm-2', vcenterId: 'vc1', name: 'tpl', guestOS: 'Rocky Linux', template: true }];
  const bm = [{ id: 'b1', name: 'BM-APP-01.corp.example', host: '10.5.0.1', os: 'linux', vcenterId: 'vc1' }, { id: 'b2', name: 'bm-other-corp', host: '10.5.0.2', os: 'linux', vcenterId: 'vc1' },
    { id: 'b3', name: 'bm-nocorp', host: '10.5.0.3', os: 'windows', vcenterId: 'vc2' }, { id: 'b4', name: 'bm-ome-managed', host: '10.5.0.4', os: 'linux', vcenterId: 'vc1' }, { id: 'b5', name: 'bm-app-01', host: '10.5.0.5', os: 'linux', vcenterId: '' }];
  const alt = (rows) => Object.fromEntries(rows.map((r) => [r.key, r.alt]));
  let rows = T.composeTargets({ kind: 'os', vms, vcenters, execMap, bm, idracAlt, vcState });
  assert.deepEqual(alt(rows), {
    'vm:vc1:vm-1': 'vc-console', 'vm:vc2:vm-1': 'unknown', 'vm:vc3:vm-1': 'unknown', 'vm:vc4:vm-1': 'unknown', 'vm:vc1:vm-2': '',
    'bm:b1': 'idrac',      // 이름(대소문자 · 도메인 붙은 꼴) → 짧은 이름으로 잇는다
    'bm:b2': 'none',       // 같은 이름의 iDRAC 이 다른 법인에만 있다 — 잇지 않는다
    'bm:b3': 'idrac',      // iDRAC 쪽에 법인이 없으면 이름만으로
    'bm:b4': 'none',       // OME 는 그 장비의 콘솔이 아니다
    'bm:b5': 'idrac',      // 서버 쪽에 법인이 없으면 이름만으로
  });
  // iDRAC 등록부를 못 읽었으면(null) 물리 서버는 전부 확인 못 함 — 찾지 못함으로 단정하지 않는다
  rows = T.composeTargets({ kind: 'os', vms: [], vcenters, execMap, bm, idracAlt: null, vcState });
  assert.deepEqual([...new Set(rows.map((r) => r.alt))], ['unknown']);
  assert.deepEqual([...new Set(T.composeTargets({ kind: 'os', vms, vcenters, execMap, bm: [] }).filter((r) => !/vm-2$/.test(r.key)).map((r) => r.alt))], ['unknown'], '수집 상태를 받지 못했으면 VM 도 확인 못 함');
  // ESXi: 호스트 이름 · 서비스 태그(태그 꼴만 — 공통 문구로 잇지 않는다)
  const hosts = [{ id: 'vc1:host-1', vcenterId: 'vc1', name: 'esx01.corp.example' }, { id: 'vc1:host-2', vcenterId: 'vc1', name: 'esx02.corp.example', serviceTag: 'abc1234' },
    { id: 'vc1:host-3', vcenterId: 'vc1', name: 'esx03.corp.example', serviceTag: 'To Be Filled By O.E.M.' }, { id: 'vc2:host-1', vcenterId: 'vc2', name: 'esx01.corp.example' }];
  rows = T.composeTargets({ kind: 'esxi', hosts, vcenters, execMap, idracAlt, vcState });
  assert.deepEqual(alt(rows), { 'esxi:vc1:host-1': 'idrac', 'esxi:vc1:host-2': 'idrac', 'esxi:vc1:host-3': 'none', 'esxi:vc2:host-1': 'none' });
  // iDRAC 회차의 행에는 해당 없음('')
  rows = T.composeTargets({ kind: 'idrac', vcenters, execMap, idrac: [{ id: 'd1', host: 'https://10.3.0.1', username: 'root' }], idracAlt, vcState });
  assert.equal(rows[0].alt, '');
  // 행마다 등록부를 돌지 않는다(2만 행 · iDRAC 5천) — 넉넉한 상한으로 제곱 시간을 막는다
  const bigI = Array.from({ length: 5000 }, (_, i) => ({ name: `big-${i}`, hostNames: [`h${i}.x.example`], vcenterId: 'vc1' }));
  const bigB = Array.from({ length: 20000 }, (_, i) => ({ id: `g${i}`, name: `big-${i % 6000}`, host: `10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`, port: 22 + (i >> 16), os: 'linux', vcenterId: 'vc1' }));
  const t0 = process.hrtime.bigint();
  rows = T.composeTargets({ kind: 'os', vcenters, execMap, bm: bigB, idracAlt: bigI, vcState });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.equal(rows.filter((r) => r.alt === 'idrac').length, rows.filter((r) => Number(r.name.slice(4)) < 5000).length);
  assert.ok(ms < 3000, `2만 행 조립 ${ms.toFixed(0)}ms`);
});

test('다른 접근 경로 — 회차 대상 · 대상 화면 응답에 실린다(값은 코드만)', async () => {
  resetRun();
  const rows = rowsOf(['bm:z1', 'bm:z2'], { kind: 'bm-linux' }); rows[0].alt = 'idrac'; rows[1].alt = 'none';
  const op = await mkOp('경로', rows);
  const list = await O.listOpTargets(op.id, {});
  assert.deepEqual((list.rows || list).map((t) => t.alt).sort(), ['idrac', 'none']);
  await R.closeOp(op.id, { cancel: true });
  const src = stripComments(fs.readFileSync(path.join(SRC, 'pwrotate/views.js'), 'utf8'));
  assert.match(src, /alt: r\.alt \|\| ''/);
});

/* ── ③ 업그레이드 대기 ── */
const pw = () => UPG.restartBlockers({ all: [], queued: [] }).filter((x) => x.kind === 'pwrotate');
test('업그레이드 대기 — 도는 회차 단계는 자동 적용 · 중앙 push 보류 목록에 있고, 끝나면 빠진다(대상 이름 · 계정은 싣지 않는다)', async () => {
  resetRun();
  assert.deepEqual(pw(), []);
  let open; gate = new Promise((r) => { open = r; });
  const op = await mkOp('대기', rowsOf(['bm:w1'], { kind: 'bm-linux' }));
  const run = await R.startPrecheck(op.id, { all: true });
  const b = pw();
  assert.equal(b.length, 1, JSON.stringify(b));
  assert.equal(b[0].key, `pwrotate:run:${op.id}`); assert.equal(b[0].resumable, false); assert.equal(b[0].label, '비밀번호 변경 회차(사전 점검 단계)'); assert.ok(Number.isSafeInteger(b[0].since));
  open(); await run.done;
  assert.deepEqual(pw(), [], '끝나면 목록에서 빠진다');
  await R.closeOp(op.id, { cancel: true });
  const src = stripComments(fs.readFileSync(path.join(SRC, 'upgrade', 'manager.js'), 'utf8'));
  assert.match(src, /return \[[^\n]*\.\.\.pwrotateWork\(\)[,\]]/, '자동 적용 · 중앙 push 보류가 같은 목록(restartBlockers)');
  assert.match(src, /NON_SCAN_KINDS = new Set\(\[[^\]]*'pwrotate'/, '스캔 재개 문구에 넣지 않는다(자동으로 이어 돌지 않는다)');
  assert.match(src, /x\.kind === 'pwrotate'/, '상한을 넘겨 적용할 때의 안내 문구');
});

test('업그레이드 대기 — 엣지 워커는 묶음을 실행해 회신을 끝낼 때까지만 목록에 있다(인출을 기다리는 동안 · 빈 인출은 없다)', async () => {
  resetRun(); W._resetPwRotateWorkerForTest();
  let open; let jobs = []; const seen = { during: null, posted: null, postedBlockers: null };
  const srv = http.createServer((req, res) => {
    if (req.method === 'GET') { const ops = jobs; jobs = []; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ ops })); return; }
    const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => {
      let buf = Buffer.concat(chunks); if (req.headers['content-encoding'] === 'gzip') buf = zlib.gunzipSync(buf);
      seen.posted = JSON.parse(buf.toString('utf8')); seen.postedBlockers = pw().length;   // 회신을 받는 순간에도 아직 목록에 있다(회신이 끝나야 빠진다)
      res.setHeader('Content-Type', 'application/json'); res.end('{"ok":true}');
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const prevUrl = config.agent.centralUrl; const prevName = config.agent.name;
  config.agent.centralUrl = `http://127.0.0.1:${srv.address().port}`; config.agent.name = 'edge-t';
  try {
    assert.equal((await W.runPwRotateWorkerOnce()).ops, 0); assert.deepEqual(pw(), [], '빈 인출');
    gate = new Promise((r) => { open = r; });
    jobs = [{ id: 'job-1', kind: 'precheck', ttlMs: 60_000, concurrency: 1, args: { targets: [{ key: 'bm:e1', kind: 'bm-linux', family: 'linux', channel: 'ssh', host: '10.9.9.1', port: 22, accounts: ['root'] }] }, secretArgs: { targets: { 'bm:e1': { tries: [{ account: 'root', value: 'x' }] } } } }];
    const p = W.runPwRotateWorkerOnce();
    for (let i = 0; i < 200 && !pw().length; i++) await new Promise((r) => setTimeout(r, 10));
    seen.during = pw();
    open(); const last = await p;
    assert.equal(seen.during.length, 1, JSON.stringify(seen.during));
    assert.equal(seen.during[0].key, 'pwrotate:edge:job-1'); assert.equal(seen.during[0].label, '비밀번호 변경 대행(사전 점검 1대)');
    assert.equal(last.ok, true); assert.equal(seen.posted.id, 'job-1'); assert.equal(seen.postedBlockers, 1);
    assert.deepEqual(pw(), []);
  } finally { config.agent.centralUrl = prevUrl; config.agent.name = prevName; await new Promise((r) => srv.close(r)); resetRun(); }
});

test('업그레이드 대기 — 기록 모듈은 의존이 없고(러너 · 워커가 적는다) 모르는 종류 글자를 문구에 싣지 않는다', () => {
  IF._resetPwrotateInflightForTest();
  IF.noteRunStart('op-x', '<b>evil', 5); IF.noteEdgeJobStart('j-x', 'rm -rf', -3, 7);
  assert.deepEqual(IF.runningPwrotateWork().map((x) => [x.key, x.label, x.since]), [['pwrotate:run:op-x', '비밀번호 변경 회차(작업 단계)', 5], ['pwrotate:edge:j-x', '비밀번호 변경 대행(작업)', 7]]);
  IF.noteRunEnd('op-x'); IF.noteEdgeJobEnd('j-x');
  assert.deepEqual(IF.runningPwrotateWork(), []);
  const src = stripComments(fs.readFileSync(path.join(SRC, 'pwrotate/inflight.js'), 'utf8'));
  assert.equal(/\bimport\b/.test(src), false);
});

/* ── 반증 1회차 반영(C1 ~ C7) ── */
test('반증 C1 · C2 — 엣지 위임 vCenter: 검증된 VM 의 전용 항목을 중앙 배포 사본에도 적어 엣지의 pull 병합이 지우지 않는다 · 공용 값을 갱신할 때 이름이 같은 전용 항목은 값과 무관하게 지운다(실제 저장소)', async () => {
  resetRun();
  const NEW = 'New#Edge-Value1';
  AG.setAssignedGpuGuest('edge-r', { vcenters: { vcR: { enabled: true, username: 'root', password: 'Old#Shared1', winUsername: 'Administrator', winPassword: 'Old#Win1', vms: { 'vcR:vm-9': { username: 'svc', password: 'Svc#1' } } } } });
  // ① 검증 직후(중앙 러너가 부르는 길): 사본에 VM 전용 항목이 생긴다
  let r = await C.syncStored({ key: 'vm:vcR:vm-1', vcenterId: 'vcR', family: 'linux' }, 'root', NEW);
  assert.ok(r.updated.includes('gpu-guest-edge'), JSON.stringify(r));
  // 반증 2회차 N1: 사본은 건마다 쓰지 않고 모아 쓴다 — 비우기 전에는 사본에 없다
  assert.equal(AG.getAssignedGpuGuest('edge-r').vcenters.vcR.vms['vcR:vm-1'], undefined);
  assert.deepEqual(pw().map((x) => x.key), ['pwrotate:run:edge-copy'], '쓰기를 기다리는 동안 업그레이드가 기다린다(3회차 S-1)');
  assert.equal(C.flushEdgeGuestCopies(), 1); assert.equal(C.flushEdgeGuestCopies(), 0, '비운 뒤에는 쓸 것이 없다'); assert.deepEqual(pw(), []);
  assert.equal(AG.getAssignedGpuGuest('edge-r').vcenters.vcR.vms['vcR:vm-1'].password, NEW);
  assert.equal(fs.readFileSync(path.join(tmp, 'central-agent-gpu-guest.json'), 'utf8').includes(NEW), false, '봉인해서 쓴다');
  // 다른 계정 · Windows VM 의 Linux 공용 계정 조합 · 사본에 없는 vCenter 는 건드리지 않는다
  assert.equal((await C.syncStored({ key: 'vm:vcR:vm-2', vcenterId: 'vcR', family: 'linux' }, 'admin', NEW)).updated.includes('gpu-guest-edge'), false);
  assert.equal((await C.syncStored({ key: 'vm:vcZ:vm-1', vcenterId: 'vcZ', family: 'linux' }, 'root', NEW)).updated.includes('gpu-guest-edge'), false);
  C.flushEdgeGuestCopies();
  assert.equal(AG.getAssignedGpuGuest('edge-r').vcenters.vcR.vms['vcR:vm-2'], undefined); assert.equal(AG.getAssignedGpuGuest('edge-r').vcenters.vcZ, undefined);
  // ② 엣지의 pull 병합(실제 함수): 엣지 워커가 로컬에 만든 같은 항목이 살아남는다 — 사본에 없던 예전에는 지워져 옛 공용 값으로 되돌아갔다
  const edgeLocal = { vcenters: { vcR: { enabled: true, username: 'root', password: 'Old#Shared1', vms: { 'vcR:vm-1': { username: 'root', password: NEW } } } } };
  const pulled = G.mergePulledGpuGuestSettings(structuredClone(edgeLocal), structuredClone(AG.getAssignedGpuGuest('edge-r')));
  assert.equal(pulled.next.vcenters.vcR.vms['vcR:vm-1'].password, NEW); assert.equal(G.resolveVmCreds(pulled.next, 'vcR', 'vcR:vm-1', false).source, 'vm');
  // ③ 닫기: Linux VM 둘이 전부 검증됨 → 사본의 공용 값 갱신 + 이름이 같은 전용 항목은 값이 옛 것이어도 지운다(다른 계정 항목 · Windows 칸은 그대로)
  AG.setAssignedGpuGuest('edge-r', { vcenters: { vcR: { vms: { 'vcR:vm-2': { username: 'root', password: 'Stale#Old1' } } } } });
  const vms = [vm('vcR', 1), vm('vcR', 2), vm('vcR', 9)];
  const op = await mkOp('엣지 단일', rowsOf(vms.map((v) => `vm:${v.id}`), { corp: 'vcR' }));
  for (const k of ['vm:vcR:vm-1', 'vm:vcR:vm-2']) await verifyInLedger(op, '엣지 단일', k, 'root', NEW);
  const deps = { ...OS_BASE, guestScans: NO_SCANS, gpu: NO_GPU.gpu, store: { get: () => ({ vms, vcenters: [{ id: 'vcR', status: 'ok' }] }) } };   // agentGpu 는 실제 저장소
  let during = null;
  r = await C.syncSharedForOp(op.id, { _deps: { ...deps, saveAccountChecked: async () => { during = pw().map((x) => x.key); return { ok: true }; }, bmstor: { registryLoadError: () => { during = pw().map((x) => x.key); return null; }, listBmServersRaw: () => [] } } });
  assert.deepEqual(r.guestShared, { updated: 1, stale: 0, failed: 0 });
  const after = AG.getAssignedGpuGuest('edge-r').vcenters.vcR;
  assert.equal(after.password, NEW); assert.equal(after.winPassword, 'Old#Win1'); assert.equal(after.username, 'root'); assert.equal(after.enabled, true);
  assert.deepEqual(Object.keys(after.vms), ['vcR:vm-9'], '옛 값이 남은 같은 이름 항목도 지운다 — 남으면 pull 이 엣지의 맞는 값을 옛 값으로 덮는다');
  // C6: 저장소를 쓰는 동안은 업그레이드 대기 목록에 있고, 끝나면 없다
  assert.deepEqual(during, [`pwrotate:run:shared:${op.id}`]); assert.deepEqual(pw(), []);
  assert.equal(UPG.restartBlockers({ all: [], queued: [] }).length, 0);
  await R.closeOp(op.id, { cancel: true });
});

test('반증 C3 — 스냅샷에 그 vCenter 의 VM 이 없거나 오래됐으면 조용히 건너뛰지 않는다(이 회차가 그 vCenter 의 VM 을 검증했을 때 확인 못 함) · 오래된 목록으로 전부 검증됨을 말하지 않는다', async () => {
  resetRun();
  const NEW = 'New#Snap-Value1';
  const saved = [];
  const gpu = { gpuGuestSettingsLoadError: () => null, loadGpuGuestSettings: () => ({ vcenters: { vcM: { username: 'root', password: 'old' }, vcU: { username: 'root', password: 'old' }, vcQ: { username: 'root', password: 'old' } } }), saveGpuGuestSettings: (p) => { saved.push(p); } };
  const jobs = [{ id: 'jm', vcenterId: 'vcM', os: 'all', guestUser: 'root' }];
  const scans = { ...NO_SCANS, guestScanCredJobs: () => jobs, setGuestScanPassword: (...a) => { saved.push(a); return { ok: true }; } };
  const op = await mkOp('스냅샷', [...rowsOf(['vm:vcM:vm-1'], { corp: 'vcM' }), ...rowsOf(['vm:vcU:vm-1'], { corp: 'vcU' })]);
  for (const k of ['vm:vcM:vm-1', 'vm:vcU:vm-1']) await verifyInLedger(op, '스냅샷', k, 'root', NEW);
  // vcM: 스냅샷에 VM 없음(재시작 직후 · 마지막 수집본 없음) · vcU: 닿지 않는 vCenter 의 옛 목록(전부 검증된 것처럼 보인다) · vcQ: 이 회차가 건드리지 않았다
  const store = { get: () => ({ vms: [vm('vcU', 1)], vcenters: [{ id: 'vcU', status: 'unreachable', stale: true }] }) };
  let r = await C.syncSharedForOp(op.id, { _deps: { ...OS_BASE, ...NO_GPU, gpu, guestScans: scans, store } });
  assert.deepEqual(r.guestShared, { updated: 0, stale: 0, failed: 0 }); assert.deepEqual(r.guestScans, { updated: 0, stale: 0, failed: 0 });
  assert.equal(saved.length, 0); assert.deepEqual(r.errors, ['inventory-unavailable']);
  assert.match(C.sharedSyncNote(r), /vCenter 인벤토리가 없거나 오래돼 게스트 계정 일부를 확인하지 못함/);
  // 스냅샷에 VM 이 하나도 없는 vCenter 만으로도 표지가 남는다(vcU 는 정상 · 2회차 변이)
  r = await C.syncSharedForOp(op.id, { _deps: { ...OS_BASE, ...NO_GPU, gpu, guestScans: NO_SCANS, store: { get: () => ({ vms: [vm('vcU', 1)], vcenters: [{ id: 'vcU', status: 'ok' }] }) } } });
  assert.equal(r.guestShared.updated, 1); assert.deepEqual(r.errors, ['inventory-unavailable']);
  for (const st of ['maintenance']) {
    r = await C.syncSharedForOp(op.id, { _deps: { ...OS_BASE, ...NO_GPU, gpu, guestScans: NO_SCANS, store: { get: () => ({ vms: [vm('vcU', 1), vm('vcM', 1)], vcenters: [{ id: 'vcU', status: st }, { id: 'vcM', status: 'ok' }] }) } } });
    assert.equal(r.guestShared.updated, 1, '정상 vCenter(vcM)는 갱신'); assert.deepEqual(r.errors, ['inventory-unavailable']);
  }
  await R.closeOp(op.id, { cancel: true });
});

test('반증 C4 · C5 — 다른 접근 경로의 거짓 양성(서버 OS 주소 ↔ iDRAC IP 이름 · 숫자 첫 마디 · 도메인이 다른 같은 짧은 이름)과 엣지 대상의 찾지 못함', () => {
  const vcenters = [{ id: 'vc1', name: 'A' }, { id: 'vc2', name: 'B' }];
  const execMap = new Map([['vc1', { where: 'local' }], ['vc2', { where: 'edge', agent: 'edge-2' }]]);
  const idracAlt = [{ name: '10.5.0.1', hostNames: ['10.5.0.1'] },                       // 대역 스캔이 만든 항목 — 이름이 iDRAC IP · 법인 없음
    { name: '10.20.30.40 (R740)', hostNames: [] }, { name: 'db01.corp-a.example', hostNames: [] }, { name: 'app07', hostNames: [] }];
  const bm = [{ id: 'b1', name: 'srv-x', host: '10.5.0.1', os: 'linux', vcenterId: 'vc1' },      // OS 주소가 남의 iDRAC IP 와 같다(사설 대역 겹침)
    { id: 'b2', name: '10.99.1.1-db', host: '10.5.0.2', os: 'linux', vcenterId: 'vc1' },
    { id: 'b3', name: 'db01.corp-b.example', host: '10.5.0.3', os: 'linux', vcenterId: 'vc1' },
    { id: 'b4', name: 'db01', host: '10.5.0.4', os: 'linux', vcenterId: 'vc1' },                 // 한쪽이 도메인 없는 이름이면 잇는다
    { id: 'b5', name: 'app07.corp-b.example', host: '10.5.0.5', os: 'linux', vcenterId: 'vc1' },
    { id: 'b6', name: 'nowhere', host: '10.5.0.6', os: 'linux', agent: 'edge-2' }];              // 엣지가 맡은 서버 — iDRAC 이 엣지 등록부에 있을 수 있다
  const rows = T.composeTargets({ kind: 'os', vcenters, execMap, bm, idracAlt, vcState: new Map() });
  assert.deepEqual(Object.fromEntries(rows.map((r) => [r.key, r.alt])), { 'bm:b1': 'none', 'bm:b2': 'none', 'bm:b3': 'none', 'bm:b4': 'idrac', 'bm:b5': 'idrac', 'bm:b6': 'unknown' });
  const hosts = [{ id: 'vc2:host-1', vcenterId: 'vc2', name: 'esx-far.example' }, { id: 'vc1:host-1', vcenterId: 'vc1', name: 'esx-near.example' }];
  const er = T.composeTargets({ kind: 'esxi', hosts, vcenters, execMap, idracAlt, vcState: new Map() });
  assert.deepEqual(Object.fromEntries(er.map((r) => [r.key, r.alt])), { 'esxi:vc2:host-1': 'unknown', 'esxi:vc1:host-1': 'none' });
});

test('반증 C7 — 전부 검증된 큰 vCenter 의 판정이 타이머를 굶기지 않는다(시간 기준 양보)', async () => {
  resetRun();
  const NEW = 'New#Big-Value1'; const N = 3000;
  const vms = Array.from({ length: N }, (_, i) => vm('vcBig', i));
  const op = await mkOp('큰 단일', rowsOf(vms.map((v) => `vm:${v.id}`), { corp: 'vcBig' }));
  await Lg.planValues(op.id, '큰 단일', vms.map((v) => ({ key: `vm:${v.id}`, account: 'root', value: NEW, name: v.name, ip: '', corp: 'vcBig', kind: 'vm-linux' })), { by: 'alice' });
  for (const v of vms) { await Lg.markSent(op.id, `vm:${v.id}`, 'root'); await Lg.commitVerified(op.id, '큰 단일', `vm:${v.id}`, 'root', {}); }
  const saved = [];
  let ticks = 0; const iv = setInterval(() => { ticks += 1; }, 5);
  const t0 = Date.now();
  const r = await C.syncSharedForOp(op.id, { _deps: { ...OS_BASE, ...NO_GPU, guestScans: NO_SCANS, store: { get: () => ({ vms }) },
    gpu: { gpuGuestSettingsLoadError: () => null, loadGpuGuestSettings: () => ({ vcenters: { vcBig: { username: 'root', password: 'old' } } }), saveGpuGuestSettings: (p) => { saved.push(p); } } } });
  const ms = Date.now() - t0; clearInterval(iv);
  assert.equal(r.guestShared.updated, 1); assert.equal(saved.length, 1);
  assert.ok(ticks >= Math.floor(ms / 100), `판정 ${ms}ms 동안 타이머 ${ticks}회 — 걸린 시간에 견줘 타이머가 돌아야 한다(비율)`);
  await R.closeOp(op.id, { cancel: true });
});

/* ── 반증 2회차 반영(N1 ~ N4 · S-2) ── */
test('반증 2회차 N1 — 엣지 배포 사본은 검증 건마다 쓰지 않는다: 여러 건을 엣지마다 한 번에 쓰고, 닫기 판정 전에 먼저 비운다', async () => {
  resetRun();
  const NEW = 'New#Batch-Value1';
  // 실제 저장소로 200건 — 쓰기는 비울 때 한 번
  AG.setAssignedGpuGuest('edge-n', { vcenters: { vcN: { enabled: true, username: 'root', password: 'Old#N1' } } });
  const before = fs.statSync(path.join(tmp, 'central-agent-gpu-guest.json')).mtimeMs;
  for (let i = 1; i <= 200; i++) assert.ok((await C.syncStored({ key: `vm:vcN:vm-${i}`, vcenterId: 'vcN', family: 'linux' }, 'root', NEW)).updated.includes('gpu-guest-edge'));
  assert.equal(fs.statSync(path.join(tmp, 'central-agent-gpu-guest.json')).mtimeMs, before, '모으는 동안 사본 파일을 다시 쓰지 않는다');
  assert.equal(Object.keys(AG.getAssignedGpuGuest('edge-n').vcenters.vcN.vms || {}).length, 0);
  assert.equal(C.flushEdgeGuestCopies(), 1);
  assert.equal(Object.keys(AG.getAssignedGpuGuest('edge-n').vcenters.vcN.vms).length, 200);
  // 닫기: 모아 둔 것이 남아 있어도 판정 전에 비운다(판정이 최신 사본을 본다)
  await C.syncStored({ key: 'vm:vcN:vm-201', vcenterId: 'vcN', family: 'linux' }, 'root', NEW);
  const op = await mkOp('모아 쓰기', rowsOf(['vm:vcN:vm-1'], { corp: 'vcN' }));
  await verifyInLedger(op, '모아 쓰기', 'vm:vcN:vm-1', 'root', NEW);
  await C.syncSharedForOp(op.id, { _deps: { ...OS_BASE, ...NO_GPU, guestScans: NO_SCANS, store: { get: () => ({ vms: [], vcenters: [] }) } } });
  assert.equal(AG.getAssignedGpuGuest('edge-n').vcenters.vcN.vms['vcN:vm-201'].password, NEW);
  await R.closeOp(op.id, { cancel: true });
  AG.setAssignedGpuGuest('edge-n', null);
});

test('반증 2회차 N2 — 그 OS 의 VM 이 원래 없는 정상 vCenter 는 확인 못 함이 아니다 · vCenter id 가 다른 id 의 접두여도 섞지 않는다 · 판정 사이 그 칸이 바뀌면 쓰지 않는다', async () => {
  resetRun();
  const NEW = 'New#N2-Value1';
  const saved = [];
  const cfg = { vcenters: { 'vc:x': { username: 'root', password: 'old', winUsername: 'Administrator', winPassword: 'old' }, vc: { username: 'root', password: 'old' } } };
  let live = cfg;
  const gpu = { gpuGuestSettingsLoadError: () => null, loadGpuGuestSettings: () => structuredClone(live), saveGpuGuestSettings: (p) => { saved.push(p); } };
  const vms = [vm('vc:x', 1), vm('vc:x', 2)];   // Linux 만 · 'vc' 에는 VM 이 없다(이 회차가 건드리지 않았다)
  const op = await mkOp('거짓 표지', rowsOf(vms.map((v) => `vm:${v.id}`), { corp: 'vc:x' }));
  for (const v of vms) await verifyInLedger(op, '거짓 표지', `vm:${v.id}`, 'root', NEW);
  const store = { get: () => ({ vms, vcenters: [{ id: 'vc:x', status: 'ok' }, { id: 'vc', status: 'ok' }] }) };
  const jobs = [{ id: 'jw', vcenterId: 'vc:x', os: 'windows', guestUser: 'Administrator' }];
  let r = await C.syncSharedForOp(op.id, { _deps: { ...OS_BASE, ...NO_GPU, gpu, guestScans: { ...NO_SCANS, guestScanCredJobs: () => jobs }, store } });
  assert.deepEqual(r.guestShared, { updated: 1, stale: 0, failed: 0 });
  assert.deepEqual(r.errors, [], 'Windows VM 이 없는 것 · 건드리지 않은 vc 는 표지를 남기지 않는다');
  assert.deepEqual(saved, [{ vcenters: { 'vc:x': { password: NEW } } }]);
  // S-2: 판정 뒤 다시 읽었더니 계정 이름이 바뀌어 있다 → 쓰지 않고 낡음
  saved.length = 0; let n = 0;
  const gpu2 = { ...gpu, loadGpuGuestSettings: () => { n += 1; return structuredClone(n === 1 ? cfg : { vcenters: { 'vc:x': { username: 'admin', password: 'old' } } }); } };
  r = await C.syncSharedForOp(op.id, { _deps: { ...OS_BASE, ...NO_GPU, gpu: gpu2, guestScans: NO_SCANS, store } });
  assert.equal(saved.length, 0); assert.equal(r.guestShared.updated, 0); assert.equal(r.guestShared.stale, 1);
  live = cfg;
  await R.closeOp(op.id, { cancel: true });
});

test('반증 2회차 N3 · N4 — 주소 꼴 이름은 법인이 양쪽에 있고 같을 때만 잇는다 · 숫자로 시작하는 호스트 이름의 짧은 이름은 잇는다', () => {
  const idracAlt = [{ id: 'i1', name: '10.0.0.5' }, { id: 'i2', name: '10.0.0.6', vcenterId: 'vc1' }, { id: 'i3', name: '3par-n1' }, { id: 'i4', name: '10.20.30.40 (R740)' }];
  const bm = [{ id: 'a', name: '10.0.0.5', host: '10.0.0.5', os: 'linux', vcenterId: 'vc1' }, { id: 'b', name: '10.0.0.6', host: '10.0.0.6', os: 'linux', vcenterId: 'vc1' }, { id: 'c', name: '10.0.0.6', host: '10.0.0.6', port: 2222, os: 'linux', vcenterId: 'vc2' },   // 등록부는 이름이 없으면 주소를 이름으로 둔다
    { id: 'd', name: '3par-n1.corp.example', host: '10.7.0.1', os: 'linux' }, { id: 'e', name: '10.99.1.1-db', host: '10.7.0.2', os: 'linux' }, { id: 'f', name: '10.20.30.40', host: '10.7.0.3', os: 'linux' }];
  const rows = T.composeTargets({ kind: 'os', bm, idracAlt, vcState: new Map() });
  const alt = (id) => rows.find((x) => x.key === `bm:${id}`).alt;
  assert.equal(alt('a'), 'none', '법인 없는 iDRAC 의 주소 이름 ↔ 이름이 주소인 서버');
  assert.equal(alt('b'), 'idrac'); assert.equal(alt('c'), 'none');
  assert.equal(alt('d'), 'idrac', '3par-n1 ↔ 3par-n1.corp.example');
  assert.equal(alt('e'), 'none'); assert.equal(alt('f'), 'none');
});

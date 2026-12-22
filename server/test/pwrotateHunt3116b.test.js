// v3.116 — 비밀번호 일괄 변경 점검(그룹 B: 저장 계정 갱신 · 원장 · 포탈 밖 사본 · 새 값 기준)의 회귀 시험.
//   B1 게스트 설정 모아 쓰기(자기 설정 · 엣지 로컬) · B5 쓰기 실패 재시도 · 회차별 실패 수 · 요약 문구 · B2 사본 내보내기 양보 ·
//   B3 로그인에 실제 쓴 값이 원장 현재 값과 다를 때 · B4 거부된 현재 값의 표지 · D3 최소 길이 칸의 빈 값 · B9 최소 길이 > 장비 상한.
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwhunt116b-'));
process.env.CONFIG_DIR = tmp;
delete process.env.DATA_SOURCE;
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));

const O = await import('../src/pwrotate/ops.js');
const R = await import('../src/pwrotate/runner.js');
const Lg = await import('../src/pwrotate/ledger.js');
const C = await import('../src/pwrotate/credsync.js');
const F = await import('../src/pwrotate/offsite.js');
const P = await import('../src/pwrotate/policy.js');
const ST = await import('../src/pwrotate/settings.js');
const IF = await import('../src/pwrotate/inflight.js');
const V = await import('../src/pwrotate/vault.js');
const G = await import('../src/gpu/settings.js');
const AG = await import('../src/central/agentGpuGuestConfig.js');
const { exitFlushNames } = await import('../src/util/exitFlush.js');
const { pwDb } = await import('../src/pwrotate/db.js');

const GUEST = path.join(tmp, 'gpu-guest.json');
const EDGE = path.join(tmp, 'central-agent-gpu-guest.json');
const rowsOf = (keys, { corp = 'vcA', kind = 'vm-linux' } = {}) => keys.map((key, i) => ({ key, kind, family: 'linux', channel: 'ssh', noChannel: '', name: `srv-${i}`, hostName: `srv-${i}`, ip: `10.9.0.${i + 1}`, port: 22, corp, corpName: corp, vcenterId: corp, datacenterId: '', exec: 'local', ad: 'unknown', adDc: null, laps: null, source: 'test', account: 'root' }));
const mkOp = (name, rows, extra = {}) => O.createOp({ campaign: name, kind: 'os', method: 'single', singleScope: 'all', candidates: ['Old#Pass1'], accounts: { linuxLogin: ['root'] }, pilotCount: 5, ...extra }, { by: 'alice', _targets: { rows } });
async function verifyInLedger(op, campaign, key, account, value) {
  await Lg.planValues(op.id, campaign, [{ key, account, value, name: key, ip: '', corp: 'vcA', kind: 'vm-linux' }], { by: 'alice' });
  await Lg.markSent(op.id, key, account);
  assert.equal((await Lg.commitVerified(op.id, campaign, key, account, {})).ok, true);
}
const OS_BASE = { bmstor: { registryLoadError: () => null, listBmServersRaw: () => [] }, keyStore: { keyStoreLoadError: () => null, accountById: () => null, accountFamily: () => 'linux', listAccountsRaw: () => [] }, refs: { effectiveAccountOf: () => null }, saveAccountChecked: async () => ({ ok: true }) };
const NO_SCANS = { guestScansReadError: () => null, guestScansUndecryptable: () => 0, guestScanCredJobs: () => [], setGuestScanPassword: () => ({ ok: true }) };
const NO_GPU = { gpu: { gpuGuestSettingsLoadError: () => null, loadGpuGuestSettings: () => ({ vcenters: {} }), saveGpuGuestSettings: () => {} }, agentGpu: { gpuGuestConfigLoadError: () => null, listAssignedGpuGuestAgents: () => [], getAssignedGpuGuest: () => null, setAssignedGpuGuest: () => {} } };
const deps = { ...OS_BASE, guestScans: NO_SCANS, ...NO_GPU, store: { get: () => ({ vms: [] }) } };
const pw = () => IF.runningPwrotateWork().map((x) => x.key);
const quiet = (fn) => { const ow = console.warn; const got = []; console.warn = (...a) => got.push(a.join(' ')); try { return [fn(), got]; } finally { console.warn = ow; } };
// 파일을 폴더로 바꿔 쓰기(rename)가 실패하게 한다 · 되살린다(root 로 도는 시험이라 권한으로는 막지 못한다)
const breakFile = (f) => { const keep = fs.readFileSync(f); fs.rmSync(f); fs.mkdirSync(f); fs.writeFileSync(path.join(f, 'x'), '1'); return () => { fs.rmSync(f, { recursive: true }); fs.writeFileSync(f, keep, { mode: 0o600 }); }; };
// 게스트 설정 파일을 읽은 횟수 · 바꿔 쓴 횟수(fs 기본 객체를 잠깐 감싼다 — 저장소 모듈이 같은 객체를 쓴다)
function countIo(file) {
  const c = { reads: 0, writes: 0 }; const r0 = fs.readFileSync; const n0 = fs.renameSync;
  fs.readFileSync = function (p, ...a) { if (String(p) === file) c.reads += 1; return r0.call(this, p, ...a); };
  fs.renameSync = function (a, b) { if (String(b) === file) c.writes += 1; return n0.call(this, a, b); };
  c.stop = () => { fs.readFileSync = r0; fs.renameSync = n0; };
  return c;
}
const vmRow = (vc, n, family = 'linux') => ({ key: `vm:${vc}:vm-${n}`, vcenterId: vc, family });

/* ── B1: 모아 쓰기 ── */
test('B1 — 이 포탈의 게스트 설정: 검증된 VM 40대의 전용 항목을 파일 한 번 쓰기로 적는다(건마다 파일 전체를 읽고 쓰지 않는다)', async () => {
  C._resetGuestCopyQueueForTest(); IF._resetPwrotateInflightForTest();
  G.saveGpuGuestSettings({ vcenters: { vcB: { enabled: true, username: 'root', password: 'Old#Shared-1' } } });
  const NEW = 'New#Guest-Value-116';
  const io = countIo(GUEST);
  try {
    for (let i = 0; i < 40; i += 1) assert.deepEqual((await C.syncStored(vmRow('vcB', i), 'root', NEW, { opId: 'op-b1' })).updated, ['gpu-guest']);
    assert.equal(io.writes, 0, '검증 한 건마다 쓰지 않는다(예전: 건마다 읽기 + 봉인 + fsync)');
    assert.ok(io.reads <= 2, `넣을 때의 판정은 파일이 그대로면 다시 읽지 않는다(읽은 횟수 ${io.reads} — 예전에는 건당 2회 이상)`);
    assert.equal(Object.keys(G.loadGpuGuestSettings().vcenters.vcB.vms || {}).length, 0, '비우기 전에는 파일에 없다');
    assert.deepEqual(pw(), ['pwrotate:run:edge-copy'], '쓰기를 기다리는 동안 업그레이드가 기다린다');
    assert.equal(C.flushGuestCopies(), 1, '저장소 하나');
    assert.equal(io.writes, 1, '한 번에 쓴다');
  } finally { io.stop(); }
  const vms = G.loadGpuGuestSettings().vcenters.vcB.vms;
  assert.equal(Object.keys(vms).length, 40);
  assert.ok(Object.values(vms).every((x) => x.username === 'root' && x.password === NEW));
  assert.equal(fs.readFileSync(GUEST, 'utf8').includes(NEW), false, '봉인해서 쓴다');
  assert.deepEqual(pw(), []); assert.equal(C.flushGuestCopies(), 0);
  assert.equal(C.flushEdgeGuestCopies, C.flushGuestCopies, '예전 이름은 같은 함수다');
  assert.ok(exitFlushNames().includes('pwrotate-guest-copies'), '정상 종료 때 먼저 쓴다');
});

test('B1 — 모으는 사이 그 vCenter 의 공용 계정 이름이 바뀌었으면 쓰지 않는다 · 파일이 바뀌면 넣을 때의 판정이 새 설정을 본다', async () => {
  C._resetGuestCopyQueueForTest();
  G.saveGpuGuestSettings({ vcenters: { vcC: { enabled: true, username: 'root', password: 'Old#Shared-2' } } });
  assert.deepEqual((await C.syncStored(vmRow('vcC', 1), 'root', 'New#Value-C1')).updated, ['gpu-guest']);
  G.saveGpuGuestSettings({ vcenters: { vcC: { username: 'svcadmin', password: 'Other#Shared-3' } } });   // 사람이 계정을 바꿨다
  assert.deepEqual((await C.syncStored(vmRow('vcC', 2), 'root', 'New#Value-C1')).updated, [], '넣을 때: 바뀐 설정으로 판정한다(기억한 옛 설정이 아니다)');
  assert.deepEqual((await C.syncStored(vmRow('vcC', 3), 'svcadmin', 'New#Value-C3')).updated, ['gpu-guest']);
  C.flushGuestCopies();
  const vms = G.loadGpuGuestSettings().vcenters.vcC.vms || {};
  assert.equal(vms['vcC:vm-1'], undefined, '옛 계정 이름으로 넣은 항목은 쓸 때 다시 보고 버린다');
  assert.equal(vms['vcC:vm-3'].username, 'svcadmin');
  // Windows VM 이 Linux 공용 계정으로 풀린 조합은 넣지 않는다(예전 그대로)
  assert.deepEqual((await C.syncStored(vmRow('vcC', 4, 'windows'), 'svcadmin', 'New#Value-C4')).updated, []);
  assert.equal((await C.syncStored(vmRow('vcC', 4, 'windows'), 'svcadmin', 'New#Value-C4', { match: 'host' })).skipped[0].code, 'not-found');
});

test('B1 — 엣지 워커 묶음(syncEdgeStored): 묶음을 끝낼 때 한 번에 쓰고, 끝내 못 쓴 것은 갱신이 아니라 실패로 회신한다', async () => {
  C._resetGuestCopyQueueForTest(); IF._resetPwrotateInflightForTest();
  G.saveGpuGuestSettings({ vcenters: { vcE: { enabled: true, username: 'root', password: 'Old#Shared-4' } } });
  const keys = [1, 2, 3, 4, 5].map((n) => `vm:vcE:vm-${n}`);
  const args = (val) => ({ mode: 'change', enabled: true, targets: keys.map((key) => ({ key, vcenterId: 'vcE', family: 'linux', host: '10.0.0.1' })), results: keys.map((key) => ({ key, accounts: [{ account: 'root', state: 'changed' }] })), secrets: Object.fromEntries(keys.map((key) => [key, { plan: { root: val } }])) });
  const io = countIo(GUEST);
  let out;
  try { out = await C.syncEdgeStored(args('New#Edge-Local-1')); } finally { io.stop(); }
  assert.equal(out.updated, 5); assert.equal(out.failed, 0);
  assert.equal(io.writes, 1, '묶음당 한 번(예전: VM 마다)');
  assert.equal(Object.keys(G.loadGpuGuestSettings().vcenters.vcE.vms).length, 5, '돌아왔을 때 이미 파일에 있다');
  assert.deepEqual(pw(), []);
  // 쓰기 실패 — 넣을 때의 판정은 설정을 읽어야 하므로, 묶음의 마지막 항목을 넣은 뒤에 파일을 망가뜨린다(쓰기만 실패)
  const warned = []; const ow = console.warn; console.warn = (...a) => warned.push(a.join(' '));
  try {
    out = await C.syncEdgeStored({ ...args('New#Edge-Local-2'), _sync: async (...a) => { const r = await C.syncStored(...a); if (a[0].key === keys[4]) breakFile(GUEST); return r; } });
  } finally { console.warn = ow; fs.rmSync(GUEST, { recursive: true, force: true }); }
  assert.equal(out.updated, 0); assert.equal(out.failed, 5); assert.equal(out.reasons['write-failed'], 5);
  assert.equal(warned.length, 1); assert.equal(/New#|root/.test(warned[0]), false, '경고에 값 · 계정 이름이 없다');
  assert.deepEqual(pw(), [], '버린 뒤에는 대기 기록이 없다');
});

/* ── B5: 실패 재시도 · 회차별 실패 수 · 문구 ── */
test('B5 — 쓰지 못한 묶음은 다음 비우기에 다시 쓴다(대기 기록 유지) · 세 번 못 쓰면 버리고 그 회차의 닫기 요약에만 싣는다', async () => {
  C._resetGuestCopyQueueForTest(); IF._resetPwrotateInflightForTest();
  const NEW = 'New#Edge-Copy-116';
  AG.setAssignedGpuGuest('edge-h', { vcenters: { vcH: { enabled: true, username: 'root', password: 'Old#Shared-5' } } });
  const opA = await mkOp('사본 회차 A', rowsOf(['vm:vcH:vm-1'], { corp: 'vcH' }));
  await verifyInLedger(opA, '사본 회차 A', 'vm:vcH:vm-1', 'root', NEW);
  const opB = await mkOp('사본 회차 B', rowsOf(['vm:vcZ:vm-9'], { corp: 'vcZ' }));
  await verifyInLedger(opB, '사본 회차 B', 'vm:vcZ:vm-9', 'root', 'Other#Value-116');
  // ① 한 번 실패 → 되살리면 다음 비우기가 쓴다
  assert.ok((await C.syncStored(vmRow('vcH', 1), 'root', NEW, { opId: opA.id })).updated.includes('gpu-guest-edge'));
  let fix = breakFile(EDGE);
  let [n, warned] = quiet(() => C.flushGuestCopies());
  assert.equal(n, 0); assert.equal(warned.length, 0, '다시 쓸 묶음은 아직 버린 것이 아니다');
  assert.deepEqual(pw(), ['pwrotate:run:edge-copy'], '다시 쓰기를 기다리는 동안에도 업그레이드가 기다린다');
  fix();
  assert.equal(C.flushGuestCopies(), 1, '예전: 한 번 실패하면 대기열에서 빠져 다시 쓰이지 않았다');
  assert.equal(AG.getAssignedGpuGuest('edge-h').vcenters.vcH.vms['vcH:vm-1'].password, NEW);
  assert.deepEqual(pw(), []);
  // ② 세 번 실패 → 버리고 센다. 무관한 회차 B 를 먼저 닫아도 B 의 요약에 실리지 않는다
  assert.ok((await C.syncStored(vmRow('vcH', 2), 'root', NEW, { opId: opA.id })).updated.includes('gpu-guest-edge'));
  fix = breakFile(EDGE);
  [, warned] = quiet(() => { C.flushGuestCopies(); C.flushGuestCopies(); });
  assert.equal(warned.length, 0); assert.deepEqual(pw(), ['pwrotate:run:edge-copy']);
  await R.closeOp(opB.id, {});
  const ow = console.warn; console.warn = () => {};
  let sb; try { sb = await C.syncSharedForOp(opB.id, { _deps: deps }); } finally { console.warn = ow; }
  assert.deepEqual(sb.errors, [], '다른 회차의 쓰기 실패를 이 회차 요약에 싣지 않는다(예전: 먼저 닫힌 회차가 가져갔다)');
  assert.deepEqual(pw(), [], '상한을 넘겨 버린 뒤에는 기다리지 않는다');
  fix();
  assert.equal(C.flushGuestCopies(), 0, '버린 묶음은 다시 쓰지 않는다');
  await R.closeOp(opA.id, {});
  const sa = await C.syncSharedForOp(opA.id, { _deps: deps });
  assert.deepEqual(sa.errors, ['edge-copy-failed']);
  assert.match(C.sharedSyncNote(sa), /엣지 배포 사본의 게스트 계정 항목 일부를 쓰지 못함/);
  assert.deepEqual((await C.syncSharedForOp(opA.id, { _deps: deps })).errors, [], '한 번 가져가면 지운다');
  // ③ 이 포탈의 게스트 설정을 끝내 못 쓴 것은 다른 코드 · 다른 문구다(엣지 배포 사본이 아니다)
  G.saveGpuGuestSettings({ vcenters: { vcH: { enabled: true, username: 'root', password: 'Old#Shared-6' } } });
  assert.deepEqual((await C.syncStored(vmRow('vcH', 3), 'root', NEW, { opId: opA.id, match: 'host' })).updated, ['gpu-guest']);
  const fixL = breakFile(GUEST);
  console.warn = () => {};
  let sl; try { sl = await C.syncSharedForOp(opA.id, { _deps: deps }); } finally { console.warn = ow; fixL(); }
  assert.deepEqual(sl.errors, ['guest-copy-failed']);
  assert.match(C.sharedSyncNote(sl), /게스트 설정의 VM 전용 항목 일부를 쓰지 못함/);
});

test('B5 — 요약 문구: 오류 종류마다 따로 적는다(쓰기 실패가 다른 오류에 가려지지 않는다)', () => {
  const base = { ran: true, accounts: { updated: 0, stale: 0, failed: 0 }, scanRanges: { updated: 0, stale: 0, failed: 0 } };
  const note = (errors) => C.sharedSyncNote({ ...base, errors });
  assert.equal(note([]), '');
  assert.equal(note(['inventory-unavailable']), 'vCenter 인벤토리가 없거나 오래돼 게스트 계정 일부를 확인하지 못함');
  assert.equal(note(['edge-copy-failed']), '엣지 배포 사본의 게스트 계정 항목 일부를 쓰지 못함');
  const both = note(['edge-copy-failed', 'inventory-unavailable']);
  assert.match(both, /엣지 배포 사본의 게스트 계정 항목 일부를 쓰지 못함/); assert.match(both, /인벤토리가 없거나 오래돼/);
  assert.equal(/등록부 · 인벤토리를 읽지 못해/.test(both), false, '읽기 실패가 아니다');
  const all = note(['guest-copy-failed', 'registry-unreadable', 'registry-unreadable']);
  assert.match(all, /게스트 설정의 VM 전용 항목 일부를 쓰지 못함/);
  assert.equal(all.split('등록부 · 인벤토리를 읽지 못해').length, 2, '같은 종류는 한 번만');
});

/* ── 쓰기 직전 다시 읽기 ── */
test('공통 값 쓰기 직전 다시 읽기 — 판정하는 사이 계정 이름 · 값이 바뀐 공통 계정 · 스캔 대역 · 조사 작업에는 쓰지 않는다(낡음으로 센다)', async () => {
  C._resetGuestCopyQueueForTest();
  const NEW = 'New#Shared-Recheck-1';
  // OS 공통 계정
  const [BM_ROW] = rowsOf(['bm:s1'], { corp: 'c1', kind: 'bm-linux' });
  const op = await mkOp('재확인 회차', [BM_ROW], { accounts: { linuxLogin: ['root'] } });
  await verifyInLedger(op, '재확인 회차', 'bm:s1', 'root', NEW);
  await R.closeOp(op.id, {});
  let reads = 0; const saved = [];
  const acc = { id: 'acc1', kind: 'os', username: 'root', password: 'Old#Common-1' };
  const mk = (second) => ({ ...deps, bmstor: { registryLoadError: () => null, listBmServersRaw: () => [{ id: 's1', os: 'linux', host: BM_ROW.ip, port: BM_ROW.port }] }, refs: { effectiveAccountOf: () => ({ accountId: 'acc1', source: 'os' }) },
    keyStore: { ...OS_BASE.keyStore, accountById: () => { reads += 1; return reads === 1 ? { ...acc } : second; } }, saveAccountChecked: async (a) => { saved.push(a.input.id); return { ok: true }; } });
  let r = await C.syncSharedForOp(op.id, { _deps: mk({ ...acc, username: 'admin' }) });
  assert.deepEqual(r.accounts, { updated: 0, stale: 1, failed: 0 }); assert.equal(saved.length, 0, '바뀐 계정에 새 값을 적지 않는다');
  reads = 0; r = await C.syncSharedForOp(op.id, { _deps: mk({ ...acc, password: 'Someone#Changed-2' }) });
  assert.deepEqual(r.accounts, { updated: 0, stale: 1, failed: 0 }); assert.equal(saved.length, 0);
  reads = 0; r = await C.syncSharedForOp(op.id, { _deps: mk(null) });
  assert.deepEqual(r.accounts, { updated: 0, stale: 1, failed: 0 }, '그 사이 지워진 계정');
  reads = 0; r = await C.syncSharedForOp(op.id, { _deps: mk({ ...acc }) });
  assert.deepEqual(r.accounts, { updated: 1, stale: 0, failed: 0 }); assert.deepEqual(saved, ['acc1']);
  // 게스트 조사 작업(이름 · vCenter · OS 만 — 저장 값을 읽는 함수가 없다)
  const opG = await mkOp('재확인 회차 조사', rowsOf(['vm:vcJ:vm-1'], { corp: 'vcJ' }));
  await verifyInLedger(opG, '재확인 회차 조사', 'vm:vcJ:vm-1', 'root', NEW);
  await R.closeOp(opG.id, {});
  const job = { id: 'j1', vcenterId: 'vcJ', os: 'linux', guestUser: 'root' };
  const set = []; let calls = 0;
  const scans = (second) => ({ ...NO_SCANS, guestScanCredJobs: () => { calls += 1; return calls === 1 ? [{ ...job }] : second; }, setGuestScanPassword: (id) => { set.push(id); return { ok: true }; } });
  const dG = (second) => ({ ...deps, guestScans: scans(second), store: { get: () => ({ vcenters: [{ id: 'vcJ', status: 'ok' }], vms: [{ id: 'vcJ:vm-1', vcenterId: 'vcJ', name: 'vm1', guestOS: 'Rocky Linux 9 (64-bit)' }] }) }, isSystemVm: () => false });
  r = await C.syncSharedForOp(opG.id, { _deps: dG([{ ...job, guestUser: 'svc' }]) });
  assert.deepEqual(r.guestScans, { updated: 0, stale: 1, failed: 0 }); assert.equal(set.length, 0);
  calls = 0; r = await C.syncSharedForOp(opG.id, { _deps: dG([]) });
  assert.deepEqual(r.guestScans, { updated: 0, stale: 1, failed: 0 }); assert.equal(set.length, 0);
  calls = 0; r = await C.syncSharedForOp(opG.id, { _deps: dG([{ ...job }]) });
  assert.deepEqual(r.guestScans, { updated: 1, stale: 0, failed: 0 }); assert.deepEqual(set, ['j1']);
});

test('공통 값 쓰기 직전 다시 읽기 — iDRAC 스캔 대역 계정 · iDRAC 공통 계정', async () => {
  const NEW = 'New#Idrac-Rck1';
  const rows = rowsOf(['idrac:d1'], { corp: 'c1', kind: 'idrac' }).map((r) => ({ ...r, family: 'device', channel: 'redfish' }));
  const op = await O.createOp({ campaign: '재확인 회차 장비', kind: 'idrac', method: 'single', singleScope: 'all', candidates: ['Old#Pass1'], accounts: { idrac: ['root'] }, pilotCount: 5 }, { by: 'alice', _targets: { rows } });
  await Lg.planValues(op.id, '재확인 회차 장비', [{ key: 'idrac:d1', account: 'root', value: NEW, name: 'd1', ip: '', corp: 'c1', kind: 'idrac' }], { by: 'alice' });
  await Lg.markSent(op.id, 'idrac:d1', 'root'); assert.equal((await Lg.commitVerified(op.id, '재확인 회차 장비', 'idrac:d1', 'root', {})).ok, true);
  await R.closeOp(op.id, {});
  const range = { id: 'r1', datacenterId: 'dc1', username: 'root', password: 'Old#Range-1', ranges: ['10.0.0.0/24'] };
  const acc = { id: 'ia1', kind: 'idrac', username: 'root', password: 'Old#IdracCommon-1', copies: ['d1'] };
  const savedR = []; const savedA = [];
  const mk = (range2, acc2) => { let a = 0; return {
    scanRanges: { scanRangesLoadError: () => null, listScanRanges: () => [{ id: 'r1' }], getScanRangeRaw: (() => { let n = 0; return () => { n += 1; return n === 1 ? { ...range } : range2; }; })(), saveScanRanges: (p) => { savedR.push(p.id); return { ok: true }; } },
    idrac: { registryLoadError: () => null, loadRegistry: () => [{ id: 'd1', username: 'root', type: 'idrac', host: rows[0].ip }], makeScanReplaceScope: () => () => true, isHpeEntry: () => false },
    keyStore: { keyStoreLoadError: () => null, listAccountsRaw: () => { a += 1; return a === 1 ? [{ ...acc }] : (acc2 ? [acc2] : []); }, saveAccount: (p) => { savedA.push(p.id); return { ok: true }; } },
  }; };
  let r = await C.syncSharedForOp(op.id, { _deps: mk({ ...range, username: 'admin' }, { ...acc, password: 'Someone#Changed-9' }) });
  assert.deepEqual(r.scanRanges, { updated: 0, stale: 1, failed: 0 }); assert.deepEqual(r.idracAccounts, { updated: 0, stale: 1, failed: 0 });
  assert.equal(savedR.length + savedA.length, 0, '바뀐 계정에 새 값을 적지 않는다');
  r = await C.syncSharedForOp(op.id, { _deps: mk(null, null) });
  assert.deepEqual(r.scanRanges, { updated: 0, stale: 1, failed: 0 }); assert.deepEqual(r.idracAccounts, { updated: 0, stale: 1, failed: 0 });
  r = await C.syncSharedForOp(op.id, { _deps: mk({ ...range }, { ...acc }) });
  assert.deepEqual(r.scanRanges, { updated: 1, stale: 0, failed: 0 }); assert.deepEqual(r.idracAccounts, { updated: 1, stale: 0, failed: 0 });
  assert.deepEqual([savedR, savedA], [['r1'], ['ia1']]);
});

/* ── B3 · B4: 원장 ── */
const TAG = { V1: 'First#Value-0001', X: 'Outband#Value-77', V2: 'Second#Value-0002' };
const which = (v) => Object.entries(TAG).find(([, x]) => x === v)?.[0] || (v == null ? null : '?');
async function show(key) {
  const db = await pwDb();
  const row = db.get('SELECT phase, campaign, verified_at, changed_at FROM ledger WHERE key = ? AND account = ?', key, 'root');
  const o = {};
  for (const w of ['cur', 'prev', 'plan']) { const r = await Lg.revealValue(key, 'root', w); o[w] = r.ok ? which(r.value) : null; }
  return { phase: row.phase, campaign: row.campaign, verifiedAt: row.verified_at, changedAt: row.changed_at, ...o };
}
const histOf = async (key) => (await pwDb()).all('SELECT event, op_id, value FROM ledger_hist WHERE key = ? ORDER BY id', key);
const staleOf = async (key) => (await pwDb()).get('SELECT op_id FROM ledger_stale WHERE key = ? AND account = ?', key, 'root') || null;
async function seedV1(name, key) {
  const op1 = await mkOp(name, rowsOf([key]));
  await Lg.planValues(op1.id, name, [{ key, account: 'root', value: TAG.V1 }]); await Lg.markSent(op1.id, key, 'root'); await Lg.commitVerified(op1.id, name, key, 'root', {});
  await R.closeOp(op1.id, {});
  return op1;
}

test('B3 — 원장의 현재 값이 아닌 값(X)으로 로그인한 서버가 검증 대기가 되면 X 가 현재 값 자리에 남고, 뒤늦게 검증되면 이전 값 = X 다(바로 변경됨 경로와 같다)', async () => {
  const k = 'vm:vcA:b3-1';
  await seedV1('원장 일차', k);
  const op2 = await mkOp('원장 이차', rowsOf([k]));
  await Lg.planValues(op2.id, '원장 이차', [{ key: k, account: 'root', value: TAG.V2 }]); await Lg.markSent(op2.id, k, 'root');
  const m = await Lg.markCheck(op2.id, k, 'root', { oldValue: TAG.X, event: 'verify-pending' });
  assert.deepEqual(m, { ok: true, prevIssue: '', hasCurrent: true, replacedCurrent: true });
  const h = await histOf(k);   // 값 보기(show)가 이력에 '봤다' 를 남기므로 먼저 읽는다
  let s = await show(k);
  assert.deepEqual([s.phase, s.cur, s.plan, s.campaign, s.verifiedAt], ['check', 'X', 'V2', null, null], '예정 값은 그대로 · X 는 이 포탈이 검증한 값이 아니다');
  const rep = h.find((x) => x.event === 'cur-replaced');
  assert.ok(rep && rep.op_id === op2.id, '밀려난 값은 이력 사건으로');
  assert.equal(which(V.openStrict(rep.value).value), 'V1', '밀려난 값은 이력에서 꺼낼 수 있다');
  assert.equal(h[h.length - 1].event, 'verify-pending', '계정의 마지막 이력은 본 사건 그대로(러너가 이것으로 상태를 가린다)');
  // 뒤늦은 검증(러너의 검증 경로는 이전 값을 넘기지 않는다)
  assert.equal((await Lg.commitVerified(op2.id, '원장 이차', k, 'root', {})).ok, true);
  s = await show(k);
  assert.deepEqual([s.phase, s.cur, s.prev, s.plan, s.campaign], ['verified', 'V2', 'X', null, '원장 이차'], '예전: 이전 값 = 낡은 V1 · X 는 어디에도 없었다');
  // 바로 변경됨 경로
  const k2 = 'vm:vcA:b3-2';
  await seedV1('원장 삼차', k2);
  const op4 = await mkOp('원장 사차', rowsOf([k2]));
  await Lg.planValues(op4.id, '원장 사차', [{ key: k2, account: 'root', value: TAG.V2 }]); await Lg.markSent(op4.id, k2, 'root');
  await Lg.commitVerified(op4.id, '원장 사차', k2, 'root', { oldValue: TAG.X });
  const d = await show(k2);
  assert.deepEqual([d.cur, d.prev, d.plan], [s.cur, s.prev, s.plan], '두 경로의 원장이 같다');
});

test('B3 — 로그인에 쓴 값이 원장의 현재 값과 같거나 모르면 현재 값 · 작전 · 시각을 건드리지 않는다', async () => {
  for (const [i, oldValue] of [TAG.V1, null].entries()) {
    const k = `vm:vcA:b3-same-${i}`;
    await seedV1(`원장 같은 값 ${i}`, k);
    const before = await show(k);
    const op2 = await mkOp(`원장 같은 값 뒤 ${i}`, rowsOf([k]));
    await Lg.planValues(op2.id, `원장 같은 값 뒤 ${i}`, [{ key: k, account: 'root', value: TAG.V2 }]); await Lg.markSent(op2.id, k, 'root');
    const m = await Lg.markCheck(op2.id, k, 'root', { oldValue });
    assert.equal(m.replacedCurrent, false);
    const s = await show(k);
    assert.deepEqual([s.cur, s.plan, s.campaign, s.verifiedAt, s.changedAt], ['V1', 'V2', before.campaign, before.verifiedAt, before.changedAt]);
    assert.equal((await histOf(k)).some((x) => x.event === 'cur-replaced'), false);
  }
});

test('B4 — 거부가 확인된 원장 값: 사람이 미변경으로 정리해도 "끝난 서버" 질의에 걸리지 않는다', async () => {
  const db = await pwDb();
  const done = (campaign) => db.all(`SELECT key FROM ledger WHERE campaign = ? AND phase = 'verified' AND plan IS NULL AND ${Lg.NOT_STALE()}`, campaign).map((r) => r.key);
  // (가) X 로 로그인해 확인 필요가 됐다가 미변경으로 정리 — 현재 값 = X(작전 없음)
  const k = 'vm:vcA:b4-1';
  await seedV1('거부 일차', k);
  assert.deepEqual(done('거부 일차'), [k]);
  const op2 = await mkOp('거부 이차', rowsOf([k]));
  await Lg.planValues(op2.id, '거부 이차', [{ key: k, account: 'root', value: TAG.V2 }]); await Lg.markSent(op2.id, k, 'root');
  await Lg.recordAttempts(op2.id, [{ key: k, account: 'root', fp: await Lg.fingerprint(TAG.V1), result: 'reject' }, { key: k, account: 'root', fp: await Lg.fingerprint(TAG.X), result: 'ok' }]);
  assert.equal((await staleOf(k)).op_id, op2.id, '원장의 현재 값이 거부된 것을 적는다');
  await Lg.markCheck(op2.id, k, 'root', { oldValue: TAG.X });
  assert.equal(await staleOf(k), null, '현재 값 자리가 방금 로그인된 값으로 바뀌었다 — 표지는 밀려난 값의 것이다');
  await Lg.dropPlan(op2.id, k, 'root', 'manual-unchanged');
  const s = await show(k);
  assert.deepEqual([s.cur, s.plan, s.campaign], ['X', null, null], '서버의 실제 값이 원장에 있다(예전: 거부된 V1 이 예전 작전의 검증됨으로 남았다)');
  assert.deepEqual(done('거부 일차'), [], '예전 작전의 끝난 서버가 아니다');
  // (나) 후보가 전부 거부돼 로그인하지 못한 서버(확인 필요를 거치지 않는다) — 표지가 남는다
  const k2 = 'vm:vcA:b4-2';
  await seedV1('거부 삼차', k2);
  const op4 = await mkOp('거부 사차', rowsOf([k2]));
  await Lg.planValues(op4.id, '거부 사차', [{ key: k2, account: 'root', value: TAG.V2 }]);
  await Lg.recordAttempts(op4.id, [{ key: k2, account: 'su:root', fp: await Lg.fingerprint(TAG.X), result: 'reject' }]);
  assert.equal(await staleOf(k2), null, '현재 값이 아닌 값의 거부는 표지가 아니다');
  await Lg.recordAttempts(op4.id, [{ key: k2, account: 'su:root', fp: await Lg.fingerprint(TAG.V1), result: 'reject' }, { key: k2, account: 'su:root', fp: await Lg.fingerprint(TAG.V1), result: 'reject' }]);
  assert.equal((await staleOf(k2)).op_id, op4.id, 'su 로 본 계정도 그 계정의 표지다');
  const h = (await histOf(k2)).filter((x) => x.event === 'cur-reject');
  assert.equal(h.length, 1); assert.equal(h[0].op_id, null, '이력 사건에는 회차를 싣지 않는다(러너의 "이 회차의 마지막 이력" 판정을 흐리지 않는다)'); assert.equal(h[0].value, null);
  await Lg.dropPlan(op4.id, k2, 'root', 'unchanged');
  assert.equal((await show(k2)).phase, 'verified');
  assert.deepEqual(done('거부 삼차'), [], '거부된 값은 끝난 서버가 아니다(예전: 걸렸다)');
  // 새 값이 검증되면 표지가 끝난다
  const op5 = await mkOp('거부 오차', rowsOf([k2]));
  await Lg.planValues(op5.id, '거부 오차', [{ key: k2, account: 'root', value: TAG.V2 }]); await Lg.markSent(op5.id, k2, 'root'); await Lg.commitVerified(op5.id, '거부 오차', k2, 'root', {});
  assert.equal(await staleOf(k2), null); assert.deepEqual(done('거부 오차'), [k2]);
  // 로그인된 기록 · 원장에 없는 서버는 건드리지 않는다
  await Lg.recordAttempts(op5.id, [{ key: k2, account: 'root', fp: await Lg.fingerprint(TAG.V2), result: 'ok' }, { key: 'vm:vcA:none', account: 'root', fp: 'x'.repeat(22), result: 'reject' }]);
  assert.equal(await staleOf(k2), null);
});

/* ── B2: 포탈 밖 사본 ── */
test('B2 — 포탈 밖 사본 내보내기는 행을 푸는 동안 이벤트 루프를 내준다', async () => {
  const db = await pwDb();
  const one = V.sealAlways('Bulk#Value-000001');
  const N = 12000;
  db.tx(() => { for (let i = 0; i < N; i += 1) db.run('INSERT INTO ledger (key, account, name, corp, kind, cur, prev, plan, phase, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)', `bulk:${i}`, 'root', `n${i}`, 'zz', 'vm-linux', one, one, null, 'verified', 1); });
  try {
    // 부하(전량 시험의 병렬 실행)에서 한 번의 측정은 흔들린다(반증 — 8회 중 3회 실패) — 세 번까지 재고, 한 번이라도 비율 안이면 통과. 양보가 없으면(고치기 전 1.17 ~ 1.75) 세 번 다 넘는다.
    let best = null;
    for (let k = 0; k < 3; k += 1) {
      const t0 = performance.now();
      for (let i = 0; i < N * 2; i += 1) V.openStrict(one);
      const solid = performance.now() - t0;
      let on = true; let last = performance.now(); let gap = 0;
      const spin = () => { if (!on) return; const n = performance.now(); gap = Math.max(gap, n - last); last = n; setImmediate(spin); };
      setImmediate(spin);
      const r = await F.exportLedger('Correct-Horse-Battery-9', { by: 'alice' }); on = false;
      assert.equal(r.unreadable, 0); assert.ok(r.count >= N);
      if (!best || gap / solid < best.gap / best.solid) best = { gap, solid };
      if (gap < solid * 0.8) break;
    }
    const { gap, solid } = best;
    assert.ok(gap < solid * 0.8, `행을 푸는 동안 다른 일이 돈다(가장 긴 막힘 ${gap.toFixed(0)}ms · 한 덩어리로 풀면 ${solid.toFixed(0)}ms)`);
  } finally { db.run("DELETE FROM ledger WHERE key LIKE 'bulk:%'"); }
});

/* ── D3 · B9: 새 값 기준 ── */
test('D3 — 최소 길이 칸이 비었거나 수가 아니면 기본값 · 저장된 값을 유지한다(하한 8자로 내려가지 않는다)', () => {
  for (const v of ['', '   ', null, undefined, true, false, [], {}, 'abc', '12abc', NaN, Infinity, '1e3']) {
    assert.equal(P.normalizeComplexity({ minLen: v }).minLen, P.DEFAULT_COMPLEXITY.minLen, `입력 ${JSON.stringify(v)}`);
    assert.equal(P.minLenGiven(v), false);
  }
  assert.equal(P.normalizeComplexity({ minLen: 20 }).minLen, 20);
  assert.equal(P.normalizeComplexity({ minLen: ' 18 ' }).minLen, 18);
  assert.equal(P.normalizeComplexity({ minLen: 3 }).minLen, 8, '준 값이 하한보다 작으면 하한(예전 그대로)');
  assert.equal(P.normalizeComplexity({ minLen: 999 }).minLen, 64);
  // 설정 저장: 지금 저장된 값(20)에 빈 칸을 보내면 20 그대로
  const base = { ...ST.DEFAULTS, complexity: { ...ST.DEFAULTS.complexity, minLen: 20, special: false } };
  for (const v of ['', null, true]) assert.equal(ST.normalizeSettings({ complexity: { minLen: v } }, base).complexity.minLen, 20, `입력 ${JSON.stringify(v)} — 예전: 8`);
  assert.equal(ST.normalizeSettings({ complexity: { minLen: 16 } }, base).complexity.minLen, 16);
  assert.equal(ST.normalizeSettings({ complexity: { upper: 'x' } }, base).complexity.special, false, '안 준 칸은 저장된 값');
  assert.equal(ST.normalizeSettings({ complexity: { special: true } }, base).complexity.special, true);
});

test('B9 — 설정의 최소 길이가 장비 종류의 길이 상한보다 크면 "짧다" 가 아니라 원인을 말한다', () => {
  const cx = { minLen: 24, upper: true, lower: true, digit: true, special: true };
  assert.deepEqual(P.checkPassword('Aa1#'.repeat(5), { complexity: cx, kind: 'idrac' }).issues, ['min-over-device']);
  assert.deepEqual(P.checkPassword('Aa1#'.repeat(7), { complexity: cx, kind: 'idrac' }).issues, ['min-over-device'], '길다 · 짧다 로 갈라 말하지 않는다');
  assert.deepEqual(P.checkPassword('Aa1#'.repeat(5), { complexity: cx, kind: 'vm-linux' }).issues, ['short'], '상한이 넉넉한 종류는 예전 그대로');
  assert.deepEqual(P.checkPassword('Aa1#'.repeat(5), { complexity: { ...cx, minLen: 20 }, kind: 'idrac' }).ok, true, '같으면 맞출 수 있다');
  assert.ok(P.ISSUE_TEXT['min-over-device'] && /최소 길이/.test(P.ISSUE_TEXT['min-over-device']));
  const r = P.planPasswords({ method: 'random', targets: [{ key: 'idrac:1', kind: 'idrac', accounts: ['root'] }], secrets: {}, complexity: { ...cx, minLen: 40 } });
  assert.equal(r.ok, false); assert.ok(JSON.stringify(r).includes('min-over-device'));
});

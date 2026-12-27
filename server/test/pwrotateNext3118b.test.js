// v3.118 그룹 B(항목 2 — 사용자 결정 '작전 단위로') — 공통 값 갱신의 판정을 회차 단위에서 **같은 작전 이름(campaign)의 회차 전체**로.
//   재현(수정 전): 같은 작전을 법인별 회차 둘로 나눠 닫으면 어느 회차도 '그 계정을 쓰는 서버 전부' 를 채우지 못해 공통 값이 영영 낡은 채였다.
//   실제 서버 · 등록부에 접속하지 않는다 — 원장은 격리된 설정 폴더의 pwrotate.db, 등록부 · 저장 함수는 전부 주입한 가짜(_deps)다.
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripComments } from './_stripComments.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwnext118b-'));
process.env.CONFIG_DIR = tmp;
process.env.DATA_SOURCE = 'live';   // 실제 모드의 일을 시험한다 — 데모는 등록부에 쓰지도 엣지에 맡기지도 않는다(v3.141)
const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));

const O = await import('../src/pwrotate/ops.js');
const R = await import('../src/pwrotate/runner.js');
const Lg = await import('../src/pwrotate/ledger.js');
const C = await import('../src/pwrotate/credsync.js');

const NEW = 'New#Shared-Value1';
const OTHER = 'Other#Shared-Value2';
const ZERO = { updated: 0, stale: 0, failed: 0 };

function rowsOf(keys, { corp = 'vcA', kind = 'bm-linux', channel = 'ssh' } = {}) {
  return keys.map((key, i) => ({ key, kind, family: kind === 'idrac' ? 'device' : 'linux', channel, noChannel: '', name: `srv-${key}`, hostName: `srv-${key}`, ip: `10.9.${corp.length}.${i + 1}`, port: 22, corp, corpName: corp, vcenterId: corp, datacenterId: '', exec: 'local', ad: 'unknown', adDc: null, laps: null, source: 'test', account: kind === 'idrac' ? 'root' : '' }));
}
// 회차 만들기 — 돌려받은 것에 작전 이름을 붙여 둔다(아래 plan · verify 가 러너처럼 그 회차의 작전 이름으로 원장에 적는다)
const mkOp = async (name, rows, extra = {}) => ({ ...(await O.createOp({ campaign: name, kind: 'os', method: 'single', singleScope: 'all', candidates: ['Old#Pass1'], accounts: { linuxLogin: ['root'] }, pilotCount: 5, ...extra }, { by: 'alice', _targets: { rows } })), campaign: name });
async function plan(op, key, value, { account = 'root', send = true } = {}) {
  await Lg.planValues(op.id, op.campaign, [{ key, account, value, name: key, ip: '', corp: 'vcA', kind: 'bm-linux' }], { by: 'alice' });
  if (send) await Lg.markSent(op.id, key, account);
}
async function verify(op, key, value, o = {}) {
  await plan(op, key, value, o);
  assert.equal((await Lg.commitVerified(op.id, op.campaign, key, o.account || 'root', {})).ok, true);
}
/** 실제 닫기 → 닫기 라우트가 하는 것과 같은 순서로 공통 값 판정. */
async function closeAndSync(op, deps) { await R.closeOp(op.id, {}); return C.syncSharedForOp(op.id, { by: 'alice', _deps: deps }); }

/* OS 공통 계정 하나(acc-1 · root)를 쓰는 서버 등록부 — 법인이 다른 서버가 같은 공통 계정을 쓴다. 저장 호출은 saved 에 남긴다(값은 시험 안에서만 대조). */
function osDeps(serverIds, { saved = [], vms = [], guest = { vcenters: {} }, guestSaved = [] } = {}) {
  const acc = { id: 'acc-1', kind: 'os', username: 'root', password: 'stored-old', logon: '' };
  return {
    bmstor: { registryLoadError: () => null, listBmServersRaw: () => serverIds.map((id) => ({ id, os: 'linux', agent: '' })) },
    keyStore: { keyStoreLoadError: () => null, accountById: (id) => (id === acc.id ? { ...acc } : null), accountFamily: () => 'linux' },
    refs: { accountSides: () => [{ shared: false, unread: false, ef: { accountId: acc.id, source: 'corp' } }] },
    saveAccountChecked: async (p) => { saved.push(p); return { ok: true }; },
    guestScans: { guestScansReadError: () => null, guestScansUndecryptable: () => 0, guestScanCredJobs: () => [], setGuestScanPassword: () => ({ ok: true }) },
    store: { get: () => ({ vms: structuredClone(vms) }) },
    gpu: { gpuGuestSettingsLoadError: () => null, loadGpuGuestSettings: () => structuredClone(guest), saveGpuGuestSettings: (p) => { guestSaved.push(p); } },
    agentGpu: { gpuGuestConfigLoadError: () => null, listAssignedGpuGuestAgents: () => [], getAssignedGpuGuest: () => null, setAssignedGpuGuest: () => {} },
  };
}
const noSecrets = (r, ...values) => { const s = JSON.stringify(r); for (const v of values) assert.equal(s.includes(v), false, '요약에 값이 없다'); };

test('종단 — 같은 작전을 법인별 회차 둘로 나눠 닫으면 마지막 회차에서 공통 계정이 갱신된다(OS 공통 계정)', async () => {
  const CAMP = '침해 대응 십이월';
  const saved = [];
  const deps = osDeps(['a1', 'a2', 'b1'], { saved });
  const opA = await mkOp(CAMP, rowsOf(['bm:a1', 'bm:a2'], { corp: 'vcA' }));
  const opB = await mkOp(CAMP, rowsOf(['bm:b1'], { corp: 'vcB' }));   // 같은 작전 · 다른 법인의 회차(둘이 함께 열려 있다)
  await verify(opA, 'bm:a1', NEW); await verify(opA, 'bm:a2', NEW);
  // 한 회차(법인 B)가 아직 끝나지 않았다 — 갱신하지 않고 낡음으로 센다
  let r = await closeAndSync(opA, deps);
  assert.deepEqual(r.accounts, { updated: 0, stale: 1, failed: 0 });
  assert.equal(saved.length, 0, '법인 B 의 서버가 아직 옛 값이다 — 공통 값을 바꾸면 그 서버에 틀린 값을 넣게 된다');
  // 법인 B 회차가 같은 단일 값으로 남은 서버를 마저 바꾸고 닫는다 → 그 계정을 쓰는 서버 전부가 이 작전에서 검증됐다
  await verify(opB, 'bm:b1', NEW);
  r = await closeAndSync(opB, deps);
  assert.deepEqual(r.accounts, { updated: 1, stale: 0, failed: 0 }, '예전: 회차 단위 판정이라 { updated: 0, stale: 1 } 이었다');
  assert.equal(saved.length, 1);
  assert.deepEqual([saved[0].input.id, saved[0].input.password === NEW, saved[0].by], ['acc-1', true, 'alice'], '쓰기는 서버 접속 화면과 같은 길 · 새 값 하나');
  assert.ok(['a1', 'a2', 'b1'].includes(saved[0].verifyServerId), '그 계정을 쓰는 서버 한 대로 먼저 로그인을 본다');
  // 응답에는 수만 — 값 · 계정 이름 · 서버 key 가 없다
  noSecrets(r, NEW, 'stored-old');
  assert.deepEqual(Object.keys(r).sort(), ['accounts', 'errors', 'guestScans', 'guestShared', 'idracAccounts', 'ran', 'scanRanges']);
  for (const k of ['accounts', 'scanRanges', 'guestShared', 'guestScans', 'idracAccounts']) assert.deepEqual(Object.keys(r[k]).sort(), ['failed', 'stale', 'updated']);
  assert.equal(/bm:|acc-1|root/.test(JSON.stringify(r)), false);
  assert.match(C.sharedSyncNote(r), /공통 계정 — 갱신 1 · 건너뜀 0/);
});

test('종단 — 한 vCenter 의 VM 을 두 회차로 나눠 바꿔도(앞 회차가 닿지 못한 VM 을 다음 회차가 마저) 게스트 공용 계정이 갱신된다', async () => {
  const CAMP = '게스트 나눔';
  const vm = (n) => ({ id: `vcG:vm-${n}`, vcenterId: 'vcG', name: `vm${n}`, guestOS: 'Rocky Linux 9 (64-bit)', powerState: 'POWERED_ON', toolsStatus: 'RUNNING' });
  const guestSaved = [];
  const deps = osDeps([], { vms: [vm(1), vm(2)], guest: { vcenters: { vcG: { username: 'root', password: 'stored-old' } } }, guestSaved });
  const rows = () => rowsOf(['vm:vcG:vm-1', 'vm:vcG:vm-2'], { corp: 'vcG', kind: 'vm-linux' });
  const op1 = await mkOp(CAMP, rows());
  await verify(op1, 'vm:vcG:vm-1', NEW);                    // vm-2 는 이 회차에서 닿지 못했다
  let r = await closeAndSync(op1, deps);
  assert.deepEqual(r.guestShared, { updated: 0, stale: 1, failed: 0 }); assert.equal(guestSaved.length, 0);
  const op2 = await mkOp(CAMP, rows());                     // 같은 작전의 다음 회차 — 이미 검증된 vm-1 은 다시 바꾸지 않고 남은 vm-2 만 마저 바꾼다
  await verify(op2, 'vm:vcG:vm-2', NEW);
  r = await closeAndSync(op2, deps);
  assert.deepEqual(r.guestShared, { updated: 1, stale: 0, failed: 0 });
  assert.deepEqual(guestSaved, [{ vcenters: { vcG: { password: NEW } } }], '계정 이름은 보내지 않는다 · 값 하나');
  assert.deepEqual(r.errors, []);
  noSecrets(r, NEW);
});

test('한 회차가 아직 안 끝났으면 갱신하지 않는다 — 보냈지만 검증 전 · 값이 갈림 · 다시 바꾸는 중 · 재검증 거부', async () => {
  const CAMP = '덜 끝난 작전';
  const saved = [];
  const deps = osDeps(['c1', 'c2'], { saved });
  const op1 = await mkOp(CAMP, rowsOf(['bm:c1'], { corp: 'vcA' }));
  const op2 = await mkOp(CAMP, rowsOf(['bm:c2'], { corp: 'vcB' }));
  await verify(op1, 'bm:c1', NEW);
  // ① 다른 회차가 새 값을 보냈지만 아직 검증하지 못했다(결과 모름) — 검증된 것이 아니다
  await plan(op2, 'bm:c2', NEW);
  let r = await C.syncSharedForOp(op1.id, { _deps: deps });
  assert.deepEqual(r.accounts, { updated: 0, stale: 1, failed: 0 }); assert.equal(saved.length, 0);
  // ② 다른 회차가 **다른 값**으로 검증했다 — 값이 갈리면 어느 쪽으로도 쓰지 않는다
  assert.equal((await Lg.commitVerified(op2.id, CAMP, 'bm:c2', 'root', {})).ok, true);
  assert.deepEqual((await C.syncSharedForOp(op1.id, { _deps: deps })).accounts, { updated: 1, stale: 0, failed: 0 }, '전제: 같은 값으로 검증되면 갱신된다(아래 단계들이 이 상태에서 하나씩 어긋난다)');
  saved.length = 0;
  const op3 = await mkOp(CAMP, rowsOf(['bm:c2'], { corp: 'vcB' }));
  await verify(op3, 'bm:c2', OTHER);
  for (const op of [op1, op3]) { r = await C.syncSharedForOp(op.id, { _deps: deps }); assert.deepEqual(r.accounts, { updated: 0, stale: 1, failed: 0 }); noSecrets(r, NEW, OTHER); }
  assert.equal(saved.length, 0);
  // ③ 같은 값으로 돌아왔다가, 또 다른 회차가 그 서버를 **다시 바꾸는 중**(예정 값이 걸려 있다)이면 검증된 것으로 세지 않는다
  const op4 = await mkOp(CAMP, rowsOf(['bm:c2'], { corp: 'vcB' }));
  await verify(op4, 'bm:c2', NEW);
  const op5 = await mkOp(CAMP, rowsOf(['bm:c2'], { corp: 'vcB' }));
  await plan(op5, 'bm:c2', OTHER);
  assert.deepEqual((await C.syncSharedForOp(op1.id, { _deps: deps })).accounts, { updated: 0, stale: 1, failed: 0 });
  assert.equal((await Lg.commitVerified(op5.id, CAMP, 'bm:c2', 'root', {})).ok, true);
  const op6 = await mkOp(CAMP, rowsOf(['bm:c2'], { corp: 'vcB' }));
  await verify(op6, 'bm:c2', NEW);
  // ④ 다른 회차가 검증한 서버가 재검증에서 거부됐다(거부 표지) — 전부 검증됨에 들지 않는다
  assert.equal(await Lg.markStale(op6.id, 'bm:c2', 'root'), true);
  assert.deepEqual((await C.syncSharedForOp(op1.id, { _deps: deps })).accounts, { updated: 0, stale: 1, failed: 0 });
  assert.equal(saved.length, 0);
  assert.equal(await Lg.clearStale('bm:c2', 'root'), true);
  assert.deepEqual((await C.syncSharedForOp(op1.id, { _deps: deps })).accounts, { updated: 1, stale: 0, failed: 0 }, '표지가 없고 전부 같은 값이면 갱신');
  assert.equal(saved.length, 1);
});

test('닫는 회차가 그 공통 값을 쓰는 서버를 하나도 직접 검증하지 않았으면 보지 않는다 — 같은 작전의 무관한 회차가 닫힐 때마다 다시 쓰지 않는다', async () => {
  const CAMP = '무관한 회차';
  const saved = [];
  const deps = osDeps(['e1', 'e2'], { saved });
  const op1 = await mkOp(CAMP, rowsOf(['bm:e1'], { corp: 'vcA' }));
  const op2 = await mkOp(CAMP, rowsOf(['bm:e2'], { corp: 'vcB' }));
  const op3 = await mkOp(CAMP, rowsOf(['x:other'], { corp: 'vcC' }));   // 그 공통 계정을 쓰지 않는 서버만 다루는 회차
  const op4 = await mkOp(CAMP, rowsOf(['bm:e9'], { corp: 'vcC' }));     // 아무것도 검증하지 않은 회차
  await verify(op1, 'bm:e1', NEW); await verify(op2, 'bm:e2', NEW); await verify(op3, 'x:other', NEW);
  let r = await C.syncSharedForOp(op3.id, { _deps: deps });
  assert.equal(r.ran, true); assert.deepEqual(r.accounts, ZERO, "쓰는 서버가 전부 같은 값으로 검증돼 있어도 이 회차의 일이 아니다('none')"); assert.equal(saved.length, 0);
  r = await C.syncSharedForOp(op4.id, { _deps: deps });
  assert.deepEqual(r.accounts, ZERO); assert.equal(saved.length, 0);
  // 예정 값을 잡았다가 보내지 않고 거둔 회차 — 그 서버에 이력은 남겼지만 **검증한 것이 아니다**(직접 검증으로 세지 않는다)
  const op5 = await mkOp(CAMP, rowsOf(['bm:e7'], { corp: 'vcC' }));
  await plan(op5, 'bm:e2', OTHER, { send: false });
  assert.equal(await Lg.dropPlan(op5.id, 'bm:e2', 'root'), true);
  r = await C.syncSharedForOp(op5.id, { _deps: deps });
  assert.deepEqual(r.accounts, ZERO); assert.equal(saved.length, 0);
  r = await C.syncSharedForOp(op2.id, { _deps: deps });
  assert.deepEqual(r.accounts, { updated: 1, stale: 0, failed: 0 }); assert.equal(saved.length, 1);
});

test("'확인 못 함' 표지는 그 vCenter 의 VM 을 직접 검증한 회차에만 — 같은 작전의 다른 회차가 검증한 VM 이 대상에 있을 뿐인 회차에는 붙이지 않는다", async () => {
  const CAMP = '인벤토리 없는 작전';
  // vcN 은 게스트 공용 계정이 있지만 스냅샷에 VM 이 없다(쓰는 VM 을 셀 수 없다)
  const deps = osDeps([], { vms: [], guest: { vcenters: { vcN: { username: 'root', password: 'stored-old' } } } });
  const op1 = await mkOp(CAMP, rowsOf(['vm:vcN:vm-1'], { corp: 'vcN', kind: 'vm-linux' }));
  await verify(op1, 'vm:vcN:vm-1', NEW);
  let r = await closeAndSync(op1, deps);
  assert.deepEqual(r.errors, ['inventory-unavailable']); assert.deepEqual(r.guestShared, ZERO);
  const op2 = await mkOp(CAMP, [...rowsOf(['vm:vcN:vm-1'], { corp: 'vcN', kind: 'vm-linux' }), ...rowsOf(['x:n2'], { corp: 'vcZ' })]);
  await verify(op2, 'x:n2', NEW);   // 이 회차는 vcN 의 VM 을 검증하지 않았다(대상 행만 있다)
  r = await closeAndSync(op2, deps);
  assert.deepEqual(r.errors, []); assert.deepEqual(r.guestShared, ZERO);
});

test('다른 작전 · 같은 이름을 다시 쓴 옛 작전의 서버는 섞이지 않는다(값이 다르면 낡음 · 현재 값이 다른 작전의 것이면 세지 않는다)', async () => {
  const saved = [];
  const deps = osDeps(['f1', 'f2'], { saved });
  // ① 이름이 다른 작전 — 두 서버가 우연히 같은 값이어도 '이 작전에서 전부 검증됨' 이 아니다
  const opX = await mkOp('작전 엑스', rowsOf(['bm:f1'], { corp: 'vcA' }));
  await verify(opX, 'bm:f1', NEW); await R.closeOp(opX.id, {});
  const opY = await mkOp('작전 와이', rowsOf(['bm:f2'], { corp: 'vcB' }));
  await verify(opY, 'bm:f2', NEW);
  let r = await closeAndSync(opY, deps);
  assert.deepEqual(r.accounts, { updated: 0, stale: 1, failed: 0 }); assert.equal(saved.length, 0);
  // ② 같은 이름을 다른 시기에 다시 썼다 — 옛 작전이 검증한 서버(g1 — 옛 값)는 새 회차가 건너뛰고, 새 회차는 새 값으로 g2 만 바꾼다.
  //    원장에서 옛 작전과 새 작전은 구별되지 않지만(이름뿐), 쓰는 서버의 **원장 현재 값**이 갈려 갱신되지 않는다(낡음 — 틀린 값을 쓰지 않는다).
  const deps2 = osDeps(['g1', 'g2'], { saved });
  const REUSE = '분기 정기 변경';
  const old = await mkOp(REUSE, rowsOf(['bm:g1'], { corp: 'vcA' }));
  await verify(old, 'bm:g1', OTHER); await R.closeOp(old.id, {});
  const again = await mkOp(REUSE, rowsOf(['bm:g1', 'bm:g2'], { corp: 'vcA' }));
  await verify(again, 'bm:g2', NEW);
  r = await closeAndSync(again, deps2);
  assert.deepEqual(r.accounts, { updated: 0, stale: 1, failed: 0 }); assert.equal(saved.length, 0); noSecrets(r, NEW, OTHER);
  // ③ 그 서버(g1)를 **다른 작전**이 같은 새 값으로 다시 바꿨다 — 현재 값은 같아졌지만 그 값을 검증한 것은 이 작전이 아니다(세지 않는다)
  const third = await mkOp('다른 이름의 작전', rowsOf(['bm:g1'], { corp: 'vcA' }));
  await verify(third, 'bm:g1', NEW);
  assert.deepEqual((await C.syncSharedForOp(again.id, { _deps: deps2 })).accounts, { updated: 0, stale: 1, failed: 0 });
  assert.deepEqual((await C.syncSharedForOp(third.id, { _deps: deps2 })).accounts, { updated: 0, stale: 1, failed: 0 });
  assert.equal(saved.length, 0);
});

test('종류별 분기는 그대로 — 같은 작전 이름의 iDRAC 회차 둘은 합치고, OS 회차는 iDRAC 공통 계정을 보지 않는다 · 단일 비밀번호 방식이 아닌 회차는 갱신하지 않는다', async () => {
  const CAMP = '장비와 서버 함께';
  const devs = [{ id: 'd1', username: 'root' }, { id: 'd2', username: 'root' }];
  const accounts = [{ id: 'ia', kind: 'idrac', username: 'root', password: 'stored-old', copies: ['d1', 'd2'] }];
  const saved = [];
  const ideps = {
    scanRanges: { scanRangesLoadError: () => null, listScanRanges: () => [], getScanRangeRaw: () => null, saveScanRanges: () => ({ ok: true }) },
    idrac: { registryLoadError: () => null, loadRegistry: () => structuredClone(devs), isHpeEntry: () => false, makeScanReplaceScope: () => () => false },
    keyStore: { keyStoreLoadError: () => null, listAccountsRaw: () => structuredClone(accounts), saveAccount: (b, o) => { saved.push([b, o]); return { ok: true }; } },
  };
  const mkI = (keys, corp) => mkOp(CAMP, rowsOf(keys, { corp, kind: 'idrac', channel: 'idrac' }), { kind: 'idrac', accounts: { device: 'root' } });
  const i1 = await mkI(['idrac:d1'], 'vcA'); const i2 = await mkI(['idrac:d2'], 'vcB');
  await verify(i1, 'idrac:d1', NEW);
  let r = await closeAndSync(i1, ideps);
  assert.deepEqual(r.idracAccounts, { updated: 0, stale: 1, failed: 0 }); assert.equal(saved.length, 0);
  // 같은 작전 이름의 OS 회차 — iDRAC 공통 계정 · 스캔 대역은 OS 분기가 보지 않는다(서로의 서버를 세지 않는다)
  const osOp = await mkOp(CAMP, rowsOf(['bm:h1'], { corp: 'vcA' }));
  await verify(osOp, 'bm:h1', NEW);
  r = await C.syncSharedForOp(osOp.id, { _deps: { ...osDeps(['h1']), ...{ scanRanges: ideps.scanRanges, idrac: ideps.idrac } } });
  assert.deepEqual([r.idracAccounts, r.scanRanges], [ZERO, ZERO]);
  await verify(i2, 'idrac:d2', NEW);
  r = await closeAndSync(i2, ideps);
  assert.deepEqual(r.idracAccounts, { updated: 1, stale: 0, failed: 0 });
  assert.equal(saved.length, 1); assert.deepEqual([saved[0][0].id, saved[0][0].password === NEW], ['ia', true]);
  noSecrets(r, NEW);
  // 닫는 회차가 단일 비밀번호 방식이 아니면 작전 전체가 같은 값이어도 갱신하지 않는다(예전 그대로)
  const osSaved = [];
  const od = osDeps(['k1', 'k2'], { saved: osSaved });
  const s1 = await mkOp('방식 섞임', rowsOf(['bm:k1'], { corp: 'vcA' }));
  const s2 = await mkOp('방식 섞임', rowsOf(['bm:k2'], { corp: 'vcB' }), { method: 'random' });
  await verify(s1, 'bm:k1', NEW); await verify(s2, 'bm:k2', NEW);
  assert.deepEqual((await C.syncSharedForOp(s2.id, { _deps: od })).accounts, { updated: 0, stale: 1, failed: 0 }); assert.equal(osSaved.length, 0);
  assert.deepEqual((await C.syncSharedForOp(s1.id, { _deps: od })).accounts, { updated: 1, stale: 0, failed: 0 }, '단일 비밀번호 회차를 닫을 때는 값이 전부 같으면 갱신(다른 회차의 방식이 아니라 값이 기준)');
});

test('규모 — 대상 수만큼 SQL 을 돌리지 않는다(원장을 조각으로 한 번 훑는다) · 작전 전체 2,000대 판정이 이벤트 루프에 양보한다', async () => {
  const src = stripComments(fs.readFileSync(path.join(SRC, 'pwrotate', 'credsync.js'), 'utf8'));
  // v3.118 점검(한계12): 판정 본체는 `sharedPass`(회차 닫기 · 작전 단위 다시 판정 공용)로 나왔다. v3.141 반증 B-9: 판정 재료는 `eachDone` 하나가 원장을 조각으로 훑는다(한 문장이던 때는 2만 대에서 200ms 넘게 막았다)
  const body = src.slice(src.indexOf('export async function syncSharedForOp'), src.indexOf('const _rejudging'));
  assert.equal((body.match(/db\.(all|get|run)\(/g) || []).length, 0, '본체는 스스로 조회하지 않는다(대상마다 돌 조회가 없다)'); assert.equal((body.match(/await eachDone\(/g) || []).length, 1, '판정 재료는 한 번에 훑는다');
  const read = src.slice(src.indexOf('async function eachDone'), src.indexOf('async function touchedVcenters'));
  assert.match(read, /l\.campaign = \?/); assert.match(read, /h\.op_id = \?/); assert.match(read, /LIMIT \?/); assert.match(read, /await pause\(\)/);
  const CAMP = '큰 작전'; const N = 1000;
  const ids = (p) => Array.from({ length: N }, (_, i) => `${p}${i}`);
  const saved = [];
  const deps = osDeps([...ids('ma'), ...ids('mb')], { saved });
  const opA = await mkOp(CAMP, rowsOf(ids('ma').map((x) => `bm:${x}`), { corp: 'vcA' }));
  const opB = await mkOp(CAMP, rowsOf(ids('mb').map((x) => `bm:${x}`), { corp: 'vcB' }));
  for (const [op, p] of [[opA, 'ma'], [opB, 'mb']]) {
    await Lg.planValues(op.id, CAMP, ids(p).map((x) => ({ key: `bm:${x}`, account: 'root', value: NEW })), { by: 'alice' });
    for (const x of ids(p)) { await Lg.markSent(op.id, `bm:${x}`, 'root'); await Lg.commitVerified(op.id, CAMP, `bm:${x}`, 'root', {}); }
  }
  let ticks = 0; const iv = setInterval(() => { ticks += 1; }, 1);
  const r = await C.syncSharedForOp(opB.id, { _deps: deps });
  clearInterval(iv);
  assert.deepEqual(r.accounts, { updated: 1, stale: 0, failed: 0 }); assert.equal(saved.length, 1);
  assert.ok(ticks >= 1, '판정 도중 타이머가 돈다(시간 기준 양보)');
});

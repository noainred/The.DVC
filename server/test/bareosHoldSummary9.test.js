/**
 * bareosHoldSummary9.test.js — 보안 잔여 11-27 화면 반증 9회차 N9-1 · N9-2 · N9-3(판정 코어).
 *
 *  N9-1(재현 — 탐침 18b S1): 원장(bareos-jobs.json)을 못 읽은 채 그 Director 의 인증 정지 기록이 남아 있으면 세부 응답이 bareosDirFail 을 실어
 *    세부 배너 · 머리 줄 · Summary 법인 줄이 'Director 조회 실패' 로 말하고 원장 못 읽음 · 그룹 예약 보류를 빠뜨렸다 → 원장 못 읽음도 dirFail 에서 뺀다.
 *  N9-2(재현 — 탐침 18 B · D · F): Summary Bareos 카드 '다음 회차' — ① 예약 보류 중에도 그룹 회차를 다음 실행으로 보였고 응답에 보류 표지가 없었다
 *    ② 원장을 못 읽은 범위 계정의 Director 스케줄 수가 0(읽힘 1 → 못 읽음 0 — 빈 원장으로 잡을 법인에 고른다) → bareosGroupsHeld(틱과 같은 판정) ·
 *    bareosRegistryUnreadable · 범위 보기의 schedules/next 는 null(모름). 캐시 열쇠에 보류 비트(같은 스냅샷 세대 안에서 바뀐다).
 *  N9-3: 보류 상태 · 놓침 사유 판정은 groupHold.js 하나(틱 · 스케줄 수정) — 동작은 bareosGroups2830 ⑤ ⑥ ⑦.
 */
import './_isolateConfig.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

process.env.DATA_SOURCE = 'mock';
process.env.AUTH_ENABLED = 'false';

const realFetch = globalThis.fetch;
globalThis.fetch = async (u, o) => { const s = String(u && u.url ? u.url : u); if (s.startsWith('http://127.0.0.1:')) return realFetch(u, o); throw new TypeError('fetch failed'); };

const ST = await import('../src/bareos/settings.js');
const REG = await import('../src/bareos/registry.js');
const SVC = await import('../src/bareos/service.js');
const PL = await import('../src/bareos/policy.js');
const GR = await import('../src/bareos/groups.js');
const GH = await import('../src/bareos/groupHold.js');
const RUN = await import('../src/bareos/groupRunner.js');
const { store } = await import('../src/store.js');
const { api } = await import('../src/routes/api.js');

const JF = () => path.join(process.env.CONFIG_DIR, 'bareos-jobs.json');
const BF = () => path.join(process.env.CONFIG_DIR, 'bareos.json');
let srv; let base; let VC0; let vm; let vm2; const ids = {};
const USERS = {};

before(async () => {
  await store.refresh?.().catch?.(() => {});
  SVC._setSessionFactoryForTest?.(async () => { const e = new Error('시험 — 접속하지 않음'); e.code = 'connect'; throw e; });
  const snap = store.get();
  VC0 = String((snap.vcenters || [])[0].id);
  const vms = (snap.vms || []).filter((v) => v.vcenterId === VC0 && v.template !== true && v.vcDcPath && v.folderPath && !/^vcls/i.test(String(v.name || '')));
  [vm, vm2] = vms;
  assert.ok(vm && vm2, '시험 전제: 목 인벤토리 VM 둘');
  USERS.full = { username: 'full', role: 'admin', scope: null };
  USERS.sc = { username: 'sc', role: 'admin', scope: { vcenters: [VC0] } };
  ids.dir = ST.addDirector({ name: 'bd-n9', host: '10.77.19.19', consoleName: 'bdc9', password: 'pw-n9' }).director.id;
  ST.saveSettings({ sites: [{ vcenterId: VC0, directorId: ids.dir, client: 'cl-n9-fd', storage: 'File', pool: 'Full' }] });
  REG.addJob({ vcenterId: VC0, vmId: vm.id, vmName: vm.name, dc: vm.vcDcPath, folder: vm.folderPath, directorId: ids.dir, bareosJob: 'bj-n9-a', client: 'cl-n9-fd', storage: 'File', pool: 'Full', schedule: 'Daily', level: 'Incremental', createdBy: 't9' });
  REG.addJob({ vcenterId: VC0, vmId: vm2.id, vmName: vm2.name, dc: vm2.vcDcPath, folder: vm2.folderPath, directorId: ids.dir, bareosJob: 'bj-n9-b', client: 'cl-n9-fd', storage: 'File', pool: 'Full', schedule: '', level: 'Incremental', createdBy: 't9' });
  GR.addGroup({ vcenterId: VC0, name: 'g-n9', vmIds: [vm2.id], schedule: { enabled: true, days: [0, 1, 2, 3, 4, 5, 6], time: '02:00', level: 'Incremental' } }, { by: 't9', directorId: ids.dir });
  const sched = { schedules: [{ name: 'Daily', enabled: true, jobs: [{ name: 'bj-n9-a', enabled: true }] }], preview: [{ at: Date.now() + 3600e3, schedule: 'Daily', level: 'Incremental' }] };
  fs.writeFileSync(path.join(process.env.CONFIG_DIR, 'bareos-policy.json'), JSON.stringify({ version: 1, directors: { [ids.dir]: { data: { scheduler: { value: sched, at: Date.now() } } } }, sched: {} }));
  PL._resetPolicyForTest();
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = USERS[req.headers['x-u']] || null; next(); });
  app.use('/api', api);
  srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  base = `http://127.0.0.1:${srv.address().port}/api`;
});
after(() => { srv?.close(); globalThis.fetch = realFetch; });

const get = async (p, u = 'full') => {
  const r = await realFetch(`${base}${p}`, { headers: { 'x-u': u } });
  const txt = await r.text();
  let j = null; try { j = JSON.parse(txt); } catch { /* JSON 아님 */ }
  assert.equal(r.status, 200, `${p}(${u}): ${txt.slice(0, 200)}`);
  return j;
};
const summary = async (u = 'full') => { const j = await get('/tools/backup-summary', u); return { j, row: (j.rows || []).find((r) => r.id === VC0) || {} }; };
const detail = () => get(`/tools/backup-detail?vcenterId=${encodeURIComponent(VC0)}`);
const breakReg = () => { fs.renameSync(JF(), `${JF()}.n9`); fs.mkdirSync(JF()); REG._resetForTest(); assert.ok(REG.registryLoadError(), '시험 전제: 원장 읽기 오류'); };
const fixReg = () => { fs.rmSync(JF(), { recursive: true, force: true }); fs.renameSync(`${JF()}.n9`, JF()); REG._resetForTest(); assert.equal(REG.registryLoadError(), null); };
const quiet = async (fn) => { const w = console.warn; const l = console.log; console.warn = () => {}; console.log = () => {}; try { return await fn(); } finally { console.warn = w; console.log = l; } };

test('N9-2 — 원장 못 읽음: Summary 보류 표지 · 원장 표지 · 범위 계정 Director 스케줄 수는 모름(null — 0 이 아님) · 전체 계정은 그대로 · 회복 즉시', async () => quiet(async () => {
  // 읽힘(대조) — 시드가 실제로 스케줄 1 · 다음 실행 · 그룹 다음 회차를 낸다(헛통과 방지)
  for (const u of ['full', 'sc']) {
    const { j } = await summary(u);
    assert.equal(j.bareosGroupsHeld, undefined, `${u}: 보류 아님`);
    assert.equal(j.bareosRegistryUnreadable, undefined);
    assert.equal(j.bareosPolicy?.schedules, 1, `${u}: 읽힘 스케줄 1 — ${JSON.stringify(j.bareosPolicy)}`);
    assert.ok(Number.isFinite(j.bareosPolicy?.next), `${u}: 다음 실행`);
    assert.ok(Number.isFinite(j.bareosGroups?.next), `${u}: 그룹 다음 회차`);
  }
  breakReg();
  try {
    const f = (await summary('full')).j;
    assert.equal(f.bareosGroupsHeld, 'registry', '틱과 같은 판정 — 원장 못 읽음 보류(캐시된 읽힘 판본이 아니다)');
    assert.equal(f.bareosRegistryUnreadable, true);
    assert.equal(f.bareosPolicy?.schedules, 1, '전체 보기는 법인을 고르지 않아 Director 스케줄을 그대로 안다');
    const s = (await summary('sc')).j;
    assert.equal(s.bareosGroupsHeld, 'registry');
    assert.equal(s.bareosPolicy?.schedules, null, `범위 계정 — 스케줄 수 모름(예전 0) · ${JSON.stringify(s.bareosPolicy)}`);
    assert.equal(s.bareosPolicy?.next, null, '범위 계정 — 다음 실행 모름');
  } finally { fixReg(); }
  const back = (await summary('sc')).j;
  assert.equal(back.bareosGroupsHeld, undefined, '회복 뒤 바로(같은 스냅샷 세대 — 열쇠의 보류 · 원장 비트)');
  assert.equal(back.bareosPolicy?.schedules, 1);
}));

test('N9-2 — 설정 못 읽음 보류도 Summary 가 말한다(사유 settings) · 판정은 groupRunner.groupHoldReason 하나', async () => quiet(async () => {
  assert.equal(RUN.groupHoldReason(), null);
  fs.renameSync(BF(), `${BF()}.n9`); fs.mkdirSync(BF()); ST._resetForTest();
  try {
    assert.equal(RUN.groupHoldReason(), 'settings');
    assert.equal((await summary('full')).j.bareosGroupsHeld, 'settings');
  } finally { fs.rmSync(BF(), { recursive: true, force: true }); fs.renameSync(`${BF()}.n9`, BF()); ST._resetForTest(); }
  assert.equal(RUN.groupHoldReason(), null);
  assert.equal((await summary('full')).j.bareosGroupsHeld, undefined);
  // 순서는 틱과 같다(그룹 → 원장 → 설정)
  breakReg();
  fs.renameSync(BF(), `${BF()}.n9`); fs.mkdirSync(BF()); ST._resetForTest();
  try { assert.equal(RUN.groupHoldReason(), 'registry'); } finally {
    fs.rmSync(BF(), { recursive: true, force: true }); fs.renameSync(`${BF()}.n9`, BF()); ST._resetForTest(); fixReg();
  }
}));

test('N9-1 — 원장 못 읽음 + 그 Director 인증 정지: 세부 · Summary 법인 줄은 원장 갈래(bareosDirFail 없음) · 원장이 읽히면 인증 정지는 예전대로 dirFail', async () => quiet(async () => {
  const d = (ST.loadSettings().directors || []).find((x) => x.id === ids.dir);
  const cred = ST.directorCred(d);
  SVC.bareosAuthGuard.markAuthStopped(cred.id, cred, '시험 — 인증 실패');
  try {
    assert.ok(SVC.bareosAuthGuard.peekAuthStop(cred), '시험 전제: 인증 정지 기록');
    // 대조 — 원장이 읽히면 인증 정지 법인은 dirFail(53회차 S1 그대로 · 헛통과 방지)
    const d0 = await detail();
    assert.equal(d0.bareosDirFail, true, `대조: 원장 읽힘 + 인증 정지 → Director 조회 실패 · ${JSON.stringify({ u: d0.bareosUnreadable, f: d0.bareosDirFail })}`);
    breakReg();
    try {
      const d1 = await detail();
      assert.equal(d1.bareosUnreadable, true, '결과는 모름');
      assert.equal(d1.bareosDirFail, undefined, '까닭은 원장(웹 원장 갈래 배너 — 그룹 예약 보류 문장)');
      assert.equal(d1.bareosSetUnread, undefined);
      const { j, row } = await summary('full');
      assert.equal(row.bareosUnknown, true);
      assert.equal(row.bareosDirFail, undefined, 'Summary 법인 줄 — Director 조회 실패가 아니라 원장 못 읽음');
      assert.equal(j.totals.bareosDirFailSites, 0);
    } finally { fixReg(); }
  } finally { SVC.bareosAuthGuard.clearAuthStop(cred.id); }
}));

test('N9-3 판정 코어 — groupHold: 건너뛰기 사유 우선 · 경계(at + 범위 >= 보류 시작) · 보류 시작 = 앞 훑기(없으면 처음 본 보류) · 훑기가 기록을 지운다', () => {
  GH._resetGroupHoldForTest();
  const CU = 3_600_000;
  assert.equal(GH.missReasonOf('skipped', 1_000, 500, CU), 'skipped', '회차가 가진 사유가 먼저(변이 R08)');
  assert.equal(GH.missReasonOf(undefined, 1_000, 0, CU), 'down', '보류 없음');
  assert.equal(GH.missReasonOf('', 1_000, 1_000 + CU, CU), 'held', '경계 — 같음은 held');
  assert.equal(GH.missReasonOf('', 1_000, 1_001 + CU, CU), 'down', '경계 — 1ms 넘으면 down');
  assert.equal(GH.heldFromNow(), 0);
  GH.noteHeld(5_000); GH.noteHeld(9_000);
  assert.equal(GH.heldFromNow(), 5_000, '앞 훑기가 없으면 처음 본 보류 시각(두 번째 보류 틱은 덮지 않는다)');
  assert.equal(GH.noteScan(10_000), 5_000, '훑기가 앞 보류 구간의 시작을 돌려준다');
  assert.equal(GH.heldFromNow(), 0, '훑기가 보류 기록을 지운다');
  GH.noteHeld(12_000);
  assert.equal(GH.heldFromNow(), 10_000, '앞 훑기가 있으면 그 시각부터(그 뒤의 회차는 보류 때문에 못 돌았다)');
  assert.equal(GH.noteScan(13_000), 10_000);
  GH._resetGroupHoldForTest();
});

test('9회차 변이 R03 — 보류 사유 판정(holdReasonOf): 처음 걸린 것 · 순서 · 판정 함수가 던지면 그 파일 사유로 보류(돌리지 않는다)', () => {
  const ok = () => null; const bad = () => new Error('못 읽음');
  const boom = () => { throw new Error('판정 실패'); };
  assert.equal(GH.holdReasonOf([['groups', ok], ['registry', ok], ['settings', ok]]), null);
  assert.equal(GH.holdReasonOf([['groups', ok], ['registry', bad], ['settings', bad]]), 'registry', '앞의 것이 먼저');
  assert.equal(GH.holdReasonOf([['groups', boom], ['registry', ok], ['settings', ok]]), 'groups', '던짐 = 그 파일을 못 읽음(보류 아님이 아니다)');
  assert.equal(GH.holdReasonOf([['groups', ok], ['registry', boom], ['settings', bad]]), 'registry', '던진 판정의 사유(다른 파일 이름으로 말하지 않는다)');
  assert.equal(GH.holdReasonOf([['groups', ok], ['registry', ok], ['settings', boom]]), 'settings');
  assert.equal(GH.holdReasonOf([]), null);
});

test('구조 — 보류 판정은 한 곳(groupRunner · groups 가 groupHold 를 쓴다 · 인라인 사유 식 없음) · Summary 열쇠에 보류 비트 · groupHold 는 아무것도 import 하지 않는다', () => {
  const rd = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
  const gh = rd('../src/bareos/groupHold.js');
  assert.doesNotMatch(gh, /^\s*import\s/m, 'groupHold.js 는 import 없음(groups ↔ groupRunner 순환 금지)');
  const run = rd('../src/bareos/groupRunner.js');
  assert.match(run, /const heldFrom = noteScan\(now\);/);
  assert.match(run, /const missReason = \(d\) => missReasonOf\(d\.reason, d\.slot\.at, heldFrom, catchupMs\);/);
  assert.match(run, /const hold = groupHoldReason\(\);/);
  assert.match(run, /const HOLD_CHECKS = Object\.freeze\(\[\['groups', groupsLoadError\], \['registry', registryLoadError\], \['settings', settingsUnreadableError\]\]\);\nexport function groupHoldReason\(\) \{ return holdReasonOf\(HOLD_CHECKS\); \}/, '사유 판정은 holdReasonOf 하나 · 틱 순서(그룹 → 원장 → 설정)');
  assert.doesNotMatch(run, /let _heldSince|let _lastScanAt/, '보류 상태를 groupRunner 에 따로 두지 않는다');
  const grp = rd('../src/bareos/groups.js');
  assert.match(grp, /reason: d\.action === 'fire' \? 'edited' : missReasonOf\(d\.reason, d\.slot\.at, heldFromNow\(\), CATCHUP_MS\)/);
  const v = rd('../src/routes/api/veeam.js');
  const at = v.indexOf("memoJson(req, res, 'backup-summary'");
  assert.match(v.slice(at, v.indexOf('});', at)), /\|gh\$\{bareosGroupHoldReason\(\) \|\| 0\}/, 'Summary 열쇠에 보류 비트');
  assert.match(v, /if \(bareosPolicy && regUnread && regionSet\) bareosPolicy = \{ \.\.\.bareosPolicy, schedules: null, next: null \};/);
});

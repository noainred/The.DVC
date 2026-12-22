import './_isolateConfig.js';
/**
 * 정기 점검 보고 3절 '백업 성공 · 실패 현황' — 반증 4회차(2026-12-04 · 기준 main 7ca09598) · 5회차(2026-12-07) 결함을 재현으로 고정한다(점검 기록 docs/design/periodic-report/README.md §9.6).
 *  D   데모(목) 자료로 쌓은 원장이 live 회차 3절에 섞였다 — 반증 5회차가 4회차 수정(묶음마다 표지 하나 · 모드로 가르기)의 구조 결함을 찾았다:
 *      F1 데모 모드의 실제 묶음을 데모로 · F2 데모 모드의 실제 복제 기록을 데모로 분류해 live 로 돌아오면 지웠다(자료 잃음) · F5 live 의 데모 복제 잡을 실제로 쌓았다.
 *      → 사용자 결정(2026-12-07) '출처 표지 + 데모 파일 분리': 관측마다 출처(만든 곳이 정한다) · 데모 출처는 데모 원장(periodic-demo.db — 데모 모드에서만 남긴다) ·
 *        live 는 실제 원장만 · 데모 모드는 데모 원장만 읽는다 · 데모 정리는 데모 원장을 비운다.
 *      옛 기록 — 사용자 결정 '목 사이트 id + 등록부에 없음': 한 번 · 모드와 무관 · 등록부를 못 읽으면 미룬다.
 *  N1  칸 더하기의 ALTER 와 옛 줄 고치기가 따로 자동 커밋 — 부분 실패 · 경합에서 옛 줄 표시가 빠지거나 새 줄까지 표시됐다
 *  N3  대상 · 실행 없음의 하한 — XLSX 가 하한을 빈칸으로 · HTML 안내가 '빼고 센 수' 로 틀리게 말했다
 *  N4  'none' 의 원인 — HTML 이 원인을 가르지 않았다 · F6(5회차) 원인 글이 실제 원인과 달랐다(늘 '확인 불가인 날')
 *  N5  옛 줄 표시가 Veeam 날까지 확인 불가로 만들었다
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import vm from 'node:vm';
import v8 from 'node:v8';
import express from 'express';
import { openRawDb } from './_rawDb.js';

const CFG = process.env.CONFIG_DIR;
Object.assign(process.env, { DATA_SOURCE: 'live', AUTH_ENABLED: 'false' });
delete process.env.CENTRAL_URL; delete process.env.CENTRAL_TOKEN;
// 등록부 — 복제 잡 vCenter(vc-cl · 중앙 직접) · 목 사이트 id 를 실제로 등록한 vCenter(vc-jp-east — 옛 기록 가르기가 옮기지 않는다)
const VC_FILE = path.join(CFG, 'vcenters.json');
fs.writeFileSync(VC_FILE, JSON.stringify({ vcenters: [
  { id: 'vc-cl', name: 'Clone corp', host: 'https://127.0.0.1:1', username: 'u', password: 'p' },
  { id: 'vc-jp-east', name: 'JP East', host: 'https://127.0.0.1:1', username: 'u', password: 'p' },
] }));

const L = await import('../src/periodic/backupLedger.js');
const S = await import('../src/periodic/backupStore.js');
const SV = await import('../src/periodic/backupService.js');
const R = await import('../src/periodic/rules.js');
const RD = await import('../src/periodic/render.js');
const pdb = await import('../src/periodic/db.js');
const rs = await import('../src/runtime-settings.js');
const { setPeriodicProvider } = await import('../src/periodic/providers.js');
const { dayIndex, dayStartMs } = await import('../src/util/dayKey.js');
const { yieldTurn } = await import('../src/util/timeSlice.js');
v8.setFlagsFromString('--expose_gc');   // R22 — 기억이 원래 글자를 쥐지 않는지 힙으로 본다(vm.runInNewContext('gc'))

const H = 3_600_000;
const DAY = 86_400_000;
// 기준 시각 — 실제 시각에서 날 경계로 떨어뜨려 고정(docs/rules/common.md)
const D = dayIndex(Date.now()) - 20;
const T0 = dayStartMs(D);
const TABLES = ['pr_bk_obs', 'pr_bk_seen', 'pr_bk_day', 'pr_bk_vmday', 'pr_bk_cursor'];

const veeamVc = (id, at, vms, { demo = false } = {}) => ({ id, veeam: { state: 'ok', at, ...(demo ? { demo: true } : {}), vms: vms.map(([vm, lr, lrt]) => ({ id: `${id}:${vm}`, name: vm, lr, lrt, lb: lr === 'Success' ? lrt : null })) } });
const conn = async (demo = false) => (demo ? pdb.getDemoLedgerDb() : pdb.getPeriodicDb());
const cursorOf = async (product, vc, demo = false) => (await conn(demo)).prepare('SELECT * FROM pr_bk_cursor WHERE product = ? AND vc = ?').get(product, vc);
const countOf = async (table, vc, demo = false) => (await conn(demo)).prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE vc = ?`).get(vc).n;
const countAll = async (demo) => { const c = await conn(demo); return Object.fromEntries(TABLES.map((t) => [t, c.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n])); };
const obsOfVm = async (vm, demo = false) => (await conn(demo)).prepare('SELECT COUNT(*) AS n FROM pr_bk_obs WHERE vm = ?').get(vm).n;

/** 10분마다(기본 30분 간격) 관측을 from ~ to 동안(공급자 → 실제 captureBackups). */
async function runCaptures({ from, to, vcs, step = 30 * 60_000 }) {
  for (let t = from; t <= to; t += step) {
    const day = dayIndex(t);
    const at = t - 60_000;
    setPeriodicProvider('backup-observe', async () => ({ at, vcs: vcs.map((v) => (typeof v === 'function' ? v(day, at) : v)) }));
    const r = await SV.captureBackups({ now: t });
    assert.equal(r.action, 'ok', JSON.stringify((await SV.ledgerStatus()).last ?? r));
  }
}
/** 하루에 실패(vm1) · 성공(vm2)을 한 번씩. */
const failDaily = (id, o) => (day, at) => veeamVc(id, at, [['vm1', 'Failed', Math.min(at, dayStartMs(day) + 2 * H)], ['vm2', 'Success', Math.min(at, dayStartMs(day) + 3 * H)]], o);

test('D 출처 분리 — 데모 출처는 데모 원장(데모 모드에서만) · 실제 출처는 실제 원장(데모 모드의 실제 복제 기록 포함 — F2) · live 의 데모 출처는 버림(F5) · 읽기는 모드의 원장만 · 정리는 데모 원장만', async () => {
  const cs = await import('../src/vmclone/store.js');
  const mkJob = (vmId, demo) => cs.saveJob({ vcenterId: 'vc-cl', vmId, vmName: vmId, dest: { type: 'datastore', datastoreName: 'ds1' }, schedule: { mode: 'daily', time: '01:00' }, ...(demo ? { demo: true } : {}) });
  const jR = mkJob('vm-real', false); const jD = mkJob('vm-demo', true);
  // 실제 잡은 이틀에 한 번 실패 · 데모 잡은 매일 실패(기록 시각은 관측 시각보다 앞일 때만 들어온다 — 미래 시각은 observeOf 가 받지 않는다)
  for (let k = 0; k < 9; k++) {
    cs.recordRun(jR.id, { ok: k % 2 === 0, detail: k % 2 ? 'nfs full' : '', historyAt: T0 + k * DAY + 2 * H });
    cs.recordRun(jD.id, { ok: false, detail: 'demo', historyAt: T0 + k * DAY + 3 * H });
  }
  const kR = `job:${jR.id}`; const kD = `job:${jD.id}`;

  // 0) 데모 원장 파일이 아직 없으면 데모 모드의 읽기(3절 · 적재 상태)는 빈 원장이고 파일을 만들지 않는다(absentForRead — 읽기가 빈 데모 DB 를 남기지 않게)
  rs.setDataSource('mock');
  assert.equal(fs.existsSync(pdb.demoLedgerFile()), false, '시험 전제: 데모 원장 파일 없음');
  const sec0 = await SV.backupSectionFor({ from: T0, to: T0 + 2 * DAY, now: T0 + 3 * DAY, settings: R.settingsOf({}) });
  assert.equal((sec0.corps || []).length, 0, '데모 원장이 없으면 3절 법인 0');
  const st0 = await SV.ledgerStatus();
  assert.deepEqual([st0.db?.ledger, st0.db?.obs, st0.db?.days], ['demo', 0, 0]);
  assert.equal(fs.existsSync(pdb.demoLedgerFile()), false, '데모 모드의 읽기는 데모 원장 파일을 만들지 않는다');

  // 1) 데모 모드 — 데모 Veeam(vc-us-east · 공급자가 출처 표지를 단다) · 실제 복제 잡 · 데모 복제 잡 사흘
  await runCaptures({ from: T0 + 30 * 60_000, to: T0 + 3 * DAY + 6 * H, vcs: [failDaily('vc-us-east', { demo: true })] });
  assert.ok(await cursorOf('veeam', 'vc-us-east', true), '데모 Veeam 은 데모 원장');
  for (const t of TABLES) assert.equal(await countOf(t, 'vc-us-east'), 0, `실제 원장 ${t} 에 데모 Veeam 이 없다`);
  assert.ok(await obsOfVm(kR) > 0 && (await cursorOf('clone', 'vc-cl')), '데모 모드에서도 실제 복제 기록은 실제 원장에 쌓는다(반증 5회차 F2)');
  assert.equal(await obsOfVm(kR, true), 0, '실제 복제 기록은 데모 원장에 없다');
  assert.ok(await obsOfVm(kD, true) > 0 && (await cursorOf('clone', 'vc-cl', true)), '데모 복제 잡 기록은 데모 원장(법인 · 출처마다 범위 하나)');
  assert.equal(await obsOfVm(kD), 0, '데모 복제 잡 기록은 실제 원장에 없다');
  const mockSec = await SV.backupSectionFor({ from: T0, to: T0 + 2 * DAY, now: T0 + 3 * DAY + 6 * H, settings: R.settingsOf({}) });
  assert.ok(mockSec.corps.some((c) => c.vc === 'vc-us-east'), '데모 모드의 회차는 데모 원장을 본다');
  assert.ok(!(mockSec.fails || []).some((x) => x.vm === kR), '데모 모드의 회차는 실제 원장(실제 복제 실패)을 읽지 않는다');
  assert.equal((await SV.ledgerStatus()).db.ledger, 'demo');
  const demoAtSwitch = await countAll(true);

  // 2) live — 실제 Veeam(vc-kr) · 데모 출처 Veeam(vc-auto — auto 모드가 목으로 채운 vCenter 꼴) · 복제 잡 그대로
  rs.setDataSource('live');
  const L0 = T0 + 4 * DAY;
  await runCaptures({ from: L0 + 30 * 60_000, to: L0 + 3 * DAY + 6 * H, vcs: [failDaily('vc-kr'), failDaily('vc-auto', { demo: true })] });
  assert.deepEqual(await countAll(true), demoAtSwitch, 'live 는 데모 원장에 쓰지 않는다(데모 출처는 버림 — 반증 5회차 F5)');
  for (const t of TABLES) assert.equal(await countOf(t, 'vc-auto'), 0, `실제 원장 ${t} 에 데모 출처 Veeam 이 없다`);
  assert.equal(await obsOfVm(kD), 0, 'live 의 데모 복제 잡 기록을 실제 원장에 넣지 않는다(F5)');
  assert.ok((await SV.ledgerStatus()).last.droppedDemo > 0, '버린 데모 출처 관측 수를 적재 상태에 남긴다');
  const liveSec = await SV.backupSectionFor({ from: L0, to: L0 + 2 * DAY, now: L0 + 3 * DAY + 6 * H, settings: R.settingsOf({}) });
  assert.deepEqual(liveSec.corps.map((c) => c.vc).sort(), ['vc-cl', 'vc-kr'], `live 회차는 실제 원장만: ${liveSec.corps.map((c) => c.vc)}`);
  assert.equal(L.backupSummary(liveSec).pending, 0);
  const overlap = await SV.backupSectionFor({ from: T0, to: L0 + 2 * DAY, now: L0 + 3 * DAY + 6 * H, settings: R.settingsOf({}) });
  assert.ok(overlap.corps.every((c) => ['vc-cl', 'vc-kr'].includes(c.vc)), JSON.stringify(overlap.corps.map((c) => c.vc)));
  assert.ok(!(overlap.fails || []).some((x) => /vc-us-east|vc-auto/.test(x.vc) || x.vm === kD), '데모 실패가 live 실패 목록에 없다');
  assert.ok((overlap.fails || []).some((x) => x.vm === kR), '데모 모드 동안의 실제 복제 실패는 live 회차에 있다(F2 — 예전엔 데모로 지웠다)');
  const info = await SV.ledgerStatus();
  assert.deepEqual([info.db.ledger, info.db.firstDay], ['main', D], '적재 시작 날 = 실제 원장의 첫날(데모 모드 동안 쌓은 실제 복제 기록부터)');
  // VM 단위(연속 실패 · 마지막 성공 · 주간 줄무늬)도 고른 원장만
  const keys = ['veeam|vc-us-east:vm1', 'veeam|vc-us-east:vm2', `clone|${kR}`];
  const fLive = await S.vmFacts(keys, { demo: false });
  const fMock = await S.vmFacts(keys, { demo: true });
  assert.deepEqual([fLive.get(keys[0]).runs.length, fLive.get(keys[1]).lastOkAt], [0, null], 'live 는 데모 줄을 보지 않는다');
  assert.ok(fMock.get(keys[0]).runs.length > 0 && fMock.get(keys[0]).streak > 0 && fMock.get(keys[1]).lastOkAt > 0, '데모 모드는 데모 줄을 본다');
  assert.ok(fLive.get(keys[2]).runs.length > 0, '실제 복제 줄은 실제 원장');
  assert.equal(fMock.get(keys[2]).runs.length, 0, '데모 원장에 실제 복제 줄이 없다');
  assert.deepEqual((await S.vmDayStates(keys.slice(0, 1), D, D + 3, { demo: false })).get(keys[0]), []);
  assert.ok((await S.vmDayStates(keys.slice(0, 1), D, D + 3, { demo: true })).get(keys[0]).length > 0);

  // 3) 다시 데모 — 데모 회차는 실제 원장(vc-kr · 실제 복제)을 읽지 않는다 · 데모 모드의 정리는 하지 않는다
  rs.setDataSource('mock');
  const M2 = L0 + 3 * DAY + 7 * H;
  await runCaptures({ from: M2, to: M2 + 30 * 60_000, vcs: [failDaily('vc-us-east', { demo: true })] });
  const mSec2 = await SV.backupSectionFor({ from: L0, to: L0 + 2 * DAY, now: M2 + H, settings: R.settingsOf({}) });
  assert.ok(!mSec2.corps.some((c) => c.vc === 'vc-kr'), '데모 회차에 실제 법인이 없다');
  assert.equal(await SV.purgeDemoLedger(), 0, '데모 모드에서는 지우지 않는다');

  // 4) live 의 데모 정리 — 데모 원장만 비운다(실제 원장 그대로) · 몇 번 돌아도 안전
  rs.setDataSource('live');
  const mainBefore = await countAll(false);
  const n = await SV.purgeDemoLedger();
  assert.ok(n > 0, `지운 줄 ${n}`);
  assert.deepEqual(Object.values(await countAll(true)), [0, 0, 0, 0, 0], '데모 원장이 비었다');
  assert.deepEqual(await countAll(false), mainBefore, '실제 원장은 그대로');
  assert.equal(await SV.purgeDemoLedger(), 0, '두 번째 정리는 지울 것이 없다');

  // 5) 비운 뒤 같은 날 같은 대상으로 데모 관측 — 대상 목록을 다시 쓴다(비우기 전 '같은 목록' 기억으로 건너뛰지 않는다) · 관측 줄도 다시 넣는다
  rs.setDataSource('mock');
  await runCaptures({ from: M2 + H, to: M2 + H, vcs: [failDaily('vc-us-east', { demo: true })] });
  const sn = (await conn(true)).prepare("SELECT targets FROM pr_bk_seen WHERE product = 'veeam' AND vc = 'vc-us-east' AND day = ?").get(dayIndex(M2 + H));
  assert.ok(sn?.targets, `비운 원장에 그날 대상 목록을 다시 쓴다: ${JSON.stringify(sn)}`);
  assert.ok(await countOf('pr_bk_obs', 'vc-us-east', true) > 0, '비운 뒤 관측 줄을 다시 넣는다(이미 넣음 기억을 비웠다)');
  rs.setDataSource('live');
});

test('D 정리 단계 — purge.js 기본 단계에 데모 원장 비우기가 있고 live 정리가 그것을 지운다(실제 단계 목록)', async () => {
  const P = await import('../src/mock/demo/purge.js');
  const keys = (await P._defaultStepsForTest(() => false)).map(([k]) => k);
  assert.ok(keys.includes('periodicBackup'), keys.join(','));
  rs.setDataSource('mock');
  const t = T0 + 50 * DAY;
  setPeriodicProvider('backup-observe', async () => ({ at: t - 60_000, vcs: [veeamVc('vc-purge', t - 60_000, [['vm1', 'Failed', t - H]], { demo: true })] }));
  assert.equal((await SV.captureBackups({ now: t })).action, 'ok');
  assert.ok(await cursorOf('veeam', 'vc-purge', true));
  rs.setDataSource('live');
  const r = await P.purgeDemoSeedsIfLive({ force: true });
  assert.ok(r.by?.periodicBackup > 0, JSON.stringify(r));
  assert.equal(await countOf('pr_bk_cursor', 'vc-purge', true), 0);
  assert.equal(await countOf('pr_bk_obs', 'vc-purge', true), 0);
});

test('N1 · N5 칸 더하기 — 칸마다 쓰기 잠금 트랜잭션 하나(부분 실패는 되돌림 · 그 사이 다른 연결은 쓰지 못함) · 옛 줄 표시는 Veeam 빼고', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const dir = fs.mkdtempSync(path.join(CFG, 'n1-'));
  const file = path.join(dir, 'periodic.db');
  const old = openRawDb(file);
  old.exec('CREATE TABLE pr_bk_seen (product TEXT NOT NULL, vc TEXT NOT NULL, day INTEGER NOT NULL, first_at INTEGER, last_at INTEGER, max_gap INTEGER NOT NULL DEFAULT 0, n_fresh INTEGER NOT NULL DEFAULT 0, n_stale INTEGER NOT NULL DEFAULT 0, targets TEXT, PRIMARY KEY (product, vc, day));'
    + "INSERT INTO pr_bk_seen(product, vc, day, max_gap) VALUES ('bareos', 'a', 1, 600000), ('veeam', 'a', 1, 600000), ('clone', 'a', 1, 600000);"
    + 'CREATE TABLE pr_bk_cursor (product TEXT NOT NULL, vc TEXT NOT NULL, last_at INTEGER, first_day INTEGER, sealed_to INTEGER, active_at INTEGER, PRIMARY KEY (product, vc));');
  old.close();
  const real = new DatabaseSync(file);
  const other = new DatabaseSync(file, { timeout: 0 });
  const cols = (t) => real.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
  // ① 옛 줄 고치기가 실패하면 칸 더하기도 되돌린다(다음 열기가 다시 한다 — 예전엔 칸만 남아 다음 기동이 '칸 있음' 으로 건너뛰었다)
  let failUpdate = true;
  const flaky = { prepare: (sql) => real.prepare(sql), exec: (sql) => { if (failUpdate && /^UPDATE pr_bk_seen/.test(sql)) throw new Error('database is locked'); return real.exec(sql); } };
  assert.throws(() => pdb.addBackupColumns(flaky), /locked/);
  assert.ok(!cols('pr_bk_seen').includes('lossy'), '옛 줄 고치기가 실패하면 칸도 없던 것으로');
  // ② 더하는 동안 다른 연결은 쓰지 못한다(그 사이 새 줄이 '옛 줄' 로 표시되지 않게)
  failUpdate = false;
  const seenByOther = [];
  const watch = { prepare: (sql) => real.prepare(sql), exec: (sql) => {
    const r = real.exec(sql);
    if (/^ALTER TABLE pr_bk_seen/.test(sql)) {
      try { other.exec("INSERT INTO pr_bk_seen(product, vc, day) VALUES ('clone', 'new', 2)"); seenByOther.push('wrote'); } catch (e) { seenByOther.push(String(e.message)); }
    }
    return r;
  } };
  pdb.addBackupColumns(watch);
  assert.match(seenByOther[0] || '', /locked|busy/i, `칸 더하기와 옛 줄 고치기 사이에 다른 연결이 썼다: ${seenByOther}`);
  assert.ok(cols('pr_bk_seen').includes('lossy') && cols('pr_bk_cursor').includes('src') && cols('pr_bk_seen').includes('tkv'));
  assert.ok(!cols('pr_bk_cursor').includes('demo'), '묶음 데모 표지 칸은 없다(반증 5회차 — 출처는 원장 파일로 가른다)');
  const lossy = Object.fromEntries(real.prepare("SELECT product, lossy FROM pr_bk_seen WHERE vc = 'a'").all().map((r) => [r.product, r.lossy]));
  assert.deepEqual(lossy, { bareos: 1, clone: 1, veeam: 0 }, 'Veeam 은 max_gap 이 같은 판정을 하므로 표시하지 않는다(반증 4회차 N5)');
  // ③ 다시 불러도 아무것도 하지 않는다(트랜잭션을 열지 않는다)
  const calls = []; pdb.addBackupColumns({ prepare: (sql) => real.prepare(sql), exec: (sql) => { calls.push(sql); return real.exec(sql); } });
  assert.deepEqual(calls, []);
  // ④ 빠른 확인(잠금 밖) 뒤 잠금을 잡는 사이 다른 프로세스가 칸을 더하고 옛 줄을 고쳤다 — 잠금 안에서 다시 보고 아무것도 하지 않는다(ALTER · UPDATE 없음)
  const f2 = path.join(dir, 'race.db');
  const r0 = new DatabaseSync(f2);
  r0.exec("CREATE TABLE pr_bk_seen (product TEXT, vc TEXT, day INTEGER, max_gap INTEGER); CREATE TABLE pr_bk_cursor (product TEXT, vc TEXT, src TEXT); INSERT INTO pr_bk_seen VALUES ('veeam', 'z', 1, 0);");
  const r1 = new DatabaseSync(f2);
  const seq = [];
  pdb.addBackupColumns({ prepare: (sql) => r0.prepare(sql), exec: (sql) => {
    if (sql === 'BEGIN IMMEDIATE' && !seq.length) { r1.exec('ALTER TABLE pr_bk_seen ADD COLUMN lossy INTEGER NOT NULL DEFAULT 0'); r1.exec("UPDATE pr_bk_seen SET lossy = 7"); }
    seq.push(sql.split(' ').slice(0, 2).join(' ')); return r0.exec(sql);
  } });
  // lossy — 잠금 안에서 다시 보고 건너뛴다(BEGIN · COMMIT) · src 는 있다 · kv 는 표(pr_bk_obs)가 없어 건너뛴다 · tkv 는 더한다(반증 18회차 F1 표지)
  assert.deepEqual(seq, ['BEGIN IMMEDIATE', 'COMMIT', 'BEGIN IMMEDIATE', 'ALTER TABLE', 'COMMIT'], `잠금 안에서 다시 보고 건너뛴다: ${seq}`);
  assert.ok(!r0.prepare("SELECT 1 AS x FROM sqlite_master WHERE name = 'pr_bk_obs'").get(), '없는 표는 칸 더하기가 만들지 않는다(BACKUP_SCHEMA 가 칸과 함께 만든다)');
  assert.equal(r0.prepare('SELECT lossy FROM pr_bk_seen').get().lossy, 7, '다른 프로세스가 고친 값을 다시 고치지 않는다');
  r0.close(); r1.close();
  // ⑤ 'duplicate column'(잠금 안에서는 생기지 않지만)은 이미 더해진 것으로 — 다른 오류는 던진다
  const someCol = () => ({ all: () => [{ name: 'product' }] });   // 표는 있고 더할 칸은 없다
  const dup = { prepare: someCol, exec: (sql) => { if (/^ALTER/.test(sql)) throw new Error('duplicate column name: lossy'); } };
  assert.doesNotThrow(() => pdb.addBackupColumns(dup));
  const bad = { prepare: someCol, exec: (sql) => { if (/^ALTER/.test(sql)) throw new Error('disk I/O error'); } };
  assert.throws(() => pdb.addBackupColumns(bad), /disk I\/O/);
  real.close(); other.close();
});

// 하한 · 원인 글을 보는 3절(D · D+1) — b 는 하루 대상 모름(≥) · c 는 이틀 다 대상 모름(—)
const secN3 = () => L.buildBackupSection({
  days: [D, D + 1], prevDays: [D - 2, D - 1], products: ['veeam'],
  dayRows: [
    { day: D, product: 'veeam', vc: 'a', status: 'known', targets: 10, ended: 10, ok: 9, warn: 0, fail: 1, norun: 0 },
    { day: D + 1, product: 'veeam', vc: 'a', status: 'known', targets: 10, ended: 10, ok: 10, warn: 0, fail: 0, norun: 0 },
    { day: D, product: 'veeam', vc: 'b', status: 'known', targets: 30, ended: 12, ok: 12, warn: 0, fail: 0, norun: 2 },
    { day: D + 1, product: 'veeam', vc: 'b', status: 'known', targets: null, ended: 12, ok: 12, warn: 0, fail: 0, norun: null },
    { day: D, product: 'veeam', vc: 'c', status: 'known', targets: null, ended: 8, ok: 8, warn: 0, fail: 0, norun: null },
    { day: D + 1, product: 'veeam', vc: 'c', status: 'known', targets: null, ended: 8, ok: 8, warn: 0, fail: 0, norun: null },
  ],
  vmRows: [], prevDayRows: [],
});

test('N3 대상 · 실행 없음의 하한 — 판정 하나(lowerBound) · HTML · XLSX 가 같은 값 · HTML 안내는 대상을 하한으로 설명', async () => {
  assert.equal(L.lowerBound({ kd: 0, tu: 0 }, 5), null, '알았음 줄이 없으면 모름');
  assert.deepEqual(L.lowerBound({ kd: 2, tu: 0 }, 5), { v: 5, atLeast: false });
  assert.deepEqual(L.lowerBound({ kd: 2, tu: 1 }, 42), { v: 42, atLeast: true });
  assert.equal(L.lowerBound({ kd: 2, tu: 2 }, 16), null, '모든 알았음 줄이 대상을 모르면 모름(≥ 0 이 아니다)');
  const sec = secN3();
  const rows = Object.fromEntries(sec.corps.map((c) => [c.vc, L.backupCorpRow(c, ['veeam'])]));
  assert.deepEqual([rows.b.t, rows.b.n, rows.b.tu, rows.b.kd], [42, 2, 1, 2], '대상 하한 = 아는 날 대상 30 + 모르는 날 끝난 12');
  const html = RD.renderReportHtml({ id: 'D-x', kind: 'weekly', periodFrom: T0, periodTo: T0 + 2 * DAY, periodLabel: 'x', generatedAt: T0, status: 'done', items: [], corps: [], counts: {}, overall: 'ok', backup: sec }, {});
  assert.match(html, /대상 목록을 모르는 날 \d+\(법인 · 백업 · 날\)은 대상에 그날 끝난 수만 더했고 실행 없음에서는 뺐습니다/, '대상은 하한(끝난 수를 더함) — 빼고 센 수가 아니다');
  assert.ok(!/을 빼고 센 수입니다/.test(html), '옛 안내 문장이 남지 않는다');
  // XLSX — 실제 라우트 · b 는 '≥ 42' · '≥ 2', c 는 빈칸, a 는 수
  const doc = { id: 'W-2099-01', kind: 'weekly', periodFrom: T0, periodTo: T0 + 2 * DAY, periodLabel: 'x', generatedAt: Date.now(), status: 'done', items: [],
    corps: [{ vc: 'a', name: 'A' }, { vc: 'b', name: 'B' }, { vc: 'c', name: 'C' }], counts: R.countsOf([]), overall: 'ok', corpsTotal: 3, corpsReported: 3, backup: sec };
  assert.ok((await pdb.putRun(doc, R.matrixOf(doc))).ok);
  const { api } = await import('../src/routes/api.js');
  const app = express(); app.use((req, _res, next) => { req.user = { username: 'root', role: 'admin', scope: {} }; next(); }); app.use('/api', api);
  const srv = http.createServer(app); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const res = await fetch(`http://127.0.0.1:${srv.address().port}/api/tools/periodic-report/runs/${doc.id}/export.xlsx`);
    assert.equal(res.status, 200);
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(Buffer.from(await res.arrayBuffer()));
    const sh = wb.getWorksheet('백업 법인별');
    let hdr = null; const by = {};
    sh.eachRow((r, i) => { if (i === 1) hdr = r.values; else by[r.values[1]] = r.values; });
    const ti = hdr.indexOf('대상'); const ni = hdr.indexOf('실행 없음');
    assert.deepEqual([by.A[ti], by.A[ni]], [20, 0]);
    assert.deepEqual([by.B[ti], by.B[ni]], ['≥ 42', '≥ 2'], `하한은 빈칸이 아니라 '≥ n'(HTML · 화면과 같다 — 반증 4회차 N3): ${JSON.stringify(by.B)}`);
    assert.ok([by.C[ti], by.C[ni]].every((v) => v == null || v === ''), '모두 모르면 빈칸');
  } finally { srv.closeAllConnections?.(); srv.close(); }
});

test('N4 · F6 견줄 쌍이 없음의 원인 — 메일 · 채널 · HTML 이 같은 원인 글 · 실제로 있는 원인만(적재 없음 · 일부만 적재 · 확인 불가 날 · 이번 기간 확정 전 · 앞 기간 쌍마다 빈 날)', () => {
  const base = { id: 'D-y', kind: 'weekly', periodFrom: T0, periodTo: T0 + 2 * DAY, periodLabel: 'x', generatedAt: T0, status: 'done', items: [], corps: [], counts: {}, overall: 'ok' };
  const rowsCur = [
    { day: D, product: 'veeam', vc: 'a', status: 'known', targets: 10, ended: 10, ok: 9, warn: 0, fail: 1, norun: 0 },
    { day: D + 1, product: 'veeam', vc: 'a', status: 'known', targets: 10, ended: 10, ok: 10, warn: 0, fail: 0, norun: 0 },
  ];
  const known = (day) => ({ day, product: 'veeam', vc: 'a', status: 'known', targets: 10, ended: 10, ok: 10, warn: 0, fail: 0, norun: 0 });
  const cases = [
    ['적재 없음', [], /앞 기간 적재 없음\(적재 전이거나 보관 기간 밖\)/],
    ['일부만 적재', [known(D - 1)], /앞 기간은 1 \/ 2일만 적재됨\(나머지는 적재 전이거나 보관 기간 밖\)/],
    ['확인 불가 날', [known(D - 2), { day: D - 1, product: 'veeam', vc: 'a', status: 'unknown' }], /두 기간 모든 날을 안 법인 · 백업이 없음\(확인 불가 · 확정 대기인 날이 있음\)$/],
    // 반증 5회차 F6 — 앞 기간은 날마다 적재됐고 확인 불가 날이 없는데 예전엔 늘 '확인 불가인 날이 있음' 이라 했다
    // 반증 6회차 R6-5 — 이번 기간 쪽 글은 '확정 줄이 없는 날'(적재 전 · 등록에서 빠짐 · 아직 확정할 때가 안 됨). 확정 대기는 확인 불가로 세므로 그쪽 글이다
    ['이번 기간 줄 없음', [known(D - 2), known(D - 1)], /두 기간 모든 날을 안 법인 · 백업이 없음\(이번 기간에 확정 줄이 없는 날이 있음\)$/, [rowsCur[0]]],
    ['이번 기간 확정 대기', [known(D - 2), known(D - 1)], /두 기간 모든 날을 안 법인 · 백업이 없음\(확인 불가 · 확정 대기인 날이 있음\)$/, [rowsCur[0]], [{ product: 'veeam', vc: 'a', day: D + 1 }]],
    ['앞 기간 쌍마다 빈 날', [known(D - 2), { ...known(D - 1), vc: 'b' }], /두 기간 모든 날을 안 법인 · 백업이 없음\(앞 기간에 확정 줄이 없는 날이 있음\)$/,
      [...rowsCur, { ...rowsCur[0], vc: 'b' }, { ...rowsCur[1], vc: 'b' }]],
    ['원인 여럿', [known(D - 2), { day: D - 1, product: 'veeam', vc: 'a', status: 'unknown' }], /두 기간 모든 날을 안 법인 · 백업이 없음\(이번 기간에 확정 줄이 없는 날이 있음 · 확인 불가 · 확정 대기인 날이 있음\)$/, [rowsCur[0]]],
  ];
  for (const [name, prevDayRows, re, cur = rowsCur, pending = []] of cases) {
    const sec = L.buildBackupSection({ days: [D, D + 1], prevDays: [D - 2, D - 1], dayRows: cur, vmRows: [], prevDayRows, pending, products: ['veeam'] });
    const s = L.backupSummary(sec);
    assert.equal(L.prevMode(s), 'none', name);
    assert.match(L.prevNoneCause(s), re, name);
    const inner = new RegExp(re.source.replace(/\$$/, ''));
    assert.match(RD.backupLine(sec), inner, `메일 — ${name}`);
    assert.match(RD.backupChat(sec), inner, `채널 — ${name}`);
    const html = RD.renderReportHtml({ ...base, backup: sec }, {});
    assert.match(html, new RegExp(`앞 기간과 수를 견주지 않았습니다 — ${inner.source}`), `HTML 도 원인을 가른다(반증 4회차 N4) — ${name}`);
  }
  // 원인을 모르는 옛 요약(why 없음)은 원인을 붙이지 않는다(지어내지 않는다)
  assert.equal(L.prevNoneCause({ prev: { sealed: 2, days: 2 }, cmp: { pairs: 0, of: 1 } }), '두 기간 모든 날을 안 법인 · 백업이 없음');
});


/** 옛 판(출처 표지 전)이 실제 원장에 쌓은 줄 한 벌(다섯 표) — d 날 확정 · 실패 VM 하나. */
test('D Bareos 범위 — 대상 · 완결 근거는 블록과 같은 출처의 잡만(다른 출처 잡은 관측으로만 · 자기 출처 표지)', () => {
  const now = T0 + 5 * DAY;
  // 공급자가 쓰는 잡 보기(bareosJobView)가 원장 잡의 출처 표지를 옮긴다 — 관측은 잡 표지로 원장을 가른다(시험 설치본의 데모 Director 원장은 비어 있어 여기서 고정한다)
  const digest = (demo) => ({ vmId: 'vm-v', vmName: 'vm-v', lastRun: { jobid: 7, status: 'T', startedAt: now - 2 * H, endedAt: now - H }, recentRuns: [], ...(demo ? { demo: true } : {}) });
  assert.equal(L.bareosJobView(digest(true)).demo, true);
  assert.equal(L.bareosJobView(digest(false)).demo, undefined);
  const viaView = L.observeOf({ now, vcs: [{ id: 'vc-v', bareos: { mapped: true, resultsKnown: true, at: now - 60_000, demo: true, jobs: [L.bareosJobView(digest(true))] } }] });
  assert.deepEqual(viaView.obs.map((o) => o.demo), [true], '데모 원장 잡의 실행은 데모 출처 관측');
  const job = (vmId, demo, epoch) => ({ vmId, vmName: vmId, enabled: true, missing: false, full: false, oldestAt: null, epoch, ...(demo ? { demo: true } : {}),
    runs: [{ jobid: `${vmId}-1`, status: 'E', startedAt: now - 3 * H, endedAt: now - 2 * H, msg: 'x' }] });
  for (const bDemo of [false, true]) {
    const same = job('vm-same', bDemo, now - 4 * DAY); const other = job('vm-other', !bDemo, now - DAY);
    const { obs, seen } = L.observeOf({ now, vcs: [{ id: 'vc-b', bareos: { mapped: true, resultsKnown: true, partial: false, at: now - 60_000, ...(bDemo ? { demo: true } : {}), jobs: [same, other] } }] });
    const s = seen.find((x) => x.product === 'bareos');
    assert.equal(s.demo, bDemo);
    assert.deepEqual(s.targets, ['vm-same'], `블록 출처(${bDemo ? '데모' : '실제'})와 다른 잡은 대상이 아니다`);
    assert.equal(s.horizon, now - 4 * DAY, '완결 근거도 같은 출처 잡으로만(다른 출처 잡의 더 늦은 기록 시작이 섞이지 않는다)');
    assert.deepEqual(obs.filter((o) => o.product === 'bareos').map((o) => [o.vm, o.demo]).sort(), [['vm-other', !bDemo], ['vm-same', bDemo]], '실행은 둘 다 관측 — 잡 자기 출처 표지');
  }
});

function putLegacy(c, product, vc, d) {
  const t = dayStartMs(d);
  c.prepare('INSERT OR IGNORE INTO pr_bk_obs(product, vm, ended_at, vc, day, state, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(product, `${vc}:old`, t + H, vc, d, 'fail', t + 2 * H);
  c.prepare('INSERT OR IGNORE INTO pr_bk_seen(product, vc, day, first_at, last_at, max_gap, n_fresh, targets) VALUES (?, ?, ?, ?, ?, ?, 1, ?)').run(product, vc, d, t + 2 * H, t + DAY + H, H, JSON.stringify([`${vc}:old`]));
  c.prepare('INSERT OR IGNORE INTO pr_bk_day(day, product, vc, status, targets, ended, ok, warn, fail, norun, sealed_at) VALUES (?, ?, ?, ?, 1, 1, 0, 0, 1, 0, ?)').run(d, product, vc, 'known', t + DAY + 7 * H);
  c.prepare('INSERT OR IGNORE INTO pr_bk_vmday(day, product, vm, vc, state, ended_at) VALUES (?, ?, ?, ?, ?, ?)').run(d, product, `${vc}:old`, vc, 'fail', t + H);
  c.prepare('INSERT OR IGNORE INTO pr_bk_cursor(product, vc, last_at, first_day, sealed_to, active_at) VALUES (?, ?, ?, ?, ?, ?)').run(product, vc, t + DAY + H, d, d, t + DAY + H);
}
const splitMeta = async () => (await conn()).prepare("SELECT v FROM pr_bk_meta WHERE k = 'legacy-demo-split'").get();
const series = async (vc, demo = false) => Promise.all(TABLES.map((t) => countOf(t, vc, demo)));

test('D 옛 기록 가르기 — 목 사이트 id 이고 등록부에 없는 법인만 데모 원장으로 · 한 번 · 첫 회차가 첫 관측보다 먼저여도 · 멈췄다 다시 해도 줄을 잃거나 겹치지 않음', async () => {
  // 목 사이트 id 판정(이름 없이 — 적재 줄에는 이름이 없다) · 규모 사본(-c2 ~ -c8)은 지금 MOCK_SCALE 과 무관하게 목 id
  const G = await import('../src/mock/generator.js');
  assert.deepEqual(['vc-us-west', 'vc-kr-south-c2', 'vc-kr-south-c8', 'vc-kr-south-c9', 'corp-legacy', '', null].map((x) => G.isMockSiteId(x)), [true, true, true, false, false, false, false]);
  // 이 시험 프로세스의 실제 원장은 새로 만들었다 — 만들 때 '가르기 함' 으로 적었다(뒤에 쌓인 실제 줄을 옛 기록으로 옮기지 않게)
  assert.equal(JSON.parse((await splitMeta())?.v || '{}').fresh, true, '새 원장은 만들 때 표지를 적는다');
  // 옛 판 원장 흉내 — 표지를 지우고 옛 줄을 넣는다
  const c = await conn();
  c.prepare("DELETE FROM pr_bk_meta WHERE k = 'legacy-demo-split'").run();
  const W = D + 60;
  for (const [p, v] of [['veeam', 'vc-us-west'], ['clone', 'vc-br-sao'], ['veeam', 'vc-jp-east'], ['veeam', 'corp-legacy']]) { putLegacy(c, p, v, W); putLegacy(c, p, v, W + 1); }
  // 새 판이 쓴 줄의 표지(kv · tkv — 반증 18회차 F1)도 옮긴다 — 잃으면 옮긴 새 줄이 옛 판 줄로 읽힌다(변이 F18)
  c.prepare("UPDATE pr_bk_obs SET kv = 1 WHERE vc = 'vc-us-west' AND day = ?").run(W);
  c.prepare("UPDATE pr_bk_seen SET tkv = 1 WHERE vc = 'vc-us-west' AND day = ?").run(W);
  SV._resetBackupServiceForTest();   // 재시작 흉내(가르기는 프로세스마다 한 번 확인)
  // 업그레이드 직후 첫 회차(live)가 첫 관측보다 먼저 온다 — 그 회차부터 옛 데모 기록을 싣지 않는다
  const sec = await SV.backupSectionFor({ from: dayStartMs(W), to: dayStartMs(W + 2), now: dayStartMs(W + 3), settings: R.settingsOf({}) });
  assert.deepEqual(sec.corps.map((x) => x.vc).sort(), ['corp-legacy', 'vc-jp-east'], `옮긴 법인은 live 회차에 없다 · 등록된 목 id 와 목 id 가 아닌 법인은 실제: ${sec.corps.map((x) => x.vc)}`);
  for (const vc of ['vc-us-west', 'vc-br-sao']) {
    assert.deepEqual(await series(vc), [0, 0, 0, 0, 0], `${vc} — 실제 원장에서 옮겼다`);
    assert.deepEqual(await series(vc, true), [2, 2, 2, 2, 1], `${vc} — 데모 원장에 그대로(표마다 줄 수)`);
  }
  for (const vc of ['vc-jp-east', 'corp-legacy']) {
    assert.deepEqual(await series(vc), [2, 2, 2, 2, 1], `${vc} — 실제 원장에 그대로`);
    assert.deepEqual(await series(vc, true), [0, 0, 0, 0, 0]);
  }
  const dc = await conn(true);
  assert.deepEqual([W, W + 1].map((d) => [dc.prepare("SELECT kv FROM pr_bk_obs WHERE vc = 'vc-us-west' AND day = ?").get(d)?.kv ?? null,
    dc.prepare("SELECT tkv FROM pr_bk_seen WHERE vc = 'vc-us-west' AND day = ?").get(d)?.tkv ?? null]), [[1, 1], [null, null]], '표지 칸을 그대로 옮긴다(새 줄 1 · 옛 줄 NULL)');
  const m = JSON.parse((await splitMeta())?.v || '{}');
  assert.deepEqual([m.moved, [...m.vcs].sort()], [18, ['vc-br-sao', 'vc-us-west']], JSON.stringify(m));
  // 한 번 — 재시작 뒤 같은 법인의 실제 출처 줄이 생겨도(사람이 만든 복제 잡 등) 다시 옮기지 않는다
  putLegacy(c, 'clone', 'vc-us-west', W + 5);
  SV._resetBackupServiceForTest();
  assert.equal((await SV.ensureLegacySplit()).moved, 0);
  assert.equal(await countOf('pr_bk_cursor', 'vc-us-west'), 1, '가르기 뒤에 쌓인 줄은 그대로');
  // 멈췄다 다시 — 데모 원장에 넣고 실제 원장에서 지우기 전에 멈춘 꼴(두 곳에 같은 줄) · 다시 하면 실제 원장에서 지우고 데모 원장에 한 벌만
  c.prepare("DELETE FROM pr_bk_meta WHERE k = 'legacy-demo-split'").run();
  c.prepare("DELETE FROM pr_bk_cursor WHERE vc = 'vc-us-west'").run(); c.prepare("DELETE FROM pr_bk_obs WHERE vc = 'vc-us-west'").run();
  c.prepare("DELETE FROM pr_bk_seen WHERE vc = 'vc-us-west'").run(); c.prepare("DELETE FROM pr_bk_day WHERE vc = 'vc-us-west'").run(); c.prepare("DELETE FROM pr_bk_vmday WHERE vc = 'vc-us-west'").run();
  putLegacy(c, 'veeam', 'vc-pl-central', W); putLegacy(await conn(true), 'veeam', 'vc-pl-central', W);
  SV._resetBackupServiceForTest();
  const again = await SV.ensureLegacySplit();
  assert.equal(again.ok, true, JSON.stringify(again));
  assert.deepEqual(await series('vc-pl-central'), [0, 0, 0, 0, 0]);
  assert.deepEqual(await series('vc-pl-central', true), [1, 1, 1, 1, 1], '겹치지 않는다(OR IGNORE)');
  assert.deepEqual(await series('vc-us-west', true), [2, 2, 2, 2, 1], '먼저 옮긴 줄은 그대로');
});

test('D 옛 기록 표지 — 앞 판이 만든 원장(백업 표가 이미 있음)은 표지 없이 열린다 · 처음 만드는 원장은 표지를 적는다(다른 프로세스 · 새 설정 폴더)', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { execFileSync } = await import('node:child_process');
  const dbMod = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../src/periodic/db.js');
  const probe = (dir) => JSON.parse(execFileSync(process.execPath, ['--no-warnings', '-e',
    `import(${JSON.stringify(dbMod)}).then(async (m) => { const db = await m.getPeriodicDb(); console.log(JSON.stringify(db.prepare("SELECT v FROM pr_bk_meta WHERE k = 'legacy-demo-split'").get() || null)); process.exit(0); })`],
  { env: { ...process.env, CONFIG_DIR: dir }, encoding: 'utf8' }).trim().split('\n').pop());
  const oldDir = fs.mkdtempSync(path.join(CFG, 'legacy-'));
  const od = openRawDb(path.join(oldDir, 'periodic.db'));
  od.exec('CREATE TABLE pr_bk_cursor (product TEXT NOT NULL, vc TEXT NOT NULL, last_at INTEGER, first_day INTEGER, sealed_to INTEGER, active_at INTEGER, PRIMARY KEY (product, vc));');
  od.close();
  assert.equal(probe(oldDir), null, '앞 판 원장 — 옛 기록 가르기를 해야 한다');
  const newDir = fs.mkdtempSync(path.join(CFG, 'fresh-'));
  assert.equal(JSON.parse(probe(newDir)?.v || '{}').fresh, true, '새 원장 — 옛 기록이 없다');
});

test('D 실제 공급자(backupObserveData) — 출처 표지: 데모 Veeam 결과 · 목 인벤토리 · 목 채움 vCenter · 데모 Director · 그 관측은 데모 모드에서만 남는다', async () => {
  const { store } = await import('../src/store.js');
  const { periodicProvider } = await import('../src/periodic/providers.js');
  // 실제 공급자를 다시 등록한다(앞 시험이 지어 낸 공급자를 걷어 낸다 — 라우트 등록은 빈 라우터에)
  setPeriodicProvider('backup-observe', null);
  const { registerBackupStatus } = await import('../src/routes/api/veeam.js');
  registerBackupStatus(express.Router());
  assert.ok(periodicProvider('backup-observe'), '시험 전제: 실제 공급자');
  try {
    rs.setDataSource('mock');
    await store.refresh();
    const m = await periodicProvider('backup-observe')();
    assert.ok(m.vcs.length > 0 && m.vcs.every((v) => v.veeam?.demo === true), '데모 모드 — 모든 Veeam 블록이 데모 출처');
    assert.ok(m.vcs.every((v) => v.bareos?.demo === true), '데모 Director(설정에 Director 가 없는 데모 모드) — Bareos 범위도 데모 출처');
    // 모드가 막 바뀌어 스냅샷이 아직 실제 인벤토리(목 표지 없음)여도 데모 Veeam 결과(데모 분기)를 쓰면 데모 출처 — 스냅샷 · 목 채움 표지와 따로 본다
    const real = store.snapshot;
    store.snapshot = { ...real, source: 'live', vcenters: real.vcenters.map(({ mock: _m, ...v }) => v) };
    try {
      const w = await periodicProvider('backup-observe')();
      assert.ok(w.vcs.length > 0 && w.vcs.every((v) => v.veeam?.demo === true), `데모 Veeam 분기의 결과는 데모 출처: ${JSON.stringify(w.vcs.slice(0, 1).map((v) => v.veeam && Object.keys(v.veeam)))}`);
      rs.setDataSource('live');
      const lv = await periodicProvider('backup-observe')();
      assert.ok(lv.vcs.every((v) => v.veeam?.demo !== true && v.bareos?.demo !== true), 'live · 실제 인벤토리 — 표지 없음');
      // live 로 막 바뀌었는데 스냅샷이 아직 목 인벤토리(source 'mock') — 데모 분기도 목 채움 표지도 없지만 스냅샷 출처만으로 데모(짝 지은 VM 이 가짜)
      store.snapshot = { ...real, source: 'mock', vcenters: real.vcenters.map(({ mock: _m, ...v }) => v) };
      const sm = await periodicProvider('backup-observe')();
      assert.ok(sm.vcs.length > 0 && sm.vcs.every((v) => v.veeam?.demo === true), '목 인벤토리 스냅샷의 Veeam 은 데모 출처(모드는 이미 live)');
      assert.ok(sm.vcs.every((v) => v.bareos?.demo !== true), 'Bareos 범위 표지는 Director 출처 — 스냅샷으로 정하지 않는다(잡 VM 은 Bareos 원장이 갖는다)');
    } finally { store.snapshot = real; }
    rs.setDataSource('auto');
    const now = Date.now();
    store.vcLast.set('vc-jp-east', now);
    store.vcCache.set('vc-jp-east', { ok: false, vc: {}, err: { message: 'timeout' }, at: now });
    await store.refresh();
    assert.equal(store.get().vcenters.find((x) => x.id === 'vc-jp-east')?.mock, true, '시험 전제: 목으로 채운 vCenter');
    const a = await periodicProvider('backup-observe')();
    const v = (a.vcs || []).find((x) => x.id === 'vc-jp-east');
    assert.equal(v?.veeam?.demo, true, `목 채움 vCenter 의 Veeam 은 데모 출처(짝이 가짜 — auto 모드): ${JSON.stringify(Object.keys(v?.veeam || {}))}`);
    // 시험 설치본에는 Veeam 연결이 없어 목 채움 vCenter 의 Veeam 이 'unlinked' 다 — 실제 공급자 출력 그대로에 Veeam 결과만 끼워 적재까지 잇는다
    const at = Date.now() - 60_000;
    setPeriodicProvider('backup-observe', async () => ({ ...a, vcs: a.vcs.map((x) => (x.id === 'vc-jp-east' ? { ...x, veeam: { ...veeamVc(x.id, at, [['vm1', 'Failed', at - H]]).veeam, demo: x.veeam.demo } } : x)) }));
    const demoBefore = await countAll(true);
    const mainBefore = await series('vc-jp-east');   // 앞 시험의 옛 기록(등록된 목 id — 실제 원장에 남겼다)
    assert.equal((await SV.captureBackups({ now: Date.now() })).action, 'ok');
    assert.deepEqual(await series('vc-jp-east'), mainBefore, 'auto 모드(데모 모드 아님) — 데모 출처 Veeam 은 실제 원장에 넣지 않는다');
    assert.equal(await obsOfVm('vc-jp-east:vm1'), 0);
    assert.deepEqual(await countAll(true), demoBefore, '데모 원장에도 넣지 않는다(버림)');
    assert.ok((await SV.ledgerStatus()).last.droppedDemo >= 1);
  } finally {
    rs.setDataSource('live');
  }
});

test('R6-1 복제 출처는 실행마다 — 실제 잡의 모의 실행(표지 · 표지 전 결과 줄)은 데모 · 실제 실행은 실제(RPO · 마지막 성공 포함) · 표지 전 데모 시드(사본 ref)는 잡째 데모 · 실제 실행기가 표지를 적는다', async () => {
  const cs = await import('../src/vmclone/store.js');
  const now = Date.now();
  const mk = (vmId) => cs.saveJob({ vcenterId: 'vc-cl', vmId, vmName: vmId, dest: { type: 'datastore', datastoreName: 'ds1' }, schedule: { mode: 'daily', time: '01:00' } });
  const j = mk('vm-r61');
  cs.recordRun(j.id, { ok: true, detail: '', historyAt: now - 3 * DAY });                                   // 실제 성공
  cs.recordRun(j.id, { ok: false, detail: 'nfs full', historyAt: now - 2 * DAY });                          // 실제 실패
  cs.recordRun(j.id, { ok: true, detail: 'mock 복제 완료 — old', historyAt: now - 2 * DAY + H });          // 표지 전 모의 실행(결과 줄 머리로 안다)
  cs.recordRun(j.id, { ok: true, detail: '복제 완료 — x', demo: true, historyAt: now - DAY });              // 표지 있는 모의 실행 — 표지만으로 안다(결과 줄 글이 바뀌어도)
  const seed = mk('vm-r61-seed');   // 표지가 생기기 전 판의 데모 시드 — 표지 없이 합성 사본 ref 로만 안다
  cs.recordRun(seed.id, { ok: false, detail: 'seed', historyAt: now - DAY, addClone: { name: 'seed-bak', ref: 'mock-demo-1', at: now - DAY } });
  const src = (await SV._cloneSourcesForTest(now)) || [];
  const of = (job) => src.filter((x) => x.key === `job:${job.id}`);
  const [real, sim] = [of(j).find((x) => !x.demo), of(j).find((x) => x.demo)];
  assert.equal(of(j).length, 2, '잡 하나가 출처마다 한 줄');
  assert.deepEqual(real.runs.map((r) => r.ok), [true, false], '실제 줄 = 실제 실행만');
  assert.equal(real.lastOkAt, now - 3 * DAY, '실제 줄의 마지막 성공은 실제 실행으로만(모의 성공이 RPO 를 가리지 않는다)');
  assert.deepEqual(sim.runs.map((r) => r.detail).sort(), ['mock 복제 완료 — old', '복제 완료 — x'], '데모 줄 = 모의 실행만(결과 줄 머리 · 표지만)');
  assert.deepEqual(of(seed).map((x) => x.demo === true), [true], '표지 전 데모 시드는 잡째 데모(사본 ref — isVmCloneDemoJob)');
  assert.ok(sim.lastOkAt >= now - 60_000, `데모 줄의 마지막 성공은 그 출처의 lastRun 도 본다(기록 줄보다 나중 · 변이 S03): ${sim.lastOkAt - now}`);

  // 지금 실패(R6-2) — 같은 잡이 live 에서는 실제 실행의 실패로, 데모 모드에서는 모의 실행(성공)으로만 보인다
  const fact = async () => SV.backupFacts({ now, cache: new Map() });
  setPeriodicProvider('backup-observe', async () => ({ at: now, vcs: [
    { id: 'vc-r62d', veeam: { state: 'ok', at: now, demo: true, vms: [{ id: 'vc-r62d:vm1', name: 'vm1', lr: 'Failed', lrt: now - H, lb: null }] } },
    { id: 'vc-r62r', veeam: { state: 'ok', at: now, vms: [{ id: 'vc-r62r:vm1', name: 'vm1', lr: 'Failed', lrt: now - H, lb: null }] } },
    // Bareos — 실제 Director 범위 안의 실제 잡 · 다른 출처(데모) 잡, 그리고 데모 Director 범위
    { id: 'vc-r62b', bareos: { mapped: true, resultsKnown: true, partial: false, at: now, state: 'ok', jobs: [
      { vmId: 'vc-r62b:real', vmName: 'real', enabled: true, runs: [{ jobid: 1, status: 'E', endedAt: now - H }] },
      { vmId: 'vc-r62b:demo', vmName: 'demo', enabled: true, demo: true, runs: [{ jobid: 2, status: 'E', endedAt: now - H }] }] } },
    { id: 'vc-r62bd', bareos: { mapped: true, demo: true, resultsKnown: true, partial: false, at: now, state: 'ok', jobs: [
      { vmId: 'vc-r62bd:d', vmName: 'd', enabled: true, demo: true, runs: [{ jobid: 3, status: 'E', endedAt: now - H }] }] } },
  ] }));
  try {
    rs.setDataSource('live');
    const lf = await fact();
    const has = (fx, vc, vm) => fx.now.some((x) => x.vc === vc && (!vm || x.vm === vm));
    assert.ok(!has(lf, 'vc-r62d') && lf.nowUnknown.has('vc-r62d|veeam'), 'live — 데모 출처 Veeam 의 실패는 지금 실패가 아니라 모름');
    assert.ok(has(lf, 'vc-r62r') && has(lf, 'vc-cl', `job:${j.id}`), 'live — 실제 출처(실제 Veeam · 실제 복제 실행의 실패)는 지금 실패');
    assert.ok(has(lf, 'vc-r62b', 'vc-r62b:real') && !has(lf, 'vc-r62b', 'vc-r62b:demo'), 'live — 실제 Director 범위의 데모 잡은 빼고 센다');
    assert.ok(!has(lf, 'vc-r62bd') && lf.nowUnknown.has('vc-r62bd|bareos'), 'live — 데모 Director 범위는 모름');
    rs.setDataSource('mock');
    const mf = await fact();
    assert.ok(has(mf, 'vc-r62d') && !has(mf, 'vc-r62r'), '데모 모드 — 데모 출처만(실제 출처를 데모 보고에 싣지 않는다)');
    assert.ok(has(mf, 'vc-r62bd', 'vc-r62bd:d') && !has(mf, 'vc-r62b'), '데모 모드 — 데모 Director 만');
    assert.ok(!has(mf, 'vc-cl', `job:${j.id}`), '데모 모드 — 실제 실행의 실패를 싣지 않는다(그 잡의 모의 실행은 성공)');

    // 실제 실행기 — 데모 모드에서 실제 잡을 돌리면 모의 실행이고 표지를 적는다
    const { enqueueRun } = await import('../src/vmclone/runner.js');
    const r2 = mk('vm-r61-run');
    assert.equal(enqueueRun(r2.id, 'manual').queued, true);
    let lr = null;
    for (let k = 0; k < 100 && !lr; k++) { await new Promise((ok) => setTimeout(ok, 100)); lr = cs.getJob(r2.id)?.lastRun || null; }
    assert.ok(lr && /^mock 복제 완료/.test(lr.detail), `모의 실행 결과: ${JSON.stringify(lr)}`);
    assert.equal(lr.demo, true, '모의 실행 lastRun 표지');
    assert.equal(cs.getJob(r2.id).history.at(-1).demo, true, '모의 실행 기록 줄 표지');

    // 적재 — live 는 실제 실행만 실제 원장에(모의 실행은 버림), 데모 모드는 모의 실행만 데모 원장에
    setPeriodicProvider('backup-observe', async () => ({ at: now, vcs: [] }));
    rs.setDataSource('live');
    assert.equal((await SV.captureBackups({ now })).action, 'ok');
    const key = `job:${j.id}`;
    assert.equal(await obsOfVm(key), 2, '실제 원장 = 실제 실행 둘');
    assert.equal((await conn()).prepare("SELECT COUNT(*) AS n FROM pr_bk_obs WHERE vm = ? AND state = 'ok' AND ended_at > ?").get(key, now - 2 * DAY).n, 0, '모의 성공은 실제 원장에 없다');
    rs.setDataSource('mock');
    assert.equal((await SV.captureBackups({ now: now + 60_000 })).action, 'ok');
    assert.equal(await obsOfVm(key, true), 2, '데모 원장 = 모의 실행 둘');
    assert.equal(await obsOfVm(key), 2, '데모 모드 관측도 실제 원장에 모의 실행을 넣지 않는다');
  } finally { rs.setDataSource('live'); }
});

test('R7 반증 7회차 — 데모 출처 법인은 서비스 축 항목에서 확인 불가(빼지 않음) · 잘린 기록은 만든 시각이 아니라 남은 기록 하한으로 · 데모 모드의 위임 잡 실제 줄은 실제 실행 위치(엣지 보고)에서 · 주의 글은 고정 · 채널에도', async () => {
  const cs = await import('../src/vmclone/store.js');
  const SVC = await import('../src/periodic/readers/services.js');
  const realNow = Date.now;
  const now = realNow();
  const at = (fn, ms) => { Date.now = () => ms; try { return fn(); } finally { Date.now = realNow; } };
  for (const jb of cs.listJobs()) cs.deleteJob?.(jb.id);
  // R7-4 — 매시간 잡 · 60일 전에 만듦 · 기록 30줄이 모의 실행으로 다 참(실제 마지막 성공은 밀려남)
  const mkOld = (vmId, ago) => at(() => cs.saveJob({ vcenterId: 'vc-cl', vmId, vmName: vmId, dest: { type: 'datastore', datastoreName: 'ds1' }, schedule: { mode: 'interval', hours: 1 } }), now - ago);
  const jA = mkOld('vm-r74a', 60 * DAY);
  for (let k = 30; k >= 1; k--) cs.recordRun(jA.id, { ok: true, detail: `mock 복제 완료 — ${k}`, demo: true, historyAt: now - k * H });
  // 같지만 남은 기록의 가장 오래된 줄이 8일 전(그 앞 성공이 있었어도 8일 넘음 — 확정)
  const jB = mkOld('vm-r74b', 60 * DAY);
  for (let k = 30; k >= 1; k--) cs.recordRun(jB.id, { ok: true, detail: `mock 복제 완료 — ${k}`, demo: true, historyAt: now - 8 * DAY + (30 - k) * H });
  // 남은 기록의 가장 오래된 줄이 5일 전 — 3일 넘음은 확정 · 7일 넘음은 모름
  const jD = mkOld('vm-r74d', 60 * DAY);
  for (let k = 30; k >= 1; k--) cs.recordRun(jD.id, { ok: true, detail: `mock 복제 완료 — ${k}`, demo: true, historyAt: now - 5 * DAY + (30 - k) * H });
  // 기록이 차지 않은 실제 잡(성공 없음 · 만든 지 9일) — 예전대로 만든 시각부터(완결 기록이라 성공이 없었던 것이 맞다)
  const jC = mkOld('vm-r74c', 9 * DAY);
  cs.recordRun(jC.id, { ok: false, detail: 'nfs full', historyAt: now - 2 * H });
  setPeriodicProvider('backup-observe', async () => ({ at: now, vcs: [
    { id: 'vc-r73', veeam: { state: 'ok', at: now, demo: true, vms: [{ id: 'vc-r73:vm1', name: 'vm1', lr: 'Success', lrt: now - H, lb: now - H }] } },
    { id: 'vc-r73b', bareos: { mapped: true, demo: true, resultsKnown: true, partial: false, at: now, state: 'ok', jobs: [] } },
  ] }));
  rs.setDataSource('live');
  try {
    const ctx = () => ({ now, cache: new Map() });
    const f = await SV.backupFacts(ctx());
    const cl = f.vcs.get('vc-cl')?.clone;
    assert.ok(cl, JSON.stringify([...f.vcs.keys()]));
    assert.equal(cl.rpo7, 2, '7일 넘음 = 하한이 8일인 잡(jB) + 완결 기록에 성공이 없는 잡(jC — 만든 시각 9일) · 모의 실행이 밀어낸 잡(jA)은 아니다(만든 시각 60일로 세지 않는다)');
    assert.equal(cl.rpoUnknown, 2, '모의 실행이 기록을 다 채운 잡(jA) · 하한 5일(jD) — 마지막 성공 모름(7일 넘었는지 모른다)');
    assert.equal(cl.rpo3, 3, '3일 넘음 = jB · jC 와 하한 5일인 jD(하한만으로 확정)');
    assert.ok(cl.unknown && f.nowUnknown.has('vc-cl|clone'), '마지막 성공을 모르는 잡이 있으면 지금 사실도 모름');
    const src = (await SV._cloneSourcesForTest(now)) || [];
    const real = (job) => src.find((x) => x.key === `job:${job.id}` && !x.demo);
    assert.deepEqual([real(jA).runs.length, real(jA).full, real(jA).lastOkAt], [0, true, null], '실제 줄 — 실행 없음 · 기록은 잘림 · 마지막 성공 모름');
    assert.equal(real(jC).full, false);
    // 서비스 축 항목 — 데모 출처 Veeam · 데모 Director 법인은 빼지 않고 확인 불가(그 법인 하나뿐이어도 '연동 없음' 이 아니다)
    const vi = await SVC.veeam(ctx());
    assert.ok(!vi.na, `Veeam 이 연동된 법인이 없다고 하지 않는다: ${JSON.stringify(vi)}`);
    const vr = vi.rows.find((r) => JSON.stringify(r).includes('vc-r73'));
    assert.ok(vr && vr.status === 'unknown' && /데모 자료/.test(JSON.stringify(vr)), JSON.stringify(vi.rows));
    const bi = await SVC.bareos(ctx());
    const br = (bi.rows || []).find((r) => JSON.stringify(r).includes('vc-r73b'));
    assert.ok(br && br.status === 'unknown' && /데모입니다/.test(JSON.stringify(br)), JSON.stringify(bi));
    const ci = await SVC.vmClone(ctx());
    const cr = (ci.rows || []).find((r) => JSON.stringify(r).includes('vc-cl'));
    assert.ok(cr && /마지막 성공 모름 2/.test(JSON.stringify(cr)), JSON.stringify(ci));
    // 데모 모드 — 데모 Veeam 은 보이고, 실제 출처는 싣지 않는다(빼기 — 모름 표지를 만들지 않음)
    rs.setDataSource('mock');
    const mf = await SV.backupFacts(ctx());
    assert.ok(mf.vcs.get('vc-r73')?.veeam && !mf.vcs.get('vc-r73').veeam.demoOrigin, '데모 모드는 데모 출처를 그대로');
  } finally { rs.setDataSource('live'); }
  // 데모 모드의 엣지 위임 실제 잡 — 실제 줄은 그 엣지의 보고(없으면 모름)에서. 이 노드의 기록(위임 전의 실제 실행 · 모의 실행)을 실제 줄로 쓰지 않는다
  const reg = JSON.parse(fs.readFileSync(VC_FILE, 'utf8'));
  const keep = JSON.stringify(reg);
  fs.writeFileSync(VC_FILE, JSON.stringify({ vcenters: [...reg.vcenters, { id: 'vc-site', name: 'Site corp', host: 'https://127.0.0.1:2', username: 'u', password: 'p', collectMode: 'site', remoteAgent: 'edge-r7' }] }));
  try {
    const jS = cs.saveJob({ vcenterId: 'vc-site', vmId: 'vm-site', vmName: 'vm-site', dest: { type: 'datastore', datastoreName: 'ds1' }, schedule: { mode: 'daily', time: '01:00' } });
    cs.recordRun(jS.id, { ok: true, detail: '', historyAt: now - 3 * DAY });                       // 위임 전 이 노드의 실제 실행(낡음)
    cs.recordRun(jS.id, { ok: true, detail: 'mock 복제 완료 — s', demo: true, historyAt: now - DAY });
    rs.setDataSource('mock');
    let src;
    try { src = (await SV._cloneSourcesForTest(now)) || []; } finally { rs.setDataSource('live'); }
    const of = src.filter((x) => x.key === `job:${jS.id}`);
    const realS = of.find((x) => !x.demo); const simS = of.find((x) => x.demo);
    assert.ok(realS && realS.known === false && realS.src === 'edge:edge-r7' && realS.runs.length === 0, `실제 줄 = 담당 엣지 보고(없음 → 모름): ${JSON.stringify(realS)}`);
    assert.ok(simS && simS.known === true && simS.runs.length === 1, `데모 줄 = 이 노드의 모의 실행: ${JSON.stringify(simS)}`);
    // live 에서는 예전대로 실제 실행 위치 하나(엣지) — 모의 실행 줄도 그 자료에서(엣지 보고가 없으면 데모 줄 없음)
    const live = ((await SV._cloneSourcesForTest(now)) || []).filter((x) => x.key === `job:${jS.id}`);
    assert.deepEqual(live.map((x) => [x.demo === true, x.known, x.src]), [[false, false, 'edge:edge-r7']]);
  } finally { fs.writeFileSync(VC_FILE, keep); }
  // 데모 모드의 '지금' 연속 실패는 데모 원장의 앞 실패와 이어 센다(실제 원장이 아니다 · 변이 S10)
  rs.setDataSource('mock');
  try {
    const t1 = now - 3 * H;
    setPeriodicProvider('backup-observe', async () => ({ at: t1, vcs: [veeamVc('vc-r710', t1, [['vm1', 'Failed', t1 - H]], { demo: true })] }));
    assert.equal((await SV.captureBackups({ now: t1 })).action, 'ok');
    setPeriodicProvider('backup-observe', async () => ({ at: now, vcs: [veeamVc('vc-r710', now, [['vm1', 'Failed', now - H]], { demo: true })] }));
    const mf2 = await SV.backupFacts({ now, cache: new Map() });
    assert.equal(mf2.vcs.get('vc-r710')?.veeam?.fails?.[0]?.streak, 2, JSON.stringify(mf2.vcs.get('vc-r710')));
  } finally { rs.setDataSource('live'); }
  // R7-1 · R7-2 — 주의 글은 고정(사유 원문 · 내부 코드 없음) · 미룸이면 그 까닭 · 채널 글에도 · HTML 은 이스케이프
  const g1 = SV.legacyNoteText({ ok: false, reason: '옛 백업 적재 가르기를 하지 못했습니다: demo-db-unavailable' });
  const g2 = SV.legacyNoteText({ ok: false, postponed: true, reason: 'x' });
  assert.ok(!/demo-db|unavailable|malformed|x$/.test(g1) && /가르지 못했습니다.*섞여 있을 수 있습니다/.test(g1), g1);
  assert.ok(/^vCenter 등록부를 읽지 못해 /.test(g2) && !/^vCenter/.test(g1), g2);
  const base = await SV.backupSectionFor({ from: dayStartMs(D), to: dayStartMs(D + 1), now: dayStartMs(D + 2), settings: R.settingsOf({}) });
  const s0 = RD.backupParts(base).summary;
  const sec = { ...base, legacy: '<b>x</b>', summary: { ...s0, total: { ...s0.total, kd: 1 } } };
  const chat = RD.renderChat({ id: 'c', kind: 'daily', items: [], corps: [], counts: {}, overall: 'ok', backup: sec });
  assert.match(chat, /주의 — <b>x<\/b>/, `채널 글에도 주의: ${chat}`);
  const chat0 = RD.backupChat({ ...sec, summary: { ...s0, total: { ...s0.total, kd: 0 } } });
  assert.match(chat0, /확정된 결과 없음.*\n주의 — /, '확정 결과 없는 회차도');
  const html = RD.renderReportHtml({ id: 'h', kind: 'daily', items: [], corps: [], counts: {}, overall: 'ok', backup: sec }, {});
  assert.ok(html.includes('주의 — &lt;b&gt;x&lt;/b&gt;') && !html.includes('주의 — <b>'), 'HTML 은 이스케이프');
});

test('R8 반증 8회차 — 기록이 잘려도 실제 실행이 남은 잡은 지금 결과를 안다(법인의 지금 실패를 빼지 않음) · 확정 결과 없는 메일 줄에도 주의 · 위임 잡 자료 시각 · lastRun 만 있는 모의 실행 · 데모 모드의 실제 출처 Veeam', async () => {
  const cs = await import('../src/vmclone/store.js');
  const SVC = await import('../src/periodic/readers/services.js');
  const DP = await import('../src/vmclone/dispatch.js');
  const realNow = Date.now;
  const now = realNow();
  const today = dayIndex(now);
  const at = (fn, ms) => { Date.now = () => ms; try { return fn(); } finally { Date.now = realNow; } };
  for (const jb of cs.listJobs()) cs.deleteJob?.(jb.id);
  const mkJob = (vmId, ago, schedule = { mode: 'interval', hours: 1 }) => at(() => cs.saveJob({ vcenterId: 'vc-cl', vmId, vmName: vmId, dest: { type: 'datastore', datastoreName: 'ds1' }, schedule }), now - ago);
  // R8-1 — 매시간 실제 잡이 30번 연속 실제 실패(성공은 기록 30줄 밖으로 밀려남) · 같은 법인에 지금 실패 중인 실제 Veeam VM
  const jF = mkJob('vm-r81', 60 * DAY);
  for (let k = 30; k >= 1; k--) cs.recordRun(jF.id, { ok: false, detail: 'NFS 데이터스토어 공간 부족', historyAt: now - k * H });
  // 한 번도 돌지 않은 실제 잡(기록이 잘리지 않음 — 실행 없음은 지금 결과를 아는 것이다)
  mkJob('vm-r81n', 2 * H, { mode: 'daily', time: '01:00' });
  setPeriodicProvider('backup-observe', async () => ({ at: now - 1000, vcs: [{ id: 'vc-cl', veeam: { state: 'ok', at: now - 1000, vms: [{ id: 'vc-cl:vm-v', name: 'vm-v', lr: 'Failed', lrt: now - 2 * H, lb: now - 2 * DAY }] } }] }));
  const d = await conn();
  const saved = d.prepare("SELECT * FROM pr_bk_day WHERE vc = 'vc-cl' AND day = ?").all(today - 1);   // 앞 시험이 쌓은 줄 — 끝나면 되돌린다
  for (const p of ['veeam', 'clone']) d.prepare("INSERT OR REPLACE INTO pr_bk_day(day, product, vc, status, targets, ended, ok, warn, fail, norun, sealed_at, late) VALUES (?, ?, 'vc-cl', 'known', 3, 3, 2, 0, 1, 0, 0, 0)").run(today - 1, p);
  rs.setDataSource('live');
  try {
    const ctx = { cache: new Map(), now, from: dayStartMs(today - 1), to: dayStartMs(today) };
    const f = await SV.backupFacts(ctx);
    const cl = f.vcs.get('vc-cl')?.clone;
    assert.ok(!f.nowUnknown.has('vc-cl|clone'), `실제 실패가 남은 잡 · 실행 없는 잡은 지금 결과를 안다: ${JSON.stringify([...f.nowUnknown])}`);
    assert.ok(f.now.some((x) => x.vm === `job:${jF.id}`) && f.now.some((x) => x.vm === 'vc-cl:vm-v'), '지금 실패 = 복제 잡 · Veeam VM 둘 다');
    assert.deepEqual([cl.rpoUnknown, cl.rpo3, cl.rpo7, cl.unknown], [1, 0, 0, false], `하한 30시간 — 마지막 성공만 모름(지금 결과는 안다): ${JSON.stringify(cl)}`);
    const sec = await SV.backupSectionFor({ from: ctx.from, to: ctx.to, now, settings: R.settingsOf({}), ctx });
    const c = (sec.corps || []).find((x) => x.vc === 'vc-cl');
    assert.ok(c && c.fn === 2 && !c.fnu, `3절 법인 — 지금 실패 2 · 모름 아님: ${JSON.stringify(c)}`);
    const line = RD.backupLine(sec);
    assert.ok(/지금 실패 상태 2대/.test(line) && !/다 읽지 못해 뺌/.test(line), line);
    const ci = await SVC.vmClone(ctx);
    const cr = (ci.rows || []).find((r) => JSON.stringify(r).includes('vc-cl'));
    assert.ok(cr && cr.status === 'crit' && /마지막 성공 모름 1/.test(JSON.stringify(cr)), JSON.stringify(ci));
    assert.ok(!/지금 결과 모름/.test(JSON.stringify(cr)), `실패 중임을 아는 잡에 '지금 결과 모름' 을 쓰지 않는다(변이 P04): ${JSON.stringify(cr)}`);
    // 같은 법인에 모의 실행이 실제 기록을 다 밀어낸 잡이 더해지면 — 그 잡의 지금 결과는 모른다(설계 그대로: 법인 지금 실패는 부분 합이라 뺀다)
    const jS = mkJob('vm-r81s', 60 * DAY);
    for (let k = 30; k >= 1; k--) cs.recordRun(jS.id, { ok: true, detail: `mock 복제 완료 — ${k}`, demo: true, historyAt: now - 9 * DAY + (30 - k) * H });
    const f2 = await SV.backupFacts({ ...ctx, cache: new Map() });
    assert.ok(f2.nowUnknown.has('vc-cl|clone') && f2.vcs.get('vc-cl').clone.unknown, '실제 실행이 하나도 남지 않은 잘린 기록 — 지금 결과 모름(하한이 7일을 넘어도)');
    assert.equal(f2.vcs.get('vc-cl').clone.rpo7, 1, '하한 9일 — 7일 넘음은 확정');
    cs.deleteJob(jS.id);
  } finally {
    rs.setDataSource('live');
    d.prepare("DELETE FROM pr_bk_day WHERE vc = 'vc-cl' AND day = ?").run(today - 1);
    for (const r of saved) { const k = Object.keys(r); d.prepare(`INSERT INTO pr_bk_day(${k.join(', ')}) VALUES (${k.map(() => '?').join(', ')})`).run(...k.map((x) => r[x])); }
  }
  // R8-2 — 확정 결과가 없는 회차의 메일 줄에도 주의(채널 · HTML 과 같은 글)
  const base = await SV.backupSectionFor({ from: dayStartMs(D), to: dayStartMs(D + 1), now: dayStartMs(D + 2), settings: R.settingsOf({}) });
  const s0 = RD.backupParts(base).summary;
  const kd0 = { ...base, legacy: '주의 글 시험', summary: { ...s0, total: { ...s0.total, kd: 0 } } };
  assert.match(RD.backupLine(kd0), /^백업 — 확정된 결과가 아직 없습니다[^\n]*\n주의 — 주의 글 시험$/, RD.backupLine(kd0));
  assert.ok(!/주의/.test(RD.backupLine({ ...kd0, legacy: undefined })), '주의가 없으면 싣지 않는다');
  // lastRun 만 있는 모의 실행(기록 줄 없음 — 같은 실행을 다시 적는 호출) — 데모 줄을 만든다(변이 C06)
  for (const jb of cs.listJobs()) cs.deleteJob(jb.id);
  const jL = mkJob('vm-r8l', DAY);
  cs.recordRun(jL.id, { ok: true, detail: 'mock 복제 완료 — l', demo: true, history: false });
  assert.equal(cs.getJob(jL.id).history?.length || 0, 0, '시험 전제: 기록 줄 없음');
  const srcL = ((await SV._cloneSourcesForTest(now)) || []).filter((x) => x.key === `job:${jL.id}`);
  assert.deepEqual(srcL.map((x) => [x.demo === true, x.runs.length]).sort(), [[false, 0], [true, 1]], `실제 줄(실행 없음) · 데모 줄(lastRun 의 모의 실행): ${JSON.stringify(srcL)}`);
  // 엣지 위임 잡 — 자료 시각은 그 엣지가 보고한 시각(지금이 아니다 · 변이 C03)
  const reg = JSON.parse(fs.readFileSync(VC_FILE, 'utf8'));
  const keep = JSON.stringify(reg);
  const vcs = [...reg.vcenters, { id: 'vc-site8', name: 'Site 8', host: 'https://127.0.0.1:3', username: 'u', password: 'p', collectMode: 'site', remoteAgent: 'edge-r8' }];
  fs.writeFileSync(VC_FILE, JSON.stringify({ vcenters: vcs }));
  try {
    const jE = cs.saveJob({ vcenterId: 'vc-site8', vmId: 'vm-e8', vmName: 'vm-e8', dest: { type: 'datastore', datastoreName: 'ds1' }, schedule: { mode: 'daily', time: '01:00' } });
    const rep = DP.sanitizeReport({ jobs: [{ id: jE.id, lastRun: { at: now - 3 * H, ok: true, detail: '' }, history: [{ at: now - 3 * H, kind: 'backup', ok: true, detail: '' }] }] });
    const ing = DP.ingestReport('edge-r8', rep, DP.execTargets(vcs, [], { mock: false }), now - 2 * H);
    assert.equal(ing.jobs, 1, `시험 전제: 엣지 보고를 받았다: ${JSON.stringify(ing)}`);
    const e = ((await SV._cloneSourcesForTest(now)) || []).find((x) => x.key === `job:${jE.id}` && !x.demo);
    assert.ok(e && e.known && e.src === 'edge:edge-r8' && e.at === now - 2 * H, `자료 시각 = 엣지 보고 시각: ${JSON.stringify(e)}`);
  } finally { fs.writeFileSync(VC_FILE, keep); }
  // 데모 모드에 온 실제 출처 Veeam — 데모 보고에 싣지 않는다(모름 줄도 만들지 않음 · 변이 F04)
  setPeriodicProvider('backup-observe', async () => ({ at: now, vcs: [veeamVc('vc-r84', now, [['vm1', 'Failed', now - H]]), veeamVc('vc-r84d', now, [['vm1', 'Success', now - H]], { demo: true })] }));
  rs.setDataSource('mock');
  try {
    const mf = await SV.backupFacts({ now, cache: new Map() });
    assert.ok(!mf.vcs.get('vc-r84')?.veeam && !mf.nowUnknown.has('vc-r84|veeam'), `데모 모드 — 실제 출처는 뺀다: ${JSON.stringify(mf.vcs.get('vc-r84'))}`);
    assert.ok(mf.vcs.get('vc-r84d')?.veeam?.vms === 1, '데모 출처는 그대로');
  } finally { rs.setDataSource('live'); }
});

test('R9 반증 9회차 — 기록에 셀 실행이 없는 잡(인증 정지 건너뜀 30줄 · 모의 실행만)은 지금 결과 모름 · 항목 글이 그 수를 밝힘 · 채널도 메일과 같은 지금 실패 글 · 기록 보관 개수 세 곳이 같음', async () => {
  const cs = await import('../src/vmclone/store.js');
  const SVC = await import('../src/periodic/readers/services.js');
  const DP = await import('../src/vmclone/dispatch.js');
  const realNow = Date.now;
  const now = realNow();
  const at = (fn, ms) => { Date.now = () => ms; try { return fn(); } finally { Date.now = realNow; } };
  for (const jb of cs.listJobs()) cs.deleteJob(jb.id);
  const mkJob = (vmId, schedule) => at(() => cs.saveJob({ vcenterId: 'vc-cl', vmId, vmName: vmId, dest: { type: 'datastore', datastoreName: 'ds1' }, schedule }), now - 60 * DAY);
  // 매시간 잡이 30시간 넘게 vCenter 인증 정지로 건너뜀(runner 가 기록 30줄 안에 쌓는다) — 끝난 실행이 하나도 남지 않음(변이 N02)
  const jA = mkJob('vm-r9a', { mode: 'interval', hours: 1 });
  for (let k = 30; k >= 1; k--) cs.recordRun(jA.id, { ok: false, skipped: 'auth-stopped', detail: 'vCenter 인증 정지', historyAt: now - k * H });
  setPeriodicProvider('backup-observe', async () => ({ at: now, vcs: [] }));
  rs.setDataSource('live');
  try {
    const ctx = () => ({ now, cache: new Map() });
    const f = await SV.backupFacts(ctx());
    const cl = f.vcs.get('vc-cl').clone;
    assert.deepEqual([cl.noRunJobs, cl.unknown, cl.rpoUnknown, cl.fails.length, f.nowUnknown.has('vc-cl|clone')], [1, true, 1, 0, true], JSON.stringify(cl));
    let row = (await SVC.vmClone(ctx())).rows.find((r) => r.vc === 'vc-cl' || JSON.stringify(r).includes('vc-cl'));
    assert.ok(row && row.status === 'unknown' && /지금 결과 모름 1\(보관한 최근 기록이 건너뜀 · 모의 실행뿐\)/.test(JSON.stringify(row)), `건너뜀만 30줄 — 확인 불가 · 그 까닭: ${JSON.stringify(row)}`);
    // 데모 모드 모의 실행이 30일에 걸쳐 기록을 다 채운 매일 잡 — 7일 넘음은 확정(이상)이지만 지금 결과는 모른다는 것도 글에(반증 9회차 확정 1)
    const jB = mkJob('vm-r9b', { mode: 'daily', time: '01:00' });
    for (let k = 30; k >= 1; k--) cs.recordRun(jB.id, { ok: true, detail: `mock 복제 완료 — ${k}`, demo: true, historyAt: now - k * DAY });
    // 같은 법인의 정상 잡(어제 성공) — 지금 결과 모름 수에 넣지 않는다(잡 수가 아니라 그 잡들만 · 변이 P11)
    const jC = mkJob('vm-r9c', { mode: 'daily', time: '01:00' });
    cs.recordRun(jC.id, { ok: true, detail: '', historyAt: now - H });
    const f2 = await SV.backupFacts(ctx());
    const c2 = f2.vcs.get('vc-cl').clone;
    assert.deepEqual([c2.noRunJobs, c2.rpo7, c2.rpoUnknown], [2, 1, 1], JSON.stringify(c2));
    row = (await SVC.vmClone(ctx())).rows.find((r) => JSON.stringify(r).includes('vc-cl'));
    assert.ok(row && row.status === 'crit' && /잡 3 · 지금 실패 0 · 마지막 성공 7일 넘음 1.*지금 결과 모름 2\(/.test(JSON.stringify(row)), `지금 실패 0 옆에 지금 결과 모름(그 잡 수만): ${JSON.stringify(row)}`);
  } finally { rs.setDataSource('live'); for (const jb of cs.listJobs()) cs.deleteJob(jb.id); }
  // 담당 엣지가 보고하지 않은 위임 잡 — 그 까닭(담당 엣지 보고 없음)만 쓴다(기록 사유 글을 덧붙이지 않는다 · 변이 P03 · P06)
  const reg = JSON.parse(fs.readFileSync(VC_FILE, 'utf8'));
  const keep = JSON.stringify(reg);
  fs.writeFileSync(VC_FILE, JSON.stringify({ vcenters: [...reg.vcenters, { id: 'vc-site9', name: 'Site 9', host: 'https://127.0.0.1:4', username: 'u', password: 'p', collectMode: 'site', remoteAgent: 'edge-r9' }] }));
  rs.setDataSource('live');
  try {
    cs.saveJob({ vcenterId: 'vc-site9', vmId: 'vm-s9', vmName: 'vm-s9', dest: { type: 'datastore', datastoreName: 'ds1' }, schedule: { mode: 'daily', time: '01:00' } });
    const er = (await SVC.vmClone({ now, cache: new Map() })).rows.find((r) => JSON.stringify(r).includes('vc-site9'));
    assert.ok(er && er.status === 'unknown' && /결과 모름 1\(담당 엣지 보고 없음\)/.test(JSON.stringify(er)) && !/지금 결과 모름/.test(JSON.stringify(er)), JSON.stringify(er));
  } finally { fs.writeFileSync(VC_FILE, keep); for (const jb of cs.listJobs()) cs.deleteJob(jb.id); }
  // 채널 — 메일과 같은 지금 실패 글(못 읽어 뺀 법인 · 모름 — 반증 9회차 확정 2)
  const base = await SV.backupSectionFor({ from: dayStartMs(D), to: dayStartMs(D + 1), now: dayStartMs(D + 2), settings: R.settingsOf({}) });
  const s0 = RD.backupParts(base).summary;
  const withNow = (failNow, nowPartial) => ({ ...base, summary: { ...s0, total: { ...s0.total, kd: 1 }, failNow, nowPartial } });
  const part = withNow(1, 1);
  assert.match(RD.backupChat(part), / · 지금 실패 상태 1대\(법인 1곳은 지금 결과를 다 읽지 못해 뺌\)$/, RD.backupChat(part));
  assert.ok(RD.backupLine(part).includes(' · 지금 실패 상태 1대(법인 1곳은 지금 결과를 다 읽지 못해 뺌)'), '메일과 같은 글');
  assert.match(RD.backupChat(withNow(null, 0)), / · 지금 실패 상태 모름\(결과를 읽지 못함\)$/, '모름은 모름으로');
  assert.ok(!/지금 실패/.test(RD.backupChat(withNow(0, 0))), '0 이고 뺀 법인이 없으면 싣지 않는다(예전대로)');
  // 반증 10회차: 0 이어도 뺀 법인이 있으면 머리말과 함께(괄호만 남으면 앞 항목 '성공률' 에 붙는다 — 메일 · 채널 · HTML · 화면이 같은 뜻)
  const zero = withNow(0, 1);
  assert.match(RD.backupChat(zero), / · 지금 실패 상태 0대\(법인 1곳은 지금 결과를 다 읽지 못해 뺌\)$/, RD.backupChat(zero));
  assert.ok(RD.backupLine(zero).includes(' · 지금 실패 상태 0대(법인 1곳은 지금 결과를 다 읽지 못해 뺌)') && !/%\(법인/.test(RD.backupLine(zero)), RD.backupLine(zero));
  // 기록 보관 개수 — 원장(HISTORY_MAX) · 엣지 보고 정제(slice) · 정기 보고 완결 판정(CLONE_HISTORY_KEEP)이 같은 수(한쪽만 바뀌면 완결 판정이 어긋난다)
  assert.equal(SV.CLONE_HISTORY_KEEP, cs.HISTORY_MAX);
  const many = Array.from({ length: cs.HISTORY_MAX + 10 }, (_, i) => ({ at: now - i * H, kind: 'backup', ok: true, detail: '' }));
  assert.equal(DP.sanitizeReport({ jobs: [{ id: 'x', history: many }] }).jobs[0].history.length, SV.CLONE_HISTORY_KEEP);
});

test('R11 반증 11회차 — 모든 법인이 지금 결과 모름으로 빠지면 지금 실패 합은 모름(빈 합 0 이 아니다) · 메일 · 채널 · HTML 이 그 까닭을 · 값이 없으면 단위 없음', async () => {
  const corp = (vc, fnu, fn = 0) => ({ vc, p: {}, pp: {}, d: [], fnu, fn });
  const sum = (corps, nowOk = true) => L.backupSummary({ corps, products: ['veeam'], days: [], prevDays: 0, nowOk });
  assert.deepEqual([sum([corp('a', true)]).failNow, sum([corp('a', true)]).nowPartial], [null, 1], '법인 하나뿐(또는 범위 판본의 그 법인)이 빠짐 — 모름');
  assert.deepEqual([sum([corp('a', true), corp('b', true)]).failNow, sum([corp('a', true), corp('b', true)]).nowPartial], [null, 2]);
  assert.deepEqual([sum([corp('a', true), corp('b', false, 2)]).failNow, sum([corp('a', true), corp('b', false, 2)]).nowPartial], [2, 1], '일부만 빠지면 아는 법인의 합');
  assert.deepEqual([sum([]).failNow, sum([]).nowPartial], [0, 0], '법인이 없으면 예전대로 0');
  assert.deepEqual([sum([corp('a', false)], false).failNow, sum([corp('a', false)], false).nowPartial], [null, null], '공급자를 못 읽으면 모름(예전대로)');
  const base = await SV.backupSectionFor({ from: dayStartMs(D), to: dayStartMs(D + 1), now: dayStartMs(D + 2), settings: R.settingsOf({}) });
  const s0 = RD.backupParts(base).summary;
  const withNow = (failNow, nowPartial) => ({ ...base, summary: { ...s0, total: { ...s0.total, kd: 1 }, failNow, nowPartial } });
  const all = withNow(null, 1);
  assert.match(RD.backupChat(all), / · 지금 실패 상태 모름\(법인 1곳은 지금 결과를 다 읽지 못함\)$/, RD.backupChat(all));
  assert.ok(RD.backupLine(all).includes(' · 지금 실패 상태 모름(법인 1곳은 지금 결과를 다 읽지 못함)') && !/0대/.test(RD.backupLine(all)), RD.backupLine(all));
  const doc = (bk) => ({ id: 'h', kind: 'daily', items: [], corps: [], counts: {}, overall: 'ok', backup: bk });
  const h1 = RD.renderReportHtml(doc(all), {});
  assert.ok(h1.includes('지금 실패 상태 <b>—</b>(법인 1곳 다 읽지 못함)') && !h1.includes('<b>—</b>대'), '값이 없으면 단위를 붙이지 않는다 · 까닭');
  const h2 = RD.renderReportHtml(doc(withNow(2, 1)), {});
  assert.ok(h2.includes('지금 실패 상태 <b>2</b>대(법인 1곳 다 읽지 못해 뺌)'), '일부만 빠지면 예전 글');
  const h3 = RD.renderReportHtml(doc(withNow(null, 0)), {});
  assert.ok(h3.includes('지금 실패 상태 <b>—</b></span>'), '공급자를 못 읽음 — 단위 없음');
});

test('R12 반증 12회차 — 이번 기간 원장 줄이 없는 법인(새로 등록 · 적재 첫 기간)의 지금 결과 모름도 뺀 법인으로 센다(빈 합 0 을 아는 0 으로 쓰지 않는다) · 글은 다 읽지 못함', () => {
  const D0 = 20000;
  const row = (vc, product) => ({ day: D0, product, vc, status: 'known', targets: 3, ended: 3, ok: 3, warn: 0, fail: 0, norun: 0 });
  const sec = (vcs, nowUnknown, now = []) => L.buildBackupSection({ days: [D0], dayRows: vcs.flatMap((vc) => ['veeam', 'clone'].map((p) => row(vc, p))), vmRows: [], products: ['veeam', 'clone'], now, nowUnknown });
  // 법인 하나뿐 — 원장 줄이 없고 지금 복제 결과를 모름: 합은 모름(예전에는 법인이 없어 0 · 0 → 글이 사라졌다)
  const one = sec([], ['corp-1|clone']);
  const c1 = one.corps.find((c) => c.vc === 'corp-1');
  assert.ok(c1 && c1.fnu === true && c1.fn === 0, `원장 줄이 없어도 법인을 만들어 모름을 남긴다: ${JSON.stringify(one.corps)}`);
  assert.ok(c1.d.every((x) => x.every((v) => v === 0)) && c1.s.veeam === '-' && c1.s.clone === '-', '확정 결과는 없음(적재 전) — 알았음으로 세지 않는다');
  const s1 = L.backupSummary(one);
  assert.deepEqual([s1.failNow, s1.nowPartial], [null, 1]);
  const h1 = RD.renderReportHtml({ id: 'h', kind: 'daily', items: [], corps: [], counts: {}, overall: 'ok', backup: one }, {});
  assert.ok(h1.includes('지금 실패 상태 <b>—</b>(법인 1곳 다 읽지 못함)') && !h1.includes('지금 실패 상태 <b>0</b>대'), '아는 0 으로 쓰지 않는다');
  // 다른 법인은 알고 0 — 아는 법인의 합 0 + 뺀 법인 1곳
  const two = sec(['corp-2'], ['corp-1|clone']);
  const s2 = L.backupSummary(two);
  assert.deepEqual([s2.failNow, s2.nowPartial], [0, 1]);
  assert.ok(RD.backupLine(two).includes(' · 지금 실패 상태 0대(법인 1곳은 지금 결과를 다 읽지 못해 뺌)'), RD.backupLine(two));
  // 같은 법인의 다른 백업이 지금 실패여도(아는 값) 그 법인은 뺀다 — 부분 합을 아는 합으로 세지 않는다(예전 규칙과 같음)
  const vf = sec(['corp-2'], ['corp-1|clone'], [{ vc: 'corp-1', product: 'veeam', vm: 'v1', name: 'v1' }]);
  assert.deepEqual([L.backupSummary(vf).failNow, L.backupSummary(vf).nowPartial], [0, 1]);
  // 실지 않은 백업의 모름은 법인을 만들지 않는다(반증 F7 — 예전대로)
  const off = sec(['corp-2'], ['corp-1|bareos']);
  assert.ok(!off.corps.some((c) => c.vc === 'corp-1'), JSON.stringify(off.corps.map((c) => c.vc)));
  assert.deepEqual([L.backupSummary(off).failNow, L.backupSummary(off).nowPartial], [0, 0]);
  // 범위 판본 — 그 법인만 보는 계정도 모름(전 법인 판본과 같은 함수로 다시 센다)
  const cut = L.scopeCutBackup(two, new Set(['corp-1']));
  assert.deepEqual([L.backupSummary(cut).failNow, L.backupSummary(cut).nowPartial], [null, 1]);
  const cut2 = L.scopeCutBackup(two, new Set(['corp-2']));
  assert.deepEqual([L.backupSummary(cut2).failNow, L.backupSummary(cut2).nowPartial], [0, 0]);
});

test('R13 반증 13회차 — 지금 관측에 없는 법인(비활성 · 지운 vCenter)은 아는 0 이 아니다 · 키는 마지막 | 로 가름 · 확정 결과 없는 법인의 실패한 날 · 되풀이 VM 은 — · 서비스 단(원장 줄 없는 법인의 모름도 실린다)', async () => {
  const D0 = 21000;
  const row = (vc, product, day = D0, status = 'known') => ({ day, product, vc, status, targets: 3, ended: 3, ok: 3, warn: 0, fail: 0, norun: 0 });
  const two = (vcs, extra = {}) => L.buildBackupSection({ days: [D0], dayRows: vcs.flatMap((vc) => ['veeam', 'clone'].map((p) => row(vc, p))), vmRows: [], products: ['veeam', 'clone'], ...extra });
  // F2 — vCenter id 에 '|' 가 있어도 모름 키를 옳게 가른다(예전: vc 'corp' · 백업 'seoul' 로 갈라 버리고 그 법인의 Veeam 지금 실패를 아는 합에 넣었다)
  const pipe = two(['corp|seoul', 'other'], { products: ['veeam', 'bareos', 'clone'], now: [{ vc: 'corp|seoul', product: 'veeam', vm: 'v1', name: 'v1' }], nowUnknown: ['corp|seoul|bareos'] });
  const cp = pipe.corps.find((c) => c.vc === 'corp|seoul');
  assert.ok(cp && cp.fnu === true && cp.fn === 1, JSON.stringify(pipe.corps));
  assert.deepEqual([L.backupSummary(pipe).failNow, L.backupSummary(pipe).nowPartial], [0, 1], '일부만 읽은 법인의 실패는 아는 합에 넣지 않는다');
  assert.ok(!pipe.corps.some((c) => c.vc === 'corp'), '잘못 가른 법인 줄이 생기지 않는다');
  // 근거 2 — 지금 관측(공급자 자료)에 없는 법인은 모름
  const seen = two(['A', 'B'], { nowSeen: new Set(['B']) });
  assert.deepEqual(seen.corps.map((c) => [c.vc, c.fnu]).sort(), [['A', true], ['B', false]]);
  assert.deepEqual([L.backupSummary(seen).failNow, L.backupSummary(seen).nowPartial], [0, 1]);
  assert.deepEqual([L.backupSummary(two(['A'], { nowSeen: [] })).failNow, L.backupSummary(two(['A'], { nowSeen: [] })).nowPartial], [null, 1], '관측한 법인이 없으면 모름(0 아님)');
  assert.ok(two(['A'], { nowSeen: null }).corps.every((c) => !c.fnu), '관측 목록을 주지 않으면 예전대로(다른 호출처)');
  const cloneOnly = L.buildBackupSection({ days: [D0], dayRows: [row('A', 'clone')], vmRows: [], products: ['clone'], nowSeen: [] });
  assert.ok(cloneOnly.corps.every((c) => !c.fnu), '복제만 실은 절은 공급자를 보지 않는다');
  assert.ok(two(['A'], { nowSeen: [], nowOk: false }).corps.every((c) => !c.fnu), '공급자를 못 읽으면 법인마다 표시하지 않는다(합 전체가 모름)');
  // F1 — 여러 날 회차에서 확정 결과가 없는 법인의 '실패한 날' · '되풀이 VM' 은 — (화면과 같은 판정 · HTML)
  const multi = L.buildBackupSection({ days: [D0, D0 + 1], dayRows: [row('K', 'veeam'), row('K', 'veeam', D0 + 1), row('N', 'veeam', D0, 'unknown'), row('N', 'veeam', D0 + 1, 'unknown')], vmRows: [], products: ['veeam'] });
  const html = RD.renderReportHtml({ id: 'h', kind: 'weekly', items: [], corps: [], counts: {}, overall: 'ok', backup: multi }, {});
  const cells = (vc) => (html.match(new RegExp(`<tr><td>${vc}</td>((?:<td class="n">[^<]*</td>)+)</tr>`)) || [])[1]?.match(/<td class="n">([^<]*)<\/td>/g)?.map((x) => x.replace(/<[^>]+>/g, ''));
  assert.deepEqual(cells('N')?.slice(7, 9), ['—', '—'], `확정 결과 없는 법인: ${JSON.stringify(cells('N'))}`);
  assert.deepEqual(cells('K')?.slice(7, 9), ['0', '0'], `확정 결과가 있으면 수: ${JSON.stringify(cells('K'))}`);
  // 서비스 단 — 원장 줄 없는 위임 법인(담당 엣지 보고 없음 · 복제 모름) · 지금 관측에 없는 법인(비활성) · 관측한 법인(정상)
  const cs = await import('../src/vmclone/store.js');
  const now = Date.now(); const today = dayIndex(now);
  const reg = JSON.parse(fs.readFileSync(VC_FILE, 'utf8'));
  const keep = JSON.stringify(reg);
  fs.writeFileSync(VC_FILE, JSON.stringify({ vcenters: [...reg.vcenters, { id: 'vc-r13n', name: 'N13', host: 'https://127.0.0.1:5', username: 'u', password: 'p', collectMode: 'site', remoteAgent: 'edge-r13' }] }));
  const d = await conn();
  const ins = d.prepare("INSERT OR REPLACE INTO pr_bk_day(day, product, vc, status, targets, ended, ok, warn, fail, norun, sealed_at, late) VALUES (?, ?, ?, 'known', 3, 3, 3, 0, 0, 0, 0, 0)");
  for (const vc of ['vc-r13a', 'vc-r13b']) for (const p of ['veeam', 'clone']) ins.run(today - 1, p, vc);
  setPeriodicProvider('backup-observe', async () => ({ at: now - 1000, vcs: [{ id: 'vc-r13b', veeam: { state: 'ok', at: now - 1000, vms: [{ id: 'vc-r13b:vm', name: 'vm', lr: 'Success', lrt: now - 2 * H, lb: now - 2 * H }] }, bareos: { mapped: false, state: 'unset' } }] }));
  rs.setDataSource('live');
  try {
    for (const jb of cs.listJobs()) cs.deleteJob(jb.id);
    cs.saveJob({ vcenterId: 'vc-r13n', vmId: 'vm-n13', vmName: 'vm-n13', dest: { type: 'datastore', datastoreName: 'ds1' }, schedule: { mode: 'daily', time: '01:00' } });
    const ctx = { cache: new Map(), now, from: dayStartMs(today - 1), to: dayStartMs(today) };
    const f = await SV.backupFacts(ctx);
    assert.ok(f.nowUnknown.has('vc-r13n|clone') && f.nowSeen.has('vc-r13b') && !f.nowSeen.has('vc-r13a'), `시험 전제: ${JSON.stringify([...f.nowUnknown])} · ${JSON.stringify([...(f.nowSeen || [])])}`);
    const sec = await SV.backupSectionFor({ from: ctx.from, to: ctx.to, now, settings: R.settingsOf({}), ctx });
    const by = Object.fromEntries((sec.corps || []).filter((c) => /^vc-r13/.test(c.vc)).map((c) => [c.vc, c.fnu]));
    assert.deepEqual(by, { 'vc-r13a': true, 'vc-r13b': false, 'vc-r13n': true }, `원장 줄 없는 법인 · 관측에 없는 법인은 모름: ${JSON.stringify(by)}`);
    const s = RD.backupParts(sec).summary;
    assert.equal(s.failNow, 0); assert.equal(s.nowPartial, Object.values(by).filter(Boolean).length + (sec.corps || []).filter((c) => !/^vc-r13/.test(c.vc) && c.fnu).length);
    assert.match(RD.backupLine(sec), / · 지금 실패 상태 0대\(법인 \d+곳은 지금 결과를 다 읽지 못해 뺌\)/, RD.backupLine(sec));
  } finally {
    fs.writeFileSync(VC_FILE, keep);
    for (const jb of cs.listJobs()) cs.deleteJob(jb.id);
    d.prepare("DELETE FROM pr_bk_day WHERE vc LIKE 'vc-r13%'").run();
  }
});

test('R14 반증 14회차 — 지금 실패 · 모름 · 관측 목록의 법인 id 는 원장과 같은 id(16회차부터 원래 id 그대로) · 관측에 없는 지운 법인(앞 기간 줄만) · 원장 줄 없이 지금 실패만 있는 법인 · Bareos 만 실은 절 · 실패한 날은 하한이 아님', async () => {
  const D0 = 22000;
  const row = (vc, product, day = D0, extra = {}) => ({ day, product, vc, status: 'known', targets: 3, ended: 3, ok: 3, warn: 0, fail: 0, norun: 0, ...extra });
  const sum = (sec) => { const s = L.backupSummary(sec); return [s.failNow, s.nowPartial]; };
  // 13회차 근거 ① — 앞 기간 줄만 있는 지운 법인 Z 가 '아는 0' 으로 남으면 '모두 모르면 모름' 이 깨진다(변이 N1)
  const z = L.buildBackupSection({ days: [D0], prevDays: [D0 - 1], dayRows: [], prevDayRows: [row('Z', 'veeam', D0 - 1)], vmRows: [], products: ['veeam', 'clone'], nowUnknown: ['N|clone'], nowSeen: ['N'] });
  assert.deepEqual(z.corps.map((c) => [c.vc, c.fnu]).sort(), [['N', true], ['Z', true]], JSON.stringify(z.corps));
  assert.deepEqual(sum(z), [null, 2], '지운 법인 Z 는 아는 0 이 아니다');
  // 원장 줄 없이 지금 실패만 있는 관측 밖 법인 U — 법인을 만든 뒤에 관측 밖 판정(변이 N3)
  const u = L.buildBackupSection({ days: [D0], dayRows: [row('B', 'veeam')], vmRows: [], products: ['veeam'], now: [{ vc: 'U', product: 'veeam', vm: 'u1', name: 'u1' }], nowSeen: ['B'] });
  assert.deepEqual(sum(u), [0, 1], JSON.stringify(u.corps));
  // Bareos 만 실은 절도 공급자를 본다(변이 N4)
  const br = L.buildBackupSection({ days: [D0], dayRows: [row('A', 'bareos'), row('B', 'bareos')], vmRows: [], products: ['bareos'], nowSeen: ['B'] });
  assert.deepEqual(br.corps.map((c) => [c.vc, c.fnu]).sort(), [['A', true], ['B', false]]);
  // 실패한 날 · 되풀이 VM 은 하한('≥')이 아니다 — 대상을 모르는 날이 섞여도 수 그대로(변이 N7)
  const tu = L.buildBackupSection({ days: [D0, D0 + 1], dayRows: [row('T', 'veeam', D0, { fail: 1, ok: 2 }), row('T', 'veeam', D0 + 1, { targets: null, fail: 1, ok: 2 })], vmRows: [], products: ['veeam'] });
  const html = RD.renderReportHtml({ id: 'h', kind: 'weekly', items: [], corps: [], counts: {}, overall: 'ok', backup: tu }, {});
  const tcells = (html.match(/<tr><td>T<\/td>((?:<td class="n">[^<]*<\/td>)+)<\/tr>/) || [])[1]?.match(/<td class="n">([^<]*)<\/td>/g)?.map((x) => x.replace(/<[^>]+>/g, ''));
  assert.ok(tcells && /^≥ /.test(tcells[5]) && tcells[7] === '2' && tcells[8] === '0', `대상을 모르는 날이 섞이면 실행 없음은 하한 · 실패한 날 · 되풀이 VM 은 수: ${JSON.stringify(tcells)}`);
  // 서비스 단 — 원장 id = 지금 사실 id(K1 · 16회차부터 원래 id 그대로) · 관측 목록은 공급자 자료만(복제 잡만 있는 법인은 관측 아님 — 변이 N2)
  const cs = await import('../src/vmclone/store.js');
  const now = Date.now(); const today = dayIndex(now);
  const reg = JSON.parse(fs.readFileSync(VC_FILE, 'utf8'));
  const keep = JSON.stringify(reg);
  fs.writeFileSync(VC_FILE, JSON.stringify({ vcenters: [...reg.vcenters, { id: 'vc-r14c', name: 'C14', host: 'https://127.0.0.1:6', username: 'u', password: 'p' }, { id: 'vc-r14\u007fz', name: 'Z14', host: 'https://127.0.0.1:7', username: 'u', password: 'p' }] }));
  const odd = 'vc-r14\u007fx ';   // DEL · 끝 공백 — 원장도 그대로 쌓는다(반증 16회차 — 예전엔 'vc-r14 x' 로 다듬었다)
  const d = await conn();
  const ins = d.prepare("INSERT OR REPLACE INTO pr_bk_day(day, product, vc, status, targets, ended, ok, warn, fail, norun, sealed_at, late) VALUES (?, ?, ?, 'known', 3, 3, 3, 0, 0, 0, 0, 0)");
  for (const vc of [odd, 'vc-r14c']) for (const p of ['veeam', 'clone']) ins.run(today - 1, p, vc);
  setPeriodicProvider('backup-observe', async () => ({ at: now - 1000, vcs: [{ id: odd, veeam: { state: 'ok', at: now - 1000, vms: [{ id: `${odd}:vm`, name: 'vm', lr: 'Failed', lrt: now - 2 * H, lb: now - 2 * DAY }] }, bareos: { mapped: false, state: 'unset' } }, { id: 'vc-r14\u007fy', veeam: { state: 'unlinked' }, bareos: { mapped: null, state: 'unreadable' } }] }));
  rs.setDataSource('live');
  try {
    for (const jb of cs.listJobs()) cs.deleteJob(jb.id);
    cs.saveJob({ vcenterId: 'vc-r14\u007fw', vmId: 'vm-w14', vmName: 'vm-w14', dest: { type: 'datastore', datastoreName: 'ds1' }, schedule: { mode: 'daily', time: '01:00' } });   // 등록부에 없는 vCenter 의 잡 — 결과 모름
    const jz = cs.saveJob({ vcenterId: 'vc-r14\u007fz', vmId: 'vm-z14', vmName: 'vm-z14', dest: { type: 'datastore', datastoreName: 'ds1' }, schedule: { mode: 'daily', time: '01:00' } });   // 등록된 · 관측 밖 vCenter 의 실패 중인 잡
    cs.recordRun(jz.id, { ok: false, detail: '복제 실패', historyAt: now - 2 * H });
    const j = cs.saveJob({ vcenterId: 'vc-r14c', vmId: 'vm-c14', vmName: 'vm-c14', dest: { type: 'datastore', datastoreName: 'ds1' }, schedule: { mode: 'daily', time: '01:00' } });
    cs.recordRun(j.id, { ok: false, detail: '복제 실패', historyAt: now - 2 * H });
    const ctx = { cache: new Map(), now, from: dayStartMs(today - 1), to: dayStartMs(today) };
    const f = await SV.backupFacts(ctx);
    assert.ok(f.nowSeen.has(odd) && !f.nowSeen.has('vc-r14c') && f.now.some((x) => x.vc === odd && x.product === 'veeam') && f.now.some((x) => x.vc === 'vc-r14c' && x.product === 'clone'),
      `시험 전제: ${JSON.stringify([...f.nowSeen])} · ${JSON.stringify(f.now)}`);
    assert.ok(f.vcs.has(odd), '2절 항목 줄의 키는 그대로(이 수정은 3절만)');
    assert.ok(f.nowUnknown.has('vc-r14\u007fy|bareos') && f.nowUnknown.has('vc-r14\u007fw|clone') && f.now.some((x) => x.vc === 'vc-r14\u007fz' && x.product === 'clone'), `모름 키도 원장 id(= 원래 id)로: ${JSON.stringify([...f.nowUnknown])}`);
    const sec = await SV.backupSectionFor({ from: ctx.from, to: ctx.to, now, settings: R.settingsOf({}), ctx });
    // 문서의 법인 id 는 원래 vCenter id(반증 16회차 — 원장 id 가 곧 원래 id)
    const mine = Object.fromEntries((sec.corps || []).filter((c) => /^vc-r14/.test(c.vc)).map((c) => [c.vc, [c.fn, c.fnu]]));
    assert.deepEqual(mine, { [odd]: [1, false], 'vc-r14\u007fw': [0, true], 'vc-r14\u007fy': [0, true], 'vc-r14\u007fz': [1, true], 'vc-r14c': [1, true] },
      `원장 법인 한 줄(원래 id) · 관측한 지금 실패 · 복제 잡만 있는 관측 밖 법인은 모름: ${JSON.stringify(mine)}`);
  } finally {
    fs.writeFileSync(VC_FILE, keep);
    for (const jb of cs.listJobs()) cs.deleteJob(jb.id);
    d.prepare("DELETE FROM pr_bk_day WHERE vc LIKE 'vc-r14%'").run();
  }
});

test('R15 반증 15회차 — 범위 판본이 아는 지금 실패를 잃지 않음 · 모든 지금 사실 경로가 원장과 같은 법인 id(16회차부터 원래 id 그대로 — 되돌림 경계 없음)', async () => {
  // 128자 넘는 id 도 관측이 그대로 쌓는다(15회차까지는 128자에서 잘렸다)
  const long = `vc-${'x'.repeat(128)}`;
  assert.deepEqual(L.observeOf({ vcs: [{ id: long, veeam: { state: 'unlinked' }, bareos: { mapped: false } }], clones: [{ vc: long, key: 'job:1', at: 1, known: true, runs: [] }], now: 10 }).seen.map((x) => x.vc), [long], '관측도 같은 함수(ledgerVcId = 원래 id)');
  // 서비스 단 — 지금 사실의 모든 경로(Veeam 데모 출처 · Veeam 일부 모름 · Bareos 데모 출처 · Bareos 결과 모름 · Bareos 지금 실패 · 복제 기록이 건너뜀뿐)가 원장 id 로 잇고 문서는 원래 id
  const cs = await import('../src/vmclone/store.js');
  const now = Date.now(); const today = dayIndex(now);
  const id = (c) => `vc-r15\u007f${c}`;
  const reg = JSON.parse(fs.readFileSync(VC_FILE, 'utf8'));
  const keep = JSON.stringify(reg);
  fs.writeFileSync(VC_FILE, JSON.stringify({ vcenters: [...reg.vcenters, ...'abcdefgx'.split('').map((c, i) => ({ id: id(c), name: `R15 ${c.toUpperCase()}`, host: `https://127.0.0.1:${20 + i}`, username: 'u', password: 'p' }))] }));
  const d = await conn();
  const ins = d.prepare("INSERT OR REPLACE INTO pr_bk_day(day, product, vc, status, targets, ended, ok, warn, fail, norun, sealed_at, late) VALUES (?, ?, ?, 'known', 3, 3, 3, 0, 0, 0, 0, 0)");
  for (const c of 'abcdefgx'.split('')) for (const p of ['veeam', 'bareos', 'clone']) ins.run(today - 1, p, id(c));   // g = 등록부에만 있는 vCenter(공급자 자료에 없음 — 비활성 등)
  const vOk = (c, extra = {}) => ({ state: 'ok', at: now - 1000, vms: [{ id: `${id(c)}:vm`, name: `vm-${c}`, lr: 'Success', lrt: now - 2 * H, lb: now - 2 * H }], ...extra });
  const bOff = { mapped: false, state: 'unset' };
  setPeriodicProvider('backup-observe', async () => ({ at: now - 1000, vcs: [
    { id: id('a'), veeam: vOk('a', { demo: true }), bareos: bOff },                                                     // Veeam 데모 출처(live) — 모름
    { id: id('b'), veeam: { ...vOk('b'), state: 'stale' }, bareos: bOff },                                             // Veeam 오래됨 — 모름
    { id: id('c'), veeam: vOk('c'), bareos: { demo: true, mapped: true, state: 'ok', resultsKnown: true, jobs: [] } },  // Bareos 데모 출처 — 모름
    { id: id('d'), veeam: vOk('d'), bareos: { mapped: true, state: 'ok', resultsKnown: false, jobs: [] } },            // Bareos 결과 모름
    { id: id('e'), veeam: vOk('e'), bareos: { mapped: true, state: 'ok', resultsKnown: true, jobs: [{ vmId: 'vm-be', vmName: 'vm-be', createdAt: now - 9 * DAY, lastOkAt: now - 3 * DAY, runs: [{ endedAt: now - 2 * H, status: 'f' }] }] } },   // Bareos 지금 실패
    { id: id('f'), veeam: vOk('f'), bareos: bOff },                                                                     // 복제 기록이 건너뜀뿐 — 모름
    { id: id('x'), veeam: { ...vOk('x'), vms: [{ id: `${id('x')}:vm`, name: 'vm-x', lr: 'Failed', lrt: now - 2 * H, lb: now - 2 * DAY }] }, bareos: bOff },   // Veeam 지금 실패(아는 값)
  ] }));
  rs.setDataSource('live');
  try {
    for (const jb of cs.listJobs()) cs.deleteJob(jb.id);
    const realNow = Date.now;
    Date.now = () => now - 60 * DAY;
    let jf; try { jf = cs.saveJob({ vcenterId: id('f'), vmId: 'vm-cf', vmName: 'vm-cf', dest: { type: 'datastore', datastoreName: 'ds1' }, schedule: { mode: 'interval', hours: 1 } }); } finally { Date.now = realNow; }
    for (let k = 30; k >= 1; k--) cs.recordRun(jf.id, { ok: false, skipped: 'auth-stopped', detail: 'vCenter 인증 정지', historyAt: now - k * H });
    const ctx = { cache: new Map(), now, from: dayStartMs(today - 1), to: dayStartMs(today) };
    const f = await SV.backupFacts(ctx);
    assert.deepEqual(['a|veeam', 'b|veeam', 'c|bareos', 'd|bareos', 'f|clone'].filter((k) => !f.nowUnknown.has(`vc-r15\u007f${k}`)), [], `모름 키는 원장 id(= 원래 id): ${JSON.stringify([...f.nowUnknown])}`);
    assert.ok(f.now.some((x) => x.vc === id('e') && x.product === 'bareos') && f.now.some((x) => x.vc === id('x') && x.product === 'veeam'), `지금 실패는 원장 id(= 원래 id): ${JSON.stringify(f.now)}`);
    const sec = await SV.backupSectionFor({ from: ctx.from, to: ctx.to, now, settings: R.settingsOf({}), ctx });
    const mine = (sec.corps || []).filter((c) => /^vc-r15/.test(c.vc));
    assert.equal(mine.length, 8, `원래 id 하나에 한 줄: ${JSON.stringify(mine.map((c) => c.vc))}`);
    assert.deepEqual(Object.fromEntries(mine.map((c) => [c.vc, [c.fn, c.fnu]])), {
      [id('a')]: [0, true], [id('b')]: [0, true], [id('c')]: [0, true], [id('d')]: [0, true], [id('e')]: [1, false], [id('f')]: [0, true], [id('g')]: [0, true], [id('x')]: [1, false],
    });
    assert.ok((sec.now || []).filter((x) => /^vc-r15/.test(x.vc)).every((x) => x.vc === id('e') || x.vc === id('x')), '지금 실패 목록도 원래 id');
    // 범위 판본(원래 id 집합) — 아는 지금 실패를 잃지 않는다(14회차 수정 뒤 0 으로 빠졌다 — 반증 15회차 F1)
    const cut = L.scopeCutBackup(sec, new Set([id('x')]));
    assert.deepEqual([cut.corps.length, L.backupSummary(cut).failNow, L.backupSummary(cut).nowPartial], [1, 1, 0], JSON.stringify(cut.corps));
    const html = RD.renderReportHtml({ id: 'h', kind: 'daily', items: [], corps: [{ vc: id('x'), name: 'R15 X' }], counts: {}, overall: 'ok', backup: cut }, {});
    assert.ok(html.includes('지금 실패 상태 <b>1</b>대') && html.includes('<td>R15 X</td>'), '범위 판본 HTML — 아는 1대 · 법인 이름');
  } finally {
    fs.writeFileSync(VC_FILE, keep);
    for (const jb of cs.listJobs()) cs.deleteJob(jb.id);
    d.prepare("DELETE FROM pr_bk_day WHERE vc LIKE 'vc-r15%'").run();
  }
});

test('R16 반증 16회차 — 원장 id = 원래 id(사용자 결정): 관측 → 원장 → 3절 → 범위 판본 끝까지 · 다듬으면 같아지는 두 vCenter 가 섞이지 않음(O-A) · DEL id 의 연속 실패 · 마지막 성공(G2) · 끝 공백 id 에 복제 잡(G1) · 긴 id 의 VM(O-B)', async () => {
  // 순수 — 등록부 API 가 받는 id 는 그대로 · 그대로 쌓을 수 없는 id(NUL · 짝 없는 서로게이트 · 512자 넘음 · 예약 머리말)는 겹칠 수 없는 해시 키 · 쌓은 값 = 읽은 값
  assert.ok(L.ledgerVcId === L.ledgerId && L.ledgerVmId === L.ledgerId, '법인 · VM 이 같은 함수 하나');
  const same = ['vc-seoul', 'X\u007fY', 'A\u007f', 'é😀-vc', 'a'.repeat(128), 'a'.repeat(512), ' sp ', 'vc:with|bar', `vc-x:vm-1`, 'vc-q\uFFFD', '\u0001x'];
  for (const v of same) assert.equal(L.ledgerId(v), v, `그대로: ${JSON.stringify(v)}`);
  const isKey = (k) => /^!id-sha256:[0-9a-f]{32}$/.test(k);
  const odd = ['a\u0000b', 'a\u0000\u0000b', 'a\u0000', 'vc-q\uD800', 'vc-q\uDC00', 'vc-q\uD801', '\uDC00x', 'a'.repeat(513), 'a'.repeat(600), 'a'.repeat(601), `${'a'.repeat(511)}😀`, '!id-sha256:x', `!id-sha256:${'0'.repeat(32)}`];
  const keys = odd.map((v) => L.ledgerId(v));
  assert.ok(keys.every(isKey), `해시 키: ${JSON.stringify(keys)}`);
  assert.equal(new Set(keys).size, odd.length, '그대로 쌓을 수 없는 id 끼리도 겹치지 않는다(NUL 하나 · 둘 · 512자 넘음 끝만 다름)');
  assert.notEqual(L.ledgerId('vc-q\uD800'), L.ledgerId('vc-q\uFFFD'), 'U+FFFD 를 보통 글자로 쓴 id 와 짝 없는 서로게이트 id 가 합쳐지지 않는다(반증 17회차 S1)');
  assert.equal(L.ledgerId(`!id-sha256:${'0'.repeat(32)}`) === `!id-sha256:${'0'.repeat(32)}`, false, '해시 키 꼴로 등록한 id 가 다른 vCenter 의 키를 흉내 내지 못한다');
  assert.equal(L.ledgerId('a\u0000b'), L.ledgerId('a\u0000b'), '같은 입력은 같은 키');
  assert.equal(L.ledgerId(null), '');
  // 짝 없는 서로게이트 판정 — isWellFormed 가 없는 런타임의 대체 정규식도 같은 답(자기 속성 undefined 로 가린 String 객체)
  const LI = await import('../src/util/ledgerId.js');
  const noNative = (x) => Object.assign(new String(x), { isWellFormed: undefined });
  for (const [x, want] of [['ok😀', true], ['a\uD800', false], ['\uDC00a', false], ['a\uD800\uDC00', true], ['', true]]) assert.deepEqual([LI.wellFormed(x), LI.wellFormed(noNative(x))], [want, want], JSON.stringify(x));
  const { DatabaseSync } = await import('node:sqlite');
  const mem = new DatabaseSync(':memory:');
  mem.exec('CREATE TABLE t(i INTEGER, v TEXT)');
  const probe = [...same, ...odd, 'a'];
  probe.forEach((v, i) => mem.prepare('INSERT INTO t VALUES (?, ?)').run(i, L.ledgerId(v)));
  for (const r of mem.prepare('SELECT i, v FROM t').all()) assert.equal(r.v, L.ledgerId(probe[r.i]), `DB 를 오간 값이 같다: ${JSON.stringify(probe[r.i]).slice(0, 40)}`);
  assert.equal(mem.prepare('SELECT COUNT(DISTINCT v) n FROM t').get().n, new Set(probe).size, '원장 id 가 서로 다른 원래 id 를 합치지 않는다');
  mem.close();
  // 등록부 API 는 그대로 쌓을 수 없는 id 를 받지 않는다(짝 없는 서로게이트 · 예약 머리말) — 등록부 API 로 만든 id 는 모두 원장 id 그대로
  const regm = await import('../src/vcenter/registry.js');
  for (const bad of ['vc-q\uD800', '!id-sha256:abc']) {
    const r = regm.addVcenter({ id: bad, name: 'bad', host: 'https://127.0.0.1:9', username: 'u', password: 'p' });
    assert.equal(r.ok, false, `등록부가 거부: ${JSON.stringify(bad)}`);
  }

  // 서비스 단 — 실제 관측(captureBackups) → 원장 → 3절(backupSectionFor) → 범위 판본
  const cs = await import('../src/vmclone/store.js');
  const A = 'vc-r16a'; const A2 = 'vc-r16a\u007f'; const S = 'vc-r16s '; const LONG = `vc-r16-${'x'.repeat(117)}`;
  const N = 'vc-r16n\u0000z'; const NL = L.ledgerId(N);   // 손으로 고친 파일의 NUL id — 원장은 해시 키로(SQLite 가 NUL 에서 자른다) · 지금 사실도 같은 함수라 잇는다
  // 지금 결과 모름 경로(손으로 고친 NUL id · 끝 공백 id) — 모름 키도 같은 원장 id 라 법인이 한 줄(변이 M12~M15 · M25)
  const U = { stale: 'vc-r16u1\u0000', bnk: 'vc-r16u2\u0000', bnull: 'vc-r16u3\u0000', vdemo: 'vc-r16u4\u0000', tstale: 'vc-r16t ' };
  assert.equal(LONG.length, 124);
  const reg = JSON.parse(fs.readFileSync(VC_FILE, 'utf8'));
  const keep = JSON.stringify(reg);
  fs.writeFileSync(VC_FILE, JSON.stringify({ vcenters: [...reg.vcenters, ...[[A, 'R16 A'], [A2, 'R16 A2'], [S, 'R16 S'], [LONG, 'R16 L'], [N, 'R16 N'], ...Object.values(U).map((u) => [u, `R16 ${u.trim()}`])].map(([id, name], i) => ({ id, name, host: `https://127.0.0.1:${40 + i}`, username: 'u', password: 'p' }))] }));
  const P0 = T0 + 10 * DAY; const P1 = P0 + 3 * DAY + 6 * H;
  const lbOld = P0 - 5 * DAY;   // 공급자만 아는 마지막 성공(원장보다 앞 — 3절이 합쳐 써야 한다 · G2 ②)
  const vcOf = (id, vms) => (day, at) => ({ id, veeam: { state: 'ok', at, vms: vms.map((vm) => ({ id: `${id}:${vm}`, name: `${vm}@${id.length}`, lr: 'Failed', lrt: Math.min(at, dayStartMs(day) + 2 * H), lb: lbOld })) }, bareos: { mapped: false, state: 'unset' } });
  rs.setDataSource('live');
  try {
    for (const jb of cs.listJobs()) cs.deleteJob(jb.id);
    // 끝 공백 id 의 vCenter 에 켜진 복제 잡(복제 저장이 id 를 trim 한다 — 15회차 되돌림 원천을 막던 G1 의 조건)
    cs.saveJob({ vcenterId: S, vmId: 'vm-s16', vmName: 'vm-s16', dest: { type: 'datastore', datastoreName: 'ds1' }, schedule: { mode: 'daily', time: '01:00' } });
    const d0 = dayIndex(P0);
    // A2 의 'once' — 첫날 한 번만 실패(실패 VM 줄의 첫 갈래 — 여러 날이면 다음 날 줄이 덮어 변이 M22 를 못 잡는다)
    const a2 = (day, at) => { const v = vcOf(A2, ['vm1'])(day, at); const lrt = Math.min(at, dayStartMs(day) + 2 * H); v.veeam.vms.push({ id: `${A2}:once`, name: 'once', lr: day === d0 ? 'Failed' : 'Success', lrt, lb: day === d0 ? lbOld : lrt }); return v; };
    const unk = [
      (day, at) => ({ ...vcOf(U.stale, ['vm1'])(day, at), veeam: { ...vcOf(U.stale, ['vm1'])(day, at).veeam, state: 'stale' } }),
      (day, at) => ({ ...vcOf(U.bnk, ['vm1'])(day, at), bareos: { mapped: true, state: 'ok', resultsKnown: false, at, jobs: [] } }),
      (day, at) => ({ ...vcOf(U.bnull, ['vm1'])(day, at), bareos: { mapped: null, state: 'unreadable' } }),
      (day, at) => ({ ...vcOf(U.vdemo, ['vm1'])(day, at), veeam: { ...vcOf(U.vdemo, ['vm1'])(day, at).veeam, demo: true } }),
      (day, at) => ({ ...vcOf(U.tstale, ['vm1'])(day, at), veeam: { ...vcOf(U.tstale, ['vm1'])(day, at).veeam, state: 'stale' } }),
    ];
    await runCaptures({ from: P0 + 30 * 60_000, to: P1, step: 2 * H, vcs: [vcOf(A, ['vm1']), a2, vcOf(S, ['vm1']), ...unk, vcOf(LONG, ['vm-1001', 'vm-1002']), (day, at) => ({ ...vcOf(N, ['vm1'])(day, at),
      // NUL id 법인의 Bareos 실패 잡 — VM id 도 같은 함수로 쌓고 · 찾는다(Director 가 아는 마지막 성공을 3절이 합친다)
      bareos: { mapped: true, state: 'ok', resultsKnown: true, at, jobs: [{ vmId: `${N}:vmb`, vmName: 'vmb', createdAt: P0 - 9 * DAY, lastOkAt: lbOld,
        runs: [{ jobid: `b${day}`, endedAt: Math.min(at, dayStartMs(day) + 3 * H), status: 'f' }] }] } })] });
    // 원장은 원래 id 로 쌓았다 — A 와 A2 가 한 법인으로 합쳐지지 않는다(15회차까지는 A2 가 'vc-r16a' 로 다듬어져 A 에 섞였다)
    const d = await conn();
    const vcsIn = d.prepare("SELECT DISTINCT vc FROM pr_bk_vmday WHERE vc LIKE 'vc-r16%'").all().map((r) => r.vc).sort();
    assert.deepEqual(vcsIn, [A, A2, LONG, S].sort(), `원장 법인 id: ${JSON.stringify(vcsIn)}`);
    assert.ok(d.prepare('SELECT COUNT(*) n FROM pr_bk_vmday WHERE vc = ?').get(NL).n > 0, 'NUL id 법인은 해시 키로 쌓였다');
    const longVms = d.prepare('SELECT DISTINCT vm FROM pr_bk_vmday WHERE vc = ?').all(LONG).map((r) => r.vm).sort();
    assert.deepEqual(longVms, [`${LONG}:vm-1001`, `${LONG}:vm-1002`], 'id 가 길어도 VM 이 합쳐지지 않는다(O-B)');
    const ctx = { cache: new Map(), now: P1, from: P0, to: P0 + 3 * DAY };
    const f = await SV.backupFacts(ctx);
    // 2절 Veeam 연속 실패 — DEL id 도 보통 id 와 같게 원장 실행을 센다(G2 ① — 예전엔 늘 1)
    const stA = f.vcs.get(A).veeam.fails[0].streak; const stA2 = f.vcs.get(A2).veeam.fails[0].streak; const stN = f.vcs.get(N).veeam.fails[0].streak;
    assert.ok(stA >= 3 && stA2 === stA && stN === stA, `연속 실패 A ${stA} · A2 ${stA2} · NUL ${stN}`);
    const sec = await SV.backupSectionFor({ from: P0, to: P0 + 3 * DAY, now: P1, settings: R.settingsOf({}), ctx });
    const hashed = new Set([NL, ...[U.stale, U.bnk, U.bnull, U.vdemo].map((u) => L.ledgerId(u))]);   // NL 은 이미 원장 id(다시 쓰지 않는다 — 멱등이 아니다)
    const mine = (sec.corps || []).filter((c) => /^vc-r16/.test(c.vc) || hashed.has(c.vc) || c.vc.includes('\u0000'));
    assert.deepEqual(mine.filter((c) => [...hashed].slice(1).includes(c.vc) || c.vc === U.tstale || /^vc-r16u|^vc-r16t/.test(c.vc)).map((c) => [c.vc, c.fnu]).sort(),
      [U.stale, U.bnk, U.bnull, U.vdemo].map((u) => [L.ledgerId(u), true]).concat([[U.tstale, true]]).sort(),
      `지금 결과 모름 법인은 원장 id 한 줄 · 모름: ${JSON.stringify(mine.map((c) => [c.vc, c.fnu]))}`);
    assert.deepEqual(mine.filter((c) => [A, A2, LONG, S, NL].includes(c.vc)).map((c) => [c.vc, c.fn, c.fnu]).sort(), [[A, 1, false], [A2, 1, false], [LONG, 2, false], [S, 1, false], [NL, 2, false]].sort(),
      `원래 id 하나에 한 줄 · 지금 실패: ${JSON.stringify(mine.map((c) => [c.vc, c.fn, c.fnu]))}`);
    assert.equal((sec.now || []).filter((x) => x.vc === NL).length, 2, '해시 키 법인의 지금 실패 목록도 같은 원장 id(원장 꼴 값에 다시 쓰지 않는다 — 멱등이 아니다)');
    assert.deepEqual((sec.now || []).filter((x) => x.vc === LONG).map((x) => x.vm).sort(), [`${LONG}:vm-1001`, `${LONG}:vm-1002`], '지금 실패 목록의 VM id 도 원장과 같은 함수');
    // 3절 실패 표 — 공급자가 아는 마지막 성공을 합친다(G2 ② — 예전엔 DEL id 만 '—')
    const fa = (sec.fails || []).filter((x) => x.product === 'veeam' && (x.vc === A || x.vc === A2 || x.vc === NL) && !x.vm.endsWith(':once'));
    assert.equal(fa.length, 3, JSON.stringify(fa));
    assert.ok(fa.every((x) => x.lastOkAt === lbOld), `마지막 성공: ${JSON.stringify(fa.map((x) => [x.vc, x.lastOkAt, x.streak]))}`);
    assert.ok(fa.every((x) => x.streak === fa[0].streak), 'DEL · NUL id 의 3절 연속 실패도 보통 id 와 같다');
    const fb = (sec.fails || []).filter((x) => x.vc === NL && x.product === 'bareos');
    assert.deepEqual(fb.map((x) => [x.vm, x.lastOkAt, x.streak >= 3]), [[L.ledgerId(`${N}:vmb`), lbOld, true]], `NUL id 법인의 Bareos 실패 VM: ${JSON.stringify(fb)}`);
    // 범위 판본 — A 계정에 A2 법인의 실패가 보이지 않는다(O-A) · A2 계정에는 A2 것만
    const cA = L.scopeCutBackup(sec, new Set([A]));
    assert.deepEqual([cA.corps.map((c) => c.vc), (cA.fails || []).map((x) => x.vm)], [[A], [`${A}:vm1`]], JSON.stringify(cA.fails));
    const cA2 = L.scopeCutBackup(sec, new Set([A2]));
    assert.deepEqual([cA2.corps.map((c) => c.vc), (cA2.fails || []).map((x) => x.vm).sort(), L.backupSummary(cA2).failNow], [[A2], [`${A2}:once`, `${A2}:vm1`], 1], '하루만 실패한 VM 도 자기 법인에만(변이 M22)');
    // 끝 공백 id 계정 — 복제 잡이 있어도 자기 지금 실패를 안다(G1 — 15회차는 되돌림이 막혀 0 · 법인 없음)
    const cS = L.scopeCutBackup(sec, new Set([S]));
    assert.deepEqual([cS.corps.map((c) => c.vc), L.backupSummary(cS).failNow, L.backupSummary(cS).nowPartial], [[S], 1, 0], JSON.stringify(cS.corps));
    const html = RD.renderReportHtml({ id: 'h', kind: 'weekly', items: [], corps: [{ vc: S, name: 'R16 S' }], counts: {}, overall: 'ok', backup: cS }, {});
    assert.ok(html.includes('지금 실패 상태 <b>1</b>대') && html.includes('<td>R16 S</td>'), '범위 판본 HTML — 아는 1대 · 법인 이름');
  } finally {
    fs.writeFileSync(VC_FILE, keep);
    for (const jb of cs.listJobs()) cs.deleteJob(jb.id);
  }
});

test('R18 반증 18회차 F1 — 업그레이드(3.86 의 다듬은 VM 키) 뒤 옛 키로 이미 센 실행을 다시 넣지 않음 · 옛 키 · 새 키가 섞인 날은 확인 불가(사용자 결정) · 새 판만 쓴 원장은 다듬은 키가 다른 VM 의 키와 같아도 섞인 날로 보지 않음(표지 칸)', async () => {
  const LI = await import('../src/util/ledgerId.js');
  // LONG — 등록부 API 가 받는 125자 id(법인 id 는 그대로 · VM id 만 128자를 넘어 3.86 은 잘랐다 — 두 Veeam VM 이 한 키로 합쳐졌다)
  // COL — 120자 id: vm-1001 은 128자(그대로) · vm-10011 은 129자라 다듬은 키가 vm-1001 의 키와 같다(새 판만 쓴 원장 — 섞인 날이 아니다)
  const LONG = `vc-r18-${'x'.repeat(118)}`; const COL = `vc-r18c-${'y'.repeat(112)}`;
  assert.deepEqual([LONG.length, COL.length], [125, 120]);
  assert.equal(LI.legacyLedgerKey(`${COL}:vm-10011`), `${COL}:vm-1001`, '다듬은 키가 다른 VM 의 새 키와 같다');
  assert.equal(LI.legacyLedgerKey(`${LONG}:vm-1001`), LI.legacyLedgerKey(`${LONG}:vm-1002`), '3.86 은 두 VM 을 한 키로 합쳤다');
  assert.equal(LI.legacyLedgerKey(' a\u0000\u007fb '), 'a b', '3.86 str() 과 같은 다듬기');
  const reg = JSON.parse(fs.readFileSync(VC_FILE, 'utf8'));
  const keep = JSON.stringify(reg);
  fs.writeFileSync(VC_FILE, JSON.stringify({ vcenters: [...reg.vcenters, { id: LONG, name: 'R18 L', host: 'https://127.0.0.1:61', username: 'u', password: 'p' },
    { id: COL, name: 'R18 C', host: 'https://127.0.0.1:62', username: 'u', password: 'p' }] }));
  const Q0 = T0 + DAY; const U = dayIndex(Q0) + 5;   // U = 업그레이드 날
  // key = 원장에 실릴 VM id(옛 판 흉내는 3.86 의 다듬은 키) — Veeam: vm1 은 날마다 02시 실패 · vm2 는 03시 성공(sameTime 이면 02시) · Bareos: 잡 하나 날마다 04시 실패(최근 5건 보기 ·
  //   missDay 의 실행은 보이지 않는다 — 옛 판이 보지 못한 실행)
  const corpOf = (id, [vm1, vm2], key, { sameTime = false, missDay = null } = {}) => (day, at) => ({ id,
    veeam: { state: 'ok', at, vms: [{ id: key(`${id}:${vm1}`), name: vm1, lr: 'Failed', lrt: Math.min(at, dayStartMs(day) + 2 * H), lb: T0 - DAY, msg: 'boom' },
      { id: key(`${id}:${vm2}`), name: vm2, lr: 'Success', lrt: Math.min(at, dayStartMs(day) + (sameTime ? 2 : 3) * H), lb: Math.min(at, dayStartMs(day) + (sameTime ? 2 : 3) * H) }] },
    bareos: { mapped: true, state: 'ok', resultsKnown: true, at, jobs: [{ vmId: key(`${id}:vm-2001`), vmName: 'vm-2001', createdAt: T0 - 9 * DAY, lastOkAt: T0 - 2 * DAY,
      runs: [0, 1, 2, 3, 4].map((k) => day - k).filter((d) => d !== missDay).map((d) => ({ jobid: `r18-${id.length}-${d}`, endedAt: dayStartMs(d) + 4 * H, status: 'f' })).filter((r) => r.endedAt <= at) }] } });
  const colOf = corpOf(COL, ['vm-1001', 'vm-10011'], (x) => x, { sameTime: true });   // 같은 시각에 끝난 두 VM — 새 판 줄을 옛 줄로 보면 vm-10011 실행을 잃는다
  const same = (x) => x;
  try {
    // ① 옛 판 흉내 — LONG 은 3.86 의 다듬은 키로 쌓고 표지 칸을 비운다(3.86 이 쓴 줄 그대로) · COL 은 처음부터 새 판
    await runCaptures({ from: Q0 + 30 * 60_000, to: dayStartMs(U) + 5 * H, step: 2 * H, vcs: [corpOf(LONG, ['vm-1001', 'vm-1002'], LI.legacyLedgerKey, { missDay: U - 2 }), colOf] });
    const d = await conn();
    d.prepare('UPDATE pr_bk_obs SET kv = NULL WHERE vc = ?').run(LONG);
    d.prepare('UPDATE pr_bk_seen SET tkv = NULL WHERE vc = ?').run(LONG);
    const dayRows = (vc, product) => Object.fromEntries(d.prepare('SELECT day, status, targets, ended, ok, fail FROM pr_bk_day WHERE vc = ? AND product = ? ORDER BY day').all(vc, product)
      .map((r) => [r.day - U, r.status === 'known' ? [r.targets, r.ended, r.ok, r.fail] : r.status]));
    const before = { veeam: dayRows(LONG, 'veeam'), bareos: dayRows(LONG, 'bareos') };
    assert.deepEqual(before.bareos, { '-5': [1, 1, 0, 1], '-4': [1, 1, 0, 1], '-3': [1, 1, 0, 1], '-2': [1, 0, 0, 0], '-1': [1, 1, 0, 1] }, `옛 판 Bareos(U-2 는 실행을 못 봄 — 대상 1 · 실행 없음): ${JSON.stringify(before.bareos)}`);
    assert.deepEqual(before.veeam['-1'], [1, 1, 1, 0], '옛 판 Veeam 은 두 VM 을 한 키로 합쳤다(마지막 결과 03시 성공 하나 — 3.86 의 O-B)');
    // ② 업그레이드(재시작) — 새 판이 원래 id 로 이어 쌓는다
    SV._resetBackupServiceForTest(); S._resetBackupStoreForTest();
    await runCaptures({ from: dayStartMs(U) + 6 * H, to: dayStartMs(U) + 6 * H, vcs: [corpOf(LONG, ['vm-1001', 'vm-1002'], same), colOf] });
    const last = (await SV.ledgerStatus()).last;
    assert.deepEqual([last.legacySkipped, last.legacyMixedDays], [6, 3], `옛 키로 이미 센 실행(Bareos 4 · Veeam 2)은 넣지 않고 섞인 날(업그레이드 날 Veeam · Bareos · 옛 판이 못 본 실행이 새 키로 든 U-2)을 밝힌다: ${JSON.stringify(last)}`);
    await runCaptures({ from: dayStartMs(U) + 8 * H, to: dayStartMs(U + 3) + 6 * H, step: 2 * H, vcs: [corpOf(LONG, ['vm-1001', 'vm-1002'], same), colOf] });
    const after = { veeam: dayRows(LONG, 'veeam'), bareos: dayRows(LONG, 'bareos') };
    // 옛 판이 확정한 날은 그대로(같은 실행이 새 키로 다시 들어가 이중 집계되지 않는다) · 업그레이드 날 · 옛 판이 못 본 실행이 새 키로 든 날(옛 대상 목록과 섞임)은 확인 불가 · 그 뒤는 새 키로 바른 수
    assert.deepEqual(after.bareos, { ...before.bareos, '-2': 'unknown', 0: 'unknown', 1: [1, 1, 0, 1], 2: [1, 1, 0, 1] }, `Bareos: ${JSON.stringify(after.bareos)}`);
    assert.deepEqual(after.veeam, { ...before.veeam, 0: 'unknown', 1: [2, 2, 1, 1], 2: [2, 2, 1, 1] }, `Veeam: ${JSON.stringify(after.veeam)}`);
    assert.deepEqual(d.prepare('SELECT day FROM pr_bk_obs WHERE vc = ? AND day < ? AND kv = 1').all(LONG, U).map((r) => r.day - U), [-2], '옛 판이 본 실행은 새 키로 다시 넣지 않았다(못 본 U-2 실행만 새 키)');
    assert.deepEqual(d.prepare('SELECT product, lossy FROM pr_bk_seen WHERE vc = ? AND day = ? ORDER BY product').all(LONG, U).map((r) => [r.product, r.lossy]), [['bareos', 1], ['veeam', 1]],
      '섞인 날은 잃은 날(다시 채우지 않는다)');
    // 새 판만 쓴 법인 — 다듬은 키가 다른 VM 의 새 키와 같아도(표지 칸이 가른다) 날마다 바른 수 · 확인 불가 없음
    const col = { veeam: dayRows(COL, 'veeam'), bareos: dayRows(COL, 'bareos') };
    assert.ok(Object.keys(col.veeam).length >= 7 && Object.values(col.veeam).every((v) => JSON.stringify(v) === '[2,2,1,1]'), `COL Veeam: ${JSON.stringify(col.veeam)}`);
    assert.ok(Object.keys(col.bareos).length >= 7 && Object.values(col.bareos).every((v) => JSON.stringify(v) === '[1,1,0,1]'), `COL Bareos: ${JSON.stringify(col.bareos)}`);
    assert.equal(d.prepare('SELECT COUNT(*) n FROM pr_bk_seen WHERE vc = ? AND lossy = 1').get(COL).n, 0);
    // 3절 — 업그레이드 앞뒤 기간에서 Bareos 끝남 = 실패 = 아는 날 수(이중 집계 없음) · 업그레이드 날 하루가 확인 불가
    const from = dayStartMs(U - 4); const to = dayStartMs(U + 3); const now = dayStartMs(U + 3) + 6 * H;
    const sec = await SV.backupSectionFor({ from, to, now, settings: R.settingsOf({}), ctx: { cache: new Map(), now, from, to } });
    const L18 = sec.corps.find((c) => c.vc === LONG);
    assert.deepEqual([L18.p.bareos.kd, L18.p.bareos.ud, L18.p.bareos.e, L18.p.bareos.f], [5, 2, 5, 5], JSON.stringify(L18.p.bareos));
  } finally {
    fs.writeFileSync(VC_FILE, keep);
  }
});

test('R18 반증 18회차 시험 빈틈 — 해시 키 법인(3.86 이 받은 짝 없는 서로게이트 id)의 복제 갈래(관측 · 지금 모름 두 경로 · 지금 실패) · 대상 목록(Veeam · Bareos) · 범위 판본의 지금 실패 목록', async () => {
  const cs = await import('../src/vmclone/store.js');
  // Q1 = U+FFFD 를 보통 글자로 쓴 id(그대로) · Q2 = 짝 없는 서로게이트 id(해시 키 — 그대로 쌓으면 SQLite 가 U+FFFD 로 바꿔 Q1 과 한 법인이 된다 · 17회차 S1)
  //   Qs = 사이트 위임 해시 키 id(담당 엣지 보고 없음 — 복제 지금 결과 모름 경로)
  const Q1 = 'vc-r18q�'; const Q2 = 'vc-r18q\uD800'; const Qs = 'vc-r18s\uD800';
  const K2 = L.ledgerId(Q2); const Ks = L.ledgerId(Qs);
  assert.ok(K2.startsWith('!id-sha256:') && Ks.startsWith('!id-sha256:') && L.ledgerId(Q1) === Q1);
  const reg = JSON.parse(fs.readFileSync(VC_FILE, 'utf8'));
  const keep = JSON.stringify(reg);
  fs.writeFileSync(VC_FILE, JSON.stringify({ vcenters: [...reg.vcenters, { id: Q1, name: 'R18 Q1', host: 'https://127.0.0.1:63', username: 'u', password: 'p' },
    { id: Q2, name: 'R18 Q2', host: 'https://127.0.0.1:64', username: 'u', password: 'p' },
    { id: Qs, name: 'R18 Qs', host: 'https://127.0.0.1:65', username: 'u', password: 'p', collectMode: 'site', remoteAgent: 'edge-r18' }] }));
  const V0 = T0 + 15 * DAY;
  const vcAt = (day, at) => [Q1, Q2].map((id) => ({ id,
    veeam: { state: 'ok', at, vms: [{ id: `${id}:vm-1`, name: `own@${id === Q1 ? 'q1' : 'q2'}`, lr: 'Success', lrt: Math.min(at, dayStartMs(day) + 2 * H), lb: Math.min(at, dayStartMs(day) + 2 * H) }] },
    bareos: id === Q1 ? { mapped: false, state: 'unset' } : { mapped: true, state: 'ok', resultsKnown: true, at, jobs: [{ vmId: `${Q2}:vmb`, vmName: 'vmb', createdAt: V0 - 9 * DAY, lastOkAt: V0 - 5 * DAY,
      runs: [{ jobid: `q2-${day}`, endedAt: Math.min(at, dayStartMs(day) + 3 * H), status: 'f' }].filter((r) => r.endedAt <= at) }] } }));
  rs.setDataSource('live');
  try {
    for (const jb of cs.listJobs()) cs.deleteJob(jb.id);
    const job = (vc, vmName) => cs.saveJob({ vcenterId: vc, vmId: `vm-${vmName}`, vmName, dest: { type: 'datastore', datastoreName: 'ds1' }, schedule: { mode: 'daily', time: '01:00' } });
    const jF = job(Q2, 'SECRET-clone-lone');   // 날마다 01시 실패(다른 법인의 비밀 VM)
    const jN = job(Q2, 'skip-only');           // 기록 30줄이 모두 건너뜀 — 지금 결과 모름(실행 없음 경로)
    job(Qs, 'site-unreported');                // 담당 엣지 보고 없음 — 지금 결과 모름(보고 없음 경로)
    for (let k = 30; k >= 1; k--) cs.recordRun(jN.id, { ok: false, skipped: 'auth-stopped', detail: 'vCenter 인증 정지', historyAt: V0 - k * H });
    let lastDay = -1;
    for (let t = V0 + 30 * 60_000; t <= V0 + 3 * DAY + 6 * H; t += 2 * H) {
      const day = dayIndex(t);
      if (day !== lastDay && t >= dayStartMs(day) + H) { cs.recordRun(jF.id, { ok: false, detail: 'clone failed — secret reason', historyAt: dayStartMs(day) + H }); lastDay = day; }
      await runCaptures({ from: t, to: t, vcs: vcAt(day, t - 60_000).map((v) => () => v) });
    }
    const now = V0 + 3 * DAY + 7 * H;
    setPeriodicProvider('backup-observe', async () => ({ at: now - 60_000, vcs: vcAt(dayIndex(now), now - 60_000) }));
    const ctx = { cache: new Map(), now, from: V0, to: V0 + 3 * DAY };
    // 지금 사실 — 복제 모름 두 경로 · 지금 실패의 법인 키는 원장 id(해시 키 · 변이 N2 · N3 · N4)
    const f = await SV.backupFacts(ctx);
    assert.deepEqual([f.nowUnknown.has(`${Ks}|clone`), f.nowUnknown.has(`${Qs}|clone`)], [true, false], '보고 없는 위임 잡의 모름 키는 해시 키(N2)');
    assert.deepEqual([f.nowUnknown.has(`${K2}|clone`), f.nowUnknown.has(`${Q2}|clone`)], [true, false], '실행 없음(건너뜀만) 잡의 모름 키는 해시 키(N3)');
    assert.deepEqual(f.now.filter((x) => x.product === 'clone').map((x) => [x.vc, x.name]), [[K2, 'SECRET-clone-lone']], '복제 지금 실패 법인은 해시 키(N4)');
    const sec = await SV.backupSectionFor({ from: V0, to: V0 + 3 * DAY, now, settings: R.settingsOf({}), ctx });
    const c1 = sec.corps.find((c) => c.vc === Q1); const c2 = sec.corps.find((c) => c.vc === K2);
    assert.ok(c1 && c2 && !sec.corps.some((c) => c.vc === Q2 || c.vc === Qs), `법인 줄: ${JSON.stringify(sec.corps.map((c) => c.vc.length))}`);
    // 관측 복제 갈래도 해시 키 — 그대로 쌓으면 Q2 의 복제가 Q1(U+FFFD) 법인으로 합쳐져 Q1 범위에 보였다(변이 N1 · S1 재발)
    assert.ok(c2.p.clone.e >= 3 && c2.p.clone.f === c2.p.clone.e && !(c1.p.clone.e > 0), `복제 끝남: Q1 ${c1.p.clone.e} · Q2 ${c2.p.clone.e}/${c2.p.clone.f}`);
    // 대상 목록도 원장 VM id — 원래 id 를 넣으면 같은 VM 이 원래 id · 해시 키 둘로 '대상 2 · 실행 없음 1' 이 된다(변이 N7 · N8)
    assert.deepEqual([c2.p.veeam.t, c2.p.veeam.e, c2.p.veeam.n, c2.p.bareos.t, c2.p.bareos.e, c2.p.bareos.n], [c2.p.veeam.kd, c2.p.veeam.kd, 0, c2.p.bareos.kd, c2.p.bareos.kd, 0],
      `대상 = 끝남(VM 하나 · 날마다) · 실행 없음 0: ${JSON.stringify([c2.p.veeam, c2.p.bareos])}`);
    assert.ok(c2.p.veeam.kd >= 3 && c2.p.bareos.kd >= 3);
    // 범위 판본 — Q1 계정의 지금 실패 목록 · 실패 표에 Q2 것이 없다(변이 N14 — 지금 목록 거르기)
    assert.ok(sec.now.some((x) => x.vc === K2), '전제: 전체 판본의 지금 목록에 Q2 줄');
    const cut1 = L.scopeCutBackup(sec, new Set([Q1]));
    assert.deepEqual([cut1.corps.map((c) => c.vc), (cut1.now || []).filter((x) => x.vc !== Q1).length, JSON.stringify(cut1).includes('SECRET')], [[Q1], 0, false], JSON.stringify(cut1.now));
    const cut2 = L.scopeCutBackup(sec, new Set([K2]));
    assert.ok((cut2.now || []).length > 0 && cut2.now.every((x) => x.vc === K2) && JSON.stringify(cut2).includes('SECRET-clone-lone'), '해시 키 범위에는 자기 지금 실패');
  } finally {
    fs.writeFileSync(VC_FILE, keep);
    for (const jb of cs.listJobs()) cs.deleteJob(jb.id);
  }
});

test('R18 반증 18회차 E1 · O1 — 공급자 VM 묶기는 그 vCenter 머리말로 시작하는 VM 만 · 등록부는 이미 저장된 id(3.86 이 받은 짝 없는 서로게이트 · 예약 머리말)를 고치기 · 가져오기에서 그대로 받는다(새 id 는 거부)', async () => {
  // E1 한 겹 더 — 원장 VM 키에 법인이 없어 다른 법인 id 로 온 VM 이 섞였다(중앙 정제가 먼저 뺀다 · 정제 전 위임 캐시는 여기서)
  const by = L.ownVmsByVc([{ id: 'vc-a:vm-1', vcenterId: 'vc-a' }, { id: 'vc-b:vm-7', vcenterId: 'vc-a' }, { id: 'vc-a', vcenterId: 'vc-a' }, { id: 'vc-ax:vm-1', vcenterId: 'vc-a' },
    { id: 'vc:x:vm-1', vcenterId: 'vc:x' }, { id: 7, vcenterId: 'vc-a' }, null, { id: 'vc-b:vm-7', vcenterId: 'vc-b' }, { id: ':vm-9', vcenterId: '' }]);
  assert.deepEqual([...by].map(([k, v]) => [k, v.map((x) => x.id)]), [['vc-a', ['vc-a:vm-1']], ['vc:x', ['vc:x:vm-1']], ['vc-b', ['vc-b:vm-7']]]);
  const src = fs.readFileSync(new URL('../src/routes/api/veeam.js', import.meta.url), 'utf8');
  assert.match(src.slice(src.indexOf('async function backupObserveData')), /^async function backupObserveData[\s\S]{0,400}const vmsBy = ownVmsByVc\(snap\.vms, \(snap\.vcenters \|\| \[\]\)\.map\(\(v\) => v\?\.id\)\);/, '공급자가 그 함수로 묶는다(스냅샷 vCenter 목록 — 19회차 E1′)');
  // O1 — 3.86 등록부가 받은 id 는 고치기 · 가져오기(덮어쓰기 · 전체 교체)에서 그대로(예전: 고치기 거부 · 덮어쓰기 건너뜀 · 전체 교체가 지웠다)
  const regm = await import('../src/vcenter/registry.js');
  const reg = JSON.parse(fs.readFileSync(VC_FILE, 'utf8'));
  const keep = JSON.stringify(reg);
  const LONE = 'vc-r18o\uD800'; const PFX = '!id-sha256:r18-legacy';
  const ent = (id, name) => ({ id, name, host: 'https://127.0.0.1:66', username: 'u', password: 'p' });
  fs.writeFileSync(VC_FILE, JSON.stringify({ vcenters: [...reg.vcenters, ent(LONE, 'R18 lone'), ent(PFX, 'R18 pfx')] }));
  try {
    for (const id of [LONE, PFX]) {
      const u = regm.updateVcenter(id, { name: `renamed ${id.length}` });
      assert.equal(u.ok, true, `고치기: ${JSON.stringify(u)}`);
    }
    const m = regm.importVcenters([ent(LONE, 'merged'), ent(PFX, 'merged p')], 'merge');
    assert.deepEqual([m.ok, m.updated, m.skipped.length], [true, 2, 0], JSON.stringify(m));
    const cur = JSON.parse(fs.readFileSync(VC_FILE, 'utf8')).vcenters;
    const r = regm.importVcenters([...cur.map((v) => ent(v.id, v.name)), ent('vc-r18o-new\uDC00', 'new lone')], 'replace');
    assert.deepEqual([r.ok, r.skipped.map((x) => x.id)], [true, ['vc-r18o-new\uDC00']], `전체 교체 — 있던 id 는 받고 새 id 는 거부: ${JSON.stringify(r.skipped)}`);
    const ids = JSON.parse(fs.readFileSync(VC_FILE, 'utf8')).vcenters.map((v) => v.id);
    assert.ok(ids.includes(LONE) && ids.includes(PFX));
    for (const bad of ['vc-r18o2\uD800', '!id-sha256:r18-new']) assert.equal(regm.addVcenter(ent(bad, 'bad')).ok, false, `새로 만드는 id 는 거부: ${JSON.stringify(bad)}`);
  } finally { fs.writeFileSync(VC_FILE, keep); }
});

test('R6-3 손상된 데모 원장 — 열 때 옮기고 새로 만든다(재시작 전까지 막히지 않음) · 세대가 바뀌면 대상 목록 · 이미 넣음 기억을 버린다 · 손상이 아닌 실패는 시한 뒤 다시 연다', async () => {
  const t = Date.now(); const lrt = t - 2 * H;
  const cap = () => runCaptures({ from: t - 30 * 60_000, to: t, vcs: [(day, at) => veeamVc('vc-us-east', at, [['vm1', 'Failed', lrt]], { demo: true })] });
  rs.setDataSource('mock');
  try { await cap(); } finally { rs.setDataSource('live'); }   // 같은 날 · 같은 관측을 먼저 넣어 둔다(기억이 남는다)
  const before = pdb.demoLedgerGen();
  assert.ok(pdb.quarantineDemoLedger('시험 준비 — 지금 파일을 닫고 옮긴다'), '시험 전제: 데모 원장 파일이 있다');
  fs.writeFileSync(pdb.demoLedgerFile(), 'not a sqlite database '.repeat(400));
  const dd = await pdb.getDemoLedgerDb();
  assert.ok(dd, '손상본을 옮기고 새 파일로 열었다');
  assert.equal(pdb.demoLedgerGen(), before + 2);
  const dir = path.dirname(pdb.demoLedgerFile());
  const kept = fs.readdirSync(dir).filter((x) => x.startsWith('periodic-demo.db.corrupt.'));
  assert.ok(kept.some((x) => fs.readFileSync(path.join(dir, x), 'utf8').startsWith('not a sqlite')), '손상본은 지우지 않고 옮겨 둔다');
  assert.equal(dd.prepare('SELECT COUNT(*) AS n FROM pr_bk_cursor').get().n, 0, '새 파일은 빈 원장');
  // 데모 모드 관측이 새 파일에 다시 쌓는다 — 같은 관측(같은 끝난 시각) · 같은 대상 목록이어도(기억이 새 파일을 건너뛰지 않게)
  rs.setDataSource('mock');
  try { await cap(); } finally { rs.setDataSource('live'); }
  assert.ok(await cursorOf('veeam', 'vc-us-east', true), '새 데모 원장에 다시 쌓았다');
  assert.equal(await obsOfVm('vc-us-east:vm1', true), 1, '같은 관측을 새 파일에 다시 넣었다(이미 넣음 기억을 버렸다)');
  assert.ok((await conn(true)).prepare("SELECT targets FROM pr_bk_seen WHERE vc = 'vc-us-east' AND day = ? AND targets IS NOT NULL").get(dayIndex(t - 60_000)), '같은 날 대상 목록도 다시 썼다(대상 목록 기억을 버렸다)');   // 날 = 마지막 관측 시각(runCaptures 의 at = t − 1분) — 하루의 첫 1분에는 어제다(2026-12-22 반증: 자정 + 30초에 실패)
  // 손상이 아닌 열기 실패(여기서는 파일 자리에 폴더) — 옮기지 않고, DEMO_RETRY_MS 안에는 다시 열지 않고, 그 뒤에는 다시 연다
  pdb.quarantineDemoLedger('시험 — 닫기');
  const fp = pdb.demoLedgerFile();
  fs.rmSync(fp, { force: true }); fs.mkdirSync(fp);
  assert.equal(await pdb.getDemoLedgerDb(), null, '폴더는 열지 못한다');
  assert.ok(fs.statSync(fp).isDirectory(), '손상이 아니면 옮기지 않는다');
  fs.rmdirSync(fp);
  assert.equal(await pdb.getDemoLedgerDb(), null, '시한 안에는 다시 열지 않는다(매 틱 시도 방지)');
  const realNow = Date.now;
  Date.now = () => realNow() + pdb.DEMO_RETRY_MS + 1_000;
  try { assert.ok(await pdb.getDemoLedgerDb(), '시한 뒤 다시 연다(재시작 전까지 막히지 않는다)'); } finally { Date.now = realNow; }
  // 쓰는 중 손상(손상 오류를 내는 트리거로 흉내) — 그 파일을 옮기고(세대 +1) 다음 관측이 새 파일에 다시 쌓는다(backupStore onDemoWriteError)
  (await pdb.getDemoLedgerDb()).exec("CREATE TRIGGER t_malformed BEFORE INSERT ON pr_bk_obs BEGIN SELECT RAISE(ABORT, 'database disk image is malformed'); END;");
  const g2 = pdb.demoLedgerGen();
  rs.setDataSource('mock');
  try {
    setPeriodicProvider('backup-observe', async () => ({ at: t - 60_000, vcs: [veeamVc('vc-us-east', t - 60_000, [['vm1', 'Failed', lrt]], { demo: true })] }));
    await SV.captureBackups({ now: t });
    assert.equal(pdb.demoLedgerGen(), g2 + 1, '쓰는 중 손상 — 그 파일을 옮겼다');
    await cap();
  } finally { rs.setDataSource('live'); }
  assert.equal(await obsOfVm('vc-us-east:vm1', true), 1, '다음 관측이 새 파일에 다시 쌓았다');
  // 비우는 중 손상 — 옮기는 것이 곧 비우기(정리 단계가 오류로 남지 않는다 · wipeDemoLedger)
  (await pdb.getDemoLedgerDb()).exec("CREATE TRIGGER t_malformed_del BEFORE DELETE ON pr_bk_obs BEGIN SELECT RAISE(ABORT, 'database disk image is malformed'); END;");
  const g3 = pdb.demoLedgerGen();
  assert.equal(typeof await S.wipeDemoLedger(), 'number', '비우기가 오류로 끝나지 않는다');
  assert.equal(pdb.demoLedgerGen(), g3 + 1, '손상된 데모 원장은 옮겨서 비웠다');
  assert.equal(await obsOfVm('vc-us-east:vm1', true), 0, '새 파일은 비어 있다');
  // 손상이 아닌 쓰기 오류는 옮기지 않는다(원장을 버릴 이유가 아니다)
  (await pdb.getDemoLedgerDb()).exec("CREATE TRIGGER t_other BEFORE INSERT ON pr_bk_obs BEGIN SELECT RAISE(ABORT, 'inject'); END;");
  const g4 = pdb.demoLedgerGen();
  rs.setDataSource('mock');
  try { await SV.captureBackups({ now: t }); } finally { rs.setDataSource('live'); }
  assert.equal(pdb.demoLedgerGen(), g4, '손상이 아닌 쓰기 오류 — 옮기지 않는다');
  (await pdb.getDemoLedgerDb()).exec('DROP TRIGGER t_other;');
  // 실제 원장 쓰기의 손상 오류는 데모 원장을 옮기지 않는다(B04 — 실제 원장은 이렇게 다루지 않는다)
  (await conn()).exec("CREATE TRIGGER t_main_bad BEFORE INSERT ON pr_bk_obs BEGIN SELECT RAISE(ABORT, 'database disk image is malformed'); END;");
  const g5 = pdb.demoLedgerGen();
  try {
    setPeriodicProvider('backup-observe', async () => ({ at: t - 60_000, vcs: [veeamVc('vc-r63-real', t - 60_000, [['vm1', 'Failed', lrt]])] }));
    await SV.captureBackups({ now: t });
    assert.equal(pdb.demoLedgerGen(), g5, '실제 원장 손상 오류 — 데모 원장을 옮기지 않는다');
    assert.ok(fs.existsSync(path.join(path.dirname(pdb.demoLedgerFile()), 'periodic.db')), '실제 원장도 옮기지 않는다');
  } finally { (await conn()).exec('DROP TRIGGER t_main_bad;'); }
  // 확정(sealDue) 중 손상 — 옮긴다(B06). 어제 21시 · 오늘 01시 관측(데모 모드) → 확정 지연 뒤 어제를 확정하려다 손상 오류
  {
    const d = dayIndex(t) - 1;
    const c1 = dayStartMs(d) - 3 * H; const c2 = dayStartMs(d) + H;
    rs.setDataSource('mock');
    try {
      for (const n of [c1, c2]) {
        setPeriodicProvider('backup-observe', async () => ({ at: n - 60_000, vcs: [veeamVc('vc-us-east', n - 60_000, [['vm1', 'Failed', n - 2 * H]], { demo: true })] }));
        await SV.captureBackups({ now: n });
      }
    } finally { rs.setDataSource('live'); }
    (await pdb.getDemoLedgerDb()).exec("CREATE TRIGGER t_seal_bad BEFORE INSERT ON pr_bk_day BEGIN SELECT RAISE(ABORT, 'database disk image is malformed'); END;");
    const g6 = pdb.demoLedgerGen();
    const sr = await S.sealDue({ now: c2 + L.SEAL_LAG_MS + H, demo: true });
    assert.equal(sr.ok, false, JSON.stringify(sr));
    assert.equal(pdb.demoLedgerGen(), g6 + 1, '확정 중 손상 — 그 파일을 옮겼다');
  }
  // 비우기의 손상이 아닌 오류는 삼키지 않는다(B08 — 원장을 버릴 이유가 아니다 · 정리 단계가 오류로 남긴다)
  (await pdb.getDemoLedgerDb()).exec("INSERT INTO pr_bk_cursor(product, vc, last_at, first_day, sealed_to, active_at) VALUES ('veeam', 'vc-r63-w', 1, 1, 0, 1);");
  (await pdb.getDemoLedgerDb()).exec("CREATE TRIGGER t_del_other BEFORE DELETE ON pr_bk_cursor BEGIN SELECT RAISE(ABORT, 'inject'); END;");
  const g7 = pdb.demoLedgerGen();
  await assert.rejects(() => S.wipeDemoLedger(), /inject/, '손상이 아닌 오류는 던진다');
  assert.equal(pdb.demoLedgerGen(), g7, '옮기지 않았다');
  (await pdb.getDemoLedgerDb()).exec('DROP TRIGGER t_del_other;');
  // -wal · -shm 도 함께 옮긴다(D05 — 남으면 새 파일에 옛 WAL 이 다시 적용될 수 있다)
  {
    const fp = pdb.demoLedgerFile();
    pdb.quarantineDemoLedger('시험 — 닫기');
    fs.writeFileSync(fp, 'not a sqlite database '.repeat(400));
    fs.writeFileSync(`${fp}-wal`, 'stale wal');
    fs.writeFileSync(`${fp}-shm`, 'stale shm');
    const dir = path.dirname(fp);
    const before = new Set(fs.readdirSync(dir));
    //   (열기 실패 경로에서는 SQLite 가 연결을 닫으며 남은 -wal · -shm 을 스스로 지운다 — 옮기기는 닫지 못했거나 프로세스가 죽어 남은 경우를 위한 것이라 직접 부른다)
    const dst = pdb.quarantineDemoLedger('시험 — 남은 WAL');
    assert.ok(dst, '옮겼다');
    const moved = fs.readdirSync(dir).filter((x) => !before.has(x) && x.startsWith('periodic-demo.db.corrupt.'));
    assert.deepEqual(moved.sort(), [path.basename(dst), `${path.basename(dst)}-shm`, `${path.basename(dst)}-wal`].sort(), '옛 -wal · -shm 도 같은 이름으로 옮겼다');
    assert.ok(!fs.existsSync(`${fp}-wal`) && !fs.existsSync(`${fp}-shm`), '옛 WAL 이 새 파일 옆에 남지 않는다');
    assert.ok(await pdb.getDemoLedgerDb(), '새로 연다');
  }
  // 시계가 뒤로 가면 열기 실패 시한을 기다리지 않는다(공용 판정 inRetryWindow — 그 차만큼 굳지 않게)
  {
    const fp = pdb.demoLedgerFile();
    pdb.quarantineDemoLedger('시험 — 닫기');
    fs.mkdirSync(fp);
    assert.equal(await pdb.getDemoLedgerDb(), null);
    fs.rmdirSync(fp);
    assert.equal(await pdb.getDemoLedgerDb(), null, '시한 안');
    const rn = Date.now;
    Date.now = () => rn() - H;
    try { assert.ok(await pdb.getDemoLedgerDb(), '시계가 한 시간 뒤로 — 곧바로 다시 연다'); } finally { Date.now = rn; }
  }
  // 손상 판정 — 오류 코드(SQLITE_CORRUPT 11 · NOTADB 26 · 확장 코드 포함)와 글 둘 다 · 다른 오류는 아니다
  assert.deepEqual([{ errcode: 11 }, { errcode: 26 }, { errcode: 11 | (1 << 8) }, { errcode: 0, message: 'file is not a database' }, new Error('SQLITE_CORRUPT: x'), { errcode: 19, message: 'inject' }, { errcode: 5 }, null]
    .map((e) => pdb.isSqliteCorruptError(e)), [true, true, true, true, true, false, false, false]);
});

test('R6-1 엣지 보고 정제 — 모의 실행 표지를 통과시킨다(새 엣지 필드는 중앙 정제 화이트리스트에도) · 표지는 참일 때만', async () => {
  const { sanitizeReport } = await import('../src/vmclone/dispatch.js');
  const at = Date.now() - H;
  const r = sanitizeReport({ jobs: [{ id: 'e1', lastRun: { at, ok: true, detail: 'mock 복제 완료 — e', demo: true }, history: [{ at, kind: 'backup', ok: true, detail: 'mock 복제 완료 — e', demo: true }, { at: at - DAY, kind: 'backup', ok: true, detail: 'ok', demo: 'yes' }] },
    { id: 'e2', lastRun: { at, ok: true, detail: 'ok', demo: 'yes' }, history: [] }] });
  const j = r.jobs[0];
  assert.equal(j.lastRun.demo, true);
  assert.equal(r.jobs[1].lastRun.demo, undefined, 'lastRun 도 참(true)만');
  assert.deepEqual(j.history.map((h) => h.demo), [true, undefined], '참(true)만 — 문자열 표지는 버린다');
});

test('변이 보강 — 가르기는 관측 · 정리 전에 한다 · 넣고 커밋한 뒤 지운다(넣기 실패면 실제 원장 그대로) · 데모 출처가 없으면 데모 파일을 만들지 않는다', async () => {
  const c = await conn();
  const reset = () => { c.prepare("DELETE FROM pr_bk_meta WHERE k = 'legacy-demo-split'").run(); SV._resetBackupServiceForTest(); };
  // ① 관측이 먼저 가른다(업그레이드 뒤 첫 관측)
  reset(); putLegacy(c, 'veeam', 'vc-us-west-c6', D + 60);
  setPeriodicProvider('backup-observe', async () => ({ at: Date.now(), vcs: [] }));
  assert.equal((await SV.captureBackups({ now: Date.now() })).action, 'ok');
  assert.deepEqual(await series('vc-us-west-c6'), [0, 0, 0, 0, 0], '관측 전에 옛 데모 기록을 옮겼다');
  // ② live 정리도 먼저 가른다(옛 데모 기록까지 지운다)
  reset(); putLegacy(c, 'veeam', 'vc-us-west-c7', D + 61);
  assert.equal(typeof (await SV.purgeDemoLedger()), 'number');
  assert.deepEqual([await series('vc-us-west-c7'), await series('vc-us-west-c7', true)], [[0, 0, 0, 0, 0], [0, 0, 0, 0, 0]], '옮긴 뒤 비웠다');
  // ③ 데모 원장 넣기가 실패하면 실제 원장에서 지우지 않는다(넣고 커밋 → 지움 순서)
  reset(); putLegacy(c, 'veeam', 'vc-us-west-c8', D + 62);
  const dd = await conn(true);
  dd.exec("CREATE TRIGGER t_inject BEFORE INSERT ON pr_bk_obs BEGIN SELECT RAISE(ABORT, 'inject'); END;");
  try {
    const r = await SV.ensureLegacySplit();
    assert.equal(r.ok, false, JSON.stringify(r));
    assert.deepEqual(await series('vc-us-west-c8'), [1, 1, 1, 1, 1], '넣기 실패 — 실제 원장 줄을 잃지 않는다');
    assert.equal(await splitMeta(), undefined);
  } finally { dd.exec('DROP TRIGGER t_inject'); }
  const again = await SV.ensureLegacySplit();
  assert.equal(again.ok, false, '실패 뒤 시한 안에는 다시 하지 않는다(매 관측 · 회차마다 표를 다시 훑지 않게)');
  assert.deepEqual(await series('vc-us-west-c8'), [1, 1, 1, 1, 1]);
  SV._resetBackupServiceForTest();
  assert.equal((await SV.ensureLegacySplit()).ok, true);
  assert.deepEqual([await series('vc-us-west-c8'), await series('vc-us-west-c8', true)], [[0, 0, 0, 0, 0], [1, 1, 1, 1, 1]], '다시 하면 옮긴다');
  // ③-2 데모 원장을 못 열어 가르지 못한 실패(!r.ok)도 시각을 적는다 — 시한 안에는 다시 훑지 않고 · 시계가 뒤로 가면 곧바로 다시(S13 · 공용 판정)
  reset(); putLegacy(c, 'veeam', 'vc-us-west-c5', D + 63);
  {
    const fp = pdb.demoLedgerFile();
    pdb.quarantineDemoLedger('시험 — 닫기');
    fs.mkdirSync(fp);
    try {
      const a1 = await SV.ensureLegacySplit({ now: 111 });
      assert.ok(a1.ok === false && !a1.postponed && /demo-db-unavailable/.test(a1.reason), JSON.stringify(a1));
      assert.equal((await SV.ensureLegacySplit({ now: 222 })).at, 111, '시한 안 — 같은 결과(다시 훑지 않는다)');
      const rn = Date.now;
      Date.now = () => rn() - H;
      try { assert.equal((await SV.ensureLegacySplit({ now: 333 })).at, 333, '시계가 뒤로 — 곧바로 다시'); } finally { Date.now = rn; }
    } finally { fs.rmdirSync(fp); }
    SV._resetBackupServiceForTest();
    assert.equal((await SV.ensureLegacySplit()).ok, true, '열 수 있게 되면 가른다');
    assert.deepEqual(await series('vc-us-west-c5'), [0, 0, 0, 0, 0]);
  }
  // ④ 데모 원장 파일이 없을 때 — live 정리 틱 · 데모 모드의 실제 출처뿐인 관측은 파일을 만들지 않는다
  pdb.quarantineDemoLedger('시험 — 파일 없는 상태 만들기');
  for (const x of fs.readdirSync(path.dirname(pdb.demoLedgerFile()))) if (x.startsWith('periodic-demo.db.corrupt.')) fs.rmSync(path.join(path.dirname(pdb.demoLedgerFile()), x));
  assert.equal(fs.existsSync(pdb.demoLedgerFile()), false, '시험 전제');
  await S.pruneBackup(400, Date.now());
  assert.equal(fs.existsSync(pdb.demoLedgerFile()), false, '정리 틱이 데모 파일을 만들지 않는다');
  rs.setDataSource('mock');
  try {
    const cs = await import('../src/vmclone/store.js');
    for (const jb of cs.listJobs()) cs.deleteJob?.(jb.id);   // 복제 잡(데모 잡 · 모의 실행)이 데모 출처를 만들지 않게
    setPeriodicProvider('backup-observe', async () => ({ at: Date.now(), vcs: [veeamVc('vc-real-only', Date.now() - 60_000, [['vm1', 'Success', Date.now() - H]])] }));
    assert.equal((await SV.captureBackups({ now: Date.now() })).action, 'ok');
    assert.equal(fs.existsSync(pdb.demoLedgerFile()), false, '데모 모드라도 데모 출처가 없으면 데모 파일을 만들지 않는다');
  } finally { rs.setDataSource('live'); }
});

test('D 옛 기록 가르기 — vCenter 등록부를 못 읽으면 미룬다(실제 vCenter 를 데모로 옮기지 않는다) · 정리는 그대로 데모 원장만', async () => {
  // ⚠ 마지막 시험 — 등록부를 손상시킨다(registry.js 의 손상 표지는 관리자 저장 전까지 남는다)
  const c = await conn();
  c.prepare("DELETE FROM pr_bk_meta WHERE k = 'legacy-demo-split'").run();
  putLegacy(c, 'veeam', 'vc-mx-north', D + 70);
  fs.writeFileSync(VC_FILE, '{"vcenters": [');
  SV._resetBackupServiceForTest();
  const r = await SV.ensureLegacySplit();
  assert.equal(r.postponed, true, JSON.stringify(r));
  assert.deepEqual(await series('vc-mx-north'), [1, 1, 1, 1, 1], '옮기지 않았다');
  assert.equal(await splitMeta(), undefined, '표지를 적지 않는다 — 다음에 다시 한다');
  const n = await SV.purgeDemoLedger();
  assert.equal(typeof n, 'number', `미뤄도 데모 원장 정리는 한다: ${JSON.stringify(n)}`);
  assert.deepEqual(await series('vc-mx-north'), [1, 1, 1, 1, 1], '정리는 실제 원장을 건드리지 않는다');
  // 반증 6회차 R6-3 — 미룬 채 만든 live 회차는 3절에 그 사실을 싣는다(메일 · HTML · 화면이 같은 글)
  const sec = await SV.backupSectionFor({ from: dayStartMs(D + 70), to: dayStartMs(D + 71), now: dayStartMs(D + 72), settings: R.settingsOf({}) });
  assert.match(sec.legacy || '', /^vCenter 등록부를 읽지 못해 .*가르지 못했습니다.*섞여 있을 수 있습니다/, JSON.stringify(sec.legacy));
  // 데모 모드 회차는 데모 원장만 읽는다 — '실제 원장에 섞였을 수 있다' 는 그 회차에 맞지 않는 글이라 싣지 않는다
  rs.setDataSource('mock');
  try { assert.equal((await SV.backupSectionFor({ from: dayStartMs(D + 70), to: dayStartMs(D + 71), now: dayStartMs(D + 72), settings: R.settingsOf({}) })).legacy, undefined, '데모 모드 회차에는 주의 없음'); } finally { rs.setDataSource('live'); }
  assert.match(RD.backupLine(sec), /주의 — .*섞여 있을 수 있습니다/);
  assert.match(RD.renderReportHtml({ id: 'z', kind: 'daily', items: [], corps: [], counts: {}, overall: 'ok', backup: sec }, {}), /<div class="note">주의 — [^<]*섞여 있을 수 있습니다[^<]*<\/div>/, 'HTML 3절에도');
  // 등록부를 고치고 관리자가 저장하면 다음 호출이 가른다(미룸을 끝남으로 적지 않았다 — 변이 S14)
  fs.writeFileSync(VC_FILE, JSON.stringify({ vcenters: [] }));
  const reg = await import('../src/vcenter/registry.js');
  reg.addVcenter({ id: 'vc-after', name: 'after', host: 'https://127.0.0.1:3', username: 'u', password: 'p' });
  assert.equal(reg.registryLoadError(), null, '시험 전제: 관리자 저장으로 등록부 오류가 풀렸다');
  const r2 = await SV.ensureLegacySplit();
  assert.equal(r2.ok, true, JSON.stringify(r2));
  assert.deepEqual(await series('vc-mx-north'), [0, 0, 0, 0, 0], '등록부를 다시 읽게 되면 옮긴다');
  assert.ok(await splitMeta());
});

test('R19 반증 19회차 P1 — 업그레이드 뒤 첫 관측의 옛 흔적 판정은 (백업, 법인, 날)마다 옛 대상 목록을 한 번만 읽는다(VM 수의 제곱 금지 — 섞인 날 짧은 회로 · 기록 안 memo) · P3 규칙 ① 은 같은 법인의 옛 줄만', async () => {
  const d = await conn();
  const day = D + 2; const E = dayStartMs(day) + 4 * H; const N = 3_000;
  const putOldSeen = (vc, targets) => d.prepare('INSERT OR REPLACE INTO pr_bk_seen(product, vc, day, first_at, last_at, max_gap, n_fresh, targets) VALUES (?, ?, ?, ?, ?, ?, 1, ?)')
    .run('bareos', vc, day, E - H, E - H, H, JSON.stringify(targets));   // tkv 비움 — 옛 판(3.86)이 쓴 대상 목록
  const obsOf = (vc, withOld) => Array.from({ length: N }, (_, i) => ({ product: 'bareos', vm: `${vc}:vm-${i}`, ...(withOld ? { old: `${vc}:old-${i}` } : {}), endedAt: E + i, vc, state: 'ok', runId: `${vc}-${i}` }));
  const timed = async (obs) => { const t = performance.now(); const r = await S.recordCapture({ obs, seen: [], now: E + 2 * H }); return [performance.now() - t, r]; };
  await timed(obsOf('r19-warm', false).slice(0, 200));   // 문장 준비 · 원장 열기
  const [tBase, rBase] = await timed(obsOf('r19-base', false));
  // A — 옛 대상 목록에 옛 키가 있다(섞인 날 — 첫 줄에서 정하고 나머지는 다시 보지 않는다)
  putOldSeen('r19-mix', Array.from({ length: N }, (_, i) => `r19-mix:old-${i}`));
  const [tMix, rMix] = await timed(obsOf('r19-mix', true));
  // B — 옛 대상 목록에 옛 키가 없다(섞이지 않음 — 목록을 한 번만 읽어 둔다)
  putOldSeen('r19-clean', Array.from({ length: N }, (_, i) => `r19-clean:zz-${i}`));
  const [tClean, rClean] = await timed(obsOf('r19-clean', true));
  assert.deepEqual([rBase.inserted, rMix.inserted, rClean.inserted], [N, N, N]);
  assert.deepEqual([rMix.legacy, rClean.legacy ?? null], [{ skipped: 0, mixedDays: 1 }, null], '섞인 날 하나 · 섞이지 않은 날은 표시 없음');
  assert.equal(d.prepare('SELECT lossy FROM pr_bk_seen WHERE product = ? AND vc = ? AND day = ?').get('bareos', 'r19-mix', day).lossy, 1);
  assert.equal(d.prepare('SELECT lossy FROM pr_bk_seen WHERE product = ? AND vc = ? AND day = ?').get('bareos', 'r19-clean', day).lossy, 0);
  // 고치기 전: VM 3,000 에서 목록 JSON(3,000개)을 관측마다 다시 파싱 — 옛 흔적이 없는 관측보다 수십 배(에이전트 실측 VM 2,500: 2,143 대 97ms)
  const cap = Math.max(8 * tBase, 400);
  assert.ok(tMix < cap && tClean < cap, `옛 흔적 판정이 VM 수의 제곱으로 늘었다: 보통 ${tBase.toFixed(0)}ms · 섞임 ${tMix.toFixed(0)}ms · 안 섞임 ${tClean.toFixed(0)}ms (상한 ${cap.toFixed(0)}ms)`);
  // P3 — 규칙 ① 은 같은 법인(vc)의 옛 줄만 본다: 판 사이에 법인 키도 바뀐 법인(DEL 이 든 vCenter id — 3.86 은 공백으로 바꿨다)은 새 법인이라 그 실행을 넣는다(대가 ① — 따로 보인다)
  d.prepare('INSERT INTO pr_bk_obs(product, vm, ended_at, vc, day, state, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run('bareos', 'r19p3 a:vm', E, 'r19p3 a', day, 'fail', E + H);
  const other = await S.recordCapture({ obs: [{ product: 'bareos', vm: 'r19p3\u007fa:vm', old: 'r19p3 a:vm', endedAt: E, vc: 'r19p3\u007fa', state: 'fail', runId: 'p3' }], seen: [], now: E + 2 * H });
  assert.deepEqual([other.inserted, other.legacy ?? null], [1, null], '다른 법인 키의 옛 줄은 같은 실행이 아니다');
  const same = await S.recordCapture({ obs: [{ product: 'bareos', vm: 'r19p3 a:vm-new', old: 'r19p3 a:vm', endedAt: E, vc: 'r19p3 a', state: 'fail', runId: 'p3' }], seen: [], now: E + 2 * H });
  assert.deepEqual([same.inserted, same.legacy?.skipped], [0, 1], '같은 법인의 옛 줄은 이미 센 실행');
  // memo 는 기록 한 번 안에서만 — 다음 기록 전에 대상 목록이 새 키(tkv = 1)로 바뀌면 옛 목록을 보지 않는다(기록 사이에 낡은 memo 를 쓰면 거짓 섞인 날)
  putOldSeen('r19-memo', ['r19-memo:old-B']);
  const m1 = await S.recordCapture({ obs: [{ product: 'bareos', vm: 'r19-memo:vm-A', old: 'r19-memo:old-A', endedAt: E, vc: 'r19-memo', state: 'ok', runId: 'mA' }], seen: [], now: E + 2 * H });
  d.prepare('UPDATE pr_bk_seen SET targets = ?, tkv = 1 WHERE product = ? AND vc = ? AND day = ?').run(JSON.stringify(['r19-memo:vm-A', 'r19-memo:vm-B']), 'bareos', 'r19-memo', day);
  const m2 = await S.recordCapture({ obs: [{ product: 'bareos', vm: 'r19-memo:vm-B', old: 'r19-memo:old-B', endedAt: E + 1, vc: 'r19-memo', state: 'ok', runId: 'mB' }], seen: [], now: E + 2 * H });
  assert.deepEqual([m1.inserted, m1.legacy ?? null, m2.inserted, m2.legacy ?? null], [1, null, 1, null], '새 키 대상 목록이 된 날은 섞인 날이 아니다');
  assert.equal(d.prepare('SELECT lossy FROM pr_bk_seen WHERE product = ? AND vc = ? AND day = ?').get('bareos', 'r19-memo', day).lossy, 0);
});

test("R19 반증 19회차 E1′ — 콜론으로 늘린 vCenter id 짝('corp' · 'corp:dr')은 최장 프리픽스로 가른다(공용 코어 util/vcNamespace.js — 중앙 정제 · 공급자 묶기 · 게스트 디스크가 같은 판정) · P6 업그레이드가 그날 실행 전이면 Bareos 업그레이드 날은 알았음", async () => {
  const NS = await import('../src/util/vcNamespace.js');
  assert.equal(NS.vmOwnerByPrefix('corp:dr:vm-7', ['corp', 'corp:dr']), 'corp:dr');
  assert.deepEqual(NS.namespaceShadows('corp', ['corp', 'corp:dr', 'corpx', 'corp:', 'co']), ['corp:dr', 'corp:']);
  assert.deepEqual(['corp:vm-1', 'corp:dr:vm-7', 'corp:drx:vm-2', 'corpx:vm-1', 'corp', ''].map((id) => NS.inVcNamespace(id, 'corp', ['corp:dr'])), [true, false, true, false, false, false]);
  assert.deepEqual([NS.inVcNamespace('x:vm', '', []), NS.inVcNamespace(':vm-9', '', []), NS.inVcNamespace(':vm-9', null, [])], [false, false, false], '빈 vCenter id 는 아무것도 갖지 않는다(\':\' 로 시작하는 id 도)');
  // 공급자 묶기 — 스냅샷 vCenter 목록(그 vCenter 에 VM 이 아직 없어도)과 VM 의 vcenterId 로 더 긴 id 를 안다
  const vms = [{ id: 'corp:vm-1', vcenterId: 'corp' }, { id: 'corp:dr:vm-7', vcenterId: 'corp', name: 'DR-SECRET' }, { id: 'corp:drx:vm-2', vcenterId: 'corp' }];
  const pick = (by) => [...by].map(([k, v]) => [k, v.map((x) => x.id)]);
  assert.deepEqual(pick(L.ownVmsByVc(vms, ['corp', 'corp:dr'])), [['corp', ['corp:vm-1', 'corp:drx:vm-2']]], 'corp:dr 의 VM id 는 corp 로 묶지 않는다(corp:dr 에 VM 이 없어도)');
  assert.deepEqual(pick(L.ownVmsByVc([...vms, { id: 'corp:dr:vm-7', vcenterId: 'corp:dr' }])), [['corp', ['corp:vm-1', 'corp:drx:vm-2']], ['corp:dr', ['corp:dr:vm-7']]], 'VM 의 vcenterId 로도 안다');
  const GD = await import('../src/guestdisk/analyze.js');
  assert.equal(GD.vmOwnerByPrefix, NS.vmOwnerByPrefix, '게스트 디스크는 같은 코어를 내보낸다');
  assert.deepEqual(GD.splitVmsByOwner([{ vmId: 'corp:vm-1' }, { vmId: 'corp:dr:vm-7' }], 'corp', ['corp', 'corp:dr']).foreign, 1);
  const CE = await import('../src/routes/central.js');
  const dropped = { notObject: 0, otherVcenter: 0, badId: 0, coerced: 0 };
  const kept = CE.sanitizeInventoryList([{ id: 'corp:vm-1' }, { id: 'corp:dr:vm-7' }, { id: 'corp:drx:vm-2' }], 'corp', 10, dropped, { ownIds: true, shadows: ['corp:dr'] });
  assert.deepEqual([kept.map((x) => x.id), dropped.otherVcenter], [['corp:vm-1', 'corp:drx:vm-2'], 1]);
  for (const [f, re] of [['../src/routes/central.js', /const own = \{ ownIds: true, shadows: namespaceShadows\(vcId, vcCollectModes\(\)\?\.keys\(\) \|\| \[\]\) \};/]]) {
    assert.match(fs.readFileSync(new URL(f, import.meta.url), 'utf8'), re, '인벤토리 수신이 등록부의 더 긴 id 를 넘긴다');
  }
  // P6 — 옛 판이 업그레이드 날 Bareos 실행 전에만 보았다(옛 대상 목록만 · 옛 실행 줄 없음) → 그날 대상 목록은 곧 새 키로 바뀌므로 섞인 날이 아니다(넘치게 확인 불가로 두지 않는다)
  const LI = await import('../src/util/ledgerId.js');
  const EARLY = `vc-r19e-${'e'.repeat(117)}`;
  const reg = JSON.parse(fs.readFileSync(VC_FILE, 'utf8'));
  const keep = JSON.stringify(reg);
  fs.writeFileSync(VC_FILE, JSON.stringify({ vcenters: [...reg.vcenters, { id: EARLY, name: 'R19 early', host: 'https://127.0.0.1:67', username: 'u', password: 'p' }] }));
  const Q0 = T0 + DAY; const U = dayIndex(Q0) + 5;
  const corp = (key) => (day, at) => ({ id: EARLY,
    bareos: { mapped: true, state: 'ok', resultsKnown: true, at, jobs: [{ vmId: key(`${EARLY}:vm-2001`), vmName: 'vm-2001', createdAt: T0 - 9 * DAY, lastOkAt: T0 - 2 * DAY,
      runs: [0, 1, 2, 3, 4].map((k) => day - k).map((x) => ({ jobid: `r19e-${x}`, endedAt: dayStartMs(x) + 4 * H, status: 'f' })).filter((r) => r.endedAt <= at) }] } });
  try {
    await runCaptures({ from: Q0 + 30 * 60_000, to: dayStartMs(U) + 30 * 60_000, step: 2 * H, vcs: [corp(LI.legacyLedgerKey)] });
    const db = await conn();
    db.prepare('UPDATE pr_bk_obs SET kv = NULL WHERE vc = ?').run(EARLY);
    db.prepare('UPDATE pr_bk_seen SET tkv = NULL WHERE vc = ?').run(EARLY);
    assert.ok(JSON.parse(db.prepare('SELECT targets FROM pr_bk_seen WHERE product = ? AND vc = ? AND day = ?').get('bareos', EARLY, U).targets).includes(LI.legacyLedgerKey(`${EARLY}:vm-2001`)), '옛 판이 업그레이드 날 대상 목록(옛 키)을 썼다');
    SV._resetBackupServiceForTest(); S._resetBackupStoreForTest();
    await runCaptures({ from: dayStartMs(U) + H, to: dayStartMs(U + 2) + 6 * H, step: 2 * H, vcs: [corp((x) => x)] });
    const row = db.prepare('SELECT status, targets, ended, ok, fail FROM pr_bk_day WHERE vc = ? AND product = ? AND day = ?').get(EARLY, 'bareos', U);
    assert.deepEqual(row && [row.status, row.targets, row.ended, row.ok, row.fail], ['known', 1, 1, 0, 1], `업그레이드 날(그날 실행 전 업그레이드)은 알았음: ${JSON.stringify(row)}`);
  } finally {
    fs.writeFileSync(VC_FILE, keep);
  }
});

test('R20 · R21 반증 20 · 21회차 — 옛 키 하나를 VM 여럿이 나눠 쓰는 법인(3.86 이 VM id 를 128자에서 자름)의 이력이 길어도 새 실행마다 그 키의 줄을 훑지 않는다(23회차부터 옛 키마다 52시간 범위 · 없던 키 기억) · 실행 계획 · 3.86 원장 첫 열기는 옛 줄을 읽거나 쓰지 않는다(색인 없음 · WAL 작음 · 부분 손상에도 열림) · memo 키(법인 · 날) · 조각 사이 memo', async () => {
  const d = await conn();
  const lossyOf = (vc, day) => d.prepare('SELECT lossy FROM pr_bk_seen WHERE product = ? AND vc = ? AND day = ?').get('bareos', vc, day)?.lossy ?? null;
  // ① 실행 계획 — 옛 줄 조회는 3.86 부터 있는 색인만 쓴다(같은 실행 = 기본 키 같음 셋 · 그날 옛 키 묶음 = (백업, 법인, 날) 색인으로 그날 그 법인 줄만)
  const explain = (sql) => d.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...sql.match(/\?/g).map(() => 'x')).map((r) => r.detail).join(' | ');
  assert.match(explain(S.LEGACY_LOOKUP_SQL.oldRowOfKey), /USING INDEX sqlite_autoindex_pr_bk_obs_1 \(product=\? AND vm=\? AND ended_at>\? AND ended_at<\?\)/);
  assert.match(explain(S.LEGACY_LOOKUP_SQL.obsAt), /\(product=\? AND vm=\? AND ended_at=\?\)/);
  assert.match(S.LEGACY_LOOKUP_SQL.oldRowOfKey, /INDEXED BY sqlite_autoindex_pr_bk_obs_1 /, '기본 키 자동 색인만 강제한다 — 지울 수 없고(22회차 P22-1 — 지울 수 있는 색인 강제) 낡은 통계에도 계획이 같다(23회차 P23-1)');
  assert.equal(S.LEGACY_LOOKUP_SQL.oldKeysOnDay, undefined, '그날 그 법인 줄을 읽는 묶음 조회는 계획기 · 통계에 기댄다(23회차 P23-1)');
  assert.equal(S.LEGACY_LOOKUP_SQL.oldOnDay, undefined, 'VM 키마다 조회하지 않는다(공유 옛 키에서 그 키의 줄 전체 — 20회차 P20-1)');
  for (const db of [d, await conn(true)]) {
    const idx = db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'pr_bk_obs' ORDER BY name").all().map((r) => r.name);
    assert.deepEqual(idx, ['pr_bk_obs_day', 'pr_bk_obs_pvd', 'sqlite_autoindex_pr_bk_obs_1'], '업그레이드 판정을 위해 색인을 더하지 않는다(21회차 P21-1 · P21-2)');
  }
  // ② 3.86 이 만든 원장(kv · tkv 칸 없음 · 옛 줄 20,000)을 처음 연다 — 열기는 스키마만 고치고 옛 줄을 읽거나 쓰지 않는다(반증 21회차):
  //    옛 줄로 색인을 만들면 빈 자리가 '색인 × 2 + 정렬 임시' 만큼 들고, 모자라거나 표 쪽 하나가 손상되면 periodic.db 전체(회차 포함)가 열리지 않았다.
  const { DatabaseSync } = await import('node:sqlite');
  const { execFileSync } = await import('node:child_process');
  const dbMod = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../src/periodic/db.js');
  const make386 = () => {
    const dir = fs.mkdtempSync(path.join(path.dirname(CFG), 'r21old-'));
    const od = openRawDb(path.join(dir, 'periodic.db'));
    od.exec(`CREATE TABLE pr_bk_obs (product TEXT NOT NULL, vm TEXT NOT NULL, ended_at INTEGER NOT NULL, vc TEXT NOT NULL, day INTEGER NOT NULL, state TEXT NOT NULL,
        started_at INTEGER, name TEXT, reason TEXT, reason_pub TEXT, run_id TEXT, seen_at INTEGER NOT NULL, PRIMARY KEY (product, vm, ended_at));
      CREATE INDEX pr_bk_obs_day ON pr_bk_obs(day); CREATE INDEX pr_bk_obs_pvd ON pr_bk_obs(product, vc, day);
      CREATE TABLE pr_bk_seen (product TEXT NOT NULL, vc TEXT NOT NULL, day INTEGER NOT NULL, first_at INTEGER, last_at INTEGER, max_gap INTEGER NOT NULL DEFAULT 0, lossy INTEGER NOT NULL DEFAULT 0,
        n_fresh INTEGER NOT NULL DEFAULT 0, n_stale INTEGER NOT NULL DEFAULT 0, targets TEXT, PRIMARY KEY (product, vc, day));`);
    const ins = od.prepare('INSERT INTO pr_bk_obs(product, vm, ended_at, vc, day, state, name, run_id, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
    od.exec('BEGIN IMMEDIATE');
    for (let i = 0; i < 20_000; i++) { const vc = `corp-${i % 7}-${'c'.repeat(40)}`; ins.run(i % 2 ? 'veeam' : 'bareos', `${vc}:vm-${'v'.repeat(30)}-${i}`, i, vc, 5 + (i % 30), 'ok', `vm-${i}`, `run-${i}`, 1); }
    od.exec('COMMIT');
    od.close();
    return dir;
  };
  const probe = (dir) => JSON.parse(execFileSync(process.execPath, ['--experimental-sqlite', '--no-warnings', '-e',
    `import(${JSON.stringify(dbMod)}).then(async (m) => { const fs = await import('node:fs'); const db = await m.getPeriodicDb(); if (!db) { console.log(JSON.stringify({ err: m.periodicDbError() })); process.exit(0); }
      const idx = db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'pr_bk_obs' ORDER BY name").all().map((r) => r.name);
      let wal = 0; try { wal = fs.statSync(m.periodicDbFile() + '-wal').size; } catch {}
      console.log(JSON.stringify({ idx, wal, runs: db.prepare('SELECT COUNT(*) AS n FROM pr_runs').get().n, tkv: db.prepare('PRAGMA table_info(pr_bk_seen)').all().some((c) => c.name === 'tkv') })); process.exit(0); })`],
  { env: { ...process.env, CONFIG_DIR: dir }, encoding: 'utf8' }).trim().split('\n').pop());
  const fresh = make386();
  const g1 = probe(fresh);
  assert.deepEqual([g1.err, g1.idx, g1.runs, g1.tkv], [undefined, ['pr_bk_obs_day', 'pr_bk_obs_pvd', 'sqlite_autoindex_pr_bk_obs_1'], 0, true], JSON.stringify(g1));
  assert.ok(g1.wal < 256 * 1024, `첫 열기가 옛 줄 크기만큼 썼다(WAL ${g1.wal} 바이트) — 열기 경로에 옛 줄 전부를 읽거나 쓰는 일을 두지 말 것`);
  // 부분 손상 — pr_bk_obs 잎 쪽 하나를 망가뜨려도 periodic.db(회차 표)는 열린다(손상은 그 쪽을 읽는 3절 조회에만 걸린다 — 3.86 과 같다)
  const broken = make386();
  { const f = path.join(broken, 'periodic.db'); const rd = new DatabaseSync(f, { readOnly: true });
    const ps = rd.prepare('PRAGMA page_size').get().page_size;
    const leaves = rd.prepare("SELECT pageno FROM dbstat WHERE name = 'pr_bk_obs' AND pagetype = 'leaf' ORDER BY pageno").all().map((r) => r.pageno);
    rd.close();
    const fd = fs.openSync(f, 'r+'); fs.writeSync(fd, Buffer.alloc(ps, 0xA5), 0, ps, (leaves[Math.floor(leaves.length / 2)] - 1) * ps); fs.closeSync(fd); }
  const g2 = probe(broken);
  assert.deepEqual([g2.err, g2.runs], [undefined, 0], `표 쪽 하나가 손상된 원장도 열린다: ${JSON.stringify(g2)}`);
  for (const dir of [fresh, broken]) try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ }

  // ③ 옛 키 하나를 VM N 이 나눠 쓰고 그 키의 옛 줄이 이력 HIST 일 — 다음 날 새 실행 N 건(규칙 ① · ② 모두 그 키로 찾는다)
  const day = D + 7; const N = 2_000; const HIST = 5;
  const SHARED = `r20-shared:${'v'.repeat(20)}`;   // 3.86 이 자른 옛 키 흉내(VM 전부가 같은 키)
  const insOld = d.prepare('INSERT INTO pr_bk_obs(product, vm, ended_at, vc, day, state, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)');   // kv 비움 — 옛 판(3.86) 줄
  d.exec('BEGIN');
  for (let h = 1; h <= HIST; h++) for (let i = 0; i < N; i++) insOld.run('bareos', SHARED, dayStartMs(day - h) + 2 * H + i, 'r20-shared', day - h, 'ok', dayStartMs(day - h) + 3 * H);
  d.exec('COMMIT');
  const runs = (vc, old, at) => Array.from({ length: N }, (_, i) => ({ product: 'bareos', vm: `${vc}:vm-${i}`, old, endedAt: at + i, vc, state: 'ok', runId: `${vc}-${i}` }));
  const timed = async (obs, now) => { const t = performance.now(); const r = await S.recordCapture({ obs, seen: [], now }); return [performance.now() - t, r]; };
  await timed(runs('r20-warm', 'r20-warm:old', dayStartMs(day) + 2 * H).slice(0, 200), dayStartMs(day) + 5 * H);
  const [tBase, rBase] = await timed(runs('r20-sbase', 'r20-sbase:old', dayStartMs(day) + 2 * H), dayStartMs(day) + 5 * H);   // 같은 경로 · 옛 줄 이력 없음
  const [tShared, rShared] = await timed(runs('r20-shared', SHARED, dayStartMs(day) + 2 * H), dayStartMs(day) + 5 * H);
  assert.deepEqual([rBase.inserted, rShared.inserted, rShared.legacy ?? null], [N, N, null], '옛 줄이 없는 날 — 넣고 섞인 날이 아니다');
  // 고치기 전(19회차 판): 새 실행마다 그 키의 줄 N × HIST 를 훑었다(관측 수 × 이력 — 반증 실측 VM 5,850 · 이력 7일 69.6초)
  const cap = Math.max(8 * tBase, 400);
  assert.ok(tShared < cap, `공유 옛 키 이력을 새 실행마다 훑었다: 보통 ${tBase.toFixed(0)}ms · 공유 키 ${tShared.toFixed(0)}ms (상한 ${cap.toFixed(0)}ms)`);
  // 그날 그 키의 옛 줄이 있으면 섞인 날이다(색인이 같은 판정을 한다)
  insOld.run('bareos', SHARED, dayStartMs(day + 1) + 2 * H, 'r20-shared', day + 1, 'ok', dayStartMs(day + 1) + 3 * H);
  const mixedNext = await S.recordCapture({ obs: [{ product: 'bareos', vm: 'r20-shared:vm-0', old: SHARED, endedAt: dayStartMs(day + 1) + 2 * H + 5, vc: 'r20-shared', state: 'ok', runId: 'n0' }], seen: [], now: dayStartMs(day + 1) + 5 * H });
  assert.deepEqual([mixedNext.inserted, mixedNext.legacy], [1, { skipped: 0, mixedDays: 1 }]);
  assert.equal(lossyOf('r20-shared', day + 1), 1);

  // ④ memo 키는 (백업, 법인, 날) — 한 기록에 법인 셋 · 날 둘: 앞 법인 · 앞 날의 '옛 목록 없음' 이 뒤 법인 · 뒷날에 쓰이면 섞인 날을 놓친다(반증 20회차 변이 M6 · M8)
  const d1 = D + 9; const d2 = d1 + 1;
  const putOldTargets = (vc, dd, targets) => d.prepare('INSERT OR REPLACE INTO pr_bk_seen(product, vc, day, first_at, last_at, max_gap, n_fresh, targets) VALUES (?, ?, ?, ?, ?, ?, 1, ?)')
    .run('bareos', vc, dd, dayStartMs(dd), dayStartMs(dd), H, JSON.stringify(targets));   // tkv 비움 — 옛 판 대상 목록
  putOldTargets('r20-mB', d2, ['r20-mB:old-1']); putOldTargets('r20-mC', d2, ['r20-mC:old-1']);
  const one = (vc, dd) => ({ product: 'bareos', vm: `${vc}:vm-1`, old: `${vc}:old-1`, endedAt: dayStartMs(dd) + 4 * H, vc, state: 'ok', runId: `${vc}-${dd}` });
  const mk = await S.recordCapture({ obs: [one('r20-mA', d2), one('r20-mB', d2), one('r20-mC', d1), one('r20-mC', d2)], seen: [], now: dayStartMs(d2) + 8 * H });
  assert.deepEqual([mk.inserted, mk.legacy], [4, { skipped: 0, mixedDays: 2 }], JSON.stringify(mk));
  assert.deepEqual([lossyOf('r20-mA', d2), lossyOf('r20-mB', d2), lossyOf('r20-mC', d1), lossyOf('r20-mC', d2)], [null, 1, null, 1], '법인 · 날마다 따로 본다');
  // 옛 키 관측 줄도 같은 memo — 앞 법인(옛 줄 없음) · 앞 날(옛 줄 없음)의 빈 묶음을 뒤 법인 · 뒷날에 쓰지 않는다
  const insOldRow = (vc, dd) => d.prepare('INSERT INTO pr_bk_obs(product, vm, ended_at, vc, day, state, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run('bareos', `${vc}:old-1`, dayStartMs(dd) + 1 * H, vc, dd, 'ok', dayStartMs(dd) + 2 * H);
  insOldRow('r20-mF', d2); insOldRow('r20-mD', d2);
  const mr = await S.recordCapture({ obs: [one('r20-mE', d2), one('r20-mF', d2), one('r20-mD', d1), one('r20-mD', d2)], seen: [], now: dayStartMs(d2) + 8 * H });
  assert.deepEqual([mr.inserted, mr.legacy], [4, { skipped: 0, mixedDays: 2 }], JSON.stringify(mr));
  assert.deepEqual([lossyOf('r20-mE', d2), lossyOf('r20-mF', d2), lossyOf('r20-mD', d1), lossyOf('r20-mD', d2)], [null, 1, null, 1], '옛 키 줄 — 법인 · 날마다 따로 본다');
  // 관측 범위 경로(대상 목록의 옛 키 — targets:false)도 같은 memo 를 쓴다: 그날 옛 줄이 있는 법인만 섞인 날
  insOldRow('r20-sH', d2);
  const sv = (vc) => ({ product: 'bareos', vc, fresh: true, dataAt: dayStartMs(d2) + 9 * H, horizon: dayStartMs(d2) - DAY, targets: [`${vc}:vm-1`], olds: [`${vc}:old-1`] });
  const ms = await S.recordCapture({ obs: [], seen: [sv('r20-sG'), sv('r20-sH')], now: dayStartMs(d2) + 9 * H });
  assert.deepEqual([ms.ok, ms.legacy], [true, { skipped: 0, mixedDays: 1 }], JSON.stringify(ms));
  assert.deepEqual([lossyOf('r20-sG', d2) ?? 0, lossyOf('r20-sH', d2)], [0, 1]);

  // ⑤ 첫 관측이 트랜잭션 조각(4,000 줄)을 넘어도 memo 는 기록 전체에 하나 — 옛 목록에 옛 키가 없는 날(섞이지 않음)은 관측마다 목록 JSON 을 다시 파싱하지 않는다(변이 M9)
  const day5 = D + 12; const N5 = 4_500;
  putOldTargets('r20-chunk', day5, Array.from({ length: N5 }, (_, i) => `r20-chunk:zz-${i}`));
  const runs5 = (vc, withOld) => Array.from({ length: N5 }, (_, i) => ({ product: 'bareos', vm: `${vc}:vm-${i}`, ...(withOld ? { old: `${vc}:old-${i}` } : {}), endedAt: dayStartMs(day5) + 2 * H + i, vc, state: 'ok', runId: `${vc}-${i}` }));
  const [t5b, r5b] = await timed(runs5('r20-cbase', false), dayStartMs(day5) + 5 * H);
  const [t5c, r5c] = await timed(runs5('r20-chunk', true), dayStartMs(day5) + 5 * H);
  assert.deepEqual([r5b.inserted, r5c.inserted, r5c.legacy ?? null, lossyOf('r20-chunk', day5)], [N5, N5, null, 0]);
  const cap5 = Math.max(8 * t5b, 400);
  assert.ok(t5c < cap5, `조각마다 옛 목록을 다시 읽었다: 보통 ${t5b.toFixed(0)}ms · 옛 목록 있음 ${t5c.toFixed(0)}ms (상한 ${cap5.toFixed(0)}ms)`);
});

test('R22 반증 22 · 23회차 — 옛 키 찾기는 지울 수 없는 기본 키 자동 색인의 52시간 범위(P22-1: pr_bk_obs_pvd 가 없는 원장에서도 기록 · 확정 · 조회가 돈다 · P23-1: 낡은 통계에도 같은 계획 · 문장 준비 실패는 적재 실패로) · 옛 줄 없던 옛 키는 연결마다 기억(가르기가 지움) · memo 키의 백업(V3) · 관측 범위 경로는 옛 키 하나라도(V10) · 관측 범위 경로는 넣기 경로가 읽은 옛 대상 목록을 보지 않음(V7) · (백업, 법인, 날)마다 한 번 읽음(옛 목록 없음도 기억 — V6 · V14)', async () => {
  // 새 연결 — 아직 문장을 준비하지 않은 연결에서 옛 흔적 조회 횟수를 센다(시험 쪽 가로채기 — 운영 코드에 시험용 칸을 두지 않는다)
  pdb._resetPeriodicDbForTest();
  const d = await conn();
  const reads = { keys: 0, targets: 0 };
  const keyArgs = [];   // 옛 키 찾기에 넘긴 값(범위 — 앞뒤 하루)
  const origPrepare = d.prepare.bind(d);
  d.prepare = (sql) => {
    const st = origPrepare(sql);
    const kind = sql === S.LEGACY_LOOKUP_SQL.oldRowOfKey ? 'keys' : sql.startsWith('SELECT first_at, last_at, max_gap, lossy, n_fresh, n_stale, targets, tkv FROM pr_bk_seen') ? 'targets' : null;
    if (!kind) return st;
    return new Proxy(st, { get(t, p) { const v = t[p]; return typeof v === 'function' ? (...a) => { if (p === 'all' || p === 'get') { reads[kind] += 1; if (kind === 'keys') keyArgs.push(a); } return v.apply(t, a); } : v; } });
  };
  const resetReads = () => Object.assign(reads, { keys: 0, targets: 0 });
  const lossy = (product, vc, day) => origPrepare('SELECT lossy FROM pr_bk_seen WHERE product = ? AND vc = ? AND day = ?').get(product, vc, day)?.lossy ?? null;
  const insOldRow = (product, vc, dd, k = 1) => origPrepare('INSERT INTO pr_bk_obs(product, vm, ended_at, vc, day, state, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(product, `${vc}:old-${k}`, dayStartMs(dd) + H + k, vc, dd, 'ok', dayStartMs(dd) + 2 * H);   // kv 비움 — 옛 판(3.86) 줄
  const putSeen = (vc, dd, targets, tkv) => origPrepare('INSERT OR REPLACE INTO pr_bk_seen(product, vc, day, first_at, last_at, max_gap, n_fresh, targets, tkv) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)')
    .run('bareos', vc, dd, dayStartMs(dd), dayStartMs(dd), H, JSON.stringify(targets), tkv);
  const one = (product, vc, dd, k = 1) => ({ product, vm: `${vc}:vm-${k}`, old: `${vc}:old-${k}`, endedAt: dayStartMs(dd) + 4 * H + k, vc, state: 'ok', runId: `${product}-${vc}-${dd}-${k}` });
  const plain = (vc, dd, k) => ({ product: 'bareos', vm: `${vc}:vm-${k}`, endedAt: dayStartMs(dd) + 4 * H + k, vc, state: 'ok', runId: `${vc}-${dd}-${k}` });
  const sv = (vc, dd, olds, targets = [`${vc}:vm-1`, `${vc}:vm-2`]) => ({ product: 'bareos', vc, fresh: true, dataAt: dayStartMs(dd) + 9 * H, horizon: dayStartMs(dd) - DAY, targets, ...(olds ? { olds } : {}) });

  // ⓪ 실행 계획 · 찾는 값(반증 23회차 P23-1) — 옛 키 찾기는 기본 키 자동 색인 범위 찾기: 낡은 통계(작은 원장에서 손으로 ANALYZE — '표에 1줄')로 계획기가 표 전체를 훑지 않고
  //    (22회차 판의 강제 없는 묶음 조회 · 확정의 obsOfDay 는 그 통계에서 SCAN — 유일 키가 아닌 조회는 다 그렇다) · 다른 색인이 없어도 같다 · 그 색인은 지울 수 없다(22회차 P22-1 의 뿌리가 없다)
  {
    const { DatabaseSync } = await import('node:sqlite');
    const m = new DatabaseSync(':memory:');
    for (const r of origPrepare("SELECT sql FROM sqlite_master WHERE tbl_name = 'pr_bk_obs' AND sql IS NOT NULL ORDER BY type DESC").all()) m.exec(r.sql);
    const ins = m.prepare('INSERT INTO pr_bk_obs(product, vm, ended_at, vc, day, state, seen_at, kv) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    ins.run('bareos', 'c0:vm-0', 1, 'c0', 0, 'ok', 1, null);
    m.exec('ANALYZE');   // 한 줄일 때 만든 통계 — 뒤에 원장이 커져도 남는다
    m.exec('BEGIN');
    for (let c = 0; c < 4; c++) for (let dd = 0; dd < 30; dd++) for (let i = 0; i < 150; i++) for (const p of ['bareos', 'veeam']) {
      ins.run(p, c === 0 ? `c0:${'v'.repeat(40)}` : `c${c}:vm-${i}`, dayStartMs(dd) + 2 * H + i * 10 + c, `c${c}`, dd, 'ok', 1, dd > 20 ? 1 : null);
    }
    m.exec('COMMIT');
    const planOf = () => m.prepare(`EXPLAIN QUERY PLAN ${S.LEGACY_LOOKUP_SQL.oldRowOfKey}`).all('bareos', 'k', 1, 2, 3, 'c').map((r) => r.detail).join(' | ');
    const PK = /^SEARCH pr_bk_obs USING INDEX sqlite_autoindex_pr_bk_obs_1 \(product=\? AND vm=\? AND ended_at>\? AND ended_at<\?\)$/;
    assert.match(planOf(), PK, '낡은 통계');
    m.exec('ANALYZE'); assert.match(planOf(), PK, '맞는 통계');
    m.exec('DROP INDEX pr_bk_obs_pvd; DROP INDEX pr_bk_obs_day'); assert.match(planOf(), PK, '다른 색인 없음');
    assert.throws(() => m.exec('DROP INDEX sqlite_autoindex_pr_bk_obs_1'), /cannot be dropped/);
    // 찾는 값: 그날 그 법인의 옛 줄만(dayRowSpan 안 — 시간대 설정이 바뀌어 끝난 시각이 지금 설정의 그날 밖이어도 날 칸이 그날이면 찾는다) · 새 판 줄 · 다른 법인 · 다른 날 · 다른 백업은 아니다
    const hit = (product, vm, dd, vc) => m.prepare(S.LEGACY_LOOKUP_SQL.oldRowOfKey).get(product, vm, ...S.dayRowSpan(dd), dd, vc) != null;
    const SH = `c0:${'v'.repeat(40)}`;
    assert.deepEqual([hit('bareos', SH, 5, 'c0'), hit('bareos', SH, 25, 'c0'), hit('bareos', SH, 5, 'c1'), hit('veeam', SH, 5, 'c0'), hit('bareos', 'c1:vm-3', 5, 'c1'), hit('bareos', 'c1:vm-3', 40, 'c1')],
      [true, false, false, true, true, false]);
    ins.run('bareos', 'c9:vm-0', dayStartMs(50) - 3 * H, 'c9', 50, 'ok', 1, null);   // 날 칸 50 · 끝난 시각은 49 날 안(옛 시간대 설정)
    ins.run('bareos', 'c9:vm-1', dayStartMs(61) + 3 * H, 'c9', 60, 'ok', 1, null);   // 날 칸 60 · 끝난 시각은 61 날 안(반대 방향)
    assert.deepEqual([hit('bareos', 'c9:vm-0', 50, 'c9'), hit('bareos', 'c9:vm-0', 49, 'c9'), hit('bareos', 'c9:vm-1', 60, 'c9'), hit('bareos', 'c9:vm-1', 61, 'c9')], [true, false, true, false]);
    m.close();
  }

  // ① memo 키의 백업(V3) — 한 법인 · 한 날에 Veeam(그날 옛 줄 있음) · Bareos(옛 줄 없음): 순서를 바꾼 두 법인 모두 백업마다 따로 본다
  //    (백업을 빼면 앞 백업의 묶음을 뒤 백업이 써서 Bareos 날을 섞인 날로 적거나(pv) Veeam 날을 놓친다(pw))
  const d1 = D + 15;
  insOldRow('veeam', 'r22-pv', d1); insOldRow('veeam', 'r22-pw', d1);
  const m1 = await S.recordCapture({ obs: [one('veeam', 'r22-pv', d1), one('bareos', 'r22-pv', d1), one('bareos', 'r22-pw', d1), one('veeam', 'r22-pw', d1)], seen: [], now: dayStartMs(d1) + 8 * H });
  assert.deepEqual([m1.ok, m1.inserted, m1.legacy], [true, 4, { skipped: 0, mixedDays: 2 }], JSON.stringify(m1));
  assert.deepEqual([lossy('veeam', 'r22-pv', d1), lossy('bareos', 'r22-pv', d1), lossy('veeam', 'r22-pw', d1), lossy('bareos', 'r22-pw', d1)], [1, null, 1, null], '백업마다 따로 — 다른 백업의 옛 줄로 섞인 날을 적거나 놓치지 않는다');
  assert.deepEqual(reads, { keys: 4, targets: 2 }, '옛 키 찾기는 (백업, 법인, 날, 옛 키)마다 한 번 · 옛 대상 목록은 옛 줄이 없는 (백업, 법인, 날)만 한 번');
  // ①′ 옛 대상 목록 memo 도 백업마다(반증 25회차 — 기억 칸과 memo 키를 나눈 뒤 memo 키의 백업을 지키는 시험이 따로 없었다): 한 법인 · 한 날에 Veeam 은 옛 판 대상 목록(옛 키 있음) ·
  //    Bareos 는 대상 목록 없음 — 순서를 바꾼 두 법인 모두 백업마다 따로 본다(백업을 빼면 앞 백업의 목록을 뒤 백업이 쓴다)
  for (const vc of ['r22-tv', 'r22-tw']) origPrepare('INSERT INTO pr_bk_seen(product, vc, day, first_at, last_at, max_gap, n_fresh, targets, tkv) VALUES (?, ?, ?, ?, ?, ?, 1, ?, NULL)')
    .run('veeam', vc, d1, dayStartMs(d1), dayStartMs(d1), H, JSON.stringify([`${vc}:old-1`]));
  const m1t = await S.recordCapture({ obs: [one('bareos', 'r22-tv', d1), one('veeam', 'r22-tv', d1), one('veeam', 'r22-tw', d1), one('bareos', 'r22-tw', d1)], seen: [], now: dayStartMs(d1) + 8 * H });
  assert.deepEqual([m1t.ok, m1t.legacy], [true, { skipped: 0, mixedDays: 2 }], JSON.stringify(m1t));
  assert.deepEqual([lossy('veeam', 'r22-tv', d1), lossy('bareos', 'r22-tv', d1), lossy('veeam', 'r22-tw', d1), lossy('bareos', 'r22-tw', d1)], [1, null, 1, null], '옛 대상 목록도 백업마다 따로');
  // ①″ '옛 줄 없던 옛 키' 기억도 법인마다(반증 25회차): 두 법인이 같은 옛 키 글자를 쓰는 날(예: 'corp' 의 VM 'dr:vm' 과 'corp:dr' 의 VM 'vm' — 3.86 의 다듬은 id) —
  //    앞 법인에 옛 줄이 없다는 기억을 뒤 법인(그날 그 키의 옛 줄 있음)이 쓰면 섞인 날을 놓친다(옛 키 찾기는 법인을 거른다)
  origPrepare('INSERT INTO pr_bk_obs(product, vm, ended_at, vc, day, state, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run('bareos', 'r22-kshared:old', dayStartMs(d1) + H, 'r22-k2', d1, 'ok', dayStartMs(d1) + 2 * H);
  const m1k = await S.recordCapture({ obs: [{ ...one('bareos', 'r22-k1', d1), old: 'r22-kshared:old' }, { ...one('bareos', 'r22-k2', d1), old: 'r22-kshared:old' }], seen: [], now: dayStartMs(d1) + 8 * H });
  assert.deepEqual([m1k.ok, m1k.legacy, lossy('bareos', 'r22-k1', d1), lossy('bareos', 'r22-k2', d1)], [true, { skipped: 0, mixedDays: 1 }, null, 1], JSON.stringify(m1k));

  // ② 관측 범위 경로는 대상의 옛 키 하나라도 그날 옛 줄이면 섞인 날(V10 — some): 옛 키 둘 가운데 둘째만 옛 줄 · 둘 다 없음
  const d2 = D + 16;
  insOldRow('bareos', 'r22-s2', d2, 2);
  resetReads();
  const m2 = await S.recordCapture({ obs: [], seen: [sv('r22-s2', d2, ['r22-s2:old-1', 'r22-s2:old-2']), sv('r22-s0', d2, ['r22-s0:old-1', 'r22-s0:old-2'])], now: dayStartMs(d2) + 9 * H });
  assert.deepEqual([m2.ok, m2.legacy], [true, { skipped: 0, mixedDays: 1 }], JSON.stringify(m2));
  assert.deepEqual([lossy('bareos', 'r22-s2', d2), lossy('bareos', 'r22-s0', d2) ?? 0], [1, 0]);
  assert.deepEqual(reads, { keys: 4, targets: 0 }, '관측 범위 경로는 옛 대상 목록을 읽지 않는다 · 옛 키마다(옛 줄을 찾으면 멈춤)');

  // ③ 관측 범위 경로는 넣기 경로가 같은 칸에 읽어 둔 옛 대상 목록도 보지 않는다(V7): 그날 옛 판 대상 목록에 old-2(옛 키 줄 없음) ·
  //    넣기 경로(옛 키 old-1)가 칸을 만든 뒤 관측 범위 경로(대상의 옛 키 old-2) — 대상 목록은 곧 새 키로 바뀌므로 섞인 날이 아니다
  const d3 = D + 17;
  putSeen('r22-t', d3, ['r22-t:old-2'], null);
  const m3 = await S.recordCapture({ obs: [one('bareos', 'r22-t', d3, 1)], seen: [sv('r22-t', d3, ['r22-t:old-2'])], now: dayStartMs(d3) + 9 * H });
  assert.deepEqual([m3.ok, m3.inserted, m3.legacy ?? null, lossy('bareos', 'r22-t', d3)], [true, 1, null, 0], JSON.stringify(m3));

  // ③′ 옛 판이 다른 시간대 설정(±14시간 끝)으로 날을 셌어도 그날의 옛 줄을 찾는다 — 지금 설정(+9)과 23 · 28시간 차이 · 두 방향 · 범위의 양 끝 그대로
  //     (+14 로 센 날 D 의 첫 순간 = D × 하루 − 14시간 · −14 로 센 날 D 의 마지막 순간 = (D + 1) × 하루 + 14시간 − 1)
  const d3a = D + 13; const d3b = D + 14;
  assert.equal(dayIndex(d3a * DAY - 14 * H, 14 * 60), d3a); assert.equal(dayIndex((d3b + 1) * DAY + 14 * H - 1, -14 * 60), d3b);
  origPrepare('INSERT INTO pr_bk_obs(product, vm, ended_at, vc, day, state, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run('bareos', 'r22-tz:old-1', d3a * DAY - 14 * H, 'r22-tz', d3a, 'ok', dayStartMs(d3a));
  origPrepare('INSERT INTO pr_bk_obs(product, vm, ended_at, vc, day, state, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run('bareos', 'r22-tz:old-1', (d3b + 1) * DAY + 14 * H - 1, 'r22-tz', d3b, 'ok', dayStartMs(d3b));
  const m3t = await S.recordCapture({ obs: [one('bareos', 'r22-tz', d3a), one('bareos', 'r22-tz', d3b)], seen: [], now: dayStartMs(d3b) + 9 * H });
  assert.deepEqual([m3t.inserted, m3t.legacy, lossy('bareos', 'r22-tz', d3a), lossy('bareos', 'r22-tz', d3b)], [2, { skipped: 0, mixedDays: 2 }, 1, 1], JSON.stringify(m3t));

  // ④ 업그레이드 다음 날 꼴 — 그날 대상 목록은 이미 새 판(tkv=1)이 썼다: '옛 목록 없음' 도 기억해 관측마다 그 줄(대상 목록 JSON)을 다시 읽지 않는다(V6 —
  //    반증 실측 VM 5,850 에서 기록 133ms → 3.4초) · 관측 범위 경로는 같은 칸을 다시 읽지 않는다(V14) · 옛 키 없는 법인은 읽지 않는다
  const d4 = D + 18; const N4 = 40;
  putSeen('r22-n', d4, Array.from({ length: N4 }, (_, i) => `r22-n:vm-${i}`), 1);
  resetReads();
  const m4 = await S.recordCapture({ obs: [...Array.from({ length: N4 }, (_, i) => plain('r22-p', d4, i)), ...Array.from({ length: N4 }, (_, i) => one('bareos', 'r22-n', d4, i))],
    seen: [sv('r22-n', d4, ['r22-n:old-0'], Array.from({ length: N4 }, (_, i) => `r22-n:vm-${i}`)), sv('r22-p', d4, null)], now: dayStartMs(d4) + 9 * H });
  assert.deepEqual([m4.ok, m4.inserted, m4.legacy ?? null, lossy('bareos', 'r22-n', d4)], [true, 2 * N4, null, 0], JSON.stringify(m4));
  assert.deepEqual(reads, { keys: N4, targets: 1 }, `옛 키 ${N4}개 한 번씩 · 옛 대상 목록 한 번(관측 범위 경로는 다시 찾지 않음 · 옛 키 없는 법인 0)`);
  // 찾는 범위는 그 날 칸을 가질 수 있는 52시간뿐(dayRowSpan) — 옛 키 하나를 VM 여럿이 나눠 쓰는 법인에서 범위를 넓히면 그 키의 이력을 기록마다 더 훑는다(20회차 P20-1 꼴)
  assert.deepEqual(keyArgs.at(-1), ['bareos', `r22-n:old-${N4 - 1}`, d4 * DAY - 14 * H, (d4 + 1) * DAY + 14 * H, d4, 'r22-n']);
  assert.deepEqual(S.dayRowSpan(d4), [d4 * DAY - 14 * H, (d4 + 1) * DAY + 14 * H]);
  // 옛 키 하나를 VM 여럿이 나눠 쓰는 법인(3.86 이 VM id 를 자름) — 기록 한 번에 그 키는 한 번만 찾는다(20회차 P20-1: 새 실행마다 그 키의 줄을 훑었다)
  resetReads();
  const m4b = await S.recordCapture({ obs: Array.from({ length: N4 }, (_, i) => ({ ...plain('r22-sh', d4, i), old: 'r22-sh:shared' })), seen: [sv('r22-sh', d4, ['r22-sh:shared'])], now: dayStartMs(d4) + 9 * H });
  assert.deepEqual([m4b.ok, m4b.inserted, reads], [true, N4, { keys: 1, targets: 1 }], JSON.stringify(m4b));

  // ④′ 옛 줄이 없던 옛 키는 기록을 넘어 기억한다(반증 23회차 — 새 실행 없는 관측이 10분마다 옛 키 수만큼 찾지 않게): 같은 날 다음 관측은 찾지 않고 새로 생긴 옛 키만 찾는다
  const olds4 = Array.from({ length: N4 }, (_, i) => `r22-n:old-${i}`);
  resetReads();
  const m4c = await S.recordCapture({ obs: [], seen: [{ ...sv('r22-n', d4, olds4), dataAt: dayStartMs(d4) + 10 * H }], now: dayStartMs(d4) + 10 * H });
  assert.deepEqual([m4c.ok, reads.keys], [true, 0], JSON.stringify(m4c));
  const m4d = await S.recordCapture({ obs: [], seen: [{ ...sv('r22-n', d4, [...olds4, 'r22-n:old-new']), dataAt: dayStartMs(d4) + 11 * H }], now: dayStartMs(d4) + 11 * H });
  assert.deepEqual([m4d.ok, reads.keys, keyArgs.at(-1)[1]], [true, 1, 'r22-n:old-new'], JSON.stringify(m4d));
  // 기억은 (백업, 법인, 날)마다 — 다음 날은 다시 찾는다(그날 옛 줄이 있으면 섞인 날)
  insOldRow('bareos', 'r22-n', d4 + 1, 3);
  const m4e = await S.recordCapture({ obs: [], seen: [{ ...sv('r22-n', d4 + 1, olds4), dataAt: dayStartMs(d4 + 1) + 9 * H }], now: dayStartMs(d4 + 1) + 9 * H });
  assert.deepEqual([m4e.ok, m4e.legacy, lossy('bareos', 'r22-n', d4 + 1), reads.keys], [true, { skipped: 0, mixedDays: 1 }, 1, 1 + 4], JSON.stringify(m4e));
  // 관측 범위 경로만 도는 법인(새 실행 없음 — 평상시)도 스스로 기억한다(반증 24회차 T1: 위 단계는 넣기 경로가 먼저 기억해 둔 키라 관측 범위 경로의 기억을 보지 못했다)
  // 키는 실제 꼴 — 원래 id 를 128자로 자른 글자 · 대문자 · 한글(반증 25회차 G1: 복사가 앞부분만 남기거나 소문자로 바꿔도 짧은 영문 키 시험은 통과했다)
  const seenTwice = async (vc, dd, n, h0 = 9) => {   // h0: 같은 날을 다시 볼 때는 더 늦은 시각으로(앞 관측보다 이르면 관측 범위 경로가 넘어간다)
    const ks = Array.from({ length: n }, (_, i) => (`${vc}:VM-가상머신-${i}-` + 'Ab'.repeat(200)).slice(0, 128));
    resetReads();
    const a = await S.recordCapture({ obs: [], seen: [{ ...sv(vc, dd, ks), dataAt: dayStartMs(dd) + h0 * H }], now: dayStartMs(dd) + h0 * H });
    const first = reads.keys; resetReads();
    const b = await S.recordCapture({ obs: [], seen: [{ ...sv(vc, dd, ks), dataAt: dayStartMs(dd) + (h0 + 1) * H }], now: dayStartMs(dd) + (h0 + 1) * H });
    return [a.ok, first, b.ok, reads.keys];
  };
  assert.deepEqual(await seenTwice('r22-so', d4, 5), [true, 5, true, 0], '관측 범위 경로의 첫 관측은 옛 키마다 한 번 · 다음 관측은 0');

  // 기억하는 키는 복사본이다(반증 24회차 O2) — 관측의 옛 키는 원래 VM id 에서 자른 글자라 그대로 쥐면 원래 글자 전체가 남는다(1MB 원본 80개 → 80MB)
  {
    const gc = vm.runInNewContext('gc');
    const feed = async (h) => {
      const ks = Array.from({ length: 80 }, (_, i) => (`r22-mem:${i}:` + 'v'.repeat(1_000_000)).slice(0, 128));
      return S.recordCapture({ obs: [], seen: [{ ...sv('r22-mem', d4, ks), dataAt: dayStartMs(d4) + h * H }], now: dayStartMs(d4) + h * H });
    };
    gc(); const h0 = process.memoryUsage().heapUsed;
    resetReads(); const r = await feed(9); const memFirst = reads.keys;
    keyArgs.length = 0; gc(); gc();
    const grew = process.memoryUsage().heapUsed - h0;
    assert.ok(r.ok && grew < 20e6, `기억이 원래 글자를 쥐지 않는다(힙 ${Math.round(grew / 1e6)}MB 늘어남)`);
    // 둘째 관측은 더 늦은 시각으로 — 같은 시각이면 관측 범위 경로가 앞으로 가지 않아 옛 키를 묻지 않으므로 기억과 무관하게 0 이다(반증 26회차 T26-1: 25회차에 더한 이 단언이 그랬다)
    resetReads(); const r2 = await feed(10);
    assert.deepEqual([memFirst, r2.ok, reads.keys], [80, true, 0], '복사본이 원래 키와 같다(128자 키 — 첫 관측 80 · 더 늦은 두 번째 관측 찾기 0)');
    // 복사는 글자를 바꾸지 않는다 — 외톨이 대리 글자도 그대로(변이 Y29: utf8 왕복은 U+FFFD 로 바꿔 기억이 그 키에 맞지 않고 기록마다 다시 찾는다)
    const loneKeys = ['r22-sur:old-\ud800', 'r22-sur:old-\udfff-x'];
    const loneSeen = (h) => S.recordCapture({ obs: [], seen: [{ ...sv('r22-sur', d4, loneKeys), dataAt: dayStartMs(d4) + h * H }], now: dayStartMs(d4) + h * H });
    resetReads(); const l1 = await loneSeen(9); const lFirst = reads.keys;
    resetReads(); const l2 = await loneSeen(10);
    assert.deepEqual([l1.ok, lFirst, l2.ok, reads.keys], [true, 2, true, 0], '외톨이 대리 글자 키도 기억에 맞는다');
  }

  // ④″ 찾은 키는 기억하지 않는다 — 찾은 기록이 되돌려지면(뒤 줄이 넣기에 실패 — 묶을 수 없는 값 · OR IGNORE 가 건너뛰는 빈 칸 위반이 아니라 던진다) 섞인 날 표시도 되돌려지므로 다음 기록이 다시 찾아 적는다
  const d4f = D + 11;
  insOldRow('bareos', 'r22-rb', d4f);
  const m4f = await S.recordCapture({ obs: [one('bareos', 'r22-rb', d4f), { ...plain('r22-rb', d4f, 9), name: { bad: 1 } }], seen: [], now: dayStartMs(d4f) + 8 * H });
  assert.deepEqual([m4f.ok, lossy('bareos', 'r22-rb', d4f)], [false, null], JSON.stringify(m4f));
  const m4g = await S.recordCapture({ obs: [one('bareos', 'r22-rb', d4f)], seen: [], now: dayStartMs(d4f) + 9 * H });
  assert.deepEqual([m4g.ok, m4g.legacy, lossy('bareos', 'r22-rb', d4f)], [true, { skipped: 0, mixedDays: 1 }, 1], JSON.stringify(m4g));
  // 기억의 상한(연결마다 LEGACY_MISS_MAX 키 — 반증 25회차 O25-2 · G2 · G3): 닿으면 넣는 날보다 오래된 날부터 날째 버리고, 버릴 날이 없으면 더 기억하지 않는다
  //   (통째로 비우던 24회차 판은 날이 바뀔 때 무거운 기록이 둘이었고, 하루 키가 상한을 넘으면 기록마다 비워 기억이 꺼졌다 · 칸 하나만 비우면 메모리가 날마다 자랐다)
  const mem = () => S._legacyMissForTest(d);
  const memOk = (label) => {
    const m = mem();
    assert.ok(m && m.n === m.sum && m.n <= S.LEGACY_MISS_MAX && m.days.every(([, dn, ds]) => dn === ds), `${label} ${JSON.stringify(m && { n: m.n, sum: m.sum, days: m.days.length })}`);
    return m;
  };
  memOk('상한 앞');
  const dOld = D + 20; const dNew = D + 21; const dNewer = D + 22;   // 앞 단계가 기억한 날(D + 19 까지)보다 새 날
  assert.ok(mem().days.every(([dd]) => dd < dOld), `이 블록의 전제: 앞 단계가 기억한 날은 모두 dOld 보다 오래됐다(반증 26회차 O26-2 — 앞에 더 새 날을 쓰는 단계를 더하면 여기서 먼저 알린다) ${JSON.stringify(mem().days.map(([dd]) => dd - D))}`);
  const big = (dd, ks, h) => S.recordCapture({ obs: [], seen: [{ ...sv('r22-big', dd, ks), dataAt: dayStartMs(dd) + h * H }], now: dayStartMs(dd) + h * H });
  assert.deepEqual(await seenTwice('r22-ev', dOld, 5), [true, 5, true, 0], '어제 꼴 — 기억해 둔다');
  const bigOlds = Array.from({ length: S.LEGACY_MISS_MAX }, (_, i) => `r22-big:old-${i}`);
  resetReads(); const mb1 = await big(dNew, bigOlds, 9);
  assert.deepEqual([mb1.ok, reads.keys], [true, S.LEGACY_MISS_MAX]);
  let mm = memOk('오늘이 상한을 채움');
  assert.deepEqual(mm.days.map(([dd, dn]) => [dd, dn]), [[dNew, S.LEGACY_MISS_MAX]], '오늘을 채우려고 그보다 오래된 날을 날째 버렸다');
  resetReads(); const mb2 = await big(dNew, bigOlds, 10);
  assert.deepEqual([mb2.ok, reads.keys], [true, 0], '상한을 채운 날의 다음 관측은 찾지 않는다(통째로 비우면 다시 다 찾는다)');
  // 지난날(늦은 실행 꼴)은 그보다 새 날을 버리지 않는다 — 기억하지 않고 찾을 뿐
  assert.deepEqual(await seenTwice('r22-ev', dOld, 5, 13), [true, 5, true, 5], '버린 지난날은 다시 찾고, 새 날을 버리지 않으니 기억하지 못한다');
  // 하루치가 상한을 넘으면 넘친 키만 다시 찾는다(기록마다 다 찾지 않는다)
  const over = [...bigOlds, 'r22-big:x-1', 'r22-big:x-2', 'r22-big:x-3'];
  resetReads(); const mo1 = await big(dNew, over, 11); const o1 = reads.keys;
  resetReads(); const mo2 = await big(dNew, over, 12);
  assert.deepEqual([mo1.ok, o1, mo2.ok, reads.keys], [true, 3, true, 3], '넘친 키만 다시 찾는다');
  memOk('넘친 뒤');
  // 새 날이 오면 지난날을 버리고 다시 기억한다(버린 수를 빼지 않으면 그 뒤 기억이 꺼진다 — 24회차 T2 꼴)
  assert.deepEqual(await seenTwice('r22-ev2', dNewer, 5), [true, 5, true, 0], '새 날은 지난날을 버리고 기억한다');
  mm = memOk('새 날');
  assert.deepEqual(mm.days.map(([dd, dn]) => [dd, dn]), [[dNewer, 5]]);
  // 버리는 차례는 오래된 날부터 — 어제를 두고 그 전날을 버린다(새 것부터 버리면 평상시에 다시 볼 어제를 잃는다)
  const dB = D + 24; const dC = D + 25;
  resetReads(); const mb3 = await big(dB, Array.from({ length: S.LEGACY_MISS_MAX - 5 }, (_, i) => `r22-big:b-${i}`), 9);
  assert.deepEqual([mb3.ok, reads.keys], [true, S.LEGACY_MISS_MAX - 5]);
  assert.deepEqual(await seenTwice('r22-ev3', dC, 1), [true, 1, true, 0]);
  mm = memOk('오래된 날부터');
  assert.deepEqual(mm.days.map(([dd, dn]) => [dd, dn]), [[dB, S.LEGACY_MISS_MAX - 5], [dC, 1]], '가장 오래된 날(dNewer)만 버렸다');
  // 차례는 날 순서다 — 넣은 차례(먼저 만든 날)도 작은 날(키가 적은 날)도 아니다(반증 26회차 G26-1): 큰 날 dB 를 먼저 만들고 · 작은 날 dC · dE 다음 · 늦은 실행 꼴로 가장 오래된 날 dA 를 마지막에 만든 뒤
  //   가장 새 날 dF 에 넣으면 dA 만 버린다(넣은 차례면 dB · 작은 날부터면 dC · 새 것부터면 dE 를 버린다)
  const dA = D + 23; const dE = D + 27; const dF = D + 28;
  assert.deepEqual(await seenTwice('r22-o1', dE, 2), [true, 2, true, 0]);
  assert.deepEqual(await seenTwice('r22-o2', dA, 2), [true, 2, true, 0], '상한까지는 지난날도 기억한다');
  mm = memOk('상한에 닿음');
  assert.equal(mm.n, S.LEGACY_MISS_MAX);
  assert.deepEqual(await seenTwice('r22-o3', dF, 1), [true, 1, true, 0]);
  mm = memOk('날 순서로 버림');
  assert.deepEqual(mm.days.map(([dd, dn]) => [dd, dn]), [[dB, S.LEGACY_MISS_MAX - 5], [dC, 1], [dE, 2], [dF, 1]], '가장 오래된 날(dA)만 버렸다 — 넣은 차례 · 크기와 무관');
  // 상한의 아래 끝(반증 25회차 G3 · O25-3): 하루치(백업 3종 × 옛 키 있는 VM — 확장 약 7천 · 모든 VM 이 서로 다른 옛 키인 최악) 아래면 평상시 관측마다 넘친 키를 다시 찾는다
  assert.ok(S.LEGACY_MISS_MAX >= 21_000, `상한 ${S.LEGACY_MISS_MAX}`);
  // 예외: 옛 기록 가르기가 데모 원장에 옛 줄을 옮겨 넣으면 그 원장의 기억을 지운다 — 지우지 않으면 옮겨 온 옛 줄의 날을 섞인 날로 적지 못한다
  const dx = D + 12; const vx = 'r22-demo';
  const mx1 = await S.recordCapture({ obs: [one('bareos', vx, dx)], seen: [], now: dayStartMs(dx) + 8 * H, demo: true });
  assert.deepEqual([mx1.ok, mx1.inserted, mx1.legacy ?? null], [true, 1, null], JSON.stringify(mx1));
  insOldRow('bareos', vx, dx);   // 실제 원장의 옛 줄 — 가르기가 데모 원장으로 옮긴다
  origPrepare('DELETE FROM pr_bk_meta WHERE k = ?').run(S.LEGACY_SPLIT_KEY);
  // 반증 27회차 G27: 가르기 전에 데모 기억을 키 넷 · 날 둘 · 칸 셋으로 — 하나뿐이면 '수를 잘못 되돌리는' 지우기(날 수만큼 · 칸 수만큼 · 하나만 빼기)도 0 이 되어 못 가른다
  {
    const g1 = await S.recordCapture({ obs: [], seen: [sv('r22-dk1', dx, ['r22-dk1:o1', 'r22-dk1:o2'])], now: dayStartMs(dx) + 9 * H, demo: true });
    const g2 = await S.recordCapture({ obs: [], seen: [sv('r22-dk2', dx - 1, ['r22-dk2:o1'])], now: dayStartMs(dx - 1) + 9 * H, demo: true });
    const gm = S._legacyMissForTest(await conn(true));
    assert.deepEqual([g1.ok, g2.ok, gm.n, gm.sum, gm.days.length], [true, true, 4, 4, 2], 'G27 전제(mx1 의 1키 + 3키 · 날 둘 · 칸 셋) ' + JSON.stringify(gm));
  }
  const sp = await S.splitLegacyDemo({ isDemoVc: (vc) => vc === vx, now: dayStartMs(dx) + 9 * H });
  assert.deepEqual([sp.ok, sp.moved, sp.vcs], [true, 1, [vx]], JSON.stringify(sp));
  assert.deepEqual(S._legacyMissForTest(await conn(true)), { n: 0, sum: 0, days: [] }, 'G27 첫 가르기 뒤 데모 기억(키 넷 · 날 둘 · 칸 셋을 모두 지움)');
  const mx2 = await S.recordCapture({ obs: [{ ...one('bareos', vx, dx), endedAt: dayStartMs(dx) + 5 * H, runId: 'r22-demo-2' }], seen: [], now: dayStartMs(dx) + 10 * H, demo: true });
  const dLossy = (await conn(true)).prepare('SELECT lossy FROM pr_bk_seen WHERE product = ? AND vc = ? AND day = ?').get('bareos', vx, dx)?.lossy ?? null;
  assert.deepEqual([mx2.ok, mx2.inserted, mx2.legacy, dLossy], [true, 1, { skipped: 0, mixedDays: 1 }, 1], JSON.stringify(mx2));
  // 가르기는 조각마다 지운다(반증 24회차 T3 · 25회차 G4) — 법인 둘을 옮기는 가르기에서 첫 법인의 꽉 찬 조각 뒤 양보 동안 둘째 법인의 데모 기록이 '옛 줄 없음' 을 기억해도,
  //   둘째 법인의 옛 줄이 옮겨 온 뒤(가르기가 아직 도는 동안) 데모 기록은 그것을 본다 — 조각 앞에서 한 번 · 첫 조각에서만 · 끝에서 한 번 지우면 놓친다.
  //   양보는 꽉 찬 조각(1,000줄) 뒤에서 기다린다 — 덜 찬 조각 뒤 양보를 빼는 정상 변경에 이 시험이 깨지지 않게(25회차 O25-5).
  {
    const vA = 'r22-demo3a'; const vB = 'r22-demo3b';
    const dconn = await conn(true);
    const oldIn = (vc) => dconn.prepare('SELECT 1 AS x FROM pr_bk_obs WHERE product = ? AND vm = ? AND kv IS NULL').get('bareos', `${vc}:old-1`) != null;
    const movedN = (vc) => dconn.prepare('SELECT COUNT(*) AS n FROM pr_bk_obs WHERE product = ? AND vc = ? AND kv IS NULL').get('bareos', vc).n;
    const ins = origPrepare('INSERT INTO pr_bk_obs(product, vm, ended_at, vc, day, state, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    for (const vc of [vA, vB]) {
      insOldRow('bareos', vc, dx);   // `${vc}:old-1` — 기본 키 순서로도 (법인, 날) 순서로도 그 법인 조각의 맨 앞
      for (let i = 0; i < 1_000; i++) ins.run('bareos', `${vc}:x-${String(i).padStart(4, '0')}`, dayStartMs(dx + 1) + H + i, vc, dx + 1, 'ok', dayStartMs(dx + 1) + 2 * H);
    }
    origPrepare('DELETE FROM pr_bk_meta WHERE k = ?').run(S.LEGACY_SPLIT_KEY);
    const rec = (vc, h, runId) => S.recordCapture({ obs: [{ ...one('bareos', vc, dx), endedAt: dayStartMs(dx) + h * H, runId }], seen: [], now: dayStartMs(dx) + 10 * H, demo: true });
    let splitDone = false;
    const spP = S.splitLegacyDemo({ isDemoVc: (vc) => vc === vA || vc === vB, now: dayStartMs(dx) + 9 * H }).then((r) => { splitDone = true; return r; });
    let second = null; let r1 = null; let rMid = null; let midWhileSplitting = null;
    for (let i = 0; i < 4_000 && !splitDone && !rMid; i++) {
      await yieldTurn();
      if (!r1) {
        const a = movedN(vA); const b = movedN(vB);
        if ((a > 0) !== (b > 0)) { second = a > 0 ? vB : vA; r1 = await rec(second, 4, 'r22-demo3-r1'); }
      } else if (oldIn(second)) { midWhileSplitting = !splitDone; rMid = await rec(second, 5, 'r22-demo3-mid'); }
    }
    const sp3 = await spP;
    // 가르기가 끝나면 데모 원장의 기억은 비고 수도 0 이다(반증 26회차 G26-2 — 지울 때 수를 되돌리지 않으면 그 원장의 기억 자리가 줄고, 상한 이상 남으면 재기동 전까지 꺼진다)
    assert.deepEqual(S._legacyMissForTest(dconn), { n: 0, sum: 0, days: [] }, '가르기 뒤 데모 원장 기억');
    assert.deepEqual([sp3.ok, sp3.moved, second != null], [true, 2_002, true], JSON.stringify(sp3));
    assert.deepEqual([r1?.ok, r1?.legacy ?? null], [true, null], '첫 기록은 둘째 법인의 옛 줄이 옮겨 오기 전에 돈다(옛 줄 없음을 기억)');
    assert.deepEqual([midWhileSplitting, rMid?.ok, rMid?.legacy], [true, true, { skipped: 0, mixedDays: 1 }], JSON.stringify(rMid));
  }

  // ⑤ P22-1 — 문장을 준비해 둔 뒤 색인이 없어져도(손으로 지움) 기록이 돈다: 보통 법인 줄이 함께 되돌려지지 않고 섞인 날 판정도 같다(날 색인으로 느려질 뿐)
  const d5 = D + 19;
  origPrepare('SELECT 1').get();
  d.exec('DROP INDEX pr_bk_obs_pvd');
  insOldRow('bareos', 'r22-x', d5);
  const m5 = await S.recordCapture({ obs: [one('bareos', 'r22-x', d5), plain('r22-y', d5, 1)], seen: [], now: dayStartMs(d5) + 8 * H });
  assert.deepEqual([m5.ok, m5.inserted, m5.legacy, lossy('bareos', 'r22-x', d5)], [true, 2, { skipped: 0, mixedDays: 1 }, 1], JSON.stringify(m5));
  const m5s = await S.recordCapture({ obs: [], seen: [sv('r22-x', d5, ['r22-x:old-1'])], now: dayStartMs(d5) + 9 * H });
  assert.equal(m5s.ok, true, JSON.stringify(m5s));

  // ⑥ P22-1 — 색인이 없는 원장을 새로 열어 문장을 처음 준비해도(열기는 색인을 다시 만들므로 연 뒤에 지운다) 기록 · 확정 · 3절 조회 · 적재 상태가 돈다
  pdb._resetPeriodicDbForTest();
  const e = await conn();
  e.exec('DROP INDEX IF EXISTS pr_bk_obs_pvd');
  e.prepare('INSERT INTO pr_bk_obs(product, vm, ended_at, vc, day, state, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run('bareos', 'r22-x:old-2', dayStartMs(d5) + H + 2, 'r22-x', d5, 'ok', dayStartMs(d5) + 2 * H);
  const now6 = dayStartMs(d5) + 10 * H;
  const m6 = await S.recordCapture({ obs: [one('bareos', 'r22-x', d5, 2), plain('r22-y', d5, 2)], seen: [], now: now6 });
  assert.deepEqual([m6.ok, m6.inserted, m6.legacy], [true, 2, { skipped: 0, mixedDays: 1 }], JSON.stringify(m6));
  assert.equal((await S.sealDue({ now: now6 })).ok, true);
  assert.ok(await S.ledgerFor({ p0: d5 - 2, d0: d5 - 1, d1: d5, now: now6 }));
  assert.ok((await S.vmFacts(['bareos|r22-y:vm-1'])) instanceof Map);
  assert.ok((await S.backupLedgerInfo()).obs > 0);

  // ⑦ 문장 준비가 실패해도(스키마 — 손으로 고친 원장) 관측이 거부(reject)로 끝나지 않고 적재 실패로 돌아온다 · 고치면 다음 기록은 다시 준비해 쌓는다
  pdb._resetPeriodicDbForTest();
  const f = await conn();
  f.exec('ALTER TABLE pr_bk_cursor RENAME TO pr_bk_cursor_r22');
  const m7 = await S.recordCapture({ obs: [plain('r22-z', d5, 1)], seen: [], now: now6 });
  assert.deepEqual([m7.ok, m7.inserted], [false, 0], JSON.stringify(m7));
  assert.match(m7.reason, /no such table/);
  f.exec('ALTER TABLE pr_bk_cursor_r22 RENAME TO pr_bk_cursor');
  const m7b = await S.recordCapture({ obs: [plain('r22-z', d5, 1)], seen: [], now: now6 });
  assert.deepEqual([m7b.ok, m7b.inserted], [true, 1], JSON.stringify(m7b));

  // 뒷정리 — 다음 연결이 보통 원장으로 열리게(열기가 색인을 다시 만든다)
  pdb._resetPeriodicDbForTest();
  const g = await conn();
  assert.ok(g.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'pr_bk_obs_pvd'").get(), '다시 열면 열기 경로의 스키마가 색인을 되살린다');
});

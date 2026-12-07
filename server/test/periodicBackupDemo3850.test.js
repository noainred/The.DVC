import './_isolateConfig.js';
/**
 * 정기 점검 보고 3절 '백업 성공 · 실패 현황' — 반증 4회차(2026-12-04 · 기준 main 7ca09598) 결함마다 재현으로 고정한다(점검 기록 docs/design/periodic-report/README.md §9.6).
 *  D   데모(목) 모드에서 쌓은 원장이 live 회차 3절에 섞였다(법인 행 · 실패 수 · 앞 기간 · 적재 시작 날 · 확정 대기) — 묶음(법인 · 백업)마다 데모 표지로 분리
 *      (사용자 결정 2026-12-07 '표지로 분리' · 옛 묶음은 '확실한 것만 분류')
 *  N1  칸 더하기의 ALTER 와 옛 줄 고치기가 따로 자동 커밋 — 부분 실패 · 경합에서 옛 줄 표시가 빠지거나 새 줄까지 표시됐다
 *  N3  대상 · 실행 없음의 하한 — XLSX 가 하한을 빈칸으로 · HTML 안내가 '빼고 센 수' 로 틀리게 말했다
 *  N4  'none' 의 원인 — HTML 이 원인을 가르지 않았다 · 원인 글을 고정하는 시험이 없었다
 *  N5  옛 줄 표시가 Veeam 날까지 확인 불가로 만들었다
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express from 'express';

const CFG = process.env.CONFIG_DIR;
Object.assign(process.env, { DATA_SOURCE: 'live', AUTH_ENABLED: 'false' });
delete process.env.CENTRAL_URL; delete process.env.CENTRAL_TOKEN;

const L = await import('../src/periodic/backupLedger.js');
const S = await import('../src/periodic/backupStore.js');
const SV = await import('../src/periodic/backupService.js');
const R = await import('../src/periodic/rules.js');
const RD = await import('../src/periodic/render.js');
const pdb = await import('../src/periodic/db.js');
const rs = await import('../src/runtime-settings.js');
const { setPeriodicProvider } = await import('../src/periodic/providers.js');
const { dayIndex, dayStartMs } = await import('../src/util/dayKey.js');

const H = 3_600_000;
const DAY = 86_400_000;
// 기준 시각 — 실제 시각에서 날 경계로 떨어뜨려 고정(docs/rules/common.md)
const D = dayIndex(Date.now()) - 20;
const T0 = dayStartMs(D);

const veeamVc = (id, at, vms, extra = {}) => ({ id, ...extra, veeam: { state: 'ok', at, vms: vms.map(([vm, lr, lrt]) => ({ id: `${id}:${vm}`, name: vm, lr, lrt, lb: lr === 'Success' ? lrt : null })) } });
async function db() { return pdb.getPeriodicDb(); }
const rowsOf = async (sql, ...a) => (await db()).prepare(sql).all(...a);
const cursorOf = async (product, vc) => (await db()).prepare('SELECT * FROM pr_bk_cursor WHERE product = ? AND vc = ?').get(product, vc);
const countOf = async (table, vc) => (await db()).prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE vc = ?`).get(vc).n;

/** 10분마다 관측을 from ~ to 동안(공급자 → 실제 captureBackups) — 하루에 실패 · 성공을 한 번씩 지어 낸다. */
async function runCaptures({ source, from, to, vcs, step = 30 * 60_000 }) {
  for (let t = from; t <= to; t += step) {
    const day = dayIndex(t);
    const at = t - 60_000;
    setPeriodicProvider('backup-observe', async () => ({ at, source, vcs: vcs.map((v) => (typeof v === 'function' ? v(day, at) : v)) }));
    const r = await SV.captureBackups({ now: t });
    assert.equal(r.action, 'ok', JSON.stringify((await SV.ledgerStatus()).last ?? r));
  }
}
const failDaily = (id, extra) => (day, at) => veeamVc(id, at, [['vm1', 'Failed', Math.min(at, dayStartMs(day) + 2 * H)], ['vm2', 'Success', Math.min(at, dayStartMs(day) + 3 * H)]], extra);

test('D 데모 분리 — 데모 관측은 데모 묶음 · live 는 데모 묶음을 읽지 않음 · 예제 id 충돌은 지우고 새로 · 데모는 실제 묶음을 건드리지 않음 · 정리는 표지만', async () => {
  // 1) 데모(목) 모드 — 목 vCenter 두 곳(vc-us-east 는 설치 예제 id 와 같다) 3일 관측
  rs.setDataSource('mock');
  await runCaptures({ source: 'mock', from: T0 + 30 * 60_000, to: T0 + 3 * DAY + 6 * H, vcs: [failDaily('vc-us-east'), failDaily('vc-br-sao')] });
  for (const vc of ['vc-us-east', 'vc-br-sao']) assert.equal((await cursorOf('veeam', vc)).demo, 1, `${vc} 는 데모 묶음`);
  const mockSec = await SV.backupSectionFor({ from: T0, to: T0 + 2 * DAY, now: T0 + 3 * DAY + 6 * H, settings: R.settingsOf({}) });
  assert.deepEqual(mockSec.corps.map((c) => c.vc).sort(), ['vc-br-sao', 'vc-us-east'], '데모 모드의 회차는 데모 묶음을 본다(데모 3절은 계속 쌓인다)');

  // 2) live 로 — 실제 vCenter 하나(vc-kr)만 관측. 회차는 데모 묶음을 읽지 않는다(법인 행 · 확정 대기 · 적재 시작 날)
  rs.setDataSource('live');
  const L0 = T0 + 4 * DAY;
  await runCaptures({ source: 'live', from: L0 + 30 * 60_000, to: L0 + 3 * DAY + 6 * H, vcs: [failDaily('vc-kr')] });
  const liveSec = await SV.backupSectionFor({ from: L0, to: L0 + 2 * DAY, now: L0 + 3 * DAY + 6 * H, settings: R.settingsOf({}) });
  assert.deepEqual(liveSec.corps.map((c) => c.vc), ['vc-kr'], `live 회차에 데모 법인이 없다(반증 4회차 D): ${liveSec.corps.map((c) => c.vc)}`);
  const sum = L.backupSummary(liveSec);
  assert.equal(sum.pending, 0, '데모 묶음의 날은 확정 대기로 세지 않는다');
  assert.equal(liveSec.firstDay, dayIndex(L0), '적재 시작 날은 live 묶음의 것(데모 적재가 앞당기지 않는다)');
  // 데모 기간과 겹치는 live 회차 — 데모 실패가 합계 · 실패 목록 · 앞 기간에 들어가지 않는다
  const overlap = await SV.backupSectionFor({ from: T0, to: L0 + 2 * DAY, now: L0 + 3 * DAY + 6 * H, settings: R.settingsOf({}) });
  assert.ok(overlap.corps.every((c) => c.vc === 'vc-kr'), JSON.stringify(overlap.corps.map((c) => c.vc)));
  assert.ok(!(overlap.fails || []).some((x) => /vc-us-east|vc-br-sao/.test(x.vc)), '데모 실패가 실패 목록에 없다');
  const info = await SV.ledgerStatus();
  assert.equal(info.db.firstDay, dayIndex(L0), '적재 상태의 시작 날도 live 묶음');
  assert.equal(info.db.hiddenSeries, 2, '숨긴 데모 묶음 수를 싣는다');
  // VM 단위(연속 실패 · 마지막 성공 · 주간 줄무늬)도 지금 모드의 묶음만 — live 는 데모 VM 의 실패 줄을 보지 않는다
  const keys = ['veeam|vc-us-east:vm1', 'veeam|vc-us-east:vm2'];
  const fLive = await S.vmFacts(keys, { mockMode: false });
  const fMock = await S.vmFacts(keys, { mockMode: true });
  assert.deepEqual([fLive.get(keys[0]).runs.length, fLive.get(keys[0]).streak, fLive.get(keys[1]).lastOkAt], [0, 0, null], 'live 는 데모 줄을 보지 않는다');
  assert.ok(fMock.get(keys[0]).runs.length > 0 && fMock.get(keys[0]).streak > 0 && fMock.get(keys[1]).lastOkAt > 0, '데모 모드는 데모 줄을 본다');
  const dLive = await S.vmDayStates(keys, D, D + 3, { mockMode: false });
  const dMock = await S.vmDayStates(keys, D, D + 3, { mockMode: true });
  assert.deepEqual(dLive.get(keys[0]), [], 'live 줄무늬에 데모 날이 없다');
  assert.ok(dMock.get(keys[0]).length > 0);

  // 3) 실제 vCenter 가 예제 id(vc-us-east)를 쓴다 — 첫 live 관측이 데모 묶음을 지우고 새로 시작한다(데모 값 · 커서를 이어 받지 않는다)
  const demoObs = await countOf('pr_bk_obs', 'vc-us-east');
  assert.ok(demoObs > 0);
  const L1 = L0 + 3 * DAY + 7 * H;
  await runCaptures({ source: 'live', from: L1, to: L1 + 2 * 30 * 60_000, vcs: [failDaily('vc-kr'), (day, at) => veeamVc('vc-us-east', at, [['vm9', 'Success', at - H]])] });
  const c2 = await cursorOf('veeam', 'vc-us-east');
  assert.equal(c2.demo, 0, '실제 묶음으로 새로 시작');
  assert.equal(c2.first_day, dayIndex(L1), '적재 시작 날은 실제 관측의 날(데모 첫날이 아니다)');
  const left = await rowsOf("SELECT vm FROM pr_bk_obs WHERE vc = 'vc-us-east'");
  assert.deepEqual([...new Set(left.map((r) => r.vm))], ['vc-us-east:vm9'], `데모 관측 줄은 지웠다: ${JSON.stringify(left.slice(0, 3))}`);
  assert.equal(await countOf('pr_bk_day', 'vc-us-east'), 0, '데모 확정 줄도 지웠다');

  // 4) 다시 데모로 — 데모 관측이 실제 묶음(vc-kr · vc-us-east)을 만나면 건드리지 않는다
  rs.setDataSource('mock');
  const kr0 = await cursorOf('veeam', 'vc-kr');
  const krObs0 = await countOf('pr_bk_obs', 'vc-kr');
  const M2 = L1 + 2 * H;
  await runCaptures({ source: 'mock', from: M2, to: M2 + 30 * 60_000, vcs: [failDaily('vc-kr'), failDaily('vc-us-east')] });
  const kr1 = await cursorOf('veeam', 'vc-kr');
  assert.deepEqual({ ...kr1 }, { ...kr0 }, '실제 묶음의 커서(마지막 시각 · 본 시각 · 표지)를 바꾸지 않는다');
  assert.equal(await countOf('pr_bk_obs', 'vc-kr'), krObs0, '실제 묶음에 데모 관측 줄을 넣지 않는다');
  // 데모 모드의 적재 상태는 데모 묶음 기준(시작 날 · 숨긴 묶음 = 실제 vc-kr · vc-us-east)
  const mInfo = (await SV.ledgerStatus()).db;
  assert.deepEqual([mInfo.firstDay, mInfo.hiddenSeries], [D, 2], `데모 모드 적재 상태: ${JSON.stringify(mInfo)}`);

  // 5) live 의 데모 정리 — 표지가 1 인 묶음만 지운다(vc-br-sao) · 실제 묶음은 그대로 · 데모 모드에서는 지우지 않는다
  assert.equal(await SV.purgeDemoLedger(), 0, '데모 모드에서는 지우지 않는다');
  rs.setDataSource('live');
  const before = { kr: await countOf('pr_bk_obs', 'vc-kr'), us: await countOf('pr_bk_obs', 'vc-us-east') };
  const n = await SV.purgeDemoLedger();
  assert.ok(n > 0, `지운 줄 ${n}`);
  for (const t of ['pr_bk_obs', 'pr_bk_seen', 'pr_bk_day', 'pr_bk_cursor']) assert.equal(await countOf(t, 'vc-br-sao'), 0, `${t} 의 데모 묶음을 지웠다`);
  assert.deepEqual({ kr: await countOf('pr_bk_obs', 'vc-kr'), us: await countOf('pr_bk_obs', 'vc-us-east') }, before, '실제 묶음은 그대로');
  assert.equal(await SV.purgeDemoLedger(), 0, '두 번째 정리는 지울 것이 없다(몇 번 돌아도 안전)');
});

test('D 옛 묶음(표지 전 판) — 첫 관측이 가른다: 데모 모드이고 그 관측에 실린 묶음만 데모 · 나머지 실제 · live 첫 관측은 모두 실제', async () => {
  const conn = await db();
  const put = (vc, product = 'veeam') => conn.prepare('INSERT INTO pr_bk_cursor(product, vc, last_at, first_day, sealed_to, active_at, src, demo) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL)')
    .run(product, vc, T0, D, D - 1, T0);
  put('old-mock'); put('old-real'); put('old-live');
  // 판정은 순수 함수 하나(reconcileSeries) — 데모 관측에 실린 old-mock 만 데모
  const plan = S.reconcileSeries([{ product: 'veeam', vc: 'old-mock', demo: null }, { product: 'veeam', vc: 'old-real', demo: null }],
    [['veeam', 'old-mock']], { mockCapture: true, demoOf: () => true });
  assert.deepEqual(plan.legacy, [['veeam', 'old-mock', 1], ['veeam', 'old-real', 0]]);
  assert.deepEqual(plan.drop, []); assert.deepEqual([...plan.skip], []);
  // live 관측의 옛 묶음은 실제(0) — 데모로 지우지 않는다(사용자 결정 '확실한 것만')
  const p2 = S.reconcileSeries([{ product: 'veeam', vc: 'old-live', demo: null }], [['veeam', 'old-live']], { mockCapture: false, demoOf: () => false });
  assert.deepEqual(p2.legacy, [['veeam', 'old-live', 0]]);
  // 실제 DB — 데모 관측(old-mock 만 실림) 뒤 표지가 갈린다
  rs.setDataSource('mock');
  const at = T0 + 30 * DAY;
  setPeriodicProvider('backup-observe', async () => ({ at: at - 60_000, source: 'mock', vcs: [veeamVc('old-mock', at - 60_000, [['vm1', 'Success', at - H]])] }));
  assert.equal((await SV.captureBackups({ now: at })).action, 'ok');
  assert.equal((await cursorOf('veeam', 'old-mock')).demo, 1);
  assert.equal((await cursorOf('veeam', 'old-real')).demo, 0);
  assert.equal((await cursorOf('veeam', 'old-live')).demo, 0, '그 관측에 실리지 않은 옛 묶음은 실제');
  rs.setDataSource('live');
  // 가르기 전에는 양쪽에 보인다(옛 판 그대로) — 가른 뒤에는 한쪽만
  assert.equal(S.seriesVisible({ demo: null }, false), true); assert.equal(S.seriesVisible({ demo: null }, true), true);
  assert.equal(S.seriesVisible({ demo: 1 }, false), false); assert.equal(S.seriesVisible({ demo: 0 }, true), false);
});

test('D auto 모드의 목 채움 vCenter — Veeam 짝은 실제 묶음에 섞지 않는다(건너뜀) · Bareos 원장(실제 자료)은 쌓는다', async () => {
  rs.setDataSource('auto');
  const t1 = T0 + 40 * DAY;
  const bareos = (at) => ({ mapped: true, resultsKnown: true, partial: false, state: 'ok', at, jobs: [{ vmId: 'vc-auto:b1', vmName: 'b1', enabled: true, runs: [{ jobid: 7, status: 'T', endedAt: at - H }] }] });
  setPeriodicProvider('backup-observe', async () => ({ at: t1 - 60_000, source: 'auto', vcs: [{ ...veeamVc('vc-auto', t1 - 60_000, [['vm1', 'Success', t1 - H]]), bareos: bareos(t1 - 60_000) }] }));
  assert.equal((await SV.captureBackups({ now: t1 })).action, 'ok');
  const v0 = await cursorOf('veeam', 'vc-auto');
  assert.equal(v0.demo, 0, '실제 vCenter 의 실제 관측 — 실제 묶음');
  // 수집이 끊겨 목으로 채운다(store.js pushSite mock:true) — Veeam 짝은 가짜다(목 VM ↔ 실제 결과)
  const t2 = t1 + H;
  setPeriodicProvider('backup-observe', async () => ({ at: t2 - 60_000, source: 'auto', vcs: [{ ...veeamVc('vc-auto', t2 - 60_000, [['mockvm', 'Failed', t2 - H]], { mock: true }), bareos: bareos(t2 - 60_000) }] }));
  assert.equal((await SV.captureBackups({ now: t2 })).action, 'ok');
  assert.deepEqual({ ...(await cursorOf('veeam', 'vc-auto')) }, { ...v0 }, '실제 Veeam 묶음을 건드리지 않는다');
  assert.equal((await rowsOf("SELECT COUNT(*) AS n FROM pr_bk_obs WHERE vm = 'vc-auto:mockvm'"))[0].n, 0, '목 VM 관측을 넣지 않는다');
  assert.ok((await cursorOf('bareos', 'vc-auto')).active_at >= t2, 'Bareos 묶음은 계속 쌓는다');
  rs.setDataSource('live');
});

test('D 데모 정리 단계 — purge.js 기본 단계에 원장 정리가 있고 live 정리가 데모 묶음을 지운다(실제 단계 목록)', async () => {
  const P = await import('../src/mock/demo/purge.js');
  const keys = (await P._defaultStepsForTest(() => false)).map(([k]) => k);
  assert.ok(keys.includes('periodicBackup'), keys.join(','));
  rs.setDataSource('mock');
  const t = T0 + 50 * DAY;
  setPeriodicProvider('backup-observe', async () => ({ at: t - 60_000, source: 'mock', vcs: [veeamVc('vc-purge', t - 60_000, [['vm1', 'Failed', t - H]])] }));
  assert.equal((await SV.captureBackups({ now: t })).action, 'ok');
  assert.equal((await cursorOf('veeam', 'vc-purge')).demo, 1);
  rs.setDataSource('live');
  const r = await P.purgeDemoSeedsIfLive({ force: true });
  assert.ok(r.by?.periodicBackup > 0, JSON.stringify(r));
  assert.equal(await countOf('pr_bk_cursor', 'vc-purge'), 0);
  assert.equal(await countOf('pr_bk_obs', 'vc-purge'), 0);
});

test('N1 · N5 칸 더하기 — 칸마다 쓰기 잠금 트랜잭션 하나(부분 실패는 되돌림 · 그 사이 다른 연결은 쓰지 못함) · 옛 줄 표시는 Veeam 빼고', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const dir = fs.mkdtempSync(path.join(CFG, 'n1-'));
  const file = path.join(dir, 'periodic.db');
  const old = new DatabaseSync(file);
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
  assert.ok(cols('pr_bk_seen').includes('lossy') && cols('pr_bk_cursor').includes('src') && cols('pr_bk_cursor').includes('demo'));
  const lossy = Object.fromEntries(real.prepare("SELECT product, lossy FROM pr_bk_seen WHERE vc = 'a'").all().map((r) => [r.product, r.lossy]));
  assert.deepEqual(lossy, { bareos: 1, clone: 1, veeam: 0 }, 'Veeam 은 max_gap 이 같은 판정을 하므로 표시하지 않는다(반증 4회차 N5)');
  assert.equal(real.prepare("SELECT demo FROM pr_bk_cursor").all().length, 0);
  // ③ 다시 불러도 아무것도 하지 않는다(트랜잭션을 열지 않는다)
  const calls = []; pdb.addBackupColumns({ prepare: (sql) => real.prepare(sql), exec: (sql) => { calls.push(sql); return real.exec(sql); } });
  assert.deepEqual(calls, []);
  // ④ 빠른 확인(잠금 밖) 뒤 잠금을 잡는 사이 다른 프로세스가 칸을 더하고 옛 줄을 고쳤다 — 잠금 안에서 다시 보고 아무것도 하지 않는다(ALTER · UPDATE 없음)
  const f2 = path.join(dir, 'race.db');
  const r0 = new DatabaseSync(f2);
  r0.exec("CREATE TABLE pr_bk_seen (product TEXT, vc TEXT, day INTEGER, max_gap INTEGER); CREATE TABLE pr_bk_cursor (product TEXT, vc TEXT, src TEXT, demo INTEGER); INSERT INTO pr_bk_seen VALUES ('veeam', 'z', 1, 0);");
  const r1 = new DatabaseSync(f2);
  const seq = [];
  pdb.addBackupColumns({ prepare: (sql) => r0.prepare(sql), exec: (sql) => {
    if (sql === 'BEGIN IMMEDIATE' && !seq.length) { r1.exec('ALTER TABLE pr_bk_seen ADD COLUMN lossy INTEGER NOT NULL DEFAULT 0'); r1.exec("UPDATE pr_bk_seen SET lossy = 7"); }
    seq.push(sql.split(' ').slice(0, 2).join(' ')); return r0.exec(sql);
  } });
  assert.deepEqual(seq, ['BEGIN IMMEDIATE', 'COMMIT'], `잠금 안에서 다시 보고 건너뛴다: ${seq}`);
  assert.equal(r0.prepare('SELECT lossy FROM pr_bk_seen').get().lossy, 7, '다른 프로세스가 고친 값을 다시 고치지 않는다');
  r0.close(); r1.close();
  // ⑤ 'duplicate column'(잠금 안에서는 생기지 않지만)은 이미 더해진 것으로 — 다른 오류는 던진다
  const dup = { prepare: () => ({ all: () => [] }), exec: (sql) => { if (/^ALTER/.test(sql)) throw new Error('duplicate column name: lossy'); } };
  assert.doesNotThrow(() => pdb.addBackupColumns(dup));
  const bad = { prepare: () => ({ all: () => [] }), exec: (sql) => { if (/^ALTER/.test(sql)) throw new Error('disk I/O error'); } };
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

test('N4 견줄 쌍이 없음의 원인 — 메일 · 채널 · HTML 이 같은 원인 글(적재 없음 · 일부만 적재 · 확인 불가 날)', () => {
  const base = { id: 'D-y', kind: 'weekly', periodFrom: T0, periodTo: T0 + 2 * DAY, periodLabel: 'x', generatedAt: T0, status: 'done', items: [], corps: [], counts: {}, overall: 'ok' };
  const rowsCur = [
    { day: D, product: 'veeam', vc: 'a', status: 'known', targets: 10, ended: 10, ok: 9, warn: 0, fail: 1, norun: 0 },
    { day: D + 1, product: 'veeam', vc: 'a', status: 'known', targets: 10, ended: 10, ok: 10, warn: 0, fail: 0, norun: 0 },
  ];
  const known = (day) => ({ day, product: 'veeam', vc: 'a', status: 'known', targets: 10, ended: 10, ok: 10, warn: 0, fail: 0, norun: 0 });
  const cases = [
    ['적재 없음', [], /앞 기간 적재 없음\(적재 전이거나 보관 기간 밖\)/],
    ['일부만 적재', [known(D - 1)], /앞 기간은 1 \/ 2일만 적재됨\(나머지는 적재 전이거나 보관 기간 밖\)/],
    ['확인 불가 날', [known(D - 2), { day: D - 1, product: 'veeam', vc: 'a', status: 'unknown' }], /두 기간 모든 날을 안 법인 · 백업이 없음\(확인 불가인 날이 있음\)/],
  ];
  for (const [name, prevDayRows, re] of cases) {
    const sec = L.buildBackupSection({ days: [D, D + 1], prevDays: [D - 2, D - 1], dayRows: rowsCur, vmRows: [], prevDayRows, products: ['veeam'] });
    const s = L.backupSummary(sec);
    assert.equal(L.prevMode(s), 'none', name);
    assert.match(L.prevNoneCause(s), re, name);
    assert.match(RD.backupLine(sec), re, `메일 — ${name}`);
    assert.match(RD.backupChat(sec), re, `채널 — ${name}`);
    const html = RD.renderReportHtml({ ...base, backup: sec }, {});
    assert.match(html, new RegExp(`앞 기간과 수를 견주지 않았습니다 — ${re.source}`), `HTML 도 원인을 가른다(반증 4회차 N4) — ${name}`);
  }
});

test('D 실제 공급자(backupObserveData) — 스냅샷의 데이터 소스와 auto 목 채움 표지를 싣는다 · 그 관측은 데모 묶음으로', async () => {
  const { store } = await import('../src/store.js');
  const { periodicProvider } = await import('../src/periodic/providers.js');
  // 실제 공급자를 다시 등록한다(앞 시험이 지어 낸 공급자를 걷어 낸다 — 라우트 등록은 빈 라우터에)
  setPeriodicProvider('backup-observe', null);
  const { registerBackupStatus } = await import('../src/routes/api/veeam.js');
  registerBackupStatus(express.Router());
  assert.ok(periodicProvider('backup-observe'), '시험 전제: 실제 공급자');
  const vcFile = path.join(CFG, 'vcenters.json');
  fs.writeFileSync(vcFile, JSON.stringify({ vcenters: [{ id: 'vc-jp-east', name: 'JP East', host: 'https://127.0.0.1:1', username: 'u', password: 'p' }] }));
  try {
    rs.setDataSource('mock');
    await store.refresh();
    const m = await periodicProvider('backup-observe')();
    assert.equal(m.source, 'mock', '데모 모드 스냅샷의 데이터 소스를 싣는다');
    rs.setDataSource('auto');
    const now = Date.now();
    store.vcLast.set('vc-jp-east', now);
    store.vcCache.set('vc-jp-east', { ok: false, vc: {}, err: { message: 'timeout' }, at: now });
    await store.refresh();
    assert.equal(store.get().vcenters.find((x) => x.id === 'vc-jp-east')?.mock, true, '시험 전제: 목으로 채운 vCenter');
    const a = await periodicProvider('backup-observe')();
    assert.equal(a.source, 'auto');
    const v = (a.vcs || []).find((x) => x.id === 'vc-jp-east');
    assert.equal(v?.mock, true, `목 채움 표지를 싣는다(반증 4회차 D — auto 모드): ${JSON.stringify(Object.keys(v || {}))}`);
    // 시험 설치본에는 Veeam 연결이 없어 목 채움 vCenter 의 Veeam 이 'unlinked' 다 — 실제 공급자 출력 그대로에 Veeam 결과만 끼워 적재까지 잇는다
    const at = Date.now() - 60_000;
    setPeriodicProvider('backup-observe', async () => ({ ...a, vcs: a.vcs.map((x) => (x.id === 'vc-jp-east' ? { ...x, veeam: veeamVc(x.id, at, [['vm1', 'Failed', at - H]]).veeam } : x)) }));
    assert.equal((await SV.captureBackups({ now: Date.now() })).action, 'ok');
    assert.equal((await cursorOf('veeam', 'vc-jp-east'))?.demo, 1, `목 채움 vCenter 의 Veeam 묶음은 데모: ${JSON.stringify((await SV.ledgerStatus()).last)}`);
  } finally {
    rs.setDataSource('live');
    fs.rmSync(vcFile, { force: true });
  }
});

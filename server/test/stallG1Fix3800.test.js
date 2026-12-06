/**
 * v3.80 — 2026-12-05 7분 측정(g1 · 프로파일 p1)이 기동 뒤 200ms 를 넘긴 멈춤으로 귀속한 네 경로의 회귀 시험.
 *   A 게스트 디스크 collectAndStore — 데모 합성(동기) → 커밋이 마이크로태스크로만 이어져 폴러 pool 의 vCenter 들이 한 덩어리였다(기동 100초 249ms).
 *   B 통신 점검 insertResults — 한 주기 수백 건이 트랜잭션 하나 · 데모 엣지 보고가 엣지마다 양보 없이 이어졌다(기동 95초 170ms).
 *   C OS 스캔 — 대상 선별(VM 마다 Tools 보고 판정) · 데모 합성이 전 vCenter 동기 한 덩어리 · 운영도 대상 없는 vCenter 가 이어지면 같았다(기동 74초 271ms).
 *   D 로그 DB insertManyAsync · Veeam 전용 DB ingestAsync — 행 수(1,000 · 2,000) 조각이라 큰 DB 에서 조각 하나가 약 80ms 였다(기동 41초 200ms).
 * 각 시험은 '양보가 실제로 일어나는가'(setImmediate 탐침 · 조각 수)를 결정적으로 본다 — 수정 전 코드는 탐침이 끼어들 틈이 없다.
 */
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const CFG = process.env.CONFIG_DIR;
fs.mkdirSync(CFG, { recursive: true });
// C(운영 경로)가 읽는 vCenter 등록부 — 직접 수집 대상 3곳(비밀번호 없음: 대상 VM 이 없어 접속하지 않는다).
fs.writeFileSync(path.join(CFG, 'vcenters.json'), JSON.stringify({ vcenters: ['vc-a', 'vc-b', 'vc-c'].map((id) => ({ id, name: id.toUpperCase(), host: `${id}.example.test` })) }));

const { store } = await import('../src/store.js');
const { setDataSource } = await import('../src/runtime-settings.js');
const GD = await import('../src/guestdisk/service.js');
const GDB = await import('../src/guestdisk/db.js');
const LC = await import('../src/linkcheck/db.js');
const OS = await import('../src/inventory/osScanner.js');
const { getLogsDb } = await import('../src/logs/db.js');
const { getSnapDb } = await import('../src/veeam/snapDb.js');
const { _turnStats } = await import('../src/util/timeSlice.js');

const quiet = () => { const o = { log: console.log, warn: console.warn }; console.log = () => {}; console.warn = () => {}; return () => { console.log = o.log; console.warn = o.warn; }; };

function vmsOf(vcId, n, { on = true } = {}) {
  return Array.from({ length: n }, (_, i) => ({
    id: `${vcId}:vm-${i}`, vcenterId: vcId, name: `${vcId}-vm${i}`,
    powerState: on ? 'POWERED_ON' : 'POWERED_OFF', toolsStatus: on ? 'RUNNING' : 'NOT_RUNNING',
    guestOS: i % 2 ? 'Microsoft Windows Server 2019 (64-bit)' : 'Red Hat Enterprise Linux 9 (64-bit)', storageGB: 120 + i, host: `${vcId}-esx1`, cluster: 'c1',
  }));
}
function setSnap({ source, vcs, perVc, on = true }) {
  store.snapshot = { source, generatedAt: Date.now(), vcenters: vcs.map((id) => ({ id, name: id.toUpperCase(), status: 'ok' })),
    hosts: [], vms: vcs.flatMap((id) => vmsOf(id, perVc, { on })), datastores: [], networks: [], alarms: [] };
}
/** 탐침 — setImmediate 를 계속 다시 걸며 루프가 몇 바퀴 돌았는지 센다. stop() 이 센 수를 돌려준다. */
function tickProbe() {
  let ticks = 0; let done = false;
  const loop = () => { if (done) return; ticks++; setImmediate(loop); };
  setImmediate(loop);
  return () => { done = true; return ticks; };
}

test('A 게스트 디스크 — collectAndStore 는 합성(수집)과 커밋 사이에서 루프 한 바퀴 양보한다(먼저 걸어 둔 setImmediate 가 커밋 전 상태를 본다)', async () => {
  const unq = quiet();
  try {
    setSnap({ source: 'mock', vcs: ['vc-a'], perVc: 30 });
    await GD.collectAndStore('vc-a');   // 데모 백필(30일) + 첫 커밋
    const t1 = await GDB.lastCollectTs(['vc-a']);
    assert.ok(Number.isFinite(t1) && t1 > 0, '첫 커밋이 들어가 있어야 한다');
    await new Promise((r) => setTimeout(r, 5));   // 다음 커밋 시각이 t1 과 다르게
    let seen = null;
    setImmediate(() => { GDB.lastCollectTs(['vc-a']).then((t) => { seen = t; }); });
    const r = await GD.collectAndStore('vc-a');
    assert.equal(r.commit?.ok, true, JSON.stringify(r.commit));
    const t2 = await GDB.lastCollectTs(['vc-a']);
    assert.ok(t2 > t1, `두 번째 커밋 시각(${t2})이 첫 커밋(${t1})보다 뒤`);
    assert.equal(seen, t1, `커밋 전에 루프가 한 바퀴 돌아야 한다 — 탐침이 본 시각 ${seen} (첫 커밋 ${t1} · 둘째 ${t2})`);
  } finally { unq(); }
});

function lcResult(id, ts, { ok = true, summary = '정상' } = {}) {
  return { link: { id }, ts, verdict: { ok, phase: ok ? '' : 'tcp', failKind: ok ? '' : 'refused', reached: ok ? 'http' : 'dns', totalMs: ok ? 42 : null },
    steps: { dns: { ms: 1 }, tcp: { ms: 2 } }, summary };
}

test('B 통신 점검 — insertResults 는 조각 트랜잭션(조각 사이 양보) · 결과는 한 번에 넣은 것과 같다', async () => {
  LC._setInsertSliceMsForTest(0);   // 결과마다 한 조각(경계를 결정적으로)
  try {
    const ts = Date.now() - 60_000;
    const list = Array.from({ length: 12 }, (_, i) => lcResult(`lnk-b${i}`, ts, { ok: i % 3 !== 0 }));
    const stop = tickProbe();
    const r = await LC.insertResults(list, { byNode: 'central' });
    const ticks = stop();
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.inserted, 12);
    assert.equal(r.chunks, 12, `결과마다 한 조각(${r.chunks})`);
    assert.ok(ticks >= 10, `조각 사이마다 루프가 돌아야 한다(탐침 ${ticks}회) — 한 트랜잭션이면 0`);
    assert.equal(r.events, 12, '첫 점검은 성공 · 실패 모두 사건 1건(first · fail-start)');
    const latest = (await LC.latestAll()).filter((x) => String(x.link_id).startsWith('lnk-b'));
    assert.equal(latest.length, 12);
    // 같은 보고를 다시 넣으면 전부 중복 — 롤업 · 최신값 · 사건을 다시 세지 않는다
    const again = await LC.insertResults(list, { byNode: 'central' });
    assert.equal(again.inserted, 0); assert.equal(again.duplicates, 12); assert.equal(again.events, 0);
    const d = await LC.dailyOf({ linkId: 'lnk-b1', days: 3 });
    assert.equal(d.reduce((a, x) => a + x.n, 0), 1, '일 롤업 n 은 한 번');
  } finally { LC._setInsertSliceMsForTest(null); }
});

test('B 통신 점검 — 조각 하나가 실패하면 그 조각만 되돌리고 멈춘다(앞 조각은 들어감 · 개수는 COMMIT 된 것만) · 다시 넣으면 나머지만 들어가고 두 번 세지 않는다', async () => {
  LC._setInsertSliceMsForTest(0);
  try {
    const ts = Date.now() - 120_000;
    const list = Array.from({ length: 5 }, (_, i) => lcResult(`lnk-f${i}`, ts));
    const bad = { ...list[3], summary: { toString() { throw new Error('요약 직렬화 실패(주입)'); } } };
    const r = await LC.insertResults([list[0], list[1], list[2], bad, list[4]], { byNode: 'central' });
    assert.equal(r.ok, false);
    assert.equal(r.inserted, 3, `앞 세 조각만 들어갔다(${r.inserted}) — 되돌린 조각을 세지 않는다`);
    assert.match(r.error, /주입/);
    const have = new Set((await LC.latestAll()).map((x) => x.link_id));
    assert.ok(have.has('lnk-f2') && !have.has('lnk-f3') && !have.has('lnk-f4'), '실패한 조각과 그 뒤는 쓰지 않는다');
    const retry = await LC.insertResults(list, { byNode: 'central' });
    assert.equal(retry.ok, true);
    assert.equal(retry.inserted, 2); assert.equal(retry.duplicates, 3);
    for (const id of ['lnk-f0', 'lnk-f3']) {
      const d = await LC.dailyOf({ linkId: id, days: 3 });
      assert.equal(d.reduce((a, x) => a + x.n, 0), 1, `${id} 일 롤업 n 은 한 번`);
    }
  } finally { LC._setInsertSliceMsForTest(null); }
});

test('C OS 스캔(데모) — vCenter 마다 루프 한 바퀴 양보 · 한 vCenter 안의 합성도 시간 기준 양보', async () => {
  const unq = quiet();
  try {
    assert.equal(setDataSource('mock').ok, true);
    setSnap({ source: 'mock', vcs: ['vc-a', 'vc-b', 'vc-c'], perVc: 20 });
    const stop = tickProbe();
    const r = await OS.runOsScanNow('', { trigger: 'manual' });
    const ticks = stop();
    assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300));
    assert.equal(r.demo, true);
    assert.ok(ticks >= 3, `vCenter 3곳마다 루프가 돌아야 한다(탐침 ${ticks}회) — 동기 한 덩어리면 0`);
    // 한 vCenter 안 — 간격을 아주 작게 하면 합성 VM 마다 양보한다(공용 차례 줄의 깨운 수로 센다)
    OS._setDemoScanSliceMsForTest(0.0001);
    setSnap({ source: 'mock', vcs: ['vc-a'], perVc: 40 });
    const w0 = _turnStats().wakes;
    const r2 = await OS.runOsScanNow('vc-a', { trigger: 'manual' });
    const wakes = _turnStats().wakes - w0;
    assert.equal(r2.ok, true);
    assert.ok(r2.found > 0, `합성 대상이 있어야 한다(${r2.found})`);
    assert.ok(wakes >= r2.found, `대상 VM 마다 양보(깨운 수 ${wakes} · 대상 ${r2.found})`);
  } finally { OS._setDemoScanSliceMsForTest(null); unq(); }
});

test('C OS 스캔(운영 경로) — 대상이 없는 vCenter 가 이어져도 vCenter 마다 루프 한 바퀴 양보한다', async () => {
  const unq = quiet();
  try {
    assert.equal(setDataSource('live').ok, true);
    setSnap({ source: 'live', vcs: ['vc-a', 'vc-b', 'vc-c'], perVc: 15, on: false });   // 전원 꺼짐 — 대상 0(접속하지 않는다)
    const stop = tickProbe();
    const r = await OS.runOsScanNow('', { trigger: 'manual' });
    const ticks = stop();
    assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300));
    assert.notEqual(r.demo, true, '운영 경로여야 한다');
    assert.ok(ticks >= 3, `vCenter 3곳마다 루프가 돌아야 한다(탐침 ${ticks}회)`);
  } finally { setDataSource('mock'); unq(); }
});

test('D 로그 DB — insertManyAsync 는 안전 지점(100행)을 시간 기준으로 모은 트랜잭션 · 트랜잭션은 chunkRows 행을 넘지 않는다 · 결과는 insertMany 와 같다', async () => {
  const db = await getLogsDb();
  assert.ok(db && typeof db.insertManyAsync === 'function');
  const T0 = Date.now() - 5 * 86_400_000;
  const mk = (vc, n) => Array.from({ length: n }, (_, i) => ({ vcenterId: vc, key: `${vc}-${i}`, ts: T0 + i * 1000, severity: 'info', type: 'TaskEvent', user: 'u', entity: `vm-${i % 50}`, message: `m${i}` }));
  // 시간 상한 0 → 안전 지점마다 한 트랜잭션(1,000행 = 10조각) — 예전 행 수 조각(1,000행)이면 1조각
  const stop = tickProbe();
  const a = await db.insertManyAsync(mk('vc-d1', 1000), { yieldMs: 0 });
  const ticks = stop();
  assert.equal(a.inserted, 1000);
  assert.equal(a.chunks, 10, `안전 지점(100행)마다 한 트랜잭션(${a.chunks})`);
  assert.ok(ticks >= 8, `트랜잭션 사이마다 루프가 돌아야 한다(탐침 ${ticks}회)`);
  // 시간 상한이 아주 커도 트랜잭션은 chunkRows(300 → 안전 지점 3개) 행에서 끝난다
  const b = await db.insertManyAsync(mk('vc-d2', 1000), { yieldMs: 1e9, chunkRows: 300 });
  assert.equal(b.inserted, 1000);
  assert.equal(b.chunks, 4, `300행씩(마지막 100행) — ${b.chunks}`);
  // 같은 결과 — 동기판(insertMany)과 행 수 · 내용
  db.insertMany(mk('vc-d3', 1000));
  const q = (vc) => db.query({ vcenterId: vc }, 5_000, 0).map((x) => `${x.ts}|${x.entity}|${x.message}`);
  assert.deepEqual(q('vc-d1').map((s) => s), q('vc-d3'));
  // 중복은 세지 않는다(INSERT OR IGNORE)
  const again = await db.insertManyAsync(mk('vc-d1', 1000));
  assert.equal(again.inserted, 0);
});

test('D Veeam 전용 DB — ingestAsync 기본 조각은 250행 이하(예전 2,000행)', async () => {
  const db = await getSnapDb();
  assert.ok(db);
  const T0 = Date.now() - 3 * 3_600_000;
  const rows = Array.from({ length: 1_200 }, (_, i) => ({ vcenterId: 'ing-g1', ts: T0 + i * 1000, severity: 'info', type: 'TaskEvent', user: 'CORP\\svc-veeam', entity: `vm-${i % 100}`, message: `Task: Create virtual machine snapshot #${i}` }));
  const orig = db.ingest;
  const sizes = [];
  db.ingest = (list, opt) => { sizes.push(list.length); return orig.call(db, list, opt); };
  try {
    const n = await db.ingestAsync(rows);
    assert.equal(n, 1_200);
  } finally { db.ingest = orig; }
  assert.ok(sizes.length >= 5, `조각 수 ${sizes.length}`);
  assert.ok(Math.max(...sizes) <= 250, `가장 큰 조각 ${Math.max(...sizes)}행`);
});

test('B 통신 점검(데모) — 데모 엣지 보고는 엣지마다 루프 한 바퀴 양보한다(소스 고정 — 운영 엣지 보고는 HTTP 로 따로 온다)', async () => {
  const { stripComments } = await import('./_stripComments.js');
  const src = stripComments(fs.readFileSync(new URL('../src/linkcheck/poller.js', import.meta.url), 'utf8'));
  const m = src.match(/async function demoEdgeReports\(.*\) \{\n([\s\S]*?)\n\}/);   // 매개변수에 Date.now() 괄호가 있다 — 줄 끝까지
  assert.ok(m, 'demoEdgeReports 본문을 찾아야 한다');
  const loop = m[1].match(/for \(const c of loadCollectors\(\)\.filter\(isDemoCollector\)\) \{([\s\S]*?)\n {2}\}/);
  assert.ok(loop, '엣지 반복문을 찾아야 한다');
  assert.match(loop[1], /await putEdgeLinkReport\([\s\S]*\);\s*await yieldTurn\(\);\s*$/, '엣지 보고마다 적재 뒤 양보');
});

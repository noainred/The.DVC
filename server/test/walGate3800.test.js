import './_isolateConfig.js';
/**
 * v3.80 2차 — 쓰기 차례(util/walCheckpointer.js walWriteTurn) 배선과 반증 F1~F6 회귀 고정(2026-12-04 재측정: 기동 31초 WAL 헤더 fsync 197~252ms ·
 * 데모 74초 CVP 저장 조각 160~208ms).
 *   ① runSlicedTxn — 대수 상한(maxItems) · 조각마다 차례를 얻고 COMMIT/ROLLBACK 뒤 같은 동기 구간에서 놓는다(실패해도)
 *   ② chunkedDelete — 조각마다 차례 · 던져도 놓는다 · 조각 시간은 차례를 얻은 뒤부터
 *   ③ 운영 배선(소스) — 워커 체크포인트 DB 5개의 주 스레드 쓰기 경로가 모두 차례를 거친다(3차: 스토리지 이력 · CVP 추가)
 *   ④ iDRAC 비동기 적재 — 차례를 거치고 최신값 캐시도 갱신한다(`...db` 펼침만으로는 캐시를 건너뛴다)
 *   ⑤ CVP saveDevices — 시간 조각 + 대수 상한 · 조각 크기와 무관하게 같은 결과
 *   ⑥ 원자적 비동기 쓰기 — 조각 배열(반증 F2) · '.atmp-' 표지와 다른 pid 임시 파일 청소(반증 F5) · SAN 스냅샷이 기동 때 치운다
 *   ⑦ 체크포인트 워커 — 벽시계가 뒤로 가도 멈추지 않는다(반증 F1 — 자식 프로세스에서 워커의 Date.now 를 되감는다)
 *   ⑧ 파일별 멈춤 신호(반증 F3) · 늦게 온 옛 등록 답 무시(반증 F4)
 *   ⑨ 디스크 점검 — 양보 뒤 멈춤 재확인(반증 F6)
 *   ⑩ 3차(2026-12-04 깨끗한 측정 — CVP 저장 COMMIT 211~223ms 2/2) — 스토리지 이력 · CVP 쓰기는 워커가 쥔 동안 기다리고 놓으면 적재한다(동작)
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { stripComments } from './_stripComments.js';

let sqlite = true; try { await import('node:sqlite'); } catch { sqlite = false; }
const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(HERE, '../src');
const src = (f) => stripComments(fs.readFileSync(path.join(SRC, f), 'utf8'));
const DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'walgate-'));
const W = await import('../src/util/walCheckpointer.js');
const { openSqlite } = await import('../src/util/sqliteOpen.js');
test.after(async () => { await W._resetWalCheckpointerForTest(); try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
const until = async (fn, ms = 5_000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await new Promise((r) => setTimeout(r, 20)); } return false; };
const auto = (db) => Number(Object.values(db.prepare('PRAGMA wal_autocheckpoint').get())[0]);

/** 차례를 흉내 낸다 — 몇 번 얻었고 지금 몇 개를 쥐고 있는지 센다. */
function fakeTurn(log) {
  const t = { got: 0, held: 0, maxHeld: 0 };
  t.fn = async () => { t.got++; t.held++; t.maxHeld = Math.max(t.maxHeld, t.held); log?.push('turn'); let once = false; return () => { if (once) return; once = true; t.held--; log?.push('free'); }; };
  return t;
}

test('① runSlicedTxn — 대수 상한 · 조각마다 차례 · COMMIT/ROLLBACK 뒤 같은 구간에서 놓는다', async () => {
  const { runSlicedTxn } = await import('../src/util/timeSlice.js');
  let clock = 0; const now = () => clock;
  const log = []; const db = { exec(s) { log.push(s); } };
  const t = fakeTurn(log);
  const r = await runSlicedTxn(db, [1, 2, 3, 4, 5, 6, 7], (x) => { log.push(`run${x}`); clock += 1; }, { sliceMs: 1e9, maxItems: 3, now, yieldFn: async () => log.push('yield'), turn: t.fn });
  assert.deepEqual(r, { ok: true, done: 7, chunks: 3 });
  assert.deepEqual(log, ['turn', 'BEGIN IMMEDIATE', 'run1', 'run2', 'run3', 'COMMIT', 'free', 'yield',   // v3.82(반증 F2) IMMEDIATE
    'turn', 'BEGIN IMMEDIATE', 'run4', 'run5', 'run6', 'COMMIT', 'free', 'yield',
    'turn', 'BEGIN IMMEDIATE', 'run7', 'COMMIT', 'free'], '시간이 남아도 maxItems 에서 자른다 · 차례는 트랜잭션을 감싼다 · 양보는 차례를 놓은 뒤');
  assert.equal(t.held, 0); assert.equal(t.maxHeld, 1);

  // 시간 상한이 먼저 오면 그쪽에서 자른다(대수 상한은 '또' 거는 것)
  const c2 = [];
  await runSlicedTxn({ exec() {} }, [1, 2, 3, 4, 5], () => { clock += 10; }, { sliceMs: 15, maxItems: 4, now, yieldFn: async () => {}, onCommit: (a, b) => c2.push([a, b]) });
  assert.deepEqual(c2, [[0, 2], [2, 4], [4, 5]]);
  // 잘못된 maxItems(0 · NaN · 음수)는 상한 없음
  for (const bad of [0, NaN, -3]) {
    const c3 = [];
    await runSlicedTxn({ exec() {} }, [1, 2, 3], () => {}, { sliceMs: 1e9, maxItems: bad, now, yieldFn: async () => {}, onCommit: (a, b) => c3.push([a, b]) });
    assert.deepEqual(c3, [[0, 3]], `maxItems ${bad}`);
  }

  // 실패 — 그 조각을 되돌리고 차례를 놓는다(쥔 채 멈추면 워커가 그 파일을 영영 못 옮긴다)
  const log4 = []; const t4 = fakeTurn(log4);
  const r4 = await runSlicedTxn({ exec(s) { log4.push(s); } }, [1, 2, 3], (x) => { if (x === 2) throw new Error('주입'); log4.push(`run${x}`); }, { sliceMs: 1e9, maxItems: 1, now, yieldFn: async () => {}, turn: t4.fn });
  assert.equal(r4.ok, false); assert.equal(r4.done, 1);
  assert.deepEqual(log4, ['turn', 'BEGIN IMMEDIATE', 'run1', 'COMMIT', 'free', 'turn', 'BEGIN IMMEDIATE', 'ROLLBACK', 'free']);
  assert.equal(t4.held, 0, '실패해도 놓았다');
  // BEGIN 자체가 던져도 놓는다
  const t5 = fakeTurn();
  await assert.rejects(runSlicedTxn({ exec(s) { if (s === 'BEGIN IMMEDIATE') throw new Error('잠김'); } }, [1], () => {}, { turn: t5.fn, yieldFn: async () => {} }), /잠김/);
  assert.equal(t5.held, 0, 'BEGIN 실패에도 놓았다');
});

test('② chunkedDelete — 조각마다 차례 · 던져도 놓는다 · 조각 시간은 차례를 얻은 뒤부터', async () => {
  const { chunkedDelete } = await import('../src/util/chunkedPrune.js');
  let left = 25; let runs = 0; let heldAtRun = 0;
  const t = fakeTurn();
  const stmt = { run: (_a, want) => { runs++; heldAtRun += t.held; const n = Math.min(left, want); left -= n; return { changes: n }; } };
  const r = await chunkedDelete(stmt, ['x'], { chunk: 10, maxRows: 0, turn: t.fn });
  assert.equal(r.deleted, 25); assert.ok(runs >= 3);
  assert.equal(t.got, runs, '조각마다 한 번'); assert.equal(heldAtRun, runs, 'DELETE 는 차례를 쥔 채'); assert.equal(t.held, 0);
  const t2 = fakeTurn();
  await assert.rejects(chunkedDelete({ run: () => { throw new Error('디스크'); } }, [], { turn: t2.fn }), /디스크/);
  assert.equal(t2.held, 0, '던져도 놓았다');
  // 차례 기다림(가짜 시계 100ms)은 조각 시간에 넣지 않는다 — 넣으면 조각이 최소로 줄어든다
  let clock = 0; let n = 3; const wants = [];
  const slowTurn = async () => { clock += 100; return () => {}; };
  await chunkedDelete({ run: (want) => { wants.push(want); clock += 1; return { changes: n-- > 0 ? want : 0 }; } }, [], { chunk: 1000, minChunk: 10, maxChunk: 4000, targetMs: 40, clock: () => clock, turn: slowTurn, maxRows: 0 });
  assert.ok(wants[1] >= 1000, `차례 기다림이 조각 크기를 줄이지 않는다(${wants.join(',')})`);
});

test('③ 운영 배선 — 워커 체크포인트 DB 의 주 스레드 쓰기는 모두 차례를 거친다', () => {
  // 워커 체크포인트를 쓰는 DB(늘면 아래 표 · walRelease3820 ⑦ 에도 넣을 것)
  const users = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.name.endsWith('.js') && /walWorker:\s*true/.test(stripComments(fs.readFileSync(p, 'utf8')))) users.push(path.relative(SRC, p)); } };
  walk(SRC);
  assert.deepEqual(users.filter((f) => f !== 'util/sqliteOpen.js').sort(), ['bmstor/historyDb.js', 'bmusage/db.js', 'bmusage/monthStore.js', 'cvp/db.js', 'guestdisk/db.js', 'idrac/db.js',
    'inventory/osDb.js', 'linkcheck/db.js', 'metrics/db.js', 'metrics/vmperfDb.js', 'pdu/db.js', 'ping/db.js', 'storage/db.js']);   // v3.82 여덟(walRelease3820 ⑦ 이 그쪽 배선을 본다)
  for (const f of ['metrics/db.js', 'idrac/db.js', 'bmstor/historyDb.js']) {
    const s = src(f);
    const dels = s.split('\n').filter((l) => l.includes('chunkedDelete('));
    assert.ok(dels.length >= 1, f);
    for (const d of dels) assert.match(d, /turn: \(\) => walWriteTurn\(/, `${f}: ${d.trim().slice(0, 90)} — 정리 조각도 차례를 거친다`);
  }
  // 3차 — 스토리지 이력 · CVP: 트랜잭션(BEGIN)은 전부 차례 안에서 열고, 정리 조각 · 시간 조각 트랜잭션도 차례를 받는다
  for (const f of ['storage/db.js', 'cvp/db.js']) {
    const L = src(f).split('\n');
    let begins = 0;
    // 같은 함수(맨 앞 칸의 function 선언부터) 안에서 BEGIN 수 ≤ 쓰기 차례 수 — 30줄 되짚기는 옆 블록의 차례를 세어 빠진 차례를 놓쳤다(변이 검증)
    //   내보내지 않는 동기 도우미(function x(…) — 차례 안에서만 부른다)는 그 도우미를 부르는 자리마다 같은 판정을 한다.
    const fnStart = (i) => { let j = i; while (j > 0 && !/^(export\s+)?(async\s+)?function\b/.test(L[j])) j--; return j; };
    const turned = (i, re, depth = 0) => {
      const j = fnStart(i);
      const body = L.slice(j, i + 1).join('\n');
      const turns = (body.match(/(walWriteTurn|inWriteTurn)\(/g) || []).length;
      const hits = (body.match(re) || []).length;
      if (turns >= hits) return true;
      const helper = /^function\s+(\w+)\(/.exec(L[j]);
      if (!helper || depth > 2) return false;
      const call = new RegExp(`\\b${helper[1]}\\(`);
      const sites = L.map((x, k) => (k !== j && call.test(x) ? k : -1)).filter((k) => k >= 0);
      return sites.length > 0 && sites.every((k) => turned(k, call, depth + 1));
    };
    L.forEach((l, i) => {
      // v3.82(반증 F2): 쓰기 트랜잭션은 BEGIN IMMEDIATE(walRelease3820 ⑨) — 둘 다 센다
      if (!/exec\('BEGIN(?: IMMEDIATE)?'\)/.test(l)) return;
      begins++;
      assert.ok(turned(i, /exec\('BEGIN(?: IMMEDIATE)?'\)/g), `${f}:${i + 1} BEGIN 앞에 쓰기 차례가 없다(함수 ${L[fnStart(i)].trim().slice(0, 60)})`);
    });
    assert.ok(begins >= 6, `${f} BEGIN ${begins}`);
    for (const l of L.filter((x) => x.includes('chunkedDelete(') && !/import/.test(x))) assert.match(l, /turn(: \(\) => walWriteTurn\(| \})/, `${f}: ${l.trim().slice(0, 90)} — 정리 조각도 차례를 거친다`);
    for (const m of src(f).matchAll(/runSlicedTxn\(conn[\s\S]{0,4000}?\}, \{([^}]*)\}\);/g)) assert.match(m[1], /turn: \(\) => walWriteTurn\(/, `${f} runSlicedTxn 조각도 차례`);
  }
  const sd = src('storage/db.js');
  assert.match(sd, /const turn = \(\) => walWriteTurn\(db\.conn\);/, '스토리지 정리 — 차례 함수');
  const cd = src('cvp/db.js');
  for (const re of [/inWriteTurn\(db\.conn, \(\) => \(agent == null/, /inWriteTurn\(db\.conn, \(\) => db\.conn\.prepare\('INSERT INTO cvp_snap /,
    /inWriteTurn\(db\.conn, \(\) => db\.conn\.prepare\('UPDATE cvp_snap SET n_dev/, /inWriteTurn\(db\.conn, \(\) => db\.conn\.prepare\('UPDATE cvp_snap SET done=2/,
    /inWriteTurn\(db\.conn, \(\) => db\.conn\.prepare\('DELETE FROM cvp_snap WHERE id=\?'\)/, /inWriteTurn\(db\.conn, \(\) => kvSet\(db\.conn, LASTLINK_BACKFILL_KEY/]) {
    assert.match(cd, re, `CVP 단건 쓰기 차례 ${re}`);
  }
  const m = src('metrics/db.js');
  assert.match(m, /insertManyAsync:[\s\S]{0,900}?turn: \(\) => walWriteTurn\(db\)/, '샘플 적재 조각');
  assert.match(m, /writeTurn: \(\) => walWriteTurn\(db\)/);
  const rb = src('metrics/rollupBackfill.js');
  assert.ok((rb.match(/await db\.writeTurn\(\)/g) || []).length >= 2, '롤업 백필 조각 · 진행 표시 쓰기');
  const i = src('idrac/db.js');
  assert.match(i, /insertManyAsync: async \(samples\) => \{[^}]*const done = await walWriteTurn\(db\);\s*try \{ return insertMany\(samples\); \} finally \{ done\(\); \}/);
  assert.match(i, /const done = await walWriteTurn\(db\);\s*try \{[^}]*delOneHourlyStmt\.run/, '서버 지우기의 롤업 행');
  const b = src('bmstor/historyDb.js');
  assert.match(b, /const done = await walWriteTurn\(h\.db\);\s*try \{[\s\S]{0,200}?BEGIN/, '스토리지 이력 커밋');
  for (const f of ['store.js', 'collector/puller.js', 'idrac/poller.js', 'mock/seed.js', 'mock/demo/idrac.js']) {
    assert.match(src(f), /if \(db\.insertManyAsync\) await db\.insertManyAsync\(/, `${f} — 전력 적재는 비동기판(차례) 먼저`);
  }
  // v3.84 WAL 반증 S2: 데모 추이 백필은 조각 판(차례 · 되밀기를 조각마다) 먼저 — 한 시점 한 트랜잭션이 방어선을 넘어 주 스레드 체크포인트를 되살렸다(재현)
  assert.match(src('mock/demo/idrac.js'), /if \(typeof db\.insertManyAsync === 'function'\) await db\.insertManyAsync\(rows, t\);\s*else \{ const done = typeof db\.writeTurn === 'function' \? await db\.writeTurn\(\) : null; try \{ db\.insertMany\(rows, t\); \} finally/, '데모 추이 백필');
});

test('④ iDRAC insertManyAsync — 차례를 거치고 최신값 캐시도 갱신한다', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  const I = await import('../src/idrac/db.js');
  const db = await I.getDb();
  if (typeof db.insertManyAsync !== 'function') return t.skip('JSON 폴백');
  const T0 = Math.floor(Date.now() / 300_000) * 300_000 - 3_600_000;
  const n = await db.insertManyAsync([{ serverId: 'gate-s1', watts: 410, ts: T0 }, { serverId: 'gate-s2', watts: 220, ts: T0 }]);
  assert.ok(n >= 1, `적재 ${n}`);
  assert.deepEqual(db.latest('gate-s1'), { watts: 410, ts: T0 }, '캐시 갱신(래퍼가 감싸지 않으면 null)');
  assert.equal(db.latestAll().get('gate-s2')?.watts, 220);
  assert.equal(await db.insertManyAsync([]), 0, '빈 목록');
});

test('⑤ CVP saveDevices — 시간 조각 + 대수 상한 · 조각 크기와 무관하게 같은 결과', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  const s = src('cvp/db.js');
  const body = s.slice(s.indexOf('export async function saveDevices'), s.indexOf('export async function saveDevices') + 6000);
  assert.match(body, /await runSlicedTxn\(conn, list,/, '시간 기준 조각');
  assert.match(body, /\{ sliceMs: SAVE_SLICE_MS, maxItems: per, turn: \(\) => walWriteTurn\(conn\) \}/, '대수 상한을 함께 · 조각마다 쓰기 차례(3차)');
  assert.match(body, /if \(!r\.ok\) \{ resetLinkDayMemo\(\); throw r\.error; \}/, '실패는 예전처럼 던진다');
  const D = await import('../src/cvp/db.js');
  const ts = Math.floor(Date.now() / 300_000) * 300_000 - 600_000;
  const devs = (pfx) => Array.from({ length: 12 }, (_, i) => ({ key: `${pfx}${i}`, ts, hostname: `sw${i}`,
    ports: Array.from({ length: 30 }, (_, p) => ({ name: `Ethernet${p}`, oper: p % 5 ? 'up' : 'down', admin: 'up', inBps: p * 10, outBps: p * 20, inErr: 0, outErr: 0 })) }));
  D._resetForTest();
  const a = await D.saveDevices({ agent: '', cvpId: 'gA', devices: devs('A'), samples: true, txnDevices: 1 });
  const b = await D.saveDevices({ agent: '', cvpId: 'gB', devices: devs('B'), samples: true, txnDevices: 1000 });
  assert.deepEqual(a, b);
  assert.equal(a.devices, 12); assert.equal(a.ports, 360);
  const rows = (await D.portLatestRows({ cvpIds: ['gA', 'gB'] })).rows;
  assert.equal(rows.filter((r) => r.cvp_id === 'gA').length, 360);
  assert.equal(rows.filter((r) => r.cvp_id === 'gB').length, 360);
  // 같은 장비의 더 새 목록에서 빠진 포트는 지운다(장비 하나는 한 트랜잭션 — 조각이 장비 가운데서 잘리지 않는다)
  const next = devs('A').map((d) => ({ ...d, ts: ts + 300_000, ports: d.ports.slice(0, 20) }));
  await D.saveDevices({ agent: '', cvpId: 'gA', devices: next, txnDevices: 1 });
  assert.equal((await D.portLatestRows({ cvpIds: ['gA'] })).rows.length, 240);
  D._resetForTest();
});

test('⑥ 원자적 비동기 쓰기 — 조각 배열 · .atmp- 표지 · 다른 pid 임시 파일 청소 · SAN 스냅샷 기동 청소', async () => {
  const A = await import('../src/util/atomicWrite.js');
  const d = path.join(DIR, 'aw'); fs.mkdirSync(d, { recursive: true });
  const f = path.join(d, 'snap.json');
  let tmpSeen = null;
  assert.equal(await A.atomicWriteFileAsync(f, ['{', Buffer.from('"a":1'), ',"한":2', '}'], { onTmp: (x) => { if (x) tmpSeen = x; } }), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { a: 1, 한: 2 });
  assert.match(path.basename(tmpSeen), new RegExp(`^\\.snap\\.json\\.atmp-${process.pid}-`), '비동기판 표지');
  assert.equal(fs.statSync(f).mode & 0o777, 0o600);
  await assert.rejects(A.atomicWriteFileAsync(f, ['ok', 3]), /배열/);
  await assert.rejects(A.atomicWriteFileAsync(f, { a: 1 }), (e) => e.code === 'ERR_INVALID_ARG_TYPE');
  // 조각 사이에 세대가 바뀌면 남은 조각을 쓰지 않고 그만둔다(임시 파일도 지운다)
  let calls = 0;
  assert.equal(await A.atomicWriteFileAsync(f, ['x', 'y', 'z'], { stillWanted: () => ++calls < 3 }), false);
  assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { a: 1, 한: 2 }, '본 파일은 그대로');
  assert.deepEqual(fs.readdirSync(d).filter((x) => x.includes('.atmp-')), [], '임시 파일 정리');
  let c2 = 0;
  assert.equal(await A.atomicWriteFileAsync(f, '{"late":1}', { stillWanted: () => ++c2 < 2 }), false, '쓰는 동안 세대가 바뀌면 rename 하지 않는다');
  assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { a: 1, 한: 2 });
  assert.deepEqual(fs.readdirSync(d).filter((x) => x.includes('.atmp-')), []);
  // 청소 — 다른 pid 의 '.atmp-' 만(이 프로세스 것 · 동기판 '.tmp-' · 다른 파일 것은 둔다)
  const other = `.snap.json.atmp-${process.pid + 999_983}-1-t0-1`;
  const mine = `.snap.json.atmp-${process.pid}-2-t0-2`;
  const syncTmp = `.snap.json.tmp-${process.pid + 999_983}-1-t0-1`;
  const foreign = `.other.json.atmp-${process.pid + 999_983}-1-t0-1`;
  for (const x of [other, mine, syncTmp, foreign]) fs.writeFileSync(path.join(d, x), 'partial');
  assert.equal(A.sweepStaleAsyncTmp(f), 1);
  assert.deepEqual(fs.readdirSync(d).filter((x) => x.startsWith('.')).sort(), [foreign, mine, syncTmp].sort());
  assert.equal(A.sweepStaleAsyncTmp(path.join(DIR, 'no-such-dir', 'x.json')), 0, '디렉터리가 없으면 0');
  // 같은 pid 라도 이 프로세스 시작 전에 쓰인 것은 앞 프로세스의 것(컨테이너 — PID 가 기동마다 같다)이라 치운다 · 시작 뒤 것은 둔다
  const startMs = Date.now() - process.uptime() * 1000;
  const oldMine = `.snap.json.atmp-${process.pid}-3-t0-3`;
  fs.writeFileSync(path.join(d, oldMine), 'partial');
  const back = new Date(startMs - 60_000); fs.utimesSync(path.join(d, oldMine), back, back);
  const edge = `.snap.json.atmp-${process.pid}-4-t0-4`;   // 시작 직전 1초 — 여유(2초) 안이라 둔다
  fs.writeFileSync(path.join(d, edge), 'partial');
  const near = new Date(startMs - 1000); fs.utimesSync(path.join(d, edge), near, near);
  assert.equal(A.sweepStaleAsyncTmp(f), 1);
  assert.deepEqual(fs.readdirSync(d).filter((x) => x.startsWith('.')).sort(), [edge, foreign, mine, syncTmp].sort());
  fs.unlinkSync(path.join(d, edge));

  // SAN 스냅샷 저장소는 처음 읽을 때 한 번 치운다
  const { config } = await import('../src/config.js');
  const S = await import('../src/sanswitch/store.js');
  const left = path.join(config.configDir, `.sanswitch-latest.json.atmp-${process.pid + 999_983}-9-t0-9`);
  fs.mkdirSync(config.configDir, { recursive: true });
  fs.writeFileSync(left, '{"half');
  fs.writeFileSync(path.join(config.configDir, 'sanswitch-latest.json'), '{}');   // 파일이 있으면 미리 읽기는 load() 를 부르지 않는다 — 그 경로에서도 치운다
  S._resetForTest();
  assert.equal(await S.preloadSnapshots(), true, '파일을 비동기로 읽었다');
  assert.equal(fs.existsSync(left), false, '앞 프로세스가 남긴 임시 파일을 치웠다');
  S._resetForTest();
});

test('⑦ 반증 F1 — 워커의 벽시계가 뒤로 가도 체크포인트가 멈추지 않는다(단조 시계)', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  const patch = path.join(DIR, 'patchDate.mjs');
  fs.writeFileSync(patch, `import { isMainThread } from 'node:worker_threads';
if (!isMainThread) { const real = Date.now.bind(Date); const t0 = real(); Date.now = () => { const r = real(); return r - t0 > 300 ? r - 3_600_000 : r; }; }
`);
  const child = path.join(DIR, 'f1child.mjs');
  fs.writeFileSync(child, `import fs from 'node:fs'; import path from 'node:path';
const W = await import(${JSON.stringify(pathToFileURL(path.join(SRC, 'util/walCheckpointer.js')).href)});
const { openSqlite } = await import(${JSON.stringify(pathToFileURL(path.join(SRC, 'util/sqliteOpen.js')).href)});
const { DatabaseSync } = await import('node:sqlite');
await W._resetWalCheckpointerForTest({ tickMs: 50, gapMs: 200 });
const file = path.join(${JSON.stringify(DIR)}, 'f1.db');
const db = openSqlite(new DatabaseSync(file), { walWorker: true });
db.exec('CREATE TABLE t (k INTEGER PRIMARY KEY, v TEXT)');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < 100 && W.walOffloadStatus().files.on !== 1; i++) await sleep(20);
const st = db.prepare('INSERT INTO t (v) VALUES (?)');
await sleep(500);                                   // 워커 벽시계가 1시간 뒤로 간 뒤
const before = W.walOffloadStatus().checkpoints;
for (let k = 0; k < 6; k++) { db.exec('BEGIN'); for (let i = 0; i < 800; i++) st.run('x'.repeat(200)); db.exec('COMMIT'); await sleep(300); }
const after = W.walOffloadStatus().checkpoints;
const r = db.prepare('PRAGMA wal_checkpoint(PASSIVE)').get();
console.log(JSON.stringify({ on: W.walOffloadStatus().files.on, before, after, dead: W.walOffloadStatus().dead, left: Number(r.log) - Number(r.checkpointed) }));
db.close(); await W._resetWalCheckpointerForTest();
`);
  const out = spawnSync(process.execPath, ['--import', pathToFileURL(patch).href, child], { encoding: 'utf8', timeout: 60_000 });
  assert.equal(out.status, 0, out.stderr);
  const res = JSON.parse(out.stdout.trim().split('\n').pop());
  assert.equal(res.on, 1, JSON.stringify(res));
  assert.ok(res.after - res.before >= 3, `시계가 뒤로 간 뒤에도 체크포인트가 이어진다 ${JSON.stringify(res)}`);
  assert.equal(res.dead, null);
});

test('⑧ 반증 F3 파일별 멈춤 신호 · F4 늦게 온 옛 등록 답', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  const { DatabaseSync } = await import('node:sqlite');
  // F4 — 같은 파일을 닫았다 다시 열면 새 순번. 옛 순번의 거절 답은 무시하고, 지금 순번의 거절은 자동 체크포인트를 되돌린다.
  await W._resetWalCheckpointerForTest({ tickMs: 50, gapMs: 0 });
  const f4 = path.join(DIR, 'f4.db');
  const a = openSqlite(new DatabaseSync(f4), { walWorker: true });
  assert.ok(await until(() => W.walOffloadStatus().files.on === 1));
  a.close();
  const b = openSqlite(new DatabaseSync(f4), { walWorker: true });
  assert.ok(await until(() => W.walOffloadStatus().files.on === 1));
  W._onMessageForTest({ op: 'added', file: f4, ok: false, seq: -1 });
  assert.equal(W.walOffloadStatus().refused, 0, '옛(틀린) 순번의 거절은 무시');
  assert.equal(auto(b), W.HARD_PAGES);
  // 지금 순번은 모른다 — 순번을 1..20 으로 차례로 넣어 맞는 하나만 먹히는지 본다
  for (let s = 1; s <= 20 && W.walOffloadStatus().refused === 0; s++) W._onMessageForTest({ op: 'added', file: f4, ok: false, seq: s });
  assert.equal(W.walOffloadStatus().refused, 1, '맞는 순번 하나만');
  assert.equal(auto(b), 1000, '거절되면 주 연결 자동 체크포인트를 되돌린다');
  b.close();

  // F3 — 읽는 쪽이 오래 붙잡아 다 옮기지 못하는 파일은 stallMs 뒤 되돌린다(다른 파일의 성공이 지우지 않는다)
  await W._resetWalCheckpointerForTest({ tickMs: 50, gapMs: 0, stallMs: 700 });
  const f3 = path.join(DIR, 'f3.db');
  const ok = path.join(DIR, 'f3ok.db');
  const w3 = openSqlite(new DatabaseSync(f3), { walWorker: true });
  const wok = openSqlite(new DatabaseSync(ok), { walWorker: true });
  for (const x of [w3, wok]) x.exec('CREATE TABLE IF NOT EXISTS t (k INTEGER PRIMARY KEY, v TEXT)');
  assert.ok(await until(() => W.walOffloadStatus().files.on === 2));
  const reader = new DatabaseSync(f3);
  reader.exec('BEGIN'); reader.prepare('SELECT COUNT(*) c FROM t').get();   // 이 시점 스냅샷을 쥔다
  const ins3 = w3.prepare('INSERT INTO t (v) VALUES (?)'); const insOk = wok.prepare('INSERT INTO t (v) VALUES (?)');
  const deadline = Date.now() + 4_000;
  while (!W.walOffloadStatus().dead && Date.now() < deadline) {
    ins3.run('x'.repeat(100)); insOk.run('y');
    await new Promise((r) => setTimeout(r, 60));
  }
  const st = W.walOffloadStatus();
  reader.exec('ROLLBACK'); reader.close();
  assert.match(String(st.dead?.reason), /다 옮기지 못함/, JSON.stringify(st));
  assert.ok(st.checkpoints >= 1, '다른 파일은 그동안 옮겼다(그래도 되돌린다)');
  assert.equal(auto(w3), 1000); assert.equal(auto(wok), 1000);
  w3.close(); wok.close();
  await W._resetWalCheckpointerForTest();
});

test('⑨ 반증 F6 — 디스크 점검은 양보 뒤 멈춤을 다시 본다', () => {
  const s = src('diskbad/scan.js');
  assert.match(s, /await yScan\(\);\s*if \(shouldStop\(\)\) return;/);
});

test('⑩ 3차 — 스토리지 이력 · CVP 쓰기는 워커가 쥔 동안 기다리고, 놓으면 적재한다', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  await W._resetWalCheckpointerForTest({ tickMs: 60_000, gapMs: 60_000 });
  const { config } = await import('../src/config.js');
  const dbDir = config.dbDir || config.configDir;
  const S = await import('../src/storage/db.js');
  const C = await import('../src/cvp/db.js');
  S._resetForTest(); C._resetForTest();
  const now = Math.floor(Date.now() / 300_000) * 300_000 - 600_000;
  // 먼저 한 번씩 써서 파일을 만든다(연 연결이 워커에 등록된다)
  const units = (v) => [{ name: `gate-unit-${v}` }];   // 이름마다 다른 id — 새 행
  assert.equal((await S.saveNodeUnits('gate-dev', units(11), now)).saved, 1);
  assert.equal((await C.saveEvents('', 'gate-cvp', [{ key: 'k1', ts: now, severity: 'info', title: 'a', desc: 'd', type: 't' }], { now })).saved, 1);
  const { DatabaseSync: DatabaseSyncCtor } = await import('node:sqlite');
  const probe = (file) => openSqlite(new DatabaseSyncCtor(path.join(dbDir, file)), { walWorker: true });   // 같은 파일 → 같은 잠금 낱말
  for (const [file, write, count] of [
    ['storage-history.db', () => S.saveNodeUnits('gate-dev', units(22), now + 300_000), (d) => Number(Object.values(d.prepare('SELECT COUNT(*) FROM node_unit').get())[0])],
    ['cvp.db', () => C.saveEvents('', 'gate-cvp', [{ key: 'k2', ts: now + 1, severity: 'info', title: 'b', desc: 'd', type: 't' }], { now }), (d) => Number(Object.values(d.prepare('SELECT COUNT(*) FROM cvp_event').get())[0])],
  ]) {
    const p = probe(file);
    const L = W._walGateForTest(p);
    assert.ok(L, `${file} 워커 등록`);
    const before = count(p);
    Atomics.store(L, 0, 2);   // 워커가 쥔 것처럼
    let done = false;
    const pr = write().then((r) => { done = true; return r; });
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(done, false, `${file}: 워커가 쥔 동안 쓰지 않는다`);
    assert.equal(count(p), before, `${file}: 아직 적재 없음`);
    Atomics.store(L, 0, 0); Atomics.notify(L, 0);
    await pr;
    assert.equal(done, true);
    assert.equal(Atomics.load(L, 0), 0, `${file}: 쓴 뒤 차례를 놓았다`);
    assert.equal(count(p), before + 1, `${file}: 놓은 뒤 적재`);
    p.close();
  }
  S._resetForTest(); C._resetForTest();
});

// vCenter별 독립 VM 성능 DB 검증(v2.376) — 파일 분리·조회·롤업·prune·삭제 회수·LRU.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// v3.18.8: 이 파일이 만든 임시 폴더는 시험이 끝나면 지운다(지우지 않아 전량 실행마다 /tmp 에 쌓였다 — tmpCleanup3188 이 고정).
//   exit 에서 한 번 더 지운다 — 모듈의 종료 flush(util/exitFlush.js)가 뒤늦게 다시 만든 폴더(수 MB 실측)까지.
const TMP_DIRS = [];
const tmpDir = (prefix) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); TMP_DIRS.push(d); return d; };
const rmTmpDirs = () => { for (const d of TMP_DIRS) { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다(늦게 flush 되는 기록기와의 경합 — exit 에서 한 번 더) */ } } };
after(() => { rmTmpDirs(); process.once('exit', () => { try { rmTmpDirs(); } catch { /* 종료 중 */ } }); });

const tmp = tmpDir('vmperf-');
process.env.VMPERF_DB_DIR = path.join(tmp, 'vmperf');
process.env.VMPERF_MAX_OPEN_DB = '3';   // LRU 검증을 위해 작게

const sqliteOk = await import('node:sqlite').then(() => true).catch(() => false);
const db = await import('../src/metrics/vmperfDb.js');

const HOUR = 3_600_000;
const rowsFor = (vc, cpuAlloc, cpuUsed) => ([
  { metric: 'vm_cpu_alloc_mhz', k: vc, v: cpuAlloc },
  { metric: 'vm_cpu_used_mhz', k: vc, v: cpuUsed },
]);

test('vCenter별로 파일이 분리되고 조회가 그 DB만 본다', { skip: !sqliteOk ? 'node:sqlite 미지원' : false }, async () => {
  const t0 = Date.now() - 5 * HOUR;
  for (let i = 0; i < 5; i++) {
    await db.insertVmperf('vc-a', rowsFor('vc-a', 20000, 2000 + i * 100), t0 + i * HOUR);
    await db.insertVmperf('vc-b', rowsFor('vc-b', 8000, 6000), t0 + i * HOUR);
  }
  const dir = process.env.VMPERF_DB_DIR;
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.db')).sort();
  // v2.447: 파일명이 `<sanitized>-<sha1 8자>` 로 바뀌었다(id 충돌로 남의 데이터를 지우던 문제).
  assert.deepEqual(files, [`${db.dbFileName('vc-a')}.db`, `${db.dbFileName('vc-b')}.db`].sort(), 'vCenter 당 파일 1개');
  assert.ok(files.every((f) => /-[0-9a-f]{8}\.db$/.test(f)), `해시 접미사가 붙어야 한다: ${files.join(',')}`);

  const a = await db.vmperfHistory('vc-a', 'vm_cpu_used_mhz', t0 - HOUR, HOUR, 100);
  assert.ok(a.length >= 5, `vc-a 포인트 ${a.length}`);
  // vc-a 값(2000~2400)만 보여야 한다 — vc-b(6000)가 섞이면 분리 실패.
  assert.ok(a.every((p) => p.avg >= 2000 && p.avg <= 2400), `vc-a 값 범위: ${a.map((p) => p.avg).join(',')}`);

  const b = await db.vmperfHistory('vc-b', 'vm_cpu_used_mhz', t0 - HOUR, HOUR, 100);
  assert.ok(b.every((p) => p.avg === 6000), `vc-b 값: ${b.map((p) => p.avg).join(',')}`);
});

test('전체 합계는 _all.db 로 분리 저장된다', { skip: !sqliteOk ? 'node:sqlite 미지원' : false }, async () => {
  const ts = Date.now();
  await db.insertVmperf('', [{ metric: 'vm_cpu_alloc_mhz', k: '', v: 28000 }], ts);
  assert.ok(fs.existsSync(path.join(process.env.VMPERF_DB_DIR, '_all.db')), '_all.db 생성');
  const pts = await db.vmperfHistory('', 'vm_cpu_alloc_mhz', ts - HOUR, HOUR, 10);
  assert.equal(pts.at(-1)?.avg, 28000);
});

test('파일명 sanitize — 경로 조작 차단 + 단사(v2.447 감사 B3)', () => {
  assert.match(db.dbFileName('vc-eu-central'), /^vc-eu-central-[0-9a-f]{8}$/);
  assert.equal(db.dbFileName(''), '_all');
  assert.ok(!db.dbFileName('../../etc/passwd').includes('/'), '슬래시 제거');
  assert.ok(!db.dbFileName('..\\win').includes('\\'), '백슬래시 제거');
  assert.match(db.dbFileName('a:b*c?'), /^a_b_c_-[0-9a-f]{8}$/, 'OS 금지문자 치환');
  // ★ 핵심 회귀: sanitize 결과가 같아도 원본 id 가 다르면 **다른 파일**이어야 한다.
  // 예전에는 둘 다 'apac_vc01.db' 라 한쪽을 지우면 다른 vCenter 시계열까지 날아갔다.
  assert.notEqual(db.dbFileName('apac:vc01'), db.dbFileName('apac_vc01'), 'id 충돌 시 파일이 분리돼야 한다');
  assert.notEqual(db.dbFileName('a/b'), db.dbFileName('a_b'));
});

test('prune 이 보존기간 밖 행을 지운다(0 이면 무제한)', { skip: !sqliteOk ? 'node:sqlite 미지원' : false }, async () => {
  const old = Date.now() - 40 * 86_400_000;   // 40일 전
  await db.insertVmperf('vc-p', rowsFor('vc-p', 1000, 500), old);
  await db.insertVmperf('vc-p', rowsFor('vc-p', 1000, 500), Date.now());
  // vmperfCount 는 metric 단위 행 수(기본 vm_cpu_alloc_mhz) → 40일전 1 + 최근 1 = 2행.
  // (v2.733 C6-05: vmperfMeta 는 첫·마지막 시각만 준다 — 행 수를 함께 세면 키의 전 이력을 훑는다.)
  assert.equal(await db.vmperfCount('vc-p'), 2, 'metric 당 2행(40일전·최근)');
  const before = await db.vmperfMeta('vc-p');
  assert.equal(before.firstTs, old, '첫 시각 = 40일 전');

  assert.equal(await db.pruneVmperf('vc-p', 0), 0, '0 = 무제한(삭제 없음)');
  assert.equal(await db.vmperfCount('vc-p'), 2);

  // rowsFor 가 메트릭 2종을 넣으므로 40일 전 시점의 삭제 행은 2행이다(전체 테이블 기준).
  const removed = await db.pruneVmperf('vc-p', 7);   // 7일 보존 → 40일 전 행 삭제
  assert.equal(removed, 2, `삭제 ${removed}행(메트릭 2종 × 1시점)`);
  assert.equal(await db.vmperfCount('vc-p'), 1, '최근 시점만 남음');
  assert.ok((await db.vmperfMeta('vc-p')).firstTs > old, '첫 시각이 최근 시점으로 옮겨졌다');
});

test('제외 시 파일 삭제로 용량을 회수한다', { skip: !sqliteOk ? 'node:sqlite 미지원' : false }, async () => {
  const ts = Date.now();
  await db.insertVmperf('vc-drop', rowsFor('vc-drop', 5000, 100), ts);
  const p = path.join(process.env.VMPERF_DB_DIR, `${db.dbFileName('vc-drop')}.db`);
  assert.ok(fs.existsSync(p), '생성됨');
  const usageBefore = db.vmperfDiskUsage().find((u) => u.vcenterId === 'vc-drop');
  assert.ok(usageBefore && usageBefore.bytes > 0, `사용량 측정 ${usageBefore?.bytes}B`);

  const removed = await db.dropVmperfDb('vc-drop');   // v3.82: 워커 연결 해제 답 뒤에 지운다(비동기)
  assert.ok(removed >= 1, `파일 ${removed}개 삭제`);
  assert.equal(fs.existsSync(p), false, '파일이 실제로 사라짐(용량 회수)');
  assert.equal(db.vmperfDiskUsage().some((u) => u.vcenterId === 'vc-drop'), false);
});

test('LRU 로 동시 오픈 핸들이 상한을 넘지 않는다', { skip: !sqliteOk ? 'node:sqlite 미지원' : false }, async () => {
  const ts = Date.now();
  for (const vc of ['l1', 'l2', 'l3', 'l4', 'l5']) await db.insertVmperf(vc, rowsFor(vc, 100, 10), ts);
  // 상한 3(env) 을 넘겨 열었어도, 닫힌 DB 를 다시 조회하면 재오픈되어 값이 그대로 읽혀야 한다.
  const pts = await db.vmperfHistory('l1', 'vm_cpu_alloc_mhz', ts - HOUR, HOUR, 10);
  assert.equal(pts.at(-1)?.avg, 100, 'LRU 로 닫혔던 DB 재오픈 후 데이터 보존');
});

// v3.82 반증 T1: insertVmperf 가 쓰기 차례(WAL 워커)를 기다리는 동안 다른 vCenter 를 열어 상한(3)을 넘겨도 LRU 가 그 핸들을 닫지 않는다(busy).
//   busy 보호를 지우면 기다리던 적재가 닫힌 DB 에서 실패했다(반증 실험 e4 · 변이 M15 — 이 시험이 없을 때 147개 시험이 모두 통과).
test('v3.82 T1 — 차례를 기다리는 적재의 핸들은 LRU 가 닫지 않는다', { skip: !sqliteOk ? 'node:sqlite 미지원' : false }, async () => {
  const W = await import('../src/util/walCheckpointer.js');
  await W._resetWalCheckpointerForTest({ tickMs: 60_000, gapMs: 0 });   // 워커가 시험 중 스스로 차례를 쥐지 않게
  try {
    const ts = Date.now();
    await db.insertVmperf('t1-wait', rowsFor('t1-wait', 1, 1), ts);
    const e = db._openForTest().get(db.dbFileName('t1-wait'));
    const lock = W._walGateForTest(e.db);
    assert.ok(lock, 'vmperf 연결이 WAL 워커에 등록돼야 시험이 뜻이 있다');
    Atomics.store(lock, 0, 2);   // 워커가 차례를 쥔 것처럼
    const p = db.insertVmperf('t1-wait', rowsFor('t1-wait', 2, 2), ts + 1).then((n) => ({ n }), (err) => ({ err: err.message }));
    await new Promise((r) => setTimeout(r, 30));
    for (const vc of ['t1-o1', 't1-o2', 't1-o3', 't1-o4']) await db.insertVmperf(vc, rowsFor(vc, 1, 1), ts);   // 상한 3 을 넘긴다 → LRU
    assert.equal(db._openForTest().get(db.dbFileName('t1-wait')), e, '기다리는 핸들은 열린 채 남아야 한다');
    Atomics.store(lock, 0, 0); Atomics.notify(lock, 0);
    const r = await p;
    assert.deepEqual(r, { n: 2 }, `기다리던 적재가 성공해야 한다: ${JSON.stringify(r)}`);
    assert.equal(e.busy, 0, '끝나면 busy 를 돌려놓는다');
    const pts = await db.vmperfHistory('t1-wait', 'vm_cpu_alloc_mhz', ts - HOUR, HOUR, 10);
    assert.ok(pts.length >= 1, '적재한 값이 읽혀야 한다');
  } finally { await W._resetWalCheckpointerForTest(); }
});

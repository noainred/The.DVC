import './_isolateConfig.js';
/**
 * v3.79 — SAN 스냅샷 파일의 비동기 flush · 미리 읽기 · 데모 조립 줄(2026-12-04 이벤트 루프 멈춤 프로파일 확정분).
 *   데모 162대 · 디렉터 512포트로 sanswitch-latest.json 이 13.7MB — 동기 flush(JSON.stringify 70ms + 동기 쓰기 · fsync)가 주기 끝마다,
 *   첫 load(읽기 44ms + 파싱 74ms)가 파트 장애 첫 점검 안에서 주 스레드를 멈췄다. 고정하는 것:
 *   ① 비동기 flush 의 파일 = 동기 flush 의 파일(형식 그대로 — 되돌림 설치 호환)
 *   ② 직렬화 중 동기 삭제(dropSnapshot) → 비동기 쓰기는 물러나고 지운 장비가 파일에 되살아나지 않는다
 *   ③ 파일 쓰기 단계(임시 파일 생성 뒤)의 동기 flush → 새 본문이 이긴다(옛 본문이 덮지 않는다)
 *   ④ 진행 중인 비동기 쓰기가 있으면 종료 flush 가 쓴다(dirty 를 비동기가 가져갔어도)
 *   ⑤ 직렬화 중 put → 끝난 뒤에도 대기분(pending)이 남고 다음 flush 가 새 값을 쓴다
 *   ⑥ 동기 flush 가 실패하면 비동기가 가져간 변경도 대기분으로 남는다
 *   ⑦ 미리 읽기 — 비동기로 읽고, 그 사이 이미 생긴 맵(put 이 들어갔을 수 있다)은 덮지 않는다
 *   ⑧ 큰 파일 flush 의 최대 연속 블록 ≪ 동기 flush(이벤트 루프 간격 실측 — 비율로)
 *   ⑨ 데모 조립 줄 — 동시에 부른 조립 사이마다 이벤트 루프 한 바퀴(타이머 차례)가 돈다
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const { runExitFlush } = await import('../src/util/exitFlush.js');
const { config } = await import('../src/config.js');
const store = await import('../src/sanswitch/store.js');
const FILE = path.join(config.configDir, 'sanswitch-latest.json');
const readFile = () => JSON.parse(fs.readFileSync(FILE, 'utf8'));
const quiet = async (fn) => { const w = console.warn; console.warn = () => {}; try { return await fn(); } finally { console.warn = w; } };
const snap = (id, extra = {}) => ({ deviceId: id, name: id, ok: true, collectedAt: 1_800_000_000_000, ports: { list: [] }, ...extra });
const big = (id, n = 600) => snap(id, { ports: { list: Array.from({ length: n }, (_, i) => ({ index: i, name: `port${i}`, state: 'Online', wwn: `20:00:00:00:00:00:${String(i).padStart(4, '0')}`, speed: '32G', rx: i * 1000, tx: i * 2000 })) } });

test.beforeEach(() => { store._resetForTest(); try { fs.rmSync(FILE, { force: true }); } catch { /* */ } });

test('① 비동기 flush 의 파일 = 동기 flush 의 파일', async () => {
  for (let i = 0; i < 30; i++) store.putSnapshot(snap(`sw${i}`, { collectedAt: 1_800_000_000_000 + i }));
  const r = await store.flushSnapshotsAsync();
  assert.deepEqual(r, { ok: true, wrote: true });
  const viaAsync = fs.readFileSync(FILE, 'utf8');
  store.putSnapshot(snap('sw0', { collectedAt: 1_800_000_000_000 })); // 같은 값으로 다시 표시만
  assert.deepEqual(store.flushSnapshotsNow(), { ok: true, wrote: true });
  const viaSync = fs.readFileSync(FILE, 'utf8');
  assert.deepEqual(JSON.parse(viaAsync), JSON.parse(viaSync));
  assert.equal(viaAsync, viaSync, '글자까지 같다(키 순서 포함)');
  assert.equal(store.snapshotStoreStatus().pending, false);
  assert.deepEqual(await store.flushSnapshotsAsync(), { ok: true, wrote: false }, '바뀐 것이 없으면 쓰지 않는다');
});

test('② 직렬화 중 동기 삭제 → 비동기 쓰기는 물러나고 지운 장비가 되살아나지 않는다', async () => {
  // 직렬화 횟수를 센다(toJSON — 열거되지 않게 달아 파일 내용은 그대로)
  let counting = false; let afterDrop = 0;
  const counted = (s) => Object.defineProperty(s, 'toJSON', { enumerable: false, value() { if (counting) afterDrop++; return { ...this }; } });
  for (let i = 0; i < 40; i++) store.putSnapshot(counted(big(`sw${i}`, 300)));
  const p = store.flushSnapshotsAsync({ sliceMs: 1e-6 });   // 장비마다 양보(⚠ 0 은 createYielder 가 기본 15ms 로 읽는다 — 그러면 삭제 전에 직렬화가 끝나 이 경로를 지나지 않았다) — 그 사이에 삭제가 끼어든다
  await new Promise((r) => setImmediate(r));
  store.dropSnapshot('sw0');                              // 이미 직렬화한 장비를 지운다(이 안의 동기 flush 는 세지 않는다)
  counting = true;
  const r = await p;
  counting = false;
  assert.equal(r.superseded, true, JSON.stringify(r));
  assert.ok(afterDrop <= 1, `세대가 바뀐 뒤 비동기 직렬화 ${afterDrop}대 — 다음 장비에서 그만둔다`);
  await new Promise((r2) => setTimeout(r2, 50));
  const onDisk = readFile();
  assert.equal(onDisk.sw0, undefined, '지운 장비가 파일에 없다');
  assert.equal(Object.keys(onDisk).length, 39);
  assert.equal(store.snapshotStoreStatus().pending, false);
});

test('③ 파일 쓰기 단계의 동기 flush → 새 본문이 이긴다', async () => {
  store.putSnapshot(big('a', 2000));
  // 비동기 쓰기가 임시 파일을 연 뒤(open) 동기 flush 가 끼어들게 — fs.promises.open 을 잠시 붙잡는다
  const realOpen = fs.promises.open;
  let release; const gate = new Promise((r) => { release = r; });
  let opened = false;
  fs.promises.open = async function (...a) { const fh = await realOpen.apply(this, a); if (!opened && String(a[0]).includes('.atmp-')) { opened = true; await gate; } return fh; };
  try {
    const p = store.flushSnapshotsAsync();
    while (!opened) await new Promise((r) => setTimeout(r, 2));
    store.putSnapshot(snap('a', { collectedAt: 1_900_000_000_000 }));
    assert.deepEqual(store.flushSnapshotsNow(), { ok: true, wrote: true });
    // 비동기 쪽이 깨어나기 **전에** 이미 임시 파일이 없다 — 동기 쪽이 지웠다(종료 flush 뒤 프로세스가 끝나면 비동기 쪽은 깨어나지 못한다)
    assert.ok(!fs.readdirSync(path.dirname(FILE)).some((f) => /sanswitch-latest\.json\.atmp-/.test(f)), '동기 쓰기가 진행 중 임시 파일을 먼저 지웠다');
    release();
    const r = await p;
    assert.equal(r.superseded, true, JSON.stringify(r));
  } finally { fs.promises.open = realOpen; }
  assert.equal(readFile().a.collectedAt, 1_900_000_000_000, '새 본문이 남는다');
  assert.equal(readFile().a.ports.list.length, 0);
  assert.ok(!fs.readdirSync(path.dirname(FILE)).some((f) => /sanswitch-latest\.json\.a?tmp-/.test(f)), '임시 파일이 남지 않는다');
});

test('④ 진행 중인 비동기 쓰기가 있으면 종료 flush 가 쓴다', async () => {
  for (let i = 0; i < 20; i++) store.putSnapshot(big(`e${i}`, 300));
  const p = store.flushSnapshotsAsync({ sliceMs: 1e-6 });
  await new Promise((r) => setImmediate(r));
  assert.equal(store.snapshotStoreStatus().pending, true, '비동기가 dirty 를 가져갔어도 대기분이다');
  runExitFlush('test');
  assert.equal(Object.keys(readFile()).length, 20, '종료 flush 가 썼다');
  await p;
});

test('⑤ 직렬화 중 put → 대기분이 남고 다음 flush 가 새 값을 쓴다', async () => {
  for (let i = 0; i < 20; i++) store.putSnapshot(big(`p${i}`, 300));
  const p = store.flushSnapshotsAsync({ sliceMs: 1e-6 });
  await new Promise((r) => setImmediate(r));
  store.putSnapshot(snap('p0', { collectedAt: 1_950_000_000_000 }));
  const r = await p;
  assert.equal(r.wrote, true);
  assert.equal(store.snapshotStoreStatus().pending, true, '직렬화 중 들어온 변경은 대기분');
  assert.deepEqual(await store.flushSnapshotsAsync(), { ok: true, wrote: true });
  assert.equal(readFile().p0.collectedAt, 1_950_000_000_000);
  assert.equal(store.snapshotStoreStatus().pending, false);
});

test('⑥ 동기 flush 가 실패하면 비동기가 가져간 변경도 대기분으로 남는다', async () => {
  for (let i = 0; i < 20; i++) store.putSnapshot(big(`f${i}`, 300));
  const p = store.flushSnapshotsAsync({ sliceMs: 1e-6 });
  await new Promise((r) => setImmediate(r));
  const realRename = fs.renameSync;
  fs.renameSync = () => { const e = new Error('ENOSPC (시험)'); e.code = 'ENOSPC'; throw e; };
  let r;
  try { r = await quiet(async () => store.flushSnapshotsNow()); } finally { fs.renameSync = realRename; }
  assert.equal(r.ok, false);
  await p;
  assert.equal(store.snapshotStoreStatus().pending, true, '잃지 않는다');
  assert.deepEqual(await store.flushSnapshotsAsync(), { ok: true, wrote: true });
  assert.equal(Object.keys(readFile()).length, 20);
});

test('⑥-2 빈 맵의 비동기 flush 는 {} — 마지막 장비 삭제의 동기 flush 가 실패한 뒤', async () => {
  store.putSnapshot(snap('only'));
  assert.deepEqual(store.flushSnapshotsNow(), { ok: true, wrote: true });
  const realRename = fs.renameSync;
  fs.renameSync = () => { const e = new Error('ENOSPC (시험)'); e.code = 'ENOSPC'; throw e; };
  try { await quiet(async () => store.dropSnapshot('only')); } finally { fs.renameSync = realRename; }
  assert.equal(store.snapshotStoreStatus().pending, true, '삭제가 대기분으로 남는다');
  assert.deepEqual(await store.flushSnapshotsAsync(), { ok: true, wrote: true });
  assert.equal(fs.readFileSync(FILE, 'utf8'), '{}', '동기 flush 와 같은 빈 객체');
});

test('⑦ 미리 읽기 — 비동기로 읽고, 이미 생긴 맵은 덮지 않는다', async () => {
  fs.writeFileSync(FILE, JSON.stringify({ x: snap('x'), y: snap('y') }));
  assert.equal(await store.preloadSnapshots(), true);
  assert.deepEqual(store.localSnapshots().map((s) => s.deviceId).sort(), ['x', 'y']);
  // 이미 맵이 있으면 읽지 않는다
  fs.writeFileSync(FILE, JSON.stringify({ z: snap('z') }));
  assert.equal(await store.preloadSnapshots(), false);
  assert.deepEqual(store.localSnapshots().map((s) => s.deviceId).sort(), ['x', 'y']);
  // 읽는 도중 load() 가 먼저 맵을 만들고 put 이 들어가면 그 맵을 지킨다
  store._resetForTest();
  const p = store.preloadSnapshots();
  store.putSnapshot(snap('new'));                // 동기 load() — 파일의 z 와 함께 맵이 생긴다
  assert.equal(await p, false);
  assert.ok(store.getSnapshot('new'), 'put 이 사라지지 않는다');
  assert.ok(store.getSnapshot('z'));
});

test('⑧ 큰 파일 flush 의 최대 연속 블록 ≪ 동기 flush', async () => {
  for (let i = 0; i < 120; i++) store.putSnapshot(big(`b${i}`, 1500));
  const gapOf = async (fn) => {
    let last = performance.now(); let max = 0;
    const iv = setInterval(() => { const n = performance.now(); max = Math.max(max, n - last); last = n; }, 1);
    await new Promise((r) => setTimeout(r, 20));
    last = performance.now(); max = 0;
    const t0 = performance.now();
    await fn();
    await new Promise((r) => setTimeout(r, 5));
    clearInterval(iv);
    return { max, total: performance.now() - t0 };
  };
  const sync = await gapOf(async () => { store.putSnapshot(big('b0', 1500)); store.flushSnapshotsNow(); });
  // 비동기 쪽은 두 번 재서 작은 쪽 — 다른 시험과 CPU 를 나눌 때 GC · 스케줄 한 번이 섞여 거짓 실패가 났다(관련 시험 묶음 실측). 되돌려 동기로 쓰면 두 번 다 크다.
  let asy = null;
  for (let k = 0; k < 2; k++) {
    store.putSnapshot(big(`b${k + 1}`, 1500));
    const g = await gapOf(() => store.flushSnapshotsAsync());
    if (!asy || g.max < asy.max) asy = g;
  }
  console.log(`  동기 flush 최대 블록 ${sync.max.toFixed(1)}ms · 비동기 ${asy.max.toFixed(1)}ms(합 ${asy.total.toFixed(0)}ms)`);
  assert.ok(sync.max >= 30, `시험 크기가 충분하다(동기 ${sync.max.toFixed(1)}ms)`);
  assert.ok(asy.max <= Math.max(sync.max / 3, 40), `비동기 최대 블록 ${asy.max.toFixed(1)}ms ≤ 동기 ${sync.max.toFixed(1)}ms 의 1/3(바닥 40ms)`);
  assert.equal(Object.keys(readFile()).length, 120);
});

test('⑨ 데모 조립 줄 — 동시에 부른 조립 사이마다 이벤트 루프 한 바퀴가 돈다', async () => {
  const { _demoBuildInTurnForTest: inTurn } = await import('../src/sanswitch/poller.js');
  let ticks = 0; let stop = false;
  const tick = () => { if (stop) return; ticks++; setTimeout(tick, 0); };
  setTimeout(tick, 0);
  await new Promise((r) => setTimeout(r, 5));
  const at = [];
  const busy = (ms) => { const t = performance.now(); while (performance.now() - t < ms) { /* 조립 흉내 */ } };
  await Promise.all([0, 1, 2, 3, 4, 5].map((i) => inTurn(() => { at.push(ticks); busy(8); return i; })));
  stop = true;
  for (let i = 1; i < at.length; i++) assert.ok(at[i] > at[i - 1], `조립 ${i - 1} → ${i} 사이에 타이머가 돌았다(${at.join(',')})`);
  // 한 조립이 던져도 줄은 멈추지 않는다
  await assert.rejects(inTurn(() => { throw new Error('x'); }));
  assert.equal(await inTurn(() => 7), 7);
});

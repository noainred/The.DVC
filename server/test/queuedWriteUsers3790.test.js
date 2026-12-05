import './_isolateConfig.js';
/**
 * v3.79 3차 — 주기 상태 파일을 대기열 원자 쓰기(util/queuedWrite.js)로 옮긴 모듈들의 회귀 고정(2026-12-04 주 스레드 fsync 전수 측정 — 동기 원자 쓰기 205~699ms 멈춤).
 *   ① iDRAC 인벤토리: 조각 직렬화 본문 = 통째 직렬화 본문(숫자 키 · 못 쓰는 값 · 같은 키) · 조각마다 양보한다
 *   ② iDRAC 인벤토리: 저장 경로는 주 스레드에서 디스크를 기다리지 않는다 · 직렬화 도중 종료 flush 는 지금 상태를 쓰고 늦게 끝난 직렬화는 옛 상태를 넣지 않는다
 *   ③ VM 복제(TIMING-01 · v2.794): 스냅샷 · 클론 · 스냅샷 삭제 · 검증 전원 켜기를 요청하는 순간 실행 · 검증 기록이 **디스크에** 있다
 *      (실제 runner · vsOps + 가짜 vSphere — 비동기 rename 을 늦춰 '기다리지 않으면 옛 디스크' 를 실제로 만든다) — ③ 실행기 · ④ 검증(vsOps)
 *   ⑤ 대기열 쓰기 실패(주입)는 쓰는 쪽의 변경 표지를 되살린다 — 로그 커서 · 스토리지 스냅샷 · 디스크 배드 커서
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const TMP_DIRS = [];
const tmpDir = (prefix) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); TMP_DIRS.push(d); return d; };
const rmTmpDirs = () => { for (const d of TMP_DIRS) { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 늦은 종료 flush 와의 경합 — exit 에서 한 번 더 */ } } };
test.after(() => { rmTmpDirs(); process.once('exit', () => { try { rmTmpDirs(); } catch { /* */ } }); });
const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const u = (p) => JSON.stringify(pathToFileURL(path.join(SRC, p)).href);

const Q = await import('../src/util/queuedWrite.js');
const inv = await import('../src/idrac/invCache.js');

test('① 조각 직렬화 본문은 통째 직렬화와 같다 — 숫자 키 · 못 쓰는 값 · 같은 키 · 양보', async () => {
  const entries = [['b', { x: 1 }], [7, { n: 7 }], ['a', undefined], ['f', () => 1], ['7', { n: 'str7' }], ['c', [1, 'two', null]], ['d', 'quote"\\\n']];
  const whole = JSON.stringify(Object.fromEntries(entries));
  const sliced = await inv.serializeSliced(entries, { sliceMs: 0.0001 });
  assert.deepEqual(JSON.parse(sliced), JSON.parse(whole));
  assert.deepEqual(await inv.serializeSliced([]).then(JSON.parse), {});
  // 양보 — 조각 사이에 타이머가 돈다
  const big = Array.from({ length: 400 }, (_, i) => [`s${i}`, { list: Array.from({ length: 200 }, (_, j) => ({ j, name: `part-${j}` })) }]);
  let ticks = 0; const iv = setInterval(() => { ticks++; }, 0);
  try { await inv.serializeSliced(big, { sliceMs: 1 }); } finally { clearInterval(iv); }
  assert.ok(ticks >= 2, `조각 사이에 타이머가 돈다(${ticks})`);
});

test('② 저장은 주 스레드에서 디스크를 기다리지 않고 · 직렬화 도중 종료 flush 는 지금 상태를 쓴다', async () => {
  const FILE = inv._inventoryFileForTest();
  const realOpen = fs.openSync; const realFsync = fs.fsyncSync; let syncWrites = 0;
  fs.openSync = (...a) => { if (String(a[0]).includes('idrac-inventory.json')) syncWrites++; return realOpen(...a); };
  fs.fsyncSync = (...a) => realFsync(...a);
  try {
    for (let i = 0; i < 300; i++) inv.setInventory(`srv${i}`, { collectedAt: 1, i, parts: Array.from({ length: 30 }, (_, j) => ({ j })) });
    await inv._persistNowForTest();
    assert.equal(await Q.queuedIdle(), true);
  } finally { fs.openSync = realOpen; fs.fsyncSync = realFsync; }
  assert.equal(syncWrites, 0, '주기 저장은 동기 쓰기(openSync)를 하지 않는다');
  assert.equal(JSON.parse(fs.readFileSync(FILE, 'utf8')).srv299.i, 299);
  // 직렬화 도중 종료 flush — 지금 상태(이후 바뀐 값 포함)를 쓰고, 늦게 끝난 직렬화는 대기열에 넣지 않는다
  inv.setInventory('srv0', { collectedAt: 2, i: 'A' });
  const p = inv._persistNowForTest();             // 조각 직렬화 시작(첫 양보에서 멈춘다)
  inv.setInventory('srv1', { collectedAt: 2, i: 'B' });   // 직렬화가 뜬 목록 뒤의 변경
  assert.equal(inv._flushInventoryForTest(), true, '넘기지 않은 변경이 있어 동기로 썼다');
  await p; assert.equal(await Q.queuedIdle(), true);
  const disk = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  assert.equal(disk.srv0.i, 'A'); assert.equal(disk.srv1.i, 'B', '늦게 끝난 직렬화(B 이전 상태)가 덮지 않았다');
  assert.equal(Q.queuedData(FILE), undefined);
  assert.equal(inv._flushInventoryForTest(), false, '넘길 변경 없음');
});

test('③ VM 복제 — 스냅샷 · 클론 · 삭제 · 검증 전원 켜기를 요청하는 순간 실행 기록이 디스크에 있다', () => {
  const cfg = tmpDir('qwu3790-');
  fs.writeFileSync(path.join(cfg, 'vcenters.json'), JSON.stringify({ vcenters: [{ id: 'vcA', host: 'https://127.0.0.1:1', username: 'u', password: 'p' }] }));
  const FILE = JSON.stringify(path.join(cfg, 'vm-clone.json'));
  const script = `
    import { mock } from 'node:test';
    import fs from 'node:fs';
    const seen = [];
    const disk = (jobId) => { try { const j = JSON.parse(fs.readFileSync(${FILE}, 'utf8')).jobs.find((x) => x.id === jobId); return j || null; } catch { return null; } };
    // 비동기 rename 을 늦춘다 — 기다리지 않고 외부 작업을 요청하면 디스크는 아직 옛 본문이다
    const realRename = fs.promises.rename;
    fs.promises.rename = async (...a) => { await new Promise((r) => setTimeout(r, 40)); return realRename.apply(fs.promises, a); };
    globalThis.JOB = '';
    mock.module(${u('vmclone/vsphere.js')}, { namedExports: {
      VimSoapClient: class { constructor(vc) { this.vc = vc; } async login() {} async logout() {}
        async retrieveObjectProps(type, ref, props) {
          if (type === 'VirtualMachine' && props.includes('config.instanceUuid')) return [{ props: { name: 'web01', 'config.instanceUuid': 'u-A', 'summary.storage.committed': '1', 'summary.storage.uncommitted': '0', datastore: '' } }];
          if (type === 'Datastore') return [{ props: { 'summary.freeSpace': String(500 * 1024 ** 3), 'summary.capacity': String(1000 * 1024 ** 3), 'summary.accessible': 'true' } }];
          return [{ props: {} }];
        } },
      createSnapshot: async (c, ref, o = {}) => { const j = disk(globalThis.JOB); seen.push(['snapshot', o.name, j?.running?.snapName || null, j?.verifying?.snapName || null]); return 'snapshot-1'; },
      removeSnapshot: async () => { const j = disk(globalThis.JOB); seen.push(['remove', j?.running?.phase || null, j?.running?.snapRef || null]); },
      parentFolderOf: async () => 'group-v1',
      cloneFromSnapshot: async (c, o) => { const j = disk(globalThis.JOB); seen.push(['clone', o.name, j?.running?.cloneName || null, j?.running?.snapRef || null]); return 'vm-200'; },
      destroyClone: async () => ({ gone: true }),
      vmFilePaths: async () => ({ vmx: '[ds1] web01/web01.vmx', files: [] }),
      parseDsPath: () => null, backupFileFilter: () => true, datacenterPathOf: async () => 'DC1', downloadDsFile: async () => 1,
    } });
    mock.module(${u('store.js')}, { namedExports: { store: { get: () => ({ datastores: [{ id: 'vcA:datastore-1', vcenterId: 'vcA', name: 'ds1' }], vms: [] }) } } });
    const st = await import(${u('vmclone/store.js')});
    const r = await import(${u('vmclone/runner.js')});
    const sleep = (ms) => new Promise((x) => setTimeout(x, ms));
    const j = st.saveJob({ vcenterId: 'vcA', vmId: 'vcA:vm-1', vmName: 'web01', dest: { type: 'datastore', datastoreName: 'ds1' }, schedule: { mode: 'manual' }, keep: 3 });
    globalThis.JOB = j.id;
    r.enqueueRun(j.id, 'manual');
    for (let i = 0; i < 600 && (r.runnerStatus().running || r.runnerStatus().queued.length); i++) await sleep(10);
    console.log(JSON.stringify({ seen, last: st.getJob(j.id).lastRun }));
    process.exit(0);
  `;
  const res = spawnSync(process.execPath, ['--experimental-test-module-mocks', '--input-type=module', '-e', script],
    { encoding: 'utf8', timeout: 60_000, env: { ...process.env, CONFIG_DIR: cfg, DATA_SOURCE: 'live' } });
  assert.equal(res.status, 0, res.stderr);
  const o = JSON.parse(res.stdout.trim().split('\n').pop());
  assert.equal(o.last?.ok, true, JSON.stringify(o.last));
  const snap = o.seen.find((x) => x[0] === 'snapshot'); const clone = o.seen.find((x) => x[0] === 'clone'); const rm = o.seen.find((x) => x[0] === 'remove');
  assert.ok(snap && clone && rm, JSON.stringify(o.seen));
  assert.equal(snap[2], snap[1], '스냅샷 요청 순간 디스크에 그 스냅샷 이름의 실행 기록');
  assert.equal(clone[2], clone[1], '클론 요청 순간 디스크에 사본 이름'); assert.equal(clone[3], 'snapshot-1', '스냅샷 ref 도');
  assert.equal(rm[1], 'remove-snapshot', '스냅샷 삭제 요청 순간 디스크에 단계');
});

test('④ VM 복제 검증 — 스냅샷 · NIC 끊기 · 전원 켜기를 요청하는 순간 검증 기록(스냅샷 이름 · ref · 단계)이 디스크에 있다', () => {
  const cfg = tmpDir('qwu3790v-');
  fs.writeFileSync(path.join(cfg, 'vcenters.json'), JSON.stringify({ vcenters: [{ id: 'vcA', host: 'https://127.0.0.1:1', username: 'u', password: 'p' }] }));
  const FILE = JSON.stringify(path.join(cfg, 'vm-clone.json'));
  const script = `
    import { mock } from 'node:test';
    import fs from 'node:fs';
    const seen = [];
    const disk = (jobId) => { try { return JSON.parse(fs.readFileSync(${FILE}, 'utf8')).jobs.find((x) => x.id === jobId)?.verifying || null; } catch { return null; } };
    const realRename = fs.promises.rename;
    fs.promises.rename = async (...a) => { await new Promise((r) => setTimeout(r, 40)); return realRename.apply(fs.promises, a); };
    globalThis.JOB = ''; let power = 'poweredOff';
    const noop = async () => {};
    mock.module(${u('vmclone/vsphere.js')}, { namedExports: {
      VimSoapClient: class { constructor(vc) { this.vc = vc; } async login() {} async logout() {} },
      vmStateOf: async () => ({ name: 'web01-clone', powerState: power }),
      createSnapshot: async (c, ref, o = {}) => { const v = disk(globalThis.JOB); seen.push(['snapshot', o.name, v?.snapName || null, v?.phase || null]); return 'snapshot-9'; },
      disconnectAllNics: async () => { const v = disk(globalThis.JOB); seen.push(['nic', v?.snapRef || null, v?.phase || null]); },
      powerOnVm: async () => { const v = disk(globalThis.JOB); seen.push(['power', v?.phase || null]); power = 'poweredOn'; },
      waitToolsRunning: async () => 1234,
      powerOffVm: async () => { power = 'poweredOff'; },
      revertToSnapshot: noop, removeSnapshot: noop,
      parentFolderOf: noop, cloneFromSnapshot: noop, attachNasToHost: noop, detachNasFromHost: noop, validateNfsDsSpec: () => null,
      vmCommittedBytes: async () => 0, nicDisconnectSpec: () => ({}), findVmsByName: async () => [], destroyClone: async () => ({ gone: true }),
    } });
    const st = await import(${u('vmclone/store.js')});
    const ops = await import(${u('vmclone/vsOps.js')});
    const j = st.saveJob({ vcenterId: 'vcA', vmId: 'vcA:vm-1', vmName: 'web01', dest: { type: 'datastore', datastoreName: 'ds1' }, schedule: { mode: 'manual' }, keep: 3 });
    st.recordRun(j.id, { ok: true, detail: 'seed', ms: 1, addClone: { ref: 'vm-200', name: 'web01-clone', at: Date.now() } });
    globalThis.JOB = j.id;
    const r = await ops.verifyClone(st.getJob(j.id), 'vm-200');
    console.log(JSON.stringify({ seen, r }));
    process.exit(0);
  `;
  const res = spawnSync(process.execPath, ['--experimental-test-module-mocks', '--input-type=module', '-e', script],
    { encoding: 'utf8', timeout: 60_000, env: { ...process.env, CONFIG_DIR: cfg, DATA_SOURCE: 'live' } });
  assert.equal(res.status, 0, res.stderr);
  const o = JSON.parse(res.stdout.trim().split('\n').pop());
  assert.equal(o.r?.ok, true, JSON.stringify(o.r));
  const snap = o.seen.find((x) => x[0] === 'snapshot'); const nic = o.seen.find((x) => x[0] === 'nic'); const pw = o.seen.find((x) => x[0] === 'power');
  assert.ok(snap && nic && pw, JSON.stringify(o.seen));
  assert.equal(snap[2], snap[1], '스냅샷 요청 순간 디스크에 그 스냅샷 이름의 검증 기록(재시작 뒤 되돌릴 근거)');
  assert.equal(snap[3], 'snapshot');
  assert.equal(nic[1], 'snapshot-9', 'NIC 끊기 전 디스크에 스냅샷 ref'); assert.equal(nic[2], 'nic');
  assert.equal(pw[1], 'power', '전원 켜기 전 디스크에 단계 power(재시작 뒤 켜진 사본을 끈다)');
});

test('⑤ 대기열 쓰기가 실패하면 쓰는 쪽의 변경 표지를 되살린다 — 로그 커서 · 스토리지 스냅샷 · 디스크 배드 커서(다음 저장이 다시 쓴다)', async (t) => {
  const { config } = await import('../src/config.js');
  t.mock.method(console, 'warn', () => {}); t.mock.method(console, 'log', () => {});
  const failOnce = (needle) => {
    const real = fs.promises.open; let armed = true;
    fs.promises.open = async function (p, ...a) {
      if (armed && String(p).includes(needle)) { armed = false; throw Object.assign(new Error('주입 ENOSPC'), { code: 'ENOSPC' }); }
      return real.call(this, p, ...a);
    };
    return () => { fs.promises.open = real; };
  };
  // 로그 커서
  const P = await import('../src/logs/poller.js');
  P._resetCursorsForTest();
  let undo = failOnce('vcenter-logs-cursor.json');
  try { assert.equal(P.saveCursorFile({ force: true }), true); assert.equal(await Q.queuedIdle(), true); } finally { undo(); }
  assert.equal(fs.existsSync(path.join(config.configDir, 'vcenter-logs-cursor.json')), false, '전제: 주입한 실패로 파일이 없다');
  assert.equal(P.saveCursorFile(), true, '실패한 커서 저장은 표지를 되살린다 — 다음 주기 저장(force 없이)이 다시 쓴다');
  assert.equal(await Q.queuedIdle(), true);
  assert.ok(fs.existsSync(path.join(config.configDir, 'vcenter-logs-cursor.json')));
  // 스토리지 스냅샷
  const S = await import('../src/storage/store.js');
  S._resetForTest();
  S.putSnapshot({ deviceId: 'st-1', name: 'a' });
  undo = failOnce('storage-latest.json');
  try { assert.equal(S.flushSnapshotsQueued().queued, true); assert.equal(await Q.queuedIdle(), true); } finally { undo(); }
  const s1 = S.snapshotStoreStatus();
  assert.equal(s1.pending, true, '실패한 스냅샷 저장은 대기분으로 남는다');
  assert.equal(s1.failures, 1); assert.equal(s1.lastErrorCode, 'ENOSPC');
  S.flushSnapshotsQueued(); assert.equal(await Q.queuedIdle(), true);
  assert.equal(S.snapshotStoreStatus().pending, false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(config.configDir, 'storage-latest.json'), 'utf8'))['st-1'].name, 'a');
  S._resetForTest();
  // 디스크 배드 커서
  const D = await import('../src/diskbad/cursors.js');
  const DF = path.join(config.configDir, 'diskbad-cursors.json');
  D._resetCursorsForTest();
  undo = failOnce('diskbad-cursors.json');
  try { D.saveCursors({ s1: { entryId: 'e1', created: 5, complete: true } }); assert.equal(await Q.queuedIdle(), true); } finally { undo(); }
  assert.equal(fs.existsSync(DF), false, '전제: 주입한 실패로 파일이 없다');
  D.flushCursors();
  assert.equal(await Q.queuedIdle(), true);
  assert.equal(JSON.parse(fs.readFileSync(DF, 'utf8')).s1.entryId, 'e1', '실패 뒤 스캔 끝 flush 가 다시 쓴다');
});

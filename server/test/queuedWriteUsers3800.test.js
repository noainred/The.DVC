import './_isolateConfig.js';
/**
 * v3.80 3차 — 주기 상태 파일을 대기열 원자 쓰기(util/queuedWrite.js)로 옮긴 모듈들의 회귀 고정(2026-12-04 주 스레드 fsync 전수 측정 — 동기 원자 쓰기 205~699ms 멈춤).
 *   ① iDRAC 인벤토리: 조각 직렬화 본문 = 통째 직렬화 본문(숫자 키 · 못 쓰는 값 · 같은 키) · 조각마다 양보한다 · Buffer 조각판을 이으면 같은 바이트(반증 F3)
 *   ② iDRAC 인벤토리: 저장 경로는 주 스레드에서 디스크를 기다리지 않는다 · 대기열에 Buffer 조각을 넘긴다 · 직렬화 도중 종료 flush 는 지금 상태를 쓰고 늦게 끝난 직렬화는 옛 상태를 넣지 않는다
 *   ③ VM 복제(TIMING-01 · v2.794): 스냅샷 · 클론 · 스냅샷 삭제 · 검증 전원 켜기를 요청하는 순간 실행 · 검증 기록이 **디스크에** 있다
 *      (실제 runner · vsOps + 가짜 vSphere — 비동기 rename 을 늦춰 '기다리지 않으면 옛 디스크' 를 실제로 만든다) — ③ 실행기 · ④ 검증(vsOps)
 *      ③b(v3.80 반증 F4 — 시험이 지나가지 않던 경로): 정지점 실패 뒤 재시도 스냅샷 · NFS 내려받기 앞에도 · 다음 잡의 첫 외부 작업 순간 앞 잡의 끝도 디스크에
 *   ⑤ 대기열 쓰기 실패(주입)는 쓰는 쪽의 변경 표지를 되살린다 — 로그 커서 · 스토리지 스냅샷 · 디스크 배드 커서
 *   ⑥ 저활용 · 용량 다시 계산의 내구 쓰기는 keepOnFail:false(반증 F5)
 *   ⑦ 2차 G1(재현 고정) — 사용자 동작의 동기 저장 실패 본문은 종료 flush 가 쓰지 않는다(svcmon 옵션 · vmclone 손상 상태 · 운영자 수동 복구본)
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
  // 반증 F3 — Buffer 조각판(대기열에 넘기는 것)은 이어 붙이면 문자열판과 같은 바이트 · 조각이 여럿이어도(한글 포함) · 모두 Buffer
  const kor = [...entries, ['한', { 설명: '한글 '.repeat(50) }], ['z', { list: Array.from({ length: 40 }, (_, j) => `p${j}`) }]];
  for (const chunkChars of [1, 16, 64 * 1024]) {
    const parts = await inv.serializeSliced(kor, { sliceMs: 0.0001, asBuffers: true, chunkChars });
    assert.ok(Array.isArray(parts) && parts.every((b) => Buffer.isBuffer(b)), 'Buffer 배열');
    if (chunkChars < 64) assert.ok(parts.length > 3, `조각이 여럿(${parts.length})`);
    assert.equal(Buffer.concat(parts).toString('utf8'), await inv.serializeSliced(kor, { sliceMs: 0.0001 }));
  }
  assert.deepEqual(JSON.parse(Buffer.concat(await inv.serializeSliced([], { asBuffers: true })).toString()), {});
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
    const handed = Q.queuedData(FILE);   // 반증 F3 — 대기열에 넘긴 본문은 Buffer 조각 배열(문자열 join · UTF-8 변환을 주 스레드에서 한 번에 하지 않는다)
    assert.ok(Array.isArray(handed) && handed.length >= 1 && handed.every((b) => Buffer.isBuffer(b)), `넘긴 본문 형태(${Array.isArray(handed) ? 'array' : typeof handed})`);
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

test('③b VM 복제 — 정지점 재시도 스냅샷 · NFS 내려받기 앞에도 실행 기록이 디스크에(반증 F4) · 다음 잡의 첫 외부 작업 순간 앞 잡의 끝도 디스크에', () => {
  const cfg = tmpDir('qwu3790b-');
  const mp = tmpDir('qwu3790nfs-');
  fs.writeFileSync(path.join(cfg, 'vcenters.json'), JSON.stringify({ vcenters: [{ id: 'vcA', host: 'https://127.0.0.1:1', username: 'u', password: 'p' }] }));
  const FILE = JSON.stringify(path.join(cfg, 'vm-clone.json'));
  const script = `
    import { mock } from 'node:test';
    import fs from 'node:fs';
    import path from 'node:path';
    const seen = [];
    const disk = (jobId) => { try { const j = JSON.parse(fs.readFileSync(${FILE}, 'utf8')).jobs.find((x) => x.id === jobId); return j || null; } catch { return null; } };
    const realRename = fs.promises.rename;
    fs.promises.rename = async (...a) => { await new Promise((r) => setTimeout(r, 40)); return realRename.apply(fs.promises, a); };
    globalThis.J1 = ''; globalThis.J2 = '';
    let snapCalls = 0;
    // 스냅샷 이름은 분 단위 도장이다 — 재시도가 다른 이름이 되게 첫 실패에서 시계를 1분 넘긴다(같은 분이면 두 이름이 같아 이 경로를 가리지 못한다)
    const realNow = Date.now; let off = 0; Date.now = () => realNow() + off;
    mock.module(${u('vmclone/vsphere.js')}, { namedExports: {
      VimSoapClient: class { constructor(vc) { this.vc = vc; } async login() {} async logout() {}
        async retrieveObjectProps(type, ref, props) {
          if (type === 'VirtualMachine' && props.includes('config.instanceUuid')) return [{ props: { name: 'web01', 'config.instanceUuid': 'u-A', 'summary.storage.committed': '1', 'summary.storage.uncommitted': '0', datastore: '' } }];
          if (type === 'Datastore') return [{ props: { 'summary.freeSpace': String(500 * 1024 ** 3), 'summary.capacity': String(1000 * 1024 ** 3), 'summary.accessible': 'true' } }];
          return [{ props: {} }];
        } },
      createSnapshot: async (c, ref, o = {}) => {
        snapCalls++;
        const j1 = disk(globalThis.J1); const j2 = disk(globalThis.J2);
        seen.push(['snapshot', snapCalls, o.name, !!o.quiesce, j1?.running?.snapName || null, j1?.running ? 'running' : 'clear', j1?.lastRun?.ok ?? null, j2?.running?.snapName || null]);
        if (snapCalls === 1) { off += 61_000; throw new Error('스냅샷 생성 실패: VSS 흉내'); }
        return 'snapshot-' + snapCalls;
      },
      removeSnapshot: async () => {},
      parentFolderOf: async () => 'group-v1',
      cloneFromSnapshot: async () => 'vm-200',
      destroyClone: async () => ({ gone: true }),
      vmFilePaths: async () => ({ vmx: '[ds1] web01/web01.vmx', files: [] }),
      parseDsPath: (p) => ({ ds: 'ds1', rel: 'web01/web01.vmx' }), backupFileFilter: () => true, datacenterPathOf: async () => 'DC1',
      downloadDsFile: async (c, vc, o) => {
        const j2 = disk(globalThis.J2);
        seen.push(['download', j2?.running?.phase || null, j2?.running?.destDir || null, path.dirname(path.dirname(path.dirname(o.destFile)))]);
        fs.mkdirSync(path.dirname(o.destFile), { recursive: true }); fs.writeFileSync(o.destFile, 'x'); return 1;
      },
    } });
    mock.module(${u('store.js')}, { namedExports: { store: { get: () => ({ datastores: [{ id: 'vcA:datastore-1', vcenterId: 'vcA', name: 'ds1' }], vms: [] }) } } });
    mock.module(${u('system/nfsMounts.js')}, { namedExports: { getMount: (id) => (id === 'm1' ? { id: 'm1' } : null), mountPointOf: () => ${JSON.stringify(mp)}, mountedSet: () => new Set([${JSON.stringify(mp)}]) } });
    const st = await import(${u('vmclone/store.js')});
    const r = await import(${u('vmclone/runner.js')});
    const sleep = (ms) => new Promise((x) => setTimeout(x, ms));
    const j1 = st.saveJob({ vcenterId: 'vcA', vmId: 'vcA:vm-1', vmName: 'web01', dest: { type: 'datastore', datastoreName: 'ds1' }, schedule: { mode: 'manual' }, keep: 3, quiesce: true });
    const j2 = st.saveJob({ vcenterId: 'vcA', vmId: 'vcA:vm-2', vmName: 'web02', dest: { type: 'nfs', mountId: 'm1' }, schedule: { mode: 'manual' }, keep: 3 });
    globalThis.J1 = j1.id; globalThis.J2 = j2.id;
    r.enqueueRun(j1.id, 'manual'); r.enqueueRun(j2.id, 'manual');
    for (let i = 0; i < 800 && (r.runnerStatus().running || r.runnerStatus().queued.length); i++) await sleep(10);
    console.log(JSON.stringify({ seen, last1: st.getJob(j1.id).lastRun, last2: st.getJob(j2.id).lastRun }));
    process.exit(0);
  `;
  const res = spawnSync(process.execPath, ['--experimental-test-module-mocks', '--input-type=module', '-e', script],
    { encoding: 'utf8', timeout: 60_000, env: { ...process.env, CONFIG_DIR: cfg, DATA_SOURCE: 'live' } });
  assert.equal(res.status, 0, res.stderr);
  const o = JSON.parse(res.stdout.trim().split('\n').pop());
  assert.equal(o.last1?.ok, true, JSON.stringify(o.last1)); assert.match(o.last1.detail, /정지점 스냅샷 실패/);
  assert.equal(o.last2?.ok, true, JSON.stringify(o.last2));
  const snaps = o.seen.filter((x) => x[0] === 'snapshot');
  assert.equal(snaps.length, 3, JSON.stringify(o.seen));
  const [first, retry, nfs] = snaps;
  assert.equal(first[3], true); assert.equal(first[4], first[2], '정지점 스냅샷 요청 순간 그 이름');
  assert.equal(retry[3], false); assert.notEqual(retry[2], first[2]);
  assert.equal(retry[4], retry[2], '재시도 스냅샷 요청 순간 디스크에 두 번째 이름(첫 이름만 있으면 재시작 정리가 고아 스냅샷을 못 찾는다)');
  assert.equal(nfs[5], 'clear', '다음 잡의 첫 외부 작업 순간 앞 잡의 실행 기록은 디스크에서 지워져 있다(본문이 파일 전체라 다음 잡의 내구 대기가 함께 싣는다)');
  assert.equal(nfs[6], true, '앞 잡의 결과도 디스크에 있다');
  assert.equal(nfs[7], nfs[2], 'NFS 잡도 스냅샷 이름을 먼저');
  const dl = o.seen.find((x) => x[0] === 'download');
  assert.ok(dl, JSON.stringify(o.seen));
  assert.equal(dl[1], 'download', 'NFS 내려받기 순간 디스크에 단계');
  assert.ok(dl[2] && dl[2].startsWith(mp), `NFS 내려받기 순간 디스크에 대상 폴더(실패 정리의 근거) — ${dl[2]}`);
  assert.equal(dl[3], dl[2], '기록된 폴더가 실제로 쓰는 폴더');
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

test('⑥ 저활용 · 용량 다시 계산의 내구 쓰기는 실패 본문을 들지 않는다(반증 F5 — 실패면 지난 결과 유지 · 전이 이벤트 없이 새 결과가 나중에 디스크에 가지 않게)', async () => {
  const { stripComments } = await import('./_stripComments.js');
  for (const [rel, fn] of [['bmusage/idle.js', 'saveIdleDurable'], ['bmusage/capacity.js', 'saveCapacityDurable']]) {
    const src = stripComments(fs.readFileSync(path.join(SRC, rel), 'utf8'));
    const line = src.split('\n').find((l) => l.includes(`async function ${fn}(`)) || '';
    assert.match(line, /writeFileDurable\(.*keepOnFail:\s*false/, `${rel} ${fn}`);
  }
});

test('⑦ 2차 G1(재현 고정) — 사용자 동작의 동기 저장이 실패하면 그 본문은 종료 flush 가 쓰지 않는다(svcmon 옵션 · vmclone 손상 상태 · 수동 복구본)', () => {
  const run = (script, cfg) => {
    const res = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 60_000, env: { ...process.env, CONFIG_DIR: cfg, DATA_SOURCE: 'live' } });
    assert.equal(res.status, 0, res.stderr);
    return JSON.parse(res.stdout.trim().split('\n').pop());
  };
  const failOpen = (marker, code) => `const realOpenSync = fs.openSync; let failed = 0;
    fs.openSync = function (p, ...rest) { if (String(p).includes(${JSON.stringify(marker)})) { failed++; throw Object.assign(new Error('흉내'), { code: ${JSON.stringify(code)} }); } return realOpenSync.call(fs, p, ...rest); };`;
  // svcmon — 저장 실패면 화면에 saved:false · 메모리는 이전 값(1회차 S8) → 종료 flush 뒤 디스크도 이전 값
  const cfg1 = tmpDir('qwu3800g1a-');
  const o1 = run(`
    import fs from 'node:fs'; import path from 'node:path';
    const { SETTING_KINDS } = await import(${u('linkcheck/settingsKinds.js')});
    const S = await import(${u('svcmon/settingsSync.js')});
    const { runExitFlush } = await import(${u('util/exitFlush.js')});
    const kinds = Object.keys(SETTING_KINDS).filter((k) => !S.EXCLUDED_KINDS[k]);
    const FILE = path.join(process.env.CONFIG_DIR, 'svcmon-settings-sync.json');
    const first = S.setOptions({ autoKinds: [kinds[0]] });
    ${failOpen('.svcmon-settings-sync.json.tmp-', 'EIO')}
    const warn = console.warn; console.warn = () => {};
    let second; try { second = S.setOptions({ autoKinds: [kinds[1]] }); } finally { fs.openSync = realOpenSync; console.warn = warn; }
    const mem = S.getOptions().autoKinds;
    runExitFlush();
    console.log(JSON.stringify({ k0: kinds[0], k1: kinds[1], first: first.saved, second: second.saved, failed, mem, disk: JSON.parse(fs.readFileSync(FILE, 'utf8')).options.autoKinds }));
  `, cfg1);
  assert.equal(o1.first, true); assert.equal(o1.failed > 0, true, '전제: 저장을 실제로 실패시켰다'); assert.equal(o1.second, false, '화면에는 실패');
  assert.deepEqual(o1.mem, [o1.k0], '메모리는 이전 값');
  assert.deepEqual(o1.disk, [o1.k0], '종료 flush 뒤에도 디스크는 이전 값(실패라고 알린 값이 재시작 뒤 적용되지 않는다)');
  // vmclone — 손상 파일(로드 오류) 중 관리자 저장 실패 → 종료 flush 가 그 본문을 '정상 파일' 로 만들지 않는다 · 운영자가 되돌린 복구본도 덮지 않는다
  for (const restore of [false, true]) {
    const cfg2 = tmpDir('qwu3800g1b-');
    const o2 = run(`
      import fs from 'node:fs'; import path from 'node:path';
      const FILE = path.join(process.env.CONFIG_DIR, 'vm-clone.json');
      fs.writeFileSync(FILE, '{"version":1,"jobs":[{"id":"vc-old-1"},{"id":"vc-old-2"}]  <<깨짐');
      const st = await import(${u('vmclone/store.js')});
      const { runExitFlush } = await import(${u('util/exitFlush.js')});
      const loadErr = !!st.jobsLoadError();
      ${failOpen('.vm-clone.json.tmp-', 'ENOSPC')}
      let err = null;
      try { st.saveJob({ vcenterId: 'vcA', vmId: 'vcA:vm-9', vmName: 'new01', dest: { type: 'datastore', datastoreName: 'ds1' }, schedule: { mode: 'manual' }, keep: 3 }); }
      catch (e) { err = e.code || 'ERR'; } finally { fs.openSync = realOpenSync; }
      if (${restore}) fs.writeFileSync(FILE, JSON.stringify({ version: 1, jobs: [{ id: 'vc-old-1', vmName: 'old1' }, { id: 'vc-old-2', vmName: 'old2' }], ops: [] }));
      runExitFlush();
      const after = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')).jobs.map((j) => j.vmName || j.id) : null;
      console.log(JSON.stringify({ loadErr, err, failed, after }));
    `, cfg2);
    assert.equal(o2.loadErr, true, '전제: 로드 오류'); assert.ok(o2.err, '관리자 저장은 오류'); assert.ok(o2.failed > 0, '전제: 쓰기를 실제로 실패시켰다');
    if (restore) assert.deepEqual(o2.after, ['old1', 'old2'], '운영자가 되돌린 복구본을 실패했던 본문이 덮지 않는다');
    else assert.ok(o2.after === null || !o2.after.includes('new01'), `실패한 관리자 저장이 정상 파일이 되지 않는다(${JSON.stringify(o2.after)})`);
  }
});

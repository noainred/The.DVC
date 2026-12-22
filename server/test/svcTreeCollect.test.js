/**
 * 서비스 인벤토리(vCenter 폴더 그대로) — 수집 쪽 재료 시험: VM 폴더 목록 · 중앙 정제 · VM/물리 디스크 · 네트워크 속도.
 */
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildVmFolders, sanitizeVmFolders, VM_FOLDERS_MAX, VM_FOLDER_DEPTH_MAX, VM_FOLDER_PATH_MAX } from '../src/vcenter/vmFolders.js';
import { parseDiskstats } from '../src/bmusage/parse/linuxProc.js';
import { VM_COUNTERS, summarizeVm, sanitizeVmPerfc } from '../src/contention/parse.js';
import { buildPerf, buildUsage, diskTotalBps } from '../src/bmusage/usage.js';
import { parseWinPerf } from '../src/bmusage/parse/winPerf.js';
import { WIN_PS } from '../src/bmusage/collectors/osSsh.js';
import { judgeServer } from '../src/corpusage/build.js';
import { sanitizeInventoryList } from '../src/routes/central.js';
import { openRawDb } from './_rawDb.js';

const F = (ref, name, parent) => ({ type: 'Folder', ref, props: { name, parent } });
const D = (ref, name, vmFolder) => ({ type: 'Datacenter', ref, props: { name, parent: 'group-d1', vmFolder } });

test('VM 폴더 목록 — 뿌리에서 이어진 VM 폴더만 · 호스트/데이터스토어 폴더는 빠지고 · 빈 폴더도 남는다', () => {
  const v = buildVmFolders([
    D('datacenter-1', 'DC-A', 'group-v1'),
    F('group-v1', 'vm', 'datacenter-1'), F('group-h1', 'host', 'datacenter-1'), F('group-h2', '랙', 'group-h1'), F('group-s1', 'datastore', 'datacenter-1'),
    F('group-v10', '가', 'group-v1'), F('group-v11', '나', 'group-v10'), F('group-v12', '빈폴더', 'group-v11'),
    F('group-v99', '끊긴가지', 'group-v98'),
  ]);
  assert.deepEqual(v.roots, [{ ref: 'group-v1', dc: 'DC-A' }]);
  assert.deepEqual(v.list.map((f) => [f.ref, f.parent, f.name]), [['group-v10', 'group-v1', '가'], ['group-v11', 'group-v10', '나'], ['group-v12', 'group-v11', '빈폴더']]);
  assert.equal(v.over, undefined);
});

test('VM 폴더 목록 — vmFolder 를 못 읽으면 데이터센터 아래 vm 폴더로 찾고, 그것도 없으면 null(빈 목록이 아니다)', () => {
  const v = buildVmFolders([D('datacenter-1', 'DC-A', undefined), F('group-v1', 'vm', 'datacenter-1'), F('group-v10', '가', 'group-v1')]);
  assert.equal(v.roots[0].ref, 'group-v1'); assert.equal(v.list.length, 1);
  assert.equal(buildVmFolders([D('datacenter-1', 'DC-A', undefined), F('group-h1', 'host', 'datacenter-1')]), null);
  assert.equal(buildVmFolders([]), null); assert.equal(buildVmFolders(null), null);
});

test('VM 폴더 목록 — 데이터센터가 둘이면 뿌리도 둘(같은 이름의 폴더를 합치지 않는다)', () => {
  const v = buildVmFolders([D('datacenter-1', 'A', 'group-v1'), D('datacenter-2', 'B', 'group-v2'), F('group-v1', 'vm', 'datacenter-1'), F('group-v2', 'vm', 'datacenter-2'), F('group-v3', '같은이름', 'group-v1'), F('group-v4', '같은이름', 'group-v2')]);
  assert.deepEqual(v.roots.map((r) => r.dc), ['A', 'B']); assert.equal(v.list.length, 2);
});

test('VM 폴더 목록 — 고리에 빠지지 않고 상한을 넘은 수를 밝힌다', () => {
  assert.deepEqual(buildVmFolders([D('dc', 'A', 'r'), F('a', 'a', 'b'), F('b', 'b', 'a')]).list, []);
  const objs = [D('dc', 'A', 'r')]; for (let i = 0; i < VM_FOLDERS_MAX + 7; i += 1) objs.push(F(`g${i}`, `f${i}`, 'r'));
  const v = buildVmFolders(objs); assert.equal(v.list.length, VM_FOLDERS_MAX); assert.equal(v.over, 7);
});

test('중앙 정제 — 아는 키만 · ref 꼴이 아니거나 이어지지 않은 폴더는 버리고 센다 · 모양이 아니면 null', () => {
  const s = sanitizeVmFolders({ roots: [{ ref: 'r', dc: 'A', x: 1 }, { ref: 'r', dc: '겹침' }], list: [
    { ref: 'a', parent: 'r', name: '가', evil: { a: 1 } }, { ref: 'a', parent: 'r', name: '겹친 ref' }, { ref: 'b b', parent: 'r', name: 'x' }, { ref: 'c', parent: 'zz', name: '끊김' }, { ref: 'd', parent: 'a', name: { o: 1 } }, null,
  ] });
  assert.deepEqual(s.value, { roots: [{ ref: 'r', dc: 'A' }], list: [{ ref: 'a', parent: 'r', name: '가' }] });
  assert.equal(s.dropped, 6);
  for (const bad of [[], 'x', { roots: [] }, { roots: [], list: [] }, { list: [] }]) assert.equal(sanitizeVmFolders(bad).value, null);
  assert.deepEqual(sanitizeVmFolders(null), { value: null, dropped: 0 });
});

test('중앙 정제 — VM 의 folderRef 는 moref 꼴 글자만', () => {
  const dropped = { notObject: 0, otherVcenter: 0, badId: 0, coerced: 0 };
  const out = sanitizeInventoryList([{ id: 'vc:vm-1', vcenterId: 'vc', folderRef: 'group-v10' }, { id: 'vc:vm-2', vcenterId: 'vc', folderRef: { a: 1 } }, { id: 'vc:vm-3', vcenterId: 'vc', folderRef: 'a b' }, { id: 'vc:vm-4', vcenterId: 'vc' }], 'vc', 10, dropped);
  assert.deepEqual(out.map((v) => v.folderRef), ['group-v10', null, null, undefined]);
});

test('VM 디스크 · 네트워크 속도 — 가상 디스크마다의 읽기 · 쓰기를 더하고(NFS · vSAN 에서도 값이 있다), 한 계열이라도 없으면 null · 구버전 엣지가 안 보내면 null', () => {
  assert.equal(VM_COUNTERS.diskRd, 'virtualDisk.read.average'); assert.equal(VM_COUNTERS.diskWr, 'virtualDisk.write.average'); assert.equal(VM_COUNTERS.netUse, 'net.usage.average');
  const ids = Object.fromEntries(Object.keys(VM_COUNTERS).map((k, i) => [k, String(i + 1)])); const go = (rd, wr, use, id = ids) => summarizeVm(new Map([[ids.diskRd, new Map(rd)], [ids.diskWr, new Map(wr)], [ids.diskUse, new Map([['', use]])], [ids.netUse, new Map([['', [50, 70]]])]]), id, 2, Date.now());
  const r = go([['scsi0:0', [100, 200]], ['scsi0:1', [10, 20]]], [['scsi0:0', [1, 2]], ['scsi0:1', [0, 0]]], [9_999, 9_999]);
  assert.deepEqual(r.diskKBps, { avg: 166.5, max: 222 }, '20초마다 넷을 더한다 — VM 전체 카운터(블록 저장소만 센다)는 쓰지 않는다'); assert.equal(r.netKBps.max, 70);
  assert.equal(go([['scsi0:0', [100, 200]]], [], [5, 5]).diskKBps, null, '쓰기를 못 읽었으면 모름 — 읽기만의 합을 전체라고 하지 않는다');
  assert.deepEqual(go([['scsi0:0', [100, 200]], ['scsi0:1', [10]]], [['scsi0:0', [1, 2]], ['scsi0:1', [1, 2]]], [5, 5]).diskKBps, { avg: 214, max: 214 }, '한 디스크의 표본이 모자라면(결측을 버림) 최근 쪽에서 맞춘 만큼만 더한다');
  const old = { ...ids, diskRd: undefined, diskWr: undefined }; assert.deepEqual(go([], [], [100, 300], old).diskKBps, { avg: 200, max: 300 }, '가상 디스크 카운터가 없는 vCenter 만 VM 전체 카운터로');
  const s = sanitizeVmPerfc({ at: Date.now(), samples: 15, readyPct: { avg: 1, max: 2 }, diskKBps: { avg: 5, max: 9, x: 1 } });
  assert.deepEqual(s.diskKBps, { avg: 5, max: 9 }); assert.equal(s.netKBps, null);
});

test('물리 서버 디스크 속도 — dm · md 를 두 번 세지 않고, 한 장치라도 못 읽으면 null', () => {
  assert.equal(diskTotalBps([{ name: 'sda', rBps: 10, wBps: 5 }, { name: 'nvme0n1', rBps: 1, wBps: 1 }, { name: 'dm-0', rBps: 11, wBps: 6 }, { name: 'md127', rBps: 11, wBps: 6 }]), 17);
  assert.equal(diskTotalBps([{ name: 'sda', rBps: 10, wBps: null }, { name: 'sdb', rBps: 1, wBps: 1 }]), null);
  assert.equal(diskTotalBps([{ name: 'dm-0', rBps: 11, wBps: 6 }, { name: 'dm-1', rBps: 3, wBps: 0 }]), 17);
  assert.equal(diskTotalBps([]), null);
});

test('물리 서버 디스크 속도 — 누적 카운터 두 번으로 계산되고 첫 표본은 null', () => {
  const now = Date.now() - (Date.now() % 3_600_000);
  const mk = (r, w) => ({ disks: [{ name: 'sda', reads: 1, writes: 1, readBytes: r, writeBytes: w, ioTicksMs: 0, weightedTicksMs: 0, inFlight: 0 }], nets: [] });
  const os = (c) => ({ kind: 'linux', perf: {}, counters: c });
  const first = buildPerf({ os: os(mk(0, 0)), now, lim: 600_000 });
  assert.equal(first.cols.disk_bps, null);
  const next = buildPerf({ os: os(mk(60_000_000, 6_000_000)), pc: mk(0, 0), pAt: now - 60_000, now, lim: 600_000 });
  assert.equal(next.cols.disk_bps, 1_100_000);
});

test('Windows 디스크 속도 — 볼륨 합 · 옛 스크립트(네 칸)는 null', () => {
  assert.match(WIN_PS, /DiskBytesPersec/);
  const snap = parseWinPerf('DISK=C:|3|100|50|1000\nDISK=D:|1|100|50|500\n');
  assert.deepEqual(snap.disks.map((d) => d.bytesPerSec), [1000, 500]);
  assert.deepEqual(parseWinPerf('DISK=C:|3|100|50\nDISK=D:|1|100|50|-4\n').disks.map((d) => d.bytesPerSec), [null, null]);
  const now = Date.now() - (Date.now() % 3_600_000);
  const u = (s) => buildUsage({ target: { key: 'k' }, os: { ...s, ok: true, osKind: 'windows' }, now });
  assert.equal((u(snap).row || u(snap)).disk_bps, 1500);
  const part = parseWinPerf('DISK=C:|3|100|50|1000\nDISK=D:|1|100|50|\n');
  assert.ok((u(part).row || u(part)).disk_bps == null);
});

test('법인별 판정이 신선한 행의 속도를 싣고, 오래된 행은 싣지 않는다', () => {
  const now = Date.now() - (Date.now() % 3_600_000);
  const row = { ts: now - 60_000, cpu_pct: 10, mem_pct: 20, disk_bps: 123, net_bps: '' };
  assert.deepEqual(judgeServer({ role: 'bm', row, now, freshMs: 600_000 }).io, { diskBps: 123, netBps: null });
  assert.equal(judgeServer({ role: 'bm', row: { ...row, ts: now - 3_600_000 }, now, freshMs: 600_000 }).io, undefined);
});

test('VM 폴더 목록 — 한 줄로 이어진 아주 깊은 폴더는 상한에서 자르고 센다(누적 길이 깊이의 제곱으로 늘지 않게) · 잘린 폴더의 아래도 싣지 않는다', () => {
  const chain = (n, name) => [D('dc', 'A', 'r'), ...Array.from({ length: n }, (_, i) => F(`g${i}`, name(i), i ? `g${i - 1}` : 'r'))];
  const v = buildVmFolders(chain(5_000, (i) => `n${i}`)); assert.equal(v.list.length, VM_FOLDER_DEPTH_MAX); assert.equal(v.over, 5_000 - VM_FOLDER_DEPTH_MAX);
  const refs = new Set(['r', ...v.list.map((f) => f.ref)]); assert.ok(v.list.every((f) => refs.has(f.parent)), '끊긴 가지가 없다');
  const w = buildVmFolders(chain(30, () => '가'.repeat(200))); const len = w.list.reduce((a, f) => a + 1 + f.name.length, 0); assert.ok(len <= VM_FOLDER_PATH_MAX && len > VM_FOLDER_PATH_MAX - 201, `누적 길 ${len}`); assert.equal(w.list.length + w.over, 30);
  // 개수 · 깊이 · 길 길이를 다 지켜도 길 글자의 합이 상한을 넘으면 거기서 자르고 센다
  const fat = buildVmFolders([...chain(0, () => ''), ...Array.from({ length: 80 }, (_, i) => Array.from({ length: 60 }, (_x, j) => F(`w${i}-${j}`, `${'나'.repeat(60)}${i}`, j ? `w${i}-${j - 1}` : 'r'))).flat()]); assert.ok(fat.list.length > 0 && fat.over > 0); assert.equal(fat.list.length + fat.over, 4_800);
  // 중앙 정제도 같은 상한 — 엣지가 보낸 넘친 수에 여기서 자른 수를 더하고, 버린 것(꼴이 틀림)과 섞지 않는다
  const s = sanitizeVmFolders({ roots: [{ ref: 'r', dc: 'A' }], over: 3, list: Array.from({ length: 100 }, (_, i) => ({ ref: `g${i}`, parent: i ? `g${i - 1}` : 'r', name: 'x' })) });
  assert.equal(s.value.list.length, VM_FOLDER_DEPTH_MAX); assert.equal(s.value.over, 3 + 100 - VM_FOLDER_DEPTH_MAX); assert.equal(s.dropped, 0);
});

test('중앙 정제 — 너무 긴 VM 위치 글자는 자르지 않고 null(잘린 길은 다른 폴더로 읽힌다)', () => {
  const dropped = { notObject: 0, otherVcenter: 0, badId: 0, coerced: 0 }; const ok = `/${'가'.repeat(4_000)}`;
  const out = sanitizeInventoryList([{ id: 'vc:vm-1', vcenterId: 'vc', folderPath: ok, vcDcPath: 'DC' }, { id: 'vc:vm-2', vcenterId: 'vc', folderPath: `/${'x'.repeat(4_096)}`, vcDcPath: 'y'.repeat(5_000) }], 'vc', 10, dropped);
  assert.deepEqual(out.map((v) => [v.folderPath, v.vcDcPath]), [[ok, 'DC'], [null, null]]); assert.equal(dropped.coerced, 2);
});

test('물리 서버 디스크 속도 — 파티션 · 위에 얹힌 장치 · 다중 경로를 두 번 세지 않는다(실제 장치 이름으로)', () => {
  const now = Date.now() - (Date.now() % 3_600_000); const lines = (names, sec) => names.map((x, i) => `8 ${i} ${x} 100 0 ${1_000 + sec} 10 100 0 0 10 0 100 100`);
  const bps = (names) => { const c = (sec) => ({ disks: parseDiskstats(lines(names, sec)), nets: [] }); return buildPerf({ os: { kind: 'linux', perf: {}, counters: c(600_000) }, pc: c(0), pAt: now - 300_000, now, lim: 3_600_000 }).cols.disk_bps; };
  const one = (600_000 * 512) / 300;   // 장치 하나가 300초 동안 읽은 양
  for (const names of [['sda', 'sda1', 'sda2'], ['sda', 'sda1', 'dm-0', 'dm-1'], ['mmcblk0', 'mmcblk0p1', 'mmcblk0p2'], ['nvme0c0n1', 'nvme0n1', 'nvme0n1p1'], ['sda', 'drbd0'], ['sda', 'bcache0'], ['sda', 'zd0', 'zd0p1'], ['sdb', 'emcpowera'], ['sda', 'cas1-1'], ['sda', 'md_d0'], ['sda', 'VxDMP1', 'VxVM1'], ['sda', 'sddlmaa']]) assert.equal(bps(names), one, names.join(' · '));
  assert.equal(bps(['sda', 'sdb', 'md0', 'md0p1']), one * 2, '실제 디스크가 둘이면 둘의 합'); assert.equal(bps(['sda', 'sddlm']), one * 2, 'sddlm 은 디스크가 아주 많은 서버의 실제 이름이기도 하다(다중 경로는 뒤에 글자가 더 붙는다)');
  // NVMe 다중 경로 — 앞 장치의 카운터가 0 에 머무는 커널 · 앞 장치 줄이 없는 커널 · 앞 장치도 세는 커널
  const d = (name, v) => ({ name, rBps: v, wBps: 0 }); const T = (o) => diskTotalBps(Object.entries(o).map(([k, v]) => d(k, v)));
  assert.equal(T({ nvme0n1: 0, nvme0c0n1: 100 }), 100); assert.equal(T({ nvme0n1: 0, nvme0c0n1: 50, nvme0c1n1: 50 }), 100); assert.equal(T({ nvme0c0n1: 50, nvme0c1n1: 50 }), 100); assert.equal(T({ nvme0n1: 100, nvme0c0n1: 50, nvme0c1n1: 50 }), 100);
  assert.equal(T({ nvme0n1: 10, nvme0n2: 20, nvme1n1: 30, sda: 1 }), 61, '이름공간 · 장치가 다르면 더한다'); assert.equal(T({ nvme0n1: 0, nvme0c0n1: 10, nvme0n2: 20, nvme0c0n2: 0 }), 30, '큰 쪽은 이름공간마다 고른다'); assert.equal(T({ nvme0n1: 0, nvme0c0n1: null }), null, '경로 하나를 못 읽었으면 0 이라고 하지 않는다');
});

test('예전 판이 만든 기간 파일에도 새 지표 열을 더해 적는다 — 없으면 그 달의 적재가 통째로 멈춘다', async () => {
  const month = await import('../src/bmusage/monthStore.js'); const db = await import('../src/bmusage/db.js');
  if (!(await month.monthStoreAvailable())) return;
  const now = Date.now(); const row = (ts, x = {}) => ({ key: 'st:OLD1', ts, name: 'srv', vcenterId: 'vc1', src: 'os', cpu_pct: 10, mem_pct: 20, net_bps: 1_000, disk_bps: 5_000_000, ...x }); const t0 = now - 20 * 60_000;
  assert.equal((await db.insertUsage([row(t0)], '')).ok, true); db._resetForTest();
  // 새 열이 없던 판으로 되돌린다 — 기간 파일마다 disk_bps 로 시작하는 열을 지운다
  const files = fs.readdirSync(month.dbDir()).filter((f) => /^bm-usage-.*\.db$/.test(f)); assert.ok(files.length >= 3, files.join(' ')); let cut = 0;
  for (const f of files) { const c = openRawDb(path.join(month.dbDir(), f)); try { for (const { name } of c.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()) for (const col of c.prepare(`PRAGMA table_info(${name})`).all().map((x) => x.name)) if (col.startsWith('disk_bps')) { c.exec(`ALTER TABLE ${name} DROP COLUMN ${col}`); cut += 1; } } finally { c.close(); } }
  assert.ok(cut >= 3, `지운 열 ${cut}`);
  const r = await db.insertUsage([row(t0 + 300_000)], ''); assert.equal(r.ok, true, JSON.stringify(r)); assert.ok(!r.errors?.length, JSON.stringify(r));
  const raw = await month.readRawRange({ key: 'st:OLD1', from: now - 3 * 3_600_000, to: now }); assert.deepEqual(raw.rows.map((x) => x.disk_bps), [null, 5_000_000], '옛 행은 빈 값(0 이 아니다) · 새 행은 값'); assert.deepEqual(raw.missingPeriods || [], []);
  const h = await month.readHourlyRange({ key: 'st:OLD1', from: now - 3 * 3_600_000, to: now }); const sum = (k) => h.rows.reduce((a, x) => a + (x[k] ?? 0), 0); assert.deepEqual([sum('samples'), sum('disk_bps_n'), sum('disk_bps_sum')], [2, 1, 5_000_000], '시간 합계 — 새 열은 그때부터 센다'); assert.deepEqual(h.missingPeriods || [], []);
  db._resetForTest();
});

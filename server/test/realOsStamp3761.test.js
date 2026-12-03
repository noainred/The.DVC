// v3.76.1 — 게스트 조회 저장소(inventory/osStore.js)의 쓰기 순서 표지 { wt 쓴 시각, sq 같은 밀리초 안 순번 }.
// 왜: main CI 에서 realOs369 S27 이 가끔 실패했다(5adb38d4 — error 가 null). JSON 들여오기가 '시도 시각 > 마지막 내보낸 시각'(엄격 비교)으로
//   새 레코드를 골라, 같은 밀리초에 쓴 실패 기록을 '이미 DB 에 있음' 으로 건너뛰었다(시계를 같은 ms 로 고정하면 20/20 재현).
//   같은 판정이 엣지가 보낸 레코드(시도 시각은 예전 · 쓴 것은 지금)도 건너뛰었다 — JSON 모드에서 받은 것이 DB 가 돌아올 때 사라졌다.
import './_isolateConfig.js';   // 첫 import — 이 시험은 설정 폴더에 DB · JSON 을 쓴다
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { config } from '../src/config.js';
import { osDb, osDbError, FILE as DB_FILE, _resetOsDb } from '../src/inventory/osDb.js';
import { _resetOsRecorder } from '../src/inventory/osRecorder.js';
import * as osStore from '../src/inventory/osStore.js';

const JSON_FILE = () => path.join(config.configDir, 'os-inventory.json');
const gvm = (vc, ref, guestOS = 'Red Hat Enterprise Linux 8 (64-bit)') => ({ id: `${vc}:${ref}`, name: ref, vcenterId: vc, host: 'esx1', cluster: 'c', guestOS, instanceUuid: '' });
const RHEL94 = { os: 'Red Hat Enterprise Linux 9.4 (Plow)', osVersion: '9.4', family: 'RHEL', osId: 'rhel', kernel: '5.14.0-427' };
const ROCKY9 = { os: 'Rocky Linux 9.4 (Blue Onyx)', osVersion: '9.4', family: 'Rocky', osId: 'rocky', kernel: '5.14.0-427' };

function fresh() {
  _resetOsRecorder(); osStore._resetOsStore(); _resetOsDb();
  for (const f of [DB_FILE(), `${DB_FILE()}-wal`, `${DB_FILE()}-shm`, `${DB_FILE()}.moved`, `${DB_FILE()}.blocker`, JSON_FILE()]) { try { fs.rmSync(f, { recursive: true, force: true }); } catch { /* */ } }
}
/** 이 프로세스가 DB 를 놓친다(재시작 + DB 자리에 폴더) — 다음 읽기 · 쓰기는 JSON 모드. realOs369 S27 과 같은 꼴. */
function loseDb() {
  osStore._resetOsStore();
  fs.mkdirSync(DB_FILE() + '.blocker', { recursive: true });
  const real = DB_FILE();
  _resetOsDb();
  fs.renameSync(real, real + '.moved');
  fs.mkdirSync(real, { recursive: true });
}
/** DB 가 돌아온다 — 다음 저장에서 DB 로 옮긴다(switchToDb · 들여오기). */
function restoreDb() {
  const real = DB_FILE();
  fs.rmSync(real, { recursive: true, force: true });
  fs.renameSync(real + '.moved', real);
  fs.rmSync(DB_FILE() + '.blocker', { recursive: true, force: true });
  _resetOsDb();
  osStore._flushOsStore();
  assert.equal(osStore.osStoreMode(), 'db');
}
const guestRows = () => osDb().db.prepare('SELECT * FROM vm_os_guest ORDER BY vm_id').all();   // * — 옛 판(칸 없음)에서도 같은 시험이 돈다(A/B)
/** 시계를 한 밀리초에 묶는다 — 빠른 기계에서 여러 단계가 같은 ms 에 찍히는 경우를 늘 만든다(realOs369 S27 의 main CI 실패). */
const realNow = Date.now;
function frozen(fn) {
  const t = realNow();
  Date.now = () => t;
  try { return fn(t); } finally { Date.now = realNow; }
}

test('① 같은 밀리초 — 내보낸 뒤 JSON 모드에서 쓴 실패 기록이 DB 가 돌아오면 실린다(realOs369 S27 을 시계 고정으로)', () => {
  for (let round = 0; round < 5; round++) {
    fresh();
    frozen(() => {
      osStore.getOsResults();
      osStore.upsertOs(gvm('vc-a', 'k1'), RHEL94);
      osStore.upsertOs(gvm('vc-a', 'k2'), RHEL94);
      osStore._flushOsStore();                       // DB 저장 + 내보내기(표지 = 이 ms · 지금까지 순번)
      loseDb();
      osStore.upsertOs(gvm('vc-a', 'k1'), null, '게스트 로그인 실패');   // 같은 ms · JSON 모드
      assert.equal(osStore.osStoreMode(), 'json');
      osStore.pruneMissing({ vcenters: [{ id: 'vc-a', status: 'connected' }], vms: [gvm('vc-a', 'k1')] }, { registryIds: ['vc-a'] });
      osStore._flushOsStore();
      restoreDb();
    });
    const rows = guestRows();
    assert.deepEqual(rows.map((r) => r.vm_id), ['vc-a:k1'], `회차 ${round}: JSON 모드에서 지운 행이 되살아났다`);
    assert.equal(rows[0].os, RHEL94.os, `회차 ${round}: 실패 기록이 성공한 OS 를 지웠다`);
    assert.equal(rows[0].error, '게스트 로그인 실패', `회차 ${round}: 같은 ms 에 쓴 실패 기록을 '이미 DB 에 있음' 으로 건너뛰었다`);
  }
});

test('② 같은 밀리초 — 내보낸 표지보다 앞서 쓴 레코드(그 뒤 DB 에서 지움)는 되살리지 않고, 뒤에 쓴 레코드만 들여온다(순번이 가른다)', () => {
  fresh();
  frozen(() => {
    osStore.getOsResults();
    osStore.upsertOs(gvm('vc-a', 'gone'), RHEL94);
    osStore.upsertOs(gvm('vc-a', 'keep'), RHEL94);
    osStore._flushOsStore();                         // JSON 에 gone · keep(표지 ≤ 내보내기 표지)
    osDb().db.prepare('DELETE FROM vm_os_guest WHERE vm_id=?').run('vc-a:gone');   // 내보낸 뒤 DB 에서 지워졌다(정리) — 파일은 아직 옛 내보내기본
    loseDb();
    osStore.upsertOs(gvm('vc-a', 'new'), ROCKY9);    // 같은 ms · JSON 모드 — 파일을 다시 쓴다(gone 은 옛 표지 그대로 실린다)
    osStore._flushOsStore();
    const j = JSON.parse(fs.readFileSync(JSON_FILE(), 'utf8'));
    assert.ok(j['vc-a:gone'] && j['vc-a:new'], 'JSON 모드 파일에 옛 행과 새 행이 함께 있어야 시험이 뜻이 있다');
    assert.equal(j['vc-a:gone'].wt, j['vc-a:new'].wt, '같은 ms 여야 한다(시계 고정)');
    assert.ok(j['vc-a:new'].sq > j['vc-a:gone'].sq);
    restoreDb();
  });
  assert.deepEqual(guestRows().map((r) => r.vm_id), ['vc-a:keep', 'vc-a:new'], '내보낸 뒤 DB 에서 지운 행이 되살아났거나, 뒤에 쓴 행을 건너뛰었다');
});

test('③ 엣지가 보낸 레코드 — 시도 시각이 마지막 내보내기보다 예전이어도 JSON 모드에서 받은 것은 DB 가 돌아오면 실린다', () => {
  fresh();
  osStore.getOsResults();
  osStore.upsertOs(gvm('vc-site1', 'local'), RHEL94);
  osStore._flushOsStore();
  const exportedAt = Number(osDb().db.prepare("SELECT v FROM os_meta WHERE k='json_imported_at'").get().v);
  loseDb();
  const old = exportedAt - 3_600_000;   // 엣지가 한 시간 전에 조회한 결과를 지금 보냈다
  const r = osStore.ingestEdgeGuest(gvm('vc-site1', 'edge1'), { ...ROCKY9, error: '', at: old, okAt: old });
  assert.equal(r, 'new');
  assert.equal(osStore.osStoreMode(), 'json');
  osStore._flushOsStore();
  restoreDb();
  const row = guestRows().find((x) => x.vm_id === 'vc-site1:edge1');
  assert.ok(row, '엣지가 보낸 레코드가 DB 로 옮겨지지 않았다(시도 시각으로 골라 건너뜀)');
  assert.equal(row.os, ROCKY9.os);
  assert.equal(row.at, old, '시도 시각은 엣지 값 그대로');
  assert.ok(row.wt >= exportedAt, '쓰기 순서 표지는 중앙이 쓴 때');
});

test('④ 옛 형식 JSON(표지 없음)은 예전 규칙 그대로 — 시도 시각이 마지막 내보내기 뒤인 레코드만 들여온다', () => {
  fresh();
  osStore.getOsResults();
  osStore.upsertOs(gvm('vc-a', 'base'), RHEL94);
  osStore._flushOsStore();
  const since = Number(osDb().db.prepare("SELECT v FROM os_meta WHERE k='json_imported_at'").get().v);
  // 옛 판이 쓴 파일(표지 칸 없음) — 내보내기 앞 레코드 1 · 뒤 레코드 1
  const rec = (at, os) => ({ vmName: 'x', vcenterId: 'vc-a', host: 'esx1', cluster: 'c', esxiGuestOS: '', ...os, mismatch: false, error: '', at, okAt: at });
  const obj = JSON.parse(fs.readFileSync(JSON_FILE(), 'utf8'));
  for (const v of Object.values(obj)) { delete v.wt; delete v.sq; }
  obj['vc-a:before'] = rec(since - 60_000, ROCKY9);
  obj['vc-a:after'] = rec(since + 60_000, ROCKY9);
  fs.writeFileSync(JSON_FILE(), JSON.stringify(obj));
  const t = new Date(realNow() + 5_000); fs.utimesSync(JSON_FILE(), t, t);   // 우리가 내보낸 뒤 바뀐 파일
  osStore._resetOsStore(); _resetOsDb();
  osStore.getOsResults();                            // 다시 열면서 들여온다
  assert.equal(osStore.osStoreMode(), 'db');
  const ids = guestRows().map((r) => r.vm_id);
  assert.ok(ids.includes('vc-a:after'), '표지 없는 옛 레코드 중 내보내기 뒤 것을 들여오지 않았다');
  assert.ok(!ids.includes('vc-a:before'), '표지 없는 옛 레코드 중 내보내기 앞 것(이미 DB 에 있었거나 지운 것)을 들여왔다');
});

test('⑤ 옛 판이 만든 DB(wt · sq 칸 없음)를 열면 칸을 더하고 그대로 쓴다', () => {
  fresh();
  const require = createRequire(import.meta.url);
  const { DatabaseSync } = require('node:sqlite');
  fs.mkdirSync(path.dirname(DB_FILE()), { recursive: true });
  const db = new DatabaseSync(DB_FILE());
  db.exec(`CREATE TABLE vm_os_guest (vm_id TEXT PRIMARY KEY, vc TEXT, vkey TEXT, vm_name TEXT, host TEXT, cluster TEXT, esxi_guest_os TEXT,
    os TEXT, os_id TEXT, os_version TEXT, family TEXT, kernel TEXT, mismatch INTEGER NOT NULL DEFAULT 0, error TEXT, at INTEGER, ok_at INTEGER, error_at INTEGER)`);
  const T = realNow() - 3_600_000;
  db.prepare('INSERT INTO vm_os_guest (vm_id, vc, vkey, vm_name, os, os_id, os_version, family, at, ok_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run('vc-a:legacy', 'vc-a', 'vm:vc-a:legacy', 'legacy', RHEL94.os, 'rhel', '9.4', 'RHEL', T, T);
  db.close();
  _resetOsDb(); osStore._resetOsStore();
  const got = osStore.getOsResults();
  assert.equal(osStore.osStoreMode(), 'db', '옛 표를 열지 못했다(칸 더하기 누락이면 prepare 가 실패해 JSON 모드로 떨어진다)');
  assert.equal(got.find((r) => r.vmId === 'vc-a:legacy')?.os, RHEL94.os);
  const cols = osDb().db.prepare('PRAGMA table_info(vm_os_guest)').all().map((c) => c.name);
  assert.ok(cols.includes('wt') && cols.includes('sq'));
  osStore.upsertOs(gvm('vc-a', 'legacy'), ROCKY9);
  osStore._flushOsStore();
  const row = guestRows().find((r) => r.vm_id === 'vc-a:legacy');
  assert.equal(row.os, ROCKY9.os);
  assert.ok(Number.isFinite(row.wt) && row.sq > 0, '새로 쓴 행에 쓰기 순서 표지가 없다');
});

test('⑥ 표지는 저장(DB 칸 · JSON 칸)에만 — API · 엣지 push 의 레코드 모양에는 싣지 않는다', () => {
  fresh();
  osStore.getOsResults();
  osStore.upsertOs(gvm('vc-a', 'k1'), RHEL94);
  osStore._flushOsStore();
  for (const r of [...osStore.getOsResults(), ...osStore.guestRecordsAll(), osStore.getScanInfo('vc-a:k1')]) {
    assert.ok(!('wt' in r) && !('sq' in r), `레코드 모양에 표지가 샜다: ${Object.keys(r).join(',')}`);
  }
  const j = JSON.parse(fs.readFileSync(JSON_FILE(), 'utf8'))['vc-a:k1'];
  assert.ok(Number.isFinite(j.wt) && j.sq > 0, 'JSON 내보내기본에 표지가 없다');
  const meta = Object.fromEntries(osDb().db.prepare('SELECT k, v FROM os_meta').all().map((m) => [m.k, m.v]));
  assert.ok(Number(meta.json_export_sq) >= j.sq, '내보내기 표지의 순번이 내보낸 레코드보다 작다');
});

test('⑦ mergeGuest — 시각이 같을 때만 표지로 가르고(나중에 쓴 쪽), 표지를 모르거나 성공 시각이 둘 다 없으면 예전처럼 a', () => {
  const base = { vmId: 'vc-a:m', vmName: 'm', vcenterId: 'vc-a', host: '', cluster: '', esxiGuestOS: '', kernel: '', mismatch: false };
  const A = { ...base, ...RHEL94, error: '', at: 100, okAt: 100 };
  const B = { ...base, ...RHEL94, error: '게스트 로그인 실패', at: 100, okAt: 100 };
  // 시각 같음 + B 가 나중 → B 의 시도 칸(오류)
  assert.equal(osStore.mergeGuest(A, B, { wt: 100, sq: 1 }, { wt: 100, sq: 2 }).error, '게스트 로그인 실패');
  // 시각 같음 + A 가 나중 → A
  assert.equal(osStore.mergeGuest(A, B, { wt: 100, sq: 3 }, { wt: 100, sq: 2 }).error, '');
  // 쓴 시각이 먼저 가른다(순번은 같은 ms 안에서만) — 앞 실행의 큰 순번이 뒤 실행의 작은 순번을 이기지 않는다
  assert.equal(osStore.mergeGuest(A, B, { wt: 100, sq: 999 }, { wt: 101, sq: 1 }).error, '게스트 로그인 실패');
  // 표지를 모르면(엣지 · 옛 판) 예전처럼 a
  assert.equal(osStore.mergeGuest(A, B).error, '');
  assert.equal(osStore.mergeGuest(A, B, null, { wt: 100, sq: 9 }).error, '');
  // 시각이 다르면 표지와 무관하게 시각이 정한다(예전 규칙)
  assert.equal(osStore.mergeGuest({ ...A, at: 200 }, B, { wt: 100, sq: 1 }, { wt: 300, sq: 5 }).error, '');
  // 성공 시각이 둘 다 없는 옛 레코드: OS 를 가진 a 를 OS 없는 b 의 나중 쓰기가 지우지 않는다
  const legacy = { ...base, ...RHEL94, error: '', at: 100, okAt: null };
  const noOs = { ...base, os: '', osId: '', osVersion: '', family: '', error: '실패', at: 100, okAt: null };
  const m = osStore.mergeGuest(legacy, noOs, { wt: 100, sq: 1 }, { wt: 100, sq: 2 });
  assert.equal(m.os, RHEL94.os, '옛 OS 가 나중 쓰기의 빈 OS 로 지워졌다');
  assert.equal(m.error, '실패', '시도 칸은 나중 쓰기');
});

test('⑧ JSON 모드에서 재시작한 뒤 파일을 다시 써도 표지를 잃지 않는다 — 엣지가 보낸 레코드가 DB 가 돌아올 때 실린다', () => {
  fresh();
  osStore.getOsResults();
  osStore.upsertOs(gvm('vc-site1', 'local'), RHEL94);
  osStore._flushOsStore();
  const exportedAt = Number(osDb().db.prepare("SELECT v FROM os_meta WHERE k='json_imported_at'").get().v);
  loseDb();
  const old = exportedAt - 3_600_000;
  osStore.ingestEdgeGuest(gvm('vc-site1', 'edge1'), { ...ROCKY9, error: '', at: old, okAt: old });
  osStore._flushOsStore();
  // 아직 DB 가 없는 채로 다시 시작 — 파일에서 읽고(표지 포함) 다른 VM 을 써서 파일을 다시 쓴다
  osStore._resetOsStore();
  osStore.upsertOs(gvm('vc-site1', 'other'), RHEL94);
  assert.equal(osStore.osStoreMode(), 'json');
  osStore._flushOsStore();
  const j = JSON.parse(fs.readFileSync(JSON_FILE(), 'utf8'))['vc-site1:edge1'];
  assert.ok(j.wt >= exportedAt, `다시 쓴 파일에서 엣지 레코드의 표지가 시도 시각으로 바뀌었다(wt=${j.wt})`);
  restoreDb();
  assert.ok(guestRows().some((x) => x.vm_id === 'vc-site1:edge1'), 'JSON 모드 재시작 뒤 엣지 레코드가 DB 로 옮겨지지 않았다');
});

test('⑨ 표지는 저장 → 다시 읽기 → 내보내기를 거쳐도 그대로다(DB 행 · JSON 칸이 같은 값)', () => {
  fresh();
  osStore.getOsResults();
  osStore.ingestEdgeGuest(gvm('vc-site1', 'e'), { ...ROCKY9, error: '', at: realNow() - 7_200_000, okAt: realNow() - 7_200_000 });
  osStore._flushOsStore();
  const row0 = guestRows().find((r) => r.vm_id === 'vc-site1:e');
  // 표지가 실제로 있어야 '같다' 가 뜻을 갖는다(없는 판에서는 undefined === undefined 로 통과했다 — A/B 에서 확인)
  assert.equal(typeof row0.wt, 'number', 'DB 행에 쓴 시각 표지가 없다');
  assert.ok(row0.wt > realNow() - 7_200_000 + 60_000, `엣지 레코드의 표지가 시도 시각이다(wt=${row0.wt}) — 중앙이 쓴 시각이어야 한다`);
  assert.ok(row0.sq > 0, `DB 행의 순번 표지가 없다(sq=${row0.sq})`);
  osStore._resetOsStore(); _resetOsDb();             // 다시 시작 — DB 에서 읽는다
  osStore.upsertOs(gvm('vc-site1', 'x'), RHEL94);    // 내보내기를 다시 하게
  osStore._flushOsStore();
  const j = JSON.parse(fs.readFileSync(JSON_FILE(), 'utf8'))['vc-site1:e'];
  assert.deepEqual([j.wt, j.sq], [row0.wt, row0.sq], 'DB 에서 다시 읽은 행의 표지가 내보내기본에서 달라졌다(시도 시각으로 바뀜)');
});

test('⑩ JSON 읽기 오류에서 회복할 때 — 같은 밀리초면 메모리의 나중 쓰기(실패 기록)가 파일의 앞선 기록에 묻히지 않는다', () => {
  fresh();
  frozen(() => {
    osStore.getOsResults();
    osStore.upsertOs(gvm('vc-a', 'k1'), RHEL94);
    osStore._flushOsStore();                         // 파일에 k1 성공(앞선 표지)
    fs.renameSync(JSON_FILE(), JSON_FILE() + '.bak');
    fs.mkdirSync(JSON_FILE());                       // 파일 자리에 폴더 — 읽기 오류(EISDIR)
    loseDb();
    osStore.upsertOs(gvm('vc-a', 'k1'), null, '게스트 로그인 실패');   // 같은 ms · JSON 모드 · 원본을 못 읽은 채(메모리에만)
    assert.equal(osStore.osStoreMode(), 'json');
    fs.rmSync(JSON_FILE(), { recursive: true, force: true });
    fs.renameSync(JSON_FILE() + '.bak', JSON_FILE());
    const r = osStore.getScanInfo('vc-a:k1');        // 읽기 입구 — 다시 읽어 합친다(retryJsonRead)
    assert.equal(r.os, RHEL94.os, '파일의 성공 OS 를 잃었다');
    assert.equal(r.error, '게스트 로그인 실패', '같은 ms 에 나중에 쓴 실패 기록이 파일의 앞선 기록에 묻혔다');
  });
});

// ── 반증 1회차(v3.76.1) 결함마다 회귀 시험 — 고치기 전 코드에서 실패를 확인했다 ──

test('⑪ 같은 밀리초 — JSON 모드에서 **다른 OS 로 성공한** 조회가 DB 가 돌아오면 이긴다(성공 시각 동률을 표지가 가른다 · 반증 F6 가)', () => {
  fresh();
  frozen(() => {
    osStore.getOsResults();
    osStore.upsertOs(gvm('vc-a', 'k1'), RHEL94);
    osStore._flushOsStore();
    loseDb();
    osStore.upsertOs(gvm('vc-a', 'k1'), ROCKY9);       // 같은 ms · 다시 읽었더니 Rocky
    osStore._flushOsStore();
    restoreDb();
  });
  assert.equal(guestRows().find((r) => r.vm_id === 'vc-a:k1')?.os, ROCKY9.os, '같은 ms 에 나중에 읽은 OS 를 잃었다');
});

test('⑫ 같은 밀리초 — 내보내기 직전 **마지막으로** 쓴 레코드(표지 = 내보내기 표지)를 DB 에서 지우면 되살아나지 않는다(경계 · 반증 F6 나)', () => {
  fresh();
  frozen(() => {
    osStore.getOsResults();
    osStore.upsertOs(gvm('vc-a', 'first'), RHEL94);
    osStore.upsertOs(gvm('vc-a', 'last'), RHEL94);     // 순번 = 내보내기 순번
    osStore._flushOsStore();
    osDb().db.prepare('DELETE FROM vm_os_guest WHERE vm_id=?').run('vc-a:last');
    loseDb();
    osStore.upsertOs(gvm('vc-a', 'new'), ROCKY9);
    osStore._flushOsStore();
    restoreDb();
  });
  assert.deepEqual(guestRows().map((r) => r.vm_id), ['vc-a:first', 'vc-a:new']);
});

test('⑬ 파일 단위 관문 없이 레코드마다 가른다 — 수정 시각이 같은 눈금이고 inode 가 되돌아와도(원자 쓰기 두 번) JSON 모드 쓰기를 들여온다 · 우리가 쓴 그 파일이면 다시 내보내지 않는다(반증 F1 · G1)', () => {
  fresh();
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    osStore.getOsResults();
    osStore.upsertOs(gvm('vc-a', 'k1'), RHEL94);
    osStore._flushOsStore();                         // 내보내기 — 표지 · json_mtime · 동일성 기록
    const x0 = osDb();
    const done = Number(x0.db.prepare("SELECT v FROM os_meta WHERE k='json_mtime'").get().v);
    // 같은 파일로 다시 기동 — 읽기는 하되(레코드는 모두 표지 이하) 다시 내보내지 않는다(기동마다 수 MB 를 다시 쓰지 않게)
    const ino0 = fs.statSync(JSON_FILE()).ino;
    osStore._resetOsStore(); _resetOsDb();
    osStore.getOsResults();
    mock.timers.tick(31_000);
    assert.equal(fs.statSync(JSON_FILE()).ino, ino0, '우리가 쓴 그 파일인데 기동 뒤 다시 내보냈다');
    loseDb();
    // JSON 모드 쓰기 두 번 — ext4 는 원자 쓰기의 inode 를 번갈아 다시 써서(실측 795225↔795226) 두 번째 파일의 inode 가 내보내기 때와 같을 수 있다
    osStore.upsertOs(gvm('vc-a', 'k1'), null, '게스트 로그인 실패');
    osStore._flushOsStore();
    osStore.upsertOs(gvm('vc-a', 'k2'), RHEL94);
    osStore._flushOsStore();
    // 파일 시스템 시계가 거칠거나 벽시계가 뒤로 가 수정 시각이 내보내기 눈금을 넘지 못한 것과 같게
    const old = (done - 1000) / 1000;
    fs.utimesSync(JSON_FILE(), old, old);
    assert.ok(!(fs.statSync(JSON_FILE()).mtimeMs > done));
    // inode 가 되돌아오고 크기도 같았던 경우(ABA)를 결정적으로 — 놓친 DB 의 기록된 동일성을 지금 파일 것으로 맞춘다
    { const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite'); const st = fs.statSync(JSON_FILE());
      const d = new DatabaseSync(DB_FILE() + '.moved'); d.prepare("UPDATE os_meta SET v=? WHERE k='json_fp'").run(`${st.ino}:${st.size}`); d.close(); }
    restoreDb();
    const rows = guestRows();
    assert.equal(rows.find((r) => r.vm_id === 'vc-a:k1')?.error, '게스트 로그인 실패', '수정 시각이 같은 눈금이라 JSON 모드에서 쓴 파일을 건너뛰었다');
    assert.ok(rows.some((r) => r.vm_id === 'vc-a:k2'));
    // 크기가 같고 수정 시각도 예전인 **다른** 파일(백업 복원 등 — 들여올 레코드 없음)이면 다시 내보내 DB 의 내보내기본으로 바꾼다
    osStore._flushOsStore();
    const mine = fs.readFileSync(JSON_FILE(), 'utf8');
    const m2 = Number(osDb().db.prepare("SELECT v FROM os_meta WHERE k='json_mtime'").get().v);
    const legacy = JSON.stringify({ 'vc-a:k1': { vmName: 'k1', vcenterId: 'vc-a', os: RHEL94.os, osId: 'rhel', osVersion: '9.4', family: 'RHEL', error: '', at: 1, okAt: 1 } });
    assert.ok(legacy.length < mine.length);
    fs.writeFileSync(JSON_FILE() + '.x', legacy + ' '.repeat(Buffer.byteLength(mine) - Buffer.byteLength(legacy)));
    fs.renameSync(JSON_FILE() + '.x', JSON_FILE());   // 새 inode · 같은 크기
    fs.utimesSync(JSON_FILE(), (m2 - 1000) / 1000, (m2 - 1000) / 1000);
    assert.equal(fs.statSync(JSON_FILE()).size, Buffer.byteLength(mine));
    osStore._resetOsStore(); _resetOsDb();
    osStore.getOsResults();
    mock.timers.tick(31_000);
    const after = JSON.parse(fs.readFileSync(JSON_FILE(), 'utf8'));
    assert.ok(after['vc-a:k2'] && after['vc-a:k1']?.wt > 1, '다른 파일(같은 크기 · 예전 수정 시각)을 우리 파일로 보고 다시 내보내지 않았다');
  } finally { mock.timers.reset(); }
});

test('⑭ DB 저장 실패로 JSON 에 썼다가 DB 가 돌아온 뒤 정리한 행은 비정상 종료 뒤에도 되살아나지 않는다 — 그 사이 JSON 쓰기가 실패해도(삭제 표지) · 저장마다 전체를 다시 쓰지 않는다(반증 F2 · G2 · G3 · G4)', () => {
  for (const jsonFails of [false, true]) {
    fresh();
    mock.timers.enable({ apis: ['setTimeout'] });
    const ren0 = fs.renameSync;
    let writes = 0;
    try {
      osStore.getOsResults();
      osStore.upsertOs(gvm('vc-a', 'keep'), RHEL94);
      osStore._flushOsStore();                       // 내보내기 표지 M0
      const x = osDb();
      x.db.exec("CREATE TRIGGER boom BEFORE INSERT ON vm_os_guest BEGIN SELECT RAISE(ABORT, 'disk full(시험)'); END;");
      osStore.ingestEdgeGuest(gvm('vc-a', 'edge'), { ...ROCKY9, error: '', at: realNow() - 3_600_000, okAt: realNow() - 3_600_000 });
      osStore.upsertOs(gvm('vc-a', 'scan'), RHEL94);
      mock.timers.tick(2_000);                       // 묶음 저장 — DB 실패 → JSON 폴백(표지 > M0)
      assert.equal(x.db.prepare('SELECT COUNT(*) AS n FROM vm_os_guest').get().n, 1);
      x.db.exec('DROP TRIGGER boom');
      // 이 뒤로 JSON 쓰기 횟수를 센다(jsonFails 면 디스크 가득처럼 실패 — DB 는 빈 페이지를 다시 써서 되고 JSON 은 새 공간이 필요한 경우 · 다른 볼륨)
      fs.renameSync = function (from, to) {
        if (String(to) === JSON_FILE()) { writes += 1; if (jsonFails) throw Object.assign(new Error('ENOSPC: no space left on device(시험)'), { code: 'ENOSPC' }); }
        return ren0.call(this, from, to);
      };
      mock.timers.tick(10_000);                      // 다시 시도 — DB 에 실린다
      assert.equal(x.db.prepare('SELECT COUNT(*) AS n FROM vm_os_guest').get().n, 3);
      osStore.pruneMissing({ vcenters: [{ id: 'vc-a', status: 'connected' }], vms: [gvm('vc-a', 'keep')] }, { registryIds: ['vc-a'] });
      for (let i = 0; i < 5; i++) { osStore.upsertOs(gvm('vc-a', 'keep'), RHEL94); mock.timers.tick(2_000); }   // 정리 · 묶음 저장이 이어진다
      assert.deepEqual(x.db.prepare('SELECT vm_id FROM vm_os_guest ORDER BY vm_id').all().map((r) => r.vm_id), ['vc-a:keep']);
      assert.equal(writes, 0, `폴백에서 돌아온 뒤 30초 묶음 전에 JSON 을 ${writes}번 썼다(저장마다 전체를 다시 씀)`);
      // 30초 묶음 내보내기 전에 비정상 종료(kill -9 · 정전) — 타이머도 종료 직전 저장도 돌지 않는다
      osStore._resetOsStore(); _resetOsDb();
    } finally { fs.renameSync = ren0; mock.timers.reset(); }
    osStore.getOsResults();                          // 다시 기동
    assert.equal(osStore.osStoreMode(), 'db');
    assert.deepEqual(guestRows().map((r) => r.vm_id), ['vc-a:keep'], `정리한 행이 폴백 JSON 에서 되살아났다(JSON 쓰기 실패=${jsonFails})`);
    assert.equal(osDb().db.prepare('SELECT COUNT(*) AS n FROM vm_os_guest_gone').get().n, 0, '들여오기(표지를 올림) 뒤에도 삭제 표지가 남았다(표가 자란다)');
  }
});

test('⑮ 파일의 거대 정수(2^53 초과 — 시각 · 표지)는 버린다 — DB 에 들어가 다음 읽기를 영구히 막지 않는다(반증 F3)', () => {
  fresh();
  const big = 1e17;
  const T = realNow() - 3_600_000;
  fs.mkdirSync(path.dirname(JSON_FILE()), { recursive: true });
  fs.writeFileSync(JSON_FILE(), JSON.stringify({
    'vc-a:big': { vmName: 'big', vcenterId: 'vc-a', os: RHEL94.os, osId: 'rhel', osVersion: '9.4', family: 'RHEL', error: '', at: big, okAt: big, errorAt: big, wt: big, sq: big },
    'vc-a:ok': { vmName: 'ok', vcenterId: 'vc-a', os: RHEL94.os, osId: 'rhel', osVersion: '9.4', family: 'RHEL', error: '', at: T, okAt: T, wt: big, sq: -5 },
    'vc-a:null': null, 'vc-a:num': 7, 'vc-a:arr': [1],   // 레코드가 객체가 아니면 건너뛴다(표지 비교가 먼저 돌아도 던지지 않게)
  }));
  osStore.getOsResults();                            // 첫 들여오기(전부)
  assert.equal(osStore.osStoreMode(), 'db');
  osStore._resetOsStore(); _resetOsDb();             // 다시 기동 — DB 에서 읽는다
  const got = osStore.getOsResults();
  assert.equal(osStore.osStoreMode(), 'db', '거대 정수가 DB 에 들어가 읽기가 던졌다(JSON 모드로 떨어짐)');
  const rows = guestRows();
  assert.ok(rows.every((r) => [r.at, r.ok_at, r.error_at, r.wt, r.sq].every((v) => v == null || Number.isSafeInteger(v))));
  const ok = rows.find((r) => r.vm_id === 'vc-a:ok');
  assert.deepEqual([ok.wt, ok.sq], [T, 0], '버린 표지는 시도 시각 · 순번 0 으로(옛 레코드와 같게)');
  assert.ok(got.some((r) => r.vmId === 'vc-a:ok'));
});

test('⑯ 디스크 가득 · 입출력 오류 — 옛 판 DB 는 표지 없이 열고 1분마다 칸을 다시 더해 본다 · 새 파일을 못 만들면 래치하지 않고 1분 뒤 다시 연다(반증 F4 · G5)', () => {
  const require = createRequire(import.meta.url);
  const { DatabaseSync } = require('node:sqlite');
  const exec0 = DatabaseSync.prototype.exec;
  const now = Date.now;
  const at = (d) => { Date.now = () => now() + d; };
  let fail = null;   // 정규식 — 맞는 SQL 이면 errcode 로 던진다
  let code = 13;
  DatabaseSync.prototype.exec = function (sql) {
    // 입출력 오류는 문구가 아니라 코드로 가른다(확장 코드 4874 의 기본 코드 10) — 문구는 일부러 다르게
    if (fail && fail.test(sql)) throw Object.assign(new Error(code === 13 ? 'database or disk is full' : 'xShmMap 실패(시험)'), { code: 'ERR_SQLITE_ERROR', errcode: code });
    return exec0.call(this, sql);
  };
  try {
    // (가) 옛 판 파일(표지 칸 · 삭제 표지 표 없음) + ALTER 가 디스크 가득 — main 처럼 연다(표지 없이 · 예전 규칙)
    fresh();
    fs.mkdirSync(path.dirname(DB_FILE()), { recursive: true });
    const db = new DatabaseSync(DB_FILE());
    db.exec(`CREATE TABLE vm_os_guest (vm_id TEXT PRIMARY KEY, vc TEXT, vkey TEXT, vm_name TEXT, host TEXT, cluster TEXT, esxi_guest_os TEXT,
      os TEXT, os_id TEXT, os_version TEXT, family TEXT, kernel TEXT, mismatch INTEGER NOT NULL DEFAULT 0, error TEXT, at INTEGER, ok_at INTEGER, error_at INTEGER)`);
    db.close();
    _resetOsDb(); osStore._resetOsStore();
    fail = /ALTER TABLE vm_os_guest/; code = 13;
    const x1 = osDb();
    assert.ok(x1, '칸을 더하지 못해 열지 못했다(main 은 이 파일을 열었다)');
    assert.equal(x1.stamped, false);
    osStore.upsertOs(gvm('vc-a', 'k1'), RHEL94);     // 표지 없이도 저장된다
    osStore._flushOsStore();
    assert.equal(osStore.osStoreMode(), 'db');
    assert.equal(guestRows().find((r) => r.vm_id === 'vc-a:k1')?.os, RHEL94.os);
    fail = null;                                     // 공간이 풀렸다
    at(30_000); assert.equal(osDb().stamped, false, '1분 안에 다시 더해 보았다(매 호출 재시도)');
    // 다른 트랜잭션이 열려 있으면 미룬다 — 그 트랜잭션이 되돌려지면 ALTER 도 사라져 표지 문장으로 바꾼 연결이 깨진다
    const xt = osDb();
    at(61_000);
    xt.db.exec('BEGIN');
    try { assert.equal(osDb().stamped, false, '다른 트랜잭션 안에서 칸을 더했다'); } finally { xt.db.exec('ROLLBACK'); }
    assert.ok(!xt.db.prepare('PRAGMA table_info(vm_os_guest)').all().some((c) => c.name === 'wt'));
    at(122_000); assert.equal(osDb().stamped, true, '공간이 풀린 뒤 1분이 지나도 칸을 더하지 않았다');
    Date.now = now;
    const cols = osDb().db.prepare('PRAGMA table_info(vm_os_guest)').all().map((c) => c.name);
    assert.ok(cols.includes('wt') && cols.includes('sq'));
    osStore.upsertOs(gvm('vc-a', 'k1'), ROCKY9);
    osStore._flushOsStore();
    assert.ok(guestRows().find((r) => r.vm_id === 'vc-a:k1').sq > 0, '칸을 더한 뒤 표지를 쓰지 않는다');

    // (나) 새 파일을 만들다 입출력 오류(남은 공간 16KB 이하 실측 — SQLITE_IOERR_SHMSIZE 4874) — 래치하지 않는다
    fresh();
    fail = /CREATE TABLE IF NOT EXISTS vm_os_latest/; code = 4874;
    assert.equal(osDb(), null);
    assert.match(osDbError(), /디스크가 가득 차거나 입출력 오류/);
    fail = null;
    at(30_000); assert.equal(osDb(), null, '1분 안에 다시 열었다');
    at(-120_000); assert.ok(osDb(), '벽시계가 뒤로 갔는데 1분(+되돌린 만큼)을 기다렸다');   // createLockRetry 와 같은 규칙
    Date.now = now;
    _resetOsDb();
    fail = /CREATE TABLE IF NOT EXISTS vm_os_latest/; code = 13;
    assert.equal(osDb(), null);
    fail = null;
    at(61_000); assert.ok(osDb(), '디스크 가득을 래치해 공간이 풀려도 재시작 전까지 열지 못했다');
    assert.equal(osDbError(), '');
  } finally { DatabaseSync.prototype.exec = exec0; Date.now = now; }
});

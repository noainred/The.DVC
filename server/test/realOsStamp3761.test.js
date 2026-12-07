// v3.76.1 — 게스트 조회 저장소(inventory/osStore.js)의 쓰기 순서 표지 { wt 쓴 시각, sq 같은 밀리초 안 순번 }.
// 왜: main CI 에서 realOs369 S27 이 가끔 실패했다(5adb38d4 — error 가 null). JSON 들여오기가 '시도 시각 > 마지막 내보낸 시각'(엄격 비교)으로
//   새 레코드를 골라, 같은 밀리초에 쓴 실패 기록을 '이미 DB 에 있음' 으로 건너뛰었다(시계를 같은 ms 로 고정하면 20/20 재현).
//   같은 판정이 엣지가 보낸 레코드(시도 시각은 예전 · 쓴 것은 지금)도 건너뛰었다 — JSON 모드에서 받은 것이 DB 가 돌아올 때 사라졌다.
import './_isolateConfig.js';   // 첫 import — 이 시험은 설정 폴더에 DB · JSON 을 쓴다
import test0, { mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { config } from '../src/config.js';
import { osDb, osDbError, FILE as DB_FILE, _resetOsDb } from '../src/inventory/osDb.js';
import { _resetOsRecorder } from '../src/inventory/osRecorder.js';
import { runExitFlush } from '../src/util/exitFlush.js';
import * as osStore from '../src/inventory/osStore.js';

const JSON_FILE = () => path.join(config.configDir, 'os-inventory.json');
/**
 * 옆 파일 없음 판(반증 12회차 D1): `realOsStamp3761NoSide.test.js` 가 이 파일을 `?noside` 를 붙여 한 번 더 불러 전체를 다시 돈다 — fresh() 가 바닥 옆 파일 자리를 막는다(blockSide).
 *   옆 파일은 DB 를 열 때도 읽혀(V1) 다시 매기기 · 믿음 · 파일 레코드 바닥 · 삭제 표지 메타 바닥을 가렸다 — 옆 파일이 없는 기동(쓰기 실패 · 옆 파일 없이 복원한 JSON ·
 *   v3.76.0 이하가 쓴 파일 · 일반 파일이 아님)은 운영에서 생기므로 그 장치들을 혼자서도 시험한다. 옆 파일이 있어야 성립하는 시험(88 · 89 · 91 · 92 · 93)은 그 판에서 뺀다.
 */
// 판은 import 주소로 가른다(환경 변수가 아니라) — 격리를 끄고(--experimental-test-isolation=none) 한 프로세스로 돌려도 원래 판과 따로 평가되고 값이 새지 않는다(반증 13회차 F2).
const NO_SIDE = new URL(import.meta.url).searchParams.has('noside');
// 그 판의 시험은 이름 뒤에 표시한다 — 실패가 원래 판 이름 · 위치로만 보이면 원래 파일만 다시 돌려 통과하고 '가끔 실패' 로 오판한다(반증 13회차 F1).
const test = NO_SIDE ? (name, ...a) => test0(`${name} [옆 파일 없음]`, ...a) : test0;   // 표지는 뒤에 — `^` 로 고정한 이름 패턴이 두 판을 함께 고르게(반증 14회차 G1)
// 격리를 끈 한 프로세스 실행에서 두 번째로 평가된 판인가 — 종료 저장(runExitFlush)은 프로세스에 한 번이라 그 판의 76 은 돌 수 없다(건너뛴다고 밝힌다)
const SECOND_IN_PROCESS = (globalThis.__realOsStamp3761Inst = (globalThis.__realOsStamp3761Inst || 0) + 1) > 1;
const SIDE_ONLY = { skip: NO_SIDE ? '옆 파일이 있어야 성립하는 시험(옆 파일 없음 판에서는 뺀다)' : false };
const gvm = (vc, ref, guestOS = 'Red Hat Enterprise Linux 8 (64-bit)') => ({ id: `${vc}:${ref}`, name: ref, vcenterId: vc, host: 'esx1', cluster: 'c', guestOS, instanceUuid: '' });
const RHEL94 = { os: 'Red Hat Enterprise Linux 9.4 (Plow)', osVersion: '9.4', family: 'RHEL', osId: 'rhel', kernel: '5.14.0-427' };
const ROCKY9 = { os: 'Rocky Linux 9.4 (Blue Onyx)', osVersion: '9.4', family: 'Rocky', osId: 'rocky', kernel: '5.14.0-427' };

function fresh() {
  _resetOsRecorder(); osStore._resetOsStore(); _resetOsDb();
  for (const f of [DB_FILE(), `${DB_FILE()}-wal`, `${DB_FILE()}-shm`, `${DB_FILE()}.moved`, `${DB_FILE()}.blocker`, JSON_FILE(), `${JSON_FILE()}.floor`]) { try { fs.rmSync(f, { recursive: true, force: true }); } catch { /* */ } }
  if (NO_SIDE) blockSide();
}
/**
 * 바닥 옆 파일(R11)을 쓰지도 읽지도 못하게 한다(그 자리에 폴더) — 옆 파일이 없는 경우(쓰기 실패 · 옆 파일 없이 복원한 JSON · 옆 파일을 모르는 v3.76.0 이하가 쓴 파일)의 대비
 *   (첫 레코드 칸 ff · 수정 시각 · 레코드 · 내보내기 표지)가 혼자서도 지키는지 본다. 옆 파일이 있으면 그것이 이 대비들을 가려 변이 Q12 · Q29 · Q30 · Q50 · T1b · T1c 가 살아남았다(R11 변이).
 */
function blockSide() { fs.rmSync(`${JSON_FILE()}.floor`, { recursive: true, force: true }); fs.mkdirSync(`${JSON_FILE()}.floor`, { recursive: true }); }
const SIDES = [['옆 파일', false], ['옆 파일 없음', true]];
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
/**
 * 모의 타이머를 끝낸다 — 저장소의 타이머를 먼저 비운다. node:test 의 모의 타이머는 reset 뒤 다시 켜면 번호를 1 부터 다시 매겨, 앞 시험이 남긴 타이머를
 * 다음 시험의 _resetOsStore 가 clearTimeout 하면 새 시험의 같은 번호 타이머가 지워졌다(최소 재현 확인 — 제품 결함 아님).
 */
function endTimers() { osStore._resetOsStore(); mock.timers.reset(); }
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

test('② 같은 밀리초 · 한 프로세스 — 내보낸 표지보다 앞서 쓴 레코드(그 뒤 DB 에서 지움)는 되살리지 않고, 뒤에 쓴 레코드만 들여온다(순번이 가른다)', () => {
  // 재시작을 끼우면 새 프로세스의 표지는 적재한 것 + 1ms 부터라(반증 H3 바닥) 쓴 시각이 가른다 — 순번이 가르는 것은 한 프로세스 안의 같은 ms 다(DB 저장 실패 → JSON 폴백).
  fresh();
  const warn0 = console.warn; console.warn = () => {};
  try {
    frozen(() => {
      osStore.getOsResults();
      osStore.upsertOs(gvm('vc-a', 'gone'), RHEL94);
      osStore.upsertOs(gvm('vc-a', 'keep'), RHEL94);
      osStore._flushOsStore();                         // 저장 + 내보내기 — 파일에 gone · keep(표지 ≤ 내보내기 표지)
      const x = osDb();
      x.db.prepare('DELETE FROM vm_os_guest WHERE vm_id=?').run('vc-a:gone');   // 내보낸 뒤 DB 에서 지워졌다 — 메모리 · 파일은 옛 값
      x.db.exec("CREATE TRIGGER boom BEFORE INSERT ON vm_os_guest BEGIN SELECT RAISE(ABORT, 'disk full(시험)'); END;");
      osStore.upsertOs(gvm('vc-a', 'new'), ROCKY9);    // 같은 ms — DB 저장이 실패해 JSON 에 폴백(gone 은 옛 표지 그대로 실린다)
      osStore._flushOsStore();
      const j = JSON.parse(fs.readFileSync(JSON_FILE(), 'utf8'));
      assert.ok(j['vc-a:gone'] && j['vc-a:new'], '폴백 파일에 옛 행과 새 행이 함께 있어야 시험이 뜻이 있다');
      assert.equal(j['vc-a:gone'].wt, j['vc-a:new'].wt, '같은 ms 여야 한다(시계 고정)');
      assert.ok(j['vc-a:new'].sq > j['vc-a:gone'].sq);
      x.db.exec('DROP TRIGGER boom');
      osStore._resetOsStore(); _resetOsDb();           // 다시 저장하기 전에 비정상 종료
      osStore.getOsResults();                          // 다시 기동 — 들여온다
    });
  } finally { console.warn = warn0; }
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
  for (const v of Object.values(obj)) { delete v.wt; delete v.sq; delete v.ff; }   // 옛 판은 바닥 칸(ff — R9)도 쓰지 않는다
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

/** 비정상 종료 뒤 DB 가 돌아와 다시 기동한다(옮기기 없이 — 들여오기만 그 쓰기를 실을 수 있다). */
function rebootWithDb() {
  osStore._resetOsStore();
  const real = DB_FILE();
  fs.rmSync(real, { recursive: true, force: true });
  fs.renameSync(real + '.moved', real);
  fs.rmSync(DB_FILE() + '.blocker', { recursive: true, force: true });
  _resetOsDb();
  osStore.getOsResults();
  assert.equal(osStore.osStoreMode(), 'db');
}

test('⑬ 관문은 파일 내용(sha256) — 우리가 쓴 그 내용이면 파싱도 다시 내보내기도 하지 않고, 수정 시각 · inode 가 어떻든 바뀐 내용은 레코드마다 가른다(반증 F1 · G1 · H5)', () => {
  fresh();
  mock.timers.enable({ apis: ['setTimeout'] });
  const parse0 = JSON.parse;
  let parses = 0;
  try {
    osStore.getOsResults();
    osStore.upsertOs(gvm('vc-a', 'k1'), RHEL94);
    osStore._flushOsStore();                         // 내보내기 — 내용 · 표지 기록
    const st0 = fs.statSync(JSON_FILE());
    // 같은 내용으로 다시 기동 — 파싱하지 않고(3만 VM 이면 수십 ms · 반증 H5) 다시 내보내지 않는다(기동마다 수 MB 를 다시 쓰지 않게)
    JSON.parse = function (text, ...a) { if (typeof text === 'string' && text.includes('"vc-a:k1"')) parses += 1; return parse0.call(this, text, ...a); };
    osStore._resetOsStore(); _resetOsDb();
    osStore.getOsResults();
    JSON.parse = parse0;
    assert.equal(parses, 0, '우리가 쓴 그 내용인데 기동이 파일을 파싱했다');
    mock.timers.tick(31_000);
    assert.equal(fs.statSync(JSON_FILE()).ino, st0.ino, '우리가 쓴 그 내용인데 기동 뒤 다시 내보냈다');
    loseDb();
    // JSON 모드 쓰기 두 번 — ext4 는 원자 쓰기의 inode 를 번갈아 다시 써서(실측 795225↔795226) 두 번째 파일의 inode 가 내보내기 때와 같을 수 있다
    osStore.upsertOs(gvm('vc-a', 'k1'), null, '게스트 로그인 실패');
    osStore._flushOsStore();
    osStore.upsertOs(gvm('vc-a', 'k2'), RHEL94);
    osStore._flushOsStore();
    // 파일 시스템 시계가 거칠거나 벽시계가 뒤로 가 수정 시각이 내보내기 눈금을 넘지 못한 것과 같게 — 내용이 다르므로 상관없다
    const old = (st0.mtimeMs - 1000) / 1000;
    fs.utimesSync(JSON_FILE(), old, old);
    rebootWithDb();                                  // DB 로 옮기기 전에 재시작 — 들여오기만 실을 수 있다
    const rows = guestRows();
    assert.equal(rows.find((r) => r.vm_id === 'vc-a:k1')?.error, '게스트 로그인 실패', '수정 시각이 예전이라 JSON 모드에서 쓴 파일을 건너뛰었다');
    assert.ok(rows.some((r) => r.vm_id === 'vc-a:k2'));
    // 크기가 같고 수정 시각도 예전인 **다른** 내용(백업 복원 등 — 들여올 레코드 없음)이면 다시 내보내 DB 의 내보내기본으로 바꾼다
    osStore._flushOsStore();
    const mine = fs.readFileSync(JSON_FILE(), 'utf8');
    const m2 = fs.statSync(JSON_FILE()).mtimeMs;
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
    assert.ok(after['vc-a:k2'] && after['vc-a:k1']?.wt > 1, '다른 내용(같은 크기 · 예전 수정 시각)을 우리 파일로 보고 다시 내보내지 않았다');
  } finally { JSON.parse = parse0; endTimers(); }
});

test('⑭ DB 저장 실패로 JSON 에 썼다가 DB 가 돌아온 뒤 정리한 행은 비정상 종료 뒤에도 되살아나지 않는다 — 그 사이 JSON 쓰기가 실패해도(저장 성공이 표지를 올린다) · 저장마다 전체를 다시 쓰지 않는다(반증 F2 · G2 · G3 · G4 · H2)', () => {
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
      // 지우는 저장은 파일을 먼저 한 번 쓴다(반증 7회차 S3 — 같은 트랜잭션에 흡수했다고 적는다) · 그 뒤 묶음 저장은 쓰지 않는다
      assert.equal(writes, 1, `폴백에서 돌아온 뒤 30초 묶음 전에 JSON 을 ${writes}번 썼다(지우는 저장 한 번 밖에 저장마다 전체를 다시 씀)`);
      // 30초 묶음 내보내기 전에 비정상 종료(kill -9 · 정전) — 타이머도 종료 직전 저장도 돌지 않는다
      osStore._resetOsStore(); _resetOsDb();
    } finally { fs.renameSync = ren0; endTimers(); }
    osStore.getOsResults();                          // 다시 기동
    assert.equal(osStore.osStoreMode(), 'db');
    assert.deepEqual(guestRows().map((r) => r.vm_id), ['vc-a:keep'], `정리한 행이 폴백 JSON 에서 되살아났다(JSON 쓰기 실패=${jsonFails})`);
    // R7(반증 6회차 N2): 정리는 늘 삭제 표지를 남긴다(옛 사본을 되돌려도 되살리지 않게) — 읽지 못한 파일이 없으니 '미룬 동안' 표시(pd)는 없다
    const gl = osDb().db.prepare('SELECT vm_id, pd FROM vm_os_guest_gone').all();
    assert.ok(gl.length > 0 && gl.every((g) => g.pd == null), `평소 정리의 삭제 표지 — ${JSON.stringify(gl)}`);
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
    // code 가 글자면 errcode 없이 그 글만 싣는다(아래 (다))
    if (fail && fail.test(sql)) throw Object.assign(new Error(typeof code === 'string' ? code : code === 13 ? 'database or disk is full' : 'xShmMap 실패(시험)'), { code: 'ERR_SQLITE_ERROR', ...(typeof code === 'number' ? { errcode: code } : {}) });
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

    // (다) 코드(errcode) 없이 글만 있는 오류 — 판정은 글로도 한다(감싼 오류 · errcode 를 싣지 않는 경로 · R11 변이 N8c). 래치하면 재시작 전까지 못 연다.
    for (const msg of ['database or disk is full', 'disk I/O error']) {
      Date.now = now; fresh();
      fail = /CREATE TABLE IF NOT EXISTS vm_os_latest/; code = msg;
      assert.equal(osDb(), null, `${msg}: 시험 전제 — 열지 못한다`);
      assert.match(osDbError(), /디스크가 가득 차거나 입출력 오류/, `${msg}: 글만 있는 디스크 오류를 디스크 오류로 보지 않았다`);
      fail = null;
      at(61_000); assert.ok(osDb(), `${msg}: 글만 있는 디스크 오류를 래치해 공간이 풀려도 재시작 전까지 열지 못했다`);
    }
  } finally { DatabaseSync.prototype.exec = exec0; Date.now = now; }
});

// ── 반증 3회차(v3.76.1) — H1 · H2 · H3 와 '들여오기를 미룬 동안의 삭제' 회귀 시험 ──

/** 옛 판 파일(표지 칸 · 삭제 표지 표 없음)을 만든다. */
function legacyDbFile(DatabaseSync) {
  fs.mkdirSync(path.dirname(DB_FILE()), { recursive: true });
  const db = new DatabaseSync(DB_FILE());
  db.exec(`CREATE TABLE vm_os_guest (vm_id TEXT PRIMARY KEY, vc TEXT, vkey TEXT, vm_name TEXT, host TEXT, cluster TEXT, esxi_guest_os TEXT,
    os TEXT, os_id TEXT, os_version TEXT, family TEXT, kernel TEXT, mismatch INTEGER NOT NULL DEFAULT 0, error TEXT, at INTEGER, ok_at INTEGER, error_at INTEGER)`);
  db.close();
}
const PRUNE_KEEP = () => osStore.pruneMissing({ vcenters: [{ id: 'vc-a', status: 'connected' }], vms: [gvm('vc-a', 'keep')] }, { registryIds: ['vc-a'] });
const BOOM = "CREATE TRIGGER boom BEFORE INSERT ON vm_os_guest BEGIN SELECT RAISE(ABORT, 'disk full(시험)'); END;";

test('⑰ 들여올 것이 없으면 기동은 DB 에 쓰지 않는다 — 쓰기만 실패하는 디스크(거의 가득)에서도 DB 로 돈다(반증 H1)', () => {
  fresh();
  mock.timers.enable({ apis: ['setTimeout'] });
  const warn0 = console.warn; const warned = []; console.warn = (...a) => { warned.push(a.join(' ')); };
  try {
    osStore.getOsResults();
    osStore.upsertOs(gvm('vc-a', 'k1'), RHEL94);
    osStore._flushOsStore();
    osDb().db.exec(`CREATE TRIGGER m_i BEFORE INSERT ON os_meta BEGIN SELECT RAISE(ABORT, 'database or disk is full(시험)'); END;
      CREATE TRIGGER m_u BEFORE UPDATE ON os_meta BEGIN SELECT RAISE(ABORT, 'database or disk is full(시험)'); END;`);
    for (const variant of ['같은 내용', '다른 내용 · 들여올 레코드 없음']) {
      // 다른 판이 같은 결과를 다른 모양으로 쓴 것(공백만 다름 — 레코드는 모두 표지 이하)
      if (variant !== '같은 내용') fs.writeFileSync(JSON_FILE(), JSON.stringify(JSON.parse(fs.readFileSync(JSON_FILE(), 'utf8')), null, 2));
      osStore._resetOsStore(); _resetOsDb();
      const rows = osStore.getOsResults();
      assert.equal(osStore.osStoreMode(), 'db', `${variant}: 들여올 것이 없는데 기동이 DB 에 쓰다 실패해 JSON 모드로 떨어졌다`);
      assert.equal(rows.find((r) => r.vmId === 'vc-a:k1')?.os, RHEL94.os);
      // 쓰기를 시도조차 하지 않는다(R7 변이 M4 — 실패를 삼켜 모드는 지켜도, 거의 가득 찬 디스크에 기동마다 쓰기를 시도했다)
      assert.deepEqual(warned.filter((w) => /기록 실패/.test(w)), [], `${variant}: 들여올 것이 없는데 기동이 DB 에 쓰려 했다`);
    }
  } finally { console.warn = warn0; endTimers(); }
});

test('⑱ 표지 칸 없이 연 옛 파일(칸 더하기가 디스크 가득)에서도 — DB 저장이 성공하면 표지를 올려, 폴백 JSON 의 레코드를 정리 뒤 되살리지 않는다(반증 H2)', () => {
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
  const exec0 = DatabaseSync.prototype.exec;
  let failAlter = true;
  DatabaseSync.prototype.exec = function (sql) {
    if (failAlter && /ALTER TABLE vm_os_guest/.test(sql)) throw Object.assign(new Error('database or disk is full'), { code: 'ERR_SQLITE_ERROR', errcode: 13 });
    return exec0.call(this, sql);
  };
  mock.timers.enable({ apis: ['setTimeout'] });
  const warn0 = console.warn; console.warn = () => {};
  try {
    for (const upAtReboot of [false, true]) {
      fresh(); failAlter = true;
      legacyDbFile(DatabaseSync);
      _resetOsDb(); osStore._resetOsStore();
      osStore.getOsResults();
      assert.equal(osDb().stamped, false, '시험 전제 — 표지 칸 없이 열려야 한다');
      osStore.upsertOs(gvm('vc-a', 'keep'), RHEL94);
      osStore._flushOsStore();                       // 저장 + 내보내기(표지 M0)
      const x = osDb();
      x.db.exec(BOOM);
      osStore.upsertOs(gvm('vc-a', 'gone'), RHEL94);
      mock.timers.tick(2_000);                       // 저장 실패 → JSON 폴백(gone 의 표지 > M0)
      assert.ok(JSON.parse(fs.readFileSync(JSON_FILE(), 'utf8'))['vc-a:gone'], '시험 전제 — 폴백 파일에 gone 이 있어야 한다');
      x.db.exec('DROP TRIGGER boom');
      mock.timers.tick(10_000);                      // 다시 시도 — DB 에 실린다
      PRUNE_KEEP();
      mock.timers.tick(2_000);                       // 지움 저장 — 30초 묶음 내보내기 전에
      assert.deepEqual(guestRows().map((r) => r.vm_id), ['vc-a:keep']);
      osStore._resetOsStore(); _resetOsDb();         // 비정상 종료
      failAlter = !upAtReboot;
      osStore.getOsResults();
      assert.equal(osStore.osStoreMode(), 'db');
      assert.deepEqual(guestRows().map((r) => r.vm_id), ['vc-a:keep'], `정리한 행이 폴백 JSON 에서 되살아났다(재기동 때 칸 더하기 ${upAtReboot ? '성공' : '실패'})`);
    }
  } finally { DatabaseSync.prototype.exec = exec0; console.warn = warn0; endTimers(); }
});

/** 모의 시계 — Date.now 를 실제 시각 + off 로 두고 타이머(모의)도 같이 흘린다(묶음 저장 2초 · 내보내기 30초가 운영처럼 시각을 벌린다). */
const clock = {
  off: 0,
  set(o) { this.off = o; Date.now = () => realNow() + this.off; },
  adv(ms) { this.set(this.off + ms); mock.timers.tick(ms); },
  reset() { this.off = 0; Date.now = realNow; },
};
/** 파일 수정 시각을 모의 시계로 — 운영에서는 벽시계와 파일 시계가 같은 시계다(Date.now 흉내는 커널 시계를 바꾸지 않는다). */
const touchAsClock = () => { const t = Date.now() / 1000; fs.utimesSync(JSON_FILE(), t, t); };
/** 들여오기를 미룬다(파일 읽기 입출력 오류) — 되돌리는 함수를 준다. */
function jsonReadFails(code = 'EIO') {
  const read0 = fs.readFileSync; const open0 = fs.openSync;
  const W = fs.constants.O_WRONLY | fs.constants.O_RDWR;
  fs.readFileSync = function (f, ...a) { if (String(f) === JSON_FILE()) throw Object.assign(new Error(`${code}(시험)`), { code }); return read0.call(this, f, ...a); };
  // 저장소는 일반 파일인지 보려고 fd 로 연다(반증 11회차 V2) — 읽기로 여는 것도 막는다(쓰기는 임시 파일을 연다)
  fs.openSync = function (f, fl, ...a) { if (String(f) === JSON_FILE() && typeof fl === 'number' && !(fl & W)) throw Object.assign(new Error(`${code}(시험)`), { code }); return open0.call(this, f, fl, ...a); };
  return () => { fs.readFileSync = read0; fs.openSync = open0; };
}

test('⑲ 벽시계가 뒤로 가도(NTP 정정) 그 뒤에 쓴 결과를 잃지 않는다 — 표지 · 시도 시각이 줄지 않는다(반증 H3 · 운영 시각 간격으로)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const warn0 = console.warn; console.warn = () => {};
  const crash = () => { osStore._resetOsStore(); _resetOsDb(); };
  const reboot = () => { crash(); osStore.getOsResults(); assert.equal(osStore.osStoreMode(), 'db'); };
  /** DB 저장이 실패해 JSON 에 폴백한 채 비정상 종료 → 다시 기동(들여오기만 그 쓰기를 실을 수 있다). */
  const writeViaFallback = (id, os) => {
    osDb().db.exec(BOOM);
    osStore.upsertOs(gvm('vc-a', id), os);
    clock.adv(2_000);
    osDb().db.exec('DROP TRIGGER boom');
    reboot();
  };
  let undoRead = null;
  const V = {
    // 같은 프로세스 — 내보내기 표지(+32초) 뒤 시계가 60초 뒤로
    '한 프로세스 · DB 폴백': () => { clock.set(-60_000); writeViaFallback('k1', ROCKY9); },
    // 재시작 뒤 — 새 프로세스의 순번은 1 부터: 바닥(표지 +1ms)이 없으면 표지보다 앞선다
    '재시작 · DB 폴백': () => { crash(); clock.set(-60_000); osStore.getOsResults(); writeViaFallback('k1', ROCKY9); },
    // 재시작했는데 DB 를 못 연다 — 레코드 표지(+0)는 내보내기 표지(+32초)보다 앞이라 파일 수정 시각만이 바닥이 된다
    '재시작 · JSON 모드': () => {
      loseDb(); clock.set(-60_000);
      osStore.upsertOs(gvm('vc-a', 'k1'), ROCKY9); assert.equal(osStore.osStoreMode(), 'json');
      osStore._flushOsStore(); rebootWithDb();
    },
    // 저장이 표지를 올리고(+42초) 내보내기 전에 종료 — 파일 수정 시각(+32초)으로는 표지를 덮지 못한다: 같은 프로세스에서 옮길 때 바꾼 것을 바로 쓴다
    '저장 표지 뒤 비정상 종료 · JSON 모드에서 옮김': () => {
      clock.adv(8_000); osStore.upsertOs(gvm('vc-a', 'k2'), RHEL94); clock.adv(2_000);
      loseDb(); clock.set(-60_000);
      osStore.upsertOs(gvm('vc-a', 'k1'), ROCKY9); osStore._flushOsStore(); restoreDb();
    },
    // 파일을 못 읽은 동안(표지를 못 올림) 시계가 앞서 저장한 행(+100초) — 다시 기동해 시계가 뒤로 가면 DB 행이 바닥이 된다
    '읽지 못한 동안 저장 · 재시작 · DB 폴백': () => {
      crash(); undoRead = jsonReadFails(); osStore.getOsResults();
      assert.equal(osStore.osStoreStatus().importPending, true, '시험 전제 — 들여오기를 미뤄야 한다');
      clock.set(100_000); osStore.upsertOs(gvm('vc-a', 'k1'), RHEL94); clock.adv(2_000);
      crash(); undoRead(); undoRead = null; clock.set(-60_000); osStore.getOsResults();
      writeViaFallback('k1', ROCKY9);
    },
    // 파일을 못 읽은 동안 지운 VM(삭제 표지 +100초)이 시계가 뒤로 간 뒤 다시 나타났다 — 삭제 표지가 바닥이 된다
    '읽지 못한 동안 지움 · 재시작 · 다시 나타남': () => {
      crash(); undoRead = jsonReadFails(); osStore.getOsResults();
      clock.set(100_000); PRUNE_KEEP(); clock.adv(2_000);
      assert.equal(osDb().db.prepare('SELECT COUNT(*) AS n FROM vm_os_guest_gone').get().n, 1, '시험 전제 — 삭제 표지가 있어야 한다');
      crash(); undoRead(); undoRead = null; clock.set(-60_000); osStore.getOsResults();
      writeViaFallback('k1', ROCKY9);
    },
  };
  try {
    for (const [name, run] of Object.entries(V)) {
      fresh(); clock.set(0);
      osStore.getOsResults();
      osStore.upsertOs(gvm('vc-a', 'keep'), RHEL94);
      osStore.upsertOs(gvm('vc-a', 'k1'), RHEL94);
      clock.adv(2_000);                              // 묶음 저장 — 표지 +2초
      clock.adv(30_000);                             // 30초 묶음 내보내기 — 표지 +32초 · 파일의 레코드 표지는 +0
      touchAsClock();
      run();
      clock.reset();
      assert.equal(guestRows().find((r) => r.vm_id === 'vc-a:k1')?.os, ROCKY9.os, `${name}: 벽시계가 뒤로 간 뒤 새로 읽은 OS 를 잃었다`);
    }
  } finally { undoRead?.(); clock.reset(); console.warn = warn0; endTimers(); }
});

test('⑳ 파일을 읽지 못한 동안(들여오기를 미룸 — 표지를 올릴 수 없다) 지운 행은 다시 읽혀 들여올 때 되살아나지 않는다 — 그 삭제 표지의 \'미룬 동안\' 표시는 들여온 뒤 내린다(표지 자체는 남는다 — R7)', () => {
  fresh();
  mock.timers.enable({ apis: ['setTimeout'] });
  const read0 = fs.readFileSync; let undoRead = null;
  const warn0 = console.warn; console.warn = () => {};
  const gone = () => osDb().db.prepare('SELECT COUNT(*) AS n FROM vm_os_guest_gone').get().n;
  const gonePend = () => osDb().db.prepare('SELECT COUNT(*) AS n FROM vm_os_guest_gone WHERE pd IS NOT NULL').get().n;
  try {
    osStore.getOsResults();
    osStore.upsertOs(gvm('vc-a', 'keep'), RHEL94);
    osStore._flushOsStore();                         // 표지 M0
    osDb().db.exec(BOOM);
    osStore.upsertOs(gvm('vc-a', 'gone'), RHEL94);
    mock.timers.tick(2_000);                         // 폴백 — 파일에 gone(표지 > M0) · DB 에는 없음
    osDb().db.exec('DROP TRIGGER boom');
    osStore._resetOsStore(); _resetOsDb();           // 비정상 종료
    // 다시 기동 — 파일을 읽지 못한다(입출력 오류) → 들여오기를 미룬다(표지를 올리지 않는다 — 그 파일에 DB 에 없는 레코드가 있다)
    undoRead = jsonReadFails();
    osStore.getOsResults();
    assert.equal(osStore.osStoreStatus().importPending, true, '시험 전제 — 들여오기를 미뤄야 한다');
    osStore.upsertOs(gvm('vc-a', 'gone'), RHEL94);   // 다시 조회 — DB 에 실린다
    mock.timers.tick(2_000);
    PRUNE_KEEP();                                    // 그 VM 이 지워졌다
    mock.timers.tick(2_000);
    assert.deepEqual(guestRows().map((r) => r.vm_id), ['vc-a:keep']);
    assert.equal(gone(), 1, '들여오기를 미룬 동안 지웠는데 삭제 표지를 남기지 않았다');
    assert.equal(gonePend(), 1, '미룬 동안 지운 삭제 표지에 \'미룬 동안\' 표시가 없다');
    undoRead(); undoRead = null;                     // 다시 읽힌다 — 내보내기가 미룬 들여오기를 먼저 한다
    osStore._flushOsStore();
    assert.equal(osStore.osStoreStatus().importPending, false);
    assert.deepEqual(guestRows().map((r) => r.vm_id), ['vc-a:keep'], '읽지 못한 동안 지운 행이 다시 읽힌 파일에서 되살아났다');
    assert.equal(gonePend(), 0, '들여온 뒤에도 \'미룬 동안\' 표시가 남았다(다음 미룸이 표지와 무관하게 믿는다)');
    assert.equal(gone(), 1, '들여온 뒤 삭제 표지를 지웠다(R7 — 그 전에 떠 둔 사본을 되돌리면 되살아난다)');
    osStore._resetOsStore(); _resetOsDb();
    osStore.getOsResults();
    assert.deepEqual(guestRows().map((r) => r.vm_id), ['vc-a:keep']);
  } finally { undoRead?.(); fs.readFileSync = read0; console.warn = warn0; endTimers(); }
});

test('㉑ 읽기 오류가 풀렸는데 내용이 그대로면 미룬 들여오기를 끝낸다 — 내보내기(와 그 표지)가 다시 돈다', () => {
  fresh();
  mock.timers.enable({ apis: ['setTimeout'] });
  const warn0 = console.warn; console.warn = () => {};
  let undo = null;
  try {
    osStore.getOsResults();
    osStore.upsertOs(gvm('vc-a', 'k1'), RHEL94);
    osStore._flushOsStore();                         // 내보내기 — 내용 · 표지 기록
    osStore._resetOsStore(); _resetOsDb();
    undo = jsonReadFails();
    osStore.getOsResults();
    assert.equal(osStore.osStoreStatus().importPending, true, '시험 전제 — 들여오기를 미뤄야 한다');
    undo(); undo = null;                             // 다시 읽힌다(내용은 우리가 쓴 그대로)
    osStore._flushOsStore();                         // 내보내기가 미룬 들여오기를 먼저 한다
    assert.equal(osStore.osStoreStatus().importPending, false, '내용이 그대로라 읽을 것이 없는데 미룬 들여오기를 끝내지 않았다(내보내기 · 저장 표지가 멈춘다)');
    const before = Number(osDb().db.prepare("SELECT v FROM os_meta WHERE k='json_imported_at'").get().v);
    Date.now = () => realNow() + 5_000;
    osStore.upsertOs(gvm('vc-a', 'k1'), ROCKY9);
    mock.timers.tick(2_000); mock.timers.tick(30_000);   // 저장 · 내보내기 — 내보낸 파일의 새 레코드까지 표지가 오른다
    assert.ok(Number(osDb().db.prepare("SELECT v FROM os_meta WHERE k='json_imported_at'").get().v) > before, '내보내기가 표지를 올리지 않았다(미룬 들여오기가 끝나지 않아 막혔다)');
  } finally { undo?.(); Date.now = realNow; console.warn = warn0; endTimers(); }
});

test('㉒ 깨진 파일을 보존본으로 옮기지 못해도(원본 그대로) 곧바로 다시 기동할 때 같은 경고를 되풀이하지 않는다', () => {
  fresh();
  fs.mkdirSync(path.dirname(JSON_FILE()), { recursive: true });
  fs.writeFileSync(JSON_FILE(), '{"vc-a:1": {');
  const ren0 = fs.renameSync;
  const warn0 = console.warn;
  const warns = [];
  console.warn = (...a) => { warns.push(a.join(' ')); };
  fs.renameSync = function (from, to) { if (String(from) === JSON_FILE() && /\.corrupt\./.test(String(to))) throw Object.assign(new Error('EACCES(시험)'), { code: 'EACCES' }); return ren0.call(this, from, to); };
  try {
    osStore.getOsResults();
    osStore._resetOsStore(); _resetOsDb();           // 내보내기(30초 묶음) 전에 다시 기동
    osStore.getOsResults();
  } finally { fs.renameSync = ren0; console.warn = warn0; osStore._resetOsStore(); }
  assert.equal(warns.filter((w) => w.includes('형식이 깨져')).length, 1, `같은 깨진 내용으로 기동마다 경고했다: ${warns.join(' | ')}`);
});

test('㉓ DB 로 옮길 때 이 프로세스가 바꾼 것은 DB 행과 칸 묶음별로 합친다 — JSON 모드가 옛 파일에서 읽은 OS 가 DB 의 새 OS 를 덮지 않는다', () => {
  fresh();
  mock.timers.enable({ apis: ['setTimeout'] });
  const warn0 = console.warn; console.warn = () => {};
  try {
    clock.set(0);
    osStore.getOsResults();
    osStore.upsertOs(gvm('vc-a', 'k1'), RHEL94);
    clock.adv(2_000); clock.adv(30_000);           // 저장 · 내보내기 — 파일에 RHEL
    clock.adv(8_000);
    osStore.upsertOs(gvm('vc-a', 'k1'), ROCKY9);     // 다시 읽었더니 Rocky — DB 에 저장(표지 +42초)하고 내보내기 전에 종료
    clock.adv(2_000);
    assert.equal(guestRows()[0].os, ROCKY9.os);
    loseDb();                                        // 다시 기동 — DB 를 못 열어 옛 파일(RHEL)로 돈다
    clock.adv(5_000);
    osStore.upsertOs(gvm('vc-a', 'k1'), null, '게스트 로그인 실패');   // 실패 — 옛 파일의 OS(RHEL)를 남긴 채
    osStore._flushOsStore();
    restoreDb();                                     // 같은 프로세스에서 DB 로 옮긴다
    const row = guestRows().find((r) => r.vm_id === 'vc-a:k1');
    assert.equal(row.os, ROCKY9.os, '옛 파일에서 읽은 OS 가 DB 의 새 OS 를 덮었다');
    assert.equal(row.error, '게스트 로그인 실패', 'JSON 모드의 실패 기록을 잃었다');
  } finally { clock.reset(); console.warn = warn0; endTimers(); }
});

test('㉔ 수정 시각이 레코드보다 앞선 파일(시계가 뒤로 간 뒤 복사 · 복원)로 JSON 모드를 시작해도 — 그 뒤 쓴 결과가 DB 의 앞선 시각 행에 지지 않는다(파일 레코드 표지가 바닥)', () => {
  fresh();
  mock.timers.enable({ apis: ['setTimeout'] });
  const warn0 = console.warn; console.warn = () => {};
  try {
    clock.set(100_000);                              // 시계가 100초 앞서 있던 동안 — DB 행 · 파일 레코드가 +100초
    osStore.getOsResults();
    osStore.upsertOs(gvm('vc-a', 'k1'), RHEL94);
    clock.adv(2_000); clock.adv(30_000);           // 저장 · 내보내기
    clock.set(-60_000);                              // NTP 정정 — 그 뒤 파일을 복사 · 복원해 수정 시각이 지금(-60초)이 된다
    touchAsClock();
    loseDb();                                        // 다시 기동 — DB 를 못 열어 그 파일로 돈다
    osStore.upsertOs(gvm('vc-a', 'k1'), ROCKY9);     // 다시 읽었더니 Rocky
    assert.equal(osStore.osStoreMode(), 'json', '시험 전제 — JSON 모드여야 한다');
    osStore._flushOsStore();
    restoreDb();                                     // 같은 프로세스에서 DB 로 옮긴다 — DB 행(+100초)과 칸 묶음별로 합친다
    assert.equal(guestRows().find((r) => r.vm_id === 'vc-a:k1')?.os, ROCKY9.os, '그 뒤 읽은 OS 가 DB 의 앞선 시각 행에 졌다');
  } finally { clock.reset(); console.warn = warn0; endTimers(); }
});

test('㉕ 원본을 읽지 못하거나 깨졌던 동안 쓴 결과도 — 시계가 뒤로 간 뒤 앞선 시각의 파일 레코드 · DB 행에 지지 않는다(수정 시각 · 다시 읽은 레코드가 바닥)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const warn0 = console.warn; console.warn = () => {};
  const crash = () => { osStore._resetOsStore(); _resetOsDb(); };
  let undoRead = null;
  const V = {
    // JSON 모드 · 깨진 원본(그 순간 수정 시각 +132초) — 레코드를 모르니 수정 시각이 바닥이다
    '깨진 원본 · JSON 모드': () => {
      clock.set(100_000); osStore.getOsResults();
      osStore.upsertOs(gvm('vc-a', 'k1'), RHEL94); clock.adv(2_000); clock.adv(30_000);
      fs.writeFileSync(JSON_FILE(), '{ 깨짐'); touchAsClock();
      clock.set(-60_000); loseDb();
      osStore.upsertOs(gvm('vc-a', 'k1'), ROCKY9); assert.equal(osStore.osStoreMode(), 'json', '시험 전제 — JSON 모드');
      osStore._flushOsStore(); restoreDb();
    },
    // DB 모드 · 앞선 프로세스가 시계가 앞선 채(+100초) 폴백으로 JSON 에만 쓴 레코드 — 지금 읽지 못한다(들여오기를 미룸)
    '읽지 못한 원본 · DB 모드': () => {
      clock.set(0); osStore.getOsResults();
      osStore.upsertOs(gvm('vc-a', 'keep'), RHEL94); clock.adv(2_000); clock.adv(30_000);
      clock.set(100_000);
      osDb().db.exec(BOOM); osStore.upsertOs(gvm('vc-a', 'k1'), RHEL94); clock.adv(2_000); osDb().db.exec('DROP TRIGGER boom');
      touchAsClock(); crash();
      clock.set(-60_000); undoRead = jsonReadFails(); osStore.getOsResults();
      assert.equal(osStore.osStoreStatus().importPending, true, '시험 전제 — 들여오기를 미뤄야 한다');
      osStore.upsertOs(gvm('vc-a', 'k1'), ROCKY9); clock.adv(2_000);
      undoRead(); undoRead = null;
      clock.adv(30_000);                             // 내보내기 — 미룬 들여오기를 먼저(앞선 시각의 RHEL 이 DB 의 Rocky 와 합쳐진다)
      assert.equal(osStore.osStoreStatus().importPending, false, '시험 전제 — 들여왔어야 한다');
    },
    // JSON 모드 · 복사 · 복원한 원본(수정 시각 -60초 · 레코드 +100초)을 처음에 못 읽었다가 다시 읽었다 — 다시 읽은 레코드가 바닥이다
    '읽지 못했다 다시 읽은 원본 · JSON 모드': () => {
      clock.set(100_000); osStore.getOsResults();
      osStore.upsertOs(gvm('vc-a', 'k1'), RHEL94); clock.adv(2_000); clock.adv(30_000);
      clock.set(-60_000); touchAsClock();
      loseDb(); undoRead = jsonReadFails(); osStore.getOsResults();
      undoRead(); undoRead = null;
      osStore.getOsResults();                        // 다시 읽어 합친다
      assert.equal(osStore.getOsResults().find((r) => r.vmId === 'vc-a:k1')?.os, RHEL94.os, '시험 전제 — 다시 읽은 원본이 합쳐져야 한다');
      osStore.upsertOs(gvm('vc-a', 'k1'), ROCKY9); assert.equal(osStore.osStoreMode(), 'json', '시험 전제 — JSON 모드');
      osStore._flushOsStore(); restoreDb();
    },
  };
  try {
    for (const [name, run] of Object.entries(V)) {
      fresh();
      run();
      clock.reset();
      assert.equal(guestRows().find((r) => r.vm_id === 'vc-a:k1')?.os, ROCKY9.os, `${name}: 그 뒤 읽은 OS 가 앞선 시각의 기록에 졌다`);
    }
  } finally { undoRead?.(); clock.reset(); console.warn = warn0; endTimers(); }
});

const ROCKY95 = { os: 'Rocky Linux 9.5 (Blue Onyx)', osVersion: '9.5', family: 'Rocky', osId: 'rocky', kernel: '5.14.0-503' };
const rowOf = (id) => guestRows().find((r) => r.vm_id === id);

test('㉖ 표지 바닥이 미래 값을 받아도(다른 기계의 파일 · 미래 수정 시각 · 앞섰던 시계) 관측 시각은 벽시계 그대로 — 엣지 결과를 거절하지 않고, 앞선 근거도 순서의 바닥이 되며 표지는 한도 안이다(반증 4회차 K1 · 5회차 L1)', () => {
  const warn0 = console.warn; console.warn = () => {};
  const near = (t, msg) => assert.ok(Math.abs(t - Date.now()) < 60_000, `${msg}: ${((t - Date.now()) / 3_600_000).toFixed(2)}h 앞섰다`);
  const AHEAD9 = 9 * 3_600_000; const YEAR = 365 * 24 * 3_600_000;
  const V = {
    '다른 기계의 레코드(+9시간)': (ahead) => {
      const j = JSON.parse(fs.readFileSync(JSON_FILE(), 'utf8')); const t = Date.now() + ahead;
      j['vc-b:foreign'] = { vmName: 'foreign', vcenterId: 'vc-b', host: 'h', cluster: 'c', esxiGuestOS: '', os: RHEL94.os, osId: 'rhel', osVersion: '9.4', family: 'RHEL', kernel: '', mismatch: false, error: '', at: t, okAt: t, wt: t, sq: 1, owt: t, osq: 1 };
      fs.writeFileSync(JSON_FILE(), JSON.stringify(j));
      osStore._resetOsStore(); _resetOsDb();
    },
    '앞섰던 시계로 한 번 저장(+9시간)': (ahead) => {
      osStore._resetOsStore(); _resetOsDb();
      Date.now = () => realNow() + ahead;
      try { osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'early'), RHEL94); osStore._flushOsStore(); } finally { Date.now = realNow; }
      osStore._resetOsStore(); _resetOsDb();
    },
    '미래 수정 시각 · JSON 모드(+9시간)': (ahead) => { loseDb(); const f = (Date.now() + ahead) / 1000; fs.utimesSync(JSON_FILE(), f, f); },
  };
  try {
    for (const [name, make] of Object.entries(V)) {
      fresh();
      osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'base'), RHEL94); osStore._flushOsStore();
      make(AHEAD9);
      osStore.upsertOs(gvm('vc-a', 'n1'), RHEL94);
      near(osStore.getScanInfo('vc-a:n1').at, `${name}: 새 조회 시각`);
      near(osStore.getScanInfo('vc-a:n1').okAt, `${name}: 새 성공 시각`);
      if (osStore.osStoreMode() === 'json') restoreDb();
      osStore._flushOsStore();
      const t2 = Date.now();
      assert.equal(osStore.ingestEdgeGuest(gvm('vc-a', 'n1'), { os: ROCKY95.os, osId: 'rocky', osVersion: '9.5', kernel: '', error: '', at: t2 + 1, okAt: t2 + 1 }), 'new', `${name}: 엣지가 지금 읽은 결과를 거절했다`);
      osStore._flushOsStore();
      osStore._resetOsStore(); _resetOsDb();         // 재시작해도
      osStore.upsertOs(gvm('vc-a', 'n2'), RHEL94);
      near(osStore.getScanInfo('vc-a:n2').at, `${name}: 재시작 뒤 새 조회 시각`);
      assert.equal(osStore.getScanInfo('vc-a:n1').os, ROCKY95.os, `${name}: 엣지 결과를 잃었다`);
    }
    // 앞선 근거(+1년 — 다른 기계의 파일)도 순서의 바닥이 된다(반증 5회차 L1 — 버리면 그 파일보다 앞서 멈춘 내보내기 표지 아래로 JSON 모드의 쓰기가 걸렀다).
    //   표지는 순서만이라 앞서 있어도 관측 시각은 벽시계 그대로다.
    const LIM = 8.64e15;
    fresh();
    osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'base'), RHEL94); osStore._flushOsStore();
    V['다른 기계의 레코드(+9시간)'](YEAR);
    osStore.upsertOs(gvm('vc-a', 'n1'), RHEL94); osStore._flushOsStore();
    near(osStore.getScanInfo('vc-a:n1').at, '+1년 표지를 받은 뒤 새 조회 시각');
    const w1 = rowOf('vc-a:n1').wt;
    assert.ok(w1 >= Date.now() + YEAR - 60_000, `앞선 표지(+1년)가 순서의 바닥이 되지 않았다(${((w1 - Date.now()) / 3_600_000).toFixed(0)}h)`);
    // 한도(Date 범위)에 닿은 표지 — 바닥은 한도에서 멈추고(2^53 · 읽을 수 없는 표지가 되지 않게) · 한도 밖 표지 · 관측 시각은 없는 것(옛 규칙)으로 읽는다
    const j = JSON.parse(fs.readFileSync(JSON_FILE(), 'utf8'));
    j['vc-b:lim'] = { ...j['vc-b:foreign'], wt: LIM, sq: 7, owt: LIM, osq: 7 };
    j['vc-b:huge'] = { ...j['vc-b:foreign'], at: 9e15, okAt: 9e15, wt: LIM - 1, owt: LIM - 1 };   // 표지는 범위 안(들여온다) · 관측 시각만 Date 범위 밖(변이 Q37)
    // 표지 칸만 범위 밖(한도 초과 · 음수) — 없는 표지로 보고 시각(at · okAt)으로 가른다(변이 L1c · L1d · L1f · L1g: 그대로 받으면 한도 위 표지가 이 뒤의 모든 쓰기를 이기고 · 음수는 거른다)
    const tA = Date.now() + YEAR + 3_600_000;
    j['vc-b:wbig'] = { ...j['vc-b:foreign'], at: tA, okAt: tA, wt: 9e15, sq: 3, owt: 9e15, osq: 3 };
    j['vc-b:wneg'] = { ...j['vc-b:foreign'], at: tA + 1, okAt: tA + 1, wt: -5, sq: 3, owt: -5, osq: 3 };
    fs.writeFileSync(JSON_FILE(), JSON.stringify(j));
    osStore._resetOsStore(); _resetOsDb();
    osStore.upsertOs(gvm('vc-a', 'n2'), RHEL94); osStore._flushOsStore();
    near(osStore.getScanInfo('vc-a:n2').at, '한도 표지를 받은 뒤 새 조회 시각');
    assert.equal(rowOf('vc-a:n2').wt, LIM, '바닥이 한도를 넘었다(다시 읽을 수 없는 표지)');
    assert.equal(rowOf('vc-b:lim')?.os, RHEL94.os, '한도의 표지를 가진 레코드를 들여오지 않았다');
    assert.equal(rowOf('vc-b:wbig')?.wt, tA, '한도 밖 표지를 표지로 받았다(시각으로 갈라야 한다)');
    assert.equal(rowOf('vc-b:wbig')?.ok_wt, tA, '한도 밖 OS 표지를 표지로 받았다');
    assert.equal(rowOf('vc-b:wneg')?.wt, tA + 1, '음수 표지를 표지로 받았다(들여오지 않았거나 그대로 실었다)');
    assert.equal(rowOf('vc-b:wneg')?.ok_wt, tA + 1, '음수 OS 표지를 표지로 받았다');
    osStore._resetOsStore(); _resetOsDb();                    // 다시 읽어도 그 표지는 표지다
    assert.equal(osStore.getScanInfo('vc-a:n2')?.os, RHEL94.os);
    osStore.upsertOs(gvm('vc-a', 'n3'), RHEL94); osStore._flushOsStore();
    assert.equal(rowOf('vc-a:n3').wt, LIM, '한도의 표지를 다시 읽지 못했다(바닥이 한도에 오르지 않았다)');
    const huge = osStore.getScanInfo('vc-b:huge');
    assert.ok(huge, '시험 전제 — 범위 안 표지의 레코드는 들여온다');
    assert.ok(huge.at === 0 && huge.okAt == null, 'Date 범위 밖 관측 시각을 그대로 실었다');
    assert.doesNotThrow(() => new Date(huge.at).toISOString());
  } finally { Date.now = realNow; console.warn = warn0; endTimers(); }
});

test('㉗ DB 를 못 연 채 기동해 쓴 결과는 같은 프로세스에서 DB 로 옮길 때 — 벽시계가 10초만 뒤로 갔어도 내보내기 뒤에 저장된 DB 행에 지지 않는다(반증 4회차 K2)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const warn0 = console.warn; console.warn = () => {};
  try {
    for (const back of [10_000, 60_000, 3_600_000]) {
      fresh(); clock.set(0);
      osStore.getOsResults();
      osStore.upsertOs(gvm('vc-a', 'x'), RHEL94);
      clock.adv(2_000); clock.adv(30_000); touchAsClock();   // 저장 · 내보내기(+32초)
      clock.adv(8_000);
      osStore.upsertOs(gvm('vc-a', 'x'), ROCKY9);            // 다시 읽어 저장(+42초) — 내보내기 전에 종료
      clock.adv(2_000);
      loseDb();                                              // 다시 기동 — DB 를 못 연다
      clock.set(42_000 - back);                              // NTP 정정
      osStore.upsertOs(gvm('vc-a', 'x'), ROCKY95);           // 가장 나중 결과
      assert.equal(osStore.osStoreMode(), 'json', '시험 전제 — JSON 모드');
      osStore._flushOsStore();
      restoreDb();                                           // 같은 프로세스에서 옮긴다
      clock.reset();
      assert.equal(rowOf('vc-a:x').os, ROCKY95.os, `${back / 1000}초 역행: 가장 나중 결과를 DB 의 앞선 행이 덮었다`);
    }
  } finally { clock.reset(); console.warn = warn0; endTimers(); }
});

test('㉘ DB 를 못 연 채 쓴 결과를 옮기기 전에 다시 종료해도 — 시계가 뒤로 갔어도 그 뒤 다시 조회하지 않은 VM 의 결과는 다음 기동이 들여온다(내보내기 표지 = 흡수한 파일까지)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const warn0 = console.warn; console.warn = () => {};
  try {
    fresh(); clock.set(0);
    osStore.getOsResults();
    osStore.upsertOs(gvm('vc-a', 'x'), RHEL94);
    osStore.upsertOs(gvm('vc-a', 'y'), RHEL94);
    clock.adv(2_000); clock.adv(30_000); touchAsClock();   // 저장 · 내보내기(+32초)
    clock.adv(8_000);
    osStore.upsertOs(gvm('vc-a', 'x'), ROCKY9);            // x 만 다시 읽어 저장(+42초) — 내보내기 전에 종료
    clock.adv(2_000);
    loseDb(); clock.set(32_000);                           // 다시 기동 — DB 를 못 연다 · 시계 10초 역행
    osStore.upsertOs(gvm('vc-a', 'y'), ROCKY9);            // y 를 새로 읽었다
    osStore._flushOsStore();                               // JSON 에 쓴다 — 옮기기 전에 다시 종료
    clock.reset();
    rebootWithDb();
    assert.equal(rowOf('vc-a:y').os, ROCKY9.os, 'JSON 모드에서 쓴 y 를 다음 기동이 이미 있음으로 걸렀다');
    assert.equal(rowOf('vc-a:x').os, ROCKY9.os, '파일의 옛 x 가 DB 의 새 x 를 덮었다');
  } finally { clock.reset(); console.warn = warn0; endTimers(); }
});

test('㉙ 내보내기 표지 위의 행을 정리로 다 지운 뒤 시계가 뒤로 간 채 다시 기동해도 — DB 저장 실패로 JSON 에만 남긴 결과를 그다음 기동이 들여온다(내보내기 표지가 바닥 · 같은 ms 순번 경계도 · 정리 뒤 내보내지 못한 채 중단해도)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const warn0 = console.warn; console.warn = () => {};
  const crash = () => { osStore._resetOsStore(); _resetOsDb(); };
  try {
    // exported=false(R6 변이 Q3 · Q21 생존으로 더함): 내보내기 표지를 그 파일로 **정하게** 바뀐 뒤로는 정리 뒤 내보내기가 표지를 남은 행으로 내린다 —
    //   바닥이 필요한 것은 정리를 저장한 뒤 내보내기 전에 중단한 때다(표지는 지운 a 그대로 · DB 행은 그 아래).
    for (const [atMark, exported] of [[false, true], [true, true], [false, false], [true, false]]) {
      fresh(); clock.set(0);
      osStore.getOsResults();
      osStore.upsertOs(gvm('vc-a', 'keep'), RHEL94);
      clock.adv(5_000);
      osStore.upsertOs(gvm('vc-a', 'a'), RHEL94);           // 가장 나중 표지(+5초)
      clock.adv(2_000); clock.adv(30_000);                    // 저장 · 내보내기 — 내보내기 표지 = a 의 표지
      const M = Number(osDb().db.prepare("SELECT v FROM os_meta WHERE k = 'json_imported_at'").get()?.v);
      assert.ok(M > 0, '시험 전제 — 내보내기 표지가 있어야 한다');
      PRUNE_KEEP();                                           // a 가 지워졌다 — DB 의 가장 큰 행 표지가 표지보다 작아진다
      clock.adv(2_000);
      // R7: 정리는 늘 삭제 표지를 남긴다(평소 것 — '미룬 동안' 표시 없음 · 다음 기동이 지우려고 쓰지 않는다)
      assert.deepEqual(osDb().db.prepare('SELECT vm_id, pd FROM vm_os_guest_gone').all().map((g) => ({ ...g })), [{ vm_id: 'vc-a:a', pd: null }], '평소 정리의 삭제 표지');
      if (exported) clock.adv(30_000);
      crash();
      if (atMark) { const m = M; Date.now = () => m; }        // 표지와 같은 ms(순번은 새 프로세스라 1 부터)
      else clock.set(0);                                      // 37초 역행 — 표지보다 앞
      osStore.getOsResults();
      assert.equal(osStore.osStoreMode(), 'db');
      osDb().db.exec(BOOM);
      osStore.upsertOs(gvm('vc-a', 'b'), ROCKY9);            // DB 저장 실패 → JSON 에만
      mock.timers.tick(2_000);
      osDb().db.exec('DROP TRIGGER boom');
      crash(); clock.reset();
      osStore.getOsResults();
      assert.equal(rowOf('vc-a:b')?.os, ROCKY9.os, `${atMark ? '표지와 같은 ms' : '시계 역행'}${exported ? '' : ' · 정리 뒤 내보내기 전 중단'}: JSON 에만 남긴 결과를 내보내기 표지 이하로 보고 걸렀다`);
    }
  } finally { clock.reset(); console.warn = warn0; endTimers(); }
});

test('㉚ DB 로 옮기는 순간 파일을 읽지 못하면(들여오기를 미룸) 저장이 성공해도 내보내기 표지를 올리지 않는다 — JSON 모드가 그 파일에서 읽어 둔 결과(DB 에 없음)를 다시 읽힐 때 들여온다', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const warn0 = console.warn; console.warn = () => {};
  let undoRead = null;
  try {
    fresh();
    osStore.getOsResults();
    osStore.upsertOs(gvm('vc-a', 'keep'), RHEL94);
    mock.timers.tick(2_000);
    osDb().db.exec(BOOM);
    osStore.upsertOs(gvm('vc-a', 'z'), RHEL94);              // DB 저장 실패 → 폴백 JSON 에만
    mock.timers.tick(2_000);
    osDb().db.exec('DROP TRIGGER boom');
    loseDb();                                                 // 다시 기동 — DB 를 못 열어 그 파일(z 포함)로 돈다
    osStore.upsertOs(gvm('vc-a', 'w'), ROCKY9);
    assert.equal(osStore.osStoreMode(), 'json', '시험 전제 — JSON 모드');
    assert.ok(osStore.getOsResults().find((r) => r.vmId === 'vc-a:z'), '시험 전제 — JSON 모드가 z 를 읽었다');
    osStore._flushOsStore();                                  // JSON 에 쓴다(w)
    undoRead = jsonReadFails();
    restoreDb();                                              // 옮긴다 — w 는 DB 에 · 들여오기는 읽기 오류로 미룸
    assert.equal(osStore.osStoreStatus().importPending, true, '시험 전제 — 들여오기를 미뤄야 한다');
    osStore.upsertOs(gvm('vc-a', 'keep'), RHEL94);
    mock.timers.tick(2_000);                                  // DB 저장 성공 — 이때 표지를 올리면 z 를 '이미 있음' 으로 거른다
    undoRead(); undoRead = null;
    osStore._flushOsStore();                                  // 다시 읽힌다 — 미룬 들여오기
    assert.equal(osStore.osStoreStatus().importPending, false);
    assert.equal(rowOf('vc-a:z')?.os, RHEL94.os, '읽지 못한 동안 올린 표지가 파일에만 있던 결과를 걸렀다');
    assert.equal(rowOf('vc-a:w')?.os, ROCKY9.os);
  } finally { undoRead?.(); console.warn = warn0; endTimers(); }
});

test('㉛ 시계가 뒤로 간 뒤 복사 · 복원한 파일(수정 시각이 레코드보다 앞섬)이나 깨진 파일로 JSON 모드를 시작해 쓴 결과도 — 옮기기 전에 다시 종료하면 다음 기동이 들여온다(레코드 · 수정 시각이 바닥)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const warn0 = console.warn; console.warn = () => {};
  const V = {
    // 레코드(+100초)가 수정 시각(-60초)보다 나중 — 레코드가 바닥이다
    '복사 · 복원한 원본': () => {
      clock.set(100_000); osStore.getOsResults();
      osStore.upsertOs(gvm('vc-a', 'k1'), RHEL94); clock.adv(2_000); clock.adv(30_000);
      clock.set(-60_000); touchAsClock();
      loseDb();
    },
    // 깨진 원본(그 순간 수정 시각 +132초) — 레코드를 모르니 수정 시각이 바닥이다
    '깨진 원본': () => {
      clock.set(100_000); osStore.getOsResults();
      osStore.upsertOs(gvm('vc-a', 'k1'), RHEL94); clock.adv(2_000); clock.adv(30_000);
      fs.writeFileSync(JSON_FILE(), '{ 깨짐'); touchAsClock();
      clock.set(-60_000); loseDb();
    },
  };
  try {
    for (const [name0, start] of Object.entries(V)) for (const [sl, noSide] of SIDES) {
      const name = `${name0} · ${sl}`;
      fresh(); if (noSide) blockSide();
      start();
      osStore.upsertOs(gvm('vc-a', 'k2'), ROCKY9);
      assert.equal(osStore.osStoreMode(), 'json', `${name}: 시험 전제 — JSON 모드`);
      osStore._flushOsStore();                                // JSON 에 쓴다 — 옮기기 전에 다시 종료
      clock.reset();
      rebootWithDb();
      assert.equal(rowOf('vc-a:k2')?.os, ROCKY9.os, `${name}: JSON 모드에서 쓴 결과를 다음 기동이 내보내기 표지 이하로 보고 걸렀다`);
    }
  } finally { clock.reset(); console.warn = warn0; endTimers(); }
});

test('㉜ DB 모드에서 파일을 읽지 못한 채 기동해 그동안 쓴 결과 · 지운 VM 은 — 시계가 뒤로 간 뒤 복사 · 복원한 파일(수정 시각이 레코드보다 앞섬)이 다시 읽혀도 그 파일의 앞선 기록에 지지 않는다(같은 프로세스 · 다음 프로세스 · 미룬 채 다시 기동 · 내보내기 쓰기 실패 뒤 중단 — 반증 5회차 L5: 다음 프로세스는 미룬 표시 · 그 파일 식별로 안다)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const warn0 = console.warn; console.warn = () => {};
  const ren0 = fs.renameSync;
  const crash = () => { osStore._resetOsStore(); _resetOsDb(); };
  let undoRead = null;
  const V = [
    { name: '같은 프로세스 · 복원 파일', backdate: true, rescan: true, prune: true },
    { name: '다음 프로세스 · 그 순간 수정 시각', backdate: false, rescan: true, prune: true, nextProcess: true },
    { name: '같은 프로세스 · 복원 파일 · 다시 조회만 · 내보내기 쓰기 실패 뒤 중단', backdate: true, rescan: true, failExport: true },
    { name: '같은 프로세스 · 복원 파일 · 지우기만 · 내보내기 쓰기 실패 뒤 중단', backdate: true, prune: true, failExport: true },
    { name: '다음 프로세스 · 복원 파일 · 지우기(L5)', backdate: true, prune: true, nextProcess: true },
    { name: '다음 프로세스 · 복원 파일 · 다시 조회(L5)', backdate: true, rescan: true, nextProcess: true },
    { name: '미룬 채 다시 기동 · 복원 파일 · 다음 프로세스가 들여옴', backdate: true, rescan: true, prune: true, pendRestart: true, nextProcess: true },
    { name: '미룬 채 다시 기동 · 복원 파일 · 그 프로세스가 들여옴', backdate: true, rescan: true, prune: true, pendRestart: true },
  ];
  try {
    for (const v of V) {
      fresh(); clock.set(0);
      osStore.getOsResults();
      osStore.upsertOs(gvm('vc-a', 'keep'), RHEL94); osStore.upsertOs(gvm('vc-a', 'k1'), RHEL94); osStore.upsertOs(gvm('vc-a', 'gone'), RHEL94);
      clock.adv(2_000); clock.adv(30_000);
      clock.set(100_000);                                     // 시계가 앞서 있던 동안 — 폴백으로 JSON 에만(+100초)
      osDb().db.exec(BOOM);
      // 그 경우가 보는 VM 만 — 다른 VM 의 들여올 것이 있으면 들여오기가 어차피 내용 · 표지를 적어 '그 결정만으로 적는가' 를 가리지 못한다
      if (v.rescan) { osStore.upsertOs(gvm('vc-a', 'k1'), RHEL94, 'x'); osStore.upsertOs(gvm('vc-a', 'k1'), RHEL94); }
      if (v.prune) osStore.upsertOs(gvm('vc-a', 'gone'), RHEL94);
      clock.adv(2_000);
      if (!v.backdate) touchAsClock();                        // 그 순간의 수정 시각(+102초)
      osDb().db.exec('DROP TRIGGER boom');
      crash();
      clock.set(-60_000);                                     // NTP 정정
      if (v.backdate) touchAsClock();                         // 그 파일을 복사 · 복원(수정 시각 -60초 — 레코드보다 앞섬)
      undoRead = jsonReadFails(); osStore.getOsResults();
      assert.equal(osStore.osStoreStatus().importPending, true, `${v.name}: 시험 전제 — 들여오기를 미뤄야 한다`);
      let ownAt = null;
      if (v.rescan) { ownAt = osStore.upsertOs(gvm('vc-a', 'k1'), ROCKY9).at; clock.adv(2_000); }
      if (v.prune) {
        osStore.pruneMissing({ vcenters: [{ id: 'vc-a', status: 'connected' }], vms: [gvm('vc-a', 'keep'), gvm('vc-a', 'k1')] }, { registryIds: ['vc-a'] });
        clock.adv(2_000);
      }
      if (v.pendRestart) {                                     // 아직 읽지 못한 채 다시 기동 — 앞 프로세스가 남긴 미룬 표시를 이어받는다(같은 파일)
        crash(); osStore.getOsResults();
        assert.equal(osStore.osStoreStatus().importPending, true, `${v.name}: 시험 전제 — 다시 기동해도 미뤄야 한다`);
        clock.adv(2_000);
      }
      if (v.nextProcess) { crash(); undoRead(); undoRead = null; osStore.getOsResults(); }
      else {
        undoRead(); undoRead = null;
        if (v.failExport) fs.renameSync = function (from, to) { if (String(to) === JSON_FILE()) throw Object.assign(new Error('ENOSPC(시험)'), { code: 'ENOSPC' }); return ren0.call(this, from, to); };
        osStore._flushOsStore();                              // 다시 읽힌다 — 내보내기가 미룬 들여오기를 먼저 한다
        assert.equal(osStore.osStoreStatus().importPending, false, `${v.name}: 시험 전제 — 들여왔어야 한다`);
        if (v.failExport) { fs.renameSync = ren0; crash(); osStore.getOsResults(); }   // 내보내기 쓰기 실패 — 그 파일이 그대로 남은 채 비정상 종료 · 다시 기동
      }
      clock.reset();
      if (v.rescan) {
        assert.equal(rowOf('vc-a:k1')?.os, ROCKY9.os, `${v.name}: 그 뒤 읽은 OS 가 다시 읽힌 파일의 앞선 기록에 졌다`);
        assert.equal(rowOf('vc-a:k1')?.at, ownAt, `${v.name}: 시도 칸(시각)이 다시 읽힌 파일의 앞선 시도로 바뀌었다`);
        assert.equal(rowOf('vc-a:k1')?.error || '', '', `${v.name}: 그 뒤 성공한 조회에 파일의 앞선 실패가 실렸다`);
      }
      if (v.prune) assert.equal(rowOf('vc-a:gone'), undefined, `${v.name}: 읽지 못한 동안 지운 VM 이 다시 읽힌 파일에서 되살아났다`);
    }
  } finally { fs.renameSync = ren0; undoRead?.(); clock.reset(); console.warn = warn0; endTimers(); }
});

test('㉝ JSON 모드에서 읽지 못한 원본(시계가 뒤로 간 뒤 복사 · 복원 — 수정 시각이 레코드보다 앞섬)이 다시 읽히기 전에 쓴 결과는 — 다시 읽은 파일의 앞선 기록에 지지 않는다(메모리 병합 · 옮긴 DB)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const warn0 = console.warn; console.warn = () => {};
  let undoRead = null;
  try {
    fresh(); clock.set(100_000);
    osStore.getOsResults();
    osStore.upsertOs(gvm('vc-a', 'k1'), RHEL94, 'x'); osStore.upsertOs(gvm('vc-a', 'k1'), RHEL94);
    clock.adv(2_000); clock.adv(30_000);                      // 파일 레코드 +100초
    clock.set(-60_000); touchAsClock();
    loseDb(); undoRead = jsonReadFails(); osStore.getOsResults();
    assert.equal(osStore.osStoreStatus().importPending, true, '시험 전제 — 읽지 못해야 한다');
    const ownAt = osStore.upsertOs(gvm('vc-a', 'k1'), ROCKY9).at;   // 다시 읽기 전에 쓴 결과
    undoRead(); undoRead = null;
    const mem = osStore.getOsResults().find((r) => r.vmId === 'vc-a:k1');   // 다시 읽어 합친다
    assert.equal(osStore.osStoreStatus().importPending, false, '시험 전제 — 다시 읽었어야 한다');
    assert.equal(mem?.os, ROCKY9.os, '다시 읽은 파일의 앞선 OS 가 메모리의 나중 결과를 덮었다');
    assert.equal(mem?.at, ownAt, '다시 읽은 파일의 앞선 시도가 메모리의 나중 시도를 덮었다');
    assert.equal(osStore.osStoreMode(), 'json', '시험 전제 — JSON 모드');
    osStore._flushOsStore();
    restoreDb();
    clock.reset();
    assert.equal(rowOf('vc-a:k1')?.os, ROCKY9.os, 'DB 로 옮긴 뒤 앞선 OS 가 남았다');
    assert.equal(rowOf('vc-a:k1')?.at, ownAt);
  } finally { undoRead?.(); clock.reset(); console.warn = warn0; endTimers(); }
});

test('㉝b JSON 모드에서 읽지 못한 원본을 다시 읽어 합치면 레코드 세대(osStoreGen)가 오른다 — 엣지 push 가 회복분을 한 시간 전체 전송까지 미루지 않는다(화면 반증 11c)', () => {
  const warn0 = console.warn; console.warn = () => {};
  let undoRead = null;
  try {
    fresh();
    osStore.getOsResults();
    osStore.upsertOs(gvm('vc-a', 'k1'), RHEL94);
    osStore._flushOsStore();                          // 파일에 k1
    loseDb(); undoRead = jsonReadFails(); osStore.getOsResults();
    assert.equal(osStore.osStoreStatus().importPending, true, '시험 전제 — 읽지 못해야 한다');
    const g0 = osStore.osStoreGen();
    osStore.getOsResults();
    assert.equal(osStore.osStoreGen(), g0, '아직 못 읽는 동안은 그대로(헛 전체 전송 없음)');
    undoRead(); undoRead = null;
    const g1 = osStore.osStoreGen();                  // 세대 함수 하나만 — 엣지 push 틱(osScanPushTick)이 이것만 보고 건너뛸지 정한다
    assert.notEqual(g1, g0, '회복했는데 세대 그대로 — 엣지 push 가 바뀐 것이 없다고 보고 회복분을 한 시간 전체 전송까지 보내지 않는다');
    assert.equal(osStore.osStoreStatus().importPending, false, '세대 함수가 다시 읽어 합쳤다');
    const mem = osStore.getOsResults().find((r) => r.vmId === 'vc-a:k1');
    assert.equal(mem?.os, RHEL94.os, '회복분이 메모리에 있다');
    assert.equal(osStore.osStoreGen(), g1, '한 번만');
  } finally { undoRead?.(); console.warn = warn0; endTimers(); }
});

test('㉝c DB 모드에서 읽지 못해 미룬 들여오기가 회복돼 행을 들여오면 레코드 세대(osStoreGen)가 오른다 — 엣지 push 가 회복분을 한 시간 전체 전송까지 미루지 않는다(화면 반증 11d S11d-3)', () => {
  const warn0 = console.warn; console.warn = () => {};
  const log0 = console.log; console.log = () => {};
  let undoRead = null;
  try {
    fresh();
    osStore.getOsResults();
    osStore.upsertOs(gvm('vc-a', 'k1'), RHEL94);
    osStore._flushOsStore();                          // DB · 파일에 k1
    loseDb();                                         // 다시 기동 — DB 를 못 열어 JSON 모드
    osStore.upsertOs(gvm('vc-a', 'k2'), ROCKY9);
    osStore._flushOsStore();                          // 파일에 k2(DB 에는 없음)
    osStore._resetOsStore();                          // 다시 기동 — 이번엔 DB 가 열린다 · 파일은 읽지 못한다
    const real = DB_FILE();
    fs.rmSync(real, { recursive: true, force: true }); fs.renameSync(real + '.moved', real); fs.rmSync(real + '.blocker', { recursive: true, force: true });
    _resetOsDb();
    undoRead = jsonReadFails();
    osStore.getOsResults();
    assert.equal(osStore.osStoreMode(), 'db', '시험 전제 — DB 모드');
    assert.equal(osStore.osStoreStatus().importPending, true, '시험 전제 — 들여오기를 미뤄야 한다');
    assert.equal(osStore.getOsResults().find((r) => r.vmId === 'vc-a:k2'), undefined, '시험 전제 — k2 는 아직 없다');
    const g0 = osStore.osStoreGen();
    undoRead(); undoRead = null;
    osStore._flushOsStore();                          // 내보내기가 미룬 들여오기를 먼저 한다(DB 에 k2)
    assert.equal(osStore.osStoreStatus().importPending, false);
    assert.equal(osStore.getOsResults().find((r) => r.vmId === 'vc-a:k2')?.os, ROCKY9.os, '회복분이 DB · 메모리에 있다');
    assert.notEqual(osStore.osStoreGen(), g0, '들여왔는데 세대 그대로 — 엣지 push 가 바뀐 것이 없다고 보고 회복분을 한 시간 전체 전송까지 보내지 않는다');
  } finally { undoRead?.(); console.warn = warn0; console.log = log0; endTimers(); }
});

test('㉝d JSON 모드에서 DB 로 옮기면 레코드 세대(osStoreGen)가 오른다 — 내보내기 전에 DB 에만 들어간 행(파일에 없음)이 맵에 다시 들어온다(화면 반증 11d R3)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const warn0 = console.warn; console.warn = () => {};
  try {
    fresh();
    osStore.getOsResults();
    osStore.upsertOs(gvm('vc-a', 'k1'), RHEL94);
    osStore._flushOsStore();                          // DB · 파일에 k1
    osStore.upsertOs(gvm('vc-a', 'k2'), ROCKY9);
    mock.timers.tick(2_000);                          // DB 저장만(내보내기 전) — 파일에는 k2 가 없다
    assert.ok(rowOf('vc-a:k2'), '시험 전제 — k2 는 DB 에 있다');
    loseDb();                                         // 다시 기동 — DB 를 못 열어 그 파일(k1 만)로 돈다
    assert.equal(osStore.getOsResults().find((r) => r.vmId === 'vc-a:k2'), undefined, '시험 전제 — JSON 모드 맵에는 k2 가 없다');
    const g0 = osStore.osStoreGen();
    restoreDb();                                      // DB 로 옮긴다 — 맵을 DB 행으로 다시 만든다
    assert.equal(osStore.getOsResults().find((r) => r.vmId === 'vc-a:k2')?.os, ROCKY9.os, '옮긴 뒤 맵에 k2');
    assert.notEqual(osStore.osStoreGen(), g0, '맵이 바뀌었는데 세대 그대로 — 엣지 push 가 바뀐 것이 없다고 본다');
  } finally { console.warn = warn0; endTimers(); }
});

test('㉞ JSON 모드에서 받은 엣지 결과가 OS 를 새로 정했으면 — DB 로 옮길 때 DB 의 앞선 OS 를 이긴다(OS 칸 표지를 그 받기가 정한다)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const warn0 = console.warn; console.warn = () => {};
  try {
    fresh();
    osStore.getOsResults();
    osStore.upsertOs(gvm('vc-a', 'x'), RHEL94);
    mock.timers.tick(2_000); mock.timers.tick(30_000);       // DB 행 · 파일 — RHEL(OS 표지 같음)
    loseDb();
    osStore.getOsResults();
    assert.equal(osStore.osStoreMode(), 'json', '시험 전제 — JSON 모드');
    const t = realNow() + 5_000;
    assert.equal(osStore.ingestEdgeGuest(gvm('vc-a', 'x'), { ...ROCKY9, error: '', at: t, okAt: t }), 'new');
    osStore._flushOsStore();
    restoreDb();
    assert.equal(rowOf('vc-a:x')?.os, ROCKY9.os, 'JSON 모드에서 받은 엣지 OS 가 DB 의 앞선 OS 에 졌다');
  } finally { console.warn = warn0; endTimers(); }
});

test('㉟ OS 칸 표지는 DB · JSON 에 남는다 — 시계가 뒤로 간 뒤 읽은 OS(성공 시각은 작다)가 다시 기동 · 실패 조회 · JSON 모드 · 옮기기를 거쳐도 앞선 OS 에 지지 않는다', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const warn0 = console.warn; console.warn = () => {};
  const crash = () => { osStore._resetOsStore(); _resetOsDb(); };
  try {
    // ⓐ DB 쪽 — 행의 OS 표지(ok_wt · ok_sq)를 쓰고 읽는다
    fresh(); clock.set(100_000);
    osStore.getOsResults();
    osStore.upsertOs(gvm('vc-a', 'x'), RHEL94);
    clock.adv(2_000); clock.adv(30_000);                      // DB 행 · 파일 — RHEL(+100초)
    crash(); clock.set(0);                                    // 시계 100초 역행 · 다시 기동
    osStore.getOsResults();
    osStore.upsertOs(gvm('vc-a', 'x'), ROCKY9);              // 성공 시각은 지금(작다) · 표지는 바닥 위
    clock.adv(2_000);
    crash(); osStore.getOsResults();                          // 다시 기동 — 행의 OS 표지를 읽는다
    osStore.upsertOs(gvm('vc-a', 'x'), null, 'timeout(시험)');   // 실패 — OS 는 그대로 · OS 표지도 그대로 써야 한다
    clock.adv(2_000);
    loseDb(); osStore.getOsResults();                         // JSON 모드 — 파일의 RHEL(+100초)
    osStore.upsertOs(gvm('vc-a', 'x'), null, 'timeout(시험)');
    osStore._flushOsStore();
    restoreDb();
    clock.reset();
    assert.equal(rowOf('vc-a:x')?.os, ROCKY9.os, 'DB 쪽: 나중에 읽은 OS 가 파일의 앞선 OS 에 졌다(행의 OS 표지를 잃었다)');
    // ⓑ JSON 쪽 — 파일의 OS 표지(owt · osq)를 읽고 쓴다
    fresh(); clock.set(100_000);
    osStore.getOsResults();
    osStore.upsertOs(gvm('vc-a', 'y'), RHEL94);
    clock.adv(2_000); clock.adv(30_000);                      // DB 행 — RHEL(+100초)
    clock.set(0);                                             // 시계 역행(같은 프로세스)
    osDb().db.exec(BOOM);
    osStore.upsertOs(gvm('vc-a', 'y'), ROCKY9);              // DB 저장 실패 → JSON 에만(OS 표지는 바닥 위 · 성공 시각은 작다)
    clock.adv(2_000);
    osDb().db.exec('DROP TRIGGER boom');
    loseDb(); osStore.getOsResults();                         // JSON 모드 — 그 파일의 ROCKY
    osStore.upsertOs(gvm('vc-a', 'y'), null, 'timeout(시험)');
    osStore._flushOsStore();
    restoreDb();
    clock.reset();
    assert.equal(rowOf('vc-a:y')?.os, ROCKY9.os, 'JSON 쪽: 파일에 남긴 나중 OS 가 DB 의 앞선 OS 에 졌다(파일의 OS 표지를 잃었다)');
  } finally { clock.reset(); console.warn = warn0; endTimers(); }
});

test('㊱ 옛 판 DB 의 행(표지 칸 없음 — 시도 시각만)이 지금보다 앞선 시각이어도 — JSON 모드에서 쓴 결과는 DB 로 옮길 때 지지 않는다(옛 행은 시도 시각이 바닥)', () => {
  const warn0 = console.warn; console.warn = () => {};
  try {
    fresh();
    const require = createRequire(import.meta.url);
    const { DatabaseSync } = require('node:sqlite');
    legacyDbFile(DatabaseSync);
    const T = realNow() + 100_000;                            // 옛 판이 시계가 앞선 채 쓴 행
    const db = new DatabaseSync(DB_FILE());
    db.prepare('INSERT INTO vm_os_guest (vm_id, vc, vkey, vm_name, os, os_id, os_version, family, at, ok_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run('vc-a:x', 'vc-a', 'vm:vc-a:x', 'x', RHEL94.os, 'rhel', '9.4', 'RHEL', T, T);
    db.close();
    loseDb();
    osStore.upsertOs(gvm('vc-a', 'x'), ROCKY9);
    assert.equal(osStore.osStoreMode(), 'json', '시험 전제 — JSON 모드');
    osStore._flushOsStore();
    restoreDb();
    assert.equal(rowOf('vc-a:x')?.os, ROCKY9.os, '옛 행의 앞선 시도 시각이 바닥이 되지 않아 나중 결과가 졌다');
  } finally { console.warn = warn0; endTimers(); }
});

test('㊲ mergeGuest(엣지 받기) — 성공 시각이 같으면 OS 칸도 나중에 쓴 쪽', () => {
  const T = 1_700_000_000_000;
  const a = { vmId: 'v', vmName: 'v', vcenterId: 'vc', host: '', cluster: '', esxiGuestOS: '', ...RHEL94, mismatch: false, error: '', at: T, okAt: T };
  const b = { ...a, ...ROCKY9 };
  assert.equal(osStore.mergeGuest(a, b, { wt: 5, sq: 1 }, { wt: 5, sq: 2 }).os, ROCKY9.os, '같은 성공 시각에서 나중에 쓴 OS 를 고르지 않았다');
  assert.equal(osStore.mergeGuest(a, b, { wt: 5, sq: 2 }, { wt: 5, sq: 1 }).os, RHEL94.os);
});

// ───────────── 반증 5회차(R6) — L1 · L2 · L3 · L5 · 미룬 채 옮기기 · 파일 식별 ─────────────
const ROCKY = (v) => ({ os: `Rocky Linux ${v} (Blue Onyx)`, osVersion: v, family: 'Rocky', osId: 'rocky', kernel: '5.14.0-427' });
const metaOf = (k) => osDb().db.prepare('SELECT v FROM os_meta WHERE k=?').get(k)?.v;
const crashNow = () => { osStore._resetOsStore(); _resetOsDb(); };

test('㊳ 시계가 하루 넘게 앞섰다가 정정된 뒤 · 미래 표지 레코드를 들여온 뒤에도 — DB 를 못 연 채 JSON 모드로 쓴 것(새 VM 포함)을 다음 기동이 거르지 않는다(반증 5회차 L1)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const warn0 = console.warn; console.warn = () => {};
  const DAY = 86_400_000;
  try {
    for (const [name, ahead, viaFile] of [['시계 +48시간', 2 * DAY, false], ['시계 +1년', 365 * DAY, false], ['미래 표지 레코드(+48시간) 들여옴', 2 * DAY, true]]) {
      fresh();
      if (viaFile) {   // 시계는 정상 — 시계가 앞선 다른 기계의 레코드 하나를 들여온다
        clock.set(0); osStore.getOsResults();
        osStore.upsertOs(gvm('vc-a', 'a'), ROCKY('9.3')); osStore.upsertOs(gvm('vc-a', 'b'), ROCKY('9.3')); osStore._flushOsStore();
        const j = JSON.parse(fs.readFileSync(JSON_FILE(), 'utf8')); const t = Date.now();
        j['vc-b:foreign'] = { ...j['vc-a:a'], vmId: 'vc-b:foreign', vcenterId: 'vc-b', at: t, okAt: t, wt: t + ahead, sq: 1, owt: t + ahead, osq: 1 };
        fs.writeFileSync(JSON_FILE(), JSON.stringify(j));
        crashNow(); osStore.getOsResults(); osStore._flushOsStore();
        assert.ok(osStore.getScanInfo('vc-b:foreign'), `${name}: 시험 전제 — 들여왔어야 한다`);
      } else {
        clock.set(ahead); osStore.getOsResults();
        osStore.upsertOs(gvm('vc-a', 'a'), ROCKY('9.3')); osStore.upsertOs(gvm('vc-a', 'b'), ROCKY('9.3')); osStore._flushOsStore();
      }
      crashNow(); clock.set(60_000);                          // 정정 뒤 정상 운영 — 다시 조회 · 내보내기
      osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'a'), ROCKY('9.4')); osStore.upsertOs(gvm('vc-a', 'b'), ROCKY('9.4')); osStore._flushOsStore();
      clock.set(120_000); loseDb(); osStore.getOsResults();   // 다시 기동 — DB 를 못 연다
      assert.equal(osStore.osStoreMode(), 'json', `${name}: 시험 전제 — JSON 모드`);
      osStore.upsertOs(gvm('vc-a', 'c'), ROCKY('9.5')); osStore.upsertOs(gvm('vc-a', 'a'), ROCKY('9.5')); osStore._flushOsStore();
      clock.set(180_000); rebootWithDb();
      assert.equal(osStore.getScanInfo('vc-a:c')?.osVersion, '9.5', `${name}: JSON 모드에서 새로 조회한 VM 을 다음 기동이 걸렀다`);
      assert.equal(osStore.getScanInfo('vc-a:a')?.osVersion, '9.5', `${name}: JSON 모드에서 다시 조회한 결과를 다음 기동이 걸렀다`);
    }
  } finally { clock.reset(); console.warn = warn0; endTimers(); }
});

test('㊴ 내보내기 표지는 디스크의 파일 그대로 — 맨 위 레코드(시계가 앞섰던 동안 쓴 VM)를 지운 뒤 시계가 정정돼도 JSON 모드로 쓴 것을 다음 기동이 거르지 않는다(반증 5회차 L1 — 늘기만 하는 표지)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const warn0 = console.warn; console.warn = () => {};
  try {
    fresh(); clock.set(0);
    osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'keep'), ROCKY('9.3')); osStore.upsertOs(gvm('vc-a', 'a'), ROCKY('9.3'));
    clock.adv(2_000); clock.adv(30_000); touchAsClock();
    clock.set(300_000); osStore.upsertOs(gvm('vc-a', 'z'), ROCKY('9.3'));   // 시계가 앞서 있던 동안 쓴 VM — 그 파일의 맨 위 표지
    clock.adv(2_000); clock.adv(30_000); touchAsClock();
    clock.set(10_000);                                                       // NTP 정정(같은 프로세스) — z 는 정리로 지운다
    osStore.pruneMissing({ vcenters: [{ id: 'vc-a', status: 'connected' }], vms: [gvm('vc-a', 'keep'), gvm('vc-a', 'a')] }, { registryIds: ['vc-a'] });
    clock.adv(2_000); clock.adv(30_000); touchAsClock();                     // 내보내기 — 파일에 z 가 없다
    assert.equal(JSON.parse(fs.readFileSync(JSON_FILE(), 'utf8'))['vc-a:z'], undefined, '시험 전제 — 내보낸 파일에 지운 VM 이 없어야 한다');
    clock.set(60_000); loseDb(); osStore.getOsResults();                     // 다시 기동 — DB 를 못 연다(파일의 표지 · 수정 시각만 안다)
    assert.equal(osStore.osStoreMode(), 'json', '시험 전제 — JSON 모드');
    osStore.upsertOs(gvm('vc-a', 'a'), ROCKY('9.5')); osStore.upsertOs(gvm('vc-a', 'n'), ROCKY('9.5')); osStore._flushOsStore();
    clock.set(120_000); rebootWithDb();
    assert.equal(osStore.getScanInfo('vc-a:a')?.osVersion, '9.5', 'JSON 모드에서 다시 조회한 결과를 다음 기동이 걸렀다(지운 VM 의 표지에 멈춘 내보내기 표지)');
    assert.ok(osStore.getScanInfo('vc-a:n'), 'JSON 모드에서 새로 조회한 VM 을 다음 기동이 걸렀다');
    assert.equal(osStore.getScanInfo('vc-a:z'), null, '지운 VM 이 되살아났다');
  } finally { clock.reset(); console.warn = warn0; endTimers(); }
});

test('㊵ 미룬 들여오기의 트랜잭션이 실패하면 — 내보내기가 아직 DB 에 없는 원본을 덮지 않고, 다음 저장이 표지를 그 파일까지 올려 다음 기동이 거르지도 않는다(반증 5회차 L2 · 7회차 S6 — 이제 계산한 병합을 얹고 미룸을 푼다)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const warn0 = console.warn; const log0 = console.log; console.warn = () => {}; console.log = () => {};
  const ren0 = fs.renameSync;
  let undoRead = null;
  const full = () => Object.assign(new Error('database or disk is full(시험)'), { errcode: 13 });
  try {
    for (const [failN, failExport] of [[1, false], [2, false], [3, false], [2, true]]) {
      const name = `가져오기 실패 ${failN}번${failExport ? ' · 그 뒤 내보내기 쓰기도 실패' : ''}`;
      fresh(); clock.set(0);
      osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'x'), ROCKY('9.3')); osStore._flushOsStore();
      clock.set(1_000); osDb().db.exec(BOOM);
      osStore.upsertOs(gvm('vc-a', 'x'), ROCKY('9.4')); osStore.upsertOs(gvm('vc-a', 'y'), ROCKY('9.5')); clock.adv(2_000);   // 저장 실패 → JSON 폴백
      osDb().db.exec('DROP TRIGGER boom');
      clock.set(5_000); crashNow();                                          // 비정상 종료
      undoRead = jsonReadFails(); osStore.getOsResults();                      // 기동 — 그 파일을 읽지 못한다(미룸)
      assert.equal(osStore.osStoreStatus().importPending, true, `${name}: 시험 전제 — 미뤄야 한다`);
      const x = osDb(); const up0 = x.st.guestUpsert; let left = 0;
      x.st.guestUpsert = { run: (...a) => { if (left > 0) { left -= 1; throw full(); } return up0.run(...a); } };
      osStore.upsertOs(gvm('vc-a', 'z'), ROCKY('9.1')); clock.adv(2_000);       // 미룬 동안의 저장(성공)
      undoRead(); undoRead = null; left = failN;                               // 파일은 읽히지만 큰 트랜잭션이 실패(디스크 가득)
      clock.adv(30_000);                                                       // 내보내기 → 미룬 들여오기(실패)
      // 정정(반증 7회차 S6): 예전에는 미룸을 풀지 않고 30초마다 통째로 다시 들여왔다 — 이제 그 병합을 메모리에 얹고(그 파일을 다 담았다) 저장이 늘린 간격으로 다시 쓴다
      assert.equal(osStore.osStoreStatus().importPending, false, `${name}: 들여오기 트랜잭션이 실패했는데 그 병합을 얹지 않았다(30초마다 통째로 다시 들여온다)`);
      assert.equal(osStore.getScanInfo('vc-a:x')?.osVersion, '9.4', `${name}: 얹은 병합을 보이지 않았다`);
      const j = JSON.parse(fs.readFileSync(JSON_FILE(), 'utf8'));
      assert.equal(j['vc-a:x']?.osVersion, '9.4', `${name}: 아직 들여오지 못한 원본을 내보내기가 덮었다`);
      left = 0;
      if (failExport) fs.renameSync = function (from, to) { if (String(to) === JSON_FILE()) throw Object.assign(new Error('ENOSPC(시험)'), { code: 'ENOSPC' }); return ren0.call(this, from, to); };
      osStore.upsertOs(gvm('vc-a', 'w'), ROCKY('9.2')); clock.adv(2_000); clock.adv(30_000); clock.adv(30_000);   // 공간이 풀린 뒤 다음 조회 · 저장 · 내보내기
      fs.renameSync = ren0;
      crashNow(); osStore.getOsResults();
      assert.equal(osStore.getScanInfo('vc-a:x')?.osVersion, '9.4', `${name}: 폴백으로 남긴 결과를 잃었다`);
      assert.ok(osStore.getScanInfo('vc-a:y'), `${name}: 폴백으로 남긴 새 VM 을 잃었다`);
      assert.ok(osStore.getScanInfo('vc-a:z') && osStore.getScanInfo('vc-a:w'), `${name}: 미룬 동안 · 그 뒤 저장한 것을 잃었다`);
    }
  } finally { fs.renameSync = ren0; undoRead?.(); clock.reset(); console.warn = warn0; console.log = log0; endTimers(); }
});

test('㊶ DB 로 옮긴 직후 들여오기는 방금 쓴 VM 을 다시 견주지 않는다 — 같은 파일의 그 레코드를 DB 에서 다시 읽지 않는다(반증 5회차 L3 — 3만 대 옮기기 구간)', () => {
  const warn0 = console.warn; const log0 = console.log; console.warn = () => {}; console.log = () => {};
  try {
    fresh();
    osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'old'), RHEL94); osStore._flushOsStore();
    loseDb(); osStore.getOsResults();
    for (let i = 0; i < 20; i += 1) osStore.upsertOs(gvm('vc-a', `n${i}`), ROCKY9);
    osStore._flushOsStore();                                                   // JSON 에 저장(DB 는 아직 못 연다)
    const real = DB_FILE();
    fs.rmSync(real, { recursive: true, force: true }); fs.renameSync(real + '.moved', real); fs.rmSync(real + '.blocker', { recursive: true, force: true });
    _resetOsDb();
    const x = osDb(); const of0 = x.st.guestOf; let calls = 0;
    x.st.guestOf = { get: (...a) => { calls += 1; return of0.get(...a); } };
    osStore._flushOsStore();                                                   // 옮기기(같은 연결)
    assert.equal(osStore.osStoreMode(), 'db');
    assert.equal(calls, 20, `옮긴 VM 을 들여오기가 다시 견줬다(DB 조회 ${calls}번 — 옮기기 20번이어야 한다)`);
    assert.equal(guestRows().length, 21);
  } finally { console.warn = warn0; console.log = log0; endTimers(); }
});

test('㊷ 미룬 표시는 그 파일 식별이 같을 때만 믿는다 — 그 사이 다른 프로세스가 JSON 모드로 다시 쓴 파일이면 그 나중 조회 · 다시 나타난 VM 이 이긴다(반증 5회차 L5 의 반대쪽)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const warn0 = console.warn; const log0 = console.log; console.warn = () => {}; console.log = () => {};
  let undoRead = null;
  try {
    fresh(); clock.set(0);
    osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'keep'), RHEL94); osStore.upsertOs(gvm('vc-a', 'k'), RHEL94); osStore.upsertOs(gvm('vc-a', 'g'), RHEL94);
    clock.adv(2_000); clock.adv(30_000); touchAsClock();
    clock.set(60_000); crashNow();
    undoRead = jsonReadFails(); osStore.getOsResults();                        // P1 — 그 파일을 읽지 못한 채 DB 모드
    assert.equal(osStore.osStoreStatus().importPending, true, '시험 전제 — 미뤄야 한다');
    osStore.upsertOs(gvm('vc-a', 'k'), ROCKY('9.3'));                         // 미룬 동안 다시 조회(표시)
    osStore.pruneMissing({ vcenters: [{ id: 'vc-a', status: 'connected' }], vms: [gvm('vc-a', 'keep'), gvm('vc-a', 'k')] }, { registryIds: ['vc-a'] });   // g 를 지운다(삭제 표지)
    clock.adv(2_000);
    assert.ok(metaOf('pend_file') && metaOf('pend_file') !== '?', '시험 전제 — 그 파일 식별을 남겨야 한다');
    undoRead(); undoRead = null;
    clock.set(120_000); loseDb(); osStore.getOsResults();                     // P2 — DB 를 못 연 채 JSON 모드(그 파일은 읽힌다 — P1 의 쓰기는 모른다)
    assert.equal(osStore.osStoreMode(), 'json', '시험 전제 — JSON 모드');
    osStore.upsertOs(gvm('vc-a', 'k'), ROCKY('9.6'));                         // 그 뒤 다시 조회
    osStore.upsertOs(gvm('vc-a', 'g'), ROCKY('9.6'));                         // 다시 나타난 VM
    osStore._flushOsStore(); touchAsClock();
    clock.set(180_000); rebootWithDb();                                       // P3 — 들여오기(파일 식별이 다르다 — 표지로 가른다)
    assert.equal(osStore.getScanInfo('vc-a:k')?.osVersion, '9.6', '그 뒤 JSON 모드에서 다시 조회한 결과가 그 전에 미룬 표시에 졌다');
    assert.equal(osStore.getScanInfo('vc-a:g')?.osVersion, '9.6', '그 뒤 JSON 모드에서 다시 조회한 VM 을 앞선 삭제 표지가 걸렀다');
    assert.equal(metaOf('pend_file') || '', '', '들여오기가 끝났는데 미룬 기록이 남았다');
    assert.equal(osDb().db.prepare('SELECT COUNT(*) AS n FROM vm_os_guest WHERE pa IS NOT NULL OR po IS NOT NULL').get().n, 0, '미룬 표시가 남았다');
  } finally { undoRead?.(); clock.reset(); console.warn = warn0; console.log = log0; endTimers(); }
});

test('㊸ JSON 모드에서 파일을 읽지 못한 채 쓴 것 — DB 가 돌아오면 그 파일을 덮지 않고 옮기며(예전: 그 파일이 읽힐 때까지 메모리에 갇힘), 그 파일이 나중에 읽혀도(같은 프로세스 · 다음 프로세스) 그 앞선 기록에 지지 않는다', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const warn0 = console.warn; const log0 = console.log; console.warn = () => {}; console.log = () => {};
  let undoRead = null;
  try {
    for (const nextProcess of [false, true]) {
      const name = nextProcess ? '다음 프로세스가 들여옴' : '같은 프로세스가 들여옴';
      fresh(); clock.set(0);
      osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'keep'), RHEL94); osStore.upsertOs(gvm('vc-a', 'k'), RHEL94); osStore.upsertOs(gvm('vc-a', 'g'), RHEL94);
      clock.adv(2_000); clock.adv(30_000);
      clock.set(100_000); osDb().db.exec(BOOM);                               // 시계가 앞서 있던 동안 — 폴백으로 JSON 에만(+100초)
      osStore.upsertOs(gvm('vc-a', 'k'), RHEL94, 'x'); osStore.upsertOs(gvm('vc-a', 'g'), RHEL94); clock.adv(2_000);
      osDb().db.exec('DROP TRIGGER boom');
      clock.set(-60_000); touchAsClock();                                     // NTP 정정 · 복사 · 복원(수정 시각이 레코드보다 앞섬)
      undoRead = jsonReadFails(); loseDb(); osStore.getOsResults();           // 다시 기동 — DB 도 못 열고 그 파일도 읽지 못한다
      assert.equal(osStore.osStoreMode(), 'json', `${name}: 시험 전제 — JSON 모드`);
      const ownAt = osStore.upsertOs(gvm('vc-a', 'k'), ROCKY9).at;
      clock.adv(2_000);
      restoreDb();                                                            // DB 가 돌아온다(그 파일은 아직 읽지 못한다)
      assert.equal(osStore.osStoreMode(), 'db', `${name}: 그 파일을 읽지 못한다고 DB 로 옮기지 못했다(쓴 것이 메모리에만 남는다)`);
      assert.equal(rowOf('vc-a:k')?.os, ROCKY9.os, `${name}: 옮긴 결과가 DB 에 없다`);
      assert.equal(osStore.osStoreStatus().importPending, true, `${name}: 시험 전제 — 옮긴 뒤에도 미뤄야 한다`);
      // JSON 모드에서는 그 파일을 못 읽어 목록이 비어 있다(지울 VM 을 모른다) — 옮긴 뒤(DB 의 목록) 정리한다
      osStore.pruneMissing({ vcenters: [{ id: 'vc-a', status: 'connected' }], vms: [gvm('vc-a', 'keep'), gvm('vc-a', 'k')] }, { registryIds: ['vc-a'] });
      clock.adv(2_000);
      assert.equal(rowOf('vc-a:g'), undefined, `${name}: 지운 VM 이 DB 에 남았다`);
      if (nextProcess) { crashNow(); undoRead(); undoRead = null; osStore.getOsResults(); }
      else { undoRead(); undoRead = null; osStore._flushOsStore(); }
      assert.equal(osStore.osStoreStatus().importPending, false, `${name}: 시험 전제 — 들여왔어야 한다`);
      assert.equal(rowOf('vc-a:k')?.os, ROCKY9.os, `${name}: 그 뒤 읽은 OS 가 다시 읽힌 파일의 앞선 기록에 졌다`);
      assert.equal(rowOf('vc-a:k')?.at, ownAt, `${name}: 시도 칸이 그 파일의 앞선 시도로 바뀌었다`);
      assert.equal(rowOf('vc-a:g'), undefined, `${name}: 지운 VM 이 다시 읽힌 파일에서 되살아났다`);
    }
  } finally { undoRead?.(); clock.reset(); console.warn = warn0; console.log = log0; endTimers(); }
});

test('㊹ 파일 식별이 달라 미룬 표시를 믿지 못해도 — 읽지 못한 파일의 수정 시각(+1초)이 바닥이라 그 뒤 쓴 것이 그 파일의 앞선 기록에 지지 않는다(시계가 뒤로 간 뒤 · JSON 모드 시작)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const warn0 = console.warn; const log0 = console.log; console.warn = () => {}; console.log = () => {};
  let undoRead = null;
  try {
    fresh(); clock.set(100_000);                                              // 시계가 앞서 있던 동안 쓴 파일(그 순간의 수정 시각)
    osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'k'), RHEL94); clock.adv(2_000); clock.adv(30_000); touchAsClock();
    clock.set(0);                                                             // NTP 정정 · 다시 기동 — DB 도 그 파일도 못 읽는다
    undoRead = jsonReadFails(); loseDb(); osStore.getOsResults();
    assert.equal(osStore.osStoreMode(), 'json', '시험 전제 — JSON 모드');
    osStore.upsertOs(gvm('vc-a', 'k'), ROCKY9);
    clock.adv(2_000); restoreDb();                                            // 옮김(미룬 표시)
    assert.equal(osStore.osStoreMode(), 'db', '시험 전제 — 옮겼어야 한다');
    crashNow(); undoRead(); undoRead = null;
    const t = (Date.now() + 5_000) / 1000; fs.utimesSync(JSON_FILE(), t, t);   // 그 파일을 누가 건드렸다(식별이 바뀐다 — 내용은 그대로)
    osStore.getOsResults();                                                   // 다음 프로세스 — 믿지 못한다(표지로)
    assert.equal(rowOf('vc-a:k')?.os, ROCKY9.os, '그 뒤 읽은 OS 가 읽지 못했던 파일의 앞선 기록에 졌다(수정 시각 바닥이 없다)');
  } finally { undoRead?.(); clock.reset(); console.warn = warn0; console.log = log0; endTimers(); }
});

test('㊺ 파일에만 있는(DB 저장 실패로 남긴) 더 나중 기록을 읽지 못한 채 쓰고 · 식별이 바뀌어 미룬 표시를 믿지 못해도 — 그 파일의 수정 시각(+1초) 바닥으로 그 뒤 쓴 것이 이긴다(JSON 모드 시작 · DB 모드 시작 · 변이 Q29 · Q32)', () => {
  // ㊹ 는 그 파일의 기록이 DB 행과 같아 옮기기의 다시 매기기(DB 행 위)만으로도 이겼다 — 파일의 기록이 DB 의 어느 행보다 나중이면 수정 시각 바닥만 지킨다.
  mock.timers.enable({ apis: ['setTimeout'] });
  const warn0 = console.warn; const log0 = console.log; console.warn = () => {}; console.log = () => {};
  let undoRead = null;
  try {
    for (const start0 of ['json', 'db']) for (const [sl, noSide] of SIDES) {
      const start = start0;
      fresh(); if (noSide) blockSide(); clock.set(100_000);
      osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'keep'), RHEL94); clock.adv(2_000); clock.adv(30_000);   // 내보내기 — 표지 = keep
      osDb().db.exec(BOOM);
      osStore.upsertOs(gvm('vc-a', 'k'), RHEL94); clock.adv(2_000);            // DB 저장 실패 → 파일에만(DB 의 어느 행보다 나중)
      touchAsClock();
      osDb().db.exec('DROP TRIGGER boom');
      crashNow();
      clock.set(0);                                                           // NTP 정정 · 다시 기동 — 그 파일을 읽지 못한다
      undoRead = jsonReadFails();
      if (start === 'json') {
        loseDb(); osStore.getOsResults();
        assert.equal(osStore.osStoreMode(), 'json', '시험 전제 — JSON 모드');
        osStore.upsertOs(gvm('vc-a', 'k'), ROCKY9);
        clock.adv(2_000); restoreDb();                                        // 옮김(미룬 표시 · 다시 매김은 DB 행 위까지)
        assert.equal(osStore.osStoreMode(), 'db', '시험 전제 — 옮겼어야 한다');
      } else {
        osStore.getOsResults();
        assert.equal(osStore.osStoreMode(), 'db', '시험 전제 — DB 모드(들여오기를 미룸)');
        osStore.upsertOs(gvm('vc-a', 'k'), ROCKY9);
        clock.adv(2_000);                                                     // 미룬 표시와 함께 저장
      }
      crashNow(); undoRead(); undoRead = null;
      const t = (Date.now() + 5_000) / 1000; fs.utimesSync(JSON_FILE(), t, t);   // 식별이 바뀐다(내용은 그대로) — 다음 프로세스는 표지로 가른다
      osStore.getOsResults();
      assert.equal(rowOf('vc-a:k')?.os, ROCKY9.os, `${start} 모드 시작 · ${sl}: 그 뒤 읽은 OS 가 읽지 못했던 파일의 더 나중 기록에 졌다(수정 시각 바닥이 없다)`);
    }
  } finally { undoRead?.(); clock.reset(); console.warn = warn0; console.log = log0; endTimers(); }
});

test('㊻ 옛 파일을 복원해 들여올 것이 없었어도 — 저장이 성공하면 내보내기 표지를 그 파일로 정한다: 내보내기 전에 중단 · 시계가 뒤로 간 채 JSON 모드로 쓴 것을 다음 기동이 거르지 않는다(변이 Q50)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const warn0 = console.warn; const log0 = console.log; console.warn = () => {}; console.log = () => {};
  try { for (const [sl, noSide] of SIDES) {
    fresh(); if (noSide) blockSide(); clock.set(100_000);
    osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'a'), RHEL94); clock.adv(2_000); clock.adv(30_000);   // 파일 F1 = { a }
    const f1 = fs.readFileSync(JSON_FILE()); const f1t = Date.now() / 1000;
    clock.adv(100_000);
    osStore.upsertOs(gvm('vc-a', 'b'), RHEL94); clock.adv(2_000); clock.adv(30_000);                        // 파일 F2 = { a, b } — 표지 = b
    crashNow();
    fs.writeFileSync(JSON_FILE(), f1); fs.utimesSync(JSON_FILE(), f1t, f1t);                                  // F1 을 복원(수정 시각 그대로 — cp -p)
    osStore.getOsResults();                                                                                    // 들여올 것 없음(a 는 표지 이하)
    assert.equal(osStore.osStoreMode(), 'db');
    osStore.upsertOs(gvm('vc-a', 'c'), RHEL94); clock.adv(2_000);                                              // 저장 성공 — 표지가 F1(디스크)로
    crashNow();                                                                                                // 내보내기 전
    clock.set(150_000);                                                                                        // 시계가 b 보다 앞으로 돌아갔다 · DB 를 못 연다
    loseDb(); osStore.getOsResults();
    assert.equal(osStore.osStoreMode(), 'json', '시험 전제 — JSON 모드');
    osStore.upsertOs(gvm('vc-a', 'd'), ROCKY9); clock.adv(2_000);                                              // 파일에만
    crashNow();                                                                                                // 옮기기 전에 중단 — d 는 파일에만
    { const real = DB_FILE(); fs.rmSync(real, { recursive: true, force: true }); fs.renameSync(real + '.moved', real); fs.rmSync(DB_FILE() + '.blocker', { recursive: true, force: true }); _resetOsDb(); }
    clock.reset();
    osStore.getOsResults();
    assert.equal(rowOf('vc-a:d')?.os, ROCKY9.os, `${sl}: 디스크에 없는 파일(F2)의 표지가 남아 JSON 모드로 쓴 결과를 이미 있음으로 걸렀다`);
    clock.reset();
  } } finally { clock.reset(); console.warn = warn0; console.log = log0; endTimers(); }
});

/*
 * ㊼~㊿ — R6 변이(P · 미룬 표시) 생존으로 더한 시험. 앞 시험들은 '믿음' 과 '표지 비교' 가 같은 답을 내는 경우만 봐 둘을 가르지 못했다 —
 *   여기서는 파일 쪽 기록이 더 나중 표지(시계가 앞서 있던 동안 폴백으로 남긴 기록 · 다른 기록자)라 둘이 다른 답을 낸다.
 */
/** 파일에만 DB 행보다 나중 기록을 남기고(+100초 · 폴백) 시계가 뒤로 간 뒤 그 파일을 복사 · 복원한 상태(수정 시각 -60초 — 레코드보다 앞섬)로 다시 기동 직전까지. */
function aheadBase({ k1 = RHEL94, gone = false } = {}) {
  fresh(); clock.set(0);
  osStore.getOsResults();
  osStore.upsertOs(gvm('vc-a', 'keep'), RHEL94); osStore.upsertOs(gvm('vc-a', 'k1'), RHEL94); osStore.upsertOs(gvm('vc-a', 'gone'), RHEL94);
  clock.adv(2_000); clock.adv(30_000);
  clock.set(100_000); osDb().db.exec(BOOM);
  osStore.upsertOs(gvm('vc-a', 'k1'), k1);
  if (gone) osStore.upsertOs(gvm('vc-a', 'gone'), RHEL94);
  clock.adv(2_000);
  osDb().db.exec('DROP TRIGGER boom');
  crashNow();
  clock.set(-60_000); touchAsClock();
}
const flaggedRows = () => osDb().db.prepare('SELECT COUNT(*) AS n FROM vm_os_guest WHERE pa IS NOT NULL OR po IS NOT NULL').get().n;

test('㊼ 미룬 동안 무엇을 표시하나 — 엣지에서 받은 결과도 이 프로세스의 쓰기(표시 · 이긴다) · 실패가 남긴 OS 는 이 쓰기가 정한 것이 아니다(표시하지 않아 파일의 더 나중 OS 가 이긴다)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const warn0 = console.warn; const log0 = console.log; console.warn = () => {}; console.log = () => {};
  let undoRead = null;
  try {
    // 엣지 받기(변이 P32)
    aheadBase();
    undoRead = jsonReadFails(); osStore.getOsResults();
    assert.equal(osStore.osStoreStatus().importPending, true, '시험 전제 — 미뤄야 한다');
    const te = Date.now() + 200_000;                                          // 엣지의 관측 시각(그 엣지의 시계 — DB 행보다 나중)
    assert.equal(osStore.ingestEdgeGuest(gvm('vc-a', 'k1'), { os: ROCKY95.os, osId: 'rocky', osVersion: '9.5', kernel: '', error: '', at: te, okAt: te }), 'new', '시험 전제 — 받아야 한다');
    clock.adv(2_000);
    undoRead(); undoRead = null; osStore._flushOsStore();
    assert.equal(osStore.osStoreStatus().importPending, false, '시험 전제 — 들여왔어야 한다');
    assert.equal(rowOf('vc-a:k1')?.os, ROCKY95.os, '미룬 동안 엣지에서 받은 결과가 다시 읽힌 파일의 앞선 기록에 졌다(표시하지 않았다)');
    // 실패가 남긴 OS(변이 P31) — 시도 칸(오류)은 이 쓰기 · OS 칸은 그 파일의 더 나중 성공
    aheadBase({ k1: ROCKY('9.6') });
    undoRead = jsonReadFails(); osStore.getOsResults();
    osStore.upsertOs(gvm('vc-a', 'k1'), null, 'ssh 실패(시험)');               // 실패 — DB 행의 OS(RHEL 9.4)를 남긴다
    clock.adv(2_000);
    undoRead(); undoRead = null; osStore._flushOsStore();
    assert.equal(rowOf('vc-a:k1')?.error, 'ssh 실패(시험)', '미룬 동안의 실패(시도 칸)가 파일의 앞선 시도에 졌다');
    assert.equal(rowOf('vc-a:k1')?.os, ROCKY('9.6').os, '실패가 남긴 옛 OS 를 이 쓰기의 것으로 표시해 파일의 더 나중 성공을 덮었다');
    // OS 없는 실패(직전 OS 도 없음 — 엣지가 성공 시각만 보낸 뒤)는 OS 칸 표시를 지운다(변이 P30 — 남기면 빈 OS 가 파일의 더 나중 성공을 지운다)
    fresh(); clock.set(0);
    osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'keep'), RHEL94); osStore.upsertOs(gvm('vc-a', 'n'), null, '처음부터 실패(시험)');
    clock.adv(2_000); clock.adv(30_000);
    clock.set(100_000); osDb().db.exec(BOOM);
    osStore.upsertOs(gvm('vc-a', 'n'), ROCKY('9.6')); clock.adv(2_000);       // 파일에만 — 그 VM 의 첫 성공
    osDb().db.exec('DROP TRIGGER boom'); crashNow();
    clock.set(-60_000); touchAsClock();
    undoRead = jsonReadFails(); osStore.getOsResults();
    const tn = Date.now() + 200_000;
    osStore.ingestEdgeGuest(gvm('vc-a', 'n'), { os: '', osId: '', osVersion: '', kernel: '', error: '', at: tn, okAt: tn });   // 성공 시각만(OS 빈 칸)
    osStore.upsertOs(gvm('vc-a', 'n'), null, 'ssh 실패(시험)');               // 그 뒤 실패 — 남길 OS 가 없다
    clock.adv(2_000);
    undoRead(); undoRead = null; osStore._flushOsStore();
    assert.equal(rowOf('vc-a:n')?.os, ROCKY('9.6').os, 'OS 없는 실패의 OS 칸 표시를 남겨 빈 OS 가 파일의 더 나중 성공을 지웠다');
  } finally { undoRead?.(); clock.reset(); console.warn = warn0; console.log = log0; endTimers(); }
});

test('㊽ 같은 프로세스는 자기 미룸을 믿는다 — 미룬 동안 그 파일이 바뀌어도(복원 · 다시 미룸) · JSON 모드에서 미룬 채 옮긴 뒤 더 쓰지 않아도 · 경로가 잠시 폴더여도(삭제 표지 유지) · 끝나면 표시를 메모리에서도 비운다', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const warn0 = console.warn; const log0 = console.log; console.warn = () => {}; console.log = () => {};
  let undoRead = null;
  const tmp = `${JSON_FILE()}.copy`;
  try {
    // 미룬 동안 그 파일을 다시 복원(식별이 바뀐다) · 아직 읽지 못한 채 한 번 더 시도(변이 P7 · P12) · 끝난 뒤 쓴 행에 표시가 남지 않는다(P15)
    aheadBase();
    undoRead = jsonReadFails(); osStore.getOsResults();
    osStore.upsertOs(gvm('vc-a', 'k1'), ROCKY9); clock.adv(2_000);
    fs.copyFileSync(JSON_FILE(), tmp); fs.rmSync(JSON_FILE()); fs.copyFileSync(tmp, JSON_FILE());
    { const t = (Date.now() + 10_000) / 1000; fs.utimesSync(JSON_FILE(), t, t); }   // 수정 시각이 다르다(inode 를 되돌려 써도 식별이 바뀐다)
    osStore._flushOsStore();                                                   // 아직 읽지 못한다 — 다시 미룸(시작의 식별을 그대로)
    assert.equal(osStore.osStoreStatus().importPending, true, '시험 전제 — 아직 미뤄야 한다');
    undoRead(); undoRead = null; osStore._flushOsStore();
    assert.equal(osStore.osStoreStatus().importPending, false, '시험 전제 — 들여왔어야 한다');
    assert.equal(rowOf('vc-a:k1')?.os, ROCKY9.os, '미룬 동안 그 파일이 바뀌자 자기 미룸을 믿지 않아 그 뒤 읽은 OS 가 졌다');
    osStore.upsertOs(gvm('vc-a', 'k1'), ROCKY95); clock.adv(2_000);
    assert.equal(flaggedRows(), 0, '미룸이 끝난 뒤 쓴 행에 미룬 표시가 남았다(메모리 표시를 비우지 않았다)');
    // JSON 모드에서 미룬 채 옮기고 더 쓰지 않음(변이 P10 — 그 파일 식별은 옮기는 트랜잭션이 적는다)
    aheadBase();
    undoRead = jsonReadFails(); loseDb(); osStore.getOsResults();
    assert.equal(osStore.osStoreMode(), 'json', '시험 전제 — JSON 모드');
    osStore.upsertOs(gvm('vc-a', 'k1'), ROCKY9);
    clock.adv(2_000); restoreDb();
    assert.ok(metaOf('pend_file') && metaOf('pend_file') !== '?', '옮기면서 그 파일 식별을 적지 않았다');
    undoRead(); undoRead = null; osStore._flushOsStore();
    assert.equal(rowOf('vc-a:k1')?.os, ROCKY9.os, 'JSON 모드에서 미룬 채 쓴 결과가 옮긴 뒤 다시 읽힌 파일의 앞선 기록에 졌다');
    // 그 경로가 잠시 폴더(파일 아님) — 미룸을 끝내지 않는다: 삭제 표지를 지우면 파일이 돌아온 뒤 비정상 종료 · 다시 기동에서 지운 VM 이 되살아난다(변이 P19)
    aheadBase({ gone: true });
    undoRead = jsonReadFails(); osStore.getOsResults();
    osStore.pruneMissing({ vcenters: [{ id: 'vc-a', status: 'connected' }], vms: [gvm('vc-a', 'keep'), gvm('vc-a', 'k1')] }, { registryIds: ['vc-a'] });
    clock.adv(2_000);
    undoRead(); undoRead = null;
    fs.renameSync(JSON_FILE(), tmp); fs.mkdirSync(JSON_FILE());
    osStore._flushOsStore();
    assert.equal(osStore.osStoreStatus().importPending, true, '파일이 아닌 경로를 보고 미룸을 끝냈다');
    fs.rmdirSync(JSON_FILE()); fs.renameSync(tmp, JSON_FILE());
    crashNow(); osStore.getOsResults();
    assert.equal(rowOf('vc-a:gone'), undefined, '경로가 잠시 폴더였던 뒤 읽지 못한 동안 지운 VM 이 되살아났다');
    // 옮기는 순간에야 파일을 못 읽게 됨 — 옮기기는 미룸이 아니라 식별을 적지 않는다(변이 P37: '?' 를 남기면 그 뒤 시작한 미룸이 자기 식별을 적지 못해 믿음이 꺼진다.
    //   이 경로의 결과는 같은 프로세스의 바닥(JSON 모드에서 쓴 표지 위)이 지켜 손실로 이어지지는 않았다 — 식별 칸을 직접 본다)
    fresh(); clock.set(0);
    osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'keep'), RHEL94); osStore.upsertOs(gvm('vc-a', 'k1'), RHEL94);
    clock.adv(2_000); clock.adv(30_000);
    clock.set(100_000); loseDb(); osStore.getOsResults();                     // 시계가 앞서 있던 동안 JSON 모드로 쓴다(파일 레코드 +100초)
    assert.equal(osStore.osStoreMode(), 'json', '시험 전제 — JSON 모드');
    osStore.upsertOs(gvm('vc-a', 'k1'), RHEL94, 'x'); osStore.upsertOs(gvm('vc-a', 'k1'), RHEL94);
    clock.set(-60_000);                                                        // NTP 정정
    undoRead = jsonReadFails();
    clock.adv(2_000); restoreDb();                                             // 옮긴다 — 옮긴 뒤 들여오기가 그 파일을 못 읽어 미룬다
    assert.equal(osStore.osStoreStatus().importPending, true, '시험 전제 — 옮긴 뒤 미뤄야 한다');
    assert.equal(metaOf('pend_file') || '', '', '미룸이 아닌 옮기기가 그 파일 식별을 적었다');
    osStore.upsertOs(gvm('vc-a', 'k1'), ROCKY9); clock.adv(2_000);            // 미룬 동안 다시 조회
    undoRead(); undoRead = null; osStore._flushOsStore();
    assert.equal(rowOf('vc-a:k1')?.os, ROCKY9.os, '옮긴 뒤 미룬 동안 쓴 결과를 믿지 못해 그 파일의 앞선 기록에 졌다');
  } finally { undoRead?.(); try { fs.rmSync(tmp, { force: true }); } catch { /* */ } clock.reset(); console.warn = warn0; console.log = log0; endTimers(); }
});

test('㊾ 다른 프로세스의 미룸은 처음 적은 식별로만 믿는다 — 그 사이 JSON 모드로 다시 쓴 파일을 다음 미룸이 덮어 적지 않는다 · 모르는 식별(상태를 읽지 못함)은 믿지 않는다', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const warn0 = console.warn; const log0 = console.log; console.warn = () => {}; console.log = () => {};
  let undoRead = null; const st0 = fs.statSync;
  const statFails = () => { fs.statSync = function (f, ...a) { if (String(f) === JSON_FILE()) throw Object.assign(new Error('EIO(시험)'), { code: 'EIO' }); return st0.call(this, f, ...a); }; };
  const withDb = () => { const real = DB_FILE(); fs.rmSync(real, { recursive: true, force: true }); fs.renameSync(real + '.moved', real); fs.rmSync(DB_FILE() + '.blocker', { recursive: true, force: true }); _resetOsDb(); };
  try {
    for (const unknown of [false, true]) {
      const name = unknown ? '모르는 식별(변이 P6)' : '덮어 적기(변이 P11)';
      fresh(); clock.set(0);
      osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'keep'), RHEL94); osStore.upsertOs(gvm('vc-a', 'k'), RHEL94);
      clock.adv(2_000); clock.adv(30_000); touchAsClock();
      clock.set(60_000); crashNow();
      if (unknown) statFails(); else undoRead = jsonReadFails();
      osStore.getOsResults();                                                   // P1 — 미룬 채 DB 모드
      assert.equal(osStore.osStoreStatus().importPending, true, `${name}: 시험 전제 — 미뤄야 한다`);
      osStore.upsertOs(gvm('vc-a', 'k'), ROCKY('9.3')); clock.adv(2_000);
      assert.equal(metaOf('pend_file'), unknown ? '?' : metaOf('pend_file'), `${name}: 시험 전제`);
      fs.statSync = st0; undoRead?.(); undoRead = null;
      clock.set(120_000); loseDb(); osStore.getOsResults();                     // P2 — JSON 모드(P1 의 쓰기를 모른다) · 그 뒤 다시 조회
      assert.equal(osStore.osStoreMode(), 'json', `${name}: 시험 전제 — JSON 모드`);
      osStore.upsertOs(gvm('vc-a', 'k'), ROCKY('9.6')); osStore._flushOsStore(); touchAsClock();
      clock.set(180_000); osStore._resetOsStore(); withDb();
      if (unknown) statFails(); else undoRead = jsonReadFails();
      osStore.getOsResults();                                                   // P3 — 다시 미룬 채 DB 모드(이번 식별은 P2 의 파일 · 또는 다시 모름)
      assert.equal(osStore.osStoreStatus().importPending, true, `${name}: 시험 전제 — 다시 미뤄야 한다`);
      osStore.upsertOs(gvm('vc-a', 'w'), RHEL94); clock.adv(2_000);            // 다른 VM 을 미룬 채 쓴다(그 파일 식별을 적는 트랜잭션)
      fs.statSync = st0; undoRead?.(); undoRead = null;
      osStore._flushOsStore();                                                  // 다시 읽힌다 — 같은 프로세스의 미룬 들여오기
      assert.equal(osStore.osStoreStatus().importPending, false, `${name}: 시험 전제 — 들여왔어야 한다`);
      assert.equal(osStore.getScanInfo('vc-a:k')?.osVersion, '9.6', `${name}: 그 뒤 JSON 모드에서 다시 조회한 결과가 그 전 프로세스의 미룬 표시에 졌다`);
      assert.equal(osStore.getScanInfo('vc-a:w')?.os, RHEL94.os, `${name}: 미룬 채 쓴 다른 VM 을 잃었다`);
    }
  } finally { fs.statSync = st0; undoRead?.(); clock.reset(); console.warn = warn0; console.log = log0; endTimers(); }
});

test('㊿ 파일 식별은 크기 · 수정 시각(ns) — 다른 기록자가 같은 inode 에 고쳐 쓴 파일(수정 시각만 · 크기만 다름)의 미룬 표시는 믿지 않는다(변이 P33 · P34)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const warn0 = console.warn; const log0 = console.log; console.warn = () => {}; console.log = () => {};
  let undoRead = null;
  try {
    for (const diff of ['mtime', 'size']) {
      fresh(); clock.set(0);
      osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'keep'), RHEL94); osStore.upsertOs(gvm('vc-a', 'k'), RHEL94);
      clock.adv(2_000); clock.adv(30_000);
      const PAD = 400;
      fs.writeFileSync(JSON_FILE(), Buffer.concat([fs.readFileSync(JSON_FILE()), Buffer.alloc(PAD, 0x20)]));   // 제자리(같은 inode) · 뒤 공백
      const size0 = fs.statSync(JSON_FILE()).size;
      const T = Math.floor(Date.now() / 1000) - 10; fs.utimesSync(JSON_FILE(), T, T);                         // 정수 초 — 다시 맞출 수 있게
      clock.set(60_000); crashNow();
      undoRead = jsonReadFails(); osStore.getOsResults();                     // P1 — 미룬 채 쓴다
      osStore.upsertOs(gvm('vc-a', 'k'), ROCKY('9.3')); clock.adv(2_000);
      undoRead(); undoRead = null; crashNow();
      const ino0 = fs.statSync(JSON_FILE()).ino;
      const j = JSON.parse(fs.readFileSync(JSON_FILE(), 'utf8'));               // 다른 기록자가 제자리에 고쳐 쓴다(더 나중 조회)
      const tw = Date.now() + 150_000;
      j['vc-a:k'] = { ...j['vc-a:k'], os: ROCKY('9.6').os, osId: 'rocky', osVersion: '9.6', family: 'Rocky', at: tw, okAt: tw, wt: tw, sq: 1, owt: tw, osq: 1 };
      let out = Buffer.from(JSON.stringify(j), 'utf8');
      if (diff === 'mtime') { assert.ok(out.length <= size0, '시험 전제 — 같은 크기로 맞출 수 있어야 한다'); out = Buffer.concat([out, Buffer.alloc(size0 - out.length, 0x20)]); }
      fs.writeFileSync(JSON_FILE(), out);
      if (diff === 'mtime') fs.utimesSync(JSON_FILE(), T + 5, T + 5); else fs.utimesSync(JSON_FILE(), T, T);
      const s1 = fs.statSync(JSON_FILE());
      assert.equal(s1.ino, ino0, `${diff}: 시험 전제 — 같은 inode`);
      assert.equal(s1.size === size0, diff === 'mtime', `${diff}: 시험 전제 — 크기`);
      clock.set(180_000); osStore.getOsResults();                              // P2 — 들여오기
      assert.equal(osStore.getScanInfo('vc-a:k')?.osVersion, '9.6', `${diff} 만 다른 파일: 앞 프로세스의 미룬 표시를 믿어 다른 기록자의 더 나중 조회가 졌다`);
    }
  } finally { undoRead?.(); clock.reset(); console.warn = warn0; console.log = log0; endTimers(); }
});

/*
 * 51~58 — R7(반증 6회차 N1 · N2 · N3-a · N3-c · N3-d · 파일 식별 · OS 칸 표지 바닥). 6회차 재현(r25 · r26 · r27 · r30 · r32)을 옮긴 것과 그 고침이 가르는 경계.
 */
const FUT = () => Date.now() + 10 * 365 * 86_400_000;   // 손상 · 손으로 고친 값(시도 칸 표지보다 앞선 OS 칸 표지 — 우리 쓰기는 늘 OS 칸 ≤ 시도 칸)
const quietOn = () => { const w = console.warn; const l = console.log; console.warn = () => {}; console.log = () => {}; return () => { console.warn = w; console.log = l; }; };

test('51 표지 한도(STAMP_LIM)에 붙은 레코드(손상 · 손으로 고친 파일)가 있어도 — 다음 프로세스가 쓴 것이 이긴다: 한도에서는 순번을 그 근거 위로 올린다(반증 6회차 N1)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const unq = quietOn();
  const LIM = 8.64e15;
  try {
    for (const mode of ['next', 'switch', 'fallback']) {
      fresh(); clock.set(0);
      osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'a'), ROCKY('9.3'));
      clock.adv(2_000); clock.adv(30_000);
      const j = JSON.parse(fs.readFileSync(JSON_FILE(), 'utf8'));
      const t = Date.now();
      j['vc-b:p'] = { ...j['vc-a:a'], vmId: 'vc-b:p', vmName: 'p', vcenterId: 'vc-b', at: t, okAt: t, wt: LIM, sq: 0, owt: LIM, osq: 0 };
      fs.writeFileSync(JSON_FILE(), JSON.stringify(j));
      clock.adv(60_000); crashNow(); osStore.getOsResults();                 // P2 — 들여온 뒤 쓴다(표지가 한도에 붙고 순번이 는다)
      for (let i = 0; i < 30; i += 1) osStore.upsertOs(gvm('vc-a', `v${i}`), ROCKY('9.3'));
      osStore.upsertOs(gvm('vc-a', 'a'), ROCKY('9.4'));
      clock.adv(2_000); clock.adv(30_000);
      assert.equal(Number(rowOf('vc-a:a')?.wt), LIM, `${mode}: 시험 전제 — 표지가 한도에 붙어야 한다`);
      assert.ok(Number(rowOf('vc-a:a')?.sq) > 10, `${mode}: 시험 전제 — 한도에서 순번이 늘어야 한다`);
      clock.adv(60_000);                                                      // P3 — 새 프로세스(순번이 1 부터)
      if (mode === 'fallback') { crashNow(); osStore.getOsResults(); osDb().db.exec(BOOM); } else { loseDb(); osStore.getOsResults(); }
      osStore.upsertOs(gvm('vc-a', 'a'), ROCKY('9.5')); osStore.upsertOs(gvm('vc-a', 'c'), ROCKY('9.5'));
      clock.adv(2_000);
      if (mode === 'fallback') { osDb().db.exec('DROP TRIGGER boom'); crashNow(); osStore.getOsResults(); } else { clock.adv(60_000); if (mode === 'switch') restoreDb(); else rebootWithDb(); }
      assert.equal(rowOf('vc-a:a')?.os_version, '9.5', `${mode}: 한도 표지 뒤에 쓴 결과가 앞 프로세스의 같은 한도 표지에 졌다(순번이 1 부터)`);
      assert.equal(rowOf('vc-a:c')?.os_version, '9.5', `${mode}: 그 뒤 처음 쓴 VM 을 걸렀다`);
    }
  } finally { clock.reset(); unq(); endTimers(); }
});

test('52 맨 위 표지 VM 을 지워 내보내기 표지가 내려간 뒤 — 그 전에 떠 둔 JSON 사본을 되돌려도(cp · cp -p) 지운 VM 이 되살아나지 않는다(삭제 표지는 늘 남는다 · 반증 6회차 N2)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const unq = quietOn();
  try {
    for (const restore of ['cp', 'cp -p']) {
      fresh(); clock.set(0);
      osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'keep'), ROCKY('9.3'));
      clock.adv(5_000); osStore.upsertOs(gvm('vc-a', 'z'), ROCKY('9.3'));     // 마지막으로 쓴 VM — 파일의 맨 위 표지
      clock.adv(2_000); clock.adv(30_000);
      const bak = JSON_FILE() + '.bak'; fs.copyFileSync(JSON_FILE(), bak); const st0 = fs.statSync(JSON_FILE());
      const m1 = Number(metaOf('json_imported_at'));
      clock.adv(3_600_000); PRUNE_KEEP(); clock.adv(2_000); clock.adv(30_000);   // 한 시간 뒤 z 가 vCenter 에서 사라짐 — 정리 · 내보내기
      assert.ok(Number(metaOf('json_imported_at')) < m1, `${restore}: 시험 전제 — 내보내기 표지가 내려가야 한다(맨 위 VM 을 지움 · setMark)`);
      clock.adv(86_400_000);                                                  // 하루 뒤 백업 사본으로 되돌림
      fs.copyFileSync(bak, JSON_FILE());
      if (restore === 'cp -p') fs.utimesSync(JSON_FILE(), st0.atime, st0.mtime); else touchAsClock();
      crashNow(); osStore.getOsResults();
      assert.equal(rowOf('vc-a:z'), undefined, `${restore}: 지운 VM 이 되돌린 사본에서 되살아났다`);
      assert.equal(osStore.getScanInfo('vc-a:z'), null);
      assert.ok(rowOf('vc-a:keep'));
      fs.rmSync(bak, { force: true });
    }
  } finally { clock.reset(); unq(); endTimers(); }
});

test('53 평소 삭제 표지는 보관 기간(400일)이 지나면 지우는 저장이 함께 지운다 — 미룬 동안의 것 · 기간 안의 것은 남긴다(표가 끝없이 자라지 않게 · R7)', () => {
  fresh();
  const unq = quietOn();
  try {
    osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'keep'), RHEL94); osStore.upsertOs(gvm('vc-a', 'x'), RHEL94); osStore._flushOsStore();
    const D = 86_400_000; const now = Date.now();
    const ins = osDb().db.prepare('INSERT INTO vm_os_guest_gone (vm_id, wt, sq, pd) VALUES (?, ?, ?, ?)');
    ins.run('vc-a:old', now - 401 * D, 1, null); ins.run('vc-a:recent', now - 399 * D, 1, null); ins.run('vc-a:oldpend', now - 401 * D, 1, 1);
    const ids = () => osDb().db.prepare('SELECT vm_id FROM vm_os_guest_gone ORDER BY vm_id').all().map((r) => r.vm_id);
    osStore.upsertOs(gvm('vc-a', 'keep'), RHEL94); osStore._flushOsStore();   // 지우지 않는 저장 — 그대로(저장마다 훑지 않는다)
    assert.deepEqual(ids(), ['vc-a:old', 'vc-a:oldpend', 'vc-a:recent']);
    PRUNE_KEEP(); osStore._flushOsStore();                                    // x 를 지우는 저장
    assert.deepEqual(ids(), ['vc-a:oldpend', 'vc-a:recent', 'vc-a:x'], '보관 기간이 지난 평소 삭제 표지만 지워야 한다');
  } finally { unq(); endTimers(); }
});

test('54 미룸이 상태(stat)부터 못 읽고 시작해도(식별 \'?\') — 같은 프로세스는 자기 미룸을 믿고, 그 뒤 상태가 읽히면 그 식별로 고쳐 적어 다음 프로세스도 믿는다(반증 6회차 N3-a)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const unq = quietOn();
  const st0 = fs.statSync;
  const statFails = () => { fs.statSync = function (f, ...a) { if (String(f) === JSON_FILE()) throw Object.assign(new Error('EACCES(시험)'), { code: 'EACCES' }); return st0.call(this, f, ...a); }; };
  let undoRead = null;
  try {
    for (const next of [false, true]) {
      aheadBase({ gone: true });                                             // 파일에만 더 나중 기록(k1 · gone) — 미룬 표시를 믿지 않으면 그것이 이긴다
      statFails(); undoRead = jsonReadFails(); osStore.getOsResults();
      assert.equal(osStore.osStoreStatus().importPending, true, '시험 전제 — 미룸');
      osStore.upsertOs(gvm('vc-a', 'k1'), ROCKY('9.4')); clock.adv(2_000);
      osStore.pruneMissing({ vcenters: [{ id: 'vc-a', status: 'connected' }], vms: [gvm('vc-a', 'keep'), gvm('vc-a', 'k1')] }, { registryIds: ['vc-a'] }); clock.adv(2_000);
      assert.equal(metaOf('pend_file'), '?', '시험 전제 — 상태를 못 읽은 채 적었다');
      if (next) {
        fs.statSync = st0;                                                   // 상태는 읽힌다(읽기는 여전히 실패)
        osStore.upsertOs(gvm('vc-a', 'w'), ROCKY('9.4')); clock.adv(2_000);  // 쓰는 트랜잭션이 알게 된 식별로 고쳐 적는다
        assert.notEqual(metaOf('pend_file'), '?', '상태가 읽힌 뒤에도 \'?\' 그대로 — 다음 프로세스가 믿지 못한다');
        undoRead(); undoRead = null; crashNow(); osStore.getOsResults();      // 다음 프로세스 — 같은 파일
      } else { fs.statSync = st0; undoRead(); undoRead = null; osStore._flushOsStore(); }
      const k1 = rowOf('vc-a:k1');
      assert.equal(k1?.os, ROCKY('9.4').os, `${next ? '다음' : '같은'} 프로세스: '?' 로 시작한 미룸의 쓰기가 그 파일의 앞선 기록에 졌다`);
      assert.equal(rowOf('vc-a:gone'), undefined, `${next ? '다음' : '같은'} 프로세스: 미룬 동안 지운 VM 이 되살아났다`);
      assert.equal(osStore.osStoreStatus().importPending, false);
    }
  } finally { fs.statSync = st0; undoRead?.(); clock.reset(); unq(); endTimers(); }
});

test('55 기동 들여오기의 트랜잭션이 실패해도(디스크 가득) — JSON 모드로 떨어지지 않고 DB 로 돌며 계산한 병합을 얹는다(저장이 다시 쓴다): 그 파일의 옛 값 · 지운 VM 을 보이지 않고, 그 사이 쓴 것과 앞 미룸의 결과를 잃지 않는다(반증 6회차 N3-c)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const unq = quietOn();
  let undoRead = null;
  try {
    aheadBase({ gone: true });
    fs.rmSync(`${JSON_FILE()}.floor`, { recursive: true, force: true });    // 옆 파일이 없을 때(옛 판이 쓴 폴백 파일 — 있으면 P1 이 그 바닥 위로 써 들여올 행이 없다 · 반증 11회차 V1)
    undoRead = jsonReadFails(); osStore.getOsResults();                      // P1 — 미룸
    osStore.upsertOs(gvm('vc-a', 'k1'), ROCKY('9.4')); clock.adv(2_000);
    osStore.pruneMissing({ vcenters: [{ id: 'vc-a', status: 'connected' }], vms: [gvm('vc-a', 'keep'), gvm('vc-a', 'k1')] }, { registryIds: ['vc-a'] }); clock.adv(2_000);
    crashNow(); undoRead(); undoRead = null;
    const x = osDb(); const up0 = x.st.guestUpsert; let left = 1;            // P2 — 기동 들여오기의 첫 행 쓰기가 실패
    x.st.guestUpsert = { run: (...a) => { if (left > 0) { left -= 1; throw Object.assign(new Error('database or disk is full(시험)'), { errcode: 13 }); } return up0.run(...a); } };
    osStore.getOsResults();
    assert.equal(left, 0, '시험 전제 — 들여오기가 행을 쓰려 했다');
    assert.equal(osStore.osStoreMode(), 'db', '들여오기 트랜잭션 하나가 실패했다고 JSON 모드로 떨어졌다');
    assert.equal(osStore.osStoreStatus().importPending, false, '그 파일은 다 읽어 메모리에 얹었다 — 미룰 것이 없다');
    assert.equal(osStore.getScanInfo('vc-a:k1')?.os, ROCKY('9.4').os, '그 파일의 옛 값을 보였다');
    assert.equal(osStore.getScanInfo('vc-a:gone'), null, '지운 VM 을 보였다');
    osStore.upsertOs(gvm('vc-a', 'x'), ROCKY('9.5'));
    clock.adv(2_000); clock.adv(31_000); osStore._flushOsStore();           // 내보내기가 다시 들여온다
    assert.equal(osStore.osStoreStatus().importPending, false);
    assert.equal(rowOf('vc-a:k1')?.os, ROCKY('9.4').os, '앞 미룸의 결과를 잃었다');
    assert.equal(rowOf('vc-a:gone'), undefined, '앞 미룸이 지운 VM 이 되살아났다');
    assert.equal(rowOf('vc-a:x')?.os, ROCKY('9.5').os, '그 사이 쓴 것을 잃었다');
    assert.equal(flaggedRows(), 0); assert.equal(metaOf('pend_file'), '');
  } finally { undoRead?.(); clock.reset(); unq(); endTimers(); }
});

test('56 미룸을 끝낼 때 표시를 지우지 못해 옛 식별이 남아도 — 그 뒤 다른 파일로 시작한 미룸은 그 식별로 새로 적어 자기 쓰기를 믿는다(반증 6회차 N3-d)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const unq = quietOn();
  let undoRead = null;
  try {
    fresh(); clock.set(0);
    osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'keep'), RHEL94); osStore.upsertOs(gvm('vc-a', 'k'), RHEL94);
    clock.adv(2_000); clock.adv(30_000);
    clock.set(60_000); crashNow(); undoRead = jsonReadFails(); osStore.getOsResults();   // P0 — F0 미룸
    osStore.upsertOs(gvm('vc-a', 'k'), ROCKY('9.4')); clock.adv(2_000);
    const pf0 = metaOf('pend_file');
    crashNow(); undoRead(); undoRead = null;
    clock.set(100_000);
    const x = osDb(); const fc0 = x.st.flagClear; let fail = true;
    x.st.flagClear = { run: (...a) => { if (fail) throw Object.assign(new Error('database or disk is full(시험)'), { errcode: 13 }); return fc0.run(...a); } };
    osStore.getOsResults(); fail = false;                                    // P1 — 같은 내용 → 미룸을 끝내며 지우기 실패
    assert.equal(metaOf('pend_file'), pf0, '시험 전제 — 옛 식별이 남아야 한다');
    osDb().db.exec(BOOM);
    osStore.upsertOs(gvm('vc-a', 'k'), RHEL94); clock.adv(2_000);             // 시계가 앞선 동안 저장 실패 → 폴백(F2)
    osDb().db.exec('DROP TRIGGER boom'); crashNow();
    clock.set(-60_000); touchAsClock();                                      // 정정 · 복원(수정 시각 < 레코드)
    undoRead = jsonReadFails(); osStore.getOsResults();                      // P2 — F2 미룸
    osStore.upsertOs(gvm('vc-a', 'k'), ROCKY('9.6')); clock.adv(2_000);
    assert.notEqual(metaOf('pend_file'), pf0, '옛 식별을 그대로 두었다 — 이 미룸의 쓰기를 믿지 못한다');
    undoRead(); undoRead = null; osStore._flushOsStore();                    // F2 가 읽힘 — 미룬 들여오기
    assert.equal(rowOf('vc-a:k')?.os, ROCKY('9.6').os, '다른 파일로 시작한 미룸의 쓰기가 그 파일의 앞선 기록에 졌다');
    assert.equal(flaggedRows(), 0);
  } finally { undoRead?.(); clock.reset(); unq(); endTimers(); }
});

test('57 OS 칸 표지가 시도 칸 표지보다 앞선 레코드(손상 · 손으로 고친 값)가 있어도 — 이 프로세스가 읽은 OS 가 이긴다: OS 칸 표지도 바닥이다(옮기기 · DB 기동 · 미룬 들여오기 · JSON 다시 읽기 — R7)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const unq = quietOn();
  let undoRead = null;
  try {
    // ① 옮기기 — DB 행의 OS 칸 표지가 앞섰다(raiseFloorFromRows)
    fresh(); clock.set(0);
    osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'k'), RHEL94); clock.adv(2_000); clock.adv(30_000);
    osDb().db.prepare('UPDATE vm_os_guest SET ok_wt=?, ok_sq=5 WHERE vm_id=?').run(FUT(), 'vc-a:k');
    clock.adv(1_000); loseDb(); osStore.getOsResults();
    osStore.upsertOs(gvm('vc-a', 'k'), ROCKY9); clock.adv(2_000);
    restoreDb();
    assert.equal(rowOf('vc-a:k')?.os, ROCKY9.os, '옮기기: DB 행의 앞선 OS 칸 표지에 이 프로세스가 읽은 OS 가 졌다');
    // ② DB 기동(loadFromDb) — 그 행을 읽은 프로세스가 쓴 OS 가, 같은 표지를 실은 내보내기본(그 뒤 JSON 모드의 실패가 옮겨 적음)에 지지 않는다
    fresh(); clock.set(0);
    osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'k'), RHEL94); clock.adv(2_000); clock.adv(30_000);
    osDb().db.prepare('UPDATE vm_os_guest SET ok_wt=?, ok_sq=5 WHERE vm_id=?').run(FUT(), 'vc-a:k');
    crashNow(); osStore.getOsResults();                                      // 다시 기동 — 행의 앞선 OS 칸 표지를 읽는다
    osStore.upsertOs(gvm('vc-a', 'o'), RHEL94); clock.adv(2_000); clock.adv(30_000);   // 내보내기 — 파일의 k 는 RHEL · 앞선 OS 칸 표지
    osStore.upsertOs(gvm('vc-a', 'k'), ROCKY9); clock.adv(2_000);            // DB 에 Rocky — 내보내기 전에 중단
    crashNow(); loseDb(); osStore.getOsResults();                            // JSON 모드 — 파일의 k(RHEL)
    osStore.upsertOs(gvm('vc-a', 'k'), null, '로그인 실패'); clock.adv(2_000); // 실패는 직전 OS(파일의 RHEL)와 그 표지를 남긴다
    restoreDb();
    assert.equal(rowOf('vc-a:k')?.os, ROCKY9.os, 'DB 기동: 그 뒤 DB 에 쓴 OS 가 파일의 앞선 OS 칸 표지(옛 OS)에 졌다');
    // ③ 미룬 들여오기(importOsJson) — 읽지 못한 파일의 레코드가 앞선 OS 칸 표지
    aheadBase();
    { const j = JSON.parse(fs.readFileSync(JSON_FILE(), 'utf8')); j['vc-a:k1'] = { ...j['vc-a:k1'], owt: FUT(), osq: 1 }; fs.writeFileSync(JSON_FILE(), JSON.stringify(j)); touchAsClock(); }
    undoRead = jsonReadFails(); osStore.getOsResults();
    osStore.upsertOs(gvm('vc-a', 'k1'), ROCKY9); clock.adv(2_000);
    undoRead(); undoRead = null; osStore._flushOsStore();
    assert.equal(rowOf('vc-a:k1')?.os, ROCKY9.os, '미룬 들여오기: 다시 매긴 OS 칸이 그 파일의 앞선 OS 칸 표지에 졌다');
    // ④ JSON 모드 다시 읽기(retryJsonRead) — 같은 파일 · DB 없이
    aheadBase();
    { const j = JSON.parse(fs.readFileSync(JSON_FILE(), 'utf8')); j['vc-a:k1'] = { ...j['vc-a:k1'], owt: FUT(), osq: 1 }; fs.writeFileSync(JSON_FILE(), JSON.stringify(j)); touchAsClock(); }
    loseDb(); undoRead = jsonReadFails(); osStore.getOsResults();
    assert.equal(osStore.osStoreMode(), 'json');
    osStore.upsertOs(gvm('vc-a', 'k1'), ROCKY9); clock.adv(2_000);
    undoRead(); undoRead = null; osStore.getOsResults();
    assert.equal(osStore.getScanInfo('vc-a:k1')?.os, ROCKY9.os, 'JSON 다시 읽기: 다시 매긴 OS 칸이 그 파일의 앞선 OS 칸 표지에 졌다');
  } finally { undoRead?.(); clock.reset(); unq(); endTimers(); }
});

test('58 파일 식별에 장치 · inode 는 넣지 않는다 — 원자 교체 · 다시 마운트로 inode 만 바뀐 같은 파일(크기 · 수정 시각 같음)의 앞 프로세스 미룬 표시는 믿는다(R7 · 반증 6회차 N3-b 의 다른 계기)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const unq = quietOn();
  let undoRead = null;
  try {
    aheadBase({ gone: true });
    const T = Math.floor(Date.now() / 1000) - 10; fs.utimesSync(JSON_FILE(), T, T);   // 정수 초 — 다시 맞출 수 있게
    undoRead = jsonReadFails(); osStore.getOsResults();                      // P1 — 미룸
    osStore.upsertOs(gvm('vc-a', 'k1'), ROCKY('9.4')); clock.adv(2_000);
    osStore.pruneMissing({ vcenters: [{ id: 'vc-a', status: 'connected' }], vms: [gvm('vc-a', 'keep'), gvm('vc-a', 'k1')] }, { registryIds: ['vc-a'] }); clock.adv(2_000);
    undoRead(); undoRead = null; crashNow();
    const ino0 = fs.statSync(JSON_FILE()).ino;
    const tmp = JSON_FILE() + '.swap'; fs.copyFileSync(JSON_FILE(), tmp); fs.renameSync(tmp, JSON_FILE()); fs.utimesSync(JSON_FILE(), T, T);
    assert.notEqual(fs.statSync(JSON_FILE()).ino, ino0, '시험 전제 — inode 가 바뀌어야 한다');
    osStore.getOsResults();                                                  // P2 — 같은 파일(내용 · 크기 · 수정 시각)
    assert.equal(rowOf('vc-a:k1')?.os, ROCKY('9.4').os, 'inode 만 바뀐 같은 파일인데 앞 프로세스의 미룬 표시를 믿지 않았다');
    assert.equal(rowOf('vc-a:gone'), undefined, 'inode 만 바뀐 같은 파일인데 미룬 동안 지운 VM 이 되살아났다');
  } finally { undoRead?.(); clock.reset(); unq(); endTimers(); }
});

test('59 기동 들여오기 트랜잭션이 실패해 얹은 뒤 — 저장이 거듭 실패해도 얹은 것뿐이면 파일을 다시 쓰지 않고, 폴백이 파일을 다시 쓰면 그 새 파일의 표지를 적는다(얹은 옛 파일의 해시 · 표지가 아니다) · 그 사이 지운 VM 은 되살아나지 않는다 · 비정상 종료 뒤에도 잃지 않는다(R7)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const unq = quietOn();
  const sha = () => createHash('sha256').update(fs.readFileSync(JSON_FILE())).digest('hex');
  try {
    aheadBase({ k1: ROCKY('9.4'), gone: true });                              // DB: keep · k1 · gone(RHEL 9.4) · 파일: k1 9.4 · gone(더 나중)
    osDb().db.exec(BOOM);                                                    // 기동 들여오기 트랜잭션 · 그 뒤 저장 실패
    const h1 = sha();
    osStore.getOsResults();
    assert.equal(osStore.osStoreMode(), 'db');
    assert.equal(osStore.getScanInfo('vc-a:k1')?.os, ROCKY('9.4').os, '파일의 더 나중 기록을 보이지 않았다');
    clock.adv(2_000);                                                        // 얹은 것만 저장 — 실패
    assert.equal(sha(), h1, '얹은 것뿐인데 저장 실패가 파일을 다시 썼다');
    // 실패가 하나 더 — 이번에는 얹은 것 밖의 변경(지움 · 새 것) → 폴백이 파일을 다시 쓴다
    osStore.pruneMissing({ vcenters: [{ id: 'vc-a', status: 'connected' }], vms: [gvm('vc-a', 'keep'), gvm('vc-a', 'k1')] }, { registryIds: ['vc-a'] });
    osStore.upsertOs(gvm('vc-a', 'y'), ROCKY('9.6'));
    clock.adv(10_000);
    const h2 = sha();
    assert.notEqual(h2, h1, '시험 전제 — 폴백이 파일을 다시 써야 한다');
    const onDisk = JSON.parse(fs.readFileSync(JSON_FILE(), 'utf8'));
    assert.equal(onDisk['vc-a:gone'], undefined); assert.equal(onDisk['vc-a:y']?.os, ROCKY('9.6').os);
    osDb().db.exec('DROP TRIGGER boom');
    clock.adv(20_000);                                                       // 저장 성공(두 번 잇달아 실패 — 다음 시도는 20초 뒤 · 시험 61)
    assert.equal(rowOf('vc-a:k1')?.os, ROCKY('9.4').os, '얹은 것을 저장하지 않았다');
    assert.equal(rowOf('vc-a:y')?.os, ROCKY('9.6').os);
    assert.equal(rowOf('vc-a:gone'), undefined, '지운 VM 을 얹은 것이 되살렸다');
    assert.notEqual(metaOf('json_hash'), h1, '폴백이 다시 쓴 뒤인데 얹은 옛 파일의 해시를 적었다 — 디스크에 없는 파일을 흡수했다고 적는다');
    const top = Math.max(...Object.values(onDisk).map((r) => Number(r.wt)));
    assert.equal(Number(metaOf('json_imported_at')), top, '내보내기 표지가 디스크 파일의 가장 큰 표지가 아니다(얹은 옛 파일의 표지로 내려갔다)');
    crashNow(); osStore.getOsResults();                                      // 내보내기 전 비정상 종료 → 다시 기동
    assert.equal(osStore.getScanInfo('vc-a:k1')?.os, ROCKY('9.4').os);
    assert.equal(osStore.getScanInfo('vc-a:y')?.os, ROCKY('9.6').os);
    assert.equal(osStore.getScanInfo('vc-a:gone'), null, '지운 VM 이 다시 기동하자 되살아났다');
    assert.equal(flaggedRows(), 0);
  } finally { clock.reset(); unq(); endTimers(); }
});

test('60 기동 들여오기 트랜잭션이 실패해 얹은 채 저장 전에 비정상 종료해도 — 다음 기동이 같은 파일을 다시 들여와 앞 미룸의 결과 · 지운 VM 을 그대로 가른다(R7)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const unq = quietOn();
  let undoRead = null;
  try {
    aheadBase({ gone: true });
    undoRead = jsonReadFails(); osStore.getOsResults();                      // P1 — 미룸
    osStore.upsertOs(gvm('vc-a', 'k1'), ROCKY('9.4')); clock.adv(2_000);
    osStore.pruneMissing({ vcenters: [{ id: 'vc-a', status: 'connected' }], vms: [gvm('vc-a', 'keep'), gvm('vc-a', 'k1')] }, { registryIds: ['vc-a'] }); clock.adv(2_000);
    crashNow(); undoRead(); undoRead = null;
    osDb().db.exec(BOOM); osStore.getOsResults();                             // P2 — 기동 들여오기 실패 · 얹음
    assert.equal(osStore.getScanInfo('vc-a:k1')?.os, ROCKY('9.4').os);
    assert.equal(osStore.getScanInfo('vc-a:gone'), null);
    clock.adv(2_000);                                                        // 저장 실패
    osDb().db.exec('DROP TRIGGER boom');
    crashNow(); osStore.getOsResults();                                      // P3 — 다시 들여온다
    assert.equal(osStore.getScanInfo('vc-a:k1')?.os, ROCKY('9.4').os, '앞 미룸의 결과를 잃었다');
    assert.equal(osStore.getScanInfo('vc-a:gone'), null, '앞 미룸이 지운 VM 이 되살아났다');
    assert.equal(rowOf('vc-a:k1')?.os, ROCKY('9.4').os);
    assert.equal(flaggedRows(), 0); assert.equal(metaOf('pend_file'), '');
  } finally { undoRead?.(); clock.reset(); unq(); endTimers(); }
});

test('61 저장이 잇달아 실패하면 다시 시도 간격을 10 · 20 · 40 · 80초로 늘리고(얹은 VM 수천을 디스크 가득 동안 10초마다 다시 쓰지 않게) · 성공하면 다시 10초부터(R7)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const unq = quietOn();
  try {
    fresh(); clock.set(0);
    osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'k'), RHEL94); clock.adv(2_000); clock.adv(30_000);
    const x = osDb(); const up0 = x.st.guestUpsert; let calls = 0; let fail = true;
    x.st.guestUpsert = { run: (...a) => { calls += 1; if (fail) throw Object.assign(new Error('database or disk is full(시험)'), { errcode: 13 }); return up0.run(...a); } };
    osStore.upsertOs(gvm('vc-a', 'k'), ROCKY('9.4')); clock.adv(2_000);     // 1회 실패 → 10초 뒤
    assert.equal(calls, 1, '시험 전제 — 저장이 한 번 시도돼야 한다');
    const tries = [];
    for (const gap of [10_000, 20_000, 40_000, 80_000, 80_000]) {
      const c0 = calls; clock.adv(gap - 1); const early = calls - c0; clock.adv(1);
      tries.push([gap, early, calls - c0 - early]);
      assert.equal(early, 0, `간격 ${gap}ms 보다 일찍 다시 시도했다: ${JSON.stringify(tries)}`);
      assert.equal(calls - c0, 1, `간격 ${gap}ms 에 다시 시도하지 않았다: ${JSON.stringify(tries)}`);
    }
    fail = false; clock.adv(80_000);                                         // 성공
    assert.equal(rowOf('vc-a:k')?.os, ROCKY('9.4').os);
    fail = true; osStore.upsertOs(gvm('vc-a', 'k'), RHEL94); clock.adv(2_000);   // 성공 뒤 첫 실패 — 다시 10초
    const c0 = calls; clock.adv(10_000);
    assert.equal(calls - c0, 1, '성공한 뒤에도 늘린 간격을 이어 썼다');
    // 벽시계가 한 시간 뒤로 가도(NTP 정정) 다시 시도는 타이머대로(20초 뒤) — 벽시계로 가르면 그만큼 밀렸다
    clock.set(clock.off - 3_600_000);
    const c1 = calls; clock.adv(20_000);
    assert.equal(calls - c1, 1, '벽시계가 뒤로 간 뒤 다시 시도가 밀렸다');
    fail = false; clock.adv(40_000);
  } finally { clock.reset(); unq(); endTimers(); }
});

test('62 기동 들여오기가 실패해 얹은 뒤 디스크 가득이 이어져도 — 저장 시도는 늘린 간격(2 · 12 · 32 · 72 · 152 · 232초)대로만: 내보내기 타이머(30초)가 저장을 다시 하지 않는다(R7)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const unq = quietOn();
  try {
    aheadBase({ k1: ROCKY('9.4') });
    osDb().db.exec(BOOM);
    const base = clock.off;
    osStore.getOsResults();                                                  // 얹음 — 저장 2초 · 내보내기 30초 뒤
    assert.equal(osStore.getScanInfo('vc-a:k1')?.os, ROCKY('9.4').os);
    const x = osDb(); const up0 = x.st.guestUpsert; const at = [];
    x.st.guestUpsert = { run: (...a) => { if (!at.length || at[at.length - 1] !== clock.off - base) at.push(clock.off - base); return up0.run(...a); } };
    for (let i = 0; i < 240; i++) clock.adv(1_000);
    assert.deepEqual(at, [2_000, 12_000, 32_000, 72_000, 152_000, 232_000], `저장 시도 시각(기동 뒤 ms): ${at}`);
    osDb().db.exec('DROP TRIGGER boom');
    clock.adv(80_000);
    assert.equal(rowOf('vc-a:k1')?.os, ROCKY('9.4').os, '디스크가 풀린 뒤 얹은 것을 저장하지 않았다');
    clock.adv(30_000);
    assert.equal(osStore.osStoreStatus().lastError || '', '', '저장이 성공한 뒤에도 오류가 남았다');
  } finally { clock.reset(); unq(); endTimers(); }
});

test('63 옛 판이 쓴 행(표지 칸 없음 · 시각만)이 지금보다 앞서도 — JSON 모드에서 쓴 것을 DB 로 옮길 때 그 행의 시각 위로 바닥을 올려 이 프로세스의 쓰기가 이긴다(옮기기 행 바닥 · 변이 Q68)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const unq = quietOn();
  try {
    fresh(); clock.set(0);
    osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'keep'), RHEL94); clock.adv(2_000); clock.adv(30_000);   // 내보냄 — 그 파일에 k 는 없다
    const ahead = Date.now() + 3_600_000;
    osDb().db.prepare(`INSERT INTO vm_os_guest (vm_id, vc, vkey, vm_name, os, os_version, family, os_id, at, ok_at) VALUES ('vc-a:k', 'vc-a', 'vm:vc-a:k', 'old-name', ?, '9.4', 'RHEL', 'rhel', ?, ?)`)
      .run(RHEL94.os, ahead, Date.now() - 3_600_000);                         // 옛 판이 쓴 행 — 표지 칸 없음 · 시도 시각이 지금보다 1시간 앞(성공 시각은 뒤 — 시도 묶음만 가른다)
    crashNow(); loseDb(); osStore.getOsResults();                           // 다음 기동 — DB 를 못 연다(JSON 모드 · 그 파일은 k 를 모른다)
    assert.equal(osStore.osStoreMode(), 'json');
    osStore.upsertOs(gvm('vc-a', 'k'), ROCKY('9.6')); clock.adv(2_000);     // JSON 모드에서 쓴다
    restoreDb(); osStore._osStoreRetryNow(); osStore.getOsResults();         // DB 로 옮긴다
    assert.equal(osStore.osStoreMode(), 'db');
    assert.equal(osStore.getScanInfo('vc-a:k')?.os, ROCKY('9.6').os, '옮기기가 이 프로세스의 쓰기를 옛 판 행(시각만 앞선)에 졌다');
    assert.equal(osStore.getScanInfo('vc-a:k')?.vmName, 'k', '옮기기가 이 프로세스의 시도 묶음(이름)을 옛 판 행(시도 시각만 앞선)에 졌다');
    assert.equal(rowOf('vc-a:k')?.vm_name, 'k');
  } finally { clock.reset(); unq(); endTimers(); }
});

test('64 읽지 못해 미룬 파일이 없어지면(지움 · 읽을 때 없음) — 미룸을 끝내고 내보내기가 파일을 다시 쓴다: 미룬 채 영영 내보내지 않던 경우를 막는다(변이 P17 · P18)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const unq = quietOn();
  let undoRead = null;
  try {
    for (const how of ['지움', '읽을 때 없음']) {
      fresh(); clock.set(0);
      osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'keep'), RHEL94); clock.adv(2_000); clock.adv(30_000);
      crashNow(); undoRead = jsonReadFails(); osStore.getOsResults();           // 미룸
      assert.equal(osStore.osStoreStatus().importPending, true, `${how}: 시험 전제 — 미뤄야 한다`);
      osStore.upsertOs(gvm('vc-a', 'k'), ROCKY('9.4')); clock.adv(2_000);       // 미룬 동안 쓴다(표시)
      undoRead(); undoRead = null;
      if (how === '지움') fs.rmSync(JSON_FILE());
      else undoRead = jsonReadFails('ENOENT');
      clock.adv(30_000);                                                         // 내보내기 — 미룬 들여오기가 견줄 파일이 없다
      if (undoRead) { undoRead(); undoRead = null; }
      assert.equal(osStore.osStoreStatus().importPending, false, `${how}: 견줄 파일이 없는데 미룸을 끝내지 않았다`);
      clock.adv(30_000);
      assert.doesNotThrow(() => fs.statSync(JSON_FILE()), `${how}: 내보내기가 파일을 다시 쓰지 않았다`);
      assert.equal(JSON.parse(fs.readFileSync(JSON_FILE(), 'utf8'))['vc-a:k']?.os, ROCKY('9.4').os, `${how}: 미룬 동안 쓴 것을 내보내지 않았다`);
      assert.equal(flaggedRows(), 0); assert.equal(metaOf('pend_file'), '');
    }
  } finally { undoRead?.(); clock.reset(); unq(); endTimers(); }
});

test('65 저장 실패로 DB 다시 시도 간격이 늘어난 동안 새로 쓴 결과는 — 곧바로(묶음 2초) 폴백 JSON 에 써 비정상 종료에 잃지 않고, DB 는 그 간격대로만 다시 시도한다 · 바뀐 것이 없으면 폴백을 다시 쓰지 않는다(반증 7회차 R36)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const unq = quietOn();
  try {
    fresh(); clock.set(0);
    osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'a'), RHEL94); clock.adv(2_000); clock.adv(30_000);
    const x = osDb(); const up0 = x.st.guestUpsert; let tries = 0;
    x.st.guestUpsert = { run: (...a) => { tries += 1; throw Object.assign(new Error('database or disk is full(시험)'), { errcode: 13 }); } };
    osStore.upsertOs(gvm('vc-a', 'a'), ROCKY('9.3')); clock.adv(2_000);      // 1회 실패(폴백)
    clock.adv(10_000); clock.adv(20_000); clock.adv(40_000);                  // 2 · 3 · 4회 실패 — 다음 DB 시도는 80초 뒤
    assert.equal(tries, 4, '시험 전제 — DB 시도 4회');
    const m0 = fs.statSync(JSON_FILE()).mtimeMs; const t0 = tries;
    clock.adv(1_000);
    osStore.upsertOs(gvm('vc-a', 'n'), ROCKY('9.5')); clock.adv(2_000);       // 새 결과 — 묶음 2초
    assert.equal(tries, t0, '간격 안인데 DB 를 다시 시도했다');
    assert.equal(JSON.parse(fs.readFileSync(JSON_FILE(), 'utf8'))['vc-a:n']?.os, ROCKY('9.5').os, '간격 안에 새로 쓴 결과를 폴백 JSON 에 쓰지 않았다(비정상 종료에 잃는다)');
    const m1 = fs.statSync(JSON_FILE()).mtimeMs;
    assert.ok(m1 >= m0);
    clock.adv(30_000);                                                        // 내보내기 타이머 — 간격 안 · 바뀐 것 없음
    assert.equal(tries, t0, '내보내기 타이머가 간격 안에 DB 를 다시 시도했다');
    const id1 = fs.statSync(JSON_FILE(), { bigint: true });
    clock.adv(47_000);                                                        // 간격 끝(80초) — DB 다시 시도(실패) · 바뀐 것이 없으니 폴백은 그대로
    assert.equal(tries, t0 + 1, '간격이 지났는데 DB 를 다시 시도하지 않았다');
    const id2 = fs.statSync(JSON_FILE(), { bigint: true });
    assert.ok(id2.ino === id1.ino && id2.mtimeNs === id1.mtimeNs, '바뀐 것이 없는데 실패한 재시도가 폴백 JSON 을 통째로 다시 썼다');
    x.st.guestUpsert = up0;
    crashNow(); osStore.getOsResults();                                       // 비정상 종료 → 다시 기동(디스크 풀림)
    assert.equal(osStore.getScanInfo('vc-a:n')?.os, ROCKY('9.5').os, '간격 안에 쓴 결과를 비정상 종료에 잃었다');
    assert.equal(osStore.getScanInfo('vc-a:a')?.os, ROCKY('9.3').os);
  } finally { clock.reset(); unq(); endTimers(); }
});

test('66 미룬 채 다시 기동해 같은 파일을 또 미루며 쓰면 — 앞 프로세스의 미룬 표시를 이어 믿는다: 그 쓰기 · 지움이 파일의 앞선 기록에 지지 않는다(R7 계보 잇기 · 변이 P11 · P11i)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const unq = quietOn();
  let undoRead = null;
  try {
    aheadBase({ gone: true });                                               // 파일: k1 · gone 이 DB 보다 나중(수정 시각은 그보다 앞 — 복원)
    undoRead = jsonReadFails(); osStore.getOsResults();                      // P1 — 미룸
    osStore.upsertOs(gvm('vc-a', 'k1'), ROCKY('9.4')); clock.adv(2_000);
    osStore.pruneMissing({ vcenters: [{ id: 'vc-a', status: 'connected' }], vms: [gvm('vc-a', 'keep'), gvm('vc-a', 'k1')] }, { registryIds: ['vc-a'] }); clock.adv(2_000);
    crashNow(); osStore.getOsResults();                                      // P2 — 아직 못 읽음(같은 파일) · 미룸
    assert.equal(osStore.osStoreStatus().importPending, true, '시험 전제 — P2 도 미뤄야 한다');
    osStore.upsertOs(gvm('vc-a', 'j'), ROCKY('9.6')); clock.adv(2_000);      // P2 가 미룬 동안 쓴다 — 앞 표시에 잇는다
    undoRead(); undoRead = null;
    clock.adv(30_000);                                                       // 내보내기 — 이 프로세스의 미룬 들여오기
    assert.equal(osStore.osStoreStatus().importPending, false);
    assert.equal(osStore.getScanInfo('vc-a:k1')?.os, ROCKY('9.4').os, '앞 프로세스가 미룬 동안 쓴 것이 파일의 앞선 기록에 졌다(잇지 않았다)');
    assert.equal(osStore.getScanInfo('vc-a:gone'), null, '앞 프로세스가 미룬 동안 지운 VM 이 되살아났다');
    assert.equal(osStore.getScanInfo('vc-a:j')?.os, ROCKY('9.6').os);
    assert.equal(rowOf('vc-a:k1')?.os, ROCKY('9.4').os); assert.equal(rowOf('vc-a:gone'), undefined);
    assert.equal(flaggedRows(), 0); assert.equal(metaOf('pend_file'), '');
  } finally { undoRead?.(); clock.reset(); unq(); endTimers(); }
});

test('67 앞 미룸과 다른 파일을 미루며 쓰면 — 앞 미룸이 지운 표시(pd)도 내려 표지로 가른다: 그 파일의 더 나중 기록(다시 나타난 VM)을 거르지 않는다(R7 계보 내리기 · 변이 P11e)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const unq = quietOn();
  let undoRead = null;
  try {
    aheadBase({ gone: true });
    undoRead = jsonReadFails(); osStore.getOsResults();                      // P1 — F1 미룸
    osStore.pruneMissing({ vcenters: [{ id: 'vc-a', status: 'connected' }], vms: [gvm('vc-a', 'keep'), gvm('vc-a', 'k1')] }, { registryIds: ['vc-a'] }); clock.adv(2_000);
    assert.equal(osDb().db.prepare('SELECT pd FROM vm_os_guest_gone WHERE vm_id=?').get('vc-a:gone')?.pd, 1, '시험 전제 — 미룬 동안 지운 표시');
    crashNow(); undoRead(); undoRead = null;
    // F2 — 그 뒤 (다른 프로세스가) 그 VM 을 다시 보고 쓴 파일(그 기록은 삭제 표지보다 나중)
    const f = JSON.parse(fs.readFileSync(JSON_FILE(), 'utf8'));
    const later = Date.now() + 3_600_000;
    f['vc-a:gone'] = { ...f['vc-a:gone'], os: ROCKY('9.6').os, osVersion: '9.6', family: 'Rocky', osId: 'rocky', at: later, okAt: later, wt: later, sq: 1, owt: later, osq: 1 };
    fs.writeFileSync(JSON_FILE(), JSON.stringify(f));
    undoRead = jsonReadFails(); osStore.getOsResults();                      // P2 — F2 미룸(다른 식별)
    osStore.upsertOs(gvm('vc-a', 'j'), ROCKY('9.4')); clock.adv(2_000);      // 미룬 동안 쓴다 — 앞 표시를 내린다
    assert.equal(osDb().db.prepare('SELECT pd FROM vm_os_guest_gone WHERE vm_id=?').get('vc-a:gone')?.pd ?? null, null, '다른 파일의 미룸인데 앞 미룸의 지운 표시를 내리지 않았다');
    undoRead(); undoRead = null;
    clock.adv(30_000);                                                       // 내보내기 — 미룬 들여오기
    assert.equal(osStore.getScanInfo('vc-a:gone')?.os, ROCKY('9.6').os, '다른 파일의 더 나중 기록(다시 나타난 VM)을 앞 미룸의 지운 표시로 걸렀다');
    assert.equal(osStore.getScanInfo('vc-a:j')?.os, ROCKY('9.4').os);
  } finally { undoRead?.(); clock.reset(); unq(); endTimers(); }
});

test('68 기동 들여오기가 실패해 얹은 VM 을 저장 실패 동안 다시 조회하거나 엣지에서 받으면 — 그 새 결과는 얹은 것이 아니다: 곧바로 폴백 JSON 에 써 비정상 종료에 잃지 않는다(변이 R16 · R16b)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const unq = quietOn();
  try {
    for (const via of ['scan', 'edge']) {
      aheadBase({ k1: ROCKY('9.4') });                                          // 파일: k1 Rocky 9.4(DB 행보다 나중) · DB: k1 RHEL
      osDb().db.exec(BOOM); osStore.getOsResults();                            // 기동 들여오기 트랜잭션 실패 → 얹음
      assert.equal(osStore.getScanInfo('vc-a:k1')?.os, ROCKY('9.4').os, `${via}: 시험 전제 — 얹었다`);
      clock.adv(2_000);                                                        // 얹은 것만 저장 — 실패(파일은 그대로 · 다음 DB 시도는 10초 뒤)
      clock.set(300_000);
      if (via === 'scan') osStore.upsertOs(gvm('vc-a', 'k1'), ROCKY('9.7'));
      else assert.notEqual(osStore.ingestEdgeGuest(gvm('vc-a', 'k1'), { ...ROCKY('9.7'), error: '', at: Date.now(), okAt: Date.now() }), 'same');
      clock.adv(2_000);                                                        // 묶음 — 간격 안이라 폴백만
      assert.equal(JSON.parse(fs.readFileSync(JSON_FILE(), 'utf8'))['vc-a:k1']?.os, ROCKY('9.7').os, `${via}: 얹은 VM 의 새 결과를 '얹은 것뿐' 으로 보고 폴백 JSON 에 쓰지 않았다`);
      osDb().db.exec('DROP TRIGGER boom');
      crashNow(); osStore.getOsResults();                                      // 비정상 종료 → 다시 기동(디스크 풀림)
      assert.equal(osStore.getScanInfo('vc-a:k1')?.os, ROCKY('9.7').os, `${via}: 얹은 VM 의 새 결과를 비정상 종료에 잃었다`);
    }
  } finally { clock.reset(); unq(); endTimers(); }
});

const BOOM_F1 = "CREATE TRIGGER boomf1 BEFORE INSERT ON vm_os_guest WHEN NEW.vm_id = 'vc-a:f1' BEGIN SELECT RAISE(ABORT, 'disk full(시험)'); END;";
test('69 JSON 모드에서 DB 로 옮길 때 들여오기 트랜잭션이 실패해도 — 얹은 것을 저장할 변경으로 넘긴다: 내보내기가 그 파일을 흡수했다고 적기 전에 DB 에 쓰고, 그 저장이 그 파일을 흡수했다고 적는다(변이 R19 · R9)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const unq = quietOn();
  const sha = () => createHash('sha256').update(fs.readFileSync(JSON_FILE())).digest('hex');
  try {
    fresh(); clock.set(0);
    osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'keep'), RHEL94); osStore.upsertOs(gvm('vc-a', 'f1'), RHEL94);
    clock.adv(2_000); clock.adv(30_000);                                      // P1 — DB · 내보내기
    osDb().db.exec(BOOM); osStore.upsertOs(gvm('vc-a', 'f1'), ROCKY('9.4')); clock.adv(2_000);   // 저장 실패 → f1 Rocky 는 폴백 파일에만
    osDb().db.exec('DROP TRIGGER boom');
    loseDb(); osStore.getOsResults();                                         // P2 — DB 를 못 연다 · JSON 모드(파일의 f1 Rocky)
    assert.equal(osStore.osStoreMode(), 'json');
    osStore.upsertOs(gvm('vc-a', 'j'), ROCKY('9.6'));                          // JSON 모드에서 쓴 것(옮기기가 직접 쓴다)
    // DB 가 돌아온다 — 옮기기의 들여오기 트랜잭션만 실패(f1 행 쓰기 · 디스크 가득)
    const real = DB_FILE();
    fs.rmSync(real, { recursive: true, force: true }); fs.renameSync(real + '.moved', real); fs.rmSync(DB_FILE() + '.blocker', { recursive: true, force: true });
    _resetOsDb(); osDb().db.exec(BOOM_F1);
    osStore._flushOsStore();                                                  // 옮기기 · 곧바로 내보내기 시도
    assert.equal(osStore.osStoreMode(), 'db', '시험 전제 — 옮겼다');
    assert.equal(osStore.getScanInfo('vc-a:f1')?.os, ROCKY('9.4').os, '옮길 때 들여오지 못한 파일의 더 나중 기록을 보이지 않았다');
    assert.equal(rowOf('vc-a:f1')?.os, RHEL94.os, '시험 전제 — 들여오기가 f1 을 쓰지 못했다');
    assert.equal(rowOf('vc-a:j')?.os, ROCKY('9.6').os);
    const h = sha();
    clock.adv(2_000);                                                         // 얹은 것 저장 — 실패(다시 시도는 10초 뒤)
    osDb().db.exec('DROP TRIGGER boomf1');
    clock.adv(10_000);                                                        // 다시 시도 — 성공
    assert.equal(rowOf('vc-a:f1')?.os, ROCKY('9.4').os, '옮길 때 얹은 것을 DB 에 쓰지 않았다');
    assert.equal(sha(), h, '시험 전제 — 그 사이 파일을 다시 쓰지 않았다');
    assert.equal(metaOf('json_hash'), h, '얹은 것을 저장했는데 그 파일을 흡수했다고 적지 않았다(내보내기 전에 다시 기동하면 그 파일을 다시 파싱한다)');
    clock.adv(30_000);                                                        // 내보내기
    crashNow(); osStore.getOsResults();
    assert.equal(osStore.getScanInfo('vc-a:f1')?.os, ROCKY('9.4').os, '옮길 때 얹은 것을 내보내기가 흡수했다고 적어 다시 기동하자 잃었다');
    assert.equal(osStore.getScanInfo('vc-a:j')?.os, ROCKY('9.6').os);
  } finally { clock.reset(); unq(); endTimers(); }
});

/*
 * 70~75 — 반증 7회차(S1~S6) 재현을 시험으로(R8). 각 시험은 38152862(R7 끝)에서 실패한다(A/B — docs/rules/vcenter.md R8).
 */
/** DB 가 돌아온다(옮기기 · 다시 기동 전 — 트리거를 걸 틈을 준다). */
function dbBack() {
  const real = DB_FILE();
  fs.rmSync(real, { recursive: true, force: true }); fs.renameSync(real + '.moved', real); fs.rmSync(DB_FILE() + '.blocker', { recursive: true, force: true });
  _resetOsDb();
}
const pruneTo = (refs) => osStore.pruneMissing({ vcenters: [{ id: 'vc-a', status: 'connected' }], vms: refs.map((r) => gvm('vc-a', r)) }, { registryIds: ['vc-a'] });

test('70 읽지 못한 채(미룸) DB 로 옮길 때 — 들여오기는 이번에 옮긴 VM 도 견준다: 그 파일의 다른 칸 묶음(앞 프로세스의 OS 성공)을 잃지 않는다(반증 7회차 S2)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const unq = quietOn();
  let undoRead = null;
  try {
    fresh(); clock.set(0);
    osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'k'), RHEL94); osStore.upsertOs(gvm('vc-a', 'j'), RHEL94);
    clock.adv(2_000); clock.adv(30_000);                                      // P1 — DB · 내보냄
    osDb().db.exec(BOOM); clock.adv(5_000);
    osStore.upsertOs(gvm('vc-a', 'k'), ROCKY('9.4')); osStore.upsertOs(gvm('vc-a', 'j'), ROCKY('9.4'));
    clock.adv(2_000);                                                        // 저장 실패 → 폴백 파일에만 Rocky
    osDb().db.exec('DROP TRIGGER boom'); crashNow(); clock.adv(60_000);
    loseDb(); undoRead = jsonReadFails(); osStore.getOsResults();            // P2 — DB 못 엶 · 파일 읽기 오류(JSON 모드 · 미룸)
    assert.equal(osStore.osStoreMode(), 'json'); assert.equal(osStore.osStoreStatus().importPending, true);
    osStore.upsertOs(gvm('vc-a', 'k'), null, 'timeout'); clock.adv(1_000);   // k 조회 실패 — OS 칸은 이 쓰기가 정하지 않는다
    undoRead(); undoRead = null; dbBack(); osStore._osStoreRetryNow();
    clock.adv(1_000);                                                        // 저장 타이머 → 옮기기(다시 읽기 없이)
    assert.equal(osStore.osStoreMode(), 'db', '시험 전제 — 옮겼다');
    assert.equal(rowOf('vc-a:k')?.os, ROCKY('9.4').os, '미룬 채 옮기며 방금 쓴 VM 을 건너뛰어 그 파일의 OS 성공을 잃었다');
    assert.equal(rowOf('vc-a:k')?.error, 'timeout', '이 프로세스의 시도(실패)가 그 파일의 앞선 시도에 졌다');
    assert.equal(rowOf('vc-a:j')?.os, ROCKY('9.4').os);
    crashNow(); osStore.getOsResults();
    assert.equal(osStore.getScanInfo('vc-a:k')?.os, ROCKY('9.4').os);
  } finally { undoRead?.(); clock.reset(); unq(); endTimers(); }
});

test('71 지운 뒤 내보내기 전에 비정상 종료하고 다음 프로세스가 DB 없이(JSON 모드) 시계가 뒤로 간 채 그 VM 을 다시 조회해도 — 다음 기동이 그 결과를 거르지 않는다: 지우는 저장이 파일을 먼저 쓰고 같은 트랜잭션에 흡수했다고 적는다(반증 7회차 S3)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const unq = quietOn();
  const ren0 = fs.renameSync;
  // 파일 시계 = 모의 시계(운영에서는 벽시계와 같은 시계 — 원자 쓰기의 rename 뒤에 맞춘다)
  fs.renameSync = function (from, to) { const r = ren0.call(this, from, to); if (String(to) === JSON_FILE()) touchAsClock(); return r; };
  try {
    for (const sw of [false, true]) {
      fresh(); clock.set(0);
      osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'keep'), RHEL94); osStore.upsertOs(gvm('vc-a', 'v'), RHEL94);
      clock.adv(2_000); clock.adv(30_000); clock.adv(20_000);                  // P1 — 저장 · 내보냄 · 20초 뒤
      pruneTo(['keep']); clock.adv(2_000);                                     // v 지움(삭제 표지) — 내보내기(30초) 전에
      assert.ok(osDb().db.prepare('SELECT 1 FROM vm_os_guest_gone WHERE vm_id=?').get('vc-a:v'), '시험 전제 — 삭제 표지');
      assert.equal(JSON.parse(fs.readFileSync(JSON_FILE(), 'utf8'))['vc-a:v'], undefined, '지우는 저장이 파일을 먼저 쓰지 않았다');
      assert.equal(metaOf('json_hash'), createHash('sha256').update(fs.readFileSync(JSON_FILE())).digest('hex'), '지우는 저장이 쓴 파일을 같은 트랜잭션에 흡수했다고 적지 않았다(다음 기동이 다시 파싱)');
      crashNow(); clock.set(clock.off + 10_000 - 15_000);                      // P2 — 10초 뒤 · 시계가 15초 뒤로
      loseDb(); osStore.getOsResults();
      assert.equal(osStore.osStoreMode(), 'json');
      osStore.upsertOs(gvm('vc-a', 'v'), ROCKY('9.5')); clock.adv(2_000);      // v 가 다시 나타나 조회됨
      clock.adv(60_000);
      if (sw) { dbBack(); osStore._osStoreRetryNow(); osStore._flushOsStore(); } else { osStore._resetOsStore(); dbBack(); osStore.getOsResults(); }
      assert.equal(osStore.osStoreMode(), 'db');
      assert.equal(osStore.getScanInfo('vc-a:v')?.os, ROCKY('9.5').os, `${sw ? '옮기기' : '다시 기동'}: 지운 뒤 다시 조회한 결과를 DB 에만 있던 삭제 표지로 걸렀다`);
      assert.ok(osStore.getScanInfo('vc-a:keep'));
    }
  } finally { fs.renameSync = ren0; clock.reset(); unq(); endTimers(); }
});

test('72 표지 한도(STAMP_LIM)에서 — 내보낸 뒤 DB 에만 쓴 행이 있어도 다음 프로세스가 DB 없이(JSON 모드) 쓴 것이 이긴다: 한도에서는 순번이 시계 노릇을 한다(반증 7회차 S4)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const unq = quietOn();
  const LIM = 8.64e15;
  try {
    for (const postN of [0, 5]) {
      fresh(); clock.set(0);
      osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'a'), ROCKY('9.3')); osStore.upsertOs(gvm('vc-a', 'b'), ROCKY('9.3'));
      clock.adv(2_000); clock.adv(30_000);
      const j = JSON.parse(fs.readFileSync(JSON_FILE(), 'utf8')); const t = Date.now();   // 한도에 붙은 레코드(손상 · 손으로 고친 파일)
      j['vc-b:p'] = { ...j['vc-a:a'], vmId: 'vc-b:p', vmName: 'p', vcenterId: 'vc-b', at: t, okAt: t, wt: LIM, sq: 0, owt: LIM, osq: 0 };
      fs.writeFileSync(JSON_FILE(), JSON.stringify(j));
      clock.adv(60_000); crashNow(); osStore.getOsResults();                   // P2 — 들여온다(바닥이 한도)
      for (let i = 0; i < 30; i += 1) osStore.upsertOs(gvm('vc-a', `v${i}`), ROCKY('9.3'));
      osStore.upsertOs(gvm('vc-a', 'a'), ROCKY('9.4')); clock.adv(2_000); clock.adv(30_000);   // 저장 · 내보냄
      clock.adv(5_000);
      for (let i = 0; i < postN; i += 1) osStore.upsertOs(gvm('vc-a', `w${i}`), ROCKY('9.3'));
      osStore.upsertOs(gvm('vc-a', 'a'), ROCKY('9.45')); clock.adv(2_000);      // 내보낸 뒤 DB 에만 — 내보내기 전에 종료
      assert.equal(Number(rowOf('vc-a:a')?.wt), LIM, '시험 전제 — 표지가 한도에 붙었다');
      crashNow(); clock.adv(60_000); loseDb(); osStore.getOsResults();         // P3 — DB 못 엶(JSON 모드)
      assert.equal(osStore.osStoreMode(), 'json');
      osStore.upsertOs(gvm('vc-a', 'a'), ROCKY('9.5')); clock.adv(2_000); clock.adv(60_000);
      osStore._resetOsStore(); dbBack(); osStore.getOsResults();                // 다시 기동 — DB 가 돌아왔다
      assert.equal(osStore.getScanInfo('vc-a:a')?.osVersion, '9.5', `postN=${postN}: 한도에서 JSON 모드로 쓴 것이 내보낸 뒤 DB 에만 쓴 앞선 행에 졌다`);
    }
  } finally { clock.reset(); unq(); endTimers(); }
});

test('73 읽지 못해 미룬 동안 저장이 잇달아 실패한 뒤 디스크가 풀리면 — 새 결과는 다음 묶음 저장(2초)에 DB 로: 미룬 동안은 폴백이 없으니 늘린 간격(최대 80초)을 쓰지 않는다(반증 7회차 S5)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const unq = quietOn();
  let undoRead = null;
  try {
    fresh(); clock.set(0);
    osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'a'), RHEL94); clock.adv(2_000); clock.adv(30_000);
    crashNow(); clock.adv(10_000);
    undoRead = jsonReadFails(); osStore.getOsResults();                      // 기동 — 파일 읽기 오류(DB 모드 · 미룸)
    assert.equal(osStore.osStoreStatus().importPending, true);
    osDb().db.exec(BOOM);                                                    // 디스크 가득
    osStore.upsertOs(gvm('vc-a', 'a'), ROCKY('9.3')); clock.adv(2_000);       // 1회 실패
    clock.adv(10_000); clock.adv(20_000); clock.adv(40_000); clock.adv(1_000); // 2 · 3 · 4회 실패
    osDb().db.exec('DROP TRIGGER boom');                                     // 디스크가 풀림
    osStore.upsertOs(gvm('vc-a', 'n'), ROCKY('9.5')); clock.adv(2_000);
    assert.equal(rowOf('vc-a:n')?.os, ROCKY('9.5').os, '미룬 동안(폴백 없음) 디스크가 풀렸는데 새 결과를 늘린 간격 동안 메모리에만 두었다');
    assert.equal(rowOf('vc-a:a')?.os, ROCKY('9.3').os);
    crashNow(); undoRead(); undoRead = null; osStore.getOsResults();
    assert.equal(osStore.getScanInfo('vc-a:n')?.os, ROCKY('9.5').os);
    assert.equal(osStore.getScanInfo('vc-a:a')?.os, ROCKY('9.3').os);
  } finally { undoRead?.(); clock.reset(); unq(); endTimers(); }
});

test('74 내보내기의 미룬 들여오기 트랜잭션이 실패하면 — 기동과 같이 그 병합을 얹고 저장이 늘린 간격으로 다시 쓴다: 30초마다 통째로 다시 들여오지 않는다(반증 7회차 S6)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const unq = quietOn();
  let undoRead = null;
  const N = 200;
  try {
    fresh(); clock.set(0);
    osStore.getOsResults();
    for (let i = 0; i < N; i += 1) osStore.upsertOs(gvm('vc-a', `v${i}`), RHEL94);
    clock.adv(2_000); clock.adv(30_000);
    osDb().db.exec(BOOM);
    for (let i = 0; i < N; i += 1) osStore.upsertOs(gvm('vc-a', `v${i}`), ROCKY('9.4'));
    clock.adv(2_000);                                                        // 폴백이 파일에 N행
    osDb().db.exec('DROP TRIGGER boom'); crashNow(); clock.adv(60_000);
    undoRead = jsonReadFails(); osStore.getOsResults(); undoRead(); undoRead = null;   // 기동 — 미룸(DB 모드) · 그 뒤 파일은 읽힌다
    assert.equal(osStore.osStoreStatus().importPending, true);
    const x = osDb(); const up0 = x.st.guestUpsert; let calls = 0; let fail = true;
    x.st.guestUpsert = { run: (...a) => { calls += 1; if (fail && calls % N === 0) throw Object.assign(new Error('database or disk is full(시험)'), { errcode: 13 }); return up0.run(...a); } };
    let bursts = 0;
    for (let t = 0; t < 600_000; t += 1_000) { const c0 = calls; clock.adv(1_000); if (calls !== c0) bursts += 1; }
    assert.equal(calls, bursts * N, `시도마다 트랜잭션 하나(N행)여야 한다 — 얹을 때 같은 파일을 다시 들여왔다(${calls} ≠ ${bursts}×${N} · 변이 S6c)`);
    assert.equal(osStore.osStoreStatus().importPending, false, '들여오기 트랜잭션이 실패했는데 그 병합을 얹지 않았다');
    assert.equal(osStore.getScanInfo('vc-a:v0')?.os, ROCKY('9.4').os);
    assert.ok(bursts <= 12, `10분 동안 DB 쓰기 시도 ${bursts}회 — 늘린 간격(10 · 20 · 40 · 80초)을 따르지 않았다(예전: 30초마다 통째로 다시 들여옴 = 20회)`);
    fail = false; clock.adv(80_000);
    assert.equal(rowOf('vc-a:v0')?.os, ROCKY('9.4').os, '풀린 뒤 얹은 것을 저장하지 않았다');
    crashNow(); osStore.getOsResults();
    assert.equal(osStore.getScanInfo(`vc-a:v${N - 1}`)?.os, ROCKY('9.4').os);
    assert.equal(flaggedRows(), 0); assert.equal(metaOf('pend_file') || '', '');
  } finally { undoRead?.(); clock.reset(); unq(); endTimers(); }
});

test('75 저장 실패가 이어지는 동안 새 결과가 잇달아 와도 — 폴백 JSON 은 10초에 한 번까지만 통째로 다시 쓰고(main 과 같게), 마지막 결과도 그 간격 안에 파일에 있다(반증 7회차 S1)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const unq = quietOn();
  const ren0 = fs.renameSync;
  let writes = 0;
  try {
    fresh(); clock.set(0);
    osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'a'), RHEL94); clock.adv(2_000); clock.adv(30_000);
    const x = osDb(); const up0 = x.st.guestUpsert;
    x.st.guestUpsert = { run: () => { throw Object.assign(new Error('database or disk is full(시험)'), { errcode: 13 }); } };
    osStore.upsertOs(gvm('vc-a', 'a'), ROCKY('9.3')); clock.adv(2_000);      // 첫 실패(폴백)
    fs.renameSync = function (from, to) { if (String(to) === JSON_FILE()) writes += 1; return ren0.call(this, from, to); };
    for (let i = 0; i < 120; i += 1) { osStore.upsertOs(gvm('vc-a', `n${i}`), ROCKY('9.5')); clock.adv(1_000); }   // 120초 동안 1초마다 새 결과
    assert.ok(writes <= 14, `120초 동안 폴백 JSON 을 ${writes}번 통째로 다시 썼다(묶음마다 — main 은 10초에 한 번 = 12회)`);
    clock.adv(12_000);
    assert.equal(JSON.parse(fs.readFileSync(JSON_FILE(), 'utf8'))['vc-a:n119']?.os, ROCKY('9.5').os, '마지막 결과가 간격 + 묶음 안에 폴백 파일에 없다(R36)');
    fs.renameSync = ren0; x.st.guestUpsert = up0;
    crashNow(); osStore.getOsResults();
    assert.equal(osStore.getScanInfo('vc-a:n119')?.os, ROCKY('9.5').os);
    assert.equal(osStore.getScanInfo('vc-a:a')?.os, ROCKY('9.3').os);
  } finally { fs.renameSync = ren0; clock.reset(); unq(); endTimers(); }
});

test('76 저장 실패 동안 폴백 쓰기 간격(10초) 안에 종료하면 — 종료 직전 저장은 간격을 기다리지 않고 마지막 결과를 폴백 JSON 에 쓴다(R8 · S1 고침의 경계 · 이 파일에서 runExitFlush 는 이것 하나)', { skip: SECOND_IN_PROCESS ? '격리를 끈 한 프로세스 실행 — 종료 저장은 프로세스에 한 번이라 두 번째 판에서는 돌 수 없다' : false }, () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const unq = quietOn();
  try {
    fresh(); clock.set(0);
    osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'a'), RHEL94); clock.adv(2_000); clock.adv(30_000);
    const x = osDb(); const up0 = x.st.guestUpsert;
    x.st.guestUpsert = { run: () => { throw Object.assign(new Error('database or disk is full(시험)'), { errcode: 13 }); } };
    osStore.upsertOs(gvm('vc-a', 'a'), ROCKY('9.3')); clock.adv(2_000);      // 첫 실패 — 폴백을 쓰고 10초 간격이 시작된다
    osStore.upsertOs(gvm('vc-a', 'z'), ROCKY('9.6'));                          // 간격 안의 새 결과 — 묶음(2초) 전에 종료
    assert.equal(runExitFlush('시험').skipped, false);
    assert.equal(JSON.parse(fs.readFileSync(JSON_FILE(), 'utf8'))['vc-a:z']?.os, ROCKY('9.6').os, '종료 직전 저장이 폴백 간격을 기다려 마지막 결과를 쓰지 않았다');
    x.st.guestUpsert = up0;
    crashNow(); osStore.getOsResults();
    assert.equal(osStore.getScanInfo('vc-a:z')?.os, ROCKY('9.6').os);
  } finally { clock.reset(); unq(); endTimers(); }
});

test('77 옛 판이 남긴 내보내기 표지(내보낸 시각 · 순번 없음)가 지금보다 앞서도 — 그 뒤 저장이 실패해 폴백 파일에만 남긴 결과를 다음 기동이 거르지 않는다: DB 를 열 때 그 표지 위로 바닥을 올린다(변이 Q3)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const unq = quietOn();
  try {
    fresh(); clock.set(0);
    osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'keep'), RHEL94); clock.adv(2_000); clock.adv(30_000);
    const db = osDb().db;                                                    // 옛 판의 표지 — 내보낸 시각(행들의 시도 시각보다 나중) · 순번 칸 없음
    db.prepare('UPDATE os_meta SET v=? WHERE k=?').run(String(Date.now() + 3_600_000), 'json_imported_at');
    db.prepare('DELETE FROM os_meta WHERE k IN (?, ?)').run('json_export_sq', 'json_hash');
    crashNow(); osStore.getOsResults();                                      // P2 — 시계는 그 표지보다 1시간 앞서 있지 않다
    osDb().db.exec(BOOM);
    osStore.upsertOs(gvm('vc-a', 'v'), ROCKY('9.5')); clock.adv(2_000);      // 저장 실패 → 폴백 파일에만
    osDb().db.exec('DROP TRIGGER boom');
    crashNow(); osStore.getOsResults();                                      // P3 — 들여온다
    assert.equal(osStore.getScanInfo('vc-a:v')?.os, ROCKY('9.5').os, '옛 판의 앞선 내보내기 표지 아래로 쓴 결과를 다음 기동이 걸렀다');
  } finally { clock.reset(); unq(); endTimers(); }
});

test('78 지우는 저장이 파일을 먼저 쓰고 흡수했다고 적었으면 — 그 뒤 바뀐 것이 없는 동안 내보내기가 같은 파일을 다시 쓰지 않는다(R8 S3 의 비용 — 30초 뒤 내보내기를 앞당긴 것 · 변이 S3d)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const unq = quietOn();
  try {
    fresh(); clock.set(0);
    osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'keep'), RHEL94); osStore.upsertOs(gvm('vc-a', 'v'), RHEL94);
    clock.adv(2_000); clock.adv(30_000);                                      // 저장 · 내보냄
    pruneTo(['keep']); clock.adv(2_000);                                      // 지우는 저장 — 파일을 먼저 쓴다
    const id1 = fs.statSync(JSON_FILE(), { bigint: true });
    assert.equal(JSON.parse(fs.readFileSync(JSON_FILE(), 'utf8'))['vc-a:v'], undefined);
    clock.adv(31_000); clock.adv(31_000);                                     // 바뀐 것 없음 — 내보내기 타이머가 남았어도 다시 쓰지 않는다
    const id2 = fs.statSync(JSON_FILE(), { bigint: true });
    assert.ok(id2.ino === id1.ino && id2.mtimeNs === id1.mtimeNs, '지우는 저장이 쓰고 흡수했다고 적은 파일을 내보내기가 30초 뒤 통째로 다시 썼다');
  } finally { clock.reset(); unq(); endTimers(); }
});

/*
 * 79~87 — 반증 8회차(T1 · T2 · T3)와 변이 13회차 생존(R17 · S3e · S3c · F4 · B10 · R24 · N1e · N1b)을 시험으로(R9).
 *   79 · 80 · 81 은 e622ae68(R8 끝)에서 실패한다(A/B — docs/rules/vcenter.md R9). 파일 시계는 모의 시계에 맞춘다(touchAsClock — 운영에서는 같은 시계).
 */
/** JSON 파일을 쓸 때마다(원자 쓰기의 rename 뒤) 파일 수정 시각을 모의 시계로 · 쓴 횟수를 센다 — 되돌리는 함수와 횟수를 준다. */
function fileClock() {
  const ren0 = fs.renameSync; const c = { writes: 0 };
  fs.renameSync = function (from, to) { const r = ren0.call(this, from, to); if (String(to) === JSON_FILE()) { c.writes += 1; touchAsClock(); } return r; };
  c.undo = () => { fs.renameSync = ren0; };
  return c;
}
const LIM79 = 8.64e15;
/** 파일에 한도 표지 레코드(p — 손상 · 손으로 고친 값)를 넣고 다시 기동해 들여온다(바닥이 한도에 오른다). */
function poisonLim(sq = 0) {
  const j = JSON.parse(fs.readFileSync(JSON_FILE(), 'utf8')); const t = Date.now(); const any = Object.keys(j).find((k) => k);
  j['vc-a:p'] = { ...j[any], vmId: 'vc-a:p', vmName: 'p', vcenterId: 'vc-a', at: t, okAt: t, wt: LIM79, sq, owt: LIM79, osq: sq };
  fs.writeFileSync(JSON_FILE(), JSON.stringify(j)); touchAsClock();
  clock.adv(5_000); crashNow(); osStore.getOsResults();
}

test('79 바닥 근거를 지닌 유일한 레코드(미래 · 한도 표지)를 지운 뒤 다음 프로세스가 DB 없이(JSON 모드) 그 VM 을 다시 조회해도 — 다음 기동이 그 결과를 거르지 않는다: 파일에 바닥 칸(이 프로세스가 아는 가장 큰 표지)을 싣는다(반증 8회차 T1)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const unq = quietOn();
  const fc = fileClock();
  try {
    for (const kind0 of ['ahead', 'lim']) for (const [sl, noSide] of SIDES) {
      const kind = `${kind0} · ${sl}`;
      fresh(); if (noSide) blockSide(); clock.set(0);
      osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'keep'), RHEL94); osStore.upsertOs(gvm('vc-a', 'f'), RHEL94);
      clock.adv(2_000); clock.adv(30_000);
      const j = JSON.parse(fs.readFileSync(JSON_FILE(), 'utf8')); const w = kind0 === 'lim' ? LIM79 : Date.now() + 3_600_000;   // 다른 기계 · 시계가 1시간 앞섰던 때 · 한도(손상)
      const q = kind0 === 'lim' ? 1e15 : 1;   // 한도면 순번이 시계 노릇 — 지금(ms)보다 큰 순번이면 파일 수정 시각으로는 덮지 못한다(바닥 칸의 순번만이 근거 · 변이 T1c)
      j['vc-a:f'] = { ...j['vc-a:f'], os: ROCKY('9.3').os, osVersion: '9.3', wt: w, sq: q, owt: w, osq: q };
      fs.writeFileSync(JSON_FILE(), JSON.stringify(j)); touchAsClock();
      clock.adv(5_000); crashNow(); osStore.getOsResults();                    // 들여온다 — 바닥이 그 표지 위로
      assert.equal(osStore.getScanInfo('vc-a:f')?.osVersion, '9.3', `${kind}: 시험 전제 — 들여왔다`);
      clock.adv(20_000);
      pruneTo(['keep']); clock.adv(2_000);                                     // f 지움 — 삭제 표지는 그 표지 위 · 지우는 저장이 쓴 파일에는 f 가 없다
      const g = osDb().db.prepare('SELECT wt FROM vm_os_guest_gone WHERE vm_id=?').get('vc-a:f');
      assert.ok(g && Number(g.wt) >= w, `${kind}: 시험 전제 — 삭제 표지가 그 표지 위`);
      const fl = JSON.parse(fs.readFileSync(JSON_FILE(), 'utf8'));
      assert.equal(fl['vc-a:f'], undefined);
      assert.equal(Object.values(fl).filter((v) => typeof v.ff === 'string').length, 1, `${kind}: 파일의 첫 레코드에 바닥 칸(ff)이 없다`);
      assert.ok(Object.entries(fl).every(([k, v]) => k && v && typeof v === 'object' && !Array.isArray(v)), `${kind}: 레코드가 아닌 키가 있다 — v3.68.0 이하는 모든 키를 VM 으로 읽는다(반증 9회차 U1)`);
      crashNow(); clock.adv(10_000);                                           // 시계는 뒤로 가지 않는다
      loseDb(); osStore.getOsResults();
      assert.equal(osStore.osStoreMode(), 'json');
      osStore.upsertOs(gvm('vc-a', 'f'), ROCKY('9.5')); clock.adv(2_000);      // f 가 다시 나타나 조회됨(JSON 모드)
      clock.adv(60_000);
      osStore._resetOsStore(); dbBack(); osStore.getOsResults();               // 다음 기동 — DB 가 돌아왔다
      assert.equal(osStore.getScanInfo('vc-a:f')?.osVersion, '9.5', `${kind}: 지운 뒤 다시 조회한 결과를 DB 에만 있던 (앞선) 삭제 표지로 걸렀다`);
      assert.ok(osStore.getScanInfo('vc-a:keep'));
    }
  } finally { fc.undo(); clock.reset(); unq(); endTimers(); }
});

test('80 표지 한도에서 — 내보낸 직후(1초 안) DB 에만 쓴 행이 있고 다음 프로세스가 DB 없이 시계가 뒤로 간 채 그 VM 을 다시 조회해도 그 결과가 이긴다: 파일 수정 시각(+1초)도 순번 바닥이다(한도 밖과 같게 · 반증 8회차 T2)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const unq = quietOn();
  const fc = fileClock();
  try {
    fresh(); clock.set(0);
    osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'a'), RHEL94); osStore.upsertOs(gvm('vc-a', 'b'), RHEL94);
    clock.adv(2_000); clock.adv(30_000);
    poisonLim();                                                             // 바닥이 한도(순번이 시계)
    osStore.upsertOs(gvm('vc-a', 'b'), ROCKY('9.3')); clock.adv(2_000); clock.adv(30_000);   // 저장 · 내보냄(파일 수정 시각 = 지금)
    clock.adv(500);
    osStore.upsertOs(gvm('vc-a', 'a'), ROCKY('9.45')); clock.adv(2_000);     // 내보낸 지 0.5초 뒤의 결과 — DB 에만(내보내기 전에 종료)
    assert.equal(Number(rowOf('vc-a:a')?.wt), LIM79, '시험 전제 — 한도');
    crashNow(); clock.adv(10_000); clock.set(clock.off - 15_000);            // 시계가 15초 뒤로
    loseDb(); osStore.getOsResults();
    assert.equal(osStore.osStoreMode(), 'json');
    osStore.upsertOs(gvm('vc-a', 'a'), ROCKY('9.5')); clock.adv(2_000); clock.adv(60_000);
    osStore._resetOsStore(); dbBack(); osStore.getOsResults();
    assert.equal(osStore.getScanInfo('vc-a:a')?.osVersion, '9.5', '한도에서 JSON 모드로 쓴 것이 파일 수정 시각(+1초) 안에 DB 에만 쓴 앞선 행에 졌다(한도 밖에서는 이긴다)');
  } finally { fc.undo(); clock.reset(); unq(); endTimers(); }
});

test('81 지우는 저장이 파일을 먼저 쓰고 흡수했다고 적었으면 — 걸려 있던 내보내기도 · 지움이 쌓인 채 울린 내보내기도 그 파일을 다시 쓰지 않는다(반증 8회차 T3 · 변이 S3e)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const unq = quietOn();
  const fc = fileClock();
  try {
    for (const when of ['before', 'during']) {
      fresh(); clock.set(0);
      osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'keep'), RHEL94); osStore.upsertOs(gvm('vc-a', 'v'), RHEL94);
      clock.adv(2_000); clock.adv(30_000);                                    // 저장 · 내보냄
      osStore.upsertOs(gvm('vc-a', 'keep'), ROCKY('9.3')); clock.adv(2_000);  // 저장 — 내보내기가 30초 뒤로 걸린다
      fc.writes = 0;
      if (when === 'before') { clock.adv(5_000); pruneTo(['keep']); clock.adv(2_000); }   // 그 내보내기 전에 지우는 저장(파일을 먼저 씀)
      else { clock.adv(29_000); pruneTo(['keep']); clock.adv(3_000); }                    // 지움이 쌓인 채(묶음 2초 전) 내보내기가 먼저 울린다 — 그 안의 저장이 파일을 쓴다
      assert.equal(JSON.parse(fs.readFileSync(JSON_FILE(), 'utf8'))['vc-a:v'], undefined);
      clock.adv(31_000); clock.adv(31_000);
      assert.equal(fc.writes, 1, `${when}: 지우는 저장이 쓰고 흡수했다고 적은 파일을 내보내기가 다시 썼다(${fc.writes}회 — 3만 VM 이면 한 번 약 100ms)`);
      assert.equal(metaOf('json_hash'), createHash('sha256').update(fs.readFileSync(JSON_FILE())).digest('hex'));
      crashNow(); osStore.getOsResults();
      assert.equal(osStore.getScanInfo('vc-a:keep')?.osVersion, '9.3'); assert.equal(osStore.getScanInfo('vc-a:v'), null);
    }
  } finally { fc.undo(); clock.reset(); unq(); endTimers(); }
});

test('82 내보내기의 미룬 들여오기 트랜잭션이 실패해 얹었으면 — 그것을 DB 에 쓰기 전에는 파일을 써 흡수했다고 적지 않는다: 그 사이 비정상 종료해도 다음 기동이 그 파일을 다시 들여온다(변이 R17)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const unq = quietOn();
  let undoRead = null;
  try {
    fresh(); clock.set(0);
    osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'keep'), RHEL94); osStore.upsertOs(gvm('vc-a', 'f1'), RHEL94);
    clock.adv(2_000); clock.adv(30_000);
    osDb().db.exec(BOOM); osStore.upsertOs(gvm('vc-a', 'f1'), ROCKY('9.4')); clock.adv(2_000);   // 저장 실패 → f1 Rocky 는 폴백 파일에만
    osDb().db.exec('DROP TRIGGER boom'); crashNow(); clock.adv(60_000);
    undoRead = jsonReadFails(); osStore.getOsResults(); undoRead(); undoRead = null;   // 기동 — 읽기 오류로 미룸(DB 모드) · 그 뒤 파일은 읽힌다
    assert.equal(osStore.osStoreStatus().importPending, true);
    osDb().db.exec(BOOM_F1);                                                 // f1 행 쓰기만 실패(디스크 가득) — 내보내기 표지(os_meta)는 쓰인다
    clock.adv(30_000);                                                       // 내보내기 → 미룬 들여오기 트랜잭션 실패 → 얹음
    assert.equal(osStore.getScanInfo('vc-a:f1')?.os, ROCKY('9.4').os, '시험 전제 — 얹었다');
    assert.notEqual(metaOf('json_hash'), createHash('sha256').update(fs.readFileSync(JSON_FILE())).digest('hex'), '얹은 것을 DB 에 쓰기 전에 파일을 쓰고 흡수했다고 적었다');
    crashNow(); osDb().db.exec('DROP TRIGGER boomf1'); osStore.getOsResults();   // 저장 전에 비정상 종료 → 디스크 풀림 · 다시 기동
    assert.equal(osStore.getScanInfo('vc-a:f1')?.os, ROCKY('9.4').os, '얹은 것을 저장하기 전에 흡수했다고 적어 다시 기동하자 잃었다');
  } finally { undoRead?.(); clock.reset(); unq(); endTimers(); }
});

test('83 저장이 다시 성공하면 폴백 쓰기 간격도 끝난다 — 곧이어 다시 실패하면 그 결과를 곧바로 폴백 JSON 에 쓴다(간격이 남아 최대 10초 메모리에만 두지 않는다 · 변이 F4)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const unq = quietOn();
  try {
    fresh(); clock.set(0);
    osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'a'), RHEL94); clock.adv(2_000); clock.adv(30_000);
    const x = osDb(); const up0 = x.st.guestUpsert;
    const fail = () => { x.st.guestUpsert = { run: () => { throw Object.assign(new Error('database or disk is full(시험)'), { errcode: 13 }); } }; };
    fail();
    osStore.upsertOs(gvm('vc-a', 'a'), ROCKY('9.3')); clock.adv(2_000);      // 1회 실패 — 폴백(10초 간격 시작) · 다시 시도 10초 뒤
    clock.adv(5_000); osStore.upsertOs(gvm('vc-a', 'b'), ROCKY('9.3')); clock.adv(2_000);   // 간격 안 — 간격 끝에 쓴다
    x.st.guestUpsert = up0;
    clock.adv(3_000);                                                        // 간격 끝 폴백(b) · 다시 시도 — 성공
    assert.equal(rowOf('vc-a:b')?.os, ROCKY('9.3').os, '시험 전제 — 다시 성공');
    fail();
    osStore.upsertOs(gvm('vc-a', 'c'), ROCKY('9.6')); clock.adv(2_000);      // 성공 1초 뒤 다시 실패
    assert.equal(JSON.parse(fs.readFileSync(JSON_FILE(), 'utf8'))['vc-a:c']?.os, ROCKY('9.6').os, '성공 전의 폴백 간격이 남아 새 실패의 결과를 폴백 JSON 에 곧바로 쓰지 않았다');
    x.st.guestUpsert = up0;
  } finally { clock.reset(); unq(); endTimers(); }
});

test('84 읽지 못해 미룬 동안 저장이 잇달아 실패해도 — 다시 시도 타이머는 하나다: 실패마다 타이머가 늘어 DB 시도가 불어나지 않는다(변이 B10)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const unq = quietOn();
  let undoRead = null;
  try {
    fresh(); clock.set(0);
    osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'a'), RHEL94); clock.adv(2_000); clock.adv(30_000);
    crashNow(); clock.adv(10_000);
    undoRead = jsonReadFails(); osStore.getOsResults();                      // 미룸(DB 모드) — 늘린 간격을 쓰지 않고 저장마다 DB 를 시도한다(S5)
    const x = osDb(); let calls = 0;
    x.st.guestUpsert = { run: () => { calls += 1; throw Object.assign(new Error('database or disk is full(시험)'), { errcode: 13 }); } };
    for (let i = 0; i < 24; i += 1) { osStore.upsertOs(gvm('vc-a', `n${i}`), ROCKY('9.5')); clock.adv(5_000); }   // 120초 동안 5초마다 새 결과
    clock.adv(120_000);                                                      // 그 뒤 조용한 2분 — 늘린 간격(최대 80초)대로만
    assert.ok(calls <= 30, `DB 시도 ${calls}회 — 실패마다 다시 시도 타이머가 하나씩 남아 시도가 불어났다(저장 24회 + 늘린 간격 몇 회여야 한다)`);
  } finally { undoRead?.(); clock.reset(); unq(); endTimers(); }
});

test('85 지우는 저장의 트랜잭션이 실패하면 먼저 쓴 파일이 곧 폴백이다 — 같은 내용을 다시 쓰지 않는다(변이 S3c) · DB 로 옮기며 얹었으면 그 오류를 상태에 남긴다(변이 R24)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const unq = quietOn();
  const fc = fileClock();
  try {
    fresh(); clock.set(0);
    osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'keep'), RHEL94); osStore.upsertOs(gvm('vc-a', 'v'), RHEL94);
    clock.adv(2_000); clock.adv(30_000);
    const x = osDb(); const del0 = x.st.guestDel;
    x.st.guestDel = { run: () => { throw Object.assign(new Error('database or disk is full(시험)'), { errcode: 13 }); } };
    fc.writes = 0;
    pruneTo(['keep']); clock.adv(2_000);                                     // 지우는 저장 — 파일을 먼저 쓰고 트랜잭션은 실패
    assert.equal(fc.writes, 1, `지우는 저장이 먼저 쓴 파일을 실패 폴백이 같은 내용으로 다시 썼다(${fc.writes}회)`);
    assert.equal(JSON.parse(fs.readFileSync(JSON_FILE(), 'utf8'))['vc-a:v'], undefined);
    x.st.guestDel = del0;
    // R24 — JSON 모드에서 DB 로 옮길 때 들여오기 트랜잭션이 실패해 얹었으면 상태에 그 오류가 남는다(그 얹은 것의 저장이 실패하기 전에도)
    fresh(); clock.set(0);
    osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'keep'), RHEL94); osStore.upsertOs(gvm('vc-a', 'f1'), RHEL94);
    clock.adv(2_000); clock.adv(30_000);
    osDb().db.exec(BOOM); osStore.upsertOs(gvm('vc-a', 'f1'), ROCKY('9.4')); clock.adv(2_000);
    osDb().db.exec('DROP TRIGGER boom');
    loseDb(); osStore.getOsResults(); assert.equal(osStore.osStoreMode(), 'json');
    osStore.upsertOs(gvm('vc-a', 'j'), ROCKY('9.6')); clock.adv(2_000);      // JSON 모드 저장
    dbBack(); osDb().db.exec(BOOM_F1); osStore._osStoreRetryNow();
    osStore.getScanInfo('vc-a:j');                                           // 읽기 입구 → 옮기기(들여오기 트랜잭션 실패 → 얹음) — 그 얹은 것의 저장(2초 뒤)이 오류를 다시 적기 전에 본다
    assert.equal(osStore.osStoreMode(), 'db', '시험 전제 — 옮겼다');
    assert.equal(osStore.getScanInfo('vc-a:f1')?.os, ROCKY('9.4').os, '시험 전제 — 얹었다');
    assert.ok(osStore.osStoreStatus().lastError, '옮기며 얹었는데(들여오기 트랜잭션 실패) 상태의 오류를 지웠다');
    osDb().db.exec('DROP TRIGGER boomf1');
  } finally { fc.undo(); clock.reset(); unq(); endTimers(); }
});

test('86 표지 한도에서 시계가 뒤로 간 채 DB 로 다시 기동해도 — 바닥 순번은 내보내기 표지 · 삭제 표지의 순번 위다: 그 뒤 DB 없이 쓴 결과를 다음 기동이 거르지 않는다(변이 N1e · N1d 는 등가 — 내보내기 표지 이하의 레코드는 모두 행이라 DB 를 열 때 행의 가장 큰 표지가 덮는다)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const unq = quietOn();
  const fc = fileClock();
  try {
    for (const via of ['mark', 'tomb']) {
      fresh(); clock.set(0);
      osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'a'), RHEL94); osStore.upsertOs(gvm('vc-a', 'b'), RHEL94); osStore.upsertOs(gvm('vc-a', 'v'), RHEL94);
      clock.adv(2_000); clock.adv(30_000);
      poisonLim();
      if (via === 'mark') { osStore.upsertOs(gvm('vc-a', 'a'), ROCKY('9.3')); clock.adv(2_000); clock.adv(30_000); }   // 내보내기 표지 = (한도, 지금)
      else { clock.adv(10_000); pruneTo(['a', 'b', 'p']); clock.adv(2_000); }                                          // 삭제 표지 = (한도, 지금)
      const id = via === 'mark' ? 'vc-a:b' : 'vc-a:v';
      crashNow(); clock.adv(5_000); clock.set(clock.off - 120_000);            // 시계가 2분 뒤로 — DB 로 다시 기동(같은 파일이라 읽지 않는다)
      osStore.getOsResults(); assert.equal(osStore.osStoreMode(), 'db');
      osStore.upsertOs(gvm('vc-a', id.slice(5)), ROCKY('9.4')); clock.adv(2_000); clock.adv(30_000);   // 저장 · 내보냄
      crashNow(); clock.adv(5_000); loseDb(); osStore.getOsResults();          // DB 없이(JSON 모드)
      assert.equal(osStore.osStoreMode(), 'json');
      osStore.upsertOs(gvm('vc-a', id.slice(5)), ROCKY('9.5')); clock.adv(2_000); clock.adv(60_000);
      osStore._resetOsStore(); dbBack(); osStore.getOsResults();
      assert.equal(osStore.getScanInfo(id)?.osVersion, '9.5', `${via}: 한도에서 시계가 뒤로 간 뒤 DB 없이 쓴 결과를 다음 기동이 ${via === 'mark' ? '내보내기 표지' : '삭제 표지'} 아래로 보고 걸렀다`);
    }
  } finally { fc.undo(); clock.reset(); unq(); endTimers(); }
});

test('87 손상 · 조작한 한도 레코드의 순번이 따라갈 한도(2^52)를 넘으면 — 따라가지 않는다: 그 뒤 쓴 표지가 안전한 정수를 넘지 않는다(넘으면 읽을 때 순번을 잃는다 · 남긴 것 · 변이 N1b)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const unq = quietOn();
  try {
    fresh(); clock.set(0);
    osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'a'), RHEL94); clock.adv(2_000); clock.adv(30_000);
    poisonLim(2 ** 53 - 2);
    for (const r of ['a', 'b', 'c']) osStore.upsertOs(gvm('vc-a', r), ROCKY('9.4'));
    clock.adv(2_000);
    const rows = osDb().db.prepare('SELECT vm_id, sq, ok_sq FROM vm_os_guest').all();
    for (const r of rows) assert.ok(Number.isSafeInteger(r.sq) && Number.isSafeInteger(r.ok_sq), `${r.vm_id}: 순번 ${r.sq} · ${r.ok_sq} — 안전한 정수를 넘어 쓰지 못했다(없음 = 읽을 때 0 · 'Number(null) === 0' 으로 거르지 않는다)`);
  } finally { clock.reset(); unq(); endTimers(); }
});

/*
 * 88~91 — 반증 10회차 U2(R10 이 만든 퇴행 — 레코드가 없는 파일에는 첫 레코드 칸 ff 를 실을 곳이 없다)와 그 남긴 것 ⑪ · ⑩ 을 시험으로(R11 — 바닥 옆 파일).
 *   88 · 89 · 91 은 b2c9cb62(R10)에서 실패한다(A/B — docs/rules/vcenter.md R11).
 */
const SIDE_FILE = () => `${JSON_FILE()}.floor`;
/** 옆 파일의 바닥 — { wt, sq } 또는 null. */
function sideFloor() {
  let v; try { v = fs.readFileSync(SIDE_FILE(), 'utf8'); } catch { return null; }
  const m = /^(\d{1,16}):(\d{1,16})$/.exec(v);
  return m ? { wt: Number(m[1]), sq: Number(m[2]) } : null;
}
/** 바닥(미래 1시간 · 한도 + 큰 순번)인 f 를 들여온 뒤 정리로 keep 만 남기고(빈 목록이면 모두) 지운다 — f 의 표지 { w, q } 를 준다. */
function floorThenPrune(kind, keep) {
  osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'keep'), RHEL94); osStore.upsertOs(gvm('vc-a', 'f'), RHEL94);
  clock.adv(2_000); clock.adv(30_000);
  const j = JSON.parse(fs.readFileSync(JSON_FILE(), 'utf8')); const w = kind === 'lim' ? LIM79 : Date.now() + 3_600_000;
  const q = kind === 'lim' ? 1e15 : 1;
  j['vc-a:f'] = { ...j['vc-a:f'], os: ROCKY('9.3').os, osVersion: '9.3', wt: w, sq: q, owt: w, osq: q };
  fs.writeFileSync(JSON_FILE(), JSON.stringify(j)); touchAsClock();
  clock.adv(5_000); crashNow(); osStore.getOsResults();
  assert.equal(osStore.getScanInfo('vc-a:f')?.osVersion, '9.3', `${kind}: 시험 전제 — 들여왔다`);
  clock.adv(20_000);
  pruneTo(keep.length ? keep : ['zzz']); clock.adv(2_000);                 // 'zzz' — 그 vCenter 의 목록이 비지 않게(모든 기록을 지운다)
  const g = osDb().db.prepare('SELECT wt, sq FROM vm_os_guest_gone WHERE vm_id=?').get('vc-a:f');
  assert.ok(g && Number(g.wt) >= w, `${kind}: 시험 전제 — 삭제 표지가 그 표지 위`);
  return { w, q, g };
}
/** 다음 프로세스가 DB 없이(JSON 모드) f 를 다시 조회하고, 그다음 기동에서 DB 가 돌아온다 — f 의 버전을 준다. */
function rescanWithoutDbThenBoot(kind) {
  crashNow(); clock.adv(10_000);
  loseDb(); osStore.getOsResults();
  assert.equal(osStore.osStoreMode(), 'json', `${kind}: 시험 전제 — JSON 모드`);
  osStore.upsertOs(gvm('vc-a', 'f'), ROCKY('9.5')); clock.adv(2_000);
  clock.adv(60_000);
  osStore._resetOsStore(); dbBack(); osStore.getOsResults();
  return osStore.getScanInfo('vc-a:f')?.osVersion;
}

test('88 모든 VM 을 지워 파일에 레코드가 없을 때도(바닥 칸을 실을 레코드가 없다) — 바닥이 미래 · 한도면 다음 프로세스가 DB 없이 다시 조회한 결과를 다음 기동이 거르지 않는다: 바닥 옆 파일(반증 10회차 U2 · R10 의 퇴행)', SIDE_ONLY, () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const unq = quietOn();
  const fc = fileClock();
  try {
    for (const kind of ['ahead', 'lim', 'lim-nofile']) {                   // nofile — 빈 파일마저 없어졌다(손으로 지움 · 그 파일을 뺀 복원 — 읽기의 '없음' 경로)
      fresh(); clock.set(0);
      const { g } = floorThenPrune(kind.startsWith('lim') ? 'lim' : kind, []);
      assert.deepEqual(JSON.parse(fs.readFileSync(JSON_FILE(), 'utf8')), {}, `${kind}: 시험 전제 — 레코드가 없는 파일`);
      if (kind.endsWith('nofile')) fs.rmSync(JSON_FILE());
      const sf = sideFloor();
      assert.ok(sf && (sf.wt > Number(g.wt) || (sf.wt === Number(g.wt) && sf.sq >= Number(g.sq))), `${kind}: 옆 파일 바닥 ${JSON.stringify(sf)} 이 삭제 표지 ${g.wt}:${g.sq} 아래다(바닥은 준 표지의 가장 큰 것 — 읽는 쪽이 그 뒤로 올린다)`);
      assert.equal(rescanWithoutDbThenBoot(kind), '9.5', `${kind}: 레코드가 없는 파일 — 다시 조회한 결과를 DB 에만 있던 (앞선) 삭제 표지로 걸렀다`);
    }
  } finally { fc.undo(); clock.reset(); unq(); endTimers(); }
});

test('89 옛 판(표지를 모른다)이 그 사이 JSON 을 다시 써 바닥 칸이 사라져도 — 다음 프로세스가 DB 없이 다시 조회한 결과를 다음 기동이 거르지 않는다: 옆 파일은 옛 판이 건드리지 않는다(R10 남긴 것 ⑪)', SIDE_ONLY, () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const unq = quietOn();
  const fc = fileClock();
  try {
    for (const kind of ['ahead', 'lim']) {
      fresh(); clock.set(0);
      floorThenPrune(kind, ['keep']);
      const fl = JSON.parse(fs.readFileSync(JSON_FILE(), 'utf8'));
      for (const v of Object.values(fl)) { delete v.wt; delete v.sq; delete v.owt; delete v.osq; delete v.ff; }   // 옛 판이 다시 씀(아는 칸만)
      fs.writeFileSync(JSON_FILE(), JSON.stringify(fl)); touchAsClock();
      assert.equal(rescanWithoutDbThenBoot(kind), '9.5', `${kind}: 옛 판이 다시 쓴 파일 — 다시 조회한 결과를 앞선 삭제 표지로 걸렀다`);
      assert.ok(osStore.getScanInfo('vc-a:keep'));
    }
  } finally { fc.undo(); clock.reset(); unq(); endTimers(); }
});

test('90 바닥 옆 파일을 쓰지 못해도(그 자리에 폴더) — JSON 은 그대로 쓰고 경고는 한 번: 결과가 바닥보다 중요하다 · 다시 쓸 수 있게 되면 옆 파일이 돌아온다', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const warns = []; const w0 = console.warn; const l0 = console.log;
  console.warn = (...a) => warns.push(a.join(' ')); console.log = () => {};
  try {
    fresh(); clock.set(0);
    osStore.getOsResults(); crashNow();                                      // DB 를 만들어 둔다(loseDb 가 옮긴다)
    fs.mkdirSync(SIDE_FILE(), { recursive: true });
    loseDb(); osStore.getOsResults();
    assert.equal(osStore.osStoreMode(), 'json');
    osStore.upsertOs(gvm('vc-a', 'a'), RHEL94); clock.adv(2_000);
    osStore.upsertOs(gvm('vc-a', 'b'), RHEL94); clock.adv(2_000);
    const j = JSON.parse(fs.readFileSync(JSON_FILE(), 'utf8'));
    assert.ok(j['vc-a:a'] && j['vc-a:b'], '옆 파일을 쓰지 못해 JSON 도 쓰지 않았다');
    assert.equal(warns.filter((m) => m.includes('.floor')).length, 1, `경고가 한 번이 아니다: ${warns.filter((m) => m.includes('.floor')).length}`);
    fs.rmSync(SIDE_FILE(), { recursive: true, force: true });
    osStore.upsertOs(gvm('vc-a', 'c'), RHEL94); clock.adv(2_000);
    assert.ok(sideFloor(), '다시 쓸 수 있게 된 뒤에도 옆 파일이 없다');
  } finally { console.warn = w0; console.log = l0; clock.reset(); endTimers(); }
});

test('91 지우는 저장의 먼저 쓰기가 실패하고(디스크 가득 — 큰 JSON 만) 트랜잭션은 성공한 뒤 종료해도 — 옆 파일을 먼저 썼으면 다음 프로세스가 DB 없이 다시 조회한 결과를 다음 기동이 거르지 않는다(R8 · R10 남긴 것 ⑩)', SIDE_ONLY, () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const unq = quietOn();
  const fc = fileClock();
  const ren0 = fs.renameSync;
  try {
    for (const kind of ['ahead', 'lim']) {
      fresh(); clock.set(0);
      let full = false;
      fs.renameSync = function (from, to) { if (full && String(to) === JSON_FILE()) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }); return ren0.call(this, from, to); };
      const before = () => { full = true; };
      // floorThenPrune 와 같되 지우기 직전에 JSON 쓰기만 막는다
      osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'keep'), RHEL94); osStore.upsertOs(gvm('vc-a', 'f'), RHEL94);
      clock.adv(2_000); clock.adv(30_000);
      const j = JSON.parse(fs.readFileSync(JSON_FILE(), 'utf8')); const w = kind === 'lim' ? LIM79 : Date.now() + 3_600_000; const q = kind === 'lim' ? 1e15 : 1;
      j['vc-a:f'] = { ...j['vc-a:f'], os: ROCKY('9.3').os, osVersion: '9.3', wt: w, sq: q, owt: w, osq: q };
      fs.writeFileSync(JSON_FILE(), JSON.stringify(j)); touchAsClock();
      clock.adv(5_000); crashNow(); osStore.getOsResults();
      clock.adv(20_000);
      before(); pruneTo(['keep']); clock.adv(2_000);
      const g = osDb().db.prepare('SELECT wt FROM vm_os_guest_gone WHERE vm_id=?').get('vc-a:f');
      assert.ok(g && Number(g.wt) >= w, `${kind}: 시험 전제 — 트랜잭션은 성공(삭제 표지)`);
      assert.equal(JSON.parse(fs.readFileSync(JSON_FILE(), 'utf8'))['vc-a:f']?.osVersion, '9.3', `${kind}: 시험 전제 — JSON 은 지우기 전 그대로`);
      full = false;
      assert.equal(rescanWithoutDbThenBoot(kind), '9.5', `${kind}: JSON 을 쓰지 못한 지우는 저장 뒤 — 다시 조회한 결과를 앞선 삭제 표지로 걸렀다`);
    }
  } finally { fs.renameSync = ren0; fc.undo(); clock.reset(); unq(); endTimers(); }
});

test('92 바닥 근거가 옆 파일에만 있는 채(시계가 앞선 JSON 모드 프로세스가 쓰고 모두 지운 빈 파일) DB 로 기동해 다시 조회해도 — 그 앞선 때 떠 둔 사본을 되돌린 들여오기에 지지 않는다: DB 를 열 때도 옆 파일을 읽는다(반증 11회차 V1)', SIDE_ONLY, () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const unq = quietOn();
  const fc = fileClock();
  try {
    for (const ahead of [3_600_000, 0]) {                                      // 0 — 대조(시계 정상)
      fresh(); clock.set(0);
      osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'keep'), RHEL94); osStore.upsertOs(gvm('vc-a', 'f'), RHEL94);
      clock.adv(2_000); clock.adv(30_000);
      crashNow(); loseDb();                                                    // P1 — DB 를 못 연다(JSON 모드) · 시계가 앞섰다
      clock.set(clock.off + ahead);
      osStore.getOsResults(); assert.equal(osStore.osStoreMode(), 'json');
      osStore.upsertOs(gvm('vc-a', 'f'), ROCKY('9.3')); clock.adv(2_000); clock.adv(2_000);
      const backup = fs.readFileSync(JSON_FILE());                             // 그때 떠 둔 사본(f = 9.3 · 앞선 표지)
      clock.adv(10_000);
      pruneTo(['zzz']); clock.adv(2_000); clock.adv(2_000);                    // 모두 지움 — 레코드 0건 · 바닥은 옆 파일에만
      assert.deepEqual(JSON.parse(fs.readFileSync(JSON_FILE(), 'utf8')), {}, '시험 전제 — 레코드가 없는 파일');
      crashNow(); clock.set(clock.off - ahead + 60_000);                       // 시계 정정 · DB 가 돌아왔다
      dbBack(); osStore.getOsResults(); assert.equal(osStore.osStoreMode(), 'db');   // P2 — DB 모드
      osStore.upsertOs(gvm('vc-a', 'f'), ROCKY('9.5')); clock.adv(2_000); clock.adv(31_000);
      clock.adv(60_000);
      crashNow(); fs.writeFileSync(JSON_FILE(), backup); touchAsClock();       // 사본을 되돌린다
      osStore.getOsResults();                                                  // P3 — DB 모드 들여오기
      assert.equal(osStore.getScanInfo('vc-a:f')?.osVersion, '9.5', `ahead=${ahead}: 먼저 쓴 사본(9.3)이 그 뒤 DB 모드에서 다시 조회한 결과를 이겼다 — DB 기동이 옆 파일의 바닥을 몰랐다`);
    }
  } finally { fc.undo(); clock.reset(); unq(); endTimers(); }
});

test('93 옆 파일 · JSON 자리에 FIFO 가 있어도 — JSON 모드 적재가 멈추지 않는다: 일반 파일만 막힘 없이 연다(반증 11회차 V2 · JSON 자리는 main 부터 같았다)', SIDE_ONLY, (t) => {
  const { execFileSync } = createRequire(import.meta.url)('node:child_process');
  try { execFileSync('mkfifo', ['--version'], { stdio: 'ignore' }); } catch { t.skip('mkfifo 없음'); return; }
  mock.timers.enable({ apis: ['setTimeout'] });
  const unq = quietOn();
  try {
    for (const target of ['side', 'json']) {
      fresh(); clock.set(0);
      osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 'a'), RHEL94); clock.adv(2_000); clock.adv(30_000);
      crashNow();
      const p = target === 'side' ? `${JSON_FILE()}.floor` : JSON_FILE();
      fs.rmSync(p, { force: true }); execFileSync('mkfifo', [p]);
      loseDb();
      const src = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../src/inventory/osStore.js');
      const { spawnSync } = createRequire(import.meta.url)('node:child_process');
      const c = spawnSync(process.execPath, ['--experimental-sqlite', '--no-warnings', '--input-type=module', '-e',
        `const s = await import(${JSON.stringify(src)}); s.getOsResults(); console.log(JSON.stringify({ mode: s.osStoreMode(), pend: s.osStoreStatus().importPending })); process.exit(0);`],
      { env: { ...process.env, CONFIG_DIR: config.configDir }, timeout: 20_000, encoding: 'utf8' });
      if (c.error || c.signal || c.status !== 0) assert.fail(`${target}: JSON 모드 적재가 끝나지 않았다(${c.error?.code === 'ETIMEDOUT' || c.signal ? '20초 시한 — FIFO 에서 멈춤' : String(c.error?.message || c.stderr).slice(0, 200)})`);
      const r = JSON.parse(String(c.stdout).trim().split('\n').pop());
      assert.equal(r.mode, 'json', `${target}: 시험 전제 — JSON 모드`);
      if (target === 'json') {
        assert.equal(r.pend, true, 'JSON 자리의 FIFO 는 읽지 못한 원본 — 들여오기를 미루고 덮지 않는다');
        // 경고가 무엇이 그 자리에 있는지 말한다(ENOTREG 는 errno 가 아니다 — 반증 12회차 D2)
        assert.match(String(c.stderr), /os-inventory\.json 를 읽지 못했습니다\(ENOTREG — 일반 파일이 아님: 이름 있는 파이프\)/, `경고: ${String(c.stderr).slice(0, 300)}`);
      }
      assert.ok(fs.statSync(p).isFIFO(), `${target}: FIFO 를 덮었다`);
      fs.rmSync(p, { force: true });
      dbBack();
    }
  } finally { clock.reset(); unq(); endTimers(); }
});

test('94 바닥 칸(ff)은 첫 레코드에만 싣는다 — 레코드마다 실으면 VM 수만큼 파일이 커진다(약 25바이트 × 5,850): 값은 파일의 어느 레코드 표지보다 작지 않다(R11 변이 T1f)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const unq = quietOn();
  try {
    fresh(); clock.set(0);
    osStore.getOsResults();
    for (const k of ['a', 'b', 'c']) osStore.upsertOs(gvm('vc-a', k), RHEL94);
    clock.adv(2_000); clock.adv(30_000);                                      // 내보낸다
    const j = JSON.parse(fs.readFileSync(JSON_FILE(), 'utf8'));
    const recs = Object.values(j);
    assert.equal(recs.length, 3, '시험 전제 — 레코드 셋');
    assert.equal(recs.filter((v) => 'ff' in v).length, 1, '바닥 칸을 레코드마다 실었다');
    assert.equal(typeof recs[0].ff, 'string', '첫 레코드에 바닥 칸이 없다');
    const [fw, fq] = recs[0].ff.split(':').map(Number);
    for (const v of recs) assert.ok(fw > v.wt || (fw === v.wt && fq >= v.sq), `바닥 칸(${recs[0].ff})이 레코드 표지(${v.wt}:${v.sq})보다 작다`);
  } finally { clock.reset(); unq(); endTimers(); }
});

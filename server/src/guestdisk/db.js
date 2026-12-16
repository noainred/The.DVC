/**
 * guestdisk/db.js — 게스트 디스크 회수 리포트 시계열 DB(v2.459).
 * CONFIG_DIR(또는 config.dbDir)/guest-disk.db. node:sqlite — 없으면 available:false 로 정직하게 보고.
 *
 * 스키마 — '최신 목록/CSV'는 싸게, '추이 차트'는 변경분만(diff-저장):
 *   vm_latest  : VM 1행 = 최신 할당/사용/비율(수집마다 vCenter 단위로 교체). 목록·CSV·회수 순위의 원천.
 *   vm_series  : VM 총 사용/할당의 **변화분만**(첫 관측 + threshold 이상 변할 때). 목록/드릴다운 추이.
 *   part_series: 파티션별 **변화분만**. 파티션 드릴다운 추이.
 *   vm_last / part_last : diff 기준(직전 값). 매 수집 벌크 로드 → 메모리 비교(5,850 VM 쿼리 폭주 방지).
 *
 * 전량 로스터를 매 수집 적재하면 5,850 VM × 파티션 × N회/일 = 수백만 행이 되므로 변화분만 남긴다.
 * PRAGMA WAL + synchronous=NORMAL + busy_timeout(성능 불변조건). 적재는 단일 트랜잭션.
 * prune 는 ts 단독 인덱스로 풀스캔을 피한다(성능 불변조건).
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { openSqlite, withOpenCleanup, createLockRetry } from '../util/sqliteOpen.js';
import { chunkedDelete, createPruneFlight } from '../util/chunkedPrune.js';
import { createYielder } from '../util/timeSlice.js';
import { walWriteTurn, withWalTurn } from '../util/walCheckpointer.js';   // v3.82: 체크포인트 · WAL 다시 시작은 워커 — 주 쓰기는 차례를 기다린다
import { load as loadGuestDiskSettings } from './settings.js';
// v2.599 DB2599-02: 첫 open 잠금은 래치하지 않고 잠시 뒤 다시 연다.
const lockRetry = createLockRetry();

const DB_PATH = process.env.GUESTDISK_DB_PATH
  || path.join(config.dbDir || config.configDir, 'guest-disk.db');

let impl = null;
let ready = null;
let initError = null;

function initSqlite() {
  // eslint-disable-next-line import/no-unresolved
  return withOpenCleanup(() => import('node:sqlite').then(({ DatabaseSync }) => {
    fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
    const db = openSqlite(new DatabaseSync(DB_PATH), { walWorker: true });   // busy_timeout 먼저 · 잠금이면 닫고 던진다 · v3.82 체크포인트는 워커
    // v2.503: DB 파일 권한 0600 — v2.447 감사로 12개 DB 모듈에 일괄 적용된 규약인데
    // 이 파일(v2.459 신규)만 빠져 있었다. 게스트 디스크 사용량은 VM 이름·마운트 경로를 담는다.
    try { fs.chmodSync(DB_PATH, 0o600); } catch { /* */ }
    db.exec(`
      CREATE TABLE IF NOT EXISTS vm_latest (
        vm_id TEXT PRIMARY KEY,
        vcenter_id TEXT NOT NULL,
        vcenter_name TEXT NOT NULL DEFAULT '',
        vm_name TEXT NOT NULL DEFAULT '',
        alloc_gb REAL NOT NULL DEFAULT 0,
        used_gb REAL NOT NULL DEFAULT 0,
        part_count INTEGER NOT NULL DEFAULT 0,
        ts INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_vml_vc ON vm_latest (vcenter_id);
      CREATE TABLE IF NOT EXISTS vm_series (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        vcenter_id TEXT NOT NULL,
        vm_id TEXT NOT NULL,
        ts INTEGER NOT NULL,
        alloc_gb REAL NOT NULL DEFAULT 0,
        used_gb REAL NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_vms_vm_ts ON vm_series (vm_id, ts);
      CREATE INDEX IF NOT EXISTS idx_vms_ts ON vm_series (ts);
      CREATE TABLE IF NOT EXISTS part_series (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        vcenter_id TEXT NOT NULL,
        vm_id TEXT NOT NULL,
        path TEXT NOT NULL,
        ts INTEGER NOT NULL,
        cap_gb REAL NOT NULL DEFAULT 0,
        used_gb REAL NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_ps_vm_path_ts ON part_series (vm_id, path, ts);
      CREATE INDEX IF NOT EXISTS idx_ps_ts ON part_series (ts);
      CREATE TABLE IF NOT EXISTS vm_last (
        vm_id TEXT PRIMARY KEY,
        vcenter_id TEXT NOT NULL,
        alloc_gb REAL NOT NULL DEFAULT 0,
        used_gb REAL NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS part_last (
        vm_id TEXT NOT NULL,
        path TEXT NOT NULL,
        vcenter_id TEXT NOT NULL,
        cap_gb REAL NOT NULL DEFAULT 0,
        used_gb REAL NOT NULL DEFAULT 0,
        PRIMARY KEY (vm_id, path)
      );
      -- v2.749 게스트 파티션 사용률: 파티션별 **이번 수집 값**. part_last 는 diff 기준(변화가 changeThresholdGB 이상일 때만 갱신)이라
      --   현재 사용률의 원천이 될 수 없다(50 GB 파티션에서 1 GB = 2%p). vm_latest 처럼 수집마다 vCenter 단위로 통째 교체한다.
      --   used_gb·cap_gb 가 NULL 이고 unknown=1 이면 여유 공간을 보고하지 않은 파티션(사용률을 모른다 — 0 이 아니다).
      CREATE TABLE IF NOT EXISTS part_latest (
        vm_id TEXT NOT NULL,
        path TEXT NOT NULL,
        vcenter_id TEXT NOT NULL,
        cap_gb REAL,
        used_gb REAL,
        unknown INTEGER NOT NULL DEFAULT 0,
        ts INTEGER NOT NULL,
        PRIMARY KEY (vm_id, path)
      );
      CREATE INDEX IF NOT EXISTS idx_plat_vc ON part_latest (vcenter_id);
    `);
    // v2.631(감사 R2631-01): vm_latest.partial — 이 행이 **부분 합**(여유 공간 미보고 파티션을 뺀 합)인지. 예전 DB 에는 열이 없다.
    //   table_info 로 없을 때만 더한다(v2.603 DB2603-01 — 잠금을 '열 있음' 으로 삼키지 않게 duplicate 만 삼킨다).
    const cols = new Set(db.prepare('PRAGMA table_info(vm_latest)').all().map((c) => c.name));
    // v2.798 part_latest.fs — 파티션 파일 시스템 종류(NTFS·xfs…). 예전 DB 에는 없다 — 없을 때만 더한다(같은 규칙).
    const pcols = new Set(db.prepare('PRAGMA table_info(part_latest)').all().map((c) => c.name));
    if (!pcols.has('fs')) {
      try { db.exec('ALTER TABLE part_latest ADD COLUMN fs TEXT'); } catch (e) { if (!/duplicate column name/i.test(String(e?.message))) throw e; }
    }
    if (!cols.has('partial')) {
      try { db.exec('ALTER TABLE vm_latest ADD COLUMN partial INTEGER NOT NULL DEFAULT 0'); } catch (e) { if (!/duplicate column name/i.test(String(e?.message))) throw e; }
    }
    impl = db;
    return db;
  })).catch((e) => {
    if (lockRetry.onFail(e)) { console.warn(`[guestdisk] ${lockRetry.note()}`); ready = null; impl = null; return null; }
    initError = e; impl = null; return null;
  });
}

export function getDb() {
  if (impl) return Promise.resolve(impl);
  if (!ready && lockRetry.blocked()) return Promise.resolve(null);
  if (!ready) ready = initSqlite();
  return ready;
}

/*
 * v2.749: 수집 커밋 알림 — 한 vCenter 의 수집이 커밋되면(중앙 직접 수집·엣지 수신 둘 다 commitCollection 을 지난다) 등록한 함수를 부른다.
 *   게스트 파티션 사용률 메일('수집이 끝날 때마다'·95% 즉시 알림)이 쓴다. 듣는 쪽의 오류·지연이 수집을 막지 않게 다음 틱에 부르고 예외는 삼켜 로그만 남긴다.
 */
const commitListeners = new Set();
export function onGuestDiskCommitted(fn) { if (typeof fn === 'function') commitListeners.add(fn); return () => commitListeners.delete(fn); }
function emitCommitted(info) {
  for (const fn of commitListeners) {
    setImmediate(() => { Promise.resolve().then(() => fn(info)).catch((e) => console.warn(`[guestdisk] 커밋 알림 처리 실패: ${String(e?.message || e).slice(0, 200)}`)); });
  }
}

export function guestDiskDbStatus() {
  return { available: Boolean(impl), path: DB_PATH, error: initError ? String(initError.message || initError) : (impl ? null : (lockRetry.note() || null)) };
}

/**
 * 최신 행(vm_latest)의 '신선' 경계(ms) — 수집 주기(설정 intervalHours, 기본 12시간) × 3. 부분 합 보류 시한(commitCollection holdMaxMs 기본값)과
 * **같은 값**이다(v2.743 감사 VC-02 — 회수 리포트가 이 경계를 넘긴 행을 '오래된 관측' 으로 밝힌다. 숫자를 따로 두지 않는다).
 */
export function latestHoldMs() {
  let hours = 12;
  try { hours = Number(loadGuestDiskSettings().intervalHours) || 12; } catch { /* 설정 없음 — 기본 */ }
  return Math.max(1, hours) * 3 * 3_600_000;
}

/** 보류 시한 인자 — 양의 유한수만 값이다(null·''·음수는 '기본값 사용'). */
function numHold(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * 한 vCenter 의 수집 결과를 커밋한다(단일 트랜잭션).
 * vms: [{ vmId, vmName, allocGB, usedGB, partCount, parts:[{path,capGB,usedGB}] }]
 */
export async function commitCollection(vcenterId, vcenterName, vms, opts = {}) {
  const db = await getDb();
  if (!db) return { ok: false, reason: 'DB 사용 불가' };
  // v3.82: 쓰기 차례를 먼저 잡고 아래(직전 최신값 읽기 → BEGIN … COMMIT)를 한 동기 구간으로 돈다 — 차례도 그 구간이 끝나면 놓는다.
  return withWalTurn(db, () => commitCollectionSync(db, vcenterId, vcenterName, vms, opts));
}
function commitCollectionSync(db, vcenterId, vcenterName, vms, { ts = Date.now(), changeThresholdGB = 1, holdMaxMs = null } = {}) {
  // 빈 수집 방어: vms 가 비면 DELETE(=이 vCenter latest 전체 삭제)를 건너뛰고 이전 값을 유지한다.
  // 엣지 콜드스타트(morefs 0)·VMware Tools 일시 미보고 주기엔 정상 수집도 빈 배열이 되는데,
  // 그때마다 vm_latest 를 지우면 며칠치 데이터가 blip 1회로 사라져 리포트가 '데이터 없음'으로
  // 오표시된다(정직 원칙: 관측 못 한 것을 '없음'으로 단정하지 않는다 — 오래된 관측이 더 정직).
  // 실제로 VM 이 줄어든 경우(비지 않은 수집)는 아래 DELETE+INSERT 가 사라진 VM 을 정상 제거한다.
  if (!Array.isArray(vms) || vms.length === 0) return { ok: true, vms: 0, vmSeriesRows: 0, partSeriesRows: 0, skippedEmpty: true };
  const thr = Number(changeThresholdGB) || 0;
  // 이 vCenter 의 diff 기준을 벌크 로드(쿼리 폭주 방지).
  const vmLast = new Map();
  for (const r of db.prepare('SELECT vm_id, alloc_gb, used_gb FROM vm_last WHERE vcenter_id=?').all(vcenterId)) vmLast.set(r.vm_id, r);
  const partLast = new Map();
  const knownPaths = new Map(); // vm_id → Set(path) — 이번 수집에 없는 경로를 part_last 에서 지우려고(v2.591 R-G1)
  for (const r of db.prepare('SELECT vm_id, path, cap_gb, used_gb FROM part_last WHERE vcenter_id=?').all(vcenterId)) {
    partLast.set(`${r.vm_id}\u0000${r.path}`, r);
    if (!knownPaths.has(r.vm_id)) knownPaths.set(r.vm_id, new Set());
    knownPaths.get(r.vm_id).add(r.path);
  }

  const insLatest = db.prepare('INSERT OR REPLACE INTO vm_latest (vm_id,vcenter_id,vcenter_name,vm_name,alloc_gb,used_gb,part_count,ts,partial) VALUES (?,?,?,?,?,?,?,?,?)');
  const insVmSer = db.prepare('INSERT INTO vm_series (vcenter_id,vm_id,ts,alloc_gb,used_gb) VALUES (?,?,?,?,?)');
  const upVmLast = db.prepare('INSERT OR REPLACE INTO vm_last (vm_id,vcenter_id,alloc_gb,used_gb) VALUES (?,?,?,?)');
  const insPartSer = db.prepare('INSERT INTO part_series (vcenter_id,vm_id,path,ts,cap_gb,used_gb) VALUES (?,?,?,?,?,?)');
  const upPartLast = db.prepare('INSERT OR REPLACE INTO part_last (vm_id,path,vcenter_id,cap_gb,used_gb) VALUES (?,?,?,?,?)');
  const delPartLast = db.prepare('DELETE FROM part_last WHERE vm_id=? AND path=?');
  const insPartLatest = db.prepare('INSERT OR REPLACE INTO part_latest (vm_id,path,vcenter_id,cap_gb,used_gb,unknown,ts,fs) VALUES (?,?,?,?,?,?,?,?)');

  // ⚠ v2.601(감사 RECENT2601-01) 2차 방어: 사용량·용량이 유한한 숫자가 아닌 파티션·VM 은 적재하지 않는다(개수는 밝힌다).
  //   used_gb 가 NOT NULL 이라 null 하나가 아래 트랜잭션 전체(= 그 vCenter 의 전 VM)를 매 주기 롤백했다. 호출부(service·
  //   central 수신)가 sanitizeGuestDiskVms 로 이미 거르지만, 이 함수에 도달하는 새 경로가 그 정제를 빠뜨려도 한 행 때문에
  //   전체를 잃지 않게 한다. 0 으로 채우지 않는다(모르는 값을 '비어 있음' 으로 적재하지 않는다).
  const finite = (v) => v != null && v !== '' && Number.isFinite(Number(v));
  let skippedParts = 0; let skippedVms = 0;
  const rows = [];
  for (const vm of vms) {
    if (!vm || !vm.vmId || !finite(vm.allocGB) || !finite(vm.usedGB)) { skippedVms++; continue; }
    const parts = [];
    for (const p of (Array.isArray(vm.parts) ? vm.parts : [])) {
      if (!p || !finite(p.capGB) || !finite(p.usedGB)) { skippedParts++; continue; }
      parts.push(p);
    }
    rows.push({ ...vm, parts });
  }
  if (!rows.length) return { ok: true, vms: 0, vmSeriesRows: 0, partSeriesRows: 0, skippedEmpty: true, ...(skippedVms ? { skippedVms } : {}) };

  // v2.630(감사 A2-01): 여유 공간을 보고하지 않은 파티션이 있는 VM(partsUnknown>0)의 allocGB·usedGB 는 **부분 합**이다.
  //   그대로 vm_series 에 넣으면 D: 하나가 한 주기 미보고일 때 600→100 GB 계단(전부 미보고면 0/0 점)이 추이에 영구 적재되고
  //   usageTrend 가 'shrinking' 으로 읽는다(CLAUDE.md '부분 합은 적재하지 않는다'). 그 VM 은 vm_series·vm_last 를 건너뛴다.
  // ⚠ v2.631(감사 R2631-01): 예전에는 vm_latest 의 직전 행을 **무조건** 유지해 두 결함이 있었다 — ① 직전 행이 없을 때 표시용으로
  //   넣은 부분 합 행이 다음 주기엔 '직전 온전한 값' 이 되어 그대로 얼었고 ② 한 파티션이 계속 여유를 보고하지 않는 VM 은 온전한
  //   관측이 다시 오지 않으므로 값·시각이 업그레이드 직전에 영원히 고정됐다. 이제:
  //   · 직전 행이 **온전한 관측**(partial=0)이고 보류 시한(holdMaxMs — 기본 수집 주기 × 3) 안이면 그 행을 유지한다(partialHeld).
  //   · 직전 행이 부분 합이거나 시한을 넘겼거나 없으면 **이번 부분 합**을 partial=1 로 넣는다(값·시각 갱신, 표지로 밝힘).
  //     알고 있는 파티션이 하나도 없으면 부분 합을 만들지 않는다(0/0 을 지어내지 않는다) — 직전 행이 있으면 그대로 둔다(partialStale).
  //   vm_series 에는 여전히 넣지 않는다. 개수는 partialVms·partialHeld·partialShown 으로 밝힌다.
  const prevLatest = new Map();
  for (const r of db.prepare('SELECT vm_id, vcenter_name, vm_name, alloc_gb, used_gb, part_count, ts, partial FROM vm_latest WHERE vcenter_id=?').all(vcenterId)) prevLatest.set(r.vm_id, r);
  let partialVms = 0; let partialHeld = 0; let partialShown = 0; let partialStale = 0;
  const holdMs = numHold(holdMaxMs) ?? latestHoldMs();

  let vmSeriesRows = 0; let partSeriesRows = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    // vm_latest 는 이 vCenter 분을 통째로 교체(변화 없는 VM 도 최신값 유지 + 사라진 VM 제거).
    db.prepare('DELETE FROM vm_latest WHERE vcenter_id=?').run(vcenterId);
    db.prepare('DELETE FROM part_latest WHERE vcenter_id=?').run(vcenterId);   // v2.749: 파티션 최신 값도 같은 단위로 교체
    for (const vm of rows) {
      for (const p of (vm.parts || [])) insPartLatest.run(vm.vmId, p.path, vcenterId, p.capGB, p.usedGB, 0, ts, p.fs || null);
      for (const up of (Array.isArray(vm.unknownPaths) ? vm.unknownPaths : [])) {
        if (!(vm.parts || []).some((p) => p.path === up)) insPartLatest.run(vm.vmId, up, vcenterId, null, null, 1, ts, null);
      }
      const partial = Number(vm.partsUnknown) > 0;
      if (partial) {
        partialVms++;
        const pl = prevLatest.get(vm.vmId);
        const plWhole = pl && !Number(pl.partial);
        const hasKnown = (vm.parts || []).length > 0;
        if (plWhole && (ts - Number(pl.ts)) <= holdMs) {
          insLatest.run(vm.vmId, vcenterId, vcenterName || pl.vcenter_name || '', vm.vmName || pl.vm_name || '', pl.alloc_gb, pl.used_gb, pl.part_count || 0, pl.ts, 0);
          partialHeld++;
        } else if (hasKnown) {
          insLatest.run(vm.vmId, vcenterId, vcenterName || '', vm.vmName || '', vm.allocGB, vm.usedGB, vm.partCount || 0, ts, 1);
          partialShown++;
        } else if (pl) {
          // 알고 있는 파티션이 없다 — 새 값을 만들 수 없으므로 직전 행을 그대로 둔다(시각도 그대로 — 낡음이 보이게).
          insLatest.run(vm.vmId, vcenterId, vcenterName || pl.vcenter_name || '', vm.vmName || pl.vm_name || '', pl.alloc_gb, pl.used_gb, pl.part_count || 0, pl.ts, Number(pl.partial) ? 1 : 0);
          partialStale++;
        }
      } else {
        insLatest.run(vm.vmId, vcenterId, vcenterName || '', vm.vmName || '', vm.allocGB, vm.usedGB, vm.partCount || 0, ts, 0);
      }
      const lv = vmLast.get(vm.vmId);
      if (!partial && (!lv || Math.abs(vm.usedGB - lv.used_gb) >= thr || vm.allocGB !== lv.alloc_gb)) {
        insVmSer.run(vcenterId, vm.vmId, ts, vm.allocGB, vm.usedGB); vmSeriesRows++;
        upVmLast.run(vm.vmId, vcenterId, vm.allocGB, vm.usedGB);
      }
      for (const p of (vm.parts || [])) {
        const key = `${vm.vmId}\u0000${p.path}`;
        const lp = partLast.get(key);
        if (!lp || Math.abs(p.usedGB - lp.used_gb) >= thr || p.capGB !== lp.cap_gb) {
          insPartSer.run(vcenterId, vm.vmId, p.path, ts, p.capGB, p.usedGB); partSeriesRows++;
          upPartLast.run(vm.vmId, p.path, vcenterId, p.capGB, p.usedGB);
        }
      }
      // v2.591(3차 감사 R-G1): 이번 수집에 **없는** 경로는 part_last 에서 지운다 — 남겨 두면 상세 화면이 그 경로의 마지막 값을
      // 이월·끝점 연장해 **언마운트된 파티션을 '평탄 → 축소 후보(safe)'** 로 권고했다. part_last 가 곧 '현재 파티션 목록' 이 된다.
      // ⚠ 파티션 목록이 비어 온 VM(VMware Tools 일시 미보고)은 지우지 않는다 — 관측 못 한 것을 '없음' 으로 단정하지 않는다(빈 수집 방어와 같은 판단).
      // v2.630(감사 A2-01): 여유 공간을 보고하지 않아 **이번에 뺀** 경로는 '없는 경로' 가 아니다 — 지우지 않는다.
      //   뺀 개수는 있는데 경로를 모르면(구버전 엣지) 어떤 경로가 일시 미보고인지 알 수 없으므로 이 VM 의 삭제를 건너뛴다.
      const cur = vm.parts || [];
      const unknownList = Array.isArray(vm.unknownPaths) ? vm.unknownPaths : [];
      const pathsUnknownButUnnamed = partial && unknownList.length < Number(vm.partsUnknown);
      if (cur.length && !pathsUnknownButUnnamed) {
        const now = new Set([...cur.map((p) => p.path), ...unknownList]);
        for (const old of knownPaths.get(vm.vmId) || []) if (!now.has(old)) delPartLast.run(vm.vmId, old);
      }
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    return { ok: false, reason: String(e.message || e) };
  }
  if (skippedParts || skippedVms) console.warn(`[guestdisk] ${vcenterId}: 값이 숫자가 아니어서 적재하지 않은 파티션 ${skippedParts}개 · VM ${skippedVms}대`);
  emitCommitted({ vcenterId: String(vcenterId), vcenterName: vcenterName || '', ts, vms: rows.length });
  return { ok: true, vms: rows.length, vmSeriesRows, partSeriesRows, ...(skippedParts ? { skippedParts } : {}), ...(skippedVms ? { skippedVms } : {}),
    ...(partialVms ? { partialVms, partialHeld, partialShown, partialStale } : {}) };
}

/** 최신 목록 — 선택 vCenter 로 좁힐 수 있다(scope). vcenterIds=null 이면 전체. */
export async function listLatest(vcenterIds = null) {
  const db = await getDb();
  if (!db) return [];
  if (vcenterIds && vcenterIds.length === 0) return [];
  let rows;
  if (vcenterIds) {
    const q = vcenterIds.map(() => '?').join(',');
    rows = db.prepare(`SELECT * FROM vm_latest WHERE vcenter_id IN (${q})`).all(...vcenterIds);
  } else {
    rows = db.prepare('SELECT * FROM vm_latest').all();
  }
  return rows.map((r) => ({
    vmId: r.vm_id, vcenterId: r.vcenter_id, vcenterName: r.vcenter_name, vmName: r.vm_name,
    allocGB: r.alloc_gb, usedGB: r.used_gb, partCount: r.part_count, ts: r.ts,
    ...(Number(r.partial) ? { partial: true } : {}),   // v2.631 R2631-01: 부분 합 행(여유 미보고 파티션 제외)
  }));
}

/**
 * 한 VM 의 총 사용/할당 추이(diff-저장 점들).
 * ⚠ v2.590 P3: 창(sinceTs) 앞의 **마지막 행을 창 시작점으로 이월**한다(carry-in, `carried:true`). diff-저장은 1GB 이상
 *   바뀔 때만 행을 남기므로, 40일 전 이후 안 바뀐 VM 은 30일 창에 행이 0개였다 — 목록은 파티션 2개라 말하는데 상세는
 *   빈 표·빈 추이였다(오류 없이 틀린 화면). 이월값은 '그 시점에 유효하던 값' 이라 지어낸 값이 아니다.
 */
export async function vmSeries(vmId, sinceTs = 0) {
  const db = await getDb();
  if (!db) return [];
  const rows = db.prepare('SELECT ts, alloc_gb, used_gb FROM vm_series WHERE vm_id=? AND ts>=? ORDER BY ts')
    .all(vmId, sinceTs).map((r) => ({ ts: r.ts, allocGB: r.alloc_gb, usedGB: r.used_gb }));
  if (sinceTs > 0 && (!rows.length || rows[0].ts > sinceTs)) {
    const c = db.prepare('SELECT ts, alloc_gb, used_gb FROM vm_series WHERE vm_id=? AND ts<? ORDER BY ts DESC LIMIT 1').get(vmId, sinceTs);
    if (c) rows.unshift({ ts: sinceTs, allocGB: c.alloc_gb, usedGB: c.used_gb, carried: true, carriedFromTs: c.ts });
  }
  return rows;
}

/**
 * 한 VM 의 **현재** 파티션 경로(v2.591 R-G1) — part_last 는 수집마다 사라진 경로를 지우므로 곧 현재 목록이다.
 * 반환 null = DB 없음. 빈 Set = 기록 없음(구버전 DB 에서 한 번도 파티션을 못 본 VM).
 */
export async function currentPartPaths(vmId) {
  const db = await getDb();
  if (!db) return null;
  return new Set(db.prepare('SELECT path FROM part_last WHERE vm_id=?').all(vmId).map((r) => r.path));
}

/** 한 VM 의 파티션별 추이(diff-저장 점들). 창 앞 마지막 행을 경로별로 이월한다(v2.590 P3 — vmSeries 와 같은 이유). */
export async function partSeries(vmId, sinceTs = 0) {
  const db = await getDb();
  if (!db) return [];
  const rows = db.prepare('SELECT path, ts, cap_gb, used_gb FROM part_series WHERE vm_id=? AND ts>=? ORDER BY path, ts')
    .all(vmId, sinceTs).map((r) => ({ path: r.path, ts: r.ts, capGB: r.cap_gb, usedGB: r.used_gb }));
  if (!(sinceTs > 0)) return rows;
  const carry = db.prepare(`SELECT p.path, p.ts, p.cap_gb, p.used_gb FROM part_series p
    WHERE p.vm_id=? AND p.ts = (SELECT MAX(q.ts) FROM part_series q WHERE q.vm_id=p.vm_id AND q.path=p.path AND q.ts<?)`).all(vmId, sinceTs);
  if (!carry.length) return rows;
  const firstTs = new Map();
  for (const r of rows) if (!firstTs.has(r.path)) firstTs.set(r.path, r.ts);
  const add = [];
  for (const c of carry) {
    const f = firstTs.get(c.path);
    if (f != null && f <= sinceTs) continue;
    add.push({ path: c.path, ts: sinceTs, capGB: c.cap_gb, usedGB: c.used_gb, carried: true, carriedFromTs: c.ts });
  }
  return [...add, ...rows].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.ts - b.ts));
}

/**
 * vCenter 별 커버리지 — vm_latest 에 실제로 데이터가 있는 vCenter 의 VM 수·최신 수집 ts.
 * 리포트가 '왜 이 vCenter 는 데이터가 없나'를 정직하게 보이기 위한 근거(수집 여부·신선도).
 * 반환: Map<vcenterId, { vmCount, lastTs }>. vcenterIds=null 이면 전체.
 */
export async function coverageByVcenter(vcenterIds = null) {
  const db = await getDb();
  const map = new Map();
  if (!db) return map;
  if (vcenterIds && vcenterIds.length === 0) return map;
  let rows;
  if (vcenterIds) {
    const q = vcenterIds.map(() => '?').join(',');
    rows = db.prepare(`SELECT vcenter_id, COUNT(*) n, MAX(ts) mt FROM vm_latest WHERE vcenter_id IN (${q}) GROUP BY vcenter_id`).all(...vcenterIds);
  } else {
    rows = db.prepare('SELECT vcenter_id, COUNT(*) n, MAX(ts) mt FROM vm_latest GROUP BY vcenter_id').all();
  }
  for (const r of rows) map.set(r.vcenter_id, { vmCount: r.n || 0, lastTs: r.mt || null });
  return map;
}

/** 한 VM 의 최신 1행(scope 단건 검사용). */
export async function latestOne(vmId) {
  const db = await getDb();
  if (!db) return null;
  const r = db.prepare('SELECT * FROM vm_latest WHERE vm_id=?').get(vmId);
  if (!r) return null;
  return { vmId: r.vm_id, vcenterId: r.vcenter_id, vcenterName: r.vcenter_name, vmName: r.vm_name, allocGB: r.alloc_gb, usedGB: r.used_gb, partCount: r.part_count, ts: r.ts, ...(Number(r.partial) ? { partial: true } : {}) };
}

// v2.605(감사 DB2605-04): 청크 삭제문(후보 rowid 를 LIMIT 으로 고른다 — 후보는 ts 단독 인덱스로 좁힌다).
let _pruneStmts = null;
let _pruneStmtsDb = null;
function pruneStmts(db) {
  if (_pruneStmts && _pruneStmtsDb === db) return _pruneStmts;
  _pruneStmtsDb = db;
  _pruneStmts = {
    vm: db.prepare(`DELETE FROM vm_series WHERE rowid IN (SELECT s.rowid FROM vm_series s WHERE s.ts<? AND NOT (
      s.vm_id IN (SELECT vm_id FROM vm_latest)
      AND s.ts = (SELECT MAX(q.ts) FROM vm_series q WHERE q.vm_id = s.vm_id AND q.ts < ?)) LIMIT ?)`),
    part: db.prepare(`DELETE FROM part_series WHERE rowid IN (SELECT s.rowid FROM part_series s WHERE s.ts<? AND NOT (
      EXISTS (SELECT 1 FROM part_last l WHERE l.vm_id = s.vm_id AND l.path = s.path)
      AND s.ts = (SELECT MAX(q.ts) FROM part_series q WHERE q.vm_id = s.vm_id AND q.path = s.path AND q.ts < ?)) LIMIT ?)`),
  };
  return _pruneStmts;
}
// 정리끼리는 겹치지 않는다(키 = 경계 — 경계가 더 늦으면 끝난 뒤 새 경계로 한 번 더).
const pruneFlight = createPruneFlight({ covers: (running, next) => running >= next });

/** 보존 기간 밖 추이 행 삭제(ts 단독 인덱스로 풀스캔 회피). */
export async function prune(retentionDays = 180) {
  const db = await getDb();
  if (!db) return { ok: false };
  const cut = Date.now() - Math.max(1, retentionDays) * 86_400_000;
  // ⚠ v2.598 DB2598-04: diff-저장이라 값이 안 바뀌는 VM·파티션은 **첫 관측 1행뿐**이다. 그 행이 보존 기간을 넘었다고
  //   지우면 아래 기준(vm_last·part_last)까지 지워져 다음 수집(기본 12시간)까지 상세 추이·현재 파티션 목록이 비었다
  //   (vmtrack v2.590 P4 와 같은 결함). 그래서 **지금 존재하는 키의 마지막 행**은 남긴다 — 존재 판정은
  //   vm_latest(이번 목록의 VM) · part_last(현재 파티션)다. 사라진 VM·경로의 행은 예전처럼 보존 기간 뒤 지운다(무한 누적 방지).
  //   상관 서브쿼리는 (vm_id,ts)·(vm_id,path,ts) 인덱스로 키마다 MAX 를 찾고, 후보는 ts 단독 인덱스로 좁힌다.
  // ⚠ v2.601(감사 DB2601-01): 남기는 행은 키의 '전체 마지막' 이 아니라 **보존 경계 이전의 마지막 행**이다. 최근에 바뀐 키는
  //   전체 마지막이 경계 뒤라 경계 이전 행이 전부 지워졌고, 그것이 곧 창 시작의 이월(carry-in) 행이라(vmSeries·partSeries)
  //   창 앞부분이 비고 증가 추이가 평탄으로 오판됐다(10→40GB 증가가 사라짐). 값이 안 바뀐 키는 두 기준이 같은 행이다.
  // v2.605(감사 DB2605-04 — 재현): 예전에는 두 표를 한 문장씩(상관 서브쿼리) 한 방에 지워 보존일을 줄인 뒤 첫 정리에서
  //   행당 약 4µs × 수십만 행 동안 루프를 멈췄다(36만 행 중 32만 행 1.27초). 후보 rowid 를 청크로 골라 지우고 청크 사이에
  //   양보한다(util/chunkedPrune.js). 보존 조건은 행 단위이고 남기는 행(키의 경계 이전 마지막 행)은 삭제 대상이 아니므로
  //   청크마다 다시 계산해도 결과가 한 방 DELETE 와 같다 — 지우는 행의 ts 는 그 키의 MAX 보다 작아 MAX 를 바꾸지 않는다.
  const stmts = pruneStmts(db);
  return pruneFlight.run(cut, async () => {
    const a = await chunkedDelete(stmts.vm, [cut, cut], { label: 'guestdisk.vm_series', turn: () => walWriteTurn(db) });
    const b = await chunkedDelete(stmts.part, [cut, cut], { label: 'guestdisk.part_series', turn: () => walWriteTurn(db) });
    // ⚠ v2.590 P3: 행을 다 지운 키의 diff 기준(vm_last·part_last)도 지운다. 남겨 두면 값이 안 바뀌는 VM 은 기준선이
    //   '이미 기록됨' 이라 다음 수집에서도 행을 쓰지 않아 **영원히 추이·파티션이 비었다**(목록은 파티션 N개라 말한다).
    //   기준을 지우면 다음 수집이 첫 관측으로 다시 기록한다. 기준 행 수 = VM·파티션 수라 EXISTS(인덱스)로 가볍다.
    let vmLastCleared = 0; let partLastCleared = 0;
    if (a.deleted > 0) vmLastCleared = (await withWalTurn(db, () => db.prepare('DELETE FROM vm_last WHERE NOT EXISTS (SELECT 1 FROM vm_series s WHERE s.vm_id = vm_last.vm_id)').run())).changes || 0;
    if (b.deleted > 0) partLastCleared = (await withWalTurn(db, () => db.prepare('DELETE FROM part_last WHERE NOT EXISTS (SELECT 1 FROM part_series s WHERE s.vm_id = part_last.vm_id AND s.path = part_last.path)').run())).changes || 0;
    return { ok: true, vmSeriesDeleted: a.deleted, partSeriesDeleted: b.deleted, vmLastCleared, partLastCleared, done: a.done && b.done };
  });
}

/**
 * v2.743(감사 VC-02 — 재현): **등록부에서 지운 vCenter** 의 최신 행·diff 기준을 지운다.
 *   vm_latest 를 지우는 곳은 commitCollection 의 vCenter 단위 교체 하나뿐이라, 삭제된 vCenter 의 행이 무기한 남아 회수 가능 합계에 더해졌다
 *   (coverage 는 스냅샷 vCenter 로만 만들어 그 vCenter 줄도 없었다). 알려진 vCenter(등록부 ∪ 스냅샷 — 호출부가 계산)는 status 와 무관하게
 *   남긴다 — 비활성·점검중·수집 정지 vCenter 의 오래된 관측은 의도로 남기는 값이다(commitCollection '빈 수집 방어' 와 같은 판단).
 *   vm_last·part_last 도 지운다 — part_last 가 남으면 prune 의 '현재 파티션' 보존 규칙이 그 vCenter 의 마지막 추이 행을 영원히 남긴다.
 *   추이(vm_series·part_series)는 지우지 않는다 — 보존 기간 prune 이 정리한다(최신 행이 없으면 '키의 마지막 행' 보존 대상이 아니다).
 * @param {Set<string>|null|(() => Set<string>|null)} knownIds 알려진 vCenter id(또는 그것을 돌려주는 함수). null·빈 집합 = 판정할 수 없다(등록부를 못 읽음·첫 병합 전) — **아무것도 지우지 않는다**.
 *   v3.82 반증 N5: 함수로 주면 **차례를 얻은 뒤에** 다시 계산한다 — 차례를 기다리는 사이 새로 등록 · 수집된 vCenter 의 최신 행을 낡은 목록으로 지우지 않게
 *   (차례 대기는 양보 지점 — 그 앞에서 계산한 값을 뒤 트랜잭션에 쓰지 않는다 · docs/rules/perf-db.md v3.82).
 * @returns {Promise<{ok:boolean, skipped?:string, vcenters?:string[], removedRows?:number}>}
 */
export async function pruneOrphanVcenters(knownIds) {
  const db = await getDb();
  if (!db) return { ok: false, skipped: 'db-unavailable' };
  const read = typeof knownIds === 'function' ? knownIds : () => knownIds;
  const usable = (k) => k instanceof Set && k.size > 0;
  if (!usable(read())) return { ok: false, skipped: 'known-unknown' };   // 판정할 수 없으면 차례를 기다리지도 않는다
  return withWalTurn(db, () => {   // v3.82: 차례를 먼저 잡고 읽기 → BEGIN … COMMIT 을 한 동기 구간으로
    const k = read();
    return usable(k) ? pruneOrphanSync(db, k) : { ok: false, skipped: 'known-unknown' };
  });
}
function pruneOrphanSync(db, knownIds) {
  const orphan = db.prepare('SELECT DISTINCT vcenter_id AS id FROM vm_latest').all().map((r) => r.id).filter((id) => !knownIds.has(String(id)));
  if (!orphan.length) return { ok: true, vcenters: [], removedRows: 0 };
  let removedRows = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    const delLatest = db.prepare('DELETE FROM vm_latest WHERE vcenter_id=?');
    const delVmLast = db.prepare('DELETE FROM vm_last WHERE vcenter_id=?');
    const delPartLast = db.prepare('DELETE FROM part_last WHERE vcenter_id=?');
    const delPartLatest = db.prepare('DELETE FROM part_latest WHERE vcenter_id=?');
    for (const id of orphan) {
      removedRows += Number(delLatest.run(id).changes) || 0;
      delVmLast.run(id);
      delPartLast.run(id);
      delPartLatest.run(id);
    }
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* */ }
    return { ok: false, skipped: 'error', error: String(e?.message || e).slice(0, 300) };
  }
  return { ok: true, vcenters: orphan.slice(0, 64), vcenterCount: orphan.length, removedRows };
}

/**
 * v2.601(감사 TIM2601-04): 주어진 vCenter 들의 마지막 적재 시각(vm_latest.ts 최대). 폴러가 재시작 직후 주기를 무시하고
 * 전량 수집하지 않도록 lastRunTs 를 복원하는 데 쓴다(형제 tools/powerOffPoller 의 lastPowerOffObservationTs 와 같은 방식).
 * 반환 null = DB 없음·기록 없음·대상 없음.
 */
export async function lastCollectTs(vcenterIds) {
  if (!Array.isArray(vcenterIds) || !vcenterIds.length) return null;
  const db = await getDb();
  if (!db) return null;
  const q = vcenterIds.map(() => '?').join(',');
  const r = db.prepare(`SELECT MAX(ts) AS mt FROM vm_latest WHERE vcenter_id IN (${q})`).get(...vcenterIds.map(String));
  const t = Number(r?.mt);
  return Number.isFinite(t) && t > 0 ? t : null;
}

/**
 * v2.749 게스트 파티션 사용률 — 파티션별 이번 수집 값(part_latest) + VM 이름·vCenter 이름(vm_latest). vcenterIds=null 이면 전체, [] 면 없음.
 * 반환: [{ vmId, path, vcenterId, capGB|null, usedGB|null, unknown, ts, vmName, vcenterName }]
 */
export async function listPartLatest(vcenterIds = null) {
  const db = await getDb();
  if (!db) return [];
  if (vcenterIds && vcenterIds.length === 0) return [];
  const base = `SELECT p.vm_id, p.path, p.vcenter_id, p.cap_gb, p.used_gb, p.unknown, p.ts, v.vm_name, v.vcenter_name
    FROM part_latest p LEFT JOIN vm_latest v ON v.vm_id = p.vm_id`;
  const rows = vcenterIds
    ? db.prepare(`${base} WHERE p.vcenter_id IN (${vcenterIds.map(() => '?').join(',')})`).all(...vcenterIds.map(String))
    : db.prepare(base).all();
  return rows.map((r) => ({
    vmId: r.vm_id, path: r.path, vcenterId: r.vcenter_id,
    capGB: r.cap_gb == null ? null : Number(r.cap_gb), usedGB: r.used_gb == null ? null : Number(r.used_gb),
    unknown: Number(r.unknown) === 1, ts: Number(r.ts), vmName: r.vm_name || '', vcenterName: r.vcenter_name || '',
  }));
}

/**
 * v2.750 VM 상세 — 한 VM 의 파티션별 이번 수집 값(part_latest) + 그 VM 의 수집 행(vm_latest). PK·vm_id 조회라 가볍다.
 * 반환 null = DB 없음. vm=null 이면 최근 수집에 이 VM 이 없다(파티션도 비어 있다 — 둘 다 vCenter 단위로 통째 교체된다).
 */
export async function vmPartLatest(vmId) {
  const db = await getDb();
  if (!db) return null;
  const id = String(vmId ?? '');
  const v = db.prepare('SELECT vcenter_id, ts, partial FROM vm_latest WHERE vm_id=?').get(id);
  const parts = db.prepare('SELECT path, cap_gb, used_gb, unknown, ts, fs FROM part_latest WHERE vm_id=? ORDER BY path').all(id);
  return {
    vm: v ? { vcenterId: v.vcenter_id, ts: Number(v.ts), partial: Number(v.partial) === 1 } : null,
    parts: parts.map((r) => ({
      path: r.path, capGB: r.cap_gb == null ? null : Number(r.cap_gb), usedGB: r.used_gb == null ? null : Number(r.used_gb),
      unknown: Number(r.unknown) === 1, ts: Number(r.ts), fs: r.fs || '',
    })),
  };
}

/**
 * v2.798 VM 목록 내보내기 — 한 vCenter 의 파티션 최신 값 전부(vcenter_id 인덱스 한 번) + 이번 수집에 든 VM 집합.
 * 반환 null = DB 없음. collected 에 없는 VM 은 '수집 안 됨'(Tools 미실행·수집 꺼짐 — 0 이 아니다).
 * @returns {Promise<{ collected:Set<string>, byVm:Map<string,Array<{path,capGB,usedGB,unknown,fs}>>, ts:number|null }|null>}
 */
export async function partsForVcenter(vcenterId) {
  const db = await getDb();
  if (!db) return null;
  const id = String(vcenterId ?? '');
  const collected = new Set(); let ts = null;
  for (const r of db.prepare('SELECT vm_id, ts FROM vm_latest WHERE vcenter_id=?').all(id)) { collected.add(r.vm_id); if (ts == null || Number(r.ts) > ts) ts = Number(r.ts); }
  const byVm = new Map();
  for (const r of db.prepare('SELECT vm_id, path, cap_gb, used_gb, unknown, fs FROM part_latest WHERE vcenter_id=? ORDER BY vm_id, path').all(id)) {
    let a = byVm.get(r.vm_id);
    if (!a) { a = []; byVm.set(r.vm_id, a); }
    a.push({ path: r.path, capGB: r.cap_gb == null ? null : Number(r.cap_gb), usedGB: r.used_gb == null ? null : Number(r.used_gb), unknown: Number(r.unknown) === 1, fs: r.fs || '' });
  }
  return { collected, byVm, ts };
}

/**
 * v2.749: 파티션별 기준 시각(cutTs) 시점의 사용량 — part_series 의 cutTs 이하 마지막 점(diff-저장이라 그 값이 그때 유효하던 값이다).
 *   기준 점이 없으면(그 뒤에 처음 관측) 그 키는 결과에 없다 — 호출부가 '관측 기간 부족' 으로 밝힌다(0 증가로 지어내지 않는다).
 *   반환 Map<'vmId\u0000path', usedGB>.
 * v2.785(GH H-I2): 상관 서브쿼리(`p.ts = (SELECT MAX(q.ts) …)`)는 VM 의 전 이력 행마다 서브쿼리를 돌았다(27만 행 500 VM 청크 약 100ms 동기).
 *   이제 VM 마다 경로를 인덱스로 건너뛰며 찾고(`path > ? ORDER BY path LIMIT 1`), 키마다 `ts <= ? ORDER BY ts DESC LIMIT 1` 한 점을 탐색한다
 *   (idx_ps_vm_path_ts — 실측 9~21ms). GROUP BY + MAX(ts) 로 되돌리지 말 것(docs/rules/perf-db.md). 결과는 예전과 같다 — 같은 ts 중복 행은
 *   예전처럼 rowid 가 큰 행(id DESC). 양보는 개수가 아니라 시간 기준(createYielder)으로 VM 사이에서.
 */
const PART_AT_SQL = Object.freeze({
  first: 'SELECT path FROM part_series WHERE vm_id=? ORDER BY path LIMIT 1',
  next: 'SELECT path FROM part_series WHERE vm_id=? AND path>? ORDER BY path LIMIT 1',
  at: 'SELECT used_gb FROM part_series WHERE vm_id=? AND path=? AND ts<=? ORDER BY ts DESC, id DESC LIMIT 1',
});

export async function partUsedAt(vmIds = [], cutTs = 0) {
  const out = new Map();
  const db = await getDb();
  if (!db || !Array.isArray(vmIds) || !vmIds.length) return out;
  const ids = [...new Set(vmIds.map(String))];
  const first = db.prepare(PART_AT_SQL.first);
  const next = db.prepare(PART_AT_SQL.next);
  const at = db.prepare(PART_AT_SQL.at);
  const maybeYield = createYielder();
  for (const id of ids) {
    for (let r = first.get(id); r; r = next.get(id, r.path)) {
      const v = at.get(id, r.path, cutTs);
      if (v) out.set(`${id}\u0000${r.path}`, Number(v.used_gb));
    }
    await maybeYield();
  }
  return out;
}

/** 테스트 전용 — partUsedAt 의 SQL 실행 계획(인덱스 탐색을 타는지 고정). */
export async function _partUsedAtPlans() {
  const db = await getDb();
  if (!db) return [];
  const args = { first: ['x'], next: ['x', ''], at: ['x', '', 0] };
  return Object.entries(PART_AT_SQL).map(([k, sql]) => db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...args[k]).map((r) => r.detail).join(' | '));
}

export const _DB_PATH = DB_PATH;

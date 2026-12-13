/**
 * pdu/db.js — PDU 시계열 **전용 DB**(사용자 요구: '데이터가 많을 수 있으니 별도 DB').
 *
 * 왜 별도 파일인가: PDU 는 대수 × (본체 1~4 + 뱅크 N + 센서 N) × 짧은 주기라 행이 빨리 는다.
 * 다른 도메인 DB 와 섞으면 prune·VACUUM·잠금이 서로를 방해한다. `CONFIG_DIR/pdu.db` 로 분리.
 *
 * 저장 규약(이 저장소 공통):
 *  - **WAL + synchronous=NORMAL + busy_timeout** (ipam.db 만 예외 — 외부 리더 때문).
 *  - **`ts` 단독 인덱스** — prune 의 `DELETE WHERE ts<?` 는 복합 인덱스로는 탐색이 안 된다.
 *  - **prune 스로틀** — 매 샘플 DELETE 스캔 금지. N 틱마다 1회.
 *  - 값이 없으면 **NULL 로 저장**한다(0 으로 채우면 '측정값 0'과 구분이 사라진다).
 *  - 적재는 **한 트랜잭션**으로 묶는다(수백 행 개별 insert 는 fsync 폭증).
 */

import { envPositive } from '../util/envNumber.js';   // 99회차: env 수치는 공용 해석기로(Infinity · 음수 · 숫자 아님 → 기본값)
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { numOrNull } from '../util/numOrNull.js';
import { openSqlite, createLockRetry } from '../util/sqliteOpen.js';
import { chunkedDelete } from '../util/chunkedPrune.js';
import { walWriteTurn, _walReleaseAllSyncForTest } from '../util/walCheckpointer.js';   // v3.82: 체크포인트 · WAL 다시 시작은 워커 — 주 쓰기는 차례를 기다린다
import { createYielder, yieldTurn } from '../util/timeSlice.js';
const lockRetry = createLockRetry();

// DB 저장 경로 설정(v2.379)을 따른다 — config.dbDir 이 있으면 그 아래. env 가 최우선.
// v2.451: 이 파일만 configDir 에 고정돼 있어, 경로를 옮겨도 PDU 이력은 계속 CONFIG_DIR 에 쌓였다
// (기본 보존 400일이라 용량 압박 해소라는 원래 목적이 반쪽이 됐다).
const FILE = process.env.PDU_DB || path.join(config.dbDir || config.configDir, 'pdu.db');
const RETAIN_DAYS = Math.max(1, envPositive(process.env.PDU_RETAIN_DAYS, 400)); // 기본 400일(연 단위 추이)
const PRUNE_EVERY = 20; // 20회 적재마다 1회만 prune

let _db = null;
let _tick = 0;
let _unavailable = false;

// v2.580(BUG-A): **진행 중인 open 을 공유한다** — 예전에는 `_db` 검사와 `await import('node:sqlite')`
// 사이에서 두 번째 호출이 들어오면 같은 파일에 `DatabaseSync` 가 **둘** 만들어지고 첫 핸들이 새어
// 나갔다(v2.580 재현: 동시 2호출 → 같은 파일 fd 2개). `bmusage/db.js`(v2.550)와 같은 패턴이다.
let _opening = null;
async function open() {
  if (_db) return _db;
  if (_unavailable) return null;
  if (lockRetry.blocked()) return null;   // 잠금 뒤 재시도 대기(매 호출 3초 busy_timeout 을 태우지 않게)
  if (_opening) return _opening;
  _opening = openInner().finally(() => { _opening = null; });
  return _opening;
}
async function openInner() {
  if (_db) return _db;
  if (_unavailable) return null;
  let conn = null;   // v2.599 DB2599-02: 실패하면 닫는다(잠금이면 래치하지 않고 다시 연다)
  try {
    const { DatabaseSync } = await import('node:sqlite');
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    conn = openSqlite(new DatabaseSync(FILE), { walWorker: true });   // busy_timeout 먼저 · 잠금이면 닫고 던진다 · v3.82 체크포인트는 워커(디스크 경합 실험 io2 — WAL fsync 최대 55ms · 6회)
    // v2.447(감사 S4): DB 파일 권한 0600 — 다른 DB 모듈(idrac/metrics/logs/ipam/vmtrack/capacity/ping)은
    // 전부 적용돼 있는데 이 파일만 빠져 있었다. 같은 호스트의 다른 로컬 사용자가 읽을 수 있었다.
    try { fs.chmodSync(FILE, 0o600); } catch { /* best effort */ }
    conn.exec(`
      CREATE TABLE IF NOT EXISTS pdu_sample (
        device_id TEXT NOT NULL,
        ts INTEGER NOT NULL,
        unit INTEGER NOT NULL,          -- PDU 본체 인덱스(데이지체인 1~4)
        power_w INTEGER,                -- 순시 전력(W)
        energy_kwh REAL,                -- 누적 전력량(kWh) — 카운터
        app_power_w INTEGER,            -- 피상전력(VA)
        pf REAL                         -- 역률
      );
      CREATE INDEX IF NOT EXISTS ix_pdu_sample_ts ON pdu_sample(ts);
      CREATE INDEX IF NOT EXISTS ix_pdu_sample_dev ON pdu_sample(device_id, ts);

      CREATE TABLE IF NOT EXISTS pdu_bank (
        device_id TEXT NOT NULL, ts INTEGER NOT NULL,
        unit INTEGER NOT NULL, bank INTEGER NOT NULL, current_a REAL
      );
      CREATE INDEX IF NOT EXISTS ix_pdu_bank_ts ON pdu_bank(ts);
      CREATE INDEX IF NOT EXISTS ix_pdu_bank_dev ON pdu_bank(device_id, ts);

      CREATE TABLE IF NOT EXISTS pdu_phase (
        device_id TEXT NOT NULL, ts INTEGER NOT NULL,
        unit INTEGER NOT NULL, phase INTEGER NOT NULL, current_a REAL, voltage_v REAL
      );
      CREATE INDEX IF NOT EXISTS ix_pdu_phase_ts ON pdu_phase(ts);

      CREATE TABLE IF NOT EXISTS pdu_env (
        device_id TEXT NOT NULL, ts INTEGER NOT NULL,
        sensor INTEGER NOT NULL, name TEXT, temp_c REAL, humidity_pct REAL
      );
      CREATE INDEX IF NOT EXISTS ix_pdu_env_ts ON pdu_env(ts);
      CREATE INDEX IF NOT EXISTS ix_pdu_env_dev ON pdu_env(device_id, ts);
    `);
    _db = {
      conn,
      insSample: conn.prepare('INSERT INTO pdu_sample (device_id,ts,unit,power_w,energy_kwh,app_power_w,pf) VALUES (?,?,?,?,?,?,?)'),
      insBank: conn.prepare('INSERT INTO pdu_bank (device_id,ts,unit,bank,current_a) VALUES (?,?,?,?,?)'),
      insPhase: conn.prepare('INSERT INTO pdu_phase (device_id,ts,unit,phase,current_a,voltage_v) VALUES (?,?,?,?,?,?)'),
      insEnv: conn.prepare('INSERT INTO pdu_env (device_id,ts,sensor,name,temp_c,humidity_pct) VALUES (?,?,?,?,?,?)'),
    };
    return _db;
  } catch (e) {
    try { conn?.close(); } catch { /* 이미 닫힘 */ }
    if (lockRetry.onFail(e)) { console.warn(`[pdu-db] ${lockRetry.note()}`); return null; }
    // node:sqlite 미지원 런타임 — 수집 자체는 계속되게 하고 시계열만 포기한다(정직 표기).
    console.error('[pdu-db] 시계열 DB를 열 수 없습니다(시계열 비활성):', e.message);
    _unavailable = true;
    return null;
  }
}

const num = (v) => (v == null || Number.isNaN(Number(v)) ? null : Number(v));

/** 스냅샷 1건 적재(한 트랜잭션). 값 없는 항목은 NULL 로 남긴다. */
export async function recordSnapshot(snap) {
  const db = await open();
  if (!db || !snap?.id) return false;
  const ts = Number(snap.collectedAt) || Date.now();
  const turnDone = await walWriteTurn(db.conn);   // v3.82: BEGIN … COMMIT 은 한 동기 구간 — 차례도 그 안에서 놓는다
  try { db.conn.exec('BEGIN IMMEDIATE'); } catch (e) { turnDone(); throw e; }   // 예전과 같이 던진다 — 차례만 놓고
  try {
    for (const u of snap.units || []) {
      db.insSample.run(String(snap.id), ts, Number(u.index) || 1,
        num(u.powerW), num(u.energyKwh), num(u.appPowerW), num(u.pf));
      for (const b of u.banks || []) db.insBank.run(String(snap.id), ts, Number(u.index) || 1, Number(b.index), num(b.currentA));
      for (const p of u.phases || []) db.insPhase.run(String(snap.id), ts, Number(u.index) || 1, Number(p.index), num(p.currentA), num(p.voltageV));
    }
    for (const s of snap.sensors || []) {
      db.insEnv.run(String(snap.id), ts, Number(s.index) || 1, String(s.name || ''), num(s.tempC), num(s.humidityPct));
    }
    db.conn.exec('COMMIT');
  } catch (e) {
    try { db.conn.exec('ROLLBACK'); } catch { /* */ }
    console.error('[pdu-db] 적재 실패:', e.message);
    return false;
  } finally { turnDone(); }
  // prune 은 스로틀 — 매 적재마다 DELETE 스캔하면 폴링이 그만큼 느려진다.
  if (++_tick % PRUNE_EVERY === 0) pruneOld(db).catch((e) => console.error('[pdu-db] prune 실패:', e.message));
  return true;
}

/**
 * v2.708 데모 백필 — 스냅샷 여러 건을 묶어 적재한다(200건마다 트랜잭션 + COMMIT 뒤 양보). 반환: 적재한 스냅샷 수.
 * recordSnapshot 을 수만 번 부르면 건마다 커밋한다 — 데모 시드(30일 이력)가 이벤트 루프를 오래 붙잡지 않게 나눈다.
 */
export async function recordSnapshots(list = [], { chunk = 200 } = {}) {
  const db = await open();
  if (!db || !Array.isArray(list) || !list.length) return 0;
  let n = 0;
  for (let i = 0; i < list.length; i += chunk) {
    if (i > 0) await yieldTurn();
    const turnDone = await walWriteTurn(db.conn);
    try { db.conn.exec('BEGIN IMMEDIATE'); } catch (e) { turnDone(); throw e; }
    try {
      for (const snap of list.slice(i, i + chunk)) {
        if (!snap?.id) continue;
        const ts = Number(snap.collectedAt) || Date.now();
        for (const u of snap.units || []) {
          db.insSample.run(String(snap.id), ts, Number(u.index) || 1, num(u.powerW), num(u.energyKwh), num(u.appPowerW), num(u.pf));
          for (const b of u.banks || []) db.insBank.run(String(snap.id), ts, Number(u.index) || 1, Number(b.index), num(b.currentA));
          for (const p of u.phases || []) db.insPhase.run(String(snap.id), ts, Number(u.index) || 1, Number(p.index), num(p.currentA), num(p.voltageV));
        }
        for (const s of snap.sensors || []) db.insEnv.run(String(snap.id), ts, Number(s.index) || 1, String(s.name || ''), num(s.tempC), num(s.humidityPct));
        n++;
      }
      db.conn.exec('COMMIT');
    } catch (e) {
      try { db.conn.exec('ROLLBACK'); } catch { /* */ }
      console.error('[pdu-db] 일괄 적재 실패:', e.message);
      return n;
    } finally { turnDone(); }
  }
  return n;
}

// v2.600 DB2600-04: 청크 + 양보(v2.453 규약). 예전에는 표마다 DELETE 한 방이라 PDU_RETAIN_DAYS 를 줄이고 재시작하면
// 쌓인 차액을 동기로 한 번에 지워 그동안 이벤트 루프가 멈췄다. 상한에 걸린 나머지는 다음 주기가 이어서 지운다.
// 청크 사이에 적재가 끼어들 수 있으므로 prune 끼리는 겹치지 않게 한다(적재는 동기 트랜잭션이라 청크와 섞이지 않는다).
let _pruning = false;
async function pruneOld(db) {
  if (_pruning) return;
  _pruning = true;
  const cut = Date.now() - RETAIN_DAYS * 86_400_000;
  try {
    for (const t of ['pdu_sample', 'pdu_bank', 'pdu_phase', 'pdu_env']) {
      // ts 단독 인덱스가 있어야 rowid 서브쿼리가 풀스캔을 피한다
      const stmt = db.conn.prepare(`DELETE FROM ${t} WHERE rowid IN (SELECT rowid FROM ${t} WHERE ts < ? LIMIT ?)`);
      const r = await chunkedDelete(stmt, [cut], { label: `pdu.${t}`, turn: () => walWriteTurn(db.conn) });
      if (r.deleted > 0) console.log(`[pdu-db] ${t} prune ${r.deleted.toLocaleString()}행 삭제(${r.chunks}청크)${r.done ? '' : ' — 상한 도달, 다음 주기에 계속'}`);
    }
  } finally { _pruning = false; }
}

/** 조회 창의 상한 — 보존 기간을 넘겨 물어도 의미가 없다(그 뒤엔 prune 돼 행이 없다). */
const MAX_HOURS = RETAIN_DAYS * 24;
const MAX_POINTS = 500;

/**
 * 조회 구간 → `{ since, until, bucketMs }`.
 *
 * ⚠⚠ **`bucketMs` 는 반드시 유한한 양의 정수여야 한다.** 이 값은 `powerSeries`·`envSeries` 에서
 * **템플릿 리터럴로 SQL 에 보간**되므로(`(ts/${bucketMs})`) `Infinity`·`NaN` 이 들어가면 SQLite 가
 * 그것을 **식별자로 파싱**해 `no such column: Infinity` 로 `prepare()` 가 던진다. 두 라우트는
 * async 이고 express 4 는 async throw 를 잡지 않으므로 **그 요청이 영원히 응답 없이 매달리고**
 * 소켓 fd 가 잡힌다(2026-09-21 감사 BUG-01 — `?hours=1e400` 실측 무응답, 요청 40개에 fd +40).
 *
 * 그래서 입력을 **전부 유한수로 좁힌 뒤** 범위를 클램프한다. `numOrNull` 은 `Infinity`·`NaN`·
 * 빈 문자열·객체를 전부 `null` 로 돌려주므로(v2.561) 그것이 1차 방어이고, 2차로 `clamp` 가
 * 상·하한을 건다. 형제 모듈 `sanswitch/perfDb.js` 는 라우트(`routes/api/sanSwitch.js:74`)에서
 * `Math.min(24*90, …)` 로 클램프해 같은 결함을 피하고 있었다 — 여기에는 그 클램프가 없었다.
 *
 * ⚠ 클램프를 라우트가 아니라 **이 헬퍼**에 둔 이유: 두 라우트가 같은 실수를 반복하지 않게 하고,
 * 새 시계열 라우트가 `rangeOf` 를 재사용할 때 자동으로 보호되게 하기 위해서다.
 */
export function rangeOf({ hours, from, to, points, maxHours } = {}) {
  const clamp = (v, lo, hi, dflt) => {
    const n = numOrNull(v);
    return n == null ? dflt : Math.min(hi, Math.max(lo, n));
  };
  // v2.769(점검 R4-D4-01): 호출부가 더 좁은 상한(라우트 = 화면 최대 범위)을 줄 수 있다 — 보존기간보다 넓힐 수는 없다.
  const capH = clamp(maxHours, 1 / 60, MAX_HOURS, MAX_HOURS);
  const h = clamp(hours, 1 / 60, capH, Math.min(24, capH));   // 1분 ~ 상한(기본 보존기간)
  const pts = Math.round(clamp(points, 10, MAX_POINTS, 120));
  const now = Date.now();
  // 시각은 epoch ms 로만 받는다 — 유한하지 않으면 '미지정' 으로 보고 기본값을 쓴다.
  const toMs = numOrNull(to);
  const fromMs = numOrNull(from);
  const until = toMs == null ? now : Math.min(toMs, now + 86_400_000); // 미래는 하루까지만
  const sinceRaw = fromMs == null ? until - h * 3_600_000 : fromMs;
  // from > to 로 뒤집혀 오면 구간이 음수가 된다 — 기본 창으로 되돌린다(빈 결과를 내지 않기 위해).
  // ⚠ 보존 기간보다 더 과거는 받지 않는다 — 그 구간은 prune 돼 행이 없는데 bucketMs 만 거대해져
  //   (epoch 0 을 주면 수백만 시간) 버킷 축이 무의미해진다.
  const floor = until - capH * 3_600_000;
  const since = Math.max(floor, sinceRaw < until ? sinceRaw : until - h * 3_600_000);
  const span = Math.max(1, until - since);
  const bucketMs = Math.max(60_000, Math.round(span / pts));
  // 여기까지 왔는데도 유한하지 않다면 SQL 에 넣지 않는다(있을 수 없지만, 보간이라 마지막 방어).
  return { since, until, bucketMs: Number.isSafeInteger(bucketMs) && bucketMs > 0 ? bucketMs : 60_000 };
}

/*
 * v2.769(점검 R4-D4-01): 요청 경로 시계열은 **장비 × 시간 조각 + 시간 기준 양보**(perf-db v2.693 규약).
 * 예전에는 pdu_sample 전체 구간을 한 문장으로 GROUP BY 했다 — 50대×30일 '30일' 버튼(power+env) ≈ 0.9초,
 * 10대×400일 hours=9600 ≈ 3초 동안 이벤트 루프가 멈췄다(scratchpad pdu_perf.mjs 실측).
 * ⚠ 조각 경계는 **버킷 정배수**다(sliceBoundsPdu) — 한 (장비, 버킷) 그룹이 정확히 한 조각에만 들어가므로 AVG·MAX 가
 *   예전 한 문장과 같다(테스트가 같은 입력으로 대조). 경계를 버킷에서 떼면 한 버킷이 두 조각에 나뉘어 평균이 틀린다.
 * ⚠ 데이지체인 합산(v2.598 DB2598-03 — (장비, ts)별 유닛 합, 못 읽은 유닛이 있으면 NULL + partialSamples)은 조각 안에서
 *   그대로다: 한 ts 는 한 조각에만 속한다.
 */
const SLICE_TARGET_MS = 24 * 3_600_000;
export function sliceBoundsPdu(since, until, bucketMs) {
  const b = Math.max(1, Math.floor(Number(bucketMs) || 1));
  const width = Math.max(b, Math.floor(SLICE_TARGET_MS / b) * b);
  const out = [];
  let lo = Number(since);
  const end = Number(until);
  let next = (Math.floor(lo / b) * b) + width;   // 첫 조각 끝도 버킷 경계에 둔다
  while (lo <= end) {
    out.push([lo, Math.min(end, next - 1)]);      // ts 는 정수 — 조각 끝은 다음 경계 - 1(포함)
    lo = next; next += width;
  }
  return out;
}

/**
 * 조회 대상 장비 목록. 지정이 없으면 표의 장비 id 를 **재귀 CTE 건너뛰기 탐색**으로 뽑는다(ix_*_dev 인덱스를 장비마다 한 번씩만 탄다 —
 * DISTINCT 는 인덱스 전체를 훑는다. perf-db '키별 최신값' 규약과 같은 방식).
 */
function devicesOf(db, table, deviceIds) {
  if (deviceIds.length) return [...new Set(deviceIds.map(String))];
  return db.conn.prepare(
    `WITH RECURSIVE d(id) AS (
       SELECT (SELECT MIN(device_id) FROM ${table})
       UNION ALL
       SELECT (SELECT MIN(device_id) FROM ${table} WHERE device_id > d.id) FROM d WHERE d.id IS NOT NULL)
     SELECT id FROM d WHERE id IS NOT NULL`,
  ).all().map((r) => String(r.id));
}

/** 장비마다 · 조각마다 같은 문장을 돌리고 시간 기준으로 양보한다. 결과 행은 버킷 순(같은 버킷 안은 장비 순). */
async function slicedRows(db, table, stmtSql, deviceIds, since, until, bucketMs, { yieldMs } = {}) {
  const yielder = createYielder(yieldMs);
  const stmt = db.conn.prepare(stmtSql);
  const rows = [];
  for (const dev of devicesOf(db, table, deviceIds)) {
    for (const [lo, hi] of sliceBoundsPdu(since, until, bucketMs)) {
      for (const r of stmt.all(dev, lo, hi)) rows.push(r);
      await yielder();
    }
  }
  return rows.sort((a, b) => Number(a.b) - Number(b.b));   // 안정 정렬 — 같은 버킷 안의 장비 순서는 유지
}

/**
 * 전력 시계열 — 장비별(또는 전체 합) 버킷 평균/최대.
 * @param deviceIds 조회 대상 장비 id 배열(빈 배열이면 전체)
 */
export async function powerSeries(deviceIds = [], opts = {}) {
  const db = await open();
  if (!db) return { buckets: [], series: [], unavailable: true };
  const { since, until, bucketMs } = rangeOf(opts);
  // v2.598 DB2598-03: 데이지체인 PDU 는 한 수집 시각(ts)에 유닛마다 한 행이다. 예전에는 행을 그대로
  // 버킷 평균해 **유닛 평균**(1,000W+500W → 750W)을 장비 전력이라 보여줬다. 안쪽에서 (장비, ts)별로
  // 유닛을 **합산**한 뒤 버킷을 만든다. 그 시각에 전력을 못 읽은 유닛이 하나라도 있으면 합은 부분 합
  // (= 거짓 하락)이므로 NULL 로 두고 평균·최대에서 빼며, 뺀 시각 수를 partialSamples 로 밝힌다.
  const rows = await slicedRows(db, 'pdu_sample',
    `SELECT device_id, (ts/${bucketMs}) AS b, AVG(tot) AS avg_w, MAX(tot) AS max_w,
            SUM(CASE WHEN tot IS NULL THEN 1 ELSE 0 END) AS partial
       FROM (SELECT device_id, ts,
                    CASE WHEN COUNT(power_w) = COUNT(*) THEN SUM(power_w) END AS tot
               FROM pdu_sample WHERE device_id = ? AND ts >= ? AND ts <= ?
              GROUP BY device_id, ts)
      GROUP BY device_id, b ORDER BY b ASC`,
    deviceIds, since, until, bucketMs, opts);
  const out = shape(rows, bucketMs, 'avg_w', 'max_w');
  out.partialSamples = rows.reduce((a, r) => a + Number(r.partial || 0), 0);
  return out;
}

/** 온도/습도 시계열 — 센서 단위. */
export async function envSeries(deviceIds = [], opts = {}) {
  const db = await open();
  if (!db) return { buckets: [], series: [], unavailable: true };
  const { since, until, bucketMs } = rangeOf(opts);
  const rows = await slicedRows(db, 'pdu_env',
    `SELECT device_id || '#' || sensor AS device_id, (ts/${bucketMs}) AS b,
            AVG(temp_c) AS avg_w, MAX(temp_c) AS max_w, AVG(humidity_pct) AS avg_h
       FROM pdu_env WHERE device_id = ? AND ts >= ? AND ts <= ?
      GROUP BY device_id, sensor, b ORDER BY b ASC`,
    deviceIds, since, until, bucketMs, opts);
  const out = shape(rows, bucketMs, 'avg_w', 'max_w');
  // 습도는 같은 버킷 축에 별도 배열로 얹는다.
  const idx = new Map(out.bucketKeys.map((b, i) => [b, i]));
  const byKey = new Map(out.series.map((s) => [s.key, s]));
  for (const r of rows) {
    const s = byKey.get(String(r.device_id));
    if (!s) continue;
    if (!s.humidity) s.humidity = new Array(out.buckets.length).fill(null);
    const i = idx.get(Number(r.b));
    if (i != null) s.humidity[i] = r.avg_h == null ? null : Math.round(Number(r.avg_h));
  }
  return out;
}

function shape(rows, bucketMs, avgCol, maxCol) {
  const bset = [...new Set(rows.map((r) => Number(r.b)))].sort((a, b) => a - b);
  const buckets = bset.map((b) => b * bucketMs);
  const idx = new Map(bset.map((b, i) => [b, i]));
  const byDev = new Map();
  for (const r of rows) {
    const k = String(r.device_id);
    if (!byDev.has(k)) byDev.set(k, { key: k, avg: new Array(buckets.length).fill(null), peak: new Array(buckets.length).fill(null) });
    const s = byDev.get(k);
    const i = idx.get(Number(r.b));
    s.avg[i] = r[avgCol] == null ? null : Math.round(Number(r[avgCol]) * 10) / 10;
    s.peak[i] = r[maxCol] == null ? null : Math.round(Number(r[maxCol]) * 10) / 10;
  }
  const series = [...byDev.values()].map((s) => {
    const v = s.avg.filter((x) => x != null);
    const p = s.peak.filter((x) => x != null);
    return { ...s, avgTotal: v.length ? v.reduce((a, b) => a + b, 0) / v.length : null, maxTotal: p.length ? Math.max(...p) : null };
  });
  return { buckets, bucketKeys: bset, bucketMs, series };
}

/** DB 상태(진단 화면용). */
export async function dbStats() {
  const db = await open();
  if (!db) return { unavailable: true, file: FILE };
  // v2.769(점검 R4-D4-01): 집계 함수 하나씩 따로 묻는다(perf-db '집계 함수 2개 이상 한 문장 금지') — MIN·MAX 단독이면
  //   ts 인덱스 끝 한 칸으로 끝나지만, COUNT 와 한 문장이면 표 전체를 훑었다(10대×400일 414ms 실측).
  const one = (sql) => db.conn.prepare(sql).get()?.v ?? null;
  const q = (t) => ({
    n: Number(one(`SELECT COUNT(*) AS v FROM ${t}`) || 0),
    oldest: one(`SELECT MIN(ts) AS v FROM ${t}`),
    newest: one(`SELECT MAX(ts) AS v FROM ${t}`),
  });
  let bytes = 0;
  try { bytes = fs.statSync(FILE).size; } catch { /* */ }
  return { file: FILE, bytes, retainDays: RETAIN_DAYS, sample: q('pdu_sample'), env: q('pdu_env'), bank: q('pdu_bank') };
}

// 시험 전용: 옛 연결을 닫고 워커가 그 파일 연결을 놓을 때까지 동기로 기다린다(bmusage/db.js 와 같은 꼴 — 10회차 스윕이 찾음: 예전에는 닫지 않아
//   워커 등록이 남은 채 시험이 같은 파일을 따로 열어 썼다).
export function _resetForTest() { lockRetry.ok(); try { _db?.conn?.close(); } catch { /* 이미 닫힘 */ } _walReleaseAllSyncForTest(); _db = null; _tick = 0; _unavailable = false; }

/**
 * periodic/backupStore.js — 백업 적재(3절)의 DB 읽기 · 쓰기. 표는 db.js BACKUP_SCHEMA(periodic.db 안).
 *   규칙은 backupLedger.js(순수), 틱 · 조립 연결은 backupService.js.
 * 규약(perf-db): 관측 한 번 · 확정 한 묶음은 트랜잭션(안에 await 없음) — 큰 첫 관측은 관측 줄을 조각 트랜잭션으로 나누고 사이에 양보한다(OR IGNORE 라 멱등) ·
 *   기간 조회 · 연속 실패 조회는 조각 사이에 시간 기준 양보(createYielder) · 정리는 날로 시작하는 키 + 시간 기준 청크 · '키별 최신' 을 GROUP BY + MAX 로 만들지 않는다
 *   (그날 VM 마다 마지막 결과는 행을 읽어 JS 로 고른다 — 법인 · 날 하나라 행 수가 작다). DB 를 못 열면 null(빈 목록과 구분).
 *
 * 데모 원장 분리(반증 5회차 — 사용자 결정 '출처 표지 + 데모 파일 분리'): 관측마다 출처(demo)가 붙어 오고(backupLedger.observeOf — 그 자료를 만든 곳이 정한다),
 *   실제 관측은 실제 원장(periodic.db), 데모 관측은 데모 원장(periodic-demo.db)에 쌓는다. 함수마다 `demo` 로 원장을 고른다 — 한 원장 안에서는 표지 · 숨김 없이 예전 규칙 그대로.
 *   (반증 4회차의 '묶음마다 표지 하나'는 한 법인 · 백업에 데모와 실제가 같이 오면 가를 수 없었다 — 실제 복제 기록을 데모로 지우거나(F2) live 의 데모 복제 잡을 실제로 쌓았다(F5).)
 *  · 옛 기록(출처 표지 전 판이 실제 원장에 쌓은 것)은 splitLegacyDemo 가 **한 번** 가른다 — 법인 id 가 목 데이터 사이트 id 이고 vCenter 등록부에 없는 묶음만 데모 원장으로(사용자 결정).
 *  · 데모 정리(live — mock/demo/purge.js)는 데모 원장을 비운다(wipeDemoLedger). 실제 원장은 건드리지 않는다.
 */
import { getPeriodicDb, getDemoLedgerDb, demoLedgerAbsent, LEGACY_SPLIT_KEY, demoLedgerGen, quarantineDemoLedger, isSqliteCorruptError } from './db.js';
import { chunkedDelete, createPruneFlight } from '../util/chunkedPrune.js';
import { createYielder, yieldTurn } from '../util/timeSlice.js';
import { dayIndex, dayStartMs, DAY_MS, DAY_OFFSET_MAX_MIN } from '../util/dayKey.js';
import { coverSegments, sealStatus, sealCounts, refillable, failStreak, SEAL_LAG_MS, REFILL_DAYS, RAW_KEEP_DAYS, PRODUCTS } from './backupLedger.js';

const DAY = 86_400_000;
const dayOf = (t) => dayIndex(t);
const dayStartOf = (d) => dayStartMs(d);
/**
 * 날 칸이 day 인 줄의 끝난 시각이 있을 수 있는 범위 [시작, 끝) — 그 줄을 쓴 판의 시간대 설정과 무관하다(반증 23회차).
 *   날 칸은 dayIndex(끝난 시각, 그때의 오프셋)이고(원장 첫 릴리스 v3.59 부터 3.86 · 지금 판까지 같은 코어 — 반증 24회차 정정: 앞서 'v3.58' 로 적었다) 오프셋은 ±DAY_OFFSET_MAX_MIN 안이라
 *   [day × 하루 − 14시간, (day + 1) × 하루 + 14시간) 밖의 줄은 그 날일 수 없다(52시간). '지금 설정의 앞뒤 하루' 는 설정 차이가 24시간을 넘으면(+14 ↔ −11 등) 빠뜨린다.
 */
export function dayRowSpan(day) {
  const pad = DAY_OFFSET_MAX_MIN * 60_000;
  return [day * DAY_MS - pad, (day + 1) * DAY_MS + pad];
}
const jsonOr = (s, d) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };
const TARGETS_MAX = 20_000;
/** 관측 줄을 한 트랜잭션에 넣는 상한 — 첫 관측(수만 줄)이 이벤트 루프를 수백 ms 막지 않게(성능 축 P4). */
const OBS_TX_MAX = 4_000;
/** 확정이 밀렸을 때 법인 · 백업 하나가 한 번에 확정하는 날 수(나머지는 다음 관측 — 성능 축 P6). */
const SEAL_BATCH_DAYS = 7;
/** 기간 조회 조각(날). */
const READ_SLICE_DAYS = 7;

/** 원장 고르기 — demo 면 데모 원장(periodic-demo.db), 아니면 실제 원장(periodic.db). */
//   데모 원장을 손상으로 옮겨 새로 만들었으면(demoLedgerGen) 그 원장의 대상 목록 기억을 버린다(새 파일에는 그 줄이 없다 — 반증 6회차 R6-3).
let _demoGenSeen = 0;
const ledgerDb = (demo) => {
  if (demo && demoLedgerGen() !== _demoGenSeen) { _demoGenSeen = demoLedgerGen(); forgetSigs(true); }
  return demo ? getDemoLedgerDb() : getPeriodicDb();
};
/** 데모 원장 쓰기가 손상 오류로 실패하면 그 파일을 옮긴다(다음 관측이 새 파일에 다시 쌓는다 — 데모 자료라 버려도 된다 · 실제 원장은 이렇게 하지 않는다). */
function onDemoWriteError(demo, e) {
  if (!demo || !isSqliteCorruptError(e)) return;
  if (quarantineDemoLedger(e?.message || e)) forgetSigs(true);
}
/** 이 원장을 읽을 때 파일이 없으면 열지 않는다(데모 원장 — 읽기 · 상태 보기가 빈 파일을 만들지 않게). 실제 원장은 예전처럼 연다. */
const absentForRead = (demo) => demo && demoLedgerAbsent();
const _stOf = new WeakMap();   // 연결마다 문장(원장이 둘이다)
/** 그날 대상 목록을 마지막으로 쓴 글자(같으면 다시 쓰지 않는다 — 성능 축 P7 · 재시작 뒤 첫 관측은 한 번 쓴다). 키 앞에 원장('d' · 'r'). */
const _targetsSig = new Map();
const sigKey = (demo, product, vc, day) => `${demo ? 'd' : 'r'}|${product}|${vc}|${day}`;

/**
 * 옛 판(3.86) 줄(kv 없음) 조회(반증 18회차 F1) — 같은 실행(옛 키 · 끝난 시각)이 있는가 · 그날 그 법인에 그 옛 키의 옛 줄이 있는가.
 *   둘 다 **기본 키 색인으로만** 찾는다. obsAt 은 기본 키(product, vm, ended_at) 같음 셋(한 줄). oldRowOfKey 는 기본 키 앞부분(product, vm=옛 키) + 끝난 시각 범위
 *   (dayRowSpan — 그 날 칸을 가질 수 있는 52시간 · 옛 판의 시간대 설정과 무관)로 찾고 날 · 법인 · 표지를 거른다(LIMIT 1). 옛 키마다 기록 한 번 안에서 한 번만 묻는다(oldTraceOnDay memo).
 *   `INDEXED BY sqlite_autoindex_pr_bk_obs_1` — 기본 키 자동 색인은 SQLite 가 지우기를 거부하므로 '그 색인이 없는 원장' 이 없고(22회차 P22-1 의 뿌리가 없다),
 *   통계(sqlite_stat1)가 무엇을 말하든 계획이 같다. 강제하지 않으면 작은 원장에서 만든 낡은 통계('표에 1줄')로 계획기가 표 전체를 훑었다(23회차 P23-1 — 유일 키가 아닌 조회는 다 그렇다).
 *   읽는 양은 그 옛 키의 52시간 줄이 상한이다 — VM 여럿이 옛 키 하나를 나눠 쓰는 법인(3.86 이 VM id 를 128자에서 자름)도 그 키 한 번이다.
 *   옛 줄이 없던 옛 키는 **연결(원장)마다 기록을 넘어** 기억한다(rememberMiss) — 이 판은 옛 줄(kv 없음)을 쓰지 않고 정리 · 가르기는 지우기만 하므로 없던 것은 계속 없다.
 *   예외는 옛 기록 가르기가 데모 원장에 옛 줄을 넣는 것 하나라 그때 데모 원장의 기억을 지운다(splitLegacyDemo → forgetLegacyMiss). 다시 열기 · 재기동은 새 연결이라 새로 시작한다.
 *   그래서 새 실행 없는 관측(10분마다 · 옛 키 법인은 VM 수만큼 옛 키)은 그날 처음 한 번만 찾는다(23회차 실측: 기억하지 않으면 VM 5,850 법인에서 관측마다 23~55ms —
 *   22회차 판 8~33ms보다 느렸다). 찾은 키는 기억하지 않는다(부르는 쪽이 그날을 섞인 날로 적고 그 기록에서 다시 묻지 않는다 · 다음 기록은 다시 찾아 다시 적는다).
 *   지난 판의 실패(모두 반증 재현 — docs/rules/perf-db.md): 18회차 판은 관측마다 (product, vc, day) 색인으로 그날 줄을 훑었고(19회차 P1 — VM 수의 제곱),
 *   19회차 판은 `+vc` · `+day` 로 기본 키 앞부분만 써 공유 옛 키의 이력 전체를 새 실행마다 훑었고(20회차 P20-1 — VM 5,850 · 이력 7일 69.6초 · 끝난 시각 범위가 없었다),
 *   20회차 판은 옛 줄 전용 부분 색인을 열기 때 만들어 periodic.db 전체가 닫혔고(21회차 P21-1 · P21-2), 21회차 판은 (product, vc, day) 색인을 `INDEXED BY` 로 강제해 그 색인이
 *   없으면 기록 · 확정이 멈췄고(22회차 P22-1), 22회차 판은 강제를 빼 낡은 통계에서 표 전체를 훑었다(23회차 P23-1). 업그레이드 판정용으로 스키마 객체를 더하지 말 것.
 */
export const LEGACY_LOOKUP_SQL = Object.freeze({
  obsAt: 'SELECT vc FROM pr_bk_obs WHERE product = ? AND vm = ? AND ended_at = ? AND kv IS NULL',
  oldRowOfKey: 'SELECT 1 AS hit FROM pr_bk_obs INDEXED BY sqlite_autoindex_pr_bk_obs_1 WHERE product = ? AND vm = ? AND ended_at >= ? AND ended_at < ? AND day = ? AND vc = ? AND kv IS NULL LIMIT 1',
});

function stmts(db) {
  const hit = _stOf.get(db);
  if (hit) return hit;
  const st = {
    insObs: db.prepare(`INSERT OR IGNORE INTO pr_bk_obs(product, vm, ended_at, vc, day, state, started_at, name, reason, reason_pub, run_id, seen_at, kv)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`),
    getCursor: db.prepare('SELECT product, vc, last_at, first_day, sealed_to, active_at, src FROM pr_bk_cursor WHERE product = ? AND vc = ?'),
    allCursors: db.prepare('SELECT product, vc, last_at, first_day, sealed_to, active_at, src FROM pr_bk_cursor'),
    putCursor: db.prepare(`INSERT INTO pr_bk_cursor(product, vc, last_at, first_day, sealed_to, active_at, src) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(product, vc) DO UPDATE SET last_at = excluded.last_at, first_day = excluded.first_day, sealed_to = excluded.sealed_to, active_at = excluded.active_at, src = excluded.src`),
    gapSeen: db.prepare(`INSERT INTO pr_bk_seen(product, vc, day, max_gap, lossy) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(product, vc, day) DO UPDATE SET max_gap = MAX(max_gap, excluded.max_gap), lossy = MAX(lossy, excluded.lossy)`),
    freshSeen: db.prepare(`INSERT INTO pr_bk_seen(product, vc, day, first_at, last_at, n_fresh, targets, tkv) VALUES (?, ?, ?, ?, ?, 1, ?, ?)
      ON CONFLICT(product, vc, day) DO UPDATE SET first_at = COALESCE(first_at, excluded.first_at), last_at = excluded.last_at, n_fresh = n_fresh + 1,
        targets = COALESCE(excluded.targets, targets), tkv = COALESCE(excluded.tkv, tkv)`),
    staleSeen: db.prepare(`INSERT INTO pr_bk_seen(product, vc, day, n_stale) VALUES (?, ?, ?, 1)
      ON CONFLICT(product, vc, day) DO UPDATE SET n_stale = n_stale + 1`),
    getSeen: db.prepare('SELECT first_at, last_at, max_gap, lossy, n_fresh, n_stale, targets, tkv FROM pr_bk_seen WHERE product = ? AND vc = ? AND day = ?'),
    obsOfDay: db.prepare('SELECT vm, ended_at, state, name, reason, reason_pub FROM pr_bk_obs WHERE product = ? AND vc = ? AND day = ?'),
    getDay: db.prepare('SELECT status, sealed_at FROM pr_bk_day WHERE day = ? AND product = ? AND vc = ?'),
    obsAt: db.prepare(LEGACY_LOOKUP_SQL.obsAt),
    oldRowOfKey: db.prepare(LEGACY_LOOKUP_SQL.oldRowOfKey),
    putDay: db.prepare(`INSERT INTO pr_bk_day(day, product, vc, status, targets, ended, ok, warn, fail, norun, sealed_at, late) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(day, product, vc) DO UPDATE SET status = excluded.status, targets = excluded.targets, ended = excluded.ended, ok = excluded.ok, warn = excluded.warn,
        fail = excluded.fail, norun = excluded.norun, sealed_at = excluded.sealed_at, late = excluded.late`),
    delVmDay: db.prepare('DELETE FROM pr_bk_vmday WHERE day = ? AND product = ? AND vc = ?'),
    insVmDay: db.prepare(`INSERT OR REPLACE INTO pr_bk_vmday(day, product, vm, vc, state, name, ended_at, reason, reason_pub) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    unknownRefill: db.prepare("SELECT day, product, vc FROM pr_bk_day WHERE day >= ? AND status = 'unknown'"),
    daysBetween: db.prepare('SELECT day, product, vc, status, targets, ended, ok, warn, fail, norun FROM pr_bk_day WHERE day >= ? AND day <= ?'),
    vmFailsBetween: db.prepare("SELECT day, product, vm, vc, state, name, ended_at, reason, reason_pub FROM pr_bk_vmday WHERE day >= ? AND day <= ? AND state = 'fail'"),
    runsOfVm: db.prepare('SELECT ended_at, state FROM pr_bk_obs WHERE product = ? AND vm = ? ORDER BY ended_at DESC LIMIT 40'),
    obsOfVmDays: db.prepare('SELECT day, ended_at, state FROM pr_bk_obs WHERE product = ? AND vm = ? AND day >= ? AND day <= ?'),
    lastOkOfVm: db.prepare("SELECT ended_at FROM pr_bk_obs WHERE product = ? AND vm = ? AND state != 'fail' ORDER BY ended_at DESC LIMIT 1"),
    pruneObs: db.prepare('DELETE FROM pr_bk_obs WHERE rowid IN (SELECT rowid FROM pr_bk_obs WHERE day < ? LIMIT ?)'),
    pruneSeen: db.prepare('DELETE FROM pr_bk_seen WHERE rowid IN (SELECT rowid FROM pr_bk_seen WHERE day < ? LIMIT ?)'),
    pruneDay: db.prepare('DELETE FROM pr_bk_day WHERE rowid IN (SELECT rowid FROM pr_bk_day WHERE day < ? LIMIT ?)'),
    pruneVmDay: db.prepare('DELETE FROM pr_bk_vmday WHERE rowid IN (SELECT rowid FROM pr_bk_vmday WHERE day < ? LIMIT ?)'),
    countObs: db.prepare('SELECT COUNT(*) AS n FROM pr_bk_obs'),
    countDay: db.prepare('SELECT COUNT(*) AS n FROM pr_bk_day'),
  };
  st.legacyMiss = { days: new Map(), n: 0 };   // 옛 줄이 없던 옛 키 — 이 연결(원장)에서 기록을 넘어 기억한다(날 → { n, slots: (백업|법인) → Set } · oldTraceOnDay · rememberMiss)
  _stOf.set(db, st);
  return st;
}

function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { try { db.exec('ROLLBACK'); } catch { /* 이미 끝남 */ } throw e; }
}

/**
 * 업그레이드 뒤 옛 판(3.86) 키 줄 처리(반증 18회차 F1 · 사용자 결정 '다시 넣기 막기 + 그날 확인 불가'). 3.86 은 VM id 를 다듬어(제어 문자 → 공백 · trim · 128자) 키로 썼고
 *   새 판은 원래 id 를 쓴다 — 법인 id 는 같고 VM 키만 바뀐 법인(120자 넘는 vCenter id 등)은 옛 키로 확정한 날에 같은 실행이 새 키로 다시 들어가 이중 집계됐다.
 *   ① 같은 법인 · 같은 실행(옛 키 · 끝난 시각)이 이미 있으면 넣지 않는다 ② 옛 키 · 새 키가 한 날에 섞이면(그날 그 법인에 옛 키 줄이 있거나 그날 대상 목록이 옛 키) 그날을
 *   잃은 날(lossy)로 적어 확인 불가로 확정하고 다시 채우지 않는다 — 옛 줄을 새 키로 옮기지 않는다(사용자 결정 '이전 안 함').
 */
const oldKeysOf = (o) => (typeof o?.old === 'string' && o.old && o.old !== o.vm ? [o.old] : []);
/**
 * 그날 그 법인 · 백업의 옛 판 흔적이 있는가 — 옛 판이 쓴 관측 줄(옛 키마다 기본 키로 찾는다) · 옛 판이 쓴 대상 목록(tkv 없음)의 옛 키. 새 판 줄(kv · tkv = 1)은 보지 않는다.
 *   targets:false 면 관측 줄만 본다(관측 범위 경로 — 그 경로가 대상 목록을 새 키로 바꾼다 · memo 를 쓰지 않는다).
 *   옛 줄이 없던 옛 키는 연결마다 기록을 넘어 기억한다(st.legacyMiss — 위 LEGACY_LOOKUP_SQL 설명). memo: 한 번의 기록(recordCapture) 안에서 (백업, 법인, 날)마다
 *   옛 대상 목록(없음: 아직 · null 없음 · Set)을 **한 번만** 읽는다(대상 목록은 관측 범위 경로가 바꾸므로 기록을 넘어 기억하지 않는다)
 *   (반증 19회차 P1 · 20회차 P20-1 — 공유 옛 키를 관측마다 찾으면 VM 수만큼 · 22회차 V6 — '옛 목록 없음' 도 기억하지 않으면 새 판 대상 목록이 있는 날 관측마다 그 줄을 다시 읽는다).
 *   기록 안에서 낡지 않는다: 이 판의 기록은 kv · tkv 없는 줄을 쓰지 않고, 대상 목록은 그 기록의 넣기가 끝난 뒤 관측 범위 경로에서만 쓰며 그 경로는 대상 목록을 보지 않는다.
 *   예외는 옛 기록 가르기(데모 원장에 옛 줄 · 옛 대상 목록을 옮겨 넣는다)뿐 — 옛 줄 기억은 그때 지우고(forgetLegacyMiss), 대상 목록 memo 는 기록 한 번뿐이라 데모 원장 기록이
 *   트랜잭션 조각 사이에서 양보하는 동안 가르기가 끝나는 경우만 남는다(4,000줄 넘는 첫 관측 · 업그레이드 직후 한 번 — 그 기록의 그날 섞임을 놓칠 수 있다 · 19회차부터 같음 · 관찰).
 *   memo 키는 (백업, 법인, 날) 셋 다 — 하나라도 빼면 앞 법인 · 앞 날 · 다른 백업의 흔적(또는 '흔적 없음')이 뒤에 쓰여 섞인 날을 놓치거나 잘못 적는다(20회차 M6 · M8 · 22회차 V3).
 */
function oldTraceOnDay(st, memo, product, vc, day, olds, { targets = true } = {}) {
  const pv = `${product}|${vc}`;
  const mk = `${pv}|${day}`;
  const lm = st.legacyMiss;
  let slot = lm.days.get(day)?.slots.get(pv);
  let span;
  for (const k of olds) {
    if (slot?.has(k)) continue;
    if (span === undefined) span = dayRowSpan(day);
    if (st.oldRowOfKey.get(product, k, span[0], span[1], day, vc) != null) return true;   // 찾으면 부르는 쪽이 그날을 섞인 날로 적고 다시 묻지 않는다
    slot = rememberMiss(lm, day, pv, k) ?? slot;
  }
  if (!targets) return false;
  let t = memo.get(mk);
  if (t === undefined) {
    const row = st.getSeen.get(product, vc, day);
    const list = row && row.tkv == null ? jsonOr(row.targets, null) : null;
    t = Array.isArray(list) ? new Set(list) : null;
    memo.set(mk, t);
  }
  return t != null && olds.some((k) => t.has(k));
}
/** 옛 줄이 없던 옛 키를 기억한다(연결마다 · 날 → (백업|법인) → 키) — 그 키가 든 칸(Set)을 돌려준다(더 기억하지 못하면 원래 칸 · 없으면 undefined).
 *   찾은 키는 기억하지 않는다 — 그 기록이 되돌려지면(트랜잭션 실패) 섞인 날 표시도 되돌려지므로 다음 기록이 다시 찾아 적어야 한다(시험 R22 ④″).
 *   상한에 닿으면 **넣는 날보다 오래된 날부터 날째** 버리고, 버릴 날이 없으면 더 기억하지 않는다(넘친 키만 다시 찾는다 — 판정은 같다).
 *   통째로 비우던 24회차 판은 날이 바뀔 때 무거운 기록이 두 번이었고(어제 + 오늘이 상한을 넘으면 오늘 것까지 비움) 하루 키가 상한을 넘으면 기록마다 비워
 *   기억이 꺼졌다(반증 25회차 O25-2 · 실측 3.06만 키: 기록마다 3.06만 번 찾음). 늦은 실행(지난날 넣기)은 그보다 새 날을 버리지 않는다(평상시 관측은 오늘이다).
 *   상한: 하루에 쓰는 양은 백업 종류 × 옛 키가 있는 VM 수(최악 — 모든 VM 이 서로 다른 옛 키: 3 × 지금 5,850 ≈ 1.76만 · 30 vCenter 확장 약 7천 ≈ 2.1만 — 추정)라
 *   하루치가 다 들어가는 3만(반증 25회차 O25-3 정정: 24회차 판 주석은 백업 종류를 곱하지 않아 '0.7~1.4만' 이라 적었다).
 *   메모리(실측 · 3만 키 · 128자 · GC 뒤): 칸 하나 영문 4.8MB · 한글 섞임 8.5MB · 백업 3 × 법인 30 × 날로 나뉘면 5.4 · 9.0MB · 현실 배치(60일) 5.6MB ·
 *   키마다 날이 다른 최악 배치 영문 16.4~16.6MB(날 3만 개 — 현실에 없다 · 반증 26 · 27회차 실측). 이 값은 짧은 vCenter id 기준이다 — 날 · 칸마다 '백업|법인'
 *   이름 사본을 따로 두어 id 가 길면 커진다(최악 배치 id 128자 20.1MB · 512자 31.1MB — 같은 배치 24회차 판 18.5 · 29.5MB · 현실 배치(60일) 6.1 · 8.1MB — 반증 27회차 O27-1 실측).
 *   키는 **복사본**으로 기억한다(ownCopy) — 관측의 옛 키는 원래 VM id 에서 자른 글자라 V8 이 원래 글자 전체를 쥔 채 남긴다
 *   (반증 24회차 O2 · 실측: 복사본이면 원래 id 512 · 4,096자 모두 3만 키 4.8MB — 그대로 쥐던 23회차 판은 5만 키 · 4,096자에서 199.6MB).
 *   복사는 기억이 빈 기록(재기동 뒤 · 날 바뀜)에서만 일어난다(2.1만 키 +14ms 실측 — `(' ' + s).slice(1)` 은 더 싸지만 V8 의 평평하게 만들기에 기댄다). */
export const LEGACY_MISS_MAX = 30_000;
/** 같은 글자의 새 사본(원본 글자를 쥐지 않는다) — utf16le 왕복은 짝 없는 대리 글자까지 그대로 둔다(utf8 왕복은 바꾼다). */
const ownCopy = (s) => Buffer.from(s, 'utf16le').toString('utf16le');
function rememberMiss(lm, day, pv, k) {
  let dm = lm.days.get(day);
  let slot = dm?.slots.get(pv);
  if (slot?.has(k)) return slot;
  if (lm.n >= LEGACY_MISS_MAX && !dropOlderDays(lm, day)) return slot;
  if (!dm) { dm = { n: 0, slots: new Map() }; lm.days.set(day, dm); }
  if (!slot) { slot = new Set(); dm.slots.set(ownCopy(pv), slot); }
  slot.add(ownCopy(k)); dm.n += 1; lm.n += 1;
  return slot;
}
/** 상한에 닿았다 — day 보다 오래된 날을 오래된 것부터 날째 버린다. 상한 아래로 내려가면 true · 버릴 날이 없으면 false(그 키는 기억하지 않는다). */
function dropOlderDays(lm, day) {
  const older = [...lm.days.keys()].filter((d) => d < day).sort((a, b) => a - b);
  for (const d of older) {
    lm.n -= lm.days.get(d).n;
    lm.days.delete(d);
    if (lm.n < LEGACY_MISS_MAX) return true;
  }
  return false;
}
/** 이 원장에 옛 줄이 들어왔다(옛 기록 가르기 — 데모 원장) — 기억한 '옛 줄 없음' 을 버린다. 문장을 아직 준비하지 않은 연결이면 기억도 없다. */
function forgetLegacyMiss(db) {
  const lm = _stOf.get(db)?.legacyMiss;
  if (lm) { lm.days.clear(); lm.n = 0; }
}
/** 시험용 — 이 연결의 기억 크기(n · 칸 크기 합 · 날별 수). 운영 코드는 부르지 않는다. */
export function _legacyMissForTest(db) {
  const lm = _stOf.get(db)?.legacyMiss;
  if (!lm) return null;
  let sum = 0; const days = [];
  for (const [d, dm] of lm.days) { let ds = 0; for (const set of dm.slots.values()) ds += set.size; sum += ds; days.push([d, dm.n, ds]); }
  return { n: lm.n, sum, days: days.sort((a, b) => a[0] - b[0]) };
}
/** 섞인 날을 잃은 날로 적는다(트랜잭션 안) — 이미 확정한 날이면 다시 확정한다(확인 불가로). */
function markMixed(st, product, vc, day, dirty, mixed) {
  st.gapSeen.run(product, vc, day, 0, 1);
  mixed.add(`${product}|${vc}|${day}`);
  if (st.getDay.get(day, product, vc)) dirty.set(`${product}|${vc}|${day}`, [product, vc, day]);
}

/** 관측 줄 묶음 넣기(트랜잭션 안) — 새로 넣은 수 · 이미 확정한 날에 새로 들어온 줄(다시 확정할 법인 · 백업 · 날) · 옛 키로 이미 센 실행(넣지 않음). */
function insertObs(st, list, now, dirty, mixed, legacy, memo) {
  let inserted = 0;
  for (const o of list) {
    const day = dayOf(o.endedAt);
    const olds = oldKeysOf(o);
    if (olds.length && st.obsAt.get(o.product, olds[0], o.endedAt)?.vc === o.vc) { legacy.skipped += 1; continue; }   // ① 옛 키로 이미 센 실행
    const r = st.insObs.run(o.product, o.vm, o.endedAt, o.vc, day, o.state, o.startedAt ?? null, o.name || null, o.reason ?? null, o.reasonPub ?? null, o.runId ?? null, now);
    if (Number(r.changes) > 0) {
      inserted += 1;
      if (st.getDay.get(day, o.product, o.vc)) dirty.set(`${o.product}|${o.vc}|${day}`, [o.product, o.vc, day]);
      // ② 새 키가 옛 키 날에 — 이미 섞인 날로 적었으면 다시 보지 않는다(반증 19회차 P1)
      if (olds.length && !mixed.has(`${o.product}|${o.vc}|${day}`) && oldTraceOnDay(st, memo, o.product, o.vc, day, olds)) markMixed(st, o.product, o.vc, day, dirty, mixed);
    }
  }
  return inserted;
}

/**
 * 관측 한 번을 한 원장에 쌓는다(demo 로 고른다 — 출처가 다른 관측은 부르는 쪽이 나눠 따로 부른다). 관측 줄이 많으면(첫 관측) 앞 조각들을 따로 트랜잭션으로 넣고
 *   사이에 양보한 뒤, 마지막 트랜잭션이 나머지 줄 · 관측 범위 · 커서를 쓴다.
 * @param {{obs:object[], seen:object[], now:number, demo?:boolean}} a backupLedger.observeOf 결과(한 출처) + 관측 시각 + 원장
 * @returns {Promise<{ok:boolean, inserted?:number, dirty?:Array<[string,string,number]>, reason?:string}>}
 */
export async function recordCapture({ obs = [], seen = [], now = Date.now(), demo = false }) {
  const db = await ledgerDb(demo);
  if (!db) return { ok: false, reason: 'db-unavailable' };
  const dirty = new Map();
  const mixed = new Set(); const legacy = { skipped: 0 };   // 옛 판 키(반증 18회차 F1) — 섞여 확인 불가로 적은 날 · 옛 키로 이미 있어 넣지 않은 실행
  const traceMemo = new Map();   // (백업, 법인, 날) → 옛 판 대상 목록 — 기록 한 번 안에서 한 번만 읽는다(반증 19 · 22회차 · 옛 줄 없던 옛 키는 연결마다 — 23회차 · oldTraceOnDay)
  let inserted = 0;
  try {
    // 문장 준비도 try 안 — 준비 실패(스키마: 손으로 고친 원장 등)도 '적재하지 못함' 으로 돌려준다(반증 22회차 P22-1 은 try 밖에서 던져 관측 전체가 거부로 끝났다)
    const st = stmts(db);
    let i = 0;
    while (obs.length - i > OBS_TX_MAX) {
      const part = obs.slice(i, i + OBS_TX_MAX);
      inserted += tx(db, () => insertObs(st, part, now, dirty, mixed, legacy, traceMemo));
      i += OBS_TX_MAX;
      await yieldTurn();
    }
    const rest = i ? obs.slice(i) : obs;
    const sigs = [];   // 커밋한 뒤에만 기억한다(되돌린 트랜잭션이 '썼다' 로 남지 않게)
    tx(db, () => {
      inserted += insertObs(st, rest, now, dirty, mixed, legacy, traceMemo);
      for (const s of seen) {
        const cur = st.getCursor.get(s.product, s.vc);
        const base = { last: cur?.last_at ?? null, first: cur?.first_day ?? null, sealedTo: cur?.sealed_to ?? null, src: cur?.src ?? null };
        if (s.fresh && s.dataAt != null) {
          const step = coverSegments(base.last, s.dataAt, { dayOf, dayStartOf, product: s.product, horizon: s.horizon, windowMs: s.windowMs });
          if (step.advance) {
            // 결과 출처가 바뀌었으면(복제 — 담당 엣지 교대 · 중앙 ↔ 엣지) 그 틈은 잃은 틈 — 옛 출처가 끝낸 실행을 새 출처 기록은 모른다(반증 F5)
            const srcChanged = s.src != null && base.src != null && s.src !== base.src;
            for (const [d, gap, lossy] of step.segs) st.gapSeen.run(s.product, s.vc, d, gap, lossy || srcChanged ? 1 : 0);
            const day = dayOf(s.dataAt);
            // ② 새 키 대상 목록을 옛 키 관측 줄이 있는 날에 쓴다 — 그날은 옛 키 · 새 키가 섞인다(대상 · 실행 없음이 VM 하나를 둘로 센다). 대상 목록은 곧 새 키로 바뀌므로 줄만 본다.
            const olds = Array.isArray(s.olds) ? s.olds.filter((k) => typeof k === 'string' && k) : [];
            if (olds.length && !mixed.has(`${s.product}|${s.vc}|${day}`) && oldTraceOnDay(st, null, s.product, s.vc, day, olds, { targets: false })) markMixed(st, s.product, s.vc, day, dirty, mixed);
            let targets = Array.isArray(s.targets) ? JSON.stringify(s.targets.slice(0, TARGETS_MAX)) : null;
            const sk = sigKey(demo, s.product, s.vc, day);
            if (targets != null && _targetsSig.get(sk) === targets) targets = null;   // 같은 목록 — 다시 쓰지 않는다(COALESCE 가 둔다)
            else if (targets != null) sigs.push([sk, targets]);
            st.freshSeen.run(s.product, s.vc, day, s.dataAt, s.dataAt, targets, targets != null ? 1 : null);
            const first = base.first ?? dayOf(s.dataAt);
            // 처음 적재하는 법인 · 백업 — 그 앞날은 확정하지 않는다(적재 전 · 소급 없음)
            st.putCursor.run(s.product, s.vc, s.dataAt, first, base.sealedTo ?? first - 1, now, s.src ?? base.src);
            continue;
          }
        } else st.staleSeen.run(s.product, s.vc, dayOf(now));
        if (cur) st.putCursor.run(s.product, s.vc, base.last, base.first, base.sealedTo, now, base.src);
      }
    });
    for (const [k, v] of sigs) { _targetsSig.delete(k); _targetsSig.set(k, v); }
    while (_targetsSig.size > 2_000) _targetsSig.delete(_targetsSig.keys().next().value);
    return { ok: true, inserted, dirty: [...dirty.values()], ...(legacy.skipped || mixed.size ? { legacy: { skipped: legacy.skipped, mixedDays: mixed.size } } : {}) };
  } catch (e) { onDemoWriteError(demo, e); return { ok: false, reason: String(e?.message || e).slice(0, 200), inserted }; }
}

/** 법인 · 백업 · 날 하나를 확정해 쓴다(트랜잭션 안에서 부른다). */
function sealOneTx(st, product, vc, day, cursor, now) {
  const dayEnd = dayStartOf(day + 1);
  const seen = st.getSeen.get(product, vc, day);
  const status = sealStatus({ product, day, dayEnd, firstDay: cursor?.first_day ?? null, cursorAt: cursor?.last_at ?? null,
    seenRow: seen ? { maxGap: seen.max_gap, lossy: Number(seen.lossy) > 0 } : null });
  if (status == null) return null;
  const prev = st.getDay.get(day, product, vc);
  const late = prev ? 1 : 0;
  st.delVmDay.run(day, product, vc);
  if (status !== 'known') {
    st.putDay.run(day, product, vc, 'unknown', null, null, null, null, null, null, now, late);
    return 'unknown';
  }
  const rows = st.obsOfDay.all(product, vc, day).map((r) => ({ vm: r.vm, endedAt: r.ended_at, state: r.state, name: r.name, reason: r.reason, reasonPub: r.reason_pub }));
  // 대상 목록은 그날 신선한 관측의 것만 — 없으면(그날 내내 못 읽고 늦게 채운 날) 대상 · 실행 없음은 모름(null). 다른 날 목록으로 지어내지 않는다(반증 F3 · R1).
  const targets = jsonOr(seen?.targets, null);
  const { counts: c, last } = sealCounts(rows, targets);
  st.putDay.run(day, product, vc, 'known', c.targets, c.ended, c.ok, c.warn, c.fail, c.norun, now, late);
  for (const o of last) if (o.state === 'fail') st.insVmDay.run(day, product, o.vm, vc, o.state, o.name || null, o.endedAt, o.reason ?? null, o.reasonPub ?? null);
  return 'known';
}

/**
 * 확정 — ① 날이 끝나고 SEAL_LAG 가 지난 날(법인 · 백업마다 확정한 다음 날부터 · 한 번에 SEAL_BATCH_DAYS 까지) ② 이미 확정한 날에 늦게 들어온 관측(dirty)
 *   ③ 확인 불가였던 날 중 실행 기록이 남는 백업(Bareos · VM 백업)이고 REFILL_DAYS 안이며 그 뒤 신선하게 읽은 것(잃은 틈이 있던 날은 다시 확정해도 확인 불가). 한 트랜잭션.
 *   지금 등록에서 빠진 법인(마지막으로 본 시각이 그날 끝보다 앞)은 확정하지 않고 기다린다 — 3절은 그 줄을 '확정 대기' 로 확인 불가에 넣는다(pendingOf).
 *   demo 로 원장을 고른다(원장마다 따로 부른다).
 * @returns {Promise<{ok:boolean, sealed?:number, resealed?:number, reason?:string}>}
 */
export async function sealDue({ now = Date.now(), dirty = [], demo = false } = {}) {
  const db = await ledgerDb(demo);
  if (!db) return { ok: false, reason: 'db-unavailable' };
  const st = stmts(db);
  const dueDay = dueDayOf(now);
  const rawFloor = dayOf(now) - RAW_KEEP_DAYS + 1;
  try {
    return tx(db, () => {
      let sealed = 0; let resealed = 0;
      const cursors = new Map(st.allCursors.all().map((c) => [`${c.product}|${c.vc}`, c]));
      for (const c of cursors.values()) {
        if (c.first_day == null) continue;
        let to = c.sealed_to ?? c.first_day - 1;
        const start = Math.max(to + 1, rawFloor);
        for (let d = start; d <= Math.min(dueDay, start + SEAL_BATCH_DAYS - 1); d++) {
          // 그날이 끝난 뒤 이 법인 · 백업을 한 번도 보지 못했다(관측이 멈췄거나 등록에서 빠졌다) — 지금은 확정하지 않고 기다린다(건너뛰어 줄을 잃지 않게).
          if (c.active_at == null || c.active_at < dayStartOf(d + 1)) break;
          to = d;
          if (sealOneTx(st, c.product, c.vc, d, c, now) != null) sealed += 1;
        }
        if (to !== c.sealed_to) st.putCursor.run(c.product, c.vc, c.last_at, c.first_day, to, c.active_at, c.src ?? null);
      }
      const again = new Map((Array.isArray(dirty) ? dirty : []).filter((x) => x[2] >= rawFloor).map((x) => [x.join('|'), x]));
      for (const r of st.unknownRefill.all(dayOf(now) - REFILL_DAYS)) {
        if (!refillable(r.product)) continue;
        const c = cursors.get(`${r.product}|${r.vc}`);
        if (c?.last_at == null || c.last_at < dayStartOf(r.day + 1)) continue;
        const seen = st.getSeen.get(r.product, r.vc, r.day);
        if (seen && Number(seen.lossy) > 0) continue;   // 잃은 틈이 있던 날 — 다시 봐도 확인 불가(매 관측 같은 일을 되풀이하지 않는다)
        again.set(`${r.product}|${r.vc}|${r.day}`, [r.product, r.vc, r.day]);
      }
      for (const [product, vc, day] of again.values()) {
        const c = cursors.get(`${product}|${vc}`);
        if (!c || day > (c.sealed_to ?? -Infinity)) continue;   // 아직 확정하지 않은 날 — ①이 한다
        if (sealOneTx(st, product, vc, day, c, now) != null) resealed += 1;
      }
      return { ok: true, sealed, resealed };
    });
  } catch (e) { onDemoWriteError(demo, e); return { ok: false, reason: String(e?.message || e).slice(0, 200) }; }
}

/** 확정할 때가 된 마지막 날(날이 끝나고 SEAL_LAG 가 지난 날). */
export const dueDayOf = (now) => dayOf(now - SEAL_LAG_MS) - 1;

/** 가장 이른 적재 시작 날(없으면 null). */
function firstDayOf(cursors) {
  let m = null;
  for (const c of cursors) if (Number.isFinite(c.first_day) && (m == null || c.first_day < m)) m = c.first_day;
  return m;
}
const EMPTY_LEDGER = () => ({ dayRows: [], vmRows: [], firstDay: null, pending: [] });
/**
 * 기간의 확정 결과(앞 기간 p0 부터 이번 기간 끝 d1 까지 — 작다) · 이번 기간(d0 ~ d1)의 실패 VM 줄(조각 사이 양보) · 적재 시작 날 · 확정 대기 줄.
 *   demo 로 원장을 고른다(live 는 실제 원장 · 데모 모드는 데모 원장 — 부르는 쪽이 정한다). DB 를 못 열면 null · 데모 원장 파일이 아직 없으면 빈 원장.
 */
export async function ledgerFor({ p0, d0, d1, now = Date.now(), demo = false }) {
  if (absentForRead(demo)) return EMPTY_LEDGER();
  const db = await ledgerDb(demo);
  if (!db) return null;
  const st = stmts(db);
  const maybeYield = createYielder(15);
  const cursors = st.allCursors.all();
  const dayRows = st.daysBetween.all(p0, d1);
  await maybeYield();
  const vmRows = [];
  for (let a = d0; a <= d1; a += READ_SLICE_DAYS) {
    for (const r of st.vmFailsBetween.all(a, Math.min(d1, a + READ_SLICE_DAYS - 1))) {
      vmRows.push({ day: r.day, product: r.product, vm: r.vm, vc: r.vc, state: r.state, name: r.name, endedAt: r.ended_at, reason: r.reason, reasonPub: r.reason_pub });
    }
    await maybeYield();
  }
  return { dayRows, vmRows, firstDay: firstDayOf(cursors), pending: pendingOf(cursors, dayRows, { d0: p0, d1, dueDay: dueDayOf(now) }) };
}

/** 이보다 오래 보지 못한 법인 · 백업은 '없어졌다' 로 본다 — 확정 대기로 세지 않는다(지운 vCenter 가 앞으로의 모든 회차에 확인 불가로 남지 않게). */
export const RETIRE_MS = 7 * DAY;
/** 확정할 때가 지났는데 아직 확정하지 않은(그 법인을 날 끝 뒤 보지 못해 기다리는) 법인 · 백업 · 날(순수). */
export function pendingOf(cursors, dayRows, { d0, d1, dueDay }) {
  const have = new Set((dayRows || []).map((r) => `${r.day}|${r.product}|${r.vc}`));
  const out = [];
  for (const c of cursors || []) {
    if (c.first_day == null || c.active_at == null) continue;
    const from = Math.max(d0, c.first_day, (c.sealed_to ?? c.first_day - 1) + 1);
    for (let d = from; d <= Math.min(d1, dueDay); d++) {
      if (c.active_at < dayStartOf(d) - RETIRE_MS) break;
      if (!have.has(`${d}|${c.product}|${c.vc}`)) out.push({ product: c.product, vc: c.vc, day: d });
    }
  }
  return out;
}

/**
 * VM 몇 대의 연속 실패 · 마지막 성공 · 최근 실행(관측 원본 — RAW_KEEP_DAYS 안 · 최근 40건). keys = [`${product}|${vm}`]. 키 사이 양보(성능 축 P2).
 *   demo 로 원장을 고른다(데모 출처 관측은 데모 원장에만 있다 — 실제 VM 의 줄에 데모 줄이 섞이지 않는다).
 */
export async function vmFacts(keys, { demo = false } = {}) {
  if (absentForRead(demo)) return new Map();
  const db = await ledgerDb(demo);
  if (!db) return new Map();
  const st = stmts(db);
  const maybeYield = createYielder(15);
  const out = new Map();
  for (const k of keys || []) {
    const i = k.indexOf('|');
    const product = k.slice(0, i); const vm = k.slice(i + 1);
    if (!PRODUCTS.includes(product) || !vm) continue;
    const runs = st.runsOfVm.all(product, vm).map((r) => ({ endedAt: r.ended_at, state: r.state }));
    const ok = st.lastOkOfVm.get(product, vm);
    out.set(k, { streak: failStreak(runs), lastOkAt: ok ? ok.ended_at : null, runs });
    await maybeYield();
  }
  return out;
}

/** VM 몇 대의 날마다 마지막 결과(주간 줄무늬). 키 사이 양보 · demo 로 원장을 고른다. */
export async function vmDayStates(keys, d0, d1, { demo = false } = {}) {
  if (absentForRead(demo)) return new Map();
  const db = await ledgerDb(demo);
  if (!db) return new Map();
  const st = stmts(db);
  const maybeYield = createYielder(15);
  const out = new Map();
  for (const k of keys || []) {
    const i = k.indexOf('|');
    const product = k.slice(0, i); const vm = k.slice(i + 1);
    const last = new Map();
    for (const r of st.obsOfVmDays.all(product, vm, d0, d1)) {
      const cur = last.get(r.day); if (!cur || r.ended_at > cur.at) last.set(r.day, { at: r.ended_at, state: r.state });
    }
    out.set(k, [...last.entries()].map(([day, v]) => ({ day, state: v.state })));
    await maybeYield();
  }
  return out;
}

const _prune = createPruneFlight();
/** 한 원장의 정리(관측 원본 · 범위는 RAW_KEEP_DAYS, 확정 결과는 keepDays 밖 — 시간 기준 청크 · 한 청크 50ms 목표 — 성능 축 P3). */
async function pruneOne(db, keepDays, now, label) {
  const st = stmts(db);
  const today = dayOf(now);
  const o = (t) => ({ label: `periodic.bk${label}.${t}`, targetMs: 50 });
  let deleted = 0;
  deleted += Number((await chunkedDelete(st.pruneObs, [today - RAW_KEEP_DAYS], o('obs')))?.deleted) || 0;
  deleted += Number((await chunkedDelete(st.pruneSeen, [today - RAW_KEEP_DAYS], o('seen')))?.deleted) || 0;
  const keep = Number(keepDays);
  if (Number.isFinite(keep) && keep > 0) {
    deleted += Number((await chunkedDelete(st.pruneDay, [today - keep], o('day')))?.deleted) || 0;
    deleted += Number((await chunkedDelete(st.pruneVmDay, [today - keep], o('vmday')))?.deleted) || 0;
  }
  return deleted;
}
/** 두 원장을 정리한다(데모 원장은 파일이 있을 때만 — 정리 틱이 빈 파일을 만들지 않게). */
export async function pruneBackup(keepDays, now = Date.now()) {
  const db = await getPeriodicDb();
  return _prune.run('all', async () => {
    let deleted = 0;
    if (db) deleted += await pruneOne(db, keepDays, now, '');
    if (!demoLedgerAbsent()) {
      const dd = await getDemoLedgerDb();
      if (dd) deleted += await pruneOne(dd, keepDays, now, '.demo');
    }
    return { deleted };
  });
}

/** 화면 '적재 상태' — 그 원장의 행 수 · 적재 시작 날(demo 로 고른다 — 데모 모드는 데모 원장). 데모 원장 파일이 없으면 0 · 없음. */
export async function backupLedgerInfo({ demo = false } = {}) {
  const tag = demo ? { ledger: 'demo' } : { ledger: 'main' };
  if (absentForRead(demo)) return { obs: 0, days: 0, firstDay: null, firstDayAt: null, ...tag };
  const db = await ledgerDb(demo);
  if (!db) return null;
  const st = stmts(db);
  const first = firstDayOf(st.allCursors.all());
  return { obs: st.countObs.get()?.n ?? 0, days: st.countDay.get()?.n ?? 0, firstDay: first, firstDayAt: first != null ? dayStartOf(first) : null, ...tag };
}

/* ── 데모 원장 비우기 · 옛 기록 가르기 ── */
/** 원장 표와 칸(옮기기 · 비우기 — 칸 목록을 밝혀 쓴다: 앞 빌드가 더한 칸이 있어도 같은 칸만 옮긴다). 커서는 마지막(확정은 커서가 있어야 한다). */
const LEDGER_TABLES = Object.freeze([
  ['pr_bk_obs', 'product, vm, ended_at, vc, day, state, started_at, name, reason, reason_pub, run_id, seen_at, kv'],
  ['pr_bk_seen', 'product, vc, day, first_at, last_at, max_gap, lossy, n_fresh, n_stale, targets, tkv'],
  ['pr_bk_day', 'day, product, vc, status, targets, ended, ok, warn, fail, norun, sealed_at, late'],
  ['pr_bk_vmday', 'day, product, vm, vc, state, name, ended_at, reason, reason_pub'],
  ['pr_bk_cursor', 'product, vc, last_at, first_day, sealed_to, active_at, src'],
]);
const forgetSigs = (demo) => { const p = demo ? 'd|' : 'r|'; for (const k of [..._targetsSig.keys()]) if (k.startsWith(p)) _targetsSig.delete(k); };

/**
 * 데모 원장을 비운다(live 의 데모 정리 단계 — backupService.purgeDemoLedger 가 부른다). 파일이 없으면 열지 않는다(0). 연결은 닫지 않는다(진행 중인 읽기가 쥐고 있을 수 있다).
 * @returns {Promise<number|null>} 지운 줄 수 · DB 를 못 열면 null
 */
export async function wipeDemoLedger() {
  if (demoLedgerAbsent()) return 0;
  const db = await getDemoLedgerDb();
  if (!db) return null;
  let n = 0;
  try {
    for (const [t] of LEDGER_TABLES) {
      const stmt = db.prepare(`DELETE FROM ${t} WHERE rowid IN (SELECT rowid FROM ${t} LIMIT ?)`);
      n += Number((await chunkedDelete(stmt, [], { label: `periodic.bk.demo.wipe.${t}`, targetMs: 50, maxRows: 0 }))?.deleted) || 0;
    }
  } catch (e) {
    // 손상된 데모 원장은 옮기는 것이 곧 비우기다(새 파일은 비어 있다) — 못 옮기면 그대로 던진다(정리 단계가 오류로 남긴다)
    if (!(isSqliteCorruptError(e) && quarantineDemoLedger(e?.message || e))) throw e;
  }
  forgetSigs(true);   // 비운 원장에 '같은 대상 목록' 이라 쓰지 않고 넘어가지 않게(그날 대상 목록을 잃는다)
  return n;
}

export { LEGACY_SPLIT_KEY };
const SPLIT_CHUNK = 1_000;
/**
 * 옛 기록 가르기(**한 번** — 사용자 결정 '목 사이트 id + 등록부에 없음'): 출처 표지 전 판이 실제 원장에 쌓은 줄 중 법인(vc)이 isDemoVc 인 것을 데모 원장으로 옮긴다.
 *   isDemoVc 는 부르는 쪽(backupService)이 정한다 — 목 데이터 사이트 id 이고 vCenter 등록부에 그 id 가 없음(모드 · 시각과 무관). 나머지는 실제 그대로.
 *  · 끝나면 실제 원장의 pr_bk_meta 에 적는다(새로 만든 원장은 db.js 가 만들 때 적는다 — 옛 기록이 없다). 다음부터는 하지 않는다.
 *  · 줄 묶음마다 데모 원장에 먼저 넣고(커밋) 실제 원장에서 지운다(커밋) — 사이에 멈추면 다음 번이 같은 줄을 다시 넣고(OR IGNORE) 지운다(멱등 · 잃지 않음).
 * @param {{isDemoVc:(vc:string)=>boolean}} a
 * @returns {Promise<{ok:boolean, done?:boolean, moved?:number, vcs?:string[], reason?:string}>}
 */
export async function splitLegacyDemo({ isDemoVc, now = Date.now() }) {
  const db = await getPeriodicDb();
  if (!db) return { ok: false, reason: 'db-unavailable' };
  const getMeta = db.prepare('SELECT v FROM pr_bk_meta WHERE k = ?');
  if (getMeta.get(LEGACY_SPLIT_KEY)) return { ok: true, done: true, moved: 0 };
  // 옮길 (백업, 법인) — 표마다 DISTINCT(관측 · 범위는 (product, vc, …) 색인을 탄다 · 확정 표는 작다). 한 번 하는 일이라 표 사이에만 양보한다.
  const pairs = new Map();
  for (const [t] of LEDGER_TABLES) {
    for (const r of db.prepare(`SELECT DISTINCT product, vc FROM ${t}`).all()) if (isDemoVc(String(r.vc))) pairs.set(`${r.product}|${r.vc}`, [String(r.product), String(r.vc)]);
    await yieldTurn();
  }
  const vcs = new Set([...pairs.values()].map(([, v]) => v));
  let moved = 0;
  if (pairs.size) {
    const dd = await getDemoLedgerDb();
    if (!dd) return { ok: false, reason: 'demo-db-unavailable' };
    for (const [t, cols] of LEDGER_TABLES) {
      const names = cols.split(',').map((c) => c.trim());
      const pick = db.prepare(`SELECT rowid AS rid, ${cols} FROM ${t} WHERE product = ? AND vc = ? LIMIT ${SPLIT_CHUNK}`);
      const put = dd.prepare(`INSERT OR IGNORE INTO ${t}(${cols}) VALUES (${names.map(() => '?').join(', ')})`);
      const del = db.prepare(`DELETE FROM ${t} WHERE rowid = ?`);
      for (const [product, vc] of pairs.values()) {
        for (;;) {
          const rows = pick.all(product, vc);
          if (!rows.length) break;
          tx(dd, () => { for (const r of rows) put.run(...names.map((c) => r[c])); });
          forgetLegacyMiss(dd);   // 데모 원장에 옛 줄(kv 없음)이 들어왔다 — 기억한 '옛 줄 없음' 이 틀릴 수 있다(반증 23회차)
          tx(db, () => { for (const r of rows) del.run(r.rid); });
          moved += rows.length;
          await yieldTurn();
        }
      }
    }
    forgetSigs(false); forgetSigs(true);
  }
  db.prepare('INSERT OR REPLACE INTO pr_bk_meta(k, v) VALUES (?, ?)').run(LEGACY_SPLIT_KEY, JSON.stringify({ at: now, moved, vcs: [...vcs].slice(0, 200) }));
  return { ok: true, done: false, moved, vcs: [...vcs] };
}

export function _resetBackupStoreForTest() { _targetsSig.clear(); }
export { DAY };

/**
 * util/walCheckpointerWorker.js — WAL 체크포인트 워커 스레드 본체(v3.80 · 주 스레드 쪽은 walCheckpointer.js — 그 머리말이 규약이다).
 *
 * 등록된 DB 파일마다 연결 하나를 열어 두고, WAL 이 바뀐 파일만 CKPT_GAP_MS 간격으로 `PRAGMA wal_checkpoint(PASSIVE)` 를 한다.
 * PASSIVE 는 쓰기 잠금을 잡지 않는다 — 주 스레드의 쓰기 · 읽기를 기다리게 하지 않는다(RESTART · TRUNCATE 는 쓰기 잠금을 잡아 주 스레드의
 * BEGIN 이 busy_timeout 만큼 동기로 기다릴 수 있으므로 쓰지 않는다). busy_timeout 은 0 — 이 스레드도 기다리지 않는다(다음 틱에 다시).
 * 페이지 복사 · fsync(WAL · 본체)가 모두 이 스레드에서 일어난다.
 *
 * 다 옮겼으면 **WAL 다시 시작도 이 스레드가 한다**(walCheckpointer.js 머리말 'WAL 다시 시작도 워커가 한다'): 다 옮긴 WAL 에 처음 쓰는 연결이 헤더를 fsync 하므로,
 *   같은 차례 안에서 값이 그대로인 `PRAGMA user_version` 을 써 그 fsync 를 여기서 치른다(내용 변화 없음 · 프레임 하나). 차례(잠금 낱말)를 주 스레드가 쥐고 있으면
 *   그 파일은 이번 틱을 건너뛴다 — 주 스레드를 기다리게 하지 않는다. 다시 시작 쓰기가 실패하면(주 스레드가 차례 없이 쓰는 중) 그대로 둔다 — 주 연결이 예전처럼 다시 시작한다.
 *
 * WAL 크기 상한(v3.84 — walCheckpointer.js 머리말 'WAL 크기 상한'): WAL 파일이 SOFT 를 넘으면 간격(GAP)을 무시하고 그 틱에 옮기고, 주 스레드의 'kick' 이 오면
 *   바로 한 틱 돈다. 이 연결에도 `journal_size_limit=LIMIT`(≤ SOFT) — 다시 시작한 첫 커밋(user_version 쓰기)이 파일을 그 크기로 자른다(처음 판은 커진 WAL 이 그대로 남았다).
 *
 * openSqlite 를 쓰지 않는다(audit2613f 예외): 주 스레드가 openSqlite 로 이미 연 WAL 파일에 붙는 체크포인트 전용 연결이다 — 권한 · 저널 모드는
 *   주 연결이 정했고, busy_timeout 은 0 이어야 한다(openSqlite 는 기다린다). 워커 스레드가 아닐 때(import 만 했을 때)는 아무것도 하지 않는다
 *   (공용 유틸 전수 import 시험 · 실수로 주 스레드에서 불러도 타이머를 띄우지 않게).
 */
import { parentPort, workerData } from 'node:worker_threads';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileMissing } from './fileMissing.js';

// 기본값 — 주 스레드(walCheckpointer.TICK_MS · GAP_MS)가 늘 workerData 로 넘긴다. 두 값이 어긋나지 않게 시험이 대조한다(WAL 반증 3 T2 — 따로 둔 리터럴이 시험 밖이었다).
export const DEFAULT_TICK_MS = 2_000;
export const DEFAULT_GAP_MS = 10_000;
const TICK_MS = Math.max(50, Number(workerData?.tickMs) || DEFAULT_TICK_MS);
const GAP_MS = Math.max(0, Number(workerData?.gapMs ?? DEFAULT_GAP_MS));
const STALL_MS = Math.max(100, Number(workerData?.stallMs) || 5 * 60_000);
const SOFT = Math.max(4096, Math.floor(Number(workerData?.softBytes) || 32 * 1024 * 1024));   // WAL 크기 상한(바이트) — 주 스레드와 같은 값(workerData)
const LIMIT = Math.min(SOFT, Math.max(0, Math.floor(Number(workerData?.limitBytes ?? 4 * 1024 * 1024))));   // journal_size_limit — 상한보다 크면 다시 시작해도 상한 넘음이 풀리지 않는다
const mono = () => performance.now();   // ⚠ 간격은 단조 시계로 — 벽시계가 뒤로 가면 Date.now 차가 음수라 그만큼 체크포인트를 건너뛰었다(반증 F1 재현)
const conns = new Map();   // file → { db, lastMtime, lastAt, dirtySince, lock:Int32Array|null, ck, uv, id:'dev:ino'|null }
// v3.82 안전망: 'remove' 때 그 경로가 **연 때와 다른 파일**(지워졌거나 다시 만들어짐)이면 닫지 않고 여기 쥐고 있는다 — 마지막 연결이 닫힐 때
//   SQLite 가 `<경로>-wal` 을 경로로 지워 새 파일의 WAL 을 지우는 것을 막는다(walCheckpointer.js 머리말 ⚠). 정상 경로(walReleased 뒤에 지우기)에서는 생기지 않는다.
const zombies = [];
function idOf(file) { try { const st = fs.statSync(file); return `${st.dev}:${st.ino}`; } catch { return null; } }
const FREE = 0; const WORKER = 2;
let kickPending = false;

function statOf(file) { try { return fs.statSync(`${file}-wal`); } catch { return null; } }
function mtimeOf(file) { return statOf(file)?.mtimeMs ?? null; }

/*
 * WAL 반증 2 X1(v3.80 부터 — 재현 · 새 DB 파일에 첫 스키마 · 쓰기가 들어가는 순간 — WAL 반증 3 모형): 이 연결은 busy_timeout 0 이라 등록 중 스키마 읽기(prepare)가 주 스레드의 쓰기와 겹치면
 *   'database is locked' 로 한 번에 실패했고, 그 파일은 프로세스가 끝날 때까지 'off'(주 스레드 1,000쪽 자동 체크포인트)였다 — 다시 시도도 로그도 없었다
 *   (host-temp.db 가 빠진 것으로 추정한 회차는 주 스레드 fsync 432회 · 51초). 잠김(BUSY · LOCKED)이면 연결을 닫고 ADD_RETRY_MS 간격으로 다시 연다 — 기다리는 동안 주 연결은
 *   'pending'(방어선 HARD_PAGES)이다. 그 사이 'remove' 나 새 'add'(다시 연 파일 — 새 seq)가 오면 옛 시도는 그만둔다. 끝내 못 하면 거절과 시도 수를 보낸다.
 *   실패한 연결은 닫는다(예전에는 열린 채 버려졌다).
 */
export const ADD_RETRY_MS = Object.freeze([100, 300, 1_000, 3_000, 10_000]);
const ADD_RETRY = (Array.isArray(workerData?.addRetryMs) ? workerData.addRetryMs : ADD_RETRY_MS).map(Number).filter((x) => Number.isFinite(x) && x >= 0).slice(0, 10);   // 시험 주입(짧게)
const _addSeq = new Map();   // file → 진행 중인 등록의 seq(다시 시도가 아직 유효한가)
export const isBusyError = (e) => /database is locked|database table is locked|SQLITE_BUSY|SQLITE_LOCKED/i.test(String(e?.message || e));
function tryAdd(m, attempt) {
  if (_addSeq.get(m.file) !== m.seq) return;   // 그 사이 remove · 새 add — 이 시도는 지난 일
  // 주 스레드가 이미 연 파일만 온다 — 없으면(그 사이 지워짐) 만들지 않는다(DatabaseSync 는 없는 파일을 새로 만든다).
  if (fileMissing(m.file)) { _addSeq.delete(m.file); parentPort.postMessage({ op: 'added', file: m.file, ok: false, reason: 'missing', seq: m.seq, attempts: attempt + 1 }); return; }
  let db = null;
  try {
    db = new DatabaseSync(m.file);
    // S-5(v2.503 — DB 파일 0600): 위 확인과 열기 사이에 지워져 새로 만들어졌어도 권한이 열리지 않게(늘 0600 으로 맞춘다 — 주 스레드 openSqlite 가 맞추는 값과 같다).
    try { fs.chmodSync(m.file, 0o600); } catch { /* best effort */ }
    db.exec(`PRAGMA busy_timeout=0; PRAGMA synchronous=NORMAL; PRAGMA journal_size_limit=${LIMIT};`);
    const lock = m.lock instanceof SharedArrayBuffer ? new Int32Array(m.lock) : null;
    conns.set(m.file, { db, lastMtime: null, lastAt: -Infinity, dirtySince: 0, lock, ck: db.prepare('PRAGMA wal_checkpoint(PASSIVE)'), uv: db.prepare('PRAGMA user_version'), id: idOf(m.file) });   // id — v3.82 안전망(remove 때 연 때와 다른 파일이면 닫지 않는다)
    _addSeq.delete(m.file);
    parentPort.postMessage({ op: 'added', file: m.file, ok: true, seq: m.seq, attempts: attempt + 1 });
  } catch (e) {
    try { db?.close(); } catch { /* 이미 닫힘 */ }
    if (isBusyError(e) && attempt < ADD_RETRY.length) {
      // WAL 반증 3 T1 · T4: 다시 시도는 그때그때 알린다 — 진단(addRetries)이 최종 답 전에도 보이고, 시험이 고정 대기 없이 이 알림을 기다린다.
      parentPort.postMessage({ op: 'add-retry', file: m.file, seq: m.seq, attempt: attempt + 1 });
      const t = setTimeout(() => tryAdd(m, attempt + 1), ADD_RETRY[attempt]); t.unref?.(); return;
    }
    _addSeq.delete(m.file);
    parentPort.postMessage({ op: 'added', file: m.file, ok: false, reason: String(e?.message || e).slice(0, 160), seq: m.seq, attempts: attempt + 1 });
  }
}

function onMessage(m) {
  if (!m || typeof m.file !== 'string') return;
  if (m.op === 'add') {
    if (conns.has(m.file)) { _addSeq.delete(m.file); parentPort.postMessage({ op: 'added', file: m.file, ok: true, seq: m.seq }); return; }
    _addSeq.set(m.file, m.seq);
    tryAdd(m, 0);
    return;
  }
  if (m.op === 'kick') {   // 주 스레드 되밀기 — WAL 이 상한을 넘었다. 여러 번 와도 한 번만(다음 차례에 한 틱)
    if (!kickPending && conns.has(m.file)) { kickPending = true; setImmediate(() => { kickPending = false; tick(); }); }
    return;
  }
  if (m.op === 'remove') {
    _addSeq.delete(m.file);   // 다시 시도 중인 등록은 그만둔다(X1)
    const c = conns.get(m.file);
    conns.delete(m.file);
    // 마지막 연결이면 SQLite 가 닫을 때 체크포인트한다 — 그것도 이 스레드에서.
    // v3.82: 경로가 가리키는 파일이 연 때와 다르면(지워짐 · 다시 만들어짐) 닫지 않는다(위 zombies — 닫으면 새 파일의 WAL 을 경로로 지운다).
    if (c) {
      const now = idOf(m.file);
      if (c.id && now !== c.id) zombies.push(c.db);
      else { try { c.db.close(); } catch { /* 이미 닫힘 */ } }
    }
    // v3.82: 시험 초기화가 동기로 기다리는 칸(walCheckpointer.js _walReleaseAllSyncForTest) · 주 스레드 walReleased 는 아래 답의 seq 로 대조한다
    if (m.cell instanceof SharedArrayBuffer) { const a = new Int32Array(m.cell); Atomics.store(a, 0, 1); Atomics.notify(a, 0); }
    parentPort.postMessage({ op: 'removed', file: m.file, seq: m.seq });
  }
}

/**
 * 다 옮긴 WAL 을 이 스레드에서 다시 시작한다 — 값이 그대로인 user_version 쓰기(쓰기 잠금 · 헤더 fsync 가 여기서). 실패하면 false(주 연결이 다시 시작한다).
 * v3.82 반증 S1(의심 — 반증됨): 되돌림(fail → terminate)이 BEGIN IMMEDIATE 와 COMMIT 사이에 떨어져도 쓰기 잠금은 남지 않는다 — 스레드가 끝날 때
 *   연결이 닫혀 열린 트랜잭션이 되돌려진다(2026-12-06 실험: 트랜잭션을 연 채 JS 를 도는 워커를 끊은 직후 주 연결의 BEGIN IMMEDIATE · 쓰기가 1~2ms · 5/5).
 *   user_version 은 트랜잭션 **안에서** 읽는다(밖에서 읽으면 그 사이 주 스레드가 바꾼 값을 옛 값으로 되쓴다) — 그래서 한 exec 로 합치지 않는다.
 */
function restart(c) {
  try { c.db.exec('BEGIN IMMEDIATE'); } catch { return false; }   // 주 스레드가 차례 없이 쓰는 중 — 기다리지 않는다
  try {
    const v = Number(Object.values(c.uv.get() || {})[0]);
    if (!Number.isInteger(v)) throw new Error('user_version 을 읽지 못함');
    c.db.exec(`PRAGMA user_version=${v}`);
    c.db.exec('COMMIT');
    return true;
  } catch { try { c.db.exec('ROLLBACK'); } catch { /* */ } return false; }
}

/**
 * v3.82 반증 재확인 3차 Y2 — 차례를 **잠깐 기다려** 잡는다(예전: 틱마다 CAS 한 번 — 주 스레드가 쓰는 중이면 다음 틱).
 *   주 스레드 쓰기가 몰리면(포화) 잠금이 비는 순간은 짧은 틈뿐이라, 틱마다 한 번 보는 것으로는 거의 못 잡아 바뀐 WAL 을 STALL_MS 넘게 못 옮기고(stuck)
 *   주 스레드가 워커를 되돌렸다. 주 스레드는 넘김 사슬이 예산을 넘을 때마다 잠금을 풀고 알린다(walCheckpointer.js passOn) — 그 알림에 깨어 바로 잡는다.
 *   워커 스레드라 기다려도 화면은 멈추지 않는다(그동안 이 워커의 메시지 처리만 늦다 — 상한 LOCK_WAIT_MS).
 */
const LOCK_WAIT_MS = 200;
function acquire(lock) {
  const until = mono() + LOCK_WAIT_MS;
  for (;;) {
    // 병합 반증 2 N1 — **잡을 때마다** lock[1](쥠 표)을 올린다. 주 스레드는 같은 표가 이어질 때만 쥔 시간을 이어 센다(pumpTurns heldFor).
    //   잡은 **뒤에** 올린다 — 표는 '새로 쥐었을 때만' 바뀌어야 한다. 잡기 전에 올린 판본은 못 잡은 시도도 표를 바꿔, WORKER 값이 쥔 채 멈춘 동안
    //   (시험 M1 의 멈춘 워커 흉내 — 운영에서는 워커가 하나라 멈춘 쥠과 잡기 시도가 겹치지 않는다) 시계가 되돌아가 멈춤을 못 봤다.
    //   잡기와 올림 사이(나노초)에 주 스레드가 보면 새 쥠을 앞 쥠으로 이어 세지만, 다음 표본에서 표가 바뀌어 다시 잰다.
    if (Atomics.compareExchange(lock, 0, FREE, WORKER) === FREE) { if (lock.length > 1) Atomics.add(lock, 1, 1); return true; }
    const left = until - mono();
    if (left <= 0) return false;
    const cur = Atomics.load(lock, 0);
    if (cur !== FREE) Atomics.wait(lock, 0, cur, left);   // 값이 바뀌거나(풀림) 알림 · 시한까지
  }
}

function tick() {
  const now = mono();
  let done = 0; let errors = 0; let restarts = 0; let restartMiss = 0; let busySkips = 0; let stuck = 0;
  for (const [file, c] of conns) {
    const st = statOf(file); const mt = st ? st.mtimeMs : null;
    const big = !!st && st.size > SOFT;                      // 상한을 넘은 WAL — 바뀌지 않았어도(다 옮겼는데 다시 시작을 못 함) 다시 본다 · 간격을 기다리지 않는다
    if (mt == null || (mt === c.lastMtime && !big)) { c.dirtySince = 0; continue; }   // WAL 이 없거나 지난 체크포인트 뒤 바뀌지 않았다
    if (!c.dirtySince) c.dirtySince = now;
    if (now - c.dirtySince > STALL_MS) stuck++;              // 바뀐 WAL 을 STALL_MS 넘게 다 옮기지 못했다 — 주 스레드가 되돌린다(반증 F3 · 파일별)
    if (!big && now - c.lastAt < GAP_MS) continue;           // 너무 잦은 fsync 를 피한다(쓰기 몰림은 다음 틱에 한 번에) — 단 상한을 넘었으면 기다리지 않는다(v3.84)
    // 차례 — 주 스레드가 쓰는 중이면 이 파일은 다음 틱에(기다리지 않는다). 체크포인트부터 다시 시작까지 한 차례다(사이에 주 연결이 쓰면 그쪽이 다시 시작한다).
    if (c.lock && !acquire(c.lock)) { busySkips++; continue; }
    try {
      const r = c.ck.get();
      c.lastAt = now;
      const log = Number(r?.log); const ckd = Number(r?.checkpointed);
      // 다 옮겼다 = 읽는 쪽에 막히지 않고 WAL 의 모든 프레임을 본체로 옮겼다(log 0 = 빈 WAL — 그다음 쓰기도 헤더를 쓴다).
      if (r && Number(r.busy) === 0 && log >= 0 && log === ckd) {
        if (c.lock) { if (restart(c)) restarts++; else restartMiss++; }
        // 다 옮겼을 때만 '처리한 WAL' 로 기억한다 — 다시 시작 쓰기로 바뀐 mtime 을 기억해야 그 프레임 하나로 다시 돌지 않는다.
        c.lastMtime = mtimeOf(file); c.dirtySince = 0;
      }
      done++;
    } catch { errors++; c.lastAt = now; }
    finally { if (c.lock) { Atomics.store(c.lock, 0, FREE); Atomics.notify(c.lock, 0); } }
  }
  parentPort.postMessage({ op: 'beat', at: Date.now(), files: conns.size, done, errors, restarts, restartMiss, busySkips, stuck, zombies: zombies.length });
}
if (parentPort) {
  parentPort.on('message', onMessage);
  setInterval(tick, TICK_MS);
  parentPort.postMessage({ op: 'ready' });
}

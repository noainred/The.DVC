/**
 * util/walCheckpointer.js — SQLite WAL 체크포인트를 **주 스레드 밖**(워커 스레드 하나)으로 옮긴다(v3.80).
 *
 * 왜(2026-12-04 실측 — strace 로 주 스레드 시스템 호출을 잰 값): WAL 모드의 자동 체크포인트(기본 1,000쪽)는 **쓰기 트랜잭션의 COMMIT 안에서
 *   동기로** 돈다 — WAL 프레임을 본체로 옮기고 WAL · 본체를 fsync 한다. 대량 쓰기(백필 · 따라잡기) 뒤 첫 COMMIT 이 그 값을 한 번에 치른다:
 *   데모 기동 15.6초에 host-temp.db fsync 485ms~1.13초 · idrac-power.db 98~181ms 가 이벤트 루프를 멈췄다(멈춤 784ms — 프로파일러 표본이 거의
 *   없는 구간이라 CPU 가 아니라 디스크 대기였다). 디스크가 느린 운영 장비에서는 더 길다. node:sqlite 는 동기 API 라 조각으로 나눌 수 없다 —
 *   스레드를 옮기는 것 말고 방법이 없다(perf-db.md '대량 SQLite 쓰기 오프로딩' 과 같은 이유).
 *
 * 어떻게:
 *   · `openSqlite(db, { walWorker: true })` 로 연 **오래 사는 DB 파일**만 대상이다(프로세스 수명 동안 지우지 않는 파일 — 아래 ⚠).
 *   · 등록을 워커에 보내는 순간 주 연결의 `wal_autocheckpoint` 를 HARD_PAGES(최후 방어선 — v3.84 · 처음 판은 0)로 올린다(3차 — 답(ack)을 기다리면 연 직후의 첫 저장이 주 스레드에서 체크포인트했다).
 *     워커가 그 파일을 열지 못했다고 답하거나(거절) 되돌리면(fail) 1,000쪽으로 돌린다.
 *   · 워커는 WAL 이 바뀐 파일만 간격을 두고 PASSIVE 체크포인트를 한다(쓰기 잠금을 잡지 않는다 — 워커 머리말).
 *   · 주 연결을 닫으면(db.close 를 감싼다) 워커도 그 파일 연결을 닫는다 — 마지막 연결이면 닫을 때의 체크포인트도 워커에서 일어난다.
 *   · **되돌림**: 워커가 오류 · 종료되거나 박동(beat)이 STALL_MS 넘게 없거나 체크포인트가 STALL_MS 넘게 실패만 하거나 **WAL 이 바뀐 파일을 STALL_MS 넘게
 *     다 옮기지 못하면**(파일별 — 워커가 박동에 `stuck` 으로 싣는다 · 반증 F3) 모든 주 연결의 자동 체크포인트를 1,000쪽으로 되돌린다
 *     (WAL 이 끝없이 자라지 않게 — 체크포인트가 다시 주 스레드에서 돌 뿐 예전과 같다). 되돌린 뒤에는 이 프로세스에서 다시 옮기지 않는다.
 *   · ⚠ 시간 비교는 **단조 시계**(performance.now)로 — 벽시계가 뒤로 가면(NTP 계단 보정 · VMware Tools 시간 동기) 간격 판정이 그만큼 멈춰 체크포인트도 되돌림도 없이
 *     WAL 이 자랐다(반증 F1 재현: 1시간 역행 → 1.1MB → 8.6MB · dead 없음).
 *   · 끄기: env `SQLITE_WAL_WORKER=0`(예전 동작).
 *
 * **WAL 다시 시작도 워커가 한다 — 쓰기 차례(walWriteTurn)** (v3.80 2차 — 같은 날 재측정 · strace 재현): 체크포인트가 WAL 을 다 옮기면 **그다음 쓰는 연결**이
 *   WAL 을 처음부터 다시 쓰며 헤더를 fsync 한다(synchronous=NORMAL 이어도 — 전원 사고 때 옛 프레임이 되살아나지 않게 하는 SQLite 의 장치라 끌 수 없다:
 *   OFF 는 손상 위험). 워커가 다 옮긴 뒤 주 연결이 먼저 쓰면 그 fsync 를 주 스레드가 치렀다(기동 31초 iDRAC 전력 적재 197ms 표본 없음 — 디스크 대기).
 *   그래서 워커가 **체크포인트와 다시 시작(값이 그대로인 `PRAGMA user_version` 쓰기 — 내용 변화 없음)을 한 차례 안에서** 하고, 주 스레드의 쓰기는
 *   그 차례가 끝날 때까지 **비동기로** 기다린다(SharedArrayBuffer 잠금 낱말 [0] — 0 비어 있음 · 1 주 스레드 · 2 워커 · [1] — 워커가 잡은 횟수(잡은 직후 올림): 따로 쥔 차례를 가린다 · 병합 반증 2 N1). 다 옮긴 WAL 을 남기고 차례를
 *   놓지 않으므로 주 연결은 다시 시작하지 않는다(덧붙여 쓸 뿐 — fsync 없음).
 *   · 주 스레드 쓰기 경로는 `const done = await walWriteTurn(db)` → 동기 BEGIN … COMMIT → `done()`(같은 동기 구간 — await 너머로 쥐지 않는다).
 *     조각 쓰기는 runSlicedTxn · chunkedDelete 의 `turn` 옵션.
 *   ⚠ v3.82 정정 — v3.80 은 여기에 '차례를 거치지 않은 쓰기도 올바르다(SQLite 잠금이 지킨다)' 고 적었다. **자동 커밋 문장 · 첫 문장이 쓰기인 트랜잭션만** 맞다.
 *     늦춘 `BEGIN` 뒤 **읽고 나서 쓰는** 트랜잭션을 차례 없이 열면, 읽은 뒤 워커의 다시 시작 커밋이 끼는 순간 첫 쓰기가 SQLITE_BUSY(snapshot — 그 읽기
 *     스냅숏으로는 쓸 수 없다)로 **곧바로** 던진다 — busy_timeout 은 읽기 트랜잭션을 연 연결을 다시 시도시키지 않는다(실측: OS 인벤토리 inTx ·
 *     realOsStamp3761 간헐 실패 — walRelease3820 ⑨ 재현). 그래서 차례를 **확실히** 쥐지 않은 트랜잭션(walTryTurn · 여는 때 이관 · 차례 없는 동기 적재)은
 *     **`BEGIN IMMEDIATE`** 로 연다(쓰기 잠금을 BEGIN 에서 잡아 busy_timeout 안에서 기다린다).
 *     **v3.82 반증 F2 — 차례를 쥔 트랜잭션도 IMMEDIATE 로 통일했다**(워커 대상 13개 DB · 빌려 쓰는 모듈 · runSlicedTxn): 되돌린 뒤(fail)에는 walWriteTurn 이
 *     빈 해제를 바로 돌려주는데, terminate 는 네이티브 fsync 안의 워커를 끊지 못해 **워커 스레드가 쓰기 잠금을 아직 쥐고 있을 수 있다** — 그때 먼저 읽는
 *     늦춘 BEGIN 은 쓰기로 올라가는 순간 곧바로 SQLITE_BUSY 였다(재현: storage 고장 행 정리 · 300ms 시한). 쓰기 잠금을 쥐고만 있어도(커밋 전) 같다.
 *     차례 안에서 IMMEDIATE 의 비용은 0 이다(워커가 쓰지 않으므로 바로 잡는다). 회귀 walRelease3820 ⑨(소스 — 늦춘 BEGIN 0) · ⑬(되돌린 뒤 실행).
 *   · 워커는 주 스레드가 차례를 쥐고 있으면 그 틱을 건너뛴다(주 스레드를 기다리게 하지 않는다). 주 스레드는 워커 차례를 GATE_WAIT_MS 넘게 기다리면 되돌린다.
 *   · 되돌린 뒤(fail)에는 잠금을 풀고 차례는 바로 돌려준다(예전 동작). 워커 스레드가 쓰기 잠금을 쥐고 있으면 IMMEDIATE 가 busy_timeout 안에서 기다린다
 *     (넘으면 그 쓰기는 실패하고 다음 주기에 다시 돈다 — 죽어 가는 디스크 상황).
 *   · 차례 없이 쓰는 경로(walTryTurn · 자동 커밋 한 문장)는 워커의 다시 시작과 겹치면 busy_timeout 동안 **주 스레드가 멈추고, 넘으면 쓰기가 실패한다**
 *     (반증 F3 — 모의 재현: 워커가 3.5초 쥐면 3초 뒤 SQLITE_BUSY. 실제 워커 · fsync 300ms 주입에서는 겹침 0 · 동기 최대 10ms). 그런 경로는 드물게 도는
 *     것만 둔다(종료 창 · 동기 API · 끝 표지).
 *
 * **WAL 크기 상한(v3.84 — 재현 · 3.81.0 회귀)**: 처음 판은 체크포인트를 '파일마다 GAP(10초) 간격' 으로만 했고 주 연결의 자동 체크포인트는 0 이었다 —
 *   대량 쓰기(데모 iDRAC 전력 백필) 동안 WAL 이 10초에 1.49GB 까지 자랐고(목 서버 A/B: 60초 WAL 합 4.05GB · 끄기 스위치로 58MB · 병합 전 판 57MB),
 *   `journal_size_limit` 이 없어 다시 시작한 뒤에도 파일이 줄지 않았다(오래 띄운 목 서버 둘이 13GB · 5.7GB 로 디스크를 채웠다). 이제
 *   · WAL 파일이 SOFT_BYTES 를 넘으면 워커는 간격을 무시하고 그 틱에 옮긴다(크기 기준 — 시간만 보지 않는다) · 주 스레드가 'kick' 으로 바로 부른다.
 *   · 쓰기 차례(walWriteTurn)는 WAL 이 SOFT_BYTES 를 넘었으면 워커가 옮기고 다시 시작할 때까지 **비동기로** 기다린다(되밀기 — 주 스레드를 막지 않는다).
 *     PRESSURE_WAIT_MS 넘게 줄지 않으면(읽는 쪽이 체크포인트를 막는 등) 그냥 쓰고, 그 파일은 PRESSURE_COOL_MS 동안 다시 기다리지 않는다.
 *     3.84.0 병합(main 3.82 의 FIFO 차례 줄과): 되밀기는 **줄 머리에서 펌프가** 기다린다(pumpTurns · overSoft) — 줄 앞에서 따로 기다리면, 기다리던 쓰기를
 *     상한 아래로 내려온 뒤 막 도착한 쓰기가 앞질러 부른 순서(반증 N4 — INSERT 뒤 UPDATE)가 깨졌다. 상한을 넘은 동안 빠른 길 · 바로 넘김은 쓰지 않는다.
 *   · 두 연결 모두 `journal_size_limit=LIMIT_BYTES`(≤ SOFT_BYTES — 강제) — 다시 시작한 첫 커밋이 WAL 파일을 그 크기로 자른다(커진 채 남지 않는다 · 예전 자동 체크포인트 1,000쪽의
 *     평소 크기 약 4MB 와 같게). ⚠ 자르는 크기가 상한보다 크면 다시 시작해도 '상한 넘음' 이 풀리지 않아 되밀기가 시한까지 기다린다 — 그래서 min 으로 묶는다.
 *   · 주 연결의 자동 체크포인트는 0 이 아니라 HARD_PAGES(최후 방어선) — 워커가 못 따라오거나 차례를 거치지 않은 쓰기가 몰려도 WAL 이 그 근처에서 멈춘다.
 *     ~~평소(되밀기가 지키는 동안)에는 닿지 않으므로 주 스레드는 체크포인트하지 않는다.~~ 정정(v3.84 반증 S2 — 재현 · strace): 되밀기는 **쓰기를 시작할 때의 크기**만 본다 —
 *     상한은 'SOFT + 한 트랜잭션' 이고, 한 트랜잭션이 HARD_PAGES 를 넘으면(목 iDRAC 추이 백필 한 시점 4 → 58~70MiB) 주 스레드가 COMMIT 안에서 체크포인트한다(400~1,025ms).
 *     그래서 큰 적재는 조각 트랜잭션(runSlicedTxn · insertManyAsync — 조각마다 차례 · 되밀기)으로 넣는다. 함께 기다리던 쓰기들이 다시 시작 뒤 한꺼번에 통과하는 것(SOFT + k × 묶음)도
 *     같은 이유로 방어선이 받친다(반증 N1 — 남김). 끄기(1,000쪽) 판도 같은 트랜잭션에서 주 스레드 체크포인트를 치르므로 끄기 대비 회귀는 아니다.
 *
 * ⚠ 수명 중 **지우는 파일**(monthStore 기간 파일 · 대상에서 뺀 vCenter 의 vmperf 파일 — vmseries 는 워커 대상이 아니다): 워커 연결이 지워진 inode 를 쥐고 있다가
 *   마지막으로 닫힐 때 SQLite 가 `<파일>-wal` 을 **경로로** 지운다 — 그 사이 같은 이름으로 새 DB 가 생겼다면 새 WAL(커밋된 내용)을 지운다.
 *   v3.82: 지우기 전에 주 연결을 닫고 **`await walReleased(file)` 이 true 일 때만** 지운다(워커가 그 파일 연결을 닫았다는 답 — 'removed' 의 seq 대조).
 *   false(시한 · 그 사이 다시 열림)면 지우지 말고 다음 주기로 미룬다. 답을 기다리는 동안 다시 열 수 있으므로 지우는 쪽은 await 뒤에 '열려 있지 않음' 을 다시 본다.
 *   안전망(워커 쪽): 'remove' 때 경로가 가리키는 파일이 연 때와 다르면(dev:ino — walReleased 없이 지우고 다시 만든 경우) 워커는 그 연결을 **닫지 않고 쥔다**
 *   (박동의 `zombies` — 0 이 정상). 닫으면 새 파일의 `-wal` · `-shm` 을 경로로 지워 커밋이 다른 연결에 보이지 않았다(walRelease3820 ② 재현).
 * 동기로만 써야 하는 경로(종료 직전 마지막 쓰기 · 동기 API 의 호출부)는 `walTryTurn`(기다리지 않음 — 워커가 쥐었으면 차례 없이 쓴다),
 *   동기 쓰기 함수 하나를 차례 안에서 돌릴 때는 `withWalTurn(db, fn)`(fn 은 동기 — Promise 를 돌려주면 TypeError).
 * ⚠ 주 스레드에서만 옮긴다(워커 스레드 안의 연결은 그대로 — 중첩 워커를 만들지 않는다).
 */
import { Worker, isMainThread } from 'node:worker_threads';
import fs from 'node:fs';
import path from 'node:path';

const AUTO_PAGES = 1_000;                  // SQLite 기본값 — 되돌릴 때
export const STALL_MS = 5 * 60_000;        // 박동이 이만큼 없으면 워커가 멈춘 것으로 본다
export const SOFT_BYTES = 32 * 1024 * 1024;   // WAL 크기 상한 — 넘으면 워커가 간격 없이 옮기고 쓰기는 비동기로 기다린다 · journal_size_limit(머리말 'WAL 크기 상한')
export const LIMIT_BYTES = 4 * 1024 * 1024;  // journal_size_limit — 다시 시작한 WAL 파일을 이 크기로 자른다(≤ SOFT_BYTES 로 묶는다 · 위 머리말 ⚠)
export const HARD_PAGES = 16_384;             // 주 연결 자동 체크포인트 — 최후 방어선(0 이면 WAL 이 끝없이 자랐다 · 3.81.0 재현). 쪽 4KB 면 약 64MB
export const PRESSURE_WAIT_MS = 10_000;       // 상한을 넘은 WAL 을 워커가 다시 시작할 때까지 쓰기가 기다리는 최대 시간(넘으면 그냥 쓴다 — 방어선이 지킨다)
export const PRESSURE_COOL_MS = 30_000;       // 기다림이 시한을 넘긴 파일은 이만큼 다시 기다리지 않는다(읽는 쪽이 막는 동안 쓰기마다 늦지 않게)
export const TICK_MS = 2_000;             // 워커 틱 — 상한을 넘은 WAL 을 이 간격 안에 본다(WAL 반증 2 R2: 기본값이 시험에 없어 10분으로 바꿔도 녹색이었다)
export const GAP_MS = 10_000;             // 같은 파일 체크포인트 최소 간격(상한을 넘으면 무시)
export const GATE_WAIT_MS = 60_000;        // 주 스레드 쓰기가 워커 차례를 이만큼 넘게 기다리면 워커가 멈춘 것으로 본다(체크포인트 · fsync 가 이보다 길면 디스크가 죽어 간다)
const _files = new Map();                   // file → { conns:Set<db>, state:'pending'|'on'|'off', lock:Int32Array }
const _byDb = new WeakMap();                // 주 연결 → 위 항목(쓰기 차례 찾기)
let _w = null; let _dead = null; let _lastBeat = 0; let _lastBeatWall = 0; let _errSince = 0; let _watch = null; let _stallMs = STALL_MS; let _gateWaitMs = GATE_WAIT_MS; let _opts = { tickMs: TICK_MS, gapMs: GAP_MS };
let _softBytes = SOFT_BYTES; let _limitBytes = LIMIT_BYTES; let _hardPages = HARD_PAGES; let _pressureWaitMs = PRESSURE_WAIT_MS; let _pressureCoolMs = PRESSURE_COOL_MS;
let _seq = 0;                               // 'add' · 'remove' 순번 — 닫았다 다시 연 파일에 늦게 온 옛 답을 적용하지 않는다(반증 F4)
const _removeBySeq = new Map();             // v3.82: 보낸 'remove' 의 seq → { key, done:Promise<boolean>, resolve }
const _removeByKey = new Map();             // 경로 키 → 그 파일의 마지막 'remove'(walReleased 가 기다린다)
/** 경로 키 — 같은 파일을 다른 표기(상대 경로 · 심볼릭 링크 디렉터리)로 불러도 같게. db.location() 은 SQLite 가 푼 전체 경로다. */
function keyOf(file) {
  const f = String(file || '');
  try { return path.join(fs.realpathSync(path.dirname(f)), path.basename(f)); } catch { return path.resolve(f); }
}
function settleRemove(r, v) { _removeBySeq.delete(r.seq); if (_removeByKey.get(r.key) === r) _removeByKey.delete(r.key); r.resolve(v); }
const mono = () => performance.now();       // 간격 · 시한은 단조 시계로(반증 F1)
const _stat = { checkpoints: 0, errors: 0, refused: 0, addRetries: 0, restarts: 0, restartMiss: 0, busySkips: 0, gateWaits: 0, trySkips: 0, zombies: 0, handoffYields: 0, pressureWaits: 0, pressureGiveUps: 0 };
const NOOP = () => {};
const FREE = 0; const MAIN = 1; const WORKER = 2;   // 잠금 낱말(워커 쪽 walCheckpointerWorker.js 와 같은 값)
function unlock(e) { try { Atomics.store(e.lock, 0, FREE); Atomics.notify(e.lock, 0); } catch { /* */ } }

const enabled = () => isMainThread && process.env.SQLITE_WAL_WORKER !== '0';
function setAuto(db, pages) { try { db.exec(`PRAGMA wal_autocheckpoint=${pages};`); return true; } catch { return false; } }
/** WAL 파일 크기(바이트) — 없거나 못 읽으면 0(상한 판정만 쓴다: 못 읽으면 기다리지 않는다 — 방어선이 남는다). */
function walBytes(file) { try { return fs.statSync(`${file}-wal`).size; } catch { return 0; } }

function fail(reason) {
  if (_dead) return;
  _dead = { at: Date.now(), reason: String(reason).slice(0, 200) };
  const w = _w; _w = null;
  if (_watch) { clearInterval(_watch); _watch = null; }
  for (const e of _files.values()) { e.state = 'off'; for (const db of e.conns) setAuto(db, AUTO_PAGES); unlock(e); }
  let gone = Promise.resolve();
  try { if (w) gone = w.terminate().catch(() => {}); } catch { /* 이미 끝남 */ }
  // 답을 기다리던 지우기는 워커 스레드가 끝난 뒤(그 연결이 사라진 뒤) 풀린다 — 끝나기 전에 지우면 머리말 ⚠ 와 같다.
  for (const r of [..._removeBySeq.values()]) gone.then(() => settleRemove(r, true));
  console.warn(`[sqlite] WAL 체크포인트 워커를 쓸 수 없어(${_dead.reason}) 주 스레드 자동 체크포인트로 되돌립니다 — 대량 쓰기 뒤 COMMIT 이 다시 디스크를 기다릴 수 있습니다`);
}

function onMessage(m) {
  if (!m || typeof m !== 'object') return;
  if (m.op === 'beat') {
    const now = mono(); const done = Number(m.done) || 0; const errors = Number(m.errors) || 0;
    _lastBeat = now; _lastBeatWall = Date.now(); _stat.checkpoints += done; _stat.errors += errors;
    _stat.restarts += Number(m.restarts) || 0; _stat.restartMiss += Number(m.restartMiss) || 0; _stat.busySkips += Number(m.busySkips) || 0;
    _stat.zombies = Number(m.zombies) || 0;   // v3.82: 지워진 파일이라 닫지 않고 쥔 워커 연결 수(누적 아님 — 0 이 정상)
    // 체크포인트가 STALL_MS 넘게 **실패만** 하면(오류는 나고 성공은 없음) 되돌린다 — 박동은 와도 WAL 은 옮겨지지 않아 끝없이 자란다.
    if (errors > 0 && done === 0) { if (!_errSince) _errSince = now; else if (now - _errSince > _stallMs) fail(`체크포인트가 ${Math.round(_stallMs / 1000)}초 넘게 실패만 함`); }
    else if (done > 0) _errSince = 0;
    // 파일별 — WAL 이 바뀐 뒤 STALL_MS 넘게 다 옮기지 못한 파일(실패 · 읽는 쪽 · 차례 못 얻음 무엇이든). 다른 파일의 성공이 이것을 지우지 않는다(반증 F3).
    if (Number(m.stuck) > 0) fail(`WAL 이 바뀐 파일 ${Number(m.stuck)}개를 ${Math.round(_stallMs / 1000)}초 넘게 다 옮기지 못함`);
    return;
  }
  if (m.op === 'ready') { _lastBeat = mono(); return; }
  if (m.op === 'add-retry') {   // WAL 반증 3 T4: 다시 시도마다 센다(예전에는 최종 답이 와야 늘었다 — 최대 약 14초 동안 진단에 안 보였다)
    const e = _files.get(m.file);
    if (e && !_dead && e.seq === m.seq) _stat.addRetries++;
    return;
  }
  if (m.op === 'removed') { const r = _removeBySeq.get(m.seq); if (r) settleRemove(r, true); return; }
  if (m.op === 'added') {
    const e = _files.get(m.file);
    if (!e || _dead || e.seq !== m.seq) return;   // 닫았다 다시 연 파일에 늦게 온 옛 답(반증 F4)
    if (m.ok) { e.state = 'on'; for (const db of e.conns) setAuto(db, _hardPages); }
    else {
      e.state = 'off'; _stat.refused++; for (const db of e.conns) setAuto(db, AUTO_PAGES);
      // WAL 반증 2 X1: 거절은 조용히 넘기지 않는다(그 파일은 프로세스가 끝날 때까지 주 스레드 체크포인트) — 파일 이름만(경로 없이) · 사유 · 시도 수
      console.warn(`[sqlite] WAL 체크포인트 워커가 ${path.basename(String(m.file))} 를 맡지 못했습니다(${String(m.reason || '사유 미상').slice(0, 160)} · ${Number(m.attempts) || 1}번 시도) — 이 파일은 주 스레드 자동 체크포인트로 둡니다(대량 쓰기 뒤 COMMIT 이 디스크를 기다릴 수 있음).`);
    }
  }
}

function worker() {
  if (_w || _dead) return _w;
  try {
    const me = new Worker(new URL('./walCheckpointerWorker.js', import.meta.url), { workerData: { ..._opts, stallMs: _stallMs, softBytes: _softBytes, limitBytes: _limitBytes } });
    _w = me;
    me.on('message', onMessage);
    // ⚠ unref 는 리스너를 붙인 **뒤에** — 'message' 리스너를 붙이면 내부 포트가 다시 ref 되어 프로세스가 끝나지 않았다(시험 파일이 시한까지 멈춤 — 재현).
    me.unref();
    // 이 워커가 아직 현역일 때만 되돌린다(fail · 시험 초기화가 먼저 _w 를 비우고 끝낸 워커의 종료는 무시).
    me.on('error', (e) => { if (_w === me) fail(`워커 오류: ${e?.message || e}`); });
    me.on('exit', (code) => { if (_w === me) fail(`워커 종료(code ${code})`); });
    _lastBeat = mono();
    _watch = setInterval(() => { if (mono() - _lastBeat > _stallMs) fail(`박동이 ${Math.round(_stallMs / 1000)}초 넘게 없음`); }, Math.min(60_000, _stallMs));
    _watch.unref();
  } catch (e) { _w = null; fail(`워커를 만들지 못함: ${e?.message || e}`); }
  return _w;
}

function release(file, db) {
  const e = _files.get(file);
  if (!e || !e.conns.delete(db)) return;
  if (e.conns.size) return;
  _files.delete(file);
  e.closed = true; try { Atomics.notify(e.lock, 0); } catch { /* */ }   // 기다리던 쓰기는 차례 없이 간다(잠금 값은 쥔 쪽이 푼다)
  if (!_w) return;   // 되돌린 뒤 — fail 이 워커를 끝냈다(그 전에 보낸 remove 는 fail 이 풀어 준다)
  const seq = ++_seq; const key = keyOf(file);
  let resolve = null; const done = new Promise((r) => { resolve = r; });
  // cell: 워커가 그 연결을 닫으면(또는 안전망으로 쥐면) 1 — 시험 초기화가 이벤트 루프 없이 동기로 기다린다(_walReleaseAllSyncForTest).
  const cell = new Int32Array(new SharedArrayBuffer(4));
  const r = { seq, key, done, resolve, cell };
  _removeBySeq.set(seq, r); _removeByKey.set(key, r);
  try { _w.postMessage({ op: 'remove', file, seq, cell: cell.buffer }); } catch { settleRemove(r, true); /* 워커 없음 */ }
}

/**
 * 시험 전용 — 보낸 'remove' 를 워커가 모두 처리할 때까지 **동기로** 기다린다(주 스레드 Atomics.wait — 운영 경로에서 부르지 않는다).
 *   왜: 시험은 모듈 초기화(_reset…)로 연결을 닫은 **바로 뒤** 같은 동기 구간에서 DB 파일을 지우거나 옮기고 다시 만든다(walReleased 를 기다리지 않는다).
 *   워커가 옛 연결을 그 사이에 닫으면 SQLite 가 새 파일의 `-wal` · `-shm` 을 경로로 지웠다 — 워커 안전망(dev:ino)은 '확인 → 닫기' 사이 틈을 막지 못한다
 *   (2026-12-06 재현: realOsStamp3761 을 16개 동시에 돌리면 워커 켬 7/16 실패 · 끔 0/16). 모듈의 시험 초기화가 닫은 뒤 이것을 부른다.
 *   워커가 없거나 되돌린 뒤면 바로 true. 시한을 넘기면 false(시험이 그대로 진행 — 드물게 위 경합).
 */
export function _walReleaseAllSyncForTest({ timeoutMs = 5_000 } = {}) {
  if (!_w || _dead) return true;
  const until = mono() + timeoutMs;
  let ok = true;
  for (const r of [..._removeBySeq.values()]) {
    const left = until - mono();
    if (left <= 0 || Atomics.wait(r.cell, 0, 0, left) === 'timed-out') { ok = false; break; }
    settleRemove(r, true);
  }
  return ok;
}

/**
 * v3.82 — 이 파일을 지워도 되는가: 워커가 그 파일 연결을 닫았다는 답을 기다린다(머리말 ⚠). 주 연결을 **닫은 뒤** 부른다.
 *   true = 워커 연결 없음(답을 받음 · 등록한 적 없음 · 워커 꺼짐). false = 다시 열렸다(워커에 등록됨) · 시한 — 지우지 말고 다음 주기로.
 *   왜 false 인지가 필요하면 walReleaseState(반증 R3 — 시한인데 '다시 열려' 라고 안내했다).
 * @param {string} file DB 파일 경로(본체)
 * @returns {Promise<boolean>}
 */
export async function walReleased(file, opts) { return (await walReleaseState(file, opts)) === 'released'; }

/**
 * walReleased 의 원인까지 — 'released'(지워도 됨) · 'reopened'(그 사이 다시 열려 워커에 등록됨) · 'timeout'(시한 안에 워커 답이 오지 않음).
 * @param {string} file
 * @param {{ timeoutMs?: number }} [opts]
 * @returns {Promise<'released'|'reopened'|'timeout'>}
 */
export async function walReleaseState(file, { timeoutMs = 30_000 } = {}) {
  const key = keyOf(file);
  const until = mono() + Math.max(0, Number(timeoutMs) || 0);
  for (;;) {
    for (const e of _files.values()) if (e.key === key) return 'reopened';   // 다시 열려 워커에 등록됨
    const r = _removeByKey.get(key);
    if (!r) return 'released';
    const left = until - mono();
    if (left <= 0) return 'timeout';
    let t = null;
    const ok = await Promise.race([r.done, new Promise((res) => { t = setTimeout(() => res(false), left); })]);
    clearTimeout(t);
    if (!ok) return 'timeout';   // r.done 은 true 로만 풀린다(settleRemove) — false 는 위 타이머
  }
}

/**
 * 이 연결의 체크포인트를 워커로 옮긴다(openSqlite 가 walWorker 옵션일 때 부른다). 옮기지 못하면(꺼짐 · 워커 불가 · 메모리 DB) false — 예전 그대로.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} file  db.location() 값
 */
export function offloadWal(db, file) {
  if (!enabled() || _dead || typeof file !== 'string' || !file || file === ':memory:') return false;
  const w = worker();
  if (!w) return false;
  let e = _files.get(file);
  if (!e) {
    e = { file, conns: new Set(), state: 'pending', lock: new Int32Array(new SharedArrayBuffer(8)), seq: ++_seq, coolUntil: 0, key: keyOf(file) };
    _files.set(file, e);
    w.postMessage({ op: 'add', file, lock: e.lock.buffer, seq: e.seq });
  }
  e.conns.add(db);
  _byDb.set(db, e);
  // v3.80 3차(2026-12-04 strace 확정 — CVP DB 는 첫 수집 75초에 처음 열린다): 예전에는 워커의 등록 답(ack)이 온 뒤에야 자동 체크포인트를 껐다.
  //   연 직후의 첫 저장(장비 수십 대 · WAL 수천 쪽)이 답보다 먼저 COMMIT 해 **주 스레드가** 남은 WAL 을 체크포인트(본체 쓰기 1,000여 회 + fsync)하고
  //   이어 WAL 다시 시작 fsync 까지 치렀다(110~230ms · 답은 그 멈춤이 끝난 뒤 도착). 등록을 보내는 순간부터 끈다 — 거절 · 되돌림(fail)이면 1,000쪽으로 돌린다.
  //   답이 늦어도 WAL 은 그동안만 자란다(워커가 멈추면 박동 감시가 되돌린다).
  // v3.84(재현 — 머리말 'WAL 크기 상한'): 0 이 아니라 HARD_PAGES(최후 방어선) · journal_size_limit(다시 시작하면 파일을 상한으로 자른다).
  try { db.exec(`PRAGMA journal_size_limit=${_limitBytes};`); } catch { /* 없어도 동작한다 — 파일이 줄지 않을 뿐 */ }
  if (e.state !== 'off') setAuto(db, _hardPages);
  const close0 = db.close.bind(db);
  db.close = () => { release(file, db); return close0(); };
  return true;
}

/**
 * 쓰기 차례 — 이 연결로 쓰기 트랜잭션을 열기 전에 기다린다(머리말 'WAL 다시 시작도 워커가 한다'). 해제 함수를 돌려준다:
 *   `const done = await walWriteTurn(db); try { BEGIN … COMMIT } finally { done(); }` — 해제는 같은 동기 구간에서(await 너머로 쥐지 않는다).
 * 워커로 옮기지 않은 연결 · 되돌린 뒤 · 메모리 DB 는 기다리지 않는다(바로 빈 해제 함수).
 * @param {import('node:sqlite').DatabaseSync} db
 * @returns {Promise<() => void>}
 */
export async function walWriteTurn(db) {
  const e = db ? _byDb.get(db) : null;
  if (!e) return NOOP;
  if (_dead || e.state === 'off' || e.closed) return NOOP;
  // 줄이 비어 있고 지금 비어 있으면 바로 — 줄에 누가 있으면 그 뒤에 선다(먼저 부른 쪽이 먼저 쓴다 — 아래 pumpTurns).
  //   WAL 이 상한을 넘었으면(되밀기) 빠른 길을 쓰지 않고 줄에 선다 — 줄 머리에서 펌프가 기다린다(머리말 'WAL 크기 상한' 3.84.0 병합).
  const pressured = overSoft(e);
  if (!pressured && !e.q?.length && Atomics.compareExchange(e.lock, 0, FREE, MAIN) === FREE) { e.chainAt = mono(); return grantTurn(e); }
  if (!pressured) _stat.gateWaits++;
  return new Promise((resolve) => {
    (e.q ||= []).push(resolve);
    if (!e.pumping) pumpTurns(e);
  });
}

function grantTurn(e) {
  e.grants = (e.grants || 0) + 1;
  let once = false;
  return () => {
    if (once) return; once = true;
    passOn(e);
  };
}

/**
 * 놓기 — 줄에 기다리는 쪽이 있으면 잠금을 풀지 않고 **바로 넘긴다**(MAIN 그대로 — 다음 머리의 연속은 마이크로태스크). 풀었다가 펌프가 깨어나 다시 잡게 하면
 *   넘김마다 이벤트 루프 한 바퀴(waitAsync)가 들어 쓰기 사슬이 늘어졌다(집중 세션 시험 bmPerf2929Focus ② 가 세션을 끝내지 못함 — 재현).
 * 단 바로 넘김은 한 마이크로태스크 사슬이다 — 사슬에 **시간 예산**(HANDOFF_BUDGET_MS)을 두고, 넘으면 **잠금을 풀고** 펌프가 다음 바퀴에 머리에게 준다.
 *   · 반증 R1: 예산이 없으면 워커가 놓은 순간 줄에 쌓인 쓰기들이 한꺼번에 돌아 이벤트 루프를 그 합만큼 막았다(10ms 쓰기 30개 → 타이머 최대 간격 301ms).
 *   · 반증 재확인 3차 Y1: 예산을 넘었을 때 잠금을 쥔 채 setImmediate 로 넘기면 첫 양보가 같은 바퀴의 check 단계에서 돌아 사슬 둘이 타이머 없이 이어졌다(51ms) ·
 *     펌프가 준 맨 앞 차례가 예산에 들지 않았다 → 사슬의 시작(chainAt)은 **줄 밖에서 준 모든 차례**(빠른 길 · 펌프)에서 잰다. 양보는 펌프의 waitAsync 깨어남(다음 바퀴 —
 *     그 사이 타이머 · I/O)으로.
 *   · Y2: 잠금을 쥔 채 양보하면 포화 부하에서 사슬이 끝나지 않아 잠금이 실행 내내 MAIN 이었다(워커가 체크포인트 차례를 영영 못 얻어 stuck → 되돌림) →
 *     양보할 때 **푼다**(FREE + notify). 줄이 차 있으니 주 스레드의 빠른 길은 앞지르지 못하고(순서 유지), 워커는 그 틈에 잡을 수 있다(워커는 잠금이 풀리기를 잠깐 기다린다 —
 *     walCheckpointerWorker.js acquire).
 *   회귀 walRelease3820 ⑱(타이머가 사슬 사이에 낀다) · ⑲(포화 부하에서도 워커가 차례를 얻는다).
 */
const HANDOFF_BUDGET_MS = 15;   // 조각 트랜잭션(runSlicedTxn)의 조각 예산과 같은 크기
function passOn(e) {
  if (!(e.q?.length && !_dead && e.state !== 'off' && !e.closed)) { e.chainAt = 0; unlock(e); return; }
  // 3.84.0 병합: WAL 이 상한을 넘었으면 바로 넘기지 않는다 — 양보해 펌프가 줄 머리에서 되밀기를 기다린다(넘김 사슬이 상한을 지나쳐 계속 쓰지 않게).
  if (e.chainAt > 0 && mono() - e.chainAt < HANDOFF_BUDGET_MS && !overSoft(e)) { e.q.shift()(grantTurn(e)); return; }   // chainAt 은 줄 밖에서 준 차례마다 잰다(0 = 모름 → 양보)
  e.chainAt = 0; _stat.handoffYields++;
  e.yielded = true;                   // 펌프는 타이머 한 번(setTimeout 0)을 기다린 뒤 다음 머리에게 준다 — 아래 pumpTurns(반증 4차 Z1)
  unlock(e);                          // 워커도 이 틈에 잡을 수 있다 — 줄이 차 있어 주 스레드 빠른 길은 끼지 못한다
  if (!e.pumping) pumpTurns(e);       // 줄이 차 있으면 펌프가 돌고 있다(불변) — 지키는 장치
}

/**
 * v3.82 반증 N4 — 쓰기 차례는 **부른 순서대로**(FIFO) 준다. 예전에는 기다리는 쪽마다 따로 잠금 낱말을 보며 1초 조각으로 깨어났다 —
 *   워커가 놓은 순간 막 도착한 쪽이 먼저 잡아, 먼저 부른 쓰기가 뒤로 밀렸다(집중 세션: 행 INSERT 가 차례를 기다리는 사이 '실행 중' UPDATE 가
 *   먼저 들어가 0행을 고치고, 행은 queued · start 없음으로 남았다 — 반증 e11 4회 중 2회). 차례 대기는 양보 지점이지만 **쓰기 순서는 부른 순서**다.
 *   · 주 스레드끼리: 쥔 쪽이 놓을 때 줄 머리에게 바로 넘긴다(grantTurn — 잠금 값은 MAIN 그대로).
 *   · 워커가 쥐었거나(WORKER) 줄만 남고 비었을 때: 이 펌프가 기다렸다가 머리에게 준다. 줄 하나에 펌프 하나.
 *   · 시한(_gateWaitMs): 워커가 **이어서** 쥔 시간 — 넘으면 워커가 멈춘 것으로 본다(fail → 남은 줄은 빈 해제로 풀린다). 주 스레드 차례가
 *     넘김 없이 그만큼 풀리지 않아도(해제를 잊은 프로그램 오류) 같은 처리 — 줄이 영영 막히지 않게.
 *   ⚠ 동기 walTryTurn 은 줄을 보지 않는다(비어 있으면 잡는다 — 동기 구간 하나라 앞선 대기자의 순서를 바꾸는 것은 그 한 쓰기뿐).
 */
async function pumpTurns(e) {
  e.pumping = true;
  let t0 = 0; let holder = FREE; let tok0 = -1;
  // 같은 쪽이 이어서 쥔 시간 — 쥔 쪽이나 그 쥠의 표(워커 — 잡은 횟수 lock[1] · 주 스레드 — 넘김 수)가 바뀌었으면 다시 잰다. 되밀기 중에도 같은 시계를 쓴다(아래 — 병합 반증 M1).
  //   병합 반증 2 N1(재현): 예전에는 워커를 잠금 값(2)만으로 가렸다 — 워커가 놓고 1ms 안쪽에 다시 잡으면(되밀기 25ms · 대기 조각 사이에 펌프가 빈 틈을 못 본다)
  //   따로 쥔 여러 번이 한 번으로 이어 세어져, 한 번도 시한을 넘지 않은 워커를 '멈춤' 으로 되돌렸다. 워커는 잡을 때마다(잡은 직후) lock[1] 을 올린다(walCheckpointerWorker acquire).
  const tokOf = (cur) => (cur === WORKER ? Atomics.load(e.lock, 1) : e.grants);
  const heldFor = (cur) => { const k = tokOf(cur); if (!t0 || cur !== holder || k !== tok0) { t0 = mono(); holder = cur; tok0 = k; } return mono() - t0; };
  const stallText = (cur) => (cur === WORKER ? `쓰기 차례를 ${Math.round(_gateWaitMs / 1000)}초 넘게 기다림` : `주 스레드 쓰기 차례가 ${Math.round(_gateWaitMs / 1000)}초 넘게 풀리지 않음(해제 누락)`);
  try {
    while (e.q.length) {
      if (_dead || e.state === 'off' || e.closed) { for (const r of e.q.splice(0)) r(NOOP); break; }
      // 사슬이 예산을 넘겨 양보했으면 타이머 단계를 한 번 거친 뒤 준다(반증 4차 Z1 — 사슬이 I/O 콜백(fs · MessagePort)에서 시작하면 waitAsync 깨어남이
      //   같은 비동기 핸들 처리 회차에서 돌아, 타이머 없이 사슬 둘이 이어졌다: 41~44ms · 쓰기 4개). 그동안 잠금은 FREE — 워커가 잡아도 된다(아래 CAS 가 기다린다).
      if (e.yielded) { e.yielded = false; await new Promise((r) => setTimeout(r, 0)); continue; }
      // 되밀기(머리말 'WAL 크기 상한' — 3.84.0 병합): WAL 이 상한을 넘었으면 줄 머리가 워커를 부르고(kick) 다시 시작해 줄어들 때까지 **차례를 쥐지 않은 채** 기다린다
      //   (워커가 그 사이 차례를 얻어 옮기고 다시 시작한다). 시한을 넘기면 그냥 주고 그 파일은 식힘 동안 기다리지 않는다. 줄 전체가 머리 뒤에서 순서대로 기다린다.
      if (overSoft(e)) {
        // 병합 반증 M1(재현): 예전에는 여기서 25ms 마다 차례 시한 시계를 0 으로 되돌렸다 — 되밀기(10초) · 식힘(30초)이 시한(60초)보다 짧아 시계가 차기 전에
        //   되밀기가 다시 와, 상한을 넘은 채 잠금이 풀리지 않으면(워커가 fsync 에 묶임 · 주 스레드 해제 누락) 60초 되돌림이 오지 않고 정지 감시(5분)까지 갔다.
        //   두 부모(되밀기 10초 + 60초 · main 60초)보다 나빴다. 이제 되밀기 중에도 잠금을 보고 **같은 쪽이 이어서 쥔 시간**을 잰다(비면 0 — 쥔 쪽이 바뀌면 다시).
        const curP = Atomics.load(e.lock, 0);
        if (curP === FREE) t0 = 0;
        else if (heldFor(curP) >= _gateWaitMs) { fail(stallText(curP)); continue; }
        const now = mono();
        if (!e.pressAt) { e.pressAt = now; e.kickAt = -Infinity; _stat.pressureWaits++; }
        if (now - e.pressAt > _pressureWaitMs) { e.coolUntil = now + _pressureCoolMs; e.pressAt = 0; _stat.pressureGiveUps++; continue; }
        if (now - e.kickAt >= 250) { e.kickAt = now; try { _w?.postMessage({ op: 'kick', file: e.file }); } catch { /* 워커 없음 — 박동 감시가 되돌린다 */ } }
        // ref 된 타이머 — 기다리는 동안 짧게 사는 프로세스(시험 · 콘솔 도구)가 쓰기를 마치지 못한 채 끝나지 않게(아래 waitAsync 의 ⚠ 와 같은 이유).
        await new Promise((r) => setTimeout(r, 25));
        continue;
      }
      e.pressAt = 0;
      if (Atomics.compareExchange(e.lock, 0, FREE, MAIN) === FREE) { t0 = 0; e.chainAt = mono(); e.q.shift()(grantTurn(e)); continue; }
      const cur = Atomics.load(e.lock, 0);
      if (cur === FREE) continue;
      // 같은 쥔 쪽이 이어서 쥐고 있는가(워커 — 값 그대로 · 주 스레드 — 넘김 수 그대로). 바뀌었으면 시계를 다시 잰다(heldFor).
      const left = _gateWaitMs - heldFor(cur);
      if (left <= 0) { fail(stallText(cur)); continue; }
      const slice = Math.min(left, 1_000);
      // ⚠ Atomics.waitAsync 의 대기는 이벤트 루프를 살려 두지 않는다 — 다른 타이머가 없는 프로세스(시험 · 콘솔 도구)는 쓰기를 마치지 못한 채 끝났다(재현).
      //   기다리는 동안만 ref 된 타이머로 붙잡는다.
      const keep = setTimeout(NOOP, slice + 5);
      try { const w = Atomics.waitAsync(e.lock, 0, cur, slice); if (w.async) await w.value; } finally { clearTimeout(keep); }
    }
  } finally { e.pumping = false; }
}

/**
 * v3.82 — **동기로만** 써야 하는 경로(종료 직전 마지막 쓰기 · 동기 API)의 쓰기 차례: 지금 비어 있으면 잡고 해제 함수를, 워커가 쥐고 있으면
 *   기다리지 않고 빈 해제 함수를 돌려준다(차례 없이 쓴다 — 워커의 다시 시작이 끝날 때까지 busy_timeout 안에서 기다리거나, 다 옮긴 직후라면 그 쓰기가
 *   WAL 다시 시작 fsync 를 치를 수 있다). ⚠ 이 차례로 여는 트랜잭션은 **`BEGIN IMMEDIATE`**(위 머리 ⚠ v3.82 정정 — 늦춘 BEGIN 은 snapshot busy).
 *   잡았으면 워커가 그 사이 체크포인트 · 다시 시작을 시작하지 않는다. 해제는 같은 동기 구간에서.
 */
export function walTryTurn(db) {
  const e = db ? _byDb.get(db) : null;
  if (!e || _dead || e.state === 'off' || e.closed) return NOOP;
  if (Atomics.compareExchange(e.lock, 0, FREE, MAIN) === FREE) {
    let once = false;
    return () => { if (once) return; once = true; unlock(e); };
  }
  _stat.trySkips++;
  return NOOP;
}

/**
 * v3.82 — 쓰기 차례 안에서 **동기** 쓰기 fn 을 한 번 돌린다(`const done = await walWriteTurn(db); try { fn() } finally { done() }` 의 줄임).
 *   fn 은 await 하지 않는다(차례를 await 너머로 쥐지 않는다 — 돌려준 값이 Promise 면 프로그램 오류로 던진다).
 */
export async function withWalTurn(db, fn) {
  const done = await walWriteTurn(db);
  try {
    const r = fn();
    if (r && typeof r.then === 'function') throw new TypeError('withWalTurn: fn 은 동기여야 합니다(차례를 await 너머로 쥐지 않는다)');
    return r;
  } finally { done(); }
}

/**
 * 되밀기 판정(v3.84 — 머리말 'WAL 크기 상한'): 워커가 맡은 파일의 WAL 이 상한을 넘었고 식힘 중이 아니면 true. 기다림 자체는 줄 머리에서 펌프가 한다(pumpTurns — 3.84.0 병합).
 *   WAL 크기를 못 읽으면 0(기다리지 않는다 — 방어선 HARD_PAGES 가 남는다).
 */
function overSoft(e) {
  return !_dead && e.state === 'on' && !e.closed && mono() >= (e.coolUntil || 0) && walBytes(e.file) > _softBytes;
}

/** 진단 — 화면 · 시험용(경로는 싣지 않는다). */
export function walOffloadStatus() {
  let on = 0; let pending = 0; let off = 0;
  for (const e of _files.values()) { if (e.state === 'on') on++; else if (e.state === 'pending') pending++; else off++; }
  return { enabled: enabled(), running: !!_w, dead: _dead, files: { on, pending, off }, lastBeatAt: _lastBeatWall || null, tickMs: _opts.tickMs, gapMs: _opts.gapMs, ..._stat };   // tickMs · gapMs — 워커에 넘기는 주기(WAL 반증 3 T2)
}

/** 시험 전용 — 워커 · 상태를 처음으로(간격을 짧게 주어 체크포인트를 기다리지 않게). */
export async function _resetWalCheckpointerForTest(opts = {}) {
  const w = _w; _w = null;
  if (_watch) { clearInterval(_watch); _watch = null; }
  for (const e of _files.values()) unlock(e);
  for (const r of [..._removeBySeq.values()]) settleRemove(r, true);
  _files.clear(); _dead = null; _lastBeat = 0; _lastBeatWall = 0; _errSince = 0;
  for (const k of Object.keys(_stat)) _stat[k] = 0;
  _opts = { tickMs: opts.tickMs ?? TICK_MS, gapMs: opts.gapMs ?? GAP_MS, ...(Array.isArray(opts.addRetryMs) ? { addRetryMs: opts.addRetryMs } : {}) };   // addRetryMs — 등록 다시 시도 간격(X1 · 시험 주입)
  _stallMs = opts.stallMs ?? STALL_MS;
  _gateWaitMs = opts.gateWaitMs ?? GATE_WAIT_MS;
  _softBytes = opts.softBytes ?? SOFT_BYTES;
  _limitBytes = Math.min(opts.limitBytes ?? LIMIT_BYTES, _softBytes);   // 자르는 크기 ≤ 상한(머리말 ⚠)
  _hardPages = opts.hardPages ?? HARD_PAGES;
  _pressureWaitMs = opts.pressureWaitMs ?? PRESSURE_WAIT_MS;
  _pressureCoolMs = opts.pressureCoolMs ?? PRESSURE_COOL_MS;
  if (w) await w.terminate().catch(() => {});
}
/** 시험 전용 — 워커가 죽은 것처럼(되돌림 경로). */
export function _failWalCheckpointerForTest(reason = 'test') { fail(reason); }
export function _walWorkerForTest() { return _w; }
/** 시험 전용 — 연결의 쓰기 차례 잠금 낱말(워커가 쥔 것처럼 만들 때). */
export function _walGateForTest(db) { return _byDb.get(db)?.lock || null; }
/** 시험 전용 — 워커가 보낸 것처럼 메시지를 넣는다(박동 · 실패 연속). */
export function _onMessageForTest(m) { onMessage(m); }

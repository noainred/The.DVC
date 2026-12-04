/**
 * util/walCheckpointer.js — SQLite WAL 체크포인트를 **주 스레드 밖**(워커 스레드 하나)으로 옮긴다(v3.79).
 *
 * 왜(2026-12-04 실측 — strace 로 주 스레드 시스템 호출을 잰 값): WAL 모드의 자동 체크포인트(기본 1,000쪽)는 **쓰기 트랜잭션의 COMMIT 안에서
 *   동기로** 돈다 — WAL 프레임을 본체로 옮기고 WAL · 본체를 fsync 한다. 대량 쓰기(백필 · 따라잡기) 뒤 첫 COMMIT 이 그 값을 한 번에 치른다:
 *   데모 기동 15.6초에 host-temp.db fsync 485ms~1.13초 · idrac-power.db 98~181ms 가 이벤트 루프를 멈췄다(멈춤 784ms — 프로파일러 표본이 거의
 *   없는 구간이라 CPU 가 아니라 디스크 대기였다). 디스크가 느린 운영 장비에서는 더 길다. node:sqlite 는 동기 API 라 조각으로 나눌 수 없다 —
 *   스레드를 옮기는 것 말고 방법이 없다(perf-db.md '대량 SQLite 쓰기 오프로딩' 과 같은 이유).
 *
 * 어떻게:
 *   · `openSqlite(db, { walWorker: true })` 로 연 **오래 사는 DB 파일**만 대상이다(프로세스 수명 동안 지우지 않는 파일 — 아래 ⚠).
 *   · 워커가 그 파일에 연결을 하나 더 열었다고 답하면(ack) 주 연결의 `wal_autocheckpoint` 를 0 으로 끈다 — 답이 오기 전 · 실패면 예전 그대로.
 *   · 워커는 WAL 이 바뀐 파일만 간격을 두고 PASSIVE 체크포인트를 한다(쓰기 잠금을 잡지 않는다 — 워커 머리말).
 *   · 주 연결을 닫으면(db.close 를 감싼다) 워커도 그 파일 연결을 닫는다 — 마지막 연결이면 닫을 때의 체크포인트도 워커에서 일어난다.
 *   · **되돌림**: 워커가 오류 · 종료되거나 박동(beat)이 STALL_MS 넘게 없거나 체크포인트가 STALL_MS 넘게 실패만 하면 모든 주 연결의 자동 체크포인트를 1,000쪽으로 되돌린다
 *     (WAL 이 끝없이 자라지 않게 — 체크포인트가 다시 주 스레드에서 돌 뿐 예전과 같다). 되돌린 뒤에는 이 프로세스에서 다시 옮기지 않는다.
 *   · 끄기: env `SQLITE_WAL_WORKER=0`(예전 동작).
 *
 * ⚠ 수명 중 **지우거나 다시 만드는 파일**(monthStore 기간 파일 · 보존 정리로 unlink 하는 파일)에는 쓰지 말 것: 워커 연결이 지워진 inode 를 쥐고 있다가
 *   마지막으로 닫힐 때 SQLite 가 `<파일>-wal` 을 **경로로** 지운다 — 그 사이 같은 이름으로 새 DB 가 생겼다면 새 WAL(커밋된 내용)을 지운다.
 * ⚠ 주 스레드에서만 옮긴다(워커 스레드 안의 연결은 그대로 — 중첩 워커를 만들지 않는다).
 */
import { Worker, isMainThread } from 'node:worker_threads';

const AUTO_PAGES = 1_000;                  // SQLite 기본값 — 되돌릴 때
export const STALL_MS = 5 * 60_000;        // 박동이 이만큼 없으면 워커가 멈춘 것으로 본다
const _files = new Map();                   // file → { conns:Set<db>, state:'pending'|'on'|'off' }
let _w = null; let _dead = null; let _lastBeat = 0; let _errSince = 0; let _watch = null; let _stallMs = STALL_MS; let _opts = { tickMs: 2_000, gapMs: 10_000 };
const _stat = { checkpoints: 0, errors: 0, refused: 0 };

const enabled = () => isMainThread && process.env.SQLITE_WAL_WORKER !== '0';
function setAuto(db, pages) { try { db.exec(`PRAGMA wal_autocheckpoint=${pages};`); return true; } catch { return false; } }

function fail(reason) {
  if (_dead) return;
  _dead = { at: Date.now(), reason: String(reason).slice(0, 200) };
  const w = _w; _w = null;
  if (_watch) { clearInterval(_watch); _watch = null; }
  for (const e of _files.values()) { e.state = 'off'; for (const db of e.conns) setAuto(db, AUTO_PAGES); }
  try { w?.terminate(); } catch { /* 이미 끝남 */ }
  console.warn(`[sqlite] WAL 체크포인트 워커를 쓸 수 없어(${_dead.reason}) 주 스레드 자동 체크포인트로 되돌립니다 — 대량 쓰기 뒤 COMMIT 이 다시 디스크를 기다릴 수 있습니다`);
}

function onMessage(m) {
  if (!m || typeof m !== 'object') return;
  if (m.op === 'beat') {
    const now = Date.now(); const done = Number(m.done) || 0; const errors = Number(m.errors) || 0;
    _lastBeat = now; _stat.checkpoints += done; _stat.errors += errors;
    // 체크포인트가 STALL_MS 넘게 **실패만** 하면(오류는 나고 성공은 없음) 되돌린다 — 박동은 와도 WAL 은 옮겨지지 않아 끝없이 자란다.
    if (errors > 0 && done === 0) { if (!_errSince) _errSince = now; else if (now - _errSince > _stallMs) fail(`체크포인트가 ${Math.round(_stallMs / 1000)}초 넘게 실패만 함`); }
    else if (done > 0) _errSince = 0;
    return;
  }
  if (m.op === 'ready') { _lastBeat = Date.now(); return; }
  if (m.op === 'added') {
    const e = _files.get(m.file);
    if (!e || _dead) return;
    if (m.ok) { e.state = 'on'; for (const db of e.conns) setAuto(db, 0); }
    else { e.state = 'off'; _stat.refused++; }
  }
}

function worker() {
  if (_w || _dead) return _w;
  try {
    const me = new Worker(new URL('./walCheckpointerWorker.js', import.meta.url), { workerData: _opts });
    _w = me;
    me.on('message', onMessage);
    // ⚠ unref 는 리스너를 붙인 **뒤에** — 'message' 리스너를 붙이면 내부 포트가 다시 ref 되어 프로세스가 끝나지 않았다(시험 파일이 시한까지 멈춤 — 재현).
    me.unref();
    // 이 워커가 아직 현역일 때만 되돌린다(fail · 시험 초기화가 먼저 _w 를 비우고 끝낸 워커의 종료는 무시).
    me.on('error', (e) => { if (_w === me) fail(`워커 오류: ${e?.message || e}`); });
    me.on('exit', (code) => { if (_w === me) fail(`워커 종료(code ${code})`); });
    _lastBeat = Date.now();
    _watch = setInterval(() => { if (Date.now() - _lastBeat > _stallMs) fail(`박동이 ${Math.round(_stallMs / 1000)}초 넘게 없음`); }, Math.min(60_000, _stallMs));
    _watch.unref();
  } catch (e) { _w = null; fail(`워커를 만들지 못함: ${e?.message || e}`); }
  return _w;
}

function release(file, db) {
  const e = _files.get(file);
  if (!e || !e.conns.delete(db)) return;
  if (e.conns.size) return;
  _files.delete(file);
  try { _w?.postMessage({ op: 'remove', file }); } catch { /* 워커 없음 */ }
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
  if (!e) { e = { conns: new Set(), state: 'pending' }; _files.set(file, e); w.postMessage({ op: 'add', file }); }
  e.conns.add(db);
  if (e.state === 'on') setAuto(db, 0);
  const close0 = db.close.bind(db);
  db.close = () => { release(file, db); return close0(); };
  return true;
}

/** 진단 — 화면 · 시험용(경로는 싣지 않는다). */
export function walOffloadStatus() {
  let on = 0; let pending = 0; let off = 0;
  for (const e of _files.values()) { if (e.state === 'on') on++; else if (e.state === 'pending') pending++; else off++; }
  return { enabled: enabled(), running: !!_w, dead: _dead, files: { on, pending, off }, lastBeatAt: _lastBeat || null, ..._stat };
}

/** 시험 전용 — 워커 · 상태를 처음으로(간격을 짧게 주어 체크포인트를 기다리지 않게). */
export async function _resetWalCheckpointerForTest(opts = {}) {
  const w = _w; _w = null;
  if (_watch) { clearInterval(_watch); _watch = null; }
  _files.clear(); _dead = null; _lastBeat = 0; _errSince = 0; _stat.checkpoints = 0; _stat.errors = 0; _stat.refused = 0;
  _opts = { tickMs: opts.tickMs ?? 2_000, gapMs: opts.gapMs ?? 10_000 };
  _stallMs = opts.stallMs ?? STALL_MS;
  if (w) await w.terminate().catch(() => {});
}
/** 시험 전용 — 워커가 죽은 것처럼(되돌림 경로). */
export function _failWalCheckpointerForTest(reason = 'test') { fail(reason); }
export function _walWorkerForTest() { return _w; }
/** 시험 전용 — 워커가 보낸 것처럼 메시지를 넣는다(박동 · 실패 연속). */
export function _onMessageForTest(m) { onMessage(m); }

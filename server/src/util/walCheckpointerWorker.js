/**
 * util/walCheckpointerWorker.js — WAL 체크포인트 워커 스레드 본체(v3.79 · 주 스레드 쪽은 walCheckpointer.js — 그 머리말이 규약이다).
 *
 * 등록된 DB 파일마다 연결 하나를 열어 두고, WAL 이 바뀐 파일만 CKPT_GAP_MS 간격으로 `PRAGMA wal_checkpoint(PASSIVE)` 를 한다.
 * PASSIVE 는 쓰기 잠금을 잡지 않는다 — 주 스레드의 쓰기 · 읽기를 기다리게 하지 않는다(RESTART · TRUNCATE 는 쓰기 잠금을 잡아 주 스레드의
 * BEGIN 이 busy_timeout 만큼 동기로 기다릴 수 있으므로 쓰지 않는다). busy_timeout 은 0 — 이 스레드도 기다리지 않는다(다음 틱에 다시).
 * 페이지 복사 · fsync(WAL · 본체)가 모두 이 스레드에서 일어난다.
 *
 * openSqlite 를 쓰지 않는다(audit2613f 예외): 주 스레드가 openSqlite 로 이미 연 WAL 파일에 붙는 체크포인트 전용 연결이다 — 권한 · 저널 모드는
 *   주 연결이 정했고, busy_timeout 은 0 이어야 한다(openSqlite 는 기다린다). 워커 스레드가 아닐 때(import 만 했을 때)는 아무것도 하지 않는다
 *   (공용 유틸 전수 import 시험 · 실수로 주 스레드에서 불러도 타이머를 띄우지 않게).
 */
import { parentPort, workerData } from 'node:worker_threads';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileMissing } from './fileMissing.js';

const TICK_MS = Math.max(50, Number(workerData?.tickMs) || 2_000);
const GAP_MS = Math.max(0, Number(workerData?.gapMs ?? 10_000));
const conns = new Map();   // file → { db, lastMtime, lastAt }

function mtimeOf(file) { try { return fs.statSync(`${file}-wal`).mtimeMs; } catch { return null; } }

function onMessage(m) {
  if (!m || typeof m.file !== 'string') return;
  if (m.op === 'add') {
    if (conns.has(m.file)) { parentPort.postMessage({ op: 'added', file: m.file, ok: true }); return; }
    // 주 스레드가 이미 연 파일만 온다 — 없으면(그 사이 지워짐) 만들지 않는다(DatabaseSync 는 없는 파일을 새로 만든다).
    if (fileMissing(m.file)) { parentPort.postMessage({ op: 'added', file: m.file, ok: false, reason: 'missing' }); return; }
    try {
      const db = new DatabaseSync(m.file);
      db.exec('PRAGMA busy_timeout=0;');
      conns.set(m.file, { db, lastMtime: null, lastAt: 0 });
      parentPort.postMessage({ op: 'added', file: m.file, ok: true });
    } catch (e) { parentPort.postMessage({ op: 'added', file: m.file, ok: false, reason: String(e?.message || e).slice(0, 160) }); }
    return;
  }
  if (m.op === 'remove') {
    const c = conns.get(m.file);
    conns.delete(m.file);
    // 마지막 연결이면 SQLite 가 닫을 때 체크포인트한다 — 그것도 이 스레드에서.
    if (c) { try { c.db.close(); } catch { /* 이미 닫힘 */ } }
    parentPort.postMessage({ op: 'removed', file: m.file });
  }
}

function tick() {
  const now = Date.now();
  let done = 0; let errors = 0;
  for (const [file, c] of conns) {
    const mt = mtimeOf(file);
    if (mt == null || mt === c.lastMtime) continue;          // WAL 이 없거나 지난 체크포인트 뒤 바뀌지 않았다
    if (now - c.lastAt < GAP_MS) continue;                   // 너무 잦은 fsync 를 피한다(쓰기 몰림은 다음 틱에 한 번에)
    try {
      const r = c.db.prepare('PRAGMA wal_checkpoint(PASSIVE)').get();
      c.lastAt = now;
      // 다 옮겼을 때만 '처리한 시각' 으로 기억한다 — 읽는 쪽 때문에 일부만 옮겼으면 다음 틱에 다시 본다.
      if (r && Number(r.busy) === 0 && Number(r.log) === Number(r.checkpointed)) c.lastMtime = mt;
      done++;
    } catch { errors++; c.lastAt = now; }
  }
  parentPort.postMessage({ op: 'beat', at: now, files: conns.size, done, errors });
}
if (parentPort) {
  parentPort.on('message', onMessage);
  setInterval(tick, TICK_MS);
  parentPort.postMessage({ op: 'ready' });
}

/**
 * focusmon/recorder.js — 메모리 묶음을 DB 에 남기고(10초 틱 · 한 트랜잭션) 오래된 기록을 지운다(v2.976).
 *
 *  · 쓰기: store.drainWrites() 를 10초마다 한 트랜잭션으로(한 번에 최대 400줄 — 보통 수십 줄). 걸린 시간을 재서 상태로 낸다
 *    (운영에서 p99 가 50ms 를 넘으면 ipam/writeWorker.js 방식으로 옮긴다 — 설계 §9-2).
 *  · 정리: 보관 기간(설정 · 기본 30일) 밖을 500줄 조각으로 — 스로틀 `(++tick % 30) === 0`(5분마다 · 기동 첫 틱 금지).
 *  · 용량 상한(설정 · 기본 20GB): 넘으면 보관 기간 안이라도 가장 오래된 분부터 한 조각씩. SQLite 파일은 지워도 바로 줄지 않는다(빈 자리를 다시 쓴다).
 *  · 디스크 여유 보호: 이 노드 DB 폴더의 여유가 2GB 또는 5% 아래면 **기록만** 멈춘다(수집 · 실시간 화면은 계속) — 화면이 말한다.
 *  · 종료 때 열린 분을 닫아 동기로 쓴다(이미 열린 DB 일 때만). 비정상 종료면 아직 묶이지 않은 최대 약 1분을 잃는다(정직 기록).
 */
import fs from 'node:fs';
import path from 'node:path';
import * as store from './store.js';
import * as db from './db.js';
import { getSettings, registryLoadError } from './registry.js';
import { markDirty, rollupTick } from './rollup.js'; // v3.13.0 ⑭ 요약 표
import { forgetCached } from './query.js'; // v3.57.0 반증 SD-4 — 합쳐 쓴 분의 조회 기억
import { yieldTurn } from '../util/timeSlice.js';

const MIN_FREE_BYTES = 2 * 2 ** 30;
const MIN_FREE_RATIO = 0.05;
let tick = 0;
let busy = false;
const st = { lastWriteAt: 0, lastWriteRows: 0, lastWriteMs: null, maxWriteMs: 0, writes: 0, errors: 0, lastError: '', paused: false, pauseReason: '', freeBytes: null, lastPruneAt: 0, pruned: 0, capped: 0, bytesWritten: 0 };
/** 한 줄의 기록 바이트(본문 — 색인 · 쪽 머리는 빠진다: 아래쪽 추정). v2.983 수집 부하의 'DB 쓰기'. */
const rowBytes = (r) => (r?.data == null ? 0 : typeof r.data === 'string' ? r.data.length : (r.data.byteLength ?? r.data.length ?? 0)) + String(r?.target ?? '').length + 16;

const WRITE_BATCHES = 10; // 한 틱(10초)에 쓰는 묶음 수 상한 — 400줄 × 10

let freeSpaceOverride = null; // 시험 전용 — 실행 환경의 디스크 여유(컨테이너 5% 경계)에 시험 결과가 흔들리지 않게
/** @internal 시험 전용: 여유 공간 판정을 고정한다(null 이면 실제 판정). */
export function _setFreeSpaceForTest(fn) { freeSpaceOverride = typeof fn === 'function' ? fn : null; }
function freeSpace() {
  if (freeSpaceOverride) return freeSpaceOverride();
  try {
    const dir = path.dirname(db.dbPath());
    fs.mkdirSync(dir, { recursive: true });
    const s = fs.statfsSync(dir);
    const free = s.bavail * s.bsize; const total = s.blocks * s.bsize;
    return { free, total };
  } catch { return null; }
}

/** 10초 틱 하나. */
export async function recordTick(now = Date.now()) {
  if (busy) return st;
  busy = true;
  try {
    const fsx = freeSpace();
    st.freeBytes = fsx?.free ?? null;
    const low = fsx && (fsx.free < MIN_FREE_BYTES || (fsx.total > 0 && fsx.free / fsx.total < MIN_FREE_RATIO));
    if (low) {
      if (!st.paused) console.warn(`[focusmon] DB 폴더 여유 공간이 부족해 기록을 멈춥니다(여유 ${Math.round(fsx.free / 2 ** 20)}MB) — 수집과 실시간 화면은 계속됩니다.`);
      st.paused = true; st.pauseReason = 'disk-low';
      store.drainWrites(100_000); // 쌓아 두면 메모리만 는다 — 그 구간은 기록되지 않는다(화면이 말한다)
    } else {
      st.paused = false; st.pauseReason = '';
      // 대상 수에 상한이 없다(v3.118.0) — 한 틱에 400줄 한 묶음이면 분당 2,400줄(서버당 분당 3 ~ 4줄이라 600대 안팎)에서 대기열이 밀린다. 밀린 만큼 묶음을 더 쓰되 사이마다 양보한다.
      for (let k = 0; k < WRITE_BATCHES; k++) {
        if (k) await yieldTurn();
        const rows = store.drainWrites(400);
        if (!rows.length) break;
        const r = await db.writeBlocks(rows);
        if (r.ok) { for (const x of rows) if (x.kind === 's1') markDirty(x.target, x.minute); } // v3.13.0 ⑭ 1시간 요약 할 일
        // v3.57.0 반증 SD-4: 합쳐 쓴 분 — 메모리 묶음을 합친 것으로 · 조회 기억을 버린다(화면이 DB 와 같은 값을 본다)
        if (r.ok) for (const x of r.merged || []) { try { store.adoptMerged(x.target, x.minute, x.block); forgetCached(x.target, x.minute); } catch { /* 화면 보조 */ } }
        if (r.ok) { st.bytesWritten += rows.reduce((a, x) => a + rowBytes(x), 0); st.lastWriteAt = now; st.lastWriteRows = rows.length; st.lastWriteMs = Math.round(r.ms * 100) / 100; st.maxWriteMs = Math.max(st.maxWriteMs, r.ms); st.writes += 1; st.lastError = ''; }
        else { st.errors += 1; st.lastError = r.error || ''; break; } // 쓰기가 실패하는 동안 대기열을 더 비우지 않는다
      }
    }
    tick += 1;
    if (tick % 6 === 0 && !st.paused) await rollupTick(now); // v3.13.0 ⑭ 끝난 시간의 1시간 요약(1분마다)
    if (tick % 30 === 0) await housekeep(now);
  } finally { busy = false; }
  return st;
}

async function housekeep(now) {
  // 159회차(재현 — linkcheck · xferspeed 와 같은 꼴): 등록부(설정이 함께 든 focusmon-targets.json)를 **못 읽은** 상태의 설정은 기본값이다(보관 30일 · 상한 20GB).
  //   예전에는 그 5분 틱에 보관 기간을 늘려 둔(최대 90일) 기록의 31일 넘은 부분을 지웠고(60 · 85일 전 묶음 삭제 실측), 상한을 키워 둔 DB 는 20GB 가 될 때까지 오래된 것부터 지웠다.
  //   보관 기간 · 상한을 모르면 지우지 않는다(읽히거나 관리자가 확정하면 다음 틱에 정리) · 건너뛴 사실은 상태(고정 낱말)로 남긴다. 디스크 여유 부족 때의 기록 멈춤은 위 틱이 그대로 맡는다.
  if (registryLoadError()) { st.pruneSkipped = 'settings-unreadable'; return; }
  st.pruneSkipped = '';
  const s = getSettings();
  const cutMinute = Math.floor((now - s.retentionDays * 86_400_000) / 60_000);
  let n = 0;
  for (let k = 0; k < 20; k++) { const d = await db.pruneChunk(cutMinute); n += d; if (d < db.PRUNE_CHUNK) break; await yieldTurn(); }
  st.pruned += n; st.lastPruneAt = now;
  const bytes = db.dbBytes();
  if (bytes != null && bytes > s.capGb * 2 ** 30) {
    st.capped += await db.pruneAuditBlobs(now - 86_400_000); // v3.11.0 디스크 점검 원문(오래된 것부터 — 요약은 남긴다)
    for (let k = 0; k < 10; k++) { const d = await db.pruneOldestChunk(); st.capped += d; if (!d) break; await yieldTurn(); }
  }
}

export function recorderStatus() { return { ...st, queue: store.pendingWrites(), dbBytes: db.dbBytes(), dbError: db.dbError() }; }

/** 종료 직전(동기). */
export function flushOnExit() {
  // 여기서 쓴 1분 요약의 시간은 할 일로 적히지 못한 채 끝난다 — 다음 기동의 찾기(rollup.seedDirty — 지금 시간까지 처음부터)가 찾는다.
  try { store.closeAll(); return db.writeBlocksSync(store.drainWrites(100_000)); } catch { return 0; }
}

export function _resetForTest() { tick = 0; busy = false; Object.assign(st, { lastWriteAt: 0, lastWriteRows: 0, lastWriteMs: null, maxWriteMs: 0, writes: 0, errors: 0, lastError: '', paused: false, pauseReason: '', pruned: 0, capped: 0, bytesWritten: 0 }); }

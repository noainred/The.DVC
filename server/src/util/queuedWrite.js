/**
 * util/queuedWrite.js — 주기 상태 파일의 '대기열 원자 쓰기'(v3.80 3차 — 2026-12-04 주 스레드 fsync 전수 측정).
 *
 * 왜: 폴러가 주기마다 남기는 작은 상태 파일(활동 기록 · 커서 · 경보 상태 · 통계 · 스냅샷)을 `atomicWriteFileSync` 로 쓰면
 *   tmp 열기 · fsync · rename · 디렉터리 fsync 가 **주 스레드에서** 디스크를 기다린다. 파일이 몇 KB 여도 ext4 저널은 그 순간 쌓인 다른 쓰기(SQLite WAL ·
 *   다른 파일)와 함께 커밋되므로, 디스크가 바쁘면 한 번에 200~700ms 이벤트 루프가 멈췄다(같은 날 측정: iDRAC 인벤토리 205ms · VM 복제 287ms ·
 *   스토리지 점검 699ms · 정비 창 통계 278ms — 표본은 closeSync/openSync 에 멈춰 있었다).
 *
 * 무엇: 같은 정전 안전 순서(tmp → fsync → rename → 디렉터리 fsync)를 **libuv 스레드 풀에서**(atomicWriteFileAsync) 한다. 주 스레드는 본문만 넘기고 바로 돌아간다.
 *   · 파일마다 줄 하나 — 쓰는 중에 또 오면 **마지막 본문만** 남겨 끝난 뒤 한 번 더 쓴다(중간 본문은 건너뛴다 — 상태 파일은 마지막 값만 뜻이 있다).
 *     진행 중인 쓰기는 새 본문이 와도 끝까지 쓴다(그만두게 하면 잦은 저장에 한 번도 끝나지 못한다).
 *   · 실패는 던지지 않는다 — 파일마다 10분에 한 번 경고하고, 마지막 본문은 다음 저장 · 종료 flush 가 다시 쓴다.
 *   · **종료 flush**(util/exitFlush.js): 대기 · 진행 중 · 실패한 마지막 본문을 동기로 쓴다. 그 뒤에 오는 저장(종료 flush 순서가 이것보다 늦은 모듈)은 바로 동기로 쓴다. 진행 중인 임시 파일을 먼저 지운다 — 스레드 풀의 rename 이
 *     그 뒤에 와도 ENOENT 로 실패할 뿐 옛 본문이 새 본문을 덮지 않는다(rename 은 원자 — 이미 끝났으면 동기 쓰기가 뒤에 덮는다).
 *   · 같은 파일을 동기로도 써야 하면(사용자 동작 직후 · 지우기) `writeFileNowSync` — 대기분을 무르고 진행 중 쓰기를 세대로 막은 뒤 지금 쓴다.
 *   · '기록하고 나서 외부 작업' 순서가 필요하면(VM 복제 — 스냅샷을 요청하기 **전에** 실행 기록이 디스크에) `writeFileDurable` — 이 본문(또는 그 뒤 본문 —
 *     상태 파일은 통째 본문이라 뒤 본문이 앞 내용을 담는다)이 디스크에 닿으면 풀리고, 실패하면 거절한다. 주 스레드는 fsync 를 기다리지 않고 그 작업만 기다린다.
 *   · 기동 뒤 첫 쓰기 때 그 파일의 남은 임시 파일(다른 pid 의 '.atmp-' · 같은 pid 라도 이 프로세스 시작 전 것)을 치운다(sweepStaleAsyncTmp — 쓰는 도중 강제 종료된 것).
 *
 *   · 본문은 문자열 · Buffer · **그 조각 배열**(큰 본문은 호출부가 양보하며 Buffer 조각으로 만들어 넘긴다 — 하나로 join 하면 join · UTF-8 변환이 주 스레드에서 한 덩어리.
 *     반증 F3 재현: 10~13MB 문자열 24~36ms). 동기 경로(종료 flush · writeFileNowSync)는 조각을 이어 붙여 쓴다.
 *   · 이 대기열의 스레드 풀 쓰기는 **프로세스 전체에서 한 번에 하나**(IO_SLOTS) — fsync 가 수백 ms 걸리는 디스크에서 기본 4개짜리 libuv 스레드 풀을 상태 파일 쓰기가 차지해
 *     dns.lookup(수집 · SSRF 검사) · 비동기 fs · zlib 이 그 뒤에 줄 서지 않게(반증 관찰 — 측정은 못 했다 · 상태 파일은 늦게 닿아도 된다). 자리를 얻은 뒤 더 새 본문이 있으면 그것을 쓴다.
 *     ⚠ 이 대기열 밖의 비동기 쓰기(sanswitch/store.js 의 SAN 스냅샷 · ipam/scanStore.js · idrac/sensorDetailCache.js 등 fs.promises 직접 사용)는 이 자리를 쓰지 않는다(2차 G6).
 *   · keepOnFail 은 본문 단위지만 줄은 파일 단위다 — 한 파일에 keep:true 와 keep:false 를 섞어 쓰지 말 것(뒤 본문을 시작할 때 앞 실패 본문을 비운다 — 2차 G5).
 * ⚠ 자격증명 · 비밀을 담는 등록부(server/CLAUDE.md '자격증명 파일은 원자적 쓰기')는 이것으로 바꾸지 않는다 — 저장 실패를 호출자(화면)에 돌려줘야 한다.
 * ⚠ 같은 프로세스에서 이 파일을 **디스크에서 다시 읽는** 모듈은 메모리 캐시를 진실로 두거나 `queuedData(file)` 로 대기 본문을 먼저 본다(쓰기 전 읽기는 옛 값).
 */
import fs from 'node:fs';
import path from 'node:path';
import { atomicWriteFileSync, atomicWriteFileAsync, sweepStaleAsyncTmp } from './atomicWrite.js';
import { registerExitFlush } from './exitFlush.js';

const WARN_GAP_MS = 10 * 60_000;
let _exiting = false;       // 종료 flush 가 돈 뒤 — 그 뒤의 저장(다른 모듈의 종료 flush 가 이것을 부른 경우)은 동기로 쓴다(프로세스가 곧 끝나 스레드 풀 쓰기는 끝나지 못한다)
const _slots = new Map();   // 절대 경로 → { file, gen, writing:Promise|null, cur, next, failed, tmp, writes, errors, lastWarnAt, swept }

const okPart = (x) => typeof x === 'string' || ArrayBuffer.isView(x);
function okBody(file, data) {
  if (okPart(data) || (Array.isArray(data) && data.every(okPart))) return;
  const got = data === null ? 'null' : Array.isArray(data) ? 'array(문자열 · Buffer 가 아닌 조각)' : typeof data;
  // 동기판과 같은 판정(125회차 F1 — undefined · null 이 0바이트 파일로 원본을 대신하던 것) · 부르는 자리에서 바로 던진다(프로그램 오류)
  throw Object.assign(new TypeError(`queuedWrite: 본문은 문자열 · Buffer(또는 그 조각 배열)여야 합니다(받은 것: ${got}) — ${path.basename(String(file))} 을 쓰지 않았습니다`), { code: 'ERR_INVALID_ARG_TYPE' });
}
/** 동기 경로용 — 조각 배열은 이어 붙인다(종료 flush · 사용자 동작 — 드물다). */
const syncBody = (data) => (Array.isArray(data) ? Buffer.concat(data.map((x) => (typeof x === 'string' ? Buffer.from(x) : Buffer.from(x.buffer, x.byteOffset, x.byteLength)))) : data);

/** 스레드 풀 쓰기 자리 — 프로세스 전체에서 한 번에 하나(머리말). 무른 쓰기는 자리를 얻은 뒤 stillWanted 가 곧바로 거절한다. */
const IO_SLOTS = 1;
let _ioBusy = 0; const _ioWait = [];
function ioAcquire() { if (_ioBusy < IO_SLOTS) { _ioBusy++; return Promise.resolve(); } return new Promise((r) => _ioWait.push(r)); }
function ioRelease() { const next = _ioWait.shift(); if (next) next(); else _ioBusy = Math.max(0, _ioBusy - 1); }

function slotOf(file) {
  const key = path.resolve(String(file));
  let s = _slots.get(key);
  if (!s) { s = { file: key, gen: 0, seq: 0, waiters: [], writing: null, cur: null, next: null, failed: null, tmp: null, writes: 0, errors: 0, lastWarnAt: 0, swept: false }; _slots.set(key, s); }
  return s;
}
const codeOf = (e) => (typeof e?.code === 'string' && /^E[A-Z0-9]{2,15}$/.test(e.code) ? e.code : 'EUNKNOWN');

/**
 * 내구 대기(writeFileDurable) 풀기 — upTo 순번 이하를 기다리는 것만. 통째 본문이라 순번 k 본문이 닿으면 k 이하 전부가 닿은 것이다.
 * 실패는 뒤 본문(s.next)이 다시 쓸 때는 두고(그 본문이 이 내용을 담는다), 뒤가 없을 때만 거절한다.
 */
function settle(s, upTo, err) {
  if (!s.waiters.length) return;
  const keep = [];
  for (const w of s.waiters) {
    if (w.seq > upTo) { keep.push(w); continue; }
    if (err) w.reject(err); else w.resolve();
  }
  s.waiters = keep;
}

/** 결과 알림(저장 상태를 화면에 싣는 모듈용) — 디스크에 닿았거나(null) 실패했을 때만. 건너뛴(뒤 본문에 밀린) · 무른 본문은 알리지 않는다. 알림의 오류는 삼킨다. */
function notify(job, err) { if (job.onResult) { try { job.onResult(err); } catch { /* 알림 쪽 오류가 줄을 멈추지 않게 */ } } }

async function pump(s) {
  try {
    while (s.next) {
      let job = s.next; s.next = null; s.cur = job; s.failed = null;
      const gen = ++s.gen;
      try {
        await ioAcquire();
        // 2차 G3: 자리를 기다리는 동안 더 새 본문이 왔으면(무르지 않았으면) 옛 본문을 쓰지 않고 그것을 쓴다 — 큰 파일 뒤에 줄 선 작은 파일(vm-clone 의 내구 대기)이
        //   옛 본문을 쓴 뒤 줄 끝에 다시 서지 않게(흉내 fsync 300ms: 4.3초 → 1.2초 — 반증 측정). 건너뛴 본문은 알리지 않는다(뒤 본문에 밀린 것과 같다) · 기다리던 쪽은 뒤 본문 결과로 풀린다.
        while (s.gen === gen && s.next) { job = s.next; s.next = null; s.cur = job; }
        let ok;
        try { ok = await atomicWriteFileAsync(s.file, job.data, { mode: job.mode, stillWanted: () => s.gen === gen, onTmp: (t) => { s.tmp = t; } }); }
        finally { ioRelease(); }
        if (ok) { s.writes++; s.errors = 0; notify(job, null); settle(s, job.seq, null); }
      } catch (e) {
        if (s.gen !== gen) continue;   // 동기 쓰기가 무른 쓰기(임시 파일을 지워 rename 이 ENOENT) — 실패가 아니다
        s.errors++;
        notify(job, e);
        if (!s.next) settle(s, job.seq, e);   // 뒤 본문이 있으면 그것이 다시 쓴다 — 그 결과로 푼다
        if (!s.next && job.keep) s.failed = job;   // 다음 저장이 없으면 종료 flush 가 이 본문을 다시 쓴다(keepOnFail:false 는 버린다 — 실패를 '지난 결과 유지' 로 다루는 호출부)
        const now = Date.now();
        if (now - s.lastWarnAt >= WARN_GAP_MS) {
          s.lastWarnAt = now;
          const sys = typeof e?.syscall === 'string' ? ` ${e.syscall}` : '';
          console.warn(`[${job.tag}] ${path.basename(s.file)} 저장 실패(${codeOf(e)}${sys}) — 다음 저장 · 종료 때 다시 씁니다(연속 ${s.errors}회 · 경고는 10분에 한 번)`);
        }
      } finally { s.tmp = null; s.cur = null; }
    }
  } finally { s.writing = null; }
}

/**
 * 파일을 대기열로 원자 쓰기 한다(주 스레드는 기다리지 않는다). 돌려주는 프라미스는 이 파일의 줄이 빌 때 풀린다 — 던지지 않는다(시험 · 기다리고 싶은 호출부용).
 * @param {string} file
 * @param {string|ArrayBufferView|Array<string|ArrayBufferView>} data
 * @param {{mode?:number, tag?:string, onResult?:(err:Error|null)=>void, keepOnFail?:boolean}} [opt]  onResult — 이 본문이 디스크에 닿으면 null, 실패하면 오류(종료 flush 의 동기 재시도 결과는 알리지 않는다) ·
 *   keepOnFail(기본 true) — 실패한 본문을 들고 있다가 종료 flush · 동기 flush 가 다시 쓴다. false 면 버린다(실패를 '이번 결과는 없던 것' 으로 다루는 호출부 — 반증 F5)
 * @returns {Promise<void>}
 */
export function writeFileQueued(file, data, { mode = 0o600, tag = 'queued-write', onResult = null, keepOnFail = true } = {}) {
  okBody(file, data);
  if (_exiting) {
    // 종료 flush 뒤 — 지금 동기로(던지지 않는다는 약속은 같다: 실패는 경고 · 알림)
    let err = null;
    try { writeFileNowSync(file, data, { mode }); } catch (e) { err = e; try { console.warn(`[${String(tag || 'queued-write').slice(0, 40)}] ${path.basename(String(file))} 종료 저장 실패(${codeOf(e)})`); } catch { /* */ } }
    if (typeof onResult === 'function') { try { onResult(err); } catch { /* */ } }
    return Promise.resolve();
  }
  const s = slotOf(file);
  if (!s.swept) { s.swept = true; try { sweepStaleAsyncTmp(s.file); } catch { /* 폴더 없음 */ } }
  s.next = { data, mode, seq: ++s.seq, tag: String(tag || 'queued-write').slice(0, 40), onResult: typeof onResult === 'function' ? onResult : null, keep: keepOnFail !== false };
  if (!s.writing) s.writing = pump(s);
  return s.writing;
}

/**
 * 대기열로 쓰고 **디스크에 닿을 때까지** 기다린다(이 본문 또는 그 뒤 본문 — 통째 상태 파일 전용). 실패하면 거절한다(뒤 본문이 없을 때 — 있으면 그 결과).
 * '기록하고 나서 외부 작업' 순서가 필요한 곳(실행 의도 기록 → 스냅샷 요청)이 쓴다 — 주 스레드는 fsync 를 기다리지 않는다.
 * ⚠ 돌려받은 프라미스를 기다리지 않을 거면 writeFileQueued 를 쓸 것(거절을 아무도 받지 않으면 unhandledRejection).
 * @returns {Promise<void>}
 */
export function writeFileDurable(file, data, { mode = 0o600, tag = 'queued-write', keepOnFail = true } = {}) {
  okBody(file, data);
  if (_exiting) { try { writeFileNowSync(file, data, { mode, keepOnFail }); return Promise.resolve(); } catch (e) { return Promise.reject(e); } }
  return new Promise((resolve, reject) => {
    writeFileQueued(file, data, { mode, tag, keepOnFail });
    const s = slotOf(file);
    s.waiters.push({ seq: s.seq, resolve, reject });
  });
}

/**
 * 대기 · 진행 중 쓰기를 무른다(세대를 올리고 진행 중 임시 파일을 지운다) — 동기 쓰기 · 종료 flush 앞에서.
 * 반증 F1(재현): 진행 중 본문(s.cur)도 지운다 — 남기면 스레드 풀 쓰기가 끝나기 전 도는 종료 flush · flushQueuedSync 가 그 **옛** 본문을 골라
 *   방금 동기로 쓴 새 본문을 덮었다(스토리지: 지운 장비가 종료 뒤 되살아났다).
 */
function cancel(s) {
  s.next = null; s.failed = null; s.cur = null; s.gen++;
  if (s.tmp) { try { fs.unlinkSync(s.tmp); } catch { /* 이미 rename 됐거나 아직 없다 — 둘 다 뒤의 동기 쓰기가 이긴다 */ } }
}

/**
 * 같은 파일을 지금 동기로 쓴다(사용자 동작 직후처럼 실패를 호출자에게 돌려줘야 할 때) — 대기열의 옛 본문이 뒤에 덮지 않게 먼저 무른다. 오류는 던진다.
 * @param {string} file
 * @param {string|ArrayBufferView|Array<string|ArrayBufferView>} data
 * @param {{mode?:number, keepOnFail?:boolean}} [opt]  keepOnFail(기본 false) — 실패하면 이 본문을 들고 있다가 종료 flush 가 쓴다(옵트인). 기본은 무르기 전 대기 본문만 되살린다(2차 G1).
 */
export function writeFileNowSync(file, data, { mode = 0o600, keepOnFail = false } = {}) {
  okBody(file, data);
  const s = _slots.get(path.resolve(String(file)));
  // 무르기 **전의** 대기 · 진행 중 · 실패 본문 — 이 동기 쓰기가 실패하면 되살린다(아래)
  const prev = s ? (s.next || s.cur || s.failed) : null;
  if (s) cancel(s);
  try { atomicWriteFileSync(file, syncBody(data), { mode }); }
  catch (e) {
    /*
     * 반증 F6(무른 대기분 유실)과 2차 G1(재현 — F6 첫 수정의 결함): 실패한 **이 본문은 들지 않는다**(기본). 부르는 쪽은 실패를 화면에 돌려주고 메모리를 되돌리거나
     *   (svcmon setOptions · ackDrift), 로드 오류 중이라 쓰지 않기로 한 상태(vmclone 손상 — 빈 · 일부 목록이 정상 파일이 되면 위임 동기화가 엣지 잡을 지운다)일 수 있다 —
     *   첫 수정은 그 본문을 종료 flush 가 써서 '실패라고 알린 저장' 이 재시작 뒤 반영됐고 운영자가 되돌린 복구본까지 덮었다.
     *   대신 무르기 전 본문(prev — 이 동기 쓰기가 없었다면 대기열이 썼을 것)을 되살린다(keep:false 본문은 되살리지 않는다). keepOnFail:true 는 이 본문을 든다(옵트인).
     */
    const t = slotOf(file);
    if (keepOnFail === true) t.failed = { data, mode, seq: ++t.seq, tag: 'queued-write', onResult: null, keep: true };
    else if (prev && prev.keep !== false) t.failed = prev;
    if (s) settle(s, Infinity, e);
    throw e;
  }
  if (s) settle(s, Infinity, null);   // 지금 본문은 기다리던 본문보다 새것이다(부르는 쪽이 지금 상태로 만든 통째 본문)
}

/**
 * 대기 · 진행 중 · 실패한 마지막 본문을 지금 동기로 쓴다(종료 flush · 시험). 쓴 파일 수를 돌려준다.
 * @param {string} [file]  주면 그 파일만
 */
export function flushQueuedSync(file = null) {
  let n = 0;
  const list = file == null ? [..._slots.values()] : [_slots.get(path.resolve(String(file)))].filter(Boolean);
  for (const s of list) {
    const job = s.next || s.cur || s.failed;
    if (!job) continue;
    cancel(s);
    try { atomicWriteFileSync(s.file, syncBody(job.data), { mode: job.mode }); n++; settle(s, Infinity, null); }
    catch (e) { if (job.keep !== false) s.failed = job; settle(s, Infinity, e); try { console.warn(`[${job.tag}] ${path.basename(s.file)} 종료 저장 실패(${codeOf(e)})`); } catch { /* */ } }
  }
  return n;
}
registerExitFlush('util/queuedWrite', () => { _exiting = true; flushQueuedSync(); });

/** 아직 디스크에 닿지 않은 마지막 본문(없으면 undefined) — 같은 프로세스에서 이 파일을 다시 읽는 곳이 먼저 본다. */
export function queuedData(file) {
  const s = _slots.get(path.resolve(String(file)));
  const job = s && (s.next || s.cur || s.failed);
  return job ? job.data : undefined;
}

/** 줄이 빌 때까지 기다린다(시험 · 종료 전 정리). maxMs 를 넘기면 false. */
export async function queuedIdle({ file = null, maxMs = 10_000 } = {}) {
  const t0 = Date.now();
  for (;;) {
    const list = file == null ? [..._slots.values()] : [_slots.get(path.resolve(String(file)))].filter(Boolean);
    const busy = list.map((s) => s.writing).filter(Boolean);
    if (!busy.length) return true;
    if (Date.now() - t0 > maxMs) return false;
    await Promise.race([Promise.all(busy), new Promise((r) => setTimeout(r, 50))]);
  }
}

/** 진단(시험 · 화면) — 경로는 파일 이름만. */
export function queuedWriteStatus() {
  return [..._slots.values()].map((s) => ({ file: path.basename(s.file), writing: !!s.writing, pending: !!s.next, failed: !!s.failed, writes: s.writes, errors: s.errors }));
}
/** 시험 전용 — 줄을 비운다(진행 중 쓰기는 세대로 무른다). */
export function _resetQueuedWriteForTest() { for (const s of _slots.values()) { cancel(s); settle(s, Infinity, Object.assign(new Error('queuedWrite: 시험 초기화로 무름'), { code: 'EQRESET' })); } _slots.clear(); _exiting = false; }
/** 시험 전용 — 스레드 풀 쓰기 자리 상태. */
export const _ioStateForTest = () => ({ busy: _ioBusy, waiting: _ioWait.length, slots: IO_SLOTS });
/** 시험 전용 — 종료 flush 가 돈 뒤의 상태로(그 뒤 저장은 동기). */
export function _markExitingForTest() { _exiting = true; }

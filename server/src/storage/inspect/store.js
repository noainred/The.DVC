/**
 * storage/inspect/store.js — 점검 실행 **이력**(v2.965) — `storage-inspect-runs.json`(상태 파일 · 백업 변경 감시 대상 아님).
 *
 *  · 장비마다 최근 RUNS_MAX 회(실행 = { at, ms, method, source, agent?, facts, why, errors }). facts · why 는 저장 · 되살릴 때 sanitizeFacts 로 다시 자른다.
 *  · 원본 출력은 저장하지 않는다(크기 · 장비 응답에 들 수 있는 이름 · 주소 — 중앙에 싣지 않는다). 실패한 단계의 사유(160자)만.
 *  · 쓰기는 2초 디바운스 + 종료 시 동기 flush · 원자적 쓰기. 손상이면 원본을 `.corrupt.*` 로 보존하고 빈 이력으로 간다(무음 금지 — 콘솔 · 상태).
 *    v3.80 3차: 디바운스 쓰기는 대기열 원자 쓰기(util/queuedWrite.js — 스레드 풀)로 — 2026-12-04 측정에서 이 파일(76KB)의 동기 원자 쓰기가 주 스레드를 699ms 멈췄다
 *    (fsync 가 그 순간의 다른 쓰기와 함께 저널 커밋을 기다렸다). 종료 flush · 시험 flush 만 동기로 쓴다.
 *  · 같은 (장비, at) 실행은 한 번만(엣지 재전송 — duplicate).
 */
import path from 'node:path';
import { config } from '../../config.js';
import { preserveCorrupt, safeLoadText } from '../../util/atomicWrite.js';
import { writeFileQueued, writeFileNowSync, flushQueuedSync } from '../../util/queuedWrite.js';
import { makeJsonFileReader } from '../../util/jsonFileRead.js';   // 107회차: 읽기 오류 ≠ 손상(공용 읽기 — 30초 간격 재읽기)
import { registerExitFlush } from '../../util/exitFlush.js';
import { registerStateFile } from '../../util/stateFiles.js';
import { numOrNull } from '../../util/numOrNull.js';
import { capStr } from '../../util/capStr.js';
import { sanitizeFacts } from './facts.js';

export const RUNS_MAX = 12;
export const DEVICES_MAX = 1000;
const FILE = () => path.join(config.configDir, 'storage-inspect-runs.json');
const capErr = (e) => capStr(String(e?.message || e || '').slice(0, 400), 160);
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v, n) => (typeof v === 'string' ? capStr(v, n) : '');  // 상주 이력 — SlicedString 이 원문을 붙잡지 않게 평탄화(util/capStr.js)

let _map = null; let _loadErr = null; let _timer = null; let _dirty = false;
const _persist = { saved: 0, error: null };

/** 실행 정제(저장 · 엣지 수신 공용) — 아는 필드만. at 은 maxTs(수신 시각) 이하로 자른다. 잘못된 실행은 null. */
export function sanitizeRun(raw, { maxTs = Date.now() + 60_000 } = {}) {
  if (!isObj(raw)) return null;
  const at = numOrNull(raw.at);
  if (at == null || at <= 0) return null;
  const { facts, why } = sanitizeFacts(raw);
  const errors = (Array.isArray(raw.errors) ? raw.errors : []).slice(0, 16)
    .map((e) => (isObj(e) ? { step: str(e.step, 24), error: str(e.error, 160), ...(e.auth === true ? { auth: true } : {}) } : null)).filter(Boolean);
  const method = ['ssh', 'api', 'demo'].includes(raw.method) ? raw.method : 'api';
  return { at: Math.min(at, maxTs), ms: Math.max(0, Math.min(3_600_000, numOrNull(raw.ms) ?? 0)), method, facts, why, errors,
    ...(raw.edgeAt != null && numOrNull(raw.edgeAt) != null ? { edgeAt: numOrNull(raw.edgeAt) } : {}),
    ...(str(raw.agent, 64) ? { agent: str(raw.agent, 64) } : {}), ...(raw.partial === true ? { partial: true } : {}) };
}

/*
 * 107회차(재현 — EISDIR): 읽기 오류(EACCES · EIO · EISDIR)는 손상이 아니다 — 예전 catch 하나는 온전한 원본을 .corrupt 로 옮기고 빈 값을 캐시해 다음 쓰기가 원본 자리를 덮었다.
 *   읽기 단계는 공용 읽기(30초 간격 재읽기): 원본을 두고 · 캐시하지 않고 · 그동안 쓰지 않는다. parse 실패(손상)는 예전과 같다.
 *   그동안 받은 실행 기록은 뺀 것(dropped)으로 답한다 — 엣지는 ack 받지 못한 실행을 다음 push 에 다시 보낸다.
 */
const _reader = makeJsonFileReader(() => FILE(), { parse: (t) => t, preserve: false, tag: 'storage-inspect' });
let _readErr = '';
function load() {
  if (_map) return _map;
  const file = FILE();
  const rr = _reader.read();
  if (rr.kind === 'read-error') {
    _readErr = String(rr.error?.code || 'read-error').slice(0, 32);
    _loadErr = `읽기 오류(${_readErr}) — 원본은 그대로 두었습니다(30초마다 다시 읽습니다)`;
    return new Map();
  }
  if (_readErr) { _readErr = ''; _loadErr = null; }
  _map = new Map();
  registerStateFile(file);
  registerExitFlush('storage-inspect-runs', () => flushSync());
  try {
    if (rr.kind !== 'ok') return _map;
    const j = JSON.parse(rr.value);
    if (!isObj(j) || !isObj(j.devices)) throw new Error('점검 이력 파일 모양이 아닙니다');
    for (const [id, arr] of Object.entries(j.devices).slice(0, DEVICES_MAX)) {
      if (!Array.isArray(arr)) continue;
      const runs = arr.slice(0, RUNS_MAX).map((r) => sanitizeRun(r, { maxTs: Number.MAX_SAFE_INTEGER })).filter(Boolean).sort((a, b) => b.at - a.at);
      if (runs.length) _map.set(capStr(String(id), 128), runs);
    }
    _loadErr = null;
  } catch (e) {
    _loadErr = safeLoadText(e);
    preserveCorrupt(file, e?.message);
    console.warn(`[storage-inspect] 점검 이력 파일을 읽지 못해 빈 이력으로 시작합니다(원본은 .corrupt 로 보존): ${_loadErr}`);
  }
  return _map;
}
// 57회차 I2: 쓰기가 실패하면 '저장할 것 있음' 을 되살린다 — 예전에는 표지를 먼저 내려 다음 기록이 없으면 종료 flush 도 건너뛰어
//   메모리에만 있던 점검 이력이 재시작 때 사라졌다(스냅샷 저장소 store.js 의 '대기분 유지' 와 같은 규칙). 재시도는 다음 기록 · 종료 flush 가 한다.
function onWriteResult(err) {
  if (!err) { _persist.saved += 1; _persist.error = null; return; }
  _dirty = true; _persist.error = capErr(err);
}
/** 동기 flush(종료 · 시험) — queued 면 대기열로(디바운스 타이머). */
function flushSync({ queued = false } = {}) {
  if (_timer) { clearTimeout(_timer); _timer = null; }
  if (!_dirty) return;
  if (!_map) { load(); if (!_map) return; }   // 107회차: 이력을 못 읽은 동안에는 쓰지 않는다(빈 이력으로 원본을 덮지 않게 — '저장할 것 있음' 은 남긴다)
  _dirty = false;
  const body = JSON.stringify({ version: 1, at: Date.now(), devices: Object.fromEntries(load()) });
  if (queued) { writeFileQueued(FILE(), body, { tag: 'storage-inspect', onResult: onWriteResult }); return; }   // 실패 경고는 대기열이 10분에 한 번
  try { writeFileNowSync(FILE(), body); onWriteResult(null); } catch (e) { onWriteResult(e); console.warn(`[storage-inspect] 점검 이력 저장 실패: ${capErr(e)}`); }
}
function save() {
  _dirty = true;
  if (_timer) return;
  _timer = setTimeout(() => { _timer = null; flushSync({ queued: true }); }, 2_000);
  _timer.unref?.();
}

/** 실행 기록 — { saved, duplicate }. 정제를 통과하지 못하면 { saved:false, dropped:true }. */
export function recordRun(deviceId, raw, { maxTs } = {}) {
  const id = capStr(String(deviceId || ''), 128);
  const run = sanitizeRun(raw, { maxTs });
  if (!id || !run) return { saved: false, dropped: true };
  const m = load();
  if (_readErr) return { saved: false, dropped: true, unreadable: true };   // 107회차: 못 읽은 이력 위에 쌓지 않는다
  const arr = m.get(id) || [];
  // 반증 F7: 시계가 빠른 엣지의 at 은 수신 시각으로 잘려 재전송마다 달라진다 — 엣지 원본 시각(edgeAt)이 있으면 그것으로 같은 실행을 알아본다.
  if (arr.some((r) => r.at === run.at || (run.edgeAt != null && r.edgeAt === run.edgeAt))) return { saved: false, duplicate: true };
  arr.unshift(run);
  arr.sort((a, b) => b.at - a.at);
  m.set(id, arr.slice(0, RUNS_MAX));
  if (m.size > DEVICES_MAX) { const oldest = [...m].sort((a, b) => a[1][0].at - b[1][0].at)[0]; if (oldest) m.delete(oldest[0]); }
  save();
  return { saved: true, run };
}
export function runsOf(deviceId, limit = RUNS_MAX) { return (load().get(String(deviceId)) || []).slice(0, limit); }
export function latestRunOf(deviceId) { return load().get(String(deviceId))?.[0] || null; }
export function latestAtOf(deviceId) { return latestRunOf(deviceId)?.at ?? null; }
/** 등록부에서 빠진 장비의 이력을 지운다(등록부를 읽었을 때만 — 호출부가 확인). */
export function pruneRuns(liveIds) {
  let removed = 0;
  for (const k of [...load().keys()]) if (!liveIds.has(k)) { load().delete(k); removed += 1; }
  if (removed) save();
  return removed;
}
export function inspectStoreStatus() {
  const m = load();   // 107회차: 읽기 오류 중에는 _map 이 없다
  let runs = 0; for (const a of m.values()) runs += a.length;
  return { devices: m.size, runs, max: RUNS_MAX, loadError: _loadErr, persist: { ..._persist } };
}
export const inspectStoreLoadError = () => { load(); return _loadErr; };
export function _resetStoreForTest({ reload = false } = {}) {
  if (_timer) { clearTimeout(_timer); _timer = null; }
  _reader.reset(); _readErr = '';
  if (reload) { flushQueuedSync(FILE()); _map = null; _loadErr = null; _dirty = false; return; }   // 재시작 흉내 — 대기열 본문은 종료 flush 가 쓴다
  _map = new Map(); _loadErr = null; _dirty = false; _persist.saved = 0; _persist.error = null;
}
export function _flushStoreForTest() { _dirty = true; flushSync(); return FILE(); }
/** 시험 전용 — 디바운스 타이머가 도는 경로(대기열)를 지금. */
export function _flushStoreQueuedForTest() { _dirty = true; flushSync({ queued: true }); return FILE(); }

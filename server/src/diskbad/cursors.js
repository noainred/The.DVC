/**
 * diskbad/cursors.js — 이 노드가 서버마다 '지난번 읽은 가장 새 로그 항목' 을 기억한다(v3.8.0).
 *
 * 읽는 노드(엣지 · 중앙 직결)가 자기 파일로 갖는다 — 6시간마다 새 로그만 읽게 하는 유일한 장치다.
 * 상태 파일이라 설정 백업 · 설정 push 대상이 아니다(`registerStateFile`). 손상되면 처음부터 다시 읽는다(전량 — 중앙이 중복을 거른다).
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { preserveCorrupt } from '../util/atomicWrite.js';
import { writeFileQueued, writeFileNowSync, flushQueuedSync } from '../util/queuedWrite.js';   // v3.79 3차: 스캔 중 쓰기는 대기열 원자 쓰기(스레드 풀) — 종료 flush 만 동기
import { registerStateFile } from '../util/stateFiles.js';
import { registerExitFlush } from '../util/exitFlush.js';

export const CURSOR_FILE = 'diskbad-cursors.json';
registerStateFile(CURSOR_FILE);
const FILE = () => path.join(config.configDir, CURSOR_FILE);
const MAX = 20_000;

let _mem = null;
function load() {
  if (_mem) return _mem;
  try { const j = JSON.parse(fs.readFileSync(FILE(), 'utf8')); _mem = j && typeof j === 'object' && !Array.isArray(j) ? j : {}; }
  catch (e) {
    // 파일이 없으면 처음 — 손상이면 보존하고(다음 저장이 덮기 전에) 처음부터 다시 읽는다(전량 — 중앙이 중복을 거른다).
    if (e?.code !== 'ENOENT') { try { preserveCorrupt(FILE(), String(e?.message || e)); } catch { /* best effort */ } }
    _mem = {};
  }
  return _mem;
}

/** @returns {{entryId:string, created:number, complete:boolean, at:number}|null} */
export function cursorOf(serverId) {
  const c = load()[String(serverId || '')];
  return c && Number.isFinite(c.created) ? c : null;
}

/**
 * 여러 서버를 한 번에 적는다(서버마다 쓰지 않는다 — 수십 대를 읽은 뒤 한 번). null 이면 그 서버의 커서를 지운다.
 * v3.79(2026-12-04 프로파일 확정): 스캔은 25대 묶음마다 이것을 불렀고 매번 **전 서버 파일**을 동기 원자 쓰기(fsync)했다 — 데모 1,200대 한 번에
 *   48번 · 멈춤 304ms 의 37%(fsync · 직렬화). `defer: true` 면 메모리만 고치고 파일은 마지막 쓰기 뒤 WRITE_GAP_MS 가 지났을 때만 쓴다 —
 *   스캔 끝(`flushCursors`) · 종료(registerExitFlush)에 나머지를 쓴다. 그 사이 강제 종료(SIGKILL · 정전)면 그 서버들은 다음에 다시 읽는다
 *   (머리말 — 중앙이 중복을 거른다). cursorOf 는 메모리를 읽으므로 즉시 반영된다.
 */
export const WRITE_GAP_MS = 15_000;
let _dirty = false; let _lastWrite = 0;
function writeNow({ sync = false } = {}) {
  _dirty = false; _lastWrite = Date.now();
  const body = JSON.stringify(load());
  if (sync) { try { writeFileNowSync(FILE(), body); } catch (e) { console.warn(`[diskbad] 커서 파일 저장 실패: ${String(e?.message || e).slice(0, 160)}`); } return; }
  // 커서는 메모리가 진실(cursorOf) · 파일은 재시작용 — 실패는 대기열이 10분에 한 번 경고하고 표지를 되살려 다음 쓰기 · 종료 flush 가 다시
  writeFileQueued(FILE(), body, { tag: 'diskbad-cursors', onResult: (e) => { if (e) _dirty = true; } });
}
export function saveCursors(map, { defer = false } = {}) {
  const m = load();
  for (const [id, c] of Object.entries(map || {})) {
    if (!id) continue;
    if (c == null) delete m[id];
    else m[id] = { entryId: String(c.entryId || '').slice(0, 64), created: c.created, complete: c.complete === true, at: Date.now() };
  }
  const keys = Object.keys(m);
  if (keys.length > MAX) for (const k of keys.sort((a, b) => (m[a].at || 0) - (m[b].at || 0)).slice(0, keys.length - MAX)) delete m[k];
  if (defer && Date.now() - _lastWrite < WRITE_GAP_MS) { _dirty = true; return; }
  writeNow();
}
/** 미룬 쓰기를 지금 한다(스캔 끝 · 종료). 미룬 것이 없으면 아무것도 하지 않는다. */
export function flushCursors() { if (_dirty) writeNow(); }
registerExitFlush('diskbad-cursors', () => { if (_dirty) writeNow({ sync: true }); });

export function _resetCursorsForTest() { flushQueuedSync(FILE()); _mem = null; _dirty = false; _lastWrite = 0; }   // 재시작 흉내 — 대기열 본문은 종료 flush 가 쓴다

/**
 * secfeed/store.js — 보안 자료 꾸러미의 **보관(디스크)과 상태 파일**(v3.79 — 점검 A3 구조 제안 반영).
 *
 * 구조 — **상태 파일 하나가 확정 지점**이다(디스크 칸과 상태 파일이 따로 진실 노릇을 하지 않게 · 점검 A3-02 ~ A3-07):
 *   디스크: <업그레이드 패키지 폴더>/secfeed/v-<판>-<sha 앞 8자>/ — 판마다 폴더 하나(본체 secfeed-<판>.json.gz + manifest). CONFIG_DIR 이 아니다(설정 백업에 싣지 않는다).
 *     새 판은 `.incoming-*` 에 쓰고 fsync 한 뒤 판 폴더 이름으로 바꾼다 — **이것만으로는 아무것도 바뀌지 않는다**(상태 파일이 가리키지 않는 폴더는 쓰이지 않는다).
 *   상태: CONFIG_DIR/secfeed-state.json — { current, previous }(판 메타 + 폴더 이름) · **보류 목록(held)** · 마지막 확인 · 자동 적용 멈춤(autoBlock).
 *     지금 판 · 앞 판 · 보류를 바꾸는 것은 **상태 파일 한 번의 원자적 쓰기**다 — 실패 결과는 '확정 전' 과 '확정 후' 둘뿐이다.
 *     확정 뒤에 상태 파일이 가리키지 않는 판 폴더를 지운다(gcSlots — 기동 때도).
 *   믿는 것은 파일의 **서명 · 해시 · 형식**이다(읽을 때마다 bundleDoc.verifyBundle). 심링크 · 일반 파일이 아닌 것은 쓰지 않는다.
 *
 * 상태 파일(설정 아님 — registerStateFile · backup RUNTIME_STATE_NAMES · 복원은 '지금 것 유지' RESTORE_KEEP_CURRENT):
 *   ⚠ 보류 목록은 '되돌린 판을 자동으로 다시 적용하지 않는다' 의 근거다(§9 S-02) — 그래서
 *     · 읽기 오류면 **쓰기 · 자동 적용을 거절**한다(원본 유지 · 30초마다 다시 읽음 — 빈 보류 목록으로 보지 않는다).
 *     · 손상이면 보존하고 새로 시작하되 **autoBlock('state-corrupt')** — 관리자가 손으로 확인하기 전까지 자동 적용하지 않는다.
 *     · **없는데** 디스크에 판 폴더나 손상 보존본이 있으면(지웠거나 · 설정 폴더를 새로 만들었거나 · 손상 보존 뒤 autoBlock 을 못 쓴 채 재시작)
 *       새 설치로 보지 않고 autoBlock('state-missing') — 기준 판은 디스크의 판 폴더에서(점검 A3-06).
 *     · 파일이 바뀌면(크기 · 시각 · inode) 다시 읽는다 — 손으로 고친 보류가 다음 쓰기에 덮이지 않게(점검 A3-09).
 *     · 보류는 판이 높은 순으로 HELD_MAX 개 — 넘치면 **낮은 판부터** 버린다(가장 높은 보류가 밀려나 기준이 내려가지 않게 · 점검 A3-08).
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { atomicWriteFileSync, corruptBackupPath } from '../util/atomicWrite.js';
import { makeJsonFileReader } from '../util/jsonFileRead.js';
import { registerStateFile } from '../util/stateFiles.js';
import { getPackageDir } from '../upgrade/packageSettings.js';
import { bodyName, manifestName, isBundleVersion, cmpVersion, LIMITS } from './bundleDoc.js';

export const STATE_NAME = registerStateFile('secfeed-state.json');
const STATE_FILE = () => path.join(config.configDir, 'secfeed-state.json');   // ⚠ 리터럴 형태 유지 — scripts/config-doc.mjs 가 이 모양으로 찾는다
export const HELD_MAX = 50;
let _dirForTest = null;
export function _setSecfeedDirForTest(d) { _dirForTest = d; }
export const secfeedDir = () => _dirForTest || path.join(getPackageDir(), 'secfeed');
/** 판 폴더 이름 — `v-<판>-<sha256 앞 8자>`. */
export const SLOT_DIR_RE = /^v-(\d{1,9}\.\d{1,9}\.\d{1,9})-([0-9a-f]{8})$/;
export const slotDirName = (version, sha256) => `v-${version}-${String(sha256).slice(0, 8)}`;

/* ───────── 상태 파일 ───────── */

const EMPTY = Object.freeze({ v: 2, current: null, previous: null, held: [], lastCheck: null, autoBlock: null });
const META_KEYS = ['version', 'sha256', 'size', 'keyId', 'createdAt', 'appliedAt', 'how', 'by', 'dir'];
const HOWS = ['fetch', 'import', 'rollback'];
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

function normMeta(m) {
  if (!m || typeof m !== 'object' || !isBundleVersion(m.version)) return null;
  const o = Object.fromEntries(META_KEYS.map((k) => [k, m[k] ?? null]));
  o.sha256 = /^[0-9a-f]{64}$/.test(String(o.sha256 || '')) ? o.sha256 : null;
  o.size = Number.isSafeInteger(o.size) && o.size > 0 ? o.size : null;
  o.keyId = typeof o.keyId === 'string' ? o.keyId.slice(0, 40) : null;
  o.createdAt = typeof o.createdAt === 'string' && o.createdAt.length <= 40 && ISO_RE.test(o.createdAt) ? o.createdAt : null;
  o.appliedAt = Number.isSafeInteger(o.appliedAt) ? o.appliedAt : null;
  o.how = HOWS.includes(o.how) ? o.how : null;
  o.by = typeof o.by === 'string' ? o.by.slice(0, 64) : null;
  // 폴더 이름은 판 · 해시에서 다시 만든다(파일에 적힌 이름으로 다른 폴더를 가리키게 하지 못한다)
  o.dir = o.sha256 ? slotDirName(o.version, o.sha256) : null;
  return o;
}
/** 보류를 판이 높은 순으로 정리(겹침 제거 · 상한 — 낮은 판부터 버린다). */
function normHeld(list) {
  const seen = new Set(); const out = [];
  for (const h of Array.isArray(list) ? list : []) {
    if (!h || !isBundleVersion(h.version) || seen.has(h.version)) continue;
    seen.add(h.version);
    out.push({ version: h.version, at: Number.isSafeInteger(h.at) ? h.at : null, by: typeof h.by === 'string' ? h.by.slice(0, 64) : null });
  }
  out.sort((a, b) => cmpVersion(b.version, a.version));
  return out.slice(0, HELD_MAX);
}
export function normState(raw) {
  const s = { ...EMPTY, held: [] };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return s;
  s.current = normMeta(raw.current);
  s.previous = normMeta(raw.previous);
  if (s.previous && s.current && s.previous.version === s.current.version) s.previous = null;   // 앞 판이 지금 판과 같은 판일 수 없다(점검 A3-04)
  s.held = normHeld(raw.held);
  if (raw.lastCheck && typeof raw.lastCheck === 'object') {
    const c = raw.lastCheck;
    s.lastCheck = {
      at: Number.isSafeInteger(c.at) ? c.at : null, trigger: ['auto', 'manual'].includes(c.trigger) ? c.trigger : null, ok: c.ok === true,
      code: typeof c.code === 'string' ? c.code.slice(0, 40) : null, reason: typeof c.reason === 'string' ? c.reason.slice(0, 300) : null,
      pointerVersion: isBundleVersion(c.pointerVersion) ? c.pointerVersion : null, applied: isBundleVersion(c.applied) ? c.applied : null,
    };
  }
  if (raw.autoBlock && typeof raw.autoBlock === 'object' && typeof raw.autoBlock.code === 'string') {
    s.autoBlock = { code: raw.autoBlock.code.slice(0, 40), at: Number.isSafeInteger(raw.autoBlock.at) ? raw.autoBlock.at : null, reason: typeof raw.autoBlock.reason === 'string' ? raw.autoBlock.reason.slice(0, 300) : null };
  }
  return s;
}

const _reader = makeJsonFileReader(() => STATE_FILE(), { tag: 'secfeed-state' });
let _state = null; let _sig = null; let _readErr = ''; let _lastGood = null;

/** 파일 서명(inode · 크기 · 수정 시각) — 바뀌면 다시 읽는다. ENOENT 만 '없음'. */
function fileSig() {
  try { const st = fs.statSync(STATE_FILE()); return `${st.ino}:${st.size}:${st.mtimeMs}`; } catch (e) { return e?.code === 'ENOENT' ? 'missing' : `err:${e?.code || '?'}`; }
}
function writeStateFile(next) {
  atomicWriteFileSync(STATE_FILE(), `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  _state = next; _sig = fileSig(); _reader.reset();
}
/** 손상 보존본(<상태 파일>.corrupt.*)이 남아 있는가. */
function hasCorruptCopies() {
  const base = path.basename(STATE_FILE());
  try { return fs.readdirSync(path.dirname(STATE_FILE())).some((n) => n.startsWith(`${base}.corrupt`)); } catch { return false; }
}
/** 상태 파일을 잃어 멈춘 코드. */
export const BLOCK_CODES = new Set(['state-missing', 'state-corrupt', 'guard-corrupt']);
const blockMissing = () => ({ code: 'state-missing', at: Date.now(), reason: '상태 파일(보류 목록 포함)이 없는데 보관 기준 · 보관한 꾸러미가 남아 있습니다 — 관리자가 지금 확인 · 파일로 가져오기 · 앞 판으로 중 하나를 하기 전까지 자동 적용을 멈춥니다(기준 판 · 가장 높은 보류 판은 보관 기준 파일로 지킵니다)' });
const blockCorrupt = () => ({ code: 'state-corrupt', at: Date.now(), reason: '상태 파일(보류 목록 포함)이 손상돼 보존하고 다시 썼습니다 — 관리자가 지금 확인 · 파일로 가져오기 · 앞 판으로 중 하나를 하기 전까지 자동 적용을 멈춥니다(기준 판 · 가장 높은 보류 판은 보관 기준 파일로 지킵니다)' });

/**
 * @returns {{ state, unreadable: boolean, readError: string }}
 * 손상 · 없음: 실행 중이면 **메모리의 마지막 정상 상태를 이어 쓴다**(보류 · 지금 판 · 앞 판을 잃지 않게 — 반증 F2) + 멈춤.
 *   새로 뜬 프로세스면 빈 상태 + (보관 기준 파일 · 판 폴더 · 손상 보존본 중 하나라도 있으면) 멈춤 — 기준 판은 보관 기준 파일(readGuard)이 지킨다.
 */
export function readState() {
  const sig = fileSig();
  if (_state && sig === _sig) return { state: _state, unreadable: false, readError: '' };
  if (sig.startsWith('err:') && !_reader.due()) return { state: _state || normState(null), unreadable: true, readError: _readErr || sig.slice(4) };
  const r = _reader.read();
  if (r.kind === 'read-error') { _readErr = String(r.error?.code || 'read-error').slice(0, 32); return { state: _state || normState(null), unreadable: true, readError: _readErr }; }
  _readErr = '';
  if (r.kind === 'ok') {
    _state = normState(r.value); _sig = sig;
    if (!_state.autoBlock) _lastGood = _state;
    return { state: _state, unreadable: false, readError: '' };
  }
  // 손상 · 없음 — 실행 중이면 마지막 정상 상태를 이어 쓰고, 새 프로세스면 흔적(보관 기준 · 판 폴더 · 손상 보존본)이 있을 때만 멈춘다
  const carry = _lastGood ? structuredClone(_lastGood) : null;
  const traces = carry || readGuard() || listSlotDirs().length || hasCorruptCopies();
  const block = r.kind === 'corrupt' ? blockCorrupt() : (traces ? blockMissing() : null);
  _state = { ...(carry || normState(null)), autoBlock: block };
  _sig = sig;
  if (block) { try { writeStateFile(_state); } catch { /* 메모리에는 멈춤이 있다 — 다음 기동도 보관 기준 · 손상 보존본으로 다시 멈춘다 */ } }
  return { state: _state, unreadable: false, readError: '' };
}

/**
 * 상태를 고친다(확정 지점). 읽기 오류면 거절(원본을 덮지 않는다). 쓰기 직전에 파일이 바뀌었으면 다시 읽은 것 위에 고친다. fn(state) → 새 state.
 * guard — 보관 기준을 **내리는** 동작이면(관리자가 명시로 한 것만):
 *   setCurrent: true      보관 기준의 지금 판을 새 상태의 지금 판으로 둔다(앞 판으로 · 낮은 판 확인 가져오기)
 *   release: [판, …]      보관 기준의 보류에서 그 판만 뺀다(보류 풀기 · 보류 판 확인 가져오기 · 보류 판으로 되돌리기)
 *   이때는 보관 기준을 **먼저** 쓴다 — 못 쓰면 동작 전체를 실패로(아무것도 바뀌지 않음 · 반증 2회차 G3) · 상태 파일 쓰기가 실패하면 보관 기준을 되돌린다.
 *   그 밖의 확정은 상태 파일을 쓴 뒤 보관 기준을 **올리기만** 한다(지금 판은 높은 쪽 · 보류는 합집합).
 */
export function updateState(fn, guard = {}) {
  const r = readState();
  if (r.unreadable) throw Object.assign(new Error(`상태 파일(${STATE_NAME})을 읽지 못해(${r.readError}) 바꾸지 않았습니다 — 원본은 그대로 있습니다`), { code: 'state-unreadable', status: 503 });
  const g = readGuard();
  if (g?.unreadable) throw Object.assign(new Error(`보관 기준 파일(${GUARD_NAME})을 읽지 못해(${g.code}) 바꾸지 않았습니다`), { code: 'guard-unreadable', status: 503 });
  const next = normState(fn(structuredClone(r.state)));
  const lowering = guard.setCurrent === true || (Array.isArray(guard.release) && guard.release.length > 0);
  if (lowering) {
    const prevText = g && !g.corrupt ? readGuardText() : null;
    writeGuard(guardTarget(g, next, guard));   // 던지면 그대로 실패 — 상태 파일은 쓰지 않았다
    try { writeStateFile(next); } catch (e) {
      try { if (prevText != null) atomicWriteFileSync(guardFile(), prevText, { mode: 0o640 }); else fs.rmSync(guardFile(), { force: true }); } catch { /* 보관 기준이 낮아진 채 남아도 상태 파일(그대로)이 기준을 지킨다 */ }
      throw e;
    }
  } else {
    writeStateFile(next);
    raiseGuard(g, next);
  }
  if (!next.autoBlock) _lastGood = next;
  return next;
}

/* ───────── 보관 기준 파일(guard.json — 반증 1 · 2회차 구조) ─────────
 * <패키지 폴더>/secfeed/guard.json = { 지금 판(판 · 해시), 보류 판 목록 } — 마지막으로 확정한 상태를 따라가되 **관리자가 명시로 내리기 전에는 내려가지 않는다**.
 *   패키지 폴더 기본값은 <CONFIG_DIR>/packages 다 — 설정 백업은 최상위 파일만 담고 복원도 최상위만 쓰므로 **설정 백업 · 복원 대상이 아니다**(설정 폴더를 통째로 잃으면 함께 잃는다).
 * 기준 판 = max(메모리 · 상태 파일 · 보관 기준) · 보류 = 상태 파일 목록 ∪ 보관 기준 목록 — 상태 파일을 잃거나 옛 판으로 복원되거나 멈춤을 손으로 풀어도 내려가지 않는다.
 * 못 읽음(읽기 오류 · 심링크 · 일반 파일 아님)은 '없음' 이 아니다 — 바꾸기 · 받기를 거절하고 덮어쓰지 않는다(G2). 손상은 보존하고 자동 적용을 멈춘다.
 * 열기는 O_NOFOLLOW · O_NONBLOCK + fstat 일반 파일 확인(FIFO 로 이벤트 루프를 막지 않게 · G5).
 */
const GUARD_NAME = 'guard.json';
const GUARD_MAX_BYTES = 16_384;
const guardFile = () => path.join(secfeedDir(), GUARD_NAME);
let _guardErr = null; let _guardWarned = false;
const sortHeld = (list) => [...new Set(list)].sort((a, b) => cmpVersion(b, a)).slice(0, HELD_MAX);
function normGuard(o) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const c = o.current && typeof o.current === 'object' && isBundleVersion(o.current.version) ? { version: o.current.version, sha256: /^[0-9a-f]{64}$/.test(String(o.current.sha256 || '')) ? o.current.sha256 : null } : null;
  const held = sortHeld(Array.isArray(o.held) ? o.held.filter((v) => isBundleVersion(v)) : []);
  return { current: c, held };
}
function readGuardText() {
  const C = fs.constants;
  let fd;
  try { fd = fs.openSync(guardFile(), C.O_RDONLY | (C.O_NONBLOCK || 0) | (C.O_NOFOLLOW || 0)); } catch (e) {
    if (e?.code === 'ENOENT') return null;
    throw Object.assign(new Error('open'), { code: e?.code === 'ELOOP' ? 'symlink' : String(e?.code || 'open').slice(0, 32) });
  }
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) throw Object.assign(new Error('not-file'), { code: 'not-file' });
    if (st.size > GUARD_MAX_BYTES) throw Object.assign(new Error('too-big'), { code: 'too-big' });
    return fs.readFileSync(fd, 'utf8');
  } finally { try { fs.closeSync(fd); } catch { /* */ } }
}
/**
 * @returns {null | { current: {version, sha256}|null, held: string[] } | { unreadable: true, code } | { corrupt: true }}
 *   null = 없음(ENOENT 만). unreadable = 읽기 오류 · 심링크 · 일반 파일 아님 · 너무 큼(덮어쓰지 않는다). corrupt = JSON 이 아니거나 모양이 틀림.
 */
let _guardReadWarned = false;
export function readGuard() {
  let text;
  try { text = readGuardText(); } catch (e) {
    if (!_guardReadWarned) { _guardReadWarned = true; console.warn(`[secfeed] 보관 기준 파일 ${guardFile()} 을 읽지 못했습니다(${e?.code || 'error'}) — 받기 · 바꾸기를 멈춥니다. 포탈 서비스 계정이 읽고 쓸 수 있는 일반 파일인지(소유자 · 권한 · 심링크 아님) 확인하세요`); }
    return { unreadable: true, code: e?.code || 'error', current: null, held: [] };
  }
  if (_guardReadWarned) { _guardReadWarned = false; console.warn('[secfeed] 보관 기준 파일을 다시 읽었습니다(읽기 오류 풀림)'); }
  if (text == null) return null;
  let o; try { o = JSON.parse(text); } catch { return { corrupt: true, current: null, held: [] }; }
  return normGuard(o) || { corrupt: true, current: null, held: [] };
}
const metaOf = (m) => (m ? { version: m.version, sha256: m.sha256 || null } : null);
const higherCur = (a, b) => (!a ? b : !b ? a : (cmpVersion(a.version, b.version) >= 0 ? a : b));
function guardTarget(g, next, { setCurrent = false, release = [] } = {}) {
  const ok = g && !g.corrupt && !g.unreadable ? g : null;
  const cur = setCurrent ? metaOf(next.current) : higherCur(ok?.current || null, metaOf(next.current));
  const held = sortHeld([...(ok?.held || []), ...next.held.map((h) => h.version)].filter((v) => !release.some((x) => cmpVersion(x, v) === 0)));
  return { current: cur, held };
}
function writeGuard(target) {
  fs.mkdirSync(secfeedDir(), { recursive: true, mode: 0o750 });
  atomicWriteFileSync(guardFile(), `${JSON.stringify({ v: 2, ...target, at: Date.now() })}\n`, { mode: 0o640 });
  _guardErr = null; _guardWarned = false;
}
/** 확정 뒤 — 올리기만(지금 판은 높은 쪽 · 보류는 합집합). 바뀔 것이 없으면 쓰지 않는다. 실패는 콘솔 한 줄 + guardError(상태 파일이 있는 동안 기준은 그대로다). */
function raiseGuard(g, next) {
  if (g?.unreadable || g?.corrupt) return;   // 못 읽은 · 손상 기준을 덮지 않는다(손상은 service guardNow 가 보존 · 멈춤 — 반증 3회차 H2)
  const target = guardTarget(g, next);
  if (!g && !target.current && !target.held.length) return;   // 새 설치 · 아무것도 확정하지 않음
  if (g && !g.corrupt && JSON.stringify({ current: g.current, held: g.held }) === JSON.stringify(target)) return;
  try { writeGuard(target); } catch (e) {
    _guardErr = String(e?.code || 'error').slice(0, 32);
    if (!_guardWarned) { _guardWarned = true; console.warn(`[secfeed] 보관 기준 파일(${GUARD_NAME})을 쓰지 못했습니다(${_guardErr}) — 상태 파일 기준으로 계속합니다`); }
  }
}
/** 상태 · 화면용 — 보관 기준과 그 쓰기 · 읽기 오류. */
export function guardInfo() {
  const g = readGuard();
  return { current: g?.current?.version || null, held: g?.held || [], present: !!g, error: g?.unreadable ? `unreadable:${g.code}` : g?.corrupt ? 'corrupt' : _guardErr };
}
const GUARD_CORRUPT_REASON = '보관 기준 파일(secfeed/guard.json)이 손상돼 자동 적용을 멈췄습니다 — 관리자가 지금 확인 · 파일로 가져오기 · 앞 판으로 중 하나를 하기 전까지 멈춥니다';
const GUARD_CORRUPT_TAIL = '보관 기준 파일(secfeed/guard.json)도 손상됐습니다';
/**
 * 손상 보관 기준 — 상태에 멈춤을 **먼저** 적고 보존본으로 옮긴다(관리자가 손으로 확정하면 상태 파일에서 다시 만든다).
 * 멈춤을 못 적었거나 옮기지 못했으면 false — 부르는 쪽(service guardNow)이 '못 읽음' 과 같이 받기 · 바꾸기를 거절한다(반증 4회차 K1:
 * 옮기기만 실패해도 '보존하고 멈췄다' 고 남긴 채 멈춤 없이 보류 판을 자동 적용했다).
 */
export function preserveCorruptGuard() {
  try {
    updateState((st) => {
      // 사유는 옮기기 결과와 무관하게 참인 말만(반증 5회차 L1 — 옮기기 전에 '보존했습니다' 라 적지 않는다 · 옮겼는지는 guard 오류 · 콘솔이 말한다).
      // 이미 다른 멈춤(상태 파일 없음 · 손상)이 있으면 그 코드 · 사유를 지우지 않고 앞에 덧붙인다(L2).
      //   모르는 코드(손 편집)는 덮는다 — 정리를 멈추는 판정(BLOCK_CODES)이 아는 코드여야 옮긴 뒤에도 판 폴더를 지우지 않는다(반증 6회차 참고).
      if (!st.autoBlock || !BLOCK_CODES.has(st.autoBlock.code)) st.autoBlock = { code: 'guard-corrupt', at: Date.now(), reason: GUARD_CORRUPT_REASON };
      else if (st.autoBlock.code !== 'guard-corrupt' && !String(st.autoBlock.reason || '').includes(GUARD_CORRUPT_TAIL)) st.autoBlock = { ...st.autoBlock, reason: st.autoBlock.reason ? `${GUARD_CORRUPT_TAIL} · ${st.autoBlock.reason}` : GUARD_CORRUPT_TAIL };   // 앞에 — 300자로 잘려도 남게
      return st;
    });
  } catch { return false; }   // 멈춤을 못 적었으면 옮기지도 않는다(옮긴 뒤 멈춤이 없으면 보류 목록을 잃은 채 받는다)
  try { fs.renameSync(guardFile(), corruptBackupPath(guardFile())); } catch { return false; }   // 같은 밀리초 보존본을 덮지 않게 공용 이름(v3.25.1)
  return true;
}

export const maxHeld = (state) => state.held.reduce((m, h) => (m == null || cmpVersion(h.version, m) > 0 ? h.version : m), null);
/** 보류 판정은 숫자로(글자 비교 아님 — 점검 A1-05). */
export const isHeld = (state, version) => state.held.some((h) => cmpVersion(h.version, version) === 0);
/** 보류에 더한다(이미 있으면 그대로 · 정렬과 상한은 normState 가). */
export function addHeld(state, version, at, by) {
  if (version && !isHeld(state, version)) state.held.push({ version, at, by });
  return state;
}

/* ───────── 디스크 판 폴더 ───────── */

function lstatKind(p) {
  try { const st = fs.lstatSync(p); return st.isSymbolicLink() ? 'symlink' : st.isDirectory() ? 'dir' : st.isFile() ? 'file' : 'other'; } catch (e) { return e?.code === 'ENOENT' ? 'missing' : 'error'; }
}

/** 디스크의 판 폴더 목록(이름 형식이 맞고 진짜 폴더인 것만). */
export function listSlotDirs() {
  let names = [];
  try { names = fs.readdirSync(secfeedDir()); } catch { return []; }
  const out = [];
  for (const n of names) {
    const m = SLOT_DIR_RE.exec(n);
    if (!m || !isBundleVersion(m[1])) continue;
    if (lstatKind(path.join(secfeedDir(), n)) !== 'dir') continue;
    out.push({ dir: n, version: m[1], sha8: m[2] });
  }
  return out;
}

/**
 * 상태 메타가 가리키는 판 폴더를 읽는다(검증은 부르는 쪽 — bundleDoc.verifyBundle).
 * @returns {{ empty: true } | { version, body: Buffer, manifestText: string } | { error: string, missing?: true }}
 */
export function readSlot(meta) {
  if (!meta) return { empty: true };
  if (!meta.dir || !SLOT_DIR_RE.test(meta.dir)) return { error: '보관 폴더 이름이 틀렸습니다' };
  const dir = path.join(secfeedDir(), meta.dir);
  const k = lstatKind(dir);
  if (k === 'missing') return { error: `보관한 꾸러미 폴더(${meta.dir})가 없습니다 — 패키지 폴더가 바뀌었거나 지워졌습니다`, missing: true };
  if (k !== 'dir') return { error: `보관 폴더가 폴더가 아닙니다(${k}) — 쓰지 않습니다` };
  const bp = path.join(dir, bodyName(meta.version)); const mp = path.join(dir, manifestName(meta.version));
  for (const p of [bp, mp]) { const kk = lstatKind(p); if (kk !== 'file') return { error: `${path.basename(p)} 가 일반 파일이 아닙니다(${kk})` }; }
  try {
    if (fs.statSync(bp).size > LIMITS.bodyGzBytes || fs.statSync(mp).size > LIMITS.manifestBytes) return { error: '보관 파일이 상한보다 큽니다' };
    return { version: meta.version, body: fs.readFileSync(bp), manifestText: fs.readFileSync(mp, 'utf8') };
  } catch (e) { return { error: `보관 파일을 읽지 못했습니다(${e?.code || '오류'})` }; }
}

function ensureBase() {
  const base = secfeedDir();
  fs.mkdirSync(base, { recursive: true, mode: 0o750 });
  const k = lstatKind(base);
  if (k !== 'dir') throw Object.assign(new Error(`꾸러미 폴더가 폴더가 아닙니다(${k})`), { code: 'store' });
  return base;
}
function rmEntry(base, name) {
  const p = path.join(base, name);
  const k = lstatKind(p);
  if (k === 'missing') return;
  if (k === 'symlink' || k === 'file' || k === 'other') { fs.unlinkSync(p); return; }   // 링크는 따라가지 않고 링크만 지운다
  fs.rmSync(p, { recursive: true, force: true });
}
function writeSynced(file, data) {
  const fd = fs.openSync(file, 'wx', 0o640);
  try { fs.writeSync(fd, data); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}
function fsyncDir(dir) {
  let fd = null;
  try { fd = fs.openSync(dir, 'r'); fs.fsyncSync(fd); } catch { /* 폴더 fsync 를 못 하는 파일 시스템 — 파일 fsync 는 했다 */ } finally { if (fd != null) try { fs.closeSync(fd); } catch { /* */ } }
}

/**
 * 검증된 판을 판 폴더에 쓴다 — **확정이 아니다**(상태 파일이 가리킬 때 쓰인다). 같은 이름 폴더가 있으면(같은 판 · 같은 해시 — 수리) 새로 쓴 것으로 바꾼다.
 * @returns {string} 폴더 이름
 */
export function writeSlotDir({ version, sha256, body, manifestText }) {
  if (!isBundleVersion(version) || !/^[0-9a-f]{64}$/.test(String(sha256 || ''))) throw new Error('꾸러미 판 · 해시 형식이 아닙니다');
  const base = ensureBase();
  const name = slotDirName(version, sha256);
  const inc = path.join(base, `.incoming-${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`);
  fs.mkdirSync(inc, { mode: 0o750 });
  try {
    writeSynced(path.join(inc, bodyName(version)), body);
    writeSynced(path.join(inc, manifestName(version)), manifestText);
    fsyncDir(inc);
    const target = path.join(base, name);
    if (lstatKind(target) !== 'missing') {
      // 같은 판 다시 받기(수리) — 옛 폴더를 옆으로 치운 뒤 바꾼다(되돌릴 수 있게 · 기동 때 .old-* 는 정리)
      const old = path.join(base, `.old-${process.pid}-${Date.now().toString(36)}`);
      fs.renameSync(target, old);
      try { fs.renameSync(inc, target); } catch (e) { try { fs.renameSync(old, target); } catch { /* */ } throw e; }
      try { fs.rmSync(old, { recursive: true, force: true }); } catch { /* 기동 때 정리 */ }
    } else fs.renameSync(inc, target);
    fsyncDir(base);
    return name;
  } catch (e) {
    try { fs.rmSync(inc, { recursive: true, force: true }); } catch { /* */ }
    throw e;
  }
}

/**
 * 상태 파일이 가리키지 않는 판 폴더 · 남은 `.incoming-*` · `.old-*` 를 지운다. 상태를 못 읽었거나 상태가 없어 멈춘 동안에는 판 폴더를 지우지 않는다
 * (그 폴더가 기준 판의 근거다). @returns {number} 지운 수
 */
export function gcSlots() {
  const rs = readState();
  let names = [];
  try { names = fs.readdirSync(secfeedDir()); } catch { return 0; }
  const gNow = readGuard();
  const keepDirs = !rs.unreadable && !BLOCK_CODES.has(rs.state.autoBlock?.code) && !gNow?.unreadable && !gNow?.corrupt;
  const g = readGuard();
  const live = new Set([rs.state.current?.dir, rs.state.previous?.dir, g?.current?.sha256 ? slotDirName(g.current.version, g.current.sha256) : null].filter(Boolean));
  let n = 0;
  for (const nm of names) {
    const tmp = nm.startsWith('.incoming-') || nm.startsWith('.old-') || nm.startsWith(`.${GUARD_NAME}.tmp`);
    const orphan = keepDirs && SLOT_DIR_RE.test(nm) && !live.has(nm);
    if (!tmp && !orphan) continue;
    try { rmEntry(secfeedDir(), nm); n++; } catch { /* 다음 정리에서 */ }
  }
  return n;
}

/** 시험 전용. */
export function _resetSecfeedStoreForTest() { _state = null; _sig = null; _readErr = ''; _lastGood = null; _guardErr = null; _guardWarned = false; _guardReadWarned = false; _reader.reset(); }

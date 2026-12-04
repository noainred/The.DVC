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
import { atomicWriteFileSync } from '../util/atomicWrite.js';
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
export const BLOCK_CODES = new Set(['state-missing', 'state-corrupt']);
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

/** 상태를 고친다(확정 지점). 읽기 오류면 거절(원본을 덮지 않는다). 쓰기 직전에 파일이 바뀌었으면 다시 읽은 것 위에 고친다. fn(state) → 새 state. */
export function updateState(fn, guardOpts = {}) {
  const r = readState();
  if (r.unreadable) throw Object.assign(new Error(`상태 파일(${STATE_NAME})을 읽지 못해(${r.readError}) 바꾸지 않았습니다 — 원본은 그대로 있습니다`), { code: 'state-unreadable', status: 503 });
  const next = normState(fn(structuredClone(r.state)));
  writeStateFile(next);
  if (!next.autoBlock) _lastGood = next;
  syncGuard(next, guardOpts);
  return next;
}

/* ───────── 보관 기준 파일(guard.json — 반증 1회차 F1 · F2 · F5 · F7 · F8 구조) ─────────
 * <패키지 폴더>/secfeed/guard.json = 마지막으로 확정한 상태의 { 지금 판(판 · 해시), 가장 높은 보류 판 }. 설정 폴더(CONFIG_DIR)와 따로 있고 설정 백업 · 복원 밖이다.
 * 기준 판 = max(메모리 · 상태 파일 · 보관 기준) — 상태 파일을 잃거나 옛 판으로 복원되거나(멈춤을 손으로 풀어도) 기준이 내려가지 않는다.
 * **확정한 뒤에 쓴다**(확정이 실패하면 바뀌지 않는다 — 거짓 멈춤 없음). 값을 **내리는** 것은 관리자가 명시로 한 동작뿐이다(lowerCurrent: 앞 판으로 · 낮은 판 확인 가져오기 /
 * lowerHeld: 보류 풀기 · 보류 판 확인 가져오기) — 그 밖의 확정은 올리기만 한다. 쓰기 실패는 콘솔 한 줄 + 상태의 guardError(더 높은 쪽으로 남거나 늦을 뿐 — 기준이 내려가지 않는다).
 */
const GUARD_NAME = 'guard.json';
const guardFile = () => path.join(secfeedDir(), GUARD_NAME);
let _guardErr = null; let _guardWarned = false;
function normGuard(o) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return { current: null, held: null, bad: true };
  const c = o.current && typeof o.current === 'object' && isBundleVersion(o.current.version) ? { version: o.current.version, sha256: /^[0-9a-f]{64}$/.test(String(o.current.sha256 || '')) ? o.current.sha256 : null } : null;
  return { current: c, held: isBundleVersion(o.held) ? o.held : null };
}
/** @returns {null | { current: {version, sha256}|null, held: string|null, bad?: true, unreadable?: true }} 없으면 null(ENOENT 만). */
export function readGuard() {
  let text;
  try { text = fs.readFileSync(guardFile(), 'utf8'); } catch (e) { return e?.code === 'ENOENT' ? null : { current: null, held: null, unreadable: true }; }
  if (text.length > 4096) return { current: null, held: null, bad: true };
  try { return normGuard(JSON.parse(text)); } catch { return { current: null, held: null, bad: true }; }
}
const maxV = (a, b) => (!a ? b : !b ? a : (cmpVersion(a, b) >= 0 ? a : b));
function syncGuard(state, { lowerCurrent = false, lowerHeld = false } = {}) {
  const g = readGuard();
  const want = {
    current: state.current ? { version: state.current.version, sha256: state.current.sha256 } : null,
    held: maxHeld(state),
  };
  if (g && !g.bad && !g.unreadable) {
    if (!lowerCurrent && g.current && (!want.current || cmpVersion(g.current.version, want.current.version) > 0)) want.current = g.current;
    if (!lowerHeld) want.held = maxV(g.held, want.held);
  }
  if (!g && !want.current && !want.held) return;   // 새 설치 · 아무것도 확정하지 않음 — 기준 파일을 만들지 않는다
  if (g && !g.bad && !g.unreadable && JSON.stringify({ current: g.current, held: g.held }) === JSON.stringify(want)) { _guardErr = null; return; }
  try {
    fs.mkdirSync(secfeedDir(), { recursive: true, mode: 0o750 });
    atomicWriteFileSync(guardFile(), `${JSON.stringify({ v: 1, ...want, at: Date.now() })}\n`, { mode: 0o640 });
    _guardErr = null; _guardWarned = false;
  } catch (e) {
    _guardErr = String(e?.code || 'error').slice(0, 32);
    if (!_guardWarned) { _guardWarned = true; console.warn(`[secfeed] 보관 기준 파일(${GUARD_NAME})을 쓰지 못했습니다(${_guardErr}) — 상태 파일 기준으로 계속합니다`); }
  }
}
/** 상태 · 화면용 — 보관 기준과 그 쓰기 오류. */
export function guardInfo() { const g = readGuard(); return { current: g?.current?.version || null, held: g?.held || null, present: !!g, error: _guardErr || (g?.unreadable ? 'unreadable' : g?.bad ? 'corrupt' : null) }; }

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
  const keepDirs = !rs.unreadable && !BLOCK_CODES.has(rs.state.autoBlock?.code);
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
export function _resetSecfeedStoreForTest() { _state = null; _sig = null; _readErr = ''; _lastGood = null; _guardErr = null; _guardWarned = false; _reader.reset(); }

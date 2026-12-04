/**
 * secfeed/store.js — 보안 자료 꾸러미의 **보관(디스크)과 상태 파일**(v3.79).
 *
 * 디스크: <업그레이드 패키지 폴더>/secfeed/{current,previous}/ — 칸마다 본체(secfeed-<판>.json.gz) + manifest 두 파일(CONFIG_DIR 이 아니다 — 설정 백업에 싣지 않는다).
 *   새 판은 `.incoming-*` 에 쓴 뒤 previous ← current ← incoming 순서로 이름을 바꾼다. 앞 판으로: current 를 지우고 previous 를 current 로.
 *   믿는 것은 파일의 **서명 · 해시 · 형식**이다(읽을 때마다 bundleDoc.verifyBundle — 상태 파일의 판 번호만 보고 쓰지 않는다). 심링크 · 일반 파일이 아닌 것은 쓰지 않는다.
 * 상태: CONFIG_DIR/secfeed-state.json — 지금 · 앞 판의 메타 · **보류 목록(held)** · 마지막 확인 · 자동 적용 멈춤(autoBlock).
 *   상태 파일이다(설정 아님 — registerStateFile · backup RUNTIME_STATE_NAMES).
 *   ⚠ 보류 목록은 '되돌린 판을 자동으로 다시 적용하지 않는다' 의 근거다(§9 S-02) — 그래서
 *     · 읽기 오류면 **쓰기 · 자동 적용을 거절**한다(원본 유지 · 30초마다 다시 읽음 — 빈 보류 목록으로 보지 않는다).
 *     · 손상이면 보존하고 새로 시작하되 **autoBlock('state-corrupt')** — 관리자가 손으로 확인 · 가져오기 · 앞 판으로 를 하기 전까지 자동 적용하지 않는다.
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { atomicWriteFileSync } from '../util/atomicWrite.js';
import { makeJsonFileReader } from '../util/jsonFileRead.js';
import { registerStateFile } from '../util/stateFiles.js';
import { getPackageDir } from '../upgrade/packageSettings.js';
import { BODY_NAME_RE, bodyName, manifestName, isBundleVersion, cmpVersion, LIMITS } from './bundleDoc.js';

export const STATE_NAME = registerStateFile('secfeed-state.json');
const STATE_FILE = () => path.join(config.configDir, 'secfeed-state.json');   // ⚠ 리터럴 형태 유지 — scripts/config-doc.mjs 가 이 모양으로 찾는다
export const HELD_MAX = 50;
let _dirForTest = null;
export function _setSecfeedDirForTest(d) { _dirForTest = d; }
export const secfeedDir = () => _dirForTest || path.join(getPackageDir(), 'secfeed');
export const SLOTS = Object.freeze(['current', 'previous']);

/* ───────── 상태 파일 ───────── */

const EMPTY = Object.freeze({ v: 1, current: null, previous: null, held: [], lastCheck: null, autoBlock: null });
const META_KEYS = ['version', 'sha256', 'size', 'keyId', 'appliedAt', 'how', 'by'];
const HOWS = ['fetch', 'import', 'rollback'];

function normMeta(m) {
  if (!m || typeof m !== 'object' || !isBundleVersion(m.version)) return null;
  const o = Object.fromEntries(META_KEYS.map((k) => [k, m[k] ?? null]));
  o.sha256 = /^[0-9a-f]{64}$/.test(String(o.sha256 || '')) ? o.sha256 : null;
  o.size = Number.isSafeInteger(o.size) && o.size > 0 ? o.size : null;
  o.keyId = typeof o.keyId === 'string' ? o.keyId.slice(0, 40) : null;
  o.appliedAt = Number.isSafeInteger(o.appliedAt) ? o.appliedAt : null;
  o.how = HOWS.includes(o.how) ? o.how : null;
  o.by = typeof o.by === 'string' ? o.by.slice(0, 64) : null;
  return o;
}
export function normState(raw) {
  const s = { ...EMPTY, held: [] };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return s;
  s.current = normMeta(raw.current);
  s.previous = normMeta(raw.previous);
  const seen = new Set();
  for (const h of Array.isArray(raw.held) ? raw.held : []) {
    if (!h || !isBundleVersion(h.version) || seen.has(h.version)) continue;
    seen.add(h.version);
    s.held.push({ version: h.version, at: Number.isSafeInteger(h.at) ? h.at : null, by: typeof h.by === 'string' ? h.by.slice(0, 64) : null });
  }
  s.held = s.held.slice(-HELD_MAX);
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
let _state = null; let _readErr = '';

/** @returns {{ state, unreadable: boolean, readError: string }} */
export function readState() {
  if (_state) return { state: _state, unreadable: false, readError: '' };
  const r = _reader.read();
  if (r.kind === 'read-error') { _readErr = String(r.error?.code || 'read-error').slice(0, 32); return { state: normState(null), unreadable: true, readError: _readErr }; }
  _readErr = '';
  if (r.kind === 'corrupt') {
    // 보류 목록을 잃었을 수 있다 — 관리자가 손으로 확인하기 전까지 자동 적용하지 않는다
    _state = { ...normState(null), autoBlock: { code: 'state-corrupt', at: Date.now(), reason: '상태 파일(보류 목록 포함)이 손상돼 보존하고 새로 시작했습니다 — 되돌렸던 판을 다시 적용하지 않도록, 관리자가 지금 확인 · 가져오기 · 앞 판으로 중 하나를 하기 전까지 자동 적용을 멈춥니다' } };
    try { atomicWriteFileSync(STATE_FILE(), `${JSON.stringify(_state, null, 2)}\n`, { mode: 0o600 }); } catch { /* 다음 쓰기에서 */ }
    return { state: _state, unreadable: false, readError: '' };
  }
  _state = r.kind === 'ok' ? normState(r.value) : normState(null);
  return { state: _state, unreadable: false, readError: '' };
}

/** 상태를 고친다(읽기 오류면 거절 — 원본을 덮지 않는다). fn(state) → 새 state. */
export function updateState(fn) {
  const r = readState();
  if (r.unreadable) throw Object.assign(new Error(`상태 파일(${STATE_NAME})을 읽지 못해(${r.readError}) 바꾸지 않았습니다 — 원본은 그대로 있습니다`), { code: 'state-unreadable', status: 503 });
  const next = normState(fn(structuredClone(r.state)));
  atomicWriteFileSync(STATE_FILE(), `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  _state = next; _reader.reset();
  return next;
}

export const maxHeld = (state) => state.held.reduce((m, h) => (m == null || cmpVersion(h.version, m) > 0 ? h.version : m), null);
export const isHeld = (state, version) => state.held.some((h) => h.version === version);

/* ───────── 디스크 칸 ───────── */

function lstatKind(p) {
  try { const st = fs.lstatSync(p); return st.isSymbolicLink() ? 'symlink' : st.isDirectory() ? 'dir' : st.isFile() ? 'file' : 'other'; } catch (e) { return e?.code === 'ENOENT' ? 'missing' : 'error'; }
}

/**
 * 칸 하나를 읽는다(검증은 부르는 쪽 — bundleDoc.verifyBundle).
 * @returns {{ empty: true } | { version, body: Buffer, manifestText: string } | { error: string }}
 */
export function readSlot(slot) {
  if (!SLOTS.includes(slot)) return { error: '모르는 칸' };
  const dir = path.join(secfeedDir(), slot);
  const k = lstatKind(dir);
  if (k === 'missing') return { empty: true };
  if (k !== 'dir') return { error: `${slot} 칸이 폴더가 아닙니다(${k}) — 쓰지 않습니다` };
  let names;
  try { names = fs.readdirSync(dir); } catch (e) { return { error: `${slot} 칸을 읽지 못했습니다(${e?.code || '오류'})` }; }
  const bodies = names.filter((n) => BODY_NAME_RE.test(n));
  if (!bodies.length) return { empty: true };
  if (bodies.length > 1) return { error: `${slot} 칸에 본체가 둘 이상 있습니다` };
  const version = BODY_NAME_RE.exec(bodies[0])[1];
  const bp = path.join(dir, bodyName(version)); const mp = path.join(dir, manifestName(version));
  for (const p of [bp, mp]) { const kk = lstatKind(p); if (kk !== 'file') return { error: `${path.basename(p)} 가 일반 파일이 아닙니다(${kk})` }; }
  try {
    if (fs.statSync(bp).size > LIMITS.bodyGzBytes || fs.statSync(mp).size > LIMITS.manifestBytes) return { error: `${slot} 칸의 파일이 상한보다 큽니다` };
    return { version, body: fs.readFileSync(bp), manifestText: fs.readFileSync(mp, 'utf8') };
  } catch (e) { return { error: `${slot} 칸 파일을 읽지 못했습니다(${e?.code || '오류'})` }; }
}

function ensureBase() {
  const base = secfeedDir();
  fs.mkdirSync(base, { recursive: true, mode: 0o750 });
  const k = lstatKind(base);
  if (k !== 'dir') throw Object.assign(new Error(`꾸러미 폴더가 폴더가 아닙니다(${k})`), { code: 'store' });
  return base;
}
function rmSlot(base, slot) {
  const p = path.join(base, slot);
  const k = lstatKind(p);
  if (k === 'missing') return;
  if (k === 'symlink' || k === 'file' || k === 'other') { fs.unlinkSync(p); return; }   // 링크는 따라가지 않고 링크만 지운다
  fs.rmSync(p, { recursive: true, force: true });
}

/** 새 판을 current 로(옛 current → previous · 옛 previous 는 지운다). 검증은 부르는 쪽이 이미 했다. */
export function installNew({ version, body, manifestText }) {
  if (!isBundleVersion(version)) throw new Error('꾸러미 판 형식이 아닙니다');
  const base = ensureBase();
  const inc = path.join(base, `.incoming-${process.pid}-${Date.now().toString(36)}`);
  fs.mkdirSync(inc, { mode: 0o750 });
  try {
    fs.writeFileSync(path.join(inc, bodyName(version)), body, { mode: 0o640, flag: 'wx' });
    fs.writeFileSync(path.join(inc, manifestName(version)), manifestText, { mode: 0o640, flag: 'wx' });
    rmSlot(base, 'previous');
    if (lstatKind(path.join(base, 'current')) === 'dir') fs.renameSync(path.join(base, 'current'), path.join(base, 'previous'));
    else rmSlot(base, 'current');
    fs.renameSync(inc, path.join(base, 'current'));
  } catch (e) {
    try { fs.rmSync(inc, { recursive: true, force: true }); } catch { /* */ }
    throw e;
  }
}

/** 앞 판으로 — current 를 지우고 previous 를 current 로. */
export function swapToPrevious() {
  const base = ensureBase();
  if (lstatKind(path.join(base, 'previous')) !== 'dir') throw Object.assign(new Error('앞 판이 없습니다'), { code: 'no-previous' });
  rmSlot(base, 'current');
  fs.renameSync(path.join(base, 'previous'), path.join(base, 'current'));
}

/** 남은 .incoming-* 정리(기동 때 — 지난 실행이 쓰다 멈춘 것). */
export function cleanIncoming() {
  let names = [];
  try { names = fs.readdirSync(secfeedDir()); } catch { return 0; }
  let n = 0;
  for (const nm of names) if (nm.startsWith('.incoming-')) { try { rmSlot(secfeedDir(), nm); n++; } catch { /* */ } }
  return n;
}

/** 시험 전용. */
export function _resetSecfeedStoreForTest() { _state = null; _readErr = ''; _reader.reset(); }

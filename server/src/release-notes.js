/**
 * Release notes: a built-in changelog (server/src/release-notes.json, shipped
 * with each build) merged with admin-recorded entries (CONFIG_DIR/release-notes.json),
 * so operators can log their own changes that survive upgrades.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { atomicWriteFileSync } from './util/atomicWrite.js';
import { readJsonFile } from './util/jsonFileRead.js';
import { todayStamp } from './util/dayKey.js';

const BUILTIN = path.join(path.dirname(fileURLToPath(import.meta.url)), 'release-notes.json');
const USER_FILE = path.join(config.configDir, 'release-notes.json');

/*
 * 화면 반증 11d R2(재현 — 데이터 유실): 예전 readJson 은 catch 하나로 **읽기 오류**(EACCES · EIO — 파일은 온전)도 손상으로 보고 사용자 노트 원본을
 *   `.corrupt.*` 로 옮겼다 — 다음 관리자 저장이 빈 목록 위에 한 건만 든 파일을 써서 그동안의 노트가 보존본에만 남았다(권한을 고쳐도 돌아오지 않는다).
 *   `fs.existsSync` 로 있고 없음을 가른 것도 stat 실패를 '없음' 으로 읽었다(134회차). 이제 공용 읽기 판정(util/jsonFileRead.js readJsonFile) 하나:
 *   손상만 보존본으로 옮기고(v2.479 B-18 그대로 — 사용자 파일만) · 읽기 오류는 원본을 두고 `readError` 를 싣는다 — 저장 · 삭제는 거절(409), 목록은 그 판을 캐시하지 않는다.
 */
const errCode = (e) => String((e && typeof e === 'object' ? e.code : '') || 'read-error').slice(0, 32);
/** @returns {{ notes: any[], readError?: string }} */
function readNotes(file, { preserve }) {
  const r = readJsonFile(file, { parse: (t) => JSON.parse(t), preserve });
  if (r.kind === 'ok') { const n = r.value?.notes; return { notes: Array.isArray(n) ? n : [] }; }
  if (r.kind === 'read-error') return { notes: [], readError: errCode(r.error) };
  return { notes: [] };   // missing · corrupt(사용자 파일은 보존본으로 옮겼다 — 다음 저장이 새 파일을 만든다)
}
let _userWarned = '';
function userNotes() {
  const r = readNotes(USER_FILE, { preserve: true });
  if (r.readError && _userWarned !== r.readError) console.warn(`[release-notes] 사용자 노트 파일(release-notes.json)을 읽지 못했습니다(${r.readError}) — 손상이 아니라 원본은 그대로 두고, 그동안 목록에서 빼고 저장 · 삭제를 거절합니다`);
  _userWarned = r.readError || '';
  return r;
}
const userReadRefusal = (code) => ({ ok: false, status: 409, error: 'readError',
  reason: `사용자 노트 파일(release-notes.json)을 읽지 못해(${code}) 저장하지 않았습니다 — 손상이 아니라 원본은 그대로입니다. 파일 권한 · 소유자 · 디스크를 확인한 뒤 다시 하십시오(지금 저장하면 그동안의 노트가 사라집니다).` });

// Compare semver-ish "a.b.c" descending.
function cmpVersionDesc(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) { if ((pb[i] || 0) !== (pa[i] || 0)) return (pb[i] || 0) - (pa[i] || 0); }
  return 0;
}

/**
 * Merged, de-duplicated (user entry wins per version), newest first.
 * v2.593(감사 PERF-2): 내장 파일이 1.9MB 라 호출마다 동기 읽기·파싱에 29~48ms 였다. 두 파일의 mtime·크기가 그대로면
 * 직전 결과를 돌려준다(파일이 바뀌면 — 업그레이드·관리자 노트 저장 — 다음 호출에서 다시 읽는다).
 */
let _notesCache = null; // { key, list }
let _builtin = null;    // { key, notes } — 내장본(1.9MB 파싱)은 따로 둔다: 사용자 파일이 읽기 오류인 동안 목록을 캐시하지 않아도 내장본을 다시 파싱하지 않게
// 반증 11f N3(재현): 열쇠가 mtime · 크기뿐이라 캐시가 적중한 뒤 권한만 바뀐 읽기 오류(chmod — mtime · 크기 그대로)에 목록은 unread 없이 옛 판을,
//   저장은 409 를 냈다. 권한 · 소유자 변경은 ctime 을 바꾸므로 열쇠에 넣는다(같은 stat 의 EIO 는 못 본다 — 목록 내용은 틀리지 않는다).
const statKey = (f) => { try { const st = fs.statSync(f); return `${st.mtimeMs}:${st.ctimeMs}:${st.size}`; } catch { return '-'; } };
export function listNotes() { return listNotesWithStatus().notes; }
/**
 * 목록 + 못 읽은 파일 표지(반증 11e N4 — 읽기 오류 동안 사용자 노트가 빠진 목록이 '기록 없음' 과 구별되지 않았다).
 * @returns {{ notes: any[], unread: null | { user?: string, builtin?: string } }} unread 의 값은 오류 코드(EACCES 등)
 */
export function listNotesWithStatus() {
  const key = `${statKey(BUILTIN)}|${statKey(USER_FILE)}`;
  if (_notesCache && _notesCache.key === key) return { notes: _notesCache.list.slice(), unread: null };
  const { list, unread } = buildNotes();
  // 11d R2: 읽기 오류 판은 캐시하지 않는다 — 권한을 고친 회복은 파일 stat 이 그대로라 열쇠가 같다(11c 의 stat 토큰 함정과 같은 뜻)
  if (!unread) _notesCache = { key, list };
  return { notes: list.slice(), unread };
}
/** 시험 전용 — 내장본 캐시를 비운다(다음 목록이 디스크를 본다). */
export function _resetBuiltinNotesForTest() { _builtin = null; _notesCache = null; }
function builtinNotes() {
  const key = statKey(BUILTIN);
  if (_builtin && _builtin.key === key) return _builtin;
  const r = readNotes(BUILTIN, { preserve: false });   // 내장본은 빌드가 싣는 파일 — 옮기지 않는다(예전과 같다)
  const out = { key, notes: r.notes, readError: r.readError };
  if (!r.readError) _builtin = out;
  return out;
}
function buildNotes() {
  const byVersion = new Map();
  const b = builtinNotes(); const u = userNotes();
  for (const n of b.notes) byVersion.set(n.version, { ...n, source: 'builtin' });
  for (const n of u.notes) byVersion.set(n.version, { ...n, source: 'user' });
  const unread = b.readError || u.readError ? { ...(u.readError ? { user: u.readError } : {}), ...(b.readError ? { builtin: b.readError } : {}) } : null;
  return { list: [...byVersion.values()].sort((a, b2) => cmpVersionDesc(a.version, b2.version)), unread };
}

/** Add or update a user-recorded note (admin). */
export function saveNote({ version, date, title, notes } = {}) {
  version = String(version || '').trim();
  if (!/^\d+\.\d+\.\d+/.test(version)) return { ok: false, reason: '버전 형식이 올바르지 않습니다. (예: 1.17.1)' };
  const cur = userNotes();
  if (cur.readError) return userReadRefusal(cur.readError);   // 11d R2: 읽지 못한 원본 위에 한 건만 든 파일을 쓰지 않는다
  const list = cur.notes.filter((n) => n.version !== version);
  list.push({
    version,
    date: date || todayStamp(),
    title: title || '',
    notes: Array.isArray(notes) ? notes.filter(Boolean) : String(notes || '').split('\n').map((s) => s.trim()).filter(Boolean),
  });
  fs.mkdirSync(path.dirname(USER_FILE), { recursive: true });
  atomicWriteFileSync(USER_FILE, JSON.stringify({ notes: list }, null, 2), { mode: 0o600 });
  _notesCache = null; // 같은 ms·같은 크기 저장도 놓치지 않게
  return { ok: true };
}

/** Delete a user-recorded note (built-in notes can't be deleted). */
export function deleteNote(version) {
  const cur = userNotes();
  if (cur.readError) return userReadRefusal(cur.readError);   // 11d R2
  const list = cur.notes;
  const next = list.filter((n) => n.version !== version);
  if (next.length === list.length) return { ok: false, reason: '사용자 기록 노트가 아니거나 없습니다.' };
  atomicWriteFileSync(USER_FILE, JSON.stringify({ notes: next }, null, 2), { mode: 0o600 });
  _notesCache = null;
  return { ok: true };
}

/**
 * v2.999(사용자 요청 2026-11-13 · 설계 docs/design/upgrade-reload): '이 창의 판(from)보다 새 판' 의 노트 — 업그레이드 뒤 열어 둔 창이
 * '프로그램이 업그레이드되었으니 새로고침 하세요' 상자에 '이번 업그레이드에서 바뀐 것' 을 보인다(웹 upgradeNotice.js · UpgradeNotice.jsx).
 * 전체 노트(1,200판 · 1.9MB)를 내려보내지 않으려고 따로 둔다.
 *  · from < version ≤ to(지금 돌고 있는 판) 만 · 최신 먼저 · 판 수 · 줄 수 · 줄 길이 상한(관리자 기록 노트도 오므로). 넘친 판 수는 truncated.
 *  · 버전 형식이 아닌 항목은 건너뛴다(관리자 기록은 '1.2.3-xyz' 처럼 들어올 수 있다 — saveNote 정규식이 접두만 본다).
 *  · ⚠ 옛 판 창이 새 서버에 부르는 계약이다 — 경로(/api/release-notes/since) · 응답 모양({ current, from, notes[{version,date,title,notes}], truncated })을 바꾸지 않는다.
 */
export const SINCE_LIMITS = Object.freeze({ maxVersions: 20, maxLinesPerVersion: 30, maxLineLen: 600, maxTitleLen: 200 });
const SINCE_VER_RE = /^(\d{1,4})\.(\d{1,5})\.(\d{1,6})$/;
export function parseSinceVersion(v) {
  if (typeof v !== 'string' || v.length > 32) return null;
  const s = v.trim();
  return SINCE_VER_RE.test(s) ? s : null;
}
function cmpVer(a, b) {
  const pa = a.split('.').map(Number); const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
}
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
export function notesSince(list, from, to, limits = SINCE_LIMITS) {
  const f = parseSinceVersion(from); const t = parseSinceVersion(to);
  if (!f || !t) return { notes: [], truncated: 0 };
  const hits = [];
  for (const n of Array.isArray(list) ? list : []) {
    const v = parseSinceVersion(typeof n?.version === 'string' ? n.version : '');
    if (!v || cmpVer(v, f) <= 0 || cmpVer(v, t) > 0) continue;
    hits.push({ n, v });
  }
  hits.sort((a, b) => cmpVer(b.v, a.v));
  const keep = hits.slice(0, limits.maxVersions);
  const notes = keep.map(({ n, v }) => ({
    version: v,
    date: typeof n.date === 'string' ? n.date.slice(0, 32) : '',
    title: clip(typeof n.title === 'string' ? n.title.trim() : '', limits.maxTitleLen),
    notes: (Array.isArray(n.notes) ? n.notes : [])
      .filter((x) => typeof x === 'string' && x.trim())
      .slice(0, limits.maxLinesPerVersion)
      .map((x) => clip(x.trim(), limits.maxLineLen)),
  }));
  return { notes, truncated: hits.length - keep.length };
}

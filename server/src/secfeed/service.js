/**
 * secfeed/service.js — 포탈(중앙)의 보안 자료 꾸러미 **받기 · 가져오기 · 앞 판으로 · 보류 · 상태**(v3.79 · 설계 docs/design/secfeed-bundle/README.md §4-4).
 *
 * 규칙(되돌리지 말 것 — 회귀 server/test/secfeed{Service,Routes}379.test.js):
 *  - **서명이 맞고 해시가 같고 형식이 맞을 때만** 쓴다(bundleDoc.verifyBundle 하나 · 경고 폴백 없음). 파일로 가져오기도 같은 검증.
 *    신뢰 키는 전용 목록(trust.js — 포탈 릴리스 키와 겹치면 받지 않는다). 키가 없으면 **네트워크로 나가지 않는다**.
 *  - 중앙은 **릴리스 한 곳**(포인터 → manifest → 본체)에서만 받는다 — 출처 사이트로 나가지 않는다. 응답은 읽는 중에 자른다(포인터 8KiB · manifest 64KiB · 본체 = 포인터의 크기).
 *  - **낮은 판은 자동으로 받지 않는다**(옛 정상 판 되돌리기 방어 · §3-3). 기준 판 = max(메모리의 검증된 판 · 상태 파일의 지금 판 · 상태를 잃었을 때 디스크 판 폴더) — 점검 A3-03.
 *    같은 판인데 내용이 다르면 거부. 같은 판 · 같은 해시인데 메모리에 없으면(폴더를 잃음) 다시 받아 고친다(앞 판은 그대로 — 점검 A3-05).
 *  - **미래 판 · 미래 시각은 받지 않는다**(판 날짜 · 만든 시각 · 서명 시각이 지금 + 하루보다 뒤 — 먼 미래 판 하나로 전 포탈이 굳는 길 · 점검 A1-01).
 *    **서명 시각(createdAt — 서명 잡이 정한 값)이 STALE_DAYS 보다 오래된 꾸러미는 자동으로 받지 않는다**(옛 정상 판 재생 · 멈춤 방어 — 가져오기 + 확인으로만 · 점검 A1-06).
 *  - **되돌린 판은 보류**(held) — 자동 확인은 보류한 판 중 가장 높은 판보다 높은 판만 적용한다(§9 S-02). 보류한 판 · 낮은 판 · 오래된 판을 쓰려면 가져오기 + 확인(confirm).
 *    낮은 판을 확인하고 가져오면 그때까지 쓰던 판을 보류에 넣는다. 앞 판이 보류한 판이거나 지금 판보다 높으면 '앞 판으로' 도 확인이 필요하다(점검 A3-10).
 *  - 바꾸기는 **상태 파일 한 번의 쓰기로 확정**한다(store.js — 판 폴더를 먼저 쓰고, 상태 파일이 가리킬 때 쓰인다 · 점검 A3-02 · A3-04 · A3-07).
 *    상태 파일을 못 읽으면 바꾸지 않고(503) · 손상 · 없음이면 자동 적용을 멈춘다(store.js).
 *  - 받기 · 가져오기 · 앞 판으로 · 보류 풀기는 **동시에 하나**(busy) — 겹치면 409.
 *  - 오류 응답 · 기록에는 고정 문구 + 코드만(fs 경로 · 받는 주소 원문을 싣지 않는다 — 점검 A4-02 · A4-03).
 *  - 본체 해석은 비동기 압축 해제 + 줄 사이 시간 기준 양보(createYielder) — 이벤트 루프를 막지 않는다.
 *  - 엣지는 받지 않는다(중앙만 — §4-4 · 판정은 bareos · edgelog 와 같은 `centralUrl` 하나 · 매 주기 다시 본다 — 점검 A3-12). 자동 조치 없음(읽기 전용 자료 — 사람이 판단한다).
 */
import { config } from '../config.js';
import { resilientFetch } from '../util/resilientFetch.js';
import { upgradeAgent } from '../upgrade/upgradeAgent.js';
import { createYielder } from '../util/timeSlice.js';
import { startAdaptiveTimer } from '../util/adaptiveTimer.js';
import {
  pointerName, pointerIssue, manifestName, verifyManifestFor, verifyBundle, cmpVersion, futureIssue, LIMITS, ITEM_KINDS, FORMAT_V, FUTURE_SLACK_MS,
} from './bundleDoc.js';
import { loadSecfeedTrust, trustSummary, configureSecfeedTrust } from './trust.js';
import { hostKeysFile } from '../upgrade/signature.js';
import { getSecfeedSettings, secfeedSourceInfo, onSecfeedSettingsChange, secfeedSettingsNote } from './settings.js';
import { readState, updateState, readSlot, writeSlotDir, gcSlots, isHeld, addHeld, readGuard, guardInfo, preserveCorruptGuard, slotDirName, secfeedDir, HELD_MAX } from './store.js';
import fs from 'node:fs';
import path from 'node:path';
import { syncOssecLifecycle, ossecSyncStatus } from './ossecSync.js';

// 호스트 업그레이드 키 파일과의 겹침 · 회수도 본다(점검 A1-03 — trust.js 머리말)
configureSecfeedTrust({ hostReleaseFile: () => hostKeysFile() });

/** 서명한 지 이만큼 지나면 '자료가 오래됨'(화면 · 상태) — 자동 적용도 이보다 새 꾸러미만. */
export const STALE_DAYS = 14;
const DAY = 86_400_000;
/** 엣지 판정 — bareos/service.js · edgelog/collect.js 와 같은 기준(중앙 주소가 있으면 엣지 — 토큰은 실행 중에 적용될 수 있다). */
export const isEdgeNode = () => !!config.agent?.centralUrl;

const EMPTY_MEM = Object.freeze({ doc: null, version: null, keyId: null, sha256: null, size: null, createdAt: null, stats: null, loadedAt: null, loadError: null, known: false });
const mem = { ...EMPTY_MEM };
let busy = null;
let memGen = 0;       // 메모리 판의 세대 — 늦게 끝난 기동 읽기가 그 사이 적용한 새 판을 옛 판으로 덮지 않게
let _loaded = null;   // 기동 때 보관한 판 읽기 — 끝나기 전에 받기 · 가져오기가 '지금 판 없음' 으로 보고 낮은 판을 받지 않게 기다린다
let _fetch = null;
let _now = () => Date.now();
/** 시험 주입. */
export function _setSecfeedServiceForTest({ fetch = null, now = null } = {}) { _fetch = fetch; _now = now || (() => Date.now()); }
let _unmovedWarned = false;   // 손상 보관 기준을 옮기지 못함 — 콘솔 한 번(guardNow)
export function _resetSecfeedServiceForTest() { Object.assign(mem, EMPTY_MEM); busy = null; _loaded = null; _unmovedWarned = false; }
const waitLoaded = async () => { if (_loaded) { try { await _loaded; } catch { /* 읽기 실패는 mem.loadError 에 */ } } };
/** 시험 전용 — 기동 읽기(startSecfeed)가 끝나기를 기다린다. */
export const _awaitLoadedForTest = () => waitLoaded();
const doFetch = (url, opts) => (_fetch ? _fetch(url, opts) : resilientFetch(url, { dispatcher: upgradeAgent, ...opts }));

const err = (status, code, reason, extra = {}) => ({ ok: false, status, code, reason, ...extra });
/** 예외의 코드만(글자 · 숫자 · - _ 32자) — 메시지 원문(경로 · 주소)은 싣지 않는다. */
const codeOf = (e) => { const c = typeof e?.code === 'string' ? e.code : (typeof e?.name === 'string' ? e.name : ''); return /^[A-Za-z0-9_-]{1,32}$/.test(c) ? c : 'error'; };
/** 바꾸기 중 예외 → 고정 문구(점검 A4-03). 원문은 콘솔에 코드만. */
function storeError(what, e) {
  if (e?.code === 'state-unreadable') return err(503, 'state-unreadable', `상태 파일을 읽지 못해 바꾸지 않았습니다(${what}) — 원본은 그대로 있습니다`);
  if (e?.code === 'guard-unreadable') return err(503, 'guard-unreadable', `보관 기준 파일을 읽지 못해 바꾸지 않았습니다(${what}) — 원본은 그대로 있습니다`);
  const c = codeOf(e);
  console.warn(`[secfeed] ${what} 중 보관 · 기록 실패(${c})`);
  return err(500, 'store', `꾸러미를 보관 · 기록하지 못해 바꾸지 않았습니다(${what} · ${c}) — 지금 판은 그대로입니다`);
}

async function readCapped(res, max) {
  const chunks = []; let n = 0;
  for await (const c of res.body) {
    n += c.length;
    if (n > max) throw Object.assign(new Error('응답이 상한보다 큽니다'), { code: 'too-big' });
    chunks.push(Buffer.from(c));
  }
  return Buffer.concat(chunks);
}

/** 꾸러미 신뢰 판정 — 쓸 수 없으면 사유 본문. */
function trustOrError() {
  const t = loadSecfeedTrust();
  if (t.fatal) return { error: err(503, 'trust-error', `꾸러미 신뢰 키 목록에 문제가 있어 받지 않습니다 — ${(t.errors || [])[0] || '모름'}`) };
  if (!t.activeCount) return { error: err(409, 'no-trust', '꾸러미 신뢰 키가 아직 없습니다 — 전용 키의 공개키가 포탈 릴리스에 실려야 꾸러미를 받습니다(설계 문서 \'키 준비\')') };
  return { trust: t };
}

function setMem(v) {
  memGen++;
  Object.assign(mem, { doc: v.doc, version: v.version, keyId: v.keyId, sha256: v.sha256, size: v.size, createdAt: v.createdAt, stats: v.stats, loadedAt: _now(), loadError: null, known: true });
  syncOssecLifecycle(mem.doc).catch(() => {});
}
/** known=false 면 '모름'(상태 파일을 못 읽음) — 보안 서비스의 표를 지우지 않는다(다음 주기에 다시 읽는다). */
function clearMem(loadError, { known = true } = {}) {
  memGen++;
  Object.assign(mem, { ...EMPTY_MEM, loadedAt: _now(), loadError, known });
  if (known) syncOssecLifecycle(null).catch(() => {});
}

/** 상태 파일이 가리키는 지금 판을 읽고 검증해 메모리에 올린다(기동 · 다시 읽기). 신뢰가 바뀌었으면(회수) 여기서 걸러진다. */
export async function loadCurrent() {
  const gen = memGen;
  const rs = readState();
  if (rs.unreadable) { clearMem(`상태 파일을 읽지 못해(${rs.readError}) 보관한 꾸러미를 아직 올리지 않았습니다`, { known: false }); return { ok: false, reason: 'state-unreadable' }; }
  // 보관 기준이 상태 파일보다 높은 판을 가리키고 그 폴더가 있으면 그 판을 올린다(상태 파일을 잃었거나 옛 판으로 복원된 뒤 — 마지막으로 확정한 판 · 반증 2회차 G8).
  //   상태 파일의 지금 판은 관리자가 손으로 확정할 때(commitMemAsCurrent) 맞춰진다.
  let meta = rs.state.current;
  const g = readGuard();
  // 보류한 판(상태 파일 목록 ∪ 보관 기준 목록)은 올리지 않는다 — 손으로 고친 상태 파일이 보류 판을 지금 판으로 굳히지 않게(반증 4회차 K2)
  if (g?.current?.sha256 && (!meta || cmpVersion(g.current.version, meta.version) > 0) && !heldBy(rs, g.current.version, g)) {
    const gm = { version: g.current.version, sha256: g.current.sha256, dir: slotDirName(g.current.version, g.current.sha256) };
    if (!readSlot(gm).error) meta = gm;
  }
  if (!meta) { clearMem(null); return { ok: true, empty: true }; }
  const s = readSlot(meta);
  if (s.error) { clearMem(s.error); return { ok: false, reason: s.error }; }
  const t = trustOrError();
  if (t.error) { clearMem(t.error.reason); return { ok: false, reason: t.error.reason }; }
  const v = await verifyBundle({ manifestText: s.manifestText, body: s.body, expectVersion: meta.version }, t.trust, { yielder: createYielder(15) });
  if (gen !== memGen) return { ok: false, reason: 'superseded' };   // 검증하는 사이 다른 동작이 메모리 판을 바꿨다 — 그것이 더 새롭다
  if (!v.ok) { clearMem(`보관한 꾸러미(${meta.version})가 검증되지 않습니다(${v.code}) — ${v.reason}`); return { ok: false, reason: v.reason }; }
  if (meta.sha256 && v.sha256 !== meta.sha256) { clearMem(`보관한 꾸러미(${meta.version})가 상태 파일의 해시와 다릅니다 — 쓰지 않습니다`); return { ok: false, reason: 'sha' }; }
  setMem(v);
  // 보관 기준의 판을 올렸으면 상태 파일의 지금 판도 그 판으로 맞춘다 — 화면 · '앞 판으로' 가 보는 지금 판이 갈라지지 않게(반증 3회차 H1)
  if (meta !== rs.state.current) {
    try {
      updateState((st) => {
        if (!st.current || cmpVersion(v.version, st.current.version) > 0) {
          // 앞 판 = 폴더가 실제로 남아 있는 옛 지금 판 · 옛 앞 판 가운데 더 낮은 판(정리된 폴더를 가리키면 '앞 판으로' 를 쓸 수 없다)
          const avail = (m) => (m && cmpVersion(m.version, v.version) < 0 && !readSlot(m).error ? m : null);
          st.previous = avail(st.current) || avail(st.previous) || null;
          st.current = { version: v.version, sha256: v.sha256, size: v.size, keyId: v.keyId, createdAt: v.createdAt, appliedAt: _now(), how: null, by: 'guard' };
        }
        return st;
      });
    } catch { /* 못 맞춰도 '앞 판으로' 는 메모리 · 보관 기준까지 보고 지금 판을 정한다 */ }
  }
  return { ok: true, version: v.version };
}
/**
 * 실행 중 신뢰 다시 보기(반증 F4) — 지금 메모리 판을 서명한 키를 더 이상 믿지 않으면(회수 · 목록 오류 · 키 없음) 메모리 판과 보안 서비스의 수명 표를 내린다.
 * 기동 때만 보던 것을 주기마다 본다(신뢰는 60초 기억 — 회수가 1분 안에 들어온다).
 */
export function revalidateMem() {
  if (!mem.doc || !mem.keyId) return false;
  let t;
  try { t = loadSecfeedTrust(); } catch { return false; }
  // 목록 오류(fatal — 편집 중 · 일시 오류일 수 있다)로는 내리지 않는다 — 상태가 경고하고, 회수 · 목록에서 빠진 키일 때만 내린다(반증 2회차 G4)
  if (t?.fatal) return false;
  const k = t?.byId?.get(mem.keyId);
  if (k && !k.revoked && k.publicKey) return false;
  const why = k?.revoked ? '지금 판을 서명한 키가 회수돼' : '지금 판을 서명한 키를 더 이상 믿지 않아';
  console.warn(`[secfeed] ${why} 지금 판(${mem.version})을 내렸습니다 — OS 보안 점검은 내장 수명 표로 돌아갑니다`);
  clearMem(`${why} 지금 판(${mem.version})을 쓰지 않습니다 — 새 키로 서명한 판을 받거나 가져오세요`);
  return true;
}
/** 기동 읽기를 아직 안 했거나 상태 파일을 못 읽어 미뤘으면 다시 한다. */
async function ensureLoaded() {
  if (!_loaded || !mem.known) _loaded = loadCurrent().catch((e) => { clearMem(`보관한 꾸러미를 읽지 못했습니다(${codeOf(e)})`, { known: false }); });
  await waitLoaded();
}

/**
 * 기준 판 — max(메모리의 검증된 판 · 상태 파일의 지금 판 · 상태를 잃었을 때 디스크 판 폴더). 같은 판이면 메모리(검증됨)를 고른다.
 * @returns {{ version: string|null, sha256: string|null, loaded: boolean }}
 */
/**
 * 보관 기준 읽기(받기 · 바꾸기 전에) — 손상이면 보존하고 멈춤을 적은 뒤 '없음' 으로, 못 읽음이면 { unreadable } 그대로(부르는 쪽이 거절 — 반증 2회차 G2).
 * @returns {null | { current, held: string[] } | { unreadable: true, code }}
 */
function guardNow() {
  const g = readGuard();
  if (!g?.corrupt) return g;
  if (preserveCorruptGuard()) { _unmovedWarned = false; console.warn('[secfeed] 보관 기준 파일이 손상돼 보존하고 자동 적용을 멈췄습니다'); return readGuard(); }
  // 멈춤을 못 적었거나 옮기지 못했다 — '못 읽음' 과 같이 다뤄 받기 · 바꾸기를 거절한다(반증 4회차 K1 · 콘솔은 실제 결과대로 한 번)
  if (!_unmovedWarned) { _unmovedWarned = true; console.warn('[secfeed] 보관 기준 파일이 손상됐는데 보존본으로 옮기지(또는 멈춤을 적지) 못했습니다 — 받기 · 바꾸기를 멈춥니다. secfeed/guard.json 과 그 폴더의 권한을 확인하세요'); }
  return { unreadable: true, code: 'corrupt-unmoved', current: null, held: [] };
}
const guardRefusal = (g, what) => (g?.unreadable ? err(503, 'guard-unreadable', `보관 기준 파일(업그레이드 패키지 폴더의 secfeed/guard.json)을 읽지 못해(${g.code}) ${what}하지 않습니다 — 기준 판 · 보류를 확인할 수 없습니다. 그 파일이 포탈 서비스 계정이 읽고 쓸 수 있는 일반 파일인지(소유자 · 권한 · 심링크 아님) 확인하세요`) : null);
/**
 * 기준 판 — max(메모리의 검증된 판 · 상태 파일의 지금 판 · 보관 기준). 같은 판이면 메모리(검증됨)를 고른다.
 * 보류 = 상태 파일 목록 ∪ 보관 기준 목록(목록을 잃거나 옛 판으로 복원돼도 남는다) — heldList · heldFloor(가장 높은 보류 판).
 * @returns {{ version, sha256, loaded, heldList: string[], heldFloor: string|null }}
 */
function floorOf(rs, g = readGuard()) {
  const cands = [];
  if (mem.version) cands.push({ version: mem.version, sha256: mem.sha256, loaded: true });
  if (rs.state.current?.version) cands.push({ version: rs.state.current.version, sha256: rs.state.current.sha256, loaded: false });
  if (g?.current?.version) cands.push({ version: g.current.version, sha256: g.current.sha256 || null, loaded: false });
  const f = cands.reduce((m, c) => (!m || cmpVersion(c.version, m.version) > 0 ? c : m), null) || { version: null, sha256: null, loaded: false };
  const list = [...rs.state.held.map((h) => h.version), ...(g?.held || [])];
  f.heldList = list;
  f.heldFloor = list.reduce((m, v) => (m == null || cmpVersion(v, m) > 0 ? v : m), null);
  return f;
}
/** 보류한 판인가 — 상태 파일 목록 ∪ 보관 기준 목록(숫자 비교). */
const heldBy = (rs, version, g = readGuard()) => isHeld(rs.state, version) || (g?.held || []).some((v) => cmpVersion(v, version) === 0);
/** 메모리 판의 상태 메타(지금 판 확정용). */
const memMeta = (how, by) => ({ version: mem.version, sha256: mem.sha256, size: mem.size, keyId: mem.keyId, createdAt: mem.createdAt, appliedAt: _now(), how, by });
/** 서명 시각 기준 나이(ms 단위로 비교 — 점검 A3-13). 미래면 clockSkew. */
function ageOf(createdAt, now = _now()) {
  const c = typeof createdAt === 'string' ? Date.parse(createdAt) : NaN;
  if (!Number.isFinite(c)) return { ageDays: null, stale: false, clockSkew: false };
  const ms = now - c;
  return { ageDays: Math.floor(ms / DAY), stale: ms > STALE_DAYS * DAY, clockSkew: c > now + FUTURE_SLACK_MS };
}

function begin(what) {
  if (busy) return err(409, 'busy', `다른 꾸러미 작업(${busy.what})이 진행 중입니다 — 끝난 뒤 다시 하세요`);
  busy = { what, since: _now() };
  return null;
}

/**
 * 검증된 판을 지금 판으로 — 판 폴더를 쓰고(확정 아님) → 상태 파일 한 번으로 확정 → 메모리. 확정 전에 실패하면 아무것도 바뀌지 않는다
 * (쓴 폴더는 가리키는 곳이 없어 다음 정리에서 지워진다). 같은 판(수리)이면 앞 판을 그대로 둔다.
 */
function applyVerified(v, { body, manifestText, how, by, extraHold = null, unhold = null, clearBlock = false }) {
  const dir = writeSlotDir({ version: v.version, sha256: v.sha256, body, manifestText });
  const at = _now();
  try {
    updateState((st) => {
      const same = st.current && cmpVersion(st.current.version, v.version) === 0;
      if (!same) st.previous = st.current;
      st.current = { version: v.version, sha256: v.sha256, size: v.size, keyId: v.keyId, createdAt: v.createdAt, appliedAt: at, how, by };
      if (unhold) st.held = st.held.filter((h) => cmpVersion(h.version, unhold) !== 0);
      if (extraHold) addHeld(st, extraHold, at, by);
      if (clearBlock) st.autoBlock = null;
      return st;
    }, { setCurrent: !!extraHold, release: unhold ? [unhold] : [] });   // 보관 기준을 내리는 것은 관리자가 명시로 한 동작뿐(낮은 판 확인 · 보류 판 확인 — 그 판만)
  } catch (e) {
    // 확정 실패 — 방금 쓴 판 폴더가 가리키는 곳이 없으면 지운다(재시작 뒤 거짓 '상태 없음' 멈춤 · 반증 F7). 수리(같은 이름 폴더)는 지우지 않는다.
    try {
      const st = readState().state; const g = readGuard();
      const live = new Set([st.current?.dir, st.previous?.dir, g?.current?.sha256 ? slotDirName(g.current.version, g.current.sha256) : null]);
      if (!live.has(dir)) fs.rmSync(path.join(secfeedDir(), dir), { recursive: true, force: true });
    } catch { /* 다음 정리에서 */ }
    throw e;
  }
  setMem(v);
  try { gcSlots(); } catch { /* 다음 정리에서 */ }
}
/** 손으로 확인한 지금 판을 확정해 둔다(상태 파일의 지금 판이 비었거나 다를 때 — 멈춤만 풀고 지금 판을 비워 두지 않게 · 반증 F1). */
function commitMemAsCurrent(rs, { how, by, clearBlock }) {
  const need = mem.version && (!rs.state.current || cmpVersion(rs.state.current.version, mem.version) !== 0 || rs.state.current.sha256 !== mem.sha256);
  if (!need && !(clearBlock && rs.state.autoBlock)) return;
  updateState((st) => {
    if (need) { if (st.current && cmpVersion(st.current.version, mem.version) !== 0) st.previous = st.current; st.current = memMeta(how, by); }
    if (clearBlock) st.autoBlock = null;
    return st;
  });
}

/**
 * 릴리스에서 확인 · 받기. trigger 'auto'(주기) · 'manual'(관리자 '지금 확인').
 * @returns {Promise<{ ok, code, reason?, version?, applied?, status? }>}
 */
export async function checkNow({ trigger = 'manual', by = '' } = {}) {
  if (isEdgeNode()) return err(409, 'edge', '엣지 포탈은 꾸러미를 받지 않습니다 — 중앙이 받습니다');
  const b = begin('확인');
  if (b) return b;
  let pointerVersion = null;
  const record = (r) => {
    try {
      updateState((st) => {
        st.lastCheck = { at: _now(), trigger, ok: !!r.ok, code: r.code || null, reason: r.reason || null, pointerVersion, applied: r.applied || null };
        if (r.ok && trigger === 'manual') st.autoBlock = null;   // 관리자가 손으로 확인했다(상태 파일 손상 · 없음 뒤 멈춤 해제)
        return st;
      });
    } catch { /* 상태 파일을 못 읽으면 기록만 못 한다 — 결과는 그대로 돌려준다 */ }
    return r;
  };
  try {
    await ensureLoaded();
    const t = trustOrError();
    if (t.error) return record(t.error);
    const rs0 = readState();
    if (rs0.unreadable) return err(503, 'state-unreadable', `상태 파일을 읽지 못해(${rs0.readError}) 받지 않습니다 — 보류 목록을 확인할 수 없습니다`);
    const g = guardNow();
    { const gr = guardRefusal(g, '받기'); if (gr) return record(gr); }
    const rs = readState();   // 손상 보관 기준을 보존하며 멈춤을 적었을 수 있다
    const st = rs.state;
    if (trigger === 'auto' && st.autoBlock) return record(err(409, 'auto-blocked', st.autoBlock.reason || '자동 적용이 멈춰 있습니다'));
    const src = secfeedSourceInfo();
    if (!src.url) return record(err(409, 'no-url', src.issue ? `받는 주소를 쓸 수 없습니다 — ${src.issue}` : '받는 주소가 없습니다(업그레이드 패키지 주소 · SECFEED_BASE_URL · 설정)'));
    const base = src.url;
    const pr = await doFetch(`${base}/${pointerName(FORMAT_V)}`, { timeoutMs: 30_000, retries: 2 });
    if (!pr.ok) return record(err(502, 'pointer', `꾸러미 포인터를 받지 못했습니다(HTTP ${pr.status}) — 아직 게시되지 않았거나 주소가 다릅니다`));
    let pointer;
    try { pointer = JSON.parse((await readCapped(pr, LIMITS.pointerBytes)).toString('utf8')); } catch (e) { return record(err(502, 'pointer', `꾸러미 포인터를 읽지 못했습니다(${e?.code === 'too-big' ? '상한 초과' : 'JSON 아님'})`, { reasonCode: e?.code === 'too-big' ? 'too-big' : 'json' })); }
    const pi = pointerIssue(pointer);
    if (pi) return record(err(502, 'pointer', `꾸러미 포인터 형식 오류 — ${pi}`));
    pointerVersion = pointer.version;
    const cur = floorOf(rs, g);
    let repair = false;
    if (cur.version) {
      const c = cmpVersion(pointer.version, cur.version);
      if (c === 0 && cur.sha256 && pointer.body.sha256 !== cur.sha256) return record(err(409, 'conflict', `같은 판(${cur.version})인데 내용이 다릅니다 — 받지 않습니다`));
      if (c === 0 && cur.loaded) {
        try { commitMemAsCurrent(rs, { how: 'fetch', by: trigger === 'auto' ? 'auto' : by, clearBlock: trigger === 'manual' }); } catch (e) { return record(storeError('확인', e)); }
        return record({ ok: true, code: 'up-to-date', version: cur.version });
      }
      if (c < 0) return record(err(409, 'older', `포인터의 판(${pointer.version})이 지금 판(${cur.version})보다 낮습니다 — 자동으로 내리지 않습니다`));
      repair = c === 0 && !!cur.sha256 && st.current?.sha256 === pointer.body.sha256;   // 이미 받아들인 판 · 같은 해시 — 폴더를 잃어 다시 받는다
    }
    const mh = cur.heldFloor;
    if (heldBy(rs, pointer.version, g) || (mh && cmpVersion(pointer.version, mh) <= 0)) return record(err(409, 'held', `보류한 판(${mh})보다 높은 판만 자동으로 받습니다(포인터 ${pointer.version}) — 쓰려면 파일로 가져오기에서 확인하세요`));
    const mr = await doFetch(`${base}/${manifestName(pointer.version)}`, { timeoutMs: 30_000, retries: 2 });
    if (!mr.ok) return record(err(502, 'manifest', `서명 manifest 를 받지 못했습니다(HTTP ${mr.status})`));
    const manifestText = (await readCapped(mr, LIMITS.manifestBytes)).toString('utf8');
    // 본체를 받기 전에 서명과 포인터의 크기 · 해시를 먼저 대조한다 — 서명 시각(믿는 쪽 값)으로 미래 · 오래됨도 먼저 본다
    const pre = verifyManifestFor(manifestText, t.trust, { size: pointer.body.size, sha256: pointer.body.sha256, expectVersion: pointer.version });
    if (!pre.ok) return record(err(422, pre.code, pre.reason));
    const fut = futureIssue({ version: pre.version, createdAt: pre.createdAt }, _now());
    if (fut) return record(err(422, 'future', `${fut} — 받지 않습니다(포탈 시계도 확인하세요)`));
    if (!repair && ageOf(pre.createdAt).stale) return record(err(409, 'stale-bundle', `서명한 지 ${STALE_DAYS}일이 지난 꾸러미(${pre.version} · ${pre.createdAt})라 자동으로 받지 않습니다 — 만드는 쪽이 멈췄는지 확인하고, 쓰려면 파일로 가져오기에서 확인하세요`));
    const br = await doFetch(`${base}/${pointer.body.name}`, { timeoutMs: 120_000, retries: 1 });
    if (!br.ok) return record(err(502, 'body', `꾸러미 본체를 받지 못했습니다(HTTP ${br.status})`));
    const body = await readCapped(br, pointer.body.size);
    const v = await verifyBundle({ manifestText, body, expectVersion: pointer.version }, t.trust, { yielder: createYielder(15) });
    if (!v.ok) return record(err(422, v.code, v.reason));
    const fut2 = futureIssue({ version: v.version, builtAt: v.doc.builtAt, createdAt: v.createdAt }, _now());
    if (fut2) return record(err(422, 'future', `${fut2} — 받지 않습니다(포탈 시계도 확인하세요)`));
    try {
      applyVerified(v, { body, manifestText, how: 'fetch', by: trigger === 'auto' ? 'auto' : by, clearBlock: trigger === 'manual' });
    } catch (e) { return record(storeError('적용', e)); }
    return record({ ok: true, code: repair ? 'repaired' : 'applied', version: v.version, applied: v.version });
  } catch (e) {
    const timedOut = e?.name === 'TimeoutError' || e?.cause?.name === 'TimeoutError';
    return record(err(502, e?.code === 'too-big' ? 'too-big' : 'fetch', timedOut ? '꾸러미 받기 시한이 지났습니다' : `꾸러미 받기 실패(${codeOf(e)})`));
  } finally { busy = null; }
}

/**
 * 파일로 가져오기(인터넷이 막힌 중앙 — 관리자가 받은 두 파일). 같은 검증. 낮은 판 · 보류한 판 · 오래된 판은 confirm 이 있어야 한다. 미래 판은 받지 않는다.
 * @returns {Promise<{ ok, status?, code, reason?, version?, needConfirm? }>}
 */
export async function importBundle({ body, manifestText, confirm = false, by = '' }) {
  if (isEdgeNode()) return err(409, 'edge', '엣지 포탈은 꾸러미를 받지 않습니다 — 중앙에서 가져오세요');
  const b = begin('가져오기');
  if (b) return b;
  try {
    await ensureLoaded();
    const t = trustOrError();
    if (t.error) return t.error;
    const rs0 = readState();
    if (rs0.unreadable) return err(503, 'state-unreadable', `상태 파일을 읽지 못해(${rs0.readError}) 가져오지 않았습니다`);
    const g = guardNow();
    { const gr = guardRefusal(g, '가져오기를'); if (gr) return gr; }
    const rs = readState();
    if (!Buffer.isBuffer(body) || !body.length) return err(400, 'body', '꾸러미 본체(secfeed-<판>.json.gz)가 없습니다');
    if (typeof manifestText !== 'string' || !manifestText) return err(400, 'manifest-missing', '서명 manifest(secfeed-<판>.manifest.json)가 없습니다');
    const v = await verifyBundle({ manifestText, body }, t.trust, { yielder: createYielder(15) });
    if (!v.ok) return err(422, v.code, v.reason);
    const fut = futureIssue({ version: v.version, builtAt: v.doc.builtAt, createdAt: v.createdAt }, _now());
    if (fut) return err(422, 'future', `${fut} — 받지 않습니다(포탈 시계도 확인하세요)`);
    const notes = [];
    let extraHold = null;
    const cur = floorOf(rs, g);
    if (cur.version) {
      const c = cmpVersion(v.version, cur.version);
      if (c === 0 && cur.sha256 && v.sha256 !== cur.sha256) return err(409, 'conflict', `같은 판(${cur.version})인데 내용이 다릅니다 — 받지 않습니다`);
      if (c === 0 && cur.loaded) {
        // 관리자가 손으로 한 일이다 — 상태 파일 손상 · 없음 뒤 멈춤을 풀되, 지금 판이 비어 있으면 함께 확정한다(점검 A3-11 · 반증 F1)
        try { commitMemAsCurrent(rs, { how: 'import', by, clearBlock: true }); } catch (e) { return storeError('가져오기', e); }
        return { ok: true, code: 'already', version: v.version };
      }
      if (c < 0) {
        if (!confirm) return err(409, 'older', `가져온 판(${v.version})이 지금 판(${cur.version})보다 낮습니다 — 내리려면 확인이 필요합니다(지금 판은 보류됩니다)`, { needConfirm: true, version: v.version, current: cur.version });
        extraHold = cur.version;
      }
    }
    if (heldBy(rs, v.version, g)) {
      if (!confirm) return err(409, 'held', `보류한 판(${v.version})입니다 — 다시 쓰려면 확인이 필요합니다(보류가 풀립니다)`, { needConfirm: true, version: v.version });
      notes.push('보류를 풀었습니다');
    }
    const age = ageOf(v.createdAt);
    if (age.stale) {
      if (!confirm) return err(409, 'stale-bundle', `서명한 지 ${age.ageDays}일 지난 꾸러미(${v.version})입니다 — 오래된 자료로 판정하게 됩니다. 쓰려면 확인이 필요합니다`, { needConfirm: true, version: v.version });
      notes.push(`서명한 지 ${age.ageDays}일 지난 꾸러미`);
    }
    try {
      applyVerified(v, { body, manifestText, how: 'import', by, extraHold, unhold: heldBy(rs, v.version, g) ? v.version : null, clearBlock: true });
    } catch (e) { return storeError('가져오기', e); }
    return { ok: true, code: 'applied', version: v.version, held: extraHold, notes };
  } catch (e) {
    return storeError('가져오기', e);
  } finally { busy = null; }
}

/**
 * 앞 판으로 — 지금 판을 보류하고 앞 판(검증되는 것만)을 지금 판으로. 상태 파일 한 번의 쓰기로 확정한다(디스크를 먼저 바꾸지 않는다).
 * 앞 판이 보류한 판이거나 지금 판보다 높으면(낮은 판을 확인하고 가져온 뒤) confirm 이 필요하다 — 보류를 확인 없이 되살리지 않게(점검 A3-10).
 */
export async function rollbackBundle({ by = '', confirm = false } = {}) {
  if (isEdgeNode()) return err(409, 'edge', '엣지 포탈은 꾸러미를 받지 않습니다');
  const b = begin('앞 판으로');
  if (b) return b;
  try {
    await ensureLoaded();
    const t = trustOrError();
    if (t.error) return t.error;
    const rs0 = readState();
    if (rs0.unreadable) return err(503, 'state-unreadable', `상태 파일을 읽지 못해(${rs0.readError}) 되돌리지 않았습니다`);
    const g = guardNow();
    { const gr = guardRefusal(g, '되돌리기를'); if (gr) return gr; }
    const rs = readState();
    const prev = rs.state.previous;
    if (!prev) return err(409, 'no-previous', '앞 판이 없습니다');
    const p = readSlot(prev);
    if (p.error) return err(409, 'previous-unreadable', p.error);
    const v = await verifyBundle({ manifestText: p.manifestText, body: p.body, expectVersion: prev.version }, t.trust, { yielder: createYielder(15) });
    if (!v.ok) return err(422, v.code, `앞 판이 검증되지 않습니다 — ${v.reason}`);
    if (prev.sha256 && v.sha256 !== prev.sha256) return err(422, 'sha-mismatch', '앞 판 파일이 상태 파일의 해시와 다릅니다 — 쓰지 않습니다');
    // 보류할 지금 판 = 상태 파일 · 메모리 · 보관 기준 중 가장 높은 판(화면이 보는 판 · 검증되지 않은 판도 — 다음 확인이 다시 올리지 않게 · 반증 3회차 H1)
    const from = [rs.state.current?.version, mem.version, g?.current?.version].filter(Boolean).reduce((m, x) => (!m || cmpVersion(x, m) > 0 ? x : m), null);
    if (from && cmpVersion(from, v.version) === 0) return err(409, 'same-version', '앞 판이 지금 판과 같은 판입니다 — 되돌릴 것이 없습니다');
    const higher = from && cmpVersion(v.version, from) > 0;
    const held = heldBy(rs, v.version, g);
    if ((held || higher) && !confirm) {
      return err(409, held ? 'held' : 'newer', `앞 판(${v.version})은 ${held ? '보류한 판' : '지금 판보다 높은 판'}입니다 — 되살리려면 확인이 필요합니다`, { needConfirm: true, version: v.version });
    }
    const at = _now();
    try {
      updateState((st) => {
        addHeld(st, from, at, by);
        st.current = { version: v.version, sha256: v.sha256, size: v.size, keyId: v.keyId, createdAt: v.createdAt, appliedAt: at, how: 'rollback', by };
        st.previous = null;
        st.held = st.held.filter((h) => cmpVersion(h.version, v.version) !== 0);
        st.autoBlock = null;
        return st;
      }, { setCurrent: true, release: held ? [v.version] : [] });
    } catch (e) { return storeError('되돌리기', e); }
    setMem(v);
    try { gcSlots(); } catch { /* 다음 정리에서 */ }
    return { ok: true, code: 'rolled-back', version: v.version, held: from };
  } catch (e) {
    return storeError('되돌리기', e);
  } finally { busy = null; }
}

/** 보류 풀기 — 그 판(과 그보다 높은 판)을 다시 자동으로 받을 수 있게. */
export function releaseHold({ version, by = '' }) {
  const b = begin('보류 풀기');
  if (b) return b;
  try {
    const rs = readState();
    if (rs.unreadable) return err(503, 'state-unreadable', `상태 파일을 읽지 못해(${rs.readError}) 바꾸지 않았습니다`);
    const g = guardNow();
    { const gr = guardRefusal(g, '보류 풀기를'); if (gr) return gr; }
    if (!heldBy(readState(), version, g)) return err(404, 'not-held', '보류 목록에 없는 판입니다');
    // 상태 파일 목록과 보관 기준 목록에서 **그 판만** 뺀다(다른 보류는 그대로 — 반증 2회차 G1)
    updateState((st) => { st.held = st.held.filter((h) => cmpVersion(h.version, version) !== 0); return st; }, { release: [version] });
    return { ok: true, code: 'released', version, by };
  } catch (e) {
    return storeError('보류 풀기', e);
  } finally { busy = null; }
}

/** 상태(관리자 화면 · API). 공개키 원문 · 출처 원문 글은 싣지 않는다. */
export function secfeedOverview() {
  const rs = readState();
  const st = rs.state;
  const s = getSecfeedSettings();
  const src = secfeedSourceInfo();
  const doc = mem.doc;
  const age = ageOf(mem.createdAt);
  const same = st.current && mem.version && cmpVersion(st.current.version, mem.version) === 0;
  return {
    ok: true,
    role: isEdgeNode() ? 'edge' : 'central',
    current: doc ? {
      version: mem.version, builtAt: doc.builtAt, signedAt: mem.createdAt, keyId: mem.keyId, size: mem.size, counts: mem.stats,
      ageDays: age.ageDays, stale: age.stale, clockSkew: age.clockSkew,
      appliedAt: same ? st.current.appliedAt : null, how: same ? st.current.how : null, by: same ? st.current.by : null,
      sources: doc.sources.map((x) => ({
        id: x.id, name: x.name, license: x.license, ok: x.ok, stale: x.stale, count: x.count, dropped: x.dropped, droppedParts: x.droppedParts, withheld: x.withheld ?? null,
        fetchedAt: x.fetchedAt, lastOkAt: x.lastOkAt, upstream: x.upstream, reason: x.reason,
      })),
    } : null,
    loadError: mem.loadError,
    stateCurrent: st.current ? { version: st.current.version, appliedAt: st.current.appliedAt } : null,
    previous: st.previous ? { version: st.previous.version, appliedAt: st.previous.appliedAt } : null,
    held: st.held,
    lastCheck: st.lastCheck,
    autoBlock: st.autoBlock,
    stateUnreadable: rs.unreadable,
    guard: guardInfo(),
    busy: busy ? { what: busy.what, since: busy.since } : null,
    trust: trustSummary(),
    settings: { auto: s.auto, intervalHours: s.intervalHours, baseUrl: s.baseUrl, rev: s.rev, note: secfeedSettingsNote() || null },
    source: { url: src.url, from: src.from, issue: src.issue || null },
    ossec: ossecSyncStatus(),
    limits: { staleDays: STALE_DAYS, heldMax: HELD_MAX, bodyGzBytes: LIMITS.bodyGzBytes },
  };
}

/** 마지막 확인 결과 중 경고하지 않는 코드(사람이 한 일 · 겹침). 'older'(포인터가 지금 판보다 낮음)는 멈춤 신호라 경고한다. */
const QUIET_CODES = new Set(['busy', 'held', 'auto-blocked', 'up-to-date', 'applied', 'repaired', 'no-trust']);
/**
 * 서비스 점검(health/services.js CENTRAL_ONLY_SPEC)용 짧은 상태 — 인자 없음 · 동기. 신뢰 키가 없거나 주기 확인을 껐으면 꺼짐.
 * 경고: 상태 파일 못 읽음 · 자동 적용 멈춤 · 마지막 확인 실패 · 꾸러미 오래됨 · 서명 시각 미래 · 보관한 꾸러미를 못 씀.
 */
export function secfeedStatus() {
  const s = getSecfeedSettings();
  let t = null;
  try { t = loadSecfeedTrust(); } catch { t = null; }
  const rs = readState();
  const lc = rs.state.lastCheck;
  const age = ageOf(mem.createdAt);
  const warns = [];
  if (t?.fatal) warns.push('꾸러미 신뢰 키 목록 오류(업그레이드 키와 겹침 · 읽기 오류 — 받지 않음)');
  if (rs.unreadable) warns.push('상태 파일을 읽지 못함');
  { const gi = guardInfo(); if (gi.error) warns.push(`보관 기준 파일 문제(${gi.error})`); }
  if (rs.state.autoBlock) warns.push('자동 적용 멈춤 — 관리자 확인 필요');
  if (lc && !lc.ok && !QUIET_CODES.has(lc.code)) warns.push(`마지막 확인 실패(${lc.code})`);
  if (age.stale) warns.push(`꾸러미가 서명한 지 ${age.ageDays}일 지남`);
  if (age.clockSkew) warns.push('꾸러미 서명 시각이 지금보다 미래(포탈 시계 확인)');
  if (mem.loadError) warns.push('보관한 꾸러미를 쓰지 못함');
  return {
    // 꺼짐 = 엣지 · 주기 끔 · 신뢰 키가 아직 없음(준비 전). 신뢰 목록 오류(fatal)는 꺼짐이 아니라 경고다(반증 F3 — 조용히 꺼져 보이면 안 된다)
    enabled: !isEdgeNode() && s.auto === true && !!t && (t.fatal || t.activeCount > 0),
    intervalMs: s.intervalHours * 3_600_000,
    lastRunAt: lc?.at ?? null,
    running: !!busy,
    version: mem.version,
    ageDays: age.ageDays,
    stale: age.stale,
    warn: warns.length > 0,
    ...(warns.length ? { warnText: warns.join(' · ') } : {}),
  };
}

const KIND_FIELDS = Object.freeze({
  kev: (x) => [x.cve, x.vendor, x.product, x.name],
  eol: (x) => [x.product, x.cycle, x.label, x.latest],
  rmm: (x) => [x.name, x.category, ...(x.files || [])],
});
/** 자료 보기(관리자) — 묶음 하나 · 글자 거르기 · 쪽. */
export function secfeedData(kind, { q = '', limit = 100, offset = 0 } = {}) {
  if (!ITEM_KINDS.includes(kind)) return err(400, 'kind', `묶음은 ${ITEM_KINDS.join(' · ')} 중 하나입니다`);
  if (!mem.doc) return err(404, 'no-bundle', mem.loadError || '아직 받은 꾸러미가 없습니다');
  const needle = String(q || '').slice(0, 100).toLowerCase();
  const lim = Math.min(500, Math.max(1, Number.isSafeInteger(limit) ? limit : 100));
  const off = Math.max(0, Number.isSafeInteger(offset) ? offset : 0);
  const all = mem.doc[kind];
  const rows = needle ? all.filter((x) => KIND_FIELDS[kind](x).some((v) => typeof v === 'string' && v.toLowerCase().includes(needle))) : all;
  return { ok: true, version: mem.version, kind, total: rows.length, offset: off, rows: rows.slice(off, off + lim) };
}

/* ───────── 주기 ───────── */

let _timer = null; let _ossecTimer = null;
async function tick() {
  if (isEdgeNode()) return;   // 실행 중에 엣지가 되면(중앙 주소 적용) 받지 않는다 — 매 주기 다시 본다
  guardNow();   // 손상 보관 기준은 다른 기록 · 정리보다 먼저 보존 · 멈춤(반증 3회차 H2)
  await ensureLoaded();
  revalidateMem();
  const s = getSecfeedSettings();
  if (!s.auto) return;
  const t = loadSecfeedTrust();
  if (t.fatal || !t.activeCount) {
    // 키가 없으면 네트워크로 나가지 않는다 — 기록만(같은 사유를 매 주기 다시 쓰지 않게 바뀔 때만)
    const rs = readState();
    if (!rs.unreadable && rs.state.lastCheck?.code !== (t.fatal ? 'trust-error' : 'no-trust')) {
      try { updateState((st) => { st.lastCheck = { at: _now(), trigger: 'auto', ok: false, code: t.fatal ? 'trust-error' : 'no-trust', reason: t.fatal ? (t.errors || [])[0] || null : '꾸러미 신뢰 키가 아직 없습니다', pointerVersion: null, applied: null }; return st; }); } catch { /* */ }
    }
    return;
  }
  const r = await checkNow({ trigger: 'auto' });
  if (!r.ok && !['busy', 'held', 'auto-blocked'].includes(r.code)) console.warn(`[secfeed] 꾸러미 확인 실패(${r.code}) — ${String(r.reason || '').slice(0, 200)}`);
  if (r.ok && (r.code === 'applied' || r.code === 'repaired')) console.log(`[secfeed] 꾸러미 ${r.version} ${r.code === 'repaired' ? '다시 받음(보관 폴더 복구)' : '적용'}`);
}

/** 기동 — 주기를 무장한다(역할은 매 주기 다시 본다). 중앙이면 남은 임시 폴더를 정리하고 보관한 판을 검증해 올린다(보안 서비스에 수명 표 대조). */
export function startSecfeed() {
  if (_timer) return;
  if (!isEdgeNode()) {
    try { guardNow(); } catch { /* */ }   // 손상 보관 기준은 기동 정리보다 먼저 보존 · 멈춤(반증 3회차 H2)
    try { gcSlots(); } catch { /* */ }
    _loaded = loadCurrent().catch((e) => { clearMem(`보관한 꾸러미를 읽지 못했습니다(${codeOf(e)})`, { known: false }); });
  }
  _timer = startAdaptiveTimer(() => getSecfeedSettings().intervalHours * 3_600_000, tick, { firstDelayMs: 5 * 60_000, name: 'secfeed', subscribe: (fn) => onSecfeedSettingsChange(fn) });
  _ossecTimer = setInterval(() => {
    if (isEdgeNode()) return;   // 엣지의 OS 보안 점검은 내장 표를 쓴다(이 포탈이 표를 넘기지 않는다)
    (async () => { if (!mem.known) await ensureLoaded(); revalidateMem(); if (mem.known) await syncOssecLifecycle(mem.doc); })().catch(() => {});
  }, 5 * 60_000);
  _ossecTimer.unref?.();
}
export function stopSecfeed() { _timer?.stop(); _timer = null; if (_ossecTimer) clearInterval(_ossecTimer); _ossecTimer = null; }

/**
 * 게스트 조회 실제 OS 저장소 — VM별 1행, vmId 키로 upsert. 게스트에서 읽은 실제 OS와 ESXi 보고 guestOS의 불일치 여부 보관.
 *
 * v3.69(실제 OS 3단계): 원본을 `os-inventory.db` 의 `vm_os_guest` 표로 옮겼다(inventory/osDb.js). 바뀐 행만 트랜잭션 하나로 쓴다(2초 묶음 · 종료 직전 동기 저장).
 *   - `os-inventory.json` 은 **DB 의 내보내기본**으로 계속 갱신한다(바뀐 뒤 30초 묶음 · 종료 직전) — 포탈 백업(CONFIG_DIR 의 JSON)에 최신 결과가 실리고,
 *     이전 판으로 되돌려도 그 판이 최신 값을 읽는다(5축 점검 F6 · 반증 A-3: 들여온 시점에 멈춘 JSON 을 되돌린 판이 읽고 쓰면 다시 올렸을 때 옛 OS 로 돌아갔다).
 *   - 들여오기(importOsJson): JSON 이 우리가 마지막으로 내보내거나 들여온 뒤 바뀌었을 때만(`os_meta.json_mtime`) · 그 시각(`json_imported_at`) **이후에 바뀐 레코드만**
 *     (그 전 레코드는 이미 DB 에 있다 — DB 에서 지운 행이 되살아나지 않게) · 칸 묶음별로 합친다(mergeGuest — OS 칸은 마지막 성공 시각 okAt 이,
 *     시도 칸(오류 · 시각)은 마지막 시도 시각 at 이 더 새로운 쪽). 읽기 오류는 '들여옴' 으로 적지 않고, 깨진 파일은 보존본으로 옮긴다(107회차 '읽기 오류 ≠ 손상').
 *   - DB 를 못 열면(node:sqlite 없음 · 손상 · 권한 · 잠금) 예전처럼 JSON 으로 돈다. 읽기 · 저장 때 DB 로 옮길 때인지 다시 보고(trySwitch — 실패하면 30초부터 두 배씩 10분 간격),
 *     옮길 때 JSON 에서 바꾼 것은 들여오기로 합치고 지운 것은 DB 에서도 지운다(switchToDb). DB 저장이 실패하면 JSON 에 남기고 다시 시도한다.
 *   - 조회 성공이 직전 OS 와 다르면 변경 이력(`vm_os_change` · src 'guest')에 1행(DB 일 때만 — guestOsChanged).
 * API(upsertOs · getOsResults · getScanInfo · osSummary · pruneMissing)와 레코드 모양은 그대로다.
 */

import fs from 'node:fs';
import path from 'node:path';
import { config, loadVcenterConfig } from '../config.js';
import { classifyOs, majorOf } from './osDetect.js';
import { atomicWriteFileSync, corruptBackupPath } from '../util/atomicWrite.js'; // v2.582 ARCH-3: 상태 파일도 원자 쓰기 · 손상본 보존 경로
import { registerExitFlush } from '../util/exitFlush.js'; // v2.582 ARCH-4: 디바운스 저장은 종료 시 동기 flush 를 등록한다
import { unreadVcenterReasons } from '../metrics/unreadVcenters.js'; // v2.742(VC-04): '지금 읽히지 않는 vCenter' 판정은 샘플러와 한 벌(잎 모듈)
import { fileMissing } from '../util/fileMissing.js';   // 134회차: '정말 없는가'(ENOENT 만)
import { osDb, osDbError, inTx, metaGet, metaSet, osKeyOf, t } from './osDb.js';

const FILE = () => path.join(config.configDir, 'os-inventory.json');
/** DB 일 때 JSON 내보내기 묶음 간격. */
const EXPORT_DELAY_MS = 30_000;

let map = null;          // vmId -> record
let mode = null;         // 'db' | 'json'
let wt = null;           // DB 저장 타이머
let et = null;           // JSON 내보내기 타이머(DB 일 때)
const keyOf = new Map(); // vmId -> VM 열쇠(osKeyOf — instanceUuid 또는 'vm:<vmId>'). 레코드 모양을 바꾸지 않으려고 따로 둔다.
const dirty = new Set();
const removed = new Set();
const pendingChanges = [];
let jsonDirty = false;          // JSON 모드에서 바뀐 것이 아직 파일에 없다
let importPending = false;      // 읽기 오류로 들여오기를 미뤘다 — 들여오기 전에는 내보내기로 원본을 덮지 않는다(5축 2회차 N4)
let foreignSeen = false;        // 우리가 쓰지 않은 JSON(다른 판 · 백업 복원 · 손상)을 처리했다 — DB 로 돈 뒤 다시 내보낸다(N5)
let lastError = '';             // 상태(osScanStatus)에 싣는 마지막 저장 오류
/** DB 로 옮기기 재시도 간격 — 열렸는데 옮기기(들여오기 · 지우기)가 실패하면 30초부터 두 배씩 10분까지(반증 2회차 N4: 간격 없이 읽기마다 JSON 3MB 를 다시 썼다). */
const SWITCH_BACKOFF_MIN = 30_000;
const SWITCH_BACKOFF_MAX = 600_000;
let switchRetryAt = 0;
let switchBackoff = SWITCH_BACKOFF_MIN;

const str = (v, n = 256) => (typeof v === 'string' ? (v.length > n ? v.slice(0, n) : v) : '');
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : null);
const base = () => path.basename(FILE());
const errText = (e) => String(e?.code || e?.message || e).slice(0, 120);

/** DB 행 → 레코드(예전 JSON 레코드와 같은 모양). */
function recOfRow(r) {
  return {
    vmId: r.vm_id, vmName: r.vm_name || '', vcenterId: r.vc || '', host: r.host || '', cluster: r.cluster || '',
    esxiGuestOS: r.esxi_guest_os || '',
    os: r.os || '', osId: r.os_id || '', osVersion: r.os_version || '', family: r.family || '',
    kernel: r.kernel || '', mismatch: r.mismatch === 1, error: r.error || '', at: num(r.at) ?? 0,
    okAt: num(r.ok_at),
    ...(num(r.error_at) != null ? { errorAt: num(r.error_at) } : {}),
  };
}

/** JSON 레코드(파일에서 읽은 것 — 형식을 믿지 않는다) → 정리한 레코드 또는 null. */
function recOfJson(id, v) {
  if (typeof id !== 'string' || !id || id.length > 300 || !v || typeof v !== 'object' || Array.isArray(v)) return null;
  return {
    vmId: id, vmName: str(v.vmName, 200), vcenterId: str(v.vcenterId, 200), host: str(v.host, 200), cluster: str(v.cluster, 200),
    esxiGuestOS: str(v.esxiGuestOS), os: str(v.os), osId: str(v.osId, 64), osVersion: str(v.osVersion, 64), family: str(v.family, 64),
    kernel: str(v.kernel), mismatch: v.mismatch === true, error: str(v.error, 500), at: num(v.at) ?? 0,
    okAt: num(v.okAt),
    ...(num(v.errorAt) != null ? { errorAt: num(v.errorAt) } : {}),
  };
}

function rowArgs(rec, vkey = null) {
  const id = rec.vmId;
  return [id, t(rec.vcenterId, 200), keyOf.get(id) || vkey || `vm:${id}`, t(rec.vmName, 200), t(rec.host, 200), t(rec.cluster, 200), t(rec.esxiGuestOS),
    t(rec.os), t(rec.osId, 64), t(rec.osVersion, 64), t(rec.family, 64), t(rec.kernel), rec.mismatch ? 1 : 0, t(rec.error, 500),
    num(rec.at), num(rec.okAt), num(rec.errorAt)];
}

/**
 * 두 레코드(같은 VM)를 칸 묶음별로 합친다 — OS 칸(os · osId · osVersion · family · kernel · okAt)은 **마지막 성공 시각(okAt)이 더 새로운 쪽**,
 * 시도 칸(이름 · 위치 · 설정값 · 오류 · at · errorAt)은 **마지막 시도 시각(at)이 더 새로운 쪽**. 불일치는 합친 값으로 다시 판정한다.
 * (반증 A-3: at 만 비교하면 옛 OS 를 남긴 채 at 만 새로운 실패 기록이 DB 의 새 OS 를 덮었다.)
 */
export function mergeGuest(a, b) {
  const osSrc = (b.okAt ?? -1) > (a.okAt ?? -1) ? b : a;
  const tSrc = (b.at || 0) > (a.at || 0) ? b : a;
  const out = {
    vmId: a.vmId, vmName: tSrc.vmName, vcenterId: tSrc.vcenterId || a.vcenterId, host: tSrc.host, cluster: tSrc.cluster, esxiGuestOS: tSrc.esxiGuestOS,
    os: osSrc.os, osId: osSrc.osId, osVersion: osSrc.osVersion, family: osSrc.family, kernel: osSrc.kernel,
    mismatch: false, error: tSrc.error, at: Math.max(a.at || 0, b.at || 0), okAt: osSrc.okAt ?? null,
    ...(tSrc.errorAt != null ? { errorAt: tSrc.errorAt } : {}),
  };
  out.mismatch = out.os ? computeMismatch(out.esxiGuestOS, { os: out.os, osVersion: out.osVersion, family: out.family }) : false;
  return out;
}
const sameRec = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** JSON 파일 읽기 — { kind:'none' } · { kind:'read-error', error } · { kind:'corrupt', error } · { kind:'ok', obj }. */
function readJsonFile() {
  let text;
  try { text = fs.readFileSync(FILE(), 'utf8'); } catch (e) { return e?.code === 'ENOENT' ? { kind: 'none' } : { kind: 'read-error', error: e }; }
  let o;
  try { o = JSON.parse(text); } catch (e) { return { kind: 'corrupt', error: e }; }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return { kind: 'corrupt', error: new Error('객체가 아님') };
  return { kind: 'ok', obj: o };
}

/** JSON 모드에서 쓰는 읽기 — 못 읽으면 빈 맵. 읽기 오류면 importPending 을 세워 그 원본을 덮지 않는다(손상은 예전처럼 빈 목록 — 다음 저장이 덮는다). */
function readJson() {
  const out = new Map();
  const r = readJsonFile();
  if (r.kind === 'read-error') { importPending = true; console.warn(`[osStore] ${base()} 를 읽지 못했습니다(${errText(r.error)}) — 원본을 덮지 않고 다시 읽어 봅니다`); return out; }
  if (r.kind !== 'ok') { if (r.kind !== 'none') console.warn(`[osStore] ${base()} 형식이 깨져 빈 목록으로 시작합니다`); return out; }
  for (const [k, v] of Object.entries(r.obj)) { const rec = recOfJson(k, v); if (rec) out.set(k, rec); }
  return out;
}

let warnedPending = false;
function writeJson() {
  // 읽지 못한 원본을 덮지 않는다(5축 2회차 N4 · 반증 4회차 S2 · S5 — 내보내기뿐 아니라 DB 실패 폴백 · JSON 모드 저장도). 이번 변경은 메모리에 남고 다음 저장 때 다시 본다.
  if (importPending) {
    if (!warnedPending) { warnedPending = true; console.warn(`[osStore] ${base()} 를 아직 읽지 못해 이 파일을 덮지 않습니다(원본 그대로) — 읽히면 합쳐서 씁니다`); }
    return false;
  }
  try { fs.mkdirSync(path.dirname(FILE()), { recursive: true }); atomicWriteFileSync(FILE(), JSON.stringify(Object.fromEntries(map || new Map()), null, 0), { mode: 0o600 }); return true; } catch (e) {
    console.warn(`[osStore] ${base()} 저장 실패: ${errText(e)}`);
    return false;
  }
}

/** DB 의 내보내기본으로 JSON 을 쓰고, 그 수정 시각 · 시각을 기록한다(우리가 쓴 것은 다시 들여오지 않게). */
function exportJson() {
  if (et) { clearTimeout(et); et = null; }
  if (mode !== 'db' || !map) return;
  // 쌓인 저장을 먼저 쓴다 — 조회가 이어져도 내보내기가 미뤄지지 않게(5축 2회차 N8). 그래도 남으면(저장 실패) 기다린다(내보내기 시각이 그것을 '이미 DB 에 있음' 으로 만들지 않게).
  if (dirty.size || removed.size || pendingChanges.length) flushNow();
  if (et) { clearTimeout(et); et = null; }
  if (dirty.size || removed.size) { exportSoon(); return; }
  const x = osDb();
  if (!x) return;
  // 읽기 오류로 미룬 들여오기가 있으면 먼저 — 아직 읽지 못한 원본(예: 이전 판의 게스트 결과)을 내보내기로 덮지 않는다(N4).
  if (importPending) {
    try { importOsJson(x, { force: true }); } catch (e) { lastError = String(e?.message || e).slice(0, 200); }
    if (importPending) { exportSoon(); return; }
    try { loadFromDb(x); } catch (e) { lastError = String(e?.message || e).slice(0, 200); return; }
  }
  if (!writeJson()) return;
  try { const st = fs.statSync(FILE()); metaSet(x, 'json_mtime', st.mtimeMs); metaSet(x, 'json_imported_at', Date.now()); } catch (e) { console.warn(`[osStore] 내보내기 기록 실패: ${errText(e)}`); }
}
function exportSoon() {
  if (et) return;
  et = setTimeout(() => { et = null; exportJson(); }, EXPORT_DELAY_MS);
  et.unref?.();
}

/**
 * JSON → DB 들여오기(머리 주석). JSON 이 마지막 내보내기 · 들여오기 뒤 바뀌지 않았으면 아무것도 하지 않는다(force 면 다시 본다).
 * @returns {number} 들여온(바꾼) 행 수
 */
export function importOsJson(x, { force = false } = {}) {
  let st = null;
  try { st = fs.statSync(FILE()); } catch (e) {
    if (e?.code !== 'ENOENT') { importPending = true; console.warn(`[osStore] ${base()} 상태를 읽지 못해 들여오지 않았습니다(${errText(e)}) — 다음에 다시 봅니다`); } else importPending = false;
    return 0;
  }
  if (!st.isFile()) { importPending = true; console.warn(`[osStore] ${base()} 가 파일이 아니라 들여오지 않았습니다`); return 0; }
  const done = Number(metaGet(x, 'json_mtime') || 0);
  if (!force && !(st.mtimeMs > done)) return 0;
  const r = readJsonFile();
  if (r.kind === 'none') { importPending = false; return 0; }
  if (r.kind === 'read-error') {   // 읽기 오류 ≠ 손상 — 들여옴으로 적지 않는다(다음에 다시 · 그 전에는 내보내기가 덮지 않는다)
    const again = importPending;
    importPending = true;
    if (!again) console.warn(`[osStore] ${base()} 를 읽지 못해 들여오지 않았습니다(${errText(r.error)}) — 원본은 그대로이고 다음에 다시 봅니다`);
    return 0;
  }
  if (r.kind === 'corrupt') {      // 손상 — 보존본으로 옮기고(다음 내보내기가 덮지 않게) 같은 파일로 매번 경고하지 않게 적는다
    let bak = null;
    try { bak = corruptBackupPath(FILE()); fs.renameSync(FILE(), bak); } catch { bak = null; }
    console.warn(`[osStore] ${base()} 형식이 깨져 들여오지 않았습니다 — ${bak ? `${path.basename(bak)} 로 보존했습니다` : '보존본을 만들지 못했습니다(원본 그대로)'}`);
    metaSet(x, 'json_mtime', st.mtimeMs);
    importPending = false; foreignSeen = true;
    return 0;
  }
  const since = Number(metaGet(x, 'json_imported_at') || 0);
  let n = 0;
  inTx(x, () => {
    for (const [k, v] of Object.entries(r.obj)) {
      const rec = recOfJson(k, v);
      if (!rec) continue;
      if (since && !(rec.at > since)) continue;   // 그 전 레코드는 이미 DB 에 있다(지운 행이 되살아나지 않게)
      const cur = x.st.guestOf.get(rec.vmId);
      const curRec = cur ? recOfRow(cur) : null;
      const merged = curRec ? mergeGuest(curRec, rec) : rec;
      if (curRec && sameRec(merged, curRec)) continue;
      x.st.guestUpsert.run(...rowArgs(merged, cur?.vkey || null));
      n += 1;
    }
    metaSet(x, 'json_mtime', st.mtimeMs);
    metaSet(x, 'json_imported_at', Date.now());
  });
  importPending = false; warnedPending = false; foreignSeen = true;   // 우리가 쓰지 않은 파일이다(우리 내보내기는 mtime 을 적어 여기까지 오지 않는다) — DB 로 돈 뒤 다시 내보낸다
  if (n) console.log(`[osStore] ${base()} 의 게스트 조회 결과 ${n}행을 DB(os-inventory.db)에 반영했습니다 — 파일은 DB 의 내보내기본으로 계속 씁니다`);
  return n;
}

function loadFromDb(x) {
  importOsJson(x);
  const m = new Map(); const k = new Map();
  for (const r of x.st.guestAll.all()) {
    if (typeof r.vm_id !== 'string' || !r.vm_id) continue;
    m.set(r.vm_id, recOfRow(r));
    if (r.vkey) k.set(r.vm_id, r.vkey);
  }
  map = m; keyOf.clear(); for (const [a, b] of k) keyOf.set(a, b);
}

/**
 * JSON 모드 → DB: JSON 에서 바꾼 것은 들여오기로(칸 묶음별 병합), 지운 것은 DB 에서도 지운다.
 * JSON 에 아직 안 쓴 변경이 있으면 먼저 쓰고, 그 쓰기가 실패하면 옮기지 않는다(바꾼 것이 들여오기에 실리지 않은 채 버려지지 않게).
 */
function switchToDb(x) {
  if (jsonDirty) { if (!writeJson()) throw new Error(`${base()} 저장 실패 — 옮기지 않습니다`); jsonDirty = false; }
  if (removed.size) inTx(x, () => { for (const id of removed) x.st.guestDel.run(id); });
  loadFromDb(x);
  mode = 'db'; foreignSeen = false; lastError = '';
  dirty.clear(); removed.clear(); pendingChanges.length = 0;
  exportSoon();
}

/** 옮기기를 시도할 때인가 · 시도하고 결과로 간격을 정한다. 옮겼으면 true. */
function trySwitch() {
  if (Date.now() < switchRetryAt) return false;
  const x = osDb();
  if (!x) return false;   // 열기 실패 — osDb 가 잠금 30초 간격 · 래치를 쥔다
  try {
    switchToDb(x);
    switchRetryAt = 0; switchBackoff = SWITCH_BACKOFF_MIN;
    return true;
  } catch (e) {
    switchRetryAt = Date.now() + switchBackoff;
    lastError = String(e?.message || e).slice(0, 200);
    console.warn(`[osStore] DB 로 옮기지 못했습니다(JSON 으로 계속 · ${Math.round(switchBackoff / 1000)}초 뒤 다시): ${String(e?.message || e).slice(0, 200)}`);
    switchBackoff = Math.min(SWITCH_BACKOFF_MAX, switchBackoff * 2);
    return false;
  }
}

function load() {
  if (map) return map;
  const x = osDb();
  if (x) {
    try { loadFromDb(x); mode = 'db'; if (foreignSeen) { foreignSeen = false; exportSoon(); } return map; } catch (e) {
      lastError = String(e?.message || e).slice(0, 200);
      console.warn(`[osStore] DB 에서 읽지 못해 JSON 으로 돕니다(${Math.round(switchBackoff / 1000)}초 뒤 다시): ${String(e?.message || e).slice(0, 200)}`);
      switchRetryAt = Date.now() + switchBackoff;
      switchBackoff = Math.min(SWITCH_BACKOFF_MAX, switchBackoff * 2);
    }
  }
  map = readJson(); keyOf.clear();
  mode = 'json';
  return map;
}

/** 읽기 · 쓰기 입구 — JSON 모드면 DB 로 옮길 때인지 본다(trySwitch — 열기 · 옮기기 실패 모두 간격이 있다). */
function ready() {
  load();
  if (mode === 'json') {
    if (importPending) retryJsonRead();
    trySwitch();
  }
  return map;
}

/** JSON 모드에서 읽지 못한 원본을 다시 읽어 메모리와 합친다(칸 묶음별 — mergeGuest). 읽히면 importPending 을 내린다. */
function retryJsonRead() {
  const r = readJsonFile();
  if (r.kind === 'read-error') return;
  importPending = false; warnedPending = false;
  if (r.kind !== 'ok') return;
  for (const [k, v] of Object.entries(r.obj)) {
    if (removed.has(k)) continue;   // 그 사이 정리로 지운 VM 을 옛 파일 값으로 되살리지 않는다(반증 5회차 M1)
    const rec = recOfJson(k, v); if (!rec) continue;
    const cur = map.get(k);
    map.set(k, cur ? mergeGuest(rec, cur) : rec);
  }
  jsonDirty = true;
}

/** 쌓인 변경을 지금 쓴다(동기 — 종료 직전 저장 · 묶음 타이머 공용). */
function flushNow({ exiting = false } = {}) {
  if (wt) { clearTimeout(wt); wt = null; }
  if (!map) return;
  if (mode === 'json') {
    if (trySwitch()) return;
    if (jsonDirty && writeJson()) jsonDirty = false;
    pendingChanges.length = 0;   // JSON 에는 이력 표가 없다 — dirty · removed 는 DB 로 옮길 때 쓰려고 둔다
    return;
  }
  const x = osDb();
  if (!x) { writeJson(); if (!exiting) persistSoon(30_000); return; }
  try {
    inTx(x, () => {
      for (const id of removed) x.st.guestDel.run(id);
      for (const id of dirty) { const r = map.get(id); if (r) x.st.guestUpsert.run(...rowArgs(r)); }
      for (const c of pendingChanges) x.st.changeIns.run(...c);
    });
    dirty.clear(); removed.clear(); pendingChanges.length = 0; lastError = '';
    exportSoon();
  } catch (e) {
    // DB 에 못 썼다(디스크 가득 · 잠금) — JSON 에라도 남기고(다음 기동이 '들여온 뒤 바뀐 레코드' 로 들여온다) 다시 시도한다(반증 G3).
    lastError = String(e?.message || e).slice(0, 200);
    console.warn(`[osStore] DB 저장 실패 — JSON 에 남기고 다시 시도합니다: ${lastError}`);
    writeJson();
    if (!exiting) persistSoon(10_000);
  }
}

function persistSoon(delay = 2000) {
  if (wt) return;
  wt = setTimeout(() => { wt = null; flushNow(); }, delay);
  wt.unref?.();
}
registerExitFlush('inventory/osStore', () => {
  if (wt || dirty.size || removed.size || pendingChanges.length) flushNow({ exiting: true });
  // 저장이 실패했으면(잠금 · 디스크) 내보내기 안의 저장을 다시 하지 않는다 — busy_timeout 을 두 번 기다리지 않게(반증 4회차 X1). JSON 은 실패 폴백이 이미 썼다.
  if (et && !dirty.size && !removed.size) exportJson();
});

/** 시험용 — 메모리 사본을 비운다(다음 호출이 DB · JSON 에서 다시 읽는다). 쌓인 변경은 버린다. */
export function _resetOsStore() { if (wt) { clearTimeout(wt); wt = null; } if (et) { clearTimeout(et); et = null; } map = null; mode = null; keyOf.clear(); dirty.clear(); removed.clear(); pendingChanges.length = 0; jsonDirty = false; switchRetryAt = 0; switchBackoff = SWITCH_BACKOFF_MIN; importPending = false; foreignSeen = false; lastError = ''; warnedPending = false; }
/** 상태 — 저장 방식 · DB 오류 · 마지막 저장 오류 · 미룬 들여오기(osScanStatus 가 싣는다 — JSON 모드에 갇힌 것이 콘솔에만 보이던 빈틈 · 5축 2회차). */
export function osStoreStatus() {
  return { mode, dbError: osDbError() || null, lastError: lastError || null, importPending, ...(switchRetryAt ? { retryAt: switchRetryAt } : {}) };
}
/** 시험용 — DB 로 옮기기 재시도 간격을 지금 끝낸다(시간이 지난 것과 같다). */
export function _osStoreRetryNow() { switchRetryAt = 0; }
/** 시험 · 상태용 — 지금 저장 방식('db' | 'json' | null = 아직 읽지 않음). */
export function osStoreMode() { return mode; }
/** 시험용 — 묶음을 기다리지 않고 지금 쓴다(DB 저장 + JSON 내보내기). */
export function _flushOsStore() { flushNow(); if (mode === 'db') exportJson(); }

/**
 * 게스트 조회 두 결과가 다른 OS 인가 — 둘 다 읽은 칸(family · osId · osVersion)만 비교한다(upsertOs 주석).
 * Windows 는 버전 번호의 앞 세 마디(10.0.17763)만 — `ver` 폴백 경로는 패치 번호까지 붙여('10.0.17763.1879' — osDetect.js) 누적 업데이트마다
 * 'OS 변경' 이 쌓였다(5축 F10 · 반증 A-4).
 */
export function guestOsChanged(a, b) {
  const win = (r) => /windows/i.test(`${r?.osId || ''} ${r?.family || ''}`);
  const verOf = (r) => {
    const v = typeof r?.osVersion === 'string' ? r.osVersion.trim().toLowerCase() : '';
    return win(r) ? v.split('.').slice(0, 3).join('.') : v;
  };
  for (const k of ['family', 'osId', 'osVersion']) {
    const x = k === 'osVersion' ? verOf(a) : (typeof a?.[k] === 'string' ? a[k].trim().toLowerCase() : '');
    const y = k === 'osVersion' ? verOf(b) : (typeof b?.[k] === 'string' ? b[k].trim().toLowerCase() : '');
    if (x && y && x !== y) return true;
  }
  return false;
}

/** ESXi 보고 guestOS와 실제 탐지 OS의 불일치 판정(계열 또는 메이저 버전 차이). */
export function computeMismatch(esxiGuestOS, detected) {
  if (!detected || !detected.os) return false;
  const ef = classifyOs(esxiGuestOS || '');
  const df = detected.family || classifyOs(detected.os);
  if (ef !== 'Other' && df !== 'Other' && ef !== df) return true;
  // v2.708: Windows 는 '메이저 숫자' 로 비교하지 않는다 — ESXi 는 'Windows Server 2022', 게스트 버전은 '10.0.20348' 이라
  //   숫자 비교(2022 ≠ 10)가 **모든 Windows VM 을 불일치**로 만들었다(데모 화면에서 1,611대 중 447대 전부). 연도(20xx)끼리 비교하고,
  //   ESXi 값이 'or later' 면 그 연도보다 **오래된** 게스트만 불일치다. 연도를 하나라도 못 읽으면 단정하지 않는다(false).
  if (ef === 'Windows' && df === 'Windows') {
    const ey = /\b(20\d\d)\b/.exec(String(esxiGuestOS || ''))?.[1];
    const dy = /\b(20\d\d)\b/.exec(String(detected.os || ''))?.[1];
    if (!ey || !dy) return false;
    return /or later/i.test(String(esxiGuestOS || '')) ? Number(dy) < Number(ey) : ey !== dy;
  }
  const em = majorOf(esxiGuestOS || ''); const dm = majorOf(detected.osVersion || detected.os || '');
  if (em && dm && em !== dm) return true;
  return false;
}

/**
 * 탐지 결과 upsert. vm: {id,name,vcenterId,host,cluster,guestOS}. detected: osDetect 결과 또는 null(+error).
 *
 * v2.742(감사 VC-04): **실패는 직전에 탐지한 OS 를 지우지 않는다.** 예전에는 실패(detected=null)가 os·mismatch 를 ''·false 로
 *   덮어써, 게스트 계정 잠금·Tools 일시 미응답·시한 초과 한 번으로 그 VM 의 실제 OS 와 '불일치' 판정이 사라졌다(다시 얻으려면 게스트
 *   로그인이 필요하다). 이제 실패는 error·errorAt·at(마지막 시도)만 갱신하고 os 계열 필드는 직전 값을 남긴다. 불일치는 남긴 OS 로
 *   지금 ESXi 보고값과 다시 계산한다(esxiGuestOS 가 지금 값이므로). okAt 은 마지막으로 OS 를 읽은 시각이다(옛 레코드는 at 으로 되돌린다
 *   — 실패 기록이 없던 레코드의 at 은 곧 성공 시각이었다). 성공은 error·errorAt 을 지운다.
 */
export function upsertOs(vm, detected, error = '') {
  ready();
  const now = Date.now();
  const prev = map.get(vm.id) || null;
  const keep = !detected && prev && prev.os ? prev : null;   // 실패 + 직전에 읽은 OS 가 있다 → 그 OS 를 남긴다
  const src = detected || keep || null;
  const mismatch = src ? computeMismatch(vm.guestOS, detected || { os: keep.os, osVersion: keep.osVersion, family: keep.family }) : false;
  const okAt = detected ? now : (keep ? (Number.isFinite(keep.okAt) ? keep.okAt : (Number.isFinite(keep.at) && !keep.error ? keep.at : null)) : null);
  const rec = {
    vmId: vm.id, vmName: vm.name, vcenterId: vm.vcenterId, host: vm.host || '', cluster: vm.cluster || '',
    esxiGuestOS: vm.guestOS || '',
    os: src?.os || '', osId: src?.osId || '', osVersion: src?.osVersion || '', family: src?.family || '',
    kernel: src?.kernel || '', mismatch, error: detected ? '' : (error || ''), at: now,
    okAt,
    ...(!detected ? { errorAt: now } : {}),
  };
  map.set(vm.id, rec);
  const k = osKeyOf(vm);
  if (k) keyOf.set(vm.id, k);
  dirty.add(vm.id); removed.delete(vm.id); if (mode === 'json') jsonDirty = true;
  // 3단계: 조회 성공이 직전에 읽은 OS 와 다르면 변경 이력 1행(DB 일 때만 — JSON 에는 이력 표가 없다).
  //   다름 = 둘 다 읽은 칸(계열 · os-release ID · 버전 번호) 중 하나가 다르다. 표시 이름(os — PRETTY_NAME · Windows 캡션)만 다른 것은 변경이 아니다
  //   (Ubuntu 22.04.4 → 22.04.5 · 표기 차이). 한쪽이 빈 칸(옛 레코드에 없던 칸)은 비교하지 않는다(들여온 옛 기록과 첫 재조회가 거짓 변경이 되지 않게).
  if (detected && prev && prev.os && mode === 'db' && guestOsChanged(prev, rec)) {
    const prevAt = Number.isFinite(prev.okAt) ? prev.okAt : (Number.isFinite(prev.at) ? prev.at : null);
    pendingChanges.push([t(rec.vcenterId, 200) || '', keyOf.get(vm.id) || `vm:${vm.id}`, 'guest', vm.id, t(rec.vmName, 200), now, prevAt,
      t(prev.os, 200), t(rec.os, 200), t(`${prev.family || ''}|${prev.osId || ''}|${prev.osVersion || ''}`, 300), t(`${rec.family || ''}|${rec.osId || ''}|${rec.osVersion || ''}`, 300)]);
  }
  persistSoon();
  return rec;
}

export function getOsResults({ vcenterId = '', mismatch = false } = {}) {
  ready();
  let rows = [...map.values()];
  if (vcenterId) rows = rows.filter((r) => r.vcenterId === vcenterId);
  if (mismatch) rows = rows.filter((r) => r.mismatch);
  return rows.sort((a, b) => (a.vcenterId === b.vcenterId
    ? String(a.vmName || '').localeCompare(String(b.vmName || ''))
    : String(a.vcenterId || '').localeCompare(String(b.vcenterId || ''))));
}

export function getScannedIds() { ready(); return new Set(map.keys()); }
export function getScanInfo(vmId) { ready(); return map.get(vmId) || null; }

/** @param {(r:object)=>boolean} [keep] 행 필터(v2.599 — 범위 계정 요약은 그 범위 행으로만 센다). */
export function osSummary(keep = null) {
  ready();
  const rows = keep ? [...map.values()].filter(keep) : [...map.values()];
  const byFamily = {};
  for (const r of rows) { const f = r.family || '미상'; byFamily[f] = (byFamily[f] || 0) + 1; }
  return {
    scanned: rows.length,
    mismatches: rows.filter((r) => r.mismatch).length,
    errors: rows.filter((r) => r.error).length,
    byFamily: Object.entries(byFamily).map(([family, count]) => ({ family, count })).sort((a, b) => b.count - a.count),
    lastAt: rows.reduce((mx, r) => Math.max(mx, r.at || 0), 0) || null,
  };
}

/**
 * '지워졌다' 를 판정할 수 있는 범위 — 게스트 조회 기록(pruneMissing)과 Tools 보고 기록(osRecorder.js pruneLatest)이 같은 규칙을 쓴다(한 벌).
 *   known: 알려진 vCenter(등록부 ∪ 스냅샷 — status 무관) · registryKnown: 등록부를 읽었는가(null 이면 vCenter 단위 정리를 하지 않는다) ·
 *   complete: 지금 인벤토리를 **온전히 읽은** vCenter(status connected · 첫 병합 끝 · 읽히지 않는 사유 없음).
 * 스냅샷을 모르면 null(아무것도 지우지 않는다).
 * @param {object} snap
 * @param {{ registryIds?: Iterable<string>|null, unread?: Map<string,string> }} [opt] unread 를 주지 않으면 unreadVcenterReasons(snap).
 */
export function pruneScopeOf(snap, { registryIds = [], unread = null } = {}) {
  if (!snap || typeof snap !== 'object' || !Array.isArray(snap.vcenters)) return null;
  const registryKnown = registryIds !== null;
  const known = new Set([...(registryIds || [])].map((x) => String(x ?? '')).filter(Boolean));
  for (const vc of snap.vcenters) if (vc && vc.id != null) known.add(String(vc.id));
  const un = unread instanceof Map ? unread : unreadVcenterReasons(snap);
  const complete = new Set();
  if (snap.initial !== true) {
    for (const vc of snap.vcenters) {
      const id = vc && vc.id != null ? String(vc.id) : '';
      if (id && vc.status === 'connected' && !un.has(id)) complete.add(id);
    }
  }
  return { known, complete, registryKnown };
}

/**
 * 등록부의 vCenter id(정리의 '알려진 vCenter' — 스냅샷 vCenter 와 합친다). v3.69: osScanner.js 에서 옮겼다(기록기도 쓴다).
 * 등록부를 **못 읽었으면 null**(파일이 있는데 파싱 실패 — loadVcenterConfig 는 빈 목록을 돌려준다) — 그때는 vCenter 단위 정리를 하지 않는다
 * (손상 한 번이 전 vCenter 의 OS 기록을 지우지 않게). 파일이 아예 없으면(미구성·데모) 빈 목록이다.
 */
export function registryVcIds() {
  try {
    const r = loadVcenterConfig();
    if (!r.file && !fileMissing(path.join(config.configDir, 'vcenters.json'))) return null;   // 134회차: 확인하지 못한 것(stat 실패 — existsSync 는 false)도 '있는데 못 읽음' 이다(전 vCenter 의 OS 기록을 지우지 않게)
    return (r.vcenters || []).map((v) => v?.id).filter(Boolean);
  } catch { return null; }
}

/**
 * 삭제된 VM·vCenter 의 레코드 정리.
 *
 * v2.742(감사 VC-04 — 재현): 예전에는 '스냅샷 VM 목록에 없는 레코드' 를 전부 지웠다. 그런데 스냅샷 VM 목록은 첫 수집 중(pending — VM 0개)·
 *   첫 병합 전 골격(initial)·연결 실패로 lastGood 가 만료됐거나 재시작 직후 인증 정지라 인벤토리가 빈 vCenter 에서 **비어 있다** —
 *   그 vCenter 의 OS 탐지 기록이 전부 지워졌고, 다시 얻으려면 VM 마다 게스트 로그인이 필요했다(대장의 '실제 OS'·'불일치' 가 사라짐).
 *   이제 지우는 것은 둘뿐이다(vmtrack/service.js '등록된 vCenter 기준' 규칙과 같은 판단 · 범위는 pruneScopeOf 한 벌):
 *   ① 알려진 vCenter(등록부 ∪ 스냅샷 — status 무관) 밖의 레코드 = 등록에서 지워진 vCenter
 *   ② 지금 인벤토리를 **온전히 읽은** vCenter(status connected · 첫 병합 끝 · 읽히지 않는 사유 없음 — metrics/unreadVcenters.js 한 벌)
 *      에서 사라진 VM
 *   스냅샷 자체가 없으면 아무것도 지우지 않고, 첫 병합 전(initial)이면 ② 를 하지 않으며, 등록부를 못 읽었으면(registryIds null) ① 을 하지 않는다.
 *
 * @param {object} snap 스냅샷(store.get())
 * @param {{ registryIds?: Iterable<string>|null }} [opt] 등록부의 vCenter id(데모·mock 은 비어 있을 수 있다 — 스냅샷 vCenter 와 합친다).
 *        null = 등록부를 못 읽음(① 생략).
 * @returns {{ removed: number, removedVcenter: number, removedVm: number, keptUnread: number }}
 */
export function pruneMissing(snap, { registryIds = [] } = {}) {
  ready();
  const out = { removed: 0, removedVcenter: 0, removedVm: 0, keptUnread: 0 };
  const scope = pruneScopeOf(snap, { registryIds });
  if (!scope) return out;   // 스냅샷을 모르면 지우지 않는다
  const present = new Set((snap.vms || []).map((v) => v?.id).filter((x) => x != null));
  const drop = (id) => { map.delete(id); keyOf.delete(id); dirty.delete(id); removed.add(id); if (mode === 'json') jsonDirty = true; };
  for (const [id, r] of [...map.entries()]) {
    const vcId = String(r?.vcenterId ?? '');
    if (!scope.known.has(vcId)) {
      if (scope.registryKnown) { drop(id); out.removedVcenter += 1; } else out.keptUnread += 1;
      continue;
    }
    if (present.has(id)) continue;
    if (scope.complete.has(vcId)) { drop(id); out.removedVm += 1; continue; }
    out.keptUnread += 1;   // 지금 그 vCenter 의 VM 목록을 온전히 모른다 — 지우지 않는다
  }
  out.removed = out.removedVcenter + out.removedVm;
  if (out.removed) persistSoon();
  return out;
}

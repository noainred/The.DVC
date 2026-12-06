/**
 * servicemap/store.js — 서비스 인벤토리 저장소(v2.887, docs/design/service-map/README.md 시안 A 3차 + 4차 검토).
 *
 * 파일 둘(비밀 없음):
 *   CONFIG_DIR/service-map.json       — 트리·규칙·전역 카탈로그·설정. 사람이 가끔 바꾼다.
 *     { rev, corps: { [vcenterId]: { folders:[path], services:[{id,name,path,tier,owner,note,globalId}],
 *                                     folderRules:[{prefix,serviceId}], aliases:[{kind:'scan'|'tag',value,serviceId}],
 *                                     bmFolderRules:[{prefix,serviceId}](v2.987 — 물리서버 폴더 경로 'DB\\Oracle' → 서비스, 베어메탈만),
 *                                     nameRules:[{match:'prefix'|'suffix'|'contains',value,serviceId}], tagEnabled } },
 *       globals:[{id,name,tier,owner,note}], settings:{ tagCategory } }
 *   CONFIG_DIR/service-map-pins.json  — 한 대씩 고정(수동 지정). 자주 바뀐다 — 변경 감시 백업에서 빼려고 나눴다(4차 반증 18).
 *     { rev, pins: { [memberKey]: { serviceId, corp, by, at, reviewed, reviewedAuto? } } }
 *     reviewedAuto = '고정 유지' 를 누른 순간의 자동 판정(서비스 id · 없으면 null). 자동 판정이 그와 다르면 드리프트로 다시 묻는다(5차 검토 R8).
 *
 * 저장 모델은 svcmon 식 하나다(4차 반증 12): **메모리가 진실** · 디바운스 200ms 로 한 번에 쓴다 · rev 는 단조 증가.
 *   외부 편집(사람·복원)은 재시작에 반영된다(복원은 stagedRestoreBoot 가 기동 때 적용한다). mtime 재읽기와 섞지 않는다 —
 *   섞으면 '메모리 반영 · 디스크는 200ms 뒤' 창에서 디스크본이 메모리본을 덮는다.
 *
 * ⚠ 손상(파싱 실패)이면 **빈 트리로 시작하지 않는다** — 빈 화면을 본 관리자가 '다 지워졌다' 고 판단해 다시 만들면 원본을
 *   되살릴 기회가 사라진다. 파일은 그대로 두고(덮어쓰지 않는다) `loadError` 를 세운다 → 라우트가 503 으로 말하고 쓰기를 막는다.
 *   복구는 백업 복원 또는 전체 범위 관리자의 '초기화'(손상본을 .corrupt.<ts> 로 옮기고 빈 저장소로 — 감사 로그).
 */
import fs from 'node:fs';
import { normalizePin } from './pins.js';
import { fileMissing } from '../util/fileMissing.js';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { atomicWriteFileSync, preserveCorrupt, safeLoadText } from '../util/atomicWrite.js';
import { nowMs, READ_RETRY_MS, inRetryWindow } from '../util/jsonFileRead.js';

const MAP_FILE = () => path.join(config.configDir, 'service-map.json');
const PIN_FILE = () => path.join(config.configDir, 'service-map-pins.json');

export const LIMITS = Object.freeze({
  servicesPerCorp: 500, foldersPerCorp: 500, folderRulesPerCorp: 500, aliasesPerCorp: 500, nameRulesPerCorp: 200, bmFolderRulesPerCorp: 500,
  globals: 500, pins: 50_000, pinBatch: 500,
  name: 64, owner: 128, note: 256, prefix: 256, alias: 128, nameRule: 64, folderSeg: 60, folderDepth: 10,
});

const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
// eslint-disable-next-line no-control-regex
const CTRL = /[\u0000-\u001f\u007f]/;

/** 글자 하나 정리 — 앞뒤 공백 제거 · 제어 문자 거부 · 길이 상한. 실패면 { error }. */
export function cleanText(v, max, { allowEmpty = false, label = '값' } = {}) {
  if (v == null) v = '';
  if (typeof v !== 'string' && typeof v !== 'number') return { error: `${label}이(가) 글자가 아닙니다` };
  const s = String(v).trim();
  if (!s && !allowEmpty) return { error: `${label}이(가) 비어 있습니다` };
  if (s.length > max) return { error: `${label}은(는) ${max}자 이하입니다` };
  if (CTRL.test(s)) return { error: `${label}에 제어 문자가 있습니다` };
  return { value: s };
}

/** 포탈 폴더 경로('업무시스템\\개발') — '' 는 루트. svcmon SAFE_PATH 와 같은 규약(구분자 '\\', 세그먼트 60자, 최대 10단계). */
export function cleanFolderPath(v) {
  const s = String(v ?? '').trim();
  if (!s) return { value: '' };
  if (s.length > LIMITS.folderSeg * LIMITS.folderDepth + LIMITS.folderDepth) return { error: '폴더 경로가 너무 깁니다' };
  const segs = s.split('\\').map((x) => x.trim());
  if (segs.length > LIMITS.folderDepth) return { error: `폴더는 최대 ${LIMITS.folderDepth}단계입니다` };
  for (const g of segs) {
    if (!g) return { error: '빈 폴더 이름이 있습니다(구분자 \\ 가 연속되거나 끝에 있음)' };
    if (g.length > LIMITS.folderSeg) return { error: `폴더 이름은 ${LIMITS.folderSeg}자 이하입니다` };
    if (CTRL.test(g) || /[/:*?"<>|]/.test(g)) return { error: `폴더 이름에 쓸 수 없는 글자가 있습니다: ${g.slice(0, 20)}` };
  }
  return { value: segs.join('\\') };
}

/**
 * vCenter 폴더 규칙 접두 — `vmPlacement.folderPath` 모양('/ERP/prod': 선행 '/' · '/' 구분). 끝 '/' 는 뗀다(루트 '/' 는 그대로).
 *   ⚠ 화면용 `vm.folder`('ERP/prod' — 'vm'·'Datacenters' 이름 폴더를 어느 깊이에서든 뺀 값)와 다르다(4차 반증 1).
 */
export function cleanFolderPrefix(v) {
  const r = cleanText(v, LIMITS.prefix, { label: 'vCenter 폴더 경로' });
  if (r.error) return r;
  let s = r.value;
  if (!s.startsWith('/')) s = `/${s}`;
  let end = s.length;
  while (end > 1 && s.charCodeAt(end - 1) === 47) end -= 1;   // 끝 '/' 제거(선형 — 정규식 /\/+$/ 금지 규약)
  s = s.slice(0, end);
  if (s.includes('//')) return { error: "vCenter 폴더 경로에 빈 폴더('//')가 있습니다" };
  return { value: s };
}

const lc = (s) => String(s ?? '').toLowerCase();
export const newId = (p) => `${p}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;

function emptyCorp() {
  return { folders: [], services: [], folderRules: [], aliases: [], nameRules: [], bmFolderRules: [], tagEnabled: false };
}
function emptyMap() { return { rev: 0, corps: {}, globals: [], settings: { tagCategory: '' } }; }
function emptyPins() { return { rev: 0, pins: {} }; }

/** 읽은 JSON 을 아는 모양으로만 받는다(모르는 키는 버린다 — 오래된/손으로 고친 파일 방어). 순수. */
export function normalizeMap(raw) {
  const out = emptyMap();
  if (!isObj(raw)) return out;
  out.rev = Number.isFinite(raw.rev) ? Math.max(0, Math.floor(raw.rev)) : 0;
  const tc = cleanText(raw.settings?.tagCategory, 128, { allowEmpty: true });
  out.settings.tagCategory = tc.error ? '' : tc.value;
  for (const g of Array.isArray(raw.globals) ? raw.globals.slice(0, LIMITS.globals) : []) {
    if (!isObj(g) || typeof g.id !== 'string') continue;
    const n = cleanText(g.name, LIMITS.name); if (n.error) continue;
    out.globals.push({ id: g.id.slice(0, 64), name: n.value, tier: tierOf(g.tier), owner: cleanText(g.owner, LIMITS.owner, { allowEmpty: true }).value || '', note: cleanText(g.note, LIMITS.note, { allowEmpty: true }).value || '' });
  }
  for (const [vc, c] of Object.entries(isObj(raw.corps) ? raw.corps : {})) {
    if (!vc || vc.length > 128 || !isObj(c) || vc in Object.prototype) continue;   // 8차 보강 A8: 상속 속성 이름은 법인 키가 될 수 없다(파일에 있어도 싣지 않는다)
    const corp = emptyCorp();
    corp.tagEnabled = c.tagEnabled === true;
    for (const f of Array.isArray(c.folders) ? c.folders.slice(0, LIMITS.foldersPerCorp) : []) { const p = cleanFolderPath(f); if (!p.error && p.value && !corp.folders.includes(p.value)) corp.folders.push(p.value); }
    const ids = new Set();
    for (const s of Array.isArray(c.services) ? c.services.slice(0, LIMITS.servicesPerCorp) : []) {
      if (!isObj(s) || typeof s.id !== 'string' || ids.has(s.id)) continue;
      const n = cleanText(s.name, LIMITS.name); if (n.error) continue;
      const p = cleanFolderPath(s.path);
      ids.add(s.id);
      corp.services.push({ id: s.id.slice(0, 64), name: n.value, path: p.error ? '' : p.value, tier: tierOf(s.tier),
        owner: cleanText(s.owner, LIMITS.owner, { allowEmpty: true }).value || '', note: cleanText(s.note, LIMITS.note, { allowEmpty: true }).value || '',
        globalId: typeof s.globalId === 'string' ? s.globalId.slice(0, 64) : '' });
    }
    for (const r of Array.isArray(c.folderRules) ? c.folderRules.slice(0, LIMITS.folderRulesPerCorp) : []) {
      const p = isObj(r) ? cleanFolderPrefix(r.prefix) : { error: 1 };
      if (!p.error && ids.has(r.serviceId)) corp.folderRules.push({ prefix: p.value, serviceId: r.serviceId });
    }
    // v2.987 물리서버 폴더 규칙 — 경로는 물리서버 폴더와 같은 규약(cleanFolderPath · '\\' 구분 · 빈 경로 = 루트는 받지 않는다). 같은 경로는 하나만.
    for (const r of Array.isArray(c.bmFolderRules) ? c.bmFolderRules.slice(0, LIMITS.bmFolderRulesPerCorp) : []) {
      if (!isObj(r) || typeof r.prefix !== 'string') continue;
      const p = cleanFolderPath(r.prefix);
      if (!p.error && p.value && ids.has(r.serviceId) && !corp.bmFolderRules.some((x) => x.prefix === p.value)) corp.bmFolderRules.push({ prefix: p.value, serviceId: r.serviceId });
    }
    for (const a of Array.isArray(c.aliases) ? c.aliases.slice(0, LIMITS.aliasesPerCorp) : []) {
      const v = isObj(a) ? cleanText(a.value, LIMITS.alias) : { error: 1 };
      if (!v.error && (a.kind === 'scan' || a.kind === 'tag') && ids.has(a.serviceId)) corp.aliases.push({ kind: a.kind, value: v.value, serviceId: a.serviceId });
    }
    for (const r of Array.isArray(c.nameRules) ? c.nameRules.slice(0, LIMITS.nameRulesPerCorp) : []) {
      const v = isObj(r) ? cleanText(r.value, LIMITS.nameRule) : { error: 1 };
      if (!v.error && ['prefix', 'suffix', 'contains'].includes(r.match) && ids.has(r.serviceId)) corp.nameRules.push({ match: r.match, value: v.value, serviceId: r.serviceId });
    }
    out.corps[vc] = corp;
  }
  return out;
}
// 8차 보강: 법인별 고정 — 정리 · 고르기 · 쓰기 도우미는 순수 모듈 pins.js 하나(판정 코어 resolve.js 도 같은 것을 쓴다 · 저장소를 import 하지 않게)
export { normalizePin, pinFor, pinEntries, withPin, withoutPin, setPinRec } from './pins.js';
export function normalizePins(raw) {
  const out = emptyPins();
  if (!isObj(raw)) return out;
  out.rev = Number.isFinite(raw.rev) ? Math.max(0, Math.floor(raw.rev)) : 0;
  let n = 0;
  for (const [k, p] of Object.entries(isObj(raw.pins) ? raw.pins : {})) {
    if (n >= LIMITS.pins) break;
    const o = normalizePin(k, p);
    if (!o) continue;
    out.pins[k] = o;
    n += 1;
  }
  return out;
}
export function tierOf(v) { const n = Number(v); return n === 1 || n === 2 || n === 3 ? n : 2; }

// ───────── 메모리 상태 ─────────
const S = { map: null, pins: null, mapErr: null, pinErr: null, timer: null, dirtyMap: false, dirtyPins: false, mapMtime: null, pinMtime: null, saveErr: null, retryMs: 0, mapRead: false, pinRead: false, mapReadAt: 0, pinReadAt: 0, recov: 0 };

function readJson(file) {
  let txt;
  try { txt = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e?.code === 'ENOENT') return { missing: true };
    return { error: `읽기 실패(${String(e?.code || e?.message || e).slice(0, 60)})`, readError: true };
  }
  try { return { value: JSON.parse(txt) }; } catch (e) { return { error: `형식 오류(${safeLoadText(e, 120)})` }; }
}
const mtimeOf = (file) => { try { return fs.statSync(file).mtimeMs; } catch { return null; } };
/**
 * 메모리 상태는 **깊게 동결**한다 — 읽기 경로(peekMap·peekPins)가 복사 없이 참조를 넘기므로, 누가 고치려 하면 조용히 상태가 바뀌는 대신
 * 즉시 던진다(ESM 은 엄격 모드). 지도 쓰기는 draft 깊은 복사 → normalize → 동결 순서다(5차 검토 R5: 요청마다 고정 5만 건 깊은 복사 114ms).
 * 고정 쓰기는 바뀐 키만 정리·동결한다(6차 8 — mutatePins 머리말).
 */
function deepFreeze(o) {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); }
  return o;
}

/*
 * 화면 반증 11c S11c-2(재현 — EACCES 흉내): 예전에는 첫 적재의 **읽기 오류**(권한 · EIO · EMFILE — 파일은 온전)도 손상과 같은 상태로 굳어, 다시 읽는 조건이
 *   mtime 변경 하나뿐이었다 — 권한을 고쳐도 재시작 · touch 전까지 503 이었고, 그동안 화면이 권한 초기화가 **읽히는 원본**을 .corrupt 로 치웠다.
 *   이제 읽기 오류는 표지(mapRead · pinRead)를 두고 READ_RETRY_MS(30초)마다 다시 읽는다(공용 읽기 결정 62 · 103회차 F19 와 같은 간격). 초기화는 읽기 오류에 거절한다.
 *   오류에서 회복하면(읽기 오류 · 손상 모두) 회복 세대(recov)를 올려 storeRev 가 바뀐다 — 파일 rev 가 오류 동안의 빈 값(0)과 같아도 캐시 열쇠가 옛 판을 쥐지 않게.
 */
// 11d S11d-1: 간격 판정은 공용 inRetryWindow 하나(한쪽 비교 `now - at >= …` 는 시계가 뒤로 가면 그 차만큼 다시 읽지 않는다 — 125회차 F2 와 같은 함정).
const retryDue = (isRead, at) => isRead && !inRetryWindow(nowMs(), at + READ_RETRY_MS, READ_RETRY_MS);
function ensureLoaded() {
  // 손상 상태에서는 파일이 바뀌었으면(사람이 고쳤거나 복원) 다시 읽어 본다 · 읽기 오류면 30초마다 — 그 밖에는 메모리가 진실이다.
  if (S.map && !(S.mapErr && (mtimeOf(MAP_FILE()) !== S.mapMtime || retryDue(S.mapRead, S.mapReadAt)))) { /* keep */ } else {
    const r = readJson(MAP_FILE());
    S.mapMtime = mtimeOf(MAP_FILE());
    if (r.error) {
      if (S.mapErr !== r.error) console.error(`[servicemap] service-map.json 을 읽지 못했습니다 — ${r.error}. 빈 트리로 시작하지 않고 쓰기를 막습니다(${r.readError ? '읽기 오류 — 원본은 그대로 두고 30초마다 다시 읽습니다' : '복원하거나 관리자가 초기화'}).`);
      S.mapErr = r.error; S.mapRead = !!r.readError; S.mapReadAt = nowMs(); S.map = deepFreeze(emptyMap());
    } else { if (S.mapErr) S.recov += 1; S.mapErr = null; S.mapRead = false; S.map = deepFreeze(normalizeMap(r.missing ? null : r.value)); }
  }
  if (S.pins && !(S.pinErr && (mtimeOf(PIN_FILE()) !== S.pinMtime || retryDue(S.pinRead, S.pinReadAt)))) { /* keep */ } else {
    const r = readJson(PIN_FILE());
    S.pinMtime = mtimeOf(PIN_FILE());
    if (r.error) {
      if (S.pinErr !== r.error) console.error(`[servicemap] service-map-pins.json 을 읽지 못했습니다 — ${r.error}. 고정 쓰기를 막습니다${r.readError ? '(읽기 오류 — 원본은 그대로 두고 30초마다 다시 읽습니다)' : ''}.`);
      S.pinErr = r.error; S.pinRead = !!r.readError; S.pinReadAt = nowMs(); S.pins = deepFreeze(emptyPins());
    } else { if (S.pinErr) S.recov += 1; S.pinErr = null; S.pinRead = false; S.pins = deepFreeze(normalizePins(r.missing ? null : r.value)); }
  }
}

/** 손상 상태 — 라우트가 503(`registryUnreadable` 규약)으로 말한다. 없으면 null. */
export function storeLoadError() {
  ensureLoaded();
  if (!S.mapErr && !S.pinErr) return null;
  // 화면 반증 11d S11d-4: 파일마다 종류를 싣는다 — 하나는 읽기 오류 · 하나는 손상(mixed)이면 '손상이 아니다' 라고 말하지 않게(문구는 util/storeUnreadReason.js · 웹 storeUnreadNote).
  //   readError = 읽기 오류가 하나라도(초기화 거절 · canReset false 의 기준 — 그대로) · corruptFiles 는 섞였을 때만.
  const readFiles = []; const corruptFiles = [];
  if (S.mapErr) (S.mapRead ? readFiles : corruptFiles).push('service-map.json');
  if (S.pinErr) (S.pinRead ? readFiles : corruptFiles).push('service-map-pins.json');
  return { map: S.mapErr, pins: S.pinErr, ...(readFiles.length ? { readError: true, readFiles } : {}), ...(readFiles.length && corruptFiles.length ? { mixed: true, corruptFiles } : {}) };
}

/**
 * 8차 보강 A7: 디스크 쓰기가 실패하면 변경은 메모리에 남는다(메모리가 진실) — 예전에는 다시 저장하는 장치가 없어 다른 쓰기가 없으면 재시작 때 사라졌고,
 * 응답은 '다시 시도하십시오' 라 다시 누르면 '이미 있습니다' 409 였다. 이제 실패하면 **점점 늘려 다시 저장을 예약**하고(최대 60초 간격) 실패 상태를 알린다
 * (`storeSaveError` — 라우트가 응답 문구 · 메인 meta 에 싣는다). 성공하면 표지를 지운다.
 */
const RETRY_MIN_MS = 1000; const RETRY_MAX_MS = 60_000;
function flush() {
  if (S.timer) { clearTimeout(S.timer); S.timer = null; }
  let ok = true; let why = '';
  if (S.dirtyMap && !S.mapErr) {
    try { atomicWriteFileSync(MAP_FILE(), JSON.stringify(S.map)); S.dirtyMap = false; S.mapMtime = mtimeOf(MAP_FILE()); }
    catch (e) { ok = false; why = String(e?.code || e?.message || e).slice(0, 80); console.error('[servicemap] service-map.json 저장 실패:', e?.message); }
  }
  if (S.dirtyPins && !S.pinErr) {
    try { atomicWriteFileSync(PIN_FILE(), JSON.stringify(S.pins)); S.dirtyPins = false; S.pinMtime = mtimeOf(PIN_FILE()); }
    catch (e) { ok = false; why = why || String(e?.code || e?.message || e).slice(0, 80); console.error('[servicemap] service-map-pins.json 저장 실패:', e?.message); }
  }
  if (ok) { S.saveErr = null; S.retryMs = 0; }
  else {
    S.saveErr = { at: S.saveErr?.at || Date.now(), code: why };
    S.retryMs = Math.min(RETRY_MAX_MS, S.retryMs ? S.retryMs * 2 : RETRY_MIN_MS);
    S.timer = setTimeout(flush, S.retryMs); S.timer.unref?.();
  }
  return ok;
}
/** 8차 보강 A7: 디스크에 아직 저장하지 못한 변경이 있는가 — `{ at, code }` 또는 null(경로 · 파일 조각은 싣지 않는다). */
export function storeSaveError() { return S.saveErr ? { at: S.saveErr.at, code: S.saveErr.code } : null; }
/** 쓰기 응답 직전에 부른다 — 실패를 200 으로 감추지 않는다(svcmon 규약). */
export function flushStore() { return flush(); }
function schedule() {
  if (S.timer) return;
  S.timer = setTimeout(flush, 200);
  S.timer.unref?.();
}

/** 읽기 사본(깊은 복사 — 호출부가 고쳐도 상태가 바뀌지 않는다). */
export function getMap() { ensureLoaded(); return JSON.parse(JSON.stringify(S.map)); }
export function getPins() { ensureLoaded(); return JSON.parse(JSON.stringify(S.pins)); }
// 화면 반증 11c S11c-2: 오류에서 회복할 때마다 꼬리(r<n>)가 바뀐다 — 회복이 없으면 예전 모양 그대로.
export function storeRev() { ensureLoaded(); return `${S.map.rev}.${S.pins.rev}${S.recov ? `r${S.recov}` : ''}`; }
/** 읽기 전용 참조(동결 — 복사 없음). 판정·집계처럼 읽기만 하는 경로 전용. 고치려면 getMap/getPins 사본이나 mutate* 를 쓴다. */
export function peekMap() { ensureLoaded(); return S.map; }
export function peekPins() { ensureLoaded(); return S.pins.pins; }

/**
 * 변경 한 번 — fn(draft) 이 { error } 를 돌려주면 아무것도 바꾸지 않는다. 성공이면 rev 를 올리고 디바운스 저장.
 * @returns {{ok:true, result?:any} | {ok:false, status:number, error:string}}
 */
export function mutateMap(fn) {
  ensureLoaded();
  if (S.mapErr) return { ok: false, status: 503, code: 'registryUnreadable', error: `service-map.json 을 읽지 못해 쓰기를 막았습니다 — ${S.mapErr}` };
  const draft = JSON.parse(JSON.stringify(S.map));
  const r = fn(draft) || {};
  if (r.error) return { ok: false, status: r.status || 400, error: r.error };
  // 8차 보강 A15: 바꾼 것이 없으면(fn 이 noop 을 알림) 세대를 올리지 않고 쓰지 않는다 — 0건 쓰기마다 다음 조회의 판정 memo 가 깨지고 파일 전체를 다시 썼다
  if (r.noop === true) return { ok: true, result: r.result, noop: true };
  draft.rev = (S.map.rev || 0) + 1;
  S.map = deepFreeze(normalizeMap(draft));
  S.dirtyMap = true; schedule();
  return { ok: true, result: r.result };
}
/**
 * 고정 쓰기 — **바뀐 키만** 정리·동결한다(6차 8 — 실측: 고정 5만 건이면 예전 방식(전체 깊은 복사 → 전체 normalize → 전체 동결)이 쓰기 1건에
 * 이벤트 루프를 약 130ms 막았다). draft.pins 는 **얕은 사본**이고 그 안의 항목은 지금 상태의 동결 객체다 — fn 은 항목을 고치지 말고
 * 새 객체로 바꿔 넣거나(`d.pins[k] = { ...p, reviewed: true }`) 지운다(고치면 던진다 — ESM 엄격 모드). 바뀌지 않은 항목은 그대로 공유한다.
 * fn 이 오류를 돌려주거나 던지면 상태는 그대로다(사본만 버린다).
 */
export function mutatePins(fn) {
  ensureLoaded();
  if (S.pinErr) return { ok: false, status: 503, code: 'registryUnreadable', error: `service-map-pins.json 을 읽지 못해 쓰기를 막았습니다 — ${S.pinErr}` };
  const prev = S.pins.pins;
  const draft = { rev: S.pins.rev, pins: { ...prev } };
  const r = fn(draft) || {};
  if (r.error) return { ok: false, status: r.status || 400, error: r.error };
  if (r.noop === true) return { ok: true, result: r.result, noop: true };   // 8차 보강 A15(위와 같다)
  // fn 이 draft.pins 를 통째로 바꿨으면(얕은 사본이 아니면) 그 객체를 고치지 않고 새로 담는다.
  const next = draft.pins === undefined || !isObj(draft.pins) ? {} : (Object.isFrozen(draft.pins) ? { ...draft.pins } : draft.pins);
  // 바뀐 키(새로 넣었거나 다른 객체로 바뀐 키)만 정리한다. 지운 키는 next 에 없으므로 할 일이 없다. 바뀌지 않은 항목은 이미 정리·동결된 지금 값이다.
  const keys = Object.keys(next);
  let count = keys.length;   // 8차 보강 C8(4축 F2): 개수는 한 번 센 목록에서 — 5만 건 Object.keys 를 두 번 돌지 않는다(약 9ms)
  for (const k of keys) {
    const v = next[k];
    if (v === prev[k]) continue;
    const o = normalizePin(k, v);
    if (o) next[k] = Object.freeze(o); else { delete next[k]; count -= 1; }
  }
  if (count > LIMITS.pins) return { ok: false, status: 400, error: `고정은 최대 ${LIMITS.pins}건입니다` };
  S.pins = Object.freeze({ rev: (S.pins.rev || 0) + 1, pins: Object.freeze(next) });
  S.dirtyPins = true; schedule();
  return { ok: true, result: r.result };
}

/** 손상 상태에서 빈 저장소로 — 손상본은 .corrupt.<ts> 로 보존. 전체 범위 관리자만 부른다(라우트 게이트). */
export function resetCorrupt() {
  ensureLoaded();
  const moved = []; const notMoved = [];
  // 반증 N3: 손상본을 옮기지 못했는데(파일은 있는데 rename 실패) 오류 상태를 지우면 다음 저장(8차 보강 A7 재저장 타이머 포함)이 원본을 빈 저장소로 덮었다 —
  //   옮기지 못한 파일은 손상 상태 그대로 두고(쓰기 차단 유지) 알린다. 파일이 아예 없으면 보존할 것이 없으니 비운다.
  // 화면 반증 11c S11c-2: 읽기 오류(파일은 온전 — 권한 · 디스크)는 치우지 않는다 — 고치면 30초 안에 다시 읽는다. 라우트도 409 로 먼저 거절한다.
  if (S.mapRead || S.pinRead) return { ok: false, moved, readError: true };
  const reset = (file, err, apply) => {
    if (!err) return;
    const b = preserveCorrupt(file(), err);
    if (b) { moved.push(path.basename(b)); apply(); return; }
    if (fileMissing(file())) { apply(); return; }
    notMoved.push(path.basename(file()));
  };
  reset(MAP_FILE, S.mapErr, () => { S.mapErr = null; S.map = deepFreeze(emptyMap()); S.dirtyMap = true; });
  reset(PIN_FILE, S.pinErr, () => { S.pinErr = null; S.pins = deepFreeze(emptyPins()); S.dirtyPins = true; });
  const ok = flush() && !notMoved.length;
  return { ok, moved, ...(notMoved.length ? { notMoved } : {}) };
}

/** 법인 하나(없으면 빈 모양을 만들어 돌려준다 — draft 전용). */
export function corpOf(draft, vc) {
  // 8차 보강 A8: 자기 키만 본다 — 법인 id 가 '__proto__' · 'constructor' 면 `!draft.corps[vc]` 가 상속 속성을 보고 Object.prototype 을 고쳤다(재현: 프로세스 전체 오염)
  if (!Object.hasOwn(draft.corps, vc)) Object.defineProperty(draft.corps, vc, { value: emptyCorp(), enumerable: true, writable: true, configurable: true });
  return draft.corps[vc];
}
/** 8차 보강 A8: 객체의 상속 속성 이름과 같은 법인 id(`__proto__` · `constructor` · `toString` …) — 라우트가 400 으로 막는다. */
export const unsafeCorpId = (vc) => typeof vc === 'string' && vc in Object.prototype;
export const sameName = (a, b) => lc(a).trim() === lc(b).trim();

export function _resetForTest() { if (S.timer) clearTimeout(S.timer); Object.assign(S, { mapRead: false, pinRead: false, mapReadAt: 0, pinReadAt: 0, recov: 0 }); Object.assign(S, { map: null, pins: null, mapErr: null, pinErr: null, timer: null, dirtyMap: false, dirtyPins: false, mapMtime: null, pinMtime: null, saveErr: null, retryMs: 0 }); }

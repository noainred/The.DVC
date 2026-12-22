/**
 * 통합 서버 인벤토리 — 수동 분류 예외(override) 저장.
 *
 * 기본 분류는 자동(iDRAC/OME 서버가 vCenter ESXi 호스트에 매칭되면 '가상화 호스트', 아니면 '베어메탈')
 * 이지만, 자동 추정이 틀리는 경우를 사람이 직접 바로잡을 수 있게 한다.
 *   - 'baremetal'      : 호스트에 매칭되더라도 베어메탈로 강제
 *   - 'virtualization' : 매칭이 안 돼도 가상화(=베어메탈 아님)로 강제
 *   - 'exclude'        : 인벤토리/전력 집계에서 제외
 * 키는 Dell 서비스태그(소문자) 우선, 없으면 서버 ID/호스트명(소문자). CONFIG_DIR/fleet-tags.json에 저장.
 *
 * 무결성: 디스크 쓰기에 성공한 뒤에만 메모리 캐시를 갱신한다(쓰기 실패 시 캐시가 디스크보다 앞서가지
 * 않게). 외부에서 파일이 바뀌면(수동 편집/업그레이드) mtime으로 캐시를 자동 무효화한다.
 */

import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { atomicWriteFileSync } from '../util/atomicWrite.js';
import { makeJsonFileLoader } from '../util/jsonFileLoad.js';   // 결정(56~75 남긴 것) 70 ①
import { bumpFleetRev } from './fleetRev.js';

const FILE = path.join(config.configDir, 'fleet-tags.json');
const VALID = new Set(['baremetal', 'virtualization', 'exclude']);

let cache = null;
let cacheMtimeMs = '';
/*
 * v2.923(리눅스 성능 4단계 — 설계 PROFILES §1 ‘수동 태그가 덮어쓴다 · 새 등록부를 만들지 않는다’): 같은 파일에 **용도 태그** `purposes` 를 더한다.
 *   `{ tags:{…}, purposes:{ <키>:{ apps:[…], role, by, at } } }` — tags 를 쓰는 함수들도 purposes 를 **보존**한다(한쪽 저장이 다른 쪽을 지우지 않게).
 */
let purposesCache = {};

// (mtimeMs, size) 복합 토큰 — coarse mtime 동일-틱에 외부 편집된 경우도 size 변화로 무효화.
function fileMtimeMs() {
  try { const st = fs.statSync(FILE); return `${st.mtimeMs}:${st.size}`; } catch { return ''; }
}

/*
 * 결정(56~75 남긴 것) 70 ①(재현 — 70회차 남긴 것): 읽기 오류(EACCES · EMFILE · EIO)도 파싱 실패와 같은 catch 로 받아 온전한 원본을 .corrupt 로 옮긴 뒤
 *   빈 값으로 돌았다 — 수동 분류 · 'exclude' · 용도 태그가 복구 전까지 전부 사라지고 화면 표지가 없었다. 이제 공용 로더(util/jsonFileLoad.js):
 *   읽기 오류는 원본을 두고 값을 캐시하지 않으며(30초 간격으로 다시 읽는다) · 손상은 예전처럼 보존 + 로드 오류 · 서비스 점검 등재 ·
 *   오류가 서 있는 동안 쓰기는 거절(settings-unreadable — 라우트 409) · GET /insights/fleet 이 표지(fleetStoreErrors)를 싣는다.
 */
const _file = makeJsonFileLoader(() => FILE, { label: '통합 서버 인벤토리 — 수동 분류 · 용도 태그(fleet-tags) — 확정하면 수동 분류 · 제외 · 용도 태그가 모두 비워집니다(자동 분류로 돌아감)', confirm: () => { atomicWriteFileSync(FILE, JSON.stringify({ tags: {} }, null, 2)); cache = {}; purposesCache = {}; cacheMtimeMs = fileMtimeMs(); _file.saved(); bumpFleetRev(); }, tag: 'fleet-tags' });
/** 수동 분류 파일을 못 읽었으면 { reason, at, readError }, 아니면 null(응답 표지 — 70 ①). */
export function fleetTagsLoadError() { loadFleetTags(); return _file.marker(); }
const refused = () => _file.refusal('통합 서버 인벤토리 수동 분류 · 용도 태그');
let _unread = false;

export function loadFleetTags() {
  const mtime = fileMtimeMs();
  if (cache && mtime === cacheMtimeMs && !_file.recheckDue()) return cache;   // 결정 G2 반증 후속 ③: 오류 중에는 캐시를 믿지 않고 30초마다 다시 판정(보존본을 되돌리면 재시작 없이 풀린다)
  const hadErr = !!_file.loadError();
  const r = _file.load();
  // 읽기 오류: 원본을 두고 빈 값을 **캐시하지 않는다**(다음 호출이 간격 뒤 다시 읽는다). purposesCache 도 비운다(쓰기는 refused 로 막힌다).
  if (r.kind === 'read-error') { cache = null; purposesCache = {}; if (!_unread) { _unread = true; bumpFleetRev(); } return {}; }
  if (_unread) { _unread = false; bumpFleetRev(); } else if (hadErr && r.kind === 'ok') bumpFleetRev();   // 후속 ③: 손상 → 되돌림도 플릿 캐시를 버린다   // 70 ①: 읽기 오류 구간에 들어가고 나올 때 플릿 캐시(fleetRev)를 버린다 — 빈 분류로 만든 결과를 회복 뒤에 붙잡지 않게
  const p = r.kind === 'ok' ? r.value : null;
  cache = p && typeof p.tags === 'object' && p.tags && !Array.isArray(p.tags) ? p.tags : {};
  purposesCache = p && p.purposes && typeof p.purposes === 'object' && !Array.isArray(p.purposes) ? p.purposes : {};
  cacheMtimeMs = mtime;
  return cache;
}

/** 태그 지정/해제. tag가 빈값/'auto'면 해제(=자동 분류로 복귀). 반환 { ok, tags? , reason? }. */
export function setFleetTag(key, tag) {
  const k = String(key || '').trim().toLowerCase();
  if (!k) return { ok: false, reason: 'key(서비스태그 또는 서버 ID)가 필요합니다.' };
  if (k.length > 128) return { ok: false, reason: 'key가 너무 깁니다.' };
  const next = { ...loadFleetTags() };
  { const no = refused(); if (no) return no; }   // 70 ①: 읽지 못한 값 위에 덮어쓰지 않는다
  if (tag == null || tag === '' || tag === 'auto') {
    delete next[k];
  } else if (VALID.has(tag)) {
    next[k] = tag;
  } else {
    return { ok: false, reason: `잘못된 tag: ${tag}` };
  }
  try { atomicWriteFileSync(FILE, JSON.stringify(fileBody(next, purposesCache), null, 2)); }
  catch (e) { return { ok: false, reason: `저장 실패: ${e.message}` }; }
  cache = next;                 // 디스크 쓰기 성공 후에만 캐시 갱신
  cacheMtimeMs = fileMtimeMs();
  bumpFleetRev();
  return { ok: true, tags: next };
}

/** live 키 집합에 없는 유령 키(교체/삭제된 서버의 잔재)를 제거. 제거 수 반환. */
export function pruneFleetTags(liveKeys) {
  const live = liveKeys instanceof Set ? liveKeys : new Set(liveKeys || []);
  const cur = loadFleetTags();
  if (refused()) return 0;   // 70 ①: 읽지 못한 동안은 정리하지 않는다(지울 키를 판정할 수 없다)
  const next = {};
  let removed = 0;
  for (const [k, v] of Object.entries(cur)) { if (live.has(k)) next[k] = v; else removed += 1; }
  if (!removed) return 0;
  // 쓰기 실패는 '0건 제거'와 구분해 throw — 라우트가 부분실패를 500으로 드러낼 수 있게(조용한 은폐 방지).
  atomicWriteFileSync(FILE, JSON.stringify(fileBody(next, purposesCache), null, 2));
  cache = next;
  cacheMtimeMs = fileMtimeMs();
  bumpFleetRev();
  return removed;
}

/**
 * 측정 전력 목록에서 'exclude' 태그가 달린 물리 서버를 제거 — FinOps/PowerMap 등 전력 화면이
 * 통합 인벤토리(classifyFleet)와 같은 제외 집합을 쓰도록(화면 간 제외 불일치 방지).
 * 키는 서비스태그/서버ID/호스트명(들) 중 하나라도 'exclude'면 제외.
 */
export function applyFleetExclude(measured) {
  const t = loadFleetTags();
  if (!t || !Object.keys(t).length) return measured;
  const norm = (s) => String(s || '').trim().toLowerCase();
  const isExcluded = (m) =>
    [m.serviceTag, m.serverId, m.host, ...(m.hostNames || [])].some((k) => t[norm(k)] === 'exclude');
  return (measured || []).filter((m) => !isExcluded(m));
}

/** 파일 본문 — purposes 가 비면 예전 모양({tags}) 그대로 쓴다(이 기능을 안 쓰는 현장의 파일이 바뀌지 않게). */
function fileBody(tags, purposes) {
  return purposes && Object.keys(purposes).length ? { tags, purposes } : { tags };
}

/** v2.923 — 용도 태그 전체(키 → { apps, role, by, at }). */
export function loadFleetPurposes() { loadFleetTags(); return purposesCache; }
/** 한 서버의 용도 태그(없으면 null). 키는 서비스태그(또는 서버 ID) — 대소문자 무시. */
export function fleetPurposeOf(key) {
  const k = String(key || '').trim().toLowerCase();
  if (!k) return null;
  const p = loadFleetPurposes();
  return Object.hasOwn(p, k) ? p[k] : null;
}
/** 한 서버의 지금 용도 — 읽기 순서와 같이 쌍 행(`<법인>|<키>`) 먼저. 일괄 저장(빈칸 = 그대로)과 온보딩 분석(바뀌는가)이 같이 쓴다. */
const purposeAt = (all, key, pair) => { const at = (x) => { const k = String(x || '').trim().toLowerCase(); return k && Object.hasOwn(all, k) ? all[k] : null; }; return at(pair) || at(key); };
export function fleetPurposeNow(key, pair = '') { return purposeAt(loadFleetPurposes(), key, pair); }
const PURPOSE_ID_RE = /^[a-z][a-z0-9-]{0,31}$/;
/**
 * 용도 태그 지정/해제(v2.923). value 가 null 이면 해제(자동 감지로 복귀). apps 는 알려진 기능 프로파일 id 만(호출부가 knownApps 로 넘긴다) ·
 * role 은 knownRoles 중 하나 또는 ''(역할 미지정 → 일반). 반환 { ok, purpose?, reason? }. 디스크 쓰기 성공 뒤에만 캐시를 바꾼다.
 */
export function setFleetPurpose(key, value, { by = '', knownApps = [], knownRoles = [] } = {}) {
  const k = String(key || '').trim().toLowerCase();
  if (!k) return { ok: false, reason: 'key(서비스태그 또는 서버 ID)가 필요합니다.' };
  if (k.length > 128 || k === '__proto__' || k === 'constructor' || k === 'prototype') return { ok: false, reason: 'key 형식이 아닙니다.' };
  const tags = loadFleetTags();
  { const no = refused(); if (no) return no; }   // 70 ①
  const next = { ...purposesCache };
  let purpose = null;
  if (value == null) delete next[k];
  else {
    const apps = Array.isArray(value.apps) ? [...new Set(value.apps.map((x) => String(x)))] : null;
    if (apps && apps.some((a) => !PURPOSE_ID_RE.test(a) || !knownApps.includes(a))) return { ok: false, reason: `기능은 ${knownApps.join(' · ') || '(없음)'} 중에서만 고를 수 있습니다(프로파일이 없는 기능은 태그하지 않습니다).` };
    const role = value.role == null || value.role === '' ? '' : String(value.role);
    if (role && !knownRoles.includes(role)) return { ok: false, reason: `역할은 ${knownRoles.join(' · ')} 중 하나입니다.` };
    if (!apps && !role) return { ok: false, reason: 'apps 또는 role 중 하나는 있어야 합니다(둘 다 지우려면 해제).' };
    purpose = { ...(apps ? { apps } : {}), ...(role ? { role } : {}), by: String(by || '').slice(0, 64), at: Date.now() };
    next[k] = purpose;
  }
  try { atomicWriteFileSync(FILE, JSON.stringify(fileBody(tags, next), null, 2)); }
  catch (e) { return { ok: false, reason: `저장 실패: ${e.message}` }; }
  purposesCache = next;
  cacheMtimeMs = fileMtimeMs();
  bumpFleetRev();
  return { ok: true, purpose };
}

/**
 * 7b 온보딩 일괄 — 분류 태그 · 용도/역할을 **한 번** 쓴다(1,000행이 1,000번 쓰지 않게). 검증은 setFleetTag · setFleetPurpose 와 같은 규칙.
 * @param {{key:string, tag?:string|null, purpose?:{apps?:string[], role?:string}|null}[]} items  tag/purpose 가 undefined 면 그 칸은 그대로 · purpose 안의 빈 apps · 빈 role 도 지금 값 그대로(purposePair = 지금 값이 있을 수 있는 쌍 행 — 읽기 순서와 같이 먼저 본다)
 * @returns {{ok:true, tags:number, purposes:number} | {ok:false, reason:string, index?:number}}
 */
export function setFleetTagsBatch(items = [], { by = '', knownApps = [], knownRoles = [] } = {}) {
  const tags = { ...loadFleetTags() };
  { const no = refused(); if (no) return no; }   // 70 ①
  const purposes = { ...purposesCache };
  let nt = 0; let np = 0;
  for (let i = 0; i < items.length; i += 1) {
    const it = items[i] || {};
    const k = String(it.key || '').trim().toLowerCase();
    if (!k || k.length > 128 || k === '__proto__' || k === 'constructor' || k === 'prototype') return { ok: false, reason: 'key 형식이 아닙니다.', index: i };
    if (it.tag !== undefined) {
      if (it.tag == null || it.tag === '' || it.tag === 'auto') delete tags[k];
      else if (VALID.has(it.tag)) tags[k] = it.tag;
      else return { ok: false, reason: `잘못된 tag: ${it.tag}`, index: i };
      nt += 1;
    }
    // 2차 재확인 G1: 서비스 태그를 전역 열쇠로 쓸 때 그 서버의 쌍 행(`<법인>|<키>`)을 지운다 — 읽기는 쌍 먼저라 남으면 새 값을 가린다(bmusage/purposeKey.js).
    if (it.purposeClear === true) { if (Object.hasOwn(purposes, k)) { delete purposes[k]; np += 1; } continue; }
    if (it.purpose !== undefined && it.purpose !== null) {
      const apps = Array.isArray(it.purpose.apps) && it.purpose.apps.length ? [...new Set(it.purpose.apps.map(String))] : null;
      if (apps && apps.some((a) => !PURPOSE_ID_RE.test(a) || !knownApps.includes(a))) return { ok: false, reason: '모르는 기능', index: i };
      const role = it.purpose.role ? String(it.purpose.role) : '';
      if (role && !knownRoles.includes(role)) return { ok: false, reason: '모르는 역할', index: i };
      // 69회차 R69M-1: 역할만 적은 행이 지금 용도를(용도만 적은 행이 지금 역할을) 지웠다 — CSV 의 빈칸은 '그대로' 다
      const cur = purposeAt(purposes, k, it.purposePair) || {};
      const apps1 = apps || (cur.apps?.length ? cur.apps : null); const role1 = role || cur.role || '';
      if (apps || role) { purposes[k] = { ...(apps1 ? { apps: apps1 } : {}), ...(role1 ? { role: role1 } : {}), by: String(by || '').slice(0, 64), at: Date.now() }; np += 1; }
    }
  }
  try { atomicWriteFileSync(FILE, JSON.stringify(fileBody(tags, purposes), null, 2)); }
  catch (e) { return { ok: false, reason: `저장 실패: ${e.message}` }; }
  cache = tags; purposesCache = purposes; cacheMtimeMs = fileMtimeMs();
  bumpFleetRev();
  return { ok: true, tags: nt, purposes: np };
}

/** 테스트/관리용 초기화. */
export function resetFleetTags() {
  cache = {};
  purposesCache = {};
  cacheMtimeMs = '';
  _file.resetRetry();
  try { if (fs.existsSync(FILE)) fs.unlinkSync(FILE); } catch { /* */ }
}

/**
 * 법인(DataCenter)별 iDRAC 스캔 대역 저장소 — 각 법인에 귀속된 iDRAC IP 대역과 그 대역 스캔에
 * 쓸 iDRAC 계정/비밀번호를 저장한다. 주기 스캐너(scanPoller)가 이 대역을 돌며 Dell iDRAC을
 * 자동 발견·등록(해당 법인으로 귀속 = '법인 DB')한다. iDRAC은 인증이 필요하므로 대역별
 * 계정/비밀번호를 함께 보관한다.
 *
 * ★ 한 법인에 서비스가 여러 개 존재하고 서비스별로 에이전트가 다를 수 있다. 따라서 저장 단위는
 *   '법인'이 아니라 '엔트리(id)'이며, 한 법인(datacenterId) 아래 여러 엔트리(서비스별 대역·계정·
 *   에이전트)를 둘 수 있다.
 *
 * 저장: CONFIG_DIR/idrac-scan-ranges.json (0600, 비밀번호 평문 — idrac.json과 동일 관례)
 *   { entries: { [id]: { datacenterId, service, ranges:string[], username, password, agent, enabled, mode, updatedAt, lastRun } } }
 *   - id     : 엔트리 고유키(UUID). 구버전 마이그레이션 시에는 datacenterId를 그대로 id로 승계.
 *   - service: 서비스명(라벨). 한 법인 내 여러 엔트리를 구분(빈 값 허용).
 *   - agent  : '' 또는 '__local__' = 중앙 포탈이 직접 스캔. 그 외 = 해당 에이전트에 위임.
 *   - mode   : 등록 모드(merge 기본).
 *   - ilo    : (v2.610, 선택) HPE iLO 계정 { username, password }. 있으면 같은 대역 스캔이 Dell iDRAC 과 HPE iLO 를
 *              **한 번에** 찾는다 — 서비스 루트(무인증)로 벤더를 가른 뒤 그 벤더 계정으로만 로그인한다. password 는
 *              secretVault 가 필드 이름(password)으로 봉인한다(중첩 객체도 대상). 없으면 예전과 같다.
 *   - (구버전 호환) 과거 법인별 저장(`{ datacenters: {[dcId]: e} }`)·vCenter별 저장(`{ vcenters: {...} }`)도 읽어들인다.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { atomicWriteFileSync } from '../util/atomicWrite.js';
import { keepLostSeals } from '../security/keepSealed.js';
import { openSecretsDeep, sealSecretsDeep } from '../security/secretVault.js'; // 자격증명 저장 방식(평문/암호화, v2.296) — 로드 시 복호·저장 시 봉인
import { accessMoved, dropCarriedSecrets } from '../util/secretCarry.js'; // v2.606 LEFT2606-02: 대역·엣지·계정이 바뀌면 저장 비밀번호 폐기
import { sameCoverage } from './iprange.js';
import { makeLoadError } from '../util/registryCore.js'; // 93회차 F3: 등록부 9개와 같은 읽기 판정(읽기 오류 ≠ 손상)

const FILE = path.join(config.configDir, 'idrac-scan-ranges.json');

let cache = null;
let cacheMtime = -1;
/**
 * 93회차 F3(재현 — 34회차 F4 · 결정 78 ① 의 형제): 예전 read() 는 읽기와 JSON.parse 를 catch 하나로 받아 **읽기 오류**(EACCES — root 가
 *   손으로 고친 0600 파일 · EIO · EISDIR)에도 원본(스캔 계정 · iLO 계정)을 `.corrupt.<시각>` 으로 옮겼고, 화면은 대역 0개 · 주기 스캔은 멈췄으며
 *   다음 저장이 새 파일을 만들었다. 이제 공용 판정(registryCore makeLoadError.read): 손상만 보존본으로 옮기고, 읽기 오류는 원본을 두고
 *   30초마다 다시 읽으며 그동안 사람 저장 · 삭제 · 라벨은 409 로 거절한다(실행 이력 lastRun 은 메모리 목록이 비어 쓰지 않는다).
 */
const loadErr = makeLoadError({ label: 'iDRAC 스캔 대역', file: FILE, mustOpen: true });   // 결정 D1(2026-12-17 · 사용자 선택 '표시만 추가'): 서비스 점검 '등록부·설정 파일' 행(표시 전용)
const WHAT = 'iDRAC 스캔 대역(idrac-scan-ranges.json)';
const parseRanges = (text) => {
  const j = JSON.parse(text);
  let entries;
  if (j && typeof j.entries === 'object' && j.entries) entries = j.entries; // 현행 포맷
  else if (j && typeof j.datacenters === 'object' && j.datacenters) entries = migrateLegacyMap(j.datacenters); // 구: 법인 키
  else if (j && typeof j.vcenters === 'object' && j.vcenters) entries = migrateLegacyMap(j.vcenters); // 구: vCenter 키
  else entries = {};
  return { entries: openSecretsDeep(entries) }; // v2.296 스캔 계정 복호(메모리 평문)
};
/** 93회차 F3: 읽기 오류 중의 쓰기 거절(409 결과) 또는 null — 로드를 먼저 한다. */
export function scanRangesWriteRefusal() { read(); return loadErr.writeRefusal(WHAT); }
/** 93회차 F3: 로드 오류(읽기 오류 · 손상) — 화면 · 진단용. 없으면 null. */
export function scanRangesLoadError() { read(); return loadErr.get(); }

// 구버전(법인/‌vCenter 키) 저장을 엔트리(id) 저장으로 승계. id는 기존 키(datacenterId)를 그대로 써
// 안정적으로 유지한다(기존 lastRun/설정 보존).
function migrateLegacyMap(map) {
  const entries = {};
  for (const [dcId, e] of Object.entries(map || {})) {
    if (!e || typeof e !== 'object') continue;
    entries[dcId] = {
      datacenterId: dcId,
      service: String(e.service || '').trim(),
      ranges: Array.isArray(e.ranges) ? e.ranges : [],
      username: e.username || '',
      password: e.password || '',
      agent: e.agent || '',
      enabled: e.enabled !== false,
      mode: e.mode || 'merge',
      updatedAt: e.updatedAt || null,
      lastRun: e.lastRun || null,
    };
  }
  return entries;
}

function read() {
  let mtime = -1;
  try { mtime = fs.statSync(FILE).mtimeMs; } catch { mtime = 0; }
  if (cache && mtime === cacheMtime && !loadErr.readPending()) return cache;
  // v2.322: 손상본 보존(스캔 계정 유실 방지 — loadErr.read 가 손상일 때만 preserveCorrupt) · 93회차 F3: 읽기 오류는 원본을 그대로 둔다.
  const r = loadErr.read(FILE, parseRanges);
  if (r.kind === 'ok') { cache = r.value; loadErr.clear(); }
  else cache = { entries: {} };   // missing · corrupt(보존본으로 옮김) · read-error(원본 그대로 — readPending 이라 다음 read() 가 다시 판정한다)
  cacheMtime = mtime;
  return cache;
}

const rangeKey = (r) => [...new Set((Array.isArray(r) ? r : []).map((x) => String(x).trim().toLowerCase()).filter(Boolean))].sort().join(',');
/** 비밀 칸 — 이어받아도 되는가는 대역 · 수행 엣지 · 계정(saveScanRanges 의 폐기 판정과 같다). 옛 포맷(법인 · vCenter 키)도 같은 항목이다. */
function* secretSlots(d) {
  for (const [id, e] of Object.entries(d?.entries || d?.datacenters || d?.vcenters || {})) {
    if (!e || typeof e !== 'object') continue; const at = `${rangeKey(e.ranges)}\n${e.agent ?? ''}`.toLowerCase();
    yield { id, same: `${at}\n${String(e.username ?? '').toLowerCase()}`, box: e, field: 'password' };
    if (e.ilo && typeof e.ilo === 'object') yield { id: `${id}\nilo`, same: `${at}\n${String(e.ilo.username ?? '').toLowerCase()}`, box: e.ilo, field: 'password' };
  }
}

/**
 * 저장. 실패하면 오류 문구를 돌려준다(성공이면 null).
 * ⚠ v2.583(감사 카탈로그 N3 — 실행으로 확인): 예전에는 실패를 콘솔에만 찍고 메모리 캐시는 이미 바꾼 뒤라 라우트가
 *   200 + 감사로그 'iDRAC 스캔 대역 저장' 을 남겼다 — 화면은 저장됐다고 말하고 **재시작하면 사라졌다**(v2.560
 *   clearHangs 와 같은 정직성 유형). 이제 디스크에 쓴 뒤에만 캐시를 바꾸고, 사용자 저장 경로는 실패를 400 으로 돌려준다.
 */
function write(data) {
  // 93회차 F3: 마지막 방어선 — 읽기 오류 중에는 원본(보존본도 없다)을 덮지 않는다(실행 이력 갱신 경로 포함).
  { const ref = loadErr.writeRefusal(WHAT); if (ref) return ref.reason; }
  try {
    atomicWriteFileSync(FILE, JSON.stringify(sealSecretsDeep(keepLostSeals(FILE, data, secretSlots)), null, 2), { mode: 0o600 }); // 암호화 모드면 password 봉인(복제 — cache 평문 유지) · 못 연 암호문은 그대로
    loadErr.clear();   // 93회차 F3: 저장이 성공했다 — 손상 표지(보존본으로 옮긴 뒤 관리자가 새로 만든 목록)를 내린다
    cache = data;
    try { cacheMtime = fs.statSync(FILE).mtimeMs; } catch { cacheMtime = -1; }
    return null;
  } catch (e) {
    console.error('[idrac-scan-ranges] 저장 실패:', e.message);
    cache = data; // 실행 이력(lastRun) 같은 내부 갱신은 메모리에라도 남긴다 — 사용자 저장 경로는 아래에서 되돌린다
    return e.message || String(e);
  }
}

const normRanges = (r) => (Array.isArray(r) ? r : String(r || '').split(/[\n,]/))
  .map((s) => String(s).trim()).filter(Boolean);

/** 비밀번호 제거 + hasPassword 노출(UI용). */
function redact(id, e) {
  const { password, ...rest } = e;
  const ilo = normIlo(rest.ilo);
  return {
    id,
    datacenterId: rest.datacenterId || '',
    service: rest.service || '',
    ranges: rest.ranges || [],
    username: rest.username || '',
    agent: rest.agent || '',
    dispatch: rest.dispatch === 'push' ? 'push' : 'poll', // 위임 전달 방식: poll(에이전트 폴링) | push(중앙→엣지 직접)
    enabled: rest.enabled !== false,
    mode: rest.mode || 'merge',
    updatedAt: rest.updatedAt || null,
    lastRun: rest.lastRun || null,
    hasPassword: Boolean(password),
    // v2.610: iLO 계정은 계정명과 '비밀번호 있음' 만(평문 미노출).
    iloUsername: ilo.username,
    iloHasPassword: Boolean(ilo.password),
    // v3.125(iDRAC 법인 전환 5-2): 관리 주체 '법인' 항목은 계정이 중앙에 없다 · handover = 넘겨주기 진행 상태(비밀 없음).
    ...(rest.managedBy === 'corp' ? { managedBy: 'corp', corpAgent: rest.corpAgent || '', corpRangeId: rest.corpRangeId || '', ...(rest.corpBy ? { corpBy: rest.corpBy } : {}), ...(rest.corpSwitchedAt ? { corpSwitchedAt: rest.corpSwitchedAt } : {}) } : {}),
    ...(rest.corpNew ? { corpNew: true } : {}),   // v3.127: 엣지가 스스로 등록한 대역 — 되돌려도 남고, 중앙에서 고쳐 저장하면 없어진다
    ...(rest.handover ? { handover: { ...rest.handover } } : {}),
    // holds = 넘겨받은 종류의 계정이 지금도 다 있는가(어느 종류인지는 밖으로 말하지 않는다)
    ...(rest.handed ? { handed: { copy: !!rest.handed.copy, holds: (rest.handed.kinds || []).length > 0 && rest.handed.kinds.every((k) => scanCredsOf(e)[k]) } } : {}),
  };
}

/** v2.610: 저장된 iLO 계정 정규화 — 항상 { username, password } 모양(빈 문자열 허용). */
function normIlo(v) {
  return { username: String(v?.username ?? '').trim(), password: typeof v?.password === 'string' ? v.password : '' };
}
/** v2.610: 스캔에 쓸 수 있는 계정이 하나라도 있는가(Dell 또는 iLO). */
function scanCredsOf(e) {
  const dell = Boolean(String(e?.username || '').trim() && String(e?.password || ''));
  const i = normIlo(e?.ilo);
  const ilo = Boolean(i.username && i.password);
  return { dell, ilo, any: dell || ilo, iloCred: ilo ? i : null };
}
/**
 * 폴러가 쓰는 실행 엔트리(비밀번호 포함). enabledScanRanges·수동 단건·법인 전체 스캔이 **같은 모양**을 쓰게 한다
 * (예전에는 세 곳이 각자 조립해 필드를 더할 때마다 한 곳씩 빠졌다).
 */
export function scanEntryRuntime(id, e) {
  const c = scanCredsOf(e);
  return {
    id,
    datacenterId: String(e.datacenterId || '').trim(),
    service: e.service || '',
    ranges: (e.ranges || []).filter(Boolean),
    username: c.dell ? String(e.username || '').trim() : '',
    password: c.dell ? (e.password || '') : '',
    ilo: c.iloCred,
    agent: String(e.agent || '').trim(),
    dispatch: e.dispatch === 'push' ? 'push' : 'poll',
    mode: e.mode || 'merge',
  };
}
/** v2.610: 스캔 가능 여부(대역 + 어느 한쪽 계정). 사유 문구는 호출부가 쓴다. v3.125: 법인 관리 대역은 중앙이 스캔하지 않는다. */
export function scanEntryReady(e) {
  if (e?.managedBy === 'corp') return false;
  return Boolean((e?.ranges || []).filter(Boolean).length) && scanCredsOf(e).any;
}

/** UI용 목록(비밀번호 마스킹). 법인→서비스 순 정렬. */
export function listScanRanges() {
  const map = read().entries || {};
  return Object.entries(map)
    .map(([id, e]) => redact(id, e))
    .sort((a, b) => (a.datacenterId || '').localeCompare(b.datacenterId || '') || (a.service || '').localeCompare(b.service || ''));
}

/** 폴러용 — 비밀번호 포함 원본(클론). enabled+ranges+username+password 있는 것만. */
export function enabledScanRanges() {
  const map = read().entries || {};
  const out = [];
  for (const [id, e] of Object.entries(map)) {
    if (e.enabled === false || e.managedBy === 'corp') continue;
    const ranges = (e.ranges || []).filter(Boolean);
    if (!ranges.length) continue;
    // 계정(iDRAC 또는 v2.610 iLO) 이 하나도 없으면 인증 불가 → 건너뜀(스캔 보류)
    if (!scanCredsOf(e).any) continue;
    out.push(scanEntryRuntime(id, e));
  }
  return out;
}

/** 단건 원본(비밀번호 포함) — 폴러/수동 스캔에서 사용. id로 조회. */
export function getScanRangeRaw(id) {
  const e = (read().entries || {})[String(id || '').trim()];
  return e ? structuredClone({ id: String(id).trim(), ...e }) : null;
}

/** 한 법인(datacenterId)에 속한 모든 엔트리 원본(비밀번호 포함). '법인 전체 스캔'용. */
export function scanRangesForDatacenter(datacenterId) {
  const id = String(datacenterId || '').trim();
  const map = read().entries || {};
  return Object.entries(map)
    .filter(([, e]) => String(e.datacenterId || '').trim() === id)
    .map(([eid, e]) => structuredClone({ id: eid, ...e }));
}

/** 대역 · 계정이 그대로인 저장 — 판(updatedAt)은 올리되 '지금 것으로 돈 스캔' 표지(lastRun.forUpdatedAt)는 따라 올린다(v3.128). */
const bump = (e, at = Date.now()) => ({ updatedAt: at, lastRun: e.lastRun && scannedAsIs(e) ? { ...e.lastRun, forUpdatedAt: at } : e.lastRun || null });
/** 두 판의 스캔 대상(주소 · 스캔 주체 · 계정)이 같은가 — 값은 비교에만 쓰고 저장하지 않는다. */
export function sameScanTarget(a, b) {
  const pick = (e) => { const i = normIlo(e.ilo); return JSON.stringify([rangeKey(e.ranges), e.agent || '', e.username || '', e.password || '', i.username, i.password]); };
  return !!a && !!b && pick(a) === pick(b);
}
/** 마지막 스캔이 지금 저장된 대역 · 계정으로 돈 것인가. 어느 판인지 적히지 않은 기록(옛 판)은 아니다. */
export const scannedAsIs = (e) => !!e?.lastRun && e.lastRun.forUpdatedAt === (e.updatedAt ?? null);

/**
 * v2.887(서비스 인벤토리 — 4차 검토 반증 7): 엔트리 **라벨(service)만** 바꾼다. saveScanRanges 를 쓰지 않는 이유 —
 *   그 함수는 모르는 id 에 새 엔트리를 만들고(빈 대역·계정) datacenterId 를 요청값으로 옮긴다. 여기서는
 *   ① 엔트리가 있어야 하고(없으면 404) ② 엔트리의 datacenterId 가 호출부가 준 값과 같아야 하며(법인 축 검사는 호출부)
 *   ③ 이미 라벨이 있으면 덮지 않는다(설계: '라벨 없는 엔트리에') ④ service 외 필드는 손대지 않는다 — 대역·계정·agent 가
 *   그대로라 접속처 변경 판정(secretCarry)이 비밀을 폐기하지 않는다. 라벨 상한은 saveScanRanges 와 같은 128자.
 * @returns {{ok:true}|{ok:false,status:number,reason:string}}
 */
export function setScanRangeLabel(id, label, { datacenterId = '' } = {}) {
  const key = String(id || '').trim();
  const svc = String(label ?? '').trim();
  if (!svc) return { ok: false, status: 400, reason: '라벨이 비어 있습니다.' };
  if (svc.length > 128 || [...svc].some((c) => c.charCodeAt(0) < 32)) return { ok: false, status: 400, reason: '라벨은 128자 이하이고 제어 문자를 쓸 수 없습니다.' };
  const cur = read();
  { const ref = loadErr.writeRefusal(WHAT); if (ref) return ref; }   // 93회차 F3: 읽기 오류면 404 보다 먼저 409
  const e = (cur.entries || {})[key];
  if (!e) return { ok: false, status: 404, reason: '스캔 엔트리를 찾지 못했습니다.' };
  if (String(e.datacenterId || '').trim() !== String(datacenterId || '').trim()) return { ok: false, status: 403, reason: '이 엔트리는 다른 DataCenter 소속입니다.' };
  if (e.managedBy === 'corp') return corpLocked();
  if (e.handover && e.handover.state !== 'failed') return { ok: false, status: 409, code: 'switching', reason: '법인 관리로 전환 중인 대역입니다 — 전환이 끝난 뒤 법인 포탈에서 이름을 넣으세요.' };
  if (String(e.service || '').trim()) return { ok: false, status: 409, reason: `이미 라벨('${String(e.service).slice(0, 40)}')이 있습니다 — 대역 관리 화면에서 바꾸십시오.` };
  const data = structuredClone(cur);
  data.entries[key] = { ...data.entries[key], service: svc, ...bump(data.entries[key]), ...(e.handed?.req ? { handed: { ...e.handed, copy: undefined } } : {}) };
  const err = write(data);
  if (err) { cache = cur; return { ok: false, status: 500, reason: `저장 실패: ${String(err).slice(0, 120)}` }; }
  return { ok: true };
}

/**
 * 저장/수정. body: { id?, datacenterId, service?, ranges?, username?, password?, agent?, enabled?, mode? }.
 * id가 있고 기존에 존재하면 수정, 없으면 새 엔트리 생성(UUID 발급). 비밀번호는 빈 문자열이면 기존 유지.
 */
export function saveScanRanges(body = {}) {
  const dcId = String(body.datacenterId || '').trim();
  if (!dcId) return { ok: false, reason: 'datacenterId(법인)가 필요합니다.' };
  if (dcId.length > 128 || [...dcId].some((c) => c.charCodeAt(0) < 32)) return { ok: false, reason: 'datacenterId에 사용할 수 없는 문자가 있습니다.' };
  const service = String(body.service || '').trim();
  if (service.length > 128 || [...service].some((c) => c.charCodeAt(0) < 32)) return { ok: false, reason: '서비스명에 사용할 수 없는 문자가 있습니다.' };
  const data = read();
  // 93회차 F3: 읽기 오류면 빈 목록 위에 '새 엔트리' 를 만들지 않는다(id 를 준 수정도 새 UUID 로 둔갑했다) — 409.
  { const ref = loadErr.writeRefusal(WHAT); if (ref) return ref; }
  const id = String(body.id || '').trim() && data.entries[String(body.id).trim()] ? String(body.id).trim() : crypto.randomUUID();
  if (data.entries[id]?.managedBy === 'corp') return corpLocked();
  const cur = data.entries[id] || { datacenterId: dcId, service: '', ranges: [], username: '', password: '', agent: '', dispatch: 'poll', enabled: true, mode: 'merge' };
  const next = {
    datacenterId: dcId,
    service: body.service !== undefined ? service : (cur.service || ''),
    ranges: body.ranges !== undefined ? normRanges(body.ranges) : (cur.ranges || []),
    username: body.username !== undefined ? String(body.username || '').trim() : (cur.username || ''),
    // 빈 비밀번호는 기존 유지(편집 시 비번 재입력 강요하지 않음).
    password: (body.password != null && body.password !== '') ? String(body.password) : (cur.password || ''),
    agent: body.agent !== undefined ? String(body.agent || '').trim() : (cur.agent || ''),
    dispatch: body.dispatch !== undefined ? (body.dispatch === 'push' ? 'push' : 'poll') : (cur.dispatch === 'push' ? 'push' : 'poll'),
    enabled: body.enabled !== undefined ? body.enabled !== false : (cur.enabled !== false),
    mode: body.mode !== undefined ? (['merge', 'replace-datacenter'].includes(body.mode) ? body.mode : 'merge') : (cur.mode || 'merge'),
    updatedAt: Date.now(),
    lastRun: cur.lastRun || null, // 실행 이력은 보존
    ...(cur.handed?.req ? { handed: { ...cur.handed, copy: undefined } } : {}),   // v3.125(엣지): 사람이 고쳤으면 '중앙이 넣어 준 그대로' 가 아니다
    // v3.125: 넘겨주는 중에 중앙 항목을 고치면 엣지가 받은 것과 달라진다 — 넘겨주기를 취소한다(아무것도 지우지 않는다).
    ...(cur.handover ? { handover: cur.handover.state === 'failed' ? cur.handover : { ...cur.handover, state: 'failed', edited: true, reason: '중앙에서 이 대역을 고쳐 전환을 취소했습니다' } } : {}),
  };
  // v2.610: HPE iLO 계정(선택). iloUsername 을 보내면 갱신, 빈 iloPassword 는 기존 유지(Dell 비밀번호와 같은 규칙).
  //   iloClear:true 면 iLO 계정을 지운다(이후 이 대역의 HPE 는 예전처럼 '미지원 서버' 로 남는다).
  const curIlo = normIlo(cur.ilo);
  if (body.iloClear === true) {
    next.ilo = { username: '', password: '' };
  } else {
    const iu = body.iloUsername !== undefined ? String(body.iloUsername || '').trim() : curIlo.username;
    if (iu.length > 128 || [...iu].some((c) => c.charCodeAt(0) < 32)) return { ok: false, reason: 'iLO 계정에 사용할 수 없는 문자가 있습니다.' };
    const ip = (body.iloPassword != null && body.iloPassword !== '') ? String(body.iloPassword) : curIlo.password;
    next.ilo = { username: iu, password: iu ? ip : '' };   // 계정을 비우면 비밀번호도 버린다(쓸 수 없는 비밀을 쌓지 않는다)
  }
  // v2.606 LEFT2606-02: 스캔의 '접속 대상' 은 ranges 다 — 대역(정규화 집합)·수행 엣지(agent)·계정이 바뀌었는데
  //   새 비밀번호가 없으면 저장 비밀번호를 승계하지 않는다(v2.503 S-2 secretCarry 규약. 예전에는 대역만 바꿔 저장하면
  //   다음 스캔이 새 대역의 Redfish 응답 호스트마다 저장 iDRAC 비밀번호를 보냈다). 대역 '추가' 도 대상이다 —
  //   추가된 대역이 곧 새 접속처다. 폐기 사실은 응답 droppedSecrets·skipped 로 밝힌다(조용히 버리지 않는다).
  const existed = Boolean(data.entries[id]);
  const moved = existed && (
    rangeKey(cur.ranges) !== rangeKey(next.ranges)
    || accessMoved({ agent: cur.agent || '', username: cur.username || '' }, { agent: next.agent, username: next.username }, ['agent', 'username']));
  const droppedSecrets = (moved && cur.password) ? dropCarriedSecrets(next, body, ['password']) : [];
  // 스키마(빈 문자열 = 비밀번호 없음)는 유지. v2.611 정정(감사 RECENT2611-02): 예전 주석은 'enabledScanRanges 가 스캔을 보류한다'
  //   였지만 iLO 계정이 남아 있으면 그 대역은 계속 스캔된다(Dell 만 보류). 안내 문구는 아래 holdText 가 계정 상태로 가른다.
  if (droppedSecrets.length) next.password = '';
  // v2.610: iLO 비밀번호도 같은 규칙 — 대역·엣지·**iLO 계정명**이 바뀌었는데 새 iLO 비밀번호가 없으면 승계하지 않는다.
  const iloMoved = existed && (rangeKey(cur.ranges) !== rangeKey(next.ranges)
    || accessMoved({ agent: cur.agent || '', username: curIlo.username }, { agent: next.agent, username: next.ilo.username }, ['agent', 'username']));
  const iloNewPw = body.iloPassword != null && body.iloPassword !== '';
  if (iloMoved && curIlo.password && !iloNewPw && next.ilo.password) {
    next.ilo = { ...next.ilo, password: '' };
    droppedSecrets.push('iloPassword');
  }
  if (existed && sameScanTarget(cur, next)) next.lastRun = bump(cur, next.updatedAt).lastRun;
  else if (next.lastRun?.forUpdatedAt !== undefined) { const { forUpdatedAt: _f, ...run } = next.lastRun; next.lastRun = run; }   // 같은 1ms 안의 저장이어도 옛 대역 · 계정의 스캔이 '지금 것' 으로 남지 않게
  const prevEntries = data.entries;
  data.entries = { ...data.entries, [id]: next };
  const err = write(data);
  if (err) { cache = { ...data, entries: prevEntries }; return { ok: false, reason: `저장 실패(디스크에 쓰지 못해 반영하지 않았습니다): ${err}` }; }
  const out = { ok: true, ...redact(id, next) };
  if (droppedSecrets.length) {
    out.droppedSecrets = droppedSecrets;
    out.skipped = [];
    const hold = scanHoldText(next);
    if (droppedSecrets.includes('password')) out.skipped.push({ field: 'password', reason: `스캔 대역·수행 엣지·계정이 바뀌어 저장된 비밀번호를 폐기했습니다 — 새 대역에 보낼 비밀번호를 다시 입력하세요(${hold}).` });
    if (droppedSecrets.includes('iloPassword')) out.skipped.push({ field: 'iloPassword', reason: `스캔 대역·수행 엣지·iLO 계정이 바뀌어 저장된 iLO 비밀번호를 폐기했습니다 — iLO 비밀번호를 다시 입력하세요(${hold}).` });
  }
  return out;
}

/**
 * v2.611(감사 RECENT2611-02): 비밀번호 폐기 뒤 '무엇이 보류되고 무엇이 계속되는가'(순수). 예전에는 Dell 비밀번호를 버리면
 *   무조건 '이 항목의 스캔은 보류됩니다' 라고 했는데, iLO 계정이 남아 있으면 enabledScanRanges 가 그 대역을 계속 스캔한다
 *   (거짓 안내). 계정 상태로 가른다. 웹 `views/idrac/scanRunText.js scanHoldNote` 가 같은 판정이다.
 */
export function scanHoldText(e) {
  const c = scanCredsOf(e);
  if (c.dell && c.ilo) return '입력 전에도 두 계정으로 스캔은 계속됩니다';
  if (c.ilo) return '입력 전까지 Dell(iDRAC) 스캔은 보류되고, HPE(iLO) 스캔은 계속됩니다';
  if (c.dell) return '입력 전까지 HPE(iLO) 스캔은 보류되고, Dell(iDRAC) 스캔은 계속됩니다';
  return '입력 전까지 이 항목의 스캔은 보류됩니다';
}

/** v3.125: 법인 관리 항목은 법인 포탈에서만 고친다(항목별 주인 — docs/design/corp-federation-idrac). */
function corpLocked() {
  return { ok: false, status: 409, code: 'corp-locked', reason: '법인 관리 대역입니다 — 대역 · 계정은 법인 포탈(엣지)에서 고칩니다. 중앙에서 다시 관리하려면 법인 대역 대조에서 ‘중앙 관리로 되돌림’ 을 하세요.' };
}

/**
 * v3.125: 중앙 전환 절차(central/idracCorp.js)의 여러 항목 한 번에 고치기 — 디스크에 쓴 뒤에만 반영한다. fn 은 항목 표(얕은 사본)를 고친다.
 * @returns {string|null} 오류 문구(성공이면 null)
 */
export function updateScanRangeEntries(fn) {
  const cur = read();
  { const ref = loadErr.writeRefusal(WHAT); if (ref) return ref.reason; }
  const entries = { ...cur.entries };
  fn(entries);
  const err = write({ ...cur, entries });
  if (err) cache = cur;
  return err;
}

/**
 * v3.125(엣지 쪽): 중앙이 한 번 넘겨준 대역을 자기 저장소에 넣는다. 법인이 같은 대역을 이미 등록했으면 그 항목이 주인이다(법인 계정을 덮지 않는다).
 *   id 는 중앙 id 를 그대로 쓴다 — 위임 스캔이 등록한 서버의 scanRangeId 와 이어지고, 다시 넘겨받아도 항목이 늘지 않는다.
 * @returns {{ok:true, edgeId:string, existing:boolean, filled:number}|{ok:false, reason:string}}
 */
export function saveHandedRange(h) {
  const id = typeof h?.id === 'string' ? h.id.trim() : '';
  const str = (v, n) => (typeof v === 'string' && v.length <= n && ![...v].some((c) => c.charCodeAt(0) < 32) ? v : null);
  const dc = str(h?.datacenterId, 128); const service = str(h?.service, 128); const user = str(h?.username, 128); const iu = str(h?.iloUsername, 128);
  const ranges = Array.isArray(h?.ranges) && h.ranges.length <= 10_000 && h.ranges.every((r) => typeof r === 'string') ? normRanges(h.ranges) : [];
  if (!id || id.length > 128 || ['__proto__', 'constructor', 'prototype'].includes(id) || !dc || service == null || user == null || iu == null || !ranges.length || typeof h.password !== 'string' || typeof h.iloPassword !== 'string') return { ok: false, reason: '넘겨받은 대역의 형식이 맞지 않습니다' };
  const cur = read();
  { const ref = loadErr.writeRefusal(WHAT); if (ref) return { ok: false, reason: '엣지의 스캔 대역 파일을 읽지 못했습니다' }; }
  const req = str(h.reqId, 64); if (!req) return { ok: false, reason: '넘겨받은 대역의 형식이 맞지 않습니다' };
  const given = { username: user, password: h.password, ilo: { username: iu, password: iu ? h.iloPassword : '' } };
  const give = scanCredsOf(given);
  if (!give.any) return { ok: false, reason: '넘겨받은 대역에 쓸 수 있는 계정이 없습니다' };
  const isLocal = (e) => { const a = String(e?.agent || '').trim(); return !a || a === '__local__'; };
  const same = (e) => isLocal(e) && sameCoverage(e?.ranges, ranges);
  // 중앙에 지금 있는 모든 항목 번호(모르면 null). 넘겨받은 자리는 그 번호(from)의 것이다 — 중앙에 살아 있는 다른 항목의 자리는 주소가 같아도 쓰지 않는다(덮거나 나눠 쓰면 어느 한쪽의 계정이 사라진다).
  const known = Array.isArray(h.ids) ? new Set(h.ids.map(String)) : null;
  const gone = (e) => !!e.handed?.from && e.handed.from !== id && !!known && !known.has(e.handed.from);
  const free = (e) => !e.handed || e.handed.from === id || gone(e);
  const ids = Object.keys(cur.entries); const mine = ids.find((k) => cur.entries[k].handed?.from === id) || null; const own = mine ? cur.entries[mine] : null;
  // 자리: ① 전에 이 항목으로 넘겨받은 자리(번호가 아니라 from 으로 찾는다 — 엣지에 우연히 같은 번호의 남의 항목이 있을 수 있다) ② 법인이 등록한 같은 대역 ③ 새 항목. 중앙에서 없어진 번호의 사본(그대로인 것)은 같은 대역이면 치운다(옛 계정으로 계속 스캔하지 않게).
  const slot = own ? (own.handed.copy || same(own) ? mine : null) : ids.find((k) => !cur.entries[k].handed?.copy && free(cur.entries[k]) && same(cur.entries[k])) || (Object.hasOwn(cur.entries, id) ? crypto.randomUUID() : id);
  const stale = ids.filter((k) => k !== slot && cur.entries[k].handed?.copy && gone(cur.entries[k]) && same(cur.entries[k]));
  if (!slot) return { ok: false, reason: '이 대역은 엣지에서 이미 고쳐 중앙 대역과 다릅니다 — 어느 쪽이 맞는지 먼저 맞추세요' };
  const e = Object.hasOwn(cur.entries, slot) ? cur.entries[slot] : null;
  const corps = !!e && !e.handed?.copy;   // 법인 것 — 대역 · 이름 · 계정을 덮지 않고, 비어 있는 종류(Dell · iLO)의 계정만 채운다
  if (corps && e.enabled === false) return { ok: false, reason: '엣지에 같은 대역이 꺼진 채로 있습니다' };
  const has = scanCredsOf(e);
  // 법인이 계정 이름만 바꾸고 비밀번호를 아직 안 넣은 상태 — 이름을 말없이 되돌리지 않는다.
  if (corps && ((give.dell && !has.dell && e.username && e.username !== user) || (give.ilo && !has.ilo && e.ilo?.username && e.ilo.username !== iu))) return { ok: false, reason: '엣지의 같은 대역에 다른 계정 이름이 비밀번호 없이 적혀 있습니다 — 법인 포탈에서 먼저 정리하세요' };
  const put = { dell: give.dell && !(corps && has.dell), ilo: give.ilo && !(corps && has.ilo) };
  // 사본을 새로 넘겨받을 때도 이번에 오지 않은 종류의 계정은 지우지 않는다 — 중앙에는 이미 없을 수 있다. 다만 대역이 달라졌으면 옛 비밀번호를 새 주소로 보내지 않는다(secretCarry 와 같은 규칙).
  const keep = e && same(e) ? e : null;
  const next = {
    ...(corps ? e : { datacenterId: dc, service: service || e?.service || '', ranges, username: keep?.username || '', password: keep?.password || '', ...(keep?.ilo ? { ilo: keep.ilo } : {}), agent: '', dispatch: 'poll', enabled: true, mode: h.mode === 'replace-datacenter' ? 'replace-datacenter' : 'merge', lastRun: null }),
    ...(put.dell ? { username: user, password: h.password } : {}), ...(put.ilo ? { ilo: given.ilo } : {}),
    updatedAt: Date.now(), handed: { req, from: id, kinds: [...(give.dell ? ['dell'] : []), ...(give.ilo ? ['ilo'] : [])], ...(corps ? {} : { copy: true }) },   // req = 이 넘겨주기 뒤에 돈 스캔인지 알아보는 번호 · copy = 중앙이 넣어 준 그대로(사람이 고치면 떨어진다)
  };
  // 치우는 사본에만 남은 종류의 계정은 옮겨 둔다(중앙에는 이미 없을 수 있다).
  for (const k of stale) {
    const o = scanCredsOf(cur.entries[k]); const n = scanCredsOf(next);
    if (o.dell && !n.dell && !next.username) { next.username = cur.entries[k].username; next.password = cur.entries[k].password; }
    if (o.ilo && !n.ilo && !next.ilo?.username) next.ilo = { ...cur.entries[k].ilo };
  }
  const err = updateScanRangeEntries((entries) => { entries[slot] = next; for (const k of stale) delete entries[k]; });
  if (err) return { ok: false, reason: '엣지의 스캔 대역 파일에 저장하지 못했습니다' };
  return { ok: true, edgeId: slot, existing: corps, filled: corps ? Number(put.dell) + Number(put.ilo) : 0, ...(stale.length ? { replaced: stale.length } : {}) };
}

/** 삭제. id로 삭제. */
export function removeScanRanges(id) {
  const key = String(id || '').trim();
  const data = read();
  { const ref = loadErr.writeRefusal(WHAT); if (ref) return ref; }   // 93회차 F3: 읽기 오류면 '없는 항목' 404 보다 먼저 409
  if (!data.entries[key]) return { ok: false, reason: '없는 항목' };
  if (data.entries[key].managedBy === 'corp') return corpLocked();
  const rest = { ...data.entries };
  delete rest[key];
  const err = write({ ...data, entries: rest });
  if (err) { cache = data; return { ok: false, reason: `삭제 실패(디스크에 쓰지 못해 반영하지 않았습니다): ${err}` }; }
  return { ok: true };
}

/**
 * 마지막으로 '어느 엔트리든' 스캔이 실행된 시각(ms). 없으면 0.
 * 재시작(업그레이드) 후 '아직 주기가 안 됐으면 스캔을 앞당기지 않기' 위한 기준값.
 */
export function lastScanCycleAt() {
  const map = read().entries || {};
  let max = 0;
  for (const e of Object.values(map)) {
    if (e?.managedBy === 'corp' || e?.lastRun?.fromEdge) continue;   // v3.125: 엣지가 한 스캔은 중앙 주기가 아니다
    const at = e?.lastRun?.at;
    if (typeof at === 'number' && at > max) max = at;
  }
  return max;
}

/** 폴러가 실행 결과를 기록(per-엔트리 lastRun). 저장 충돌 없이 lastRun만 갱신. */
export function recordScanRangeRun(id, run) {
  const key = String(id || '').trim();
  const data = read();
  const cur = data.entries[key];
  if (!cur || (cur.managedBy === 'corp')) return; // 도중에 삭제됐으면 무시 · v3.125: 법인 관리로 바뀌었으면 최근 결과의 주인은 엣지다
  data.entries = { ...data.entries, [key]: { ...cur, lastRun: { at: Date.now(), ...run } } };
  write(data);
}

/**
 * 위임 스캔의 **결과**를 그 대역 엔트리에 반영한다(v2.441).
 *
 * 왜 필요했나: 위임(에이전트/PUSH) 스캔은 폴러가 **잡을 던진 시점**에만 lastRun 을 남겼고
 * (`delegated:true, found:null`), 나중에 에이전트가 결과를 회신하면 스캔 로그(phase=result)에만
 * 적재하고 이 엔트리는 갱신하지 않았다. 그래서 '법인별 iDRAC 장비 스캔' 표의 '최근 결과' 열이
 * 19개 법인 대부분에서 영원히 `위임(AZ) · 시각` 으로만 보이고 **몇 대를 찾았는지·성공했는지**
 * 알 수 없었다(사용자 지적). 회신 시 reqId 로 짝을 찾아 실제 수치를 채운다.
 *
 * 짝 맞춤은 lastRun.reqId — 던질 때 함께 저장한다. 이후 같은 엔트리를 다시 스캔하면 reqId 가
 * 새 값으로 덮이므로, 늦게 도착한 옛 결과가 새 실행을 덮어쓰지 않는다.
 * @returns {boolean} 반영했으면 true
 */
export function recordScanRangeRunByReqId(reqId, run) {
  const rid = String(reqId || '').trim();
  if (!rid) return false;
  const data = read();
  const hit = Object.entries(data.entries).find(([, e]) => String(e?.lastRun?.reqId || '') === rid);
  if (!hit) return false;
  const [key, cur] = hit;
  // 던질 때 남긴 값(agent/dispatch/reqId/dispatchedAt)은 유지하고 결과 수치만 덮는다.
  data.entries = { ...data.entries, [key]: { ...cur, lastRun: { ...cur.lastRun, ...run, at: Date.now() } } };
  write(data);
  return true;
}

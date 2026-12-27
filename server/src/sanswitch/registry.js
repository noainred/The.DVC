/**
 * sanswitch/registry.js — SAN 스위치 등록부(v2.410).
 *
 * 장비는 **중앙 포탈에서 등록**하고 수집 주체(agent)를 지정한다:
 *   agent '' = 중앙이 직접 수집 · agent '<엣지명>' = 그 엣지가 수집.
 * 엣지는 자기 몫을 config pull(agent/sanSwitchConfigPull.js)로 받아 pulled:true 로 반영한다
 * (스토리지 모니터링과 완전히 같은 위임 축 — 중앙은 엣지에 명령을 밀어넣을 수 없다).
 *
 * 보안(server/CLAUDE.md — 스토리지 등록부와 동일한 불변조건. 되돌리지 말 것):
 *  - password 는 secretVault 봉인 대상('sanswitch-devices.json' 을 SECRET_FILES 에 등록).
 *  - 원자적 쓰기 + 로드 손상 시 preserveCorrupt(빈 목록 저장이 전 자격증명을 지우는 사고 방지).
 *  - host 는 형식 화이트리스트 + ssrfBlockReason(링크로컬/루프백/우회표기 차단, RFC1918 허용).
 *  - **host 변경 시 저장 비밀번호를 이월하지 않는다**(uagmon M3) — host 바꿔치기로 자격증명이
 *    공격자 서버로 선제 전송되는 경로 차단.
 */

import path from 'node:path';
import { config } from '../config.js';
import { atomicWriteFileSync } from '../util/atomicWrite.js';
import { makeLoadError, filterObjectElements, devicesForThisNode as coreDevicesForThisNode, devicesForAgent as coreDevicesForAgent, splitForPull } from '../util/registryCore.js'; // v2.613 PERSIST2613-04
import { openSecretsDeep, sealSecretsDeep } from '../security/secretVault.js';
import { keepLostSeals } from '../security/keepSealed.js';
import { ssrfBlockReason } from '../collector/registry.js';
import { isKnownType, isImplementedType, normalizeCollectMethod } from './types.js';
import { accessMoved, dropCarriedSecrets } from '../util/secretCarry.js'; // v2.607 SEC2607-07
import { pushAll } from '../util/pushAll.js';
import { sanAuthGuard } from './authGuard.js';
import { releaseMovedStops } from '../util/authGuard.js';
import { fileUndoPoint } from '../util/fileUndo.js';

const FILE = path.join(config.configDir, 'sanswitch-devices.json');
const MAX_DEVICES = 300;
const RE_HOST = /^[A-Za-z0-9][A-Za-z0-9._-]{0,253}$/;
const RE_NAME = /^[^<>"']{1,64}$/;

let _db = null;

/**
 * v2.612 LEFT2612-01: 등록부 파일을 읽지 못했으면(손상 → preserveCorrupt) 그 사실을 기억한다. 설정 pull 라우트
 *   (routes/central.js)가 이 값을 보고 503 으로 답한다 — 빈 목록을 ok:true 로 내려보내면 엣지가 장비 목록·스냅샷을
 *   통째로 지운다. 다음 저장이 성공하면 풀린다(그때부터는 관리자가 다시 만든 목록이 진실이다).
 */
// v2.613 PERSIST2613-04 · DEPS2613-04: 손상 보존본 판정(corruptOnlyReason)·로드 오류 상태·원소 필터·법인 축 판정은 util/registryCore.js 하나다
//   (등록부 5벌이 같은 12줄을 복사해 들고 있었고 이미 갈라져 있었다 — 원소 null 하나에 listDevices 가 매 호출 TypeError).
const loadErr = makeLoadError({ label: 'SAN 스위치 등록부', file: FILE, mustOpen: true });   // 결정(76~105 남긴 것 · 2026-11-20) A1: 서비스 점검 '장비 등록부 파일' 행(표시 전용)
export function registryLoadError() { load(); return loadErr.get(); }

// 결정(78 남긴 것 ①): parse 실패(형식 · 복호 포함 — 예전 try 블록과 같은 범위)만 손상이다.
const parseDb = (text) => {
  const raw = JSON.parse(text);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('형식 오류'); // JSON null·배열은 손상(v2.601 규약 — cvp 와 같게)
  const p = openSecretsDeep(raw);
  return { devices: filterObjectElements(p.devices).list }; // v2.613 PERSIST2613-04: 객체 원소만(null 원소가 listDevices 의 구조분해를 죽였다)
};
const WHAT = 'SAN 스위치 등록부(sanswitch-devices.json)';
function load() {
  if (_db && !loadErr.readPending()) return _db;
  // 손상 원본 보존(사유 포함) — 빈 목록 저장이 전 장비 자격증명을 지우는 사고 방지(loadErr.read 가 preserveCorrupt 한다).
  // 결정(78 남긴 것 ①): 읽기 오류(EACCES · EIO · EISDIR)는 손상이 아니다 — 원본을 그대로 두고 · 이 빈 값을 캐시로 믿지 않고(30초마다 다시 읽음) · 쓰기를 거절한다.
  const r = loadErr.read(FILE, parseDb);
  if (r.kind === 'ok') { _db = r.value; return _db; }
  loadErr.checkCorruptOnly(FILE);
  _db = { devices: [] };
  return _db;
}
/** 결정(78 남긴 것 ①): 읽기 오류 중의 쓰기 거절(409) 또는 null — 로드를 먼저 한다. */
export function registryWriteRefusal() { load(); return loadErr.writeRefusal(WHAT); }
/** 결정(78 남긴 것 ①): 거절이면 던진다(status 409 · code 'registry-unreadable') — 던지는 저장 함수(saveDevice)의 규약에 맞춘다. */
function assertWritable() { load(); loadErr.assertWritable(WHAT); }

/** 비밀 칸 — 이어받아도 되는가는 접속처와 계정(sanAccessMoved 와 같은 생각). */
function* secretSlots(d) { for (const x of Array.isArray(d?.devices) ? d.devices : []) if (x && typeof x === 'object') yield { id: String(x.id), same: `${x.host ?? ''}\n${x.username ?? ''}`.toLowerCase(), box: x, field: 'password' }; }
function persist(devices = load().devices) {
  loadErr.assertWritable(WHAT); // 결정(78 남긴 것 ①): 마지막 방어선 — 어느 경로(엣지 pull · 시드)도 읽기 오류 중에 원본을 덮지 않는다(던진다)
  const before = _db?.devices;   // 쓰기 전 목록 — 호출부는 쓰기가 끝난 뒤에 메모리를 바꾼다
  atomicWriteFileSync(FILE, JSON.stringify(sealSecretsDeep(keepLostSeals(FILE, { version: 1, devices }, secretSlots)), null, 2), { mode: 0o600 });
  loadErr.clear(); // v2.612 LEFT2612-01
  releaseMovedStops(sanAuthGuard, before, devices, sanAccessMoved);   // 접속처를 고친 스위치는 인증 정지를 한 번 푼다(util/authGuard.js '접속처를 고치면')
}

/** 목록 — 비밀번호는 절대 반환하지 않는다(hasPassword 불리언만). */
export function listDevices() {
  return load().devices.map(({ password, ...d }) => ({ ...d, hasPassword: !!password }));
}
export function getDeviceWithSecret(id) { return load().devices.find((d) => d.id === id) || null; }

/** 입력 검증(순수 — 저장하지 않음). 오류면 사유 문자열, 정상이면 null. */
export function deviceInputIssue(input = {}) {
  const type = String(input.type || '').trim();
  if (!isKnownType(type)) return `알 수 없는 스위치 타입: ${type}`;
  if (!isImplementedType(type)) return `'${type}' 수집기는 아직 미구현입니다(카탈로그의 '예정' 타입 — 등록은 구현 후에).`;
  if (!RE_NAME.test(String(input.name || '').trim())) return '표시명 형식 오류(1~64자, <>"\' 금지)';
  const host = String(input.host || '').trim();
  if (!RE_HOST.test(host)) return 'host 형식 오류 — IP/호스트명만(공백·특수문자·선행 - 불가)';
  const ssrf = ssrfBlockReason(`https://${host}`);
  if (ssrf) return `host 차단: ${ssrf}`;
  if (!String(input.username || '').trim()) return '접속 계정을 입력하세요.';
  // 제어문자 비밀번호 거부(스토리지 등록부와 동일) — 값이 오류 메시지에 실려 유출되는 경로 차단.
  if (/[\x00-\x1f\x7f]/.test(String(input.password ?? ''))) return '비밀번호에 제어문자(개행·탭 등)가 포함되어 있습니다 — 붙여넣기 내용을 확인하세요.'; // eslint-disable-line no-control-regex
  // vfId 는 SSH 수집기가 `setcontext <vfId>;` 로 CLI 에 삽입한다 — 정수(1..128) 또는 빈 값만(셸 조립 불변조건).
  if (input.vfId != null && input.vfId !== '' && !(/^\d{1,3}$/.test(String(input.vfId).trim()) && Number(input.vfId) >= 1 && Number(input.vfId) <= 128)) return 'Virtual Fabric ID 는 1~128 정수만 가능합니다.';
  for (const k of ['sshPort', 'httpsPort']) {
    if (input[k] != null && input[k] !== '' && !(/^\d{1,5}$/.test(String(input[k]).trim()) && Number(input[k]) >= 1 && Number(input[k]) <= 65535)) return `${k} 는 1~65535 정수만 가능합니다.`;
  }
  return null;
}

/** 저장·테스트 공용 정규화(순수) — 검증 통과 입력을 수집기가 기대하는 타입으로 굳힌다(문자열 vfId 가 CLI 에 그대로 가지 않게). */
export function normalizeDeviceInput(input = {}) {
  return {
    ...input,
    type: String(input.type || '').trim(),
    name: String(input.name || '').trim(),
    host: String(input.host || '').trim(),
    username: String(input.username || '').trim(),
    collectMethod: normalizeCollectMethod(String(input.type || '').trim(), String(input.collectMethod || '')),
    sshPort: Math.max(1, Math.min(65535, Math.floor(Number(input.sshPort)) || 22)),
    httpsPort: Math.max(1, Math.min(65535, Math.floor(Number(input.httpsPort)) || 443)),
    vfId: input.vfId === '' || input.vfId == null ? null : Math.max(1, Math.min(128, Math.floor(Number(input.vfId)) || 128)),
  };
}

/**
 * 저장된 장비(`existing`)와 입력(`input`)의 **접속처가 바뀌었는가**(순수) — 바뀌었으면 저장 비밀번호를 승계하지 않는다.
 * v2.607(감사 SEC2607-07·LEFT2607-06): host·username·SSH 포트·REST 포트. agent(수집 엣지) 변경은 승계한다(위임 수집에 필요, 장비는 같다).
 *   포트는 그 포트를 **이전·새 수집 방식이 둘 다 쓸 때만** 비교한다(CSV 내보내기는 REST 가 아니면 httpsPort 를 비운다 —
 *   bulk.js — 쓰지 않는 포트의 기본값 복원으로 비밀을 버리면 거짓 폐기다).
 * v2.770(점검 R5-E3-4): 저장(`saveDevice`)과 연결 테스트(`POST /tools/sanswitch/test`)가 **이 함수 하나**를 쓴다 — 테스트가 host 만
 *   비교해 같은 host 에 계정·포트·수집 방식을 바꿔 테스트하면 저장 비밀번호가 다른 계정/포트로 시도됐다(계정 잠금·다른 서비스로 전송).
 */
export function sanAccessMoved(existing, input = {}) {
  if (!existing) return false;
  const newMethod = normalizeCollectMethod(String(input.type || '').trim(), String(input.collectMethod || ''));
  const oldRest = existing.collectMethod === 'rest'; const newRest = newMethod === 'rest';
  const bothSsh = !oldRest && !newRest; const bothRest = oldRest && newRest;
  return accessMoved(
    { host: existing.host, username: existing.username || '',
      port: bothSsh ? (existing.sshPort || 22) : '', httpsPort: bothRest ? (existing.httpsPort || 443) : '' },
    { host: String(input.host || '').trim(), username: String(input.username || '').trim(),
      port: bothSsh ? Math.max(1, Math.min(65535, Math.floor(Number(input.sshPort)) || 22)) : '',
      httpsPort: bothRest ? Math.max(1, Math.min(65535, Math.floor(Number(input.httpsPort)) || 443)) : '' },
    ['host', 'username', 'port', 'httpsPort']);
}

export function saveDevice(input = {}) {
  assertWritable();   // 결정(78 남긴 것 ①): 읽지 못한 빈 목록과 견주지 않는다(중복 · 상한 판정보다 먼저)
  const db = load();
  const issue = deviceInputIssue(input);
  if (issue) throw new Error(issue);
  const type = String(input.type || '').trim();
  const name = String(input.name || '').trim();
  const host = String(input.host || '').trim();
  const username = String(input.username || '').trim();
  const agent = String(input.agent || '').trim();
  const datacenterId = String(input.datacenterId || '').trim();

  const existing = input.id ? db.devices.find((d) => d.id === input.id) : null;
  // 전체 점검 24회차 #3(재현): host 중복 검사가 신규에만 있고 대소문자를 구별했다 — 수정으로 같은 스위치가 장비 둘이 되어 법인 합산이 두 배였다.
  //   수정에도 · trim · 소문자로(대량 경로 bulk.js 와 같은 비교) · 메모리를 바꾸기 전에.
  //   27회차 반증 D-6: 수정은 **host 를 바꿀 때만** 견준다(24회차 전 글자 그대로 비교로 들어간 대소문자 중복 두 대가 비활성화까지 잠기던 것) · 상대 스위치를 밝힌다.
  const hostKey = host.toLowerCase();
  const hostChanged = !existing || String(existing.host || '').trim().toLowerCase() !== hostKey;
  const dupSw = hostChanged ? db.devices.find((d) => d !== existing && String(d.host || '').trim().toLowerCase() === hostKey) : null;
  if (dupSw) throw new Error(`같은 host 의 스위치가 이미 등록되어 있습니다 — '${String(dupSw.name || dupSw.id || '').slice(0, 80)}'.`);
  // 24회차 #5(재현): 사본에 고치고 **쓰기가 성공한 뒤에** 메모리를 바꾼다 — 예전에는 저장 실패(비밀 보관 잠금 · 키 없음)에도 메모리가 새 값이라
  //   폴러가 저장되지 않은 host · 계정 · 비밀번호로 접속하고 중앙 설정 pull 이 그 값을 엣지에 배포했다.
  const dev = existing ? { ...existing } : { id: `sw-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, createdAt: Date.now(), pulled: false };
  // v2.607(감사 SEC2607-07·LEFT2607-06) → v2.770(R5-E3-4): 판정은 sanAccessMoved 하나(연결 테스트와 공유).
  const moved = sanAccessMoved(existing, input);
  const password = String(input.password ?? '');
  let droppedSecrets = [];
  if (password) dev.password = password;
  else if (moved) droppedSecrets = dropCarriedSecrets(dev, input, ['password']); // 접속처 변경 시 비번 이월 금지
  const collectMethod = normalizeCollectMethod(type, String(input.collectMethod || ''));
  const sshPort = Math.max(1, Math.min(65535, Math.floor(Number(input.sshPort)) || 22));
  // REST 포트 — 기본 443. NAT/포트포워딩 뒤의 스위치를 위해 지정할 수 있게 둔다.
  const httpsPort = Math.max(1, Math.min(65535, Math.floor(Number(input.httpsPort)) || 443));
  // Virtual Fabrics 논리 스위치 ID — 미설정(빈 값)이면 기본 컨텍스트만 수집한다.
  const vfId = input.vfId === '' || input.vfId == null ? null : Math.max(1, Math.min(128, Math.floor(Number(input.vfId)) || 128));
  Object.assign(dev, { type, name, host, username, agent, datacenterId, collectMethod, sshPort, httpsPort, vfId,
    enabled: input.enabled !== false, note: String(input.note || '').slice(0, 200) });
  if (!existing && db.devices.length >= MAX_DEVICES) throw new Error(`스위치는 최대 ${MAX_DEVICES}개까지 등록할 수 있습니다.`);
  const next = existing ? db.devices.map((d) => (d === existing ? dev : d)) : [...db.devices, dev];
  persist(next);
  db.devices = next;
  const { password: _p, ...safe } = dev;
  return { ...safe, hasPassword: !!dev.password, ...(droppedSecrets.length ? { droppedSecrets } : {}) };
}

export function deleteDevice(id) {
  assertWritable();   // 결정(78 남긴 것 ①): '없는 스위치' 404 보다 먼저
  const db = load();
  const i = db.devices.findIndex((d) => d.id === id);
  if (i < 0) return false;
  const next = db.devices.filter((_, j) => j !== i);
  persist(next); db.devices = next;   // 24회차 #5: 쓰기 성공 뒤에만
  return true;
}

/** 이 노드가 수집할 장비(순수 판정). 중앙 여부는 이름이 아니라 centralUrl 로 가른다. */
export function devicesForThisNode({ devices = load().devices, agentName = config.agent.name, isEdge = !!config.agent.centralUrl } = {}) {
  return coreDevicesForThisNode(devices, { agentName, isEdge }); // v2.613 DEPS2613-04: 판정은 util/registryCore.js 하나
}

/** 특정 엣지 몫(중앙의 config 서빙용 — 비밀번호 포함: 엣지가 스위치에 로그인해야 한다). */
export function devicesForAgent(agentName) {
  return coreDevicesForAgent(load().devices, agentName); // v2.613 DEPS2613-04: 빈 이름은 빈 배열(중앙 직접 장비와 짝지어지지 않게)
}

/** 엣지: 중앙 pull 결과 반영 — 내 몫을 통째로 교체(중앙이 진실의 원천). */
export function applyPulledDevices(list, { onRemoved = null } = {}) {
  const db = load();
  const { keep, mine: before } = splitForPull(db.devices, list, config.agent.name);
  const next = (list || []).map((d) => ({ ...d, pulled: true }));
  const all = [...keep, ...next];
  persist(all); db.devices = all;   // 24회차 #5: 쓰기 성공 뒤에만
  // 중앙에서 삭제/이관된 장비의 id — 호출자가 로컬 스냅샷을 지워야 한다(안 지우면 낡은 스냅샷이
  // 매 주기 중앙으로 push 돼 중앙 화면에 orphan 으로 영구 표시된다 — v2.416 리뷰 결함 #4).
  const nextIds = new Set(next.map((d) => String(d.id)));
  const removed = [...before].filter((id) => !nextIds.has(id));
  if (removed.length && typeof onRemoved === 'function') { try { onRemoved(removed); } catch { /* best effort */ } }
  return db.devices.length;
}

/**
 * v2.708 데모(DATA_SOURCE=mock) 시드 — 등록부가 **비어 있고 손상도 아닐 때만** 넣는다(실데이터를 덮지 않는다).
 * id 는 `mock-san-` 접두만 받는다(live 폴러가 그 접두를 건너뛴다 — poller.js). 넣은 개수를 돌려준다.
 */
export function seedDemoDevices(list = []) {
  const db = load();
  if (db.devices.length || loadErr.get()) return 0;
  const add = (Array.isArray(list) ? list : []).filter((d) => d && typeof d === 'object' && String(d.id || '').startsWith('mock-san-')).slice(0, MAX_DEVICES);
  if (!add.length) return 0;
  pushAll(db.devices, add.map((d) => ({ ...d })));
  persist();
  return add.length;
}

/**
 * v3.26.0: 데모 보충 — 등록부가 **데모(mock-san-) 장비뿐**일 때 없는 id 만 덧붙인다(시연 규모로 늘어난 vCenter 의 스위치).
 * 사람이 등록한 장비가 하나라도 있으면 0. mock/demo/sanswitch.js 만 부른다. 덧붙인 id 목록을 돌려준다.
 */
export function topUpDemoDevices(list = []) {
  const db = load();
  if (loadErr.get() || db.devices.some((d) => !String(d.id || '').startsWith('mock-san-'))) return [];
  const have = new Set(db.devices.map((d) => String(d.id)));
  const add = (Array.isArray(list) ? list : []).filter((d) => d && typeof d === 'object' && String(d.id || '').startsWith('mock-san-') && !have.has(String(d.id)))
    .slice(0, Math.max(0, MAX_DEVICES - db.devices.length));
  if (!add.length) return [];
  pushAll(db.devices, add.map((d) => ({ ...d })));
  persist();
  return add.map((d) => String(d.id));
}

/**
 * 결정 D7(2026-12-19 사용자 '법인별 엣지 수는 유동적' · '엣지 이관 화면 하나'): 담당 엣지(agent)만 일괄로 바꾼다 — 엣지가 늘거나 줄 때 장비를 옮긴다.
 *   접속처(host · 계정 · 포트)는 그대로라 저장 비밀은 승계한다(저장 함수의 'agent 변경은 승계' 와 같은 규칙 — util/secretCarry.js 는 접속처 변경에만).
 *   쓰기는 한 번 · 쓰기 성공 뒤에만 메모리를 바꾼다. 중앙 전용(엣지 사본은 다음 pull 이 덮는다 — 라우트가 엣지 노드에서 막는다).
 * @param {string[]} ids 옮길 id(글자만 · 없는 id 는 missing)
 * @param {string} agent 새 담당('' = 중앙 직접)
 * @returns {{ changed:Array<{id:string,name:string,from:string}>, same:string[], missing:string[] }}
 */
export function setAgentMany(ids, agent) {
  assertWritable();
  const db = load();
  const to = String(agent ?? '').trim().slice(0, 64);
  const want = new Set((Array.isArray(ids) ? ids : []).filter((x) => typeof x === 'string' && x));
  const changed = []; const same = []; const seen = new Set();
  let next = db.devices.slice();
  for (let i = 0; i < next.length; i++) {
    const d = next[i];
    if (!want.has(d.id) || seen.has(d.id)) continue;
    seen.add(d.id);
    const from = String(d.agent ?? '').trim();
    if (from.toLowerCase() === to.toLowerCase()) { same.push(d.id); continue; }   // 대소문자만 다르면 같은 엣지(util/agentKey.js 규칙) — 이관으로 세지 않는다
    changed.push({ id: d.id, name: String(d.name ?? ''), from });
    next[i] = { ...d, agent: to };
  }
  if (changed.length) { persist(next); db.devices = next; }
  return { changed, same, missing: [...want].filter((x) => !seen.has(x)) };
}

/** 등록부를 지금 그대로 되돌리는 함수(한 틱 안에서만 — util/fileUndo.js) — 다음 읽기가 파일에서 다시 읽는다. */
export function registryUndoPoint() { const file = fileUndoPoint(FILE); return () => { _db = null; file(); }; }
export function _resetForTest() { _db = null; loadErr.clear(); }

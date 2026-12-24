/**
 * pdu/registry.js — PDU(APC Rack PDU 2G) 장비 등록 — `CONFIG_DIR/pdu-devices.json`(0600).
 *
 * 한 등록 = NMC 한 대(호스트 하나). 그 아래 데이지체인 PDU·센서 수량은 **저장하지 않는다** —
 * 수집기가 장비에 물어 자동 탐지한다(사용자 요구: '자동으로 확인해서 연결된 센서 수량만큼').
 * 그래서 현장에서 센서를 추가해도 포탈 설정을 고칠 필요가 없다.
 *
 * 보안 불변조건(server/CLAUDE.md):
 *  - password 는 secretVault 봉인 대상 → SECRET_FILES 에 'pdu-devices.json' 등록 필요.
 *  - atomicWriteFileSync + 로드 손상 시 preserveCorrupt(조용한 빈값 반환 금지).
 *  - 응답에는 비밀번호를 싣지 않는다(redact → hasPassword).
 *  - 외부 입력 host 를 네트워크로 찌르므로 ssrfBlockReason 통과 필수.
 */

import path from 'node:path';
import { config } from '../config.js';
import { atomicWriteFileSync } from '../util/atomicWrite.js';
import { makeLoadError, filterObjectElements, devicesForThisNode as coreDevicesForThisNode, devicesForAgent as coreDevicesForAgent } from '../util/registryCore.js'; // v2.613 PERSIST2613-04
import { openSecretsDeep, sealSecretsDeep } from '../security/secretVault.js';
import { ssrfBlockReason } from '../collector/registry.js';
import { accessMoved, secretProvided } from '../util/secretCarry.js'; // v2.607 SEC2607-07
import { pduAuthGuard } from './authGuard.js';
import { releaseMovedStops } from '../util/authGuard.js';

const FILE = path.join(config.configDir, 'pdu-devices.json');

let _cache = null;

/**
 * v2.612 LEFT2612-01: 등록부 파일을 읽지 못했으면(손상 → preserveCorrupt) 그 사실을 기억한다. 설정 pull 라우트
 *   (routes/central.js)가 이 값을 보고 503 으로 답한다 — 빈 목록을 ok:true 로 내려보내면 엣지가 장비 목록·스냅샷을
 *   통째로 지운다. 다음 저장이 성공하면 풀린다(그때부터는 관리자가 다시 만든 목록이 진실이다).
 */
// v2.613 PERSIST2613-04 · DEPS2613-04: 손상 보존본 판정(corruptOnlyReason)·로드 오류 상태·원소 필터·법인 축 판정은 util/registryCore.js 하나다.
const loadErr = makeLoadError({ label: 'PDU 등록부', file: FILE });   // 결정(76~105 남긴 것 · 2026-11-20) A1: 서비스 점검 '장비 등록부 파일' 행(표시 전용)
export function registryLoadError() { load(); return loadErr.get(); }

// 결정(78 남긴 것 ①): parse 실패(형식 · 복호 포함 — 예전 try 블록과 같은 범위)만 손상이다.
const parseDb = (text) => {
  const parsed = JSON.parse(text);
  return { devices: filterObjectElements(openSecretsDeep(Array.isArray(parsed?.devices) ? parsed.devices : [])).list }; // v2.613 PERSIST2613-04: 객체 원소만
};
const WHAT = 'PDU 등록부(pdu-devices.json)';
function load() {
  if (_cache && !loadErr.readPending()) return _cache;
  // 손상본을 조용히 []로 넘기면 다음 저장이 원본을 덮어써 자격증명이 영구 유실된다 — 손상은 보존본으로 옮기고(사유 포함) 오류를 세운다(loadErr.read).
  // 결정(78 남긴 것 ①): 읽기 오류(EACCES · EIO · EISDIR)는 손상이 아니다 — 원본을 그대로 두고 · 이 빈 값을 캐시로 믿지 않고(30초마다 다시 읽음) · 쓰기를 거절한다.
  const r = loadErr.read(FILE, parseDb);
  if (r.kind === 'ok') { _cache = r.value; return _cache; }
  loadErr.checkCorruptOnly(FILE);
  _cache = { devices: [] };
  return _cache;
}
/** 결정(78 남긴 것 ①): 읽기 오류 중의 쓰기 거절(409) 또는 null — 로드를 먼저 한다(첫 호출이 쓰기여도 상태가 서게). */
export function registryWriteRefusal() { load(); return loadErr.writeRefusal(WHAT); }
const writeRefusal = registryWriteRefusal;

// v2.733(점검 3회차 C4-04): 캐시는 **디스크 쓰기 성공 뒤에만** 바꾼다 — 예전에는 먼저 바꿔, 등록 쓰기가 실패해 오류 응답이 나간 뒤에도
//   메모리에는 장비가 있어 /pdu-config 로 엣지가 받아 비밀번호로 수집을 시작했고 재시작하면 사라졌다(삭제 실패면 반대로 되살아났다).
function save(devices) {
  loadErr.assertWritable(WHAT); // 결정(78 남긴 것 ①): 마지막 방어선 — 어느 경로(엣지 pull · 시드)도 읽기 오류 중에 원본을 덮지 않는다(던진다)
  atomicWriteFileSync(FILE, JSON.stringify(sealSecretsDeep({ devices }), null, 2), { mode: 0o600 });
  const before = _cache?.devices;
  _cache = { devices };
  loadErr.clear(); // v2.612 LEFT2612-01
  releaseMovedStops(pduAuthGuard, before, devices, pduAccessMoved);   // 접속처를 고친 장비는 인증 정지를 한 번 푼다(util/authGuard.js '접속처를 고치면')
}

export function redact(d) {
  const { password, ...rest } = d;
  return { ...rest, hasPassword: Boolean(password) };
}

export function listDevices() { return load().devices.map(redact); }
/** 수집기 전용(비밀번호 포함). 라우트 응답에 그대로 쓰지 말 것. */
export function getDeviceWithSecret(id) { return load().devices.find((d) => d.id === id) || null; }
export function listDevicesWithSecrets() { return load().devices.map((d) => ({ ...d })); }

/** 입력 검증. 반환 문자열 = 오류 사유, null = 통과. */
export function deviceInputIssue(input = {}) {
  const host = String(input.host || '').trim();
  if (!String(input.name || '').trim()) return '표시명을 입력하세요.';
  if (!host) return 'host(IP/호스트명)를 입력하세요.';
  if (!String(input.username || '').trim()) return '계정을 입력하세요.';
  const port = Number(input.sshPort ?? 22);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return 'SSH 포트가 올바르지 않습니다(1~65535).';
  const ssrf = ssrfBlockReason(host);           // 루프백/링크로컬/우회표기 차단
  if (ssrf) return `host 거부: ${ssrf}`;
  return null;
}

/**
 * 78회차 F1: 접속처(host · 계정 · SSH 포트)가 저장분과 달라졌는가 — 저장(saveDevice)과 연결 테스트(routes/api/pdu.js)가 **같은 판정**을 쓴다
 * (스토리지 storageAccessMoved · SAN sanAccessMoved 와 같은 모양). 요청에 없는 칸은 저장값 유지로 본다(accessMoved 규약) — 포트는 저장 경로처럼 숫자로 맞춘다.
 */
export function pduAccessMoved(saved, body = {}) {
  if (!saved) return false;
  const b = body && typeof body === 'object' ? body : {};
  const port = (v) => Number(v) || 22;
  return accessMoved({ host: saved.host, username: saved.username || '', port: port(saved.sshPort) },
    { host: b.host, username: b.username, port: b.sshPort === undefined ? undefined : port(b.sshPort) }, ['host', 'username', 'port']);
}

function normalize(input, existing = null) {
  const e = existing || {};
  return {
    id: String(input.id || e.id || `pdu-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`),
    name: String(input.name ?? e.name ?? '').trim(),
    host: String(input.host ?? e.host ?? '').trim(),
    username: String(input.username ?? e.username ?? '').trim(),
    // 빈 비밀번호는 기존 유지(편집 시 재입력 강요하지 않음) — 단 **host 가 바뀌면 이월 금지**(v2.479, 감사 S-1):
    // 이월하면 host 만 공격자 IP 로 바꾼 뒤 다음 폴링이 저장 비밀번호로 그 호스트에 SSH 로그인한다
    // (uagmon M3 · relaytopo v2.435 · storage/sanswitch 와 같은 규칙).
    password: input.password ? String(input.password)
      : ((input.host !== undefined && String(input.host).trim() !== String(e.host || '').trim()) ? '' : (e.password || '')),
    sshPort: Number(input.sshPort ?? e.sshPort ?? 22) || 22,
    datacenterId: String(input.datacenterId ?? e.datacenterId ?? '').trim(),
    // 수집 주체: '' = 중앙 직접, 그 외 = 그 엣지 이름에 위임(스토리지/SAN 스위치와 동일 규약)
    agent: String(input.agent ?? e.agent ?? '').trim(),
    enabled: input.enabled !== undefined ? input.enabled !== false : (e.enabled !== false),
    note: String(input.note ?? e.note ?? '').trim().slice(0, 500),
    updatedAt: Date.now(),
  };
}

/** 등록/수정. id 가 있으면 수정, 없으면 신규. */
export function saveDevice(input = {}) {
  const refused = writeRefusal(); if (refused) return refused;   // 결정(78 남긴 것 ①)
  const issue = deviceInputIssue(input);
  if (issue) return { ok: false, reason: issue };
  const list = load().devices.slice();
  const idx = input.id ? list.findIndex((d) => d.id === input.id) : -1;
  const entry = normalize(input, idx >= 0 ? list[idx] : null);
  // v2.607(감사 SEC2607-07·LEFT2607-06): normalize 는 host 변경만 비밀번호를 비운다 — 계정·SSH 포트를 바꿔도 옛
  //   비밀번호가 새 계정·포트로 시도됐다. 공용 판정(host·username·sshPort)으로 한 번 더 본다. agent(수집 엣지) 변경은
  //   승계한다(위임 수집에 필요, 장비는 같다). 버린 사실은 droppedSecrets 로 응답에 싣는다.
  let droppedSecrets = [];
  if (idx >= 0 && !secretProvided(input.password)) {
    const e = list[idx];
    if (pduAccessMoved(e, entry)) { if (e.password) droppedSecrets = ['password']; entry.password = ''; }
  }
  // 같은 host 중복 등록 방지(다른 id 로 같은 장비를 두 번 폴링하면 부하만 는다).
  const dup = list.find((d) => d.id !== entry.id && d.host.toLowerCase() === entry.host.toLowerCase());
  if (dup) return { ok: false, reason: `이미 등록된 host 입니다: ${entry.host} (${dup.name})` };
  if (idx >= 0) list[idx] = entry; else list.push(entry);
  save(list);
  return { ok: true, device: redact(entry), ...(droppedSecrets.length ? { droppedSecrets } : {}) };
}

export function deleteDevice(id) {
  const refused = writeRefusal(); if (refused) return refused;   // 결정(78 남긴 것 ①): '없는 장비입니다' 404 보다 먼저(읽지 못한 빈 목록으로 판정하지 않는다)
  const list = load().devices;
  const next = list.filter((d) => d.id !== id);
  if (next.length === list.length) return { ok: false, reason: '없는 장비입니다.' };
  save(next);
  return { ok: true };
}

/**
 * 이 노드가 실제로 수집할 장비들.
 *  - 중앙(엣지 아님): agent 가 비어 있는 장비만(위임분은 엣지가 맡는다)
 *  - 엣지: 자기 이름으로 위임된 장비만
 * 스토리지 `devicesForThisNode` 와 같은 규약.
 */
export function devicesForThisNode({ devices = load().devices, agentName = config.agent.name, isEdge = !!config.agent.centralUrl } = {}) {
  return coreDevicesForThisNode(devices, { agentName, isEdge }); // v2.613 DEPS2613-04: 판정은 util/registryCore.js 하나
}

/** 중앙이 특정 엣지에 내려줄 장비 목록(비밀번호 포함 — 개별 토큰 인증 경로에서만 호출). */
export function devicesForAgent(agentName) {
  return coreDevicesForAgent(load().devices, agentName); // v2.613 DEPS2613-04
}

/** 엣지가 중앙에서 받은 목록으로 로컬 파일을 교체(pull 적용). */
export function applyPulledDevices(list) {
  if (!Array.isArray(list)) return { ok: false, reason: '목록이 배열이 아닙니다.' };
  // v2.597(감사 L2597-05 — 재현): 이번 목록에서 빠진 id 를 돌려준다 — 엣지가 그 스냅샷을 바로 지우게(storage EF-3 형제).
  const before = new Set(load().devices.map((d) => String(d.id)));
  const next = list.map((d) => normalize(d));
  save(next);
  const now = new Set(next.map((d) => String(d.id)));
  return { ok: true, count: list.length, removed: [...before].filter((id) => !now.has(id)) };
}

/**
 * v2.708 데모(mock) 시드 — 등록부가 **비어 있을 때만** 주어진 장비를 그대로 넣는다(id 는 호출자가 `mock-` 접두로 준다).
 * 입력 검증(deviceInputIssue)을 건너뛰는 것은 데모 전용이라서다 — 라우트에서 부르지 말 것(mock/demo/pdu.js 만 부른다).
 * 등록부를 못 읽었으면(손상) 시드하지 않는다(보존본 위에 덮어쓰지 않게).
 */
export function seedDemoDevices(list) {
  if (!Array.isArray(list) || !list.length) return { ok: false, reason: '시드할 장비가 없습니다.' };
  if (load().devices.length) return { ok: false, reason: '등록부가 비어 있지 않습니다.' };
  if (loadErr.get()) return { ok: false, reason: '등록부를 읽지 못했습니다(손상 보존본이 있습니다).' };
  save(list.map((d) => ({ ...normalize(d), id: String(d.id) })));
  return { ok: true, count: list.length };
}

/**
 * v3.26.0: 데모 보충 — 등록부가 **데모(mock-) 장비뿐**일 때 없는 id 만 덧붙인다(시연 규모로 늘어난 법인의 PDU).
 * 사람이 등록한 장비가 하나라도 있으면 아무것도 하지 않는다(mock/demo/pdu.js 만 부른다).
 */
export function topUpDemoDevices(list) {
  if (!Array.isArray(list) || !list.length) return { ok: false, reason: '보충할 장비가 없습니다.' };
  if (loadErr.get()) return { ok: false, reason: '등록부를 읽지 못했습니다(손상 보존본이 있습니다).' };
  const cur = load().devices;
  if (cur.some((d) => !String(d.id || '').startsWith('mock-'))) return { ok: false, reason: '사람이 등록한 장비가 있습니다.' };
  const have = new Set(cur.map((d) => String(d.id)));
  const add = list.filter((d) => String(d.id || '').startsWith('mock-') && !have.has(String(d.id)));
  if (!add.length) return { ok: true, count: 0 };
  save([...cur, ...add.map((d) => ({ ...normalize(d), id: String(d.id) }))]);
  return { ok: true, count: add.length };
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
  const db = load();
  loadErr.assertWritable(WHAT);   // 결정(78 남긴 것 ①): 읽지 못한 빈 목록 위에 쓰지 않는다(던진다 — status 409)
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
    next[i] = { ...d, agent: to, updatedAt: Date.now() };   // 저장 함수와 같게 고친 시각을 갱신
  }
  if (changed.length) save(next);
  return { changed, same, missing: [...want].filter((x) => !seen.has(x)) };
}

export function _resetForTest() { _cache = null; loadErr.clear(); }

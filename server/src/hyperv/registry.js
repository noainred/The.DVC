/**
 * hyperv/registry.js — Windows Hyper-V 등록부(v3.133) — `CONFIG_DIR/hyperv.json`(0600).
 *
 * 한 등록 = 장애 조치 클러스터 하나 또는 독립 호스트 하나. **접속할 호스트 주소를 등록이 직접 가진다**(`hosts[]`):
 *   포탈이 호스트마다 SSH 로 들어가 그 호스트의 VM 만 읽는다. 한 노드에 들어가 다른 노드를 `-ComputerName` 으로 다시 묻는 방식(2차 홉)은
 *   쓰지 않는다 — 자격증명 위임(CredSSP·Kerberos 위임) 설정에 기대게 되고, 못 읽은 노드를 '부분' 으로 가려내기도 어렵다.
 *   클러스터가 알려 준 노드 가운데 등록에 없는 이름은 스냅샷이 `unlistedNodes` 로 밝힌다(조용히 빠지지 않게).
 *
 * 법인 축: `vcenterId` = 그 법인의 vCenter id(법인 · vCenter 는 1:1 — CLAUDE.md 운영 환경). 권한 범위(`scopedVcenterIds`)와
 *   서비스 인벤토리의 법인이 이 값을 그대로 쓴다. **값이 실제로 있는 법인인지는 라우트가 본다**(mock 데이터 소스는 등록부 밖 vCenter 를 쓴다).
 *
 * 보안 불변조건(server/CLAUDE.md — pdu/registry.js 와 같은 규약):
 *  - password 는 secretVault 봉인 대상 → SECRET_FILES 에 'hyperv.json' 등록.
 *  - atomicWriteFileSync + 로드 손상 시 보존(loadErr.read — 조용한 빈값 반환 금지) · 손상이면 엣지 설정 pull 은 503.
 *  - 응답에는 비밀번호를 싣지 않는다(redact → hasPassword).
 *  - 외부 입력 host 를 네트워크로 찌르므로 ssrfBlockReason 통과 필수.
 *  - **새 호스트가 더해지거나 계정·포트가 바뀌면 저장 비밀번호를 승계하지 않는다**(util/secretCarry — 저장 비밀번호가 새 주소로 나간다).
 *    호스트를 빼기만 한 저장은 승계한다(남은 주소는 전부 이미 그 비밀번호를 받던 곳이다).
 */

import path from 'node:path';
import { config } from '../config.js';
import { atomicWriteFileSync } from '../util/atomicWrite.js';
import { makeLoadError, filterObjectElements, devicesForThisNode as coreDevicesForThisNode, devicesForAgent as coreDevicesForAgent } from '../util/registryCore.js';
import { openSecretsDeep, sealSecretsDeep } from '../security/secretVault.js';
import { ssrfBlockReason } from '../collector/registry.js';
import { secretProvided } from '../util/secretCarry.js';
import { hypervAuthGuard } from './authGuard.js';
import { releaseMovedStops } from '../util/authGuard.js';

const FILE = path.join(config.configDir, 'hyperv.json');

/** 한 등록의 호스트 수 상한 — Hyper-V 장애 조치 클러스터의 노드 상한(64)과 같다. */
export const HYPERV_HOSTS_MAX = 64;
export const HYPERV_KINDS = Object.freeze(['cluster', 'standalone']);
/** 호스트 주소 — 이름·IPv4·IPv6 글자만(SSH 접속 대상이라 셸 조립에는 쓰지 않지만 등록부에 이상한 글자를 두지 않는다). */
const HOST_RE = /^[A-Za-z0-9._:-]{1,253}$/;
/** 계정 — `CORP\svc`·`svc@corp.example` 모양. 제어 문자·공백 줄바꿈은 받지 않는다. */
const USER_RE = /^[^\s\x00-\x1f\x7f]{1,128}$/;

let _cache = null;
const loadErr = makeLoadError({ label: 'Hyper-V 등록부', file: FILE });   // 서비스 점검 '장비 등록부 파일' 행에도 나온다(표시 전용)
export function registryLoadError() { load(); return loadErr.get(); }

// pdu/registry.js 와 같은 읽기(util/registryCore.js loadErr.read): parse 실패(형식 · 복호)만 손상이라 보존본으로 옮기고,
//   읽기 오류(EACCES · EIO)는 원본을 그대로 둔 채 빈 값을 캐시로 믿지 않으며(30초마다 다시 읽음) 쓰기를 거절한다.
//   existsSync 로 '없음' 을 판정하지 말 것 — 폴더 수준 오류가 '등록 0건' 이 된다(test/existsSyncSweep134).
const parseDb = (text) => {
  const parsed = JSON.parse(text);
  return { devices: filterObjectElements(openSecretsDeep(Array.isArray(parsed?.devices) ? parsed.devices : [])).list };
};
const WHAT = 'Hyper-V 등록부(hyperv.json)';
function load() {
  if (_cache && !loadErr.readPending()) return _cache;
  const r = loadErr.read(FILE, parseDb);
  if (r.kind === 'ok') { _cache = r.value; return _cache; }
  loadErr.checkCorruptOnly(FILE);
  _cache = { devices: [] };
  return _cache;
}
/** 읽기 오류 중의 쓰기 거절(409) 또는 null — 로드를 먼저 한다(첫 호출이 쓰기여도 상태가 서게). */
export function registryWriteRefusal() { load(); return loadErr.writeRefusal(WHAT); }

// 캐시는 **디스크 쓰기 성공 뒤에만** 바꾼다(pdu/registry.js v2.733 C4-04 — 쓰기 실패 뒤 메모리에만 남은 등록을 엣지가 받아 수집하지 않게).
function save(devices) {
  loadErr.assertWritable(WHAT);   // 마지막 방어선 — 엣지 pull · 시드도 읽기 오류 중에 원본을 덮지 않는다(던진다)
  atomicWriteFileSync(FILE, JSON.stringify(sealSecretsDeep({ devices }), null, 2), { mode: 0o600 });
  const before = _cache?.devices;
  _cache = { devices };
  loadErr.clear();
  releaseMovedStops(hypervAuthGuard, before, devices, hypervAccessMoved);   // 접속처를 고친 등록은 인증 정지를 한 번 푼다(util/authGuard.js '접속처를 고치면')
}

export function redact(d) {
  const { password, ...rest } = d;
  return { ...rest, hasPassword: Boolean(password) };
}

export function listDevices() { return load().devices.map(redact); }
/** 수집기 전용(비밀번호 포함). 라우트 응답에 그대로 쓰지 말 것. */
export function getDeviceWithSecret(id) { return load().devices.find((d) => d.id === id) || null; }

/** 호스트 목록 정리 — 문자열(줄바꿈·쉼표·세미콜론·공백 구분) 또는 배열. 대소문자 무시 중복 제거, 입력 순서 보존. */
export function hostsOf(input) {
  const raw = Array.isArray(input) ? input : String(input ?? '').split(/[\s,;]+/);
  const out = []; const seen = new Set();
  for (const x of raw) {
    const s = typeof x === 'string' ? x.trim() : '';
    if (!s || seen.has(s.toLowerCase())) continue;
    seen.add(s.toLowerCase()); out.push(s);
  }
  return out;
}

/** 입력 검증. 반환 문자열 = 오류 사유, null = 통과. */
export function deviceInputIssue(input = {}) {
  if (!String(input.name || '').trim()) return '표시 이름을 입력하세요.';
  if (!String(input.vcenterId || '').trim()) return '소속 법인(vCenter)을 고르세요.';
  if (input.kind !== undefined && !HYPERV_KINDS.includes(String(input.kind))) return '구성은 장애 조치 클러스터(cluster) 또는 독립 호스트(standalone)입니다.';
  const hosts = hostsOf(input.hosts);
  if (!hosts.length) return '호스트 주소를 하나 이상 입력하세요.';
  if (hosts.length > HYPERV_HOSTS_MAX) return `호스트 주소는 한 등록에 ${HYPERV_HOSTS_MAX}개까지입니다.`;
  if (String(input.kind || 'standalone') === 'standalone' && hosts.length > 1) return '독립 호스트 등록에는 주소를 하나만 넣습니다(여러 대면 호스트마다 따로 등록하거나 구성을 클러스터로 고르세요).';
  for (const h of hosts) {
    if (!HOST_RE.test(h)) return `호스트 주소에 쓸 수 없는 글자가 있습니다: ${h.slice(0, 60)}`;
    const ssrf = ssrfBlockReason(h);           // 루프백/링크로컬/우회표기 차단
    if (ssrf) return `호스트 주소 거부(${h}): ${ssrf}`;
  }
  if (!USER_RE.test(String(input.username || '').trim())) return '계정을 입력하세요(공백 없이 128자 이하 — 예: CORP\\svc-portal).';
  const port = input.sshPort === undefined || input.sshPort === null || input.sshPort === '' ? 22 : Number(input.sshPort);   // 빈 값만 기본 22 — 'abc' · 0 을 조용히 22 로 바꾸지 않는다
  if (!Number.isInteger(port) || port < 1 || port > 65535) return 'SSH 포트가 올바르지 않습니다(1~65535).';
  return null;
}

function normalize(input, existing = null) {
  const e = existing || {};
  return {
    id: String(input.id || e.id || `hv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`),
    name: String(input.name ?? e.name ?? '').trim().slice(0, 128),
    vcenterId: String(input.vcenterId ?? e.vcenterId ?? '').trim(),
    kind: HYPERV_KINDS.includes(String(input.kind ?? e.kind)) ? String(input.kind ?? e.kind) : 'standalone',
    hosts: input.hosts !== undefined ? hostsOf(input.hosts) : hostsOf(e.hosts),
    username: String(input.username ?? e.username ?? '').trim(),
    password: input.password ? String(input.password) : (e.password || ''),
    sshPort: Number(input.sshPort ?? e.sshPort ?? 22) || 22,   // 검증(deviceInputIssue)을 지난 값 — 빈 값만 22
    // 수집 주체: '' = 이 포탈(중앙)이 직접, 그 밖 = 그 엣지 이름에 위임(스토리지·SAN·PDU 와 같은 규약)
    agent: String(input.agent ?? e.agent ?? '').trim(),
    enabled: input.enabled !== undefined ? input.enabled !== false : (e.enabled !== false),
    note: String(input.note ?? e.note ?? '').trim().slice(0, 500),
    updatedAt: Date.now(),
  };
}

/**
 * 저장 비밀번호를 물려받으면 안 되는 변경인가(순수) — **새 주소가 생겼거나** 계정·포트가 바뀌었다.
 * 주소 비교는 대소문자를 무시한다(DNS 이름). 주소를 빼기만 한 것은 접속처가 넓어지지 않으므로 승계한다.
 */
export function hypervAccessMoved(prev = {}, next = {}) {
  const old = new Set(hostsOf(prev.hosts).map((h) => h.toLowerCase()));
  if (hostsOf(next.hosts).some((h) => !old.has(h.toLowerCase()))) return true;
  if (String(prev.username || '').trim() !== String(next.username || '').trim()) return true;
  return (Number(prev.sshPort) || 22) !== (Number(next.sshPort) || 22);
}

/** 등록/수정. id 가 있으면 수정, 없으면 신규. */
export function saveDevice(input = {}) {
  const refused = registryWriteRefusal(); if (refused) return refused;
  const list = load().devices.slice();
  const idx = input.id ? list.findIndex((d) => d.id === input.id) : -1;
  if (input.id && idx < 0) return { ok: false, reason: '없는 등록입니다.' };
  const prev = idx >= 0 ? list[idx] : null;
  const entry = normalize(input, prev);
  const issue = deviceInputIssue(entry);
  if (issue) return { ok: false, reason: issue };
  let droppedSecrets = [];
  if (prev && !secretProvided(input.password) && hypervAccessMoved(prev, entry)) {
    if (prev.password) droppedSecrets = ['password'];
    entry.password = '';
  }
  // 같은 호스트를 두 등록이 읽으면 같은 VM 이 두 번 잡힌다(서비스 인벤토리 키도 둘이 된다).
  const mine = new Set(entry.hosts.map((h) => h.toLowerCase()));
  for (const d of list) {
    if (d.id === entry.id) continue;
    const hit = hostsOf(d.hosts).find((h) => mine.has(h.toLowerCase()));
    if (hit) return { ok: false, reason: `이미 다른 등록(${d.name})에 있는 호스트입니다: ${hit}` };
  }
  if (idx >= 0) list[idx] = entry; else list.push(entry);
  save(list);
  return { ok: true, device: redact(entry), ...(droppedSecrets.length ? { droppedSecrets } : {}) };
}

export function deleteDevice(id) {
  const refused = registryWriteRefusal(); if (refused) return refused;
  const list = load().devices;
  const next = list.filter((d) => d.id !== id);
  if (next.length === list.length) return { ok: false, reason: '없는 등록입니다.' };
  save(next);
  return { ok: true };
}

/** 이 노드가 실제로 수집할 등록 — 중앙: agent 가 빈 것 · 엣지: 자기 이름으로 위임된 것(판정은 util/registryCore.js 하나). */
export function devicesForThisNode({ devices = load().devices, agentName = config.agent.name, isEdge = !!config.agent.centralUrl } = {}) {
  return coreDevicesForThisNode(devices, { agentName, isEdge });
}

/** 중앙이 특정 엣지에 내려줄 등록(비밀번호 포함 — 개별 토큰 인증 경로에서만 호출). */
export function devicesForAgent(agentName) {
  return coreDevicesForAgent(load().devices, agentName);
}

/** 엣지가 중앙에서 받은 목록으로 로컬 파일을 교체(pull 적용). 빠진 id 를 돌려준다(그 스냅샷을 바로 지우게). */
export function applyPulledDevices(list) {
  if (!Array.isArray(list)) return { ok: false, reason: '목록이 배열이 아닙니다.' };
  const before = new Set(load().devices.map((d) => String(d.id)));
  const next = filterObjectElements(list).list.map((d) => normalize(d));
  save(next);
  const now = new Set(next.map((d) => String(d.id)));
  return { ok: true, count: next.length, removed: [...before].filter((id) => !now.has(id)) };
}

/** 데모(mock) 시드 — 등록부가 **비어 있을 때만**(입력 검증을 건너뛴다 — mock/demo 전용, 라우트에서 부르지 말 것). */
export function seedDemoDevices(list) {
  if (!Array.isArray(list) || !list.length) return { ok: false, reason: '시드할 등록이 없습니다.' };
  if (load().devices.length) return { ok: false, reason: '등록부가 비어 있지 않습니다.' };
  if (loadErr.get()) return { ok: false, reason: '등록부를 읽지 못했습니다(손상 보존본이 있습니다).' };
  save(list.map((d) => ({ ...normalize(d), id: String(d.id) })));
  return { ok: true, count: list.length };
}

export function _resetForTest() { _cache = null; loadErr.clear(); }

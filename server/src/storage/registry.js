/**
 * storage/registry.js — 스토리지 장비 등록부(v2.302).
 *
 * 장비는 **중앙 포탈에서 등록**하고 수집 주체(agent)를 지정한다:
 *   agent '' = 중앙이 직접 수집(중앙에서 닿는 장비) · agent '<엣지명>' = 그 엣지가 수집.
 * 엣지는 자기 몫 장비를 config pull(agent/storageConfigPull.js)로 받아 이 레지스트리에
 * managed(pulled:true)로 반영한다 — 같은 모듈이 중앙/엣지 양쪽에서 동작(iDRAC 위임과 동일 축).
 *
 * 보안(server/CLAUDE.md):
 *  - password 는 secretVault 봉인 대상(SECRET_FILES 에 storage-devices.json 등록) —
 *    암호화 모드면 저장 시 봉인·로드 시 복호(idrac/registry.js 와 동일 경계).
 *  - 원자적 쓰기 + 로드 손상 보존(preserveCorrupt) — 자격증명 파일 규칙.
 *  - host 는 형식 화이트리스트 + ssrfBlockReason(링크로컬/루프백/우회표기 차단, RFC1918 허용).
 *  - host 변경 시 저장 비밀번호를 이월하지 않는다(uagmon M3 와 동일 — host 바꿔치기로
 *    자격증명이 공격자 서버로 선제 전송되는 경로 차단).
 */

import path from 'node:path';
import { config } from '../config.js';
import { atomicWriteFileSync } from '../util/atomicWrite.js';
import { makeLoadError, filterObjectElements, devicesForThisNode as coreDevicesForThisNode, devicesForAgent as coreDevicesForAgent, splitForPull } from '../util/registryCore.js'; // v2.613 PERSIST2613-04
import { openSecretsDeep, sealSecretsDeep } from '../security/secretVault.js';
import { ssrfBlockReason } from '../collector/registry.js';
import { isKnownType, isImplementedType, normalizeCollectMethod } from './types.js';
import { duplicateIssue } from './duplicate.js';
import { storageAuthGuard } from './authGuard.js';
import { releaseMovedStops } from '../util/authGuard.js';
import { accessMoved, dropCarriedSecrets } from '../util/secretCarry.js'; // v2.607 SEC2607-07
import { sampleCapableOf } from './collectors/arrayPerf.js';   // v3.46.0 5분 표본 대상 판정 하나(SSH Unity 포함)

const FILE = path.join(config.configDir, 'storage-devices.json');
const MAX_DEVICES = 500;
const RE_HOST = /^[A-Za-z0-9][A-Za-z0-9._-]{0,253}$/; // IP/호스트명(선행 '-' 불가)
const RE_NAME = /^[^<>"']{1,64}$/;                      // 표시명 — 태그 인젝션 문자만 금지

let _db = null;

/**
 * v2.612 LEFT2612-01: 등록부 파일을 읽지 못했으면(손상 → preserveCorrupt) 그 사실을 기억한다. 설정 pull 라우트
 *   (routes/central.js)가 이 값을 보고 503 으로 답한다 — 빈 목록을 ok:true 로 내려보내면 엣지가 장비 목록·스냅샷을
 *   통째로 지운다. 다음 저장이 성공하면 풀린다(그때부터는 관리자가 다시 만든 목록이 진실이다).
 */
// v2.613 PERSIST2613-04 · DEPS2613-04: 손상 보존본 판정(corruptOnlyReason)·로드 오류 상태·원소 필터·법인 축 판정은 util/registryCore.js 하나다
//   (등록부 5벌이 같은 12줄을 복사해 들고 있었고 이미 갈라져 있었다 — 원소 null 하나에 listDevices 가 매 호출 TypeError).
const loadErr = makeLoadError({ label: '스토리지 등록부', file: FILE });   // 결정(76~105 남긴 것 · 2026-11-20) A1: 서비스 점검 '장비 등록부 파일' 행(표시 전용)
export function registryLoadError() { load(); return loadErr.get(); }

// 결정(78 남긴 것 ①): parse 실패(형식 · 복호 포함 — 예전 try 블록과 같은 범위)만 손상이다.
const parseDb = (text) => {
  // 암호화 모드로 봉인 저장된 password 를 로드 경계에서 복호(소비자는 평문만 본다).
  const raw = JSON.parse(text);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('형식 오류'); // JSON null·배열은 손상(v2.601 규약 — cvp 와 같게)
  const p = openSecretsDeep(raw);
  return { devices: filterObjectElements(p.devices).list }; // v2.613 PERSIST2613-04: 객체 원소만(null 원소가 listDevices 의 구조분해를 죽였다)
};
const WHAT = '스토리지 등록부(storage-devices.json)';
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
/** 결정(78 남긴 것 ①): 읽기 오류 중의 쓰기 거절(409) 또는 null — 로드를 먼저 한다(첫 호출이 쓰기여도 상태가 서게). */
export function registryWriteRefusal() { load(); return loadErr.writeRefusal(WHAT); }
/** 결정(78 남긴 것 ①): 거절이면 던진다(status 409 · code 'registry-unreadable') — 던지는 저장 함수(saveDevice)의 규약에 맞춘다. */
function assertWritable() { load(); loadErr.assertWritable(WHAT); }

function persist(devices = load().devices) {
  loadErr.assertWritable(WHAT); // 결정(78 남긴 것 ①): 마지막 방어선 — 어느 경로(엣지 pull · 시드)도 읽기 오류 중에 원본을 덮지 않는다(던진다)
  const before = _db?.devices;   // 쓰기 전 목록 — 호출부는 쓰기가 끝난 뒤에 메모리를 바꾼다
  atomicWriteFileSync(FILE, JSON.stringify(sealSecretsDeep({ version: 1, devices }), null, 2), { mode: 0o600 });
  loadErr.clear(); // v2.612 LEFT2612-01
  // 접속처를 고친 장비는 인증 정지를 한 번 푼다(util/authGuard.js '접속처를 고치면') — 저장 · CSV 가져오기 · 엣지의 설정 받기가 모두 여기를 지난다.
  const moved = releaseMovedStops(storageAuthGuard, before, devices, storageAccessMoved);
  if (moved.length) for (const fn of _onMoved) { try { fn(moved); } catch (e) { console.warn(`[storage] 접속처 변경 알림 처리 실패: ${e?.message || e}`); } }
}
const _onMoved = new Set();
/** 장비의 접속처를 고친 · 장비가 새로 나타난 저장을 듣는다 — 등록부의 장비 주소로 붙는 다른 수집기(아이실론 디렉터리 조사)가 제 정지 기록을 푼다. fn([{ id, prev: 앞 항목들(새로 나타났으면 빈 배열), next }]) · 끄는 함수를 돌려준다. */
export function onStorageDeviceMoved(fn) { _onMoved.add(fn); return () => _onMoved.delete(fn); }

/** 목록 — 비밀번호는 절대 반환하지 않는다(hasPassword 불리언만). UI/집계 공용. */
export function listDevices() {
  return load().devices.map((d) => publicDevice(d));
}
/**
 * 화면 · 응답용 사본 — 비밀번호를 빼고 있는지만 싣는다. v3.89.0: 아이실론 변경용 계정(opAccount — 사용자 결정 '조회용 · 변경용 분리')도
 * 이름만 싣고 비밀번호는 빼낸다(hasOpPassword). 이 함수를 거치지 않고 장비 객체를 응답에 싣지 말 것.
 */
export function publicDevice(d) {
  const { password, opAccount, ...rest } = d || {};
  return { ...rest, hasPassword: !!password, ...(opAccount ? { opUsername: String(opAccount.username || ''), hasOpPassword: !!opAccount.password } : {}) };
}
export function getDeviceWithSecret(id) { return load().devices.find((d) => d.id === id) || null; } // 수집기 전용
/**
 * 평문 비밀번호 포함 전체 목록(v2.317) — **CSV '비밀번호 포함 내보내기' 전용**.
 * 자격증명 일괄 덤프이므로 호출부는 반드시 requireSettingsOwner(백업 라우트와 동일 게이트 —
 * server/CLAUDE.md '백업 라우트도 소유자 경계에 포함' 규칙) + 감사로그를 거쳐야 한다.
 * 다른 용도(UI 목록·집계)에 쓰지 말 것 — 그쪽은 listDevices(비밀번호 미반환)가 계약.
 */
export function listDevicesWithSecrets() { return load().devices.map((d) => ({ ...d })); }

/**
 * 장비 입력 검증(순수 — 저장하지 않음). 오류면 사유 문자열, 정상이면 null.
 * saveDevice 와 CSV 가져오기 '무결성 검증(드라이런)'(v2.317)이 **같은 함수**를 쓴다 —
 * 검증 규칙이 두 곳에 복사되면 드라이런은 통과했는데 실제 저장은 실패하는 어긋남이 생긴다.
 */
export function deviceInputIssue(input = {}) {
  const type = String(input.type || '').trim();
  if (!isKnownType(type)) return `알 수 없는 스토리지 타입: ${type}`;
  if (!isImplementedType(type)) return `'${type}' 수집기는 아직 미구현입니다(카탈로그의 '예정' 타입 — 등록은 구현 후에).`;
  if (!RE_NAME.test(String(input.name || '').trim())) return '표시명 형식 오류(1~64자, <>"\' 금지)';
  const host = String(input.host || '').trim();
  if (!RE_HOST.test(host)) return 'host 형식 오류 — IP/호스트명만(공백·특수문자·선행 - 불가)';
  const ssrf = ssrfBlockReason(`https://${host}`);
  if (ssrf) return `host 차단: ${ssrf}`;
  if (!String(input.username || '').trim()) return '접속 계정을 입력하세요.';
  // 제어문자 차단(v2.311 적대적 검증 확정 결함 수정): 개행 등 제어문자가 든 비밀번호(여러 줄
  // 붙여넣기 사고)는 vplex v1 처럼 값을 헤더로 싣는 수집기에서 undici TypeError 메시지에
  // **값 전문이 포함**되어 스냅샷/UI/중앙 push 로 유출된다. 저장 시점에 값 미포함 오류로 거부
  // (SSH 등 헤더 미사용 경로도 제어문자 비밀번호는 실사용 사례가 없어 전 타입 일괄 적용).
  if (/[\x00-\x1f\x7f]/.test(String(input.password ?? ''))) return '비밀번호에 제어문자(개행·탭 등)가 포함되어 있습니다 — 붙여넣기 내용을 확인하세요.'; // eslint-disable-line no-control-regex
  // v3.89.0 아이실론 변경용 계정(OneFS 내장 메뉴의 변경 작업 전용) — 같은 제어문자 규칙 · 이름 길이
  if (/[\x00-\x1f\x7f]/.test(String(input.opPassword ?? ''))) return '변경용 계정 비밀번호에 제어문자(개행·탭 등)가 포함되어 있습니다.'; // eslint-disable-line no-control-regex
  if (input.opUsername !== undefined && (typeof input.opUsername !== 'string' || input.opUsername.length > 128 || /[\x00-\x1f\x7f:]/.test(input.opUsername))) return '변경용 계정 이름 형식이 맞지 않습니다(128자 · 제어문자 · 콜론 금지).'; // eslint-disable-line no-control-regex
  return null;
}

/**
 * 접속처가 바뀌었는가(저장 비밀 승계 금지 판정 — 순수). 전체 점검 23회차 S-1(SAN 스위치 v2.770 sanAccessMoved 와 같은 판단):
 *   연결 테스트가 host 만 비교해, 같은 host 에서 계정 · SSH 포트만 바꿔도 저장 비밀번호로 로그인을 시도했다(계정 잠금 위험 · 테스트는 성공인데 저장은 폐기).
 *   SSH 포트는 이전 · 새 수집 방식이 **둘 다 ssh** 일 때만 비교한다(CSV 왕복의 거짓 폐기 방지 — 아래 saveDevice 주석).
 */
export function storageAccessMoved(existing, input = {}) {
  if (!existing) return false;
  const type = String(input.type || existing.type || '').trim();
  const sshPortIn = Math.max(1, Math.min(65535, Math.floor(Number(input.sshPort)) || 22));
  const bothSsh = normalizeCollectMethod(String(existing.type || '').trim(), String(existing.collectMethod || '')) === 'ssh' && normalizeCollectMethod(type, String(input.collectMethod || '')) === 'ssh';
  return accessMoved(
    { host: existing.host, username: existing.username || '', port: bothSsh ? (existing.sshPort || 22) : '' },
    { host: String(input.host || '').trim(), username: String(input.username || '').trim(), port: bothSsh ? sshPortIn : '' }, ['host', 'username', 'port']);
}

export function saveDevice(input = {}) {
  assertWritable();   // 결정(78 남긴 것 ①): 읽지 못한 빈 목록과 견주지 않는다(중복 · 상한 판정보다 먼저)
  const db = load();
  const issue = deviceInputIssue(input);
  if (issue) throw new Error(issue); // 검증 규칙은 deviceInputIssue 단일 소스(위 주석)
  const type = String(input.type || '').trim();
  const name = String(input.name || '').trim();
  const host = String(input.host || '').trim();
  const username = String(input.username || '').trim();
  const agent = String(input.agent || '').trim();
  const datacenterId = String(input.datacenterId || '').trim();

  const existing = input.id ? db.devices.find((d) => d.id === input.id) : null;
  // 24회차(SAN #5 의 형제): 사본에 고치고 쓰기 성공 뒤에만 메모리를 바꾼다(저장 실패에도 폴러 · 엣지 배포가 저장 안 된 값을 쓰던 것)
  const dev = existing ? { ...existing } : { id: `st-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, createdAt: Date.now(), pulled: false };
  // 전체 점검 23회차 S-2(재현): 중복(host+type) 검사가 신규 등록에만 있어, 기존 장비를 다른 장비와 같은 host 로 고치면 같은 어레이가 두 대가 됐다
  //   (증가량 · 보고표 · 전력 합계 이중 계산 · 세션 둘 · CSV 멱등 키 깨짐). 수정도 **자기 자신을 뺀** 등록부와 견준다 — 메모리를 바꾸기 전에.
  //   27회차 반증 D-6: 수정은 **이번 수정이 키(host · type)를 바꿀 때만** 견준다 — 예전(검사 없는 수정)에 이미 생긴 중복 두 대가
  //   비활성화 · 비밀번호 저장까지 둘 다 잠기던 것(삭제만 남았다). 이미 있던 충돌은 막지 않는다.
  if (existing && (String(existing.host || '').trim() !== host || String(existing.type || '').trim() !== type)) {
    const dupU = duplicateIssue(db.devices.filter((d) => d !== existing), { host, type });
    if (dupU) { const e = new Error(dupU.message); e.conflict = dupU.conflict; throw e; }
  }
  // 접속처 변경 시 비번 이월 금지(uagmon M3) — 새 비번을 명시해야 저장된다.
  // v2.607(감사 SEC2607-07·LEFT2607-06): 예전에는 host 만 봤다 — username·SSH 포트를 바꿔도 옛 비밀번호가 새 계정·포트로
  //   로그인 시도됐다(계정 잠금 위험). 공용 판정 accessMoved(host·username·port)를 쓴다. ⚠ agent(수집 엣지) 변경은
  //   승계한다 — 위임 수집에 비밀번호가 필요하고 접속처(장비)는 같다. 버린 키는 droppedSecrets 로 응답에 싣는다.
  //   SSH 포트는 **이전·새 수집 방식이 둘 다 ssh 일 때만** 비교한다 — CSV 내보내기는 ssh 가 아니면 포트 칸을 비워
  //   (csv.js exportedSshPort) 왕복만으로 포트가 기본값으로 바뀌어 보이고, 그때 쓰지 않는 포트로 비밀을 버리면 거짓 폐기다.
  const moved = storageAccessMoved(existing, { ...input, type, host, username });   // 23회차 S-1: 저장 · 단건 · 대량 연결 테스트가 같은 판정
  const password = String(input.password ?? '');
  let droppedSecrets = [];
  // v3.111 3차 반증 3: 감사 기록의 '(바뀜)' 은 **실제로 새 비밀을 저장한 키만** — 라우트가 요청 본문으로 추정하면 비아이실론의 opPassword ·
  //   opUsername 생략(이전 계정 유지) 같은 경우에 저장 동작과 어긋났다. 판정은 저장하는 이 자리 하나다(라우트는 이 목록을 기록에 쓰고 응답에서 뺀다).
  const changedSecrets = [];
  if (password) { dev.password = password; changedSecrets.push('password'); }
  else if (moved) droppedSecrets = dropCarriedSecrets(dev, input, ['password']);
  // 수집 방식(v2.405): 타입별 허용 목록은 types.js COLLECT_METHODS 단일 소스다. 예전에는
  // 여기에 'isilon 이면 ssh/api, 아니면 api' 를 하드코딩해 두어 등록 폼(프론트)과 규칙이 두 곳에
  // 흩어져 있었고, 새 방식을 추가할 때 한쪽만 고치면 조용히 어긋났다. 허용되지 않는 값은 그
  // 타입의 기본값으로 보정한다(유령 값이 저장돼 수집기가 오동작하는 것을 막는다).
  const collectMethod = normalizeCollectMethod(type, String(input.collectMethod || ''));
  const sshPort = Math.max(1, Math.min(65535, Math.floor(Number(input.sshPort)) || 22));
  Object.assign(dev, { type, name, host, username, agent, datacenterId, collectMethod, sshPort, enabled: input.enabled !== false, note: String(input.note || '').slice(0, 200) });
  // v2.932(2차 ⑨): 노드 부하 5분 표본 — 아이실론만 뜻이 있고 기본 켬. 요청에 없으면 이전 값 유지(옛 화면이 끄지 않게) · 처음이면 켬.
  // v2.952: REST 로 수집하는 어레이(PowerMax · VMAX · PowerStore · Unity)도 같은 토글 — 디렉터 · 노드 · SP 성능 5분 표본(arrayPerf.js). SSH 변형은 경로가 없어 토글을 두지 않는다.
  // v3.46.0: SSH 로 등록한 Unity 도 표본(REST 먼저 · 안 되면 uemcli) — 판정은 arrayPerf.sampleCapableOf 하나.
  const sampleCapable = sampleCapableOf(type, collectMethod);
  if (sampleCapable) dev.nodeLoadEnabled = Object.hasOwn(input, 'nodeLoadEnabled') ? input.nodeLoadEnabled !== false : (existing ? existing.nodeLoadEnabled !== false : true);
  else delete dev.nodeLoadEnabled;
  // v3.89.0 변경용 계정(아이실론만 — OneFS 내장 메뉴의 변경 작업이 이 계정만 쓴다 · 조회는 위 등록 계정):
  //  · opUsername 을 보내지 않으면 그대로 둔다(CSV 가져오기 · 옛 화면) · 빈 글자면 지운다.
  //  · 비밀번호는 빈 값 = 기존 유지. 단 주소(host)나 변경용 계정 이름이 바뀌면 새 비밀번호를 주지 않는 한 버린다(secretCarry 규칙 — 옛 비밀을 새 대상 · 새 계정으로 보내지 않는다).
  //    반증 L2: 조회 계정 이름 · SSH 포트 변경(moved)은 변경용 계정과 무관하다 — 주소 · 변경용 계정 이름만 본다.
  //  · 저장 모양은 { username, password } — secretVault 가 중첩 객체의 'password' 를 봉인한다(SECRET_FIELDS 정확 일치).
  if (type !== 'isilon') delete dev.opAccount;
  else {
    const prevOp = existing?.opAccount || null;
    const opUser = input.opUsername === undefined ? (prevOp?.username || '') : String(input.opUsername).trim();
    const opPass = String(input.opPassword ?? '');
    if (!opUser) { if (prevOp?.password) droppedSecrets.push('opPassword'); delete dev.opAccount; }
    else {
      const hostMoved = !!existing && accessMoved({ host: existing.host }, { host }, ['host']);
      const opMoved = !!prevOp && (hostMoved || String(prevOp.username || '') !== opUser);
      const pw = opPass || (opMoved ? '' : String(prevOp?.password || ''));
      if (!opPass && opMoved && prevOp?.password) droppedSecrets.push('opPassword');
      if (opPass) changedSecrets.push('opPassword');
      dev.opAccount = { username: opUser, ...(pw ? { password: pw } : {}) };
    }
  }
  if (!existing) {
    if (db.devices.length >= MAX_DEVICES) throw new Error(`장비는 최대 ${MAX_DEVICES}개까지 등록할 수 있습니다.`);
    // v2.522: 중복이면 **어느 장비와 충돌하는지** 함께 던진다(사용자 신고 '표에는 없는데
    // 있다고 나온다' — 판정은 등록부 전체인데 화면은 법인·타입 칩으로 걸러져 있었다).
    // 규칙(host+type)은 그대로다 — CSV 가져오기 멱등성 키와 같은 것이라 바꾸면 왕복에서
    // 장비가 중복 생성된다(storage/duplicate.js 머리말 참조).
    const dup = duplicateIssue(db.devices, { host, type });
    if (dup) { const e = new Error(dup.message); e.conflict = dup.conflict; throw e; }
  }
  const next = existing ? db.devices.map((d) => (d === existing ? dev : d)) : [...db.devices, dev];
  persist(next);
  db.devices = next;
  return { ...publicDevice(dev), ...(droppedSecrets.length ? { droppedSecrets } : {}), changedSecrets };
}

export function deleteDevice(id) {
  assertWritable();   // 결정(78 남긴 것 ①): '장비를 찾을 수 없습니다' 404 보다 먼저
  const db = load();
  const i = db.devices.findIndex((d) => d.id === id);
  if (i < 0) return false;
  const next = db.devices.filter((_, j) => j !== i);
  persist(next); db.devices = next;   // 쓰기 성공 뒤에만
  return true;
}

/**
 * 이 노드가 수집할 장비(순수 판정 — storageMon.test.js 고정).
 * 중앙(centralUrl 미설정)= agent '' 장비 · 엣지 = agent 가 내 이름(대소문자 무시)인 장비.
 * ⚠ 엣지의 AGENT_NAME 기본값이 hostname 이라, 중앙 여부는 이름이 아니라 centralUrl 로 가른다
 *   (중앙은 CENTRAL_URL 을 설정하지 않는다 — svcmonPush 등 기존 위임 축과 동일 판별).
 */
export function devicesForThisNode({ devices = load().devices, agentName = config.agent.name, isEdge = !!config.agent.centralUrl } = {}) {
  return coreDevicesForThisNode(devices, { agentName, isEdge }); // v2.613 DEPS2613-04: 판정은 util/registryCore.js 하나
}

/** 특정 엣지 몫 장비(중앙의 config 서빙용 — 비밀번호 포함: 엣지가 장비에 로그인해야 한다). */
export function devicesForAgent(agentName) {
  return coreDevicesForAgent(load().devices, agentName); // v2.613 DEPS2613-04: 빈 이름은 빈 배열(중앙 직접 장비와 짝지어지지 않게)
}

/**
 * 엣지: 중앙 pull 결과 반영 — 내 몫 장비를 통째로 교체(merge 아님: 중앙이 진실의 원천이라
 * 중앙에서 지운 장비가 엣지에 유령으로 남으면 안 됨). pulled:true 로 표시해 엣지 로컬 등록과
 * 구분(엣지 UI 는 등록을 안 쓰지만 파일을 열어본 운영자가 출처를 알 수 있게).
 */
export function applyPulledDevices(list) {
  const db = load();
  const { keep, mine: before } = splitForPull(db.devices, list, config.agent.name); // 남의 것/로컬은 보존(받은 id 는 빼고 — 같은 id 가 둘이 되지 않게)
  const all = [...keep, ...(list || []).map((d) => ({ ...d, pulled: true }))];
  persist(all); db.devices = all;   // 쓰기 성공 뒤에만
  // v2.596(감사 EF-3 — 재현): 이 엣지에서 빠진 장비(삭제·다른 엣지로 이동)의 id 를 돌려준다 — 호출부가 로컬 스냅샷을 지워야
  //   다음 push 에 유령 장비로 실리지 않는다(SAN 스위치와 같은 규칙).
  const now = new Set((list || []).map((d) => String(d.id)));
  return { count: db.devices.length, removed: [...before].filter((id) => !now.has(id)) };
}

/**
 * v2.708 데모(mock) 시드 전용 — 등록부가 **비어 있을 때만** 주어진 장비를 넣는다(실데이터를 덮지 않는다).
 * 호출부(mock/demo/storage.js)가 mock 모드인지 판정한다. id 는 호출부가 `mock-` 접두로 정한다(live 폴러가 건너뛴다).
 * 검증은 deviceInputIssue 단일 소스를 그대로 탄다(형식이 틀린 시드는 버리고 개수를 돌려준다).
 * 등록부를 못 읽은 상태(손상 보존)면 시드하지 않는다 — 손상 파일 자리에 데모 장비를 쓰면 복구 단서가 사라진다.
 * @returns {{seeded:number, skipped:number, reason?:string}}
 */
export function seedDevicesIfEmpty(list) {
  const db = load();
  if (loadErr.get()) return { seeded: 0, skipped: 0, reason: 'registry-unreadable' };
  if (db.devices.length) return { seeded: 0, skipped: 0, reason: 'not-empty' };
  const skipped = pushDemoDevices(db, list);
  const seeded = db.devices.length;
  if (seeded) persist();
  return { seeded, skipped };
}

/**
 * v3.26.0: 데모 보충 — 등록부가 **데모(mock-) 장비뿐**일 때 없는 id 만 덧붙인다(v2.914 이전 규모로 시드된 데모 설치본이 시연 규모로 늘게).
 * 사람이 등록한 장비가 하나라도 있으면 아무것도 하지 않는다. mock/demo/storage.js 만 부른다.
 */
export function topUpDemoDevices(list) {
  const db = load();
  if (loadErr.get()) return { added: 0, reason: 'registry-unreadable' };
  if (db.devices.some((d) => !String(d.id || '').startsWith('mock-'))) return { added: 0, reason: 'real-entries' };
  const have = new Set(db.devices.map((d) => String(d.id)));
  const before = db.devices.length;
  pushDemoDevices(db, (Array.isArray(list) ? list : []).filter((d) => d && !have.has(String(d.id))));
  const added = db.devices.length - before;
  if (added) persist();
  return { added };
}

function pushDemoDevices(db, list) {
  let skipped = 0;
  for (const d of Array.isArray(list) ? list : []) {
    if (!d || typeof d !== 'object' || !String(d.id || '').startsWith('mock-') || deviceInputIssue(d)) { skipped += 1; continue; }
    db.devices.push({
      id: String(d.id), createdAt: Date.now(), pulled: false,
      type: d.type, name: d.name, host: d.host, username: d.username, password: String(d.password || ''),
      agent: String(d.agent || ''), datacenterId: String(d.datacenterId || ''),
      collectMethod: normalizeCollectMethod(d.type, String(d.collectMethod || '')), sshPort: 22,
      enabled: d.enabled !== false, note: String(d.note || '').slice(0, 200),
    });
  }
  return skipped;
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

export function _resetForTest() { _db = null; loadErr.clear(); }

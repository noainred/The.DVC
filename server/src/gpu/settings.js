/**
 * GPU 게스트 수집 설정 — 어떤 법인(vCenter)의 패스쓰루 GPU VM을 게스트 OS 계정으로
 * 모니터링할지, 폴링 주기/동시성/타임아웃, 그리고 vCenter별 게스트 OS 자격증명을
 * 보관한다. config/gpu-guest.json (gitignore, 0600 — 비밀번호 포함)에 저장하며,
 * 클라이언트로 내보낼 때는 비밀번호를 가린다.
 */

import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { keepLostSeals } from '../security/keepSealed.js';
import { openSecretsDeep, sealSecretsDeep } from '../security/secretVault.js'; // 자격증명 저장 방식(평문/암호화, v2.296) — 로드 시 복호·저장 시 봉인
import { makeSettingsLoadError } from '../util/settingsLoadError.js';
import { atomicWriteFileSync, preserveCorrupt, fileWriteProblem } from '../util/atomicWrite.js'; // 자격증명 파일 규칙(v2.322): 원자적 쓰기 + 로드 손상 보존
import { clampSetting } from '../util/clampSetting.js';
import { secretProvided } from '../util/secretCarry.js'; // v2.611 LEFT2611-03: 계정명이 바뀌면 저장 비밀번호를 승계하지 않는다
import { parseJsonObject } from '../util/jsonObject.js'; // v3.17.2: 객체가 아닌 JSON(수 · 글자 · 배열)은 깨진 JSON 과 같이 — 손상 보존 경로로
import { fileUndoPoint } from '../util/fileUndo.js';
import { acctKeyOf, forgetVm, forgetShared } from '../ossec/acctGate.js';   // 19회차(반증 R18-M2 ②): 저장 계정이 바뀐 VM · vCenter 를 옛 키의 확인 후보에서 뺀다(장부 메모리만)

const FILE = path.join(config.configDir, 'gpu-guest.json');

const DEFAULTS = {
  enabled: false,
  pollIntervalMs: 60_000, // 1분
  concurrency: 4,         // 동시에 게스트 작업할 VM 수(고RTT 보호)
  timeoutMs: 20_000,      // VM당 게스트 작업 타임아웃
  maxVmsPerVcenter: 1000, // 법인당 한 주기 최대 처리 VM(폭주 방지 안전상한)
  // 수집 방식: 'guestops'=VMware Tools 게스트작업 · 'ssh'=게스트 IP로 직접 SSH+nvidia-smi
  //          · 'auto'(기본)=게스트작업 먼저, 실패하면 SSH 폴백(+VM별 성공 방식 학습). 추가 설정 없이
  //            게스트작업(VGAuth) 인증이 막히는 VM만 자동으로 SSH로 수집된다.
  collectMethod: 'auto',
  sshPort: 22,
  // { [vcenterId]: { enabled, username, password, vms: { [vmId]: { username, password } } } }
  //  - username/password : 법인 공용(기본) 계정 — 같은 계정 쓰는 VM에 적용(선택)
  //  - vms[vmId]         : VM별 계정 override(VM마다 계정이 다를 때). 있으면 공용보다 우선.
  vcenters: {},
};

// 전체 점검 36회차 F4(재현): 손상 · 읽기 오류를 기억하고 그동안 관리자 저장을 거절한다 — 예전에는 빈 값으로 돌고 저장을 막지 않아 손상 뒤 첫 PUT 이
//   주 파일을 그 vCenter 하나만으로 만들었다. 읽기 오류(EACCES · EISDIR)는 옮기지 않는다. 엣지의 중앙 배포 적용(applyPulled)은 막지 않는다(중앙이 원본).
const _loadErr = makeSettingsLoadError(() => FILE, { label: 'GPU 게스트 수집 설정(게스트 계정) — 확정하면 빈 설정으로 시작합니다(손상 보존본은 그대로 · 계정은 다시 입력)', confirm: () => { fs.mkdirSync(path.dirname(FILE), { recursive: true }); atomicWriteFileSync(FILE, JSON.stringify({}, null, 2), { mode: 0o600 }); _loadErr.ok(); } });
export function gpuGuestSettingsLoadError() { readFile(); return _loadErr.get(); }
/** 설정과 읽기 오류를 **한 번 읽어** 함께 준다 — 따로 물으면 파일 전체를 두 번 읽고 푼다(VM 전용 항목 8,000개에서 한 번에 약 0.1초). */
export function gpuGuestSettingsNow() { const settings = loadGpuGuestSettings(); return { settings, error: _loadErr.get() }; }
/** 지금 이 파일에 쓸 수 없는 이유(없으면 null) — 파일 크기만큼 실제로 써 본다(일괄 비밀번호 변경이 VM 을 바꾸기 전에 묻는다). */
export function gpuGuestFileRefusal() { const c = fileWriteProblem(FILE); return c ? { status: 503, code: 'registry-write-failed', reason: `게스트 계정 설정 파일(gpu-guest.json)을 쓸 수 없습니다(${c}) — 디스크 여유와 파일 권한을 확인하세요.` } : null; }
function readFile() {
  // 134회차: `fs.existsSync` 가드는 stat 실패(폴더 수준 EACCES · EIO · ESTALE)를 '없음' 으로 읽어 빈 설정을 표지 없이 줬다(저장 거절이 풀려 첫 PUT 이 원본을 덮는다) — ENOENT 만 없음.
  let text;
  try { text = fs.readFileSync(FILE, 'utf8'); } catch (e) { if (e?.code === 'ENOENT') _loadErr.missing(); else _loadErr.readError(e); return {}; }
  // v2.322 보안 감사(자격증명 파일 규칙): 파싱 실패 시 손상본을 보존한 뒤 빈 값 반환 —
  // 그냥 {} 를 넘기면 다음 저장이 온전했던 원본을 빈 목록으로 덮어써 게스트 OS 계정이 영구 유실된다.
  try { const v = openSecretsDeep(parseJsonObject(text)); _loadErr.ok(); return v; }
  catch (e) { _loadErr.corrupt(e); preserveCorrupt(FILE, e.message); return {}; } // v2.296 게스트 OS 계정 복호(메모리 평문)
}

/**
 * v2.916 설정 메뉴 상태 배지용 — '켜짐' 하나만 읽는다(게스트 비밀번호를 복호하지 않는다 · 파일 크기/mtime 이 같으면 다시 읽지 않는다).
 * loadGpuGuestSettings 는 VM 별 계정 재정의 전부를 복호해 배지 계산이 재정의 수에 비례해 느려졌다(반증 D6 — 3,000개 추정 41ms).
 * 파일이 없으면 기본값. 파싱 실패는 **던진다**(→ 배지 '?') — 손상 보존은 주 로더(readFile)가 한다.
 */
let _enabledMemo = null;
export function gpuGuestEnabledLight() {
  let st;
  try { st = fs.statSync(FILE); } catch (e) { if (e?.code === 'ENOENT') return DEFAULTS.enabled === true; throw e; }
  if (_enabledMemo && _enabledMemo.mtimeMs === st.mtimeMs && _enabledMemo.size === st.size) return _enabledMemo.v;
  const p = JSON.parse(fs.readFileSync(FILE, 'utf8')) || {};
  const v = (p.enabled ?? DEFAULTS.enabled) === true;
  _enabledMemo = { mtimeMs: st.mtimeMs, size: st.size, v };
  return v;
}

/** 이 파일을 지금 그대로 되돌리는 함수(한 틱 안에서만 — util/fileUndo.js). 이 모듈은 메모리 사본이 없다. */
export const guestSettingsUndoPoint = () => fileUndoPoint(FILE);

export function loadGpuGuestSettings() {
  const p = readFile();
  return {
    enabled: p.enabled ?? DEFAULTS.enabled,
    pollIntervalMs: clamp(p.pollIntervalMs, 10_000, 86_400_000, DEFAULTS.pollIntervalMs),
    concurrency: clamp(p.concurrency, 1, 32, DEFAULTS.concurrency),
    timeoutMs: clamp(p.timeoutMs, 3_000, 120_000, DEFAULTS.timeoutMs),
    maxVmsPerVcenter: clamp(p.maxVmsPerVcenter, 1, 100_000, DEFAULTS.maxVmsPerVcenter),
    collectMethod: ['guestops', 'ssh', 'auto'].includes(p.collectMethod) ? p.collectMethod : DEFAULTS.collectMethod,
    sshPort: clamp(p.sshPort, 1, 65_535, DEFAULTS.sshPort),
    vcenters: p.vcenters && typeof p.vcenters === 'object' ? p.vcenters : {},
  };
}

function clamp(v, min, max, dflt) {
  const n = Number(v);
  if (!Number.isFinite(n)) return dflt;
  return Math.max(min, Math.min(max, n));
}

// v2.600 T2600-05: 부분 패치의 숫자 칸 — 빈 값·null·숫자 아님은 **미지정**(이전 값 유지). 예전 clamp 는
// Number('')===0 을 하한으로 올려 빈 칸 하나가 주기 10초·sshPort 1·timeout 3초·maxVms 1 이 됐다(v2.596 규약).
// 명시적 0 은 값이다(하한으로 올라간다). 반올림하지 않는다(예전 clamp 와 같다).
function patchNum(v, min, max, prev) {
  return clampSetting(v, { min, max, def: prev, round: false });
}

/**
 * 현재 설정(cur)에 partial을 병합해 새 설정 객체를 반환한다(순수 함수 — 디스크 접근 없음).
 * 로컬 저장(saveGpuGuestSettings)과 중앙의 'agent별 배포 설정' 저장이 동일 병합 규칙을 공유한다.
 */
// v2.611(LEFT2611-03): 계정명이 바뀐 수정에서 비밀번호를 새로 주지 않았으면 저장 비밀번호를 **승계하지 않는다**
//   (v2.503 S-2 · v2.607 SEC2607-07 `accessMoved(host·port·username)` 의 형제 누락). 예전에는 username 만 'x' 로
//   바꾸면 이전 계정의 비밀번호가 새 계정명으로 게스트 로그인에 쓰였다(틀린 조합의 반복 로그인 = 계정 잠금 위험).
//   접속 주소(VM IP)는 계정 신원이 아니라 이 판정에 넣지 않는다 — 고정 IP 는 VM 이 보고한 IP 중에서만 고를 수 있다(v2.606).
const normUser = (v) => String(v ?? '').trim().toLowerCase();
function carriedPw(prevUser, newUserRaw, pwRaw, prevPw, dropped, key) {
  if (pwRaw !== undefined && pwRaw !== '') return String(pwRaw);
  const moved = newUserRaw !== undefined && normUser(newUserRaw) !== normUser(prevUser);
  if (moved && prevPw && !secretProvided(pwRaw)) { dropped.push(key); return ''; }
  return prevPw || '';
}

/**
 * 비밀 칸(엣지 배포 사본도 같이 쓴다 — at 은 엣지 이름) — 이어받아도 되는가는 계정 이름(위 carriedPw 와 같다). 계정 이름이 없거나 비밀번호 없는 계정이면 비어 있는 것이 정상이다.
 */
export function* guestSecretSlots(s, at = '') {
  for (const [id, v] of Object.entries(s?.vcenters && typeof s.vcenters === 'object' ? s.vcenters : {})) {
    if (!v || typeof v !== 'object') continue;
    for (const [user, field] of [['username', 'password'], ['winUsername', 'winPassword']]) if (normUser(v[user])) yield { id: `${at}\n${id}`, same: normUser(v[user]), box: v, field };
    for (const [vmId, c] of Object.entries(v.vms && typeof v.vms === 'object' ? v.vms : {})) if (c && typeof c === 'object' && c.passwordless !== true && normUser(c.username)) yield { id: `${at}\n${id}\n${vmId}`, same: normUser(c.username), box: c, field: 'password' };
  }
}
const sealedText = (next) => JSON.stringify(sealSecretsDeep(keepLostSeals(FILE, next, guestSecretSlots)), null, 2);   // 암호화 모드면 공용 · VM별 비밀번호 봉인 · 지금 키로 못 연 값의 암호문은 그대로

export function mergeGpuGuestSettings(cur, partial = {}, dropped = []) {
  const next = { ...DEFAULTS, ...cur };
  if (partial.enabled !== undefined) next.enabled = Boolean(partial.enabled);
  next.pollIntervalMs = patchNum(partial.pollIntervalMs, 10_000, 86_400_000, next.pollIntervalMs);
  next.concurrency = patchNum(partial.concurrency, 1, 32, next.concurrency);
  next.timeoutMs = patchNum(partial.timeoutMs, 3_000, 120_000, next.timeoutMs);
  next.maxVmsPerVcenter = patchNum(partial.maxVmsPerVcenter, 1, 100_000, next.maxVmsPerVcenter);
  if (partial.collectMethod !== undefined) next.collectMethod = ['guestops', 'ssh', 'auto'].includes(partial.collectMethod) ? partial.collectMethod : DEFAULTS.collectMethod;
  next.sshPort = patchNum(partial.sshPort, 1, 65_535, next.sshPort);
  next.vcenters = { ...(cur.vcenters || {}) };
  if (partial.vcenters && typeof partial.vcenters === 'object') {
    for (const [id, v] of Object.entries(partial.vcenters)) {
      const prev = next.vcenters[id] || {};
      const merged = {
        enabled: v.enabled !== undefined ? Boolean(v.enabled) : (prev.enabled ?? false),
        // username/password = Linux(기본) 공용 계정
        username: v.username !== undefined ? String(v.username || '') : (prev.username || ''),
        // 빈 비밀번호 = 기존 유지
        password: carriedPw(prev.username, v.username, v.password, prev.password, dropped, 'password'),
        // winUsername/winPassword = Windows 공용 계정(별도). 비우면 Linux 계정으로 폴백.
        winUsername: v.winUsername !== undefined ? String(v.winUsername || '') : (prev.winUsername || ''),
        winPassword: carriedPw(prev.winUsername, v.winUsername, v.winPassword, prev.winPassword, dropped, 'winPassword'),
        vms: { ...(prev.vms || {}) }, // VM별 자격증명 override
        // VM별 SSH 접속 IP 고정(다중 NIC일 때). 자격증명(vms)과 독립 — 공용 계정 VM도 지정 가능.
        vmIps: { ...(prev.vmIps || {}) },
      };
      if (v.vmIps && typeof v.vmIps === 'object') {
        for (const [vmId, ip] of Object.entries(v.vmIps)) {
          const t = String(ip || '').trim();
          if (t) merged.vmIps[vmId] = t; else delete merged.vmIps[vmId]; // 빈 값 = 자동(모든 IP)으로 복귀
        }
      }
      if (v.vms && typeof v.vms === 'object') {
        for (const [vmId, cred] of Object.entries(v.vms)) {
          if (cred === null) { delete merged.vms[vmId]; continue; } // 공용으로 전환 = override 제거
          const pv = merged.vms[vmId] || {};
          merged.vms[vmId] = cred.passwordless
            // passwordless = 비번 없는 계정(빈 비번으로 인증). 저장값으로 폴백하지 않는다.
            ? { username: String(cred.username ?? pv.username ?? ''), password: '', passwordless: true }
            : {
              username: cred.username !== undefined ? String(cred.username || '') : (pv.username || ''),
              password: carriedPw(pv.username, cred.username, cred.password, pv.password, dropped, 'password'),
            };
        }
      }
      next.vcenters[id] = merged;
    }
  }
  return next;
}

/**
 * v2.743(RECENT-01): 저장된 설정 사본에서 **빈 바탕 기본값이 아닌 값만** 부분 패치로 뽑는다(순수 — 디스크 접근 없음).
 *   중앙 배포 사본(central/agentGpuGuestConfig.js)의 대소문자 중복을 합칠 때, 최근 사본을 옛 사본 위에 이 패치로 얹는다.
 *   v2.741 까지 대소문자만 다른 이름으로 저장하면 **빈 바탕({}) 위에** 부분 본문만 얹은 사본이 생겼다 — 그 사본의
 *   enabled:false·username:''·password:''·기본 주기는 '관리자가 끈 값' 이 아니라 **바탕에서 온 기본값**일 수 있어, 그대로 이기게 두면
 *   정확한 이름의 엣지에서 수집이 꺼지고 공용 계정이 비워졌다. 그래서 DEFAULTS 와 같은 값·빈 문자열은 패치에 넣지 않는다(= 옛 값 유지).
 *   VM 계정(vms)·고정 IP(vmIps)는 그대로 싣는다 — mergeGpuGuestSettings 가 합집합으로 합치고 같은 VM 은 이 값이 이긴다
 *   (빈 비밀번호는 같은 계정이면 옛 값을 유지하고, 계정이 바뀌었으면 승계하지 않는다 — v2.611 규칙 그대로).
 *   ⚠ null VM 계정은 넣지 않는다 — 패치의 null 은 '지움' 이다(저장된 사본에는 생기지 않지만 손으로 고친 파일이 있을 수 있다).
 */
export function gpuGuestNonDefaultPatch(copy) {
  const c = copy && typeof copy === 'object' && !Array.isArray(copy) ? copy : {};
  const p = {};
  if (c.enabled === true) p.enabled = true;
  for (const f of ['pollIntervalMs', 'concurrency', 'timeoutMs', 'maxVmsPerVcenter', 'sshPort']) {
    const n = typeof c[f] === 'number' && Number.isFinite(c[f]) ? c[f] : null;
    if (n != null && n !== DEFAULTS[f]) p[f] = n;
  }
  if (['guestops', 'ssh'].includes(c.collectMethod)) p.collectMethod = c.collectMethod; // 'auto' = 기본값
  const vcs = c.vcenters && typeof c.vcenters === 'object' && !Array.isArray(c.vcenters) ? c.vcenters : {};
  const out = {};
  for (const [id, v] of Object.entries(vcs)) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
    const pv = {};
    if (v.enabled === true) pv.enabled = true;
    for (const f of ['username', 'password', 'winUsername', 'winPassword']) if (typeof v[f] === 'string' && v[f] !== '') pv[f] = v[f];
    const vms = {};
    for (const [vmId, cred] of Object.entries(v.vms && typeof v.vms === 'object' ? v.vms : {})) if (cred && typeof cred === 'object' && !Array.isArray(cred)) vms[vmId] = { ...cred };
    if (Object.keys(vms).length) pv.vms = vms;
    const ips = {};
    for (const [vmId, ip] of Object.entries(v.vmIps && typeof v.vmIps === 'object' ? v.vmIps : {})) if (typeof ip === 'string' && ip.trim()) ips[vmId] = ip;
    if (Object.keys(ips).length) pv.vmIps = ips;
    out[id] = pv;
  }
  if (Object.keys(out).length) p.vcenters = out;
  return p;
}

/**
 * 19회차(반증 R18-M2 ② — 손으로 바꾼 저장 계정): 바꾸기 전 · 뒤 설정에서 저장 계정(resolveVmCreds — 장부 키)이 바뀐 자리(순수 — 디스크 · 장부 없음).
 *   vm     — VM 전용 칸이 있거나 있던 VM 에서 그 VM 의 계정이 바뀐 것(옛 계정: 전용 칸 · 없었으면 공용 계정 — Linux · Windows 둘 다 본다: 스냅샷 없이 OS 를 모른다).
 *   shared — 공용 계정(Linux 'vc' · Windows 'vc-win')이 바뀐 vCenter(전용 칸 없는 VM 들 — VM id 를 모르니 그 vCenter · 그 출처의 후보로 뺀다) · keep: 전용 칸이 옛 공용 키와 같은 VM.
 * 비밀번호를 돌려주지만 메모리에서만 쓴다(장부는 해시 키만 본다). @returns {{ vm: {vcId, vmId, creds}[], shared: {vcId, source, creds, keep: string[]}[] }}
 */
export function changedGuestKeys(before, after) {
  const out = { vm: [], shared: [] };
  const bv = before?.vcenters && typeof before.vcenters === 'object' ? before.vcenters : {};
  const av = after?.vcenters && typeof after.vcenters === 'object' ? after.vcenters : {};
  const key = (c) => (c?.username ? acctKeyOf(c) : '');
  for (const id of new Set([...Object.keys(bv), ...Object.keys(av)])) {
    const b = bv[id] && typeof bv[id] === 'object' ? bv[id] : {}; const a = av[id] && typeof av[id] === 'object' ? av[id] : {};
    for (const [u, p, source] of [['username', 'password', 'vc'], ['winUsername', 'winPassword', 'vc-win']]) {
      const old = b[u] ? { username: String(b[u]), password: String(b[p] ?? '') } : null;
      if (!old || key(old) === key(a[u] ? { username: String(a[u]), password: String(a[p] ?? '') } : null)) continue;
      const keep = Object.entries(a.vms && typeof a.vms === 'object' ? a.vms : {}).filter(([, c]) => c?.username && key({ username: c.username, password: c.password || '' }) === key(old)).map(([vmId]) => vmId);
      out.shared.push({ vcId: id, source, creds: old, keep });
    }
    const vmIds = new Set([...Object.keys(b.vms && typeof b.vms === 'object' ? b.vms : {}), ...Object.keys(a.vms && typeof a.vms === 'object' ? a.vms : {})]);
    for (const vmId of vmIds) {
      const olds = [false, true].map((w) => resolveVmCreds({ vcenters: { [id]: b } }, id, vmId, w)).filter((c) => c?.username);
      const news = new Set([false, true].map((w) => key(resolveVmCreds({ vcenters: { [id]: a } }, id, vmId, w))).filter(Boolean));
      const seen = new Set();
      for (const c of olds) { const k = key(c); if (news.has(k) || seen.has(k)) continue; seen.add(k); out.vm.push({ vcId: id, vmId, creds: { username: c.username, password: c.password } }); }
    }
  }
  return out;
}
/** 19회차: 바뀐 저장 계정을 장부의 옛 키 확인 후보에서 뺀다(던지지 않는다 — 장부 정리 실패는 저장을 막지 않는다). @returns {number} 뺀 후보 수(키 · 자리마다) */
function forgetChanged(before, after) {
  let n = 0;
  try {
    const d = changedGuestKeys(before, after);
    for (const x of d.vm) if (forgetVm(x.creds, x.vcId, x.vmId)) n += 1;
    for (const x of d.shared) n += forgetShared(x.creds, x.vcId, x.source, x.keep);
  } catch { /* 장부 정리 실패는 저장 결과에 영향 없음 */ }
  return n;
}

/** Persist a partial update. vcenters는 병합하며, 빈 password는 기존 값을 유지한다. */
export function saveGpuGuestSettings(partial, dropped = []) {
  const cur = readFile();
  if (_loadErr.get()) {   // 36회차 F4
    const e = new Error('GPU 게스트 설정(gpu-guest.json)을 읽지 못한 상태라 저장하지 않았습니다 — 서비스 점검에서 확정하거나 손상 보존본을 되돌리고 재시작하세요(지금 저장하면 이 vCenter 만 남습니다).');
    e.code = 'settings-unreadable'; e.status = 409; throw e;
  }
  const next = mergeGpuGuestSettings(cur, partial, dropped);
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  // 원자적 쓰기(v2.322): writeFileSync 는 'w'(선-truncate)라 쓰기 도중 종료 시 0바이트/부분 파일이
  // 남아 자격증명이 유실된다 — atomicWriteFileSync(임시파일+fsync+rename)로 교체.
  atomicWriteFileSync(FILE, sealedText(next), { mode: 0o600 });
  // 19회차(반증 R18-M2 ②): 저장 계정이 바뀐 VM · vCenter 는 옛 키의 확인 후보에서 뺀다 — 화면 저장 · 키볼트 · pwrotate 저장 계정 갱신 어느 길이든(도구가 credsOf 를 넘기지 않아도)
  forgetChanged(cur, next);
  return loadGpuGuestSettings();
}

/**
 * v2.601(감사 EDGE2601-01): **중앙 배포 설정 pull 전용** 병합 — 중앙이 보낸 vCenter 의 VM별 자격증명(vms)·고정 IP(vmIps)는
 * 중앙 사본이 곧 전체다. mergeGpuGuestSettings 는 부분 패치 규칙이라 '입력에 null/빈 값이 있을 때만' 지우는데, 중앙은
 * override 를 지우면 사본에서 **키를 없앨 뿐 삭제 표식을 보내지 않는다** — 그래서 중앙에서 지운 VM 비밀번호·IP 가 엣지에
 * **영원히 남아** 계속 그 계정으로 로그인했다. 여기서는 병합(빈 비밀번호 = 기존 유지 규칙 포함) 뒤, 중앙이 보낸 vCenter 에
 * 대해 중앙 사본에 없는 키를 지운다. 중앙이 보내지 않은 vCenter(엣지 로컬 전용)는 그대로 둔다(중앙에는 vCenter 삭제
 * 경로가 없어, 보내지 않은 vCenter = 중앙이 관리한 적 없는 것이다). 반환 { next, removed:{vms, vmIps} }.
 */
export function mergePulledGpuGuestSettings(cur, pulled = {}) {
  const next = mergeGpuGuestSettings(cur || {}, pulled || {});
  const removed = { vms: 0, vmIps: 0 };
  const src = pulled && typeof pulled.vcenters === 'object' && pulled.vcenters ? pulled.vcenters : {};
  for (const [id, v] of Object.entries(src)) {
    const tgt = next.vcenters[id];
    if (!tgt || !v || typeof v !== 'object') continue;
    const keepVms = new Set(Object.entries(v.vms && typeof v.vms === 'object' ? v.vms : {}).filter(([, c]) => c && typeof c === 'object').map(([k]) => k));
    const keepIps = new Set(Object.entries(v.vmIps && typeof v.vmIps === 'object' ? v.vmIps : {}).filter(([, ip]) => String(ip || '').trim()).map(([k]) => k));
    for (const k of Object.keys(tgt.vms || {})) if (!keepVms.has(k)) { delete tgt.vms[k]; removed.vms++; }
    for (const k of Object.keys(tgt.vmIps || {})) if (!keepIps.has(k)) { delete tgt.vmIps[k]; removed.vmIps++; }
  }
  return { next, removed };
}

/** 중앙 배포 설정 적용(엣지 pull) — mergePulledGpuGuestSettings 로 병합해 원자 저장. 반환 { settings, removed }. */
export function applyPulledGpuGuestSettings(pulled) {
  const cur = readFile();
  const corruptBefore = !!_loadErr.get() && !_loadErr.get().readError;
  const { next, removed } = mergePulledGpuGuestSettings(cur, pulled);
  if (_loadErr.get()?.readError) { const e = new Error('GPU 게스트 설정 파일을 읽지 못해(권한) 중앙 배포를 적용하지 않았습니다.'); e.code = 'settings-unreadable'; throw e; }   // 읽기 오류면 원본을 덮지 않는다
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  atomicWriteFileSync(FILE, sealedText(next), { mode: 0o600 });
  _loadErr.ok();
  forgetChanged(cur, next);   // 19회차(R18-M2 ②): 엣지 — 중앙 배포로 바뀐 저장 계정도 이 프로세스 장부의 옛 키 후보에서 뺀다
  // 38회차 R7(반증): 로컬 파일이 손상된 상태에서 적용하면 중앙 배포분만으로 다시 쓴다 — 엣지 로컬 전용 vCenter 계정은 보존본에만 남는다(중앙은 전부의 원본이 아니다).
  //   조용히 지나가지 않게 결과와 콘솔에 밝힌다.
  if (corruptBefore) console.warn('[gpu-guest] 로컬 gpu-guest.json 이 손상된 상태에서 중앙 배포분만으로 다시 썼습니다 — 이 엣지에만 있던 vCenter 계정은 손상 보존본(gpu-guest.json.corrupt.*)에서 다시 입력하세요.');
  return { settings: loadGpuGuestSettings(), removed, ...(corruptBefore ? { rebuiltFromCorrupt: true } : {}) };
}

/** 비밀번호를 가려 클라이언트로 안전하게 내보낸다(VM별 자격증명 포함). */
export function redactGpuGuestSettings(s) {
  const vcenters = {};
  for (const [id, v] of Object.entries(s.vcenters || {})) {
    const vms = {};
    for (const [vmId, c] of Object.entries(v.vms || {})) vms[vmId] = { username: c.username || '', hasPassword: !!c.password, passwordless: !!c.passwordless };
    vcenters[id] = { enabled: !!v.enabled, username: v.username || '', hasPassword: !!v.password, winUsername: v.winUsername || '', hasWinPassword: !!v.winPassword, vms, vmIps: v.vmIps || {} };
  }
  return { enabled: s.enabled, pollIntervalMs: s.pollIntervalMs, concurrency: s.concurrency, timeoutMs: s.timeoutMs, maxVmsPerVcenter: s.maxVmsPerVcenter, collectMethod: s.collectMethod, sshPort: s.sshPort, vcenters };
}

export function getGuestCreds(vcId) {
  const s = loadGpuGuestSettings();
  const v = s.vcenters[vcId];
  return v && v.username ? { username: v.username, password: v.password || '' } : null;
}

/**
 * VM 단위 게스트 자격증명 해석: VM별 override(자체 계정)가 있으면 그것을, 없으면
 * 법인(vCenter) 공용 계정으로 fallback. 둘 다 없으면 null(수집 대상 아님).
 * 반환 source: 'vm'(VM별) | 'vc'(법인 공용).
 */
export function resolveVmCreds(s, vcId, vmId, isWindows = false) {
  const vc = (s.vcenters || {})[vcId];
  if (!vc) return null;
  const per = (vc.vms || {})[vmId];
  if (per && per.username) return { username: per.username, password: per.password || '', source: 'vm' };
  // OS별 공용 계정: Windows VM이고 Windows 공용 계정이 있으면 그것, 아니면 Linux(기본) 공용 계정으로 폴백.
  if (isWindows && vc.winUsername) return { username: vc.winUsername, password: vc.winPassword || '', source: 'vc-win' };
  if (vc.username) return { username: vc.username, password: vc.password || '', source: 'vc' };
  return null;
}

/** VM별 SSH 접속 고정 IP(다중 NIC일 때 사용자가 지정). 없으면 '' (자동=모든 IP 시도). */
export function resolveVmIp(s, vcId, vmId) {
  return String((((s.vcenters || {})[vcId] || {}).vmIps || {})[vmId] || '').trim();
}

/**
 * OS별 수집 방식 조정. Windows는 기본적으로 OpenSSH 서버(sshd)가 없어 'ssh' 단독이면
 * 수집이 실패하므로, Windows VM은 VMware Tools 게스트 작업(nvidia-smi.exe) 우선인 'auto'로
 * 바꾼다. Linux 및 guestops/auto는 그대로 둔다.
 */
export function resolveCollectMethod(method, isWindows = false) {
  const m = ['guestops', 'ssh', 'auto'].includes(method) ? method : 'auto';
  return (isWindows && m === 'ssh') ? 'auto' : m;
}

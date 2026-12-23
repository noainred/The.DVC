/**
 * 실제 OS 인벤토리 스캐너 — 주기적으로 'DB에 없는(또는 오래된) VM'을 찾아 게스트에서 실제 OS를 읽어 저장.
 * 범위: 전체 vCenter 또는 1개. 주기/대수/재스캔 일수는 설정. 게스트 자격증명은 GPU 게스트 설정 재사용(OS별).
 * 설정: CONFIG_DIR/os-scan.json.
 */

import { clampSetting } from '../util/clampSetting.js';
import fs from 'node:fs';
import { morefOf } from '../vcenter/registry.js';   // v2.447: vcenterId 에 콜론이 있어도 안전한 moref 추출(감사 B1)
import path from 'node:path';
import { config, loadVcenterConfig, vcenterRegistryUnknown } from '../config.js';
import { store } from '../store.js';
import { VimSoapClient, validateGuestCreds, guestManagerRefs, guestLogonAccepted } from '../gpu/guestops.js';
import { loadGpuGuestSettings, resolveVmCreds } from '../gpu/settings.js';
import { detectGuestOs } from './osDetect.js';
import { upsertOs, scanInfoOf, osSummary, pruneMissing, registryVcIds, osStoreStatus } from './osStore.js';   // v3.69: 등록부 id 읽기는 osStore 한 벌(기록기도 쓴다)
import { pickVmOs } from './osActual.js';        // v3.73(실제 OS 5단계): Tools 보고로 이미 확인된 VM 은 게스트에 로그인하지 않는다(판정 한 벌)
import { confidentId } from './osIdentity.js';
import { restCollected } from './vcSource.js';
import { osLatestBatch } from './osRecorder.js';   // 〃 — 꺼졌다 켜진 VM 의 저장소 기준점(osRowKeyOf 규칙 · 일괄 읽기)
import { atomicWriteFileSync, safeLoadText, corruptBackupPath } from '../util/atomicWrite.js';
import { makeJsonFileReader, inRetryWindow } from '../util/jsonFileRead.js';   // 107회차: 읽기 오류 ≠ 손상(공용 읽기 — 30초 간격 재읽기)
import { vcAuthGuard, isVcAuthError } from '../vcenter/restClient.js';
import { splitDirectCollectTargets, skippedCountsOf, directCollectSkipReason } from '../vcenter/collectTarget.js'; // v2.732(B4-01): 직접 수집 대상 판정(store.js 주 폴러와 같은 조건)
import { gpuAuthGuard, isGpuAuthError, guestAccountStopDev } from '../gpu/sshCollect.js';
import { authStopView, authStopText, createAuthBreaker, runWithBreakerWarmup } from '../util/authGuard.js';
// 10회차 D2(사용자 결정 '세 도구를 한 판정 코어로'): 게스트 계정 판정은 OS 보안 점검과 같은 상태 기계 · 디스크 기록 뜻(ossec/acctGate.js createAcctRun) —
//   예전의 확인 없는 '연속 3회' 차단기가 쓴 계정 단위 기록이 OS 보안 주기 회차의 그 vCenter 전체를 무기한 멈췄다(반증 10회차 D2).
import { createAcctRun, planAccounts, makeVcRelogin, ACCT_THRESHOLD, periodicVerdict, isSystemVm, guestCredsOf, shuffleTargets, vmStopOf, COOL_MIN, CRED_COOLDOWN_MS } from '../ossec/acctGate.js';
// 11회차 R11-M1: 대상 준비(vCLS 제외 · Windows VM 에 Linux 공용 계정을 쓰지 않음 · vCenter 안 차례 섞기)도 OS 보안 점검 실행기와 같은 코어(acctGate) —
//   예전에는 스냅샷 차례 그대로 · Windows 에도 Linux 공용 계정으로 돌아, 앞쪽 VM 들의 거부 기록이 OS 보안 주기 회차의 그 vCenter 를 통째로 멈췄다(반증 11회차).
import { demoOn, isMockMode } from '../mock/demo/flags.js';
import { demoRealOs } from '../mock/demo/users.js'; // v2.708 데모(mock 에서만)
import { yieldTurn, createYielder } from '../util/timeSlice.js';   // v3.80: vCenter 마다 · 데모 합성 사이 양보(아래 runDemoOsScan · runOsScanNowInner)

const FILE = path.join(config.configDir, 'os-scan.json');
const DEFAULTS = { enabled: false, intervalMin: 720, scope: 'all', maxVms: 200, rescanDays: 30, concurrency: 4 };

/**
 * 손상 파일 보존 — 파싱 실패를 조용히 기본값으로 리셋하면 스캐너가 꺼지고(enabled=false 기본)
 * lastRun까지 사라져 재기동 직후 전 VM 재스캔이 도는데도 원인을 알 수 없다.
 * <file>.corrupt.<ts>로 옮겨 두고 경고만 — 기동은 계속(기본값).
 */
function backupCorrupt(err) {
  try {
    const bak = corruptBackupPath(FILE);   // v3.25.1: 같은 밀리초 보존본을 덮어쓰지 않게
    fs.renameSync(FILE, bak);
    // v2.744(최종 수정분 검토 RV2744F-LOAD-01): 사유는 요약(safeLoadText) — V8 JSON.parse 오류 원문은 파일 조각을 싣는다(콘솔 → /admin/logs·엣지 로그).
    console.warn(`[osscan] ${FILE} 읽기/파싱 실패(${safeLoadText(err) || '사유 미상'}) — ${bak}로 보존하고 기본 설정으로 시작합니다.`);
  } catch { /* 보존 실패가 기동을 막지 않게 */ }
}

let cache = null;
/*
 * 107회차(재현 — EISDIR): 읽기 오류(EACCES · EIO · EISDIR)는 손상이 아니다 — 예전 catch 하나는 온전한 원본을 .corrupt 로 옮기고 빈 값 · 기본값을 캐시해
 *   다음 저장이 원본 자리를 덮었다. 읽기 단계는 공용 읽기: 원본을 두고 · 캐시하지 않고(30초 간격 재읽기) · 저장을 거절한다(503 settingsUnreadable). parse 실패는 예전과 같다.
 */
const _reader = makeJsonFileReader(() => FILE, { parse: (t) => t, preserve: false, tag: 'os-scan' });
let _readErr = '';
/** 107회차: 읽기 오류 중의 저장 거절 본문(503) 또는 null. */
export function osScanWriteRefusal() {
  loadOsScanSettings();
  return _readErr ? { ok: false, status: 503, code: 'settingsUnreadable', readError: true, reason: `OS 스캔 설정 파일(${path.basename(FILE)})을 읽지 못해 저장하지 않았습니다 — 읽기 오류(${_readErr})이고 원본은 그대로 있습니다. 파일 권한 · 소유자 · 디스크를 확인하세요(30초마다 다시 읽고, 읽히면 저장이 다시 열립니다).` } : null;
}
export function loadOsScanSettings() {
  if (cache) return cache;
  const rr = _reader.read();
  const unread = rr.kind === 'read-error';   // 107회차: 기본값(꺼짐)으로 돌되 캐시하지 않는다 — 쓰기는 거절한다
  _readErr = unread ? String(rr.error?.code || 'read-error').slice(0, 32) : '';
  let p = {};
  try {
    if (rr.kind === 'ok') {
      p = JSON.parse(rr.value);
      if (!p || typeof p !== 'object' || Array.isArray(p)) throw new Error('객체가 아님'); // 형식 불일치도 손상
    }
  } catch (e) { p = {}; backupCorrupt(e); }
  const out = {
    enabled: !!p.enabled,
    intervalMin: clamp(p.intervalMin, 5, 100000, DEFAULTS.intervalMin),
    scope: p.scope || 'all',
    maxVms: clamp(p.maxVms, 1, 5000, DEFAULTS.maxVms),
    rescanDays: clamp(p.rescanDays, 0, 3650, DEFAULTS.rescanDays),
    concurrency: clamp(p.concurrency, 1, 16, DEFAULTS.concurrency),
    lastRun: p.lastRun || null, lastFound: p.lastFound ?? null, lastErr: p.lastErr || '',
    lastAuth: (p.lastAuth && typeof p.lastAuth === 'object' && !Array.isArray(p.lastAuth)) ? p.lastAuth : null,
    lastSkipped: Array.isArray(p.lastSkipped) ? p.lastSkipped : null,   // v2.732(B4-01): 직접 수집 대상이 아니라 스캔하지 않은 vCenter
    lastToolsCovered: Number.isSafeInteger(p.lastToolsCovered) && p.lastToolsCovered >= 0 ? p.lastToolsCovered : null,   // v3.73: Tools 보고로 확인돼 조회하지 않은 VM 수
    centralManaged: p.centralManaged === true,   // v3.73: 엣지 — 지금 설정이 중앙 배포값이다(push 를 끄면 거둬들인다 · 반증 D 2회차 B5)
  };
  if (!unread) cache = out;
  return out;
}
/** 시험용 — 설정 기억을 비운다(파일을 바꾼 뒤 다시 읽게). */
export function _resetOsScanSettingsCacheForTest() { cache = null; _reader.reset(); }
// v2.595(감사 DEPS2595-01): 빈 칸('')은 0 이 아니라 미지정 — 이전 값을 유지한다(util/clampSetting.js).
function clamp(v, mn, mx, d) { return clampSetting(v, { min: mn, max: mx, def: d }); }

/** 설정 칸 병합(순수) — 지정한 칸만 바꾼다(clamp). saveOsScanSettings · applyCentralOsScan 이 같은 규칙. */
function mergeSettings(cur, body = {}) {
  return {
    enabled: body.enabled !== undefined ? !!body.enabled : cur.enabled,
    intervalMin: body.intervalMin !== undefined ? clamp(body.intervalMin, 5, 100000, cur.intervalMin) : cur.intervalMin,
    scope: body.scope !== undefined ? String(body.scope || 'all') : cur.scope,
    maxVms: body.maxVms !== undefined ? clamp(body.maxVms, 1, 5000, cur.maxVms) : cur.maxVms,
    rescanDays: body.rescanDays !== undefined ? clamp(body.rescanDays, 0, 3650, cur.rescanDays) : cur.rescanDays,
    concurrency: body.concurrency !== undefined ? clamp(body.concurrency, 1, 16, cur.concurrency) : cur.concurrency,
    lastRun: cur.lastRun, lastFound: cur.lastFound, lastErr: cur.lastErr, lastAuth: cur.lastAuth, lastSkipped: cur.lastSkipped, lastToolsCovered: cur.lastToolsCovered,   // v3.73: 설정 저장이 마지막 실행의 Tools 확인 수를 지우지 않게
    centralManaged: cur.centralManaged === true,
  };
}
export function saveOsScanSettings(body = {}) {
  write({ ...mergeSettings(loadOsScanSettings(), body), centralManaged: false });   // 이 포탈에서 직접 저장한 값은 로컬 설정이다
  return loadOsScanSettings();
}

/** 중앙이 엣지에 내려주는 설정 칸(v3.73 실제 OS 5단계 — routes/central.js /os-scan-config · agent/osScanConfigPull.js). */
export const EDGE_SETTING_KEYS = Object.freeze(['enabled', 'intervalMin', 'scope', 'maxVms', 'rescanDays', 'concurrency']);
/**
 * 엣지: 중앙 설정을 적용한다 — 중앙이 보낸 칸만(현장 설정을 통째로 덮지 않는다 · curuser applyCentral 과 같은 방향). 바뀐 것이 없으면 쓰지 않는다.
 * 설정 파일을 못 읽는 중이면 적용하지 않는다(write 가 거절 — 기본값 위에 쓰지 않는다).
 * @returns {boolean} 바꿨으면 true
 */
export function applyCentralOsScan(c) {
  if (!c || typeof c !== 'object' || Array.isArray(c)) return false;
  const body = {};
  for (const k of EDGE_SETTING_KEYS) if (c[k] !== undefined && c[k] !== null) body[k] = c[k];
  if (!Object.keys(body).length) return false;
  const cur = loadOsScanSettings();
  const next = { ...mergeSettings(cur, body), centralManaged: true };
  if (EDGE_SETTING_KEYS.every((k) => next[k] === cur[k]) && cur.centralManaged) return false;
  if (osScanWriteRefusal()) return false;
  write(next);
  return EDGE_SETTING_KEYS.some((k) => next[k] !== cur[k]);
}

/**
 * 엣지: push 가 꺼지면(AGENT_PUSH_OSSCAN=false) 설정 pull 도 꺼진다 — 그때 지금 설정이 중앙 배포값이면 **주기 조회를 끈다**(반증 D 2회차 B5: 결과를 보고하지 않는 엣지가
 *   마지막 중앙 설정으로 게스트에 계속 로그인했고 중앙은 끌 수 없었다). 이 포탈에서 직접 저장한 로컬 설정(centralManaged 거짓)은 건드리지 않는다.
 * @returns {boolean} 껐으면 true
 */
export function releaseCentralOsScan() {
  const cur = loadOsScanSettings();
  if (!cur.centralManaged || osScanWriteRefusal()) return false;
  write({ ...mergeSettings(cur, {}), enabled: false, centralManaged: false });
  return true;
}

/** 엣지 push 에 싣는 이 포탈의 스캔 상태 요약(수 · 짧은 글자 — 중앙이 다시 정제한다). */
export function osScanStatusForPush() {
  const s = loadOsScanSettings();
  const a = s.lastAuth || {};
  return {
    enabled: !!s.enabled, intervalMin: s.intervalMin, lastRun: s.lastRun || null, lastFound: s.lastFound ?? null,
    lastToolsCovered: s.lastToolsCovered ?? null, lastErr: String(s.lastErr || '').slice(0, 300),
    auth: { vcStopped: Array.isArray(a.vcStopped) ? a.vcStopped.length : 0, vmStopped: Number(a.vmStopped) || 0, vmSkipped: Number(a.vmSkipped) || 0 },
  };
}
// 원자적 쓰기 — 스캔 1회마다 lastRun/lastFound를 저장하므로(주기 기본 12시간, 수동 실행 포함)
// 부분기록 시 설정이 기본값으로 리셋되어 스캐너가 조용히 꺼진다. tmp+fsync+rename으로 방지.
function write(obj) { if (osScanWriteRefusal()) return;   /* 107회차: 읽기 오류 중에는 기본값 위에 쓰지 않는다(스캔 결과 기록 포함) */ try { atomicWriteFileSync(FILE, JSON.stringify(obj, null, 2), { mode: 0o600 }); } catch { /* */ } cache = null; }


/**
 * 게스트 계정 정지 id — GPU 게스트 폴러와 **같은 이름공간·같은 파일**(`gpu-auth-stops.json`, `vm|<vcId>|<vmId>`)이다
 * (v2.591 — 감사 F2). 두 도구가 `resolveVmCreds` 로 **같은 VM·같은 계정**을 쓰므로 정지를 따로 두면 한쪽이 멈춰도
 * 다른 쪽이 같은 계정으로 계속 실패 로그온한다(GPU 폴러가 막은 경로를 이 도구가 우회하던 결함).
 */
const guestStopDev = (vcId, vmId, creds) => ({ id: `vm|${vcId}|${vmId}`, username: creds.username, password: creds.password });
/** 이 VM 에 쓸 게스트 계정(세 도구 공용 규칙 — acctGate guestCredsOf: Windows VM 에 Linux 공용 계정을 쓰지 않는다 · 없으면 null). */
const credsOfVm = (gset, vcId, v) => { const isWindows = /windows/i.test(v?.guestOS || ''); return guestCredsOf(resolveVmCreds(gset, vcId, v.id, isWindows), isWindows); };

/**
 * 스캔 대상 VM 선별: 범위 내 전원 ON + Tools 동작 + (DB에 없거나 rescanDays 초과 또는 직전 오류).
 * v2.591: 주기 실행에서는 **게스트 계정이 인증 실패로 멈춘 VM 을 제외**한다 — '직전 오류 재선택' 규칙이 정지 VM 을
 * 매 주기 다시 골라 maxVms 슬롯까지 차지하던 것을 막는다. 제외 개수는 `authStopped` 로 돌려준다(조용히 빼지 않는다).
 */
/**
 * v3.73(실제 OS 5단계 — 설계 README §4 '② 게스트 조회 = ①이 없는 VM 만'): VMware Tools 가 스스로 보고한 OS 로 **확실히** 확인된 VM 인가.
 *   판정은 Summary 합계 · VM 목록과 같은 함수(osActual.pickVmOs — 살아 있는 보고 또는 저장소 기준점 · confidentId). 확실하지 않은 보고는 조회 대상에 남긴다.
 */
export function toolsCoversVm(vm, snap, latestOf = null, vcMap = null) {
  const vcs = vcMap || vcMapOf(snap);
  const vc = vcs.get(String(vm?.vcenterId ?? ''));
  const p = pickVmOs(vm, { rest: restCollected(vc) }, { latestOf });   // REST 판정은 한 벌(vcSource — 5축 D L3)
  // 반증 D B1: 지금 보고(또는 그 뒤 저장 보고)가 확실하지 않아 옛 기준점을 쓴 VM 은 덮인 것이 아니다 — 제자리 업그레이드 뒤 Tools 가 불완전하게 보고하면
  //   옛 기준점이 게스트 조회를 영구히 막았다. 게스트 조회가 그 VM 의 지금 OS 를 확인한다.
  return !!(p.id && !p.uncertain && !p.newerUnsure && confidentId(p.id));
}
/** 스냅샷 vCenter 를 id 로(VM 마다 찾지 않게). */
function vcMapOf(snap) { const m = new Map(); for (const v of snap?.vcenters || []) if (v && v.id != null) m.set(String(v.id), v); return m; }

function pickTargets(scopeVcId, settings, { manual = false, acct = null } = {}) {
  const snap = store.get();
  const now = Date.now(); const rescanMs = settings.rescanDays * 86_400_000;   // 0 = 다시 조회하지 않음
  let vms = (snap.vms || []).filter((v) => !v.template && v.powerState === 'POWERED_ON' && v.toolsStatus === 'RUNNING');
  if (scopeVcId) vms = vms.filter((v) => v.vcenterId === scopeVcId);
  // 11회차 R11-M1: vSphere 시스템 VM(vCLS — 고객이 로그온할 수 없다)은 고르지 않는다(acctGate isSystemVm — 세 도구 공용) · 수는 돌려준다(로그 · 결과)
  let system = 0;
  vms = vms.filter((v) => { if (isSystemVm(v)) { system += 1; return false; } return true; });
  // v3.73: Tools 보고로 이미 확인된 VM 은 빼고 그 수를 센다(조용히 빼지 않는다 — 상태 lastToolsCovered · 화면이 말한다). 게스트 로그인(계정 잠금 위험)을 줄인다.
  let toolsCovered = 0;
  const latestOf = osLatestBatch();   // 꺼졌다 켜진 VM 은 저장소 기준점 — vCenter 마다 한 번에 읽는다(VM 수천 대의 점 조회 대신)
  const vcMap = vcMapOf(snap);
  vms = vms.filter((v) => { if (toolsCoversVm(v, snap, latestOf, vcMap)) { toolsCovered += 1; return false; } return true; });
  const due = vms.filter((v) => { const info = scanInfoOf(v); if (!info) return true; if (info.error) return true; return rescanMs > 0 && !inRetryWindow(now, (info.at || 0) + rescanMs, rescanMs); });
  if (manual) return { targets: due.slice(0, settings.maxVms), authStopped: 0, toolsCovered, system };
  const gset = loadGpuGuestSettings();
  let authStopped = 0;
  const out = [];
  for (const v of due) {
    const creds = credsOfVm(gset, v.vcenterId, v);
    // 11회차 R11-L8: VM 단위는 보기만(탐침을 주지 않음) — 실제 정지만 뺀다. 못 읽음 정지(정지 기록 파일을 못 읽는 동안)는 남겨 일꾼이 authStopFor(지문마다 한 대상이 탐침)로
    //   판단한다(예전 peekAuthStop 만으로 빼서 못 읽는 동안 전 대상을 시한 없이 건너뛰었다 — 실행기 10회차 L3 의 규칙을 같은 코어로)
    if (creds) { const vs = vmStopOf(gpuAuthGuard, guestStopDev(v.vcenterId, v.id, creds), { grant: false }); if (vs && !vs.unread) { authStopped += 1; continue; } }
    // 계정 단위 기록 — 세 도구 공용 판정(acctGate periodicVerdict: 확인된 끊김은 건너뜀 · 근거 없음 · 확인하지 못함은 멈춘 지 30분 뒤 한 번 다시 · 보기만 —
    // 11회차 R11-L1). acct 가 없으면(옛 호출) 같은 판정을 기록 하나로.
    if (creds) {
      const skip = acct ? acct.periodic(v.vcenterId, creds).skip : periodicVerdict(gpuAuthGuard.peekAuthStop(guestAccountStopDev(v.vcenterId, creds)), { now: Date.now() }).skip;
      if (skip) { authStopped += 1; continue; }
    }
    out.push(v);
    if (out.length >= settings.maxVms) break;
  }
  return { targets: out, authStopped, toolsCovered, system };
}

async function scanVcenter(vc, targets, settings, { manual = false, acct, sessions, managers } = {}) {
  const snap = store.get();
  const hostByName = new Map(); for (const h of snap.hosts || []) if (h.vcenterId === vc.id) hostByName.set(h.name, h);
  const gset = loadGpuGuestSettings();
  let found = 0; const errs = [];
  // 11회차 K5: 건너뜀(skipped)의 사유 — cool(앞선 거부의 30분 식힘 · coolUntil 까지)은 이 실행의 거부가 아니다(화면이 '연속 3회라' 로 말하지 않게) ·
  //   L8: unread(정지 기록 파일을 못 읽어 결과를 넣지 않음) · vmSkipped(고른 뒤 VM 정지가 된 대상 — 다른 도구가 그사이 멈춤)
  const auth = { vcStopped: null, vmStopped: 0, skipped: 0, cool: 0, coolUntil: 0, unread: 0, vmSkipped: 0 };
  /*
   * 12회차 R12-L1(포탈 전체 장부): 이 실행이 붙어 있을 때 난 끊김 · 멈춤이어도 이 실행의 거부가 근거에 들지 않았으면(bw.own 거짓 — 같은 계정을 쓰는 다른 실행 · 도구가 낸 것)
   *   '이 실행에서 연속 3회라' 가 아니라 식힘으로 센다(그 결정 시각 + 30분까지). 굳은 끊김이 이어져 건너뛴 것(acct-stopped)은 계정 정지와 같은 갈래(vmSkipped).
   */
  const skipOf = (bw) => {
    if (bw.why === 'acct-stopped') { auth.vmSkipped += 1; return; }
    auth.skipped += 1;
    const cool = bw.why === 'acct-cool' || bw.why === 'vc-cool' || !bw.own;
    if (!cool) return;
    auth.cool += 1;
    const until = bw.why === 'acct-cool' || bw.why === 'vc-cool' ? Number(bw.until) || 0 : (Number(bw.at) || 0) + CRED_COOLDOWN_MS;
    auth.coolUntil = Math.max(auth.coolUntil, until);
  };
  // v2.591(감사 F1): 인벤토리 수집과 같은 vCenter 계정 — 멈춰 있으면 주기 실행은 로그인하지 않는다(읽기 전용 조회 —
  //   해제는 주 폴러·연결 테스트만). 수동 실행은 막지 않는다.
  if (!manual) {
    const st = vcAuthGuard.peekAuthStop(vc);
    if (st) { auth.vcStopped = authStopView(st); errs.push(`로그인:${authStopText(st, `vCenter 인증 실패로 주기 스캔 정지(${st.attempts}회)`)}`); return { found, errs, auth }; }
  }
  // 첫 성공 전 하나씩(워밍업만 — 계정 판정은 하지 않는다). 계정 판정(연속 거부 · 그 vCenter 만 멈춤 · 통했던 VM 으로 확인 · 끊김 · 식힘)은 acct(세 도구 공용 —
  //   10회차 D2). 수동 실행에도 적용한다(한 번 누르면 수백 대일 수 있다) — 멈춘 지 30분 안의 수동도 식힌다(OS 보안 점검과 같은 규칙 · 점검 R14).
  const breaker = createAuthBreaker({ threshold: ACCT_THRESHOLD });
  const c = new VimSoapClient(vc);
  try {
    try { await c.login(); }
    catch (e) {
      if (isVcAuthError(e)) auth.vcStopped = authStopView(vcAuthGuard.markAuthStopped(vc.id, vc, e.message));
      throw e;
    }
    sessions.set(vc.id, c);
    if (!managers.has(vc.id)) managers.set(vc.id, await guestManagerRefs(c));
    // 11회차 R11-M1: vCenter 안 차례를 실행마다 섞는다(세 도구 공용 — acctGate shuffleTargets)
    await runWithBreakerWarmup(shuffleTargets([...targets], targetRandom), settings.concurrency, breaker, async (v) => {
      const isWindows = /windows/i.test(v.guestOS || '');
      const creds = credsOfVm(gset, vc.id, v);   // Windows VM 에 Linux 공용 계정을 쓰지 않는다(R11-M1 — '게스트 계정 없음')
      if (!creds) { upsertOs(v, null, '게스트 계정 없음'); errs.push(`${v.name}:계정없음`); return; }
      // 주기: 다시 시도하는 vCenter 면 첫 통함까지 한 번에 하나(acctGate probation — 대상 고르기에서 이미 판단 · 같은 값) ·
      // 수동: 멈춰 있던(soft 기록 · 30분 지남) vCenter 도 첫 통함까지 하나씩(사용자 결정 2026-12-12 — 세 도구 같은 코어 · 같은 규칙)
      if (!manual) acct.periodic(vc.id, creds); else acct.manualProbation(vc.id, creds);
      const g = acct.gateOf(creds);
      const release = await acct.acquire(g, vc.id);
      try {
        const bw = acct.blockedWhy(g, vc.id, creds);
        if (bw) { skipOf(bw); return; }   // 끊김 · 그 vCenter 만 멈춤 · 식힘 — 시작하지 않는다
        const dev = guestStopDev(vc.id, v.id, creds);
        // 11회차 R11-L8: 주기 — VM 단위를 게스트 작업 바로 앞에서 다시(authStopFor — 못 읽는 동안 지문마다 한 대상이 탐침 · 세 도구 공용 vmStopOf).
        //   못 읽음 정지는 결과를 넣지 않는다(지난 결과 유지 · 인증 실패가 아니다).
        if (!manual) { const vs = vmStopOf(gpuAuthGuard, dev); if (vs) { if (vs.unread) auth.unread += 1; else auth.vmSkipped += 1; return; } }
        const moref = morefOf(v.id, vc.id);
        const h = hostByName.get(v.host); const dlHosts = h ? [h.mgmtIp, h.name].filter(Boolean) : [];
        const gen0 = acct.begin(g, vc.id, creds);
        try {
          const detected = await detectGuestOs(c, moref, creds, { isWindows, dlHosts });
          breaker.ok(dev);
          gpuAuthGuard.clearAuthStop(dev.id);
          acct.succeed(g, vc.id, gen0, creds, { vcId: vc.id, moref, creds, vmId: v.id });   // 계정 단위 기록은 세대 규칙대로 지운다(acctGate)
          upsertOs(v, detected); found++;
        } catch (e) {
          if (isGpuAuthError(e)) {
            // 게스트 계정 거부 — GPU 폴러와 같은 기록(VM 단위)에 올리고, 주기 실행에서 이 VM 을 더는 고르지 않는다.
            const rec = gpuAuthGuard.markAuthStopped(dev.id, dev, e.message);
            auth.vmStopped += 1;
            await acct.reject(g, vc.id, e.message, v.id);   // 서로 다른 VM 셈(12회차 R12-M1)
            upsertOs(v, null, `게스트 로그인 실패 — 인증 실패로 주기 스캔 정지(${rec.attempts}회)`);
            errs.push(`${v.name}:게스트 인증 실패`);
          } else {
            // 11회차 K1: 게스트가 계정을 받아들인 뒤의 실패(올리기 전송 · 결과 파싱 등 — guestLogonAccepted)는 계정이 통한 것이다(세 도구 같은 규칙)
            if (guestLogonAccepted(e)) { breaker.ok(dev); gpuAuthGuard.clearAuthStop(dev.id); acct.succeed(g, vc.id, gen0, creds, { vcId: vc.id, moref, creds, vmId: v.id }); }
            else breaker.neutral();   // 인증과 무관한 실패 — 계정이 맞는지 모른다(도구 미동작·시한 초과도 여기로 온다). 성공으로 세지 않는다
            upsertOs(v, null, String(e.message).slice(0, 120)); errs.push(`${v.name}:${String(e.message).slice(0, 40)}`);
          }
        } finally {
          try { await acct.end(g, vc.id); } catch (e2) { console.warn('[osscan] 계정 상태 끝 처리 실패:', e2?.message || e2); }
        }
      } finally { release(); }
    });
  } catch (e) { errs.push(`로그인:${e.message}`); }
  finally { sessions.delete(vc.id); await c.logout().catch(() => {}); }
  return { found, errs, auth };
}

/**
 * 즉시 실행. scopeVcId 지정 시 그 vCenter만, 아니면 설정 scope(all/특정). 반환 요약.
 * v2.591: `trigger` — 타이머는 'auto' 를 넘긴다. **수동('manual', 기본)은 인증 실패 정지를 무시하고 시도한다**
 * (고친 뒤 확인할 길을 없애면 안 된다 — authGuard 규칙 3). 회로 차단기는 수동에도 적용한다.
 */
export async function runOsScanNow(scopeVcId, { trigger = 'manual' } = {}) {
  // v2.478(감사 B2): 수동 '지금 스캔' API 와 60초 틱이 가드를 공유한다 — 겹치면 SSH/SOAP 세션 2배 +
  // lastFound/lastErr 상호 덮어쓰기(net/monitor.runMonitorNow 패턴).
  if (running) return { ok: false, skipped: true, reason: '이미 스캔이 진행 중입니다.' };
  running = true;
  try { return await runOsScanNowInner(scopeVcId, trigger === 'manual'); } finally { running = false; }
}
/**
 * v2.708 데모(mock) — 게스트에 로그인하지 않고 스냅샷 VM 에서 '읽은 OS' 를 합성한다(일부 불일치·실패 포함).
 * 대상 선별은 실스캔과 같은 pickTargets(수동 규칙 — 계정 정지 판정 없음).
 */
let _demoSliceMs = 15;
/** 시험용 — 데모 합성 사이 양보 간격(ms). 0 에 가까우면 VM 마다 양보한다(경계를 강제할 때). */
export function _setDemoScanSliceMsForTest(ms) { _demoSliceMs = Number.isFinite(ms) && ms > 0 ? ms : 15; }
async function runDemoOsScan(scope, s) {
  const vcIds = (store.get().vcenters || []).map((v) => v.id).filter((id) => !scope || id === scope);
  let total = 0; let failed = 0; let toolsCovered = 0;
  // v3.80(2026-12-05 7분 측정 p1 — 기동 74초 271ms 멈춤 귀속): 전 vCenter 의 대상 선별(VM 마다 Tools 보고 판정) · 합성 · 저장이 **동기 한 덩어리**였다.
  //   vCenter 마다 루프 한 바퀴 양보하고, 한 vCenter 안의 합성 · 저장도 15ms 마다 양보한다(같은 결과 — 저장 순서는 그대로).
  const y = createYielder(_demoSliceMs);
  for (const id of vcIds) {
    await yieldTurn();
    const { targets, toolsCovered: tc } = pickTargets(id, s, { manual: true });
    toolsCovered += tc || 0;
    for (const v of targets) {
      await y();
      const r = demoRealOs(v);
      upsertOs(v, r.detected, r.error);
      if (r.detected) total++; else failed++;
    }
  }
  try { pruneMissing(store.get(), { registryIds: registryVcIds() }); } catch { /* */ }
  write({ ...rawSettings(), lastRun: Date.now(), lastFound: total, lastErr: failed ? `데모 합성 — 탐지 실패 ${failed}대 포함` : '', lastAuth: null, lastToolsCovered: toolsCovered });
  return { ok: true, found: total, toolsCovered, summary: osSummary(null, store.get()), demo: true };
}

async function runOsScanNowInner(scopeVcId, manual) {
  const s = loadOsScanSettings();
  if (isMockMode()) return runDemoOsScan(scopeVcId || (s.scope && s.scope !== 'all' ? s.scope : ''), s);
  const scope = scopeVcId || (s.scope && s.scope !== 'all' ? s.scope : '');
  const cfg = loadVcenterConfig();
  // 디버깅 4회차: 등록부를 읽지 못한 것(읽기 오류 · 손상)은 '설정 없음' 이 아니다 — 마지막 실행 시각을 옮기지 않는다(옮기면 등록부를 되돌린 뒤에도 한 주기를 더 쉰다). 다시 읽히면 다음 틱(1분)에 돈다.
  const unknown = vcenterRegistryUnknown(cfg);
  if (unknown) {
    const why = `vCenter 등록부(vcenters.json)를 읽지 못해(${unknown.text}) 조회하지 않았습니다 — ${unknown.fix}`;
    const cur = loadOsScanSettings();   // 마지막 실행 기록(시각 · 발견 수 · 건너뜀)을 둔 채 사유만 바꾼다 — rawSettings 는 설정 칸뿐이다
    if (cur.lastErr !== why) write({ ...cur, lastErr: why });   // 틱마다 같은 글을 다시 쓰지 않는다
    return { ok: false, reason: why };
  }
  const reg = (cfg.vcenters || []).filter((v) => !scope || v.id === scope);
  if (!reg.length) { write({ ...rawSettings(), lastRun: Date.now(), lastErr: 'live vCenter 설정 없음' }); return { ok: false, reason: 'live vCenter 설정 없음(데모/미구성)' }; }
  // v2.732(점검 2회차 B4-01): 직접 수집 vCenter 만 스캔한다 — 비활성·점검중·엣지 위임(site)에는 로그인하지 않는다(store.js 주 폴러와 같은
  //   판정 — vcenter/collectTarget.js). 예전에는 등록부 전량이라, 대상 VM 을 스냅샷에서 고르므로 엣지가 push 한 site VM·점검중 vCenter 에
  //   남은 직전 VM(lastGood) 때문에 중앙이 그 vCenter 에 게스트 조사 로그인을 했다. 수동 실행도 같다(store 의 '지금 수집' 과 같다).
  //   건너뛴 vCenter 는 결과·상태(lastSkipped)에 이유와 함께 싣는다(조용한 제외 금지).
  const { targets: vcs, skipped: notCollected } = splitDirectCollectTargets(reg);
  if (notCollected.length) {
    const c = skippedCountsOf(notCollected);
    console.log(`[osscan] 직접 수집 대상이 아닌 vCenter ${notCollected.length}곳은 스캔하지 않습니다(${Object.entries(c).map(([k, n]) => `${k} ${n}`).join(' · ')})`);
  }
  if (!vcs.length) {
    write({ ...rawSettings(), lastRun: Date.now(), lastFound: null, lastErr: '', lastAuth: null, lastSkipped: notCollected });
    return { ok: false, reason: '스캔할 수 있는 vCenter 가 없습니다 — 비활성·점검중·엣지 위임(엣지가 수집) vCenter 는 이 포탈이 로그인하지 않습니다.', notCollected };
  }
  let total = 0; const allErrs = [];
  // v2.591: 인증 정지 사실을 상태에 남긴다(화면이 말한다 — 조용한 정지 금지).
  // 11회차 K5 · L8: breakerCool · breakerCoolUntil(건너뜀 가운데 앞선 거부의 식힘 · 언제까지) · vmUnread(정지 기록 파일을 못 읽어 결과를 넣지 않은 VM) — 화면 authSkipText
  // 12회차 C9: coolMin — 식힘 길이(분 · 화면 글이 '30분' 을 박지 않게)
  // 13회차 계약 C10: threshold — 계정 판정 문턱(화면 글이 '연속 3회' 를 박지 않게 · 게스트 조사의 breaker.threshold 와 같은 값)
  const lastAuth = { at: Date.now(), manual, vcStopped: [], vmStopped: 0, vmSkipped: 0, breakerTripped: [], breakerSkipped: 0, breakerCool: 0, breakerCoolUntil: null, coolMin: COOL_MIN, threshold: ACCT_THRESHOLD, vmUnread: 0 };
  let systemSkipped = 0;
  let toolsCovered = 0;
  /*
   * 10회차 D2: 한 실행(전 vCenter)에 계정 판정 하나 — OS 보안 점검과 같은 코어(acctGate createAcctRun). 통했던 VM 으로 확인한 뒤에만 계정 전체를 끊고(그 전에는 그 vCenter 만 ·
   * 근거 없음) · 판정 못 함은 따로 · 계정 전체 끊김은 이 실행이 그 계정으로 돌 vCenter 전부에 기록(planned — 아래에서 대상을 다 고른 뒤 채운다) · 확인은 살아 있는 세션
   * 또는 다시 로그인(같은 규칙 — makeVcRelogin). breakerTripped 는 끊김 · 그 vCenter 정지마다 한 줄(화면 모양 그대로).
   */
  const sessions = new Map(); const managers = new Map(); const planned = new Map();
  let regIds = vcs.map((v) => v.id);
  try { regIds = [...new Set([...regIds, ...(loadVcenterConfig().vcenters || []).map((v) => v?.id).filter((x) => typeof x === 'string')])]; } catch { /* 이 실행의 vCenter 만 */ }
  const acct = createAcctRun({
    now: () => acctClock(),
    concurrency: s.concurrency, guard: gpuAuthGuard, stopDev: guestAccountStopDev,
    validate: (sc, moref, creds, o) => validateGuestCreds(sc, moref, creds, o),
    sessionOf: (id) => sessions.get(id) || null, managersOf: (id) => managers.get(id) || null,
    relogin: makeVcRelogin({ loadVcenterConfig, newClient: (vc) => new VimSoapClient(vc), vcAuthGuard, isVcAuthError, skipReason: directCollectSkipReason, managersOf: (id) => managers.get(id) || null }),
    planned, regIds, manual,
    hooks: {
      // 12회차 R12-L1: breakerTripped 는 이 실행의 거부가 근거에 든 결정만(own) — 같은 계정을 쓰는 다른 실행이 낸 결정의 건너뜀은 식힘으로 센다(scanVcenter skipOf)
      onCut: (kind, vcId, k, o = {}) => { if (o.own !== false) lastAuth.breakerTripped.push({ vcenterId: vcId, kind, at: Date.now() }); console.warn(`[osscan] ${String(vcId).slice(0, 60)}: 같은 게스트 계정 거부가 이어져 그 계정을 끊었습니다(${kind}${o.own === false ? ' — 같은 계정을 쓰는 다른 실행의 거부' : ''}) — 계정 단위 정지 기록(세 도구 공용)`); },
      onVcStop: (vcId, k, o = {}) => { if (o.own !== false) lastAuth.breakerTripped.push({ vcenterId: vcId, kind: 'vc-only', at: Date.now() }); console.warn(`[osscan] ${String(vcId).slice(0, 60)}: 그 vCenter 에서 통한 VM 없이 게스트 계정 거부(서로 다른 VM) ${ACCT_THRESHOLD}회 — 그 vCenter 만 멈춥니다`); },
    },
  });
  // 12회차: 포탈 전체 장부에서 떨어지는 것은 어떤 길로 끝나든(마지막 실행이면 그 계정의 마당이 끝난다)
  try { return await scanAll(); } finally { acct.close(); }
  async function scanAll() {
  const picks = [];
  for (const vc of vcs) {
    // v3.80(2026-12-05 7분 측정 p1): 대상이 없는 vCenter(Tools 보고로 다 확인됨)는 scanVcenter 를 건너뛰어 await 가 없었다 — 그런 vCenter 가
    //   이어지면 VM 수천 대의 대상 선별이 동기 한 덩어리였다. vCenter 마다 루프 한 바퀴 양보한다.
    await yieldTurn();
    const { targets, authStopped, toolsCovered: tc, system } = pickTargets(vc.id, s, { manual, acct });
    toolsCovered += tc || 0;
    systemSkipped += system || 0;
    lastAuth.vmSkipped += authStopped;
    if (targets.length) picks.push({ vc, targets, authStopped });
  }
  const gsetPlan = loadGpuGuestSettings();
  for (const [k, m] of planAccounts(picks.flatMap((p) => p.targets.map((v) => ({ vcenterId: p.vc.id, v }))), (t) => credsOfVm(gsetPlan, t.vcenterId, t.v))) planned.set(k, m);
  for (const { vc, targets, authStopped } of picks) {
    const r = await scanVcenter(vc, targets, s, { manual, acct, sessions, managers });
    total += r.found; allErrs.push(...r.errs);
    if (r.auth.vcStopped) lastAuth.vcStopped.push({ vcenterId: vc.id, ...r.auth.vcStopped });
    lastAuth.vmStopped += r.auth.vmStopped;
    lastAuth.breakerSkipped += r.auth.skipped;
    lastAuth.breakerCool += r.auth.cool;
    if (r.auth.coolUntil) lastAuth.breakerCoolUntil = Math.max(lastAuth.breakerCoolUntil || 0, r.auth.coolUntil);
    lastAuth.vmUnread += r.auth.unread;
    lastAuth.vmSkipped += r.auth.vmSkipped;
    console.log(`[osscan] ${vc.id} 대상 ${targets.length} → 탐지 ${r.found}${authStopped ? ` · 게스트 인증 정지로 제외 ${authStopped}` : ''}${r.auth.unread ? ` · 정지 기록 파일을 못 읽어 건너뜀 ${r.auth.unread}` : ''}`);
  }
  if (systemSkipped) console.log(`[osscan] vSphere 시스템 VM(vCLS) ${systemSkipped}대는 게스트 조회 대상에서 뺐습니다(로그온할 수 없는 VM — 공용 계정 거부가 쌓이지 않게)`);
  // 삭제된 VM·vCenter 정리 — v2.742(VC-04): 등록에서 지워진 vCenter 와, 인벤토리를 온전히 읽은 vCenter 에서 사라진 VM 만(osStore.pruneMissing).
  //   첫 수집 중·연결 실패·인증 정지로 VM 목록이 빈 vCenter 의 기록은 남긴다(예전에는 전부 지워 게스트 로그인을 다시 해야 했다).
  try { pruneMissing(store.get(), { registryIds: registryVcIds() }); } catch (e) { console.warn(`[osscan] 기록 정리 실패: ${e?.message || e}`); }
  const anyAuth = lastAuth.vcStopped.length || lastAuth.vmStopped || lastAuth.vmSkipped || lastAuth.breakerTripped.length || lastAuth.breakerSkipped || lastAuth.vmUnread;
  write({ ...rawSettings(), lastRun: Date.now(), lastFound: total, lastErr: allErrs.slice(0, 5).join(' · '), lastAuth: anyAuth ? lastAuth : null, lastSkipped: notCollected.length ? notCollected : null, lastToolsCovered: toolsCovered });
  return { ok: true, found: total, toolsCovered, ...(systemSkipped ? { systemSkipped } : {}), summary: osSummary(null, store.get()), ...(anyAuth ? { auth: lastAuth } : {}), ...(notCollected.length ? { notCollected } : {}) };
  }
}

// centralManaged 도 싣는다 — 스캔 기록 쓰기(write({ ...rawSettings(), lastRun … }))가 중앙 배포값 표지를 지우지 않게(반증 D 3회차 B1 — 지워지면 push 를 끈 엣지가 거둬들이지 못했다)
function rawSettings() { const s = loadOsScanSettings(); return { enabled: s.enabled, intervalMin: s.intervalMin, scope: s.scope, maxVms: s.maxVms, rescanDays: s.rescanDays, concurrency: s.concurrency, ...(s.centralManaged ? { centralManaged: true } : {}) }; }

export function osScanStatus() {
  const s = loadOsScanSettings();
  const summary = osSummary(null, store.get());   // v3.73(5축 M1): 지금 스냅샷의 설정값으로 불일치를 센다
  // v3.69: 결과 저장소 상태 — DB 를 못 써 JSON 으로 도는 동안은 서비스 점검에 '주의' 로(콘솔에만 남던 빈틈 · 실제 OS 3단계 5축 2회차).
  const st = osStoreStatus();   // ⚠ 이름을 'store' 로 두지 말 것 — 이 파일이 import 한 store(인벤토리)를 가린다(TDZ 스윕 sanPerfPush2566)
  const storeWarn = st.mode === 'json' || st.lastError || st.importPending;
  const why = st.mode === 'json' ? `게스트 조회 결과를 DB(os-inventory.db)에 쓰지 못해 JSON 으로 저장 중${st.dbError || st.lastError ? ` — ${st.dbError || st.lastError}` : ''}`
    : st.importPending ? 'os-inventory.json 을 읽지 못해 들여오기를 미뤘습니다(원본은 그대로)' : `게스트 조회 결과 저장 실패 — ${st.lastError}`;
  return { settings: rawSettings(), lastRun: s.lastRun, lastFound: s.lastFound, lastErr: s.lastErr, lastAuth: s.lastAuth || null, lastSkipped: s.lastSkipped || null, lastToolsCovered: s.lastToolsCovered ?? null, summary, store: st,
    ...(storeWarn ? { warn: true, warnText: why.slice(0, 200) } : {}),
    ...(isMockMode() ? { demo: true, enabledEffective: true } : {}) };
}

/** 10회차: 계정 판정의 시계(식힘 30분 · 다시 시도 시각) — 시험이 '30분 뒤' 를 만든다. */
let acctClock = () => Date.now();
/** 시험 전용. */
export function _setAcctClockForTest(fn = null) { acctClock = typeof fn === 'function' ? fn : () => Date.now(); }
/** 11회차 R11-M1: vCenter 안 대상 차례를 섞는 난수(acctGate shuffleTargets) — 시험이 차례를 고정한다. */
let targetRandom = Math.random;
/** 시험 전용. */
export function _setTargetRandomForTest(fn = null) { targetRandom = typeof fn === 'function' ? fn : Math.random; }
let timer = null;
let running = false; // 재진입 방지 — 긴 스캔이 다음 tick과 겹쳐 SSH/SOAP 세션 폭증하는 것을 막는다.
/**
 * 타이머 한 틱(v2.591 — 테스트가 **실제 타이머 경로**를 부를 수 있게 떼어 냈다). 주기가 도래했으면 'auto' 로 돈다.
 * @returns {Promise|null} 실행했으면 그 프라미스
 */
export function osScanTick() {
  if (running) return null;
  const s = loadOsScanSettings();
  if (!demoOn(s.enabled)) return null;   // v2.708: 데모(mock)는 켜진 것처럼
  const every = s.intervalMin * 60_000;
  if (s.lastRun && inRetryWindow(Date.now(), s.lastRun + every, every)) return null;   // 시계가 앞섰다 돌아와도 그 차만큼 멈추지 않는다(공용 판정 · 디버깅 4회차)
  // 가드는 runOsScanNow 안에서 공유 · 주기 실행이므로 인증 실패 정지를 따른다('auto').
  return runOsScanNow(undefined, { trigger: 'auto' }).catch((e) => console.warn('[osscan] 실행 실패:', e?.message));
}
export function startOsScanner() {
  timer = setInterval(() => { osScanTick(); }, 60_000);
  timer.unref?.();
  console.log('[osscan] 실제 OS 인벤토리 스캐너 시작');
}

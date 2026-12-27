/**
 * ossec/runner.js — **포탈 프로세스 쪽** VM 점검 실행기(v3.78 안 · 1차: 이 포탈이 직접 수집하는 vCenter 의 VM).
 *
 * 설계 `docs/design/os-security/README.md` §4 · §5-10 · 결정 4 · 11 · 35 · 36. 틀은 기존 '게스트 조사'(`security/guestScanScheduler.js`)와 같다:
 *  - **계정은 이 프로세스에만**: GPU 게스트 설정의 계정(`gpu/settings.js resolveVmCreds`)으로 게스트 작업을 한다. 보안 서비스에는 출력 원문만 넘긴다.
 *  - **Windows VM 에 Linux 공용 계정을 쓰지 않는다**(설계 6차 점검 — `resolveVmCreds` 는 Windows 공용 계정이 없으면 Linux 계정으로 넘어간다.
 *    그 계정으로 Windows 에 로그온을 시도하면 실패 로그온만 쌓인다). Windows 계정이 없으면 '게스트 계정 없음' 으로 센다.
 *  - **인증 실패는 주기 점검을 멈춘다**(GPU 폴러와 같은 VM 단위 기록 `vm|<vc>|<vm>` · 계정 단위 기록 — 두 도구가 같은 VM · 계정을 따로 다루지 않게).
 *    수동 '지금 점검' 은 정지를 무시하고 한 번 시도한다(고친 뒤 확인할 길 — authGuard 규칙 3). 한 회차 안의 회로 차단기(연속 거부 3회)는 둘 다.
 *  - **엣지에 위임한 vCenter · 끈 · 점검중 vCenter 에는 로그인하지 않는다**(`vcenter/collectTarget.js` 하나). 위임분은 2차 — 건너뛴 수로 센다.
 *  - 회차는 하나씩(재진입 가드). 회차에 상한(6시간) — 넘으면 남은 대상을 시작하지 않는다(가드를 영원히 붙잡지 않게).
 *  - 데모(mock): 게스트에 접속하지 않고 `demo.js` 의 합성 출력으로 같은 길(보안 서비스의 해석 · 판정)을 탄다.
 */
import { loadVcenterConfig } from '../config.js';
import { store } from '../store.js';
import { morefOf } from '../vcenter/registry.js';
import { directCollectSkipReason } from '../vcenter/collectTarget.js';
import { VimSoapClient, runGuestScript, validateGuestCreds, guestManagerRefs, guestErrorKind, guestLogonAccepted } from '../gpu/guestops.js';
import { createAcctRun, planAccounts, makeVcRelogin, acctKeyOf, acctKeyUser, ACCT_THRESHOLD, _resetAcctMemoryForTest, isSystemVm, guestCredsOf, shuffleTargets, vmStopOf, peekAcctStop } from './acctGate.js';
import { loadGpuGuestSettings, resolveVmCreds, gpuGuestSettingsLoadError } from '../gpu/settings.js';
import { createAuthBreaker, runWithBreakerWarmup, isUnreadStop } from '../util/authGuard.js';
import { vcAuthGuard, isVcAuthError } from '../vcenter/restClient.js';
import { gpuAuthGuard, isGpuAuthError, guestAccountStopDev } from '../gpu/sshCollect.js';
import { gpuStoredCredsOf } from '../gpu/poller.js';   // 19회차(반증 R18-M2 ①): 확인 후보의 '지금 저장 계정'(GPU 게스트 수집 · 게스트 조사와 같은 함수 — 이 실행기도 같은 설정으로 계정을 푼다)
import { isMockMode } from '../mock/demo/flags.js';
import { normalizeConfig, selectTargets, scheduleDue, nextScheduledAt, RUN_VC_PARALLEL } from './config.js';
import { buildLinuxScript, buildWindowsScript, newNonce } from './script.js';
import { ossecCall as rawOssecCall, UNAVAILABLE_CODES, NOT_INSTALLED, MODE_CHANGED } from './client.js';
import { ossecMode } from './mode.js';
import { poolRun } from '../util/pool.js';
import { demoOutputFor } from './demo.js';
import { DAY_OFFSET_MIN } from '../util/dayKey.js';   // 포탈 시각(주기 점검 슬롯)

export const RUN_MAX_MS = 6 * 3_600_000;
/** 바깥 의존(게스트 작업 · 계정 · 인벤토리) — 시험이 가짜로 바꿔 실제 경로(계정 고르기 · 정지 · 차단기 · 분류)를 본다. */
// 10회차: guestManagerRefs(L5) · scheduleDue · nextScheduledAt(C2 — 시험이 계약 꼴의 가짜로 바꿔 넘기는 값을 본다)도 의존으로
const REAL_DEPS = Object.freeze({ VimSoapClient, runGuestScript, validateGuestCreds, guestManagerRefs, random: Math.random, loadGpuGuestSettings, gpuGuestSettingsLoadError, resolveVmCreds, loadVcenterConfig, getSnapshot: () => store.get(), isMockMode, scheduleDue, nextScheduledAt, tickCall: rawOssecCall });
let deps = REAL_DEPS;
/** 시험 전용 — 계정 메모리 식힘(acctGate · 세 도구 공용)도 비운다. */
export function _setRunnerDepsForTest(over = null) { deps = over ? { ...REAL_DEPS, ...over } : REAL_DEPS; _resetAcctMemoryForTest(); }
export const OUT_MAX = 64_000;
/**
 * vCenter 끼리 동시에 도는 수 — vCenter 안 동시(cfg.concurrency)와 곱해 게스트 작업이 겹친다. 10회차 C1(S10-1): 값은 config.js RUN_VC_PARALLEL 하나 —
 * 보안 서비스의 연결 상한이 'RUN_VC_PARALLEL × 동시 수 상한 + 여유' 로 계산된다(그 부등식은 S 쪽 시험이 고정). 이름은 예전 그대로(시험 · 호출처).
 */
export const VC_PARALLEL = RUN_VC_PARALLEL;
/** 10회차 L4: Windows 게스트 프로그램의 작업 폴더(GuestProgramSpec.workingDirectory) — 이름만 준 실행 파일을 다른 계정이 쓸 수 있는 폴더에서 찾지 않게(실기 미확인). */
export const WIN_WORKDIR = 'C:\\Windows\\System32';
export { acctKeyUser };   // 10회차: acctGate.js 로 옮김(세 도구 공용) — 예전 자리에서도 쓴다
/** 5회차 R4-C: 확인 한 번에 세션이 닫힌 vCenter 에 다시 로그인하는 횟수 상한(vCenter 계정 로그인 — 게스트 로그온 아님 · confirmAccount). */
export const CONFIRM_RELOGIN_MAX = 2;
const isWin = (v) => /windows/i.test(String(v?.guestOS || ''));

/** 대상 id — 바뀌지 않는 식별자(instanceUuid)가 있으면 그것(설계 §10 D-22), 없으면 VM id(재등록 · 이동 때 바뀔 수 있다 — idStable:false). */
/**
 * 대상 id 조각 — 안전 글자([A-Za-z0-9._:@-])는 그대로, 나머지는 코드 포인트마다 %XX(대리 쌍도 온전히).
 * 짝 없는 대리 문자(U+D800~DFFF 하나)는 encodeURIComponent 가 URIError 를 던진다(점검 R7 — 그 vCenter 하나 때문에 후보 만들기 전체가 던져
 * 정상 vCenter 의 대상까지 사라졌다) → `%uXXXX`. 정상 인코딩은 %XX(16진 두 자리)뿐이고 글자 '%' 자신은 %25 가 되므로 다른 id 와 겹치지 않는다.
 */
const loneSurrogate = (ch) => ch.length === 1 && ch.charCodeAt(0) >= 0xd800 && ch.charCodeAt(0) <= 0xdfff;
export const idPart = (s) => Array.from(String(s ?? ''), (ch) => {
  if (/^[A-Za-z0-9._:@-]$/.test(ch)) return ch;
  if (loneSurrogate(ch)) return `%u${ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`;
  return encodeURIComponent(ch);
}).join('');
export function targetIdOf(v) {
  const iu = String(v?.instanceUuid || '');
  // instanceUuid 는 vCenter 가 정하는 불투명 값이다 — 실제는 16진 UUID, 목(mock)은 사이트 글자가 섞인다. 글자 범위만 좁게 본다(구분자 | · 공백 · 따옴표 불가).
  // vCenter id 는 등록부가 '/' · 공백까지 받는다 — 안전 글자 밖만 %XX 로(구분자 | 와 섞이지 않게 · 흔한 id 는 그대로 · 반증 2)
  if (/^[A-Za-z0-9-]{8,64}$/.test(iu)) return { id: `vm|${idPart(v.vcenterId)}|${iu.toLowerCase()}`, idStable: true };
  return { id: `vmid|${idPart(String(v?.id || '').slice(0, 160))}`, idStable: false };
}

/** 등록부의 vCenter 목록 — 라우트(설정 화면)도 이것을 쓴다(실행기와 같은 원천 · 시험이 같은 가짜로 바꾼다). */
// 데모(mock)는 등록부(vcenters.json)가 비어 있다 — 스냅샷의 목 vCenter 를 직접 수집 대상으로 본다(게스트에는 접속하지 않는다 — executeRun 의 데모 길).
export const vcenterList = (demo = deps.isMockMode()) => (demo
  ? (deps.getSnapshot().vcenters || []).map((v) => ({ id: v.id, name: v.name, collectMode: v.collectMode === 'site' ? 'site' : undefined }))
  : (deps.loadVcenterConfig().vcenters || []));

/**
 * vSphere 가 관리하는 시스템 VM(vCLS — 고객이 로그온할 수 없다)인가 — 점검 R11: 후보에 넣으면 공용 계정이 거부되고, 이름이 이어진 vCLS 셋이 연속 거부 3번으로
 * 회로 차단기를 끊어 그 계정의 남은 대상이 전부 건너뛰고 계정 정지 · 30분 식힘이 됐다. 11회차 R11-M1: 판정은 acctGate.js 하나(OS 판별 · 게스트 조사도 같이 쓴다) —
 * 예전 자리에서도 쓴다(시험 · 호출처).
 */
export { isSystemVm };
/**
 * 후보 — 이 포탈이 직접 수집하는 vCenter 의 VM(템플릿 · vCLS 시스템 VM 제외). 위임 · 끈 vCenter 의 VM 은 수만 센다.
 * @returns {{ candidates: object[], delegated: number, notDirect: number, system: number }}
 */
export function buildCandidates(snap = deps.getSnapshot(), vcenters = vcenterList()) {
  const reasonOf = new Map(vcenters.map((vc) => [vc.id, directCollectSkipReason(vc)]));
  let delegated = 0; let notDirect = 0; let system = 0;
  const candidates = [];
  for (const v of snap.vms || []) {
    if (v.template) continue;
    if (!reasonOf.has(v.vcenterId)) { notDirect += 1; continue; }
    const why = reasonOf.get(v.vcenterId);
    if (why === 'site') { delegated += 1; continue; }
    if (why) { notDirect += 1; continue; }
    if (isSystemVm(v)) { system += 1; continue; }
    const { id, idStable } = targetIdOf(v);
    candidates.push({ id, idStable, vmId: v.id, vcenterId: v.vcenterId, name: String(v.name || v.id), os: isWin(v) ? 'windows' : 'linux', guestOS: String(v.guestOS || ''),
      host: v.host || '', powerState: v.powerState, toolsStatus: v.toolsStatus, collectable: v.powerState === 'POWERED_ON' });
  }
  return { candidates, delegated, notDirect, system };
}

const state = { running: null, starting: false, last: null, unfinishedVc: new Set(), recentRefs: [] };
/** 12회차 C8 보강(W 가 넘긴 남은 한계): 표지를 실은 최근 회차 — running · last 둘만 보이면 짧은 회차 둘이 끝난 뒤 화면이 자기 회차를 못 찾았다. 메모리 · 최근 것부터 상한. */
export const RECENT_REFS_MAX = 8;
/** 회차 밖의 호출(주기 확인 등). */
const ossecCall = (call, args, o) => rawOssecCall(call, args, o);
/** 회차를 멈추게 하는 오류 — 응답 없음 · 설치 필요 · 길 바뀜(회차 도중 데이터 원천이 바뀜). 대상 하나의 실패로 세지 않는다. */
// 서비스가 답한 오류(answered — 요청 실수 · 시각 폭)는 응답 없음이 아니다: 그 일 하나의 실패로 센다(후속 F-C)
const STOP_RUN = (e) => (UNAVAILABLE_CODES.includes(e?.code) && !e?.answered) || e?.code === NOT_INSTALLED || e?.code === MODE_CHANGED;
/**
 * 회차 일꾼 감싸기 — 멈춘 회차면 새 일을 잡지 않고, 일이 던져도 **다시 던지지 않는다**(풀 — poolRun · runWithBreakerWarmup — 이 첫 거부에서 끝난 것으로
 * 처리하지 않고 지금 돌고 있는 일꾼이 다 빠질 때까지 기다리게 · executeRun 끝에서 run.halt 를 던진다).
 *  · 멈춤 사유(STOP_RUN)면 멈춤 표지를 세운다.
 *  · 뜻밖의 오류(멈춤 사유가 아님 — TypeError 등)는 **그 일 하나의 실패**로 기록하고 회차는 계속한다(onError — 대상 일꾼이면 그 대상에 'error' 결과,
 *    vCenter 일꾼이면 그 vCenter 의 남은 대상을 돌지 못한 것으로 세어 회차 노트에 따로 적고 다음 회차에 앞으로).
 *    처음 판은 이것도 멈춤으로 삼아 전 법인 회차를 멈추고 돌던 결과를 버렸다(반증 3c-3 재현). 뜻밖의 오류는 회차마다 5건까지 스택과 함께 남긴다(3c-4 — 첫 사유만 남았다).
 */
const guarded = (run, fn, onError = null) => async (item, i) => {
  if (!stillBound(run)) return;
  try { await fn(item, i); }
  catch (e) {
    if (STOP_RUN(e)) { run.halt = run.halt || e; return; }
    if (e === run.halt) return;   // 멈춘 회차의 ingest 가 되던진 멈춤 사유
    run.unexpected = (run.unexpected || 0) + 1;
    if (run.unexpected <= 5) console.warn(`[ossec] 회차 ${run.id} 뜻밖의 오류(${run.unexpected}번째 — 그 일만 실패로 두고 계속): ${String(e?.stack || e?.message || e).slice(0, 600)}`);
    if (run.halt || !onError) return;
    try { await onError(item, e); } catch (e2) { if (STOP_RUN(e2)) run.halt = run.halt || e2; }
  }
};
/**
 * 회차가 아직 시작한 길에 묶여 있는가 — 아니면 멈춤 표지(MODE_CHANGED)를 세운다. 일꾼 시작마다 · **게스트 실행 바로 앞에서** 본다:
 * 데이터 원천이 바뀐 뒤에는 실제 게스트 스크립트를 새로 넣지 않는다(결과 저장에서야 알아채면 그사이 다른 일꾼이 스크립트를 더 넣었다).
 */
function stillBound(run) {
  if (run.halt) return false;
  const m = ossecMode().mode;
  if (m === run.mode) return true;
  run.halt = Object.assign(new Error(`데이터 원천이 바뀌어 보안 서비스의 길이 달라졌습니다(${run.mode} → ${m}) — 이 회차를 멈춥니다`), { code: MODE_CHANGED, mode: m });
  return false;
}
/*
 * 계정 거부 식힘(30분 — 메모리 · 디스크) · 계정 키(acctKeyOf — 표기와 무관한 이름 + 암호)는 10회차에 acctGate.js 로 옮겼다(OS 판별 · 게스트 조사와 같은 판정 코어 ·
 * 메모리 식힘도 세 도구 공용). 반증 2차 · 점검 R14 · 2회차 R2-M4 의 규칙은 그대로다 — acctGate.js createAcctRun 의 blockedWhy · 머리말.
 */
/** 게스트 계정 설정을 회차 도중 다시 읽는 간격(2회차 R2-M2) — vCenter 시작 · 계정 거부 때는 바로 다시 읽는다. 읽기는 동기 파일 읽기 + 복호라 대상마다 하지 않는다. */
export const GSET_REFRESH_MS = 60_000;
/** 실행 상태(화면 · 라우트). */
export function runnerStatus() {
  const r = state.running;
  // starting: 회차를 세우는 중(설정 읽기 · 시작 기록 — 아직 running 이 없음). 그동안 '지금 점검' 은 409 busy 에 runId null 을 받으므로, 화면이 이 칸으로
  //   '아직 시작 중 — 끝난 것이 아니다' 를 안다(화면 반증 5회차 W5-1: runId null 이면 첫 /service 의 '안 돎' 을 끝으로 판정해 그 뒤 도는 회차를 몰랐다).
  //   시작이 대상 0 · 막힘(등록부 · 계정 못 읽음 · 길 바뀜)으로 끝나도 startRun 의 finally 가 내린다.
  // 12회차 계약 C8: retryStopped — 이 회차에 '정지 대상도 다시 시도' 가 실렸나(수동 전체 회차에 실렸을 때만 true) · 회차 id · started · trigger 와 함께(화면이 202 를 잃어도 서버의 회차로 안다)
  //   clientRef — 화면이 그 POST 에 실은 표지(형식 밖이면 null · 메모리 상태만 — 서비스 회차 기록에는 쓰지 않음 · 메인 결정 '시계 비교 대신 표지 대조')
  return { running: r ? { id: r.id, trigger: r.trigger, actor: r.actor, started: r.started, planned: r.planned, done: r.done, retryStopped: r.retryStopped === true, clientRef: r.clientRef ?? null } : null, last: state.last, starting: !!state.starting && !r,
    recentRefs: state.recentRefs.map((x) => ({ ...x })) };
}

/**
 * 회차 하나를 시작한다(백그라운드). 이미 돌고 있으면 409 성격의 { ok:false, reason:'busy' }.
 * @param {{ trigger:'manual'|'schedule', actor?:string, targetIds?:string[]|null, now?:()=>number }} o
 */
/*
 * 10회차 C4(사용자 결정 '정지 VM 은 기본 건너뜀'): retryStopped — 수동 전체 회차가 VM 단위 계정 정지 대상도 시도할 것인가(기본 아니오 · 실패 코드 vm-stopped 로 건너뜀).
 *   대상을 고른 회차(targetIds — '이 대상만 다시')는 이 값과 무관하게 시도한다. 주기 회차는 늘 건너뛴다.
 */
/** 12회차 계약 C8 보강: 화면이 만든 표지(clientRef) 형식 — 밖이면 버린다(null). */
export const CLIENT_REF_RE = /^[A-Za-z0-9_-]{8,40}$/;
export const clientRefOf = (v) => (typeof v === 'string' && CLIENT_REF_RE.test(v) ? v : null);
export async function startRun({ trigger = 'manual', actor = '', targetIds = null, now = () => Date.now(), expectMode = null, sendPresence = true, retryStopped = false, clientRef = null } = {}) {
  // 가드는 **동기로 먼저** 세운다 — 아래 await(설정 읽기 · 회차 기록) 사이에 두 번째 요청이 끼어 둘 다 시작하던 틈(동시 클릭 · 주기와 수동이 겹침)
  if (state.running || state.starting) return { ok: false, reason: 'busy', runId: state.running?.id ?? null };
  // 주기 확인(ossecTick)이 본 길과 지금의 길이 다르면 시작하지 않는다 — 다른 서비스의 주기 설정으로 이 서비스에 회차를 만들지 않게(반증 3b-2).
  // starting 을 세우기 **전에** 본다(세운 뒤 돌아가면 가드가 영원히 남는다 — 시험이 잡았다).
  if (expectMode && expectMode !== ossecMode().mode) return { ok: false, reason: 'mode-changed', runId: null };
  // 점검 R13 · R6: 등록부 · 게스트 계정 설정을 못 읽었으면 회차를 시작하지 않는다(데모는 둘 다 쓰지 않는다).
  //  · 등록부: 대상 0 인 주기 회차가 기록돼 그 주 슬롯이 소진됐다.
  //  · 계정 설정(손상 · 읽기 오류 · 손상 보존본만 — gpuGuestSettingsLoadError): 빈 설정으로 읽혀 전 대상에 '게스트 계정 없음' 을 새로 넣어 지난 판정을 덮었다.
  if (!deps.isMockMode()) {
    let regErr = false;
    try { regErr = !!deps.loadVcenterConfig().readError; } catch { regErr = true; }
    if (regErr) return { ok: false, reason: 'registry-unreadable', runId: null };
    let credErr = false;
    try { credErr = !!deps.gpuGuestSettingsLoadError(); } catch { credErr = true; }
    if (credErr) return { ok: false, reason: 'creds-unreadable', runId: null };
  }
  state.starting = true;
  // 회차는 **시작한 순간의 길 · 데모 여부에 묶는다**(반증 3-5 · 5축 D1/D2 — 데이터 원천이 회차 도중 바뀌면 데모 결과가 운영 보안 DB 로,
  // 실제 게스트 출력이 격리 없는 데모 자식으로 갈 수 있었다). 둘 다 await 전에 같은 순간에 읽고, 회차 안의 모든 호출은 expectMode 로
  // 길이 그대로인지 확인한다 — 달라지면 MODE_CHANGED 로 회차를 멈춘다(범위 알림은 보내지 않고, 끝 기록은 시작한 서비스로만 — pinMode).
  const startMode = ossecMode();
  const mode = startMode.mode;
  const demo = !!deps.isMockMode();
  const call = (c, a) => rawOssecCall(c, a, { expectMode: mode });
  let cfg; let sel; let id; let skipped; let run;
  try {
    cfg = normalizeConfig(await call('config', { op: 'get' }));
    // 주기 회차는 묶인 길의 설정이 지금도 켜짐일 때만(반증 3b-2 — 확인과 시작 사이에 길이 바뀌면 꺼짐인 쪽에 회차가 생겼다)
    if (trigger === 'schedule' && !cfg.enabled) return { ok: false, reason: 'disabled', runId: null };
    const { candidates, delegated, system } = buildCandidates(deps.getSnapshot(), vcenterList(demo));
    sel = selectTargets(candidates, cfg, { now: now(), onlyIds: targetIds });
    id = `r${now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    skipped = { ...sel.skipped, delegated, system };   // system — vCLS 시스템 VM(점검 R11)
    // 점검 R19: 고른 대상이 0대면 회차를 만들지 않는다 — 0대 회차가 시작 · 끝 기록으로 남아 '마지막 점검' 을 바꾸고(뺀 대상만 다시 점검)
    // 주기 슬롯을 '돈 것' 으로 만들었다. 수동은 라우트가 409 와 건너뜀 수 · 주기는 조용히 넘어간다(다음 확인에서 다시 본다).
    if (!sel.targets.length) {
      // 2회차 R2-M1: 회차는 만들지 않아도(begin · end 없음 — '마지막 점검' 을 바꾸지 않는다) **범위 알림은 보낸다** — 전 대상이 범위 밖(위임 · 끔 · 지움)이 되면
      // 회차가 영영 돌지 않아 옛 결과가 '범위 안' 으로 남았다(R19 의 회귀 · 반증 A/B). 묶인 호출 · 데모 여부 그대로. 길 바뀜 · 설치 필요 · 응답 없음이면 조용히 그만(다음 확인에서 다시),
      // 그 밖의 실패는 경고만. 주기 확인은 같은 슬롯에서 한 번만 보낸다(ossecTick — 5분마다 vCenter 수 + 1 번을 되풀이하지 않게).
      let presence = 'skipped';
      if (sendPresence) {
        // 3회차 R3-6: 등록부 읽기 오류 · 빈 등록부면 reportPresence 는 아무것도 보내지 않고 0 — 그때는 'sent' 가 아니라 'skipped'(주기 슬롯에 '보냄' 으로 적지 않게)
        const o = {};
        try { await reportPresence(id, { call, demo, out: o }); presence = o.reached ? 'sent' : 'skipped'; }
        catch (e) { presence = 'failed'; if (!STOP_RUN(e)) console.warn(`[ossec] 점검 범위 알림 실패(대상 0대 — 다음 확인에 다시): ${String(e?.message || e).slice(0, 200)}`); }
      }
      return { ok: false, reason: 'no-targets', runId: null, skipped, presence };
    }
    const selected = Array.isArray(targetIds) && targetIds.length > 0;
    // C8: retryStopped 는 수동 전체 회차에만 뜻이 있다(고른 대상 회차는 이 값과 무관하게 시도 · 주기는 늘 건너뜀 — 10회차 C4) — 그 밖에는 false 로 돌려준다
    const retryRun = retryStopped === true && trigger === 'manual' && !selected;
    // 13회차 계약 C11(메인 결정 — 포탈이 재시작해도 마지막 회차의 '정지 대상도 시도' 표지가 남게): 서비스의 회차 시작 기록에 싣는다 — 실렸을 때만 칸(그 밖에는 칸 없음 · 서비스가 runs 칸 · 보기)
    await call('run', { phase: 'begin', id, trigger, actor, planned: sel.targets.length, skipped, ...(retryRun ? { retryStopped: true } : {}) });
    run = { id, trigger, actor, selected, retryStopped: retryRun, clientRef: clientRefOf(clientRef), started: now(), planned: sel.targets.length, done: 0, deadline: now() + RUN_MAX_MS, mode, demo, call, stopped: null, halt: null };
    if (run.clientRef) state.recentRefs = [{ clientRef: run.clientRef, retryStopped: run.retryStopped, id, started: run.started }, ...state.recentRefs.filter((x) => x.id !== id)].slice(0, RECENT_REFS_MAX);
    state.running = run;
  } finally { state.starting = false; }
  const p = executeRun(run, sel.targets, cfg, { now }).catch((e) => {
    run.stopped = e?.code || 'error';
    run.halt = run.halt || e;
    if (e?.code === MODE_CHANGED) { console.warn(`[ossec] 회차 ${id} — 데이터 원천이 바뀌어 멈췄습니다(${String(e?.message || '').slice(0, 160)})`); return '데이터 원천이 바뀌어 회차를 멈췄습니다'; }
    console.warn(`[ossec] 회차 ${id} 실패: ${String(e?.message || e).slice(0, 200)}`); return `실패: ${String(e?.message || e).slice(0, 120)}`;
  })
    .then((note) => (run.failed ? `${note ? `${note} · ` : ''}보안 서비스가 받지 않은 결과 ${run.failed}건(포탈 로그 [ossec])` : note))
    .then((note) => (run.unexpected ? `${note ? `${note} · ` : ''}뜻밖의 오류 ${run.unexpected}건(포탈 로그 [ossec])` : note))
    .then(async (note) => {
      // 길이 바뀌었으면 범위 알림을 보내지 않는다(지금 인벤토리는 다른 길의 것 — 데모 vCenter 목록으로 운영 대상을 '범위 밖' 으로 만들지 않게).
      // 끝 기록은 **시작한 서비스**로 보낸다(pinMode — 5축 N2: 보내지 않으면 운영 DB 에 '끝 기록 없음 · done 0' 으로 남았다). 멈춘 다른 사유(응답 없음 · 설치 필요)는 예전처럼.
      if (run.stopped === MODE_CHANGED) {
        try { await rawOssecCall('run', { phase: 'end', id, done: run.done, note: typeof note === 'string' ? note : '', halted: true }, { pinMode: startMode }); } catch { /* 시작한 서비스가 이미 내려갔다(데모 자식) — 끝 기록만 빠진다 */ }
      } else {
        try { await reportPresence(id, { call, demo }); } catch (e) { console.warn(`[ossec] 점검 범위 알림 실패(다음 회차에 다시): ${String(e?.message || e).slice(0, 200)}`); }
        // halted — 회차가 멈췄다(응답 없음 · 설치 필요 · 뜻밖의 오류): 서비스가 끊긴 회차(cut)로 적어 주기 확인이 그 슬롯을 한 번 더 돌 수 있게(10회차 C2 · 한 슬롯 최대 두 번)
        const end = { phase: 'end', id, done: run.done, note: typeof note === 'string' ? note : '', ...(run.halt ? { halted: true } : {}) };
        try { await call('run', end); }
        catch (e) {
          // 점검 R10: 회차 본체가 끝난 직후 길이 바뀌면 묶인 호출이 mode-changed 로 실패해 끝 기록이 빠졌다 — 시작한 서비스로 한 번 더(pinMode)
          if (e?.code === MODE_CHANGED) { try { await rawOssecCall('run', end, { pinMode: startMode }); } catch { /* 시작한 서비스가 이미 내려갔다 */ } }
          /* 그 밖: 서비스가 없으면 회차 끝 기록만 빠진다 */
        }
      }
      state.last = { id, trigger, started: run.started, finished: now(), planned: run.planned, done: run.done, retryStopped: run.retryStopped === true, clientRef: run.clientRef ?? null };
      state.running = null;
    });
  return { ok: true, runId: id, planned: sel.targets.length, skipped, done: p };
}

/** 수집이 온전한 vCenter 인가 — 실패 · 대기 · 점검중 · 오래된 스냅샷이면 모른다(그 vCenter 의 대상을 범위 밖으로 표시하지 않는다). */
const UNSURE_STATUS = new Set(['unreachable', 'pending', 'maintenance', 'disabled']);
/**
 * 회차 끝에 점검 범위를 보안 서비스에 알린다(5축 1-7 — 지운 VM · 끈/위임 vCenter 의 옛 결과가 집계에 영원히 남던 것).
 * 고른 대상만 돈 회차여도 범위는 인벤토리 기준이다. 모르는 것은 보내지 않는다 — 수집이 실패한 vCenter 의 대상을 '사라짐' 으로 만들지 않게.
 */
/**
 * 10회차 C3(S10-10 — 범위 알림이 vCenter 하나의 대상 id 를 한 요청에 실어, vCenter id 가 길면 수천 대에서 봉인 뒤 1MB 상한(rpc too-large)을 넘었다):
 * vCenter 하나의 id 를 바이트 기준으로 나눠 보낸다 — 조각마다 PRESENT_CHUNK_BYTES(봉인 뒤 1MB 보다 넉넉히 작게) · PRESENT_CHUNK_IDS(서비스의 개수 상한보다 작게)까지,
 * 마지막이 아닌 조각에 more: true. 서비스는 같은 (회차 · vCenter) 조각을 모았다가 more 가 없는 마지막 조각에서만 범위 밖을 표시한다(S 쪽 · 시한 있는 보류).
 * 한 조각이 거부되면 그 vCenter 의 남은 조각(마지막 포함)은 보내지 않는다 — 모자란 목록으로 범위 밖을 표시하게 두지 않는다(모은 것은 서비스의 시한으로 사라진다).
 */
export const PRESENT_CHUNK_BYTES = 256 * 1024;
export const PRESENT_CHUNK_IDS = 5_000;
/** 대상 id 목록을 조각으로(바이트는 JSON 문자열로 실릴 때의 UTF-8 길이 + 구분자). 빈 목록은 빈 조각 하나. */
export function presenceChunks(ids, { maxBytes = PRESENT_CHUNK_BYTES, maxIds = PRESENT_CHUNK_IDS } = {}) {
  const out = []; let cur = []; let bytes = 2;
  for (const id of ids) {
    const b = Buffer.byteLength(JSON.stringify(id)) + 1;
    if (cur.length && (bytes + b > maxBytes || cur.length >= maxIds)) { out.push(cur); cur = []; bytes = 2; }
    cur.push(id); bytes += b;
  }
  out.push(cur);
  return out;
}
// out — 넘기면 끝까지(등록부 vCenter 목록 known 까지) 보냈는지를 out.reached 에 적는다(3회차 R3-6 — 0 을 돌려주는 '모름' 과 '보냄' 을 가른다)
export async function reportPresence(runId, { call = ossecCall, demo = !!deps.isMockMode(), out = null } = {}) {
  const snap = deps.getSnapshot();
  // 등록부를 못 읽었거나(readError) vCenter 가 하나도 없으면 모른다 — 빈 목록으로 '전부 범위 밖' 을 만들지 않는다(루트 '못 읽었으면 빈 목록을 내려보내지 않는다')
  if (!demo && deps.loadVcenterConfig().readError) return 0;
  const vcs = vcenterList(demo);
  if (!vcs.length) return 0;
  const { candidates } = buildCandidates(snap, vcs);
  const byVc = new Map();
  for (const c of candidates) { if (!byVc.has(c.vcenterId)) byVc.set(c.vcenterId, []); byVc.get(c.vcenterId).push(c.id); }
  const snapVc = new Map((snap.vcenters || []).map((v) => [v.id, v]));
  let sent = 0;
  for (const vc of vcs) {
    const why = directCollectSkipReason(vc);
    let ids = null;
    if (why === 'site' || why === 'disabled') ids = [];   // 이 포탈이 직접 점검하지 않는다 — 그 vCenter 의 옛 결과는 범위 밖
    else if (why == null) {
      const sv = snapVc.get(vc.id);
      const list = byVc.get(vc.id) || [];
      if (sv && !sv.stale && !UNSURE_STATUS.has(sv.status) && list.length) ids = list;
    }
    if (!ids) continue;
    // vCenter 하나가 거부돼도 나머지는 알린다(반증 2 — 예전에는 첫 거부에서 멈춰 뒤쪽 vCenter 의 지운 VM 이 계속 남았다)
    const parts = presenceChunks(ids);
    try {
      for (let i = 0; i < parts.length; i += 1) await call('run', { phase: 'present', id: runId, vcenterId: vc.id, ids: parts[i], part: i, ...(i < parts.length - 1 ? { more: true } : {}) });   // part — 서비스가 차례를 대조(앞 조각을 잃었으면 표시하지 않음 · 10회차 S10-10)
      sent += 1;
    } catch (e) { if (STOP_RUN(e)) throw e; console.warn(`[ossec] 점검 범위 알림 거부(${String(vc.id).slice(0, 60)}): ${String(e?.message || e).slice(0, 160)}`); }
  }
  await call('run', { phase: 'present', id: runId, known: vcs.map((v) => v.id) });
  if (out) out.reached = true;
  return sent;
}

/*
 * 10회차 L2(반증 — 게스트 작업 오류의 사유가 어디에도 남지 않았다: 권한 없음 · 포탈 → ESXi 443 막힘이면 전 대상이 '실행 실패' 인데 왜인지 알 길이 없었다).
 * 갈래(guestops guestErrorKind)마다 회차당 처음 FAIL_LOG_PER_KIND 건을 포탈 로그에 남긴다(대상 이름 60자 · 사유 160자 · 전송 표·토큰 가림 — 비밀 없음).
 * 갈래별 수는 회차 노트('실행 실패 n대(사유 상위 2가지)')로. 'vc-session'(세션 끊김 — D4)은 결과를 넣지 않으므로 노트의 따로 된 줄이 말하고 여기서는 로그만.
 */
export const FAIL_LOG_PER_KIND = 3;
/** 실패 갈래의 노트 · 로그 글. */
export const FAIL_KIND_TEXT = Object.freeze({ 'guest-perm': '권한 없음', 'guest-xfer': '파일 전송 실패', 'vc-session': 'vCenter 세션 끊김', tools: 'VMware Tools', error: '그 밖' });
const scrubReason = (m) => String(m ?? '').slice(0, 2000).replace(/([?&](?:token|id|value|ticket)=)[^&\s"']+/gi, '$1***').replace(/<password>[^<]*<\/password>/gi, '<password>***</password>').replace(/[\u0000-\u001f\u007f]+/g, ' ');
function failNote(run, kind, t, msg) {
  run.fails = run.fails || {};
  const n = (run.fails[kind] = (run.fails[kind] || 0) + 1);
  if (n <= FAIL_LOG_PER_KIND) console.warn(`[ossec] 회차 ${run.id} 게스트 작업 실패(${FAIL_KIND_TEXT[kind] || kind}) — ${String(t?.name ?? '').slice(0, 60)}: ${scrubReason(msg).slice(0, 160)}`);
}

async function ingest(run, t, body) {
  // 멈춘 회차는 어떤 결과도 더 넣지 않는다 — 길이 되돌아와 expectMode 를 다시 통과하더라도(반증 3b-1 재현: 남은 일꾼의 결과가 끝나지 않은 회차로 들어갔다)
  if (run.halt) throw run.halt;
  try { await run.call('ingest', { runId: run.id, target: { id: t.id, vcenterId: t.vcenterId, name: t.name, os: t.os, kind: 'vm', guestOS: t.guestOS, idStable: t.idStable }, ...body }); }
  catch (e) {
    // 응답 없음 · 설치 필요 · 길 바뀜은 회차를 멈춘다 — 남은 대상을 모두 돌며 '받지 않음' 으로 세지 않는다(반증 3-5 · 5축 D2)
    if (STOP_RUN(e)) { run.halt = run.halt || e; throw e; }
    // 그 대상 하나를 보안 서비스가 받지 않았다 — 회차는 계속하되 '한 수' 로 세지 않고 따로 센다(반증 2 — 예전에는 삼키고 완료로 셌다)
    run.failed = (run.failed || 0) + 1;
    if (run.failed <= 3) console.warn(`[ossec] 결과를 넣지 못했습니다(${String(t.name).slice(0, 60)} · ${String(e?.code || '')}): ${String(e?.message || e).slice(0, 160)}`);
    return;
  }
  run.done += 1;
}

/** 회차 본체 — vCenter 마다 로그인 한 번 · 회로 차단기 · 대상 시한. */
async function executeRun(run, targets, cfg, { now }) {
  const byVc = new Map();
  for (const t of targets) { if (!byVc.has(t.vcenterId)) byVc.set(t.vcenterId, []); byVc.get(t.vcenterId).push(t); }
  const timeoutMs = cfg.targetTimeoutSec * 1000;
  const manual = run.trigger === 'manual';
  if (run.demo) {
    for (const t of targets) {
      if (!stillBound(run)) throw run.halt;
      if (now() > run.deadline) return '회차 상한(6시간)을 넘어 남은 대상을 시작하지 않았습니다';
      const nonce = newNonce();
      const d = demoOutputFor(t, nonce, now());
      await ingest(run, t, d.failure ? { failure: d.failure } : { nonce, output: { stdout: d.stdout, stderr: d.stderr || '', ms: d.ms } });
    }
    return '데모 — 게스트에 접속하지 않음(합성 출력)';
  }
  /*
   * 2회차 R2-M2: 게스트 계정 설정은 회차 시작에 한 번만 읽었다 — 회차는 여러 시간 걸리고, 관리자가 그사이 암호를 고쳐도 옛 암호로 계속 거부됐다(반증 재현: 읽기 1번 ·
   * 옛 암호 거부 10~16번 · 새 암호 0번). 이제 **vCenter 를 시작할 때 · 그 계정이 거부됐을 때 바로**, 그 밖에는 GSET_REFRESH_MS 마다 다시 읽는다
   * (gpu/settings.js 는 캐시 없이 매번 파일을 읽고 비밀을 복호한다 — 대상마다 읽지 않는다). 암호가 바뀌면 계정 키가 달라 새 문(첫 성공 전 한 번에 하나)에서 시작한다.
   * 점검 R6: 읽기 오류(gpuGuestSettingsLoadError)면 지난 값으로 계속하지 않고 빈 설정 — 계정이 없는 대상은 '계정 없음' 을 넣지 않고 credsUnread 로 센다(지난 결과 유지).
   */
  const cred = { gset: {}, unread: false, at: -Infinity };
  const credsNow = (force = false) => {
    if (!force && now() - cred.at < GSET_REFRESH_MS) return cred;
    let g = {}; let unread = false;
    try { g = deps.loadGpuGuestSettings() || {}; } catch { unread = true; }
    if (!unread) { try { unread = !!deps.gpuGuestSettingsLoadError(); } catch { unread = true; } }
    cred.gset = unread ? {} : g; cred.unread = unread; cred.at = now();
    return cred;
  };
  credsNow(true);
  const snap = deps.getSnapshot();
  // 계정 단위 정지 기록은 vCenter 마다 따로다 — 이 회차의 vCenter 뿐 아니라 등록부 전체를 본다(고른 대상만 도는 회차에서도 다른 vCenter 에서 끊긴 것을 보게)
  let regIds = [...byVc.keys()];
  try { regIds = [...new Set([...regIds, ...(deps.loadVcenterConfig()?.vcenters || []).map((v) => v?.id).filter((x) => typeof x === 'string')])]; } catch { /* 이 회차의 vCenter 만 */ }
  // 첫 성공 전 하나씩(워밍업) — 계정 판정은 하지 않는다(allow · fail 은 쓰지 않음 · 계정 판정은 acctGate.js createAcctRun 이 한다)
  const breaker = createAuthBreaker({ threshold: ACCT_THRESHOLD });
  /** 이 대상의 계정 — 없으면 null(Windows 에 Linux 공용 계정으로 넘어간 것은 쓰지 않는다 — 머리말 · 판정은 acctGate guestCredsOf 하나 — 세 도구 공용 · 11회차 R11-M1). */
  const credsFor = (cs, t) => guestCredsOf(deps.resolveVmCreds(cs.gset, t.vcenterId, t.vmId, t.os === 'windows'), t.os === 'windows');
  // 살아 있는 vCenter 세션(확인 호출에 쓴다 — 로그아웃 전에 빠진다) · 게스트 작업 관리자 참조(L5 — vCenter 를 시작할 때 한 번 · 세션과 무관해 다시 로그인해도 그대로)
  const sessions = new Map();
  const managers = new Map();
  const vcNames = new Map();   // 회차 노트용(vCenter 를 시작할 때 등록부의 이름)
  /*
   * 5회차 R4-C: 확인할 '통했던 VM' 의 세션이 이미 닫혔으면 그 vCenter 에 **다시 로그인해** 확인한다 · 10회차 D4: 대상 도중 세션이 끊긴 vCenter 에 한 번 다시 로그인하는
   * 것도 이 함수다(같은 규칙). vCenter 계정 로그인이지 게스트 로그온이 아니다. 등록부를 다시 읽고 · 위임 · 끔 · 점검중(directCollectSkipReason)이면 · vCenter 인증
   * 정지(vcAuthGuard)면 로그인하지 않는다(수동이어도) · 로그인 거부는 vcAuthGuard 에 남긴다(runVc 와 같은 규칙).
   */
  const relogin = makeVcRelogin({ loadVcenterConfig: () => deps.loadVcenterConfig(), newClient: (vc) => new deps.VimSoapClient(vc), vcAuthGuard, isVcAuthError, skipReason: directCollectSkipReason,
    managersOf: (id) => managers.get(id) || null, onLogin: () => { run.relogins = (run.relogins || 0) + 1; } });
  /** 회차 노트용 — 계정 끊김 갈래별 수(R4-L8). */
  const cutOf = (kind) => { run.acctCuts = run.acctCuts || {}; run.acctCuts[kind] = (run.acctCuts[kind] || 0) + 1; };
  /*
   * 계정 문 · 연속 거부 · 거부 세대 · 확인 · 끊김 · 디스크 기록 · 식힘 · 주기의 건너뜀은 ossec/acctGate.js createAcctRun 하나(10회차 D2 — OS 판별 · 게스트 조사와
   * 같은 판정 코어). 2회차 R2-M3: 계정 문은 세는 문 — 같은 계정은 모든 vCenter 를 통틀어 동시에 cfg.concurrency 개까지(첫 성공 전 · 거부 뒤에는 1) · FIFO · 교착 없음.
   * D5: 계정 전체 끊김(어디서도 안 통함 · 확인해도 거부)은 이 회차가 그 계정으로 돌 예정이던 vCenter 전부에 기록을 남긴다(planned — 회차를 시작할 때의 계정).
   */
  const acct = createAcctRun({
    concurrency: cfg.concurrency,
    guard: gpuAuthGuard,
    stopDev: guestAccountStopDev,
    validate: (sc, moref, creds, o) => deps.validateGuestCreds(sc, moref, creds, o),
    sessionOf: (id) => sessions.get(id) || null,
    managersOf: (id) => managers.get(id) || null,
    relogin,
    reloginMax: CONFIRM_RELOGIN_MAX,
    canCall: () => !run.halt && stillBound(run),   // 5회차 R4-L3: 멈춘 회차 · 길이 바뀐 회차는 확인 호출을 보내지 않는다
    planned: planAccounts(targets, (t) => credsFor(cred, t)),
    credsOf: gpuStoredCredsOf,   // 19회차(R18-M2 ①): 저장 계정이 장부 밖에서 바뀐 VM 은 확인 후보에서 뺀다(낡은 후보로 맞는 계정을 굳게 끊지 않게)
    regIds,
    now,
    manual,   // 12회차: 식힘이 지난 굳은 끊김 — 주기는 건너뛰고(account) 수동은 한 번 시도(authGuard 규칙 3)
    hooks: {
      onCheck: () => { run.acctChecks = (run.acctChecks || 0) + 1; },
      onCut: cutOf,
      onVcStop: (id) => { (run.vcNoBasis = run.vcNoBasis || new Set()).add(id); },
    },
  });
  // 12회차: 포탈 전체 장부에서 떨어지는 것은 회차가 어떤 길로 끝나든(아래 finally — 마지막 실행이면 그 계정의 마당이 끝난다)
  try {
    return await executeVcs();
  } finally { acct.close(); }
  async function executeVcs() {
  /*
   * 4회차 R3-B 순서: ① vCenter 안 대상 순서를 회차마다 섞는다(deps.random — 이름순 앞쪽에 계정이 다른 VM 이 몰려 있으면 매번 첫 3대가 거부라
   * '근거 없음' 정지가 났다). ② 수동 전체 회차(대상 id 를 주지 않은 수동): 10회차 C4(사용자 결정 '정지 VM 은 기본 건너뜀') — VM 정지 기록이 있는(같은 자격) 대상은
   * **건너뛴다**(실패 코드 vm-stopped · 남은 것 2 — 수동 전체마다 거부 VM 수만큼 거부가 쌓였다). '정지 대상도 다시'(retryStopped)를 고르면 예전처럼 맨 뒤에 시도한다
   * (정상 대상이 먼저 돌아 '통했던 VM' 이 생기게). 대상 id 를 준 수동('이 대상만 다시')은 섞기만 — 지금처럼 시도한다. 주기 회차는 VM 정지 대상을 건너뛴다(그대로).
   */
  const rnd = typeof deps.random === 'function' ? deps.random : Math.random;
  const stoppedSkips = new Map();   // vCenter → 이 수동 전체 회차가 건너뛸 VM 정지 대상
  for (const [vcId, list] of byVc) {
    shuffleTargets(list, rnd);   // 세 도구 공용(acctGate — 11회차 R11-M1)
    if (!manual || run.selected) continue;
    const stoppedVm = (t) => {
      let cr = null;
      // 11회차 R11-L5: 실행기가 쓸 계정(credsFor — Windows 에 Linux 공용 계정을 쓰지 않음)으로 본다. 예전에는 resolveVmCreds 를 직접 써서, 다른 도구가 그 Linux 계정으로
      //   Windows VM 에 남긴 VM 기록 때문에 '게스트 계정 없음' 이어야 할 Windows VM 이 vm-stopped 로 나왔다(주기 회차와 사유가 달랐다).
      try { cr = credsFor(cred, t); } catch { cr = null; }   // 대상 하나의 계정 풀이 오류가 회차를 멈추지 않게(그 대상은 일꾼에서 'error')
      if (!cr?.username) return false;
      let rec = null; try { rec = gpuAuthGuard.peekAuthStop({ id: `vm|${vcId}|${t.vmId}`, username: cr.username, password: cr.password }); } catch { rec = null; }
      return !!rec && !isUnreadStop(rec);
    };
    const front = []; const back = [];
    for (const t of list) (stoppedVm(t) ? back : front).push(t);
    if (!back.length) continue;
    if (run.retryStopped) byVc.set(vcId, [...front, ...back]);
    else { byVc.set(vcId, front); stoppedSkips.set(vcId, back); }
  }
  /** vCenter 하나 — 로그인 한 번(세션이 끊기면 한 번 더 — D4) · 회로 차단기 · 대상 시한 · vCenter 안 동시 cfg.concurrency. 돌지 못한 대상 수를 갈래별로 돌려준다. */
  const runVc = async (vcId, list) => {
    const notRun = { deadline: 0, paused: 0, lost: 0 };
    // 점검 R3: vCenter 를 시작할 때 등록부를 **다시 읽는다** — 그사이 없어졌거나 끔 · 위임 · 점검중이 됐으면 로그인하지 않고 그 vCenter 의 대상에는 결과를 넣지 않는다
    // (지난 결과 유지) · vCenter 접속 정보는 지금 값 · 못 읽었으면 로그인하지 않는다. 도는 동안의 변화는 아래 regWhy(10회차 L1).
    let vc = null;
    try {
      const reg = deps.loadVcenterConfig();
      if (!reg?.readError) vc = (reg?.vcenters || []).find((v) => v?.id === vcId) || null;
    } catch { vc = null; }
    if (!vc || directCollectSkipReason(vc)) { run.vcChanged = (run.vcChanged || 0) + 1; return notRun; }
    vcNames.set(vcId, String(vc.name || vcId).slice(0, 60));
    for (const t of stoppedSkips.get(vcId) || []) { run.vmStoppedSkips = (run.vmStoppedSkips || 0) + 1; await ingest(run, t, { failure: { code: 'vm-stopped' } }); }
    if (!list.length) return notRun;
    if (!manual && vcAuthGuard.peekAuthStop(vc)) { for (const t of list) await ingest(run, t, { failure: { code: 'vc-auth-stopped' } }); return notRun; }
    credsNow(true);   // R2-M2: vCenter 를 시작할 때 게스트 계정 설정도 지금 값으로
    const hostByName = new Map((snap.hosts || []).filter((h) => h.vcenterId === vcId).map((h) => [h.name, h]));
    /*
     * 10회차 L1(반증 — 남긴 것 6): 도는 vCenter 의 등록부 상태를 게스트 계정 설정과 같은 틀(GSET_REFRESH_MS 마다)로 다시 본다. 점검중 · 위임 · 끔 · 지움이 되면
     * 그 뒤로는 새 대상을 시작하지 않고 결과도 넣지 않는다(지난 결과 유지 · 노트 · 다음 회차에 앞으로). 등록부를 못 읽으면 모른다 — 지난 판단 그대로 계속한다
     * (일시 읽기 오류로 여러 시간 회차를 멈추지 않게 · 시작할 때는 못 읽으면 로그인하지 않는다 — 위). 한 번 멈추면 이 회차 동안은 다시 열지 않는다.
     */
    const regNow = { at: now(), why: null };
    const regWhy = () => {
      if (regNow.why) return regNow.why;
      if (now() - regNow.at < GSET_REFRESH_MS) return null;
      regNow.at = now();
      let cur;
      try { const r = deps.loadVcenterConfig(); if (r?.readError) return null; cur = (r?.vcenters || []).find((v) => v?.id === vcId) || null; } catch { return null; }
      regNow.why = cur ? directCollectSkipReason(cur) || null : 'removed';
      return regNow.why;
    };
    /*
     * 10회차 D4(반증 — vpxd 재시작 · 세션 강제 종료로 남은 대상이 전부 '실행 실패' · 다시 로그인 없음): 대상 오류가 세션 끊김(fault NotAuthenticated — guestops
     * isVcSessionLost)이면 그 vCenter 에 **한 번만** 다시 로그인한다(relogin 규칙 — 인증 정지 · 점검중이면 하지 않음 · vCenter 계정 로그인이지 게스트 로그온이 아니다).
     * 다시 로그인한 세션도 끊기거나 다시 로그인이 안 되면 그 vCenter 의 남은 대상은 시작하지 않는다. 세션이 끊겨 돌지 못한 대상(끊긴 그 대상 포함)에는 결과를 넣지 않는다
     * (지난 결과 유지) — 노트 'vCenter 세션이 끊겨 n대를 돌지 못함' · 다음 회차에 그 vCenter 부터. 끊긴 대상을 새 세션으로 다시 돌리지는 않는다(새 재시도를 만들지 않는다).
     */
    const sess = { c: new deps.VimSoapClient(vc), gen: 0, relogged: false, dead: false, pending: null, old: [] };
    const lost = async (gen) => {
      if (sess.dead || gen !== sess.gen) return;          // 이미 멈춤 · 옛 세션의 늦은 오류(새 세션이 이미 있다)
      if (sess.pending) { await sess.pending; return; }   // 이 세션의 다시 로그인이 진행 중
      if (sess.relogged) { sess.dead = true; return; }    // 다시 로그인한 세션도 끊겼다 — 한 번뿐
      sess.relogged = true;
      sess.pending = (async () => {
        const r = await relogin(vcId);
        if (!r?.session) { sess.dead = true; return; }
        sess.old.push(sess.c); sess.c = r.session; sess.gen += 1; sessions.set(vcId, sess.c);
      })();
      try { await sess.pending; } finally { sess.pending = null; }
    };
    try {
      try { await sess.c.login(); }
      catch (e) {
        if (isVcAuthError(e)) vcAuthGuard.markAuthStopped(vc.id, vc, e.message);
        for (const t of list) await ingest(run, t, { failure: { code: 'vc-login' } });
        return notRun;
      }
      sessions.set(vcId, sess.c);
      if (!managers.has(vcId)) managers.set(vcId, await deps.guestManagerRefs(sess.c));   // L5 — 못 얻으면 null(호출마다 예전처럼 조회)
      await runWithBreakerWarmup(list, cfg.concurrency, breaker, guarded(run, async (t) => {
        if (now() > run.deadline) { notRun.deadline += 1; return; }
        if (sess.dead) { notRun.lost += 1; return; }
        if (regWhy()) { notRun.paused += 1; return; }
        if (t.toolsStatus !== 'RUNNING') { await ingest(run, t, { failure: { code: 'tools' } }); return; }
        const isWindows = t.os === 'windows';
        const noCreds = async (cs) => {
          if (cs.unread) { run.credsUnread = (run.credsUnread || 0) + 1; return; }   // 못 읽은 설정을 '계정 없음' 으로 넣지 않는다(점검 R6)
          await ingest(run, t, { failure: { code: 'no-creds' } });
        };
        let cs = credsNow();
        let creds = credsFor(cs, t);
        if (!creds) { await noCreds(cs); return; }
        // 주기 회차: 계정 기록 판단을 자리를 얻기 **전에** 한 번 — 다시 시도로 들어가는 vCenter 면 그 vCenter 는 첫 통함까지 한 번에 하나(acctGate probation ·
        // 시도마다 추가 거부 ≤ 3). 건너뜀 여부는 자리를 얻은 뒤 지금 값으로 다시 본다(아래).
        // 사용자 결정(2026-12-12 '수동 회차에도 probation'): 수동 회차(전체 · 고른 대상 모두 — 같은 코어 · 같은 규칙)도 멈춰 있던(soft 기록 · 30분 지남) vCenter 는 첫 통함까지 하나씩.
        //   고른 대상 회차는 대상이 하나면 원래 하나씩이라 달라지지 않는다(여럿이면 그 vCenter 안에서 하나씩 — 거부 ≤ 3).
        const enter = (cr) => { if (!manual) acct.periodic(vcId, cr); else acct.manualProbation(vcId, cr); };
        enter(creds);
        let gate = acct.gateOf(creds);
        let release = await acct.acquire(gate, vcId);
        try {
          // R2-M2: 자리를 기다리는 사이 계정 설정을 다시 읽었으면 **지금 값**으로 — 바뀌었으면 새 계정의 줄에 다시 선다(옛 암호로 시도하지 않게) · 세 번까지
          for (let hop = 0; hop < 3; hop += 1) {
            cs = credsNow();
            const fresh = credsFor(cs, t);
            if (!fresh) { await noCreds(cs); return; }
            if (acct.fits(gate, fresh)) { creds = fresh; break; }
            release(); creds = fresh; enter(creds); gate = acct.gateOf(creds); release = await acct.acquire(gate, vcId);
          }
          const stopId = `vm|${vcId}|${t.vmId}`;
          // dev — 디스크의 정지 기록(다른 도구와 공유)용: 원래 표기. bdev — 이 회차의 차단기(메모리 · 워밍업)용: 표기와 무관한 계정 키(R2-M4)
          const dev = { id: stopId, username: creds.username, password: creds.password };
          const bdev = { id: stopId, username: acctKeyUser(creds.username), password: creds.password };
          // 자리를 기다리는 사이 회차 상한 · 멈춤 · 세션 · 등록부 · 차단기 · 식힘이 바뀌었을 수 있다 — **자리를 얻은 뒤 다시** 본다(끊겼으면 시도하지 않는다)
          if (now() > run.deadline) { notRun.deadline += 1; return; }   // 시작하지 못한 대상 — 그 vCenter 는 다음 회차에 앞으로
          if (!stillBound(run)) return;   // 게스트 실행 바로 앞 — 길이 바뀌었으면 넣지 않는다
          if (sess.dead) { notRun.lost += 1; return; }
          if (regWhy()) { notRun.paused += 1; return; }
          if (!manual) {
            // 10회차 L3: VM 단위도 authStopFor(정지 기록 파일을 못 읽는 동안 지문마다 한 대상이 탐침 — 예전 peekAuthStop 은 탐침을 주지 않아 전 대상이 건너뛰었다).
            //   못 읽음 정지(탐침을 기다림 · 거부된 지문)는 인증 실패가 아니다 — 결과를 넣지 않는다(지난 결과 유지 · 노트). 판단은 acctGate vmStopOf 하나(세 도구 공용 — 11회차 L8)
            const vs = vmStopOf(gpuAuthGuard, dev);
            if (vs) {
              if (vs.unread) { run.stopsUnread = (run.stopsUnread || 0) + 1; return; }
              await ingest(run, t, { failure: { code: 'auth-stopped' } }); return;
            }
            // 계정 단위 기록 — 갈래마다 사실대로(R4-L8 · R5-L3) · soft(근거 없음 · 확인하지 못함)는 멈춘 지 30분 뒤 첫 주기 회차가 한 번 다시(사용자 결정 · acctGate 머리말).
            // 11회차 C6: 다시 시도해도 거부된 기록(표지)이면 -spent 코드 — 그 글은 '한 번 다시' 를 말하지 않는다(주기는 더 시도하지 않음 · 수동으로 확인)
            const v = acct.periodic(vcId, creds);
            if (v.skip) {
              if (v.unread) { run.stopsUnread = (run.stopsUnread || 0) + 1; return; }
              const code = v.kind === 'vc-only' ? (v.spent ? 'vc-nobasis-spent' : 'vc-nobasis') : v.kind === 'unconfirmed' ? (v.spent ? 'acct-unconfirmed-spent' : 'acct-unconfirmed') : 'auth-stopped';
              if (code === 'vc-nobasis' || code === 'acct-unconfirmed') run.noBasisSkips = (run.noBasisSkips || 0) + 1;
              else if (code !== 'auth-stopped') run.spentSkips = (run.spentSkips || 0) + 1;
              await ingest(run, t, { failure: { code } }); return;
            }
          }
          // 계정 끊김(회차 안 · 계정 식힘)이 먼저 — 그 계정 전체가 멈춘 것이 사실이다. 그다음이 그 vCenter 만의 정지(회차 안 · 30분 식힘 — 수동에도)
          const bw = acct.blockedWhy(gate, vcId, creds);
          if (bw) {
            // 12회차: 굳은 끊김(확인해도 거부 · 어디서도 안 통함)이 이어지는 동안 주기 회차는 그 계정 전체를 건너뛴다 — 계정 정지와 같은 사유(기록도 남는다 · D5)
            if (bw.why === 'acct-stopped') { await ingest(run, t, { failure: { code: 'auth-stopped' } }); return; }
            if (bw.why === 'tripped' || bw.why === 'acct-cool') {
              // 7회차 R6-L1: 계정 식힘으로 건너뛴 수동 회차도 노트에 — 몇 대 · 언제부터 다시(이 회차에서 끊긴 것(tripped)은 '회차를 끊음' 노트가 따로 있다)
              if (bw.why === 'acct-cool' && manual) { run.acctCoolSkips = (run.acctCoolSkips || 0) + 1; run.acctCoolUntil = Math.max(run.acctCoolUntil || 0, bw.until); }
              await ingest(run, t, { failure: { code: 'breaker' } }); return;
            }
            // 6회차 R5-L2: 식힘으로 건너뛴 수동 회차는 노트에 — 몇 대 · 언제부터 다시(말없이 건너뛰지 않게)
            if (bw.why === 'vc-cool' && manual) { run.coolSkips = (run.coolSkips || 0) + 1; run.coolUntil = Math.max(run.coolUntil || 0, bw.until); }
            // 11회차 C6: 그 vCenter 의 기록이 '다시 시도해도 거부'(이 회차가 다시 시도로 다시 멈춘 것 포함)면 -spent 코드
            await ingest(run, t, { failure: { code: bw.spent ? 'vc-nobasis-spent' : 'vc-nobasis' } }); return;
          }
          const moref = morefOf(t.vmId, vcId);
          const h = hostByName.get(t.host); const dlHosts = h ? [h.mgmtIp, h.name].filter(Boolean) : [];
          const nonce = newNonce();
          const t0 = now();
          const c = sess.c; const gen = sess.gen;
          const mg = managers.get(vcId) || null;   // L5 — 미리 얻은 관리자 참조(없으면 runGuestScript 가 예전처럼 조회)
          const gen0 = acct.begin(gate, vcId, creds);   // R3-1: 이 대상을 시작할 때의 거부 세대 · 안에 있는 대상 +1(end 는 아래 finally)
          try {
            try {
              let r;
              if (isWindows) {
                const w = buildWindowsScript({ nonce });
                r = await deps.runGuestScript(c, moref, creds, w.bat, { isWindows: true, dlHosts, timeoutMs, outMax: OUT_MAX, blockedAsResult: true, managers: mg, workDir: WIN_WORKDIR, files: [{ path: w.ps1Path, content: w.ps1 }] });
              } else {
                r = await deps.runGuestScript(c, moref, creds, buildLinuxScript({ nonce }), { isWindows: false, dlHosts, timeoutMs, outMax: OUT_MAX, blockedAsResult: true, managers: mg });
              }
              gpuAuthGuard.clearAuthStop(stopId, { dev });   // 이 VM 에서는 통했다
              breaker.ok(bdev);                     // 워밍업 끝(첫 성공)
              acct.succeed(gate, vcId, gen0, creds, { vcId, moref, creds, vmId: t.vmId });   // 계정 단위 '통함'은 세대 규칙대로(acctGate)
              // 점검 R2: 출력 파일 자리를 다른 계정이 먼저 차지했다 — 스크립트는 돌지 않았고 포탈은 그 파일을 읽지 않았다
              if (r?.outputBlocked) { await ingest(run, t, { failure: { code: 'out-blocked' } }); return; }
              const stdout = String(r.stdout || '');
              // 11회차 R11-L7: 끝나지 않은 대상은 시한이 먼저(예전에는 빈 출력 받기 실패가 '실행 실패' 로 시한을 가렸다)
              if (!r.ended && !stdout.includes('OSSEC1 H ')) { await ingest(run, t, { failure: { code: 'timeout' } }); return; }
              // 10회차 L2: 결과 파일을 받지 못했다(포탈 → ESXi 전송 · 요청 실패) — 빈 출력('출력 없음')으로 넣지 않는다.
              // 11회차 R11-L7: 게스트가 크기 0 이라고 알린 파일(readFailed.empty — ESXi 가 빈 파일 받기에 404 를 줄 수 있다)은 받기 실패가 아니라 빈 출력이다 —
              //   오류 출력(실행 정책이 막음 등)과 함께 넣어 보안 서비스의 분류에 맡긴다(예전에는 '실행 실패' 가 그 사유를 가렸다).
              if (!stdout && r?.readFailed && r.readFailed.empty !== true) { const kind = r.readFailed.transfer ? 'guest-xfer' : 'error'; failNote(run, kind, t, r.readFailed.error); await ingest(run, t, { failure: { code: kind } }); return; }
              await ingest(run, t, { nonce, output: { stdout, stderr: String(r.stderr || ''), ms: Math.max(0, now() - t0) } });
            } catch (e) {
              if (isGpuAuthError(e)) {
                // 계정 거부 기록(VM 정지 · 식힘 · 계정 정지)은 **회차가 멈췄어도 남긴다** — 결과 저장만 건너뛴다(반증 3c-1 — 계정 잠금 규칙 회귀)
                cred.at = -Infinity;   // R2-M2: 거부되면 다음 대상은 게스트 계정 설정을 다시 읽는다(관리자가 고친 암호를 바로 쓰게)
                gpuAuthGuard.markAuthStopped(stopId, dev, e.message);
                await acct.reject(gate, vcId, e.message, t.vmId);   // 상태 기계 — 문 닫기 · vCenter 근거 없음 정지 · 확인 · 끊김(서로 다른 VM 셈 — 12회차 R12-M1)
                if (run.halt) throw run.halt;
                await ingest(run, t, { failure: { code: 'guest-auth' } });
              } else {
                // 멈춘 회차 · 결과 저장이 멈춤으로 실패 — 게스트 오류로 삼켜 'error' 로 다시 넣지 않는다(반증 3b-1). 멈춤 사유를 던진다(뜻밖의 오류로 세지 않게)
                if (run.halt) throw run.halt;
                if (STOP_RUN(e)) throw e;
                // 11회차 K1: 게스트가 계정을 받아들인 뒤의 오류(올리기 전송 실패 · 시작 뒤 실패 등 — guestops logonAccepted)는 계정이 통한 것이다 — 통함으로 넘긴다
                //   (다시 시도 중인 vCenter 의 한 번에 하나 · 계정 문이 그런 오류만으로 끝까지 닫혀 있던 것 — 반증 11회차 재현 G). 대상의 결과는 그 오류 그대로.
                if (guestLogonAccepted(e)) { gpuAuthGuard.clearAuthStop(stopId, { dev }); breaker.ok(bdev); acct.succeed(gate, vcId, gen0, creds, { vcId, moref, creds, vmId: t.vmId }); }
                else breaker.neutral();
                const kind = guestErrorKind(e);
                // D4: 세션 끊김 — 이 대상에 결과를 넣지 않고(지난 결과 유지) 그 vCenter 에 한 번 다시 로그인(이 대상을 다시 돌리지는 않는다)
                if (kind === 'vc-session') { notRun.lost += 1; failNote(run, kind, t, e?.message); await lost(gen); return; }
                failNote(run, kind, t, e?.message);
                await ingest(run, t, { failure: { code: kind } });
              }
            }
          } finally {
            // 4회차 보완 F1: 끝 사건 — 안에 남은 대상이 없으면 미룬 결정(vCenter 정지 · 확인)을 여기서. 자리를 놓기 전(아래 바깥 finally)
            try { await acct.end(gate, vcId); } catch (e2) { console.warn('[ossec] 계정 상태 끝 처리 실패:', e2?.message || e2); }
          }
        } finally { release(); }
      }, (t) => ingest(run, t, { failure: { code: 'error' } })));
    } finally {
      sessions.delete(vcId);
      for (const oc of sess.old) await oc.logout().catch(() => {});
      await sess.c.logout().catch(() => {});
    }
    return notRun;
  };
  // vCenter 끼리도 병렬(루트 CLAUDE.md '병렬 + per-vCenter' — 800ms 법인 하나가 회차 전체를 늘어뜨리지 않게) · 동시 VC_PARALLEL.
  // 지난 회차에 상한으로 다 못 돈 vCenter 를 앞에 — 순서가 늘 같으면 뒤쪽 vCenter 는 매번 점검되지 않는다(5축 점검 3-1).
  // 4회차 보완 F2: 수동 전체 회차는 **그 vCenter 대상의 계정(같은 자격)에 계정 정지 기록이 있는 vCenter 를 뒤로** — 첫째 열쇠.
  //  왜: 공용 계정이 앞 순서의 vCenter 들에서만 틀린 환경에서 수동 회차가 매번 그곳부터 두드려 '어디서도 통한 적 없음 · 합 4' 로 끊기고 뒤의 정상
  //  vCenter 에 닿지 못했다(주기 회차는 기록이 있는 vCenter 를 건너뛰어 스스로 회복하지만 수동은 기록을 무시한다). 정상 vCenter 가 먼저 돌면 계정이
  //  어디선가 통해 기록이 있는 vCenter 는 그 vCenter 만 멈춘다(acctGate vcStop — 거부 ≤ max(3, 동시 수 + 2) · 11회차 R11-L4 정정).
  //  '상한으로 못 돈 vCenter 를 앞에' 는 둘째 열쇠(같은 무리 안에서) — 기록이 있는 vCenter 는 주기 회차가 어차피 건너뛰므로 앞세울 까닭이 약하고,
  //  기록이 있는 vCenter 를 앞세우면 위의 끊김이 다시 난다. 주기 회차 · 대상 id 를 준 수동은 이 열쇠를 쓰지 않는다(기록이 있으면 주기는 건너뛴다).
  const acctStopped = new Set();
  if (manual && !run.selected) {
    for (const [vcId, list] of byVc) {
      const seen = new Set();
      for (const t of list) {
        let cr = null;
        try { cr = credsFor(cred, t); } catch { cr = null; }   // 위와 같다
        if (!cr) continue;
        const k = acctKeyOf(cr);
        if (seen.has(k)) continue;
        seen.add(k);
        // 13회차 R13-L4: 계정 기록 자리 모두(공용 Linux · VM 별 |vm · Windows 공용 |vc-win — 같은 지문만 보인다) — 판정은 acctGate peekAcctStop 하나(장부와 같다)
        const rec = peekAcctStop(gpuAuthGuard, guestAccountStopDev, vcId, cr);
        if (rec && !isUnreadStop(rec)) { acctStopped.add(vcId); break; }
      }
    }
  }
  const order = orderVcenters([...byVc.keys()], { acctStopped, unfinished: state.unfinishedVc });
  const unfinished = new Set();   // 회차 상한(6시간)에 걸려 남은 대상을 시작하지 못한 vCenter
  const broken = new Set();       // 뜻밖의 오류로 그 vCenter 의 남은 대상을 돌지 못한 곳(상한과 문구를 나눈다 — 반증 3d-1: 상한이라고 적었다)
  // 동시성 풀은 util/pool.js 하나(arch2579 ③). vCenter 하나가 멈춤 · 뜻밖의 오류를 내면 회차에 멈춤 표지(run.halt)를 세우고 **남은 일꾼이 다 빠진 뒤**
  // 그 오류로 끝낸다 — 예전에는 첫 거부에서 회차가 끝난 것으로 처리돼(state.running 비움) 다른 일꾼이 계속 게스트에 스크립트를 넣고, 그사이 새 회차가
  // 겹쳐 시작될 수 있었다(5축 N1 · 반증 3b-1 재현).
  await poolRun(order, VC_PARALLEL, guarded(run, async (vcId) => {
    if (now() > run.deadline) { unfinished.add(vcId); return; }
    const nr = await runVc(vcId, byVc.get(vcId));
    if (nr.deadline) unfinished.add(vcId);
    // L1 · D4: 도중에 멈춘 vCenter(점검중 · 위임 · 세션 끊김) — 노트에 수 · 다음 회차에 앞으로
    if (nr.paused) { run.vcPaused = run.vcPaused || new Map(); run.vcPaused.set(vcId, nr.paused); }
    if (nr.lost) { run.vcLost = run.vcLost || new Map(); run.vcLost.set(vcId, nr.lost); }
  }, (vcId) => { broken.add(vcId); }));   // vCenter 하나의 뜻밖의 오류 — 그 vCenter 만 멈추고(다음 회차 앞으로) 다른 vCenter 는 계속
  if (run.halt) throw run.halt;
  if (acct.retried.size) run.retriedVc = acct.retried.size;
  state.unfinishedVc = new Set([...unfinished, ...broken, ...(run.vcPaused?.keys() || []), ...(run.vcLost?.keys() || [])]);   // 모두 다음 회차에 앞으로
  return runNote({ run, unfinished, broken, vcNames, now });
  }
}

/**
 * 회차 노트(8회차 — 반증 7회차 관찰: 수동 회차에 새 정지 · 두 식힘 · 끊김 · 상한이 겹치면 311자로 서비스의 300자 상한에 끝이 잘림).
 * 노트를 한 함수로 모아 최악 길이를 시험이 잰다(ossecDbg5R) — 서비스 상한은 handlers.js RUN_NOTE_MAX(최악 길이보다 넉넉히).
 * @param {{ run: object, unfinished: Set<string>, broken: Set<string>, vcNames: Map<string,string>, now: () => number }} o
 */
export function runNote({ run, unfinished, broken, vcNames, now }) {
  const notes = [];
  if (unfinished.size) notes.push(`회차 상한(6시간)에 걸려 vCenter ${unfinished.size}곳의 남은 대상을 시작하지 않았습니다 — 다음 회차에 그 vCenter 부터 돕니다`);
  if (broken.size) notes.push(`뜻밖의 오류로 vCenter ${broken.size}곳의 남은 대상을 돌지 못했습니다(포탈 로그 [ossec]) — 다음 회차에 그 vCenter 부터 돕니다`);
  if (run.vcChanged) notes.push(`회차 도중 설정이 바뀌어(또는 등록부를 못 읽어) 건너뛴 vCenter ${run.vcChanged}곳`);
  if (run.credsUnread) notes.push(`게스트 계정 설정을 읽지 못해 결과를 넣지 않은 대상 ${run.credsUnread}개(지난 결과 유지)`);
  // 5회차 R4-L8: 계정 판정으로 멈춘 것을 회차 노트에 — 화면의 대상 사유만으로는 vCenter 가 통째로 멈춘 것 · 회차가 끊긴 것이 보이지 않았다
  if (run.vcNoBasis?.size) {
    const names = [...run.vcNoBasis].slice(0, 3).map((id) => vcNames.get(id) || id).join(', ');
    notes.push(`그 계정 이름으로 통한 VM 없이 게스트 계정 거부가 이어져 그 이름을 쓰는 대상만 vCenter ${run.vcNoBasis.size}곳(${names}${run.vcNoBasis.size > 3 ? ' 외' : ''})의 점검을 멈춤 — 계정이 맞으면 30분 뒤 지금 점검으로 다시 확인`);
  }
  // 10회차: 멈춘 지 30분 뒤 첫 주기 회차도 한 번 다시 시도한다(사용자 결정) — 앞부분('멈춘 지 30분 뒤 지금 점검')은 예전 글 그대로(시험 · 화면이 대조)
  if (run.noBasisSkips) notes.push(`'근거 없음' · '확인하지 못함' 정지 기록으로 건너뛴 대상 ${run.noBasisSkips}개(멈춘 지 30분 뒤 지금 점검으로 다시 확인 · 다음 주기 회차도 한 번 다시 시도)`);
  // 11회차 C6: 다시 시도해도 거부된 기록(표지)으로 건너뛴 것은 '한 번 다시' 를 말하지 않는다
  if (run.spentSkips) notes.push(`다시 시도해도 거부된 정지 기록으로 건너뛴 대상 ${run.spentSkips}개(주기 회차는 더 시도하지 않음 — 계정을 고친 뒤 지금 점검으로 확인)`);
  // '약 M분 뒤' 는 그 회차에서 건너뛴 것 가운데 **가장 늦게 풀리는 것** 기준(여러 계정 · 여러 vCenter 가 다른 때 멈췄으면 이른 쪽은 더 일찍 되지만,
  // 이 노트를 보고 그 시각에 다시 누르면 건너뛴 것이 모두 풀려 있다 — 7회차 R6-L1 · 반증 6회차 관찰)
  const mins = (until) => Math.max(1, Math.ceil((until - now()) / 60_000));
  if (run.acctCoolSkips) notes.push(`같은 게스트 계정의 거부로 식히는 중 — 대상 ${run.acctCoolSkips}개를 건너뜀 · 약 ${mins(run.acctCoolUntil)}분 뒤부터 다시 시도`);
  if (run.coolSkips) notes.push(`멈춘 지 30분이 안 된 vCenter 의 대상 ${run.coolSkips}개를 건너뜀 — 약 ${mins(run.coolUntil)}분 뒤부터 다시 시도`);
  const cuts = run.acctCuts || {};
  const cutText = [cuts.confirmed ? `확인해도 거부 ${cuts.confirmed}` : '', cuts.unconfirmed ? `확인하지 못함 ${cuts.unconfirmed}` : '', cuts.nobasis ? `어디서도 안 통함 ${cuts.nobasis}` : ''].filter(Boolean).join(' · ');
  if (cutText) notes.push(`같은 게스트 계정 거부가 이어져 회차를 끊음(${cutText})`);
  // 10회차 — 도중에 멈춘 vCenter(D4 세션 끊김 · L1 점검중 · 위임 · 끔) · 결과를 넣지 않은 대상(L3) · 다시 시도(사용자 결정) · 건너뛴 정지 VM(C4) · 실행 실패 갈래(L2)
  const sumOf = (m) => [...m.values()].reduce((a, b) => a + b, 0);
  if (run.vcLost?.size) notes.push(`vCenter 세션이 끊겨 ${run.vcLost.size}곳에서 대상 ${sumOf(run.vcLost)}개를 돌지 못함(지난 결과 유지 · 다음 회차에 앞으로)`);
  if (run.vcPaused?.size) notes.push(`회차 도중 점검중 · 위임 · 끔이 된 vCenter ${run.vcPaused.size}곳의 대상 ${sumOf(run.vcPaused)}개를 시작하지 않음(지난 결과 유지)`);
  if (run.stopsUnread) notes.push(`정지 기록 파일을 읽지 못해 결과를 넣지 않은 대상 ${run.stopsUnread}개(지난 결과 유지)`);
  // 12회차 R12-L3: 수동 회차는 주기의 '한 번 다시' 가 아니다(사용자 결정 2026-12-12 '수동 회차에도 probation' — 첫 통함까지 하나씩)
  if (run.retriedVc) notes.push(run.trigger === 'manual'
    ? `멈춰 있던 vCenter ${run.retriedVc}곳은 첫 통함까지 대상을 하나씩 시도(다시 거부되면 그 vCenter 는 수동 회복)`
    : `멈춰 있던 vCenter ${run.retriedVc}곳을 한 번 다시 시도(다시 거부되면 수동 회복)`);
  if (run.vmStoppedSkips) notes.push(`게스트 계정 거부로 멈춘 VM ${run.vmStoppedSkips}개는 건너뜀('정지 대상도 다시 시도' 로 시도)`);
  const fails = Object.entries(run.fails || {}).filter(([k]) => k !== 'vc-session').sort((a, b) => b[1] - a[1]);
  if (fails.length) notes.push(`실행 실패 ${fails.reduce((a, [, n]) => a + n, 0)}대(${fails.slice(0, 2).map(([k, n]) => `${FAIL_KIND_TEXT[k] || k} ${n}`).join(' · ')} — 포탈 로그 [ossec])`);
  return notes.join(' · ');
}

/**
 * 회차의 vCenter 순서(4회차 보완 F2) — 첫째 열쇠: 계정 정지 기록이 있는 vCenter 를 뒤로(acctStopped — 수동 전체 회차만 채운다) ·
 * 둘째 열쇠: 지난 회차에 상한 · 뜻밖의 오류로 다 못 돈 vCenter 를 앞으로(unfinished). 같으면 들어온 순서(안정 정렬). 근거는 executeRun 의 주석.
 * @param {string[]} ids @param {{ acctStopped?: Set<string>, unfinished?: Set<string> }} o
 */
export function orderVcenters(ids, { acctStopped = new Set(), unfinished = new Set() } = {}) {
  return [...ids].sort((a, b) => (Number(acctStopped.has(a)) - Number(acctStopped.has(b)))
    || (Number(unfinished.has(b)) - Number(unfinished.has(a))));
}

/* ── 주기 점검 ─────────────────────────────────────────────────────────────────────── */
let timer = null;
let warnedDown = false;
let warnedStart = null;
/** 2회차 R2-M1: 대상 0대로 넘어간 주기 슬롯에서 범위 알림을 이미 보냈는가(길 · 슬롯 시각) — 같은 슬롯의 5분 확인마다 vCenter 수 + 1 번을 되풀이하지 않는다. */
let presenceSlot = null;
/** 회차를 시작하지 않은 사유(읽기 오류) → 안내 문구. 라우트(지금 점검 503)도 쓴다. */
export const START_BLOCKED = Object.freeze({
  'registry-unreadable': 'vCenter 등록부를 읽지 못했습니다 — 등록부 파일 권한 · 손상을 확인하세요(서비스 점검 화면)',
  'creds-unreadable': '게스트 계정 설정(GPU 게스트 수집 설정)을 읽지 못했습니다 — 설정 파일 권한 · 손상을 확인하세요(서비스 점검 화면)',
});
/** 한 틱 — 시험이 실제 경로를 부를 수 있게 떼어 냈다. 돌렸으면 회차 id. */
export async function ossecTick(now = Date.now()) {
  if (state.running || state.starting) return null;
  // 주기 확인도 한 길에 묶는다 — 확인한 서비스와 회차를 시작하는 서비스가 같아야 한다(반증 3b-2)
  const mode = ossecMode().mode;
  const bound = { expectMode: mode };
  let cfg; let last;
  try {
    cfg = normalizeConfig(await deps.tickCall('config', { op: 'get' }, bound));
    if (!cfg.enabled) return null;
    // 10회차 C2(D3 · S10-2): 지금 도는 회차 id 를 함께 보낸다 — 서비스는 끝 기록이 없고 이 id 가 아닌 주기 회차에 '포탈 재시작 · 업그레이드로 멈춤' 끝 기록을 적고,
    //   주기 회차 최근 2개(recent — 새것 먼저)를 돌려준다. 그 값을 scheduleDue 에 넘겨 끊긴 슬롯을 따라잡기 창 안에서 **한 번 더** 돈다(한 슬롯 최대 두 번 — S 쪽 규칙).
    last = await deps.tickCall('run', { phase: 'last-schedule', id: 'tick', runningId: state.running?.id ?? null }, bound);
    warnedDown = false;
  } catch (e) {
    // 설치 필요 · 꺼짐(NOT_INSTALLED)은 알리지 않는다 — 기동 때 supervisor 가 한 번 알렸고, 연결도 하지 않았다(mode.js)
    if (!warnedDown && e?.code !== NOT_INSTALLED && UNAVAILABLE_CODES.includes(e?.code) && !e?.answered) { warnedDown = true; console.warn(`[ossec] 보안 서비스 응답 없음 — 주기 점검을 건너뜁니다(${e.code})`); }
    return null;
  }
  // 슬롯은 포탈 시각(PORTAL_TZ_OFFSET_MIN — 기본 한국 시각) — 다른 예약 기능과 같은 시계(util/dayKey.js). 540 을 박지 않는다.
  const sched = { now, lastScheduledAt: last?.started ?? null, tzOffsetMin: DAY_OFFSET_MIN, recentScheduled: Array.isArray(last?.recent) ? last.recent : null };
  if (!deps.scheduleDue(cfg, sched)) return null;
  // 돌 때인 슬롯의 시각(scheduleDue 가 참이면 nextScheduledAt 은 지금 슬롯) — 대상 0대로 넘어가도 범위 알림은 슬롯마다 한 번(R2-M1)
  const slotKey = `${mode}|${deps.nextScheduledAt(cfg, sched)}`;
  const r = await startRun({ trigger: 'schedule', actor: '주기 점검', expectMode: mode, sendPresence: presenceSlot !== slotKey });
  if (!r.ok && r.reason === 'no-targets' && r.presence === 'sent') presenceSlot = slotKey;
  // 등록부 · 게스트 계정 설정을 못 읽어 시작하지 않았으면 로그 한 번(사유가 바뀔 때만 — 5분마다 같은 줄을 쌓지 않는다)
  const why = !r.ok && START_BLOCKED[r.reason] ? r.reason : null;
  if (why && warnedStart !== why) console.warn(`[ossec] 주기 점검을 시작하지 않았습니다 — ${START_BLOCKED[why]}`);
  warnedStart = why;
  return r.ok ? r.runId : null;
}
export function startOssecScheduler() {
  if (timer) return;
  timer = setInterval(() => { ossecTick().catch(() => {}); }, 5 * 60_000);
  timer.unref?.();
}

/** 시험 전용. */
export function _resetRunnerForTest() { state.running = null; state.starting = false; state.last = null; state.recentRefs = []; warnedDown = false; warnedStart = null; presenceSlot = null; }

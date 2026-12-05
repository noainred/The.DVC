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
import crypto from 'node:crypto';
import { loadVcenterConfig } from '../config.js';
import { store } from '../store.js';
import { morefOf } from '../vcenter/registry.js';
import { directCollectSkipReason } from '../vcenter/collectTarget.js';
import { VimSoapClient, runGuestScript } from '../gpu/guestops.js';
import { loadGpuGuestSettings, resolveVmCreds } from '../gpu/settings.js';
import { createAuthBreaker, runWithBreakerWarmup } from '../util/authGuard.js';
import { vcAuthGuard, isVcAuthError } from '../vcenter/restClient.js';
import { gpuAuthGuard, isGpuAuthError, guestAccountStopDev } from '../gpu/sshCollect.js';
import { isMockMode } from '../mock/demo/flags.js';
import { normalizeConfig, selectTargets, scheduleDue } from './config.js';
import { buildLinuxScript, buildWindowsScript, newNonce } from './script.js';
import { ossecCall as rawOssecCall, UNAVAILABLE_CODES, NOT_INSTALLED, MODE_CHANGED } from './client.js';
import { ossecMode } from './mode.js';
import { poolRun } from '../util/pool.js';
import { demoOutputFor } from './demo.js';
import { DAY_OFFSET_MIN } from '../util/dayKey.js';   // 포탈 시각(주기 점검 슬롯)

export const RUN_MAX_MS = 6 * 3_600_000;
/** 바깥 의존(게스트 작업 · 계정 · 인벤토리) — 시험이 가짜로 바꿔 실제 경로(계정 고르기 · 정지 · 차단기 · 분류)를 본다. */
const REAL_DEPS = Object.freeze({ VimSoapClient, runGuestScript, loadGpuGuestSettings, resolveVmCreds, loadVcenterConfig, getSnapshot: () => store.get(), isMockMode });
let deps = REAL_DEPS;
/** 시험 전용. */
export function _setRunnerDepsForTest(over = null) { deps = over ? { ...REAL_DEPS, ...over } : REAL_DEPS; credTrips.clear(); }
export const OUT_MAX = 64_000;
/** vCenter 끼리 동시에 도는 수 — vCenter 안 동시(cfg.concurrency, 기본 4)와 곱해 게스트 작업이 최대 16개 겹친다. */
export const VC_PARALLEL = 4;
const isWin = (v) => /windows/i.test(String(v?.guestOS || ''));

/** 대상 id — 바뀌지 않는 식별자(instanceUuid)가 있으면 그것(설계 §10 D-22), 없으면 VM id(재등록 · 이동 때 바뀔 수 있다 — idStable:false). */
/** 대상 id 조각 — 안전 글자([A-Za-z0-9._:@-])는 그대로, 나머지는 코드 포인트마다 %XX(대리 쌍도 온전히). */
export const idPart = (s) => Array.from(String(s ?? ''), (ch) => (/^[A-Za-z0-9._:@-]$/.test(ch) ? ch : encodeURIComponent(ch))).join('');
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
 * 후보 — 이 포탈이 직접 수집하는 vCenter 의 VM(템플릿 제외). 위임 · 끈 vCenter 의 VM 은 수만 센다.
 * @returns {{ candidates: object[], delegated: number, notDirect: number }}
 */
export function buildCandidates(snap = deps.getSnapshot(), vcenters = vcenterList()) {
  const reasonOf = new Map(vcenters.map((vc) => [vc.id, directCollectSkipReason(vc)]));
  let delegated = 0; let notDirect = 0;
  const candidates = [];
  for (const v of snap.vms || []) {
    if (v.template) continue;
    if (!reasonOf.has(v.vcenterId)) { notDirect += 1; continue; }
    const why = reasonOf.get(v.vcenterId);
    if (why === 'site') { delegated += 1; continue; }
    if (why) { notDirect += 1; continue; }
    const { id, idStable } = targetIdOf(v);
    candidates.push({ id, idStable, vmId: v.id, vcenterId: v.vcenterId, name: String(v.name || v.id), os: isWin(v) ? 'windows' : 'linux', guestOS: String(v.guestOS || ''),
      host: v.host || '', powerState: v.powerState, toolsStatus: v.toolsStatus, collectable: v.powerState === 'POWERED_ON' });
  }
  return { candidates, delegated, notDirect };
}

const state = { running: null, starting: false, last: null, unfinishedVc: new Set() };
/** 회차 밖의 호출(주기 확인 등). */
const ossecCall = (call, args, o) => rawOssecCall(call, args, o);
/** 회차를 멈추게 하는 오류 — 응답 없음 · 설치 필요 · 길 바뀜(회차 도중 데이터 원천이 바뀜). 대상 하나의 실패로 세지 않는다. */
const STOP_RUN = (e) => UNAVAILABLE_CODES.includes(e?.code) || e?.code === NOT_INSTALLED || e?.code === MODE_CHANGED;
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
/**
 * 계정 거부 식힘 — 같은 계정(자격 증명 지문)이 한 회차에서 3번 거부돼 끊겼으면, 30분 동안 다음 회차(수동 포함)도 그 계정으로 시도하지 않는다.
 * 반증 2차: 정지 키에 vCenter id 가 들어 있어 다음 회차가 다른 vCenter 의 VM 으로 3번을 더 시도했다(회차를 잇달아 누르면 30분 안에 6번 — AD 잠금 문턱 5).
 * 계정을 고치면(암호가 바뀌면) 지문이 달라 바로 시도한다.
 */
const CRED_COOLDOWN_MS = 30 * 60_000;
const credTrips = new Map();   // 지문 → 끊긴 시각
/** 실행 상태(화면 · 라우트). */
export function runnerStatus() {
  const r = state.running;
  return { running: r ? { id: r.id, trigger: r.trigger, actor: r.actor, started: r.started, planned: r.planned, done: r.done } : null, last: state.last };
}

/**
 * 회차 하나를 시작한다(백그라운드). 이미 돌고 있으면 409 성격의 { ok:false, reason:'busy' }.
 * @param {{ trigger:'manual'|'schedule', actor?:string, targetIds?:string[]|null, now?:()=>number }} o
 */
export async function startRun({ trigger = 'manual', actor = '', targetIds = null, now = () => Date.now(), expectMode = null } = {}) {
  // 가드는 **동기로 먼저** 세운다 — 아래 await(설정 읽기 · 회차 기록) 사이에 두 번째 요청이 끼어 둘 다 시작하던 틈(동시 클릭 · 주기와 수동이 겹침)
  if (state.running || state.starting) return { ok: false, reason: 'busy', runId: state.running?.id ?? null };
  // 주기 확인(ossecTick)이 본 길과 지금의 길이 다르면 시작하지 않는다 — 다른 서비스의 주기 설정으로 이 서비스에 회차를 만들지 않게(반증 3b-2).
  // starting 을 세우기 **전에** 본다(세운 뒤 돌아가면 가드가 영원히 남는다 — 시험이 잡았다).
  if (expectMode && expectMode !== ossecMode().mode) return { ok: false, reason: 'mode-changed', runId: null };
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
    const { candidates, delegated } = buildCandidates(deps.getSnapshot(), vcenterList(demo));
    sel = selectTargets(candidates, cfg, { now: now(), onlyIds: targetIds });
    id = `r${now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    skipped = { ...sel.skipped, delegated };
    await call('run', { phase: 'begin', id, trigger, actor, planned: sel.targets.length, skipped });
    run = { id, trigger, actor, started: now(), planned: sel.targets.length, done: 0, deadline: now() + RUN_MAX_MS, mode, demo, call, stopped: null, halt: null };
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
        try { await rawOssecCall('run', { phase: 'end', id, done: run.done, note: typeof note === 'string' ? note : '' }, { pinMode: startMode }); } catch { /* 시작한 서비스가 이미 내려갔다(데모 자식) — 끝 기록만 빠진다 */ }
      } else {
        try { await reportPresence(id, { call, demo }); } catch (e) { console.warn(`[ossec] 점검 범위 알림 실패(다음 회차에 다시): ${String(e?.message || e).slice(0, 200)}`); }
        try { await call('run', { phase: 'end', id, done: run.done, note: typeof note === 'string' ? note : '' }); } catch { /* 서비스가 없으면 회차 끝 기록만 빠진다 */ }
      }
      state.last = { id, trigger, started: run.started, finished: now(), planned: run.planned, done: run.done };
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
export async function reportPresence(runId, { call = ossecCall, demo = !!deps.isMockMode() } = {}) {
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
    try { await call('run', { phase: 'present', id: runId, vcenterId: vc.id, ids }); sent += 1; }
    catch (e) { if (STOP_RUN(e)) throw e; console.warn(`[ossec] 점검 범위 알림 거부(${String(vc.id).slice(0, 60)}): ${String(e?.message || e).slice(0, 160)}`); }
  }
  await call('run', { phase: 'present', id: runId, known: vcs.map((v) => v.id) });
  return sent;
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
  const vcs = new Map((deps.loadVcenterConfig().vcenters || []).map((v) => [v.id, v]));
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
  const gset = deps.loadGpuGuestSettings();
  const snap = deps.getSnapshot();
  // 회로 차단기 · 계정 문 — 회차 하나에 하나(vCenter 를 가로질러 같은 계정을 같은 것으로 센다)
  const breaker = createAuthBreaker({ threshold: 3 });
  const gates = new Map();
  const gateOf = (creds) => {
    const k = crypto.createHash('sha256').update(`${creds.username}\u0000${creds.password ?? ''}`).digest('hex');
    let g = gates.get(k);
    if (!g) {
      let tail = Promise.resolve();
      g = { k, ok: false, acquire: async () => { let rel; const mine = new Promise((r) => { rel = r; }); const prev = tail; tail = tail.then(() => mine); await prev; return rel; } };
      gates.set(k, g);
    }
    return g;
  };
  const cooling = (g) => { const at = credTrips.get(g.k); return at != null && now() - at < CRED_COOLDOWN_MS; };
  /** vCenter 하나 — 로그인 한 번 · 회로 차단기 · 대상 시한 · vCenter 안 동시 cfg.concurrency. 시작하지 못한 대상이 있으면 false. */
  const runVc = async (vcId, list) => {
    let started = 0;
    const vc = vcs.get(vcId);
    if (!vc) { for (const t of list) await ingest(run, t, { failure: { code: 'vc-login' } }); return true; }
    if (!manual && vcAuthGuard.peekAuthStop(vc)) { for (const t of list) await ingest(run, t, { failure: { code: 'vc-auth-stopped' } }); return true; }
    const hostByName = new Map((snap.hosts || []).filter((h) => h.vcenterId === vcId).map((h) => [h.name, h]));
    const c = new deps.VimSoapClient(vc);
    try {
      try { await c.login(); }
      catch (e) {
        if (isVcAuthError(e)) vcAuthGuard.markAuthStopped(vc.id, vc, e.message);
        for (const t of list) await ingest(run, t, { failure: { code: 'vc-login' } });
        return true;
      }
      await runWithBreakerWarmup(list, cfg.concurrency, breaker, guarded(run, async (t) => {
        if (now() > run.deadline) return;
        started += 1;
        if (t.toolsStatus !== 'RUNNING') { await ingest(run, t, { failure: { code: 'tools' } }); return; }
        const isWindows = t.os === 'windows';
        const creds = deps.resolveVmCreds(gset, vcId, t.vmId, isWindows);
        // Windows 에 Linux 공용 계정으로 넘어간 것은 쓰지 않는다(머리말)
        if (!creds?.username || (isWindows && creds.source === 'vc')) { await ingest(run, t, { failure: { code: 'no-creds' } }); return; }
        const stopId = `vm|${vcId}|${t.vmId}`;
        const dev = { id: stopId, username: creds.username, password: creds.password };
        if (!manual && (gpuAuthGuard.peekAuthStop(dev) || gpuAuthGuard.authStopFor(guestAccountStopDev(vcId, creds)))) { await ingest(run, t, { failure: { code: 'auth-stopped' } }); return; }
        // 같은 계정은 첫 성공 전까지 모든 vCenter 를 통틀어 한 번에 하나씩(반증 3 — vCenter 마다 차단기를 새로 만들어 3 × N 번 거부가 쌓였다)
        const gate = gateOf(creds);
        const release = gate.ok ? null : await gate.acquire();
        try {
          if (!breaker.allow(dev) || cooling(gate)) { await ingest(run, t, { failure: { code: 'breaker' } }); return; }
          if (!stillBound(run)) return;   // 게스트 실행 바로 앞 — 길이 바뀌었으면 넣지 않는다
          const moref = morefOf(t.vmId, vcId);
          const h = hostByName.get(t.host); const dlHosts = h ? [h.mgmtIp, h.name].filter(Boolean) : [];
          const nonce = newNonce();
          const t0 = now();
          try {
            let r;
            if (isWindows) {
              const w = buildWindowsScript({ nonce });
              r = await deps.runGuestScript(c, moref, creds, w.bat, { isWindows: true, dlHosts, timeoutMs, outMax: OUT_MAX, files: [{ path: w.ps1Path, content: w.ps1 }] });
            } else {
              r = await deps.runGuestScript(c, moref, creds, buildLinuxScript({ nonce }), { isWindows: false, dlHosts, timeoutMs, outMax: OUT_MAX });
            }
            breaker.ok(dev);
            gate.ok = true;
            credTrips.delete(gate.k);
            gpuAuthGuard.clearAuthStop(stopId);
            gpuAuthGuard.clearAuthStop(guestAccountStopDev(vcId, creds).id);
            const stdout = String(r.stdout || '');
            if (!r.ended && !stdout.includes('OSSEC1 H ')) { await ingest(run, t, { failure: { code: 'timeout' } }); return; }
            await ingest(run, t, { nonce, output: { stdout, stderr: String(r.stderr || ''), ms: Math.max(0, now() - t0) } });
          } catch (e) {
            if (isGpuAuthError(e)) {
              // 계정 거부 기록(VM 정지 · 차단기 · 30분 식힘 · 계정 정지)은 **회차가 멈췄어도 남긴다** — 결과 저장만 건너뛴다
              // (반증 3c-1 재현: 멈춤 확인을 앞에 두어 기록이 빠졌다 → 다음 주기 회차가 방금 거부된 계정으로 다시 시도 — 계정 잠금 규칙 회귀)
              gpuAuthGuard.markAuthStopped(stopId, dev, e.message);
              if (breaker.fail(dev)) { credTrips.set(gate.k, now()); const ad = guestAccountStopDev(vcId, creds); gpuAuthGuard.markAuthStopped(ad.id, ad, `게스트 계정 거부 연속 ${breaker.summary().threshold}회 — ${e.message}`); }
              if (run.halt) throw run.halt;
              await ingest(run, t, { failure: { code: 'guest-auth' } });
            } else {
              // 멈춘 회차 · 결과 저장이 멈춤으로 실패 — 게스트 오류로 삼켜 'error' 로 다시 넣지 않는다(반증 3b-1). 멈춤 사유를 던진다(뜻밖의 오류로 세지 않게)
              if (run.halt) throw run.halt;
              if (STOP_RUN(e)) throw e;
              breaker.neutral();
              await ingest(run, t, { failure: { code: /tools|guest operations|GuestOperations/i.test(String(e?.message || '')) ? 'tools' : 'error' } });
            }
          }
        } finally { release?.(); }
      }, (t) => ingest(run, t, { failure: { code: 'error' } })));
    } finally { await c.logout().catch(() => {}); }
    return started >= list.length;
  };
  // vCenter 끼리도 병렬(루트 CLAUDE.md '병렬 + per-vCenter' — 800ms 법인 하나가 회차 전체를 늘어뜨리지 않게) · 동시 VC_PARALLEL.
  // 지난 회차에 상한으로 다 못 돈 vCenter 를 앞에 — 순서가 늘 같으면 뒤쪽 vCenter 는 매번 점검되지 않는다(5축 점검 3-1).
  const order = [...byVc.keys()].sort((a, b) => Number(state.unfinishedVc.has(b)) - Number(state.unfinishedVc.has(a)));
  const unfinished = new Set();   // 회차 상한(6시간)에 걸려 남은 대상을 시작하지 못한 vCenter
  const broken = new Set();       // 뜻밖의 오류로 그 vCenter 의 남은 대상을 돌지 못한 곳(상한과 문구를 나눈다 — 반증 3d-1: 상한이라고 적었다)
  // 동시성 풀은 util/pool.js 하나(arch2579 ③). vCenter 하나가 멈춤 · 뜻밖의 오류를 내면 회차에 멈춤 표지(run.halt)를 세우고 **남은 일꾼이 다 빠진 뒤**
  // 그 오류로 끝낸다 — 예전에는 첫 거부에서 회차가 끝난 것으로 처리돼(state.running 비움) 다른 일꾼이 계속 게스트에 스크립트를 넣고, 그사이 새 회차가
  // 겹쳐 시작될 수 있었다(5축 N1 · 반증 3b-1 재현).
  await poolRun(order, VC_PARALLEL, guarded(run, async (vcId) => {
    if (now() > run.deadline) { unfinished.add(vcId); return; }
    const all = await runVc(vcId, byVc.get(vcId));
    if (!all) unfinished.add(vcId);
  }, (vcId) => { broken.add(vcId); }));   // vCenter 하나의 뜻밖의 오류 — 그 vCenter 만 멈추고(다음 회차 앞으로) 다른 vCenter 는 계속
  if (run.halt) throw run.halt;
  state.unfinishedVc = new Set([...unfinished, ...broken]);   // 둘 다 다음 회차에 앞으로
  const notes = [];
  if (unfinished.size) notes.push(`회차 상한(6시간)에 걸려 vCenter ${unfinished.size}곳의 남은 대상을 시작하지 않았습니다 — 다음 회차에 그 vCenter 부터 돕니다`);
  if (broken.size) notes.push(`뜻밖의 오류로 vCenter ${broken.size}곳의 남은 대상을 돌지 못했습니다(포탈 로그 [ossec]) — 다음 회차에 그 vCenter 부터 돕니다`);
  return notes.join(' · ');
}

/* ── 주기 점검 ─────────────────────────────────────────────────────────────────────── */
let timer = null;
let warnedDown = false;
/** 한 틱 — 시험이 실제 경로를 부를 수 있게 떼어 냈다. 돌렸으면 회차 id. */
export async function ossecTick(now = Date.now()) {
  if (state.running || state.starting) return null;
  // 주기 확인도 한 길에 묶는다 — 확인한 서비스와 회차를 시작하는 서비스가 같아야 한다(반증 3b-2)
  const mode = ossecMode().mode;
  const bound = { expectMode: mode };
  let cfg; let last;
  try {
    cfg = normalizeConfig(await ossecCall('config', { op: 'get' }, bound));
    if (!cfg.enabled) return null;
    last = await ossecCall('run', { phase: 'last-schedule', id: 'tick' }, bound);
    warnedDown = false;
  } catch (e) {
    // 설치 필요 · 꺼짐(NOT_INSTALLED)은 알리지 않는다 — 기동 때 supervisor 가 한 번 알렸고, 연결도 하지 않았다(mode.js)
    if (!warnedDown && e?.code !== NOT_INSTALLED && UNAVAILABLE_CODES.includes(e?.code)) { warnedDown = true; console.warn(`[ossec] 보안 서비스 응답 없음 — 주기 점검을 건너뜁니다(${e.code})`); }
    return null;
  }
  // 슬롯은 포탈 시각(PORTAL_TZ_OFFSET_MIN — 기본 한국 시각) — 다른 예약 기능과 같은 시계(util/dayKey.js). 540 을 박지 않는다.
  if (!scheduleDue(cfg, { now, lastScheduledAt: last?.started ?? null, tzOffsetMin: DAY_OFFSET_MIN })) return null;
  const r = await startRun({ trigger: 'schedule', actor: '주기 점검', expectMode: mode });
  return r.ok ? r.runId : null;
}
export function startOssecScheduler() {
  if (timer) return;
  timer = setInterval(() => { ossecTick().catch(() => {}); }, 5 * 60_000);
  timer.unref?.();
}

/** 시험 전용. */
export function _resetRunnerForTest() { state.running = null; state.starting = false; state.last = null; warnedDown = false; }

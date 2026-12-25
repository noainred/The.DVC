/**
 * cvp/poller.js — CloudVision(CVP) 주기 수집(v2.608).
 * 이 노드 몫 CVP(registry.serversForThisNode — 중앙: agent 없음 · 엣지: 자기 이름)를 읽어 DB 에 적재한다.
 *
 * 폴러 규약(루트 CLAUDE.md — 전부 지킨다):
 *  - **재진입 가드**(수동 실행과 공유) · **동시성 제한**(settings.concurrency, 기본 2 — CVP 한 대가 장비 수백 대를 대신 답하므로 작게)
 *  - **CVP 당 시한이 세션을 실제로 끊는다**(withDeadline + signal — v2.417). 세션 예산은 시한보다 10초 작게(v2.528).
 *  - startAdaptiveTimer + 설정 변경 리스너(주기를 바꾸면 즉시 재무장 — v2.409) · **기본 꺼짐**
 *  - **인증 실패(401/403)는 주기 수집만 멈춘다**(util/authGuard — `cvp-auth-stops.json`). 수동 실행은 막지 않고,
 *    자격증명(토큰/비밀번호)이 바뀌면 자동 재개. 조용히 멈추지 않는다(상태의 authStopped 가 말한다).
 *  - 표본 시각은 **그 장비의 카운터를 실제로 읽은 시각**(v2.550.3 — 주기 시작 시각이 아니다).
 *  - 누적 카운터 이전값은 인메모리 — 재시작 뒤 첫 주기는 처리량이 null(첫 표본). 대상에서 빠진 CVP 의 상태는 매 주기 정리한다.
 *  - prune 스로틀 `(++tick % N) === 0`(v2.453 — 기동 첫 틱에 돌지 않게).
 */
import { config, clampIntervalMs } from '../config.js';
import { startAdaptiveTimer } from '../util/adaptiveTimer.js';
import { withDeadline } from '../util/deadline.js';
import { authStopLogText, authStopView, isMovedStop } from '../util/authGuard.js';
import { cvpAuthGuard } from './authGuard.js';
import { poolSettled } from '../util/pool.js';
import { createChangeLogger } from '../util/logThrottle.js';
import { serversForThisNode, getServerWithSecret, registryLoadError } from './registry.js';
import { loadSettings, onSettingsChange, cvpSettingsLoadError, LIMITS as CVP_LIMITS } from './settings.js';
import { collectCvp, testCvp } from './client.js';
import { portDelta, cpuPctFromCounters } from './parse.js';
import * as db from './db.js';
/*
 * 전체 점검 25회차 F-2(재현): 설정 파일이 손상되면 loadSettings 가 기본값(원시 7일 · 일 롤업 730일)을 돌려주고, 폴러는 꺼진 분기에서도
 *   매 틱 그 값으로 정리해 관리자가 90일 · 3650일로 둔 이력(중앙은 엣지가 보낸 행까지)을 지웠다. 못 읽은 동안은 정리를 보류한다
 *   (스토리지 23회차 S-3 · SAN 24회차 #4 와 같은 판단 — 형제 pduSanRoutes 는 이미 상한으로 막았다).
 */
let _pruneHoldWarned = false;
function prunePerSettings(settings) {
  let le = null;
  try { le = cvpSettingsLoadError(); } catch { le = { reason: '판정 실패' }; }
  if (le) {
    // 27회차 반증 D-4: 보류(무한 증가) 대신 설정 상한(최대 보존)으로 정리 — 관리자가 둘 수 있었던 어떤 값보다 오래된 것만
    if (!_pruneHoldWarned) { _pruneHoldWarned = true; console.warn(`[cvp] 설정 파일을 읽지 못해 보존 정리를 설정 상한(최대 보존)으로만 합니다(기본값으로 지우지 않음) — ${String(le.reason || '').slice(0, 160)}`); }
    db.maybePrune({ ...settings, rawRetentionDays: CVP_LIMITS.rawRetentionDays.max, dailyRetentionDays: CVP_LIMITS.dailyRetentionDays.max }).catch(() => {});
    return;
  }
  _pruneHoldWarned = false;
  db.maybePrune(settings).catch(() => {});
}
import { putStatus, getStatus, keepOnly } from './store.js';
import { scheduleCvpFaultScan } from './faultScan.js'; // v2.640: 중앙 직접 수집 뒤 장애 전이 판정(디바운스)
import { isMockMode } from '../mock/demo/flags.js';            // v2.708 데모(mock 전용)
import { demoCvpCollect, ensureCvpDemo, isDemoId, cvpDemoActive, demoEndpoints } from '../mock/demo/cvp.js';
import { store } from '../store.js';
import { datacenterOfVcenter } from '../datacenter/store.js';
import { pickEndpointMacs, noteVmHosts } from './endpoint.js';   // v2.935(C-③) EndpointLocation
import { normMac } from './parse.js';

export { cvpAuthGuard };
import { PARTS_EVERY_MS } from './faults.js'; // v2.680: 장애 판정의 부품 신선도와 같은 값(한 벌)
const warnLog = createChangeLogger({ windowMs: 10 * 60_000, maxKeys: 256 });

/** 정지 판정용 자격증명 모양(평문은 지문 계산에만 — util/credFingerprint). 토큰 모드는 토큰이 '비밀번호' 다. host 는 고치기 전 접속처의 사본을 가리는 데만 쓴다(authGuard.js). */
export const credOf = (s) => ({
  id: s?.id,
  host: s?.host,
  username: s?.authMode === 'password' ? String(s?.username || '') : '(token)',
  password: s?.authMode === 'password' ? String(s?.password || '') : String(s?.token || ''),
});

/** 이 결과를 낸 접속처 · 방식 · 계정 · 비밀이 지금 등록부의 것인가 — 못 읽으면 모르므로 아니다. */
function isCurrentServer(s) { if (registryLoadError()) return false; const r = getServerWithSecret(s?.id); if (!r || String(r.host ?? '') !== String(s.host ?? '')) return false; const a = credOf(r); const b = credOf(s); return a.username === b.username && a.password === b.password; }
/** 로그인 **결과**를 정지 기록에 적을 때 넘기는 대상 — 옛 값으로 시작한 주기가 늦게 끝나 새 값의 정지를 풀거나 덮지 않게(util/authGuard.js notMine · 재현). 읽기에는 credOf 만 있으면 된다. */
export const cvpResultDev = (s) => ({ ...credOf(s), isCurrent: () => isCurrentServer(s) });

let _timer = null;
let _busy = false;
let _last = { at: 0 };
const _inFlight = new Map();
const _prevCounters = new Map(); // `${cvpId}|${deviceKey}|${port}` → { at, c }
const _prevCpu = new Map();      // v2.641: `${cvpId}|${deviceKey}` → { busy, total, at } (누적 CPU 카운터 — 첫 표본은 null · v2.731 A2-04: 표본 시각 at)
const _prefer = new Map();       // cvpId → Map(kind → 경로 후보)
const _partsAt = new Map();      // cvpId → 마지막 부품 조회 시각
// v2.966: 위치(EndpointLocation) 조회 시각 — 부품 주기와 따로 센다. 예전에는 부품 주기에 묶여 기동 직후 첫 주기(vCenter 첫 수집 전 —
//   인벤토리가 비어 묻는 MAC 0개)를 '했다' 로 쳐서 다음 부품 주기(기본 30분)까지 위치 칸이 비었다.
const _epAt = new Map();
// v2.649: 포트 설명은 부품 주기에만 읽는다 — 사이 주기에는 직전에 읽은 설명을 채워 push 해시가 30분마다 뒤집히지 않게 한다(재시작 직후는 DB 가 COALESCE 로 유지).
const _descs = new Map();        // cvpId → Map(deviceKey → Map(port → 설명))
const _zeroSince = new Map();    // cvpId → 인벤토리가 처음 0대로 온 시각(COL2611-05 prune 보류)
/** 장비가 있던 CVP 가 갑자기 0대를 주면 이 시간 동안 장비 행을 지우지 않는다(빈 200·스트림 조기 종료 대비 — 보류에는 반드시 시한, v2.601). */
export const ZERO_PRUNE_HOLD_MS = clampIntervalMs(Number(process.env.CVP_ZERO_PRUNE_HOLD_MS) || 60 * 60_000, 60 * 60_000, 5 * 60_000);

export const pollMs = () => loadSettings().intervalMs;

/**
 * 장비의 포트에 처리량·사용률·오류 델타를 채운다(제자리). 카운터를 못 읽었으면 전부 null.
 * slackMs(COL2611-08): 간격 한계에 더할 직전 실행 소요 — 적응 타이머는 실행이 끝난 뒤 재무장하므로 두 표본 간격은
 *   주기 + 실행 시간이다(v2.599 베어메탈 규약과 같다). 없으면 예전처럼 주기×3.
 */
/**
 * v2.641 ③: 장비 CPU·메모리 값을 레코드 필드로 옮긴다(제자리). CPU 가 누적 카운터면 이전 표본과의 차이로 사용률을 계산한다
 *   (첫 표본·리셋은 null — 0% 가 아니다). 못 읽었으면 전부 null.
 * v2.731 A2-04: 이전 표본에 **시각(at = CPU 를 읽은 시각 sysAt)** 을 함께 두고, 간격이 포트 처리량(applyDeltas → portDelta)과 같은
 *   한계(주기 × 3 + 직전 실행 소요)를 넘으면 그 주기는 null 이다(스트리밍이 끊겼다 돌아온 장비의 첫 표본이 '몇 시간 평균' 을 지금 값처럼
 *   적재하지 않게). 이번 표본은 언제나 새 기준이 된다. opts 를 주지 않으면 지금 설정의 수집 주기를 쓴다.
 * @param {{intervalMs?:number, slackMs?:number}} [opts]
 */
export function applySys(cvpId, dev, prevMap = _prevCpu, opts = {}) {
  const k = `${cvpId}|${dev.key}`;
  let cpu = null;
  if (dev.cpu && dev.cpu.pct != null) cpu = dev.cpu.pct;
  else if (dev.cpu && dev.cpu.counters) {
    const at = typeof dev.sysAt === 'number' && Number.isFinite(dev.sysAt) ? dev.sysAt : Date.now(); // CPU 를 읽은 시각(client.js) — 없으면 지금
    const cur = { ...dev.cpu.counters, at };
    const intervalMs = opts?.intervalMs ?? pollMs();
    cpu = cpuPctFromCounters(prevMap.get(k) || null, cur, { intervalMs, slackMs: opts?.slackMs ?? 0 });
    prevMap.set(k, cur);
  }
  dev.cpuPct = cpu;
  dev.memPct = dev.mem ? dev.mem.pct : null;
  dev.memTotal = dev.mem ? dev.mem.total : null;
  if (dev.cpuPct == null && dev.memPct == null) dev.sysAt = null;
  delete dev.cpu; delete dev.mem;
}

export function applyDeltas(cvpId, dev, intervalMs, prevMap = _prevCounters, slackMs = 0) {
  if (!Array.isArray(dev.ports)) return;
  const at = dev.countersAt;
  for (const p of dev.ports) {
    const k = `${cvpId}|${dev.key}|${p.name}`;
    const c = dev.counters instanceof Map ? dev.counters.get(p.name) : null;
    if (!c || at == null) { Object.assign(p, { inBps: null, outBps: null, inUtil: null, outUtil: null, inErr: null, outErr: null, inDrop: null, outDrop: null, spanMs: null }); continue; }
    const d = portDelta(prevMap.get(k) || null, { at, c }, p.speedBps, intervalMs, slackMs);
    Object.assign(p, { inBps: d.inBps, outBps: d.outBps, inUtil: d.inUtil, outUtil: d.outUtil, inErr: d.inErr, outErr: d.outErr, inDrop: d.inDrop, outDrop: d.outDrop, spanMs: d.spanMs });
    prevMap.set(k, { at, c });
  }
}

/**
 * v2.935(C-③): 이번 부품 주기에 EndpointLocation 으로 물을 MAC — 이 CVP 법인(datacenterId)의 vCenter 호스트 NIC · 최근 이동 VM · 나머지 VM 순환.
 *   법인 미지정 CVP 는 이 노드 스냅샷 전체(엣지는 자기 법인 vCenter 만 가진다). 설정에서 끄면 null.
 */
/** 인벤토리가 준비됐는가 — 호스트 · VM 이 하나라도 있으면(기동 직후 vCenter 첫 수집 전에는 둘 다 비어 있다). */
export const inventoryReady = (snap) => (Array.isArray(snap?.hosts) && snap.hosts.length > 0) || (Array.isArray(snap?.vms) && snap.vms.length > 0);
export async function endpointMacsFor(srv, settings, { now = Date.now(), snap = null } = {}) {
  if (settings?.endpointScan === false) return null;
  const s = snap || store.get?.() || {};
  // v2.935 반증 H-1: 법인 할당표(datacenters.json)는 중앙에만 있다 — 엣지에서는 모든 vCenter 가 '' 로 읽혀 묻는 MAC 이 0개였다.
  //   엣지는 자기 법인 vCenter 만 수집하므로(법인 · vCenter 1:1) 엣지에서는 법인 필터를 건너뛴다.
  const dc = config.agent?.centralUrl ? '' : String(srv?.datacenterId || '');
  // v3.80(2026-12-04 멈춤 프로파일 기동 74.5초 — 데모 VM 5,850 · 호스트 658): 법인 판정을 항목마다 datacenterOfVcenter 로 하면 부를 때마다 datacenters.json 을
  //   statSync 했다(주기마다 약 6,500번 · 21ms). vCenter 별로 한 번만 묻는다(같은 함수 · 같은 판정 — 이 호출 안에서는 await 전에 다 쓴다).
  const corpOf = new Map();
  const inCorp = (vcId) => {
    if (!dc) return true;
    const k = String(vcId ?? '');
    if (!corpOf.has(k)) corpOf.set(k, String(datacenterOfVcenter(vcId) || '') === dc);
    return corpOf.get(k);
  };
  const allVms = Array.isArray(s.vms) ? s.vms : [];
  const moved = noteVmHosts(allVms.map((v) => ({ id: v.id, host: `${v.vcenterId}|${v.host}` })), { now });
  const ok = (m) => (m && m.length === 12 ? m : null);
  const hostMacs = (s.hosts || []).filter((h) => inCorp(h.vcenterId)).flatMap((h) => (Array.isArray(h.nics) ? h.nics : []).map((n) => ok(normMac(n?.mac)))).filter(Boolean);
  const vms = allVms.filter((v) => inCorp(v.vcenterId));
  const macsOf = (v) => (Array.isArray(v?.dev?.nics) ? v.dev.nics : []).map((n) => ok(normMac(n?.mac))).filter(Boolean);
  const askedAt = await db.epMetaFor(db.LOCAL_AGENT, srv.id).catch(() => new Map());
  return pickEndpointMacs({ hostMacs, movedVmMacs: vms.filter((v) => moved.has(v.id)).flatMap(macsOf), vmMacs: vms.flatMap(macsOf), askedAt },
    { now, max: settings?.endpointPerCycle ?? 200, staleMs: PARTS_EVERY_MS });
}

async function collectOne(srv, { periodic, settings, forceParts, slackMs = 0 }) {
  const full = getServerWithSecret(srv.id) || srv;
  // v2.708: 데모 CVP(mock-)는 접속하지 않고 합성 결과를 쓴다(인증 정지 판정도 하지 않는다). 사람이 등록한 CVP 는 mock 모드라도 예전 그대로.
  const demo = isMockMode() && isDemoId(full.id);
  if (periodic && !demo) {
    const stop = cvpAuthGuard.authStopFor(credOf(full));
    if (isMovedStop(stop)) return 'moved';   // 기다리는 사이 등록부에서 빠진 CVP — 멈춘 것이 아니다(상태를 되살리지 않는다)
    if (stop) {
      const prev = getStatus(full.id);
      putStatus(full.id, { ...(prev || {}), ok: false, name: full.name, authStopped: authStopView(stop), error: prev?.error || `인증 실패로 주기 수집을 멈췄습니다 — ${stop.reason}` });
      return 'stopped';
    }
  }
  const t0 = Date.now();
  _inFlight.set(full.id, { id: full.id, name: full.name || full.id, at: t0 });
  const prefer = _prefer.get(full.id) || new Map();
  _prefer.set(full.id, prefer);
  const partsDue = forceParts || !(_partsAt.get(full.id) > t0 - PARTS_EVERY_MS);
  const timeout = settings.deviceTimeoutMs;
  try {
    let r;
    // v2.935(C-③) · v2.966: 위치 조회는 자기 시각으로 — 인벤토리가 아직 비었으면(기동 직후) 묻지도 소모하지도 않고 다음 폴링에 다시 본다.
    const epDue = forceParts || !(_epAt.get(full.id) > t0 - PARTS_EVERY_MS);
    const snap = store.get?.() || {};
    const invReady = inventoryReady(snap);
    const epMacs = epDue && invReady ? await endpointMacsFor(full, settings, { snap }).catch(() => null) : null;
    try {
      r = demo ? await demoCvpCollect(full, { now: Date.now(), optics: { warnDbm: settings.xcvrRxWarnDbm, faultDbm: settings.xcvrRxFaultDbm } })
        : await withDeadline(timeout, (signal) => collectCvp(full, { signal, budgetMs: Math.max(20_000, timeout - 10_000), partsDue, prefer, optics: { warnDbm: settings.xcvrRxWarnDbm, faultDbm: settings.xcvrRxFaultDbm }, epMacs }), 'CVP 수집 시한 초과');
      if (demo && epMacs?.length && r?.ok) r.endpoints = demoEndpoints(epMacs, Date.now());
    } catch (e) {
      const auth = !!e?.authFailed;
      const msg = e?.message || String(e);
      let authStopped = null;
      if (auth) {
        const rec = cvpAuthGuard.markAuthStopped(full.id, cvpResultDev(full), msg);
        authStopped = authStopView(rec);
        console.warn(`[cvp] ${full.name || full.id}: ${authStopLogText(rec, '토큰·비밀번호를')}`);
      } else if (warnLog(full.id, msg)) console.warn(`[cvp] ${full.name || full.id}: 수집 실패 — ${msg}`);
      const prev = getStatus(full.id);
      putStatus(full.id, { name: full.name, ok: false, collectedAt: prev?.collectedAt ?? null, lastAttemptAt: Date.now(), durationMs: Date.now() - t0,
        deviceCount: prev?.deviceCount ?? null, error: msg, authStopped, usedPaths: prev?.usedPaths || {}, missing: prev?.missing || {}, seenFields: prev?.seenFields || {}, truncated: prev?.truncated || null,
        ...(prev?.samples ? { samples: prev.samples } : {}) }); // v2.640 ②: 시한·로그인 실패로 던진 주기에는 직전 표본을 유지(진단 근거를 지우지 않는다)
      return 'failed';
    }
    if (!r.ok) {
      if (warnLog(full.id, r.error)) console.warn(`[cvp] ${full.name || full.id}: ${r.error}`);
      const prev = getStatus(full.id);
      putStatus(full.id, { name: full.name, ok: false, collectedAt: prev?.collectedAt ?? null, lastAttemptAt: Date.now(), durationMs: Date.now() - t0,
        deviceCount: prev?.deviceCount ?? null, error: r.error, authStopped: null, usedPaths: r.usedPaths, missing: r.missing, seenFields: r.seenFields, truncated: r.truncated,
        ...(r.samples ? { samples: r.samples } : {}) }); // v2.640: 실패해도 원문 표본(오류 본문)은 진단 근거다
      cvpAuthGuard.clearAuthStop(full.id, { dev: cvpResultDev(full) }); // 로그인은 됐다 — 자격증명 문제가 아니다
      return 'failed';
    }
    cvpAuthGuard.clearAuthStop(full.id, { dev: cvpResultDev(full) });
    // v2.611(TIM2611-01): 부품을 **실제로 읽은 장비가 있을 때만** '부품 조회 시각' 을 올린다 — 예산·시한에 걸려 아무 장비도 못 읽은
    //   주기를 '읽었다' 로 적으면 다음 30분 동안 부품을 다시 보지 않고 화면은 partsRead 를 참으로 말한다.
    // v2.935 반증 L-8: 위치 조회를 멈춘 · 건너뛴 사유를 콘솔에도 남긴다(무음 금지 — 같은 사유는 warnLog 가 묶는다).
    if (r.endpoints?.stopped) {
      const why = { budget: '수집 예산을 부품 단계가 다 써서 건너뜀', auth: '401 · 403 이 이어져 멈춤(자격증명 · 권한 확인)', conn: '연결 실패가 이어져 멈춤' }[r.endpoints.stopped] || r.endpoints.stopped;
      if (warnLog(`${full.id}:ep`, why)) console.warn(`[cvp] ${full.name || full.id}: EndpointLocation 위치 조회 — ${why} · 못 물은 MAC ${r.endpoints.cut || 0}개`);
    }
    const partsReadNow = partsDue && r.devices.some((d) => Array.isArray(d.parts));
    /*
     * v2.612 RECENT2612-01: 조회 시각은 **시도했으면** 올린다(경로가 전부 404 인 CVP 도 시도다). 예전에는 읽었을 때만 올려 파트 경로가
     *   없는 CVP 에 매 주기 4종 × 장비 수만큼 헛조회를 보냈다. '이번 차례에 못 읽음' 표시(partsDueUnread)는 **예산·시한 때문에
     *   시도조차 못 한 장비**가 있을 때만 — 그때만 원인이 확인된 것이다(전부 실패는 missing 의 사유가 말한다).
     */
    const partsAttemptedNow = partsDue && r.devices.some((d) => d.partsAttempted === true);
    if (partsReadNow || partsAttemptedNow) _partsAt.set(full.id, t0);
    // v2.966: 위치 조회 시각 — 대상을 골랐을 때만(설정 꺼짐 · 고르기 실패는 null). 부품 단계가 예산을 다 써서 건너뛴 주기는 소모하지 않는다
    //   (다음 폴링은 부품 주기가 아니라 예산이 남는다). 인증 · 연결 멈춤은 소모한다(매 폴링 재시도로 두드리지 않게).
    if (Array.isArray(epMacs) && r.endpoints?.stopped !== 'budget') _epAt.set(full.id, t0);
    const partsNotTried = partsDue ? r.devices.filter((d) => d.partsAttempted !== true && d.streaming !== false
      && ['budget', 'budget-partial', 'aborted', 'pending', 'ok', 'failed'].includes(d.telemetry) && d.parts === undefined).length : 0;
    const readAt = Date.now();
    const descMap = _descs.get(full.id) || new Map();
    _descs.set(full.id, descMap);
    for (const d of r.devices) {
      fillDescs(descMap, d);
      if (!r.demo) applyDeltas(full.id, d, settings.intervalMs, _prevCounters, slackMs); // 데모는 처리량을 합성 값으로 바로 싣는다
      applySys(full.id, d, _prevCpu, { intervalMs: settings.intervalMs, slackMs }); // v2.731 A2-04: 포트와 같은 간격 한계
      d.ts = d.countersAt ?? readAt;
      delete d.counters;
    }
    // v2.611(TIM2611-05): 인벤토리를 온전히 읽었으면 사라진 장비의 이전 카운터를 인메모리에서도 지운다(누수 — v2.550.3).
    if (r.inventoryComplete) {
      const liveDev = new Set(r.devices.map((d) => `${full.id}|${d.key}|`));
      const pre = `${full.id}|`;
      for (const k of [..._prevCpu.keys()]) if (k.startsWith(pre) && !liveDev.has(`${k}|`)) _prevCpu.delete(k);
      for (const k of [...descMap.keys()]) if (!liveDev.has(`${full.id}|${k}|`)) descMap.delete(k);
      for (const k of [..._prevCounters.keys()]) {
        if (!k.startsWith(pre)) continue;
        const dk = k.slice(0, k.indexOf('|', pre.length) + 1);
        if (!liveDev.has(dk)) _prevCounters.delete(k);
      }
    }
    // v2.611(COL2611-05): 장비가 있던 CVP 가 0대를 주면 prune 을 시한 동안 보류한다(엣지 push 도 DB 행이 남아 있으므로 0대로 가지 않는다).
    let pruneHeld = null;
    if (r.inventoryComplete && r.devices.length === 0) {
      const had = await db.deviceCount(db.LOCAL_AGENT, full.id).catch(() => null);
      if (had > 0) {
        const since = _zeroSince.get(full.id) ?? readAt;
        _zeroSince.set(full.id, since);
        if (readAt - since < ZERO_PRUNE_HOLD_MS) {
          pruneHeld = { since, untilMs: since + ZERO_PRUNE_HOLD_MS, had, reason: `직전 ${had}대가 있던 CVP 가 0대를 보고했습니다 — 빈 응답일 수 있어 ${Math.round(ZERO_PRUNE_HOLD_MS / 60_000)}분 동안 장비 목록을 지우지 않습니다` };
          if (warnLog(`${full.id}|zero`, 'held')) console.warn(`[cvp] ${full.name || full.id}: ${pruneHeld.reason}`);
        }
      }
    } else _zeroSince.delete(full.id);
    let saved = null;
    try {
      saved = await db.saveDevices({ agent: db.LOCAL_AGENT, cvpId: full.id, devices: r.devices, samples: true });
      if (r.inventoryComplete && !pruneHeld) { await db.pruneDevices(db.LOCAL_AGENT, { [full.id]: r.devices.map((d) => d.key) }); _zeroSince.delete(full.id); }
      // v2.641 ④: CVP 이벤트(읽었을 때만 — 못 읽은 주기에 빈 목록으로 지우지 않는다. 이벤트는 upsert 라 지우는 경로가 보존 정리뿐이다).
      if (r.events && Array.isArray(r.events.list)) await db.saveEvents(db.LOCAL_AGENT, full.id, r.events.list, { now: readAt });
      // v2.924(SAN·CVP 설계 B-②): LLDP 이웃 · MAC 테이블 — 부품 주기에 시도한 장비만(배열 = 바꿈 · null = 실패 시각만 · undefined = 건드리지 않음).
      const l2Items = r.devices.filter((d) => d.lldp !== undefined || d.fdb !== undefined)
        .map((d) => ({ key: d.key, ts: d.l2At ?? readAt, fdb: d.fdb, lldp: d.lldp, fdbMeta: d.fdbMeta, lldpTruncated: d.lldpTruncated, lldpPartial: d.lldpPartial === true }));
      if (l2Items.length) await db.saveL2(db.LOCAL_AGENT, full.id, l2Items);
      // v3.62 ⑭: 인터페이스 IP · 경로 표 · ARP — 부품 주기에 시도한 장비만(같은 규약 — 배열 = 바꿈 · null = 실패 시각만).
      const l3Items = r.devices.filter((d) => d.l3).map((d) => ({ key: d.key, hostname: d.hostname, ts: d.l3At ?? readAt, ...d.l3 }));
      if (l3Items.length) await (await import('./l3/store.js')).saveL3(db.LOCAL_AGENT, full.id, l3Items);
      // v2.935(C-③): EndpointLocation 결과(이번 주기에 물은 MAC 만 — 오류 · 미지원은 위치를 지우지 않고 메타만).
      if (r.endpoints?.results?.length) await db.saveEndpoints(db.LOCAL_AGENT, full.id, r.endpoints.results);
    } catch (e) { saved = { error: e.message }; console.warn(`[cvp] ${full.name || full.id}: DB 적재 실패 — ${e.message}`); }
    putStatus(full.id, {
      name: full.name, ok: true, collectedAt: readAt, lastAttemptAt: readAt, durationMs: readAt - t0, deviceCount: r.devices.length,
      error: null, authStopped: null, usedPaths: r.usedPaths, missing: r.missing, seenFields: r.seenFields, truncated: r.truncated,
      cvpVersion: r.cvpVersion, partsRead: partsReadNow, ...(partsNotTried > 0 ? { partsDueUnread: true, partsNotTried } : {}),
      ...(pruneHeld ? { pruneHeld } : {}),
      // v2.935(C-③): EndpointLocation 이번 주기 — 물은 수 · 위치 있음 · 없음 · 오류 · 미지원 · 예산으로 못 물은 수(부품 주기가 아니면 직전 값을 그대로 싣는다)
      ...(r.endpoints ? { endpoints: { at: readAt, asked: r.endpoints.results.length, ok: r.endpoints.results.filter((x) => x.status === 'ok').length, stopped: r.endpoints.stopped || null,
        none: r.endpoints.results.filter((x) => x.status === 'none').length, errors: r.endpoints.results.filter((x) => x.status === 'error').length,
        unsupported: !!r.endpoints.unsupported, cut: r.endpoints.cut || 0 } } : (getStatus(full.id)?.endpoints ? { endpoints: getStatus(full.id).endpoints } : {})),
      ...(saved?.unavailable ? { dbUnavailable: true } : {}), ...(saved?.error ? { dbError: saved.error } : {}),
      ...(r.samples ? { samples: r.samples } : {}), // v2.640(② 진단): 종류별 원문 표본(첫 성공 응답 앞 4KB) — 관리자 화면만 본다
      // v2.641: 경로 탐색 표본(부품 주기마다 갱신 — 없으면 직전 것을 유지한다: 진단 근거를 30분마다 지우지 않게)
      ...(r.probes ? { probes: r.probes } : getStatus(full.id)?.probes ? { probes: getStatus(full.id).probes } : {}),
      // v2.641 ④: 이벤트 요약(읽었을 때만 — 못 읽으면 null 이고 화면이 '이벤트를 읽지 못함' 이라 말한다)
      events: r.events ? { bySeverity: r.events.bySeverity, total: r.events.total, truncated: r.events.truncated, capped: r.events.capped, at: r.events.at } : null,
    });
    // v2.640(③): 중앙 직접 수집분이 DB 에 들어갔으면 장애 전이 판정을 예약한다(엣지는 판정하지 않는다 — 중앙 push 수신이 예약한다).
    if (!config.agent.centralUrl && saved && !saved.unavailable && !saved.error) scheduleCvpFaultScan('poll');
    return 'ok';
  } finally { _inFlight.delete(full.id); }
}

/**
 * @param {{ manual?:boolean, only?:string[]|null, trigger?:string }} [opts] manual — 사람이 누른 실행(꺼져 있어도, 인증 정지여도 1회 시도).
 */
/**
 * v2.649: 포트 설명 캐시(순수에 가깝다 — 테스트 고정). 이번에 설명을 읽었으면(descsAt) 캐시를 갱신하고, 못 읽었으면(desc null) 캐시 값을 채운다.
 *   캐시에도 없으면 null 그대로 — 저장소가 직전 값을 유지한다('' 로 채우면 설명을 지운 것이 된다).
 */
export function fillDescs(descMap, d) {
  if (!d || !Array.isArray(d.ports)) return;
  if (d.descsAt != null) {
    const m = new Map();
    for (const p of d.ports) if (p && p.desc != null) m.set(p.name, p.desc);
    descMap.set(d.key, m);
    return;
  }
  const m = descMap.get(d.key);
  if (!m) return;
  for (const p of d.ports) if (p && p.desc == null && m.has(p.name)) p.desc = m.get(p.name);
}

export async function pollCvpOnce({ manual = false, only = null, demoOnly = false, trigger = manual ? 'manual' : 'timer' } = {}) {
  const settings = loadSettings();
  // v2.708: mock 모드는 등록부가 비어 있으면 데모 CVP 를 시드한다(한 번만 · 메인 스냅샷이 생긴 뒤). 데모 CVP 가 있으면 꺼져 있어도 켜진 것처럼.
  if (isMockMode()) { try { await ensureCvpDemo(); } catch (e) { console.warn(`[cvp] 데모 시드 실패: ${e.message}`); } }
  if (!settings.enabled && !cvpDemoActive(serversForThisNode()) && !manual) {
    // v2.611(DB2611-05·RECENT2611-07): 보존 정리는 수집 켜짐과 무관하게 돈다 — 중앙은 꺼져 있어도 엣지 push 를 적재하고
    //   (CVP_SETTINGS_LOCAL=1 엣지·꺼진 상태의 수동 요청), 꺼진 뒤 남은 행도 보존일은 지켜야 한다(guestdisk/poller.js 와 같은 규약).
    prunePerSettings(settings);
    return { ok: false, skipped: true, reason: 'CVP 수집이 꺼져 있습니다(설정 › CVP 수집)' };
  }
  if (_busy) return { ok: false, busy: true, reason: '이전 수집 진행 중(겹침 방지)' };
  _busy = true;
  const t0 = Date.now();
  try {
    // v2.708: live 는 데모(mock-) 서버에 접속하지 않는다.
    const all = isMockMode() ? serversForThisNode() : serversForThisNode().filter((s) => !isDemoId(s.id));
    const ids = Array.isArray(only) ? new Set(only.map(String)) : null;
    // v2.719(감사 R1-06): 저장 설정은 꺼져 있는데 데모 CVP 때문에 켜진 것처럼 도는 주기, 그리고 데모 계정의 수동 실행
    //   (`demoOnly`)은 **데모(mock-) 서버만** 수집한다 — 사람이 등록한 CVP 에 실제 로그인하지 않게. 저장 설정이 켜진
    //   주기·관리자 수동 실행은 예전 그대로다. 뺀 개수는 `skippedNonDemo` 로 밝힌다.
    const demoScope = demoOnly || (isMockMode() && !settings.enabled && !manual);
    const picked = ids ? all.filter((s) => ids.has(String(s.id))) : all;
    const servers = demoScope ? picked.filter((s) => isDemoId(s.id)) : picked;
    const skippedNonDemo = picked.length - servers.length;
    if (!ids) {
      // 대상에서 빠진 CVP 의 인메모리 상태·이전 카운터를 정리한다(누수 + 몇 시간 전 카운터와 비교하는 거짓 방지 — v2.550.3).
      const live = new Set(all.map((s) => String(s.id)));
      keepOnly(live);
      for (const k of [..._prevCounters.keys()]) if (!live.has(k.split('|')[0])) _prevCounters.delete(k);
      for (const k of [..._prevCpu.keys()]) if (!live.has(k.split('|')[0])) _prevCpu.delete(k);
      for (const m of [_prefer, _partsAt, _epAt, _zeroSince, _descs]) for (const k of [...m.keys()]) if (!live.has(k)) m.delete(k);
      try { await db.pruneDevices(db.LOCAL_AGENT, {}, { cvpIds: [...live] }); } catch { /* DB 불가 — 다음 주기 */ }
    }
    const slackMs = Math.max(0, Number(_last.durationMs) || 0); // 직전 실행 소요(COL2611-08)
    const res = await poolSettled(servers, settings.concurrency, (s) => collectOne(s, { periodic: !manual, settings, forceParts: manual, slackMs }));
    const count = (v) => res.filter((x) => x.status === 'fulfilled' && x.value === v).length;
    const crashed = res.filter((x) => x.status === 'rejected');
    for (const c of crashed) console.warn(`[cvp] 수집 중 예외: ${c.reason?.message || c.reason}`);
    _last = { at: Date.now(), trigger, total: servers.length, collected: count('ok'), failed: count('failed') + crashed.length, authStopped: count('stopped'), ...(count('moved') ? { movedSkipped: count('moved') } : {}), durationMs: Date.now() - t0, ...(demoScope ? { demoOnly: true, skippedNonDemo } : {}) };
    prunePerSettings(settings); // maybePrune 가 실패를 콘솔에 남긴다
    if (config.agent.centralUrl && servers.length) {
      import('./push.js').then((m) => m.pushCvpNow()).catch((e) => console.warn(`[cvp] 수집 뒤 push 실패: ${e.message}`));
    }
    return { ok: true, ..._last };
  } finally { _busy = false; }
}

/** 연결 테스트(저장하지 않는다). */
export async function testServerConnection(server, { timeoutMs = 60_000, maySend = null } = {}) {
  const r = await withDeadline(timeoutMs, (signal) => testCvp(server, { signal, maySend }), '테스트 시한 초과').catch((e) => ({ ok: false, reason: e.message }));
  // 저장 비밀로 한 테스트가 성공하면 정지를 푼다(고쳤는지 확인할 길 — v2.590). 저장하지 않은 후보 값의 성공은 저장된 값의 정지를 풀지 않는다(clearByTest 가 둘을 견준다).
  if (r.ok && server?.id) cvpAuthGuard.clearByTest(credOf(server), credOf(getServerWithSecret(server.id)));
  else if (server?.id) cvpAuthGuard.testFailed(credOf(server));
  return r;
}

export function isPollerBusy() { return _busy; }

export function startCvpPoller() {
  if (_timer) return;
  _timer = startAdaptiveTimer(pollMs, () => pollCvpOnce({ trigger: 'timer' }), { firstDelayMs: 45_000, name: 'CVP 수집', subscribe: onSettingsChange });
}

export function cvpPollerStatus() {
  const s = loadSettings();
  return {
    ..._last, lastRun: _last.at || null, running: _busy, busy: _busy, enabled: s.enabled || cvpDemoActive(serversForThisNode()), intervalMs: s.intervalMs, concurrency: s.concurrency,
    ...(cvpDemoActive(serversForThisNode()) ? { demo: true } : {}),
    inFlight: [..._inFlight.values()], partsEveryMs: PARTS_EVERY_MS,
  };
}

export function _resetForTest() { _busy = false; _last = { at: 0 }; _inFlight.clear(); _prevCounters.clear(); _prevCpu.clear(); _prefer.clear(); _partsAt.clear(); _epAt.clear(); _zeroSince.clear(); }
export const _prevCountersForTest = _prevCounters;

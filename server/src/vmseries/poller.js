/**
 * vmseries/poller.js — 실시간 스파이크 주기 수집(v2.510). 기본 50분(사용자 결정), 설정에서 변경.
 *
 * CLAUDE.md 규약 전부 적용:
 *  - 재진입 가드(폴러 + 수동 실행 공유) — 이전 주기가 안 끝났으면 이번 틱은 건너뛴다.
 *  - 적응형 타이머(startAdaptiveTimer) + 설정 변경 즉시 재무장 — 주기를 모듈 로드 시 굳히지 않는다.
 *  - vCenter 동시 수집 제한(VMSERIES_CONCURRENCY 기본 4 — 응답이 크므로 인벤토리 폴러(8)보다 낮게).
 *  - per-vCenter 데드라인(기본 10분, 상한은 주기보다 짧게) — 느린 1곳이 다음 주기를 막지 않는다.
 *    ⚠ Promise.race 만으로는 SOAP 세션이 계속 돈다(v2.417 교훈) — signal 을 collect 에 넘겨 청크 경계에서
 *    중단시키고, 건별 SOAP 타임아웃(vc.timeoutMs)이 나머지를 끊는다.
 *  - site 위임·mock vCenter 는 건너뛴다(중앙은 직접 SOAP 불가 — 엣지가 push).
 *  - 디스크 여유 가드(VMSERIES_MIN_FREE_GB 기본 5): 부족하면 이번 주기 저장을 건너뛰고 상태에 남긴다 —
 *    포탈 디스크를 채워 다른 DB(ipam·metrics)까지 죽이지 않는다.
 *  - 보존 정리(v2.740 감사 F-07)는 **수집과 분리**한다 — 타이머 틱마다(꺼짐·디스크 가드·수집 실패와 무관) 마지막 정리 뒤 10시간이
 *    지났으면 백그라운드로 돈다. 기동 첫 틱은 피한다(v2.453 규칙 — 보존일을 줄이고 재시작한 직후 첫 틱이 그 차액을 한 번에 지우지 않게).
 *    보존일을 줄인 저장 직후에는 한 번 곧바로 돈다(noteVmSeriesRetentionChange — 설정 라우트·엣지 설정 pull 공용).
 *    예전에는 수집을 끝까지 돈 실행 12번에 1번뿐이라 디스크 여유 부족(가드가 수집 전에 return)·꺼짐·10시간보다 잦은 재시작에서
 *    영영 돌지 않았다 — 화면은 '보존일을 줄이세요' 라고 하는데 줄여도 공간이 비지 않았다.
 *
 * 정직 규약: 한 주기 실패 = 그 vCenter 의 그 구간은 **영구 소실**이다(ESXi 버퍼 60분). 상태 API 가
 * 실패 목록을 그대로 내보내고, 화면의 커버리지가 그 구멍을 '스파이크 0' 이 아니라 '미측정' 으로 그린다.
 */
import { store } from '../store.js';
import { isStopped } from '../security/emergencyStop.js';
import { config, loadVcenterConfig } from '../config.js';
import { isMockVcenter } from '../mock/generator.js';
import { startAdaptiveTimer } from '../util/adaptiveTimer.js';
import { withJob } from '../perf/monitor.js';
import { describeError } from '../util/errors.js';
import { loadVmSeriesSettings, onVmSeriesSettingsChange, vmSeriesSettingsLoadError, VMSERIES_LIMITS } from './settings.js';
import { resolveTargets, vcenterSelected } from './scope.js';
import { collectVcenterSpikes } from './collect.js';
import { commitVmSeries, loadCursors, pruneVmSeries, vmSeriesFreeBytes, setVmSeriesMeta, vmSeriesDiskUsage } from './db.js';
import { pushVmSeriesSlice, vmSeriesPushEnabled } from '../agent/vmSeriesPush.js';
import { poolSettled } from '../util/pool.js'; // v2.579: 동시성 풀 단일 소스
import { numOrNull } from '../util/numOrNull.js';
import { vcAuthGuard, isVcAuthError } from '../vcenter/restClient.js';
import { authStopView } from '../util/authGuard.js';
import { noteVcRejected, vcTurn } from '../vcenter/authStopGate.js';
import { demoOn, isMockMode } from '../mock/demo/flags.js';
import { demoVmSeriesRows } from '../mock/demo/users.js'; // v2.708 데모(mock 에서만)
import { VM_COUNTERS, HOST_COUNTERS } from './counters.js';
import { packMoments } from './spikes.js';
import { envPositive } from '../util/envNumber.js'; // v3.17.6: 양수 env 는 하나로(음수 · Infinity 를 통과시키지 않는다)
import { yieldTurn } from '../util/timeSlice.js';

const CONCURRENCY = Math.max(1, Math.min(8, Number(process.env.VMSERIES_CONCURRENCY) || 4));
// v2.589: 빈 값·'abc' 가 Number() 로 0·NaN 이 되어 디스크 가드가 꺼졌다 — 못 읽으면 기본 5GB(명시적 0 만 '끔').
const MIN_FREE_BYTES = Math.max(0, numOrNull(process.env.VMSERIES_MIN_FREE_GB) ?? 5) * 1024 ** 3;
const PRUNE_EVERY_MS = 10 * 3_600_000;       // 보존 정리 간격(예전 '50분 주기 × 12회' 와 같은 10시간 — 이제 시각 기준)
const FIRST_DELAY_MS = envPositive(process.env.VMSERIES_FIRST_DELAY_MS, 180_000); // 첫 인벤토리 수집이 자리잡은 뒤

let running = false;
let pruneTicks = 0;        // 시간 기준 정리의 타이머 틱 수 — 첫 틱(기동 직후)은 정리하지 않는다
let lastPruneAt = 0;       // 마지막 정리를 **끝낸** 시각(메모리 — 재시작하면 첫 틱 다음 틱에 다시 돈다)
let pruneFlight = null;    // 진행 중인 전체 정리(겹치지 않게 공유)
let pruneAgain = null;     // 진행 중에 보존일이 줄었다 — 끝난 뒤 새 보존일로 한 번 더(사유)
let pruneFlightDays = null; // 진행 중인 정리가 쓰는 보존일
let lastPrune = null;      // { at, reason, days, files, deleted, errors, ms }
let lastResult = null;   // { at, trigger, vcenters, vms, hosts, samples, moments, spikeRows, errors, skipped, ms, paused }
let lastRunTs = 0;
let timer = null;
let stoppedAt = 0;        // 164회차: 마지막 실행 시도가 긴급중단으로 멈춘 시각(다음 실제 수집이 지운다)

export function vmSeriesPollerStatus() {
  const s = loadVmSeriesSettings();
  return { running, lastResult, lastRunTs, intervalMs: s.intervalMin * 60_000, enabled: demoOn(s.enabled), ...(isMockMode() ? { demo: true } : {}), concurrency: CONCURRENCY, minFreeBytes: MIN_FREE_BYTES,
    lastPrune, pruning: !!pruneFlight, pruneEveryMs: PRUNE_EVERY_MS, ...(stoppedAt ? { emergencyStop: true, emergencyStopAt: stoppedAt } : {}) };
}

/**
 * 보존 정리 1회 — 이 노드의 스파이크 DB 파일 전부(엣지 push 로 받은 site vCenter 파일 포함). 진행 중이면 그 약속을 공유한다
 * (파일별 진행 공유는 pruneVmSeries 의 createPruneFlight 가 하고, 여기서는 '전체 한 바퀴' 가 겹치지 않게 한다). 던지지 않는다.
 * 보존일 0 = 무제한이라 아무것도 지우지 않는다. 진행 중에 보존일을 줄인 요청(retention-changed)이 오면 공유만 하지 않고 끝난 뒤
 * 한 번 더 돈다 — 공유만 하면 새 보존일이 다음 정리(10시간 뒤)까지 집행되지 않는다(chunkedPrune createPruneFlight 와 같은 규칙).
 */
export function runVmSeriesPrune(reason = 'manual') {
  if (pruneFlight) {
    if (reason === 'retention-changed' && loadVmSeriesSettings().retentionDays !== pruneFlightDays) pruneAgain = reason;
    return pruneFlight;
  }
  const started = Date.now();
  // 103회차 F21: 설정을 못 읽는 동안(읽기 오류 · 손상)은 기본 보존일로 지우지 않고 저장 상한으로만 정리한다(83 R1 '멈춤에도 상한' · 97 F14 와 같은 모양).
  const days = vmSeriesSettingsLoadError() ? VMSERIES_LIMITS.maxRetentionDays : loadVmSeriesSettings().retentionDays;
  pruneFlightDays = days;
  pruneFlight = (async () => {
    let deleted = 0; let files = 0; const errors = [];
    if (days > 0) {
      for (const u of vmSeriesDiskUsage()) {
        files += 1;
        try { deleted += (await pruneVmSeries(u.vcenterId, days)) || 0; }
        catch (e) { errors.push({ vcenterId: u.vcenterId, error: String(e?.message || e).slice(0, 200) }); }
      }
    }
    lastPruneAt = Date.now();
    lastPrune = { at: lastPruneAt, reason, days, files, deleted, errors, ms: lastPruneAt - started };
    if (deleted > 0 || errors.length) console.log(`[vmseries] 보존 정리(${reason}) — 보존 ${days}일 · 파일 ${files}개 · 삭제 ${deleted}행${errors.length ? ` · 실패 ${errors.length}` : ''}`);
    return lastPrune;
  })().catch((e) => {
    lastPrune = { at: Date.now(), reason, error: String(e?.message || e).slice(0, 200) };
    console.warn(`[vmseries] 보존 정리 실패(${reason}): ${lastPrune.error}`);
    return lastPrune;
  }).finally(() => {
    pruneFlight = null;
    if (pruneAgain) { const r = pruneAgain; pruneAgain = null; runVmSeriesPrune(r); }
  });
  return pruneFlight;
}

/**
 * 타이머 틱의 시간 기준 정리(수집 꺼짐·디스크 가드·수집 실패와 무관). 정리를 시작했으면 그 약속, 아니면 null.
 * 기동 첫 틱은 건너뛴다(v2.453) · 진행 중이면 null(겹치지 않는다) · 마지막 정리 뒤 PRUNE_EVERY_MS 가 지났거나 이번 기동에서 한 번도
 * 정리하지 않았으면 시작한다.
 */
export function vmSeriesScheduledPrune(now = Date.now()) {
  pruneTicks += 1;
  if (pruneTicks === 1 || pruneFlight) return null;
  if (lastPruneAt && now - lastPruneAt < PRUNE_EVERY_MS) return null;
  return runVmSeriesPrune('schedule');
}

/**
 * 보존일이 줄었으면(또는 무제한 → 제한) 곧바로 한 번 정리한다 — 설정 라우트가 저장 뒤 부르고, 그 밖의 저장(엣지 설정 pull 등)은
 * startVmSeriesPoller 가 건 설정 리스너가 부른다. 둘이 겹쳐도 같은 정리를 공유한다(보존일이 같으면 다시 돌지 않는다).
 * 기다리지 않는 백그라운드 작업이다(청크 + 양보). 정리가 돌거나 돌 예정이면 그 약속, 아니면 null.
 */
export function noteVmSeriesRetentionChange(prevDays, nextDays) {
  const p = numOrNull(prevDays); const n = numOrNull(nextDays);
  if (n == null || n <= 0) return null;
  if (p != null && p > 0 && n >= p) return null;
  return runVmSeriesPrune('retention-changed');
}

// v2.579(ARCH-01): 풀 스캐폴드는 util/pool.js 하나다 — 항목별 결과 모양(예전 그대로)만 여기서 입힌다.
async function pool(items, n, fn) {
  return (await poolSettled(items, n, fn)).map((r) => (r.status === 'fulfilled' ? { ok: true, value: r.value } : { ok: false, error: r.reason }));
}

/** 데드라인: 주기의 절반 또는 10분 중 작은 값(다음 주기를 넘기지 않게), 최소 90초. */
function deadlineMs(settings) {
  return Math.max(90_000, Math.min(10 * 60_000, Math.floor((settings.intervalMin * 60_000) / 2)));
}

/** 한 vCenter 수집 + 저장(+ 엣지면 push). */
async function collectOne(vc, snap, settings) {
  const targets = resolveTargets(snap, settings, vc.id);
  if (!targets.vms.length && !targets.hosts.length) return { vcenterId: vc.id, skipped: 'no-targets', vms: 0, hosts: 0 };
  const cursors = await loadCursors(vc.id);
  const ac = new AbortController();
  const dl = deadlineMs(settings);
  const timerId = setTimeout(() => ac.abort(), dl); timerId.unref?.();
  let res;
  try {
    res = await collectVcenterSpikes(vc, targets, settings, cursors, { signal: ac.signal });
  } finally { clearTimeout(timerId); }
  const commit = await commitVmSeries(vc.id, res);
  if (res.historicalInterval) await setVmSeriesMeta(vc.id, 'historicalInterval', { at: Date.now(), intervals: res.historicalInterval });
  await setVmSeriesMeta(vc.id, 'vcenter', { id: vc.id, name: vc.name || vc.id, lastPollAt: Date.now() });
  let pushed = null;
  if (vmSeriesPushEnabled()) {
    try { pushed = await pushVmSeriesSlice(vc, res); }
    catch (e) { pushed = { ok: false, error: e?.message || String(e) }; }
  }
  return { vcenterId: vc.id, vms: res.stats.vms, hosts: res.stats.hosts, targetVms: targets.vms.length, targetHosts: targets.hosts.length, samples: res.stats.samples, moments: res.stats.moments, spikeRows: commit.spikes, commitMs: commit.ms, missing: res.stats.missing, pushed };
}

/** 수집 1회(수동/자동 공용). 진행 중이면 skipped. */
/**
 * v2.708 데모(mock) — vCenter 에 접속하지 않고 스파이크 DB 를 합성으로 채운다(vCenter 마다 VM 20대 + 호스트 2대).
 * 첫 실행은 지난 7일을 백필하고, 이후에는 커서(마지막 적재 시각)부터 지금까지만 덧붙인다.
 * 저장 형식은 실수집과 같다(packMoments·cover·cursor) — 조회(top·local)가 그대로 읽는다. 결과에 `demo:true`.
 */
async function runDemoVmSeries(snap, settings, trigger, started) {
  const now = Date.now();
  const vcIds = (snap.vcenters || []).map((v) => v.id).sort();
  let spikeRows = 0; let moments = 0; let vms = 0; const errors = [];
  for (const vcId of vcIds) {
    await yieldTurn();   // vCenter 마다 양보(첫 실행은 7일 백필)
    try {
      const cursors = await loadCursors(vcId);
      const last = cursors.size ? Math.max(...cursors.values()) : 0;
      const fromTs = last > 0 ? last : now - 7 * 86_400_000;
      if (now - fromTs < 60_000) continue;
      const r = demoVmSeriesRows({
        vcenterId: vcId, vms: (snap.vms || []).filter((v) => v.vcenterId === vcId), hosts: (snap.hosts || []).filter((h) => h.vcenterId === vcId),
        fromTs, toTs: now, vmCols: VM_COUNTERS, hostCols: HOST_COUNTERS, pack: packMoments, thresholds: settings.thresholds,
      });
      // 커서 이후의 시간칸은 이미 센 표본이 있다 — 겹친 첫 시간은 다시 세지 않는다(cover 는 가산).
      const cover = last > 0 ? r.cover.filter((c) => c.h >= Math.floor(last / 3_600_000) * 3_600_000 + 3_600_000) : r.cover;
      const c = await commitVmSeries(vcId, { spikes: r.spikes, cover, cursors: r.cursors });
      if (c?.ok) { spikeRows += r.spikes.length; moments += r.spikes.reduce((a, x) => a + x.n, 0); vms += r.entities; }
      const vc = (snap.vcenters || []).find((v) => v.id === vcId);
      await setVmSeriesMeta(vcId, 'vcenter', { id: vcId, name: vc?.name || vcId, lastPollAt: now, demo: true });
    } catch (e) { errors.push({ vcenterId: vcId, error: String(e?.message || e).slice(0, 200) }); }
  }
  lastRunTs = now;
  lastResult = { at: now, trigger, vcenters: vcIds.length, mock: true, demo: true, errors, skipped: [], ms: Date.now() - started, vms, hosts: 0, samples: null, moments, spikeRows };
  return { ok: errors.length === 0, ...lastResult, note: '데모(mock) 모드 — 합성 스파이크입니다(vCenter 에 접속하지 않았습니다).' };
}

export async function runVmSeriesNow(trigger = 'manual') {
  if (running) return { ok: false, skipped: true, reason: '이미 수집이 진행 중입니다.' };
  // 164회차(결정 6): 긴급중단(2인 승인) 동안은 vCenter 로 나가지 않는다 — store.refresh 와 같은 판정(isStopped) · 수동도 같다(주 폴러의 '지금 수집' 도 멈춘다)
  if (isStopped()) { stoppedAt = Date.now(); return { ok: false, emergencyStop: true, reason: '긴급중단 중이라 수집하지 않았습니다 — 2인 승인으로 해제하면 다음 주기에 다시 수집합니다.' }; }
  stoppedAt = 0;
  running = true;
  const started = Date.now();
  try {
    const settings = loadVmSeriesSettings();
    if (!demoOn(settings.enabled) && trigger !== 'manual') return { ok: false, reason: '수집이 꺼져 있습니다(설정에서 켜세요).' };
    const snap = store.get();
    if (!snap?.vcenters?.length) return { ok: false, reason: '수집된 vCenter 스냅샷이 없습니다(폴링 전).' };
    if (snap.source === 'mock') return await runDemoVmSeries(snap, settings, trigger, started);
    // 디스크 여유 가드 — 부족하면 저장 자체를 건너뛴다(수집만 하고 버리는 낭비도 하지 않는다).
    const free = vmSeriesFreeBytes();
    if (free != null && MIN_FREE_BYTES > 0 && free < MIN_FREE_BYTES) {
      lastRunTs = Date.now();
      lastResult = { at: lastRunTs, trigger, paused: 'disk', freeBytes: free, minFreeBytes: MIN_FREE_BYTES, vcenters: 0, errors: [], skipped: [], ms: 0, vms: 0, hosts: 0, samples: 0, moments: 0, spikeRows: 0 };
      console.warn(`[vmseries] 디스크 여유 ${(free / 1024 ** 3).toFixed(1)}GB < ${(MIN_FREE_BYTES / 1024 ** 3).toFixed(0)}GB — 이번 주기 저장 건너뜀(구간 소실)`);
      return { ok: false, ...lastResult, reason: '디스크 여유 부족 — 저장을 건너뛰었습니다(보존일을 줄이거나 대상을 좁히세요).' };
    }
    const { vcenters } = loadVcenterConfig();
    const skipped = [];
    const vcs = (vcenters || []).filter((vc) => {
      if (vc.enabled === false || vc.maintenance) { skipped.push({ vcenterId: vc.id, why: vc.maintenance ? 'maintenance' : 'disabled' }); return false; }
      if (vc.collectMode === 'site') { skipped.push({ vcenterId: vc.id, why: 'site' }); return false; }     // 엣지가 push
      if (vc.mock === true || isMockVcenter(vc)) { skipped.push({ vcenterId: vc.id, why: 'mock' }); return false; }
      if (!vcenterSelected({ ...settings, enabled: true }, vc.id)) { skipped.push({ vcenterId: vc.id, why: 'not-selected' }); return false; }
      // v2.591(감사 F1): 인벤토리 수집과 같은 계정 — 인증 실패로 멈춰 있으면 주기 수집은 로그인하지 않는다(읽기 전용
      //   조회. 해제는 주 폴러·연결 테스트만). 수동 실행은 막지 않는다. 사유를 skipped 에 싣는다(조용히 빼지 않는다).
      if (trigger !== 'manual') {
        const st = vcAuthGuard.peekAuthStop(vc);
        if (st) { skipped.push({ vcenterId: vc.id, why: 'auth-stopped', authStopped: authStopView(st) }); return false; }
      }
      return true;
    });
    const rejected = new Map();   // vCenter id → 로그인 거부를 적은 결과(noteVcRejected)
    const results = await pool(vcs, CONCURRENCY, (listed) => withJob(`vmseries.collect:${listed.id}`, async () => {
      const turn = vcTurn(listed, { manual: trigger === 'manual' });   // 차례가 온 순간의 등록부로(앞 vCenter 의 수집이 길 수 있다)
      if (!turn.vc) return { vcenterId: listed.id, skipped: turn.why, ...(turn.stop ? { authStopped: authStopView(turn.stop) } : {}) };
      try { return await collectOne(turn.vc, snap, settings); }
      // v2.591: 로그인 거부면 주 폴러와 같은 정지 기록에 시도를 올린다(화면의 시도 횟수가 정직해지게). 접속에 쓴 사본으로, 그 자리에서 — 풀이 다 끝난 뒤면 그 사이 고친 주소의 거부로 적힌다.
      catch (e) { if (isVcAuthError(e)) rejected.set(listed.id, noteVcRejected(turn.vc, describeError(e).message)); throw e; }
    }));
    const errors = []; const per = [];
    let vms = 0; let hosts = 0; let samples = 0; let moments = 0; let spikeRows = 0;
    results.forEach((r, i) => {
      const vc = vcs[i];
      if (!r.ok) {
        const rej = rejected.get(vc.id);
        const d = rej?.error ? { message: rej.error } : describeError(r.error);
        errors.push({ vcenterId: vc.id, error: d.message, hint: d.hint || '', ...(rej?.authStopped ? { authStopped: rej.authStopped } : {}) });
        console.error(`[vmseries] ${vc.id} (${vc.name}) 수집 실패: ${d.message}${d.hint ? ` — ${d.hint}` : ''}`);
        return;
      }
      per.push(r.value);
      if (r.value.skipped) { skipped.push({ vcenterId: vc.id, why: r.value.skipped, ...(r.value.authStopped ? { authStopped: r.value.authStopped } : {}) }); return; }
      vms += r.value.vms; hosts += r.value.hosts; samples += r.value.samples; moments += r.value.moments; spikeRows += r.value.spikeRows;
    });
    // 보존 정리는 여기서 하지 않는다(v2.740 F-07) — 타이머 틱의 vmSeriesScheduledPrune 이 수집과 무관하게 돈다.
    lastRunTs = Date.now();
    lastResult = { at: lastRunTs, trigger, vcenters: per.filter((p) => !p.skipped).length + errors.length, vms, hosts, samples, moments, spikeRows, errors, skipped, per, ms: Date.now() - started, freeBytes: free };
    return { ok: errors.length === 0, ...lastResult };
  } finally {
    running = false;
  }
}

/** 적응형 타이머 기동 — 설정 변경(주기·on/off)은 즉시 재무장된다. */
export function startVmSeriesPoller() {
  if (timer) return;
  const getMs = () => Math.max(60_000, loadVmSeriesSettings().intervalMin * 60_000);
  // v2.740(F-07): 보존일이 줄어든 저장(엣지 설정 pull 포함)을 곧바로 집행한다 — 라우트도 직접 부르지만 정리는 공유된다.
  let knownRetention = loadVmSeriesSettings().retentionDays;
  onVmSeriesSettingsChange((eff) => {
    const prev = knownRetention; knownRetention = eff?.retentionDays;
    noteVmSeriesRetentionChange(prev, knownRetention);
  });
  timer = startAdaptiveTimer(getMs, async () => {
    vmSeriesScheduledPrune();                    // 보존 정리 — 꺼짐·디스크 가드·재진입과 무관(기다리지 않는다)
    if (running) return;                         // 재진입 가드
    if (!demoOn(loadVmSeriesSettings().enabled)) return; // opt-in — 꺼져 있으면 틱만 돈다(데모는 켜진 것처럼 — v2.708)
    try { await runVmSeriesNow('auto'); } catch (e) { console.warn(`[vmseries] 폴러 틱 오류: ${e.message}`); }
  }, { firstDelayMs: FIRST_DELAY_MS, name: 'vmseries', subscribe: onVmSeriesSettingsChange, load: 'defer' });
  if (demoOn(loadVmSeriesSettings().enabled)) console.log(`[vmseries] started — 주기 ${loadVmSeriesSettings().intervalMin}분 · 동시 ${CONCURRENCY} · 첫 실행 ${Math.round(FIRST_DELAY_MS / 1000)}초 후${vmSeriesPushEnabled() ? ' · 중앙 push 켜짐' : ''}`);
}

/** 위임(엣지)이 아닌 중앙에서 push 로 받은 vCenter 도 prune 대상에 들어가도록 usage 를 쓴다 — 별도 export 없음. */
export const _internal = { deadlineMs, pool };

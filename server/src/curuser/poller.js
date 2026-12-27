/**
 * curuser/poller.js — '현재 사용자' 주기 수집(v2.520). 기본 10분(사용자 지정 "10분마다 db 에 저장해줘").
 *
 * CLAUDE.md 규약 전부 적용:
 *  · 재진입 가드(폴러 + 수동 '지금 수집' 이 **같은 가드를 공유**한다 — net/monitor.runMonitorNow 패턴)
 *  · 적응형 타이머 + 설정 변경 즉시 재무장(주기를 모듈 로드 시 굳히지 않는다)
 *  · vCenter 동시 수집 제한 + 법인 단위 시한(느린 1곳이 다음 주기를 막지 않는다)
 *  · site 위임·mock·비활성 vCenter 는 건너뛴다(엣지가 push — 중앙은 직접 SOAP 를 걸지 않는다)
 *  · prune 은 `(++tick % N) === 0`(기동 첫 틱을 피한다 — v2.453)
 *
 * ── 이 폴러가 가벼운 이유(정직 기록) ────────────────────────────────────────────
 * 게스트 계정 경로(`gpu/guestops.js`)는 VM 마다 게스트 프로세스를 띄우고 결과 파일을 회수한다.
 * 이 경로는 **법인마다 SOAP 조회 1~2회**뿐이다(대상 moref 250개씩 청크). 400대를 봐도 왕복은
 * 2회다 — 그래서 per-VM 타임아웃이 아니라 **법인 단위 시한**을 쓴다.
 *
 * ── 시계열을 '전체 latest 로부터' 다시 계산하는 이유 ───────────────────────────
 * 전체 합계(고유 사용자 **합집합**)는 위임 법인까지 합쳐야 맞다. 위임 법인은 엣지가 push 한
 * `latest` 행으로만 존재하므로, 이번 주기에 중앙이 직접 읽은 법인만으로 합계를 쓰면 **위임
 * 법인이 통째로 빠진 합계**가 DB 에 남는다. 그래서 적재 직후 `latestRecords()` 전량으로
 * 다시 집계한다(행 수 ≤ maxVms 로 유계 — 비용은 무시할 수준).
 */
import { store } from '../store.js';
import { loadVcenterConfig } from '../config.js';
import { isMockVcenter } from '../mock/generator.js';
import { startAdaptiveTimer } from '../util/adaptiveTimer.js';
import { withJob } from '../perf/monitor.js';
import { describeError } from '../util/errors.js';
import { isStopped } from '../security/emergencyStop.js';
import { load as loadCurUserSettings, staleAfterMs, onCurUserSettingsChange } from './settings.js';
import { resolveTargets } from './scope.js';
import { collectVcenterCurUsers, mockRecords } from './collect.js';
import { commitCurUser, latestRecords, pruneCurUser, curUserDbStatus, seriesRange } from './db.js';
import { refreshKinds } from './report.js';
import { aggregateAll, seriesRow, advanceFailState, persistentFailKeys, PERSISTENT_FAIL_CYCLES } from './aggregate.js';
import { recordCurUserActivity } from './activityLog.js';
import { pushCurUserRecords, curUserPushEnabled } from '../agent/curUserPush.js';
import { poolSettled } from '../util/pool.js'; // v2.579: 동시성 풀 단일 소스
import { vcAuthGuard, isVcAuthError } from '../vcenter/restClient.js';
import { authStopView } from '../util/authGuard.js';
import { noteVcRejected, vcTurn } from '../vcenter/authStopGate.js';
import { demoOn, isMockMode } from '../mock/demo/flags.js';
import { demoCurUserSettings, demoCurUserBackfillRows } from '../mock/demo/users.js'; // v2.708 데모(mock 에서만)
import { pushAll } from '../util/pushAll.js';
import { envPositive } from '../util/envNumber.js'; // v3.17.6: 양수 env 는 하나로(음수 · Infinity 를 통과시키지 않는다)
import { yieldTurn } from '../util/timeSlice.js';

const CONCURRENCY_CAP = 8;
const PRUNE_EVERY_RUNS = 6;                       // 10분 × 6 = 1시간에 1회
const FIRST_DELAY_MS = envPositive(process.env.CURUSER_FIRST_DELAY_MS, 120_000);  // 첫 인벤토리 수집 뒤

let running = false;
let tick = 0;
let lastResult = null;
let lastRunTs = 0;
let timer = null;
const inFlight = new Map();                       // vcenterId -> startedAt ('진행중' 구획의 원천)

export function curUserPollerStatus() {
  const s = loadCurUserSettings();
  return {
    running, lastResult, lastRunTs,
    intervalMs: s.intervalMs, enabled: demoOn(s.enabled), ...(isMockMode() ? { demo: true } : {}),
    guestPublishMs: s.guestPublishMs, staleAfterMs: staleAfterMs(s),
    concurrency: Math.min(CONCURRENCY_CAP, s.concurrency),
    inFlight: [...inFlight.entries()].map(([id, at]) => ({ deviceId: id, at })),
  };
}

// v2.579(ARCH-01): 풀 스캐폴드는 util/pool.js 하나다 — 항목별 결과 모양(예전 그대로)만 여기서 입힌다.
async function pool(items, n, fn) {
  return (await poolSettled(items, n, fn)).map((r) => (r.status === 'fulfilled' ? { ok: true, value: r.value } : { ok: false, error: r.reason }));
}

// v2.682(R3A-03): VM 별 연속 실패 상태(같은 사유 N주기 → 영구 실패로 보고 추이 부분 합 판정에서 뺀다 — aggregate.js 머리말).
//   인메모리다 — 재시작 직후 N주기는 예전처럼 부분 합으로 보류된다. 주 수집 주기(advance)에서만 한 칸 진행한다.
let _failState = new Map();
export function _resetFailStateForTest() { _failState = new Map(); }

/** 이번 주기의 시계열 행을 **전체 latest** 로부터 다시 만든다(위 머리말 참조). */
export async function writeSeries(ts, s, vcNameOf, { advance = false } = {}) {
  const all = refreshKinds(await latestRecords(), { now: ts, staleAfterMs: staleAfterMs(s) });
  if (advance) _failState = advanceFailState(all, _failState);
  const persistent = persistentFailKeys(all, _failState);
  const agg = aggregateAll(all, { vcNameOf, persistent });
  const series = [
    { vcenterId: '', ...seriesRow(agg.total) },
    ...agg.vcenters.map((v) => ({ vcenterId: v.vcenterId, ...seriesRow(v) })),
  ];
  await commitCurUser({ ts, records: [], series });
  // 영구 실패로 추이 판정에서 뺀 VM 수 — 조용히 빼지 않는다(lastResult 로 밝힌다. 범위 계정에는 scopePollerStatus 가 걸러 준다).
  const persistentByVc = agg.vcenters.filter((v) => v.vmsPersistent > 0).map((v) => ({ vcenterId: v.vcenterId, count: v.vmsPersistent }));
  return { series: series.length, users: agg.total.users, persistentFailures: agg.total.vmsPersistent || 0, persistentByVc };
}

/**
 * v2.603(감사 EDGE2603-04): 이번 주기에 **대상이 0이 된** vCenter 의 latest 를 비운다.
 *   예전에는 대상이 있는(byVc) 법인만 `replaceVcenters` 에 넣고, 대상이 전부 빠지면 위에서 조기 반환했으며, push 도
 *   레코드가 있을 때만·레코드에서 뽑은 vCenter 목록으로 보냈다 — 폴더 범위를 바꾸거나 중앙 설정에서 그 법인을 빼면
 *   **옛 latest 행이 엣지·중앙 양쪽에 무기한** 남았다(latest 는 prune 대상이 아니다). 화면은 그 행을 `stale` 로 다시
 *   판정하므로 사용자 수를 부풀리지는 않지만, '확인하지 못한 서버 N대' 로 영원히 남아 **대상 아님을 확인 불가라 말한다**.
 *
 * 비우는 조건(전부 참일 때만 — 모르는 것을 지우지 않는다):
 *  ① 이 노드가 **수집하는** 법인(중앙: 직접 수집 · 엣지: 자기 등록부) — site 위임·비활성·점검중·mock 은 건드리지 않는다
 *     (중앙의 site 법인 latest 는 엣지 push 가 소유한다)
 *  ② 이번 스냅샷에 그 법인의 VM 이 **있다** — 인벤토리를 못 읽어 VM 이 0으로 보인 것을 '대상 0' 으로 읽지 않는다
 *  ③ 이번 주기 대상이 0 이고 latest 에 행이 남아 있다
 * 비운 법인은 중앙 push 가 성공할 때까지 `_pendingClear` 로 들고 있다(로컬만 지우고 push 가 실패하면 중앙이 영영 모른다).
 */
const _pendingClear = new Set();
async function emptiedVcenters({ snap, s, mock, reg, byVc }) {
  let rows;
  try { rows = await latestRecords(); } catch { return []; }
  const withRows = new Set((rows || []).map((r) => String(r?.vcenterId || '')).filter(Boolean));
  if (!withRows.size) return [];
  const present = new Set((snap.vms || []).map((v) => String(v?.vcenterId || '')).filter(Boolean));
  const collectable = (id) => {
    if (mock) return true;
    const vc = reg.find((x) => x.id === id);
    if (!vc) return false;
    if (vc.enabled === false || vc.maintenance || vc.collectMode === 'site') return false;
    return !(vc.mock === true || isMockVcenter(vc));
  };
  return [...withRows].filter((id) => !byVc.has(id) && present.has(id) && collectable(id));
}
async function clearEmptied({ snap, s, mock, reg, byVc }) {
  const emptied = await emptiedVcenters({ snap, s, mock, reg, byVc });
  if (emptied.length) {
    const ts = Date.now();
    const commit = await commitCurUser({ ts, records: [], series: [], replaceVcenters: emptied });
    if (!commit.ok) return { clearError: commit.reason || 'DB 커밋 실패' };
    if (!mock && curUserPushEnabled()) for (const id of emptied) _pendingClear.add(id);
    await writeSeries(ts, s, (id) => (snap.vcenters || []).find((v) => v.id === id)?.name || id);
  }
  let pushed = null;
  const clearPush = mock ? [] : [..._pendingClear];
  if (clearPush.length && curUserPushEnabled()) {
    try {
      pushed = await pushCurUserRecords([], { generatedAt: Date.now(), clearVcenterIds: clearPush });
      if (pushed?.ok) for (const id of clearPush) _pendingClear.delete(id);
    } catch (e) { pushed = { ok: false, error: String(e?.message || e).slice(0, 200) }; }
  }
  return { ...(emptied.length ? { clearedVcenters: emptied } : {}), ...(pushed ? { pushed } : {}) };
}

/**
 * v2.708 데모(mock) — 추이(vc_series)가 거의 비어 있으면 지난 7일을 한 번 채운다(최신값에서 법인별 최대치를 추정).
 * 프로세스당 1회. 이미 7일치가 있으면(재시작) 건드리지 않는다.
 */
let _demoBackfilled = false;
async function demoBackfillOnce(s, now) {
  if (_demoBackfilled || !isMockMode()) return;
  _demoBackfilled = true;
  const have = await seriesRange('', now - 8 * 86_400_000, now);
  if ((have.rows || []).length > 200) return;
  const rows = demoCurUserBackfillRows(await latestRecords(), { now, days: 7, intervalMs: s.intervalMs });
  for (let i = 0; i < rows.length; i++) {
    await commitCurUser({ ts: rows[i].ts, records: [], series: rows[i].series });
    if (i % 50 === 49) await yieldTurn();   // 수천 커밋이 이벤트 루프를 한 번에 막지 않게
  }
  if (rows.length) console.log(`[mock] 현재 사용자 데모 추이 백필: ${rows.length}주기(7일)`);
}

/** 수집 1회(자동·수동 공용 — 같은 재진입 가드). */
export async function runCurUserNow(trigger = 'manual') {
  if (running) return { ok: false, skipped: true, reason: '이미 수집이 진행 중입니다.' };
  running = true;
  const started = Date.now();
  try {
    if (isStopped()) { lastResult = { at: Date.now(), trigger, skipped: '긴급중단' }; return { ok: false, ...lastResult }; }
    // v2.708: 데모(mock)는 저장 설정이 꺼져 있거나 폴더 범위가 비어도 '켜진 것처럼' 본다(설정 파일은 바꾸지 않는다).
    const s = demoCurUserSettings(loadCurUserSettings(), store.get());
    if (!s.enabled && trigger !== 'manual') return { ok: false, reason: '수집이 꺼져 있습니다(설정에서 켜세요).' };
    const db = await curUserDbStatus();
    if (!db.available) return { ok: false, reason: `DB 를 쓸 수 없습니다: ${db.error || 'node:sqlite 없음'}` };

    const snap = store.get();
    if (!snap?.vms?.length) return { ok: false, reason: '수집된 VM 스냅샷이 없습니다(첫 인벤토리 폴링 전).' };
    const scope = resolveTargets(snap.vms || [], s);
    const mock = snap.source === 'mock';
    const reg = mock ? [] : (loadVcenterConfig().vcenters || []);
    if (!scope.targets.length) {
      // v2.603(감사 EDGE2603-04): 대상이 전부 빠졌어도 **이 노드가 수집하던 법인의 latest 는 비운다**(아래 clearEmptied).
      const cleared = await clearEmptied({ snap, s, mock, reg, byVc: new Map() });
      lastRunTs = Date.now();
      lastResult = { at: lastRunTs, trigger, vcenters: 0, targets: 0, records: 0, skipped: scope.skipped.length, errors: [], ms: Date.now() - started, ...cleared };
      return { ok: true, ...lastResult, reason: '대상 VM 이 없습니다(설정에서 폴더를 지정하고 켜세요).' };
    }

    const vcNameOf = (id) => (snap.vcenters || []).find((v) => v.id === id)?.name || id;
    const byVc = new Map();
    for (const t of scope.targets) {
      if (!byVc.has(t.vcenterId)) byVc.set(t.vcenterId, []);
      byVc.get(t.vcenterId).push(t);
    }

    const skippedVc = [];
    const jobs = [];
    for (const [vcId, targets] of byVc) {
      if (mock) { jobs.push({ vcId, vc: { id: vcId, name: vcNameOf(vcId) }, targets, mock: true }); continue; }
      const vc = reg.find((x) => x.id === vcId);
      if (!vc) { skippedVc.push({ vcenterId: vcId, why: 'not-registered' }); continue; }
      if (vc.enabled === false || vc.maintenance) { skippedVc.push({ vcenterId: vcId, why: vc.maintenance ? 'maintenance' : 'disabled' }); continue; }
      if (vc.collectMode === 'site') { skippedVc.push({ vcenterId: vcId, why: 'site' }); continue; }   // 엣지가 push
      if (vc.mock === true || isMockVcenter(vc)) { skippedVc.push({ vcenterId: vcId, why: 'mock' }); continue; }
      // v2.591(감사 F1): 인벤토리 수집(store)과 **같은 vCenter 계정**이다. 그 계정이 인증 실패로 멈춰 있으면 주기
      //   수집은 로그인하지 않는다(읽기 전용 조회 — 해제는 주 폴러·연결 테스트만 한다). 수동 실행은 막지 않는다.
      //   조용히 빼지 않는다 — 사유 'auth-stopped' 와 정지 기록(시각·횟수)을 결과에 싣는다.
      if (trigger !== 'manual') {
        const st = vcAuthGuard.peekAuthStop(vc);
        if (st) { skippedVc.push({ vcenterId: vcId, why: 'auth-stopped', authStopped: authStopView(st) }); continue; }
      }
      jobs.push({ vcId, vc, targets, mock: false });
    }

    const rejected = new Map();   // vCenter id → 로그인 거부를 적은 결과(noteVcRejected)
    const results = await pool(jobs, Math.min(CONCURRENCY_CAP, s.concurrency), (j) => withJob(`curuser.collect:${j.vcId}`, async () => {
      const turn = j.mock ? { vc: j.vc } : vcTurn(j.vc, { manual: trigger === 'manual' });   // 차례가 온 순간의 등록부로(앞 법인의 수집이 길 수 있다)
      if (!turn.vc) return { vcenterId: j.vcId, turnSkip: turn };
      // v2.591: 로그인 거부면 주 폴러와 같은 기록에 시도를 올린다 — 화면의 '정지(N회)' 가 실제 실패 로그인 수와 맞게. 접속에 쓴 사본으로, 그 자리에서(풀이 다 끝난 뒤면 그 사이 고친 주소의 거부로 적힌다).
      const reject = (text) => rejected.set(j.vcId, noteVcRejected(turn.vc, text));
      inFlight.set(j.vcId, Date.now());
      const t0 = Date.now();
      try {
        const r = j.mock
          ? { records: mockRecords(j.targets), error: null, morefs: j.targets.length, ms: 0 }
          : await collectVcenterCurUsers(turn.vc, j.targets, { now: Date.now(), staleAfterMs: staleAfterMs(s), timeoutMs: s.vmTimeoutMs });
        // 작업 로그 — 실패 주기의 수치는 **null** 이다(0 으로 채우면 '사용자 0명' 이라는 거짓).
        const okRecs = r.records.filter((x) => x.ok);
        const uniq = new Set(okRecs.flatMap((x) => (x.users || []).map((u) => String(u.name || '').trim().toLowerCase())).filter(Boolean));
        recordCurUserActivity({
          deviceId: j.vcId, name: j.vc.name || j.vcId, source: 'central',
          ok: !r.error, durationMs: Date.now() - t0, error: r.error || null,
          vms: r.error ? null : r.records.length, users: r.error ? null : uniq.size,
        });
        if (!j.mock && r.error && r.authFailed) reject(r.error);
        return { vcenterId: j.vcId, ...r };
      } catch (e) {
        if (!j.mock && isVcAuthError(e)) reject(describeError(e).message);
        throw e;
      } finally { inFlight.delete(j.vcId); }
    }));

    const errors = []; const records = []; const collectedVc = []; let turnSkips = 0;   // 차례가 왔을 때 붙지 않은 법인(그 사이 끔 · 위임 · 빠짐 · 정지)
    results.forEach((r, i) => {
      const j = jobs[i];
      const rej = rejected.get(j.vcId);
      if (!r?.ok) {
        const d = rej?.error ? { message: rej.error } : describeError(r?.error);
        errors.push({ vcenterId: j.vcId, error: d.message, hint: d.hint || '', ...(rej?.authStopped ? { authStopped: rej.authStopped } : {}) });
        recordCurUserActivity({ deviceId: j.vcId, name: j.vc.name || j.vcId, source: 'central', ok: false, durationMs: null, error: d.message, vms: null, users: null });
        return;
      }
      const v = r.value;
      if (v.turnSkip) { turnSkips += 1; skippedVc.push({ vcenterId: j.vcId, why: v.turnSkip.why, ...(v.turnSkip.stop ? { authStopped: authStopView(v.turnSkip.stop) } : {}) }); return; }
      if (v.error) {
        errors.push({ vcenterId: j.vcId, error: rej?.error || v.error, ...(rej?.authStopped ? { authStopped: rej.authStopped } : {}) });
        if (rej) console.warn(`[curuser] ${j.vcId}: vCenter ${rej.log}`);
      }
      if (v.records.length) { pushAll(records, v.records); collectedVc.push(j.vcId); }
    });

    const ts = Date.now();
    // 대상이 0이 된 법인(폴더 범위에서 빠짐·중앙 설정에서 빠짐)은 레코드가 없어도 latest 를 비운다(v2.603 EDGE2603-04).
    const emptied = await emptiedVcenters({ snap, s, mock, reg, byVc });
    // 이번 주기에 **실제로 읽은** 법인만 교체한다 — 실패한 법인의 직전 값을 지우면 화면이
    // '발행기 없음' 으로 뒤바뀐다(수집 실패와 값 없음은 다르다).
    const commit = await commitCurUser({ ts, records, series: [], replaceVcenters: [...collectedVc, ...emptied] });
    const ser = commit.ok ? await writeSeries(ts, s, vcNameOf, { advance: true }) : { series: 0, users: null };
    if (commit.ok && mock) { try { await demoBackfillOnce(s, ts); } catch (e) { console.warn(`[curuser] 데모 추이 백필 실패: ${e.message}`); } }
    if (commit.ok && !mock && curUserPushEnabled()) for (const id of emptied) _pendingClear.add(id);
    for (const id of byVc.keys()) _pendingClear.delete(id);   // 대상이 돌아온 법인은 일반 교체가 맡는다

    let pushed = null;
    const clearPush = mock ? [] : [..._pendingClear];
    if (!mock && curUserPushEnabled() && (records.length || clearPush.length)) {
      try {
        pushed = await pushCurUserRecords(records, { generatedAt: ts, clearVcenterIds: clearPush });
        if (pushed?.ok) for (const id of clearPush) _pendingClear.delete(id);
      } catch (e) { pushed = { ok: false, error: String(e?.message || e).slice(0, 200) }; }
    }

    if ((++tick % PRUNE_EVERY_RUNS) === 0) { try { await pruneCurUser(s.retentionDays, { every: 1 }); } catch { /* */ } }

    lastRunTs = ts;
    lastResult = {
      at: ts, trigger, vcenters: jobs.length - turnSkips, targets: scope.targets.length, records: records.length,
      skipped: scope.skipped.length, skippedVcenters: skippedVc, overLimit: scope.overLimit,
      users: ser.users, errors, pushed, mock, ms: Date.now() - started, commit,
      // v2.682(R3A-03): 같은 사유로 연속 실패해 추이 부분 합 판정에서 뺀 VM(개수만 — 그 서버의 사용자는 합계에 없다).
      persistentFailures: ser.persistentFailures ?? null, persistentByVc: ser.persistentByVc || [], persistentCycles: PERSISTENT_FAIL_CYCLES,
      ...(emptied.length ? { clearedVcenters: emptied } : {}),
    };
    return { ok: errors.length === 0, ...lastResult };
  } finally { running = false; }
}

/** 적응형 타이머 기동 — 주기·on/off 변경은 즉시 재무장된다. */
export function startCurUserPoller() {
  if (timer) return;
  const getMs = () => Math.max(60_000, loadCurUserSettings().intervalMs);
  timer = startAdaptiveTimer(getMs, async () => {
    if (running) return;                              // 재진입 가드
    if (!demoOn(loadCurUserSettings().enabled)) return;       // opt-in(데모는 켜진 것처럼 — v2.708)
    try { await runCurUserNow('auto'); } catch (e) { console.warn(`[curuser] 폴러 틱 오류: ${e.message}`); }
  }, { firstDelayMs: FIRST_DELAY_MS, name: 'curuser', subscribe: onCurUserSettingsChange, load: 'defer' });
  const s = loadCurUserSettings();
  if (demoOn(s.enabled)) console.log(`[curuser] started — 주기 ${Math.round(s.intervalMs / 60_000)}분 · 동시 ${Math.min(CONCURRENCY_CAP, s.concurrency)} · 첫 실행 ${Math.round(FIRST_DELAY_MS / 1000)}초 후${curUserPushEnabled() ? ' · 중앙 push 켜짐' : ''}`);
}

export function stopCurUserPoller() { timer?.stop?.(); timer = null; }

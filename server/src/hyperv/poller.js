/**
 * hyperv/poller.js — Hyper-V 주기 수집(v3.133). 이 저장소의 폴러 규약(pdu/poller.js 와 같은 판본):
 *  - **재진입 가드**(수동 '전체 수집'과 공유) · **등록 사이 동시성 제한**(`HYPERV_CONCURRENCY` 기본 3 — 한 등록 안의 호스트는 차례로 읽는다)
 *  - **등록당 시한은 세션을 실제로 끊는다**(`withDeadline` 의 signal 을 수집기에 넘긴다 — 결과만 포기하면 세션이 남는다)
 *  - 주기는 `startAdaptiveTimer`(이전 실행이 끝난 뒤부터 센다 — 틱이 겹쳐 쌓이지 않는다)
 *  - **인증 실패는 주기 수집을 멈춘다**(`util/authGuard.js`) — 틀린 비밀번호로 5분마다 로그인하면 AD 계정이 잠긴다.
 *    비밀번호를 고치면 자동 재개 · 수동 '지금 수집'·연결 시험은 막지 않는다 · 호스트 키 거부·시한 초과로는 멈추지 않는다.
 *
 * 못 읽었을 때: 직전에 읽은 값이 있으면 **지우지 않고 `stale` 로 남긴다**(오류 사유·실패 시각과 함께). 지우면 그 등록의 VM 이
 *   서비스 인벤토리에서 사라지고, Hyper-V 호스트의 iDRAC 서버가 한 주기 동안 베어메탈로 되돌아간다(가상화 호스트 판정이 흔들린다).
 *   낡은 값의 사용률은 화면·합계가 '지금 값' 으로 쓰지 않는다(서비스 인벤토리 usage.state='stale').
 */

import { config } from '../config.js';
import { withDeadline } from '../util/deadline.js';
import { authStopView, authStopLogText } from '../util/authGuard.js';
import { hypervAuthGuard as authGuard } from './authGuard.js';
import { poolRun } from '../util/pool.js';
import { startAdaptiveTimer } from '../util/adaptiveTimer.js';
import { reqTimeoutMs } from '../util/envTimeout.js';
import { isMockMode } from '../mock/demo/flags.js';
import { demoHypervSnapshot, ensureHypervDemo, isDemoId } from '../mock/demo/hyperv.js';
import { collectRegistration, snapshotAuthFailed, HYPERV_EXEC_TIMEOUT_MS } from './collect.js';
import { devicesForThisNode, getDeviceWithSecret, registryLoadError, hostsOf } from './registry.js';
import { normSnapshot, emptySnapshot, summarize } from './shape.js';
import { snapshots as _snapshots, localSnapshots, forgetDevices } from './snapStore.js'; // 보관은 잎 모듈에(push 와의 순환 방지)
import { pushHypervNow } from './push.js';

const CONCURRENCY = Math.max(1, Math.min(8, Number(process.env.HYPERV_CONCURRENCY) || 3));
/** 수집 주기 — 화면에서 바꾸는 값이 아니라 env 하나다([1분, 1시간], 기본 5분). */
const POLL_MS = reqTimeoutMs(process.env.HYPERV_POLL_MS, 300_000, { min: 60_000, max: 3_600_000 });
/** 등록 하나의 시한 = 호스트 수 × (명령 시한 + 접속 여유 30초), 상한 30분 — 호스트를 차례로 읽으므로 수에 비례한다. */
export function registrationDeadlineMs(reg) {
  const n = Math.max(1, hostsOf(reg?.hosts).length);
  return Math.min(30 * 60_000, n * (HYPERV_EXEC_TIMEOUT_MS + 30_000));
}

let _running = false;                 // 재진입 가드(수동 실행과 공유)
let _timer = null;
let _last = { at: null, ok: 0, fail: 0, durationMs: null };
const _inFlight = new Set();          // 같은 등록 동시 수집 금지(수동 '지금 수집' × 폴러 — 세션 두 벌 · 늦은 결과가 최신을 덮음)
const myAgent = () => (config.agent.centralUrl ? config.agent.name : '');

/** 실패 결과를 저장할 모양 — 직전에 읽은 값이 있으면 그 값을 낡은 값으로 남긴다(머리말). */
function keepStale(prev, failed, extra = {}) {
  // 직전 스냅샷의 authStopped 는 물려받지 않는다 — 정지가 풀린 뒤의 다른 실패가 화면에 계속 '인증 정지' 로 보였다(점검 M-1). 지금 정지면 extra 가 싣는다.
  const { authStopped: _old, ...kept } = prev || {};
  const base = prev && (prev.hosts || []).some((h) => h.ok)
    ? { ...kept, ok: false, stale: true, error: failed.error || prev.error || '수집 실패', failedAt: Date.now() }
    : { ...failed };
  return normSnapshot({ ...base, agent: myAgent(), ...extra });
}

/**
 * 등록 하나 수집. 실패해도 스냅샷(ok:false)을 남겨 화면이 원인을 보여 준다.
 * @param {string} id
 * @param {{periodic?:boolean, exec?:Function}} [opts] periodic — 주기 수집(인증 정지된 등록을 건너뛴다) · exec — 시험 전용
 */
export async function collectNow(id, { periodic = false, exec = null } = {}) {
  const reg = getDeviceWithSecret(id);
  if (!reg) return { ok: false, reason: '없는 등록입니다.' };
  const demo = isDemoId(reg.id);
  // 데모(mock-) 등록은 mock 모드에서만, 그리고 접속하지 않는다(합성 주소로 SSH 를 열지 않게).
  if (demo && !isMockMode()) return { ok: false, skipped: true, reason: '데모(mock) 등록은 mock 모드에서만 수집합니다.' };
  if (periodic && !demo) {
    const stop = authGuard.authStopFor(reg);
    if (stop) {
      const prev = _snapshots.get(reg.id);
      const snap = keepStale(prev, emptySnapshot(reg, `인증 실패로 주기 수집을 멈췄습니다 — ${stop.reason}`), { authStopped: authStopView(stop) });
      _snapshots.set(reg.id, snap);
      return { ok: false, skipped: true, authStopped: authStopView(stop), reason: '인증 실패로 주기 수집이 정지된 등록입니다(비밀번호를 고치면 자동 재개 · 거부한 호스트를 등록에서 뺐다면 ‘지금 수집’ 으로 확인하세요).' };
    }
  }
  if (_inFlight.has(reg.id)) return { ok: false, skipped: true, reason: '이 등록은 이미 수집 중입니다.' };
  _inFlight.add(reg.id);
  const started = Date.now();
  // 주기 수집은 지난번 인증에 실패한 호스트에 다시 로그인하지 않는다(등록 전체가 멈추지 않은 '일부만 읽음' 에서도 — collect.js skipHosts).
  //   등록을 고친 뒤(updatedAt 이 그 스냅샷보다 새것)와 사람이 누른 수집은 전부 다시 시도한다. 재시작하면 표지가 사라져 한 번 더 시도한다.
  const prevSnap = _snapshots.get(reg.id);
  const skipHosts = periodic && prevSnap && !((Number(reg.updatedAt) || 0) > (prevSnap.collectedAt || prevSnap.failedAt || 0))
    ? new Set((prevSnap.hosts || []).filter((h) => h.authFailed === true || h.authSkipped === true).map((h) => h.address)) : null;
  try {
    let snap;
    try {
      snap = demo ? demoHypervSnapshot(reg, Date.now())
        : await withDeadline(registrationDeadlineMs(reg), (signal) => collectRegistration(reg, { signal, exec, skipHosts }), 'Hyper-V 수집 타임아웃');
    } catch (e) { snap = emptySnapshot(reg, e?.message || String(e)); }
    if (snap.ok) {
      // 일부만 읽음: 이번에 못 읽은 호스트에 직전 식별값(last)을 붙인다 — 한 주기 실패로 그 호스트의 iDRAC 서버가 베어메탈로 되돌아가지 않게(점검 M-3).
      //   VM 은 이어 붙이지 않는다(그 호스트의 VM 은 지금 모른다 — 서비스 인벤토리 고정은 '일부만 읽음' 이라 보류된다).
      const prevBy = new Map((prevSnap?.hosts || []).map((h) => [h.address, h]));
      const hosts = snap.hosts.map((h) => { if (h.ok) return h; const p = prevBy.get(h.address); const last = p?.ok ? p : p?.last; return last?.name ? { ...h, last } : h; });
      snap = normSnapshot({ ...snap, hosts, agent: myAgent() });
      _snapshots.set(reg.id, snap);
      authGuard.clearAuthStop(reg.id, { dev: reg }); // 로그인됐다 — 정지 해제(이 수집이 쓴 사본을 넘긴다 — 고치기 전 접속처의 늦은 성공이 새 접속처의 기록을 풀지 않게)
      return { ok: true, ms: Date.now() - started, partial: snap.partial, summary: summarize(snap) };
    }
    let stopView = null;
    if (!demo && snapshotAuthFailed(snap)) {
      const rec = authGuard.markAuthStopped(reg.id, reg, snap.error);
      stopView = authStopView(rec);
      console.warn(`[hyperv] ${reg.name || reg.id}: ${authStopLogText(rec)}`);   // 옛 접속처 사본의 늦은 거부를 '정지(0회)' 라 적지 않는다
    }
    // 이번 시도의 호스트별 사유는 응답으로만 돌려주고(연결 시험·지금 수집 화면), 보관분은 직전 값을 낡은 값으로 남긴다.
    _snapshots.set(reg.id, keepStale(_snapshots.get(reg.id), snap, stopView ? { authStopped: stopView } : {}));
    return { ok: false, ms: Date.now() - started, reason: snap.error || '수집 실패', hosts: snap.hosts, ...(stopView ? { authStopped: stopView } : {}) };
  } finally { _inFlight.delete(reg.id); }
}

/**
 * 등록 화면 '접속 시험' — 저장 전 입력으로도 돈다(등록부를 거치지 않는다 · 스냅샷에 넣지 않는다). 호스트별 결과를 그대로 돌려준다.
 * 비밀번호·계정은 응답에 싣지 않는다.
 */
export async function testRegistration(reg, { exec = null } = {}) {
  const t0 = Date.now();
  let snap;
  try { snap = await withDeadline(registrationDeadlineMs(reg), (signal) => collectRegistration({ ...reg, id: reg.id || 'test' }, { signal, exec }), 'Hyper-V 접속 시험 타임아웃'); }
  catch (e) { return { ok: false, ms: Date.now() - t0, reason: e?.message || String(e), hosts: [] }; }
  return {
    ok: snap.ok, partial: snap.partial, ms: Date.now() - t0, ...(snap.error ? { reason: snap.error } : {}),
    cluster: snap.cluster, clusterNodes: snap.clusterNodes, unlistedNodes: snap.unlistedNodes, summary: summarize(snap),
    hosts: snap.hosts.map((h) => ({ address: h.address, name: h.name, ok: h.ok, ...(h.ok ? {} : { error: h.error, ...(h.authFailed ? { authFailed: true } : {}), ...(h.hostKey ? { hostKey: true } : {}) }), serial: h.serial, model: h.model, os: h.os, lp: h.lp, memTotalMB: h.memTotalMB, vmCount: h.vmCount, notes: h.notes })),
  };
}

/**
 * 한 주기: 이 노드가 맡은 등록 전부를 동시성 제한 아래 수집. 엣지면 끝에 중앙으로 push 한다(0건이어도 — 무음 금지).
 * @param {{manual?:boolean}} [opts] manual — 관리자 '전체 수집'(인증 정지된 등록도 1회 시도)
 */
export async function pollOnce({ manual = false } = {}) {
  if (_running) return { ok: false, reason: '이미 수집 중입니다.', running: true };
  _running = true;
  const started = Date.now();
  let ok = 0; let fail = 0; let authStopped = 0;
  try {
    if (isMockMode()) { try { await ensureHypervDemo(); } catch (e) { console.warn(`[hyperv] 데모 시드 실패: ${e.message}`); } }
    const regErr = registryLoadError();
    const devices = devicesForThisNode().filter((d) => isMockMode() || !isDemoId(d.id));
    // 삭제·재배정된 등록의 스냅샷을 대상 목록 기준으로 걸러낸다(등록부를 못 읽었으면 지우지 않는다 — 빈 목록이 '전부 삭제' 가 아니다).
    if (!regErr) { const live = new Set(devices.map((d) => String(d.id))); for (const id of [..._snapshots.keys()]) if (!live.has(String(id))) _snapshots.delete(id); }
    await poolRun(devices, CONCURRENCY, async (d) => {
      const r = await collectNow(d.id, { periodic: !manual });
      // 정지로 건너뛴 등록은 실패로 세지 않는다(매 주기 '실패 N' 이 새 장애처럼 보인다)
      if (r.ok) ok++; else if (r.skipped && r.authStopped) authStopped++; else fail++;
    });
    _last = { at: Date.now(), ok, fail, authStopped, devices: devices.length, durationMs: Date.now() - started, ...(regErr ? { registryUnreadable: true } : {}) };
    return { ok: true, devices: devices.length, collected: ok, failed: fail, authStopped };
  } finally {
    _running = false;
    // 엣지: 주기가 끝난 직후에 올린다(스냅샷이 주기마다 통째로 만들어지므로 '일부만 있는 목록' 이 올라가지 않는다).
    if (config.agent.centralUrl) pushHypervNow().catch((e) => console.warn(`[hyperv] push 실패: ${e?.message || e}`));
  }
}

export function startHypervPoller() {
  if (_timer) return;
  _timer = startAdaptiveTimer(() => POLL_MS, () => pollOnce(), { firstDelayMs: 50_000, name: 'hyperv-poll' });
  console.log(`[hyperv] poller started (interval=${Math.round(POLL_MS / 1000)}s, concurrency=${CONCURRENCY})`);
}

export function hypervPollerStatus() {
  return { running: _running, last: _last, intervalMs: POLL_MS, concurrency: CONCURRENCY };
}

export { localSnapshots, forgetDevices }; // 보관 모듈(snapStore.js)의 것을 그대로 다시 내보낸다(호출부 import 경로 유지)
export function _resetForTest() { _snapshots.clear(); _inFlight.clear(); _running = false; _last = { at: null, ok: 0, fail: 0, durationMs: null }; authGuard._resetForTest(); }

/**
 * sanswitch/poller.js — SAN 스위치 수집 폴러(v2.410).
 * 이 노드 몫 장비(registry.devicesForThisNode)를 주기 수집해 store 에 최신 스냅샷을 둔다.
 *
 * CLAUDE.md 폴러 규칙을 그대로 따른다:
 *  - **재진입 가드**(이전 주기 미완이면 이번 틱 스킵) — 수동 실행 API 도 같은 가드를 공유한다.
 *  - **동시 수집 제한**(기본 4) — 한 법인에 스위치가 여러 대면 SSH 세션이 몰려 CPU/회선이 튄다.
 *  - **주기는 상수로 굳히지 않는다** — startAdaptiveTimer 로 매 회 다시 읽어 재무장한다
 *    (setInterval 은 생성 시 간격에 묶여 설정 변경이 재시작 전까지 안 먹는다).
 */
import { config, clampIntervalMs } from '../config.js';
import { devicesForThisNode, getDeviceWithSecret, registryLoadError, listDevices, seedDemoDevices } from './registry.js';
import { putSnapshot, getSnapshot, flushSnapshotsAsync, snapshotStoreStatus, preloadSnapshots } from './store.js';
import { recordActivity } from './activityLog.js';
import { emptySnapshot } from './types.js';
import { startAdaptiveTimer } from '../util/adaptiveTimer.js';
import * as fosSsh from './collectors/fosSsh.js';
import * as fosRest from './collectors/fosRest.js';
import { withDeadline, isSshAuthError } from '../proxy/sshExec.js';
import { authStopLogText, authStopView, isAuthFailureText, isMovedStop } from '../util/authGuard.js';
import { sanAuthGuard } from './authGuard.js';
import { credFingerprintParts } from '../util/credFingerprint.js';
import { classifyFailure, makeTracer } from './testDiag.js';
import { precheckTarget } from './precheck.js';
import { isMockMode } from '../mock/demo/flags.js';   // v2.708 데모(mock) — live 동작은 바꾸지 않는다
import { DEMO_ONLY_REASON } from '../auth/demoGuest.js'; // v2.720(감사 B2-01)
import { isSanDemoId, sanDemoLayoutFor, sanDemoLayoutsAsync, buildSanDemoSnapshot, ensureSanDemo, sanDemoDone } from '../mock/demo/sanswitch.js';
import { setRateCadence, lastRateResult } from './rates.js';   // v2.742 DEV-06: 처리량 간격 상한을 주기에 맞춘다
import { nextLoopTurn } from '../util/timeSlice.js';
import { heldMark, secretLog } from '../util/sendGuard.js';
import { poolRun as pool } from '../util/pool.js'; // v2.579(ARCH-01): 동시성 풀 단일 소스 — 손으로 쓴 사본 제거(첫 rejection 전파 = 예전과 같은 의미)

const CONCURRENCY = Math.max(1, Math.min(16, Number(process.env.SANSW_CONCURRENCY) || 4));
// 58회차 F3(재현): 장비 시한은 fosSsh 의 값 **하나**를 쓴다 — 식을 두 벌 두어 'Infinity' · '-Infinity' 에서 갈렸다(여기는 Infinity → withDeadline 기본 60초 ·
//   -Infinity → 30초, fosSsh 는 120초로 보고 세션 예산 100초를 잡아 예산 가드보다 시한이 먼저 세션을 끊었다 — 받은 출력 전부 소실).
const DEVICE_TIMEOUT_MS = fosSsh.DEVICE_TIMEOUT_MS;

/** 주기(ms) — 포트 상태는 스토리지 용량보다 자주 봐야 해 기본 5분. 하한 60초. */
// v2.599 T2599-02: 상한도 둔다(2^31 초과 → setTimeout 1ms 루프).
export const pollMs = () => clampIntervalMs(Number(process.env.SANSW_POLL_MS) || 5 * 60_000, 5 * 60_000, 60_000);

let _timer = null;
let _busy = false;
let _last = { at: 0, collected: 0, failed: 0 };
const _inFlight = new Map();

/**
 * SAN 스위치 주기 수집의 **인증 실패 정지**(v2.590 — 감사 F2, server/CLAUDE.md v2.541 '아직 가드가 없는 주기
 * SSH 수집기' 목록의 첫 항목). 재현: 틀린 비밀번호로 등록한 스위치 1대에 `pollSanSwitchOnce()` 3회 →
 * SSH 연결 3회·비밀번호 시도 6회(주기 5분이면 스위치당 하루 약 576회 실패 로그인 — 계정 잠금 경로).
 * 기본 수집(이 파일)과 포트 사용량 수집(`perfPoller.js`)은 **같은 장비 계정**이라 **같은 정지 기록**을 쓴다 —
 * 한쪽만 멈추면 다른 쪽이 계속 로그인해 잠금은 그대로다. 코어는 `util/authGuard.js` 하나다(v2.535).
 * 규칙: 조용히 멈추지 않는다(`extra.authStopped`) · 자격증명이 바뀌면 자동 재개 · 수동 실행('수집'·'전체 수집'·
 * 연결 테스트)은 막지 않는다 · 자격증명 거부(ssh2 `client-authentication`, REST 로그인 401)만 멈춘다.
 * 정지 id 는 장비 id — 엣지는 자기 몫 장비·자기 정지 파일을 쓰므로 법인 사이에 충돌하지 않는다.
 */
export { sanAuthGuard };
/** 이 결과를 낸 접속처 · 계정 · 비밀번호가 지금 등록부의 것인가 — 못 읽으면 모르므로 아니다. */
function isCurrentDevice(d) { if (registryLoadError()) return false; const r = getDeviceWithSecret(d.id); return !!r && String(r.host ?? '') === String(d.host ?? '') && String(r.username ?? '') === String(d.username ?? '') && r.password === d.password; }
/** 로그인 **결과**를 정지 기록에 적을 때 넘기는 대상 — 옛 값으로 시작한 주기가 늦게 끝나 새 값의 정지를 풀거나 덮지 않게(util/authGuard.js notMine · 재현). */
export const sanResultDev = (d) => ({ ...d, isCurrent: () => isCurrentDevice(d) });
/** v2.935(C-② 반증 L-11): 이 장비를 지금 수집 중인가 — 플로우 작업이 같은 스위치에 세션을 겹치지 않게 기다리는 데 쓴다. */
export const isDeviceCollecting = (id) => _inFlight.has(String(id));

/** 오류가 스위치 **자격증명 거부**인가(출처: ssh2 의 level·정식 문구, REST 로그인의 '인증 실패(401)'). */
export function isSanAuthError(err) {
  if (!err) return false;
  return isSshAuthError(err) || /인증 실패\(401\)/.test(String(err.message || ''));
}

const stopView = authStopView;   // 127회차: 사본 대신 공용(못 읽음 표지 unread 를 떨구지 않는다)

/** 정지 사실을 스냅샷 `extra` 에 싣는다(평문이 아닌 자격증명 지문 포함 — 엣지 위임 장비의 배포 대조용). */
function withAuthStopExtra(snap, full, rec) {
  const fp = credFingerprintParts(full.username, full.password);
  snap.extra = {
    ...(snap.extra || {}),
    authStopped: stopView(rec),
    credFp: { user: fp.user, len: fp.len, hash: fp.hash, space: fp.space, empty: fp.empty, userSpace: fp.userSpace },
    credFpSource: config.agent.centralUrl ? (config.agent.name || 'edge') : 'central',
  };
  return snap;
}

/**
 * 주기 수집에서 정지로 건너뛸 때 — 스냅샷이 정지 사실을 말하게 한다(재시작 뒤 스냅샷이 없어도 '미수집' 이
 * 아니라 '멈췄다' 로 보이게). 이미 같은 기록이 실려 있으면 다시 쓰지 않는다(매 주기 디스크·push 를 늘리지 않게).
 */
function noteAuthStopped(full, rec) {
  const prev = getSnapshot(full.id);
  const cur = prev?.extra?.authStopped;
  if (cur && cur.since === rec.since && cur.attempts === rec.attempts) return;
  const snap = prev ? { ...prev } : emptySnapshot(full);
  if (!prev) snap.error = `인증 실패로 주기 수집을 멈췄습니다 — ${rec.reason}`;
  putSnapshot(withAuthStopExtra(snap, full, rec));
}

function collectorFor(device) {
  if (device.type !== 'brocade') return null;
  return device.collectMethod === 'rest' ? fosRest.collect : fosSsh.collect;
}

/**
 * v2.742(DEV-06): 처리량을 계산하지 않았으면 **왜** 인지 스냅샷에 싣는다(first | gap-too-short | gap-too-long + 상한) — 화면이 사유별로
 * 말한다(예전에는 사유와 무관하게 '두 번째 수집부터 표시'). 이번 수집이 남긴 결과일 때만(부른 시각 ≥ 시작) — 수집이 실패해
 * applyRates 까지 가지 않았으면 직전 주기의 사유를 붙이지 않는다.
 */
export function attachRateReason(snap, deviceId, startedAt) {
  if (!snap?.ok || !snap.extra || snap.extra.rateReady !== false) return snap;
  const rr = lastRateResult(deviceId);
  if (rr && rr.calledAt >= startedAt && !rr.computed) snap.extra = { ...snap.extra, rateReason: rr.reason, rateMaxGapSec: rr.maxGapSec };
  return snap;
}

/**
 * v2.770(점검 R5-E3 추가 — 스토리지 E2-04 와 같은 구조): 같은 장비가 이미 수집 중이면(수동 '지금 수집'·엣지 재수집 묶음) collectOne 은
 *   시작하지 않고 이 값을 돌린다. 예전에는 수동 쪽(collectDeviceNow)만 확인해 주기 수집이 같은 스위치에 SSH 세션을 하나 더 열었고(처리량
 *   델타 간격도 흐트러진다), 먼저 끝난 쪽의 finally 가 남의 _inFlight 항목을 지워 '진행중' 에서 사라지게 했다.
 *   주기 쪽은 실패가 아니라 `inFlightSkipped` 로 따로 센다(인증 정지 null 과 같은 취급 — 새 장애처럼 보이지 않게).
 */
export const IN_FLIGHT_BUSY = Symbol('sanswitch-in-flight');
const MOVED_SKIP = Symbol('sanswitch-moved-skip');   // 옛 접속처의 사본이라 건너뜀 — 인증 정지(null) · 실패로 세지 않는다

/** v3.80: 데모 스냅샷 조립을 한 줄로 — 한 대 조립마다 이벤트 루프 한 바퀴(nextLoopTurn)를 넘긴다(위 collectOne 주석). */
let _demoTurn = Promise.resolve();
function demoBuildInTurn(fn) {
  const run = _demoTurn.then(async () => { await nextLoopTurn(); return fn(); });
  _demoTurn = run.catch(() => {});
  return run;
}
/** 시험 전용 — 데모 조립 줄(위). */
export const _demoBuildInTurnForTest = (fn) => demoBuildInTurn(fn);

async function collectOne(dev, { periodic = false } = {}) {
  // v2.590: **주기 수집만** 인증 실패 정지 장비를 건너뛴다(null = 정지 — 실패로 세지 않는다). 작업 로그에도
  // 남기지 않는다 — 정지 중에는 이벤트가 아니다(상한을 비이벤트로 소진한다 — Horizon v2.535 와 같은 판단).
  if (periodic) {
    const full0 = getDeviceWithSecret(dev.id) || dev;
    const stop = sanAuthGuard.authStopFor(full0);
    if (isMovedStop(stop)) return MOVED_SKIP;   // 기다리는 사이 등록부에서 빠진 장비 — 멈춘 것이 아니다(스냅샷을 되살리지 않는다)
    if (stop) { noteAuthStopped(full0, stop); return null; }
  }
  if (_inFlight.has(dev.id)) return IN_FLIGHT_BUSY; // v2.770 — 확인과 등록 사이에 await 가 없다(같은 틱)
  const startedAt = Date.now();
  // v2.742(DEV-06): 처리량 간격 상한 = max(2시간, 주기 × 3 + 직전 주기 소요) — 주기를 2시간 넘게 둔 현장에서 처리량이 영원히 비지 않게.
  setRateCadence({ intervalMs: pollMs(), runMs: _last.durationMs || 0 });
  const entry = { id: dev.id, name: dev.name || dev.id, at: startedAt };
  _inFlight.set(dev.id, entry);
  try {
    const full = getDeviceWithSecret(dev.id) || dev;
    const fn = collectorFor(full);
    let snap;
    let authErr = null;
    if (!fn) {
      snap = emptySnapshot(full);
      snap.error = `수집기 미구현: ${full.type}`;
    } else if (isMockMode() && isSanDemoId(full.id || dev.id)) {
      // v2.719(감사 R2-03·B2-01): 합성은 데모 장비(mock-san-)에만 — 사람이 등록한 스위치는 mock 모드에서도 예전처럼 실제로 수집한다
      //   (합성 스냅샷이 실장비 스냅샷을 덮지 않게 — pdu·cvp 와 같은 규칙).
      // v2.708 데모: 장비에 접속하지 않는다 — 합성 CLI 출력을 실제 파서(buildSnapshot)에 넣어 스냅샷을 만든다.
      const { store } = await import('../store.js');
      // v2.731(A6-07): 장비마다 매크로태스크 양보 — 데모 분기에는 I/O 가 없어 pool 전체가 마이크로태스크로만 이어져 86대(1,189ms)·260대
      //   (3,412ms)를 한 덩어리로 조립했다(stallwatch '약 5초' 포착). 장비 하나 조립은 6~29ms 라 그 사이마다 다른 요청이 돈다.
      //   live 경로는 SSH I/O 가 이미 양보하므로 해당 없다.
      // v3.80(2026-12-04 프로파일 — 데모 50.8초 224ms): setImmediate 양보는 풀 일꾼(CONCURRENCY=4)마다 따로라 네 일꾼이 **같은 check 단계에서**
      //   잇달아 깨어나 네 대를 한 덩어리로 조립했다(그 사이 타이머 · I/O 차례가 없다). 조립을 한 줄로 세우고 한 대마다 루프 한 바퀴를 넘긴다.
      await sanDemoLayoutsAsync(store.get());   // v3.80: 배치 캐시가 비었거나 스냅샷이 바뀌었으면 양보하며 채운다(아래 동기 조회가 한 덩어리로 만들지 않게)
      snap = await demoBuildInTurn(() => buildSanDemoSnapshot(full, sanDemoLayoutFor(full, store.get()), fosSsh.buildSnapshot, Date.now()));
    } else {
      try {
        // 장비당 타임아웃 — 느린 1대가 전체 주기를 막지 않게(고RTT 법인 대비).
        // v2.417: 결과만 포기하는 race 가 아니라 signal 로 세션을 실제로 끊는다(동시성 상한 실효 유지).
        snap = await withDeadline(DEVICE_TIMEOUT_MS, (signal) => fn(full, { signal }), '수집 타임아웃');
      } catch (e) {
        snap = emptySnapshot(full);
        snap.error = e.message || String(e);
        if (isSanAuthError(e)) authErr = e;
      }
    }
    snap.collectedAt = Date.now();
    snap.durationMs = snap.collectedAt - startedAt;
    attachRateReason(snap, full.id || dev.id, startedAt);
    // v2.590: 자격증명 거부면 주기 수집을 멈추고 그 사실을 스냅샷에 싣는다(조용히 멈추지 않는다).
    if (authErr) {
      const rec = sanAuthGuard.markAuthStopped(full.id || dev.id, sanResultDev(full), snap.error);
      if (!isMovedStop(rec)) withAuthStopExtra(snap, full, rec);
      console.warn(`[sanswitch] ${dev.name || dev.id}: ${authStopLogText(rec)}`);
    } else if (snap.ok) {
      sanAuthGuard.clearAuthStop(full.id || dev.id, { dev: sanResultDev(full) });
    }
    putSnapshot(snap);
    // 작업 로그(v2.516) — 성공/실패 모두 1건. 출처는 이 노드 성격: 중앙(centralUrl 없음)이면
    // 'central', 엣지면 자기 이름(엣지 로컬 로그용 — 중앙 화면엔 엣지 push 를 sanSwitchEdge 가 기록).
    // ⚠ 실패도 반드시 남긴다 — 실패만 사라지면 '왜 값이 없나' 를 추적할 근거가 없어진다.
    try {
      // ⚠ **실패 스냅샷의 포트 수치는 null 이다** — `emptySnapshot` 이 ports 를 0 으로 초기화하므로
      //   그대로 실으면 화면에 '0/0 · 0%' 가 찍혀 **'포트 0개' 라는 사실과 다른 표시**가 된다
      //   (v2.516 실측으로 발견: 도달 불가 장비의 로그가 portsOnline:0 이었다).
      //   '수집 못 함' 과 '진짜 0' 은 구분해야 한다(types.js 정직 표기 규칙).
      const p = snap.ok ? (snap.ports || {}) : {};
      recordActivity({
        deviceId: dev.id, name: snap.name || dev.name || dev.id, host: dev.host || '',
        source: config.agent.centralUrl ? (config.agent.name || 'edge') : 'central',
        ok: !!snap.ok,
        portsOnline: p.online ?? null, portsLicensed: p.licensed ?? null,
        portsFree: p.free ?? null, usedPct: p.usedPct ?? null,
        durationMs: snap.durationMs, error: snap.ok ? null : (snap.error || null), at: startedAt,
      });
    } catch { /* 로그 기록 실패가 수집 결과를 가리지 않게 */ }
    return snap.ok;
  } finally {
    // v2.770: 자기 항목일 때만 지운다(소유 대조) — 다른 실행이 넣은 항목을 지워 '진행중' 에서 사라지게 하지 않는다.
    if (_inFlight.get(dev.id) === entry) _inFlight.delete(dev.id);
  }
}


/**
 * @param {{manual?: boolean}} [opts] manual — 관리자 '전체 수집'. v2.590: 수동 실행은 인증 실패 정지 장비도
 *   1회 시도한다(고쳤는지 확인할 길을 없애지 않는다). 타이머는 인자 없이 부른다(= 주기 수집).
 */
/*  v2.720(감사 R1-03·B2-01): `demoOnly` — 데모 계정의 수동 수집은 데모(mock-) 장비만 돈다(mock 모드에서도 사람이 등록한
 *   스위치는 v2.719 부터 실제로 SSH 수집되므로, 데모 계정이 누르면 실장비 로그인이 된다). 뺀 대수는 skippedNonDemo 로 밝힌다. */
export async function pollSanSwitchOnce({ manual = false, demoOnly = false } = {}) {
  if (_busy) return { ok: false, reason: '이전 수집 진행 중(겹침 방지)' };
  _busy = true;
  const t0 = Date.now();
  let collected = 0; let failed = 0; let authStopped = 0; let movedSkipped = 0;
  try {
    // v2.708: mock 이면 데모 시드(비어 있을 때만), live 는 데모 장비(mock-san-*)를 건너뛴다 — 지어낸 주소로 접속하지 않게.
    if (isMockMode()) await ensureSanSwitchDemo().catch((e) => console.warn(`[sanswitch] 데모 시드 실패: ${e.message}`));
    const allDevs = devicesForThisNode().filter((d) => isMockMode() || !isSanDemoId(d.id));
    const devices = demoOnly ? allDevs.filter((d) => isSanDemoId(d.id)) : allDevs;
    const skippedNonDemo = allDevs.length - devices.length;
    // v2.689(C-06): 등록부에서 빠진 장비의 명령 조사 캐시를 정리한다(등록부를 못 읽은 주기는 건너뛴다 — 빈 목록이 전부 삭제가 되지 않게).
    if (!registryLoadError()) fosSsh.pruneCaps(new Set(allDevs.map((d) => fosSsh.capsKeyOf(d))));
    const inFlightIds = []; // v2.770: 이미 수집 중이라 이번 주기에 건너뛴 장비(실패 아님)
    await pool(devices, CONCURRENCY, async (d) => {
      const r = await collectOne(d, { periodic: !manual });
      if (r === null) authStopped++;
      else if (r === IN_FLIGHT_BUSY) inFlightIds.push(String(d.id));
      else if (r === MOVED_SKIP) movedSkipped++;
      else if (r) collected++; else failed++;
    });
    const inFlightSkipped = inFlightIds.length;
    // 무음 금지 — 상태(inFlightSkipped)와 콘솔에 남긴다. 장비 id 만(주소·자격증명 없음), 앞 10개.
    if (inFlightSkipped) console.log(`[sanswitch] 이미 수집 중인 장비 ${inFlightSkipped}대는 이번 주기에서 건너뜀(실패 아님): ${inFlightIds.slice(0, 10).join(', ')}${inFlightSkipped > 10 ? ' …' : ''}`);
    _last = { at: Date.now(), collected, failed, authStopped, ...(inFlightSkipped ? { inFlightSkipped } : {}), ...(movedSkipped ? { movedSkipped } : {}), durationMs: Date.now() - t0, total: devices.length, ...(demoOnly ? { demoOnly: true, skippedNonDemo } : {}) };
    return { ok: true, ..._last };
  } finally {
    // v2.732(감사 B6-02): 장비마다 파일 전체를 다시 쓰지 않고 **주기 끝에 한 번** 쓴다(store.js 머리말). 실패는 store 가 콘솔·상태에 남긴다.
    // v3.80: 비동기 판(장비 단위 직렬화 + 비동기 원자 쓰기) — 동기 판은 데모 13.7MB 에서 주 스레드를 멈췄다. 던지지 않는다.
    try { await flushSnapshotsAsync(); } catch { /* store 가 남긴다 */ }
    _busy = false;
  }
}

/**
 * 단건 즉시 수집(중앙 UI '수집' 버튼 — 중앙 직접 수집 장비용).
 * v2.720(감사 B2-01): `demoOnly` 면 데모(mock-) 장비가 아닐 때 접속하지 않고 `{skipped, demoOnly, reason}` 을 돌려준다(참 값 —
 *   호출부는 false(수집 중)와 구분해 읽는다).
 */
export async function collectDeviceNow(id, { demoOnly = false, flush = true } = {}) {
  const dev = devicesForThisNode().find((d) => d.id === id) || getDeviceWithSecret(id);
  if (!dev) throw new Error('이 노드가 수집하는 장비가 아닙니다.');
  if (demoOnly && !isSanDemoId(dev.id)) return { ok: false, skipped: true, demoOnly: true, reason: DEMO_ONLY_REASON };
  if (!isMockMode() && isSanDemoId(dev.id)) throw new Error('데모(mock) 장비는 live 모드에서 수집하지 않습니다 — 지우거나 데모 모드에서 보세요.');
  // 폴러와 가드를 공유한다(CLAUDE.md '수동 실행 API 도 같은 가드') — 같은 스위치에 SSH 세션이 겹치면
  // in-flight 상태가 먼저 끝난 쪽에 지워지고 처리량 델타 간격이 흐트러진다.
  if (_inFlight.has(dev.id)) return false;
  // v2.732(B6-02): 단건은 끝나면 바로 쓴다(주기 끝 flush 를 기다리지 않게). v2.733(C4-02): 여러 대를 차례로 수집하는 엣지 재수집
  //   묶음(agent/sanSwitchConfigPull.js)은 `flush:false` 로 부르고 묶음 끝에 한 번 쓴다 — 예전에는 이 인자가 없어 넘겨도 무시됐다.
  try { await collectOne(dev); } finally { if (flush) { try { await flushSnapshotsAsync(); } catch { /* store 가 남긴다 */ } } }
  return true;
}

/**
 * 연결 테스트(등록 화면) — **스냅샷을 저장하지 않는다**. 아직 등록 전이거나 수정 중인 값으로
 * 도는 것이라, 저장하면 화면에 유령 장비가 생긴다(스토리지의 testDeviceConnection 과 동일 규칙).
 * SSH 방식은 CLI 원문을 함께 돌려줘, 파싱이 빗나갔을 때 운영자가 실제 출력을 보고 판단할 수 있게 한다.
 */
/**
 * v2.421: 단계별 추적(trace) + 사전 점검(DNS·TCP) + 실패 분류(phase/hint).
 *  - `trace(msg, level)` 를 주면 진행 상황을 실시간으로 받는다(테스트 실행 화면이 폴링으로 보여준다).
 *  - `verbose` 면 SSH 프로토콜 단계 로그(ssh2 debug — ssh -vvv 상당)까지 남긴다.
 *  - 사전 점검은 **접속이 어디서 막히는지**를 분리한다: DNS 해석 → TCP 연결(10초) 을 먼저 따로 해 보고
 *    실패하면 SSH 를 시도하지 않고 그 단계에서 끝낸다(readyTimeout 60초를 기다리며 "멈춘" 것처럼 보이지 않게).
 */
// v2.770(점검 R5-E3-3): 테스트 수집은 `noRates` — 실장비 id(b.id)로 돌아도 처리량 기준값(rates._prev·_last)을 덮지 않는다.
//   id 는 바꾸지 않는다 — 결과 매칭(testRuns·엣지 대행 sanswitch-test-result)은 run id 이고 device.id 를 쓰지 않는다. 임시 id 로 우회하면 _prev 에 테스트마다 항목이 쌓인다.
export async function testDeviceConnection(device, { timeoutMs = 60_000, trace = null, verbose = false, ranOn = '중앙', maySend = null } = {}) {
  const t0 = Date.now();
  const tracer = makeTracer(t0);
  const say = (m, lv = 'info') => { tracer.push(m, lv); try { trace?.(m, lv); } catch { /* */ } };
  const rest = device.collectMethod === 'rest';
  const port = rest ? (Number(device.httpsPort) || 443) : (Number(device.sshPort) || 22);
  let phase = 'dns'; const log = secretLog();   // 시한이면 withDeadline 이 오류를 바꿔 던진다 — 비밀번호를 보낸 뒤였는지는 오류가 아니라 이 기록으로 본다
  const done = (r) => {
    if (r.ok !== true) sanAuthGuard.testFailed(device);
    const cleared = r.ok === true && sanAuthGuard.clearByTest(device, getDeviceWithSecret(device.id));   // 저장된 접속처 · 자격 그대로 통했다 — 이 노드(중앙 · 위임이면 그 엣지)의 정지를 푼다
    if (cleared) say('저장된 비밀번호로 로그인됐으므로 인증 실패로 멈춘 주기 수집을 다시 시작합니다');
    return { ...r, ...(cleared ? { authStopCleared: true } : {}), ms: Date.now() - t0, trace: tracer.lines, traceDropped: tracer.dropped, ranOn, verbose };
  };
  try {
    say(`연결 테스트 시작 — ${device.type}/${rest ? 'REST' : 'SSH'} ${device.host}:${port} 계정=${device.username || '(없음)'}${device.vfId ? ` VF=${device.vfId}` : ''} 실행 위치=${ranOn} 제한 ${Math.round(timeoutMs / 1000)}초${verbose ? ' [자세히: SSH 프로토콜 로그 포함]' : ''}`);
    if (device.type !== 'brocade') throw new Error(`수집기 미구현: ${device.type}`);
    // 사전 점검 — DNS·TCP 를 따로 재서 '어디서 막히는지' 분리
    const pre = await precheckTarget(device.host, port, { trace: say, timeoutMs: Math.min(10_000, timeoutMs) });
    if (!pre.ok) { phase = pre.phase; throw new Error(pre.reason); }
    phase = rest ? 'rest' : 'ssh-handshake';
    if (rest) {
      const snap = await withDeadline(timeoutMs, (signal) => fosRest.collect(device, { signal, trace: say, noRates: true, maySend, log }), '테스트 타임아웃');
      say(`완료 — 이름 ${snap.name || '—'} 모델 ${snap.model || '—'} FOS ${snap.fabricOs || '—'} 포트 ${snap.ports?.online ?? '—'}/${snap.ports?.licensed ?? '—'}`);
      return done({ ok: true, snap: summary(snap), cliRaw: [], phase: 'done' });
    }
    const wrapped = (m, lv) => { if (/세션 준비 완료/.test(String(m))) phase = 'exec'; else if (/핸드셰이크 완료/.test(String(m))) phase = 'ssh-auth'; say(m, lv); };
    // v2.741(감사 DEV-02 후속): 세션 예산은 테스트 시한보다 짧아야 한다 — 기본 예산(100초)이 테스트 시한(60초)보다 길면 예산 가드가
    //   발동하기 전에 시한이 먼저 던져 모은 출력이 통째로 버려진다. 남는 10초는 세션 정리·요약 몫이다.
    const budgetMs = Math.max(5_000, timeoutMs - 10_000);
    const { snap, raw } = await withDeadline(timeoutMs, (signal) => fosSsh.collect(device, { withRaw: true, signal, trace: wrapped, verbose, budgetMs, noRates: true, maySend, log }), '테스트 타임아웃');
    say(`완료 — 이름 ${snap.name || '—'} 모델 ${snap.model || '—'} FOS ${snap.fabricOs || '—'} 포트 ${snap.ports?.online ?? '—'}/${snap.ports?.licensed ?? '—'} (${Date.now() - t0}ms)`);
    return done({ ok: true, snap: summary(snap), cliRaw: raw, phase: 'done' });
  } catch (e) {
    const reason = e.message || String(e);
    const c = classifyFailure(reason, phase, { agentDelegated: !!String(device.agent || '').trim(), ranOn });
    say(`실패(${c.phase}): ${reason}`, 'error');
    return done({ ok: false, reason, phase: c.phase, hint: c.hint, ...(isAuthFailureText(reason) ? {} : log.mark()), ...heldMark(e) });   // SSH 의 거부는 오류로만 온다
  }
}

const summary = (s) => ({
  name: s.name, model: s.model, fabricOs: s.fabricOs, serial: s.serial, domainId: s.domainId,
  switchState: s.switchState,
  ports: { total: s.ports.total, licensed: s.ports.licensed, online: s.ports.online, free: s.ports.free, usedPct: s.ports.usedPct },
  sections: s.sections,
});

/**
 * v2.708 데모 시드(mock 에서만, 등록부가 비어 있을 때만) — 장비 등록 + 스냅샷 즉시 생성 + 포트 사용량 7일 백필.
 * 화면 조회 라우트도 부른다(폴러 첫 주기 25초를 기다리지 않게). live 에서는 null.
 */
export async function ensureSanSwitchDemo() {
  if (!isMockMode()) return null;
  if (sanDemoDone()) return sanDemoDone();   // 끝났으면 법인 축 계산도 다시 하지 않는다(조회 라우트가 매번 부른다)
  const { store } = await import('../store.js');
  const { importSamples } = await import('./perfDb.js');
  const { loadPerfSettings } = await import('./perfSettings.js');
  const { recordRun } = await import('./healthHistory.js');
  const { checkDevice, checkPorts } = await import('./healthCheck.js');
  // 법인 축은 다른 데모 화면(스토리지·PDU)과 같은 규칙: 관리자 할당 → 데모 법인('<도시> 법인' — PDU 데모 demoCorps 가 만든다)
  //   → vCenter id 그대로. 다르게 두면 같은 vCenter 가 화면마다 다른 법인으로 보인다.
  const snapshot = store.get();
  const dcByVc = new Map();
  try {
    const { demoCorps } = await import('../mock/demo/pdu.js');
    await demoCorps(snapshot);
    const dcs = await import('../datacenter/store.js');
    const list = dcs.listDatacenters();
    const assign = dcs.getDatacenterAssign() || {};
    for (const vc of snapshot?.vcenters || []) {
      const id = String(vc.id || '');
      if (typeof assign[id] === 'string' && assign[id]) { dcByVc.set(id, assign[id]); continue; }
      const city = String(vc.location?.city || '').trim();
      const hit = city && list.find((d) => String(d.name || '').trim() === `${city} 법인`);
      if (hit) dcByVc.set(id, String(hit.id));
    }
  } catch { /* 법인 축을 못 정하면 vCenter id 를 그대로 쓴다 */ }
  return ensureSanDemo({
    snapshot, registry: { listDevices, seedDemoDevices },
    putSnapshot, recordActivity, buildSnapshot: fosSsh.buildSnapshot, importSamples, recordRun, checkDevice, checkPorts,
    dcOf: (id) => dcByVc.get(String(id)) || id,
    retentionDays: loadPerfSettings().retentionDays,
  });
}

export function startSanSwitchPoller() {
  if (_timer) return;
  // v3.80: 스냅샷 파일을 비동기로 미리 읽는다 — 첫 조회 · 파트 장애 첫 점검이 동기로 읽지 않게(store.js preloadSnapshots).
  preloadSnapshots().catch(() => {});
  // 기동 25초 후 첫 수집(스토리지 폴러 15초와 겹치지 않게 어긋냄), 이후 현재 주기로 재무장.
  _timer = startAdaptiveTimer(pollMs, () => pollSanSwitchOnce(), { firstDelayMs: 25_000, name: 'SAN 스위치 수집' });
}

export function sanSwitchPollerStatus() {
  return { ..._last, intervalMs: pollMs(), busy: _busy, inFlight: [..._inFlight.values()], concurrency: CONCURRENCY, snapshotSave: snapshotStoreStatus(), ...(isMockMode() ? { demo: true } : {}) };
}

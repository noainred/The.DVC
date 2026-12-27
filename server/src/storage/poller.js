/**
 * storage/poller.js — 스토리지 수집 폴러(v2.302).
 * 이 노드 몫 장비(registry.devicesForThisNode)를 주기 수집해 store 에 최신 스냅샷을 둔다.
 * CLAUDE.md 폴러 규칙: 재진입 가드(이전 주기 미완이면 스킵) + 장비 병렬 3개 제한 + 장비당
 * 타임아웃(수집기 내부 15초 × 섹션) — 느린 장비 1대가 전체 주기를 못 막게.
 * 새 타입 추가 시 COLLECTORS 에 한 줄(types.js 절차 ①의 연결 지점).
 */
import { config } from '../config.js';
// v2.528: 인증 실패(401) 장비는 주기 수집을 멈춘다(계정 잠금 방지) + 자격증명 지문 표시.
import { isAuthFailure, markAuthStopped, clearAuthStop, authStopFor, storageAuthGuard } from './authGuard.js';
import { credKeyOf, isMovedStop } from '../util/authGuard.js';
import { credFingerprintParts } from '../util/credFingerprint.js';
import { devicesForThisNode, getDeviceWithSecret, registryLoadError } from './registry.js';
import { putSnapshot, flushSnapshotsQueued, snapshotStoreStatus } from './store.js';
import { emptySnapshot } from './types.js';
import * as isilon from './collectors/isilon.js';
import * as powerstore from './collectors/powerstore.js'; // v2.309
import * as unity from './collectors/unity.js';           // v2.309
import * as xtremio from './collectors/xtremio.js';       // v2.310
import * as powermax from './collectors/powermax.js';     // v2.310(vmax·powermax 공용 — 같은 Unisphere REST)
import * as vplex from './collectors/vplex.js';           // v2.311(vplex·metronode 공용 — 같은 Element Manager REST 계열)
import { collectAreasOnce } from './areasCollector.js';
import { areasExtraFields } from './onefsAreaSummary.js'; // v2.730 검토 I-03
import { enabledAreas, ONEFS_AREAS } from './onefsCatalog.js';
import { saveCapacityPoint, saveAreaResults, saveNodeLoadPoint, saveIfaceState } from './db.js';
import { recordActivity } from './activityLog.js';
import { runtimeIntervals, runtimeIntervalSource, centralIntervalsInfo, startAdaptiveTimer, applyOwnIntervals } from './intervals.js';

import { whenFirstConfigPullSettled } from './firstPullGate.js'; // v3.41.1 — 엣지의 첫 수집은 첫 설정 pull 뒤
import { isiDeviceTimeoutFor } from './isiTimeouts.js'; // v3.39.0 — Isilon SSH 장비 시한(명령 대기 설정값에서 계산)
import { withDeadline, deadlineMs } from '../proxy/sshExec.js';
import { poolRun } from '../util/pool.js'; // v2.575 IMP-08 — 동시성 풀 단일 소스
// v2.708 데모(mock): 등록부 시드·이력 백필·타입별 합성 스냅샷. live 에서는 mock- 장비를 건너뛴다.
import { isMockMode, ensureStorageDemo, demoStorageSnapshot, isDemoId, demoIsilonAreas } from '../mock/demo/storage.js';
import { envPositive, ENV_INT_MAX } from '../util/envNumber.js'; // 결정(56~75 남긴 것) 57 · 58: 시한 · 개수 env 의 Infinity · 2^31 초과 · 음수는 기본값(예전 `Math.max(하한, Number(env) || 기본)` 은 Infinity · 3e9 를 통과시켜 setTimeout 이 1ms 로 바꿨다 · 개수는 무제한)
/** 장비당 수집 타임아웃 — 느린 어레이 1대가 전체 주기를 막지 않게(기본 3분, 하한 30초). */
const DEVICE_TIMEOUT_MS = Math.max(30_000, envPositive(process.env.STORAGE_DEVICE_TIMEOUT_MS, 180_000, { max: ENV_INT_MAX }));
/**
 * 엣지의 첫 수집이 첫 설정 pull 을 기다리는 상한(v3.41.1 — `storage/firstPullGate.js`). 첫 수집은 예전처럼 기동 15초 뒤에 시작하고, 그때 첫 pull
 * (기동 10초 뒤 시작 · 한 번의 시한 20초)이 아직 안 끝났으면 그 끝이나 이 상한까지만 기다린다. 15초 + 이 값 ≥ 10초 + 20초 여야 한 번의 시한을 덮는다.
 */
export const EDGE_FIRST_PULL_WAIT_MS = 25_000;
/**
 * v3.39.0: 장비별 수집 시한. **Isilon SSH 장비만** 설정값(PowerScale SSH 명령 대기 — 설정 › 수집 주기·임계 › 스토리지 수집 주기)에서 계산한다
 * (`isiTimeouts.js` — max(위 시한, 명령 대기 + 2분)). 명령 대기만 늘리고 이 시한을 그대로 두면 `withDeadline` 이 먼저 끊어 이미 받은
 * `isi status` 까지 버린다(v2.528 Unity 회귀와 같은 유형). 조건은 수집기 분기(`collectors/isilon.js` — `collectMethod !== 'api'`)와 같아야 한다.
 * 상수가 아니라 **매번 계산**한다 — 중앙이 값을 바꾸면 다음 수집부터 먹는다.
 */
export function deviceTimeoutMsFor(dev) {
  return dev?.type === 'isilon' && dev?.collectMethod !== 'api'
    ? isiDeviceTimeoutFor(runtimeIntervals().isiCmdTimeoutMs, DEVICE_TIMEOUT_MS)
    : DEVICE_TIMEOUT_MS;
}
// v2.598 T2598-01: OneFS 영역 수집(66 엔드포인트 직렬)의 시한 — 예전엔 없어서 응답 없는 장비 하나가 최대 약 16.5분
// 동안 폴러의 재진입 가드를 붙잡았다. 장비 수집 시한과 따로 둔다(고RTT 현장의 정상 영역 수집이 3분을 넘을 수 있다).
const AREAS_TIMEOUT_MS = Math.max(60_000, envPositive(process.env.STORAGE_AREAS_TIMEOUT_MS, 300_000, { max: ENV_INT_MAX }));
const COLLECTORS = { isilon: isilon.collect, powerstore: powerstore.collect, unity480: unity.collect,
  xtremio: xtremio.collect, vmax: powermax.collect, powermax: powermax.collect,
  vplex: vplex.collect, metronode: vplex.collect };
// 주기는 상수가 아니라 **매번 조회**한다(v2.409) — 중앙이 배포한 값(storage/intervals.js)이
// 즉시 반영되게. 예전에는 모듈 로드 시 env 로 굳어 있어 주기를 바꾸려면 엣지 재시작이 필요했다.
const pollMs = () => runtimeIntervals().pollMs;
const areasEveryMs = () => runtimeIntervals().areasMs;
const _areasAt = new Map(); // deviceId → 마지막 영역 수집 시각(메모리 — 재시작 시 첫 주기에 재수집)
/**
 * v2.689(C-06): 등록부에서 빠진 장비의 영역 수집 시각을 지운다(예전엔 지우는 곳이 없어 프로세스 수명 내내 남았다).
 * 이번 주기 장비(liveIds)는 절대 지우지 않는다. 등록부를 못 읽은 주기는 호출부가 부르지 않는다(빈 목록 = 전부 삭제가 아니게).
 */
export function pruneAreasAt(liveIds, store = _areasAt) {
  const live = liveIds instanceof Set ? liveIds : new Set(liveIds || []);
  let removed = 0;
  for (const id of [...store.keys()]) if (!live.has(id)) { store.delete(id); removed += 1; }
  return removed;
}
/** 테스트 전용 */
export function _peekAreasAt() { return _areasAt; }
let _timer = null;
let _busy = false;
let _last = { at: 0, collected: 0, failed: 0 };
// 진행중(in-flight) 장비 — 화면 '작업 로그'의 '진행중' 구획이 이걸 읽는다(deviceId → {id,name,at}).
// collectOne 시작에 추가하고 finally 에서 제거해, 수집이 죽어도 유령으로 남지 않게 한다.
const _inFlight = new Map();
/** v3.114: 진행 중 항목 → { key, done } — 항목 객체에 싣지 않는다(상태 응답 `inFlight` 가 항목을 그대로 내보낸다 · 자격 지문 · 주소가 새면 안 된다). */
const _flightMeta = new WeakMap();
/**
 * v3.114(반증 1 — 재현): 수집이 **어떤 접속 정보로 시작했는가**(자격 지문 + 주소 · 포트 · 수집 방식 — 평문 없음).
 *   엣지가 옛 비밀번호로 수집하는 도중에 새 비밀번호가 도착하면, '이미 수집 중 — 그 결과로 대신' 은 옛 비밀번호의 인증 실패를
 *   새 비밀번호의 결과처럼 보이게 한다(사용자 신고 증상의 재발). 진행 중 항목의 이 값과 지금 등록부 값이 다르면 그 수집은 '낡은' 것이다.
 */
export function collectKeyOf(dev) {
  if (!dev) return '';
  return [credKeyOf(dev), String(dev.host || ''), String(dev.sshPort || ''), String(dev.collectMethod || ''), String(dev.type || '')].join('|');
}
/** 진행 중 수집의 접속 키(없으면 null) — 엣지 '지금 수집' 대기열이 낡은 수집인지 가릴 때 쓴다. */
export function inFlightKeyOf(id) { const e = _inFlight.get(String(id)); return e ? (_flightMeta.get(e)?.key ?? null) : null; }
/** 한 장비 수집이 붙잡을 수 있는 가장 긴 시간(장비 시한 + 영역 수집 시한) — 낡은 수집을 기다리는 상한. */
export function inFlightMaxMsFor(dev) { return deviceTimeoutMsFor(dev) + AREAS_TIMEOUT_MS; }
/**
 * v2.770(점검 R5-E2-04): 같은 장비가 이미 수집 중이면(수동 '지금 수집'·엣지 재수집 묶음) collectOne 은 시작하지 않고 이 값을 돌린다.
 *   예전에는 수동 쪽(collectDeviceNow)만 확인해 주기 수집이 같은 어레이에 세션을 하나 더 열었고(Unity 세션 최대 150초), 먼저 끝난 쪽의
 *   finally 가 남의 _inFlight 항목을 지워 '진행중' 에서 사라지게 했으며, 늦게 끝난 옛 결과가 최신 스냅샷을 덮을 수 있었다.
 *   주기 쪽은 이것을 실패가 아니라 `inFlightSkipped` 로 따로 센다(인증 정지 null 과 같은 취급 — 새 장애처럼 보이지 않게).
 */
export const IN_FLIGHT_BUSY = Symbol('storage-in-flight');
/*
 * v2.932(2차 ⑨): 경량 표본 폴러(nodeLoadPoller.js)와 장비 점유를 나눈다 — 같은 장비에 세션을 둘 열지 않는다(Unity 세션 상한·SSH 로그인 수).
 *  · 표본은 **수집 주기가 그 장비를 잡고 있으면 건너뛴다**(IN_FLIGHT_BUSY — 1시간 수집이 우선).
 *  · 수집 주기가 시작될 때 표본이 진행 중이면 **그 표본이 끝날 때까지 기다린다**(표본 시한 60초가 상한) — 표본 때문에 1시간 수집이
 *    한 주기 빠지는 쪽이 더 나쁘다(그 장비의 용량·영역·노드 상태가 2시간 묵는다). 기다린 뒤 다시 점유를 확인한다(같은 틱).
 */
const _sampleFlight = new Map(); // deviceId → Promise(진행 중 표본)
/** 표본 폴러 전용 — 점유 중이면 IN_FLIGHT_BUSY(시작하지 않는다), 아니면 fn 의 결과. */
export function runSampleExclusive(dev, fn) {
  const id = dev?.id;
  if (id == null || _inFlight.has(id) || _sampleFlight.has(id)) return Promise.resolve(IN_FLIGHT_BUSY);
  const p = Promise.resolve().then(fn).finally(() => { if (_sampleFlight.get(id) === p) _sampleFlight.delete(id); });
  _sampleFlight.set(id, p);
  return p;
}
export function sampleInFlightIds() { return [..._sampleFlight.keys()]; }

const MOVED_SKIP = Symbol('moved-skip');   // 옛 접속처의 사본이라 건너뜀 — 인증 정지(null) · 실패로 세지 않는다

async function collectOne(dev, { periodic = false } = {}) {
  // v2.528: **주기 수집만** 인증 실패 장비를 건너뛴다. 수동 실행('지금 수집'·연결 테스트)은
  // 사람이 1회 누르는 것이라 잠금 위험이 없고, 막으면 '고쳤는지 확인할 길' 이 사라진다.
  if (periodic) {
    const stop = authStopFor(getDeviceWithSecret(dev.id) || dev);   // 차례가 온 순간의 등록부로 묻는다(주기 시작 때의 목록은 옛 접속처일 수 있다 — util/authGuard.js '접속처를 고치면')
    if (isMovedStop(stop)) return MOVED_SKIP;   // 기다리는 사이 등록부에서 빠진 장비 — 멈춘 것이 아니다
    if (stop) return null;
  }
  const sp = _sampleFlight.get(dev.id);
  if (sp) await sp.catch(() => {}); // v2.932 — 진행 중인 5분 표본이 끝날 때까지(≤ 표본 시한). 실패해도 상관없다 — 점유만 본다.
  if (_inFlight.has(dev.id)) return IN_FLIGHT_BUSY; // v2.770(R5-E2-04) — 확인과 등록 사이에 await 가 없다(같은 틱)
  const startedAt = Date.now();
  // v3.114: key(접속 키) · done(끝 신호) — 낡은 수집을 기다렸다 새 정보로 다시 도는 '지금 수집'(collectDeviceNow waitStaleMs)이 쓴다.
  let markDone;
  const done = new Promise((r) => { markDone = r; });
  //   ⚠ 키는 **비밀을 연** 레코드로 만든다 — 주기 수집이 넘기는 레코드(등록부 원본)는 봉인된 비밀번호라 지문이 달라 늘 '낡음' 으로 읽힌다(그러면 같은 정보로 두 번 로그인).
  let keyDev = dev;
  try { keyDev = getDeviceWithSecret(dev.id) || dev; } catch { keyDev = dev; }
  const entry = { id: dev.id, name: dev.name || dev.id, at: startedAt };
  _flightMeta.set(entry, { key: collectKeyOf(keyDev), done });
  _inFlight.set(dev.id, entry);
  try {
    return await collectOneInner(dev, startedAt);
  } finally {
    // v2.770(R5-E2-04): 자기 항목일 때만 지운다(소유 대조) — 다른 실행이 넣은 항목을 지워 '진행중' 에서 사라지게 하지 않는다.
    if (_inFlight.get(dev.id) === entry) _inFlight.delete(dev.id);
    markDone();
  }
}

/** mock 모드 Isilon 영역 — 합성 결과를 실제 수집기와 같은 DB 경로로 저장한다(장비 접속 없음). */
async function saveDemoAreas(dev) {
  const r = demoIsilonAreas(dev, enabledAreas(), ONEFS_AREAS.filter((a) => a.enabled === false));
  // v2.719(감사 B2-02)의 '사람 등록 장비면 저장 안 함' 분기는 v2.720(감사 R1-05)에 지웠다 — 이제 이 함수는 데모 장비(mock-)에만 불린다
  //   (합성 조건 `useDemoSynth`). 사람이 등록한 Isilon 은 mock 모드에서도 실제 영역 수집을 탄다.
  try { await saveAreaResults(dev.id, r.results); } catch (e) { console.warn(`[storage-areas] 데모 DB 저장 실패(${dev.id}): ${e.message}`); }
  const { results: _drop, ...rest } = r; // 원문(results)은 DB 로만 — 스냅샷에 싣지 않는다
  return rest;
}

/**
 * v2.720(감사 R1-05·B2-04): 합성 스냅샷 조건 — **mock 모드 + 데모 장비(mock-)** 일 때만. SAN·PDU·CVP(v2.719)와 같은 규칙.
 *   예전엔 isMockMode() 하나라 mock 포탈에 사람이 등록한 장비도 합성 스냅샷이 실측처럼 저장되고 용량 이력(capacity_daily, 5년)에
 *   합성 행이 쌓였다. 사람이 등록한 장비는 mock 모드에서도 실제로 수집한다(CLAUDE.md v2.708 규칙).
 */
export const useDemoSynth = (dev) => isMockMode() && isDemoId(dev?.id);

async function collectOneInner(dev, startedAt) {
  const fn = COLLECTORS[dev.type];
  const full = getDeviceWithSecret(dev.id) || dev;
  let snap;
  if (!fn) { snap = emptySnapshot(full); snap.error = `수집기 미구현: ${dev.type}`; }
  else if (useDemoSynth(dev)) { // v2.720(감사 R1-05): 데모 장비만. v2.708: 판정은 mock/demo/flags.js(런타임 데이터 소스 설정 반영 — 미설정이면 config.dataSource 와 같다). v2.310 수정: config.mode 는 미존재 키(항상 undefined)라 mock 분기가 죽어 있었음 — 확립 패턴(dataSource)으로 교정
    // mock 모드(개발): 결정적 가짜 스냅샷 — UI/집계/push 흐름 검증용.
    // ⚠ 이 값들은 **가짜**다. 예전에는 그 사실이 version 문자열의 '(mock)' 괄호로만 드러나서,
    //   PowerStore 장비에 'OneFS 9.4.0(mock)' 이 찍혀도 진짜 수집값처럼 보였다(실제 사용자 혼동).
    //   extra.mock 플래그를 세워 UI 가 배지·배너로 분명히 표시하게 한다 — 스냅샷은 중앙으로
    //   push 되므로 이 플래그가 엣지의 mock 을 중앙 화면에서도 드러낸다.
    // v2.708: 타입별로 다른 합성 스냅샷(노드·풀·용량·경보·전력, 일부 노드 비정상·한 대 수집 실패)을
    //   mock/demo/storage.js 가 만든다(extra.mock·extra.demo 를 그대로 싣는다 — MOCK 배지가 그대로 뜬다).
    snap = demoStorageSnapshot(full, startedAt);
  } else {
    // 장비당 타임아웃(v2.417) — 예전에는 없었다(CLAUDE.md 'per-vCenter 타임아웃' 규약 위반). SSH 계열
    // 수집기는 device._signal 을 withSsh creds 로 넘겨 기한 만료 시 세션을 실제로 끊는다.
    // v2.425: SSH 계열은 device._signal, REST 계열은 opts.signal 을 읽는다 — 양쪽에 넘겨야 어느 수집기든 실제로 끊긴다(리뷰 #4).
    try { snap = await withDeadline(deviceTimeoutMsFor(full), (signal) => fn({ ...full, _signal: signal }, { signal }), '수집 타임아웃'); }
    catch (e) { snap = emptySnapshot(full); snap.error = e.message; }
  }
  // ⚠ 스냅샷 저장(회귀 수정 — v2.310 적대적 검증에서 확정): v2.308 리팩터가 이 무조건
  // putSnapshot 을 saveCapacityPoint 로 '교체'하면서 삭제해 버려, 정규/수동 수집 결과가
  // 스토어(localSnapshots)에 안 들어가 UI 조회·엣지 push 가 전부 빈손이 되는 회귀가 있었다
  // (isilon 만 아래 60분 areas 분기의 재저장으로 우연히 살아 있었음). 성공/실패 모두 저장한다 —
  // 실패 스냅샷(error·섹션 상태)도 화면에 정직하게 보여야 한다(types.js sections 계약).
  putSnapshot(snap);
  // 용량 시계열(v2.308) — 성공 수집마다 1점 적재(추이 그래프/DB 저장 요구).
  try { await saveCapacityPoint(snap); } catch { /* DB 비활성 환경 — 스냅샷 경로는 계속 */ }
  // v2.926 — 노드 부하(네트워크·디스크·CPU) 시계열. 노드 값이 없는 타입은 nodeLoadRowsOf 가 'no-load' 로 건너뛴다(던지지 않는다).
  try { await saveNodeLoadPoint(snap); } catch { /* DB 비활성 — 스냅샷 경로는 계속 */ }
  // v3.35.0 — Unity 인터페이스 상태 · 속도/링크 변화(포트가 없거나 다른 타입이면 'no-ports' 로 건너뛴다 — 던지지 않는다).
  try { await saveIfaceState(snap); } catch { /* DB 비활성 — 스냅샷 경로는 계속 */ }
  // OneFS API 전 영역 수집(v2.308, 40개 표) — 스냅샷보다 무거워 별도 주기(기본 60분)로.
  // mock 모드는 요약만 시뮬레이션. 실패는 영역별 요약에 그대로 남는다(은폐 금지).
  if (snap.ok && dev.type === 'isilon') {
    const last = _areasAt.get(dev.id) || 0;
    if (Date.now() - last >= areasEveryMs()) {
      _areasAt.set(dev.id, Date.now());
      try {
        // v2.709: mock 은 전 영역을 합성해 DB 에도 저장한다(예전엔 요약 2줄만 지어내 '영역 상세' 창이 비었다).
        const r = useDemoSynth(dev)
          ? await saveDemoAreas(full)
          // 시한이 끊어도 collectAreasOnce 는 던지지 않고 모은 결과를 저장·반환한다(stopped:'deadline').
          : await withDeadline(AREAS_TIMEOUT_MS, (signal) => collectAreasOnce(full, { signal }), '영역 수집 타임아웃');
        // v2.730(검토 I-03): 영역마다 예정·시도·미시도 엔드포인트와 부분 수집 여부를 싣는다 — 필드 조립은 실제 수집·데모가
        //   같은 함수(onefsAreaSummary.areasExtraFields)를 지난다. `areasNotTried` 는 예전처럼 영역 개수다.
        snap.extra = { ...snap.extra, ...areasExtraFields(r) };
        putSnapshot(snap); // 요약 갱신분 재저장(push 가 최신 요약을 실어가게)
      } catch (e) { snap.extra = { ...snap.extra, areasError: e.message }; putSnapshot(snap); }
    }
  }
  // ── v2.528 인증 실패 처리 ──────────────────────────────────────────────────
  // 401/403 은 재시도해도 결과가 같고 **계정만 잠근다**. 그 장비의 주기 수집을 멈추고,
  // 멈췄다는 사실·사유·엣지가 실제로 쓴 자격증명 지문을 스냅샷에 실어 화면이 말하게 한다
  // (조용히 멈추면 사용자는 수집이 되는 줄 안다 — authGuard.js 규칙 1).
  if (isAuthFailure(snap)) {
    const rec = markAuthStopped(dev.id, full, snap.error || '인증 실패');
    if (!isMovedStop(rec)) {   // 고치기 전 접속처의 늦은 거부면 멈춘 것이 아니다 — '인증 정지' 를 싣지 않는다
      const fp = credFingerprintParts(full.username, full.password);
      snap.extra = {
        ...(snap.extra || {}),
        authStopped: { since: rec.since, attempts: rec.attempts, reason: rec.reason },
        // ⚠ 평문이 아니다 — 계정명·길이·비복원 해시뿐(credFingerprint.js 규칙 1).
        //   중앙 등록값과 눈으로 대조해 '배포가 상했나' vs '장비 비밀번호가 다른가' 를 가른다.
        credFp: { user: fp.user, len: fp.len, hash: fp.hash, space: fp.space, empty: fp.empty, userSpace: fp.userSpace },
        // 이 지문을 만든 주체(중앙인지 어느 엣지인지) — 위임 장비는 엣지 값이어야 한다.
        credFpSource: config.agent.centralUrl ? (config.agent.name || 'edge') : 'central',
      };
      putSnapshot(snap);
    }
  } else if (snap.ok) {
    clearAuthStop(dev.id, { dev: full });      // 다시 성공했다 — 정지 해제(다음 주기부터 정상 수집)
  }

  // 작업 로그 기록(v2.315) — 성공/실패 모두 1건. 출처는 이 노드 성격: 중앙(centralUrl 없음)이면
  // 'central', 엣지면 자기 이름(엣지 로컬 로그용 — 중앙 화면엔 엣지 push 를 storageEdge 가 별도 기록).
  const source = config.agent.centralUrl ? (config.agent.name || 'edge') : 'central';
  try {
    recordActivity({
      deviceId: dev.id, name: snap.name || dev.name || dev.id, host: dev.host || '', source,
      ok: !!snap.ok, nodes: snap.nodes?.count ?? null,
      usedBytes: snap.capacity?.usedBytes ?? null, totalBytes: snap.capacity?.totalBytes ?? null,
      durationMs: Date.now() - startedAt, error: snap.ok ? null : (snap.error || null), at: startedAt,
    });
  } catch { /* 로그 기록 실패가 수집 결과를 가리지 않게 */ }
  return snap.ok;
}

/*  v2.720(감사 B2-04): `demoOnly` — 데모 계정의 '전체 새로고침' 은 데모 장비(mock-)만 합성하고 사람이 등록한 장비에는 접속하지 않는다
 *   (bmstor·bmusage 와 같은 규칙). 건너뛴 대수는 `skippedNonDemo` 로 밝힌다. */
export async function pollStorageOnce({ demoOnly = false } = {}) {
  if (_busy) return { skipped: true }; // 재진입 가드
  _busy = true;
  try {
    // v2.708: 데모(mock) 모드면 등록부가 비어 있을 때만 데모 장비를 시드하고 이력을 백필한다(1회).
    //   live/auto 에서는 mock- 장비(데모 시드 잔재)를 수집하지 않는다 — 합성 주소에 실제로 접속하지 않게.
    const demo = isMockMode();
    if (demo) { try { await ensureStorageDemo(); } catch (e) { console.warn(`[storage] 데모 시드 실패: ${e.message}`); } }
    const devs = demo ? devicesForThisNode() : devicesForThisNode().filter((d) => !isDemoId(d.id));
    if (!registryLoadError()) pruneAreasAt(new Set(devs.map((d) => d.id)));
    const runDevs = demoOnly ? devs.filter((d) => isDemoId(d.id)) : devs;
    const skippedNonDemo = devs.length - runDevs.length;
    let ok = 0, fail = 0;
    // 병렬 3개 제한 — 수집이 몰려 장비/네트워크에 부하 주지 않게(v2.575 IMP-08: 풀은 util/pool.js).
    let authStopped = 0;
    let deviceErrors = 0; let movedSkipped = 0;
    const inFlightIds = []; // v2.770(R5-E2-04): 이미 수집 중이라 이번 주기에 건너뛴 장비(실패 아님)
    await poolRun(runDevs, 3, async (d) => {
      // v2.733(감사 C4-03): 장비 하나의 예상치 못한 예외가 **주기 전체를 끊지 않게** 여기서 받는다. 예전에는 poolRun 이 첫
      //   rejection 으로 주기를 거부해 남은 장비는 시도조차 안 됐고(_busy 가 풀린 뒤에도 남은 워커는 계속 돌았다) 폴러 상태가
      //   갱신되지 않았으며 adaptiveTimer 가 그 오류를 로그 없이 삼켰다(재현: 스냅샷 쓰기 ENOSPC → 17대 중 3대만 시도·콘솔 0줄).
      //   그 장비는 실패로 세고(deviceErrors 로 따로 밝힌다) 콘솔에 남긴다 — 무음 금지.
      let r;
      try { r = await collectOne(d, { periodic: true }); }
      catch (e) {
        deviceErrors++;
        r = false;
        noteDeviceError(d, e);
      }
      // null = 인증 실패로 건너뛴 것(v2.528). 실패로 세면 '수집 실패 N대' 가 매 주기 늘어나
      // 새 장애처럼 보인다 — 별도로 센다.
      if (r === null) authStopped++;
      else if (r === MOVED_SKIP) movedSkipped++;
      else if (r === IN_FLIGHT_BUSY) inFlightIds.push(String(d.id));
      else if (r) ok++; else fail++;
    });
    const inFlightSkipped = inFlightIds.length;
    if (inFlightSkipped) {
      // 무음 금지 — 상태(inFlightSkipped)와 콘솔에 남긴다. 장비 id 만(주소·자격증명 없음), 앞 10개.
      console.log(`[storage] 이미 수집 중인 장비 ${inFlightSkipped}대는 이번 주기에서 건너뜀(실패 아님): ${inFlightIds.slice(0, 10).join(', ')}${inFlightSkipped > 10 ? ' …' : ''}`);
    }
    const extra = { ...(deviceErrors ? { deviceErrors } : {}), ...(inFlightSkipped ? { inFlightSkipped } : {}), ...(movedSkipped ? { movedSkipped } : {}) };
    _last = { at: Date.now(), collected: ok, failed: fail, authStopped, ...extra };
    return { ok, fail, authStopped, ...extra, ...(demoOnly ? { demoOnly: true, skippedNonDemo } : {}) };
  } finally {
    // v2.733(감사 C4-03): 장비마다 파일 전체를 다시 쓰지 않고 **주기 끝에 한 번** 쓴다(store.js 머리말 — SAN v2.732 B6-02 와 같은 구조).
    //   던지지 않는다 — 쓰기 실패는 store 가 콘솔·상태(snapshotSave)에 남기고 다음 기회에 다시 쓴다. v3.80 3차: 대기열 원자 쓰기(주 스레드는 fsync 를 기다리지 않는다).
    flushSnapshotsQueued();
    _busy = false;
  }
}

/** 장비 처리 중 예상치 못한 예외 — 콘솔에 남긴다(같은 장비·같은 사유는 10분에 한 번). 상태에는 개수만(원문에 주소가 들 수 있다). */
const DEVICE_ERROR_WARN_MS = 600_000;
const _devErrWarned = new Map(); // deviceId → { sig, at }
function noteDeviceError(dev, e) {
  const sig = String(e?.code || e?.message || e).slice(0, 200);
  const id = String(dev?.id || '');
  const prev = _devErrWarned.get(id);
  const now = Date.now();
  if (prev && prev.sig === sig && now - prev.at < DEVICE_ERROR_WARN_MS) return;
  _devErrWarned.delete(id);
  _devErrWarned.set(id, { sig, at: now });
  while (_devErrWarned.size > 1_000) _devErrWarned.delete(_devErrWarned.keys().next().value);
  console.warn(`[storage] 장비 처리 중 예외(${id}): ${e?.message || e} — 이 장비만 실패로 세고 주기는 계속합니다`);
}

/**
 * 단일 장비 즉시 수집(등록 화면 '지금 수집' · 엣지 재수집 요청).
 * v2.591 L1: 같은 장비가 이미 수집 중이면(주기 수집·다른 요청) **시작하지 않고 false** 를 돌린다 — SAN(`sanswitch/poller.js`)·
 *   PDU 와 같은 규약. 예전 주석은 '1대 한정이라 안전' 이라 적었지만 같은 어레이에 세션이 2개 열리고(Unity 는 세션당 최대 150초),
 *   늦게 끝난 옛 결과가 최신 스냅샷을 덮고, 먼저 끝난 쪽이 in-flight 를 지워 화면 '진행중' 에서 사라졌다(재현: 동시 요청 2개).
 */
export async function collectDeviceNow(id, { flush = true, waitStaleMs = 0 } = {}) {
  let dev = getDeviceWithSecret(id);
  if (!dev) throw new Error('장비를 찾을 수 없습니다.');
  const cur = _inFlight.get(dev.id);
  if (cur) {
    // v3.114(반증 1 — 재현): 진행 중인 수집이 **지금 등록부와 다른 접속 정보**(옛 비밀번호 등)로 시작했으면 '그 결과로 대신' 하지 않는다 —
    //   끝나기를 기다렸다(상한 waitStaleMs) 새 정보로 한 번 더 돈다. 같은 정보면 예전처럼 false(세션을 두 개 열지 않는다 · 그 결과가 곧 답).
    //   기다리는 동안 세션은 하나뿐이다(옛 수집이 끝난 뒤 시작). 상한을 넘기면 false — 호출부는 '이미 수집 중' 으로 센다.
    const meta = _flightMeta.get(cur);
    if (!(Number(waitStaleMs) > 0) || !meta || meta.key === collectKeyOf(dev)) return false;
    let t;
    await Promise.race([meta.done, new Promise((r) => { t = setTimeout(r, Number(waitStaleMs)); t.unref?.(); })]);
    clearTimeout(t);
    if (_inFlight.has(dev.id)) return false;
    dev = getDeviceWithSecret(id);
    if (!dev) throw new Error('장비를 찾을 수 없습니다.');
  }
  // v2.733(감사 C4-03): 단건은 끝나면 바로 쓴다(주기 끝 flush 를 기다리지 않게 — SAN v2.732 와 같다).
  //   `flush:false` 는 여러 장비를 차례로 수집하는 호출부(엣지 재수집 요청 묶음)가 묶음 끝에 flushSnapshotsQueued 를 한 번 부를 때 쓴다.
  try { await collectOne(dev); } finally { if (flush) flushSnapshotsQueued(); }
  return true;
}

/**
 * 등록 전 연결/API 동작 테스트(v2.404, 사용자 요구 — Unity 등록 시 API 가 실제로 도는지 확인).
 * 입력받은 장비 정보로 **수집기만 1회** 돌리고 결과를 그대로 돌려준다.
 *
 * ⚠ putSnapshot / recordActivity / saveCapacityPoint 를 부르지 않는다 — 아직 등록되지 않은
 *   장비의 결과가 조회 목록·수집 작업 로그·용량 추이에 섞이면 안 된다(테스트가 실데이터 오염).
 * ⚠ mock 모드에서도 가짜 스냅샷을 만들지 않는다(collectOneInner 와 다른 점). '실제 API 가
 *   도는지' 확인이 목적이라 가짜 성공을 돌려주면 테스트 자체가 거짓말이 된다.
 * 전체 상한 타임아웃을 둔다 — 수집기는 섹션마다 15초 HTTP 타임아웃이라 섹션이 많으면
 *   1분을 넘길 수 있고, 그동안 요청이 매달려 있으면 사용자는 멈춘 줄 안다.
 */
export async function testDeviceConnection(device, { timeoutMs = 60_000 } = {}) {
  const fn = COLLECTORS[device.type];
  const startedAt = Date.now();
  if (!fn) return { ok: false, error: `수집기 미구현: ${device.type}`, sections: {}, ms: 0 };
  // v2.421: 결과만 포기하는 race 가 아니라 **signal 로 수집기를 실제로 끊는다**(CLAUDE.md withDeadline 규칙). 예전에는
  // 타임아웃 뒤에도 REST 수집기가 남은 요청(20여 회 × 15초)을 백그라운드에서 이어가 세션·소켓이 수 분간 남았다.
  // v2.607 TIM2607-02: 시한 단일 관문 — 예전 `Math.max(1000, timeoutMs)` 는 2^31 초과·NaN 을 그대로 넘겨 1ms 에 끊겼다.
  const effMs = deadlineMs(timeoutMs);
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), effMs);
  try {
    const snap = await Promise.race([
      // `_test` 는 수집기가 '연결 테스트' 를 구분하는 표시다. 지금 읽는 곳은 `collectors/isilon.js` 하나다(SSH 방식 — 부가 명령의 짧은 시한 + 바깥 시한에
      //   맞춘 예산, v3.41.1). 예전 주석의 'Unity SSH 는 이때만 전 명령의 원문(cliRaw)을 담는다' 는 지금 코드와 맞지 않는다(Unity 수집기는 이 표시를 읽지 않는다).
      fn({ ...device, _signal: ac.signal, _test: true, _testTimeoutMs: effMs }, { signal: ac.signal }),   // v3.41.1: 바깥 시한을 알려 준다(Isilon SSH 가 예산을 그 안으로 잡는다)
      new Promise((_, reject) => ac.signal.addEventListener('abort', () => reject(new Error(`테스트 시간 초과(${Math.round(effMs / 1000)}초) — 방화벽/포트 또는 장비 응답 지연을 확인하세요.`)), { once: true })),
    ]);
    if (!snap?.ok) storageAuthGuard.testFailed(device);
    const cleared = !!snap?.ok && storageAuthGuard.clearByTest(device, getDeviceWithSecret(device.id));   // 저장된 접속처 · 자격 그대로 통했다 — 정지를 푼다
    return { ...snap, ms: Date.now() - startedAt, ...(cleared ? { authStopCleared: true } : {}) };
  } catch (e) {
    storageAuthGuard.testFailed(device);
    return { ok: false, error: e.message, sections: {}, ms: Date.now() - startedAt };
  } finally { clearTimeout(timer); }
}

export function startStoragePoller() {
  if (_timer) return;
  // 조용한 mock 방지(v2.408): config.dataSource 기본값이 'mock' 이라(EDGE_MODE=all 이 아니고
  // DATA_SOURCE 미설정이면) 엣지가 설정 누락만으로 가짜 스토리지 데이터를 중앙에 push 한다.
  // 실제로 그 상태를 운영에서 발견해(PowerStore 에 'OneFS 9.4.0(mock)' 표시) 경고를 추가했다.
  if (config.dataSource === 'mock') {
    console.warn('[storage] ⚠ DATA_SOURCE=mock — 스토리지 수집이 가짜 데이터를 만듭니다.'
      + ' 실제 장비를 수집하려면 portal.env 에 DATA_SOURCE=live (또는 EDGE_MODE=all) 를 넣고 재시작하세요.');
  }
  // 중앙 노드는 자기 몫(agent '') 주기를 파일에서 바로 적용 — 엣지는 config pull 이 넣어준다.
  try { applyOwnIntervals(); } catch (e) { console.warn(`[storage] 수집 주기 설정 로드 실패(기본값 사용): ${e.message}`); }
  // 기동 15초 후 첫 수집, 이후 매 회 현재 주기로 재무장(setInterval 은 생성 시 간격에 묶여
  // 중앙 배포를 못 받는다). 재진입 가드(_busy)는 그대로 — 수동 실행과 공유한다.
  // v3.41.1(점검 1 · 2회차): **엣지**의 첫 수집은 첫 설정 pull 이 끝난 뒤에 돈다 — 중앙이 배포한 값은 엣지 메모리에만 있어 재시작 직후에는
  //   env·기본값이다. 주기는 늦게 먹어도 탈이 없지만, 시한(PowerScale SSH 명령 대기)은 중앙이 5분으로 올려 둔 느린 클러스터가 첫 수집을 기본 3분으로
  //   돌아 '실패' 로 남는다(다음 수집 주기까지). 첫 수집 시각(15초)은 그대로 두고 **pull 이 아직 안 끝났을 때만** 기다린다(상한 EDGE_FIRST_PULL_WAIT_MS) —
  //   통째로 40초로 미루면 첫 push(45초)·첫 노드 부하 표본(40초)과 순서가 뒤집힌다(2회차 N1·N2). pull 이 재시도로 상한보다 늦으면 기본값으로 돈다(한계).
  const isEdgeNode = !!(config.agent?.centralUrl && config.agent?.centralToken);
  let firstTick = true;
  const tick = async () => {
    if (firstTick) { firstTick = false; if (isEdgeNode) await whenFirstConfigPullSettled(EDGE_FIRST_PULL_WAIT_MS); }
    return pollStorageOnce();
  };
  _timer = startAdaptiveTimer(pollMs, tick, { firstDelayMs: 15_000, name: '장비 수집' });
}
export function storagePollerStatus() {
  // v2.733(감사 C4-03): snapshotSave — 스냅샷 파일 저장 상태(대기·쓰기·실패 횟수·마지막 오류 코드. 경로·원문 없음).
  return { ..._last, intervalMs: pollMs(), areasMs: areasEveryMs(), busy: _busy, inFlight: [..._inFlight.values()].map(({ id, name, at }) => ({ id, name, at })), sampleInFlight: sampleInFlightIds(),
    intervals: runtimeIntervalSource(), intervalsCentral: centralIntervalsInfo(), snapshotSave: snapshotStoreStatus() };
}

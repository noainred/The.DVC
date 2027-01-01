/**
 * bmstor/poller.js — 베어메탈 스토리지 주기 수집(v2.340).
 *
 * 사용자가 정한 주기(설정 intervalMinutes)마다: ① 중앙 직접 서버(agent 없음)는 이 프로세스가
 * SSH 수집(동시성 제한 풀) ② 엣지 위임 서버(agent 지정)는 **중앙→엣지 직접(PUSH)** —
 * 등록된 '수집 서버(원격)' URL 로 /api/collector/bmstor-collect 를 호출해 엣지가 현지 SSH 수집
 * 후 결과를 동기 반환한다(iDRAC PUSH 스캔 idracScanPush.js 와 같은 경로/토큰). 폴링형(NAT 뒤
 * CENTRAL_URL 전용) 엣지는 아직 미지원 — 그 엣지 서버는 수집 결과에 사유가 표시된다.
 *
 * CLAUDE.md 규칙 준수: 30초 틱 + 진행 중이면 스킵(재진입 가드 — 수동 실행 API 와 가드 공유),
 * 실제 수집은 주기 경과 시에만. 최근 결과는 인메모리(latest)만 유지 — 매 주기 비밀 파일을
 * 다시 쓰지 않는다(재시작 시 첫 주기까지 '미수집'로 표시, 정직한 상태).
 */

import { listBmServersRaw, getBmSettings } from './registry.js';
import { withResolvedAuth, guardCredOf, sameAuthCred, authCredOf, AUTH_ERROR } from '../bmusage/onboard/refs.js'; // 7b: 키 · 공통 계정 참조 해석 · 인증 정지 자격 지문(판정 하나)
import { gateAccountLogin } from '../sshaccess/accountGate.js';   // v3.24 반증 F2: 같은 공통 계정 비밀번호는 탐침 하나의 결과를 본 뒤에
import { noteCredUse } from '../sshaccess/outcome.js';
import { noteLogin } from '../sshaccess/accountTrust.js';
import { wasLoggedIn, markLoggedIn, markPasswordSent, wasPwUnproven, resumeHint } from '../sshaccess/loginMark.js';   // 3회차 F4 · 4회차 R4S-3   // v3.9.0 키 사용 기록 · v3.24 공통 계정 사용 기록 + 계정 단위 정지(로그인 거부)
import { isAuthFailureText } from '../util/authGuard.js';
import { collectMany, collectServer, collectDeadlineMs } from './collect.js';
import { withDeadline } from '../util/deadline.js';   // 4회차 R4S-3: 중앙 수집 장비 시한
import { enqueueBmstorJob, setBmstorExpireHandler } from './jobs.js';
import { findCollectorForAgent } from '../central/idracScanPush.js';
import { resilientFetch } from '../util/resilientFetch.js';
import { readJsonCapped, EDGE_RESPONSE_MAX_BYTES } from '../util/readCapped.js'; // v2.604: 엣지 응답 크기 상한
import { strOf } from '../util/coercionTrap.js';
import { withOutboundTag } from '../util/outboundStats.js'; // v2.601 WEB2601-02: 같은 주소 엣지를 기록에서 나눈다
import { createAuthGuard, authStopView, authStopText, isUnreadStop } from '../util/authGuard.js';
import { isSshAuthError } from '../proxy/sshExec.js';
import { numOrNull } from '../util/numOrNull.js';
// v2.708 데모(mock): 접속 없이 df 결과를 만든다. live 에서는 mock- 서버(데모 시드 잔재)를 수집하지 않는다.
import { isMockMode, demoBmResults, isDemoId } from '../mock/demo/storage.js';
// v2.915(설계 bm-san-compare §4.1·§4.5): 디스크 I/O 표본 — 결과 묶음마다 중앙 I/O 시계열 DB 에 적재(엣지 위임 서버도 중앙이 적재한다).
import { ioSampleSec } from './diskstats.js';
import { sanitizeDiskMap } from './diskMap.js';   // v2.971 — 엣지가 보낸 디스크별 누적 카운터(중앙 화이트리스트)
import { recordIoSamples, pruneBmIo } from './ioDb.js';
import { envPositive } from '../util/envNumber.js'; // v3.17.6: 양수 env 는 하나로(음수 · Infinity 를 통과시키지 않는다)

/**
 * 베어메탈 스토리지 주기 수집의 **인증 실패 정지**(v2.590 — 감사 F2, server/CLAUDE.md v2.541 '아직 가드가 없는
 * 주기 SSH 수집기' 의 `bmstor/collect.js`). 예전에는 틀린 OS 계정으로 주기(기본 10분)마다 SSH 로그인했다.
 * 정지는 **중앙이 판단한다** — 엣지 위임 서버도 중앙이 잡을 걸거나 PUSH 하므로, 중앙이 대상에서 빼면 엣지도
 * 로그인하지 않는다(엣지 쪽 코드를 바꾸지 않고 막힌다). 수동 '지금 수집' 은 막지 않는다(authGuard 규칙 3).
 */
const authGuard = createAuthGuard({ file: 'bmstor-auth-stops.json' });
const stopView = authStopView;   // 127회차: 사본 대신 공용(못 읽음 표지 unread 를 떨구지 않는다)
/** 결과가 SSH 자격증명 거부인가 — 접속 단계의 표지(authFailed — 엣지 회신도 싣는다 · 8E-3), 표지가 없는 회신(옛 엣지)은 ssh2 정식 문구. */
const isAuthResult = (r) => !!(r && r.ok === false && (r.authFailed === true || isSshAuthError({ message: r.error || '' })));

/*
 * 정지 기록의 자리는 **접속 방식마다** 하나 — SSH `<서버 id>` · WinRM `<서버 id>#winrm`. WinRM 을 정한 Windows 서버의 공통 계정에 키와 비밀번호가 둘 다 있으면 사람이 읽는 길은 WinRM(비밀번호),
 *   주기 수집은 SSH(키)라 자격이 다르다: 자리가 하나이던 판은 주기 수집이 WinRM 의 거부를 ‘자격이 바뀜’ 으로 읽고 풀어, 거부된 비밀번호가 누를 때마다 다시 나갔다(재현).
 *  · 키볼트: 전용 계정을 일부 기능에만 쓰는 서버는 물려받은 계정이 또 한 벌이다 — `<서버 id>#shared` · `<서버 id>#shared#winrm`(앞부분은 refs.authCredOf 가 정한다). 그래서 자리는 넷이다.
 *  · 자격이 **같으면**(비밀번호만 있는 계정 · 전용 계정과 같은 값) 한 자리의 거부가 나머지도 멈춘다 — 다른 자리는 보기만 한다(peekAuthStop — 자격이 다르면 없는 것으로 답하고, 지우지 않는다).
 *  · 통한 자격과 같은 기록은 네 자리 모두 푼다. 자격이 다른 자리는 사람이 누른 ‘지금 수집’ 이 통했을 때, **같은 계정 쪽의 다른 접속 방식**만 푼다(서버 쪽 권한을 고친 뒤 다시 읽을 수 있게).
 *    전용 계정이 통한 것은 물려받은 계정이 통한 것이 아니다 — 그쪽은 그 계정으로 읽거나 ‘지금 시험’(물려받는 쪽)이 푼다.
 *  · SSH 가 없는 WinRM 서버는 ‘한 대로 다시 확인’(sshaccess/service.verifyAccount — 이 서버만의 비밀번호로 WinRM 에 한 번)이 푼다.
 */
const WINRM_SLOT = '#winrm'; const SHARED_SLOT = '#shared';
/** 같은 계정 쪽의 다른 접속 방식 자리. */
const otherSlot = (id) => (id.endsWith(WINRM_SLOT) ? id.slice(0, -WINRM_SLOT.length) : `${id}${WINRM_SLOT}`);
/** 이 자리를 뺀 나머지 세 자리 — 같은 계정 쪽을 먼저. */
const slotsBeside = (id) => { const o = otherSlot(id); const [ssh, win] = id.endsWith(WINRM_SLOT) ? [o, id] : [id, o]; const flip = (x) => (ssh.endsWith(SHARED_SLOT) ? x.replace(SHARED_SLOT, '') : `${ssh}${SHARED_SLOT}${x.slice(ssh.length)}`); return [o, flip(ssh), flip(win)]; };
/** 이 서버가 **이 접속 방식으로** 보내는 자격(guardCredOf) — id 는 그 방식의 자리다(전용 · 물려받은 쪽의 구분은 dev.id 에 이미 있다). */
const slotDevOf = (s, feature) => { const dev = guardCredOf(s, feature); return s?.id && s.via === 'winrm' ? { ...dev, id: `${dev.id}${WINRM_SLOT}` } : dev; };
/** 다른 자리에 있는 **같은 자격**의 기록들. 파일을 못 읽는 동안의 ‘모름’ 은 빼놓는다 — 그것은 자기 자리가 답했고, 여기서 또 막으면 확인할 한 대도 나가지 못한다. */
const sameStops = (dev) => (dev?.id ? slotsBeside(String(dev.id)).map((id) => ({ id, stop: authGuard.peekAuthStop({ ...dev, id }) })).filter((x) => x.stop && !isUnreadStop(x.stop)) : []);
const otherStopOf = (dev) => sameStops(dev)[0]?.stop || null;
const stopFor = (dev) => authGuard.authStopFor(dev) || otherStopOf(dev);
/** 19회차 PN-L5: 묻지 않고 받아 준 로그인의 행에 실을 남은 정지(보기만 — authStopFor 는 자격이 다르면 기록을 푼다 · 여기서는 바꾸지 않는다). */
const unprovenStop = (dev) => { try { const st = dev ? authGuard.peekAuthStop(dev) || otherStopOf(dev) : null; return st ? { authStopped: stopView(st) } : {}; } catch { return {}; } };
/** 통한 뒤 다른 자리 풀기 — 자격이 같은 기록만. all 이면 같은 계정 쪽의 다른 접속 방식은 다른 자격의 기록도(풀기만 하고 ‘그 자격이 통했다’ 고 적지 않는다). */
function clearOther(dev, all = false) {
  const same = sameStops(dev).map((x) => x.id); for (const id of same) authGuard.clearAuthStop(id, { dev, verified: true });
  const o = otherSlot(String(dev.id)); if (all && !same.includes(o)) authGuard.clearAuthStop(o, { dev, verified: false });
}

/** 결과 1건을 반영하며 정지 기록을 갱신한다(성공이면 해제, 자격증명 거부면 정지). srv = 접속 방식의 자리를 가진 자격(slotDevOf). */
function noteAuth(srv, r, { logged = false } = {}) {
  if (!srv) return r;
  // 3회차 F4(재현): 로그인은 됐는데 df 가 실패한 결과(Windows · 마운트 없음)도 자격은 맞다 — 정지를 푼다(코어 readServer 와 같은 기준)
  if (r?.ok || logged) clearOther(srv);
  if (r?.ok || logged) { authGuard.clearAuthStop(srv.id, { dev: srv }); return r; }
  // 점검 3회차 R3S-2: 문(계정 탐침 · 일괄 문)이 보내지 않은 결과(authErrorCode — 접속 0회)는 서버별 인증 정지를 걸지 않는다(그 서버는 거부를 본 적이 없다)
  if (r?.authErrorCode) return r;
  if (isAuthResult(r)) {
    const rec = authGuard.markAuthStopped(srv.id, srv, r.error || 'SSH 인증 실패');
    console.warn(`[bmstor] ${srv.name || srv.host}: 인증 실패로 주기 수집 정지(${rec.attempts}회) — 비밀번호를 고치면 자동 재개합니다`);
    return { ...r, authStopped: stopView(rec) };
  }
  return r;
}

const TICK_MS = 30_000;
const PUSH_TIMEOUT_MS = envPositive(process.env.BMSTOR_PUSH_TIMEOUT_MS, 180_000);
/*
 * v2.631(EDGE2631-02): 중앙→엣지 PUSH 시한을 **서버 수에 비례**시킨다(폴링 위임 경로 bmstor/jobs.js 와 같은 식 — 60초 + 서버당
 *   20초, 상한 10분). 예전 고정 180초는 한 엣지 몫이 많거나 응답 없는 마운트(df 정지)가 몇 대 섞이면 엣지가 끝까지 수집한 결과
 *   (정상 서버 포함)를 매 주기 통째로 버렸다(엣지 동시 4 · 서버당 최악 75초 — 200대면 수 분). PUSH_TIMEOUT_MS 는 **하한**으로 남는다
 *   (적은 대수에서 예전보다 짧아지지 않게).
 */
const PUSH_PER_SERVER_MS = 20_000;
const PUSH_BASE_MS = 60_000;
const PUSH_MAX_MS = 10 * 60_000;
export function pushTimeoutMsFor(n, floor = PUSH_TIMEOUT_MS) {
  const cnt = Math.max(0, Math.floor(Number(n) || 0));
  const scaled = Math.min(PUSH_MAX_MS, PUSH_BASE_MS + PUSH_PER_SERVER_MS * cnt);
  return Math.max(floor, scaled);
}

const latest = new Map(); // serverId → { ok, mounts, missing?, error?, at, agent }
let running = false;      // 재진입 가드(주기 틱 + 수동 실행 공유)
let lastRunAt = 0;
let lastRunSummary = null;

export function getBmLatest() { return latest; }
/** 점검 2회차 C1: 이 서버(서버 단독 비밀번호)의 스토리지 수집 인증 정지 기록 — 코어 readServer 가 접속 전에 본다(같은 틀린 비밀번호를 사람 실행마다 보내지 않게). 없으면 null.
 *  feature = 실제로 접속하는 기능 — ‘지금 자격인가’ 를 그 기능으로 다시 해석한다. 스토리지로 고정해 두면 그 기능에만 허용한 계정에서 언제나 ‘지금 자격이 아님’ 이 되어, 거부된 비밀번호가 누를 때마다 나갔다(재현). */
export function bmstorAuthStopFor(server, feature = 'bm-storage') { try { return stopFor(slotDevOf(server, feature)); } catch { return null; } }
/** 보기만(키볼트 화면) — 기록을 지우지도 탐침을 주지도 않는다. authStopFor 는 자격이 다르면 정지를 푼다: 화면이 조금 다른 모양으로 물어 정지를 푸는 일이 없게. 보는 자리는 접속할 때와 같다(다른 자리의 같은 자격도). */
export function bmstorAuthStopPeek(server) { try { const dev = slotDevOf(server, 'bm-storage'); return authGuard.peekAuthStop(dev) || otherStopOf(dev); } catch { return null; } }
/** 점검 2회차 C1: 코어 readServer(사람 실행)가 본 서버 단독 비밀번호 결과를 같은 기록에 — 성공이면 해제 · 접속 단계 거부면 정지(폴러가 다음 주기에 같은 비밀번호를 보내지 않게). */
export function bmstorNoteManualAuth(server, { ok = false, rejected = false, feature = '' } = {}) {
  try {
    const dev = slotDevOf(server, feature || 'bm-storage');   // 전용 계정을 나눠 쓰는 서버는 두 자격이, WinRM 서버는 접속 방식마다 따로 정지된다
    if (ok) { noteAuth(dev, { ok: true }); return; }
    if (rejected) authGuard.markAuthStopped(dev.id, dev, `${server.via === 'winrm' ? 'WinRM' : 'SSH'} 인증 실패(${String(feature || '사람 실행').slice(0, 32)})`);
  } catch { /* 기록 실패는 결과를 바꾸지 않는다 */ }
}
export function bmPollerStatus() { return { running, lastRunAt, lastRunSummary, intervalMinutes: getBmSettings().intervalMinutes, ioSampleSec: ioSampleSec() }; }

/**
 * v2.915: 수집 결과 묶음의 I/O 표본을 시계열 DB 에 적재한다(비동기 · 실패는 콘솔 한 줄 — 수집 자체는 막지 않는다).
 * 적재 대상은 ok 이고 io 에 누적 카운터가 있는 행뿐(구버전 엣지 회신 · 측정 불가 서버는 빠진다). 적재 뒤 prune 은 스로틀(ioDb 가 센다).
 */
let _ioLogAt = 0;
function recordIoFromResults(entries, at) {
  const rows = [];
  for (const { id, result, name } of entries) {
    if (!result?.ok || !result.io || typeof result.io !== 'object' || !result.io.counters) continue;
    rows.push({ serverId: String(id), name: name || '', ts: at, io: result.io });
  }
  if (!rows.length) return;
  const intervalMs = Math.max(60_000, (getBmSettings().intervalMinutes || 10) * 60_000);
  recordIoSamples(rows, { intervalMs })
    .then((r) => { if (!r.ok && Date.now() - _ioLogAt > 10 * 60_000) { _ioLogAt = Date.now(); console.warn(`[bmstor-io] 적재 실패: ${r.reason}`); } })
    .then(() => pruneBmIo().catch(() => {}))
    .catch((e) => { if (Date.now() - _ioLogAt > 10 * 60_000) { _ioLogAt = Date.now(); console.warn(`[bmstor-io] 적재 예외: ${e?.message || e}`); } });
}

/**
 * 폴링 위임 결과 반영(v2.341) — 엣지가 POST /api/central/bmstor-result 로 회신한 결과를
 * latest 에 쓴다(라우트가 reqId 소유권 검증 후 호출). 비밀번호는 결과에 없음(용량 수치만).
 */
/*
 * ⚠ v2.600 CEN2600-08 — 엣지 회신의 mounts·missing 은 **아는 필드만·상한 안에서** 담는다(v2.598 CENTRAL 규약).
 * 예전에는 배열인지만 보고 통째로 latest 에 넣어 `usedPct:{x:1}` 같은 객체가 화면으로 가거나 3,000개 마운트가
 * 그대로 상주했다. 모양은 `collect.js parseDfOutput` 의 행({mount,totalBytes,usedBytes,availBytes,usedPct})이다.
 */
const MAX_MOUNTS = 64;
const mStr = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
export function sanitizeBmMounts(list) {
  const out = [];
  if (!Array.isArray(list)) return out;
  for (const m of list) {
    if (out.length >= MAX_MOUNTS) break;
    if (!m || typeof m !== 'object') continue;
    const mount = mStr(m.mount, 512);
    if (!mount) continue;
    out.push({ mount, totalBytes: numOrNull(m.totalBytes), usedBytes: numOrNull(m.usedBytes), availBytes: numOrNull(m.availBytes), usedPct: numOrNull(m.usedPct) });
  }
  return out;
}
const sanitizeMissing = (list) => (Array.isArray(list) ? list.filter((x) => typeof x === 'string' && x).slice(0, MAX_MOUNTS).map((x) => x.slice(0, 512)) : []);

/*
 * v2.915: 엣지가 보낸 디스크 I/O 표본 — 아는 필드만 · 수는 수로 · 문자열 상한. 읽기 · 쓰기 속도가 없으면 통째로 null(반쪽 값을 그리지 않는다).
 *   counters(누적 카운터)는 넷 다 수일 때만 — 하나라도 없으면 null(시계열 DB 가 구간 평균을 내지 못하므로 적재하지 않는다 — 2초 표본만 화면에).
 */
export function sanitizeBmIo(io) {
  if (!io || typeof io !== 'object' || Array.isArray(io)) return null;
  const readBps = numOrNull(io.readBps); const writeBps = numOrNull(io.writeBps);
  if (readBps == null || writeBps == null) return null;
  const c = io.counters && typeof io.counters === 'object' ? io.counters : null;
  const counters = c ? { rdSectors: numOrNull(c.rdSectors), wrSectors: numOrNull(c.wrSectors), ioMs: numOrNull(c.ioMs), uptimeSec: numOrNull(c.uptimeSec) } : null;
  const countersOk = counters && counters.rdSectors != null && counters.wrSectors != null && counters.ioMs != null;
  // v2.962(비교 세트): I/O 횟수 · 소요 ms 카운터 — 셋 다 수일 때만 싣는다(v2.956 엣지는 없다 — 그때는 IOPS · 응답 시간만 비고 처리량은 그대로).
  if (countersOk) {
    const io3 = [numOrNull(c.rdIos), numOrNull(c.wrIos), numOrNull(c.rwTicks)];
    if (io3.every((v) => v != null && v >= 0)) { counters.rdIos = io3[0]; counters.wrIos = io3[1]; counters.rwTicks = io3[2]; }
    // v2.971: 디스크별 누적 카운터(엣지 export 새 필드 = 중앙 화이트리스트) — 구간 평균 · 바쁨 평균을 디스크별로 낸다(diskstats.intervalAvg).
    const disks = sanitizeDiskMap(c.disks);
    if (disks) counters.disks = disks;
  }
  const nn = (v) => { const n = numOrNull(v); return n == null || n < 0 ? null : n; };
  return {
    readBps, writeBps, totalBps: numOrNull(io.totalBps) ?? readBps + writeBps,
    busyPct: numOrNull(io.busyPct), busiestDev: mStr(io.busiestDev, 64),
    disks: Math.max(0, Math.round(numOrNull(io.disks) ?? 0)), skipped: Math.max(0, Math.round(numOrNull(io.skipped) ?? 0)),
    sampleMs: numOrNull(io.sampleMs),
    readIops: nn(io.readIops), writeIops: nn(io.writeIops), iops: nn(io.iops), latMs: nn(io.latMs),   // v2.962 — 없으면 null(구버전 엣지)
    counters: countersOk ? counters : null,
  };
}

/**
 * 엣지 회신 한 건 정제 — **폴링 회신(applyBmstorResults)과 중앙→엣지 PUSH(collectViaEdge) 두 경로가 같은 함수를 쓴다**(v2.915 — 설계 §4.1.
 *   PUSH 경로는 v2.914 까지 정제 없이 latest 에 들어갔다 — 발견한 간극을 여기서 닫는다). io 가 없으면(구버전 엣지) ioError 'edge-legacy'.
 *   authFailed(접속 단계의 거부 표지 — 8E-3)는 **실패한 결과의 true 만** 받는다. 없으면(구버전 엣지) 예전처럼 글로 가른다(isAuthResult).
 */
export function sanitizeBmResult(r, { at = Date.now(), agent = '' } = {}) {
  const io = sanitizeBmIo(r?.io);
  const ioErrRaw = typeof r?.ioError === 'string' && r.ioError ? r.ioError.slice(0, 300) : null;
  return {
    ok: !!r?.ok,
    mounts: sanitizeBmMounts(r?.mounts),
    missing: sanitizeMissing(r?.missing),
    error: typeof r?.error === 'string' && r.error ? r.error.slice(0, 500) : r?.error ? '(형식 오류)' : null,
    ...(!r?.ok && r?.authFailed === true ? { authFailed: true } : {}),
    io, ioError: io ? null : (ioErrRaw || (r?.io === undefined ? 'edge-legacy' : (r?.io == null ? null : '(형식 오류)'))),
    at, agent: String(agent || ''),
  };
}

/** 보낸 자격(주소 · 계정 · 비밀번호)이 지금 등록부의 것과 같은가. */
const sameCred = (a, b) => sameAuthCred(authCredOf(a), authCredOf(b));
/**
 * @param {Array<object>|null} sent 그 잡에 실어 보낸 서버들(bmstor/jobs.js bmstorSentServers) — 잡을 보낸 뒤 주소 · 비밀번호를 고친 서버의 늦은 회신은 정지 기록에 쓰지 않는다
 *   (옛 주소의 거부가 한 번도 시도하지 않은 새 주소를 멈췄다 — 재현). 없으면(모르는 잡) 지금 자격의 회신으로 본다.
 */
export function applyBmstorResults(agent, results, { sent = null } = {}) {
  const at = Date.now();
  let applied = 0;
  let byId = null;
  const sentById = new Map((Array.isArray(sent) ? sent : []).map((s) => [String(s?.id), s]));
  const ioEntries = [];
  for (const r of Array.isArray(results) ? results : []) {
    if (!r || !r.id) continue;
    const row = sanitizeBmResult(r, { at, agent });
    // v2.590: 엣지 회신의 자격증명 거부도 정지 기록에 반영한다(중앙이 다음 주기의 잡 대상에서 뺀다).
    if (!byId) { try { byId = new Map(listBmServersRaw().map((s) => [String(s.id), s])); } catch { byId = new Map(); } }
    const srv = byId.get(String(r.id));
    // 키볼트를 못 읽는 동안 온 회신은 정지 기록에 쓰지 않는다 — 빈 비밀번호를 지문으로 남기면 다음 주기에 ‘비밀번호가 바뀜’ 으로 읽혀 거부된 비밀번호를 다시 보낸다.
    // 기록은 접속처 지문과 함께(authCredOf) — 등록부 원본을 그대로 넘기면 지문이 빠져, 주소를 고치고 같은 비밀번호를 넣어도 정지가 풀리지 않았다(재현).
    const was = sentById.get(String(r.id));
    const skip = !srv || srv.vaultIssue || (was && !sameCred(was, srv));
    latest.set(String(r.id), skip ? row : noteAuth(slotDevOf(srv, 'bm-storage'), row));
    ioEntries.push({ id: String(r.id), result: row, name: srv?.name || srv?.host || '' });
    applied++;
  }
  recordIoFromResults(ioEntries, at);
  return applied;
}

// 폴링 잡이 재시도 소진으로 만료되면 그 서버들에 실패 사유를 남긴다(무한 '수집 대기' 방지).
setBmstorExpireHandler((agent, serverIds, reason) => {
  const at = Date.now();
  for (const id of serverIds || []) latest.set(id, { ok: false, mounts: [], error: reason, at, agent });
});

/** 엣지 1대에 위임 수집 PUSH — 실패 시 그 엣지 소속 서버 전부에 오류 사유를 채운다. */
async function collectViaEdge(agent, servers) {
  const col = findCollectorForAgent(agent);
  const fail = (reason) => servers.map((s) => ({ id: s.id, ok: false, mounts: [], error: reason }));
  if (!col || !col.url) return fail(`에이전트 '${agent}' 의 수집 서버(원격) URL 이 없어 위임 수집 불가 — 설정 › 수집 서버(원격)에 등록하세요.`);
  try {
    const r = await withOutboundTag(col.id || col.name || agent, () => resilientFetch(`${String(col.url).replace(/\/+$/, '')}/api/collector/bmstor-collect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Collector-Token': col.token || '' },
      body: JSON.stringify({ servers: servers.map((s) => ({ id: s.id, host: s.host, port: s.port, username: s.username, password: s.password, mounts: s.mounts, ...(s.manual ? { manual: true } : {}) })) }),
      // v2.612 EDGE2612-01: 재시도 없음 — 시한 뒤 다시 보내면 엣지가 앞 수집을 끝내기 전에 같은 서버들에 SSH 세션을
      //   한 벌 더 열었다. 이번 주기는 실패로 남기고 다음 주기에 다시 수집한다.
      timeoutMs: pushTimeoutMsFor(servers.length), retries: 0,
    }));
    if (r.status === 409) return fail('이미 수행 중 — 엣지에서 이전 위임 수집이 아직 진행 중이라 이번 요청은 실행하지 않았습니다(다음 주기에 다시 수집합니다).');
    // v2.604(감사 CEN2604-01 형제): 상한까지만 읽는다(해제 후 크기). 결과 원소는 객체만, 사유는 글자만.
    let j = null;
    try { j = await readJsonCapped(r, EDGE_RESPONSE_MAX_BYTES, '엣지 bmstor 응답'); } catch { j = null; }
    if (!r.ok || !j?.ok || !Array.isArray(j.results)) { const why = strOf(j?.reason, 300); return fail(`엣지 응답 오류(HTTP ${r.status})${why ? `: ${why}` : ''}`); }
    const byId = new Map(j.results.filter((x) => x && typeof x === 'object' && !Array.isArray(x)).map((x) => [x.id, x]));
    // v2.915: PUSH 회신도 폴링 회신과 **같은 정제**를 거친다(아는 필드만 · 상한 · 수는 수로). at · agent 는 호출부가 덮는다.
    return servers.map((s) => (byId.has(s.id) ? { id: s.id, ...sanitizeBmResult(byId.get(s.id), { agent }) } : { id: s.id, ok: false, mounts: [], error: '엣지 응답에 결과 없음' }));
  } catch (e) {
    return fail(`엣지 전송 실패: ${e.message}`);
  }
}

/**
 * v3.24 반증 F2: 중앙 직접 수집 한 대 — 공통 계정 비밀번호 접속이면 계정 탐침(sshaccess/accountGate)을 지난다.
 *   거부 판정은 접속 단계 표지(authFailed — collect.js 가 isSshAuthError 로 세운다)만 · 보내지 않은 결과는 authErrorCode(사용 기록 · 인증 정지에 들지 않는다).
 */
const bmstorRejected = (r) => r?.authFailed === true;
const gateHeld = (code) => ({ ok: false, mounts: [], error: AUTH_ERROR[code] || AUTH_ERROR['account-stopped'], authErrorCode: code });
// 점검 3회차 R3S-2 · 반증 F5: 두 번째 인자 onLoggedIn — 서버 단독 비밀번호 일괄 문(collect.js collectMany)의 탐침이면 로그인 순간에 대기자를 푼다
//   19회차 PN-L2: onUnproven — 묻지 않고 받아 준 로그인이면 두 문(일괄 문 · 계정 탐침)의 탐침 자리를 판정 없이 바로 놓는다
const gatedCollect = (s, { onLoggedIn: gateLoggedIn = null, onUnproven: gateUnproven = null } = {}) => gateAccountLogin(s, (ah) => {
  // 4회차 R4S-3: 장비 시한 안에서(탐침 대기는 시한 밖 — run 안에서 연다) · 시한이면 로그인 · 송신 표시를 잇는다(탐침 판정)
  let logged = false; let pwSent = false;
  return withDeadline(collectDeadlineMs(), (signal) => collectServer(s, { signal, onLoggedIn: () => { logged = true; noteLogin(s); gateLoggedIn?.(); }, onPasswordSent: () => { pwSent = true; }, onUnproven: () => { gateUnproven?.(); ah?.unproven?.(); } }), '스토리지 수집 시한 초과')
    .catch((e) => { const o = { ok: false, mounts: [], error: String(e?.message || e).slice(0, 300) }; return logged ? markLoggedIn(o) : pwSent ? markPasswordSent(o) : o; });
}, {
  feature: 'bm-storage',
  rejected: bmstorRejected,
  stopped: gateHeld,
  manual: s.manual === true,
});

/*
 * 점검 3회차 R3S-2(재현 — 서버 명령 일괄 4대는 틀린 비밀번호 1번인데 이어진 bm-storage 주기 한 번이 남은 7대에 7번): **서버 단독 비밀번호**의 일괄 문은
 *   collect.js collectMany 안에 있다(주기 하나 = 호출 하나 · 엣지 위임 잡 · 중앙 PUSH 도 같은 함수 — 반증 F8). 보내지 않은 서버에는 서버별 인증 정지를 걸지 않는다(noteAuth — authErrorCode)
 *   · 계정 단위 정지는 공통 계정에만. 대기는 장비 시한 밖(gatedCollect 의 run 이 시한을 연다).
 */
/** 전체 1회 수집. 진행 중이면 { skipped: true } — 폴러/수동 API 가 같은 가드를 쓴다. */
/*  v2.720(감사 R1-03·B2-01): `demoOnly` — 데모 계정의 수동 수집은 데모 서버(mock-)만 합성한다. 사람이 등록한 서버(중앙 SSH·엣지 잡·
 *   엣지 PUSH)는 건드리지 않고 뺀 대수를 skippedNonDemo 로 밝힌다. */
export async function bmCollectNow(trigger = 'manual', { demoOnly = false } = {}) {
  if (running) return { ok: false, skipped: true, reason: '이미 수집이 진행 중입니다.' };
  running = true;
  const started = Date.now();
  try {
    const demo = isMockMode();
    // 7b 반증 F2: 인증 정지 판정 · 기록은 **해석 뒤 자격**(키 지문 · 공통 계정 비밀번호)으로 — 원본으로 보면 키 회전 · 계정 비밀번호 변경 뒤에도 풀리지 않는다.
    const enabled = withResolvedAuth(listBmServersRaw().filter((s) => s.enabled !== false && (demo || !isDemoId(s.id))), { feature: 'bm-storage' });
    // v2.590: **주기 수집만** 인증 실패 정지 서버를 뺀다(수동 '지금 수집' 은 막지 않는다). 빠진 서버는 결과에
    // 정지 사실을 남긴다 — 조용히 빼면 화면이 마지막 값을 지금 값처럼 보여준다.
    let authStopped = 0;
    //   manual — 사람이 누른 수집은 답이 없거나 비밀번호를 받지 않던 서버의 ‘쉼’ 도 지나친다(두 문이 읽는다 · 엣지로 보내는 서버에도 싣는다)
    const servers = trigger === 'manual' ? enabled.map((s) => ({ ...s, manual: true })) : enabled.filter((s) => {
      // 3회차 보안 R3S-1(재현): 공통 계정 비밀번호 서버는 **계정 단위 정지 하나**가 판정한다(accountGate · state.accountStops) — 서버별 정지를 더 보면
      //   사람이 ‘한 대로 다시 확인’ · ‘정지 풀기’ 로 계정을 풀어도 탐침이었던 그 서버만 ‘비밀번호를 고치면 재개’ 로 계속 빠졌다(비밀번호는 맞다).
      if (s.credAccountId && s.credVersion != null && !s.keyFingerprint) return true;
      // 자격을 해석하지 못한 서버(키볼트 못 읽음 · 키 · 계정을 못 찾음)는 어차피 접속하지 않는다(아래 · 수집 함수) — 정지 판정에 넣으면 빈 비밀번호 지문이
      //   ‘자격이 바뀜’ 으로 읽혀 정지 기록을 풀고, 돌아온 뒤 이미 거부된 자격으로 다시 로그인한다(재현). 키 지문이 실린 실패(폴더 · 기능 · 사용 중지)는 같은 자격이라 그대로 묻는다.
      if (s.authErrorCode && !s.keyFingerprint) return true;
      const stop = stopFor(slotDevOf(s, 'bm-storage'));
      if (!stop) return true;
      authStopped++;
      const prev = latest.get(s.id);
      latest.set(s.id, { ...(prev || { mounts: [] }), ok: false, mounts: [], error: authStopText(stop, `인증 실패로 주기 수집 정지(${stop.attempts}회) — ${resumeHint(stop)}`), authStopped: stopView(stop), credCode: '', at: prev?.at || stop.at, agent: s.agent || '' });
      return false;
    });
    // v2.708: 데모는 데모 서버를 중앙에서 합성한다(엣지 PUSH·잡 큐를 타지 않는다 — 접속처가 없다).
    // v2.719(감사 R1-03): 합성은 **데모 서버(mock-)에만** — 사람이 등록한 서버는 mock 모드에서도 예전처럼 실제로 수집한다
    //   (합성 용량이 실서버 결과·12시간 이력에 실측처럼 남지 않게).
    const demoServers = demo ? servers.filter((s) => isDemoId(s.id)) : [];
    const realAll = demo ? servers.filter((s) => !isDemoId(s.id)) : servers;
    const realServers = demoOnly ? [] : realAll;
    const skippedNonDemo = realAll.length - realServers.length;
    // 7b: 중앙 직접 서버의 키 · 공통 계정 참조를 접속 자격으로 해석(bmusage 폴러와 같은 refs.withResolvedAuth).
    const central = realServers.filter((s) => !String(s.agent || '').trim());   // 이미 해석된 목록(위 enabled)
    const pushByAgent = new Map(); // 중앙→엣지 직접(PUSH) — 중앙이 엣지 URL 에 닿을 때
    const pollByAgent = new Map(); // 에이전트 폴링 — NAT 뒤 엣지(iDRAC/IP스캔과 동일, v2.341)
    // 7b: 키 · 공통 계정으로 인증하는 서버는 엣지 잡 · 엣지 PUSH 에 싣지 않는다 — 개인키를 법인 밖(중앙 → 엣지)으로 보내지 않고,
    //   빈 비밀번호로 엣지가 시도해 계정을 잠그지 않게. 그 서버는 사유를 남긴다(엣지 포탈에 등록하면 엣지가 자기 키로 읽는다).
    const keyDelegated = []; const noSecret = [];
    for (const s of realServers) {
      const a = String(s.agent || '').trim();
      if (!a) continue;
      if (s.authError && (s.vaultIssue || s.credShared)) { noSecret.push(s); continue; }   // 키볼트: 비밀번호를 못 읽음 · 이 기능에 쓰지 않도록 정함 — 빈 비밀번호 잡을 보내지 않는다(사유를 남긴다)
      if (String(s.keyRef || '').trim() || String(s.credRef || '').trim()) { keyDelegated.push(s); continue; }
      const map = s.dispatch === 'push' ? pushByAgent : pollByAgent; // 기본 poll(엣지 표준 경로)
      if (!map.has(a)) map.set(a, []);
      map.get(a).push(s);
    }
    // 폴링 위임은 잡만 걸고 즉시 반환 — 결과는 엣지 회신(applyBmstorResults)이 채운다.
    let queued = 0;
    for (const [agent, list] of pollByAgent) {
      enqueueBmstorJob(agent, list.map((s) => ({ id: s.id, host: s.host, port: s.port, username: s.username, password: s.password, mounts: s.mounts, ...(s.manual ? { manual: true } : {}) })));
      queued += list.length;
    }
    for (const s of keyDelegated) {
      const prev = latest.get(s.id);
      latest.set(s.id, { ...(prev || { mounts: [] }), ok: false, mounts: [], credCode: 'edge-no-key', error: AUTH_ERROR['edge-no-key'], at: Date.now(), agent: s.agent || '' });
    }
    for (const s of noSecret) {
      const prev = latest.get(s.id);
      latest.set(s.id, { ...(prev || { mounts: [] }), ok: false, mounts: [], error: s.authError, credCode: s.authErrorCode || 'cred', at: Date.now(), agent: s.agent || '' });
    }
    const [centralResults, ...edgeResults] = await Promise.all([
      (async () => [...demoBmResults(demoServers), ...(central.length ? await collectMany(central, { collect: gatedCollect }) : [])])(),
      ...[...pushByAgent.entries()].map(([agent, list]) => collectViaEdge(agent, list)),
    ]);
    const at = Date.now();
    let ok = 0, errors = 0;
    const srvById = new Map(servers.map((s) => [s.id, s])); // O(N²) 방지 — 1,000대 상한에서 find 는 백만 비교(v2.342)
    const ioEntries = [];
    for (const r of [...centralResults, ...edgeResults.flat()]) {
      const srv = srvById.get(r.id);
      const dev = srv ? slotDevOf(srv, 'bm-storage') : srv;
      const unproven = wasPwUnproven(r);   // 비밀번호를 받기 전에 받아 준 로그인 — 통함 · 거부의 근거가 아니다
      if (dev && trigger === 'manual' && (r.ok || wasLoggedIn(r)) && !unproven) clearOther(dev, true);   // 사람이 누른 수집이 통했다 — 자격이 다른 접속 방식(WinRM)의 정지도 푼다
      // 서버가 비밀번호를 받기 전에 로그인을 받아 줬다(loginMark.js) — 그 비밀번호가 맞다는 근거가 아니다: 정지를 풀지도 걸지도 않는다(읽은 결과는 그대로 싣는다)
      //   19회차 PN-L5: 그 행에 표지(pwUnproven)와 **남아 있는 정지**를 싣는다 — 읽기는 성공인데 서버별 정지가 왜 그대로인지 화면이 말한다(보기만 — 기록을 바꾸지 않는다 · peek)
      const row = unproven ? { ...r, at, agent: srv?.agent || '', pwUnproven: true, ...unprovenStop(dev) } : noteAuth(dev, { ...r, at, agent: srv?.agent || '' }, { logged: wasLoggedIn(r) });   // 자격은 주기 시작 때 읽은 것 — 그 사이 바뀐 자격의 기록은 두고 간다(guardCredOf)
      latest.set(r.id, row);
      // v3.9.0: 중앙이 키로 접속한 결과만 적는다(엣지 PUSH 결과는 엣지 키 — 엣지가 자기 기록에 적는다).
      // 자격 해석이 막아 접속하지 않은 키는 적지 않는다(반증 D3 — 접속 0회를 ‘실패한 사용’ 으로 쌓지 않게).
      // v3.24: 공통 계정 비밀번호 접속도 기록 · 로그인 거부면 계정 단위 정지(sshaccess/outcome.js 하나).
      if (srv && !srv.authErrorCode && !r.authErrorCode && !r.sameCredRejected && !String(srv.agent || '').trim()) {
        noteCredUse(srv, { ok: !!r.ok && !unproven, rejected: r.authFailed === true, ...(unproven ? { code: 'pw-unasked' } : {}), feature: 'bm-storage', trigger });
      }
      ioEntries.push({ id: r.id, result: row, name: srv?.name || srv?.host || '' });
      if (r.ok) ok++; else errors++;
    }
    recordIoFromResults(ioEntries, at);   // v2.915: 디스크 I/O 표본 적재(비동기)
    // 삭제된 서버의 잔존 결과 정리(유령 표시 방지).
    // v2.478(감사 B12): 정리 기준은 '등록된 전체'(비활성 포함) — 활성만 기준이면 서버를 비활성으로 바꾼 순간
    // 마지막 수집 결과가 지워져 화면에 용량 0·'미수집'으로 남는다.
    const ids = new Set(listBmServersRaw().map((s) => s.id));
    for (const id of [...latest.keys()]) if (!ids.has(id)) latest.delete(id);
    // v2.721(감사 S1-04): 데모 계정의 demoOnly 실행은 실서버를 건너뛰었으므로 주기 기준 시각을 갱신하지 않는다 —
    //   갱신하면 사람이 등록한 서버의 주기 수집이 누를 때마다 한 주기씩 밀린다.
    if (!demoOnly) lastRunAt = at;
    // 필드명 okCount — { ok:true, ...summary } 스프레드에서 성공 여부(boolean)를 덮지 않게.
    lastRunSummary = { at, trigger, servers: servers.length - skippedNonDemo, okCount: ok, errors, queued, authStopped, ms: at - started, ...(demoOnly ? { demoOnly: true, skippedNonDemo } : {}) };
    return { ok: true, ...lastRunSummary };
  } finally {
    running = false;
  }
}

/** 폴러 시작 — 30초 틱마다 '주기 경과' 확인 후에만 수집(설정 변경이 재기동 없이 반영). */
export function startBmstorPoller() {
  setInterval(() => {
    if (running) return; // 재진입 가드(CLAUDE.md — 이전 주기가 길어지면 이번 틱 스킵)
    const { intervalMinutes } = getBmSettings();
    if (Date.now() - lastRunAt < intervalMinutes * 60_000) return;
    if (!listBmServersRaw().some((s) => s.enabled !== false)) return; // 등록 0대면 조용히 대기
    bmCollectNow('interval').catch((e) => console.error('[bmstor] 수집 실패:', e.message));
  }, TICK_MS).unref?.();
}

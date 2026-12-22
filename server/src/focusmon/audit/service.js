/**
 * focusmon/audit/service.js — 디스크 점검의 **중앙 쪽**(v3.11.0): 작업 접수 · 중앙 실행기 · 엣지 배달 · 결과 해석 · 준비 상태 · 최근 결과.
 *
 *  · 작업은 그 서버를 맡은 노드가 돈다 — 중앙 직접 수집 서버는 중앙 실행기(createAuditRunner · 동시 1), 엣지 몫은 동기화 응답 `audit.jobs` 로 배달하고
 *    엣지가 동기화 본문 `audit.results` 로 원문(준비 줄 · 실행 줄)을 올린다. 중앙이 **원문을 다시 해석**한다(parse.js — 엣지 해석값을 믿지 않는다).
 *  · 한도: 같은 서버 실행은 `RUN_GAP_MS`(10분)에 한 번(실제로 실행된 때 기준) · 준비 확인은 `CHECK_GAP_MS`(60초)에 한 번 · 한 서버에 작업 하나.
 *  · 시한: 엣지가 받아 가지 않은 작업 `DELIVER_TTL_MS`(30분) · 엣지가 진행 목록(active)에 `SEEN_TTL_MS`(10분) 넘게 싣지 않은 작업 · 실행 중으로 실행 시한 + 10분 ·
 *    요청부터 `JOB_MAX_MS`(12시간) → 'lost'(결과 없음 — 까닭을 단정하지 않는다). 엣지 줄에서 차례를 기다리는 작업은 엣지가 보고하는 동안 지우지 않는다(반증 F3).
 *    'lost' 로 지운 작업은 `LOST_KEEP_MS`(2시간) 기억해 그사이 온 결과를 반영한다(늦게 온 결과를 버리지 않는다 — 엣지 보관 시한 1시간보다 길게).
 *  · 접속처(주소 · 포트 · 계정 · 담당 노드)가 바뀌면 작업 · 준비 상태를 지운다(`forgetReadiness`) — 진행 중이던 결과는 반영하지 않고, DB 회차에는 접속처 지문(`ep`)을 남겨
 *    화면이 지금 접속처의 회차만 '최근 결과' 로 쓴다(예전 주소의 결과가 새 주소의 서버에 붙지 않게 · 반증 F7).
 *  · 상태 파일 `focusmon-audit.json`(준비 상태 · 진행 중 작업 — 비밀 없음 · 원자 쓰기 · 손상 보존). 결과는 DB `fm_audit`(최근 10회 · 90일 · 원문 gzip).
 *  · 숫자는 보고서의 **줄 수**다(장애 횟수 아님) · 끝까지 돌지 않은 실행(시한 · 중단 · 오류)은 숫자를 합계처럼 쓰지 않는다(outcome ≠ 'done').
 */
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { config } from '../../config.js';
import { atomicWriteFileSync, preserveCorrupt } from '../../util/atomicWrite.js';
import { makeJsonFileReader } from '../../util/jsonFileRead.js';   // 107회차: 읽기 오류 ≠ 손상(공용 읽기 — 30초 간격 재읽기)
import { registerStateFile } from '../../util/stateFiles.js';
import * as db from '../db.js';
import { createAuditRunner } from './runner.js';
import { parseReady, readyState, splitRun, parseReport, parseDisks, summarize, evidenceKey, cleanLine } from './parse.js';
import { programSha, wrapperSha, AUDIT_DEADLINE_MS, pathsFor, dirIssue, dirsToCheck, INSTALL_FAILS } from './bundle.js';
import { installDir, installSettingsNote, installSettingsHead } from './settings.js'; // v3.17.0 설치 디렉터리
import { installExec, NODE_INSTALL_CONCURRENCY, INSTALL_CODES, INSTALL_TIMEOUT_MS, INSTALL_TOUCHED } from './install.js'; // v3.17.0 자동 설치
import { uninstallExec, UNINSTALL_CODES, UNINSTALL_KEEPS, UNINSTALL_ROLES, UNINSTALL_KEEPDIR } from './uninstall.js'; // v3.83.0 묶음 C ⑨ 제거
import { unprepExec, UNPREP_CODES, UNPREP_FAILS, UNPREP_KEEPS } from './unprep.js'; // v3.83.0 묶음 C ⑨ 접속 준비 되돌리기
import { installCredFor, credView, CRED_STATES, PREP_FEATURE, INSTALL_FEATURE } from './installCred.js';
import { prepExec, PREP_CODES, PREP_FAILS, AUDIT_SKIPS, PREP_TIMEOUT_MS } from './prep.js'; // v3.18.0 접속 자동 준비
import { putTestResult } from '../store.js'; // v3.18.0 — 준비 뒤 연결 시험 결과를 '키 로그인' 칸에(엣지 시험 결과와 같은 정제)
import { cleanHello, LOGIN_KINDS } from '../hello.js';
import { placesOf, notePlace, forgetPlace, forgetDoubt, dropLost, markKept, migratePlaces, uninstallTargetOf, cleanDirsOf, OLD_DIRS_MAX } from './places.js'; // 묶음 C 통합 반증 3차 — 포탈 파일이 있을 수 있는 곳 목록
import { benchState } from '../bench/live.js'; // 디스크 속도 측정 중에는 점검하지 않는다(서로 값을 흐린다)
import { sameMachinePeers, BASIS, STRONG_BASIS } from './sameMachine.js'; // v3.54.0 ⑤ 같은 서버 판정(주소 · 인벤토리 VM · 호스트 이름)

const gzipAsync = promisify(zlib.gzip);
export const RUN_GAP_MS = 10 * 60_000;
export const CHECK_GAP_MS = 60_000;
export const DELIVER_TTL_MS = 30 * 60_000;
export const LOST_AFTER_MS = AUDIT_DEADLINE_MS + 10 * 60_000;
export const SEEN_TTL_MS = 10 * 60_000;
export const JOB_MAX_MS = 12 * 3600_000;
export const LOST_KEEP_MS = 2 * 3600_000;
/** v3.54.0 ⑥ 설치 · 준비 'lost' 의 까닭(markLost — 웹 LOST_WHY_TEXT 와 같다). 모듈 머리에 둔다(load 가 쓴다 — TDZ). */
export const LOST_WHY = Object.freeze(['undelivered', 'no-result', 'restart']);
const LOST_MAX = 300;
/** 엣지 진행 목록 받기 상한 — 엣지 대기열(runner QUEUE_MAX 200) + 보낼 결과보다 크게. */
const ACTIVE_MAX = 300;   // 51회차 #7: 엣지 대기열(runner QUEUE_MAX 200) + 보낼 결과(엣지 AUDIT_RESULTS_MAX 64) 보다 크게
/** 51회차 #1(재현): 엣지 한 곳에 동시에 맡기는 작업(대기 · 실행 · 결과 보내는 중) 상한 — 엣지 결과 대기열(64)보다 작게. 배압이 없으면
 *  접속 전에 끝나는 작업(key-stopped · version · queue-full)이 100건을 넘을 때 결과가 대기열을 넘쳐 'lost' 로 남았다(200건 중 64건). */
export const EDGE_INFLIGHT_MAX = 40;
export const REDELIVER_MS = 2 * 60_000;
export const MAX_DELIVER = 3;
export const MAX_JOBS = 500;
export const RESULTS_PER_SYNC = 8;   // 50회차 R1: 엣지 AUDIT_RESULTS_PER_SYNC 와 같게(일괄 설치 · 준비 결과를 몇 번의 동기화 안에 받는다 — 바이트 상한은 엣지가 지킨다)
/** 화면에 싣는 한도(박지 않는다 — 응답 limits). */
export const LIMITS = Object.freeze({ runGapMin: RUN_GAP_MS / 60_000, checkGapSec: CHECK_GAP_MS / 1000, nodeConcurrency: 1, deadlineMin: Math.round(AUDIT_DEADLINE_MS / 60_000), keepRuns: db.AUDIT_KEEP, keepDays: db.AUDIT_KEEP_DAYS,
  installConcurrency: NODE_INSTALL_CONCURRENCY, installTimeoutSec: INSTALL_TIMEOUT_MS / 1000, prepTimeoutSec: PREP_TIMEOUT_MS / 1000 });
/** 엣지가 알려 온 설치 계정 상태를 믿는 시간 — 지나면 '모름'(엣지가 옛 판이거나 끊김). 설치 작업도 이 안에 알려 온 엣지에만 내려보낸다(옛 판 엣지는 'install' 을 점검 실행으로 읽는다). */
export const EDGE_CRED_TTL_MS = 10 * 60_000;

export const OUTCOMES = Object.freeze(['done', 'timeout', 'program-timeout', 'program-error', 'incomplete', 'cut', 'report-shape', 'no-start', 'sudo-denied', 'sudo-tty', 'wrapper-nopython', 'wrapper-args', 'wrapper-busy', 'wrapper-tmp', 'wrapper-nonce', 'wrapper-other']);
export const KINDS = Object.freeze(['done', 'not-ready', 'no-key', 'auth', 'auth-stopped', 'hostkey', 'unreachable', 'timeout', 'bad-output', 'busy', 'queue-full', 'too-big']);
export const READY_STATES = Object.freeze(['ready', 'nopy', 'pyold', 'notinstalled', 'unreadable', 'version', 'owner', 'nosudo', 'bad-output']);

const FILE_NAME = registerStateFile('focusmon-audit.json');
const file = () => path.join(config.configDir, FILE_NAME);
let S = null; // { ready: {tid: rec}, jobs: [job], lost: {runId: job} }
let loadErr = '';
/*
 * 107회차(재현 — EISDIR): 읽기 오류(EACCES · EIO · EISDIR)는 손상이 아니다 — 예전 catch 하나는 온전한 원본(서버별 준비 상태 · 진행 중 작업)을 .corrupt 로 옮기고 빈 상태를 캐시해
 *   다음 쓰기가 원본 자리를 덮었다. 이제 원본을 두고 · 그동안 상태는 메모리에만 두고 쓰지 않는다(writeState). 30초 간격으로 다시 읽어, 그동안 메모리 상태가 바뀌지 않았으면
 *   파일 상태로 바꿔 끼운다. 바뀌었으면(작업 접수 등) 바꿔 끼우지 않는다 — 진행 중 작업을 잃지 않게 이 프로세스는 메모리로 계속 돌고 재시작 때 파일을 읽는다. parse 실패는 예전과 같다.
 */
const _reader = makeJsonFileReader(() => file(), { parse: (t) => t, preserve: false, tag: 'focusmon-audit' });
let _readErr = '';
let _memChanged = false;
function load() {
  if (S && (!_readErr || _memChanged)) return S;
  const rr = _reader.read();
  if (rr.kind === 'read-error') {
    _readErr = String(rr.error?.code || 'read-error').slice(0, 32);
    loadErr = `읽기 오류(${_readErr}) — 원본은 그대로 두었습니다 · 점검 상태를 저장하지 않습니다(30초마다 다시 읽습니다)`;
    if (!S) S = { ready: Object.create(null), jobs: [], lost: Object.create(null) };
    return S;
  }
  if (_readErr) { _readErr = ''; loadErr = ''; }
  try {
    if (rr.kind === 'missing') throw Object.assign(new Error('없음'), { code: 'ENOENT' });
    const j = JSON.parse(rr.value);
    const ready = j && typeof j.ready === 'object' && !Array.isArray(j.ready) ? j.ready : {};
    S = { ready: Object.create(null), jobs: [], lost: Object.create(null) };
    for (const [k, v] of Object.entries(ready).slice(0, 2000)) if (/^fm-[a-z0-9-]{4,40}$/.test(k) && v && typeof v === 'object') S.ready[k] = v;
    S.jobs = (Array.isArray(j?.jobs) ? j.jobs : []).filter((x) => x && typeof x.runId === 'string' && typeof x.tid === 'string').slice(0, MAX_JOBS);
    const lost = j && typeof j.lost === 'object' && !Array.isArray(j.lost) ? j.lost : {};
    for (const [k, v] of Object.entries(lost).slice(0, LOST_MAX)) if (/^da-[0-9a-f]{12}$/.test(k) && v && typeof v.tid === 'string' && v.node) S.lost[k] = v;
    // 묶음 C 통합 반증 3차: places 칸이 없는 상태 파일(v3.80.x 까지 — 이 칸은 v3.83.0 부터) — 준비 상태의 위치 · 마지막 설치로 한 번 채운다(places.migratePlaces).
    //   통합 반증 5차 new-3 · new-4: 그 판의 lost 보관함(2시간)에 있는 결과 없는 설치 · 접속 준비 + 점검은 그 작업의 runId 로 lost 줄을 단다 — 늦게 온 결과가 거두게
    //   (옛 lastPrep 에는 디렉터리가 없어 옮김이 적지 못했다). 마지막 기록(같은 시각 · 받아 감)과 맞는 작업만 — 배달 안 됨은 아무것도 놓지 않았다.
    for (const [tid, v] of Object.entries(S.ready)) {
      const fresh = v.places === undefined;
      migratePlaces(v);
      if (fresh) for (const l of Object.values(S.lost)) if (l.tid === tid) migrateLost(v, l);
    }
    // 61회차 F1(재현): '반영 중'(ingesting)은 이 프로세스 안에서만 참이다 — 결과 반영(DB await) 도중 포탈이 다시 시작되면 파일에 남은 'ingesting' 이
    //   jobExpired(시한 없음) · 결과 받기(건너뜀) · 접수('busy')에서 영원히 그 서버의 점검을 막았다(48시간 뒤에도 busy). 앞 프로세스의 반영은 끝나지 않았으므로
    //   '실행 중' 으로 되돌린다 — ack 를 못 받은 엣지가 다시 보내면 반영하고, 안 오면 보통 시한(seen · 실행 시한)으로 'lost' 가 된다.
    //   다시 배달하지는 않는다(배달 횟수를 채운다) — 엣지는 이미 실행을 끝냈다(ack 를 받았으면 결과도 없다). 다시 배달하면 root 점검이 10분 간격 없이 한 번 더 돈다.
    for (const x of S.jobs) if (x.state === 'ingesting') { x.state = 'running'; x.deliveries = Math.max(Number(x.deliveries) || 0, MAX_DELIVER); }
    for (const v of Object.values(S.lost)) if (v.state === 'ingesting') delete v.state;
    // 이 프로세스에서 처음 읽은 때 남아 있는 중앙 작업은 앞 프로세스의 것 — 끝을 알 수 없으므로 'lost' 로 남긴다(엣지 작업은 그대로 기다린다).
    //   startAuditService 에서 하면 기동 직후(폴러 순차 기동 최대 1분) 사용자가 건 작업까지 지웠다.
    const stale = S.jobs.filter((x) => !x.node);
    for (const x of stale) {
      const rec = S.ready[x.tid] || {};
      // v3.54.0 ⑥: 설치 · 준비 작업은 그 카드의 마지막 결과 칸에(디스크 점검 카드의 오류 칸이 아니다)
      //   통합 반증 integ-2: 제거 · 되돌리기도 그 카드의 칸에(sweep 과 같은 네 모드 — 예전엔 디스크 점검 카드의 오류 칸에 갔다)
      if (['install', 'prep', 'uninstall', 'unprep'].includes(x.mode)) markLost(rec, x, Date.now(), 'restart');
      else rec.lastError = { at: Date.now(), kind: 'lost', error: '포탈이 다시 시작돼 진행 중이던 점검의 결과를 받지 못했습니다.' };
      S.ready[x.tid] = rec;
    }
    if (stale.length) { S.jobs = S.jobs.filter((x) => x.node); persist(); }
  } catch (e) {
    if (e?.code !== 'ENOENT') { try { preserveCorrupt(file()); } catch { /* */ } loadErr = String(e?.message || e).slice(0, 160); }
    S = { ready: Object.create(null), jobs: [], lost: Object.create(null) };
  }
  return S;
}
function writeState() {
  load();
  if (_readErr) {   // 107회차: 못 읽은 상태 파일 위에 쓰지 않는다(메모리로 계속 — 재시작 때 파일을 읽는다)
    _memChanged = true;
    // 115회차: 여기서부터 load 는 파일을 다시 읽지 않는다 — '30초마다 다시 읽습니다' 는 더는 사실이 아니다(화면 · 점검이 이 글을 그대로 보인다).
    loadErr = `읽기 오류(${_readErr}) — 원본은 그대로 두었습니다 · 그동안 점검 상태가 바뀌어 이 프로세스는 메모리 상태로 계속 돌고 상태 파일을 쓰지 않습니다(포탈을 다시 시작하면 파일을 다시 읽습니다)`;
    return;
  }
  try { atomicWriteFileSync(file(), JSON.stringify({ v: 1, ready: load().ready, jobs: load().jobs, lost: load().lost })); } catch (e) { console.warn('[focusmon-audit] 상태 파일을 쓰지 못했습니다:', String(e?.message || e).slice(0, 160)); } }
/*
 * 51회차 #2: 엣지 동기화 한 번(handleEdgeAudit)이 받은 설치 · 준비 · 확인 결과(최대 RESULTS_PER_SYNC 8건)를 ingestResult 마다 원자 쓰기(fsync 둘)해
 *   한 요청에 상태 파일을 9번 썼다(실측 — 대상 2,000 개 상태 파일 291KB 에서 28~42ms 동기 · 이 컨테이너). 묶음 안에서는 persist 가 '더러움' 만 적고
 *   묶음이 끝날 때 한 번 쓴다. 묶는 것은 **동기 구간뿐**이다 — 점검 결과(DB await 뒤)의 쓰기는 묶음이 끝난 뒤에 돌므로 예전처럼 곧바로 쓴다.
 *   단건 경로(중앙 실행기 onResult · 접수 · 정리)는 묶음 밖이라 그대로다. 메모리는 예전처럼 쓰기 전에 바뀌고, 쓰기 실패는 예전처럼 콘솔 경고뿐(응답은 같다).
 */
let persistBatch = null;
function persist() { if (persistBatch) { persistBatch.dirty = true; return; } writeState(); }
function inPersistBatch(fn) {
  if (persistBatch) return fn();
  persistBatch = { dirty: false };
  try { return fn(); } finally { const b = persistBatch; persistBatch = null; if (b.dirty) writeState(); }
}
export function auditStateError() { load(); return loadErr; }

/*
 * 묶음 C 통합 반증 3차(위치 기억을 다시 짬): 포탈 파일이 있을 수 있는 곳은 목록 하나(rec.places — places.js · 판정 코어 하나).
 *   반증 3차의 '마지막으로 본 위치' 한 칸(lastDir)과 통합 반증 2차의 '설치하다 멈춘 곳' 칸(stopDir)을 대체한다 — 두 칸은 이 묶음에서 처음 생겨 릴리스된 적이 없다.
 *   rec.dir(지금 준비 상태의 위치)은 그대로 둔다 — 준비 확인 후보 · 옛 위치 정리 · 화면의 '설치된 곳' 이 쓴다.
 *   rec.dirBy(반증 4차 uninstall4-1): rec.dir 을 어디서 알았나 — 'ready'(준비 확인이 그 위치에서 state 를 같이 봄) · 'install'(설치 결과 — 준비 줄이 없어
 *   state 는 설치 전 확인) · null(위치 없음 또는 이 칸이 생기기 전 기록). 화면은 'ready' 일 때만 state 와 위치를 묶어 말한다.
 */
export { placesOf, uninstallTargetOf, oldDirsOf, cleanDirsOf, cleanPlanOf, keptDirsOf, migratePlaces, UNINSTALL_BASIS, PLACE_HOW, PLACE_FROM, KEPT_VALUES, KEPT_WAIT } from './places.js';

/**
 * 옛 위치 정리에서 남긴 까닭별 수(install.parseInstallOut · 엣지가 보낸 값 모두 — 아는 까닭 · 0~10 정수만 · 없는 칸은 0).
 *  객체가 아니면 null(옛 노드는 까닭을 보내지 않는다 — 웹은 묶음 글) · 칸 하나라도 범위 밖 · 글자면 전체 null(모름 — 되돌리기 정제와 같은 규칙).
 *  통합 반증 2차 new 6: 아는 까닭이 모두 0 이어도 객체로 돌려준다(예전엔 null — 더 새 노드의 '모르는 까닭뿐' 을 옛 노드와 가르지 못해 웹이 셋 가운데라 단정했다).
 */
export const OLD_KEEP_WHY = Object.freeze(['changed', 'link', 'rmfail']);
export function keepWhyOf(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const out = {};
  for (const k of OLD_KEEP_WHY) {
    const x = Object.hasOwn(v, k) ? v[k] : 0;
    if (!(Number.isInteger(x) && x >= 0 && x <= 10)) return null;   // 통합 반증 integ-4: 범위 밖 · 글자는 0 이 아니라 모름(전체 null — 되돌리기 정제와 같은 규칙)
    out[k] = x;
  }
  return out;
}

const newRunId = () => `da-${crypto.randomBytes(6).toString('hex')}`;
const hash12 = (s) => crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, 12);
/** 접속처 지문 — 담당 노드(소문자) · 주소 · 포트 · 계정. 같은 사설 IP 가 법인마다 다른 서버일 수 있어 노드를 넣는다. */
export function endpointKey(t) { return hash12(`${String(t?.agent || '').toLowerCase()}|${String(t?.host || '')}|${Number(t?.port) || 22}|${String(t?.username || '')}`); }
/** 작업이 아직 살아 있는가(진행 중 목록 또는 'lost' 기억) — 접속처가 바뀌어 지운 작업의 결과는 반영하지 않는다. */
const liveJob = (runId) => load().jobs.find((x) => x.runId === runId) || load().lost[runId] || null;

/* ── 결과 정리 · 해석 ───────────────────────────────────────────────────── */
/**
 * 실행 결과의 끝 상태(판정 코어 — 화면 문구 키). 'done' 만 숫자를 합계로 쓴다.
 * @param {ReturnType<typeof splitRun>} sp  @param {{kind:string, stderr?:string}} r  @param {{complete:boolean}} rep
 */
export function runOutcome(sp, r, rep) {
  if (r.kind === 'timeout') return 'timeout';
  // 실행 파일의 오류 표지는 BEGIN 보다 먼저(첫 줄) 나온다 — begun 보다 먼저 본다(반증 F6)
  if (sp.err) return OUTCOMES.includes(`wrapper-${sp.err}`) ? `wrapper-${sp.err}` : 'wrapper-other';
  if (!sp.begun) {
    const e = String(r.stderr || '');
    if (/password is required|not allowed to execute|may not run sudo/i.test(e)) return 'sudo-denied';
    if (/must have a tty/i.test(e)) return 'sudo-tty';
    return 'no-start';
  }
  if (sp.rc == null || !sp.ended) return 'cut';
  if (sp.rc === 137) return 'program-timeout';
  if (sp.rc !== 0) return 'program-error';
  if (!rep.complete) return 'incomplete';
  // 보고서 모양이 프로그램의 것이 아니다(로그에서 온 줄이 보고서 줄처럼 보인다) — 숫자를 합계로 쓰지 않는다
  if (rep.shape && rep.shape.length) return 'report-shape';
  return 'done';
}

/** 한 결과 해석(순수에 가깝다 — DB 이전 회차의 근거 열쇠를 받는다). */
export function analyzeRun(result, { prevKeys = null } = {}) {
  const sp = splitRun(result.out || []);
  const rep = parseReport(sp.report);
  const disks = parseDisks(sp.lsblk, sp.raid);
  const sum = summarize(rep, disks);
  const outcome = runOutcome(sp, result, rep);
  const ek = rep.evidence.map((e) => hash12(evidenceKey(e)));
  const newN = prevKeys ? ek.filter((k) => !prevKeys.has(k)).length : null;
  // 시작하지 못한 실행은 까닭을 표준 오류 첫 줄로 남긴다(sudo · 실행 파일 — 대상 서버의 글이라 정리 · 상한)
  const errLine = !sp.begun ? cleanLine(String(result.stderr || '').split('\n').find((x) => x.trim()) || '', 200) : '';
  return { outcome, rc: sp.rc, begun: sp.begun, summary: { ...sum, ek: ek.slice(0, 2000), newN, truncated: !!result.truncated, outBytes: result.outBytes || 0, osDisks: disks.filter((d) => d.src === 'os').length, ...(errLine ? { stderr: errLine } : {}) } };
}

/** DB 기록을 멈출 만큼 여유 공간이 없는가(기록기 recorder 의 판정 — 10초마다 갱신). 기록기를 읽지 못하면 false. */
let spaceLow = () => false;
export function setSpaceProbe(fn) { if (typeof fn === 'function') spaceLow = fn; }

/*
 * 묶음 C 반증 4차 unprep4-2(재현): 되돌린 뒤 '다시 준비' 판정의 근거 — 마지막 결과 한 건(결과마다 덮인다)이 아니라 **사실을 확인한 작업의 시각**을 이어 적는다.
 *   3차까지는 화면이 마지막 되돌리기 한 건의 '거둔 수' 만 보아, 두 번째 되돌리기(이미 없음 — removed 0 · absent) · 실패 · lost 한 번으로
 *   낡은 '연결됨' 에 다시 잠겼다(키는 서버에 없다). 판정 코어는 이 두 함수 하나 — 화면(focusMonPrepText.prepRowState)은 두 시각만 견준다.
 *  · lastUnprep.goneAt — 이 노드 키가 그 계정의 홈 authorized_keys 에 없음을 확인한 되돌리기: 거둠(removed > 0) · 원래 없음(absent) · 계정 지움(deleted).
 *      결과 까닭과 무관하다(표지는 그 일을 마친 뒤에만 찍힌다 — 시한 · 멈춤이어도 이미 거뒀으면 거둔 것). 계정을 찾지 못함(noacct)은 없음과 이름 서비스 장애를
 *      가를 수 없어 세지 않는다(반증 2차 unprep2-1).
 *  · lastPrep.keyAt — 이 노드 키를 넣었거나 확인한 준비: ok(넣음 · 이미 있음 · 다른 옵션으로 있음 + 연결 시험 통과) · login(넣음 · 이미 있음 — 연결 시험만 실패).
 *      시한 · 멈춤은 끝까지 확인하지 않았다 — 세지 않는다(반증 3차 unprep3-4).
 *  · 실패 · lost · 세지 않는 결과는 앞 값을 그대로 잇는다. 시각은 **작업을 접수한 시각**(requestedAt) — 한 서버에 작업은 하나씩이라 접수 순서가 실행 순서다
 *    (lost 뒤 늦게 온 결과가 그 사이의 준비보다 새것으로 보이지 않게). 접수 시각이 없으면 반영 시각.
 */
const jobAt = (job, now) => (Number.isFinite(job?.requestedAt) ? job.requestedAt : now);
export function unprepGoneAt(prev, q, job, now) {
  const gone = (Number.isInteger(q?.removed) && q.removed > 0) || q?.absent === true || q?.deleted === true;
  if (gone) return jobAt(job, now);
  return Number.isFinite(prev?.goneAt) ? prev.goneAt : null;
}
export function prepKeyAt(prev, code, p, job, now) {
  // 참거짓은 rec.lastPrep 과 같은 정규화(!!) — 중앙 준비기는 정제 전 결과를 넘긴다
  const put = (code === 'ok' && (!!p?.added || !!p?.have || !!p?.differs)) || (code === 'login' && (!!p?.added || !!p?.have));
  if (put) return jobAt(job, now);
  return Number.isFinite(prev?.keyAt) ? prev.keyAt : null;
}

/** 중앙 상태에 결과 하나 반영(로컬 · 엣지 공통). 작업이 지워졌으면(접속처 변경 · 대상 삭제) 반영하지 않는다. */
export async function ingestResult(job, r, { node = '', now = Date.now() } = {}) {
  const st = load();
  const tid = job.tid;
  if (!liveJob(job.runId)) return { wrote: null, dropped: true };
  const rec = { ...(st.ready[tid] || {}) };
  // 통합 반증 4차 N1: 결과를 못 받아 적은 이 작업의 lost 줄을 먼저 거둔다(어느 결과든 — 설치 칸 없이 끝난 접속 준비 + 점검도 그 디렉터리에 손대지 않았다) ·
  //   설치를 돌렸으면 아래 설치 갈래가 실제 손댄 정도로 다시 적는다
  dropLost(rec, job.runId);
  const readyLines = Array.isArray(r.ready) ? r.ready : [];
  // v3.17.0: 준비 줄은 **그 작업이 정한 후보 디렉터리 가운데** 결과가 말한 곳으로 다시 해석한다(엣지가 다른 곳을 말하면 반영하지 않는다).
  //   옛 작업 · 옛 엣지(디렉터리 칸 없음)는 기본 경로.
  // v3.18.0: 접속 준비 + 디스크 점검 함께(job.audit)도 설치와 같이 그 디렉터리 하나 · 함께가 아니면 준비 줄을 받지 않는다(후보 없음)
  const instLike = job.mode === 'install' || (job.mode === 'prep' && job.audit === true && !!r.install);
  const unLike = job.mode === 'uninstall';   // v3.83.0 ⑨ 제거 — 그 디렉터리 하나의 준비 줄(지웠으면 'notinstalled')
  const cands = instLike || unLike ? [job.dir ?? ''] : job.mode === 'prep' || job.mode === 'unprep' ? [] : (Array.isArray(job.cands) ? job.cands : ['']);
  const rdir = r.dir === undefined || r.dir === null ? (cands.includes('') ? '' : null) : (typeof r.dir === 'string' && !dirIssue(r.dir) && cands.includes(r.dir) ? r.dir : null);
  let rsState = null;
  if (readyLines.length && rdir !== null) {
    const P = pathsFor(rdir);
    const rd = parseReady(readyLines);
    const rs = readyState(rd, { programPath: P.program, wrapperPath: P.wrapper, programSha: programSha(), wrapperSha: wrapperSha(rdir), dirs: dirsToCheck(P) });
    rsState = rs.state;
    // 통합 반증 4차 N6: 제거가 지금 준비 상태의 위치와 **다른** 곳을 봤으면 그 위치 · 상태를 덮지 않는다(다른 곳을 비운 제거가 동작 중인 위치를 잊게 했다) — 그곳은 places 로만
    const otherDir = unLike && typeof rec.dir === 'string' && !dirIssue(rec.dir) && rec.dir !== rdir;
    // 묶음 C 반증 2차 uninstall2-1: '설치 안 됨' 은 두 파일 가운데 하나만 없어도 나온다 — 남은 파일이 있으면 설치 위치를 잊지 않는다(제거가 다른 디렉터리를 겨누지 않게)
    const left = !!(rd.files[P.program]?.present || rd.files[P.wrapper]?.present);
    const seenDir = rs.state === 'notinstalled' && !left ? null : rdir;
    // 반증 4차 uninstall4-1: 위치를 어디서 알았나(dirBy) — 'ready' = 이 준비 확인이 그 위치에서 상태를 같이 봄('설치 안 됨' 이면 두 파일 가운데 하나만 본 것)
    if (!otherDir) Object.assign(rec, { at: now, state: rs.state, reason: rs.reason, dmi: rd.dmi, py: rd.pyVer ? rd.pyVer.join('.') : null, node, dir: seenDir, dirBy: seenDir === null ? null : 'ready' });
    // 포탈 파일이 있을 수 있는 곳(통합 반증 3차 — places.js): 파일을 본 곳은 확인된 곳(손 설치로 옮긴 곳 포함 — 더 새 관측) ·
    //   두 파일 모두 없음을 끝까지 본 곳은 의심 줄만 지운다(확인된 곳은 제거 · 옛 위치 정리만 지운다 — 남은 포탈 sudoers 가 그곳을 가리킬 수 있다).
    //   제거 작업의 준비 줄은 여기서 지우지 않는다 — 제거 갈래가 지우지 못한 것(rmfail)까지 보고 정한다.
    if (left) notePlace(rec, { dir: rdir, how: 'seen', at: now, from: 'ready' });
    // 통합 반증 4차 N4: 디렉터리가 남았으면(빈 폴더 + 표지 · 미리 있던 폴더) 지우지 않는다 — 'dir' · 'cut' 이 기억하려던 것이 그것이다
    else if (!unLike && rd.begun && rd.ended && rd.files[P.program] && rd.files[P.wrapper] && rd.dirs[dirsToCheck(P).need[0]] === null) forgetDoubt(rec, rdir);
  }
  if (job.mode === 'prep') {
    // v3.18.0 접속 자동 준비 — 노드가 정제해 올린 까닭 이름 · 단계만(원격 글 없음). 연결 시험 결과는 '키 로그인' 칸(store.putTestResult)으로.
    const p = r.prep && typeof r.prep === 'object' ? r.prep : {};
    const lg = r.login && typeof r.login === 'object' ? r.login : null;
    const code = PREP_CODES.includes(p.code) ? p.code : 'unreachable';
    rec.lastPrep = { at: now, by: job.by || '', ok: code === 'ok', code, fail: p.fail || null, step: Number.isInteger(p.step) ? p.step : 0, rc: Number.isInteger(p.rc) ? p.rc : null,
      acct: p.acct || '', key: p.key || '', src: p.src || null, cred: p.cred || null, priv: p.priv || null, created: !!p.created, exists: !!p.exists, added: !!p.added, have: !!p.have,
      differs: !!p.differs, partial: !!p.partial, warn: Array.isArray(p.warn) ? p.warn : [],
      from: p.from === true, fromAsked: !!job.from, age: job.age === 'default' ? 'default' : 'never', login: lg ? lg.kind : null, // 반증 D2 — from 은 실제로 넣었을 때만
      audit: !job.audit ? 'off' : r.install ? 'done' : (AUDIT_SKIPS.includes(r.auditSkip) ? r.auditSkip : 'skip'),
      keyAt: prepKeyAt(rec.lastPrep, code, p, job, now) };   // 반증 4차 unprep4-2: 키를 넣었거나 확인한 준비의 시각(실패는 앞 값을 잇는다)
    if (lg) { try { putTestResult(tid, { ok: lg.ok === true, kind: LOGIN_KINDS.includes(lg.kind) ? lg.kind : 'unreachable', error: lg.error || '', hello: cleanHello(lg.hello), ms: Number.isFinite(lg.ms) ? lg.ms : null, via: node ? 'edge' : 'central' }, now); } catch { /* 시험 칸은 다음 시험이 채운다 */ } }
  }
  if (instLike) {
    const ins = r.install && typeof r.install === 'object' ? r.install : {};
    // v3.17.0 반증 D4: 노드가 말한 'ok' 를 믿지 않는다 — 중앙이 준비 줄을 다시 판정해 준비됨일 때만 'ok'.
    //   준비 줄이 없거나 후보 밖이면 '설치함 · 확인 못 함'(check), 판정이 준비됨이 아니면 '설치함 · 준비 안 됨'(not-ready — 까닭은 준비 상태 칸).
    let code = INSTALL_CODES.includes(ins.code) ? ins.code : 'unreachable';
    if (code === 'ok') code = rsState === null ? 'check' : rsState === 'ready' ? 'ok' : 'not-ready';
    rec.lastInstall = { at: now, by: job.by || '', ok: code === 'ok' || code === 'check', code, ready: code === 'not-ready' ? rsState : null, fail: ins.fail || null, step: Number.isInteger(ins.step) ? ins.step : 0,
      rc: Number.isInteger(ins.rc) ? ins.rc : null, acct: ins.acct || '', key: ins.key || '', src: ins.src || null, cred: ins.cred || null, dir: job.dir ?? '', nopy: !!ins.nopy, oldRm: ins.oldRm || 0, oldKeep: ins.oldKeep || 0, oldKeepWhy: keepWhyOf(ins.oldKeepWhy), priv: ins.priv || null };
    // 설치는 됐는데 준비 줄이 없다(수집 계정 로그인 거부 등) — 설치한 곳은 안다. 상태(state)는 설치 전 확인 그대로라 위치의 근거를 'install' 로 따로 적는다
    //   (반증 4차 uninstall4-1: 예전엔 앞 확인의 '설치 안 됨' 과 이 위치가 한 칸에 겹쳐 화면이 '두 파일 가운데 하나만 남음' 이라 단정했다)
    if (rec.lastInstall.ok && (!readyLines.length || rdir === null)) { rec.dir = job.dir ?? ''; rec.dirBy = 'install'; }
    // 반증 3차 uninstall3-1: 설치한 곳(확인된 위치)은 ok · check 일 때만 기억한다.
    // 통합 반증 3차(위치 목록 — places.js): 결과를 못 받아 적은 이 작업의 줄(lost)을 먼저 거두고 실제 결과로 다시 적는다(늦게 온 결과 — new 1).
    //   성공 · 확인 = 확인된 곳 · 설치 파일이 끝났고(노드 ok · check — 중앙 다시 판정 전 · 4차 N5) 옛 위치에 남긴 것이 없으면 넘겨받은 옛 위치를 지운다(새 sudoers 가 옛 줄을 덮는다).
    //   실패는 손댄 정도(install.touched — files · dir · cut)대로 의심 곳에 적는다 — 옛 노드(touched 없음)는 멈춘 단계로 본다: 4 files · 5 sudoers ·
    //   6 · 7(노드는 끝까지 했는데 중앙 다시 판정이 '준비 안 됨' — 준비 줄이 잘려 파일 줄을 못 봤으면 준비 줄 갈래가 확인된 곳을 적지 못한다)은 파일을 놓았다.
    //   접속 준비 + 디스크 점검(instLike)도 같은 길이다(new 4).
    const jdir = job.dir ?? '';
    // 통합 반증 5차 new-1: 옛 위치 정리는 디렉터리마다 — 그곳에 남긴 것이 없으면 잊고, 남겼으면 남김 표지(옛 위치 정리 대상에서 빠진다 — 예전엔 모두 아니면
    //   전무라 판본이 다른 · 심링크 · 지우지 못한 파일 하나가 그 서버에 '옛 위치 정리(다시 설치)' 를 끝없이 열었다). 옛 노드(oldKeepDirs 없음) · 남긴 수와 곳이 어긋난 결과는
    //   모두 아니면 전무(남김 0 → 모두 잊음 · 아니면 모두 표지 — 어디에 남겼는지 모른다). 노드가 말한 곳은 이 작업의 옛 위치 안에서만 믿는다.
    //   통합 반증 6차 new6-3: 어디에 남겼는지 모르는 표지는 '남겼을 수 있음'('maybe' — 앞선 true 도 · 7차 new7-1) — 옛 위치가 하나뿐이면 그곳이다(true). 표지 곳은
    //   다른 옛 위치가 없는 다음 다시 설치의 정리 대상에 들어가(cleanDirsOf — 섞지 않음 · 7차) 디렉터리마다 다시 판정한다 — 화면을 다시 열지는 않는다(oldDirsOf · 고리 없음).
    if (ins.code === 'ok' || ins.code === 'check') {
      const olds = (Array.isArray(job.oldDirs) ? job.oldDirs : []).filter((d) => d !== jdir);
      const kd = Array.isArray(ins.oldKeepDirs) ? ins.oldKeepDirs.filter((d) => olds.includes(d)) : null;
      const all = kd === null || (kd.length === 0 && rec.lastInstall.oldKeep > 0);
      for (const d of olds) {
        if (all ? rec.lastInstall.oldKeep === 0 : !kd.includes(d)) forgetPlace(rec, d);
        else markKept(rec, d, now, !all || olds.length === 1);
      }
    }
    if (rec.lastInstall.ok) notePlace(rec, { dir: jdir, how: 'seen', at: now, from: 'install' });
    else {
      const touched = INSTALL_TOUCHED.includes(ins.touched) ? ins.touched : (rec.lastInstall.step >= 4 ? 'files' : 'no');
      rec.lastInstall.touched = touched;
      if (touched !== 'no') notePlace(rec, { dir: jdir, how: touched, at: now });
    }
  }
  else if (job.mode === 'unprep') {
    // v3.83.0 ⑨ 접속 준비 되돌리기 — 노드가 정제해 올린 까닭 이름 · 수 · 참거짓만(원격 글 없음). 키를 거뒀으면 키 로그인 칸은 다음 시험이 채운다.
    const q = r.unprep && typeof r.unprep === 'object' ? r.unprep : {};
    const code = UNPREP_CODES.includes(q.code) ? q.code : 'unreachable';
    rec.lastUnprep = { at: now, by: job.by || '', ok: code === 'ok' || code === 'partial', code, fail: UNPREP_FAILS.includes(q.fail) ? q.fail : (q.fail ? 'other' : null), step: Number.isInteger(q.step) ? q.step : 0,
      rc: Number.isInteger(q.rc) ? q.rc : null, acct: q.acct || '', key: q.key || '', src: q.src || null, cred: q.cred || null, priv: q.priv || null, asked: job.removeAccount === true,
      noacct: q.noacct === true, removed: Number.isInteger(q.removed) ? q.removed : null, absent: q.absent === true, keys: Number.isInteger(q.keys) ? q.keys : null, deleted: q.deleted === true, homeLeft: q.homeLeft === true, keep: UNPREP_KEEPS.includes(q.keep) ? q.keep : null,
      goneAt: unprepGoneAt(rec.lastUnprep, q, job, now) };   // 반증 4차 unprep4-2: 이 노드 키가 없음을 확인한 되돌리기의 시각(실패 · lost · 계정 못 찾음은 앞 값을 잇는다)
  }
  else if (unLike) {
    // v3.83.0 ⑨: 노드가 말한 'ok' 를 믿지 않는다 — 중앙이 준비 줄을 다시 판정해 '설치 안 됨' 일 때만 ok · 준비 줄이 없으면 '지웠지만 확인 못 함'(check) ·
    //   판정이 '설치 안 됨' 이 아니면(남긴 파일이 있다) partial. 지운 것 · 남긴 것은 역할 이름 · 정해 둔 까닭만(원격 글 없음).
    const u = r.uninstall && typeof r.uninstall === 'object' ? r.uninstall : {};
    let code = UNINSTALL_CODES.includes(u.code) ? u.code : 'unreachable';
    // 묶음 C 반증 uninstall-3 · 4(재현): 다시 판정은 readyState 의 상태 순서(nopy · pyold · bad-output 이 파일 판정보다 앞)에 기대지 않고 **그 디렉터리의 두 파일**을 본다 —
    //   준비 줄이 끝까지 왔고 두 파일 모두 없음 = 지움(파이썬이 없어도) · 하나라도 있음 = 남음(partial) · 줄이 없거나 잘림 = 모름. 노드의 'partial'(손댄 것을 둠)은 모름이어도 그대로.
    let gone = null;
    if (readyLines.length && rdir !== null) {
      const P = pathsFor(rdir); const rd = parseReady(readyLines);
      const pf = rd.files[P.program]; const wf = rd.files[P.wrapper];
      if (rd.begun && rd.ended && pf && wf) gone = !pf.present && !wf.present;
    }
    if (code === 'ok') code = gone === null ? 'check' : gone ? 'ok' : 'partial';
    // 통합 반증 4차 N6: 다른 곳(준비 상태의 위치가 아닌 곳)을 비운 제거는 준비 상태의 위치 · 상태를 지우지 않는다(위 준비 줄 갈래와 같다)
    const elsewhere = typeof rec.dir === 'string' && !dirIssue(rec.dir) && rec.dir !== (job.dir ?? '');
    if (gone === true && !elsewhere) { rec.state = 'notinstalled'; rec.reason = null; rec.dir = null; rec.dirBy = null; }
    const kept = Object.fromEntries(UNINSTALL_ROLES.filter((k) => UNINSTALL_KEEPS.includes(u.kept?.[k])).map((k) => [k, u.kept[k]]));
    // 반증 3차 uninstall3-1: 마지막으로 본 위치는 **그 디렉터리에서** 두 파일 없음을 확인한 제거로만 지운다(실패 · lost · 확인 못 한 제거는 그대로 — 다시 누르면 같은 곳)
    // 반증 4차 uninstall4-2(재현): 두 파일은 없어도 지우려다 못 지운 것(rmfail — 대개 그 위치의 실행 파일을 가리키는 sudoers)이 남았으면 잊지 않는다 —
    //   다시 누른 제거가 설정을 겨누면 그 sudoers 를 '손댐(changed)' 으로 보고 둔다(지우는 판정이 실행 파일 경로를 본다)
    //   통합 반증 3차: 지우는 것은 그 디렉터리의 줄 하나(확인 · 의심 모두 — places.forgetPlace) · 이 갈래만 지운다(준비 줄 갈래는 제거 작업에서 지우지 않는다)
    if (gone === true && !Object.values(kept).includes('rmfail')) forgetPlace(rec, job.dir ?? '');
    const roles = (v) => Object.fromEntries(UNINSTALL_ROLES.filter((k) => v && v[k] === true).map((k) => [k, true]));
    rec.lastUninstall = { at: now, by: job.by || '', ok: ['ok', 'partial', 'check'].includes(code), code, fail: u.fail || null, step: Number.isInteger(u.step) ? u.step : 0, rc: Number.isInteger(u.rc) ? u.rc : null,
      acct: u.acct || '', key: u.key || '', src: u.src || null, cred: u.cred || null, priv: u.priv || null, dir: job.dir ?? '', ready: rsState,
      removed: roles(u.removed), absent: roles(u.absent), kept, rmdir: u.rmdir === true,
      keepdir: UNINSTALL_KEEPDIR.includes(u.keepdir) ? u.keepdir : null };
  }
  else if (job.mode !== 'prep' && job.mode !== 'unprep') rec.lastError = r.ok && (r.kind === 'done' || r.kind === 'not-ready') ? null : { at: now, kind: KINDS.includes(r.kind) ? r.kind : 'unreachable', error: cleanLine(r.error || '', 240) };
  if (readyLines.length && rdir === null && !instLike && !unLike && job.mode !== 'prep' && job.mode !== 'unprep') rec.lastError = { at: now, kind: 'bad-output', error: '결과가 말한 설치 위치가 작업의 후보가 아닙니다 — 반영하지 않았습니다.' };
  let wrote = null;
  // 실행을 시도했으면 출력이 비어도 회차를 남긴다(반증 F4 — sudo 자체가 실패하면 표준 출력이 빈다)
  if (job.mode === 'run' && (r.ran === true || (Array.isArray(r.out) && r.out.length))) {
    let prev = null; try { prev = await db.latestAudit(tid); } catch { prev = null; }
    if (prev && prev.id === job.runId) prev = null; // 같은 결과가 두 번 반영되는 경우(ack 를 잃음) — 자기 자신을 '지난 회차' 로 쓰지 않는다
    const prevKeys = prev && prev.outcome === 'done' && Array.isArray(prev.summary?.ek) ? new Set(prev.summary.ek) : null;
    const out = Array.isArray(r.out) ? r.out : [];
    const a = analyzeRun({ ...r, out }, { prevKeys });
    if (a.begun) rec.lastExecAt = job.startedAt || now; // root 프로그램이 실제로 돌았을 때만 실행 간격을 센다
    let report = null; if (out.length) { try { report = await gzipAsync(Buffer.from(out.join('\n'), 'utf8')); } catch { report = null; } }
    const row = { id: job.runId, target: tid, at: job.startedAt || job.requestedAt || now, ended: now, node, by: job.by || '', outcome: a.outcome, rc: a.rc, ver: programSha()?.slice(0, 12) || '', summary: { ...a.summary, prevId: prev?.id || null, ms: Number.isFinite(r.ms) ? r.ms : null, ep: job.ep || null }, ready: readyLines.slice(0, 200), report };
    if (spaceLow()) rec.lastError = { at: now, kind: 'db', error: 'DB 폴더 여유 공간이 부족해 결과를 기록하지 않았습니다.' };
    else {
      const ok = await db.writeAudit(row, now);
      if (ok) { latest.set(tid, { id: row.id, target: tid, at: row.at, ended: row.ended, node, by: row.by, outcome: row.outcome, rc: row.rc, ver: row.ver, summary: row.summary }); wrote = row.id; }
      else rec.lastError = { at: now, kind: 'db', error: '결과를 DB 에 쓰지 못했습니다(기록 없이 끝남).' };
    }
  }
  // 기다리는 동안 접속처가 바뀌었거나 대상이 지워졌으면 준비 상태를 되살리지 않는다(회차는 접속처 지문 ep 로 화면이 거른다)
  if (liveJob(job.runId)) st.ready[tid] = rec;
  st.jobs = st.jobs.filter((x) => x.runId !== job.runId);
  delete st.lost[job.runId];
  persist();
  return { wrote };
}

/* ── 접수 ───────────────────────────────────────────────────────────────── */
let localRunner = null;
let localInstaller = null;
let localPrepper = null;
let localUninstaller = null;
let localUnprepper = null;
let keysRef = null;
/** 작업 종류 → 중앙 실행기(점검 · 확인 = 동시 1 · 설치 · 준비 = 동시 NODE_INSTALL_CONCURRENCY 따로). */
const runnerOf = (mode) => (mode === 'install' ? localInstaller : mode === 'prep' ? localPrepper : mode === 'uninstall' ? localUninstaller : mode === 'unprep' ? localUnprepper : localRunner);
/** 중앙 실행기 — 처음 쓸 때 만든다(엣지 노드에는 만들지 않는다 · 키는 service.js 의 focusKeys). */
function local() {
  if (!localRunner) {
    localRunner = createAuditRunner({
      keys: keysRef,
      onPhase: (job, phase) => { const j = load().jobs.find((x) => x.runId === job.runId); if (j) { j.phase = phase; j.state = 'running'; j.startedAt = j.startedAt || job.startedAt || Date.now(); } },
      onResult: (job, result) => {
        const j = liveJob(job.runId);
        if (!j) return; // 지운 작업(접속처 변경 · 대상 삭제)의 결과 — 반영하지 않는다
        ingestResult({ ...j, startedAt: j.startedAt || job.startedAt }, result, { node: '' }).catch((e) => console.warn('[focusmon-audit] 결과 반영 실패:', String(e?.message || e).slice(0, 160)));
      },
    });
  }
  return localRunner;
}
/** 중앙 설치기 — 점검 실행 줄(동시 1)과 따로(동시 NODE_INSTALL_CONCURRENCY · 서버당 시한). */
function localInstall() {
  if (!localInstaller) {
    localInstaller = createAuditRunner({
      keys: keysRef, concurrency: NODE_INSTALL_CONCURRENCY, exec: installExec(), kind: 'install',
      onPhase: (job, phase) => { const j = load().jobs.find((x) => x.runId === job.runId); if (j) { j.phase = phase; j.state = 'running'; j.startedAt = j.startedAt || job.startedAt || Date.now(); } },
      onResult: (job, result) => {
        const j = liveJob(job.runId);
        if (!j) return;
        ingestResult({ ...j, startedAt: j.startedAt || job.startedAt }, result, { node: '' }).catch((e) => console.warn('[focusmon-audit] 설치 결과 반영 실패:', String(e?.message || e).slice(0, 160)));
      },
    });
  }
  return localInstaller;
}
/** 중앙 접속 준비기(v3.18.0) — 설치기와 같은 모양 · 줄은 따로. */
function localPrep() {
  if (!localPrepper) {
    localPrepper = createAuditRunner({
      keys: keysRef, concurrency: NODE_INSTALL_CONCURRENCY, exec: prepExec(), kind: 'prep',
      onPhase: (job, phase) => { const j = load().jobs.find((x) => x.runId === job.runId); if (j) { j.phase = phase; j.state = 'running'; j.startedAt = j.startedAt || job.startedAt || Date.now(); } },
      onResult: (job, result) => {
        const j = liveJob(job.runId);
        if (!j) return;
        ingestResult({ ...j, startedAt: j.startedAt || job.startedAt }, result, { node: '' }).catch((e) => console.warn('[focusmon-audit] 접속 준비 결과 반영 실패:', String(e?.message || e).slice(0, 160)));
      },
    });
  }
  return localPrepper;
}
/** 중앙 제거기(v3.83.0 ⑨) — 설치기와 같은 모양 · 줄은 따로. */
function localUninstall() {
  if (!localUninstaller) {
    localUninstaller = createAuditRunner({
      keys: keysRef, concurrency: NODE_INSTALL_CONCURRENCY, exec: uninstallExec(), kind: 'uninstall',
      onPhase: (job, phase) => { const j = load().jobs.find((x) => x.runId === job.runId); if (j) { j.phase = phase; j.state = 'running'; j.startedAt = j.startedAt || job.startedAt || Date.now(); } },
      onResult: (job, result) => {
        const j = liveJob(job.runId);
        if (!j) return;
        ingestResult({ ...j, startedAt: j.startedAt || job.startedAt }, result, { node: '' }).catch((e) => console.warn('[focusmon-audit] 제거 결과 반영 실패:', String(e?.message || e).slice(0, 160)));
      },
    });
  }
  return localUninstaller;
}
/** 중앙 되돌리기기(v3.83.0 ⑨) — 준비기와 같은 모양 · 줄은 따로. */
function localUnprep() {
  if (!localUnprepper) {
    localUnprepper = createAuditRunner({
      keys: keysRef, concurrency: NODE_INSTALL_CONCURRENCY, exec: unprepExec(), kind: 'unprep',
      onPhase: (job, phase) => { const j = load().jobs.find((x) => x.runId === job.runId); if (j) { j.phase = phase; j.state = 'running'; j.startedAt = j.startedAt || job.startedAt || Date.now(); } },
      onResult: (job, result) => {
        const j = liveJob(job.runId);
        if (!j) return;
        ingestResult({ ...j, startedAt: j.startedAt || job.startedAt }, result, { node: '' }).catch((e) => console.warn('[focusmon-audit] 되돌리기 결과 반영 실패:', String(e?.message || e).slice(0, 160)));
      },
    });
  }
  return localUnprepper;
}
/** 시작 — 키 저장소를 넘기고 상태 파일을 읽는다(앞 프로세스의 중앙 작업 정리는 load 가 처음 읽을 때 한다). */
export function startAuditService({ keys, spaceLow: probe } = {}) {
  keysRef = keys || keysRef;
  if (probe) setSpaceProbe(probe); // 기록기(recorder)의 여유 공간 판정을 같이 쓴다(반증 F9-b — 지표 기록이 멈출 때 점검 결과도 쓰지 않는다)
  load();
}

/**
 * 점검 · 준비 확인 요청.
 * @param {{id:string, host:string, port:number, username:string, agent?:string, demo?:boolean}} t
 * @returns {{ok:true, runId:string, via:'central'|'edge'} | {ok:false, code:string, reason:string, waitSec?:number}}
 */
export function requestAudit(t, { mode = 'run', by = '', now = Date.now(), keys = null } = {}) {
  // 기동 직후(폴러 순차 기동 — 최대 1분)에는 startAuditService 가 아직 돌지 않았을 수 있다 — 라우트가 키 저장소를 함께 준다
  if (!keysRef && keys) keysRef = keys;
  const st = load();
  const m = mode === 'check' ? 'check' : 'run';
  sweep(now);
  if (st.jobs.some((x) => x.tid === t.id)) return { ok: false, code: 'busy', reason: '이 서버는 이미 점검 · 확인 작업이 진행 중이거나 차례를 기다리고 있습니다.' };
  if (benchState(t.id, t)?.busy) return { ok: false, code: 'bench-busy', reason: '이 서버는 디스크 속도 측정 작업이 진행 중입니다 — 끝난 뒤 다시 누르세요.' };
  if (st.jobs.length >= MAX_JOBS) return { ok: false, code: 'queue-full', reason: '대기 중인 작업이 너무 많습니다 — 잠시 뒤 다시 누르세요.' };
  const rec = st.ready[t.id] || {};
  if (m === 'run' && rec.lastExecAt && now - rec.lastExecAt < RUN_GAP_MS) {
    const waitSec = Math.ceil((RUN_GAP_MS - (now - rec.lastExecAt)) / 1000);
    return { ok: false, code: 'too-soon', waitSec, reason: `같은 서버는 ${RUN_GAP_MS / 60_000}분에 한 번만 점검합니다(${Math.ceil(waitSec / 60)}분 뒤).` };
  }
  if (m === 'check' && rec.at && now - rec.at < CHECK_GAP_MS) {
    const waitSec = Math.ceil((CHECK_GAP_MS - (now - rec.at)) / 1000);
    return { ok: false, code: 'too-soon', waitSec, reason: `준비 확인은 ${CHECK_GAP_MS / 1000}초에 한 번입니다(${waitSec}초 뒤).` };
  }
  const job = { runId: newRunId(), tid: t.id, mode: m, node: t.demo ? '' : String(t.agent || ''), by: String(by || '').slice(0, 64), requestedAt: now, state: 'queued', phase: null, deliveredAt: null, deliveries: 0, startedAt: null, seenAt: null, ep: endpointKey(t),
    cands: dirCandidates(rec) };
  st.jobs.push(job);
  persist();
  if (!job.node) {
    if (!keysRef) { st.jobs = st.jobs.filter((x) => x.runId !== job.runId); persist(); return { ok: false, code: 'not-started', reason: '디스크 점검 실행기가 아직 준비되지 않았습니다 — 잠시 뒤 다시 누르세요.' }; }
    const s = local().submit({ runId: job.runId, mode: m, target: { id: t.id, host: t.host, port: t.port, username: t.username, demo: !!t.demo }, expect: expectFor(job) });
    if (!s.ok) { st.jobs = st.jobs.filter((x) => x.runId !== job.runId); persist(); return { ok: false, code: s.code, reason: s.code === 'busy' ? '이 서버의 점검이 이미 실행기 줄에 있습니다.' : '실행기 줄이 가득 찼습니다.' }; }
  }
  return { ok: true, runId: job.runId, via: job.node ? 'edge' : 'central' };
}

/** 준비 확인 후보 — 기억한 설치 위치 → 지금 설정 → 기본 경로(검사를 지난 것 · 겹침 없이). 설정을 못 읽으면 그 칸은 뺀다. */
export function dirCandidates(rec) {
  const out = [];
  const add = (d) => { if (typeof d === 'string' && !dirIssue(d) && !out.includes(d)) out.push(d); };
  const here = rec && typeof rec.dir === 'string' && !dirIssue(rec.dir) ? rec.dir : null;
  add(here ?? placesOf(rec).find((x) => x.how === 'seen')?.dir);   // 지금 위치를 모르면 가장 최근에 확인된 곳(places)
  // 통합 반증 3차 new 3: 의심 곳(실패 · 결과 없는 설치)은 넣지 않는다 — 후보 3칸(옛 엣지 상한)에서 기본 경로가 밀려났다. 의심 곳은 제거 · 다시 설치의 옛 위치 정리가 본다.
  const sd = installDir(); if (sd !== null) add(sd);
  add('');
  return out.slice(0, 3);
}
/** 작업에 실을 기대 판본 — 프로그램 · 후보 디렉터리별 실행 파일(중앙이 아는 값 — 엣지 판이 달라도 중앙 기준). */
export function expectFor(job) {
  const inst = job.mode === 'install' || job.mode === 'uninstall' || (job.mode === 'prep' && job.audit === true);
  const dirs = inst ? [job.dir ?? ''] : (job.cands || ['']);
  const wrappers = {}; for (const d of dirs) { const w = wrapperSha(d); if (w) wrappers[d] = w; }
  return { program: programSha(), wrapper: wrapperSha(''), wrappers, cands: dirs,
    ...(inst ? { dir: job.dir ?? '', oldDirs: job.oldDirs || [] } : {}),
    ...(job.mode === 'install' || job.mode === 'prep' || job.mode === 'uninstall' || job.mode === 'unprep' ? { pick: job.pick || null, corpVcs: job.corpVcs || [] } : {}),
    ...(job.mode === 'unprep' ? { removeAccount: job.removeAccount === true } : {}),
    ...(job.mode === 'prep' ? { from: job.from === true, age: job.age === 'default' ? 'default' : 'never', audit: job.audit === true } : {}) };
}

/* ── 자동 설치(v3.17.0) ─────────────────────────────────────────────────── */
const edgeCred = new Map(); // agent(소문자) → { at, rows: Map(tid → credView) }
const knownSentAt = new Map(); // agent(소문자) → 맡은 서버 목록을 마지막으로 실은 때
export const KNOWN_EVERY_MS = 60_000;
/** 맡은 서버 목록 상한(엣지 워커가 받는 상한과 같다 — focusMonWorker.js KNOWN_MAX). 넘는 대상은 계정 보고가 없어 root 작업을 받지 않는다. */
export const KNOWN_MAX = 500;
/**
 * 그 서버의 설치 계정 상태(화면 · 접수 공용 — 비밀 없음). 중앙 직접 서버는 이 노드에서 해석, 엣지 서버는 그 엣지가 알려 온 값(시한 안 · 없으면 'edge-unknown').
 * @param {object} t  대상  @param {{corpVcs?:string[], pick?:string|null, now?:number}} o
 */
export function credOfTarget(t, { corpVcs = [], pick = null, now = Date.now(), feature = INSTALL_FEATURE, snap = null } = {}) {
  if (t.demo) return demoCred(t, feature);
  if (!t.agent) return credView(installCredFor(t, { corpVcs, pick, feature, ...(snap || {}) }));   // 51회차 #4: 여러 대상이면 호출부가 사본(credSnapshot)을 한 번
  const e = edgeCred.get(String(t.agent).toLowerCase());
  if (!e || now - e.at > EDGE_CRED_TTL_MS) return { state: 'edge-unknown', src: null, acct: '', key: '' };
  // v3.18.0: 접속 준비 계정은 따로 알려 온다(credPrep) — 옛 엣지(3.17.x)는 보내지 않는다 → 'edge-unknown'
  const rows = feature === PREP_FEATURE ? e.prepRows : e.rows;
  return (rows && rows.get(t.id)) || { state: 'edge-unknown', src: null, acct: '', key: '' };
}
/** 데모 대상 — 장비에 닿지 않는 고정 값(일부는 '설치' 기능이 꺼진 모양). */
function demoCred(t, feature = INSTALL_FEATURE) {
  const n = Number(String(t.id).replace(/\D/g, '').slice(-2)) || 0;
  if (feature === PREP_FEATURE) return n % 7 === 4 ? { state: 'noentry', src: null, acct: '', key: '' } : { state: 'ok', src: n % 2 ? 'server' : 'corp', acct: 'dvcadmin', key: 'demo-common' };
  if (n % 5 === 3) return { state: 'feature', src: 'corp', acct: 'dvcadmin', key: 'demo-common' };
  return { state: 'ok', src: n % 2 ? 'server' : 'corp', acct: 'dvcadmin', key: 'demo-common' };
}
/**
 * 설치 요청(서버 하나). 한 서버에 작업 하나 · 설치 계정이 'ok' 인 서버만(고르면 되는 'ambig' 는 고른 계정이 후보일 때) · 설정을 못 읽으면 거절.
 * @returns {{ok:true, runId, via} | {ok:false, code, reason}}
 */
/** 같은 서버 주소인가(대소문자 무시 — 글자 비교만). v3.54.0: 접수 · 화면은 `sameMachine.machineIndex` 를 넘겨 다른 IP 로 등록한 같은 서버도 본다(sameMachinePeers). */
export const sameHost = (a, b) => String(a?.host || '').trim().toLowerCase() === String(b?.host || '').trim().toLowerCase() && String(a?.host || '').trim() !== '';
/** 같은 서버로 본 다른 항목을 문구로(이름 · 근거 — 최대 3개). 근거 이름은 sameMachine.BASIS. */
const BASIS_TEXT = Object.freeze({ addr: '같은 주소', vm: '인벤토리의 같은 VM', hostname: '같은 호스트 이름', name: '이름이 그 서버의 호스트 이름과 같음' });
export const sharedWith = (same) => same.slice(0, 3).map((p) => ({ id: p.id, name: String(p.name || '').slice(0, 64), basis: BASIS.includes(p.basis) ? p.basis : 'addr' }));
/** 라우트용(같은 판정 — sameMachinePeers 를 다시 내보낸다). */
export const sameMachinePeersOf = (t, peers, machine) => sameMachinePeers(t, peers, machine);
/**
 * 같은 서버 작업이 진행 중인가 — **강한 근거(주소 · 인벤토리 VM)** 만 본다(반증 F2 same-machine: 이름 근거까지 쓰면 템플릿 이름이 같은 다른 서버들의 일괄 설치가 1대씩만 시작했다).
 * 이름 근거는 sudoers 를 덮는 쪽(host-shared)에만 쓴다.
 */
function hostBusy(st, same) {
  const strong = same.filter((p) => STRONG_BASIS.includes(p.basis));
  const ids = new Set(strong.map((p) => p.id));
  const on = st.jobs.filter((x) => (x.mode === 'install' || x.mode === 'prep' || x.mode === 'uninstall' || x.mode === 'unprep') && ids.has(x.tid));
  if (!on.length) return null;
  const busyWith = strong.filter((p) => on.some((x) => x.tid === p.id));
  return { ok: false, code: 'host-busy', sharedWith: sharedWith(busyWith), reason: `같은 서버로 보이는 다른 항목(${sharedText(busyWith)})을 설치 · 준비 · 제거하는 중입니다 — 그 작업이 끝난 뒤 다시 누르세요.` };
}
const sharedText = (same) => same.slice(0, 3).map((p) => `${String(p.name || p.id).slice(0, 64)}(${BASIS_TEXT[p.basis] || BASIS_TEXT.addr})`).join(' · ');
/**
 * @param {object} t  등록부 대상
 * @param {{peers?: object[]}} o  peers = 등록부의 다른 대상 전부(범위와 무관 — 같은 주소를 찾는다)
 *   v3.17.0 반증 S3: sudoers 파일은 서버마다 하나(계정 한 줄)라 같은 주소에 다른 수집 계정이 등록돼 있으면 설치가 서로의 sudo 규칙을 덮는다 —
 *   그런 서버는 자동 설치하지 않는다('host-shared'). 같은 주소의 설치가 진행 중이면 차례를 겹치지 않는다('host-busy').
 */
export function requestInstall(t, { by = '', pick = null, corpVcs = [], now = Date.now(), keys = null, peers = [], machine = null } = {}) {
  if (!keysRef && keys) keysRef = keys;
  const st = load();
  sweep(now);
  const dir = installDir();
  if (dir === null) return { ok: false, code: 'settings-unreadable', reason: `${installSettingsHead()} — 설치하지 않습니다. ${installSettingsNote()}.` };   // 조치는 오류 종류로(랙 17회차 F1) · 앞머리도(통합 반증 2차 new 7)
  if (st.jobs.some((x) => x.tid === t.id)) return { ok: false, code: 'busy', reason: '이 서버는 이미 점검 · 확인 · 설치 작업이 진행 중이거나 차례를 기다리고 있습니다.' };
  if (benchState(t.id, t)?.busy) return { ok: false, code: 'bench-busy', reason: '이 서버는 디스크 속도 측정 작업이 진행 중입니다 — 끝난 뒤 다시 누르세요.' };
  // v3.54.0 ⑤: 같은 서버 = 같은 주소 + (machine 이 있으면) 같은 노드의 인벤토리 같은 VM · 같은 호스트 이름 — 넓게 잡는 쪽이 안전하다(자동 설치를 하지 않을 뿐)
  const same = sameMachinePeers(t, peers, machine);
  const other = same.filter((p) => String(p.username || '') !== String(t.username || ''));
  if (other.length) return { ok: false, code: 'host-shared', sharedWith: sharedWith(other), reason: `같은 서버로 보이는 항목이 다른 수집 계정으로 등록돼 있습니다(${sharedText(other)}) — sudoers 파일 하나에 계정 하나만 적으므로 자동 설치가 다른 계정의 sudo 규칙을 지웁니다. 손으로 설치하세요.` };
  const busy = hostBusy(st, same);
  if (busy) return busy;
  if (st.jobs.length >= MAX_JOBS) return { ok: false, code: 'queue-full', reason: '대기 중인 작업이 너무 많습니다 — 잠시 뒤 다시 누르세요.' };
  const c = credOfTarget(t, { corpVcs, pick, now });
  const pickOk = c.state === 'ambig' && pick && Array.isArray(c.choices) && c.choices.some((x) => x.id === pick);
  if (c.state !== 'ok' && !pickOk) return { ok: false, code: `cred-${c.state}`, reason: '이 서버는 자동 설치에 쓸 계정이 정해지지 않았습니다.' };
  const rec = st.ready[t.id] || {};
  // 다시 설치의 옛 위치 정리 — 준비 상태의 위치 → 확인된 곳 → 의심 곳, 그 가운데 표지 없는 곳이 없을 때만 남김 표지 곳(places.cleanDirsOf — 접속 준비 + 디스크 점검 · 행 응답과 같은 함수 ·
  //   포탈 판본과 같은 것만 지우고 표지 있는 빈 폴더만 rmdir). 화면을 여는 옛 위치(행 oldDirs)는 oldDirsOf — 표지 곳을 뺀다(통합 반증 6차 new6-2 · 7차 new7-1 · 고리 없음).
  const oldDirs = cleanDirsOf(rec, dir);
  const job = { runId: newRunId(), tid: t.id, mode: 'install', node: t.demo ? '' : String(t.agent || ''), by: String(by || '').slice(0, 64), requestedAt: now, state: 'queued', phase: null, deliveredAt: null, deliveries: 0, startedAt: null, seenAt: null, ep: endpointKey(t),
    dir, oldDirs, pick: pickOk ? pick : null, corpVcs: t.agent ? [] : corpVcs.slice(0, 20) };
  st.jobs.push(job);
  persist();
  if (!job.node) {
    if (!keysRef) { st.jobs = st.jobs.filter((x) => x.runId !== job.runId); persist(); return { ok: false, code: 'not-started', reason: '설치기가 아직 준비되지 않았습니다 — 잠시 뒤 다시 누르세요.' }; }
    const s = localInstall().submit({ runId: job.runId, mode: 'install', target: { id: t.id, name: t.name, host: t.host, port: t.port, username: t.username, demo: !!t.demo }, expect: expectFor(job) });
    if (!s.ok) { st.jobs = st.jobs.filter((x) => x.runId !== job.runId); persist(); return { ok: false, code: s.code, reason: s.code === 'busy' ? '이 서버의 설치가 이미 줄에 있습니다.' : '설치 줄이 가득 찼습니다.' }; }
  }
  return { ok: true, runId: job.runId, via: job.node ? 'edge' : 'central' };
}

/**
 * v3.83.0 묶음 C ⑨ 디스크 점검 **제거** 요청(서버 하나 — 사용자 "모두 넣어서 구현해줘" · 11-20 남은 일 '제거 단추').
 *  · 디렉터리는 `uninstallTargetOf`(places.js — 행 응답 · 화면 확인 창과 같은 함수) — 가장 최근에 확인된 곳(지금 준비 상태의 위치와 같으면 'here', 다르면 'last')
 *    → 가장 최근의 의심 곳('stop') → 준비 상태의 위치(rec.dir) → 설정의 설치 디렉터리('settings'). 모두 없으면(위치를 모르고 설정을 못 읽음) 거절
 *    (묶음 C 반증 3차 uninstall3-1 · 3-2 · 3-3 · 통합 반증 3차 위치 목록).
 *  · 같은 서버로 보이는 항목이 다른 수집 계정으로 등록돼 있으면 거절(sudoers 파일 하나 — 지우면 그쪽 점검도 멈춘다 · 설치와 같은 판정).
 *  · 계정은 설치와 같다(‘설치’ 를 직접 켠 키 — credOfTarget) · 한 서버에 작업 하나 · 같은 서버의 설치 · 준비 · 제거와 겹치지 않는다.
 * @returns {{ok:true, runId, via, dir, basis} | {ok:false, code, reason}}
 */
export function requestUninstall(t, { by = '', pick = null, corpVcs = [], now = Date.now(), keys = null, peers = [], machine = null, expectDir = undefined } = {}) {
  if (!keysRef && keys) keysRef = keys;
  const st = load();
  sweep(now);
  if (st.jobs.some((x) => x.tid === t.id)) return { ok: false, code: 'busy', reason: '이 서버는 이미 점검 · 확인 · 설치 · 제거 작업이 진행 중이거나 차례를 기다리고 있습니다.' };
  if (benchState(t.id, t)?.busy) return { ok: false, code: 'bench-busy', reason: '이 서버는 디스크 속도 측정 작업이 진행 중입니다 — 끝난 뒤 다시 누르세요.' };
  const rec = st.ready[t.id] || {};
  // 반증 3차 uninstall3-1 · 3-3 · 통합 반증 3차: 확인된 곳 → 의심 곳 → 준비 상태의 위치 → 설정(판정 코어 하나 — places.uninstallTargetOf)
  const tg = uninstallTargetOf(rec, installDir());
  const dir = tg.dir;
  if (dir === null) return { ok: false, code: 'settings-unreadable', reason: `${installSettingsHead()} · 이 서버의 설치 위치도 모릅니다 — 제거하지 않습니다. ${installSettingsNote()}.` };   // 조치는 오류 종류로(main 랙 17회차 F1 과 같은 틀 · 규칙 밖 값은 따로 — 통합 반증 integ-3)
  // 묶음 C 통합 정리: 화면이 확인 창에 보인 '지울 곳' 과 지금 겨눌 곳이 다르면(그 사이 준비 확인 · 설치 결과가 위치를 바꿈) 시작하지 않는다 — 화면이 기대를 보내지 않으면(옛 화면) 묻지 않는다
  if (typeof expectDir === 'string' && expectDir !== dir) return { ok: false, code: 'moved', dir, basis: tg.basis, reason: `확인 창에서 본 지울 곳(${expectDir.slice(0, 200) || '기본 경로'})과 지금 겨눌 곳(${dir || '기본 경로'})이 다릅니다 — 그 사이 위치가 바뀌었습니다. 표를 다시 읽고 확인한 뒤 누르세요.` };
  const same = sameMachinePeers(t, peers, machine);
  const other = same.filter((p) => String(p.username || '') !== String(t.username || ''));
  if (other.length) return { ok: false, code: 'host-shared', sharedWith: sharedWith(other), reason: `같은 서버로 보이는 항목이 다른 수집 계정으로 등록돼 있습니다(${sharedText(other)}) — sudoers 파일이 하나라 지우면 그쪽 점검도 멈춥니다. 손으로 지우세요.` };
  const busy = hostBusy(st, same);
  if (busy) return busy;
  if (st.jobs.length >= MAX_JOBS) return { ok: false, code: 'queue-full', reason: '대기 중인 작업이 너무 많습니다 — 잠시 뒤 다시 누르세요.' };
  const c = credOfTarget(t, { corpVcs, pick, now });
  const pickOk = c.state === 'ambig' && pick && Array.isArray(c.choices) && c.choices.some((x) => x.id === pick);
  if (c.state !== 'ok' && !pickOk) return { ok: false, code: `cred-${c.state}`, reason: '이 서버는 제거에 쓸 계정(설치 계정)이 정해지지 않았습니다.' };
  const job = { runId: newRunId(), tid: t.id, mode: 'uninstall', node: t.demo ? '' : String(t.agent || ''), by: String(by || '').slice(0, 64), requestedAt: now, state: 'queued', phase: null, deliveredAt: null, deliveries: 0, startedAt: null, seenAt: null, ep: endpointKey(t),
    dir, oldDirs: [], pick: pickOk ? pick : null, corpVcs: t.agent ? [] : corpVcs.slice(0, 20) };
  st.jobs.push(job);
  persist();
  if (!job.node) {
    if (!keysRef) { st.jobs = st.jobs.filter((x) => x.runId !== job.runId); persist(); return { ok: false, code: 'not-started', reason: '제거기가 아직 준비되지 않았습니다 — 잠시 뒤 다시 누르세요.' }; }
    const s = localUninstall().submit({ runId: job.runId, mode: 'uninstall', target: { id: t.id, name: t.name, host: t.host, port: t.port, username: t.username, demo: !!t.demo }, expect: expectFor(job) });
    if (!s.ok) { st.jobs = st.jobs.filter((x) => x.runId !== job.runId); persist(); return { ok: false, code: s.code, reason: s.code === 'busy' ? '이 서버의 제거가 이미 줄에 있습니다.' : '제거 줄이 가득 찼습니다.' }; }
  }
  return { ok: true, runId: job.runId, via: job.node ? 'edge' : 'central', dir, basis: tg.basis };
}

/**
 * v3.83.0 묶음 C ⑨ 접속 준비 **되돌리기** 요청(서버 하나 — 키 거두기 · 고르면 포탈이 만든 계정 지우기).
 *  · 계정은 접속 준비와 같다(‘접속 준비’ 를 직접 켠 키) · root · 준비 계정 자신에는 하지 않는다 · 한 서버에 작업 하나 · 같은 서버의 설치 · 준비 · 제거와 겹치지 않는다.
 *  · 계정 지우기는 노드가 서버에서 다시 판단한다(포탈 표지 · 남은 키 · 프로세스 · 디스크 점검 sudoers · 홈) — 여기서는 고른 사실만 싣는다.
 */
export function requestUnprep(t, { by = '', pick = null, corpVcs = [], now = Date.now(), keys = null, peers = [], machine = null, removeAccount = false } = {}) {
  if (!keysRef && keys) keysRef = keys;
  const st = load();
  sweep(now);
  if (String(t.username || '') === 'root') return { ok: false, code: 'acct-root', reason: '수집 계정이 root 입니다 — 되돌리지 않습니다.' };
  if (st.jobs.some((x) => x.tid === t.id)) return { ok: false, code: 'busy', reason: '이 서버는 이미 점검 · 확인 · 설치 · 준비 · 제거 작업이 진행 중이거나 차례를 기다리고 있습니다.' };
  if (benchState(t.id, t)?.busy) return { ok: false, code: 'bench-busy', reason: '이 서버는 디스크 속도 측정 작업이 진행 중입니다 — 끝난 뒤 다시 누르세요.' };
  const same = sameMachinePeers(t, peers, machine);
  // 같은 서버 · 같은 수집 계정의 다른 항목이 있으면 그 항목도 이 키를 쓴다 — 계정 지우기는 거절(키만 거두는 것은 그 항목들에도 같은 결과라 막지 않는다)
  if (removeAccount && same.some((p) => String(p.username || '') === String(t.username || ''))) return { ok: false, code: 'host-shared', sharedWith: sharedWith(same), reason: `같은 서버로 보이는 다른 항목(${sharedText(same)})이 같은 수집 계정을 씁니다 — 계정은 지우지 않습니다(키만 거두려면 '계정도 지우기' 를 끄세요).` };
  const busy = hostBusy(st, same);
  if (busy) return busy;
  if (st.jobs.length >= MAX_JOBS) return { ok: false, code: 'queue-full', reason: '대기 중인 작업이 너무 많습니다 — 잠시 뒤 다시 누르세요.' };
  const c = credOfTarget(t, { corpVcs, pick, now, feature: PREP_FEATURE });
  const pickOk = c.state === 'ambig' && pick && Array.isArray(c.choices) && c.choices.some((x) => x.id === pick);
  if (c.state !== 'ok' && !pickOk) return { ok: false, code: `cred-${c.state}`, reason: '이 서버는 되돌리기에 쓸 계정(접속 준비 계정)이 정해지지 않았습니다.' };
  if (c.state === 'ok' && c.acct && c.acct === String(t.username || '')) return { ok: false, code: 'acct-prep', reason: '수집 계정이 준비 계정 자신입니다 — 되돌리지 않습니다.' };
  const job = { runId: newRunId(), tid: t.id, mode: 'unprep', node: t.demo ? '' : String(t.agent || ''), by: String(by || '').slice(0, 64), requestedAt: now, state: 'queued', phase: null, deliveredAt: null, deliveries: 0, startedAt: null, seenAt: null, ep: endpointKey(t),
    pick: pickOk ? pick : null, corpVcs: t.agent ? [] : corpVcs.slice(0, 20), removeAccount: removeAccount === true };
  st.jobs.push(job);
  persist();
  if (!job.node) {
    if (!keysRef) { st.jobs = st.jobs.filter((x) => x.runId !== job.runId); persist(); return { ok: false, code: 'not-started', reason: '되돌리기기가 아직 준비되지 않았습니다 — 잠시 뒤 다시 누르세요.' }; }
    const s = localUnprep().submit({ runId: job.runId, mode: 'unprep', target: { id: t.id, name: t.name, host: t.host, port: t.port, username: t.username, demo: !!t.demo }, expect: expectFor(job) });
    if (!s.ok) { st.jobs = st.jobs.filter((x) => x.runId !== job.runId); persist(); return { ok: false, code: s.code, reason: s.code === 'busy' ? '이 서버의 되돌리기가 이미 줄에 있습니다.' : '되돌리기 줄이 가득 찼습니다.' }; }
  }
  return { ok: true, runId: job.runId, via: job.node ? 'edge' : 'central', removeAccount: job.removeAccount };
}

/**
 * v3.18.0 접속 자동 준비 요청(서버 하나) — 수집 계정 · 공개키(+ 고르면 디스크 점검 설치). 한 서버에 작업 하나 · 같은 주소의 설치 · 준비와 겹치지 않는다.
 * @param {object} t  등록부 대상
 * @param {{by?, pick?, corpVcs?, now?, keys?, peers?, withAudit?:boolean, from?:boolean, age?:'never'|'default'}} o
 *   withAudit — 디스크 점검 함께(설정을 못 읽거나 같은 주소에 다른 수집 계정이 있으면 그 서버는 준비만 — 까닭 auditWhy)
 * @returns {{ok:true, runId, via, audit:boolean, auditWhy:string|null} | {ok:false, code, reason}}
 */
export function requestPrep(t, { by = '', pick = null, corpVcs = [], now = Date.now(), keys = null, peers = [], machine = null, withAudit = false, from = false, age = 'never' } = {}) {
  if (!keysRef && keys) keysRef = keys;
  const st = load();
  sweep(now);
  if (String(t.username || '') === 'root') return { ok: false, code: 'acct-root', reason: '수집 계정이 root 입니다 — 일반 계정으로 등록을 고치세요(root 에는 넣지 않습니다).' };
  if (st.jobs.some((x) => x.tid === t.id)) return { ok: false, code: 'busy', reason: '이 서버는 이미 점검 · 확인 · 설치 · 준비 작업이 진행 중이거나 차례를 기다리고 있습니다.' };
  if (benchState(t.id, t)?.busy) return { ok: false, code: 'bench-busy', reason: '이 서버는 디스크 속도 측정 작업이 진행 중입니다 — 끝난 뒤 다시 누르세요.' };
  const same = sameMachinePeers(t, peers, machine); // v3.54.0 ⑤
  const busy = hostBusy(st, same);
  if (busy) return busy;
  if (st.jobs.length >= MAX_JOBS) return { ok: false, code: 'queue-full', reason: '대기 중인 작업이 너무 많습니다 — 잠시 뒤 다시 누르세요.' };
  const c = credOfTarget(t, { corpVcs, pick, now, feature: PREP_FEATURE });
  const pickOk = c.state === 'ambig' && pick && Array.isArray(c.choices) && c.choices.some((x) => x.id === pick);
  if (c.state !== 'ok' && !pickOk) return { ok: false, code: `cred-${c.state}`, reason: '이 서버는 접속 준비에 쓸 계정이 정해지지 않았습니다.' };
  if (c.state === 'ok' && c.acct && c.acct === String(t.username || '')) return { ok: false, code: 'acct-prep', reason: '수집 계정이 준비에 쓸 계정(root · sudo) 자신입니다 — 집중 모니터링 키를 그 계정에 넣지 않습니다. 수집 계정을 일반 계정으로 등록하세요.' };
  // 디스크 점검 함께 — 서버마다 판단(준비는 그대로 한다)
  let audit = false; let auditWhy = null; let dir = null;
  if (withAudit) {
    dir = installDir();
    if (dir === null) auditWhy = 'settings-unreadable';
    else if (same.some((p) => String(p.username || '') !== String(t.username || ''))) auditWhy = 'host-shared';
    else audit = true;
  }
  const rec = st.ready[t.id] || {};
  const oldDirs = audit ? cleanDirsOf(rec, dir) : [];   // 통합 반증 3차 new 4 · 6차 new6-2: 설치와 같은 함수(예전엔 rec.dir 하나 — 의심 곳을 정리하지 않았다)
  const job = { runId: newRunId(), tid: t.id, mode: 'prep', node: t.demo ? '' : String(t.agent || ''), by: String(by || '').slice(0, 64), requestedAt: now, state: 'queued', phase: null, deliveredAt: null, deliveries: 0, startedAt: null, seenAt: null, ep: endpointKey(t),
    pick: pickOk ? pick : null, corpVcs: t.agent ? [] : corpVcs.slice(0, 20), from: from === true, age: age === 'default' ? 'default' : 'never', audit, auditWhy, ...(audit ? { dir, oldDirs } : {}) };
  st.jobs.push(job);
  persist();
  if (!job.node) {
    if (!keysRef) { st.jobs = st.jobs.filter((x) => x.runId !== job.runId); persist(); return { ok: false, code: 'not-started', reason: '준비기가 아직 준비되지 않았습니다 — 잠시 뒤 다시 누르세요.' }; }
    const s2 = localPrep().submit({ runId: job.runId, mode: 'prep', target: { id: t.id, name: t.name, host: t.host, port: t.port, username: t.username, demo: !!t.demo }, expect: expectFor(job) });
    if (!s2.ok) { st.jobs = st.jobs.filter((x) => x.runId !== job.runId); persist(); return { ok: false, code: s2.code, reason: s2.code === 'busy' ? '이 서버의 준비가 이미 줄에 있습니다.' : '준비 줄이 가득 찼습니다.' }; }
  }
  return { ok: true, runId: job.runId, via: job.node ? 'edge' : 'central', audit, auditWhy };
}

/**
 * 시한이 지난 작업 정리(받아 가지 않음 · 엣지가 더 보고하지 않음 · 결과 없음). 판정 코어 — 테스트가 시각을 넣어 고정한다.
 * 엣지 작업은 엣지가 진행 목록에 싣는 동안(seenAt) 지우지 않는다 — 노드 동시 1 이라 앞 작업만큼 기다린다.
 */
export function jobExpired(j, now) {
  if (j.state === 'ingesting') return now - j.requestedAt > JOB_MAX_MS; // 61회차 F1: 반영 중에도 전체 시한은 있다(DB 가 멈춰 끝나지 않는 반영이 그 서버를 영원히 막지 않게)
  if (now - j.requestedAt > JOB_MAX_MS) return true;
  if (!j.node) return now - j.requestedAt > LOST_AFTER_MS + 60 * 60_000; // 중앙 줄: 동시 1이라 앞 작업만큼 기다린다 — 넉넉히
  if (!j.deliveredAt) return now - j.requestedAt > DELIVER_TTL_MS;
  const seen = Math.max(j.deliveredAt || 0, j.seenAt || 0);
  if (now - seen > SEEN_TTL_MS) return true;
  if (j.state === 'running' && j.startedAt && now - j.startedAt > LOST_AFTER_MS) return true;
  return j.deliveries >= MAX_DELIVER && now - seen > REDELIVER_MS * 2;
}
/**
 * 옛 상태(places 없음)의 lost 보관함 작업 하나 → 그 작업의 lost 줄(통합 반증 5차 new-3 · new-4 — load 가 옮길 때만).
 *  마지막 기록(같은 시각)과 맞는 작업은 받아 간 것만(배달 안 됨은 아무것도 놓지 않았다). 6차 new6-5: 같은 서버의 더 앞선 작업(마지막 기록과 맞지 않음)은
 *  돌기 시작한 것(startedAt — 배달 안 된 작업은 없다)만 — 예전엔 마지막 하나만 옮겨 앞 작업이 놓았을 수 있는 곳을 잊었다.
 */
export function migrateLost(rec, l) {
  if (!rec || !l || typeof l.dir !== 'string' || typeof l.runId !== 'string' || !Number.isFinite(l.lostAt)) return;
  if (!(l.mode === 'install' || (l.mode === 'prep' && l.audit === true))) return;
  const last = l.mode === 'install' ? rec.lastInstall : rec.lastPrep;
  const isLast = !!last && last.code === 'lost' && last.at === l.lostAt;
  if (isLast ? last.why === 'undelivered' : !(Number(l.startedAt) > 0)) return;
  const lu = rec.lastUninstall;   // 그 뒤 같은 곳의 지움 확인이면 넣지 않는다(migratePlaces 와 같은 규칙)
  if (lu && lu.code === 'ok' && (Number(lu.at) || 0) > l.lostAt && lu.dir === l.dir) return;
  notePlace(rec, { dir: l.dir, how: 'lost', at: l.lostAt, runId: l.runId });
}
/**
 * v3.54.0 ⑥: 설치 · 준비 작업이 'lost' 가 되면 **그 카드의 마지막 결과 칸**(lastInstall · lastPrep)에 '결과를 받지 못함' 을 남긴다 — 예전에는
 *   디스크 점검 카드의 오류 칸(lastError)에만 적어 접속 준비 카드에는 아무것도 보이지 않았고(진행 중 표시만 사라짐), 준비가 아닌 점검 오류처럼 읽혔다.
 *   늦은 결과가 'lost' 기억 시한 안에 오면 ingestResult 가 이 칸을 덮는다. why: 'undelivered'(엣지가 받아 가지 않음) · 'no-result'(시한 안에 결과 없음) · 'restart'(포탈 재시작).
 */
function markLost(rec, j, now, why) {
  const base = { at: now, by: j.by || '', ok: false, code: 'lost', why: LOST_WHY.includes(why) ? why : 'no-result', node: String(j.node || '').slice(0, 128), fail: null, step: 0, rc: null, acct: '', key: '', src: null, cred: null, priv: null };
  // 반증 4차 unprep4-2: 결과를 받지 못한 작업은 키가 있는지 · 없는지 모른다 — 앞서 확인한 시각(keyAt · goneAt)을 그대로 잇는다
  if (j.mode === 'prep') rec.lastPrep = { ...base, created: false, exists: false, added: false, have: false, differs: false, partial: false, warn: [], from: false, fromAsked: !!j.from, age: j.age === 'default' ? 'default' : 'never', login: null, audit: j.audit ? 'unknown' : 'off', keyAt: prepKeyAt(rec.lastPrep, 'lost', null, j, now) };
  else if (j.mode === 'unprep') rec.lastUnprep = { ...base, asked: j.removeAccount === true, noacct: false, removed: 0, absent: false, keys: null, deleted: false, keep: null, goneAt: unprepGoneAt(rec.lastUnprep, null, j, now) };
  else if (j.mode === 'uninstall') rec.lastUninstall = { ...base, dir: j.dir ?? '', ready: null, removed: {}, absent: {}, kept: {}, rmdir: false, keepdir: null };
  else {
    rec.lastInstall = { ...base, ready: null, dir: j.dir ?? '', nopy: false, oldRm: 0, oldKeep: 0, touched: null };
  }
  // 통합 반증 3차: 결과를 못 받은 설치(접속 준비 + 디스크 점검 포함 — new 4)는 그 서버에서 돌았을 수 있다(배달 안 됨만 빼고) — 의심 곳 'lost' 로 적는다.
  //   그 작업의 runId 를 둬 늦게 온 결과가 이 줄을 실제 결과로 갈음한다(new 1). 확인된 곳은 그대로(places.notePlace — 센 근거를 남긴다).
  if ((j.mode === 'install' || (j.mode === 'prep' && j.audit === true)) && why !== 'undelivered' && typeof j.dir === 'string') notePlace(rec, { dir: j.dir, how: 'lost', at: now, runId: j.runId });
}
export function sweep(now = Date.now()) {
  const st = load(); let changed = false;
  st.jobs = st.jobs.filter((j) => {
    if (!jobExpired(j, now)) return true;
    const rec = st.ready[j.tid] || {};
    if (j.mode === 'install' || j.mode === 'prep' || j.mode === 'uninstall' || j.mode === 'unprep') markLost(rec, j, now, j.node && !j.deliveredAt ? 'undelivered' : 'no-result'); // v3.54.0 ⑥ · v3.83.0 제거
    else rec.lastError = { at: now, kind: 'lost', error: j.node && !j.deliveredAt ? `엣지 ${j.node} 가 ${DELIVER_TTL_MS / 60_000}분 안에 작업을 받아 가지 않았습니다.` : '시한 안에 결과를 받지 못했습니다(늦게 오면 그때 반영합니다).' };
    st.ready[j.tid] = rec; changed = true;
    // v3.18.0 반증 D5: 늦게 온 결과를 그 작업이 정한 값으로 해석하게 — 설치 디렉터리 · 후보 · 준비 선택(예전에는 빠져 설치 결과 · 위치를 버리고 선택 값을 다르게 적었다 — v3.17.0 설치에도 있던 빈틈)
    st.lost[j.runId] = { runId: j.runId, tid: j.tid, mode: j.mode, node: j.node || '-', by: j.by || '', requestedAt: j.requestedAt, startedAt: j.startedAt || null, ep: j.ep || null, lostAt: now,
      ...(Array.isArray(j.cands) ? { cands: j.cands } : {}), ...(typeof j.dir === 'string' ? { dir: j.dir, oldDirs: j.oldDirs || [] } : {}),
      ...(j.mode === 'prep' ? { audit: j.audit === true, auditWhy: j.auditWhy || null, from: j.from === true, age: j.age === 'default' ? 'default' : 'never' } : {}),
      ...(j.mode === 'unprep' ? { removeAccount: j.removeAccount === true } : {}) };
    return false;
  });
  const lostIds = Object.keys(st.lost);
  for (const k of lostIds) if (now - (st.lost[k].lostAt || 0) > LOST_KEEP_MS) { delete st.lost[k]; changed = true; }
  const keep = Object.keys(st.lost);
  if (keep.length > LOST_MAX) { for (const k of keep.sort((a, b) => st.lost[a].lostAt - st.lost[b].lostAt).slice(0, keep.length - LOST_MAX)) delete st.lost[k]; changed = true; }
  if (changed) persist();
}

/* ── 엣지 ───────────────────────────────────────────────────────────────── */
const ACTIVE_STATES = new Set(['queued', 'running']);
/**
 * 엣지 동기화 한 번의 디스크 점검 부분 — 진행 상태 · 결과를 받고, 내려보낼 작업을 고른다.
 * @param {string} agent  인증된 엣지 이름(소문자 비교)
 * @param {Map<string, object>} mine  그 엣지가 맡은 대상(id → 대상)
 * @param {object} a  본문 audit(정제 전)
 * 동기 함수다(동기화 처리 handleEdgeSync 가 동기) — 결과 반영(DB 쓰기)은 뒤에서 이어 돈다(실패는 그 서버의 lastError 로 남긴다).
 * 51회차 #2: 이 한 번의 상태 파일 쓰기는 끝에 한 번(정리 · 결과 반영 · 배달 표시를 묶는다 — inPersistBatch).
 * @returns {{jobs:object[], ack:string[]}}
 */
export function handleEdgeAudit(agent, mine, a, now = Date.now()) {
  return inPersistBatch(() => handleEdgeAuditOnce(agent, mine, a, now));
}
function handleEdgeAuditOnce(agent, mine, a, now) {
  const key = String(agent || '').toLowerCase();
  // 반증 L3(재현): 시한 정리를 이번 본문의 진행 목록보다 먼저 하면, 중앙이 오래 멈췄다 돌아온 첫 동기화에서 엣지가 바로 그 본문에 싣는 작업까지 'lost' 로 지웠다
  //   (v3.54.0 부터 카드에 '결과를 받지 못함' 으로 보이고 같은 서버를 곧바로 다시 접수할 수 있었다) — 정리 전에 이번 본문이 싣는 작업의 '본 때' 를 먼저 적는다.
  { const ac = a && typeof a === 'object' && Array.isArray(a.active) ? a.active.slice(0, ACTIVE_MAX) : [];
    const ids = new Set(ac.filter((x) => x && typeof x.runId === 'string' && x.runId.length <= 40).map((x) => x.runId));
    if (ids.size) for (const j of load().jobs) if (ids.has(j.runId) && String(j.node).toLowerCase() === key) j.seenAt = now; }
  sweep(now); // 시한 정리(바뀐 때만 쓴다)
  const st = load();
  const ack = []; const cancel = []; let changed = false;
  const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
  const b = isObj(a) ? a : {};
  const active = new Set();
  const lostOf = (runId) => { const l = st.lost[runId]; return l && String(l.node).toLowerCase() === key ? l : null; };
  // v3.17.0: 엣지가 알려 온 설치 계정 상태(그 엣지가 맡은 대상만 · 아는 상태 · 이름은 정리 · 비밀 칸은 애초에 없다)
  if (isObj(b.cred)) {
    const rows = new Map();
    for (const [tid, v] of Object.entries(b.cred).slice(0, 500)) { if (mine.has(tid)) { const c = cleanEdgeCred(v); if (c) rows.set(tid, c); } }
    // v3.18.0: 접속 준비 계정(credPrep — 같은 정제). 옛 엣지는 보내지 않는다 → null(접수 'cred-edge-unknown' · 배달 안 함)
    let prepRows = null;
    if (isObj(b.credPrep)) { prepRows = new Map(); for (const [tid, v] of Object.entries(b.credPrep).slice(0, 500)) { if (mine.has(tid)) { const c = cleanEdgeCred(v); if (c) prepRows.set(tid, c); } } }
    edgeCred.set(key, { at: now, rows, prepRows });
    if (edgeCred.size > 200) edgeCred.delete(edgeCred.keys().next().value);
  }
  for (const x of Array.isArray(b.active) ? b.active.slice(0, ACTIVE_MAX) : []) {
    if (!isObj(x) || typeof x.runId !== 'string' || x.runId.length > 40) continue;
    const j = st.jobs.find((y) => y.runId === x.runId && String(y.node).toLowerCase() === key);
    if (!j) { if (!lostOf(x.runId) && cancel.length < 50) cancel.push(x.runId); continue; } // 중앙이 모르는 작업(지움 · 접속처 변경) — 줄에서 빼라고 알린다
    active.add(j.runId);
    j.seenAt = now; // 엣지가 아직 들고 있다 — 시한은 마지막으로 본 때부터(상태 파일에는 바뀐 때만 쓴다)
    const st2 = ACTIVE_STATES.has(x.state) ? x.state : j.state;
    const ph = typeof x.phase === 'string' ? cleanLine(x.phase, 40) : j.phase;
    if (st2 !== j.state || ph !== j.phase) { j.state = st2; j.phase = ph; changed = true; }
    if (j.state === 'running' && !j.startedAt) { j.startedAt = now; changed = true; }
  }
  for (const x of Array.isArray(b.results) ? b.results.slice(0, RESULTS_PER_SYNC) : []) {
    if (!isObj(x) || typeof x.runId !== 'string' || x.runId.length > 40) continue;
    ack.push(x.runId); // 모르는 작업의 결과도 받았다고 알린다 — 엣지가 끝없이 다시 보내지 않게(반영은 하지 않는다)
    const j = st.jobs.find((y) => y.runId === x.runId && String(y.node).toLowerCase() === key) || lostOf(x.runId);
    if (!j || !mine.has(j.tid) || j.state === 'ingesting') continue; // 반영 중인 것을 다시 받지 않는다(ack 를 잃고 다시 온 같은 결과)
    const r = cleanEdgeResult(x.result);
    if (!r) continue;
    j.state = 'ingesting'; changed = true;
    ingestResult(j, r, { node: String(j.node), now }).catch((e) => {
      const rec = load().ready[j.tid] || {}; rec.lastError = { at: now, kind: 'db', error: `결과를 반영하지 못했습니다: ${String(e?.message || e).slice(0, 160)}` }; load().ready[j.tid] = rec;
      load().jobs = load().jobs.filter((y) => y.runId !== j.runId); delete load().lost[j.runId]; persist();
    });
  }
  // 내려보낼 작업: 아직 안 보낸 것 · 보냈는데 엣지 목록에 없고 결과도 없이 2분이 지난 것(엣지 재시작) — 최대 3번
  const jobs = [];
  const credFresh = (() => { const e = edgeCred.get(key); return !!e && now - e.at <= EDGE_CRED_TTL_MS; })();
  const canInstall = Array.isArray(b.caps) && b.caps.slice(0, 10).includes('install'); // 반증 S1 — 이번 본문의 표시만 믿는다
  const canPrep = Array.isArray(b.caps) && b.caps.slice(0, 10).includes('prep'); // v3.18.0 — 3.17.x 엣지는 'prep' 을 모른다(점검 실행으로 읽는다)
  const canUninstall = Array.isArray(b.caps) && b.caps.slice(0, 10).includes('uninstall');
  const canUnprep = Array.isArray(b.caps) && b.caps.slice(0, 10).includes('unprep'); // v3.83.0 — 옛 엣지에는 배달하지 않는다 // v3.83.0 — 옛 엣지는 'uninstall' 을 모른다(점검 실행으로 읽는다 — 배달하지 않는다)
  const prepFresh = (() => { const e = edgeCred.get(key); return !!e && !!e.prepRows && now - e.at <= EDGE_CRED_TTL_MS; })();
  const deliverMax = Math.min(20, Math.max(0, EDGE_INFLIGHT_MAX - (Array.isArray(b.active) ? Math.min(b.active.length, ACTIVE_MAX) : 0)));
  for (const j of deliverMax > 0 ? st.jobs : []) {
    if (String(j.node).toLowerCase() !== key || !mine.has(j.tid) || active.has(j.runId) || j.state === 'ingesting') continue;
    if (j.deliveredAt && (now - j.deliveredAt < REDELIVER_MS || j.deliveries >= MAX_DELIVER)) continue;
    // 설치 작업은 설치 계정 상태를 알려 오는 엣지(이 판 이상)에만 — 옛 엣지는 모르는 작업 종류를 점검 실행('run')으로 읽는다
    if (j.mode === 'install' && (!credFresh || !canInstall)) continue;
    if (j.mode === 'prep' && (!prepFresh || !canPrep || (j.audit && !canInstall))) continue;
    if (j.mode === 'uninstall' && (!credFresh || !canUninstall)) continue;
    if (j.mode === 'unprep' && (!prepFresh || !canUnprep)) continue;
    const t = mine.get(j.tid);
    j.deliveredAt = now; j.deliveries = (j.deliveries || 0) + 1; changed = true;
    jobs.push({ runId: j.runId, mode: j.mode, id: t.id, name: t.name, host: t.host, port: t.port, username: t.username, expect: expectFor(j) });
    if (jobs.length >= deliverMax) break;
  }
  // 상태가 실제로 바뀐 때만 쓴다(반증 F8 — 엣지는 작업이 있는 동안 2초마다 동기화한다 · 원자 쓰기는 fsync 둘)
  if (changed) persist();
  // v3.17.0: 그 엣지가 맡은 등록 서버 목록(설치 계정 상태를 알려 오게) — 60초에 한 번만 싣는다(비밀 없음 · 이름 · 주소 · 포트)
  // v3.54.0 ④: 수집 계정(username)도 싣고, root 작업(설치 · 준비)을 내려보내는 응답에는 **늘** 싣는다 — 엣지는 받은 root 작업의 대상이
  //   이 목록(같은 id · 주소 · 포트 · 계정)에 있을 때만 돌린다(엣지가 다시 시작해 목록이 비었을 때 거절하지 않게).
  let known;
  const kAt = knownSentAt.get(key) || 0;
  if (now - kAt >= KNOWN_EVERY_MS || now < kAt || jobs.some((x) => x.mode === 'install' || x.mode === 'prep' || x.mode === 'uninstall' || x.mode === 'unprep')) {
    knownSentAt.set(key, now); if (knownSentAt.size > 200) knownSentAt.delete(knownSentAt.keys().next().value);
    known = [...mine.values()].slice(0, KNOWN_MAX).map((t) => ({ id: t.id, name: t.name, host: t.host, port: t.port, username: t.username }));
  }
  return { jobs, ack, cancel, ...(known ? { known } : {}) };
}

const LINE_CAP = 8200;
/** 엣지가 올린 결과 정제 — 아는 칸만 · 글자 배열 · 상한(줄 수 · 줄 길이 · 전체 바이트). 해석은 중앙이 원문으로 다시 한다. */
export function cleanEdgeResult(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
  const lines = (v, maxN, maxLen, maxBytes) => {
    if (!Array.isArray(v)) return [];
    const out = []; let bytes = 0;
    for (const l of v.slice(0, maxN)) { if (typeof l !== 'string') continue; const s = l.length > maxLen ? `${l.slice(0, maxLen)}…(잘림)` : l; bytes += Buffer.byteLength(s) + 1; if (bytes > maxBytes) break; out.push(s); }
    return out;
  };
  const kind = KINDS.includes(x.kind) ? x.kind : 'unreachable';
  const code = Number.isInteger(x.code) && x.code >= 0 && x.code < 512 ? x.code : null;
  // v3.17.0: 설치 위치(검사를 지난 글자만 — 작업 후보인지는 ingestResult 가 본다) · 설치 결과(아는 까닭 · 정수 · 이름 정리)
  const dir = typeof x.dir === 'string' && !dirIssue(x.dir) ? x.dir : (x.dir === undefined ? undefined : null);
  const ii = (v, lo, hi) => (Number.isInteger(v) && v >= lo && v <= hi ? v : null);
  const nm = (v) => (typeof v === 'string' && /^[A-Za-z0-9가-힣_.@ -]{0,64}$/.test(v) ? v : '');
  // v3.54.0 반증 L2: 'lost' 는 중앙만 적는 값이다 — 엣지가 보내면 'unreachable'(아래 설치 · 준비 code 둘 다)
  const cleanInstall = (v) => ({
    code: INSTALL_CODES.includes(v.code) && v.code !== 'lost' ? v.code : 'unreachable', fail: INSTALL_FAILS.includes(v.fail) ? v.fail : (v.fail == null ? null : 'other'),
    step: ii(v.step, 0, 7) ?? 0, rc: ii(v.rc, 0, 255), acct: nm(v.acct), key: nm(v.key), src: ['server', 'corp'].includes(v.src) ? v.src : null,
    cred: CRED_STATES.includes(v.cred) ? v.cred : null, nopy: v.nopy === true, oldRm: ii(v.oldRm, 0, 10) ?? 0, oldKeep: ii(v.oldKeep, 0, 10) ?? 0, oldKeepWhy: keepWhyOf(v.oldKeepWhy),
    // 통합 반증 5차 new-1: 옛 위치 가운데 남긴 것이 있는 곳(검사를 지난 글자만 · 상한 — 작업의 옛 위치인지는 ingestResult 가 본다) · 옛 엣지(없음)는 null
    oldKeepDirs: Array.isArray(v.oldKeepDirs) ? [...new Set(v.oldKeepDirs.filter((d) => typeof d === 'string' && !dirIssue(d)))].slice(0, OLD_DIRS_MAX) : null,
    priv: ['root', 'sudo', 'tty', 'no'].includes(v.priv) ? v.priv : null,
    touched: INSTALL_TOUCHED.includes(v.touched) ? v.touched : null,   // 통합 반증 2차 · 3차 — 아는 낱말만(files · dir · cut · no) · 옛 엣지(없음)는 중앙이 단계로 본다
  });
  const install = x.mode === 'install' && x.install && typeof x.install === 'object' && !Array.isArray(x.install) ? cleanInstall(x.install) : null;
  // v3.18.0 접속 준비 결과(아는 까닭 · 정수 · 이름 · 참거짓만 — 원격 글 없음) · 연결 시험(엣지 시험 결과와 같은 정제) · 디스크 점검 건너뛴 까닭
  const isPrep = x.mode === 'prep';
  const pp = isPrep && x.prep && typeof x.prep === 'object' && !Array.isArray(x.prep) ? x.prep : null;
  const prep = pp ? {
    code: PREP_CODES.includes(pp.code) && pp.code !== 'lost' ? pp.code : 'unreachable', fail: PREP_FAILS.includes(pp.fail) ? pp.fail : (pp.fail == null ? null : 'other'),
    step: ii(pp.step, 0, 7) ?? 0, rc: ii(pp.rc, 0, 255), acct: nm(pp.acct), key: nm(pp.key), src: ['server', 'corp'].includes(pp.src) ? pp.src : null,
    cred: CRED_STATES.includes(pp.cred) ? pp.cred : null, priv: ['root', 'sudo', 'tty', 'no'].includes(pp.priv) ? pp.priv : null,
    created: pp.created === true, exists: pp.exists === true, added: pp.added === true, have: pp.have === true, differs: pp.differs === true, partial: pp.partial === true, from: pp.from === true,
    warn: Array.isArray(pp.warn) ? pp.warn.filter((w) => ['home-perm', 'passwd', 'chage'].includes(w)).slice(0, 3) : [],
  } : null;
  const lg = isPrep && x.login && typeof x.login === 'object' && !Array.isArray(x.login) ? x.login : null;
  const login = lg ? { ok: lg.ok === true, kind: LOGIN_KINDS.includes(lg.kind) ? lg.kind : 'unreachable', error: typeof lg.error === 'string' ? cleanLine(lg.error, 240) : '', hello: cleanHello(lg.hello), ms: Number.isFinite(lg.ms) && lg.ms >= 0 ? Math.min(lg.ms, 600_000) : null } : null;
  const auditSkip = isPrep && AUDIT_SKIPS.includes(x.auditSkip) ? x.auditSkip : null;
  const prepInstall = isPrep && x.install && typeof x.install === 'object' && !Array.isArray(x.install) ? cleanInstall(x.install) : null;
  // v3.83.0 ⑨ 제거 결과(아는 까닭 · 정수 · 이름 · 역할 표시 · 정해 둔 남긴 까닭만 — 원격 글 없음)
  const uu = x.mode === 'uninstall' && x.uninstall && typeof x.uninstall === 'object' && !Array.isArray(x.uninstall) ? x.uninstall : null;
  const flags = (v) => Object.fromEntries(UNINSTALL_ROLES.filter((k) => v && typeof v === 'object' && v[k] === true).map((k) => [k, true]));
  // v3.83.0 ⑨ 되돌리기 결과
  const qq = x.mode === 'unprep' && x.unprep && typeof x.unprep === 'object' && !Array.isArray(x.unprep) ? x.unprep : null;
  const unprep = qq ? {
    code: UNPREP_CODES.includes(qq.code) && qq.code !== 'lost' ? qq.code : 'unreachable', fail: UNPREP_FAILS.includes(qq.fail) ? qq.fail : (qq.fail == null ? null : 'other'),
    step: ii(qq.step, 0, 4) ?? 0, rc: ii(qq.rc, 0, 255), acct: nm(qq.acct), key: nm(qq.key), src: ['server', 'corp'].includes(qq.src) ? qq.src : null,
    cred: CRED_STATES.includes(qq.cred) ? qq.cred : null, priv: ['root', 'sudo', 'tty', 'no'].includes(qq.priv) ? qq.priv : null,
    // removed · keys 범위 밖은 모름(null — 0 이 아니다)
    noacct: qq.noacct === true, removed: ii(qq.removed, 0, 9999), absent: qq.absent === true, keys: ii(qq.keys, 0, 99999), deleted: qq.deleted === true, homeLeft: qq.homeLeft === true, keep: UNPREP_KEEPS.includes(qq.keep) ? qq.keep : null,
  } : null;
  const uninstall = uu ? {
    code: UNINSTALL_CODES.includes(uu.code) && uu.code !== 'lost' ? uu.code : 'unreachable', fail: ['args', 'not-root'].includes(uu.fail) ? uu.fail : (uu.fail == null ? null : 'other'),
    step: ii(uu.step, 0, 4) ?? 0, rc: ii(uu.rc, 0, 255), acct: nm(uu.acct), key: nm(uu.key), src: ['server', 'corp'].includes(uu.src) ? uu.src : null,
    cred: CRED_STATES.includes(uu.cred) ? uu.cred : null, priv: ['root', 'sudo', 'tty', 'no'].includes(uu.priv) ? uu.priv : null,
    removed: flags(uu.removed), absent: flags(uu.absent), kept: Object.fromEntries(UNINSTALL_ROLES.filter((k) => uu.kept && UNINSTALL_KEEPS.includes(uu.kept[k])).map((k) => [k, uu.kept[k]])), rmdir: uu.rmdir === true, keepdir: UNINSTALL_KEEPDIR.includes(uu.keepdir) ? uu.keepdir : null,
  } : null;
  return {
    mode: x.mode === 'check' ? 'check' : x.mode === 'install' ? 'install' : isPrep ? 'prep' : x.mode === 'uninstall' ? 'uninstall' : x.mode === 'unprep' ? 'unprep' : 'run', ok: x.ok === true, ran: x.ran === true, kind, error: typeof x.error === 'string' ? cleanLine(x.error, 240) : '',
    ...(dir !== undefined ? { dir } : {}), ...(install ? { install } : {}), ...(prepInstall ? { install: prepInstall } : {}),
    ...(prep ? { prep } : {}), ...(login ? { login } : {}), ...(isPrep ? { auditSkip } : {}), ...(uninstall ? { uninstall } : {}), ...(unprep ? { unprep } : {}),
    ready: lines(x.ready, 200, 400, 64 * 1024), out: lines(x.out, 80_000, LINE_CAP, 5 * 1024 * 1024),
    outBytes: Number.isFinite(x.outBytes) && x.outBytes >= 0 ? Math.min(x.outBytes, 1e10) : 0, truncated: x.truncated === true, code,
    stderr: typeof x.stderr === 'string' ? x.stderr.slice(0, 4096) : '', ms: Number.isFinite(x.ms) && x.ms >= 0 ? Math.min(x.ms, 4 * 3600_000) : 0,
  };
}

/* ── 조회 ───────────────────────────────────────────────────────────────── */
const latest = new Map(); // tid → 최근 회차(원문 없이) — DB 를 처음 물을 때 채운다
/** 대상들의 최근 회차 — 캐시에 없으면 대상마다 한 번 DB(인덱스). DB 가 없으면 빈 지도. */
export async function latestFor(ids = []) {
  const out = new Map();
  let dbOk = null;
  for (const id of ids) {
    if (latest.has(id)) { out.set(id, latest.get(id)); continue; }
    if (dbOk == null) { try { dbOk = await db.available(); } catch { dbOk = false; } }
    if (!dbOk) { out.set(id, null); continue; } // DB 를 못 열었으면 캐시하지 않는다(반증 F9-a — 다음 요청에 열리면 그때 읽는다)
    let r = null; let ok = true; try { r = await db.latestAudit(id); } catch { r = null; ok = false; }
    if (ok) latest.set(id, r);
    out.set(id, r);
  }
  return out;
}
export function readinessOf(tid) { const r = load().ready[tid]; return r ? { ...r } : null; }
export function jobOf(tid) {
  const j = load().jobs.find((x) => x.tid === tid);
  if (!j) return null;
  const lr = !j.node ? runnerOf(j.mode)?.state(j.runId) || null : null;
  return { runId: j.runId, mode: j.mode, node: j.node, state: lr?.state || j.state || 'queued', phase: lr?.phase || j.phase || null, position: lr?.position || null, requestedAt: j.requestedAt, startedAt: lr?.startedAt || j.startedAt || null, delivered: !!j.deliveredAt };
}
export function activeJobs() { return load().jobs.map((j) => jobOf(j.tid)).filter(Boolean); }
const dropJobsOf = (st, tid) => {
  const gone = st.jobs.filter((x) => x.tid === tid);
  for (const j of gone) if (!j.node) runnerOf(j.mode)?.cancel(j.runId);
  st.jobs = st.jobs.filter((x) => x.tid !== tid);
  for (const [k, v] of Object.entries(st.lost)) if (v.tid === tid) delete st.lost[k];
  return gone.length;
};
/** 대상이 지워지면 준비 상태 · 작업 · 캐시를 지운다(결과 기록은 DB 의 보관 규칙대로 남는다). */
export function forgetTarget(tid) { const st = load(); delete st.ready[tid]; dropJobsOf(st, tid); latest.delete(tid); persist(); }
/**
 * 접속처(주소 · 포트 · 계정 · 담당 노드)가 바뀌면 준비 상태 · 진행 중 작업 · 'lost' 기억을 지운다(예전 주소의 것 — 반증 F7). 진행 중이던 결과는 반영하지 않는다.
 * 실행 간격(lastExecAt)은 남긴다(같은 서버를 곧바로 다시 돌리지 않게). 화면의 '최근 결과' 는 회차의 접속처 지문(ep)으로 거른다.
 */
export function forgetReadiness(tid) {
  const st = load(); const r = st.ready[tid];
  const n = dropJobsOf(st, tid);
  if (!r && !n) return;
  if (r) st.ready[tid] = { lastExecAt: r.lastExecAt || null };
  latest.delete(tid);
  persist();
}

/** 엣지 설치 계정 보고 한 줄 정제(비밀 칸 없음 · 아는 상태 · 이름 정리 · 고르기 후보 10개). */
export function cleanEdgeCred(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const nm = (x) => (typeof x === 'string' && /^[A-Za-z0-9가-힣_.@ -]{0,64}$/.test(x) ? x : '');
  const state = CRED_STATES.includes(v.state) ? v.state : 'error';
  const choices = state === 'ambig' && Array.isArray(v.choices) ? v.choices.slice(0, 10).filter((c) => c && typeof c === 'object' && typeof c.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(c.id)).map((c) => ({ id: c.id, name: nm(c.name), acct: nm(c.acct), key: nm(c.key) })) : null;
  return { state, src: ['server', 'corp'].includes(v.src) ? v.src : null, acct: nm(v.acct), key: nm(v.key), ...(choices ? { choices } : {}) };
}
export function _resetForTest() { S = null; loadErr = ''; _readErr = ''; _memChanged = false; _reader.reset(); persistBatch = null; latest.clear(); localRunner = null; localInstaller = null; localPrepper = null; keysRef = null; spaceLow = () => false; edgeCred.clear(); knownSentAt.clear(); }

/**
 * agent/focusMonWorker.js — 집중 모니터링 **엣지 워커**(v2.976). CENTRAL_URL 이 있는 엣지에서만 돈다.
 *
 * 백업 · 수집은 법인 로컬, 현황은 중앙(루트 CLAUDE.md 2026-11-01): 이 엣지가 자기 법인 서버에 SSH 키로 붙어 수집하고, 계산된 숫자만 중앙에 보낸다.
 *  · 동기화 = `POST /api/central/focus-mon/sync`(개별 토큰 · X-Agent-Name · gzip). 본문 = 그동안 모인 표본 · 프로세스 · 상태 · 공개키 · 시험 결과,
 *    응답 = 지금 수집할 대상 목록(큐가 아니라 **원하는 상태** — 어느 쪽이 재시작해도 다음 동기화에서 맞춰진다).
 *  · 주기: 수집 중이면 2초 · 아니면 30초. 중앙이 깨우면(collector `/focus-mon/wake`) 곧바로 한 번.
 *    v2.978: 중앙 응답에 `idleMs` 가 있으면(이 엣지가 맡은 서버가 있음) 쉬는 동안 그 주기로 조회한다 — [5초, 60초]로 자른다(`nextDelayMs`).
 *    깨우기가 닿지 않는 중계 엣지에서 '수집 시작 → 첫 값' 이 최대 30초 걸리던 것을 줄인다. 응답을 못 받으면 30초로 돌아간다.
 *  · v2.978 엣지 연결 진단: 본문 `diag` = 직전 왕복 ms · 연속 실패 수 · 쌓인/버린 표본 · 수집기 수 · 진행 중 시험 · 마지막 오류(나이 ms 로 — 엣지 시계를 보내지 않는다).
 *  · 요청은 겹치지 않는다(앞 요청이 끝나야 다음). 실패하면 표본을 버리지 않고 다음 동기화에 싣는다 — 최대 10분 · 표본 3,000개까지(넘으면 오래된 것부터 버리고 센다).
 *  · **보류에는 시한**: 마지막 성공 응답의 `validUntil`(30초)이 지나면 모든 수집기를 닫는다(중앙이 끊긴 채 대상 서버에 SSH 를 계속 열어 두지 않게).
 *  · 0건이어도 상태를 남긴다(무음 실패 금지 — `focusMonWorkerStatus` 를 edgelog/spec.js 에 등재).
 *  · 404 는 두 뜻 — 엔드포인트 없음(구버전 중앙 → 1시간 물러남) · central 꺼짐(곧 다시).
 *  · v2.983 수집 부하: 본문 `load` = 대상별 최신 30초 창(보낸 뒤 비운다) · `diag.node` = 이 엣지 포탈 프로세스의 CPU · 메모리 · 이벤트 루프 지연 · 받은 양 · 중앙으로 보낸 양.
 *    중앙 응답의 `procEvery`(프로세스 표본 주기 — 중앙 설정)를 수집기에 넘긴다(옛 중앙이면 칸이 없어 기본 5초).
 */
import { createEdgeBench } from './focusMonBench.js';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { config, currentVersion } from '../config.js';
import { resilientFetch } from '../util/resilientFetch.js';
import { createChangeLogger } from '../util/logThrottle.js';
import { classifyCentral404 } from './central404.js';
import { agentHeaders, withAgentQuery } from './agentNameCarry.js';
import { createRunner, RETRY_MIN_MS } from '../focusmon/runner.js';
import { focusKeys } from '../focusmon/service.js';
import { EDGE_TEST_CONCURRENCY } from '../focusmon/store.js';
import { createNodeSampler } from '../focusmon/load.js';
import { createAuditRunner } from '../focusmon/audit/runner.js';
import { installExec, NODE_INSTALL_CONCURRENCY } from '../focusmon/audit/install.js'; // v3.17.0 자동 설치(이 엣지의 SSH 공용 접속 키로)
import { installCredFor, credView, credSnapshot, PREP_FEATURE } from '../focusmon/audit/installCred.js';
import { prepExec } from '../focusmon/audit/prep.js'; // v3.18.0 접속 자동 준비(수집 계정 · 공개키 — 이 엣지의 SSH 공용 접속 root 키로)
import { uninstallExec } from '../focusmon/audit/uninstall.js'; // v3.83.0 ⑨ 디스크 점검 제거
import { unprepExec } from '../focusmon/audit/unprep.js'; // v3.83.0 ⑨ 접속 준비 되돌리기
import { localHostIndex } from '../focusmon/audit/sameMachine.js'; // v3.54.0 ④ 엣지가 아는 서버(그 엣지 vCenter 의 VM IP · SSH 공용 접속 서버)
import { store } from '../store.js';
const TEST_RESULTS_PER_SYNC = 50; // 중앙이 동기화당 받는 시험 결과 상한(central/focusMonEdge.js arr(b.tests, 50))과 같게 — 넘는 것은 다음 동기화에(반증 3)

const gzipAsync = promisify(zlib.gzip);
const ACTIVE_MS = 2_000;
const IDLE_MS = 30_000;
const BUF_MAX = 3000;
const BUF_AGE_MS = 10 * 60_000;
export const IDLE_MIN_MS = 5_000;
export const IDLE_MAX_MS = 60_000;

/**
 * 다음 동기화까지(순수 — 테스트 고정). 수집 중 · 깨움 직후면 2초, 아니면 중앙이 준 쉬는 주기(자름) 또는 30초.
 * @param {{active:boolean, idleHintMs?:number|null}} o
 */
export function nextDelayMs({ active, idleHintMs = null }) {
  if (active) return ACTIVE_MS;
  const h = Number(idleHintMs);
  if (idleHintMs == null || !Number.isFinite(h) || h <= 0) return IDLE_MS;
  return Math.min(IDLE_MAX_MS, Math.max(IDLE_MIN_MS, Math.round(h)));
}

const samples = []; // { id, t, s, hello }
const procs = [];   // { id, t, p }
let testResults = []; // { id, result }
let statuses = {};
let loads = {}; // v2.983 대상별 최신 수집 부하 창(보내면 비운다)
let txBytes = 0; let nodeLast = null; let nodePrevTx = null; let nodeSampler = null;
/**
 * v2.983 이 엣지의 노드 표본(30초마다 · 동기화 본문 diag.node 에 싣는다). 중앙으로 보낸 양(압축 뒤 본문 바이트)도 같은 창으로.
 * 반증 F2: **수집기가 돌 때만** 표본기를 만든다(쉬는 엣지에 이벤트 루프 측정기를 늘 켜 두지 않는다) · 0 이 되면 끄고 표본을 비운다.
 */
export function nodeSampleTick(now = Date.now()) {
  if (!runner.running().length) { try { nodeSampler?.stop(); } catch { /* */ } nodeSampler = null; nodeLast = null; nodePrevTx = null; return null; }
  if (!nodeSampler) nodeSampler = createNodeSampler({ sessions: () => runner.running().length });
  const x = nodeSampler.sample();
  if (!x) return nodeLast;
  const txBps = nodePrevTx && now > nodePrevTx.at ? Math.round(((txBytes - nodePrevTx.bytes) / ((now - nodePrevTx.at) / 1000)) * 100) / 100 : null;
  nodePrevTx = { at: now, bytes: txBytes };
  nodeLast = { ...x, txBps };
  return nodeLast;
}
let timer = null; let running = false; let validUntil = 0; let unsupportedUntil = 0; let lastTargets = 0; let wakeAsked = false;
let _last = null; let dropped = 0;
let idleHintMs = null; let fails = 0; let lastRttMs = null; let lastError = ''; let lastErrorAt = 0;
function noteFail(reason) { fails += 1; idleHintMs = null; lastError = String(reason || '').slice(0, 200); lastErrorAt = Date.now(); }
const newLog = () => createChangeLogger({ windowMs: 10 * 60_000 });
let _log = newLog();   // 시험이 처음 상태로 되돌릴 수 있게(_resetForTest) — 누적 수를 표지로 쓰는 줄이 앞 시험의 같은 수에 가려지지 않게
/** 중앙이 준 표지(소문자 16진수 — 길이 n) · 아니면 없음. */
const epOf = (v, n) => (typeof v === 'string' && v.length === n && /^[a-f0-9]+$/.test(v) ? v : undefined);

const runner = createRunner({
  keys: focusKeys,
  // v3.57.0 묶음 B 반증 F2: 값마다 그 수집기를 연 기계 열쇠(ep — 중앙이 준 값)를 붙인다 — 중앙이 주소 · 노드를 고치기 전 서버의 값을 거른다
  sink: {
    sample: (id, t, s, hello, ep) => { samples.push(ep ? { id, t, s, hello, ep } : { id, t, s, hello }); trim(samples); },
    procs: (id, t, p, ep) => { procs.push(ep ? { id, t, p, ep } : { id, t, p }); trim(procs); },
    status: (id, st, ep) => { statuses[id] = ep ? { ...st, ep } : st; },
    load: (id, l, ep) => { loads[id] = ep ? { ...l, ep } : l; },
  },
});

/*
 * v3.11.0 디스크 점검 — 중앙이 동기화 응답 audit.jobs 로 준 작업을 이 엣지가 돌린다(노드당 동시 1 · 대기열). 결과는 **원문**(준비 줄 · 실행 줄)으로
 * 다음 동기화 본문 audit.results 에 싣고, 중앙이 ack 한 것만 지운다(실패하면 다시 보낸다 · 최대 AUDIT_RESULTS_MAX 건 · 오래된 것부터 버리고 센다).
 * 진행 중 목록은 audit.active(작업 id · 상태 · 단계 — 보낼 결과가 남은 작업은 'sending')로 — 중앙이 같은 작업을 다시 내려보내지 않고, 시한을 잇게.
 * 이 본문에는 집중 모니터링 표본도 함께 실린다 — 점검 결과 하나 때문에 동기화가 막히면 이 엣지의 수집 전체가 멈춘다(반증 F1). 그래서:
 *  · 결과 하나의 직렬화 크기 상한 `AUDIT_RESULT_MAX_BYTES`(중앙 BIG_JSON 16MB 보다 작게) — 넘으면 원문을 빼고 'too-big' 으로 싣는다.
 *  · 결과를 실은 동기화가 실패하면 다음 한 번은 결과 없이 보낸다(표본 · 보류 시한이 먼저) · 413 이면 그 결과의 원문을 버린다.
 *  · 보관 시한 `AUDIT_HOLD_MS`(1시간 — 중앙이 'lost' 작업을 기억하는 2시간보다 짧게) — 지나면 버리고 센다(auditDropped · 콘솔 한 번).
 */
// 50회차 R1(재현): 4건 상한은 v3.11 디스크 점검(동시 1) 기준이었다 — v3.17 설치 · v3.18 접속 준비는 동시 4 · 중앙이 한 번에 20건까지 내려보내
//   빨리 끝난 결과(예: 같은 root 키 3대 거부 뒤 'key-stopped')가 5건째부터 소리 없이 밀려나 중앙에 'lost' 로 남았다. 개수는 일괄 규모 이상으로,
//   메모리는 바이트 상한(AUDIT_QUEUE_MAX_BYTES)으로 묶고, 버리면 콘솔에 남긴다.
const AUDIT_RESULTS_MAX = 64;
export const AUDIT_QUEUE_MAX_BYTES = 32 * 1024 * 1024;
const AUDIT_BYTES_PER_SYNC = 6 * 1024 * 1024;
/** 동기화 한 번에 싣는 결과 수 — 중앙 focusmon/audit/service.js RESULTS_PER_SYNC 와 같게(넘는 것은 다음 동기화에). */
export const AUDIT_RESULTS_PER_SYNC = 8;
export const AUDIT_RESULT_MAX_BYTES = 10 * 1024 * 1024;
const AUDIT_TOO_BIG_ON_413 = 1024 * 1024;   // 51회차 #5
export const AUDIT_HOLD_MS = 60 * 60_000;
let auditResults = []; let auditDropped = 0; let auditSkipNext = false;
const tooBig = (result, size) => ({ mode: result?.mode === 'check' ? 'check' : 'run', ok: false, ran: result?.ran === true, kind: 'too-big', ready: Array.isArray(result?.ready) ? result.ready.slice(0, 200) : [], out: [], outBytes: result?.outBytes || 0, truncated: true, code: result?.code ?? null, stderr: '', ms: result?.ms || 0, error: `결과가 너무 커서(${Math.round(size / 2 ** 20)}MB) 원문을 보내지 못했습니다.` });
/** 결과 하나를 보낼 줄에 세운다(크기 · 개수 상한). 시험에서도 부른다. */
export function queueAuditResult(runId, result, now = Date.now()) {
  let r = result; let size = 0;
  try { size = Buffer.byteLength(JSON.stringify(r)); } catch { size = Infinity; }
  if (size > AUDIT_RESULT_MAX_BYTES) { r = tooBig(result, size); size = Buffer.byteLength(JSON.stringify(r)); }
  auditResults.push({ runId: String(runId), result: r, size, at: now });
  let dropped = 0;
  while (auditResults.length > AUDIT_RESULTS_MAX) { auditResults.shift(); dropped += 1; }
  // 51회차 #6: 바이트 상한을 넘으면 **가장 큰 것부터** 버린다(오래된 것부터 버리면 큰 결과 하나 자리를 만드느라 작은 설치 · 준비 결과 수십 건이 사라졌다)
  while (auditResults.length > 1 && auditResults.reduce((a, x) => a + (x.size || 0), 0) > AUDIT_QUEUE_MAX_BYTES) {
    let big = 0; for (let i = 1; i < auditResults.length; i++) if ((auditResults[i].size || 0) > (auditResults[big].size || 0)) big = i;
    auditResults.splice(big, 1); dropped += 1;
  }
  if (dropped) { auditDropped += dropped; console.warn(`[focus-mon] 보낼 점검 · 설치 · 준비 결과 ${dropped}건을 버렸습니다(대기열 상한 ${AUDIT_RESULTS_MAX}건 · ${AUDIT_QUEUE_MAX_BYTES / 2 ** 20}MB) — 중앙에는 'lost' 로 남습니다`); }
}
const auditRunner = createAuditRunner({
  keys: focusKeys,
  onResult: (job, result) => { queueAuditResult(job.runId, result); schedule(0); },
});
/**
 * v3.17.0 자동 설치 — 중앙이 준 'install' 작업을 이 엣지가 자기 SSH 공용 접속의 키로 돌린다(키는 법인 밖으로 나가지 않는다 · 동시 NODE_INSTALL_CONCURRENCY).
 * 설치 계정 상태(비밀 없음 — 상태 · 계정 이름 · 키 이름)는 중앙이 알려 준 맡은 서버 목록(audit.known)으로 60초에 한 번 audit.cred 에 싣는다 —
 * 중앙은 이 보고가 있는(이 판 이상인) 엣지에만 설치 작업을 내려보낸다.
 */
/** 이 엣지가 맡은 법인 = 이 엣지 스냅샷의 vCenter 들(반증 S2 — 공통 계정을 그 법인 것만 쓴다 · bmOnboardPull 과 같은 출처). */
export function edgeVcs() {
  try { return (store.get()?.vcenters || []).filter((v) => v && v.id).slice(0, 100).map((v) => String(v.id)); } catch { return []; }
}
/**
 * v3.54.0 ④: 이 엣지가 자기 서버로 아는 주소(법인 공통 계정 — root 키 — 은 이 주소에만 쓴다 · installCred 'not-local').
 * 그 엣지 스냅샷 vCenter 의 VM IP(한 VM 에만 있는 것) + 이 엣지 SSH 공용 접속 서버 주소. 못 읽으면 빈 색인(닫힌다).
 * ⚠ 정정(반증 F1 edge-target · 재현): 처음 주석은 '중앙이 보낸 값이 아니다' 라고 했으나 서버 항목에는 중앙이 배포(bm-onboard — agent '')로 넣은 것도 있다.
 *   이 판정은 중앙이 작업 주소 하나를 틀리게 보낸 경우를 막고, 설정까지 배포하는 침해된 중앙은 막지 못한다(문서의 남은 것).
 * 반증 F2(재현): 첫 수집 전 · 이 엣지의 vCenter 를 못 읽는 동안은 unknown — 'local-unknown'(모르는 서버라고 단정하지 않는다).
 * @param {{servers?:object[]}} [snap]  credSnapshot 사본(여러 대상을 볼 때 한 번)
 */
export function edgeLocal(snap = null) {
  let vms = []; let servers = []; let unknown = true;
  try {
    const s = store.get();
    vms = s?.vms || [];
    const vcs = Array.isArray(s?.vcenters) ? s.vcenters : [];
    unknown = store.beforeFirstCollection() || vcs.some((v) => ['unreachable', 'pending', 'maintenance'].includes(v?.status) && !v?.stale);
  } catch { vms = []; unknown = true; }
  try { servers = Array.isArray(snap?.servers) ? snap.servers : (credSnapshot().servers || []); } catch { servers = []; }
  return localHostIndex({ vms, servers, unknown });
}
const installRunner = createAuditRunner({
  keys: focusKeys, concurrency: NODE_INSTALL_CONCURRENCY, exec: installExec({ edge: true, edgeVcs, edgeLocal }), kind: 'install',
  onResult: (job, result) => { queueAuditResult(job.runId, result); schedule(0); },
});
/** 디스크 속도 측정 — 줄 · 결과 보관 · 동기화 칸을 따로 둔다(focusMonBench.js). */
const edgeBench = createEdgeBench({ keys: focusKeys, installOpts: { edge: true, edgeVcs, edgeLocal }, targetKnown: (t) => jobTargetKnown(t), wake: () => schedule(0) });
/** v3.18.0 접속 준비 줄(설치 줄과 따로 — 같은 동시 상한). 준비 뒤 연결 시험은 이 엣지의 집중 모니터링 키로 · 고르면 디스크 점검 설치까지. */
const uninstallRunner = createAuditRunner({   // v3.83.0 ⑨ — 설치와 같은 계정 · 같은 판정(엣지가 아는 서버에만)
  keys: focusKeys, concurrency: NODE_INSTALL_CONCURRENCY, exec: uninstallExec({ edge: true, edgeVcs, edgeLocal }), kind: 'uninstall',
  onResult: (job, result) => { queueAuditResult(job.runId, result); schedule(0); },
});
const unprepRunner = createAuditRunner({   // v3.83.0 ⑨ — 준비와 같은 계정 · 같은 판정(엣지가 아는 서버에만)
  keys: focusKeys, concurrency: NODE_INSTALL_CONCURRENCY, exec: unprepExec({ edge: true, edgeVcs, edgeLocal }), kind: 'unprep',
  onResult: (job, result) => { queueAuditResult(job.runId, result); schedule(0); },
});
const prepRunner = createAuditRunner({
  keys: focusKeys, concurrency: NODE_INSTALL_CONCURRENCY, exec: prepExec({ edge: true, edgeVcs, edgeLocal }), kind: 'prep',
  onResult: (job, result) => { queueAuditResult(job.runId, result); schedule(0); },
});
/** 이 엣지가 돌릴 줄 아는 작업 종류(매 동기화에 싣는다 — 중앙은 이번 본문의 표시만 믿는다 · v3.17.0 반증 S1). */
export const EDGE_AUDIT_CAPS = Object.freeze(['install', 'prep', 'uninstall', 'unprep']);
const CRED_EVERY_MS = 60_000;
let knownTargets = []; let credDueAt = 0; let lastPrepReport = null;
/** 받는 맡은 서버 목록 상한 — 중앙 focusmon/audit/service.js KNOWN_MAX 와 같게(시험 대조). */
export const KNOWN_MAX = 500;
/**
 * v3.54.0 ④: 받은 root 작업(설치 · 준비)의 대상이 이 엣지가 맡은 서버인가 — 중앙이 보낸 맡은 서버 목록(audit.known)에 같은 id · 주소 · 포트 · 수집 계정으로 있을 때만.
 *   (중앙은 root 작업을 싣는 응답에 늘 목록을 싣는다 — 옛 중앙은 계정을 싣지 않으므로 계정 칸이 없으면 계정은 보지 않는다.) 법인 공통 계정은 따로 엣지가 아는 서버인지 본다(edgeLocal).
 */
export function jobTargetKnown(tgt, list = knownTargets) {
  const k = (Array.isArray(list) ? list : []).find((x) => x && x.id === tgt?.id);
  if (!k) return false;
  if (k.host !== tgt.host || (Number(k.port) || 22) !== (Number(tgt.port) || 22)) return false;
  return k.username == null || k.username === tgt.username;
}
/** 이번 동기화에 실을 설치 계정 상태(60초에 한 번 · 맡은 서버 목록을 받았을 때만). 시험에서도 부른다. v3.18.0: 접속 준비 계정도 같이 만든다(credPrepReport). */
export function credReport(now = Date.now(), credOf = installCredFor) {
  if (!knownTargets.length || now < credDueAt) return null;
  credDueAt = now + CRED_EVERY_MS;
  const out = {}; const prep = {}; const corpVcs = edgeVcs();
  const snap = credSnapshot();   // 50회차 R2(측정): 대상 × 기능마다 등록부 전량을 복사해 500 대상 · 1,000 서버에서 매 60초 2초 넘게 막았다
  const local = edgeLocal(snap); // v3.54.0 ④ 한 번만
  for (const t of knownTargets) {
    out[t.id] = credView(credOf(t, { edge: true, corpVcs, local, ...snap }));
    prep[t.id] = credView(credOf(t, { edge: true, corpVcs, feature: PREP_FEATURE, local, ...snap }));
  }
  lastPrepReport = prep;
  return out;
}
/** credReport 가 같이 만든 접속 준비 계정 상태(같은 동기화에 싣고 비운다). */
export function credPrepReport() { const p = lastPrepReport; lastPrepReport = null; return p; }
export function _setKnownForTest(list) { knownTargets = list; credDueAt = 0; lastPrepReport = null; }
/** 이번 동기화에 실을 결과(바이트 상한 — 큰 보고서 둘을 한 본문에 싣지 않는다 · 하나는 늘 싣는다 — 하나는 AUDIT_RESULT_MAX_BYTES 이하다). */
export function auditResultsToSend() {
  if (auditSkipNext) return [];
  const out = []; let bytes = 0;
  for (const r of auditResults) {
    const b = r.size || 0;
    if (out.length && bytes + b > AUDIT_BYTES_PER_SYNC) break;
    out.push(r); bytes += b;
    if (out.length >= AUDIT_RESULTS_PER_SYNC) break;
  }
  return out;
}
/** 결과를 실은 동기화가 실패했을 때(sent = 실은 결과 · status = HTTP 상태). 시험에서도 부른다. */
export function auditSendFailed(sent, status, now = Date.now()) {
  if (!sent.length) return;
  auditSkipNext = true;
  if (status === 413) {
    // 51회차 #5(재현): 413 원인이 표본 · 프로세스여도 실린 결과 전부(이제 최대 8건)를 too-big 으로 바꿔, 성공한 설치 · 준비가 중앙에 'unreachable' 로 남았다 —
    //   원문이 큰 결과(1MB 넘음)는 곧바로, 작은 결과는 413 을 두 번 함께 맞았을 때만 원문을 뺀다(같은 본문으로 영원히 막히지 않게 — 첫 번은 한 번 건너뛴 뒤 그대로 다시).
    const ids = new Set(sent.map((r) => r.runId));
    auditResults = auditResults.map((r) => {
      if (!ids.has(r.runId) || r.result.kind === 'too-big') return r;
      const hits = (r.hits413 || 0) + 1;
      return r.size > AUDIT_TOO_BIG_ON_413 || hits >= 2 ? { ...r, result: tooBig(r.result, r.size), size: 4096, hits413: hits } : { ...r, hits413: hits };
    });
  }
  expireAuditResults(now);
}
/** 보관 시한이 지난 결과를 버린다(센다). */
export function expireAuditResults(now = Date.now()) {
  const before = auditResults.length;
  auditResults = auditResults.filter((r) => now - (r.at || now) <= AUDIT_HOLD_MS);
  const n = before - auditResults.length;
  if (n) { auditDropped += n; if (_log('audit-drop', String(n))) console.warn(`[focusmon-edge] 디스크 점검 결과 ${n}건을 ${AUDIT_HOLD_MS / 60_000}분 안에 중앙에 보내지 못해 버렸습니다.`); }
}
export function _auditForTest() { return { get results() { return auditResults; }, get dropped() { return auditDropped; }, get skipNext() { return auditSkipNext; }, reset() { auditResults = []; auditDropped = 0; auditSkipNext = false; } }; }

/** buf 에서 sent 에 든 원소(같은 객체)만 뺀다 — 제자리 · O(n). */
function dropSent(buf, sent) {
  if (!sent.length || !buf.length) return;
  const s = new Set(sent);
  let w = 0;
  for (let i = 0; i < buf.length; i++) if (!s.has(buf[i])) buf[w++] = buf[i];
  buf.length = w;
}
export const _dropSentForTest = dropSent;

function trim(buf) {
  const cut = Date.now() - BUF_AGE_MS;
  let k = 0; while (k < buf.length && (buf[k].t < cut || buf.length - k > BUF_MAX)) k += 1;
  if (k) { buf.splice(0, k); dropped += k; }
}

export function focusMonWorkerStatus() {
  return { enabled: !!config.agent.centralUrl, running: runner.running().length, buffered: samples.length, dropped, validUntil, idleMs: nextDelayMs({ active: false, idleHintMs }), fails, audits: auditRunner.size(), auditResults: auditResults.length, auditDropped, retryWait: retryWait.size, retryDropped, nextMs: lastNextMs, ...(_last || {}) };
}

/** 중앙에 보내는 연결 진단(v2.978) — 비밀 없음(주소 · 토큰 · 키 없음). */
export function diagBody(now = Date.now()) {
  return {
    rttMs: lastRttMs, fails, buffered: samples.length, dropped, collectors: runner.running().length, testsBusy: testsInFlight.size,
    idleMs: nextDelayMs({ active: false, idleHintMs }), lastError: lastError || null, lastErrorAgoMs: lastError ? Math.max(0, now - lastErrorAt) : null,
    ...(nodeLast ? { node: { windowS: nodeLast.windowS, cpuPct: nodeLast.cpuPct, fmPct: nodeLast.fmPct, rssBytes: nodeLast.rssBytes, elMaxMs: nodeLast.elMaxMs, eluPct: nodeLast.eluPct, rxBps: nodeLast.rxBps, sessions: nodeLast.sessions, txBps: nodeLast.txBps } } : {}),
  };
}

/** 중앙이 깨웠다(collector 라우트). */
export function wakeFocusMon() { wakeAsked = true; schedule(0); return true; }

let nodeTimer = null;
function schedule(ms) {
  clearTimeout(timer); if (!config.agent.centralUrl) return; timer = setTimeout(() => { syncOnce().catch(() => {}); }, ms); timer.unref?.();
  if (!nodeTimer) { nodeSampleTick(); nodeTimer = setInterval(() => { try { nodeSampleTick(); } catch { /* */ } }, 30_000); nodeTimer.unref?.(); }
}

/** 보류 시한(validUntil)이 지났으면 수집기를 모두 닫는다. */
function expireIfStale() {
  if (Date.now() > validUntil && runner.running().length) { runner.reconcile([]); statuses = {}; loads = {}; }
}
const testsInFlight = new Set(); // 진행 중인 연결 시험 — 같은 시험을 겹쳐 띄우지 않는다(반증 5번)

/* ── ‘다시 연결’ 미룸(v3.122.1 — 사용자 보고 2026-12-23 '로그인이 안 돼' · 실제 sshd 로 재현) ───────────────────── */
/**
 * 러너의 60초 문(RETRY_MIN_MS)에 걸린 ‘다시 연결’ 을 **버리지 않고** 문이 열릴 때 한 번 한다.
 *
 * 예전에는 `runner.retry(...)` 의 반환값을 버렸다 — 60초 안의 두 번째 요청은 정지를 풀지 못한 채 사라졌고, 같이 온 시험은 ‘거부로 멈춤(auth-stopped)’ 만
 * 돌려줬다. 운영자에게는 '키를 제대로 넣고 다시 연결을 눌렀는데도 거부로 멈춤' 으로 보였다(중앙이 맡은 서버는 429 로 알렸지만 엣지 서버에는 아무 말이 없었다).
 * 중앙 라우트도 이제 60초 문을 먼저 보지만(routes/api/focusMon.js edgeRetryGate), 그 문은 **보낸 시각**이고 러너의 문은 **실행한 시각**이라 어긋날 수 있다
 * (깨우기가 닿지 않는 엣지는 쉬는 주기만큼 늦게 받는다 · 중앙이 재시작하면 중앙의 문이 빈다) — 그 틈을 여기서 메운다.
 *
 *  · 미룸이 로그인 시도를 늘리지 않는다 — 실행은 여전히 러너의 문(대상마다 60초에 한 번)을 지난다.
 *    ‘다시 연결’ 한 번이 만드는 로그인은 **최대 둘**이다: 수집 중인 대상이면 수집기의 재접속 하나 + 같이 온 연결 시험 하나(수집 중이 아니면 시험 하나).
 *    (정정 — 반증 3회차: 예전 주석은 ‘요청 하나 = 시도 하나’ 라고 했다. 수집 중인 대상에서는 둘이다 · 실측)
 *  · **성공한 동기화 안에서만** 한다(중앙이 끊긴 채 혼자 로그인하지 않는다) · 기다리는 동안은 2초 주기로 동기화한다(아래 active).
 *  · 시한 RETRY_DEFER_TTL_MS 가 지나면 버리고 콘솔에 남긴다(보류에 시한 · 무음 실패 금지).
 *  · **접속처는 중앙이 그 동기화 응답에서 확인해 준 것만 믿는다**(반증 F1 — 재현): 기다리는 id 를 본문 retryWait 에 싣고, 중앙이 지금 접속처를 retryHold 로 답한다.
 *    답에 없거나(대상 삭제 · 다른 노드로 옮김) 접속처가 다르면(주소 · 포트 · 계정을 고침) 버린다 — 고치기 전 계정으로 로그인하지 않는다.
 *    retryHold 를 모르는 옛 중앙이면 미룸을 모두 버린다(예전처럼 그 요청은 사라진다 — 확인 없이 혼자 실행하지 않는다).
 *    예전 판은 이번 동기화가 아는 접속처(수집 대상 · retryTargets)와만 견줬다 — 시험만 한 서버는 거기에 없어 검사가 한 번도 돌지 않았다.
 *  · 문이 열렸을 때 할 일이 남아 있지 않으면(정상 수집 중 · 풀 정지 없음) 하지 않는다 — 멀쩡한 세션을 끊고 다시 로그인하지 않는다(반증 F3 · runner.retryNeeded).
 *  · 기다리는 대상의 시험이 ‘거부로 멈춤’ 이면 그 결과를 올리지 않고 묶어 둔다 — 정지를 푼 뒤 한 번 시험해 **그** 결과를 올린다
 *    (지금 올리면 화면에 ‘다시 연결을 누르세요’ 가 남고, 정지를 푼 뒤에는 아무도 시험하지 않는다).
 */
export const RETRY_DEFER_TTL_MS = 2 * 60_000;
export const RETRY_DEFER_MAX = 200;
const retryWait = new Map(); // 대상 id → { target, at, dueAt, until, test } · test = 묶어 둔 시험의 표지 { tep } 또는 null(접속처는 들지 않는다)
let retryDropped = 0;        // 시한 · 상한 · 접속처 확인 실패로 하지 못하고 버린 수(상태에 싣는다 — 엣지 로그 push.focusMon)
let lastNextMs = null;       // 마지막 동기화가 잡은 다음 주기(ms) — 상태에 싣는다(기다리는 미룸이 있으면 2초여야 한다 · 시험 고정)
const deferWaitMs = (ms) => { const w = Number(ms); return Number.isFinite(w) && w > 0 ? Math.min(RETRY_MIN_MS, Math.max(1_000, Math.round(w))) : RETRY_MIN_MS; };
const sameEp = (a, b) => !!a && !!b && a.host === b.host && Number(a.port) === Number(b.port) && a.username === b.username;

/** 묶어 둔 시험을 **지금 확인된 접속처**로 — 접속처는 부르는 쪽이 준다(이번 요청의 target · 중앙이 확인해 준 retryHold). 묶음에는 표지만 있다. */
const heldTestFor = (ep, held) => ({ host: String(ep.host), port: Number(ep.port) || 22, username: String(ep.username), tep: held.tep });

/* ── 받은 ‘다시 연결’ 을 중앙에 알린다(v3.122.1 반증 3회차 확정 1) ─────────────────────────────────────────────
 * 중앙은 엣지가 받았다고 알릴 때까지 ‘다시 연결’ 을 들고 있다가 다시 보낸다(예전: 응답에 싣는 순간 지워, 응답이 유실되면 요청이 사라졌다 — focusmon/store.js).
 *  · 받은 요청의 표지(rq)를 기억했다가 **다음 동기화 본문의 retryAck** 에 싣는다. 칸은 비어 있어도 항상 싣는다 — ‘알릴 줄 아는 엣지’ 라는 표시다.
 *  · 같은 표지가 또 오면(중앙이 알림을 받지 못했다) **두 번 하지 않는다** — 받았다는 알림만 다시 한다(이 줄이 없으면 알림을 놓치는 중앙이 동기화마다 로그인을 시킨다).
 *  · 알림을 실어 보낸 동기화가 성공했고 그 응답에 같은 표지가 다시 오지 않았으면 잊는다(중앙이 지웠다). 같은 대상의 **새 요청**(표지가 다르다)은 잊지 않는다.
 *    그래서 성공한 동기화가 끝나면 이번 응답에 실려 온 것만 남는다 — 기억은 RETRY_PER_SYNC 건을 넘지 않는다(따로 시한 · 상한을 두지 않는다).
 *  · 표지 없는 응답(옛 판 중앙)은 기억할 것이 없다 — 예전처럼 받는 대로 한다.
 *  · 기억은 메모리뿐이다 — 그래서 **이 프로세스의 표지**(retryBoot · 시작할 때 한 번 만든다)를 본문에 같이 싣는다(반증 5회차 확정 A).
 *    받아 실행한 뒤 알리기 전에 엣지가 다시 시작하면 새 프로세스는 그 요청을 기억하지 못한다 — 예전에는 중앙이 다시 보내 한 번 더 했다(로그인 2 → 4회 · 재시작마다).
 *    이제 중앙은 처음 실어 보낸 프로세스와 표지가 다르면 그 요청을 지운다(focusmon/store.js pendingEdgeRetries). 표지를 싣지 않으면 중앙은 이 엣지를 옛 판으로 다룬다
 *    (다시 보내지 않는다) — **칸을 빼거나 동기화마다 새로 만들지 말 것**(매번 다르면 유실된 응답의 요청을 다시 받지 못한다 — 시험 고정).
 */
export const RETRY_PER_SYNC = 50;    // 한 응답에서 받는 ‘다시 연결’ 수(중앙이 읽는 알림 상한 central/focusMonEdge.js RETRY_ACK_MAX 는 이보다 크다 — 시험 대조)
const RQ_RE = /^[a-f0-9]{12}$/;      // 중앙이 만든 꼴(focusmon/store.js EDGE_RETRY_RQ_RE)만 기억 · 알린다
const retrySeen = new Map(); // 대상 id → 받은 표지(rq)
const newRetryBoot = () => crypto.randomBytes(6).toString('hex');   // 꼴은 focusmon/store.js EDGE_RETRY_BOOT_RE(시험 대조)
let retryBoot = newRetryBoot();   // 이 프로세스의 표지 — 다시 시작하면 바뀐다(시험은 _resetForTest 로 ‘다시 시작’ 을 흉내 낸다)

/** 중앙이 보낸 ‘다시 연결’ 하나 — 문에 걸리면 미룬다. @returns {boolean} 지금 했는가 */
function applyRetry(id, target, now) {
  // 기다리던 것의 접속처가 이번 요청과 다르면 예전 것은(묶어 둔 시험까지) 버린다 — 고치기 전 접속처로 로그인하지 않는다(반증 F1 · R1b)
  const prev = retryWait.get(id) || null;
  const keep = prev && sameEp(prev.target, target) ? prev : null;
  if (prev && !keep) retryWait.delete(id);
  let r = null;
  try { r = runner.retry(id, target); } catch { r = null; }
  if (r && r.ok === false && r.code === 'too-soon') {
    if (!target) return false;   // 접속 정보 없이 온 요청(retryTargets 를 모르는 옛 중앙) — 확인받을 접속처가 없어 미루지 않는다(예전처럼 사라진다)
    if (!keep && retryWait.size >= RETRY_DEFER_MAX) {
      retryDropped += 1;
      if (_log('retry-full', String(retryDropped))) console.warn(`[focusmon-edge] 미뤄 둔 ‘다시 연결’ 이 ${RETRY_DEFER_MAX}건이라 더 받지 못했습니다 — 60초 뒤 다시 누르세요`);
      return false;
    }
    retryWait.set(id, { target, at: now, dueAt: now + deferWaitMs(r.waitMs), until: now + RETRY_DEFER_TTL_MS, test: keep?.test || null });
    return false;
  }
  // 지금 했다 — 기다리던 것은 끝났다. 묶어 둔 시험이 있으면 정지가 풀린 지금 한다(이번 동기화에 같은 시험이 또 왔으면 아래 반복문이 겹침으로 건너뛴다)
  const held = keep?.test || null;
  retryWait.delete(id);
  if (r && r.ok === true && held && !testsInFlight.has(id) && testsInFlight.size < EDGE_TEST_CONCURRENCY) startTest(id, heldTestFor(target, held));
  return true;
}

/** 연결 시험 하나를 띄운다(동시 상한 · 겹침 검사는 부르는 쪽). */
function startTest(id, { host, port, username, tep }) {
  testsInFlight.add(id);
  runner.test({ id, host, port, username })
    .then((result) => {
      // 미뤄 둔 ‘다시 연결’ 이 있는 대상의 ‘거부로 멈춤’ 은 올리지 않는다 — 정지를 푼 뒤(runDueRetries) 한 번 시험해 그 결과를 올린다
      //   같은 접속처일 때만 묶는다 · 묶는 것은 ‘시험 필요’ 표지(tep)뿐이다 — 접속처 사본을 들지 않는다(반증 F1: 다시 시험할 곳은 그때 확인받은 접속처다)
      const w = retryWait.get(id);
      if (w && result && result.kind === 'auth-stopped' && sameEp(w.target, { host, port, username })) { w.test = { tep }; return; }
      testResults.push(tep ? { id, result, ep: tep } : { id, result }); schedule(0);
    })
    .catch(() => {})
    .finally(() => { testsInFlight.delete(id); });
}

/** 시한이 지난 미룸을 버린다(동기화가 실패해도 — finally). */
function expireRetryWait(now = Date.now()) {
  let n = 0;
  // 시한은 양쪽으로 본다 — 만든 시각보다 앞이면 벽시계가 뒤로 간 것이다(한쪽 비교면 역행한 만큼 묵었다가 몇 시간 전의 클릭을 그제야 실행한다)
  for (const [id, w] of retryWait) if (now >= w.until || now < w.at) { retryWait.delete(id); n += 1; }
  retryDropped += n;
  // 버릴 때마다 남긴다 — 누적 수를 표지로(같은 건수가 10분 안에 또 나와도 조용히 넘기지 않는다 · 사람이 누른 만큼만 생긴다)
  //   까닭을 하나로 단정하지 않는다(반증 2회차 C4 — 시계가 뒤로 가서 버린 것도 ‘시한 안에 하지 못해’ 라고 했다)
  if (n && _log('retry-expired', String(retryDropped))) console.warn(`[focusmon-edge] 미뤄 둔 ‘다시 연결’ ${n}건을 버렸습니다 — 시한(${RETRY_DEFER_TTL_MS / 1000}초)이 지났거나 이 노드의 시계가 뒤로 갔습니다. 필요하면 화면에서 다시 누르세요`);
  return n;
}

/** 중앙 응답의 retryHold(기다리는 id 의 지금 접속처) → Map. 칸이 없으면(옛 중앙) null — 그때는 미룸을 실행하지 않는다. */
function holdMapOf(list) {
  if (!Array.isArray(list)) return null;
  const m = new Map();
  for (const t of list.slice(0, RETRY_DEFER_MAX)) {
    if (!t || typeof t !== 'object' || typeof t.id !== 'string' || typeof t.host !== 'string' || typeof t.username !== 'string') continue;
    m.set(t.id, { id: t.id, host: t.host, port: Number(t.port) || 22, username: t.username });
  }
  return m;
}

/**
 * 문이 열린 미룸을 한다 — **성공한 동기화 안에서 · 이번에 받은 시험보다 먼저**(시험이 먼저 돌면 ‘거부로 멈춤’ 을 받은 뒤에 정지가 풀린다).
 * @param {number} now
 * @param {null|Map<string, {host:string, port:number, username:string}>} hold 중앙이 이번 응답에서 확인해 준 지금 접속처(holdMapOf) · null = 옛 중앙
 * @param {Set<string>} asked 이번 본문의 retryWait 에 실어 확인을 청한 id — 그 밖(이번 동기화에 새로 미룬 것)은 다음 동기화에 확인받는다
 */
function runDueRetries(now, hold, asked) {
  expireRetryWait(now);
  let gone = 0;
  for (const [id, w] of retryWait) {
    if (!asked || !asked.has(id)) continue;
    const cur = hold ? hold.get(id) || null : null;
    // 중앙이 지금 접속처를 확인해 주지 않았다(옛 중앙 · 대상 삭제 · 다른 노드로 옮김) 또는 접속처가 바뀌었다 — 예전 접속처에 대한 요청이다
    if (!cur || !sameEp(cur, w.target)) { retryWait.delete(id); gone += 1; continue; }
    if (now < w.dueAt) continue;
    const held = w.test || null;
    const startHeld = () => { if (held && !testsInFlight.has(id) && testsInFlight.size < EDGE_TEST_CONCURRENCY) startTest(id, heldTestFor(cur, held)); };
    // 할 일이 남아 있지 않다(정상 수집 중 · 풀 정지 없음) — 멀쩡한 세션을 끊고 다시 로그인하지 않는다(반증 F3). 묶어 둔 시험만 한다
    let need = true;
    try { need = runner.retryNeeded(id, cur) !== false; } catch { need = true; }
    if (!need) { retryWait.delete(id); startHeld(); continue; }
    let r = null;
    try { r = runner.retry(id, cur); } catch { r = null; }
    if (r && r.ok === false && r.code === 'too-soon') { w.dueAt = now + deferWaitMs(r.waitMs); continue; }
    retryWait.delete(id);
    startHeld();
  }
  if (gone) {
    retryDropped += gone;
    if (_log('retry-gone', String(retryDropped))) console.warn(`[focusmon-edge] 미뤄 둔 ‘다시 연결’ ${gone}건을 버렸습니다 — 중앙이 그 접속처를 확인해 주지 않았습니다(대상 삭제 · 접속처 변경 · 다른 노드로 옮김 · 옛 판 중앙). 필요하면 화면에서 다시 누르세요`);
  }
}

export async function syncOnce(now = Date.now()) {
  if (!config.agent.centralUrl || !config.agent.centralToken) return null;
  if (running) return null;
  if (now < unsupportedUntil) {
    // 중앙이 이 기능을 모른다(404) — 그래도 보류 시한은 지킨다. 예전에는 이 이른 return 이 아래 finally 의 정리를 건너뛰어
    // 수집기가 중앙 연락 없이 최대 1시간 대상 SSH 를 붙잡았다(반증 7번).
    expireIfStale();
    expireRetryWait(now); // 미룸의 시한도 지킨다 — 이 이른 return 은 finally 를 타지 않는다(안 보면 지난 미룸이 최대 1시간 상태 · 본문의 ‘기다리는 수’ 로 남는다)
    schedule(nextDelayMs({ active: false, idleHintMs: null })); return null;
  }
  running = true;
  const t0 = Date.now();
  const sendS = samples.slice(); const sendP = procs.slice(); const sendT = testResults.slice(0, TEST_RESULTS_PER_SYNC);
  const sendL = loads; loads = {}; let sentOk = false; // v2.983 — 실패하면 finally 에서 되돌린다(그사이 새 창이 왔으면 새 것이 이긴다)
  let sentAudit = []; let failStatus = 0; let askedWait = [];
  try {
    const keyView = focusKeys.publicKeyView();
    const sendA = auditResultsToSend();
    auditSkipNext = false; // 한 번만 건너뛴다
    sentAudit = sendA;
    const auditActive = [...auditRunner.list(), ...installRunner.list(), ...prepRunner.list(), ...uninstallRunner.list(), ...unprepRunner.list()].map((j) => ({ runId: j.runId, state: j.state, phase: j.phase || null })).concat(auditResults.map((r) => ({ runId: r.runId, state: 'sending', phase: null })));
    const cred = credReport(); const credPrep = cred ? credPrepReport() : null;
    // v3.17.0 반증 S1: 설치를 돌릴 줄 아는 엣지라고 **매 동기화** 알린다(caps) — 중앙은 이번 본문에 이 표시가 있을 때만 설치 작업을 내려보낸다
    //   (설치 계정 보고가 10분 안에 있었다는 것만으로는 그사이 옛 판으로 내려간 엣지를 가르지 못한다)
    const auditBody = { audit: { active: auditActive, results: sendA.map((r) => ({ runId: r.runId, result: r.result })), caps: [...EDGE_AUDIT_CAPS], ...(cred ? { cred } : {}), ...(credPrep ? { credPrep } : {}) } };
    // v3.122.1 반증 F1: 기다리는 ‘다시 연결’ 의 id — 중앙이 지금 접속처를 retryHold 로 답한다(없으면 싣지 않는다)
    askedWait = [...retryWait.keys()];
    // v3.122.1 반증 3회차: 받은 ‘다시 연결’ 의 표지 — 비어 있어도 싣는다(중앙이 이 칸을 보고 ‘받았다고 알릴 줄 아는 엣지’ 로 다룬다)
    const sentAck = new Map(retrySeen);
    const body = JSON.stringify({ v: 1, version: currentVersion(), sentAt: Date.now(), key: keyView, samples: sendS, procs: sendP, status: statuses, tests: sendT, load: sendL, diag: diagBody(), ...auditBody, bench: edgeBench.body(), ...(askedWait.length ? { retryWait: askedWait } : {}), retryAck: Object.fromEntries(sentAck), retryBoot });
    let payload = body; let hdrs = { 'Content-Type': 'application/json' };
    try { payload = await gzipAsync(Buffer.from(body)); hdrs = { ...hdrs, 'Content-Encoding': 'gzip' }; } catch { /* 원문 */ }
    txBytes += payload.length;
    const r = await resilientFetch(withAgentQuery(`${config.agent.centralUrl}/api/central/focus-mon/sync`, config.agent.name), {
      method: 'POST', headers: { ...hdrs, ...agentHeaders(config.agent.name), 'X-Central-Token': config.agent.centralToken },
      body: payload, timeoutMs: 20_000, retries: 0,
    });
    if (r.status === 404) {
      const c = await classifyCentral404(r);
      if (c.kind === 'no-endpoint') unsupportedUntil = Date.now() + 3_600_000;
      _last = { at: Date.now(), ok: false, status: 404, kind: c.kind, reason: c.reason }; noteFail(`HTTP 404 — ${c.reason}`);
      if (_log('sync', `404 ${c.kind}`)) console.warn(`[focusmon-edge] 중앙 동기화 실패: ${c.reason}`);
      return _last;
    }
    let data = null; try { data = await r.json(); } catch { data = null; }
    if (!r.ok || !data || data.ok !== true) {
      failStatus = r.status;
      _last = { at: Date.now(), ok: false, status: r.status, reason: String(data?.reason || '').slice(0, 200) }; noteFail(`HTTP ${r.status}${_last.reason ? ` — ${_last.reason}` : ''}`);
      if (_log('sync', `${r.status} ${_last.reason}`)) console.warn(`[focusmon-edge] 중앙 동기화 실패: HTTP ${r.status}${_last.reason ? ` — ${_last.reason}` : ''}`);
      return _last;
    }
    // 보낸 것만 지운다(보내는 동안 새로 쌓인 것은 남긴다). 전체 점검 15회차(A-2): 개수가 아니라 원소로 — 기다리는 동안 trim 이 보낸 앞쪽을 이미 지웠으면
    //   splice(0, 보낸 개수)가 보내지 않은 새 표본까지 지웠다(고RTT · 버퍼 상한 · 중앙이 끊겼다 돌아온 직후)
    dropSent(samples, sendS); dropSent(procs, sendP); testResults = testResults.slice(sendT.length);
    sentOk = true;
    validUntil = Date.now() + Math.min(60_000, Math.max(5_000, Number(data.validUntil) - Number(data.now) || 30_000));
    const targets = Array.isArray(data.targets) ? data.targets.slice(0, KNOWN_MAX) : [];
    lastTargets = targets.length;
    lastRttMs = Date.now() - t0; fails = 0;
    idleHintMs = Number.isFinite(Number(data.idleMs)) && Number(data.idleMs) > 0 ? Number(data.idleMs) : null;
    if (data.ensureKey === true) { try { focusKeys.ensureKey(); } catch (e) { if (_log('key', e.message)) console.warn(`[focusmon-edge] SSH 키를 만들지 못했습니다: ${e.message}`); } }
    runner.reconcile(targets.map((t) => ({ id: String(t.id), host: String(t.host), port: Number(t.port) || 22, username: String(t.username), interval: Number(t.interval) || 2, procEvery: Number(t.procEvery) || 5, ep: epOf(t.ep, 16) })));
    const byId = new Map(targets.map((t) => [String(t.id), { id: String(t.id), host: String(t.host), port: Number(t.port) || 22, username: String(t.username) }]));
    // v2.978: 중앙이 retryTargets(접속 정보)를 주면 수집 중이 아닌 대상도 정지를 푼다 — 이어 오는 시험(tests)이 한 번 접속한다(retries 를 tests 보다 먼저 처리).
    for (const t of Array.isArray(data.retryTargets) ? data.retryTargets.slice(0, RETRY_PER_SYNC) : []) {
      if (t && typeof t === 'object' && !byId.has(String(t.id))) byId.set(String(t.id), { id: String(t.id), host: String(t.host), port: Number(t.port) || 22, username: String(t.username) });
    }
    // v3.122.1: 60초 문에 걸린 요청은 버리지 않고 미룬다(예전에는 반환값을 버렸다) · 문이 열린 미룸은 이번 시험보다 먼저 한다
    //   기다리던 미룸은 중앙이 이번 응답(retryHold)에서 접속처를 확인해 준 것만 — 새 요청(retries)을 먼저 받아 접속처가 바뀐 것을 거른다
    const nowR = Date.now();
    // 받았다고 알릴 표지(rq) — 중앙이 retryTargets 에 실었을 때만(옛 판 중앙은 없다 → 예전처럼 받는 대로 한다)
    const rqOf = new Map();
    for (const t of Array.isArray(data.retryTargets) ? data.retryTargets.slice(0, RETRY_PER_SYNC) : []) {
      if (t && typeof t === 'object' && typeof t.rq === 'string' && RQ_RE.test(t.rq)) rqOf.set(String(t.id), t.rq);
    }
    for (const id of Array.isArray(data.retries) ? data.retries.slice(0, RETRY_PER_SYNC) : []) {
      const k = String(id); const rq = rqOf.get(k);
      // 이미 받아서 한(또는 미뤄 둔) 요청이다 — 중앙이 알림을 받지 못해 다시 보냈다. 두 번 하지 않고, 받았다는 알림만 다음 본문에 다시 싣는다
      if (rq && retrySeen.get(k) === rq) continue;
      applyRetry(k, byId.get(k) || null, nowR);
      if (rq) retrySeen.set(k, rq);
    }
    // 이번 본문에 실어 알린 표지 가운데 응답에 다시 오지 않은 것은 중앙이 지웠다 — 잊는다(같은 대상의 새 요청은 표지가 달라 남는다)
    for (const [id, rq] of sentAck) if (retrySeen.get(id) === rq && rqOf.get(id) !== rq) retrySeen.delete(id);
    runDueRetries(nowR, holdMapOf(data.retryHold), new Set(askedWait));
    for (const t of Array.isArray(data.tests) ? data.tests.slice(0, 20) : []) {
      const id = String(t.id);
      if (testsInFlight.has(id)) continue;
      if (testsInFlight.size >= EDGE_TEST_CONCURRENCY) break; // 동시 상한(반증 1) — 중앙은 diag.testsBusy 로 덜 보낸다. 넘친 것은 중앙이 60초 뒤 다시 배달
      // 시험한 접속처 표지(tep — 중앙이 준 값 그대로 돌려준다 — 그 사이 접속처를 고쳤으면 중앙이 버린다)
      startTest(id, { host: String(t.host), port: Number(t.port) || 22, username: String(t.username), tep: epOf(t.ep, 12) });
    }
    // v3.11.0 디스크 점검 — 받은 결과는 지우고(ack) 새 작업을 줄에 세운다(같은 작업 · 결과가 아직 남은 작업은 건너뛴다)
    const au = data.audit && typeof data.audit === 'object' ? data.audit : null;
    if (au) {
      const acked = new Set((Array.isArray(au.ack) ? au.ack : []).map(String));
      if (acked.size) auditResults = auditResults.filter((r) => !acked.has(r.runId));
      // 중앙이 모르는 작업(접속처 변경 · 대상 삭제) — 줄에서 기다리는 것은 뺀다(도는 중인 것은 끝까지 — 결과는 중앙이 버린다)
      for (const id of Array.isArray(au.cancel) ? au.cancel.slice(0, 50) : []) { auditRunner.cancel(String(id)); installRunner.cancel(String(id)); prepRunner.cancel(String(id)); uninstallRunner.cancel(String(id)); unprepRunner.cancel(String(id)); }
      // v3.17.0: 맡은 서버 목록(설치 계정 상태를 알려 주려고) — 받으면 다음 동기화에 바로 보고한다
      if (Array.isArray(au.known)) { knownTargets = au.known.slice(0, KNOWN_MAX).filter((t) => t && typeof t.id === 'string').map((t) => ({ id: String(t.id), name: String(t.name || ''), host: String(t.host || ''), port: Number(t.port) || 22, username: typeof t.username === 'string' ? t.username : null })); credDueAt = 0; }
      for (const j of Array.isArray(au.jobs) ? au.jobs.slice(0, 20) : []) {
        if (!j || typeof j.runId !== 'string' || auditRunner.has(j.runId) || installRunner.has(j.runId) || prepRunner.has(j.runId) || uninstallRunner.has(j.runId) || unprepRunner.has(j.runId) || auditResults.some((r) => r.runId === j.runId)) continue;
        const ex = j.expect && typeof j.expect === 'object' ? j.expect : {};
        // 기대 판본 · 후보 디렉터리 · 설치 값은 글자 모양만 맞춰 넘긴다 — 디렉터리 검사(bundle.dirIssue)는 runner · install 이 다시 한다
        const expect = { program: String(ex.program || ''), wrapper: String(ex.wrapper || ''),
          ...(Array.isArray(ex.cands) ? { cands: ex.cands.slice(0, 3).map((d) => (typeof d === 'string' ? d : '')) } : {}),
          ...(ex.wrappers && typeof ex.wrappers === 'object' && !Array.isArray(ex.wrappers) ? { wrappers: Object.fromEntries(Object.entries(ex.wrappers).slice(0, 3).map(([k, v]) => [String(k), String(v)])) } : {}),
          ...(j.mode === 'install' || j.mode === 'prep' || j.mode === 'uninstall' ? { dir: typeof ex.dir === 'string' ? ex.dir : '', oldDirs: Array.isArray(ex.oldDirs) ? ex.oldDirs.slice(0, 3).map((d) => (typeof d === 'string' ? d : '')) : [], pick: typeof ex.pick === 'string' ? ex.pick : null } : {}),
          // v3.18.0 접속 준비 — 참거짓 · 정해 둔 값만(중앙이 보낸 법인 목록은 쓰지 않는다 — 엣지 스냅샷 vCenter)
          ...(j.mode === 'prep' ? { from: ex.from === true, age: ex.age === 'default' ? 'default' : 'never', audit: ex.audit === true } : {}),
          ...(j.mode === 'unprep' ? { removeAccount: ex.removeAccount === true, pick: typeof ex.pick === 'string' ? ex.pick : null } : {}) };
        const tgt = { id: String(j.id), name: String(j.name || ''), host: String(j.host), port: Number(j.port) || 22, username: String(j.username) };
        // v3.54.0 ④: root 작업은 맡은 서버 목록에 같은 접속처로 있을 때만 — 아니면 돌리지 않고 결과로 알린다(중앙이 'not-mine' 으로 적는다)
        if ((j.mode === 'install' || j.mode === 'prep' || j.mode === 'uninstall' || j.mode === 'unprep') && !jobTargetKnown(tgt)) {
          queueAuditResult(j.runId, { mode: j.mode, ...(j.mode === 'install' ? { install: { code: 'not-mine', step: 0 } } : j.mode === 'uninstall' ? { uninstall: { code: 'not-mine', step: 0 } } : j.mode === 'unprep' ? { unprep: { code: 'not-mine', step: 0 } } : { prep: { code: 'not-mine', step: 0 } }), ok: false, kind: 'not-ready', ready: [], out: [], outBytes: 0, truncated: false, code: null, stderr: '', ms: 0, error: '이 엣지가 맡은 서버 목록에 없는 대상이라 돌리지 않았습니다.' });
          continue;
        }
        const sub = j.mode === 'install'
          ? installRunner.submit({ runId: j.runId, mode: 'install', target: tgt, expect })
          : j.mode === 'prep'
            ? prepRunner.submit({ runId: j.runId, mode: 'prep', target: tgt, expect })
            : j.mode === 'uninstall'
              ? uninstallRunner.submit({ runId: j.runId, mode: 'uninstall', target: tgt, expect })
              : j.mode === 'unprep'
                ? unprepRunner.submit({ runId: j.runId, mode: 'unprep', target: tgt, expect })
                : auditRunner.submit({ runId: j.runId, mode: j.mode === 'check' ? 'check' : 'run', target: tgt, expect });
        // 받지 못한 작업은 결과로 알린다(반증 F3 — 예전에는 소리 없이 버려 중앙이 3번 다시 보낸 뒤 'lost' 로 지웠다)
        if (!sub.ok) queueAuditResult(j.runId, { mode: j.mode === 'check' ? 'check' : j.mode === 'install' ? 'install' : j.mode === 'prep' ? 'prep' : j.mode === 'uninstall' ? 'uninstall' : j.mode === 'unprep' ? 'unprep' : 'run', ...(j.mode === 'install' ? { install: { code: 'unreachable', step: 0 } } : {}),
          ...(j.mode === 'unprep' ? { unprep: { code: sub.code === 'queue-full' ? 'queue-full' : 'busy', step: 0 } } : {}),
          ...(j.mode === 'uninstall' ? { uninstall: { code: sub.code === 'queue-full' ? 'queue-full' : 'busy', step: 0 } } : {}), ...(j.mode === 'prep' ? { prep: { code: sub.code === 'queue-full' ? 'queue-full' : 'busy', step: 0 } } : {}), ok: false, kind: sub.code === 'queue-full' ? 'queue-full' : 'busy', ready: [], out: [], outBytes: 0, truncated: false, code: null, stderr: '', ms: 0, error: sub.code === 'queue-full' ? '엣지 점검 대기열이 가득 찼습니다.' : '이 엣지에서 같은 서버의 이전 점검 작업이 아직 끝나지 않았습니다.' });
      }
    }
    edgeBench.apply(data.bench); // 맡은 서버 목록(audit.known)을 받은 뒤 — 설치 작업이 그 목록을 본다
    _last = { at: Date.now(), ok: true, ms: Date.now() - t0, sent: sendS.length, targets: lastTargets, note: lastTargets ? '' : '수집할 대상이 없습니다.' };
    return _last;
  } catch (e) {
    _last = { at: Date.now(), ok: false, status: 0, reason: String(e?.message || e).slice(0, 200) }; noteFail(_last.reason);
    if (_log('sync', _last.reason)) console.warn(`[focusmon-edge] 중앙 동기화 실패: ${_last.reason}`);
    return _last;
  } finally {
    if (!sentOk) { loads = { ...sendL, ...loads }; auditSendFailed(sentAudit, failStatus); edgeBench.failed(failStatus); } else expireAuditResults();
    running = false;
    expireIfStale();
    expireRetryWait(); // v3.122.1 미뤄 둔 ‘다시 연결’ 의 시한(동기화가 실패해도 본다)
    const active = retryWait.size > 0 || lastTargets > 0 || wakeAsked || edgeBench.size() > 0 || auditRunner.size() > 0 || installRunner.size() > 0 || prepRunner.size() > 0 || uninstallRunner.size() > 0 || unprepRunner.size() > 0 || auditResults.length > 0;
    wakeAsked = false;
    lastNextMs = nextDelayMs({ active, idleHintMs });
    schedule(lastNextMs);
  }
}

export function startFocusMonWorker() {
  if (!config.agent.centralUrl) return;
  schedule(5_000);
  console.log(`[focusmon-edge] started (central=${config.agent.centralUrl})`);
}

export function stopFocusMonWorker() { clearTimeout(timer); clearInterval(nodeTimer); nodeTimer = null; try { nodeSampler?.stop(); } catch { /* */ } nodeSampler = null; runner.stopAll(); }
/** v2.983 시험용 — 수집 부하 창을 넣는다(실수집 없이 동기화 본문을 시험). */
export function _putLoadForTest(id, l) { loads[id] = l; }
export function _bufForTest() { return { samples: samples.slice(), procs: procs.slice(), statuses: { ...statuses }, tests: testResults.slice() }; }
export function _loadsForTest() { return { ...loads }; }
/** 시험 전용 — 미룸 경로를 시각 · 접속처를 정해 직접 부른다(test/focusMonLogin31221). */
export const _retryForTest = { applyRetry, runDueRetries, expireRetryWait, startTest, holdMapOf };
export function _retryWaitForTest() { return [...retryWait.entries()].map(([id, w]) => ({ id, ...w })); }
export function _retrySeenForTest() { return [...retrySeen].map(([id, rq]) => ({ id, rq })); }
export function _retryBootForTest() { return retryBoot; }
export function _resetForTest() { _log = newLog(); retryWait.clear(); retrySeen.clear(); retryBoot = newRetryBoot(); retryDropped = 0; lastNextMs = null; auditResults = []; auditDropped = 0; loads = {}; txBytes = 0; nodeLast = null; nodePrevTx = null; testsInFlight.clear(); samples.length = 0; procs.length = 0; testResults = []; statuses = {}; validUntil = 0; unsupportedUntil = 0; lastTargets = 0; _last = null; dropped = 0; running = false; idleHintMs = null; fails = 0; lastRttMs = null; lastError = ''; lastErrorAt = 0; runner.stopAll(); }
export const _runnerForTest = runner;
/** 동기화가 진행 중인가 — 시험이 워커가 스스로 건 동기화(결과가 생기면 곧바로 — schedule(0))와 겹치지 않게 기다릴 때 쓴다(겹치면 syncOnce 는 null). */
export const _syncingForTest = () => running;

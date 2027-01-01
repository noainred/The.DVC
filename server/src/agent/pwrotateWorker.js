/**
 * 관리자 비밀번호 일괄 변경 — 법인 엣지 워커(v3.92). CENTRAL_URL 이 설정된 엣지에서 돈다(선례 agent/bareosOpWorker.js).
 *  1) 중앙에서 자기 몫 묶음을 인출(`GET /api/central/pwrotate-ops` — 개별 토큰 전용 · 한 번에 하나). 질의에 이 엣지의 사정을 싣는다(`claimQuery` — 회선 보호 `tls` · 비밀 저장 방식 `enc` · v3.141)
 *  2) **이 법인 안에서** 서버에 접속해 점검 · 변경 · 검증(pwrotate/exec.js — 중앙 직접 실행과 같은 코드) 또는 AD 컴퓨터 목록 읽기
 *  3) 결과를 회신(`POST /api/central/pwrotate-result`) — 값 없이 상태 · 지문만
 *
 * 규약(되돌리지 말 것 — server/src/pwrotate/CLAUDE.md)
 *  · 묶음의 비밀(기존 후보 값 · 새 값 · AD 읽기 계정 비밀번호)은 **이 실행의 메모리에서만** 쓴다. 파일 · 로그 · 상태 · 회신에 싣지 않는다.
 *  · 시한은 중앙이 준 남은 시간(ttlMs)을 받은 시각에 더한다(엣지 시계와 무관). 지났으면 시작하지 않는다.
 *  · **묶음을 다시 실행하지 않는다**(이중 변경 금지). 다시 보내는 것은 **회신뿐**이다(v3.141 — `postResult`): 일시 거절 · 망 오류면 간격을 늘리며(1초에서 두 배씩 · 상한 15초 ·
 *    `Retry-After` 가 있으면 그만큼) **중앙이 그 묶음을 닫기 조금 전까지** 보낸다. 예전에는 곧바로 한 번 더 보내고 끝나 중앙이 5초만 바빠도(503) 묶음 전체가 '결과 모름' 이 됐다.
 *    그래도 닿지 않으면 중앙은 '변경 보냄 · 결과 모름' 으로 남기고 검증이 확정한다.
 *    산수(시험이 고정): REPLY_GRACE_MS + max(FETCH_TIMEOUT_MS, START_TIMEOUT_MS) < edgeOps MARGIN_MS — 이 엣지는 승인(옛 중앙은 인출) 응답을 **받은** 때부터 세고 중앙은 **내준** 때부터 센다.
 *  · **시한 신호를 무시하는 통로**(v3.141): 실행 시한 + RUN_OVERRUN_MS 에도 끝나지 않으면 '실행 오류'(고정 문구)로 회신하고 풀려난다(예전에는 재시작할 때까지 `busy` 로 남아 다음 묶음을 받지 못했다).
 *    뒤늦게 끝난 실행의 결과는 버린다 — 회신하지 않고 이 엣지의 등록부도 바꾸지 않는다. RUN_OVERRUN_MS < REPLY_GRACE_MS(그 회신도 중앙이 닫기 전에 다시 보낼 틈이 있다).
 *  · 한 번에 한 묶음만(계정 잠금 · 부하). 인출 재진입 가드.
 *  · **시작 확인(v3.118)**: 인출에 `?startAck=1` 을 붙여 '시작 확인을 안다' 고 밝힌다. 중앙이 묶음에 `needStart: true` 를 실었으면
 *    `POST /api/central/pwrotate-start` 로 시작을 알리고 **승인 응답(`go: true`)을 받은 뒤에만 실행한다**.
 *    시작 요청에는 묶음마다 새로 만든 **무작위 표(nonce)** 를 싣고, 답을 듣지 못했으면(닿지 않음 · 시한 초과 · 일시 거절 · 읽지 못한 응답) **같은 표로** 두 번까지 더 묻는다(v3.141 — `START_GAPS_MS`).
 *    중앙은 같은 표에만 같은 승인을 다시 준다(edgeOps 머리말 '표'). 여러 번 물으면 합이 START_MS 를 넘을 수 있지만 안전하다: 앞 요청이 닿았으면 이미 승인된 묶음이라 시작 시한과 무관하고(남은 실행
 *    시한만 받는다), 닿지 않았는데 START_MS 가 지났으면 중앙이 묶음을 닫은 뒤라 409 다. 승인을 한 번 읽으면 더 묻지 않고 그 자리에서 한 번 실행한다.
 *    끝내 승인을 읽지 못하면(거절 · 답 없음 — 표를 모르는 옛 중앙에서는 다시 물은 요청이 409 다) 실행하지 않고 받은 비밀을 버린다. 403(내 묶음이 아니다)이 아니면 '시작하지 않았다'(`notStarted`)를
 *    회신해 중앙이 회신 시한을 기다리지 않게 한다 — 409 도 회신한다(v3.141 · 이미 닫힌 묶음이면 중앙이 버린다)
 *    (승인 응답이 유실됐다면 중앙은 '시작함' 으로 안다 — 그때 이 회신을 받은 중앙은 변경 묶음이면 대기로 되돌리지 않고 '결과 모름' 으로 남겨 검증이 확정하게 한다
 *     (v3.118 점검 한계11 — 승인이 나간 뒤의 일은 이 엣지의 말뿐이다). 이 회신도 유실되면 중앙은 회신 시한 뒤 '결과 모름' 으로 남긴다. 서버에는 아무것도 보내지 않았다).
 *    `needStart` 가 없는 묶음(옛 중앙)은 예전 그대로 곧바로 실행한다 — 시작 라우트가 없는 중앙에 시작 요청을 보내지 않는다.
 *    실행 시한은 승인 응답의 `ttlMs` 를 승인받은 시각에 더한다(중앙의 회신 시한이 승인한 때부터 흐른다).
 *    산수(pwrotate/edgeOps.js START_MS · 시험이 고정): FETCH_TIMEOUT_MS + START_TIMEOUT_MS < START_MS.
 *  · **데모(mock)로 도는 엣지는 일을 받지 않는다**(v3.141 반증 D-13): 통로가 가짜라, 서버에 접속하지 않은 '성공' 이 중앙의 원장에 '검증됨' 으로 남았다. 인출 때 `demo=1` 로 알리고(중앙은 내주지 않는다),
 *    그래도 묶음이 오면(이 표지를 모르는 옛 중앙) 실행하지 않고 '시작하지 않았다' 고 회신한다. 모드는 인출할 때 한 번 정하고 그 묶음이 끝날 때까지 같다(pwrotate/demoMode.js).
 *  · **자기 등록부의 저장 계정 갱신**(v3.94): 검증된(changed) 계정에 한해, 이 묶음에서 이미 받은 새 값으로 이 엣지 등록부의 같은 주소 항목을 갱신한다
 *    (pwrotate/credsync.js syncEdgeStored — 중앙과 같은 판정 함수 · 그 등록부의 기존 저장 함수로만). 중앙이 `args.credSync === true` 로 알린 묶음만 한다.
 *    중앙에는 수 · 사유 코드만 올린다(값 · 서버 이름 없음). 갱신이 던져도 실행 결과 회신은 그대로 간다.
 *  · **공통 계정으로 붙는 서버에 이 서버만의 비밀번호를 먼저 둔다**(`args.split` — pwrotate/splitShared.js): 변경 묶음은 시작 승인을 받기 **전에** 이 엣지 등록부에서 공통 비밀번호로 붙는 서버마다 줄을 하나 두고
 *    (접속은 그대로다), 두지 못하면 실행하지 않는다. 시작하지 않았거나 비밀번호가 바뀌지 않은 것이 분명한 서버의 줄은 지운다. 이 규칙을 아는 엣지임을 인출의 `split=1` 로 밝힌다(모르는 옛 엣지에는 중앙이 내주지 않는다).
 *  · 회신은 gzip(AD 목록 2만 대는 수 MB) — 중앙은 BIG_JSON 등록(index.js) · 413 은 상태 · 콘솔에 남긴다.
 *  · 무음 실패 금지: `_last` + 콘솔(같은 사유 10분에 1줄) + edgelog/spec.js 등재.
 */
import crypto from 'node:crypto';
import { gzip } from 'node:zlib';
import { noteEdgeJobStart, noteEdgeJobEnd } from '../pwrotate/inflight.js';
import { demoChannelsInUse, demoNow, inMode } from '../pwrotate/demoMode.js';
import { promisify } from 'node:util';
import { config, clampIntervalMs, MAX_TIMER_MS } from '../config.js';
import { createChangeLogger } from '../util/logThrottle.js';
import { resilientFetch, retryDelayMs, abortableSleep } from '../util/resilientFetch.js';
import { readJsonCapped } from '../util/readCapped.js';
import { centralUrlTransport } from '../collector/transportPolicy.js';
import { secretsPolicyCached } from '../security/secretVault.js';
import { agentHeaders, withAgentQuery } from './agentNameCarry.js';

const gzipAsync = promisify(gzip);
/** 인출 · 시작 요청의 시한 — 합이 중앙의 시작 확인 시한(edgeOps START_MS)보다 짧아야 한다(시험이 고정). */
export const FETCH_TIMEOUT_MS = 15_000;
export const START_TIMEOUT_MS = 10_000;
/** 시작 요청의 답을 듣지 못했을 때 같은 표로 다시 묻기 전에 쉬는 시간 — 원소 수가 다시 묻는 횟수다. */
export const START_GAPS_MS = Object.freeze([1_000, 2_000]);
/** 회신 하나의 시한 · 다시 보내는 간격(1초에서 두 배씩 · 상한 15초) · 중앙이 `Retry-After` 로 알린 시간의 상한. */
export const REPLY_TIMEOUT_MS = 20_000;
export const REPLY_BASE_MS = 1_000;
const REPLY_GAP_MAX_MS = 15_000;
const RETRY_AFTER_MAX_MS = 30_000;
/** 실행 시한이 지난 뒤 이만큼까지 회신을 다시 보낸다 — 중앙이 묶음을 닫는 때(실행 시한 + edgeOps MARGIN_MS)보다 앞이다(머리말 산수). */
export const REPLY_GRACE_MS = 40_000;
/** 실행 시한 + 이만큼 지나도 끝나지 않은 실행은 포기한다(통로가 시한 신호를 무시한 경우). */
export const RUN_OVERRUN_MS = 30_000;
const OVERRUN_TEXT = '엣지 실행 오류(시한을 넘겨 끝나지 않음)';
const START_ACK_QUERY = '?startAck=1&split=1';
const POLL_MS = clampIntervalMs(Number(process.env.AGENT_PWROTATE_POLL_MS) || 10_000, 10_000, 2_000);
let timer = null;
let busy = false;
let _last = null;
let _lastError = null;
let _reply = null;             // 회신을 다시 보내는 동안만 — 상태에 보인다(값 없음)
let _sleep = abortableSleep;   // 다시 보내기 전에 쉬는 함수(시험이 시계를 넘기는 것으로 바꿔 끼운다)
const ERROR_KEEP_MS = 10 * 60_000;
const noteError = (msg) => { _lastError = { at: Date.now(), error: msg }; };
const _logChange = createChangeLogger({ windowMs: 10 * 60_000 });

/** 마지막 실행 결과 — edgelog/spec.js 가 화면에 싣는다. 비밀은 담지 않는다. */
export function pwrotateWorkerStatus() {
  const recentError = _lastError && Date.now() - _lastError.at < ERROR_KEEP_MS ? { lastError: _lastError } : {};
  return { pollMs: POLL_MS, ..._last, busy, ...(_reply ? { reply: { ..._reply } } : {}), ...recentError };
}

function headers() {
  return { 'Content-Type': 'application/json', ...agentHeaders(config.agent.name), ...(config.agent.centralToken ? { 'X-Central-Token': config.agent.centralToken } : {}) };
}

/**
 * 인출 질의 — 이 엣지가 아는 규칙의 표지(맨 앞 — 시작 확인 `startAck` · 공통 계정 나누기 `split`) + 이 엣지의 사정(v3.141). **아는 것만** 싣는다(모름을 0 으로 보내지 않는다).
 *  · tls: 중앙까지의 회선이 보호되는가 — 1(https · 루프백) · 0(그 밖의 http). 판정은 collector/transportPolicy.js 하나. 0 이면 중앙이 비밀번호가 실린 묶음을 내주지 않는다(edgeOps E7).
 *  · enc: 이 엣지의 비밀 저장 방식 — 1(암호화) · 0(평문). 정책을 못 읽었거나 잠겼으면 싣지 않는다. 중앙은 0(평문)인 엣지의 저장 계정을 새 값으로 갱신하지 않는다(credsync.js · 상태 화면에도 보인다).
 *  · demo: 데모(mock)로 도는가 — 1 이면 중앙이 아무 일도 맡기지 않는다(머리말).
 */
export function claimQuery(centralUrl, secretMode, demo = null) {
  const t = centralUrlTransport(centralUrl);
  const enc = secretMode === 'encrypted' ? '&enc=1' : secretMode === 'plain' ? '&enc=0' : '';
  return `${START_ACK_QUERY}${t.configured && t.scheme ? `&tls=${t.insecure ? 0 : 1}` : ''}${enc}${typeof demo === 'boolean' ? `&demo=${demo ? 1 : 0}` : ''}`;
}
/** 비밀 저장 정책의 지금 모드(읽기만 — 키를 만들지 않는다). 못 읽으면 null. */
const secretMode = () => { try { return secretsPolicyCached().mode; } catch { return null; } };

/**
 * 묶음 하나 실행 → 회신 본문. 던지지 않는다.
 * 실행이 시한 신호를 무시하고 끝나지 않으면 시한 + RUN_OVERRUN_MS 에 '실행 오류' 를 돌려주고 그 실행은 버린다(v3.141 — 뒤늦은 결과 · 등록부 갱신도 버린다).
 */
export async function runPwRotateJob(job, { receivedAt = Date.now(), _runBatch = null, _fetchComputers = null, _syncEdge = null, cut = null } = {}) {
  const ttl = Math.min(MAX_TIMER_MS - RUN_OVERRUN_MS, Math.max(0, Number(job.ttlMs) || 0));   // 타이머 상한 — 넘기면 setTimeout 이 1ms 로 바꿔 곧바로 '시한 넘김' 이 된다
  const deadlineAt = receivedAt + ttl;
  if (!ttl || Date.now() >= deadlineAt) return { ok: false, notStarted: true, reason: '요청 시한이 지나 시작하지 않았습니다' };
  const run = { dropped: false };
  const work = executeJob(job, { deadlineAt, run, cut, _runBatch, _fetchComputers, _syncEdge });
  let t = null;
  const overrun = new Promise((resolve) => { t = setTimeout(() => { run.dropped = true; resolve({ ok: false, reason: OVERRUN_TEXT }); }, deadlineAt + RUN_OVERRUN_MS - Date.now()); });
  work.then(() => { if (run.dropped) console.warn(`[pwrotate-edge] 시한을 넘겨 포기한 실행(${String(job.kind).slice(0, 16)})이 뒤늦게 끝났습니다 — 결과는 버렸습니다`); });
  try { return await Promise.race([work, overrun]); } finally { clearTimeout(t); }
}

/** 실제 실행(던지지 않는다). `run.dropped` 가 서면 이미 '실행 오류' 로 회신한 뒤다 — 더 하지 않는다. */
async function executeJob(job, { deadlineAt, run, cut, _runBatch, _fetchComputers, _syncEdge }) {
  const signal = AbortSignal.timeout(Math.max(1_000, deadlineAt - Date.now()));
  const args = job.args && typeof job.args === 'object' ? job.args : {};
  const secret = job.secretArgs && typeof job.secretArgs === 'object' ? job.secretArgs : {};
  try {
    if (job.kind === 'ad') {
      const fetchComputers = _fetchComputers || (await import('../pwrotate/ad.js')).fetchComputers;
      const c = args.cfg && typeof args.cfg === 'object' ? args.cfg : {};
      // v3.116 점검 C9: 중앙이 준 주소도 다시 본다 — ldaps:// 가 아니면 읽기 계정 비밀번호를 내보내지 않는다(조회 함수도 스스로 거절한다 — 이중)
      if (!/^ldaps:\/\//i.test(String(c.url || '').slice(0, 16))) return { ok: false, reason: 'AD 주소가 ldaps:// 가 아니어서 조회하지 않았습니다' };
      // 시한(v3.94): 예전에는 AD 조회에 signal 을 넘기지 않아 중앙이 준 시한이 지나도 읽기가 끝나지 않았다(그동안 이 엣지는 다른 묶음을 받지 못한다)
      return await fetchComputers({ url: String(c.url || ''), baseDn: String(c.baseDn || ''), bindDn: String(c.bindDn || ''), caPem: typeof c.caPem === 'string' ? c.caPem : '' }, String(secret.password || ''), { signal, deadlineMs: Math.max(1_000, deadlineAt - Date.now()) });
    }
    if (!['precheck', 'change', 'verify'].includes(job.kind)) return { ok: false, reason: '모르는 작업입니다' };
    const sec = secret.targets && typeof secret.targets === 'object' ? secret.targets : {};
    const targets = (Array.isArray(args.targets) ? args.targets : []).filter((t) => t && typeof t.key === 'string').slice(0, 10).map((t) => {
      const sv = sec[t.key] && typeof sec[t.key] === 'object' ? sec[t.key] : {};
      return { ...t, tries: Array.isArray(sv.tries) ? sv.tries : [], rootTries: Array.isArray(sv.rootTries) ? sv.rootTries : [], plan: sv.plan && typeof sv.plan === 'object' ? sv.plan : {}, verify: Array.isArray(sv.verify) ? sv.verify : [], via: sv.via && typeof sv.via === 'object' ? sv.via : null };
    });
    const runBatch = _runBatch || (await import('../pwrotate/exec.js')).runBatch;
    const C = args.credSync === true && job.kind === 'verify' && !_syncEdge ? await import('../pwrotate/credsync.js') : null; const seen = C ? await C.edgeStoredSeen(targets) : null;   // 로그인을 확인하기 전에 본 저장 값(지문)
    // 중앙 회차의 실행 한 번 표지(args.pass — 비밀 아님 · 꼴이 아니면 통로 holdGate 가 없음으로 본다)와 주기 재검증 표시
    const results = await runBatch({ mode: job.kind, targets }, { signal, concurrency: Number(job.concurrency) || 4, pass: typeof args.pass === 'string' ? args.pass.slice(0, 160) : null, periodic: args.periodic === true });
    if (run.dropped) return null;   // 시한을 넘겨 버린 실행 — 등록부 갱신도 하지 않는다(중앙은 '결과 모름' 으로 두고 검증이 확정한다 · 그 검증 묶음이 등록부를 갱신한다). 바꾸기 전에 둔 이 서버만의 비밀번호도 그대로 둔다: 바뀌었는지 모른다
    // 이 엣지 등록부의 저장 계정 갱신 — 검증된 계정만 · 이 묶음의 새 값으로(메모리) · 중앙이 켜 둔 회차만. 실패해도 결과 회신은 간다.
    let credsync = null;
    if (args.credSync === true && job.kind !== 'precheck') {
      try { const syncEdge = _syncEdge || (await import('../pwrotate/credsync.js')).syncEdgeStored; credsync = await syncEdge({ mode: job.kind, targets, results, secrets: sec, enabled: true, split: args.split === true, seen, markKey: typeof secret.markKey === 'string' ? secret.markKey : '', others: secret.others === true }); }
      catch { const unsaved = results.flatMap((r) => (Array.isArray(r?.accounts) ? r.accounts : []).filter((a) => a?.state === 'changed').map((a) => ({ key: r.key, account: a.account, code: 'internal' }))); credsync = { updated: 0, skipped: 0, failed: Math.max(1, unsaved.length), reasons: { internal: Math.max(1, unsaved.length) }, unsaved }; }
    }
    if (credsync && cut) credsync.split = settleSplit(cut, results);
    // 공통 비밀번호를 거부해 멈춰 있던 서버를 이 묶음이 그 비밀번호로 맞췄으면 푼다 — 저장 계정을 갱신하지 않는 회차도(저장과 상관없는 일이다). 지금 회신에 더할 것은 없다
    if (job.kind !== 'precheck') try { await (await import('../pwrotate/credsync.js')).rejoinEdge({ mode: job.kind, first: args.first === true, targets, results, secrets: sec }); } catch { /* 기록이 남을 뿐이다 — 사람이 ‘거부한 서버 다시 시도’ 로 푼다 */ }
    return { ok: true, results, ...(credsync ? { credsync } : {}) };
  } catch (e) {
    return { ok: false, reason: `엣지 실행 오류(${String(e?.code || e?.name || 'error').slice(0, 40)})` };   // 오류 문구에는 원격 출력이 섞일 수 있어 싣지 않는다
  }
}

/**
 * 바꾼 비밀번호를 이 엣지에 저장할 수 없는 변경 묶음인가(중앙이 저장 계정 갱신을 켠 회차만) — 시작 승인을 **받기 전에** 본다. 바꾼 뒤에 알면 이 법인의 수집이 옛 비밀번호로 거부된다(재현).
 *   승인을 받은 뒤에 거절하면 중앙은 ‘결과 모름’ 으로 남긴다. 판정은 중앙과 같은 함수(자기 등록부에서 주소로 찾는다). 확인하지 못하면 바꾸지 않는다.
 * @returns {Promise<{reason:string, where:string, why:string}|null>} 까닭(값 없음) — reason 은 이 엣지의 콘솔에만, where · why(저장처 · 사유 코드)는 중앙에 보낸다
 */
export async function storeBlocksJob(job) {
  if (job?.kind !== 'change' || job.args?.credSync !== true) return null;
  const sec = job.secretArgs?.targets && typeof job.secretArgs.targets === 'object' ? job.secretArgs.targets : {};
  try {
    const no = await (await import('../pwrotate/credsync.js')).storeRefusal((Array.isArray(job.args.targets) ? job.args.targets : []).filter((t) => t && typeof t.key === 'string').slice(0, 10), { match: 'host', accountsOf: (k) => Object.keys(sec[k]?.plan || {}) });
    return no ? { reason: no.reason, where: no.where, why: no.code } : null;
  } catch (e) { return { reason: `저장할 수 있는지 확인하지 못했습니다(${String(e?.code || e?.name || 'error').slice(0, 40)})`, where: '', why: 'internal' }; }
}

/** 바꾸기 전에 이 엣지의 공통 계정 서버에 이 서버만의 비밀번호를 둔다. 둘 것이 없으면 cut = null. 실패는 storeBlocksJob 과 같은 꼴. */
export async function splitForJob(job) {
  if (job?.kind !== 'change' || job.args?.credSync !== true || job.args.split !== true) return { cut: null, blocked: null };
  const sec = job.secretArgs?.targets && typeof job.secretArgs.targets === 'object' ? job.secretArgs.targets : {};
  try {
    const c = await (await import('../pwrotate/splitShared.js')).splitBefore((Array.isArray(job.args.targets) ? job.args.targets : []).filter((t) => t && typeof t.key === 'string').slice(0, 10), (k) => Object.keys(sec[k]?.plan || {}), { match: 'host' });
    return c.ok ? { cut: c.split.size ? c : null, blocked: null } : { cut: null, blocked: { reason: c.reason, where: 'split', why: c.code } };
  } catch (e) { return { cut: null, blocked: { reason: `공통 계정으로 붙는 서버에 이 서버만의 비밀번호를 두지 못했습니다(${String(e?.code || e?.name || 'error').slice(0, 40)})`, where: 'split', why: 'internal' } }; }
}
/** 비밀번호가 바뀌지 않은 것이 분명한 서버(그 주소로 로그인한 대상 **전부**가 그렇다)의 줄을 지우고, 이 서버만의 비밀번호로 남은 서버 수를 돌려준다. results = null 이면 하나도 실행하지 않았다. */
function settleSplit(cut, results) {
  const by = new Map((results || []).map((r) => [r?.key, r])); const back = [...cut.ids].filter(([, v]) => !results || [...v.keys].every((key) => cut.unchanged(by.get(key), v.account))).map(([id]) => id);
  const u = cut.undo(back); if (u.left) console.warn(`[pwrotate-edge] 비밀번호는 바뀌지 않았고 이 서버만의 비밀번호가 남은 서버 ${u.left}대(접속은 그대로 됩니다)${u.reason ? `: ${u.reason}` : ''}`);
  return cut.ids.size - u.done;
}

/** 회신 본문 — gzip(중앙 express.json 이 Content-Encoding 을 풀어 준다 · 상한은 풀린 뒤 길이라 BIG_JSON 등록이 1차 방어). 압축이 실패하면 원문으로 보낸다. */
export async function encodeResultBody(id, result) {
  const json = JSON.stringify({ id, result });
  try { return { body: await gzipAsync(Buffer.from(json)), headers: { ...headers(), 'Content-Encoding': 'gzip' }, bytes: json.length }; }
  catch { return { body: json, headers: headers(), bytes: json.length }; }
}

/** 잠시 뒤에는 다른 답이 올 수 있는 상태 — 중앙이 바쁘거나 앞단(프록시)이 막은 것. 그 밖의 4xx 는 다시 보내도 같은 답이다. */
const isTransient = (status) => status === 408 || status === 425 || status === 429 || status >= 500;
/** 읽지 않을 응답 본문을 비운다 — 두면 다시 보내는 동안 연결이 하나씩 묶인다. */
const discard = async (r) => { try { await r.body?.cancel?.(); } catch { /* 이미 끝난 본문 */ } };

/**
 * 시작 요청 — 승인(`go: true`)을 읽었을 때만 `{ go: true }`. 던지지 않는다. 답을 듣지 못했으면 **같은 표로** 다시 묻는다(머리말 '시작 확인' — 두 번까지).
 * @returns {Promise<{go:true, at:number, ttlMs:number|null}|{go:false, notMine?:true, error:string}>}
 */
async function requestStart(id) {
  const payload = JSON.stringify({ id, nonce: crypto.randomBytes(16).toString('hex') });   // 표는 묶음마다 새로 · 다시 물을 때는 같은 것
  for (let i = 0; ; i += 1) {
    const st = await askStart(payload);
    if (st.go || !st.again || i >= START_GAPS_MS.length) return st;
    await _sleep(START_GAPS_MS[i]);
  }
}
async function askStart(payload) {
  let r;
  try { r = await resilientFetch(withAgentQuery(`${config.agent.centralUrl}/api/central/pwrotate-start`, config.agent.name), { method: 'POST', headers: headers(), body: payload, timeoutMs: START_TIMEOUT_MS, retries: 0 }); }
  catch (e) { return { go: false, again: true, error: `시작 요청 실패 — ${String(e?.message || e).slice(0, 160)}` }; }
  const at = Date.now();
  if (!r.ok) {
    await discard(r);
    return { go: false, again: isTransient(r.status), ...(r.status === 403 ? { notMine: true } : {}), error: r.status === 409 ? '중앙이 시작을 거절했습니다(이미 닫힌 묶음)' : `시작 요청 HTTP ${r.status}` };
  }
  let body;
  try { body = await readJsonCapped(r, 4_096, '시작 응답'); }
  catch { return { go: false, again: true, error: '시작 응답 형식 오류' }; }
  if (body?.go !== true) return { go: false, again: body?.go !== false, error: '중앙이 시작을 승인하지 않았습니다' };   // `go: false` 는 분명한 거절 · 그 밖은 중앙의 답이 아니다(프록시 화면 등) — 다시 묻는다
  const ttl = Number(body.ttlMs);
  return { go: true, at, ttlMs: Number.isFinite(ttl) && ttl > 0 ? ttl : null };
}

/**
 * 회신 — 닿을 때까지 **회신만** 다시 보낸다(묶음을 다시 실행하지 않는다 · 앞 회신이 닿고 응답만 유실됐으면 중앙이 `stale` 로 버린다). 던지지 않는다.
 *  · 다시 보내는 것: 망 오류 · 시한 초과 · 408 · 425 · 429 · 5xx · 중앙의 답이 아닌 200(프록시 화면 · 도중에 끊긴 응답) — `until`(중앙이 묶음을 닫기 조금 전)까지. 마지막 한 번은 `until` 에 맞춘다.
 *  · 413 은 곧바로 끝 · 그 밖의 거절은 모두 합쳐 두 번까지.
 *  · '시작 안 함' 회신은 짧게(두 번 · 1초 쉬고) — 닿지 않아도 중앙이 시한으로 닫는다. 이 엣지를 붙잡아 두지 않는다.
 * @returns {Promise<{error:string|null, tries:number, stale?:true}>} stale = 중앙이 이미 닫은 묶음이었다(앞 회신이 닿았거나 회신 시한이 지났다)
 */
async function postResult(id, result, { until = 0, kind = '', targets = 0 } = {}) {
  const { body, headers: hdrs, bytes } = await encodeResultBody(id, result);
  const brief = result?.notStarted === true;
  const since = Date.now(); let refused = 0;
  try {
    for (let tries = 1; ; tries += 1) {
      const r = await sendResult(hdrs, body, bytes);
      if (!r.error) return { error: null, tries, ...(r.stale ? { stale: true } : {}) };
      if (!r.again) refused += 1;
      const left = brief ? REPLY_BASE_MS : until - Date.now();
      if (r.final || refused >= 2 || left <= 0 || (brief && tries >= 2)) return { error: r.error, tries };
      const wait = Math.min(left, r.afterMs || Math.min(REPLY_GAP_MAX_MS, REPLY_BASE_MS * 2 ** (tries - 1)));
      if (tries === 1 && _logChange('회신 재시도', r.error)) console.warn(`[pwrotate-edge] ${r.error} — 회신만 다시 보냅니다(묶음은 다시 실행하지 않습니다)`);
      _reply = { note: '회신을 다시 보내는 중', kind, targets, tries, since, nextAt: Date.now() + wait, ...(brief ? {} : { until }), error: r.error };
      await _sleep(wait);
    }
  } finally { _reply = null; }
}
async function sendResult(hdrs, body, bytes) {
  try {
    const r = await resilientFetch(withAgentQuery(`${config.agent.centralUrl}/api/central/pwrotate-result`, config.agent.name), { method: 'POST', headers: hdrs, body, timeoutMs: REPLY_TIMEOUT_MS, retries: 0 });
    if (r.ok) {
      // 중앙은 받은 회신에 늘 `{ ok: true, … }` 로 답한다(모든 판본). 그 밖의 200 은 중앙의 답이 아니거나(프록시 화면) 도중에 끊긴 것이다 — 닿은 것으로 보지 않는다(닿았었다면 다시 보낸 회신에 `stale` 이 온다)
      const b = await readJsonCapped(r, 4_096, '회신 응답').catch(() => null);
      return b?.ok === true ? { error: null, stale: b.stale === true } : { again: true, error: '회신 응답을 읽지 못했습니다(중앙의 답이 아닙니다 — 프록시가 대신 답했거나 도중에 끊겼습니다)' };
    }
    await discard(r);
    if (r.status === 413) return { final: true, error: `회신 HTTP 413 — 결과(${Math.round(bytes / 1024)}KB)가 중앙 본문 상한을 넘었습니다. 중앙의 BIG_JSON 등록을 확인하세요` };
    return { again: isTransient(r.status), afterMs: Math.min(RETRY_AFTER_MAX_MS, retryDelayMs(r.status, r.headers?.get?.('retry-after'), 0)), error: `회신 HTTP ${r.status}` };
  } catch (e) { return { again: true, error: `회신 실패 — ${String(e?.message || e).slice(0, 160)}` }; }
}

/** 한 번 인출 → 실행 → 회신. */
export async function runPwRotateWorkerOnce() { return inMode(demoNow(), claimOnce); }
async function claimOnce() {
  if (!config.agent.centralUrl) return null;
  if (busy) return null;
  busy = true;
  try {
    const demo = demoChannelsInUse();   // 데모로 도는 엣지인가(시험이 통로를 끼웠으면 데모가 아니다)
    let r;
    try { r = await resilientFetch(withAgentQuery(`${config.agent.centralUrl}/api/central/pwrotate-ops` + claimQuery(config.agent.centralUrl, secretMode(), demo), config.agent.name), { headers: headers(), timeoutMs: FETCH_TIMEOUT_MS, retries: 0 }); }   // 재시도 없음(v3.93 점검 ④-3): 인출은 읽으면 지워진다 — 첫 응답이 유실된 뒤의 재시도는 빈 목록을 받고, 그 묶음은 실행되지 않은 채 '결과 모름' 이 됐다
    catch (e) { const msg = `인출 실패 — ${String(e?.message || e).slice(0, 200)}`; _last = { at: Date.now(), ok: false, error: msg }; noteError(msg); if (_logChange('인출', msg)) console.warn(`[pwrotate-edge] ${msg}`); return null; }
    const receivedAt = Date.now();
    if (!r.ok) {
      // 404 = 중앙이 v3.92 미만(이 기능이 없다) — 오류로 쌓지 않고 상태에만 남긴다
      const msg = r.status === 404 ? '중앙에 이 기능이 없습니다(중앙 v3.92 미만)' : `인출 HTTP ${r.status}`;
      _last = { at: Date.now(), ok: r.status === 404, error: msg, status: r.status };
      if (r.status !== 404) { noteError(msg); if (_logChange('인출', msg)) console.warn(`[pwrotate-edge] ${msg}`); }
      return null;
    }
    let body;
    try { body = await readJsonCapped(r, 1_048_576, '인출 응답'); }
    catch (e) { const msg = `인출 응답 형식 오류 — ${String(e?.message || e).slice(0, 120)}`; _last = { at: Date.now(), ok: false, error: msg }; noteError(msg); if (_logChange('인출', msg)) console.warn(`[pwrotate-edge] ${msg}`); return null; }
    const job = (Array.isArray(body?.ops) ? body.ops : []).find((o) => o && typeof o.id === 'string' && typeof o.kind === 'string');
    if (!job) { _last = { at: Date.now(), ok: true, ops: 0, ...(demo ? { demo: true } : {}) }; return _last; }
    const n = Array.isArray(job.args?.targets) ? job.args.targets.length : 1;
    if (demo) {
      job.secretArgs = null;
      const msg = `${job.kind} ${n}건을 실행하지 않았습니다 — 이 엣지가 데모 모드(DATA_SOURCE=mock)입니다`;
      if (_logChange('데모', msg)) console.warn(`[pwrotate-edge] ${msg}`);
      await postResult(job.id, { ok: false, notStarted: true, reason: '엣지가 데모 모드라 실행하지 않았습니다' }, { kind: job.kind, targets: n });
      _last = { at: Date.now(), ok: false, ops: 1, kind: job.kind, notStarted: true, demo: true, error: msg };
      noteError(msg);
      return _last;
    }
    // v3.95: 실행 ~ 회신 동안은 자동 업그레이드 · 중앙 push 가 기다린다(재시작하면 회신을 못 보내 그 묶음의 서버가 전부 '결과 모름' 이 된다). 인출을 기다리는 동안은 적지 않는다.
    let res; let rep; let free = null;
    noteEdgeJobStart(job.id, job.kind, n);
    try {
      let startedAt = receivedAt;
      if (job.kind === 'change') free = await (await import('../pwrotate/splitShared.js')).holdServers((Array.isArray(job.args?.targets) ? job.args.targets : []).filter((t) => t && typeof t.key === 'string').slice(0, 10), { match: 'host' }).catch(() => null);
      let blocked = await storeBlocksJob(job); let cut = null;
      if (!blocked) ({ cut, blocked } = await splitForJob(job));
      if (blocked) {
        job.secretArgs = null;
        const msg = `${job.kind} ${n}건을 실행하지 않았습니다 — 바꾼 비밀번호를 이 엣지에 저장할 수 없습니다: ${blocked.reason}`;
        if (_logChange('저장', msg)) console.warn(`[pwrotate-edge] ${msg}`);
        const rep = await postResult(job.id, { ok: false, notStarted: true, code: 'store-refused', where: blocked.where, why: blocked.why, reason: '바꾼 비밀번호를 저장할 수 없어 실행하지 않았습니다' }, { kind: job.kind, targets: n });
        _last = { at: Date.now(), ok: false, ops: 1, kind: job.kind, notStarted: true, error: rep.error ? `${msg} · ${rep.error}` : msg }; noteError(_last.error);
        return _last;
      }
      if (job.needStart === true) {
        // 시작 확인: 승인 응답을 받은 뒤에만 실행한다. 못 받았으면 실행하지 않고 비밀을 버린다(다음 인출에서 새로 받는다).
        const st = await requestStart(job.id);
        if (!st.go) {
          job.secretArgs = null; if (cut) settleSplit(cut, null);
          const msg = `${job.kind} ${n}건을 실행하지 않았습니다 — ${st.error}`;
          if (_logChange('시작', msg)) console.warn(`[pwrotate-edge] ${msg}`);
          if (!st.notMine) await postResult(job.id, { ok: false, notStarted: true, reason: '중앙의 시작 승인을 받지 못해 실행하지 않았습니다' }, { kind: job.kind, targets: n });   // 중앙이 회신 시한을 기다리지 않게(유실돼도 안전 방향) · 409 도 — 옛 중앙은 승인 응답이 유실된 묶음을 '시작함' 으로 안다
          _last = { at: Date.now(), ok: false, ops: 1, kind: job.kind, notStarted: true, error: msg };
          noteError(msg);
          return _last;
        }
        if (st.ttlMs != null) { job.ttlMs = st.ttlMs; startedAt = st.at; }
      }
      res = await runPwRotateJob(job, { receivedAt: startedAt, cut });
      if (cut && res.notStarted) settleSplit(cut, null);
      job.secretArgs = null;
      console.log(`[pwrotate-edge] ${job.kind} ${n}건 → ${res.ok ? '완료' : `실패 — ${String(res.reason || '').slice(0, 120)}`}`);
      if (res.reason === OVERRUN_TEXT) noteError(`${job.kind} ${n}건 — 실행이 시한을 넘겨 끝나지 않아 포기했습니다(통로가 시한 신호를 무시했습니다)`);
      rep = await postResult(job.id, res, { until: startedAt + (Number(job.ttlMs) || 0) + REPLY_GRACE_MS, kind: job.kind, targets: n });
    } finally { free?.(); noteEdgeJobEnd(job.id); }
    const tried = rep.tries > 1 ? { replyTries: rep.tries } : {};
    _last = rep.error ? { at: Date.now(), ok: false, ops: 1, kind: job.kind, error: rep.error, ...tried } : { at: Date.now(), ok: true, ops: 1, kind: job.kind, targets: n, ...tried, ...(rep.stale ? { stale: true } : {}) };
    if (rep.error) { noteError(rep.error); if (_logChange('회신', rep.error)) console.warn(`[pwrotate-edge] ${rep.error}`); }
    return _last;
  } finally { busy = false; }
}

export function startPwRotateWorker() {
  if (!config.agent.centralUrl) return;   // 중앙 미설정 → 엣지가 아니다
  if (timer) return;
  timer = setInterval(() => runPwRotateWorkerOnce().catch(() => {}), POLL_MS);
  timer.unref?.();
  console.log(`[pwrotate-edge] 워커 시작(central=${config.agent.centralUrl}, poll=${POLL_MS}ms)`);
}

export function _resetPwRotateWorkerForTest() { _last = null; _lastError = null; _reply = null; busy = false; }
/** 시험용 — 다시 보내기 전에 쉬는 함수를 바꿔 끼운다(진짜로 기다리지 않게 · 인자 없이 부르면 원래 것). */
export function _setSleepForTest(fn) { _sleep = typeof fn === 'function' ? fn : abortableSleep; }

/**
 * 관리자 비밀번호 일괄 변경 — 법인 엣지 워커(v3.92). CENTRAL_URL 이 설정된 엣지에서 돈다(선례 agent/bareosOpWorker.js).
 *  1) 중앙에서 자기 몫 묶음을 인출(`GET /api/central/pwrotate-ops` — 개별 토큰 전용 · 한 번에 하나)
 *  2) **이 법인 안에서** 서버에 접속해 점검 · 변경 · 검증(pwrotate/exec.js — 중앙 직접 실행과 같은 코드) 또는 AD 컴퓨터 목록 읽기
 *  3) 결과를 회신(`POST /api/central/pwrotate-result`) — 값 없이 상태 · 지문만
 *
 * 규약(되돌리지 말 것 — server/src/pwrotate/CLAUDE.md)
 *  · 묶음의 비밀(기존 후보 값 · 새 값 · AD 읽기 계정 비밀번호)은 **이 실행의 메모리에서만** 쓴다. 파일 · 로그 · 상태 · 회신에 싣지 않는다.
 *  · 시한은 중앙이 준 남은 시간(ttlMs)을 받은 시각에 더한다(엣지 시계와 무관). 지났으면 시작하지 않는다.
 *  · **묶음을 다시 실행하지 않는다**(이중 변경 금지). 회신만 한 번 더 시도한다. 회신이 끝내 실패하면 중앙은 '변경 보냄 · 결과 모름' 으로 남기고 검증이 확정한다.
 *  · 한 번에 한 묶음만(계정 잠금 · 부하). 인출 재진입 가드.
 *  · **시작 확인(v3.118)**: 인출에 `?startAck=1` 을 붙여 '시작 확인을 안다' 고 밝힌다. 중앙이 묶음에 `needStart: true` 를 실었으면
 *    `POST /api/central/pwrotate-start` 로 시작을 알리고 **승인 응답(`go: true`)을 받은 뒤에만 실행한다**.
 *    시작 요청은 **한 번만** 보낸다(재시도 없음 — 승인은 묶음마다 한 번뿐이고, 첫 응답이 유실된 뒤의 재시도는 거절된다). 실패 · 시한 초과 · 거절 · 읽지 못한 응답이면
 *    실행하지 않고 받은 비밀을 버린다. 거절(403 · 409)이 아니면 '시작하지 않았다'(`notStarted`)를 한 번 회신해 중앙이 회신 시한을 기다리지 않게 한다
 *    (승인 응답이 유실됐다면 중앙은 '시작함' 으로 안다 — 그때 이 회신을 받은 중앙은 변경 묶음이면 대기로 되돌리지 않고 '결과 모름' 으로 남겨 검증이 확정하게 한다
 *     (v3.118 점검 한계11 — 승인이 나간 뒤의 일은 이 엣지의 말뿐이다). 이 회신도 유실되면 중앙은 회신 시한 뒤 '결과 모름' 으로 남긴다. 서버에는 아무것도 보내지 않았다).
 *    `needStart` 가 없는 묶음(옛 중앙)은 예전 그대로 곧바로 실행한다 — 시작 라우트가 없는 중앙에 시작 요청을 보내지 않는다.
 *    실행 시한은 승인 응답의 `ttlMs` 를 승인받은 시각에 더한다(중앙의 회신 시한이 승인한 때부터 흐른다).
 *    산수(pwrotate/edgeOps.js START_MS · 시험이 고정): FETCH_TIMEOUT_MS + START_TIMEOUT_MS < START_MS.
 *  · **자기 등록부의 저장 계정 갱신**(v3.94): 검증된(changed) 계정에 한해, 이 묶음에서 이미 받은 새 값으로 이 엣지 등록부의 같은 주소 항목을 갱신한다
 *    (pwrotate/credsync.js syncEdgeStored — 중앙과 같은 판정 함수 · 그 등록부의 기존 저장 함수로만). 중앙이 `args.credSync === true` 로 알린 묶음만 한다.
 *    중앙에는 수 · 사유 코드만 올린다(값 · 서버 이름 없음). 갱신이 던져도 실행 결과 회신은 그대로 간다.
 *  · **공통 계정으로 붙는 서버에 이 서버만의 비밀번호를 먼저 둔다**(`args.split` — pwrotate/splitShared.js): 변경 묶음은 시작 승인을 받기 **전에** 이 엣지 등록부에서 공통 비밀번호로 붙는 서버마다 줄을 하나 두고
 *    (접속은 그대로다), 두지 못하면 실행하지 않는다. 시작하지 않았거나 비밀번호가 바뀌지 않은 것이 분명한 서버의 줄은 지운다. 이 규칙을 아는 엣지임을 인출의 `split=1` 로 밝힌다(모르는 옛 엣지에는 중앙이 내주지 않는다).
 *  · 회신은 gzip(AD 목록 2만 대는 수 MB) — 중앙은 BIG_JSON 등록(index.js) · 413 은 상태 · 콘솔에 남긴다.
 *  · 무음 실패 금지: `_last` + 콘솔(같은 사유 10분에 1줄) + edgelog/spec.js 등재.
 */
import { gzip } from 'node:zlib';
import { noteEdgeJobStart, noteEdgeJobEnd } from '../pwrotate/inflight.js';
import { promisify } from 'node:util';
import { config, clampIntervalMs } from '../config.js';
import { createChangeLogger } from '../util/logThrottle.js';
import { resilientFetch } from '../util/resilientFetch.js';
import { readJsonCapped } from '../util/readCapped.js';
import { agentHeaders, withAgentQuery } from './agentNameCarry.js';

const gzipAsync = promisify(gzip);
/** 인출 · 시작 요청의 시한 — 합이 중앙의 시작 확인 시한(edgeOps START_MS)보다 짧아야 한다(시험이 고정). */
export const FETCH_TIMEOUT_MS = 15_000;
export const START_TIMEOUT_MS = 10_000;
const START_ACK_QUERY = '?startAck=1&split=1';
const POLL_MS = clampIntervalMs(Number(process.env.AGENT_PWROTATE_POLL_MS) || 10_000, 10_000, 2_000);
let timer = null;
let busy = false;
let _last = null;
let _lastError = null;
const ERROR_KEEP_MS = 10 * 60_000;
const noteError = (msg) => { _lastError = { at: Date.now(), error: msg }; };
const _logChange = createChangeLogger({ windowMs: 10 * 60_000 });

/** 마지막 실행 결과 — edgelog/spec.js 가 화면에 싣는다. 비밀은 담지 않는다. */
export function pwrotateWorkerStatus() {
  const recentError = _lastError && Date.now() - _lastError.at < ERROR_KEEP_MS ? { lastError: _lastError } : {};
  return { pollMs: POLL_MS, ..._last, busy, ...recentError };
}

function headers() {
  return { 'Content-Type': 'application/json', ...agentHeaders(config.agent.name), ...(config.agent.centralToken ? { 'X-Central-Token': config.agent.centralToken } : {}) };
}

/** 묶음 하나 실행 → 회신 본문. 던지지 않는다. */
export async function runPwRotateJob(job, { receivedAt = Date.now(), _runBatch = null, _fetchComputers = null, _syncEdge = null, cut = null } = {}) {
  const ttl = Math.max(0, Number(job.ttlMs) || 0);
  const deadlineAt = receivedAt + ttl;
  if (!ttl || Date.now() >= deadlineAt) return { ok: false, notStarted: true, reason: '요청 시한이 지나 시작하지 않았습니다' };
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
    // 19회차 R18-M1: 중앙 회차의 실행 한 번 표지(args — 비밀 아님) · 꼴이 아니면 통로 holdGate 가 없음으로 본다
    const results = await runBatch({ mode: job.kind, targets }, { signal, concurrency: Number(job.concurrency) || 4, pass: typeof args.pass === 'string' ? args.pass.slice(0, 160) : null, periodic: args.periodic === true });   // 20회차 R20-L5: 중앙의 주기 재검증 표시(비밀 아님)
    // 이 엣지 등록부의 저장 계정 갱신 — 검증된 계정만 · 이 묶음의 새 값으로(메모리) · 중앙이 켜 둔 회차만. 실패해도 결과 회신은 간다.
    let credsync = null;
    if (args.credSync === true && job.kind !== 'precheck') {
      try { const syncEdge = _syncEdge || (await import('../pwrotate/credsync.js')).syncEdgeStored; credsync = await syncEdge({ mode: job.kind, targets, results, secrets: sec, enabled: true, split: args.split === true, seen, markKey: typeof secret.markKey === 'string' ? secret.markKey : '' }); }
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

/**
 * 시작 요청 — **한 번만**(재시도 없음). 승인(`go: true`)을 읽었을 때만 `{ go: true }`. 던지지 않는다.
 * @returns {Promise<{go:true, at:number, ttlMs:number|null}|{go:false, refused:boolean, error:string}>}
 */
async function requestStart(id) {
  let r;
  try { r = await resilientFetch(withAgentQuery(`${config.agent.centralUrl}/api/central/pwrotate-start`, config.agent.name), { method: 'POST', headers: headers(), body: JSON.stringify({ id }), timeoutMs: START_TIMEOUT_MS, retries: 0 }); }
  catch (e) { return { go: false, refused: false, error: `시작 요청 실패 — ${String(e?.message || e).slice(0, 160)}` }; }
  const at = Date.now();
  if (!r.ok) return { go: false, refused: r.status === 403 || r.status === 409, error: r.status === 409 ? '중앙이 시작을 거절했습니다(이미 닫힌 묶음)' : `시작 요청 HTTP ${r.status}` };
  let body;
  try { body = await readJsonCapped(r, 4_096, '시작 응답'); }
  catch { return { go: false, refused: false, error: '시작 응답 형식 오류' }; }
  if (body?.go !== true) return { go: false, refused: false, error: '중앙이 시작을 승인하지 않았습니다' };
  const ttl = Number(body.ttlMs);
  return { go: true, at, ttlMs: Number.isFinite(ttl) && ttl > 0 ? ttl : null };
}

async function postResult(id, result) {
  const { body, headers: hdrs, bytes } = await encodeResultBody(id, result);
  for (let i = 0; i < 2; i++) {
    try {
      const r = await resilientFetch(withAgentQuery(`${config.agent.centralUrl}/api/central/pwrotate-result`, config.agent.name), { method: 'POST', headers: hdrs, body, timeoutMs: 20_000, retries: 0 });
      if (r.ok) return null;
      if (r.status === 413) return `회신 HTTP 413 — 결과(${Math.round(bytes / 1024)}KB)가 중앙 본문 상한을 넘었습니다. 중앙의 BIG_JSON 등록을 확인하세요`;
      if (i === 1) return `회신 HTTP ${r.status}`;
    } catch (e) { if (i === 1) return `회신 실패 — ${String(e?.message || e).slice(0, 160)}`; }
  }
  return '회신 실패';
}

/** 한 번 인출 → 실행 → 회신. */
export async function runPwRotateWorkerOnce() {
  if (!config.agent.centralUrl) return null;
  if (busy) return null;
  busy = true;
  try {
    let r;
    try { r = await resilientFetch(withAgentQuery(`${config.agent.centralUrl}/api/central/pwrotate-ops` + START_ACK_QUERY, config.agent.name), { headers: headers(), timeoutMs: FETCH_TIMEOUT_MS, retries: 0 }); }   // 재시도 없음(v3.93 점검 ④-3): 인출은 읽으면 지워진다 — 첫 응답이 유실된 뒤의 재시도는 빈 목록을 받고, 그 묶음은 실행되지 않은 채 '결과 모름' 이 됐다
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
    if (!job) { _last = { at: Date.now(), ok: true, ops: 0 }; return _last; }
    const n = Array.isArray(job.args?.targets) ? job.args.targets.length : 1;
    // v3.95: 실행 ~ 회신 동안은 자동 업그레이드 · 중앙 push 가 기다린다(재시작하면 회신을 못 보내 그 묶음의 서버가 전부 '결과 모름' 이 된다). 인출을 기다리는 동안은 적지 않는다.
    let res; let postErr; let free = null;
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
        const pe = await postResult(job.id, { ok: false, notStarted: true, code: 'store-refused', where: blocked.where, why: blocked.why, reason: '바꾼 비밀번호를 저장할 수 없어 실행하지 않았습니다' });
        _last = { at: Date.now(), ok: false, ops: 1, kind: job.kind, notStarted: true, error: pe ? `${msg} · ${pe}` : msg }; noteError(_last.error);
        return _last;
      }
      if (job.needStart === true) {
        // 시작 확인: 승인 응답을 받은 뒤에만 실행한다. 못 받았으면 실행하지 않고 비밀을 버린다(다음 인출에서 새로 받는다).
        const st = await requestStart(job.id);
        if (!st.go) {
          job.secretArgs = null; if (cut) settleSplit(cut, null);
          const msg = `${job.kind} ${n}건을 실행하지 않았습니다 — ${st.error}`;
          if (_logChange('시작', msg)) console.warn(`[pwrotate-edge] ${msg}`);
          if (!st.refused) await postResult(job.id, { ok: false, notStarted: true, reason: '중앙의 시작 승인을 받지 못해 실행하지 않았습니다' });   // 중앙이 회신 시한을 기다리지 않게(유실돼도 안전 방향)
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
      postErr = await postResult(job.id, res);
    } finally { free?.(); noteEdgeJobEnd(job.id); }
    _last = postErr ? { at: Date.now(), ok: false, ops: 1, kind: job.kind, error: postErr } : { at: Date.now(), ok: true, ops: 1, kind: job.kind, targets: n };
    if (postErr) { noteError(postErr); if (_logChange('회신', postErr)) console.warn(`[pwrotate-edge] ${postErr}`); }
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

export function _resetPwRotateWorkerForTest() { _last = null; _lastError = null; busy = false; }

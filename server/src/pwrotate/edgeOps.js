/**
 * pwrotate/edgeOps.js — 법인 엣지 위임 큐(중앙 메모리). 틀은 bareos/edgeOps.js(v2.824)와 같다.
 *
 *   중앙 enqueue → 엣지 GET /api/central/pwrotate-ops(자기 몫 인출) → 엣지가 자기 법인 안에서 실행 → POST /api/central/pwrotate-result
 *
 * 되돌리면 안 되는 규칙
 *  · **비밀(기존 후보 값 · 새 값)은 인출 응답 한 번에만** 싣고 큐에서 곧바로 지운다. 인출 전 시한(SECRET_TTL_MS)이 지나면 작업째 닫는다(notSent).
 *    디스크 · 로그 · 상태 · 감사에 싣지 않는다. 그래서 **재시작하면 대기 중인 묶음은 사라진다**(보내지 않은 것으로 남는다).
 *  · 변경 묶음을 엣지가 가져간 뒤 회신이 없으면 **결과 모름(unknown)** 이다 — 다시 보내지 않는다(이중 변경 금지). 부른 쪽이 '변경 보냄' 으로 남긴다.
 *  · 회신은 그 작업의 대상 엣지에서 온 것만 받는다(인증된 agent). 결과 내용은 부른 쪽이 sanitize.js 로 정제한다.
 *  · 엣지 하나에 한 번에 한 묶음씩만 내준다(계정 잠금 · 부하) — 엣지 워커도 동시 1.
 *  · **인출 대기 시한은 그 엣지가 쉬는 동안에만 흐른다**(v3.94): 엣지가 앞 묶음을 실행 중(dispatched)이면 뒤에 줄 선 묶음의 인출 대기 시한을 멈추고, 앞 묶음이
 *    끝나면(회신 · 회신 시한) 처음부터 다시 센다. 예전에는 넣은 때부터 120초라, 120초보다 오래 도는 묶음 뒤의 묶음이 '가져가지 않음' 으로 돌아왔다.
 *    그래도 보류에는 끝이 있다 — 넣은 때부터 HOLD_MAX_MS 가 지나면 무조건 닫는다(notSent · 비밀도 그때 지운다).
 *    산수(시험이 고정): SECRET_TTL_MS ≤ PICKUP_MS ≤ HOLD_MAX_MS · 기본 동시 실행의 가장 긴 묶음 회신 시한 + PICKUP_MS ≤ HOLD_MAX_MS.
 *  · **시작 확인(v3.118)**: 인출 때 '시작 확인을 안다'(`startAck`)고 밝힌 엣지에게는 묶음을 **가져감(taken)** 으로만 내주고(응답에 `needStart: true`),
 *    엣지가 `POST /api/central/pwrotate-start` 로 시작을 알려 **승인 응답(`go: true`)을 받은 뒤에만** 실행한다. 회신 시한은 승인한 때부터 센다.
 *      queued ──인출(startAck)──▶ taken ──시작 승인──▶ dispatched ──회신──▶ 닫힘
 *                                  └─ START_MS 안에 시작 신호 없음 · 멈춤 · 허용 시간 지남 ─▶ notSent(대기로 복귀 — 엣지는 승인 없이는 실행하지 않는다)
 *    유실 위치별 결과(시험이 고정 — `pwrotateNext3118c` · `pwrotateHunt3123e`):
 *      인출 응답 유실   → 엣지는 묶음을 모른다 · 중앙은 START_MS 뒤 notSent(예전에는 회신 시한 뒤 '결과 모름')
 *      시작 요청 유실   → 엣지가 같은 표로 두 번까지 더 묻는다(v3.141). 닿으면 승인받아 실행한다 · 끝내 닿지 않으면 실행하지 않고 비밀을 버린다 — 중앙은 START_MS 뒤(또는 엣지의 '시작 안 함' 회신으로 곧바로) notSent
 *      승인 응답 유실   → 중앙은 '시작함' 으로 안다 · 엣지가 같은 표로 다시 물으면 **같은 승인**을 받아 실행한다(v3.141 — 아래 '표').
 *                         다시 물은 것까지 다 유실되면 엣지는 실행하지 않는다 → 엣지의 '시작 안 함' 회신이 닿으면 닫는다: 점검 · 검증 · AD 는 notSent,
 *                         **변경 묶음은 notSent + `afterGo`**(부른 쪽이 '결과 모름' 으로 남긴다 — 아래). 그 회신도 유실되면 회신 시한 뒤 '결과 모름'
 *                         (실제로는 아무것도 보내지 않았지만 중앙은 알 수 없다 — 다시 보내지 않고 검증이 확정한다. 지금과 같은 안전 방향)
 *      결과 회신 유실   → 엣지가 간격을 두고 회신 시한 조금 전까지 다시 보낸다(v3.141 — **회신만**, 실행은 한 번). 그래도 닿지 않으면 회신 시한 뒤 '결과 모름'(묶음을 다시 보내지 않는다)
 *    **승인은 서로 다른 표에는 한 번만**(v3.141 — E10): 엣지는 시작 요청에 묶음마다 새로 만든 무작위 표(nonce)를 싣고, 중앙은 승인할 때 그 표를 기억한다. **같은 표**가 다시 오면
 *      (프록시가 요청을 두 번 전달 · 승인 응답 유실 뒤의 재시도) 같은 승인을 다시 준다 — 싣는 것은 **남은** 시한뿐이고(처음 승인 때부터 센다 · 회신 시한을 다시 걸지 않는다),
 *      '보냄' 표시(`beforeStart`)를 다시 부르지 않고, 비밀을 다시 싣지 않는다. 표를 아는 것은 그 묶음을 인출한 프로세스 하나이고 그 프로세스는 승인을 한 번 읽으면 더 묻지 않으므로
 *      실행은 어떤 경우에도 한 번이다. 표가 없거나(옛 엣지) 꼴이 다르거나 다른 표면 예전처럼 거절(409)한다. 예전에는 두 번째 요청이 늘 409 라, 요청이 두 번 전달되기만 해도
 *      엣지는 실행도 알림도 하지 않고 중앙은 회신 시한 뒤 '결과 모름' 으로 남겼다(실제 변경 0 — 재현).
 *      다시 줄 때도 부른 쪽 조건(`guard`)을 본다 — 사람이 멈춘 뒤 · 허용 시간이 지난 뒤에 실행이 새로 시작되지 않게. 이때 묶음은 닫지 않고 거절만 한다(승인이 이미 나갔다 — 엣지의 '시작 안 함'
 *      회신이나 회신 시한이 '결과 모름' 쪽으로 닫는다).
 *    닫힌 묶음 · 인출 전 묶음의 시작 요청은 거절한다 — 거절받은 엣지는 실행하지 않는다.
 *    시작 승인 직전에도 부른 쪽 조건(`guard` — 멈춤 · 허용 시간 창)을 다시 본다. 사람이 멈추면 taken 묶음도 거둔다(아직 실행 전이다).
 *    판본 혼재: 표지 없이 인출하는 옛 엣지는 예전 그대로(인출 = 시작 · 승인 단계 없음) · 옛 중앙은 `needStart` 를 싣지 않으므로 새 엣지도 예전 방식으로 실행한다.
 *    산수(시험이 고정): 엣지 인출 시한 + 엣지 시작 요청 시한 < START_MS ≤ min(PICKUP_MS, SECRET_TTL_MS) · START_MS + 가장 긴 묶음 회신 시한 + PICKUP_MS ≤ HOLD_MAX_MS.
 *    적용 범위: 큐의 네 종류 전부(precheck · change · verify · ad) — 점검 · 검증도 시도 예산을 쓰고 AD 조회는 읽기 계정 비밀번호를 싣는다.
 *  · **공통 계정 나누기를 아는 엣지에게만**(`split` — pwrotate/splitShared.js): 서버마다 다른 값을 넣는 변경 묶음은 엣지가 바꾸기 전에 자기 등록부의 공통 계정 서버마다 이 서버만의 비밀번호를 둬야 한다. 인출 때 `split=1` 을 붙이지 않은
 *    옛 엣지에는 그 묶음을 내주지 않고 닫는다(notSent) — 내주면 그 법인의 다음 수집이 옛 공통 비밀번호로 거부되고, 같은 계정을 쓰는 서버 전부의 수집이 멈춘다.
 *  · **'보냄' 표시는 실행이 시작되는 그 순간에**(v3.118 점검 한계13 — `beforeStart`): 부른 쪽(runner)이 준 **동기** 함수를 실행이 시작되는 두 곳에서만 부른다 —
 *    시작 확인 묶음은 **승인을 내주기 직전**(`startEdgeJob`), 옛 엣지(표지 없는 인출)는 **인출해 내주기 직전**(`takeEdgeJobs`). 같은 틱 안에서 `표시 → 상태 바꿈 → 승인/비밀 반환` 순서다.
 *    표시가 던지면 **승인하지 않고 · 비밀을 내주지 않고** '보내지 않음' 으로 닫는다. 그래서 '승인은 나갔는데 표시가 없다' 는 상태는 없고, 반대(표시는 됐는데 승인 응답이 유실)는
 *    '결과 모름' 쪽이다(안전 방향). 줄 서 있거나 가져가기만 한(queued · taken) 묶음은 표시가 없다 — 그때 중앙이 재시작해도 그 서버는 '결과 모름' 이 아니라 대기로 돌아온다.
 *    새로 실행을 시작시키는 곳을 더하면 반드시 `markStart` 를 먼저 지나게 할 것.
 *  · **승인 뒤의 '시작 안 함' 회신**(v3.118 점검 한계11): 승인을 내준(dispatched) 변경 묶음에 엣지가 '시작하지 않았다' 고 알리면 닫기는 하되 `afterGo: true` 를 싣는다 —
 *    승인이 이미 나갔으므로 부른 쪽은 '보내지 않음(대기)' 으로 되돌리지 않고 '결과 모름' 으로 남겨 검증이 확정하게 한다. 승인 전(taken)의 회신은 예전 그대로다(`afterGo` 없음).
 *  · **중앙 주소가 평문 http 인 엣지에는 내주지 않는다**(v3.141 — E7): 묶음에는 기존 후보 값 · 새 값이 실린다. 엣지가 인출 때 자기 회선을 알리고(`tls` — 루프백이 아닌 http 면 false),
 *    false 면 그 엣지의 줄 선 묶음을 모두 notSent 로 닫는다(비밀은 한 글자도 나가지 않는다). 예외는 중앙의 환경 변수 `PWROTATE_HTTP_ALLOW`(엣지 이름 · `*`)뿐이다.
 *    표지를 보내지 않는 옛 엣지는 **모름(null)** — 예전처럼 내준다(보호된 것으로 세지 않는다 · `edgeInfoView` 에 모름으로 보인다). 엣지의 말이므로 회선을 바꿔치는 공격은 막지 못한다(TLS 검증의 몫).
 *  · **데모와는 주고받지 않는다**(v3.141 반증 D-13 — demoMode.js): 데모 회차의 묶음은 넣지 않는다(엣지는 그 값으로 실제 서버를 바꾼다). 데모로 도는 엣지에는 내주지 않는다(그 엣지의 통로는
 *    가짜라 서버에 접속하지 않은 '성공' 이 돌아온다) — 엣지가 인출 때 알리는 `demo` 로 가른다. 알리지 않는 옛 엣지(v3.92 ~ v3.122)는 **가려내지 못한다**(예전처럼 내준다 — 엣지도 함께 올릴 것).
 *  · **회신이 오지 않아 닫힌 묶음**에는 종류와 무관하게 `lost: true` 를 싣는다(v3.141). `unknown`(결과 모름)은 예전처럼 변경 묶음에만.
 */
import crypto from 'node:crypto';
import { batchBudgetMs } from './budget.js';
import { demoChannelsInUse } from './demoMode.js';
import { sanitizeEdgeCredSync } from './sanitize.js';
import { capTrim } from '../util/capStr.js';

export const PICKUP_MS = 120_000;
export const SECRET_TTL_MS = 120_000;
export const MARGIN_MS = 60_000;
export const EDGE_KINDS = Object.freeze(['precheck', 'change', 'verify', 'ad']);
/** 줄 선 묶음을 붙잡아 두는 절대 상한(넣은 때부터) — 앞 묶음이 아무리 길어도 이보다 오래 비밀을 메모리에 두지 않는다. */
export const HOLD_MAX_MS = 15 * 60_000;
/**
 * 시작 확인 시한 — 엣지가 묶음을 가져간 뒤 이 안에 시작을 알리지 않으면 '가져가지 않음' 으로 닫는다(보류에는 시한).
 * 엣지 쪽 시한(agent/pwrotateWorker.js FETCH_TIMEOUT_MS + START_TIMEOUT_MS)의 합보다 길어야 한다 — 인출 응답을 제때 받고 시작 요청을 제때 보낸 엣지가 거절당하지 않게.
 */
export const START_MS = 30_000;
const AD_RESULT_MS = 240_000;
const MAX_PER_AGENT = 20;
const _jobs = new Map();
const _credSync = new Map();   // agent(소문자) → 마지막 '엣지 등록부 갱신' 요약(정제된 수 · 사유 코드만 — 값 없음). 메모리 전용 · 화면 표시용
const CREDSYNC_KEEP = 200;
const lc = (v) => String(v ?? '').trim().toLowerCase();
/** 시작 요청의 표(nonce) 꼴 — 다르면 '표 없음' 이다(기억하지 않는다 → 두 번째 요청은 거절). */
const START_NONCE_RE = /^[A-Za-z0-9_-]{16,64}$/;
/*
 * 엣지의 마지막 인출 · 거절(v3.141 — 메모리 전용). '가져가지 않았습니다' 의 사유와 상태 화면에만 쓴다 — 지난 인출의 사정으로 묶음을 막거나 내주지 않는다(판정은 그 인출의 표지로).
 *   두 표를 따로 둔다: 거절된 이름은 공유 토큰을 가진 쪽이 **주장한 값**이라, 한 표에 두면 지어낸 이름이 실제 인출 기록을 밀어낼 수 있다.
 */
const INFO_KEEP = 200;
const _claims = new Map();         // 엣지(소문자) → { agent, at, tls, enc, demo, split } — 개별 토큰으로 인출한 것만
const _tokenRejects = new Map();   // 요청이 주장한 이름(소문자) → { agent, at } — 공유 토큰이라 거절한 인출
const remember = (map, name, v) => { const k = lc(name); map.delete(k); map.set(k, v); while (map.size > INFO_KEEP) map.delete(map.keys().next().value); };
const flagOf = (v) => (v === true || v === false ? v : null);   // 그 밖은 모름

/** 공유 토큰으로 와서 거절한 인출(라우트가 부른다) — '인출' 로 세지 않는다. 이름은 요청이 주장한 값이다. */
export function noteTokenRejected(name) {
  const a = typeof name === 'string' ? capTrim(name, 64) : '';
  if (a) remember(_tokenRejects, a, { agent: a, at: Date.now() });
}

/** 가져간 뒤 회신 시한. 엣지는 이보다 MARGIN_MS 일찍 손을 뗀다. */
export function resultMs(kind, n, concurrency) { return kind === 'ad' ? AD_RESULT_MS : batchBudgetMs(kind, n, concurrency) + MARGIN_MS; }

const mineOf = (agent) => [..._jobs.values()].filter((j) => lc(j.agent) === lc(agent));
/** 엣지가 붙잡고 있는 묶음 — 가져가 시작 확인을 기다리는 것(taken)과 실행 중인 것(dispatched). */
const held = (j) => j.status === 'dispatched' || j.status === 'taken';
const agentBusy = (agent) => mineOf(agent).some(held);
const idleMs = () => Math.min(PICKUP_MS, SECRET_TTL_MS);

/** 지난 시간(내림) — 초 · 분 · 시간 · 일. */
function agoText(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}초 전`;
  if (s < 3_600) return `${Math.floor(s / 60)}분 전`;
  return s < 172_800 ? `${Math.floor(s / 3_600)}시간 전` : `${Math.floor(s / 86_400)}일 전`;
}
/**
 * '가져가지 않았습니다' 뒤에 붙는 사유 — 중앙이 아는 것만 말한다(v3.141 — E11). 예전에는 꺼짐 · 옛 판본 · 토큰 없음 셋으로 단정해, 켜져 있고 앞 작업을 붙잡고 있는 엣지나 프록시가 이 경로를
 *   막은 엣지에서도 토큰을 다시 발급하게 했다. 시한이 찬 그때 계산한다(묶음을 넣은 뒤에 인출 · 거절이 있었을 수 있다).
 */
function notTakenWhy(agent) {
  const now = Date.now(); const claim = _claims.get(lc(agent)); const rej = _tokenRejects.get(lc(agent));
  const last = claim ? `마지막 인출 ${agoText(now - claim.at)}` : '';
  if (rej && (!claim || rej.at > claim.at)) return `(${last ? `${last} · ` : ''}그 이름으로 온 요청이 개별 토큰이 아니어서 거절됨(${agoText(now - rej.at)})) — 중앙 설정 › 엣지·원격 › 수집 서버(원격)에서 이 엣지의 개별 토큰을 발급해 엣지 CENTRAL_TOKEN 에 넣으세요.`;
  if (claim) return `(${last}) — 켜져 있지만 앞 작업을 끝내지 못했거나 그 뒤 통신이 끊겼습니다(그 뒤에 꺼졌을 수도 있습니다).`;
  return ' — 엣지가 꺼졌거나, 비밀번호 변경 워커가 없는 판(엣지 v3.92 미만)이거나, 엣지별 개별 토큰이 없습니다. 프록시가 /api/central/pwrotate-ops 를 막고 있을 수도 있습니다.';
}

/** 줄 선 묶음의 시한을 건다 — 엣지가 쉬고 있으면 인출 대기 시한(처음부터), 앞 묶음을 실행 중이면 절대 상한까지만. 어느 쪽이든 넣은 때 + HOLD_MAX_MS 를 넘지 않는다. */
function armQueued(job) {
  if (job.done || job.status !== 'queued') return;
  clearTimeout(job.timer);
  const hardLeft = job.at + HOLD_MAX_MS - Date.now();
  const busy = agentBusy(job.agent);
  const wait = Math.max(0, busy ? hardLeft : Math.min(idleMs(), hardLeft));
  const a = job.agent;
  job.timer = setTimeout(() => finish(job, busy || hardLeft <= idleMs()
    ? { ok: false, notSent: true, reason: `법인 엣지 ‘${a}’ 가 앞 묶음을 끝내지 못해 ${Math.round(HOLD_MAX_MS / 60_000)}분 안에 이 요청을 가져가지 못했습니다 — 서버에는 아무것도 보내지 않았습니다(다시 시작하면 이어서 합니다).` }
    : { ok: false, notSent: true, reason: `법인 엣지 ‘${a}’ 가 ${Math.round(idleMs() / 1000)}초 안에 요청을 가져가지 않았습니다${notTakenWhy(a)} 서버에는 아무것도 보내지 않았습니다.` }), wait);
  job.timer.unref?.();
}
const rearmQueued = (agent) => { for (const j of mineOf(agent)) armQueued(j); };

function finish(job, result) {
  if (job.done) return;
  const wasDispatched = held(job);
  job.done = true; clearTimeout(job.timer); job.secret = null; _jobs.delete(job.id);
  if (wasDispatched) rearmQueued(job.agent);   // 앞 묶음이 끝났다 — 줄 선 묶음의 인출 대기 시한을 이제부터 센다
  job.resolve(result);
}

/**
 * @param {string} agent 대상 엣지
 * @param {'precheck'|'change'|'verify'|'ad'} kind
 * @param {object} args 비밀이 아닌 인자(대상의 주소 · 고유 번호 등)
 * @param {object} secret 비밀 인자(인출 때 한 번 넘기고 지운다)
 * @param {{concurrency?:number, tag?:string, guard?:()=>string|null, beforeStart?:()=>void|false}} [o] beforeStart = 실행이 시작되기 직전의 표시(**동기** · 던지면 시작하지 않는다 ·
 *   프로세스 재시작 뒤에도 남는 기록 — 전원 장애 기준은 아니다: `ledger.markSentSync`)
 * @returns {Promise<{ok:true, result:any}|{ok:false, notSent?:true, afterGo?:true, unknown?:true, lost?:true, reason:string}>} lost = 가져간(시작한) 묶음의 회신이 끝내 오지 않았다
 */
export function enqueueEdgeJob(agent, kind, args = {}, secret = null, { concurrency = 4, tag = '', guard = null, beforeStart = null } = {}) {
  const a = String(agent || '').trim();
  if (!a || !EDGE_KINDS.includes(kind)) return Promise.resolve({ ok: false, notSent: true, reason: '담당 엣지가 없거나 모르는 작업입니다' });
  if (demoChannelsInUse()) return Promise.resolve({ ok: false, notSent: true, reason: '데모 모드에서는 법인 엣지에 일을 맡기지 않습니다' });
  if ([..._jobs.values()].filter((j) => lc(j.agent) === lc(a)).length >= MAX_PER_AGENT) return Promise.resolve({ ok: false, notSent: true, reason: `법인 엣지 ‘${a}’ 의 대기 작업이 ${MAX_PER_AGENT}개를 넘었습니다 — 엣지가 가져가지 않고 있습니다` });
  return new Promise((resolve) => {
    const n = Array.isArray(args?.targets) ? args.targets.length : 1;
    const job = { id: crypto.randomBytes(12).toString('hex'), agent: a, kind, args, secret: secret && typeof secret === 'object' ? secret : null, status: 'queued', at: Date.now(), n, concurrency, resolve, done: false, timer: null, tag: String(tag || ''), guard: typeof guard === 'function' ? guard : null, beforeStart: typeof beforeStart === 'function' ? beforeStart : null };
    _jobs.set(job.id, job);
    armQueued(job);
  });
}

/**
 * 실행이 시작되기 직전의 표시(부른 쪽의 `beforeStart` — 동기 · 프로세스 재시작 기준으로 남는 기록). 던지거나 Promise 를 돌려주면(동기가 아니다 — 표시가 끝났는지 알 수 없다) 실패다.
 * 실패하면 부르는 쪽은 **승인하지 않고 · 비밀을 내주지 않는다**. 한 묶음에 한 번만 부른다(실행이 시작되는 곳은 묶음마다 한 곳이다).
 * @returns {boolean} 표시가 끝났다(또는 표시할 것이 없다)
 */
function markStart(job) {
  if (!job.beforeStart) return true;
  try {
    const r = job.beforeStart();
    if (r && typeof r.then === 'function') { r.then(() => {}, () => {}); return false; }
    return r !== false;
  } catch { return false; }
}
const MARK_FAILED_TEXT = '보냄 표시를 기록하지 못해 시작하지 않았습니다 — 서버에는 아무것도 보내지 않았습니다.';

/** 기록 번호가 등록 번호와 갈린 VM 이 든 묶음인가(vCenter 를 다시 세워 같은 번호를 다른 VM 이 쓴다). */
const renumbered = (j) => (j.args?.targets || []).some((t) => t.reg && t.reg !== t.key && t.key.startsWith('vm:'));
/**
 * 공통 계정을 나누는 회차의 변경을 받지 못하는 판의 엣지인가 — 마지막 인출이 알린 표지로만 말한다(중앙이 켜진 뒤 인출한 적이 없으면 모른다 — false: 그때는 가져가는 순간에 거절된다).
 *  나누기를 모르는 판이면 모든 서버를, 기록 번호를 모르는 판(v3.140 까지)이면 번호가 갈린 VM(`renum`)만 받지 못한다. 시작하기 전에 이것으로 가른다(`runner.unsendable`).
 */
export function splitTooOld(agent, renum = false) { const c = _claims.get(lc(agent)); return !!c && (c.split !== true || (renum && c.demo === null)); }
const SPLIT_OLD_TEXT = (a) => `법인 엣지 ‘${a}’ 의 판이 낮아 공통 계정으로 붙는 서버에 이 서버만의 비밀번호를 두지 못합니다 — 그 엣지를 최신판으로 올린 뒤 다시 시작하세요. 서버에는 아무것도 보내지 않았습니다.`;

/** 중앙 주소가 평문 http 인 엣지에도 내주기로 한 곳(운영자의 예외 — 중앙 환경 변수 · 부를 때마다 읽는다). 엣지 이름을 쉼표로 · `*` 는 전체 · 대소문자 무시. */
function httpAllowed(agent) {
  const names = String(process.env.PWROTATE_HTTP_ALLOW ?? '').slice(0, 8_192).split(',').map(lc).filter(Boolean);
  return names.includes('*') || names.includes(lc(agent));
}
const plainHttpText = (agent) => `법인 엣지 ‘${agent}’ 의 중앙 주소(CENTRAL_URL)가 평문 http 라 비밀번호를 내려보내지 않았습니다 — 그 엣지의 CENTRAL_URL 을 https 로 바꾸거나, 따로 보호된 회선이면 중앙 portal.env 의 PWROTATE_HTTP_ALLOW 에 이 엣지 이름을 적어 예외로 두세요. 서버에는 아무것도 보내지 않았습니다.`;

const demoEdgeText = (agent) => `법인 엣지 ‘${agent}’ 가 데모 모드(DATA_SOURCE=mock)로 돌고 있어 일을 맡기지 않았습니다 — 그 엣지의 portal.env 에 DATA_SOURCE=live 를 넣고 다시 시작한 뒤 하세요. 서버에는 아무것도 보내지 않았습니다.`;

/**
 * 이 엣지 몫을 꺼낸다 — 한 번에 하나. 이미 가져가 돌리는 묶음이 있으면 주지 않는다.
 * @param {{startAck?:boolean, tls?:boolean|null, enc?:boolean|null, demo?:boolean|null, split?:boolean}} [o] 엣지가 인출에 실은 자기 사정 — tls: 중앙까지의 회선이 보호되는가 · enc: 비밀 저장 방식이 암호화인가(false 면 credsync.js 가 그 엣지의 저장 계정을 갱신하지 않는다) · null 은 모름
 */
export function takeEdgeJobs(agentName, { startAck = false, tls = null, enc = null, demo = null, split = false } = {}) {
  const me = lc(agentName);
  if (!me) return [];
  remember(_claims, me, { agent: String(agentName).trim(), at: Date.now(), tls: flagOf(tls), enc: flagOf(enc), demo: flagOf(demo), split: split === true });
  const mine = [..._jobs.values()].filter((j) => lc(j.agent) === me);
  // 데모 엣지 · 평문 http 엣지 — 붙잡은 묶음이 있는지보다 **먼저** 본다(줄 선 것을 시한까지 붙잡아 두지 않고 곧바로 사유와 함께 닫는다). 이미 내준 묶음은 건드리지 않는다.
  const refuse = demo === true ? demoEdgeText : tls === false && !httpAllowed(me) ? plainHttpText : null;
  if (refuse) {
    for (const j of mine) if (j.status === 'queued') finish(j, { ok: false, notSent: true, reason: refuse(j.agent) });
    return [];
  }
  if (mine.some(held)) return [];
  // 인출 직전에 부른 쪽의 조건(멈춤 · 허용 시간 창)을 **다시** 본다(반증 v3.94-6) — 줄 선 묶음은 넣은 때의 판정으로 최대 HOLD_MAX_MS 뒤에 나갈 수 있었다.
  //   조건이 깨졌거나 판정이 던지면 보내지 않고 닫는다(서버에는 아무것도 가지 않았다 — 부른 쪽이 대기로 되돌린다).
  let job = null;
  for (const j of mine.filter((x) => x.status === 'queued').sort((x, y) => x.at - y.at)) {
    let why = null;
    if (j.guard) { try { why = j.guard(); } catch { why = '보내기 전 확인에 실패했습니다'; } }
    if (why) { finish(j, { ok: false, notSent: true, reason: `${String(why).slice(0, 200)} — 서버에는 아무것도 보내지 않았습니다.` }); continue; }
    // 나누기를 모르는 엣지 · 알아도 이 묶음에서는 하지 못하는 엣지(아래 `syncOff` — 저장 갱신을 끄면 나누기까지 빠진 채 바꾼다. 재현: 공통 계정이 멈춰 회차에 없는 서버까지 수집이 섰다)
    if (j.kind === 'change' && j.args?.split === true && splitTooOld(me, renumbered(j))) { finish(j, { ok: false, notSent: true, code: 'edge-old', reason: SPLIT_OLD_TEXT(j.agent) }); continue; }
    // 옛 엣지(표지 없는 인출)는 인출이 곧 시작이다 — 비밀을 내주기 **전에** '보냄' 을 기록한다. 기록하지 못하면 내주지 않는다.
    if (startAck !== true && !markStart(j)) { finish(j, { ok: false, notSent: true, reason: MARK_FAILED_TEXT }); continue; }
    job = j; break;
  }
  if (!job) return [];
  clearTimeout(job.timer);
  const ms = resultMs(job.kind, job.n, job.concurrency);
  const needStart = startAck === true;
  if (needStart) {
    // 시작 확인을 아는 엣지 — 아직 실행이 아니다. START_MS 안에 시작을 알리지 않으면 '가져가지 않음' 으로 닫는다(그 뒤의 시작 요청은 거절 → 엣지는 실행하지 않는다).
    job.status = 'taken'; job.ack = true;
    job.timer = setTimeout(() => finish(job, { ok: false, notSent: true, reason: `법인 엣지 ‘${job.agent}’ 가 요청을 가져간 뒤 ${Math.round(START_MS / 1000)}초 안에 시작을 알리지 않았습니다 — 엣지는 중앙의 승인 없이는 실행하지 않습니다. 서버에는 아무것도 보내지 않았습니다(다시 시작하면 이어서 합니다).` }), START_MS);
    job.timer.unref?.();
  } else {
    job.status = 'dispatched';   // 옛 엣지(표지 없는 인출) — 예전 그대로 인출이 곧 시작이다
    armResult(job, ms);
  }
  rearmQueued(job.agent);   // 이 엣지는 이제 묶음을 붙잡고 있다 — 줄 선 묶음의 인출 대기 시한을 멈춘다(절대 상한만 남는다)
  const secret = job.secret; job.secret = null;   // 인출 응답 한 번에만
  // 기록 번호를 모르는 판(v3.122 까지 — `demo` 표지를 싣지 않는다)의 엣지는 대상의 key 를 VM 번호로 읽어 **없는 VM 번호로** 저장 계정을 적는다 — 번호가 갈린 VM 이 든 묶음은 저장 계정 갱신을 시키지 않는다(비밀번호 변경은 그대로 된다).
  //   시키지 않은 것은 회신 때 요약에 싣는다(3차 반증 Z-D6 — 회차 어디에도 보이지 않았다)
  job.syncOff = demo === null && job.args?.credSync === true && renumbered(job);
  const args = job.syncOff ? { ...job.args, credSync: false } : job.args;
  return [{ id: job.id, kind: job.kind, args, ttlMs: ms - MARGIN_MS, concurrency: job.concurrency, ...(needStart ? { needStart: true, startMs: START_MS } : {}), ...(secret ? { secretArgs: secret } : {}) }];
}

/** 회신 시한을 건다(실행이 시작된 때부터). 변경 묶음이 회신하지 않으면 '결과 모름' — 다시 보내지 않는다. `lost` = 회신이 오지 않았다(종류와 무관 · v3.141). */
function armResult(job, ms) {
  clearTimeout(job.timer);
  const mutating = job.kind === 'change';
  job.timer = setTimeout(() => finish(job, mutating
    ? { ok: false, unknown: true, lost: true, reason: `법인 엣지 ‘${job.agent}’ 가 요청을 가져갔지만 ${Math.round(ms / 1000)}초 안에 결과를 보내지 않았습니다 — 바뀌었는지 알 수 없습니다(다시 보내지 않습니다 · 검증으로 확인하세요)` }
    : { ok: false, lost: true, reason: `법인 엣지 ‘${job.agent}’ 가 요청을 가져갔지만 ${Math.round(ms / 1000)}초 안에 결과를 보내지 않았습니다` }), ms);
  job.timer.unref?.();
}

/** 엣지가 시작하지 않은 까닭 코드 — 바꾼 비밀번호를 자기 등록부 · 키볼트에 저장할 수 없다(엣지 워커와 공용). */
export const STORE_REFUSED = 'store-refused';
/** 그 까닭의 안내(중앙의 고정 문구 — 엣지는 저장처와 사유 **코드**만 보낸다). 모르는 코드 · 옛 엣지는 저장처를 가리지 않는 안내로. */
const STORE_PLACE = Object.freeze({ bmstor: '서버 등록부(설정 › 보안 › 키볼트)를', idrac: 'iDRAC 등록부(idrac.json)를', 'gpu-guest': '게스트 계정 설정(gpu-guest.json)을', split: '공통 계정 서버에 이 서버만의 비밀번호를' });
const STORE_WHY = Object.freeze({ 'registry-unreadable': '읽지 못했습니다(손상 또는 권한 — 백업에서 되돌리세요)', 'keyvault-unreadable': '읽지 못했습니다(키볼트 화면의 안내를 따르세요)', 'registry-write-failed': '쓰지 못했습니다(디스크 여유와 파일 권한을 확인하세요)', 'keyvault-write-failed': '쓰지 못했습니다(그 엣지의 키볼트 화면이 까닭을 말합니다 — 디스크 여유, 파일 권한, 잠김, 저장소 손상)',
  SECRETS_KEY_MISSING: '암호화 키가 없어 쓸 수 없습니다(그 엣지의 SECRETS_KEY 또는 secrets-key 를 되돌리고 재시작하세요. 키를 정말 잃었으면 그 엣지를 SECRETS_KEY_LOST=true 로 재시작하고 비밀번호를 다시 넣으세요)', 'key-ephemeral': '암호화 키가 디스크에 없어 쓸 수 없습니다(설정 폴더의 여유와 권한을 확인하고 재시작하세요)', 'key-changed': '암호화 키가 저장할 때의 키와 달라 쓸 수 없습니다(그 엣지의 원래 키를 되돌리고 재시작하세요. 키를 정말 잃었으면 SECRETS_KEY_LOST=true 로 재시작하고 비밀번호를 다시 넣으세요)', SECRETS_POLICY_UNAVAILABLE: '자격증명 저장 방식을 읽지 못해 쓸 수 없습니다(설정 › 보안 › 자격증명 저장 방식에서 다시 저장하세요)',
  'edge-plain': '평문으로 저장하고 있어 새 비밀번호를 적지 않습니다(그 엣지 포탈의 설정 › 보안 › 자격증명 저장 방식을 암호화로 바꾸세요)' });
/** 이 서버만의 비밀번호를 두지 못한 까닭(where 'split') — 저장처의 까닭과 문장이 달라 따로 둔다. */
const SPLIT_WHY = Object.freeze({ 'store-unreadable': '둘 수 없습니다(그 엣지의 공통 계정 저장소 · 키볼트 저장소 · 법인 목록 · 정지 기록 가운데 하나를 읽지 못했습니다)', 'registry-unreadable': '둘 수 없습니다(그 엣지의 서버 등록부를 읽지 못했습니다)' });
const own = (o, k) => (typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : '');
const storeRefusedHint = (r) => { const p = own(STORE_PLACE, r.where); const w = r.where === 'split' ? own(SPLIT_WHY, r.why) || '두지 못했습니다(그 엣지의 설정 › 보안 › 키볼트와 디스크 여유를 확인하세요)' : own(STORE_WHY, r.why); return p && w ? `그 엣지의 ${p} ${w}` : '그 엣지의 설정 › 보안 › 키볼트와 디스크 여유를 확인하세요'; };

/**
 * 엣지의 시작 신호(v3.118) — 가져간(taken) 묶음을 그 대상 엣지가 시작하겠다고 알린다. **승인(`go: true`)은 서로 다른 표에는 한 번만** 나간다.
 * 승인하면 그때부터 회신 시한을 센다. 닫힌 묶음(시작 시한 지남 · 멈춤) · 이미 시작한 묶음 · 인출 전 묶음은 거절한다 — 거절받은 엣지는 실행하지 않고 비밀을 버린다.
 * 승인 직전에 부른 쪽 조건(guard)을 다시 본다 — 깨졌으면 보내지 않은 것으로 닫고 거절한다.
 * **같은 표가 다시 오면**(v3.141 — 머리말 '표') 같은 승인을 다시 준다: 남은 시한만 싣고, 표시 · 타이머 · 상태는 건드리지 않는다. 그 사이 조건이 깨졌으면 거절만 한다(승인이 이미 나간 묶음이라 닫지 않는다).
 * @param {{nonce?:string|null}} [o] 엣지가 묶음마다 새로 만든 무작위 표
 * @returns {{ok:true, go:true, ttlMs:number}|{ok:false, go:false, status:number, reason:string}}
 */
export function startEdgeJob(id, agentName, { nonce = null } = {}) {
  const no = (status, reason) => ({ ok: false, go: false, status, reason });
  const job = _jobs.get(String(id ?? ''));
  if (!job) return no(409, '이미 닫힌 작업입니다 — 실행하지 마세요.');
  if (lc(job.agent) !== lc(agentName)) return no(403, '이 작업의 대상 엣지가 아닙니다.');
  const mark = typeof nonce === 'string' && START_NONCE_RE.test(nonce) ? nonce : null;
  const again = job.status === 'dispatched' && mark !== null && job.startNonce === mark;   // 이미 승인한 바로 그 요청이 다시 왔다
  if (job.status !== 'taken' && !again) return no(409, job.status === 'queued' ? '아직 인출되지 않은 작업입니다.' : '이미 시작을 승인한 작업입니다 — 다시 실행하지 마세요.');
  const ms = resultMs(job.kind, job.n, job.concurrency);
  const ttlMs = again ? Math.min(ms - MARGIN_MS, job.startedAt + ms - MARGIN_MS - Date.now()) : ms - MARGIN_MS;   // 다시 줄 때는 남은 시한(시계가 뒤로 가도 처음 것보다 길지 않다)
  if (ttlMs <= 0) return no(409, '승인한 실행 시한이 지났습니다 — 실행하지 마세요.');
  let why = null;
  if (job.guard) { try { why = job.guard(); } catch { why = '보내기 전 확인에 실패했습니다'; } }
  if (why) {
    if (!again) finish(job, { ok: false, notSent: true, reason: `${String(why).slice(0, 200)} — 서버에는 아무것도 보내지 않았습니다.` });
    return no(409, '시작이 취소됐습니다 — 실행하지 마세요.');
  }
  if (again) return { ok: true, go: true, ttlMs };
  // 승인 직전 — '보냄' 을 먼저 기록한다(동기). 기록하지 못하면 승인하지 않는다(엣지는 승인 없이는 실행하지 않는다 — 보내지 않은 것으로 닫는다).
  if (!markStart(job)) {
    finish(job, { ok: false, notSent: true, reason: MARK_FAILED_TEXT });
    return no(409, '시작이 취소됐습니다 — 실행하지 마세요.');
  }
  job.status = 'dispatched'; job.startedAt = Date.now(); job.startNonce = mark;
  armResult(job, ms);
  return { ok: true, go: true, ttlMs };
}

/** 엣지 회신 — agent 가 그 작업의 대상 엣지여야 한다. 늦은 회신(이미 닫힘)은 반영하지 않는다(부른 쪽은 이미 '결과 모름' 으로 남겼다 — 검증이 확정한다). */
export function completeEdgeJob(id, agentName, result) {
  const job = _jobs.get(String(id ?? ''));
  if (!job) return { ok: true, stale: true };
  if (lc(job.agent) !== lc(agentName)) return { ok: false, status: 403, reason: '이 작업의 대상 엣지가 아닙니다.' };
  // 시작 확인을 아는 엣지가 '시작하지 않았다' 고 알린 경우(시작 요청 실패 · 승인 응답 유실 · 시한 지남) — 엣지는 승인 없이는 실행하지 않으므로 보내지 않은 것으로 닫는다.
  //   사유는 중앙의 고정 문구만(엣지가 보낸 문구는 싣지 않는다).
  //   v3.118 2차 S3: **옛 방식 묶음(job.ack 아님)의 변경**도 같다 — 인출이 곧 시작이라 인출 때 '보냄' 이 이미 표시됐다(dispatched). 그 뒤의 '시작 안 함' 은 엣지의 말뿐이므로
  //   승인 뒤와 똑같이 `afterGo` 로 닫는다(예전에는 결과로 넘겨 부른 쪽이 표시를 거두고 대기로 되돌렸다 — 실제로 나간 변경이 다시 나갈 수 있었다).
  //   옛 방식의 점검 · 검증 · AD 묶음은 예전 그대로 부른 쪽이 가린다(아래 결과 회신 경로).
  const saysNotStarted = result && typeof result === 'object' && !Array.isArray(result) && result.ok === false && result.notStarted === true;
  const edgeNotStarted = saysNotStarted && (job.ack || (job.kind === 'change' && job.status === 'dispatched'));
  if (edgeNotStarted) {
    // 승인을 이미 내준(dispatched) 변경 묶음이면 `afterGo` 를 싣는다 — 부른 쪽이 '보내지 않음' 으로 단정하지 않게(승인이 나간 뒤의 일은 엣지의 말뿐이다).
    const afterGo = job.status === 'dispatched' && job.kind === 'change';
    // 엣지가 스스로 밝힌 까닭은 아는 코드 하나만 본다(문구는 중앙의 고정 문구)
    if (!afterGo && result.code === STORE_REFUSED) finish(job, { ok: false, notSent: true, reason: `법인 엣지 ‘${job.agent}’ 가 바꾼 비밀번호를 자기 포탈에 저장할 수 없어 실행하지 않았다고 알렸습니다 — 서버에는 아무것도 보내지 않았습니다. ${storeRefusedHint(result)}.` });
    else finish(job, { ok: false, notSent: true, ...(afterGo ? { afterGo: true } : {}), reason: afterGo
      ? `법인 엣지 ‘${job.agent}’ 가 ${job.ack ? '중앙의 시작 승인 뒤에' : '요청을 가져간 뒤에'} 시작하지 않았다고 알렸습니다 — ${job.ack ? '승인이 나간' : '보냄을 기록하고 내준'} 뒤라 보내지 않았다고 단정하지 않습니다(검증으로 확인하세요).`
      : `법인 엣지 ‘${job.agent}’ 가 중앙의 시작 승인을 받지 못했거나 시한이 지나 실행하지 않았다고 알렸습니다 — 서버에는 아무것도 보내지 않았습니다(다시 시작하면 이어서 합니다).` });
    return { ok: true };
  }
  if (job.status !== 'dispatched') return { ok: false, status: 409, reason: job.status === 'taken' ? '시작 승인을 받지 않은 작업의 결과는 받지 않습니다.' : '아직 인출되지 않은 작업입니다.' };
  // 엣지가 자기 등록부를 갱신한 요약(v3.94)은 여기서 정제한다 — 아는 칸 · 수 · 사유 코드만. 부른 쪽(runner)은 정제된 것만 본다.
  let clean = result;
  if (result && typeof result === 'object' && !Array.isArray(result)) {
    let cs = sanitizeEdgeCredSync(result.credsync);
    const off = job.syncOff && result.ok !== false && Array.isArray(result.results) ? result.results.filter((x) => x?.state === 'changed').length : 0;   // 갱신을 시키지 않은 묶음에서 바뀐 서버 수(중앙이 센다)
    if (off) cs = { updated: 0, skipped: 0, failed: 0, reasons: {}, ...cs, old: Math.min(off, job.n) };
    clean = { ...result }; delete clean.credsync;   // 엣지가 보낸 원문은 버린다 — 정제된 것만 싣는다(없으면 칸 자체가 없다)
    if (cs) clean.credsync = cs;
    if (cs) { const k = lc(job.agent); _credSync.delete(k); _credSync.set(k, { agent: job.agent, at: Date.now(), kind: job.kind, ...cs }); while (_credSync.size > CREDSYNC_KEEP) _credSync.delete(_credSync.keys().next().value); }
  }
  finish(job, { ok: true, result: clean });
  return { ok: true };
}

/**
 * 아직 실행을 시작하지 않은 묶음(줄 선 것 + 가져갔지만 시작 승인 전인 것)을 표지(회차 id)로 거둔다 — 사람이 회차를 멈췄을 때.
 * 시작을 승인한(옛 엣지는 인출한) 묶음은 건드리지 않는다(끝까지 받는다). taken 묶음은 거둔 뒤의 시작 요청이 거절되므로 엣지가 실행하지 않는다. @returns {number} 거둔 수
 */
export function cancelQueuedEdgeJobs(tag, reason = '사람이 멈춰 보내지 않았습니다') {
  const t = String(tag || '');
  if (!t) return 0;
  let n = 0;
  for (const j of [..._jobs.values()]) if (j.tag === t && (j.status === 'queued' || j.status === 'taken') && !j.done) { finish(j, { ok: false, notSent: true, reason: `${reason} — 서버에는 아무것도 보내지 않았습니다.` }); n += 1; }
  return n;
}

/** 엣지별 마지막 '엣지 등록부 갱신' 요약(화면 · 상태용 — 값 없음). */
export function edgeCredSyncView() { return [..._credSync.values()].map((v) => ({ ...v, reasons: { ...v.reasons } })); }

/**
 * 엣지별 인출 사정(상태 화면용 — 값 · 토큰 없음). 시각은 ms, 모르는 것은 null 이다(0 · false 로 읽지 말 것).
 * `httpAllowed` 는 중앙 주소가 평문 http 인 엣지(tls === false)에만 있다 — 운영자가 예외로 두어 실제로 내주는가(화면이 '내려보내지 않습니다' 라고 틀리게 말하지 않게 · v3.141).
 * `tokenRejectedAt` 만 있는 줄의 이름은 공유 토큰으로 온 요청이 **주장한** 이름이다. `tokenRejectedAt > lastClaimAt` 이면 지금 막혀 있는 것이고, 반대면 이미 풀린 옛 거절이다.
 * @returns {{agent:string, lastClaimAt:number|null, tls:boolean|null, httpAllowed?:boolean, enc:boolean|null, demo:boolean|null, tokenRejectedAt:number|null}[]}
 */
export function edgeInfoView() {
  const out = new Map();
  for (const [k, c] of _claims) out.set(k, { agent: c.agent, lastClaimAt: c.at, tls: c.tls, ...(c.tls === false ? { httpAllowed: httpAllowed(k) } : {}), enc: c.enc, demo: c.demo, tokenRejectedAt: null });
  for (const [k, r] of _tokenRejects) { const row = out.get(k); if (row) row.tokenRejectedAt = r.at; else out.set(k, { agent: r.agent, lastClaimAt: null, tls: null, enc: null, demo: null, tokenRejectedAt: r.at }); }
  return [...out.values()];
}

export function pendingView() { const now = Date.now(); return [..._jobs.values()].map((j) => ({ agent: j.agent, kind: j.kind, status: j.status, n: j.n, ageMs: now - j.at })); }
export function _resetForTest() { for (const j of _jobs.values()) clearTimeout(j.timer); _jobs.clear(); _credSync.clear(); _claims.clear(); _tokenRejects.clear(); }
export function _peekForTest() { return [..._jobs.values()].map((j) => ({ id: j.id, agent: j.agent, kind: j.kind, status: j.status, hasSecret: !!j.secret })); }

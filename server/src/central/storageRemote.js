/**
 * central/storageRemote.js — 메인이 엣지에 스토리지 수집을 **바로** 시키는 길(v3.114 — 아이실론 du `central/isiduRemote.js` 와 같은 모양).
 *
 * 사용자 신고(2026-12-21): "스토리지 현황에서 아이실론 비밀번호가 바뀌어 수정 메뉴로 고쳤는데 업데이트가 안 된다 · 수집 버튼을 눌러도
 *   반응이 없다 · 엣지에 연결된 스토리지들" + "다음 수집주기까지 기다리지 않고 바로 수집하는 기능".
 *   원인(코드): 엣지 위임 장비는 비밀번호도 '지금 수집' 요청도 엣지의 **다음 설정 pull(기본 5분)** 로만 엣지에 닿았고, 수집 버튼의 202 응답을
 *   화면이 '수집 완료 — 갱신됨' 으로 그렸다(실제로는 큐 등록뿐).
 *
 * 그래서 메인이 그 엣지의 수집 서버 URL(같은 url · 같은 COLLECTOR_TOKEN — 새 네트워크 허용 불필요)로 직접 부른다:
 *  · POST {엣지}/api/collector/storage-run : 엣지가 **설정을 지금 다시 받고**(새 비밀번호 포함) 큐의 요청을 꺼내 곧바로 수집 · push 한다.
 *    본문에 대상을 싣지 않는다 — 무엇을 수집할지는 여전히 중앙 큐(claim→ack)가 정한다. 전달이 실패해도 요청은 큐에 남아 다음 pull 이 가져간다.
 *
 * 규약: 대상 · 토큰은 수집 서버 등록부에서만(v2.480) · 판정 사다리는 `central/edgePull.js pullFromEdge` 하나 · **재시도 0**(엣지 동작 요청 재전송
 * 금지 — v2.612 EDGE2612-01) · 401 은 구버전(경로 없음)으로 읽는다(v2.440 실측). 화면 문구는 여기 하나에서 만든다(시험이 고정 — 주기 숫자는 API 값).
 */
import { pullFromEdge } from './edgePull.js';
import { reqTimeoutMs } from '../util/envTimeout.js';
import { capStr } from '../util/capStr.js';
import { poolSettled } from '../util/pool.js';

export const MIN_STORAGE_RUN_EDGE_VERSION = '3.114.0';
/**
 * 중앙이 엣지 답을 기다리는 시한(기본 45초) — 엣지 쪽 예산(`storage/edgeOps.js EDGE_NUDGE_BUDGET_MS` = 겹친 pull 대기 15초 + pull 한 번 15초)보다
 * 길어야 한다(v3.114 반증 B — 짧으면 '시한 초과 · 다음 pull 때' 라고 말하는데 엣지는 그 뒤에 수집한다). 산수는 시험이 고정한다.
 */
export const NUDGE_TIMEOUT_MS = reqTimeoutMs(process.env.STORAGE_EDGE_NUDGE_TIMEOUT_MS, 45_000, { max: 120_000 });
/**
 * 화면 응답이 전달 결과를 기다리는 상한(v3.114 반증 C) — 닿지 않는 엣지(NAT · 방화벽)면 연결 시한까지 저장 · 수집 버튼이 붙잡힌다.
 * 넘기면 '알리는 중' 으로 먼저 답하고 전달은 뒤에서 마저 한다(결과는 엣지 로그 · 표가 보여 준다).
 */
export const NUDGE_REPLY_WAIT_MS = 12_000;
const NUDGE_POOL = 4;

const isObj = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const lo = (v) => String(v ?? '').trim().toLowerCase();
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
/** 데모(mock) 엣지는 접속하지 않는다 — edgePull 의 '데모 엣지입니다' 를 collector 꺼짐(disabled)과 구분한다(조치가 다르다). */
const demoKind = (r) => (r.kind === 'disabled' && /^데모 엣지/.test(String(r.reason || '')) ? 'demo-edge' : r.kind);

/**
 * 엣지에 '지금 설정을 다시 받아 요청된 장비를 수집하라' 를 전한다.
 * @returns {Promise<{ok:boolean, kind?:string, reason?:string, ms:number, applied?:boolean, collectRequested?:number, collectQueued?:number, collectAlready?:number}>}
 * ok 는 '엣지가 설정을 다시 받았다' 이고 수집 성공이 아니다 — 수집 결과는 엣지가 push 로 올린다.
 */
export async function nudgeStorageEdge(agent, { fetchImpl } = {}) {
  const r = await pullFromEdge(agent, '/api/collector/storage-run', {
    method: 'POST', jsonBody: {}, retries: 0, timeoutMs: NUDGE_TIMEOUT_MS, missing401: true,
    minVersion: MIN_STORAGE_RUN_EDGE_VERSION, what: '바로 수집을 시킬', label: '엣지 storage-run 응답',
    bodyOk: (b) => isObj(b) && typeof b.ok === 'boolean',
    ...(fetchImpl ? { fetchImpl } : {}),
  });
  if (!r.ok) return { ok: false, kind: demoKind(r), reason: capStr(String(r.reason || ''), 300), ms: r.ms };
  const b = r.body;
  if (b.ok === false) {
    // 반증 A: 겹친 pull 이 엣지 대기 상한을 넘겼다 — 실패가 아니다(그 pull · 다음 pull 이 요청을 가져간다). 'pull 실패' 로 말하지 않는다.
    const kind = b.busy === true ? 'edge-busy' : 'edge-pull';
    return { ok: false, kind, reason: capStr(typeof b.reason === 'string' && b.reason ? b.reason : '엣지가 중앙 설정을 받지 못했습니다', 300), ms: r.ms };
  }
  return { ok: true, ms: r.ms, applied: b.applied === true, collectRequested: num(b.collectRequested), collectQueued: num(b.collectQueued), collectAlready: num(b.collectAlready) };
}

/**
 * 전달을 화면 응답 상한까지만 기다린다 — 넘기면 `{waiting:true}` 로 먼저 답하고 전달은 뒤에서 마저 한다(던지지 않는다).
 * @param {Promise} p nudgeStorageEdge(…) 의 프라미스
 */
export async function nudgeWithin(p, ms = NUDGE_REPLY_WAIT_MS) {
  const safe = Promise.resolve(p).catch((e) => ({ ok: false, kind: 'unreachable', reason: capStr(String(e?.message || e), 300), ms: 0 }));
  let t;
  const timer = new Promise((r) => { t = setTimeout(() => r({ ok: false, waiting: true, kind: 'waiting', reason: '', ms }), Math.max(0, Number(ms) || 0)); t.unref?.(); });
  try { return await Promise.race([safe, timer]); } finally { clearTimeout(t); }
}

/** 여러 엣지에 한 번씩(대소문자 무시 — 같은 엣지의 장비가 여럿이어도 알림은 하나) · 동시 4 · 재시도 없음. 던지지 않는다. */
export async function nudgeStorageEdges(agents, { nudge = nudgeStorageEdge } = {}) {
  const uniq = [...new Map((Array.isArray(agents) ? agents : []).filter((a) => lo(a)).map((a) => [lo(a), String(a).trim()])).values()];
  const settled = await poolSettled(uniq, NUDGE_POOL, (agent) => nudge(agent));
  return settled.map((x, i) => ({ agent: uniq[i], ...(x.status === 'fulfilled' ? x.value : { ok: false, kind: 'unreachable', reason: capStr(String(x.reason?.message || x.reason || ''), 300), ms: 0 }) }));
}

/** 응답에 싣는 전달 결과(필드 고정 — 엣지 본문을 그대로 넘기지 않는다). */
export function publicNudge(n) {
  if (!isObj(n)) return null;
  if (n.waiting) return { ok: false, waiting: true, kind: 'waiting', ms: num(n.ms) };
  return n.ok
    ? { ok: true, ms: num(n.ms), applied: n.applied === true, collectRequested: num(n.collectRequested), collectQueued: num(n.collectQueued), collectAlready: num(n.collectAlready) }
    : { ok: false, kind: String(n.kind || ''), reason: capStr(String(n.reason || ''), 300), ms: num(n.ms) };
}

/** 실패 종류 → 사람이 할 일. `edgePull.js EDGE_PULL_KINDS` + 'edge-pull' · 'edge-busy' · 'demo-edge' 와 1:1(시험이 대조). */
export const NUDGE_FAIL_TEXT = Object.freeze({
  'not-registered': '중앙의 수집 서버 등록부에 이 엣지가 없습니다(설정 › 엣지·원격 › 수집 서버(원격)에 엣지 포탈 URL·토큰을 등록하면 바로 보낼 수 있습니다)',
  ambiguous: '수집 서버 등록부에 이 표시 이름이 둘 이상이라 어느 엣지인지 정할 수 없습니다(표시 이름을 겹치지 않게 바꾸세요)',
  'disabled-central': '중앙에서 이 수집 서버를 비활성으로 두었습니다',
  'no-url': '이 수집 서버에 URL 이 없습니다',
  timeout: '엣지가 시한 안에 답하지 않았습니다(엣지는 아직 설정을 받는 중일 수 있습니다)',
  unreachable: '중앙에서 엣지 포탈에 닿지 않습니다',
  auth: '수집 서버 토큰이 엣지의 COLLECTOR_TOKEN 과 다릅니다',
  disabled: '엣지의 collector 기능이 꺼져 있습니다(엣지 COLLECTOR_TOKEN 미설정)',
  'old-version': `엣지가 v${MIN_STORAGE_RUN_EDGE_VERSION} 이전 판이라 바로 수집 경로가 없습니다(엣지를 업그레이드하면 됩니다)`,
  http: '엣지가 오류로 답했습니다',
  'bad-body': '엣지 응답 형식이 다릅니다(엣지 포탈이 아닌 서버에 닿았을 수 있습니다)',
  'too-large': '엣지 응답이 중앙의 수신 상한을 넘었습니다',
  'edge-pull': '엣지가 중앙 설정을 받지 못했습니다',
  'edge-busy': '엣지가 다른 설정 pull 을 처리하느라 이번 전달을 받지 못했습니다',
  'demo-edge': '데모 엣지입니다(실제 엣지에 접속하지 않습니다)',
});
/** 사유 원문을 함께 보여 줄 종류 — 조치가 사유에 달려 있다(그 밖은 종류 문구로 충분하다). */
const WITH_REASON = new Set(['edge-pull', 'http', 'unreachable', 'timeout', 'disabled']);

/** 설정 pull 주기 문구 — 숫자는 API 값(중앙 지정이면 그 값, 아니면 사양 기본값). 엣지가 portal.env 로 잡은 현장 값은 중앙이 모른다(그래서 출처를 밝힌다). */
export function pullWaitText(pull) {
  const ms = num(pull?.ms);
  if (!ms) return '엣지의 다음 설정 pull';
  const min = Math.max(1, Math.round(ms / 60_000));
  return `엣지의 다음 설정 pull(${pull?.source === 'central' ? '중앙 지정' : '기본'} ${min}분 간격)`;
}

/**
 * 엣지가 설정은 받았는데 요청을 가져가지 않은 이유(단건 · 전체 새로고침 공용 — 반증 2: 판정 코어 하나).
 * 엣지는 pull 한 번에 takeMax 대까지만 받는다(collectRequests.js TAKE_MAX) — 꽉 찼으면 이름 문제가 아니라 차례 문제다.
 */
export function notTakenWhy({ collectRequested = 0, takeMax = 0, pull = null } = {}) {
  return takeMax > 0 && num(collectRequested) >= takeMax
    ? `앞선 수집 요청이 많아 이번 pull 에 들어가지 못했습니다(한 번에 ${takeMax}대) — 요청은 남아 ${pullWaitText(pull)} 때 수집됩니다`
    : '엣지가 이 요청을 가져가지 않았습니다 — 장비의 수집 주체 이름과 그 엣지의 AGENT_NAME 이 같은지 확인하세요(요청은 남아 있습니다)';
}

/** 실패 · 대기 뒤의 '그러면 언제' — 종류마다 사실대로(데모는 수집이 일어나지 않는다 · pull 실패는 다음 pull 도 같을 수 있다). */
function afterFailText(kind, pull) {
  if (kind === 'demo-edge') return ' 데모 화면이라 실제 수집은 일어나지 않습니다.';
  if (kind === 'edge-pull') return ' 요청은 큐에 남아 있지만 엣지의 설정 pull 이 같은 이유로 실패하면 처리되지 않습니다 — 특수기능 › 엣지 로그에서 그 엣지의 [storage-config] 줄을 확인하세요.';
  return ` 요청은 큐에 남아 ${pullWaitText(pull)} 때 수집됩니다.`;
}

/**
 * 한 장비 '수집' 의 결과 문구(엣지 위임 장비). `state` 는 전달 직후 중앙 큐의 그 장비 요청 상태 —
 * 'taken'(엣지가 가져가 수집 중) · 'pending'(엣지가 설정은 받았는데 이 요청은 가져가지 않았다) · null(결과가 이미 도착).
 */
export function edgeCollectText({ agent = '', nudge = null, state = null, pull = null, takeMax = 0 } = {}) {
  const who = `엣지 ‘${capStr(agent, 64)}’`;
  if (nudge?.waiting) {
    return `${who} 에 바로 수집을 알리는 중입니다(응답이 늦습니다) — 전달되면 엣지가 지금 설정으로 수집하고, 전달되지 않으면 요청이 큐에 남아 ${pullWaitText(pull)} 때 수집됩니다.`;
  }
  if (nudge?.ok) {
    if (state === 'pending') return `${who} 에 바로 전달했지만 ${notTakenWhy({ collectRequested: nudge.collectRequested, takeMax, pull })}.`;
    if (state === null) return `${who} 에 바로 전달했고 수집 결과가 이미 도착했습니다 — 표가 갱신됩니다.`;
    // 반증 1: 엣지가 같은 정보로 이미 수집 중인 요청은 새로 돌지 않는다(그 결과로 대신) — 옛 정보로 도는 수집이면 엣지가 끝난 뒤 한 번 더 돈다(queued 로 센다).
    if (num(nudge.collectQueued) === 0 && num(nudge.collectAlready) > 0) {
      return `${who} 에 바로 전달했습니다 — 엣지가 이 장비를 같은 설정으로 이미 수집하는 중이라 그 결과로 대신합니다. 끝나면 표에 반영됩니다.`;
    }
    return `${who} 에 바로 전달했습니다 — 엣지가 지금 장비 설정(비밀번호 포함)을 다시 받아 수집합니다(옛 설정으로 수집하던 중이면 그것이 끝난 뒤 새 설정으로 한 번 더). 엣지가 결과를 올리면 표에 반영됩니다.`;
  }
  const kind = String(nudge?.kind || '');
  const why = NUDGE_FAIL_TEXT[kind] || (kind ? `엣지 요청 실패(${kind})` : '엣지 요청 실패');
  const raw = WITH_REASON.has(kind) && nudge?.reason ? ` (${capStr(String(nudge.reason), 160)})` : '';
  return `${who} 에 바로 전달하지 못했습니다 — ${why}${raw}.${afterFailText(kind, pull)}`;
}

/**
 * 전체 새로고침의 엣지 몫 요약 한 줄(앞 구분자 없음 — 화면이 붙인다 · 반증 3).
 * `nudged` 원소: { agent, ok, kind?, waiting?, collectRequested?, notTaken?(전달 직후 그 엣지 몫 중 'pending' 인 요청 수), pull? }.
 */
export function edgeRefreshText({ edge = 0, requested = 0, alreadyQueued = 0, nudged = [], pull = null, takeMax = 0 } = {}) {
  if (!edge) return '';
  const list = Array.isArray(nudged) ? nudged : [];
  const head = `엣지 ${edge}대 요청 ${requested}건${alreadyQueued ? `(이미 대기 ${alreadyQueued}건)` : ''}`;
  if (!list.length) return `${head} — ${pullWaitText(pull)} 때 수집·push`;
  const ok = list.filter((n) => n.ok);
  const waiting = list.filter((n) => !n.ok && n.waiting);
  const fail = list.filter((n) => !n.ok && !n.waiting);
  const partial = ok.filter((n) => num(n.notTaken) > 0);
  const names = (xs, f) => `${xs.slice(0, 3).map(f).join(' / ')}${xs.length > 3 ? ` 외 ${xs.length - 3}곳` : ''}`;
  const parts = [`${head} — 엣지 ${list.length}곳 중 ${ok.length}곳에 바로 전달`];
  if (ok.length > partial.length) parts.push(`${ok.length - partial.length}곳은 지금 수집 중(끝나면 표에 반영)`);
  // 반증 2: 전달은 됐는데 엣지가 가져가지 않은 요청 — 단건 문구와 같은 판정(notTakenWhy)
  if (partial.length) parts.push(`요청을 다 가져가지 않은 엣지 ${partial.length}곳(${names(partial, (n) => `${n.agent}: ${num(n.notTaken)}건 — ${notTakenWhy({ collectRequested: n.collectRequested, takeMax, pull: n.pull || pull })}`)})`);
  if (waiting.length) parts.push(`응답을 기다리는 엣지 ${waiting.length}곳(${names(waiting, (n) => n.agent)} — 전달되면 수집, 아니면 다음 설정 pull 때)`);
  if (fail.length) parts.push(`바로 전달 못 한 엣지 ${fail.length}곳(${names(fail, (n) => `${n.agent}: ${NUDGE_FAIL_TEXT[n.kind] || n.kind || '실패'}${n.kind === 'demo-edge' ? '' : ` — ${pullWaitText(n.pull || pull)} 때 수집`}`)})`);
  return parts.join(' · ');
}

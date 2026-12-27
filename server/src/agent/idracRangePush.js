/**
 * 엣지 iDRAC 스캔 대역 요약 → 중앙(v3.124.0 — iDRAC 법인 전환 5-1 단계 · docs/design/corp-federation-idrac/).
 *
 * 엣지 자기 idrac-scan-ranges.json 가운데 **이 엣지가 직접 스캔하는 대역**의 요약(id · 서비스 · 대역 · 켜짐 · 등록 방식 · 마지막 스캔 시각 · 발견 수 · 인증 실패 수)과
 * 스캔 주기를 `/api/central/idrac-range-report` 로 올린다. 계정 · 비밀번호 · '계정 있음' 여부 · 법인은 싣지 않는다(계정은 법인만 · 법인 귀속은 중앙이 정한다).
 *  - 대역 글의 주석('#' 뒤)은 떼고 스캔 가능한 조각만 싣는다 — 못 쓰는 조각은 수만(badTokens).
 *  - 판 번호 · 못 읽음 규칙은 vCenter 등록 요약(agent/vcRegistryPush.js)과 같다. 5-1 단계는 중앙 동작을 바꾸지 않는다(대조 보기만).
 * 무음 실패 금지: 결과는 `_last` 와 콘솔(같은 사유 10분에 한 번)에 남고 edgelog/spec.js 에 'push.idracranges' 로 등재된다.
 */
import crypto from 'node:crypto';
import { config, currentVersion } from '../config.js';
import { createChangeLogger } from '../util/logThrottle.js';
import { resilientFetch } from '../util/resilientFetch.js';
import { envPositive } from '../util/envNumber.js';
import { numOrNull } from '../util/numOrNull.js';
import { listScanRanges, scanRangesLoadError, saveHandedRange, scannedAsIs } from '../idrac/scanRanges.js';
import { idracScanStatus } from '../idrac/scanPoller.js';
import { ipTokens, tokenInterval } from '../idrac/iprange.js';
import { logAudit } from '../audit.js';
import { classifyCentral404 } from './central404.js';
import { agentHeaders, withAgentQuery } from './agentNameCarry.js';

const INTERVAL_MS = envPositive(process.env.IDRAC_RANGE_PUSH_INTERVAL_MS, 300_000);
const MAX_ITEMS = 500;       // 중앙 EDGE_RANGE_MAX_ITEMS 와 같은 값 — 넘는 항목은 수(omitted)만 보낸다(본문이 1MB 를 넘어 413 으로 전부 잃지 않게)
const MAX_TOKENS = 10_000;   // 중앙 EDGE_RANGE_MAX_TOKENS 와 같은 값(본문 1MB 아래) — 시험이 대조한다

let timer = null;
let running = false;
let unsupportedUntil = 0;
let last = null;
let lastGen = 0;
const _logChange = createChangeLogger({ windowMs: 10 * 60_000 });

/** 이 엣지가 직접 스캔하는 대역인가(스캔 주체가 빈 값 · __local__). */
const isLocalRange = (e) => { const a = String(e?.agent || '').trim(); return !a || a === '__local__'; };

/** 마지막 스캔의 결과(순수) — 보류 · 결과 대기는 스캔한 것이 아니라 싣지 않는다(null). auth = 찾은 서버 없이 로그인만 실패(화면 '확인 필요' 와 같은 판정).
 *   own = 이 엣지에 자기 비밀번호로 등록돼 있어 로그인하지 않은 대수(일괄 변경이 난수로 바꾼 장비 등) · ownFailed = 그런 장비가 대역 비밀번호를 거부한 대수(authFailed 에 들어 있다 — 거부가 당연하니 계정 잘못이 아니다). */
export function lastScanOf(r) {
  if (!r || typeof r !== 'object' || r.held || r.pending || r.delegated) return null;
  const at = numOrNull(r.at); if (at == null || at <= 0) return null;
  const found = numOrNull(r.found); const authFailed = numOrNull(r.authFailed);
  const own = numOrNull(r.ownPasswordSkipped) || 0; const ownFailed = Math.min(numOrNull(r.ownPasswordFailed) || 0, authFailed || 0);
  const state = r.error || numOrNull(r.scanned) == null ? 'fail' : r.stopped ? 'stopped' : (!found && ((authFailed || 0) - ownFailed > 0 || (numOrNull(r.authSkipped) || 0) > 0)) ? 'auth' : 'ok';
  const authSkipped = numOrNull(r.authSkipped);
  return { at, state, found, authFailed, ...(authSkipped ? { authSkipped } : {}), ...(own ? { own } : {}), ...(ownFailed ? { ownFailed } : {}), ...(r.handedReq ? { req: String(r.handedReq).slice(0, 64) } : {}) };   // 직전 인증 실패로 건너뛴 대수(v3.125 — 인증 실패가 풀린 것이 아니다)
}

/** 대역 한 항목 → 요약(아는 칸만 · 비밀 없음). budget.left = 이 본문에 더 실을 수 있는 조각 수. 중앙이 다시 정제한다(이중). */
export function summarizeRange(e, budget = { left: MAX_TOKENS }) {
  if (!e || typeof e !== 'object' || !String(e.id ?? '')) return null;
  const ranges = []; let badTokens = 0; let cut = false;
  for (const t of ipTokens((e.ranges || []).join('\n'))) {
    if (t.length > 64 || tokenInterval(t).error) { badTokens += 1; continue; }
    if (budget.left <= 0) { cut = true; break; }
    budget.left -= 1; ranges.push(t);
  }
  const last = lastScanOf(e.lastRun);
  if (last && scannedAsIs(e)) last.cur = 1;   // v3.128: 지금 저장된 대역 · 계정으로 돈 스캔
  return {
    id: String(e.id), service: String(e.service ?? '').slice(0, 128), ranges, ...(badTokens ? { badTokens } : {}), ...(cut ? { rangesTruncated: true } : {}),
    enabled: e.enabled !== false, mode: e.mode === 'replace-datacenter' ? 'replace-datacenter' : 'merge',
    ...(last ? { last } : {}), ...(e.handed?.copy ? { copy: 1 } : {}), ...(e.handed?.holds ? { holds: 1 } : {}),   // copy = 중앙이 넣어 준 그대로(v3.125) · holds = 넘겨받은 계정이 지금도 다 있다
  };
}

/** 보낼 본문 — 대역 파일을 못 읽었으면 unreadable(목록 없이). */
export function buildIdracRangeReport(now = Date.now(), { loadError = scanRangesLoadError, list = listScanRanges, status = idracScanStatus } = {}) {
  lastGen = Math.max(now, lastGen + 1);
  let le = null;
  try { le = loadError(); } catch (e) { le = { readError: true, code: String(e?.code || 'error') }; }
  // v3.125: handover 1 = 이 엣지는 대역 넘겨받기를 안다(중앙은 이 표시가 있는 엣지에만 보낸다) · 못 읽는 중이면 싣지 않는다.
  if (le) return { v: 1, gen: lastGen, edgeAt: now, unreadable: { code: String(le.code || (le.readError ? 'read-error' : 'corrupt')).slice(0, 40) } };
  const items = []; let notLocal = 0; let omitted = 0; const budget = { left: MAX_TOKENS };
  for (const e of list()) {
    if (!isLocalRange(e)) { notLocal += 1; continue; }
    if (items.length >= MAX_ITEMS) { omitted += 1; continue; }
    const s = summarizeRange(e, budget); if (s) items.push(s);
  }
  let intervalMs = null; try { intervalMs = config.idrac.enabled ? numOrNull(status().intervalMs) : 0; } catch { intervalMs = null; }
  return { v: 1, gen: lastGen, edgeAt: now, handover: 1, scanReq: 1, scanRun: _scanRun, ver: String(currentVersion() || '').slice(0, 32), items, ...(notLocal ? { notLocal } : {}), ...(omitted ? { omitted } : {}), ...(intervalMs != null ? { intervalMs } : {}) };
}

/**
 * v3.125(5-2 전환 절차 가): 중앙이 요약 응답에 실어 한 번 넘겨준 대역을 자기 저장소에 넣고 결과를 회신한다. 계정 값은 로그 · 기록 · 상태에 싣지 않는다.
 *   회신이 끝내 실패해도 저장한 대역은 둔다(엣지 자기 대역이다) — 중앙은 '회신 없음' 으로 아무것도 바꾸지 않는다.
 */
async function acceptHandovers(list) {
  const results = list.slice(0, 50).map((h) => {
    let r; try { r = saveHandedRange(h); } catch { r = { ok: false, reason: '엣지 내부 오류로 저장하지 못했습니다' }; }
    const name = String(h?.service || h?.id || '').slice(0, 80);
    logAudit({ user: 'central', action: '중앙에서 iDRAC 스캔 대역 넘겨받음', target: name, detail: r.ok ? (r.existing ? `같은 대역이 이미 있어 그대로 둠${r.filled ? ` · 비어 있던 계정 ${r.filled}개를 채움` : ''}` : `대역 ${(h.ranges || []).length}개 저장${r.replaced ? ` · 중앙에서 없어진 항목의 옛 사본 ${r.replaced}개를 바꿔 넣음` : ''}`) : `저장하지 못함 — ${r.reason}`, ...(r.ok ? {} : { result: 'fail' }) });
    return { reqId: String(h?.reqId || '').slice(0, 64), ...r };
  });
  const out = { at: Date.now(), saved: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, replied: false };
  try {
    const res = await resilientFetch(withAgentQuery(`${config.agent.centralUrl}/api/central/idrac-range-handover-result`, config.agent.name), {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...agentHeaders(config.agent.name), 'X-Central-Token': config.agent.centralToken },
      body: JSON.stringify({ v: 1, results }), timeoutMs: 30_000, retries: 3,
    });
    out.replied = res.ok;
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
  } catch (e) { console.warn(`[idrac-range-push] 넘겨받은 대역의 저장 결과를 중앙에 알리지 못했습니다: ${String(e?.message || e).slice(0, 160)}`); }
  return out;
}

/** 중앙이 돌려준 '중앙에서 본 내 대역'(v3.127) — 아는 칸만 · 상한. 배열이 아니면 null(모름 · 옛 중앙). site null = 중앙이 데이터센터 원장을 못 읽음. */
export function sanitizeCentralView(v) {
  if (!Array.isArray(v)) return null;
  const s = (x, n) => (typeof x === 'string' ? x.slice(0, n) : '');
  return v.slice(0, MAX_ITEMS).filter((x) => x && typeof x === 'object' && s(x.id, 128)).map((x) => ({ id: s(x.id, 128), state: ['corp', 'pending', 'switching', 'central'].includes(x.state) ? x.state : '',
    corp: s(x.corp, 80), site: x.site === null ? null : s(x.site, 80) }));
}

/** 지금 안고 있는 중앙 스캔 요청 번호(없으면 '') — 중앙이 '끝 회신을 잃은 요청' 을 6시간 기다리지 않게 요약에 싣는다. */
let _scanRun = '';
export const rangeScanRun = () => _scanRun;
export function setRangeScanRun(reqId) { _scanRun = String(reqId || '').slice(0, 64); }

export async function pushIdracRangesNow() {
  if (!config.agent.centralUrl) return { ok: false, reason: 'CENTRAL_URL 미설정' };
  if (!config.agent.centralToken) return { ok: false, reason: '중앙 토큰 미설정' };
  if (running) return { ok: false, reason: '이전 보내기 진행 중(겹침 방지)' };
  if (Date.now() < unsupportedUntil) return { ok: false, reason: '중앙이 이 기능을 지원하지 않습니다(백오프 중)' };
  running = true;
  const startedAt = Date.now();
  let body = null;
  try {
    body = buildIdracRangeReport(startedAt);
    const res = await resilientFetch(withAgentQuery(`${config.agent.centralUrl}/api/central/idrac-range-report`, config.agent.name), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...agentHeaders(config.agent.name), 'X-Central-Token': config.agent.centralToken },
      body: JSON.stringify(body),
      timeoutMs: 30_000, retries: 1,
    });
    if (res.status === 404) {
      const c = await classifyCentral404(res);
      if (c.kind === 'no-endpoint') unsupportedUntil = Date.now() + 3_600_000;
      throw Object.assign(new Error(c.reason), { status: 404, kind: c.kind });
    }
    let data = null;
    try { data = await res.json(); } catch { data = null; }
    if (!res.ok || !data?.ok) throw Object.assign(new Error(data?.reason || `HTTP ${res.status}`), { status: res.status });
    const gen = numOrNull(data.gen);
    last = { at: Date.now(), ms: Date.now() - startedAt, ok: true, status: 200, sent: body.items ? body.items.length : 0, unreadable: body.unreadable?.code || '',
      accepted: Number(data.accepted) || 0, dropped: Number(data.dropped) || 0, truncated: Number(data.truncated) || 0, stale: data.stale === true, reason: '',
      gen: gen != null && gen > 0 ? gen : null, needAgentToken: data.needAgentToken === true, centralView: sanitizeCentralView(data.centralView) };   // 중앙이 받은 판 · 공유 토큰이면 승인 대기로만
    if (Array.isArray(data.handover) && data.handover.length) last.handover = await acceptHandovers(data.handover);
    if (last.needAgentToken && _logChange('need-token', '1')) console.warn('[idrac-range-push] 공유 토큰으로 보냈습니다 — 중앙은 이 대역을 \'승인 대기 — 개별 토큰 필요\' 로만 둡니다. 중앙에서 이 엣지의 개별 토큰을 발급해 설정하세요.');
    if (body.unreadable && _logChange('unreadable', body.unreadable.code)) console.warn(`[idrac-range-push] iDRAC 스캔 대역 파일을 읽지 못해(${body.unreadable.code}) 목록 없이 '못 읽음' 만 중앙에 알렸습니다`);
    if ((last.dropped || last.truncated) && _logChange('dropped', `${last.dropped}/${last.truncated}`)) console.warn(`[idrac-range-push] 중앙이 대역 요약 ${last.dropped}건(형식 · 중복) · ${last.truncated}건(상한)을 받지 않았습니다`);
    return { ...last };
  } catch (e) {
    last = { at: Date.now(), ms: Date.now() - startedAt, ok: false, status: e?.status || 0, sent: body?.items ? body.items.length : 0, reason: String(e?.message || e).slice(0, 300) };
    if (_logChange('push', `${last.status} ${last.reason}`)) console.warn(`[idrac-range-push] 중앙으로 iDRAC 스캔 대역 요약을 보내지 못했습니다(다음 주기에 다시 보냅니다): ${last.status ? `HTTP ${last.status} — ` : ''}${last.reason}`);
    return { ...last };
  } finally {
    running = false;
  }
}

export function idracRangePushStatus() {
  return {
    enabled: !!config.agent.centralUrl && !!config.agent.centralToken,
    centralUrl: config.agent.centralUrl || '',
    agent: config.agent.name || '',
    intervalMs: INTERVAL_MS,
    unsupportedUntil: unsupportedUntil || null,
    last,
  };
}

export function startIdracRangePush() {
  if (timer) return;
  if (!config.agent.centralUrl || !config.agent.centralToken) return;
  const jitter = config.agent.name ? crypto.createHash('sha1').update(String(config.agent.name)).digest()[3] % 60_000 : Math.floor(Math.random() * 60_000);
  setTimeout(() => {
    pushIdracRangesNow().catch(() => {});
    timer = setInterval(() => { pushIdracRangesNow().catch(() => {}); }, INTERVAL_MS);
    timer.unref?.();
  }, 50_000 + jitter).unref?.();
  console.log(`[idrac-range-push] iDRAC 스캔 대역 요약 중앙 보내기 시작 → ${config.agent.centralUrl} (${Math.round(INTERVAL_MS / 1000)}초 주기)`);
}

export function _resetIdracRangePushForTest() { running = false; unsupportedUntil = 0; last = null; lastGen = 0; if (timer) { clearInterval(timer); timer = null; } }
export const _LIMITS_FOR_TEST = { items: MAX_ITEMS, tokens: MAX_TOKENS };

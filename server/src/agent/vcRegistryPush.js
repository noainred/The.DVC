/**
 * 엣지 vCenter 등록 요약 → 중앙(v3.107.0 — vCenter 법인 전환 시안 1판 1단계 · docs/design/corp-federation-vcenter/).
 *
 * 엣지 자기 vcenters.json 에서 **비밀 없는 요약**(id · 이름 · 주소(스킴+호스트[:포트]) · 켜짐 · 점검중 · 도시 · 국가 · 좌표)을 만들어
 * `/api/central/vc-registry-report` 로 올린다. 계정 · 비밀번호 · 지역(region)은 싣지 않는다(지역은 중앙이 주인 — 범위 판정 입력).
 *  - 판 번호(gen) = max(지금 ms, 직전 gen + 1) — 같은 프로세스 안에서 늘 커진다. 중앙은 직전 수신 뒤 15분 안에 온 더 작은 판만 버린다.
 *  - 등록부를 못 읽었으면(읽기 오류 · 손상) 목록 없이 `unreadable` 만 보낸다 — 마지막으로 읽은 목록을 '지금 등록' 으로 올리지 않는다.
 *  - 1단계는 중앙 동작을 바꾸지 않는다(대조 보기만). 그래서 매 주기 통째로 보낸다(엣지당 vCenter 수십 대 — 수 KB).
 * 무음 실패 금지: 결과는 `_last` 와 콘솔(같은 사유 10분에 한 번)에 남고 edgelog/spec.js 에 'push.vcregistry' 로 등재된다.
 */
import crypto from 'node:crypto';
import { config } from '../config.js';
import { createChangeLogger } from '../util/logThrottle.js';
import { resilientFetch } from '../util/resilientFetch.js';
import { envPositive } from '../util/envNumber.js';
import { loadRegistry, registryLoadError } from '../vcenter/registry.js';
import { classifyCentral404 } from './central404.js';
import { agentHeaders, withAgentQuery } from './agentNameCarry.js';

const INTERVAL_MS = envPositive(process.env.VC_REGISTRY_PUSH_INTERVAL_MS, 300_000);

let timer = null;
let running = false;
let unsupportedUntil = 0;
let last = null;
let lastGen = 0;
const _logChange = createChangeLogger({ windowMs: 10 * 60_000 });

/** 등록부 한 항목 → 요약(아는 칸만 · 비밀 없음). 중앙이 다시 정제한다(이중). */
export function summarizeVc(v) {
  if (!v || typeof v !== 'object') return null;
  const id = typeof v.id === 'string' || typeof v.id === 'number' ? String(v.id) : '';
  if (!id) return null;
  let host = '';
  try { const u = new URL(String(v.host || '')); if (u.protocol === 'https:' || u.protocol === 'http:') host = `${u.protocol}//${u.host}`; } catch { host = ''; }
  const loc = v.location && typeof v.location === 'object' ? v.location : {};
  // v3.111(설계 정렬 V8): 수집 주기 · 시한도 싣는다(법인이 주인 — 중앙은 보기만). 수가 아니면 싣지 않는다(중앙은 모름으로 본다).
  const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : (typeof x === 'string' && x.trim() !== '' && Number.isFinite(Number(x)) ? Number(x) : null));
  const poll = num(v.pollIntervalSec); const to = num(v.timeoutMs);
  return {
    id, name: String(v.name ?? '').slice(0, 128), host, enabled: v.enabled !== false, maintenance: v.maintenance === true,
    ...(poll != null ? { pollIntervalSec: poll } : {}), ...(to != null ? { timeoutMs: to } : {}),
    location: { city: String(loc.city ?? '').slice(0, 64), country: String(loc.country ?? '').slice(0, 64), lat: Number.isFinite(loc.lat) ? loc.lat : null, lon: Number.isFinite(loc.lon) ? loc.lon : null },
  };
}

/** 중앙 응답의 centralView 정제(아는 칸만 · 상한) — 없거나 배열이 아니면 null(모름). */
export function sanitizeCentralView(v) {
  if (!Array.isArray(v)) return null;
  const str = (x, n) => (typeof x === 'string' ? x.slice(0, n) : '');
  return v.slice(0, 500).filter((x) => x && typeof x === 'object' && typeof x.id === 'string')
    .map((x) => ({ id: str(x.id, 128), state: str(x.state, 32), label: str(x.label, 64), region: str(x.region, 64), ...(typeof x.datacenter === 'string' ? { datacenter: str(x.datacenter, 64) } : {}), ...(typeof x.note === 'string' ? { note: str(x.note, 200) } : {}) }));
}

/** 보낼 본문 — 등록부를 못 읽었으면 unreadable. */
export function buildVcRegistryReport(now = Date.now(), { loadError = registryLoadError, load = loadRegistry } = {}) {
  lastGen = Math.max(now, lastGen + 1);
  let le = null;
  try { le = loadError(); } catch (e) { le = { readError: true, code: String(e?.code || 'error') }; }
  if (le) return { v: 1, gen: lastGen, edgeAt: now, unreadable: { code: String(le.code || (le.readError ? 'read-error' : 'corrupt')).slice(0, 40) } };
  const items = [];
  for (const v of load()) { const s = summarizeVc(v); if (s) items.push(s); }
  return { v: 1, gen: lastGen, edgeAt: now, items };
}

export async function pushVcRegistryNow() {
  if (!config.agent.centralUrl) return { ok: false, reason: 'CENTRAL_URL 미설정' };
  if (!config.agent.centralToken) return { ok: false, reason: '중앙 토큰 미설정' };
  if (running) return { ok: false, reason: '이전 보내기 진행 중(겹침 방지)' };
  if (Date.now() < unsupportedUntil) return { ok: false, reason: '중앙이 이 기능을 지원하지 않습니다(백오프 중)' };
  running = true;
  const startedAt = Date.now();
  let body = null;
  try {
    body = buildVcRegistryReport(startedAt);
    const res = await resilientFetch(withAgentQuery(`${config.agent.centralUrl}/api/central/vc-registry-report`, config.agent.name), {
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
    last = { at: Date.now(), ms: Date.now() - startedAt, ok: true, status: 200, sent: body.items ? body.items.length : 0, unreadable: body.unreadable?.code || '',
      accepted: Number(data.accepted) || 0, dropped: Number(data.dropped) || 0, truncated: Number(data.truncated) || 0, stale: data.stale === true, reason: '',
      // v3.109: 중앙에서 본 내 등록(법인 관리 · 승인 대기 · 중앙 관리 …) — 엣지 화면이 보여 준다. 옛 중앙은 싣지 않는다(null = 모름).
      centralView: sanitizeCentralView(data.centralView), autoAdded: Number(data.corpAuto?.added) || 0,
      // v3.111(V16): 중앙이 받은(보관한) 판 — 엣지 화면 맨 위 한 줄. 옛 중앙은 싣지 않는다(null = 모름).
      gen: Number.isFinite(Number(data.gen)) && Number(data.gen) > 0 ? Number(data.gen) : null,
      // v3.111(V4): 공유 토큰으로 보냈다 — 중앙은 받아 두기만 하고 '승인 대기 — 개별 토큰 필요' 로 보인다(무음 금지: 상태 · 콘솔).
      needAgentToken: data.needAgentToken === true };
    if (last.needAgentToken && _logChange('need-token', '1')) console.warn('[vc-registry-push] 공유 토큰으로 보냈습니다 — 중앙은 이 등록을 \'승인 대기 — 개별 토큰 필요\' 로만 둡니다. 중앙에서 이 엣지의 개별 토큰을 발급해 설정하세요.');
    if (body.unreadable && _logChange('unreadable', body.unreadable.code)) console.warn(`[vc-registry-push] vCenter 등록부를 읽지 못해(${body.unreadable.code}) 목록 없이 '못 읽음' 만 중앙에 알렸습니다`);
    if ((last.dropped || last.truncated) && _logChange('dropped', `${last.dropped}/${last.truncated}`)) console.warn(`[vc-registry-push] 중앙이 vCenter 요약 ${last.dropped}건(형식 · 중복) · ${last.truncated}건(상한)을 받지 않았습니다`);
    return { ...last };
  } catch (e) {
    last = { at: Date.now(), ms: Date.now() - startedAt, ok: false, status: e?.status || 0, sent: body?.items ? body.items.length : 0, reason: String(e?.message || e).slice(0, 300) };
    if (_logChange('push', `${last.status} ${last.reason}`)) console.warn(`[vc-registry-push] 중앙으로 vCenter 등록 요약을 보내지 못했습니다(다음 주기에 다시 보냅니다): ${last.status ? `HTTP ${last.status} — ` : ''}${last.reason}`);
    return { ...last };
  } finally {
    running = false;
  }
}

export function vcRegistryPushStatus() {
  return {
    enabled: !!config.agent.centralUrl && !!config.agent.centralToken,
    centralUrl: config.agent.centralUrl || '',
    agent: config.agent.name || '',
    intervalMs: INTERVAL_MS,
    unsupportedUntil: unsupportedUntil || null,
    last,
  };
}

export function startVcRegistryPush() {
  if (timer) return;
  if (!config.agent.centralUrl || !config.agent.centralToken) return;
  const jitter = config.agent.name ? crypto.createHash('sha1').update(String(config.agent.name)).digest()[2] % 60_000 : Math.floor(Math.random() * 60_000);
  setTimeout(() => {
    pushVcRegistryNow().catch(() => {});
    timer = setInterval(() => { pushVcRegistryNow().catch(() => {}); }, INTERVAL_MS);
    timer.unref?.();
  }, 45_000 + jitter).unref?.();
  console.log(`[vc-registry-push] vCenter 등록 요약 중앙 보내기 시작 → ${config.agent.centralUrl} (${Math.round(INTERVAL_MS / 1000)}초 주기)`);
}

export function _resetVcRegistryPushForTest() { running = false; unsupportedUntil = 0; last = null; lastGen = 0; if (timer) { clearInterval(timer); timer = null; } }

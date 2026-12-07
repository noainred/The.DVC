/**
 * agent/invLivePush.js — 엣지 → 중앙: 인벤토리 보관(오프라인 포함 전체 내보내기)의 실시간 전용 칸(v3.86 · 결정 D2).
 *
 * 배경: 중앙은 엣지에 위임된(collectMode='site') vCenter 에 로그인하지 않는다(고RTT · 법인 로컬 원칙 — CLAUDE.md). 그래서 NIC MAC · UUID · 생성일 ·
 *   디스크 파일처럼 내보낼 때 vCenter 에 조회하는 칸(vcenter/vmExport.buildVmExport)은 그 vCenter 가 끊기면 중앙 보관본에 없다.
 *   엣지가 자기 vCenter 의 그 칸을 하루 한 번 떠서 올리면, 중앙의 다음 일 세대(invarchive/service.js runDaily)가 싣는다.
 *
 * guestDiskPush.js 와 같은 모양(CLAUDE.md 엣지 규약): single-flight · vCenter 하나 실패가 나머지를 막지 않음 · 위임받은 것 · 목 · 비활성 제외 ·
 *   gzip(중앙 BIG_JSON 등록) · 0건이어도 상태(_last)를 남긴다(무음 실패 금지 — edgelog/spec.js 'push.invLive') · 중앙 응답의 dropped 를 읽는다.
 * 조각(5축 P2): vCenter 하나를 LIVE_CHUNK 대씩 나눠 보낸다(chunk · chunks · batch — 중앙이 모아 다 오면 받는다). 본문 상한(16MB)에 걸리지 않게.
 * 긴급중단(5축 S1): 이 엣지가 긴급중단이면 vCenter 에 로그인하지 않는다(실행 진입 · vCenter 마다) — 상태에 emergencyStop.
 * 재시도(반증 2회차 2-6): 실패한 vCenter 만 한 시간 뒤 **한 번** — 재시도가 또 실패해도 다시 걸지 않는다(다음 주기에). 예전에는 매시간 모든 vCenter 에 로그인했다.
 */
import { randomBytes } from 'node:crypto';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { config } from '../config.js';
import { reqTimeoutMs } from './envTimeout.js';
import { store } from '../store.js';
import { resilientFetch } from '../util/resilientFetch.js';
import { isMockVcenter } from '../mock/generator.js';
import { readCentralReply, dropSummaryOf, mergeDrop, warnDrop } from '../util/centralReply.js';
import { agentNameHeader } from '../util/agentNameHeader.js';
import { agentHostnameHeader } from './agentNameCarry.js';
import { isStopped } from '../security/emergencyStop.js';

const LIVE_CHUNK = 1500;                      // 한 조각 VM 수 상한
const LIVE_CHUNK_BYTES = 6 * 1_048_576;      // 한 조각 본문(압축 전 JSON) 상한 — 중앙 BIG_JSON 해제 뒤 16MB 안에 넉넉히(디스크 · NIC 가 많은 VM 이 몰려도 413 이 나지 않게 · 반증 3회차 추정)
/** 항목을 조각으로 — VM 수 · 본문 크기 둘 다 상한 안. 항목 하나가 상한보다 크면 그 하나로 한 조각(중앙 정제가 자른다). */
export function chunkLiveItems(items, maxN = LIVE_CHUNK, maxBytes = LIVE_CHUNK_BYTES) {
  const out = []; let cur = []; let bytes = 0;
  for (const it of items) {
    const n = JSON.stringify(it).length + 1;
    if (cur.length && (cur.length >= maxN || bytes + n > maxBytes)) { out.push(cur); cur = []; bytes = 0; }
    cur.push(it); bytes += n;
  }
  if (cur.length) out.push(cur);
  return out;
}

const gzipAsync = promisify(zlib.gzip);
const PUSH_GZIP = process.env.AGENT_PUSH_GZIP !== 'false';

let timer = null;
let last = null;       // { at, sent, skipped, errors, bytes, gzBytes, ms }
let running = false;   // single-flight
let retry = null;      // 실패 뒤 한 번 더(한 시간 뒤)

function headers(extra = {}) {
  return {
    'Content-Type': 'application/json',
    ...agentHostnameHeader(),
    ...agentNameHeader(config.agent.name),
    ...extra,
    ...(config.agent.centralToken ? { 'X-Central-Token': config.agent.centralToken } : {}),
  };
}

let _liveOf = null;   // 시험 전용 — 실시간 조회 대체(로그인 판정 포함)
export function _setInvLiveForTest(fn) { _liveOf = fn || null; }
/** 시험 전용 — 주기 타이머가 켜진 것처럼(재시도 예약 경로) · 예약된 재시도 보기/지우기. */
export function _invLiveTimerForTest(on) { if (on) timer = timer || { unref() {} }; else timer = null; if (retry && !on) { clearTimeout(retry); retry = null; } return { retryPending: !!retry }; }
async function pushOne(vc) {
  const { buildVmExport, liveAvailability } = await import('../vcenter/vmExport.js');
  const av = _liveOf ? { state: 'ok' } : liveAvailability(vc.id);
  if (av.state !== 'ok') return { skipped: true, why: av.state };   // 데모 · 접속 정보 없음 · 점검중 · 인증 정지 — 로그인하지 않는다
  const L = await (_liveOf || buildVmExport)(vc.id);
  if (!L?.enriched) return { skipped: true, why: L?.enrichBlocked ? 'blocked' : 'failed' };
  if (!L.details.size) return { skipped: true, why: 'empty' };   // 빈 조회는 올리지 않는다(중앙의 앞 조회분을 지우지 않게)
  const parts = chunkLiveItems([...L.details]);
  const chunks = parts.length;
  const batch = randomBytes(9).toString('base64url');
  let bytes = 0; let gzBytes = 0; let drop = null;
  for (let i = 0; i < chunks; i++) {
    const json = Buffer.from(JSON.stringify({
      agent: config.agent.name, source: vc?.mock === true ? 'mock' : config.dataSource,
      vcenterId: vc.id, vcenterName: vc.name || vc.id, total: L.total, batch, chunk: i, chunks, items: parts[i], generatedAt: Date.now(),
    }));
    let body = json; let hdrs = headers();
    if (PUSH_GZIP) { try { body = await gzipAsync(json); hdrs = headers({ 'Content-Encoding': 'gzip' }); } catch { body = json; } }
    const res = await resilientFetch(`${config.agent.centralUrl}/api/central/inv-live`, {
      method: 'POST', headers: hdrs, body, timeoutMs: reqTimeoutMs(process.env.AGENT_INVLIVE_PUSH_TIMEOUT_MS, 180_000), retries: 1,
    });
    if (!res.ok) throw new Error(`inv-live -> ${res.status}${res.status === 413 ? '(본문이 중앙 상한보다 큼)' : res.status === 409 ? '(중앙이 묶음을 완성하지 못함 — 다음에 처음부터)' : ''} · 조각 ${i + 1}/${chunks}`);
    const reply = await readCentralReply(res);
    // 마지막 조각인데 중앙이 아직 덜 모였다고 답하면 받은 것이 아니다 — '보냄' 으로 세지 않는다(반증 3회차 N3 · 옛 중앙은 409 대신 partial 로 답한다)
    if (i === chunks - 1 && reply?.partial) throw new Error(`inv-live -> 중앙이 조각 ${Number(reply.received) || '?'}/${chunks} 만 받았습니다(다음에 처음부터)`);
    const d = dropSummaryOf(reply);
    if (d) drop = mergeDrop(drop, d);
    bytes += json.length; gzBytes += body.length;
  }
  return { bytes, gzBytes, vms: L.details.size, chunks, drop };
}

/** 주기 · 수동 진입(인자 없음 — test/edgeSweep2574 IMP-06 이 진입 함수 모양으로 찾는다). */
export async function pushInvLiveNow() { return pushInvLive(); }
/** 실패한 vCenter 만 한 번 다시(재시도 회차 — 또 실패해도 다시 걸지 않는다 · 반증 2회차 2-6). */
export async function retryInvLiveFailed(ids) { return pushInvLive({ only: Array.isArray(ids) ? ids : [], isRetry: true }); }
/**
 * @param {{ only?: string[]|null, isRetry?: boolean }} [o] only — 이 vCenter 만(재시도) · isRetry — 재시도 회차(실패해도 다시 걸지 않는다)
 */
async function pushInvLive({ only = null, isRetry = false } = {}) {
  if (running) return { ok: false, reason: '이전 실시간 칸 push 진행 중(겹침 방지)' };
  if (isStopped()) {
    last = { at: Date.now(), sent: 0, skipped: 0, errors: [], emergencyStop: true, note: '긴급중단 중이라 vCenter 에 로그인하지 않았습니다 — 해제 뒤 다음 주기에 올립니다' };
    return { ok: false, emergencyStop: true, reason: '긴급중단 중' };
  }
  const snap = store.get();
  if (!snap?.vcenters?.length) {
    last = { at: Date.now(), sent: 0, skipped: 0, errors: [], note: '이 엣지에 수집 대상 vCenter 가 없습니다(보낼 실시간 칸 없음)' };
    return { ok: false, reason: '수집된 vCenter 없음' };
  }
  running = true;
  const started = Date.now();
  let sent = 0; let skipped = 0; let bytes = 0; let gzBytes = 0; let vms = 0; const errors = []; const failedIds = []; const skips = {}; let drop = null; let stopped = false;
  const onlySet = Array.isArray(only) ? new Set(only.map(String)) : null;
  try {
    for (const vc of snap.vcenters) {
      if (onlySet && !onlySet.has(String(vc.id))) continue;
      if (isStopped()) { stopped = true; break; }   // 도는 사이 긴급중단 — 남은 vCenter 에 로그인하지 않는다
      if (!vc.id || vc.status === 'disabled' || vc.collectSource === 'site') { skipped++; continue; }
      if (vc.mock === true || isMockVcenter(vc)) { skipped++; continue; }
      try {
        const r = await pushOne(vc);
        if (r.skipped) { skipped++; skips[r.why] = (skips[r.why] || 0) + 1; continue; }
        sent++; bytes += r.bytes || 0; gzBytes += r.gzBytes || 0; vms += r.vms || 0;
        if (r.drop) { drop = mergeDrop(drop, r.drop); warnDrop('inv-live', r.drop); }
      } catch (e) {
        failedIds.push(String(vc.id));
        errors.push(`${vc.id}: ${String(e?.message || e).slice(0, 200)}`);
        console.warn(`[inv-live] ${vc.id} 실패: ${String(e?.message || e).slice(0, 200)}`);
      }
    }
  } finally { running = false; }
  last = { at: Date.now(), sent, skipped, ...(Object.keys(skips).length ? { skips } : {}), errors, vms, bytes, gzBytes, ms: Date.now() - started, gzip: PUSH_GZIP,
    ...(drop ? { drop } : {}), ...(stopped ? { emergencyStop: true } : {}), ...(isRetry ? { retry: true } : {}) };
  // 실패한 vCenter 만 한 시간 뒤 한 번 더(중앙 재시작 직후 골격 스냅샷이라 400 이었던 경우 등). 재시도 회차는 다시 걸지 않는다(반증 2회차 2-6). 겹쳐 걸지 않는다.
  if (failedIds.length && !isRetry && !retry && timer) {
    const ids = failedIds.slice();
    retry = setTimeout(() => { retry = null; retryInvLiveFailed(ids).catch(() => {}); }, 3_600_000); retry.unref?.();
  }
  if (!sent && !errors.length) console.log(`[inv-live] 보낼 실시간 칸이 없습니다(건너뜀 ${skipped}곳${Object.keys(skips).length ? ` — ${Object.entries(skips).map(([k, n]) => `${k} ${n}`).join(' · ')}` : ''})`);
  return { ok: errors.length === 0 && !stopped, sent, skipped, errors, vms, bytes, gzBytes, ...(drop ? { drop } : {}), ...(stopped ? { emergencyStop: true } : {}) };
}

export function invLivePushStatus() {
  return { enabled: !!(config.agent.pushInvLive && config.agent.centralUrl), centralUrl: config.agent.centralUrl, intervalMs: config.agent.invLiveIntervalMs, last,
    ...(last?.emergencyStop && isStopped() ? { emergencyStop: true } : {}), retryPending: !!retry };
}

export function startInvLivePush() {
  if (!config.agent.pushInvLive || !config.agent.centralUrl) return;
  // 첫 수집이 자리잡은 뒤(10분) 한 번, 이후 하루 간격. 중앙 일 세대는 36시간 안에 받은 것만 싣는다(invarchive/rules.INBOX_MAX_AGE_MS).
  setTimeout(() => pushInvLiveNow().catch((e) => console.error('[inv-live] 실패:', e.message)), 600_000).unref?.();
  timer = setInterval(() => pushInvLiveNow().catch(() => {}), config.agent.invLiveIntervalMs);
  timer.unref?.();
  console.log(`[inv-live] started → ${config.agent.centralUrl} every ${Math.round(config.agent.invLiveIntervalMs / 3_600_000)}h`);
}

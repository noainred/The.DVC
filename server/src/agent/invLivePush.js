/**
 * agent/invLivePush.js — 엣지 → 중앙: 인벤토리 보관(오프라인 포함 전체 내보내기)의 실시간 전용 칸(v3.86 · 결정 D2).
 *
 * 배경: 중앙은 엣지에 위임된(collectMode='site') vCenter 에 로그인하지 않는다(고RTT · 법인 로컬 원칙 — CLAUDE.md). 그래서 NIC MAC · UUID · 생성일 ·
 *   디스크 파일처럼 내보낼 때 vCenter 에 조회하는 칸(vcenter/vmExport.buildVmExport)은 그 vCenter 가 끊기면 중앙 보관본에 없다.
 *   엣지가 자기 vCenter 의 그 칸을 하루 한 번 떠서 올리면, 중앙의 다음 일 세대(invarchive/service.js runDaily)가 싣는다.
 *
 * guestDiskPush.js 와 같은 모양(CLAUDE.md 엣지 규약): single-flight · vCenter 하나 실패가 나머지를 막지 않음 · 위임받은 것 · 목 · 비활성 제외 ·
 *   gzip(중앙 BIG_JSON 등록) · 0건이어도 상태(_last)를 남긴다(무음 실패 금지 — edgelog/spec.js 'push.invLive') · 중앙 응답의 dropped 를 읽는다.
 */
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
async function pushOne(vc) {
  const { buildVmExport, liveAvailability } = await import('../vcenter/vmExport.js');
  const av = _liveOf ? { state: 'ok' } : liveAvailability(vc.id);
  if (av.state !== 'ok') return { skipped: true, why: av.state };   // 데모 · 접속 정보 없음 · 점검중 · 인증 정지 — 로그인하지 않는다
  const L = await (_liveOf || buildVmExport)(vc.id);
  if (!L?.enriched) return { skipped: true, why: L?.enrichBlocked ? 'blocked' : 'failed' };
  if (!L.details.size) return { skipped: true, why: 'empty' };   // 빈 조회는 올리지 않는다(중앙의 앞 조회분을 지우지 않게)
  const json = Buffer.from(JSON.stringify({
    agent: config.agent.name, source: vc?.mock === true ? 'mock' : config.dataSource,
    vcenterId: vc.id, vcenterName: vc.name || vc.id, total: L.total, items: [...L.details], generatedAt: Date.now(),
  }));
  let body = json; let hdrs = headers();
  if (PUSH_GZIP) { try { body = await gzipAsync(json); hdrs = headers({ 'Content-Encoding': 'gzip' }); } catch { body = json; } }
  const res = await resilientFetch(`${config.agent.centralUrl}/api/central/inv-live`, {
    method: 'POST', headers: hdrs, body, timeoutMs: reqTimeoutMs(process.env.AGENT_INVLIVE_PUSH_TIMEOUT_MS, 180_000), retries: 1,
  });
  if (!res.ok) throw new Error(`inv-live -> ${res.status}${res.status === 413 ? '(본문이 중앙 상한보다 큼)' : ''}`);
  const drop = dropSummaryOf(await readCentralReply(res));
  return { bytes: json.length, gzBytes: body.length, vms: L.details.size, drop };
}

export async function pushInvLiveNow() {
  if (running) return { ok: false, reason: '이전 실시간 칸 push 진행 중(겹침 방지)' };
  const snap = store.get();
  if (!snap?.vcenters?.length) {
    last = { at: Date.now(), sent: 0, skipped: 0, errors: [], note: '이 엣지에 수집 대상 vCenter 가 없습니다(보낼 실시간 칸 없음)' };
    return { ok: false, reason: '수집된 vCenter 없음' };
  }
  running = true;
  const started = Date.now();
  let sent = 0; let skipped = 0; let bytes = 0; let gzBytes = 0; let vms = 0; const errors = []; const skips = {}; let drop = null;
  try {
    for (const vc of snap.vcenters) {
      if (!vc.id || vc.status === 'disabled' || vc.collectSource === 'site') { skipped++; continue; }
      if (vc.mock === true || isMockVcenter(vc)) { skipped++; continue; }
      try {
        const r = await pushOne(vc);
        if (r.skipped) { skipped++; skips[r.why] = (skips[r.why] || 0) + 1; continue; }
        sent++; bytes += r.bytes || 0; gzBytes += r.gzBytes || 0; vms += r.vms || 0;
        if (r.drop) { drop = mergeDrop(drop, r.drop); warnDrop('inv-live', r.drop); }
      } catch (e) {
        errors.push(`${vc.id}: ${String(e?.message || e).slice(0, 200)}`);
        console.warn(`[inv-live] ${vc.id} 실패: ${String(e?.message || e).slice(0, 200)}`);
      }
    }
  } finally { running = false; }
  last = { at: Date.now(), sent, skipped, ...(Object.keys(skips).length ? { skips } : {}), errors, vms, bytes, gzBytes, ms: Date.now() - started, gzip: PUSH_GZIP, ...(drop ? { drop } : {}) };
  // 실패가 있으면 하루를 기다리지 않고 한 시간 뒤 한 번 더(중앙 재시작 직후 골격 스냅샷이라 400 이었던 경우 등 — 반증 추정 항목). 겹쳐 걸지 않는다.
  if (errors.length && !retry && timer) { retry = setTimeout(() => { retry = null; pushInvLiveNow().catch(() => {}); }, 3_600_000); retry.unref?.(); }
  if (!sent && !errors.length) console.log(`[inv-live] 보낼 실시간 칸이 없습니다(건너뜀 ${skipped}곳${Object.keys(skips).length ? ` — ${Object.entries(skips).map(([k, n]) => `${k} ${n}`).join(' · ')}` : ''})`);
  return { ok: errors.length === 0, sent, skipped, errors, vms, bytes, gzBytes, ...(drop ? { drop } : {}) };
}

export function invLivePushStatus() {
  return { enabled: !!(config.agent.pushInvLive && config.agent.centralUrl), centralUrl: config.agent.centralUrl, intervalMs: config.agent.invLiveIntervalMs, last };
}

export function startInvLivePush() {
  if (!config.agent.pushInvLive || !config.agent.centralUrl) return;
  // 첫 수집이 자리잡은 뒤(10분) 한 번, 이후 하루 간격. 중앙 일 세대는 36시간 안에 받은 것만 싣는다(invarchive/rules.INBOX_MAX_AGE_MS).
  setTimeout(() => pushInvLiveNow().catch((e) => console.error('[inv-live] 실패:', e.message)), 600_000).unref?.();
  timer = setInterval(() => pushInvLiveNow().catch(() => {}), config.agent.invLiveIntervalMs);
  timer.unref?.();
  console.log(`[inv-live] started → ${config.agent.centralUrl} every ${Math.round(config.agent.invLiveIntervalMs / 3_600_000)}h`);
}

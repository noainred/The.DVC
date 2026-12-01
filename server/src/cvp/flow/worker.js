/**
 * cvp/flow/worker.js — ⑪ 트래픽 흐름 워커(v3.62): 수신기 시작 · 구간 저장 · 허용 목록 갱신 · 보존 정리 · (중앙) 하루 묶음 · (엣지) 중앙 push.
 *
 * 법인 로컬 · 중앙 통합(루트 CLAUDE.md '백업은 법인 로컬, 통합 로그 · 현황은 중앙'과 같은 모양):
 *   스위치 → (법인 안) 엣지 수신기 → 5분 · 1시간 상위 N → 엣지 DB(5분 fineHours · 시간 edgeHourlyDays) → 중앙(5분 · 시간 상위 N 요약만).
 *   원 레코드 · 패킷 머리는 어디에도 쓰지 않는다. 엣지가 없는 법인은 중앙이 직접 받는다(같은 수신기 — 예외 경로).
 *
 *  - 타이머 60초(재진입 가드 공유): 허용 목록(이 노드 몫 CVP 장비 관리 IP) 갱신 · 장비 통계 저장(5분마다) · 보존 정리(30틱마다 — 기동 첫 틱 금지) ·
 *    중앙 하루 묶음(rollDays) · 엣지 push(보낼 구간이 있거나 상태를 5분 넘게 안 보냈으면 — 꺼져 있으면 1시간에 한 번 '꺼짐' 을 알린다).
 *  - push: 중앙이 받았다고 답한 구간(saved.flow.keys)만 '보냄' 으로 친다. 구버전 중앙(404 · 칸 없음) = 6시간 보류. 하나도 안 받았으면 1시간 보류.
 *    무음 실패 금지 — _lastPush + 콘솔(같은 사유 30분에 1줄) · edgelog/spec.js 등재(push.cvpFlow).
 */
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { config } from '../../config.js';
import { startAdaptiveTimer } from '../../util/adaptiveTimer.js';
import { createChangeLogger } from '../../util/logThrottle.js';
import { readJsonCapped } from '../../util/readCapped.js';
import { agentNameHeader } from '../../util/agentNameHeader.js';
import { postNo503Retry } from '../../util/postNo503Retry.js';
import { readCentralReply } from '../../agent/centralReply.js';
import { classifyCentral404Body } from '../../agent/central404.js';
import { serversForThisNode, registryLoadError, listServers } from '../registry.js';
import * as cvpdb from '../db.js';
import { isMockMode } from '../../mock/demo/flags.js';
import { loadFlowSettings, onFlowSettingsChange } from './settings.js';
import { TOP_FINE_CENTRAL } from './agg.js';
import { startFlowReceiver, setAllowDevices, exporterRows, flowReceiverStatus, syncFlowReceiver } from './receiver.js';
import * as store from './store.js';

const gzipAsync = promisify(zlib.gzip);
const warnLog = createChangeLogger({ windowMs: 30 * 60_000, maxKeys: 64 });
export const TICK_MS = 60_000;
export const PRUNE_EVERY = 30;
export const STATUS_EVERY_MS = 5 * 60_000;
export const PUSH_MAX_ROUNDS = 10;
export const PUSH_BUCKETS = 24;
export const UNSUPPORTED_HOLD_MS = 6 * 3600_000;
export const REFUSED_HOLD_MS = 60 * 60_000;
const isEdge = () => !!config.agent?.centralUrl;

let _timer = null;
let _busy = false;
let _tick = 0;
let _last = null;
let _lastStatusAt = 0;
let _pushing = null;
let _lastPush = null;
let _unsupportedAt = 0;
let _refusedUntil = 0;
let _fails = 0;
let _failUntil = 0;
let _demoSeeded = false;

/** 구간 결과 저장(수신기 onClose). 중앙의 시간 행은 하루 묶음 대상으로 표시한다. */
export async function saveBucket(bucket) {
  // merge: 같은 구간이 두 번 닫혀도(수신 스레드 재기동 · 끄고 켬) 앞의 것을 덮지 않고 합친다(점검 반영 — 예전에는 앞부분이 사라졌다)
  const r = await store.writeBucket({ agent: store.LOCAL_AGENT, ...bucket, dirty: !isEdge(), merge: true });
  if (r.unavailable && warnLog('save', 'db')) console.warn('[cvp-flow] 흐름 DB 를 열지 못해 구간을 저장하지 못했습니다(이 구간 요약은 잃습니다)');
  return r;
}

/** 허용 목록 갱신 — 이 노드 몫 CVP 장비의 관리 IP(엣지 = 위임받은 CVP · 중앙 = 직접 등록). */
export async function refreshAllow() {
  // 점검 F6: 등록부를 못 읽었으면 직전 목록을 지킨다(비우면 정상 장비를 버리고 0 바이트 구간을 쓴다)
  let le = null;
  try { le = registryLoadError(); } catch (e) { le = { reason: e?.message || String(e) }; }
  if (le) { if (warnLog('allow-reg', 'unreadable')) console.warn('[cvp-flow] CVP 등록부를 읽지 못해 흐름 허용 목록을 바꾸지 않았습니다(직전 목록 유지)'); return { unavailable: true }; }
  syncFlowReceiver();
  const mine = new Set(serversForThisNode().map((s) => String(s.id)));
  if (!mine.size) { setAllowDevices([]); return { devices: 0 }; }
  const dl = await cvpdb.listDeviceRows({ agent: cvpdb.LOCAL_AGENT });
  if (dl.unavailable) return { unavailable: true };   // 못 읽었으면 직전 목록 유지(비우지 않는다 — 비우면 정상 장비를 버린다)
  const devs = dl.rows.filter((d) => mine.has(String(d.cvpId)) && d.mgmtIp).map((d) => ({ mgmtIp: d.mgmtIp, cvpId: d.cvpId, key: d.key, hostname: d.hostname }));
  setAllowDevices(devs);
  return { devices: devs.length };
}

/** 5분 행의 상위 N 을 중앙 몫으로 줄인다(순수) — 줄인 만큼은 그 차원의 other 에 더한다. */
export function trimFine(node) {
  const tops = {}; const other = { ...(node.other || {}) };
  for (const [dim, list] of Object.entries(node.tops || {})) {
    const n = TOP_FINE_CENTRAL[dim] ?? 0;
    tops[dim] = list.slice(0, n);
    other[dim] = (other[dim] || 0) + list.slice(n).reduce((a, x) => a + (Number(x[1]) || 0), 0);
  }
  return { ...node, tops, other };
}

/** 중앙 답 → 받은 구간(순수). */
export function flowAckOf(reply) {
  const sv = reply && typeof reply === 'object' ? reply.saved : null;
  if (!sv || typeof sv !== 'object') return { kind: 'unknown', keys: [] };
  if (!sv.flow || typeof sv.flow !== 'object' || !Array.isArray(sv.flow.keys)) return { kind: 'old-central', keys: [] };
  return { kind: 'acked', keys: sv.flow.keys.filter((k) => k && Number.isInteger(k.res) && Number.isInteger(k.ts)) };
}

/** push 에 싣는 수신기 상태(주소 목록은 버린 송신원 16개 — 중앙 화면이 관리자에게만 보인다). */
function receiverForPush() {
  const s = flowReceiverStatus();
  return { enabled: s.enabled, hasCvps: s.hasCvps, active: s.active, startedAt: s.startedAt, sockets: s.sockets, allowDevices: s.allowDevices, extraSources: s.extraSources, maxPps: s.maxPps,
    throttledTotal: s.throttledTotal, budgetThrottled: s.budgetThrottled, rejectedSources: s.rejectedSources, rejected: s.rejected, lastClose: s.lastClose };
}

/** 중앙 답 → 영구히 받지 않을 구간(경계 안 맞음 · 오래됨 · 모양)(순수). 엣지는 이것도 '보냄' 으로 쳐서 다시 보내지 않는다. */
export function flowDropKeysOf(reply) {
  const k = reply?.saved?.flow?.dropKeys;
  return Array.isArray(k) ? k.filter((x) => x && Number.isInteger(x.res) && Number.isInteger(x.ts)) : [];
}
export function pushFlowNow({ statusOnly = false } = {}) {
  if (!isEdge() || !config.agent.centralToken) return Promise.resolve({ ok: false, reason: 'push 비활성화' });
  if (_pushing) return _pushing;
  _pushing = pushInner({ statusOnly }).finally(() => { _pushing = null; });
  return _pushing;
}
async function pushInner({ statusOnly = false } = {}) {
  if (_unsupportedAt && Date.now() - _unsupportedAt < UNSUPPORTED_HOLD_MS) return { ok: false, held: true, reason: '구버전 중앙(흐름 수신 없음) — 보류 중' };
  let sent = 0; let rounds = 0;
  try {
    for (;;) {
      rounds += 1;
      // 보류 중(중앙이 하나도 받지 않음)이면 상태만 — 구간을 다시 싣지 않는다(점검 F4: 5분마다 24구간을 다시 보냈다)
      const up = statusOnly ? { rows: [], left: false } : await store.unpushedBuckets({ maxBuckets: PUSH_BUCKETS });
      if (up.unavailable) throw new Error('로컬 흐름 DB 를 열지 못했습니다');
      const buckets = up.rows.map((b) => (b.res === store.RES.fine ? { ...b, node: trimFine(b.node) } : b));
      const body = { agent: config.agent.name, buckets, ...(rounds === 1 ? { exporters: exporterRows(), receiver: receiverForPush() } : {}) };
      const payload = await gzipAsync(Buffer.from(JSON.stringify(body)));
      const h = { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', ...agentNameHeader(config.agent.name), 'X-Central-Token': config.agent.centralToken };
      const res = await postNo503Retry(`${config.agent.centralUrl}/api/central/cvp-flow?agent=${encodeURIComponent(config.agent.name || '')}`, { method: 'POST', headers: h, body: payload, timeoutMs: 60_000 }, { retries: 2 });
      if (res.status === 404) {
        let b = null; try { b = await readJsonCapped(res, 64 * 1024, '중앙 404'); } catch { /* */ }
        _unsupportedAt = Date.now();
        throw new Error(`cvp-flow ← ${classifyCentral404Body(b).reason} — ${Math.round(UNSUPPORTED_HOLD_MS / 3600_000)}시간 동안 보내지 않습니다`);
      }
      if (!res.ok) {
        let b = null; try { b = await readJsonCapped(res, 64 * 1024, '중앙 오류 응답'); } catch { try { await res.body?.cancel?.(); } catch { /* */ } }
        throw new Error(`cvp-flow ← HTTP ${res.status}${b?.reason ? ` — ${String(b.reason).slice(0, 300)}` : ''}`);
      }
      const reply = await readCentralReply(res);
      const ack = flowAckOf(reply);
      if (ack.kind === 'old-central') { _unsupportedAt = Date.now(); throw new Error('중앙이 흐름 요약을 받았다고 답하지 않았습니다(구버전 중앙으로 보입니다)'); }
      _unsupportedAt = 0; _fails = 0;
      _lastStatusAt = Date.now();
      // 보낸 판본(at)과 같을 때만 '보냄'(점검 반증 R7b — 보내는 사이 합쳐 다시 쓴 구간을 보냄으로 치지 않는다)
      const atOf = new Map(buckets.map((b) => [`${b.res}|${b.ts}`, b.at]));
      const withAt = (ks) => ks.map((k) => ({ ...k, at: atOf.get(`${k.res}|${k.ts}`) ?? null }));
      if (ack.keys.length) { await store.markBucketsPushed(withAt(ack.keys)); sent += ack.keys.length; }
      // 중앙이 영구히 받지 않는 구간(경계 · 오래됨 · 모양) · 위임이 없는 엣지(noDelegation)는 보냄으로 친다(영원히 다시 보내지 않게) — 사유는 남긴다
      const drops = reply?.noDelegation ? buckets.map((b) => ({ res: b.res, ts: b.ts })) : flowDropKeysOf(reply);
      if (drops.length) {
        await store.markBucketsPushed(withAt(drops));
        if (warnLog('drops', `${drops.length}|${!!reply?.noDelegation}`)) console.warn(`[cvp-flow] 중앙이 구간 ${drops.length}개를 받지 않기로 했습니다(${reply?.noDelegation ? '이 엣지에 위임된 CVP 없음' : '경계 · 보관 · 모양'}) — 다시 보내지 않습니다`);
      }
      const refused = buckets.length - ack.keys.length - drops.length;
      if (refused > 0 && warnLog('refused', String(refused))) console.warn(`[cvp-flow] 중앙이 구간 ${refused}개를 받지 않았습니다(위임 · 모양 확인 — 다음 push 에 다시 보냅니다)`);
      if (buckets.length && !ack.keys.length && !drops.length) _refusedUntil = Date.now() + REFUSED_HOLD_MS; else if (ack.keys.length) _refusedUntil = 0;
      if (!buckets.length || !up.left || !ack.keys.length || rounds >= PUSH_MAX_ROUNDS) break;
    }
    _lastPush = { at: Date.now(), ok: true, sent, rounds };
    return { ok: true, sent };
  } catch (e) {
    // 실패하면 늦춰 가며 다시(1분 · 2분 · … 최대 30분 — 점검 F10: 매분 다시 보냈다)
    _fails += 1;
    _failUntil = Date.now() + Math.min(30 * 60_000, 60_000 * 2 ** Math.min(5, _fails - 1));
    _lastPush = { at: Date.now(), ok: false, error: String(e?.message || e).slice(0, 300), sent };
    if (warnLog('push', _lastPush.error)) console.warn(`[cvp-flow] 중앙 push 실패: ${_lastPush.error}`);
    return { ok: false, reason: _lastPush.error, sent };
  }
}

async function tickInner() {
  const s = loadFlowSettings();
  const now = Date.now();
  _tick += 1;
  if (isMockMode() && !_demoSeeded) {
    // 데모 CVP 가 아직 시드되지 않았으면(CVP 화면을 처음 열 때 시드된다) 다음 틱에 다시 본다 — 한 번 보고 접지 않는다
    try { const r = await (await import('../../mock/demo/cvpFlow.js')).seedDemoFlow({ now }); if (r?.seeded || r?.already) _demoSeeded = true; }
    catch (e) { _demoSeeded = true; console.warn(`[cvp-flow] 데모 시드 실패: ${e.message}`); }
  }
  if (s.enabled) await refreshAllow().catch((e) => { if (warnLog('allow', e.message)) console.warn(`[cvp-flow] 허용 목록 갱신 실패: ${e.message}`); });
  if (s.enabled && now - _lastStatusAt >= STATUS_EVERY_MS && !isEdge()) {
    await store.replaceExporters(store.LOCAL_AGENT, exporterRows()).catch(() => {});
    _lastStatusAt = now;
  }
  if (_tick % PRUNE_EVERY === 0) {
    const r = isEdge()
      ? await store.pruneFlow({ fineHours: s.fineHours, hourlyDays: s.edgeHourlyDays, keepUnpushed: true, now })
      : await store.pruneFlow({ fineHours: s.fineHours, hourlyDays: s.centralHourlyDays, dailyDays: s.centralDailyDays, now });
    if (r?.deleted && r.deleted > 10_000) console.log(`[cvp-flow] 보존 정리 ${r.deleted}행`);
  }
  if (!isEdge()) {
    await store.rollDays({ now }).catch((e) => { if (warnLog('roll', e.message)) console.warn(`[cvp-flow] 하루 묶음 실패: ${e.message}`); });
    // 점검 F14: 위임이 빠진 엣지의 수신기 · 장비 상태 줄은 지운다(구간 기록은 보관 기간대로 남긴다 — 그 법인의 지난 흐름이다)
    if (_tick % PRUNE_EVERY === 1) {
      let le = null; try { le = registryLoadError(); } catch { le = 'x'; }
      if (!le) {
        const live = new Set(listServers().map((x) => String(x.agent ?? '').trim()).filter(Boolean));
        await store.dropStaleNodeStatus(live).catch(() => {});
      }
    }
  } else if (now >= _failUntil) {
    const up = await store.unpushedBuckets({ maxBuckets: 1 }).catch(() => ({ rows: [] }));
    const statusDue = now - _lastStatusAt >= (s.enabled ? STATUS_EVERY_MS : 60 * 60_000);
    const held = now < _refusedUntil;
    if ((up.rows || []).length && !held) await pushFlowNow();
    else if (statusDue) await pushFlowNow({ statusOnly: held || !(up.rows || []).length });
  }
  _last = { at: Date.now(), tick: _tick };
}
async function tick() {
  if (_busy) return;
  _busy = true;
  try { await tickInner(); } finally { _busy = false; }
}

export function startFlowWorker() {
  if (_timer) return;
  startFlowReceiver({ onClose: saveBucket });
  // 켜는 순간 허용 목록을 바로 채운다(첫 틱까지 1분 동안 정상 장비를 버리지 않게)
  onFlowSettingsChange(() => { if (loadFlowSettings().enabled) refreshAllow().catch(() => {}); });
  if (loadFlowSettings().enabled) refreshAllow().catch(() => {});
  _timer = startAdaptiveTimer(() => TICK_MS, () => tick(), { firstDelayMs: 30_000, name: 'CVP 트래픽 흐름' });
}

/** 상태(서비스 점검 · edgelog). 꺼져 있어도 타이머는 돈다(정리 · push) — 주기는 60초. */
export function flowWorkerStatus() {
  const s = loadFlowSettings();
  const rcv = flowReceiverStatus();
  // 소켓을 열지 못했으면(포트 사용 중 · 권한) 서비스 점검이 '활성' 으로 덮지 않게 lastError 로 올린다(점검 F15)
  const err = rcv.error || (rcv.thread?.lastExit && !rcv.thread.running && s.enabled && rcv.hasCvps ? rcv.thread.lastExit.error || '수신 작업 스레드가 멈췄습니다' : null);
  return { enabled: s.enabled, intervalMs: TICK_MS, running: _busy, busy: _busy, lastRun: _last?.at ?? null, last: _last, receiver: rcv, ...(err ? { lastError: err } : {}), ...(isEdge() ? { push: _lastPush } : {}) };
}
/** 엣지 push 상태(edgelog 등재). */
export function flowPushStatus() { return { ...(_lastPush || {}), ...(_unsupportedAt ? { heldSince: _unsupportedAt } : {}), ...(_refusedUntil > Date.now() ? { refusedHoldUntil: _refusedUntil } : {}) }; }
export function _resetFlowWorkerForTest() { _busy = false; _tick = 0; _last = null; _lastStatusAt = 0; _pushing = null; _lastPush = null; _unsupportedAt = 0; _refusedUntil = 0; _fails = 0; _failUntil = 0; _demoSeeded = false; }
export function _tickForTest() { return tick(); }

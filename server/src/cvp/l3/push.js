/**
 * cvp/l3/push.js — ⑭ L3 자료(인터페이스 IP · 경로 표 · ARP) 엣지 → 중앙 push + 보존 정리 타이머(v3.62).
 *
 *  - 2분 틱(재진입 가드): 엣지면 해시가 바뀐 장비를 8대씩 gzip 으로 POST /api/central/cvp-l3. 중앙이 받았다고 답한 (장비, 해시)만 '보냄'.
 *    구버전 중앙(404 · 칸 없음) = 6시간 보류 · 하나도 안 받았으면 1시간 보류. 0건이어도 1시간마다 상태를 남긴다(무음 실패 금지 — edgelog 등재 push.cvpL3).
 *  - 한 시간마다 7일 소식 없는 장비 줄을 지운다(엣지 · 중앙 — 오래된 경로 표로 길을 지어내지 않게).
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
import { serversForThisNode } from '../registry.js';
import * as store from './store.js';

const gzipAsync = promisify(zlib.gzip);
const warnLog = createChangeLogger({ windowMs: 30 * 60_000, maxKeys: 32 });
export const TICK_MS = 2 * 60_000;
export const PUSH_DEVICES = 8;
export const PUSH_MAX_ROUNDS = 10;
export const UNSUPPORTED_HOLD_MS = 6 * 3600_000;
export const REFUSED_HOLD_MS = 60 * 60_000;
const isEdge = () => !!config.agent?.centralUrl;
let _timer = null; let _busy = false; let _tick = 0;
let _pushing = null; let _lastPush = null; let _unsupportedAt = 0; let _refusedUntil = 0;

/** 중앙 답 → 받은 (장비, 해시)(순수). */
export function l3AckOf(reply) {
  const sv = reply && typeof reply === 'object' ? reply.saved : null;
  if (!sv || typeof sv !== 'object') return { kind: 'unknown', acks: [] };
  if (!sv.l3 || typeof sv.l3 !== 'object' || !Array.isArray(sv.l3.acks)) return { kind: 'old-central', acks: [] };
  return { kind: 'acked', acks: sv.l3.acks.filter((a) => a && typeof a.cvpId === 'string' && typeof a.key === 'string' && typeof a.hash === 'string') };
}

export function pushL3Now() {
  if (!isEdge() || !config.agent.centralToken) return Promise.resolve({ ok: false, reason: 'push 비활성화' });
  if (_pushing) return _pushing;
  _pushing = inner().finally(() => { _pushing = null; });
  return _pushing;
}
async function inner() {
  if (_unsupportedAt && Date.now() - _unsupportedAt < UNSUPPORTED_HOLD_MS) return { ok: false, held: true };
  let sent = 0; let rounds = 0;
  try {
    for (;;) {
      rounds += 1;
      const up = await store.unpushedL3({ cvpIds: serversForThisNode().map((s) => String(s.id)), max: PUSH_DEVICES });
      if (up.unavailable) throw new Error('로컬 L3 DB 를 열지 못했습니다');
      const payload = await gzipAsync(Buffer.from(JSON.stringify({ agent: config.agent.name, devices: up.rows })));
      const h = { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', ...agentNameHeader(config.agent.name), 'X-Central-Token': config.agent.centralToken };
      const res = await postNo503Retry(`${config.agent.centralUrl}/api/central/cvp-l3?agent=${encodeURIComponent(config.agent.name || '')}`, { method: 'POST', headers: h, body: payload, timeoutMs: 60_000 }, { retries: 2 });
      if (res.status === 404) {
        let b = null; try { b = await readJsonCapped(res, 64 * 1024, '중앙 404'); } catch { /* */ }
        _unsupportedAt = Date.now();
        throw new Error(`cvp-l3 ← ${classifyCentral404Body(b).reason} — ${Math.round(UNSUPPORTED_HOLD_MS / 3600_000)}시간 동안 보내지 않습니다`);
      }
      if (!res.ok) {
        let b = null; try { b = await readJsonCapped(res, 64 * 1024, '중앙 오류 응답'); } catch { try { await res.body?.cancel?.(); } catch { /* */ } }
        throw new Error(`cvp-l3 ← HTTP ${res.status}${b?.reason ? ` — ${String(b.reason).slice(0, 300)}` : ''}`);
      }
      const ack = l3AckOf(await readCentralReply(res));
      if (ack.kind === 'old-central') { _unsupportedAt = Date.now(); throw new Error('중앙이 경로 표를 받았다고 답하지 않았습니다(구버전 중앙으로 보입니다)'); }
      _unsupportedAt = 0;
      if (ack.acks.length) { await store.markL3Pushed(ack.acks); sent += ack.acks.length; }
      if (up.rows.length && !ack.acks.length) { _refusedUntil = Date.now() + REFUSED_HOLD_MS; if (warnLog('refused', String(up.rows.length))) console.warn(`[cvp-l3] 중앙이 장비 ${up.rows.length}대의 경로 표를 받지 않았습니다(위임 · 모양 확인 — 한 시간 뒤 다시 보냅니다)`); }
      else if (ack.acks.length) _refusedUntil = 0;
      if (!up.rows.length || !up.left || !ack.acks.length || rounds >= PUSH_MAX_ROUNDS) break;
    }
    _lastPush = { at: Date.now(), ok: true, sent, rounds };
    return { ok: true, sent };
  } catch (e) {
    _lastPush = { at: Date.now(), ok: false, error: String(e?.message || e).slice(0, 300), sent };
    if (warnLog('push', _lastPush.error)) console.warn(`[cvp-l3] 중앙 push 실패: ${_lastPush.error}`);
    return { ok: false, reason: _lastPush.error, sent };
  }
}

async function tick() {
  if (_busy) return;
  _busy = true;
  try {
    _tick += 1;
    if (_tick % 30 === 0) await store.pruneL3().catch(() => {});
    if (isEdge() && Date.now() >= _refusedUntil) {
      const up = await store.unpushedL3({ cvpIds: serversForThisNode().map((s) => String(s.id)), max: 1 }).catch(() => ({ rows: [] }));
      if ((up.rows || []).length || !_lastPush || Date.now() - _lastPush.at > 60 * 60_000) await pushL3Now();
    }
  } finally { _busy = false; }
}
export function startL3Push() {
  if (_timer) return;
  _timer = startAdaptiveTimer(() => TICK_MS, () => tick(), { firstDelayMs: 120_000, name: 'CVP 경로 표(L3)' });
}
/** edgelog 등재(push.cvpL3) · 서비스 점검. */
export function l3PushStatus() { return { ...(_lastPush || {}), ...(_unsupportedAt ? { heldSince: _unsupportedAt } : {}), ...(_refusedUntil > Date.now() ? { refusedHoldUntil: _refusedUntil } : {}) }; }
export function l3WorkerStatus() { return { enabled: true, intervalMs: TICK_MS, running: _busy, busy: _busy, lastRun: _lastPush?.at ?? null, ...(isEdge() ? { push: _lastPush } : {}) }; }
export function _resetL3PushForTest() { _busy = false; _tick = 0; _pushing = null; _lastPush = null; _unsupportedAt = 0; _refusedUntil = 0; }

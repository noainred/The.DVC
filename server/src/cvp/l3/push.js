/**
 * cvp/l3/push.js — ⑭ L3 자료(인터페이스 IP · 경로 표 · ARP) 엣지 → 중앙 push + 보존 정리 타이머(v3.62 · 점검 반영 재설계).
 *
 *  - 2분 틱(재진입 가드): 엣지면 store.pendingL3 — **바뀐 종류만** 싣고, 내용이 그대로인 장비는 6시간마다(또는 읽은 · 실패 시각이 바뀌면 바로)
 *    살아 있음(beat)을 보낸다(중앙 줄이 7일 뒤 지워지지 않게 · '못 읽음' 이 중앙에 가게). 묶음은 **바이트 예산**(JSON 6MB)으로 자른다(중앙 BIG_JSON 16MB · 413 방지).
 *  - 중앙이 받았다고 답한 (장비, 종류별 해시)만 '보냄'. need = 중앙에 없음 · 다름 → 보낸 표시를 지워 다음에 통째로.
 *    구버전 중앙(404 · 칸 없음) = 6시간 보류 · 하나도 안 받았으면 1시간 보류(거절 사유를 남긴다). 0건이어도 1시간마다 상태를 남긴다(무음 실패 금지 — edgelog push.cvpL3).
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
export const PUSH_BYTES = 6 * 1024 * 1024;
export const PUSH_DEVICES = 64;
export const PUSH_MAX_ROUNDS = 10;
export const UNSUPPORTED_HOLD_MS = 6 * 3600_000;
export const REFUSED_HOLD_MS = 60 * 60_000;
const isEdge = () => !!config.agent?.centralUrl;
let _timer = null; let _busy = false; let _tick = 0;
let _pushing = null; let _lastPush = null; let _unsupportedAt = 0;
const _refusedDev = new Map();   // 'cvpId\0key' → 다시 보낼 시각(중앙이 받지 않은 장비 — 2분마다 경로 표 전체를 다시 보내지 않게)
const REFUSED_DEV_MAX = 4096;
const skipSet = (now = Date.now()) => { for (const [k, t] of _refusedDev) if (t <= now) _refusedDev.delete(k); return _refusedDev.size ? new Set(_refusedDev.keys()) : null; };

const HASH = /^[0-9a-f]{24}$/;
/** 중앙 답 → 받은 (장비, 종류별 해시) · need(순수). */
export function l3AckOf(reply) {
  const sv = reply && typeof reply === 'object' ? reply.saved : null;
  if (!sv || typeof sv !== 'object') return { kind: 'unknown', acks: [], need: [] };
  if (!sv.l3 || typeof sv.l3 !== 'object' || !Array.isArray(sv.l3.acks)) return { kind: 'old-central', acks: [], need: [] };
  const okKey = (a) => a && typeof a.cvpId === 'string' && typeof a.key === 'string';
  const acks = sv.l3.acks.filter((a) => okKey(a) && a.hashes && typeof a.hashes === 'object')
    .map((a) => ({ cvpId: a.cvpId, key: a.key, hashes: Object.fromEntries(store.KINDS.map((k) => [k, typeof a.hashes[k] === 'string' && HASH.test(a.hashes[k]) ? a.hashes[k] : null])) }));
  const need = (Array.isArray(sv.l3.need) ? sv.l3.need : []).filter(okKey).map((a) => ({ cvpId: a.cvpId, key: a.key, need: true }));
  return { kind: 'acked', acks, need };
}
const cvpIdsHere = () => serversForThisNode().map((s) => String(s.id));

export function pushL3Now() {
  if (!isEdge() || !config.agent.centralToken) return Promise.resolve({ ok: false, reason: 'push 비활성화' });
  if (_pushing) return _pushing;
  _pushing = inner().finally(() => { _pushing = null; });
  return _pushing;
}
async function inner() {
  if (_unsupportedAt && Date.now() - _unsupportedAt < UNSUPPORTED_HOLD_MS) return { ok: false, held: true };
  let sent = 0; let beats = 0; let needs = 0; let rounds = 0;
  try {
    for (;;) {
      rounds += 1;
      const up = await store.pendingL3({ cvpIds: cvpIdsHere(), maxBytes: PUSH_BYTES, maxDevices: PUSH_DEVICES, skip: skipSet() });
      if (up.unavailable) throw new Error('로컬 L3 DB 를 열지 못했습니다');
      if (!up.rows.length) break;   // 보낼 것이 없으면 빈 POST 를 하지 않는다
      const stateOf = new Map(up.rows.map((r) => [`${r.cvpId}\u0000${r.key}`, r._state]));
      const devices = up.rows.map(({ _state, ...r }) => r);
      const payload = await gzipAsync(Buffer.from(JSON.stringify({ agent: config.agent.name, devices })));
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
      const reply = await readCentralReply(res);
      if (reply?.noDelegation) {
        // 중앙에 이 엣지 몫 CVP 가 없다 — 보낼 곳이 없으니 보낸 것으로 친다(위임이 다시 생기면 pull 이 목록을 바꾸고 need 로 다시 온다)
        await store.markL3Pushed(up.rows.map((r) => ({ cvpId: r.cvpId, key: r.key, hashes: r.hashes, state: r._state })));
        break;
      }
      const ack = l3AckOf(reply);
      if (ack.kind !== 'acked') { _unsupportedAt = Date.now(); throw new Error('중앙이 경로 표를 받았다고 답하지 않았습니다(구버전 중앙으로 보입니다)'); }
      _unsupportedAt = 0;
      const acks = ack.acks.map((a) => ({ ...a, state: stateOf.get(`${a.cvpId}\u0000${a.key}`) ?? null }));
      if (acks.length || ack.need.length) await store.markL3Pushed([...acks, ...ack.need]);
      const beatKeys = new Set(up.rows.filter((r) => r.beat).map((r) => `${r.cvpId}\u0000${r.key}`));
      for (const a of acks) { if (beatKeys.has(`${a.cvpId}\u0000${a.key}`)) beats += 1; else sent += 1; }
      needs += ack.need.length;
      const answered = new Set([...acks, ...ack.need].map((a) => `${a.cvpId}\u0000${a.key}`));
      const refusedRows = up.rows.filter((r) => !answered.has(`${r.cvpId}\u0000${r.key}`));
      for (const r of refusedRows) if (_refusedDev.size < REFUSED_DEV_MAX) _refusedDev.set(`${r.cvpId}\u0000${r.key}`, Date.now() + REFUSED_HOLD_MS);
      const refused = refusedRows.length;
      if (refused > 0) {
        const why = reply?.dropped ? Object.entries(reply.dropped).map(([k, v]) => `${k} ${v}`).join(' · ').slice(0, 300) : '사유 없음';
        if (warnLog('refused', why)) console.warn(`[cvp-l3] 중앙이 장비 ${refused}대의 경로 표를 받지 않았습니다(${why})`);
      }
      if (!acks.length && !ack.need.length) break;   // 받지 않은 장비는 장비별로 한 시간 쉰다(_refusedDev) — 다른 장비까지 멈추지 않는다
      if (!up.left || rounds >= PUSH_MAX_ROUNDS) break;
    }
    _lastPush = { at: Date.now(), ok: true, sent, beats, needs, rounds, ...(_refusedDev.size ? { refusedDevices: _refusedDev.size } : {}) };
    return { ok: true, sent, beats, needs };
  } catch (e) {
    _lastPush = { at: Date.now(), ok: false, error: String(e?.message || e).slice(0, 300), sent, beats };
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
    if (isEdge()) {
      const up = await store.pendingL3({ cvpIds: cvpIdsHere(), maxDevices: 1, skip: skipSet() }).catch(() => ({ rows: [] }));
      if ((up.rows || []).length) await pushL3Now();
      else if (!_lastPush || Date.now() - _lastPush.at > 60 * 60_000) _lastPush = { ..._lastPush, at: Date.now(), ok: _lastPush?.ok ?? true, idle: true };   // 보낼 것 없음 — 상태만 남긴다
    }
  } finally { _busy = false; }
}
export function startL3Push() {
  if (_timer) return;
  _timer = startAdaptiveTimer(() => TICK_MS, () => tick(), { firstDelayMs: 120_000, name: 'CVP 경로 표(L3)' });
}
/** edgelog 등재(push.cvpL3) · 서비스 점검. */
export function l3PushStatus() { return { ...(_lastPush || {}), ...(_unsupportedAt ? { heldSince: _unsupportedAt } : {}), ...(_refusedDev.size ? { refusedDevices: _refusedDev.size } : {}) }; }
export function l3WorkerStatus() { return { enabled: true, intervalMs: TICK_MS, running: _busy, busy: _busy, lastRun: _lastPush?.at ?? null, ...(isEdge() ? { push: _lastPush } : {}) }; }
export function _resetL3PushForTest() { _busy = false; _tick = 0; _pushing = null; _lastPush = null; _unsupportedAt = 0; _refusedDev.clear(); }

/**
 * central/idracScanRequests.js — 법인 관리 대역의 '지금 스캔' 요청(v3.127.0 — iDRAC 법인 전환 5-3 · 결정 I2).
 *
 *  - 중앙은 **대역 번호만** 보낸다. 대역 · 계정은 엣지 것을 쓴다(비밀 없음). 개별 토큰 엣지가 스캔 작업을 가지러 올 때 한 번만 싣는다.
 *  - 다시 보내지 않는다(계정 잠금 방지): 보낸 것으로 적은 뒤 돌려준다. 응답을 잃으면 '요청 전달 실패' 로 끝나고, 사람이 다시 눌러야 새 요청이다.
 *  - 메모리에만 둔다 — 중앙이 재시작하면 요청은 없어진다(되살려 보내지 않는다).
 */
import crypto from 'node:crypto';
import { getScanRangeRaw } from '../idrac/scanRanges.js';
import { listEdgeIdracRanges, EDGE_RANGE_STALE_MS } from './edgeIdracRanges.js';
import { capStr } from '../util/capStr.js';
import { numOrNull } from '../util/numOrNull.js';

export const REQ_QUEUE_MS = 10 * 60_000;     // 엣지가 가져가기를 기다리는 시간(엣지는 보통 5초마다 온다)
export const REQ_REPLY_MS = 3 * 60_000;      // 가져간 뒤 '시작함' 회신을 기다리는 시간
export const REQ_RUN_MS = 6 * 3_600_000;     // 시작한 뒤 결과를 기다리는 시간
const KEEP_MS = 24 * 3_600_000; const MAX = 1000;
const lc = (s) => String(s ?? '').trim().toLowerCase();
const _req = new Map();    // 중앙 항목 id → 마지막 요청
const _poll = new Map();   // 엣지 → 마지막 폴 { at, busy, run } — run = 엣지가 안고 있는 요청 번호(스캔 중이거나 끝 회신을 못 보냄)

/**
 * 시한이 지난 것을 **저장 상태로 굳힌다** — 모든 함수가 먼저 부른다(계산으로만 끝내면 뒤에 들어온 요청이 이미 실패로 알린 요청을 되살렸다 — 반증 2차-1).
 *  엣지에는 한 번에 하나만 준다. 앞 요청이 엣지에 있는 동안 대기 요청의 시한은 멈추고, 앞 요청이 끝난 때(since)부터 다시 센다.
 */
function finish(k, r, next, at) {
  _req.set(k, { ...r, ...next, doneAt: at });
  if (next.state === 'lost') return;   // 엣지가 말없이 사라졌던 시간까지 쳐주면 몇 시간 뒤에 뒤늦게 나간다(반증 3차-3)
  for (const [q, o] of _req) if (o.state === 'queued' && lc(o.agent) === lc(r.agent)) _req.set(q, { ...o, since: Math.max(o.since, at) });
}
const held = (agent) => [..._req.values()].some((o) => lc(o.agent) === lc(agent) && (o.state === 'sent' || o.state === 'started'));
const isBusy = (agent, now) => { const p = _poll.get(lc(agent)); return !!p?.busy && Math.abs(now - p.at) < 60_000; };
/** 엣지가 중앙이 모르는(재시작해 잊은) 요청을 지금 스캔하고 있다. 이 프로세스가 뜬 뒤 폴을 받은 적이 없으면 마지막 요약의 값으로 본다. */
function runsUnknown(agent, now, rec) {
  const p = _poll.get(lc(agent)); const run = p ? (isBusy(agent, now) ? p.run : '') : rec?.scanRun || '';
  return !!run && ![..._req.values()].some((x) => x.reqId === run);
}
function settle(now) {
  for (const [k, r] of [..._req]) {
    if (r.state === 'sent' && now - r.sentAt > REQ_REPLY_MS) finish(k, r, { state: 'lost', reason: '요청 전달 실패 — 엣지 응답 없음(다시 보내지 않습니다)' }, r.sentAt + REQ_REPLY_MS);
    else if (r.state === 'started' && now - r.startedAt > REQ_RUN_MS) finish(k, r, { state: 'lost', reason: '엣지가 스캔을 시작했지만 결과를 받지 못했습니다' }, r.startedAt + REQ_RUN_MS);
  }
  for (const [k, r] of [..._req]) {
    if (r.state !== 'queued' || held(r.agent) || now - r.since <= REQ_QUEUE_MS) continue;
    const busy = isBusy(r.agent, now);
    _req.set(k, { ...r, state: busy ? 'busy' : 'lost', doneAt: now, reason: busy ? '엣지 스캔 중 — 기다리다 끝나 보내지 않았습니다' : '요청 전달 실패 — 엣지가 가져가지 않았습니다' });
  }
}

/** 화면에 보일 상태 — { state, active, text }. 시한은 settle 이 먼저 굳힌다. */
function requestView(r, now) {
  const { state } = r; let text = r.reason || '';
  if (state === 'queued') text = held(r.agent) ? '이 엣지의 앞 스캔 요청이 끝나기를 기다리는 중' : isBusy(r.agent, now) ? '엣지 스캔 중 — 끝나면 가져갑니다' : '엣지가 가져가기를 기다리는 중';
  else if (state === 'sent') text = '엣지에 전달함 — 시작 회신을 기다리는 중';
  else if (state === 'started') text = '엣지 스캔 중';
  return { id: r.id, state, active: ['queued', 'sent', 'started'].includes(state), text, at: r.at, by: r.by, agent: r.agent, ...(r.doneAt ? { doneAt: r.doneAt } : {}), ...(r.found !== undefined ? { found: r.found, authFailed: r.authFailed, ...(r.ownFailed ? { ownFailed: r.ownFailed } : {}) } : {}) };
}

/** 요청 넣기. */
export function requestRangeScan(id, { by = '', now = Date.now() } = {}) {
  settle(now);
  const e = getScanRangeRaw(id);
  if (!e) return { ok: false, code: 'not-found', reason: '없는 항목입니다.' };
  if (e.managedBy !== 'corp') return { ok: false, code: 'not-corp', reason: '법인 관리 대역이 아닙니다 — 중앙이 스캔하는 대역입니다.' };
  if (e.enabled === false) return { ok: false, code: 'disabled', reason: '법인이 꺼 둔 대역입니다 — 법인 포탈에서 켜야 합니다.' };
  const rec = listEdgeIdracRanges().find((x) => lc(x.agent) === lc(e.corpAgent));
  if (!rec) return { ok: false, code: 'no-edge', reason: '담당 엣지의 요약이 없습니다 — 엣지 통신을 확인하세요.' };
  if (!(now - rec.recvAt <= EDGE_RANGE_STALE_MS)) return { ok: false, code: 'stale', reason: '담당 엣지의 요약이 오래됐습니다 — 엣지 통신을 확인하세요.' };
  if (rec.unreadable) return { ok: false, code: 'edge-unreadable', reason: '담당 엣지가 자기 대역 파일을 읽지 못하고 있습니다.' };
  if (rec.scanReq !== 1) return { ok: false, code: 'edge-old', reason: `엣지 업그레이드 필요 — 스캔 요청을 모르는 판입니다${rec.ver ? `(${rec.ver})` : ''}.` };
  if (!rec.items.some((x) => x.id === e.corpRangeId)) return { ok: false, code: 'not-listed', reason: '담당 엣지에 그 대역이 없습니다.' };
  const cur = _req.has(id) ? requestView(_req.get(id), now) : null;
  if (cur?.active) return { ok: false, code: 'already', reason: `이미 요청했습니다 — ${cur.text}.`, request: cur };
  if (runsUnknown(rec.agent, now, rec)) return { ok: false, code: 'edge-busy', reason: '엣지 스캔 중 — 앞서 보낸 요청이 아직 돌고 있습니다. 끝난 뒤 다시 하세요.' };
  for (const [k, r] of _req) if (now - r.at > KEEP_MS) _req.delete(k);
  if (!_req.has(id) && _req.size >= MAX) return { ok: false, code: 'full', reason: '요청이 너무 많습니다 — 잠시 뒤 다시 하세요.' };
  const r = { id, reqId: crypto.randomUUID(), agent: rec.agent, rangeId: e.corpRangeId, name: e.service || (e.ranges || [])[0] || id, by: capStr(by, 64), at: now, since: now, state: 'queued' };
  _req.set(id, r);
  return { ok: true, request: requestView(r, now), name: r.name, agent: r.agent };
}

/** 엣지가 가지러 왔을 때 — 보낸 것으로 적고 { reqId, id: 엣지 대역 번호 } 만 돌려준다. 엣지마다 한 번에 하나(여럿을 주면 뒤엣것은 시작 전에 시한이 지나 다시 눌리고 두 번 스캔된다). */
export function takeRangeScanRequests(agent, now = Date.now()) {
  settle(now); const out = [];
  if (held(agent)) return out;
  for (const [k, r] of [..._req]) {
    if (lc(r.agent) !== lc(agent) || r.state !== 'queued') continue;
    // 그 사이 되돌렸거나 다른 엣지 · 대역으로 바뀌었으면 보내지 않는다.
    const e = getScanRangeRaw(r.id);
    if (e?.managedBy !== 'corp' || lc(e.corpAgent) !== lc(agent) || e.corpRangeId !== r.rangeId) { _req.set(k, { ...r, state: 'refused', doneAt: now, reason: '그 사이 대역의 관리 주체가 바뀌어 보내지 않았습니다' }); continue; }
    _req.set(k, { ...r, state: 'sent', sentAt: now }); out.push({ reqId: r.reqId, id: r.rangeId }); break;
  }
  return out;
}
/** 요약에 실린 '지금 안고 있는 요청' — 시작한 지 2분이 지났는데 엣지가 안고 있지 않으면(재시작 등) 결과를 못 받은 것으로 끝낸다. 늦은 끝 회신은 그래도 받는다. */
export const REQ_RUN_GRACE_MS = 2 * 60_000;
export function noteRangeScanRun(agent, scanRun, now = Date.now()) {
  settle(now);
  for (const [k, r] of [..._req]) if (lc(r.agent) === lc(agent) && r.state === 'started' && r.reqId !== scanRun && now - r.startedAt > REQ_RUN_GRACE_MS) finish(k, r, { state: 'lost', reason: '엣지가 스캔을 시작했지만 결과를 받지 못했습니다(엣지 재시작 등)' }, now);
}
/** 엣지의 작업 폴(보통 5초마다) — 스캔 중인지 · 안고 있는 요청. 중앙이 잊은 요청을 돌리는 중이면 그 사이 들어온 대기 요청은 보내지 않고 끝낸다(두 번 스캔 방지). */
export function noteRangeScanPoll(agent, { busy = false, run = '' } = {}, now = Date.now()) {
  const k = lc(agent); if (_poll.size >= 2000 && !_poll.has(k)) return;
  _poll.set(k, { at: now, busy: !!busy, run: typeof run === 'string' ? capStr(run, 64) : '' });
  settle(now);
  if (runsUnknown(agent, now, null)) for (const [q, r] of [..._req]) if (r.state === 'queued' && lc(r.agent) === k) _req.set(q, { ...r, state: 'busy', doneAt: now, reason: '엣지 스캔 중 — 앞서 보낸 요청이 아직 돌고 있어 이 요청은 보내지 않았습니다' });
}

const REPLY = new Set(['started', 'done', 'failed', 'busy', 'refused']);
/** 엣지 회신 — 그 엣지에 보낸 요청만. 늦은 회신도 받는다(사실이다). */
export function applyRangeScanReply(agent, body, now = Date.now()) {
  const reqId = typeof body?.reqId === 'string' ? body.reqId : ''; const state = REPLY.has(body?.state) ? body.state : '';
  settle(now);
  const hit = [..._req].find(([, r]) => r.reqId === reqId && lc(r.agent) === lc(agent));
  if (!reqId || !state) return { ok: false, code: 'bad-reply', reason: 'reqId 와 state 가 필요합니다.' };
  if (!hit) return { ok: false, code: 'unknown', reason: '중앙에 없는 요청입니다.' };
  const [k, r] = hit;
  if (state === 'started' && !['sent', 'started'].includes(r.state)) return { ok: false, code: 'unknown', reason: '이미 끝낸 요청입니다.' };   // 늦은 '시작' — 엣지는 410 을 받고 스캔하지 않는다
  if (!['sent', 'started', 'lost'].includes(r.state) || (r.state === 'started' && state === 'started')) return { ok: true, ignored: true };
  const why = capStr(typeof body.reason === 'string' ? body.reason : '', 200);
  const n = (v) => { const x = numOrNull(v); return x != null && Number.isInteger(x) && x >= 0 && x <= 1e6 ? x : null; };
  if (state === 'started') _req.set(k, { ...r, state, startedAt: now });
  else finish(k, r, { state, ...(state === 'done' ? { found: n(body.found), authFailed: n(body.authFailed), ...(n(body.ownFailed) ? { ownFailed: Math.min(n(body.ownFailed), n(body.authFailed) || 0) } : {}), reason: '스캔 끝' } : { reason: state === 'busy' ? '엣지 스캔 중 — 이 요청은 실행하지 않았습니다' : `${state === 'failed' ? '엣지 스캔 실패' : '엣지가 거절함'}${why ? ` — ${why}` : ''}` }) }, now);
  return { ok: true, name: r.name, state, by: r.by };
}
/** 모든 요청의 지금 상태(중앙 항목 id → 보기). */
export function listRangeScanRequests(now = Date.now()) { settle(now); const out = {}; for (const [k, r] of _req) if (now - r.at <= KEEP_MS) out[k] = requestView(r, now); return out; }
export function _resetRangeScanRequestsForTest() { _req.clear(); _poll.clear(); }

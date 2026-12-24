/**
 * central/idracRangeOwner.js — 엣지가 자기 대역으로 찾은 서버의 법인은 **중앙이 정한 대역의 법인**이다(v3.127.0 — iDRAC 법인 전환 5-3 · 결정 I3 · I4).
 *
 *  - 법인 관리 대역 · 중앙 대역과 짝이 된 엣지 대역의 서버 → 그 중앙 항목의 법인(엣지가 자기 목록으로 붙인 법인보다 먼저).
 *  - '승인 대기' 대역의 서버 → 법인 미지정(엣지 이름 · 라벨로 법인을 채우지 않는다).
 *  - 그 밖(대역 번호 없음 · 한 대씩 등록 · 요약을 올리지 않는 옛 엣지 · 중앙이 맡긴 스캔)은 예전 그대로 — 이 모듈은 말하지 않는다(undefined).
 *  계산은 대역 · 엣지 요약이 바뀔 때만 의미가 있어 짧게 기억한다(OWNER_TTL_MS). 읽지 못하면 말하지 않는다.
 */
import { currentRangeCompare, rangeAgentAliases } from './idracCorp.js';
import { edgeIdracRangesLoadError } from './edgeIdracRanges.js';
import { scanRangesLoadError } from '../idrac/scanRanges.js';

export const OWNER_TTL_MS = 10_000;
const lc = (s) => String(s ?? '').trim().toLowerCase();
const EMPTY = new Map();
let _memo = null;

/**
 * 대조 행 → 엣지별 대역 번호의 법인('' = 승인 대기). 순수.
 *  법인 관리 항목은 중앙 항목만으로 정한다 — 엣지가 대역을 지웠거나 요약이 없어도 중앙 관리자가 확인할 때까지 그 서버의 법인은 그대로다.
 *  중앙 직접 대역과 주소만 겹친, 법인을 모르는 엣지(corpUnknown)는 근거로 쓰지 않는다 — 그 대역은 승인 대기 행이 말한다.
 */
export function ownerMapOf(rows) {
  const m = new Map();
  for (const r of rows) if (r.central?.managedBy === 'corp') m.set(`${lc(r.central.corpAgent)}\u0000${r.central.corpRangeId}`, r.central.datacenterId);
  for (const r of rows) {
    if (r.flags.includes('local-unknown') || r.flags.includes('corp-unread')) continue;   // 못 읽었을 뿐이다 — '승인 대기' 라고 하지 않는다(예전 판정 그대로)
    if (r.state === 'need-token' || (!r.central && r.state !== 'edge-only')) continue;
    for (const e of r.edge) { if (e.corpUnknown) continue; const k = `${lc(e.agent)}\u0000${e.id}`; if (!m.has(k)) m.set(k, r.central ? r.central.datacenterId : ''); }
  }
  return m;
}

function build(now) {
  if (scanRangesLoadError() || edgeIdracRangesLoadError()) return EMPTY;
  const byAgent = ownerMapOf(currentRangeCompare(now, { maxRows: Infinity }).rows);
  if (!byAgent.size) return EMPTY;
  // 엣지 이름 → 수집 서버 id(표시 이름으로 등록된 엣지 포함). 이름이 겹치면 잇지 않는다(rangeAgentAliases).
  const out = new Map();
  const names = new Map();
  for (const [k, corp] of byAgent) {
    const [agent, id] = k.split('\u0000');
    if (!names.has(agent)) names.set(agent, new Set([agent, ...rangeAgentAliases(agent)].map(lc)));
    for (const n of names.get(agent)) out.set(`${n}\u0000${id}`, corp);
  }
  return out;
}

/** 원격 서버의 대역이 정한 법인 id · '' = 승인 대기(법인 미지정) · undefined = 이 대역은 모른다. */
export function rangeCorpOf(collectorId, scanRangeId, now = Date.now()) {
  const id = String(scanRangeId || ''); if (!id) return undefined;
  if (!_memo || now - _memo.at > OWNER_TTL_MS || now < _memo.at) {
    let map = EMPTY; try { map = build(now); } catch { map = EMPTY; }
    _memo = { at: now, map };
  }
  return _memo.map.get(`${lc(collectorId)}\u0000${id}`);
}
/** 승인 · 되돌림 · 삭제 뒤 바로 반영되게 비운다. */
export function resetRangeOwner() { _memo = null; }

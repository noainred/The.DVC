/**
 * hyperv/view.js — Hyper-V 등록 × 스냅샷을 합친 **한 가지 조회**(v2.915). 화면 라우트 · 서비스 인벤토리 · 가상화 호스트 분류가 모두 이 함수를 쓴다
 *   (같은 '어느 스냅샷이 이 등록의 것인가' 판정을 세 곳에 복제하지 않는다).
 *
 * 어느 스냅샷인가: 등록의 `agent` 가 비면 이 포탈이 직접 읽은 것, 값이 있으면 **그 이름의 엣지가 올린 것만**.
 *   담당 엣지를 바꾼 직후 옛 엣지의 보관분을 새 담당의 것으로 보여 주지 않는다. 엣지 노드 자신은 로컬 수집분을 본다.
 * 등록부에 없는 id 의 스냅샷은 버린다(삭제된 등록의 잔여분).
 *
 * 상태(state): ok 정상 · partial 호스트 일부만 읽음 · stale 지금은 못 읽고 직전 값 · error 한 번도 못 읽음 ·
 *   pending 아직 수집 전 · disabled 수집 끔. **stale·error·pending·disabled 는 '0대' 가 아니다** — 합계에 넣지 않고 따로 센다.
 */
import { config } from '../config.js';
import { listDevices } from './registry.js';
import { localSnapshots } from './poller.js';
import { edgeHypervSnapshots } from '../central/hypervEdge.js';
import { summarize } from './shape.js';

const low = (v) => String(v ?? '').trim().toLowerCase();

export function stateOf(reg, snap) {
  if (reg?.enabled === false) return 'disabled';
  if (!snap) return 'pending';
  if (snap.stale) return 'stale';
  if (!snap.ok) return 'error';
  return snap.partial ? 'partial' : 'ok';
}

/**
 * 등록마다 { reg(비밀번호 없는 등록), snap(없으면 null), state } — 범위(allowed: 허용 vCenter id 집합 또는 null=전체)를 **먼저** 건다.
 * @param {{allowed?:Set<string>|null, now?:number}} [opts]
 */
export function hypervEntries({ allowed = null, now = Date.now() } = {}) {
  const isEdge = !!config.agent.centralUrl;
  const local = new Map(localSnapshots().map((s) => [String(s.id), s]));
  const edge = new Map();
  if (!isEdge) for (const s of edgeHypervSnapshots(now)) edge.set(`${low(s.agent)}|${s.id}`, s);
  const out = [];
  for (const reg of listDevices()) {
    if (allowed && !allowed.has(String(reg.vcenterId))) continue;
    const snap = (isEdge || !low(reg.agent) ? local.get(String(reg.id)) : edge.get(`${low(reg.agent)}|${reg.id}`)) || null;
    out.push({ reg, snap, state: stateOf(reg, snap) });
  }
  return out;
}

/** 값이 '지금 값' 인가 — 사용률을 현재 값으로 써도 되는 상태. */
export const isLiveState = (state) => state === 'ok' || state === 'partial';

/** 목록 행(주소·계정 없음 — 조회 권한만 있는 계정에도 내려간다). */
export function listRow({ reg, snap, state }) {
  return {
    id: reg.id, name: reg.name, vcenterId: reg.vcenterId, kind: reg.kind, agent: reg.agent || '', enabled: reg.enabled !== false,
    hostCount: Array.isArray(reg.hosts) ? reg.hosts.length : 0, state,
    error: state === 'ok' || state === 'partial' ? '' : (snap?.error || ''),
    collectedAt: snap?.collectedAt ?? null, failedAt: snap?.failedAt ?? null,
    cluster: snap?.cluster || '', unlistedNodes: snap?.unlistedNodes?.length || 0,
    authStopped: !!snap?.authStopped, edgeSilent: !!snap?.edgeSilent, demo: !!snap?.demo,
    summary: summarize(snap),
  };
}

/**
 * 가상화 호스트 분류(insights/fleetInventory.js)에 덧붙일 의사 호스트 — 읽은 적이 있는 Hyper-V 호스트(낡은 값 포함: 분류가 흔들리지 않게).
 * vCenter 호스트와 같은 필드 이름을 쓴다(name · serviceTag · vcenterId · model · cpuCores · memTotalMB · connectionState).
 */
/**
 * Hyper-V 호스트의 **지금** 사용률 — `vcenterId|이름소문자` → corpusage `judgeServer` 가 읽는 호스트 모양.
 *   가상화 호스트 목록(fleetInventory)에 Hyper-V 의사 호스트를 넣었으므로, 그 사용률을 채워 주지 않으면 '법인별 서버 사용량' 과
 *   서비스 인벤토리가 Hyper-V 호스트를 전부 '못 읽음' 으로 센다(2026-12-25 소비처 전수 확인에서 발견). ESXi 가 vCenter 값으로 채워지는 것과 같은 자리다.
 *   - 지금 읽은 등록(ok · partial)의 읽은 호스트만 싣는다. 낡은 값 · 못 읽은 호스트는 싣지 않는다 → 판정은 '못 읽음'(0 으로 만들지 않는다).
 *   - 메모리 = (전체 − 여유) / 전체. 둘 다 읽었고 여유 ≤ 전체일 때만.
 *   - `usageSrc: 'hyperv'` — 출처를 vCenter 라고 적지 않게 하고, vCenter 가 안 읽힌다는 이유로 이 값을 버리지 않게 한다(다른 수집 경로다).
 */
export function hypervHostUsageMap() {
  const out = new Map();
  for (const { reg, snap, state } of hypervEntries()) {
    if (!isLiveState(state)) continue;
    for (const h of snap?.hosts || []) {
      if (!h?.ok || !h.name) continue;
      const tot = h.memTotalMB; const free = h.memFreeMB;
      const mem = tot > 0 && free != null && free <= tot ? Math.round(((tot - free) / tot) * 1000) / 10 : null;
      if (h.cpuPct == null && mem == null) continue;
      out.set(`${reg.vcenterId}|${String(h.name).toLowerCase()}`, { name: h.name, vcenterId: reg.vcenterId, connectionState: 'CONNECTED', cpuUsagePct: h.cpuPct, memUsagePct: mem, usageSrc: 'hyperv' });
    }
  }
  return out;
}

export function hypervPseudoHosts() {
  const out = [];
  for (const { reg, snap } of hypervEntries()) {
    for (const h of snap?.hosts || []) {
      if (!h.ok || !h.name) continue;
      out.push({
        name: h.name, serviceTag: h.serial || '', vcenterId: reg.vcenterId, model: h.model || '', vendor: h.vendor || '',
        cpuCores: h.lp, memTotalMB: h.memTotalMB, connectionState: 'CONNECTED', platform: 'hyperv', hypervId: reg.id,
      });
    }
  }
  return out;
}

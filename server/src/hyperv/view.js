/**
 * hyperv/view.js — Hyper-V 등록 × 스냅샷을 합친 **한 가지 조회**(v3.133). 화면 라우트 · 서비스 인벤토리 · 가상화 호스트 분류가 모두 이 함수를 쓴다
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
import { listDevices, registryLoadError } from './registry.js';
import { isMockMode } from '../mock/demo/flags.js';
import { isDemoId } from '../mock/demo/hyperv.js';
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
  const mock = isMockMode();
  for (const reg of listDevices()) {
    if (allowed && !allowed.has(String(reg.vcenterId))) continue;
    // 데모(mock-) 등록은 mock 모드에서만 — live 로 돌아온 설치본에 남은 데모 등록은 폴러가 건너뛰어 영영 '수집 전' 이다(점검 M-4b: 끝나지 않는 보류).
    if (!mock && isDemoId(reg.id)) continue;
    const snap = (isEdge || !low(reg.agent) ? local.get(String(reg.id)) : edge.get(`${low(reg.agent)}|${reg.id}`)) || null;
    out.push({ reg, snap, state: stateOf(reg, snap) });
  }
  return out;
}

/**
 * 서비스 인벤토리 고정 · 배치 기록의 '판정 보류' 집합 — 그 등록의 VM 목록을 지금 온전히 알지 못하는 등록 id.
 *   ok 가 아닌 등록(수집 전 · 실패 · 낡음 · 일부만 · 꺼짐)과, ok 여도 등록에 없는 노드가 있거나(그 노드의 VM 을 못 봤다) VM 상한에서 잘린 등록(점검 M-2).
 *   등록부를 못 읽었으면 '*'(전부 보류) — 빈 목록을 '등록이 삭제됐다' 로 읽어 고정을 유령으로 풀지 않는다(점검 I-2).
 * @returns {Set<string>}
 */
export function hypervHoldIds({ now = Date.now() } = {}) {
  const hold = new Set();
  if (registryLoadError()) hold.add('*');
  for (const e of hypervEntries({ now })) if (e.state !== 'ok' || e.snap?.unlistedNodes?.length || e.snap?.vmsOmitted) hold.add(String(e.reg.id));
  return hold;
}
/**
 * 서비스 트리에 실을 Hyper-V VM 과 '온전히 읽지 못한 등록' 의 법인(routes/api/svcTree.js makePrep 이 쓴다).
 *   rows 에는 **지금 읽은 등록(ok · partial)의 VM 만** 든다 — 낡은 값(stale)을 그 vCenter 의 정상 합계에 넣지 않는다(루트 규칙 '오래됨 · 부분 합은 따로 센다').
 *   unreadVcs 는 등록부를 못 읽었으면 '*' 하나, 그 밖에는 보류 집합에 든(= VM 목록을 온전히 모르는) 켜진 등록의 법인 — 화면이 'VM 이 일부 또는 전부 빠져 있다' 고 말하는 데 쓴다. 꺼 둔 등록은 둘 다 아니다.
 * @returns {{ hold: Set<string>, rows: Array<{ reg: object, vm: object }>, unreadVcs: string[] }}
 */
export function hypervTreeInput({ now = Date.now() } = {}) {
  const hold = hypervHoldIds({ now }); const rows = []; const unreadVcs = [];
  if (hold.has('*')) unreadVcs.push('*');   // 등록부를 못 읽었다 — 목록이 비어 아래 반복이 아무것도 세지 않는다(VM 이 전부 빠지는데 경고가 없던 것: 점검 3회차)
  for (const e of hypervEntries({ now })) {
    if (e.state === 'disabled') continue;
    if (hold.has(String(e.reg.id))) unreadVcs.push(String(e.reg.vcenterId || ''));
    if (isLiveState(e.state)) for (const vm of e.snap?.vms || []) rows.push({ reg: e.reg, vm });
  }
  return { hold, rows, unreadVcs };
}
/** `hv:<등록 id>:<VMId>` 키가 보류 집합에 걸리는가. */
export const hypervKeyHeld = (hold, key) => hold instanceof Set && (hold.has('*') || hold.has(String(key).slice(3, String(key).lastIndexOf(':'))));

/**
 * 관리자 판본이 아닌 응답의 오류 문구 — 접속 주소를 가린다. ssh2 · Node 의 연결 오류 문구에는 주소가 들어 있다(‘connect ECONNREFUSED 10.1.1.1:22’ ·
 *   ‘getaddrinfo ENOTFOUND 이름’) — address 필드만 빼면 오류 문구로 샌다(점검 I-3 — 재현). 등록된 주소(긴 것부터)와 IPv4 꼴을 지운다.
 *   입력은 300자 이하(shape.js capStr)라 정규식은 선형이다.
 */
export function maskHostError(text, hosts = []) {
  let s = String(text || '').slice(0, 300);
  if (!s) return s;
  for (const h of [...hosts].map((x) => String(x || '')).filter((x) => x.length >= 3).sort((a, b) => b.length - a.length)) {
    const low = s.toLowerCase(); const at = low.indexOf(h.toLowerCase());
    if (at >= 0) s = s.split(s.slice(at, at + h.length)).join('(주소 가림)');
  }
  return s.replace(/\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}(?::\d{1,5})?/g, '(주소 가림)');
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
    for (const x of snap?.hosts || []) {
      const h = x.ok ? x : x.last;   // 이번에 못 읽은 호스트는 직전 식별값으로(분류 전용 — 사용률은 hypervHostUsageMap 이 읽은 호스트만 싣는다)
      if (!h || !h.name) continue;
      out.push({
        name: h.name, serviceTag: h.serial || '', vcenterId: reg.vcenterId, model: h.model || '', vendor: h.vendor || '',
        // 물리 코어(Win32_Processor NumberOfCores 합) — ESXi 의 cpuCores 와 같은 뜻. 논리 프로세서(lp)를 넣으면 하이퍼스레딩 호스트가 두 배로 계산된다(점검 M-5). 못 읽으면 null.
        cpuCores: h.cores ?? null, memTotalMB: h.memTotalMB, connectionState: 'CONNECTED', platform: 'hyperv', hypervId: reg.id,
      });
    }
  }
  return out;
}

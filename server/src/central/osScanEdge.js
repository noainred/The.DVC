/**
 * central/osScanEdge.js — 엣지가 로컬에서 돌린 **게스트 조회(실제 OS 스캔)** 결과를 중앙이 받는 쪽(v3.73 · 실제 OS 5단계 — 설계 docs/design/real-os/README.md §4 ②).
 *
 * 왜: 게스트 조회는 VM 마다 게스트 작업(로그인 · 스크립트 실행 · 출력 회수) 여러 번을 왕복한다. 중앙이 위임(site) vCenter 에 직접 붙으면
 *   WAN(800ms+)을 VM 수만큼 왕복한다(루트 CLAUDE.md '백업은 법인 로컬' 과 같은 원칙). 그래서 엣지가 자기 vCenter 를 로컬에서 조회하고 결과만 올린다.
 *
 * 받는 규칙(루트 CLAUDE.md '엣지가 보낸 것은 정제한다'):
 *  · 아는 칸만 · 글자 상한 · 수는 유한한 정수 · 객체만(배열 · 글자 레코드는 버림).
 *  · 소유 — 등록부에 site 로 등록된 vCenter 이고, 그 vCenter 의 인벤토리를 올리는 엣지(중앙 인벤토리 소유)가 있으면 토큰 종류와 무관하게 그 엣지만
 *    (routes/central.js 가 판정 함수를 넘긴다). 데모 vCenter(스냅샷의 mock 표지)는 버림. 거부한 vCenter 는 사유와 함께 응답 · 상태에.
 *  · VM 이름 · 위치 · 설정값 · instanceUuid 는 **중앙 스냅샷의 VM** 이 정본 — 스냅샷에 없는 VM(아직 인벤토리 push 전 · 지워짐 · 위조)은 버리고 센다.
 *    레코드의 uuid(그 결과를 낸 VM — 새 판 엣지만 싣는다)가 스냅샷 VM 의 것과 다르면 그 VM 은 스냅샷에 없는 것이다(vCenter 재구축으로 같은 VM id 를 받은 다른 VM).
 *  · 엣지 시각은 수신 시각으로 자른다(엣지 시계가 앞서 있으면 그 결과가 앞으로의 정상 조회를 영원히 이기지 않게) — 자른 수를 센다.
 *  · 상태(엣지의 마지막 실행 · 탐지 수 · Tools 로 확인돼 건너뛴 수 · 오류 요지 · 인증 정지 수)는 청크 0 에만 — 수 · 짧은 글자만.
 * 저장은 osStore.ingestEdgeGuest(칸 묶음별 병합 — 새것이 없으면 아무것도 안 한다). 엣지 상태는 메모리(엣지가 한 시간에 한 번은 다시 보낸다 — 중앙 재시작 뒤 그때까지 '받은 적 없음').
 */
import { ingestEdgeGuest, pruneMissing, registryVcIds, getScanInfo, otherVmKey } from '../inventory/osStore.js';
import { osKeyOf } from '../inventory/osDb.js';
import { listInventory } from './inventory.js';
import { store } from '../store.js';
import { capStr } from '../util/capStr.js';
import { isMockVcenter } from '../mock/generator.js';

const MAX_RECORDS = 5000;          // 요청 하나(청크)의 레코드 상한 — 엣지 청크는 300개
const MAX_AGENTS = 256;            // 상태를 기억할 엣지 수 상한(공유 토큰은 이름을 주장할 수 있다)
const PRUNE_MIN_MS = 5 * 60_000;   // 수신 뒤 정리(pruneMissing)는 5분에 한 번까지

const s = (v, n) => (typeof v === 'string' ? capStr(v, n) : '');
const int = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : null);
const nonNeg = (v) => { const x = int(v); return x != null && x >= 0 ? x : null; };

/**
 * 레코드 정제(순수 — 시험이 고정). 시각은 now 로 자른다. 형식이 틀린 레코드는 null.
 * @returns {{ rec: object|null, clamped: boolean }}
 */
export function sanitizeOsScanRecord(r, now = Date.now()) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return { rec: null, clamped: false };
  // 상한을 넘는 id 는 잘라 받지 않고 버린다(반증 D B8 — 잘린 id 가 실재 VM 이면 엉뚱한 VM 에 붙는다)
  if (typeof r.vmId !== 'string' || r.vmId.length > 300 || typeof r.vcenterId !== 'string' || r.vcenterId.length > 200) return { rec: null, clamped: false };
  const vmId = s(r.vmId, 300); const vcenterId = s(r.vcenterId, 200);
  if (!vmId || !vcenterId) return { rec: null, clamped: false };
  let clamped = false;
  const at0 = (v) => { const x = int(v); if (x == null || x <= 0) return null; if (x > now) { clamped = true; return now; } return x; };
  const at = at0(r.at);
  if (at == null) return { rec: null, clamped: false };   // 시도 시각이 없는 결과는 병합 규칙이 성립하지 않는다
  const okAt = at0(r.okAt); const errorAt = at0(r.errorAt);
  const os = s(r.os, 256);
  const uuid = osKeyOf({ instanceUuid: typeof r.uuid === 'string' && r.uuid.length <= 64 ? r.uuid : '' });   // 열쇠 규칙 한 벌(빈 값 · 'vm:' 자리표시는 모름) — 상한을 넘으면 자르지 않고 모름
  return {
    rec: {
      vmId, vcenterId, ...(uuid ? { uuid } : {}), os, osId: s(r.osId, 64), osVersion: s(r.osVersion, 64), kernel: s(r.kernel, 256),
      error: os ? s(r.error, 500) : (s(r.error, 500) || '결과 없음'),
      at, okAt: os ? (okAt ?? at) : null, ...(errorAt != null ? { errorAt } : {}),
    },
    clamped,
  };
}

/** 엣지 상태(청크 0) 정제 — 수 · 짧은 글자만. 순수. */
export function sanitizeOsScanEdgeStatus(st, now = Date.now()) {
  if (!st || typeof st !== 'object' || Array.isArray(st)) return null;
  const t = (v) => { const x = nonNeg(v); return x == null || x === 0 ? null : Math.min(x, now); };
  // 수에도 상한(반증 D B2 — 1e300 이 그대로 저장돼 화면 줄이 2,600px 로 늘었다). 상한을 넘으면 모르는 값(null).
  const cap = (v, max) => { const x = nonNeg(v); return x == null || x > max ? null : x; };
  const a = st.auth && typeof st.auth === 'object' && !Array.isArray(st.auth) ? st.auth : {};
  return {
    enabled: st.enabled === true, intervalMin: cap(st.intervalMin, 100_000),
    lastRun: t(st.lastRun), lastFound: cap(st.lastFound, 1_000_000), lastToolsCovered: cap(st.lastToolsCovered, 1_000_000),
    lastErr: s(st.lastErr, 300),
    auth: { vcStopped: cap(a.vcStopped, 10_000) ?? 0, vmStopped: cap(a.vmStopped, 1_000_000) ?? 0, vmSkipped: cap(a.vmSkipped, 1_000_000) ?? 0 },
    version: s(st.version, 32),
    fullMs: (() => { const x = nonNeg(st.fullMs); return x == null ? null : Math.min(x, 7 * 86_400_000); })(),   // 엣지의 전체 전송 주기 — 화면의 '수신 없음' 기준(5축 D L7)
  };
}

const RAW_SEEN_MAX = 20_000;
const _rawSeen = new Map();   // vmId → 자른 결과의 엣지 원본 열쇠(시각 · OS · 오류) — 시계가 앞선 엣지의 같은 결과를 다시 쓰지 않게
const _edges = new Map();   // agentLower → { agent, at, status, records, kept, rejected:[vcId], unknownVm, clamped }
let _lastPrune = 0;

/**
 * 한 요청(청크) 받기.
 * @param {{ agent:string, body:object, snap:object, denied:(vcId:string)=>boolean, now?:number }} o denied — 이 엣지가 그 vCenter 를 쓰면 안 되면 true(routes/central.js 판정)
 * @returns {{ ok:true, records:number, kept:number, rejected:string[], unknownVm:number, clamped:number, same:number }}
 */
export function receiveOsScanChunk({ agent, body, snap, denied, now = Date.now() }) {
  const b = body && typeof body === 'object' ? body : {};
  const all = Array.isArray(b.records) ? b.records : [];
  const list = all.slice(0, MAX_RECORDS);
  const overLimit = all.length - list.length;   // 요청 하나의 상한을 넘은 수 — 조용히 버리지 않고 센다(5축 D L6 · 엣지 청크는 300개라 정상 경로에서는 0)
  const vms = new Map();
  for (const v of Array.isArray(snap?.vms) ? snap.vms : []) if (v && v.id != null) vms.set(String(v.id), v);
  const vcs = new Map();
  for (const v of Array.isArray(snap?.vcenters) ? snap.vcenters : []) if (v && v.id != null) vcs.set(String(v.id), v);
  const rejected = new Set(); let unknownVm = 0; let clamped = 0; let kept = 0; let same = 0;
  const deniedMemo = new Map();
  // 데모(mock)로 채운 vCenter 는 받지 않는다 — 스냅샷의 vCenter(이름 · mock 표지)로 판정한다(5축 D L1: id 만으로 부른 isMockVcenter 는 늘 거짓이었다)
  const isMock = (id) => { const vc = vcs.get(id); return !!vc && (vc.mock === true || isMockVcenter(vc)); };
  // 거부 사유 — denied 는 사유 글자(site · owner …) 또는 거짓 · 데모는 여기서(반증 D 2회차 C1: 사유가 하나로 뭉쳐 '사이트 위임 아님' 이라고만 말했다)
  const whyOf = (id) => { if (!deniedMemo.has(id)) { const d = denied(id); deniedMemo.set(id, d ? (typeof d === 'string' ? d : 'site') : (isMock(id) ? 'mock' : null)); } return deniedMemo.get(id); };
  const rejectedWhy = {};
  let invalid = 0;   // 정제에서 버린 레코드(형식 · 상한 · 시도 시각 없음) — 조용히 사라지지 않게 센다(반증 D 2회차 C2)
  for (const raw of list) {
    const { rec, clamped: c } = sanitizeOsScanRecord(raw, now);
    if (!rec) { invalid += 1; continue; }
    const why = whyOf(rec.vcenterId);
    if (why) { const id = s(rec.vcenterId, 64); rejected.add(id); if (Object.keys(rejectedWhy).length < 50) rejectedWhy[id] = why; continue; }   // 화면 · 응답에 싣는 거부 id 는 64자까지(반증 D B3)
    const vm = vms.get(rec.vmId);
    if (!vm || String(vm.vcenterId) !== rec.vcenterId || otherVmKey(rec.uuid, osKeyOf(vm))) { unknownVm += 1; continue; }
    if (c) clamped += 1;
    // 같은 엣지 원본(자르기 전 시각)을 다시 받으면 쓰지 않는다 — 시계가 앞선 엣지의 결과가 자를 때마다 '새것' 이 되어 매 push 다시 쓰이지 않게(5축 D L4 · 원본 시각은 이 메모리에 둔다)
    // 열쇠는 정제한 수만(반증 D 2회차 B3: 원본 글자를 그대로 넣어 1MB 글자 × VM 수만큼 메모리가 쌓였다) · 기록이 지금 있을 때만 건너뛴다(B4: 정리로 지워진 뒤 같은 원본이면 되살려야 한다)
    const rawKey = `${int(raw.at)}|${int(raw.okAt)}|${int(raw.errorAt)}`;
    if (c && _rawSeen.get(rec.vmId) === rawKey && getScanInfo(rec.vmId)) { same += 1; continue; }
    if (c) { if (_rawSeen.size >= RAW_SEEN_MAX) _rawSeen.clear(); _rawSeen.set(rec.vmId, rawKey); }
    if (ingestEdgeGuest(vm, rec) === 'same') same += 1; else kept += 1;
  }
  const key = String(agent || '').toLowerCase();
  const chunk0 = b.chunk == null || Number(b.chunk) === 0;
  const prev = _edges.get(key);
  const st = chunk0 ? sanitizeOsScanEdgeStatus(b.status, now) : (prev?.status ?? null);
  // 가장 오래 소식이 없는 엣지부터 밀어낸다(반증 D B4 — Map 은 같은 열쇠를 다시 넣어도 순서가 그대로라 매시간 보고하는 정상 엣지가 먼저 밀렸다 · 지웠다 다시 넣어 맨 뒤로)
  const rejList = [...new Set([...(chunk0 ? [] : prev?.rejected || []), ...rejected])].slice(0, 50);
  const whyAll = new Map([...Object.entries(chunk0 ? {} : prev?.rejectedWhy || {}), ...Object.entries(rejectedWhy)]);
  _edges.delete(key);
  if (_edges.size >= MAX_AGENTS) { const first = _edges.keys().next().value; if (first !== undefined) _edges.delete(first); }
  _edges.set(key, {
    agent: s(agent, 64), at: now, status: st,
    // 청크 0 이 새 주기 — 수는 그 주기의 청크를 더한다
    records: (chunk0 ? 0 : prev?.records || 0) + list.length, kept: (chunk0 ? 0 : prev?.kept || 0) + kept,
    rejected: rejList,
    // 사유 표는 남긴 rejected 50개의 사유만(반증 D 3회차 B2 · 4회차: 객체 항목을 잘라 고르면 숫자 모양 id 가 앞으로 정렬돼 rejected 와 다른 50개를 골랐다)
    rejectedWhy: Object.fromEntries(rejList.filter((id) => whyAll.has(id)).map((id) => [id, whyAll.get(id)])),
    invalid: (chunk0 ? 0 : prev?.invalid || 0) + invalid,
    unknownVm: (chunk0 ? 0 : prev?.unknownVm || 0) + unknownVm, clamped: (chunk0 ? 0 : prev?.clamped || 0) + clamped,
    overLimit: (chunk0 ? 0 : prev?.overLimit || 0) + overLimit,
  });
  // 지워진 VM · vCenter 정리 — 중앙이 직접 조회하는 vCenter 가 없으면 중앙 스캔 경로의 정리가 돌지 않는다(그 경로는 대상 0 이면 일찍 끝난다).
  if (now - _lastPrune >= PRUNE_MIN_MS) {
    _lastPrune = now;
    try { pruneMissing(snap, { registryIds: registryVcIds() }); } catch (e) { console.warn(`[central] 실제 OS 결과 정리 실패: ${e?.message || e}`); }
  }
  return { ok: true, records: list.length, kept, same, rejected: [...rejected], rejectedWhy, invalid, unknownVm, clamped, overLimit };
}

/** 라우트용 — 지금 중앙 스냅샷으로 받는다. */
export function receiveOsScanFromEdge({ agent, body, denied }) { return receiveOsScanChunk({ agent, body, snap: store.get(), denied }); }

/** 엣지별 마지막 수신 상태(중앙 화면 · 서비스 점검). 범위 계정에는 라우트가 가린다(엣지 이름 · vCenter id). */
export function osScanEdgeList() {
  return [..._edges.values()].map((e) => ({ ...e, rejected: [...e.rejected], rejectedWhy: { ...(e.rejectedWhy || {}) } })).sort((a, b) => String(a.agent).localeCompare(String(b.agent)));
}
/**
 * 보고 없는 엣지 — 등록부의 위임(site) vCenter 의 **인벤토리를 올리는 엣지**(중앙 인벤토리 소유 — 반증 D 2회차 A1: 등록부에는 remoteAgent 칸이 없다) 중
 *   이 중앙이 게스트 조회 결과를 받은 적이 없는 곳(조용히 빠지지 않게). 인벤토리 소유 엣지가 아직 없는 위임 vCenter 는 agent '' 로 묶는다.
 *   엣지 판이 실제 OS 5단계 이전이거나 push 가 꺼져 있거나(AGENT_PUSH_OSSCAN) 중앙 재시작 뒤 아직 한 시간이 안 됐다 — 원인은 단정하지 않는다.
 * @param {object[]} registry vcenters.json 항목들
 * @param {{ vcenterId:string, agent:string }[]} [inventory] 중앙 인벤토리 소유(listInventory — 시험이 주입)
 * @returns {{ agent:string, vcenters:string[] }[]}
 */
export function osScanEdgeMissing(registry, inventory = listInventory()) {
  const owner = new Map((Array.isArray(inventory) ? inventory : []).map((e) => [String(e.vcenterId), String(e.agent || '').trim()]));
  const byAgent = new Map();
  for (const v of Array.isArray(registry) ? registry : []) {
    if (!v || v.id == null || (v.collectMode || 'direct') !== 'site') continue;
    if (v.enabled === false || v.maintenance) continue;   // 꺼 두었거나 점검 중인 vCenter 에는 조치를 권하지 않는다(반증 D 3회차 C1 — 직접 수집 판정과 같은 칸)
    const a = owner.get(String(v.id)) || '';
    const k = a.toLowerCase();
    if (k && _edges.has(k)) continue;
    const e = byAgent.get(k) || { agent: s(a, 64), vcenters: [] };
    e.vcenters.push(s(String(v.id), 200));
    byAgent.set(k, e);
  }
  return [...byAgent.values()].sort((x, y) => x.agent.localeCompare(y.agent));
}
export function _resetOsScanEdgeForTest() { _edges.clear(); _lastPrune = 0; _rawSeen.clear(); }

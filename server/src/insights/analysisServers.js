/**
 * 서버 분석 공용 — iDRAC 등록부(중앙) + 위임 법인의 원격 인벤토리 병합·법인 귀속·필터(v2.579 에
 * `routes/admin/shared.js` 에서 분리, ARCH-04).
 *
 * 왜 옮겼나: 이 함수들은 도메인 로직인데 **라우트 공용 파일**에 살아 있었고, 도메인 모듈 4곳
 * (`idrac/roomTempSeries`·`idrac/serverTempSeries`·`insights/serialLookup`·`agent/autoRegister`)이
 * 그것을 가져다 쓰면서 **도메인 → routes** 방향 의존이 생겼다. 라우트 5곳은 `routes/admin/shared.js`
 * 가 같은 이름을 재수출하므로 바뀌지 않는다. 본문은 원본 그대로다(동작 변경 0).
 *
 * `analysisServersWithRemote(req)` 의 `req` 는 **선택**이다 — 없으면 `analysisFilter(undefined)` 가
 * 빈 범위(= 전체)를 돌려준다(온도 시계열처럼 요청 밖에서 부르는 곳이 그 경로다).
 */
import { store } from '../store.js';
import { loadRegistry as loadIdracRegistry } from '../idrac/registry.js';
import { getInventory as getIdracInventory } from '../idrac/invCache.js';
import { loadCollectors } from '../collector/registry.js';
import { allRemoteServers, dedupRemoteServers } from '../collector/remoteInventory.js';
import { rangeCorpOf } from '../central/idracRangeOwner.js';
import { matchDatacenterId, resolvePickedDc } from '../collector/datacenterMatch.js';
import { serverInScope } from './analysisScope.js';
import { listDatacenters, getDatacenterAssign, ensureDatacenter } from '../datacenter/store.js';
import { listScanRanges } from '../idrac/scanRanges.js';
import { buildScanSiteIndex, scanSiteOf, hostIpNum } from '../idrac/scanSite.js';

// 서버 분석 공용 필터 술어. 쿼리로 3가지 축을 지원한다:
//   ?vcenterId=<id>      — 그 vCenter의 가상화 장비만 (vcenterId 일치). __unmapped__=vCenter 미지정.
//   ?datacenterId=<id>   — 그 법인(DataCenter)의 모든 장비 (dcOf 일치). __unmapped__=법인 미지정.
//   ?baremetal=1         — vCenter에 속하지 않는 물리(베어메탈) 장비만.
// dcOf: 스캔 등록분은 datacenterId 직접, 그 외는 vCenter→DataCenter 할당으로 해석.
export function analysisFilter(req) {
  const scope = {
    vcenterId: String(req?.query?.vcenterId || '').trim(),
    datacenterId: String(req?.query?.datacenterId || '').trim(),
    baremetal: String(req?.query?.baremetal || '') === '1',
  };
  const assign = getDatacenterAssign();
  return (s) => serverInScope(s, scope, assign);
}

// 서비스태그(정규화) → vCenter id 맵(스냅샷 호스트 기준). Dell 서비스태그 == ESXi 하드웨어
// 일련번호이므로, 물리 iDRAC 서버를 그 서버가 실제로 돌리는 ESXi 호스트의 vCenter에 매핑한다.
export function hostVcByTag() {
  const m = new Map();
  for (const h of (store.get().hosts || [])) {
    const t = String(h.serviceTag || '').trim().toLowerCase();
    if (t && h.vcenterId && !m.has(t)) m.set(t, h.vcenterId);
  }
  return m;
}

// 서비스태그(정규화) → ESXi 호스트명(vCenter 스냅샷). iDRAC 인벤토리에 hostName 이 없거나
// 아직 갱신 전(30분 주기·구버전 엣지)인 서버도 vCenter 쪽 이름으로 즉시 표시하기 위한 폴백.
export function hostNameByTag() {
  const m = new Map();
  for (const h of (store.get().hosts || [])) {
    const t = String(h.serviceTag || '').trim().toLowerCase();
    if (t && h.name && !m.has(t)) m.set(t, h.name);
  }
  return m;
}
// 서비스태그(정규화) → vCenter 호스트 물리 NIC(config.network.pnic 수집분). NIC 속도/모델
// 화면의 'vCenter 수집' 별도 컬럼용 — iDRAC 인벤토리와 독립된 교차 검증 소스. 엣지 위임
// vCenter도 인벤토리 push에 호스트 객체 전체가 실리므로 중앙에서 동일하게 조회된다.
export function hostNicsByTag() {
  const m = new Map();
  for (const h of (store.get().hosts || [])) {
    const t = String(h.serviceTag || '').trim().toLowerCase();
    if (t && Array.isArray(h.nics) && h.nics.length && !m.has(t)) m.set(t, h.nics);
  }
  return m;
}

// 서버에 mappedVcenterId(서비스태그로 찾은 vCenter)를 부여. 스캔 등록분은 vcenterId가 비어도
// 서비스태그가 ESXi 호스트와 일치하면 그 vCenter의 '가상화 장비'로 분류된다.
export function withMappedVc(s, tagMap) {
  const tag = String(s.serviceTag || s.inv?.system?.serviceTag || '').trim().toLowerCase();
  return { ...s, mappedVcenterId: (tag && tagMap.get(tag)) || '' };
}

// 서버 분석 공용 — iDRAC 서버 목록(OME 제외) + mappedVcenterId 부여 후 필터. 중앙 로컬 레지스트리만
// (온도 시계열처럼 중앙 직접 수집분에만 의미 있는 뷰용).
// (구) 중앙 로컬 등록 서버만 — 모든 분석 탭이 analysisServersWithRemote(원격 포함)로 이전해 미사용.

// 수집기(에이전트) → DataCenter id 매핑. collector.datacenter 라벨/이름/ id를 등록된
// DataCenter(id 또는 name, 대소문자 무시)에 맞춘다. '에이전트로 검색하면 그 법인에 속하게'의 근거.
export function collectorToDatacenterMap() { return collectorDcMaps().map; }

/**
 * v2.972: { map: 수집 서버 id → 법인 id(사용자 매칭 → 이름 맞춤), manual: 사용자 매칭만(지금 목록에 있는 법인) }.
 * 사용자 매칭(collector.datacenterId — 설정 › 수집 서버)은 그 법인이 지금 목록에 있을 때만 쓴다(지워진 법인이면 이름 맞춤으로).
 */
export function collectorDcMaps() {
  const dcs = listDatacenters();
  // P5(v2.985): 실제 법인 id 로(정확 일치 → 대소문자 무시 — collector/datacenterMatch.js resolvePickedDc 하나, 반증 D2).
  const map = new Map(); const manual = new Map();
  for (const c of loadCollectors()) {
    const picked = resolvePickedDc(c.datacenterId, dcs);
    if (picked) { map.set(String(c.id), picked); manual.set(String(c.id), picked); continue; }
    map.set(String(c.id), matchDatacenterId([c.datacenter, c.id, c.name], dcs));
  }
  return { map, manual };
}

// 원격 서버 + DataCenter 해석: 엣지가 datacenterId를 태깅하지 못한 경우(스캔 시점/버전 차이)에도
// 그 서버를 보고한 수집기(에이전트)의 소속 DataCenter로 자동 귀속시킨다.
/** 원격 서버 + 법인 해석(물리 키로 합치기 **전** — 합치기는 `remoteServersResolved`). */
function remoteServersResolvedAll() {
  const { map: m, manual } = collectorDcMaps();
  // v2.972: 사용자가 이 수집 서버를 법인에 매칭했으면 그 수집 서버가 보고한 서버는 모두 그 법인이다(법인 · vCenter · 수집 서버 1:1:1) —
  //   엣지가 자기 목록으로 붙인 법인 id(중앙 목록에 없을 수 있다)보다 먼저. 매칭이 없으면 예전대로 엣지 태그 → 이름 맞춤.
  // v3.127(iDRAC 법인 전환 5-3 · I3): 엣지 자기 대역으로 찾은 서버는 중앙이 정한 **대역의 법인**이 먼저다. 승인 대기 대역이면 법인 미지정(이름 맞춤 · 스캔 대역으로도 채우지 않는다).
  return allRemoteServers().map((s) => {
    const byRange = s.scanRangeId ? rangeCorpOf(s.collectorId, s.scanRangeId) : undefined;
    if (byRange !== undefined) return { ...s, datacenterId: byRange, dcSource: byRange ? 'range-owner' : 'range-pending' };
    return remoteDcOf(s, manual, m);
  });
}
function remoteDcOf(s, manual, m) {
  return ({ ...s, datacenterId: manual.get(String(s.collectorId)) || s.datacenterId || m.get(String(s.collectorId)) || '' });
}
export function remoteServersResolved() {
  // 같은 엣지를 둘 이상의 수집서버(대소문자만 다른 'nj'·'NJ' 등)가 pull하면 동일 물리 서버가
  // 중복 유입돼 목록·집계가 2배가 된다 → 물리 식별키로 dedup.
  return dedupRemoteServers(remoteServersResolvedAll());
}

// 서버 분석 공용(원격 포함) — 중앙 로컬 + 위임 법인의 원격 인벤토리를 병합(id 중복은 중앙 우선).
// 위임 스캔으로 엣지에만 등록된 서버가 서버 분석에 나타나게 한다. 온도도 엣지 export의
// 최신 센서(s.sensors)로 포함된다(법인별 온도 탭).
export function analysisServersWithRemote(req) {
  return serversWithRemote(req, false).servers;
}
/**
 * `analysisServersWithRemote` 와 같은 목록(`servers`) + 그 목록을 만들며 **빠진 서버**(`dropped` — 물리 키 합치기에서 진 원격 서버 · 중앙과 id 가 같은 원격 서버 · 같은 꼴로 해석 ·
 * 중앙 등록부의 OME 연결 — 13회차 M13-3)를 함께.
 * 랙 실장도 가림 재료(`rack/material.js`)가 쓴다 — 재료는 등록부에 올라온 관리 주소 **전부**여야 한다(12회차 X12-1 — 재현: 합치기 키가 서비스 태그라
 *   자리표시 태그('To Be Filled By O.E.M.' · 'None') 서버 여러 대 · 같은 장비를 다른 주소로 올린 엣지의 둘째 이후 관리 FQDN 이 재료에서 빠져 조회 계정에 원문으로 나갔다).
 * 목록 · 집계(서버 분석 · 연결)는 예전 그대로 `servers` 를 쓴다.
 */
export function analysisServersWithRemoteAndDropped(req) {
  return serversWithRemote(req, true);
}
function serversWithRemote(req, wantDropped) {
  const pred = analysisFilter(req);
  const tagMap = hostVcByTag();
  const idx = scanSiteIndex();
  const assign = getDatacenterAssign();
  const prep = (s) => withScanDatacenter(withMappedVc(s, tagMap), idx, assign);
  const registry = loadIdracRegistry();
  const local = registry.filter((s) => s.type !== 'ome').map(prep).filter(pred);
  const seen = new Set(local.map((s) => String(s.id)));
  const all = remoteServersResolvedAll();
  const merged = dedupRemoteServers(all);
  const remote = []; const dropped = [];
  for (const s0 of merged) { const s = prep(s0); if (!seen.has(String(s.id)) && pred(s)) remote.push(s); else if (wantDropped && pred(s)) dropped.push(s); }
  if (wantDropped && merged.length !== all.length) {
    const kept = new Set(merged);
    for (const s0 of all) if (!kept.has(s0)) { const s = prep(s0); if (pred(s)) dropped.push(s); }
  }
  // OME 연결(관리 콘솔)은 서버 목록 · 집계에서 빼지만 그 주소는 iDRAC 등록부의 관리 주소다 — 가림 재료에는 넣는다(13회차 M13-3 · 재료 경계 'iDRAC 등록부(중앙 + 원격)' 그대로)
  if (wantDropped) for (const s of registry) if (s.type === 'ome' && pred(s)) dropped.push(s);
  // `merged` = 법인을 풀고 물리 키로 합친 원격 서버(스캔 대역 법인을 입히기 전 — `remoteServersResolved()` 와 같은 값). 랙 실장도 재료 공백이 같은 읽기에서 쓴다(23회차 R23S-1 · R23L-1 — 다시 풀지 않는다).
  return { servers: local.concat(remote), dropped, merged };
}

/*
 * v2.660(사용자 요청 "미 가상화 물리서버도 idrac scan 할때 사용한 agent 가 속한 데이터 센터로 분류해줘"):
 * 법인(datacenterId)이 비어 있고 vCenter 로도 법인을 알 수 없는 서버는 서버 분석의 법인 칩에서 빠지고
 * 'Baremetal' 에만 보였다. 그 IP 를 포함하는 iDRAC 스캔 대역 → 대역의 에이전트(수집 서버)가 속한 데이터센터
 * (모르면 그 대역을 등록한 법인)로 채운다. 판정은 idrac/scanSite.js 하나(iDRAC 통합 추이의 사이트와 같은 색인).
 *  · 이미 법인이 있거나, vCenter→법인 할당이 있는 서버는 **건드리지 않는다**(기존 귀속 우선).
 *  · 대역이 겹쳐 서로 다른 법인을 가리키면 채우지 않는다(지어내지 않는다) — dcSource 'scan-ambiguous' 로 밝힌다.
 */
export function scanSiteIndex() {
  let entries = [];
  try { entries = listScanRanges(); } catch { entries = []; }
  const byCollector = collectorToDatacenterMap();
  const lower = new Map([...byCollector].map(([k, v]) => [String(k).toLowerCase(), v]));
  const names = new Map(loadCollectors().map((c) => [String(c.name || '').toLowerCase(), byCollector.get(String(c.id)) || '']));
  const agentDc = (a) => byCollector.get(a) || lower.get(String(a).toLowerCase()) || names.get(String(a).toLowerCase()) || '';
  // v3.127: 법인 관리 대역의 법인은 중앙이 그 대역에 정한 값이다(엣지 이름으로 짐작한 법인보다 먼저).
  //   엣지가 스스로 등록한 대역(corpNew)은 이 짐작에 쓰지 않는다 — 사설 주소는 법인마다 겹쳐, 중앙에 등록한 다른 서버의 법인을 바꾸거나 지웠다. 그 엣지가 찾은 서버의 법인은 대역 번호로 이미 정해진다.
  return buildScanSiteIndex(entries.filter((e) => !e.corpNew).map((e) => (e.managedBy === 'corp' ? { ...e, agent: '' } : e)), { agentDc });
}
export function withScanDatacenter(s, idx, assign = null) {
  if (!s || String(s.datacenterId || '').trim() || s.dcSource === 'range-pending') return s;
  const effVc = String(s.vcenterId || s.mappedVcenterId || '').trim();
  const a = assign || getDatacenterAssign();
  if (effVc && a && Object.hasOwn(a, effVc) && a[effVc]) return s;   // 자기 키만(24회차 R24S-2 — 'constructor' 꼴 vCenter id 가 Object 의 함수로 '할당 있음' 이 됐다)
  const r = scanSiteOf(hostIpNum(s.host), idx);
  if (r.match && r.match.datacenterId) return { ...s, datacenterId: r.match.datacenterId, dcSource: r.match.dcSource === 'agent' ? 'scan-agent' : 'scan-range', scanSite: r.match.site };
  if (r.ambiguous) return { ...s, dcSource: 'scan-ambiguous' };
  return s;
}

// 인벤토리 조회: 원격 서버는 엣지가 실어 보낸 콤팩트 인벤토리(s.inv)를, 중앙 서버는 캐시를 쓴다.
export function invForServer(s) {
  return (s && s.remote) ? (s.inv || null) : getIdracInventory(s.id);
}

// 수집 서버의 데이터센터(라벨/ id)를 DataCenter로 자동 등록 — '스캔 대역 추가' 등 DataCenter
// 목록에 바로 뜨게 한다(수집 서버만 있고 법인 미등록이면 스캔 대상에 안 보이던 문제 해결).
// P6(v2.985 — 재현): 이미 그 수집 서버의 법인이 정해졌으면 새 법인을 만들지 않는다. 예전에는 라벨 'Seoul' 이 기존 법인
//   'dc-seoul'(이름 'Seoul 법인')과 id 가 달라 'Seoul' 법인을 하나 더 만들어 법인 목록에 둘이 나란히 보였다(목 데이터에서 발견 —
//   운영도 라벨이 기존 법인의 id 와 다르면 같다). 건너뛰는 경우: ① 사용자가 매칭한 법인(collector.datacenterId)이 지금 목록에 있다
//   ② 라벨 · id · 이름이 기존 법인의 id 또는 **이름**과 맞는다(collector/datacenterMatch.js — 판정과 같은 규칙).
export function ensureCollectorDatacenter(c) {
  if (!c) return;
  const dcs = listDatacenters();
  const picked = String(c.datacenterId || '').trim().toLowerCase();
  if (picked && dcs.some((d) => String(d.id).toLowerCase() === picked)) return;
  // 반증 D1: 라벨이 있으면 **라벨만** 본다 — id · 이름이 우연히 다른 법인과 같아 라벨이 밝힌 새 법인을 막지 않게(IP 관리 dcIdOf 도 라벨만 본다).
  const label = String(c.datacenter || '').trim();
  if (matchDatacenterId(label ? [label] : [c.id, c.name], dcs)) return;
  const id = (label || c.id || '').toString();
  if (id) ensureDatacenter({ id, name: label || c.name || c.id });
}


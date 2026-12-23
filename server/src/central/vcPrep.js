/**
 * central/vcPrep.js — vCenter 전환 절차 나 2단계의 '전환 준비 엣지'(v3.111 — 설계 정렬 · 시안 docs/design/corp-federation-vcenter '전환 절차 나').
 *
 *   설계: ① 법인이 같은 id 로 엣지에 등록 → 대조 '양쪽 등록 — 전환 준비'(화면 자료는 중앙 수집분) ② 엣지가 올린 수집 결과가 중앙에 도착했는지 · VM · 호스트 수가
 *   중앙 수집분과 크게 다르지 않은지 확인(자동 + 중앙 관리자) ③ 관리자가 '법인 관리로 전환' ④ 되돌림.
 *   ②를 하려면 중앙이 **전환하기 전에** 그 엣지의 인벤토리를 받아 둬야 한다(화면에는 싣지 않는다 — store.js 는 collectMode 'site' 항목만 엣지 자료를 싣는다).
 *   누가 보낼 수 있는지는 대조 하나(edgeVcRegistry.js compareVcRegistries 의 prepAgent)로 정한다 — 같은 판정을 수신(routes/central.js /inventory) ·
 *   수집 주기 정리(store.js → pruneInventory directOwner) · 화면이 함께 쓴다. v3.110 의 '전환 중' 표지(corpSwitch · 24시간 시한 · 자동 마침)는 없앴다.
 *
 *   안전측: 엣지 요약 보관 파일을 못 읽거나 판정이 던지면 **아무 엣지도** 준비 엣지가 아니다(중앙 직접 수집 vCenter 의 엣지 인벤토리를 받지 않고 · 남은 것은 정리가 지운다).
 */
import { compareVcRegistries, listEdgeVcRegistry, edgeVcRegistryLoadError } from './edgeVcRegistry.js';
import { collectorDirState } from '../localCollector/assign.js';
import { getDatacenterAssign, listDatacenters, datacentersLoadError } from '../datacenter/store.js';
import { listEdgeVcDefaults, edgeVcDefaultsLoadError } from './edgeVcDefaults.js';
import { loadCollectors, registryLoadError } from '../collector/registry.js';
// 수집 서버의 사용자 매칭은 insights/analysisServers.js collectorDcMaps().manual 과 같은 판정(resolvePickedDc 하나) — 그 모듈은 store.js 를 import 해
//   store.js → vcPrep.js 와 순환이 생기므로(arch2579 ②-b) 판정 함수만 직접 쓴다.
import { resolvePickedDc } from '../collector/datacenterMatch.js';

const lc = (v) => String(v || '').trim().toLowerCase();

/** 이 중앙의 로컬 수집 프로세스 이름(소문자 · 없으면 '') — 그것은 중앙 자신의 수집이라 법인 엣지로 보지 않는다(중앙 비밀번호를 복사해 수집한다). */
//   반증 v3.111-V9: 설정 폴더 · portal.env 를 '못 읽음'(없음이 아님)이면 LOCAL_UNKNOWN — 그 동안은 어떤 엣지도 준비 엣지 · 승인 근거로 보지 않는다(안전측).
export const LOCAL_UNKNOWN = '\u0000local-unknown';
export function localCollectorAgent() { try { const st = collectorDirState(); return st.ok ? lc(st.agent) : (st.none ? '' : LOCAL_UNKNOWN); } catch { return LOCAL_UNKNOWN; } }

/**
 * 반증 v3.111-V1: 귀속 대조 입력 — vCenter id → 법인(DataCenter) 배정, 엣지 이름(소문자) → 그 엣지 기본값의 법인.
 *   준비 엣지는 '그 vCenter 의 법인 = 그 엣지에 정해 둔 법인' 일 때만이다(엣지가 스스로 올린 id · 주소만으로 남의 vCenter 인벤토리를 받던 결함).
 *   못 읽으면 빈 Map(= 아무도 준비 엣지가 아님 — 안전측).
 */
//   엣지의 법인 근거는 관리자가 정한 것 둘뿐이다(수집 서버 등록은 사용자 매칭 datacenterId 만 — 이름 맞춤 · 자기등록 값 · 검증 안 된 항목은 쓰지 않는다)(엣지가 올린 자료 · 인벤토리 소유에서 끌어내지 않는다 — 그것은 이 판정으로 생기는 결과라 순환):
//     ① 엣지별 기본값(edge-vc-defaults.json — V1 '엣지에 법인 · 지역을 미리 지정') ② 수집 서버 등록부의 사용자 매칭 datacenterId(resolvePickedDc — collectorDcMaps().manual 과 같은 판정).
//   값은 Set(엣지 하나가 여러 법인을 맡을 수 있다 — D7). 원천 하나를 못 읽으면 그 원천만 빈다(근거가 줄어들 뿐 — 안전측).
export function corpMaps() {
  const corpOf = new Map(); const edgeCorp = new Map();
  const add = (agent, dc) => { const a = lc(agent); const d = lc(dc); if (!a || !d) return; if (!edgeCorp.has(a)) edgeCorp.set(a, new Set()); edgeCorp.get(a).add(d); };
  try { for (const [k, v] of Object.entries(getDatacenterAssign() || {})) if (v) corpOf.set(String(k).trim(), lc(v)); } catch { return { corpOf: new Map(), edgeCorp: new Map(), edgeCorpUnread: true }; }
  try { if (!edgeVcDefaultsLoadError()) for (const d of listEdgeVcDefaults()) if (d && d.agent) add(d.agent, d.datacenterId); } catch { /* 이 원천만 빈다 */ }
  try {
    // 반증 3차-1: 관리자가 정한 매칭(manual)만 — '이름 맞춤'(map)은 엣지 자기등록 본문의 datacenter 값으로 채워져 엣지가 스스로 법인을 얻었다.
    //   검증되지 않은 자기등록 항목은 빼고, 표시 이름이 겹치는 항목은 이름으로 잇지 않는다(resolveCollectorByName 의 모호함 거절과 같은 규칙).
    const dcs = listDatacenters();
    const list = (loadCollectors() || []).filter((c) => c && !c.selfRegUnverified);
    const manual = new Map();
    for (const c of list) { const picked = resolvePickedDc(c.datacenterId, dcs); if (picked) manual.set(String(c.id), picked); }
    const nameCount = new Map();
    for (const c of list) { const n = lc(c.name); if (n) nameCount.set(n, (nameCount.get(n) || 0) + 1); }
    for (const c of list) {
      const dc = manual.get(String(c.id)); if (!dc) continue;
      add(c.id, dc);
      if (nameCount.get(lc(c.name)) === 1) add(c.name, dc);
    }
  } catch { /* 이 원천만 빈다 */ }
  // v3.126 반증 2차-2: '정해 둔 법인이 없다' 와 '못 읽었다' 는 다르다 — iDRAC 대역은 없으면 승인 대기 · 법인 미지정으로 가르므로 못 읽음을 따로 말한다.
  let edgeCorpUnread = false; try { edgeCorpUnread = !!(edgeVcDefaultsLoadError() || registryLoadError() || datacentersLoadError()); } catch { edgeCorpUnread = true; }
  return { corpOf, edgeCorp, edgeCorpUnread };
}

/**
 * 중앙 직접 수집(법인 관리 아님) 항목마다 전환 준비 엣지(소문자 · 없으면 '').
 * @param {object[]} vcenters 등록부 목록(loadVcenterConfig().vcenters 또는 listRegistry()) — id · host · collectMode · managedBy 만 본다
 * @param {number} [now]
 * @returns {Map<string,string>} 중앙 직접 수집 항목의 id 만 담는다(site · 법인 관리 항목은 없음)
 */
export function directPrepOwners(vcenters, now = Date.now(), { edges = null, localAgent = null, corp = null } = {}) {
  const out = new Map();
  const list = Array.isArray(vcenters) ? vcenters : [];
  const central = [];
  for (const v of list) {
    if (!v || v.id == null || String(v.id) === '') continue;
    if ((v.collectMode || 'direct') === 'site' || v.managedBy === 'corp') continue;
    out.set(String(v.id), '');
    central.push({ id: String(v.id), name: '', host: v.host, collectMode: 'direct' });
  }
  if (!out.size) return out;
  let ev = edges;
  try {
    if (!ev) { if (edgeVcRegistryLoadError()) return out; ev = listEdgeVcRegistry(); }
    const cmp = compareVcRegistries({ central, edges: ev, now, localAgent: localAgent ?? localCollectorAgent(), ...(corp || corpMaps()) });
    for (const r of cmp.rows) if (out.has(r.id) && r.prepAgent) out.set(r.id, lc(r.prepAgent));
  } catch { for (const k of out.keys()) out.set(k, ''); }
  return out;
}

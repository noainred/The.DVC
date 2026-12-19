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

const lc = (v) => String(v || '').trim().toLowerCase();

/** 이 중앙의 로컬 수집 프로세스 이름(소문자 · 없으면 '') — 그것은 중앙 자신의 수집이라 법인 엣지로 보지 않는다(중앙 비밀번호를 복사해 수집한다). */
export function localCollectorAgent() { try { const st = collectorDirState(); return st.ok ? lc(st.agent) : ''; } catch { return ''; } }

/**
 * 중앙 직접 수집(법인 관리 아님) 항목마다 전환 준비 엣지(소문자 · 없으면 '').
 * @param {object[]} vcenters 등록부 목록(loadVcenterConfig().vcenters 또는 listRegistry()) — id · host · collectMode · managedBy 만 본다
 * @param {number} [now]
 * @returns {Map<string,string>} 중앙 직접 수집 항목의 id 만 담는다(site · 법인 관리 항목은 없음)
 */
export function directPrepOwners(vcenters, now = Date.now(), { edges = null, localAgent = null } = {}) {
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
    const cmp = compareVcRegistries({ central, edges: ev, now, localAgent: localAgent ?? localCollectorAgent() });
    for (const r of cmp.rows) if (out.has(r.id) && r.prepAgent) out.set(r.id, lc(r.prepAgent));
  } catch { for (const k of out.keys()) out.set(k, ''); }
  return out;
}

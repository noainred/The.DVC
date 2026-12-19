/**
 * central/edgeAuditCorp.js — 엣지 작업 기록을 **법인별로 묶는** 판정(v3.111 작업 기록 설계 정렬 A11).
 *
 * 설계(구조 제안서 4판 '법인 포탈 작업 기록(전수)'): 중앙은 '법인 포탈이 올린 기록을 법인별로 모아 찾아봄'. 예전 중앙 조회는 '엣지 × 달' 뿐이었다.
 *
 * 엣지 → 법인 근거(지어내지 않는다 — 기존 코드에 있는 두 근거만):
 *   ① 수집 서버 등록부(`collector/registry.js` — 이름 또는 id 가 그 엣지 이름인 항목)의 법인: 사용자가 정한 법인 매칭(`datacenterId`, v2.972) →
 *      없으면 이름 맞춤(datacenter · id · name). 판정은 서버 분석이 쓰는 `insights/analysisServers.js collectorDcMaps` 하나다(복제하지 않는다).
 *   ② 그 엣지가 맡은 vCenter(`bmusage/edgeCorps.js edgeCorpsSource` — 사이트 vCenter 의 담당 엣지 · 위임 인벤토리 소유 · 관측 collectedBy ·
 *      엣지 보고 베어메탈)의 DataCenter(`datacenter/store.js datacenterOfVcenter`).
 *   둘 다 없으면 '법인 모름'(빈 목록 — 화면이 그렇게 밝힌다). 두 근거가 다른 법인을 말하면 둘 다 싣는다(엣지 하나가 여러 법인을 맡을 수 있다 — D7).
 * ⚠ 코드의 DataCenter 는 **법인 묶음**이다(루트 CLAUDE.md '법인 1 : 데이터센터 N' — 물리 데이터센터는 랙 실장도 원장). 여기 '법인' = DataCenter id.
 * ⚠ 이 매핑은 순간 상태다(점검중 · 엣지 보고 만료면 ② 가 빈다) — 기록 자체에는 법인을 적지 않고 볼 때마다 판정한다(엣지 = 기록의 원래 열쇠).
 */
import { listDatacenters, datacenterOfVcenter } from '../datacenter/store.js';
import { loadCollectors } from '../collector/registry.js';
import { collectorDcMaps } from '../insights/analysisServers.js';
import { edgeCorpsSource } from '../bmusage/edgeCorps.js';

const norm = (s) => String(s || '').trim().toLowerCase();

/**
 * 판정 함수를 만든다(입력은 한 번만 모은다 — 한 요청 안에서 엣지마다 다시 모으지 않는다). 원천 하나를 못 읽으면 그 원천만 비운다.
 * @returns {(agent:string) => { corps: Array<{id:string,name:string,basis:string[]}> }}
 */
export function edgeAuditCorpResolver() {
  const safe = (fn, d) => { try { return fn(); } catch { return d; } };
  const dcs = safe(() => listDatacenters(), []);
  const names = new Map(dcs.map((d) => [String(d.id), String(d.name || d.id)]));
  const dcMap = safe(() => collectorDcMaps().map, new Map());
  const collectors = safe(() => loadCollectors(), []);
  const vcOf = safe(() => edgeCorpsSource(), () => []);
  return (agent) => {
    const a = norm(agent);
    const by = new Map();   // id -> Set(basis)
    const add = (id, basis) => { const k = String(id || ''); if (!k) return; if (!by.has(k)) by.set(k, new Set()); by.get(k).add(basis); };
    if (a) {
      for (const c of Array.isArray(collectors) ? collectors : []) {
        if (!c || (norm(c.id) !== a && norm(c.name) !== a)) continue;
        add(dcMap.get(String(c.id)), 'collector');
      }
      let vcs = [];
      try { vcs = vcOf(agent) || []; } catch { vcs = []; }
      for (const vc of vcs) add(safe(() => datacenterOfVcenter(vc), ''), 'vcenter');
    }
    const corps = [...by.entries()].map(([id, b]) => ({ id, name: names.get(id) || id, basis: [...b].sort() }))
      .sort((x, y) => x.name.localeCompare(y.name));
    return { corps };
  };
}

/** 법인 모름 묶음의 id(화면 · 라우트 공용). */
export const UNKNOWN_CORP = '_unknown';

/**
 * 엣지 목록 → 법인 묶음(순수에 가깝게 — resolver 를 받는다).
 * @param {Array<{key:string,name:string}>} edges listEdgeAuditAgents()
 * @returns {{ edges: Array, corps: Array<{id:string,name:string,keys:string[],months:string[]}> }}
 */
export function groupEdgesByCorp(edges, resolve) {
  const groups = new Map();
  const out = (Array.isArray(edges) ? edges : []).map((e) => {
    const r = e?.name ? resolve(e.name) : { corps: [] };
    const corps = r.corps.length ? r.corps : [];
    const list = corps.length ? corps : [{ id: UNKNOWN_CORP, name: '법인 모름', basis: [] }];
    for (const c of list) {
      if (!groups.has(c.id)) groups.set(c.id, { id: c.id, name: c.name, keys: [], months: new Set() });
      const g = groups.get(c.id);
      g.keys.push(e.key);
      for (const m of e.months || []) g.months.add(m);
    }
    return { ...e, corps };
  });
  const corps = [...groups.values()].map((g) => ({ id: g.id, name: g.name, keys: g.keys, months: [...g.months].sort().reverse() }))
    .sort((a, b) => (a.id === UNKNOWN_CORP) - (b.id === UNKNOWN_CORP) || a.name.localeCompare(b.name));
  return { edges: out, corps };
}

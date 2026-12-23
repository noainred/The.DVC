/**
 * central/idracRangeSites.js — iDRAC 스캔 대역의 물리 데이터센터(v3.126.0 — 결정 I3 '데이터센터는 중앙이 대역마다').
 *   목록은 랙 실장도 원장의 사이트, 저장은 장비 → 데이터센터 연결(datacenters.json deviceSiteAssign 'idracrange:<대역 id>'), 판정은 effectiveDeviceSiteOf 하나 — 스토리지 · SAN 과 같다.
 */
import { listSites } from '../rack/db.js';
import { deviceSiteKey, effectiveDeviceSiteOf, getDeviceSiteAssign, datacentersLoadError } from '../datacenter/store.js';

/** @returns {Promise<{ok:true, sites:object[], of:(id:string, corp:string)=>({id:string,name:string}|null), stale:(id:string, corp:string)=>boolean}|{ok:false}>} 못 읽으면 ok:false('미지정' 이 아니다) */
export async function loadRangeSites() {
  if (datacentersLoadError()) return { ok: false };
  let sites; try { sites = await listSites(); } catch { return { ok: false }; }
  const byId = new Map(sites.map((s) => [s.id, s])); const siteCorp = new Map(sites.map((s) => [s.id, s.corpId])); const assign = getDeviceSiteAssign();
  const of = (id, corp) => { const k = deviceSiteKey('idracrange', id); const s = k ? effectiveDeviceSiteOf(k, corp, assign, siteCorp) : ''; return s ? { id: s, name: byId.get(s).name } : null; };
  // stale = 저장된 연결이 있는데 쓸 수 없다(사이트를 지웠거나 법인이 달라졌다).
  return { ok: true, sites, of, stale: (id, corp) => { const k = deviceSiteKey('idracrange', id); return !!k && Object.hasOwn(assign, k) && !!assign[k] && !of(id, corp); } };
}
/** 엣지에 알려 줄 데이터센터 이름 — 못 읽으면 null(모름). */
export async function rangeSiteNames() { const s = await loadRangeSites(); return (id, corp) => (s.ok ? s.of(id, corp)?.name || '' : null); }

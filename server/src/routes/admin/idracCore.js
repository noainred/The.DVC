// iDRAC 등록/전력/하드웨어 분석(NIC·온도·펌웨어·GPU 인벤토리) — admin.js(구 2,410줄) 분할(v2.285.0). 본문은 원본 그대로, 등록 순서는 admin.js 호출 순서가 보존한다.
import { store } from '../../store.js';
import { listUnsupportedServers } from '../../central/unsupportedServers.js'; // v2.495: 스캔이 발견한 비-Dell 서버
import { logAudit } from '../../audit.js';
import { listPhysical } from '../../gpu/physicalRegistry.js';
import { listRegistry as listServers, addServer, testServer, loadRegistry as loadIdracRegistry, isHpeEntry } from '../../idrac/registry.js';
import { getPollerStatus, pollNow, pollNowManual, idracAuthStops } from '../../idrac/poller.js';
import { purgeStalePower, measuredPowerBreakdown } from '../../idrac/service.js';
import { loadPowerSettings, savePowerSettings, powerSettingsWriteRefusal } from '../../idrac/powerSettings.js';
import { getInventory as getIdracInventory } from '../../idrac/invCache.js';
import { idracGpuCounts, gpuModelOf, gpuCountable } from '../../idrac/gpuCount.js'; // v2.683: Overview GPU 카드와 같은 집계
import { idracServerVcOf, idracCorpIndex } from '../../idrac/corpAttribution.js'; // v2.630 R2630-01: 범위 귀속 한 벌 · v2.909 판정 함수도 이쪽
import { getSensorSeries } from '../../idrac/sensorStore.js';
import { serverPartsCell, summarizeServerParts, serverPartFaultInfo } from '../../idrac/serverParts.js'; // v2.728: 서버 목록 '부품 이상' 열(표시 전용) · v3.100 물리서버 관리
import { buildPhysicalBoard, boardKeyOf, inletBuckets, subsystemHealth, memGiBOf } from '../../idrac/physicalBoard.js'; // v3.100 물리서버 관리
import { allMeasuredPower } from '../../idrac/service.js';
import { listCollectors } from '../../collector/registry.js'; // 상세 칸 이벤트 — 엣지 기록의 agent 후보(수집 서버 이름)
import { sensorPollCycle } from '../../idrac/sensorStore.js';
import { createYielder } from '../../util/timeSlice.js'; // v2.728: 부품 요약 첫 계산의 시간 기준 양보
import { roomTempReport, UNASSIGNED_KEY } from '../../idrac/roomTemp.js';
import { roomTempHistory, roomTempSparks } from '../../idrac/roomTempSeries.js';
import { getMetricsDb } from '../../metrics/db.js';
import { hardwareDimMatch } from '../../idrac/hwMatch.js';
import { partBuckets, serversWithPart, isPartCat } from '../../idrac/partsInventory.js';
import { snapMemo } from '../../util/snapCache.js';
import { listDatacenters, getDatacenterAssign } from '../../datacenter/store.js';
import { scopedVcenterIds } from '../../auth/scope.js';
import { demoRegistryView } from '../../auth/demoGuest.js';   // 보안 잔여 11-27 L7: 관리자 API 의 데모 판본(데모 mock- 항목만)
import { isDemoEdgeId } from '../../mock/demo/edge.js';
import { adminOnly, hostVcByTag, hostNameByTag, hostNicsByTag, withMappedVc, remoteServersResolved, analysisServersWithRemote, invForServer, fullScopeOnlyWith } from './shared.js';
import { scanSiteIndex, withScanDatacenter } from '../../insights/analysisServers.js'; // v2.969: 상태 보드도 Agent 스캔 대역 법인
import { scopeSig } from '../../util/scopeSig.js';
import { textFields } from '../../util/coercionTrap.js';   // 163회차: 본문 값이 객체 · 배열이면 String()/Number()/.trim() 이 던져 500 이었다 — 400
// v2.611 AUTHZ2611: 전 법인 등록부·동작은 전체 범위 계정만(v2.607 fleetWideOnly 의 형제 등록부).
const fleetOnly = fullScopeOnlyWith('iDRAC 등록·연결 테스트·즉시 수집·전력 설정은 전 법인 공용이라 전체 범위(vCenter 제한 없는) 계정만 바꾸거나 실행할 수 있습니다.');

// ---- v2.629(감사 AUTHZ2629-03 · A6-02): 서버 분석·iDRAC 조회의 범위 절단 ---------------------------
// v2.387 부터 '서버 분석 계열은 범위를 걸지 않는다' 였는데, 그 사이 v2.607 이 범위 관리자를 '범위 계정' 으로 바꾸고
// v2.611·v2.620 이 같은 IP·계정을 담는 스캔 대역·결과·로그를 fleetOnly 로 막아 **이 계열만 전 법인 BMC 주소·계정명·
// 서비스태그를 주는** 형제 비대칭이 됐다. 이제 범위 계정에는 **귀속 vCenter 가 허용 집합인 서버만** 준다.
//   · 귀속 vCenter = 명시 vcenterId → 서비스태그로 찾은 ESXi 호스트의 vCenter(mappedVcenterId). 둘 다 없으면 귀속 없음 →
//     범위 계정에 **노출하지 않는다**('귀속 없는 데이터 미노출' 불변조건). 뺀 개수는 omittedOutOfScope 로 밝힌다.
//   · 전체 범위 계정은 예전과 **한 바이트도 다르지 않다**(scoped·omittedOutOfScope 필드도 싣지 않는다).
//   · v2.630(R2630-01): 위 3단 뒤에 **개요·법인별 사용량과 같은 귀속**(idrac/corpAttribution.js — 호스트명·서비스태그·
//     통합 서버 인벤토리 지정·DataCenter 의 vCenter 가 하나뿐이면 그 vCenter)을 이어 본다. 예전에는 이 판정을 3단으로
//     줄인 사본이라, 같은 범위 계정이 개요에서는 자기 법인 물리 서버 N대를 보는데 서버 분석·전산실 온도에서는 0대였다.
//     서비스태그는 등록부에 없으면 인벤토리 캐시 값을 쓴다(vcenter-host 조회와 같은 폴백).
// v2.909: 귀속 판정(idTag · idracServerVcOf · idracCorpIndex)은 도메인 모듈 idrac/corpAttribution.js 로 옮겼다 — ⌘K 통합 장비 검색
//   (search/inventoryIndex.js)이 같은 판정을 쓰려고(도메인 → routes 의존을 만들지 않게). 이 파일은 그대로 다시 내보낸다(호출부 · 테스트 무변경).
export { idracServerVcOf, idracCorpIndex, _resetIdracCorpIndex } from '../../idrac/corpAttribution.js';
/**
 * 보안 잔여 11-27 L7: 데모(mock-) iDRAC 서버인가 — 로컬 행은 id, 원격(엣지 보고) 행은 **보고한 엣지(collectorId)와 id 가 둘 다** 데모여야 한다
 * (사람이 등록한 엣지가 mock- id 를 보고해도 데모가 아니다 · 3단 지도 commmap/demoMask 와 같은 mock- 규약). 판정이 던지면 데모 아님(제외 — fail-closed).
 */
export function isDemoIdracServer(s) {
  try {
    if (!s || typeof s !== 'object') return false;
    if (!isDemoEdgeId(s.id)) return false;
    return s.remote ? isDemoEdgeId(s.collectorId) : true;
  } catch { return false; }
}
/**
 * 범위 계정이면 { allowed:Set, tagMap, index } · 전체 범위면 null.
 * 보안 잔여 11-27 L7: 관리자 API 의 데모 계정(demoRegistryView)이면 { demoOnly:true, scoped:Set|null, allowed:Set, … } — iDRAC 계열 라우트가
 *   이 하나로 데모 판본(데모 서버만 · 단건은 404 · 뺀 개수)을 받는다. 데모 계정은 요청 문맥이 role admin · 보통 전체 범위라 예전에는 null(관리자 판본)이었다.
 *   allowed 는 범위 계정이면 그 범위, 아니면 **스냅샷의 전 vCenter**(mock 생성기 값) — ESXi 매칭(scopeKind) · resolve-host · 법인 선택 목록이
 *   관리자와 같게 동작하게(빈 집합이면 데모 서버가 모두 베어메탈로 보인다 — 반증 S-6). 범위가 지정된 데모 계정은 범위 판정과 데모 판정을 함께 건다(반증 S-2).
 */
export function idracScopeOf(req) {
  const snap = store.get();
  const allowed = scopedVcenterIds(req?.user, snap);
  if (demoRegistryView(req)) {
    return { demoOnly: true, scoped: allowed || null, allowed: allowed || new Set((snap?.vcenters || []).map((v) => String(v.id))), tagMap: hostVcByTag(), index: idracCorpIndex(snap) };
  }
  return allowed ? { allowed, tagMap: hostVcByTag(), index: idracCorpIndex(snap) } : null;
}
export function idracInScope(sc, s) {
  if (!sc) return true;
  if (sc.demoOnly) {
    if (!isDemoIdracServer(s)) return false;
    if (!sc.scoped) return true;   // 전체 범위 데모 — 귀속 없는 데모 서버(앱 서버)도 보인다(관리자와 같은 목록)
  }
  const vc = idracServerVcOf(s, sc.tagMap, sc.index);
  return !!vc && sc.allowed.has(vc);
}
/**
 * 보안 잔여 11-27 L7: 이 요청이 '범위 계정' 판본인가(범위 표지 · 오류 원문 숨김 · 파트 장애 링크 잠금 · 전 법인 합계 거부의 기준).
 *   전체 범위 데모 계정은 범위 계정이 아니다(반증 M-3 — sc 가 있다는 사실만 보면 사람 장비가 없는 데모 설치본에서도 '전체 범위 계정만' 문구가 나왔다).
 */
export const idracScopedAccount = (sc) => !!sc && !(sc.demoOnly && !sc.scoped);
/** 보안 잔여 11-27 L7: iDRAC 조회 판본 서명(캐시 열쇠) — 데모 판본 · 범위 · 전체가 서로 다른 열쇠(단사 — 'demo|' 는 scopeSig 출력('*' · 's:…')과 겹치지 않는다).
 *   데모 계정은 role 이 admin 이라 역할 축으로는 관리자와 갈리지 않는다 — iDRAC 조회 캐시는 이 서명으로 만든다(④ 소스 스윕). */
export function idracViewSig(req) {
  const sc = idracScopeOf(req);
  if (sc?.demoOnly) return `demo|${scopeSig(sc.scoped)}`;
  return scopeSig(sc ? sc.allowed : null);
}
/** 서버 목록 절단. 전체 범위면 원본 그대로 + omitted 0. */
export function scopeIdracServers(req, servers) {
  const sc = idracScopeOf(req);
  if (!sc) return { servers, omitted: 0, sc: null };
  const kept = (servers || []).filter((s) => idracInScope(sc, s));
  return { servers: kept, omitted: (servers || []).length - kept.length, sc };
}
/** 법인 선택 목록 — 범위 계정에는 허용 vCenter 에 할당된 법인·남은 서버의 법인만(다른 법인 이름 미노출). */
function scopedDatacenters(r, assign) {
  const all = listDatacenters().map((d) => ({ id: d.id, name: d.name || d.id }));
  if (!r.sc) return all;
  const ids = new Set();
  if (r.sc.demoOnly && !r.sc.scoped) return all;   // 보안 잔여 11-27 L7: 전체 범위 데모 — 법인 이름은 operator 판본도 싣는다(관리자와 같은 목록)
  for (const vc of r.sc.allowed) { const d = assign[String(vc)]; if (d) ids.add(String(d)); }
  for (const x of r.servers) { const d = String(x.datacenterId || assign[String(x.vcenterId || x.mappedVcenterId || '')] || ''); if (d) ids.add(d); }
  return all.filter((d) => ids.has(String(d.id)));
}
/**
 * 응답에 덧붙일 범위 필드(범위 계정만).
 * 보안 잔여 11-27 L7: 데모 판본은 뺀 것이 있을 때만 { scoped, demoOnly, omittedOutOfScope } — 사람 장비가 없는 데모 설치본의 응답은 관리자와 같다(반증 M-3).
 *   뺀 것이 있으면 밝힌다(조용한 제외 금지 — 화면 scopeOmitNote 가 그린다).
 */
export const scopeFieldsOf = (sc, omitted) => {
  if (!sc) return {};
  if (sc.demoOnly && !sc.scoped) return omitted > 0 ? { scoped: true, demoOnly: true, omittedOutOfScope: omitted } : {};
  return { scoped: true, omittedOutOfScope: omitted, ...(sc.demoOnly ? { demoOnly: true } : {}) };
};
const scopeFields = (r) => scopeFieldsOf(r.sc, r.omitted);
/**
 * 전산실 온도 시계열 그룹(법인 id | vCenter id | 미지정 | ''=전체)이 범위 계정에 허용되는가.
 * 그룹 합계는 그 그룹의 **모든** 서버로 적재된 값이라, 그룹 안에 범위 밖(또는 귀속 없는) 서버가 하나라도 있으면
 * 그 합계는 범위 밖 시설 값을 섞는다 → 허용하지 않는다. '' (전 법인 합계)·미지정 그룹은 언제나 불허.
 */
export function roomTempGroupsAllowed(req, groups) {
  const sc = idracScopeOf(req);
  if (!sc) return { allowed: groups, denied: [], sc: null };
  const demoFull = sc.demoOnly && !sc.scoped;
  const members = new Map();
  for (const s of analysisServersWithRemote()) {
    const dcId = String(s.datacenterId || '').trim();
    const vcId = String(s.vcenterId || '').trim();
    const key = dcId || vcId || UNASSIGNED_KEY;
    const m = members.get(key) || { n: 0, out: 0 };
    m.n += 1; if (!idracInScope(sc, s)) m.out += 1;
    members.set(key, m);
  }
  // 보안 잔여 11-27 L7(반증 M-3): 전체 범위 데모 계정은 전 법인 합계('')도 — 모든 그룹에 사람이 등록한 서버가 하나도 없을 때만(합계에 사람 장비 값이 섞이지 않을 때).
  //   그때는 어느 그룹 값에도 사람 장비가 섞일 수 없으므로 관리자와 같은 판정(전부 허용)이다.
  if (demoFull && [...members.values()].every((m) => m.out === 0)) return { allowed: groups, denied: [], sc: null };
  const ok = (g) => { const m = g ? members.get(g) : null; return !!m && m.n > 0 && m.out === 0; };
  return { allowed: groups.filter(ok), denied: groups.filter((g) => !ok(g)), sc };
}

export function registerIdracCore(adminRouter) {

// ---- iDRAC power collection (Dell Redfish) --------------------------------

// List registered Dell servers (credentials redacted) + poller status.
// 중앙 로컬 레지스트리 + 위임 법인의 원격 서버(엣지 수집분)를 병합해 반환한다(id 중복은 중앙 우선).
// 원격 서버는 remote:true로 표시(프론트가 구분/상세 처리). 서버 자격증명은 애초에 실려오지 않는다.

/**
 * 법인 전산실 운영 온도(v2.381) — 모든 법인의 흡기·배기·CPU 온도 범위를 한 번에 반환.
 * iDRAC 폴러가 이미 수집한 sensorStore 값을 재집계하므로 추가 Redfish 호출이 없다.
 * scope: 범위 제한 계정은 허용 vCenter 에 귀속된 서버만 집계한다(범위 밖 시설 온도 유출 차단).
 */
/**
 * 법인 전산실 온도 추이(v2.384) — 흡기/배기/CPU 를 1일~1년 기간으로 조회.
 * ?kind=inlet|exhaust|cpu · ?group=<법인id|빈값=전체> · ?range=1d|7d|30d|90d|180d|365d
 * 데이터는 샘플러가 적재한 roomtemp_* 계열(법인 단위 집계)이며, 60분+ 버킷은 시간당 롤업을
 * 자동 사용해 365일도 원본 풀스캔 없이 조회한다.
 * ⚠ 적재는 v2.384 부터 시작되므로 그 이전 구간은 데이터가 없다(collectedSince 로 알린다).
 */
adminRouter.get('/room-temp/history', adminOnly, async (req, res) => {
  try {
    const group = String(req.query.group || '');
    // v2.629(AUTHZ2629-03): 범위 계정은 그룹 전원이 범위 안인 법인만(전 법인 합계 '' 는 불허).
    const g = roomTempGroupsAllowed(req, [group]);
    if (g.sc && !g.allowed.length) {
      // 보안 잔여 11-27 L7: 데모 계정에는 데모 문구(범위 계정 문구는 데모에게 사실이 아니다 — 반증 nit)
      const demoWhy = g.sc.demoOnly && !g.sc.scoped;
      return res.status(403).json({ ok: false, error: 'forbidden', reason: demoWhy
        ? (group ? '이 법인의 전산실 온도에는 사람이 등록한(데모가 아닌) 서버가 섞여 있어 데모 계정에는 보이지 않습니다.' : '전 법인 합계에는 사람이 등록한(데모가 아닌) 서버가 섞여 있어 데모 계정에는 보이지 않습니다.')
        : (group ? '이 법인의 전산실 온도에는 범위 밖(또는 귀속 없는) 서버가 섞여 있어 범위 제한 계정에는 보이지 않습니다.' : '전 법인 합계는 전체 범위(vCenter 제한 없는) 계정만 조회할 수 있습니다.') });
    }
    const db = await getMetricsDb();
    res.json(await roomTempHistory(db, {
      kind: String(req.query.kind || 'inlet'),
      group,
      range: String(req.query.range || '7d'),
    }));
  } catch (e) { res.status(500).json({ ok: false, reason: e.message }); }
});

/**
 * 월보드 타일의 24시간 스파크라인(v2.534) — 법인 여러 개를 한 요청으로.
 * ?kind=inlet|exhaust|cpu · ?hours=1~168 · ?groups=a,b,c(빈 문자열=전체 합계 키)
 * ⚠ 수집이 없던 시간은 **점을 만들지 않는다**(0 을 넣으면 '급냉' 으로 보인다).
 */
adminRouter.get('/room-temp/spark', adminOnly, async (req, res) => {
  try {
    const db = await getMetricsDb();
    const asked = String(req.query.groups || '').split(',').map((x) => x.trim()).filter((x, i, a) => a.indexOf(x) === i);
    // v2.629(AUTHZ2629-03): 범위 계정은 허용 그룹만 조회하고 뺀 개수를 밝힌다(조용한 제외 금지).
    const g = roomTempGroupsAllowed(req, asked);
    const out = await roomTempSparks(db, {
      kind: String(req.query.kind || 'inlet'),
      hours: Number(req.query.hours) || 24,
      groups: g.allowed,
    });
    res.json(g.sc ? { ...out, scoped: true, omittedOutOfScope: g.denied.length, ...(g.sc.demoOnly ? { demoOnly: true } : {}) } : out);
  } catch (e) { res.status(500).json({ ok: false, reason: e.message }); }
});

adminRouter.get('/room-temp', adminOnly, (req, res) => {
  try {
    // v2.383: 소스를 **서버 분석 › 법인별 온도(/admin/idrac/temps)와 동일**하게 맞춤.
    // analysisServersWithRemote = 중앙 로컬 + 위임 엣지 병합(datacenterId 해석 포함) —
    // 위임 환경에서 온도 데이터가 실제로 있는 곳이다(그 화면이 서버 864/965·센서 3,747개 표시).
    // ⚠ scope 주의(v2.387 주석 교정): analysisFilter(req) 는 **클라이언트가 보낸 query 필터**
    //   (?vcenterId/?datacenterId)일 뿐 사용자 데이터 범위(scopedVcenterIds)가 아니다.
    //   v2.629(AUTHZ2629-03): 사용자 범위는 아래 scopeIdracServers 가 계열 전체에 같은 기준으로 건다.
    // v2.629(AUTHZ2629-03): 위 주석의 '범위를 걸지 않는다' 는 이제 사실이 아니다 — 범위 계정은 귀속 서버만.
    const r = scopeIdracServers(req, analysisServersWithRemote(req));
    const rep = roomTempReport(r.servers);
    res.json(r.sc ? { ...rep, ...scopeFields(r) } : rep);
  } catch (e) { res.status(500).json({ ok: false, reason: e.message }); }
});

adminRouter.get('/idrac', adminOnly, async (req, res) => {
  const tagMap = hostVcByTag();
  const mapTag = (s) => (tagMap.get(String(s.serviceTag || s.inv?.system?.serviceTag || '').trim().toLowerCase()) || '');
  // v2.590: 인증 실패로 주기 수집이 멈춘 서버를 행마다 싣는다(조용한 정지 금지 — authGuard 규칙 1).
  const stops = idracAuthStops();
  // v2.621(감사 WEB-04): 벤더를 행마다 명시한다 — 서버 목록이 type 만 보고 HPE iLO 를 'iDRAC' 으로 보였다.
  //   중앙 등록부는 vendor 없음 = Dell(등록부 규약)이라 'dell' 로 채우고, 원격 행은 엣지가 보낸 값만 쓴다(없으면 '' = 미상 —
  //   구버전 엣지의 서버를 Dell 로 단정하지 않는다). OME 는 관리 콘솔 등록이라 벤더를 싣지 않는다.
  const vendorOf = (s) => (s.type === 'ome' ? {} : { vendor: isHpeEntry(s) ? 'hpe' : 'dell' });
  const local = listServers().map((s) => ({ ...s, ...vendorOf(s), mappedVcenterId: s.vcenterId || mapTag(s), model: s.model || getIdracInventory(s.id)?.system?.model || '', ...(stops.has(String(s.id)) ? { authStopped: stops.get(String(s.id)) } : {}) }));
  const seen = new Set(local.map((s) => String(s.id)));
  const remoteInv = new Map();
  const remote = remoteServersResolved()
    .filter((s) => !seen.has(String(s.id)))
    .map((s) => { remoteInv.set(String(s.id), s.inv || null); return { id: s.id, name: s.name, host: s.host, serviceTag: s.serviceTag || '', model: s.model || s.inv?.system?.model || '', vcenterId: s.vcenterId || '', mappedVcenterId: s.vcenterId || mapTag(s), datacenterId: s.datacenterId || '', ...(s.dcSource ? { dcSource: s.dcSource } : {}), type: s.type || 'idrac', vendor: s.vendor === 'hpe' || s.vendor === 'dell' ? s.vendor : '', remote: true, collectorId: s.collectorId, hasInventory: !!s.inv }; });
  // v2.629(AUTHZ2629-03): 범위 계정은 귀속 vCenter 가 허용 집합인 서버만(BMC 주소·계정명·서비스태그 전 법인분 유출 차단).
  // v2.969(사용자 요청 '서버 분석에서도 수집한 Agent 이름에 따라 분류'): 상태 보드 · 법인별 서버 정보가 쓰는 이 목록에도 **Agent 로 스캔한 대역 → 그 Agent 의
  //   법인** 단계(withScanDatacenter — v2.660)를 건다. 예전에는 온도 · 추이 · 검색 · 하드웨어 내보내기(analysisServersWithRemote)만 이 단계를 거쳐, 같은 서버가
  //   서버 분석의 탭마다 다른 법인(또는 미지정)으로 보였다. 이미 법인이 있거나 vCenter → 법인 할당이 있는 서버는 건드리지 않는다(그 함수 규칙).
  //   ⚠ 범위 절단(scopeIdracServers)은 vCenter 기준이라 이 값에 영향받지 않는다 — 표시(법인 묶음)만 바뀐다.
  //   ⚠ 등록부 값인 datacenterId 는 덮지 않고 **scanDatacenterId** 로 따로 싣는다 — datacenterId 는 '교체' 스캔의 지울 범위를 정하는 값이라
  //     화면이 행을 그대로 저장하는 경로가 생겨도 등록부가 바뀌지 않게. 웹 dcOfServer 가 datacenterId → vCenter 할당 → scanDatacenterId 순으로 읽는다
  //     (서버 analysisScope.serverInScope 와 같은 결과 — 스캔 단계는 vCenter 할당이 없을 때만 채운다).
  let withDc = (s) => s;
  try {
    const idx = scanSiteIndex(); const asg = getDatacenterAssign();
    withDc = (s) => {
      if (!s || s.type === 'ome' || String(s.datacenterId || '').trim()) return s;
      const r = withScanDatacenter(s, idx, asg);
      if (r === s) return s;
      return { ...s, ...(r.datacenterId ? { scanDatacenterId: r.datacenterId } : {}), ...(r.dcSource ? { dcSource: r.dcSource } : {}), ...(r.scanSite ? { scanSite: r.scanSite } : {}) };
    };
  } catch { /* 색인을 못 만들면 예전처럼 */ }
  const r = scopeIdracServers(req, local.map(withDc).concat(remote.map(withDc)));
  // v2.728: ?parts=1 이면 행마다 부품 상태 요약(장애·경고·확인 불가·빈 슬롯 개수 — 판정은 partfault 추출기 그대로, **표시 전용**).
  //   V4·관제 콘솔이 이 경로를 60초마다 폴링하므로 기본은 싣지 않는다(서버 분석 › 법인별 서버 정보 목록만 요청한다).
  //   요약은 인벤토리 수집 시각으로 기억해 목록을 열 때마다 전 서버를 다시 추출하지 않고(serverPartsCell — 실측 1,000대
  //   첫 계산 약 160ms · 기억 약 2ms), 첫 계산도 시간 기준으로 양보한다(util/timeSlice.js — 15ms 마다). 범위로 자른 뒤에만 계산한다.
  if (req.query.parts === '1') {
    const maybeYield = createYielder(15);
    for (const s of r.servers) {
      if (s.type === 'ome') continue;
      const inv = s.remote ? remoteInv.get(String(s.id)) : getIdracInventory(s.id);
      s.parts = serverPartsCell({ id: s.id, name: s.name, host: s.host, serviceTag: s.serviceTag || inv?.system?.serviceTag || '' }, inv || null, { remote: !!s.remote, scopeKey: s.remote ? String(s.collectorId || '') : '' });
      await maybeYield();
    }
  }
  // 보안 잔여 11-27 L7(반증 M-3): 전체 범위 데모 계정이 뺀 서버가 없으면(사람이 등록한 서버가 없는 데모 설치본) 폴러 상태도 관리자와 같다 —
  //   폴러가 도는 서버가 모두 데모 서버라 전 함대 성공 · 실패 수 · 오류 목록에 사람 장비가 없다. 뺀 것이 있으면 아래 범위 판본(lastRun null).
  if (!r.sc || (r.sc.demoOnly && !r.sc.scoped && r.omitted === 0)) return res.json({ servers: r.servers, poller: getPollerStatus() });
  // 폴러 상태는 모양을 유지하되(화면이 읽는 키) 전 법인 집계를 빼고 범위 안 값만 싣는다 — lastRun(전 법인 성공·실패 수·
  //   오류 목록)은 범위로 가를 수 없어 null(첫 수집 전과 같은 표시), 인증 정지 목록은 범위 안 서버만.
  const p = getPollerStatus() || {};
  const keptIds = new Set(r.servers.map((x) => String(x.id)));
  res.json({
    servers: r.servers,
    poller: { enabled: p.enabled, intervalMs: p.intervalMs, servers: r.servers.filter((x) => !x.remote).length, lastRun: null, authStops: (p.authStops || []).filter((x) => keptIds.has(String(x.id))), scoped: true, ...(r.sc.demoOnly ? { demoOnly: true } : {}) },
    ...scopeFields(r),
  });
});

// Register a server, then poll immediately so power shows up right away.
adminRouter.post('/idrac', adminOnly, fleetOnly, textFields('id', 'name', 'host', 'username'), async (req, res) => {
  const result = addServer(req.body || {});
  if (result.ok) pollNow().catch(() => {});
  res.status(result.ok ? 201 : (result.status || 400)).json(result);   // 결정(78 남긴 것 ①): 등록부 읽기 오류는 409
});

// NOTE: 파라미터 라우트 PUT/DELETE '/idrac/:id'는 '/idrac/scan-ranges'·'/idrac/power-settings'
// 같은 리터럴 라우트를 가리지 않도록 이 섹션의 '맨 끝'(모든 리터럴 라우트 뒤)에 정의한다.

// Test connectivity + read current power for a server (new or saved by id).
adminRouter.post('/idrac/test', adminOnly, fleetOnly, textFields('id', 'name', 'host', 'username', 'password'), async (req, res) => {
  res.json(await testServer(req.body || {}));
});

// Trigger an immediate poll of all servers.
// v2.590: 수동 실행은 인증 실패 정지 서버도 1회 시도한다.
// v2.591(감사 P1): 재진입 가드에 막히면(busy) 직전 결과를 '이번 수집' 인 척 돌려주지 않고, 긴급중단(stopped)도
//   '성공 0 · 실패 0' 이 아니라 그 사실을 싣는다 — 화면(IdracAdmin)이 셋을 나눠 말한다. 재진입 가드는 유지.
adminRouter.post('/idrac/poll', adminOnly, fleetOnly, async (_req, res) => {
  const r = await pollNowManual();
  res.json({ ok: r.ran, ran: r.ran, busy: r.busy, stopped: r.stopped, lastRun: r.lastRun });
});

// 전력 집계 표시 설정 — excludeUnmapped: vCenter 미매핑 측정 전력을 총합/보고/목록에서 제외.
adminRouter.get('/idrac/power-settings', adminOnly, (_req, res) => res.json({ ok: true, settings: loadPowerSettings() }));
adminRouter.put('/idrac/power-settings', adminOnly, fleetOnly, async (req, res) => {
  { const no = powerSettingsWriteRefusal(); if (no) return res.status(409).json(no); }   // 96회차 ⓑ: 설정 파일 읽기 오류 — 기본값 위에 쓰지 않는다
  const settings = savePowerSettings(req.body || {});
  await store.refresh().catch(() => {}); // Overview 총합/보고 즉시 반영
  logAudit({ user: req.user?.username, action: '전력 집계 설정 변경', target: `미매핑 제외=${settings.excludeUnmapped}` });
  res.json({ ok: true, settings });
});

// 오류/고아 전력 데이터 정리 — '전력 보고' 수가 등록 수보다 비정상적으로 많을 때 정리한다.
// body.mode='stale'(기본): 등록 해제된 OME/수집서버 잔여 + 고아 DB 행만 삭제(활성 소스 보존).
// body.mode='all'(강제): 등록 여부 무관하게 OME 캐시·원격 호스트 전체를 비우고 등록 iDRAC 외 DB 행 삭제.
//   (등록된 OME/수집기가 있으면 다음 폴링에 다시 채워질 수 있음 = 출처가 실데이터.) 정리 후 분해 결과 반환.
adminRouter.post('/idrac/power-purge', adminOnly, fleetOnly, async (req, res) => {
  try {
    const mode = (req.body || {}).mode === 'all' ? 'all' : 'stale';
    const before = await measuredPowerBreakdown().catch(() => null);
    const r = await purgeStalePower({ mode });
    const after = await measuredPowerBreakdown().catch(() => null);
    logAudit({ user: req.user?.username, action: `전력 데이터 정리(${mode === 'all' ? '강제 전체' : '고아 삭제'})`, target: `DB ${r.dbRemoved} · OME ${r.omeCleared} · 원격 ${r.remoteCleared} · ${before?.total ?? '?'}→${after?.total ?? '?'}대` });
    res.json({ ok: true, ...r, beforeTotal: before?.total ?? null, afterTotal: after?.total ?? null, breakdown: after });
  } catch (e) { res.status(500).json({ ok: false, reason: e.message }); }
});

// 하드웨어 집계 — 모든 데이터센터(법인)의 iDRAC 수집 인벤토리를 모델/CPU/메모리/GPU 종류별로
// 집계한다. ?datacenterId= 로 특정 법인만. 서버의 법인은 datacenterId(스캔 등록) 또는
// vCenter→DataCenter 할당으로 해석. 응답: { totalServers, collected, missing, byModel/byCpu/byMemory/byGpu }.
adminRouter.get('/idrac/hardware-summary', adminOnly, (req, res) => {
  const dcFilter = String(req.query.datacenterId || '').trim();
  const assign = getDatacenterAssign();
  const dcOf = (s) => String(s.datacenterId || assign[String(s.vcenterId || '')] || '');
  // 중앙 로컬 + 위임 법인 원격 서버 병합(id 중복은 중앙 우선).
  const localAll = loadIdracRegistry().filter((s) => s.type !== 'ome');
  const seen = new Set(localAll.map((s) => String(s.id)));
  const scoped = scopeIdracServers(req, localAll.concat(remoteServersResolved().filter((s) => !seen.has(String(s.id))))); // v2.629 AUTHZ2629-03
  const merged = scoped.servers;
  const servers = merged.filter((s) => (!dcFilter || dcOf(s) === (dcFilter === '__unmapped__' ? '' : dcFilter)) && (dcFilter !== '__unmapped__' || !dcOf(s)));
  const byModel = new Map(), byCpu = new Map(), byMem = new Map(), byGpu = new Map();
  let collected = 0, missing = 0, totalGpuCards = 0, gpuUnread = 0;
  const bump = (map, key, by = 1) => { const k = String(key || '').trim(); if (!k) return; map.set(k, (map.get(k) || 0) + by); };
  for (const s of servers) {
    const inv = invForServer(s);
    if (!inv || !inv.collectedAt) { missing++; continue; }
    collected++;
    bump(byModel, inv.system?.model || '미상');
    const cpu = inv.cpu || {};
    const cpuLabel = (cpu.model || '미상') + (cpu.count ? ` ×${cpu.count}` : '');
    bump(byCpu, cpuLabel);
    const gib = inv.memory?.totalGiB;
    if (gib != null && Number.isFinite(Number(gib))) bump(byMem, `${Math.round(Number(gib))} GiB`);
    // 47회차 #7: Processors 컬렉션을 못 읽은 서버는 GPU 0장이 아니다(GPU 찾기 · 카드와 같은 판정 — 합계는 최소값)
    if (inv.collections && inv.collections.gpus === 'failed') { gpuUnread++; continue; }
    for (const g of (inv.gpus || [])) { const m = (g.model || g.name || '').trim(); if (m) { bump(byGpu, m); totalGpuCards++; } }
  }
  const toArr = (map, numericKey = false) => [...map.entries()].map(([key, count]) => ({ key, count }))
    .sort((a, b) => (numericKey ? (parseInt(b.key) - parseInt(a.key)) : 0) || b.count - a.count || NUM_COLLATOR.compare(String(a.key), String(b.key)));
  res.json({
    ok: true, datacenterId: dcFilter, totalServers: servers.length, collected, missing, totalGpuCards, gpuUnread,
    byModel: toArr(byModel), byCpu: toArr(byCpu), byMemory: toArr(byMem, true), byGpu: toArr(byGpu),
    ...scopeFields(scoped),
  });
});

// 서버 NIC(물리 네트워크 어댑터) 속도별 구분 — iDRAC Redfish 인벤토리(inv.nics[].ports[].speedMbps,
// 미링크여도 지원속도 fallback)로 10G/25G/100G 등 최고 속도별 서버를 분류한다. DataCenter(법인)·
// 가상화(ESXi 호스트)/베어메탈로 필터. 추가 수집 없이 이미 수집된 인벤토리만 집계.
adminRouter.get('/idrac/nic-speed', adminOnly, (req, res) => {
  const dcFilter = String(req.query.datacenterId || '').trim();
  const typeFilter = String(req.query.type || '').trim(); // '' | 'virtual' | 'baremetal'
  const assign = getDatacenterAssign();
  const tagMap = hostVcByTag();
  const dcNameById = new Map(listDatacenters().map((d) => [String(d.id), d.name || d.id]));
  const dcOf = (s) => String(s.datacenterId || assign[String(s.vcenterId || s.mappedVcenterId || '')] || '');
  const speedLabel = (mbps) => {
    if (!mbps) return '';
    if (mbps % 1000 === 0) return `${mbps / 1000}G`;
    if (mbps >= 1000) return `${(mbps / 1000).toFixed(1)}G`;
    return `${mbps}M`;
  };
  const localAll = loadIdracRegistry().filter((s) => s.type !== 'ome').map((s) => withMappedVc(s, tagMap));
  const seen = new Set(localAll.map((s) => String(s.id)));
  const scoped = scopeIdracServers(req, localAll.concat(remoteServersResolved().map((s) => withMappedVc(s, tagMap)).filter((s) => !seen.has(String(s.id))))); // v2.629 AUTHZ2629-03
  const merged = scoped.servers;
  const vcNicMap = hostNicsByTag(); // vCenter 수집 물리 NIC(별도 컬럼) — iDRAC과 독립 소스

  const rows = []; let collected = 0; let missing = 0; let vcCollected = 0;
  for (const s of merged) {
    // 가상화(ESXi 호스트)=서비스태그가 vCenter 호스트와 일치(mappedVcenterId) 또는 명시 vcenterId. 아니면 베어메탈.
    const type = (s.mappedVcenterId || s.vcenterId) ? 'virtual' : 'baremetal';
    const dcId = dcOf(s);
    if (dcFilter) { if (dcFilter === '__unmapped__') { if (dcId) continue; } else if (dcId !== dcFilter) continue; }
    if (typeFilter && type !== typeFilter) continue;
    const inv = invForServer(s);
    if (!inv || !inv.collectedAt) { missing++; continue; }
    collected++;
    const speeds = new Set(); const models = new Set(); let ports = 0;
    for (const n of (inv.nics || [])) {
      if (n.model) models.add(String(n.model).trim());
      for (const p of (n.ports || [])) { const mb = Number(p.speedMbps); if (Number.isFinite(mb) && mb > 0) { speeds.add(mb); ports++; } }
    }
    const maxMbps = speeds.size ? Math.max(...speeds) : 0;
    // vCenter 관점 NIC 속도(별도 컬럼) — 서비스태그로 ESXi 호스트 pnic과 매칭.
    const tag = String(inv.system?.serviceTag || s.serviceTag || '').trim().toLowerCase();
    const vcNics = (tag && vcNicMap.get(tag)) || [];
    const vcSpeeds = new Set(); let vcPorts = 0;
    for (const n of vcNics) { vcPorts++; const mb = Number(n.maxSpeedMb || n.speedMb); if (Number.isFinite(mb) && mb > 0) vcSpeeds.add(mb); }
    const vcMaxMbps = vcSpeeds.size ? Math.max(...vcSpeeds) : 0;
    if (vcNics.length) vcCollected++;
    rows.push({
      id: s.id, name: s.name || inv.system?.hostName || s.id,
      serviceTag: inv.system?.serviceTag || s.serviceTag || '',
      model: inv.system?.model || '',
      datacenterId: dcId, datacenter: dcNameById.get(dcId) || dcId || '(미매핑)',
      type, // 'virtual' | 'baremetal'
      nicPorts: ports, nicModels: [...models],
      speeds: [...speeds].sort((a, b) => b - a).map(speedLabel),
      maxSpeedMbps: maxMbps, maxSpeed: speedLabel(maxMbps) || '정보없음',
      vcPorts, vcSpeeds: [...vcSpeeds].sort((a, b) => b - a).map(speedLabel),
      vcMaxSpeedMbps: vcMaxMbps, vcMaxSpeed: speedLabel(vcMaxMbps) || '',
    });
  }
  // 서버는 '최고 속도'로 1회 분류(가장 빠른 NIC 기준).
  const bySpeed = new Map();
  for (const r of rows) { const e = bySpeed.get(r.maxSpeed) || { count: 0, mbps: r.maxSpeedMbps }; e.count++; bySpeed.set(r.maxSpeed, e); }
  const speedBuckets = [...bySpeed.entries()].map(([speed, e]) => ({ speed, count: e.count, mbps: e.mbps }))
    .sort((a, b) => b.mbps - a.mbps || b.count - a.count);
  const virtualN = rows.filter((r) => r.type === 'virtual').length;
  res.json({
    ok: true, datacenterId: dcFilter, type: typeFilter,
    // v2.590 W8: '대상' 은 필터를 통과한 전체(수집됨 + 미수집)다 — 예전엔 수집된 행 수라 '대상 0 · 미수집 204' 처럼 스스로
    //   모순됐고, 하드웨어 집계(:167 servers.length)와 뜻이 달랐다. 필터 버튼이 쓰는 행 수는 rowCount 로 따로 준다.
    totalServers: collected + missing, rowCount: rows.length, collected, missing, vcCollected, virtual: virtualN, baremetal: rows.length - virtualN,
    bySpeed: speedBuckets, servers: rows,
    datacenters: scopedDatacenters(scoped, assign),
    ...scopeFields(scoped),
  });
});

// 서버 NIC 종류·모델 확인 — iDRAC 인벤토리(inv.nics[].model)로 설치된 NIC 어댑터 모델별 분류.
// DataCenter(법인)·가상화(ESXi)/베어메탈 필터. 모델별 서버/포트 수 + 서버별 어댑터 상세.
adminRouter.get('/idrac/nic-models', adminOnly, (req, res) => {
  const dcFilter = String(req.query.datacenterId || '').trim();
  const typeFilter = String(req.query.type || '').trim();
  const assign = getDatacenterAssign();
  const tagMap = hostVcByTag();
  const dcNameById = new Map(listDatacenters().map((d) => [String(d.id), d.name || d.id]));
  const dcOf = (s) => String(s.datacenterId || assign[String(s.vcenterId || s.mappedVcenterId || '')] || '');
  const speedLabel = (mbps) => { if (!mbps) return ''; if (mbps % 1000 === 0) return `${mbps / 1000}G`; if (mbps >= 1000) return `${(mbps / 1000).toFixed(1)}G`; return `${mbps}M`; };
  const localAll = loadIdracRegistry().filter((s) => s.type !== 'ome').map((s) => withMappedVc(s, tagMap));
  const seen = new Set(localAll.map((s) => String(s.id)));
  const scoped = scopeIdracServers(req, localAll.concat(remoteServersResolved().map((s) => withMappedVc(s, tagMap)).filter((s) => !seen.has(String(s.id))))); // v2.629 AUTHZ2629-03
  const merged = scoped.servers;

  const vcNicMap = hostNicsByTag(); // vCenter 수집 물리 NIC(별도 컬럼) — iDRAC과 독립 소스
  const byModel = new Map(); // model -> { servers:Set, ports }
  const vcByModel = new Map(); // vCenter 기준 model -> { servers:Set, ports }
  const rows = []; let collected = 0; let missing = 0; let vcCollected = 0;
  for (const s of merged) {
    const type = (s.mappedVcenterId || s.vcenterId) ? 'virtual' : 'baremetal';
    const dcId = dcOf(s);
    if (dcFilter) { if (dcFilter === '__unmapped__') { if (dcId) continue; } else if (dcId !== dcFilter) continue; }
    if (typeFilter && type !== typeFilter) continue;
    const inv = invForServer(s);
    if (!inv || !inv.collectedAt) { missing++; continue; }
    collected++;
    const adapters = [];
    for (const n of (inv.nics || [])) {
      const model = String(n.model || n.name || '').trim() || '(모델 미상)';
      if (String(n.model || '').trim() === '(EthernetInterfaces)') continue; // 폴백 합성 어댑터는 모델 집계서 제외
      const speeds = new Set(); let ports = 0;
      for (const p of (n.ports || [])) { const mb = Number(p.speedMbps); if (Number.isFinite(mb) && mb > 0) { speeds.add(mb); } ports++; }
      const maxMbps = speeds.size ? Math.max(...speeds) : 0;
      adapters.push({ model, name: n.name || '', ports, speeds: [...speeds].sort((a, b) => b - a).map(speedLabel), maxSpeed: speedLabel(maxMbps) || '—' });
      const e = byModel.get(model) || { servers: new Set(), ports: 0 };
      e.servers.add(s.id); e.ports += ports; byModel.set(model, e);
    }
    // vCenter 관점 NIC(별도 컬럼) — pnic(장치/드라이버/속도) + pciDevice(모델명) 매칭 결과를
    // 모델별로 묶어 iDRAC 어댑터와 나란히 보여준다(교차 검증·iDRAC 인벤토리 공백 보완).
    const tag = String(inv.system?.serviceTag || s.serviceTag || '').trim().toLowerCase();
    const vcNics = (tag && vcNicMap.get(tag)) || [];
    const vcGroup = new Map();
    for (const n of vcNics) {
      const model = String(n.model || '').trim() || (n.driver ? `(드라이버 ${n.driver})` : '(모델 미상)');
      const e = vcGroup.get(model) || { ports: 0, speeds: new Set() };
      e.ports++; const mb = Number(n.maxSpeedMb || n.speedMb); if (Number.isFinite(mb) && mb > 0) e.speeds.add(mb);
      vcGroup.set(model, e);
    }
    const vcAdapters = [...vcGroup.entries()].map(([model, e]) => {
      const arr = [...e.speeds].sort((a, b) => b - a);
      const g = vcByModel.get(model) || { servers: new Set(), ports: 0 };
      g.servers.add(s.id); g.ports += e.ports; vcByModel.set(model, g);
      return { model, ports: e.ports, speeds: arr.map(speedLabel), maxSpeed: speedLabel(arr[0] || 0) || '—' };
    });
    if (vcAdapters.length) vcCollected++;
    rows.push({
      id: s.id, name: s.name || inv.system?.hostName || s.id,
      serviceTag: inv.system?.serviceTag || s.serviceTag || '',
      model: inv.system?.model || '',
      datacenterId: dcId, datacenter: dcNameById.get(dcId) || dcId || '(미매핑)',
      type, adapters, nicModels: [...new Set(adapters.map((a) => a.model))],
      vcAdapters, vcModels: vcAdapters.map((a) => a.model),
    });
  }
  const toBuckets = (map) => [...map.entries()].map(([model, e]) => ({ model, servers: e.servers.size, ports: e.ports }))
    .sort((a, b) => b.servers - a.servers || String(a.model).localeCompare(b.model));
  const virtualN = rows.filter((r) => r.type === 'virtual').length;
  res.json({
    ok: true, datacenterId: dcFilter, type: typeFilter,
    // v2.590 W8: '대상' 은 필터를 통과한 전체(수집됨 + 미수집)다 — 예전엔 수집된 행 수라 '대상 0 · 미수집 204' 처럼 스스로
    //   모순됐고, 하드웨어 집계(:167 servers.length)와 뜻이 달랐다. 필터 버튼이 쓰는 행 수는 rowCount 로 따로 준다.
    totalServers: collected + missing, rowCount: rows.length, collected, missing, vcCollected, virtual: virtualN, baremetal: rows.length - virtualN,
    byModel: toBuckets(byModel), vcByModel: toBuckets(vcByModel), servers: rows,
    datacenters: scopedDatacenters(scoped, assign),
    ...scopeFields(scoped),
  });
});

// 하드웨어 집계 드릴다운 — 특정 dim(model|cpu|memory|gpu) + key에 해당하는 서버 목록.
// 하드웨어 집계 화면에서 항목(예: PowerEdge R750)을 클릭하면 그 서버만 보여주는 데 쓴다.
adminRouter.get('/idrac/hardware-servers', adminOnly, (req, res) => {
  const dcFilter = String(req.query.datacenterId || '').trim();
  const dim = String(req.query.dim || '').trim();
  const key = String(req.query.key || '').trim();
  if (!['model', 'cpu', 'memory', 'gpu'].includes(dim) || !key) return res.status(400).json({ ok: false, reason: 'dim(model|cpu|memory|gpu)·key가 필요합니다.' });
  const assign = getDatacenterAssign();
  const dcOf = (s) => String(s.datacenterId || assign[String(s.vcenterId || '')] || '');
  const localAll = loadIdracRegistry().filter((s) => s.type !== 'ome');
  const seen = new Set(localAll.map((s) => String(s.id)));
  const scoped = scopeIdracServers(req, localAll.concat(remoteServersResolved().filter((s) => !seen.has(String(s.id))))); // v2.629 AUTHZ2629-03
  const merged = scoped.servers;
  const inDc = merged.filter((s) => (!dcFilter || dcOf(s) === (dcFilter === '__unmapped__' ? '' : dcFilter)) && (dcFilter !== '__unmapped__' || !dcOf(s)));
  const out = [];
  for (const s of inDc) {
    const inv = invForServer(s);
    if (!inv || !inv.collectedAt) continue;
    const { match, gpuCount } = hardwareDimMatch(inv, dim, key);
    if (!match) continue;
    out.push({
      id: s.id, name: s.name, host: String(s.host || '').replace(/^https?:\/\//, ''),
      serviceTag: s.serviceTag || inv.system?.serviceTag || '',
      model: inv.system?.model || '', vcenterId: s.vcenterId || '', datacenterId: dcOf(s), remote: !!s.remote,
      ...(dim === 'gpu' ? { gpuCount } : {}),
    });
  }
  out.sort((a, b) => NUM_COLLATOR.compare(String(a.name), String(b.name)));   // v2.744(감사 DB-02): 공유 collator
  res.json({ ok: true, dim, key, datacenterId: dcFilter, count: out.length, servers: out, ...scopeFields(scoped) });
});

/**
 * 서버 분석 › 미지원 서버(v2.495) — iDRAC 스캔이 발견한 **비-Dell Redfish 장비**(HPE iLO 등).
 * 출처: 중앙 직접 스캔 + 위임(엣지) 스캔 결과가 함께 보관된 영속 스토어(central/unsupportedServers.js).
 * 스캔 발견물은 vCenter 귀속이 없는 데이터라 범위 계정에 노출하지 않는다(adminOnly — server/CLAUDE.md).
 * ?datacenterId= 로 법인 필터(서버 분석의 1차 박스와 같은 키).
 */
adminRouter.get('/idrac/unsupported', adminOnly, (req, res) => {
  const datacenterId = String(req.query.datacenterId || '').trim();
  const r = listUnsupportedServers({ datacenterId });
  // v2.629(AUTHZ2629-03): 스캔 발견물은 vCenter 귀속이 없다 — 범위 계정에는 싣지 않고 개수만 밝힌다(귀속 없음 미노출).
  const sc = idracScopeOf(req);
  // 보안 잔여 11-27 L7: 데모 계정(전체 범위)에는 데모 시드 그룹(trigger 'demo' · 중앙 또는 데모 엣지)의 행만 — 사람이 돌린 스캔의 IP · 서비스 이름은 빼고 개수를 밝힌다.
  //   행은 그 그룹의 (agent · 법인 · 서비스) 열쇠로 고른다(저장소가 이 셋으로 그룹을 하나만 둔다 — central/unsupportedServers.js keyOf).
  if (sc && sc.demoOnly && !sc.scoped) {
    const gk = (x) => `${x.agent ?? ''}\u0000${x.datacenterId ?? ''}\u0000${x.service ?? ''}`;
    const isDemoGroup = (g) => { try { return g?.trigger === 'demo' && (!String(g.agent || '') || isDemoEdgeId(g.agent)); } catch { return false; } };
    const groups = (r.groups || []).filter(isDemoGroup);
    const keys = new Set(groups.map(gk));
    const rows = (r.rows || []).filter((x) => keys.has(gk(x)));
    const omitted = (r.total || 0) - rows.length;
    return res.json({ ok: true, rows, groups, total: rows.length, truncatedGroups: groups.filter((g) => g.truncated).length, ...scopeFieldsOf(sc, omitted), generatedAt: Date.now() });
  }
  if (sc) return res.json({ ok: true, rows: [], groups: [], total: 0, truncatedGroups: 0, scoped: true, omittedOutOfScope: r.total, ...(sc.demoOnly ? { demoOnly: true } : {}), generatedAt: Date.now() });
  res.json({ ok: true, ...r, generatedAt: Date.now() });
});

// 서버 분석 — 전체 iDRAC 서버의 최신 온도센서(CPU/GPU/Inlet/Exhaust 등) 평탄화(정렬용).
adminRouter.get('/idrac/temps', adminOnly, (req, res) => {
  // 원격(위임 법인 엣지 등록) 서버 포함 — 엣지가 export에 실어 보낸 최신 센서(s.sensors)를 쓴다.
  // 이전엔 중앙 로컬 등록 서버만 집계해, 전부 위임인 환경에서 '법인별 온도'가 0/0으로 비었다.
  const scoped = scopeIdracServers(req, analysisServersWithRemote(req)); // v2.629 AUTHZ2629-03
  const servers = scoped.servers;
  const rows = [];
  const serverList = [];
  let missing = 0;
  for (const s of servers) {
    const latest = s.remote ? s.sensors : getSensorSeries(s.id).latest;
    const temps = latest?.temps || {};
    if (!Object.keys(temps).length) { missing++; continue; }
    const list = Object.entries(temps).map(([name, celsius]) => ({ name, celsius }));
    const serviceTag = s.serviceTag || getIdracInventory(s.id)?.system?.serviceTag || '';
    serverList.push({ id: s.id, name: s.name, serviceTag, vcenterId: s.vcenterId || '', at: latest.t, maxC: Math.max(...list.map((x) => x.celsius)), temps: list });
    for (const { name, celsius } of list) {
      rows.push({ server: s.name, serverId: s.id, serviceTag, vcenterId: s.vcenterId || '', sensor: name, celsius, at: latest.t });
    }
  }
  rows.sort((a, b) => b.celsius - a.celsius);
  res.json({ rows, servers: serverList, sampledServers: serverList.length, totalServers: servers.length, missing, maxCelsius: rows.length ? rows[0].celsius : null, intervalMs: getPollerStatus().intervalMs, ...scopeFields(scoped) }); // v2.601(WEB2601-05): 수집 주기는 서버 값 — 화면이 '1분마다' 를 박아 두지 않게
});

// ---- v3.100 물리서버 관리(#/tools/physical-servers) — 시안 docs/design/physical-server ----------------------------
// 행·법인 요약은 idrac/physicalBoard.js(순수 — 판정은 기존 코어 재사용). 범위 계정은 /idrac·/idrac/temps 와 같은 절단
// (scopeIdracServers — 귀속 vCenter 가 허용 집합인 서버만, 귀속 없음은 미노출, 뺀 개수는 omittedOutOfScope). 범위는 요청 필터
// 보다 먼저다 — 이 라우트는 요청 필터를 받지 않는다(analysisServersWithRemote() 를 req 없이 부른다). 무거운 계산이라 화면은
// 마운트 1회 + 새로 고침 버튼으로만 부른다(15초 폴링 금지). 부품 요약은 수집 시각 기억(serverPartsCell) + 시간 기준 양보.
function boardDeps(servers) {
  const dcName = new Map();
  try { for (const d of listDatacenters()) dcName.set(String(d.id), d.name || d.id); } catch { /* 목록 없음 — id 로 표시 */ }
  let assign = {};
  try { assign = getDatacenterAssign() || {}; } catch { assign = {}; }
  return { dcName, assign, servers };
}
const invOfBoard = (s) => (s.remote ? (s.inv || null) : getIdracInventory(s.id));
const latestOfBoard = (s) => (s.remote ? (s.sensors || null) : getSensorSeries(s.id).latest);
async function powerIndex() {
  const byTag = new Map(); const byId = new Map();
  let list = [];
  try { list = await allMeasuredPower({}); } catch { list = []; }
  for (const p of list) {
    const w = Number.isFinite(p?.watts) && p.watts > 0 ? p.watts : null;
    if (w == null) continue;
    const t = String(p.serviceTag || '').trim().toUpperCase();
    if (t && !byTag.has(t)) byTag.set(t, w);
    if (p.serverId != null) byId.set(String(p.serverId), w);
  }
  return (s, tag) => {
    const t = String(tag || '').trim().toUpperCase();
    if (t && byTag.has(t)) return byTag.get(t);
    const id = s.remote ? `remote:${s.collectorId}:${s.id}` : String(s.id);
    return byId.has(id) ? byId.get(id) : null;
  };
}
const vendorOfBoard = (s) => (s.remote ? (s.vendor === 'hpe' || s.vendor === 'dell' ? s.vendor : '') : (isHpeEntry(s) ? 'hpe' : 'dell'));

adminRouter.get('/idrac/physical-board', adminOnly, async (req, res) => {
  try {
    const scoped = scopeIdracServers(req, analysisServersWithRemote());
    const deps = boardDeps(scoped.servers);
    const wattsOf = await powerIndex();
    const maybeYield = createYielder(15);
    const now = Date.now();
    const cells = new Map();
    for (const s of scoped.servers) {
      if (s.type === 'ome') continue;
      const inv = invOfBoard(s);
      cells.set(boardKeyOf(s), serverPartsCell({ id: s.id, name: s.name, host: s.host, serviceTag: s.serviceTag || inv?.system?.serviceTag || '' }, inv, { now, remote: !!s.remote, scopeKey: s.remote ? String(s.collectorId || '') : '', withKinds: true }));
      await maybeYield();
    }
    const board = buildPhysicalBoard(scoped.servers.map((s) => ({ ...s, vendor: vendorOfBoard(s) })), {
      now, dcName: deps.dcName, assign: deps.assign, localCycle: sensorPollCycle(now),
      invOf: invOfBoard, latestOf: latestOfBoard, wattsOf, partsOf: (s) => cells.get(boardKeyOf(s)) || null,
    });
    res.json({ ok: true, ...board, intervalMs: getPollerStatus().intervalMs, ...scopeFields(scoped) });
  } catch (e) { res.status(500).json({ ok: false, reason: String(e?.message || e).slice(0, 200) }); }
});

// 상세 칸 — 한 서버(key = l:<id> | r:<수집서버>:<id>). 범위 밖·없는 서버는 404(존재 은닉).
adminRouter.get('/idrac/physical-board/detail', adminOnly, async (req, res) => {
  try {
    const key = String(req.query.key || '').slice(0, 300);
    const scoped = scopeIdracServers(req, analysisServersWithRemote());
    const s = scoped.servers.find((x) => x.type !== 'ome' && boardKeyOf(x) === key);
    if (!s) return res.status(404).json({ ok: false, error: 'not-found' });
    const now = Date.now();
    const inv = invOfBoard(s);
    const tag = s.serviceTag || inv?.system?.serviceTag || '';
    const wattsOf = await powerIndex();
    const deps = boardDeps([s]);
    const cell = serverPartsCell({ id: s.id, name: s.name, host: s.host, serviceTag: tag }, inv, { now, remote: !!s.remote, scopeKey: s.remote ? String(s.collectorId || '') : '', withKinds: true });
    const board = buildPhysicalBoard([{ ...s, vendor: vendorOfBoard(s) }], {
      now, dcName: deps.dcName, assign: deps.assign, localCycle: sensorPollCycle(now),
      invOf: invOfBoard, latestOf: latestOfBoard, wattsOf, partsOf: () => cell,
    });
    const parts = summarizeServerParts({ id: s.id, name: s.name, host: s.host, serviceTag: tag }, inv, { now, remote: !!s.remote, withFaults: true });
    // 반증 L-2: 엣지 기록의 agent 는 수집 서버 id 또는 이름이다 — 상세 인벤토리(idracScan inventoryResponse)와 같은 두 후보.
    const agents = s.remote ? [String(s.collectorId || ''), listCollectors().find((c) => String(c.id) === String(s.collectorId))?.name || ''] : [''];
    // 반증 L-3: 전체 범위 데모 계정은 범위 계정이 아니다(idracScopedAccount — 다른 iDRAC 라우트와 같은 판정).
    const events = await serverPartFaultInfo({ id: s.id, serviceTag: tag }, { remote: !!s.remote, agents, scoped: idracScopedAccount(scoped.sc) });
    // 흡기 24시간 막대는 중앙 로컬 시계열만 있다 — 엣지 서버는 최신 표본뿐이라 지어내지 않는다(seriesAvailable:false).
    const series = s.remote ? null : inletBuckets(getSensorSeries(s.id).samples, { now });
    res.json({
      ok: true, row: board.rows[0] || null,
      subsystems: subsystemHealth(inv),
      faults: parts.faults || [], faultsOmitted: parts.faultsOmitted || 0,
      events,
      inlet24h: series, seriesAvailable: !s.remote,
      bios: String(inv?.system?.biosVersion || inv?.bios?.version || '') || null,
      cpuModel: String(inv?.cpu?.model || '') || null,
      memGiB: memGiBOf(inv), // 반증 L-1: 엣지 축약값의 '' · true 를 0 · 1 로 바꾸지 않는다
      ...scopeFields(scoped),
    });
  } catch (e) { res.status(500).json({ ok: false, reason: String(e?.message || e).slice(0, 200) }); }
});

// 서버 분석 — 서버 모델(R760/R770 등)별로 펌웨어/드라이버 버전 분포(버전별 설치 서버 수).
adminRouter.get('/idrac/firmware-inventory', adminOnly, (req, res) => {
  const CAT_ORDER = ['iDRAC', 'BIOS', 'NIC', 'HBA', 'Storage', 'GPU', 'PSU', 'CPLD', 'Disk', 'Driver', '기타'];
  const scoped = scopeIdracServers(req, analysisServersWithRemote(req)); // v2.629 AUTHZ2629-03
  const servers = scoped.servers;
  const models = new Map(); // model -> { servers:Set, cats: Map<cat, Map<version, Set<serverName>>> }
  const missing = [];
  for (const s of servers) {
    const inv = invForServer(s);
    if (!inv) { missing.push({ id: s.id, name: s.name }); continue; }
    const model = (inv.system?.model || '미상').trim() || '미상';
    let m = models.get(model);
    if (!m) { m = { model, servers: new Set(), cats: new Map() }; models.set(model, m); }
    const sname = s.name || s.id;
    m.servers.add(sname);
    const add = (cat, version) => {
      if (!version) return;
      let c = m.cats.get(cat); if (!c) { c = new Map(); m.cats.set(cat, c); }
      let v = c.get(version); if (!v) { v = new Set(); c.set(version, v); }
      v.add(sname);
    };
    add('iDRAC', inv.idrac?.firmwareVersion);
    add('BIOS', inv.bios?.version || inv.system?.biosVersion);
    for (const f of (inv.firmware || [])) add(f.type || '기타', f.version);
  }
  const out = [...models.values()].map((m) => ({
    model: m.model,
    serverCount: m.servers.size,
    categories: [...m.cats.entries()].map(([category, vmap]) => ({
      category,
      versions: [...vmap.entries()].map(([version, set]) => ({ version, count: set.size, servers: [...set].sort() })).sort((a, b) => b.count - a.count),
    })).sort((a, b) => (CAT_ORDER.indexOf(a.category) + 1 || 99) - (CAT_ORDER.indexOf(b.category) + 1 || 99)),
  })).sort((a, b) => b.serverCount - a.serverCount);
  res.json({ models: out, missing, totalServers: servers.length, collectedServers: servers.length - missing.length, ...scopeFields(scoped) });
});

// 서버 분석 — 모든 iDRAC가 수집한 GPU를 모델별로 집계(어떤 모델 몇 장, 어느 서버).
adminRouter.get('/idrac/gpu-inventory', adminOnly, (req, res) => {
  const scoped = scopeIdracServers(req, analysisServersWithRemote(req)); // v2.629 AUTHZ2629-03
  const servers = scoped.servers;
  const byModel = new Map();
  const serverList = [];
  // v2.683: 합계·모델 집계는 Overview 'GPU 카드' 와 같은 함수(idracGpuCounts) — 사용자 결정 "iDRAC 에 등록된 카드만".
  //   비활성·OME 콘솔은 세지 않고, 오래된 인벤토리·모델 미상 GPU 는 합계에 넣되 따로 센다.
  const counts = idracGpuCounts(servers, invForServer, Date.now(), (s, inv, gpus, stale) => {
    const serviceTag = s.serviceTag || inv.system?.serviceTag || '';
    serverList.push({ id: s.id, name: s.name, serviceTag, vcenterId: s.vcenterId || '', host: (s.host || '').replace(/^https?:\/\//, ''), gpuCount: gpus.length, gpus, ...(stale ? { inventoryStale: true } : {}) });
    for (const g of gpus) {
      const model = gpuModelOf(g) || '미상';
      const e = byModel.get(model) || { model, count: 0, servers: new Map() };
      e.count++;
      const sv = e.servers.get(s.id) || { id: s.id, name: s.name, serviceTag, vcenterId: s.vcenterId || '', count: 0 };
      sv.count++; e.servers.set(s.id, sv);
      byModel.set(model, e);
    }
  });
  const missing = servers.filter((s) => gpuCountable(s) && !invForServer(s)).map((s) => ({ id: s.id, name: s.name }));
  // v2.683: GPU 물리 서버(SSH nvidia-smi 등록)는 합계·모델 집계에 넣지 않는다 — 같은 박스가 iDRAC 에도 등록돼 있으면
  //   같은 카드를 두 번 센다(OS IP 와 BMC IP 가 달라 가릴 수 없다). 목록에는 source='physical' 로 남기고 개수는 따로 싣는다.
  const vcFilter = String(req.query.vcenterId || '').trim();
  let physServers = listPhysical();
  if (vcFilter) physServers = physServers.filter((s) => (vcFilter === '__unmapped__' ? !s.vcenterId : s.vcenterId === vcFilter));
  // v2.629: 물리 GPU 서버도 범위 계정에는 귀속 vCenter 가 허용 집합인 것만(귀속 없음 미노출).
  let physOmitted = 0;
  // 보안 잔여 11-27 L7: 데모 판본은 데모(mock-) 물리 서버만 — allowed 가 스냅샷 전 vCenter 라 귀속 판정만으로는 사람이 등록한 서버가 통과한다.
  if (scoped.sc) {
    const before = physServers.length;
    const sc = scoped.sc;
    const vcOk = (s) => !!s.vcenterId && sc.allowed.has(String(s.vcenterId));
    physServers = physServers.filter((s) => (sc.demoOnly ? isDemoEdgeId(s.id) && (!sc.scoped || vcOk(s)) : vcOk(s)));
    physOmitted = before - physServers.length;
  }
  let physCount = 0; let physGpus = 0;
  for (const s of physServers) {
    const gms = s.gpuModels || [];
    if (!gms.length) continue;
    physCount++; physGpus += gms.length;
    serverList.push({ id: s.id, name: s.name, serviceTag: '', vcenterId: s.vcenterId || '', host: s.host, gpuCount: gms.length, source: 'physical', gpus: gms.map((m) => ({ model: m })) });
  }
  const models = [...byModel.values()]
    .map((e) => ({ model: e.model, count: e.count, serverCount: e.servers.size, servers: [...e.servers.values()].sort((a, b) => b.count - a.count) }))
    .sort((a, b) => b.count - a.count);
  res.json({
    totalGpus: counts.gpus,
    models,
    servers: serverList.sort((a, b) => b.gpuCount - a.gpuCount),
    collectedServers: counts.invRead + counts.invStale - (counts.gpuUnread || 0), totalServers: counts.count, gpuUnread: counts.gpuUnread || 0, gpuUnreadServers: counts.gpuUnreadServers || [],   // 46회차 I1: GPU 목록을 못 읽은 서버는 수집으로 세지 않는다
    inventoryStale: counts.invStale, gpusStale: counts.gpusStale, gpusUnnamed: counts.gpusUnnamed, disabledServers: counts.disabled,
    physicalServers: physCount, physicalGpus: physGpus,
    missing,
    ...scopeFieldsOf(scoped.sc, scoped.omitted + physOmitted),
  });
});

// 서버 분석 — 하드웨어 파트 인벤토리 집계: 어떤 장비(모델)가 몇 개, 몇 대의 서버에 있는지.
// 카테고리: cpu/gpu/dimm/disk/controller/nic/psu/pcie/fan (idrac/partsInventory.js).
// 1,069대 × 서버당 수십~수백 유닛 순회라 admin 폴링 하에서도 재계산이 겹치지 않게
// single-flight + 15s TTL(snapMemo)로 묶는다(v2.629: 키에 사용자 범위를 넣는다 — 범위 계정 판본이 섞이지 않게).
adminRouter.get('/idrac/parts-inventory', adminOnly, async (req, res) => {
  try {
    const cat = String(req.query.cat || '').trim();
    if (cat && !isPartCat(cat)) return res.status(400).json({ ok: false, reason: `알 수 없는 카테고리: ${cat}` });
    // v2.629(AUTHZ2629-03): 범위 계정은 귀속 서버만 — 캐시 키에 범위를 넣는다(없으면 먼저 연 사람의 판본이 나간다).
    const key = `parts|${idracViewSig(req)}|${req.originalUrl}`;   // 보안 잔여 11-27 L7: 데모 판본(role admin)이 관리자 · 범위 판본과 열쇠를 나누지 않던 것
    const payload = await snapMemo('idrac-parts', key, 15_000, () => {
      const r = scopeIdracServers(req, analysisServersWithRemote(req));
      const out = partBuckets(r.servers, invForServer, { cat, q: String(req.query.q || '') });
      return r.sc ? { ...out, ...scopeFields(r) } : out;
    });
    // ETag/304 는 전역 res.json 래퍼(util/compress.js, 본문 SHA-1)가 처리 — 여기서 키 기반
    // ETag 를 따로 만들면 재계산 후 내용이 바뀌어도 304 가 나가는 오탐이 생긴다.
    res.json(payload);
  } catch (e) { res.status(500).json({ ok: false, reason: e.message }); }
});

// 파트 드릴다운 — key(`cat|라벨`)의 파트를 가진 서버 목록(서버당 수량). 집계와 분리해
// 버킷×서버 목록이 응답을 MB 단위로 키우는 것을 막는다(gpu-inventory 와 달리 버킷 수가 많음).
adminRouter.get('/idrac/parts-servers', adminOnly, (req, res) => {
  try {
    const scoped = scopeIdracServers(req, analysisServersWithRemote(req)); // v2.629 AUTHZ2629-03
    const list = serversWithPart(scoped.servers, invForServer, String(req.query.key || ''));
    if (list == null) return res.status(400).json({ ok: false, reason: 'key 형식은 <카테고리>|<라벨> 입니다.' });
    // 호스트네임 폴백 — iDRAC 인벤토리에 아직 없으면(30분 주기·구버전 엣지) vCenter 스냅샷의
    // ESXi 호스트명을 서비스태그로 매칭해 즉시 표시.
    const tagName = hostNameByTag();
    for (const r of list) {
      if (!r.hostname) r.hostname = tagName.get(String(r.serviceTag || '').trim().toLowerCase()) || '';
    }
    res.json({ servers: list, total: list.length, ...scopeFields(scoped) });
  } catch (e) { res.status(500).json({ ok: false, reason: e.message }); }
});
}

// v2.744(감사 DB-02): 정렬 비교는 공유 collator 하나 — 옵션 객체를 넘기는 localeCompare 는 호출마다 collator 를 새로 해석한다(결과는 같다).
// 라우트 줄 번호(docs/API.md)를 밀지 않으려고 파일 끝에 둔다 — 핸들러가 요청 시점에 읽으므로 모듈 평가 순서와 무관하다.
const NUM_COLLATOR = new Intl.Collator(undefined, { numeric: true });

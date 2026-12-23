// GuestOS/HBA/라이선스/Tools업그레이드/UI설정 — api.js(구 2,445줄) 분할(v2.283.0). 본문은 원본 그대로, 등록 순서는 api.js 호출 순서가 보존한다.
import { requireRole, requirePerm } from '../../auth/auth.js';
import { auditMiddleware } from '../../audit.js';
import { scopedVcenterIds, writeScopedVcenterIds } from '../../auth/scope.js';
import { store } from '../../store.js';
import { loadVcenterConfig } from '../../config.js';
import { loadUiSettings, saveUiSettings, uiSettingsWriteRefusal } from '../../ui-settings.js';
import { upgradeVmTools } from '../../vcenter/soapClient.js';
import { onDemandLogin, onDemandErrorFields } from '../../vcenter/dsBrowse.js'; // v2.743(VC-03): 주문형 vCenter 로그인 문(판정은 collectTarget·authStopGate 하나)
import { morefOf } from '../../vcenter/registry.js'; // v2.598 VC2598-06: 콜론 포함 vCenter id 안전한 분해
import { nsxStore } from '../../nsx/store.js';
import { licenseExpiryStatus } from '../../util/licenseExpiry.js';
import { collectHorizonLicenses, listHorizon } from '../../horizon/horizon.js';
import { memoJson, scopeKey, osFamily } from './shared.js';
import { aggregateGuestOs } from '../../inventory/guestOsAgg.js';
import { buildOsActualVms, pickMemoFor } from '../../inventory/osActual.js';   // v3.71 실제 OS 4단계 — VM 목록
import { osLatestBatch, osOnEdge } from '../../inventory/osRecorder.js';   // 〃 — 저장소 기준점(osRowKeyOf 규칙)
import { guestOsOf } from '../../inventory/osStore.js';   // v3.73 실제 OS 5단계 — Tools 로 확인되지 않은 VM 의 보완 출처(게스트 조회 결과)
import { natureState, natureFlagsOf, natureGenKey, NATURE_BATCH_MAX, NATURE_REASON_MAX, NATURE_PRODUCT_MAX } from '../../inventory/natureManual.js';   // v3.80 VM 성격 수동 지정
import { unreadVcIdsOf } from './natureContext.js';   // 디버깅 4회차 — 다 읽지 못한 vCenter(지정 목록 · 저장과 한 판정)
import { scopeSig } from '../../util/scopeSig.js';
import { numOrNull } from '../../util/numOrNull.js'; // v2.727(C-01)
import { dayKey, localStamp } from "../../util/dayKey.js";
import { visibleNsxManagers } from '../../nsx/scope.js';
import { isAdminReq, scrubHosts } from '../../auth/addressMask.js';
import { fullScopeOnlyWith } from '../admin/shared.js';
import { isDemoGuest, isAdminDetailUser } from '../../auth/demoGuest.js';
import { vcListUnread, vcListItems, LIST_UNREAD_TEXT, vcenterLicenseRows } from '../../corelicense/analyze.js'; // v2.742(VC-06): 라이선스 목록을 읽었는가 — 판정 한 벌
import { TOOLS_IDS_MAX } from '../../inventory/vmToolsDist.js'; // 전체 점검 32회차 E1: 요청 VM 수 상한

/** VM id → 스냅샷 VM 의 vcenterId(없으면 null). v2.598 VC2598-06 — id 를 첫 콜론에서 자르지 않는다. */
export function upgradeVcOf(snap) {
  const byId = new Map((snap?.vms || []).map((v) => [v.id, v.vcenterId]));
  return (id) => (byId.has(id) ? String(byId.get(id) ?? '') : null);
}

export function registerToolsInfo(api) {

// 평문 자격증명 점검(특수기능, v2.297) — 설정 파일·portal.env·로그·소스에서 평문으로 남은
// 계정정보를 탐지한다(값은 항상 마스킹 — secretScan.js 헤더 참조). adminOnly 인 이유:
// 결과가 '어디에 비밀이 있고 어떤 상태인가'라는 보안 태세 지도라 열람 자체가 민감하다
// (viewer/operator 에게는 도구 카드도 안 보임 — specialToolsList adminOnly 플래그와 쌍).
// ?fresh=1 이면 30초 캐시를 무시하고 재스캔(스캔 자체는 single-flight 로 중복 방지).
// v2.629 AUTHZ2629-06: 결과가 전 설정·로그의 평문 흔적 위치(전 법인 공용 파일)라 전체 범위 계정만.
const fleetOnly = fullScopeOnlyWith('평문 자격증명 점검은 포탈 전체 설정·로그 파일의 위치를 담아 전체 범위(vCenter 제한 없는) 계정만 볼 수 있습니다.');
api.get('/tools/secret-scan', requireRole('admin'), fleetOnly, async (req, res) => {
  try {
    const { runSecretScan } = await import('../../security/secretScan.js');
    res.json(await runSecretScan({ fresh: req.query.fresh === '1' }));
  } catch (e) { res.status(500).json({ error: `점검 실패: ${e.message}` }); }
});

// Guest OS distribution — VM counts grouped by Guest OS (종류·버전), optionally
// per vCenter. Family rollup + full-name detail; power(on/off) split.
api.get('/tools/guest-os', requirePerm('tools'), (req, res) => memoJson(req, res, 'tools-guest-os', (snap) => {
  let vms = snap.vms;
  const allowed = scopedVcenterIds(req.user, snap);
  if (allowed) vms = vms.filter((v) => allowed.has(v.vcenterId));
  if (req.query.vcenterId) vms = vms.filter((v) => v.vcenterId === req.query.vcenterId);
  // 전원(on/off) · 종류(vm/template) 필터
  if (req.query.power === 'on') vms = vms.filter((v) => v.powerState === 'POWERED_ON');
  else if (req.query.power === 'off') vms = vms.filter((v) => v.powerState !== 'POWERED_ON');
  if (req.query.kind === 'vm') vms = vms.filter((v) => !v.template);
  else if (req.query.kind === 'template') vms = vms.filter((v) => v.template);
  // v2.328(사용자 요구): OS별 VM 수에 더해 할당 코어(vCPU)와 vCenter별 분해를 함께 낸다.
  // 순수 집계 함수(inventory/guestOsAgg.js)로 O(N) 1회 순회 — 테스트로 산술 고정.
  const vcMeta = new Map((snap.vcenters || []).map((vc) => [vc.id, { name: vc.name, region: vc.location?.region || '' }]));
  return aggregateGuestOs(vms, osFamily, vcMeta);
}, { extraKey: scopeKey(req.user, store.get()) }));

// 특정 Guest OS(종류·버전) 또는 계열에 해당하는 VM 목록 — VM 수 클릭 시 대상 VM/CSV용.
// 쿼리: vcenterId·power(on/off)·kind(vm/template) + os(정확 일치) 또는 family(계열).
api.get('/tools/guest-os/vms', requirePerm('tools'), (req, res) => {
  const snap = store.get();
  let vms = snap.vms;
  const allowed = scopedVcenterIds(req.user, snap);
  if (allowed) vms = vms.filter((v) => allowed.has(v.vcenterId));
  if (req.query.vcenterId) vms = vms.filter((v) => v.vcenterId === req.query.vcenterId);
  if (req.query.power === 'on') vms = vms.filter((v) => v.powerState === 'POWERED_ON');
  else if (req.query.power === 'off') vms = vms.filter((v) => v.powerState !== 'POWERED_ON');
  if (req.query.kind === 'vm') vms = vms.filter((v) => !v.template);
  else if (req.query.kind === 'template') vms = vms.filter((v) => v.template);
  if (req.query.os) { const os = String(req.query.os); vms = vms.filter((v) => ((v.guestOS || '미상').trim() || '미상') === os); }
  if (req.query.family) { const fam = String(req.query.family); vms = vms.filter((v) => osFamily(v.guestOS) === fam); }
  const items = vms.map((v) => ({
    name: v.name, vcenterId: v.vcenterId, cluster: v.cluster || '', host: v.host || '',
    guestOS: v.guestOS || '', powerState: v.powerState,
    // v3.28.1: vCPU · 메모리도 못 읽으면 null(화면 '—' · CSV 빈칸) — 예전 `v.cpuCount || 0` 은 '0 vCPU · 0 GB' VM 으로 보였다.
    cpu: numOrNull(v.cpuCount), memGB: numOrNull(v.memMB) == null ? null : Math.round(numOrNull(v.memMB) / 1024), diskGB: numOrNull(v.storageGB),   // v2.727(C-01): 못 읽은 용량은 null(화면 '—')
    ip: (v.ipAddresses?.length ? v.ipAddresses : (v.ipAddress ? [v.ipAddress] : [])).join(' '),
  })).sort((a, b) => (a.vcenterId === b.vcenterId
    ? String(a.name || '').localeCompare(String(b.name || ''))
    : String(a.vcenterId || '').localeCompare(String(b.vcenterId || ''))));
  res.json({ total: items.length, items: items.slice(0, 10000) });
});

// v3.71(실제 OS 4단계 — 시안 docs/design/real-os/VmList.dc.html · 컨펌 2026-12-01): 실제 설치 OS VM 목록.
//   범위는 사용자 scope 를 요청 필터보다 먼저(scopedVcenterIds 교집합) · 범위 밖 vcenterId 는 빈 목록(존재를 흘리지 않음) · 판정은 Summary 합계와 같은 함수(inventory/osActual.js).
//   쿼리 chip(all/ended/standardEnded/notLatestMinor/configDiff/unconfirmed) · kind · version · nature(all/general/special) · vcenterId · q(VM 이름) · limit.
api.get('/tools/guest-os/actual-vms', requirePerm('tools'), (req, res) => memoJson(req, res, 'tools-guest-os-actual-vms', (snap) => {
  let vms = snap.vms; let vcs = snap.vcenters;
  const allowed = scopedVcenterIds(req.user, snap);
  if (allowed) { vms = vms.filter((v) => allowed.has(v.vcenterId)); vcs = vcs.filter((v) => allowed.has(v.id)); }
  const str = (v, n = 200) => (typeof v === 'string' ? v.slice(0, n) : '');
  const vcenterId = str(req.query.vcenterId);
  // 첫 수집 전 — VM 목록이 비어 있는 것은 0대가 아니라 아직 모르는 것이다(디버깅 4회차: 재시작 직후 다시 받은 목록이 '전체 0' 을 말하고 고른 줄 · 적던 사유를 지웠다). 지역 범위 계정은 범위도 아직 비어 있다
  const initial = store.beforeFirstCollection() ? { initial: true } : null;
  if (vcenterId && allowed && !allowed.has(vcenterId) && !initial) return { asOf: null, counts: { all: 0 }, kinds: [], total: 0, items: [], omitted: 0 };   // 첫 수집 전에는 아래로(실린 VM 이 없다 — 지정할 수 있는 계정인지까지 답한다)
  const vcNames = new Map(vcs.map((v) => [String(v.id), v.name || null]));
  const latestOf = osLatestBatch();
  const admin = isAdminDetailUser(req.user);
  const nl = natureState();   // v3.80 VM 성격 수동 지정(합계 · 점검 카드와 같은 판정 — vmNature.js) · 목록과 표지를 같은 읽기에서(반증 E 3회차 R-2)
  const out = buildOsActualVms(vms, vcs, { latestOf, guestOf: guestOsOf, memo: pickMemoFor(snap), vcNames, chip: str(req.query.chip, 32), kind: str(req.query.kind, 120), version: str(req.query.version, 64),
    nature: str(req.query.nature, 16), vcenterId, q: str(req.query.q, 100), limit: Number(req.query.limit) || undefined, natures: nl.map, manualDetail: admin });
  // 지정할 수 있는 계정(관리자 · 중앙)에는 쓰기 범위 밖 줄에 ro 를 단다 — 화면이 고르기를 잠근다(섞어 고르면 서버가 전부 403)
  out.canDesignate = admin && !osOnEdge();
  if (osOnEdge()) out.natureEdge = true;   // 법인 엣지 — 지정은 중앙에서 · 이 화면의 성격은 자동 판정(화면이 이유를 말한다 · 디버깅 2026-12-08)
  // 지정 수(범위 안 · 고른 vCenter) — 칩은 이 수로 · 지정한 VM 이 지금 인벤토리에 없어도 센다(반증 E A4: VM 이 모두 사라지면 칩이 숨어 지정 목록에 갈 길이 없었다)
  out.natureTotal = [...nl.map.values()].filter((e) => (!allowed || allowed.has(e.vcenterId)) && (!vcenterId || e.vcenterId === vcenterId)).length;
  // 기동 뒤 한 번도 못 읽음 — 지정 수는 모른다(0 이 아니다 · 3회차 화면 확인): natureTotal 을 싣지 않고 표지만
  Object.assign(out, natureFlagsOf(nl, allowed));   // 범위 계정에는 범위 안 항목 문제 수만(디버깅 1회차)
  if (nl.neverRead) delete out.natureTotal;
  if (out.canDesignate) out.natureLimits = { batchMax: NATURE_BATCH_MAX, reasonMax: NATURE_REASON_MAX, productMax: NATURE_PRODUCT_MAX };   // 화면이 상한을 박지 않게(API 값)
  if (out.canDesignate) {
    const w = writeScopedVcenterIds(req.user, snap);
    if (w) for (let k = 0; k < out.items.length; k += 1) if (!w.has(String(out.items[k].vcenterId))) out.items[k] = { ...out.items[k], ro: true };
    // 아직 · 지금 읽지 못해 VM 이 하나도 실리지 않은 vCenter — 화면이 그 vCenter 의 고른 줄을 '없어졌다' 고 빼지 않게(디버깅 4회차 · 지정 목록 · 저장과 같은 판정 natureView.natureVcUnread)
    const un = initial ? [] : unreadVcIdsOf(snap, vcs, vms);
    if (un.length) out.unreadVcs = un;
  }
  Object.assign(out, initial);
  // 저장소(os-inventory.db)를 지금 못 여는 중 — 기준점에 기대던 VM 이 '확인 안 됨' 으로 옮겨 간다. 조용히 옮기지 않고 응답에 표지(반증 3회차)
  //   이 응답은 ETag · 304 로 가리지 않는다(__noStore — ETag 는 열쇠 해시라 회복 뒤에도 같은 스냅샷 동안 표지가 남았다 · 반증 4회차)
  // 저장소를 못 열거나(latestOf 없음) 조회가 던진 VM 이 있으면(storeReadErrors — 디버깅 2회차) 같은 표지 — 기준점에 기대던 VM 이 조용히 '확인 안 됨' 으로 옮겨 가지 않게
  return latestOf && !out.storeReadErrors ? out : { ...out, storeUnavailable: true, __noStore: true };
  // 열쇠: 범위 · 관리자 판본(지정자 · 사유 · 고르기) · 쓰기 범위(ro) · 지정 세대(저장 즉시 반영 — genKey)
}, { extraKey: `${scopeKey(req.user, store.get())}|${isAdminDetailUser(req.user) ? `a${scopeSig(writeScopedVcenterIds(req.user, store.get()))}` : 'u'}`, genKey: natureGenKey() }));

// Host HBA adapters and their link speeds (optionally per vCenter).
api.get('/tools/hba', requirePerm('tools'), (req, res) => {
  const snap = store.get();
  let hosts = snap.hosts;
  const allowed = scopedVcenterIds(req.user, snap);
  if (allowed) hosts = hosts.filter((h) => allowed.has(h.vcenterId));
  if (req.query.vcenterId) hosts = hosts.filter((h) => h.vcenterId === req.query.vcenterId);
  const items = [];
  const speedDist = {};
  for (const h of hosts) {
    for (const hba of h.hbas || []) {
      items.push({ host: h.name, vcenterId: h.vcenterId, cluster: h.cluster, name: hba.name, type: hba.type, model: hba.model, speedGbps: hba.speedGbps || 0, wwn: hba.wwn || '', status: hba.status || '' });
      const k = hba.speedGbps ? `${hba.speedGbps}Gb` : '미상';
      speedDist[k] = (speedDist[k] || 0) + 1;
    }
  }
  res.json({
    hostsWithHba: hosts.filter((h) => (h.hbas || []).length).length,
    adapters: items.length,
    speedDistribution: Object.entries(speedDist).map(([speed, count]) => ({ speed, count })).sort((a, b) => parseFloat(b.speed) - parseFloat(a.speed)),
    items,
  });
});

// License overview across all vCenters (optionally one). Aggregates per product.
api.get('/tools/licenses', requirePerm('tools'), (req, res) => {
  const snap = store.get();
  let vcs = snap.vcenters || [];
  const allowed = scopedVcenterIds(req.user, snap);
  if (allowed) vcs = vcs.filter((v) => allowed.has(v.id));
  if (req.query.vcenterId) vcs = vcs.filter((v) => v.id === req.query.vcenterId);
  const items = [];
  // v2.742(감사 VC-06): 라이선스 조회가 실패했거나 아직 읽지 않은 vCenter 는 '라이선스 0개' 가 아니라 확인 불가다 — 합계에서 빠졌다는
  //   사실을 unread 로 밝힌다(사유 원문은 주소가 들어갈 수 있어 admin 에게만). 목록 원소는 객체만 받는다(엣지가 보낸 모양 방어).
  const unread = [];
  for (const vc of vcs) {
    const u = vcListUnread(vc, 'licenses');
    if (u) unread.push({ vcenterId: vc.id, vcenterName: vc.name || vc.id, why: u.why, ...(isAdminReq(req) && u.error ? { error: u.error } : {}) });
    for (const l of vcListItems(vc, 'licenses')) items.push({ vcenterId: vc.id, vcenterName: vc.name, ...l });
  }
  // rollup by license name
  // v2.631(감사 AX2-06, 가능성 — 실 ELM 미확인): Enhanced Linked Mode 로 라이선스 인벤토리를 공유하는 vCenter 들은
  //   같은 키를 각자 보고할 수 있다. 그대로 더하면 total·used 가 vCenter 수만큼 불어난다. 같은 (이름, 키) 는 한 번만
  //   세고(값이 다르면 큰 쪽), 합산에서 뺀 중복 보고 수를 항목별 duplicates·전체 duplicateKeys 로 싣는다(count 는 예전대로 보고 수).
  //   키가 없거나 평가판(00000…)이면 예전대로 항목마다 더한다(같은 키라는 근거가 없다).
  const dedupKey = (l) => {
    const key = String(l.key || '');
    if (!key || /^0{5}-/.test(key)) return null;
    return `${l.name || l.edition || 'unknown'}|${key}`;
  };
  // v2.743(감사 WEB-05): used·total 은 결측이면 null 이다(v2.727 C-02 — vim25 의 used 는 선택 필드). 예전 롤업은 `l.used || 0` 으로 더해
  //   못 읽은 값이 '사용 0' 과 '총량 0' 이 되어 화면이 사용률 0%·합계 0 을 그렸다. 이제 보고 단위(같은 키는 한 단위 — 값이 다르면 큰 쪽)마다
  //   값을 읽은 것만 더하고, 못 읽은 단위 수를 usedUnknown·totalUnknown 으로 싣는다. 한 단위도 읽지 못한 항목의 합은 0 이 아니라 null 이다.
  const big = (a, b) => (a == null ? b : (b == null ? a : Math.max(a, b)));
  const roll = new Map();
  const units = [];                 // { e, total, used } — 합산 단위(중복 보고는 한 단위)
  const unitByKey = new Map();      // dedupKey -> unit
  let duplicateKeys = 0;
  for (const l of items) {
    const k = l.name || l.edition || 'unknown';
    if (!roll.has(k)) roll.set(k, { name: k, total: 0, used: 0, product: l.product, productVersion: l.productVersion, count: 0, duplicates: 0, usedUnknown: 0, totalUnknown: 0, _ut: 0, _uu: 0 });
    const e = roll.get(k);
    e.count++;
    const t = numOrNull(l.total), u = numOrNull(l.used);
    const dk = dedupKey(l);
    if (dk && unitByKey.has(dk)) {
      const un = unitByKey.get(dk);
      un.total = big(un.total, t); un.used = big(un.used, u);
      e.duplicates++; duplicateKeys++;
      continue;
    }
    const un = { e, total: t, used: u };
    units.push(un);
    if (dk) unitByKey.set(dk, un);
  }
  for (const { e, total, used } of units) {
    if (total == null) e.totalUnknown++; else { e.total += total; e._ut++; }
    if (used == null) e.usedUnknown++; else { e.used += used; e._uu++; }
  }
  const byLicense = [...roll.values()].map(({ _ut, _uu, ...e }) => ({ ...e, total: _ut ? e.total : null, used: _uu ? e.used : null }));
  const usedUnknown = byLicense.reduce((a, e) => a + e.usedUnknown, 0);
  const totalUnknown = byLicense.reduce((a, e) => a + e.totalUnknown, 0);
  const usedKnown = units.length - usedUnknown;
  res.json({
    items,
    byLicense: byLicense.sort((a, b) => (b.used ?? -1) - (a.used ?? -1)),
    // 읽은 사용량의 합. 보고 단위가 있는데 하나도 읽지 못했으면 null(0 은 '할당 0' 이라는 거짓). 일부만 읽었으면 usedUnknown 이 밝힌다.
    totalAssigned: units.length && !usedKnown ? null : byLicense.reduce((a, e) => a + (e.used ?? 0), 0),
    usedUnknown, totalUnknown,   // v2.743(WEB-05): 사용량·총량을 못 읽은 보고 단위 수(합계에서 빠졌다)
    duplicateKeys,   // 여러 vCenter 가 같은 키를 보고해 합산에서 한 번만 센 보고 수(0 이면 중복 없음)
    unread, partial: unread.length > 0,   // v2.742(VC-06): 라이선스를 읽지 못한 vCenter — 합계는 그 vCenter 를 뺀 부분 합이다
  });
});

// 라이선스 만료일 확인 — vCenter LicenseManager에 등록된 모든 키(ESXi/vSphere·vCenter·vSAN·
// VCF/VVF 등 vCenter에 할당된 전 제품) + NSX Manager(/api/v1/licenses) + Horizon Connection
// Server(REST /config/v1/licenses, 10분 캐시) 취합. 만료/임박(90일)/정상/영구 + 제품군 분류.
// vCenter/NSX는 캐시 스냅샷만 사용(추가 수집 없음), Horizon만 캐시 만료 시 라이브 조회.
api.get('/tools/license-expiry', requirePerm('tools'), async (req, res) => {
  const snap = store.get();
  let vcs = snap.vcenters || [];
  const allowed = scopedVcenterIds(req.user, snap);
  if (allowed) vcs = vcs.filter((v) => allowed.has(v.id));
  const scoped = Boolean(req.query.vcenterId);
  if (scoped) vcs = vcs.filter((v) => v.id === req.query.vcenterId);
  // v2.742(감사 VC-06): 라이선스를 읽지 못한 vCenter — 빈 목록을 '만료 키 없음' 으로 보이지 않게 collectionErrors 에 한 줄씩 싣는다(아래).
  // v3.42.0: 행 판정은 corelicense/analyze.js vcenterLicenseRows 하나(공개 API /compliance/licenses 와 같은 함수). 오류 원문은 관리자 판본에만.
  const lic = vcenterLicenseRows(vcs);
  const items = lic.items;
  const admin = isAdminReq(req);
  const vcUnread = lic.unread.map(({ error, ...u }) => ({ ...u, ...(admin && error ? { error } : {}) }));
  // v2.603 AUTHZ-2603-01: 예전에는 `scoped` 가 ?vcenterId 유무만 봐서 **범위 제한 계정**에도 전 함대 NSX 키·Horizon
  // 라이선스·오류(호스트명)가 나갔다. 사용자 범위(allowed)도 함께 본다 — NSX 는 형제 라우트(vcTools·health/network)와
  // 같은 visibleNsxManagers 로 거르고, Horizon 은 vCenter 귀속 축이 없으므로(v2.525) 범위 계정에는 싣지 않는다.
  // 뺀 것은 omittedOutOfScope 로 밝힌다(조용한 제외 금지).
  const omittedOutOfScope = { nsxManagers: 0, nsxLicenses: 0, horizon: false };
  const collectionErrors = [];   // v2.603: NSX 라이선스 조회 실패도 여기에 싣는다(선언을 NSX 블록 앞으로)
  // 비활성 vCenter 는 일부러 수집하지 않는 것이라 '수집 실패' 줄에 넣지 않는다(vcenterLicensesUnread 에는 남긴다).
  for (const u of vcUnread) if (u.why !== 'disabled') collectionErrors.push(`vCenter ${u.vcenterName}: 라이선스 ${LIST_UNREAD_TEXT[u.why] || u.why}${u.error ? ` (${u.error})` : ''}`);
  // NSX 매니저 직수집 라이선스 — 특정 vCenter 를 고른 조회에서는 빼고, 전체 조회에서는 사용자 범위 안 매니저만.
  if (!scoped) {
    const allMgrs = nsxStore.get()?.managers || [];
    const mgrs = visibleNsxManagers(allMgrs, snap.vcenters, allowed);
    if (allowed) {
      const seen = new Set(mgrs);
      for (const m of allMgrs) if (!seen.has(m)) { omittedOutOfScope.nsxManagers += 1; omittedOutOfScope.nsxLicenses += (m.licenses || []).length; }
    }
    for (const m of mgrs) {
      // v2.603(감사 COL-2603-05 후속): 라이선스 조회에 실패한 매니저는 빈 목록이 '라이선스 없음' 이 아니라 **확인 불가**다 —
      //   서버 수집기가 listsFailed 에 'licenses' 를 싣는다. 사유 원문(주소가 들어갈 수 있다)은 admin 에게만.
      if (Array.isArray(m.listsFailed) && m.listsFailed.includes('licenses')) {
        const why = isAdminReq(req) ? String(m.listFailReasons?.licenses || '').slice(0, 200) : '';
        collectionErrors.push(`NSX ${m.name || m.id}: 라이선스 조회 실패 — 이 매니저의 라이선스는 '없음' 이 아니라 확인 불가${why ? ` (${why})` : ''}`);
      }
      for (const l of (m.licenses || [])) {
        const st = licenseExpiryStatus(l.expiry || null, { forcedExpired: l.isExpired });
        items.push({
          source: 'NSX', where: m.name || m.id, vcenterId: m.vcenterId || '',
          name: l.description || 'NSX License', family: 'NSX',
          edition: l.capacityType || '', product: 'NSX', productVersion: m.version || '',
          key: l.key || '', total: l.quantity ?? null, used: null,
          expires: dayKey(l.expiry),
          status: st.status, daysLeft: st.daysLeft,
        });
      }
    }
  }
  // Horizon Connection Server 직수집(등록된 서버가 있을 때만) — vCenter 스코프와 무관.
  if (!scoped && allowed) omittedOutOfScope.horizon = listHorizon().length > 0;
  let demoSkipped;
  if (!scoped && !allowed) {
    try {
      // v2.732(점검 2회차 B3-01): 데모 계정의 GET 이 사람이 등록한 커넥션 서버에 저장 AD 계정으로 로그인하지 않게 —
      //   데모(mock-) 서버만 다루고 건너뛴 대수를 밝힌다(v2.720 R1-03 '수집형 실행은 demoOnly' 의 GET 판).
      const hz = await collectHorizonLicenses({ demoOnly: isDemoGuest(req.user) });
      if (hz.demoSkipped != null) {
        demoSkipped = hz.demoSkipped;
        if (demoSkipped > 0) collectionErrors.push(`Horizon: 데모 계정은 사람이 등록한 커넥션 서버 ${demoSkipped}대에 접속하지 않습니다(실제 로그인 방지) — 그 서버의 라이선스는 이 목록에 없습니다`);
      }
      for (const { server: s, lic: l, stale, lastOkAt } of hz.rows) {
        const st = licenseExpiryStatus(l.expiry || null, { forcedExpired: l.isExpired });
        items.push({
          // v2.686 HZ2686-R6: 조회 실패 중 이어 보이는 직전 행은 행 자체가 그 사실을 말한다(표의 '어디' 칸 + stale·lastOkAt).
          source: 'Horizon', where: stale ? `${s.name || s.id} (직전 조회 값)` : (s.name || s.id), vcenterId: '',
          stale: !!stale, lastOkAt: stale ? (lastOkAt || null) : undefined,
          name: l.name, family: 'Horizon',
          edition: l.usageModel || '', product: 'Horizon', productVersion: '',
          key: l.key || '', total: null, used: null,
          expires: dayKey(l.expiry),
          status: st.status, daysLeft: st.daysLeft,
        });
      }
      // 비-admin 에게는 오류 원문 속 Connection Server 주소를 가린다(ENOTFOUND <host> 등 — v2.599 addressMask 규약).
      const hzHosts = isAdminReq(req) ? [] : listHorizon().map((s) => s.host).filter(Boolean);
      const scrub = (t) => (hzHosts.length ? scrubHosts(String(t ?? ''), hzHosts) : String(t ?? ''));
      // v2.686 HZ-10: 실패 중 이어 보여 주는 직전 행이 있으면 그 사실과 마지막 성공 시각을 함께 말한다(낡은 값을 지금 값처럼 보이지 않게).
      for (const e of hz.errors) collectionErrors.push(`Horizon ${e.name || e.id}: ${scrub(e.reason)}${e.carried ? ` — 직전 조회 결과 ${e.carried}건을 계속 표시합니다(마지막 성공 ${e.lastOkAt ? localStamp(e.lastOkAt) : '기록 없음'})` : ''}`);
    } catch (e) { collectionErrors.push(`Horizon: ${isAdminReq(req) ? e.message : scrubHosts(String(e.message ?? ''), listHorizon().map((s) => s.host).filter(Boolean))}`); }
  }
  const summary = { expired: 0, expiring: 0, ok: 0, perpetual: 0 };
  for (const it of items) summary[it.status] = (summary[it.status] || 0) + 1;
  const families = [...new Set(items.map((i) => i.family))].sort();
  res.json({
    items, summary, families, total: items.length, collectionErrors,
    // 범위 계정에는 Horizon 등록 대수도 함대 정보라 싣지 않는다(null = 알려주지 않음, 0 과 다르다).
    horizonServers: allowed ? null : listHorizon().length,
    scoped: !!allowed, omittedOutOfScope,
    vcenterLicensesUnread: vcUnread,   // v2.742(VC-06): 라이선스를 읽지 못한 vCenter(그 vCenter 의 만료는 확인 불가)
    ...(demoSkipped != null ? { demoSkipped } : {}),
    generatedAt: snap.generatedAt,
  });
});

// Trigger VMware Tools upgrade on one or more VMs. Body: { ids:[vmId,...] }.
// v2.590 D1: 역할 게이트 복구 — requirePerm('tools') 만으로는 viewer+tools 가 게스트 재부팅 유발 작업을 실행할 수 있었다.
api.post('/vms/upgrade-tools', requireRole('admin', 'operator'), requirePerm('tools'), auditMiddleware, async (req, res) => { // v2.478(감사 S15): 게스트 재부팅 유발 작업 감사
  let ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
  if (!ids.length) return res.status(400).json({ ok: false, reason: '대상 VM이 없습니다.' });
  // 전체 점검 32회차 E1: 한 요청의 VM 수 상한(화면이 보내는 상한과 같다) — VM 마다 순차 SOAP 왕복이라 RTT 800ms 법인이면 수천 건이 수십 분짜리 요청이 된다.
  if (ids.length > TOOLS_IDS_MAX) return res.status(400).json({ ok: false, reason: `한 번에 ${TOOLS_IDS_MAX}대까지 요청할 수 있습니다(${ids.length}대 요청).` });
  const snap = store.get();
  // 사용자 scope 강제(쓰기 경로) — id 는 `vcId:moref`. 범위 밖 vCenter 의 VM 에는 Tools 업그레이드를
  // 실행할 수 없다(범위 제한 계정이 타 사이트 VM 을 건드리는 것 차단).
  // v2.369: 쓰기 라우트이므로 조회 범위가 아니라 **쓰기 범위**(writeVcenters ∩ 조회)를 쓴다 —
  // writeVcenters 미설정이면 조회 범위와 동일해 기존 동작 불변.
  const allowed = writeScopedVcenterIds(req.user, snap);
  // v2.598 VC2598-06: vCenter 는 id 문자열(첫 콜론)이 아니라 **스냅샷 VM 의 vcenterId** 로 정한다 — vCenter id 에 콜론이
  // 있으면 첫 콜론 분해가 다른 vCenter 를 가리킨다. 스냅샷에 없는 id 는 vCenter 를 모르므로 범위 계정에서는 뺀다.
  const vcOf = upgradeVcOf(snap);
  if (allowed) {
    const dropped = ids.filter((id) => !allowed.has(vcOf(id))).length;
    ids = ids.filter((id) => allowed.has(vcOf(id)));
    if (!ids.length) return res.status(403).json({ ok: false, reason: '요청한 VM 이 모두 접근 범위 밖입니다.' });
    if (dropped) res.setHeader('X-Scope-Dropped', String(dropped));
  }
  if (snap.source === 'mock') {
    return res.json({ ok: true, mock: true, requested: ids.length, results: ids.map((id) => ({ id, ok: true })) });
  }
  // live: group by vCenter and call UpgradeTools_Task
  const byVc = new Map();
  const results = [];
  for (const id of ids) {
    const vcId = vcOf(id);
    if (vcId == null) { results.push({ id, ok: false, error: 'VM을 찾을 수 없습니다(현재 스냅샷에 없음)' }); continue; }
    if (!byVc.has(vcId)) byVc.set(vcId, []);
    byVc.get(vcId).push({ id, moref: morefOf(id, vcId) });
  }
  const cfg = loadVcenterConfig().vcenters;
  // v2.743(감사 VC-03): 사람이 누른 쓰기 실행이다 — 주문형 로그인 문(dsBrowse.js onDemandLogin, allowAuthStopped)을 지난다.
  //   비활성·점검중·엣지 위임(site) vCenter 는 로그인하지 않고, 인증 정지 vCenter 는 1회 시도하며, 거부는 주 폴러와 같은 정지 기록에
  //   올라간다(게스트 계정 추가 accountService 와 같은 판단). 막힌 vCenter 는 `blocked` 로 사유를 밝힌다(VM 행의 error 와 함께).
  const blocked = [];
  for (const [vcId, list] of byVc) {
    const vc = cfg.find((v) => v.id === vcId);
    if (!vc) { for (const x of list) results.push({ id: x.id, ok: false, error: 'vCenter 설정 없음' }); continue; }
    try {
      const r = await upgradeVmTools(vc, list.map((x) => x.moref), { login: (c) => onDemandLogin(c, vc, { allowAuthStopped: true }) });
      r.forEach((rr, i) => results.push({ id: list[i].id, ok: rr.ok, error: rr.error }));
    } catch (err) {
      if (err?.status === 409) blocked.push({ vcenterId: vcId, vms: list.length, reason: err.message, ...onDemandErrorFields(err) });
      for (const x of list) results.push({ id: x.id, ok: false, error: err.message, ...onDemandErrorFields(err) });
    }
  }
  res.json({ ok: true, requested: ids.length, succeeded: results.filter((r) => r.ok).length, results, ...(blocked.length ? { blocked } : {}) });
});

// Shared UI settings (e.g. dashboard map height) — same for all users.
api.get('/ui-settings', (_req, res) => res.json(loadUiSettings()));
// 전 사용자 공유 설정 쓰기 — viewer가 전역 UI 설정을 덮어쓰지 못하게 역할 제한(감사 C2 잔여).
api.put('/ui-settings', requireRole('admin', 'operator'), (req, res) => {
  { const no = uiSettingsWriteRefusal(); if (no) return res.status(503).json(no); }   // 107회차: 설정 파일 읽기 오류 중에는 저장하지 않는다(사유를 화면까지)
  res.json(saveUiSettings(req.body || {}));
});
}

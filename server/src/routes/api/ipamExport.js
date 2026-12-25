// IPAM 조회/쓰기 — api.js(구 2,445줄) 분할(v2.283.0). 본문은 원본 그대로, 등록 순서는 api.js 호출 순서가 보존한다.
// (VM 전체 정보 내보내기 라우트는 v2.799 에 routes/api/vmExport.js 로 옮겼다.)
import { canonIp } from '../../util/ipv4.js';
import { requirePerm, requireRole } from '../../auth/auth.js';
// v2.590 D1: 상태변경 라우트는 역할 게이트가 **먼저**다(server/CLAUDE.md '상태변경 라우트 RBAC 은 requirePerm 만으로
// 대체되지 않는다'). viewer 에게 tools 만 줘도 IPAM 예약·상태·정책을 바꾸고 지울 수 있었다 — 2026-06-27 감사가 고쳤다고
// 기록한 C2 의 회귀다. 테스트(audit2590)가 viewer+tools → 403 을 실제 라우터로 고정한다.
const canWrite = requireRole('admin', 'operator');
import { scopedVcenterIds, writeScopedVcenterIds, inUserScope, isFullReadWriteScope } from '../../auth/scope.js';
import { csvCell } from '../../util/csv.js';
import { store, ledgerInputSignatureOf } from '../../store.js'; // v2.733 C6-01: 서브넷 목록은 원장 입력 지문으로 기억한다
import { loadVcenterConfig } from '../../config.js';
import { buildIpamRowsShared, buildSubnetSheets, buildSubnetSheetsAsync, listSubnets, ipVcenterOwners, ipamRevKey, ipInWriteScope } from '../../ipam/ledger.js';
import { currentScanDatacenters } from '../../ipam/scanDatacenterSource.js';
import { memoJson, scopeKey } from './shared.js';
import { buildIpamInsights } from '../../ipam/insights.js';
import { buildNetmap } from '../../ipam/netmap.js';
import { listVcRanges, vcRangesLoadError } from '../../ipam/rangeStore.js';
import { vcRangesToCsv } from '../../ipam/vcRangesCsv.js';
import { rangeSize } from '../../ipam/scan.js';
import { checkRangeSpec } from '../../ipam/rangeSyntax.js'; // v2.639: 저장된 옛 값 중 이제 무효인 줄을 밝힌다
import { makeVcResolver } from '../../ipam/vcResolve.js';
import { getAnnotation, setAnnotation, getAnnotations, setAnnotationsMany, annotationsLoadError, annotationsLoadMarker } from '../../ipam/annotations.js';
import { getOverride, setOverride, clearOverride, setOverrideBatch, splitBatchIps, invalidBatchResult, overridesSummary, STATUSES, DEVICE_TYPES, reservedUntilDay, getOverrides, setOverridesMany, overridesLoadError, overridesLoadMarker } from '../../ipam/overrides.js';
import { manageToCsv, manageSampleCsv, parseManageCsv, analyzeManageImport, MANAGE_CHUNK_MAX } from '../../ipam/manageCsv.js';
import { getPolicies, getPolicy, setPolicy, deletePolicy, policiesSummary, findPolicy, specToRange, POLICY_STATUSES, rangePoliciesWriteRefusal } from '../../ipam/rangePolicies.js';
import { unreadMark } from '../settingsUnreadMark.js';   // 112회차: 조회 응답의 읽기 오류 표지
import { ipToNum } from '../../ipam/ledger.js';
import { logAudit } from '../../audit.js';
import { setSubnetNote, withSubnetNotes, getSubnetNotes, subnetNoteWriteDenied } from '../../ipam/subnetNotes.js'; // v3.5.0 대역 용도 · 설명
import { buildExportExtra, parseExportSheets } from '../../ipam/excelExtra.js'; // v3.5.0 엑셀 덧붙임 시트
import { getIpHistory, scanResultList, getIpHistoryMap, scanDetailOf } from '../../ipam/scanStore.js';
import { displayName } from '../../ipam/hostNames.js'; // v2.991: 스캔 결과 CSV 의 hostname_source
import { entryMac, macInfo } from '../../ipam/macVendor.js'; // v2.999: 스캔 결과 CSV 의 mac · mac_src · mac_vendor
import { renderIpamWorkbook } from '../../ipam/excel.js'; // v2.741 LEFT-01: 조립·직렬화는 워커 스레드에서
import { acquireExport } from '../../util/exportBusy.js'; // v2.575 — 내보내기 동시 1건 가드
import { todayStamp, DAY_OFFSET_MIN } from "../../util/dayKey.js";
import { textFields, listOrText, rejectNonText } from '../../util/coercionTrap.js';   // 163회차: 본문 값이 객체 · 배열이면 String()/Number()/.trim() 이 던져 500 이었다 — 400
import { datacenterChoices, datacenterOfVcenter, datacentersLoadError, sameCorp } from '../../datacenter/store.js'; // v3.135 현황 '법인별'
import { isAdminDetailUser } from '../../auth/demoGuest.js';
import { listScanAgents, LOCAL as SCAN_LOCAL } from '../../ipam/scanStore.js';
import { scanDatacenterOf } from '../../ipam/scanDatacenterSource.js';

/*
 * 결정(56~75 남긴 것) 60/62: 손상 · 읽기 오류 중 IPAM 조회가 빈 목록을 '없음' 으로 보이지 않게 표지(loadError — 사유 요약 · 읽기 오류 여부)를 싣고,
 *   다시 가져올 수 있는 CSV 내보내기는 409 로 거절한다(빈 파일을 온전한 내보내기로 받지 않게). 쓰기 거절은 전부 409(settings-unreadable) 하나 —
 *   예전에는 단건 PUT · bulk · annotation 이 400, 삭제 · CSV 가 409 였다(화면은 둘 다 사유를 그대로 보인다 — api.js sendJson · postJson 이 409 본문을 돌려준다).
 */
const loadMarkerOf = (e) => (e ? { reason: String(e.reason || '').slice(0, 300), at: Number.isFinite(e.at) ? e.at : null, readError: !!e.readError } : null);
const writeStatus = (r, other = 400) => (r.ok ? 200 : r.code === 'settings-unreadable' ? 409 : other);
/** 예약 · 메모 파일 표지 묶음(둘 다 정상이면 null). */
function manageLoadMarker() {
  const o = overridesLoadMarker(); const a = annotationsLoadMarker();
  return o || a ? { ...(o ? { overrides: o } : {}), ...(a ? { annotations: a } : {}) } : null;
}
/** 응답에 펼칠 표지 칸 — 정상이면 빈 객체. */
const manageLoadField = () => { const le = manageLoadMarker(); return le ? { loadError: le } : {}; };
const MANAGE_UNREADABLE = 'IP 관리 예약 · 메모 파일을 읽지 못한 상태라 처리하지 않았습니다 — 읽기 오류면 파일 권한 · 디스크를 확인하고(30초마다 다시 읽음), 손상이면 서비스 점검에서 기본값으로 확정하거나 손상 보존본을 되돌리세요.';
// v2.643: CSV·텍스트 가져오기/내보내기는 관리자 이상 + 'data.csv' 권한(super_admin 항상, admin 은 권한 설정에서 끌 수 있다).
const csvPerm = requirePerm('data.csv');


// vCenter 귀속 값 검증 — 알 수 없는 vCenter id를 붙이면 거부(오타·고아 참조 방지). 빈값=전역=허용.
// 설정 읽기 실패 시엔 막지 않는다(fail-open).
const isKnownVcenter = (id) => { if (!id) return true; try { return (loadVcenterConfig().vcenters || []).some((v) => v.id === id); } catch { return true; } };
// IPAM 쓰기·범위 가림 판정 ipInWriteScope 는 v2.771(R6-F2-1)부터 ipam/ledger.js 에 있다(시트 생성기와 한 벌) — 여기서 재수출한다.
export { ipInWriteScope };
/**
 * 쓰기 라우트 전용 2차 검사(v2.369) — 조회 범위(기존 404 은닉 검사) 통과 후, 쓰기 범위
 * (writeVcenters ∩ 조회)로 다시 판정한다. 조회는 되지만 수정이 막힌 vCenter 는 존재가 이미
 * 보이므로 404 가 아니라 403. writeVcenters 미설정이면 쓰기=조회 범위라 이 검사는 무변화.
 */
const writeScopeDenied = (req, snap, owners, ip, claimed) => {
  const w = writeScopedVcenterIds(req.user, snap);
  return !!w && !ipInWriteScope(w, owners, ip, claimed);
};
const WRITE_DENIED_MSG = '조회 전용 범위 — 이 vCenter 는 수정 권한이 없습니다.';
/**
 * v2.630 AUTHZ2630-01: IP override 쓰기 판정 — 단건 PUT 과 일괄(bulk)이 **같은 함수**를 쓴다.
 * ① 기존 레코드가 있으면 그 기존 claim 으로 먼저 접근 판정(범위 밖 vCenter 가 claim 한 예약을 본문 claim 하나로 탈취 금지)
 * ② 새 claim(본문 → 없으면 기존)도 범위 안 ③ 쓰기 범위(writeVcenters)는 기존·새 claim 둘 다.
 * v2.771(점검 R6-F2-2 — 재현): `bodyClaim` 은 **본문에 claimedVcenterId 키가 있으면 그 값**(빈 값 포함), 없으면 undefined 다.
 *   예전에는 `bodyClaim || prevClaim` 이라 빈 값('')이 기존 claim 으로 판정돼 통과하고, 저장(overrides.clean — `!== undefined`)은 ''
 *   를 그대로 써서 범위 계정이 만들 수 없게 막아 둔 **전역(미귀속) 예약**이 생겼다(만든 본인도 404). 이제 저장과 같은 규칙으로
 *   '키가 있으면 새 claim' 이다 — 소유 VM 없는 IP 의 claim 을 비우는 것은 범위 계정에 거부된다(전체 범위 계정은 불변).
 * 반환: null(허용) | { status:404|403 }
 */
function ipOverrideWriteVerdict(req, snap, allowed, owners, ip, bodyClaim) {
  const existing = getOverride(ip);
  const prevClaim = existing?.claimedVcenterId || '';
  if (allowed && existing && !ipInWriteScope(allowed, owners, ip, prevClaim)) return { status: 404 };
  // 저장(overrides.clean)과 같은 정규화 — 키가 있으면 null·'' 도 '귀속 지움' 이다.
  const claimed = bodyClaim === undefined ? prevClaim : String(bodyClaim || '').trim().slice(0, 120);
  if (allowed && !ipInWriteScope(allowed, owners, ip, claimed)) return { status: 404 };
  // 기존 레코드가 없으면 '기존 claim' 판정은 뜻이 없다(빈 claim 은 소유 VM 없는 IP 에서 항상 거부 — 새 예약이 막혔다).
  if ((existing && writeScopeDenied(req, snap, owners, ip, prevClaim)) || writeScopeDenied(req, snap, owners, ip, claimed)) return { status: 403 };
  return null;
}

/**
 * v2.740(감사 F-06 — 재현): 라우트의 원장 — 결과는 `buildIpamRows` 와 같고(같은 생성기·같은 세대 키), 캐시에 없으면 **양보하며** 만든다.
 *   입력 지문 생략(v2.619)으로 store 가 원장을 만들지 않은 세대의 첫 요청이 동기 재구성으로 포탈을 멈추던 것(합성 VM 4만: 검색 1건
 *   260~400ms · 시트 250~500ms 정지). 계산이 끝나기 전에 새 스냅샷이 게시되면 그 결과는 캐시에 넣지 않는다(옛 세대가 새 세대를 밀어내지 않게).
 *   세대 키를 입력 지문 키로 바꾸지 않은 이유는 ledger.js buildIpamRowsShared 머리말(행의 owner·예약 만료 판정이 지문 밖이다).
 */
function routeLedger(snap, vcenterId, allowed) {
  return buildIpamRowsShared(snap, vcenterId, allowed, { shouldCache: () => store.get() === snap });
}

/**
 * v2.744(회귀 검토 GG-R3): 목록·시트 응답의 **호스트 행** 소유 자원 본문(스냅샷 호스트 객체 통째)을 싣지 않는다.
 *   예전 다이어트(v2.253)는 '호스트 행은 작다' 를 전제로 VM 만 줄였는데, VC-01 로 FQDN 호스트 전부가 행이 되어
 *   ① 응답이 약 31% 커졌고(운영 규모 목 데이터 실측) ② `/hosts` 가 403 인 역할(tools 만 있고 inv.hosts 없음)에게도
 *   호스트 전체 객체(hcfg 보안 구성·NIC MAC·HBA·serviceTag)가 나갔다. 화면은 행의 ownerName·hostName·cluster·guestOS·
 *   vcenterId 만 쓰고(IpamCore·IpmsMatches — grep 확인), 상세는 클릭 때 `/hosts`(inv.hosts 게이트)로 1건만 가져온다.
 *   `ownerId`(호스트 id)는 그 지연 조회가 같은 이름 호스트를 헷갈리지 않게 싣는다. 원장 캐시는 공유 객체라 새 객체를 만든다.
 */
function slimHostRow(r) {
  if (r?.ownerType !== 'host' || !r.owner) return r;
  return { ...r, owner: undefined, hasOwner: true, ownerId: String(r.owner.id || ''), ownerName: r.ownerName || String(r.owner.name || '') };
}
/**
 * v2.744(리드 후속 RY): 목록·시트가 같은 다이어트를 쓴다 — VM 행은 v2.253 모양(`hasOwner` 만, 상세는 `/vms/lookup` — inv.vms 게이트),
 *   호스트 행은 slimHostRow. 예전에는 시트 라우트가 호스트만 줄여 **VM 칸에 스냅샷 VM 객체 통째**(uuid·MAC·디스크 경로·사용자 지정 속성 …)를
 *   실었고, `/vms` 가 403 인 역할(tools 만 있고 inv.vms 없음)에게도 나갔다(v2.536 inv.* 우회 계열 — 재현). 화면은 시트 VM 칸의 owner 를
 *   IP 사용 이력 창에서만 쓰고 그 창은 owner 가 없으면 이미 지연 조회한다(IpamCore needsLookup) — 화면 변경 없이 같은 경로를 탄다.
 */
export function slimOwnerRow(r) {
  return r?.ownerType === 'vm' && r.owner ? { ...r, owner: undefined, hasOwner: true } : slimHostRow(r);
}

/**
 * v2.771(점검 R6-F2-4 — 재현): 범위 계정(조회 또는 쓰기 범위가 있는 계정)이 만드는 대역 정책의 크기 상한.
 *   `isCoveredByAnyPolicy`(v2.287 — 귀속 무시)는 정책을 함대 전체의 '관리 IP' 판정에 쓰므로, vc-a 귀속 10.0.0.0/8 정책 하나가
 *   10/8 의 모든 스캔 결과·이력을 보존기간 정리에서 빼 버렸다(전 법인 영향). 귀속 무시 설계는 그대로 두고(전역 정책 동작 회귀 위험)
 *   범위 계정의 정책을 /16(65,536개) 이하로 묶는다. 전체 범위 계정은 불변. 크기는 specToRange 의 것(CIDR 은 네트워크·브로드캐스트 제외).
 */
export const SCOPED_POLICY_MAX_SIZE = 65_536;
export function scopedPolicySpecIssue(spec, scoped) {
  if (!scoped) return null;
  const r = specToRange(String(spec ?? '').trim());
  if (!r) return null; // 문법 오류는 setPolicy 가 같은 문구로 거부한다
  return r.size > SCOPED_POLICY_MAX_SIZE
    ? `범위 제한 계정의 대역 정책은 /16(${SCOPED_POLICY_MAX_SIZE.toLocaleString('en-US')}개) 이하만 만들 수 있습니다(현재 ${r.size.toLocaleString('en-US')}개) — 더 넓은 대역은 전체 범위 관리자에게 요청하세요.`
    : null;
}

export function registerIpamExport(api) {

// Per-center IP ledger (IP 관리대장): every IPv4 collected from vCenter (VM
// guest IPs, multi-homed NICs, and hosts registered by management IP), grouped
// by center, with the owning entity embedded so the UI can show details on click.
// 응답 다이어트(v2.253): VM 행의 owner(스냅샷 VM 객체 통째 — 행당 수 KB)가 응답을 수십 MB 로
// 만들어 JSON.stringify + SHA-1(ETag)이 요청마다 이벤트 루프를 세웠다. 목록에선 hasOwner
// 플래그만 내리고, 상세 팝업은 /vms/lookup?ip= 로 클릭 시 1건만 가져온다(프론트 지연 조회).
// 호스트 행도 v2.744(GG-R3)부터 같은 방식(slimHostRow) — 스캔 행은 owner 가 없다. buildIpamRows 결과는 캐시 공유 객체라 여기서 변형하지 않는다.
/**
 * v2.582 TUNE-1: 이 응답은 운영 규모(33 vCenter · 6,004 VM 목)에서 **5.3MB** 이고, 예전에는 요청마다
 * rows 복사 → JSON 직렬화 → SHA-1(ETag) → gzip 을 다시 했다(in-process p50 71ms — 다른 폴링 라우트는
 * 전부 ≤1ms). 304 도 본문을 다 만든 뒤에야 판정해 33ms 였다. memoJson 은 같은 세대·같은 범위·같은 URL 이면
 * 직렬화·해시·압축을 재사용하고 If-None-Match 는 키 ETag 로 본문 없이 304 다. 캐시 키에는 스냅샷 세대 외에
 * **범위(scopeKey)** 와 **원장 리비전(ipamRevKey — 주석·override·정책·스캔·설정)** 이 들어간다 — 후자가 없으면
 * 주석을 저장한 직후 TTL 동안 옛 응답이 나간다.
 *  ?q= : IP 부분 문자열 필터(v2.582 TUNE-2). IPMS 검색(IpmsMatches)이 검색어마다 전량을 받아 브라우저에서
 *  거르던 것을 서버가 거른다 — 응답이 5.3MB 에서 수 KB 가 된다. 상한(2,000행)은 밝힌다(`truncated`).
 */
api.get('/tools/ipam', requirePerm('tools'), (req, res) => memoJson(req, res, 'tools-ipam', async (snap) => {
  const data = await routeLedger(snap, req.query.vcenterId, scopedVcenterIds(req.user, snap)); // v2.740 F-06: 양보판
  let rows = data.rows.map(slimOwnerRow);
  const q = String(req.query.q || '').trim().toLowerCase();
  let truncated = false; let matched = null;
  if (q) {
    const lim = Math.max(1, Math.min(10_000, Number(req.query.limit) || 2_000));
    const hit = rows.filter((row) => String(row.ip || '').toLowerCase().includes(q));
    matched = hit.length;
    if (hit.length > lim) { truncated = true; rows = hit.slice(0, lim); } else rows = hit;
  }
  // v2.631(감사 R2631-02): 예약 만료일을 화면이 '포탈 오프셋 기준 그 날' 로 되읽을 수 있게 오프셋을 싣는다(브라우저 시간대가 아니다).
  const manageLoadError = manageLoadMarker();   // 62: 예약 · 메모를 못 읽은 동안 원장에 그 칸이 비어 보이는 이유
  return { ...data, rows, tzOffsetMin: DAY_OFFSET_MIN, ...(q ? { q, matched, truncated } : {}), ...(manageLoadError ? { manageLoadError } : {}) };
}, { extraKey: `${scopeKey(req.user, store.get())}|${ipamRevKey()}|d${currentScanDatacenters(store.get().vcenters).sig}` })); // v2.638: 스캔 행 데이터센터 귀속이 바뀌면 캐시를 버린다 · 62: 예약 · 메모 읽기 오류 구간의 경계는 원장 리비전(a · o)이 바뀐다 // v2.638: 스캔 행 데이터센터 귀속이 바뀌면 캐시를 버린다
// IPAM 추천 기능 30선 — 유명 IPAM 솔루션 대표 기능을 수집 데이터로 계산.
/**
 * v3.135(시안 ① 현황 '법인별' 표): 법인(DataCenter) → vCenter 묶음. 숫자는 웹이 대장 행 · 대역 목록에서 센다(판정은 새로 만들지 않는다 — 여기는 묶음만).
 *   범위 계정은 자기 vCenter 가 든 법인만, 그 안의 vCenter 도 범위 안 것만. 스캔 에이전트 → 법인(agents)은 스캔 일정과 같은 게이트(관리자 · 전체 범위)일 때만 싣는다
 *   (에이전트 이름 · 귀속은 전 법인 데이터 — /admin/ipam/scan/schedule 과 같은 판정). 법인 목록을 못 읽었으면 빈 표 대신 503.
 */
api.get('/tools/ipam/corps', requirePerm('tools'), (req, res) => {
  const snap = store.get();
  const allowed = scopedVcenterIds(req.user, snap);
  if (datacentersLoadError()) return res.status(503).json({ error: '법인 목록(datacenters.json)을 읽지 못했습니다 — 법인별 표를 그릴 수 없습니다', code: 'datacentersUnreadable', settingsUnreadable: true });
  const vcIds = (snap.vcenters || []).map((v) => String(v.id)).filter((id) => !allowed || allowed.has(id));
  const dcOf = new Map(vcIds.map((id) => [id, datacenterOfVcenter(id)]));
  const choices = datacenterChoices();
  // 반증 D1: 법인 id 는 대소문자를 가리지 않는다(손으로 고친 대문자 id · 옛 소문자 할당 — store sameCorp 와 같은 기준)
  const corps = choices.map((d) => ({ id: d.id, name: d.name, vcenterIds: vcIds.filter((id) => sameCorp(dcOf.get(id), d.id)) }))
    .filter((c) => !allowed || c.vcenterIds.length > 0);
  const unassigned = vcIds.filter((id) => !choices.some((d) => sameCorp(dcOf.get(id), d.id)));
  let agents;
  if (!allowed && isAdminDetailUser(req.user)) {
    const list = listScanAgents();
    if (!list.some((a) => a.name === SCAN_LOCAL)) list.unshift({ name: SCAN_LOCAL });
    agents = list.map((a) => { let dc = ''; try { dc = scanDatacenterOf(a.name, snap.vcenters)?.datacenterId || ''; } catch { /* 귀속 모름 */ } return { name: a.name, datacenterId: dc }; });
  }
  res.json({ ok: true, corps, unassigned, ...(agents ? { agents } : {}) });
});
api.get('/tools/ipam/insights', requirePerm('tools'), async (req, res) => {
  const snap = store.get();
  const allowed = scopedVcenterIds(req.user, snap);
  await routeLedger(snap, req.query.vcenterId || '', allowed); // v2.740 F-06: 원장을 양보판으로 먼저 데운다(아래 집계가 캐시를 쓴다)
  res.json(buildIpamInsights(snap, req.query.vcenterId || '', allowed));
});

// Per-/24 subnet ledger (Excel-style): subnet list, one subnet's rows, or full .xlsx.
// v2.733(C6-01): V4·관제 콘솔이 60초마다 부른다 — 스냅샷 세대가 아니라 원장 입력 지문으로 기억해(ledger.js listSubnets)
//   입력이 그대로인 폴링은 원장 재구성·/24 시트 조립을 하지 않는다(결과는 같다).
api.get('/tools/ipam/subnets', requirePerm('tools'), (req, res) => {
  const snap = store.get();
  // v3.5.0: 대역 용도 · 설명(subnetNotes)을 붙인다 — 목록에 보이는 대역(범위 안)의 것만 실리므로 범위 계정에 남의 대역 이름이 새지 않는다.
  res.json({ subnets: withSubnetNotes(listSubnets(snap, req.query.vcenterId, scopedVcenterIds(req.user, snap), { inputSig: ledgerInputSignatureOf(snap) })) });
});
// v3.5.0(재설계 묶음 나): 대역 용도 · 설명 저장 — 운영자 이상 + 전체 범위(한 /24 를 두 vCenter 가 나눠 쓸 수 있어 범위 계정은 쓰지 못한다).
api.put('/tools/ipam/subnet-note', canWrite, requirePerm('tools'), (req, res) => {
  // 전체 점검 7회차 반증 R-4: 전 법인 공용 데이터라 조회 ∧ 쓰기 전체만(쓰기 범위를 줄인 계정이 남의 대역 이름을 바꿨다) — 판정이 던지면 거부
  const denied = subnetNoteWriteDenied(isFullReadWriteScope(req.user, store.get()) ? null : new Set());
  if (denied) return res.status(403).json({ error: denied });
  const b = req.body || {};
  // 165회차(163 반증 — 재현): ① 옆 칸 purpose · desc 가 객체면 여전히 500('write-failed' — 쓰기 실패가 아니다)이었다 ② 163 의 base 검사가 위 범위 판정(403)보다 앞이라
  //   범위 계정이 403 대신 400(칸 이름)을 받았다 — 세 칸을 범위 판정 뒤 · 저장 앞에서 함께 본다.
  if (rejectNonText(res, b, ['base', 'purpose', 'desc'])) return undefined;
  let r;
  try { r = setSubnetNote(b.base, { purpose: b.purpose, desc: b.desc }, req.user?.username); }
  catch (e) { return res.status(500).json({ error: `저장하지 못했습니다: ${e?.code || 'write-failed'}` }); }
  if (!r.ok) return res.status(r.code === 'settings-unreadable' ? 409 : 400).json({ error: r.reason, ...(r.code ? { code: r.code } : {}) });   // 60회차 F2: 파일을 못 읽은 동안은 409
  logAudit({ user: req.user?.username, action: '대역 용도 저장', target: `대역 ${b.base}`, detail: JSON.stringify(r.note || {}).slice(0, 600) });
  res.json({ ok: true, note: r.note });
});
api.get('/tools/ipam/sheet', requirePerm('tools'), async (req, res) => {
  const snap = store.get();
  const allowed = scopedVcenterIds(req.user, snap);
  const ledger = await routeLedger(snap, req.query.vcenterId, allowed); // v2.740 F-06: 양보판 원장을 시트에 넘긴다(지금 입력의 것일 때만 쓰인다)
  const sheets = buildSubnetSheets(snap, { vcenterId: req.query.vcenterId, onlyBase: req.query.base, allowed, ledger, cache: store.get() === snap });
  const sheet = sheets[0];
  // v2.744(회귀 검토 GG-R3 · 리드 후속 RY): 시트의 호스트·VM 칸도 목록과 같이 줄인다(시트 객체는 캐시 공유 — 새 객체). slimOwnerRow 머리말.
  res.json(sheet ? { ...sheet, rows: (sheet.rows || []).map(slimOwnerRow) } : { subnet: '', rows: [] });
});

// Per-IP usage history (scan-derived online/offline transitions over time).
api.get('/tools/ipam/history', requirePerm('tools'), (req, res) => {
  // 스캔 이력은 vCenter 귀속이 없어 scope 판정 불가 → 범위 제한 계정에는 노출하지 않는다
  // (ledger.js 스캔 행 차단·deep-search scanItems 미노출과 같은 정책. 임의 IP 프로빙 차단).
  if (scopedVcenterIds(req.user, store.get())) return res.json({ ip: req.query.ip, history: null, scan: null });
  // v2.991: 그 IP 의 스캔 결과(방식별 호스트명 · 확인 시각 · 연속 무응답 · NetBIOS 그룹/MAC) — IP 상세 창의 '호스트명' 묶음. 같은 게이트(범위 계정 null).
  const ip = String(req.query.ip || '');
  res.json({ ip: req.query.ip, history: getIpHistory(ip), scan: scanDetailOf(ip) });
});

// vCenter별 등록 스캔 대역 목록(+vCenter 이름·IP 수 추정).
api.get('/tools/ipam/vc-ranges', requirePerm('tools'), (req, res) => {
  const snap = store.get();
  const allowed = scopedVcenterIds(req.user, snap);   // 범위 밖 vCenter id·name 열거 차단
  const vcName = {};
  for (const vc of snap.vcenters || []) vcName[vc.id] = vc.name;
  const list = listVcRanges().filter((e) => !allowed || allowed.has(e.vcenterId)).map((e) => {
    // v2.639: 판정이 하나로 엄격해져(rangeSyntax) 예전에 저장된 줄(예: `10.0.0.250-300`)이 이제 스캔되지 않을 수 있다 —
    //   rangeSize 0 으로 조용히 빠지지 않게 `invalid:[{value,reason}]` 로 밝힌다(설정 화면의 invalidSaved 와 같은 뜻).
    const invalid = [];
    for (const s of e.ranges || []) { const r = checkRangeSpec(s, { reversed: 'error' }); if (!r.ok) invalid.push({ value: String(s).slice(0, 80), reason: r.reason }); }
    return {
      ...e, vcenterName: vcName[e.vcenterId] || e.vcenterId,
      ipCount: (e.ranges || []).reduce((a, s) => a + rangeSize(s), 0),
      ...(invalid.length ? { invalid } : {}),
    };
  });
  // 등록 안 된 vCenter도 선택할 수 있게 (허용 범위 내) vCenter 목록을 함께 내려준다.
  const le = loadMarkerOf(vcRangesLoadError());   // 62: 손상 · 읽기 오류 중 빈 목록이 '등록 없음' 으로 보이지 않게
  res.json({ ranges: list, vcenters: (snap.vcenters || []).filter((v) => !allowed || allowed.has(v.id)).map((v) => ({ id: v.id, name: v.name })), ...(le ? { loadError: le } : {}) });
});

// 스캔 대역 목록 CSV 내보내기 — JSON 라우트(/tools/ipam/vc-ranges)와 같은 scope 교집합.
// vCenter 는 표시명으로 내보낸다(가져오기가 이름/ID 둘 다 해석). 재가져오기 가능한 형식.
api.get('/tools/ipam/vc-ranges.csv', csvPerm, requirePerm('tools'), (req, res) => {
  const snap = store.get();
  const allowed = scopedVcenterIds(req.user, snap);
  const vcName = {};
  for (const vc of snap.vcenters || []) vcName[vc.id] = vc.name;
  { const le = vcRangesLoadError(); if (le) return res.status(409).json({ ok: false, code: 'settings-unreadable', reason: 'vCenter 별 스캔 대역 파일(ipam-vcenter-ranges.json)을 읽지 못한 상태라 내보내지 않았습니다(빈 파일을 온전한 내보내기로 받지 않게) — 서비스 점검에서 확인하세요.', loadError: loadMarkerOf(le) }); }   // 62
  const list = listVcRanges().filter((e) => !allowed || allowed.has(e.vcenterId));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="ipam-vc-ranges-${todayStamp()}.csv"`);
  res.send(vcRangesToCsv(list, (id) => vcName[id] || id));
});

// 네트워크 맵 — 대역(/24) 선택 시 OS별·시간대별 사용/미사용 격자.
api.get('/tools/ipam/netmap', requirePerm('tools'), async (req, res) => {
  const snap = store.get();
  const allowed = scopedVcenterIds(req.user, snap);
  await routeLedger(snap, req.query.vcenterId || '', allowed); // v2.740 F-06: 원장을 양보판으로 먼저 데운다(netmap 이 같은 키로 읽는다)
  res.json(buildNetmap(snap, {
    vcenterId: req.query.vcenterId || '', base: req.query.base || '',
    days: req.query.days, buckets: req.query.buckets, allowed,
  }));
});

// 스캔 결과를 '첨부파일'처럼 내려받기(CSV). 현재 결과 + 이력(상태/최초관측) 조인.
api.get('/tools/ipam/scan-report.csv', csvPerm, requirePerm('tools'), (req, res) => {
  // v2.991: 뒤에 호스트명 확인 열을 덧붙인다(앞 열 순서는 그대로 — 열 위치로 읽는 외부 도구가 깨지지 않게).
  // v2.999: mac 은 표시 MAC(스캐너 이웃 표 ARP > NetBIOS 가 답한 MAC — 예전에는 NetBIOS 뿐) · 뒤에 mac_src(arp|netbios) · mac_vendor 를 덧붙인다.
  // v3.2.0: 뒤에 dns_forward(역DNS 이름의 정방향 확인 — match · other · none · 빈칸 = 확인 못 함 · 묻지 않음) · dns_forward_addrs(other 의 주소 — 공백 구분)를 덧붙인다.
  const head = 'ip,hostname,status,open_ports,services,first_seen,last_seen,agent,hostname_source,name_dns,name_mdns,name_netbios,netbios_group,mac,mac_src,mac_vendor,dns_forward,dns_forward_addrs';
  // 스캔 결과 전량(전 사이트 IP/포트/서비스/수집엣지)은 vCenter 귀속이 없어 scope 판정 불가 →
  // 범위 제한 계정에는 헤더만 반환한다(ledger.js 스캔 행 차단과 일관 — 이 경로로 새면 하드닝 무의미).
  if (scopedVcenterIds(req.user, store.get())) {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="ip-scan-report-${todayStamp()}.csv"`);
    return res.send(`${head}\n`);
  }
  const histMap = getIpHistoryMap();
  const rows = scanResultList();
  const esc = csvCell; // v2.743(INJPKG-05): 공용 칸 이스케이프(수식 가드 + 단독 CR 도 따옴표) — 손으로 쓴 사본은 CR 을 빠뜨렸다
  const iso = (t) => (t ? new Date(t).toISOString() : '');
  const lines = rows.map((r) => {
    const h = histMap[r.ip] || {};
    const nm = r.names || {};
    const em = entryMac(r);
    return [r.ip, r.hostname || '', h.status || '', (r.openPorts || []).join(' '), (r.services || []).join(' '),
      iso(h.firstSeen), iso(r.lastSeen || h.lastSeen), r.agent || '',
      displayName(nm).src, nm.dns?.v || '', nm.mdns?.v || '', nm.netbios?.v || '', r.nbGroup || '', em.mac, em.src || '', (em.mac && macInfo(em.mac)?.vendor) || '',
      r.dnsFwd && r.dnsFwd.v !== 'unknown' ? r.dnsFwd.v : '', (r.dnsFwd?.addrs || []).join(' ')].map(esc).join(',');
  });
  const csv = `${head}\n${lines.join('\n')}\n`;
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="ip-scan-report-${todayStamp()}.csv"`);
  res.send(csv);
});

// Per-IP user annotation (custom memo + tags), separate from vCenter notes.
api.get('/tools/ipam/annotation', requirePerm('tools'), (req, res) => {
  const ip = req.query.ip;
  const snap = store.get();
  const allowed = scopedVcenterIds(req.user, snap);
  // annotation(메모/태그)은 vCenter 귀속이 없지만, 범위 제한 계정이 IP 프로빙으로 전 함대 운영자
  // 메모를 수집하지 못하게 쓰기 경로와 같은 소유권 게이트를 건다(GET /ip/:ip 와 동일 정책).
  if (allowed && !ipInWriteScope(allowed, ipVcenterOwners(snap), ip, getOverride(ip)?.claimedVcenterId || '')) {
    return res.json({ ip, annotation: null });
  }
  const le = annotationsLoadMarker();   // 62: 못 읽은 동안 '메모 없음' 으로 보이지 않게
  res.json({ ip, annotation: getAnnotation(ip), ...(le ? { loadError: le } : {}) });
});
api.put('/tools/ipam/annotation', canWrite, requirePerm('tools'), textFields('ip'), (req, res) => {
  const { ip, memo, tags } = req.body || {};
  const snap = store.get();
  const allowed = scopedVcenterIds(req.user, snap);
  const owners = ipVcenterOwners(snap);
  const claimed = getOverride(ip)?.claimedVcenterId || '';
  if (allowed && !ipInWriteScope(allowed, owners, ip, claimed)) {
    return res.status(404).json({ ok: false, reason: '범위 밖 IP 입니다.' });
  }
  if (writeScopeDenied(req, snap, owners, ip, claimed)) return res.status(403).json({ ok: false, reason: WRITE_DENIED_MSG });
  // 165회차(163 반증 — 재현): 옆 칸 memo · tags 가 객체면 setAnnotation 의 String() 이 던져 500 이었다 — 범위 판정(404 · 403) 뒤 · 저장 앞에서 400(tags 는 글자 또는 목록 — 목록은 그대로 받는다)
  if (rejectNonText(res, { memo, tags: Array.isArray(tags) ? undefined : tags }, ['memo', 'tags'])) return undefined;
  const r = setAnnotation(ip, { memo, tags }, req.user);
  res.status(writeStatus(r)).json(r);   // 60/62: 파일을 못 읽은 동안은 409
});

// ---- IP 수동 관리(override) — vCenter/스캔 자동발견과 별개의 운영자 관리상태 -------------
// 선택지(상태/디바이스종류)와 현재 관리 요약을 함께 내려준다(프론트 폼 구성용).
api.get('/tools/ipam/manage-meta', requirePerm('tools'), (req, res) => {
  // 요약(정책·override)을 범위 제한 계정에는 스코프해 집계 — policiesSummary 는 byVcenter 로 타
  // vCenter id 를, overridesSummary 는 함대 전체 override 규모를 흘리므로 둘 다 스코프(대칭).
  const snap = store.get();
  const allowed = scopedVcenterIds(req.user, snap);
  const polList = allowed ? getPolicies().filter((p) => p.claimedVcenterId && allowed.has(p.claimedVcenterId)) : null;
  const owners = allowed ? ipVcenterOwners(snap) : null;
  const ovInclude = allowed ? (ip, rec) => ipInWriteScope(allowed, owners, ip, rec?.claimedVcenterId || '') : null;
  res.json({ statuses: STATUSES, deviceTypes: DEVICE_TYPES, summary: overridesSummary(ovInclude),
    policyStatuses: POLICY_STATUSES, policiesSummary: policiesSummary(polList), tzOffsetMin: DAY_OFFSET_MIN, ...manageLoadField() });   // 62: 표지
});
// 한 IP의 override 조회.
api.get('/tools/ipam/ip/:ip', requirePerm('tools'), (req, res) => {
  const snap = store.get();
  const allowed = scopedVcenterIds(req.user, snap);
  const ov = getOverride(req.params.ip);
  // 범위 밖 IP 의 override(담당자·라벨·예약·claimedVcenterId 등)를 범위 제한 계정에 노출하지 않는다
  // (쓰기 경로·policies/ip GET 과 동일 경계 — 형제 read 로 우회되던 갭).
  if (allowed && !ipInWriteScope(allowed, ipVcenterOwners(snap), req.params.ip, ov?.claimedVcenterId || '')) {
    return res.status(404).json({ ip: req.params.ip, override: null });
  }
  // v2.631(감사 R2631-02): 폼이 만료 '날짜' 를 되읽을 값을 서버가 준다(저장값은 다음 날 00:00 이라 slice(0,10) 은 오프셋에 따라 하루 밀린다).
  const le = overridesLoadMarker();   // 62: 못 읽은 동안 '예약 없음' 으로 보이지 않게
  res.json({ ip: req.params.ip, override: ov, reservedUntilDay: ov?.reservedUntil ? reservedUntilDay(ov.reservedUntil) : '', tzOffsetMin: DAY_OFFSET_MIN, ...(le ? { loadError: le } : {}) });
});
// 한 IP의 override 생성/수정(부분). 변경은 운영자/관리자만.
api.put('/tools/ipam/ip/:ip', canWrite, requirePerm('tools'), (req, res) => {
  if (req.body?.claimedVcenterId && !isKnownVcenter(req.body.claimedVcenterId)) return res.status(400).json({ ok: false, reason: '알 수 없는 vCenter입니다.' });
  const snap = store.get();
  const allowed = scopedVcenterIds(req.user, snap);
  const owners = ipVcenterOwners(snap);
  // ①②③ 판정은 ipOverrideWriteVerdict 하나(일괄 적용과 같은 함수 — v2.630 AUTHZ2630-01).
  // v2.771(R6-F2-2): 키가 없으면 undefined(기존 claim 유지), 있으면 빈 값도 새 claim — setOverride 가 저장하는 것과 같은 값으로 판정한다.
  const v = ipOverrideWriteVerdict(req, snap, allowed, owners, req.params.ip, req.body && typeof req.body === 'object' ? req.body.claimedVcenterId : undefined);
  if (v?.status === 404) return res.status(404).json({ ok: false, reason: '범위 밖 IP 입니다.' });
  if (v?.status === 403) return res.status(403).json({ ok: false, reason: WRITE_DENIED_MSG });
  const r = setOverride(req.params.ip, req.body || {}, req.user);
  if (r.ok) logAudit({ user: req.user?.username, action: 'IP 관리상태 저장', target: `IP ${req.params.ip}`, detail: JSON.stringify(r.override || {}).slice(0, 500) });
  res.status(writeStatus(r)).json(r);   // 60/62: 파일을 못 읽은 동안은 409(삭제 · CSV 와 같은 코드)
});
// 한 IP의 override 삭제(자동발견 상태로 되돌림).
api.delete('/tools/ipam/ip/:ip', canWrite, requirePerm('tools'), (req, res) => {
  const snap = store.get();
  const allowed = scopedVcenterIds(req.user, snap);
  const owners = ipVcenterOwners(snap);
  const claimed = getOverride(req.params.ip)?.claimedVcenterId || '';
  if (allowed && !ipInWriteScope(allowed, owners, req.params.ip, claimed)) {
    return res.status(404).json({ ok: false, reason: '범위 밖 IP 입니다.' });
  }
  if (writeScopeDenied(req, snap, owners, req.params.ip, claimed)) return res.status(403).json({ ok: false, reason: WRITE_DENIED_MSG });
  const r = clearOverride(req.params.ip);
  if (!r.ok) return res.status(409).json(r);   // 25회차 F-4: 파일을 못 읽은 동안
  logAudit({ user: req.user?.username, action: 'IP 관리상태 삭제', target: `IP ${req.params.ip}` });
  res.json(r);
});
// 여러 IP 일괄 관리(예: 한 대역 전체를 'reserved'로). body: { ips:[...], ...fields }.
// 165회차(163 반증 — 재현): 163 의 '수정 전 500 표' 에 있던 자리인데 고쳐지지 않았다(ips 객체 → splitBatchIps 의 String() 이 던짐). ips 는 글자 또는 목록 — 화면은 목록을 보낸다.
api.post('/tools/ipam/bulk', canWrite, requirePerm('tools'), listOrText('ips'), (req, res) => {
  const { ips, ...fields } = req.body || {};
  if (fields.claimedVcenterId && !isKnownVcenter(fields.claimedVcenterId)) return res.status(400).json({ ok: false, reason: '알 수 없는 vCenter입니다.' });
  const snap = store.get();
  const allowed = scopedVcenterIds(req.user, snap);
  const allowedW = writeScopedVcenterIds(req.user, snap);
  // v2.630 AUTHZ2630-01: 단건 PUT 과 같은 판정(기존 claim 먼저) — 예전엔 본문 claim 만 봐서 범위 밖 vCenter 가
  //   claim 한(소유 VM 없는) 예약을 본문 claim 하나로 덮어써 탈취할 수 있었다. 문자열 ips 도 같은 목록으로 검사한다.
  // v2.744(감사 WEB-02): 대상 목록은 setOverrideBatch 와 같은 판정(overrides.splitBatchIps) — 무효 토큰을 조용히 버리지 않는다.
  const split = splitBatchIps(ips);
  // 판정 루프 전에 개수 상한(setOverrideBatch 의 MAX_BATCH 와 같은 값 — 중복 포함 원문 기준으로 먼저 자른다).
  if (split.tokens.length > 10_000) return res.status(400).json({ ok: false, reason: '한 번에 10000개까지만 일괄 적용할 수 있습니다.' });
  // 무효 토큰이 하나라도 있으면 범위 판정보다 먼저 400 + 목록 — 단건 PUT 이 같은 값을 400 으로 거부하는 것과 같은 판정이고, 일부만 적용하지 않는다.
  const bad = invalidBatchResult(split.invalid);
  if (bad) return res.status(400).json(bad);
  const list = split.ips;
  if (allowed || allowedW) {
    const owners = ipVcenterOwners(snap);   // 라우트당 1회(O(N_vm)) — IP별 재스캔 금지(CLAUDE.md O(N))
    const claimed = fields.claimedVcenterId; // v2.771(R6-F2-2): 키가 없으면 undefined(기존 claim 유지) — 빈 값은 '귀속 지움' 으로 판정
    for (const ip of list) {
      const v = ipOverrideWriteVerdict(req, snap, allowed, owners, ip, claimed);
      if (v?.status === 404) return res.status(403).json({ ok: false, reason: `범위 밖 IP 가 포함됐습니다(${ip}). 전체를 적용하지 않았습니다.` });
      if (v?.status === 403) return res.status(403).json({ ok: false, reason: `수정 권한이 없는 vCenter 의 IP 가 포함됐습니다(${ip}). 전체를 적용하지 않았습니다.` });
    }
  }
  // 165회차(163 반증 — 재현): 옆 칸(관리상태 · 소유자 · 메모 …)이 객체면 overrides.clean 의 String() 이 던져 500 이었다 — 범위 판정 뒤 · 저장 앞에서 400
  if (rejectNonText(res, fields, ['status', 'owner', 'label', 'purpose', 'requester', 'assigner', 'deviceType', 'hostnameOverride', 'note', 'reservedUntil'])) return undefined;
  const r = setOverrideBatch(list, fields, req.user, { rejectInvalid: true });
  if (r.ok) logAudit({ user: req.user?.username, action: 'IP 관리상태 일괄 적용', target: `${r.changed}개 IP`, detail: JSON.stringify(fields).slice(0, 500) });
  res.status(writeStatus(r)).json(r);   // 60/62: 409
});

// ---- 대역(subnet/range) 단위 정책 — IP override와 평행. 대역 기본 관리상태를 한 항목으로. -------
// 정책 목록 + 요약 + 상태 enum.
api.get('/tools/ipam/policies', requirePerm('tools'), (req, res) => {
  // 범위 제한 계정에는 자기 vCenter 에 귀속된 정책만(전역 정책·타 vCenter 정책 id·claimedVcenterId 미노출).
  const allowed = scopedVcenterIds(req.user, store.get());
  let policies = getPolicies();
  if (allowed) policies = policies.filter((p) => p.claimedVcenterId && allowed.has(p.claimedVcenterId));
  // summary 도 스코프된 목록으로 재계산 — 전체로 계산하면 byVcenter 로 타 vCenter id·전역 정책 수가 샌다.
  res.json({ policies, summary: policiesSummary(allowed ? policies : null), statuses: POLICY_STATUSES, ...unreadMark(rangePoliciesWriteRefusal()) });   // 112회차: 못 읽은 동안 목록은 0건 — '정책 없음' 이 아니다
});
// 특정 IP에 무엇이 적용되는지 미리보기(정책 + override). 대역 입력 시 size 미리보기 겸용.
api.get('/tools/ipam/policies/ip/:ip', requirePerm('tools'), (req, res) => {
  const ip = req.params.ip;
  const n = ipToNum(ip);
  const snap = store.get();
  const allowed = scopedVcenterIds(req.user, snap);
  let applied = n == null ? null : findPolicy(n, req.query.vcenterId || '');
  let override = getOverride(ip);
  // 범위 밖 vCenter 에 귀속된 정책/override 는 범위 제한 계정에 노출하지 않는다.
  // override 는 형제 GET /ip/:ip 와 동일한 소유권 기반 검사 — claimedVcenterId 만 보면 빈 claimed 의
  // owner/label/note 가 새므로 ipInWriteScope(소유 vCenter + claimed)로 판정한다.
  if (allowed) {
    if (applied && !(applied.claimedVcenterId && allowed.has(applied.claimedVcenterId))) applied = null;
    if (override && !ipInWriteScope(allowed, ipVcenterOwners(snap), ip, override.claimedVcenterId || '')) override = null;
  }
  res.json({ ip, vcenterId: req.query.vcenterId || '', applied: applied || null, override, size: specToRange(ip)?.size ?? null });
});
// 대역 spec 미리보기(IP 개수) — 폼 입력 검증용(조회).
api.get('/tools/ipam/policies/preview', requirePerm('tools'), (req, res) => {
  const r = specToRange(String(req.query.spec || ''));
  res.json({ spec: req.query.spec || '', valid: !!r, size: r?.size ?? 0, lo: r?.lo ?? null, hi: r?.hi ?? null });
});
/** 165회차: 대역 정책 저장(rangePolicies.clean)이 String() · Number() 로 바꾸는 옆 칸 — 생성 · 수정이 함께 쓴다(spec · id 는 163 의 문지기가 본다 · claimedVcenterId 는 위 isKnownVcenter 가 거른다). */
const POLICY_TEXT_FIELDS = ['status', 'priority', 'owner', 'label', 'deviceType', 'note'];
// 정책 생성. body: { spec, status?, priority?, claimedVcenterId?, owner?, label?, deviceType?, note?, enabled? }.
api.post('/tools/ipam/policies', canWrite, requirePerm('tools'), textFields('id', 'spec'), (req, res) => {
  if (req.body?.claimedVcenterId && !isKnownVcenter(req.body.claimedVcenterId)) return res.status(400).json({ ok: false, reason: '알 수 없는 vCenter입니다.' });
  // 범위 제한 계정은 자기 vCenter 에 귀속된 정책만 만들 수 있다(전역 정책은 전 vCenter 뷰에 영향).
  const allowedP = scopedVcenterIds(req.user, store.get());
  if (allowedP && !(req.body?.claimedVcenterId && allowedP.has(req.body.claimedVcenterId))) {
    return res.status(403).json({ ok: false, reason: '범위 제한 계정은 자신의 vCenter 에 귀속된 정책만 만들 수 있습니다(전역 정책 불가).' });
  }
  // 쓰기 범위(writeVcenters, v2.369) — 수정 가능 vCenter 에 귀속된 정책만 생성 가능(전역 정책 불가).
  const allowedWc = writeScopedVcenterIds(req.user, store.get());
  if (allowedWc && !(req.body?.claimedVcenterId && allowedWc.has(req.body.claimedVcenterId))) {
    return res.status(403).json({ ok: false, reason: WRITE_DENIED_MSG });
  }
  {
    const bad = scopedPolicySpecIssue(req.body?.spec, allowedP || allowedWc);
    if (bad) return res.status(400).json({ ok: false, reason: bad });
  }
  { const no = rangePoliciesWriteRefusal(); if (no) return res.status(503).json(no); }   // 107회차: 설정 파일 읽기 오류 중에는 저장하지 않는다(사유를 화면까지)
  // 165회차(163 반증 — 재현): 옆 칸(상태 · 우선순위 · 소유자 · 이름 · 장치 종류 · 메모)이 객체면 rangePolicies.clean 의 String() · Number() 가 던져 500 이었다 — 범위 판정 뒤 · 저장 앞에서 400
  if (rejectNonText(res, req.body, POLICY_TEXT_FIELDS)) return undefined;
  const r = setPolicy(req.body || {}, req.user);
  if (r.ok) { logAudit({ user: req.user?.username, action: '대역정책 저장', target: `정책 ${r.policy.spec}`, detail: JSON.stringify(r.policy).slice(0, 800) }); try { store.syncLedger(); } catch { /* */ } }
  res.status(r.ok ? 200 : 400).json(r);
});
// 정책 수정(부분). :id.
api.put('/tools/ipam/policies/:id', canWrite, requirePerm('tools'), textFields('spec'), (req, res) => {
  if (req.body?.claimedVcenterId && !isKnownVcenter(req.body.claimedVcenterId)) return res.status(400).json({ ok: false, reason: '알 수 없는 vCenter입니다.' });
  // 범위 제한 계정: 기존 정책·변경 후 귀속 모두 자기 범위여야 한다(범위 밖 정책 탈취·전역화 차단).
  const allowedP = scopedVcenterIds(req.user, store.get());
  if (allowedP) {
    const ex = getPolicy(req.params.id);
    const eff = req.body?.claimedVcenterId ?? ex?.claimedVcenterId ?? '';
    if (!ex || !allowedP.has(ex.claimedVcenterId) || !allowedP.has(eff)) {
      return res.status(404).json({ ok: false, reason: '범위 밖 정책입니다.' });
    }
  }
  // 쓰기 범위(writeVcenters) — 기존 귀속·변경 후 귀속 모두 수정 가능 vCenter 여야 한다.
  {
    const allowedWc = writeScopedVcenterIds(req.user, store.get());
    if (allowedWc) {
      const ex = getPolicy(req.params.id);
      const eff = req.body?.claimedVcenterId ?? ex?.claimedVcenterId ?? '';
      if (ex && (!allowedWc.has(ex.claimedVcenterId || '') || !allowedWc.has(eff))) {
        return res.status(403).json({ ok: false, reason: WRITE_DENIED_MSG });
      }
    }
  }
  // v2.771(R6-F2-4): 대역을 바꿀 때만 크기 상한을 본다(대역을 그대로 두는 라벨·상태 수정은 막지 않는다 — 전체 계정이 만든 넓은 귀속 정책).
  if (String(req.body?.spec ?? '').trim()) {
    const st = store.get();
    const bad = scopedPolicySpecIssue(req.body.spec, scopedVcenterIds(req.user, st) || writeScopedVcenterIds(req.user, st));
    if (bad) return res.status(400).json({ ok: false, reason: bad });
  }
  { const no = rangePoliciesWriteRefusal(); if (no) return res.status(503).json(no); }   // 107회차: 설정 파일 읽기 오류 중에는 저장하지 않는다(사유를 화면까지)
  if (rejectNonText(res, req.body, POLICY_TEXT_FIELDS)) return undefined;   // 165회차: 생성(POST)과 같은 옆 칸 — 같은 clean 을 지난다
  const r = setPolicy({ ...(req.body || {}), id: req.params.id }, req.user);
  if (r.ok) { logAudit({ user: req.user?.username, action: '대역정책 수정', target: `정책 ${r.policy.spec}`, detail: JSON.stringify(r.policy).slice(0, 800) }); try { store.syncLedger(); } catch { /* */ } }
  res.status(r.ok ? 200 : 400).json(r);
});
// 정책 삭제. :id. (적용 IP는 자동발견 상태로 복귀)
api.delete('/tools/ipam/policies/:id', canWrite, requirePerm('tools'), (req, res) => {
  const pol = getPolicy(req.params.id);
  const allowedP = scopedVcenterIds(req.user, store.get());
  if (allowedP && !(pol && allowedP.has(pol.claimedVcenterId))) {
    return res.status(404).json({ ok: false, reason: '범위 밖 정책입니다.' });
  }
  // 쓰기 범위(writeVcenters) — 수정 가능 vCenter 에 귀속된 정책만 삭제 가능.
  const allowedWc = writeScopedVcenterIds(req.user, store.get());
  if (allowedWc && pol && !allowedWc.has(pol.claimedVcenterId || '')) {
    return res.status(403).json({ ok: false, reason: WRITE_DENIED_MSG });
  }
  { const no = rangePoliciesWriteRefusal(); if (no) return res.status(503).json(no); }   // 107회차: 설정 파일 읽기 오류 중에는 저장하지 않는다(사유를 화면까지)
  const r = deletePolicy(req.params.id);
  if (r.ok) { logAudit({ user: req.user?.username, action: '대역정책 삭제', target: `정책 ${pol?.spec || req.params.id}`, detail: pol ? JSON.stringify(pol).slice(0, 800) : '' }); try { store.syncLedger(); } catch { /* */ } }
  res.status(r.ok ? 200 : 400).json(r);
});
/**
 * ⚠⚠ v2.575(전수 감사, **실측으로 확정된 가용성 취약점**): exceljs 는 워크북을 통째로 메모리에
 * 조립한다. 가드가 없어 `tools` 권한 계정(operator 는 기본 보유)이 동시 요청을 보내면 그만큼
 * 쌓였다 — 목 데이터 실측 **동시 5개에 RSS 728MB → 2.45GB**, 전수 퍼징 중 실제로 힙 한계(8GB)에서
 * `FATAL ERROR: Ineffective mark-compacts near heap limit` 로 **프로세스가 죽었다**(누수는 아니다 —
 * 유휴 60초 뒤 회수된다. 문제는 **동시성에 상한이 없다**는 것이다).
 * 형제 라우트 `/tools/waste/export` 는 v2.500 부터 같은 가드를 갖고 있었는데 여기만 빠져 있었다.
 * **이 가드를 지우지 말 것.** 새 내보내기 라우트도 `acquireExport` 를 쓴다.
 */
// v2.741(감사 LEFT-01 — 재현): 원장(v2.740)만 양보판이고 시트 조립·워크북 직렬화는 동기라, 내보내기 1건이 시트 수에 비례해 포탈 전체를
//   수 초 멈췄다(합성 /24 400개 6초대). 이제 시트는 양보판(buildSubnetSheetsAsync — 결과 같음)으로 만들고, 워크북 조립·직렬화는 워커 스레드
//   (renderIpamWorkbook — 결과 파일 같음)에서 한다. 받을 사람이 떠나면(연결 끊김) 워커를 끝낸다. 동시 1건 가드는 그대로다.
api.get('/tools/ipam.xlsx', csvPerm, requirePerm('tools'), async (req, res) => {
  res.locals.perfExpectSlow = true; // 수십 초가 정상인 내보내기(v2.498 계측이 '느린 요청' 으로 세지 않게)
  const lock = acquireExport('ipam.xlsx', req);
  if (!lock.ok) return res.status(lock.status).json(lock.body);
  const ac = new AbortController();
  res.on('close', () => { if (!res.writableEnded) ac.abort(); });
  try {
    const snap = store.get();
    const allowed = scopedVcenterIds(req.user, snap);
    const ledger = await routeLedger(snap, req.query.vcenterId, allowed); // v2.740 F-06: 원장은 양보판
    // 시트도 양보판 — 기다리는 사이 새 세대가 게시됐으면 캐시에 넣지 않는다(옛 세대가 새 세대 항목을 지우지 않게).
    const sheets = await buildSubnetSheetsAsync(snap, { vcenterId: req.query.vcenterId, allowed, ledger, cache: store.get() === snap, shouldCache: () => store.get() === snap });
    if (ac.signal.aborted) return; // 받을 사람이 떠났다 — 워커를 띄우지 않는다(소켓은 이미 닫혔다)
    // v3.5.0(재설계 묶음 나 — 시안 ⑨ ⑩): ?sheets= 로 고른 시트(요약 · 대역 목록 · 대장 · 조치 필요 · 안내 — 기본 전부). 원장 행 · 대역 용도는 범위 안의 것만.
    const include = parseExportSheets(req.query.sheets);
    const vcName = req.query.vcenterId ? ((snap?.vcenters || []).find((v) => v.id === req.query.vcenterId)?.name || req.query.vcenterId) : '';
    const scopeText = vcName ? `vCenter ${vcName}` : (allowed ? `내 범위 vCenter ${allowed.size}곳` : '전체 vCenter');
    const extra = buildExportExtra({ sheets, rows: ledger?.rows || [], notes: getSubnetNotes(), include, scopeText, createdText: new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC' });
    const out = await renderIpamWorkbook(include.ledger ? sheets : [], { signal: ac.signal, extra });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="ip-ledger-${todayStamp()}.xlsx"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Ipam-Xlsx-Mode', out.mode); // worker | inline(워커를 띄우지 못했다 — 콘솔에 사유)
    res.setHeader('Content-Length', String(out.buffer.length));
    res.end(out.buffer);
  } catch (err) {
    if (err?.code === 'aborted' || ac.signal.aborted) return; // 연결이 끊겼다 — 응답할 곳이 없다
    // 헤더를 이미 보냈으면 상태코드를 바꿀 수 없다 — 스트림만 끊는다.
    if (!res.headersSent) res.status(500).json({ error: err.message, code: err.code || null });
    else res.end();
  } finally { lock.release(); }
});

// CSV export of the IP ledger for sharing with other tools/spreadsheets.
api.get('/tools/ipam.csv', csvPerm, requirePerm('tools'), async (req, res) => {
  const snap = store.get();
  const { rows } = await routeLedger(snap, req.query.vcenterId, scopedVcenterIds(req.user, snap)); // v2.740 F-06: 양보판
  const head = ['ip', 'vcenter_id', 'vcenter_name', 'owner_type', 'owner_name', 'power_state', 'guest_os', 'host_name', 'cluster', 'scope', 'multi_homed', 'duplicate',
    'discovery', 'reconcile', 'mgmt_status', 'mgmt_owner', 'label', 'device_type', 'applied_by', 'range_policy_spec', 'reserved_until', 'first_seen', 'last_seen', 'usage_status'];
  const esc = csvCell; // v2.743(INJPKG-05): 공용 칸 이스케이프(수식 가드 + 단독 CR 도 따옴표) — 손으로 쓴 사본은 CR 을 빠뜨렸다
  const iso = (t) => (t ? new Date(t).toISOString() : '');
  const lines = [head.join(',')];
  for (const r of rows) lines.push([r.ip, r.vcenterId, r.vcenterName, r.ownerType, r.ownerName, r.powerState, r.guestOS, r.hostName, r.cluster, r.scope, r.multiHomed ? 1 : 0, r.duplicate ? 1 : 0,
    r.discovery || '', r.reconcile || '', r.mgmtStatus || '', r.owner_ || '', r.label || '', r.deviceType || '', r.appliedBy || '', r.rangePolicySpec || '', iso(r.reservedUntil), iso(r.firstSeen), iso(r.lastSeen), r.usageStatus || ''].map(esc).join(','));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="ipam-${todayStamp()}.csv"`);
  res.send('﻿' + lines.join('\r\n')); // BOM for Excel
});

// ---- v2.636: IP 관리상태 + 메모·태그 CSV(대용량 내보내기·가져오기) -----------------------------------------
// 사용자 요청(2026-09-28): IP관리 서브메뉴 'CSV 가져오기·내보내기'. 판정은 ipam/manageCsv.js(순수)가 하고,
// 범위는 단건 저장·일괄 적용과 **같은 함수**(ipOverrideWriteVerdict)로 행마다 판정한다(v2.630 AUTHZ2630-01).
/** 범위(조회) 안의 관리상태·메모 항목 — 내보내기 대상. vcenterId 를 주면 그 vCenter 귀속(소유 VM 또는 claim)만. */
function manageEntries(snap, user, vcenterId) {
  const allowed = scopedVcenterIds(user, snap);
  const owners = ipVcenterOwners(snap);
  const ovs = getOverrides(); const anns = getAnnotations();
  const keys = new Set([...Object.keys(ovs), ...Object.keys(anns)]);
  const out = [];
  let hidden = 0;
  for (const k of keys) {
    const ip = canonIp(k);
    if (!ip) continue;                                   // 비-IPv4 옛 키는 CSV 대상이 아니다(가져오기도 IPv4 만 받는다)
    const override = ovs[ip] || ovs[k] || null;
    const annotation = anns[ip] || anns[k] || null;
    const claimed = override?.claimedVcenterId || '';
    if (allowed && !ipInWriteScope(allowed, owners, ip, claimed)) { hidden++; continue; }
    if (vcenterId) {
      const own = owners.get(ip);
      if (!(claimed === vcenterId || (own && own.has(vcenterId)))) continue;
    }
    out.push({ ip, override, annotation });
  }
  // 같은 IP 가 원문·정규형 두 키로 남아 있으면 한 행만(Set 이 원문 키를 따로 세지 않게).
  const seen = new Set();
  const uniq = out.filter((e) => (seen.has(e.ip) ? false : (seen.add(e.ip), true)));
  uniq.sort((a, b) => (ipToNum(a.ip) ?? 0) - (ipToNum(b.ip) ?? 0));
  return { entries: uniq, hiddenOutOfScope: allowed ? hidden : 0 };
}
/** vCenter 이름·ID → ID. 이름이 두 vCenter 에 걸리면 모호하므로 null(지어내지 않는다). 범위 계정은 범위 안만.
 *  v2.639: 해석 규칙은 ipam/vcResolve.js 한 벌(vc-ranges CSV 가져오기와 같은 규칙 — 예전엔 그쪽이 첫 항목을 택했다). */
function vcResolver(snap, user) {
  const allowed = scopedVcenterIds(user, snap);
  const rv = makeVcResolver((snap.vcenters || []).filter((v) => !allowed || allowed.has(v.id)));
  return (s) => rv(s).id;
}
api.get('/tools/ipam/manage.csv', csvPerm, requirePerm('tools'), (req, res) => {
  const snap = store.get();
  const vcId = String(req.query.vcenterId || '');
  if (vcId && !inUserScope(req.user, snap, vcId)) return res.status(404).json({ error: 'vCenter를 찾을 수 없습니다.' });
  { const le = manageLoadMarker(); if (le) return res.status(409).json({ ok: false, code: 'settings-unreadable', reason: MANAGE_UNREADABLE, loadError: le }); }   // 62: 빈 파일을 온전한 내보내기로 받지 않게
  const { entries, hiddenOutOfScope } = manageEntries(snap, req.user, vcId);
  const names = new Map((snap.vcenters || []).map((v) => [v.id, v.name || v.id]));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="ip-manage-${todayStamp()}.csv"`);
  res.setHeader('Cache-Control', 'no-store');
  // 행 수·범위 밖 개수를 헤더로 밝힌다(파일 본문은 그대로 다시 가져올 수 있어야 하므로 본문에 섞지 않는다).
  res.setHeader('X-Ipam-Rows', String(entries.length));
  res.setHeader('X-Ipam-Hidden-Out-Of-Scope', String(hiddenOutOfScope));
  res.send(manageToCsv(entries, { vcName: (id) => names.get(id) || id, dayOf: (iso) => reservedUntilDay(iso) }));
});
api.get('/tools/ipam/manage/sample.csv', csvPerm, requirePerm('tools'), (_req, res) => {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="ip-manage-sample.csv"');
  res.send(manageSampleCsv(STATUSES, DEVICE_TYPES));
});
/**
 * body: { csv, dryRun?:boolean, lineOffset?:number }. 화면은 큰 파일을 MANAGE_CHUNK_MAX 행 이하 조각으로 나눠 보낸다
 * (전역 본문 한도 1MB) — 조각마다 헤더를 붙이고 lineOffset 으로 원래 파일의 행 번호를 맞춘다.
 * 적용(dryRun=false)은 **서버가 다시 판정**한다 — 화면이 보낸 판정 결과를 믿지 않는다(그 사이 값이 바뀌었을 수 있다).
 * 조각 안에서 오류가 있는 행만 빼고 나머지를 적용한다(사용자가 결과표로 무엇이 빠졌는지 본다).
 */
api.post('/tools/ipam/manage/import', csvPerm, canWrite, requirePerm('tools'), (req, res) => {
  const text = typeof req.body?.csv === 'string' ? req.body.csv : '';
  if (!text.trim()) return res.status(400).json({ ok: false, reason: 'CSV 내용이 비어 있습니다.' });
  const dryRun = req.body?.dryRun !== false;
  const parsed = parseManageCsv(text, { lineOffset: req.body?.lineOffset, maxRows: MANAGE_CHUNK_MAX });
  if (parsed.error) return res.status(400).json({ ok: false, reason: parsed.error });
  if (parsed.rows.length > MANAGE_CHUNK_MAX) return res.status(400).json({ ok: false, reason: `한 번에 ${MANAGE_CHUNK_MAX}행까지 받습니다 — 화면은 자동으로 나눠 보냅니다.` });
  // 62(62회차 F5 의 형제): 미리보기(dryRun)도 못 읽은 파일을 빈 맵으로 보고 전부 '추가' 라 하지 않는다 — 판정 전에 409.
  if (overridesLoadError() || annotationsLoadError()) return res.status(409).json({ ok: false, code: 'settings-unreadable', reason: MANAGE_UNREADABLE, loadError: manageLoadMarker() });
  const snap = store.get();
  const allowed = scopedVcenterIds(req.user, snap);
  const owners = ipVcenterOwners(snap);
  const resolveVc = vcResolver(snap, req.user);
  const a = analyzeManageImport(parsed.rows, parsed.columns, {
    getOverride, getAnnotation, resolveVc,
    verdict: (ip, claimed) => {
      const v = ipOverrideWriteVerdict(req, snap, allowed, owners, ip, claimed);
      if (!v) return null;
      return { reason: v.status === 403 ? WRITE_DENIED_MSG : '범위 밖이거나 수정 권한이 없는 IP 입니다.' };
    },
    statuses: STATUSES, deviceTypes: DEVICE_TYPES, dayOf: (iso) => reservedUntilDay(iso),
  });
  if (dryRun) return res.json({ ok: true, dryRun: true, columns: parsed.columns, report: a.report, summary: a.summary, total: parsed.rows.length });
  // 25회차 F-4: 파일을 못 읽은 동안은 가져오지 않는다(그 몇 건만 든 파일이 되어 나머지 예약 · 메모가 사라진다) — 62: 위(판정 전)에서 이미 409.
  const ovEntries = a.plans.filter((p) => p.override).map((p) => ({ ip: p.ip, partial: p.override }));
  const anEntries = a.plans.filter((p) => p.annotation).map((p) => ({ ip: p.ip, memo: p.annotation.memo, tags: p.annotation.tags }));
  const ov = ovEntries.length ? setOverridesMany(ovEntries, req.user) : { changed: 0, removed: 0 };
  const an = anEntries.length ? setAnnotationsMany(anEntries, req.user) : { changed: 0, removed: 0 };
  if (a.plans.length) {
    logAudit({ user: req.user?.username, action: 'IP 관리상태 CSV 가져오기', target: `${a.plans.length}개 IP`,
      detail: JSON.stringify({ lines: `${parsed.rows[0]?._line ?? ''}~${parsed.rows[parsed.rows.length - 1]?._line ?? ''}`, summary: a.summary, override: ov, annotation: an }).slice(0, 800) });
  }
  res.json({ ok: true, dryRun: false, columns: parsed.columns, report: a.report, summary: a.summary, total: parsed.rows.length,
    applied: a.plans.length, override: { changed: ov.changed, removed: ov.removed }, annotation: { changed: an.changed, removed: an.removed } });
});
}

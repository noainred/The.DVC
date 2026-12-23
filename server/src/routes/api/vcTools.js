// vCenter 목록 + 중복IP/솔루션/VMtools/스냅샷 도구 — api.js(구 2,445줄) 분할(v2.283.0). 본문은 원본 그대로, 등록 순서는 api.js 호출 순서가 보존한다.
import { scopedVcenterIds, inUserScope, inUserWriteScope, writeScopedVcenterIds } from '../../auth/scope.js';
import { requirePerm, requireRole } from '../../auth/auth.js'; // v2.479(감사 S-4)
import { isAdminDetailUser } from '../../auth/demoGuest.js';
import { logAudit, logAuditMany } from '../../audit.js';
import { loadHolds, setHold, releaseHolds, activeHold, holdKey, HOLD_DAYS_MAX, HOLDS_MAX } from '../../vmhygiene/holds.js';
import { snapshotCreators } from '../../snaphist/creators.js';
import { kickSnapBackfill } from '../../veeam/snapWarm.js';   // 153회차: 이벤트 DB 가 31일을 덮지 못한 vCenter 가 있으면 백필을 시작한다(Veeam 화면과 같은 경로)
import { store } from '../../store.js';
import { sortByOrder } from '../../vcenter/order.js';
import { nsxStore } from '../../nsx/store.js';
import { visibleNsxManagers } from '../../nsx/scope.js';
import { listDatacenters, datacenterOfVcenter } from '../../datacenter/store.js';
import { vcListUnread, vcListItems, LIST_UNREAD_TEXT } from '../../corelicense/analyze.js'; // v2.742(VC-06): 확장 목록을 읽었는가 — 판정 한 벌
import { isAdminReq } from '../../auth/addressMask.js';
import { vmToolsDistribution, TOOLS_IDS_MAX } from '../../inventory/vmToolsDist.js';
import { snapshotToolView, readableVcenterIds, holdRows } from '../../snaphist/view.js';
import { historyStatus, historySeries, goneList, vmHistory, dayAgo, clampDays } from '../../snaphist/history.js';
import { snapHistGeneration } from '../../snaphist/db.js';
import { loadVmHygieneSettings, vmHygieneJudgeRev, vmHygieneSettingsRev } from '../../vmhygiene/settings.js';
import { loadVcenterConfig, vcenterRegistryUnknown } from '../../config.js';
import { numOrNull } from '../../util/numOrNull.js';
import { memoJson, scopeKey, vcenterPickOf, vcenterPickKey } from './shared.js';
import { codeOf503 } from '../../util/persistent503.js';
import { scopeSig } from '../../util/scopeSig.js';

/**
 * v3.77.0(스냅샷 보류 결정 1 — 사용자 '결정 1 2 3 권장안대로 구현해줘'): **보는 사이 바뀐 보류는 고치지 않는다**(낙관적 동시성).
 *   보류의 판 = 건 시각(at — 걸 때 · 연장할 때 새로 찍힌다). 화면이 목록에서 본 판을 들고 와 지금 판과 다르면 409 'hold-changed' 로 아무것도 바꾸지 않는다.
 *   예전에는 목록을 받은 뒤 다른 관리자가 같은 보류를 연장하거나 다시 걸어도 ‘고른 것 풀기’ 가 그 새 보류를 지웠다(반증 r3350 D1).
 *   판 비교는 수 그대로(at 이 없는 옛 보류는 null — 화면도 null 을 보낸다).
 */
const holdRev = (h) => (h ? numOrNull(h.at) : null);
const isRev = (v) => v === null || (typeof v === 'number' && Number.isFinite(v));
const HOLD_CHANGED = (n) => ({ ok: false, code: 'hold-changed', changed: n,
  reason: n > 1 ? `목록을 받은 뒤 다른 관리자가 바꾼 보류가 ${n}건 있어 아무것도 바꾸지 않았습니다 — 목록을 다시 받아 확인해 주십시오.`
    : '목록을 받은 뒤 다른 관리자가 이 보류를 바꿨습니다 — 아무것도 바꾸지 않았습니다. 다시 받아 확인해 주십시오.' });
// 반증 r3770 ②: 본 보류가 지금 목록에 없으면 원인을 단정하지 않는다(기한이 지나도 이 길이다 — ‘다른 관리자가 바꿨다’ 가 아니다)
const HOLD_GONE = { ok: false, code: 'hold-changed', changed: 1,
  reason: '목록을 받은 뒤 이 보류가 풀렸거나 기한이 지났습니다 — 아무것도 바꾸지 않았습니다. 다시 받아 확인해 주십시오.' };

// 반증 r3770 ③: 날짜로 못 바꾸는 시각(Date 범위 밖 — normHold 는 until 의 위 끝을 보지 않는다)이면 '—' — toISOString 이 던지면 파일을 고쳐 쓴 **뒤** 500 이라
//   보류는 풀렸는데 감사 줄이 없었다.
const auditDay = (ts) => { const n = numOrNull(ts); const d = n != null ? new Date(n) : null; return d && Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : '—'; };
/**
 * v3.77.0(결정 2): 여러 건 풀기의 감사는 **건마다 한 줄**(무엇을 · 어떤 사유로 걸려 있던 것을 풀었는지). 예전 요약 한 줄은 500자에서 이름이 잘려
 *   10~15건까지만 남았다(반증 r3350 D3). 줄은 logAuditMany 로 한 번에 쓴다(2,000건이어도 append 한 번).
 */
function releaseAuditLines(released, { user, ip }) {
  const n = released.length;
  return released.map((h, i) => ({
    user, ip, action: 'snapshot.hold', target: `${h.vcenterId}/${h.vmName || h.vmId}`,
    detail: `보류 풀기(여러 건 ${n}건 중 ${i + 1}) — 걸었던 사유: ${h.reason || '—'} · 건 사람 ${h.by || '—'} · 끝날 예정 ${auditDay(h.until)}`,
  }));
}

export function registerVcTools(api) {

api.get('/vcenters', (req, res) => {
  const snap = store.get();
  let sites = snap.rollups?.sites ?? [];
  // 사용자 scope 제한 시 허용된 vCenter(사이트)만 노출 — 필터 드롭다운/데이터 경계 일치.
  const allowed = scopedVcenterIds(req.user, snap);
  if (allowed) sites = sites.filter((s) => allowed.has(s.id));
  res.json(sortByOrder(sites, (s) => s.id));
});

// Special tool: find IPv4 addresses assigned to more than one VM, optionally
// scoped to one vCenter (?vcenterId=). Helps catch duplicate/conflicting IPs.
api.get('/tools/duplicate-ips', requirePerm('tools'), (req, res) => {
  const snap = store.get();
  let vms = snap.vms;
  // scope 는 요청 필터보다 먼저 — 범위 제한 계정이 ?vcenterId 로 우회해 전 사이트 VM 을 못 보게.
  const allowed = scopedVcenterIds(req.user, snap);
  if (allowed) vms = vms.filter((v) => allowed.has(v.vcenterId));
  if (req.query.vcenterId) vms = vms.filter((v) => v.vcenterId === req.query.vcenterId);
  const map = new Map();
  for (const v of vms) {
    const ips = v.ipAddresses?.length ? v.ipAddresses : (v.ipAddress ? [v.ipAddress] : []);
    for (const ip of new Set(ips)) {
      if (!map.has(ip)) map.set(ip, []);
      map.get(ip).push({ id: v.id, name: v.name, vcenterId: v.vcenterId, host: v.host, cluster: v.cluster, powerState: v.powerState, guestOS: v.guestOS, ipAddresses: v.ipAddresses, ipAddress: v.ipAddress });
    }
  }
  const items = [...map.entries()]
    .filter(([, vs]) => vs.length > 1)
    .map(([ip, vs]) => ({
      ip, count: vs.length, vms: vs,
      crossVcenter: new Set(vs.map((x) => x.vcenterId)).size > 1,
    }))
    .sort((a, b) => b.count - a.count || a.ip.localeCompare(b.ip, undefined, { numeric: true }));
  res.json({
    scope: req.query.vcenterId || 'all',
    duplicateIps: items.length,
    affectedVms: items.reduce((a, d) => a + d.count, 0),
    scannedVms: vms.length,
    items,
  });
});

// 전 vCenter의 VMware 솔루션 버전(vCenter·ESXi·NSX 포함) — 특수기능 'VMware 솔루션 / NSX'.
// v2.327(사용자 요구 '모든 vCenter 설치된 NSX 포함 솔루션 버전'): vCenter 확장(vc.solutions)뿐
// 아니라 ① 사이트별 ESXi 버전 분포(hosts) ② 실제 NSX Manager 버전(nsxStore — vCenter 확장 항목
// 보다 권위 있음)을 함께 반환하고, 전 함대 버전 드리프트(vCenter/ESXi/NSX 분포)를 요약한다.
// scope: 조회 라우트 규칙(v2.322) — vCenter 는 scopedVcenterIds, NSX 는 nsx/scope.js 귀속 판정.
api.get('/tools/solutions', requirePerm('tools'), (req, res) => {
  const snap = store.get();
  const allowed = scopedVcenterIds(req.user, snap);
  const vcs = (snap.vcenters || []).filter((vc) => !allowed || allowed.has(vc.id));
  // NSX Manager(실수집 버전) — scope 안 매니저만. vCenter 귀속(vcenterId)·region 매핑으로 사이트에 붙인다.
  const nsxSnap = nsxStore.get();
  const mgrs = visibleNsxManagers(nsxSnap.managers || [], snap.vcenters, allowed);
  // 법인(datacenter) 라벨 맵(v2.327 사용자 요구 — NSX 버전이 어느 법인에 설치됐는지 표시).
  // vCenter → 배정된 datacenter 이름, 없으면 region, 그것도 없으면 vCenter 이름.
  let dcById = new Map();
  try { dcById = new Map(listDatacenters().map((d) => [d.id, d.name || d.id])); } catch { /* 목록 실패 시 region 폴백 */ }
  const corpOfVc = (vc) => {
    let dcName = '';
    try { dcName = dcById.get(datacenterOfVcenter(vc.id)) || ''; } catch { dcName = ''; }
    return dcName || vc.location?.region || vc.region || vc.name || vc.id;
  };
  const corpByVcId = new Map(vcs.map((vc) => [vc.id, corpOfVc(vc)]));
  const corpOfMgr = (m) => (m.vcenterId && corpByVcId.get(m.vcenterId)) || m.region || m.location?.region || '(법인 미지정)';

  const items = vcs.map((vc) => {
    // v2.742(감사 VC-06): 조회 실패·아직 읽지 않음은 '확장 솔루션 없음' 이 아니라 확인 불가다 — solutionsUnread 로 밝힌다(사유 원문은 admin 만).
    //   원소는 객체만(엣지가 보낸 모양이 문자열이어도 sols.filter 가 던지지 않게 — VC-07 소비처 쪽 방어).
    const sols = vcListItems(vc, 'solutions');
    const su = vcListUnread(vc, 'solutions');
    const solutionsUnread = su ? { why: su.why, text: LIST_UNREAD_TEXT[su.why] || su.why, ...(isAdminReq(req) && su.error ? { error: su.error } : {}) } : null;
    const hosts = (snap.hosts || []).filter((h) => h.vcenterId === vc.id);
    const esxiMap = new Map();
    for (const h of hosts) {
      const key = `${h.version || 'unknown'}${h.build ? ` (b${h.build})` : ''}`;
      esxiMap.set(key, (esxiMap.get(key) || 0) + 1);
    }
    const region = vc.location?.region || vc.region || '';
    // 사이트에 붙는 NSX 매니저: vcenterId 정확 매칭 우선, 없으면 같은 region 의 무귀속 매니저.
    const siteNsx = mgrs.filter((m) => (m.vcenterId && m.vcenterId === vc.id) || (!m.vcenterId && region && (m.region || m.location?.region) === region));
    return {
      vcenterId: vc.id, name: vc.name, status: vc.status, region, corp: corpByVcId.get(vc.id),
      version: vc.version, build: vc.build, fullName: vc.fullName,
      esxi: [...esxiMap.entries()].map(([version, count]) => ({ version, count })).sort((a, b) => b.count - a.count),
      nsxManagers: siteNsx.map((m) => ({ name: m.name, version: m.version || '', status: m.status, host: m.host, region: m.region || m.location?.region || '' })),
      solutions: sols,
      solutionsUnread,
      nsx: sols.filter((s) => /nsx/i.test(s.key) || /nsx/i.test(s.label)), // vCenter 확장에 등록된 NSX(참고)
    };
  });

  // 전 함대 버전 드리프트 요약(같은 솔루션의 버전이 사이트마다 다른지 한눈에).
  const dist = (pairs) => { const m = {}; for (const v of pairs) { const k = v || '?'; m[k] = (m[k] || 0) + 1; } return Object.entries(m).map(([version, count]) => ({ version, count })).sort((a, b) => b.count - a.count); };
  // NSX 버전 분포 + 각 버전이 설치된 법인 목록(v2.327 사용자 요구). 법인별 매니저 수까지.
  const nsxByVer = new Map();
  for (const m of mgrs) {
    const v = m.version || '?';
    const corp = corpOfMgr(m);
    if (!nsxByVer.has(v)) nsxByVer.set(v, { version: v, count: 0, corps: new Map() });
    const e = nsxByVer.get(v); e.count++; e.corps.set(corp, (e.corps.get(corp) || 0) + 1);
  }
  const nsxVersions = [...nsxByVer.values()]
    .map((e) => ({ version: e.version, count: e.count, corps: [...e.corps.entries()].map(([corp, count]) => ({ corp, count })).sort((a, b) => b.count - a.count) }))
    .sort((a, b) => b.count - a.count);
  res.json({
    generatedAt: snap.generatedAt,
    items,
    vcenterVersions: dist(items.map((it) => it.version)),                                  // vCenter 버전 분포(사이트 수)
    esxiVersions: dist((snap.hosts || []).filter((h) => !allowed || allowed.has(h.vcenterId)).map((h) => `${h.version || 'unknown'}${h.build ? ` (b${h.build})` : ''}`)), // ESXi 버전 분포(호스트 수)
    nsxVersions,                                                                            // NSX Manager 버전 분포(매니저 수·설치 법인) — 실수집
    nsxManagerCount: mgrs.length,
    solutionsUnread: items.filter((it) => it.solutionsUnread).length,   // v2.742(VC-06): 확장 목록을 읽지 못한 vCenter 수
  });
});

// VMware Tools version distribution (optionally per vCenter).
api.get('/tools/vmtools', requirePerm('tools'), (req, res) => {
  const snap = store.get();
  let vms = snap.vms;
  const allowed = scopedVcenterIds(req.user, snap);
  if (allowed) vms = vms.filter((v) => allowed.has(v.vcenterId));
  if (req.query.vcenterId) vms = vms.filter((v) => v.vcenterId === req.query.vcenterId);
  // 전체 점검 32회차 F1 · F3: 집계는 inventory/vmToolsDist.js 하나(오래됨 = VM 신호와 같은 집합 · 미수집 따로 · 업그레이드 id 는 켜진 VM · 템플릿 제외).
  res.json({
    scannedVms: vms.length,
    idsMax: TOOLS_IDS_MAX,
    versions: vmToolsDistribution(vms),
  });
});

// VMs that have snapshots (optionally per vCenter).
// v3.26.0(설계 docs/design/snapshots): 응답은 snaphist/view.js 하나가 만든다 — 판정은 hygieneFindings(‘오래된 스냅샷’ 카드와 같은 함수) ·
//   못 읽은 크기 · 생성일은 null · 법인 = DataCenter · 고른 법인(vcenterId 하나 또는 vcenterIds 목록 — 범위 뒤에 건다).
//   예전 키(count · totalSizeGB · items[].snapshotSizeGB …)는 그대로 둔다. 범위가 먼저다(scopedVcenterIds — 요청 필터보다 먼저).
api.get('/tools/snapshots', requirePerm('tools'), (req, res) => memoJson(req, res, 'tools-snapshots', (snap) => {
    let dcNames = new Map();
    try { dcNames = new Map(listDatacenters().map((d) => [d.id, d.name || d.id])); } catch { /* 목록 실패 — vCenter 이름으로 묶는다 */ }
    let hygiene = null;
    try { hygiene = loadVmHygieneSettings(); } catch { hygiene = null; }
    return snapshotToolView(snap, {
      allowed: scopedVcenterIds(req.user, snap), writable: writeScopedVcenterIds(req.user, snap), pick: vcenterPickOf(req.query, snap), hygiene, now: Date.now(),
      dcOf: (id) => datacenterOfVcenter(id), dcNames,
    });
    // v3.77.0(보류 결정 3): 줄마다 writable(쓰기 범위)을 싣는다 — 캐시 열쇠에 쓰기 범위 서명도(조회 범위가 같고 쓰기 범위가 다른 두 계정이 같은 응답을 받지 않게)
  }, { extraKey: `${scopeKey(req.user, store.get())}|w${scopeSig(writeScopedVcenterIds(req.user, store.get()))}|${vcenterPickKey(req.query, store.get())}`, genKey: `j${vmHygieneJudgeRev()}`, ttlMs: 20_000 }));   // 판정 개정(설정 rev + 보류 세대) — 보류 · 기준 설정을 바꾸면 곧바로 다시 계산(r3770r: 예전에는 보류 세대만이라 기준 설정은 20초 뒤) · 세대 조각에(r3770s G1 — 옛 판 응답을 남기지 않는다)

// v3.26.0 스냅샷 이력(snaphist — 하루 1번 기록). 범위 → 고른 법인 순으로 vCenter 를 고른 뒤 그 vCenter 의 기록만 읽는다.
//   부분 합은 추이에 넣지 않는다(빠진 vCenter 가 있는 날은 null + missing — snaphist/history.js aggregateDays).
const snapCorpOf = () => {
  let dcNames = new Map();
  try { dcNames = new Map(listDatacenters().map((d) => [d.id, d.name || d.id])); } catch { /* vCenter 로 묶는다 */ }
  return (id) => {
    let dc = '';
    try { dc = String(datacenterOfVcenter(id) || ''); } catch { dc = ''; }
    return { corpId: dc ? `dc:${dc}` : `vc:${id}`, corpName: dc ? (dcNames.get(dc) || dc) : null };
  };
};
api.get('/tools/snapshots/history', requirePerm('tools'), (req, res) => memoJson(req, res, 'tools-snapshots-history', async (snap) => {
  const allowed = scopedVcenterIds(req.user, snap);
  const pick = vcenterPickOf(req.query, snap);
  const vcIds = new Set((snap.vcenters || []).map((v) => String(v.id)).filter((id) => (!allowed || allowed.has(id)) && (!pick || pick.has(id))));
  const days = clampDays(req.query.days, 30);
  const now = Date.now();
  const status = await historyStatus();
  if (!status.available) return { ok: true, status };
  const [series, gone, ago] = await Promise.all([
    historySeries({ vcIds, days, now, corpOf: snapCorpOf() }),
    goneList({ vcIds, sinceTs: now - days * 86_400_000 }),
    // 138회차: 7일 변화는 **지금 값을 읽은** vCenter 만(view.vcReadIssue — 못 읽은 vCenter 의 7일 전 VM 을 ‘다 지운 VM’ 으로 세지 않는다)
    dayAgo({ vcIds: readableVcenterIds(snap, vcIds), n: 7, now }),
  ]);
  return { ok: true, status, ...(series || {}), gone: gone?.items || [], goneMore: !!gone?.more, ago7: ago };
}, { extraKey: `${scopeKey(req.user, store.get())}|${vcenterPickKey(req.query, store.get())}|g${snapHistGeneration()}`, ttlMs: 60_000 }));

// v3.28.0 만든 계정 — 스냅샷 이벤트 DB(31일). 계정 이름은 관리자 판본(isAdminDetailUser)에만 — 그 밖에는 수만 싣고 userMasked(vcInfo 작업 사용자와 같은 규칙).
api.get('/tools/snapshots/creators', requirePerm('tools'), (req, res) => memoJson(req, res, 'tools-snapshots-creators', async (snap) => {
  const allowed = scopedVcenterIds(req.user, snap);
  const pick = vcenterPickOf(req.query, snap);
  const vcIds = new Set((snap.vcenters || []).map((v) => String(v.id)).filter((id) => (!allowed || allowed.has(id)) && (!pick || pick.has(id))));
  let exclude = [];
  try { exclude = loadVmHygieneSettings().creatorExclude || []; } catch { exclude = []; }
  const r = await snapshotCreators({ snap, vcIds, exclude });
  // 153회차: 'partial'(31일을 다 덮지 못함)이 있으면 백필을 시작한다 — 기다리지 않는다 · 진행 중이면 그것을 쓴다(기동 뒤에 등록한 vCenter 는 Veeam 화면을 열기 전까지 덮음이 없었다)
  //   158회차: 백필이 메울 수 있는 틈이 있을 때만(needBackfill — 덮음 기록이 31일에 못 미침). 'partial' 에는 백필이 못 메우는 것(모은 지 31일이 안 된 vCenter)도 있다.
  if (r.needBackfill) kickSnapBackfill();
  const admin = isAdminDetailUser(req.user);
  const byVm = {};
  for (const [k, c] of Object.entries(r.byVm)) byVm[k] = { user: admin ? c.user : null, ts: c.ts };
  // 153회차: coveredFrom — 이벤트 DB 가 31일을 다 덮지 못한 vCenter('partial')의 '빠짐없이 가진 가장 이른 시각'(모르면 null)
  return { ok: true, byVm, vcenters: r.vcenters, coveredFrom: r.coveredFrom, ambiguous: r.ambiguous, listed: r.listed, excludeCount: exclude.length, ...(admin ? {} : { userMasked: Object.keys(byVm).length > 0 }), windowDays: 31 };
}, { genKey: `s${vmHygieneSettingsRev()}`, extraKey: `${scopeKey(req.user, store.get())}|${vcenterPickKey(req.query, store.get())}|${isAdminDetailUser(req.user) ? 'a' : 'u'}`, ttlMs: 300_000 }));

// v3.28.0 스냅샷 보류(기한 있는 예외 — vmhygiene/holds.js). 조회는 범위 안 보류만 · 건 계정은 관리자 판본만.
//   쓰기는 관리자(requireRole) · 조회 범위 밖 vCenter 는 404 → 쓰기 범위 밖은 403(server/CLAUDE.md writeVcenters 규약) · 감사 기록.
//   v3.35.0(시안 ⑫ 보류 목록): 보류마다 지금 상태(스냅샷 있음 · 없음 · VM 없음 · 확인 못 함 — snaphist/view.js holdRows)를 싣는다 · 고른 법인(vcenterIds)도 거른다.
//     상한 대비 전체 수(total)는 전체 범위 계정에만(범위 밖 보류 수를 흘리지 않는다). 무거운 조회가 아니라 캐시하지 않는다(들어올 때 · 바꾼 뒤 한 번).
api.get('/tools/snapshots/holds', requirePerm('tools'), (req, res) => {
  const snap = store.get();
  const allowed = scopedVcenterIds(req.user, snap);
  const r = loadHolds();
  // 등록부를 못 읽었으면 null — '등록에서 뺀 vCenter' 라고 단정하지 않는다. 반증 r3350(재현): JSON 손상이면 loadVcenterConfig 가 readError 없이
  //   { file: null, vcenters: [] } 를 줘 모든 보류가 ‘VM 없음 · vCenter 등록 삭제’ 로 나왔다(풀기를 권한다) — 등록부 파일을 찾지 못한 것도 모름으로 본다.
  let registered = null;
  try { const c = loadVcenterConfig(); if (!c?.readError && c?.file && !vcenterRegistryUnknown(c)) registered = new Set((c?.vcenters || []).filter((v) => v && v.id != null).map((v) => String(v.id))); } catch { registered = null; }
  let dcNames = new Map();
  try { dcNames = new Map(listDatacenters().map((d) => [d.id, d.name || d.id])); } catch { /* vCenter 이름으로 묶는다 */ }
  const holds = holdRows(snap, r.holds, { allowed, writable: writeScopedVcenterIds(req.user, snap), pick: vcenterPickOf(req.query, snap), now: Date.now(), dcOf: (id) => datacenterOfVcenter(id), dcNames, registered,
    admin: isAdminDetailUser(req.user) });
  res.json({ ok: true, holds, unreadable: r.unreadable, daysMax: HOLD_DAYS_MAX, max: HOLDS_MAX, total: allowed ? null : r.holds.length });
});
api.put('/tools/snapshots/holds', requireRole('admin'), requirePerm('tools'), (req, res) => {
  const snap = store.get();
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  const vcenterId = typeof b.vcenterId === 'string' ? b.vcenterId : '';
  const vmId = typeof b.vmId === 'string' ? b.vmId : '';
  const vm = vcenterId && vmId ? (snap.vms || []).find((v) => String(v.vcenterId) === vcenterId && String(v.id) === vmId) : null;
  // v3.35.0(시안 ⑫ — 153회차가 남긴 것): **풀기(0일)** 는 VM 이 인벤토리에 없어도 — 그 보류가 지금 목록에 있으면(지워진 VM · 옮겨진 VM · 등록에서 뺀 vCenter).
  //   예전에는 404 라 기한(최대 90일)까지 상한(2,000건)을 차지했다. 걸기 · 연장은 지금처럼 VM 이 있어야 한다. 조회 밖은 어느 쪽이든 404(존재 은닉).
  const held = !vm && vcenterId && vmId && numOrNull(b.days) === 0 ? activeHold(vcenterId, vmId) : null;
  if ((!vm && !held) || !inUserScope(req.user, snap, vcenterId)) return res.status(404).json({ ok: false, reason: '찾을 수 없습니다.' });
  if (!inUserWriteScope(req.user, snap, vcenterId)) return res.status(403).json({ ok: false, reason: '이 vCenter 는 쓰기 범위 밖입니다.' });
  // v3.77.0(결정 1): 판 전제(선택) — expect = { held: 불리언, at: 수|null }(화면이 그 VM 줄 · 보류 목록에서 본 것). 조회 밖 404 · 쓰기 밖 403 **뒤**에 모양(400) → 판(409)
  //   (165회차 규칙 — 권한 판정이 모양 검사보다 먼저). 화면은 늘 보낸다 · 없으면 예전처럼 판을 보지 않는다(외부 호출 호환 — 한 건 걸기 · 연장 · 풀기).
  const expect = Object.hasOwn(b, 'expect') ? b.expect : undefined;
  if (expect !== undefined && (!expect || typeof expect !== 'object' || Array.isArray(expect) || typeof expect.held !== 'boolean' || !isRev(expect.at))) {
    return res.status(400).json({ ok: false, reason: '‘expect’ 는 { held: 참/거짓, at: 수 또는 null } 이어야 합니다.', field: 'expect', code: 'not-text' });
  }
  if (expect !== undefined) {
    // 반증 r3770 ①: 못 읽은 보류 파일은 ‘보류 없음’ 이 아니다 — 못 읽은 동안의 목록(기동 직후면 빈 목록)과 판을 견주면 거짓 409 였다(503 표지도 잃었다). 여러 건 풀기와 같이 503 이 먼저.
    const all = loadHolds();
    if (all.unreadable) return res.status(503).json({ ok: false, code: 'holdsUnreadable', reason: '보류 목록 파일을 읽지 못해 저장하지 않습니다 — 파일을 확인한 뒤 다시 시도하세요.' });
    const cur = all.holds.find((h) => holdKey(h.vcenterId, h.vmId) === holdKey(vcenterId, vmId)) || null;
    if (expect.held && !cur) return res.status(409).json(HOLD_GONE);
    if (expect.held !== !!cur || (cur && holdRev(cur) !== expect.at)) return res.status(409).json(HOLD_CHANGED(1));
  }
  const r = setHold({ vcenterId, vmId, vmName: vm?.name || held?.vmName || '', days: b.days, reason: typeof b.reason === 'string' ? b.reason : '' }, req.user?.username);
  if (!r.ok) return res.status(r.status).json({ ok: false, reason: r.reason, ...codeOf503(r) });
  logAudit({ user: req.user?.username, action: 'snapshot.hold', target: `${vcenterId}/${vm?.name || held?.vmName || vmId}`,
    detail: r.hold ? `${b.days}일 보류 — ${r.hold.reason}` : vm ? '보류 풀기' : '보류 풀기(VM 이 인벤토리에 없음)', ip: req.ip });
  res.json({ ok: true, hold: r.hold });
});

// v3.35.0(시안 ⑫ 보류 목록 — ‘고른 것 풀기’): 여러 건을 한 번에 푼다(파일은 한 번만 쓴다). 관리자 · 보류마다 조회 밖 또는 목록에 없음 404 → 쓰기 밖 403 —
//   하나라도 걸리면 **아무것도 풀지 않는다**(일부만 풀린 상태를 만들지 않는다). VM 이 인벤토리에 없어도 풀 수 있다(위 PUT 의 풀기와 같다).
//   v3.77.0: 키마다 본 판(at) 필수 → 바뀐 보류가 있으면 409(결정 1) · 감사는 건마다 한 줄(결정 2).
api.post('/tools/snapshots/holds/release', requireRole('admin'), requirePerm('tools'), (req, res) => {
  const snap = store.get();
  const list = req.body && typeof req.body === 'object' ? req.body.keys : null;
  if (!Array.isArray(list) || !list.length || list.length > HOLDS_MAX) {
    return res.status(400).json({ ok: false, reason: `풀 보류 목록(keys)이 비었거나 ${HOLDS_MAX}건을 넘습니다.`, field: 'keys' });
  }
  const seen = new Set(); const keys = [];
  for (const k of list) {
    // v3.77.0(결정 1): 키마다 화면이 본 판(at — 수 또는 null)이 **반드시** 있어야 한다 — 없으면 400(판 없이 푸는 길을 두지 않는다).
    if (!k || typeof k !== 'object' || typeof k.vcenterId !== 'string' || typeof k.vmId !== 'string' || !k.vcenterId || !k.vmId || !Object.hasOwn(k, 'at') || !isRev(k.at)) {
      return res.status(400).json({ ok: false, reason: '‘keys’ 는 { vcenterId, vmId(글자), at(목록에서 본 건 시각 — 수 또는 null) } 목록이어야 합니다.', field: 'keys', code: 'not-text' });
    }
    const hk = holdKey(k.vcenterId, k.vmId);
    if (seen.has(hk)) {   // 같은 보류를 두 번 — 판이 다르면 모순이라 400(어느 판으로 볼지 고르지 않는다)
      if (keys.find((x) => holdKey(x.vcenterId, x.vmId) === hk).at !== k.at) return res.status(400).json({ ok: false, reason: '같은 보류가 다른 판으로 두 번 왔습니다.', field: 'keys', code: 'not-text' });
      continue;
    }
    seen.add(hk); keys.push({ vcenterId: k.vcenterId, vmId: k.vmId, at: k.at });
  }
  const cur = loadHolds();
  if (cur.unreadable) return res.status(503).json({ ok: false, code: 'holdsUnreadable', reason: '보류 목록 파일을 읽지 못해 저장하지 않습니다 — 파일을 확인한 뒤 다시 시도하세요.' });   // code — 지속 503 표지(랙 14회차 P14-1)
  const active = new Map(cur.holds.map((h) => [holdKey(h.vcenterId, h.vmId), h]));
  const miss = keys.filter((k) => !inUserScope(req.user, snap, k.vcenterId) || !active.has(holdKey(k.vcenterId, k.vmId))).length;
  if (miss) return res.status(404).json({ ok: false, reason: `찾을 수 없는 보류가 ${miss}건 있어 아무것도 풀지 않았습니다 — 이미 풀렸거나 기한이 지났을 수 있습니다(목록을 다시 받아 주세요).`, missing: miss });
  const ro = keys.filter((k) => !inUserWriteScope(req.user, snap, k.vcenterId)).length;
  if (ro) return res.status(403).json({ ok: false, reason: `쓰기 범위 밖 vCenter 의 보류가 ${ro}건 있어 아무것도 풀지 않았습니다.` });
  // 결정 1: 판이 다른 보류가 하나라도 있으면 409 · 아무것도 풀지 않는다(조회 밖 404 · 쓰기 밖 403 뒤 — 존재 · 권한 판정이 먼저)
  const changed = keys.filter((k) => holdRev(active.get(holdKey(k.vcenterId, k.vmId))) !== k.at).length;
  if (changed) return res.status(409).json(HOLD_CHANGED(changed));
  const r = releaseHolds(keys);   // 위 판정과 같은 동기 구간(await 없음) — 그 사이 다른 쓰기가 끼지 않는다
  if (!r.ok) return res.status(r.status).json({ ok: false, reason: r.reason, ...codeOf503(r) });
  if (r.released.length) logAuditMany(releaseAuditLines(r.released, { user: req.user?.username, ip: req.ip }));
  res.json({ ok: true, released: r.released.length });
});

api.get('/tools/snapshots/history/vm', requirePerm('tools'), async (req, res) => {
  const snap = store.get();
  const vcenterId = typeof req.query.vcenterId === 'string' ? req.query.vcenterId : '';
  const vmId = typeof req.query.vmId === 'string' ? req.query.vmId.slice(0, 200) : '';
  // 범위 밖 vCenter 는 404(존재 은닉) — scopedVcenterIds 교집합과 같은 판정(inUserScope)
  if (!vcenterId || !vmId || !inUserScope(req.user, snap, vcenterId) || !(snap.vcenters || []).some((v) => String(v.id) === vcenterId)) {
    return res.status(404).json({ ok: false, reason: '찾을 수 없습니다.' });
  }
  try {
    const h = await vmHistory({ vcenterId, vmId, days: clampDays(req.query.days, 30) });
    if (!h) return res.json({ ok: true, available: false });
    res.json({ ok: true, available: true, ...h });
  } catch (e) {
    res.status(500).json({ ok: false, reason: String(e?.message || e).slice(0, 200) });
  }
});
}

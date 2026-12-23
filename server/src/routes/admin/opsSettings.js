// 감사·알림·일일리포트·인증서·이상탐지·세션보안·OS스캔·프로비저닝 저장 — admin.js(구 2,410줄) 분할(v2.285.0). 본문은 원본 그대로, 등록 순서는 admin.js 호출 순서가 보존한다.
import { listEdgeAuditAgents, readEdgeAudit, readEdgeAuditMany } from '../../central/edgeAudit.js';   // D11 · D12 엣지 작업 기록
import { edgeAuditCorpResolver, groupEdgesByCorp } from '../../central/edgeAuditCorp.js';   // v3.111 A11: 법인별로 모아 보기
import { config, loadVcenterConfig } from '../../config.js';
import { verifyUserOtp, getUser, listUsers } from '../../auth/auth.js';
import { saveSessionSecurity, loadConfiguredSecurity, managedAdminOwners, sessionSecurityRecovery } from '../../security/securitySettings.js';
import { loadSecretsPolicy, saveSecretsPolicy, migrateSecretFiles, SECRET_FILES } from '../../security/secretVault.js';
import { saveOsScanSettings, runOsScanNow, osScanStatus, osScanWriteRefusal } from '../../inventory/osScanner.js';
import { getOsResults, osSummary, registryVcIds } from '../../inventory/osStore.js';
import { osScanEdgeList, osScanEdgeMissing } from '../../central/osScanEdge.js';   // v3.73 실제 OS 5단계 — 엣지별 게스트 조회 수신 상태
import { buildOsProbe } from '../../inventory/osProbe.js';   // v3.54(실제 OS 1단계 실측)
import { natureState, natureFlagsOf, natureScopeRev } from '../../inventory/natureManual.js';   // v3.80 VM 성격 수동 지정
import { osLatestBatch } from '../../inventory/osRecorder.js';   // 제품 정보를 읽지 못한 VM 의 마지막 제품 정보(자동 판정 — vmNature.autoProductOf)
import { osUnreadableRetryMs } from '../../inventory/guestDetail.js';
import { listRegistry } from '../../vcenter/registry.js';
import { statusViewOf as vmCfgStatusOf } from '../../vmcfg/cache.js';   // 수집 작업자가 수집한 vCenter 의 줄도(P-M1)
import { isMockMode } from '../../mock/demo/flags.js';
import { listAudit, logAudit, listAuditArchive, auditArchivePath, AUDIT_RETENTION_DAYS, searchAuditRange, verifyAuditFiles } from '../../audit.js';
import { loginHistorySummary, parseLoginRange } from '../../security/loginHistory.js'; // v2.912: 설정 › 로그 › 최근 로그인 · 로그인 횟수
import { alertStatus, saveAlertConfig, alertConfigWriteRefusal, testAlert, getAnomalySettings, saveAnomalySettings } from '../../alerts.js';
import { createJob as createProvisionJob } from '../../provision/jobs.js';
import { updateSaved, removeSaved, getSaved } from '../../provision/saved.js';
import { store } from '../../store.js';
import { inUserWriteScope, inUserScope, scopedVcenterIds, isFullReadWriteScope } from '../../auth/scope.js';
import { ssrfBlockReasonResolved } from '../../collector/registry.js';
import { dailyReportStatus, saveDailyReportSettings, runDailyReportNow, dailyReportWriteRefusal } from '../../reports/dailyReport.js';
import { unreadMark } from '../settingsUnreadMark.js';   // 112회차: 조회 응답의 읽기 오류 표지
import { refreshCerts } from '../../security/certMonitor.js';
import { adminOnly, requireSettingsOwner, fullScopeOnlyWith, SETTINGS_OWNER_FULL_SCOPE_REASON, SETTINGS_OWNER_WRITE_SCOPE_REASON } from './shared.js';
import { mergeScopedMap, filterScopedMap, denyScopedRun, denyFleetWrite, writeMergeScope } from '../../auth/scopeMerge.js'; // v2.606 AUTHZ2606-07
import { todayStamp } from "../../util/dayKey.js";
import { csvLine } from '../../util/csv.js'; // v2.741(WEB-02 후속): CSV 수식 가드 한 벌
import { requirePerm as requireCsvPerm } from '../../auth/auth.js';
import { textFields } from '../../util/coercionTrap.js';   // 163회차: 본문 값이 객체 · 배열이면 String()/Number()/.trim() 이 던져 500 이었다 — 400
// v2.643: CSV·텍스트 가져오기/내보내기는 관리자 이상 + 'data.csv' 권한(super_admin 항상, admin 은 권한 설정에서 끌 수 있다).
const csvPerm = requireCsvPerm('data.csv');

/*
 * v2.604 AUTHZ-2604-05: 범위 제한 admin 에게 범위 밖 vCenter 의 발생 중·최근 알림(제목에 VM·호스트·DS 이름)을 주지 않는다 —
 *   같은 파일의 /os-scan(v2.599 AUTHZ-2599-05)·/tools/report/alerts 와 같은 기준. 귀속을 알 수 없는 항목
 *   (예: 해소 기록의 host:·ds: 키)은 **빼고 개수를 밝힌다**(범위 밖일 수 있다 — 추측으로 넣지 않는다).
 *   ⚠ 정직 기록: 전역 채널 설정(config — vCenter별 임계 등)은 그대로 준다(저장이 전역이라 범위로 나눌 축이 없다).
 *   v2.622(감사 SEC-01): 그 저장(PUT)과 테스트 발송은 이제 전체 범위 계정만이다(아래 fleetOnly).
 *   v2.732(점검 2회차 B3-03): 그래서 v2.604 가 웹훅 URL 을 그대로 준 근거('가리면 폼이 빈 값으로 덮어쓴다')는 범위 관리자에게는
 *   사라졌다 — 범위 관리자는 저장할 수 없다. Slack·Teams·웹훅 URL 은 그 자체가 **쓰기 자격증명**(운영 채널에 가짜 알림을 보낸다)이라
 *   범위 계정에는 `url:''` + `hasUrl`·`urlHidden` 만 준다(형제 /tools/report/alerts 는 처음부터 '설정 여부만' 이다). 전체 범위 admin 은
 *   편집 폼에 원문이 필요하므로 그대로다.
 */
/** v3.54(실제 OS 1단계 실측) — 아래 GET /os-scan/probe 의 본문(범위 · 요청 필터 · 집계). 테스트가 직접 부른다. */
//   점검 1회차: 수집 상태는 vCenter 마다 statusOf 로 — vmCfgStatus() 는 64개로 자르므로 65번째부터 상태가 '없음' 이 됐다(재현).
//   이 포탈의 수집 설정(collect)과 데모 여부를 함께 싣는다 — 화면이 주기 숫자를 박지 않고, 꺼짐 · 데모를 '수집 전' · '엣지 수집' 으로 단정하지 않게.
//   collect 는 **이 포탈이 직접 수집하는 vCenter** 의 설정이다(엣지 수집 vCenter 는 그 엣지의 설정을 따른다 — 화면이 그렇게 말한다).
/** 등록부 vCenter 별 수집 모드(35회차 — 점검 중 위임 vCenter 의 스냅샷 항목에는 수집 경로가 없다). 못 읽으면 null(예전처럼 스냅샷만). */
function registryModes() {
  try { return new Map(listRegistry().map((v) => [String(v.id), v.collectMode === 'site' ? 'site' : 'direct'])); } catch { return null; }
}

/** vcenterId 별 개수(범위 안만). */
function countBy(list, ok) {
  const m = new Map();
  for (const x of Array.isArray(list) ? list : []) { if (x && ok(x.vcenterId)) m.set(String(x.vcenterId), (m.get(String(x.vcenterId)) || 0) + 1); }
  return m;
}

export function scopedOsProbe(user, snap, { vcenterId = '', statuses = null, now = Date.now(), settings = config, demo = isMockMode() } = {}) {
  const allowed = scopedVcenterIds(user, snap);
  const okVc = (id) => (!allowed || allowed.has(String(id))) && (!vcenterId || String(id) === vcenterId);
  const vms = (snap?.vms || []).filter((v) => okVc(v.vcenterId));
  const vcenters = (snap?.vcenters || []).filter((vc) => okVc(vc.id));
  const src = Array.isArray(statuses) ? statuses : vcenters.map((vc) => { const s = vmCfgStatusOf(vc.id); return s ? { vcenterId: vc.id, ...s } : null; });
  const st = src.filter((x) => x && okVc(x.vcenterId));
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const ns = natureState();   // v3.80 지정 목록 · 표지를 같은 읽기에서(반증 E 3회차 R-2)
  // 저장소 행 — 못 여는 중(null) · 조회가 던짐(집계는 그 VM 을 '행 없음' 으로 센다)을 기억해 표지로 알린다(디버깅 4회차: Summary · VM 목록 · 지정 목록에는 표지가 있는데 이 카드만 수가 조용히 달랐다)
  const latestOf = osLatestBatch(); let storeErr = !latestOf;
  const probe = buildOsProbe(vms, vcenters, st, {
    // 31회차: vCenter 별 호스트 수 — 인벤토리가 실렸는가(VM 0 인 점검 중 vCenter 를 '인벤토리 없음' 으로 말하지 않게).
    // v3.62: 호스트(같은 범위)의 ESXi 판 — 원인 미상 분해가 VM 의 호스트 판으로 센다.
    // v3.80: 성격은 수동 지정을 더한 판정(Summary · VM 목록과 같은 vmNature.js) — 지정 수만 싣는다(이름 · 사유 · 지정자는 싣지 않는다)
    now, hostCounts: countBy(snap?.hosts, okVc), collectModes: registryModes(), hosts: (Array.isArray(snap?.hosts) ? snap.hosts : []).filter((h) => h && typeof h === 'object' && okVc(h.vcenterId)), natures: ns.map,
    latestOf: latestOf ? (vm) => { try { return latestOf(vm); } catch (e) { storeErr = true; throw e; } } : null,
  });
  return {
    ...probe,
    // 저장소는 제품 정보 읽기가 거부된 VM 의 판정에만 쓴다 — 그런 VM 이 없으면 수에 영향이 없어 알리지 않는다
    ...(storeErr && probe.total.vappUnreadable > 0 ? { storeUnavailable: true } : {}),
    collect: { cfgEnabled: !!settings.vmCfgScan, osEnabled: !!settings.vmOsScan, refreshMs: num(settings.vmOsRefreshMs), perCycle: num(settings.vmOsPerCycle), unreadableRetryMs: settings.vmOsScan ? osUnreadableRetryMs(settings.vmOsRefreshMs) : null },   // 23회차: 꺼졌으면 다시 묻지 않는다
    ...(demo ? { demo: true } : {}),
    ...(allowed ? { scoped: true } : {}),
    ...natureFlagsOf(ns, allowed),   // v3.80 지정 파일 못 읽음 · 손상(수에 지정이 빠졌을 수 있다 — 5축 M1 · 반증 E A3)
    // 기동 뒤 한 번도 못 읽음이면 수동 지정 수를 모른다(0 이 아니다 · 3회차 화면 확인) — buildOsProbe 의 natureManual 을 null 로 덮는다(카드가 칸을 그리지 않는다)
    ...(ns.neverRead ? { natureManual: null } : {}),
    // 판 번호(시안 real-os-nature ③ — 이름 · 사유 · 지정자 없이 수와 판만): 전체 범위는 지정 파일이 마지막으로 낸 판, 범위 계정은 범위 안 지정의 가장 큰 판
    //   (디버깅 3회차: 범위 밖 법인의 지정이 바뀐 것이 범위 계정의 판 번호로 보였다)
    natureRev: natureScopeRev(ns, allowed),
  };
}
export function alertVcenterOf(a, allowed) {
  if (!a || typeof a !== 'object') return null;
  if (typeof a.vcenterId === 'string' && a.vcenterId) return a.vcenterId;
  // vcenterId 필드가 없는 규칙(vc:·ramoc:·vcpuoc:·massoff:)은 키에 vCenter id 가 들어 있다.
  //   ⚠ 콜론으로 split 하지 않는다(vCenter id 에 콜론이 올 수 있다 — v2.598 VC2598 규약) — 허용 id 로 접두 대조.
  const key = typeof a.key === 'string' ? a.key : '';
  for (const pre of ['vc:', 'ramoc:', 'vcpuoc:', 'massoff:']) {
    if (!key.startsWith(pre)) continue;
    const rest = key.slice(pre.length);
    for (const id of allowed) {
      if (pre === 'vc:' || pre === 'massoff:' ? rest === id : rest.startsWith(`${id}:`)) return id;
    }
    return null;
  }
  return null;
}
/** v2.732 B3-03: 채널 설정의 URL(웹훅 = 쓰기 자격증명)을 비우고 '설정돼 있는가' 만 남긴다. 다른 필드(enabled 등)는 그대로. */
export function hideChannelUrls(config) {
  if (!config || typeof config !== 'object' || !config.channels || typeof config.channels !== 'object') return config;
  const channels = {};
  for (const [k, ch] of Object.entries(config.channels)) {
    if (ch && typeof ch === 'object' && Object.hasOwn(ch, 'url')) {
      const has = typeof ch.url === 'string' ? ch.url.trim() !== '' : !!ch.url;
      channels[k] = { ...ch, url: '', hasUrl: has, urlHidden: true };
    } else channels[k] = ch;
  }
  return { ...config, channels, urlsHidden: true };
}
export function scopeAlertStatus(st, allowed) {
  if (!allowed || !st) return st;
  const keep = (a) => { const vc = alertVcenterOf(a, allowed); return !!vc && allowed.has(vc); };
  const firing = (st.firing || []).filter(keep);
  const recent = (st.recent || []).filter(keep);
  return { ...st, config: hideChannelUrls(st.config), firing, recent, scoped: true,
    omittedOutOfScope: { firing: (st.firing || []).length - firing.length, recent: (st.recent || []).length - recent.length } };
}

// v2.622(감사 SEC-01): 알림 채널(웹훅 URL)·규칙 전체와 일일 헬스체크 리포트는 전 법인 공용 설정이다 — 범위 admin 이
//   PUT /alerts 로 웹훅을 자기 주소로 바꾸면 전 법인 알림·전 함대 일일 리포트가 그리로 나갔다(형제 PUT /anomaly 는 전역 값을
//   ignoredGlobal 로 막는데 이 경로는 통째로 교체했다). 쓰기·즉시 발송은 전체 범위 계정만. 조회(GET)는 그대로(v2.604 정책).
const fleetOnly = fullScopeOnlyWith('알림 채널·규칙과 일일 헬스체크 리포트는 전 법인 공용 설정이라 전체 범위(vCenter 제한 없는) 계정만 바꾸거나 발송할 수 있습니다.');

/**
 * v2.744(감사 AUTHZ-02): 소유자 목록에 **범위가 지정된 로컬 계정**이 있으면 저장은 그대로 하되(막지 않는다 — 범위를 나중에 풀 수 있다)
 * 응답에 경고를 싣는다. 그 계정은 소유자 등급 라우트에서 403 이다(requireSettingsOwner 가 전체 범위만 통과시킨다) — 조용히 두면
 * 관리자는 '소유자로 넣었는데 왜 안 되나' 를 알 수 없다. AD 계정은 로컬 레코드가 없어 미리 판정하지 못한다(경고하지 않는다).
 */
export function scopedOwnerWarnings(owners) {
  const snap = store.get();
  const out = [];
  for (const name of Array.isArray(owners) ? owners : []) {
    let rec = null;
    try { rec = getUser(String(name)); } catch { rec = null; }
    if (!rec) continue;
    // 결정 반영 재확인 N2(2026-11-19): 소유자 GET · 쓰기는 이제 **쓰기 범위도 전체**여야 통과한다(requireSettingsOwner — isFullReadWriteScope).
    //   예전에는 조회 범위만 봐서 쓰기 범위가 일부 법인인 소유자를 경고하지 않았다 → 'UI 목록에 그런 계정뿐이면 아무도 설정을 못 연다' 가 경고 없이 성립.
    //   판정은 게이트와 같은 하나(isFullReadWriteScope) · 판정이 던지면 경고한다(거부 기본값과 같은 쪽).
    let readScoped = true;
    try { readScoped = !!scopedVcenterIds(rec, snap); } catch { readScoped = true; }
    if (readScoped) out.push({ username: String(name), reason: SETTINGS_OWNER_FULL_SCOPE_REASON });
    else if (!isFullReadWriteScope(rec, snap)) out.push({ username: String(name), reason: SETTINGS_OWNER_WRITE_SCOPE_REASON, writeScope: 'partial' });
  }
  return out;
}

export function registerOpsSettings(adminRouter) {

// Audit log viewer (누가 언제 무엇을 했는지).
// v2.607 AUTHZ2607-07: 감사 로그는 전 사용자·전 법인 작업 기록이고 target 에 vCenter 축이 없는 항목이 많아 나눌 수
//   없다 — 범위 계정 403(v2.525 규약. 같은 파일 /alerts 는 범위로 거른다).
// v2.932(점검 C1-04): 거부는 fullScopeOnlyWith 모양({ok,error,reason}) — 예전 본문의 `requiredOwner:true` 때문에 화면(AccessDenied)이
//   '설정 소유 계정 목록에 등록하라' 는 틀린 원인 · 틀린 조치를 말했다(실제 원인은 범위 — admin/shared.js v2.744 규약). 아래 /login-history 도 같다.
const auditFullScope = fullScopeOnlyWith('감사 로그는 전 사용자·전 법인 기록이라 전체 범위(vCenter 제한 없는) 계정만 볼 수 있습니다.');
const loginHistoryFullScope = fullScopeOnlyWith('로그인 기록은 전 사용자의 접속 기록이라 전체 범위(vCenter 제한 없는) 계정만 볼 수 있습니다.');
adminRouter.get('/audit', adminOnly, auditFullScope, async (req, res) => {
  const qs = (v) => (typeof v === 'string' ? v.slice(0, 200) : '');
  // v3.111(A12 — D12 '보관 3년'): 기간(from · to)을 주면 보관 파일까지 찾는다(시간 기준 양보 · 바이트 · 맞은 줄 상한). 없으면 예전처럼 지금 파일.
  if (req.query.from != null || req.query.to != null) {
    const r = await searchAuditRange({ from: qs(req.query.from), to: qs(req.query.to), limit: req.query.limit, offset: req.query.offset, user: qs(req.query.user), q: qs(req.query.q), result: qs(req.query.result) });
    if (!r.ok) return res.status(400).json({ ok: false, error: 'bad-range', reason: r.reason });
    return res.set('Cache-Control', 'no-store').json(r);
  }
  res.json(listAudit({ limit: req.query.limit, offset: req.query.offset, user: qs(req.query.user), q: qs(req.query.q), result: qs(req.query.result) }));
});
// v3.111(A10): 이 포탈 작업 기록의 줄 이음 검사(보관 파일 오래된 달 → 지금 파일). 끊긴 곳 · 새로 시작한 곳의 위치를 돌려준다 — 버튼으로만(폴링 금지).
adminRouter.get('/audit/verify', adminOnly, auditFullScope, async (_req, res) => {
  const r = await verifyAuditFiles();
  res.set('Cache-Control', 'no-store').status(r.ok ? 200 : (r.code === 'busy' ? 409 : 500)).json(r);
});

// v3.102(결정 D12 — 보관 3년): 지금 파일에서 밀려난 줄을 담은 달별 보관 파일. 목록과 한 달치 내려받기 — 감사 로그와 같은 게이트.
//   내려받기는 민감한 조회(D11)라 미들웨어가 '내보내기 · 내려받기' 줄을 남긴다. 달은 YYYY-MM 형식만(경로 조각 거부 — auditArchivePath).
adminRouter.get('/audit/archive', adminOnly, auditFullScope, (_req, res) => {
  res.set('Cache-Control', 'no-store').json({ ok: true, retentionDays: AUDIT_RETENTION_DAYS, files: listAuditArchive() });
});
adminRouter.get('/audit/archive/:month/download', adminOnly, auditFullScope, (req, res) => {
  const f = auditArchivePath(req.params.month);
  if (!f) return res.status(404).json({ ok: false, error: 'not-found' });
  res.set('Cache-Control', 'no-store');
  res.download(f, `audit-${req.params.month}.ndjson`);
});

// 결정 D11 · D12(2026-12-19): 엣지(법인 포탈)가 올린 작업 기록 — 감사 로그와 같은 게이트(전 법인 · 전 사용자 기록).
//   엣지 목록(GET /audit/edges)과 한 엣지 · 한 달 조회(GET /audit/edges/:key). 키 · 달 형식이 틀리면 400, 파일을 못 읽으면 503.
adminRouter.get('/audit/edges', adminOnly, auditFullScope, (_req, res) => {
  // v3.111(A11): 엣지마다 법인(근거 — 수집 서버 등록부 · 맡은 vCenter 의 DataCenter)과 법인 묶음 목록을 함께 싣는다.
  const g = groupEdgesByCorp(listEdgeAuditAgents(), edgeAuditCorpResolver());
  res.set('Cache-Control', 'no-store').json({ ok: true, retentionDays: AUDIT_RETENTION_DAYS, edges: g.edges, corps: g.corps });
});
// v3.111(A11): 한 법인(그 법인 엣지들) · 한 달(수신 달)을 합쳐 본다. 법인 id 는 위 목록의 것('_unknown' = 법인 모름). 모르는 법인은 404.
adminRouter.get('/audit/corps/:corp', adminOnly, auditFullScope, async (req, res) => {
  const qs = (v) => (typeof v === 'string' ? v.slice(0, 200) : '');
  const g = groupEdgesByCorp(listEdgeAuditAgents(), edgeAuditCorpResolver());
  const c = g.corps.find((x) => x.id === String(req.params.corp || ''));
  if (!c) return res.status(404).json({ ok: false, error: 'not-found', reason: '그 법인의 엣지 작업 기록이 없습니다.' });
  const r = await readEdgeAuditMany({ keys: c.keys, month: qs(req.query.month), user: qs(req.query.user), q: qs(req.query.q), result: qs(req.query.result), limit: req.query.limit, offset: req.query.offset });
  if (!r.ok) return res.status(400).json({ ok: false, error: 'bad-request', reason: '달(YYYY-MM) 형식이 맞지 않습니다.' });
  res.set('Cache-Control', 'no-store').json({ ...r, corp: { id: c.id, name: c.name, keys: c.keys } });
});
adminRouter.get('/audit/edges/:key', adminOnly, auditFullScope, async (req, res) => {
  const qs = (v) => (typeof v === 'string' ? v.slice(0, 200) : '');
  const r = await readEdgeAudit({ key: req.params.key, month: qs(req.query.month), user: qs(req.query.user), q: qs(req.query.q), result: qs(req.query.result), limit: req.query.limit, offset: req.query.offset });
  if (!r.ok && r.code === 'bad-request') return res.status(400).json({ ok: false, error: 'bad-request', reason: '엣지 키 · 달(YYYY-MM) 형식이 맞지 않습니다.' });
  if (!r.ok) return res.status(503).json({ ok: false, error: 'edge-audit-unreadable', code: 'edgeAuditUnreadable', reason: '엣지 작업 기록 파일을 읽지 못했습니다(권한 · 디스크를 확인하세요).' });
  res.set('Cache-Control', 'no-store').json(r);
});

// v2.912 — 로그인 기록(설정 › 로그 › 최근 로그인 · 로그인 횟수). 전 사용자의 로그인 시각·IP 라 감사 로그와 같은 기준이다:
//   관리자 + 전체 범위 계정만(범위 계정 403). 집계는 메모리 배열 한 번 훑기라 캐시하지 않는다(화면은 열 때 · 버튼으로만 부른다).
adminRouter.get('/login-history', adminOnly, loginHistoryFullScope, (req, res) => {
  const now = Date.now();
  const range = parseLoginRange(req.query.from, req.query.to, now);
  if (range?.error) return res.status(400).json({ ok: false, error: 'bad-range', reason: range.error });
  let accounts = [];
  try { accounts = listUsers().map((u) => ({ username: u.username, name: u.name, role: u.role })); } catch { accounts = []; }
  res.json({ ok: true, authEnabled: config.auth.enabled, ...loginHistorySummary({ now, range, accounts }) });
});

// Alerting: config + current firing/recent, save config, send a test notification.
// 112회차: 알림 설정 파일을 못 읽은 동안 config 는 저장된 값이 아니라 기본값(채널 꺼짐 · 웹훅 주소 없음)이다 — 표지를 실어 화면이 그 기본값 폼의 저장을 잠그게 한다
//   (다시 읽힌 뒤의 저장이 웹훅 주소 · 임계를 보존본 없이 덮는다 — 409 는 읽기 오류가 이어지는 동안만 막는다).
adminRouter.get('/alerts', adminOnly, (req, res) => res.json({ ...scopeAlertStatus(alertStatus(), scopedVcenterIds(req.user, store.get())), ...unreadMark(alertConfigWriteRefusal()) }));
adminRouter.put('/alerts', adminOnly, fleetOnly, async (req, res) => {
  // 웹훅 URL은 서버가 대신 POST하는 주소 — SSRF resolved 가드(DNS 해석 결과까지)로 검증.
  // 루프백/링크로컬로 해석되는 이름을 저장해 두고 알림이 내부를 찌르는 우회를 차단한다.
  for (const key of ['slack', 'webhook', 'teams']) {
    const url = req.body?.channels?.[key]?.url;
    if (url) {
      const ssrf = await ssrfBlockReasonResolved(url);
      if (ssrf) return res.status(400).json({ ok: false, reason: `${key} 웹훅 URL: ${ssrf}` });
    }
  }
  const unreadable = alertConfigWriteRefusal();   // 103회차 F12: 읽기 오류 중 저장 거절 — 사유를 화면까지
  if (unreadable) return res.status(409).json(unreadable);
  res.json({ ok: true, config: saveAlertConfig(req.body || {}) });
});
adminRouter.post('/alerts/test', adminOnly, fleetOnly, async (req, res) => res.json(await testAlert(req.user?.username)));

// 일일 헬스체크 리포트 — 스케줄 설정 + 즉시 발송(테스트).
adminRouter.get('/report/daily', adminOnly, (_req, res) => res.json({ ...dailyReportStatus(), ...unreadMark(dailyReportWriteRefusal()) }));   // 112회차: 못 읽은 동안 설정은 기본값(꺼짐) — 화면이 저장을 잠근다
adminRouter.put('/report/daily', adminOnly, fleetOnly, (req, res) => {
  { const no = dailyReportWriteRefusal(); if (no) return res.status(503).json(no); }   // 107회차: 설정 파일 읽기 오류 중에는 저장하지 않는다(사유를 화면까지)
  const s = saveDailyReportSettings(req.body || {});
  logAudit({ user: req.user?.username || 'unknown', action: '일일 리포트 설정 변경', detail: `enabled=${s.enabled} ${String(s.hour).padStart(2, '0')}:${String(s.minute).padStart(2, '0')}` });
  res.json({ ok: true, settings: s });
});
adminRouter.post('/report/daily/run', adminOnly, fleetOnly, async (req, res) => {
  // v2.743(감사 TIMING-04): 화면의 '지금 발송(테스트)' — 정한 시각 전이면 그날 예약 발송을 건너뛰게 만들지 않는다(dailyReport.js).
  const r = await runDailyReportNow({ manual: true });
  logAudit({ user: req.user?.username || 'unknown', action: '일일 리포트 수동 발송', detail: (r.results || []).join(', ') || r.reason || '' });
  res.json(r);
});

// TLS 인증서 만료 감시 — 온디맨드 새로고침(12시간 주기 외 즉시 재프로브).
adminRouter.post('/certs/refresh', adminOnly, async (req, res) => {
  // v2.632 AX3-07: 전 법인 등록 엔드포인트로 TLS 프로브를 즉시 실행한다 — 범위 계정은 403(v2.607 AUTHZ2607-06 규약).
  if (denyScopedRun(req, res, '인증서 즉시 재확인')) return;
  const r = await refreshCerts();
  logAudit({ user: req.user?.username || 'unknown', action: '인증서 프로브 새로고침', detail: `${(r.items || []).length}건` });
  res.json({ ok: true, count: (r.items || []).length, at: r.at });
});

// 이상동작 탐지(동시 다운) — vCenter별 임계 설정.
// v2.606 AUTHZ2606-07 · LEFT2606-03: perVcenter 는 vCenter 축이 있으므로 범위 제한 admin 에게는 **범위 안 키만** 보이고,
//   PUT 은 범위 밖 키를 직전 값 그대로 보존한다(mergeScopedMap — v2.605 vmSeries·curUser 와 같은 규약). 예전에는 GET 이
//   전량을 주고 PUT 이 통째로 교체해 다른 법인 임계가 지워졌다. 전역 enabled·threshold(전 법인 공용)는 범위 계정이
//   보내도 **바꾸지 않고** 그 사실을 응답에 밝힌다(ignoredGlobal). 전체 범위 admin 은 예전 그대로.
function scopeAnomaly(st, allowed) {
  if (!allowed) return st;
  return { ...st, perVcenter: filterScopedMap(st.perVcenter || {}, allowed), scoped: true };
}
adminRouter.get('/anomaly', adminOnly, (req, res) => res.json(scopeAnomaly(getAnomalySettings(), scopedVcenterIds(req.user, store.get()))));
adminRouter.put('/anomaly', adminOnly, (req, res) => {
  const allowed = writeMergeScope(req);   // 전체 점검 7회차: 병합 · 전역 필드는 쓰기 범위(응답 가림은 조회 범위)
  const body = req.body || {};
  if (!allowed) return res.json({ ok: true, settings: saveAnomalySettings(body) });
  const before = getAnomalySettings();
  const m = mergeScopedMap(before.perVcenter, body.perVcenter, allowed);
  const ignoredGlobal = [];
  if (body.enabled !== undefined && (body.enabled !== false) !== before.enabled) ignoredGlobal.push('enabled');
  if (body.threshold !== undefined && body.threshold !== '' && Number(body.threshold) !== before.threshold) ignoredGlobal.push('threshold');
  const settings = saveAnomalySettings({ enabled: before.enabled, threshold: before.threshold, perVcenter: m.merged });
  res.json({
    ok: true, settings: scopeAnomaly(settings, scopedVcenterIds(req.user, store.get())),
    ...(m.ignored.length ? { ignoredOutOfScope: m.ignored.length } : {}),
    ...(ignoredGlobal.length ? { ignoredGlobal, ignoredReason: '전역 임계·사용 여부는 전 법인 공용이라 전체 범위(vCenter 제한 없는) 계정만 바꿀 수 있습니다 — 적용하지 않았습니다.' } : {}),
  });
});

// 세션 보안(유휴 자동 로그아웃) — 조회는 자유, 변경은 OTP 재인증 + 감사 기록.
// 편집 UI에는 '설정된' 소유 계정만(자동 포함된 중앙 배포 admin은 별도 autoOwners로 읽기전용 안내).
// ── 자격증명 저장 방식(평문/암호화, v2.296) ─────────────────────────────────
// 설정 소유자 전용 + 변경 시 본인 OTP 재인증(세션 보안과 동일 게이트). GET 은 현재 정책과
// 마이그레이션 대상 파일 목록(커버리지 투명성)을 내려준다.
adminRouter.get('/secrets/policy', adminOnly, requireSettingsOwner, (_req, res) => {
  res.json({ ok: true, policy: loadSecretsPolicy(), files: SECRET_FILES, keySource: process.env.SECRETS_KEY ? 'env' : 'file' });
});
adminRouter.put('/secrets/policy', adminOnly, requireSettingsOwner, (req, res) => {
  const username = req.user?.username || 'unknown';
  if (config.auth.enabled) {
    // 재인증 실패는 403(401 이면 프론트 공통 처리가 '세션 만료'로 오인해 강제 로그아웃 — v2.277 컨벤션).
    const v = verifyUserOtp(username, req.body?.otp);
    if (!v.ok) return res.status(403).json({ ok: false, reason: v.reason, needEnroll: !!v.needEnroll });
  }
  const before = loadSecretsPolicy();
  let after;
  try {
    after = saveSecretsPolicy({ mode: req.body?.mode, level: req.body?.level, algorithm: req.body?.algorithm ?? '' });
  } catch (e) { return res.status(e?.status === 503 ? 503 : 400).json({ ok: false, reason: e.message, ...(e?.status === 503 ? { code: e.code } : {}) }); }   // 임시 키(key-ephemeral)는 입력 오류가 아니다
  // 정책 저장 직후 기존 저장분 일괄 전환(평문→암호화/암호화→평문/레벨·알고리즘 변경 재봉인).
  // 자기서술 암호문이라 부분 실패해도 혼재 상태로 정상 동작 — 실패 파일은 응답으로 보고.
  const mig = migrateSecretFiles(after);
  const lbl = (p) => (p.locked ? '정책 읽기 실패(잠금)' : p.mode === 'encrypted' ? `암호화(L${p.level}${p.algorithm ? `·${p.algorithm}` : ''})${p.recovered ? '(복구값)' : ''}` : `평문${p.recovered ? '(복구값)' : ''}`); // S-07: 잠금·복구 상태를 '평문' 으로 적지 않는다
  logAudit({
    user: username, action: '자격증명 저장 방식 변경', target: 'secrets/policy',
    detail: `${lbl(before)} → ${lbl(after)} · 전환 파일 ${mig.files.filter((f) => f.changed).length}/${mig.files.length}${mig.errors.length ? ` · 실패 ${mig.errors.length}` : ''}`,
    ip: req.ip || '',
  });
  res.json({ ok: true, policy: after, migration: mig });
});

// v2.744(감사 후속 FB-3): 조회에도 ownerWarnings — 저장 응답에만 있으면, 이미 범위 계정이 소유자 목록에 든 현장은 화면을 열어도 그 사실을 모른다
//   (그 계정은 소유자 등급 라우트에서 403 이다). 저장 응답과 같은 함수(scopedOwnerWarnings)로 만든다.
adminRouter.get('/security/session', adminOnly, requireSettingsOwner, (_req, res) => {
  const cur = loadConfiguredSecurity();
  const ownerWarnings = scopedOwnerWarnings(cur.settingsOwners);
  const recovery = sessionSecurityRecovery();   // 98회차: 본 파일 대신 직전 값 · 신뢰 사본 · 엄격 값으로 도는 중이면 그 사실(화면의 값이 파일 값이 아니다)
  res.json({ ...cur, autoOwners: managedAdminOwners(), ...(ownerWarnings.length ? { ownerWarnings } : {}), ...(recovery ? { recovery } : {}) });
});
adminRouter.put('/security/session', adminOnly, requireSettingsOwner, (req, res) => {
  const username = req.user?.username || 'unknown';
  // 인증이 켜져 있으면 변경 시 본인 OTP 재인증을 강제(누가 바꿨는지 신원 확정 + 무단변경 방지).
  if (config.auth.enabled) {
    const v = verifyUserOtp(username, req.body?.otp);
    // 재인증 실패는 401 이 아니라 403(v2.277 확정 버그 수정) — 세션 토큰은 유효한데 재인증
    // OTP 만 틀린 상태다. 401 로 응답하면 프론트 공통 처리(api.js sendJson)가 '세션 만료'로
    // 판단해 setToken(null)+강제 로그아웃(다른 탭까지 연쇄)하고 실제 사유('OTP 코드가 일치하지
    // 않습니다')도 사라졌다. 로그인에 쓴 코드를 30초 안에 재사용하면 replay 방지로 흔히 발생.
    // 같은 파일의 다른 verifyUserOtp 재인증(중앙 배포 확인)도 403 컨벤션이다.
    if (!v.ok) return res.status(403).json({ ok: false, reason: v.reason, needEnroll: !!v.needEnroll });
  }
  const before = loadConfiguredSecurity();
  let after;
  try {
    after = saveSessionSecurity({ idleLogoutEnabled: req.body?.idleLogoutEnabled, idleLogoutMin: req.body?.idleLogoutMin, settingsOwners: req.body?.settingsOwners, loginPolicy: req.body?.loginPolicy, singleSession: req.body?.singleSession, demoSession: req.body?.demoSession,
      sessionWarnEnabled: req.body?.sessionWarnEnabled, sessionWarnMin: req.body?.sessionWarnMin, sessionExtendMin: req.body?.sessionExtendMin, sessionMaxHours: req.body?.sessionMaxHours,
      bareosSetupOtp: req.body?.bareosSetupOtp });
  } catch (e) {
    // 91회차(88회차 결정 — 권장안): 저장 예외의 상태를 살린다 — 읽기 오류 중 저장 거절(503 settings-unreadable)을 400(입력 오류)으로 바꾸면 화면이 '입력이 틀렸다' 로 읽는다.
    const st = Number(e?.status);
    return res.status(st >= 400 && st < 600 ? st : 400).json({ ok: false, reason: e.message, ...(e?.code ? { code: String(e.code).slice(0, 64) } : {}) });
  }
  const fmt = (s) => (s.idleLogoutEnabled ? `${s.idleLogoutMin}분` : '비활성');
  const polLabel = (p) => ({ otp_only: 'OTP 전용', otp_or_password: 'OTP+비밀번호(혼용)', password_only: '비밀번호 전용' }[p] || '기본(고권한 OTP 전용)');
  // Demo/Guest 중복 접속 모드 라벨(v2.294) — 감사 로그에 사람이 읽는 형태로 남긴다.
  const demoLabel = (m) => ({ allow: '중복 허용', single: '중복 차단(단일 세션)' }[m] || '전역 따름(기본)');
  const parts = [];
  if (fmt(before) !== fmt(after)) parts.push(`유휴 로그아웃 ${fmt(before)} → ${fmt(after)}`);
  if (before.settingsOwners.join(',') !== after.settingsOwners.join(',')) parts.push(`설정 소유 계정 [${before.settingsOwners.join(', ')}] → [${after.settingsOwners.join(', ')}]`);
  if ((before.loginPolicy || '') !== (after.loginPolicy || '')) parts.push(`로그인 방식 ${polLabel(before.loginPolicy)} → ${polLabel(after.loginPolicy)}`);
  if (!!before.singleSession !== !!after.singleSession) parts.push(`단일 세션 강제 ${before.singleSession ? 'ON' : 'OFF'} → ${after.singleSession ? 'ON' : 'OFF'}`);
  if ((before.demoSession || '') !== (after.demoSession || '')) parts.push(`Demo 중복 접속 ${demoLabel(before.demoSession)} → ${demoLabel(after.demoSession)}`);
  // 세션 만료 경고·연장(v2.428) — 무제한(0) 전환은 8시간 정책을 사실상 해제하므로 감사에 또렷이 남긴다.
  const warnLabel = (x) => (x.sessionWarnEnabled ? `${x.sessionWarnMin}분 전 경고 · ${x.sessionExtendMin}분 연장 · 총상한 ${x.sessionMaxHours ? `${x.sessionMaxHours}시간` : '무제한'}` : '비활성');
  if (warnLabel(before) !== warnLabel(after)) parts.push(`세션 만료 경고 ${warnLabel(before)} → ${warnLabel(after)}`);
  // v2.842: Bareos 자동 설정 쓰기 단계의 본인 OTP 재확인 — 끄는 것은 root SSH 쓰기의 2차 확인을 없애므로 또렷이 남긴다
  if (before.bareosSetupOtp !== after.bareosSetupOtp) parts.push(`Bareos 자동 설정 본인 OTP 재확인 ${before.bareosSetupOtp ? '켬' : '끔'} → ${after.bareosSetupOtp ? '켬' : '끔(OTP 없이 실행)'}`);
  logAudit({ user: username, action: '세션 보안/설정 접근 변경', target: 'security/session', detail: parts.join(' · ') || '변경 없음', ip: req.ip || '' });
  const ownerWarnings = scopedOwnerWarnings(after.settingsOwners);   // v2.744(감사 AUTHZ-02)
  res.json({ ok: true, settings: after, ...(ownerWarnings.length ? { ownerWarnings } : {}) });
});

// 실제 OS 인벤토리(게스트에서 읽은 실제 설치 OS) — 조회·설정·즉시 실행·결과·CSV.
// v2.599(AUTHZ-2599-05 후속): 범위 제한 admin 에게는 요약을 **그 범위 행으로** 다시 세고, 함대 전체 기준인
//   마지막 실행 결과(탐지 수·오류 문구·인증 정지 목록 — vCenter id 가 들어간다)는 null 로 두고 그 사실을 밝힌다.
// v2.606 AUTHZ2606-06: GET 과 PUT 응답이 **같은 함수**를 쓴다 — 예전 PUT 은 osScanStatus() 전체를 펼쳐 GET 이 가린
//   lastFound·lastErr(범위 밖 vCenter id·IP)·lastAuth·함대 summary 를 그대로 줬다.
function scopedOsScanStatus(req) {
  const st = osScanStatus();
  const allowed = scopedVcenterIds(req.user, store.get());
  // v3.73(5단계): 엣지가 로컬에서 조회해 올린 상태(엣지 이름 · 거부한 vCenter id 가 들어간다 — 전 법인 기준이라 범위 계정에는 싣지 않는다)
  if (!allowed) {
    let missing = null;
    try { missing = registryVcIds() === null ? null : osScanEdgeMissing(loadVcenterConfig().vcenters || []); } catch { missing = null; }   // 등록부를 못 읽으면 모른다(빈 목록으로 말하지 않는다)
    return { ...st, edges: osScanEdgeList(), edgesMissing: missing };
  }
  return { ...st, summary: osSummary((r) => allowed.has(String(r.vcenterId)), store.get()), lastFound: null, lastErr: null, lastAuth: null, lastSkipped: null, lastToolsCovered: null, edges: null, edgesMissing: null, scoped: true, fleetRunHidden: true }; // v2.732: lastSkipped 는 전 vCenter 목록 · v3.73 lastToolsCovered 도 전 vCenter 수
}
adminRouter.get('/os-scan', adminOnly, (req, res) => res.json({ ...scopedOsScanStatus(req), ...unreadMark(osScanWriteRefusal()) }));   // 112회차: 못 읽은 동안 settings 는 기본값 — 화면이 저장을 잠근다
// v2.606 AUTHZ2606-06: 스캔 설정은 전역이다 — 범위 admin 이 켠 주기 스캔은 전 vCenter 게스트에 로그인한다(v2.599 가 수동
//   실행에서 막은 것을 설정으로 우회). 범위 계정의 변경은 403(Horizon settings PUT v2.605 와 같은 판단).
adminRouter.put('/os-scan/settings', adminOnly, (req, res) => {
  if (denyFleetWrite(req, res, '실제 OS 스캔 설정은 전 법인 공용이고 전 vCenter 게스트에 로그인합니다 — 전체 범위(vCenter 제한 없는) 계정만 바꿀 수 있습니다.')) return;   // 전체 점검 2회차 V-1(조회 ∧ 쓰기 전체)
  { const no = osScanWriteRefusal(); if (no) return res.status(503).json(no); }   // 107회차: 설정 파일 읽기 오류 중에는 저장하지 않는다(사유를 화면까지)
  const status = scopedOsScanStatus(req);   // 예전과 같은 순서(저장 전 상태 + 저장 결과) — 전체 범위 admin 응답은 그대로
  res.json({ ok: true, ...status, settings: saveOsScanSettings(req.body || {}) });
});
// v2.599: 범위 제한 admin 의 즉시 스캔은 **범위 안 vCenter 하나**만 — 범위 밖 지정은 404(존재 은닉), 미지정은 400
//   (미지정이면 전 vCenter 를 돌아 범위 밖 게스트에 로그인한다).
adminRouter.post('/os-scan/run', adminOnly, textFields('vcenterId'), async (req, res) => {
  const vcId = String(req.body?.vcenterId || '');
  // 전체 점검 7회차: 게스트에 로그인하는 실행 — 조회 밖 404 → 쓰기 밖 403(전 vCenter 실행은 조회 ∧ 쓰기 전체만)
  const read = scopedVcenterIds(req.user, store.get());
  const allowed = writeMergeScope(req);
  if (allowed) {
    if (!vcId) return res.status(400).json({ ok: false, reason: '범위가 제한된 계정은 스캔할 vCenter 를 지정해야 합니다.' });
    if (read && !read.has(vcId)) return res.status(404).json({ ok: false, reason: 'vCenter 를 찾을 수 없습니다.' });
    if (!allowed.has(vcId)) return res.status(403).json({ ok: false, error: 'forbidden', reason: '조회 전용 범위 — 이 vCenter 는 실행 권한이 없습니다.' });
  }
  const r = await runOsScanNow(vcId);
  // v3.73(5단계 점검 중 발견 — 기존 결함): 결과의 summary 는 osSummary() **전 법인** 집계였다(범위 계정에 함대 스캔 수 · 계열 분포가 갔다). 범위 계정에는 그 범위로 다시 센다.
  const rd = read || allowed;
  res.json(rd && r && r.summary ? { ...r, summary: osSummary((x) => rd.has(String(x.vcenterId)), store.get()) } : r);
});
// v2.599(AUTHZ-2599-05): 범위 제한 admin 에게 범위 밖 vCenter VM 의 실제 OS(이름·호스트·커널)를 주지 않는다 —
//   요청 필터(?vcenterId)보다 **먼저** 범위 교집합(server/CLAUDE.md 규칙). 뺀 개수는 밝힌다.
function scopedOsRows(req) {
  const rows = getOsResults({ vcenterId: req.query.vcenterId || '', mismatch: req.query.mismatch === '1', snap: store.get() });   // v3.73(5축 M1): 지금 스냅샷의 이름 · 설정값 · 불일치
  const allowed = scopedVcenterIds(req.user, store.get());
  if (!allowed) return { rows, omitted: 0, scoped: false };
  const kept = rows.filter((r) => allowed.has(String(r.vcenterId)));
  return { rows: kept, omitted: rows.length - kept.length, scoped: true };
}
adminRouter.get('/os-scan/results', adminOnly, (req, res) => {
  const { rows, omitted, scoped } = scopedOsRows(req);
  res.json({ total: rows.length, items: rows.slice(0, 10000), ...(scoped ? { scoped: true, omittedOutOfScope: omitted } : {}) });
});
adminRouter.get('/os-scan/results.csv', csvPerm, adminOnly, (req, res) => {
  const { rows } = scopedOsRows(req);
  // v2.741(WEB-02 후속): 수식 가드·인용은 util/csv.js csvLine 한 벌(사본을 두면 규칙이 갈라진다 — 세 벌 대조 테스트 audit2741j).
  const head = ['vm', 'vcenter', 'cluster', 'host', 'esxi_guest_os', 'real_os', 'real_version', 'family', 'kernel', 'mismatch', 'scanned_at', 'error'];
  const lines = [head.join(',')];
  for (const r of rows) lines.push(csvLine([r.vmName, r.vcenterId, r.cluster, r.host, r.esxiGuestOS, r.os, r.osVersion, r.family, r.kernel, r.mismatch ? 'Y' : 'N', new Date(r.at).toISOString(), r.error]));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="real-os-${todayStamp()}.csv"`);
  res.send('﻿' + lines.join('\r\n'));
});

// v3.54(실제 OS 1단계 실측): VMware Tools 보고(vm.gos)가 법인별로 얼마나 채워지는지 · 어떤 글자로 오는지(종류 · 버전 · 개수 — VM 이름 없음).
//   화면이 이 응답을 그대로 JSON 파일로 내려받게 한다(다음 단계 판정 코어를 실측 문자열에 맞춘다 — docs/design/real-os/README.md §7).
//   범위: 요청 필터(?vcenterId)보다 **먼저** 조회 범위 교집합 · 수집 상태(vmCfgStatus — 이 포탈이 직접 수집하는 vCenter 만)도 같은 범위로.
//   마운트 1회 + 버튼(상시 폴링 아님) · O(N) 한 번 순회.
adminRouter.get('/os-scan/probe', adminOnly, (req, res) => {
  const vcenterId = typeof req.query.vcenterId === 'string' ? req.query.vcenterId.slice(0, 128) : '';
  res.json(scopedOsProbe(req.user, store.get(), { vcenterId }));
});

// --- VM 프로비저닝: 대량 생성 작업 시작 (관리자) ---
adminRouter.post('/provision/jobs', adminOnly, textFields('sourceId'), (req, res) => {
  // VM 생성은 vCenter 상태변경 — 쓰기 범위(writeVcenters, v2.369) 강제. 미설정이면 조회 범위와 동일.
  // v2.767(점검 R2-B3-1): 판정 대상은 **원본 VM 의 vCenter**(createJob 이 그 vCenter 에 클론을 만든다)다.
  //   예전엔 body.vcenterId 만 봐서 범위 관리자가 vcenterId 는 자기 vCenter, sourceId 는 범위 밖 VM 으로 보내 범위 밖 vCenter 에
  //   VM 을 만들었다(작업은 그 사용자 목록에서도 숨었다). 반대로 화면은 vcenterId 를 보내지 않아 범위 관리자는 늘 403 이었다.
  //   규약: 조회 밖 404 → 쓰기 밖 403 · body.vcenterId 는 선택이고 있으면 원본과 같아야 한다(400).
  const snap = store.get();
  const sourceId = String(req.body?.sourceId || '');
  const source = sourceId ? (snap?.vms || []).find((v) => v.id === sourceId) : null;
  // v2.767(리드 검토): 원본을 못 찾으면 여기서 끝낸다 — 범위 검사 없이 createJob 으로 넘기면 그 사이 스냅샷이 바뀐 경우
  //   createJob 이 새 스냅샷에서 원본을 찾아 expectVcenterId 없이 만들 수 있다.
  if (!source) return res.status(404).json({ ok: false, reason: '원본 VM/템플릿을 찾을 수 없습니다.' });
  {
    const srcVc = String(source.vcenterId || '');
    if (!inUserScope(req.user, snap, srcVc)) return res.status(404).json({ ok: false, reason: '원본 VM/템플릿을 찾을 수 없습니다.' });
    if (!inUserWriteScope(req.user, snap, srcVc)) {
      return res.status(403).json({ ok: false, reason: '조회 전용 범위 — 이 vCenter 는 수정 권한이 없습니다.' });
    }
    const bodyVc = String(req.body?.vcenterId || '');
    if (bodyVc && bodyVc !== srcVc) return res.status(400).json({ ok: false, reason: '선택한 원본 VM/템플릿이 지정한 vCenter 에 속하지 않습니다.' });
  }
  // expectVcenterId: 판정한 원본과 다른 vCenter 로 작업이 만들어지지 않게(이중 방어 — 판정과 생성 사이 스냅샷 교체).
  const result = createProvisionJob(req.body || {}, { user: req.user, expectVcenterId: source ? String(source.vcenterId || '') : null });
  res.status(result.ok ? 201 : 400).json(result);
});
// 저장된 작업 메모/태그 수정·삭제 (관리자) — 대상 작업이 귀속된 vCenter 의 쓰기 범위 강제.
// v2.767(점검 R2-B3-8): 조회 범위 밖(귀속 없는 작업 포함 — listSaved 가 범위 계정에 숨긴다)은 404(존재 은닉), 조회는 되지만 쓰기 밖은 403.
function savedScopeDenied(req, res, item) {
  if (!item) return false;
  const snap = store.get();
  const allowed = scopedVcenterIds(req.user, snap);
  if (allowed && !(item.vcenterId && allowed.has(String(item.vcenterId)))) {
    res.status(404).json({ ok: false, reason: '저장된 작업을 찾을 수 없습니다.' });
    return true;
  }
  if (!inUserWriteScope(req.user, snap, item.vcenterId || '')) {
    res.status(403).json({ ok: false, reason: '조회 전용 범위 — 이 vCenter 는 수정 권한이 없습니다.' });
    return true;
  }
  return false;
}
adminRouter.put('/provision/saved/:id', adminOnly, (req, res) => {
  if (savedScopeDenied(req, res, getSaved(req.params.id))) return;
  const r = updateSaved(req.params.id, req.body || {});
  res.status(r.ok ? 200 : r.readError ? 503 : 404).json(r);   // 74회차 F9: 파일 읽기 오류는 '없음'(404)이 아니다
});
adminRouter.delete('/provision/saved/:id', adminOnly, (req, res) => {
  if (savedScopeDenied(req, res, getSaved(req.params.id))) return;
  const r = removeSaved(req.params.id);
  res.status(r.ok ? 200 : r.readError ? 503 : 404).json(r);   // 74회차 F9
});
}

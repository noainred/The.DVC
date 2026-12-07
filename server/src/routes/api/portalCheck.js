/**
 * routes/api/portalCheck.js — 특수기능 '포탈 점검 › 토큰 점검' API(v2.560).
 *
 * 사용자 요청(2026-09-18): "특수기능에 '포탈 점검' 메뉴를 만들고 첫번째 서브메뉴로 '토큰 점검' —
 * ① 등록된 모든 엣지/수집 서버의 모든 토큰을 수집해서 **중복**된 것이 있는지 ② 중앙에서 저장된
 * 토큰과 엣지에서 저장된 토큰을 사용해서 **통신이 되는지** ③ 중앙에 등록된 엣지의 토큰과 엣지에
 * 저장된 토큰이 **동일한지** ④ 점검하는 기능".
 *
 * ── 권한: adminOnly + fullScopeOnly ─────────────────────────────────────────
 * 응답에는 전 법인 엣지의 **주소·이름·토큰 지문·길이**가 들어간다. operator 는 `tools` 를 기본
 * 보유하므로 `requirePerm('tools')` 만으로는 부족하다(v2.500 D/M1 relaycheck · v2.549 엣지 로그 ·
 * v2.552 통신 점검과 **같은 기준**). 엣지는 vCenter 귀속이 아니라 범위 계정에 나눌 축이 없다 →
 * 403 (v2.525 규약).
 *
 * ── 이 라우트가 **하지 않는** 것(되돌리지 말 것) ──────────────────────────────
 * ① **평문 토큰을 응답에 싣지 않는다.** 나가는 것은 sha256 앞 8자 + 길이 + 앞뒤공백 플래그뿐이고
 *    전체 해시도 싣지 않는다(`util/tokenFingerprint.js` 규칙 2 — 전체 해시가 곧 중앙 저장값이고,
 *    사람이 정한 공유 토큰이면 오프라인 사전 공격이 성립한다).
 * ② **요청 본문의 url·token 을 받지 않는다.** 프로브의 접속처는 **등록부 저장값에서만** 읽는다
 *    (v2.480 규약 — 받으면 저장 토큰을 공격자 호스트로 실어 보내는 경로가 된다). 본문에서 읽는
 *    것은 **엣지 이름 필터**뿐이다.
 * ③ **배포 대상 토큰으로 엣지를 찔러보지 않는다**(사용자 선택 v2.560 '저장소 대조만'). 틀린 토큰
 *    시도는 그 엣지의 거부 링버퍼(20건 — `routes/collector.js denyRecent`)를 채워 **실제 침입
 *    흔적을 밀어낸다**. 그 축은 저장값끼리 대조한다.
 * ④ **폴링하지 않는다** — 화면은 마운트 1회 + 버튼(v2.508 V4 규약). 점검은 사람이 누를 때만 나간다.
 *
 * ⚠ `listTargetsRaw()`(평문 포함)를 쓰지만 **응답에 그 값이 실리지 않는다** — 지문·불리언으로
 *   환원한 뒤에만 밖으로 나간다(server/CLAUDE.md 의 '비밀 포함 내보내기는 소유자 전용' 규칙은
 *   *값을 내보내는* 경로에 대한 것이고, 여기는 값을 내보내지 않는다). 그 경계가 이 파일의 계약이다.
 */
import { fullScopeOnlyWith } from '../admin/shared.js';
import { requireRole } from '../../auth/auth.js';
import { store, SITE_STALE_MS } from '../../store.js';
import { config } from '../../config.js';
import { logAudit } from '../../audit.js';
import { loadCollectors } from '../../collector/registry.js';
import { allCollectorStatus } from '../../collector/state.js';
import { listAgentTokens } from '../../central/agentTokens.js';
import { listTargetsRaw } from '../../agent/deployRegistry.js';
import { listAgentConfigs } from '../../central/agentConfig.js';
import { knownAgentNames } from '../../central/knownAgents.js';   // v2.312 — 중앙이 아는 엣지 이름 합집합(코어는 하나다)
import { getCentralAuthStats } from '../central.js';     // 공유 토큰 사용 통계 · CENTRAL_REQUIRE_AGENT_TOKEN
import { poolSettled } from '../../util/pool.js';         // v2.613 RUNTIME2613-03: 풀 스캐폴드는 util/pool.js 하나다
import { scanTokens, mergeProbe, mergeEdgeReport, withRowStates, kpisOf, TOKEN_MODE, PROBE_STATE, EDGE_TOKEN_FACT, DUP_KIND, ROW_STATE } from '../../portalcheck/tokenScan.js';
import { findingsOf, findingCounts, groupFindings, FINDING, FINDING_GRADE } from '../../portalcheck/tokenFindings.js';
import {
  probeAll, putProbeResults, listProbeResults,
  PROBE_CONCURRENCY, PROBE_TIMEOUT_MS, PROBE_BUDGET_MS,
} from '../../portalcheck/tokenProbe.js';
import { pullTokenCheck, listEdgeTokenReports, MIN_EDGE_VERSION, STALE_MS, PULL_TIMEOUT_MS } from '../../central/tokenCheckPull.js';
// v2.570 — 인벤토리 점검(두 번째 서브메뉴): 위임(site) vCenter 의 push 가 실제로 들어오는가.
import { listRegistry as listVcentersFull } from '../../vcenter/registry.js';
import { listInventory } from '../../central/inventory.js';
import { getIngestStats } from '../../central/ingestStats.js';
import { rejectStats } from '../../central/ingestReject.js';
import { agentIdentitySummary } from '../../central/agentIdentity.js';
import {
  scanInventory, findingsOf as invFindingsOf, groupFindings as invGroupFindings,
  findingCounts as invFindingCounts, INV_STATE, INV_FINDING, INV_GRADE, maskInventoryForDemoGuest,
} from '../../portalcheck/invScan.js';
import { isDemoGuest, isAdminDetailUser } from '../../auth/demoGuest.js';
import { getCommonCatalog, COMMON_STATUS } from '../../portalcheck/commonCatalog.js';   // v3.10 — 공통 기능(다섯째 서브메뉴)
// v2.614 — 아키텍처 점검(세 번째 서브메뉴): 라우터 스택·게이트 태그·카탈로그·엣지 로그 표·BIG_JSON·DB·설정 파일·import 그래프.
//   판정 코어(`portalcheck/archScan.js`)는 routes/ 를 import 하지 않으므로(arch2579 규칙 ①) 라우터는 **여기서** 넘긴다.
import { adminRouter } from '../admin.js';
import { centralRouter } from '../central.js';
import { collectorRouter } from '../collector.js';
import { declaredRoutes as flowDeclaredRoutes } from './dataFlow.js';
import { memoJson } from './shared.js';
import { isMockMode } from '../../mock/demo/flags.js';
import { isDemoCollector, isDemoEdgeId, demoProbeResult, demoSiteVcenters, demoInventoryRows } from '../../mock/demo/edge.js'; // v2.708 데모 엣지
import { snapCacheClear } from '../../util/snapCache.js';
import { currentVersion } from '../../config.js';
// v2.938(제안 8번 — 법인별 실환경 확인): 중앙이 이미 받은 실장비 결과로 법인마다 판정(왕복 0)
import { buildFieldChecks, FIELD_STATES, FIELD_CHECKS } from '../../fieldcheck/judge.js';
import { getVcInfo } from '../../vcinfo/collect.js';
import { healthView as bareosHealthView, demoHealth as bareosDemoHealth, mappedIdsOf as bareosMappedIdsOf, mappedVcenterIds as bareosMappedVcenterIds } from '../../bareos/health.js';
import { isDemoActive as bareosDemoActive, effectiveSettings as bareosEffectiveSettings } from '../../bareos/service.js';
import { demoDirectorSettings } from '../../bareos/demoView.js';
import { isMockVcenter } from '../../mock/generator.js';
import { getInventory } from '../../central/inventory.js';
import { isiduEdgeStatus } from '../../central/isiduEdge.js';   // v2.954 법인별 실환경 확인 — 아이실론 분리 실행
import { gatherArchInputs, scanArch, scopeArchPaths, ARCH_CODES, ARCH_STATES } from '../../portalcheck/archScan.js';
import { textFields } from '../../util/coercionTrap.js';   // 163회차: 본문 값이 객체 · 배열이면 String()/Number()/.trim() 이 던져 500 이었다 — 400

// vc 별 위임 여부만 필요하다 — redact() 는 이미 password 를 뺀다(vcenter/registry.js:45).
// v2.575 IMP-11: store.js 의 값을 그대로 쓴다(두 벌이면 판정 기준이 조용히 갈린다).

const adminOnly = requireRole('admin');
// v2.583: 같은 6줄이 라우트 파일 8곳에 복사돼 있었다 — 공용 팩토리 하나로(사유 문구는 그대로).
const fullScopeOnly = fullScopeOnlyWith('토큰 점검 화면은 전체 범위(vCenter 제한 없는) 계정만 조회할 수 있습니다 — 전 법인 엣지의 주소와 토큰 지문이 들어갑니다.');

const t = (v) => String(v ?? '').trim();
const norm = (v) => t(v).toLowerCase();

/**
 * 재진입 가드 — 두 실행(프로브·엣지 인출)이 **가드를 공유**한다. 연타가 엣지에 대한 요청을
 * 곱하지 않게 한다(CLAUDE.md '수동 실행 API 도 가드를 공유할 것').
 */
let running = '';

/**
 * 중앙이 아는 엣지 이름의 합집합 + **그 이름을 어디서 봤는지**.
 * ⚠ 이것이 없으면 `collectors.json` 에 없는 사이트(공유 토큰만 쓰고 자기등록도 안 함)가 표에
 *   아예 나타나지 않아 화면이 '전부 정상' 이라는 거짓을 말한다.
 */
/*
 * ⚠ v2.583 감사 #29: 한 엣지의 키는 **수집 서버 id(= 에이전트 이름)** 하나다 — `tokenScan` 행·수집 상태 맵·
 *   개별 토큰·배포 대상이 전부 그 값을 쓴다. 예전에는 이 함수·`tokenLookup`·`tokenCheckPull` 이 **표시 이름**
 *   (`c.name`)을 썼고, id 와 이름이 다른 수집 서버(수동 등록)는 ① 표시 이름으로 '등록부 없음' 유령 행이 생기고
 *   ② 등록 행은 프로브 토큰을 못 찾아 '토큰 없음' 으로 **건너뛰고** ③ 엣지 보고가 다른 키에 저장돼 합쳐지지 않았다.
 *   표시 이름으로 들어온 이름은 id 로 **접는다**(aliasOf).
 */
function collectorAlias() {
  const m = new Map();
  const list = safe(() => loadCollectors(), []);
  for (const c of list) { const id = t(c.id || c.name); if (id) m.set(norm(id), id); }
  // 66회차(63회차 F5 의 형제): **id 가 표시 이름보다 먼저**다 — 한 루프에서 이름을 덮어쓰면, 다른 엣지의 표시 이름이 이 엣지 id 와 같을 때
  //   이 엣지의 등록부 · 토큰 · 보고 출처가 그 엣지로 접혔다(통신 지도 aliasMap 과 같은 규칙).
  for (const c of list) { const id = t(c.id || c.name); const n = norm(c.name); if (id && n && !m.has(n)) m.set(n, id); }
  return m;
}

function knownAgentSources() {
  const by = new Map(); // norm → { name, from: Set }
  const alias = collectorAlias();
  const add = (name0, from) => {
    const name = alias.get(norm(name0)) || name0;
    const k = norm(name);
    if (!k) return;
    if (!by.has(k)) by.set(k, { name: t(name), from: new Set() });
    by.get(k).from.add(from);
  };
  for (const c of safe(() => loadCollectors(), [])) add(c.id || c.name, 'registry');
  for (const a of safe(() => listAgentTokens(), [])) add(a.agent, 'agent-token');
  for (const d of safe(() => listTargetsRaw(), [])) add(d.agentName, 'deploy-target');
  for (const a of safe(() => listAgentConfigs(), [])) add(a.agent, 'config-push');
  for (const id of Object.keys(safe(() => allCollectorStatus(), {}))) add(id, 'pull-status');
  for (const r of safe(() => listEdgeTokenReports(), [])) add(r.agent, 'token-report');
  /*
   * ⚠ 마지막으로 **기존 공용 합집합**(`central/knownAgents.js`, v2.312)을 얹는다 — 인벤토리
   *   push·GPU 게스트 진단·위임 스캔 배정처럼 위에서 열거하지 않은 소스가 그 안에 있다. 여기서
   *   목록을 다시 쓰면 '그 소스로만 아는 엣지' 가 이 화면에서 통째로 사라진다(코어는 하나다).
   *   그 이름들의 출처는 세분할 수 없어 `other` 로 적는다 — 지어내지 않는다.
   */
  for (const nm of safe(() => knownAgentNames(), [])) add(nm, 'other');
  return [...by.values()].map((x) => ({ name: x.name, from: [...x.from] }));
}

function safe(fn, dflt) { try { const v = fn(); return v ?? dflt; } catch { return dflt; } }

/** 등록부 + 설정 + 배포 대상을 읽어 로컬 판정(왕복 0)까지 한다. */
function localScan() {
  const collectors = safe(() => loadCollectors(), []);
  const status = safe(() => allCollectorStatus(), {});
  const known = knownAgentSources();
  const scan = scanTokens({
    collectors,
    sharedCentralToken: config.central.token,
    sharedCollectorToken: config.collector.token,
    agentTokens: safe(() => listAgentTokens(), []),
    deployTargets: safe(() => listTargetsRaw(), []),
    knownAgents: known.map((k) => k.name),
    status,
    minEdgeVersion: MIN_EDGE_VERSION,
  });
  // 이름의 출처를 행에 붙인다(화면이 '등록부 없음' 행의 근거를 말할 수 있게).
  const fromBy = new Map(known.map((k) => [norm(k.name), k.from]));
  // v2.767(점검 R2-B4-5): 비활성 수집 서버 표시 — 프로브 토큰 조회(tokenLookup)가 비활성 항목을 건너뛰어 예전에는
  //   '중앙 등록부에 토큰이 저장돼 있지 않습니다'(지문 칸에는 토큰이 보이는데) 라는 거짓 안내가 나갔다. 같은 키에 활성 항목이 하나라도 있으면 활성.
  const enabledKeys = new Set(); const disabledKeys = new Set();
  // 66회차: 표시 이름 키는 **다른 항목의 id 가 아닐 때만** — 예전에는 켜진 'seoul-2'(표시 이름 'seoul')가 꺼진 'seoul' 을 '활성' 으로 만들어
  //   그 행이 프로브 대상이 됐다(아래 tokenLookup 과 함께 남의 토큰이 꺼진 엣지 주소로 나갔다 — 재현).
  const idKeys = new Set(collectors.map((c) => norm(c?.id || c?.name)).filter(Boolean));
  for (const c of collectors) {
    const ks = [norm(c?.id || c?.name), norm(c?.name)].filter((k, i) => k && (i === 0 || !idKeys.has(k)));
    for (const k of ks) (c?.enabled === false ? disabledKeys : enabledKeys).add(k);
  }
  scan.rows = scan.rows.map((r) => {
    const k = norm(r.agent);
    const disabled = disabledKeys.has(k) && !enabledKeys.has(k);
    return { ...r, nameFrom: fromBy.get(k) || [], ...(disabled ? { disabled: true } : {}) };
  });
  return scan;
}

/**
 * 프로브·엣지 보고를 얹은 완성 스냅샷.
 * ⚠ `withRowStates` 로 **행 상태를 서버가 붙인다** — 화면이 같은 판정을 다시 쓰면 KPI 개수와
 *   표의 색이 어긋난다(CLAUDE.md '코어는 하나다').
 */
function fullScan() {
  const merged = withRowStates(mergeEdgeReport(mergeProbe(localScan(), listProbeResults()), listEdgeTokenReports()));
  const findings = findingsOf(merged);
  return {
    ...merged,
    kpis: kpisOf(merged),
    findings,
    // ⚠ 화면은 **묶은 것**을 그린다 — 같은 문장이 28줄 반복되면 화면을 덮는다(v2.509 규약).
    //   원본 `findings` 도 함께 내려 개수·대상을 잃지 않는다.
    findingGroups: groupFindings(findings),
    findingCounts: findingCounts(findings),
  };
}

/** 등록부에서 이 행의 수집 토큰 평문을 꺼낸다 — **응답에는 절대 나가지 않는다**(프로브 헤더 전용). */
function tokenLookup() {
  const by = new Map();
  const list = safe(() => loadCollectors(), []);
  // 66회차(재현): **꺼진 항목의 id 도 자리를 잡는다**(토큰은 빈 값) — 예전에는 꺼진 항목을 건너뛰어, 다른 켜진 항목의 표시 이름이
  //   그 id 와 같으면 그 이름 칸에 **남의 수집 토큰**이 들어가 꺼진 엣지의 주소로 프로브 헤더에 실려 나갔다(v2.480 '저장 비밀은 그 접속처에만').
  for (const c of list) {
    const k = norm(c.id || c.name); // #29: 행 키(id)와 같은 값
    if (k && (!by.has(k) || c.enabled !== false)) by.set(k, c.enabled === false ? '' : String(c.token ?? ''));
  }
  for (const c of list) {
    if (c.enabled === false) continue;
    if (c.name && !by.has(norm(c.name))) by.set(norm(c.name), String(c.token ?? '')); // 표시 이름으로 들어온 행도 찾는다(id 가 먼저)
  }
  return (row) => by.get(norm(row?.agent)) || '';
}

export function registerPortalCheck(api) {

/**
 * 메인 — 로컬 판정 + 보관된 프로브·엣지 보고. **왕복 0**(화면 진입이 네트워크를 쓰지 않는다).
 */
api.get('/tools/portal-check/tokens', adminOnly, fullScopeOnly, (_req, res) => {
  const scan = fullScan();
  res.json({
    ok: true,
    ...scan,
    vocab: {
      probeStates: PROBE_STATE, tokenModes: TOKEN_MODE, edgeFacts: EDGE_TOKEN_FACT,
      dupKinds: DUP_KIND, rowStates: ROW_STATE, findings: FINDING, findingGrades: FINDING_GRADE,
    },
    /*
     * 공유 토큰 강화 모드(`CENTRAL_REQUIRE_AGENT_TOKEN=true`)가 켜져 있으면 '수집 토큰 ==
     * 공유 중앙 토큰' 의 실제 위험이 낮아진다(그 값으로는 중앙 엔드포인트가 열리지 않는다) —
     * 화면 문구가 그 사실을 반영한다. **위험을 0 이라 말하지는 않는다**(설정이 꺼지면 되살아난다).
     */
    centralAuth: safe(() => getCentralAuthStats(), null),
    limits: {
      minEdgeVersion: MIN_EDGE_VERSION,
      staleMs: STALE_MS,
      concurrency: PROBE_CONCURRENCY,
      timeoutMs: PROBE_TIMEOUT_MS,
      budgetMs: PROBE_BUDGET_MS,
    },
    running: running || '',
  });
});

/**
 * ② 통신 + ③ 동일성(수집 토큰 축) — **중앙이 저장한 수집 토큰으로** 각 엣지의 `/ping` 을 두드린다.
 *
 * ⚠ 200 이면 엣지 게이트가 전체 문자열을 상수시간 비교하므로(`util/secureCompare.js tokenMatches`)
 *   **중앙 저장값 == 엣지 저장값이 증명**된다(지문 8자 대조와 달리 확정이다).
 * ⚠ 본문에서 읽는 것은 `agent`(이름 필터)뿐이다 — url·token 을 받지 않는다.
 */
api.post('/tools/portal-check/tokens/probe', adminOnly, fullScopeOnly, textFields('agent'), async (req, res) => {
  if (running) return res.status(409).json({ ok: false, reason: `이미 점검이 진행 중입니다(${running}).` });
  const only = norm(req.body?.agent);
  const scan = localScan();
  const rows = only ? scan.rows.filter((r) => norm(r.agent) === only) : scan.rows;
  if (!rows.length) return res.status(400).json({ ok: false, reason: only ? `그 이름의 엣지가 없습니다: ${req.body?.agent}` : '점검할 엣지가 없습니다(설정 › 엣지·원격 › 수집 서버(원격)에서 등록하세요).' });
  running = 'probe';
  try {
    // v2.708: 데모(mock) 모드의 데모 엣지(mock- · .demo.invalid)는 접속하지 않고 합성 결과를 쓴다.
    const demoRows = isMockMode() ? rows.filter((r) => isDemoCollector({ id: r.agent, url: r.url })) : [];
    const liveRows = demoRows.length ? rows.filter((r) => !demoRows.includes(r)) : rows;
    const out = liveRows.length ? await probeAll(liveRows, { tokenOf: tokenLookup() }) : { probes: [], budgetExceeded: 0, ms: 0 };
    if (demoRows.length) out.probes = [...out.probes, ...demoRows.map((r) => demoProbeResult(r))];
    putProbeResults(out.probes);
    logAudit({ user: req.user?.username || '', action: '토큰 점검 — 중앙→엣지 프로브', target: only || `전체 ${rows.length}곳`, ip: req.ip || '' });
    const scanned = fullScan();
    res.json({
      ok: true, probed: rows.length, ms: out.ms,
      // ⚠ 예산에 걸려 시도하지 못한 개수를 **밝힌다**(조용한 상한 금지 — 다시 누르면 이어진다).
      budgetExceeded: out.budgetExceeded,
      ...scanned,
    });
  } catch (err) {
    res.status(500).json({ ok: false, reason: String(err?.message || err).slice(0, 300) });
  } finally { running = ''; }
});

/**
 * ③ 동일성(중앙 토큰 축) — 엣지의 **자기보고**를 당긴다.
 *
 * 중앙은 개별 엣지 토큰의 **해시만** 갖고 있어(`central/agentTokens.js:72`) 값으로는 답할 수 없다.
 * 엣지가 자기 토큰으로 중앙 `/api/central/health-probe` 를 두드려 받은 `yourAgent` 가 그 답이다.
 * ⚠ **정직 기록**: 중앙의 **수집** 토큰이 틀리면 이 인출도 같은 토큰으로 나가므로 함께 거부된다 —
 *   그때는 '엣지 저장값이 무엇인지' 를 알 길이 없다. 화면이 그 사실과 다음 단서(배포 대상 대조·
 *   그 엣지 호스트 직접 확인)를 말한다.
 */
api.post('/tools/portal-check/tokens/edge-pull', adminOnly, fullScopeOnly, textFields('agent'), async (req, res) => {
  if (running) return res.status(409).json({ ok: false, reason: `이미 점검이 진행 중입니다(${running}).` });
  const only = norm(req.body?.agent);
  const selfProbe = req.body?.selfProbe !== false;
  const scan = localScan();
  const rows = (only ? scan.rows.filter((r) => norm(r.agent) === only) : scan.rows).filter((r) => r.registered && t(r.url));
  if (!rows.length) {
    return res.status(400).json({ ok: false, reason: only ? `그 이름의 엣지가 등록부에 없거나 URL 이 없습니다: ${req.body?.agent}` : '인출할 엣지가 없습니다 — 등록부에 URL 이 있는 항목이 없습니다.' });
  }
  running = 'edge-pull';
  const t0 = Date.now();
  try {
    /*
     * v2.613 RUNTIME2613-03(a): 손으로 쓴 풀(Array.from({length}) + for(;;)) → `poolSettled`(v2.579 규약) + **총 예산**.
     *   형제 `tokenProbe.probeAll` 은 예산(PROBE_BUDGET_MS)과 초과 개수를 갖는데 이 인출만 없어 28곳 × 고RTT 에서
     *   요청이 끝없이 길어질 수 있었다. 남은 예산이 요청 시한보다 적으면 **시작하지 않고** 개수로 밝힌다(조용한 상한 금지).
     */
    const deadline = t0 + PROBE_BUDGET_MS;
    /*
     * v2.783(점검 Q5 — O-I2): 예산 판정은 **실제 인출 시한**으로 한다. 예전엔 프로브 시한(PROBE_TIMEOUT_MS 8초)으로 판정하면서 인출은
     *   PULL_TIMEOUT_MS(기본 20초)로 나가 예산을 최대 약 12초 넘겼다. 인출 시한이 예산보다 길게 설정되면(예산 env 하한 10초) 아무것도
     *   시작하지 못하므로 한 요청 시한은 '예산 − 1초' 로 자른다(첫 묶음이 이 사이 수 ms 경과로 전부 건너뛰지 않게) — 총 소요는 예산 안에 든다.
     */
    const pullMs = Math.min(PULL_TIMEOUT_MS, PROBE_BUDGET_MS - 1_000);
    let budgetExceeded = 0;
    const settled = await poolSettled(rows, PROBE_CONCURRENCY, async (r) => {
      if (Date.now() + pullMs > deadline) {
        budgetExceeded += 1;
        return { agent: r.agent, ok: false, kind: 'budget', reason: '점검 시간 예산을 넘겨 이번에는 시도하지 않았습니다 — 다시 누르면 이어서 인출합니다.' };
      }
      try { return { agent: r.agent, ...(await pullTokenCheck(r.agent, { selfProbe, timeoutMs: pullMs })) }; }
      catch (e) { return { agent: r.agent, ok: false, kind: 'error', reason: String(e?.message || e).slice(0, 300) }; }
    });
    const results = settled.map((x, k) => (x.status === 'fulfilled' ? x.value : { agent: rows[k].agent, ok: false, kind: 'error', reason: String(x.reason?.message || x.reason).slice(0, 300) }));
    logAudit({ user: req.user?.username || '', action: '토큰 점검 — 엣지 자기보고 인출', target: only || `전체 ${rows.length}곳`, ip: req.ip || '' });
    const scanned = fullScan();
    res.json({
      ok: true, pulled: rows.length, ms: Date.now() - t0,
      failed: results.filter((x) => !x.ok).length,
      budgetExceeded, // v2.613: 예산에 걸려 시도하지 못한 엣지 수(다시 누르면 이어진다)
      results: results.map((x) => ({ agent: x.agent, ok: !!x.ok, kind: x.kind || '', reason: x.reason || '', ms: x.ms || 0 })),
      ...scanned,
    });
  } catch (err) {
    res.status(500).json({ ok: false, reason: String(err?.message || err).slice(0, 300) });
  } finally { running = ''; }
});

/**
 * 세 번째 서브메뉴 — 아키텍처 점검(v2.614). **왕복 0**(파일·모듈·라우터 스택만 본다). 폴링 금지 — 화면은 마운트 1회 + 버튼.
 * 비용은 server/src 전 파일의 import 그래프(수백 ms)라 GET 은 `memoJson` 30초이고, `POST …/run` 은 캐시를 버리고 즉시 재판정한다.
 * ⚠ `extraKey` 에 역할을 넣는다 — 절대 경로(DB 디렉터리·카탈로그 파일)는 admin 전체범위 계정에만 실리므로(`scopeArchPaths`)
 *   다른 역할이 먼저 연 판본을 공유하면 안 된다(v2.601 규약).
 */
const ARCH_MEMO = 'portal-check:arch';
const ARCH_TTL_MS = 30_000;
function archRouters() {
  return [
    { name: 'api', mount: '/api', router: api },
    { name: 'admin', mount: '/api/admin', router: adminRouter },
    { name: 'central', mount: '/api/central', router: centralRouter },
    { name: 'collector', mount: '/api/collector', router: collectorRouter },
  ];
}
// v2.681(감사 R2E-01): '즉시 재판정' 연타가 계산을 겹치지 않게 진행 중인 실행을 공유한다.
let _archRun = null;
function runArchScan() {
  if (!_archRun) _archRun = runArchScanOnce().finally(() => { _archRun = null; });
  return _archRun;
}
async function runArchScanOnce() {
  const t0 = Date.now();
  const inputs = await gatherArchInputs({ routers: archRouters(), flowRoutes: safe(() => flowDeclaredRoutes(), null) });
  const scan = scanArch(inputs);
  return { ok: true, at: Date.now(), version: safe(() => currentVersion(), ''), tookMs: Date.now() - t0, ...scan, vocab: { codes: ARCH_CODES, states: ARCH_STATES } };
}
api.get('/tools/portal-check/arch', adminOnly, fullScopeOnly, (req, res) => memoJson(req, res, ARCH_MEMO, async () => scopeArchPaths(await runArchScan(), req.user), { ttlMs: ARCH_TTL_MS, extraKey: `role=${req.user?.role || ''}|demo=${req.user?.demoGuest ? 1 : 0}` }));
api.post('/tools/portal-check/arch/run', adminOnly, fullScopeOnly, async (req, res) => {
  try {
    const out = await runArchScan();
    snapCacheClear(ARCH_MEMO); // 다음 GET 이 낡은 판본을 돌려주지 않게
    logAudit({ user: req.user?.username || '', action: '아키텍처 점검 — 즉시 재판정', target: `${out.kpi?.total ?? 0}항목`, ip: req.ip || '' });
    res.json(scopeArchPaths(out, req.user));
  } catch (err) {
    res.status(500).json({ ok: false, reason: String(err?.message || err).slice(0, 300) });
  }
});

/**
 * 다섯째 서브메뉴 — 공통 기능(v3.10 · 설계 docs/design/common-catalog).
 *
 * 빌드 때 `scripts/common-doc.mjs` 가 소스에서 만든 공통 기능 목록(`portalcheck/commonCatalog.json`)을 **읽어 주기만** 한다 —
 * 배포본에는 소스가 없어 여기서 다시 만들 수 없다. 왕복 0 · 폴링 없음(화면은 마운트 1회).
 *  · 문지기는 형제 보기와 같다(`adminOnly, fullScopeOnly`) + **관리자 판본만**(`isAdminDetailUser`) — 목록에는 서버 내부 모듈의
 *    설명(SSRF 판정 · 비밀 승계 · 인증 정지 규칙)과 소스 경로가 들어 있다. 데모 계정(admin 문맥)은 403 이다.
 *  · 파일이 없거나 못 읽으면 **200 + status** 로 말한다(`missing`·`unreadable`) — 빈 목록(모듈 0개)으로 만들지 않고,
 *    읽기 오류의 원문(파일 조각 · 절대 경로)도 싣지 않는다.
 */
const COMMON_DENY_REASON = '공통 기능 목록은 관리자 계정만 조회할 수 있습니다 — 서버 내부 모듈의 설명과 소스 경로가 들어갑니다.';
api.get('/tools/portal-check/common', adminOnly, fullScopeOnly, (req, res) => {
  if (!isAdminDetailUser(req.user)) return res.status(403).json({ ok: false, error: 'forbidden', reason: COMMON_DENY_REASON });
  const out = getCommonCatalog();
  const version = safe(() => currentVersion(), '');
  if (out.status !== COMMON_STATUS.OK) return res.json({ ok: true, status: out.status, version });
  res.json({ ok: true, status: COMMON_STATUS.OK, version, ...out.catalog });
});

/**
 * 두 번째 서브메뉴 — 인벤토리 점검(v2.570).
 *
 * 사용자 요청: 에이전트 수신 트래픽 진단의 '최근 페이로드 —' 를 보고 "여기서 수집되는 데이터가
 * 없으면 어떤 문제가 발생하는지 확인하고 오류를 점검하려면 어떻게 해야 하는지" → 점검 기능.
 *
 * **왕복 0** — 이미 중앙이 가진 값(위임 vCenter 인벤토리 캐시·수신 통계·거부 기록·엣지 정체)만
 * 조합한다. 토큰 점검과 달리 엣지에 나가는 프로브가 없다 — 그래서 재진입 가드(`running`)를
 * 공유하지 않는다(공유할 왕복이 없다).
 */
api.get('/tools/portal-check/inventory', adminOnly, fullScopeOnly, (req, res) => {
  // v2.708: 데모(mock) 모드에서 위임(site) vCenter 등록이 없으면 데모 엣지가 맡는 vCenter 를 입력으로 쓴다(판정은 그대로).
  const regVcs = safe(() => listVcentersFull(), []);
  const demoInv = isMockMode() && !regVcs.some((v) => v?.collectMode === 'site');
  const snapNow = demoInv ? safe(() => store.get(), null) : null;
  const demoVcs = demoInv ? demoSiteVcenters(snapNow?.vcenters || []) : [];
  const scan0 = scanInventory({
    vcenters: demoInv ? [...regVcs, ...demoVcs] : regVcs,
    inventory: demoInv ? [...safe(() => listInventory(), []), ...demoInventoryRows(snapNow)] : safe(() => listInventory(), []),
    ingestRows: safe(() => getIngestStats().rows, []),
    rejects: safe(() => rejectStats(), null),
    identity: safe(() => agentIdentitySummary(), null),
    now: Date.now(),
    staleMs: SITE_STALE_MS,
  });
  // v2.767(점검 R2-B4-6): 데모 계정은 사람이 등록한 항목(실제 엣지 이름·거부 원문·vCenter 이름)을 가린 판본을 받는다 — 데모 엣지 행은 그대로.
  const demoVcIds = new Set(demoVcs.map((v) => String(v.id).toLowerCase()));
  const scan = isDemoGuest(req.user)
    ? maskInventoryForDemoGuest(scan0, { isDemoVcenter: (id) => demoVcIds.has(String(id ?? '').toLowerCase()), isDemoAgent: isDemoEdgeId })
    : scan0;
  const findings = invFindingsOf(scan);
  res.json({
    ok: true,
    ...(demoInv ? { demo: true } : {}),
    ...scan,
    findings,
    findingGroups: invGroupFindings(findings),
    findingCounts: invFindingCounts(findings),
    vocab: { states: INV_STATE, findings: INV_FINDING, grades: INV_GRADE },
  });
});


/**
 * v2.938 포탈 점검 › **법인별 실환경 확인**(제안 8번 — '법인별로 적용'). 규칙 문서의 '실장비 미확인' 항목을, 법인 엣지가 실제 장비에서 읽어
 * 보낸 결과로 법인마다 판정한다(fieldcheck/judge.js). **왕복 0** — 엣지·장비에 나가지 않는다. 권한은 형제와 같다(관리자 + 전체 범위).
 * 데모 계정은 목 vCenter 행만 받는다(사람이 등록한 법인 이름 · 엣지 이름 · 실패 원문을 싣지 않는다 — 인벤토리 점검과 같은 판단).
 */
api.get('/tools/portal-check/field', adminOnly, fullScopeOnly, (req, res) => {
  const snap = safe(() => store.get(), null);
  const vcById = new Map((snap?.vcenters || []).filter((v) => v && v.id).map((v) => [String(v.id), v]));
  const demo = isDemoGuest(req.user);
  // 보안 잔여 11-27 G7 후속(반증 S-3 · 재현): 데모 계정의 Bareos 칸은 Bareos 사전 점검 화면(routes/api/bareosBackup.js /health — 데모 계정은 합성값만 · 반증 R9)과
  //   같은 합성값이다. 전에는 저장된 사전 점검 기록(사람 Director 의 접속 실패 · 디스크 판정)을 목 vCenter 행에 그대로 실었다. 관리자 판본은 그대로(저장된 기록).
  //   화면 후속 반증 2회차 N-b(재현): 합성값을 쓰는 조건을 /health 와 같게(데모 Director 를 쓰는 순수 데모 모드면 관리자도) · 합성값은 앞 12개 vCenter 만 만든다 —
  //   그 밖의 행이 '매핑되지 않았습니다' 로 단정되지 않게, 그 계정이 보는 Bareos 설정(데모 판본)에 매핑된 vCenter 는 '사전 점검 기록이 아직 없습니다'(대기)로 둔다.
  //   화면 반증 3회차 S3-1(재현 — 기존 결함): 운영 관리자 경로도 같은 꼴이었다(매핑 뒤 첫 사전 점검 전 vCenter 가 '매핑되지 않았습니다') — 매핑 판정을 사전 점검과 같은 함수
  //   (bareos/health.js mappedIdsOf)로 모든 경로에: 관리자 = 실제 설정(못 읽으면 null → '모름') · 합성 = 데모 판본 설정(못 읽으면 빈 집합 — 데모 계정에 실제 설정 상태를 싣지 않는다).
  const demoActive = safe(() => bareosDemoActive(), false) === true;
  const synth = demo || demoActive;
  const corps = new Map((safe(() => (synth ? bareosDemoHealth(snap?.vcenters || []) : bareosHealthView()).corps, []) || []).map((c) => [String(c.vcenterId), c]));
  const mappedSet = synth ? safe(() => bareosMappedIdsOf(demoDirectorSettings(bareosEffectiveSettings(), demoActive).settings), new Set()) : safe(() => bareosMappedVcenterIds(), null);
  const corpOf = (id) => corps.get(id) || null;
  const bareosMappedOf = (id) => (mappedSet instanceof Set ? mappedSet.has(id) : null);
  const mock = (id, vc) => !!vc && safe(() => isMockVcenter(vc), false);
  // 데모(mock) 모드에서 등록 vCenter 가 없으면 스냅샷의 목 vCenter 를 행으로 쓴다(인벤토리 점검 v2.708 과 같은 판단 — 판정은 그대로, 목은 '판정 불가')
  const reg0 = safe(() => listVcentersFull(), []);
  const regAll = reg0.length || !isMockMode() ? reg0 : [...vcById.values()].map((v) => ({ id: v.id, name: v.name, collectMode: v.collectSource === 'site' ? 'site' : 'direct' }));
  const reg = demo ? regAll.filter((r) => mock(r?.id, vcById.get(String(r?.id)))) : regAll;   // 데모 계정: 목 vCenter 만(개수도 그 기준)
  const out = buildFieldChecks({
    registry: reg,
    vcOf: (id) => vcById.get(id) || null,
    agentOf: (id) => safe(() => getInventory(id)?.agent, '') || '',
    collectors: safe(() => loadCollectors(), []),
    statusById: safe(() => allCollectorStatus(), {}),
    vcInfoOf: (id) => safe(() => getVcInfo(id), null),
    corpOf,
    bareosMappedOf,
    isiduOf: (agent) => safe(() => isiduEdgeStatus(agent), null),
    isMock: mock,
    centralVersion: safe(() => currentVersion(), ''),
  });
  res.json({ ok: true, at: Date.now(), ...out, ...(demo && reg.length !== regAll.length ? { hiddenForDemo: true } : {}), vocab: { states: FIELD_STATES, checks: FIELD_CHECKS } });
});

}

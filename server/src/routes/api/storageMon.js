// 스토리지 모니터링 라우트(v2.302) — 특수기능 '스토리지 모니터링(Isilon 등)' 화면용.
// 조회: 전체 범위 계정만(스토리지는 vCenter 귀속이 없는 인프라 장비 — 'vCenter 귀속 없는
// 데이터는 범위 계정에 노출 금지' 규칙, fleet 과 동일 403 패턴). 변경: adminOnly + 감사로그.
import { fullScopeOnlyWith } from '../admin/shared.js';
import { requireRole, requirePerm } from '../../auth/auth.js';
import { store } from '../../store.js';
import { logAudit } from '../../audit.js';
import { capStr } from '../../util/capStr.js';
import { auditChangeFields, withSecretChanges } from '../../auditChange.js';   // v3.111 A1 · A2 — 등록부 전 · 후 값(비밀은 '바뀜' 만)
import { STORAGE_TYPES, collectMethodsFor, normalizeCollectMethod } from '../../storage/types.js';
import { listDevices, listDevicesWithSecrets, saveDevice, deleteDevice, deviceInputIssue, getDeviceWithSecret, registryLoadError, storageAccessMoved, registryWriteRefusal } from '../../storage/registry.js';
import { requireSettingsOwner } from '../admin/shared.js';
import { localSnapshots, dropSnapshot } from '../../storage/store.js';
import { collectDeviceNow, storagePollerStatus, pollStorageOnce, testDeviceConnection, inFlightMaxMsFor } from '../../storage/poller.js';
import { edgeStorageSnapshots, edgeStorageReports, edgeStoragePollMsOf } from '../../central/storageEdge.js';
import { listActivity } from '../../storage/activityLog.js';
import { areaSummary, areaJson, capacityHistory, capacityHistoryAll, dbAvailable,
  dailySeries, dailySpans, dayIndex, dayLabel, dayStartMs, pruneNow, effectiveKeepDays, DAY_OFFSET_MIN, capacityResets,
  nodeLoadQuery, nodeLoadJobs, nodeLoadOldest, nodeUnitsOf, ifaceChanges,
  nodeClientsQuery, nodeClientsLatest, nodeProtoQuery, nodeClientOldest, nodeLoadNodeIds, nodeLoadSampleCount } from '../../storage/db.js'; // v2.932 클라이언트·프로토콜
import { nodeLoadWindow, buildNodeLoadSeries, jobsSeriesOf, NODE_LOAD_GROUPS, BASELINE, CLUSTER_AGG, METRIC_BY_KEY,
  NODE_LOAD_LIMIT, clientNodeMatrix, nodeSkew, rebalanceCandidates, FIXED_SHARE_DEF, SKEW_FACTOR_DEF, protoKeyOf } from '../../storage/nodeLoad.js';   // v2.926 노드 부하 추이 · v2.932 재배치 판정
import { buildClientNameIndex, nameClientRows, nameStats } from '../../storage/clientNames.js'; // v2.932 IP → 인벤토리 이름(역방향 DNS 없음)
import { growthMatrix, normalizePeriods, DEFAULT_PERIODS } from '../../storage/growth.js';
import { GROWTH_SPEC, loadGrowthSettings, saveGrowthSettings } from '../../storage/growthSettings.js';
import { AREA_LABEL } from '../../storage/onefsCatalog.js';
import { listDatacenters, datacenterChoices } from '../../datacenter/store.js';
import { knownAgentNames } from '../../central/knownAgents.js';
import { devicesToCsv, sampleCsv, parseDevicesCsv, analyzeImport, methodChangeHints,
  devicesToText, sampleText, parseDevicesText, TEXT_FIELDS } from '../../storage/csv.js';
import { enrichAdvice, selectRows, fillBlankFromSaved } from '../../util/bulkImport.js';
import { startBulkTest, publicRun, passedLines } from '../../util/bulkRun.js';
import { requestCollect, hasPendingRequest, recentCollectDrops, requestState, TAKE_MAX } from '../../storage/collectRequests.js';
import { nudgeStorageEdge, nudgeStorageEdges, nudgeWithin, publicNudge, edgeCollectText, edgeRefreshText, MIN_STORAGE_RUN_EDGE_VERSION } from '../../central/storageRemote.js';   // v3.114 바로 수집
import { INTERVAL_SPEC, loadIntervalConfig, saveIntervalConfig, intervalsForAgent,
  envIntervals, runtimeIntervalSource, applyOwnIntervals, storageIntervalsWriteRefusal, storageIntervalsLoadError } from '../../storage/intervals.js';

import { isDemoGuest } from '../../auth/demoGuest.js'; // v2.720(감사 B2-04)
import { isDemoId } from '../../mock/demo/storage.js';
import { isAdminReq, maskDeviceAddress, maskSnapAddress, maskActivityEvents, maskPollerStatus } from '../../auth/addressMask.js';
import { latestMapByDevice } from '../../storage/latestSnapshots.js';
import { deviceIfaces, unitIdByPort, rangeKey as ifaceRangeKey, IFACE_CELLS } from '../../storage/ifaceSummary.js';   // v3.35.0 Unity 인터페이스
import { isIfaceType, portMatchKey, IFACE_DEFAULTS } from '../../storage/ifaces.js';
import { loadAlertConfig } from '../../alerts.js';
import { numOrNull } from '../../util/numOrNull.js';
import { config } from '../../config.js';
import { textFields } from '../../util/coercionTrap.js';   // 163회차: 본문 값이 객체 · 배열이면 String()/Number()/.trim() 이 던져 500 이었다 — 400
// v2.643: CSV·텍스트 가져오기/내보내기는 관리자 이상 + 'data.csv' 권한(super_admin 항상, admin 은 권한 설정에서 끌 수 있다).
const csvPerm = requirePerm('data.csv');
/**
 * 연결 테스트 응답의 개수 요약(v2.603 RECENT2603-04). 노드·경보는 수집기가 못 읽으면 null 이다 — 0 으로 바꾸지 않는다
 * (0 은 '경보 없음' 이라는 거짓). 풀·계정은 배열 길이라 빈 배열이면 0 이 맞다.
 */
export function testCounts(snap) {
  return {
    nodes: numOrNull(snap?.nodes?.count), pools: (snap?.pools || []).length,
    accounts: (snap?.accounts || []).length, alerts: numOrNull(snap?.alerts?.unresolved),
  };
}
const adminOnly = requireRole('admin');
const toolsPerm = requirePerm('tools'); // 조회 라우트 기능 권한(v2.416 감사 L-3)
// v2.583: 같은 6줄이 라우트 파일 8곳에 복사돼 있었다 — 공용 팩토리 하나로(사유 문구는 그대로).
// v2.612 AUTHZ2612-01·02: 스토리지 장비 등록·삭제·내보내기·수집·주기/임계 설정도 전 법인 공용이라 adminOnly 에 이 게이트를 함께 건다
//   (조회만 막혀 있어 범위 제한 admin 이 다른 법인 장비를 내보내고 지울 수 있었다).
const fullScopeOnly = fullScopeOnlyWith('스토리지 모니터링은 전체 범위(vCenter 제한 없는) 계정만 조회할 수 있습니다.');

/**
 * 담당 노드별 스토리지 수집 주기(ms) — `agent` → ms('' = 중앙 직접). 중앙이 그 노드에 배포한 `pollMs` 가 있으면 그것,
 * 없으면 이 노드의 env 기본값이다(엣지는 중앙이 모르는 현장 값을 쓸 수 있다 — 그 한계는 화면이 '낡음' 판정 근거로만 쓴다).
 * v2.600 DB2600-01(통합 추이의 이어 쓰기 한계)과 v2.615 SF-R1-01(장애 장비 KPI 의 '낡은 보고' 판정)이 같은 값을 쓴다 —
 * 두 곳이 따로 계산하면 추이는 이어 쓰는데 KPI 는 낡았다고 말하는 모순이 생긴다.
 */
/**
 * v3.90.0(5축 점검 #1): 실효 주기를 알려 주지 않는 엣지(이 판 이전 · 업그레이드 전)의 **기본 가정** — 그 엣지의 코드 기본값이던 1시간.
 *   중앙 기본값(이 판부터 10분)을 대신 쓰면 1시간 주기로 도는 옛 엣지 장비가 수집 사이마다 '수집 멈춤 · 끊김' 이 된다.
 *   중앙이 그 엣지(또는 전역)에 값을 지정했으면 옛 엣지도 그 값을 적용하므로 그 값을 쓴다.
 */
export const LEGACY_EDGE_POLL_MS = 60 * 60_000;
export function devicePollMsByAgent(devices = listDevices()) {
  const envPoll = Number(envIntervals()?.pollMs) || 3_600_000;
  const pollOf = new Map();
  for (const d of devices) {
    const agent = d?.agent || '';
    if (pollOf.has(agent)) continue;
    let v = null;
    // v3.90.0: 엣지가 알려 준 실효 주기가 먼저다(중앙 지정 + 엣지 portal.env 를 반영한 값). 없으면 중앙 지정 → (엣지) 옛 기본 1시간 · (중앙 직접) 중앙 env/기본.
    if (agent) { try { v = edgeStoragePollMsOf(agent); } catch { v = null; } }
    if (!(Number.isFinite(v) && v > 0)) { try { v = Number(intervalsForAgent(agent)?.pollMs); } catch { v = null; } }
    pollOf.set(agent, Number.isFinite(v) && v > 0 ? v : (agent ? LEGACY_EDGE_POLL_MS : envPoll));
  }
  return { envPoll, pollOf };
}

/** 담당 노드별 수집 주기(ms) — 중앙 직접('')은 실제 폴러 주기. 화면의 낡음 판정(storageFaultText.staleLimitMs) 재료. 못 만들면 null.
 *  v3.114.0: OneFS 메뉴 /summary 도 같은 재료를 싣는다(판정 두 벌 금지 — 반증 8) — 그래서 함수로 뺐다(본문은 v2.615 그대로). */
export function pollMsByAgentMap() {
  try {
    const { pollOf } = devicePollMsByAgent();
    const out = Object.fromEntries(pollOf);
    const own = Number(storagePollerStatus()?.intervalMs);
    if (Number.isFinite(own) && own > 0) out[''] = own;
    return out;
  } catch { return null; }
}
/** 중앙이 배포하는 엣지 주기(config pull · push) — 값과 출처(central · default). 본문은 v2.582 그대로. */
export function edgeIntervalsInfo() {
  try {
    const g = loadIntervalConfig().global || {};
    const pick = (key) => { const spec = INTERVAL_SPEC.find((x) => x.key === key); const v = Number(g[key]); return Number.isFinite(v) && v > 0 ? { ms: v, source: 'central' } : { ms: spec?.def ?? null, source: 'default' }; };
    return { configPull: pick('configPullMs'), push: pick('pushMs') };
  } catch { return null; }
}

/** v3.90.0: 연결 판정(svcstatus) — 중앙에서만 · 던지지 않는다. */
async function storageLinkFor() {
  if (config.agent?.centralUrl) return null;
  try { return await (await import('../../svcstatus/service.js')).storageLinkStates(); } catch { return null; }
}

/**
 * v3.114(사용자 신고 2026-12-21 — 엣지 장비 비밀번호 수정 · 수집 버튼이 다음 설정 pull 까지 반응 없음): 엣지의 설정 pull 간격 — 화면 문구용(숫자를 박지 않는다).
 * 중앙이 그 엣지(또는 전역)에 지정했으면 그 값, 아니면 사양 기본값. 엣지가 portal.env 로 잡은 현장 값은 중앙이 모른다 — 출처를 함께 준다.
 */
export function configPullOf(agent) {
  try { const v = Number(intervalsForAgent(agent)?.configPullMs); if (Number.isFinite(v) && v > 0) return { ms: v, source: 'central' }; } catch { /* 주기 파일을 못 읽으면 기본값 */ }
  return { ms: INTERVAL_SPEC.find((x) => x.key === 'configPullMs')?.def ?? null, source: 'default' };
}

/**
 * v3.114: 엣지 위임 장비 한 대를 **바로** 수집시킨다 — 큐에 요청을 남기고(전달이 실패해도 다음 pull 이 가져간다) 그 엣지에 곧바로 알린다
 * (엣지가 설정 — 새 비밀번호 포함 — 을 지금 다시 받고 요청을 꺼내 수집 · push). 전달 직후 큐 상태로 '엣지가 정말 가져갔는가' 를 말한다.
 * 수집 결과는 기다리지 않는다(장비 시한만큼 걸린다 — 결과는 push 로 오고 화면 목록 갱신이 보여 준다). 던지지 않는다.
 */
export async function edgeCollectNow(dev, { nudge = nudgeStorageEdge, replyWaitMs } = {}) {
  requestCollect(dev.id, dev.agent);
  // 반증 C: 닿지 않는 엣지면 연결 시한까지 화면이 붙잡힌다 — 응답 상한(NUDGE_REPLY_WAIT_MS)을 넘기면 '알리는 중' 으로 먼저 답한다(전달은 뒤에서 마저).
  const n = await nudgeWithin((async () => nudge(dev.agent))(), replyWaitMs);
  const st = requestState(dev.id);
  const state = st ? st.state : null;
  return { nudge: publicNudge(n), requestState: state, text: edgeCollectText({ agent: dev.agent, nudge: n, state, pull: configPullOf(dev.agent), takeMax: TAKE_MAX }) };
}

/**
 * v3.114(사용자 선택 '자격증명 바뀔 때만 자동'): 장비 **수정** 저장 뒤 바로 수집할 것인가 — 비밀번호를 새로 저장했거나(등록부가 실제로 저장한 키 —
 * changedSecrets) 접속처(주소 · 계정 · SSH 포트 — storageAccessMoved 하나)가 바뀐 수정만. 새 등록 · 표시명 · 법인만 바꾼 저장 · 비활성 ·
 * 비밀번호가 없는 장비(접속처를 바꾸고 새 비밀번호를 주지 않아 버린 경우)는 수집하지 않는다(계정 잠금 위험을 늘리지 않는다 — 사람이 누른 저장 1회당 1회).
 * @returns {string[]} 바뀐 것(감사 · 응답용). 빈 배열이면 수집하지 않는다.
 */
export function autoCollectReasons(prev, input, saved, changedSecrets = []) {
  if (!prev || !saved || saved.enabled === false || !saved.hasPassword) return [];
  const why = [];
  if ((changedSecrets || []).includes('password')) why.push('password');
  let moved = false;
  try { moved = storageAccessMoved(prev, { ...(input || {}), type: saved.type, host: saved.host, username: saved.username }); } catch { moved = false; }
  if (moved) why.push('access');
  return why;
}

export function registerStorageMon(api) {

/**
 * 통합 조회 — 이 노드(중앙) 직접 수집분 + 전 엣지 push 분을 합쳐 장비별 최신 스냅샷을 반환.
 * 같은 deviceId 가 양쪽에 있으면 최신 collectedAt 우선. 법인/타입별 뷰는 프론트가 이 평탄
 * 목록을 그룹핑한다(뷰 추가가 서버 변경 없이 가능 — 확장 요구 반영).
 */
api.get('/tools/storage', toolsPerm, fullScopeOnly, async (req, res) => {
  // v2.599(EDGE2599-02): 장비마다 최신 collectedAt 하나 — 공개 API 와 같은 판정 하나(storage/latestSnapshots.js).
  const byId = latestMapByDevice([localSnapshots(), edgeStorageSnapshots()]);
  // v3.90.0: 연결 판정(생존 확인)은 포탈 서비스 상태 모니터링(svcstatus)의 행을 그대로 장비 id 로 꿴다 — 판정 복제 금지(svcstatus/CLAUDE.md '판정 코어는 judge.js 하나').
  //   그 기능은 중앙 전용이라 엣지 노드에서는 싣지 않는다(엣지 화면은 수집 시각으로만 본다). 못 읽으면 null — 화면이 '연결 판정 없음' 으로 수집 시각만 쓴다.
  const link = await storageLinkFor();
  const devices = listDevices().map((d) => ({ ...d, snap: byId.get(d.id) || null, link: link?.byDevice?.get(String(d.id)) || null }));
  // 등록부에 없는데 스냅샷만 있는 항목(엣지 잔존 push 등)도 정직하게 노출(orphan 표기).
  const known = new Set(devices.map((d) => d.id));
  const orphans = [...byId.values()].filter((s) => !known.has(s.deviceId));
  // v2.599(AUTHZ-2599-03): 비-admin(tools 권한 operator 등)에는 관리 IP·계정명을 가리고 그 사실을 밝힌다
  //   (v2.593 relaytopo maskTopology 와 같은 기준 — 등록·수정·테스트는 adminOnly 라 화면 기능은 그대로다).
  const admin = isAdminReq(req);
  res.json({
    devices: admin ? devices : devices.map(maskDeviceAddress),
    orphans: admin ? orphans : orphans.map(maskSnapAddress),
    ...(admin ? {} : { addressHidden: true }),
    // 타입 카탈로그에 '수집 방식 목록'을 붙여 내려준다(v2.405) — 등록 폼이 타입별 메뉴를
    // 그 목록으로 그린다. 규칙이 프론트에 복사되지 않게 서버가 단일 소스다.
    types: STORAGE_TYPES.map((t) => ({ ...t, methods: collectMethodsFor(t.type) })),
    datacenters: datacenterChoices(),   // G7 반증 6회차 정정: id · 이름만(메모 없음 — datacenter/store.js)
    // 엣지 목록: per-agent 토큰뿐 아니라 중앙과 통신 중인 모든 알려진 엣지를 병합(v2.312 —
    // iDRAC 위임과 동일 소스). 토큰 미발급(공유 CENTRAL_TOKEN) 환경에서도 엣지를 고를 수 있다.
    agents: knownAgentNames(),
    // v2.604 AUTHZ-2604-03: poller.inFlight 에 진행 중 장비 이름(= 이름을 비워 등록한 장비는 관리 IP)이 실린다 —
    //   형제 /tools/storage/activity(v2.600)와 같은 maskPollerStatus 로 가린다(v2.550.3 '상태 객체' 규약).
    poller: admin ? storagePollerStatus() : maskPollerStatus(storagePollerStatus(), listDevices().map((d) => d.host)),
    // v2.591: 엣지가 가져갔지만 새 수집 결과가 오지 않아 재인출 뒤 폐기한 '지금 수집' 요청 — 화면이 말한다(조용한 소실 금지).
    collectDrops: recentCollectDrops(),
    // v2.581(BUG-D): 엣지별 보고 요약 — 장비 보고 시각·대수 + 상태 전용 보고(0대). 화면이 '엣지가 0대라고
    // 보고했다' 와 '엣지가 아무것도 안 보냈다' 를 구분해 말한다.
    edgeReports: edgeStorageReports(),
    // v3.90.0: 연결 판정의 규칙(주기 · 연속 실패 · 측정 켜짐 · 스토리지 종류 켜짐) — 화면이 '1분마다 · 3회' 를 숫자로 박지 않게 서버 값을 싣는다. null = 판정 없음(엣지 노드 · 못 읽음).
    linkRules: link ? { measuring: link.measuring, kindOn: link.kindOn, dbOk: link.dbOk, intervalMs: link.intervalMs, failThreshold: link.failThreshold, staleMs: link.staleMs,
      unknownMin: link.unknownMin, alertsDown: link.alertsDown } : null,
    // v2.615(SF-R1-01): 담당 노드별 수집 주기 — 화면의 '장애 장비' KPI 가 **낡은 보고**를 '정상' 으로 세지 않게
    //   경계(주기 × N)를 계산한다. 숫자를 화면에 박지 않기 위해 서버 값을 싣는다. 중앙 직접('')은 실제 폴러 주기.
    pollMsByAgent: pollMsByAgentMap(),
    // v2.582 BUG-4: 화면 각주가 'config pull(≤5분) · push(≤5분)' 을 **숫자로 박고** 있었다(CLAUDE.md '주기 숫자를
    // 문구에 박지 말 것'). 중앙이 배포하는 값(전역 지정)이 있으면 그것, 없으면 기본값을 실어 준다. 엣지가 portal.env 로
    // 현장 값을 잡았으면 중앙은 그것을 모른다 — 그래서 'source' 를 함께 실어 화면이 '중앙 지정'/'기본값' 을 밝힌다.
    edgeIntervals: edgeIntervalsInfo(),
  });
});

/**
 * 등록/수정 전 연결·API 동작 테스트(v2.404, 사용자 요구 — Unity 등록 시 API 가 실제로 도는지).
 * 저장하지 않고 입력값 그대로 수집기를 1회 돌려 '무엇이 되고 무엇이 안 되는지'를 돌려준다.
 *
 * 보안:
 *  - adminOnly (다른 스토리지 상태변경 라우트와 동일 게이트). 자격증명으로 외부 장비에
 *    접속하는 동작이라 조회 권한으로 열면 안 된다.
 *  - 검증은 deviceInputIssue 단일 소스 — 타입/표시명/host 형식 + **ssrfBlockReason** 을
 *    그대로 탄다(임의 host 로 내부망을 찌르는 프로브가 되지 않게).
 *  - ⚠ host 가 바뀌면 저장된 비밀번호를 절대 이월하지 않는다(registry.saveDevice 의
 *    'host 변경 시 비번 이월 금지'와 같은 규칙 — uagmon M3). 이월하면 host 만 공격자
 *    주소로 바꿔 테스트를 눌러 장비 비밀번호를 그 서버로 선제 전송시킬 수 있다.
 *  - 응답에 비밀번호를 싣지 않는다(수집기 스냅샷에는 없음). 오류 문자열도 restCommon 의
 *    헤더 사전검증으로 값이 되울려 나오지 않는다.
 *  - 감사로그를 남긴다(자격증명 사용 + 외부 접속 시도).
 */
api.post('/tools/storage/test', adminOnly, fullScopeOnly, textFields('type'), async (req, res) => {
  const body = req.body || {};
  const issue = deviceInputIssue(body);
  if (issue) return res.status(400).json({ ok: false, reason: issue });

  const host = String(body.host || '').trim();
  const existing = body.id ? getDeviceWithSecret(body.id) : null;
  // 수정 화면은 비밀번호를 비워 보낸다(= '기존 유지'). host 가 그대로일 때만 저장분을 쓴다.
  let password = String(body.password || '');
  let pwSource = 'input';
  // 23회차 S-1: host 만이 아니라 계정 · SSH 포트까지(저장과 같은 판정 storageAccessMoved) — 바뀌었으면 저장 비밀번호를 쓰지 않는다
  const moved = !!existing && storageAccessMoved(existing, body);
  if (!password && existing && !moved) { password = existing.password || ''; pwSource = 'stored'; }
  if (!password) {
    return res.status(400).json({ ok: false, reason: existing && moved
      ? '접속처(host · 계정 · SSH 포트)를 바꿨으므로 비밀번호를 다시 입력해야 테스트할 수 있습니다(저장된 비밀번호는 바뀐 접속처로 보내지 않습니다).'
      : '비밀번호를 입력하세요.' });
  }

  const device = {
    id: body.id || '__test__', type: String(body.type || '').trim(), name: String(body.name || '').trim(),
    host, username: String(body.username || '').trim(), password,
    // isilon 만 ssh/api 선택(그 외 타입은 수집기가 API 전용) — saveDevice 와 같은 규칙.
    // 저장 경로(saveDevice)와 같은 보정 규칙을 쓴다 — 테스트는 통과했는데 저장은 다른 방식으로
    // 돌아가는 어긋남을 막는다(types.js COLLECT_METHODS 단일 소스).
    collectMethod: normalizeCollectMethod(String(body.type || '').trim(), String(body.collectMethod || '')),
    sshPort: Number(body.sshPort) || 22,
  };

  const snap = await testDeviceConnection(device);
  logAudit({
    user: req.user?.username, action: '스토리지 연결 테스트', target: `${device.type}/${device.name}`,
    detail: `${device.host} · ${snap.ok ? '성공' : `실패: ${snap.error || '사유 미상'}`} · ${snap.ms}ms · 비번=${pwSource === 'stored' ? '저장분' : '입력값'}`,
  });

  // 결과 요약만 — 원본 스냅샷 전체(노드 목록 등)는 테스트 화면에 불필요하고 응답만 커진다.
  res.json({
    ok: !!snap.ok,
    ms: snap.ms,
    ...(snap.authStopCleared ? { authStopCleared: true } : {}),
    error: snap.error || '',
    name: snap.name || '',
    version: snap.version || '',
    serial: snap.serial || '',
    capacity: snap.capacity || null,
    // v2.603 RECENT2603-04: 노드·경보 수를 읽지 못한 수집기(PowerMax 경보 미수집 — v2.602 가 null 로 둔다)의 null 을
    //   `?? 0` 이 다시 0 으로 바꿔 화면이 '경보 0' 이라 했다. 못 읽은 값은 null 그대로 두고 화면이 '—' 로 그린다.
    counts: testCounts(snap),
    sections: snap.sections || {},
    // SSH CLI 수집기(pstcli·uemcli·xmcli·vplexcli)는 각 명령의 원문 앞부분을 남긴다(v2.405).
    // 이 CLI 들의 출력 형식은 버전마다 달라 파싱이 빗나갈 수 있는데, 원문을 못 보면 원격 장비의
    // 문제를 추측으로만 다뤄야 한다. adminOnly 라우트이고 장비 소유자가 보는 값이며, 자격증명은
    // 명령줄에 싣지 않으므로(그 계정으로 SSH 접속한 상태에서 실행) 원문에 비밀번호가 없다.
    cliRaw: Array.isArray(snap.extra?.cliRaw) ? snap.extra.cliRaw : undefined,
  });
});

// v3.111 A1 · A2: 등록부 레코드의 전 값(못 읽으면 null — 그때는 전 값 없이 후 값만)
const storageDevRecOf = (id) => { if (!id) return null; try { return listDevices().find((d) => d.id === String(id)) || null; } catch { return null; } };
api.post('/tools/storage/devices', adminOnly, fullScopeOnly, async (req, res) => {
  let saved; let prevDev = null;
  try {
    prevDev = storageDevRecOf((req.body || {}).id);
    // v3.111 3차 반증 3: 비밀 '(바뀜)' 은 등록부가 실제로 저장한 키(changedSecrets)만 — 요청 본문 추정 금지. 목록은 응답에 싣지 않는다.
    const { changedSecrets = [], ...d } = saveDevice(req.body || {});
    saved = { d, changedSecrets };
  } catch (e) {
    // v2.522: 중복 거부는 **충돌 장비를 함께** 내려준다 — 화면이 '그 장비 보기'로 필터를 풀고
    // 데려간다(사유만 주면 13개 법인·42대에서 사용자가 찾을 수 없다는 실제 신고).
    return res.status(e?.status === 409 ? 409 : 400).json({ ok: false, reason: e.message, conflict: e.conflict || null, ...(e?.readError ? { code: e.code, readError: true } : {}) });   // 결정(78 남긴 것 ①): 등록부 읽기 오류는 409
  }
  const { d, changedSecrets } = saved;
  // v3.114(사용자 신고 — 엣지 아이실론 비밀번호를 고쳐도 반영이 안 됨 · 선택 '자격증명 바뀔 때만 자동'): 비밀번호 · 접속처를 바꾼 **수정**이면 저장 직후 1회 바로 수집한다.
  //   엣지 장비는 그 엣지에 곧바로 알려 새 설정을 지금 받게 하고(다음 설정 pull 을 기다리지 않는다), 중앙 장비는 지금 수집을 뒤에서 시작한다(응답은 기다리지 않는다).
  //   데모 계정은 사람이 등록한 장비에 접속하지 않는다(v2.720 B2-04 와 같은 규칙).
  const why = isDemoGuest(req.user) && !isDemoId(d.id) ? [] : autoCollectReasons(prevDev, req.body || {}, d, changedSecrets);
  const isEdgeDev = !!(d.agent || '').trim();
  // 반증 E: 감사 기록은 저장 직후에 남긴다(전달을 기다리는 동안 프로세스가 끝나도 '저장' 기록은 남게) — 전달 결과는 응답이 말한다.
  const autoText = why.length ? ` · 저장 뒤 바로 수집(${why.join('+')} · ${isEdgeDev ? '엣지에 알림' : '중앙'})` : '';
  logAudit({ user: req.user?.username, action: '스토리지 장비 저장', target: `${d.type}/${d.name}`, detail: `${d.host} · 수집=${d.agent || '중앙'}${autoText}`, ...withSecretChanges(auditChangeFields(prevDev, d), {}, [], [...changedSecrets, ...(d.droppedSecrets || [])]) });
  let autoCollect = null;
  if (why.length) {
    if (isEdgeDev) {
      const r = await edgeCollectNow(d);
      autoCollect = { mode: 'edge', agent: d.agent, why, ...r };
    } else {
      // 반증 1(중앙 변형): 주기 수집이 옛 정보로 이 장비를 잡고 있으면 끝나기를 기다렸다 새 정보로 한 번 더(같은 정보면 그 결과로 대신).
      let waitStaleMs = 0;
      try { const full = getDeviceWithSecret(d.id); waitStaleMs = full ? inFlightMaxMsFor(full) : 0; } catch { waitStaleMs = 0; }
      collectDeviceNow(d.id, { waitStaleMs }).catch((e) => console.warn(`[storage] 저장 뒤 바로 수집 실패(${d.id}): ${String(e?.message || e).slice(0, 200)}`));
      autoCollect = { mode: 'central', why, text: '중앙이 이 장비를 지금 새 설정으로 수집합니다(옛 설정으로 수집하던 중이면 그것이 끝난 뒤) — 끝나면 표에 반영됩니다.' };
    }
  }
  res.status(201).json({ ok: true, device: d, ...(autoCollect ? { autoCollect } : {}) });
});

api.delete('/tools/storage/devices/:id', adminOnly, fullScopeOnly, (req, res) => {
  const refused = registryWriteRefusal();   // 결정(78 남긴 것 ①): 읽기 오류 중에는 409(읽지 못한 빈 목록으로 '없음' 을 답하지 않는다)
  if (refused) return res.status(409).json(refused);
  const prevDev = storageDevRecOf(req.params.id);
  if (!deleteDevice(req.params.id)) return res.status(404).json({ ok: false, reason: '장비를 찾을 수 없습니다.' });
  dropSnapshot(req.params.id); // 지운 장비의 낡은 스냅샷이 화면에 유령으로 남지 않게
  logAudit({ user: req.user?.username, action: '스토리지 장비 삭제', target: req.params.id, ...(prevDev ? auditChangeFields(prevDev, null) : {}) });
  res.json({ ok: true });
});

/**
 * 수집 작업 로그(v2.315, 사용자 요구 '진행중/완료 창').
 * poller.inFlight = 지금 수집 중인 장비('진행중'), events = 최근 완료 이벤트('완료', newest-first).
 * 조회 전용이라 fullScopeOnly(스토리지는 vCenter 범위 밖 — 다른 스토리지 조회와 동일 게이트).
 */
api.get('/tools/storage/activity', toolsPerm, fullScopeOnly, (req, res) => {
  // v2.599(AUTHZ-2599-03): 목록과 같은 기준 — 비-admin 에는 작업 로그의 관리 주소도 가린다.
  const admin = isAdminReq(req);
  const events = listActivity(Number(req.query.limit) || 100);
  const poller = storagePollerStatus();   // v2.600: poller(inFlight 이름)도 같은 기준으로
  res.json({ poller: admin ? poller : maskPollerStatus(poller, listDevices().map((d) => d.host)), events: admin ? events : maskActivityEvents(events), ...(admin ? {} : { addressHidden: true }) });
});

/**
 * 전체 새로고침(v2.315, 사용자 요구) — 중앙 직접(agent 빈) 장비를 즉시 재수집한다.
 * pollStorageOnce 를 재사용해 폴러의 재진입 가드·병렬 3개 제한을 그대로 탄다(부하 평탄화).
 * 엣지 위임 장비는 재수집 요청을 남기고(v2.582) 그 엣지들에 바로 알린다(v3.114 — 엣지마다 한 번 · 동시 4 · 전달 결과를 엣지별로 싣는다).
 */
api.post('/tools/storage/collect-all', adminOnly, fullScopeOnly, async (req, res) => {
  try {
    // v2.720(감사 B2-04): 데모 계정은 데모 장비(mock-)만 — 사람이 등록한 장비에 접속하거나 엣지 재수집을 요청하지 않는다.
    const demoOnly = isDemoGuest(req.user);
    const all = listDevices().filter((d) => d.enabled !== false && (!demoOnly || isDemoId(d.id)));
    const edgeDevs = all.filter((d) => (d.agent || '').trim());
    const edge = edgeDevs.length;
    const central = all.length - edge;
    // v2.582 BUG-2: 엣지 위임 장비는 '다음 주기' 로 안내만 했다 — 형제 도구(SAN 스위치 v2.516)는 재수집 요청을
    // 등록해 엣지가 다음 설정 pull 때 즉시 수집·push 한다. 같은 큐(collectRequests)를 쓰고 연타는 hasPendingRequest 가 막는다.
    // v3.114(반증 C): 엣지 요청 · 알림을 중앙 장비 수집보다 **먼저** 시작한다 — 예전 순서면 '바로' 가 중앙 수집 시간만큼 늦었다.
    let requested = 0; let alreadyQueued = 0;
    for (const d of edgeDevs) {
      if (hasPendingRequest(d.id)) { alreadyQueued++; continue; }
      try { requestCollect(d.id, d.agent); requested++; } catch { /* 한 대 실패가 전체를 막지 않게 */ }
    }
    // 요청을 남긴 엣지마다 한 번씩 바로 알린다(엣지마다 응답 상한 — 닿지 않는 엣지가 전체를 붙잡지 않게). 실패한 엣지는 큐의 요청을 다음 pull 이 가져간다.
    const nudgeP = edgeDevs.length
      ? nudgeStorageEdges(edgeDevs.map((d) => d.agent), { nudge: (a) => nudgeWithin(nudgeStorageEdge(a)) })
      : Promise.resolve([]);
    const result = await pollStorageOnce({ demoOnly }); // { ok, fail } 또는 { skipped:true }(이미 진행 중)
    // 반증 2: 전달 직후 그 엣지 몫 중 엣지가 가져가지 않은 요청(pending) 수 — 단건 문구와 같은 판정으로 말한다. 반증 D: 주기는 엣지마다.
    const nudged = (await nudgeP).map((n) => ({
      agent: n.agent, ...publicNudge(n),
      notTaken: edgeDevs.filter((d) => String(d.agent).trim().toLowerCase() === String(n.agent).toLowerCase() && requestState(d.id)?.state === 'pending').length,
      pull: configPullOf(n.agent),
    }));
    const edgeText = edgeRefreshText({ edge, requested, alreadyQueued, nudged, takeMax: TAKE_MAX });
    logAudit({ user: req.user?.username, action: '스토리지 전체 새로고침',
      detail: `중앙 ${central}대 재수집(${result.skipped ? '이미 진행중' : `성공 ${result.ok}·실패 ${result.fail}`}) · 엣지 ${edge}대 중 요청 ${requested}(대기중 ${alreadyQueued}) · 바로 전달 ${nudged.filter((n) => n.ok).length}/${nudged.length}곳${nudged.some((n) => n.waiting) ? `(응답 대기 ${nudged.filter((n) => n.waiting).length})` : ''}` });
    res.json({ ok: true, central, edge, requested, alreadyQueued, result, nudged, edgeText, minEdgeVersion: MIN_STORAGE_RUN_EDGE_VERSION });
  } catch (e) { res.status(502).json({ ok: false, reason: e.message }); }
});

/**
 * 지금 수집(연결 테스트 겸) — 중앙 수집 장비는 즉시, 엣지 위임 장비는 **재수집 요청 등록 + 그 엣지에 바로 전달**(v3.114).
 * v2.316(사용자 버그 신고): 과거엔 엣지 장비에 안내 메시지만 반환하고 아무것도 하지 않았다 —
 * collectRequests 큐에 요청을 남기면 엣지가 다음 config pull(≤5분) 때 즉시 수집 + 즉시 push 한다.
 * v3.114: 그 '다음 pull' 을 기다리지 않는다 — central/storageRemote.js 가 엣지의 /api/collector/storage-run 을 부른다(전달 실패면 예전처럼 큐가 가져간다).
 */
api.post('/tools/storage/devices/:id/collect', adminOnly, fullScopeOnly, async (req, res) => {
  try {
    const dev = listDevices().find((d) => d.id === req.params.id);
    if (!dev) return res.status(404).json({ ok: false, reason: '장비를 찾을 수 없습니다.' });
    // v2.720(감사 B2-04): 데모 계정은 데모 장비만 수집할 수 있다(사람이 등록한 장비 접속·엣지 요청 금지).
    if (isDemoGuest(req.user) && !isDemoId(dev.id)) return res.status(403).json({ ok: false, error: 'forbidden', demoGuest: true, reason: '데모 계정은 데모 장비만 수집할 수 있습니다.' });
    if ((dev.agent || '').trim()) {
      // v3.114(사용자 신고 '수집 버튼을 눌러도 반응이 없어'): 예전에는 큐에 남기기만 하고 엣지의 다음 설정 pull(기본 5분)을 기다렸다 — 화면은 그 202 를
      //   '수집 완료 — 갱신됨' 으로 그렸다. 이제 그 엣지에 곧바로 알리고(엣지가 설정을 지금 받아 수집 · push), 전달 결과를 그대로 말한다.
      const r = await edgeCollectNow(dev);
      logAudit({ user: req.user?.username, action: '스토리지 재수집 요청(엣지)', target: `${dev.name}(${dev.id})`, detail: `엣지 ${dev.agent} · 바로 전달 ${r.nudge?.ok ? '성공' : r.nudge?.waiting ? '응답 대기' : `실패(${r.nudge?.kind || ''})`}${r.requestState ? ` · 요청 ${r.requestState}` : ''}` });
      return res.status(202).json({ ok: true, requested: true, nudge: r.nudge, requestState: r.requestState, reason: r.text, minEdgeVersion: MIN_STORAGE_RUN_EDGE_VERSION });
    }
    // v2.591 L1: 이미 수집 중이면 새 세션을 열지 않는다 — '됐다' 고 말하지 않고 409 로 그 사실을 알린다.
    const t0 = Date.now();
    if (!(await collectDeviceNow(req.params.id))) return res.status(409).json({ ok: false, busy: true, reason: '이 장비는 지금 수집 중입니다 — 끝나면 결과가 표에 반영됩니다(같은 장비에 세션을 두 개 열지 않습니다).' });
    // v3.114(Chromium 확인에서 드러남): 수집이 **끝났다** 와 **성공했다** 는 다르다 — 예전에는 장비가 응답하지 않아도(EHOSTUNREACH · 인증 실패) '수집 완료 — 갱신됨' 이었다.
    //   이번 실행이 남긴 스냅샷에 오류가 있으면 그 사유를 함께 준다(관리자 전용 라우트 — 표가 이미 같은 사유를 보인다).
    const snap = localSnapshots().find((x) => x?.deviceId === dev.id && Number(x?.collectedAt) >= t0 - 1000) || null;
    const err = snap && typeof snap.error === 'string' && snap.error.trim() ? capStr(snap.error.trim(), 300) : '';
    logAudit({ user: req.user?.username, action: '스토리지 즉시 수집', target: req.params.id, ...(err ? { detail: '수집 실패' } : {}) });
    res.json(err ? { ok: true, collected: true, failed: true, reason: `수집했지만 장비 응답이 실패했습니다 — ${err}` } : { ok: true, collected: true });
  } catch (e) { res.status(502).json({ ok: false, reason: e.message }); }
});


/* ── 수집 주기 설정(v2.409, 사용자 요구 '중앙에서 엣지의 스토리지 수집 주기를 설정') ─────────
 * 중앙은 엣지에 명령을 밀어넣을 수 없다(엣지는 NAT/폐쇄망 뒤 — 아웃바운드 pull 만). 그래서
 * 주기도 '설정 파일 → storage-config pull 응답 → 엣지 적용' 경로로 배포한다. 여기 저장은
 * 장비 구성 변경과 같은 무게라 adminOnly + 감사로그.
 */

/** 현재 설정 + 이 노드(중앙)의 실효 주기 + 항목 사양(하한/기본/설명 — UI 폼의 단일 소스). */
api.get('/tools/storage/intervals', adminOnly, fullScopeOnly, (_req, res) => {
  // 112회차(106회차가 남긴 것 — 재현): 주기 파일을 못 읽은 동안 아래 config 는 저장된 값이 아니라 빈 지정이다 — 그 사실을 싣지 않아 화면이 빈 폼을 그렸고,
  //   다시 읽힌 뒤의 저장(전체 교체)이 엣지별 주기를 보존본 없이 전부 지웠다(409 는 읽기 오류가 이어지는 동안만 막는다). 화면이 저장을 잠그고 폼을 다시 채운다.
  const le = storageIntervalsLoadError();
  res.json({
    ok: true,
    spec: INTERVAL_SPEC,
    config: loadIntervalConfig(),
    ...(le ? { loadError: { reason: String(le.reason || '').slice(0, 300), readError: le.readError === true } } : {}),   // 112회차
    // 중앙 자신(직접 수집 장비 = agent '')이 지금 쓰는 값과 그 출처(central/env/default).
    central: { effective: runtimeIntervalSource(), env: envIntervals() },
    agents: knownAgentNames(),
    // 엣지별로 '지금 무엇이 배포될 예정인지'(전역+개별 병합 결과) — 저장 전에 결과를 볼 수 있게.
    effectiveByAgent: Object.fromEntries(['', ...knownAgentNames()].map((a) => [a, intervalsForAgent(a)])),
  });
});

/**
 * 전체 교체 저장. Body: { global:{...}, agents:{ '<엣지명>':{...}, '':{중앙} } }
 * 비어 있는 항목은 '미지정' 이고, 미지정 항목은 엣지가 자기 portal.env/기본값을 유지한다
 * (전 키를 채워 배포하면 현장 설정을 통째로 덮어쓰기 때문 — intervals.js 계약).
 */
api.put('/tools/storage/intervals', adminOnly, fullScopeOnly, (req, res) => {
  // 105회차 A5: 주기 파일 읽기 오류(원본 그대로) 중에는 저장하지 않는다 — 사유를 화면까지.
  { const ref = storageIntervalsWriteRefusal(); if (ref) return res.status(409).json(ref); }
  try {
    const r = saveIntervalConfig({ global: req.body?.global || {}, agents: req.body?.agents || {} });
    // 중앙 자신은 pull 축이 없으므로 저장 즉시 반영(엣지는 다음 config pull 때 받는다).
    let own = null;
    try { own = applyOwnIntervals(); } catch (e) { own = { applied: false, reason: e.message }; }
    logAudit({ user: req.user?.username, action: '스토리지 수집 주기 변경',
      target: `전역 ${Object.keys(r.config.global).length}항목 · 엣지 ${Object.keys(r.config.agents).length}곳`,
      detail: JSON.stringify(r.config).slice(0, 500) });
    res.json({ ...r, own, central: { effective: runtimeIntervalSource(), env: envIntervals() },
      effectiveByAgent: Object.fromEntries(['', ...knownAgentNames()].map((a) => [a, intervalsForAgent(a)])),
      // 정직 표기: 엣지 반영은 즉시가 아니다 — 그 엣지의 '설정 pull 주기'만큼 걸릴 수 있다.
      note: '엣지에는 다음 설정 pull 때 적용됩니다(엣지별 pull 주기만큼 지연될 수 있음).' });
  } catch (e) { res.status(400).json({ ok: false, reason: e.message }); }
});

/*
 * v3.90.0 — 끊김 · 수집 실패 알림 설정(사용자 요청 2026-12-15 "수집/살아있는지 여부는 설정에서 지정 · 연결 끊기면 관리자에게 메일").
 *   · 생존 확인(1분 TCP · 연속 3회 · 끊김 메일)은 **포탈 서비스 상태 모니터링 설정**이 진실이다 — 여기서는 그 값을 읽어 보이기만 한다(두 곳에서 고치게 두지 않는다).
 *   · 수집 실패가 이어질 때 메일(storage/collectMail.js)의 설정은 여기서 읽고 쓴다. 게이트는 주기 설정과 같다(관리자 ∧ 전체 범위).
 */
async function collectMailPayload() {
  const cm = await import('../../storage/collectMail.js');
  const le = cm.collectMailSettingsLoadError();
  let svc = null;
  try {
    const ss = (await import('../../svcstatus/settings.js')).loadSvcStatusSettings();
    svc = { enabled: ss.enabled !== false, storageOn: ss.kinds?.storage !== false, intervalMs: ss.intervalMs, failThreshold: ss.failThreshold,
      alertsDown: ss.alerts?.down !== false, unknownMin: ss.alerts?.unknownMin ?? null, extraTo: (ss.alerts?.to || []).length };
  } catch { svc = null; }
  let adminTo = []; let mail = null;
  try {
    const { load: loadMail } = await import('../../mail/settings.js');
    const { resolveRecipients } = await import('../../mail/kinds.js');
    const cfg = loadMail();
    const r = resolveRecipients(cfg, cm.MAIL_KIND, null);
    adminTo = r.ok ? r.to : [];
    mail = { enabled: !!cfg.enabled, smtp: !!String(cfg.smtp?.host || '').trim(), kindOff: (cfg.kinds || {})[cm.MAIL_KIND]?.enabled === false, reason: r.ok ? '' : String(r.reason || '') };
  } catch { /* 메일 설정을 못 읽음 — mail 은 null */ }
  return {
    ok: true, settings: cm.loadCollectMailSettings(), defaults: cm.DEFAULTS, limits: cm.LIMITS, toMax: cm.TO_MAX,
    adminTo, mail, info: cm.collectMailInfo(), svcStatus: svc,
    ...(le ? { loadError: { reason: String(le.reason || '').slice(0, 300), readError: le.readError === true } } : {}),
  };
}
api.get('/tools/storage/collect-mail', adminOnly, fullScopeOnly, async (_req, res) => {
  try { res.json(await collectMailPayload()); } catch (e) { res.status(500).json({ ok: false, reason: String(e?.message || e).slice(0, 200) }); }
});
api.put('/tools/storage/collect-mail', adminOnly, fullScopeOnly, async (req, res) => {
  const cm = await import('../../storage/collectMail.js');
  { const ref = cm.collectMailWriteRefusal(); if (ref) return res.status(409).json(ref); }
  try {
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const s = cm.saveCollectMailSettings(body);
    logAudit({ user: req.user?.username, action: '스토리지 수집 실패 메일 설정 변경',
      target: `${s.enabled ? '켜짐' : '꺼짐'} · 연속 ${s.after}회 · 회복 ${s.recovery ? '보냄' : '안 보냄'} · 관리자 ${s.includeAdmin ? '포함' : '제외'} · 추가 ${s.to.length}명` });
    res.json(await collectMailPayload());
  } catch (e) {
    // 저장 거절(읽기 오류 409 — code settings-unreadable) · 입력 오류(400) 둘뿐이다 — 503 을 내지 않는다(지속 503 표지 규칙 · rackR14fix1201).
    const status = e?.status === 409 ? 409 : 400;
    res.status(status).json({ ok: false, reason: String(e?.message || e).slice(0, 300), ...(e?.code ? { code: String(e.code) } : {}), ...(e?.field ? { field: e.field } : {}) });
  }
});

/* ── CSV 일괄 관리(v2.313, 사용자 요구) — 내보내기·샘플·가져오기. 전부 adminOnly(장비 구성). ── */

const dcNameMap = () => { try { const m = new Map(listDatacenters().map((x) => [x.id, x.name || x.id])); return (id) => m.get(id) || id || ''; } catch { return (id) => id || ''; } };


/**
 * 가져오기 본문 → 파싱 결과(v2.513). `text` 가 오면 자유텍스트, 아니면 기존 CSV.
 * 두 경로가 **같은 행 형태**를 만들어 뒤 파이프라인(analyzeImport → saveDevice)을 공유한다.
 */
/** 결정(78 남긴 것 ③): 행 필드 ← 저장 장비(비밀 없음). 수정 행의 빈 칸만 이것으로 채운다(storage/csv.js KEEP_ON_BLANK). */
const ST_FROM_SAVED = {
  name: (d) => d.name || '', username: (d) => d.username || '', collectMethod: (d) => String(d.collectMethod || '').toLowerCase(),
  sshPort: (d) => (d.sshPort == null ? '' : String(d.sshPort)), datacenter: (d) => d.datacenterId || '', agent: (d) => d.agent || '',
  enabled: (d) => d.enabled !== false, note: (d) => d.note || '',
};
function stParseBody(body = {}) {
  const raw = String(body.text ?? body.csv ?? '');
  const format = body.format === 'text' || (body.text != null && body.csv == null) ? 'text' : 'csv';
  const r = format === 'text'
    ? { ...parseDevicesText(raw, { defaults: body.defaults || {} }), format, raw }
    : { ...parseDevicesCsv(raw), warnings: [], headerUsed: null, order: TEXT_FIELDS, format, raw };
  // 결정(78 남긴 것 ③): 수정 행(같은 host+type)의 빈 칸은 저장값 유지 — 드라이런 · 연결 테스트 · 저장이 모두 이 채운 행을 본다(드라이런 통과 = 저장 성공).
  if (Array.isArray(r.rows) && r.rows.length) {
    const byKey = new Map(listDevices().map((d) => [`${d.host}|${d.type}`, d]));
    r.rows = fillBlankFromSaved(r.rows, (row) => byKey.get(`${row.host}|${row.type}`), ST_FROM_SAVED);
  }
  return r;
}

/**
 * 현재 등록 장비를 CSV 로 내보내기. 기본은 비밀번호 제외(listDevices 계약).
 * ?passwords=1(v2.317, 사용자 요구 '포함 여부 선택'): 평문 비밀번호 포함 — 자격증명 일괄
 * 덤프이므로 **requireSettingsOwner**(백업 라우트와 동일 게이트 — server/CLAUDE.md 규칙)를
 * 추가로 통과해야 하고 감사로그를 남긴다. admin 이어도 소유자가 아니면 403.
 */
api.get('/tools/storage/devices/export.csv', csvPerm, adminOnly, fullScopeOnly, (req, res) => {
  const withPw = String(req.query.passwords || '') === '1';
  const send = () => {
    const devices = withPw ? listDevicesWithSecrets() : listDevices();
    const csv = devicesToCsv(devices, dcNameMap(), { includePasswords: withPw });
    logAudit({ user: req.user?.username, action: withPw ? '스토리지 CSV 내보내기(비밀번호 포함)' : '스토리지 CSV 내보내기', detail: `${devices.length}대` });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="storage-devices${withPw ? '-with-passwords' : ''}.csv"`);
    res.send(csv);
  };
  if (withPw) return requireSettingsOwner(req, res, send);
  send();
});

/** 샘플 CSV 템플릿 다운로드 — 헤더 + 컬럼 설명 주석 + 예시 2행. */
api.get('/tools/storage/devices/sample.csv', csvPerm, adminOnly, fullScopeOnly, (_req, res) => {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="storage-devices-sample.csv"');
  res.send(sampleCsv());
});

/* ── 자유텍스트 내보내기·샘플(v2.513, 사용자 요청) ──
 * CSV 는 헤더·구분자를 맞춰야 하는데 현장 장비 목록은 위키 표·메일 본문·엑셀 한 컬럼으로 온다.
 * 붙여넣은 그대로 받는 경로를 같은 파이프라인에 붙였다. **비밀번호는 담지 않는다**(CSV 와 같은 계약). */
api.get('/tools/storage/devices/export.txt', csvPerm, adminOnly, fullScopeOnly, (req, res) => {
  const devices = listDevices();
  logAudit({ user: req.user?.username, action: '스토리지 자유텍스트 내보내기', detail: `${devices.length}대` });
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="storage-devices.txt"');
  res.send(devicesToText(devices, dcNameMap()));
});

api.get('/tools/storage/devices/sample.txt', csvPerm, adminOnly, fullScopeOnly, (_req, res) => {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="storage-devices-sample.txt"');
  res.send(sampleText());
});

/**
 * CSV 일괄 가져오기 — body.csv 텍스트를 파싱해 행마다 saveDevice.
 * (host+type) 동일 장비는 수정(update), 없으면 추가. datacenter 는 이름/ID 모두 해석.
 * 행별 성공/실패를 정직하게 반환(부분 성공 허용 — 한 행 오류가 전체를 막지 않음).
 *
 * body.dryRun=true(v2.317, 사용자 요구 '무결성 검사'): **저장하지 않고** 행별 판정만 반환.
 * 검증 규칙은 실제 저장과 동일(registry.deviceInputIssue 단일 소스 — analyzeImport 주석) +
 * 파일 내 중복(host+type) 검출. UI 는 검증 통과 후에만 실행 버튼을 활성화한다.
 */
api.post('/tools/storage/devices/import', csvPerm, adminOnly, fullScopeOnly, textFields('text'), (req, res) => {
  const refused = registryWriteRefusal();   // 결정(78 남긴 것 ①): 읽기 오류 중에는 409 — 빈 목록과 대조하면 전부 '추가' 로 보인다(드라이런 포함)
  if (refused) return res.status(409).json(refused);
  const { rows, error, warnings, headerUsed, order, format, raw } = stParseBody(req.body || {});
  if (error) return res.status(400).json({ ok: false, reason: error });
  if (!rows.length) return res.status(400).json({ ok: false, reason: '가져올 데이터 행이 없습니다.' });

  // datacenter 이름/ID → ID 해석 준비(이름 매칭은 대소문자 무시).
  let dcs = [];
  try { dcs = listDatacenters(); } catch { /* 목록 실패 시 원문 그대로 저장 */ }
  const resolveDc = (v) => {
    const s = String(v || '').trim();
    if (!s) return '';
    if (dcs.some((d) => d.id === s)) return s;
    const byName = dcs.find((d) => String(d.name || '').toLowerCase() === s.toLowerCase());
    return byName ? byName.id : s; // 못 찾으면 원문 유지(유효 ID 일 수 있음)
  };
  // (host+type) → 기존 장비 id 맵(멱등 update). 구분자 '|' — host 정규식(RE_HOST)이 배제하는
  // 문자라 host/type 경계가 모호해지지 않는다(과거 NUL 구분자는 소스 NUL 금지 규칙 위반).
  const key = (h, t) => `${h}|${t}`;
  // v2.545: 값은 **장비 그대로** 둔다 — 아래 `methodChangeHints` 가 현재 수집 방식을 봐야 한다.
  const existing = new Map(listDevices().map((d) => [key(d.host, d.type), d]));

  // 무결성 분석(드라이런·실제 가져오기 공용) — 실제 저장과 같은 검증 규칙을 탄다.
  const { report, summary } = analyzeImport(rows, {
    existingKey: (h, t) => existing.get(key(h, t))?.id,
    resolveDc,
    validate: deviceInputIssue,
  });
  // v2.513: 오류 행에 '어디를 어떻게 고쳐라' 를 붙인다(사용자 요청). 판정은 다시 하지 않는다.
  const adv = enrichAdvice(report, rows, {
    text: raw, order, format, fields: TEXT_FIELDS,
    ctx: {
      types: STORAGE_TYPES.filter((t) => t.implemented).map((t) => t.type),
      agents: knownAgentNames(),
      datacenters: dcs.map((d) => d.name || d.id),
    },
  });

  if (req.body?.dryRun) {
    // v2.545: '수집 방식 칸이 비어 조용히 기본값으로 바뀌는 행' 을 같은 힌트 목록에 얹는다.
    const hints = [...adv.hints, ...methodChangeHints(rows, (h, t) => existing.get(key(h, t)))];
    return res.json({ ok: true, dryRun: true, report: adv.report, summary, hints,
      warnings: warnings || [], headerUsed: headerUsed || null, format, total: rows.length });
  }

  // v2.513: '검증을 통과한 일부만 등록'(사용자 요청).
  //  · selectLines — 화면에서 고른 줄 번호
  //  · testRunId   — 연결 테스트 통과 줄과의 **교집합**만 저장
  const tested = req.body?.testRunId ? passedLines(req.body.testRunId) : null;
  if (req.body?.testRunId && tested == null) {
    return res.status(400).json({ ok: false, reason: '연결 테스트 결과를 찾을 수 없습니다(15분 지나 폐기되었을 수 있습니다) — 다시 테스트하세요.' });
  }
  const sel = selectRows(rows, report, {
    lines: Array.isArray(req.body?.selectLines) ? req.body.selectLines : null,
    requireTested: tested,
  });

  let added = 0, updated = 0; const failed = [];

  for (const row of sel.picked) {
    // 결정 작업 중 발견(재현 — decideRegistry3189 ③): v2.545 가 map 값을 장비 객체로 바꾼 뒤 여기만 `.id` 를 빠뜨려 **객체를 id 로** 넘겼다 —
    //   saveDevice 가 그 id 로 장비를 못 찾아 신규로 보고 '같은 host 의 같은 타입 장비가 이미 등록돼 있습니다' 로 떨어졌다(드라이런은 '수정' 이라 했는데 수정 행이 전부 실패).
    const id = existing.get(key(row.host, row.type))?.id;
    const input = {
      id, type: row.type, name: row.name, host: row.host, username: row.username,
      collectMethod: row.collectMethod, sshPort: row.sshPort, datacenterId: resolveDc(row.datacenter),
      agent: row.agent, enabled: row.enabled, note: row.note,
    };
    if (row._hasPassword) input.password = row.password; // 비우면 기존 유지(saveDevice 규칙)
    if (row.nodeLoadEnabled !== undefined) input.nodeLoadEnabled = row.nodeLoadEnabled; // v2.938: 빈 칸은 키를 만들지 않는다(normalizeDevice 가 기존 값을 유지)
    try {
      saveDevice(input);
      if (id) updated++; else added++;
    } catch (e) { failed.push({ line: row._line, name: row.name || row.host, reason: e.message }); }
  }
  logAudit({ user: req.user?.username, action: `스토리지 장비 대량 가져오기(${format === 'text' ? '자유텍스트' : 'CSV'})`,
    detail: `추가 ${added}·수정 ${updated}·실패 ${failed.length}·제외 ${sel.skipped.length}${tested ? ' (연결 통과분만)' : ''}` });
  res.json({ ok: true, added, updated, failed, skipped: sel.skipped, total: rows.length, format });
});

/* ── 실제 연결 테스트(v2.513, 사용자 요청 "실제로 테스트해서 동작하는지 검증") ──
 * 저장 **전에** 행마다 로그인을 시도한다. 형식 검증만으로는 계정·비번·방화벽·SSH 알고리즘을 알 수 없다.
 *
 * ⚠ 엣지 위임 장비(`agent` 지정)는 중앙에서 직접 닿을 수 없어 '실패' 가 아니라 **'테스트 불가'** 다
 *   (닿지 못한 것을 실패라 하면 사용자가 멀쩡한 자격증명을 의심하며 고친다 — 정직 규약).
 * ⚠ 자동 재시도 없음 — 잘못된 비밀번호를 반복하면 어레이 계정이 잠긴다(bulkRun 이 강제).
 */
api.post('/tools/storage/devices/import/test', csvPerm, adminOnly, fullScopeOnly, textFields('text'), (req, res) => {
  const refused = registryWriteRefusal();   // 결정(78 남긴 것 ①): 읽지 못한 빈 목록과 대조하지 않는다(저장 비밀번호 판정도 못 한다)
  if (refused) return res.status(409).json(refused);
  const p = stParseBody(req.body || {});
  if (p.error) return res.status(400).json({ ok: false, reason: p.error });

  let dcs = [];
  try { dcs = listDatacenters(); } catch { /* 원문 유지 */ }
  const resolveDc = (v) => {
    const t = String(v || '').trim();
    if (!t) return '';
    if (dcs.some((d) => d.id === t)) return t;
    const byName = dcs.find((d) => String(d.name || '').toLowerCase() === t.toLowerCase());
    return byName ? byName.id : t;
  };
  const key = (h, t) => `${h}|${t}`;
  const existing = new Map(listDevices().map((d) => [key(d.host, d.type), d]));

  // 형식 오류 행은 테스트하지 않는다(로그인 시도가 무의미하고 장비에 부하만 준다).
  const { report } = analyzeImport(p.rows, {
    existingKey: (h, t) => existing.get(key(h, t))?.id,
    resolveDc, validate: deviceInputIssue,
  });
  const okLines = new Set(report.filter((r) => r.action !== 'error').map((r) => r.line));
  const targets = p.rows.filter((r) => okLines.has(r._line));
  if (!targets.length) return res.status(400).json({ ok: false, reason: '형식 검증을 통과한 행이 없습니다 — 먼저 오류를 고치세요.' });

  const started = startBulkTest({
    kind: 'storage', rows: targets, user: req.user?.username || '',
    skipReason: (row) => (String(row.agent || '').trim()
      ? `엣지 위임 장비(${row.agent}) — 중앙에서 직접 접속할 수 없어 테스트하지 않았습니다. 등록 후 엣지에서 수집됩니다.`
      : null),
    testOne: async (row) => {
      const input = {
        type: row.type, name: row.name, host: row.host, username: row.username,
        password: row.password, collectMethod: row.collectMethod, sshPort: row.sshPort,
        datacenterId: resolveDc(row.datacenter), agent: row.agent, enabled: row.enabled, note: row.note,
      };
      // 비밀번호가 비어 있으면(기존 유지) 저장된 값으로 테스트한다 — 그게 실제 수집이 쓸 값이다.
      if (!row._hasPassword) {
        const prev = existing.get(key(row.host, row.type));
        const full = prev ? getDeviceWithSecret(prev.id) : null;
        if (!full?.password) return { ok: false, reason: '비밀번호가 없습니다 — 신규 등록이면 password 열에 비밀번호를 적으세요.' };
        if (storageAccessMoved(full, input)) return { ok: false, reason: '계정 · SSH 포트가 저장된 값과 달라 저장 비밀번호로 시험하지 않습니다 — password 열에 비밀번호를 적으세요.' };   // 23회차 S-1
        input.password = full.password; input.id = full.id;   // 저장값 그대로의 시험 — 통하면 그 장비의 인증 정지를 푼다(clearByTest)
      }
      try {
        const r = await testDeviceConnection(input, { timeoutMs: 60_000 });
        return r?.ok
          ? { ok: true, detail: { summary: r.summary || r.model || '로그인 성공' } }
          : { ok: false, reason: r?.error || r?.reason || '로그인 실패', detail: { phase: r?.phase, hint: r?.hint } };
      } catch (e) { return { ok: false, reason: e?.message || String(e) }; }
    },
  });
  if (!started.ok) return res.status(409).json(started);
  logAudit({ user: req.user?.username, action: '스토리지 대량 연결 테스트', detail: `${targets.length}대 시도(형식 오류 ${p.rows.length - targets.length}건 제외)` });
  res.json({ ok: true, id: started.id, total: targets.length });
});

/** 연결 테스트 진행률·결과(폴링). 자격증명은 응답에 없다(bulkRun publicRun). */
api.get('/tools/storage/devices/import/test/:id', csvPerm, adminOnly, fullScopeOnly, (req, res) => {
  const run = publicRun(req.params.id);
  if (!run || run.kind !== 'storage') return res.status(404).json({ ok: false, reason: '실행을 찾을 수 없습니다(15분 지나 폐기되었을 수 있습니다).' });
  res.json({ ok: true, ...run });
});

/**
 * 데모 계정 판본 — 장비 하나를 보는 조회는 데모(mock-) 장비만(사람 장비는 404 — 있다는 사실도 알리지 않는다). 판정 코어는 auth/demoGuest.isDemoGuest + mock/demo/storage.isDemoId.
 * 반증 5회차 M-2(재현): 영역 현황(/areas) · 원문(/areas/json)만 이 가드가 없어 adminOnly 라 operator 판본이 없는데 데모 계정(role admin)이
 *   사람 장비의 수집 원문(관리 IP · 계정 이름이 실린 API 응답)을 받았다 — 같은 장비 조회(node-load 등)와 같은 가드를 단다.
 */
const demoGuard = (req, res, id) => { if (isDemoGuest(req.user) && !isDemoId(id)) { res.status(404).json({ ok: false, error: 'not-found' }); return true; } return false; };

/** 영역별 수집 현황 + 원문(이 노드 DB — 중앙 수집 장비 전용. 엣지 장비 원문은 엣지 DB 에 있음). */
api.get('/tools/storage/devices/:id/areas', adminOnly, fullScopeOnly, async (req, res) => {
  if (demoGuard(req, res, String(req.params.id || ''))) return;
  res.json({ db: await dbAvailable(), labels: AREA_LABEL, rows: await areaSummary(req.params.id) });
});

/** 영역 원문 JSON 1건 — ?endpoint= (DB api_latest 최신본, 512KB 절단 표기). */
api.get('/tools/storage/devices/:id/areas/json', adminOnly, fullScopeOnly, async (req, res) => {
  if (demoGuard(req, res, String(req.params.id || ''))) return;
  const row = await areaJson(req.params.id, String(req.query.endpoint || ''));
  if (!row) return res.status(404).json({ ok: false, reason: '해당 엔드포인트의 저장된 원문이 없습니다(엣지 수집 장비면 원문은 엣지 DB 에 있습니다).' });
  res.json({ ok: true, ...row });
});

/**
 * 용량 시계열(추이) — ?days=N (기본 30, 1~400).
 * v2.318(추이 그래프): 7일 초과 구간은 ~800점 목표로 시간 버킷 평균 다운샘플 — raw 는
 * LIMIT 5000 에 앞부분만 잘려 장기 구간에서 최근 데이터가 안 보였다(db.js selCapBucket 주석).
 */

/**
 * 추이 기간 프리셋(v2.380) — 12시간·24시간·1주를 사용자 요구로 추가.
 * 기존 days 파라미터도 계속 받는다(하위호환: 링크·북마크가 깨지지 않게).
 *  - 24시간 이하: 원본(raw) 조회 — 10분 수집 주기라 12h=72점·24h=144점으로 충분히 가볍다.
 *  - 1주 이상: 버킷 평균으로 ~800점 목표 다운샘플(raw 는 LIMIT 5000 에 앞부분만 남아
 *    장기 구간에서 최근이 잘려 나갔다 — db.js selCapBucket 주석 참조).
 */
const USAGE_RANGES = {
  '12h': { spanMs: 12 * 3_600_000, bucketMs: 0 },
  '24h': { spanMs: 24 * 3_600_000, bucketMs: 0 },
  '7d': { spanMs: 7 * 86_400_000, bucketMs: 3_600_000 },
  '30d': { spanMs: 30 * 86_400_000, bucketMs: 6 * 3_600_000 },
  '90d': { spanMs: 90 * 86_400_000, bucketMs: 12 * 3_600_000 },
  '400d': { spanMs: 400 * 86_400_000, bucketMs: 86_400_000 },
};
function usageRange(query = {}) {
  const key = String(query.range || '');
  // 158회차(재현 — 153회차 N153-3 과 같은 꼴): 자기 키만 — `USAGE_RANGES['constructor']` 는 상속된 함수라 참이어서 range 'constructor' · spanMs 없음(빈 점)이었다.
  if (Object.hasOwn(USAGE_RANGES, key)) return { range: key, ...USAGE_RANGES[key] };
  // 하위호환: ?days=N (1~400). 기존 규칙(7일 초과면 ~800점 버킷)을 유지한다.
  const days = Math.max(1, Math.min(400, Number(query.days) || 30));
  return { range: `${days}d`, spanMs: days * 86400e3, bucketMs: days <= 7 ? 0 : Math.ceil((days * 86400e3) / 800) };
}

api.get('/tools/storage/devices/:id/history', toolsPerm, fullScopeOnly, async (req, res) => {
  const { spanMs, bucketMs, range } = usageRange(req.query);
  res.json({ db: await dbAvailable(), range, spanMs, bucketMs, points: await capacityHistory(req.params.id, Date.now() - spanMs, bucketMs) });
});

/**
 * 노드 부하 추이(v2.926 — 사용자 요청 "노드별 io network 부하를 저장하고 차트로" · "기간별 시간별로 이전 기록" · "Disk io 추가" ·
 * 성능 추천 ①CPU ④잡 엔진 ⑤지난주 같은 구간). 설계 `docs/design/isilon-node-load/README.md` §4.3.
 *  · ?range=24h|7d|30d|90d · ?group=net|disk|cpu(한 번에 한 묶음 — 단위가 달라 겹치지 않는다) · ?end=<ms>(창 끝 — 이전 구간 보기).
 *  · 24h·7d 는 원시 표(7d 는 4시간 버킷 평균 + 최대), 30d·90d 는 일 롤업 — 원시 폴백 없음. 미래 end 는 지금으로 자르고 clamped.
 *  · 클러스터 값은 그 칸의 노드를 **전부** 읽었을 때만(부분 합 금지 — nodeLoad.buildNodeLoadSeries). 비교 구간도 같은 규칙.
 *  · 장비 호출 0 — DB 만 읽는다. 폴링하지 않는다(화면이 마운트·조작 때만 부르고, 최신 창은 새 수집이 올 때 다시 부른다).
 * 게이트는 용량 추이와 같다(toolsPerm + fullScopeOnly). 데모 계정은 데모 장비만(아니면 404 — 존재를 말하지 않는다).
 */
const NL_HOUR_MS = 3_600_000; const NL_DAY_MS = 24 * NL_HOUR_MS;
/**
 * v2.932(2차 ⑨): 장비의 표본 간격 — 수집 주기(pollMs)와 노드 부하 표본 주기(nodeLoadMs — 켜진 아이실론만) 중 짧은 것. 화면 문구·창 계산(15분 칸 여부)이 이 값을 쓴다.
 * 엣지 장비는 중앙이 배포한 값이 없으면 중앙 env 기본값으로 본다(엣지 portal.env 현장 값은 중앙이 모른다 — devicePollMsByAgent 와 같은 한계).
 */
function sampleIntervalOf(dev, devs) {
  const { envPoll, pollOf } = devicePollMsByAgent(devs);
  const agent = dev?.agent || '';
  const pollMs = dev ? (pollOf.get(agent) ?? envPoll) : envPoll;
  let nodeLoadMs = null;
  try { nodeLoadMs = Number(intervalsForAgent(agent)?.nodeLoadMs); } catch { nodeLoadMs = null; }
  if (!(Number.isFinite(nodeLoadMs) && nodeLoadMs > 0)) nodeLoadMs = Number(envIntervals()?.nodeLoadMs) || 300_000;
  const sampleEnabled = !!dev && dev.type === 'isilon' && dev.nodeLoadEnabled !== false;
  return { pollMs, nodeLoadMs, sampleEnabled, sampleMs: sampleEnabled ? Math.min(pollMs, nodeLoadMs) : pollMs };
}
/** 원시 보존 밖의 '원시' 창은 시간 요약 1시간 칸으로(원시 폴백이 아니라 요약으로 내려간다 — historyRollup 규약). */
const kindOutsideRaw = (start, kind, bucketMs, rawCut) => (kind === 'raw' && start < rawCut ? { kind: 'bucket', bucketMs: NL_HOUR_MS } : { kind, bucketMs });

api.get('/tools/storage/devices/:id/node-load', toolsPerm, fullScopeOnly, async (req, res) => {
  const id = String(req.params.id || '');
  if (demoGuard(req, res, id)) return;
  const group = Object.hasOwn(NODE_LOAD_GROUPS, String(req.query.group)) ? String(req.query.group) : 'net';
  const metrics = NODE_LOAD_GROUPS[group];
  const devs = listDevices();
  const dev = devs.find((d) => d.id === id) || null;
  const si = sampleIntervalOf(dev, devs);
  const now = Date.now();
  const keep = effectiveKeepDays();
  const rawCut = now - keep.nodeRaw * NL_DAY_MS;
  const w = nodeLoadWindow({ range: req.query.range, end: req.query.end, now, sampleMs: si.sampleMs });
  // v2.932: 원시 보존(기본 7일) 밖의 24시간 창과 비교 구간(지난주 = 보존 경계)은 시간 요약으로 — 예전엔 비교 선이 보존에 잘려 비었다.
  const mk = kindOutsideRaw(w.start, w.kind, w.bucketMs, rawCut);
  const q = await nodeLoadQuery(id, { group, kind: mk.kind, from: w.start, to: w.end, bucketMs: mk.bucketMs });
  const series = buildNodeLoadSeries(q.rows, metrics, { kind: mk.kind });
  const B = BASELINE[w.range];
  const bk = kindOutsideRaw(w.start - B.shiftMs, w.kind, w.bucketMs, rawCut);
  const bq = await nodeLoadQuery(id, { group, kind: bk.kind, from: w.start - B.shiftMs, to: w.end - B.shiftMs, bucketMs: bk.bucketMs });
  const bs = buildNodeLoadSeries(bq.rows, metrics, { kind: bk.kind });
  const jobs = jobsSeriesOf(await nodeLoadJobs(id, w.start, w.end));
  // v2.932(2차 ③): 프로토콜 묶음은 노드 × 프로토콜 표(창 평균·최대)를 함께 준다 — 화면 '프로토콜 표'.
  const protoTable = group === 'proto' ? (await nodeProtoQuery(id, { from: w.start, to: w.end })).rows : undefined;
  res.json({
    ok: true, db: q.db, deviceId: id, group, metrics,
    units: Object.fromEntries(metrics.map((k) => [k, METRIC_BY_KEY.get(k).unit])),
    clusterAgg: Object.fromEntries(metrics.map((k) => [k, CLUSTER_AGG[k]])),
    range: w.range, days: w.days, spanMs: w.spanMs, start: w.start, end: w.end, past: w.past, clamped: w.clamped,
    kind: mk.kind, bucketMs: mk.bucketMs, source: q.source || (mk.kind === 'daily' ? 'daily' : 'raw'), sampleMs: si.sampleMs, sample: si, offsetMin: DAY_OFFSET_MIN, now,
    // 화면이 '몇 칸까지 과거로 갈 수 있나' 를 계산한다 — 7일 이하는 원시(그 뒤 시간 요약), 그 위는 일 롤업.
    oldest: await nodeLoadOldest(id), rawMaxDays: 7, retention: { rawDays: keep.nodeRaw, hourlyDays: keep.nodeHourly, dailyDays: keep.daily },
    nodeLimit: NODE_LOAD_LIMIT, truncated: q.truncated,
    ...series,
    baseline: { label: B.label, shiftMs: B.shiftMs, cols: bs.cols.map((t) => t + B.shiftMs), cluster: bs.cluster, clusterNodes: bs.clusterNodes, kind: bk.kind },
    jobs: jobs.list, jobsKnown: jobs.known,
    ...(protoTable ? { protoTable } : {}),
  });
});

/**
 * 노드 드로어(v2.932 2차 ③ — 사용자 요청 "특정 노드를 클릭하면 그 노드에서 연결된 클라이언트가 어떤 프로토콜을 사용해서 노드를 사용하고 있는지").
 *  · ?node=<lnn> 필수 · ?range=24h|7d(기본 24h) · ?end=<ms>(이전 구간).
 *  · `latest` = 창 안 가장 최근 표본(원시)의 클라이언트 — '지금' 열. 과거 창(past)에서는 비운다(그 창의 '지금' 은 없다).
 *  · `clients` = 창의 시간 요약 평균(2시간 미만 창은 원시) + 노드 비중(share %)·고정(fixed — 창 ops 의 fixedShare 이상이 이 노드) · 다른 노드도 쓰는가(otherNodes).
 *    비중은 **전 노드**의 클라이언트 × 노드 행렬로 계산한다 — 이 노드만 보면 '고정' 을 판정할 수 없다.
 *  · 이름은 포탈 인벤토리(VM IP · 호스트 이름/관리 IP)에서만(역방향 DNS 없음 — clientNames.js). 장비 호출 0 · 폴링 없음.
 *  · '클라이언트 없음' 은 '연결 없음' 이 아니다 — 쉬는 마운트는 통계에 없다(화면 문구). 게이트는 node-load 와 같다(toolsPerm + fullScopeOnly · 데모 404).
 */
/**
 * v3.35.0 — Unity SAN · NAS 인터페이스(사용자 요청 '속도 사용량 모니터링/트래킹' · 설계 docs/design/unity-iface · 컨펌 2026-11-23).
 *  · 전 장비 `/tools/storage/ifaces?range=24h|7d|30d` — 포트 구성(속도 · 링크) + 기간 피크 · 평균 · 24칸 + 최근 5분 + 판정 + 변화 이력(30일).
 *  · 장비 한 대 `/tools/storage/devices/:id/ifaces?range&port&end` — 위 + 고른 포트의 읽기 · 쓰기 추이(노드 부하 창 규약) + 그 장비의 변화 이력.
 *  · 장비 호출 0(스냅샷 · DB 만). 무거운 조회라 화면은 폴링하지 않는다(탭 열 때 1회 + 새로 고침). 게이트는 노드 부하와 같다(toolsPerm + fullScopeOnly).
 *  · 비-admin: 장비 관리 주소 · iSCSI/NAS 데이터 IP 를 가린다(addressHidden — maskDeviceAddress 와 같은 판본).
 *  · 기준(포화 근접 % · 유휴 %)은 알림 규칙 임계를 따른다 — 화면은 이 응답의 값을 쓴다(숫자를 박지 않는다).
 */
function ifaceThresholds() {
  let busyPct = IFACE_DEFAULTS.busyPct; let rules = {};
  try { rules = loadAlertConfig()?.rules || {}; const t = numOrNull(rules.unityIfaceBusy?.threshold); if (t != null && t > 0) busyPct = t; } catch { /* 기본값 */ }
  return { busyPct, idlePct: IFACE_DEFAULTS.idlePct,
    alertRules: { down: !!rules.unityIfaceDown?.enabled, slow: !!rules.unityIfaceSlow?.enabled, busy: !!rules.unityIfaceBusy?.enabled } };
}
function ifaceSampleMs(dev, devs) {
  const si = sampleIntervalOf(dev, devs);
  return dev && dev.nodeLoadEnabled !== false ? si.nodeLoadMs : si.pollMs;   // v3.46.0 SSH Unity 도 5분 표본
}
function ifaceDeviceOut(d, snap, view, admin) {
  const m = admin ? d : maskDeviceAddress(d);
  const v = view ? { ...view, interfaces: admin ? view.interfaces : view.interfaces.map((x) => ({ ...x, ip: x.ip ? '' : x.ip })) } : null;
  // v3.36.1: 표본 진단의 오류 원문(장비 주소가 들 수 있다 — 'connect ETIMEDOUT 10.x:443')은 관리자 판본만. 경로별 항목 수 · 단위 이름은 그대로.
  if (v && !admin && v.throughputDetail?.diag) {
    const dg = v.throughputDetail.diag;
    v.throughputDetail = { ...v.throughputDetail, diag: { ...dg, error: dg.error ? '(관리자만 볼 수 있습니다)' : '', errors: (dg.errors || []).map(() => '(관리자만 볼 수 있습니다)'),
      restError: dg.restError ? '(관리자만 볼 수 있습니다)' : '' } };   // v3.46.0 REST 실패 원문도
  }
  return { id: m.id, name: m.name, type: m.type, agent: m.agent || '', datacenterId: m.datacenterId || '', collectMethod: m.collectMethod || 'api',
    enabled: m.enabled !== false, nodeLoadEnabled: m.nodeLoadEnabled !== false,
    snapOk: !!snap?.ok, collectedAt: numOrNull(snap?.collectedAt), snapError: snap && !snap.ok ? (admin ? snap.error : maskSnapAddress(snap, d.host).error) || '' : '', view: v };
}
api.get('/tools/storage/ifaces', toolsPerm, fullScopeOnly, async (req, res) => {
  const range = ifaceRangeKey(req.query.range);
  const devs = listDevices();
  const unity = devs.filter((d) => isIfaceType(d.type) && !(isDemoGuest(req.user) && !isDemoId(d.id)));
  const byId = latestMapByDevice([localSnapshots(), edgeStorageSnapshots()]);
  const th = ifaceThresholds();
  const now = Date.now();
  const out = [];
  for (const d of unity) {
    let view = null;
    try { view = await deviceIfaces(d, byId.get(d.id) || null, { range, now, sampleMs: ifaceSampleMs(d, devs), busyPct: th.busyPct, idlePct: th.idlePct }); } catch { view = null; }
    out.push(ifaceDeviceOut(d, byId.get(d.id) || null, view, isAdminReq(req)));
  }
  const ch = await ifaceChanges({ sinceTs: now - 30 * 86_400_000, limit: 200 });
  const ids = new Set(unity.map((d) => d.id));
  res.json({ ok: true, db: await dbAvailable(), range, cells: IFACE_CELLS, now, ...th, registryError: !!registryLoadError(),
    devices: out, changes: ch.rows.filter((r) => ids.has(r.deviceId)), changesTruncated: !!ch.truncated,
    ...(isAdminReq(req) ? {} : { addressHidden: true }) });
});
api.get('/tools/storage/devices/:id/ifaces', toolsPerm, fullScopeOnly, async (req, res) => {
  const id = String(req.params.id || '');
  if (demoGuard(req, res, id)) return;
  const devs = listDevices();
  const dev = devs.find((d) => d.id === id) || null;
  if (!dev || !isIfaceType(dev.type)) return res.status(404).json({ ok: false, error: 'not-found' });
  const range = ifaceRangeKey(req.query.range);
  const snap = latestMapByDevice([localSnapshots(), edgeStorageSnapshots()]).get(id) || null;
  const th = ifaceThresholds();
  const now = Date.now();
  const sampleMs = ifaceSampleMs(dev, devs);
  const view = await deviceIfaces(dev, snap, { range, now, sampleMs, busyPct: th.busyPct, idlePct: th.idlePct });
  // 고른 포트 — 요청 값이 그 장비 포트일 때만, 아니면 기간 피크가 가장 높은 링크 업 포트(없으면 첫 포트).
  const ports = view?.ports || [];
  const want = String(req.query.port || '');
  const pick = ports.find((p) => p.id === want)
    || [...ports].filter((p) => p.linkUp === true && p.peakPct != null).sort((a, b) => b.peakPct - a.peakPct)[0] || ports[0] || null;
  let series = null;
  if (pick && dev.nodeLoadEnabled !== false) {   // v3.46.0: SSH Unity 도 표본이 있다(REST 먼저 · 안 되면 uemcli) — 예전엔 SSH 를 빼 추이가 비었다
    const units = unitIdByPort(await nodeUnitsOf(id));
    const uid = units.get(portMatchKey(pick.id)) ?? units.get(portMatchKey(pick.name));
    if (uid != null) {
      const keep = effectiveKeepDays();
      const w = nodeLoadWindow({ range, end: req.query.end, now, sampleMs });
      const mk = kindOutsideRaw(w.start, w.kind, w.bucketMs, now - keep.nodeRaw * NL_DAY_MS);
      const q = await nodeLoadQuery(id, { group: 'net', kind: mk.kind, from: w.start, to: w.end, bucketMs: mk.bucketMs });
      const s = buildNodeLoadSeries(q.rows, ['in', 'out'], { kind: mk.kind });
      const node = s.nodes.find((n) => n.id === uid) || null;
      series = { port: pick.id, kind: mk.kind, bucketMs: mk.bucketMs, start: w.start, end: w.end, past: w.past, clamped: w.clamped, range: w.range,
        cols: s.cols, in: node?.v.in || s.cols.map(() => null), out: node?.v.out || s.cols.map(() => null),
        inMax: node?.mx?.in || null, outMax: node?.mx?.out || null, truncated: q.truncated, oldest: await nodeLoadOldest(id) };
    }
  }
  const ch = await ifaceChanges({ deviceId: id, sinceTs: now - 30 * 86_400_000, limit: 100 });
  res.json({ ok: true, now, range, cells: IFACE_CELLS, sampleMs, ...th, device: ifaceDeviceOut(dev, snap, view, isAdminReq(req)),
    selected: pick?.id || null, series, changes: ch.rows, ...(isAdminReq(req) ? {} : { addressHidden: true }) });
});

api.get('/tools/storage/devices/:id/node-clients', toolsPerm, fullScopeOnly, async (req, res) => {
  const id = String(req.params.id || '');
  if (demoGuard(req, res, id)) return;
  const node = numOrNull(req.query.node);
  if (node == null || !Number.isSafeInteger(node) || node < 0) return res.status(400).json({ ok: false, reason: 'node(노드 번호)가 필요합니다.' });
  const devs = listDevices(); const dev = devs.find((d) => d.id === id) || null;
  const si = sampleIntervalOf(dev, devs);
  const now = Date.now();
  const range = String(req.query.range) === '7d' ? '7d' : '24h';
  const w = nodeLoadWindow({ range, end: req.query.end, now, sampleMs: si.sampleMs });
  const all = await nodeClientsQuery(id, { from: w.start, to: w.end });
  const matrix = clientNodeMatrix(all.rows.map((r) => ({ client: r.client, name: r.name, proto: r.proto, node: r.node, ops: r.opsSum })), { fixedShare: FIXED_SHARE_DEF, limit: 2000 });
  const shareOf = new Map(matrix.clients.map((c) => [c.client, c]));
  const idx = buildClientNameIndex(store.get());
  const clients = nameClientRows(all.rows.filter((r) => r.node === node).map((r) => {
    const m = shareOf.get(r.client);
    return { ...r, share: m?.share?.[node] ?? null, fixed: !!m?.fixed && m?.top === node,
      otherNodes: Object.keys(m?.nodes || {}).map(Number).filter((n) => n !== node).sort((a, b) => a - b) };
  }), idx).sort((a, b) => (b.opsSum ?? 0) - (a.opsSum ?? 0));
  const latest = w.past ? { ts: null, rows: [] } : await nodeClientsLatest(id, node, w.start);
  const protos = (await nodeProtoQuery(id, { from: w.start, to: w.end })).rows.filter((r) => r.node === node);
  const keep = effectiveKeepDays();
  res.json({
    ok: true, db: all.db, deviceId: id, node, range, days: w.days, start: w.start, end: w.end, past: w.past, clamped: w.clamped, now, offsetMin: DAY_OFFSET_MIN,
    sample: si, source: all.source || null, lateMs: si.sampleMs * 3,
    latest: { ts: latest.ts, rows: nameClientRows(latest.rows, idx), staleMs: latest.ts ? now - latest.ts : null },
    clients, protos, names: nameStats(clients), thresholds: { fixedShare: FIXED_SHARE_DEF },
    oldest: await nodeClientOldest(id), retention: { clientRawDays: keep.clientRaw, clientHourlyDays: keep.clientHourly, clientDailyDays: keep.clientDaily },
  });
});

/**
 * 클라이언트 분포 · 재배치 보드(v2.932 2차 ③ — 사용자 요청 "노드가 많은데 특정 노드에 치우치는 이슈 … 노드에 연결된 서버를 확인해서 재배치").
 *  · ?range=24h|7d|30d(기본 7d) · ?proto=<nfs|smb|…|all> · ?end · ?fixed=0.5~1(고정 비중 — 기본 FIXED_SHARE_DEF) · ?skew=1.1~5(쏠림 배수 — 기본 SKEW_FACTOR_DEF).
 *  · 행렬: 클라이언트(상위 50 — ops 합) × 노드 비중. 쏠림: 노드 ops 합 ≥ 노드 평균 × skew(노드 집합은 창 안 노드 부하 기록의 노드 — ops 0 인 노드도 분모).
 *  · 재배치 후보: 쏠린 노드의 고정 클라이언트를 가장 한가한 노드로(탐욕 — nodeLoad.rebalanceCandidates). **계산일 뿐이다 — 포탈은 아무것도 바꾸지 않는다**(응답 note).
 */
api.get('/tools/storage/devices/:id/client-dist', toolsPerm, fullScopeOnly, async (req, res) => {
  const id = String(req.params.id || '');
  if (demoGuard(req, res, id)) return;
  const devs = listDevices(); const dev = devs.find((d) => d.id === id) || null;
  const si = sampleIntervalOf(dev, devs);
  const now = Date.now();
  const range = ['24h', '7d', '30d'].includes(String(req.query.range)) ? String(req.query.range) : '7d';
  const w = nodeLoadWindow({ range, end: req.query.end, now, sampleMs: si.sampleMs });
  const proto = req.query.proto && String(req.query.proto) !== 'all' ? protoKeyOf(req.query.proto) : '';
  const clamp = (v, lo, hi, def) => { const n = numOrNull(v); return n == null ? def : Math.max(lo, Math.min(hi, n)); };
  const fixedShare = clamp(req.query.fixed, 0.5, 1, FIXED_SHARE_DEF);
  const factor = clamp(req.query.skew, 1.1, 5, SKEW_FACTOR_DEF);
  const q = await nodeClientsQuery(id, { from: w.start, to: w.end });
  // 창 합(ops_sum — 표본마다의 ops/s 를 더한 값)을 표본 수로 나눠 **창 평균 ops/s** 로(Chromium 판독: 합을 ops/s 로 적으면 '1,345,191 ops/s' 같은 거짓 단위가 된다).
  //   비율·고정·쏠림·후보 순서는 나누기 전과 같다(상수 배). 표본에 없던 순간은 0 으로 센 평균이다.
  const samples = await nodeLoadSampleCount(id, { from: w.start, to: w.end });
  const perS = (v) => (numOrNull(v) == null ? null : (samples > 0 ? v / samples : v));
  const rows = q.rows.filter((r) => !proto || r.proto === proto).map((r) => ({ client: r.client, name: r.name, proto: r.proto, node: r.node, ops: perS(r.opsSum) }));
  const nodeIds = await nodeLoadNodeIds(id, { from: w.start, to: w.end });
  const matrix = clientNodeMatrix(rows, { fixedShare, limit: 50 });
  const skew = nodeSkew(matrix.nodeTotals, nodeIds, { factor });
  const idx = buildClientNameIndex(store.get());
  const clients = nameClientRows(matrix.clients, idx);
  const nameOf = new Map(clients.map((c) => [c.client, c]));
  const candidates = rebalanceCandidates(matrix, skew, { max: 10 }).map((c) => ({ ...c, name: nameOf.get(c.client)?.name || c.name || '', nameSource: nameOf.get(c.client)?.nameSource || null }));
  const keep = effectiveKeepDays();
  res.json({
    ok: true, db: q.db, deviceId: id, range, days: w.days, start: w.start, end: w.end, past: w.past, clamped: w.clamped, now, offsetMin: DAY_OFFSET_MIN,
    sample: si, source: q.source || null, proto: proto || 'all', protos: [...new Set(q.rows.map((r) => r.proto).filter(Boolean))].sort(),
    nodes: skew.nodes, mean: skew.mean, thresholds: { fixedShare, skewFactor: factor },
    samples, basis: samples > 0 ? '창 평균 ops/s — 창의 표본 수로 나눈 값(표본에 없던 순간은 0 · 1시간 수집 스냅샷도 표본으로 세어 약간 낮을 수 있습니다)' : '창 합(표본 수를 세지 못해 나누지 않았습니다)',
    clients, clientsTotal: new Set(rows.map((r) => r.client)).size, candidates, names: nameStats(clients),
    note: '재배치 후보는 계산일 뿐입니다 — 포탈은 장비·클라이언트 설정을 바꾸지 않습니다. 고정 클라이언트를 다른 노드(SmartConnect 풀·마운트 대상)로 옮기는 작업은 운영자가 합니다.',
    oldest: await nodeClientOldest(id), retention: { clientRawDays: keep.clientRaw, clientHourlyDays: keep.clientHourly, clientDailyDays: keep.clientDaily },
  });
});

/**
 * 전체 장비 합산 용량 추이(v2.380) — 목록 화면의 통합 추이 탭.
 * 장비별 수집 시각이 달라 항상 버킷 평균 후 장비 합산으로 계산한다(db.capacityHistoryAll).
 * 각 점의 devices(그 버킷에 데이터가 있던 장비 수)를 함께 반환해, 일부 장비만 수집된 구간을
 * '전체 용량 급감' 으로 오독하지 않게 화면이 표시한다.
 */
/**
 * 스토리지 증가량(v2.531) — 특수기능 '스토리지 증가량' 화면(임원 보고 형태).
 *
 * 사용자 요청: "전체 스토리지를 보여주고 기간별로 용량이 얼마나 증가하고 있는지 매트릭스 형태로" ·
 * "장비별로 1일/1주/1달/3개월 등 지정한 기간으로 증가량".
 *
 * ⚠ **폴링 금지 대상은 아니지만 자주 부를 이유도 없다** — 일 단위 롤업을 읽을 뿐이라 vCenter/장비
 *   왕복은 0 이지만, 5년 × 장비수 행을 매번 읽는다. 화면은 마운트 시 1회 + 수동 새로고침만 한다
 *   (`v4Portal2508.test.js` 규약과 같은 판단).
 * ⚠ 판정·계산은 전부 `storage/growth.js`(순수)가 한다 — 라우트는 조회와 메타 결합만 한다.
 */
api.get('/tools/storage-growth', toolsPerm, fullScopeOnly, async (req, res) => {
  const { periods, dropped } = normalizePeriods(req.query.periods);
  const asOfDay = dayIndex(Date.now());
  // 필요한 만큼만 읽는다 — 가장 긴 기간 + 여유 1일(기준선이 그 날 없을 수 있다).
  const sinceDay = asOfDay - (Math.max(...periods.map((p) => p.days)) + 1);

  // v2.600 AUTHZ-2600-02: 형제 목록(/tools/storage)과 같은 기준으로 비-admin 에게 관리 주소를 가린다
  // (이름이 주소와 같으면 이름도 — 목록이 쓰는 maskDeviceAddress 하나로). 가린 사실은 addressHidden.
  const admin = isAdminReq(req);
  const rawDevices = listDevices();
  const hostById = new Map(rawDevices.map((d) => [d.id, d.host || '']));
  const regDevices = admin ? rawDevices : rawDevices.map(maskDeviceAddress);
  const meta = new Map();
  for (const d of regDevices) meta.set(d.id, { name: d.name, type: d.type, host: d.host, datacenterId: d.datacenterId });
  // 장비가 보고한 이름이 있으면 그것을 쓴다(v2.530 '장비' 열 규약과 같은 순서).
  for (const snap of [...localSnapshots(), ...edgeStorageSnapshots()]) {
    const id = snap.deviceId || snap.id;
    if (!id || !meta.has(id)) continue;
    // 장비 보고 이름도 주소와 같으면 가린다(스냅샷 host 가 없는 수집기라 등록부 주소를 넘긴다).
    const nm = admin ? snap.name : maskSnapAddress({ deviceId: id, type: snap.type, name: snap.name }, hostById.get(id)).name;
    if (nm) meta.set(id, { ...meta.get(id), name: nm });
    // v2.604(COL-2604-01 후속): 반올림 표기 용량 장비의 해상도 — 이름과 무관하게 싣는다(growth.js 가 증가량에 표지를 단다).
    const approx = snap.extra?.capacityApprox;
    if (approx && typeof approx === 'object') meta.set(id, { ...meta.get(id), capacityApprox: approx });
  }

  const rows = await dailySeries(null, sinceDay);
  // 조회 구간은 '가장 긴 기간 + 1일' 로 좁히지만, 화면의 '관측 N일' 은 **전체 이력**이어야 한다 —
  // 구간으로 대신하면 700일치를 가진 장비가 '92일' 로 보인다(v2.531 스크린샷 판독에서 발견).
  const spans = await dailySpans();
  // 측정 기준이 바뀌어 이력을 재시작한 장비(v2.534) — '관측 N일' 이 왜 짧은지 화면이 말해야 한다.
  // 이것이 없으면 사용자는 수집 장애로 오해한다(조용한 삭제 금지).
  const resets = await capacityResets();
  // v2.681(R2D-03): 지금 등록부에 있는 장비만 함대 합계에 든다 — 등록 해제된 장비의 옛 값이 '지금' 합계에 섞이지 않게
  //   (그 장비 행은 retired:true 로 남고 totals.retiredDevices 가 센다). 장기 미관측 장비도 같은 방식(stale).
  const m = growthMatrix(rows, { periods, asOfDay, meta, knownIds: registryLoadError() ? null : rawDevices.map((d) => d.id) });
  const keep = effectiveKeepDays();
  res.json({
    db: await dbAvailable(),
    // 화면은 여기 숫자만 쓴다 — 주기·보존을 문구에 박지 않는다(CLAUDE.md 규약).
    asOfDay, asOfLabel: dayLabel(asOfDay), dayOffsetMin: DAY_OFFSET_MIN,
    periods: m.periods, periodsDropped: dropped,
    // 기준선은 **날짜로** 내려준다 — 화면이 일 인덱스(숫자)를 사람에게 보여주면 안 된다.
    devices: m.devices.map((d) => {
      const sp = spans[d.deviceId] || {};
      const firstDay = sp.firstDay ?? d.firstDay;
      const observedDays = sp.observed ?? d.observedDays;
      const totalSpan = firstDay == null ? 0 : d.latestDay - firstDay + 1;
      return {
      ...d,
      firstDay,
      observedDays,
      // 첫 관측부터 지금까지 중 **수집 기록이 없는 날 수**. 0 이 아니면 화면이 밝힌다
      // ('매일 관측이 있었다' 고 가정하지 않는다).
      gapDays: Math.max(0, totalSpan - observedDays),
      latestLabel: dayLabel(d.latestDay),
      firstLabel: firstDay == null ? null : dayLabel(firstDay),
      // {at, reason, rows} — 있으면 화면이 '그 날 기준이 바뀌어 다시 쌓기 시작했다' 고 밝힌다.
      historyReset: resets[d.deviceId] || null,
      growth: Object.fromEntries(Object.entries(d.growth).map(([k, g]) => [k,
        { ...g, baselineLabel: g.baselineDay == null ? null : dayLabel(g.baselineDay) }])),
      }; }),
    totals: m.totals,
    retention: { ...loadGrowthSettings(), effective: keep },
    // 법인·장비 종류 필터용 라벨 원천(v2.532) — 스토리지 모니터링 화면과 **같은 출처**를 쓴다.
    // 화면이 id 를 그대로 보여주면 'dc-wa' 같은 원시 값이 칩에 뜬다.
    types: STORAGE_TYPES.map((t) => ({ type: t.type, label: t.label })),
    datacenters: datacenterChoices(),   // G7 반증 6회차 정정: id · 이름만(메모 없음 — datacenter/store.js)
    // 등록돼 있는데 이력이 한 줄도 없는 장비 — 화면이 '빠진 장비' 로 밝힌다(조용히 빼지 않는다).
    noHistory: regDevices.filter((d) => !m.devices.some((x) => x.deviceId === d.id)).map((d) => ({ id: d.id, name: d.name, host: d.host, type: d.type, enabled: d.enabled !== false })),
    ...(admin ? {} : { addressHidden: true }),
  });
});

/** 한 장비의 일 단위 추이(증가량 화면의 상세 차트용). */
api.get('/tools/storage-growth/:id/daily', toolsPerm, fullScopeOnly, async (req, res) => {
  const days = Math.max(2, Math.min(3650, Number(req.query.days) || 365));
  const asOfDay = dayIndex(Date.now());
  const rows = await dailySeries(req.params.id, asOfDay - days);
  res.json({
    db: await dbAvailable(), days, asOfDay,
    points: rows.map((r) => ({ day: r.day, label: dayLabel(r.day), ts: dayStartMs(r.day),
      totalBytes: r.total_bytes, usedBytes: r.used_bytes, maxUsed: r.max_used, samples: r.samples })),
  });
});

/** 보존 설정 조회 — 폼은 이 SPEC 으로 그린다(숫자 하드코딩 금지). */
api.get('/tools/storage-growth/settings', toolsPerm, fullScopeOnly, (req, res) => {
  res.json({ spec: GROWTH_SPEC, values: loadGrowthSettings(), defaultPeriods: DEFAULT_PERIODS });
});

/**
 * 보존 설정 저장(관리자) — **되돌릴 수 없는 삭제**가 따라올 수 있으므로 감사로그를 남긴다.
 * `prune:true` 일 때만 즉시 정리한다(화면이 '지금 정리' 를 눌렀을 때).
 */
api.post('/tools/storage-growth/settings', adminOnly, fullScopeOnly, requireSettingsOwner, async (req, res) => {
  let saved;
  try { saved = saveGrowthSettings(req.body || {}); }
  catch (e) { if (e?.code === 'settings-unreadable') return res.status(409).json({ ok: false, code: e.code, reason: e.message }); throw e; }   // 23회차 S-3
  const { values, issues } = saved;
  let pruned = false;
  if (req.body?.prune === true) pruned = await pruneNow();
  logAudit({
    user: req.user?.username, action: 'storage.growth.settings', ip: req.ip || '',
    detail: JSON.stringify({ values, pruned }).slice(0, 300),
  });
  res.json({ ok: true, values, issues, pruned });
});

api.get('/tools/storage/history', toolsPerm, fullScopeOnly, async (req, res) => {
  const { spanMs, bucketMs, range } = usageRange(req.query);
  // 전체 합산은 버킷이 필수 — 12시간 구간이라도 10분 버킷으로 시각을 정렬한다.
  const b = bucketMs || 600_000;
  // v2.600 DB2600-01: 수집 주기(기본 1시간)가 버킷(10분)보다 길어, 버킷마다 관측된 장비만 더하면
  // 점마다 일부 엣지만 합산된다. 장비마다 **담당 노드의 수집 주기 × 2** 까지 마지막 값을 이어 쓴다
  // (주기는 중앙 배포값 — 숫자를 박지 않는다). 그보다 오래된 장비는 빠지고 점의 missing 이 밝힌다.
  const devs = listDevices();
  const { envPoll, pollOf } = devicePollMsByAgent(devs);
  const staleByDevice = new Map();
  for (const d of devs) staleByDevice.set(d.id, 2 * pollOf.get(d.agent || ''));
  const now = Date.now();
  // v2.681(R2D-01): 지금 등록돼 있고 켜진 장비만 '계속 기대' 한다 — 등록 해제·교체된 장비의 옛 행이 그 뒤 모든 점을
  // 부분 합으로 만들지 않게. 꺼진(enabled:false) 장비는 수집하지 않으므로 기대 대상이 아니다.
  // 등록부를 못 읽었으면(빈 목록) 시간 기준 판정으로 떨어진다 — 빈 목록을 '전부 퇴역' 으로 읽지 않는다.
  const knownIds = registryLoadError() ? null : devs.filter((d) => d.enabled !== false).map((d) => d.id);
  const points = await capacityHistoryAll(now - spanMs, b, { nowMs: now, staleMs: 2 * envPoll, staleByDevice, knownIds });
  res.json({
    db: await dbAvailable(), range, spanMs, bucketMs: b, points,
    // 이 조회 구간에서 한 번이라도 관측된 장비 수. 점마다 기대 장비는 다르다 — 부분 합 판정은 점의 missing 을 볼 것.
    expectedDevices: points.expectedDevices ?? null,
    // 조회 구간 끝에서 더는 기대하지 않는 장비 수(등록 해제·꺼짐 — 옛 이력만 남은 장비). 조용히 빼지 않고 밝힌다.
    retiredDevices: points.retiredDevices ?? null,
    carryMaxMs: Math.max(2 * envPoll, ...staleByDevice.values()),
    truncated: points.truncated === true,
  });
});
}

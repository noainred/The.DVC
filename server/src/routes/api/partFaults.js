/**
 * 파트 장애(물리 부품 장애) 라우트 — 특수기능 '파트 장애' 화면용(v2.548).
 *
 * 사용자 요청(2026-09-17): "서버 스토리지 등의 모든 장비에 있는 물리 파트 장애가 발생하면
 * 노티를 발생하고 체계적으로 파트 장애를 기록하는 DB 와 화면을 만들고 싶어" +
 * "엣지에서 수집해서 로컬에서 처리하고 장애만 중앙으로 보내게 해줘" → v2.548 재설계
 * ("전체 재설계 · 전부 엣지 판정 · 장애 + 전체 요약").
 *
 * 조회 권한: 스토리지 모니터링과 **같은 기준**이다 — 파트 장애는 vCenter 귀속이 없는 인프라
 * 장비의 상태라 범위 제한 계정에 부분집합을 줄 축이 없다. 빈 값을 주면 '장애 없음' 이라는 거짓이
 * 되므로 **403 으로 거절**한다(`fullScopeOnly` — v2.525 Horizon 규약).
 *
 * ── 화면이 '왜 비었는지' 를 판정할 재료를 응답이 싣는다 ─────────────────────────────
 * 열린 장애 0건은 '정상' 일 수도, '점검이 안 돌았다' 일 수도, '엣지가 구버전이라 보고를 못 한다'
 * 일 수도 있다 — 조치가 정반대다. 그래서 `edges` 는 엣지를 **버전 단위로** 분류한다(v2.548):
 *   fresh(보고 정상) / stale(보고 오래됨) / legacy(v2.547 프로토콜 1 — 닫지 못한다) /
 *   old-version(v2.548 미만 — 보고 자체를 못 한다) / silent(버전은 되는데 보고 없음 — 꺼져 있거나
 *   첫 push 대기) / unknown-version(수집 서버 상태를 모른다).
 *   판정은 `classifyEdges()`(순수)가 하고 테스트가 고정한다.
 *
 * ⚠ 이 라우트는 **장비에 접속하지 않는다**. '지금 점검' 도 스냅샷만 읽는다(재진입 가드는 폴러와 공유).
 */
import { fullScopeOnlyWith } from '../admin/shared.js';
import { requireRole, requirePerm } from '../../auth/auth.js';
import { store } from '../../store.js';
import { isFullReadWriteScope } from '../../auth/scope.js';
import { logAudit } from '../../audit.js';
import { PART_STATE_LABEL, PART_STATE_TONE, PART_KIND_LABEL, SCOPE_LABEL, SCOPES_OUT_OF_RANGE,
  KEY_KIND_LABEL, KEY_KIND_NOTE, DEVICE_KEY_KIND_LABEL, DEVICE_KEY_KIND_NOTE, HOLD_REASON, PUSH_PROTOCOL } from '../../partfault/types.js';
import { openFaults, recentEvents, partFaultDbStatus, resetInfo, incidentInputs, incidentMarks } from '../../partfault/db.js';
import { buildIncidentsAsync, summarizeKindsAsync } from '../../partfault/incidents.js';   // v2.734 장애별·종류별(v2.740 E-06: 양보판)
import { createYielder } from '../../util/timeSlice.js';
import { runPartFaultsNow, partFaultStatus } from '../../partfault/poller.js';
import { partFaultPushStatus, pushPartFaultsNow } from '../../partfault/push.js';
import { loadPartFaultSettings, savePartFaultSettings, partFaultEnabled, settingsForAgent, partFaultSettingsWriteRefusal } from '../../partfault/settings.js';
import { hookStatus } from '../../partfault/hooks.js';
import { escalationStore, loadEscalationState, escalationStateError, escalationMarkOf, partOfAckId, ackEscalation, agentKeyOf, ESC_POLICIES_MAX, ESC_STEPS_MAX, ESC_EMAILS_MAX, ESC_AFTER_MIN, ESC_AFTER_MAX, ESC_DAYS, ESC_RETRY_MAX } from '../../partfault/escalation.js';   // v3.51 알림 단계 · 당직(⑪)
import { escalationRunStatus, escalationMarksNow, ESC_TICK_MS, forgetEscalationOrphans } from '../../partfault/escalationRun.js';
import { isDemoGuest } from '../../auth/demoGuest.js';
import { mergeEdgeReports } from '../../central/partFaultEdge.js';
import { listCollectors } from '../../collector/registry.js';
import { allCollectorStatus } from '../../collector/state.js';
import { config, currentVersion } from '../../config.js';
import { envPositive } from '../../util/envNumber.js';
import { isAdminReq, addressMatcher, maskedIdToken, maskedAddressName, scrubberFor } from '../../auth/addressMask.js';
import { summarizeRegistryError, REGISTRY_ERROR_LABEL } from '../../util/registryCore.js';
import { codeOf503 } from '../../util/persistent503.js';

const toolsPerm = requirePerm('tools');
const writeRole = requireRole('admin', 'operator');
const adminOnly = requireRole('admin');
// v2.583: 같은 6줄이 라우트 파일 8곳에 복사돼 있었다 — 공용 팩토리 하나로(사유 문구는 그대로).
const fullScopeOnly = fullScopeOnlyWith('파트 장애 화면은 전체 범위(vCenter 제한 없는) 계정만 조회할 수 있습니다.');

/** 화면이 문구를 복사하지 않도록 라벨은 서버가 단일 소스로 내려준다(CLAUDE.md '코어는 하나다'). */
const LABELS = {
  state: PART_STATE_LABEL, tone: PART_STATE_TONE, kind: PART_KIND_LABEL,
  scope: SCOPE_LABEL, scopeOutOfRange: SCOPES_OUT_OF_RANGE,
  keyKind: KEY_KIND_LABEL, keyKindNote: KEY_KIND_NOTE,
  deviceKeyKind: DEVICE_KEY_KIND_LABEL, deviceKeyKindNote: DEVICE_KEY_KIND_NOTE,
  holdReason: HOLD_REASON, protocol: PUSH_PROTOCOL,
};

/** 프로토콜 2 를 처음 보내는 엣지 버전 — 이 아래는 보고 자체를 못 한다('구버전'). */
export const MIN_EDGE_VERSION = '2.548.0';
const STATE_RANK = { fault: 0, warn: 1 };
const t = (v) => String(v ?? '').trim();

// v2.575 IMP-04: 구현은 `util/cmpVersion.js` 하나다. 예전 이 사본은 **3세그먼트를 강제**해
// `2.5` 를 '버전 미상' 으로 만들었다(tokenScan 사본은 숫자를 돌려줬다 — 같은 입력, 다른 결론).
// ⚠ 재수출(`export … from`)은 이 스코프에 이름을 만들지 않는다 — import 후 export 한다.
import { cmpVersion } from '../../util/cmpVersion.js';
import { pageArgs } from '../../util/pageArgs.js';   // v2.607 DB2607-04
import { textFields } from '../../util/coercionTrap.js';   // 163회차: 본문 값이 객체 · 배열이면 String()/Number()/.trim() 이 던져 500 이었다 — 400
import { numOrNull } from '../../util/numOrNull.js';

export { cmpVersion };

/**
 * 엣지 분류(순수, v2.548). **보고가 없는 것을 '정상' 이라 하지 않는다** — 왜 없는지를 나눈다.
 * @param {object} p
 * @param {Array} p.collectors  중앙 수집 서버 등록부 `[{id,name,enabled}]`
 * @param {Object} p.status     `allCollectorStatus()` — `{[collectorId]: {version,...}}`
 * @param {Array} p.reports     `mergeEdgeReports().agents`
 */
export function classifyEdges({ collectors = [], status = {}, reports = [], minVersion = MIN_EDGE_VERSION, edgeSwitch = null } = {}) {
  const byAgent = new Map(reports.map((r) => [t(r.agent).toLowerCase(), r]));
  const rows = [];
  const seen = new Set();
  for (const c of collectors) {
    const name = t(c.name); if (!name) continue;
    const key = name.toLowerCase(); seen.add(key);
    const st = status[c.id] || null;
    const version = t(st?.version);
    const r = byAgent.get(key) || null;
    let kind;
    /*
     * v2.603(감사 EDGE2603-05): 중앙이 이 엣지에 **꺼짐을 내려보내고 있으면** 보고가 없는(또는 오래된) 것은 원인을 안다 —
     *   'off'. 예전에는 엣지별 off·전역 off 모두 'silent'(주의색, '꺼져 있거나 첫 push 대기')로 분류해, 중앙이 스스로 정한
     *   사실을 추측으로 말했다(v2.554 '근거가 있으면 말해야 한다'). 신선한 보고가 있으면 그대로 fresh 다(엣지 env 강제 켜짐 —
     *   `PARTFAULT_ENABLED=true` 는 중앙 설정을 이긴다). ⚠ 반대 방향(중앙은 켜짐, 엣지 env 가 강제 끔)은 중앙이 알 수 없어 silent 로 남는다.
     */
    const sw = typeof edgeSwitch === 'function' ? edgeSwitch(name) : null;
    const off = sw && sw.enabled === false;
    if (r && !r.legacy && !r.stale) kind = 'fresh';
    else if (off) kind = 'off';
    else if (r) kind = r.legacy ? 'legacy' : 'stale';
    else if (!version) kind = 'unknown-version';
    else if (cmpVersion(version, minVersion) != null && cmpVersion(version, minVersion) < 0) kind = 'old-version';
    else kind = 'silent';
    rows.push({
      agent: name, enabled: c.enabled !== false, version: version || null, kind,
      ...(kind === 'off' ? { offSource: sw.source || null } : {}),
      at: r?.at || null, ageMs: r?.ageMs ?? null, protocol: r?.protocol || null,
      // 96회차 ⓐ(93회차 F5): 이 엣지 보고가 시리얼 키 파트 이름을 싣는가 — 아니면(옛 판) 교체 뒤 옛 장애가 '누락' 보류로 남는다(화면이 밝힌다). 보고 없음은 null.
      replaceRule: r ? r.idents === true : null,
      devices: r?.devices ?? null, devicesFailed: r?.devicesFailed ?? null, open: r?.open ?? null,
      rejected: r?.rejected || 0, omitted: r?.omitted || 0, partsOmitted: r?.partsOmitted || 0, scannedDropped: !!r?.scannedDropped,
    });
  }
  // 등록부에 없는데 보고한 엣지(이름 불일치·삭제된 수집 서버) — 숨기지 않는다.
  for (const r of reports) {
    const key = t(r.agent).toLowerCase();
    if (seen.has(key)) continue;
    rows.push({ agent: r.agent, enabled: null, version: r.version || null, kind: r.legacy ? 'legacy' : (r.stale ? 'stale' : 'fresh'), unregistered: true,
      replaceRule: r.idents === true, at: r.at, ageMs: r.ageMs, protocol: r.protocol, devices: r.devices, devicesFailed: r.devicesFailed, open: r.open, rejected: r.rejected || 0, omitted: r.omitted || 0, partsOmitted: r.partsOmitted || 0, scannedDropped: !!r.scannedDropped });
  }
  const counts = {};
  for (const x of rows) counts[x.kind] = (counts[x.kind] || 0) + 1;
  return { rows, counts, minVersion };
}

export function edgesNow() {
  const collectors = (() => { try { return listCollectors(); } catch { return []; } })();
  const status = (() => { try { return allCollectorStatus(); } catch { return {}; } })();
  const merged = mergeEdgeReports();
  // v2.603 EDGE2603-05: 중앙이 각 엣지에 내려보내는 스위치(엣지별 off > 전역) — 'off' 분류의 근거.
  const edgeSwitch = (name) => {
    try {
      const s = loadPartFaultSettings();
      const k = String(name || '').trim().toLowerCase();
      const own = Object.hasOwn(s.edges || {}, k) && typeof s.edges[k]?.enabled === 'boolean';
      return { enabled: settingsForAgent(name).enabled, source: own ? 'edge' : 'global' };
    } catch { return null; }
  };
  return classifyEdges({ collectors, status, reports: merged.agents, edgeSwitch });
}

/** DB 상태 — **파일 경로는 admin 에게만**(operator 는 tools 기본 보유 — v2.500 D/M1 '거부 기본값'). */
/**
 * v2.620(SEC2620-02): poller 의 마지막 실행 기록은 알림 결과마다 파트 키(원문 — IP 로 등록된 iDRAC 이면 주소)를 싣는다.
 * open[] 은 maskPartRow 로 가리면서 같은 응답의 last.notify.results 로 원문이 나가던 형제 경로다(v2.601 AUTHZ-2601-02).
 * 비-admin 에는 결과 목록 대신 개수만 준다.
 */
// 비관리자 판본은 오류 문구에 든 서버 절대 경로도 가린다(DB 오류 · 저장 사유 — ‘mkdir /…/dbdir’ 원문이 운영자 · 데모 응답에 실렸다 — 디버깅 10회차 보안 #3).
//   길이를 먼저 자르고 겹치지 않는 문자 집합으로만 반복(선형 — ReDoS 없음)
const PATH_RE = /(?:\/[^\s'"`/]+){2,}\/?|[A-Za-z]:\\[^\s'"`]+/g;
export const hidePaths = (v) => (typeof v === 'string' ? v.slice(0, 400).replace(PATH_RE, '…') : v);
// 바뀐 것만 복사한다(copy-on-write) — 바뀌지 않은 경로는 원본을 그대로 공유(관리자 응답과 같은 _last · maskRegistryUnreadable 과 같은 규약)
function hidePathsDeep(v, depth = 0) {
  if (typeof v === 'string') { const h = hidePaths(v); return h === v.slice(0, 400) && v.length <= 400 ? v : h; }
  if (depth > 5 || !v || typeof v !== 'object') return v;
  if (Array.isArray(v)) {
    let changed = false;
    const arr = v.map((x) => { const y = hidePathsDeep(x, depth + 1); if (y !== x) changed = true; return y; });
    return changed ? arr : v;
  }
  let out = null;
  for (const k of Object.keys(v)) {
    const x = v[k]; const y = hidePathsDeep(x, depth + 1);
    if (y !== x) { out ||= { ...v }; out[k] = y; }
  }
  return out || v;
}
/** 알림 발송 큐 상태 — 건수 필드만(아는 키 · 수만). */
export function queueView(q) {
  if (!q || typeof q !== 'object') return null;
  const out = {};
  for (const k of ['waiting', 'maxItems', 'enqueued', 'sent', 'failed', 'skipped', 'overflowDropped', 'superseded', 'disabledSkipped', 'lastDoneAt']) out[k] = numOrNull(q[k]);   // Number(null) === 0 함정 — 못 읽은 값은 null
  out.running = q.running === true;
  return out;
}
export function lastView(last, isAdmin) {
  if (isAdmin || !last || typeof last !== 'object') return last ?? null;
  const out = { ...hidePathsDeep(last) };   // 바뀐 것이 없으면 hidePathsDeep 가 원본을 돌려준다 — 아래 notify 가림이 원본(_last)을 바꾸지 않게 얕은 복사
  if (out.notify && typeof out.notify === 'object') {
    const { results, error, ...rest } = out.notify;   // error — 발송 오류 원문(파트 키 · 주소가 섞일 수 있다 — 반증 13b N6). 있었다는 사실만
    out.notify = { ...rest, resultsCount: Array.isArray(results) ? results.length : 0, resultsHidden: true, ...(error ? { error: '발송 오류(자세한 내용은 관리자 화면)' } : {}) };
  }
  return maskRegistryUnreadable(out);
}

/**
 * v2.744(최종 검토 RG2744-05): 등록부 손상 표지(`registryUnreadable`)의 사유는 **관리자용 요약**이다 — 분류 + 줄·칸·위치 + 시스템 오류 코드
 *   (partfault/scan.js 가 summarizeRegistryError().text 로 저장하고, 엣지 보고는 그 엣지가 만든 같은 글자를 싣는다). 같은 릴리스의 RD 규칙
 *   (central/fleet.js fleetPartialsSummary)은 비-admin 에 **분류 고정 문구(label)만** 주고 `reasonDetailHidden` 으로 밝힌다 — 이 함수가 같은 규칙이다.
 *   저장은 그대로 두고 응답에서 가린다(관리자에게는 위치가 조치 단서다).
 *   ⚠ 마지막 실행 기록의 local·edgeAgents[].registryUnreadable·edgeAgents[].scanned(엣지가 보낸 임의 요약)·엣지 push 상태가 **모두** 이 표지를 싣는다 —
 *   한 경로만 가리면 형제가 우회로다(v2.596 규약). 그래서 경로를 나열하지 않고 `registryUnreadable` 키를 깊이 8까지 찾아 바꾼다.
 *   원본(poller _last·push _last — 관리자 응답과 공유)은 바꾸지 않는다: 바뀐 경로만 새 객체이고 나머지는 같은 참조다.
 *   2.744 이전 엣지가 보낸 원문(V8 메시지)도 summarizeRegistryError 가 분류만 남긴다.
 */
function registryUnreadableLabel(e) {
  if (!e || typeof e !== 'object' || Array.isArray(e)) return e;
  const sum = summarizeRegistryError({ code: e.code, reason: typeof e.reason === 'string' ? e.reason : '' });
  const { line: _l, column: _c, position: _p, sysCode: _s, ...rest } = e;
  return { ...rest, code: sum?.code || null, reason: sum?.label || REGISTRY_ERROR_LABEL['read-error'], reasonDetailHidden: true };
}
function registryUnreadableView(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
  if (Object.hasOwn(v, 'reason')) return registryUnreadableLabel(v);   // 단건 {at, code, reason}
  const out = {};                                                        // 장비군 맵 {storage:{…}, sanswitch:{…}}
  for (const k of Object.keys(v)) out[k] = registryUnreadableLabel(v[k]);
  return out;
}
export function maskRegistryUnreadable(v, depth = 0) {
  if (depth > 8 || !v || typeof v !== 'object') return v;
  if (Array.isArray(v)) {
    let changed = false;
    const arr = v.map((x) => { const y = maskRegistryUnreadable(x, depth + 1); if (y !== x) changed = true; return y; });
    return changed ? arr : v;
  }
  let out = null;
  for (const k of Object.keys(v)) {
    const x = v[k];
    const y = k === 'registryUnreadable' ? registryUnreadableView(x) : maskRegistryUnreadable(x, depth + 1);
    if (y !== x) { out ||= { ...v }; out[k] = y; }
  }
  return out || v;
}
/** 파트 장애 훅 상태 — 마지막 결과(result)는 판정 결과 그대로라 last 와 같은 가림을 한다(같은 응답의 형제 경로 — 11회차 보안 #4: IP 파트 키 · 경로 · 등록부 상세). */
export function hookView(h, isAdmin) {
  if (isAdmin || !h || typeof h !== 'object' || !h.last || typeof h.last !== 'object') return h ?? null;
  const last = { ...hidePathsDeep(h.last) };
  if (last.result && typeof last.result === 'object') last.result = lastView(last.result, false);
  return { ...h, last };
}
/** 엣지 push 상태(엣지 노드의 GET /tools/part-faults · /status) — 비-admin 은 등록부 손상 사유를 분류 문구로만(RG2744-05). */
export function pushView(st, isAdmin) {
  return isAdmin ? st : maskRegistryUnreadable(st);
}

function dbView(db, isAdmin) {
  if (!db) return null;
  if (isAdmin) return db;
  const { path: _p, ...rest } = db;
  return { ...rest, ...(typeof rest.error === 'string' ? { error: hidePaths(rest.error) } : {}), redacted: ['path'] };
}

/**
 * 비-admin 가림용 주소 목록(v2.601 AUTHZ-2601-02) — iDRAC·스토리지·SAN 스위치 등록부의 주소.
 * 파트 장애 행은 iDRAC 을 IP 로 등록하면 deviceId·deviceKey·deviceName·partKey 가 전부 그 IP 다
 * (`extract/idrac.js` deviceId = server.id = IP). 등록부를 못 읽어도 IPv4 는 판정기가 늘 잡는다.
 */
export async function partFaultHosts() {
  const hosts = [];
  const pull = async (mod, fn) => {
    try { const m = await import(mod); for (const d of (m[fn]?.() || [])) if (d?.host) hosts.push(d.host); } catch { /* 한 등록부 실패가 나머지를 막지 않게 */ }
  };
  await pull('../../idrac/registry.js', 'loadRegistry');
  await pull('../../storage/registry.js', 'listDevicesWithSecrets');
  await pull('../../sanswitch/registry.js', 'listDevices');
  return [...new Set(hosts.filter((h) => typeof h === 'string' && h))];
}

/**
 * 파트 장애 행(열린 장애·이벤트 공용) 하나를 가린다(순수, 원본 불변). 식별자는 **불투명 토큰**으로 바꿔
 * 행끼리 구분·React key 가 유지되게 하고, `partKey` 안의 장비 키 조각도 같은 토큰으로 바꾼다
 * (같은 장비의 파트끼리 같은 접두를 유지한다). 닫기(POST /close)는 adminOnly 라 원문 partKey 가 필요 없다.
 */
export function maskPartRow(r, match, hosts = []) {
  if (!r || typeof r !== 'object') return r;
  const out = { ...r };
  const raws = [];
  for (const f of ['deviceId', 'deviceKey']) {
    if (match(out[f])) { raws.push(out[f]); out[f] = maskedIdToken(out[f]); }
  }
  if (match(out.deviceName)) { raws.push(out.deviceName); out.deviceName = maskedAddressName(out.deviceName); }
  if (typeof out.partKey === 'string') {
    // 긴 것부터(10.0.0.50 이 10.0.0.5 에 먹히지 않게). partKey 는 scope:deviceKey:kind:partId.
    let pk = out.partKey;
    for (const raw of [...new Set(raws)].sort((a, b) => b.length - a.length)) pk = pk.split(raw).join(maskedIdToken(raw));
    pk = pk.replace(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g, (ip) => maskedIdToken(ip));
    out.partKey = pk;
  }
  const scrub = scrubberFor(hosts || []);
  for (const f of ['detail', 'label', 'rawState']) {
    // v2.602 RECENT2602-01: 주소 목록의 치환기는 목록당 한 번(scrubberFor 캐시) — 행의 원문(raws)만 더한다.
    if (typeof out[f] === 'string') out[f] = scrub(out[f], raws);
  }
  return out;
}

/**
 * 조회 기간(일) — `0` 은 **전체(보존 기간 전부)** 다(v2.734). 빈 값·숫자 아님은 기본 30일, 그 밖은 [1, 3650].
 * ⚠ `Number('0') || 30` 처럼 쓰면 '전체' 가 30일로 둔갑한다 — 0 을 먼저 본다.
 */
export function parseDays(v, def = 30) {
  const s = String(v ?? '').trim();
  if (s === '0') return 0;
  const n = Math.trunc(Number(s));
  if (!s || !Number.isFinite(n) || n <= 0) return def;
  return Math.min(3650, n);
}

/** 장애별 목록 상한 — 종류별 집계는 상한 **전** 전체로 낸다(잘린 목록으로 세면 부분 합이다). */
export const INCIDENT_LIST_MAX = 2_000;
/** 기간 이벤트 읽기 상한 — 넘으면 오래된 쪽이 빠지고 응답 scan.coveredSince 가 실제로 읽은 시작을 말한다. */
export const INCIDENT_EVENT_READ_MAX = Math.max(1_000, envPositive(process.env.PARTFAULT_INCIDENT_EVENT_MAX, 100_000));   // 102회차: Infinity → 기본값(예전엔 읽기 상한이 꺼졌다)
const INCIDENT_MEMO_MS = 30_000;
const _incMemo = new Map();   // days → { key, at, value } | { key, promise }

/**
 * 장애별·종류별 계산(v2.734). 같은 기간·같은 DB 상태(이벤트 MIN/MAX id·열린 장애 수)면 30초 동안 결과를 재사용하고, 진행 중인 같은 계산에 합류한다.
 * 이벤트는 조각으로 읽고 양보한다 — 요청 경로에서 행 수에 비례하는 동기 작업을 한 번에 돌리지 않는다.
 */
export async function computeIncidents(days, { now = Date.now() } = {}) {
  const marks = await incidentMarks().catch(() => null);
  const key = `${days}|${marks?.min ?? ''}|${marks?.max ?? ''}|${marks?.open ?? ''}`;
  const hit = _incMemo.get(days);
  if (hit && hit.key === key) {
    if (hit.promise) return hit.promise;
    if (now - hit.at < INCIDENT_MEMO_MS) return hit.value;
  }
  const promise = (async () => {
    const t0 = Date.now();
    const since = days === 0 ? 0 : now - days * 86_400_000;
    const yielder = createYielder(15);
    const inp = await incidentInputs({ sinceAbs: since, maxEvents: INCIDENT_EVENT_READ_MAX, yielder });
    if (!inp.available) return { available: false, error: inp.error || '', since, days };
    await yielder();
    // v2.740(감사 E-06): 이벤트 10만 건에서 묶기·집계가 0.5~0.75초 동기로 돌았다 — 같은 생성기의 양보판(결과는 동기판과 같다).
    const { incidents, stats } = await buildIncidentsAsync({ events: inp.events, openRows: inp.openRows, since, now, startLookup: inp.startLookup }, { yielder });
    await yielder();
    const sum = await summarizeKindsAsync(incidents, { since }, { yielder });
    return {
      available: true, since, days, now, incidents, ...sum,
      scan: { read: inp.read, truncated: inp.truncated, coveredSince: inp.coveredSince, maxEvents: INCIDENT_EVENT_READ_MAX, ...stats, ms: Date.now() - t0 },
    };
  })();
  _incMemo.set(days, { key, promise });
  try {
    const value = await promise;
    _incMemo.set(days, { key, at: Date.now(), value });
    return value;
  } catch (e) { _incMemo.delete(days); throw e; }
}
export function _resetIncidentMemoForTest() { _incMemo.clear(); }

/**
 * 장애 한 건을 가린다(비-admin, 순수, 원본 불변) — 행은 `maskPartRow` 와 같은 규칙, 타임라인의 원문 상태도 같은 치환기를 거친다.
 * 식별(id)·옛 키(migratedFrom)도 가린 partKey 로 다시 만든다 — 원문 IP 가 행 키로 새지 않게.
 */
export function maskIncident(inc, match, hosts = []) {
  if (!inc || typeof inc !== 'object') return inc;
  const m = maskPartRow(inc, match, hosts);
  m.id = `${m.agent || ''}|${m.partKey}|${inc.openedAt ?? 'x'}|${inc.closedAt ?? 'open'}`;
  if (inc.migratedFrom) m.migratedFrom = maskPartRow({ partKey: inc.migratedFrom, deviceId: inc.deviceId, deviceKey: inc.deviceKey }, match, hosts).partKey;
  m.events = (inc.events || []).map((e) => ({ ...e, rawState: maskPartRow({ rawState: e.rawState }, match, hosts).rawState }));
  return m;
}

export function registerPartFaults(api) {

/** 열린 장애 + 판정 재료. 화면의 주 조회. */
api.get('/tools/part-faults', toolsPerm, fullScopeOnly, async (req, res) => {
  const scope = t(req.query.scope);
  const isAdmin = isAdminReq(req);
  const [open, st] = await Promise.all([openFaults({ scope }).catch(() => []), partFaultStatus().catch(() => null)]);
  const dbOrder = open.slice();   // 엔진(escalationRun)이 보는 순서(DB 순서) — 설정 못 읽음 표지의 키 이전 후보를 그 순서로 나눈다(11회차 판정 #5)
  open.sort((a, b) => (STATE_RANK[a.state] ?? 9) - (STATE_RANK[b.state] ?? 9) || (b.firstSeenAt || 0) - (a.firstSeenAt || 0));
  const summary = { fault: 0, warn: 0 };
  const devices = new Set();
  for (const p of open) { if (summary[p.state] != null) summary[p.state] += 1; devices.add(`${p.agent}|${p.scope}|${p.deviceId}`); }
  const role = config.agent.centralUrl ? 'edge' : 'central';
  // v2.601 AUTHZ-2601-02: 비-admin 에는 IP 로 등록한 iDRAC 의 식별자(deviceId·deviceKey·partKey·이름)를 가린다.
  let shown = open;
  if (!isAdmin) {
    const hosts = await partFaultHosts();
    const match = addressMatcher(hosts);
    shown = open.map((p) => maskPartRow(p, match, hosts));
  }
  // v3.51 알림 단계 · 확인(⑪) — 가리기 전 원본 키로 표지를 만들고(확인 열쇠는 키를 싣지 않는 HMAC) 가린 행에 붙인다
  const escItems = loadEscalationState().items; const escSettings = escalationStore.get();
  const escRun = await escalationMarksNow().catch(() => null);
  const escRunK = escRun ? { ...escRun, openKeys: new Set(open.map((p) => `${String(p.agent || '').trim().toLowerCase()}|${p.partKey}`)) } : null;   // 설정 못 읽음 표지의 키 이전 후보에서 열린 장애를 뺀다(10회차 화면 D3)
  const keyOfP = (p) => `${String(p.agent || '').trim().toLowerCase()}|${p.partKey}`;
  const markByKey = new Map(dbOrder.map((p) => [keyOfP(p), escalationMarkOf(p, escItems, escSettings, escRunK)]));   // DB 순서로 계산 · 화면 순서로 붙인다
  shown = shown.map((p, i) => ({ ...p, esc: markByKey.get(keyOfP(open[i])) || escalationMarkOf(open[i], escItems, escSettings, escRunK) }));
  res.json({
    ok: true, role, version: currentVersion(),
    open: shown, summary: { ...summary, devices: devices.size },
    ...(isAdmin ? {} : { addressHidden: true }),
    labels: LABELS,
    // 알림 발송 큐 — 건수만(넘침 · 대신함 · 꺼짐으로 안 보냄은 가장 새 판정 표지에 실리지 않는다 — 반증 12b #1)
    poller: st ? { enabled: st.enabled, source: st.source, intervalMs: st.intervalMs, busy: st.busy, last: lastView(st.last, isAdmin), notifyQueue: queueView(st.notifyQueue) } : null,
    db: dbView(st ? st.db : await partFaultDbStatus().catch(() => null), isAdmin),
    reset: st?.reset || null,
    edges: role === 'central' ? edgesNow() : null,
    push: role === 'edge' ? pushView(partFaultPushStatus(), isAdmin) : null,
    hook: hookView(hookStatus(), isAdmin),   // 11회차 보안 #4
    settings: isAdmin ? loadPartFaultSettings() : null,
    escalation: { enabled: escalationStore.get().enabled, ...(escalationStore.loadError() ? { settingsUnreadable: true } : {}), ...(escalationStateError() ? { stateError: escalationStateError() } : {}) },   // 설정을 못 읽으면 ‘꺼짐’ 이 아니다(8회차 판정 #2)
    // 확인 단추 — 확인 라우트와 같은 판정(쓰기 역할 ∧ 조회 · 쓰기 모두 전체 범위 ∧ 데모 아님). 쓰기 범위가 일부인 계정에 단추를 띄우면 누를 때 403 이었다(디버깅 9회차 보안 #2)
    canAck: ['admin', 'operator'].includes(req.user?.role) && !isDemoGuest(req.user) && (() => { try { return isFullReadWriteScope(req.user, store.get()); } catch { return false; } })(),
    // 96회차(93회차 F4 화면): 설정 파일 읽기 오류면 위 settings 는 기본값(꺼짐)이다 — 관리자가 끈 것이 아니다. 고정 문구 사유만(파일 조각 없음).
    ...(isAdmin && partFaultSettingsWriteRefusal() ? { settingsUnreadable: { reason: String(partFaultSettingsWriteRefusal().reason || '').slice(0, 300) } } : {}),
  });
});

/** 전이 이력(열림/변화/해소). **전이만** 기록되므로 그대로 시간순 목록이다. */
api.get('/tools/part-faults/events', toolsPerm, fullScopeOnly, async (req, res) => {
  // v2.734: days=0 = 전체(보존 기간 전부). 예전 상한 730일은 보존일 상한(3650)보다 짧아 그 이전 이력을 볼 길이 없었다.
  const days = parseDays(req.query.days);
  // v2.607 DB2607-04: 정수화·하한 — limit=1.5 가 REAL 로 바인딩돼 'datatype mismatch' 가 났고 아래 .catch 가 빈 이력으로 삼켰다.
  const { limit } = pageArgs(req.query, { def: 500, max: 2_000 });
  let partKey = t(req.query.partKey);
  const agent = t(req.query.agent);
  const isAdmin = isAdminReq(req);
  const hosts = isAdmin ? [] : await partFaultHosts();
  const match = addressMatcher(hosts);
  /*
   * v2.601 AUTHZ-2601-02: 비-admin 은 가린 partKey 를 들고 온다 — 열린 장애에서 같은 가림 결과를 찾아
   * 원문으로 되돌린다(못 찾으면 그대로 두어 빈 결과가 된다 — 지어내지 않는다).
   */
  if (!isAdmin && partKey && partKey.includes('masked-')) {
    const hit = (await openFaults().catch(() => [])).find((r) => t(r.agent).toLowerCase() === agent.toLowerCase()
      && maskPartRow(r, match, hosts).partKey === partKey);
    if (hit) partKey = hit.partKey;
  }
  // v2.607 DB2607-04: 조회 실패를 빈 배열로 삼키면 화면이 '전이 이력 없음' 이라 말한다 — 사유를 응답에 싣는다.
  let eventsError = null;
  const events0 = await recentEvents({ sinceMs: days === 0 ? Date.now() : days * 86_400_000, limit, partKey: partKey ? { agent, partKey } : '' })
    .catch((e) => { eventsError = String(e?.message || e).slice(0, 200); return []; });
  const events = isAdmin ? events0 : events0.map((e) => maskPartRow(e, match, hosts));
  res.json({ ok: true, events, days, limit, labels: LABELS, truncated: events.length >= limit,
    ...(eventsError ? { eventsError } : {}),
    ...(isAdmin ? {} : { addressHidden: true }),
    db: dbView(await partFaultDbStatus().catch(() => null), isAdminReq(req)) });
});

/**
 * 장애별·종류별(v2.734) — 같은 부품의 '열림 → (변화) → 해소' 를 **장애 1건 = 1행** 으로 묶은 목록과 부품 종류별 집계.
 * 사용자 요청 "장애별로 볼 수 있는 기능 · 지금까지 발생한 장애 종류(디스크, CPU, memory, NIC, GPU 등)를 종류별로".
 * `?days=0` 은 전체(보존 기간). `?kind=` 는 목록만 거른다 — 종류별 집계(`kinds`)는 언제나 기간 전체 기준이다
 * (고른 종류만 남기면 다른 종류로 돌아갈 칩 개수가 사라진다). 목록은 상한(INCIDENT_LIST_MAX)으로 자르고 뺀 개수를 밝힌다.
 */
api.get('/tools/part-faults/incidents', toolsPerm, fullScopeOnly, async (req, res) => {
  const days = parseDays(req.query.days);
  const kind = t(req.query.kind);
  const isAdmin = isAdminReq(req);
  let r;
  try { r = await computeIncidents(days); } catch (e) {
    return res.status(500).json({ ok: false, reason: String(e?.message || e).slice(0, 200) });
  }
  const db = dbView(await partFaultDbStatus().catch(() => null), isAdmin);
  // v2.740(감사 D-06): 화면이 응답을 지금 선택(기간·종류)과 대조한다 — 이 응답에도 kind 를 싣는다(없으면 종류를 고른 화면이 영원히 '불러오는 중').
  if (!r.available) return res.json({ ok: true, available: false, reason: r.error || 'DB 사용 불가', days, kind: kind || null, since: r.since, incidents: [], kinds: [], totals: null, db, labels: LABELS });
  const filtered = kind ? r.incidents.filter((i) => i.kind === kind) : r.incidents;
  let shown = filtered.slice(0, INCIDENT_LIST_MAX);
  if (!isAdmin) {
    const hosts = await partFaultHosts();
    const match = addressMatcher(hosts);
    shown = shown.map((i) => maskIncident(i, match, hosts));
  }
  res.json({
    ok: true, available: true, days, since: r.since, now: r.now, kind: kind || null,
    incidents: shown, total: filtered.length, omitted: Math.max(0, filtered.length - shown.length), limit: INCIDENT_LIST_MAX,
    kinds: r.kinds, totals: r.totals, scan: r.scan,
    ...(isAdmin ? {} : { addressHidden: true }),
    labels: LABELS, db,
  });
});

/**
 * 지금 점검(수동). 중앙이면 전이·알림까지, 엣지면 즉시 push. 폴러와 **같은 재진입 가드**를 공유한다.
 * ⚠ 장비 왕복이 없으므로 '자동 재시도 금지'(계정 잠금) 규칙의 대상이 아니다.
 */
api.post('/tools/part-faults/scan', writeRole, toolsPerm, fullScopeOnly, async (req, res) => {
  const r = config.agent.centralUrl ? await pushPartFaultsNow({ reason: 'manual' }) : await runPartFaultsNow({ notify: true, reason: 'manual' });
  logAudit({ user: req.user?.username, action: config.agent.centralUrl ? '파트 장애 지금 push' : '파트 장애 지금 점검',
    detail: r.ok ? (r.stats ? `신규 ${r.stats.opened} · 해소 ${r.stats.closed} · 변화 ${r.stats.changed}` : `장비 ${r.devices ?? 0}대 · 열린 장애 ${r.open ?? 0}건`) : String(r.reason || '실패') });
  // v2.621(감사 RECENT-05): 이 응답도 poller 의 마지막 실행 기록({ok, ..._last})이라 notify.results[].partKey(원문 — IP 로 등록된
  //   iDRAC 이면 주소)를 싣는다. v2.620 이 GET /tools/part-faults·/status 에만 lastView 를 걸어 형제 경로로 남아 있었다 — 같은 함수로 가린다.
  res.status(r.ok ? 200 : 409).json(lastView(r, isAdminReq(req)));
});

/** 상태 — 폴러·DB·push·엣지 분류를 한 번에(진단 화면용). */
api.get('/tools/part-faults/status', toolsPerm, fullScopeOnly, async (req, res) => {
  const st = await partFaultStatus().catch((e) => ({ error: String(e.message || e).slice(0, 200) }));
  res.json({ ok: true, ...st, last: lastView(st.last, isAdminReq(req)), db: dbView(st.db, isAdminReq(req)), version: currentVersion(),
    push: config.agent.centralUrl ? pushView(partFaultPushStatus(), isAdminReq(req)) : null, edges: config.agent.centralUrl ? null : edgesNow(), hook: hookView(hookStatus(), isAdminReq(req)) });
});

/**
 * 스위치 저장(중앙 admin). `{enabled, edges:{[agent]:{enabled}}}`. 엣지는 다음 설정 pull(기본 10분)에 받는다 —
 * **주기 숫자를 문구에 박지 말 것**(엣지 pull 주기는 env 로 바뀐다). 응답이 `appliesTo` 로 '엣지는 pull 뒤' 를 말한다.
 */
api.put('/tools/part-faults/settings', adminOnly, fullScopeOnly, (req, res) => {
  if (config.agent.centralUrl) return res.status(409).json({ ok: false, reason: '엣지에서는 스위치를 저장할 수 없습니다 — 중앙 설정이 내려옵니다.' });
  // 93회차 F4: 설정 파일 읽기 오류면 기본값(꺼짐) 위에 저장하지 않는다 — 사유를 실은 409(예전: 원본을 손상으로 옮긴 뒤 새 파일).
  { const no = partFaultSettingsWriteRefusal(); if (no) return res.status(409).json(no); }
  const before = loadPartFaultSettings();
  const s = savePartFaultSettings(req.body || {});
  logAudit({ user: req.user?.username, action: '파트 장애 스위치 저장', detail: `enabled ${before.enabled}→${s.enabled} · 엣지별 ${Object.keys(s.edges).length}곳` });
  res.json({ ok: true, settings: s, effective: partFaultEnabled(), appliesTo: { central: 'immediate', edges: 'next-config-pull' } });
});

/**
 * 관리자 닫기(v2.548 리뷰 C5) — 재배정·등록 삭제로 **어떤 수집도 다시 보지 않을** 장애를 사람이 사유를 적어 닫는다.
 * 자동으로 닫지 않는 이유: '보고에 없음' 은 '고쳐짐' 이 아니다(규칙 ④). 이벤트는 closeReason `manual` 로 남고
 * 감사 로그에 사유를 적는다. 열려 있지 않은 키는 404(이미 닫힘·키 불일치).
 */
api.post('/tools/part-faults/close', adminOnly, fullScopeOnly, textFields('agent', 'partKey', 'reason'), async (req, res) => {
  const agent = String(req.body?.agent ?? '').trim().toLowerCase();
  const partKey = String(req.body?.partKey || '').trim();
  const note = String(req.body?.reason || '').trim().slice(0, 200);
  if (!partKey) return res.status(400).json({ ok: false, reason: 'partKey 가 필요합니다.' });
  const row = (await openFaults()).find((r) => String(r.agent || '').toLowerCase() === agent && r.partKey === partKey);
  if (!row) return res.status(404).json({ ok: false, reason: '열린 장애가 아닙니다(이미 닫혔거나 키가 다릅니다).' });
  const { applyTransition } = await import('../../partfault/db.js');
  const now = Date.now();
  const r = await applyTransition({ opened: [], updated: [], closed: [{ ...row, rawState: note || row.rawState, closedAt: now, closeReason: 'manual' }], held: [] }, { now });
  logAudit({ user: req.user?.username, action: '파트 장애 수동 닫기', detail: `${agent || '중앙'}|${partKey} · ${row.deviceName || row.deviceId} · ${note || '(사유 없음)'}` });
  res.json({ ok: r.saved !== false, saved: r.saved, closeReason: 'manual', reason: r.saved === false ? r.reason : undefined });
});

/**
 * v3.51 알림 단계 올리기 확인(⑪) — 그 장애의 단계 알림을 멈춘다. 전체 범위 · 운영자 이상(쓰기) · 감사. 행의 확인 열쇠(ackId — 키를 싣지 않는 HMAC)로 찾는다
 *   (비관리자 판본은 파트 키를 가린다 — 가린 행에서도 확인할 수 있게). 열린 장애가 아니면 404.
 */
api.post('/tools/part-faults/ack', toolsPerm, writeRole, fullScopeOnly, textFields('ackId'), async (req, res) => {
  const p = partOfAckId(await openFaults().catch(() => []), String(req.body?.ackId || ''));
  // 확인 열쇠는 포탈 프로세스마다 새로 만든다 — 다시 시작한 뒤 열려 있던 화면의 열쇠는 맞지 않는다(사유에 밝힌다 · 반증 S3)
  if (!p) return res.status(404).json({ ok: false, reason: '열린 장애가 아니거나 화면이 오래됐습니다(이미 닫혔거나 포탈이 다시 시작됐을 수 있습니다) — 목록을 새로 고친 뒤 다시 누르십시오.' });
  const r = ackEscalation(p, { by: req.user?.username || '' });
  if (!r.ok) return res.status(500).json({ ok: false, reason: r.reason });
  if (r.changed) logAudit({ user: req.user?.username, action: '파트 장애 알림 확인(단계 올리기 멈춤)', target: `${p.deviceName || ''} · ${p.label || ''}`.slice(0, 120), ip: req.ip });
  res.json({ ok: true, changed: !!r.changed });
});

/** v3.51 알림 단계 · 당직 설정(⑪) — 읽기 · 쓰기 모두 전체 범위 관리자(쓰기는 조회 ∧ 쓰기 전체 — 공용 게이트). 수집 주체 후보는 이 포탈 + 등록된 엣지. */
api.get('/tools/part-faults/escalation', adminOnly, fullScopeOnly, async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  const err = escalationStore.loadError();
  // 엣지 이름은 trim 만 한 글자라(collector/registry.js) 같은 판정(agentKeyOf)으로만 거른다 — 한글 · 공백 이름도 후보에(반증 A18)
  const agents = [...new Set(listCollectors().map((c) => agentKeyOf(String(c.name || c.id || ''))).filter((x) => x && x !== '*'))].sort();
  res.json({ ok: true, settings: escalationStore.get(), ...(err ? { unreadable: true } : {}), agents, run: escalationRunStatus(), ...(escalationStateError() ? { stateError: escalationStateError() } : {}),
    tickMs: ESC_TICK_MS, limits: { policies: ESC_POLICIES_MAX, steps: ESC_STEPS_MAX, emails: ESC_EMAILS_MAX, afterMin: ESC_AFTER_MIN, afterMax: ESC_AFTER_MAX, days: ESC_DAYS, retries: ESC_RETRY_MAX } });
});
api.put('/tools/part-faults/escalation', adminOnly, fullScopeOnly, async (req, res) => {
  if (config.agent.centralUrl) return res.status(409).json({ ok: false, reason: '엣지에서는 알림 단계 · 당직을 저장하지 않습니다 — 단계 알림은 중앙이 보냅니다(중앙 포탈에서 설정).' });   // 디버깅 1회차 엣지 #6
  const b = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  const r = escalationStore.save(b, { by: req.user?.username || '' });
  if (!r.ok) return res.status(r.status || 400).json({ ok: false, reason: r.reason, ...codeOf503(r) });
  logAudit({ user: req.user?.username, action: '파트 장애 알림 단계 · 당직 설정 저장', detail: `${r.value.enabled ? '켜짐' : '꺼짐'} · 정책 ${r.value.policies.length} · 당직표 ${Object.keys(r.value.oncall).length}${r.turnedOn ? ' · 이번에 켬' : r.turnedOff ? ' · 이번에 끔' : ''}`, ip: req.ip });
  res.json({ ok: true, settings: r.value });
});

/**
 * 닫힘을 확인할 수 없는 진행 기록 정리(v3.54 반증 14c M2) — 그 장비가 다시 보이지 않아(재배정 · 철수 · 등록 삭제) 근거가 영영 생기지 않는 기록. 남아 있으면 같은 부품의
 *   다음 장애가 옛 확인 · 단계를 이어받는다. 전체 범위 관리자 · 감사 · 엣지는 409(단계 알림은 중앙).
 */
api.post('/tools/part-faults/escalation/forget-orphans', adminOnly, fullScopeOnly, async (req, res) => {
  if (config.agent.centralUrl) return res.status(409).json({ ok: false, reason: '엣지에서는 알림 단계 기록이 없습니다 — 중앙 포탈에서 정리하십시오.' });
  const r = await forgetEscalationOrphans();
  logAudit({ user: req.user?.username, action: '파트 장애 알림 단계 — 닫힘을 모르는 기록 정리', detail: r.ok ? `${r.removed}건 지움` : String(r.reason || '실패').slice(0, 120), ip: req.ip });
  res.status(r.ok ? 200 : 409).json(r);
});

/** 키 체계 변경으로 이력을 새로 시작했는지(v2.548 스키마 v2) — 화면 배지 근거. */
api.get('/tools/part-faults/reset', toolsPerm, fullScopeOnly, async (_req, res) => {
  res.json({ ok: true, reset: await resetInfo().catch(() => null) });
});

}

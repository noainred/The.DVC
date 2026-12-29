/**
 * routes/api/focusMon.js — 특수 기능 ‘집중 모니터링’ 화면 API(v2.976). 경로 첫 세그먼트 `focus-mon` = 도구 키(toolAccess 집행).
 *
 * 사용자 요청(2026-11-11): "특수기능에 집중 모니터링 메뉴 … 중앙/엣지에 연결된 서버의 성능 지표를 실시간으로 … 최대 20개 서버 동시 수집 ·
 * cpu/memory/network/disk · 본딩 · 개별 인터페이스 · 디스크/파티션별 read/write/latency/wait · top 30 프로세스" + "리눅스만 · IP ssh key less 로그인 ·
 * redhat 7.8 기준" + iostat 13개 열 · 1/5/10/30분 구간 스크롤 · 디스크 표 요약 열 · 뒤로 30일(DB) · 프로세스도 DB · 고른 서버 iostat 비교. 설계 docs/design/focus-mon.
 *
 * ── 권한 ─────────────────────────────────────────────────────────────────────────────────────────────
 *  · 조회 = admin + **전체 범위**(fullScopeOnly) — 전 법인 서버의 주소 · 프로세스가 나온다. 대상이 vCenter 귀속이 아니라 범위 계정에 나눌 축이 없다
 *    (법인 간 전송 속도 · 통신 점검과 같은 기준 — 범위 계정 403).
 *  · 쓰기(대상 등록 · 수집 시작/끝 · 시험 · 다시 연결 · 키 · 설정) = admin + **조회 · 쓰기 모두 전체 범위**(fullReadWriteScopeOnly — v2.935 L-1).
 *    CSV 가져오기 · 내보내기는 + `data.csv`. 데모 계정은 데모(mock) 대상만 보고 쓰기는 403.
 *  · 프로세스 사용자 이름은 관리자 판본(isAdminDetailUser)만 원문 — 그 밖은 가림 토큰. 인자 · 환경은 수집 단계에서 없다(comm 만).
 *  · 요청 본문으로 주소 · 계정을 받아 **즉석 접속하지 않는다** — 시험 · 수집 대상은 등록부에서만.
 * ── 그 밖 ────────────────────────────────────────────────────────────────────────────────────────────
 *  · 등록부를 못 읽었으면 503(registryUnreadable) — 빈 목록을 200 으로 내지 않는다.
 *  · 최근 구간 조회는 메모리만(장비 · DB 왕복 0) — 이 조회가 ‘보는 화면’ 심박이다(잠깐 보기는 60초 동안 아무도 안 보면 끝난다).
 *  · 감사: 대상 등록 · 고침 · 삭제 · 가져오기 · 시험 · 다시 연결 · 수집 시작 · 연장 · 끝 · 키 만들기 · 설정.
 *    v2.978: CSV 적용(미리보기는 바꾸는 것이 없어 남기지 않는다) · 등록부 내보내기 · 일괄 시험 · 노드 옮기기 · 엣지 다시 깨우기.
 */
import { requireRole, requirePerm } from '../../auth/auth.js';
import { logAudit } from '../../audit.js';
import { fullScopeOnlyWith, fullReadWriteScopeOnlyWith } from '../admin/shared.js';
import { isDemoGuest, isAdminDetailUser } from '../../auth/demoGuest.js';
import { maskedIdToken } from '../../auth/addressMask.js';
import { knownAgentNames } from '../../central/knownAgents.js';
import { csvLine, CSV_BOM } from '../../util/csv.js';
import { acquireExport } from '../../util/exportBusy.js';
import { summarizeRegistryError, unreadableNote } from '../../util/registryCore.js';
import * as registry from '../../focusmon/registry.js';
import * as store from '../../focusmon/store.js';
import * as db from '../../focusmon/db.js';
import * as Q from '../../focusmon/query.js';
import * as L from '../../focusmon/longq.js'; // v3.13.0 ⑭ 긴 구간(요약 표)
import { planUserEvent, writeUserEvent, eventsFor, SCOPES as EVENT_SCOPES, TEXT_MAX as EVENT_TEXT_MAX, SCOPE_MAX as EVENT_SCOPE_MAX } from '../../focusmon/events.js';
import { biggestChanges } from '../../focusmon/changes.js';
import { apps as appsQuery } from '../../focusmon/apps.js'; // v3.14.0 ⑮ 앱 단위 묶음
import * as AL from '../../focusmon/alerts.js'; // v3.16.0 ⑯ 알림
import { recentTunes } from '../../focusmon/tune.js'; // v3.16.0 ⑯ 자동 조절
import { sumCol } from '../../focusmon/summary.js';
import { backfillState } from '../../focusmon/rollup.js';
import { focusKeys, allTargets, findTarget, isMockMode, startCollection, stopCollection, addToCollection, removeFromCollection, targetEndpointChanged, targetsEndpointChanged, localRunner, serviceStatus } from '../../focusmon/service.js';
import { recorderStatus } from '../../focusmon/recorder.js';
import { wakeEdge, focusEdgeMinVersion, focusDiagMinVersion } from '../../central/focusMonEdge.js';
import { startBulk, bulkJob, bulkProgress } from '../../focusmon/bulkTest.js';
import { INTERVALS, DEFAULT_INTERVAL, PROC_EVERY_CHOICES, TOPO_EVERY_S } from '../../focusmon/script.js';
import { judgeLoad, estimateLoad, averageLoads, averageNodes, loadTotals } from '../../focusmon/load.js';
import { demoNodeLoad } from '../../focusmon/mock.js';
import { IOSTAT_COLS, IOSTAT_NAME } from '../../focusmon/rates.js';
import { focusAuthGuard, authDevOf } from '../../focusmon/collector.js';
import { RETRY_MIN_MS, retryTooSoon } from '../../focusmon/runner.js';
import { inRetryWindow } from '../../util/jsonFileRead.js';
import { registerFocusMonAudit } from './focusMonAudit.js'; // v3.11.0 디스크 점검(배드 섹터 점검 프로그램)
import { corpResolver } from '../../focusmon/audit/corp.js';
import { forgetTarget as benchForgetTarget, forgetReadiness as benchForgetReadiness, benchSpans } from '../../focusmon/bench/service.js'; // 디스크 속도 측정
import { registerFocusMonBench } from './focusMonBench.js';
import { forgetTarget as auditForgetTarget, forgetReadiness as auditForgetReadiness } from '../../focusmon/audit/service.js';
import { textFields } from '../../util/coercionTrap.js';
import { aclGate, aclDenied, isOwnerTierReq, aclBlockedIds } from './focusMonAcl.js'; // v3.83.0 묶음 C ⑨ 그룹별 쓰기 권한
import { aclView, WRITERS_MAX } from '../../focusmon/groupAcl.js';
import { listUsers, usersReadError } from '../../auth/auth.js';
import { isAdminTier } from '../../auth/roles.js';   // 163회차: 본문 값이 객체 · 배열이면 String()/Number()/.trim() 이 던져 500 이었다 — 400

const adminOnly = requireRole('admin');
const csvPerm = requirePerm('data.csv');
/** 비교 지표(v3.12.0 ⑬ — 파일시스템 · TCP · 스케줄링 · 메모리 압박을 더함). 항목 · 범위는 query.seriesKeyFor 가 다시 거른다. */
const COMPARE_METRICS = Object.freeze(['cpu', 'mem', 'net', 'disk', 'fs', 'tcp', 'sched', 'vmp']);
const fullScopeOnly = fullScopeOnlyWith('서버 집중 모니터링은 전체 범위(vCenter 제한 없는) 계정만 볼 수 있습니다 — 전 법인 서버의 주소 · 프로세스가 들어갑니다.');
const fullRwOnly = fullReadWriteScopeOnlyWith('서버 집중 모니터링의 대상 · 수집 변경은 조회 · 쓰기 모두 전체 범위인 계정만 할 수 있습니다.');
const EDGE_ONLINE_MS = 60_000;
/** 감사 기록용 바뀐 칸 글(v2.980) — 'IP 10.0.0.1 → 10.0.0.2 · 담당 노드 중앙 → 엣지 NJ'. 값은 입력 검사를 지난 짧은 글자뿐이다(비밀 칸 없음). */
const CHANGE_LABEL = { name: '이름', host: 'IP', port: '포트', username: '계정', agent: '담당 노드', group: '그룹', corp: '법인' };
const changeVal = (k, v) => (k === 'agent' ? (v ? `엣지 ${v}` : '중앙') : k === 'group' ? (v || '그룹 없음') : k === 'corp' ? (v || '지정 안 함') : v);
const changesText = (changes = []) => changes.map((c) => `${CHANGE_LABEL[c.k] || c.k} ${changeVal(c.k, c.from)} → ${changeVal(c.k, c.to)}`).join(' · ');
const verCmp = (a, b) => { const x = String(a).split('.').map(Number); const y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); return 0; };

/**
 * 엣지 노드의 업그레이드 안내(판정 코어 — 화면은 이 값만 읽는다).
 *  · 'feature' — 동기화한 적이 없고 깨우기가 '경로 없음(옛 판)' 이었다 → 이 엣지에서는 서버 집중 모니터링이 돌지 않는다.
 *  · 'diag'    — 동기화는 하지만 판이 진단 · 쉬는 주기 단축보다 낮다 → 진단 칸이 비고 쉬는 동안 30초 주기다.
 *  · null      — 안내 없음(또는 모름 — 판을 모르면 단정하지 않는다).
 */
export function edgeUpgradeNeed({ synced, version, wakeKind }, { diagMin }) {
  if (!synced) return wakeKind === 'old-version' ? 'feature' : null;
  if (version && diagMin && verCmp(version, diagMin) < 0) return 'diag';
  return null;
}

const demoBlockWrite = (req, res, next) => (isDemoGuest(req.user) ? res.status(403).json({ ok: false, error: 'forbidden', reason: '데모 계정은 서버 집중 모니터링을 바꿀 수 없습니다.' }) : next());

function registryUnreadable(res) {
  const e = registry.registryLoadError();
  if (!e) return false;
  res.status(503).json({ ok: false, reason: 'registryUnreadable', detail: `서버 집중 모니터링 등록부(focusmon-targets.json)를 읽지 못했습니다(${summarizeRegistryError(e)?.text || '손상'}) — ${unreadableNote(e, { file: 'focusmon-targets.json' })}.` });   // 조치는 오류 종류로(랙 17회차 F1)
  return true;
}

/**
 * 데모 계정 판본 — 실제 엣지 이름 · 공개키 · 다른 사람이 시작한 수집(계정 이름 · 실제 대상 id)을 싣지 않는다(반증 11번).
 * 데모 계정은 데모 대상만 보므로, 수집 목록도 데모 대상만으로 된 것만 남기고 시작한 사람은 가린다.
 */
function demoMask(req, out) {
  if (!isDemoGuest(req.user)) return out;
  const vis = new Set(out.targets.map((t) => t.id));
  const onlyVisible = (s) => Array.isArray(s.targets) && s.targets.length > 0 && s.targets.every((id) => vis.has(id));
  const central = out.nodes.find((x) => x.kind === 'central');
  return {
    ...out,
    nodes: central ? [{ ...central, key: central.key ? { present: !!central.key.present, usable: !!central.key.usable, type: null, fingerprint: null, publicKey: null, source: null, file: null } : null }] : [],
    sessions: out.sessions.filter(onlyVisible).map((s) => ({ ...s, by: '' })),
    ended: out.ended.filter(onlyVisible).map((s) => ({ ...s, by: '' })),
  };
}

/** 이 요청이 볼 수 있는 대상들(데모 계정은 데모 대상만). */
function visibleTargets(req) {
  const all = allTargets();
  return isDemoGuest(req.user) ? all.filter((t) => t.demo) : all;
}
function visibleById(req) { return new Map(visibleTargets(req).map((t) => [t.id, t])); }
/**
 * v3.83.0 그룹별 쓰기 권한 — 수집 하나 전체(연장 · 끝)는 그 수집의 서버 **모두**를 쓸 수 있어야 한다. 등록부를 못 읽으면 그룹을 모른다 —
 * 멈추는 쪽 조작(30회차 B)은 예전처럼 열고(문서의 타협), 없는 수집은 아래 함수가 404 로 말한다.
 */
function sessionAclDenied(req, res) {
  if (registry.registryLoadError()) return false;
  const sess = store.getSession(req.params.id);
  if (!sess) return false;
  const all = new Map(allTargets().map((t) => [t.id, t]));
  return aclDenied(req, res, sess.targets.map((id) => all.get(id)).filter(Boolean));
}
/**
 * 그룹 보기(v2.982 — 사용자 '등록된 서버를 그룹별로 분류해서 보는 기능'): 목록 순서(만든 순서 · 빈 그룹 포함) + 보이는 서버 수.
 * own = 등록부의 그룹(이름 바꾸기 · 지우기 가능) · 데모 서버만 쓰는 그룹은 own false. 데모 계정에는 등록부 그룹 이름을 싣지 않는다(보이는 서버의 그룹만).
 */
function groupsView(req, targets) {
  const own = isDemoGuest(req.user) ? [] : registry.listGroups().map((g) => g.name);
  const names = [...own];
  for (const t of targets) if (t.group && !names.includes(t.group)) names.push(t.group);
  return { list: names.map((name) => ({ name, n: targets.filter((t) => t.group === name).length, own: own.includes(name) })), none: targets.filter((t) => !t.group).length, max: registry.MAX_GROUPS };
}

/** v3.83.0 그룹별 쓰기 권한 보기(메인 GET) — 데모 계정은 등록부 그룹을 보지 않으므로 빈 값. 고르기 목록(관리자 계정)은 고칠 수 있는 사람에게만. */
function aclPayload(req) {
  if (isDemoGuest(req.user)) return { groupAcl: {}, aclEdit: false, aclCandidates: [], aclBlocked: [] };
  const owner = isOwnerTierReq(req);
  const groupAcl = aclView(registry.groupAcl(), registry.listGroups().map((g) => g.name), { username: req.user?.username || '', ownerTier: owner });
  let aclCandidates = [];
  if (owner && !usersReadError()) { try { aclCandidates = listUsers().filter((u) => !u.demo && isAdminTier(u.role)).map((u) => u.username).sort((a, b) => a.localeCompare(b)).slice(0, 200); } catch { aclCandidates = []; } }
  return { groupAcl, aclEdit: owner, aclCandidates, aclWritersMax: WRITERS_MAX, aclBlocked: aclBlockedIds(req, visibleTargets(req)) };   // 반증 acl2-4: 보이는 대상(데모 포함) 그대로
}
/** 한 번에 받는 대상 수의 천장 — 등록부 상한 + 데모 대상(수집 상한이 아니다). */
const PICK_MAX = registry.MAX_TARGETS + 20;
/** 쿼리 targets(쉼표) → 보이는 대상 id(중복 제거 · 등록부 상한까지 — 수집 대수에 상한이 없으니 화면도 40대에서 자르지 않는다 v3.118.0). 없는 id 는 조용히 빼지 않고 missing 으로 센다. */
function pickIds(req, max = PICK_MAX) {
  const vis = visibleById(req);
  const raw = String(req.query.targets || '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, PICK_MAX);
  const ids = []; let missing = 0;
  for (const x of raw) { if (vis.has(x)) { if (!ids.includes(x)) ids.push(x); } else missing += 1; }
  return { ids: ids.slice(0, max), missing, vis };
}

function nodeKeyView(agent) {
  if (!agent) return focusKeys.publicKeyView();
  return store.edgeStateOf(agent)?.key || null;
}

function targetView(t, now, { agentsLower }) {
  const st = store.statusOf(t.id);
  const edge = t.agent && !t.demo ? store.edgeStateOf(t.agent) : null;
  const known = !t.agent || t.demo || agentsLower.has(String(t.agent).toLowerCase());
  const authStop = !t.agent || t.demo ? focusAuthGuard.peekAuthStop(authDevOf(t, focusKeys.keyInfo()?.fingerprint)) : null;
  return {
    ...t, nodeKnown: known,
    status: st ? { ...st, stale: st.lastSampleAt ? now - st.lastSampleAt > 3 * (st.interval || DEFAULT_INTERVAL) * 1000 + 2_000 : null } : null,
    edgeOnline: edge ? now - edge.at < EDGE_ONLINE_MS : null, edgeAt: edge?.at || null,
    test: store.testOf(t.id), ...(authStop ? { authStop: { since: authStop.since, reason: authStop.reason } } : {}),
  };
}

export function registerFocusMon(api) {

/** 메인 — 노드(키) · 대상 · 수집 · 기록 · 한도. 화면은 숫자(주기 · 대수 · 임계)를 여기서 읽는다(박지 않는다). */
api.get('/tools/focus-mon', adminOnly, fullScopeOnly, async (req, res) => {
  if (registryUnreadable(res)) return;
  const now = Date.now();
  const agents = knownAgentNames();
  const agentsLower = new Set(agents.map((a) => a.toLowerCase()));
  const targets = visibleTargets(req).map((t) => targetView(t, now, { agentsLower }));
  const edgeSeen = new Map(store.edgeStates().map((e) => [e.agent.toLowerCase(), e]));
  const nodes = [{ agent: '', name: '중앙', kind: 'central', online: true, key: focusKeys.publicKeyView(), version: null, at: now }];
  const settings = registry.getSettings();
  const edgeMin = focusEdgeMinVersion(); const diagMin = focusDiagMinVersion();
  const nodeNames = new Set([...agents, ...targets.filter((t) => t.agent && !t.demo).map((t) => t.agent)]);
  for (const a of [...nodeNames].sort((x, y) => x.localeCompare(y))) {
    const e = edgeSeen.get(a.toLowerCase());
    const mineCount = targets.filter((t) => String(t.agent).toLowerCase() === a.toLowerCase()).length;
    const wake = store.edgeWakeOf(a);
    nodes.push({ agent: a, name: a, kind: 'edge', online: e ? now - e.at < EDGE_ONLINE_MS : false, at: e?.at || null, version: e?.version || null, key: e?.key || null,
      targets: mineCount, known: agentsLower.has(a.toLowerCase()), diag: e?.diag || null, wake, firstAt: e?.firstAt || null,
      idleMs: mineCount ? settings.edgeIdleSec * 1000 : null,
      upgrade: edgeUpgradeNeed({ synced: !!e, version: e?.version || '', wakeKind: wake?.kind || null }, { diagMin }) });
  }
  const dbOk = await db.available();
  res.json({
    ok: true, now, mock: isMockMode(), admin: isAdminDetailUser(req.user),
    limits: { intervals: INTERVALS, defaultInterval: DEFAULT_INTERVAL, windows: Q.WINDOWS, longWindows: Q.LONG_WINDOWS, watchMin: store.WATCH_MIN, watchMaxMin: store.WATCH_MAX_MIN,
      eventTextMax: EVENT_TEXT_MAX, eventScopes: EVENT_SCOPES, eventScopeMax: EVENT_SCOPE_MAX,
      viewerTtlMs: store.VIEWER_TTL_MS, idleInterval: store.IDLE_INTERVAL, maxTargets: registry.MAX_TARGETS },
    settings, settingRanges: registry.SETTING_RANGES, edgeMin, diagMin,
    csv: { maxRows: registry.CSV_MAX_ROWS, maxBytes: registry.CSV_MAX_BYTES },
    ...(isDemoGuest(req.user) ? {} : { bulkTest: bulkProgress(bulkJob(), store.testOf, now) }),
    iostat: { cols: IOSTAT_COLS, names: IOSTAT_NAME },
    ...demoMask(req, { nodes, targets, sessions: store.listSessions(now), ended: store.endedSessions() }),
    groups: groupsView(req, targets),
    // v3.83.0 그룹별 쓰기 권한 — 제한 그룹마다 이 계정이 쓸 수 있는가(화면이 단추를 잠근다) · 쓰는 계정 이름(데모 계정에는 없음) · 고칠 수 있는가(설정 소유자 등급)
    ...aclPayload(req),
    // v3.11.0 법인 칸(서버 등록 · 수정의 고르기 목록) — 데모 계정에는 실제 법인 목록을 싣지 않는다
    corps: isDemoGuest(req.user) ? [] : corpResolver().list,
    recorder: recorderStatus(), db: { available: dbOk, error: db.dbError() || null, oldestMinute: dbOk ? await db.oldestMinute() : null },
    history: backfillState(), // v3.13.0 ⑭ — 이미 쌓인 기록의 요약을 만드는 중인가(화면 '요약 만드는 중')
    mem: store.memStats(), local: serviceStatus().running,
  });
});

/* ── 대상 ─────────────────────────────────────────────────────────────────── */

// 165회차(163 반증 — 재현): 옆 칸(담당 노드 · 포트 · 그룹 · 법인)도 checkTargetInput 의 s() · Number() 를 지난다 — 이름 · 주소 · 계정이 정상이면 여전히 500 이었다
api.post('/tools/focus-mon/targets', adminOnly, fullRwOnly, demoBlockWrite, textFields('name', 'host', 'username', 'agent', 'port', 'group', 'corp'), (req, res) => {
  if (registryUnreadable(res)) return;
  const r = registry.addTarget(req.body || {}, { agents: knownAgentNames(), by: req.user?.username, corps: corpResolver().list, gate: aclGate(req) });
  if (!r.ok) return res.status(r.status === 403 ? 403 : r.code === 'registry-unreadable' ? 503 : 400).json(r);
  logAudit({ user: req.user?.username, action: 'focus-mon.target.add', target: r.target.name, detail: `${r.target.host}:${r.target.port} ${r.target.username} @ ${r.target.agent || '중앙'}`, ip: req.ip });
  res.json(r);
});

api.put('/tools/focus-mon/targets/:id', adminOnly, fullRwOnly, demoBlockWrite, (req, res) => {
  if (registryUnreadable(res)) return;
  const cr = corpResolver();
  const r = registry.updateTarget(req.params.id, req.body || {}, { agents: knownAgentNames(), corps: cr.list, gate: aclGate(req) });
  if (!r.ok) return res.status(r.status === 403 ? 403 : r.code === 'not-found' ? 404 : r.code === 'registry-unreadable' ? 503 : 400).json(r);
  if (!r.changes.length) return res.json({ ...r, cleared: false });
  // v2.980(사용자 '등록된 서버 수정하는 기능 추가'): 접속처가 바뀌면 바로 다시 맞추고 예전 접속처의 상태 · 시험 결과를 지운다.
  if (r.moved) { targetEndpointChanged(r.before, r.target); auditForgetReadiness(r.target.id); benchForgetReadiness(r.target.id); } // v3.11.0 디스크 점검 준비 상태 · 진행 중 작업은 예전 접속처의 것
  const named = r.changes.map((c) => (c.k === 'corp' ? { ...c, from: c.from ? (cr.name(c.from) || c.from) : '', to: c.to ? (cr.name(c.to) || c.to) : '' } : c));
  logAudit({ user: req.user?.username, action: 'focus-mon.target.update', target: r.target.name, detail: `${changesText(named)}${r.moved ? ' (접속처 바뀜)' : ''}`, ip: req.ip });
  res.json({ ok: true, target: r.target, moved: r.moved, changes: r.changes, cleared: r.moved });
});

api.delete('/tools/focus-mon/targets/:id', adminOnly, fullRwOnly, demoBlockWrite, (req, res) => {
  if (registryUnreadable(res)) return;
  const t = registry.getTarget(req.params.id);
  const r = registry.removeTarget(req.params.id, { gate: aclGate(req) });
  if (!r.ok) return res.status(r.status === 403 ? 403 : r.code === 'not-found' ? 404 : 503).json(r);
  // 전체 점검 29회차 F5(재현): 수집 중인 서버를 지우면 수집 정의에 id 가 남아 한도를 차지하고(계속 수집 20대 중 1대를 지워도 새 서버 409) ·
  //   그 서버의 '수집 종료' 는 '없는 대상' 404 였다 — 지울 때 그 수집에서 뺀다(마지막이면 그 수집이 끝난다).
  { const sess = store.sessionOfTarget(String(req.params.id)); if (sess) removeFromCollection(sess.id, String(req.params.id)); }
  benchForgetTarget(String(req.params.id));
  auditForgetTarget(String(req.params.id)); // v3.11.0 디스크 점검 준비 상태 · 진행 중 작업(결과 기록은 DB 보관 규칙대로)
  logAudit({ user: req.user?.username, action: 'focus-mon.target.remove', target: t?.name || req.params.id, ip: req.ip });
  res.json(r);
});

/* ── 그룹(v2.982) — 수집 시작과 같은 문(admin · 조회 · 쓰기 전체 범위 · 데모 차단) · 감사 ─────────────── */
const groupStatus = (r) => (r.status === 403 ? 403 : r.code === 'not-found' ? 404 : r.code === 'registry-unreadable' ? 503 : r.code === 'duplicate' ? 409 : 400);
api.post('/tools/focus-mon/groups', adminOnly, fullRwOnly, demoBlockWrite, textFields('name'), (req, res) => {
  if (registryUnreadable(res)) return;
  const r = registry.createGroup(req.body?.name);
  if (!r.ok) return res.status(groupStatus(r)).json(r);
  logAudit({ user: req.user?.username, action: 'focus-mon.group.add', target: r.group, ip: req.ip });
  res.json(r);
});
api.put('/tools/focus-mon/groups/:name', adminOnly, fullRwOnly, demoBlockWrite, (req, res) => {
  if (registryUnreadable(res)) return;
  if (alertRulesUnreadable(res)) return; // v3.16.0 ⑯ 반증 M11 — 그룹 대상 알림 규칙도 같이 바꾼다(못 읽으면 둘 다 바꾸지 않는다)
  const r = registry.renameGroup(req.params.name, req.body?.name, { gate: aclGate(req) });
  if (!r.ok) return res.status(groupStatus(r)).json(r);
  const ar = r.moved >= 0 && r.group !== String(req.params.name) ? AL.renameGroupInRules(String(req.params.name), r.group) : { ok: true, n: 0 };
  logAudit({ user: req.user?.username, action: 'focus-mon.group.rename', target: r.group, detail: `${String(req.params.name).slice(0, 32)} → ${r.group} · 서버 ${r.moved}대${ar.n ? ` · 알림 규칙 ${ar.n}개` : ''}`, ip: req.ip });
  res.json({ ...r, rules: ar.n || 0 });
});
api.delete('/tools/focus-mon/groups/:name', adminOnly, fullRwOnly, demoBlockWrite, (req, res) => {
  if (registryUnreadable(res)) return;
  if (alertRulesUnreadable(res)) return;
  const using = AL.rulesUsingGroup(req.params.name); // 반증 M11 — 그 그룹을 쓰는 알림 규칙이 있으면 지우지 않는다(규칙이 아무 서버도 덮지 않게 되므로)
  if (using.length) return res.status(409).json({ ok: false, code: 'group-in-rules', reason: `이 그룹을 대상으로 하는 알림 규칙 ${using.length}개가 있습니다 — 규칙의 대상을 먼저 바꾸거나 지우세요.`, rules: using.map((x) => x.name).slice(0, 10) });
  const r = registry.deleteGroup(req.params.name, { gate: aclGate(req) });
  if (!r.ok) return res.status(groupStatus(r)).json(r);
  logAudit({ user: req.user?.username, action: 'focus-mon.group.remove', target: String(req.params.name).slice(0, 32), detail: `서버 ${r.freed}대는 그룹 없음으로`, ip: req.ip });
  res.json(r);
});
/**
 * v3.83.0 그룹별 쓰기 권한 바꾸기 — 본문 {writers:[계정]}([] = 제한 없음). **설정 소유자 등급만**(목록을 고치는 쪽 — 쓰는 사람이 자기를 넣거나 남을 빼지 못하게) ·
 * 쓰기 문(admin · 조회 · 쓰기 전체 범위 · 데모 차단) · 감사. 계정은 지금 있는 관리자 계정(데모 아님)만 — 잘못 적은 이름이 '아무도 못 쓰는 그룹' 이 되지 않게 400.
 * 이 권한은 막기만 한다(문을 넓히지 않는다) — 그래서 OTP 를 묻지 않고, 백업 복원(소유자 등급)으로 되돌아가도 등급이 같다.
 */
api.put('/tools/focus-mon/groups/:name/writers', adminOnly, fullRwOnly, demoBlockWrite, (req, res) => {
  if (registryUnreadable(res)) return;
  if (!isOwnerTierReq(req)) return res.status(403).json({ ok: false, code: 'owner-only', reason: '그룹 쓰기 권한은 설정 소유자(전체 범위)만 바꿀 수 있습니다.' });
  const raw = req.body?.writers;
  if (!Array.isArray(raw) || raw.length > WRITERS_MAX || raw.some((x) => typeof x !== 'string')) return res.status(400).json({ ok: false, code: 'bad-writers', reason: `쓸 수 있는 계정은 계정 이름 목록(${WRITERS_MAX}개까지)입니다.` });
  if (usersReadError()) return res.status(503).json({ ok: false, code: 'users-unreadable', reason: '계정 목록(users.json)을 읽지 못해 계정을 확인할 수 없습니다.' });
  const admins = new Set(listUsers().filter((u) => !u.demo && isAdminTier(u.role)).map((u) => u.username));
  const unknown = [...new Set(raw)].filter((x) => !admins.has(x));
  if (unknown.length) return res.status(400).json({ ok: false, code: 'unknown-writers', names: unknown.slice(0, 10), reason: `관리자 계정이 아니거나 없는 계정입니다: ${unknown.slice(0, 5).join(', ')}` });
  const r = registry.setGroupWriters(req.params.name, raw);
  if (!r.ok) return res.status(groupStatus(r)).json(r);
  const txt = (l) => (l.length ? l.join(', ') : '제한 없음');
  logAudit({ user: req.user?.username, action: 'focus-mon.group.acl', target: r.group, detail: `${txt(r.before || [])} → ${txt(r.writers)}`.slice(0, 600), ip: req.ip });
  res.json({ ok: true, group: r.group, writers: r.writers });
});
/** 서버 옮기기 — ids 를 group 으로('' = 그룹 없음). 보이는(등록부) 서버만 — 데모 서버 · 없는 id 는 missing 으로 센다. */
api.post('/tools/focus-mon/targets/group', adminOnly, fullRwOnly, demoBlockWrite, (req, res) => {
  if (registryUnreadable(res)) return;
  const raw = Array.isArray(req.body?.ids) ? req.body.ids.map(String).slice(0, registry.MAX_TARGETS) : [];
  if (!raw.length) return res.status(400).json({ ok: false, code: 'no-targets', reason: '옮길 서버가 없습니다.' });
  const r = registry.setTargetsGroup(raw, typeof req.body?.group === 'string' ? req.body.group : '', { gate: aclGate(req) });
  if (!r.ok) return res.status(groupStatus(r)).json(r);
  if (r.moved) logAudit({ user: req.user?.username, action: 'focus-mon.group.move', target: r.group || '그룹 없음', detail: `서버 ${r.moved}대`, ip: req.ip });
  res.json(r);
});

/** 연결 시험 — 대상마다 진행 중 1건 · TEST_MIN_MS 에 한 번(병렬로 보내 로그인 시도를 늘리지 못하게 — 반증 6번).
 * 일괄 시험(v2.978)도 이 문턱을 같이 쓴다. */
const TEST_MIN_MS = 10_000;
const testGate = new Map(); // targetId → { at, busy }

/**
 * CSV 미리보기(v2.978) — 아무것도 바꾸지 않는다. 줄마다 새로 · 갱신 · 그대로 · 오류. 화면은 이 결과로 표를 그리고, 적용은 본문을 다시 계획한다.
 * 쓰기와 같은 문을 둔다(등록부 주소 · 계정이 계획에 그대로 들어간다 — 조회 범위만 있는 계정에 주지 않는다).
 */
api.post('/tools/focus-mon/targets/import/preview', adminOnly, fullRwOnly, csvPerm, demoBlockWrite, textFields('text'), (req, res) => {
  if (registryUnreadable(res)) return;
  const r = registry.planCsv(String(req.body?.text ?? ''), { agents: knownAgentNames(), corps: corpResolver().list });
  if (!r.ok) return res.status(400).json(r);
  res.json(r);
});

/**
 * CSV 적용 — mode 'valid'(맞는 줄만) | 'all'(오류가 있으면 하나도 넣지 않는다 · 예전 동작이자 mode 를 안 보낸 호출의 기본) ·
 * update true 면 같은 IP · 포트의 기존 대상을 갱신(기본 false — 예전 호출은 추가만). 넣거나 바꾼 대상 id 를 돌려준다(화면이 일괄 시험에 쓴다).
 */
api.post('/tools/focus-mon/targets/import', adminOnly, fullRwOnly, csvPerm, demoBlockWrite, textFields('text'), (req, res) => {
  if (registryUnreadable(res)) return;
  const b = req.body || {};
  const before = new Map(registry.listTargets().map((t) => [t.id, t]));   // 29회차 F3: 접속처가 바뀐 대상의 예전 담당 노드(깨우기)
  const r = registry.applyCsv(String(b.text ?? ''), { agents: knownAgentNames(), by: req.user?.username, mode: b.mode === 'valid' ? 'valid' : 'all', update: b.update === true, corps: corpResolver().list, gate: aclGate(req) });
  if (!r.ok) return res.status(r.status === 403 ? 403 : r.code === 'registry-unreadable' ? 503 : 400).json(r);
  // 29회차 F3(재현): PUT 수정만 예전 접속처의 상태 · 시험 결과 · 부하 창을 지웠다 — CSV 갱신도 같은 함수(targetEndpointChanged)를 부른다.
  targetsEndpointChanged((r.moved || []).map((id) => [before.get(id) || null, registry.getTarget(id)]));
  for (const id of r.moved || []) { auditForgetReadiness(id); benchForgetReadiness(id); } // v3.11.0 디스크 점검 — 접속처가 바뀐 대상의 작업 · 준비 상태(반증 F7)
  logAudit({ user: req.user?.username, action: 'focus-mon.target.import', target: 'focus-mon', detail: `새로 ${r.added}대 · 갱신 ${r.updated}대 · 그대로 ${r.same}대 · 건너뜀 ${r.skipped}줄${r.moved.length ? ` · 접속처 바뀜 ${r.moved.length}대` : ''}`, ip: req.ip });
  res.json(r);
});

/** 등록부 내보내기(다시 가져올 수 있는 모양) · template=1 이면 머리글 + 예시 한 줄. 비밀 칸은 애초에 없다. */
api.get('/tools/focus-mon/targets/export.csv', adminOnly, fullScopeOnly, csvPerm, (req, res) => {
  if (registryUnreadable(res)) return;
  const template = req.query.template === '1';
  const lock = template ? { ok: true, release: () => {} } : acquireExport('focus-mon-targets', req);
  if (!lock.ok) return res.status(lock.status).json(lock.body);
  try {
    const demo = isDemoGuest(req.user);
    const list = template ? [] : allTargets().filter((t) => (demo ? t.demo : !t.demo));
    const cr = corpResolver();
    const rows = template ? registry.csvTemplateRows() : registry.exportRows(list, { corpName: (id) => cr.name(id) });
    if (!template) logAudit({ user: req.user?.username, action: 'focus-mon.target.export', target: 'focus-mon', detail: `${list.length}대`, ip: req.ip });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${template ? 'focus-mon-targets-template' : 'focus-mon-targets'}.csv"`);
    res.send(CSV_BOM + rows.map((r) => csvLine(r)).join('\n') + '\n');
  } finally { lock.release?.(); }
});

/**
 * 일괄 연결 시험(v2.978) — ids(최대 등록 상한). 작업은 노드에 하나 · 대상마다 시험 문턱을 지킨다 · 진행률은 메인 GET 의 bulkTest.
 * 시험은 등록부의 대상만(요청 본문의 주소로 즉석 접속하지 않는다).
 */
api.post('/tools/focus-mon/targets/test-bulk', adminOnly, fullRwOnly, demoBlockWrite, (req, res) => {
  if (registryUnreadable(res)) return;
  const vis = visibleById(req);
  const raw = Array.isArray(req.body?.ids) ? req.body.ids.map(String).slice(0, registry.MAX_TARGETS) : [];
  const ids = [...new Set(raw)].filter((id) => vis.has(id));
  if (!ids.length) return res.status(400).json({ ok: false, code: 'no-targets', reason: '시험할 대상이 없습니다.' });
  if (aclDenied(req, res, ids.map((id) => vis.get(id)))) return;   // v3.83.0 그룹별 쓰기 권한
  const nowT = Date.now();
  const r = startBulk({
    targets: ids.map((id) => vis.get(id)), by: req.user?.username || '', testOf: store.testOf, now: nowT,
    peek: (id) => { const g = testGate.get(id); return !(g && (g.busy || Date.now() - g.at < TEST_MIN_MS)); },
    gate: (id) => { const n = Date.now(); const g = testGate.get(id); if (g && (g.busy || n - g.at < TEST_MIN_MS)) return false; testGate.set(id, { at: n, busy: true }); return true; },
    release: (id) => { const g = testGate.get(id); testGate.set(id, { at: g?.at || Date.now(), busy: false }); },
    testLocal: (t) => localRunner.test(t),
    putResult: (id, result) => store.putTestResult(id, { ...result, via: 'central' }),
    queueEdge: (t) => store.requestEdgeTest(t.id, t.agent, nowT),
    wake: (agent) => { wakeEdge(agent).catch(() => {}); },
  });
  if (!r.ok) return res.status(409).json(r);
  logAudit({ user: req.user?.username, action: 'focus-mon.target.test-bulk', target: 'focus-mon', detail: `${r.job.total}대(중앙 ${r.job.central} · 엣지 ${r.job.edges}곳 · 건너뜀 ${r.job.skipped})`, ip: req.ip });
  res.json(r);
});

/** 노드 옮기기(v2.978) — from 노드(빈 문자열 = 중앙)의 대상(ids 를 주면 그중 from 에 속한 것만)을 to 노드로. 받는 엣지는 한 번 깨운다(키를 만들게). */
api.post('/tools/focus-mon/targets/move', adminOnly, fullRwOnly, demoBlockWrite, textFields('from', 'to'), (req, res) => {
  if (registryUnreadable(res)) return;
  const b = req.body || {};
  const agents = knownAgentNames();
  const before = new Map(registry.listTargets().map((t) => [t.id, t]));   // 29회차 F3: 예전 담당 노드(저장된 글자 그대로 — 깨우기)
  const r = registry.moveTargets({ from: String(b.from ?? ''), to: String(b.to ?? ''), ids: Array.isArray(b.ids) ? b.ids : null }, { agents, gate: aclGate(req) });
  if (!r.ok) return res.status(r.status === 403 ? 403 : r.code === 'registry-unreadable' ? 503 : 400).json(r);
  // 29회차 F3(재현): 담당 노드가 바뀌면 예전 노드의 상태 · 시험 결과가 새 노드의 것처럼 남았다 — PUT 과 같은 함수(예전 · 새 엣지 깨우기 포함).
  targetsEndpointChanged((r.moved || []).map((id) => [before.get(id) || null, registry.getTarget(id)]));
  for (const id of r.moved || []) { auditForgetReadiness(id); benchForgetReadiness(id); } // v3.11.0 디스크 점검 — 담당 노드가 바뀐 대상의 작업 · 준비 상태(반증 F7 — 옛 노드로 고정된 작업은 아무에게도 배달되지 않는다)
  if (r.moved.length) {
    logAudit({ user: req.user?.username, action: 'focus-mon.target.move', target: 'focus-mon', detail: `${String(b.from || '') || '중앙'} → ${String(b.to || '') || '중앙'} · ${r.moved.length}대${r.skipped ? ` · 겹쳐 건너뜀 ${r.skipped}대` : ''}`, ip: req.ip });
    // 받는 엣지 깨우기는 targetsEndpointChanged 가 한다(예전 · 새 엣지마다 한 번 — 29회차 F3)
  }
  res.json(r);
});

/** 엣지 다시 깨우기(v2.978 엣지 연결 진단) — 직접 닿는지 · 걸린 시간 · 옛 판인지. 등록된 엣지 이름만 · 엣지마다 10초에 한 번. */
const wakeGate = new Map(); // agentLower → at
api.post('/tools/focus-mon/edges/:agent/wake', adminOnly, fullRwOnly, demoBlockWrite, async (req, res) => {
  const want = String(req.params.agent || '').toLowerCase();
  const agent = knownAgentNames().find((a) => a.toLowerCase() === want);
  if (!agent) return res.status(404).json({ ok: false, code: 'not-found', reason: '등록된 엣지(수집 서버) 이름이 아닙니다.' });
  const nowT = Date.now();
  if (nowT - (wakeGate.get(want) || 0) < TEST_MIN_MS) return res.status(429).json({ ok: false, code: 'too-soon', reason: `같은 엣지는 ${TEST_MIN_MS / 1000}초에 한 번만 깨웁니다.` });
  wakeGate.set(want, nowT);
  if (wakeGate.size > 1000) wakeGate.delete(wakeGate.keys().next().value);
  logAudit({ user: req.user?.username, action: 'focus-mon.edge.wake', target: agent, ip: req.ip });
  const r = await wakeEdge(agent, { by: 'manual' });
  res.json({ ok: true, agent, wake: store.edgeWakeOf(agent) || { ...r, at: nowT } });
});

/** 연결 시험 — 대상마다 진행 중 1건 · TEST_MIN_MS 에 한 번(TEST_MIN_MS · testGate 는 위 — 일괄 시험과 같은 문턱). */
api.post('/tools/focus-mon/targets/:id/test', adminOnly, fullRwOnly, demoBlockWrite, async (req, res) => {
  if (registryUnreadable(res)) return;   // 전체 점검 29회차 F7: 등록부 손상이면 '없는 대상'(404)이 아니라 503(메인 GET 과 같은 문)
  const t = visibleById(req).get(String(req.params.id));
  if (!t) return res.status(404).json({ ok: false, code: 'not-found', reason: '없는 대상입니다.' });
  if (aclDenied(req, res, [t])) return;   // v3.83.0 그룹별 쓰기 권한
  const g = testGate.get(t.id);
  const nowT = Date.now();
  if (g && (g.busy || nowT - g.at < TEST_MIN_MS)) return res.status(429).json({ ok: false, code: 'too-soon', reason: `같은 대상은 ${TEST_MIN_MS / 1000}초에 한 번만 시험합니다${g.busy ? '(앞 시험이 아직 진행 중)' : ''}.` });
  testGate.set(t.id, { at: nowT, busy: true });
  if (testGate.size > 1000) for (const k of [...testGate.keys()].slice(0, 500)) if (!testGate.get(k).busy) testGate.delete(k);
  logAudit({ user: req.user?.username, action: 'focus-mon.target.test', target: t.name, detail: `${t.host}:${t.port} @ ${t.agent || '중앙'}`, ip: req.ip });
  try {
    if (t.agent && !t.demo) {
      store.requestEdgeTest(t.id, t.agent);
      wakeEdge(t.agent).catch(() => {});
      return res.json({ ok: true, queued: true, via: 'edge' });
    }
    const result = await localRunner.test(t);
    store.putTestResult(t.id, { ...result, via: 'central' });
    res.json({ ok: true, queued: false, result });
  } finally { testGate.set(t.id, { at: nowT, busy: false }); }
});

/**
 * 다시 연결 — 인증 정지를 지우고 **한 번** 시도한다(대상마다 60초에 한 번 — 검사는 러너가 먼저 한다).
 *  · 수집 중이면 그 수집기가 다시 붙는다. 수집 중이 아니면(시험만 한 서버) 정지를 지운 뒤 연결 시험 한 번(v2.978 — 예전에는 정지만 지우고
 *    아무것도 하지 않아 사용자가 '시험' 을 다시 눌러야 했고, 엣지 서버는 정지조차 풀리지 않았다).
 *  · 시험은 시험 문턱(10초 · 진행 중 1건)을 같이 쓴다 — 문턱에 걸리면 정지만 풀고 시험은 건너뛴다.
 */
/**
 * 엣지 대상의 ‘다시 연결’ 문(v3.122.1) — 대상 id → 마지막으로 그 엣지에 보낸 시각.
 * 예전에는 엣지 대상에 60초 검사가 없어(중앙 대상은 러너가 429 로 알린다) 두 번째 요청이 엣지까지 갔고, 엣지 러너의 60초 문에 걸려 **소리 없이** 버려졌다 —
 * 화면은 ‘정지를 풀고 한 번 시험합니다’ 라고 했지만 정지는 그대로였고 이어 온 시험은 ‘거부로 멈춤’ 만 돌려줬다(사용자 보고 2026-12-23 · 실제 sshd 로 재현).
 * 이제 중앙 대상과 같은 답(429 too-soon · 남은 시간)을 여기서 준다. 엣지의 문은 **엣지가 실행한 시각** 기준이라 이 문(보낸 시각)과 어긋날 수 있다
 * (깨우기가 닿지 않는 엣지는 쉬는 주기만큼 늦게 받는다) — 그 틈은 엣지 워커가 버리지 않고 미뤘다가 한다(agent/focusMonWorker.js retryWait).
 * 메모리만(재시작하면 비지만 엣지 러너의 문이 로그인 시도 수를 지킨다).
 * 열쇠는 **대상 + 접속처(주소 · 포트 · 계정)** — 계정 · 주소를 고친 직후의 클릭을 예전 접속처의 문으로 막지 않는다(반증 F4 — 재현: 고친 뒤 50초 동안 다시 연결할 길이 없었다).
 * 담당 노드만 옮긴 것은 같은 계정이라 그대로 막는다(같은 계정에 60초 안 두 번 시도하지 않게).
 */
const edgeRetryGate = new Map();
const edgeRetryKey = (t) => `${t.id}|${t.host}|${t.port}|${t.username}`;
api.post('/tools/focus-mon/targets/:id/retry', adminOnly, fullRwOnly, demoBlockWrite, async (req, res) => {
  if (registryUnreadable(res)) return;   // 29회차 F7
  const t = visibleById(req).get(String(req.params.id));
  if (!t) return res.status(404).json({ ok: false, code: 'not-found', reason: '없는 대상입니다.' });
  if (aclDenied(req, res, [t])) return;   // v3.83.0 그룹별 쓰기 권한
  // 감사 기록은 판정 뒤에 — 60초 문에 걸려 하지 않은 클릭을 ‘다시 연결함’ 과 같은 줄로 남기지 않는다(반증 F4)
  //   거절은 결과 칸에(result 'denied' · 429 — 작업 기록 화면이 ‘거부 — 요청 제한’ 으로 보인다)
  const audit = (detail, denied = false) => logAudit({ user: req.user?.username, action: 'focus-mon.target.retry', target: t.name, ...(detail ? { detail } : {}), ...(denied ? { result: 'denied', status: '429' } : {}), ip: req.ip });
  const nowT = Date.now();
  const g = testGate.get(t.id);
  const gateOpen = !(g && (g.busy || nowT - g.at < TEST_MIN_MS));
  if (t.agent && !t.demo) {
    const gk = edgeRetryKey(t);
    const lastEdge = edgeRetryGate.get(gk);
    // 양쪽 비교(러너의 문과 같은 공용 판정) — 벽시계가 뒤로 가면 문을 연다(한쪽 비교는 역행한 만큼 429 였다)
    if (lastEdge != null && inRetryWindow(nowT, lastEdge + RETRY_MIN_MS, RETRY_MIN_MS)) { audit('60초 문 — 하지 않음', true); return res.status(429).json(retryTooSoon(lastEdge + RETRY_MIN_MS - nowT)); }
    edgeRetryGate.set(gk, nowT);
    if (edgeRetryGate.size > 1000) for (const [k, at] of edgeRetryGate) if (!inRetryWindow(nowT, at + RETRY_MIN_MS, RETRY_MIN_MS)) edgeRetryGate.delete(k);
    audit(`엣지 ${t.agent}`);
    store.requestEdgeRetry(t.id, t.agent);
    if (gateOpen) { testGate.set(t.id, { at: nowT, busy: false }); store.requestEdgeTest(t.id, t.agent, nowT); }
    wakeEdge(t.agent).catch(() => {});
    return res.json({ ok: true, via: 'edge', test: gateOpen });
  }
  const r = localRunner.retry(t.id, t);
  if (!r.ok && r.code === 'too-soon') { audit('60초 문 — 하지 않음', true); return res.status(429).json(r); }
  audit('');
  if (r.running || !gateOpen) return res.json({ ok: true, via: 'central', running: !!r.running, test: false });
  testGate.set(t.id, { at: nowT, busy: true });
  try {
    const result = await localRunner.test(t);
    store.putTestResult(t.id, { ...result, via: 'central' });
    return res.json({ ok: true, via: 'central', running: false, test: true, result });
  } finally { testGate.set(t.id, { at: nowT, busy: false }); }
});

/** 이 노드(중앙)의 키 만들기 — 있으면 아무것도 하지 않는다. 엣지 키는 그 엣지에 대상이 생기면 엣지가 만든다. */
api.post('/tools/focus-mon/key', adminOnly, fullRwOnly, demoBlockWrite, (req, res) => {
  try {
    const r = focusKeys.ensureKey();
    if (r.created) logAudit({ user: req.user?.username, action: 'focus-mon.key.create', target: 'central', detail: `${r.info?.type || ''} ${r.info?.fingerprint || ''}`, ip: req.ip });
    res.json({ ok: !r.reason, created: !!r.created, key: focusKeys.publicKeyView(), ...(r.reason ? { reason: r.reason } : {}) });
  } catch (e) { res.status(500).json({ ok: false, reason: `키를 만들지 못했습니다(${String(e?.message || e).slice(0, 160)})` }); }
});

api.put('/tools/focus-mon/settings', adminOnly, fullRwOnly, demoBlockWrite, (req, res) => {
  if (registryUnreadable(res)) return;
  const r = registry.saveSettings(req.body || {});
  if (!r.ok) return res.status(503).json(r);
  logAudit({ user: req.user?.username, action: 'focus-mon.settings', target: 'focus-mon', detail: r.changed.length ? `바뀐 항목: ${r.changed.join(', ')}` : '변경 없음', ip: req.ip });
  res.json(r);
});

/* ── 수집 ─────────────────────────────────────────────────────────────────── */

api.post('/tools/focus-mon/sessions', adminOnly, fullRwOnly, demoBlockWrite, textFields('interval'), (req, res) => {
  if (registryUnreadable(res)) return;   // 29회차 F7
  const b = req.body || {};
  const vis = visibleById(req);
  const ids = (Array.isArray(b.targets) ? b.targets : []).map(String).slice(0, PICK_MAX);
  const unknown = ids.filter((id) => !vis.has(id));
  if (unknown.length) return res.status(404).json({ ok: false, code: 'not-found', reason: `없는 대상이 ${unknown.length}대 있습니다.` });
  const disabled = ids.filter((id) => vis.get(id).enabled === false);
  if (disabled.length) return res.status(400).json({ ok: false, code: 'disabled', reason: `꺼 둔 대상이 ${disabled.length}대 있습니다.` });
  if (aclDenied(req, res, ids.map((id) => vis.get(id)))) return;   // v3.83.0 그룹별 쓰기 권한
  const mode = b.mode === 'record' ? 'record' : 'watch';
  const interval = INTERVALS.includes(Number(b.interval)) ? Number(b.interval) : DEFAULT_INTERVAL;
  const r = startCollection({ targets: ids, interval, mode, by: req.user?.username || '' });
  if (!r.ok) return res.status(409).json(r);
  const started = r.session.targets;
  logAudit({ user: req.user?.username, action: 'focus-mon.start', target: r.session.id, detail: `${mode === 'record' ? '계속 수집' : '잠깐 보기'} · ${interval}초 · ${started.length}대: ${started.map((id) => vis.get(id)?.name || id).join(', ').slice(0, 600)}${r.skipped?.length ? ` · 이미 수집 중이라 뺌 ${r.skipped.length}대` : ''}${r.moved?.length ? ` · 잠깐 보기에서 넘겨받음 ${r.moved.length}대` : ''}`, ip: req.ip });
  res.json(r);
});

/**
 * 진행 중인 수집에 서버 더하기(v2.979 — 사용자 '기존 모니터링 돌고 있는데 추가하면 잘 안 돼' · 중복 방지). 이미 다른 수집에 있는 서버는 뺀다(store.planJoin).
 * 수집 시작과 같은 문(관리자 · 조회 · 쓰기 전체 범위 · 데모 차단) · 보이는 대상만 · 꺼 둔 대상은 거절.
 */
api.post('/tools/focus-mon/sessions/:id/targets', adminOnly, fullRwOnly, demoBlockWrite, (req, res) => {
  if (registryUnreadable(res)) return;   // 29회차 F7
  const vis = visibleById(req);
  const ids = (Array.isArray(req.body?.targets) ? req.body.targets : []).map(String).slice(0, PICK_MAX);
  const unknown = ids.filter((id) => !vis.has(id));
  if (unknown.length) return res.status(404).json({ ok: false, code: 'not-found', reason: `없는 대상이 ${unknown.length}대 있습니다.` });
  const disabled = ids.filter((id) => vis.get(id).enabled === false);
  if (disabled.length) return res.status(400).json({ ok: false, code: 'disabled', reason: `꺼 둔 대상이 ${disabled.length}대 있습니다.` });
  if (aclDenied(req, res, ids.map((id) => vis.get(id)))) return;   // v3.83.0 그룹별 쓰기 권한
  const r = addToCollection(req.params.id, ids);
  if (!r.ok) return res.status(r.code === 'not-found' ? 404 : 409).json(r);
  logAudit({ user: req.user?.username, action: 'focus-mon.add', target: r.session.id, detail: `${r.added.length}대 더함: ${r.added.map((id) => vis.get(id)?.name || id).join(', ').slice(0, 600)}${r.skipped.length ? ` · 이미 수집 중이라 뺌 ${r.skipped.length}대` : ''}`, ip: req.ip });
  res.json(r);
});

/** 수집에서 서버 하나 빼기(서버별 ‘수집 종료’ · v2.979) — 마지막 서버면 그 수집이 끝난다. */
api.delete('/tools/focus-mon/sessions/:id/targets/:tid', adminOnly, fullRwOnly, demoBlockWrite, (req, res) => {
  // 30회차 B: 수집에서 빼기는 등록부가 아니라 수집 정의(세션 파일)에 기대므로 등록부 손상 중에도 연다(수집 전체 종료와 같게 — 멈추는 쪽 조작).
  //   보이는 대상 확인은 등록부를 읽을 때만 한다(손상 중에는 그 수집에 든 서버인지를 removeFromCollection 이 본다).
  const unreadable = !!registry.registryLoadError();
  const vis = unreadable ? null : visibleById(req);
  const tid = String(req.params.tid);
  if (vis && !vis.has(tid)) return res.status(404).json({ ok: false, code: 'not-found', reason: '없는 대상입니다.' });
  // v3.83.0 그룹별 쓰기 권한 — 등록부를 읽을 때만(손상 중에는 그룹을 모른다 · 멈추는 쪽 조작은 예전처럼 연다 — 문서의 타협)
  if (vis && aclDenied(req, res, [vis.get(tid)])) return;
  const r = removeFromCollection(req.params.id, tid);
  if (!r.ok) return res.status(r.code === 'not-found' ? 404 : 409).json(r);
  logAudit({ user: req.user?.username, action: 'focus-mon.remove-target', target: r.session.id, detail: `${vis?.get(tid)?.name || tid}${r.ended ? ' · 마지막 서버라 수집이 끝남' : ''}${unreadable ? ' · 등록부 손상 중' : ''}`, ip: req.ip });
  res.json(r);
});

api.post('/tools/focus-mon/sessions/:id/extend', adminOnly, fullRwOnly, demoBlockWrite, (req, res) => {
  if (registryUnreadable(res)) return;   // 반증 acl-4: 연장은 멈추는 쪽 조작이 아니다 — 등록부를 못 읽으면(그룹을 모르면) 다른 쓰기처럼 503
  if (sessionAclDenied(req, res)) return;   // v3.83.0 그룹별 쓰기 권한
  const r = store.extendSession(req.params.id);
  if (!r.ok) return res.status(r.code === 'not-found' ? 404 : 409).json(r);
  logAudit({ user: req.user?.username, action: 'focus-mon.extend', target: r.session.id, ip: req.ip });
  res.json(r);
});

api.delete('/tools/focus-mon/sessions/:id', adminOnly, fullRwOnly, demoBlockWrite, (req, res) => {
  if (sessionAclDenied(req, res)) return;   // v3.83.0 그룹별 쓰기 권한
  const r = stopCollection(req.params.id, 'stopped');
  if (!r.ok) return res.status(404).json(r);
  logAudit({ user: req.user?.username, action: 'focus-mon.stop', target: r.session.id, ip: req.ip });
  res.json(r);
});

/* ── 조회 ─────────────────────────────────────────────────────────────────── */

/**
 * 화면 데이터. view = overview | compare | server | iostat. 최근 구간이면 ‘보는 화면’ 심박을 남긴다.
 * v3.13.0(⑭): 개요 · 비교 · 서버 상세는 긴 구간(1시간 ~ 30일 — `Q.LONG_WINDOWS`)도 받는다 — 개요 · 비교는 1시간부터 요약 표, 서버 상세는 6시간부터(1시간은 원본).
 *   긴 구간의 표는 끝 순간만(구간 평균 없음) · 겹쳐 보기 cmp = 1d | 7d · 서버 상세에는 그 구간의 사건(번호 · 자동 + 직접)을 싣는다. iostat 비교는 원본 구간(30분 이하)만.
 */
const CMP_CHOICES = Object.freeze(['1d', '7d']);
api.get('/tools/focus-mon/data', adminOnly, fullScopeOnly, async (req, res) => {
  if (registryUnreadable(res)) return;   // 29회차 F7
  const view = String(req.query.view || 'overview');
  const w = Q.normWindow({ win: req.query.win, end: req.query.end }, Date.now(), { long: view !== 'iostat' });
  const { ids, missing } = pickIds(req, view === 'server' ? 1 : PICK_MAX);
  if (!ids.length) return res.status(404).json({ ok: false, code: 'not-found', reason: '볼 대상이 없습니다(없는 대상이거나 고르지 않았습니다).' });
  if (!w.past) store.touchView(ids);
  const base = { ok: true, view, win: w.win, from: w.from, to: w.to, past: w.past, missing, now: Date.now(), longWin: w.long };
  const cmp = CMP_CHOICES.includes(String(req.query.cmp)) ? String(req.query.cmp) : '';
  if (view === 'overview') return res.json({ ...base, ...(w.long ? await L.longOverview(ids, w) : await Q.overview(ids, w)) });
  if (view === 'compare') {
    const metric = COMPARE_METRICS.includes(String(req.query.metric)) ? String(req.query.metric) : 'cpu';
    const opt = { metric, item: String(req.query.item || ''), scope: String(req.query.scope || 'all').slice(0, 220) };
    return res.json({ ...base, metric, ...(w.long ? await L.longCompare(ids, w, opt) : await Q.compare(ids, w, opt)) });
  }
  if (view === 'server') {
    const dev = String(req.query.dev || '');
    const r = w.win > 60 ? await L.longServer(ids[0], w, { dev, cmp }) : await Q.serverDetail(ids[0], w, { at: !w.long && req.query.at === 'avg' ? 'avg' : 'end', dev, cmp });
    const ev = await eventsFor(ids[0], w.from, w.to);
    // 반증 F3: 데모 계정에는 사람 이름 · 직접 적은 글을 싣지 않는다(목 모드에서 관리자가 데모 서버에 적은 운영 메모 · 시작한 계정 — 수집 목록의 demoMask 와 같은 규약)
    const events = isDemoGuest(req.user) ? ev.events.filter((e) => !e.user).map((e, i) => ({ ...e, n: i + 1, by: '' })) : ev.events;
    return res.json({ ...base, ...r, cmp: cmp || null, spans: await benchSpans([ids[0]], w.from, w.to), events, eventsPartial: ev.partial, eventsCut: ev.cut || 0 });
  }
  if (view === 'iostat') {
    const pins = String(req.query.pins || '').split(',').filter(Boolean).slice(0, 4);
    return res.json({ ...base, ...(await Q.iostatCompare(ids, w, { at: req.query.at === 'avg' ? 'avg' : 'end', scope: req.query.scope === 'all' ? 'all' : 'phys', col: String(req.query.col || 'wAwait'), pins })) });
  }
  return res.status(400).json({ ok: false, code: 'bad-view', reason: '모르는 보기입니다.' });
});

/**
 * ‘무엇이 가장 변했나’(v3.13.0 ⑭ — 컨펌 ⑤): 고른 구간 vs 앞 4배 구간 — 서버 × 지표 점수 순 상위. 조회와 같은 문 · 보이는 대상만 · 단추로만 묻는다(화면 폴링 없음).
 */
api.get('/tools/focus-mon/changes', adminOnly, fullScopeOnly, async (req, res) => {
  if (registryUnreadable(res)) return;   // 29회차 F7
  const w = Q.normWindow({ win: req.query.win, end: req.query.end }, Date.now(), { long: true });
  const { ids, missing, vis } = pickIds(req);
  if (!ids.length) return res.status(404).json({ ok: false, code: 'not-found', reason: '볼 대상이 없습니다(없는 대상이거나 고르지 않았습니다).' });
  const r = await biggestChanges(ids.map((id) => ({ id, name: vis.get(id)?.name || id })), w);
  // 반증 F7: 앞 구간(4배)이 보관 기간 밖이면 견줄 수 없다 — 빈 결과를 '변한 것 없음' 으로 읽지 않게 밝힌다
  const keepFrom = Date.now() - registry.getSettings().retentionDays * 86_400_000;
  res.json({ ok: true, win: w.win, from: w.from, to: w.to, past: w.past, missing, ...r, aBeyond: r.a.to <= keepFrom, aPartly: r.a.from < keepFrom && r.a.to > keepFrom });
});

/**
 * 사건 직접 적기(v3.13.0 ⑭ — 컨펌 ⑥ '관리자 · 전체 쓰기 범위 · 30일 · 감사'). 대상 서버 하나 + 범위(이 서버 · 그 그룹 · 그 수집) — 적는 때 서버들로 펴서 같은 id 로.
 * 수집 시작과 같은 문(관리자 · 조회 · 쓰기 전체 범위 · 데모 차단) · 등록부를 못 읽으면 503 · 보이는 대상만.
 */
api.post('/tools/focus-mon/events', adminOnly, fullRwOnly, demoBlockWrite, textFields('target'), async (req, res) => {
  if (registryUnreadable(res)) return;
  const vis = visibleTargets(req);
  const target = vis.find((t) => t.id === String(req.body?.target ?? ''));
  if (!target) return res.status(404).json({ ok: false, code: 'not-found', reason: '없는 대상입니다.' });
  const plan = planUserEvent({ target, all: vis, scope: String(req.body?.scope ?? 'server'), text: req.body?.text, at: req.body?.at, by: req.user?.username || '' });
  if (!plan.ok) return res.status(400).json(plan);
  { const byId = new Map(vis.map((t) => [t.id, t])); if (aclDenied(req, res, plan.targets.map((id) => byId.get(String(id))))) return; }   // v3.83.0 그룹별 쓰기 권한 — 적히는 서버 모두
  const w = await writeUserEvent(plan);
  if (!w?.ok) return res.status(503).json({ ok: false, code: 'db', reason: '사건을 저장하지 못했습니다(기록 DB 를 열지 못했습니다).' });
  const scopeText = plan.scope === 'group' ? `그룹 ${target.group}` : plan.scope === 'session' ? '그 수집 전체' : '이 서버';
  logAudit({ user: req.user?.username, action: 'focus-mon.event-add', target: plan.id, detail: `${target.name} · ${scopeText}(${plan.targets.length}대) · ${new Date(plan.at).toISOString()} · ${plan.text.slice(0, 200)}`, ip: req.ip });
  res.json({ ok: true, id: plan.id, targets: plan.targets.length, at: plan.at });
});

/** 직접 적은 사건 지우기 — 같은 문 · 직접 적은 것만(자동 사건은 지우지 않는다) · 그 id 의 서버 줄 전부. */
api.delete('/tools/focus-mon/events/:id', adminOnly, fullRwOnly, demoBlockWrite, async (req, res) => {
  if (registryUnreadable(res)) return; // 반증 F10 — 적기와 같은 문(등록부를 못 읽으면 '없는 사건' 이라고 말하지 않는다)
  const id = String(req.params.id || '');
  if (!/^ev-[0-9a-f]{12}$/.test(id)) return res.status(404).json({ ok: false, code: 'not-found', reason: '없는 사건입니다.' });
  const rows = await db.eventById(id);
  if (rows == null) return res.status(503).json({ ok: false, code: 'db', reason: '기록 DB 를 열지 못했습니다.' });
  const vis = visibleById(req);
  if (!rows.length || rows.some((r) => r.kind !== 'user') || !rows.some((r) => vis.has(r.target))) return res.status(404).json({ ok: false, code: 'not-found', reason: '없는 사건이거나 직접 적은 사건이 아닙니다.' });
  if (aclDenied(req, res, rows.map((r) => vis.get(r.target)))) return;   // v3.83.0 그룹별 쓰기 권한 — 그 사건이 적힌 서버 모두(등록부에서 빠진 서버는 그룹이 없다)
  const n = await db.deleteUserEvent(id);
  if (n == null) return res.status(503).json({ ok: false, code: 'db', reason: '기록 DB 를 열지 못했습니다.' });
  logAudit({ user: req.user?.username, action: 'focus-mon.event-delete', target: id, detail: `${rows.length}대 · 적은 사람 ${rows[0].by || '—'} · ${String(rows[0].text).slice(0, 200)}`, ip: req.ip });
  res.json({ ok: true, id, removed: n });
});

/**
 * v2.983 수집 부하 — 대상 서버마다 수집 CPU(원격 셸 + 끝난 자식) · sshd · 세 묶음 · 보내는 양 · 메모리, 노드마다 포탈 프로세스 CPU · 그중 집중 모니터링 해석 ·
 * 메모리 · 이벤트 루프 지연 p99 · 받은 양 · 중앙으로 · DB 쓰기. 최근 구간이면 대상마다 최신 30초 창(2분 넘으면 '오래됨' — 값을 싣지 않고 ageS 만), 과거 구간이면 DB(분당 한 줄) 평균.
 * 조회와 같은 문(admin + 전체 범위) · 보이는 대상만 · 데모 계정에는 엣지 노드를 싣지 않는다.
 */
const LOAD_LIVE_MAX_MS = 120_000;
api.get('/tools/focus-mon/load', adminOnly, fullScopeOnly, async (req, res) => {
  if (registryUnreadable(res)) return;
  const w = Q.normWindow({ win: req.query.win, end: req.query.end });
  const now = Date.now();
  const settings = registry.getSettings();
  const demoUser = isDemoGuest(req.user);
  const vis = visibleTargets(req);
  const sessOf = new Map(); for (const s of store.listSessions(now)) for (const id of s.targets) if (!sessOf.has(id)) sessOf.set(id, s);
  const loads = new Map(); const nodeVals = new Map(); const stale = new Map();
  let dbOk = true;
  if (w.past) {
    const fm = Math.floor(w.from / 60_000); const tm = Math.floor(w.to / 60_000);
    const [lr, nr] = await Promise.all([db.readLoads(fm, tm, Math.max(5000, (tm - fm + 1) * PICK_MAX)), db.readNodeLoads(fm, tm)]);
    if (lr == null || nr == null) dbOk = false;
    const byT = new Map(); for (const r of lr || []) { const a = byT.get(r.target) || []; a.push(r.v); byT.set(r.target, a); }
    for (const [id, list] of byT) loads.set(id, averageLoads(list));
    const byN = new Map(); for (const r of nr || []) { const a = byN.get(r.node) || []; a.push(r.v); byN.set(r.node, a); }
    for (const [k, list] of byN) nodeVals.set(k, averageNodes(list));
  } else {
    // 반증 F4: 최근 구간에는 **수집 중이거나 2분 안에 창이 온** 서버만 — 끝난 수집의 묵은 창은 싣지 않는다('오래됨 · 값 없음' 으로 쌓이지 않게).
    //   '오래됨' 은 수집 중인데 새 창이 2분 넘게 없는 서버만(그 서버는 값 없음으로 따로 센다).
    for (const t of vis) {
      const l = store.loadOf(t.id);
      if (l && now - l.at <= LOAD_LIVE_MAX_MS) loads.set(t.id, l);
      else if (l && sessOf.has(t.id)) stale.set(t.id, Math.round((now - l.at) / 1000));
    }
    for (const x of store.nodeLoads()) if (now - x.at <= LOAD_LIVE_MAX_MS) nodeVals.set(x.node, x);
  }
  const est = (l) => (l ? {
    byInterval: Object.fromEntries(INTERVALS.map((i) => [i, estimateLoad(l, { interval: i, procEvery: l.procEvery ?? settings.procEvery })])),
    byProcEvery: Object.fromEntries(PROC_EVERY_CHOICES.map((p) => [p, estimateLoad(l, { interval: l.interval, procEvery: p })])),
  } : null);
  // 반증 F7: 지난 구간은 그 구간에 기록이 있는 서버만 · 지금 수집 상태(방식)를 섞지 않는다
  const rows = vis.filter((t) => (w.past ? loads.has(t.id) : (sessOf.has(t.id) || loads.has(t.id)))).map((t) => {
    const l = loads.get(t.id) || null; const s = w.past ? null : sessOf.get(t.id);
    // agent = 담당 노드 표시(데모 서버는 표시용 엣지 이름 — 목 모드에서 실제로는 이 노드가 만든다 · 노드 표가 '데모' 라고 밝힌다)
    return { id: t.id, name: t.name, host: t.host, agent: t.agent || '', group: t.group || '', demo: !!t.demo,
      collecting: !!s, mode: s?.mode || null, interval: l?.interval ?? s?.interval ?? null, procEvery: l?.procEvery ?? settings.procEvery,
      load: l, staleS: stale.get(t.id) ?? null, judge: judgeLoad(l?.cpuPct, settings), est: est(l) };
  });
  // 보는 화면 심박 — **잠깐 보기 서버만**(이 탭만 열어 두어도 잠깐 보기가 '보는 화면 없음' 으로 끝나지 않게 · 2026-11-12 화면 확인).
  //   계속 수집은 남기지 않는다 — 남기면 쉬는 10초 주기가 2초로 올라가 재려는 부하 자체가 바뀐다(관찰이 값을 바꾼다).
  if (!w.past) store.touchView(rows.filter((r) => r.mode === 'watch').map((r) => r.id), now);
  // 노드 — 중앙 1 + 엣지(보이는 대상을 맡았거나 표본이 있는 엣지). 데모 계정에는 엣지를 싣지 않는다.
  const nodes = [{ node: '', kind: 'central', label: '중앙', servers: rows.filter((r) => !r.agent && r.collecting).length, load: nodeVals.get('') || null }];
  if (!demoUser) {
    const names = new Map();
    for (const a of knownAgentNames()) names.set(String(a).toLowerCase(), String(a));
    for (const r of rows) if (r.agent) names.set(r.agent.toLowerCase(), r.agent);
    for (const [k, name] of names) {
      const servers = rows.filter((r) => r.agent.toLowerCase() === k && r.collecting).length;
      let l = nodeVals.get(k) || null;
      const demoOnly = servers > 0 && rows.filter((r) => r.agent.toLowerCase() === k).every((r) => r.demo);
      if (!l && isMockMode() && demoOnly && !w.past) l = demoNodeLoad(name, servers, now); // 목 모드 표시용(실제 엣지 아님)
      if (!servers && !l) continue;
      nodes.push({ node: k, kind: 'edge', label: name, servers, demo: demoOnly, load: l });
    }
  }
  res.json({
    ok: true, live: !w.past, win: w.win, from: w.from, to: w.to, now, dbOk, mock: isMockMode(),
    settings: { loadWarnPct: settings.loadWarnPct, loadCritPct: settings.loadCritPct, procEvery: settings.procEvery, retentionDays: settings.retentionDays },
    ranges: { loadWarnPct: registry.SETTING_RANGES.loadWarnPct, loadCritPct: registry.SETTING_RANGES.loadCritPct },
    choices: { intervals: INTERVALS, procEvery: PROC_EVERY_CHOICES },
    targets: rows,
    nodes, totals: loadTotals(rows, nodes, settings), liveMaxS: LOAD_LIVE_MAX_MS / 1000,
    cadence: { windowSec: TOPO_EVERY_S, topoSec: TOPO_EVERY_S }, // 반증 F12 — 화면이 창 · 구성 주기 숫자를 박지 않게
  });
});

/** 프로세스 상위 30 — 서버별 · 통합 · 이름별 묶음. 사용자 이름은 관리자 판본만 원문. */
api.get('/tools/focus-mon/procs', adminOnly, fullScopeOnly, async (req, res) => {
  if (registryUnreadable(res)) return;   // 29회차 F7
  const w = Q.normWindow({ win: req.query.win, end: req.query.end });
  const { ids, missing } = pickIds(req);
  if (!ids.length) return res.status(404).json({ ok: false, code: 'not-found', reason: '볼 대상이 없습니다.' });
  if (!w.past) store.touchView(ids);
  const admin = isAdminDetailUser(req.user);
  const r = await Q.procs(ids, w, { at: req.query.at === 'avg' ? 'avg' : 'end', maskUser: admin ? (u) => u : (u) => maskedIdToken(u) });
  res.json({ ok: true, win: w.win, from: w.from, to: w.to, past: w.past, missing, usersMasked: !admin, ...r });
});

/* ── 알림 · OOM · 자동 조절(v3.16.0 ⑯ — 시안 Alerts · 컨펌 ①~⑥ 기본값) ─────────────────────── */
/** 데모 계정의 알림 기록 글 — 규칙 이름 · 앱 이름을 가린다(반증 M9 — 지운 규칙의 이름도: 규칙 목록이 아니라 글 모양으로). 글은 '<이름> — <조건> · …' 꼴. */
function maskAlertText(text) {
  let t = String(text || '');
  const i = t.indexOf(' — ');
  if (i >= 0) t = `규칙${t.slice(i)}`;
  return t.replace(/\([A-Za-z0-9@._:-]{1,96}\.(service|scope)\)/g, '(서비스.service)');
}
function alertRulesUnreadable(res) {
  const e = AL.rulesLoadError();
  if (!e) return false;
  res.status(503).json({ ok: false, reason: 'rulesUnreadable', detail: `알림 규칙 파일(${AL.RULES_FILE})을 읽지 못했습니다 — ${unreadableNote(e, { file: AL.RULES_FILE })}.` });
  return true;
}
/** 알림 탭 — 규칙 · 지금 상태 · 지난 24시간 발생 · 해제 · 보류 · OOM · 커널 오류 표 · 자동 조절. 조회와 같은 문(admin + 전체 범위) · 보이는 대상만. */
api.get('/tools/focus-mon/alerts', adminOnly, fullScopeOnly, async (req, res) => {
  if (registryUnreadable(res)) return;   // 29회차 F7
  if (alertRulesUnreadable(res)) return; // 반증 M8 — 손상이면 200 + 빈 목록이 아니라 503(빈 목록을 '규칙 없음' 으로 보이지 않게)
  const now = Date.now();
  const vis = visibleById(req);
  const demo = isDemoGuest(req.user);
  const rules = AL.loadRules();
  const st = AL.loadState();
  const stateRows = Object.entries(st).map(([k, v]) => { const [rid, tid] = k.split('|'); return { rule: rid, target: tid, ...v }; }).filter((x) => vis.has(x.target));
  // 반증 M9: 데모 계정에는 사람이 쓴 규칙 이름 · 그룹 이름 · 서비스 이름을 싣지 않는다(본 화면 groupsView 와 같은 규칙) — 조건의 종류 · 문턱 · 지속만
  const ruleView = rules.filter((r) => !demo || r.scope.kind !== 'server' || vis.has(r.scope.target)).map((r, i) => {
    const counts = { firing: stateRows.filter((x) => x.rule === r.id && x.state === 'firing').length, hold: stateRows.filter((x) => x.rule === r.id && x.state === 'hold').length,
      covered: stateRows.filter((x) => x.rule === r.id).length };
    if (!demo) return { ...r, cond: AL.condText(r), ...counts };
    const masked = { ...r, name: `규칙 ${i + 1}`, createdBy: '', scope: r.scope.kind === 'group' ? { kind: 'group', group: '그룹' } : r.scope, ...(r.app ? { app: '서비스.service' } : {}) };
    return { ...masked, cond: AL.condText(masked), ...counts };
  });
  const ev = await db.readEventsOfKinds(now - 86_400_000, now + 60_000, ['alert', 'oom', 'kerr', 'tune'], 3000);
  const evs = (ev || []).filter((e) => vis.has(e.target)).map((e) => (demo && e.kind === 'alert' ? { ...e, text: maskAlertText(e.text) } : e));
  const recordIds = new Set(store.listSessions(now).filter((x) => x.mode === 'record').flatMap((x) => x.targets));
  // v3.57.0 반증 AE-3: OOM · 커널 오류 표는 '그 서버' 의 것 — 기계 경계(주소 · 노드를 고친 순간) 앞 사건은 예전 서버라 세지 않는다(사건 기록에는 남는다)
  const sinceMove = (e) => !(e.at < store.resetAtOf(e.target));
  const kmsg = [...vis.values()].filter((t) => recordIds.has(t.id) || evs.some((e) => e.target === t.id && (e.kind === 'oom' || e.kind === 'kerr') && sinceMove(e))).map((t) => {
    const k = store.kmsgOf(t.id); const ooms = evs.filter((e) => e.target === t.id && e.kind === 'oom' && sinceMove(e));
    const kerr = evs.filter((e) => e.target === t.id && e.kind === 'kerr' && sinceMove(e)).reduce((a, e) => a + (Number(/(\d+)줄/.exec(e.text)?.[1]) || 0), 0);
    // OOM 수 — '그 밖 N건' 줄은 N 으로(한 번에 20건을 넘은 증분) · 마지막 OOM 은 실제 줄
    const oomN = ooms.reduce((a, e) => a + (Number(/그 밖 (\d+)건/.exec(e.text)?.[1]) || 1), 0);
    const lastReal = ooms.find((e) => !/그 밖 \d+건/.test(e.text)) || ooms[0];
    // 읽기: rc 0 = 읽음 · 137 = 시한 · 1~255 = 권한 없음(dmesg 가 실패) · rc 를 모르면(줄이 없음) null — '권한 없음' 으로 단정하지 않는다(반증 L3)
    const read = !k ? null : k.rc === 0 ? 'ok' : k.rc === 137 ? 'timeout' : Number.isInteger(k.rc) ? 'denied' : null;
    return { id: t.id, name: t.name, read, readAt: k?.at ?? null, oom: ev == null ? null : oomN, lastOom: lastReal ? { at: lastReal.at, text: lastReal.text } : null, kerr: ev == null ? null : kerr };
  });
  const settings = registry.getSettings();
  res.json({ ok: true, now, lastCycleAt: AL.lastCycle(), rules: ruleView, states: stateRows, history: evs.filter((e) => e.kind === 'alert').slice(0, 300), kmsg, eventsUnreadable: ev == null,
    tune: { enabled: !!settings.autoTune, warnPct: settings.loadWarnPct, base: settings.procEvery, recent: recentTunes().filter((x) => vis.has(x.id)) },
    metrics: Object.fromEntries(Object.entries(AL.METRICS).map(([k, m]) => [k, { label: m.label, unit: m.unit, op: m.op, range: m.range }])),
    limits: { maxRules: AL.MAX_RULES, dur: AL.DUR_CHOICES, severities: AL.SEVERITIES, scopes: AL.SCOPE_KINDS, holdAfterS: AL.HOLD_AFTER_MS / 1000, resolveMargin: AL.RESOLVE_MARGIN },
    mock: isMockMode() });
});
/** 규칙 쓰기 — 수집 시작과 같은 문(관리자 · 조회 · 쓰기 전체 범위 · 데모 차단) · 규칙 파일 손상 503 · 감사(컨펌 ③). 서버 하나 대상은 보이는 서버만. */
const ruleWrite = (op) => (req, res) => {
  if (alertRulesUnreadable(res)) return;
  const body = req.body || {};
  if (op !== 'delete' && body.scope?.kind === 'server' && registryUnreadable(res)) return;   // 29회차 F7
  if (op !== 'delete' && body.scope?.kind === 'server' && !visibleById(req).has(String(body.scope?.target || ''))) return res.status(404).json({ ok: false, code: 'not-found', reason: '없는 서버입니다.' });
  const r = AL.writeRule(op, op === 'create' ? body : { ...body, id: String(req.params.id || '') }, { by: req.user?.username || '' });
  if (!r.ok) return res.status(r.code === 'not-found' ? 404 : r.code === 'rules-unreadable' ? 503 : 400).json(r);
  logAudit({ user: req.user?.username, action: `focus-mon.alert-${op}`, target: r.rule.id, detail: `${r.rule.name} — ${AL.condText(r.rule)} · ${r.rule.scope.kind}${r.rule.scope.group ? ` ${r.rule.scope.group}` : ''}${r.rule.enabled === false ? ' · 꺼짐' : ''}`, ip: req.ip });
  res.json({ ok: true, rule: r.rule });
};
api.post('/tools/focus-mon/alerts/rules', adminOnly, fullRwOnly, demoBlockWrite, textFields('name'), ruleWrite('create'));
api.put('/tools/focus-mon/alerts/rules/:id', adminOnly, fullRwOnly, demoBlockWrite, ruleWrite('update'));
api.delete('/tools/focus-mon/alerts/rules/:id', adminOnly, fullRwOnly, demoBlockWrite, ruleWrite('delete'));
/** ‘지난 24시간에 걸었다면’(추정) — 서버 하나의 1분 요약으로. 조회 문 · 보이는 서버만 · 규칙은 저장하지 않는다(정제만). */
api.post('/tools/focus-mon/alerts/preview', adminOnly, fullScopeOnly, textFields('target'), async (req, res) => {
  if (registryUnreadable(res)) return;   // 29회차 F7
  const body = req.body || {};
  const id = String(body.target || '');
  if (!visibleById(req).has(id)) return res.status(404).json({ ok: false, code: 'not-found', reason: '없는 서버입니다.' });
  const r = AL.normalizeRule({ ...(body.rule || {}), name: 'preview', scope: { kind: 'server', target: id } }); // 이름은 저장하지 않는다 — 폼의 빈 이름이 미리 보기를 막지 않게(반증 L4)
  if (!r.ok) return res.status(400).json(r);
  if (r.rule.metric === 'app') return res.json({ ok: true, unsupported: true, reason: '필수 앱 규칙은 1분 요약이 없어 미리 보기를 하지 않습니다.' });
  const now = Date.now();
  const rows = await L.sumRowsFor(id, now - 86_400_000, now, 'm');
  if (rows == null) return res.status(503).json({ ok: false, code: 'db', reason: '기록 DB 를 열지 못했습니다.' });
  const M = AL.METRICS[r.rule.metric];
  const mins = rows.map((x) => { if (M.cols) { const cs = M.cols.map((k) => sumCol(x.s, k)); return [x.t, cs.some((c) => !c) ? null : cs.reduce((a, c) => a + c.a, 0)]; } const c = sumCol(x.s, M.col); return [x.t, c ? c.a : null]; });
  const p = AL.preview(mins, { ...r.rule, op: M.op });
  res.json({ ok: true, from: now - 86_400_000, to: now, ...p, series: mins.length > 1440 ? mins.slice(-1440) : mins });
});

/**
 * 앱 단위 묶음(v3.14.0 ⑮ — 시안 Apps · 컨펌 ① 서비스(systemd) · 프로그램 이름 단추 ② 프로세스 탭은 상위 30 그대로 · 앱 단위는 단추).
 * 프로세스 목록과 같은 문(admin · 전체 범위) · 보이는 대상만 · 사용자 이름은 관리자 판본만 원문 · 원본 구간(30분 이하)만.
 */
api.get('/tools/focus-mon/apps', adminOnly, fullScopeOnly, async (req, res) => {
  if (registryUnreadable(res)) return;   // 29회차 F7
  const w = Q.normWindow({ win: req.query.win, end: req.query.end });
  const { ids, missing } = pickIds(req);
  if (!ids.length) return res.status(404).json({ ok: false, code: 'not-found', reason: '볼 대상이 없습니다.' });
  if (!w.past) store.touchView(ids);
  const admin = isAdminDetailUser(req.user);
  const r = await appsQuery(ids, w, { by: req.query.by === 'cm' ? 'cm' : 'sv', at: req.query.at === 'avg' ? 'avg' : 'end', maskUser: admin ? (u) => u : (u) => maskedIdToken(u) });
  res.json({ ok: true, win: w.win, from: w.from, to: w.to, past: w.past, missing, usersMasked: !admin, ...r });
});

/**
 * 프로세스 세부 정보(v2.981 — 사용자 '프로세스를 클릭하면 어떤 프로세스인지 · 네트워크 · 디스크 · CPU'). 대상 하나 · pid 하나(+ 시작 tick sk).
 * 같은 문(admin · 전체 범위 — 전 법인 서버의 프로세스) · 사용자 이름은 관리자 판본만 원문 · 그 구간의 상위 30 에 없었으면 404.
 */
api.get('/tools/focus-mon/proc', adminOnly, fullScopeOnly, async (req, res) => {
  if (registryUnreadable(res)) return;   // 29회차 F7
  const vis = visibleById(req);
  const id = String(req.query.target || '');
  if (!vis.has(id)) return res.status(404).json({ ok: false, code: 'not-found', reason: '볼 대상이 없습니다.' });
  const pid = /^\d{1,7}$/.test(String(req.query.pid ?? '')) ? Number(req.query.pid) : null;
  if (!pid || pid > 4_194_304) return res.status(400).json({ ok: false, code: 'bad-pid', reason: 'PID 는 1 ~ 4194304 의 정수입니다.' });
  const skRaw = req.query.sk;
  const sk = skRaw == null || skRaw === '' ? null : /^\d{1,15}$/.test(String(skRaw)) ? Number(skRaw) : NaN;
  if (Number.isNaN(sk)) return res.status(400).json({ ok: false, code: 'bad-sk', reason: '시작 시각(sk)은 0 이상의 정수입니다.' });
  const w = Q.normWindow({ win: req.query.win, end: req.query.end });
  if (!w.past) store.touchView([id]);
  const admin = isAdminDetailUser(req.user);
  const r = await Q.procDetail(id, w, { pid, sk, maskUser: admin ? (u) => u : (u) => maskedIdToken(u) });
  if (!r) return res.status(404).json({ ok: false, code: 'not-in-window', reason: '이 구간의 CPU 상위 30 에 이 프로세스가 없습니다 — 끝났거나 상위 밖으로 내려갔습니다.' });
  res.json({ ok: true, win: w.win, from: w.from, to: w.to, past: w.past, usersMasked: !admin, ...r });
});

/** 기록이 있는 시간 — 그 날(포탈 기준 날짜) 또는 최근 24시간. */
api.get('/tools/focus-mon/coverage', adminOnly, fullScopeOnly, async (req, res) => {
  if (registryUnreadable(res)) return;   // 29회차 F7
  const { ids } = pickIds(req);
  if (!ids.length) return res.status(404).json({ ok: false, code: 'not-found', reason: '볼 대상이 없습니다.' });
  const now = Date.now();
  const to = Number(req.query.to) > 0 ? Math.min(now, Number(req.query.to)) : now;
  const from = to - 24 * 3_600_000;
  res.json({ ok: true, ...(await Q.coverage(ids, from, to)) });
});

/** CSV — kind=series(지표 비교 한 줄씩) | iostat(장치 줄 × 13칸). 구간은 화면과 같다(지표 비교는 긴 구간도 — 요약 칸 평균 · iostat 은 30분까지). */
api.get('/tools/focus-mon/export.csv', adminOnly, fullScopeOnly, csvPerm, async (req, res) => {
  if (registryUnreadable(res)) return;   // 29회차 F7
  const lock = acquireExport('focus-mon', req);
  if (!lock.ok) return res.status(lock.status).json(lock.body);
  try {
    const w = Q.normWindow({ win: req.query.win, end: req.query.end }, Date.now(), { long: req.query.kind !== 'iostat' });
    const { ids, vis } = pickIds(req);
    if (!ids.length) return res.status(404).json({ ok: false, code: 'not-found', reason: '볼 대상이 없습니다.' });
    const name = (id) => vis.get(id)?.name || id;
    const lines = [];
    if (req.query.kind === 'iostat') {
      const r = await Q.iostatCompare(ids, w, { at: req.query.at === 'avg' ? 'avg' : 'end', scope: req.query.scope === 'all' ? 'all' : 'phys' });
      lines.push(csvLine(['server', 'device', 'name', 'kind', 'mount', ...IOSTAT_COLS.map((c) => IOSTAT_NAME[c])]));
      for (const row of r.rows) {
        if (row.total) lines.push(csvLine([name(row.id), '(전체 디스크)', '', 'total', '', ...row.total.map((v) => (v == null ? '' : v))]));
        for (const d of row.devices) lines.push(csvLine([name(row.id), d.n, d.dn || '', d.k, d.mp || '', ...d.v.map((v) => (v == null ? '' : v))]));
      }
    } else {
      const metric = COMPARE_METRICS.includes(String(req.query.metric)) ? String(req.query.metric) : 'cpu';
      const opt = { metric, item: String(req.query.item || ''), scope: String(req.query.scope || 'all').slice(0, 220) };
      const r = w.long ? await L.longCompare(ids, w, opt) : await Q.compare(ids, w, opt);
      const f0 = r.from ?? w.from; const t1 = r.to ?? w.to; // 긴 구간은 기억한 칸의 기준 시각(최대 60초 앞)
      const step = (t1 - f0) / r.points;
      lines.push(csvLine(['time', ...r.targets.map((x) => name(x.id))]));
      for (let k = 0; k < r.points; k++) {
        const t = new Date(f0 + step * (k + 0.5)).toISOString();
        lines.push(csvLine([t, ...r.targets.map((x) => (x.avg[k] == null ? '' : x.avg[k]))]));
      }
    }
    logAudit({ user: req.user?.username, action: 'focus-mon.export', target: 'focus-mon', detail: `${req.query.kind === 'iostat' ? 'iostat' : 'series'} · ${ids.length}대`, ip: req.ip });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="focus-mon-${req.query.kind === 'iostat' ? 'iostat' : 'series'}.csv"`);
    res.send(CSV_BOM + lines.join('\n') + '\n');
  } finally { lock.release(); }
});

registerFocusMonAudit(api); // v3.11.0 디스크 점검 — 같은 도구 키(focus-mon) · 같은 문
registerFocusMonBench(api); // 디스크 속도 측정 — 위와 같다

}

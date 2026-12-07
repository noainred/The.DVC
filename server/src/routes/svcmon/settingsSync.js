/**
 * routes/svcmon/settingsSync.js — 설정 연동 · Monitoring 개요(기술 뷰) · 실패 알림 설정(v2.915).
 *
 * 게이트(형제 라우트와 같은 기준 — shared.js 머리말):
 *  - 마운트가 이미 `requirePerm('svcmon')` 아래다(index.js).
 *  - `/settings-sync/*` 는 **조회도 adminOnly + fullScopeOnly** — 전 법인 설정의 주소(호스트·포트)가 실린다. 통신 점검 `/tools/link-check/targets`
 *    와 같은 게이트다(반증 H1: 처음 판본은 canEdit 이라 operator 가 봉인 비밀인 웹훅 URL·통합 계정 매핑을 받았다 — 행도 화이트리스트로 자른다).
 *  - `/overview` 는 `/state` 와 같은 조회 기준(svcmon 권한) — 대상 이름·호스트는 `/state` 가 이미 싣는 것과 같다. 엣지 주소(sourceIp)는 싣지 않는다.
 *  - `/alert-settings` 조회 canEdit · 저장 adminOnly + fullScopeOnly(알림 채널로 실제 발송이 나간다 — 로그 설정 PUT 과 같은 기준).
 *  - 엣지 노드(CENTRAL_URL)는 설정 연동을 쓰지 않는다(409) — 엣지의 svcmon 대상은 중앙 배정 사본이다.
 */

import { logAudit } from '../../audit.js';
import { listTargets, getTarget, storeRevision, planBulkTargets, svcmonStoreWriteRefusal } from '../../svcmon/store.js';
import {
  readCatalog, planApply, previewOf, executePlan, detachTarget, getOptions, setOptions, kindMeta, driftRing, dailySummary, syncEvents,
  lastDetection, syncAvailableHere, ackDrift, syncStateReadError, MAX_ROWS, MAX_APPLY, GONE_ACTIONS, EXCLUDED_KINDS, SYNC_ROOT, detectTiming,
  coverageSummary, requestDetect, planRepath, executeRepath, cleanAutoKinds,
} from '../../svcmon/settingsSync.js';
import { edgeOfTarget } from '../../central/svcmonAssignSync.js';
import { svcmonAssignLoadError } from '../../central/svcmonAssign.js';
import { noteHumanEditMany } from '../../svcmon/trial.js';
import { isAdminDetailUser } from '../../auth/demoGuest.js';
import { scopedVcenterIds, isFullReadWriteScope } from '../../auth/scope.js';
import { store as _storeForScope } from '../../store.js';
import { recordBatch } from '../../svcmon/batches.js';
import { buildDashAsync } from '../../svcmon/dash.js';
import { recentTransitions, hourlySeries, getAlertSettings, saveAlertSettings, alertStats, transitionsSince, alertBatchInfo, HOURS_KEEP } from '../../svcmon/transitions.js';
import { alertSettingsLoadError } from '../../svcmon/alertSettings.js';   // 28회차 P-3
import { getResults, executesHere, pollerRole } from '../../svcmon/poller.js';
import { edgeSummary, edgeState, listAgentNames, MAX_ROWS_PER_AGENT } from '../../central/svcmonEdge.js';
import { listAssignments } from '../../central/svcmonAssign.js';
import { syncByAgentAssignments } from '../../central/svcmonAssignSync.js';
import { canEdit, fullScopeOnly, adminOnly } from './shared.js';
// 105회차 A6(103 F1 덜 고침): 감시 대상 파일 읽기 오류 동안 설정 연동 적용 · 정리 · 해제는 store.save() 가 409 를 던졌지만 이 라우트는 잡지 않아
//   전역 오류 처리기의 사유 없는 500 이 됐다(형제 tree · transfer · generate 는 사전 검사). 같은 사전 검사로 사유를 화면까지 싣는다.
/*
 * 반증 N6(재현): 설정 연동 상태 파일(known · 옵션)을 읽지 못하는 동안 적용하면 known 을 쓰지 못하거나 빈 상태 위에 써서, 읽기가 돌아온 뒤
 *   사람이 지운 대상을 자동 등록이 '연동된 적 없음' 으로 되살렸다. 옵션 저장(S5)과 같이 상태를 쓰는 라우트(적용 · 확인)는 409 로 거절한다.
 */
const stateUnreadable = (res) => {
  const code = syncStateReadError();
  if (!code) return false;
  res.status(409).json({ ok: false, readError: true, code, error: `설정 연동 상태 파일을 읽지 못했습니다(${code}) — 파일 권한 · 디스크를 확인한 뒤 다시 시도하세요(읽힐 때까지 적용 · 자동 등록을 멈춥니다).` });
  return true;
};
const storeUnreadable = (res) => { const r = svcmonStoreWriteRefusal(); if (!r) return false; res.status(409).json({ ok: false, error: r.reason, code: r.code, readError: true }); return true; };

const t = (v) => String(v ?? '').trim();

function edgeRows(now = Date.now()) {
  const assigned = new Map();
  try { for (const a of listAssignments()) assigned.set(a.agent, a); } catch { /* 배정 파일 못 읽음 — 보고만 싣는다 */ }
  const out = new Map();
  for (const e of edgeSummary(now)) {
    // ⚠ sourceIp 를 싣지 않는다 — 필요한 필드만 고른다(v2.595 가림 규약의 형제 경로를 만들지 않게).
    out.set(e.agent, {
      agent: e.agent, silent: !!e.silent, ageMs: e.ageMs ?? null, rows: e.rows || 0, items: e.items || 0,
      counts: e.counts || null, assignedTargets: assigned.get(e.agent)?.counts?.targets ?? null, byAgent: assigned.get(e.agent)?.scope?.byAgent === true,
      assignState: assigned.get(e.agent)?.state || '',
    });
  }
  for (const [name, a] of assigned) {
    if (out.has(name)) continue;
    out.set(name, { agent: name, silent: null, ageMs: null, rows: 0, items: 0, counts: null, assignedTargets: a.counts?.targets ?? 0, byAgent: a.scope?.byAgent === true, assignState: a.state || '', noReport: true });
  }
  return [...out.values()].sort((a, b) => a.agent.localeCompare(b.agent));
}

/** 1회차 P5: 사라짐 처리 감사 문구 — 처리별 수 + 이름 앞 10개. */
function goneDetail(gone = []) {
  if (!gone.length) return '';
  const by = {}; for (const g of gone) by[g.action] = (by[g.action] || 0) + 1;
  const label = { delete: '삭제', disable: '중지', keep: '유지' };
  const names = gone.slice(0, 10).map((g) => `${g.name}(${label[g.action] || g.action})`).join(', ');
  return `(${Object.entries(by).map(([k, n]) => `${label[k] || k} ${n}`).join(' · ')} — ${names}${gone.length > 10 ? ` 외 ${gone.length - 10}` : ''})`;
}

const edgeOnly = (res) => res.status(409).json({ ok: false, reason: 'edge-node', error: '엣지 노드에서는 설정 연동을 쓰지 않습니다 — Monitoring 대상은 중앙에서 배정됩니다.' });

/** 담당 엣지 배정 동기화 — 규칙 · 구현은 central/svcmonAssignSync.js 하나(v2.960 — 사용/중지 · 시험 점검과 공유). */
const syncAssignments = (agents, user) => syncByAgentAssignments(agents, user);

/* ── Monitoring 개요(기술 뷰) ── */
let _dashMemo = null;       // { key, at, body }
let _dashInflight = null;   // { key, promise } — 같은 세대의 동시 요청은 계산 하나를 함께 기다린다
let _dashBuilds = 0;        // 테스트 전용 — 실제 계산 횟수

/**
 * 개요 본문 계산 — **시간 기준 양보**(buildDashAsync · createYielder 15ms)로 이벤트 루프를 붙잡지 않는다.
 * v2.928(반증 M6 후속): 예전에는 전 점검 + 전 엣지 행을 동기로 돌았다(실측: 로컬 200k 0.39초 · 엣지 192k 0.86초 · 상한 1.28M 5.6초 블로킹).
 *   엣지 행은 엣지 하나씩 만들고(sort:false — localeCompare 정렬 생략) 표 위젯은 상위 K 만 유지한다.
 */
const OVERVIEW_TRANSITIONS = 60;
async function computeDash(now) {
  _dashBuilds += 1;
  const agents = listAgentNames();   // 이름만 — edgeSummary 는 전 행을 순회한다(반증 재검토 N3: 1.28M 행 301ms). 엣지 표(edgeRows)에서 한 번만 돈다.
  const dash = await buildDashAsync({
    targets: listTargets(), results: getResults(), agents, now, executes: executesHere(),
    edgeItemsOf: (agent) => edgeState(agent, { limit: MAX_ROWS_PER_AGENT, sort: false }, now)?.items || [],
  });
  return {
    ok: true, at: now, ...dash,
    hourly: hourlySeries(now), transitions: recentTransitions(OVERVIEW_TRANSITIONS), since: transitionsSince(),
    limits: { hours: HOURS_KEEP, transitions: OVERVIEW_TRANSITIONS },   // v2.932(점검 D1-08): 화면 문구('최근 N시간 · 최근 N건')용
    edges: edgeRows(now), executes: executesHere(), role: pollerRole(),
    alerts: { enabled: getAlertSettings().enabled, ...alertStats() },
    kindLabels: Object.fromEntries(Object.entries(kindMeta()).map(([k, v]) => [k, v.label])),
  };
}

/** 테스트 전용 — 개요 캐시·계산 횟수. */
export function _dashStateForTest({ reset = false } = {}) { if (reset) { _dashMemo = null; _dashInflight = null; _dashBuilds = 0; } return { builds: _dashBuilds }; }

/** 개요 '감시 범위' 를 실을 수 있는 요청 — adminOnly + fullScopeOnly 와 같은 기준(관리자 판본 · 범위 없음) · 엣지 노드 아님. */
const coverageAllowed = (req) => syncAvailableHere() && isAdminDetailUser(req.user) && !scopedVcenterIds(req.user, _storeForScope.get());
/**
 * 1회차 P1(재현): 등록 · 사용/중지는 쓰기 라우트(fullScopeOnly — 조회 ∧ 쓰기 전체)라 쓰기 범위가 일부인 관리자는 403 이다. 수치는 카탈로그(GET — 조회 범위)와 같이 보이되
 *   화면이 버튼을 잠그게 **쓸 수 있는가** 를 함께 싣는다(판정은 isFullReadWriteScope 하나 — `!scopedVcenterIds` 만 보면 v2.904 P-1 의 함정).
 */
const coverageWritable = (req) => { try { return isFullReadWriteScope(req.user, _storeForScope.get()); } catch { return false; } };

export function registerSettingsSync(svcmonRouter) {

/** 카탈로그 × Monitoring 대상 — 행 · 집계 · 드리프트 이력 · 엣지 · 이벤트. */
svcmonRouter.get('/settings-sync/catalog', adminOnly, fullScopeOnly, async (req, res) => {
  if (!syncAvailableHere()) return edgeOnly(res);
  const cat = await readCatalog();
  const rows = cat.rows.slice(0, MAX_ROWS);
  const assignedTargets = new Map();
  for (const x of listTargets()) if (x.origin && t(x.agent)) assignedTargets.set(t(x.agent), (assignedTargets.get(t(x.agent)) || 0) + 1);
  res.json({
    ok: true, at: cat.at, readMs: cat.ms, rows, truncated: cat.rows.length > rows.length, total: cat.rows.length,
    counts: cat.counts, sourceErrors: cat.sourceErrors, kinds: kindMeta(), excluded: EXCLUDED_KINDS, corpEdges: cat.corpEdges || [],
    options: getOptions(), drift: { ring: driftRing(), daily: dailySummary(), last: lastDetection() },
    edges: edgeRows().map((e) => ({ ...e, syncTargets: assignedTargets.get(e.agent) || 0 })),
    events: syncEvents().slice(0, 50), limits: { maxApply: MAX_APPLY, goneActions: GONE_ACTIONS }, root: SYNC_ROOT,
    // v2.932(점검 D1-08): 화면 문구('기동 N 뒤부터 M마다')가 서버 상수를 박지 않게 감지 주기를 싣는다.
    detect: detectTiming(),
    role: pollerRole(), storeRev: storeRevision(),
  });
});

async function planFrom(body = {}) {
  const keys = Array.isArray(body.keys) ? body.keys.map(t).filter(Boolean) : [];
  if (!keys.length) return { error: '적용할 항목을 고르세요.' };
  if (keys.length > MAX_APPLY) return { error: `한 번에 ${MAX_APPLY}건까지 적용할 수 있습니다(요청 ${keys.length}건).` };
  const { buildSettingsTargets } = await import('../../linkcheck/settingsLinks.js');
  const built = await buildSettingsTargets();
  const cat = await readCatalog({ build: async () => built });
  const builtByKey = new Map((built.targets || []).map((x) => [t(x.id), x]));
  const plan = planApply(cat.rows, keys, {
    enabled: body.enabled === true, goneAction: GONE_ACTIONS.includes(body.goneAction) ? body.goneAction : 'disable',
    withChecks: body.withChecks !== false, builtByKey, corpEdge: body.corpEdge === true, restoreGoneOff: body.restoreGoneOff !== false,
  });
  return { plan, keys };
}

/** 미리보기 — 저장하지 않는다(대량 등록과 같은 검증 코드 planBulkTargets 로 판정). */
svcmonRouter.post('/settings-sync/preview', adminOnly, fullScopeOnly, async (req, res) => {
  if (!syncAvailableHere()) return edgeOnly(res);
  const r = await planFrom(req.body || {});
  if (r.error) return res.status(400).json({ ok: false, error: r.error });
  const bulk = r.plan.add.length ? planBulkTargets(r.plan.add.map((a) => a.row), { dedup: true, trustedOrigin: true }) : null;
  res.json({ ok: true, preview: previewOf(r.plan, bulk) });
});

/** 적용 — 추가(전부 성공 또는 전부 취소) · 주소 반영 · 사라짐 처리 · (선택) 담당 엣지 배정 동기화. */
svcmonRouter.post('/settings-sync/apply', adminOnly, fullScopeOnly, async (req, res) => {
  if (!syncAvailableHere()) return edgeOnly(res);
  if (storeUnreadable(res)) return;   // 105회차 A6
  if (stateUnreadable(res)) return;   // 반증 N6
  const r = await planFrom(req.body || {});
  if (r.error) return res.status(400).json({ ok: false, error: r.error });
  const user = req.user?.username || '';
  // 1회차 T1(재현): 주소 반영 · 사라짐 처리는 대상의 host · 점검 정의 · 사용 여부를 바꾼다 — 그 대상의 시험 대기를 옛 값으로 판정하지 않게 멈춘다('사람이 마지막').
  //   반증 N12 · 재확인 R2-N8: 적용 **전 · 후 대상**으로 trial.noteHumanEdit 가 정한다(트리 수정과 같은 판정 코어) — 주소 · 점검 · 담당 엣지가 바뀐 대상은 멈추고
  //   시험 전처럼 중지, 사라짐 중지 · 삭제는 멈춤, 담당 유지(agentKept)만 · 사라짐 '그대로' 처럼 대상이 바뀌지 않은 행은 시험을 잇는다(예전에는 전부 멈추고 중지로 되돌렸다).
  const touched = [...new Set([...r.plan.change.map((c) => c.targetId), ...r.plan.gone.map((g) => g.targetId)].filter(Boolean))];
  const before = new Map(touched.map((id) => { const x = getTarget(id); return [id, x ? structuredClone(x) : null]; }));
  const out = executePlan(r.plan, { user });
  //   2회차 A2-2(재현 — 성능): 판정별로 묶어 한 번에(대상마다 부르면 겹친 대기 수만큼 대기 파일 · 배정을 다시 써 겹침 2,000건에 약 75초 멈췄다) ·
  //   A1-1: 되돌림 감사에 조작한 사람을 싣는다.
  const trialsStopped = noteHumanEditMany([...before].map(([id, bf]) => [bf, getTarget(id)]), { reason: '설정 연동 적용(주소 반영 · 사라짐 처리)으로 시험을 멈췄습니다.', actor: user });
  if (out.added) {   // 반증 N7: 파일 저장이 실패해도 메모리에는 추가됐다 — 원장도 남겨야 되돌리기가 된다
    recordBatch({ id: out.batch, createdBy: user, source: 'settings', kind: 'infra', path: SYNC_ROOT, targets: out.added, tests: out.newTests, note: `설정 연동 — ${r.plan.add.length}건 선택` });
  }
  const assign = req.body?.syncAssign === true && out.agents.length ? syncAssignments(out.agents, user) : [];
  logAudit({
    user, action: 'svcmon.settings-sync.apply', target: out.batch,
    // 1회차 P5(재현): '사라짐 N' 만으로는 지웠는지 · 중지했는지 · 무엇인지 알 수 없었다 — 처리별 수와 대상 이름(앞 10개)을 남긴다.
    detail: `추가 ${out.added}(점검 ${out.newTests}) · 주소 반영 ${out.changed.length} · 사라짐 ${out.gone.length}${goneDetail(out.gone)} · 건너뜀 ${r.plan.skip.length} · 실패 ${out.errors.length}${trialsStopped ? ` · 시험 멈춤 ${trialsStopped}` : ''}${out.committed ? '' : ' · 추가 취소'}${out.saveFailed ? ' · 파일 저장 실패' : ''}${assign.length ? ` · 배정 ${assign.filter((x) => x.ok).length}/${assign.length}` : ''}`.slice(0, 1000),
  });
  requestDetect();   // v2.960(B): 개요 '감시 범위' 카드를 곧바로 맞춘다(2초 묶음 · 감지 타이머가 돌 때만)
  // 추가가 취소돼도(오류 1건이면 0건 — 대량 등록 규약) 200 + ok:false 로 결과 본문을 그대로 돌려준다 — 화면이 어떤 행이 왜 막혔는지 보여 준다.
  // 1회차 S7: 감시 대상 파일 저장 실패는 대량 등록 라우트(tree.js)처럼 500 — 화면이 '등록됨' 으로 보지 않게(메모리에는 있다).
  if (out.saveFailed) return res.status(500).json({ ok: false, error: '감시 대상 파일을 저장하지 못했습니다 — 포탈 로그를 확인하세요(메모리에는 반영됐고 다음 저장이 다시 씁니다).', result: { ...out, skip: r.plan.skip.slice(0, 200) }, assign });
  res.json({ ok: out.committed && !out.errors.length, result: { ...out, skip: r.plan.skip.slice(0, 200) }, assign });
});

/**
 * v2.988 '법인 폴더로 정리' — 설정 연동이 놓은 자리에 그대로 있는 연동 대상을 지금 법인 폴더로 옮긴다. mode 'preview' 는 저장하지 않는다.
 *   서버가 **지금** 다시 분류한 행으로만 판정한다(화면이 본 상태를 믿지 않는다 — 적용과 같은 규약). 경로 기준 엣지 배정이 맡는 대상은 건너뜀.
 */
svcmonRouter.post('/settings-sync/repath', adminOnly, fullScopeOnly, async (req, res) => {
  if (!syncAvailableHere()) return edgeOnly(res);
  if (storeUnreadable(res)) return;   // 105회차 A6
  const keys = Array.isArray(req.body?.keys) ? req.body.keys.map(t).filter(Boolean) : [];
  if (!keys.length) return res.status(400).json({ ok: false, error: '옮길 항목을 고르세요.' });
  if (keys.length > MAX_APPLY) return res.status(400).json({ ok: false, error: `한 번에 ${MAX_APPLY}건까지 옮길 수 있습니다(요청 ${keys.length}건).` });
  const cat = await readCatalog();
  const assignUnreadable = !!svcmonAssignLoadError();
  let list = []; try { list = listAssignments(); } catch { list = []; }
  const plan = planRepath(cat.rows, keys, { edgeOf: (x) => edgeOfTarget(x, list), assignUnreadable });
  if (req.body?.mode !== 'apply') return res.json({ ok: true, preview: { move: plan.move.map(({ agent, ...m }) => m), skip: plan.skip.slice(0, 500) } });
  const user = req.user?.username || '';
  // 반증 N12: 경로만 바뀌는 정리는 시험을 멈추지 않는다 — 판정 틱이 옛 경로 · 새 경로 행을 모두 받는다(alt). 예전에는 멈춰 대상이 검증 없이 켜진 채 남았다.
  const out = executeRepath(plan);
  const assign = out.agents.length ? syncAssignments(out.agents, user) : [];
  logAudit({ user, action: 'svcmon.settings-sync.repath', detail: `옮김 ${out.moved.length} · 건너뜀 ${plan.skip.length} · 실패 ${out.errors.length}${assign.length ? ` · 배정 ${assign.filter((x) => x.ok).length}/${assign.length}` : ''}` });
  if (out.moved.length) requestDetect();
  res.json({ ok: !out.errors.length, result: { moved: out.moved, errors: out.errors, skip: plan.skip.slice(0, 500) }, assign });
});

/** 자동 등록 종류(기본 없음 = 끔). */
svcmonRouter.put('/settings-sync/options', adminOnly, fullScopeOnly, (req, res) => {
  if (!syncAvailableHere()) return edgeOnly(res);
  // 1회차 S5: 상태 파일을 못 읽은 동안은 바꾸지 않는다(빈 known 위에서 켜면 지운 대상을 되살린다) — 사유를 싣는다.
  const sre = syncStateReadError();
  if (sre) return res.status(409).json({ ok: false, readError: true, code: sre, error: `설정 연동 상태 파일을 읽지 못했습니다(${sre}) — 파일 권한 · 디스크를 확인한 뒤 다시 저장하세요(읽힐 때까지 자동 등록을 멈춥니다).` });
  const before = getOptions();
  const next = setOptions(req.body || {});
  // 설정 연동 2회차 A1-4(재현): 저장이 실패하면 값은 되돌린다(1회차 S8) — 감사가 '없음 → 없음' 만 남겨 무엇을 하려다 실패했는지 없었다. 시도한 값과 실패를 적는다.
  const tried = cleanAutoKinds(req.body?.autoKinds);
  logAudit({ user: req.user?.username, action: 'svcmon.settings-sync.options', detail: next.saved ? `자동 등록 ${before.autoKinds.join(',') || '없음'} → ${next.autoKinds.join(',') || '없음'}` : `자동 등록 ${before.autoKinds.join(',') || '없음'} → ${tried.join(',') || '없음'} 시도 · 저장 실패(그대로 둠)` });
  // v3.18.14(결함 D3): 새 종류를 켜면 다음 감지(최대 감지 주기)까지 아무 일도 없어 '안 된다' 로 보였다 — 저장 직후 한 번 감지한다(2초 묶음 · 감지 타이머가 도는 중앙에서만).
  const added = next.autoKinds.filter((k) => !before.autoKinds.includes(k));
  const detectQueued = !!(next.saved && added.length && requestDetect());
  res.status(next.saved ? 200 : 500).json({ ok: next.saved, options: { autoKinds: next.autoKinds }, detectQueued });
});

/** 배너 '확인' — 지금까지 설정에 새로 생긴 항목을 본 것으로 둔다(미등록 상태는 설정 연동 탭에 그대로 남는다). */
svcmonRouter.post('/settings-sync/ack', adminOnly, fullScopeOnly, (req, res) => {
  if (!syncAvailableHere()) return edgeOnly(res);
  if (stateUnreadable(res)) return;   // 반증 N6
  const r = ackDrift();
  res.status(r.saved ? 200 : 500).json({ ok: r.saved, ackAt: r.ackAt });
});

/** 연동 해제 — 대상은 남기고 출처만 지운다(수동 대상으로 전환). */
svcmonRouter.post('/settings-sync/detach/:id', adminOnly, fullScopeOnly, (req, res) => {
  if (!syncAvailableHere()) return edgeOnly(res);   // 설정 연동 1회차 P6(재현): 다른 쓰기 라우트는 엣지 노드에서 409 인데 해제만 빠져 있었다
  if (storeUnreadable(res)) return;   // 105회차 A6
  const r = detachTarget(String(req.params.id || ''));
  if (!r) return res.status(404).json({ ok: false, error: '대상을 찾을 수 없습니다.' });
  if (r.changed) logAudit({ user: req.user?.username, action: 'svcmon.settings-sync.detach', target: r.target?.id, detail: r.target?.name || '' });
  res.json({ ok: true, changed: r.changed });
});

/* ── Monitoring 개요(기술 뷰) — 라우트 ── */
svcmonRouter.get('/overview', async (req, res) => {
  const now = Date.now();
  // 같은 저장소 세대·30초 안이면 재사용(화면 60초 갱신 — 무거운 API 15초 폴링 금지). 계산 중이면 그 계산을 함께 기다린다.
  const key = `${storeRevision()}|${Math.floor(now / 30_000)}`;
  // v2.960(B): '감시 범위' 는 관리자(전체 범위)에게만 — 캐시 본문(전 계정 공유)에 넣지 않고 응답마다 붙인다(카탈로그 게이트와 같은 기준 · 반증 H1).
  const withCoverage = (body) => (coverageAllowed(req) ? { ...body, coverage: coverageSummary(), coverageWritable: coverageWritable(req) } : body);
  if (_dashMemo && _dashMemo.key === key) return res.json(withCoverage(_dashMemo.body));
  if (!_dashInflight || _dashInflight.key !== key) {
    const promise = computeDash(now)
      // 늦게 끝난 옛 계산이 더 새 캐시를 덮지 않게(반증 재검토 L1).
      .then((body) => { if (!_dashMemo || _dashMemo.at <= now) _dashMemo = { key, at: now, body }; return body; })
      .finally(() => { if (_dashInflight?.promise === promise) _dashInflight = null; });
    _dashInflight = { key, promise };
  }
  try { res.json(withCoverage(await _dashInflight.promise)); }
  catch (e) { res.status(500).json({ ok: false, error: `개요 집계 실패: ${t(e?.message).slice(0, 200)}` }); }
});

/* ── 실패 알림 설정 ── */
svcmonRouter.get('/alert-settings', canEdit, (req, res) => {
  // v2.932(점검 D1-08): 요약 묶음 창·기준 건수를 싣는다 — 화면이 '20초 안에 6건' 을 박지 않게(+1 해석은 서버 alertBatchInfo 한 곳).
  // 28회차 P-3: 설정 파일을 못 읽었으면 그 사실을 싣는다(화면이 기본값을 저장값처럼 보이지 않게)
  const le = alertSettingsLoadError();
  res.json({ ok: true, settings: getAlertSettings(), stats: alertStats(), batch: alertBatchInfo(), ...(le ? { loadError: { at: le.at, reason: le.reason } } : {}) });
});
svcmonRouter.put('/alert-settings', adminOnly, fullScopeOnly, (req, res) => {
  try {
    const before = getAlertSettings();
    const next = saveAlertSettings(req.body || {});
    logAudit({ user: req.user?.username, action: 'svcmon.alert-settings', detail: `${JSON.stringify(before)} → ${JSON.stringify(next)}`.slice(0, 500) });
    res.json({ ok: true, settings: next });
  } catch (e) { res.status(500).json({ ok: false, error: `저장 실패: ${t(e?.message).slice(0, 200)}` }); }
});
}

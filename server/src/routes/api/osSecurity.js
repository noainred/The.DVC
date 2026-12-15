/**
 * routes/api/osSecurity.js — 특수 기능 'OS 보안 점검'(v3.78 · 설계 docs/design/os-security · 결정 2~42 확정).
 *
 * 권한(결정 3 · 27 · server/CLAUDE.md):
 *  · **도구 권한**(`requirePerm('tools')` — 모든 라우트의 첫 게이트 · 반증 10회차 X-1): 설계 결정 3 은 '점수 · 통과/실패 수는 도구 권한 + 법인 범위' 다.
 *    예전에는 조회 네 경로(현황 · 항목별 · 회차 · 서비스)에 없어 도구 권한이 없는 viewer 가 API 로 전 법인 수 · vCenter 이름 · 점수를 200 으로 읽었다
 *    (다른 도구 라우트 376개는 403 — 이 넷만 200).
 *  · 도구 키 `os-security` — `/api/tools` 의 toolGate 가 도구별 거부를 집행한다(auth/toolAccess.js TOOL_PATH_KEYS).
 *  · **조회 범위**: 모든 조회에 `scopedVcenterIds` 를 붙여 보안 서비스에 묻는다(서비스가 그 범위로 자른다 · 범위 밖 대상은 404).
 *  · **관리자 판본**(`isAdminDetailUser` — role 직접 비교 금지): 대상 이름이 든 목록 · 대상 상세(읽은 값) · 항목별 실패 대상 · 설정.
 *    그 밖의 계정은 수 · 점수(전체 현황 · 항목별 분포)만 본다.
 *  · **바꾸는 것**(설정 · 지금 점검)은 관리자 + 전체 범위(조회 ∧ 쓰기 무제한 — `fullScopeOnlyWith` 가 안전하지 않은 메서드를 쓰기 범위로 본다).
 *    1차는 법인을 가리지 않는 설정 한 벌이라 범위 관리자에게 열지 않는다(2차: 범위 관리자의 자기 법인 빼기 — 결정 27 의 일부를 미룸).
 *  · 감사: 설정 연산 · 지금 점검(시작 · 끝) — 사유 · 대상 수 · 결과 수만(읽은 값 · 계정은 싣지 않는다).
 *  · 보안 서비스가 응답하지 않으면 503 `ossec-unavailable`(화면은 값을 0 으로 바꾸지 않는다).
 */
import { requireRole, requirePerm } from '../../auth/auth.js';
import { isAdminDetailUser } from '../../auth/demoGuest.js';
import { scopedVcenterIds, isFullReadWriteScope } from '../../auth/scope.js';
import { logAudit } from '../../audit.js';
import { store } from '../../store.js';
import { directCollectSkipReason } from '../../vcenter/collectTarget.js';
import { fullScopeOnlyWith } from '../admin/shared.js';
import { ossecCall, httpOf, serviceStatus } from '../../ossec/client.js';
import { startRun, runnerStatus, buildCandidates, vcenterList } from '../../ossec/runner.js';
import { supervisorStatus, supervisorInstallHint } from '../../ossec/supervisor.js';
import { CHECKS, AREAS } from '../../ossec/catalog.js';
import { DAY_OFFSET_MIN } from '../../util/dayKey.js';
import { numOrNull } from '../../util/numOrNull.js';
import { normalizeConfig, nextScheduledAt, CATCHUP_MS, TARGET_ID_RE, VC_ID_RE, CONFIG_RANGES } from '../../ossec/config.js';
import { REQUEST_PLAIN_MAX_BYTES } from '../../ossec/rpc.js';
import { START_BLOCKED } from '../../ossec/runner.js';

const adminOnly = requireRole('admin');
// 도구 권한 — 모든 라우트의 첫 게이트(쓰기 라우트도 겹으로 · 시험이 등록된 라우트 전부를 본다)
const toolsPerm = requirePerm('tools');
const fullScopeOnly = fullScopeOnlyWith('OS 보안 점검의 설정 · 지금 점검은 전 법인에 걸리는 동작이라 전체 범위(vCenter 제한 없는) 관리자만 할 수 있습니다.');
const who = (req) => String(req.user?.username || '').slice(0, 64);
const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
const RUN_IDS_MAX = 2000;
// id 는 보안 서비스 · 실행기와 같은 규칙으로 본다(점검 R4 — 예전에는 200 · 120자로 잘라 한글 vCenter id 의 대상 상세 · 고른 대상 점검 · vCenter 거르기가 빠졌다)
const isTargetId = (v) => typeof v === 'string' && TARGET_ID_RE.test(v);
const isVcId = (v) => typeof v === 'string' && VC_ID_RE.test(v);
/** 건너뜀 수 → 글(0 인 칸은 뺀다). 이름은 실행기 · 대상 고르기의 칸 그대로의 뜻. */
const SKIP_LABEL = Object.freeze({ excluded: '점검에서 뺌', excludedExpired: '뺀 기한 지남(계속 뺌)', notCollectable: '꺼짐', off: 'vCenter 점검 끔', notSelected: '고른 대상 밖', notRequested: '요청하지 않음', delegated: '엣지 위임', system: '시스템 VM(vCLS)' });
const skipText = (sk) => Object.entries(sk || {}).filter(([k, v]) => SKIP_LABEL[k] && Number.isSafeInteger(v) && v > 0).map(([k, v]) => `${SKIP_LABEL[k]} ${v}`).join(' · ') || '없음';
const badId = (res, what) => res.status(400).json({ ok: false, error: 'invalid', message: `${what} 형식이 아닙니다` });

function scopeOf(req) {
  const s = scopedVcenterIds(req.user, store.get());
  return { vcenters: s ? [...s] : null };
}
/** vCenter 이름표 — 범위 계정에는 범위 안 vCenter 만(범위 밖 이름도 싣지 않는다 — 루트 CLAUDE.md '가림 · 범위는 응답 경로 전부에'). */
const vcNames = (req) => {
  const s = scopedVcenterIds(req.user, store.get());
  return Object.fromEntries((store.get().vcenters || []).filter((v) => !s || s.has(v.id)).map((v) => [v.id, String(v.name || v.id).slice(0, 120)]));
};
/*
 * 회차 칸(실행기 runnerStatus 의 running · last · 서비스 회차 목록 · health.lastRun)을 관리자 전체 판본이 아닌 계정에 넘길 때의 **허용 목록**(반증 12회차 계약 C8):
 *  · 누구에게나 — 회차 id · 시작 · 끝 · 종류 · 끊김 · 잇는 회차 · 정지 대상 다시 시도(retryStopped — 서버가 그 선택을 실은 회차인가 · 화면이 202 를 잃어도 그 선택이 쓰였는지 안다) ·
 *    화면 표지(clientRef — 지금 점검을 보낸 화면이 만든 무작위 표지 · 화면이 시계 폭 대신 이 표지로 '내가 보낸 회차' 를 가린다).
 *    사람 · 수 단서가 아니다(시각 · 종류 · 참거짓 · 무작위 글자).
 *  · 관리자 판본만 — 회차를 돌린 계정 이름(actor).
 *  · 범위 없는 계정만 — 전 법인 수(대상 수 · 한 수 · 건너뛴 수 · 노트).
 * 예전에는 빼는 목록(actor · 수 넷)이라 실행기가 새 칸을 더하면 그대로 모든 판본에 실렸다 — 허용 목록이면 새 칸은 여기에 적어야 실린다(가림 · 범위는 응답 경로 전부에).
 */
/** 실행 상태의 최근 표지 목록 — 아는 칸만 · 상한(실행기 RECENT_REFS_MAX 보다 크게 받지 않음). 배열이 아니면 빈 목록. */
const recentRefsOf = (a) => (Array.isArray(a) ? a.slice(0, 8).map((x) => ({ clientRef: typeof x?.clientRef === 'string' ? x.clientRef : null, retryStopped: x?.retryStopped === true, id: typeof x?.id === 'string' ? x.id : null, started: Number.isSafeInteger(x?.started) ? x.started : null })) : []);
const RUN_KEYS_ALL = Object.freeze(['id', 'started', 'finished', 'trigger', 'cut', 'resumeOf', 'retryStopped', 'clientRef']);
const RUN_KEYS_DETAIL = Object.freeze(['actor']);
const RUN_KEYS_FULLSCOPE = Object.freeze(['planned', 'done', 'skipped', 'note']);
/**
 * 보는 사람에 맞춰 자른다.
 *  · 관리자 판본이 아니면 사람 · 프로세스 단서를 뺀다 — 회차를 돌린 계정 이름(actor) · pid · 끝난 코드.
 *  · 범위 계정이면 **전 법인 수**를 뺀다 — 회차의 대상 수 · 한 수 · 건너뛴 수, 서비스의 점검한 대상 수 · DB 크기(vCenter 에 귀속되지 않는
 *    전 법인 집계 — 범위 계정에 싣지 않는다). 시각 · 종류 · 상태만 남긴다(화면이 '점검 중 · 마지막 점검' 을 보인다).
 *  · 회차 칸은 허용 목록(RUN_KEYS_*) — 정지 대상 다시 시도(retryStopped) · 회차 id · 시작 · 종류는 모든 판본에(계약 C8).
 */
function forViewer(detail, scoped, { runner, health, supervisor, runs, canInstall = false } = {}) {
  // 설치 안내(이 서버의 경로 · 서비스 계정)는 설정 · 지금 점검을 할 수 있는 관리자 판본(조회 · 쓰기 전체 범위 — canWriteOf)에만.
  // 조회 범위만 보면 '조회 전체 · 쓰기 일부' 관리자에게도 갔다(반증 3-4 · 5축 D9 재현).
  if (detail && !scoped) return { runner, health, supervisor: supervisor && { ...supervisor, ...(canInstall ? { install: supervisorInstallHint() } : {}) }, runs };
  const keys = [...RUN_KEYS_ALL, ...(detail ? RUN_KEYS_DETAIL : []), ...(scoped ? [] : RUN_KEYS_FULLSCOPE)];
  const run = (r) => {
    if (!r || typeof r !== 'object') return r;
    const o = {};
    for (const k of keys) if (Object.hasOwn(r, k)) o[k] = r[k];
    return o;
  };
  const h = health && { ...health, lastRun: run(health.lastRun) };
  // pid · 연결 수 · 뜻밖의 오류(코드 · 어디서) — 운영 단서라 관리자 판본만(반증 10회차 S10-1 · S10-3)
  if (h && !detail) { h.pid = undefined; h.conn = undefined; h.errors = undefined; }
  if (h && scoped) { h.latestCount = undefined; h.dbBytes = undefined; }
  return {
    // recentRefs — 표지를 실은 최근 회차의 표지 · 선택 · id · 시작 시각만(사람 · 수 단서 없음 — 모든 판본 · 12회차 C8 보강)
    runner: runner && { running: run(runner.running), last: run(runner.last), starting: !!runner.starting, recentRefs: recentRefsOf(runner.recentRefs) },   // 시작 중 표지(사람 · 수 단서 없음 — 화면 W5-1)
    health: h,
    supervisor: supervisor && (detail ? supervisor : { mode: supervisor.mode, reason: supervisor.reason, external: supervisor.external }),
    runs: Array.isArray(runs) ? runs.map(run) : runs,
  };
}
/** 시험용 — 회차 칸 자르기(계약 C8 · 가짜 runnerStatus 로 판본 넷을 본다). */
export { forViewer as _forViewerForTest };
const isScoped = (req) => scopedVcenterIds(req.user, store.get()) != null;
/**
 * 지금 점검의 실행기 의존(계약 C8 — 시험이 가짜 startRun · runnerStatus 로 본다: R 의 startRun 이 clientRef 를 받기 전에도 라우트 몫을 고정).
 * 조회 경로는 실행기를 직접 부른다(바꿀 까닭이 없다).
 */
let runDeps = { startRun, runnerStatus };
export function _setRunDepsForTest(d) { runDeps = { startRun, runnerStatus, ...(d || {}) }; }
/** 화면 표지(계약 C8) — 형식 밖(글자 · 길이 · 종류)이면 400 이 아니라 없는 것으로(null). 무작위 표지라 사람 · 수 단서가 아니다. */
export const CLIENT_REF_RE = /^[A-Za-z0-9_-]{8,40}$/;
const clientRefOf = (v) => (typeof v === 'string' && CLIENT_REF_RE.test(v) ? v : null);
/**
 * 202 의 retryStopped(계약 C8) — 실행기 상태(running · last)에 그 회차 id 의 boolean 이 있으면 그것(실행기가 정한 값 하나), 없으면 실행기 규칙과 같은 판정:
 * 본문이 정확히 true 이고 고른 대상 회차가 아닐 때(대상을 고른 회차는 정지 대상과 무관하게 시도 — runner.startRun).
 */
const retryStoppedOf = (runId, asked, ids) => {
  const st = runDeps.runnerStatus();
  for (const r of [st?.running, st?.last]) if (r && r.id === runId && typeof r.retryStopped === 'boolean') return r.retryStopped;
  return asked === true && !(Array.isArray(ids) && ids.length > 0);
};
/** 설정 · 지금 점검을 쓸 수 있는가(관리자 판본 ∧ 조회 · 쓰기 전체 범위) — 화면의 canWrite 와 설치 안내가 같은 판정을 쓴다. 던지면 아니다. */
const canWriteOf = (req) => { if (!isAdminDetailUser(req.user)) return false; try { return isFullReadWriteScope(req.user, store.get()); } catch { return false; } };
/** 서비스 연결 상태 — 화면에 필요한 칸만. client 의 serviceStatus() 는 마지막 health(pid · 전 법인 수)를 함께 들고 있어 통째로 싣지 않는다. 오류 원문(소켓 경로)은 관리자 판본만. */
function statusFor(detail) {
  const s = serviceStatus();
  return { okAt: s.okAt, failAt: s.failAt, code: s.code, up: s.up, ...(detail ? { error: s.error } : {}) };
}
/*
 * 응답 실패. 500(보안 서비스 처리 중 오류 · 요청 오류)은 포탈 로그에 한 줄 — 같은 코드는 1분에 한 번(반증 10회차 S10-3: 화면은 '처리 중 오류' 만 받고
 * 서비스 로그 · 포탈 로그 어디에도 남지 않았다). 응답 없음 · 설치 필요(503)는 client.js 의 상태 · 서비스 탭이 말한다.
 */
const FAIL_LOG_EVERY_MS = 60_000;
const failLogged = new Map();
const fail = (res, e) => {
  const h = httpOf(e);
  if (h.status >= 500 && h.status !== 503) {
    const key = String(h.body?.code || h.body?.error || 'error').slice(0, 40);
    const t = Date.now(); const last = failLogged.get(key);
    if (last == null || t - last >= FAIL_LOG_EVERY_MS || t < last) {
      if (failLogged.size > 100) failLogged.clear();
      failLogged.set(key, t);
      console.warn(`[ossec] 라우트 ${String(res.req?.method || '')} ${String(res.req?.path || '').slice(0, 80)} — 보안 서비스 오류 ${h.status}(${key}): ${String(e?.message || '').split('\n', 1)[0].slice(0, 160)}`);
    }
  }
  res.status(h.status).json(h.body);
};
const detailOnly = (req, res) => {
  if (isAdminDetailUser(req.user)) return false;
  res.status(403).json({ ok: false, error: 'forbidden', reason: '대상 이름 · 읽은 값은 관리자만 볼 수 있습니다(수와 점수는 전체 현황 · 항목별에서 볼 수 있습니다).' });
  return true;
};

export function registerOsSecurity(api) {
  // 전체 현황 + 항목 목록(글) + 서비스 · 실행 상태 — 화면이 처음 한 번 부른다(주기 조회 없음 · 버튼으로 다시)
  api.get('/tools/os-security', toolsPerm, async (req, res) => {
    const detail = isAdminDetailUser(req.user);
    // canWrite — 설정 · 지금 점검을 쓸 수 있는가(관리자 판본 ∧ 조회 · 쓰기 전체 범위). 화면이 버튼 · 탭을 잠그는 데만 쓴다(서버는 라우트마다 다시 본다).
    const canWrite = canWriteOf(req);
    const scoped = isScoped(req);
    const v = forViewer(detail, scoped, { runner: runnerStatus(), supervisor: supervisorStatus(), canInstall: canWrite });
    const base = { catalog: CHECKS.map((c) => ({ id: c.id, os: c.os, area: c.area, areaLabel: AREAS[c.area], severity: c.severity, title: c.title })), detail, canWrite, vcNames: vcNames(req), runner: v.runner, supervisor: v.supervisor };
    try {
      const [overview, health] = await Promise.all([ossecCall('query', { view: 'overview', scope: scopeOf(req), detail }), ossecCall('health')]);
      if (overview && typeof overview === 'object' && overview.lastRun) overview.lastRun = forViewer(detail, scoped, { runner: { last: overview.lastRun } }).runner.last;
      res.json({ ok: true, ...base, overview, service: { up: true, health: forViewer(detail, scoped, { health }).health, status: statusFor(detail) } });
    } catch (e) {
      const h = httpOf(e);
      if (h.status === 503) return res.status(503).json({ ...h.body, ...base, service: { up: false, status: statusFor(detail) } });
      fail(res, e);
    }
  });

  api.get('/tools/os-security/checks', toolsPerm, async (req, res) => {
    try { res.json({ ok: true, ...(await ossecCall('query', { view: 'checks', scope: scopeOf(req), detail: isAdminDetailUser(req.user) })) }); }
    catch (e) { fail(res, e); }
  });
  api.get('/tools/os-security/check', toolsPerm, async (req, res) => {
    if (detailOnly(req, res)) return;
    try { res.json({ ok: true, ...(await ossecCall('query', { view: 'check', scope: scopeOf(req), detail: true, params: { id: str(req.query.id, 16) } })), vcNames: vcNames(req) }); }
    catch (e) { fail(res, e); }
  });
  api.get('/tools/os-security/targets', toolsPerm, async (req, res) => {
    if (detailOnly(req, res)) return;
    // 점검 R18: 없는 값 · 빈 글 · 수가 아닌 글은 undefined(핸들러 기본값) — Number('') === 0 이라 limit 없이 부르면 1행이 됐다
    const n = (v) => { const x = typeof v === 'string' ? numOrNull(v) : null; return x != null && Number.isSafeInteger(x) ? x : undefined; };
    const vc = req.query.vc == null || req.query.vc === '' ? null : req.query.vc;
    if (vc != null && !isVcId(vc)) return badId(res, 'vCenter id');
    try {
      res.json({ ok: true, ...(await ossecCall('query', { view: 'targets', scope: scopeOf(req), detail: true,
        params: { vcenterId: vc, q: str(req.query.q, 80), state: str(req.query.state, 16) || null, limit: n(req.query.limit), offset: n(req.query.offset) } })), vcNames: vcNames(req) });
    } catch (e) { fail(res, e); }
  });
  api.get('/tools/os-security/target', toolsPerm, async (req, res) => {
    if (detailOnly(req, res)) return;
    if (!isTargetId(req.query.id)) return badId(res, '대상 id');
    try { res.json({ ok: true, ...(await ossecCall('query', { view: 'target', scope: scopeOf(req), detail: true, params: { id: req.query.id } })), vcNames: vcNames(req) }); }
    catch (e) { fail(res, e); }
  });
  api.get('/tools/os-security/runs', toolsPerm, async (req, res) => {
    try {
      const detail = isAdminDetailUser(req.user);
      const q = await ossecCall('query', { view: 'runs', scope: scopeOf(req) });
      const v = forViewer(detail, isScoped(req), { runner: runnerStatus(), runs: q?.runs });
      res.json({ ok: true, ...q, runs: v.runs, runner: v.runner });
    }
    catch (e) { fail(res, e); }
  });
  // 서비스 상태(목업 ㉔) — 살아 있는지 묻고, 실패면 마지막으로 응답한 시각과 함께
  api.get('/tools/os-security/service', toolsPerm, async (req, res) => {
    const detail = isAdminDetailUser(req.user);
    try {
      const health = await ossecCall('health');
      const v = forViewer(detail, isScoped(req), { health, runner: runnerStatus(), supervisor: supervisorStatus(), canInstall: canWriteOf(req) });
      res.json({ ok: true, up: true, health: v.health, status: statusFor(detail), runner: v.runner, supervisor: v.supervisor });
    } catch (e) {
      const h = httpOf(e);
      const v = forViewer(detail, isScoped(req), { runner: runnerStatus(), supervisor: supervisorStatus(), canInstall: canWriteOf(req) });
      // code — 화면이 서비스 탭에서도 '판이 다름(version-mismatch)' · 설치 필요 등을 가를 수 있게(후속 F-C · W 묶음 요청)
      res.status(h.status === 503 ? 200 : h.status).json({ ok: h.status === 503, up: false, error: h.body.error, code: h.body.code ?? (typeof e?.code === 'string' ? e.code.slice(0, 40) : null), message: h.body.message, status: statusFor(detail), runner: v.runner, supervisor: v.supervisor });
    }
  });

  // 설정 — 보기 · 바꾸기 모두 관리자 + 전체 범위
  // 데모 계정은 요청 문맥이 role 'admin' 이라 adminOnly 를 지난다 — 관리자 판본 판정(isAdminDetailUser)을 함께 건다(설정에는 뺀 대상 이름 · 사유가 있다)
  api.get('/tools/os-security/settings', toolsPerm, adminOnly, fullScopeOnly, async (req, res) => {
    if (detailOnly(req, res)) return;
    try {
      const cfg = await ossecCall('config', { op: 'get' });
      const { candidates, delegated, notDirect } = buildCandidates();
      const per = new Map();
      for (const c of candidates) { const v = per.get(c.vcenterId) || { vcenterId: c.vcenterId, vms: 0, poweredOn: 0, windows: 0 }; v.vms += 1; if (c.collectable) v.poweredOn += 1; if (c.os === 'windows') v.windows += 1; per.set(c.vcenterId, v); }
      const vcs = vcenterList().map((vc) => ({ vcenterId: vc.id, name: vcNames(req)[vc.id] || vc.name || vc.id, skip: directCollectSkipReason(vc), ...(per.get(vc.id) || { vms: 0, poweredOn: 0, windows: 0 }) }));
      // '고른 대상만' 을 고를 후보(관리자 판본 · 이 화면만) — 이름 · id · OS · 켜짐 여부만(계정 · 주소 없음)
      const cand = candidates.slice(0, 20_000).map((c) => ({ id: c.id, name: c.name, vcenterId: c.vcenterId, os: c.os, on: c.collectable, idStable: c.idStable }));
      // 다음 주기 회차 예정(5축 1-2) — 실행기와 같은 판정(config.js nextScheduledAt · 포탈 시각)
      // runningId 를 싣지 않는다 — 보기 호출은 끊긴 회차를 닫지 않는다(그 판단은 실행기의 주기 확인 몫 · 계약 C2). recent — 끊긴 회차의 한 번 더도 같은 판정으로
      // 판정에는 지금 도는 회차 id 를 넘긴다(반증 11회차 S11-4 — 끝 기록이 아직 없는 도는 회차를 끊긴 회차로 보아 '다음' 이 지난 슬롯이었다).
      // 실행기 상태는 서비스에 묻기 **전에** 읽는다 — 묻는 사이에 그 회차가 끝나면 서비스 쪽 끝 기록이 이미 있다(뒤에 읽으면 '안 돎' + 끝 기록 없음이 겹칠 수 있다)
      const runner = runnerStatus();
      let ls = null; try { ls = await ossecCall('run', { phase: 'last-schedule', id: 'view' }); } catch { ls = null; }
      const nextAt = nextScheduledAt(normalizeConfig(cfg), { now: Date.now(), lastScheduledAt: ls?.started ?? null, recentScheduled: Array.isArray(ls?.recent) ? ls.recent : null, tzOffsetMin: DAY_OFFSET_MIN, runningId: runner.running?.id ?? null });
      res.json({ ok: true, config: cfg, vcenters: vcs, delegated, notDirect, candidates: cand, candidatesTruncated: candidates.length > cand.length, runner, offsetMin: DAY_OFFSET_MIN, nextScheduledAt: nextAt, catchupMs: CATCHUP_MS,
        // 수 칸의 범위(후속 F-B) — 화면은 숫자를 박지 않고 이것을 쓴다(OsSecurityTool Settings 의 s.limits?.concurrency · targetTimeoutSec)
        limits: { concurrency: CONFIG_RANGES.concurrency, targetTimeoutSec: CONFIG_RANGES.targetTimeoutSec } });
    } catch (e) { fail(res, e); }
  });
  api.put('/tools/os-security/settings', toolsPerm, adminOnly, fullScopeOnly, async (req, res) => {
    if (detailOnly(req, res)) return;
    const b = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const r = b.req && typeof b.req === 'object' && !Array.isArray(b.req) ? b.req : null;
    if (!r) return res.status(400).json({ ok: false, error: 'invalid', message: '설정 연산이 없습니다' });
    const tooBig = () => res.status(400).json({ ok: false, error: 'invalid', message: '설정 요청이 너무 큽니다 — 고른 대상을 줄여 주세요' });
    // 보안 서비스 통신 상한 안으로 — 넘으면 500 이 아니라 400 으로 안내(반증 6). 점검 R5: 견주는 것은 **봉인 전 평문의 바이트**(한글 3바이트)이고
    // 상한은 봉인(base64 · 약 4/3 배) 뒤 한 줄 1MB 에서 계산한 값이다(rpc.js REQUEST_PLAIN_MAX_BYTES — 예전 900,000 글자는 봉인 뒤 1MB 를 넘어 500 이었다).
    // 문자열 길이 상한(글자)으로 먼저 걸러 큰 본문을 Buffer 로 두 번 세지 않는다.
    let rawLen = 0; try { rawLen = JSON.stringify(r).length; } catch { return tooBig(); }
    if (rawLen > REQUEST_PLAIN_MAX_BYTES) return tooBig();
    try {
      // 빼기 · 예외의 이름 · vCenter 는 화면이 보낸 값이 아니라 인벤토리 값으로 채운다(인벤토리에 없으면 — 지운 VM — 보낸 값을 정제해 둔다).
      if ((r.op === 'exclude-add' || r.op === 'exception-add') && typeof r.targetId === 'string') {
        const c = buildCandidates().candidates.find((x) => x.id === r.targetId);
        if (c) { r.name = c.name; r.vcenterId = c.vcenterId; }
      }
      const args = { op: 'set', actor: who(req), req: r };
      if (Buffer.byteLength(JSON.stringify(args), 'utf8') > REQUEST_PLAIN_MAX_BYTES) return tooBig();
      const res0 = await ossecCall('config', args);
      // 지운 지난 예외 수(사용자 결정 2026-12-12 — 예외를 더할 때 기한이 지난 지 30일 넘은 예외를 지운다) — 설정 문서에서 떼어 감사 로그 · 응답 칸으로
      const { prunedExceptions: pruned0, ...cfg } = res0 || {};
      const prunedExceptions = Number.isSafeInteger(pruned0) && pruned0 > 0 ? pruned0 : 0;
      logAudit({ user: who(req), action: `os-security.settings.${str(r.op, 24)}`, target: str(r.targetId, 120) || str(r.vcenterId, 120) || '설정', ip: req.ip || '',
        detail: JSON.stringify({ rev: cfg.rev, op: str(r.op, 24), prunedExceptions: prunedExceptions || undefined, checkId: str(r.checkId, 16) || undefined, until: Number.isSafeInteger(r.until) ? r.until : undefined, reason: str(r.reason, 200) || undefined, enabled: typeof r.enabled === 'boolean' ? r.enabled : undefined }).slice(0, 400) });
      res.json({ ok: true, config: cfg, ...(prunedExceptions ? { prunedExceptions } : {}) });
    } catch (e) { fail(res, e); }
  });

  // 지금 점검 — 시작만 하고 202(대상이 많으면 수십 분 — 화면이 /service 로 진행을 본다) · 돌고 있으면 409
  api.post('/tools/os-security/run', toolsPerm, adminOnly, fullScopeOnly, async (req, res) => {
    if (detailOnly(req, res)) return;
    const b = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    let ids = null;
    if (b.targetIds != null) {
      if (!Array.isArray(b.targetIds) || b.targetIds.length > RUN_IDS_MAX || !b.targetIds.every(isTargetId)) {
        return res.status(400).json({ ok: false, error: 'invalid', message: `고른 대상은 ${RUN_IDS_MAX}개까지 · 글자 id 만` });
      }
      ids = b.targetIds;
    }
    // 계정 정지 VM 다시 시도(계약 C4 — 사용자 결정 '정지 VM 은 기본 건너뜀'): 수동 전체 회차는 VM 단위 계정 정지 대상을 건너뛰고, 본문이 정확히 true 일 때만 시도한다
    const retryStopped = b.retryStopped === true;
    // 화면 표지(계약 C8 — 화면이 ±10분 시계 폭 대신 이 표지로 서버의 회차를 맞힌다): 형식 밖이면 무시(null) · 실행기에 넘기고 202 에 되돌린다 · 감사 로그에는 싣지 않는다
    const clientRef = clientRefOf(b.clientRef);
    try {
      const r = await runDeps.startRun({ trigger: 'manual', actor: who(req), targetIds: ids, retryStopped, clientRef });
      logAudit({ user: who(req), action: 'os-security.run', target: r.ok ? `${r.planned}대` : String(r.reason || 'busy').slice(0, 40), ip: req.ip || '', detail: JSON.stringify(r.ok ? { runId: r.runId, planned: r.planned, chosen: ids ? ids.length : 'all', skipped: r.skipped, ...(retryStopped ? { retryStopped: true } : {}) } : { ok: false, reason: r.reason }).slice(0, 400) });
      // 등록부 · 게스트 계정 설정을 못 읽어 시작하지 않음(점검 R6 · R13) — 겹침(409)과 다른 503 과 할 일
      if (!r.ok && START_BLOCKED[r.reason]) return res.status(503).json({ ok: false, error: r.reason, message: `점검을 시작하지 않았습니다 — ${START_BLOCKED[r.reason]}` });
      if (!r.ok && r.reason === 'no-targets') return res.status(409).json({ ok: false, error: 'no-targets', message: `점검할 대상이 없습니다 — 건너뜀: ${skipText(r.skipped)}`, skipped: r.skipped });
      if (!r.ok) return res.status(409).json({ ok: false, error: 'busy', message: '점검이 이미 돌고 있습니다', runId: r.runId });
      r.done.then(() => { const last = runDeps.runnerStatus().last; logAudit({ user: who(req), action: 'os-security.run.done', target: `${last?.done ?? '?'}/${last?.planned ?? '?'}대`, ip: req.ip || '', detail: JSON.stringify({ runId: r.runId }) }); }).catch(() => {});
      // 계약 C8: 그 회차에 정지 대상 다시 시도가 실렸는가 — 실행기가 회차에 적은 값(runnerStatus — 그 회차 id 일 때)을 먼저, 없으면 같은 규칙(수동 전체 회차에만 · 고른 대상 회차는 해당 없음)
      res.status(202).json({ ok: true, started: true, runId: r.runId, planned: r.planned, skipped: r.skipped, retryStopped: retryStoppedOf(r.runId, retryStopped, ids), clientRef });
    } catch (e) { fail(res, e); }
  });
}

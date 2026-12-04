/**
 * routes/api/osSecurity.js — 특수 기능 'OS 보안 점검'(v3.78 · 설계 docs/design/os-security · 결정 2~42 확정).
 *
 * 권한(결정 3 · 27 · server/CLAUDE.md):
 *  · 도구 키 `os-security` — `/api/tools` 의 toolGate 가 도구별 거부를 집행한다(auth/toolAccess.js TOOL_PATH_KEYS).
 *  · **조회 범위**: 모든 조회에 `scopedVcenterIds` 를 붙여 보안 서비스에 묻는다(서비스가 그 범위로 자른다 · 범위 밖 대상은 404).
 *  · **관리자 판본**(`isAdminDetailUser` — role 직접 비교 금지): 대상 이름이 든 목록 · 대상 상세(읽은 값) · 항목별 실패 대상 · 설정.
 *    그 밖의 계정은 수 · 점수(전체 현황 · 항목별 분포)만 본다.
 *  · **바꾸는 것**(설정 · 지금 점검)은 관리자 + 전체 범위(조회 ∧ 쓰기 무제한 — `fullScopeOnlyWith` 가 안전하지 않은 메서드를 쓰기 범위로 본다).
 *    1차는 법인을 가리지 않는 설정 한 벌이라 범위 관리자에게 열지 않는다(2차: 범위 관리자의 자기 법인 빼기 — 결정 27 의 일부를 미룸).
 *  · 감사: 설정 연산 · 지금 점검(시작 · 끝) — 사유 · 대상 수 · 결과 수만(읽은 값 · 계정은 싣지 않는다).
 *  · 보안 서비스가 응답하지 않으면 503 `ossec-unavailable`(화면은 값을 0 으로 바꾸지 않는다).
 */
import { requireRole } from '../../auth/auth.js';
import { isAdminDetailUser } from '../../auth/demoGuest.js';
import { scopedVcenterIds, isFullReadWriteScope } from '../../auth/scope.js';
import { logAudit } from '../../audit.js';
import { store } from '../../store.js';
import { directCollectSkipReason } from '../../vcenter/collectTarget.js';
import { fullScopeOnlyWith } from '../admin/shared.js';
import { ossecCall, httpOf, serviceStatus } from '../../ossec/client.js';
import { startRun, runnerStatus, buildCandidates, vcenterList } from '../../ossec/runner.js';
import { CHECKS, AREAS } from '../../ossec/catalog.js';

const adminOnly = requireRole('admin');
const fullScopeOnly = fullScopeOnlyWith('OS 보안 점검의 설정 · 지금 점검은 전 법인에 걸리는 동작이라 전체 범위(vCenter 제한 없는) 관리자만 할 수 있습니다.');
const who = (req) => String(req.user?.username || '').slice(0, 64);
const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
const RUN_IDS_MAX = 2000;

function scopeOf(req) {
  const s = scopedVcenterIds(req.user, store.get());
  return { vcenters: s ? [...s] : null };
}
const vcNames = () => Object.fromEntries((store.get().vcenters || []).map((v) => [v.id, String(v.name || v.id).slice(0, 120)]));
const fail = (res, e) => { const h = httpOf(e); res.status(h.status).json(h.body); };
const detailOnly = (req, res) => {
  if (isAdminDetailUser(req.user)) return false;
  res.status(403).json({ ok: false, error: 'forbidden', reason: '대상 이름 · 읽은 값은 관리자만 볼 수 있습니다(수와 점수는 전체 현황 · 항목별에서 볼 수 있습니다).' });
  return true;
};

export function registerOsSecurity(api) {
  // 전체 현황 + 항목 목록(글) + 서비스 · 실행 상태 — 화면이 처음 한 번 부른다(주기 조회 없음 · 버튼으로 다시)
  api.get('/tools/os-security', async (req, res) => {
    const detail = isAdminDetailUser(req.user);
    // canWrite — 설정 · 지금 점검을 쓸 수 있는가(관리자 판본 ∧ 조회 · 쓰기 전체 범위). 화면이 버튼 · 탭을 잠그는 데만 쓴다(서버는 라우트마다 다시 본다).
    let full = false; try { full = isFullReadWriteScope(req.user, store.get()); } catch { full = false; }
    const base = { catalog: CHECKS.map((c) => ({ id: c.id, os: c.os, area: c.area, areaLabel: AREAS[c.area], severity: c.severity, title: c.title })), detail, canWrite: detail && full, vcNames: vcNames(), runner: runnerStatus() };
    try {
      const [overview, health] = await Promise.all([ossecCall('query', { view: 'overview', scope: scopeOf(req), detail }), ossecCall('health')]);
      res.json({ ok: true, ...base, overview, service: { up: true, health, status: serviceStatus() } });
    } catch (e) {
      const h = httpOf(e);
      if (h.status === 503) return res.status(503).json({ ...h.body, ...base, service: { up: false, status: serviceStatus() } });
      fail(res, e);
    }
  });

  api.get('/tools/os-security/checks', async (req, res) => {
    try { res.json({ ok: true, ...(await ossecCall('query', { view: 'checks', scope: scopeOf(req), detail: isAdminDetailUser(req.user) })) }); }
    catch (e) { fail(res, e); }
  });
  api.get('/tools/os-security/check', async (req, res) => {
    if (detailOnly(req, res)) return;
    try { res.json({ ok: true, ...(await ossecCall('query', { view: 'check', scope: scopeOf(req), detail: true, params: { id: str(req.query.id, 16) } })), vcNames: vcNames() }); }
    catch (e) { fail(res, e); }
  });
  api.get('/tools/os-security/targets', async (req, res) => {
    if (detailOnly(req, res)) return;
    const n = (v) => { const x = Number(String(v ?? '')); return Number.isSafeInteger(x) ? x : undefined; };
    try {
      res.json({ ok: true, ...(await ossecCall('query', { view: 'targets', scope: scopeOf(req), detail: true,
        params: { vcenterId: str(req.query.vc, 120) || null, q: str(req.query.q, 80), state: str(req.query.state, 16) || null, limit: n(req.query.limit), offset: n(req.query.offset) } })), vcNames: vcNames() });
    } catch (e) { fail(res, e); }
  });
  api.get('/tools/os-security/target', async (req, res) => {
    if (detailOnly(req, res)) return;
    try { res.json({ ok: true, ...(await ossecCall('query', { view: 'target', scope: scopeOf(req), detail: true, params: { id: str(req.query.id, 200) } })), vcNames: vcNames() }); }
    catch (e) { fail(res, e); }
  });
  api.get('/tools/os-security/runs', async (req, res) => {
    try { res.json({ ok: true, ...(await ossecCall('query', { view: 'runs', scope: scopeOf(req) })), runner: runnerStatus() }); }
    catch (e) { fail(res, e); }
  });
  // 서비스 상태(목업 ㉔) — 살아 있는지 묻고, 실패면 마지막으로 응답한 시각과 함께
  api.get('/tools/os-security/service', async (_req, res) => {
    try { const health = await ossecCall('health'); res.json({ ok: true, up: true, health, status: serviceStatus(), runner: runnerStatus() }); }
    catch (e) { const h = httpOf(e); res.status(h.status === 503 ? 200 : h.status).json({ ok: h.status === 503, up: false, error: h.body.error, message: h.body.message, status: serviceStatus(), runner: runnerStatus() }); }
  });

  // 설정 — 보기 · 바꾸기 모두 관리자 + 전체 범위
  // 데모 계정은 요청 문맥이 role 'admin' 이라 adminOnly 를 지난다 — 관리자 판본 판정(isAdminDetailUser)을 함께 건다(설정에는 뺀 대상 이름 · 사유가 있다)
  api.get('/tools/os-security/settings', adminOnly, fullScopeOnly, async (req, res) => {
    if (detailOnly(req, res)) return;
    try {
      const cfg = await ossecCall('config', { op: 'get' });
      const { candidates, delegated, notDirect } = buildCandidates();
      const per = new Map();
      for (const c of candidates) { const v = per.get(c.vcenterId) || { vcenterId: c.vcenterId, vms: 0, poweredOn: 0, windows: 0 }; v.vms += 1; if (c.collectable) v.poweredOn += 1; if (c.os === 'windows') v.windows += 1; per.set(c.vcenterId, v); }
      const vcs = vcenterList().map((vc) => ({ vcenterId: vc.id, name: vcNames()[vc.id] || vc.name || vc.id, skip: directCollectSkipReason(vc), ...(per.get(vc.id) || { vms: 0, poweredOn: 0, windows: 0 }) }));
      // '고른 대상만' 을 고를 후보(관리자 판본 · 이 화면만) — 이름 · id · OS · 켜짐 여부만(계정 · 주소 없음)
      const cand = candidates.slice(0, 20_000).map((c) => ({ id: c.id, name: c.name, vcenterId: c.vcenterId, os: c.os, on: c.collectable, idStable: c.idStable }));
      res.json({ ok: true, config: cfg, vcenters: vcs, delegated, notDirect, candidates: cand, candidatesTruncated: candidates.length > cand.length, runner: runnerStatus() });
    } catch (e) { fail(res, e); }
  });
  api.put('/tools/os-security/settings', adminOnly, fullScopeOnly, async (req, res) => {
    if (detailOnly(req, res)) return;
    const b = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const r = b.req && typeof b.req === 'object' && !Array.isArray(b.req) ? b.req : null;
    if (!r) return res.status(400).json({ ok: false, error: 'invalid', message: '설정 연산이 없습니다' });
    try {
      // 빼기 · 예외의 이름 · vCenter 는 화면이 보낸 값이 아니라 인벤토리 값으로 채운다(인벤토리에 없으면 — 지운 VM — 보낸 값을 정제해 둔다).
      if ((r.op === 'exclude-add' || r.op === 'exception-add') && typeof r.targetId === 'string') {
        const c = buildCandidates().candidates.find((x) => x.id === r.targetId);
        if (c) { r.name = c.name; r.vcenterId = c.vcenterId; }
      }
      const cfg = await ossecCall('config', { op: 'set', actor: who(req), req: r });
      logAudit({ user: who(req), action: `os-security.settings.${str(r.op, 24)}`, target: str(r.targetId, 120) || str(r.vcenterId, 120) || '설정', ip: req.ip || '',
        detail: JSON.stringify({ rev: cfg.rev, op: str(r.op, 24), checkId: str(r.checkId, 16) || undefined, until: Number.isSafeInteger(r.until) ? r.until : undefined, reason: str(r.reason, 200) || undefined, enabled: typeof r.enabled === 'boolean' ? r.enabled : undefined }).slice(0, 400) });
      res.json({ ok: true, config: cfg });
    } catch (e) { fail(res, e); }
  });

  // 지금 점검 — 시작만 하고 202(대상이 많으면 수십 분 — 화면이 /service 로 진행을 본다) · 돌고 있으면 409
  api.post('/tools/os-security/run', adminOnly, fullScopeOnly, async (req, res) => {
    if (detailOnly(req, res)) return;
    const b = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    let ids = null;
    if (b.targetIds != null) {
      if (!Array.isArray(b.targetIds) || b.targetIds.length > RUN_IDS_MAX || !b.targetIds.every((x) => typeof x === 'string' && x.length <= 200)) {
        return res.status(400).json({ ok: false, error: 'invalid', message: `고른 대상은 ${RUN_IDS_MAX}개까지 · 글자 id 만` });
      }
      ids = b.targetIds;
    }
    try {
      const r = await startRun({ trigger: 'manual', actor: who(req), targetIds: ids });
      logAudit({ user: who(req), action: 'os-security.run', target: r.ok ? `${r.planned}대` : 'busy', ip: req.ip || '', detail: JSON.stringify(r.ok ? { runId: r.runId, planned: r.planned, chosen: ids ? ids.length : 'all', skipped: r.skipped } : { ok: false, reason: r.reason }).slice(0, 400) });
      if (!r.ok) return res.status(409).json({ ok: false, error: 'busy', message: '점검이 이미 돌고 있습니다', runId: r.runId });
      r.done.then(() => { const last = runnerStatus().last; logAudit({ user: who(req), action: 'os-security.run.done', target: `${last?.done ?? '?'}/${last?.planned ?? '?'}대`, ip: req.ip || '', detail: JSON.stringify({ runId: r.runId }) }); }).catch(() => {});
      res.status(202).json({ ok: true, started: true, runId: r.runId, planned: r.planned, skipped: r.skipped });
    } catch (e) { fail(res, e); }
  });
}

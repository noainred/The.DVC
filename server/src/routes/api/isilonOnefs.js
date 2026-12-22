/**
 * routes/api/isilonOnefs.js — 특수 기능 '아이실론 OneFS'(v3.89.0 · 시안 docs/design/isilon-onefs · 컨펌 2026-12-13).
 *
 * OneFS 웹 관리 화면에 들어가지 않고 같은 메뉴를 포탈 안에서 쓴다 — 메뉴 · 탭 · 동작은 onefs/menu.js 카탈로그 하나가 정한다.
 *
 * ── 권한 ───────────────────────────────────────────────────────────────────
 *  · 조회(목록 · 카탈로그 · 읽기): adminOnly + 전체 범위(스토리지 현황과 같은 기준 — 아이실론은 vCenter 귀속이 없어 범위 계정에 나눌 축이 없다).
 *  · 변경: 위 + **슈퍼 관리자** + 조회 · 쓰기 전체 범위(isFullReadWriteScope) + 클러스터 이름 재입력. 위험 작업(risk:'danger')은 본인 OTP 를 더 묻는다
 *    (인증이 꺼진 설치는 OTP 를 보지 않는다 — bareos 쓰기 단계와 같은 판단). 순서: 입력 판정(planChange) → 이름 확인 → OTP → 실행 → 감사.
 *  · 같은 장비의 변경은 한 번에 하나(409) — 연타가 같은 요청을 두 번 보내지 않게.
 *
 * ── 하지 않는 것 ───────────────────────────────────────────────────────────
 *  · 응답 · 감사 · 로그에 비밀을 싣지 않는다 — 비밀 칸(t:'secret')은 감사에 '(비밀 칸 가림)' 만 남는다. 장비 계정 비밀번호는 어디에도 싣지 않는다.
 *  · 엣지가 수집하는 장비에 중앙이 직접 접속하지 않는다(법인 로컬) — onefs/edgeOps.js 큐로 그 엣지가 실행한다.
 *  · 변경은 자동으로 다시 보내지 않는다 — 결과 모름은 그대로 알리고 '다시 읽기' 로 확인하게 한다.
 */
import { requireRole } from '../../auth/auth.js';
import { requireSuperAdmin, isSuperAdmin } from '../../auth/roles.js';
import { getUser, verifyUserOtp } from '../../auth/auth.js';
import { isDemoGuest } from '../../auth/demoGuest.js';
import { isFullReadWriteScope } from '../../auth/scope.js';
import { store } from '../../store.js';
import { config } from '../../config.js';
import { logAudit } from '../../audit.js';
import { fullScopeOnlyWith } from '../admin/shared.js';
import { listDevices, getDeviceWithSecret, registryLoadError } from '../../storage/registry.js';
import { listDatacenters } from '../../datacenter/store.js';
import { useDemoSynth, storagePollerStatus } from '../../storage/poller.js';
import { pollMsByAgentMap, edgeIntervalsInfo } from './storageMon.js';   // v3.114.0 반증 8 — 낡음 판정 재료(스토리지 현황과 같은 값)
import { catalogView, menuByKey, actionOf } from '../../onefs/menu.js';
import { planRead, planChange, planSummary, planFingerprint, planZone, LIMITS } from '../../onefs/plan.js';
import { runRead, runChange, failEnvelope } from '../../onefs/exec.js';
import { demoRead, demoChange } from '../../onefs/demo.js';
import { enqueueOnefsOp, relayLimits } from '../../onefs/edgeOps.js';
import { summaryOf } from '../../onefs/summary.js';
import { localSnapshots } from '../../storage/store.js';
import { edgeStorageSnapshots } from '../../central/storageEdge.js';
import { latestMapByDevice } from '../../storage/latestSnapshots.js';

const adminOnly = requireRole('admin');
const fullScopeOnly = fullScopeOnlyWith('아이실론 OneFS 메뉴는 전체 범위(vCenter 제한 없는) 계정만 쓸 수 있습니다 — 아이실론은 vCenter 에 귀속되지 않습니다.');
const _changing = new Set();   // 장비 id — 변경 진행 중
const t = (v) => String(v ?? '').trim();

function dcNameOf() {
  try { const m = new Map(listDatacenters().map((x) => [x.id, x.name || x.id])); return (id) => m.get(id) || id || ''; } catch { return (id) => id || ''; }
}

/** 화면용 장비 목록 — 아이실론만 · 비밀 없음. */
export function onefsDevices() {
  const dcName = dcNameOf();
  return listDevices().filter((d) => d.type === 'isilon').map((d) => ({
    id: d.id, name: d.name || d.id, host: d.host, agent: d.agent || '', datacenter: dcName(d.datacenterId), collectMethod: d.collectMethod || 'api',
    enabled: d.enabled !== false, opUsername: d.opUsername || '', hasOpAccount: !!(d.opUsername && d.hasOpPassword), demo: useDemoSynth(d),
  }));
}

/** 장비 하나(비밀 포함 — 실행용). 아이실론이 아니면 null. */
function deviceOr404(req, res) {
  if (registryLoadError()) { res.status(503).json({ ok: false, code: 'registry-unreadable', reason: '스토리지 등록부를 읽지 못했습니다 — 스토리지 현황 화면의 안내를 확인하세요.' }); return null; }
  const dev = getDeviceWithSecret(t(req.params.id));
  if (!dev || dev.type !== 'isilon') { res.status(404).json({ ok: false, code: 'not-found', reason: '그 아이실론 장비가 없습니다.' }); return null; }
  return dev;
}

/** 읽기 1건 — 데모 · 중앙 직접 · 엣지 대행. 봉투 { ok, value | code, reason }. */
export async function readVia(dev, args) {
  if (useDemoSynth(dev)) {
    try { planRead(args.menu, args.tab, args); return { ok: true, value: demoRead(dev.id, args.menu, args.tab, args), synthesized: true }; } catch (e) { return failEnvelope(e); }
  }
  if (t(dev.agent)) return enqueueOnefsOp(dev, 'read', { menu: args.menu, tab: args.tab, zone: args.zone || null, path: args.path || null });
  try { return { ok: true, value: await runRead(dev, args.menu, args.tab, args) }; } catch (e) { return failEnvelope(e); }
}

export function registerIsilonOnefs(api) {
  api.get('/tools/isilon-onefs/catalog', adminOnly, fullScopeOnly, (req, res) => {
    res.json({ ok: true, ...catalogView(), limits: { ...relayLimits(), maxList: 2000 }, canChange: isSuperAdmin(req.user) && isFullReadWriteScope(req.user, store.get()) && !isDemoGuest(req.user), otpRequired: !!config.auth.enabled });
  });

  api.get('/tools/isilon-onefs/devices', adminOnly, fullScopeOnly, (_req, res) => {
    if (registryLoadError()) return res.status(503).json({ ok: false, code: 'registry-unreadable', reason: '스토리지 등록부를 읽지 못했습니다.' });
    res.json({ ok: true, devices: onefsDevices() });
  });

  // v3.108.0(시안 대조): 상태 줄(연결 · OneFS 판 · 노드 수 · 기준 시각)과 클러스터 개요(용량 · 노드 · 처리량 · 노드 상태 표)는
  //   스토리지 수집 스냅샷 — 장비에 새로 접속하지 않는다(엣지 수집 장비는 엣지가 올린 스냅샷).
  api.get('/tools/isilon-onefs/:id/summary', adminOnly, fullScopeOnly, (req, res) => {
    const dev = deviceOr404(req, res);
    if (!dev) return;
    let snap = null;
    try { snap = latestMapByDevice([localSnapshots(), edgeStorageSnapshots()]).get(dev.id) || null; } catch { snap = null; }
    // v3.114.0 반증 8: 낡은 스냅샷을 '연결 정상' 으로 보이지 않게 — 스토리지 현황과 같은 판정 재료(주기)를 싣는다. 판정은 웹 storageFaultText.isStaleSnap 하나.
    let judge = null;
    try { judge = { poller: { intervalMs: storagePollerStatus()?.intervalMs ?? null }, pollMsByAgent: pollMsByAgentMap(), edgeIntervals: edgeIntervalsInfo() }; } catch { judge = null; }
    res.json({ ok: true, at: Date.now(), agent: t(dev.agent), summary: summaryOf(snap), judge });
  });

  // 읽기 — GET(쿼리에 메뉴 · 탭 · 존 · 경로). 장비를 바꾸지 않는다. 공용 전체 범위 게이트가 POST 를 쓰기로 보므로(6회차 A1) 읽기는 GET 으로 둔다.
  api.get('/tools/isilon-onefs/:id/read', adminOnly, fullScopeOnly, async (req, res) => {
    const dev = deviceOr404(req, res);
    if (!dev) return;
    if (dev.enabled === false) return res.json({ ok: false, code: 'disabled', reason: '수집을 끈 장비입니다 — 스토리지 현황에서 켠 뒤에 여세요.' });
    const b = req.query || {};
    const args = { menu: t(b.menu), tab: t(b.tab), zone: typeof b.zone === 'string' && b.zone.trim() ? b.zone.trim() : null, path: typeof b.path === 'string' && b.path ? b.path : null };
    try { planRead(args.menu, args.tab, args); } catch (e) { return res.status(400).json(failEnvelope(e)); }
    const r = await readVia(dev, args);
    res.json({ ...r, via: useDemoSynth(dev) ? 'demo' : (t(dev.agent) ? 'edge' : 'central'), agent: dev.agent || '' });
  });

  // v3.108.0 시안 ②(확인 단계 '클러스터에 보낼 요청'): 실행과 같은 판정(planChange)으로 만든 요청을 보여 준다 — 장비 · 엣지에 보내지 않고 감사도 남기지 않는다.
  //   비밀 칸은 값 대신 '(가림)'. 변경과 같은 게이트(슈퍼 관리자 · 조회 · 쓰기 전체 범위) — 확인 단계는 그 계정만 연다.
  api.post('/tools/isilon-onefs/:id/preview', adminOnly, fullScopeOnly, requireSuperAdmin, (req, res) => {
    if (isDemoGuest(req.user)) return res.status(403).json({ ok: false, code: 'demo', reason: '데모 계정은 장비를 바꿀 수 없습니다.' });
    const dev = deviceOr404(req, res);
    if (!dev) return;
    const b = req.body || {};
    let plan;
    try { plan = planChange(t(b.menu), t(b.action), { params: b.params, row: b.row, changes: b.changes, zone: b.zone }); } catch (e) { return res.status(400).json(failEnvelope(e)); }
    const body = plan.body && typeof plan.body === 'object' ? JSON.parse(JSON.stringify(plan.body)) : plan.body;
    for (const k of plan.secretKeys) if (body && typeof body === 'object' && k in body) body[k] = '(가림)';
    res.json({ ok: true, method: plan.method, path: plan.path, body, risk: plan.risk, label: plan.label, kind: plan.kind });
  });

  // 변경 — 슈퍼 관리자 · 전체 범위(조회 · 쓰기) · 이름 확인 · (위험이면) OTP.
  api.post('/tools/isilon-onefs/:id/change', adminOnly, fullScopeOnly, requireSuperAdmin, async (req, res) => {
    if (isDemoGuest(req.user)) return res.status(403).json({ ok: false, code: 'demo', reason: '데모 계정은 장비를 바꿀 수 없습니다.' });
    if (!isFullReadWriteScope(req.user, store.get())) return res.status(403).json({ ok: false, code: 'scope', reason: '변경은 조회 · 쓰기 범위가 모두 전체인 계정만 할 수 있습니다.' });
    const dev = deviceOr404(req, res);
    if (!dev) return;
    const b = req.body || {};
    const menuKey = t(b.menu); const actionKey = t(b.action);
    // ① 입력 판정(장비 · OTP 전에)
    let plan;
    try { plan = planChange(menuKey, actionKey, { params: b.params, row: b.row, changes: b.changes, zone: b.zone }); } catch (e) { return res.status(400).json(failEnvelope(e)); }
    // ② 변경용 계정(데모 장비는 장비에 닿지 않으므로 보지 않는다)
    const demo = useDemoSynth(dev);
    if (!demo && !(dev.opAccount?.username && dev.opAccount?.password)) {
      return res.status(409).json({ ok: false, code: 'no-write-account', reason: '이 장비에 변경용 계정이 없습니다 — 스토리지 현황 › 장비 수정에서 변경용 계정 · 비밀번호를 넣으세요(조회용 계정으로 대신 바꾸지 않습니다).' });
    }
    // 반증 L5: 수집을 끈 장비는 바꾸지 않는다(엣지는 꺼진 장비 사본이 없어 '보내지 않음' 이 되고 중앙만 실행돼 동작이 갈렸다)
    if (dev.enabled === false) return res.status(409).json({ ok: false, code: 'disabled', reason: '수집을 끈 장비입니다 — 스토리지 현황에서 켠 뒤에 바꾸세요.' });
    // ③ 클러스터 이름 재입력
    if (t(b.confirm) !== t(dev.name || dev.id)) return res.status(400).json({ ok: false, code: 'confirm', field: 'confirm', reason: `확인 칸에 장비 이름 '${dev.name || dev.id}' 를 그대로 입력하세요.` });
    // 반증 L1: 진행 중 검사는 OTP 앞 — 409 로 끝날 요청이 1회용 OTP 를 태우지 않게
    if (_changing.has(dev.id)) return res.status(409).json({ ok: false, code: 'busy', reason: '이 장비에 다른 변경이 진행 중입니다 — 끝난 뒤 다시 하세요.' });
    // ④ 위험 작업은 본인 OTP
    const name = req.user?.username || '';
    if (plan.risk === 'danger' && config.auth.enabled) {
      if (!getUser(name)?.totpEnabled) return res.status(403).json({ ok: false, code: 'otp-enroll', needEnroll: true, otpRequired: true, reason: '위험 작업은 OTP 가 등록된 계정만 할 수 있습니다.' });
      const v = verifyUserOtp(name, b.otp);
      if (!v.ok) return res.status(403).json({ ok: false, code: 'otp', otpRequired: true, reason: `OTP 인증 실패 — ${v.reason}` });
    }
    if (_changing.has(dev.id)) return res.status(409).json({ ok: false, code: 'busy', reason: '이 장비에 다른 변경이 진행 중입니다 — 끝난 뒤 다시 하세요.' });   // OTP 확인 중 겹친 요청
    _changing.add(dev.id);
    const summary = planSummary(plan);
    let r;
    const queuedAt = Date.now();
    try {
      if (demo) {
        try { r = { ok: true, value: demoChange(dev.id, plan, { row: b.row, zone: planZone(plan) }), synthesized: true }; } catch (e) { r = { ...failEnvelope(e), synthesized: true }; }   // 데모 거절(같은 이름)도 장비 거절과 같은 봉투
        r = { ...r, timeline: { queuedAt, pickedAt: null, doneAt: Date.now(), via: 'demo' } };
      }
      else if (t(dev.agent)) {
        // 엣지 대행 — 비밀 칸은 secretArgs 로만(엣지가 인출하면 중앙에서 지운다). 엣지는 같은 카탈로그로 다시 조립한다.
        const params = { ...(b.params && typeof b.params === 'object' ? b.params : {}) };
        const secretArgs = {};
        for (const k of plan.secretKeys) { secretArgs[k] = params[k]; delete params[k]; }
        r = await enqueueOnefsOp(dev, 'change', { menu: menuKey, action: actionKey, params, row: b.row ?? null, changes: b.changes ?? null, zone: b.zone ?? null, expect: planFingerprint(plan) },
          { secretArgs: plan.secretKeys.length ? secretArgs : null });
      } else {
        try { r = { ok: true, value: await runChange(dev, plan) }; } catch (e) { r = failEnvelope(e); }
        r = { ...r, timeline: { queuedAt, pickedAt: null, doneAt: Date.now(), via: 'central' } };
      }
    } finally { _changing.delete(dev.id); }
    // 반증 S1: 장비 오류 문구가 입력값을 되풀이할 수 있다 — 비밀 칸 값은 응답 · 감사에서 가린다(엣지 경로는 엣지가 이미 가린다)
    if (!r.ok && plan.secretKeys.length && typeof r.reason === 'string') {
      for (const k of plan.secretKeys) { const v = b.params?.[k]; if (typeof v === 'string' && v.length >= 4) r = { ...r, reason: r.reason.split(v).join('****') }; }
    }
    logAudit({ user: name, action: 'onefs.change', target: `${dev.id} ${String(dev.name || '').slice(0, 64)}`,
      detail: `${summary} 위험=${plan.risk === 'danger' ? '예' : '아니오'} 경로=${demo ? '데모' : (t(dev.agent) ? `엣지 ${dev.agent}` : '중앙')} 결과=${r.ok ? `성공 ${r.value?.status ?? ''}` : `${r.code || 'error'} ${String(r.reason || '').slice(0, 200)}`}`, ip: req.ip });
    // 시안 ③ 감사 로그 줄 — 방금 남긴 기록의 화면용 요약(비밀 · 본문 값 없음)
    const audit = { at: Date.now(), user: name, device: String(dev.name || dev.id).slice(0, 64), label: plan.label, result: r.ok ? '성공' : String(r.code || 'error') };
    res.status(r.ok ? 200 : (r.code === 'bad-input' ? 400 : 200)).json({ ...r, label: plan.label, risk: plan.risk, audit });
  });
}

/** 테스트용 — 진행 중 표지 비우기. */
export function _resetOnefsRouteForTest() { _changing.clear(); }
export { LIMITS as ONEFS_LIMITS, menuByKey as onefsMenuByKey, actionOf as onefsActionOf };

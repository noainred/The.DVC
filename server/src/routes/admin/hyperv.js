/**
 * 설정 › Hyper-V 등록·관리 라우트(v3.133) — `/api/admin/hyperv*`.
 *
 * 전부 `adminOnly` + **전체 범위 계정만**(`fullScopeOnlyWith`): 등록부는 전 법인 공용이고 SSH 자격증명을 다룬다. 범위 제한 관리자의
 *   '자기 법인만 등록' 은 이번 판에 없다(범위 밖 404 → 쓰기 밖 403 판정을 등록 · 수정 · 이동 전부에 걸어야 한다 — 다음 단계).
 * 데모 계정은 `auth/demoGuest.js READ_DENY`(/api/admin/hyperv)로 조회부터 막힌다(계정명이 실린다) — 실제 호스트에 닿는 접속 시험도 함께.
 *
 * 보안 규칙(server/CLAUDE.md):
 *  - 응답에 비밀번호를 싣지 않는다(registry.redact → hasPassword). 접속 시험 응답에도 계정 · 비밀번호가 없다.
 *  - **접속 시험이 저장 비밀번호를 쓸 때 접속처는 저장값으로 고정**한다 — 요청이 새 주소 · 계정 · 포트를 주면(= 접속처가 바뀌면) 저장 비밀번호를
 *    쓰지 않고 비밀번호 입력을 요구한다(저장 비밀번호가 요청이 고른 주소로 나가지 않게 — hypervAccessMoved 가 저장과 같은 판정).
 *  - 법인(vcenterId)은 실제로 있는 vCenter 여야 한다(스냅샷 · 등록부 어느 쪽이든) · 담당 엣지는 아는 이름만(pickAgent — 지어낸 이름으로 위임하지 않는다).
 */
import { store } from '../../store.js';
import { logAudit } from '../../audit.js';
import { auditChangeFields, withSecretChanges } from '../../auditChange.js';   // 전 · 후 값(비밀번호는 값 없이 ‘(바뀜)’ 만 — v3.111 A2)
import { adminOnly, fullScopeOnlyWith } from './shared.js';
import { listRegistry } from '../../vcenter/registry.js';
import { knownAgentNames } from '../../central/knownAgents.js';
import { pickAgent } from '../../cvp/formChoices.js';
import { secretProvided } from '../../util/secretCarry.js';
import { summarizeRegistryError } from '../../util/registryCore.js';
import { listDevices, saveDevice, deleteDevice, deviceInputIssue, getDeviceWithSecret, hypervAccessMoved, hostsOf, registryLoadError, registryWriteRefusal, HYPERV_HOSTS_MAX } from '../../hyperv/registry.js';
import { collectNow, testRegistration, pollOnce, hypervPollerStatus } from '../../hyperv/poller.js';
import { hypervEntries, listRow } from '../../hyperv/view.js';
import { edgeHypervStatus } from '../../central/hypervEdge.js';
import { isDemoId } from '../../mock/demo/hyperv.js';

const fullScopeOnly = fullScopeOnlyWith('Hyper-V 등록은 전 법인에 걸친 설정이라 전체 범위(vCenter 제한 없는) 계정만 다룰 수 있습니다.');

/** 법인 선택지 — 지금 보이는 vCenter(스냅샷) ∪ 등록부(아직 수집 전인 것). */
function corpChoices() {
  const m = new Map();
  for (const v of store.get()?.vcenters || []) if (v?.id) m.set(String(v.id), String(v.name || v.id));
  try { for (const v of listRegistry() || []) if (v?.id && !m.has(String(v.id))) m.set(String(v.id), String(v.name || v.id)); } catch { /* 등록부를 못 읽어도 스냅샷 쪽 목록으로 */ }
  return [...m].map(([id, name]) => ({ id, name }));
}

export function registerHypervAdmin(adminRouter) {
  adminRouter.get('/hyperv', adminOnly, fullScopeOnly, (_req, res) => {
    const rows = new Map(hypervEntries().map((e) => [e.reg.id, listRow(e)]));
    const regErr = registryLoadError();
    res.json({
      ok: true,
      devices: listDevices().map((d) => ({ ...d, status: rows.get(d.id) || null })),
      vcenters: corpChoices(), agents: knownAgentNames(), hostsMax: HYPERV_HOSTS_MAX,
      poller: hypervPollerStatus(), edges: edgeHypervStatus(),
      // 로드 오류는 요약만(원문 = 손상된 자격증명 파일 조각)
      ...(regErr ? { registryError: summarizeRegistryError(regErr)?.text || '등록부를 읽지 못했습니다' } : {}),
      // 읽기 오류(권한 · 디스크)는 원본이 그대로 있다 — 저장을 잠근다. 손상은 보존본으로 옮겨 뒀으므로 관리자 저장으로 새 목록을 시작할 수 있다(다른 등록부와 같은 규약 — util/registryCore.js).
      ...(regErr?.readError ? { registryLocked: true } : {}),
    });
  });

  // 등록 · 수정(body.id 가 있으면 수정).
  adminRouter.post('/hyperv', adminOnly, fullScopeOnly, (req, res) => {
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const refused = registryWriteRefusal();   // 읽기 오류 중에만 거절(409) — 손상(보존본으로 옮김)은 이 저장이 새 목록을 시작한다
    if (refused) return res.status(refused.status || 409).json(refused);
    const prev = body.id ? listDevices().find((d) => d.id === String(body.id)) : null;
    if (body.id && !prev) return res.status(404).json({ ok: false, reason: '없는 등록입니다.' });
    const vcenterId = String(body.vcenterId ?? prev?.vcenterId ?? '').trim();
    if (!corpChoices().some((v) => v.id === vcenterId)) return res.status(400).json({ ok: false, reason: '소속 법인(vCenter)을 목록에서 고르세요.' });
    const ag = pickAgent(body.agent ?? prev?.agent, knownAgentNames(), prev?.agent || '');
    if (ag.error) return res.status(400).json({ ok: false, reason: ag.error });
    const input = {
      ...(body.id ? { id: String(body.id) } : {}),
      name: body.name, vcenterId, kind: body.kind, hosts: body.hosts, username: body.username, sshPort: body.sshPort,
      enabled: body.enabled, note: body.note,
      agent: ag.value,
      ...(secretProvided(body.password) ? { password: String(body.password) } : {}),
    };
    const r = saveDevice(input);
    if (!r.ok) return res.status(r.status || 400).json(r);
    logAudit({ user: req.user?.username, action: body.id ? 'Hyper-V 등록 수정' : 'Hyper-V 등록', target: `${r.device.name}(${r.device.id})`,
      detail: `법인 ${r.device.vcenterId} · 호스트 ${r.device.hosts.length}대 · ${r.device.agent ? `엣지 ${r.device.agent}` : '중앙 직접'}${r.droppedSecrets ? ' · 접속처 변경으로 저장 비밀번호 폐기' : ''}`,
      // 전 · 후 값 — 등록부 공개 판본(hasPassword)끼리 견준다. 비밀번호만 바꾼 저장 · 접속처 변경으로 버린 비밀번호는 ‘(바뀜)’ 으로 더한다(값은 싣지 않는다).
      ...withSecretChanges(auditChangeFields(prev, r.device, { omit: ['updatedAt'] }), secretProvided(body.password) ? { password: '1' } : {}, ['password'], r.droppedSecrets || []) });
    res.json(r);
  });

  // 접속 시험 — 정적 경로를 `:id` 보다 먼저 등록한다.
  adminRouter.post('/hyperv/test', adminOnly, fullScopeOnly, async (req, res) => {
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const saved = body.id ? getDeviceWithSecret(String(body.id)) : null;
    if (body.id && !saved) return res.status(404).json({ ok: false, reason: '없는 등록입니다.' });
    if (saved && isDemoId(saved.id)) return res.status(400).json({ ok: false, reason: '데모(mock) 등록은 실제 호스트가 없어 접속 시험을 하지 않습니다.' });
    const reg = {
      id: saved?.id || 'test', name: String(body.name ?? saved?.name ?? '접속 시험'), vcenterId: String(body.vcenterId ?? saved?.vcenterId ?? 'test'),
      kind: body.kind ?? saved?.kind ?? (hostsOf(body.hosts).length > 1 ? 'cluster' : 'standalone'),
      hosts: body.hosts !== undefined ? hostsOf(body.hosts) : hostsOf(saved?.hosts),
      username: String(body.username ?? saved?.username ?? '').trim(), sshPort: Number((body.sshPort === '' ? null : body.sshPort) ?? saved?.sshPort ?? 22),   // 빈 포트 칸은 저장과 같이 기본값(Number('') 은 0 이다)
      password: secretProvided(body.password) ? String(body.password) : '',
    };
    // 엣지에 위임된 등록은 중앙이 직접 붙지 않는다(그 망에 닿지 않는 것이 보통이고, 닿더라도 수집 주체가 아니다).
    const ag = pickAgent(body.agent ?? saved?.agent, knownAgentNames(), saved?.agent || '');
    if (ag.error) return res.status(400).json({ ok: false, reason: ag.error });
    const agent = ag.value;
    if (agent) return res.status(409).json({ ok: false, delegated: true, reason: `엣지 '${agent}' 에 맡긴 등록은 중앙에서 접속 시험을 하지 않습니다 — 저장한 뒤 그 엣지의 다음 수집 결과(상태 칸)로 확인하세요.` });
    const issue = deviceInputIssue(reg);
    if (issue) return res.status(400).json({ ok: false, reason: issue });
    if (!reg.password) {
      // 저장 비밀번호는 접속처가 저장값 그대로일 때만(주소 추가 · 계정 · 포트 변경이면 쓰지 않는다)
      if (!saved || hypervAccessMoved(saved, reg)) return res.status(400).json({ ok: false, needPassword: true, reason: saved ? '접속 주소 · 계정 · 포트가 저장값과 달라 저장된 비밀번호를 쓰지 않습니다 — 비밀번호를 입력하세요.' : '비밀번호를 입력하세요.' });
      reg.password = saved.password || '';
    }
    const r = await testRegistration(reg);
    logAudit({ user: req.user?.username, action: 'Hyper-V 접속 시험', target: `${reg.name} · 호스트 ${reg.hosts.length}대`, detail: r.ok ? (r.partial ? '일부 성공' : '성공') : '실패' });
    res.status(r.ok ? 200 : 502).json(r);
  });

  adminRouter.post('/hyperv/collect-all', adminOnly, fullScopeOnly, async (req, res) => {
    const r = await pollOnce({ manual: true });
    logAudit({ user: req.user?.username, action: 'Hyper-V 전체 수집', target: `${r.devices ?? 0}건` });
    res.json(r);
  });

  adminRouter.post('/hyperv/:id/collect', adminOnly, fullScopeOnly, async (req, res) => {
    const dev = listDevices().find((d) => d.id === req.params.id);
    if (!dev) return res.status(404).json({ ok: false, reason: '없는 등록입니다.' });
    if ((dev.agent || '').trim()) return res.status(409).json({ ok: false, delegated: true, reason: `엣지 '${dev.agent}' 가 수집하는 등록입니다 — 그 엣지의 다음 주기에 갱신됩니다(중앙에서 바로 수집을 시키는 기능은 아직 없습니다).` });
    const r = await collectNow(dev.id);
    logAudit({ user: req.user?.username, action: 'Hyper-V 즉시 수집', target: `${dev.name}(${dev.id})`, detail: r.ok ? '성공' : `실패: ${String(r.reason || '').slice(0, 120)}` });
    res.status(r.ok ? 200 : 502).json(r);
  });

  adminRouter.delete('/hyperv/:id', adminOnly, fullScopeOnly, (req, res) => {
    const dev = listDevices().find((d) => d.id === req.params.id);
    const r = deleteDevice(req.params.id);
    if (!r.ok) return res.status(r.status || 404).json(r);   // 등록부 읽기 오류 중의 거절은 409(‘없는 등록’ 이 아니다)
    logAudit({ user: req.user?.username, action: 'Hyper-V 등록 삭제', target: `${dev?.name || ''}(${req.params.id})`, ...auditChangeFields(dev || null, null, { omit: ['updatedAt'] }) });
    res.json(r);
  });
}

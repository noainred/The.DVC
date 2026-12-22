// 설정 › 엣지 › 담당 엣지 이관(결정 D7 · 2026-12-19 — 사용자 '법인별 엣지 수는 유동적' · 카드 답 '엣지 이관 화면 하나').
//   스토리지 · SAN 스위치 · PDU · Veeam · CVP 등록부 · 법인 관리 vCenter(v3.111 V10 — corpAgent)의 담당 엣지를 한 화면에서 보고 한꺼번에 옮긴다. 본체는 edgemove/index.js.
//   게이트: 관리자 ∧ 조회 · 쓰기 모두 전체 범위(전 법인 장비가 한 목록이다) ∧ 관리자 판본(데모 계정에 실장비 이름 · 주소를 내리지 않는다).
//   중앙 전용 — 엣지 노드의 등록부는 중앙 사본이라(다음 pull 이 덮는다) 옮기기를 409 로 막는다.
import { config } from '../../config.js';
import { isAdminDetailUser } from '../../auth/demoGuest.js';
import { logAudit, logAuditMany, listAuditByActionPrefix } from '../../audit.js';
import { deleteFaultsExceptAgent } from '../../cvp/db.js';
import { adminOnly, fullReadWriteScopeOnlyWith } from './shared.js';
import { listAll, edgeSummary, pickTarget, groupItems, moveDevices, MAX_ITEMS } from '../../edgemove/index.js';
import { store } from '../../store.js';

const edgeMoveGate = fullReadWriteScopeOnlyWith('담당 엣지 이관은 전 법인 장비를 다루므로 조회 · 쓰기 모두 전체 범위(vCenter 제한 없는) 관리자만 할 수 있습니다.');
const edgeMoveDetailOnly = (req, res, next) => (isAdminDetailUser(req.user) ? next() : res.status(403).json({ ok: false, error: 'forbidden', reason: '담당 엣지 이관은 관리자 판본에서만 볼 수 있습니다.' }));
const isEdgeNode = () => !!config.agent?.centralUrl;

export function registerEdgeMove(adminRouter) {
  adminRouter.get('/edge-move', adminOnly, edgeMoveGate, edgeMoveDetailOnly, (_req, res) => {
    const all = listAll();
    const sum = edgeSummary(all.devices);
    res.json({ ok: true, isEdge: isEdgeNode(), maxItems: MAX_ITEMS, kinds: all.kinds, unreadable: all.unreadable, devices: all.devices, edges: sum.edges, central: sum.central });
  });

  // 결정 D7 모양('엣지 이관 화면 하나 — 일괄 이관 + 작업 기록', 12-19 · 12-22 '권고대로'): 이 화면에서 바로 지난 이관을 본다.
  //   원본은 작업 기록 하나(장비마다 한 줄 · 실패 · 건너뜀 포함) — 따로 저장하지 않는다. 보관 파일까지 최신 먼저 · 상한 200(그 이상은 설정 › 작업 기록 기간 조회).
  adminRouter.get('/edge-move/history', adminOnly, edgeMoveGate, edgeMoveDetailOnly, async (req, res) => {
    try {
      const limit = Math.max(1, Math.min(200, Math.floor(Number(req.query.limit)) || 100));
      const items = await listAuditByActionPrefix(['담당 엣지 이관'], { limit });
      res.json({ ok: true, limit, items, ...(items.partial ? { partial: true } : {}) });
    } catch (e) { console.warn(`[edge-move] 이관 기록 읽기 실패: ${String(e?.code || e?.name || 'error')}`); res.status(500).json({ ok: false, reason: '이관 기록을 읽지 못했습니다.' }); }   // 원문(경로 · 파일 조각)은 싣지 않는다
  });

  adminRouter.post('/edge-move', adminOnly, edgeMoveGate, edgeMoveDetailOnly, async (req, res) => {
    if (isEdgeNode()) return res.status(409).json({ ok: false, code: 'edge-node', reason: '이 포탈은 엣지입니다 — 담당 엣지는 중앙 포탈에서 바꿉니다(엣지의 등록부는 중앙 사본이라 다음 설정 받기에 되돌아갑니다).' });
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const { byKind, malformed, tooMany } = groupItems(body.items);
    if (tooMany) return res.status(400).json({ ok: false, reason: `한 번에 ${MAX_ITEMS}대까지 옮길 수 있습니다.` });
    if (!byKind.size) return res.status(400).json({ ok: false, reason: '옮길 장비를 고르세요.', ...(malformed ? { malformed } : {}) });
    const all = listAll();
    // 새 담당은 중앙이 아는 엣지만(반증 M2 — 등록부에만 남은 이름은 걷어낸 엣지일 수 있다).
    const known = edgeSummary(all.devices).edges.filter((e) => e.known).map((e) => e.name);
    const to = pickTarget(body.to, known);
    if (to === null) return res.status(400).json({ ok: false, reason: '새 담당은 중앙(직접 수집) 또는 중앙이 아는 엣지만 고를 수 있습니다.' });
    const { results } = moveDevices(byKind, to);
    const toText = to || '중앙(직접)';
    // 장비마다 한 줄(전후 값 — 결정 D11 '변경 이력 전후 값' · 반증 L4: 20대 상한 요약은 되돌릴 근거가 못 됐다). 한 번에 쓴다(logAuditMany).
    const lines = [];
    for (const r of results) {
      if (r.error) { lines.push({ user: req.user?.username, action: '담당 엣지 이관 실패', target: r.label, detail: `→ ${toText} · ${r.error}`, ip: req.ip || '' }); continue; }
      for (const c of r.changed) lines.push({ user: req.user?.username, action: '담당 엣지 이관', target: `${r.label} ${c.name} [${c.id}]`, detail: `${c.from || '중앙(직접)'} → ${toText}`, ip: req.ip || '' });
      const skipped = [r.same ? `이미 그 담당 ${r.same}` : '', r.missing ? `없음 ${r.missing}` : '', r.conflict?.length ? `같은 주소 중복으로 건너뜀 ${r.conflict.map((c) => `${c.name} [${c.id}]`).join(', ')}` : ''].filter(Boolean).join(' · ');
      if (skipped) lines.push({ user: req.user?.username, action: '담당 엣지 이관 건너뜀', target: r.label, detail: `→ ${toText} · ${skipped}`, ip: req.ip || '' });
    }
    if (lines.length) logAuditMany(lines); else logAudit({ user: req.user?.username, action: '담당 엣지 이관', target: '없음', detail: `→ ${toText} · 바뀐 장비 없음`, ip: req.ip || '' });
    // 반증 M3: CVP 의 옛 담당 열린 장애는 그 엣지가 다시 보내지 않으면 영구히 남는다(걷어낸 엣지) — 새 담당 행만 남기고 지운다.
    //   실패해도 이관은 이미 끝났다 — 결과에 밝히고 콘솔에 남긴다(다음 push · 삭제가 다시 정리할 기회).
    const cvpRes = results.find((r) => r.kind === 'cvp' && r.changed.length);
    let faultCleanup = null;
    if (cvpRes) {
      faultCleanup = { removed: 0, failed: 0 };
      for (const c of cvpRes.changed) {
        try { const x = await deleteFaultsExceptAgent(c.id, to); faultCleanup.removed += x.removed || 0; if (x.unavailable) faultCleanup.failed += 1; } catch (e) { faultCleanup.failed += 1; console.warn(`[edge-move] CVP 옛 담당 장애 정리 실패: ${String(e?.message || e).slice(0, 200)}`); }
      }
    }
    // v3.111(V10): 법인 관리 vCenter 의 담당이 바뀌면 스냅샷이 새 담당의 자료만 싣는다(siteInventoryForVc) — 바로 다시 만든다.
    if (results.some((r) => r.kind === 'vcenter' && r.changed.length)) store.refresh().catch(() => {});
    const failed = results.some((r) => r.error);
    res.status(failed && results.every((r) => r.error) ? 409 : 200).json({
      ok: !failed, to,
      results: results.map((r) => ({ ...r, changed: r.changed.length, changedIds: r.changed.map((c) => c.id) })),
      ...(malformed ? { malformed } : {}),
      ...(faultCleanup ? { cvpFaultCleanup: faultCleanup } : {}),
    });
  });
}

/**
 * routes/admin/localCollector.js — 로컬 수집 프로세스(설계 docs/design/cpu-stability R3-B, 2026-12-16).
 *
 * 권한: 조회는 관리자 · 전체 범위. 넘기기(쓰기)는 **설정 소유자 등급**(소유자 ∧ 전체 범위) — 이 동작은 vCenter 자격증명과
 *   봉인 키를 다른 프로세스 디렉터리에 쓰고, 전 법인 수집 방식(collectMode)을 바꾼다. 감사에 남긴다(비밀은 싣지 않는다).
 * 대상 디렉터리는 서버 env 하나(LOCAL_COLLECTOR_DIR)라 요청이 경로를 고르지 못한다(localCollector/assign.js).
 */
import { logAudit } from '../../audit.js';
import { store } from '../../store.js';
import { adminOnly, fullScopeOnlyWith, requireSettingsOwner } from './shared.js';
import { localCollectorStatus, probeLocalCollector, setLocalCollectorVcenters } from '../../localCollector/assign.js';
import { codeOf503 } from '../../util/persistent503.js';   // 지속 503(못 읽음) 표지를 응답 칸으로 옮긴다(랙 16회차 규약)

const fullScopeOnly = fullScopeOnlyWith('로컬 수집 프로세스는 전 법인 vCenter 수집 방식에 걸친 설정이라 전체 범위(vCenter 제한 없는) 계정만 쓸 수 있습니다.');

export function registerLocalCollector(adminRouter) {
  adminRouter.get('/local-collector', adminOnly, fullScopeOnly, async (_req, res) => {
    const st = localCollectorStatus();
    const probe = st.configured ? await probeLocalCollector(st.port) : null;
    res.json({ ok: true, ...st, probe });
  });

  adminRouter.put('/local-collector/vcenters', adminOnly, requireSettingsOwner, (req, res) => {
    const ids = req.body?.vcenterIds;
    const r = setLocalCollectorVcenters(ids);
    logAudit({
      user: req.user?.username, action: r.ok ? '로컬 수집 프로세스 vCenter 지정' : '로컬 수집 프로세스 vCenter 지정 실패',
      detail: r.ok ? `넘김 ${r.assigned.length}개(추가 ${r.added.join(',') || '-'} · 되돌림 ${r.removed.join(',') || '-'})` : String(r.reason || '').slice(0, 200),
      ip: req.ip || '',
    });
    if (!r.ok) return res.status(r.status || 500).json({ ok: false, reason: r.reason, removed: r.removed, ...codeOf503(r) });
    store.refresh().catch(() => {});
    res.json(r);
  });
}

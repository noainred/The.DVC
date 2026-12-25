/**
 * Hyper-V 조회 라우트(v3.133) — Platform 화면의 Hyper-V 카드 · 상세.
 *
 * 접근 규약(vCenter 조회와 같다):
 *  - 조회는 로그인 사용자. **범위(`scopedVcenterIds`)를 요청 값보다 먼저** 건다 — 등록의 법인(vcenterId)이 허용 범위에 없으면 목록에서 빠지고
 *    단건은 404(존재 은닉). 응답 캐시가 없으므로 범위별 캐시 키 문제도 없다(스냅샷은 메모리 조회라 싸다).
 *  - **호스트 접속 주소는 관리자 판본에만**(`isAdminDetailUser` — `role === 'admin'` 직접 비교 금지). 계정명·비밀번호는 이 라우트에 없다(관리 라우트 전용).
 *  - 등록 · 수정 · 삭제 · 접속 시험 · 지금 수집은 `routes/admin/hyperv.js`(관리자 + 전체 범위).
 */
import { requirePerm } from '../../auth/auth.js';
import { store } from '../../store.js';
import { scopedVcenterIds } from '../../auth/scope.js';
import { isAdminDetailUser } from '../../auth/demoGuest.js';
import { hypervEntries, listRow, maskHostError } from '../../hyperv/view.js';
import { hypervPollerStatus } from '../../hyperv/poller.js';

export function registerHyperv(api) {
  // 목록 — 카드 한 장에 필요한 요약만(호스트·VM 목록 없음).
  api.get('/hyperv', (req, res) => {
    const allowed = scopedVcenterIds(req.user, store.get());
    const admin = isAdminDetailUser(req.user);
    // 오류 문구의 접속 주소도 관리자 판본에만(address 필드만 빼면 문구로 샌다)
    const items = hypervEntries({ allowed }).map((e) => { const r = listRow(e); return admin || !r.error ? r : { ...r, error: maskHostError(r.error, e.reg.hosts) }; });
    res.json({ ok: true, items, intervalMs: hypervPollerStatus().intervalMs, at: Date.now() });
  });

  // 단건 — 호스트 · VM 목록 포함. 범위 밖 · 없는 id 는 같은 404.
  //   호스트 이름 · 시리얼 · VM 이름 · VM IP 가 실린다 — vSphere 인벤토리(routes/api/inventory.js)와 같은 기능 권한을 건다(역할에서 inv.* 를 뺀 현장).
  api.get('/hyperv/:id', requirePerm('inv.hosts'), requirePerm('inv.vms'), (req, res) => {
    const allowed = scopedVcenterIds(req.user, store.get());
    const e = hypervEntries({ allowed }).find((x) => x.reg.id === req.params.id);
    if (!e) return res.status(404).json({ ok: false, reason: 'Hyper-V 등록을 찾을 수 없습니다.' });
    const admin = isAdminDetailUser(req.user);
    const s = e.snap;
    res.json({
      ok: true, ...listRow(e), ...(admin ? {} : { error: maskHostError(listRow(e).error, e.reg.hosts) }), note: e.reg.note || '',
      // 주소는 관리자 판본에만 — 그 밖에는 필드를 빼고 뺐다고 밝힌다
      hosts: (s?.hosts || []).map((h) => { if (admin) return h; const { address, ...rest } = h; return rest.error ? { ...rest, error: maskHostError(rest.error, e.reg.hosts) } : rest; }),
      ...(admin ? {} : { addressHidden: true }),
      vms: s?.vms || [], vmsOmitted: s?.vmsOmitted || 0,
      clusterNodes: s?.clusterNodes || [], unlistedNodeNames: s?.unlistedNodes || [],
      durationMs: s?.durationMs ?? null, intervalMs: hypervPollerStatus().intervalMs,
    });
  });
}

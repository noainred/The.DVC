// 오프라인 포함 전체 내보내기 라우트(v3.86) — 특수 기능 '오프라인 포함 전체 내보내기'(도구 키 offline-export · 세그먼트 = 키 — auth/toolAccess.js).
// 사용자 요청(2026-12-07): "포탈에서 vcenter 데이터를 가지고 있으니까 특수기능에 off 라인 상태를 포함한 모든 정보를 온라인과 동일한 상태로 export 하는 기능"
//   → 시안 https://claude.ai/artifact/A1ihzHLmLUU8gXjzJEfLvz · docs/design/offline-inventory-export/(컨펌 '구현해' — 결정 D1~D8 권장안).
//
// 게이트:
//   · 조회(GET — vCenter · 세대 · 보관 상태): 관리자 + tools 권한. 범위 계정은 자기 vCenter 만(조회 밖은 목록에 없다) · 등록 해제된 vCenter 는 전체 범위만.
//   · 내려받기(POST zip): + data.csv(내보내기 규약) · 범위 밖 vCenter 는 404(존재 미노출 — v2.207) · 관리자 판본은 isAdminDetailUser 만 ·
//     무거운 내보내기 동시 1건(exportBusy) · 감사 한 줄(누가 · 어느 vCenter · 어느 시점 — 응답 본문 · 주소는 싣지 않는다).
//   · 보관 설정 저장 · 세대 삭제: + 전체 범위 + 설정 소유자(requireSettingsOwner) — 판 표지(rev)가 지금 판과 같을 때만.
// 못 읽음: 설정 파일 · 보관 색인을 못 읽으면 503(settingsUnreadable · archiveUnreadable — 빈 목록을 내려보내지 않는다).
import { fullScopeOnlyWith, requireSettingsOwner, settingsOwnerGradeDenial } from '../admin/shared.js';
import { requireRole, requirePerm } from '../../auth/auth.js';
import { scopedVcenterIds, isFullReadWriteScope } from '../../auth/scope.js';
import { isAdminDetailUser } from '../../auth/demoGuest.js';
import { acquireExport } from '../../util/exportBusy.js';
import { fileStamp, DAY_OFFSET_MIN } from '../../util/dayKey.js';
import { store } from '../../store.js';
import { samplingUnreadReasons } from '../../metrics/sampler.js';   // 긴급중단으로 얼어 있는 스냅샷은 '지금 값 아님'(stopped — 5축 S1)
import { inventoryUnreadReason } from '../../vmtrack/diff.js';
import { vcCollectedAtOf } from '../../publicapi/time.js';
import { KIND_TEXT, WHY_TEXT, vcStateOf, currentLiveOf } from '../../invarchive/rules.js';
import { index, indexError, ensureIndex } from '../../invarchive/store.js';
import { archiveStatus, archiveLoadError, loadArchiveSettings, saveArchiveSettings, deleteGenByOwner } from '../../invarchive/service.js';
import { EXPORT_FILES, DEFAULT_FILES, ITEMS_MAX, parseSource, buildOfflineZip } from '../../invarchive/export.js';

const adminOnly = requireRole('admin');
const toolsPerm = requirePerm('tools');
const csvPerm = requirePerm('data.csv');
const fullScopeOnly = fullScopeOnlyWith('인벤토리 보관 설정 · 세대 삭제는 전 vCenter 보관본을 다루므로 전체 범위(vCenter 제한 없는) 계정만 할 수 있습니다.');
const objOf = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

/**
 * 못 읽음 응답(지속 503 표지 — util/persistent503.js) 또는 null. 색인은 **다시 세우기 · 기동 정리가 끝난 것**을 본다(ensureIndex — 반증 2회차 2-8:
 * 기동 직후 첫 틱 전 조회가 '보관본 없음' 200 · 세대 404 였다).
 */
async function unreadable() {
  const le = archiveLoadError();
  if (le) return { status: 503, body: { ok: false, code: 'settingsUnreadable', error: `인벤토리 보관 설정 파일을 읽지 못했습니다(${le.readError ? '읽기 오류 — 원본은 그대로 있습니다' : '손상 — 서비스 점검에서 확인'}).` } };
  if (!(await ensureIndex()) || !index()) return { status: 503, body: { ok: false, code: 'archiveUnreadable', error: `보관 색인을 읽지 못했습니다(${indexError()?.code || '읽기 오류'}) — 보관본을 잃지 않게 쓰지도 내보내지도 않습니다(원본은 그대로 있습니다).` } };
  return null;
}
/**
 * 보관 설정 저장 · 세대 삭제를 할 수 있는가 — 그 라우트 게이트와 같은 판정(화면이 버튼을 잠근다 · 5축): fullScopeOnly(쓰기 — 인증을 꺼도 조회 · 쓰기 전체 범위) +
 * requireSettingsOwner(소유자 등급). 판정이 던지면 못 한다.
 */
function canManageOf(req, snap) {
  try { return !settingsOwnerGradeDenial(req) && isFullReadWriteScope(req.user, snap); } catch { return false; }
}

/** 요청자가 볼 수 있는 vCenter — { allowed:Set|null, removedVisible:boolean }. */
const viewOf = (req, snap) => { const allowed = scopedVcenterIds(req.user, snap); return { allowed, removedVisible: !allowed }; };

export function registerOfflineExport(api) {
  /** 화면 — 지금 vCenter(상태 · 기본 시점) · 보관 세대 · 추적 기록 유무 · 보관 상태 · 설정. */
  api.get('/tools/offline-export', adminOnly, toolsPerm, async (req, res) => {
    const u = await unreadable();
    if (u) return res.status(u.status).set('Cache-Control', 'no-store').json(u.body);
    const snap = store.get();
    const { allowed, removedVisible } = viewOf(req, snap);
    const st = archiveStatus({ allowed, removedVisible });
    const why = samplingUnreadReasons(snap);
    const now = Date.now();
    const vmN = new Map(); for (const v of snap.vms || []) vmN.set(v.vcenterId, (vmN.get(v.vcenterId) || 0) + 1);
    const hostN = new Map(); for (const h of snap.hosts || []) hostN.set(h.vcenterId, (hostN.get(h.vcenterId) || 0) + 1);
    let roster = new Set();
    try { roster = new Set(await (await import('../../vmtrack/db.js')).rosterVcenters()); } catch { roster = new Set(); }
    const archived = new Map(st.vcs.map((v) => [v.id, v]));
    // vCenter 한 줄씩(id 가 겹치지 않게 — 반증 M5: 다시 등록된 vCenter 가 두 줄로 나와 화면의 고름이 겹쳤다).
    //   등록된 것(비활성 포함 — 비활성의 보관본도 내보낼 수 있어야 한다) → 등록부에 없는 보관본(전체 범위만 — 등록 해제)
    const rows = []; const listed = new Set();
    for (const vc of snap.vcenters || []) {
      if (!vc || vc.id == null || (allowed && !allowed.has(vc.id)) || listed.has(String(vc.id))) continue;
      listed.add(String(vc.id));
      const s = vc.status === 'disabled' ? { state: 'disabled', at: null } : vcStateOf(vc, vmN.get(vc.id) || 0, { unreadWhy: (x) => why.get(String(x.id)) || null, unreadReason: inventoryUnreadReason, collectedAt: (x) => vcCollectedAtOf(x, snap) });
      const a = archived.get(String(vc.id));
      const known = s.state === 'fresh' || s.state === 'old';
      // '지금 값' 의 실시간 칸 — 내보내기와 같은 판정 하나(rules.currentLiveOf · 화면은 그리기만 — 5축 F7 · T5)
      const live = vc.status === 'disabled' ? { mode: 'none' } : currentLiveOf(vc, s, index()?.vcs[String(vc.id)] || null, now);
      rows.push({ id: vc.id, name: vc.name || vc.id, region: vc.location?.region || '', registered: true,
        now: { state: s.state, at: s.at, why: s.why || null, whyText: s.why ? (WHY_TEXT[s.why] || s.why) : null, vms: known ? (vmN.get(vc.id) || 0) : null, hosts: known ? (hostN.get(vc.id) || 0) : null, live },
        archive: a ? { state: a.state, downAt: a.downAt, inbox: a.inbox, gens: a.gens } : null, roster: roster.has(String(vc.id)) });
    }
    if (removedVisible) {
      for (const a of st.vcs) {
        if (listed.has(a.id)) continue;
        listed.add(a.id);
        rows.push({ id: a.id, name: a.name, region: '', registered: false, now: { state: 'removed', at: null, why: null, vms: null, hosts: null, live: { mode: 'none' } }, archive: { state: a.state, downAt: a.downAt, removedAt: a.removedAt, inbox: null, gens: a.gens }, roster: false });
      }
    }
    const { vcs: _v, ...status } = st;
    res.set('Cache-Control', 'no-store').json({ ok: true, offsetMin: DAY_OFFSET_MIN, files: EXPORT_FILES, defaultFiles: DEFAULT_FILES, itemsMax: ITEMS_MAX, kindText: KIND_TEXT,
      adminEdition: isAdminDetailUser(req.user), canManage: canManageOf(req, snap), status, vcenters: rows });
  });

  /** 압축 파일 내려받기 — { items:[{ vcenterId, source }], files?, edition? }. */
  api.post('/tools/offline-export/zip', adminOnly, toolsPerm, csvPerm, async (req, res) => {
    res.locals.perfExpectSlow = true;
    const u = await unreadable();
    if (u) return res.status(u.status).json(u.body);
    const b = objOf(req.body);
    const itemsIn = Array.isArray(b.items) ? b.items : [];
    if (!itemsIn.length || itemsIn.length > ITEMS_MAX) return res.status(400).json({ error: `vCenter 를 1~${ITEMS_MAX}곳 고르세요.`, field: 'items' });
    const files = Array.isArray(b.files) ? b.files.filter((f) => EXPORT_FILES.includes(f)) : DEFAULT_FILES.slice();
    if (!files.length) return res.status(400).json({ error: '내보낼 파일을 하나 이상 고르세요.', field: 'files' });
    const edition = b.edition === 'admin' ? 'admin' : 'normal';
    if (edition === 'admin' && !isAdminDetailUser(req.user)) return res.status(403).json({ error: '관리자 판본은 관리자 상세 권한이 있는 계정만 받을 수 있습니다 — 일반 판본으로 받으세요.' });
    const snap = store.get();
    const { allowed, removedVisible } = viewOf(req, snap);
    const known = new Map((snap.vcenters || []).map((v) => [String(v.id), v]));
    const idx = index();
    const items = []; const seen = new Set();
    for (const it of itemsIn) {
      const o = objOf(it);
      const vcId = typeof o.vcenterId === 'string' ? o.vcenterId.slice(0, 256) : '';
      const src = parseSource(o.source);
      if (!vcId || !src.ok) return res.status(400).json({ error: src.ok ? 'vcenterId(글자)가 필요합니다.' : src.error, field: 'items' });
      if (seen.has(vcId)) return res.status(400).json({ error: '같은 vCenter 를 두 번 골랐습니다.', field: 'items' });
      seen.add(vcId);
      const registered = known.has(vcId);
      // 범위 밖 · 모르는 vCenter 는 404(존재를 흘리지 않는다). 등록 해제된 vCenter 의 보관본은 전체 범위만.
      if ((allowed && !allowed.has(vcId)) || (!registered && !(removedVisible && idx.vcs[vcId]))) return res.status(404).json({ error: 'vCenter 를 찾을 수 없습니다.', field: 'items' });
      if (src.kind === 'gen' && !idx.vcs[vcId]?.gens.some((g) => g.id === src.genId)) return res.status(404).json({ error: '그 보관 세대가 없습니다(그사이 지워졌을 수 있습니다 — 새로 불러오세요).', field: 'items' });
      if (src.kind === 'current' && !registered) return res.status(400).json({ error: '등록 해제된 vCenter 는 지금 값이 없습니다 — 보관 세대를 고르세요.', field: 'items' });
      if (src.kind === 'current' && known.get(vcId)?.status === 'disabled') return res.status(400).json({ error: '비활성 vCenter 는 지금 값이 없습니다 — 보관 세대를 고르세요.', field: 'items' });
      items.push({ vcenterId: vcId, source: o.source, name: known.get(vcId)?.name || idx.vcs[vcId]?.name || vcId });
    }
    const lock = acquireExport('offline-export.zip', req);
    if (!lock.ok) return res.status(lock.status).json(lock.body);
    const ac = new AbortController();
    res.on('close', () => { if (!res.writableFinished) ac.abort(); });
    try {
      const r = await buildOfflineZip({ items, files, edition, signal: ac.signal });
      if (ac.signal.aborted) return;
      res.locals.auditDetail = `${edition === 'admin' ? '관리자' : '일반'} 판본 · ${items.map((x) => `${x.name}=${x.source}`).join(' · ').slice(0, 600)} · 파일 ${r.entries.length}개 · ${(r.buffer.length / 1048576).toFixed(1)}MB`;
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="offline-export_${fileStamp().replace(/[^0-9A-Za-z_-]/g, '')}.zip"`);
      res.setHeader('Cache-Control', 'no-store');
      res.send(r.buffer);
    } catch (e) {
      if (ac.signal.aborted || e?.code === 'aborted') return;
      if (!res.headersSent) res.status(500).json({ error: `압축 파일을 만들지 못했습니다(${String(e?.message || e).slice(0, 200)}).` });
    } finally { lock.release(); }
  });

  /** 보관 설정 저장 — { settings, rev }. */
  api.put('/tools/offline-export/settings', adminOnly, fullScopeOnly, toolsPerm, requireSettingsOwner, (req, res) => {
    const b = objOf(req.body);
    if (typeof b.rev !== 'string' || !b.rev) return res.status(400).json({ error: '설정 판 표지(rev)가 없습니다 — 화면을 새로 불러온 뒤 저장하세요.', field: 'rev' });
    const r = saveArchiveSettings(objOf(b.settings), b.rev);
    if (!r.ok) return res.status(r.status).json({ error: r.error, ...(r.code ? { code: r.code } : {}), ...(r.field ? { field: r.field } : {}) });
    const s = r.settings;
    res.locals.auditDetail = `보관 ${s.enabled ? '켜짐' : '꺼짐'} · 최근본 ${s.latestIntervalMin}분 · 일 세대 ${s.dailyTime} ${s.dailyKeepDays}일 · 장애/급변 ${s.eventKeepDays}일 · 급변 ${s.dropPct}% · 상한 ${s.maxMB}MB · 실시간 칸 ${s.liveDaily ? '보관' : '안 함'}`;
    res.json({ ok: true, settings: s, rev: r.rev });
  });

  /** 세대 삭제(설정 소유자) — ?vcenterId=&id= (웹 delJson 은 본문을 싣지 않는다). */
  api.delete('/tools/offline-export/gen', adminOnly, fullScopeOnly, toolsPerm, requireSettingsOwner, async (req, res) => {
    const q = objOf(req.query);
    const vcId = typeof q.vcenterId === 'string' ? q.vcenterId.slice(0, 256) : '';
    const id = typeof q.id === 'string' ? q.id.slice(0, 48) : '';
    if (!vcId || !id) return res.status(400).json({ error: 'vcenterId · id 가 필요합니다.' });
    const u = await unreadable();
    if (u) return res.status(u.status).json(u.body);
    const r = await deleteGenByOwner(vcId, id);
    if (!r.ok && r.status === 503) { const u2 = await unreadable(); return res.status(503).json(u2?.body || { ok: false, code: 'archiveUnreadable', error: '보관 색인을 읽지 못했습니다.' }); }
    if (!r.ok) return res.status(404).json({ error: '그 세대가 없습니다.' });
    const e = index()?.vcs[vcId];
    res.locals.auditDetail = `보관 세대 삭제 · ${e?.name || vcId} · ${id}`;
    res.json({ ok: true });
  });
}

/** 설정 화면 · 서비스 점검이 쓰는 현재 설정(라우트 밖). */
export const offlineExportSettings = () => loadArchiveSettings();

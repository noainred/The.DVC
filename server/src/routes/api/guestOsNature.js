/**
 * routes/api/guestOsNature.js — 실제 OS · VM 성격 수동 지정(v3.80 · 설계 docs/design/real-os-nature · 사용자 컨펌 2026-12-06 '모두 제안대로').
 *
 *   GET  /tools/guest-os/nature         지정 목록(범위 안만 · 지정자 · 사유는 관리자 판본만 · 상태 — 정상 · 다시 확인 · 정리 대상 · 모름)
 *   PUT  /tools/guest-os/nature         여러 VM 의 성격을 한 번에 정하거나(appliance · general) 되돌린다(auto) — 관리자 · 쓰기 범위 · 사유 필수(결정 ②)
 *   POST /tools/guest-os/nature/review  '다시 확인함' — 확인 날짜만 새로 적는다
 *
 * 규약(server/CLAUDE.md): 조회는 scopedVcenterIds 교집합 · 쓰기는 VM 마다 조회 밖 404 → 쓰기 밖 403(writeScopedVcenterIds) — **하나라도 걸리면 아무것도 바꾸지 않는다** ·
 *   권한 판정이 모양 검사보다 먼저(165회차 — 대상 목록 모양만 먼저 본다) · 판 전제(expectRev)가 다르면 409 'nature-changed' · 파일을 못 읽으면 503 'natureUnreadable' ·
 *   감사는 VM 마다 한 줄(os.nature) · 지정은 중앙에서만(엣지 포탈은 409 'central-only' — 설계 §6).
 * 열쇠는 vCenter id + instanceUuid(결정 ⑤) — 고유 ID 를 읽지 못한 VM(REST 수집 · 자리표시)은 지정할 수 없다(400 'no-key').
 */
import { requirePerm, requireRole } from '../../auth/auth.js';
import { scopedVcenterIds, inUserScope, inUserWriteScope, writeScopedVcenterIds } from '../../auth/scope.js';
import { isAdminDetailUser } from '../../auth/demoGuest.js';
import { logAuditMany } from '../../audit.js';
import { store } from '../../store.js';
import { buildOsActualVms, pickMemoFor } from '../../inventory/osActual.js';
import { osLatestBatch, osLatestByKey, osChangesByKey, osOnEdge } from '../../inventory/osRecorder.js';
import { guestOsOf, pruneScopeOf, registryVcIds } from '../../inventory/osStore.js';
import { samplingUnreadReasons } from '../../metrics/sampler.js';
import { restCollected } from '../../inventory/vcSource.js';
import { natureUuidOf, natureKey, MANUAL_NATURES } from '../../inventory/vmNature.js';
import { natureLookup, setNatures, reviewNatures, natureTargetsIssue, natureRev, NATURE_MAX, NATURE_BATCH_MAX, NATURE_REASON_MAX, NATURE_PRODUCT_MAX } from '../../inventory/natureManual.js';
import { natureRows } from '../../inventory/natureView.js';
import { codeOf503 } from '../../util/persistent503.js';

const NATURE_TEXT = Object.freeze({ appliance: '어플라이언스', general: '일반 VM', auto: '자동 판정으로 되돌리기' });
const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
const CENTRAL_ONLY = Object.freeze({ ok: false, code: 'central-only', reason: 'VM 성격은 중앙 포탈에서 지정합니다 — 이 포탈은 법인 엣지입니다.' });
const NOT_FOUND = Object.freeze({ ok: false, reason: '찾을 수 없습니다.' });
const OUT_OF_WRITE = Object.freeze({ ok: false, reason: '쓰기 범위 밖 vCenter 의 VM 이 들어 있습니다 — 아무것도 바꾸지 않았습니다.' });

/** 스냅샷의 (vCenter, VM id) → VM · (vCenter, 고유 ID) → VM — 요청 하나에서 한 번. */
function vmIndex(snap) {
  const byId = new Map(); const byKey = new Map();
  const rest = new Set((snap?.vcenters || []).filter((vc) => vc && vc.id != null && restCollected(vc)).map((vc) => String(vc.id)));
  for (const vm of snap?.vms || []) {
    if (!vm || vm.vcenterId == null || vm.id == null) continue;
    byId.set(`${vm.vcenterId}\n${vm.id}`, vm);
    const u = rest.has(String(vm.vcenterId)) ? null : natureUuidOf(vm);
    if (u) byKey.set(natureKey(String(vm.vcenterId), u), vm);
  }
  return { byId, byKey, rest };
}

/**
 * 요청의 대상 → { vcenterId, uuid, vmId, vmName, expectRev } — VM id 로 오면 스냅샷에서 고유 ID 를 찾는다(지정 · 되돌리기), 고유 ID 로 오면(지정 목록 — VM 이 없어도) 그대로.
 * 조회 밖 · 없는 VM 은 404, 쓰기 밖은 403 — 하나라도 걸리면 그 상태로 거절(일부만 바꾸지 않는다). 고유 ID 없는 VM 은 400 'no-key'.
 * @returns {{ ok:true, targets:object[] } | { ok:false, status:number, body:object }}
 */
function resolveTargets(req, snap, raw, { allowMissing }) {
  const idx = vmIndex(snap);
  const { map } = natureLookup();
  const out = [];
  let outOfWrite = false; let noKey = 0;
  for (const t of raw) {
    const vcenterId = str(t.vcenterId, 200);
    const vmId = typeof t.vmId === 'string' ? t.vmId.slice(0, 200) : null;
    let uuid = typeof t.uuid === 'string' ? t.uuid.slice(0, 64) : null;
    let vm = null;
    if (vmId != null) {
      vm = idx.byId.get(`${vcenterId}\n${vmId}`) || null;
      if (!vm || !inUserScope(req.user, snap, vcenterId)) return { ok: false, status: 404, body: NOT_FOUND };
      uuid = idx.rest.has(vcenterId) ? null : natureUuidOf(vm);
    } else {
      // 고유 ID 로 — VM 이 스냅샷에 있거나(지정 목록에서 고름) 그 지정이 지금 목록에 있어야 한다(VM 이 지워진 지정 되돌리기 · 다시 확인)
      if (!vcenterId || !uuid || !inUserScope(req.user, snap, vcenterId)) return { ok: false, status: 404, body: NOT_FOUND };
      vm = idx.byKey.get(natureKey(vcenterId, uuid)) || null;
      if (!vm && !(allowMissing && map.has(natureKey(vcenterId, uuid)))) return { ok: false, status: 404, body: NOT_FOUND };
    }
    if (!inUserWriteScope(req.user, snap, vcenterId)) outOfWrite = true;
    if (!uuid) { noKey += 1; continue; }
    out.push({ vcenterId, uuid, vmId: vm ? String(vm.id) : (map.get(natureKey(vcenterId, uuid))?.vmId || null), vmName: vm ? (vm.name || '') : (map.get(natureKey(vcenterId, uuid))?.vmName || ''),
      expectRev: Object.hasOwn(t, 'expectRev') ? t.expectRev : undefined });
  }
  if (outOfWrite) return { ok: false, status: 403, body: OUT_OF_WRITE };
  if (noKey) return { ok: false, status: 400, body: { ok: false, code: 'no-key', reason: `VM 고유 ID 를 읽지 못한 VM ${noKey}대는 지정할 수 없습니다 — 아무것도 바꾸지 않았습니다.` } };
  return { ok: true, targets: out };
}

/** 요청 본문의 대상 목록 모양(범위 판정 전 — 대상을 알아야 범위를 본다). */
function rawTargets(b) {
  const raw = Array.isArray(b?.targets) ? b.targets : null;
  if (!raw || !raw.length) return { error: '바꿀 VM 을 고르세요.' };
  if (raw.length > NATURE_BATCH_MAX) return { error: `한 번에 ${NATURE_BATCH_MAX}대까지 바꿀 수 있습니다.` };
  if (raw.some((t) => !isObj(t) || typeof t.vcenterId !== 'string' || !t.vcenterId || (typeof t.vmId !== 'string' && typeof t.uuid !== 'string'))) return { error: 'VM 을 알 수 없습니다.' };
  return { raw };
}

const day = (ms) => { const d = new Date(ms); return Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : '—'; };
const natureText = (n) => NATURE_TEXT[n] || n || '—';
function auditLines(changed, { user, ip, what, review }) {
  const n = changed.length;
  return changed.map((c, i) => {
    const vm = c.after?.vmName || c.before?.vmName || c.target?.vmName || c.target?.uuid;
    const of = n > 1 ? `(여러 건 ${n}건 중 ${i + 1})` : '';
    const detail = review
      ? `성격 지정 다시 확인함${of} — ${natureText(c.before?.nature)} · 지정 ${day(c.before?.at)} · 사유: ${c.before?.reason || '—'}`
      : what.nature === 'auto'
        ? `성격 지정 지움 — 자동 판정으로${of} · 지웠던 지정: ${natureText(c.before?.nature)}(${c.before?.by || '—'} · ${day(c.before?.at)}) · 사유: ${c.before?.reason || '—'}`
        : `성격 지정 ${natureText(what.nature)}${c.after?.product ? `(${c.after.product})` : ''}${of}${c.before ? ` · 앞 지정: ${natureText(c.before.nature)}` : ''} · 사유: ${c.after?.reason || '—'}`;
    return { user, ip, action: 'os.nature', target: `${c.target?.vcenterId}/${vm}`, detail };
  });
}

export function registerGuestOsNature(api) {
  // 지정 목록 — 범위 안 지정만(vCenter 귀속이 있는 데이터) · 전체 건수는 전체 범위 계정에만(범위 밖 지정 수를 흘리지 않는다)
  api.get('/tools/guest-os/nature', requirePerm('tools'), (req, res) => {
    const snap = store.get();
    const allowed = scopedVcenterIds(req.user, snap);
    const admin = isAdminDetailUser(req.user);
    const writable = admin ? writeScopedVcenterIds(req.user, snap) : new Set();
    const { map, unreadable } = natureLookup();
    const entries = [...map.values()].filter((e) => !allowed || allowed.has(e.vcenterId));
    let vms = snap.vms; let vcs = snap.vcenters;
    if (allowed) { vms = vms.filter((v) => allowed.has(v.vcenterId)); vcs = vcs.filter((v) => allowed.has(v.id)); }
    const vcNames = new Map(vcs.map((v) => [String(v.id), v.name || null]));
    const latestOf = osLatestBatch();
    const list = buildOsActualVms(vms, vcs, { latestOf, guestOf: guestOsOf, memo: pickMemoFor(snap), vcNames, chip: 'manual', natures: map, limit: NATURE_MAX });
    const rowsByVm = new Map(list.items.map((r) => [`${r.vcenterId}\n${r.id}`, r]));
    const idx = vmIndex(snap);
    let scope = null;
    try { scope = pruneScopeOf(snap, { registryIds: registryVcIds(), unread: samplingUnreadReasons(snap) }); } catch { scope = null; }
    const rows = natureRows(entries, { vmByKey: idx.byKey, rowsByVm, scope, restVc: idx.rest, latestOf: osLatestByKey, changesOf: osChangesByKey, now: Date.now(), admin,
      writable: admin ? writable : new Set(), vcNames });
    res.json({ ok: true, rows, unreadable, canDesignate: admin && !osOnEdge(), detail: admin, central: !osOnEdge(), max: NATURE_MAX, batchMax: NATURE_BATCH_MAX, reasonMax: NATURE_REASON_MAX, productMax: NATURE_PRODUCT_MAX,
      total: allowed ? null : map.size, ...(latestOf ? {} : { storeUnavailable: true }) });
  });

  api.put('/tools/guest-os/nature', requireRole('admin'), requirePerm('tools'), (req, res) => {
    if (osOnEdge()) return res.status(409).json(CENTRAL_ONLY);
    const b = isObj(req.body) ? req.body : {};
    const rt = rawTargets(b);
    if (rt.error) return res.status(400).json({ ok: false, reason: rt.error });
    const snap = store.get();
    const nature = b.nature;
    // 범위 판정이 먼저(165회차) — 되돌리기는 VM 이 지워진 지정도(지정 목록 · 고유 ID)
    const r = resolveTargets(req, snap, rt.raw, { allowMissing: nature === 'auto' });
    if (!r.ok) return res.status(r.status).json(r.body);
    if (nature !== 'auto' && !MANUAL_NATURES.includes(nature)) return res.status(400).json({ ok: false, reason: '성격은 어플라이언스 · 일반 VM · 자동 판정 중 하나입니다.', field: 'nature' });
    if (r.targets.some((t) => t.expectRev === undefined)) return res.status(400).json({ ok: false, reason: '‘expectRev’(화면이 본 판 — 지정이 없었으면 null)가 필요합니다.', field: 'expectRev' });
    const issue = natureTargetsIssue(r.targets);
    if (issue) return res.status(400).json({ ok: false, reason: issue });
    const what = { nature, product: typeof b.product === 'string' ? b.product : '', reason: typeof b.reason === 'string' ? b.reason : '' };
    const out = setNatures(r.targets, what, req.user?.username);
    if (!out.ok) return res.status(out.status).json({ ok: false, reason: out.reason, ...(out.field ? { field: out.field } : {}), ...(out.code && out.status !== 503 ? { code: out.code } : {}), ...codeOf503(out) });
    if (out.changed.length) logAuditMany(auditLines(out.changed, { user: req.user?.username, ip: req.ip, what }));
    res.json({ ok: true, changed: out.changed.length, items: out.changed.map((c) => ({ vcenterId: c.target.vcenterId, uuid: c.target.uuid, rev: c.after ? natureRev(c.after) : null })) });
  });

  api.post('/tools/guest-os/nature/review', requireRole('admin'), requirePerm('tools'), (req, res) => {
    if (osOnEdge()) return res.status(409).json(CENTRAL_ONLY);
    const b = isObj(req.body) ? req.body : {};
    const rt = rawTargets(b);
    if (rt.error) return res.status(400).json({ ok: false, reason: rt.error });
    if (rt.raw.some((t) => typeof t.uuid !== 'string')) return res.status(400).json({ ok: false, reason: '다시 확인은 지정 목록의 VM(고유 ID)으로 보냅니다.' });
    const snap = store.get();
    const r = resolveTargets(req, snap, rt.raw, { allowMissing: true });
    if (!r.ok) return res.status(r.status).json(r.body);
    if (r.targets.some((t) => t.expectRev === undefined || t.expectRev === null)) return res.status(400).json({ ok: false, reason: '‘expectRev’(화면이 본 판)가 필요합니다.', field: 'expectRev' });
    const out = reviewNatures(r.targets, req.user?.username);
    if (!out.ok) return res.status(out.status).json({ ok: false, reason: out.reason, ...(out.code && out.status !== 503 ? { code: out.code } : {}), ...codeOf503(out) });
    logAuditMany(auditLines(out.changed, { user: req.user?.username, ip: req.ip, review: true }));
    res.json({ ok: true, changed: out.changed.length, items: out.changed.map((c) => ({ vcenterId: c.target.vcenterId, uuid: c.target.uuid, rev: natureRev(c.after) })) });
  });
}

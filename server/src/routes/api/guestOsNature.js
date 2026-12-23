/**
 * routes/api/guestOsNature.js — 실제 OS · VM 성격 수동 지정(v3.80 · 설계 docs/design/real-os-nature · 사용자 컨펌 2026-12-06 '모두 제안대로').
 *
 *   GET  /tools/guest-os/nature         지정 목록(범위 안만 · 지정자 · 사유는 관리자 판본만 · 상태 — 정상 · 다시 확인 · 정리 대상 · 모름)
 *   PUT  /tools/guest-os/nature         여러 VM 의 성격을 한 번에 정하거나(appliance · general) 되돌린다(auto) — 관리자 · 쓰기 범위 · 사유 필수(결정 ②)
 *   POST /tools/guest-os/nature/review  '다시 확인함' — 확인 날짜만 새로 적는다
 *   POST /tools/guest-os/nature/preview 저장 전 미리 보기(읽기성 — Summary 지원 상태 칸의 지정 전후 수 · 서버 판정 함수 한 벌)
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
import { buildOsActual, buildOsActualVms, pickMemoFor, seenOfVm } from '../../inventory/osActual.js';
import { osLatestBatch, osChangesSinceByKey, osOnEdge } from '../../inventory/osRecorder.js';
import { guestOsOf } from '../../inventory/osStore.js';
import { natureUuidOf, natureKey, MANUAL_NATURES } from '../../inventory/vmNature.js';
import { natureLookup, natureState, issueCountsOf, corruptNowOf, natureGenKey, setNatures, reviewNatures, natureTargetsIssue, natureRev, natureField, NATURE_MAX, NATURE_BATCH_MAX, NATURE_REASON_MAX, NATURE_PRODUCT_MAX, NATURE_NAME_MAX } from '../../inventory/natureManual.js';
import { natureRows, naturePresenceOf, natureVcUnread, shownOsDiffers, labelText, NATURE_REVIEW_AFTER_MS } from '../../inventory/natureView.js';
import { lastSeenInRoster } from '../../vmtrack/db.js';
import { natureContextOf } from './natureContext.js';
import { memoJson, scopeKey } from './shared.js';
import { scopeSig } from '../../util/scopeSig.js';
import { codeOf503 } from '../../util/persistent503.js';
import { dayKey } from '../../util/dayKey.js';   // 감사 줄의 날짜도 포탈의 하루 기준(기본 KST) — 화면 · CSV 와 같은 날(디버깅 1회차: UTC 날짜라 KST 00~09시 지정이 하루 앞으로 적혔다)

const NATURE_TEXT = Object.freeze({ appliance: '어플라이언스', general: '일반 VM', auto: '자동 판정으로 되돌리기' });
const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
const CENTRAL_ONLY = Object.freeze({ ok: false, code: 'central-only', reason: 'VM 성격은 중앙 포탈에서 지정합니다 — 이 포탈은 법인 엣지입니다.' });
const NOT_FOUND = Object.freeze({ ok: false, reason: '찾을 수 없습니다.' });
const OUT_OF_WRITE = Object.freeze({ ok: false, reason: '쓰기 범위 밖 vCenter 의 VM 이 들어 있습니다 — 아무것도 바꾸지 않았습니다.' });

/**
 * 고른 VM 을 찾지 못했는데 '없는 VM' 이라 할 수 없을 때(디버깅 4회차 — 재현: 재시작 직후 첫 수집 동안의 저장이 404 '찾을 수 없습니다' 였다. 화면은 404 를 'VM 이 없어졌다' 로 읽어 고른 것 · 적던 사유를 지웠다).
 *   다시 시도하면 되는 거절이라 409 — 화면은 사유를 그대로 보이고 고른 것 · 적은 글을 남긴다. 503 이 아니다(저장소 · 파일 문제가 아니라 아직 읽지 않은 것이다).
 */
const notReadYet = (reason) => ({ ok: false, status: 409, body: { ok: false, code: 'nature-vc-unread', reason } });
const FIRST_COLLECTION = '첫 수집이 아직 끝나지 않아 고른 VM 을 찾을 수 없습니다(수집이 끝난 뒤 다시 시도하세요) — 아무것도 바꾸지 않았습니다.';
/** 이름 몇 개만 — 셋까지, 나머지는 수로. */
const some = (a, unit) => `${a.slice(0, 3).join(' · ')}${a.length > 3 ? ` 외 ${a.length - 3}${unit}` : ''}`;

/**
 * 요청의 대상 → { vcenterId, uuid, vmId, vmName, expectRev, seen } — VM id 로 오면 스냅샷에서 고유 ID 를 찾는다(지정 · 되돌리기), 고유 ID 로 오면(지정 목록 — VM 이 없어도) 그대로.
 * 조회 밖 · 없는 VM 은 404, 쓰기 밖은 403 — 하나라도 걸리면 그 상태로 거절(일부만 바꾸지 않는다). 고유 ID 없는 VM 은 400 'no-key'.
 *   VM 이 스냅샷에 없어도 그 vCenter 를 아직 · 지금 다 읽지 못했으면 '없는 VM' 이 아니다 — 409 'nature-vc-unread'(natureView.natureVcUnread · 지정 목록의 '확인 못 함' 과 같은 판정).
 *   첫 수집 전에는 범위도 아직 모른다(지역 범위는 스냅샷의 vCenter 로 푼다) — 못 찾은 대상은 어느 id 든 같은 답(존재를 흘리지 않는다).
 * seen(withSeen) — 그 VM 이 지금 화면에 무엇으로 보이는가(지정 항목에 적는다) · 요청이 화면이 보이던 OS(expectOs)를 실었는데 지금과 종류 · 주 버전이 다르면 409 'nature-os-changed'
 *   (디버깅 3회차: 오래 열어 둔 목록의 옛 OS 를 보고 한 지정이 새 OS 에 붙었다 — VM id 재사용과 같은 규칙. 싣지 않은 요청은 막지 않는다).
 * @returns {{ ok:true, targets:object[] } | { ok:false, status:number, body:object }}
 */
function resolveTargets(req, snap, raw, { allowMissing, forWrite = true, allowDup = false, withSeen = false }) {
  const { idx, scope } = natureContextOf(snap);
  const first = store.beforeFirstCollection();
  const { map, unreadable } = natureLookup();
  const out = [];
  let outOfWrite = false; let noKey = 0; let dupKey = 0; let early = false; const swapped = []; const osMoved = []; const unreadVcs = new Set();
  const gone = { ok: false, status: 404, body: NOT_FOUND };
  const seenOpt = withSeen ? { latestOf: osLatestBatch(), guestOf: guestOsOf, memo: pickMemoFor(snap) } : null;
  for (const t of raw) {
    const vcenterId = str(t.vcenterId, 200);
    const vmId = typeof t.vmId === 'string' ? t.vmId.slice(0, 200) : null;
    const sentUuid = typeof t.uuid === 'string' && t.uuid ? t.uuid.slice(0, 64) : null;
    let uuid = sentUuid;
    let vm = null;
    if (!inUserScope(req.user, snap, vcenterId)) { if (!first) return gone; early = true; continue; }
    if (vmId != null) {
      vm = idx.byId.get(`${vcenterId}\n${vmId}`) || null;
      uuid = !vm || idx.rest.has(vcenterId) ? null : natureUuidOf(vm);
      // 반증 E B2: 화면이 본 VM(고유 ID)과 지금 그 VM id 의 VM 이 다르면(moref 를 다시 받은 VM) 저장하지 않는다 — 판이 바뀐 것과 같게 409
      if (sentUuid && uuid && sentUuid !== uuid) swapped.push(natureField(vm.name, NATURE_NAME_MAX) || String(vm.id));
    } else {
      if (!vcenterId || !uuid) return gone;
      vm = idx.byKey.get(natureKey(vcenterId, uuid)) || null;
    }
    // 고유 ID 로 온 되돌리기 · 다시 확인은 VM 이 아니라 지정(열쇠)에 하는 쓰기 — VM 이 없어도 그 지정이 지금 목록에 있으면 받는다. 없으면 이미 지워진 지정이다(파일을 못 읽는 중이면 단정하지 않는다 — 저장이 503 으로 답한다).
    const onEntry = vmId == null && allowMissing;
    if (!vm && onEntry && !unreadable && !map.has(natureKey(vcenterId, uuid))) return gone;
    if (!vm && !onEntry) {
      if (first) { early = true; continue; }
      if (!natureVcUnread(vcenterId, { mock: idx.mock, scope })) return gone;
      unreadVcs.add(vcenterId);
    }
    if (forWrite && !inUserWriteScope(req.user, snap, vcenterId)) outOfWrite = true;
    if (!vm && !onEntry) continue;
    if (!uuid) { noKey += 1; continue; }
    // 5축 L7: 같은 vCenter 에 같은 고유 ID 의 VM 이 둘이면(정상이면 없다 — 기록기도 그 열쇠를 쓰지 않는다) 어느 VM 의 지정인지 모른다 — 지정하지 않는다.
    //   지우기(auto) · 다시 확인은 VM 이 아니라 지정(열쇠)에 하는 쓰기라 받는다 — 지정한 뒤 겹친 지정을 화면에서 치울 길이 없었다(반증 E 2회차 N1)
    if (!allowDup && idx.dup.has(natureKey(vcenterId, uuid))) { dupKey += 1; continue; }
    // 겹친 고유 ID(allowDup — 지우기 · 다시 확인)는 어느 VM 의 지정인지 모른다: VM id · 이름은 스냅샷의 첫 VM 이 아니라 지정에 적힌 값(디버깅 2회차 — 다른 VM 이름이 파일 · 감사에 적혔다)
    const k = natureKey(vcenterId, uuid); const dup = idx.dup.has(k); const saved = map.get(k);
    const useVm = vm && !dup;
    // 이름은 지정 파일이 적는 글과 같게 정리한다(감사 줄이 정리 전 이름과 견줘 '지정 때 이름' 을 거짓으로 붙였다 · 디버깅 3회차)
    const vmName = useVm ? natureField(vm.name, NATURE_NAME_MAX) : (saved?.vmName || '');
    const seen = useVm && seenOpt ? seenOfVm(vm, { rest: false, mock: idx.mock.has(vcenterId) }, seenOpt) : null;
    if (seen && shownOsDiffers(t.expectOs, seen.label)) osMoved.push(`${vmName || vm.id} — ${labelText(natureField(t.expectOs, 200))} → ${labelText(seen.label)}`);
    out.push({ vcenterId, uuid, vmId: useVm ? String(vm.id) : (saved?.vmId || null), vmName, ...(useVm ? {} : { nameAtMark: true }), ...(!vm && saved ? { goneAt: saved.at } : {}), ...(dup ? { dup: true } : {}), ...(seen ? { seen } : {}),
      expectRev: Object.hasOwn(t, 'expectRev') ? t.expectRev : undefined });
  }
  if (outOfWrite) return { ok: false, status: 403, body: OUT_OF_WRITE };
  if (early) return notReadYet(FIRST_COLLECTION);
  if (unreadVcs.size) {
    const names = new Map((snap.vcenters || []).map((v) => [String(v.id), v.name || String(v.id)]));
    return notReadYet(`지금 VM 목록을 다 읽지 못한 vCenter 의 VM 이 들어 있습니다(${some([...unreadVcs].map((id) => names.get(id) || id), '곳')}) — 그 vCenter 를 읽은 뒤 다시 시도하세요. 아무것도 바꾸지 않았습니다.`);
  }
  // VM id 재사용은 '지정이 바뀜' 과 다른 코드 — 화면이 서버 사유를 그대로 보이고 목록을 다시 받는다(디버깅 1회차). 지금 그 VM id 를 쓰는 VM 의 이름을 싣는다(디버깅 4회차 — 수만 말하면 누구를 다시 골라야 하는지 모른다).
  //   '목록을 다시 받은 뒤 다시 시도하세요' 는 적지 않는다 — 화면은 목록을 다시 받은 결과를 스스로 말한다(실패했는데 받았다고 읽히거나 같은 말이 겹친다)
  if (swapped.length) return { ok: false, status: 409, body: { ok: false, code: 'nature-vm-changed', reason: `그 사이 VM ${swapped.length}대가 다른 VM 으로 바뀌었습니다(같은 VM id 를 지금은 다른 VM 이 씁니다 — 지금 그 VM: ${some(swapped, '대')}) — 아무것도 바꾸지 않았습니다.` } };
  if (osMoved.length) return { ok: false, status: 409, body: { ok: false, code: 'nature-os-changed', reason: `화면이 보이던 OS 와 지금 OS 가 다른 VM 이 ${osMoved.length}대 있습니다(${some(osMoved, '대')}) — 아무것도 바꾸지 않았습니다.` } };
  if (noKey) return { ok: false, status: 400, body: { ok: false, code: 'no-key', reason: `VM 고유 ID 를 읽지 못한 VM ${noKey}대는 지정할 수 없습니다 — 아무것도 바꾸지 않았습니다.` } };
  if (dupKey) return { ok: false, status: 400, body: { ok: false, code: 'dup-key', reason: `같은 vCenter 에서 고유 ID 가 겹친 VM ${dupKey}대는 지정할 수 없습니다 — 아무것도 바꾸지 않았습니다.` } };
  return { ok: true, targets: out, idx };
}

/** 지금 인벤토리에 VM 이 보이지 않는 지정 → 명단에 마지막으로 있던 때 · 그때의 이름(VM 수량 이력 — 마지막 Tools 보고 시각이 아니다 · 디버깅 3회차). 못 읽은 이력은 없이(안내다). */
async function lastSeenOfGone(list, idx) {
  const byVc = new Map(); const out = new Map();
  for (const e of list) { if (!byVc.has(e.vcenterId)) byVc.set(e.vcenterId, []); byVc.get(e.vcenterId).push({ key: natureKey(e.vcenterId, e.uuid), vmId: e.vmId, since: e.at }); }
  for (const [vc, gone] of byVc) {
    try { for (const [k, x] of await lastSeenInRoster(vc, gone, { usedNow: (id) => idx.byId.has(`${vc}\n${id}`) })) out.set(k, x); } catch { /* 이력을 못 읽음 — 때 · 이름 없이 */ }
  }
  return out;
}
/**
 * VM 이 없는 대상(지정 목록에서 하는 되돌리기 · 다시 확인)의 이름을 명단의 마지막 이름으로 — 감사가 지정 목록과 같은 이름으로 남는다(디버깅 4회차). 이력이 모르면 지정 때 이름 그대로(감사가 그렇다고 적는다).
 *   쓰기 **앞에서** 부른다 — 쓰기와 감사가 한 틱에 이어지게.
 */
async function nameGone({ targets, idx }) {
  const gone = targets.filter((t) => t.goneAt !== undefined);
  if (!gone.length) return;
  const last = await lastSeenOfGone(gone.map((t) => ({ vcenterId: t.vcenterId, uuid: t.uuid, vmId: t.vmId, at: t.goneAt })), idx);
  for (const t of gone) { const name = natureField(last.get(natureKey(t.vcenterId, t.uuid))?.name, NATURE_NAME_MAX); if (name) { t.vmName = name; t.nameAtMark = false; } }
}

/** 요청 본문의 대상 목록 모양(범위 판정 전 — 대상을 알아야 범위를 본다). */
function rawTargets(b) {
  const raw = Array.isArray(b?.targets) ? b.targets : null;
  if (!raw || !raw.length) return { error: '바꿀 VM 을 고르세요.' };
  if (raw.length > NATURE_BATCH_MAX) return { error: `한 번에 ${NATURE_BATCH_MAX}대까지 바꿀 수 있습니다.` };
  if (raw.some((t) => !isObj(t) || typeof t.vcenterId !== 'string' || !t.vcenterId || (typeof t.vmId !== 'string' && typeof t.uuid !== 'string'))) return { error: 'VM 을 알 수 없습니다.' };
  return { raw };
}

const day = (ms) => (Number.isFinite(Number(ms)) && Number(ms) > 0 ? dayKey(Number(ms)) : '—');
const natureText = (n) => NATURE_TEXT[n] || n || '—';
/** 앞 지정의 글 — 성격(제품 · …). 다시 지정은 항목을 통째로 바꿔 앞 제품 이름이 파일에 남지 않는다(감사에서 되찾는다 · 디버깅 4회차). */
const wasText = (e, ...rest) => { const more = [e?.product, ...rest].filter(Boolean); return `${natureText(e?.nature)}${more.length ? `(${more.join(' · ')})` : ''}`; };
function auditLines(changed, { user, ip, what, review }) {
  const n = changed.length;
  return changed.map((c, i) => {
    // 대상 이름은 지금 인벤토리 이름(라우트가 대상에 싣는다)이 먼저 — 지정 때 적어 둔 이름이 다르면 덧붙인다(디버깅 1회차: 다시 확인 · 되돌리기 감사가 옛 이름으로 남아 같은 VM 의 기록이 두 이름으로 갈렸다)
    const now = c.target?.vmName || ''; const saved = c.before?.vmName || '';
    const vm = now || c.after?.vmName || saved || c.target?.uuid;
    const was = c.target?.nameAtMark ? ' · 이름은 지정 때의 것' : now && saved && saved !== now ? ` · 지정 때 이름 ${saved}` : '';
    const of = n > 1 ? `(여러 건 ${n}건 중 ${i + 1})${was}` : was;
    const detail = review
      ? `성격 지정 다시 확인함${of} — ${wasText(c.before)} · 지정 ${day(c.before?.at)} · 사유: ${c.before?.reason || '—'}`
      : what.nature === 'auto'
        ? `성격 지정 지움 — 자동 판정으로${of} · 지웠던 지정: ${wasText(c.before, c.before?.by || '—', day(c.before?.at))} · 사유: ${c.before?.reason || '—'}`
        : `성격 지정 ${natureText(what.nature)}${c.after?.product ? `(${c.after.product})` : ''}${of}${c.before ? ` · 앞 지정: ${wasText(c.before)}` : ''} · 사유: ${c.after?.reason || '—'}`;
    // 고유 ID — 같은 vCenter 에 같은 이름의 VM 이 둘이면(폴더가 다르면 된다) 이름만으로는 어느 VM 의 지정인지 남지 않는다. 되돌린 뒤에는 감사만 남는다(디버깅 4회차)
    return { user, ip, action: 'os.nature', target: `${c.target?.vcenterId}/${vm}`, detail: `${detail} · VM 고유 ID ${c.target?.uuid}` };
  });
}

/** 지정 목록 응답의 항목 문제 칸 — 범위 계정은 범위 안 수만 · 저장을 막는 범위 밖 문제는 issueElsewhere(디버깅 1회차). */
const issueFields = (c) => ({ ...(c.over ? { overLimit: c.over } : {}), ...(c.dropped ? { dropped: c.dropped } : {}), ...(c.altered ? { altered: c.altered } : {}), ...(c.elsewhere ? { issueElsewhere: true } : {}) });
/**
 * 저장 거절 사유 — 파일 전체의 항목 문제(상한 넘침 · 읽을 수 없음)로 막힌 쓰기는 범위 계정에 범위 밖 수를 말하지 않는다(그 계정은 고칠 수 없다 — 전체 범위 관리자에게 알리게).
 *   포탈 전체 상한에 닿은 것(nature-full)도 같다 — 자기 범위에 지정이 몇 건뿐인 계정에 '3000건까지' 는 까닭이 되지 않는다(디버깅 3회차).
 */
function refusalBody(out, allowed) {
  const scopedIssue = allowed && (out.code === 'nature-over-limit' || out.code === 'nature-dropped-items');
  const reason = allowed && out.code === 'nature-full' ? '포탈 전체의 성격 지정이 상한에 닿아 저장하지 않았습니다(아무것도 바꾸지 않았습니다) — 전체 범위 관리자에게 지정을 정리해 달라고 알리세요.' : scopedIssue ? '지정 파일에 고쳐야 할 항목이 있어 저장하지 않습니다(그 항목이 지워지지 않게) — 전체 범위 관리자에게 파일을 고쳐 달라고 알리세요.' : out.reason;
  return { ok: false, reason, ...(out.field ? { field: out.field } : {}), ...(out.code && out.status !== 503 ? { code: out.code } : {}), ...codeOf503(out) };
}

export function registerGuestOsNature(api) {
  // 지정 목록 — 범위 안 지정만(vCenter 귀속이 있는 데이터) · 전체 건수는 전체 범위 계정에만(범위 밖 지정 수를 흘리지 않는다).
  //   응답 캐시(5축 L3 — 지정 3천 건 · VM 6천 대면 한 번에 약 100~200ms): 열쇠 = 범위 · 관리자 판본 + 쓰기 범위 · 엣지 · 지정 세대(+ 못 읽음).
  //   OS 변경 이력 · 마지막으로 본 날은 같은 스냅샷 동안(최대 12초) 늦게 보일 수 있다.
  api.get('/tools/guest-os/nature', requirePerm('tools'), (req, res) => memoJson(req, res, 'tools-guest-os-nature', async (snap) => {
    const allowed = scopedVcenterIds(req.user, snap);
    const admin = isAdminDetailUser(req.user);
    const writable = admin ? writeScopedVcenterIds(req.user, snap) : new Set();
    const fs0 = natureState(); const now = corruptNowOf(fs0, allowed);   // 목록 · 표지를 같은 읽기에서(반증 E 3회차 R-2)
    const { map, unreadable } = fs0;
    const entries = [...map.values()].filter((e) => !allowed || allowed.has(e.vcenterId));
    let vms = snap.vms; let vcs = snap.vcenters;
    if (allowed) { vms = vms.filter((v) => allowed.has(v.vcenterId)); vcs = vcs.filter((v) => allowed.has(v.id)); }
    const vcNames = new Map(vcs.map((v) => [String(v.id), v.name || null]));
    const latestOf = osLatestBatch();
    const list = buildOsActualVms(vms, vcs, { latestOf, guestOf: guestOsOf, memo: pickMemoFor(snap), vcNames, chip: 'manual', natures: map, limit: NATURE_MAX, manualSeen: true });
    const rowsByVm = new Map(list.items.map((r) => [natureKey(r.vcenterId, r.uuid), r]));   // 판정에 붙은 지정만(고유 ID 로 — 붙지 않은 지정은 줄이 없다)
    const { idx, scope } = natureContextOf(snap);
    const lastSeen = await lastSeenOfGone(entries.filter((e) => !rowsByVm.has(natureKey(e.vcenterId, e.uuid)) && ['missing', 'unread'].includes(naturePresenceOf(e, { idx, scope }).why)), idx);
    // 저장소 조회가 던지면(손상 · 잠금) 그 줄은 '모름' — 목록 전체를 500 으로 만들지 않는다(디버깅 2회차: 지정 파일은 멀쩡한데 지정 목록이 통째로 '연결할 수 없음')
    let storeErr = false;
    const safe = (fn, onErr) => (...a) => { try { return fn(...a); } catch { storeErr = true; return onErr; } };
    const rows = natureRows(entries, { idx, rowsByVm, scope, changesOf: safe(osChangesSinceByKey, undefined), lastSeenOf: (e) => lastSeen.get(natureKey(e.vcenterId, e.uuid)) || null,
      now: Date.now(), admin, writable: admin ? writable : new Set(), vcNames });
    const storeDown = !latestOf || storeErr || list.storeReadErrors > 0;
    return { ok: true, rows, unreadable, canDesignate: admin && !osOnEdge(), detail: admin, central: !osOnEdge(), max: NATURE_MAX, batchMax: NATURE_BATCH_MAX, reasonMax: NATURE_REASON_MAX,
      productMax: NATURE_PRODUCT_MAX, reviewAfterDays: Math.round(NATURE_REVIEW_AFTER_MS / 86_400_000),   // 화면이 '1년' 을 박지 않게(API 값 — 5축 L6)
      // 처음부터 못 읽음(neverRead) — 지정 수를 모른다(0 이 아니다 · 3회차 화면 확인)
      total: allowed || fs0.neverRead ? null : map.size, ...(fs0.neverRead ? { neverRead: true } : {}), ...(fs0.corrupt ? { corrupt: true, ...(fs0.corruptFile ? { corruptFile: fs0.corruptFile } : {}), ...(fs0.corruptInPlace ? { corruptInPlace: true } : {}), ...(now ? { corruptNow: now } : {}), ...(allowed ? { corruptShared: true } : {}) } : {}), ...issueFields(issueCountsOf(fs0, allowed)), ...(fs0.edgeIgnored ? { edgeIgnored: fs0.edgeIgnored } : {}),
      ...(fs0.edgeFile?.count === null ? { edgeFileUnreadable: true } : {}),
      ...(store.beforeFirstCollection() ? { initial: true } : {}),   // 첫 수집 전 — 줄은 모두 '확인 못 함' 이고 지역 범위 계정은 범위가 아직 비어 있다(0건이 아니다 · 디버깅 4회차)
      ...(storeDown ? { storeUnavailable: true, __noStore: true } : {}) };
  }, { extraKey: `${scopeKey(req.user, store.get())}|${isAdminDetailUser(req.user) ? `a${scopeSig(writeScopedVcenterIds(req.user, store.get()))}` : 'u'}|${osOnEdge() ? 'e' : 'c'}`,
    genKey: natureGenKey() }));

  /**
   * 저장 전 미리 보기(5축 M2 — 구조): 고른 VM 의 성격을 바꾸면 Summary 지원 상태 칸이 어떻게 바뀌는가를 **서버의 판정 함수로** 계산한다(buildOsActual 을 지금 지정 · 바꾼 지정으로 두 번).
   *   웹이 고른 줄만 세면 다른 VM 의 '최신 마이너 아님' 판정 변화(함대 최신 마이너는 어플라이언스를 뺀 VM 으로 정한다)를 놓쳤다(5축 재현: 미리 보기 0 · 실제 +3).
   *   out · in — 경고 셋에서 빠지는 VM · 들어가는 VM 수를 **VM 마다 견줘** 센다(디버깅 3회차: 칸의 합만 견줘 '3대가 빠지고 3대가 들어감' 을 '바뀌지 않습니다' 라 했다).
   *   읽기성 POST — 아무것도 바꾸지 않는다 · 조회 밖 404(쓰기 범위는 보지 않는다 — 저장 때 403) · 관리자 · 범위 안 VM 만 계산 · Summary 와 같은 집합(사용자 범위 전체 · 필터 없음).
   */
  api.post('/tools/guest-os/nature/preview', requireRole('admin'), requirePerm('tools'), (req, res) => {
    const b = isObj(req.body) ? req.body : {};
    const rt = rawTargets(b);
    if (rt.error) return res.status(400).json({ ok: false, reason: rt.error });
    const nature = b.nature;
    if (nature !== 'auto' && !MANUAL_NATURES.includes(nature)) return res.status(400).json({ ok: false, reason: '성격은 어플라이언스 · 일반 VM · 자동 판정 중 하나입니다.', field: 'nature' });
    const snap = store.get();
    const r = resolveTargets(req, snap, rt.raw, { allowMissing: nature === 'auto', forWrite: false, allowDup: nature === 'auto' });
    if (!r.ok) return res.status(r.status).json(r.body);
    const allowed = scopedVcenterIds(req.user, snap);
    const vcs = allowed ? snap.vcenters.filter((v) => allowed.has(v.id)) : snap.vcenters;
    const vms = allowed ? snap.vms.filter((v) => allowed.has(v.vcenterId)) : snap.vms;
    const { map, unreadable } = natureLookup();
    const hypo = new Map(map);
    for (const t of r.targets) {
      const k = natureKey(t.vcenterId, t.uuid);
      if (nature === 'auto') hypo.delete(k); else hypo.set(k, { ...(map.get(k) || {}), vcenterId: t.vcenterId, uuid: t.uuid, nature });
    }
    const latestOf = osLatestBatch();
    const opt = { latestOf, guestOf: guestOsOf, memo: pickMemoFor(snap), fleetVms: vms, fleetVcenters: vcs };
    const cut = (sp) => ({ ended: sp.ended, standardEnded: sp.standardEnded, notLatestMinor: sp.notLatestMinor, appliance: sp.appliance });
    const was = new Map(); const will = new Map();   // VM → 경고 상태(일반 VM 으로 세는 VM 만)
    const before = cut(buildOsActual(vms, vcs, { ...opt, natures: map, statusOut: was }).support);
    const after = cut(buildOsActual(vms, vcs, { ...opt, natures: hypo, statusOut: will }).support);
    const moved = { out: { ended: 0, standardEnded: 0, notLatestMinor: 0 }, in: { ended: 0, standardEnded: 0, notLatestMinor: 0 } };
    for (const [k, st] of was) if (will.get(k) !== st) moved.out[st] += 1;
    for (const [k, st] of will) if (was.get(k) !== st) moved.in[st] += 1;
    res.json({ ok: true, before, after, ...moved, targets: r.targets.length, ...(unreadable ? { natureUnreadable: true } : {}), ...(latestOf ? {} : { storeUnavailable: true }) });
  });

  api.put('/tools/guest-os/nature', requireRole('admin'), requirePerm('tools'), async (req, res) => {
    if (osOnEdge()) return res.status(409).json(CENTRAL_ONLY);
    const b = isObj(req.body) ? req.body : {};
    const rt = rawTargets(b);
    if (rt.error) return res.status(400).json({ ok: false, reason: rt.error });
    const snap = store.get();
    const nature = b.nature;
    // 범위 판정이 먼저(165회차) — 되돌리기는 VM 이 지워진 지정도(지정 목록 · 고유 ID)
    const r = resolveTargets(req, snap, rt.raw, { allowMissing: nature === 'auto', allowDup: nature === 'auto', withSeen: nature !== 'auto' });
    if (!r.ok) return res.status(r.status).json(r.body);
    if (nature !== 'auto' && !MANUAL_NATURES.includes(nature)) return res.status(400).json({ ok: false, reason: '성격은 어플라이언스 · 일반 VM · 자동 판정 중 하나입니다.', field: 'nature' });
    if (r.targets.some((t) => t.expectRev === undefined)) return res.status(400).json({ ok: false, reason: '‘expectRev’(화면이 본 판 — 지정이 없었으면 null)가 필요합니다.', field: 'expectRev' });
    const issue = natureTargetsIssue(r.targets);
    if (issue) return res.status(400).json({ ok: false, reason: issue });
    const what = { nature, product: typeof b.product === 'string' ? b.product : '', reason: typeof b.reason === 'string' ? b.reason : '' };
    await nameGone(r);
    const out = setNatures(r.targets, what, req.user?.username);
    if (!out.ok) return res.status(out.status).json(refusalBody(out, scopedVcenterIds(req.user, snap)));
    if (out.changed.length) logAuditMany(auditLines(out.changed, { user: req.user?.username, ip: req.ip, what }));
    res.json({ ok: true, changed: out.changed.length, items: out.changed.map((c) => ({ vcenterId: c.target.vcenterId, uuid: c.target.uuid, rev: c.after ? natureRev(c.after) : null })) });
  });

  api.post('/tools/guest-os/nature/review', requireRole('admin'), requirePerm('tools'), async (req, res) => {
    if (osOnEdge()) return res.status(409).json(CENTRAL_ONLY);
    const b = isObj(req.body) ? req.body : {};
    const rt = rawTargets(b);
    if (rt.error) return res.status(400).json({ ok: false, reason: rt.error });
    if (rt.raw.some((t) => typeof t.uuid !== 'string')) return res.status(400).json({ ok: false, reason: '다시 확인은 지정 목록의 VM(고유 ID)으로 보냅니다.' });
    const snap = store.get();
    const r = resolveTargets(req, snap, rt.raw, { allowMissing: true, allowDup: true, withSeen: true });
    if (!r.ok) return res.status(r.status).json(r.body);
    if (r.targets.some((t) => t.expectRev === undefined || t.expectRev === null)) return res.status(400).json({ ok: false, reason: '‘expectRev’(화면이 본 판)가 필요합니다.', field: 'expectRev' });
    await nameGone(r);
    const out = reviewNatures(r.targets, req.user?.username);
    if (!out.ok) return res.status(out.status).json(refusalBody(out, scopedVcenterIds(req.user, snap)));
    logAuditMany(auditLines(out.changed, { user: req.user?.username, ip: req.ip, review: true }));
    res.json({ ok: true, changed: out.changed.length, items: out.changed.map((c) => ({ vcenterId: c.target.vcenterId, uuid: c.target.uuid, rev: natureRev(c.after) })) });
  });
}

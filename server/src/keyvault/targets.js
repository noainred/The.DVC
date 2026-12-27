/**
 * keyvault/targets.js — 화면이 고치는 **대상 전용 계정 · 묶음 계정 · 접속 시험**을 바탕별 저장소로 나눠 보내는 곳(설계 docs/design/key-vault/README.md §11.4 · §11.5).
 *
 *  · 대상은 ref 하나로 가리킨다 — ‘바탕:id’(bm · vm · idrac · network). 바탕마다의 규칙은 그쪽이 갖는다(베어메탈 ops.js · groupOps.js · 나머지 adapters/*.js) — 여기서 저장소를 만지지 않는다.
 *  · 묶음 저장 · 지우기는 ‘화면이 본 지금 계정’(acct)을 돌려받아 대조한다: 그 사이 다른 계정으로 바뀌었으면 덮지 않고, 계정이 있는데 새로 넣으면 ‘이미 있음’ 이라고 말한다
 *    (여러 묶음이 함께 쓰는 계정일 수 있어 모르고 덮으면 다른 묶음까지 바뀐다).
 *  · 저장 · 지우기는 화면이 본 회차(rev — seen.js) 위에서만 한다: 판정에서 한 번, 확인 로그인 뒤 저장 직전에 한 번 더(still). rev 가 없는 요청은 화면과는 견주지 않지만, 부른 뒤로 바뀌었는지는 언제나 본다.
 *  · 부르는 곳은 routes/api/keyVault.js 하나다 — dryRun(판정) → 본인 OTP → 저장. 응답에 비밀이 없다.
 */
import * as A from './accounts.js';
import * as O from './ops.js';
import { adapterOf, parseRef, invalidate, sigOfTarget, sigOfGroup, goneMetas, groupsOf, revOfTarget, markOfTarget, renewTarget, renewGroup } from './view.js';
import { SLIPPED } from './adapters/common.js';
import { saveBmGroup, removeBmGroup, bmGroupHolds } from './groupOps.js';
import { listDatacenters } from '../datacenter/store.js';

const t = (v, max = 256) => (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, max).trim();
const no = (code, reason, status = 409, extra = {}) => ({ ok: false, code, reason, status, ...extra });
const NO_REF = () => no('not-found', '대상을 찾을 수 없습니다.', 404);
const loadIssue = (ad, what) => { const e = ad.loadError(); return e ? no(e.code, `${e.reason} ${what}`, 503) : null; };

/* ── 만료일 · 메모(대상 전용 · 묶음) — 저장은 accounts.js putMetas ── */

/** 보낸 만료일 · 메모의 판정(저장 전 · OTP 전). 두 칸을 보내지 않았으면 건드리지 않는다. 적을 것이 있는데 저장소에 쓸 수 없으면 계정도 저장하지 않는다 — 비우고 저장할 수 있다고 말한다. */
function metaInput(input, place, now = Date.now()) {
  if (input?.expires === undefined && input?.note === undefined) return { ok: true, skip: true };
  const e = O.expiresInput(input.expires ?? null, now); if (!e.ok) return e; const m = { expires: e.at, note: t(input.note, 200) };
  if (!m.expires && !m.note && !A.metaOf(place, '')) return { ok: true, skip: true };
  const w = A.kvWriteIssue({ secret: true, now }); return w ? { ...w, reason: `만료일 · 메모를 적을 키볼트 저장소에 쓸 수 없습니다 — ${w.reason}${m.expires || m.note ? ' 두 칸을 비우면 계정만 저장할 수 있습니다.' : ''}` } : { ok: true, ...m };
}
/** 저장이 끝난 뒤 적는다 — 만료일은 방금 저장한 값의 지문과 함께. 못 적어도 계정은 저장됐다: 숨기지 않고 말한다. */
async function keepMeta(r, m, place, sigOf, by) {
  if (!r.ok || m.skip) return r; invalidate(); let w;
  try { w = A.readySig(); if (w.ok) w = A.putMetas([{ place, expires: m.expires, note: m.note, sig: m.expires ? await sigOf() : '' }], { by, live: await goneMetas() }); } catch (e) { w = { ok: false, reason: `(${String(e?.code || e?.name || 'Error').slice(0, 40)})` }; }
  return w.ok ? r : { ...r, metaFailed: true, note: [r.note, `계정은 저장했지만 만료일 · 메모는 적지 못했습니다 — ${w.reason}`].filter(Boolean).join(' ') };
}

/** 이 대상의 회차 대조 — 화면이 본 것(rev)과, 부른 뒤로 바뀌었는지(still · 저장 직전). */
function targetSeen(ref, rev) {
  const at = revOfTarget(ref); if (rev && rev !== at) return no('moved', '대상의 주소나 계정이 화면과 다릅니다 — 화면을 다시 읽으세요.');
  return { ok: true, still: () => (revOfTarget(ref) === at ? null : no('moved', '확인하는 사이 이 대상의 계정이 바뀌었습니다 — 화면을 다시 읽으세요.')) };
}
const saidKept = (r, input) => (r.ok ? { ...r, ...O.keptOf(input) } : r);
/** 끝난 저장 · 지우기 — 그 자리의 회차를 새로 낸다. */
const turned = (r, renewIt) => { if (r.ok) renewIt(); return r; };
export async function saveTargetAccount({ ref, rev, expectAddr = null, input = {}, verify = true, by = '', dryRun = false } = {}) {
  const p = parseRef(ref); if (!p) return NO_REF(); const le = loadIssue(p.ad, '저장하지 않았습니다.'); if (le) return le;
  const place = A.targetPlace(ref); const m = metaInput(input, place); if (!m.ok) return m; const g = targetSeen(ref, rev); if (!g.ok) return g; const { still } = g;
  const r = p.family === 'bm' ? await O.saveServerOwn({ serverId: p.id, expectAddr, input, verify, by, dryRun, still }) : await p.ad.saveOwn({ id: p.id, expectAddr, input, verify, by, dryRun, still });
  return dryRun ? r : turned(await keepMeta(saidKept(r, input), m, place, () => sigOfTarget(ref), by), () => renewTarget(ref));
}
export async function removeTargetAccount({ ref, rev, expectAddr = null, by = '', dryRun = false } = {}) {
  const p = parseRef(ref); if (!p) return NO_REF(); const le = loadIssue(p.ad, '지우지 않았습니다.'); if (le) return le;
  const g = targetSeen(ref, rev); if (!g.ok) return g;
  const r = p.family === 'bm' ? await O.removeServerOwn({ serverId: p.id, expectAddr, by, dryRun, still: g.still }) : await p.ad.removeOwn({ id: p.id, expectAddr, by, dryRun });
  return dryRun ? r : turned(forgetMeta(r, A.targetPlace(ref), by), () => renewTarget(ref));
}
/** 저장하지 않고 이 계정으로 그 대상에 한 번 로그인만 한다(가져오기의 ‘한 대 먼저’). 통하면 {ok, verified, seen} — 여러 대를 저장한 뒤 seen() 을 불러 이 대상을 ‘확인됨’ 으로 적는다. maySend — 비밀을 보내기 바로 앞에서 묻는다: 아니라면 보내지 않고 withheld 로 끝난다(연결하는 사이 이 대상을 새로 가져왔을 때). */
export async function probeTarget({ ref, expectAddr = null, input = {}, by = '', maySend = null } = {}) {
  const p = parseRef(ref); if (!p) return NO_REF(); const le = loadIssue(p.ad, '확인하지 않았습니다.'); if (le) return le;
  return p.family === 'bm' ? O.saveServerOwn({ serverId: p.id, expectAddr, input, verify: true, by, probe: true, maySend }) : p.ad.saveOwn({ id: p.id, expectAddr, input, verify: true, by, probe: true, maySend });
}
/** 계정을 지웠으면 그 자리의 만료일 · 메모도 지운다(못 지워도 계정은 지워졌다 — 만료일은 값의 지문이 달라 보이지 않는다). */
function forgetMeta(r, place, by) { if (r.ok && A.metaOf(place, '')) A.putMetas([{ place }], { by }); return r; }
/** 저장된 자격으로 한 번(결과만). which — 'shared' 면 물려받은 계정(베어메탈의 나눠 쓰는 서버). live — 이 값을 아직 보내도 되는가(가져오기의 접속 시험만 넘긴다: 저장된 값은 그대로여도 새 값이 대기로 들어왔을 수 있다). 붙기 전과 보내기 바로 앞에서 묻는다. 연결하는 사이 이 대상의 계정이 바뀌었으면 옛 비밀번호를 보내지 않고 끝낸다(slipped — 바로 저장한 대상을 시험하는 사이 새로 가져오면 옛 값이 나가고 새 값이 ‘거부됨’ 이 됐다 · 재현). */
export async function testRef({ ref, which = '', by = '', live = () => true } = {}) {
  const p = parseRef(ref); if (!p) return NO_REF(); const le = loadIssue(p.ad, '시험하지 않았습니다.'); if (le) return le;
  const at = markOfTarget(ref); const maySend = () => live() && markOfTarget(ref) === at; if (!live()) return { ...SLIPPED, kind: SLIPPED.code };
  const r = p.family === 'bm' ? await O.testTarget({ serverId: p.id, which, by, maySend }) : await p.ad.test(p.id, { by, maySend }); return r.withheld ? { ...SLIPPED, kind: SLIPPED.code } : r;
}

/* ── 묶음 ────────────────────────────────────────────────────── */

/** 화면이 고른 (법인, 구분) → 바탕인 기본 구분과 어댑터. 사용자 구분을 고른 화면에서도 묶음은 그 바탕의 것이다. */
function groupScope({ corp, kind }, what) {
  const c = t(corp, 64); const k = A.kindByKey(t(kind, 40));
  if (!listDatacenters().some((d) => String(d.id) === c)) return no('bad-corp', '법인을 고르세요.', 400);
  if (k?.unreadable) return no('kv-unreadable', `키볼트 저장소를 읽지 못해 구분을 확인하지 못했습니다 — ${what}`, 503);
  if (!k) return no('kind-missing', '구분을 찾을 수 없습니다.', 404);
  const ad = adapterOf(k.family); if (!ad?.groupChoices || k.family === 'network') return no('no-group', '이 구분에는 묶음이 없습니다 — 장비마다 계정을 넣습니다.', 409);
  const le = loadIssue(ad, what); if (le) return le;
  return { ok: true, corp: c, base: k.base || k.key, family: k.family, ad };
}
export function groupChoices({ corp = '', kind = '' } = {}) {
  const g = groupScope({ corp, kind }, '묶음을 보이지 못했습니다.'); if (!g.ok) return g;
  const list = g.ad.groupChoices({ corp: g.corp, base: g.base }); const revs = new Map(); for (const x of (list && groupsOf(g.ad, g.corp, g.base)) || []) if (!revs.has(x.groupId)) revs.set(x.groupId, x.rev);
  return list ? { ok: true, groups: list.map((x) => (x.has ? { ...x, rev: revs.get(x.groupId) || '' } : x)) } : no('state-unreadable', '묶음에 걸린 계정을 읽지 못했습니다(‘없음’ 이 아닙니다).', 503);
}
/** 고른 묶음이 이 법인의 것인지 · 화면이 본 계정과 회차가 지금도 그것인지. seen(계정)이 undefined 거나 rev 가 비면 대조하지 않는다(옛 화면). still — 부른 뒤로 이 자리가 바뀌었으면 거절(저장 직전에 부른다). */
function pickGroup(g, groupId, seen, rev, { adding = false } = {}) {
  const list = g.ad.groupChoices({ corp: g.corp, base: g.base }); if (!list) return no('state-unreadable', '묶음에 걸린 계정을 읽지 못해 바꾸지 않았습니다.', 503);
  const hit = list.find((x) => x.groupId === groupId); if (!hit) return no('bad-group', '이 법인에서 고를 수 있는 묶음이 아닙니다 — 화면을 다시 읽으세요.', 409);
  const rows = () => (groupsOf(g.ad, g.corp, g.base) || []).filter((x) => x.groupId === groupId); const mine = (xs) => xs.filter((x) => x.acct === seen); const pick = (xs) => (seen && ((rev && mine(xs).find((x) => x.rev === rev)) || mine(xs)[0])) || xs[0] || null;   // 고칠 줄 — 같은 계정이 OS 단계와 법인 단계에 다 걸려 있으면 화면이 본 회차의 줄이다
  const xs = rows(); const now = xs.map((x) => x.acct); const row = pick(xs); const at = row?.rev || ''; const os = row ? row.os ?? null : null;   // 고른 줄의 단계 — 저장 · 지우기가 이 줄만 만지게 끝까지 넘긴다
  const rowNow = () => { const ys = rows(); return row ? ys.find((x) => x.acct === row.acct && (x.os ?? null) === os) : ys[0]; };
  if (seen !== undefined) {
    if (adding && !seen && hit.has) return no('exists', `이 묶음에는 이미 계정(${hit.who || '이름 모름'})이 있습니다 — 바꾸려면 그 계정을 열어 고치세요.`, 409, { existing: now[0] || '' });
    if (seen && !now.includes(seen)) return no('moved', GROUP_MOVED);
  }
  if (rev && rev !== at) return no('moved', GROUP_MOVED);
  return { ok: true, hit, os, still: () => ((rowNow()?.rev || '') === at ? null : no('moved', '확인하는 사이 이 묶음의 계정이 바뀌었습니다 — 화면을 다시 읽으세요.')) };
}
const GROUP_MOVED = '그 사이 이 묶음의 계정이 바뀌었거나 지워졌습니다 — 화면을 다시 읽으세요.';
/** still — 가져오기의 접속 시험이 넘긴다(기다리던 대기가 그대로인가). 이 자리의 회차 대조와 함께 저장 직전에 본다. maySend — 비밀을 보내기 바로 앞에서 묻는다(probeTarget 과 같은 뜻). */
export async function saveGroupAccount({ corp = '', kind = '', groupId = '', acct, rev, input = {}, verifyServerId = '', by = '', dryRun = false, tryPending = false, still = () => null, maySend = null, skip = null, wait = false } = {}) {
  const g = groupScope({ corp, kind }, '저장하지 않았습니다.'); if (!g.ok) return g;
  const id = t(groupId, 200); const p = pickGroup(g, id, acct, rev, { adding: true }); if (!p.ok) return p;
  const place = A.groupPlace(g.family, g.corp, g.base, id, p.os); const m = metaInput(input, place); if (!m.ok) return m;
  const ok = () => still() || p.still();
  const r = g.family === 'bm' ? await saveBmGroup({ corp: g.corp, groupId: id, groupName: p.hit.group, base: g.base, acct, at: p.os, input, verifyId: verifyServerId, by, dryRun, tryPending, still: ok, maySend, skip }) : await g.ad.saveGroup({ groupId: id, base: g.base, input, verifyId: verifyServerId, by, dryRun, still: ok, maySend, skip, wait });
  return dryRun ? r : turned(await keepMeta(saidKept(r, input), m, place, () => sigOfGroup(g.ad, g.corp, g.base, id, r.account?.id), by), () => renewGroup(place));
}
/** 그 묶음에 지금 걸린 값이 이 값 그대로인가 — 접속 시험이 저장까지 마치고 대기를 못 지웠을 때 ‘이미 저장한 것’ 을 알아본다. **서버 안에서만** 쓴다(응답에 실으면 비밀번호를 맞혀 볼 수 있다). */
export function groupHolds({ corp = '', kind = '', groupId = '', input = {} } = {}) {
  const g = groupScope({ corp, kind }, ''); if (!g.ok) return null; const id = t(groupId, 200);
  return g.family === 'bm' ? bmGroupHolds({ groupId: id, base: g.base, input }) : g.ad.groupHolds?.({ groupId: id, base: g.base, input }) || null;
}
export async function removeGroupAccount({ corp = '', kind = '', groupId = '', acct, rev, verifyServerId = '', confirmLosing = false, by = '', dryRun = false } = {}) {
  const g = groupScope({ corp, kind }, '지우지 않았습니다.'); if (!g.ok) return g;
  const id = t(groupId, 200); const p = pickGroup(g, id, acct, rev); if (!p.ok) return p;
  const place = A.groupPlace(g.family, g.corp, g.base, id, p.os);
  if (g.family === 'bm') { const x = await removeBmGroup({ corp: g.corp, groupId: id, base: g.base, acct, at: p.os, verifyId: verifyServerId, confirmLosing, by, dryRun, still: p.still }); return dryRun ? x : turned(forgetMeta(x, place, by), () => renewGroup(place)); }
  const r = await g.ad.removeGroup({ groupId: id, base: g.base, by, dryRun });
  // 묶음 계정을 지우면 그 계정으로 붙던 대상이 쓸 계정을 잃는다 — 베어메탈과 같이 한 번 되묻는다
  //   (iDRAC 은 장비가 값을 그대로 갖고 있어 잃는 대상이 없다 — 어댑터가 losing 을 싣지 않는다). 셀 수 없으면(null) 모른다고 말하고 되묻는다.
  const losing = r.effect && 'losing' in r.effect ? r.effect.losing : 0;
  if (dryRun && r.ok && losing !== 0 && confirmLosing !== true) return no('confirm-losing', `${losing === null ? '지우면 접속하지 않게 되는 대상이 몇 대인지 알 수 없습니다' : `지우면 대상 ${losing}대에 쓸 계정이 없어져 접속하지 않게 됩니다`} — 그대로 지우려면 한 번 더 확인하세요.`, 409, { effect: r.effect });
  return dryRun ? r : turned(forgetMeta(r, place, by), () => renewGroup(place));
}

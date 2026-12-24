/**
 * keyvault/view.js — 키볼트 화면이 **읽는 것**(비밀 없음). 바꾸는 것은 ops.js, 접속 판정은 bmusage/onboard/refs.js 다. 설계 docs/design/key-vault/README.md §11.
 *
 *  · 대상 · 계정 · 상태는 구분마다 다른 저장소를 어댑터(adapters/*.js)가 한 모양으로 낸 줄에서 센다 — 여기서 저장소를 직접 읽지 않는다.
 *  · 못 읽은 바탕은 그 칸을 ‘모름’ 으로(수가 없다) — 0 이나 ‘계정 없음’ 으로 보이지 않는다.
 *  · 읽기는 했는데 **아직 세지 못한 곳**(닿지 않는 vCenter · 목록을 보내지 않은 엣지)은 gaps 로 싣는다 — 그 칸은 ‘대상 없음’ 이 아니라 ‘모름’ 이다.
 *  · 대상이 만 개일 수 있어 줄은 잠깐(CACHE_MS) 함께 쓴다. 이 화면의 쓰기는 invalidate() 로 바로 버린다.
 */
import * as A from './accounts.js';
import { BM_FEATURES, FEATURE_SETS, notYetText } from './ops.js';
import { buildKeyVaultView } from './index.js';
import * as KS from '../bmusage/onboard/keyStore.js';
import { listDatacenters, datacentersLoadError, getDatacenterAssign } from '../datacenter/store.js';
import { corpNames } from './corpNames.js';
import { createYielder } from '../util/timeSlice.js';
import { usageRows, accountUseFingerprint, ownUseFingerprint, keyUsageLoadFailed } from '../sshaccess/usage.js';
import { accountStopFor, stateLoadError } from '../sshaccess/state.js';
import { census, usageIndex, idleOf, IDLE_DAYS, NO_CORP, SIG } from './adapters/common.js';
import * as bm from './adapters/bm.js';
import * as vm from './adapters/vm.js';
import * as idrac from './adapters/idrac.js';
import * as network from './adapters/network.js';
import { SEEN, markOf, revOf, renew } from './seen.js';

/** 대상 전용 줄 · 묶음 계정에 적어 둔 만료일 · 메모를 붙인다(만료일은 지금 값의 것일 때만 — accounts.js metaOf). */
const withMeta = (x, place) => { const m = A.metaOf(place, x[SIG]); return m ? Object.assign(x, m) : x; };
const rowMeta = (r) => (r.level === 'target' ? withMeta(r, A.targetPlace(r.ref)) : r);
/** 묶음에 걸린 계정 — 줄마다 화면이 볼 회차(rev · seen.js). 못 읽으면 null. 목록 · 저장 전 대조(targets.js)가 같은 함수를 쓴다. */
export const groupsOf = (ad, corp, base) => { const gs = ad.groups({ corp, base }); return gs && gs.map((g) => { const place = A.groupPlace(ad.family, corp, base, g.groupId, g.os); return { ...withMeta(g, place), rev: revOf(`${place}|${g.os || ''}`, markOf(g[SEEN], A.metaSeen(place))) }; }); };
const targetRev = (ref, mark) => revOf(A.targetPlace(ref), markOf(mark, A.metaSeen(A.targetPlace(ref))));
/** 대상 전용 자리의 지금 회차 — 없는 대상 · 여기서 바꿀 수 없는 대상은 ''. */
export function revOfTarget(ref) { const p = parseRef(ref); const x = p ? p.ad.seen(p.id) : null; return x ? targetRev(x.ref, x.mark) : ''; }
/** 대상의 주소 · 계정만의 서명 — 회차(revOfTarget)와 달리 만료일 · 메모를 넣지 않는다: 붙어 보는 사이 메모만 고친 것으로 보내기를 멈추지 않게(재현 — 멈추고 ‘붙어 볼 대상이 없다’ 고 말했다). 없거나 못 읽으면 ''. */
export function markOfTarget(ref) { const p = parseRef(ref); return (p && p.ad.seen(p.id)?.mark) || ''; }
/** 저장했다 — 그 자리의 다음 rev 는 새것이다(같은 값을 다시 넣었어도). */
export const renewTarget = (ref) => { const p = parseRef(ref); const x = p ? p.ad.seen(p.id) : null; if (x) renew(A.targetPlace(x.ref)); };
export const renewGroup = (place) => { for (const os of ['', 'linux', 'windows']) renew(`${place}|${os}`); };

export const ADAPTERS = Object.freeze([bm, vm, idrac, network]);
export const adapterOf = (family) => ADAPTERS.find((a) => a.family === family) || null;
/** ref(‘바탕:id’) → 어댑터와 id. 모양이 틀리거나 모르는 바탕이면 null. 읽기 · 바꾸기(targets.js)가 같은 함수를 쓴다. */
export function parseRef(ref) { const m = /^([a-z]{2,8}):([^\s].{0,238})$/.exec(typeof ref === 'string' ? ref : ''); const ad = m ? adapterOf(m[1]) : null; return ad ? { family: m[1], id: m[2], ad } : null; }
const CACHE_MS = 5_000;
let _cache = null; let _gen = 0; let _full = 0;
export function invalidate() { _gen += 1; _cache = null; }

/** 모든 바탕의 줄 — 하나가 실패해도 나머지는 보인다. @returns {Promise<{rows:object[], errors:Object<string,{code,reason}>}>} */
async function allRows({ now = Date.now() } = {}) {
  if (_cache && now - _cache.at < CACHE_MS) return _cache.p;
  const gen = _gen; _full += 1;
  const p = Promise.all(ADAPTERS.map(async (a) => {
    const err = a.loadError(); if (err) return { family: a.family, err };
    // 등록부가 둘인 바탕(네트워크 장비 = CVP · SAN)은 한쪽만 못 읽을 수 있다 — 읽은 줄은 보이고 수는 ‘모름’ 으로 둔다(빠진 장비가 있는 수를 정상처럼 보이지 않는다)
    try { return { family: a.family, rows: (await a.rows({ now })).map(rowMeta), err: a.partialError?.() || null }; } catch (e) { console.warn(`[키볼트] ${a.family} 목록을 만들지 못했습니다: ${String(e?.code || e?.name || 'Error').slice(0, 60)}`); return { family: a.family, err: { code: 'view-failed', reason: '목록을 만들지 못했습니다(서버 기록 확인).' } }; }
  })).then((xs) => ({ rows: xs.flatMap((x) => x.rows || []), errors: Object.fromEntries(xs.filter((x) => x.err).map((x) => [x.family, x.err])) }));
  _cache = { at: now, p };
  const r = await p; if (gen !== _gen && _cache?.p === p) _cache = null;
  return r;
}

/** 가져오기의 판정이 쓰는 줄 — 화면의 캐시(5초)를 쓰지 않고 지금 것을 읽는다. */
export function importRows() { invalidate(); return allRows({}); }
/** 시험 전용 — 모든 바탕의 줄을 만든 횟수(대기 하나마다 전체를 만들면 VM 8,000대에서 한 번에 0.3초씩 쌓인다). */
export const fullReads = () => _full;
/**
 * 이 대상들의 줄만 지금 것으로(캐시를 쓰지 않는다). 가져오기의 대기 하나를 풀 때 쓴다.
 * @param {Iterable<string>} refs @returns {Promise<{rows:Map<string, object[]>, unread:Map<string, string>}>} unread — 없어진 것이 아니라 **못 읽은** 대상과 까닭(저장처를 못 읽음 · 그 vCenter 의 목록을 받지 못함)
 */
export async function rowsOf(refs) {
  const by = new Map(); for (const ref of refs) { const p = parseRef(ref); if (!p) continue; const x = by.get(p.family) || { ad: p.ad, ids: new Set() }; x.ids.add(p.id); by.set(p.family, x); } const rows = new Map(); const unread = new Map();
  for (const [family, { ad, ids }] of by) {
    const lost = (why) => { for (const id of ids) if (!rows.has(`${family}:${id}`)) unread.set(`${family}:${id}`, why); }; const err = ad.loadError(); if (err) { lost(err.reason); continue; }
    try { for (const r of await ad.rows({ only: ids })) { if (!ids.has(parseRef(r.ref)?.id)) continue; const xs = rows.get(r.ref); if (xs) xs.push(rowMeta(r)); else rows.set(r.ref, [rowMeta(r)]); } } catch (e) { console.warn(`[키볼트] ${family} 대상을 다시 읽지 못했습니다: ${String(e?.code || e?.name || 'Error').slice(0, 60)}`); lost('목록을 만들지 못했습니다(서버 기록 확인).'); continue; }
    const none = [...ids].filter((id) => !rows.has(`${family}:${id}`)); if (none.length && ad.missing) for (const [id, why] of ad.missing(none)) unread.set(`${family}:${id}`, why);
  }
  return { rows, unread };
}
/** 그 줄이 쓰는 자격의 열쇠(attemptKey — 비밀 없음) — ‘이 값이 어디선가 통했다’ 를 견줄 때만. */
export const storedKeyOf = (r) => { const p = parseRef(r.ref); return p?.ad.storedKey ? p.ad.storedKey(p.id, r.acct) : null; };

/** 아직 세지 못한 곳 — {corp, kinds:[기본 구분 키], why}[]. 하나가 실패하면 그 바탕은 말하지 않는다(목록 자체는 allRows 의 errors 가 말한다). */
function gapsOf(errors) {
  const out = [];
  for (const a of ADAPTERS) { if (!a.gaps || errors[a.family]) continue; try { for (const g of a.gaps()) out.push({ corp: g.corp, kinds: [...g.kinds], why: g.why }); } catch (e) { console.warn(`[키볼트] ${a.family} 의 빠진 곳을 세지 못했습니다: ${String(e?.code || e?.name || 'Error').slice(0, 60)}`); } }
  return out;
}
const acctsUnreadable = (st) => (st.mode === 'unreadable' ? st.issue || { code: 'read-failed', reason: '키볼트 저장소(keyvault.db)를 읽지 못했습니다.' } : null);

const kindView = (k) => ({ key: k.key, name: k.name, base: k.base || k.key, family: k.family, os: k.os || '', auths: [...k.auths], features: Array.isArray(k.features) ? [...k.features] : null, note: k.note || '', custom: !!k.custom, hidden: !!k.hidden, ord: k.ord, createdAt: k.createdAt || null, createdBy: k.createdBy || '',
  usable: k.family === 'bm', notYet: k.family === 'bm' ? '' : notYetText(k) });

/** 오래 안 쓰인 계정 수 — 구분 전체 계정 · 공통 계정 · 대상 전용. 기록이 90일보다 짧으면 그 계정은 ‘모름’ 으로 따로 센다. */
function idleCount(rows, now) {
  if (keyUsageLoadFailed()) return { idle: null, unknown: null };
  const ix = usageIndex(usageRows()); let idle = 0; let unknown = 0;
  const add = (fps, since, setAt) => { const v = idleOf({ lastAt: Math.max(0, ...fps.map((f) => ix.lastAt(f))), since, setAt, now }); if (v === null) unknown += 1; else if (v) idle += 1; };
  const fpOf = (id, keyRef) => [accountUseFingerprint(id), ...(keyRef ? [KS.keyById(keyRef)?.fingerprint || ''] : [])].filter(Boolean);
  for (const a of A.listAccts()) if (!a.bad) add(fpOf(a.id, a.keyRef), ix.since.shared, a.createdAt || 0);
  if (!KS.keyStoreLoadError()) for (const a of KS.listAccountsRaw()) if (a.kind === 'os') add(fpOf(a.id, a.keyRef), ix.since.shared, a.pwSetAt || a.createdAt || 0);
  for (const r of rows) if (r.level === 'target' && r.acct.startsWith('own:') && !r.edge) add([ownUseFingerprint(r.acct.slice(4))], ix.since.own, r.setAt || 0);
  for (const r of rows) if (r.split === 'own' && !r.edge) add([ownUseFingerprint(r.ref.slice(r.ref.indexOf(':') + 1), { split: true })], ix.since.own, r.setAt || 0);   // 공통 계정의 이름에 이 서버만의 비밀번호
  return { idle, unknown };
}

/** 화면 첫 응답 — 구분 · 법인 · 현황 표의 칸 · 숫자. */
export async function buildVaultView({ now = Date.now() } = {}) {
  const status = buildKeyVaultView(); const kinds = A.listKinds().map(kindView); const st = A.kvState();
  const { rows, errors } = await allRows({ now }); const cells = [...census(rows).values()];
  const accts = A.listAccts(); const dcErr = !!datacentersLoadError();
  const corps = listDatacenters().map((d) => ({ id: String(d.id), name: String(d.name || d.id) }));
  // 법인을 지워도 그 법인에 걸어 둔 구분 전체 계정은 남는다 — 법인 줄이 없으면 볼 수도 지울 수도 없다(재현)
  if (!dcErr) { const known = new Set(corps.map((c) => c.id)); for (const id of new Set(accts.map((a) => a.corp))) if (id && !known.has(id)) corps.push({ id, name: `지운 법인(${id})`, gone: true }); }
  if (cells.some((c) => c.corp === NO_CORP)) corps.push({ id: NO_CORP, name: '법인에 넣지 않은 대상' });
  const held = new Map(); for (const a of accts) { const k = `${a.corp}\n${a.kind}`; const h = held.get(k); if (h) h.n += 1; else held.set(k, { corp: a.corp, kind: a.kind, n: 1 }); }
  const baseKeys = new Set(kinds.filter((k) => !k.custom).map((k) => k.key)); const sum = { total: 0, covered: 0, none: 0, pending: 0, unknown: 0, edge: 0, stopped: 0, unverified: 0 };
  for (const c of cells) if (baseKeys.has(c.kind)) for (const f of Object.keys(sum)) sum[f] += c[f];
  const nOf = (key) => cells.filter((c) => c.kind === key).reduce((a, c) => a + c.total, 0);
  return {
    at: now, status, state: st, writeIssue: A.kvWriteIssue({ secret: true, peek: true, now }),
    kinds: kinds.map((k) => ({ ...k, targets: errors[k.family] || !adapterOf(k.family) ? null : nOf(k.key), accounts: st.mode === 'unreadable' ? null : accts.filter((a) => a.kind === k.key).length })),
    maxKinds: A.MAX_KINDS, corps, corpsUnreadable: dcErr, cells, held: [...held.values()], gaps: gapsOf(errors), acctsUnreadable: acctsUnreadable(st), errors, missing: [...new Set(kinds.map((k) => k.family))].filter((f) => !adapterOf(f)),
    kpi: { ...sum, ...(() => { const i = idleCount(rows, now); return { idle: i.idle, idleUnknown: i.unknown }; })(), idleDays: IDLE_DAYS },
    features: BM_FEATURES.map((f) => ({ ...f })), featureSets: FEATURE_SETS.map((x) => ({ ...x, features: [...x.features] })), keys: { count: KS.keyStoreLoadError() ? null : KS.listKeysRaw().length },
  };
}

const USED = new Set(['ok', 'unverified', 'rejected', 'stopped']);
/** 여러 대상이 함께 쓰는 계정 하나의 상태 — 계정 단위 정지가 먼저, 다음은 붙어 본 적이 있는가. */
const sharedState = (id, version, xs, verifiedAt) => { const s = accountStopFor(id, version); return s?.unreadable ? { state: 'unknown' } : s ? { state: 'stopped', stoppedAt: s.at || null, stoppedOn: s.server || '' } : { state: verifiedAt || xs.some((r) => r.state === 'ok' && !r.split) ? 'ok' : 'unverified' }; };   // 이 서버만의 비밀번호로 붙은 성공은 그 계정의 비밀번호를 확인한 것이 아니다

/** 한 칸(법인 × 구분) — 걸린 계정과 대상. kind '' = 그 법인 전체. */
export async function buildScope({ corp = '', kind = '', now = Date.now() } = {}) {
  const k = kind ? A.kindByKey(kind) : null; if (kind && (!k || k.unreadable)) return null;
  const { rows: all, errors } = await allRows({ now }); const rows = all.filter((r) => r.corp === corp && (!kind || r.kind === kind || r.base === kind));
  const names = new Map(A.listKinds().map((x) => [x.key, x])); const accounts = []; const seen = new Set();
  const push = (level, id, base) => { const key = `${level}\n${base.groupId || ''}\n${base.os || ''}\n${id}`; if (seen.has(key)) return; seen.add(key); const xs = rows.filter((r) => r.acct === id && r.level === level && (!base.groupId || r.groupId === base.groupId)); accounts.push({ level, ...base, acct: id, uses: xs.filter((r) => USED.has(r.state)).length, ...(xs.some((r) => r.split) ? { splitN: xs.filter((r) => r.split).length } : {}), pending: xs.filter((r) => r.state === 'pending').length, ...(base.state ? {} : sharedState(id, base.version, xs, base.verifiedAt)), version: undefined }); };
  // 구분 전체 계정(이 구분 · 이 구분을 바탕으로 한 사용자 구분)
  for (const a of A.listAccts().filter((x) => x.corp === corp && (!kind || x.kind === kind || names.get(x.kind)?.base === kind))) {
    const kk = names.get(a.kind); const v = A.acctView(a); const key = a.keyRef ? KS.keyById(a.keyRef) : null;
    push(kk?.custom ? 'kind' : 'base', a.id, { kind: a.kind, kindName: kk?.name || a.kind, who: a.bad ? '' : KS.loginNameOf(KS.accountById(a.id)), auth: a.auth || '', keyName: key?.name || '', keyType: key?.algo || '', keyHasPassphrase: !!key?.passphrase, keyMissing: !!a.keyRef && !key, features: v.features ?? null, setAt: a.pwSetAt || key?.createdAt || null, expires: a.expires ?? null, note: a.note || '', verifiedAt: a.verifiedAt, verifiedOn: a.verifiedOn, updatedAt: a.updatedAt, username: a.username || '', domain: a.domain || '', keyRef: a.keyRef || '', via: a.via || '', port: a.port ?? null,
      version: a.password ? KS.accountSecretVersion(KS.accountById(a.id)) : null, ...(a.bad ? { state: 'unknown', bad: a.bad, featuresUnknown: true } : {}) });
  }
  // 묶음에 걸린 계정
  let groupsUnreadable = false; const bases = kind ? [k.base || k.key] : [...names.values()].filter((x) => !x.custom).map((x) => x.key);
  for (const b of bases) {
    const ad = adapterOf(names.get(b)?.family); if (!ad?.groups || errors[ad.family]) continue;
    const gs = groupsOf(ad, corp, b); if (!gs) { groupsUnreadable = true; continue; }
    for (const g of gs) { const acc = ad.family === 'bm' ? KS.accountById(g.acct) : null; push('group', g.acct, { kind: b, ...g, ...(acc ? { verifiedAt: acc.verifiedAt, verifiedOn: acc.verifiedOn, version: acc.password ? KS.accountSecretVersion(acc) : null } : {}) }); }
  }
  const own = rows.filter((r) => r.level === 'target');
  const ends = own.map((r) => r.expires).filter((x) => x > 0); if (own.length) accounts.push({ level: 'target', n: own.length, expires: ends.length ? ends.reduce((a, b) => (b < a ? b : a)) : null, expiring: ends.filter((x) => x - now <= IDLE_DAYS * 86_400_000).length, uses: new Set(own.map((r) => r.ref)).size, byAuth: own.reduce((m, r) => ({ ...m, [r.auth || 'unknown']: (m[r.auth || 'unknown'] || 0) + 1 }), {}), unverified: own.filter((r) => r.state === 'unverified').length, stopped: own.filter((r) => r.state === 'stopped' || r.state === 'rejected').length, unknown: own.filter((r) => r.state === 'unknown').length });
  const fam = kind ? k.family : ''; const st = A.kvState(); const mine = new Set(bases); const gap = [...new Set(gapsOf(errors).filter((g) => g.corp === corp && g.kinds.some((x) => mine.has(x))).map((g) => g.why))];
  return { at: now, corp, kind, gap, acctsUnreadable: acctsUnreadable(st), accounts, rows, targets: new Set(rows.map((r) => r.ref)).size, groupsUnreadable, error: fam ? errors[fam] || null : null, errors, notReady: fam && !adapterOf(fam) ? notYetText(k) : '' };
}

/** 만료일 · 메모를 적을 때 — 그 자리의 지금 지문(방금 저장한 값의 것). */
export async function sigOfTarget(ref) { const p = parseRef(ref); const r = p && !p.ad.loadError() ? await p.ad.target(p.id) : null; return r?.lines?.find((x) => x.level === 'target')?.[SIG] || ''; }
export const sigOfGroup = (ad, corp, base, groupId, acct = '') => { const gs = (ad.groups({ corp, base }) || []).filter((g) => g.groupId === groupId); return (gs.find((g) => g.acct === acct) || gs[0])?.[SIG] || ''; };
/** 없어진 대상의 자리인가 — 다 읽은 바탕만 답한다(VM 은 인벤토리가 잠깐 비므로 묻지 않는다). */
export async function goneMetas() {
  const { rows, errors } = await allRows({}); const live = new Set(rows.map((r) => A.targetPlace(r.ref))); const done = new Set(['bm', 'idrac', 'network'].filter((f) => !errors[f]));
  return { gone: (place) => { const m = /^t:([a-z]+):/.exec(place); return !!m && done.has(m[1]) && !live.has(place); } };
}
/** 대상 하나. */
export async function buildTarget(ref) {
  const p = parseRef(ref); if (!p) return null; const err = p.ad.loadError(); if (err) return { ref, error: err };
  const r = await p.ad.target(p.id); if (r?.lines) r.lines.forEach(rowMeta);
  return r?.[SEEN] ? { ...r, rev: targetRev(r.ref, r[SEEN]) } : r;
}

const KS_GAP = Object.freeze({ short: '저장소를 읽지 못함', text: 'SSH 키 · 공통 계정 저장소(ssh-keys.json)를 읽지 못해 공통 계정과 키의 이름을 모릅니다(지워진 것이 아닙니다).' });
/** 찾지 못한 구분 전체 계정(kv_…)의 이름을 모르는 까닭 — 저장소를 읽었어도 지운 기록(A.removedAccts)이 없으면 이것을 말한다. 잃어버린 저장소를 복구하며 계정을 하나 넣는 순간 나머지가 모두 ‘지운 계정’ 이 됐다(재현). */
function kvNameGap() {
  const { mode } = A.kvState();
  if (mode === 'unreadable') return { short: '저장소를 읽지 못함', text: '키볼트 저장소(keyvault.db)를 읽지 못해 구분 전체 계정의 이름을 모릅니다(지워진 것이 아닙니다).' };
  if (mode === 'off') return { short: '키볼트가 꺼져 있음', text: '자격증명 저장 방식이 ‘암호화’ 가 아니어서 키볼트를 읽지 않습니다 — 구분 전체 계정의 이름을 모릅니다(지워진 것이 아닙니다).' };
  return { short: '저장소에서 찾지 못함', text: '키볼트 저장소(keyvault.db)에 없고 지운 기록도 없는 구분 전체 계정이 있습니다 — 지워진 것인지 알 수 없습니다. 저장소를 새로 만들었거나 옛 사본으로 되돌렸으면 그때 잃은 것일 수 있습니다.' };
}
/** 변경 이력(vaultHistory)이 가리키는 대상 가운데 지금 목록에 있는 것의 이름 — 쓰인 적 없는 대상은 사용 기록에 줄이 없어 화면이 이름을 모른다. */
function historyNames(rows) {
  const refs = new Set((A.vaultHistory({ limit: 300 }) || []).map((e) => String(e.target).replace(/~split$/, ''))); return Object.fromEntries(rows.filter((r) => refs.has(r.ref)).map((r) => [r.ref, r.name]));
}

/** 사용 기록 탭 — 어느 기능이 · 어느 대상에 · 어느 계정으로 · 언제 · 결과(시안 ② ‘나머지 탭’). 법인 · 구분 · 계정 · 글자로 좁힌다. */
export async function buildUsage({ corp = null, kind = '', acct = '', q = '', limit = 500 } = {}) {
  const { rows: all, errors } = await allRows({}); const lc = (v) => String(v ?? '').toLowerCase();
  const at = new Map(); for (const r of all) { const k = `${lc(r.name)}\n${lc(r.groupId)}`; if (!at.has(k)) at.set(k, r); }
  const ksBad = !!KS.keyStoreLoadError(); const keys = new Map((ksBad ? [] : KS.listKeysRaw()).map((k) => [k.fingerprint, k])); const kvWhy = kvNameGap(); const removed = A.removedAccts();
  const accName = new Map([...(ksBad ? [] : KS.listAccountsRaw()).map((a) => [a.id, a.name || a.username || '']), ...A.listAccts().map((a) => [a.id, a.bad ? '' : a.username || ''])]);
  // 이름을 못 찾은 까닭이 ‘지웠다’ 인지 ‘저장소를 못 읽었다’ 인지 가른다 — 손상 사고 중에 누가 계정을 지운 것으로 읽힌다. gap = 화면이 표 위에서 말할 것
  const lost = (why, gone) => (why ? { who: `모름(${why.short})`, gap: why.text } : { who: gone });
  const whoOf = (fp) => {
    if (fp.startsWith('OWN:')) return { acct: `own:${fp.slice(4)}`, auth: 'password', who: fp.endsWith('~split') ? '이 서버만의 비밀번호' : '대상 전용' };
    if (fp.startsWith('ACCT:')) { const id = fp.slice(5); return { acct: id, auth: 'password', ...(accName.has(id) ? { who: accName.get(id) } : lost(id.startsWith('kv_') ? !removed.has(id) && kvWhy : ksBad && KS_GAP, '지운 계정')) }; }
    const k = keys.get(fp); return { acct: k?.id || '', auth: 'ssh-key', ...(k ? { who: k.name } : lost(ksBad && KS_GAP, '지운 키')) };
  };
  const word = lc(q).trim(); const out = []; const gaps = new Set();
  for (const u of usageRows()) {
    const r = at.get(`${lc(u.server)}\n${lc(u.corp)}`) || null; const { gap, ...w } = whoOf(u.fingerprint);
    if (corp !== null && (r ? r.corp : NO_CORP) !== corp) continue; if (kind && r?.kind !== kind && r?.base !== kind) continue;
    if (acct && w.acct !== acct) continue; if (word && ![u.server, w.who, r?.addr, u.feature].some((x) => lc(x).includes(word))) continue;
    if (gap) gaps.add(gap); out.push({ server: u.server, ref: r?.ref || '', addr: r?.addr || '', corp: r ? r.corp : null, kind: r?.kind || '', feature: u.feature, ...w, count: u.count ?? null, firstAt: u.firstAt || null, lastAt: u.lastAt || null, lastOk: !!u.lastOk, lastCode: u.lastCode || '', lastOkAt: u.lastOkAt || null });
  }
  out.sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0)); const n = Math.max(1, Math.min(2000, Number(limit) || 500));
  return { rows: out.slice(0, n), total: out.length, loadFailed: keyUsageLoadFailed(), errors, namesUnread: [...gaps], names: historyNames(all) };
}

const EXPORT_HEAD = ['corp', 'kind', 'scope', 'target', 'group', 'auth', 'username', 'domain', 'password', 'key', 'token', 'expires', 'features', 'note'];
/** 묶음 계정이 걸린 저장소 — groups() 가 null(못 읽음)일 때 이름을 말한다. */
const GROUP_STORE = Object.freeze({ bm: '서버 접속 상태(ssh-access-state.json)', vm: '게스트 계정 설정(gpu-guest.json · central-agent-gpu-guest.json)', idrac: 'iDRAC 스캔 대역(idrac-scan-ranges.json)' });
/** 못 읽으면 줄이 빠지거나 이름이 비는 저장소. 평문 방식이라 꺼진 키볼트(off)는 못 읽은 것이 아니다. */
const unreadStores = () => [A.kvState().mode === 'unreadable' && '키볼트 저장소(keyvault.db)', KS.keyStoreLoadError() && 'SSH 키 · 공통 계정 저장소(ssh-keys.json)', stateLoadError() && GROUP_STORE.bm, datacentersLoadError() && '법인 등록부(datacenters.json)'].filter(Boolean);
/** 내보내기(값 제외 — D5): 가져오기 양식과 같은 열 순서. 비밀번호 · 토큰 칸은 언제나 비운다. 풀지 못한 계정은 이름을 모르므로 까닭을 메모에 적는다.
 *  묶음 줄은 화면(buildScope)과 같은 원천에서 만든다 — 대상 줄에서 모으면 쓰는 대상이 없는 묶음 계정이 빠진다. unread 가 있으면 파일을 내보내지 않는다(빠진 줄은 ‘계정 없음’ 으로 읽힌다). */
export async function buildExport({ corp = null, kind = '' } = {}) {
  const { rows, errors } = await allRows({}); const unread = new Set(unreadStores()); const refuse = () => ({ head: EXPORT_HEAD, rows: [], errors, unread: [...unread], gaps: [] }); if (unread.size) return refuse();
  const named = corpNames(); const names = named.names; const corpName = (c) => (names.has(c) ? named.textOf(c) : c); const list = A.listKinds(); const kinds = new Map(list.map((k) => [k.key, k])); const accts = A.listAccts(); const out = [];
  const only = kind ? kinds.get(kind)?.base || kind : ''; const mine = (c, k, base) => (corp === null || c === corp) && (!kind || k === kind || base === kind);
  const day = (ms) => (ms ? new Date(ms).toISOString().slice(0, 10) : ''); const user = (who) => { const m = /^(.*?)[\\](.*)$/.exec(who || ''); return m ? [m[2], m[1]] : [who || '', '']; };
  for (const a of accts) if (mine(a.corp, a.kind, kinds.get(a.kind)?.base || a.kind)) out.push([corpName(a.corp), a.kind, 'all', '', '', a.bad ? '' : a.auth, a.bad ? '' : a.username, a.bad ? '' : a.domain || '', '', (a.keyRef && KS.keyById(a.keyRef)?.name) || '', '', day(a.expires), (a.features || []).join(' '), a.bad ? '저장된 값을 풀지 못함' : a.note || '']);
  // 묶음은 법인마다 · 바탕 구분마다 묻는다 — 법인 목록에 없는 곳(지운 법인 · 법인에 넣지 않은 대상)도 빠뜨리지 않는다
  const corps = corp !== null ? [corp] : [...new Set([...names.keys(), ...Object.values(getDatacenterAssign()), ...accts.map((a) => a.corp), ...rows.map((r) => r.corp), NO_CORP])];
  const bases = list.filter((k) => !k.custom && (!only || k.key === only)); const pause = createYielder(); const seen = new Set();
  for (const c of corps) for (const { key: b, family } of bases) {
    const ad = adapterOf(family); if (!ad?.groups || errors[family]) continue; await pause();
    const gs = groupsOf(ad, c, b); if (!gs) { unread.add(GROUP_STORE[family] || family); continue; }
    for (const g of gs) { const key = `${c}\n${g.groupId}\n${g.os}\n${g.acct}`; if (seen.has(key)) continue; seen.add(key); const [u, d] = user(g.who); out.push([corpName(c), b, 'group', '', g.group || '', g.auth || '', u, d, '', g.keyName || '', '', day(g.expires), (g.features || []).join(' '), g.note || (g.missing ? '이 계정이 목록에 없음' : '')]); }
  }
  if (unread.size) return refuse();
  for (const r of rows) {
    if (r.level !== 'target' || !mine(r.corp, r.kind, r.base) || seen.has(r.ref)) continue; seen.add(r.ref); const [u, d] = user(r.who);
    out.push([corpName(r.corp), r.kind, 'target', r.name, r.group, r.auth, u, d, '', r.keyName || '', '', day(r.expires), (r.features || []).join(' '), r.note || '']);
  }
  return { head: EXPORT_HEAD, rows: out, errors, unread: [], gaps: gapsOf(errors).filter((g) => (corp === null || g.corp === corp) && (!only || g.kinds.includes(only))) };
}

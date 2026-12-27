/**
 * keyvault/adapters/bm.js — 베어메탈(OS 등록부 bm-storage.json)의 대상과 쓰이는 계정(비밀 없음). 모양은 common.js.
 *
 *  · 무엇이 쓰이는가는 접속 판정과 **같은 함수**로 묻는다(refs.effectiveAccountOf · resolveOsAuth peek) — 여기서 순서를 흉내 내지 않는다.
 *  · 전용 계정을 일부 기능에만 쓰는 서버는 두 줄(전용 · 물려받은 계정).
 *  · 공통 계정의 이름에 **이 서버만의 비밀번호**(등록부 splits)로 붙는 줄은 `split: 'own'|'missing'` — 계정(acct · 쓸 수 있는 기능)은 그대로 그 계정이고, 로그인 이름 · 값의 나이 · 사용 기록 · 자격 지문은 그 비밀번호의 것이다.
 *  · 엣지가 수집하는 서버: 중앙에 저장된 계정은 그대로 보이고(그 계정이 엣지로 간다), 없으면 ‘엣지에서 정함’ — ‘계정 없음’ 으로 세지 않는다.
 */
import * as REFS from '../../bmusage/onboard/refs.js';
import * as KS from '../../bmusage/onboard/keyStore.js';
import * as SVC from '../../sshaccess/service.js';
import * as A from '../accounts.js';
import { listBmServersRaw, registryLoadError, hasOwnCred, isSplitOwn, inheritActive, inheritKeyOf, bmOwnPwAge } from '../../bmstor/registry.js';
import { bmstorAuthStopPeek } from '../../bmstor/poller.js';
import { usageRows, accountUseFingerprint, ownUseFingerprint } from '../../sshaccess/usage.js';
import { addrKey } from '../../bmusage/onboard/bindRule.js';
import { datacenterOfVcenter, datacenterOfServer } from '../../datacenter/store.js';
import { assignFor } from '../../sshaccess/state.js';
import { pushAll } from '../../util/pushAll.js';
import { createYielder } from '../../util/timeSlice.js';
import { bmKindOf } from '../kinds.js';
import { ownSig, ownGone } from '../ops.js';
import { SEEN, markOf } from '../seen.js';
import { usageIndex, refOf, SIG, IDENT, identOf, reachOf } from './common.js';
import { attemptKey } from '../attemptKey.js';
import { store } from '../../store.js';

export const family = 'bm';
export const kinds = Object.freeze(['bm-linux', 'bm-windows']);
export const loadError = () => (registryLoadError() ? { code: 'registry-unreadable', reason: 'OS 계정 등록부(bm-storage.json)를 읽지 못했습니다.' } : null);

const t = (v, max = 256) => (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, max).trim();
const LEVEL_OF = { kind: 'kind', os: 'group', corp: 'group', base: 'base' };
/** 못 읽어서 모르는 것 — ‘계정 없음’ 도 ‘정지’ 도 아니다. */
const UNKNOWN_CODES = new Set(['store-unreadable', 'state-unreadable', 'account-state-unreadable', 'vault-unreadable', 'vault-value-lost', 'kv-unreadable', 'kv-account-lost', 'dc-unreadable', 'key-unreadable', 'account-secret-lost']);
/** 화면의 짧은 까닭 — 앞 문장만, 괄호 안은 뺀다(긴 안내는 대상을 열었을 때). 괄호 안의 줄표에서 자르면 ‘… 정지됐습니다(계정 잠금 방지’ 처럼 끊겼다. */
export function short(code) {
  const s = REFS.AUTH_ERROR[code] || ''; let out = ''; let d = 0;
  for (let i = 0; i < s.length && out.length < 160; i += 1) { const c = s[i]; if (c === '(') d += 1; else if (c === ')') d = Math.max(0, d - 1); else if (!d) { if (s.startsWith(' — ', i)) break; out += c; } }
  return out.trim();
}
/** 줄에는 앞 절만 — 푸는 길까지 든 전문은 whyMore 로(목록은 title, 대상 패널은 그 글 그대로). 앞 절만 남기면 ‘다시 넣거나 되돌리세요’ 가 어디에도 보이지 않았다. */
const told = (code) => { const why = short(code); const full = REFS.AUTH_ERROR[code] || ''; return { why, ...(full && full !== why ? { whyMore: full } : {}) }; };
const authOf = (acc, r) => (r?.authKind === 'key' || (acc?.keyRef && r?.authKind !== 'password') ? 'ssh-key' : acc?.logon === 'ad' ? 'domain' : 'password');

/** 그 계정의 이름에 이 서버만의 비밀번호로 붙는가 — 붙으면 그 줄에서 달라지는 칸(없으면 null). r — 접속 판정(키로 붙으면 비밀번호가 나뉘어도 그대로 키다). */
function cutOf(s, acc, { auth = '', via = '' }, r) {
  if (!acc || r?.authKind === 'key' || !SVC.usesOwnLine(s, acc, { auth, via })) return null;
  const p = REFS.splitOfAccount(s, acc.id);
  return { fp: ownUseFingerprint(s.id, { split: true }), row: { split: p.password && !p.issue ? 'own' : 'missing', who: p.login || KS.loginNameOf(acc), keyName: '', setAt: p.at || null, [SIG]: A.credSig(`split:${acc.id}|${p.login || ''}\u0000${p.password || ''}`) } };
}
const kindOf = (s) => { const own = t(s.kind); const base = bmKindOf(s); if (!own) return { kind: base, base }; const k = A.kindByKey(own); return k && !k.unreadable ? { kind: k.key, base } : { kind: base, base, kindMissing: own }; };
/** 자격의 신원 — 서버 전용 비밀번호는 값, 고른 공통 계정 · 키는 그것과 그 판(비밀번호를 바꾸면 만료일은 새로 정한다). */
const sigText = (acc, key, own) => (acc ? `acct:${acc.id}|${KS.accountSecretVersion(acc)}|${acc.keyRef || ''}` : key ? `key:${key.id}` : `own:${own}`); const line0 = (s) => t(s.username) || 'root';
/** 한 줄 — 전용(which 'own') 또는 물려받은 쪽('shared'). @returns {object} Row 의 계정 칸 */
function lineOf(s, which, { ix, accById }) {
  const shared = which === 'shared'; const edge = !!t(s.agent);
  const ef = REFS.effectiveAccountOf(s, { shared });
  const none = { level: '', who: '', acct: '', auth: '', keyName: '', features: null, lastOkAt: 0, setAt: null, why: '' };
  if (!shared || ef.source === 'own') {
    const acc = t(s.credRef) ? accById.get(t(s.credRef)) : null; const key = t(s.keyRef) ? KS.keyById(t(s.keyRef)) : null;
    const r = edge && !acc && !key ? { ok: !s.vaultIssue && s.password !== null, code: s.vaultIssue || 'vault-value-lost', username: t(s.username) || 'root', password: s.password, authKind: 'password' } : REFS.resolveOsAuth(s, { feature: 'conn-test', peek: true });
    const age = acc || key ? null : bmOwnPwAge(s.id);
    const fp = r.keyFingerprint || (acc ? accountUseFingerprint(acc.id) : ownUseFingerprint(s.id));
    const line = { ...none, level: 'target', who: acc ? KS.loginNameOf(acc) : t(s.username) || 'root', acct: acc ? acc.id : key ? key.id : `own:${s.id}`, auth: key ? 'ssh-key' : acc ? authOf(acc, r) : /[\\@]/.test(t(s.username)) && s.os === 'windows' ? 'domain' : 'password',
      keyName: key?.name || (acc?.keyRef ? KS.keyById(acc.keyRef)?.name || '' : ''), ...(acc ? { sharedName: acc.name } : {}), features: isSplitOwn(s) ? [...s.ownFeatures] : null, setAt: acc ? acc.pwSetAt || null : key ? key.createdAt || null : age?.changedAt || null, ...(age && !age.changedAt ? { setSince: age.movedAt || null } : {}), ...(age ? { src: age.src || '' } : {}), [SIG]: A.credSig(sigText(acc, key, `${line0(s)}\u0000${s.password || ''}`)) };
    const cut = cutOf(s, acc, { auth: s.osAuth === 'password' ? 'password' : '' }, r); if (cut) return { ...line, ...cut.row, ...stateOf(s, r, { ix, fp: cut.fp, setAt: cut.row.setAt }) };
    return { ...line, ...stateOf(s, r, { ix, fp, setAt: line.setAt }) };
  }
  if (ef.unreadable || ef.issue === 'kv-unreadable' || ef.issue === 'dc-unreadable') return { ...none, state: 'unknown', ...told(ef.issue || 'account-state-unreadable') };
  const acc = ef.accountId ? accById.get(ef.accountId) : null;
  const base = { ...none, level: LEVEL_OF[ef.level] || (ef.level === 'all' || ef.level === 'linux' || ef.level === 'windows' ? 'group' : ''), who: acc ? KS.loginNameOf(acc) : '', acct: ef.accountId || '', auth: acc ? authOf(acc, null) : '', keyName: acc?.keyRef ? KS.keyById(acc.keyRef)?.name || '' : '',
    features: Array.isArray(acc?.features) ? [...acc.features] : null, setAt: acc?.pwSetAt || (acc?.keyRef ? KS.keyById(acc.keyRef)?.createdAt || null : null), via: ef.via || '' };
  if (ef.pending) return { ...base, state: 'pending', why: ef.issue ? short(ef.issue) : s.inherit ? '주소 · OS · 법인 · 구분이 바뀌어 다시 승인해야 합니다' : '아직 승인하지 않은 서버입니다' };
  if (!REFS.isInherited(ef.source)) {
    if (edge) return { ...none, state: 'edge', why: '그 엣지 포탈이 자기 계정으로 붙습니다. 중앙이 맡기는 스토리지 수집에 쓸 비밀번호는 여기에 없습니다' };   // 스토리지 위임 잡은 중앙의 항목 비밀번호를 싣는다(bmstor/poller.js) — 비어 있으면 그 수집만 ‘계정 없음’ 이다
    if (ef.issue) return { ...none, state: 'stopped', ...told(ef.issue) };
    return { ...none, state: 'none', why: ef.mismatch ? '묶음에 걸린 계정의 OS 가 다릅니다' : '' };
  }
  const r = REFS.resolveOsAuth(s, { feature: 'conn-test', peek: true, shared });
  const cut = cutOf(s, acc, ef, r); if (cut) return { ...base, auth: authOf(acc, r), ...cut.row, ...stateOf(s, r, { ix, fp: cut.fp, setAt: cut.row.setAt, shared, via: ef.via }) };
  return { ...base, auth: authOf(acc, r), ...stateOf(s, r, { ix, fp: r.keyFingerprint || accountUseFingerprint(ef.accountId), setAt: base.setAt, shared, via: ef.via }) };
}
function stateOf(s, r, { ix, fp, setAt, shared = false, via = '' }) {
  if (!r.ok) {
    if (UNKNOWN_CODES.has(r.code)) return { state: 'unknown', ...told(r.code), code: r.code };
    if (r.code === 'no-account' || r.code === 'own-feature') return { state: 'none', why: '' };
    if (r.code === 'account-refused-here') return { state: 'rejected', why: '이 서버가 로그인을 거부했습니다', code: r.code, stoppedAt: r.stoppedAt || null };   // 계정은 멈추지 않았다 — 이 서버에만 보내지 않는다(sshaccess/accountTrust.js)
    return { state: 'stopped', ...told(r.code), code: r.code, ...(r.stoppedAt ? { stoppedAt: r.stoppedAt, stoppedOn: r.stoppedOn || '' } : {}) };
  }
  const name = s.name || s.host;
  const lastOkAt = ix.okAt(fp, name, s.vcenterId);   // 근거는 이 계정의 사용 기록만 — 수집 결과의 시각은 어느 계정으로 붙었는지 적지 않아, 계정을 바꾼 서버가 한 번도 붙어 보지 않고 ‘확인됨’ 이었다(재현)
  // 이 대상만 거부 — 스토리지 수집의 정지 기록(자격 · 접속처가 지금과 같을 때만) 또는 사용 기록의 거부(그 뒤 성공 · 새 값이 없을 때)
  const stopOf = (a, more = {}) => bmstorAuthStopPeek({ ...REFS.serverForFeature(s, '', { shared }), ...more, username: a.username, password: a.password, ...(a.keyFingerprint ? { keyFingerprint: a.keyFingerprint } : {}) }) || null;
  const byKey = stopOf(r); let st = byKey;
  // 키로 붙는 계정을 WinRM 에도 쓰는 서버 — 사람이 읽는 길(WinRM)은 비밀번호라 정지 자리가 따로다. 키의 자리만 보면 그 비밀번호가 거부돼 멈춘 것이 보이지 않는다
  if (!st && via === 'winrm' && r.authKind === 'key') { const w = REFS.resolveOsAuth(s, { feature: 'conn-test', winrm: true, peek: true, shared }); if (w.ok && w.authKind === 'password') st = stopOf(w, { via: 'winrm' }); }
  const rejAt = ix.rejAt(fp, name, s.vcenterId);
  if (st || (rejAt > lastOkAt && rejAt > (setAt || 0))) return { state: 'rejected', why: r.authKind === 'key' && (byKey || !st) ? '이 서버가 키를 거부했습니다' : '이 서버가 로그인을 거부했습니다', stoppedAt: Number(st?.at) || rejAt || null, lastOkAt };
  return { state: lastOkAt && lastOkAt >= (setAt || 0) ? 'ok' : 'unverified', lastOkAt };   // 값을 새로 넣은 뒤의 성공만 ‘확인됨’ 이다
}

const ctxOf = () => ({ ix: usageIndex(usageRows()), accById: SVC.accountLookup() });
const headOf = (s, names) => ({ ref: refOf('bm', s.id), name: s.name || s.host, addr: `${s.host}:${Number(s.port) || 22}`, os: s.os || '', corp: datacenterOfServer(s), groupId: t(s.vcenterId), group: names.get(t(s.vcenterId)) || t(s.vcenterId), ...kindOf(s), edge: t(s.agent), enabled: s.enabled !== false,
  expectAddr: addrKey(s.host, s.port, s.username), expectKey: inheritKeyOf(s), ...reachOf(!t(s.agent)), [IDENT]: identOf(s.id, s.name || s.host, String(s.host || '').trim().toLowerCase(), Number(s.port) || 22, s.os || '', t(s.agent).toLowerCase()) });
const vcNames = () => new Map((store.get()?.vcenters || []).filter((v) => v?.id).map((v) => [String(v.id), String(v.name || v.id)]));
function linesOf(s, names, ctx) {
  const head = headOf(s, names); const own = hasOwnCred(s);
  const out = own ? [{ ...head, ...lineOf(s, 'own', ctx) }] : [];
  if (!own || isSplitOwn(s)) out.push({ ...head, ...lineOf(s, 'shared', ctx) });
  return out;
}

/** 이 법인의 묶음(vCenter)에 걸린 계정 — 쓰는 대상이 하나도 없어도 보인다. 상태 파일을 못 읽으면 null(모름). */
export function groups({ corp, base }) {
  const os = base === 'bm-windows' ? 'windows' : 'linux'; const acc = SVC.accountLookup(); const out = [];
  for (const [id, name] of vcNames()) {
    if ((datacenterOfVcenter(id) || '') !== corp) continue;
    for (const level of [os, 'all']) {
      const x = assignFor(id, level); if (x?.unreadable) return null; if (!x) continue;
      const a = acc.get(x.account); if (level === 'all' && a && KS.accountFamily(a) !== os) continue;
      out.push({ groupId: id, group: name, os: level === 'all' ? '' : os, acct: x.account, who: a ? KS.loginNameOf(a) : '', name: a?.name || '', missing: !a, auth: a ? authOf(a, x.auth === 'password' ? { authKind: 'password' } : null) : '', keyName: a?.keyRef ? KS.keyById(a.keyRef)?.name || '' : '',
        features: Array.isArray(a?.features) ? [...a.features] : null, ...(a ? {} : { featuresUnknown: true }), setAt: a?.pwSetAt || (a?.keyRef ? KS.keyById(a.keyRef)?.createdAt || null : null), [SIG]: a ? A.credSig(sigText(a, null, '')) : '', [SEEN]: markOf(x, a && [a.id, a.username, a.domain, a.os, a.logon, a.keyRef, a.password ?? null, a.features ?? null, a.updatedAt]) });
    }
  }
  return out;
}

/** 이 법인에서 고를 수 있는 묶음(vCenter) 전부 — 지금 계정이 있는가 · 그 OS 의 대상 수(엣지가 수집하는 서버는 물려받지 않으므로 세지 않고 말한다). 상태 파일을 못 읽으면 null. */
export function groupChoices({ corp, base }) {
  const has = groups({ corp, base }); if (!has) return null;
  const n = new Map(); for (const s of listBmServersRaw()) { if (bmKindOf(s) !== base) continue; const c = n.get(t(s.vcenterId)) || { mine: 0, edge: 0 }; c[t(s.agent) ? 'edge' : 'mine'] += 1; n.set(t(s.vcenterId), c); }
  const out = [];
  for (const [id, name] of vcNames()) {
    if ((datacenterOfVcenter(id) || '') !== corp) continue;
    const g = has.find((x) => x.groupId === id && x.os) || has.find((x) => x.groupId === id) || null; const c = n.get(id) || { mine: 0, edge: 0 };
    out.push({ groupId: id, group: name, who: g ? g.who || g.name || '' : '', has: !!g, acct: g?.acct || '', targets: loadError() ? null : c.mine, note: c.edge ? `엣지가 수집하는 서버 ${c.edge}대는 그 엣지 포탈에서 정합니다` : '' });
  }
  return out;
}

/** 공통 계정 하나의 열쇠 — attemptKey 라 비밀이 없다. */
export const accountKey = (a) => (a ? attemptKey({ auth: a.auth || (a.logon === 'ad' ? 'domain' : a.keyRef ? 'ssh-key' : 'password'), username: a.username, domain: a.domain, password: a.password, keyRef: a.keyRef }) : null);
/** 그 서버에 지금 쓰이는 자격의 열쇠 — 전용(서버에 적은 것 · 고른 공통 계정 · 키)이 먼저, 없으면 물려받는 계정. acct — 줄이 말한 계정(공통 계정 id). */
export function storedKey(id, acct = '') {
  if (loadError()) return null; const s = listBmServersRaw().find((x) => x.id === t(id, 64)); if (!s) return null;
  if (!String(acct).startsWith('own:')) return accountKey(KS.accountById(String(acct) || t(s.credRef)));
  return s.password ? attemptKey({ auth: 'password', username: t(s.username) || 'root', password: s.password }) : null;
}

/** only — 이 id 들만(가져오기의 대기 하나를 다시 볼 때). */
export async function rows({ only = null } = {}) {
  if (loadError()) return [];
  const ctx = ctxOf(); const names = vcNames(); const pause = createYielder(); const out = [];
  for (const s of listBmServersRaw()) { if (only && !only.has(String(s.id))) continue; pushAll(out, linesOf(s, names, ctx)); await pause(); }
  return out;
}

/** 대상 전용 자리의 서명(seen.js). 없는 서버는 null. */
export function seen(id) { const s = loadError() ? null : listBmServersRaw().find((x) => x.id === t(id, 64)); return s ? { ref: refOf('bm', s.id), mark: markOf(ownSig(s)) } : null; }
/**
 * 대상 하나 — 고르는 순서의 단계마다(설계 §11.2). use: 'used'(쓰임) · 'part'(일부 기능에 쓰임) · 'hidden'(더 앞 단계가 있어 가려짐) · 'wait'(승인 대기) · 'none'(그 단계에 계정 없음) · 'issue'.
 */
export async function target(id) {
  const s = listBmServersRaw().find((x) => x.id === t(id, 64)); if (!s) return null;
  const ctx = ctxOf(); const head = headOf(s, vcNames()); const lines = linesOf(s, vcNames(), ctx); const edge = !!t(s.agent);
  const own = lines.find((l) => l.level === 'target') || null; const sh = lines.find((l) => l.level !== 'target') || null;
  const bare = { ...s, password: '', keyRef: '', credRef: '', osAuth: undefined, vaultIssue: undefined, ownFeatures: undefined, ...(own && !isSplitOwn(s) ? { inherit: undefined } : {}) };
  const ef = REFS.effectiveAccountOf(bare);
  const fam = s.os === 'windows' ? 'windows' : 'linux'; const vc = t(s.vcenterId); const dc = head.corp;
  const view = (accId, auth) => { const a = accId ? ctx.accById.get(accId) : null; return a ? { who: KS.loginNameOf(a), acct: a.id, auth: authOf(a, auth === 'password' ? { authKind: 'password' } : null), keyName: a.keyRef ? KS.keyById(a.keyRef)?.name || '' : '', features: Array.isArray(a.features) ? [...a.features] : null } : { who: '', acct: accId || '', auth: '', keyName: '', features: null }; };
  const steps = [];
  steps.push({ n: 1, level: 'target', ...(own ? { who: own.who, acct: own.acct, auth: own.auth, keyName: own.keyName, features: own.features, state: own.state, why: own.whyMore || own.why, ...(own.split ? { split: own.split } : {}) } : { who: '' }), use: own ? (isSplitOwn(s) ? 'part' : 'used') : 'none' });
  const add = (n, level, label, accId, auth) => {
    if (!accId) { steps.push({ n, level, label, who: '', use: 'none' }); return; }
    const hit = !edge && ef.accountId === accId && (ef.level === level || (level === 'group-os' && ef.level === fam) || (level === 'group-all' && ef.level === 'all'));
    const v = view(accId, auth); const free = !own || isSplitOwn(s);
    if (hit && free) steps.push({ n, level, label, ...v, use: ef.pending ? 'wait' : isSplitOwn(s) ? 'part' : 'used', state: sh?.state || '', why: sh?.whyMore || sh?.why || '', ...(sh?.split ? { split: sh.split, who: sh.who } : {}) });
    else steps.push({ n, level, label, ...v, use: 'hidden', why: '' });
  };
  const custom = t(s.kind) ? A.kindByKey(t(s.kind)) : null;
  if (t(s.kind)) { if (custom && !custom.unreadable) { const a = dc ? A.acctFor(dc, custom.key) : null; add(2, 'kind', custom.name, a?.id || ''); } else steps.push({ n: 2, level: 'kind', label: t(s.kind), who: '', use: 'issue', why: short(custom?.unreadable ? 'kv-unreadable' : 'kind-missing') }); }
  const os = s.os === 'linux' || s.os === 'windows' ? assignFor(vc, s.os) : null; const all = vc ? assignFor(vc, 'all') : null;
  add(3, 'group-os', head.group, os?.account || '', os?.auth); add(3, 'group-all', head.group, all?.account || '', all?.auth);
  const bk = A.kindByKey(bmKindOf(s)); const b = dc ? A.acctFor(dc, bk.key) : null; add(4, 'base', bk.name, b?.id || '');
  return { ...head, approved: inheritActive(s), split: isSplitOwn(s), lines, ...(own ? { ownGone: ownGone(s) } : {}), [SEEN]: markOf(ownSig(s)), steps: steps.map((x) => (x.level === 'group-os' || x.level === 'group-all' ? { ...x, level: 'group', os: x.level === 'group-os' ? fam : '' } : x)) };
}

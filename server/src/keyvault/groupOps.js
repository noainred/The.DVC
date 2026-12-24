/**
 * keyvault/groupOps.js — 베어메탈의 **묶음 계정**(vCenter 하나 × Linux · Windows) 저장 · 지우기. 설계 docs/design/key-vault/README.md §11.4.
 *
 *  · 자리는 지금 그대로다: 공통 계정(ssh-keys.json) + 계층 지정(ssh-access-state.json). 새 저장소를 만들지 않는다 — ‘서버 접속’ 화면이 같은 것을 보고 고친다.
 *  · 한 번의 저장이 계정과 지정을 함께 만든다(1회용 OTP 하나로 끝나야 한다). 지정이 실패하면 방금 만든 계정 · 키를 도로 지운다.
 *  · 바꾸는 순간 새 자격으로 붙게 되는 승인된 서버가 있으면 **저장 전에 한 대**(verifyServerId)로 로그인한다 — 비밀번호뿐 아니라 키를 바꿀 때도. 실패하면 저장하지 않는다(E16).
 *  · 이 계정을 다른 묶음이나 서버가 함께 쓰면 그쪽도 바뀐다 — 몇 곳인지 말하고, 그 서버들까지 확인할 후보에 넣는다.
 */
import * as KS from '../bmusage/onboard/keyStore.js';
import * as REFS from '../bmusage/onboard/refs.js';
import * as SVC from '../sshaccess/service.js';
import * as ST from '../sshaccess/state.js';
import * as A from './accounts.js';
import * as O from './ops.js';
import { OTHERS_WAIT, HELD_BACK } from './adapters/common.js';
import { listBmServersRaw, inheritActive } from '../bmstor/registry.js';
import { datacenterOfVcenter } from '../datacenter/store.js';

const t = (v, max = 256) => (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, max).trim();
const lc = (v) => t(v).toLowerCase();
const no = (code, reason, status = 409, extra = {}) => ({ ok: false, code, reason, status, ...extra });
const label = (s) => s.name || s.host;
const NEW_ID = 'a_000000000000';   // 아직 만들지 않은 계정 — ‘바꾸면 누가 쓰는가’ 를 물을 때만
const osOf = (base) => (base === 'bm-windows' ? 'windows' : 'linux');

/**
 * 이 묶음 × OS 에 지금 걸린 계정 — OS 단계가 먼저, 없으면 법인 단계(같은 OS 계열일 때만). null = 없음 · {unreadable}.
 * acct — 화면이 연 그 계정: 두 단계에 다 걸려 있으면 그 계정이 걸린 단계다(법인 단계의 줄을 열어 고친 것이 OS 단계의 다른 계정을 바꾸지 않게).
 * at — 그 줄의 단계('' = 법인 단계 · null = 모름). 같은 계정이 두 단계에 걸려 있으면 계정만으로는 어느 줄인지 모른다(targets.js pickGroup 이 고른 줄의 단계를 넘긴다).
 */
export function groupAssign(groupId, base, acct = '', at = null) {
  const os = osOf(base); let first = null;
  for (const level of acct && at === '' ? ['all', os] : [os, 'all']) {
    const x = ST.assignFor(groupId, level); if (x?.unreadable) return { unreadable: true }; if (!x) continue;
    const acc = KS.accountById(x.account); if (level === 'all' && (!acc || KS.accountFamily(acc) !== os)) continue;
    const hit = { level, assign: x, acc: acc || null }; if (!acct || x.account === acct) return hit; first ||= hit;
  }
  return first;
}
/** 이 묶음의 승인된 서버가 무엇을 쓰게 되는가 — 접속 판정과 같은 함수(sim). */
function rowsOf(groupId, level, value) {
  const now = {}; for (const lv of ST.ASSIGN_LEVELS) { const x = ST.assignFor(groupId, lv); if (x && !x.unreadable) now[lv] = x; }
  const after = { ...now }; if (value) after[level] = value; else delete after[level];
  const ask = (s, levels) => REFS.effectiveAccountOf(s, { shared: true, sim: { assign: { corp: groupId, levels } } });
  const out = { willUse: [], pending: 0, waits: [], movers: [], losing: 0 };
  for (const s of listBmServersRaw()) {
    if (t(s.vcenterId) !== groupId || t(s.agent)) continue;
    const ef = ask(s, after); const hit = (e) => e.level === level;
    if (hit(ef)) { if (REFS.isInherited(ef.source) && inheritActive(s)) out.willUse.push({ s, ef }); else if (ef.pending) { out.pending += 1; out.waits.push({ s, ef }); } continue; }
    const was = ask(s, now); if (!hit(was) || !REFS.isInherited(was.source)) continue;
    if (REFS.isInherited(ef.source)) out.movers.push({ s, ef }); else out.losing += 1;
  }
  return out;
}
/** 이 계정을 이 묶음 밖에서 쓰는 곳 — 다른 묶음의 지정 수 · 직접 고른 서버 수. */
function othersOf(accId, groupId, level) {
  const groups = (ST.assignRefs(accId) || []).filter((x) => !(x.corp === groupId && x.level === level)).length;
  return { groups, servers: listBmServersRaw().filter((s) => t(s.credRef) === accId).length };
}
const othersText = (o) => (o.groups || o.servers ? `이 계정은 ${[o.groups ? `다른 묶음 ${o.groups}곳` : '', o.servers ? `직접 고른 서버 ${o.servers}대` : ''].filter(Boolean).join(' · ')}도 함께 씁니다 — 그쪽도 바뀝니다.` : '');

function scopeOf(corp, groupId, base, acct, at) {
  if (!['bm-linux', 'bm-windows'].includes(base)) return no('bad-kind', '베어메탈 구분이 아닙니다.', 400);
  if (!groupId) return no('bad-group', '묶음(vCenter)을 고르세요.', 400);
  if (!corp || datacenterOfVcenter(groupId) !== corp) return no('bad-group', '이 법인의 vCenter 가 아닙니다 — 화면을 다시 읽으세요.', 409);
  const cur = groupAssign(groupId, base, acct, at);
  if (cur?.unreadable) return no('state-unreadable', '서버 접속 상태 파일을 읽지 못해 이 묶음의 계정을 모릅니다.', 503);
  return { ok: true, cur, os: osOf(base) };
}
/** 새 계정의 이름 — 묶음 이름 + OS. 같은 이름이 있으면 번호를 붙인다. */
function accountName(groupId, groupName, os) {
  const used = new Set(KS.listAccountsRaw().filter((a) => a.kind === 'os').map((a) => lc(a.name)));
  const clean = (v) => t(v, 48).replace(/[^A-Za-z0-9가-힣._-]/g, '-').replace(/-{2,}/g, '-').replace(/^[._-]{1,48}/, '').replace(/-$/, '');   // 공통 계정 이름의 규칙(빈칸 없음 · 첫 글자는 글자나 숫자)
  const base = `${clean(groupName) || clean(groupId) || 'vCenter'}-${os === 'windows' ? 'Windows' : 'Linux'}`;
  if (!used.has(lc(base))) return base;
  for (let i = 2; i < 1000; i += 1) if (!used.has(lc(`${base}-${i}`))) return `${base}-${i}`;
  return `${base}-${Date.now()}`;
}

function judge(cur, { groupId, groupName, os, input }) {
  const old = cur?.acc || null; const a = cur?.assign || null;
  if (old && KS.isAccountTampered(old.id)) return no('account-tampered', REFS.AUTH_ERROR['account-tampered']);
  const kind = A.kindByKey(os === 'windows' ? 'bm-windows' : 'bm-linux');
  const wasAuth = !old ? '' : old.logon === 'ad' ? 'domain' : old.keyRef && a?.auth !== 'password' ? 'ssh-key' : 'password';
  const auth = t(input.auth ?? wasAuth, 16);
  if (!kind?.auths?.includes(auth)) return no('bad-auth', '이 구분이 받는 인증 방식이 아닙니다.', 400);
  const n = O.nameInput({ auth, os, username: input.username ?? old?.username, domain: input.domain ?? (auth === 'domain' ? old?.domain : '') }); if (!n.ok) return n;
  const f = O.featureInput(input.features, { allowed: Array.isArray(kind.features) ? kind.features : undefined, before: old ? old.features ?? null : undefined }); if (!f.ok) return f;
  const same = !!old && wasAuth === auth && O.sameUser(old.username, n.username, os) && lc(old.domain) === lc(n.domain);
  const body = { ...(old ? { id: old.id } : { name: accountName(groupId, groupName, os), kind: 'os', corp: groupId }), username: n.username, os, logon: os === 'windows' ? (auth === 'domain' ? 'ad' : 'local') : '', domain: n.domain, features: f.list };
  // 예전 계정은 OS 칸이 비어 있다(= Linux) — 고치는 저장이 신원을 바꾼 것으로 읽혀 비밀을 버리지 않게 그대로 둔다
  if (old && !old.os && os === 'linux') { delete body.os; delete body.logon; delete body.domain; }
  let fresh = null; let pwNew = false; let keyNew = false;
  if (auth === 'ssh-key') {
    const k = O.keyInput({ keyRef: input.keyRef ?? (input.newKey ? undefined : same ? old.keyRef : ''), newKey: input.newKey }, { features: f.list || undefined }); if (!k.ok) return k;
    if (k.view.folderServer) return no('key-folder', '서버별 폴더의 키는 묶음 계정에 쓸 수 없습니다 — 법인 공통 폴더의 키를 고르세요.', 400);
    if (k.view.folderCorp && k.view.folderCorp !== (old ? old.corp : groupId)) return no('key-folder', '다른 vCenter 폴더의 키입니다 — 이 묶음의 키나 공통 폴더의 키를 고르세요.', 400);
    fresh = k.fresh; keyNew = !!fresh || !same || k.keyRef !== old.keyRef; body.keyRef = k.keyRef;
    if (!same && old?.password) body.clearPassword = true;   // 인증 방식을 바꾸면 앞 방식의 비밀은 남기지 않는다(한 계정 = 한 방식). 그대로면 함께 든 비밀번호를 건드리지 않는다
  } else {
    pwNew = O.secretGiven(input.password);
    if (!pwNew && !(same && old.password)) return no('need-secret', old ? '계정 이름 · 도메인 · 인증 방식이 바뀌면 비밀번호를 다시 넣어야 합니다.' : '비밀번호를 넣으세요.', 400);
    if (pwNew) { const p = O.passwordInput(input.password, { username: n.username, family: 'bm', ack: input.ackPassword }); if (!p.ok) return p; body.password = input.password; }
    if (!same && old?.keyRef) body.keyRef = '';
  }
  // Windows 묶음은 WinRM(HTTPS)으로 붙는다 — 구분 전체 계정과 같은 규칙. 법인 단계(all)에는 접속 방식을 두지 않는다.
  const level = cur?.level || os; const win = level === 'windows';
  const via = win ? (input.via === undefined ? (a ? a.via || '' : 'winrm') : input.via === 'winrm' ? 'winrm' : '') : '';
  const port = via ? (input.port === undefined ? a?.port ?? null : Number.isInteger(Number(input.port)) && Number(input.port) >= 1 && Number(input.port) <= 65535 ? Number(input.port) : null) : null;
  const assign = { account: old?.id || NEW_ID, auth: same ? a?.auth || '' : '', via, port };
  const wayNew = !!old && (assign.via !== (a?.via || '') || (assign.port ?? null) !== (a?.port ?? null));   // 접속 방식(SSH · WinRM · 포트)이 바뀐다 — 그 방식으로 붙는 것은 이 묶음의 서버뿐이다
  const reassign = !old || assign.auth !== (a.auth || '') || assign.via !== (a.via || '') || (assign.port ?? null) !== (a.port ?? null);
  return { ok: true, old, body, auth, level, assign, reassign, wayNew, fresh, pwNew, keyRef: body.keyRef || '', credNew: !old || pwNew || keyNew || assign.auth !== (a?.auth || ''), changed: !old || pwNew || keyNew || reassign, login: { username: n.username, domain: n.domain } };
}

/**
 * tryPending · still · maySend · skip — 가져오기의 ‘한 대 먼저’ 만 넘긴다(ops.saveKindAccount 와 같은 뜻).
 * @param {{corp:string, groupId:string, groupName?:string, base:string, input:object, verifyId?:string, by?:string, dryRun?:boolean, tryPending?:boolean, still?:() => (object|null)}} o
 * @returns {Promise<object>} { ok, created, account, effect:{uses, pending, note?}, verified? }
 */
export async function saveBmGroup({ corp = '', groupId = '', groupName = '', base = '', acct = '', at = null, input = {}, verifyId = '', by = '', dryRun = false, tryPending = false, still = () => null, maySend = null, skip = null } = {}) {
  const si = SVC.storesIssue('저장하지 않았습니다'); if (si) return si;
  const g = scopeOf(corp, t(groupId, 128), base, acct, at); if (!g.ok) return g;
  const j = judge(g.cur, { groupId, groupName, os: g.os, input }); if (!j.ok) return j;
  // 저장할 수 있는지는 공통 계정의 저장 함수 그대로 묻는다(쓰지 않는다) — 새 키는 아직 없으므로 그 칸만 뺀다
  const probe = j.fresh ? { ...j.body, keyRef: '', password: 'x', clearPassword: false } : j.body; const dry = KS.saveAccount(probe, { dryRun: true }); if (!dry.ok) return dry;
  const use = j.old ? REFS.accountUseIssue(j.old, { ...dry.next, keyRef: j.fresh ? '' : dry.next.keyRef }) : null; if (use) return use;
  const r = rowsOf(groupId, j.level, j.assign); const others = j.old ? othersOf(j.old.id, groupId, j.level) : { groups: 0, servers: 0 };
  // 이 계정을 지금 쓰는 서버 전부(다른 묶음 · 직접 고른 서버 포함)가 새 자격으로 붙게 된다
  const all = new Map(r.willUse.map((x) => [x.s.id, x])); if (j.old) for (const x of SVC.serversUsing(j.old.id)) if (!all.has(x.s.id)) all.set(x.s.id, x);
  const uses = [...all.values()].filter(({ s }) => !(s.os === 'linux' || s.os === 'windows') || s.os === g.os);
  const next = { id: j.old?.id || NEW_ID, kind: 'os', os: g.os, logon: j.auth === 'domain' ? 'ad' : g.os === 'windows' ? 'local' : '', username: j.login.username, domain: j.login.domain, keyRef: j.keyRef || (j.fresh ? 'new' : '') };
  const leavers = SVC.leaving(uses, next); const say = SVC.splitOtherOf(leavers);   // 다른 계정에 묶인 이 서버만의 비밀번호가 잠드는 서버 — 막지 않고 말하고, 후보에서 뒤로
  const moving = j.old ? [] : r.willUse.map((x) => x.s); const busy = await SVC.busyGate(); const b0 = busy(moving, SVC.CHANGING); if (b0) return b0;   // 새 계정이면 서버들의 계정이 바뀐다(일괄 비밀번호 변경이 바꾸는 중이면 하지 않는다)
  const probing = SVC.probeable(uses, next);   // 이 계정의 이름에 자기 비밀번호를 쓰는 서버로는 확인하지 않는다
  const effect = { uses: uses.length, pending: r.pending, ...(uses.length > probing.length ? { splitN: uses.length - probing.length } : {}), ...(othersText(others) ? { note: othersText(others) } : {}) };
  // 접속 방식을 바꾸면 이 묶음의 서버로 확인한다 — 다른 묶음의 서버는 그쪽 지정의 방식으로 붙어, 통해도 새 방식을 확인한 것이 아니다(그 결과로 ‘확인했습니다’ 라고 말했다)
  const mine = new Set(r.willUse.map((x) => x.s.id)); const near = j.wayNew ? probing.filter((x) => mine.has(x.s.id)) : probing; const pool = near.length || !j.credNew ? near : probing;
  let target = null; const v = O.verifyList({ using: pool, pending: tryPending ? SVC.probeable(r.waits, next) : [], skip });
  if (j.wayNew && !near.length && !v.pendingOnly) effect.note = [effect.note, '새 접속 방식으로 붙어 볼 서버가 이 묶음에 없어 그 방식은 확인하지 못합니다.'].filter(Boolean).join(' ');
  if (j.changed && v.all) {
    if (!v.xs.length) return no('only-others', OTHERS_WAIT, 409, { effect, ...say });
    target = v.xs.find(({ s }) => s.id === t(verifyId, 64)) || null;
    if (!target) return no('need-verify', v.pendingOnly ? `이 계정을 물려받을 서버 ${v.xs.length}대가 승인을 기다립니다 — 한 대에 먼저 로그인해 본 뒤에 저장합니다.` : `이 계정을 바로 쓰게 되는 서버 ${v.xs.length}대 중 한 대를 골라 먼저 로그인해 보세요(저장 전 확인).${effect.note ? ` ${effect.note}` : ''}`, 409, { candidates: v.pendingOnly ? O.waitingOf(v.xs, next) : SVC.candidatesOf(v.xs, leavers), effect, ...(v.pendingOnly ? { pendingOnly: true } : {}), ...(v.others ? { others: v.others } : {}), ...say });
    if (v.pendingOnly) { const b = busy([target.s]); if (b) return b; }
  }
  if (dryRun) return { ok: true, dry: true, effect, changed: j.changed };
  let verified = null; let login = null; let via = '';
  if (target) {
    const username = KS.loginNameOf({ kind: 'os', os: g.os, logon: j.auth === 'domain' ? 'ad' : g.os === 'windows' ? 'local' : '', username: j.login.username, domain: j.login.domain });
    const corps = [groupId, j.old?.corp || ''].filter(Boolean); const inGroup = [...r.willUse, ...r.waits].some((x) => x.s.id === target.s.id);
    const candidate = j.auth !== 'ssh-key' ? { username, password: j.pwNew ? input.password : j.old.password, corps } : j.fresh ? { username, privateKey: j.fresh.privateKey, passphrase: j.fresh.passphrase, corps } : { username, keyRef: j.keyRef, corps };
    via = inGroup ? j.assign.via : target.ef.via || ''; const x = await SVC.loginOnce(target.s, { candidate, via, port: inGroup ? j.assign.port : target.ef.port || null, maySend }); login = x; if (x.withheld) return { ...HELD_BACK };
    if (!x.ok) return no('verify-failed', `${label(target.s)} 에서 이 계정으로 로그인하지 못해 저장하지 않았습니다 — ${x.reason || x.kind}`, 409, { verified: O.failedLogin(label(target.s), x) });
    verified = { server: label(target.s), ok: true };
    const cur = groupAssign(groupId, base, acct, at);   // 로그인은 길면 30초다 — 그 사이 다른 사람이 고쳤으면 덮지 않는다
    if (cur?.unreadable || (cur?.acc?.id || '') !== (j.old?.id || '') || (cur?.acc?.updatedAt ?? null) !== (j.old?.updatedAt ?? null)) return no('moved', '확인하는 사이 이 묶음의 계정이 바뀌었습니다 — 저장하지 않았습니다. 화면을 다시 읽으세요.', 409, { verified });
  }
  const b1 = busy(moving, SVC.CHANGING) || still(); if (b1) return { ...b1, ...(verified ? { verified } : {}) };
  const k = O.keepKey(j.fresh, by); if (!k.ok) return k;
  const w = KS.saveAccount({ ...j.body, ...(k.id ? { keyRef: k.id } : {}) }, { by }); if (!w.ok) { k.drop(); return O.sayRestored(w, j.fresh); }
  const id = w.account.id;
  if (j.reassign) {
    const s = ST.setAssign(groupId, j.level, { account: id, auth: j.assign.auth, via: j.assign.via, port: j.assign.port }, { by });
    if (!s.ok) {
      if (!j.old) { KS._removeAccount(id); k.drop(); return O.sayRestored({ ...s, ok: false, reason: `묶음에 지정하지 못해 저장하지 않았습니다 — ${s.reason || ''}` }, j.fresh); }
      return O.sayRestored({ ...s, ok: false, code: s.code || 'partial', status: s.status || 503, reason: `계정은 저장했지만 접속 방식을 바꾸지 못했습니다 — ${s.reason || ''}` }, j.fresh);
    }
  }
  if (verified) {
    const v = KS.accountSecretVersion(KS.accountById(id)); KS.markAccountVerified(id, { serverName: verified.server, secretVersion: v }); SVC.noteAccountOk(target.s, id, login, via);   // 저장 전에 통한 로그인도 근거다(sshaccess/service.js saveAccountChecked 와 같다)
    ST.clearAccountStop(id, { by, accountName: w.account.name, why: '새 자격 저장 전 확인 성공', ...(v ? { version: v } : {}) });
  }
  return O.sayRestored({ ok: true, created: !j.old, account: { id, name: w.account.name, username: w.account.username, auth: j.auth, features: w.account.features ?? null }, effect, ...(verified ? { verified } : {}) }, j.fresh);
}

/** 그 묶음에 지금 걸린 계정이 이 값 그대로인가 — 같으면 {id}, 아니면 null. **서버 안에서만** 쓴다(ops.kindHolds 와 같다). */
export function bmGroupHolds({ groupId = '', base = '', input = {} } = {}) {
  const os = osOf(base); const cur = groupAssign(t(groupId, 128), base); const a = cur && !cur.unreadable ? cur.acc : null; if (!a || KS.isAccountTampered(a.id)) return null;
  const auth = a.logon === 'ad' ? 'domain' : a.keyRef && cur.assign?.auth !== 'password' ? 'ssh-key' : 'password'; if (auth !== input.auth) return null;
  const n = O.nameInput({ auth, os, username: input.username, domain: input.domain }); if (!n.ok || !O.sameUser(a.username, n.username, os) || lc(a.domain) !== lc(n.domain)) return null;
  return (auth === 'ssh-key' ? a.keyRef === input.keyRef : a.password && a.password === input.password) ? { id: a.id } : null;
}

/**
 * 묶음에서 계정을 뗀다. 다음 단계의 계정으로 옮겨 가는 서버는 계정마다 한 대씩 먼저 로그인하고, 쓸 계정이 없어지는 서버가 있으면 한 번 되묻는다.
 *   그 계정을 다른 곳에서 쓰지 않으면 계정(비밀)도 지운다 — 다른 묶음 · 서버가 쓰면 지정만 떼고 그렇게 말한다.
 */
export async function removeBmGroup({ corp = '', groupId = '', base = '', acct = '', at = null, verifyId = '', confirmLosing = false, by = '', dryRun = false, still = () => null } = {}) {
  const si = SVC.storesIssue('지우지 않았습니다'); if (si) return si;
  const g = scopeOf(corp, t(groupId, 128), base, acct, at); if (!g.ok) return g; const { cur } = g;
  if (!cur) return no('not-found', '이 묶음에 걸린 계정이 없습니다.', 404);
  const r = rowsOf(groupId, cur.level, null); const others = othersOf(cur.assign.account, groupId, cur.level); const keep = others.groups > 0 || others.servers > 0;
  const effect = { uses: 0, moving: r.movers.length, losing: r.losing, ...(keep ? { note: `이 계정은 ${[others.groups ? `다른 묶음 ${others.groups}곳` : '', others.servers ? `직접 고른 서버 ${others.servers}대` : ''].filter(Boolean).join(' · ')}이(가) 함께 써서 지우지 않고 이 묶음에서만 뗍니다.` } : {}) };
  if (r.losing && confirmLosing !== true) return no('confirm-losing', `지우면 서버 ${r.losing}대에 쓸 계정이 없어져 접속하지 않게 됩니다 — 그대로 지우려면 한 번 더 확인하세요.`, 409, { effect });
  const w = await SVC.setAssignment({ corp: groupId, level: cur.level, accountId: '', verifyServerId: t(verifyId, 64), by, dryRun, still }); if (!w.ok || dryRun) return w.ok ? { ...w, effect } : { ...w, effect };
  let gone = false; let note = effect.note || '';
  if (!keep && cur.acc && (KS.accountById(cur.acc.id)?.updatedAt ?? null) !== (cur.acc.updatedAt ?? null)) note = '묶음에서는 뗐지만, 확인하는 사이 이 계정이 고쳐져 계정은 지우지 않았습니다.';
  else if (!keep && cur.acc) { const d = REFS.deleteAccountIfUnused(cur.acc.id); gone = !!d.ok; if (d.ok) ST.clearAccountStop(cur.acc.id, { by, accountName: cur.acc.name, why: '계정을 지움' }); else note = `묶음에서는 뗐지만 계정은 지우지 못했습니다 — ${d.reason || ''}`; }
  return { ok: true, effect: { ...effect, ...(note ? { note } : {}) }, accountRemoved: gone, account: { name: cur.acc?.name || '', username: cur.acc?.username || '' }, ...(w.verified ? { verified: w.verified } : {}) };
}

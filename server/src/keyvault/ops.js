/**
 * keyvault/ops.js — 키볼트 화면이 **바꾸는 것**의 판정 · 확인 접속 · 저장(베어메탈 — 저장소가 키볼트로 옮겨진 구분). 설계 docs/design/key-vault/README.md §11.
 *
 *  · 구분 전체 계정(법인 × 구분) 저장 · 지우기 · 대상 전용 계정 저장 · 지우기 · 대상의 구분 바꾸기(+ 같은 자리에서 승인) · 사용자 구분 만들기 · 고치기 · 지우기.
 *  · 부르는 곳은 `routes/api/keyVault.js` 하나다 — 관리자 → 설정 소유자 등급 → 판정(dryRun) → 본인 OTP → 여기. dryRun 은 로그인도 쓰기도 하지 않고 같은 판정과 영향(몇 대에 걸리나)을 돌려준다.
 *  · ‘바꾸면 어느 서버가 무엇을 쓰게 되는가’ 는 접속 판정과 **같은 함수**(refs.effectiveAccountOf 의 sim)로 묻는다 — 여기서 순서를 흉내 내지 않는다.
 *  · 바꾸는 순간 새 계정으로 붙게 되는 서버가 있으면 **계정마다 한 대씩 먼저 로그인**하고(sshaccess/service 의 loginOnce · probeOne), 실패하면 저장하지 않는다(E16 · 자동 재시도 없음 — 계정 잠금).
 *  · 응답 · 오류 문구에 비밀이 없다.
 */
import * as KS from '../bmusage/onboard/keyStore.js';
import * as REFS from '../bmusage/onboard/refs.js';
import * as SVC from '../sshaccess/service.js';
import * as ST from '../sshaccess/state.js';
import * as A from './accounts.js';
import { asActor } from './own.js';
import { listBmServersRaw, registryLoadError, setBmServersKind, setBmServersInherit, setBmServerOwn, putBmServersOwn, dropBmSplitsOfAccount, inheritActive, inheritKeyOf, hasOwnCred, isSplitOwn } from '../bmstor/registry.js';
import { addrKey } from '../bmusage/onboard/bindRule.js';
import { listDatacenters, datacentersLoadError, datacenterOfVcenter, datacenterOfServer } from '../datacenter/store.js';
import { parsePrivateKey } from '../bmusage/onboard/keyParse.js';
import { isDefaultCred } from './defaultCreds.js';
import { bmKindOf } from './kinds.js';
import { OTHERS_WAIT, HELD_BACK } from './adapters/common.js';

const t = (v, max = 256) => (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, max).trim();
const lc = (v) => t(v).toLowerCase();
const no = (code, reason, status = 409, extra = {}) => ({ ok: false, code, reason, status, ...extra });
const MASK = '********';

/** 표의 좁은 칸에 쓰는 짧은 이름(시안 ② ‘사용률 · 스토리지 · 서버 정보’). 없는 기능은 제 이름 그대로. */
const FEATURE_SHORT = Object.freeze({ 'bm-usage': '사용률', 'bm-storage': '스토리지', 'server-cmd': '명령 실행' });
/** 베어메탈 구분의 계정이 쓰일 수 있는 기능 — 지금 붙는 것만(D20). 직접 켜야 하는 것(서버 명령)은 explicit. */
export const BM_FEATURES = Object.freeze(SVC.FEATURE_CATALOG.filter((f) => f.ready && !REFS.KEY_EXPLICIT_FEATURES.includes(f.id)).map((f) => Object.freeze({ id: f.id, label: f.label, short: FEATURE_SHORT[f.id] || f.label, explicit: REFS.EXPLICIT_FEATURES.includes(f.id) })));
const BM_IDS = BM_FEATURES.map((f) => f.id);
export const { FEATURE_SETS } = SVC;   // 허용 기능 묶음 — 화면의 고르기와 가져오기 파일의 features 칸이 같은 것을 쓴다
const DEFAULT_FEATURES = BM_FEATURES.filter((f) => !f.explicit).map((f) => f.id);
/** 아직 구분 전체 계정을 쓰지 않는 바탕 — 저장했는데 쓰이지 않는 계정을 만들지 않는다(README §11.4). */
const FAMILY_TEXT = Object.freeze({ vm: 'VM 게스트', idrac: 'iDRAC', network: '네트워크 장비' });
export const notYetText = (k) => `‘${k.name}’ 은 아직 키볼트의 계정으로 붙지 않습니다(${FAMILY_TEXT[k.family] || '이 접속 방식'}은 다음 단계에서 옮깁니다) — 지금은 그 기능의 계정을 씁니다.`;

const regAddrOf = (s) => addrKey(s.host, s.port, s.username);
const label = (s) => s.name || s.host;
/** 저장 전 확인이 실패했다 — 응답의 verified 칸. passwordSent: 비밀번호를 보낸 뒤 답을 받지 못했다(거부였을 수 있다 — 가져오기의 ‘한 대 먼저’ 가 다른 대상으로 넘어가지 않는다). */
export const failedLogin = (server, r) => ({ server, ok: false, kind: r.kind, ...(r.passwordSent ? { passwordSent: true } : {}) });
export const secretGiven = (v) => typeof v === 'string' && v !== '' && v !== MASK;
/** 비밀번호 · 토큰 칸을 비운 저장 — 저장된 값을 그대로 뒀다고 응답이 말한다(새 비밀번호를 넣은 줄 아는 사람에게 ‘저장했습니다’ 만 보이지 않게). */
export const keptOf = (input) => (input?.auth === 'ssh-key' || secretGiven(input?.auth === 'token' ? input.token : input?.password) ? {} : { secretKept: true });
/** 같은 계정 이름인가 — 대소문자를 구별하지 않는 것은 Windows 뿐이다. Linux · 관리 보드 · 스위치에서 대소문자만 바꾼 이름은 다른 계정이고, 옛 비밀번호를 그 이름에 붙이면 안 된다(재현). */
export const sameUser = (a, b, os = '') => (os === 'windows' ? lc(a) === lc(b) : t(a) === t(b));
const identOf = (a, os) => JSON.stringify([a.auth, os === 'windows' ? lc(a.username) : t(a.username), lc(a.domain), a.auth === 'ssh-key' ? a.keyRef : '', a.via || '', a.via ? a.port ?? null : null]);

/* ── 입력 판정 ───────────────────────────────────────────────── */

/**
 * 넣으려는 개인 키의 형식만 읽는다 — 저장하지 않고 응답에 키 내용이 없다(종류 · 비트 · 지문 · 키 암호가 걸려 있는가). 판정은 저장할 때와 같은 `parsePrivateKey`.
 * 키 암호는 암호 없이 열리지 않을 때만 쓴다 — 암호가 없는 키에 암호를 적은 것을 ‘키 암호 있음’ 이라 하지 않는다.
 */
export function readKey({ privateKey = '', passphrase = '' } = {}) {
  const bare = parsePrivateKey(privateKey); const p = bare.code === 'need-passphrase' && passphrase ? parsePrivateKey(privateKey, passphrase) : bare;
  return p.ok ? { ok: true, key: { algo: p.algo, bits: p.bits, fingerprint: p.fingerprint, encrypted: p !== bare } } : { ok: false, status: 400, code: p.code, reason: p.reason };
}

/**
 * 계정 이름 · 도메인 — ‘도메인\계정’ · ‘계정@도메인’ 표기를 하나로 정리한다(시안 ② 인증 방식별 칸).
 * @returns {{ok:true, username:string, domain:string}|object}
 */
export function nameInput({ auth, os, username, domain }) {
  let u = t(username, 256); let d = t(domain, 253);
  if (auth === 'domain') {
    const m = /^([^\\@]+)\\([^\\@]+)$/.exec(u) || null; const at = m ? null : /^([^\\@]+)@([^\\@]+)$/.exec(u);
    const inName = m ? m[1] : at ? at[2] : '';
    if (inName) { if (d && lc(d) !== lc(inName)) return no('bad-domain', '계정 이름에 적은 도메인과 도메인 칸이 다릅니다.', 400); u = m ? m[2] : at[1]; d = inName; }
    if (!KS.DOMAIN_RE.test(d)) return no('bad-domain', '도메인 계정에는 도메인이 필요합니다(예: corp.example 또는 CORP — 영문 · 숫자 · 하이픈 · 점만).', 400);
  } else {
    if (d) return no('bad-domain', '도메인은 ‘도메인 계정’ 방식에서만 넣습니다.', 400);
    if (os === 'windows' && /[\\@]/.test(u)) return no('bad-username', '도메인이 붙은 계정입니다 — 인증 방식을 ‘도메인 계정’ 으로 고르세요.', 400);
    d = '';
  }
  if (!u) return no('bad-username', '계정 이름을 입력하세요.', 400);
  if (u.length > 128 || KS.USERNAME_BAD.test(u) || (os === 'windows' && u.includes('@'))) return no('bad-username', '계정 이름에 쓸 수 없는 글자가 있거나 너무 깁니다.', 400);
  return { ok: true, username: u, domain: d };
}
/** 저장된 키 또는 새 키. @returns {{ok:true, keyRef:string, fresh:object|null, view:object|null}|object} fresh — 아직 저장하지 않은 새 키(원문 — 응답에 싣지 않는다). fresh.restored — 풀지 못하던 그 키를 되살린다(폴더 · 이름은 원래 것 — 폴더 규칙을 본다) */
export function keyInput(input, { features }) {
  const nk = input.newKey && typeof input.newKey === 'object' ? input.newKey : null;
  if (nk) {
    const fresh = { name: nk.name, privateKey: typeof nk.privateKey === 'string' ? nk.privateKey : '', passphrase: typeof nk.passphrase === 'string' ? nk.passphrase : '', features };
    const r = SVC.addKeyInFolder(fresh, { dryRun: true });
    if (r.ok && r.restored && r.key.status !== 'active') return no('key-missing', `이미 등록돼 있던 키(‘${r.key.name}’)이고 회전으로 퇴역했습니다 — 다른 키를 넣으세요.`, 400);
    return r.ok ? { ok: true, keyRef: '', fresh: r.restored ? { ...fresh, restored: r.key.name } : fresh, view: r.key } : r;
  }
  const id = t(input.keyRef, 32); const k = id ? KS.keyById(id) : null;
  if (!id) return no('need-secret', '저장된 키를 고르거나 새 키를 넣으세요.', 400);
  if (!k || k.status !== 'active') return no('key-missing', '키가 키 저장소에 없거나 회전으로 퇴역했습니다.', 400);
  return { ok: true, keyRef: k.id, fresh: null, view: { ...k, privateKey: undefined, passphrase: undefined } };
}
export function featureInput(v, { allowed = BM_IDS, before }) {
  if (v === undefined) return { ok: true, list: before !== undefined ? before : DEFAULT_FEATURES.filter((x) => allowed.includes(x)) };
  const list = Array.isArray(v) ? v.map((x) => t(x, 32)) : null;
  if (!list || !list.length) return no('bad-features', '허용 기능을 하나 이상 고르세요.', 400);
  const bad = list.filter((x) => !allowed.includes(x));
  if (bad.length) return no('bad-features', BM_IDS.includes(bad[0]) ? '이 구분에서 쓰지 않도록 정한 기능이 들어 있습니다 — 구분 관리에서 확인하세요.' : '모르는 기능이 들어 있습니다.', 400);
  return { ok: true, list: BM_IDS.filter((x) => list.includes(x)) };
}
export function expiresInput(v, now, before = null) {
  if (v === undefined) return { ok: true, at: before };
  const ms = KS.dateMs(v);
  if (Number.isNaN(ms)) return no('bad-date', '만료일은 YYYY-MM-DD 형식입니다.', 400);
  if (ms != null && ms + 86_400_000 <= now) return no('expired', '만료일이 이미 지났습니다 — 지난 자격은 저장하지 않습니다.', 400);
  return { ok: true, at: ms };
}
/** 비밀번호 칸 — 길이 · 앞뒤 공백 · 제조사 기본값 조합(막지 않고 한 번 되묻는다 · 값은 어디에도 적지 않는다 — E13). */
export function passwordInput(pw, { username, family, ack }) {
  if (pw.length > 1024) return no('bad-password', '비밀번호가 너무 깁니다.', 400);
  const warn = [];
  if (pw !== pw.trim()) warn.push('비밀번호 앞이나 뒤에 공백이 있습니다');
  if (isDefaultCred(family, username, pw)) warn.push('제조사 기본값으로 널리 알려진 계정 · 비밀번호 조합입니다');
  if (warn.length && ack !== true) return no('confirm-password', `${warn.join(' · ')} — 그대로 저장하려면 한 번 더 확인하세요.`, 409, { warnings: warn });
  return { ok: true };
}

/* ── 구분 전체 계정(법인 × 구분) ─────────────────────────────── */

const bmServersIn = (corp) => listBmServersRaw().filter((s) => !t(s.agent) && datacenterOfServer(s) === corp);
/** 구분 전체 계정을 `value` 로 바꾸면(null = 지우면) — 지금 쓰는 서버 · 바뀐 뒤 쓸 서버 · 승인 대기 · 다른 계정으로 옮겨 가는 서버. left — 이 계정을 쓰지 않게 되는 서버 전부(옮겨 가는 것 + 쓸 계정이 없어지는 것). */
function effectOf(corp, kind, value, before) {
  const using = []; const pending = []; const movers = []; const left = []; let losing = 0;
  for (const s of bmServersIn(corp)) {
    const ef = REFS.effectiveAccountOf(s, { shared: true, sim: { acct: { corp, kind, value } } });
    if (value && ef.accountId === value.id) { (REFS.isInherited(ef.source) ? using : pending).push({ s, ef }); continue; }
    const was = before ? REFS.effectiveAccountOf(s, { shared: true }) : null;
    if (was?.accountId !== before?.id || !REFS.isInherited(was?.source)) continue;
    left.push(s); if (REFS.isInherited(ef.source)) movers.push({ s, ef }); else losing += 1;
  }
  return { using, pending, movers, losing, left };
}
const storesIssue = (what) => SVC.storesIssue(what) || (datacentersLoadError() ? no('dc-unreadable', `법인 목록(datacenters.json)을 읽지 못해 ${what}`, 503) : null);

/** 저장할 줄을 만든다(쓰지 않는다). */
function judgeAcct(input, now) {
  const corp = t(input.corp, 64); const kind = A.kindByKey(t(input.kind, 40));
  if (!listDatacenters().some((d) => String(d.id) === corp)) return no('bad-corp', '법인을 고르세요.', 400);
  if (kind?.unreadable) return no('kv-unreadable', '키볼트 저장소를 읽지 못해 구분을 확인하지 못했습니다 — 저장하지 않았습니다.', 503);
  if (!kind) return no('kind-missing', '구분을 찾을 수 없습니다.', 404);
  if (kind.family !== 'bm') return no('not-yet', notYetText(kind));
  const before = A.acctFor(corp, kind.key);
  if (before?.unreadable) return no('kv-unreadable', '키볼트 저장소를 읽지 못해 저장하지 않았습니다.', 503);
  const id = t(input.id, 32);
  if (id && before?.id !== id) return no('moved', '그 사이 이 계정이 바뀌었거나 지워졌습니다 — 화면을 다시 읽으세요.');
  if (before && !id) return no('exists', '이 법인 · 구분에는 이미 계정이 있습니다 — 바꾸려면 그 계정을 열어 고치세요.', 409, { existing: before.id });
  if (id && input.updatedAt !== undefined && Number(input.updatedAt) !== Number(before.updatedAt)) return no('moved', '이 화면을 연 뒤에 이 계정이 바뀌었습니다 — 화면을 다시 읽으세요.');
  const old = before && !before.bad ? before : null;   // 풀지 못한 줄은 잇지 않는다(이름도 모른다 — 처음부터 다시 넣는다)
  const auth = t(input.auth ?? old?.auth, 16);
  if (!kind.auths.includes(auth)) return no('bad-auth', `이 구분이 받는 인증 방식이 아닙니다(${kind.name}).`, 400);
  const n = nameInput({ auth, os: kind.os, username: input.username ?? old?.username, domain: input.domain ?? (auth === 'domain' ? old?.domain : '') }); if (!n.ok) return n;
  const allowed = Array.isArray(kind.features) ? kind.features : BM_IDS;
  const f = featureInput(input.features, { allowed, before: old ? old.features : undefined }); if (!f.ok) return f;
  const e = expiresInput(input.expires, now, old?.expires ?? null); if (!e.ok) return e;
  // Windows 구분은 WinRM(HTTPS)으로 붙는다(시안 ③ 바탕 ‘서버 OS — WinRM’). OpenSSH 를 쓰는 서버를 위해 ssh 도 받는다(화면에는 두지 않는다 — 묶음 지정과 같은 값).
  const via = kind.os === 'windows' ? (input.via === undefined ? old?.via ?? 'winrm' : input.via === 'winrm' ? 'winrm' : '') : '';
  const port = via ? (input.port === undefined ? old?.port ?? null : (Number.isInteger(Number(input.port)) && Number(input.port) >= 1 && Number(input.port) <= 65535 ? Number(input.port) : null)) : null;
  const row = { id: before?.id || 'kv_000000000000', corp, kind: kind.key, auth, username: n.username, domain: n.domain, keyRef: '', via, port, features: f.list, expires: e.at, note: t(input.note ?? old?.note, 200), password: '' };
  let fresh = null; let pwNew = false;
  if (auth === 'ssh-key') {
    const k = keyInput({ keyRef: input.keyRef ?? (input.newKey ? undefined : old?.keyRef), newKey: input.newKey }, { features: f.list }); if (!k.ok) return k;
    if (k.view.folderServer) return no('key-folder', '서버별 폴더의 키는 구분 전체 계정에 쓸 수 없습니다 — 법인 공통 폴더의 키를 고르세요.', 400);
    if (k.view.folderCorp && datacenterOfVcenter(k.view.folderCorp) !== corp) return no('key-folder', '다른 법인 폴더의 키입니다 — 이 법인의 키를 고르세요.', 400);
    row.keyRef = k.keyRef; fresh = k.fresh;
  } else {
    pwNew = secretGiven(input.password);
    const same = old && old.auth === auth && sameUser(old.username, row.username, kind.os) && lc(old.domain) === lc(row.domain) && old.password;
    if (!pwNew && !same) return no('need-secret', old ? '계정 이름 · 도메인 · 인증 방식이 바뀌면 비밀번호를 다시 넣어야 합니다.' : '비밀번호를 넣으세요.', 400);
    if (pwNew) { const p = passwordInput(input.password, { username: row.username, family: 'bm', ack: input.ackPassword }); if (!p.ok) return p; }
    row.password = pwNew ? input.password : old.password;
  }
  return { ok: true, row, before, old, kind, fresh, pwNew };
}

/** 확인 접속에 쓸 자격 — 아직 저장하지 않은 줄(비밀번호 · 저장된 키 · 새 키). */
const candidateOf = (row, fresh) => {
  const username = KS.loginNameOf(A.acctAsOs({ ...row, bad: undefined }));
  return row.auth !== 'ssh-key' ? { username, password: row.password } : fresh ? { username, privateKey: fresh.privateKey, passphrase: fresh.passphrase } : { username, keyRef: row.keyRef };
};
/** 화면이 말할 대수. splitN — 그중 이 계정의 이름에 이 서버만의 비밀번호를 쓰는 서버(이 계정의 값을 바꿔도 그대로다). */
const countOf = (e, probing = null) => ({ uses: e.using.length, pending: e.pending.length, moving: e.movers.length, losing: e.losing, ...(probing && e.using.length > probing.length ? { splitN: e.using.length - probing.length } : {}) });
/** 새 키를 저장하고 그 id 로 — 뒤의 저장이 실패하면 도로 지운다(아무도 쓰지 않는 키를 남기지 않는다). 되살린 키는 원래 있던 키라 지우지 않는다(다른 서버가 쓴다). */
export function keepKey(fresh, by) {
  if (!fresh) return { ok: true, id: '', drop: () => {} };
  const r = SVC.addKeyInFolder(fresh, { by });
  return r.ok ? { ok: true, id: r.key.id, drop: () => { if (!r.restored) KS._removeKey(r.key.id); } } : r;
}
/** 되살린 키였으면 저장 응답이 그렇게 말한다 — 입력한 이름은 쓰지 않았다. keepKey 뒤에 실패한 저장도 말한다: 키는 이미 되살아나 그 키를 쓰던 서버가 다시 붙는다(감사도 이 칸을 읽는다). */
export const sayRestored = (r, fresh) => (!fresh?.restored ? r : !r.ok ? { ...r, keyRestored: fresh.restored, reason: `${r.reason || '저장하지 못했습니다.'} 다만 넣은 키는 이미 등록돼 있던 ‘${fresh.restored}’ 라 그 키는 되살아났습니다 — 그 키를 쓰는 서버는 다시 접속합니다.` } : { ...r, keyRestored: fresh.restored, note: [r.note, `넣은 키는 이미 등록돼 있던 키라 그 키를 되살렸습니다 — 이름은 ‘${fresh.restored}’ 그대로이고 입력한 이름은 쓰지 않았습니다.`].filter(Boolean).join(' ') });

/**
 * 저장하기 전에 붙어 볼 서버 — 바로 쓰게 될 것이 먼저, 없으면 승인을 기다리는 것(pendingOnly). skip(가져오기만 넘긴다)에 든 서버는 다른 대기가 전용 계정을 기다리는 것이라 뺀다 — 예외로 둔 서버에 묶음 계정을 보내면 거부로 굳는다.
 * @returns {{xs:object[], all:number, others:number, pendingOnly:boolean}} all — 빼기 전의 수(있었는데 xs 가 비면 확인할 곳이 없는 것이지 걸릴 곳이 없는 것이 아니다)
 */
export function verifyList({ using, pending, skip = null }) {
  const free = (xs) => (skip?.size ? xs.filter(({ s }) => !skip.has(`bm:${s.id}`)) : xs); const a = free(using); const b = a.length ? [] : free(pending); const all = using.length + pending.length;
  return { xs: a.length ? a : b, all, others: using.length - a.length + (a.length ? 0 : pending.length - b.length), pendingOnly: !a.length && b.length > 0 };
}
/** 승인을 기다리는 서버의 후보 — 상한 없이 모두(가져오기가 가져올 때 있던 서버만 다시 고른다). 다른 계정에 묶인 이 서버만의 비밀번호를 쓰던 서버는 뒤로: 그 서버의 거부는 새 계정이 틀렸다는 뜻이 아니기 쉽다. */
export function waitingOf(xs, next) { const on = new Set(SVC.leaving(xs, next).map((s) => s.id)); return [...xs.filter(({ s }) => !on.has(s.id)), ...xs.filter(({ s }) => on.has(s.id))].map(({ s }) => ({ id: s.id, name: label(s), ...(on.has(s.id) ? { splitOther: true } : {}) })); }
/**
 * 구분 전체 계정 저장. 승인된 서버에 곧바로 걸리면(새로 만들기 · 자격이 바뀜) 그중 한 대(verifyServerId)로 먼저 로그인한다 — 실패하면 저장하지 않는다.
 * 가져오기의 ‘한 대 먼저’ 만 넘기는 셋 — tryPending: 바로 쓰게 될 서버가 없으면 **승인을 기다리는 서버**를 후보로 되묻는다(붙어 보기 전에 저장하지 않게) · still: 로그인하고 돌아와 저장하기 바로 앞에서 ‘아직 저장해도 되는가’ · maySend: 비밀을 보내기 바로 앞에서 ‘아직 보내도 되는가’(연결하는 사이 그 대기를 새로 가져왔으면 옛 값을 보내지 않는다 — util/sendGuard.js).
 * @param {{input:{corp:string, kind:string, id?:string, updatedAt?:number, auth:string, username:string, domain?:string, password?:string, keyRef?:string, newKey?:object, features?:string[], expires?:string|null, note?:string, ackPassword?:boolean}, verifyServerId?:string, by?:string, dryRun?:boolean, tryPending?:boolean, still?:() => (object|null), maySend?:(() => boolean)|null}} o
 */
export async function saveKindAccount({ input = {}, verifyServerId = '', by = '', dryRun = false, tryPending = false, still = () => null, maySend = null, skip = null, now = Date.now() } = {}) {
  const si = storesIssue('저장하지 않았습니다'); if (si) return si;
  const wi = A.kvWriteIssue({ secret: true, now }); if (wi) return wi;
  const j = judgeAcct(input, now); if (!j.ok) return j;
  const { row, before, old, fresh, pwNew, kind } = j;
  const e = effectOf(row.corp, row.kind, row, before);
  const changed = !old || pwNew || !!fresh || identOf(old, kind.os) !== identOf(row, kind.os);
  const next = { ...A.acctAsOs({ ...row, bad: undefined }), keyRef: row.keyRef || (fresh ? 'new' : '') }; const others = SVC.leaving(e.using, next); const say = SVC.splitOtherOf(others);   // 다른 계정에 묶인 이 서버만의 비밀번호가 잠드는 서버 — 막지 않고 말하고, 후보에서 뒤로
  const probing = SVC.probeable(e.using, next);   // 이 계정의 이름에 자기 비밀번호를 쓰는 서버로는 새 비밀번호를 확인할 수 없다
  // 새 계정이면 서버들의 계정이 바뀐다 — 일괄 비밀번호 변경이 그 서버를 바꾸는 중이면 하지 않는다. 있던 계정의 값만 고치는 저장은 보지 않는다(그 회차가 닫히면서 부르는 saveKindPassword 도 이 길이다)
  const moving = before ? [] : e.using.map(({ s }) => s); const busy = await SVC.busyGate(); const b0 = busy(moving, SVC.CHANGING); if (b0) return b0;
  let target = null; const v = verifyList({ using: probing, pending: tryPending ? SVC.probeable(e.pending, next) : [], skip });
  if (changed && v.all) {
    if (!v.xs.length) return no('only-others', OTHERS_WAIT, 409, { effect: countOf(e, probing), ...say });
    target = v.xs.find(({ s }) => s.id === t(verifyServerId, 64)) || null;
    if (!target) return no('need-verify', v.pendingOnly ? `이 계정을 물려받을 서버 ${v.xs.length}대가 승인을 기다립니다 — 한 대에 먼저 로그인해 본 뒤에 저장합니다.` : `이 계정을 바로 쓰게 되는 서버 ${v.xs.length}대 중 한 대를 골라 먼저 로그인해 보세요(저장 전 확인).`, 409, { candidates: v.pendingOnly ? waitingOf(v.xs, next) : SVC.candidatesOf(v.xs, others), effect: countOf(e, probing), ...(v.pendingOnly ? { pendingOnly: true } : {}), ...(v.others ? { others: v.others } : {}), ...say });
    if (v.pendingOnly) { const b = busy([target.s]); if (b) return b; }   // 승인을 기다리는 서버에 먼저 붙어 볼 때도 — 바꾸는 중인 서버의 거부는 이 계정이 틀렸다는 뜻이 아니다
  }
  if (dryRun) return { ok: true, dry: true, effect: countOf(e, probing), changed };
  let verified = null; let login = null;
  if (target) {
    const r = await SVC.loginOnce(target.s, { candidate: candidateOf(row, fresh), via: row.via, port: row.port, maySend }); login = r; if (r.withheld) return { ...HELD_BACK };
    if (!r.ok) return no('verify-failed', `${label(target.s)} 에서 이 계정으로 로그인하지 못해 저장하지 않았습니다 — ${r.reason || r.kind}`, 409, { verified: failedLogin(label(target.s), r) });
    verified = { server: label(target.s), ok: true };
    // 확인하는 사이 다른 사람이 고쳤으면 덮지 않는다(로그인은 길면 30초다)
    const cur = A.acctFor(row.corp, row.kind);
    if (cur?.unreadable || (cur?.id || '') !== (before?.id || '') || (cur?.updatedAt ?? null) !== (before?.updatedAt ?? null)) return no('moved', '확인하는 사이 이 계정이 바뀌었습니다 — 저장하지 않았습니다. 화면을 다시 읽으세요.', 409, { verified });
  }
  const kk = A.kindByKey(row.kind); if (!kk || kk.unreadable || !kk.auths.includes(row.auth)) return no('moved', '확인하는 사이 이 구분이 바뀌었거나 지워졌습니다 — 저장하지 않았습니다. 화면을 다시 읽으세요.', 409, verified ? { verified } : {});
  const b1 = busy(moving, SVC.CHANGING); if (b1) return { ...b1, ...(verified ? { verified } : {}) };
  const mv = still(); if (mv) return { ...mv, ...(verified ? { verified } : {}) };
  const k = keepKey(fresh, by); if (!k.ok) return k;
  const w = A.putAcct({ ...row, keyRef: k.id || row.keyRef }, { by, now, pwChanged: pwNew, verifiedOn: verified ? verified.server : '', keepVerified: !changed });
  if (!w.ok) { k.drop(); return sayRestored(w, fresh); }
  if (verified) SVC.noteAccountOk(target.s, w.account.id, login, row.via);   // 저장 전에 통한 로그인도 근거다 — 한 서버가 새 비밀번호를 거부하면 이 서버로 확인한다
  if (verified || !row.password) ST.clearAccountStop(w.account.id, { by, accountName: w.account.username, why: '새 자격 저장 전 확인 성공', ...(row.password ? { version: KS.accountSecretVersion(KS.accountById(w.account.id)) } : {}) });
  return sayRestored({ ok: true, account: w.account, created: w.created, effect: countOf(e, probing), ...(verified ? { verified } : {}), ...keptOf({ ...input, auth: row.auth }) }, fresh);
}

/** 그 자리에 지금 저장된 구분 전체 계정이 이 값 그대로인가 — 같으면 {id, updatedAt}, 아니면 null. **서버 안에서만** 쓴다(응답에 실으면 저장된 비밀번호를 맞혀 볼 수 있다). */
export function kindHolds(input = {}) {
  const a = A.acctFor(t(input.corp, 64), t(input.kind, 40)); if (!a || a.unreadable || a.bad || a.auth !== input.auth) return null; const os = A.kindByKey(a.kind)?.os || '';
  const n = nameInput({ auth: a.auth, os, username: input.username, domain: input.domain }); if (!n.ok || !sameUser(a.username, n.username, os) || lc(a.domain) !== lc(n.domain)) return null;
  return (a.auth === 'ssh-key' ? a.keyRef && a.keyRef === input.keyRef : a.password && a.password === input.password) ? { id: a.id, updatedAt: a.updatedAt } : null;
}

/** 비밀번호만 새 값으로(일괄 비밀번호 변경 pwrotate/credsync 가 부른다) — 화면의 저장과 같은 길 · 같은 규칙(한 대 먼저 로그인). 공백 · 기본값 경고는 묻지 않는다(장비에서 이미 바뀐 값이다). 만료일은 옛 값의 것이라 비운다(메모는 둔다). */
export async function saveKindPassword({ input = {}, verifyServerId = '', by = '', dryRun = false } = {}) {
  const si = storesIssue('저장하지 않았습니다'); if (si) return si; const a = A.acctById(String(input.id || '').slice(0, 32));
  if (!a) return { ok: false, code: 'not-found', status: 404, reason: '구분 전체 계정을 찾을 수 없습니다.' };
  return saveKindAccount({ input: { id: a.id, corp: a.corp, kind: a.kind, password: input.password, ackPassword: true, expires: null }, verifyServerId, by, dryRun });
}
/** 저장하기 전에 ‘몇 대에 걸리나’(E14 — 비밀번호를 넣기 전에도 보인다). 로그인 · 쓰기 없음. */
export function previewKindAccount({ corp = '', kind = '' } = {}) {
  const si = storesIssue('확인하지 못했습니다'); if (si) return si;
  const c = t(corp, 64); const k = A.kindByKey(t(kind, 40));
  if (!listDatacenters().some((d) => String(d.id) === c)) return no('bad-corp', '법인을 고르세요.', 400);
  if (k?.unreadable) return no('kv-unreadable', '키볼트 저장소를 읽지 못했습니다.', 503);
  if (!k) return no('kind-missing', '구분을 찾을 수 없습니다.', 404);
  if (k.family !== 'bm') return no('not-yet', notYetText(k));
  const before = A.acctFor(c, k.key); if (before?.unreadable) return no('kv-unreadable', '키볼트 저장소를 읽지 못했습니다.', 503);
  const e = effectOf(c, k.key, before && !before.bad ? before : { id: before?.id || 'kv_000000000000', auth: k.auths[0], username: 'x', domain: '', keyRef: '', features: null, via: '', port: null, password: 'x' }, before);
  const probing = SVC.probeable(e.using, before && !before.bad ? before : null);
  return { ok: true, existing: before?.id || '', effect: countOf(e, probing), candidates: SVC.candidatesOf(probing) };
}

/** 구분 전체 계정 지우기 — 다음 단계의 계정으로 옮겨 가는 서버가 있으면 계정마다 한 대씩 먼저 확인한다. 계정이 없어지는 서버는 붙지 않게 된다(대수를 말한다). */
export async function removeKindAccount({ id = '', updatedAt, verifyServerId = '', confirmLosing = false, by = '', dryRun = false } = {}) {
  const si = storesIssue('지우지 않았습니다'); if (si) return si;
  const wi = A.kvWriteIssue(); if (wi) return wi;
  const a = A.acctById(id);
  if (!a) return no('not-found', '구분 전체 계정을 찾을 수 없습니다.', 404);
  if (updatedAt !== undefined && Number(updatedAt) !== Number(a.updatedAt)) return no('moved', '이 화면을 연 뒤에 이 계정이 바뀌었습니다 — 화면을 다시 읽으세요.');
  const e = effectOf(a.corp, a.kind, null, a);
  const busy = await SVC.busyGate(); const b0 = busy(e.left, SVC.CHANGING); if (b0) return b0;
  if (e.losing && confirmLosing !== true) return no('confirm-losing', `지우면 서버 ${e.losing}대에 쓸 계정이 없어져 접속하지 않게 됩니다 — 그대로 지우려면 한 번 더 확인하세요.`, 409, { effect: countOf(e) });
  const m = await moveChecked(e.movers, { verifyServerId, by, dryRun, what: '지우면', undone: '지우지 않았습니다' });
  if (!m.ok || dryRun) return m.ok ? { ...m, effect: countOf(e) } : m;
  if (m.verified) {   // 확인 로그인(길면 30초) 사이 누가 새 비밀번호를 넣었으면 지우지 않는다 — 방금 저장한 값이 사라졌다(재현)
    const cur = A.acctById(a.id); const e2 = cur && Number(cur.updatedAt) === Number(a.updatedAt) ? effectOf(a.corp, a.kind, null, a) : null; const ids = new Set(e.movers.map((x) => x.ef.accountId));
    if (!e2 || (e2.losing > e.losing && confirmLosing !== true) || e2.movers.some((x) => !ids.has(x.ef.accountId))) return no('moved', '확인하는 사이 이 계정이나 옮겨 갈 서버가 바뀌었습니다 — 지우지 않았습니다. 화면을 다시 읽으세요.', 409, { verified: m.verified });
  }
  const b1 = busy(e.left, SVC.CHANGING); if (b1) return { ...b1, ...(m.verified ? { verified: m.verified } : {}) };
  const w = A.dropAcct(a.id, { by }); if (!w.ok) return w;
  ST.clearAccountStop(a.id, { by, accountName: a.username || '', why: '계정을 지움' });
  const d = dropBmSplitsOfAccount(a.id); if (!d.ok) console.warn(`[키볼트] 지운 구분 전체 계정에 딸린 서버별 비밀번호를 등록부에서 지우지 못했습니다: ${d.reason || d.code || ''}`);
  return { ok: true, effect: countOf(e), ...(m.verified ? { verified: m.verified } : {}) };
}

/** 이미 저장된 다른 계정으로 옮겨 가는 서버들 — 계정마다 한 대씩 로그인(계층 지정 지우기와 같은 규칙). */
async function moveChecked(moving, { verifyServerId = '', by = '', dryRun = false, what, undone }) {
  const movers = SVC.probeable(moving);   // 옮겨 갈 계정의 이름에 자기 비밀번호가 있는 서버는 그 비밀번호로 붙는다 — 확인할 것이 없다
  if (!movers.length) return { ok: true, ...(dryRun ? { dry: true } : {}) };
  const accById = SVC.accountLookup(); const others = SVC.leaving(movers);
  if (!movers.some(({ s }) => s.id === t(verifyServerId, 64))) {
    const names = [...new Set(movers.map(({ ef }) => accById.get(ef.accountId)?.name || '—'))].join(' · ');
    return no('need-verify', `${what} 서버 ${movers.length}대가 다른 계정(${names})으로 옮겨 갑니다 — 그중 한 대를 골라 먼저 로그인해 보세요(저장 전 확인).`, 409, { candidates: SVC.candidatesOf(movers, others), ...SVC.splitOtherOf(others) });
  }
  const groups = SVC.probeGroups(movers); const stuck = SVC.stuckProbes(groups, t(verifyServerId, 64), '옮겨 갈'); if (stuck) return no('need-verify', stuck.reason, 409, { candidates: stuck.candidates, ...SVC.splitOtherOf(others) });
  if (dryRun) return { ok: true, dry: true };
  const done = [];
  for (const xs of groups) {
    const p = await SVC.probeOne(xs, { accById, verifyServerId, by });
    if (!p.ok) return no('verify-failed', `${p.server} 에서 옮겨 갈 계정(${p.account || '—'})으로 확인하지 못해 ${undone} — ${p.r.reason || p.r.kind}${p.tell}`, 409, { verified: { server: p.server, ok: false, kind: p.r.kind } });
    done.push(p.server);
  }
  return { ok: true, verified: { server: done.join(' · '), ok: true } };
}

/* ── 대상 전용 계정 ──────────────────────────────────────────── */

/** 이 서버의 자격이 판정할 때 그대로인가(메모리에서만 견준다 — 밖으로 내지 않는다). 확인 로그인은 길면 30초라 그 사이 다른 저장이 끼어들 수 있다. */
export const ownSig = (s) => JSON.stringify([regAddrOf(s), s.os || '', t(s.agent), s.password ?? null, s.vaultIssue || '', s.keyRef || '', s.credRef || '', s.osAuth || '', s.ownFeatures || null]);
const EDGE_CHECK = '엣지가 수집하는 서버라 이 포탈이 직접 붙지 않습니다 — ‘한 대 먼저 확인’ 을 끄고 저장하세요(엣지의 다음 수집이 확인합니다).';
const serverOf = (id, expectAddr) => {
  if (registryLoadError()) return no('registry-unreadable', 'OS 계정 등록부를 읽지 못했습니다.', 503);
  const s = listBmServersRaw().find((x) => x.id === t(id, 64));
  if (!s) return no('not-found', '서버를 찾을 수 없습니다.', 404);
  if (typeof expectAddr !== 'string' || expectAddr !== regAddrOf(s)) return no('moved', '서버 주소 · 포트 · 계정이 화면과 다릅니다 — 화면을 다시 읽으세요.');
  return { ok: true, s };
};
/**
 * 대상 전용 계정 저장. verify — 저장 전에 그 서버에 한 번 로그인(기본 켬 · 화면의 ‘한 대 먼저 확인’). 끄면 ‘미확인’ 으로 남는다(그 서버 하나에만 걸리므로 끌 수 있다).
 * features — 배열이면 그 기능에만 쓰고 나머지는 물려받은 계정(한 대상에 계정 둘 — 시안 ②), null/생략이면 모든 기능.
 * 엣지가 수집하는 서버: 스토리지 수집 잡에 이 비밀번호가 실려 간다(D7 — 지금 방식) → 비밀번호 방식만 · 이 포탈은 확인하지 못한다. 막아 두면 그 서버의 비밀번호를 넣을 화면이 어디에도 없었다(재현).
 */
export async function saveServerOwn({ serverId, expectAddr = null, input = {}, verify = true, by = '', dryRun = false, probe = false, still = () => null, maySend = null } = {}) {
  const si = storesIssue('저장하지 않았습니다'); if (si) return si;
  const g = serverOf(serverId, expectAddr); if (!g.ok) return g; const { s } = g;
  const j = judgeOwn(s, input); if (!j.ok) return j; const { username, features, fresh, keyRef, given, newIdent } = j;
  if (t(s.agent) && verify !== false && newIdent) return no('cannot-verify', EDGE_CHECK);
  const busy = await SVC.busyGate(); const b0 = busy([s]); if (b0) return b0;   // 일괄 비밀번호 변경이 지금 바꾸는 서버 — 곧 바뀔 비밀번호를 확인하고 저장하게 된다
  if (dryRun) return { ok: true, dry: true };
  let verified = null; const seen = ownSig(s);
  if (verify !== false && newIdent) {
    const r = await SVC.loginOnce(s, { candidate: fresh ? { username, privateKey: fresh.privateKey, passphrase: fresh.passphrase } : keyRef ? { username, keyRef } : { username, password: given ? input.password : s.password }, maySend });
    if (r.withheld) return { ...HELD_BACK }; if (!r.ok) return no('verify-failed', `${label(s)} 에 이 계정으로 로그인하지 못해 저장하지 않았습니다 — ${r.reason || r.kind}`, 409, { verified: failedLogin(label(s), r) });
    verified = { server: label(s), ok: true };
    const cur = listBmServersRaw().find((x) => x.id === s.id); if (!cur || ownSig(cur) !== seen) return no('moved', '확인하는 사이 이 서버의 계정이 바뀌었습니다 — 저장하지 않았습니다. 화면을 다시 읽으세요.', 409, { verified });
    if (probe) return { ok: true, probed: true, verified, seen: () => SVC.noteOwnVerified(s.id, { by }) };
  }
  const b1 = busy([s]) || still(); if (b1) return { ...b1, ...(verified ? { verified } : {}) };
  const k = keepKey(fresh, by); if (!k.ok) return k; const wasOn = inheritActive(s);
  const w = asActor(by, () => setBmServerOwn(s.id, { username, features, ...(j.auth === 'ssh-key' ? { keyRef: k.id || keyRef } : given ? { password: input.password } : {}) }, { expectAddr }));
  if (!w.ok) { k.drop(); return sayRestored(w, fresh); }
  const { undo, ...rest } = w; void undo; const now = listBmServersRaw().find((x) => x.id === s.id);
  if (verified) SVC.noteOwnVerified(s.id, { by });
  return sayRestored({ ...rest, ...(verified ? { verified } : {}), ...(wasOn && now && !inheritActive(now) ? { effect: { inheritLost: 1 } } : {}) }, fresh);
}
/** 바꾸는 중 판정을 미리 읽는다 — bulkOwn 은 판정과 쓰기 사이에 await 를 둘 수 없다. */
export const readyBusy = () => SVC.busyGate();
/** 전용 계정 한 대의 입력 판정(쓰지 않는다) — 화면의 저장과 가져오기가 함께 쓴다. */
function judgeOwn(s, input, writeIssue = () => A.kvWriteIssue({ secret: true })) {
  const os = s.os === 'windows' ? 'windows' : 'linux'; const edge = t(s.agent); const auths = os === 'windows' ? ['password', 'domain'] : edge ? ['password'] : ['password', 'ssh-key'];
  const auth = t(input.auth, 16); if (!auths.includes(auth)) return no('bad-auth', edge && auth === 'ssh-key' ? '엣지가 수집하는 서버에는 비밀번호만 넣을 수 있습니다 — 키는 그 엣지 포탈에 등록합니다(키는 엣지로 보내지 않습니다).' : '이 서버가 받는 인증 방식이 아닙니다.', 400);
  const n = nameInput({ auth, os, username: input.username, domain: input.domain }); if (!n.ok) return n;
  const username = auth === 'domain' ? KS.loginNameOf({ kind: 'os', os: 'windows', logon: 'ad', username: n.username, domain: n.domain }) : n.username;
  let features = null;
  if (input.features != null) { const f = featureInput(input.features, {}); if (!f.ok) return f; features = f.list.length === BM_IDS.length ? null : f.list; }
  let fresh = null; let keyRef = ''; let given = false;
  if (auth === 'ssh-key') {
    const k = keyInput({ keyRef: input.keyRef ?? (input.newKey ? undefined : s.keyRef), newKey: input.newKey }, { features: features || DEFAULT_FEATURES }); if (!k.ok) return k;
    fresh = k.fresh; keyRef = k.keyRef;
    const pi = fresh && !fresh.restored ? null : REFS.keyPlacementIssue(k.view, s, 'conn-test'); if (pi) return no(pi, REFS.AUTH_ERROR[pi], 409);
  } else {
    given = secretGiven(input.password);
    if (given) { const p = passwordInput(input.password, { username: n.username, family: 'bm', ack: input.ackPassword }); if (!p.ok) return p; }
    const sameName = sameUser(username, s.username || 'root', os); const same = sameName && !s.keyRef && !s.credRef && (s.password || s.password === null || s.vaultIssue);
    if (!given && !same) return no('need-secret', '비밀번호를 넣으세요(계정 이름이나 인증 방식이 바뀌면 다시 넣어야 합니다).', 400);
    if (!given && (s.password === null || s.vaultIssue)) return no('need-secret', '저장된 비밀번호를 풀지 못했습니다 — 새 비밀번호를 넣으세요.', 409);
    if (given) { const wi = writeIssue(); if (wi) return wi; }
  }
  return { ok: true, auth, username, features, fresh, keyRef, given, newIdent: given || !!fresh || !!keyRef || !sameUser(username, s.username || 'root', os) };
}
/** 모든 기능에 쓰는 전용 계정이 생기면 그 서버의 승인이 풀린다(등록부 settleOwn) — 화면의 저장은 effect.inheritLost 로 말한다. 가져오기는 여러 대라 미리보기와 결과에 말한다. */
export const LOSES = '물려받던 계정의 승인이 풀립니다(이 전용 계정을 지우면 다시 승인해야 그 계정으로 접속합니다)';
/**
 * 전용 계정 여러 대(가져오기) — 판정은 saveServerOwn 과 같고(먼저 로그인하지 않는다 — ‘미확인’ 으로 시작) 쓰기는 한 번이다. 새 키 본문은 받지 않는다(저장된 키의 id 만).
 * @returns {{ok:true, judge:(it:{id,expectAddr,input}) => object, commit:(items:object[]) => object}|object} commit — 동기 · 한 대라도 거절되면 아무것도 바꾸지 않는다 · {ok, undo, lost: 승인이 풀린 서버 수} · judge 의 note — 저장하면 함께 일어나는 일
 */
export function bulkOwn() {   // 일괄 비밀번호 변경이 바꾸는 중인 서버에는 넣지 않는다 — 부르기 전에 readyBusy() 를 기다릴 것(아니면 던진다)
  const si = storesIssue('저장하지 않았습니다'); if (si) return si; const busy = SVC.busyLoaded(); const byId = new Map(listBmServersRaw().map((s) => [s.id, s]));
  let wi; const writeIssue = () => (wi === undefined ? (wi = A.kvWriteIssue({ secret: true })) : wi);   // 시험 쓰기(fsync)는 묶음에 한 번 — 행마다 하면 990대에서 포탈이 2~4초 멈췄다(실측)
  const at = ({ id, expectAddr, input }) => {
    const s = byId.get(t(id, 64)); if (!s) return no('not-found', '서버를 찾을 수 없습니다.', 404);
    if (typeof expectAddr !== 'string' || expectAddr !== regAddrOf(s)) return no('moved', '서버 주소 · 포트 · 계정이 화면과 다릅니다 — 화면을 다시 읽으세요.');
    const j = judgeOwn(s, { ...input, newKey: undefined }, writeIssue); return j.ok ? busy([s]) || { ...j, s } : j;
  };
  return {
    ok: true, judge: (it) => { const j = at(it); return j.ok ? { ok: true, ...(!j.features && inheritActive(j.s) ? { note: LOSES } : {}) } : j; },
    commit: (items) => {
      const list = []; for (const it of items) { const j = at(it); if (!j.ok) return { ...j, id: it.id }; list.push({ id: j.s.id, expectAddr: it.expectAddr, own: { username: j.username, features: j.features, ...(j.auth === 'ssh-key' ? { keyRef: j.keyRef } : j.given ? { password: it.input.password } : {}) } }); }
      const had = list.filter((x) => inheritActive(byId.get(x.id))).map((x) => x.id); const w = putBmServersOwn(list, { src: 'import' }); if (!w.ok) return w;
      const now = had.length ? new Map(listBmServersRaw().map((s) => [s.id, s])) : null; return { ok: true, undo: w.undo, lost: had.filter((id) => !inheritActive(now.get(id))).length };
    },
  };
}
/**
 * 전용 계정이 없어지면 이 서버는 무엇으로 붙나. row — 지우기 전의 줄(지운 뒤를 흉내 낸다) 또는 지운 뒤의 줄. 전용 계정을 저장할 때 승인이 풀리므로 물려받을 계정이 있어도 ‘승인 대기’ 일 수 있다 — 그것을 ‘계정 없음’ 이라고 말했다.
 * 엣지가 수집하는 서버는 그 엣지가 정한 계정을 쓰므로 여기서는 모른다(‘edge’).
 * 물려받을 계정을 정하는 저장소(키볼트 · 상태 파일 · 법인 목록)를 못 읽으면 모른다(‘unknown’) — ‘없음’ 이라고 말하면 읽히는 순간 물려받은 계정으로 붙는다. 상태 파일은 ef 에 드러나지 않을 때가 있어(전용 계정이면 승인을 뗀 흉내) 따로 묻는다.
 * @returns {{after:'inherited'|'pending'|'none'|'edge'|'unknown', who?:string}}
 */
export function ownGone(row) {
  if (t(row.agent)) return { after: 'edge' };
  const split = isSplitOwn(row); const ef = REFS.effectiveAccountOf(split ? row : { ...row, password: '', keyRef: '', credRef: '', osAuth: undefined, vaultIssue: undefined, ownFeatures: undefined, ...(hasOwnCred(row) ? { inherit: undefined } : {}) }, { shared: true });
  if (ef.unreadable || String(ef.issue || '').endsWith('unreadable') || storesIssue('')) return { after: 'unknown' };
  const after = REFS.isInherited(ef.source) ? 'inherited' : ef.pending ? 'pending' : 'none'; const acc = ef.accountId ? KS.accountById(ef.accountId) : null; return { after, ...(after === 'pending' && acc ? { who: KS.loginNameOf(acc) } : {}) };
}
/** 대상 전용 계정 지우기 — 승인된 서버는 물려받은 계정으로 붙는다(전용 계정을 나눠 쓰던 서버는 이미 그 계정을 쓰고 있다). 승인이 없으면 ‘계정 없음’ 이 된다. */
export async function removeServerOwn({ serverId, expectAddr = null, by = '', dryRun = false, still = () => null } = {}) {
  const si = storesIssue('지우지 않았습니다'); if (si) return si;
  const busy = await SVC.busyGate(); const g = serverOf(serverId, expectAddr); if (!g.ok) return g; const { s } = g;
  if (!hasOwnCred(s)) return no('no-own', '이 서버에는 전용 계정이 없습니다.', 404);
  const effect = ownGone(s); const b0 = busy([s]) || still(); if (b0) return b0;   // 지우면 물려받은 공통 비밀번호가 나간다 — 바꾸는 중이면 곧 거부되고, 그 거부가 공통 계정을 쓰는 서버 전부를 멈춘다
  if (dryRun) return { ok: true, dry: true, effect };
  const w = asActor(by, () => setBmServerOwn(s.id, null, { expectAddr })); if (!w.ok) return w; const now = listBmServersRaw().find((x) => x.id === s.id);
  return { ok: true, effect: now ? ownGone(now) : effect };
}

/* ── 구분 바꾸기 · 구분 관리 ─────────────────────────────────── */

const MAX_ACCOUNTS_AT_ONCE = 4;
/**
 * 대상의 구분 바꾸기(여러 대). 물려받을 계정이 달라지므로 승인은 풀린다. approve — 같은 자리에서 새 구분의 계정을 승인한다(계정마다 한 대씩 먼저 로그인 · 하나라도 실패하면 아무것도 바꾸지 않는다).
 * kind — 구분 키. 기본 구분(또는 '')이면 사용자 구분에서 뺀다.
 */
export async function setServersKind({ items = [], kind = '', approve = false, verifyServerId = '', by = '', dryRun = false } = {}) {
  const si = storesIssue('바꾸지 않았습니다'); if (si) return si;
  const key = t(kind, 40); const k = key ? A.kindByKey(key) : null;
  if (k?.unreadable) return no('kv-unreadable', '키볼트 저장소를 읽지 못해 구분을 확인하지 못했습니다 — 바꾸지 않았습니다.', 503);
  if (key && !k) return no('kind-missing', '구분을 찾을 수 없습니다.', 404);
  if (k && k.family !== 'bm') return no('not-yet', notYetText(k));
  const value = k && k.custom ? k.key : ''; const out = !value && approve !== true;   // 사용자 구분에서 빼기만 — 이 값은 중앙 등록부에 있어 엣지 포탈에서는 풀 수 없다(빼지 못하면 그 구분도 지울 수 없었다)
  if (Array.isArray(items) && items.length > 1000) return no('too-many', '한 번에 1,000대까지 바꿀 수 있습니다 — 나눠서 하세요.', 400);
  const list = (Array.isArray(items) ? items : []).map((x) => ({ id: t(x?.id, 64), expectAddr: x?.expectAddr, expectKey: x?.expectKey }));
  if (!list.length) return no('no-servers', '대상을 고르세요.', 400);
  const byId = new Map(listBmServersRaw().map((s) => [s.id, s])); const targets = [];
  for (const it of list) {
    const s = byId.get(it.id);
    if (!s) return no('not-found', '서버를 찾을 수 없습니다(그 사이 지워짐).', 404);
    if (t(s.agent) && !out) return no('edge-delegated', `${label(s)} 는 엣지가 수집하는 서버입니다 — 그 엣지 포탈에서 정합니다. 여기서는 사용자 구분에서 빼는 것만 할 수 있습니다.`);
    if (it.expectAddr !== regAddrOf(s) || it.expectKey !== inheritKeyOf(s)) return no('moved', `${label(s)} 의 주소 · OS · 법인 · 구분이 화면과 다릅니다 — 화면을 다시 읽으세요.`);
    if (k && k.os !== (s.os === 'windows' ? 'windows' : 'linux')) return no('kind-mismatch', `${label(s)} 는 ${s.os === 'windows' ? 'Windows' : 'Linux'} 서버입니다 — ‘${k.name}’ 에 넣을 수 없습니다.`);
    const moved = { ...s, kind: value || undefined }; const dc = SVC.dcOf(s);
    const ef = REFS.effectiveAccountOf({ ...moved, inherit: { key: inheritKeyOf(moved), dc } }, { shared: true });
    targets.push({ s, ef, sig: SVC.useSig(ef), dc, key: inheritKeyOf(moved), full: hasOwnCred(s) && !isSplitOwn(s) });
  }
  const busy = await SVC.busyGate(); const b0 = busy(targets.map((x) => x.s)); if (b0) return b0;
  const using = targets.filter((x) => !x.full && REFS.isInherited(x.ef.source)); const others = SVC.leaving(using); const lost = targets.filter((x) => inheritActive(x.s) && t(x.s.kind) !== value).length;
  const effect = { servers: targets.length, using: using.length, none: targets.filter((x) => !t(x.s.agent) && !x.full && !REFS.isInherited(x.ef.source)).length, own: targets.filter((x) => x.full).length, inheritLost: lost };
  const doApprove = approve === true && using.length > 0; const probing = SVC.probeable(using);
  // 이 서버만의 비밀번호를 쓰기로 돼 있는데 값이 없는 서버 — 확인할 것도 없고 승인해도 붙지 않는다(‘승인했습니다’ 만 말했다)
  const bare = doApprove ? using.filter((x) => { const p = probing.includes(x) ? null : REFS.splitOfAccount(x.s, x.ef.accountId); return !!p && (!p.password || !!p.issue); }) : []; if (bare.length) effect.splitMissing = { n: bare.length, names: bare.slice(0, 5).map((x) => label(x.s)) };
  const groups = doApprove ? SVC.probeGroups(probing) : [];
  if (doApprove) {
    const bad = targets.find((x) => !x.full && (x.ef.issue || x.ef.unreadable)); if (bad) return no(bad.ef.issue || 'state-unreadable', `${label(bad.s)} — 바꾸지 않았습니다. ${REFS.AUTH_ERROR[bad.ef.issue || 'account-state-unreadable']}`, 409);
    if (groups.length > MAX_ACCOUNTS_AT_ONCE) return no('too-many-accounts', `고른 서버들이 쓰게 될 계정이 ${groups.length}개입니다 — ${MAX_ACCOUNTS_AT_ONCE}개 이하로 나눠 하세요(계정마다 한 대씩 먼저 확인합니다).`);
    if (probing.length && !probing.some((x) => x.s.id === t(verifyServerId, 64))) return no('need-verify', `새 구분의 계정을 쓰게 되는 서버 ${probing.length}대 중 한 대를 골라 먼저 로그인해 보세요(저장 전 확인).`, 409, { candidates: SVC.candidatesOf(probing, others), effect, ...SVC.splitOtherOf(others) });
    const stuck = SVC.stuckProbes(groups, t(verifyServerId, 64), '고른'); if (stuck) return no('need-verify', stuck.reason, 409, { candidates: stuck.candidates, effect, ...SVC.splitOtherOf(others) });
  }
  if (dryRun) return { ok: true, dry: true, effect };
  const verified = []; const accById = SVC.accountLookup();
  for (const xs of groups) {
    const p = await SVC.probeOne(xs, { accById, verifyServerId, by });
    if (!p.ok) return no('verify-failed', `${p.server}(${p.account || '—'}) 에서 확인하지 못해 아무것도 바꾸지 않았습니다 — ${p.r.reason || p.r.kind}${p.tell}`, 409, { verified: { server: p.server, ok: false, kind: p.r.kind } });
    verified.push(p.server);
  }
  if (verified.length) {   // 확인하는 사이 구분 · 계정이 바뀌었으면 확인하지 않은 계정을 승인하게 된다
    const now = new Map(listBmServersRaw().map((s) => [s.id, s])); const kk = value ? A.kindByKey(value) : null;
    if ((value && (!kk || kk.unreadable)) || using.some((x) => { const s = now.get(x.s.id); return !s || SVC.useSig(REFS.effectiveAccountOf({ ...s, kind: value || undefined, inherit: { key: x.key, dc: x.dc } }, { shared: true })) !== x.sig; })) return no('moved', '확인하는 사이 구분이나 계정이 바뀌었습니다 — 아무것도 바꾸지 않았습니다. 화면을 다시 읽으세요.', 409, { verified: { server: verified.join(' · '), ok: true } });
  }
  const b1 = busy(targets.map((x) => x.s)); if (b1) return { ...b1, ...(verified.length ? { verified: { server: verified.join(' · '), ok: true } } : {}) };
  const w = setBmServersKind(targets.map(({ s }) => ({ id: s.id, expectKey: inheritKeyOf(s) })), value);
  if (!w.done.length) return { ...w, ok: false, code: w.code || 'partial', status: w.status || 409, reason: w.reason || '바꾸지 못했습니다 — 화면을 다시 읽으세요.' };
  let approved = 0; let approveFailed = null;
  if (doApprove) {
    const okIds = new Set(w.done);
    const a = setBmServersInherit(using.filter((x) => okIds.has(x.s.id)).map((x) => ({ id: x.s.id, expectAddr: regAddrOf(x.s), expectKey: x.key, dc: x.dc })), { by });
    approved = a.done.length; if (a.failed.length || a.code) approveFailed = a.reason || `${a.failed.length}대는 승인하지 못했습니다.`;
  }
  return { ok: w.failed.length === 0 && !approveFailed, changed: w.changed, approved, effect, ...(verified.length ? { verified: { server: verified.join(' · '), ok: true } } : {}),
    ...(w.failed.length || approveFailed ? { code: 'partial', status: 409, reason: approveFailed ? `구분은 바꿨지만 승인하지 못했습니다(‘승인 대기’ 로 남습니다) — ${approveFailed}` : `${w.failed.length}대는 바꾸지 못했습니다.`, failed: w.failed } : {}) };
}

/** 사용자 구분 만들기 · 고치기. 인증 방식을 좁혀 지금 계정이 막히게 되면 먼저 그 계정을 고치게 한다. */
export function saveKind({ input = {}, create = false, by = '', dryRun = false } = {}) {
  const wi = A.kvWriteIssue(); if (wi) return wi;
  const j = A.kindInput(input, { create, features: BM_IDS }); if (!j.ok) return j;
  const accts = create ? [] : A.listAccts().filter((a) => a.kind === j.next.key);
  const bad = accts.filter((a) => !a.bad && !j.next.auths.includes(a.auth));
  if (bad.length) return no('auth-in-use', `끄려는 인증 방식을 쓰는 계정이 ${bad.length}개 있습니다 — 그 계정을 먼저 바꾸거나 지우세요(그대로 끄면 그 계정으로 붙는 서버가 멈춥니다).`, 409, { accounts: bad.length });
  if (dryRun) return { ok: true, dry: true };
  const w = A.putKind(j.next, { by }); return w.ok ? { ok: true, kind: A.kindByKey(j.next.key) } : w;
}
/** 구분 지우기 — 대상이나 계정이 남아 있으면 거절하고 건수를 말한다(시안 ③). */
export function removeKind({ key = '', by = '', dryRun = false } = {}) {
  const wi = A.kvWriteIssue(); if (wi) return wi;
  const k = A.kindByKey(t(key, 40));
  if (!k) return no('not-found', '구분을 찾을 수 없습니다.', 404);
  if (!k.custom) return no('default-kind', '기본 구분은 지울 수 없습니다 — 쓰지 않으면 숨기세요.');
  if (registryLoadError()) return no('registry-unreadable', 'OS 계정 등록부를 읽지 못해 이 구분에 남은 대상을 모릅니다 — 지우지 않았습니다.', 503);
  const servers = listBmServersRaw().filter((s) => t(s.kind) === k.key).length; const accounts = A.listAccts().filter((a) => a.kind === k.key).length;
  if (servers || accounts) return no('in-use', `이 구분에 대상 ${servers}대 · 계정 ${accounts}개가 남아 있습니다 — 먼저 다른 구분으로 옮기고 계정을 지우세요.`, 409, { servers, accounts });
  if (dryRun) return { ok: true, dry: true };
  return A.dropKind(k.key, { by });
}
/** 순서 · 기본 구분의 이름과 숨김. order — 모든 구분 키의 새 순서 · prefs — [{key, name?, hidden?}](기본 구분만). */
export function arrangeKinds({ order = null, prefs = null } = {}, { by = '', dryRun = false } = {}) {
  if (!order && !(Array.isArray(prefs) && prefs.length)) return no('no-change', '바꿀 것이 없습니다.', 400);
  return A.arrangeKinds({ order, prefs }, { by, dryRun });
}

/** 접속 시험(저장된 자격으로 한 번 · 결과만). which — 'own'(대상 전용) · 'shared'(물려받은 계정). 없으면 지금 쓰이는 쪽. */
export async function testTarget({ serverId, which = '', by = '', maySend = null } = {}) {
  const si = SVC.storesIssue('시험하지 않았습니다'); if (si) return si;
  const s = listBmServersRaw().find((x) => x.id === t(serverId, 64)); if (!s) return no('not-found', '서버를 찾을 수 없습니다.', 404);
  const own = t(s.credRef) ? KS.accountById(t(s.credRef)) : null; if (which !== 'shared') return { ...(await SVC.testSavedServer({ serverId: s.id, by, maySend })), who: own ? KS.loginNameOf(own) : t(s.username) || 'root' };   // who — 실제로 보낸 이름. 화면의 줄은 그 사이 바뀐 계정의 옛 이름일 수 있다
  if (t(s.agent)) return no('edge-delegated', '엣지가 수집하는 서버입니다 — 그 엣지 포탈에서 시험합니다.');
  const ef = REFS.effectiveAccountOf(s, { shared: true });
  if (!REFS.isInherited(ef.source)) { const code = ef.issue || (ef.unreadable ? 'account-state-unreadable' : ef.pending ? 'kind-unapproved' : 'no-account'); return { ok: false, kind: code, reason: REFS.AUTH_ERROR[code] }; }
  const acc = KS.accountById(ef.accountId); const who = acc ? KS.loginNameOf(acc) : '';
  if (!SVC.probeable([{ s, ef }]).length && ef.via === 'winrm') {   // WinRM 으로 붙는 서버는 WinRM 으로 — SSH 로만 시험하면 SSH 가 없는 서버의 접속 정지를 풀 길이 이 화면에 없다
    const r = await SVC.verifyAccount({ accountId: ef.accountId, serverId: s.id, expectAddr: regAddrOf(s), by }); return { ...r, kind: r.ok ? 'ok' : r.kind || r.code, who };
  }
  if (!SVC.probeable([{ s, ef }]).length) return { ...(await SVC.testSavedServer({ serverId: s.id, by, shared: true })), who };   // 그 계정의 이름에 이 서버만의 비밀번호 — 그 비밀번호로 시험한다(공통 비밀번호는 거부되고, 그 거부가 계정을 멈춘다)
  const p = await SVC.probeOne([{ s, ef }], { accById: SVC.accountLookup(), by, why: '접속 시험 성공' });
  return { ...p.r, ...(p.refusedHere ? { refusedHere: true } : {}), ...(p.tell ? { reason: `${p.r.reason || ''}${p.tell}` } : {}), account: p.account, who };
}
/** 서버 승인(가져오기의 ‘한 대 먼저’ 가 부른다) — ‘서버 접속’ 화면의 승인과 같은 함수: 계정마다 한 대 로그인한 뒤에만. */
export const approveServers = (o) => SVC.approveInherit(o);
export { bmKindOf };

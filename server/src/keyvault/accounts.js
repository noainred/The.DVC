/**
 * keyvault/accounts.js — **사용자 구분**과 **구분 전체 계정**(법인 × 구분 하나)의 저장소. 설계 docs/design/key-vault/README.md §11.
 *
 * 여기는 저장 · 읽기만 한다. ‘어느 계정을 쓰는가’ 는 `bmusage/onboard/refs.js effectiveAccountOf` 하나이고, 저장해도 되는가(키 · 확인 접속 · OTP)는 `keyvault/ops.js` 다.
 *
 * 지키는 것
 *  · **모름 ≠ 없음**: 저장소를 못 읽으면 `{ unreadable:true }` 를 준다 — ‘구분 계정 없음’ 으로 답하면 다음 단계의 다른 계정이 조용히 쓰인다.
 *  · **계정의 신원을 비밀과 한 봉인에 묶는다**: 법인 · 구분 · 인증 · 계정 이름 · 도메인 · 키 · 접속 방식 · 허용 기능 · 만료일이 비밀번호와 같은 암호문 안에 있다.
 *    줄의 id · 법인 · 구분은 찾기 위한 사본이고, 봉인 안의 값과 다르면 `tampered`(붙지 않음) — 줄을 바꿔치기해 다른 법인의 비밀번호를 쓰게 하지 못한다.
 *  · 한 번 읽었으면 메모리에 둔다. 저장소 파일이 바뀌면 — 구분 표지(meta `kinds`)가 있는 파일이면 그 파일을 읽고, 없으면(새로 만들어짐) 메모리의 것을 다시 쓴다.
 *  · 저장 방식이 평문이면 `off` — 만들지도 읽지도 않는다(D10). 정책을 못 읽으면 있던 것은 읽고 새로 저장하지 않는다.
 *  · 비밀은 이 모듈의 메모리에만 있다. `kv_log` · 콘솔 · 화면용 값(`acctView`)에 값도 지문도 없다.
 */
import crypto from 'node:crypto';
import { secretsPolicyCached } from '../security/secretVault.js';
import { sealAlways, openStrict, assertSealed } from '../pwrotate/vault.js';
import { inRetryWindow } from '../util/jsonFileRead.js';
import { fileWriteProblem } from '../util/atomicWrite.js';
import { registerKvStopStore } from '../sshaccess/state.js';
import { openVaultDb, dropVaultDb, vaultGen, isCorruptError, probeWrite, FILE, HIST_MAX } from './db.js';
import { KINDS } from './kinds.js';
import { SALT_CAP, saltOf, keyIssue, keyCheckOf, writeKeyCheck, isOtherKey, ownOtherKey, storeTally, failOf, openFail, REBUILD_GUIDE } from './own.js';

export const MAX_KINDS = 50;
export const MAX_KV_ACCOUNTS = 2000;
export const KIND_KEY_RE = /^[a-z][a-z0-9-]{1,31}$/;
export const KV_ACC_ID_RE = /^kv_[0-9a-f]{12}$/;
/** 구분 키로 쓰지 않는 말 — 가져오기 파일의 다른 칸 값과 헷갈린다. */
export const KIND_RESERVED = Object.freeze(['all', 'any', 'none', 'group', 'target', 'password', 'ssh-key', 'domain', 'token', 'windows', 'linux', 'network-device', 'vm', 'bm']);
const BASE = new Map(KINDS.map((k) => [k.key, k]));
const RETRY_MS = 30_000;
const FIELDS = ['id', 'corp', 'kind', 'auth', 'username', 'domain', 'keyRef', 'via', 'port', 'features', 'expires', 'password'];

const t = (v, max = 256) => (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, max).trim();
const parse = (s) => { try { return JSON.parse(s); } catch { return undefined; } };
const strs = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : null);
const byKey = (corp, kind) => `${corp}\u0000${kind}`;

let loaded = false;              // 이 프로세스가 구분 · 계정을 한 번이라도 읽었는가
let gen = 0;                     // 메모리와 맞는 저장소 파일의 번호(db.js) — 0 이면 다시 맞춰야 한다
let kinds = new Map(); let prefs = new Map(); let accts = new Map(); let index = new Map();
let metas = new Map(); let holds = new Map(); let sigKey = null;   // 대상 전용 · 묶음 계정의 만료일 · 메모(아래 putMetas) · 그 값의 지문 열쇠 { key, sealed }(봉인해 meta 표에)
let fail = null;                 // 읽지 못한 이유 { code, reason }
let readFailAt = 0;              // 열리기는 하는데 읽다가 깨진 때 — 서버마다 다시 열어 보지 않게 잠시 쉰다
let rewriteAt = 0;               // 새로 만들어진 저장소에 메모리를 다시 쓰지 못한 때
let sawUnreadable = false; let mayBeLost = false;   // 못 읽던 저장소가 빈 것으로 바뀌었다 — 여기 있던 구분 · 계정을 잃었을 수 있다

/** 저장소 폴더에 있어야 할 여유 — 계정 한 줄 · 이력 · -wal 의 새 쪽들. */
const SPARE = 256 * 1024;

function wipe() { loaded = false; gen = 0; kinds = new Map(); prefs = new Map(); accts = new Map(); index = new Map(); metas = new Map(); holds = new Map(); sigKey = null; fail = null; rewriteAt = 0; readFailAt = 0; }
export function _resetKvAccountsForTest() { wipe(); sawUnreadable = false; mayBeLost = false; }

const hasAny = () => loaded && !!(kinds.size || prefs.size || accts.size || metas.size || holds.size);
function policyMode() { try { const m = secretsPolicyCached()?.mode; return m === 'plain' || m === 'encrypted' ? m : ''; } catch { return ''; } }

/* ── 읽기 ─────────────────────────────────────────────────────── */

function openAcct(r) {
  const base = { id: r.id, corp: r.corp, kind: r.kind, note: r.note, pwSetAt: r.pw_set_at ?? null, verifiedAt: r.verified_at ?? null, verifiedOn: r.verified_on,
    createdAt: r.created_at, createdBy: r.created_by, updatedAt: r.updated_at, updatedBy: r.updated_by, stop: r.stop ? parse(r.stop) || null : null, sealed: r.sealed };
  const o = openStrict(r.sealed);
  if (!o.ok) return { ...base, bad: 'lost' };
  const v = parse(o.value);
  if (!v || v.id !== r.id || v.corp !== r.corp || v.kind !== r.kind) return { ...base, bad: 'tampered' };
  return { ...base, auth: t(v.auth, 16), username: t(v.username, 128), domain: t(v.domain, 253), keyRef: t(v.keyRef, 32), via: v.via === 'winrm' ? 'winrm' : '', port: Number.isInteger(v.port) ? v.port : null,
    features: strs(v.features), expires: Number.isFinite(v.expires) ? v.expires : null, password: typeof v.password === 'string' ? v.password : '' };
}
function readAll(db) {
  const k = new Map(); const p = new Map(); const a = new Map();
  for (const r of db.all('SELECT * FROM kv_kind')) {
    if (!BASE.has(r.base)) continue;   // 이 판이 모르는 바탕(새 판이 만든 것) — 정의를 모르는 구분은 ‘없음’ 이 아니라 kindByKey 가 없다고 답해 붙지 않게 된다
    k.set(r.key, { key: r.key, name: r.name, base: r.base, auths: strs(parse(r.auths)) || [], features: r.features == null ? null : strs(parse(r.features)) || [], note: r.note, ord: r.ord, createdAt: r.created_at, createdBy: r.created_by, updatedAt: r.updated_at });
  }
  for (const r of db.all('SELECT * FROM kv_pref')) p.set(r.key, { name: r.name, ord: r.ord, hidden: !!r.hidden });
  for (const r of db.all('SELECT * FROM kv_acct')) a.set(r.id, openAcct(r));
  const m = new Map(); for (const r of db.all('SELECT * FROM kv_meta')) m.set(r.place, { place: r.place, expires: Number.isFinite(r.expires) ? r.expires : null, note: r.note, sig: r.sig, updatedAt: r.updated_at, updatedBy: r.updated_by });
  const h = new Map(); for (const r of db.all('SELECT * FROM kv_hold')) h.set(r.id, { id: r.id, place: r.place, info: r.info, sealed: r.sealed, importId: r.import_id, createdAt: r.created_at, createdBy: r.created_by, until: r.until, triedAt: r.tried_at ?? null, triedOn: r.tried_on, why: r.why, rejected: !!r.rejected });
  const sealed = db.get('SELECT v FROM meta WHERE k = ?', 'sigKey')?.v || ''; const o = sealed ? sigKey?.sealed === sealed ? { ok: true, value: sigKey.key } : openStrict(sealed) : null;
  return { k, p, a, m, h, s: o?.ok ? { key: o.value, sealed } : null };
}
/** 표지에 적어 둔 수보다 줄이 적은가 — 표만 사라졌거나 일부만 살린 파일이다. ‘계정 없음’ 으로 읽으면 다른 계정이 조용히 쓰인다(재현). 옛 표지(시각만)는 모른다. */
function shortOf(db, { k, a }) {
  const m = /^\d+\|(\d+)\|(\d+)$/.exec(String(db.get('SELECT v FROM meta WHERE k = ?', 'kinds')?.v || ''));
  return !!m && (k.size < Number(m[1]) || a.size < Number(m[2]));
}
class RowsLost extends Error {}
function take({ k, p, a, m, h, s }) {
  kinds = k; prefs = p; accts = a; metas = m; holds = h; sigKey = s; index = new Map([...a.values()].map((x) => [byKey(x.corp, x.kind), x]));
  loaded = true; fail = null; readFailAt = 0;
}
/** 봉인한 프로세스가 쌓였으면 지금 세션 키로 다시 봉인한다(열 때 salt 마다 scrypt 약 0.1초 — own.js 와 같은 규칙). 실패는 다음에. */
function reseal(db) {
  const rows = [...accts.values()].filter((x) => !x.bad);
  if (new Set(rows.map((x) => saltOf(x.sealed))).size <= SALT_CAP || policyMode() !== 'encrypted' || keyIssue()) return;
  try {
    const next = rows.map((x) => [x, sealAcct(x)]);
    db.tx(() => { for (const [x, s] of next) db.run('UPDATE kv_acct SET sealed = ? WHERE id = ?', s, x.id); }, { wait: false });
    for (const [x, s] of next) x.sealed = s;
  } catch { /* 다음 기동이 다시 한다 */ }
}
const sealAcct = (a) => assertSealed(sealAlways(JSON.stringify(Object.fromEntries(FIELDS.map((f) => [f, a[f] ?? null])))));

/** 저장소와 맞춘다 — 이미 맞춘 뒤에는 싸다(파일 신원 확인 한 번). @returns {'off'|'absent'|'on'|'unreadable'} */
function sync(now = Date.now()) {
  if (policyMode() === 'plain') { if (loaded || fail) wipe(); return 'off'; }
  if (loaded && gen && vaultGen() === gen) return 'on';
  if (fail && inRetryWindow(now, readFailAt + RETRY_MS, RETRY_MS)) return loaded ? 'on' : 'unreadable';
  const o = openVaultDb({ now });
  if (!o.ok) {
    if (o.state === 'absent') {
      if (!hasAny()) { fail = null; gen = 0; return loaded ? 'on' : 'absent'; }
      // 사람이 파일을 옮겼다 — 메모리의 것으로 새로 만든다(기다렸다가 그 사이 재시작하면 구분 · 계정을 잃는다)
      const c = policyMode() === 'encrypted' ? openVaultDb({ create: true, now }) : o;
      gen = 0; if (c.ok) putBack(c, now); else fail = openFail(c);
      return 'on';
    }
    fail = openFail(o); sawUnreadable = true;
    return loaded ? 'on' : 'unreadable';   // 읽어 둔 것이 있으면 그것으로 계속 붙는다(쓰기만 막힌다)
  }
  try {
    const marked = !!o.db.get('SELECT v FROM meta WHERE k = ?', 'kinds');
    if (!marked && hasAny()) { putBack(o, now); return 'on'; }
    if (!marked && !loaded && sawUnreadable) mayBeLost = true;
    const next = readAll(o.db); if (shortOf(o.db, next)) throw new RowsLost();
    // 도는 중에 다른 파일(옛 사본)로 바뀌었다 — 파일을 따르되, 있던 것이 없어졌으면 화면이 말한다
    if (loaded && ([...accts.keys()].some((id) => !next.a.has(id)) || [...kinds.keys()].some((key) => !next.k.has(key)))) mayBeLost = true;
    take(next); gen = o.gen; reseal(o.db);
    return 'on';
  } catch (e) {
    if (e instanceof RowsLost) { fail = { code: 'rows-lost', reason: `키볼트 저장소(keyvault.db)에서 사용자 구분 · 구분 전체 계정의 줄 일부가 사라졌습니다 — 따로 보관한 keyvault.db 가 있으면 되돌리세요. ${REBUILD_GUIDE}` }; sawUnreadable = true; readFailAt = now; return loaded ? 'on' : 'unreadable'; }
    if (isCorruptError(e)) dropVaultDb();
    fail = { code: 'read-failed', reason: '키볼트 저장소(keyvault.db)를 읽지 못했습니다(손상 · 디스크 오류).' }; sawUnreadable = true; readFailAt = now;
    return loaded ? 'on' : 'unreadable';
  }
}
/** 저장소가 새로 만들어졌다(사람이 손상된 파일을 옮김) — 메모리의 구분 · 계정을 다시 쓴다. 못 쓰면 30초 뒤 다시(접속은 메모리로 이어진다). */
function putBack(o, now) {
  if (inRetryWindow(now, rewriteAt + RETRY_MS, RETRY_MS)) return;
  rewriteAt = now;
  try {
    o.db.tx(() => {
      for (const k of kinds.values()) insKind(o.db, k);
      for (const [key, p] of prefs) o.db.run('INSERT OR REPLACE INTO kv_pref (key, name, ord, hidden) VALUES (?, ?, ?, ?)', key, p.name, p.ord ?? null, p.hidden ? 1 : 0);
      for (const a of accts.values()) insAcct(o.db, a, a.sealed);
      for (const x of metas.values()) insMeta(o.db, x); if (metas.size && sigKey) insSigKey(o.db, sigKey);
      for (const x of holds.values()) insHold(o.db, x);
      mark(o.db, now, kinds.size, accts.size);
    }, { wait: false });
    o.db.checkpoint();
    gen = o.gen; rewriteAt = 0; fail = null;
    console.log(`[keyvault] 사용자 구분 ${kinds.size}개 · 구분 계정 ${accts.size}개를 새 저장소에 다시 썼습니다`);
  } catch (e) { fail = failOf(e); }
}
/** 구분 표지 — 언제 · 구분 몇 개 · 계정 몇 개(shortOf 가 견준다). 쓰기마다 같은 트랜잭션에서. */
const mark = (db, now, k, a) => db.run('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)', 'kinds', `${now}|${k}|${a}`);
const insKind = (db, k) => db.run('INSERT OR REPLACE INTO kv_kind (key, name, base, auths, features, note, ord, created_at, created_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  k.key, k.name, k.base, JSON.stringify(k.auths), k.features ? JSON.stringify(k.features) : null, k.note, k.ord, k.createdAt, k.createdBy, k.updatedAt);
const insAcct = (db, a, sealed) => db.run('INSERT OR REPLACE INTO kv_acct (id, corp, kind, sealed, note, pw_set_at, verified_at, verified_on, created_at, created_by, updated_at, updated_by, stop) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  a.id, a.corp, a.kind, assertSealed(sealed), a.note || '', a.pwSetAt ?? null, a.verifiedAt ?? null, a.verifiedOn || '', a.createdAt, a.createdBy || '', a.updatedAt, a.updatedBy || '', a.stop ? JSON.stringify(a.stop) : null);

const insMeta = (db, x) => db.run('INSERT OR REPLACE INTO kv_meta (place, expires, note, sig, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?)', x.place, x.expires ?? null, x.note || '', x.sig || '', x.updatedAt, x.updatedBy || '');
const insHold = (db, x) => db.run('INSERT OR REPLACE INTO kv_hold (id, place, info, sealed, import_id, created_at, created_by, until, tried_at, tried_on, why, rejected) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', x.id, x.place, x.info, x.sealed, x.importId || '', x.createdAt, x.createdBy || '', x.until, x.triedAt ?? null, x.triedOn || '', x.why || '', x.rejected ? 1 : 0);
const insSigKey = (db, s) => db.run('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)', 'sigKey', assertSealed(s.sealed));

/** 화면용 상태(비밀 없음). stale — 메모리의 것으로 붙고 있다(저장은 막힘). */
export function kvState({ now = Date.now() } = {}) {
  const mode = sync(now);
  return { mode, stale: mode === 'on' && !!fail, issue: fail ? { ...fail } : null, mayBeLost, custom: kinds.size, accounts: accts.size, lost: [...accts.values()].filter((a) => a.bad).length };
}

/* ── 구분 ─────────────────────────────────────────────────────── */

const shapeOf = (k) => {
  const b = BASE.get(k.base || k.key);
  return { family: b.family, os: b.os, store: b.store, step: b.step };
};
function defaults() {
  return KINDS.map((k, i) => { const p = prefs.get(k.key); return { key: k.key, name: p?.name || k.name, defaultName: k.name, base: k.key, auths: [...k.auths], features: null, note: '', ord: p?.ord ?? i, hidden: !!p?.hidden, custom: false, ...shapeOf(k) }; });
}
const custom = (k) => ({ ...k, auths: [...k.auths], features: k.features ? [...k.features] : null, hidden: false, custom: true, ...shapeOf(k) });
const customs = () => [...kinds.values()].map(custom);
/** 구분 전부(기본 6 + 사용자) — 화면 순서대로. 저장소를 못 읽으면 기본 6개만이고 `kvState().mode` 가 unreadable 이다. */
export function listKinds() { sync(); return [...defaults(), ...customs()].sort((a, b) => a.ord - b.ord || Number(a.custom) - Number(b.custom) || a.key.localeCompare(b.key)); }
/** 구분 하나. 사용자 구분인데 저장소를 못 읽으면 `{ unreadable:true }`, 없으면 null. */
export function kindByKey(key) {
  const mode = sync(); const k = t(key, 40);
  if (BASE.has(k)) return defaults().find((x) => x.key === k);
  const c = kinds.get(k); if (c) return custom(c);
  return mode === 'unreadable' ? { unreadable: true } : null;
}

/* ── 구분 전체 계정 ───────────────────────────────────────────── */

const copy = (a) => (a ? { ...a, features: a.features ? [...a.features] : a.features } : null);
/** 법인 × 구분의 계정(비밀 포함 — 접속 판정 전용). @returns {null | {unreadable:true} | object} */
export function acctFor(corp, kind) {
  const mode = sync();
  if (mode === 'unreadable') return { unreadable: true };
  return copy(index.get(byKey(t(corp, 64), t(kind, 40))) || null);
}
export function acctById(id) { sync(); return copy(accts.get(t(id, 32)) || null); }
export function listAccts() { sync(); return [...accts.values()].map(copy); }
/** 공통 계정과 같은 꼴(keyStore.accountById 의 os 계정) — 접속 판정 · 확인 접속이 한 벌의 코드로 다루게. corp 는 비운다(이 칸은 vCenter id 이고, 구분 계정의 법인은 `dc`). */
export function acctAsOs(a) {
  if (!a) return null;
  const k = kindByKey(a.kind); const os = BASE.get(k?.base)?.os || 'linux';
  return { id: a.id, name: `${k?.name || a.kind} · ${a.username || '—'}`, kind: 'os', corp: '', dc: a.corp, kvKind: a.kind, os, logon: os === 'windows' ? (a.domain ? 'ad' : 'local') : '', domain: a.domain || '', username: a.username || '',
    keyRef: a.auth === 'ssh-key' ? a.keyRef || '' : '', password: a.auth === 'ssh-key' ? '' : a.password || '', features: a.features ?? null, pwSetAt: a.pwSetAt, verifiedAt: a.verifiedAt, verifiedOn: a.verifiedOn,
    expires: a.expires ?? null, copies: [], createdAt: a.createdAt, createdBy: a.createdBy, updatedAt: a.updatedAt, note: a.note, ...(a.bad ? { bad: a.bad } : {}) };
}
/** 화면용(비밀 없음). */
export function acctView(a) {
  if (!a) return null;
  const { password, sealed, ...rest } = a;   // eslint-disable-line no-unused-vars -- 비밀 · 암호문을 떼고 낸다
  return { ...rest, hasPassword: !!password };
}

/* ── 쓰기 ─────────────────────────────────────────────────────── */

/** 지금 저장할 수 없는 이유(없으면 null) — 라우트가 OTP 를 쓰기 전에 묻고 쓰기가 같은 판정을 쓴다. secret — 비밀을 새로 봉인하는 저장인가 · peek — 화면이 묻는다(잠금을 기다리지 않고, 잠긴 것만으로 ‘저장할 수 없음’ 이라 하지 않는다). */
export function kvWriteIssue({ secret = false, peek = false, now = Date.now() } = {}) {
  const no = (status, code, reason) => ({ ok: false, status, code, reason });
  const pol = policyMode();
  if (pol === 'plain') return no(409, 'passwords-need-encryption', '키볼트는 자격증명 저장 방식이 ‘암호화’ 일 때만 씁니다 — 설정 › 보안 › 자격증명 저장 방식에서 암호화로 바꾼 뒤 다시 하세요.');
  if (!pol) return no(503, 'SECRETS_POLICY_UNAVAILABLE', '자격증명 저장 방식(secrets-policy.json)을 읽지 못해 저장하지 않았습니다 — 설정 › 보안 › 자격증명 저장 방식을 확인하세요.');
  const mode = sync(now);
  if (mode === 'unreadable' || fail) return no(503, 'keyvault-unreadable', `${fail?.reason || '키볼트 저장소를 읽지 못했습니다.'} 저장하지 않았습니다.`);
  if (secret) {
    const k = keyIssue(); if (k) return no(k.status, k.code, k.reason);
    const o = openVaultDb({ now });
    // 지금 키가 이 저장소의 키가 아니면 새 값을 섞지 않는다(판정은 own.js 하나 — 저장소 전체의 봉인 값으로)
    if (o.ok) {
      let other = false; try { const check = keyCheckOf(o.db); other = check !== 'same' && (isOtherKey({ check, ...storeTally(o.db) }) || ownOtherKey()); } catch { return no(503, 'keyvault-unreadable', '키볼트 저장소(keyvault.db)를 읽지 못해 저장하지 않았습니다.'); }
      if (other) return no(503, 'key-changed', '암호화 키가 저장된 계정을 만들 때의 키와 다릅니다 — 두 키의 값이 섞이지 않게 새 비밀을 저장하지 않았습니다. 원래 키를 되돌리고 재시작하세요.');
    }
  }
  // 정말 쓰이는가 — 읽기 전용이 된 파일 · 가득 찬 디스크는 열리고 읽혀 정상으로 보인다. 저장 때 알면 OTP 와 새 비밀번호의 확인 로그인을 쓴 뒤다(재현).
  const o = openVaultDb({ now });
  if (o.ok) { try { probeWrite(o.db, { wait: !peek }); } catch (e) { const f = failOf(e); if (peek && f.code === 'locked') return null; return no(503, 'keyvault-write-failed', `${f.reason} 저장하지 않았습니다.`); } }
  const full = fileWriteProblem(FILE(), { spare: SPARE }); if (full) return no(503, 'keyvault-write-failed', `키볼트 저장소 폴더에 쓸 수 없습니다(${full}) — 디스크 여유 · 폴더 권한을 확인하세요. 저장하지 않았습니다.`);
  return null;
}

/** 쓰기 하나 = 트랜잭션 하나. 성공하면 메모리를 저장소에서 다시 읽는다(메모리와 파일이 어긋날 길을 두지 않는다). */
function write(now, log, fn, { secret = false } = {}) {
  const o = openVaultDb({ create: true, now });
  if (!o.ok) return { ok: false, status: 503, code: 'keyvault-unreadable', reason: `${o.reason} 저장하지 않았습니다.` };
  // 파일이 바뀌었는데(사람이 손상된 것을 옮김) 아직 맞추지 않았다 — 여기서 쓰면 새 빈 파일이 ‘전부’ 가 되어 메모리의 구분 · 계정까지 지운다(재현 — 옮긴 직후의 ‘한 대로 다시 확인’). 먼저 맞추고, 못 맞추면 쓰지 않는다.
  if (loaded && o.gen !== gen) { readFailAt = 0; rewriteAt = 0; sync(now); }
  if (loaded && (fail || o.gen !== gen)) return { ok: false, status: 503, code: 'keyvault-unreadable', reason: `${fail?.reason || '키볼트 저장소가 바뀌어 다시 맞추는 중입니다.'} 저장하지 않았습니다.` };
  let next;
  try {
    o.db.tx(() => {
      if (secret && keyCheckOf(o.db) !== 'same') writeKeyCheck(o.db);   // 봉인해 쓴 키를 같은 트랜잭션에서 적는다(own.js 와 같은 규칙)
      fn(o.db);
      for (const l of log) o.db.run('INSERT INTO kv_log (ts, target, event, by, detail) VALUES (?, ?, ?, ?, ?)', now, l.target, l.event, t(l.by, 64), t(l.detail, 300));
      o.db.run('DELETE FROM kv_log WHERE id <= (SELECT MAX(id) FROM kv_log) - ?', HIST_MAX);
      next = readAll(o.db); mark(o.db, now, next.k.size, next.a.size);
    });
  } catch (e) {
    if (isCorruptError(e)) dropVaultDb();
    const why = failOf(e);
    return { ok: false, status: 503, code: 'keyvault-write-failed', reason: `${why.reason} 저장하지 않았습니다.` };
  }
  o.db.checkpoint();
  take(next); gen = o.gen; mayBeLost = false;
  return { ok: true };
}

const NAME_BAD = /[\u0000-\u001f\u007f<>]/;
/** 구분 만들기 · 고치기의 판정(쓰지 않는다). 키 · 바탕은 만든 뒤 바꾸지 않는다. @returns {{ok:true, next:object, before:object|null}|{ok:false, ...}} */
export function kindInput(input = {}, { create = false, features: known = [] } = {}) {
  const no = (code, reason, status = 400) => ({ ok: false, status, code, reason });
  sync();
  const key = t(input.key, 40);
  const before = kinds.get(key) || null;
  if (create) {
    if (!KIND_KEY_RE.test(key)) return no('bad-key', '키는 영문 소문자로 시작하고 영문 소문자 · 숫자 · 하이픈만 2~32자입니다.');
    if (BASE.has(key) || KIND_RESERVED.includes(key)) return no('reserved-key', '이 키는 이미 쓰는 말입니다 — 다른 키를 쓰세요.');
    if (before) return no('dup-key', '같은 키의 구분이 있습니다.', 409);
    if (kinds.size >= MAX_KINDS) return no('too-many', `구분은 ${MAX_KINDS}개까지 추가할 수 있습니다.`, 409);
  } else if (!before) return no('not-found', '구분을 찾을 수 없습니다.', 404);
  const name = t(input.name ?? before?.name, 80);
  if (!name || name.length > 40 || NAME_BAD.test(name)) return no('bad-name', '이름은 1~40자입니다(꺾쇠 · 제어 문자는 쓸 수 없습니다).');
  const taken = [...defaults(), ...kinds.values()].some((k) => k.key !== key && (k.name === name || k.defaultName === name));
  if (taken) return no('dup-name', '같은 이름의 구분이 있습니다.', 409);
  const baseKey = create ? t(input.base, 40) : before.base;
  if (!create && input.base !== undefined && t(input.base, 40) !== before.base) return no('base-fixed', '바탕은 만든 뒤 바꿀 수 없습니다 — 새 구분을 만드세요.', 409);
  const base = BASE.get(baseKey);
  if (!base) return no('bad-base', '바탕은 기본 구분 가운데 하나입니다.');
  const auths = input.auths === undefined ? (before ? [...before.auths] : [...base.auths]) : base.auths.filter((x) => strs(input.auths)?.includes(x));
  if (!auths.length || (strs(input.auths) || []).some((x) => !base.auths.includes(x))) return no('bad-auths', `인증 방식은 바탕(${base.name})이 받는 것 가운데 하나 이상입니다.`);
  let features = input.features === undefined ? before?.features ?? null : input.features;
  if (features !== null) {
    if (base.family !== 'bm') return no('bad-features', '쓸 수 있는 기능을 나누는 것은 베어메탈 구분만 됩니다.');
    const list = strs(features);
    if (!list || !list.length || list.some((x) => !known.includes(x))) return no('bad-features', '쓸 수 있는 기능을 하나 이상 고르세요.');
    features = known.filter((x) => list.includes(x));
  }
  const note = t(input.note ?? before?.note, 200);
  const ord = before?.ord ?? Math.max(-1, ...listKinds().map((k) => k.ord)) + 1;
  return { ok: true, before, next: { key, name, base: base.key, auths, features, note, ord } };
}
export function putKind(next, { by = '', now = Date.now() } = {}) {
  const no = kvWriteIssue({ now }); if (no) return no;
  const cur = kinds.get(next.key);
  const row = { ...next, createdAt: cur?.createdAt ?? now, createdBy: cur?.createdBy ?? t(by, 64), updatedAt: now };
  return write(now, [{ target: `kind:${next.key}`, event: cur ? 'kind-changed' : 'kind-added', by, detail: next.name }], (db) => insKind(db, row));
}
/** 지우기 — 대상 · 계정이 남았는지는 ops.js 가 먼저 본다(등록부를 이 파일은 모른다). 계정이 남아 있으면 여기서도 거절한다. */
export function dropKind(key, { by = '', now = Date.now() } = {}) {
  const no = kvWriteIssue({ now }); if (no) return no;
  const k = kinds.get(t(key, 40));
  if (!k) return { ok: false, status: 404, code: 'not-found', reason: '구분을 찾을 수 없습니다.' };
  if ([...accts.values()].some((a) => a.kind === k.key)) return { ok: false, status: 409, code: 'in-use', reason: '이 구분의 계정이 남아 있어 지우지 않았습니다.' };
  return write(now, [{ target: `kind:${k.key}`, event: 'kind-removed', by, detail: k.name }], (db) => db.run('DELETE FROM kv_kind WHERE key = ?', k.key));
}
/** 순서(모든 구분의 키 목록) · 기본 구분의 이름/숨김. */
export function arrangeKinds({ order = null, prefs: changes = null } = {}, { by = '', now = Date.now(), dryRun = false } = {}) {
  const no = kvWriteIssue({ now }); if (no) return no;
  const all = listKinds(); const bad = (code, reason) => ({ ok: false, status: 400, code, reason });
  const next = new Map(KINDS.map((k, i) => { const p = prefs.get(k.key); return [k.key, { name: p?.name || '', ord: p?.ord ?? i, hidden: !!p?.hidden }]; }));
  const ords = new Map();
  if (order) {
    const list = strs(order) || [];
    if (list.length !== all.length || new Set(list).size !== list.length || all.some((k) => !list.includes(k.key))) return { ok: false, status: 409, code: 'moved', reason: '구분 목록이 화면과 다릅니다 — 화면을 다시 읽으세요.' };
    list.forEach((k, i) => { ords.set(k, i); if (next.has(k)) next.get(k).ord = i; });
  }
  for (const c of Array.isArray(changes) ? changes : []) {
    const p = next.get(t(c?.key, 40)); if (!p) return bad('not-default', '이름만 바꾸거나 숨기는 것은 기본 구분입니다.');
    if (c.name !== undefined) {
      const name = t(c.name, 80);
      if (name.length > 40 || NAME_BAD.test(name)) return bad('bad-name', '이름은 40자까지입니다(꺾쇠 · 제어 문자는 쓸 수 없습니다).');
      if (name && all.some((k) => k.key !== c.key && (k.name === name || k.defaultName === name))) return { ok: false, status: 409, code: 'dup-name', reason: '같은 이름의 구분이 있습니다.' };
      p.name = name === BASE.get(c.key).name ? '' : name;
    }
    if (c.hidden !== undefined) p.hidden = c.hidden === true;
  }
  if (dryRun) return { ok: true, dry: true };
  const log = [...(order ? [{ target: 'kind:*', event: 'kind-order', by, detail: '' }] : []), ...(changes || []).flatMap((c) => [c.name !== undefined ? 'kind-renamed' : '', c.hidden !== undefined ? (c.hidden === true ? 'kind-hidden' : 'kind-shown') : ''].filter(Boolean).map((event) => ({ target: `kind:${c.key}`, event, by, detail: t(c.name, 40) })))];
  return write(now, log, (db) => {
    for (const [key, p] of next) db.run('INSERT OR REPLACE INTO kv_pref (key, name, ord, hidden) VALUES (?, ?, ?, ?)', key, p.name, p.ord, p.hidden ? 1 : 0);
    for (const [key, i] of ords) if (!next.has(key)) db.run('UPDATE kv_kind SET ord = ? WHERE key = ?', i, key);
  });
}

/**
 * 구분 전체 계정 저장(법인 × 구분에 하나 — 있으면 바꾼다). 판정(키가 있는가 · 확인 접속 · 덮어쓰기 동의)은 ops.js 가 끝낸 뒤다.
 * keepVerified — 로그인에 쓰이는 것(인증 · 이름 · 비밀번호 · 키 · 접속 방식)이 그대로인 저장(메모 · 허용 기능 · 만료일)이면 예전 확인 기록을 잇는다.
 * 비밀번호를 **넣었으면** 새 판이다(같은 값이어도 — 계정 단위 정지를 푸는 길 · 공통 계정과 같은 규칙).
 */
export function putAcct(a, { by = '', now = Date.now(), pwChanged = false, verifiedOn = '', keepVerified = false } = {}) {
  const no = kvWriteIssue({ secret: true, now }); if (no) return no;
  const cur = index.get(byKey(a.corp, a.kind)) || null;
  if (!cur && accts.size >= MAX_KV_ACCOUNTS) return { ok: false, status: 409, code: 'too-many', reason: `구분 전체 계정은 ${MAX_KV_ACCOUNTS}개까지입니다.` };
  const id = cur?.id || `kv_${crypto.randomBytes(6).toString('hex')}`;
  const row = { ...a, id, pwSetAt: a.password ? (pwChanged || !cur?.pwSetAt ? now : cur.pwSetAt) : null, ...(keepVerified && !verifiedOn ? { verifiedAt: cur?.verifiedAt ?? null, verifiedOn: cur?.verifiedOn || '' } : { verifiedAt: verifiedOn ? now : null, verifiedOn: t(verifiedOn, 128) }),
    createdAt: cur?.createdAt ?? now, createdBy: cur?.createdBy ?? t(by, 64), updatedAt: now, updatedBy: t(by, 64) };
  // 판은 계정마다 늘 커진다 — 같은 밀리초에 두 번 저장하면 정지 기록이 새 비밀번호에도 걸린다
  if (pwChanged && row.pwSetAt != null && cur?.pwSetAt != null && row.pwSetAt <= cur.pwSetAt) row.pwSetAt = cur.pwSetAt + 1;
  let sealed;
  try { sealed = sealAcct(row); } catch (e) { return { ok: false, status: 503, code: 'seal-failed', reason: `${failOf(e).reason} 저장하지 않았습니다.` }; }
  const r = write(now, [{ target: `acct:${a.corp}/${a.kind}`, event: cur ? 'acct-changed' : 'acct-added', by, detail: `${a.auth}${pwChanged ? ' · 새 비밀번호' : ''}` }], (db) => insAcct(db, row, sealed), { secret: true });
  return r.ok ? { ok: true, account: acctView(accts.get(id)), created: !cur } : r;
}
/** 키 회전 — 옛 키를 쓰는 구분 계정을 새 키로(refs.rotateKey 하나가 부른다 · 판정은 거기서 끝났다). 한 트랜잭션. 만료일은 옛 키의 것이라 비운다(메모는 둔다). */
export function replaceAcctKeyRefs(fromId, toId, { by = '', now = Date.now() } = {}) {
  sync(now); const rows = [...accts.values()].filter((a) => !a.bad && a.keyRef === fromId);
  if (!rows.length) return { ok: true, changed: 0 };
  const no = kvWriteIssue({ secret: true, now }); if (no) return no;
  let next; try { next = rows.map((a) => { const r = { ...a, keyRef: toId, expires: null, updatedAt: now, updatedBy: t(by, 64), verifiedAt: null, verifiedOn: '' }; return [r, sealAcct(r)]; }); } catch (e) { return { ok: false, status: 503, code: 'seal-failed', reason: `${failOf(e).reason} 저장하지 않았습니다.` }; }
  const r = write(now, next.map(([a]) => ({ target: `acct:${a.corp}/${a.kind}`, event: 'acct-changed', by, detail: '키 회전' })), (db) => { for (const [a, s] of next) insAcct(db, a, s); }, { secret: true });
  return r.ok ? { ok: true, changed: next.length } : r;
}
export function dropAcct(id, { by = '', now = Date.now() } = {}) {
  const no = kvWriteIssue({ now }); if (no) return no;
  const a = accts.get(t(id, 32));
  if (!a) return { ok: false, status: 404, code: 'not-found', reason: '구분 전체 계정을 찾을 수 없습니다.' };
  return write(now, [{ target: `acct:${a.corp}/${a.kind}`, event: 'acct-removed', by, detail: a.id }], (db) => db.run('DELETE FROM kv_acct WHERE id = ?', a.id));
}
/** 한 대로 확인한 기록 — 그 사이 비밀번호가 바뀌었으면(판이 다름) 적지 않는다. */
export function markAcctVerified(id, { serverName = '', secretVersion = '', now = Date.now() } = {}) {
  sync(now);
  const a = accts.get(t(id, 32));
  if (!a) return { ok: false, status: 404, code: 'not-found' };
  if (a.password && String(a.pwSetAt ?? 0) !== String(secretVersion)) return { ok: false, status: 409, code: 'changed' };
  if (fail) return { ok: false, status: 503, code: 'keyvault-unreadable' };   // 메모리로 붙고 있다 — 확인 기록은 저장소를 맞춘 뒤의 일이다
  return write(now, [], (db) => db.run('UPDATE kv_acct SET verified_at = ?, verified_on = ? WHERE id = ?', now, t(serverName, 128), a.id));
}

/* ── 대상 전용 · 묶음 계정의 만료일 · 메모 ─────────────────────
 * 그 계정의 값은 다른 등록부(베어메탈 · 게스트 설정 · iDRAC · 스캔 대역 · CVP · SAN)에 있고 거기에는 만료일 · 메모 칸이 없다 — 자리(place)마다 여기 적는다.
 *   만료일은 **그 값의 것**이다: 저장할 때의 값의 지문(sig)을 함께 적고, 지금 값과 다르면(그 도구에서 바꿈 · 일괄 변경) 말하지 않는다 — 새 토큰에 옛 만료일을 보이지 않는다.
 *   지문의 열쇠는 봉인해 둔다(파일만 가져가서 비밀번호를 맞춰 볼 수 없게). 열쇠를 못 열면 지문이 어긋나 만료일을 말하지 않는다. 메모는 자리의 것이라 값이 바뀌어도 남는다.
 */
export const MAX_METAS = 20_000;
export const targetPlace = (ref) => `t:${ref}`;
/** os — 그 줄이 걸린 단계. 베어메탈의 묶음은 OS 단계와 법인 단계('')에 서로 다른 계정이 있을 수 있어 자리도 둘이다(한 자리면 한 줄을 고치거나 지울 때 다른 계정의 만료일 · 메모가 말없이 사라졌다). */
export const groupPlace = (family, corp, base, groupId, os = null) => `g:${family}|${corp}|${base}|${groupId}${family === 'bm' && os === '' ? '|all' : ''}`;
/** 자격의 지문(값은 돌려주지 않는다). 견줄 줄이 하나도 없으면 셈하지 않는다 — 만 대의 줄마다 부른다. */
export const credSig = (text) => (sigKey && text ? crypto.createHmac('sha256', sigKey.key).update(String(text)).digest('base64url').slice(0, 22) : '');
/** 지문을 셀 수 있게 열쇠를 갖춘다(저장은 putMetas 가 함께). 봉인하지 못하면 거절. */
export function readySig() {
  sync(); if (sigKey) return { ok: true };
  try { const key = crypto.randomBytes(32).toString('base64url'); sigKey = { key, sealed: assertSealed(sealAlways(key)) }; return { ok: true }; } catch (e) { return { ok: false, status: 503, code: 'seal-failed', reason: `${failOf(e).reason} 저장하지 않았습니다.` }; }
}
/** 그 자리의 만료일 · 메모. sig — 지금 값의 지문. @returns {{expires:number|null, note:string}|null} 적은 것이 없으면 null */
export function metaOf(place, sig) { const x = metas.get(place); return x ? { expires: x.expires && sig && x.sig === sig ? x.expires : null, note: x.note } : null; }
/** 그 자리에 적은 만료일 · 메모 그대로 — 화면이 본 회차(seen.js)의 서명에 넣는다. 응답에 싣지 않는다(값이 바뀐 옛 만료일이 들어 있다). */
export const metaSeen = (place) => { const x = metas.get(place); return x ? [x.expires, x.note, x.updatedAt] : null; };
/** 여러 자리를 한 트랜잭션으로. 만료일도 메모도 비우면 줄을 지운다. live — 다 읽은 바탕의 지금 자리들(없어진 대상의 줄을 함께 지운다). */
export function putMetas(list, { by = '', now = Date.now(), live = null } = {}) {
  const no = kvWriteIssue({ secret: true, now }); if (no) return no;
  const p = metaPlan(list, { by, now, live }); return p.ok ? write(now, p.log, p.put, { secret: true }) : p;
}
function metaPlan(list, { by, now, live }) {
  const rows = list.map((x) => ({ place: t(x.place, 600), expires: x.expires ?? null, note: t(x.note, 200), sig: t(x.sig, 64), updatedAt: now, updatedBy: t(by, 64) })); const gone = live ? [...metas.keys()].filter((p) => live.gone(p)) : [];
  const plus = rows.filter((x) => (x.expires || x.note) && !metas.has(x.place)).length; if (metas.size - gone.length + plus > MAX_METAS) return { ok: false, status: 409, code: 'too-many', reason: `만료일 · 메모는 ${MAX_METAS.toLocaleString()}곳까지 적습니다.` };
  const day = (ms) => (ms ? new Date(ms).toISOString().slice(0, 10) : '없음'); const key = sigKey;
  const log = rows.filter((x) => { const c = metas.get(x.place); return (c?.expires ?? null) !== x.expires || (c?.note || '') !== x.note; }).map((x) => ({ target: x.place.slice(2), event: 'meta-changed', by, detail: `만료일 ${day(x.expires)}` }));
  return { ok: true, log, put: (db) => {
    if (key) insSigKey(db, key);
    for (const x of rows) if (x.expires || x.note) insMeta(db, x); else db.run('DELETE FROM kv_meta WHERE place = ?', x.place);
    for (const p of gone) db.run('DELETE FROM kv_meta WHERE place = ?', p);
  } };
}

/* ── 가져오기 — 대기 계정 · 이력 ───────────────────────────────
 * 여러 대상에 걸리는 행(구분 전체 · 묶음)은 가져오기가 바로 쓰지 않는다: 봉인해 **대기**(kv_hold)로 두고, 한 대에 먼저 붙어 보고 성공했을 때만 그 계정의 저장 함수가 쓴다(시안 ⑤). 대기는 접속에 쓰이지 않는다.
 *   쓰이지 않는 비밀번호를 오래 두지 않는다 — HOLD_MS 가 지나면 지운다. 같은 자리에 새로 가져오면 갈아 끼운다(자리마다 하나 · **id 는 언제나 새것** — 이어 쓰면 도는 접속 시험의 옛 결과가 새 값에 적힌다: 재현).
 *   대상 한 개짜리 행도 **같은 계정을 여러 대상에 쓰는 것**(도메인 계정 · 같은 계정의 네트워크 장비)은 대기 하나로 묶는다(info.refs = 그 대상들). 뒤의 가져오기가 같은 대상을 적으면 앞 대기에서 그 대상을 뺀다 — 한 대상을 두 대기가 기다리지 않는다.
 *   이력(kv_import)에는 누가 · 언제 · 파일 이름 · 구분별 건수뿐이다(값 · 계정 이름 · 대상 이름 없음).
 */
export const HOLD_MS = 7 * 86_400_000; export const MAX_HOLDS = 500; const MAX_IMPORTS = 500;
/** 화면에 싣는 대상 이름의 수 — 지우기를 묻는 창이 무엇을 지우는지 말할 만큼. */
const HOLD_NAMES = 5;
/** 대기에 든 대상의 목록(refs)은 싣지 않는다 — 수(n) · 첫 대상(first) · 앞의 이름 몇 개(names). 셋 다 **지금 남아 있는 대상**의 것이다. */
const holdView = (h) => { const { refs, names, ...info } = parse(h.info) || {}; return { id: h.id, place: h.place, ...info, ...(Array.isArray(refs) ? { n: refs.length, names: (names || []).slice(0, HOLD_NAMES) } : {}), importId: h.importId, createdAt: h.createdAt, createdBy: h.createdBy, until: h.until, triedAt: h.triedAt, triedOn: h.triedOn, why: h.why, rejected: h.rejected }; };
/** 대기 하나의 이름 — 대기 목록 · 시험 결과 줄 · 감사가 같은 말을 쓴다(‘대상 4대’ 만으로는 어느 것인지 몰랐다). h — holdView 의 모양. */
export const holdName = (h) => (h.scope === 'group' ? `묶음 ‘${h.group}’` : h.scope !== 'many' ? '구분 전체' : !h.first ? `대상 ${h.n}대` : h.n > 1 ? `${h.first} 외 ${h.n - 1}대` : h.first);
/** 남은 대상만으로 info 를 다시 — refs 와 names 는 나란하다. */
const keepIn = (info, has) => { const at = info.refs.map((x, i) => (has(x) ? i : -1)).filter((i) => i >= 0); const names = at.map((i) => info.names?.[i] || ''); return { ...info, refs: at.map((i) => info.refs[i]), names, first: names[0] || (at[0] === 0 ? info.first : '') || '' }; };
/** 대기 하나가 몇 건인가 — 같은 계정을 여러 대상에 넣는 것은 대상 수. 계정이 이미 저장된 것(승인만 남음)은 지워져도 잃는 것이 없다. */
const lostOf = (h) => { const x = parse(h.info) || {}; return x.saved ? 0 : Array.isArray(x.refs) ? x.refs.length : 1; };
/** 기한이 지나 지운 수를 그 가져오기의 이력에 더한다 — 적지 않으면 ‘기다리던 40건’ 이 어디로 갔는지 아무도 모른다. */
function addExpired(db, xs) {
  const n = new Map(); for (const h of xs) { const k = lostOf(h); if (h.importId && k) n.set(h.importId, (n.get(h.importId) || 0) + k); }
  for (const [id, k] of n) { const r = db.get('SELECT counts FROM kv_import WHERE id = ?', id); const c = r ? parse(r.counts) || {} : null; if (c) db.run('UPDATE kv_import SET counts = ? WHERE id = ?', JSON.stringify({ ...c, expired: (Number(c.expired) || 0) + k }), id); }
}
/** 이 가져오기가 새로 쓸 수 있는 대기 자리 — 갈아 끼우는 것(같은 자리 · 대상을 모두 가져가는 것)과 시한이 지난 것은 비는 자리다. 미리보기 · 적용의 앞 판정 · 쓰기가 같은 함수를 쓴다. */
export function holdRoom({ places = [], refs = [], now = Date.now() } = {}) {
  sync(now); const at = new Set(places); const took = new Set(refs); let n = 0;
  for (const h of holds.values()) { if (h.until <= now || at.has(h.place)) continue; const xs = took.size ? parse(h.info)?.refs : null; if (Array.isArray(xs) && xs.every((x) => took.has(x))) continue; n += 1; }
  return Math.max(0, MAX_HOLDS - n);
}
export const HOLDS_FULL = (need, room) => `한 대 먼저 확인할 계정이 ${need.toLocaleString()}개인데 남은 자리는 ${room.toLocaleString()}개입니다(모두 ${MAX_HOLDS}개까지) — 접속 시험을 끝내거나 대기를 지운 뒤 나눠 올리세요. 저장하지 않았습니다.`;
/** 여러 대상을 묶은 대기에 지금 남아 있는 대상들 — 봉인 안의 목록이 아니라 이것이 맞다(뒤의 가져오기가 뺀다). */
export const holdRefs = (id) => { const x = parse(holds.get(t(id, 32))?.info)?.refs; return new Set(Array.isArray(x) ? x : []); };
/** 대기 중인 계정(비밀 없음 · 시한이 지난 것은 빼고 센다 — 지우는 것은 purgeHolds). 저장소를 못 읽으면 null. */
export function listHolds({ now = Date.now() } = {}) { return sync(now) === 'unreadable' ? null : [...holds.values()].filter((h) => h.until > now).sort((a, b) => a.createdAt - b.createdAt || a.place.localeCompare(b.place)).map(holdView); }
/** 그 대기가 아직 있는가 — 지워졌거나(사람 · 시한) 같은 자리를 새로 가져왔으면 거짓. 로그인하고 돌아와 저장하기 바로 앞에서 본다. */
export function hasHold(id, { now = Date.now() } = {}) { if (sync(now) === 'unreadable') return false; const h = holds.get(t(id, 32)); return !!h && h.until > now; }
/** 대기 하나의 내용(비밀 포함 — 저장 함수에 넘길 때만). 봉인 안의 자리가 줄의 자리와 다르면 열지 않는다. */
export function openHold(id, { now = Date.now() } = {}) {
  sync(now); const h = holds.get(t(id, 32)); if (!h || h.until <= now) return { ok: false, status: 404, code: 'not-found', reason: '대기 중인 계정을 찾을 수 없습니다(시한이 지났거나 이미 처리됨).' };
  const o = openStrict(h.sealed); const v = o.ok ? parse(o.value) : null; if (!v || v.place !== h.place) return { ok: false, status: 503, code: 'hold-lost', reason: '대기 중인 계정을 열지 못했습니다 — 지우고 다시 가져오세요.' };
  return { ok: true, hold: holdView(h), item: v.item };
}
/** 가져오기 한 번의 키볼트 쪽 쓰기 — 만료일 · 메모 · 대기 · 이력을 한 트랜잭션으로. holds — {place, info, item}[] · refs — 이 가져오기가 다루는 대상 전부(앞 대기에서 뺀다) · record — {file, total, kinds, counts}. */
export function putImport({ metas: list = [], holds: put = [], refs = [], record }, { by = '', now = Date.now(), live = null } = {}) {
  const no = kvWriteIssue({ secret: true, now }); if (no) return no;
  const m = metaPlan(list, { by, now, live }); if (!m.ok) return m; const id = `im_${crypto.randomBytes(6).toString('hex')}`; const late = [...holds.values()].filter((h) => h.until <= now); const old = late.map((h) => h.id); const took = new Set(refs); const cut = []; const gone = [];
  if (took.size) for (const h of holds.values()) { if (h.until <= now) continue; const info = parse(h.info); if (!Array.isArray(info?.refs)) continue; const left = keepIn(info, (x) => !took.has(x)); if (left.refs.length === info.refs.length) continue; if (left.refs.length) cut.push([h.id, JSON.stringify(left)]); else { gone.push(h); old.push(h.id); } }
  const room = holdRoom({ places: put.map((x) => x.place), refs, now }); if (put.length > room) return { ok: false, status: 409, code: 'too-many', reason: HOLDS_FULL(put.length, room) };
  let rows; try { rows = put.map((x) => ({ id: `hd_${crypto.randomBytes(6).toString('hex')}`, place: x.place, info: JSON.stringify(x.info), sealed: assertSealed(sealAlways(JSON.stringify({ place: x.place, item: x.item }))), importId: id, createdAt: now, createdBy: t(by, 64), until: now + HOLD_MS })); } catch (e) { return { ok: false, status: 503, code: 'seal-failed', reason: `${failOf(e).reason} 저장하지 않았습니다.` }; }
  const log = [...m.log, ...gone.map((h) => ({ target: h.place, event: 'hold-removed', by, detail: '새로 가져온 것으로 갈아 끼움' })), ...late.map((h) => ({ target: h.place, event: 'hold-expired', by: '', detail: '' })), ...rows.map((x) => { const h = holdView(x); return { target: x.place, event: 'hold-added', by, detail: h.scope === 'many' ? `${h.corpName} · ${h.kindName} · ${holdName(h)}` : '' }; }), { target: `import:${id}`, event: 'imported', by, detail: `${record.total}행` }];
  const w = write(now, log, (db) => {
    m.put(db); addExpired(db, late); for (const x of old) db.run('DELETE FROM kv_hold WHERE id = ?', x); for (const [x, info] of cut) db.run('UPDATE kv_hold SET info = ? WHERE id = ?', info, x); for (const x of rows) insHold(db, x);   /* 같은 자리의 옛 줄은 place UNIQUE 라 이 INSERT OR REPLACE 가 지운다 */
    db.run('INSERT INTO kv_import (id, ts, by, file, total, kinds, counts) VALUES (?, ?, ?, ?, ?, ?, ?)', id, now, t(by, 64), t(record.file, 200), record.total, JSON.stringify(record.kinds), JSON.stringify(record.counts));
    db.run('DELETE FROM kv_import WHERE id NOT IN (SELECT id FROM kv_import ORDER BY ts DESC, id DESC LIMIT ?)', MAX_IMPORTS);
  }, { secret: true });
  return w.ok ? { ok: true, id, holds: rows.map((x) => x.id) } : w;
}
/** 이력의 ‘접속 시험을 기다린 계정’ 수를 고친다 — 한 번에 적을 때는 바로 저장될 것까지 센 수다(붙을 서버가 없는지는 저장해 봐야 안다). 못 고치면 수가 클 뿐이라 가져오기를 실패로 만들지 않는다. */
export function noteImportHeld(id, held, { now = Date.now() } = {}) {
  return write(now, [], (db) => { const r = db.get('SELECT counts FROM kv_import WHERE id = ?', t(id, 32)); if (r) db.run('UPDATE kv_import SET counts = ? WHERE id = ?', JSON.stringify({ ...(parse(r.counts) || {}), held }), t(id, 32)); });
}
/** 대기의 내용을 바꾼다(계정은 저장됐고 승인만 남았다 — 비밀을 버린다). 시한은 그대로. */
export function rewriteHold(id, item, { by = '', now = Date.now() } = {}) {
  const no = kvWriteIssue({ secret: true, now }); if (no) return no; const h = holds.get(t(id, 32)); if (!h) return { ok: false, status: 404, code: 'not-found', reason: '대기 중인 계정을 찾을 수 없습니다.' }; void by;
  let sealed; try { sealed = assertSealed(sealAlways(JSON.stringify({ place: h.place, item }))); } catch (e) { return { ok: false, status: 503, code: 'seal-failed', reason: `${failOf(e).reason} 저장하지 않았습니다.` }; }
  return write(now, [], (db) => db.run('UPDATE kv_hold SET sealed = ?, info = ? WHERE id = ?', sealed, JSON.stringify({ ...(parse(h.info) || {}), saved: true }), h.id), { secret: true });
}
/** 여러 대상을 묶은 대기를 저장한 줄 — 모두 저장했으면 ''(변경 이력은 ‘됨’). 화면은 이 글을 그대로 결과 칸에 적는다(kindsView.js part). */
const partText = (n, moved, kept) => (moved || kept ? [`대상 ${n}대 저장`, moved ? `${moved}대는 바뀌거나 없어져 넣지 않음` : '', kept ? `${kept}대는 기다림` : ''].filter(Boolean).join(' · ') : '');
/** 대기에 이 대상들만 남긴다(나머지는 저장이 끝났다 · moved — 그 가운데 그 사이 바뀌어 넣지 않은 수) — 값은 봉인된 그대로. 목록을 받지 못한 대상을 버리지 않게(저장과 한 덩어리로 부른다). */
export function keepHold(id, refs, { by = '', why = '', on = '', moved = 0, now = Date.now() } = {}) {
  const no = kvWriteIssue({ now }); if (no) return no; const h = holds.get(t(id, 32)); const info = h ? parse(h.info) : null; if (!Array.isArray(info?.refs)) return { ok: false, status: 404, code: 'not-found', reason: '대기 중인 계정을 찾을 수 없습니다.' };
  const has = new Set(refs); const next = keepIn(info, (x) => has.has(x));
  return write(now, [{ target: h.place, event: 'hold-applied', by, detail: partText(info.refs.length - next.refs.length - moved, moved, next.refs.length) }], (db) => db.run('UPDATE kv_hold SET info = ?, tried_at = ?, tried_on = ?, why = ? WHERE id = ?', JSON.stringify(next), now, t(on, 128), t(why, 300), h.id));
}
/** 대기를 지운다(저장이 끝났거나 · 사람이 지웠거나). event — 이력에 적을 까닭. */
export function dropHolds(ids, { by = '', now = Date.now(), event = 'hold-removed', saved = 0, moved = 0 } = {}) {
  const no = kvWriteIssue({ now }); if (no) return no; const xs = ids.map((id) => holds.get(t(id, 32))).filter(Boolean); if (!xs.length) return { ok: true, n: 0 };
  const w = write(now, xs.map((h) => ({ target: h.place, event, by, detail: partText(saved, moved, 0) })), (db) => { if (event === 'hold-expired') addExpired(db, xs); for (const h of xs) db.run('DELETE FROM kv_hold WHERE id = ?', h.id); }); return w.ok ? { ok: true, n: xs.length } : w;
}
/** 시한이 지난 대기를 지운다 — 쓰이지 않는 비밀번호를 남기지 않는다. 지울 것이 없으면 저장소에 손대지 않는다. */
export function purgeHolds({ now = Date.now() } = {}) { sync(now); const xs = [...holds.values()].filter((h) => h.until <= now).map((h) => h.id); return xs.length ? dropHolds(xs, { now, event: 'hold-expired' }) : { ok: true, n: 0 }; }
let _purge = null; let _purgeWhy = '';
/** 한 시간마다 시한이 지난 대기를 지운다(화면을 아무도 열지 않아도) — 지울 것이 없으면 파일에 손대지 않는다. 못 지우면 같은 말은 한 번만 남기고 다음 틱에 다시 해 본다. */
export function startHoldPurge({ everyMs = 3_600_000 } = {}) {
  if (_purge) return; _purge = setInterval(() => { let why = ''; try { const r = purgeHolds(); if (r.ok && r.n) console.log(`[키볼트] 시한이 지난 접속 시험 대기 ${r.n}건을 지웠습니다.`); if (!r.ok) why = String(r.reason || r.code || '').slice(0, 160); } catch (e) { why = String(e?.code || e?.name || 'Error').slice(0, 60); } if (why && why !== _purgeWhy) console.warn(`[키볼트] 시한이 지난 접속 시험 대기를 지우지 못했습니다: ${why}`); _purgeWhy = why; }, everyMs); _purge.unref?.();
}
export function _stopHoldPurgeForTest() { clearInterval(_purge); _purge = null; _purgeWhy = ''; }
/** 한 대에 붙어 보지 못한 까닭을 적는다(값 없음). 닿지 않은 것은 다시 해 볼 수 있고, 거부된 것(rejected)은 다시 보내지 않는다 — 지우고 고친 파일로 다시 가져온다. */
export function noteHold(id, { on = '', why = '', rejected = false, now = Date.now() } = {}) { sync(now); const h = holds.get(t(id, 32)); return h ? write(now, [], (db) => db.run('UPDATE kv_hold SET tried_at = ?, tried_on = ?, why = ?, rejected = ? WHERE id = ?', now, t(on, 128), t(why, 300), rejected ? 1 : 0, h.id)) : { ok: false, status: 404, code: 'not-found' }; }
/** 가져오기 이력 — 최근 것부터. expired — 기다리다 기한이 지나 지운 수(대상 수). 못 읽으면 null. */
export function listImports({ limit = 100 } = {}) {
  const mode = sync(); if (mode === 'off' || mode === 'absent') return []; const o = openVaultDb(); if (!o.ok) return null;
  try { return o.db.all('SELECT * FROM kv_import ORDER BY ts DESC, id DESC LIMIT ?', Math.max(1, Math.min(MAX_IMPORTS, limit))).map((r) => { const { expired = 0, ...counts } = parse(r.counts) || {}; return { id: r.id, at: r.ts, by: r.by, file: r.file, total: r.total, kinds: parse(r.kinds) || [], counts, expired: Number(expired) || 0 }; }); } catch (e) { if (isCorruptError(e)) dropVaultDb(); return null; }
}

/**
 * 계정 단위 정지의 **사본** — 판정은 sshaccess/state.js(ssh-access-state.json) 하나이고, 여기는 그 파일에서 정지 칸이 통째로 없어졌을 때만 읽힌다: 앞 판(3.123 까지)은 구분 계정의 정지 칸을 몰라
 *   한 번 저장하면 버린다 — 되돌렸다 다시 올린 포탈이 거부된 비밀번호를 또 보냈다(재현). 못 적어도 정지는 걸린다(원본은 그 파일).
 */
registerKvStopStore({
  save(id, rec) {
    try { if (sync() !== 'on' || fail || policyMode() === 'plain') return; const a = accts.get(id); if (!a) return; const o = openVaultDb(); if (!o.ok || o.gen !== gen) return;
      o.db.tx(() => o.db.run('UPDATE kv_acct SET stop = ? WHERE id = ?', rec ? JSON.stringify(rec) : null, id), { wait: false }); a.stop = rec || null; } catch { /* 사본이다 */ }
  },
  /** 적어 둔 정지 전부. 저장소를 못 읽으면 null(모름 — 나중에 다시 묻는다). */
  load() { return sync() === 'unreadable' ? null : [...accts.values()].filter((a) => a.stop).map((a) => [a.id, a.stop]); },
});

/** 지운 기록이 남은 구분 전체 계정의 id — ‘지웠다’ 고 말하는 근거는 이것뿐이다. 저장소에 없다는 것만으로는 잃은 것(새로 만든 저장소 · 옛 사본으로 되돌림)과 구별하지 못한다. 못 읽으면 빈 집합. */
export function removedAccts() {
  if (sync() !== 'on') return new Set(); const o = openVaultDb(); if (!o.ok) return new Set();
  try { return new Set(o.db.all("SELECT detail FROM kv_log WHERE event = 'acct-removed'").map((r) => String(r.detail))); } catch (e) { if (isCorruptError(e)) dropVaultDb(); return new Set(); }
}
/** 변경 이력(값 없음) — 최근 것부터. file — 가져온 파일의 이름(그 사건의 것만). own(대상 전용 — hist)과 구분 · 구분 계정(kv_log)을 시각으로 합친다. 못 읽으면 null. */
export function vaultHistory({ limit = 200 } = {}) {
  const mode = sync(); if (mode === 'off' || mode === 'absent') return [];
  const o = openVaultDb(); if (!o.ok) return null;
  const n = Math.max(1, Math.min(1000, limit));
  try {
    const a = o.db.all(`SELECT ts, target, event, ${o.db.histBy ? 'by' : "'' AS by"} FROM hist ORDER BY id DESC LIMIT ?`, n).map((r) => ({ ...r, detail: '' }));
    const b = o.db.all("SELECT l.ts, l.target, l.event, l.by, l.detail, i.file FROM kv_log l LEFT JOIN kv_import i ON l.event = 'imported' AND l.target = 'import:' || i.id ORDER BY l.id DESC LIMIT ?", n).map(({ file, ...r }) => (file ? { ...r, file } : r));
    return [...a, ...b].sort((x, y) => y.ts - x.ts).slice(0, n);
  } catch (e) { if (isCorruptError(e)) dropVaultDb(); return null; }
}

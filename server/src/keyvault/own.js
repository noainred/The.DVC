/**
 * keyvault/own.js — **대상 전용 계정의 비밀 값**(설계 docs/design/key-vault/README.md §4 · D2 · D9 · D10 · D13). 구분마다 하나씩 만든다(`createOwnVault({ prefix })`).
 *
 * 등록부(베어메탈이면 bmstor/registry.js)는 주소 · 포트 · 계정 이름을 그대로 갖고, **비밀 값만** 여기서 받아 간다.
 *
 * 두 곳에 같은 값을 두는 기간(2026-12-22 재컨펌 — 옛 칸은 사용자가 확인한 뒤의 릴리스에서 지운다):
 *   · 쓰기는 한 번에 — `BEGIN IMMEDIATE → 달라진 줄만 봉인해 적용 → 등록부 파일 쓰기 → COMMIT`. 어느 쪽이 실패해도 둘 다 예전 값이다.
 *   · 읽기는 **여기서만**(D9 ‘옛 칸은 읽지 않음’). 저장소를 못 읽으면 옛 칸으로 넘어가지 않고 붙지 않는다(§4 ‘바꾸지 않는 규칙’).
 *   · 열 때마다 등록부와 맞춘다 — 다르면(백업 복원 · 이전 판에서 바꿈 · 커밋 직전에 꺼짐) **등록부 값을 다시 받는다**(등록부 파일이 백업 · 되돌리기의 원본이므로).
 *     등록부의 봉인을 열지 못한 값(password === null)은 ‘지워짐’ 이 아니다 — 여기 값을 그대로 두고, 여기 값이 열리면 등록부 쪽을 고친다(heal).
 *
 * 상태: 'off'(저장 방식이 평문 — 지금 방식 그대로 · D10) · 'on' · 'unreadable'(파일은 있는데 못 엶 — 접속하지 않는다).
 *   'on' 이면서 pending — 값은 메모리에 있고 디스크에 아직 못 옮겼다(디스크 가득 · SQLite 없음). 수집은 이어지고 1분마다 · 다음 저장 때 다시 옮긴다.
 *
 * ⚠ 비밀은 이 모듈의 메모리 · 등록부 메모리에만 있다. status · hist · 콘솔 · 감사에는 값도 지문도 없다.
 */
import { secretsPolicyCached } from '../security/secretVault.js';
import { sealAlways, openStrict, assertSealed, keyReady } from '../pwrotate/vault.js';
import { inRetryWindow } from '../util/jsonFileRead.js';
import { logAudit } from '../audit.js';
import { openVaultDb, dbFileState, HIST_MAX } from './db.js';

/** 서로 다른 salt(= 봉인한 프로세스 수)가 이보다 많으면 한 번에 다시 봉인한다 — 열 때 salt 마다 scrypt 약 0.1초(동기). users.json 의 RECORD_SALT_CAP 과 같은 규칙. */
export const SALT_CAP = 4;
const RETRY_MS = 60_000;
/** 접속하지 않는 이유(비밀 아님) — 문구는 bmusage/onboard/refs.js AUTH_ERROR 한 곳. */
export const ISSUE = Object.freeze({ store: 'vault-unreadable', value: 'vault-value-lost' });

/** 비밀을 저장하지 못했다 — 라우트는 503 으로 답한다. 문구에 값이 없다. */
export class KeyvaultError extends Error {
  constructor(code, message) { super(message); this.code = code; this.status = 503; }
}

const isStr = (v) => typeof v === 'string' && v !== '';
const KEY_CHECK_TEXT = 'keyvault-key-check-v1';
/** 다시 만드는 길(화면 · 서버 로그 공용 문구) — 두 곳에 같은 값을 두는 기간에는 등록부가 원본이라 저장소를 치우면 다시 만들어진다. */
export const REBUILD_GUIDE = '계속 읽지 못하면 keyvault.db 파일을 다른 곳으로 옮기세요 — 1분 안에 등록부의 값으로 저장소를 다시 만듭니다.';
const saltOf = (sealed) => String(sealed).split('$', 5)[4] || '';

export function createOwnVault({ prefix, what = '계정' }) {
  let mode = 'off';
  let issue = null;            // unreadable 의 { code, reason }
  let mem = new Map();         // 등록부 id → { value: string|null, src, movedAt, changedAt }
  let pending = null;          // { code, reason } — 메모리에는 있고 디스크에는 아직 없음
  let base = null;             // unreadable 동안의 등록부 비밀번호(저장이 비밀을 바꾸는지 가른다)
  let otherKey = false;        // 저장소를 만들 때의 암호화 키와 지금 키가 다르고, 풀지 못한 값이 남아 있다 — 새 값을 섞지 않는다(ledger.keyCheck 와 같은 규칙)
  let tryAt = 0; let last = null;
  const T = (id) => prefix + id;

  function want() {
    let pol = null;
    try { pol = secretsPolicyCached(); } catch { pol = null; }
    if (pol?.mode === 'plain') return 'off';
    if (pol?.mode === 'encrypted') return 'on';
    // 정책을 못 읽음(잠금) — 새로 만들지 않는다. 이미 쓰던 저장소는 그대로 읽는다(열쇠가 있으면 열린다 · 새 값 봉인은 sealAlways 가 거절).
    return mode !== 'off' || dbFileState() === 'present' ? 'read' : 'off';
  }
  function off() { mode = 'off'; issue = null; mem = new Map(); pending = null; base = null; otherKey = false; tryAt = 0; last = null; }
  const snapshot = (items) => new Map(items.map((s) => [String(s.id), s.password]));

  function readRows(db) {
    const rows = new Map();
    for (const r of db.all('SELECT target, sealed, src, moved_at, changed_at FROM own_cred WHERE target >= ? AND target < ?', prefix, `${prefix}\uffff`)) {
      const o = openStrict(r.sealed);
      rows.set(String(r.target).slice(prefix.length), { value: o.ok ? o.value : null, sealed: r.sealed, src: r.src, movedAt: r.moved_at ?? null, changedAt: r.changed_at ?? null });
    }
    return rows;
  }
  function note(db, id, event, now) { db.run('INSERT INTO hist (ts, target, event) VALUES (?, ?, ?)', now, T(id), event); }
  function applyPlan(db, plan, now) {
    for (const p of plan.set) {
      db.run('INSERT INTO own_cred (target, sealed, src, moved_at, changed_at, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(target) DO UPDATE SET sealed = excluded.sealed, src = excluded.src, moved_at = excluded.moved_at, changed_at = excluded.changed_at, updated_at = excluded.updated_at',
        T(p.id), assertSealed(p.sealed), p.rec.src, p.rec.movedAt, p.rec.changedAt, now);
      if (p.event) note(db, p.id, p.event, now);
    }
    for (const p of plan.del) { db.run('DELETE FROM own_cred WHERE target = ?', T(p.id)); note(db, p.id, p.event, now); }
    if (plan.set.length || plan.del.length) db.run('DELETE FROM hist WHERE id <= (SELECT MAX(id) FROM hist) - ?', HIST_MAX);
  }
  /** 봉인은 쓰기 전에 전부 — 하나라도 못 하면 아무것도 쓰지 않는다(던진다 · 문구에 값이 없다). */
  function sealPlan(plan) {
    try { for (const p of plan.set) p.sealed = sealAlways(p.rec.value); } catch (e) {
      // 켜진 채로 정책을 못 읽게 된 상태(잠금) — ‘암호화가 아님’ 이 아니라 ‘저장 방식을 모름’ 이라고 말한다(다른 저장 경로와 같은 code)
      if (want() !== 'on') throw refusalError();
      throw new KeyvaultError(String(e?.code || 'seal-failed').slice(0, 40), `${failOf(e).reason} 저장하지 않았습니다.`);
    }
    return plan;
  }
  /**
   * 지금 새 비밀번호를 저장할 수 없는 이유(없으면 null) — 라우트가 **OTP 를 쓰기 전에** 묻고, 저장(commit · sealPlan)이 같은 판정으로 던진다.
   * @returns {{status:503, code:string, reason:string}|null}
   */
  function writeRefusal() {
    if (mode === 'off') return null;
    if (mode === 'unreadable') return { status: 503, code: 'keyvault-unreadable', reason: `${issue?.reason || '키볼트 저장소를 읽지 못했습니다.'} 비밀번호를 저장하지 않았습니다.` };
    if (want() !== 'on') return { status: 503, code: 'SECRETS_POLICY_UNAVAILABLE', reason: '자격증명 저장 방식(secrets-policy.json)을 읽지 못해 비밀번호를 저장하지 않았습니다 — 설정 › 보안 › 자격증명 저장 방식에서 다시 저장하세요.' };
    if (otherKey) return { status: 503, code: 'key-changed', reason: '암호화 키가 저장된 비밀번호를 만들 때의 키와 다릅니다 — 두 키의 값이 섞이지 않게 새 비밀번호를 저장하지 않았습니다. 원래 키(secrets-key 또는 SECRETS_KEY)를 되돌리고 재시작하거나, 키를 정말 잃었으면 SECRETS_KEY_LOST=true 로 재시작하세요.' };
    return null;
  }
  const refusalError = () => { const r = writeRefusal(); return new KeyvaultError(r?.code || 'keyvault-write-failed', r?.reason || '키볼트에 저장하지 못했습니다.'); };
  /** 저장소를 만들 때의 키인가 — 확인 값(고정 글자의 봉인)이 열리는지 본다. 없으면(처음) 참. */
  function keySame(db) { const v = db.get('SELECT v FROM meta WHERE k = ?', 'keyCheck')?.v; if (!v) return true; const o = openStrict(v); return o.ok && o.value === KEY_CHECK_TEXT; }
  const writeKeyCheck = (db) => db.run('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)', 'keyCheck', assertSealed(sealAlways(KEY_CHECK_TEXT)));

  /**
   * 등록부와 맞추기(순수 — DB 를 쓰지 않는다). 등록부 값이 있으면 그것이 이긴다 · 못 연 값(null)은 여기 값을 지킨다.
   * @returns {{mem:Map, plan:{set:object[], del:object[]}, heal:Array<{id:string, value:string}>, n:object}}
   */
  function reconcile(items, rows, { now, first, keepOrphans }) {
    const m = new Map(); const plan = { set: [], del: [] }; const heal = [];
    const n = { moved: 0, resynced: 0, lost: 0, cleared: 0 };
    const seen = new Set();
    for (const s of items) {
      const id = String(s.id); seen.add(id);
      const row = rows.get(id); const v = s.password;
      if (isStr(v)) {
        if (row && row.value === v) { m.set(id, { value: v, src: row.src, movedAt: row.movedAt, changedAt: row.changedAt }); continue; }
        // 새로 받음: 언제 정한 값인지는 등록부가 모른다(값 나이 ‘모름’ — changedAt null · 옮긴 때만 적는다).
        const rec = { value: v, src: row ? 'resync' : 'moved', movedAt: now, changedAt: null };
        m.set(id, rec); plan.set.push({ id, rec, event: row ? 'resynced' : 'moved' });
        if (row) n.resynced += 1; else n.moved += 1;
      } else if (v === null) {
        if (row && row.value !== null) { m.set(id, { value: row.value, src: row.src, movedAt: row.movedAt, changedAt: row.changedAt }); heal.push({ id, value: row.value }); }
        else { m.set(id, { value: null, src: row?.src || 'moved', movedAt: row?.movedAt ?? null, changedAt: row?.changedAt ?? null }); n.lost += 1; }
      } else if (row) { plan.del.push({ id, event: 'cleared' }); n.cleared += 1; }
    }
    if (!keepOrphans) for (const id of rows.keys()) if (!seen.has(id)) plan.del.push({ id, event: 'removed' });
    // 봉인한 프로세스가 쌓였으면 열린 줄 전부를 지금 세션 키로 다시 봉인한다(값 · 기록은 그대로 — 이력에 적지 않는다)
    if (!first && new Set([...rows.values()].map((r) => saltOf(r.sealed))).size > SALT_CAP) {
      const have = new Set(plan.set.map((p) => p.id));
      for (const [id, rec] of m) if (rec.value !== null && rows.has(id) && !have.has(id)) plan.set.push({ id, rec, event: '' });
    }
    return { mem: m, plan, heal, n };
  }

  /** 메모리 전부와 디스크를 맞춘다(pending 해소 · 저장 때). 던지면 아무것도 바뀌지 않는다. */
  function fullPlan(db, wantMem) {
    const rows = readRows(db); const plan = { set: [], del: [] };
    for (const [id, rec] of wantMem) if (rec.value !== null && rows.get(id)?.value !== rec.value) plan.set.push({ id, rec, event: rows.has(id) ? 'changed' : 'moved' });
    for (const id of rows.keys()) if (!wantMem.has(id)) plan.del.push({ id, event: 'removed' });
    return plan;
  }
  const failOf = (e) => ({ code: String(e?.code || 'write-failed').slice(0, 40), reason: e instanceof KeyvaultError || String(e?.code || '').startsWith('PW_') ? String(e.message).slice(0, 200) : '키볼트 저장소에 쓰지 못했습니다(디스크 여유 · 폴더 권한 · 잠금을 확인하세요).' });

  function markFirst(db, n, now) {
    if (!db.get('SELECT v FROM meta WHERE k = ?', 'keyCheck')) writeKeyCheck(db);
    if (db.get('SELECT v FROM meta WHERE k = ?', `${prefix}first`)) return;
    db.run('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)', `${prefix}first`, JSON.stringify({ at: now, moved: n.moved, lost: n.lost }));
  }

  /** 다시 옮기기(pending) — 1분에 한 번. 실패는 사유만 갱신한다. */
  function flush(now) {
    if (!pending || inRetryWindow(now, tryAt + RETRY_MS, RETRY_MS)) return;
    tryAt = now;
    const o = openVaultDb({ create: want() === 'on', now });
    if (!o.ok) { pending = { code: o.code, reason: o.reason }; return; }
    try {
      const plan = sealPlan(fullPlan(o.db, mem));
      o.db.tx(() => { applyPlan(o.db, plan, now); markFirst(o.db, { moved: plan.set.length, lost: lostCount() }, now); });
      pending = null; last = { at: now, moved: plan.set.length, resynced: 0, lost: lostCount(), cleared: plan.del.length };
      console.log(`[keyvault] ${what}: 미뤄 둔 ${plan.set.length}건을 저장소로 옮겼습니다`);
    } catch (e) { pending = failOf(e); }
  }
  const lostCount = () => { let c = 0; for (const r of mem.values()) if (r.value === null) c += 1; return c; };

  /**
   * 등록부를 읽을 때마다 부른다(이미 맞춘 뒤에는 싸다 — 메모리만 본다).
   * @param {Array<{id:string, password:string|null}>} items 등록부 메모리(비밀 포함) · keepOrphans — 등록부 파일이 없거나 손상됐다(여기 값을 지우지 않는다)
   * @returns {{mode:string, heal:Array<{id:string, value:string}>}}
   */
  function ensure(items, { keepOrphans = false, now = Date.now() } = {}) {
    const w = want();
    if (w === 'off') { if (mode !== 'off') off(); return { mode: 'off', heal: [] }; }
    if (mode === 'on') { if (pending) flush(now); return { mode, heal: [] }; }
    if (mode === 'unreadable' && inRetryWindow(now, tryAt + RETRY_MS, RETRY_MS)) return { mode, heal: [] };
    tryAt = now;
    const unreadable = (code, reason) => {
      if (mode !== 'unreadable') { base = snapshot(items); console.warn(`[keyvault] ${what}: 저장소를 읽지 못해 여기 든 비밀번호로는 접속하지 않습니다(${code})`); }
      mode = 'unreadable'; issue = { code, reason }; mem = new Map(); pending = null;
      return { mode, heal: [] };
    };
    const o = openVaultDb({ create: w === 'on', now });
    if (!o.ok && o.state === 'unreadable') return unreadable(o.code, o.reason);
    let rows = new Map(); let first = true; let sameKey = true;
    if (o.ok) {
      try { rows = readRows(o.db); first = !o.db.get('SELECT v FROM meta WHERE k = ?', `${prefix}first`); sameKey = keySame(o.db); }
      catch { return unreadable('read-failed', '키볼트 저장소(keyvault.db)를 읽지 못했습니다(손상 · 디스크 오류).'); }
    }
    const r = reconcile(items, rows, { now, first, keepOrphans });
    mem = r.mem; mode = 'on'; issue = null; base = null; pending = null;
    // 키가 바뀌었는데 등록부 값은 전부 열린다 = 지금 키가 이 설치의 키다(저장소만 다른 때의 것) → 지금 키로 다시 쓴다. 풀지 못한 값이 남아 있으면 섞지 않는다(키 분실을 확정했으면 연다).
    otherKey = !sameKey && r.n.lost > 0 && process.env.SECRETS_KEY_LOST !== 'true';
    const reKey = !sameKey && !otherKey && w === 'on';
    if (!o.ok) pending = { code: o.code, reason: o.reason };
    else if (otherKey) r.plan.set = [];   // 등록부의 열린 값은 메모리에 있다(접속은 된다) — 저장소에는 원래 키가 돌아온 뒤에 쓴다
    else if (first || reKey || r.plan.set.length || r.plan.del.length) {
      try {
        if (first && r.plan.set.length) { const k = keyReady(); if (!k.ok) throw new KeyvaultError(k.code, k.reason); }   // 처음 옮길 때: 열쇠가 재시작 뒤에도 남는가
        sealPlan(r.plan);
        o.db.tx(() => { applyPlan(o.db, r.plan, now); if (reKey) writeKeyCheck(o.db); if (w === 'on') markFirst(o.db, r.n, now); });
      } catch (e) { pending = failOf(e); }
    }
    last = { at: now, ...r.n };
    if (r.n.moved || r.n.resynced || r.n.lost || r.n.cleared) report(first, r.n);
    return { mode, heal: r.heal };
  }
  function report(first, n) {
    const text = [n.moved ? `옮김 ${n.moved}` : '', n.resynced ? `등록부 값을 다시 받음 ${n.resynced}` : '', n.cleared ? `등록부에서 지워져 함께 지움 ${n.cleared}` : '', n.lost ? `암호를 풀지 못함 ${n.lost}` : ''].filter(Boolean).join(' · ');
    console.log(`[keyvault] ${what}: ${text}${pending ? ' (저장소에는 아직 쓰지 못함 — 다시 시도합니다)' : ''}`);
    try { logAudit({ user: 'system', action: first ? '키볼트로 계정 이전' : '키볼트 · 등록부 맞춤', target: what, detail: `${text}${pending ? ' · 저장소에는 아직 쓰지 못함' : ''}` }); } catch { /* 기록 실패는 결과를 바꾸지 않는다 */ }
  }

  /**
   * 등록부 저장 한 번 — 비밀이 달라진 줄만 저장소에 쓰고, **같은 트랜잭션 안에서** 등록부 파일을 쓴다.
   * @param {Array<{id:string, password:string|null}>} items 저장할 등록부 메모리
   * @param {{write:()=>void, keep:()=>(()=>void)}} file keep 은 지금 파일의 바이트를 잡아 두고 되돌리는 함수를 준다(커밋이 실패하면 부른다)
   */
  function commit(items, { write, keep }, { now = Date.now() } = {}) {
    if (mode === 'off') { write(); return; }
    if (mode === 'unreadable') {
      const nextBase = snapshot(items);
      // 비밀이 바뀌지 않는 저장(이름 · 주기 · 삭제)은 막지 않는다 — 다시 열리면 등록부와 맞춘다. 비밀이 바뀌면 거절한다(저장했는데 못 붙는 상태를 만들지 않게).
      for (const [id, v] of nextBase) if (isStr(v) && (base?.get(id) ?? '') !== v) throw refusalError();
      write(); base = nextBase; return;
    }
    const next = new Map(mem); const plan = { set: [], del: [] };
    const seen = new Set();
    for (const s of items) {
      const id = String(s.id); seen.add(id); const v = s.password; const cur = mem.get(id);
      if (isStr(v)) {
        if (cur && cur.value === v) continue;
        const rec = { value: v, src: 'set', movedAt: cur?.movedAt ?? null, changedAt: now };
        next.set(id, rec); plan.set.push({ id, rec, event: cur ? 'changed' : 'set' });
      } else if (v !== null && cur) { next.delete(id); plan.del.push({ id, event: 'cleared' }); }
    }
    for (const id of mem.keys()) if (!seen.has(id)) { next.delete(id); plan.del.push({ id, event: 'removed' }); }
    if (!plan.set.length && !plan.del.length) { write(); return; }   // 비밀이 달라지지 않는 저장(이름 · 주기) — 저장소를 건드리지 않는다(미뤄 둔 것은 flush 가 옮긴다)
    if (otherKey && plan.set.length) throw refusalError();
    sealPlan(plan);   // 못 봉인하면 여기서 던진다(아무것도 쓰지 않음)
    const o = openVaultDb({ create: true, now });
    if (!o.ok) {
      if (o.state === 'absent') { write(); mem = next; pending = { code: o.code, reason: o.reason }; return; }   // 아직 만든 적이 없다 — 지금 방식으로 저장하고 계속 다시 시도한다
      throw new KeyvaultError('keyvault-unreadable', `${o.reason} 저장하지 않았습니다.`);
    }
    const undo = keep();
    let wrote = false;
    const full = !!pending && plan.set.length > 0;   // 지우기만 하는 저장은 봉인이 필요 없다 — 미뤄 둔 것까지 함께 쓰려다 삭제가 막히지 않게
    const all = () => {
      const p = full ? sealPlan(fullPlan(o.db, next)) : plan;
      o.db.tx(() => { applyPlan(o.db, p, now); if (full) markFirst(o.db, { moved: p.set.length, lost: lostCount() }, now); write(); wrote = true; });
    };
    try { all(); } catch (e) {
      if (wrote) { try { undo(); } catch (e2) { console.error(`[keyvault] ${what}: 커밋 실패 뒤 등록부 파일을 되돌리지 못했습니다(${String(e2?.code || 'error').slice(0, 32)}) — 다음 기동에서 등록부 값으로 맞춥니다`); } throw new KeyvaultError('keyvault-write-failed', `${failOf(e).reason} 저장하지 않았습니다.`); }
      if (isSqliteError(e)) throw new KeyvaultError('keyvault-write-failed', `${failOf(e).reason} 저장하지 않았습니다.`);
      throw e;   // 등록부 파일 쓰기가 던진 것 — 예전과 같은 오류
    }
    mem = next; if (full) pending = null;
  }
  const isSqliteError = (e) => typeof e?.errcode === 'number' || String(e?.code || '') === 'ERR_SQLITE_ERROR';

  /**
   * 이 대상의 비밀 — 접속 직전에만 부른다. @returns {{value?:string, issue?:string}|null} null = 꺼짐(등록부 값을 쓴다)
   */
  function take(s) {
    if (mode === 'off') return null;
    const id = String(s.id);
    if (mode === 'unreadable') return isStr(s.password) || s.password === null ? { issue: ISSUE.store } : { value: '' };
    const r = mem.get(id);
    if (!r) return { value: '' };
    return r.value === null ? { issue: ISSUE.value } : { value: r.value };
  }

  /** 화면용 상태(비밀 없음). items 는 등록부 메모리 — 이름을 붙이는 것은 부르는 쪽. */
  function status(items) {
    if (mode === 'off') return { mode: 'off', targets: items.length };
    const lost = []; let held = 0;
    for (const s of items) { const t = take(s); if (t.issue) { lost.push(String(s.id)); held += 1; } else if (t.value) held += 1; }
    let firstMeta = null; let changes = null;
    if (mode === 'on') {
      const o = openVaultDb();
      if (o.ok) {
        try {
          const f = o.db.get('SELECT v FROM meta WHERE k = ?', `${prefix}first`); firstMeta = f?.v ? JSON.parse(f.v) : null;
          changes = o.db.get('SELECT COUNT(*) AS n FROM hist WHERE target >= ? AND target < ?', prefix, `${prefix}\uffff`)?.n ?? null;
        } catch { firstMeta = null; }
      }
    }
    return { mode, targets: items.length, held, lost, otherKey, pending: pending ? { ...pending } : null, issue: issue ? { ...issue } : null, first: firstMeta, last: last ? { ...last } : null, changes };
  }
  /** 값 나이 재료(비밀 없음) — { changedAt, movedAt, src } 또는 null. */
  function ageOf(id) { const r = mode === 'on' ? mem.get(String(id)) : null; return r ? { changedAt: r.changedAt, movedAt: r.movedAt, src: r.src } : null; }

  return { ensure, commit, take, status, ageOf, writeRefusal, modeNow: () => mode, _reset: off };
}

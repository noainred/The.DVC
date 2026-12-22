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
 *       단 **접속처(주소 · 포트 · 계정)가 같을 때만** — 값마다 접속처(`addr`)를 함께 적는다. 키 교체 전 백업을 복원하면 옛 주소의 서버에 지금 비밀번호가 붙어 나갔다(재현).
 *   · **지우기만 하는 저장**(서버 삭제 · 주소 바꿈)은 저장소에 쓰지 못해도 된다 — 등록부 파일이 원본이고 남은 줄은 다음 쓰기 · 기동이 지운다. 새 값을 넣는 저장만 거절한다.
 *
 * 상태: 'off'(저장 방식이 평문 — 지금 방식 그대로 · D10) · 'on' · 'unreadable'(파일은 있는데 못 엶 — 접속하지 않는다).
 *   'on' 이면서 pending — 값은 메모리에 있고 저장소 파일에는 못 썼다(디스크 가득 · 잠금 · 손상 · 파일을 옮김). 접속은 이어지고 1분마다 · 다음 저장 때 전부 다시 쓴다.
 *
 * ⚠ 비밀은 이 모듈의 메모리 · 등록부 메모리에만 있다. status · hist · 콘솔 · 감사에는 값도 지문도 없다.
 */
import { secretsPolicyCached, secretsKeyStatus } from '../security/secretVault.js';
import { sealAlways, openStrict, assertSealed, keyReady } from '../pwrotate/vault.js';
import { inRetryWindow } from '../util/jsonFileRead.js';
import { logAudit } from '../audit.js';
import { openVaultDb, dropVaultDb, vaultGen, isCorruptError, dbFileState, HIST_MAX } from './db.js';
import { isSqliteLockError } from '../util/sqliteOpen.js';

/** 서로 다른 salt(= 봉인한 프로세스 수)가 이보다 많으면 한 번에 다시 봉인한다 — 열 때 salt 마다 scrypt 약 0.1초(동기). users.json 의 RECORD_SALT_CAP 과 같은 규칙. */
export const SALT_CAP = 4;
const RETRY_MS = 60_000;
/** 저장소가 **잠겨** 쓰지 못한 뒤 이 시간 동안은 새 비밀번호 저장을 곧바로 거절한다 — 시도마다 3초(동기)를 기다려, 여러 대를 넣는 가져오기가 행 수 × 3초 포탈을 멈췄다(재현). */
const BLOCK_MS = 30_000;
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
/** 키를 정말 잃었다고 관리자가 확정했는가(secretVault 와 같은 환경변수 · 같은 뜻). */
const keyLostConfirmed = () => process.env.SECRETS_KEY_LOST === 'true';
const saltOf = (sealed) => String(sealed).split('$', 5)[4] || '';

/** @param {{prefix:string, what?:string, addrOf:(item:object)=>string}} o  addrOf — 접속처 토큰(주소 · 포트 · 계정 · bindRule.addrKey 같은 정규화) */
export function createOwnVault({ prefix, what = '계정', addrOf }) {
  let mode = 'off';
  let issue = null;            // unreadable 의 { code, reason }
  let mem = new Map();         // 등록부 id → { value: string|null, src, movedAt, changedAt, addr }
  let pending = null;          // { code, reason } — 메모리에는 있고 디스크에는 아직 없음
  let base = null;             // unreadable 동안의 등록부 비밀번호(저장이 비밀을 바꾸는지 가른다)
  let otherKey = false;        // 저장소를 만들 때의 암호화 키와 지금 키가 다르고, 풀지 못한 값이 남아 있다 — 새 값을 섞지 않는다(ledger.keyCheck 와 같은 규칙)
  let tryAt = 0; let last = null;
  let gen = 0;                 // 메모리와 맞춰 둔 저장소 파일의 번호(db.js) — 다르면(사람이 파일을 옮김 · 바꿈) 달라진 줄만 쓰지 않고 전부 다시 쓴다
  let failAt = 0;              // 저장소가 잠겨 쓰지 못한 때(BLOCK_MS) — 다른 실패는 곧바로 끝나므로 막지 않는다
  const T = (id) => prefix + id;

  function want() {
    let pol = null;
    try { pol = secretsPolicyCached(); } catch { pol = null; }
    if (pol?.mode === 'plain') return 'off';
    if (pol?.mode === 'encrypted') return 'on';
    // 정책을 못 읽음(잠금) — 새로 만들지 않는다. 이미 쓰던 저장소는 그대로 읽는다(열쇠가 있으면 열린다 · 새 값 봉인은 sealAlways 가 거절).
    return mode !== 'off' || dbFileState() === 'present' ? 'read' : 'off';
  }
  function off() { mode = 'off'; issue = null; mem = new Map(); pending = null; base = null; otherKey = false; tryAt = 0; last = null; gen = 0; failAt = 0; }
  const snapshot = (items) => new Map(items.map((s) => [String(s.id), s.password]));

  function readRows(db) {
    const rows = new Map();
    for (const r of db.all('SELECT target, sealed, src, moved_at, changed_at, addr FROM own_cred WHERE target >= ? AND target < ?', prefix, `${prefix}\uffff`)) {
      const o = openStrict(r.sealed);
      rows.set(String(r.target).slice(prefix.length), { value: o.ok ? o.value : null, sealed: r.sealed, src: r.src, movedAt: r.moved_at ?? null, changedAt: r.changed_at ?? null, addr: String(r.addr) });
    }
    return rows;
  }
  function note(db, id, event, now) { db.run('INSERT INTO hist (ts, target, event) VALUES (?, ?, ?)', now, T(id), event); }
  function applyPlan(db, plan, now) {
    for (const p of plan.set) {
      db.run('INSERT INTO own_cred (target, sealed, src, moved_at, changed_at, updated_at, addr) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(target) DO UPDATE SET sealed = excluded.sealed, src = excluded.src, moved_at = excluded.moved_at, changed_at = excluded.changed_at, updated_at = excluded.updated_at, addr = excluded.addr',
        T(p.id), assertSealed(p.sealed), p.rec.src, p.rec.movedAt, p.rec.changedAt, now, p.rec.addr);
      if (p.event) note(db, p.id, p.event, now);
    }
    for (const p of plan.del) { db.run('DELETE FROM own_cred WHERE target = ?', T(p.id)); note(db, p.id, p.event, now); }
    if (plan.set.length || plan.del.length) db.run('DELETE FROM hist WHERE id <= (SELECT MAX(id) FROM hist) - ?', HIST_MAX);
  }
  /** 봉인은 쓰기 전에 전부 — 하나라도 못 하면 아무것도 쓰지 않는다(던진다 · 문구에 값이 없다). */
  function sealPlan(plan) {
    if (plan.set.length) { const k = keyIssue(); if (k) throw refusalError(k); }   // 처음 옮길 때만이 아니라 다시 시도 · 저장 모두(재현 — 1분 뒤 다시 시도가 임시 키로 썼다)
    try { for (const p of plan.set) p.sealed = sealAlways(p.rec.value); } catch (e) {
      // 켜진 채로 정책을 못 읽게 된 상태(잠금) — ‘암호화가 아님’ 이 아니라 ‘저장 방식을 모름’ 이라고 말한다(다른 저장 경로와 같은 code)
      const r = want() !== 'on' ? writeRefusal() : null; if (r) throw refusalError(r);
      throw new KeyvaultError(String(e?.code || 'seal-failed').slice(0, 40), `${failOf(e).reason} 저장하지 않았습니다.`);
    }
    return plan;
  }
  /**
   * 지금 새 비밀번호를 저장할 수 없는 이유(없으면 null) — 라우트가 **OTP 를 쓰기 전에** 묻고, 저장(commit · sealPlan)이 같은 판정으로 던진다.
   * @returns {{status:503, code:string, reason:string}|null}
   */
  function writeRefusal(now = Date.now()) {
    if (mode === 'off') return null;
    if (mode === 'unreadable') return { status: 503, code: 'keyvault-unreadable', reason: `${issue?.reason || '키볼트 저장소를 읽지 못했습니다.'} 비밀번호를 저장하지 않았습니다.` };
    if (want() !== 'on') return { status: 503, code: 'SECRETS_POLICY_UNAVAILABLE', reason: '자격증명 저장 방식(secrets-policy.json)을 읽지 못해 비밀번호를 저장하지 않았습니다 — 설정 › 보안 › 자격증명 저장 방식에서 다시 저장하세요.' };
    if (otherKey) return { status: 503, code: 'key-changed', reason: '암호화 키가 저장된 비밀번호를 만들 때의 키와 다릅니다 — 두 키의 값이 섞이지 않게 새 비밀번호를 저장하지 않았습니다. 원래 키(secrets-key 또는 SECRETS_KEY)를 되돌리고 재시작하거나, 키를 정말 잃었으면 SECRETS_KEY_LOST=true 로 재시작하세요.' };
    const k = keyIssue(); if (k) return k;
    if (blocked(now)) return { status: 503, code: 'keyvault-write-failed', reason: `${pending.reason} 비밀번호를 저장하지 않았습니다 — 30초쯤 뒤에 다시 하세요.` };
    return null;
  }
  /** 열쇠가 재시작 뒤에도 남는가 — 메모리 임시 키로 봉인한 값은 재시작 뒤 열 수 없다(있던 값을 덮으면 영구 손실). 키를 못 읽는 것은 봉인이 스스로 던진다. */
  function keyIssue() {
    try { if (secretsKeyStatus().durable) return null; } catch { return null; }
    return { status: 503, code: 'key-ephemeral', reason: '암호화 키를 디스크에 저장하지 못해 메모리 임시 키로 동작 중입니다 — 이 상태로 저장한 비밀번호는 재시작 뒤 열 수 없어 저장하지 않았습니다(설정 폴더의 여유 · 권한을 확인하고 재시작하세요).' };
  }
  const blocked = (now) => !!pending && failAt > 0 && inRetryWindow(now, failAt + BLOCK_MS, BLOCK_MS);
  const refusalError = (r) => new KeyvaultError(r?.code || 'keyvault-write-failed', r?.reason || '키볼트에 저장하지 못했습니다.');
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
      const id = String(s.id); if (seen.has(id)) continue;   // 손으로 고친 등록부의 같은 id — 앞의 것만(뒤 서버는 take 가 접속처로 가른다)
      seen.add(id);
      const row = rows.get(id); const v = s.password; const addr = addrOf(s);
      if (isStr(v)) {
        if (row && row.value === v) {
          const rec = { value: v, src: row.src, movedAt: row.movedAt, changedAt: row.changedAt, addr }; m.set(id, rec);
          if (row.addr !== addr) plan.set.push({ id, rec, event: '' });
          continue;
        }
        // 새로 받음: 언제 정한 값인지는 등록부가 모른다(값 나이 ‘모름’ — changedAt null · 옮긴 때만 적는다).
        const rec = { value: v, src: row ? 'resync' : 'moved', movedAt: now, changedAt: null, addr };
        m.set(id, rec); plan.set.push({ id, rec, event: row ? 'resynced' : 'moved' });
        if (row) n.resynced += 1; else n.moved += 1;
      } else if (v === null) {
        const same = row && row.addr === addr;   // 다른 접속처에 정한 값은 이 서버의 비밀번호가 아니다
        if (same && row.value !== null) { m.set(id, { value: row.value, src: row.src, movedAt: row.movedAt, changedAt: row.changedAt, addr }); heal.push({ id, value: row.value }); }
        else { m.set(id, { value: null, src: row?.src || 'moved', movedAt: same ? row.movedAt : null, changedAt: same ? row.changedAt : null, addr }); n.lost += 1; }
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

  /**
   * 메모리 전부와 디스크를 맞춘다(미뤄 둔 것 · 파일이 바뀜). 저장소를 만들 때의 키가 다르고 못 푼 값이 있으면 지우기만 한다. 던지면 아무것도 바뀌지 않는다.
   * @returns {{set:object[], del:object[], reKey:boolean}}
   */
  function fullPlan(db, wantMem) {
    const rows = readRows(db); const same = keySame(db);
    otherKey = !same && lostCount(wantMem) > 0 && !keyLostConfirmed();
    const plan = { set: [], del: [], reKey: !same && !otherKey };
    if (!otherKey) for (const [id, rec] of wantMem) {
      const row = rows.get(id); if (rec.value === null || (row && row.value === rec.value && row.addr === rec.addr)) continue;
      plan.set.push({ id, rec, event: !row ? 'moved' : row.value === rec.value ? '' : 'changed' });
    }
    for (const id of rows.keys()) if (!wantMem.has(id)) plan.del.push({ id, event: 'removed' });
    return plan;
  }
  function failOf(e) {
    const code = String(e?.code || 'write-failed').slice(0, 40);
    if (e instanceof KeyvaultError || code.startsWith('PW_')) return { code, reason: String(e.message).slice(0, 300) };
    if (isCorruptError(e)) return { code: 'db-corrupt', reason: `키볼트 저장소(keyvault.db)가 손상돼 쓰지 못했습니다. ${REBUILD_GUIDE}` };
    if (isSqliteLockError(e)) return { code: 'locked', reason: '키볼트 저장소(keyvault.db)가 잠겨 있어 쓰지 못했습니다(다른 프로그램이 열고 있는지 확인하세요).' };
    return { code, reason: '키볼트 저장소에 쓰지 못했습니다(디스크 여유 · 폴더 권한을 확인하세요).' };
  }
  /** 저장소에 쓰지 못했다 — 화면이 알 수 있게 사유를 남기고 1분 뒤 전부 맞춘다. 손상이면 손잡이를 놓는다(파일을 옮기면 새로 만들게). */
  function noteFail(e, now) { if (isCorruptError(e)) dropVaultDb(); pending = failOf(e); failAt = pending.code === 'locked' ? now : 0; tryAt = now; }
  const lostCount = (m = mem) => { let c = 0; for (const r of m.values()) if (r.value === null) c += 1; return c; };

  function markFirst(db, n, now) {
    if (!db.get('SELECT v FROM meta WHERE k = ?', 'keyCheck')) writeKeyCheck(db);
    if (db.get('SELECT v FROM meta WHERE k = ?', `${prefix}first`)) return;
    db.run('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)', `${prefix}first`, JSON.stringify({ at: now, moved: n.moved, lost: n.lost }));
  }

  /** 다시 맞추기(pending) — 1분에 한 번. 실패는 사유만 갱신한다. */
  function flush(now) {
    if (!pending || inRetryWindow(now, tryAt + RETRY_MS, RETRY_MS)) return;
    tryAt = now;
    const o = openVaultDb({ create: want() === 'on', now });
    if (!o.ok) { pending = { code: o.code, reason: o.reason }; return; }
    try {
      const plan = sealPlan(fullPlan(o.db, mem));
      writePlan(o.db, plan, mem, now);
      settled(o.gen);
      if (plan.set.length || plan.del.length) { last = { at: now, moved: plan.set.length, resynced: 0, lost: lostCount(), cleared: plan.del.length }; console.log(`[keyvault] ${what}: 미뤄 둔 ${plan.set.length + plan.del.length}건을 저장소에 썼습니다`); }
    } catch (e) { noteFail(e, now); }
  }
  /** 전부 맞추기의 쓰기(한 트랜잭션) — extra 는 같은 트랜잭션 안에서 할 일(등록부 파일). */
  function writePlan(db, plan, forMem, now, extra = null) {
    db.tx(() => { applyPlan(db, plan, now); if (plan.reKey) writeKeyCheck(db); if (want() === 'on') markFirst(db, { moved: plan.set.length, lost: lostCount(forMem) }, now); extra?.(); });
  }
  function settled(g) { gen = g; pending = null; failAt = 0; }

  /**
   * 등록부를 읽을 때마다 부른다(이미 맞춘 뒤에는 싸다 — 메모리만 본다).
   * @param {Array<{id:string, password:string|null}>} items 등록부 메모리(비밀 포함) · keepOrphans — 등록부 파일이 없거나 손상됐다(여기 값을 지우지 않는다)
   * @returns {{mode:string, heal:Array<{id:string, value:string}>}}
   */
  function ensure(items, { keepOrphans = false, now = Date.now() } = {}) {
    const w = want();
    if (w === 'off') { if (mode !== 'off') off(); return { mode: 'off', heal: [] }; }
    if (mode === 'on') {
      if (!pending && gen && vaultGen() !== gen) { pending = { code: 'file-changed', reason: '키볼트 저장소 파일이 옮겨졌거나 바뀌어 전부 다시 씁니다.' }; tryAt = 0; }
      if (pending) flush(now);
      return { mode, heal: [] };
    }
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
      catch { dropVaultDb(); return unreadable('read-failed', '키볼트 저장소(keyvault.db)를 읽지 못했습니다(손상 · 디스크 오류).'); }   // 손잡이를 놓는다 — 쥐고 있으면 파일을 옮겨도 옛 파일을 계속 읽는다
    }
    const r = reconcile(items, rows, { now, first, keepOrphans });
    mem = r.mem; mode = 'on'; issue = null; base = null; pending = null; failAt = 0; gen = o.ok ? o.gen : 0;
    // 키가 바뀌었는데 등록부 값은 전부 열린다 = 지금 키가 이 설치의 키다(저장소만 다른 때의 것) → 지금 키로 다시 쓴다. 풀지 못한 값이 남아 있으면 섞지 않는다(키 분실을 확정했으면 연다).
    otherKey = !sameKey && r.n.lost > 0 && !keyLostConfirmed();
    const reKey = !sameKey && !otherKey && w === 'on';
    if (!o.ok) pending = { code: o.code, reason: o.reason };
    else if (otherKey) r.plan.set = [];   // 등록부의 열린 값은 메모리에 있다(접속은 된다) — 저장소에는 원래 키가 돌아온 뒤에 쓴다
    else if (first || reKey || r.plan.set.length || r.plan.del.length) {
      try {
        if (first && r.plan.set.length) { const k = keyReady(); if (!k.ok) throw new KeyvaultError(k.code, k.reason); }   // 처음 옮길 때: 열쇠가 재시작 뒤에도 남는가
        sealPlan(r.plan);
        o.db.tx(() => { applyPlan(o.db, r.plan, now); if (reKey) writeKeyCheck(o.db); if (w === 'on') markFirst(o.db, r.n, now); });
      } catch (e) { noteFail(e, now); }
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
      for (const [id, v] of nextBase) if (isStr(v) && (base?.get(id) ?? '') !== v) throw refusalError(writeRefusal(now));
      write(); base = nextBase; return;
    }
    const next = new Map(mem); const plan = { set: [], del: [] };
    const seen = new Set(); let fresh = false;   // fresh — 새 비밀번호가 있는 저장(지우기 · 접속처 표지만이면 거짓)
    for (const s of items) {
      const id = String(s.id); if (seen.has(id)) continue;
      seen.add(id); const v = s.password; const cur = mem.get(id); const addr = addrOf(s);
      if (isStr(v)) {
        if (cur && cur.value === v) { if (cur.addr !== addr) { const rec = { ...cur, addr }; next.set(id, rec); plan.set.push({ id, rec, event: '' }); } continue; }
        const rec = { value: v, src: 'set', movedAt: cur?.movedAt ?? null, changedAt: now, addr };
        next.set(id, rec); plan.set.push({ id, rec, event: cur ? 'changed' : 'set' }); fresh = true;
      } else if (v !== null && cur) { next.delete(id); plan.del.push({ id, event: 'cleared' }); }
      else if (v === null && cur && cur.addr !== addr) next.set(id, { ...cur, value: null, addr });
    }
    for (const id of mem.keys()) if (!seen.has(id)) { next.delete(id); plan.del.push({ id, event: 'removed' }); }
    if (!plan.set.length && !plan.del.length) { write(); mem = next; return; }   // 비밀이 달라지지 않는 저장(이름 · 주기) — 저장소를 건드리지 않는다(미뤄 둔 것은 flush 가 옮긴다)
    if (fresh) { const r = writeRefusal(now); if (r) throw refusalError(r); }
    const registryOnly = () => { write(); mem = next; };   // 새 비밀번호가 없는 저장 — 저장소에는 다음에 맞춘다
    if (!fresh && blocked(now)) { registryOnly(); return; }   // 방금 못 썼다 — 잠금이면 저장마다 3초를 또 기다리지 않는다
    const o = openVaultDb({ create: want() === 'on', now });
    if (!o.ok) {
      // 아직 만든 적이 없으면(absent) 새 비밀번호도 등록부에 저장하고 계속 다시 시도한다 · 있는데 못 여는 것은 새 비밀번호를 받지 않는다
      if (fresh && o.state !== 'absent') { noteFail(new KeyvaultError(o.code, o.reason), now); throw new KeyvaultError('keyvault-write-failed', `${o.reason} 저장하지 않았습니다.`); }
      registryOnly(); pending = { code: o.code, reason: o.reason }; return;
    }
    let undo = null; let wrote = false; let fileErr = null;
    const writeFile = () => { try { write(); wrote = true; } catch (e) { fileErr = e; throw e; } };
    try {
      const full = !!pending || o.gen !== gen;
      if (!full && otherKey) plan.set = [];   // 다른 키의 저장소에는 새로 쓰지 않는다(접속처 표지는 키가 돌아온 뒤 맞춘다)
      const p = sealPlan(full ? fullPlan(o.db, next) : plan);
      undo = keep();
      if (full) { writePlan(o.db, p, next, now, writeFile); settled(o.gen); }
      else o.db.tx(() => { applyPlan(o.db, p, now); writeFile(); });
      mem = next;
    } catch (e) {
      if (fileErr) throw fileErr;                          // 등록부 파일을 못 썼다 — 저장소는 되돌려졌다(예전과 같은 오류)
      const why = failOf(e);
      if (isSqliteError(e) || !fresh) noteFail(e, now);
      if (!fresh) { if (wrote) mem = next; else registryOnly(); return; }
      if (wrote) {
        try { undo(); } catch (e2) {
          // 등록부 파일에는 새 값이 이미 있다 — ‘저장하지 않았습니다’ 라고 하면 거짓이다. 등록부가 원본이므로 저장된 것으로 받고 저장소는 다음에 맞춘다.
          console.error(`[keyvault] ${what}: 저장소 커밋 실패 뒤 등록부 파일을 되돌리지 못했습니다(${String(e2?.code || 'error').slice(0, 32)}) — 등록부의 새 값을 쓰고 저장소를 다시 맞춥니다`);
          mem = next; return;
        }
      }
      throw e instanceof KeyvaultError ? e : new KeyvaultError('keyvault-write-failed', `${why.reason} 저장하지 않았습니다.`);
    }
  }
  const isSqliteError = (e) => typeof e?.errcode === 'number' || String(e?.code || '') === 'ERR_SQLITE_ERROR';

  /**
   * 이 대상의 비밀 — 접속 직전에만 부른다. 적어 둔 접속처와 다르면 주지 않는다(같은 id 가 둘인 등록부에서 앞 서버에 뒤 서버의 비밀번호가 나갔다 — 재현). @returns {{value?:string, issue?:string}|null} null = 꺼짐(등록부 값을 쓴다)
   */
  function take(s) {
    if (mode === 'off') return null;
    const id = String(s.id);
    if (mode === 'unreadable') return isStr(s.password) || s.password === null ? { issue: ISSUE.store } : { value: '' };
    const r = mem.get(id);
    if (!r) return isStr(s.password) ? { issue: ISSUE.value } : { value: '' };
    return r.value === null || r.addr !== addrOf(s) ? { issue: ISSUE.value } : { value: r.value };
  }

  /** 화면용 상태(비밀 없음). items 는 등록부 메모리 — 이름을 붙이는 것은 부르는 쪽. */
  function status(items) {
    if (mode === 'off') return { mode: 'off', targets: items.length };
    const lost = []; let held = 0;
    for (const s of items) { const t = take(s); if (t.issue) lost.push(String(s.id)); else if (t.value) held += 1; }   // held — 읽을 수 있는 것만(못 푼 것은 lost 로 따로)
    let firstMeta = null; let changes = null;
    if (mode === 'on') {
      const o = openVaultDb();
      if (o.ok) {
        try {
          const f = o.db.get('SELECT v FROM meta WHERE k = ?', `${prefix}first`); firstMeta = f?.v ? JSON.parse(f.v) : null;
          changes = o.db.get('SELECT COUNT(*) AS n FROM hist WHERE target >= ? AND target < ?', prefix, `${prefix}\uffff`)?.n ?? null;
        } catch (e) { firstMeta = null; changes = null; if (isCorruptError(e)) noteFail(e, Date.now()); }   // 읽다가 손상을 봤다 — 정상으로 보이지 않게
      }
    }
    return { mode, targets: items.length, held, lost, otherKey, pending: pending ? { ...pending } : null, issue: issue ? { ...issue } : null, first: firstMeta, last: last ? { ...last } : null, changes };
  }
  /** 값 나이 재료(비밀 없음) — { changedAt, movedAt, src } 또는 null. */
  function ageOf(id) { const r = mode === 'on' ? mem.get(String(id)) : null; return r ? { changedAt: r.changedAt, movedAt: r.movedAt, src: r.src } : null; }

  /** 저장 방식이 평문이라고 **확인됐는가** — 못 읽은 것(잠금)은 평문이 아니다. */
  function plainConfirmed() { try { return secretsPolicyCached()?.mode === 'plain'; } catch { return false; } }

  return { ensure, commit, take, status, ageOf, writeRefusal, plainConfirmed, modeNow: () => mode, _reset: off };
}

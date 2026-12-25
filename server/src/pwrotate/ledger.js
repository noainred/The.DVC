/**
 * pwrotate/ledger.js — 원장: 서버 · 계정마다 이전 값 · 현재 값 · 변경 예정 값(전부 암호문)과 이력, 그리고 시도 기록(예산).
 *
 * 되돌리면 안 되는 규칙
 *  · **새 값을 먼저 기록한다**(`planValue`) — 변경 명령은 성공했는데 포탈이 직후에 죽어도 새 값이 남는다(설계 §4 절차).
 *  · 값이 바뀌었을 수 있는 동안(sent · 검증 대기 · 확인 필요)에는 변경 예정 값을 **지우지 않는다**. 이전 · 새 값 둘 다 보존.
 *  · 열쇠는 고유 번호 + 계정이다(이름 · 주소는 표시용 사본 — §4-1 M2).
 *  · 못 읽은 암호문은 그대로 둔다 — 빈 값으로 덮어쓰지 않는다(§4-2 E4).
 *  · 목록 응답에는 값이 없다. 값은 `revealValue` 한 대씩만(라우트가 OTP · 감사를 건다).
 */
import crypto from 'node:crypto';
import { pwDb } from './db.js';
import { sealAlways, openStrict, assertSealed, keyReady } from './vault.js';
import { METHODS } from './policy.js';

const now = () => Date.now();
const t = (v, n = 200) => (typeof v === 'string' ? v.slice(0, n) : '');

/* ── 후보 지문 ─────────────────────────────────────────────────────────── */
// 같은 (계정, 후보)를 다시 넣지 않으려면 '어느 값이었는지' 를 값 없이 가리켜야 한다 — 설치마다 다른 열쇠로 만든 HMAC 지문.
let _fpKey = null;
/**
 * 키 확인(v3.92 병합 반증 A2): pwrotate.db 는 SECRET_FILES 가 아니라 포탈의 '키 분실' 판정 밖이다 — 키 파일을 잃고 새 키가 생기면 옛 원장은 못 열고 새 값만 새 키로 쌓여
 * **원장이 두 키로 섞인다**. 처음 쓸 때 봉인한 확인 값을 meta 에 두고, 쓰기를 시작하기 전마다 그것이 열리는지 본다.
 * @param {{write?:boolean}} o write=false 면 확인 값을 만들지 않는다(조회 경로)
 * @returns {Promise<{ok:true}|{ok:false, code:string, reason:string}>}
 */
export async function keyCheck({ write = false } = {}) {
  const db = await pwDb();
  const row = db.get('SELECT v FROM meta WHERE k = ?', 'keyCheck');
  if (row?.v) {
    const o = openStrict(row.v);
    if (o.ok && o.value === KEY_CHECK_TEXT) return { ok: true };
    return { ok: false, code: 'key-changed', reason: '암호화 키가 원장을 만들 때의 키와 다릅니다 — 지금 키로는 기록해 둔 비밀번호를 열 수 없습니다. 새 값을 기록하지 않습니다. 원래 키 파일(secrets-key) 또는 SECRETS_KEY 를 되돌리거나, 포탈 밖 사본으로 값을 확인하세요. 키를 되돌릴 수 없으면 포탈을 멈추고 설정 폴더의 pwrotate.db(와 -wal · -shm)를 다른 이름으로 보관한 뒤 다시 시작하면 새 원장으로 시작합니다(옛 원장의 값은 포탈 밖 사본으로만 볼 수 있습니다).' };
  }
  if (write) db.run('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)', 'keyCheck', sealAlways(KEY_CHECK_TEXT));
  return { ok: true };
}
const KEY_CHECK_TEXT = 'pwrotate-key-check-v1';

/**
 * 값을 기록해도 되는가 — 저장 방식이 암호화인가 · 키가 남는가(vault.keyReady) + 원장을 만들 때의 키와 같은가(keyCheck). 판정은 이 함수 하나
 * (회차 만들기 · 새 값 만들기 · 단계 시작 · 변경 묶음마다 · 상태 조회). write=false 는 확인 값을 만들지 않는다.
 * @returns {Promise<{ok:true, source?:string}|{ok:false, code:string, reason:string}>}
 */
export async function vaultOk(write = false) {
  const k = keyReady();
  if (!k.ok) return k;
  try { const c = await keyCheck({ write }); if (!c.ok) return c; }
  catch { return { ok: false, code: 'key-check', reason: '원장의 키 확인 값을 읽지 못했습니다 — 새 값을 기록하지 않습니다' }; }
  return k;
}
/**
 * 이전 값(로그인에 쓴 값)의 봉인 — 실패해도 본 반영(새 값 승격 · 단계 기록)을 막지 않는다(반증 3회차: 서버는 이미 바뀌었다 — 이전 값 하나 때문에 결과를 잃지 않는다).
 * 예전에는 실패가 흔적 없이 null 이 됐다 — 원장에 이전 값이 없는 이유를 사람이 알 수 없었다. 이제 사유를 함께 돌려준다(값 · 지문은 싣지 않는다):
 *  · 'seal-failed' — 봉인하지 못했다(저장 방식이 평문으로 바뀜 · 키 없음). 이전 값은 기록되지 않는다.
 *  · 'other-key'   — 봉인은 했지만 **원장을 만들 때의 키가 아니다**(도는 중에 키가 바뀐 묶음). 값은 남기되(버리면 되찾을 길이 없다) 원래 키를 되돌리면 이 칸은 열리지 않는다.
 * @returns {Promise<{sealed:string|null, issue:''|'seal-failed'|'other-key'}>}
 */
async function sealOldSoft(oldValue) {
  if (!(typeof oldValue === 'string' && oldValue)) return { sealed: null, issue: '' };
  let sealed = null;
  try { sealed = sealAlways(oldValue); } catch { return { sealed: null, issue: 'seal-failed' }; }
  let same = false;
  try { same = (await keyCheck({ write: false })).ok; } catch { same = false; }
  return { sealed, issue: same ? '' : 'other-key' };
}
/** 이전 값 기록에 문제가 있었던 사실의 이력 이름(값 없음). 본 사건(verified · check)보다 **먼저** 남긴다 — 계정의 마지막 이력이 바뀌면 `runner.settleRunning` 의 판정이 틀어진다. */
const OLD_ISSUE_EVENT = Object.freeze({ 'seal-failed': 'prev-seal-failed', 'other-key': 'prev-other-key' });
/** 이전 값 기록 문제의 사람이 읽는 문구(대상 메모용 — 값 · 지문 없음). */
export const OLD_ISSUE_TEXT = Object.freeze({
  'seal-failed': '이전 값을 기록하지 못했습니다(봉인 실패 — 저장 방식 · 암호화 키를 확인하세요)',
  'other-key': '이전 값이 원장을 만들 때와 다른 암호화 키로 기록됐습니다(원래 키로는 열리지 않습니다)',
});

async function fpKey() {
  if (_fpKey) return _fpKey;
  const db = await pwDb();
  const row = db.get('SELECT v FROM meta WHERE k = ?', 'fpKey');
  if (row?.v) { const o = openStrict(row.v); if (!o.ok) throw Object.assign(new Error('지문 열쇠를 읽지 못했습니다(암호화 키가 바뀌었는지 확인하세요)'), { code: 'PW_FPKEY_UNREADABLE' }); _fpKey = o.value; return _fpKey; }
  const gen = crypto.randomBytes(32).toString('base64url');
  db.run('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)', 'fpKey', sealAlways(gen));
  _fpKey = gen;
  return _fpKey;
}
/** 값의 지문(값을 되돌릴 수 없다 — 같은 값인지 견주는 용도). */
export async function fingerprint(value) {
  return crypto.createHmac('sha256', await fpKey()).update(String(value)).digest('base64url').slice(0, 22);
}
export function _resetLedgerForTest() { _fpKey = null; }
/**
 * 법인 엣지와 함께 쓰는 지문 — 엣지가 자기 등록부의 값이 ‘바꾸기 전의 값’ 인지 스스로 가린다(옛 비밀번호를 내려보내지 않는다). 열쇠는 원장의 지문 열쇠에서 뽑은 **다른 열쇠**라
 *   엣지가 알아도 원장 · 시도 기록의 지문은 풀 수 없다. 열쇠는 묶음의 비밀 쪽(메모리)으로만 간다.
 */
export async function edgeKey() { return crypto.createHmac('sha256', await fpKey()).update('edge-mark').digest('base64url'); }
export const edgeMark = (key, value) => crypto.createHmac('sha256', String(key)).update(String(value)).digest('base64url').slice(0, 22);

/* ── 원장 ──────────────────────────────────────────────────────────────── */

/**
 * 변경 예정 값을 한꺼번에 기록한다(한 트랜잭션). 이미 다른 회차의 예정 값이 '바뀌었을 수 있는' 채로 남아 있으면 덮어쓰지 않고 거절한다.
 * @param {Array<{key:string, account:string, value:string, name?:string, ip?:string, corp?:string, kind?:string}>} items
 */
export async function planValues(opId, campaign, items, { by = '' } = {}) {
  const db = await pwDb();
  // 반증 3회차: 새 값을 쓰는 길은 여기 하나 — 키 확인을 라우트에만 두면 키가 바뀌기 전에 만든 회차가 새 키로 봉인해 두 키가 섞인다
  const vs = await vaultOk(true);
  if (!vs.ok) throw Object.assign(new Error(vs.reason), { code: 'PW_VAULT', status: vs.code === 'passwords-need-encryption' ? 409 : 503, vaultCode: vs.code });
  const sealed = items.map((it) => ({ ...it, sealed: sealAlways(it.value) }));   // 트랜잭션 밖에서 먼저 봉인(실패하면 아무것도 쓰지 않는다)
  const blocked = [];
  db.tx(() => {
    const ts = now();
    for (const it of sealed) {
      const cur = db.get('SELECT plan, plan_op, phase FROM ledger WHERE key = ? AND account = ?', it.key, it.account);
      if (cur?.plan && cur.plan_op !== opId && (cur.phase === 'sent' || cur.phase === 'check')) { blocked.push({ key: it.key, account: it.account }); continue; }
      if (cur) db.run('UPDATE ledger SET plan = ?, plan_op = ?, phase = ?, name = ?, ip = ?, corp = ?, kind = ?, updated_at = ? WHERE key = ? AND account = ?',
        assertSealed(it.sealed), opId, 'planned', t(it.name), t(it.ip, 64), t(it.corp, 128), t(it.kind, 24), ts, it.key, it.account);
      else db.run('INSERT INTO ledger (key, account, name, ip, corp, kind, plan, plan_op, phase, campaign, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
        it.key, it.account, t(it.name), t(it.ip, 64), t(it.corp, 128), t(it.kind, 24), assertSealed(it.sealed), opId, 'planned', null, ts);
      db.run('INSERT INTO ledger_hist (ts, key, account, op_id, event, value, by) VALUES (?,?,?,?,?,?,?)', ts, it.key, it.account, opId, 'planned', null, t(by, 64));
    }
    if (blocked.length) throw Object.assign(new Error('다른 회차가 바꾸는 중이거나 확인이 필요한 서버가 있어 기록하지 않았습니다'), { code: 'PW_PLAN_BLOCKED', blocked });
  });
  return { ok: true, count: sealed.length };
}

/** 변경 명령을 보내기 직전 — '보냄' 으로 표시한다(이후 결과를 못 받으면 재개 때 검증부터). */
export async function markSent(opId, key, account) {
  const db = await pwDb();
  const ts = now();
  const r = db.run("UPDATE ledger SET phase = 'sent', updated_at = ? WHERE key = ? AND account = ? AND plan_op = ? AND plan IS NOT NULL", ts, key, account, opId);
  if (r.changes) db.run('INSERT INTO ledger_hist (ts, key, account, op_id, event, by) VALUES (?,?,?,?,?,?)', ts, key, account, opId, 'sent', '');
  return r.changes > 0;
}

/**
 * '보냄' 표시의 **동기** 판본(v3.118 점검 한계13) — 엣지 묶음의 시작 승인(`edgeOps` 의 `beforeStart`)이 승인을 내주기 **직전에 같은 틱에서** 부른다.
 * 이 표시가 '남는다' 는 것은 **프로세스 재시작 기준**이다(전원 장애 · OS 중단은 제외 — pwrotate.db 는 WAL + synchronous=NORMAL 이라 마지막 커밋이 디스크에 닿기 전일 수 있다).
 * 부르는 쪽이 이미 연 db 를 넘기고 한 트랜잭션으로 묶는다. 표시하지 못한 계정(예정 값이 없다 · 다른 회차의 것)이 하나라도 있으면 **던진다** — 트랜잭션이 통째로 되돌려지고
 * 부르는 쪽은 승인을 주지 않는다('나갔는데 안 나갔다고 믿는' 길을 만들지 않는다 — 표시가 먼저 · 승인이 나중).
 */
export function markSentSync(db, opId, key, account) {
  const ts = now();
  const r = db.run("UPDATE ledger SET phase = 'sent', updated_at = ? WHERE key = ? AND account = ? AND plan_op = ? AND plan IS NOT NULL", ts, key, account, opId);
  if (!r.changes) throw Object.assign(new Error('보냄 표시를 남기지 못했습니다(예정 값이 없습니다)'), { code: 'PW_MARK_SENT' });
  db.run('INSERT INTO ledger_hist (ts, key, account, op_id, event, by) VALUES (?,?,?,?,?,?)', ts, key, account, opId, 'sent', '');
  return true;
}

/** 보내지 않은 것이 확실할 때(엣지가 가져가지 않음 · 변경 명령이 거절됨) — '보냄' 표시를 거두고 예정 값은 그대로 둔다(다음 시도에 같은 값을 쓴다). */
export async function unmarkSent(opId, key, account) {
  const db = await pwDb();
  const r = db.run("UPDATE ledger SET phase = 'planned', updated_at = ? WHERE key = ? AND account = ? AND plan_op = ? AND phase = 'sent'", now(), key, account, opId);
  if (r.changes) db.run('INSERT INTO ledger_hist (ts, key, account, op_id, event, by) VALUES (?,?,?,?,?,?)', now(), key, account, opId, 'not-sent', '');
  return r.changes > 0;
}
/** 이 회차가 이 서버에 잡아 둔 예정 값의 계정 · 단계 목록(값 없음). */
export async function plannedAccounts(opId, key) {
  const db = await pwDb();
  return db.all('SELECT account, phase FROM ledger WHERE key = ? AND plan_op = ? AND plan IS NOT NULL', key, opId);
}

/** 지금 값을 만든 방식의 표지(`ledger.how`) — 변경 시각과 함께 적어, 그 뒤에 이 칸을 모르는 판이 바꾼 값의 방식으로 읽지 않는다. */
export const howMark = (at, method) => `${Number(at) || 0}|${METHODS.includes(method) ? method : ''}`;
/** @returns {string|null} 방식('' = 찾아봤지만 모름) · null = 이 변경의 표지가 아니다(이력에서 다시 찾는다) */
export function howOf(raw, changedAt) {
  const m = /^(\d{1,16})\|([a-z]{0,16})$/.exec(typeof raw === 'string' ? raw : ''); if (!m || changedAt == null || Number(m[1]) !== Number(changedAt)) return null;
  return m[2] === '' || METHODS.includes(m[2]) ? m[2] : null;
}

/** 지금 값을 넣은 곳의 표지(`ledger.addr`) — `how` 와 같은 꼴(변경 시각이 맞을 때만 믿는다). */
export const addrMark = (at, ip) => `${Number(at) || 0}|${t(ip, 64)}`;
/** @returns {string|null} 주소('' = 찾아봤지만 모름) · null = 이 변경의 표지가 아니다 */
export function addrOf(raw, changedAt) {
  const v = typeof raw === 'string' ? raw : ''; const i = v.indexOf('|'); if (i < 1 || i > 16 || changedAt == null || Number(v.slice(0, i)) !== Number(changedAt)) return null;
  return v.slice(i + 1);
}

/**
 * 검증됨 — 예정 값을 현재 값으로 올리고 직전 현재 값을 이전 값으로 내린다.
 * @param {{oldValue?:string|null, seen?:string|null}} [o] 이번에 로그인에 쓴 이전 값(원장에 현재 값이 없던 서버의 '이전 값' 으로 남긴다). 몰랐으면 null.
 *   method = 이 회차가 값을 만든 방식(정책 준수 현황의 재료 — 없으면 나중에 이력의 회차에서 찾는다).
 *   seen = 지금 포탈의 저장 계정에 있는 값의 지문(unsaved.js seenBefore — 저장할 것이 없으면 '' · 저장하지 않는 회차면 null). **확정과 같은 문장에서** 적는다 — 확정한 직후 꺼져도 ‘아직 적지 못함’ 이 남는다.
 */
export async function commitVerified(opId, campaign, key, account, { oldValue = null, seen = null, method = '', at = now() } = {}) {
  const db = await pwDb();
  const { sealed: sealedOld, issue } = await sealOldSoft(oldValue);
  const past = await nextPast(db, key, account, [oldValue], seen);
  return db.tx(() => {
    const row = db.get('SELECT cur, plan, plan_op, ip FROM ledger WHERE key = ? AND account = ?', key, account);
    if (!row?.plan || row.plan_op !== opId) return { ok: false, reason: 'plan-missing' };
    const prev = sealedOld || row.cur || null;
    if (issue) db.run('INSERT INTO ledger_hist (ts, key, account, op_id, event, by) VALUES (?,?,?,?,?,?)', now(), key, account, opId, OLD_ISSUE_EVENT[issue], '');
    db.run("UPDATE ledger SET prev = ?, cur = ?, plan = NULL, plan_op = NULL, phase = 'verified', campaign = ?, changed_at = ?, verified_at = ?, updated_at = ?, seen = ?, past = ?, how = ?, addr = ? WHERE key = ? AND account = ?",
      prev, assertSealed(row.plan), t(campaign, 80), at, now(), now(), seen == null ? null : seenMark(opId, seen), past, method ? howMark(at, method) : null, row.ip ? addrMark(at, row.ip) : null, key, account);
    db.run('INSERT INTO ledger_hist (ts, key, account, op_id, event, value, by) VALUES (?,?,?,?,?,?,?)', now(), key, account, opId, 'verified', row.plan, '');
    db.run('DELETE FROM ledger_stale WHERE key = ? AND account = ?', key, account);   // 새 값이 검증됐다 — 예전 값의 '재검증 거부' 표지는 끝났다
    db.run('DELETE FROM reverify_sent WHERE key = ? AND account = ?', key, account);
    // prevIssue: 이전 값 기록의 문제('' = 없음) · hasPrevious: 이전 값 칸에 무엇이든 남았는가(봉인에 실패해도 원장의 직전 현재 값이 있으면 그것이 이전 값이 된다)
    return { ok: true, prevIssue: issue, hasPrevious: !!prev };
  });
}

/**
 * 확인 필요 · 검증 대기 — 이전 · 새 값 둘 다 보존한다(예정 값을 지우지 않는다).
 * @returns {Promise<false|{ok:true, prevIssue:''|'seal-failed'|'other-key', hasCurrent:boolean, replacedCurrent:boolean}>} 이 회차의 예정이 아니면 false
 */
export async function markCheck(opId, key, account, { oldValue = null, event = 'check' } = {}) {
  const db = await pwDb();
  const { sealed: sealedOld, issue } = await sealOldSoft(oldValue);
  return db.tx(() => {
    const row = db.get('SELECT cur, plan_op FROM ledger WHERE key = ? AND account = ?', key, account);
    if (!row || row.plan_op !== opId) return false;
    if (issue) db.run('INSERT INTO ledger_hist (ts, key, account, op_id, event, by) VALUES (?,?,?,?,?,?)', now(), key, account, opId, OLD_ISSUE_EVENT[issue], '');
    // 원장에 현재 값이 없던 서버면 이번에 로그인에 쓴 값을 현재 값 자리에 남긴다(둘 중 무엇이 맞는지 사람이 가릴 수 있게).
    let replaced = false;
    if (!row.cur && sealedOld) db.run('UPDATE ledger SET cur = ? WHERE key = ? AND account = ?', sealedOld, key, account);
    else if (row.cur && sealedOld && !issue) {
      // v3.116(점검 B3 — 재현): 원장의 현재 값(V1)이 거부되고 사람이 넣은 후보(X)로 로그인한 서버 — 예전에는 X 를 어디에도 적지 않아, 뒤늦게 검증되면 이전 값 칸에 낡은 V1 이 남고
      //   회차를 닫으면 후보도 지워져 **서버에 실제로 있던 값 X 가 포탈에서 사라졌다**(바로 '변경됨' 이 된 경로는 X 를 이전 값으로 남긴다 — 두 경로가 어긋났다).
      //   로그인에 실제 쓴 값이 원장의 현재 값과 다르면 X 를 현재 값 자리에 두고, V1 은 값 있는 이력(cur-replaced)으로 내린다. 예정 값은 그대로다.
      //   작전 · 변경 · 검증 시각은 V1 의 것이라 비운다 — X 는 이 포탈이 바꾸고 검증한 값이 아니다('끝난 서버' 질의에 걸리지 않게 · B4).
      //   못 연 현재 값은 건드리지 않는다(E4 — 견줄 수 없다).
      const o = openStrict(row.cur);
      if (o.ok && o.value !== oldValue) {
        db.run('INSERT INTO ledger_hist (ts, key, account, op_id, event, value, by) VALUES (?,?,?,?,?,?,?)', now(), key, account, opId, 'cur-replaced', row.cur, '');
        db.run('UPDATE ledger SET cur = ?, campaign = NULL, changed_at = NULL, verified_at = NULL WHERE key = ? AND account = ?', sealedOld, key, account);
        db.run('DELETE FROM ledger_stale WHERE key = ? AND account = ?', key, account);   // 거부 표지는 V1 의 것이다 — X 는 방금 로그인됐다
        replaced = true;
      }
    }
    db.run("UPDATE ledger SET phase = 'check', updated_at = ? WHERE key = ? AND account = ?", now(), key, account);
    db.run('INSERT INTO ledger_hist (ts, key, account, op_id, event, by) VALUES (?,?,?,?,?,?)', now(), key, account, opId, t(event, 24), '');
    return { ok: true, prevIssue: issue, hasCurrent: !!(row.cur || sealedOld), replacedCurrent: replaced };
  });
}

/**
 * 재검증에서 원장의 현재 값이 **거부**됐다(반증 v3.94-7) — 원장 값은 그대로 두되(사람이 가린다) '끝난 서버' 판정에서 뺀다.
 * 표지는 따로 둔 표(ledger_stale)다: 다음 회차가 이 서버를 건너뛰지 않고, 공통 계정 갱신의 '전부 검증됨' 에도 들어가지 않는다. 지우는 길은 사실상 **새 값 검증(commitVerified)** 하나다 — 거부된 서버는 '확인 필요' 가 되어 다시 재검증 대상이 아니다(다음 회차가 다시 바꾼다 · 안전 방향).
 */
export async function markStale(opId, key, account) {
  const db = await pwDb();
  return db.tx(() => {
    if (!db.get("SELECT 1 AS x FROM ledger WHERE key = ? AND account = ? AND phase = 'verified' AND plan IS NULL", key, account)) return false;
    const had = db.get('SELECT 1 AS x FROM ledger_stale WHERE key = ? AND account = ?', key, account);
    db.run('INSERT OR REPLACE INTO ledger_stale (key, account, ts, op_id) VALUES (?,?,?,?)', key, account, now(), opId || null);
    if (!had) db.run('INSERT INTO ledger_hist (ts, key, account, op_id, event, by) VALUES (?,?,?,?,?,?)', now(), key, account, opId || null, 'reverify-reject', '');
    return true;
  });
}
/** 질의 조각 — 별칭 a 의 (서버, 계정)을 이 회차가 바꿨고 뒤 회차가 다시 바꾸지 않았다(첫 자리 = 회차 번호 · unsaved.js MINE 과 같은 기준). */
const LAST_BY = (a) => `EXISTS (SELECT 1 FROM ledger_hist h WHERE h.op_id = ? AND h.key = ${a}.key AND h.account = ${a}.account AND h.event = 'verified' AND NOT EXISTS (SELECT 1 FROM ledger_hist n WHERE n.key = h.key AND n.account = h.account AND n.event = 'verified' AND n.id > h.id AND n.op_id IS NOT h.op_id))`;
/** 이 회차가 마지막으로 바꾼 계정(이름). */
export async function changedIn(opId, key) { const db = await pwDb(); return db.all(`SELECT l.account AS account FROM ledger l WHERE l.key = ? AND ${LAST_BY('l')} ORDER BY l.account`, key, opId).map((r) => r.account); }
/** 이 회차가 **마지막으로** 바꾼 계정 가운데 지금 거부 표지가 있는 것(이름 · 마지막 거부 시각) — 재검증 메모의 재료. 뒤 회차가 다시 바꾼 계정의 거부는 그 회차의 일이다(unsaved.js MINE 과 같은 기준). */
export async function staleIn(opId, key) {
  const db = await pwDb();
  return db.all(`SELECT st.account AS account, st.ts AS ts FROM ledger_stale st WHERE st.key = ? AND ${LAST_BY('st')} ORDER BY st.account`, key, opId);
}
/** 이 서버에서 거부 표지가 있는 계정들. */
export async function staleOf(key) { const db = await pwDb(); return new Set(db.all('SELECT account FROM ledger_stale WHERE key = ?', key).map((r) => r.account)); }
/** 그 계정의 원장 값에 낡음(거부) 표지가 있는가. */
export async function isStale(key, account) { const db = await pwDb(); return !!db.get('SELECT 1 AS x FROM ledger_stale WHERE key = ? AND account = ?', key, account); }
export async function clearStale(key, account) { const db = await pwDb(); return db.run('DELETE FROM ledger_stale WHERE key = ? AND account = ?', key, account).changes > 0; }
/** 질의 조각 — '재검증 거부 표지가 없는' 원장 행(별칭 a). 끝난 서버 · 끝난 계정을 묻는 곳은 전부 이것을 붙인다. */
export const NOT_STALE = (a = 'ledger') => `NOT EXISTS (SELECT 1 FROM ledger_stale st WHERE st.key = ${a}.key AND st.account = ${a}.account)`;

/* ── 재검증이 보낸 값(자동으로는 다시 보내지 않는다) ─────────────────────── */

/**
 * 재검증이 어떤 값을 **보내기 직전에** 적고, 통과했거나 보내지 않은 것이 분명할 때만 지운다. 남아 있는 줄 = ‘보냈는데 통과를 확인하지 못한 값’ — 주기 재검증은 같은 값을 다시 보내지 않는다(`autoHold`).
 *   ‘거부’ 로 돌아온 것만 적던 판은 거부를 가르지 못하는 통로(로그인 계정이 아닌 계정의 확인 — su · 게스트 작업 · WinRM)의 거부가 어디에도 남지 않아, 회차마다 · 단계마다 자동으로 다시 나갔다(재현 — 계정 잠금).
 *   보낸 뒤에 적으면 그 사이 꺼졌거나 엣지가 회신하지 않은 재검증이 남지 않는다. 시도 기록(attempts)에 넣지 않는 까닭: 앞 판이 모르는 결과를 ‘맞음’ 으로 읽는다.
 * @param {object} db pwDb 로 연 원장(부르는 쪽이 접속 직전 같은 틱에서 적는다) @param {Array<{key:string, account:string, fp:string}>} rows
 * @returns {(done:Array<{key:string, account:string, fp:string}>, o?:{unsent?:boolean}) => void} 지우는 함수 — unsent 는 이번에 적은 줄만 지운다(앞서 확인하지 못한 채 남은 줄은 둔다)
 */
export function noteReverifySent(db, opId, rows) {
  const id = (r) => `${r.key}\n${r.account}\n${r.fp}`; const had = new Set();
  db.tx(() => {
    for (const r of new Map(rows.map((x) => [id(x), x])).values()) {   // 로그인할 계정이 곧 확인할 계정이면 같은 줄이 둘이다 — 방금 적은 줄을 ‘앞서 있던 줄’ 로 보지 않는다
      if (db.get('SELECT 1 AS x FROM reverify_sent WHERE key = ? AND account = ? AND fp = ?', r.key, r.account, r.fp)) had.add(id(r));
      db.run('INSERT OR REPLACE INTO reverify_sent (key, account, fp, ts, op_id) VALUES (?,?,?,?,?)', r.key, r.account, r.fp, now(), opId || null);
    }
  });
  return (done, { unsent = false } = {}) => { const go = done.filter((r) => !(unsent && had.has(id(r)))); if (go.length) db.tx(() => { for (const r of go) db.run('DELETE FROM reverify_sent WHERE key = ? AND account = ? AND fp = ?', r.key, r.account, r.fp); }); };
}

/**
 * 주기(자동) 재검증이 이 서버에 **보내면 안 되는 값**인가 — 판정은 이 함수 하나(확인할 계정 · 경유할 계정이 함께 쓴다). 한 번이라도 거부됐거나(그 계정으로든 su 로든) · 낡음 표지가 붙은 원장의 현재 값이거나 · 재검증이 보냈는데 통과를 확인하지 못한 값.
 *   경유할 계정에는 낡음 표지를 순서에만 쓰던 판은 su 로 거부된 root 값을 경유 로그인으로 다시 보냈다(재현).
 * @param {Set<string>} rejected attemptState 의 `rejected` @returns {Promise<(account:string, fp:string, isCurrent:boolean) => boolean>} isCurrent = 원장의 현재 값인가
 */
export async function autoHold(key, rejected) {
  const db = await pwDb();
  const stale = await staleOf(key);
  const sent = new Set(db.all('SELECT account, fp FROM reverify_sent WHERE key = ?', key).map((r) => `${r.account}\n${r.fp}`));
  return (account, fp, isCurrent) => { const id = `${account}\n${fp}`; return rejected.has(id) || rejected.has(`su:${id}`) || sent.has(id) || (isCurrent && stale.has(account)); };
}

/** 바뀌지 않은 것이 확실할 때만 — 예정 값을 거둔다(미변경: 후보 불일치 · 닿지 못함 · 변경 거절 · 되돌림 성공). */
export async function dropPlan(opId, key, account, event = 'unchanged') {
  const db = await pwDb();
  return db.tx(() => {
    const row = db.get('SELECT plan, plan_op, cur FROM ledger WHERE key = ? AND account = ?', key, account);
    if (!row || row.plan_op !== opId) return false;
    if (row.plan) db.run('INSERT INTO ledger_hist (ts, key, account, op_id, event, value, by) VALUES (?,?,?,?,?,?,?)', now(), key, account, opId, t(event, 24), row.plan, '');   // 쓰지 않은 값도 이력에는 남긴다
    db.run("UPDATE ledger SET plan = NULL, plan_op = NULL, phase = ?, updated_at = ? WHERE key = ? AND account = ?", row.cur ? 'verified' : 'none', now(), key, account);
    return true;
  });
}

/** 예정 값 꺼내기(실행 직전 · 메모리에서만 쓴다). */
export async function plannedValue(opId, key, account) {
  const db = await pwDb();
  const row = db.get('SELECT plan, plan_op FROM ledger WHERE key = ? AND account = ?', key, account);
  if (!row?.plan || row.plan_op !== opId) return { ok: false, reason: 'plan-missing' };
  return openStrict(row.plan);
}
/** 현재 값 꺼내기(다음 회차의 첫 후보 · 재검증). */
export async function currentValue(key, account) {
  const db = await pwDb();
  const row = db.get('SELECT cur FROM ledger WHERE key = ? AND account = ?', key, account);
  if (!row?.cur) return { ok: false, reason: 'empty' };
  return openStrict(row.cur);
}

/**
 * `ledger.seen` — `<확정한 회차>|<확정할 때 포탈에 있던 값의 지문들>`. 지문 앞의 ‘=’ 는 ‘포탈에 적은 것을 확인했다’ 이다(적을 것이 없었으면 빈 글자). 지문은 확인한 뒤에도 남긴다 — 이전 값을 원장이 모르는 계정(다른 계정으로 들어가 바꾼 계정)도 ‘바꾸기 전으로 돌아감’ 을 알아야 한다. 이 회차의 표지가 아니면(칸이 없던 판이 확정 · 저장하지 않는 회차) null = 모름.
 *   ‘확인함’ 과 ‘모름’ 을 둘 다 빈 칸으로 두던 판은 저장까지 끝난 서버를 옛 값으로 되돌렸을 때 ‘저장하지 못한 서버’ 라고 했고, 회차를 적지 않던 판은 이전 판이 다시 바꾼 서버에 앞 회차의 지문이 남았다(둘 다 재현).
 */
export const seenMark = (opId, fps = '') => `${opId}|${fps}`;
export const seenFor = (raw, opId) => (typeof raw === 'string' && raw.startsWith(`${opId}|`) ? raw.slice(String(opId).length + 1) : null);
/** 적은 것을 확인했는가(적을 것이 없었던 계정 포함). @param {string|null} seen seenFor 의 답 */
export const seenStored = (seen) => seen === '' || (typeof seen === 'string' && seen.startsWith('='));
/** `ledger.past` 에 이어 적는 지문의 수 — 백업을 여러 회차 전으로 되돌린 것까지 알아보기 위한 것이고, 값은 아니다. */
const PAST_MAX = 48;   // 값 하나에 둘이다(원장의 지문 · 엣지와 함께 쓰는 지문)
/** 확정할 때 이어 적을 지문 — 이번에 밀려나는 값(원장의 현재 · 이전 값, 로그인에 쓴 값)과 그때 포탈에 있던 값, 그리고 앞서 적어 둔 것. 못 여는 값은 건너뛴다. */
async function nextPast(db, key, account, values, seen) {
  const row = db.get('SELECT cur, prev, seen, past FROM ledger WHERE key = ? AND account = ?', key, account); const fps = [];
  try {
    const ek = await edgeKey(); for (const v of [...values, ...[row?.cur, row?.prev].map((s) => { const o = s ? openStrict(s) : null; return o?.ok ? o.value : null; })]) if (typeof v === 'string' && v) fps.push(await fingerprint(v), edgeMark(ek, v));
  } catch { /* 지문 열쇠를 못 여는 설치 — 덤이다(확정을 막지 않는다) */ }
  for (const s of [seen, String(row?.seen || '').split('|')[1], row?.past]) for (const fp of String(s || '').replace(/^=/, '').split(',')) if (fp && fp !== '?') fps.push(fp);
  return [...new Set(fps)].slice(0, PAST_MAX).join(',') || null;
}
/** 법인 엣지가 알려 온 ‘바꾸기 직전에 엣지에 있던 값’ 의 지문을 지나온 값에 보탠다(동기 — 부르는 쪽의 트랜잭션 안에서). 확정(nextPast)은 앞서 적어 둔 것을 이어 간다. */
export function addPast(db, key, account, fp) {
  const row = db.get('SELECT past FROM ledger WHERE key = ? AND account = ?', key, account); if (!row) return; const had = String(row.past || '').split(',').filter(Boolean); if (had.includes(fp)) return;
  db.run('UPDATE ledger SET past = ? WHERE key = ? AND account = ?', [fp, ...had].slice(0, PAST_MAX).join(','), key, account);
}
/** 이 계정이 지나온 값들의 지문(지금 원장의 현재 값은 뺀다) — 적어 둔 것 + 이 칸이 없던 판이 확정한 값(이력) + 원장의 이전 값. 원장의 지문과 엣지와 함께 쓰는 지문이 함께 들어 있다. */
export async function pastFps(key, account) {
  const db = await pwDb(); const row = db.get('SELECT cur, prev, past FROM ledger WHERE key = ? AND account = ?', key, account); const out = new Set(String(row?.past || '').split(',').filter(Boolean));
  const ek = await edgeKey(); const both = async (v) => [await fingerprint(v), edgeMark(ek, v)]; const prev = row?.prev ? openStrict(row.prev) : null; if (prev?.ok) for (const x of await both(prev.value)) out.add(x);
  for (const h of db.all("SELECT value FROM ledger_hist WHERE key = ? AND account = ? AND value IS NOT NULL AND event IN ('verified','cur-replaced') ORDER BY id DESC LIMIT ?", key, account, PAST_MAX)) { const o = openStrict(h.value); if (o.ok) for (const x of await both(o.value)) out.add(x); }
  const c = row?.cur ? openStrict(row.cur) : null; if (c?.ok) for (const x of await both(c.value)) out.delete(x);
  return out;
}
/** 포탈에 있던 값의 지문을 보탠다 — 저장이 실패한 서버만(확정 직전에 본 사본이 잠깐 오래됐을 수 있다). 그 사이 다른 회차가 확정했으면 그대로 둔다. @returns {Promise<string>} 지금 적힌 지문들 */
export async function addSeen(opId, key, account, was, more) {
  const all = [...new Set([...String(was || '').split(','), ...String(more || '').split(',')].filter(Boolean))].join(','); if (all === was) return was;
  const db = await pwDb(); db.run('UPDATE ledger SET seen = ? WHERE key = ? AND account = ? AND seen IS ?', seenMark(opId, all), key, account, seenMark(opId, was)); return all;
}
/** 포탈의 저장 계정에 적은 것을 확인했다(unsaved.js). 읽은 표지(`mark`)가 그대로일 때만 바꾼다 — 그 사이 다른 회차가 확정했으면 그 표지를 지우지 않는다. @param {Array<{key:string, account:string, mark:string|null}>} rows */
export async function markStored(opId, rows) {
  if (!rows.length) return; const db = await pwDb();
  db.tx(() => { for (const r of rows) db.run('UPDATE ledger SET seen = ? WHERE key = ? AND account = ? AND seen IS ?', seenMark(opId, `=${(seenFor(r.mark, opId) || '').replace(/^=/, '')}`), r.key, r.account, r.mark ?? null); });
}

/* ── 같은 서버의 다른 통로(짝 — v3.118 · 메모만) ───────────────────────── */

/** 한 문장에 묶는 대상 번호 수(SQLite 변수 상한 안 — 묶음은 보통 이보다 작다). */
const KEYS_PER_STMT = 400;
/**
 * 주어진 대상 번호 가운데 **이 작전에서 변경되어 검증된 계정**(번호 → 계정 이름 집합 — 값 없음. 5차 2번: 번호만 돌려줘 다른 계정의 거부에도 메모가 붙었다).
 * 쓰임은 하나: 뒤 통로의 불일치에 '다른 통로에서 이미 변경됨' **메모**를 붙일지의 판정(`runner.twinHints`). 그 값을 읽지도 · 서버에 넣지도 않는다.
 * '끝난 계정' 을 묻는 다른 질의와 같은 기준이다(검증됨 · 예정 값 없음 · 현재 값 있음 · 거부 표지 없음). 대상 수만큼 조회하지 않는다 — 번호를 묶어 한 문장씩.
 * @param {string} campaign @param {string[]} keys @returns {Promise<Map<string, Set<string>>>}
 */
export async function campaignVerifiedKeys(campaign, keys) {
  const out = new Map();   // key → Set(계정)
  const list = [...new Set((Array.isArray(keys) ? keys : []).filter((k) => typeof k === 'string' && k))];
  if (!campaign || !list.length) return out;
  const db = await pwDb();
  for (let i = 0; i < list.length; i += KEYS_PER_STMT) {
    const part = list.slice(i, i + KEYS_PER_STMT);
    for (const r of db.all(`SELECT key, account FROM ledger WHERE campaign = ? AND phase = 'verified' AND plan IS NULL AND cur IS NOT NULL AND ${NOT_STALE()} AND key IN (${part.map(() => '?').join(',')})`, String(campaign), ...part)) { if (!out.has(r.key)) out.set(r.key, new Set()); out.get(r.key).add(r.account); }
  }
  return out;
}

/**
 * 새로 만든 값이 그 (서버, 계정)의 **원장 현재 값과 같은가**(v3.118 — 사용자 결정 '거절': 같은 값이 다시 만들어지면 '변경됨' 으로 기록되지만 실제로는 바뀌지 않는다).
 * 대상 수만큼 조회하지 않는다 — 이 회차의 대기 대상에 걸린 현재 값을 한 문장으로 읽고, 풀어서 견주는 동안 `pause` 로 양보한다. 값은 메모리에서만 견준다(지문 · 값을 돌려주지 않는다).
 * 현재 값을 못 여는 칸(다른 키로 봉인됨 등)은 견주지 못한 수로 센다 — 같다고도 다르다고도 하지 않는다.
 * `noCurrentServers` = 넘겨받은 (서버, 계정) 가운데 **원장에 현재 값이 한 칸도 없는** 서버 수(4차 L1 — 이 회차가 **바꿀 계정** 기준이다. 원장에 다른 계정의 값만 있는 서버는
 *   견줄 것이 없던 서버다. 예전에는 ops 쪽에서 따로 센 질의가 계정을 가리지 않아 그런 서버를 '견준 서버' 로 셌다). 판정과 같은 한 번의 읽기에서 센다(두 벌 조건 없음).
 * @param {Array<{key:string, account:string, value:string}>} items @param {{pause?:()=>Promise<void>|void}} [o]
 * @returns {Promise<{same:Array<{key:string, account:string}>, uncompared:number, noCurrentServers:number}>}
 */
export async function sameAsCurrent(opId, items, { pause = null } = {}) {
  const db = await pwDb();
  const want = new Map();
  for (const it of items) want.set(`${it.key}\n${it.account}`, it);
  const same = []; let uncompared = 0; const hasCur = new Set();   // hasCur = 바꿀 계정의 현재 값이 원장에 있는 서버
  // v3.118 점검 결함1(재현): 원장의 현재 값이 **서버 값이 아님을 아는** 칸은 견주지 않는다 — 같다고 거절하면 그 서버를 원장 값으로 되돌릴 길이 막힌다(서버는 다른 값인데 '같은 값' 이라며 거절).
  //   (a) 거부 표지(ledger_stale — 재검증 · 시도에서 그 값이 거부됨)가 있는 계정 — `NOT_STALE` 과 같은 기준
  //   (b) 이 회차의 사전 점검이 **다른 값으로** 그 계정에 들어간 경우(사전 점검이 남긴 조합 combo 의 지문 ≠ 현재 값의 지문 — 로그인 계정 a/fp · su 로 확인한 root 의 rfp)
  //   둘 다 '견주지 못한 수' 로 센다(같다고도 다르다고도 하지 않는다). 대상 수만큼 조회하지 않는다 — 표지 · 조합을 같은 한 문장에서 읽는다.
  const rows = db.all(`SELECT l.key AS key, l.account AS account, l.cur AS cur, ot.combo AS combo,
      EXISTS (SELECT 1 FROM ledger_stale st WHERE st.key = l.key AND st.account = l.account) AS stale
    FROM ledger l JOIN op_targets ot ON ot.key = l.key WHERE ot.op_id = ? AND ot.state = 'pending' AND l.cur IS NOT NULL`, opId);
  for (const r of rows) {
    const it = want.get(`${r.key}\n${r.account}`);
    if (!it) continue;
    hasCur.add(r.key);
    if (r.stale) { uncompared += 1; continue; }
    const o = openStrict(r.cur);
    if (!o.ok) uncompared += 1;
    else {
      let seenFp = '';
      if (typeof r.combo === 'string' && r.combo) {
        let c = null; try { c = JSON.parse(r.combo); } catch { c = null; }
        if (c && typeof c === 'object') seenFp = c.a === r.account && typeof c.fp === 'string' && c.fp ? c.fp : (r.account === 'root' && typeof c.rfp === 'string' && c.rfp ? c.rfp : '');
      }
      if (seenFp && (await fingerprint(o.value)) !== seenFp) uncompared += 1;
      else if (o.value === it.value) same.push({ key: r.key, account: r.account });
    }
    if (pause) await pause();
  }
  let noCurrentServers = 0;
  for (const k of new Set(items.map((it) => it.key))) if (!hasCur.has(k)) noCurrentServers += 1;
  return { same, uncompared, noCurrentServers };
}

const pubRow = (r) => ({
  key: r.key, account: r.account, name: r.name || '', ip: r.ip || '', corp: r.corp || '', kind: r.kind || '',
  phase: r.phase, campaign: r.campaign || '', hasCurrent: !!r.cur, hasPrevious: !!r.prev, hasPlan: !!r.plan, planOp: r.plan_op || '',
  changedAt: r.changed_at ?? null, verifiedAt: r.verified_at ?? null, updatedAt: r.updated_at ?? null, stale: !!r.stale,
});

/** 목록 — **값 없음**(있다 · 없다만). */
export async function listLedger({ limit = 20000 } = {}) {
  const db = await pwDb();
  return db.all('SELECT key, account, name, ip, corp, kind, cur IS NOT NULL AS cur, prev IS NOT NULL AS prev, plan IS NOT NULL AS plan, plan_op, phase, campaign, changed_at, verified_at, updated_at, EXISTS (SELECT 1 FROM ledger_stale st WHERE st.key = ledger.key AND st.account = ledger.account) AS stale FROM ledger ORDER BY corp, name LIMIT ?', Math.floor(limit))
    .map(pubRow);
}

/** 한 대의 이력(값 없음). */
export async function ledgerHistory(key, account, { limit = 100 } = {}) {
  const db = await pwDb();
  return db.all('SELECT id, ts, op_id, event, value IS NOT NULL AS has_value, by FROM ledger_hist WHERE key = ? AND account = ? ORDER BY ts DESC, id DESC LIMIT ?', key, account, Math.floor(limit))
    .map((r) => ({ id: r.id, ts: r.ts, opId: r.op_id || '', event: r.event, hasValue: !!r.has_value, by: r.by || '' }));
}

/**
 * 값 열람 — 한 대 · 한 칸. 라우트가 본인 OTP 를 확인한 뒤에만 부른다. 열람 사실은 이력에 남는다(값 없이).
 * @param {'cur'|'prev'|'plan'} which
 */
export async function revealValue(key, account, which, { by = '' } = {}) {
  if (!['cur', 'prev', 'plan'].includes(which)) return { ok: false, reason: 'bad-field' };
  const db = await pwDb();
  const row = db.get('SELECT cur, prev, plan FROM ledger WHERE key = ? AND account = ?', key, account);
  if (!row) return { ok: false, reason: 'not-found' };
  const o = openStrict(row[which]);
  db.run('INSERT INTO ledger_hist (ts, key, account, op_id, event, by) VALUES (?,?,?,?,?,?)', now(), key, account, null, `viewed-${which}${o.ok ? '' : '-failed'}`, t(by, 64));
  return o.ok ? { ok: true, value: o.value } : { ok: false, reason: o.reason };
}

/**
 * 버린 예정 값의 이력 이름 — `dropPlan` 이 예정 값을 거둘 때 그 값(암호문)을 이력에 남긴다:
 * 사람이 '미변경' 으로 정리(manual-unchanged) · 되돌림(reverted) · 미변경 확정(unchanged) · 회차를 닫으며 거둠(closed).
 */
export const DROPPED_EVENTS = Object.freeze(['manual-unchanged', 'reverted', 'unchanged', 'closed']);
const DROPPED_SQL = DROPPED_EVENTS.map((e) => `'${e}'`).join(',');

/** 한 대 · 한 계정의 버린 예정 값 목록(**값 없음** — 언제 · 어느 회차가 · 왜 버렸는지만). 최신이 앞. */
export async function listDropped(key, account, { limit = 20 } = {}) {
  const db = await pwDb();
  return db.all(`SELECT id, ts, op_id, event FROM ledger_hist WHERE key = ? AND account = ? AND value IS NOT NULL AND event IN (${DROPPED_SQL}) ORDER BY ts DESC, id DESC LIMIT ?`, key, account, Math.floor(limit))
    .map((r) => ({ id: r.id, ts: r.ts, opId: r.op_id || '', event: r.event }));
}

/**
 * 버린 예정 값 열람 — 한 대 · 한 계정 · **한 건**. 사람이 '미변경' 으로 정리했는데 실제로는 그 값이 서버에 들어가 있었던 경우를 위한 길이다.
 * `revealValue` 와 같은 규칙으로만 쓴다: 라우트가 본인 OTP 를 확인한 뒤에만 부르고 · no-store · 감사를 남긴다. 열람 사실은 이력에 남는다(값 없이 — `viewed-dropped`).
 * 여러 건을 한 번에 여는 함수를 만들지 말 것('전체 보기' 금지 — 모듈 CLAUDE.md).
 * @param {{by?:string, histId?:number|null}} [o] histId 를 주면 그 이력 한 건(그 서버 · 계정의 버린 값일 때만), 없으면 가장 최근에 버린 값
 * @returns {Promise<{ok:true, value:string, event:string, ts:number, opId:string, histId:number}|{ok:false, reason:'not-found'|'empty'|string}>}
 */
export async function revealDropped(key, account, { by = '', histId = null } = {}) {
  const db = await pwDb();
  if (!db.get('SELECT 1 AS x FROM ledger WHERE key = ? AND account = ?', key, account)) return { ok: false, reason: 'not-found' };
  const id = histId == null ? null : Number(histId);
  if (id != null && !Number.isSafeInteger(id)) return { ok: false, reason: 'empty' };
  const row = id != null
    ? db.get(`SELECT id, ts, op_id, event, value FROM ledger_hist WHERE id = ? AND key = ? AND account = ? AND value IS NOT NULL AND event IN (${DROPPED_SQL})`, id, key, account)
    : db.get(`SELECT id, ts, op_id, event, value FROM ledger_hist WHERE key = ? AND account = ? AND value IS NOT NULL AND event IN (${DROPPED_SQL}) ORDER BY ts DESC, id DESC LIMIT 1`, key, account);
  if (!row) return { ok: false, reason: 'empty' };
  const o = openStrict(row.value);
  db.run('INSERT INTO ledger_hist (ts, key, account, op_id, event, by) VALUES (?,?,?,?,?,?)', now(), key, account, null, `viewed-dropped${o.ok ? '' : '-failed'}`, t(by, 64));
  return o.ok ? { ok: true, value: o.value, event: row.event, ts: row.ts, opId: row.op_id || '', histId: row.id } : { ok: false, reason: o.reason };
}

/* ── 시도 기록(예산 — 설계 §4-1 H4) ────────────────────────────────────── */

/**
 * 로그인 시도 결과를 남긴다. result: 'ok' | 'reject'.
 * v3.116(점검 B4): **원장의 현재 값이 거부된 시도**면 그 계정에 '거부 표지'(ledger_stale — 재검증 거부와 같은 표)를 남긴다. 예전에는 거부가 시도 기록에만 남아,
 *   사람이 '미변경' 으로 정리한 뒤에도 그 값이 phase='verified' · 표지 없음으로 '끝난 서버' 질의(같은 작전 건너뛰기 · 공통 값 갱신)에 걸렸다.
 *   `su:root` 로 넣은 값은 root 의 값이다. 거부 수는 서버당 시도 상한 안이라 조회도 그만큼뿐이다. 이미 표지가 있으면 시각만 이번 거부로 고친다(메모의 ‘마지막 거부’).
 *   `clear` = 원장의 현재 값으로 **통한** 시도는 표지를 지운다(재검증 — 경유 로그인으로만 쓴 계정은 결과의 계정 목록에 없어, 로그인이 통했는데도 ‘거부됨’ 이 남았다 · 재현). 사전 점검은 지우지 않는다 — 도는 회차의 ‘끝난 서버’ 판정이 중간에 바뀐다.
 */
export async function recordAttempts(opId, rows, { clear = false } = {}) {
  if (!rows?.length) return 0;
  const db = await pwDb();
  db.tx(() => { for (const r of rows) db.run('INSERT INTO attempts (ts, key, account, fp, result, op_id) VALUES (?,?,?,?,?,?)', Number(r.ts) || now(), r.key, t(r.account, 64), t(r.fp, 40), r.result === 'ok' ? 'ok' : 'reject', opId); });
  const seen = new Set();
  db.tx(() => { for (const r of rows) if (r.result === 'ok' && typeof r.account === 'string') db.run('DELETE FROM reverify_sent WHERE key = ? AND account = ? AND fp = ?', r.key, t(r.account.replace(/^su:/, ''), 64), t(r.fp, 40)); });   // 통한 값이다 — 재검증이 확인하지 못한 채 남긴 줄을 푼다
  for (const r of rows) {
    const ok = r.result === 'ok';
    if ((ok && !clear) || typeof r.fp !== 'string' || !r.fp || typeof r.account !== 'string') continue;
    const account = r.account.startsWith('su:') ? r.account.slice(3) : r.account;
    const id = `${r.key}\n${account}\n${r.fp}\n${ok}`;
    if (seen.has(id)) continue;
    seen.add(id);
    try {
      const row = db.get('SELECT cur FROM ledger WHERE key = ? AND account = ?', r.key, account);
      if (!row?.cur) continue;
      const o = openStrict(row.cur);
      if (!o.ok || (await fingerprint(o.value)) !== r.fp) continue;
      if (ok) { db.run('DELETE FROM ledger_stale WHERE key = ? AND account = ?', r.key, account); continue; }
      db.tx(() => {
        if (db.run('UPDATE ledger_stale SET ts = ? WHERE key = ? AND account = ?', now(), r.key, account).changes) return;
        db.run('INSERT OR REPLACE INTO ledger_stale (key, account, ts, op_id) VALUES (?,?,?,?)', r.key, account, now(), opId || null);
        // 이력에는 회차 번호를 싣지 않는다 — `runner.settleRunning` 이 '이 회차의 마지막 이력' 으로 보냄 여부를 가린다(이 사건이 끼면 '변경 보냄' 이 대기로 읽힌다). 회차는 표지 행(op_id)에 있다.
        db.run('INSERT INTO ledger_hist (ts, key, account, op_id, event, by) VALUES (?,?,?,?,?,?)', now(), r.key, account, null, 'cur-reject', '');
      });
    } catch { /* 표지는 덤이다 — 못 남겨도 시도 기록은 이미 남았다(지문 열쇠를 못 연 설치 포함) */ }
  }
  return rows.length;
}

/**
 * 한 서버의 시도 기록 요약 — 창 안의 거부 수(계정별 · 서버 합)와 지금까지 거부된 (계정, 지문) 집합.
 * `lastOk` = 계정별로 **가장 최근에 맞은** 값의 지문(이 서버에서 그 계정으로 실제로 통한 값의 근거 — 검증의 경유 값을 고를 때 쓴다 · `runner.verifyInput`).
 * `rejectedRecent` = `rejected` 가운데 **마지막 거부가 시도 창 안**인 것(v3.118 3차 T3 — 사람이 누른 검증의 경유 값은 창이 지나면 한 번 다시 넣을 수 있다 · `runner.verifyInput`).
 * @returns {Promise<{rejectsByAccount:Map<string,number>, rejectsTotal:number, rejected:Set<string>, rejectedRecent:Set<string>, lastOk:Map<string,string>}>}
 */
export async function attemptState(key, { windowMs = 3_600_000, at = now() } = {}) {
  const db = await pwDb();
  const rows = db.all('SELECT ts, account, fp, result FROM attempts WHERE key = ? ORDER BY ts', key);
  const rejectsByAccount = new Map(); let rejectsTotal = 0; const rejected = new Set(); const rejectedRecent = new Set(); const lastOk = new Map(); const lastReject = new Map();
  for (const r of rows) {
    if (r.result !== 'reject') { rejected.delete(`${r.account}\n${r.fp}`); rejectedRecent.delete(`${r.account}\n${r.fp}`); if (r.fp) lastOk.set(r.account, r.fp); continue; }   // 나중에 그 조합이 맞았으면 '거부됨' 에서 뺀다(비밀번호가 그 값으로 바뀐 경우)
    rejected.add(`${r.account}\n${r.fp}`); lastReject.set(`${r.account}\n${r.fp}`, r.ts);
    if (r.ts >= at - windowMs) { rejectsByAccount.set(r.account, (rejectsByAccount.get(r.account) || 0) + 1); rejectsTotal += 1; rejectedRecent.add(`${r.account}\n${r.fp}`); }
  }
  // 지금 값이 확정되기 **전에** 거부된 것은 지금 값의 거부가 아니다 — 앞 회차의 사전 점검에서 후보로 넣어 거부된 값으로 나중에 바꾼 서버가, 검증까지 끝났는데도 주기 재검증에서 빠졌다(재현).
  //   거부가 있는 서버만 연다(대부분은 여기서 끝난다). su 로 거부된 것도 같은 비밀번호다.
  if (rejected.size) for (const l of db.all('SELECT account, cur, verified_at FROM ledger WHERE key = ? AND cur IS NOT NULL AND verified_at IS NOT NULL', key)) {
    const old = [...rejected].filter((id) => (id.startsWith(`${l.account}\n`) || id.startsWith(`su:${l.account}\n`)) && lastReject.get(id) <= l.verified_at); if (!old.length) continue;
    const o = openStrict(l.cur); if (!o.ok) continue; let fp; try { fp = await fingerprint(o.value); } catch { continue; }
    for (const id of old) if (id.endsWith(`\n${fp}`)) { rejected.delete(id); rejectedRecent.delete(id); }
  }
  return { rejectsByAccount, rejectsTotal, rejected, rejectedRecent, lastOk };
}

/**
 * pwrotate/ledger.js — 원장: 서버 · 계정마다 이전 값 · 현재 값 · 변경 예정 값(전부 암호문)과 이력, 그리고 시도 기록(예산).
 *
 * 되돌리면 안 되는 규칙
 *  · **새 값을 먼저 기록한다**(`planValue`) — 변경 명령은 성공했는데 포탈이 직후에 죽어도 새 값이 남는다(설계 §4 절차).
 *  · 값이 바뀌었을 수 있는 동안(sent · 검증 대기 · 확인 필요)에는 변경 예정 값을 **지우지 않는다**. 이전 · 새 값 둘 다 보존.
 *  · **현재 값은 로그인이 확인된 뒤에만 바뀐다**(v3.141 — `putCurrent`): 새 값으로 확인됨(`commitVerified`) · 그 값으로 실제로 들어감(`noteLogin` · `markCheck`). 로그인하기 **전에** 아는 값은 이력(`known`)에만 남긴다.
 *  · 단계 '검증됨' 은 검증 시각이 있을 때만이다 — 현재 값이 있다는 것만으로 '검증됨' 이라 하지 않는다(`dropPlanSync`).
 *  · 열쇠는 기록 번호 + 계정이다(이름 · 주소는 표시용 사본 — §4-1 M2). 기록 번호가 어느 서버의 것인지는 `records.js` 가 정하고, **만들어진 뒤에는 옮기지 않는다**.
 *  · 못 읽은 암호문은 그대로 둔다 — 빈 값으로 덮어쓰지 않는다(§4-2 E4).
 *  · 목록 응답에는 값이 없다. 값은 `revealValue` 한 대씩만(라우트가 OTP · 감사를 건다).
 */
import crypto from 'node:crypto';
import { pwDb, jparse } from './db.js';
import { sealAlways, openStrict, assertSealed, keyReady } from './vault.js';
import { accountKey } from './classify.js';
import { METHODS } from './policy.js';
import { relatedOf, maybeOf, kinship, hintOf } from './records.js';
import { DOUBTED, DOUBTED_KIN, SEEN_MARK, outdate, sameValue } from './stale.js';
import { createYielder } from '../util/timeSlice.js';

const now = () => Date.now();
const t = (v, n = 200) => (typeof v === 'string' ? v.slice(0, n) : '');

/* ── 후보 지문 ─────────────────────────────────────────────────────────── */
// 같은 (계정, 후보)를 다시 넣지 않으려면 '어느 값이었는지' 를 값 없이 가리켜야 한다 — 설치마다 다른 열쇠로 만든 HMAC 지문.
let _fpKeys = new WeakMap();   // 저장소(연결) → 지문 열쇠 — 데모와 실제는 저장소도 열쇠도 따로다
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
    return { ok: false, code: 'key-changed', reason: '암호화 키가 원장을 만들 때의 키와 다릅니다 — 지금 키로는 기록해 둔 비밀번호를 열 수 없습니다. 새 값을 기록하지 않습니다. 원래 키 파일(secrets-key) 또는 SECRETS_KEY 를 되돌리세요. 되돌릴 수 없으면 포탈을 멈추고 설정 폴더의 pwrotate.db(와 -wal · -shm)를 다른 이름으로 보관한 뒤 다시 시작하면 새 원장으로 시작합니다(옛 원장의 값은 원래 키로만 열립니다 · 포탈 밖 사본에는 그 사본을 만들 때의 값이 들어 있습니다 — 파일과 암호 문구를 버리지 마세요).' };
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
  const db = await pwDb();
  const had = _fpKeys.get(db); if (had) return had;
  const row = db.get('SELECT v FROM meta WHERE k = ?', 'fpKey');
  if (row?.v) { const o = openStrict(row.v); if (!o.ok) throw Object.assign(new Error('지문 열쇠를 읽지 못했습니다(암호화 키가 바뀌었는지 확인하세요)'), { code: 'PW_FPKEY_UNREADABLE' }); _fpKeys.set(db, o.value); return o.value; }
  const gen = crypto.randomBytes(32).toString('base64url');
  db.run('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)', 'fpKey', sealAlways(gen));
  _fpKeys.set(db, gen);
  return gen;
}
/** 값의 지문(값을 되돌릴 수 없다 — 같은 값인지 견주는 용도). */
export async function fingerprint(value) {
  return crypto.createHmac('sha256', await fpKey()).update(String(value)).digest('base64url').slice(0, 22);
}
export function _resetLedgerForTest() { _fpKeys = new WeakMap(); }
/**
 * 법인 엣지와 함께 쓰는 지문 — 엣지가 자기 등록부의 값이 ‘바꾸기 전의 값’ 인지 스스로 가린다(옛 비밀번호를 내려보내지 않는다). 열쇠는 원장의 지문 열쇠에서 뽑은 **다른 열쇠**라
 *   엣지가 알아도 원장 · 시도 기록의 지문은 풀 수 없다. 열쇠는 묶음의 비밀 쪽(메모리)으로만 간다.
 */
export async function edgeKey() { return crypto.createHmac('sha256', await fpKey()).update('edge-mark').digest('base64url'); }
export const edgeMark = (key, value) => crypto.createHmac('sha256', String(key)).update(String(value)).digest('base64url').slice(0, 22);

/* ── 원장 ──────────────────────────────────────────────────────────────── */

/** 열린 회차가 이 서버를 잡고 있는가 — 회차 만들기 · 다시 대기로와 같은 기준(`ops.openHolders`): 제외 · 건너뜀이 아닌 대상 행. */
export const OPEN_HOLD_SQL = "o.status IN ('idle','running','paused') AND t.state NOT IN ('excluded','skipped')";
const holdsServer = (db, opId, key) => !!db.get(`SELECT 1 AS x FROM op_targets t JOIN ops o ON o.id = t.op_id WHERE t.op_id = ? AND t.key = ? AND ${OPEN_HOLD_SQL}`, opId, key);

/**
 * 변경 예정 값을 한꺼번에 기록한다(한 트랜잭션). 이미 있는 예정 값이 '바뀌었을 수 있는' 채(보냄 · 확인 필요)로 남아 있으면 덮어쓰지 않고 거절한다 — 다른 회차의 것이든
 * **이 회차의 것이든**(v3.141): 덮어쓴 예정 값은 이력에 남지 않아, 서버에 걸린 값이 포탈 어디에도 없게 된다. 사람이 정리하거나(`dropPlan` — 이력에 남는다) 보냄을 거둔 뒤에만 바꾼다.
 *  · 보내지 않은(예정) 값이라도 **그 서버를 지금 잡고 있는 다른 회차**의 것이면 덮지 않는다(재현 s2: 그 회차가 로그인하는 사이 덮으면, 서버에는 그 값이 들어가고 포탈에는 없다).
 *    그 회차가 놓은 서버(제외 · 건너뜀 · 닫힌 회차)의 예정 값은 넘겨받되, 덮기 전에 이력에 남긴다.
 * 이 커밋은 **디스크까지 내려간 뒤에** 돌아온다(`txDurable` — v3.141): 서버로 보내는 것은 그다음이라, 전원이 나가도 서버에 들어간 값이 원장에 없는 일이 생기지 않는다.
 * @param {Array<{key:string, account:string, value:string, name?:string, ip?:string, corp?:string, kind?:string}>} items
 */
export async function planValues(opId, campaign, items, { by = '' } = {}) {
  const db = await pwDb();
  // 반증 3회차: 새 값을 쓰는 길은 여기 하나 — 키 확인을 라우트에만 두면 키가 바뀌기 전에 만든 회차가 새 키로 봉인해 두 키가 섞인다
  const vs = await vaultOk(true);
  if (!vs.ok) throw Object.assign(new Error(vs.reason), { code: 'PW_VAULT', status: vs.code === 'passwords-need-encryption' ? 409 : 503, vaultCode: vs.code });
  const sealed = items.map((it) => ({ ...it, sealed: sealAlways(it.value) }));   // 트랜잭션 밖에서 먼저 봉인(실패하면 아무것도 쓰지 않는다)
  const blocked = [];
  db.txDurable(() => {
    const ts = now();
    for (const it of sealed) {
      const cur = db.get('SELECT plan, plan_op, phase FROM ledger WHERE key = ? AND account = ?', it.key, it.account);
      if (cur?.plan) {
        if (cur.phase === 'sent' || cur.phase === 'check' || (cur.plan_op !== opId && holdsServer(db, cur.plan_op, it.key))) { blocked.push({ key: it.key, account: it.account }); continue; }
        db.run('INSERT INTO ledger_hist (ts, key, account, op_id, event, value, by) VALUES (?,?,?,?,?,?,?)', ts, it.key, it.account, cur.plan_op, 'unchanged', cur.plan, '');   // 보내지 않은 채 밀려난 예정 값
      }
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

/** 변경 명령을 보내기 직전 — '보냄' 으로 표시한다(이후 결과를 못 받으면 재개 때 검증부터). **false 면 보내지 않는다**(예정 값이 없거나 다른 회차의 것이다 — `runner` 의 `onSent` 가 던진다). */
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
/**
 * 보냈지만 **바뀌지 않은 것을 검증이 확인했다**(새 값은 거부됐고 이전 값으로 방금 들어갔다 — `runner.applyVerify`) — 예정 값은 그대로 두고 단계만 '예정' 으로 돌린다(v3.141 — 재현 C1).
 * '보냄 표시를 거둠'(`unmarkSent`)과 이력 이름이 다르다: 그 값은 서버로 나간 적이 있다(뒤에 버리면 열람 목록이 그렇게 말한다 — `classifyDropped`).
 */
export async function markIntact(opId, key, account) {
  const db = await pwDb();
  const r = db.run("UPDATE ledger SET phase = 'planned', updated_at = ? WHERE key = ? AND account = ? AND plan_op = ? AND plan IS NOT NULL AND phase IN ('sent','check')", now(), key, account, opId);
  if (r.changes) db.run('INSERT INTO ledger_hist (ts, key, account, op_id, event, by) VALUES (?,?,?,?,?,?)', now(), key, account, opId, 'not-changed', '');
  return r.changes > 0;
}
/** 이 회차가 이 서버에 잡아 둔 예정 값의 계정 · 단계 목록(값 없음). */
export async function plannedAccounts(opId, key) {
  const db = await pwDb();
  return db.all('SELECT account, phase FROM ledger WHERE key = ? AND plan_op = ? AND plan IS NOT NULL', key, opId);
}

/** `ledger.how` 의 다른 쓰임 — 이 줄을 **만든 까닭**(`noteKnownCurrent` 가 줄을 만들 때 한 번 적고, 예정해도 떼지 않는다). 지금도 로그인에만 쓴 계정인가는 이 글자가 아니라 이력이 답한다(`LOGIN_ONLY`). */
const LOGIN_MARK = 'login';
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
 * 검증됨 — 예정 값을 현재 값으로 올리고 직전에 서버에 있던 값을 이전 값으로 내린다.
 *  · 이전 값 = 이번에 로그인에 쓴 값(`oldValue`) → 로그인하기 전에 이력에 남겨 둔 값(`known` — 결과를 나중에 검증으로 확정한 서버) → 원장의 현재 값.
 *    그 때문에 자리를 잃는 원장의 현재 값은(다른 값이면) 이력에 남긴다(`cur-replaced`).
 *  · 이 회차의 예정 값이 원장에 없어도(있어서는 안 되는 일이다) **보낸 값을 손에 들고 있으면**(`sentValue`) 그 값을 현재 값으로 적는다(v3.141 — 재현 s2: 예전에는 '원장 반영 실패' 메모만 남기고
 *    서버에 들어간 값을 버렸다). 그 자리에 있는 다른 회차의 예정 값 · 단계는 건드리지 않는다.
 *  · 값을 만든 방식(`method`)과 넣은 곳을 함께 적는다(정책 준수 현황의 재료 — 모르면 비우고, 그 화면이 이력의 회차에서 찾는다).
 * @param {{oldValue?:string|null, sentValue?:string|null, seen?:string|null, method?:string, at?:number, twin?:string}} [o] oldValue 이번에 로그인에 쓴 이전 값(몰랐으면 null) · sentValue 서버로 보낸 새 값(변경 단계의 결과를 적을 때만) · twin 같은 서버의 다른 통로의 기록 번호
 *   seen = 지금 포탈의 저장 계정에 있는 값의 지문(unsaved.js seenBefore — 저장할 것이 없으면 '' · 저장하지 않는 회차면 null). **확정과 같은 문장에서** 적는다 — 확정한 직후 꺼져도 ‘아직 적지 못함’ 이 남는다.
 *   others = 그 주소에 다른 VM 이 보이는 동안 저장 자리에 있던 값들의 지문(unsaved.js othersAt) — 확정과 같은 트랜잭션에서 보탠다(addOthers).
 */
export async function commitVerified(opId, campaign, key, account, { oldValue = null, sentValue = null, seen = null, others = [], method = '', at = now(), twin = null } = {}) {
  const db = await pwDb();
  const { sealed: sealedOld, issue } = await sealOldSoft(oldValue);
  let sealedSent = null; if (typeof sentValue === 'string' && sentValue) { try { sealedSent = sealAlways(sentValue); } catch { sealedSent = null; } }
  const before = await knownValue(opId, key, account); const past = await nextPast(db, key, account, [oldValue, before.ok ? before.value : null], seen);
  return db.tx(() => {
    const row = db.get(`SELECT cur, plan, plan_op, ip, ${OURS()} AS ours FROM ledger WHERE key = ? AND account = ?`, key, account);
    const mine = !!row?.plan && row.plan_op === opId; const next = mine ? row.plan : row ? sealedSent : null;
    if (!next) return { ok: false, reason: 'plan-missing' };
    const known = sealedOld ? null : knownRow(db, opId, key, account)?.value || null;
    const prev = sealedOld || known || (row.ours ? row.cur : null) || null;   // 다른 서버의 값은 이 서버의 이전 값이 아니다(이력에는 남긴다)
    if (issue) db.run('INSERT INTO ledger_hist (ts, key, account, op_id, event, by) VALUES (?,?,?,?,?,?)', now(), key, account, opId, OLD_ISSUE_EVENT[issue], '');
    if (row.cur && prev !== row.cur && !sameValue(row.cur, prev)) db.run('INSERT INTO ledger_hist (ts, key, account, op_id, event, value, by) VALUES (?,?,?,?,?,?,?)', now(), key, account, opId, 'cur-replaced', row.cur, '');
    db.run(`UPDATE ledger SET prev = ?, cur = ?, ${mine ? 'plan = NULL, plan_op = NULL, ' : ''}phase = ${mine || !row.plan ? "'verified'" : 'phase'}, campaign = ?, changed_at = ?, verified_at = ?, updated_at = ?, seen = ?, past = ?, how = ?, addr = ?, doubt = NULL WHERE key = ? AND account = ?`,
      prev, assertSealed(next), t(campaign, 80), at, now(), now(), seen == null ? null : seenMark(opId, seen), past, method ? howMark(at, method) : null, mine && row.ip ? addrMark(at, row.ip) : null, key, account);   // 다른 회차의 예정이 걸린 줄의 주소는 그 회차의 것이다 — 적지 않는다
    addOthers(db, key, account, others);
    const h = db.run('INSERT INTO ledger_hist (ts, key, account, op_id, event, value, by) VALUES (?,?,?,?,?,?,?)', now(), key, account, opId, 'verified', next, '');
    db.run('INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', SEEN_MARK, String(h.lastInsertRowid));
    db.run('DELETE FROM ledger_stale WHERE key = ? AND account = ?', key, account);   // 새 값이 검증됐다 — 예전 값의 '재검증 거부' 표지는 끝났다
    db.run('DELETE FROM reverify_sent WHERE key = ? AND account = ?', key, account);
    // 같은 서버의 **다른 기록**(다른 통로의 짝 · 번호가 다른 같은 서버 · twin = 회차 줄에 적힌 짝)이 들고 있는 이 계정의 현재 값은 이제 옛 값이다(v3.141 재현 XD-2: 두 통로가 같은 root 를 차례로 바꾸면 앞 줄의 틀린 값이 '검증됨' 으로 남았다)
    // 같은 서버일 수 있을 뿐인 기록에는 '바뀌었을 수 있음' 만 적는다(`records.maybeIn`)
    for (const x of maybeOf(db, key, twin)) if (kinship(x)) outdate(db, x.key, account, next, { sure: kinship(x) === 'sure', near: x.near === true });
    // prevIssue: 이전 값 기록의 문제('' = 없음) · hasPrevious: 이전 값 칸에 무엇이든 남았는가(봉인에 실패해도 원장의 직전 현재 값이 있으면 그것이 이전 값이 된다)
    return { ok: true, prevIssue: issue, hasPrevious: !!prev };
  });
}

/**
 * 회차를 만들며 **처음 알았거나 되돌아온 짝**(`records.saveRecs` 의 답) — 두 기록이 같은 계정의 다른 값을 들고 있으면 둘 다 지금 값일 수는 없다. 먼저 검증된 쪽에 '바뀌었을 수 있음' 만 적는다(`ledger.doubt` — 보이기만 한다).
 *   옛 값이라고 단정하지 않는 까닭: 나중에 검증된 쪽이, 그 주소에 전에 있던 다른 서버의 값일 수 있다. 짝을 적지 않던 판(v3.118 앞)의 자료는 이 자리에서만 드러난다(4차 반증 4B-2).
 */
export async function doubtPairs(pairs) {
  const db = await pwDb(); const pause = createYielder(); const at = now();
  const of = (key) => db.all("SELECT account, kind, cur, verified_at FROM ledger WHERE key = ? AND cur IS NOT NULL AND verified_at IS NOT NULL", key);
  for (const [a, b] of pairs) {
    const mine = of(a); const other = mine.length ? of(b) : [];
    for (const x of mine) for (const y of other) if (accountKey(/windows$/.test(x.kind) ? 'windows' : '', x.account) === accountKey(/windows$/.test(y.kind) ? 'windows' : '', y.account) && x.verified_at !== y.verified_at) {
      const [key, old, last] = x.verified_at < y.verified_at ? [a, x, y] : [b, y, x]; db.tx(() => outdate(db, key, old.account, last.cur, { sure: false, at }));
    }
    await pause();
  }
}
/** 이 회차가 로그인하기 전에 이력에 남겨 둔 값(`noteKnownCurrent`) — 그 뒤 이 회차가 이 계정을 새 값으로 확인했으면 끝난 것이다(없음). */
function knownRow(db, opId, key, account) {
  const h = db.get("SELECT id, ts, event, value FROM ledger_hist WHERE key = ? AND account = ? AND op_id = ? AND event IN ('known','verified') ORDER BY id DESC LIMIT 1", key, account, opId);
  return h?.event === 'known' && h.value ? h : null;
}
/** 이 회차가 보내기 직전에 이력에 남겨 둔 '점검에서 통한 값'(검증에서 거쳐 들어갈 값의 후보 — `runner.verifyInput`). 없거나 열지 못하면 ok:false. */
export async function knownValue(opId, key, account) {
  const h = knownRow(await pwDb(), opId, key, account);
  return h ? openStrict(h.value) : { ok: false, reason: 'empty' };
}
/**
 * 로그인에 **실제로 쓰인 값**을 원장의 현재 값 자리에 둔다(트랜잭션 안). 쓰는 곳: 그 값으로 들어간 결과(`noteLogin`) · 확인 필요와 검증 대기(`markCheck`) · 사람이 '미변경' 으로 정리함(`dropPlanSync` — 점검 때 통한 값).
 *  · 원장에 현재 값이 없던 서버면 그 값을 넣는다(둘 중 무엇이 맞는지 사람이 가릴 수 있게).
 *  · v3.116(점검 B3 — 재현): 원장의 현재 값(V1)이 거부되고 사람이 넣은 후보(X)로 로그인한 서버 — 예전에는 X 를 어디에도 적지 않아, 뒤늦게 검증되면 이전 값 칸에 낡은 V1 이 남고
 *    회차를 닫으면 후보도 지워져 **서버에 실제로 있던 값 X 가 포탈에서 사라졌다**(바로 '변경됨' 이 된 경로는 X 를 이전 값으로 남긴다 — 두 경로가 어긋났다).
 *    로그인에 실제 쓴 값이 원장의 현재 값과 다르면 X 를 현재 값 자리에 두고, V1 은 값 있는 이력(cur-replaced)으로 내린다. 예정 값은 그대로다.
 *    작전 · 변경 · 검증 시각은 V1 의 것이라 비운다 — X 는 이 포탈이 바꾸고 검증한 값이 아니다('끝난 서버' 질의에 걸리지 않게 · B4). 예정 값이 없는 줄이면 단계도 '검증됨' 이 아니다.
 *    못 연 현재 값은 건드리지 않는다(E4 — 견줄 수 없다).
 * @param {{at?:number}} o at = 그 값이 통한 때(기본 지금) — 그보다 **뒤에** 같은 서버의 다른 줄이 바꿨다는 표지는 남긴다(사람이 '미변경' 으로 정리할 때 되돌아오는 값은 보내기 전에 통하던 값이다)
 * @returns {boolean} 원장의 현재 값을 다른 값으로 바꿨는가
 */
function putCurrent(db, opId, key, account, curSealed, { sealedOld, oldValue, issue, at = now() }) {
  if (!sealedOld) return false;
  if (!curSealed) { db.run('UPDATE ledger SET cur = ? WHERE key = ? AND account = ?', sealedOld, key, account); return false; }
  if (issue) return false;
  const o = openStrict(curSealed);
  if (o.ok) db.run('UPDATE ledger SET doubt = NULL WHERE key = ? AND account = ? AND doubt <= ?', key, account, at);   // 통한 값을 안다 — 같은 값이면 바뀌지 않은 것이고, 다른 값이면 아래에서 자리를 바꾼다
  if (o.ok && o.value === oldValue) db.run("DELETE FROM ledger_stale WHERE key = ? AND account = ? AND why IN ('elsewhere','other-server') AND ts <= ?", key, account, at);   // 다른 줄에서 바뀌었거나 다른 서버의 것이라고 본 값이 지금 통한다 — 그렇지 않았다
  if (!o.ok || o.value === oldValue) return false;
  db.run('INSERT INTO ledger_hist (ts, key, account, op_id, event, value, by) VALUES (?,?,?,?,?,?,?)', now(), key, account, opId, 'cur-replaced', curSealed, '');
  db.run("UPDATE ledger SET cur = ?, campaign = NULL, changed_at = NULL, verified_at = NULL, phase = CASE WHEN plan IS NULL THEN 'none' ELSE phase END, updated_at = ? WHERE key = ? AND account = ?", sealedOld, now(), key, account);
  db.run("DELETE FROM ledger_stale WHERE key = ? AND account = ? AND (COALESCE(why, '') != 'elsewhere' OR ts <= ?)", key, account, at);   // 거부 표지는 V1 의 것이다 — X 는 실제로 로그인됐다
  return true;
}

/**
 * 그 값(암호문)이 통한 때(at)보다 **뒤에** 같은 서버의 다른 기록이 이 계정을 다른 값으로 바꿔 확인했는가(동기) — 'sure' 지금도 같은 서버에서 · 'maybe' 이어진 기록에서 · 'near' 같은 서버일 수 있을 뿐인 기록에서만(`records.kinship` · `maybeIn`) · '' 아니다.
 *   재현 5F-2: 앞 줄이 바꿀 때 뒤 줄에는 현재 값이 없어 옛 값 표지를 달 것이 없었고, 그 뒤에 점검 때의 값이 표지 없이 '현재 값' 으로 적혔다 — 원장 화면이 서버와 다른 값을 내주고, 다음 분기 점검이 그 값을 맨 먼저 넣었다.
 */
function changedLater(db, key, account, sealed, { at, twin, family }) {
  if (at == null) return '';
  const hit = maybeOf(db, key, twin).filter((x) => kinship(x) && db.all('SELECT account, cur FROM ledger WHERE key = ? AND cur IS NOT NULL AND verified_at > ?', x.key, at)
    .some((r) => accountKey(family, r.account) === accountKey(family, account) && !sameValue(r.cur, sealed))).map((x) => (x.near ? 'near' : kinship(x)));
  return ['sure', 'maybe', 'near'].find((k) => hit.includes(k)) || '';
}

/**
 * **보내기 직전** — 사전 점검에서 통한 값을 남긴다(v3.141 — 재현 `pwrotateHunt3123d`).
 * 예전에는 결과가 돌아온 뒤에만 이전 값을 적었다: 결과를 받지 못한 서버(엣지 회신 없음 · 시한)는 나중에 검증이 확정해도 이전 값 칸이 비고, 회차를 닫으면 후보까지 지워져
 * **서버에 실제로 있던 값이 포탈 어디에도 남지 않았다**(바뀌지 않은 서버라면 들어갈 값을 잃는다). 단계 · 예정 값은 건드리지 않는다.
 *  · 이 회차의 예정 값이 있는 줄에 적는다. `row` 를 주면(이 회차가 **바꾸지 않는** 로컬 로그인 계정 — v3.141 재현 C6) 줄이 없을 때 새로 만들고, 예정 값이 없는 줄에도 적는다: 그 값이 없으면
 *    회차를 닫아 후보가 지워진 뒤 결과 모르는 서버 · 재검증이 거쳐 들어갈 길을 잃는다. 다른 회차의 예정 값이 있는 줄은 건드리지 않는다(그 회차가 스스로 남긴다).
 *  · 원장의 현재 값이 비었으면 그 자리에 둔다. **다른 값이 있으면 덮지 않고 이력에만 남긴다**(`known` — 재현 s1 · s1b): 점검은 며칠 전의 일일 수 있다. 그 뒤 서버의 값이 바뀌었으면
 *    (스냅샷 되돌림 · 다른 회차) 덮어쓴 원장의 값이 바로 서버의 값이고, 화면에서 열 길이 없는 이력으로만 남았다. 로그인으로 확인되면 그때 자리를 바꾼다(`noteLogin`).
 *  · 그 뒤에 같은 서버의 다른 줄이 이 계정을 바꿔 확인했으면 남기지 않는다(`changedLater` — 옛 값이고, 그 줄의 이전 값으로 이미 남아 있다). 같은 서버일 수 있을 뿐인 줄이면 남기고 '바뀌었을 수 있음' 을 함께 적는다 —
 *    주소만 같은 다른 서버가 먼저 바뀌면, 이 서버에 있던 값이 어디에도 남지 않은 채 변경이 나갔다(재현 L-1b).
 *  · 남기지 못해도 변경을 막지 않는다(부르는 쪽 — 이전 값 하나 때문에 회차를 세우지 않는다. 봉인 자체가 안 되는 상태는 묶음마다 보는 `vaultOk` 가 먼저 막는다).
 * @param {{at?:number|null, row?:{name?:string, ip?:string, corp?:string, kind?:string}|null, twin?:object|null, family?:string}} [o] at = 그 값이 통한 시각(사전 점검) · row = 이 회차가 바꾸지 않는 계정의 줄 재료 · twin = 회차 줄에 적힌 짝(`records.hintOf`)
 */
export async function noteKnownCurrent(opId, key, account, value, { at = null, row: make = null, twin = null, family = '' } = {}) {
  const db = await pwDb();
  const { sealed: sealedOld, issue } = await sealOldSoft(value);
  if (!sealedOld || issue) return false;
  return db.tx(() => {
    const row = db.get('SELECT cur, plan, plan_op FROM ledger WHERE key = ? AND account = ?', key, account);
    if (row?.plan ? row.plan_op !== opId : !make) return false;
    const later = changedLater(db, key, account, sealedOld, { at, twin, family }); if (later === 'sure') return false;
    const doubt = () => { if (!later) return; db.run('UPDATE ledger SET doubt = ?, doubt_near = ? WHERE key = ? AND account = ?', now(), later === 'near' ? 1 : null, key, account); db.run('INSERT INTO ledger_hist (ts, key, account, op_id, event, by) VALUES (?,?,?,?,?,?)', now(), key, account, null, 'cur-doubt', ''); };
    if (!row) {
      db.run('INSERT INTO ledger (key, account, name, ip, corp, kind, cur, phase, updated_at, how) VALUES (?,?,?,?,?,?,?,?,?,?)', key, account, t(make.name), t(make.ip, 64), t(make.corp, 128), t(make.kind, 24), assertSealed(sealedOld), 'none', now(), LOGIN_MARK); doubt();
      return true;
    }
    if (!row.cur) { putCurrent(db, opId, key, account, null, { sealedOld, oldValue: value, issue }); doubt(); return true; }
    if (sameValue(row.cur, sealedOld) || sameValue(knownRow(db, opId, key, account)?.value, sealedOld)) return true;   // 이미 남아 있다
    db.run('INSERT INTO ledger_hist (ts, key, account, op_id, event, value, by) VALUES (?,?,?,?,?,?,?)', Number(at) || now(), key, account, opId, 'known', sealedOld, '');
    return true;
  });
}

/**
 * 변경 단계에서 **실제로 들어간 값**으로 원장의 현재 값을 맞춘다(v3.141). 바꾸지 못한 서버(정책 거절 · 되돌림)와 이 회차가 바꾸지 않는 로그인 계정도 — 그 값이 지금 서버의 값이다.
 *  · 원장에 줄이 있는 계정만이다(줄을 만드는 곳은 `planValues` 와 `noteKnownCurrent` 둘 — 디렉터리 계정의 비밀번호를 서버마다 모으지 않는다). 현재 값이 빈 줄은 이 회차의 예정 값이 있을 때만 채운다.
 *  · 같은 서버 잠금(`runner.serverKeysOf` — 대상 자신) 안에서 부른다 — 다른 회차가 그 사이에 바꾼 값을 낡은 결과로 덮지 않는다.
 *  · **지금도 같은 서버인 다른 기록**이 그보다 먼저 확인해 둔 다른 값은 옛 값이다 — 표지를 단다(`stale.outdate`). 재현 6B-5: 포탈이 바꾼 로그인 계정을 사람이 서버에서 다시 바꿨고, 다른 등록 줄의 회차가 그 값으로 들어갔는데도 두 줄 모두
 *    '난수 적용됨' 이었다. 이 서버의 로컬 계정이라고 아는 것만이다(원장에 줄이 있다 · root) — 디렉터리 계정은 그 서버의 비밀번호가 아니다.
 *    **이름까지 같은 기록만이다**(named — 번호만 다른 것은 늘 그렇다): 다른 값으로 들어갔다는 것은 다른 서버라는 말일 수도 있다. 주소만 같은 다른 서버(포트를 넘겨주는 주소 · 나눠 쓰는 주소)의 회차가 지나가면 이 서버의 **맞는** 값이
 *    옛 값이 되어 점검이 막히고 재검증을 건너뛰었다(재현 F-3). 이름이 다르게 적힌 같은 서버에는 표지가 없다(배포판의 답).
 * @param {Array<{account:string, fp:string, result:string}>} attempts 정제한 시도 기록 @param {Map<string,string>} fpValue 지문 → 값(보낸 것만)
 */
export async function noteLogin(opId, key, attempts, fpValue) {
  const db = await pwDb(); const seen = new Set(); let near = null; const x = db.get('SELECT name, ref, started_at FROM op_targets WHERE op_id = ? AND key = ?', opId, key);
  for (const a of Array.isArray(attempts) ? attempts : []) {
    if (a?.result !== 'ok' || typeof a.account !== 'string') continue;
    const account = a.account === 'su:root' ? 'root' : a.account; const value = fpValue?.get(a.fp);
    if (!value || seen.has(account)) continue;
    seen.add(account);
    const { sealed: sealedOld, issue } = await sealOldSoft(value);
    if (!sealedOld || issue) continue;
    db.tx(() => {
      const row = db.get('SELECT cur, plan, plan_op FROM ledger WHERE key = ? AND account = ?', key, account);
      if (row?.cur || (row?.plan && row.plan_op === opId)) putCurrent(db, opId, key, account, row.cur, { sealedOld, oldValue: value, issue });
      if (!x || (!row && account !== 'root')) return;
      near ??= relatedOf(db, key, hintOf(key, x.name, jparse(x.ref, {}))).filter((r) => kinship(r) === 'sure');
      for (const r of near) outdate(db, r.key, account, sealedOld, { sure: true, at: x.started_at, past: true, login: true });
    });
  }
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
    const replaced = putCurrent(db, opId, key, account, row.cur, { sealedOld, oldValue, issue });
    db.run("UPDATE ledger SET phase = 'check', updated_at = ? WHERE key = ? AND account = ?", now(), key, account);
    db.run('INSERT INTO ledger_hist (ts, key, account, op_id, event, by) VALUES (?,?,?,?,?,?)', now(), key, account, opId, t(event, 24), '');
    return { ok: true, prevIssue: issue, hasCurrent: !!(row.cur || sealedOld), replacedCurrent: replaced };
  });
}

/**
 * 재검증에서 원장의 현재 값이 **거부**됐다(반증 v3.94-7) — 원장 값은 그대로 두되(사람이 가린다) '끝난 서버' 판정에서 뺀다.
 * 표지는 따로 둔 표(ledger_stale)다: 다음 회차가 이 서버를 건너뛰지 않고, 공통 계정 갱신의 '전부 검증됨' 에도 들어가지 않는다.
 * 지우는 길은 셋이다: 새 값 검증(`commitVerified`) · 다른 값으로 실제로 들어감(`putCurrent`) · 사람이 다시 검증해 그 값이 통함(`clearStale`). 주기 재검증은 '확인 필요' 가 된 서버를 다시 보지 않는다.
 */
export async function markStale(opId, key, account) {
  const db = await pwDb();
  return db.tx(() => {
    if (!db.get("SELECT 1 AS x FROM ledger WHERE key = ? AND account = ? AND phase = 'verified' AND plan IS NULL", key, account)) return false;
    const had = db.get('SELECT 1 AS x FROM ledger_stale WHERE key = ? AND account = ?', key, account);
    db.run('INSERT INTO ledger_stale (key, account, ts, op_id) VALUES (?,?,?,?) ON CONFLICT(key, account) DO UPDATE SET ts = excluded.ts, op_id = excluded.op_id', key, account, now(), opId || null);   // 다른 등록 · 통로에서 바뀐 것을 알면 그 까닭(why)은 둔다 — 거부는 그 결과다
    if (!had) db.run('INSERT INTO ledger_hist (ts, key, account, op_id, event, by) VALUES (?,?,?,?,?,?)', now(), key, account, opId || null, 'reverify-reject', '');
    return true;
  });
}
/**
 * 같은 서버의 다른 등록 · 통로에서 바뀐 계정들(원장의 이름 → 그것을 안 때) — 이 줄이 아는 그 값은 옛 값이다(`stale.outdate` 의 표지). 동기.
 *   `changed` = **이 포탈이 바꿔 확인한 것만**. 다른 값으로 로그인된 것뿐인 표지는 뺀다: 사람이 서버를 원장의 값으로 되돌렸으면 그 표지가 틀린 말이 되는데, 재검증이 그 값을 보내지 않던 판은 사람이 몇 번을 눌러도 확인하지 못했다(7차 재현).
 */
export const elsewhereIn = (db, key, { changed = false } = {}) => new Map(db.all(`SELECT account, ts FROM ledger_stale WHERE key = ? AND why = 'elsewhere'${changed ? ' AND login IS NULL' : ''}`, key).map((r) => [r.account, r.ts]));
/** 원장의 지금 값이 다른 서버의 것으로 보이는 계정들(`oldRecs.js` 가 붙인 표지) — `currentValue` 가 내주지 않는 까닭이다. */
export const foreignIn = (db, key) => new Set(db.all("SELECT account FROM ledger_stale WHERE key = ? AND why = 'other-server'", key).map((r) => r.account));
/** 질의 조각 — 별칭 a 의 (서버, 계정)을 이 회차가 바꿨고 뒤 회차가 다시 바꾸지 않았다(op = 회차 번호 — 기본은 첫 자리 · unsaved.js MINE 과 같은 기준). */
const LAST_BY = (a, op = '?') => `EXISTS (SELECT 1 FROM ledger_hist h WHERE h.op_id = ${op} AND h.key = ${a}.key AND h.account = ${a}.account AND h.event = 'verified' AND NOT EXISTS (SELECT 1 FROM ledger_hist n WHERE n.key = h.key AND n.account = h.account AND n.event = 'verified' AND n.id > h.id AND n.op_id IS NOT h.op_id))`;
/** 이 회차가 마지막으로 바꾼 계정(이름). */
export async function changedIn(opId, key) { const db = await pwDb(); return db.all(`SELECT l.account AS account FROM ledger l WHERE l.key = ? AND ${LAST_BY('l')} ORDER BY l.account`, key, opId).map((r) => r.account); }
/**
 * 질의 조각 — 별칭 t 의 대상(op_targets)에 이 회차가 바꾼 계정이 **지금도 그 값으로** 남아 있는가: 뒤 회차가 다시 바꾸지 않았고, 원장의 값을 믿지 않는다는 표지(거부 · 다른 등록에서 바뀜 · 다른 서버의 값)가 없다. 다른 값으로 로그인된 것뿐인 표지는 있어도 된다 — 되돌렸는지는 넣어 봐야 안다.
 *   재검증이 볼 서버는 이것으로 고른다(`runner.RECHECK`) — 대상의 상태로 고르면 계정 하나만 바뀐 서버가 빠진다.
 */
export const CHANGED_HERE = (t) => `EXISTS (SELECT 1 FROM ledger l WHERE l.key = ${t}.key AND ${LAST_BY('l', `${t}.op_id`)} AND ${SURE('l')})`;
/** 그 계정들(이름 · 동기). */
export const changedHere = (db, opId, key) => db.all(`SELECT l.account AS account FROM ledger l WHERE l.key = ? AND ${LAST_BY('l')} AND ${SURE('l')} ORDER BY l.account`, key, opId).map((r) => r.account);
/** 이 회차가 **마지막으로** 바꾼 계정 가운데 지금 거부 표지가 있는 것(이름 · 마지막 거부 시각) — 재검증 메모의 재료. 뒤 회차가 다시 바꾼 계정의 거부는 그 회차의 일이다(unsaved.js MINE 과 같은 기준). `now` = 이번 재검증이 거부당한 계정(이름) — 표지의 까닭이 다른 것(다른 줄의 로그인)이어도 거부다. */
export async function staleIn(opId, key, now = []) {
  const db = await pwDb();
  return db.all(`SELECT st.account AS account, st.ts AS ts FROM ledger_stale st WHERE st.key = ? AND (COALESCE(st.why, '') = '' OR st.account IN (SELECT value FROM json_each(?))) AND ${LAST_BY('st')} ORDER BY st.account`, key, JSON.stringify([...now]), opId);   // 다른 등록 · 통로에서 바뀐 것(why)은 거부가 아니다
}
/** 이 서버에서 거부 표지가 있는 계정들. */
export async function staleOf(key) { const db = await pwDb(); return new Set(db.all('SELECT account FROM ledger_stale WHERE key = ?', key).map((r) => r.account)); }
/** 그 계정의 원장 값에 낡음(거부) 표지가 있는가. */
export async function isStale(key, account) { const db = await pwDb(); return !!db.get('SELECT 1 AS x FROM ledger_stale WHERE key = ? AND account = ?', key, account); }
export async function clearStale(key, account) { return unstale(await pwDb(), key, account); }
/** 원장의 현재 값이 서버에서 통했다 — '바뀌었을 수 있음' 을 거둔다. 보이기만 하는 말이라 도는 회차의 판정이 바뀌지 않는다(점검도 부른다). */
const undoubt = (db, key, account) => db.run('UPDATE ledger SET doubt = NULL WHERE key = ? AND account = ? AND doubt IS NOT NULL', key, account);
/** 원장의 현재 값이 서버에서 통했다 — 믿지 않던 표지와 '바뀌었을 수 있음' 을 함께 거둔다. @returns {boolean} 표지가 있었는가 */
function unstale(db, key, account) {
  undoubt(db, key, account);
  return db.run('DELETE FROM ledger_stale WHERE key = ? AND account = ?', key, account).changes > 0;
}
/** 질의 조각 — '재검증 거부 표지가 없는' 원장 행(별칭 a). 끝난 서버 · 끝난 계정을 묻는 곳은 전부 이것을 붙인다. */
export const NOT_STALE = (a = 'ledger') => `NOT EXISTS (SELECT 1 FROM ledger_stale st WHERE st.key = ${a}.key AND st.account = ${a}.account)`;
/** 질의 조각 — 표지가 없거나, 있어도 다른 줄의 **로그인**만 근거이고 그 뒤에 거부되지 않은(`login` = `ts` — stale.js 머리말) 행(별칭 a). 재검증할 것을 고를 때만 쓴다(끝난 서버를 묻는 곳은 `NOT_STALE`). */
const SURE = (a) => `NOT EXISTS (SELECT 1 FROM ledger_stale st WHERE st.key = ${a}.key AND st.account = ${a}.account AND st.login IS NOT st.ts)`;
/**
 * 질의 조각 — 현재 값이 **사람이 후보로 적었던 값**인 행(별칭 a): 로그인된 값을 남겨 둔 것이고(`noteKnownCurrent` · `noteLogin` · 바뀌지 않았다고 사람이 정리한 값), 이 포탈이 바꿔 넣은 값도(`changed_at`) 결과를 모르는 변경의 이전 값도(`markCheck` — 배포판도 적던 것이다) 아니다.
 *   이번 후보에 없으면 사람이 뺀 것이므로 후보를 다 넣은 뒤에 넣는다(`ops.buildTargetInput`). '로그인에만 썼다'(`LOGIN_ONLY`)로 가르던 판은 바꾸려다 만 계정(계획만 하고 닫은 회차 · 정책이 거절한 회차)의 옛 값을 맨 앞에 넣었다(7차 재현).
 */
export const TYPED = (a = 'ledger') => `(${a}.changed_at IS NULL AND NOT EXISTS (SELECT 1 FROM ledger_hist h WHERE h.key = ${a}.key AND h.account = ${a}.account AND h.event IN ('check','verify-pending')
  AND h.id > COALESCE((SELECT MAX(r.id) FROM ledger_hist r WHERE r.key = ${a}.key AND r.account = ${a}.account AND r.event = 'cur-replaced'), 0)))`;
/**
 * 질의 조각 — **로그인에만 쓴** 계정의 줄(별칭 a): `noteKnownCurrent` 가 거쳐 들어갈 값을 남기려고 만든 줄이고, **이 포탈이 그 계정을 예정하거나 바꾼 이력이 하나도 없다**. 서버의 상태를 셀 때(정책 준수 · 대상 탭의 '전부 바뀜')는 계정으로 치지 않는다 —
 *   세던 때는 root 만 바꾸는 회차를 돌린 서버가 모두 '변경 기록 없음' 이 됐다(5B 재현). 바꾸려다 못 바꾼 계정은 센다(빼면 거짓 준수다).
 *  · 붙이고 떼는 표지로 답하지 않는다(6B-6 재현): 예정할 때 표지를 떼던 판은, 표지를 모르는 배포판이 그 계정을 예정했다 못 바꾼 서버를 다시 올린 뒤 '난수 적용됨' 이라 했다. 이력은 어느 판이든 예정과 같은 트랜잭션에서 남긴다.
 *  · 이력이 정리된 뒤에도 같은 답이다(prune.js): 열린 회차의 이력은 지우지 않고, 닫은 회차가 버린 예정 값 · 확정한 값의 줄은 그 뒤에 검증된 값이 있을 때만 지운다 — 어느 쪽이든 하나는 남는다.
 *  · 증거가 아닌 것: 로그인이 남긴 값('known' · 'cur-replaced') · 표지의 이력('cur-*') · 열람.
 */
export const LOGIN_ONLY = (a = 'ledger') => `(${a}.how IS '${LOGIN_MARK}' AND NOT EXISTS (SELECT 1 FROM ledger_hist h WHERE h.key = ${a}.key AND h.account = ${a}.account AND h.event IN (${PLANNED_SQL})))`;
/** 질의 조각 — 원장의 현재 값이 **다른 서버의 것**이라는 표지가 없는 행(별칭 a). */
const OURS = (a = 'ledger') => `NOT EXISTS (SELECT 1 FROM ledger_stale st WHERE st.key = ${a}.key AND st.account = ${a}.account AND st.why = 'other-server')`;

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
 * 주기(자동) 재검증이 이 서버에 **보내면 안 되는 값**인가 — 판정은 이 함수 하나(확인할 계정 · 경유할 계정이 함께 쓴다).
 *  · 이 기록에서 한 번이라도 거부됐거나(그 계정으로든 su 로든) 낡음 표지가 붙은 원장의 현재 값. 경유할 계정에는 낡음 표지를 순서에만 쓰던 판은 su 로 거부된 root 값을 경유 로그인으로 다시 보냈다(재현).
 *  · **넣었는데 통했다는 답이 없는 값**: 답을 받지 못했거나 가리지 못한 시도(보류 — 어느 회차의 것이든. sudo 에 물은 것 · 서버가 맞다고 밝힌 것(두 단계 인증 — 'more')은 뺀다) · 재검증이 보냈는데 통과를 확인하지 못한 것 · 같은 서버의 다른 기록(`near`)에서 거부된 것.
 *    4차 반증 재현: 다른 회차의 점검이 답을 잃은 값 · su 가 거부라고 말하지 않는 서버의 값 · 등록을 지웠다 다시 한 서버의 앞 번호에서 거부된 값이 자동으로 한 번 더 나가, 한 시도 창에 상한을 넘겼다.
 *    그 뒤에 그 값이 통했으면(어느 이름 · 어느 기록으로든) 풀린다. 지금 값이면 그 값이 확정되기 **전의** 것은 치지 않는다(그때는 서버에 그 값이 없었다).
 * @param {Set<string>} rejected attemptState 의 `rejected`(계정은 대조 열쇠다 — 같은 `family` 를 준다) @param {string[]} [near] **지금도 같은 서버인** 다른 기록의 번호(`records.relatedOf` 의 now)
 * @returns {Promise<(account:string, fp:string, isCurrent:boolean) => boolean>} isCurrent = 원장의 현재 값인가
 */
export async function autoHold(key, rejected, family = '', near = []) {
  const db = await pwDb(); const k = (a) => accountKey(family, a); const one = (a, fp) => `${k(String(a).replace(/^su:/, ''))}\n${fp}`;   // su 로 넣은 값도 그 계정의 값이다
  const stale = await staleOf(key); const open = new Map(); const good = new Map(); const last = (m, r) => { const id = one(r.account, r.fp); if (r.ts > (m.get(id) || 0)) m.set(id, r.ts); };
  for (const x of new Set([key, ...near])) {
    for (const r of db.all('SELECT ts, account, fp, result FROM attempts WHERE key = ?', x)) if (r.result !== 'reject') last(good, r); else if (x !== key) last(open, r);   // 이 기록의 거부는 `rejected` 가 이름마다 따로 본다(원격 로그인이 막힌 서버는 맞는 root 값도 거부한다)
    for (const r of db.all("SELECT COALESCE(put_at, ts) AS ts, account, fp FROM attempt_holds WHERE key = ? AND kind NOT IN ('sudo', 'more') UNION ALL SELECT ts, account, fp FROM reverify_sent WHERE key = ?", x, x)) last(open, r);   // 적은 때로 견준다 — `ts` 는 시한의 끝(앞날)일 수 있다(holds.js)
  }
  const since = new Map(db.all('SELECT account, verified_at FROM ledger WHERE key = ? AND cur IS NOT NULL AND verified_at IS NOT NULL', key).map((r) => [k(r.account), r.verified_at]));
  return (account, fp, isCurrent) => (isCurrent && stale.has(account)) || rejected.has(`${k(account)}\n${fp}`) || rejected.has(`${k(`su:${account}`)}\n${fp}`)
    || (open.get(one(account, fp)) || 0) > Math.max(good.get(one(account, fp)) || 0, isCurrent ? since.get(k(account)) || 0 : 0);
}

/** 바뀌지 않은 것이 확실할 때만 — 예정 값을 거둔다(미변경: 후보 불일치 · 닿지 못함 · 변경 거절 · 되돌림 성공). */
export async function dropPlan(opId, key, account, event = 'unchanged') { return dropPlanSync(await pwDb(), opId, key, account, event); }
export function dropPlanSync(db, opId, key, account, event = 'unchanged') {
  return db.tx(() => {
    const row = db.get('SELECT plan, plan_op, cur, verified_at FROM ledger WHERE key = ? AND account = ?', key, account);
    if (!row || row.plan_op !== opId) return false;
    // 사람이 '바뀌지 않았다' 고 했다 — 서버의 값은 보내기 직전에 통하던 값이다. 원장의 현재 값이 그보다 먼저 검증된 다른 값이면 자리를 바꾼다(낡은 값은 이력에 남는다)
    if (event === 'manual-unchanged') {
      const k = knownRow(db, opId, key, account); const o = k && k.ts > (Number(row.verified_at) || 0) ? openStrict(k.value) : null;
      if (o?.ok) putCurrent(db, opId, key, account, row.cur, { sealedOld: k.value, oldValue: o.value, issue: '', at: k.ts });
    }
    if (row.plan) db.run('INSERT INTO ledger_hist (ts, key, account, op_id, event, value, by) VALUES (?,?,?,?,?,?,?)', now(), key, account, opId, t(event, 24), row.plan, '');   // 쓰지 않은 값도 이력에는 남긴다
    // '검증됨' 은 그 현재 값을 이 포탈이 검증했을 때만이다(v3.141 — 재현 s3 · s14: 현재 값이 있다는 것만으로 '검증됨' 이라 해, 한 번도 바꾸지 못한 서버가 원장 탭에서 '변경 · 검증됨' 으로 셌다)
    const now2 = db.get('SELECT cur, verified_at FROM ledger WHERE key = ? AND account = ?', key, account);
    db.run('UPDATE ledger SET plan = NULL, plan_op = NULL, phase = ?, updated_at = ? WHERE key = ? AND account = ?', now2.cur && now2.verified_at ? 'verified' : 'none', now(), key, account);
    return true;
  });
}

/** 아직 서버로 보내지 않은 예정 값만 거둔다(동기 — 트랜잭션 안). 보냄 · 확인 필요로 남은 값은 건드리지 않는다. */
export function dropPlannedSync(db, opId, key, account, event = 'unchanged') {
  if (!db.get("SELECT 1 AS x FROM ledger WHERE key = ? AND account = ? AND plan_op = ? AND phase = 'planned' AND plan IS NOT NULL", key, account, opId)) return false;
  return dropPlanSync(db, opId, key, account, event);
}

/** 예정 값 꺼내기(실행 직전 · 메모리에서만 쓴다). */
export async function plannedValue(opId, key, account) {
  const db = await pwDb();
  const row = db.get('SELECT plan, plan_op FROM ledger WHERE key = ? AND account = ?', key, account);
  if (!row?.plan || row.plan_op !== opId) return { ok: false, reason: 'plan-missing' };
  return openStrict(row.plan);
}
/**
 * 현재 값 꺼내기(다음 회차의 첫 후보 · 재검증 · 공통 값 갱신). **다른 서버의 값**이라는 표지가 있으면 주지 않는다(`oldRecs.js` — 포탈이 스스로 서버에 넣을 값을 꺼내는 길은 여기 하나다. 사람은 열람으로 본다).
 */
export async function currentValue(key, account) {
  const db = await pwDb();
  const row = db.get(`SELECT cur, ${OURS()} AS ours FROM ledger WHERE key = ? AND account = ?`, key, account);
  if (!row?.cur) return { ok: false, reason: 'empty' };
  return row.ours ? openStrict(row.cur) : { ok: false, reason: 'other-server' };
}
/** 이 서버의 것인 현재 값이 원장에 있는가(값은 열지 않는다). */
export const hasCurrent = (db, key, account) => !!db.get(`SELECT 1 AS x FROM ledger WHERE key = ? AND account = ? AND cur IS NOT NULL AND ${OURS()}`, key, account);

/**
 * 같은 서버의 **다른 번호의 기록**(`records.peersOf` — 지웠다 다시 등록한 줄)이 들고 있는 이 계정의 지금 값(없으면 null). 이 기록에 쓸 만한 현재 값이 없을 때만(없음 · 낡음 표지) — 후보로 한 번 넣어 볼 값이고,
 *  맞으면 그 로그인이 이 기록에 적는다(`noteLogin`). 표지와 걸린 예정이 없고, 이어진 기록에서 바뀌었을 수 있다는 말도 없는 검증된 값 가운데 가장 최근 것 하나다. 같은 서버일 수 있을 뿐인 기록의 의심은 보지 않는다(`stale.DOUBTED_KIN`) — 보던 판은 다시 등록한 줄에 맞는 앞 비밀번호를 내주지 않아 점검이 불일치로 끝났다(8차 재현).
 */
export async function peerValue(key, account, family, peers) {
  const db = await pwDb(); const k = (a) => accountKey(family, a); let best = null;
  if (db.get(`SELECT 1 AS x FROM ledger WHERE key = ? AND account = ? AND cur IS NOT NULL AND ${NOT_STALE()}`, key, account)) return null;
  for (const p of peers) for (const r of db.all(`SELECT account, cur, verified_at FROM ledger WHERE key = ? AND phase = 'verified' AND plan IS NULL AND cur IS NOT NULL AND ${NOT_STALE()} AND NOT ${DOUBTED_KIN()}`, p)) if (k(r.account) === k(account) && (!best || r.verified_at > best.verified_at)) best = r;
  const v = best && openStrict(best.cur);
  return v?.ok ? v.value : null;
}
/**
 * 이 계정의 이 값이 **이 포탈이 바꿔 넣은 값**으로 다른 기록(near)에 적혀 있는가(동기). 견주기만 한다 — 그쪽의 값을 내주지 않는다.
 *   '사람이 적었던 값이다'(`TYPED`)는 **이 번호의** 이력만 본다. 다시 등록했거나 · 주소나 포트를 고쳤거나 · 다른 통로로 이어 간 서버에는 이 번호에서 바꾼 이력이 없어, 포탈이 바꾼 값을 '사람이 뺀 후보' 로 읽었다(재현 F-2 — `ops.buildTargetInput`).
 *   근거는 **값이 같다는 것**이다 — 그래서 '같은 서버일 수 있는 기록'(시도 횟수를 함께 세는 범위 — `records.nearOf`)이면 된다. 표지가 있는 값(거부됐다 · 다른 기록에서 바뀌었다)은 근거가 아니다.
 */
export const madeElsewhere = (db, near, account, family, value) => near.some((key) => db.all(`SELECT account, cur FROM ledger WHERE key = ? AND changed_at IS NOT NULL AND cur IS NOT NULL AND ${NOT_STALE()}`, key)
  .some((r) => { if (accountKey(family, r.account) !== accountKey(family, account)) return false; const o = openStrict(r.cur); return o.ok && o.value === value; }));

/**
 * 이 서버의 원장에 있는 계정 이름의 **표기**(대조 열쇠 → 원장의 글자 — v3.141). Windows 만: 이름의 대소문자를 가리지 않으므로, 회차에 다르게 적은 이름을 원장의 표기로 맞춘다
 * (현재 값을 찾고 · 같은 계정이 원장에 두 줄로 갈리지 않게). 옛 판이 이미 두 줄로 남긴 서버는 현재 값이 있고 가장 최근에 검증된 줄의 표기를 쓴다. Linux · 장비는 빈 표(글자 그대로).
 * `opId` 를 주면 **그 회차의 예정 값이 있는 줄**이 먼저다 — 옛 판이 다른 표기로 새 값을 만들어 둔 회차(업그레이드를 걸친 회차)가 자기 예정 값을 잃지 않게.
 * @returns {Promise<Map<string, string>>}
 */
export async function accountSpelling(key, family, opId = '') {
  const out = new Map();
  if (family !== 'windows') return out;
  const db = await pwDb();
  for (const r of db.all('SELECT account FROM ledger WHERE key = ? ORDER BY (plan IS NOT NULL AND plan_op = ?) DESC, (cur IS NOT NULL) DESC, COALESCE(verified_at, 0) DESC, COALESCE(updated_at, 0) DESC, account', key, String(opId || ''))) { const k = accountKey(family, r.account); if (!out.has(k)) out.set(k, r.account); }
  return out;
}

/**
 * `ledger.seen` — `<확정한 회차>|<확정할 때 포탈에 있던 값의 지문들>`. 지문 앞의 ‘=’ 는 ‘포탈에 적은 것을 확인했다’ 이다(적을 것이 없었으면 빈 글자). 지문은 확인한 뒤에도 남긴다 — 이전 값을 원장이 모르는 계정(다른 계정으로 들어가 바꾼 계정)도 ‘바꾸기 전으로 돌아감’ 을 알아야 한다. 이 회차의 표지가 아니면(칸이 없던 판이 확정 · 저장하지 않는 회차) null = 모름.
 *   ‘확인함’ 과 ‘모름’ 을 둘 다 빈 칸으로 두던 판은 저장까지 끝난 서버를 옛 값으로 되돌렸을 때 ‘저장하지 못한 서버’ 라고 했고, 회차를 적지 않던 판은 이전 판이 다시 바꾼 서버에 앞 회차의 지문이 남았다(둘 다 재현).
 */
export const seenMark = (opId, fps = '') => `${opId}|${fps}`;
export const seenFor = (raw, opId) => (typeof raw === 'string' && raw.startsWith(`${opId}|`) ? raw.slice(String(opId).length + 1) : null);
/**
 * 지문의 꼴은 넷이다: `<지문>` = 적으려던 자리에 있던 바꾸기 전의 값 · `?` = 그 자리를 못 읽었다 · **`?<지문>`** = 같은 서버인지 몰라 **적지 않고 둔 자리**의 값 · **`?=<지문>`** = 같은 서버인지 모르는 자리에 든, 앞 회차에서 이어받은 이 계정의 앞 비밀번호(oursFp). 뒤의 둘은 등록 줄의 번호와 값을 함께 본 지문이다(unsaved.js placeFp).
 *   ‘?’ 로 시작하는 것은 남의 비밀번호일 수 있다 — 지나온 값(`ledger.past`)에 넣지 않는다:
 *   넣으면 그 값이 든 다른 서버의 줄을 다음부터 ‘우리 값’ 으로 읽어 덮는다. 같은 서버인 것이 분명해진 뒤에만 쓴다(unsaved.js judge) — 기억하지 않던 판은 분명해진 뒤에 ‘돌아갔다’ 고 틀리게 말하거나 다시 저장하지 않았다(6차 재현).
 * 앞의 글자: ‘=’ 모두 확인함 · **‘~’ 적으려던 자리는 확인했지만, 적지 않고 둔 자리는 아직 정해지지 않았다**(VM 목록을 기다린다 · 겹친 복제본이 켜져 있다). 같은 서버인지 모르는 자리는 그 값의 `?<지문>` 이 있는 동안만 남은 자리다(markStored 의 open · unsaved.js judge). 하나로 합치면 적은 뒤 사람이 고친 값을 ‘다르다’ 고 하거나, 둔 자리를 끝난 일로 굳힌다.
 * seenStored = 적으려던 자리에 적은 것을 확인했는가(적을 것이 없었던 계정 포함) · seenClosed = 적지 않고 둔 자리까지 끝났는가. @param {string|null} seen seenFor 의 답
 */
export const seenStored = (seen) => seen === '' || (typeof seen === 'string' && (seen[0] === '=' || seen[0] === '~'));
export const seenClosed = (seen) => seen === '' || (typeof seen === 'string' && seen[0] === '=');
/** 표지의 지문들(앞의 글자를 뗀 것 — 앞글자가 둘일 수 있다: ‘~’ 를 모르는 이전 판이 저장을 확인하면 그 앞에 ‘=’ 를 붙인다. 하나만 떼면 첫 지문을 읽지 못한다). */
export const seenFps = (seen) => String(seen || '').replace(/^[=~]{1,2}/, '').split(',').filter(Boolean);
/** `ledger.past` 에 이어 적는 지문의 수 — 백업을 여러 회차 전으로 되돌린 것까지 알아보기 위한 것이고, 값은 아니다. */
const PAST_MAX = 48;   // 값 하나에 둘이다(원장의 지문 · 엣지와 함께 쓰는 지문) — 로그인으로 확인한 값만이다(loginProved)
/** 확정할 때 이어 적을 지문 — 이번에 밀려나는 값(원장의 현재 · 이전 값, 로그인에 쓴 값)과 그때 포탈에 있던 값, 그리고 앞서 적어 둔 것. 못 여는 값은 건너뛴다. */
async function nextPast(db, key, account, values, seen) {
  const row = db.get('SELECT cur, prev, seen, past FROM ledger WHERE key = ? AND account = ?', key, account); const fps = [];
  try {
    const ek = await edgeKey(); for (const v of [...values, ...[row?.cur, row?.prev].map((s) => { const o = s ? openStrict(s) : null; return o?.ok ? o.value : null; })]) if (typeof v === 'string' && v) fps.push(await fingerprint(v), edgeMark(ek, v));
  } catch { /* 지문 열쇠를 못 여는 설치 — 덤이다(확정을 막지 않는다) */ }
  for (const s of [seen, String(row?.seen || '').split('|')[1], row?.past]) for (const fp of seenFps(s)) if (fp[0] !== '?') fps.push(fp);   // `?<지문>` 은 남의 비밀번호일 수 있다 · 저장 자리에서 보기만 한 값이라 원장의 지문뿐이다(엣지의 지문을 붙이지 않는다 — loginProved)
  return [...new Set(fps)].slice(0, PAST_MAX).join(',') || null;
}
/** 지문 목록 칸에 보탠다(동기 — 부르는 쪽의 트랜잭션 안에서) — 새것부터 · 모두 있으면 쓰지 않는다. */
const pile = (col) => (db, key, account, more) => {
  const fps = [].concat(more); if (!fps.length) return; const had = String(db.get(`SELECT ${col} AS x FROM ledger WHERE key = ? AND account = ?`, key, account)?.x || '').split(',').filter(Boolean); if (fps.every((fp) => had.includes(fp))) return;
  db.run(`UPDATE ledger SET ${col} = ? WHERE key = ? AND account = ?`, [...new Set([...fps, ...had])].slice(0, PAST_MAX).join(','), key, account);
};
/** 법인 엣지가 알려 온 ‘바꾸기 직전에 엣지에 있던 값’ 의 지문을 지나온 값에 보탠다. 확정(nextPast)은 앞서 적어 둔 것을 이어 간다. */
export const addPast = pile('past');
/**
 * `ledger.others` — 그 주소에 **다른 VM 이 실제로 보이는 동안** 저장 자리에 있던 값들의 지문. 회차와 상관없는 사실이라 `seen` 에 적지 않고 지우지도 않는다: 회차의 표지에 적던 판은 표지가 굳었거나 앞 판이 비워 둔 줄에는 적지 못했고 회차마다 이어받아야 했다 —
 *   화면이 ‘다른 서버면 그대로 두세요’ 라고 한 줄의 하나뿐인 비밀번호를, 그 VM 이 꺼진 뒤의 다음 회차가 덮었다(8차 재현 — 배포판에도). 판정은 unsaved.js theirs · 적는 때는 확정 · 재검증이 끝날 때 · 닫을 때.
 */
export const addOthers = pile('others');
/** 이 계정이 지나온 값들의 지문(지금 원장의 현재 값은 뺀다) — 적어 둔 것 + 이 칸이 없던 판이 확정한 값(이력) + 원장의 이전 값. 원장의 지문과 엣지와 함께 쓰는 지문이 함께 들어 있다. */
export async function pastFps(key, account) {
  const db = await pwDb(); const row = db.get('SELECT cur, prev, past FROM ledger WHERE key = ? AND account = ?', key, account); const out = new Set(String(row?.past || '').split(',').filter(Boolean));
  const ek = await edgeKey(); const both = async (v) => [await fingerprint(v), edgeMark(ek, v)]; const prev = row?.prev ? openStrict(row.prev) : null; if (prev?.ok) for (const x of await both(prev.value)) out.add(x);
  for (const h of db.all("SELECT value FROM ledger_hist WHERE key = ? AND account = ? AND value IS NOT NULL AND event IN ('verified','cur-replaced') ORDER BY id DESC LIMIT ?", key, account, PAST_MAX)) { const o = openStrict(h.value); if (o.ok) for (const x of await both(o.value)) out.add(x); }
  const c = row?.cur ? openStrict(row.cur) : null; if (c?.ok) for (const x of await both(c.value)) out.delete(x);
  return out;
}
/**
 * 지나온 값(`pastFps` 의 답) 가운데 **이 계정의 로그인으로 확인된** 값인가 — 로그인에 쓴 값 · 원장에 있던 값은 지문이 둘 다 있고(nextPast · pastFps), 저장 자리에서 보기만 한 값은 원장의 지문만, 엣지가 알려 온 값은 엣지의 지문만 있다(앞 판이 적은 것도 같은 꼴이다).
 *   보기만 한 값은 다른 서버의 비밀번호일 수 있다: 다른 VM 의 줄을 한 번 덮으면 그 값이 ‘지나온 값’ 이 되어, 주인이 되돌려 놓은 줄을 다음 회차가 또 덮었다(8차 재현).
 */
export const loginProved = async (past, value) => past.has(await fingerprint(value)) && past.has(edgeMark(await edgeKey(), value));
/** 포탈에 있던 값의 지문을 보탠다 — 저장이 실패한 서버만(확정 직전에 본 사본이 잠깐 오래됐을 수 있다). 그 사이 다른 회차가 확정했으면 그대로 둔다. @returns {Promise<string>} 지금 적힌 지문들 */
export async function addSeen(opId, key, account, was, more) {
  const all = [...new Set([...String(was || '').split(','), ...String(more || '').split(',')].filter(Boolean))].join(','); if (all === was) return was;
  const db = await pwDb(); db.run('UPDATE ledger SET seen = ? WHERE key = ? AND account = ? AND seen IS ?', seenMark(opId, all), key, account, seenMark(opId, was)); return all;
}
/** 포탈의 저장 계정에 적은 것을 확인했다(unsaved.js). 읽은 표지(`mark`)가 그대로일 때만 바꾼다 — 그 사이 다른 회차가 확정했으면 그 표지를 지우지 않는다. half = 적지 않고 둔 자리가 아직 정해지지 않았다(‘~’) · gone = 그 사이 적었거나 이제 없는 둔 자리의 지문(남기면, 적은 뒤 옛 값으로 돌아간 것을 ‘적지 못했다’ 고 한다) · open = 아직 적지 못한 자리의 지문(`?<지문>` — 보태지 않으면 ‘~’ 가 그 자리까지 확인한 것이 된다). @param {Array<{key:string, account:string, mark:string|null, half?:boolean, gone?:Set<string>, open?:string[]}>} rows */
export async function markStored(opId, rows) {
  if (!rows.length) return; const db = await pwDb();
  db.tx(() => { for (const r of rows) db.run('UPDATE ledger SET seen = ? WHERE key = ? AND account = ? AND seen IS ?', seenMark(opId, `${r.half ? '~' : '='}${[...new Set([...seenFps(seenFor(r.mark, opId)).filter((fp) => !r.gone?.has(fp)), ...(r.open || [])])].join(',')}`), r.key, r.account, r.mark ?? null); });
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
 * 주어진 대상 번호마다 **후보가 거부된 적이 있는 계정**(시도 기록 — su 로 넣은 root 는 root). 나중에 맞은 계정도 들어간다(메모의 근거일 뿐 — 짝이 바꾼 계정인지는 부르는 쪽이 대조한다).
 * 쓰임은 하나: 다시 대기로 돌려 재점검한 서버의 메모(`runner.twinHints` — v3.141). 값 · 지문은 돌려주지 않는다. 번호를 묶어 한 문장씩.
 * @param {string[]} keys @returns {Promise<Map<string, string[]>>}
 */
export async function rejectedAccountsOf(keys) {
  const out = new Map();
  const list = [...new Set((Array.isArray(keys) ? keys : []).filter((k) => typeof k === 'string' && k))];
  if (!list.length) return out;
  const db = await pwDb();
  for (let i = 0; i < list.length; i += KEYS_PER_STMT) {
    const part = list.slice(i, i + KEYS_PER_STMT);
    for (const r of db.all(`SELECT DISTINCT key, account FROM attempts WHERE result = 'reject' AND key IN (${part.map(() => '?').join(',')})`, ...part)) {
      const a = r.account === 'su:root' ? 'root' : r.account;
      if (!out.has(r.key)) out.set(r.key, []);
      if (!out.get(r.key).includes(a)) out.get(r.key).push(a);
    }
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
  if (pause) await pause();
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

/** 현재 값의 사정 — 지금 서버의 값이 아닐 수 있는 까닭(낡음 표지와 그 까닭 · 표지가 없으면 '바뀌었을 수 있음'(maybe) · 뒤에 보낸 새 값의 단계). 목록 · 열람 · 씨앗 재계산이 같은 이름으로 싣는다(3차 반증 ZE-4: 값을 여는 창은 ‘현재 값’ 이라고만 했다). */
const STALE_COL = `(SELECT COALESCE(st.why, '') FROM ledger_stale st WHERE st.key = ledger.key AND st.account = ledger.account) AS stale, ${DOUBTED()} AS maybe`;
const curFacts = (r) => ({ phase: r.phase, stale: r.stale != null, ...(r.stale === 'elsewhere' || r.stale === 'other-server' ? { staleWhy: r.stale } : r.stale == null && r.maybe === 1 ? { maybe: true } : {}) });
/** 그 사정만(값은 열지 않는다 · 동기). 줄이 없으면 빈 객체. */
export function currentFacts(db, key, account) {
  const r = db.get(`SELECT phase, ${STALE_COL} FROM ledger WHERE key = ? AND account = ?`, key, account);
  return r ? curFacts(r) : {};
}
const pubRow = (r) => ({
  key: r.key, account: r.account, name: r.name || '', ip: r.ip || '', corp: r.corp || '', kind: r.kind || '',
  campaign: r.campaign || '', hasCurrent: !!r.cur, hasPrevious: !!r.prev, hasPlan: !!r.plan, planOp: r.plan_op || '',
  changedAt: r.changed_at ?? null, verifiedAt: r.verified_at ?? null, updatedAt: r.updated_at ?? null, ...curFacts(r),
});

/** 목록 한 번에 싣는 줄 수 — 서버 1만 대 × 계정 2 + iDRAC 2,000 + ESXi 400 = 22,400줄이 넉넉히 들어간다(6만 줄 = 약 24MB · gzip 으로 나간다). */
export const LEDGER_LIST_MAX = 60_000;
/**
 * 목록 — **값 없음**(있다 · 없다만). 법인 · 이름 차례. 법인마다 나눠 읽는다(2만 줄을 한 문장으로 읽으면 다른 요청이 0.1초 기다린다 — 실측).
 * v3.141(F-22 · B8 — 재현): 예전에는 20,000줄에서 말없이 잘라, 뒤쪽 법인의 서버가 화면에 아예 없었다(값을 열 길도 없다). 다 싣지 못하면 그 사실(`truncated`)과 원장에 있는 줄 수(`total`)를 함께 준다.
 * @returns {Promise<{rows:object[], total:number, truncated:boolean}>}
 */
export async function listLedger({ limit = LEDGER_LIST_MAX } = {}) {
  const db = await pwDb(); const pause = createYielder(); const max = Math.floor(limit); const rows = [];
  const corps = db.all('SELECT corp, COUNT(*) AS n FROM ledger GROUP BY corp ORDER BY corp'); const total = corps.reduce((m, c) => m + c.n, 0);
  for (const c of corps) {
    if (rows.length >= max) break;
    for (const r of db.all(`SELECT key, account, name, ip, corp, kind, cur IS NOT NULL AS cur, prev IS NOT NULL AS prev, plan IS NOT NULL AS plan, plan_op, phase, campaign, changed_at, verified_at, updated_at, ${STALE_COL} FROM ledger WHERE corp IS ? ORDER BY name LIMIT ?`, c.corp, max - rows.length)) rows.push(pubRow(r));
    await pause();
  }
  const truncated = rows.length >= max && total > rows.length;
  return { rows, total: truncated ? total : rows.length, truncated };   // 읽는 사이 늘거나 준 줄은 읽은 만큼이 전부다(잘린 것이 아니다)
}

/** 한 대의 이력(값 없음). */
export async function ledgerHistory(key, account, { limit = 100 } = {}) {
  const db = await pwDb();
  return db.all('SELECT id, ts, op_id, event, value IS NOT NULL AS has_value, by FROM ledger_hist WHERE key = ? AND account = ? ORDER BY ts DESC, id DESC LIMIT ?', key, account, Math.floor(limit))
    .map((r) => ({ id: r.id, ts: r.ts, opId: r.op_id || '', event: r.event, hasValue: !!r.has_value, by: r.by || '' }));
}

/**
 * 값 열람 — 한 대 · 한 칸. 라우트가 본인 OTP 를 확인한 뒤에만 부른다. 열람 사실은 이력에 남는다(값 없이). 현재 값이면 그 사정(`curFacts`)도 함께 준다.
 * @param {'cur'|'prev'|'plan'} which
 */
export async function revealValue(key, account, which, { by = '' } = {}) {
  if (!['cur', 'prev', 'plan'].includes(which)) return { ok: false, reason: 'bad-field' };
  const db = await pwDb();
  const row = db.get(`SELECT cur, prev, plan, phase, ${STALE_COL} FROM ledger WHERE key = ? AND account = ?`, key, account);
  if (!row) return { ok: false, reason: 'not-found' };
  const o = openStrict(row[which]);
  db.run('INSERT INTO ledger_hist (ts, key, account, op_id, event, by) VALUES (?,?,?,?,?,?)', now(), key, account, null, `viewed-${which}${o.ok ? '' : '-failed'}`, t(by, 64));
  return o.ok ? { ok: true, value: o.value, ...(which === 'cur' ? curFacts(row) : {}) } : { ok: false, reason: o.reason };
}

/**
 * 이 서버 · 계정의 값을 만든 회차들(동기 · 값은 열지 않는다) — 지금 값을 만든 회차(마지막 검증), 예정 값을 만든 회차, 그 밖은 새것부터. `plan` 이면 예정 값의 회차가 맨 앞이다.
 *   씨앗 재계산이 이 차례로 견준다(3차 반증 ZE-1 재현: 예정 값을 만든 회차 하나하고만 견줘, 지금 서버의 값을 만든 맞는 씨앗을 ‘다르다’ 고 거절했다).
 */
export function madeBy(db, key, account, { plan = false } = {}) {
  const cur = db.get("SELECT op_id FROM ledger_hist WHERE key = ? AND account = ? AND event = 'verified' AND op_id IS NOT NULL ORDER BY id DESC LIMIT 1", key, account)?.op_id;
  const next = db.get('SELECT plan_op FROM ledger WHERE key = ? AND account = ? AND plan IS NOT NULL', key, account)?.plan_op;
  const rest = db.all("SELECT op_id FROM ledger_hist WHERE key = ? AND account = ? AND event IN ('planned','verified') AND op_id IS NOT NULL ORDER BY id DESC LIMIT 200", key, account).map((r) => r.op_id);
  return [...new Set([...(plan ? [next, cur] : [cur, next]), ...rest])].filter(Boolean);
}

/**
 * 버린 예정 값의 이력 이름 — `dropPlan` 이 예정 값을 거둘 때 그 값(암호문)을 이력에 남긴다:
 * 사람이 '미변경' 으로 정리(manual-unchanged) · 되돌림(reverted) · 미변경 확정(unchanged) · 회차를 닫으며 거둠(closed).
 */
export const DROPPED_EVENTS = Object.freeze(['manual-unchanged', 'reverted', 'unchanged', 'closed']);
/**
 * 원장의 현재 값 자리에 **있지 않은, 서버에 있었던 값**의 이력 이름(v3.141) — 버린 예정 값과 같은 목록에서 한 건씩 연다(재현 s1b: 이력에 값이 있어도 화면에서 열 길이 없었다).
 *   'known'        점검 때 통한 값 — 원장의 현재 값과 달라 보내기 직전에 이력에만 남겼다 · 'cur-replaced'  다른 값으로 들어가져 현재 값 자리에서 밀려난 값.
 */
export const SIDE_EVENTS = Object.freeze(['known', 'cur-replaced']);
/** 버린 값이 **서버로 나간 적이 있는지** 가리는 근거의 이력 이름 — 보존 정리(prune.js)는 버린 값이 남아 있는 동안 같은 회차 · 서버 · 계정의 이 행들을 지우지 않는다. */
export const SENT_TRACE_EVENTS = Object.freeze(['planned', 'sent', 'not-sent', 'check', 'verify-pending']);
/** 이 포탈이 그 계정을 바꾸려 했다는 이력 이름(질의 조각 — `LOGIN_ONLY` 의 증거): 예정했다 · 버렸다 · 확정했다. 뒤의 둘은 값이 있어 예정이 정리된 뒤에도 남는다. */
const PLANNED_SQL = ['planned', 'verified', ...DROPPED_EVENTS].map((e) => `'${e}'`).join(',');
/** 버린 값 판정에 읽는 이력 이름 전부(질의 조각 — 고정 글자뿐이다). `offsite.exportLedger` 도 같은 조각을 쓴다. */
export const DROP_TRACE_SQL = [...DROPPED_EVENTS, ...SIDE_EVENTS, ...SENT_TRACE_EVENTS, 'verified'].map((e) => `'${e}'`).join(',');
/** 목록 · 열람 · 사본이 **값을 여는** 이력 이름(질의 조각). */
export const OPENABLE_SQL = [...DROPPED_EVENTS, ...SIDE_EVENTS].map((e) => `'${e}'`).join(',');

/**
 * 한 서버 · 한 계정의 이력에서 버린 예정 값마다 `sent`(서버로 나간 적이 있는가) · `laterVerified`(그 뒤 검증된 새 값이 있는가)를 가린다(순수 — v3.141).
 *  왜: '미변경' 으로 정리한 값이 실제로는 서버에 들어가 있을 수 있다. 예전 열람은 **가장 최근에 버린 값** 하나만 열어서, 그 뒤 보내지도 않고 버린 값(다음 회차를 만들었다가 취소 등)이
 *    생기면 서버에 걸린 값을 화면에서 볼 길이 없었다(재현 — hunt7 p18).
 *  · 구간은 회차마다 '예정(planned)' 부터 버릴 때까지다 — 같은 회차에서 값을 다시 만들면 새 구간이다(앞 값의 보냄이 뒤 값의 근거가 되지 않는다).
 *  · 'not-sent' 는 앞의 '보냄' 하나를 거둔다(엣지가 시작하지 않음 · 서버가 거절함 — 나가지 않은 것이 확실할 때만 적힌다). 'check' · 'verify-pending' 까지 간 값은 나간 값이다.
 *  · 'not-changed'(검증이 '바뀌지 않음' 을 확인함)는 거두지 않는다 — 서버로 나간 적은 있다.
 *  · 되돌림(reverted)은 러너가 보냄 표시를 먼저 거두고 버린다 — 그래도 서버에 들어갔던 값이다(새 값이 거부된 것을 보고 되돌렸다).
 *  · 근거가 이력에 없으면 `null`(모름) — '나간 적 없음' 이라고 하지 않는다.
 *  · 서버에 있었던 값(`SIDE_EVENTS`)은 늘 `sent: true` 다. 예정 값의 구간에는 영향을 주지 않는다.
 * @param {Array<{id:number, ts:number, op_id:string|null, event:string, has_value?:number|boolean, value?:any}>} rows 이력 행 — **번호 순**(적힌 순서 · 시각은 뒤로 갈 수 있다)
 * @returns {Array<{id:number, ts:number, opId:string, event:string, sent:boolean|null, laterVerified:boolean}>} 번호 순
 */
export function classifyDropped(rows) {
  const out = []; const seg = new Map(); let lastVerified = 0;   // seg: 회차 → 지금 구간의 근거
  for (const h of rows) {
    const op = h.op_id || '';
    const s = seg.get(op) || { planned: false, open: 0, firm: false };
    if (h.event === 'planned') seg.set(op, { planned: true, open: 0, firm: false });
    else if (h.event === 'sent') seg.set(op, { ...s, open: s.open + 1 });
    else if (h.event === 'not-sent') seg.set(op, { ...s, open: Math.max(0, s.open - 1) });
    else if (h.event === 'check' || h.event === 'verify-pending') seg.set(op, { ...s, firm: true });
    else if (h.event === 'verified') { lastVerified = h.id; seg.delete(op); }
    else if (DROPPED_EVENTS.includes(h.event)) {
      if (h.has_value || h.value) out.push({ id: h.id, ts: h.ts, opId: op, event: h.event, sent: h.event === 'reverted' || s.firm || s.open > 0 ? true : s.planned ? false : null, laterVerified: false });
      seg.delete(op);
    } else if (SIDE_EVENTS.includes(h.event) && (h.has_value || h.value)) out.push({ id: h.id, ts: h.ts, opId: op, event: h.event, sent: true, laterVerified: false });
  }
  for (const d of out) d.laterVerified = d.id < lastVerified;
  return out;
}
const droppedOf = (db, key, account) => classifyDropped(db.all(`SELECT id, ts, op_id, event, value IS NOT NULL AS has_value FROM ledger_hist WHERE key = ? AND account = ? AND event IN (${DROP_TRACE_SQL}) ORDER BY id`, key, account));
/**
 * 번호를 고르지 않았을 때 여는 값 — 서버에 걸려 있을 법한 순서로, 같은 등급이면 가장 최근:
 *   ② 나갔을 수 있고(sent ≠ false) 그 뒤 검증된 새 값이 없으며 되돌린 것이 아닌 것 → ① 나갔을 수 있는 그 밖의 것 → ⓪ 보낸 적 없는 것.
 *   되돌린 값이 ② 가 아닌 까닭: 되돌림은 그 값의 로그인이 **거부된 것을 본 뒤**에만 일어난다 — 결과를 모르고 정리한 더 오래된 값이 서버에 걸려 있을 가능성이 크다.
 *   밀려난 현재 값 · 점검 때 통한 값(`SIDE_EVENTS`)도 ② 가 아니다: 그 뒤에 다른 값으로 들어갔거나 새 값을 보냈다.
 */
const dropRank = (d) => (d.sent === false ? 0 : d.laterVerified || d.event === 'reverted' || SIDE_EVENTS.includes(d.event) ? 1 : 2);
const pickDropped = (list) => list.reduce((best, d) => (!best || dropRank(d) >= dropRank(best) ? d : best), null);

/** 목록 한 번에 싣는 버린 값의 수(예전 20 — 넘으면 말없이 잘렸다). 넘으면 라우트가 전체 수를 함께 준다. */
export const DROPPED_LIST_MAX = 200;
/**
 * 한 대 · 한 계정의 버린 예정 값 목록(**값 없음** — 언제 · 어느 회차가 · 왜 버렸는지, 서버로 나간 적이 있는지). 최신이 앞.
 * @returns {Promise<Array<{id:number, ts:number, opId:string, event:string, sent:boolean|null, laterVerified:boolean}>>} sent null = 근거가 이력에 없어 모름
 */
export async function listDropped(key, account, { limit = DROPPED_LIST_MAX } = {}) {
  const db = await pwDb();
  return droppedOf(db, key, account).reverse().slice(0, Math.max(0, Math.floor(limit)));
}

/**
 * 버린 예정 값 열람 — 한 대 · 한 계정 · **한 건**. 사람이 '미변경' 으로 정리했는데 실제로는 그 값이 서버에 들어가 있었던 경우를 위한 길이다.
 * `revealValue` 와 같은 규칙으로만 쓴다: 라우트가 본인 OTP 를 확인한 뒤에만 부르고 · no-store · 감사를 남긴다. 열람 사실은 이력에 남는다(값 없이 — `viewed-dropped`).
 * 여러 건을 한 번에 여는 함수를 만들지 말 것('전체 보기' 금지 — 모듈 CLAUDE.md).
 * 다른 버린 값이 남아 있으면 수로 알린다(`others` · 그중 서버로 나갔을 수 있는 것 `othersSent`) — 사람이 `listDropped` 의 번호로 하나씩 고른다.
 * @param {{by?:string, histId?:number|null}} [o] histId 를 주면 그 이력 한 건(그 서버 · 계정의 버린 값일 때만), 없으면 서버에 걸려 있을 법한 것(`pickDropped`)
 * @returns {Promise<{ok:true, value:string, event:string, ts:number, opId:string, histId:number, sent:boolean|null, laterVerified:boolean, others:number, othersSent:number}|{ok:false, reason:'not-found'|'empty'|string}>}
 */
export async function revealDropped(key, account, { by = '', histId = null } = {}) {
  const db = await pwDb();
  if (!db.get('SELECT 1 AS x FROM ledger WHERE key = ? AND account = ?', key, account)) return { ok: false, reason: 'not-found' };
  const id = histId == null ? null : Number(histId);
  if (id != null && !Number.isSafeInteger(id)) return { ok: false, reason: 'empty' };
  const list = droppedOf(db, key, account);
  const row = id != null ? list.find((d) => d.id === id) : pickDropped(list);
  if (!row) return { ok: false, reason: 'empty' };
  const o = openStrict(db.get('SELECT value FROM ledger_hist WHERE id = ?', row.id)?.value);
  db.run('INSERT INTO ledger_hist (ts, key, account, op_id, event, by) VALUES (?,?,?,?,?,?)', now(), key, account, null, `viewed-dropped${o.ok ? '' : '-failed'}`, t(by, 64));
  if (!o.ok) return { ok: false, reason: o.reason };
  const others = list.filter((d) => d !== row);
  return { ok: true, value: o.value, event: row.event, ts: row.ts, opId: row.opId, histId: row.id, sent: row.sent, laterVerified: row.laterVerified, others: others.length, othersSent: others.filter((d) => d.sent !== false).length };
}

/* ── 시도 기록(예산 — 설계 §4-1 H4) ────────────────────────────────────── */

/**
 * 이 서버에 **직접 로그인된 적이 있는** 계정들(이름 · 동기) — 회차의 점검이 들어간 계정이다. 대상의 줄은 지우지 않으므로 시도 기록의 보존 기간이 지나도 답이 같다.
 * 시도 기록의 맞음은 쓰지 않는다: 해시 대조로 확인한 root 에도 적힌다(`runner.applyVerify` — 직접 들어간 것이 아니다).
 */
export const loggedInAs = (db, key) => db.all("SELECT DISTINCT login_account AS a FROM op_targets WHERE key = ? AND login_account != ''", key).map((r) => r.a);

/**
 * 로그인 시도 결과를 남긴다. result: 'ok' | 'reject' — 그 밖(답을 가리지 못함 · 답이 오지 않음)은 여기 적지 않는다(거부로 굳으면 맞는 값이 막힌다 · 보류 `holds.js` 가 센다).
 * v3.116(점검 B4): **원장의 현재 값이 거부된 시도**면 그 계정에 '거부 표지'(ledger_stale — 재검증 거부와 같은 표)를 남긴다. 예전에는 거부가 시도 기록에만 남아,
 *   사람이 '미변경' 으로 정리한 뒤에도 그 값이 phase='verified' · 표지 없음으로 '끝난 서버' 질의(같은 작전 건너뛰기 · 공통 값 갱신)에 걸렸다.
 *   지우는 길은 `markStale` 에 적은 셋이다. `su:root` 로 넣은 값은 root 의 값이다. 거부 수는 서버당 시도 상한 안이라 조회도 그만큼뿐이다. 이미 표지가 있으면 시각만 이번 거부로 고친다(메모의 ‘마지막 거부’).
 *   `clear` = 원장의 현재 값으로 **통한** 시도는 표지를 지운다(재검증 — 경유 로그인으로만 쓴 계정은 결과의 계정 목록에 없어, 로그인이 통했는데도 ‘거부됨’ 이 남았다 · 재현). 사전 점검은 지우지 않는다 — 도는 회차의 ‘끝난 서버’ 판정이 중간에 바뀐다.
 *     '바뀌었을 수 있음'(`doubt`)만은 점검이나 해시 대조(아래 `root`)가 그 값을 확인해도 거둔다: 보이기만 하는 말이고, 화면이 그렇게 안내한다 — 두던 판은 점검이 통과한 뒤에도 남았다(8차 재현).
 * v3.141(6B-1 재현): 거부가 '그 값이 틀렸다' 는 말이 아닌 것 둘 — 맞는 값에 표지가 붙어 같은 작전이 root 를 다시 바꾸고, 현황은 난수가 그대로인 서버를 '거부됨' 이라 했다.
 *   · **SSH 로 넣은** root 의 직접 로그인(물리 서버 줄 — `bm-linux`): 원격 로그인을 막아 둔 sshd 는 맞는 값에도 같은 답을 한다. root 로 들어가 본 적이 있는 서버(`loggedInAs`)거나 이 묶음에서 들어갔을 때만 믿는다. 그 밖에는 su 의 거부만 본다.
 *     VM 줄은 게스트 작업이라(chGuest.js) sshd 를 지나지 않는다 — 거부는 그 값이 틀렸다는 말이다. 통로를 가리지 않던 판은 사람이 바꾼 root 를 게스트가 거부했는데도 '난수 적용됨' 이라 했고, 같은 작전이 root 를 건너뛴 채 끝났다(재현 F-1).
 *   · 같은 묶음에서 **그 값이 다른 길로 통했다**(직접 로그인은 거부 · su 는 맞음 — 뒤에 root 로그인을 막은 서버).
 * `root` = 점검이 그 서버의 해시와 대조한 답({key, fp, same} — 원장이 아는 root 의 값 하나 · engine.js `survey.rootCur`). **로그인의 답보다 먼저다**: 같으면 어느 길에서 거부됐든 맞는 값이고, 다르면 넣어 보지 않았어도 틀린 값이다
 *   (재현 K-3: 사람이 root 를 바꾼 물리 서버를 알아채지 못해 같은 작전이 root 를 건너뛴 채 끝났다). 시도 기록에는 적지 않는다 — 서버에 쌓인 실패가 아니다.
 */
export async function recordAttempts(opId, given, { clear = false, root = null } = {}) {
  const rows = (Array.isArray(given) ? given : []).filter((r) => r?.result === 'ok' || r?.result === 'reject');
  if (!rows.length) return 0;
  const db = await pwDb(); const real = (a) => String(a).replace(/^su:/, '');   // su 로 넣은 값도 그 계정의 값이다
  db.tx(() => { for (const r of rows) db.run('INSERT INTO attempts (ts, key, account, fp, result, op_id) VALUES (?,?,?,?,?,?)', Number(r.ts) || now(), r.key, t(r.account, 64), t(r.fp, 40), r.result, opId); });
  const seen = new Set();
  db.tx(() => { for (const r of rows) if (r.result === 'ok' && typeof r.account === 'string') db.run('DELETE FROM reverify_sent WHERE key = ? AND account = ? AND fp = ?', r.key, t(r.account.replace(/^su:/, ''), 64), t(r.fp, 40)); });   // 통한 값이다 — 재검증이 확인하지 못한 채 남긴 줄을 푼다
  const curRow = async (key, account, fp) => { const row = db.get('SELECT cur, kind FROM ledger WHERE key = ? AND account = ?', key, account); const o = row?.cur ? openStrict(row.cur) : null; return o?.ok && (await fingerprint(o.value)) === fp ? row : null; };   // 그 값이 원장의 지금 값인 줄
  const mark = (key, account) => db.tx(() => {
    if (db.run('UPDATE ledger_stale SET ts = ? WHERE key = ? AND account = ?', now(), key, account).changes) return;
    db.run('INSERT OR REPLACE INTO ledger_stale (key, account, ts, op_id) VALUES (?,?,?,?)', key, account, now(), opId || null);
    // 이력에는 회차 번호를 싣지 않는다 — `runner.settleRunning` 이 '이 회차의 마지막 이력' 으로 보냄 여부를 가린다(이 사건이 끼면 '변경 보냄' 이 대기로 읽힌다). 회차는 표지 행(op_id)에 있다.
    db.run('INSERT INTO ledger_hist (ts, key, account, op_id, event, by) VALUES (?,?,?,?,?,?)', now(), key, account, null, 'cur-reject', '');
  });
  for (const r of rows) {
    const ok = r.result === 'ok';
    if (typeof r.fp !== 'string' || !r.fp || typeof r.account !== 'string') continue;
    const account = real(r.account);
    if (ok && !clear && db.get('SELECT doubt FROM ledger WHERE key = ? AND account = ?', r.key, account)?.doubt == null) continue;   // 점검의 맞음은 '바뀌었을 수 있음' 만 거둔다
    if (root && account === 'root' && r.key === root.key && r.fp === root.fp) continue;   // 이 값은 해시가 답했다(아래)
    const id = `${r.key}\n${r.account}\n${r.fp}\n${ok}`;
    if (seen.has(id)) continue;
    seen.add(id);
    try {
      const row = await curRow(r.key, account, r.fp); if (!row) continue;
      if (ok) { (clear ? unstale : undoubt)(db, r.key, account); continue; }
      const passed = (x) => x.result === 'ok' && x.key === r.key;
      if (rows.some((x) => passed(x) && x.fp === r.fp && real(x.account) === account)) continue;
      if (r.account === 'root' && row.kind === 'bm-linux' && !loggedInAs(db, r.key).includes('root') && !rows.some((x) => passed(x) && x.account === 'root')) continue;
      mark(r.key, account);
    } catch { /* 표지는 덤이다 — 못 남겨도 시도 기록은 이미 남았다(지문 열쇠를 못 연 설치 포함) */ }
  }
  if (typeof root?.same === 'boolean') try { if (await curRow(root.key, 'root', root.fp)) { if (root.same) undoubt(db, root.key, 'root'); else mark(root.key, 'root'); } } catch { /* 위와 같다 */ }
  return rows.length;
}

/**
 * 한 서버의 시도 기록 요약 — 창 안의 거부 수(계정별 · 서버 합)와 지금까지 거부된 (계정, 지문) 집합.
 * `lastOk` = 계정별로 **가장 최근에 맞은** 값의 지문(이 서버에서 그 계정으로 실제로 통한 값의 근거 — 검증의 경유 값을 고를 때 쓴다 · `runner.verifyInput`).
 * `rejectedRecent` = `rejected` 가운데 **마지막 거부가 시도 창 안**인 것(v3.118 3차 T3 — 사람이 누른 검증의 경유 값은 창이 지나면 한 번 다시 넣을 수 있다 · `runner.verifyInput`).
 * 계정 이름은 **대조 열쇠**(`classify.accountKey`)로 담는다 — `family` 가 windows 면 소문자다(이름의 대소문자만 바꿔 같은 값을 다시 넣지 못하게 · v3.141). 묻는 쪽도 같은 열쇠로 묻는다.
 * v3.141(재현 `pwrotateHunt3123f`):
 *  · `holdsByAccount` · `holdsTotal` · `verifyHolds` = 창 안에 **답을 받지 못한 시도**(holds.js) — 거부일 수 있으므로 상한에 넣어 센다.
 *  · `unclearAt` = 답은 왔는데 맞는지 **가리지 못한** (계정, 지문) → 마지막 시각(창이 지나도 남는다). 막지 않는다 — 다음에 다른 후보를 먼저 넣는 차례의 근거다(`ops.pickTries`). `unclearRuns` = 마지막으로 맞은 뒤의 그 횟수(맞으면 그 계정의 보류를 지운다). `unclearHolds` = 창 안의 보류 가운데 그런 것의 수(계정마다 · 다른 기록의 것까지).
 *  · `okBefore` = 이 서버에서 맞았던 적이 있는 (계정, 지문) — 뒤에 거부됐어도 창이 지나면 한 번 다시 넣을 수 있다(계정이 잠깐 잠겨 거부된 맞는 값이 90일 동안 막히지 않게). `okAt` = 그 마지막 시각(표지가 달린 뒤에 통했는가).
 *  · `rejectRuns` = `rejected` 의 (계정, 지문)마다 **마지막으로 맞은 뒤** 거부된 횟수(맞았던 값의 차례를 정한다 — `ops.pickTries`) · `rejectedAt` = 마지막으로 거부된 시각(새 값은 보낸 뒤의 거부만 친다 — `runner.verifyInput`).
 *  · `sudoHolds` = 보류 가운데 **로그인에 쓴 값이 sudo 에서** 쌓은 것 — (계정, 지문)마다. 계정의 수에는 들지만 서버 합(`holdsTotal`)에는 넣지 않는다: 승격 하나가 거부되면 셋이라 서버당 상한을 혼자 채운다. 그 값의 로그인이 **그 뒤에도** 끝까지 가지 못했으면(답 없음 · 두 단계 인증) 여기서 뺀다 — '로그인되면 0 으로 돌아간다' 가 참이 아니다. `sudoAt` = 계정마다 그것이 마지막으로 쌓인 때(창이 지나도 남는다 — 다시 물을 차례의 근거).
 *  · `twinKeys` = 같은 서버의 다른 기록(다른 통로 · 등록부의 다른 줄)의 열쇠들. 서버는 하나라 그쪽에서 난 거부 · 답 없는 시도도 **횟수로만** 더한다 — 그쪽의 값도 지문도 읽지 않는다('거부됨' · '맞았던 값' 집합에 섞지 않는다).
 * @returns {Promise<{rejectsByAccount:Map<string,number>, rejectsTotal:number, rejected:Set<string>, rejectedRecent:Set<string>, rejectedAt:Map<string,number>, rejectRuns:Map<string,number>, lastOk:Map<string,string>, okBefore:Set<string>, holdsByAccount:Map<string,number>, holdsTotal:number, verifyHolds:Map<string,number>, sudoHolds:Map<string,number>, sudoAt:Map<string,number>, unclearAt:Map<string,number>, unclearRuns:Map<string,number>, unclearHolds:Map<string,number>, okAt:Map<string,number>}>}
 */
export async function attemptState(key, { windowMs = 3_600_000, at = now(), family = '', twinKeys = [] } = {}) {
  const db = await pwDb();
  const from = at - windowMs; const k = (a) => accountKey(family, a);
  const rows = db.all('SELECT ts, account, fp, result FROM attempts WHERE key = ? ORDER BY ts', key).map((r) => ({ ...r, account: k(r.account) }));
  const rejectsByAccount = new Map(); let rejectsTotal = 0; const rejected = new Set(); const rejectedRecent = new Set(); const lastOk = new Map(); const okBefore = new Set(); const okAt = new Map(); const rejectedAt = new Map(); const rejectRuns = new Map();
  const plus = (m, a) => m.set(a, (m.get(a) || 0) + 1);
  for (const r of rows) {
    const id = `${r.account}\n${r.fp}`;
    if (r.result !== 'reject') { rejected.delete(id); rejectedRecent.delete(id); rejectedAt.delete(id); rejectRuns.delete(id); if (r.fp) { lastOk.set(r.account, r.fp); okBefore.add(id); okAt.set(id, r.ts); } continue; }   // 나중에 그 조합이 맞았으면 '거부됨' 에서 뺀다(비밀번호가 그 값으로 바뀐 경우)
    rejected.add(id); rejectedAt.set(id, r.ts); plus(rejectRuns, id);
    if (r.ts >= from) { plus(rejectsByAccount, r.account); rejectsTotal += 1; rejectedRecent.add(id); }
  }
  const holdsByAccount = new Map(); const verifyHolds = new Map(); const sudoHolds = new Map(); const sudoAt = new Map(); const unclearAt = new Map(); const unclearRuns = new Map(); const unclearHolds = new Map(); const lostAt = new Map(); const lostIn = new Map(); let holdsTotal = 0;
  const lose = (x, batch) => { const s = lostIn.get(x); if (s) s.add(batch); else lostIn.set(x, new Set([batch])); };
  for (const h of db.all('SELECT ts, batch, account, fp, kind FROM attempt_holds WHERE key = ? ORDER BY ts, id', key)) {
    const id = `${k(h.account)}\n${h.fp}`;
    if (h.kind === 'unclear') { unclearAt.set(id, h.ts); plus(unclearRuns, id); } else if (h.kind === 'sudo') sudoAt.set(k(h.account), h.ts); else if (h.kind === 'login') { lostAt.set(id, h.ts); lose(id, h.batch); lose(k(h.account), h.batch); }
    if (h.ts < from) continue;
    plus(holdsByAccount, k(h.account)); if (h.kind === 'unclear') plus(unclearHolds, k(h.account)); if (h.kind === 'sudo') plus(sudoHolds, id); else { holdsTotal += 1; sudoHolds.delete(id); } if (h.kind === 'verify') plus(verifyHolds, k(h.account));
  }
  for (const other of new Set(twinKeys)) {
    if (!other || other === key) continue;
    for (const r of db.all("SELECT account FROM attempts WHERE key = ? AND ts >= ? AND result = 'reject'", other, from)) { plus(rejectsByAccount, k(r.account)); rejectsTotal += 1; }
    for (const h of db.all('SELECT account, kind FROM attempt_holds WHERE key = ? AND ts >= ?', other, from)) { plus(holdsByAccount, k(h.account)); if (h.kind === 'unclear') plus(unclearHolds, k(h.account)); if (h.kind !== 'sudo') holdsTotal += 1; }
  }
  // 지금 값이 확정되기 **전에** 거부된 것은 지금 값의 거부가 아니다 — 앞 회차의 사전 점검에서 후보로 넣어 거부된 값으로 나중에 바꾼 서버가, 검증까지 끝났는데도 주기 재검증에서 빠졌다(재현).
  //   거부가 있는 서버만 연다(대부분은 여기서 끝난다). su 로 거부된 것도 같은 비밀번호다.
  if (rejected.size) for (const l of db.all('SELECT account, cur, verified_at FROM ledger WHERE key = ? AND cur IS NOT NULL AND verified_at IS NOT NULL', key)) {
    const old = [...rejected].filter((id) => (id.startsWith(`${k(l.account)}\n`) || id.startsWith(`${k(`su:${l.account}`)}\n`)) && rejectedAt.get(id) <= l.verified_at); if (!old.length) continue;
    const o = openStrict(l.cur); if (!o.ok) continue; let fp; try { fp = await fingerprint(o.value); } catch { continue; }
    for (const id of old) if (id.endsWith(`\n${fp}`)) { rejected.delete(id); rejectedRecent.delete(id); rejectedAt.delete(id); rejectRuns.delete(id); }
  }
  return { rejectsByAccount, rejectsTotal, rejected, rejectedRecent, rejectedAt, rejectRuns, lastOk, okBefore, okAt, holdsByAccount, holdsTotal, verifyHolds, sudoHolds, sudoAt, unclearAt, unclearRuns, unclearHolds, lostAt, lostIn };
}

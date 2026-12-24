/**
 * pwrotate/runner.js — 회차 실행기(중앙). 사전 점검 → 새 값 계획(원장 선기록) → 시험 → 단계 확대 → 검증 · 재검증.
 *
 * 되돌리면 안 되는 규칙(설계 §4-1 · 안정성 장치)
 *  · **원장 먼저**: 새 값은 계획 때 원장에 '변경 예정' 으로 봉인해 두고, 변경을 보내기 직전에 '보냄' 으로 표시한다. 결과를 못 받은 서버는 '변경 보냄 · 결과 모름' 으로
 *    남고, 이어 하기는 **다시 보내지 않고 검증부터** 한다(이중 변경 금지 — 10번).
 *  · **자동 재시도 없음**. 실패한 서버를 다시 넣는 것은 사람이 고른다(retryTargets). 시도 예산은 ops.pickTries 가 적용한다(12번).
 *  · 단계 확대는 앞 단계가 **전부 끝 상태**일 때만. 확인이 필요한 서버가 남아 있으면 사람이 확인했다고 밝혀야 넘어간다(2번).
 *  · 마지막(전체) 단계는 회차를 만들 때의 설정대로 **다른 사람의 승인**이 있어야 한다(7번 — 요청자 ≠ 승인자 · 승인은 그때 본 대상 목록에 묶인다).
 *  · 차단기가 서면 새 묶음을 보내지 않는다(11번). 이미 보낸 묶음은 끝까지 받는다.
 *  · 법인 엣지가 묶음을 가져가지 않으면 그 법인은 거기서 멈춘다(보내지 않았으므로 미변경) — 다른 법인은 계속한다.
 *  · 값(비밀번호)은 반환값 · 로그 · 감사에 싣지 않는다.
 */
import { pwDb, jparse } from './db.js';
import { noteRunStart, noteRunEnd } from './inflight.js';
import { opRow, setOp, openCandidates, buildTargetInput, pickWave, stageTally, nextStageOf, approvalDigest, opError, SPLIT_SINGLE_TEXT, APPROVAL_TTL_MS, TWIN_HINT_MARK as TWIN_HINT } from './ops.js';
import { runBatch } from './exec.js';
import { runTarget } from './engine.js';
import { sanitizeResults, addCredSync, credSyncNote, credSyncHead, credSyncAll, CREDSYNC_ALL } from './sanitize.js';
import { enqueueEdgeJob, cancelQueuedEdgeJobs } from './edgeOps.js';
import { planPasswords, ISSUE_TEXT, splitOn } from './policy.js';
import { ATTENTION, TERMINAL, REASONS } from './classify.js';
import { inWindow, tzOfCorp } from './settings.js';
import { syncStored, storeRefusal, flushGuestCopies, rejoinShared } from './credsync.js';
import { HELD_REASON, heldNote } from './acctHold.js';
import { splitBefore, holdServers, elsewhereUse, sharedUse, heldText } from './splitShared.js';
import * as U from './unsaved.js';
import { fillOldRefs, refWaits } from './oldRefs.js';
import { sameIpOf } from './storeEntry.js';
import * as L from './ledger.js';
import { pruneTick } from './prune.js';
import { poolRun } from '../util/pool.js';
import { pushAll } from '../util/pushAll.js';
import { createYielder } from '../util/timeSlice.js';
import { sameServerKey } from './targets.js';

const now = () => Date.now();
const _runs = new Map();   // opId → { stop, note, mode }
let _recovered = null;
const GROUP_PARALLEL = 6;

/** 재시작 뒤 정리(한 번) — '진행 중' 으로 남은 것을 사실에 맞게 돌린다. 변경을 보냈던 서버는 '변경 보냄', 아니면 '대기'. */
export function recover() {
  if (!_recovered) _recovered = (async () => {
    const db = await pwDb();
    db.tx(() => {
      settleRunning(db, null);
      db.run("UPDATE ops SET status = 'paused', note = ?, updated_at = ? WHERE status = 'running'", '포탈이 다시 시작되어 멈췄습니다 — 이어 하기를 누르면 보낸 서버는 검증부터 합니다', now());
    });
  })().catch((e) => { _recovered = null; throw e; });
  return _recovered;
}

/** 이 계정의 마지막 '보냄' 계열 이력이 아직 살아 있는가 — 뒤에 '보내지 않음'(not-sent)이나 거둠(되돌림 · 사람이 정리 · 닫기)이 오면 보낸 것이 아니다. */
const SENT_LIVE = new Set(['sent', 'verified', 'check', 'verify-pending']);
/**
 * '진행 중' 으로 남은 대상 행을 사실에 맞게 돌린다(트랜잭션 안에서 부른다). opId 가 null 이면 전 회차(재시작 복구).
 * 원장이 '보냄' 이거나, 이 회차가 이 서버에 값을 보낸 이력이 **마지막 상태로** 남아 있으면(검증까지 끝나 원장은 승격됐는데 대상 행만 못 고친 경우 — 반증 D6) '변경 보냄'.
 * v3.93 점검 ①-5(재현): 예전에는 이전 시도의 'sent' 이력만 보고(뒤에 not-sent 가 있어도) 보내지 않은 서버를 '변경 보냄' 으로 만들었다 — 검증이 새 값으로 거부 1회를 냈다.
 */
function settleRunning(db, opId) {
  const rows = opId ? db.all("SELECT op_id, key FROM op_targets WHERE state = 'running' AND op_id = ?", opId) : db.all("SELECT op_id, key FROM op_targets WHERE state = 'running'");
  for (const t of rows) {
    let sent = !!db.get("SELECT 1 AS x FROM ledger WHERE key = ? AND plan_op = ? AND phase = 'sent' LIMIT 1", t.key, t.op_id);
    if (!sent) {
      const last = new Map();   // 계정 → 마지막 이력(열람 · 예정 기록은 빼고)
      for (const h of db.all("SELECT account, event FROM ledger_hist WHERE key = ? AND op_id = ? AND event != 'planned' AND event NOT LIKE 'viewed-%' ORDER BY ts, id", t.key, t.op_id)) last.set(h.account, h.event);
      sent = [...last.values()].some((e) => SENT_LIVE.has(e));
    }
    db.run('UPDATE op_targets SET state = ?, reason = ?, done_at = ? WHERE op_id = ? AND key = ?', sent ? 'sent' : 'pending', sent ? 'internal' : '', sent ? now() : null, t.op_id, t.key);
  }
  return rows.length;
}

export const isRunning = (opId) => _runs.has(opId);

/* ── 같은 서버의 두 통로(짝 — v3.118 · 잠금과 메모만) ──────────────────── */

/**
 * 같은 서버 잠금(메모리 · 프로세스 전역 — 회차를 가리지 않는다). 같은 서버(`targets.sameServerKey` — 실행 위치 · 종류 · 주소)의 대상은 **어느 회차의 어느 묶음에서든 한 번에 하나만** 돈다.
 * VM 게스트 통로와 서버 등록부(SSH · WinRM)가 같은 서버를 동시에 바꾸면 둘 다 옛 값으로 들어가 서로 다른 새 값을 넣고, 한쪽 검증이 거부돼 되돌리기가 다른 쪽 값을 덮는다.
 * 잡지 못한 대상은 그 묶음에서 빼 뒤로 미룬다(잡은 채로 기다리지 않는다 — 교착이 없다). 재시작하면 잠금도 실행도 함께 사라진다.
 */
const _serverBusy = new Map();   // 열쇠 → 풀릴 때 끝나는 Promise
export const SERVER_WAIT_POLL_MS = 1000;
const serverKeyOf = (t) => { const ref = jparse(t.ref, {}); return sameServerKey({ channel: t.channel, exec: t.exec, family: ref.family, ip: ref.host }); };
function lockServers(chunk) {
  const take = []; const later = []; const mine = [];
  for (const t of chunk) {
    const k = serverKeyOf(t);
    if (k && _serverBusy.has(k)) { later.push(t); continue; }   // 다른 묶음(다른 회차 포함)이나 이 묶음의 앞 대상이 그 서버를 잡고 있다
    if (k) { let done; _serverBusy.set(k, new Promise((r) => { done = r; })); mine.push([k, done]); }
    take.push(t);
  }
  return { take, later, release: () => { for (const [k, done] of mine.splice(0)) { _serverBusy.delete(k); done(); } } };
}
/** 미룬 대상의 서버가 하나라도 풀릴 때까지(또는 잠깐) 기다린다 — 멈춤(run.stop)은 부르는 쪽이 돌 때마다 다시 본다. 아무것도 잡지 않은 채로만 부른다. */
async function waitServers(rows) {
  const ps = rows.map((t) => _serverBusy.get(serverKeyOf(t))).filter(Boolean);
  if (!ps.length) return;
  let timer; const tick = new Promise((r) => { timer = setTimeout(r, SERVER_WAIT_POLL_MS); timer.unref?.(); });
  try { await Promise.race([...ps, tick]); } finally { clearTimeout(timer); }
}

/**
 * '다른 통로에서 이미 변경됨' **메모**(v3.118 4차 — 사용자 결정 '짝 값 빼고 메모만'). 인증은 한 번도 보내지 않는다 — 결과를 적을 때 원장만 본다.
 *  · 짝 = 회차를 만들 때 굳힌 `ref.twin`(`targets.twinIndex` — VM 하나 + 등록부 하나일 때만. 셋 이상 · 그 칸이 없는 옛 회차는 짝이 없다).
 *  · 붙는 조건(둘 다): ① 이 대상의 결과가 **후보를 실제로 넣어 거부된 불일치**(`twinHintable`) ② 짝 대상이 **같은 작전에서 변경되어 검증된 계정**을 하나 이상 가짐
 *    (`ledger.campaignVerifiedKeys` — 묶음마다 한 문장. 대상 수만큼 조회하지 않는다).
 *  · 상태 · 사유는 엔진이 낸 그대로 둔다. 이 통로의 원장은 건드리지 않고, **짝의 값을 읽지도 서버에 넣지도 않는다**(네 번의 점검이 매번 결함을 낸 구조 — 확인되지 않은 값을
 *    뒤 통로가 서버에 넣는 것 — 을 되살리지 말 것. 시험 `pwrotateTwinMemo3118` 이 소스 스윕과 '짝 있음 = 짝 없음 인증 열' 로 고정한다).
 *  · 표지는 대상 행의 `hint` 칸(`ops.TWIN_HINT_MARK`)이다 — 화면 배지(`ops.publicTarget.twinMemo`)와 차단기 중립(`breakerInput`)이 이 칸만 본다(메모 문구를 파싱하지 않는다).
 *    그 대상의 결과를 다시 적을 때마다 새로 판정한다(달라졌으면 표지와 메모를 거둔다).
 */
const TWIN_HINT_HEAD = '같은 서버로 보이는 다른 통로(';
const TWIN_HINT_TAIL = ')에서 이미 변경됨 — 이 통로의 불일치는 그 때문일 수 있습니다';
/** 메모 문구(고정 — 짝 이름만 끼운다 · 값 없음). */
export const twinHintMemo = (name) => `${TWIN_HINT_HEAD}${String(name ?? '').slice(0, 60)}${TWIN_HINT_TAIL}`;
/** 대상 메모에서 앞에 붙인 '다른 통로' 메모를 뗀다(표지를 거둘 때). 그 메모가 없으면 그대로. */
export function stripTwinHint(detail) {
  const d = String(detail ?? '');
  if (!d.startsWith(TWIN_HINT_HEAD)) return d;
  const j = d.indexOf(TWIN_HINT_TAIL);
  if (j < 0) return d;
  const rest = d.slice(j + TWIN_HINT_TAIL.length);
  return rest.startsWith(' · ') ? rest.slice(3) : rest;
}
/**
 * 메모를 붙일 수 있는 결과인가(순수) — **이 실행이 후보를 실제로 넣어 거부된 것이 있는** 불일치만:
 *  · 로그인 후보 불일치: 상태 `mismatch` + 시도 기록에 거부가 하나 이상(사유 `auth-reject` · 거부 뒤 상한에 걸린 `budget`). 후보를 하나도 넣지 못한 불일치(`no-candidate` · 넣기 전 `budget`)는 아니다.
 *  · 승격 후보 불일치: 상태 `excluded` + 사유 `no-escalation` + 시도 기록에 `su:root` 거부(로그인은 됐는데 root 후보가 거부됨).
 * @param {{state?:string, reason?:string, attempts?:Array<{account?:string, result?:string}>}} res
 */
export function twinHintable(res) {
  const att = Array.isArray(res?.attempts) ? res.attempts : [];
  if (res?.state === 'mismatch') return att.some((a) => a?.result === 'reject');
  if (res?.state === 'excluded' && res.reason === 'no-escalation') return att.some((a) => a?.result === 'reject' && a.account === 'su:root');
  return false;
}
/** 이 결과에서 후보가 거부된 계정 이름(승격 후보 `su:root` 는 root). */
const rejectedAccounts = (res) => [...new Set((Array.isArray(res?.attempts) ? res.attempts : []).filter((a) => a?.result === 'reject' && typeof a.account === 'string').map((a) => (a.account === 'su:root' ? 'root' : a.account)))];
const twinOfRow = (t) => { const tw = jparse(t.ref, {})?.twin; return tw && typeof tw === 'object' && typeof tw.key === 'string' && tw.key && tw.key !== t.key ? { key: tw.key, name: typeof tw.name === 'string' ? tw.name : '' } : null; };
/**
 * 묶음 하나의 결과 가운데 메모를 붙일 대상(key → 메모 문구). 짝이 같은 작전에서 검증한 계정이 있는지는 **묶음 전체를 한 번에** 묻는다.
 * 메모는 덤이다 — 판정이 던져도 결과 반영은 그대로 간다(빈 표).
 * @param {Array<{t:object, res:object}>} pairs @returns {Promise<Map<string, string>>}
 */
async function twinHints(op, pairs) {
  const out = new Map();
  try {
    if (op.kind !== 'os') return out;
    const cand = [];
    for (const { t, res } of pairs) { if (!twinHintable(res)) continue; const tw = twinOfRow(t); if (tw) cand.push({ key: t.key, tw, accs: rejectedAccounts(res) }); }
    if (!cand.length) return out;
    // 5차 2번(재현: 짝이 root 만 바꿨는데 다른 계정 svc 의 거부에도 메모가 붙어, 전 서버의 svc 값이 틀린 회차에서 차단기가 서지 않았다) — **거부된 그 계정**을 짝이 검증했을 때만 붙인다
    const done = await L.campaignVerifiedKeys(op.campaign, cand.map((c) => c.tw.key));
    for (const c of cand) { const v = done.get(c.tw.key); if (v && c.accs.some((a) => v.has(a))) out.set(c.key, twinHintMemo(c.tw.name || c.tw.key)); }
  } catch { /* 메모는 덤이다 */ }
  return out;
}

/**
 * 회차 선점(v3.116 점검 S1 — 재현: 같은 틱에 단계 시작을 두 번 부르면 둘 다 '돌고 있지 않음' 을 보고 같은 서버에 변경 명령을 두 번 보냈다).
 * `ensureIdle` 의 확인과 `_runs` 등록 사이에는 await 가 여럿이라 그 사이에 든 둘째 호출을 막지 못했다. 회차를 바꾸는 동작은 **첫 await 전에** 여기서 자리를 잡는다(동기).
 * 실행이 시작되면 `background` 가 `_runs` 에 올린 뒤에 놓고, 시작하지 않는 동작(새 값 만들기 · 닫기 · 정리)은 끝날 때 놓는다 — 그 동작들이 중간에 양보해도 다른 요청이 끼어들지 못한다.
 * @returns {() => void} 놓기(여러 번 불러도 된다)
 */
const _claims = new Set();
/** 회차를 멈춘 실행의 종류(opId → mode · 메모리 — 재시작 뒤에는 모름). 점검 · 검증이 **자기 오류로** 멈춘 것은 다음 점검 · 검증이 물려받지 않는다(반증 F2). */
const _pausedBy = new Map();
const BUSY_TEXT = '이 회차가 이미 돌고 있습니다';
function claim(opId, text = BUSY_TEXT) {
  const id = String(opId || '');
  if (_runs.has(id) || _claims.has(id)) throw opError(409, text);
  _claims.add(id);
  let held = true;
  return () => { if (held) { held = false; _claims.delete(id); } };
}
export function stopOp(opId) { const r = _runs.get(opId); if (r) { r.stop = true; r.note = r.note || '사람이 멈췄습니다 — 보낸 묶음은 끝까지 받습니다'; cancelQueuedEdgeJobs(opId, '회차를 멈췄습니다'); } return !!r; }

const lightRow = U.lightRow;

/* ── 결과 반영 ──────────────────────────────────────────────────────────── */

async function saveSurvey(db, op, t, sv, state, reason) {
  if (!sv) return;
  const ref = jparse(t.ref, {});
  const allLocal = sv.accounts.length ? 1 : (sv.skippedAccounts.length ? 0 : null);
  db.run(`INSERT INTO survey (key, ts, corp, kind, name, ip, family, login, account, escalation, cls, is_local, is_dc, is_admin, builtin_admin, accounts, reason, op_id, combo)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
          ON CONFLICT(key) DO UPDATE SET ts=excluded.ts, corp=excluded.corp, kind=excluded.kind, name=excluded.name, ip=excluded.ip, family=excluded.family, login=excluded.login, account=excluded.account,
            escalation=excluded.escalation, cls=excluded.cls, is_local=excluded.is_local, is_dc=excluded.is_dc, is_admin=excluded.is_admin, builtin_admin=excluded.builtin_admin, accounts=excluded.accounts, reason=excluded.reason, op_id=excluded.op_id, combo=excluded.combo`,
    t.key, now(), t.corp, t.kind, t.name, t.ip, sv.family || ref.family || null, sv.login, sv.account || null, sv.escalation, state === 'mismatch' ? 'no-login' : sv.cls,
    allLocal, sv.isDc == null ? null : (sv.isDc ? 1 : 0), sv.isAdmin == null ? null : (sv.isAdmin ? 1 : 0), sv.builtinAdmin || null,
    JSON.stringify({ isLocal: sv.isLocal, change: sv.accounts, skipped: sv.skippedAccounts, uses: sv.uses, domain: sv.domain }), reason || '', op.id, null);
}

/**
 * 19회차(사용자 결정 2026-12-24 ② '후보 불일치 + 메모'): 서버가 비밀번호를 묻지 않고 받아 준 계정(엔진 `unasked` — SSH 로그인 · 'su:<계정>' 은 그 계정으로의 su)의 대상 메모(값 없음 ·
 *   가운뎃점 없음). 사유가 후보 불일치 · acct-held 여도 이 사실이 남는다. 사유가 이미 pw-unasked 면 까닭 글은 사유 라벨에 있다 — 계정 이름만(같은 글을 두 번 보이지 않는다 · 4차 L3).
 */
export const UNASKED_HEAD = '비밀번호를 묻지 않고 받아 줌(';
export const unaskedMemo = (list, reason = '') => `${UNASKED_HEAD}${(Array.isArray(list) ? list : []).slice(0, 5).join(', ')})${reason === 'pw-unasked' ? '' : ' — 그 계정의 값은 확인하지 않았습니다(빈 비밀번호 허용이나 질문 없는 PAM — sshd 와 PAM 설정을 확인하세요)'}`;
/** 사전 점검이 붙이는 메모(묻지 않고 받아 줌 · 장부 갈래)를 뗀다 — 다시 점검할 때 앞 판정의 메모가 남지 않게. 장부 메모의 머리는 acctHold.heldNote 의 글이다(시험이 대조한다). */
export const HELD_MEMO_HEAD = '게스트 계정 장부';
const isPreMemo = (x) => x.startsWith(UNASKED_HEAD) || x.startsWith(HELD_MEMO_HEAD);
/** 이 결과가 대상 메모에 남길 조각(값 없음) — 묻지 않고 받아 준 계정 · (사유가 acct-held 면) 장부 갈래와 풀리는 시각. */
export function resultMemos(res) {
  const out = [];
  if (res?.reason === HELD_REASON || (Array.isArray(res?.accounts) && res.accounts.some((a) => a?.reason === HELD_REASON))) { const hn = heldNote(res?.held); if (hn) out.push(hn); }
  if (Array.isArray(res?.unasked) && res.unasked.length) out.push(unaskedMemo(res.unasked, res.reason));
  return out;
}

async function applyPrecheck(op, t, res, { hint = '' } = {}) {
  const db = await pwDb();
  if (res.attempts.length) await L.recordAttempts(op.id, res.attempts.map((a) => ({ key: t.key, ...a })));
  const sv = res.survey;
  const combo = sv?.login === 'ok' && sv.account && sv.fp ? { a: sv.account, fp: sv.fp, ...(sv.rootFp ? { rfp: sv.rootFp } : {}) } : (op.kind === 'esxi' && res.state === 'pending' ? { a: op.cfg.accounts.device, fp: '' } : null);
  db.tx(() => {
    db.run('UPDATE op_targets SET pre_state = ?, pre_reason = ?, pre_at = ?, login_account = ?, escalation = ?, accounts = ?, combo = ?, ms = ? WHERE op_id = ? AND key = ?',
      res.state, res.reason || '', now(), sv?.account || (op.kind === 'esxi' ? op.cfg.accounts.device : null), sv?.escalation || null,
      JSON.stringify(sv?.accounts || []), combo ? JSON.stringify(combo) : null, res.ms, op.id, t.key);
    // '다른 통로에서 이미 변경됨' 메모(값 없음 — `twinHints`): 사전 점검은 대상 메모를 쓰지 않으므로 여기서만 앞에 붙이고, 조건이 풀리면 붙였던 것만 거둔다
    //   19회차: 사전 점검의 판정 메모(묻지 않고 받아 줌 · 장부 갈래 — resultMemos)도 같은 자리다 — 다시 점검하면 앞 판정의 것을 떼고 이번 것을 붙인다(사유가 후보 불일치여도 그 사실이 보인다)
    const row = db.get('SELECT detail, hint FROM op_targets WHERE op_id = ? AND key = ?', op.id, t.key);
    const pre = resultMemos(res);
    const had = row ? String(row.hint === TWIN_HINT ? stripTwinHint(row.detail) : row.detail || '').split(' · ').filter(Boolean) : [];
    if (row && (hint || row.hint === TWIN_HINT || pre.length || had.some(isPreMemo))) {
      const rest = had.filter((x) => !isPreMemo(x));
      db.run('UPDATE op_targets SET detail = ?, hint = ? WHERE op_id = ? AND key = ?', [...(hint ? [hint] : []), ...pre, ...rest].join(' · ').slice(0, 300), hint ? TWIN_HINT : null, op.id, t.key);
    }
  });
  await saveSurvey(db, op, t, sv || (res.state !== 'pending' ? { login: res.state === 'mismatch' ? 'reject' : 'unknown', family: null, account: '', escalation: null, cls: 'unknown', isAdmin: null, isDc: null, builtinAdmin: '', isLocal: {}, uses: {}, accounts: [], skippedAccounts: [], domain: null } : null), res.state, res.reason);
}

/**
 * 대상의 계정 목록에 결과를 **합친다**(v3.116 점검 A1 — 재현). 예전에는 결과의 계정 목록으로 통째로 덮어써, 결과에 없는 계정(보냈는데 결과를 모르는 계정 ·
 * 다시 돌릴 때 건너뛴 이미 끝난 계정)이 목록에서 사라졌다 — `makePlan` 이 줄어든 목록만 보고 '전부 검증됨 → 건너뜀' 으로 닫고, 재검증도 그 계정을 보지 않았다.
 *  · 기존 목록(글자 또는 {account, state} 꼴)의 순서 · 항목을 그대로 두고, 결과에 있는 계정만 상태를 바꾼다. 결과에 없고 '보냄' 목록에 있으면 state 'sent'.
 *  · 잠겨 건너뛴 계정은 state 'skipped'. 재검증(`reverifyAccounts`)은 state 'changed' 인 계정만 본다 — 이름만 있는 항목 · 건너뜀 · 보냄은 이 회차가 확인한 값이 아니다.
 *  · 기존 목록에 없던 계정은 뒤에 붙인다. **계정 이름이 목록에서 사라지는 길은 없다**(바꿀 계정을 다시 정하는 것은 사전 점검뿐이다).
 * @param {string|null} prevText op_targets.accounts @param {{accounts?:Array<{account:string, state:string, reason?:string}>, sentAccounts?:string[]}} res
 */
export function mergeAccounts(prevText, res, lockedSkip = []) {
  const out = []; const at = new Map();
  const put = (name, v) => { if (typeof name !== 'string' || !name) return; if (at.has(name)) { if (v !== undefined) out[at.get(name)] = v; } else { at.set(name, out.length); out.push(v === undefined ? name : v); } };
  const prev = jparse(prevText, []);
  for (const a of Array.isArray(prev) ? prev : []) {
    if (typeof a === 'string') put(a);
    else if (a && typeof a.account === 'string') put(a.account, { account: a.account, state: a.state, reason: a.reason });
  }
  const seen = new Set();
  for (const a of Array.isArray(res?.accounts) ? res.accounts : []) { if (typeof a?.account !== 'string') continue; seen.add(a.account); put(a.account, { account: a.account, state: a.state, reason: a.reason }); }
  for (const a of Array.isArray(res?.sentAccounts) ? res.sentAccounts : []) if (typeof a === 'string' && !seen.has(a)) put(a, { account: a, state: 'sent', reason: '' });
  // 잠겨 있어 건너뛴 계정(반증 F1 — 재현): 이름만 남기면 주기 재검증이 '이 회차가 바꾼 계정' 으로 읽어 잠긴 계정에 로그인을 넣고 서버를 '확인 필요' 로 뒤집었다. 건너뜀을 적는다.
  for (const a of Array.isArray(lockedSkip) ? lockedSkip : []) if (typeof a === 'string' && !seen.has(a)) put(a, { account: a, state: 'skipped', reason: 'account-locked' });
  return out;
}

/**
 * 재검증에서 볼 계정 — 이 회차가 '변경됨' 으로 확인한 계정만(반증 F1). 상태가 하나도 적히지 않은 옛 목록(이름만)이면 예전처럼 전부.
 * @param {string|null} text op_targets.accounts
 */
export function reverifyAccounts(text) {
  const list = jparse(text, []); const arr = Array.isArray(list) ? list : [];
  const named = arr.map((a) => (typeof a === 'string' ? { account: a } : a)).filter((a) => a && typeof a.account === 'string' && a.account);
  return (named.some((a) => a.state) ? named.filter((a) => a.state === 'changed') : named).map((a) => a.account);
}

/**
 * 재검증에서 이 서버의 어느 계정으로 들어가 볼지. ‘변경됨’ 서버는 이 회차가 바꾼 계정 + 포탈에 적지 못한 계정(redo — 저장하는 순간 꺼져 이름만 남은 계정과, 엣지가 ‘다르다’ · ‘못 읽었다’ 고 해 다시 물어야 하는 계정 포함),
 * 그 밖의 서버(다른 계정이 거부돼 미변경 · 확인 필요로 남은 서버)는 포탈에 적지 못한 계정만. 목록에 상태가 없으면(이름만 — 결과를 적기 전에 꺼짐 · 옛 회차) 이 회차가 확정한 계정으로 좁힌다 —
 * 좁히지 않으면 이 회차가 바꾸지 않은 계정에 앞 회차의 값으로 로그인했다(재현).
 */
async function reverifyOf(op, t, redo = new Set()) {
  if (t.state !== 'changed') return [...redo];
  const named = reverifyAccounts(t.accounts); if (jparse(t.accounts, []).some?.((a) => a?.state)) return [...new Set([...named, ...redo])];
  const mine = new Set((await pwDb()).all("SELECT DISTINCT account FROM ledger_hist WHERE key = ? AND op_id = ? AND event = 'verified'", t.key, op.id).map((r) => r.account));
  return [...new Set([...(mine.size ? named.filter((a) => mine.has(a)) : named), ...redo])];
}

/** 서버를 바꾸기 전에 멈춘 이유(값 없음) — 바꾼 비밀번호를 포탈의 저장 계정에 적을 수 없다. */
const storeRefusedText = (no) => `${no.label} ${no.n}대의 바꾼 비밀번호를 포탈에 저장할 수 없어 바꾸지 않았습니다: ${no.reason} 저장하지 않고 바꾸려면 일괄 변경 설정에서 ‘포탈에 저장된 수집 계정 값도 함께 갱신’ 을 끄고 회차를 새로 만드세요.`;

/** 이 회차가 서버마다 바꿀(보낸) 계정 — 대상 수만큼 조회하지 않는다. */
function plannedOf(db, opId) {
  const m = new Map(); for (const r of db.all('SELECT key, account FROM ledger WHERE plan_op = ? AND plan IS NOT NULL', opId)) { if (!m.has(r.key)) m.set(r.key, []); m.get(r.key).push(r.account); }
  return (key) => m.get(key) || [];
}

/** 저장 계정 갱신 결과 → 대상 메모 조각(값 없음). 변경 직후 · 뒤늦은 검증이 같은 문구를 쓴다. 저장하지 못한 것은 적지 않는다 — 화면이 볼 때마다 지금 상태로 판정한다(unsaved.js). */
function syncNotes(s) {
  const notes = [];
  for (const u of new Set(s?.updated || [])) notes.push(u === 'gpu-guest-edge' ? '엣지 배포 사본 갱신 예약(gpu-guest-edge)' : `저장 계정 갱신(${u})`);
  for (const x of new Set((s?.skipped || []).map((k) => `저장 계정 갱신 안 함(${k.where} — ${k.reason})`))) notes.push(x);
  return notes;
}

/**
 * 원장에 확정하고 저장 계정에 적는다. 확정하는 문장이 지금 포탈에 있는 값의 지문을 함께 적으므로(`seen`) 그 사이 꺼져도 ‘아직 적지 못함’ 이 남고, 적은 것을 확인하면 그렇게 적는다.
 * 적지 못한 서버가 생기면 이번 실행에 표시한다(다음 묶음의 장비를 더 바꾸지 않게 — execute).
 */
async function commitAndStore(op, t, account, { oldValue, run, notes, loginNo = 0 }) {
  const c = await commitStored(op, t, account, { oldValue, run, notes });
  // 이 서버의 비밀번호를 방금 바꿨고 그 값으로 로그인됐다 — 그것이 공통 비밀번호면 ‘거부한 서버’ 기록은 지난 일이다(credsync.js). 엣지가 확인한 결과에는 번호가 없다 — 그 엣지가 스스로 지운다. **재검증은 부르지 않는다**: 바꾼 것이 아니어서, 다른 길로만 통하는 서버를 되풀이해 풀고 다시 거부당한다(재현)
  if (c.ok) await rejoinShared(lightRow(t), account, async () => { const v = await L.currentValue(t.key, account); return v.ok ? v.value : ''; }, { loginNo });
  return c;
}
async function commitStored(op, t, account, { oldValue, run, notes }) {
  const light = lightRow(t); const sync = op.cfg.settings.credSync !== false;
  let was = oldValue ?? null; if (sync && was == null && String(t.key).startsWith('vm:')) { const c = await L.currentValue(t.key, account); if (c.ok) was = c.value; }   // 바꾸기 전의 값 — 주소만 같은 등록 항목이 같은 서버인지 가린다(storeEntry.js unsureOf)
  const seen = sync ? await U.seenBefore(light, account, run?.view(), was) : null;
  const c = await L.commitVerified(op.id, op.campaign, t.key, account, { ...(oldValue === undefined ? {} : { oldValue }), seen, method: op.cfg.method });
  const nv = c.ok && sync ? await L.currentValue(t.key, account) : { ok: false };
  if (!nv.ok) return c;
  const s = await syncStored(light, account, nv.value, { opId: op.id, split: splitOn(op), was });
  if (s.failed.length) {
    if (run) run.unsaved = true;
    // 확정할 때 견준 사본은 잠깐 오래된 것일 수 있다 — 그 사이 사람이 바꾼 값이면 지문이 남지 않아 ‘다시 저장’ 이 아니라 ‘직접 확인’ 이 됐다(재현). 실패한 서버만 지금 값을 다시 본다
    if (seen) await L.addSeen(op.id, t.key, account, seen, await U.seenBefore(light, account, undefined, was));
  } else if (seen && !s.updated.some((u) => u.startsWith('gpu-guest'))) await L.markStored(op.id, [{ key: t.key, account, mark: L.seenMark(op.id, seen) }]);   // 게스트 설정은 모아서 쓴다 — 쓴 것은 실행이 끝날 때 확인한다(background)
  pushAll(notes, syncNotes(s));
  return c;
}

/** 이 회차가 이 계정을 바꿨거나 바뀌었는지 모르는가(원장 — 보내기 전에 적은 ‘보냄’ 표시가 근거다). 둘 다 아니면 비밀번호는 바뀌지 않았다. ‘되돌림’ 도 모르는 쪽이다: 서버가 되돌렸다고 답했을 뿐 옛 비밀번호로 로그인해 보지 않았다. */
const touchedBy = (db, opId, key, account) => !!db.get("SELECT 1 AS x FROM ledger WHERE key = ? AND account = ? AND plan_op = ? AND phase IN ('sent','check')", key, account, opId)
  || !!db.get("SELECT 1 AS x FROM ledger_hist WHERE key = ? AND op_id = ? AND account = ? AND event IN ('verified','reverted') LIMIT 1", key, opId, account);
export const SPLIT_NOTE = '공통 계정의 비밀번호는 그대로 두고 이 서버만의 비밀번호로 접속';
/**
 * 이 묶음이 둔 ‘이 서버만의 비밀번호’ 가운데 비밀번호가 바뀌지 않은 것이 분명한 서버의 것을 지운다(묶음마다 — 결과를 원장에 적은 뒤). 못 지운 서버는 그대로 둔다(그 서버에 맞는 값이라 접속은 그대로다).
 *   등록 항목 하나의 주소로 로그인한 대상 **전부**를 본다 — 하나라도 보냈거나 바꿨으면 그 서버의 비밀번호는 옛 공통 값이 아닐 수 있다. 앞 묶음에서 다른 통로로 바꾼 서버의 줄은 여기 없다(이미 있던 줄은 새로 두지 않는다).
 */
function unsplit(db, op, cut, run) {
  const u = cut.undo([...cut.ids].filter(([, v]) => ![...v.keys].some((key) => touchedBy(db, op.id, key, v.account))).map(([id]) => id));
  if (u.left) { run.splitLeft += u.left; console.warn(`[pwrotate] 이 서버만의 비밀번호를 지우지 못한 서버 ${u.left}대${u.reason ? `: ${u.reason}` : ''}`); }
  if (u.done) run.view = U.sharedView(true);
}

async function applyChange(op, t, input, res, { edge, memo = '', hint = '', run = null, split = null }) {
  const db = await pwDb();
  if (res.attempts.length) await L.recordAttempts(op.id, res.attempts.map((a) => ({ key: t.key, ...a })));
  const planned = (await L.plannedAccounts(op.id, t.key)).map((r) => r.account);
  const fpValue = input._fpValue || new Map();
  const notes = [];
  const untouched = ['unreachable', 'mismatch', 'excluded'].includes(res.state) || (res.state === 'failed' && !res.accounts.length);
  if (untouched) {
    for (const a of planned) await L.unmarkSent(op.id, t.key, a);
  } else {
    const seen = new Set();
    for (const a of res.accounts) {
      seen.add(a.account);
      const oldValue = a.oldFp ? (fpValue.get(a.oldFp) ?? null) : null;
      if (a.state === 'changed') {
        const kept = []; const c = await commitAndStore(op, t, a.account, { oldValue, run, notes: kept, loginNo: a.loginNo });
        if (!c.ok) { notes.push(`${a.account}: 원장 반영 실패`); continue; }
        if (c.prevIssue) notes.push(`${a.account}: ${L.OLD_ISSUE_TEXT[c.prevIssue]}${c.prevIssue === 'seal-failed' && c.hasPrevious ? ' — 원장의 직전 현재 값이 이전 값으로 남았습니다' : ''}`);
        pushAll(notes, kept);
      } else if (a.state === 'check' || a.state === 'verify-pending') {
        const m = await L.markCheck(op.id, t.key, a.account, a.state === 'check' ? { oldValue } : { oldValue, event: 'verify-pending' });
        if (m && m.prevIssue) notes.push(`${a.account}: ${L.OLD_ISSUE_TEXT[m.prevIssue]}`);
      }
      else if (a.state === 'reverted') { await L.unmarkSent(op.id, t.key, a.account); await L.dropPlan(op.id, t.key, a.account, 'reverted'); }
      else await L.unmarkSent(op.id, t.key, a.account);                         // failed · pending — 바뀌지 않음
    }
    const keep = res.state === 'sent' ? (res.sentAccounts.length ? new Set(res.sentAccounts) : (edge ? null : new Set())) : new Set();
    for (const a of planned) if (!seen.has(a) && keep && !keep.has(a)) await L.unmarkSent(op.id, t.key, a);
  }
  // 잠겨 있어 건너뛴 계정(v3.94): 보내지 않은 예정 값을 원장에 남기지 않고(회차를 닫을 때까지 '변경 예정' 으로 보였다), 사람이 볼 메모를 남긴다(계정 이름 · 사유 — 값 없음).
  //   건너뜀은 엔진이 '잠겨 있음' 을 확인한 경우뿐이다(그 계정에는 변경 명령을 부르지 않았다) — 결과를 모르는 계정은 여기 오지 않는다.
  let lockedSkip = [];
  if (!untouched) {
    lockedSkip = (res.survey?.skippedAccounts || []).filter((x) => x?.why === 'account-locked' && typeof x.account === 'string').map((x) => x.account).filter((a) => planned.includes(a) && !res.accounts.some((r) => r.account === a));
    for (const a of lockedSkip) { await L.unmarkSent(op.id, t.key, a); await L.dropPlan(op.id, t.key, a, 'unchanged'); }
    if (lockedSkip.length) notes.push(`잠긴 계정은 바꾸지 않음(${lockedSkip.slice(0, 5).join(', ')})`);
  }
  // 17회차 P-1: 게스트 계정 장부가 막아 로그인을 보내지 않은 서버 — 사유(acct-held)에 더해 갈래 · 풀리는 시각을 메모로(고정 문구 · 값 없음 — 엣지 결과도 정제된 갈래로 중앙이 만든다)
  //   19회차(사용자 결정 ②): 서버가 비밀번호를 묻지 않고 받아 준 계정(엔진 unasked)도 앞에 — 사유가 후보 불일치 · acct-held 여도 그 사실이 남는다(resultMemos 하나 — 사전 점검과 같은 글)
  notes.unshift(...resultMemos(res));
  if (split?.has(t.key) && touchedBy(db, op.id, t.key, split.get(t.key))) notes.push(SPLIT_NOTE);
  if (memo) notes.unshift(memo);
  if (hint) notes.unshift(hint);   // '다른 통로에서 이미 변경됨'(메모만 — 상태 · 사유 · 원장은 그대로). 결과를 적을 때마다 표지를 새로 쓴다(조건이 풀렸으면 거둔다)
  db.run('UPDATE op_targets SET state = ?, reason = ?, detail = ?, accounts = ?, done_at = ?, ms = ?, hint = ? WHERE op_id = ? AND key = ?',
    res.state, res.reason || '', notes.join(' · ').slice(0, 300), JSON.stringify(mergeAccounts(t.accounts, res, lockedSkip)), now(), res.ms, hint ? TWIN_HINT : null, op.id, t.key);
  if (res.survey) await saveSurvey(db, op, t, res.survey, res.state, res.reason);
}

/** 재검증이 확인하지 못한 계정의 메모(고정 문구 — 값 없음). ‘재검증 ’ 으로 시작한다: 다음 재검증이 앞 메모를 거둔다. 문구 안에 가운뎃점(메모를 나누는 글자)을 쓰지 않는다. */
export const REVERIFY_LEFT = Object.freeze({
  known: (a) => `재검증 안 함(${a}) — 앞서 거부됐거나 확인되지 않은 값이라 주기 재검증이 보내지 않았습니다(‘재검증’ 을 누르면 보냅니다)`,
  unopened: (a) => `재검증 안 함(${a}) — 원장의 값을 열지 못했습니다`,
  via: (a) => `재검증 확인 안 됨(${a}) — 로그인할 계정이나 앞 계정에서 멈춰 보내지 않았습니다`,
  net: (a) => `재검증 확인 안 됨(${a}) — 비밀번호를 보내기 전에 멈췄습니다(연결 실패, 호스트 키나 인증서 미승인, vCenter 나 호스트의 응답 없음, VM 꺼짐이나 작업 중 가운데 하나)`,
  nopw: (a) => `재검증 확인 안 됨(${a}) — 서버가 비밀번호 로그인을 받지 않아 보내지 않았습니다(sshd 설정을 확인하세요)`,
  more: (a) => `재검증 확인 안 됨(${a}) — 서버가 비밀번호 말고 다른 인증도 요구해 들어가지 못했습니다(2단계 인증)`,
  unasked: (a) => `재검증 확인 안 됨(${a}) — 서버가 비밀번호를 묻지 않고 로그인이나 su 를 받아 줘 값을 확인할 수 없었습니다(빈 비밀번호 허용이나 질문 없는 PAM — sshd 와 PAM 설정을 확인하세요)`,
  late: (a) => `재검증 확인 안 됨(${a}) — 답을 받지 못했습니다(시한 초과이거나 연결이 끊김, 주기 재검증은 이 값을 다시 보내지 않습니다)`,
  silent: (a) => `재검증 확인 안 됨(${a}) — 법인 엣지가 결과를 알리지 않았습니다(주기 재검증은 이 값을 다시 보내지 않습니다)`,
  unproven: (a) => `재검증 확인 안 됨(${a}) — 거부됐거나 그 계정의 로그인이 막혀 있을 수 있습니다(주기 재검증은 이 값을 다시 보내지 않습니다)`,
  // 17회차 P-1(병합 — v3.130 의 재검증 메모 표에 옮김): 게스트 계정 장부가 막아 재검증 로그인을 보내지 않았다 — 상태는 그대로(통과도 거부도 아니다) · 메모만. 갈래 · 풀리는 시각은 heldNote(값 없음)
  held: (a, res) => `재검증 보류 ${new Date().toISOString().slice(0, 16)}Z — ${heldNote(res?.held) || REASONS[HELD_REASON]} — 계정 ${a}`,
});
/**
 * 거부된 계정(표지 `ledger_stale` 에서 읽는다) — **지난 일만** 적는다(칸이 300자라 길게 쓰면 다른 메모가 잘린다). ‘거부된 값은 다시 보내지 않는다’ 고 **앞일을 단정하지 말 것**: 나가는지는 통로 · 로그인할 계정인지 ·
 *   누가 눌렀는지에 따라 다르고, 그 조건을 여기서 다시 셈하던 판은 회차마다 다른 경우에 틀린 말을 했다(재현 셋 — 게스트 Windows · 주기 재검증 · 로그인할 계정). ‘그 뒤로 확인되지 않음’ · ‘마지막 거부’ 도 적지 않는다 — 다른 회차가 그 값으로 통하거나 거부돼도 이 글은 고쳐지지 않는다(재현).
 */
export const REVERIFY_REFUSED = (list, ts) => `재검증 거부(${list}) — 바꾼 비밀번호로 로그인되지 않았습니다(${new Date(ts).toISOString().slice(0, 16)}Z). 장비의 비밀번호를 확인하세요`;
const REVERIFY_REJECT = '재검증에서 원장 값이 거부됨 — 변경 뒤 값이 다시 바뀌었거나 서버의 로그인 방식 설정이 바뀌었을 수 있습니다';
/** 결과에서 ‘이 계정의 값은 보내지 않았다’ 를 읽는다 — 돈 쪽이 알린 목록 그대로. 그 목록을 모르는 옛 엣지만 로그인 결과로 짐작한다. */
const unsentIn = (res) => { const l = new Map((Array.isArray(res?.accounts) ? res.accounts : []).map((a) => [a?.account, a?.login])); return Array.isArray(res?.unsent) ? (a) => res.unsent.includes(a) : (a) => l.get(a) === 'unreachable' || l.get(a) === 'hostkey'; };
/** 재검증할 계정 가운데 통과도 거부도 아닌 것 — 까닭 → 계정들. res = null 이면 이 서버의 결과가 없다(보낼 것이 없었거나 엣지가 회신하지 않았다). */
function reverifyLeft(input, res) {
  const out = new Map(); const add = (why, a) => { if (!out.has(why)) out.set(why, []); out.get(why).push(a); };
  for (const a of input?._skip || []) add('known', a);
  for (const a of input?._unopened || []) add('unopened', a);
  const got = new Map((Array.isArray(res?.accounts) ? res.accounts : []).map((a) => [a?.account, a])); const unsent = unsentIn(res);
  const all = [...(input?.verify || []).map((v) => v.account), ...(input?.via ? [input.via.account] : [])];
  for (const v of input?.verify || []) {
    const a = got.get(v.account);
    if (a?.state === 'changed' || a?.state === 'check') continue;
    if (input.viaRejected === true && !v.direct) add('via', v.account);
    else if (!res) add('silent', v.account);
    else if (a?.login === 'held') add('held', v.account);   // 17회차 P-1 — 보내지 않았다(장부). 'via' · 'net' 으로 적지 않는다
    else if (a?.login === 'no-password') add('nopw', v.account);
    else if (a?.login === 'more-auth') add('more', v.account);
    else if (a?.login === 'pw-unasked') add('unasked', v.account);   // 보내지 않았다 — 'via' · 'net' 으로 적지 않는다(서버 설정의 일)
    else if (unsent(v.account)) add(a?.login !== 'unreachable' && a?.login !== 'hostkey' && all.some((x) => !unsent(x)) ? 'via' : 'net', v.account);   // 다른 계정의 값은 나갔다 — 거기서 멈춘 것이다
    else add(!a || a.login === 'timeout' || a.login === 'unreachable' ? 'late' : 'unproven', v.account);   // 보낸 뒤 답이 없다(결과에 그 계정이 없으면 대상 시한이 끊은 것이다)
  }
  return out;
}
/**
 * 재검증(9번) — 원장의 현재 값으로 다시 들어가 본 결과를 적는다. 거부가 분명하면 ‘확인 필요’(누군가 · 무언가 값을 덮어썼다). 원장의 값은 건드리지 않는다.
 *  · **보내지 않았거나 확인하지 못한 서버의 상태는 바꾸지 않는다** — 그 사실은 메모로 말한다. 주기 재검증이 보내지도 않고 ‘확인 필요’ 로 바꾸던 판은, 장비가 원장 그대로인 서버도 사람이 다시 확인할 단추가 없었다(재현).
 *  · 통과라고 적는 것은 볼 계정을 **모두** 확인했을 때뿐이다.
 */
async function applyReverify(op, t, res, { run = null, lost = null, att = [] } = {}, input = null) {
  const db = await pwDb(); const accounts = (Array.isArray(res?.accounts) ? res.accounts : []).filter((a) => typeof a?.account === 'string');
  if (res?.state === 'check') db.run("UPDATE op_targets SET state = 'check', reason = 'verify-reject', detail = ? WHERE op_id = ? AND key = ? AND state = 'changed'", REVERIFY_REJECT, op.id, t.key);
  // 포탈에 적지 못한 계정만, 로그인이 통했을 때만 다시 저장한다 — 전 대상을 원장 값으로 맞추지 않는다(unsaved.js 머리말의 재현 둘).
  const ok = new Set(accounts.filter((a) => a.state === 'changed').map((a) => a.account));
  const again = ok.size && op.cfg.settings.credSync !== false ? await U.saveAgain(op, t, ok, run?.view()) : [];
  const row = db.get('SELECT state, detail FROM op_targets WHERE op_id = ? AND key = ?', op.id, t.key);
  const memos = [...reverifyLeft(input, res)].map(([why, list]) => REVERIFY_LEFT[why](list.slice(0, 5).join(', '), res));
  // 거부된 계정은 원장에 '재검증 거부' 표지를 남긴다 — 같은 작전의 다음 회차가 이 서버를 끝난 서버로 건너뛰지 않게(반증 v3.94-7). 통과한 계정은 표지를 지운다.
  for (const a of accounts) {
    if (a.state === 'check' && res.state === 'check') await L.markStale(op.id, t.key, a.account);
    else if (a.state === 'changed') await L.clearStale(t.key, a.account);
  }
  // 시도 기록은 표지 뒤에 남긴다 — 낡음 표지의 이력 사건이 '재검증 거부' 로 남게(먼저 적으면 `recordAttempts` 가 '현재 값 거부' 로 표지를 만든다)
  if (att.length) await L.recordAttempts(op.id, att, { clear: true });
  // 포탈에 바꾼 값이 없는 채 그 값이 거부됐다 — 이 뒤로는 저장하지 못한 서버로 세지 않으므로(unsaved.js) 그 사실을 여기 남긴다. 계정이 여럿이면 어느 계정의 일인지 밝힌다.
  const gone = accounts.filter((a) => a.state === 'check' && lost?.get(t.key)?.has(a.account)).map((a) => a.account);
  if (gone.length) memos.unshift(LOST_MEMO(gone.slice(0, 5).join(', ')));
  // 일부 계정만 바뀐 서버는 거부가 상태에 드러나지 않는다 — 엣지의 값이 다르다던 표시도 거부와 함께 사라져, 화면에 아무 말이 없었다(재현).
  //   이번 결과가 아니라 **표지**에서 만든다: 다른 계정만 다시 본 다음 재검증이 이 글을 거두면, 거부는 그대로인데 화면이 다시 조용해졌다(재현).
  if (!(row?.state === 'check' && String(row.detail || '').includes(REVERIFY_REJECT))) {
    const seen = new Set(accounts.filter((a) => a.state === 'check').map((a) => a.account));
    const refused = (await L.staleIn(op.id, t.key)).filter((r) => row?.state !== 'changed' || seen.has(r.account));
    if (refused.length) memos.unshift(REVERIFY_REFUSED(refused.slice(0, 5).map((r) => r.account).join(', '), Math.max(...refused.map((r) => r.ts))));
  }
  // 통과 표시는 ‘변경됨’ 서버에만 — 다른 계정이 거부돼 ‘미변경’ 으로 남은 서버는 앞 메모를 지키고 다시 저장한 결과만 더한다. 새로 안 것을 앞에 둔다(칸이 300자다)
  //   앞 재검증의 메모는 언제나 거둔다 — 새로 할 말이 없을 때 그냥 두던 판은 로그인이 통한 뒤에도 ‘보내지 않았습니다’ 가 남았다(재현)
  //   앞서 거부됐을 때의 글은 이 회차가 바꾼 계정이 **이번에 모두** 통했을 때만 거둔다 — ‘거부 표지가 없다’ 로 가르면 앞 계정에서 멈춰 보내지도 못한 계정이 확인된 것처럼 조용해진다(재현)
  //   경유로 통한 계정도 통한 것이다(재검증의 경유는 원장의 지금 값뿐이다 — 후보를 읽지 않는다) — 거부 표지가 있는 계정은 재검증 목록에서 빠지고 경유로만 나가므로, 빼고 세면 모두 통해도 글이 영영 남았다(재현)
  const passed = new Set([...ok, ...(input?.via && res?.via?.login === 'ok' && res.via.account === input.via.account ? [input.via.account] : [])]);
  const mine = ok.size ? await L.changedIn(op.id, t.key) : []; const over = mine.length > 0 && row?.state !== 'check' && mine.every((a) => passed.has(a));
  const rest = U.withNotes(row?.detail).split(' · ').filter((x) => x && !x.startsWith('재검증 ') && !(over && (x === REVERIFY_REJECT || x.startsWith(LOST_HEAD))));
  const parts = row?.state === 'changed' && res?.state === 'changed' && !memos.length ? [...again, `재검증 통과 ${new Date().toISOString().slice(0, 16)}Z`]
    : rest[0] === REVERIFY_REJECT ? [...rest, ...memos, ...again] : [...memos, ...again, ...rest];
  const text = [...new Set(parts.filter(Boolean))].join(' · ').slice(0, 300);
  if (row && text !== (row.detail || '')) db.run('UPDATE op_targets SET detail = ? WHERE op_id = ? AND key = ?', text, op.id, t.key);
}

/** 재검증이 이 서버에 보내려는 (계정, 지문) — 보내기 직전에 적는다(ledger.noteReverifySent). */
const reverifyRows = (input, verify) => [...verify.map((v) => ({ key: input.key, account: v.account, fp: input._fps[v.account] })), ...(input.via && input._viaFp ? [{ key: input.key, account: input.via.account, fp: input._viaFp }] : [])];
/** 결과를 보고 그 줄을 지운다 — 통과한 값 · 보내지 않은 값만. 거부 · 모름 · 답 없음은 남는다. */
function settleReverifySent(settle, input, rows, res) {
  if (!res || !settle) return; const got = new Map((Array.isArray(res.accounts) ? res.accounts : []).map((a) => [a?.account, a?.login])); const unsent = unsentIn(res);
  const loginOf = (r) => { const own = input._fps[r.account] === r.fp ? got.get(r.account) : undefined; return own === 'ok' || own === 'reject' ? own : input.via?.account === r.account && input._viaFp === r.fp ? res.via?.login ?? own : own; };
  settle(rows.filter((r) => loginOf(r) === 'ok' || (loginOf(r) === 'more-auth' && !unsent(r.account))));   // more-auth = 서버가 그 값이 맞다고 했다 — 다음 주기에 다시 봐도 거부가 쌓이지 않고, 설정을 되돌리면 저절로 통과한다
  settle(rows.filter((r) => loginOf(r) !== 'ok' && loginOf(r) !== 'reject' && unsent(r.account)), { unsent: true });
}

async function applyVerify(op, t, res, { re = false, run = null, lost = null } = {}, input = null) {
  const db = await pwDb();
  // v3.93 점검 ③-1: 검증의 인증 결과(통과 · 거부)도 시도 기록에 남긴다 — 예전에는 검증의 거부가 시도 예산 밖이었다(계정 잠금 산수에 안 잡혔다)
  //   v3.118 2차 S4: **경유(로그인) 계정의 열기 결과**도 남긴다 — 예전에는 경유의 거부가 어디에도 남지 않아, 틀린 경유 값이 검증할 때마다 다시 나갔다(`verifyInput` 이 이 기록을 본다).
  //   경유 계정이 곧 검증 대상이면 엔진이 열기 한 번을 그 계정의 판정으로 쓴다(인증 1회) — 기록도 한 줄이다.
  //   v3.118 3차 T7(재현): **재검증**의 인증 거부는 시도 기록에 남지 않았다 — 사람이 누른 재검증의 거부가 잠금 산수 밖이었다.
  //   재검증도 거부를 지문과 함께 남긴다(검증의 거부 기록과 같은 함수 · 같은 효과: 창 안 거부 수 · 거부된 조합 · 원장 값이면 낡음 표지). 재검증의 통과는 그 조합이 거부 집합에
  //   있거나 그 계정에 거부 표지가 있을 때만 남긴다(그 거부를 푼다) — 전 대상의 통과를 주기마다 쌓지 않는다. 차단기는 대상 상태로 판정하므로 이 기록과 무관하다.
  const att = [];
  if (input?._fps) {
    const marked = re ? await L.staleOf(t.key) : null;   // 거부 표지가 있는 계정의 통과도 남긴다 — 시도 기록이 정리된 뒤에도 표지를 지울 수 있게
    const keep = (account, fp, result) => !re || result === 'reject' || marked.has(account) || ['', 'su:'].some((p) => input._rejected?.has(`${p}${account}\n${fp}`));
    for (const a of Array.isArray(res.accounts) ? res.accounts : []) if ((a.login === 'ok' || a.login === 'reject') && input._fps[a.account] && keep(a.account, input._fps[a.account], a.login)) att.push({ key: t.key, account: a.account, fp: input._fps[a.account], result: a.login });
    const via = res.via;
    if (via && (via.login === 'ok' || via.login === 'reject') && input.via && via.account === input.via.account && input._viaFp && !att.some((a) => a.account === via.account && a.fp === input._viaFp) && keep(via.account, input._viaFp, via.login)) att.push({ key: t.key, account: via.account, fp: input._viaFp, result: via.login });
    // 같은 비밀번호가 su 로 거부된 적이 있으면 그 거부도 푼다 — ‘su:root’ 의 거부가 남아 사람이 눌러 통과한 서버도 다음 주기 재검증에서 다시 빠졌다(재현)
    for (const a of att.filter((x) => x.result === 'ok')) if (input._rejected?.has(`su:${a.account}\n${a.fp}`)) att.push({ ...a, account: `su:${a.account}` });
    if (att.length && !re) await L.recordAttempts(op.id, att);
  }
  if (re) return applyReverify(op, t, res, { run, lost, att }, input);
  // 뒤늦은 검증에서도 저장 계정 갱신의 결과(갱신 · 실패 · 건너뜀)를 대상 메모에 남긴다(v3.116 점검 B8 — 예전에는 반환값을 버려 실패가 어디에도 보이지 않았다)
  const notes = [];
  for (const a of res.accounts) {
    if (a.state === 'changed') {
      await commitAndStore(op, t, a.account, { run, notes, loginNo: a.loginNo });
    } else if (a.state === 'check') await L.markCheck(op.id, t.key, a.account, {});
  }
  if (notes.length) {
    const cur = db.get('SELECT detail FROM op_targets WHERE op_id = ? AND key = ?', op.id, t.key)?.detail || '';
    db.run('UPDATE op_targets SET detail = ? WHERE op_id = ? AND key = ?', [...new Set([...(cur ? cur.split(' · ') : []), ...notes])].join(' · ').slice(0, 300), op.id, t.key);
  }
  // 대상의 계정 목록에도 검증 결과를 합친다(이름은 지우지 않는다 — mergeAccounts)
  if (res.accounts.length) db.run('UPDATE op_targets SET accounts = ? WHERE op_id = ? AND key = ?', JSON.stringify(mergeAccounts(t.accounts, { accounts: res.accounts.map((a) => ({ account: a.account, state: a.state, reason: a.state === 'check' ? 'verify-reject' : '' })) })), op.id, t.key);
  const left = await L.plannedAccounts(op.id, t.key);
  const live = left.filter((r) => r.phase === 'sent' || r.phase === 'check');   // 보낸 계정 가운데 아직 확정되지 않은 것
  // 보낸 계정이 전부 확인됐는데 보내지 않은 계정(예정)이 남았으면 '일부만 바뀜' 이다 — 변경됨도 결과 모름도 아니다. 다시 대기로 돌리면 끝난 계정은 건너뛰고 남은 계정만 바꾼다(D5).
  const state = !left.length ? 'changed' : !live.length ? 'failed' : live.some((r) => r.phase === 'check') && res.accounts.some((a) => a.state === 'check') ? 'check' : null;
  if (state) db.run('UPDATE op_targets SET state = ?, reason = ?, done_at = ? WHERE op_id = ? AND key = ?', state, state === 'check' ? 'verify-reject' : state === 'failed' ? 'partial-left' : '', now(), op.id, t.key);
  // 3차 T3: 경유 값이 거부된 적이 있어 **인증을 보내지 않고** 남은 서버 — 왜 기다리는지 대상 행의 **사유 코드**로 남긴다(예전에는 아무 표시 없이 '검증 대기' 였다).
  //   4차 L3: 문구는 사유의 라벨(`classify.REASONS`) 하나다 — 대상 메모에 같은 글을 또 싣지 않는다(화면에 두 번 보였다). 덮기 전 사유는 `reason_prev` 에 두었다가
  //   그 사정이 풀린 검증(경유를 넣었다)에서 되돌린다(예전에는 빈 값이 됐다 — '엣지 회신 없음' 같은 원래 사유를 잃었다). 상태가 확정되면 그 사유가 이긴다. 상태는 건드리지 않는다.
  const waitCode = waitReasonOf(input, res);
  const isWait = (r) => r === VIA_REJECTED_REASON || r === HELD_REASON || r === UNASKED_REASON || r === HASH_DIFFER_REASON;
  const row = db.get('SELECT state, reason, reason_prev FROM op_targets WHERE op_id = ? AND key = ?', op.id, t.key);
  if (row && waitCode && !state && (row.state === 'sent' || row.state === 'verify-pending')) {
    if (row.reason !== waitCode) db.run('UPDATE op_targets SET reason = ?, reason_prev = ? WHERE op_id = ? AND key = ?', waitCode, isWait(row.reason) ? (row.reason_prev ?? '') : (row.reason || ''), op.id, t.key);
  } else if (row && (isWait(row.reason) || row.reason_prev != null)) {
    db.run('UPDATE op_targets SET reason = ?, reason_prev = NULL WHERE op_id = ? AND key = ?', isWait(row.reason) ? (row.reason_prev || '') : row.reason, op.id, t.key);
  }
}

/** 23회차(반증 R23-L2): 해시 대조가 '다름'(변경 길 · 검증 길 같은 사유 — classify.REASONS). */
export const HASH_DIFFER_REASON = 'su-unasked-hash-differ';
/**
 * 검증 대기의 까닭(대상 행의 사유 칸 — 덮기 전 사유는 reason_prev). 순위 고정(시험 pwrotateNoPw19 P13): 경유 거부 > 장부 보류 > 묻지 않고 받아 줌.
 *  · 3차 T3: 경유 값이 거부된 적이 있어 **인증을 보내지 않고** 남은 계정 — via-rejected.
 *  · 17회차 P-1: 게스트 계정 장부가 막아 **로그인을 보내지 않고** 남은 계정 — acct-held(사정이 풀린 검증에서 원래 사유로 되돌린다 · 두 기다림 사유 사이를 오가도 reason_prev 는 처음 사유를 지킨다).
 *  · 서버가 비밀번호를 묻지 않고 받아 줘 확인하지 못한 계정(pw-unasked — chSsh.js · 19회차부터 su 도 — linux.js trySu): 까닭이 서버 설정(sshd · PAM)이라는 것을 사람이 본다.
 * @returns {''|'via-rejected'|'acct-held'|'su-unasked-hash-differ'|'pw-unasked'}
 */
export function waitReasonOf(input, res) {
  const accounts = Array.isArray(res?.accounts) ? res.accounts : [];
  if (input?.viaRejected === true && accounts.some((a) => a?.state === 'verify-pending')) return VIA_REJECTED_REASON;
  if (accounts.some((a) => a?.login === 'held')) return HELD_REASON;
  if (accounts.some((a) => a?.login === 'pw-unasked' && a?.hashDiffer === true)) return HASH_DIFFER_REASON;   // 23회차 R23-L2: 해시가 다름 — '모름' 보다 앞선다
  if (accounts.some((a) => a?.login === 'pw-unasked')) return UNASKED_REASON;
  return '';
}

/* ── 묶음 실행 ──────────────────────────────────────────────────────────── */

/**
 * 검증 입력. v3.93 점검 ③-1(재현): 예전에는 원장 단계를 보지 않고 예정 값을 먼저 썼다 — 아직 **보내지 않은** 로그인 계정의 예정 값으로 접속해
 * 거부가 두 번 나가고(시도 기록 밖), 실제로 바뀐 계정은 확인되지 못한 채 서버가 '확인 필요' 가 됐다.
 *  · 검증하는 계정 = 이 회차가 **보낸** 계정만(원장 단계 sent · check). 예정 값을 열지 못하면 그 계정은 건너뛴다(옛 값으로 대신 확인하지 않는다 — 옛 값 로그인 성공이 '검증됨' 이 되면 안 된다).
 *  · 경유(로그인) 계정의 값 = 그 계정을 보냈으면 예정 값, 아니면 원장의 현재 값, 그것도 없으면 사전 점검에서 맞은 후보(combo).
 *  · 경유 값의 지문(`_viaFp`)을 함께 둔다 — 경유 열기의 맞음 · 거부를 시도 기록에 남긴다(`applyVerify`).
 */
async function verifyInput(op, t, { re = false, auto = false, redo = null } = {}, cands = []) {
  const ref = jparse(t.ref, {});
  const base = { key: t.key, channel: t.channel, family: ref.family, host: ref.host, port: ref.port, vcenterId: ref.vcenterId, moref: ref.moref, esxHost: ref.esxHost, sshPort: ref.sshPort, sameIp: sameIpOf(t.key, ref) };
  const login = t.login_account || '';
  // 관리자를 거쳐 바꾸는 통로(ESXi — vCenter 의 계정 관리자): 통로 '열기' 는 그 계정의 인증이 아니다(vCenter 에 호스트가 연결돼 있는지만 본다).
  //   직접 확인(direct)으로 두면 검증이 로그인 없이 '변경됨' 을 확정했다(v3.116 점검 C1 — 재현). 그 계정으로 호스트에 직접 로그인하는 길(validate)로만 확인한다.
  const viaManager = op.kind === 'esxi' || t.channel === 'esxi';
  const verify = []; const fps = {};
  const cur = async (a) => { const c = await L.currentValue(t.key, a); return c.ok ? c.value : null; };
  const live = re ? new Set() : new Set((await L.plannedAccounts(op.id, t.key)).filter((r) => r.phase === 'sent' || r.phase === 'check').map((r) => r.account));
  const valueOf = async (a) => { if (re) return cur(a); const p = await L.plannedValue(op.id, t.key, a); return p.ok ? p.value : null; };
  const accounts = re ? await reverifyOf(op, t, redo?.get(t.key)) : [...live];
  const st = login || re ? await L.attemptState(t.key, { windowMs: op.cfg.settings.tryWindowMin * 60_000 }) : null;
  // 주기 재검증은 이 서버에서 통과하지 못한 값을 다시 보내지 않는다(판정은 ledger.autoHold 하나 — 확인할 계정 · 경유할 계정이 함께 쓴다). 같은 서버를 다룬 회차 · 단계가 여럿이면 그 수만큼 자동으로 나가 계정을 잠갔다(재현).
  //   사람이 누른 재검증은 보낸다(통하면 풀린다)
  const hold = re && auto ? await L.autoHold(t.key, st.rejected) : null; const skip = []; const unopened = [];
  for (const a of accounts) {
    const v = await valueOf(a); if (!v) { unopened.push(a); continue; }
    const fp = await L.fingerprint(v); if (hold?.(a, fp, true)) { skip.push(a); continue; }
    // 19회차 R18-M1(묶음 C 약속): 첫 검증(re 없음)의 값은 이 회차가 그 대상 · 계정에 변경으로 보낸 예정 값이다(live = phase sent · check) — 장부가 막지 않는다(afterSend · 결과는 센다)
    verify.push({ account: a, value: v, direct: !viaManager && (a === login || ref.family === 'device' && op.kind === 'idrac'), ...(re ? {} : { afterSend: true }) }); fps[a] = fp;
  }
  // 경유(로그인) 값 고르기 — v3.118 3차 T3(재현: 로그인 계정의 원장 현재 값이 이 서버에서 이미 거부됐는데도 그 값만 경유로 골라, 인증 없이 '검증 대기' 에 영영 갇혔다).
  //  · 순서: 이 회차가 그 계정을 보냈으면 예정 값. 아니면 원장의 현재 값 — 단 그 값이 **거부된 적이 있거나 낡음 표지**가 있으면 뒤로 미루고,
  //    **이 서버에서 그 계정으로 실제로 통한 값**(시도 기록의 가장 최근 맞은 지문 `lastOk` → 사전 점검의 조합 지문)을 먼저 쓴다. 지문의 값은 이 회차의 후보에서만 찾는다
  //    (다른 대상의 원장 값은 읽지 않는다 — 4차: 짝 값 경유를 없앴다). 원장 값이 없을 때도 같은 순서다.
  //  · 시도 상한(계정당 · 서버당)은 여기서 보지 않는다(5차 1번 — 재현: 서버 전체 거부 수로 경유를 막았더니, 사전 점검에서 다른 계정 · su 후보가 거부된 서버는 **거부된 적 없는 로그인 값**으로도
  //    검증하지 못해 시도 창 내내 '검증 대기' 에 갇혔다. 이전 릴리스는 그 서버를 확정했다). 경유는 추측이 아니다 — 넣는 값은 원장 값 · 이 서버에서 통한 값뿐이고, 거부된 (계정, 지문)은 아래에서 막는다.
  //  · 막힌 조합은 넣지 않는다: 사람이 누른 검증은 **시도 창 안에서** 거부된 (계정, 지문), 주기 재검증(자동)은 **한 번이라도** 거부된 (계정, 지문) — 자동으로는 다시 넣지 않는다.
  //    고를 값이 막힌 것뿐이면 경유 없이 간다(`viaRejected` — 경유가 필요한 계정은 인증 없이 '검증 대기'. 대상 행에 사유 `via-rejected` 와 고정 메모를 남긴다 · `applyVerify`).
  //    시도 창이 지난 뒤 사람이 검증을 누르면 그 값을 한 번 다시 넣는다(영영 갇히지 않는다 — 거부되면 다시 기록되고 다음 창까지 막힌다).
  let viaValue = null; let viaFp = ''; let viaRejected = false; let curFp = '';
  if (login) {
    const order = [];   // 넣어 볼 순서대로 { value, fp }
    const add = async (value) => { if (!value) return; const fp = await L.fingerprint(value); if (!order.some((x) => x.fp === fp)) order.push({ value, fp }); };
    if (!re && live.has(login)) await add(await valueOf(login));
    else {
      const c = await cur(login);
      const cfp = c ? await L.fingerprint(c) : ''; curFp = cfp;
      const demoted = !!c && (st.rejected.has(`${login}\n${cfp}`) || await L.isStale(t.key, login));
      if (c && !demoted) await add(c);
      else {
        const combo = jparse(t.combo, null);
        const comboFp = combo?.a === login && typeof combo.fp === 'string' ? combo.fp : '';
        for (const seenFp of [st.lastOk.get(login), comboFp]) {
          if (!seenFp || seenFp === cfp) continue;
          await add(cands.find((x) => x.fp === seenFp)?.value || null);
        }
        await add(c);   // 미뤄 둔 원장 값(맞았던 값을 찾지 못했을 때의 마지막 후보)
      }
    }
    const blocked = (fp) => (hold ? hold(login, fp, fp === curFp) : (auto ? st.rejected : st.rejectedRecent).has(`${login}\n${fp}`));
    const pick = order.find((x) => !blocked(x.fp));
    if (pick) { viaValue = pick.value; viaFp = pick.fp; } else if (order.length) viaRejected = true;
  }
  return { ...base, verify, via: login && viaValue ? { account: login, value: viaValue, ...(!re && live.has(login) ? { afterSend: true } : {}) } : null, ...(viaRejected ? { viaRejected: true } : {}), _fps: fps, _viaFp: viaFp, _rejected: st?.rejected || null, _skip: skip, _unopened: unopened };
}

/**
 * 경유(로그인) 값이 이 서버에서 거부된 적이 있어 인증 없이 검증 대기로 남긴 대상의 사유 코드. 문구는 그 코드의 라벨(`classify.REASONS` — 화면은 서버 문구를 그대로 보인다) 하나다 —
 * 대상 메모에 같은 글을 싣지 않는다(4차 L3). 주기 · 상한 숫자를 문구에 박지 않는다('시도 창이 지난 뒤').
 */
export const VIA_REJECTED_REASON = 'via-rejected';
if (!Object.hasOwn(REASONS, VIA_REJECTED_REASON)) throw new Error('pwrotate: via-rejected 사유가 등재되지 않았습니다');
if (!Object.hasOwn(REASONS, HELD_REASON)) throw new Error('pwrotate: acct-held 사유가 등재되지 않았습니다');   // 17회차 P-1 — 엣지 회신 정제가 모르는 사유를 internal 로 바꾸지 않게
/** 서버가 비밀번호를 받기 전에 로그인을 받아 줘 확인하지 못함(chSsh.js — 검증 대기의 까닭 · 사유 코드). */
const UNASKED_REASON = 'pw-unasked';
if (!Object.hasOwn(REASONS, UNASKED_REASON)) throw new Error('pwrotate: pw-unasked 사유가 등재되지 않았습니다');

/** 승인 뒤 '시작 안 함' 회신을 받은 대상의 메모(고정 문구 — 엣지가 보낸 문구는 싣지 않는다). */
export const AFTER_GO_MEMO = '엣지가 시작 승인 뒤 시작 안 함을 알림 — 다음 변경 전에 검증';

/** 재검증이 거부된 대상의 메모(고정 문구 · 값 없음) — 포탈에 바꾼 값이 저장돼 있지 않던 계정. */
const LOST_HEAD = '거부될 때 포탈에는 바꾼 값이 저장돼 있지 않았습니다';
export const LOST_MEMO = (list) => `${LOST_HEAD}(${list}) — 포탈의 비밀번호가 맞는지 확인하세요`;


async function runChunk(op, mode, exec, chunk, cands, run, opts) {
  const db = await pwDb();
  const set = op.cfg.settings;
  const inputs = [];
  for (const t of chunk) {
    if (mode === 'verify') { inputs.push({ t, input: await verifyInput(op, t, opts, cands) }); continue; }
    const input = await buildTargetInput(op, t, cands);
    if (mode === 'change') {
      input.plan = {};
      for (const r of await L.plannedAccounts(op.id, t.key)) { const p = await L.plannedValue(op.id, t.key, r.account); if (p.ok) input.plan[r.account] = p.value; }
      // 이 회차가 이미 검증까지 끝낸 계정(다시 돌리는 부분 변경 서버) — 엔진이 건너뛴다(D5)
      //   + 같은 작전의 앞 회차가 검증까지 끝낸 계정(v3.94 — 일부만 바뀐 서버가 다음 회차에 다시 들어오면 남은 계정만 바꾼다. makePlan 이 그 계정의 새 값을 만들지 않는다)
      const doneSet = new Set(db.all("SELECT DISTINCT account FROM ledger_hist WHERE key = ? AND op_id = ? AND event = 'verified'", t.key, op.id).map((r) => r.account));
      for (const r of db.all(`SELECT account FROM ledger WHERE key = ? AND campaign = ? AND phase = 'verified' AND plan IS NULL AND ${L.NOT_STALE()}`, t.key, op.campaign)) doneSet.add(r.account);
      input.done = [...doneSet].filter((a) => !(a in input.plan));
    }
    inputs.push({ t, input });
  }
  // 넣을 조합이 없는 서버(후보 소진 · 시도 상한)는 접속하지 않고 그 자리에서 판정한다
  const direct = inputs.filter((x) => mode !== 'verify' && !x.input.tries?.length);
  // 5차 3번(재현: 옛 판본 엣지는 `viaRejected` 를 몰라, 경유 없이 받은 계정을 그 계정으로 **직접 로그인**해 봤다) — 경유가 막힌 서버의 '경유해야 확인되는 계정' 은
  //   통로에 아예 보내지 않고(중앙 · 엣지 같은 길) 여기서 '검증 대기' 로 판정한다. 직접 확인되는 계정만 `wire` 로 나간다. 엔진의 `viaBlocked` 는 이중 방어로 남는다.
  const held = new Map();
  if (mode === 'verify') for (const x of inputs) {
    if (x.input.viaRejected !== true) continue;
    const h = x.input.verify.filter((v) => !v.direct);
    if (h.length) { held.set(x.t.key, h.map((v) => ({ account: v.account, login: 'error', state: 'verify-pending' }))); x.wire = x.input.verify.filter((v) => v.direct); }
  }
  const wireOf = (x) => (x.wire ? { ...x.input, verify: x.wire } : x.input);
  const send = inputs.filter((x) => !direct.includes(x) && (mode !== 'verify' || (x.wire || x.input.verify).length));
  const results = [];
  for (const x of direct) results.push(await runTarget({}, x.input, mode));
  // 검증할 '보낸 계정' 이 없는 서버(부분 변경 서버를 다시 돌리다 남은 계정을 보내기 전에 죽은 경우 등 — 반증 v3.93): 접속하지 않고 원장으로 판정한다.
  //   예전에는 건너뛰기만 해 '변경 보냄' 으로 사람이 정리할 때까지 남았다. 예정이 없으면 변경됨, 보내지 않은 예정만 남았으면 일부만 바뀜(partial-left).
  if (mode === 'verify' && !opts?.re) for (const x of inputs) if (!x.input.verify.length) await applyVerify(op, x.t, { accounts: [] }, { ...opts, run }, x.input);
  if (mode === 'change' && send.length) db.tx(() => { for (const x of send) db.run("UPDATE op_targets SET state = 'running', started_at = ? WHERE op_id = ? AND key = ?", now(), op.id, x.t.key); });

  let edgeUnknown = false; let ok = true; let afterGo = false; let edgeUnsaved = false;
  // 재검증이 보내는 값은 **보내기 직전에** 적는다 — 도는 중에 꺼지거나 엣지가 회신하지 않아도 주기 재검증이 같은 값을 되풀이하지 않는다.
  //   여기서 도는 서버는 한 대씩(접속하기 직전 · 끝난 직후), 엣지의 묶음은 시작하는 순간에 통째로. 묶음을 먼저 다 적던 판은 도중에 꺼지면 한 번도 보내지 않은 서버까지 주기 재검증에서 빠졌다(재현)
  const sentRows = new Map(mode === 'verify' && opts?.re ? send.map((x) => [x.t.key, reverifyRows(x.input, x.wire || x.input.verify)]) : []);
  let edgeSettle = null;
  const oneByOne = () => {
    const by = new Map(); const inOf = new Map(send.map((x) => [x.t.key, x.input]));
    return { onOpen: (key) => { by.set(key, L.noteReverifySent(db, op.id, sentRows.get(key))); }, onClose: (key, res) => settleReverifySent(by.get(key), inOf.get(key), sentRows.get(key), res) };
  };
  if (send.length) {
    if (exec === 'local') {
      const r = await runBatch({ mode, targets: send.map(wireOf) }, { concurrency: set.concurrency, pass: run?.pass ?? null, periodic: opts?.auto === true, onSent: async (key, account) => { await L.markSent(op.id, key, account); db.run('UPDATE op_targets SET sent_at = ? WHERE op_id = ? AND key = ?', now(), op.id, key); }, ...(sentRows.size ? oneByOne() : {}) });
      pushAll(results, r);
    } else {
      const agent = exec.slice(5);
      // v3.118 점검 한계13: '보냄' 표시는 큐에 넣을 때가 아니라 **실행이 시작되는 그 순간**(시작 확인 묶음 = 승인 직전 · 옛 엣지 = 인출 직전)에 남긴다 — edgeOps 가 같은 틱에서
      //   `표시 → 승인` 순서로 부른다(동기 · 한 트랜잭션). 표시가 던지면 승인이 나가지 않는다. 예전에는 넣을 때 표시해, 줄 서 있는 동안 중앙이 재시작하면
      //   한 번도 나가지 않은 서버가 '변경 보냄 · 결과 모름' 이 됐다. 표시 전의 대상 행은 '진행 중' + 원장 '예정' 이다(재시작 복구 `settleRunning` 이 대기로 돌린다).
      const markStarted = sentRows.size ? () => { edgeSettle = L.noteReverifySent(db, op.id, [...sentRows.values()].flat()); } : mode !== 'change' ? null : () => {
        db.tx(() => {
          const ts = now();
          for (const x of send) { for (const a of Object.keys(x.input.plan)) L.markSentSync(db, op.id, x.t.key, a); db.run('UPDATE op_targets SET sent_at = ? WHERE op_id = ? AND key = ?', ts, op.id, x.t.key); }
        });
      };
      // 겹침 표지는 겹치지 않는다는 답('')도 싣는다 · 모름('?')은 옛 엣지도 언제나 막는 글자('vc')로 바꿔 싣는다 — 옛 엣지는 모르는 글자를 ‘vCenter 가 같으면 이 VM 의 것’ 으로 읽는다
      const pub = send.map(({ input }) => ({ key: input.key, channel: input.channel, family: input.family, host: input.host, port: input.port, vcenterId: input.vcenterId, moref: input.moref, esxHost: input.esxHost, ...(input.sshPort ? { sshPort: input.sshPort } : {}), ...(input.sameIp == null ? {} : { sameIp: input.sameIp === '?' ? 'vc' : input.sameIp }), want: input.want, opts: input.opts, budgetHit: input.budgetHit, done: input.done, ...(input.viaRejected ? { viaRejected: true } : {}) }));
      const secret = { targets: Object.fromEntries(send.map(wireOf).map((input) => [input.key, { tries: input.tries, rootTries: input.rootTries, plan: input.plan, verify: input.verify, via: input.via }])) };
      // 엣지가 자기 등록부의 값을 가릴 지문의 열쇠 · 재검증이면 계정마다 덮어도 되는 값의 지문(unsaved.js edgeMarks) — 변경 · 첫 검증에는 싣지 않는다(언제나 저장). 첫 검증에는 바꾸기 전 값들의 지문을 따로 싣는다(firstMarks)
      if (mode !== 'precheck' && set.credSync !== false) {
        const m = await U.edgeMarks(opts?.re ? send.map((x) => ({ key: x.t.key, told: x.t.edge_unsaved, accounts: (x.wire || x.input.verify).map((v) => v.account) })) : null);
        if (m.key) secret.markKey = m.key;
        for (const [key, over] of m.over || []) secret.targets[key].over = over;
        if (m.key && mode === 'verify' && !opts?.re) for (const [key, was] of await U.firstMarks(m.key, send.map((x) => ({ key: x.t.key, combo: x.t.combo, accounts: (x.wire || x.input.verify).map((v) => v.account) })), cands)) secret.targets[key].was = was;   // 뒤늦은 확정 — 엣지는 바꾸기 전의 값을 모른다
      }
      // 엣지가 자기 등록부로 수집하는 법인: 검증된 서버의 저장 값은 엣지가 그 묶음이 이미 받은 값으로 갱신한다(새 값을 따로 내려보내지 않는다 — B13)
      // 재검증은 엣지의 값이 바꾸기 전의 값일 때만 다시 저장하게 한다(secret 의 over — 계정마다 덮어도 되는 값의 지문). 그 칸을 모르는 옛 엣지는 예전처럼 전부 저장한다
      const r = await enqueueEdgeJob(agent, mode, { targets: pub, credSync: set.credSync !== false, ...(run?.pass ? { pass: run.pass } : {}), ...(opts?.auto === true ? { periodic: true } : {}), ...(splitOn(op) && mode !== 'precheck' ? { split: true } : {}), ...(mode === 'verify' && !opts?.re ? { first: true } : {}) }, secret, {
        concurrency: set.concurrency, tag: op.id,
        // 줄 서 있다가 나가는 묶음: 인출 직전에 멈춤 · 허용 시간 창을 다시 본다(넣을 때의 판정으로 최대 15분 뒤에 나가지 않게)
        guard: () => (run.stop ? '회차를 멈췄습니다' : (mode === 'change' && send.some((x) => !inWindow(set.window, tzOfCorp(set.window, x.t.corp)))) ? '변경 허용 시간이 지났습니다' : null),
        beforeStart: markStarted,
      });
      if (r.ok && r.result?.credsync) {
        const cs = r.result.credsync; run.edgeSums.set(agent, addCredSync(run.edgeSums.get(agent), cs));
        if (cs.unsaved) await U.noteEdge(op.id, new Map(send.map((x) => [x.t.key, new Set(mode === 'change' ? Object.keys(x.input.plan) : (x.wire || x.input.verify).map((v) => v.account))])), r.result.results, cs.unsaved, cs.was);
        // 그 엣지가 바꾼 비밀번호를 자기 등록부에 적지 못했다 — 다음 묶음의 장비를 더 바꾸지 않는다(이 법인만 · 바꾼 것은 재검증이 다시 저장한다)
        if (mode === 'change' && cs.failed > 0) { edgeUnsaved = true; run.edgeBad.push(`법인 엣지 ‘${agent}’ 가 바꾼 비밀번호를 자기 등록부에 저장하지 못해 이 법인의 다음 서버는 바꾸지 않았습니다`); }
      }
      // 엣지가 '실행하지 않았다'(시한 지남) · '실행 중 오류' 로 회신한 경우를 성공 회신과 구분한다(반증 D3 — 예전에는 전 대상이 사유 없이 '변경 보냄' 으로 남았다).
      const edgeRefused = r.ok && r.result && r.result.ok === false;
      // v3.118 점검 한계11: **시작 승인이 나간 뒤**에 엣지가 '시작하지 않았다' 고 알린 변경 묶음 — 승인이 나갔으므로 '보내지 않음(대기)' 으로 되돌리지 않는다.
      //   '변경 보냄 · 결과 모름' 으로 남겨(원장의 보냄 표시 · 예정 값 그대로) 기존 검증 · 사람 확인 흐름을 타게 한다 — 그 대상은 검증이 확정하기 전에는 다시 바뀌지 않는다.
      //   2차 S3: 변경 묶음의 **결과 회신**이 '시작 안 함' 인 경우도 같다 — 결과가 왔다는 것은 묶음이 나갔고 '보냄' 이 표시됐다는 뜻이다(옛 방식 엣지는 인출이 곧 시작).
      //   edgeOps 가 이미 afterGo 로 바꿔 주지만 여기서도 대기로 되돌리지 않는다(이중).
      //   알고 남긴 한계(3차 T9): 옛 방식 엣지(시작 확인 없음)가 시한이 지나 **정말로 시작하지 않고** 보낸 '시작 안 함' 도 여기서는 '결과 모름' 이 된다(인출이 곧 시작이라 가릴 수 없다 — 검증이 확정한다).
      afterGo = mode === 'change' && ((!r.ok && r.notSent === true && r.afterGo === true) || (edgeRefused && r.result.notStarted === true));
      const notSent = !afterGo && ((!r.ok && r.notSent) || (edgeRefused && r.result.notStarted === true));
      if (r.ok && !edgeRefused) pushAll(results, Array.isArray(r.result?.results) ? r.result.results : []);
      else if (afterGo) {
        edgeUnknown = true;
        run.edgeNotes.push('엣지가 시작 승인 뒤 시작하지 않았다고 알렸습니다 — 그 서버는 검증으로 확인하세요');
      } else if (notSent) {
        ok = false; edgeSettle?.([...sentRows.values()].flat(), { unsent: true });
        if (mode === 'change') {
          for (const x of send) for (const a of Object.keys(x.input.plan)) await L.unmarkSent(op.id, x.t.key, a);
          db.tx(() => { for (const x of send) db.run("UPDATE op_targets SET state = 'pending', sent_at = NULL, started_at = NULL WHERE op_id = ? AND key = ?", op.id, x.t.key); });
        }
        run.edgeNotes.push(edgeRefused ? '엣지가 요청 시한이 지나 시작하지 않았습니다' : r.reason);
      } else {
        edgeUnknown = true;
        // 엣지가 보낸 사유 문구는 싣지 않는다(정제 밖 — 고정 문구만)
        run.edgeNotes.push(edgeRefused ? '엣지가 실행 오류로 회신했습니다 — 바뀌었는지는 검증으로 확인하세요' : r.reason);
      }
    }
  }
  const clean = sanitizeResults(mode, results, inputs.map((x) => x.t.key), { local: exec === 'local' });
  // '다른 통로에서 이미 변경됨' 메모를 붙일 대상 — 정제한 결과로 묶음 전체를 한 번에 판정한다(로컬 · 새 엣지 · 옛 엣지 결과가 같은 길 · 인증 없음)
  const hints = mode === 'verify' ? new Map() : await twinHints(op, inputs.map((x) => ({ t: x.t, res: clean.get(x.t.key) })).filter((p) => p.res));
  for (const x of inputs) {
    let res = clean.get(x.t.key);
    if (edgeSettle && ok && sentRows.has(x.t.key)) settleReverifySent(edgeSettle, x.input, sentRows.get(x.t.key), res);
    const hold = held.get(x.t.key);
    if (hold) {
      if (res) res = { ...res, accounts: [...(Array.isArray(res.accounts) ? res.accounts : []), ...hold], state: res.state === 'changed' ? 'verify-pending' : res.state };
      else if (!send.includes(x)) res = { key: x.t.key, state: 'verify-pending', accounts: hold, ms: null };
    }
    if (!res) {
      if (mode === 'verify' && opts?.re && (!send.includes(x) || ok)) await applyReverify(op, x.t, null, { run }, x.input);   // 보낼 것이 없었거나 엣지가 회신하지 않았다 — 상태는 두고 메모로 말한다
      if (!send.includes(x) || !ok) continue;                         // 보내지 않았다
      if (mode !== 'change') continue;                                // 점검 · 검증은 결과가 없으면 그대로 둔다(지어내지 않는다)
      res = { key: x.t.key, state: 'sent', reason: afterGo ? 'edge-after-go' : edgeUnknown ? 'edge-unknown' : 'internal', attempts: [], ms: null, survey: null, accounts: [], sentAccounts: [] };
    }
    try {
      if (mode === 'precheck') await applyPrecheck(op, x.t, res, { hint: hints.get(x.t.key) || '' });
      else if (mode === 'change') await applyChange(op, x.t, x.input, res, { edge: exec !== 'local', memo: afterGo ? AFTER_GO_MEMO : '', hint: hints.get(x.t.key) || '', run, split: opts?.split || null });
      else await applyVerify(op, x.t, res, { ...opts, run }, x.input);
    } catch (e) {
      console.warn(`[pwrotate] 결과 반영 실패(${mode}): ${String(e?.code || e?.message || e).slice(0, 120)}`);
      if (mode === 'change') db.run("UPDATE op_targets SET state = 'sent', reason = 'internal', done_at = ? WHERE op_id = ? AND key = ? AND state = 'running'", now(), op.id, x.t.key);
    }
  }
  return ok && !afterGo && !edgeUnsaved;   // 승인 뒤 '시작 안 함' — 이 법인 엣지와의 통신이 어긋났다. 이 법인은 여기서 멈춘다(다음 묶음을 잇지 않는다)
}

/** 차단기가 끝에서부터 읽는 건수의 여유 — 연속 실패 문구의 대수는 (연속 기준 + 이 값)에서 멈춘다(그 전에 이미 선다). */
export const BREAKER_TAIL_EXTRA = 64;
const NOT_COUNTED = "('unreachable','excluded','skipped')";

/**
 * 차단기 입력(집계) — 이번 실행(since 이후)에 이 단계에서 끝난 서버를 **행으로 읽지 않고** 센다.
 *  · groups: 상태 · 사유별 대수(집계 함수는 한 문장에 COUNT 하나 — perf-db 규칙).
 *  · tail: 실패로 세는 상태(닿지 못함 · 제외 · 건너뜀 제외)의 **최근** 행(끝난 순서의 역순 · 연속 기준 + 여유까지만).
 * `classify.breakerVerdict` 가 받던 '끝난 순서대로의 행 목록' 과 같은 집합 · 같은 순서(done_at)다.
 */
export function breakerInput(db, opId, wave, since, { consecutive = 3 } = {}) {
  // 4차(메모만): '다른 통로에서 이미 변경됨' 메모가 붙은 불일치(`hint` 칸)는 **실패로도 성공으로도 세지 않는다** — 그 서버는 다른 통로가 바꿨을 공산이 크다(후보가 틀린 것이 아니다).
  //   묶음 줄에는 `neutral` 로 실어 보내고(전체 대수에는 들어간다), 연속 실패 줄에서는 뺀다(늘리지도 끊지도 않는다). 판정 칸은 하나(`hint`) — 사유 문구를 보지 않는다.
  const groups = db.all('SELECT state, reason, (hint IS NOT NULL) AS neutral, COUNT(*) AS n FROM op_targets WHERE op_id = ? AND wave = ? AND done_at IS NOT NULL AND done_at >= ? GROUP BY state, reason, (hint IS NOT NULL)', opId, wave, since);
  const tail = db.all(`SELECT state, reason FROM op_targets WHERE op_id = ? AND wave = ? AND done_at IS NOT NULL AND done_at >= ? AND state NOT IN ${NOT_COUNTED} AND hint IS NULL ORDER BY done_at DESC LIMIT ?`,
    opId, wave, since, Math.max(1, Math.floor(Number(consecutive) || 3)) + BREAKER_TAIL_EXTRA);
  return { groups, tail };
}

/**
 * 차단기 판정(집계 입력 · 순수) — `classify.breakerVerdict` 와 **같은 판정**이다(같은 입력에서 같은 결과 — 시험 `pwrotateLeft3940a` 가 무작위 입력으로 대조한다).
 * 기준을 바꿀 때는 두 곳을 함께 바꿀 것. 다른 점은 하나: 연속 실패 대수(n)는 tail 길이에서 멈춘다.
 * @param {{groups:Array<{state:string, reason?:string|null, n:number}>, tail:Array<{state:string}>}} agg tail 은 최신 → 오래된 순
 */
/** 차단기가 세지 않는 줄(메모가 붙은 불일치 — `breakerInput` 이 `neutral` 로 싣는다). */
const breakerNeutral = (r) => r?.neutral === 1 || r?.neutral === true;
export function breakerVerdictAgg({ groups = [], tail = [] } = {}, { consecutive = 3, sameReason = 5, minSample = 10, failPct = 30 } = {}) {
  const bad = (st) => st === 'check' || st === 'reverted' || st === 'failed' || st === 'mismatch';
  const skip = (st) => st === 'unreachable' || st === 'excluded' || st === 'skipped';
  let run = 0;
  for (const r of tail) { if (skip(r.state)) continue; if (!bad(r.state)) break; run += 1; }
  if (run >= consecutive) return { trip: true, why: 'consecutive', n: run };
  let total = 0; let counted = 0; let fails = 0; let unreach = 0; const byReason = new Map();
  for (const g of groups) {
    const n = Number(g.n) || 0; total += n;
    if (g.state === 'unreachable') unreach += n;
    if (skip(g.state) || breakerNeutral(g)) continue;   // 닿지 못함 · 제외 · 건너뜀 · '다른 통로에서 이미 변경됨' 메모가 붙은 불일치 — 실패로도 성공으로도 세지 않는다(전체 대수에는 들어간다)
    counted += n;
    if (bad(g.state)) { fails += n; if (g.reason) byReason.set(g.reason, (byReason.get(g.reason) || 0) + n); }
  }
  for (const [reason, n] of byReason) if (n >= sameReason) return { trip: true, why: 'same-reason', reason, n };
  if (counted >= minSample && (fails * 100) / counted > failPct) return { trip: true, why: 'rate', n: fails, of: counted };
  if (total >= minSample && unreach * 2 > total) return { trip: true, why: 'unreachable', n: unreach, of: total };
  return { trip: false };
}

async function execute(op, mode, rows, run, opts = {}) {
  const db = await pwDb();
  const set = op.cfg.settings;
  // 검증도 후보를 연다(경유 계정의 옛 값 — 점검 ③-1). 닫힌 회차는 후보가 지워져 빈 목록이다. 열지 못하면 검증은 후보 없이 간다(변경 · 점검은 던진다).
  const cands = mode === 'verify' ? (opts.re ? [] : await openCandidates(op.id).catch(() => [])) : await openCandidates(op.id);
  const groups = new Map();
  for (const t of rows) { if (!groups.has(t.exec)) groups.set(t.exec, []); groups.get(t.exec).push(t); }
  // v3.93 점검 ①-4(재현): 한 그룹이 던지면 poolRun 이 바로 거부돼 회차는 '멈춤' 으로 닫히는데 **다른 그룹은 계속 변경했다**(그 틈에 이어 하기 · 닫기가 열렸다).
  //   그룹마다 잡아서 전체를 멈추고(run.stop), 모든 그룹이 끝난 뒤에 첫 오류를 던진다.
  let firstError = null;
  await poolRun([...groups.entries()], GROUP_PARALLEL, async ([exec, list]) => {
   try {
    // 같은 서버의 대상(짝)은 한 번에 하나만 — 잡지 못한 대상은 줄 끝으로 미룬다(앞쪽이 끝난 뒤에 돈다 · 다른 회차가 잡고 있으면 풀릴 때까지 기다린다)
    const queue = list.slice();
    while (queue.length) {
      if (run.stop) break;
      let chunk = queue.splice(0, set.batchSize);
      if (mode === 'change' && set.window?.enabled) {
        const out = chunk.filter((t) => !inWindow(set.window, tzOfCorp(set.window, t.corp)));
        if (out.length) {
          db.tx(() => { for (const t of out) db.run('UPDATE op_targets SET wave = -1, pilot = 0 WHERE op_id = ? AND key = ?', op.id, t.key); });   // 허용 시간 밖 — 이 단계에서 뺀다(다음 단계가 다시 고른다)
          run.windowSkipped += out.length;
          chunk = chunk.filter((t) => !out.includes(t));
        }
      }
      if (!chunk.length) continue;
      const lock = lockServers(chunk);
      if (lock.later.length) pushAll(queue, lock.later);
      if (!lock.take.length) { await waitServers(lock.later); continue; }
      chunk = lock.take;
     let cut = null; let free = null;
     try {
      if (mode === 'change') {
        // 반증 3회차(재현): 도는 중에 저장 방식이 평문으로 바뀌거나 키가 바뀌면 변경은 나가는데 원장 반영이 실패했다 — 묶음을 보내기 전에 멈춘다
        const vs = await L.vaultOk(false);
        if (!vs.ok) { run.stop = true; run.note = '비밀 저장소를 쓸 수 없어 멈췄습니다 — 자격증명 저장 방식과 암호화 키를 확인하세요(보내지 않은 서버는 대기로 남습니다)'; break; }
        const no = set.credSync === false ? null : await storeRefusal(chunk.map(lightRow), { accountsOf: plannedOf(db, op.id), split: splitOn(op) });
        if (no) { run.stop = true; run.storeStop = no.reason; break; }
        free = await holdServers(chunk.map(lightRow));
        // 공통 계정으로 붙는 서버는 바꾸기 전에 이 서버만의 비밀번호를 둔다(splitShared.js — 접속은 그대로다). 두지 못하면 바꾸지 않는다: 바꾸면 옛 공통 비밀번호가 다시 나가 그 계정을 쓰는 서버 전부의 수집이 멈춘다
        if (splitOn(op)) { cut = await splitBefore(chunk.map(lightRow), plannedOf(db, op.id)); if (!cut.ok) { run.stop = true; run.storeStop = cut.reason; break; } if (cut.split.size) run.view = U.sharedView(true); }
        else if (splitMode(op) === 'ask') { const u = await sharedUse(chunk.map(lightRow), plannedOf(db, op.id)); if (u.n + u.heldN) { run.stop = true; run.note = u.heldN ? SHARED_LATE_HELD(u) : SHARED_LATE_RUN; break; } }   // 시작할 때 본 것은 그때의 등록부다 — 보내기 직전에 다시 본다(나누는 회차는 위에서 묶음마다 본다)
      }
      let ok = false;
      try { ok = await runChunk(op, mode, exec, chunk, cands, run, cut?.split.size ? { ...opts, split: cut.split } : opts); }
      finally { if (cut?.split.size) unsplit(db, op, cut, run); }
      // 장비는 바뀌었는데 저장하지 못했다 — 다음 묶음의 장비를 더 바꾸지 않는다(판정이 통과한 뒤에 디스크가 찬 경우 등)
      if (mode === 'change' && run.unsaved && !run.stop) { run.stop = true; run.storeStop = '바꾼 비밀번호를 저장하지 못한 서버가 생겼습니다.'; }
      if (!ok) break;                                                 // 이 법인 엣지가 가져가지 않는다 — 이 법인은 여기서 멈춘다
      if (mode === 'change') {
        // v3.93 점검 ①-3(재현 — 새 실패 없이 16번 눌러야 끝났다): 이번 실행에서 끝난 서버만 센다. 사람이 확인하고 이어 한 뒤에도 앞 실행의 실패가 남아 묶음 하나마다 다시 섰다.
        //   v3.94: 그 행을 전부 읽지 않는다(2만 대 × 묶음 수) — 상태 · 사유별 수(집계 한 문장)와 최근 몇 건(끝에서부터)만 읽어 같은 판정을 낸다.
        const v = breakerVerdictAgg(breakerInput(db, op.id, op.wave, run.startedAt || 0, set.breaker), set.breaker);
        if (v.trip) {
          run.stop = true;
          run.note = v.why === 'consecutive' ? `차단기: 연속 ${v.n}대 실패 — 멈췄습니다` : v.why === 'same-reason' ? `차단기: 같은 원인(${v.reason}) ${v.n}대 — 멈췄습니다` : v.why === 'rate' ? `차단기: 실패 ${v.n}/${v.of}대 — 멈췄습니다` : `차단기: 닿지 못함 ${v.n}/${v.of}대 — 통로 · 망을 확인하세요`;
        }
      }
     } finally { free?.(); lock.release(); }
    }
   } catch (e) { run.stop = true; if (!firstError) firstError = e; }
  });
  // 저장하지 못해 멈춘 회차의 메모 — 막힌 묶음의 수가 아니라 남은 서버를 말한다. 이미 바꿨는데 저장하지 못한 서버의 수는 메모에 적지 않는다(화면이 볼 때마다 센다 — unsaved.js)
  if (run.storeStop) { const n = db.get("SELECT COUNT(*) AS n FROM op_targets WHERE op_id = ? AND wave = ? AND state = 'pending'", op.id, op.wave)?.n || 0; run.note = `포탈에 저장할 수 없어 멈췄습니다: ${run.storeStop}${n ? ` 아직 바꾸지 않은 서버 ${n}대는 대기로 남습니다.` : ''}`; }
  if (firstError) throw firstError;
}

/**
 * @param {{status?:string, note?:string}|null} [prev] 점검 · 검증 실행이 시작하기 전의 회차 상태 · 메모(v3.116 점검 A5 — 재현: 차단기로 멈춘 회차에서 사전 점검 · 검증을
 *   한 번 돌리면 '멈춤' 과 차단기 메모가 사라졌다). 주면, 이 실행이 스스로 멈추지 않았을 때 그 상태로 되돌리고 메모는 앞의 것을 남긴다(이 실행의 메모가 있으면 뒤에 붙인다).
 *   변경 실행은 주지 않는다 — 변경 실행이 남긴 멈춤 사유는 다음 변경 실행이 시작될 때만 지워진다.
 */
const READ_ONLY_MODES = new Set(['precheck', 'verify']);
/** 저장하지 못한 서버를 지금 등록부와 견줘 다시 센다(실행이 끝날 때 · 닫을 때) — 모아 둔 게스트 설정을 먼저 쓰고, 적힌 것을 확인한 계정의 표지를 비운다. */
async function settleUnsaved(op) {
  flushGuestCopies();
  const map = await U.unsavedOf(op, { settle: true }); U.forgetView(op.id);
  return U.unsavedSummary(map).left;
}
function background(op, mode, fn, prev = null) {
  const run = { stop: false, note: '', mode, edgeNotes: [], edgeBad: [], edgeSums: new Map(), windowSkipped: 0, splitLeft: 0, startedAt: now(), view: U.sharedView(splitOn(op)) };   // edgeBad = 저장하지 못해 멈춘 엣지(먼저 · 3건 상한 밖 — 법인이 4곳이면 잘려 아무 데도 남지 않았다) · edgeSums = 엣지별 저장 계정 요약
  // 19회차 R18-M1: 실행 한 번 표지(장부의 굳은 끊김은 식힘 뒤 실행마다 한 번 — acctHold.holdGate · 비밀이 아니다 · 비밀번호에서 만든 값 없음)
  run.pass = `${op.id}:${mode}:${run.startedAt}`;
  _runs.set(op.id, run);
  noteRunStart(op.id, mode, run.startedAt);   // v3.95: 도는 동안 자동 업그레이드 · 중앙 push 가 기다린다(upgrade/manager.js restartBlockers)
  const p = (async () => {
    let note = '';
    try { await fn(run); note = run.note; }
    catch (e) { note = `실행 중 오류로 멈췄습니다 — ${String(e?.expose ? e.message : (e?.code || '내부 오류')).slice(0, 160)}`; console.warn(`[pwrotate] ${mode} 실행 오류: ${String(e?.code || e?.message || e).slice(0, 160)}`); run.failed = true; }
    finally {
      // 실행이 던졌으면 그 묶음의 대상이 '진행 중' 으로 남는다 — 재시작 복구와 같은 규칙으로 돌린다(이 시점에는 이 회차의 묶음이 하나도 돌고 있지 않다)
      if (run.failed) { try { const db = await pwDb(); db.tx(() => { settleRunning(db, op.id); }); } catch { /* 다음 재시작의 복구가 다시 본다 */ } }
      if (mode !== 'precheck') await settleUnsaved(op).catch((e) => console.warn(`[pwrotate] 저장 계정 확인 실패: ${String(e?.code || e?.message || e).slice(0, 120)}`));   // 실행 표지를 거두기 전에(그 사이 다른 시작이 끼어들지 않게)
      _runs.delete(op.id); noteRunEnd(op.id);
      const sums = [...run.edgeSums].map(([agent, s]) => ({ bad: s.failed > 0, text: credSyncNote(s, agent) })).filter((x) => x.text);
      const good = sums.filter((x) => !x.bad).map((x) => x.text);
      const extra = [...new Set([...run.edgeBad, ...sums.filter((x) => x.bad).map((x) => x.text)])].slice(0, 10).concat([...new Set(run.edgeNotes)].slice(0, 3), good.length > 3 ? credSyncAll([...run.edgeSums.values()].filter((s) => !s.failed)) : good).join(' · ');
      const win = run.windowSkipped ? `허용 시간 밖 ${run.windowSkipped}대는 넣지 않았습니다` : '';
      const kept1 = run.splitLeft ? `비밀번호는 바뀌지 않았고 이 서버만의 비밀번호가 남은 서버 ${run.splitLeft}대(접속은 그대로 됩니다)` : '';
      const own = [note, extra, win, kept1].filter(Boolean).join(' · ');
      // 닫힌 회차의 검증 · 재검증(4차 L2 · I2): 회차의 상태 · 메모를 **쓰지 않는다** — 예전에는 여기서 '대기/멈춤' 으로 썼다가 뒤에서 되돌렸고(그 사이 화면 · 다른 요청이 열린 회차로 읽었다),
      //   멈춘 검증의 '사람이 멈췄습니다 …' 메모가 닫힌 회차에 영영 남았다. 닫힌 회차는 실행 전 그대로다(오류는 위에서 콘솔에 남겼다).
      if (!prev?.closed) {
        const stopped = (run.stop && note) || run.failed;
        // 물려받는 멈춤은 변경 실행(차단기 · 사람 · 오류)이 남긴 것 · 출처를 모르는 것(재시작 뒤)뿐이다. 점검 · 검증이 자기 오류로 멈춘 회차는 다시 돌려 성공하면 풀린다(반증 F2 — 재현: 원인을 고치고 다시 점검해도 '멈춤' 과 옛 오류 메모가 남았다).
        const selfPaused = prev?.status === 'paused' && READ_ONLY_MODES.has(_pausedBy.get(op.id));
        const inherit = !!prev && !selfPaused;                // 메모는 멈춘 적 없는 회차의 것(허용 시간 밖 안내 등)도 남긴다
        const keepPaused = !stopped && inherit && prev.status === 'paused';
        if (stopped) _pausedBy.set(op.id, mode); else if (!keepPaused) _pausedBy.delete(op.id);
        const again = [...run.edgeSums.keys()].map(credSyncHead);   // 이번에 다시 답한 엣지의 앞 요약은 이어받지 않는다(모두 저장한 뒤에도 ‘실패 3’ 이 남았다)
        const kept = inherit ? String(prev.note || '').split(' · ').filter((x) => !again.some((h) => x.startsWith(h)) && !(again.length && CREDSYNC_ALL.test(x))) : [];
        const text = (inherit ? [...new Set([...kept, ...own.split(' · ')].filter(Boolean))].join(' · ') : own).slice(0, 600);
        await setOp(op.id, { status: stopped || keepPaused ? 'paused' : 'idle', note: text }).catch(() => {});
      }
    }
  })();
  p.catch(() => {});
  return p;
}

async function ensureIdle(op) {
  await recover();
  if (_runs.has(op.id) || op.status === 'running') throw opError(409, BUSY_TEXT);
  if (op.status === 'done' || op.status === 'cancelled') throw opError(409, '닫힌 회차입니다');
}

/* ── 사전 점검 ──────────────────────────────────────────────────────────── */

/** 사전 점검 시작(읽기 전용 — 서버의 아무것도 바꾸지 않는다). 기본은 아직 통과하지 못한 서버만. */
export async function startPrecheck(opId, { keys = null, all = false } = {}) {
  const release = claim(opId);
  try { return await startPrecheckInner(opId, { keys, all }); } finally { release(); }
}
async function startPrecheckInner(opId, { keys, all }) {
  const op = await opRow(opId);
  await ensureIdle(op); await fillOldRefs(op.id, { force: true });
  const db = await pwDb();
  let rows = db.all("SELECT * FROM op_targets WHERE op_id = ? AND state = 'pending' ORDER BY seq", op.id).filter((t) => all || t.pre_at == null || t.pre_state !== 'pending');
  if (keys) { const k = new Set(keys.map(String)); rows = rows.filter((t) => k.has(t.key)); }
  if (!rows.length) throw opError(400, '점검할 서버가 없습니다');
  await setOp(op.id, { status: 'running' });
  const done = background(op, 'precheck', async (run) => {
    await execute(op, 'precheck', rows, run);
    if (op.phase === 'created') await setOp(op.id, { phase: 'prechecked' });
  }, { status: op.status, note: op.note || '' });
  return { started: rows.length, done };
}

/* ── 새 값 계획 ─────────────────────────────────────────────────────────── */

/**
 * 새 값을 만들어 원장에 '변경 예정' 으로 봉인해 둔다(묶음 단위 — 도중에 실패하면 앞 묶음은 남고 오류에 `partial` 수가 실린다 · 다시 만들면 남은 서버만 만든다). 사전 점검을 통과한 서버만.
 * @param {{secret?:string, seed?:string, single?:{values:Record<string,string>}}} secrets 요청에서만 오고 저장하지 않는다
 */
export async function makePlan(opId, secrets = {}, { by = '' } = {}) {
  const release = claim(opId);   // 끝날 때까지 잡는다 — 아래에서 양보하는 동안 단계 시작 · 닫기가 끼어들지 못한다
  try { return await makePlanInner(opId, secrets, { by }); } finally { release(); }
}
/** 새 값 기록 한 번(트랜잭션 하나)에 넣는 값 수 — 서버 경계에서 자른다(한 서버의 계정이 두 묶음으로 갈리지 않게). */
export const PLAN_CHUNK = 400;
async function makePlanInner(opId, secrets, { by }) {
  const op = await opRow(opId);
  await ensureIdle(op);
  if (op.phase === 'created') throw opError(409, '사전 점검을 먼저 하세요');
  { const vs = await L.vaultOk(true); if (!vs.ok) throw Object.assign(new Error(vs.reason), { code: 'PW_VAULT', status: vs.code === 'passwords-need-encryption' ? 409 : 503, vaultCode: vs.code }); }   // 반증 3회차: 회차를 만든 뒤 저장 방식 · 키가 바뀌었으면 시작하지 않는다
  const db = await pwDb();
  const have = new Set(db.all('SELECT DISTINCT key FROM ledger WHERE plan_op = ?', op.id).map((r) => r.key));
  let rows = db.all("SELECT * FROM op_targets WHERE op_id = ? AND state = 'pending' AND pre_state = 'pending' ORDER BY seq", op.id).filter((t) => !have.has(t.key));
  if (!rows.length) throw opError(400, '새 값을 만들 서버가 없습니다(사전 점검을 통과한 서버가 없거나 이미 만들었습니다)');
  // 다른 회차가 바꾸는 중이거나 확인이 필요한 채로 남긴 서버는 뺀다(그 값이 살아 있다 — 덮어쓰지 않는다)
  const blocked = new Set(db.all("SELECT DISTINCT key FROM ledger WHERE plan IS NOT NULL AND plan_op != ? AND phase IN ('sent','check')", op.id).map((r) => r.key));
  const hit = rows.filter((t) => blocked.has(t.key));
  if (hit.length) { db.tx(() => { for (const t of hit) db.run("UPDATE op_targets SET state = 'excluded', reason = 'in-other-op' WHERE op_id = ? AND key = ?", op.id, t.key); }); rows = rows.filter((t) => !blocked.has(t.key)); }

  const sec = { secret: typeof secrets.secret === 'string' ? secrets.secret : '', seed: typeof secrets.seed === 'string' ? secrets.seed : '' };
  if (op.cfg.method === 'single') sec.single = { scope: op.cfg.singleScope, values: secrets.single?.values && typeof secrets.single.values === 'object' ? secrets.single.values : {} };
  // 같은 회차에서 나눠 만들 때 처음 넣은 값과 같아야 한다(다르면 서버마다 규칙이 갈린다) — 풀 수 없는 지문으로만 대조
  const material = op.cfg.method === 'compose' ? sec.secret : op.cfg.method === 'derive' ? sec.seed : op.cfg.method === 'single' ? JSON.stringify(Object.entries(sec.single.values).sort()) : '';
  const secretFp = material ? await L.fingerprint(`${op.id}\n${material}`) : null;
  if (op.cfg.secretFp && secretFp && op.cfg.method !== 'single' && op.cfg.secretFp !== secretFp) throw opError(400, '이 회차에서 처음 넣은 값과 다릅니다 — 같은 값을 넣어야 서버마다 같은 규칙이 됩니다');
  // 단일 방식은 범위(법인 · 종류)마다 값이 달라 통째 지문으로는 대조할 수 없다 — 범위마다 지문을 두고, 나눠 만들 때 **같은 범위에 다른 값**을 넣으면 거절한다(v3.93 점검 ③-3)
  const singleFps = { ...(op.cfg.singleFps || {}) };
  if (op.cfg.method === 'single') {
    for (const [k, v] of Object.entries(sec.single.values).slice(0, 500)) {
      if (typeof v !== 'string' || !v) continue;
      const fp = await L.fingerprint(`${op.id}\n${k}\n${v}`);
      if (singleFps[k] && singleFps[k] !== fp) throw opError(400, '이 회차에서 같은 범위에 처음 넣은 값과 다릅니다 — 같은 범위의 서버는 같은 값이어야 합니다');
      singleFps[k] = fp;
    }
  }

  // 같은 작전에서 이미 검증된 계정에는 새 값을 만들지 않는다(v3.94 — 일부만 바뀐 서버는 남은 계정만). 대상 수만큼 조회하지 않는다 — 한 문장으로 집합을.
  const doneInCampaign = new Set(db.all(`SELECT key, account FROM ledger WHERE campaign = ? AND phase = 'verified' AND plan IS NULL AND ${L.NOT_STALE()}`, op.campaign).map((r) => `${r.key}\n${r.account}`));
  const items = []; const allDone = [];
  for (const t of rows) {
    const ref = jparse(t.ref, {});
    const accts = jparse(t.accounts, []).map((a) => (a && typeof a === 'object' ? a.account : a)).filter((a) => typeof a === 'string' && a);   // 변경을 거친 대상은 [{account, state}] 꼴이다
    const todo = accts.filter((a) => !doneInCampaign.has(`${t.key}\n${a}`));
    if (accts.length && !todo.length) { allDone.push(t); continue; }
    for (const a of todo) items.push({ key: `${t.key}\n${a}`, tkey: t.key, account: a, name: ref.hostName || t.name, label: t.name || ref.hostName || '', ip: t.ip, corp: t.corp, kind: t.kind });
  }
  // 사전 점검으로 보니 바꿀 계정이 전부 이 작전에서 이미 검증된 서버 — 건너뜀으로 닫는다(새 값이 없어 영영 대기로 남지 않게)
  if (allDone.length) { db.tx(() => { for (const t of allDone) db.run("UPDATE op_targets SET state = 'skipped', reason = '', done_at = ? WHERE op_id = ? AND key = ? AND state = 'pending'", now(), op.id, t.key); }); rows = rows.filter((t) => !allDone.includes(t)); }
  if (!items.length) {
    if (allDone.length) return { ok: true, servers: 0, values: 0, lengths: { min: 0, max: 0 }, excluded: hit.length, sameValue: 0, skipped: allDone.length, uncompared: 0 };
    throw opError(400, '바꿀 계정이 없습니다');
  }
  const pause = createYielder();
  await pause();   // 대상 훑기 → 값 만들기 → 기록을 한 덩어리로 잇지 않는다(값 만들기 자체는 policy.js 의 동기 한 번이다)
  const cands = await openCandidates(op.id);
  const r = planPasswords({ method: op.cfg.method, rule: op.cfg.rule, targets: items, secrets: sec, complexity: op.cfg.settings.complexity, candidates: cands.map((c) => c.value), opName: `${op.campaign}\n${op.id}` });
  if (!r.ok) {
    const byKey = new Map(items.map((i) => [i.key, i]));
    return { ok: false, errors: r.errors || [], failures: (r.failures || []).slice(0, 200).map((f) => ({ key: byKey.get(f.key)?.tkey || '', name: byKey.get(f.key)?.name || '', account: byKey.get(f.key)?.account || '', corp: byKey.get(f.key)?.corp || '', issues: f.issues.map((c) => ISSUE_TEXT[c] || c) })), failureCount: (r.failures || []).length };
  }
  // v3.118(사용자 결정 '거절'): 만든 값이 그 (서버, 계정)의 원장 현재 값과 같으면 **아무 값도 기록하지 않고** 거절한다 — 같은 비밀 문구 · 같은 단일 값을 다시 넣으면
  //   '변경됨' 으로 기록되지만 실제로는 바뀌지 않는다. 현재 값을 못 여는 칸은 견주지 못한 수(uncompared)로 알리고 통과시킨다(같다고 넘겨짚지 않는다).
  const cmp = await L.sameAsCurrent(op.id, items.map((it) => ({ key: it.tkey, account: it.account, value: r.values.get(it.key) })), { pause });
  if (cmp.same.length) {
    const byId = new Map(items.map((i) => [i.key, i]));
    return { ok: false, errors: [], failures: cmp.same.slice(0, 200).map((f) => { const i = byId.get(`${f.key}\n${f.account}`); return { key: f.key, name: i?.name || '', account: f.account, corp: i?.corp || '', issues: [ISSUE_TEXT['same-as-current']] }; }), failureCount: cmp.same.length, sameServers: new Set(cmp.same.map((f) => f.key)).size, uncompared: cmp.uncompared, noCurrentServers: cmp.noCurrentServers };
  }
  // v3.116 점검 A3(실측 — 8,000대 × 계정 2 에서 1.1초 한 덩어리): 값의 봉인 · 기록을 서버 경계에서 자른 묶음으로 나눠 쓰고 묶음 사이에 양보한다.
  //   묶음 하나는 한 트랜잭션이다(한 서버의 계정들은 같은 묶음 — 서버가 '값이 반만 있는' 채로 남지 않는다). 이 회차는 선점돼 있어(claim) 양보하는 동안 시작 · 닫기가 끼어들지 못한다.
  //   묶음 도중 실패하면(도는 중에 저장 방식 · 키가 바뀜) 앞 묶음은 남는다 — 그때도 아래 지문(secretFp · singleFps)은 저장해, 남은 서버를 다른 값 · 다른 규칙으로 만들지 못하게 한다.
  const planned = new Set(); let written = 0;
  const saveCfg = () => setOp(op.id, { phase: op.phase === 'prechecked' ? 'planned' : op.phase, cfg: { ...op.cfg, secretFp: op.cfg.secretFp || secretFp, ...(op.cfg.method === 'single' ? { singleFps } : {}), plannedAt: now() } });
  await pause();
  try {
    for (let i = 0; i < items.length;) {
      let j = Math.min(items.length, i + PLAN_CHUNK);
      while (j < items.length && items[j].tkey === items[j - 1].tkey) j += 1;   // 서버 경계까지
      const part = items.slice(i, j);
      await L.planValues(op.id, op.campaign, part.map((it) => ({ key: it.tkey, account: it.account, value: r.values.get(it.key), name: it.label, ip: it.ip, corp: it.corp, kind: it.kind })), { by });
      for (const it of part) planned.add(it.tkey);
      written += part.length; i = j;
      await pause();
    }
  } catch (e) {
    if (written) {
      await saveCfg().catch(() => {});
      // 앞 묶음은 남았다(반증 F4 — 원장 문구는 '기록하지 않았습니다' 인데 사실과 달랐다). 남은 수를 알리고, 다시 만들면 남은 서버만 만든다.
      if (e && typeof e === 'object') { e.partial = written; if (e.code === 'PW_PLAN_BLOCKED') e.message = `다른 회차가 바꾸는 중이거나 확인이 필요한 서버가 있어 도중에 멈췄습니다 — 앞서 만든 값 ${written}개는 남았습니다. 그 서버를 정리한 뒤 다시 만들면 남은 서버만 만듭니다`; }
    }
    throw e;
  }
  let min = Infinity; let max = 0;
  for (const v of r.values.values()) { min = Math.min(min, v.length); max = Math.max(max, v.length); }
  await saveCfg();
  // servers = **값을 만든** 서버 수(v3.116 점검 A4 — 예전에는 사전 점검을 통과한 행 수라, 바꿀 계정이 없어 값을 못 받은 서버까지 셌다)
  return { ok: true, servers: planned.size, values: items.length, lengths: { min, max }, excluded: hit.length, sameValue: r.sameValue || 0, skipped: allDone.length, uncompared: cmp.uncompared };
}

/* ── 단계 실행 ──────────────────────────────────────────────────────────── */

async function eligibleRows(op) {
  const db = await pwDb();
  return db.all(`SELECT t.* FROM op_targets t WHERE t.op_id = ? AND t.state = 'pending' AND t.pre_state = 'pending' AND t.wave < 0
                 AND EXISTS (SELECT 1 FROM ledger l WHERE l.key = t.key AND l.plan_op = t.op_id AND l.plan IS NOT NULL) ORDER BY t.seq`, op.id);
}

/** 다음 단계에 무엇이 들어가는지(실행하지 않는다) — 화면의 확인 · 승인 요청이 이 값을 보여 준다. */
export async function previewWave(opId, { corps = null, keys = null } = {}) {
  const op = await opRow(opId); await fillOldRefs(op.id, { force: true });
  const db = await pwDb();
  const lastWave = op.cfg.settings.waves.length;
  const resume = db.all("SELECT * FROM op_targets WHERE op_id = ? AND wave >= 0 AND state = 'pending' ORDER BY seq", op.id);
  // 서버를 직접 고르는 것(keys)은 시험 단계에서만 듣는다 — 그 밖에서 오면 말없이 무시하지 않고 거절한다(v3.116 점검 A6 — 재현: 서버 1대를 골랐는데 다른 서버 5대가 들어갔다)
  const KEYS_ONLY_PILOT = '서버를 직접 고르는 것은 시험 단계에서만 됩니다 — 고른 서버를 지우고 시작하세요(이번에 들어가는 서버는 단계가 정합니다)';
  if (resume.length && keys?.length) throw opError(400, KEYS_ONLY_PILOT, { code: 'keys-only-pilot' });
  if (resume.length) return { op, wave: op.wave, resume: true, rows: resume, lastWave, isLast: op.wave >= lastWave };
  const eligible = await eligibleRows(op);
  const { denomByCorp, assignedByCorp, piloted } = stageTally(db.all("SELECT corp, wave, state, pre_state FROM op_targets WHERE op_id = ? AND pre_state = 'pending' AND state NOT IN ('excluded','skipped')", op.id));
  // v3.93 점검 ①-1 · ①-2(재현): 단계는 **법인마다** 그 법인이 실제로 넣은 대수에서 유도한다(회차 전역 번호 + 1 이 아니다).
  //   예전에는 한 법인만 골라 시작해도 · 허용 시간 밖이라 한 대도 못 넣어도 전역 단계 번호가 올라가, 다른 법인이 시험 · 5% 없이 25% · 전체가 첫 변경이 됐다.
  //   이번에 넣는 단계 = 고른 법인(바꿀 서버가 남은 법인) 가운데 가장 뒤처진 단계, 그 단계에 있는 법인만 넣는다 — 앞선 법인은 다음 시작에서 이어 간다.
  const keySet = keys?.length ? new Set(keys.map(String)) : null;
  const corpSet = corps?.length ? new Set(corps.map(String)) : null;
  const inScope = eligible.filter((t) => (!corpSet || corpSet.has(t.corp)));
  const keyRows = keySet ? inScope.filter((t) => keySet.has(t.key)) : null;
  const stageCorps = new Map();   // 법인 → 다음 단계
  for (const t of (keyRows?.length ? keyRows : inScope)) if (!stageCorps.has(t.corp)) {
    // 시험은 **회차에 한 번**이다(시험 대수는 회차 전체 합계 — 법인마다가 아니다. 반증 v3.93-1: 법인마다 시험을 요구하면 법인 28곳 · 시험 5대에서 시험만 여섯 번 돈다).
    //   시험에 실제로 넣은 서버가 있으면, 아직 한 대도 넣지 않은 법인은 첫 비율 단계부터다(시험 없이 25% · 전체로 건너뛰지는 않는다).
    stageCorps.set(t.corp, nextStageOf({ assigned: assignedByCorp.get(t.corp) || 0, denom: denomByCorp.get(t.corp) || 0, waves: op.cfg.settings.waves, piloted }));
  }
  const wave = stageCorps.size ? Math.min(...stageCorps.values()) : Math.min(Math.max(op.wave, 0), lastWave);
  if (wave !== 0 && keySet) throw opError(400, KEYS_ONLY_PILOT, { code: 'keys-only-pilot' });
  if (wave === 0 && keySet && keySet.size > op.cfg.pilotCount) throw opError(400, `시험 단계는 ${op.cfg.pilotCount}대까지입니다 — 고른 서버가 ${keySet.size}대입니다. 줄이거나 시험 뒤 다음 단계에서 바꾸세요`);
  const at = new Set([...stageCorps].filter(([, w]) => w === wave).map(([c]) => c));
  const rows = pickWave(eligible, { wave, waves: op.cfg.settings.waves, pilotCount: op.cfg.pilotCount, denomByCorp, assignedByCorp, corps: at, keys: wave === 0 ? keySet : null });
  // 이번 시작이 남은 서버를 **전부** 넣으면 단계 이름과 무관하게 전체 단계로 본다(점검 ④-1 재현: 시험 대수를 크게 잡아 시험 한 번으로 전 대상을 승인 없이 바꿨다)
  const isLast = wave >= lastWave || (rows.length > 0 && rows.length >= eligible.length);
  return { op, wave, resume: false, rows, lastWave, isLast, behind: [...stageCorps].filter(([, w]) => w > wave).length };

}

/**
 * 이번에 바꿀 서버 가운데 공통 계정의 비밀번호로 붙는 서버(읽기 전용 · 값 없음)와, 이 회차가 그 서버를 어떻게 다루는지.
 *   mode: split = 바꾸기 전에 그 서버만의 비밀번호를 둔다(`splitOn`) · ask = 나누지 않으면 시작하지 않는다 · single = 단일 비밀번호(닫을 때 공통 계정을 갱신한다) · nosync = 저장 계정을 갱신하지 않는 회차
 *   edgeN · edgeSame · hubSame = 이 포탈이 나눌 수 없는 자리의 수(splitShared.js elsewhereUse) — 막는 까닭이 아니다. 화면이 시작 전에 말하기만 한다.
 *   ⚠ 라우트(wave-preview)는 여기서 `held`(까닭별 대수 — 코드가 열쇠인 내부 칸)만 빼고 **그대로** 싣는다. 이름을 옮겨 적지 말 것 — 화면은 이 이름(heldN · heldText)을 읽는다(반증 secweb-1).
 */
export async function waveShared(op, rows) {
  const light = rows.map(lightRow); const planned = plannedOf(await pwDb(), op.id); const u = await sharedUse(light, planned, { other: otherValue(rows), waits: light.some((r) => r.sameIp === '?') ? await refWaits(op.id) : null });
  return { ...u, ...await elsewhereUse(light, planned), heldText: u.heldN ? heldText(u.held) : '', mode: splitMode(op) };
}
/** 이 값이 바꾸기 전의 값이 **아닌 것이 분명한가** — 사전 점검에서 통한 값(root 는 su 로 통한 값), 없으면 원장의 현재 값으로 견준다(commitAndStore 의 was 와 같은 차례). 견줄 것이 없으면 false. 이 계정이 지나온 값이면 우리 값이다. */
function otherValue(rows) {
  const combos = new Map(rows.map((t) => [t.key, t.combo]));
  return async (key, account, value) => {
    const c = jparse(combos.get(key), null); let was = c?.a === account ? c.fp : account === 'root' ? c?.rfp : ''; if (!was) { const cur = await L.currentValue(key, account); was = cur.ok ? await L.fingerprint(cur.value) : ''; }
    const fp = was ? await L.fingerprint(value) : ''; return fp !== was && !(await L.pastFps(key, account)).has(fp);
  };
}
const splitMode = (op) => (splitOn(op) ? 'split' : op.cfg.settings.credSync === false ? 'nosync' : op.cfg.method === 'single' ? 'single' : 'ask');
const sharedNames = (u) => (u.names.length ? `공통 계정 ${u.names.map((n) => `‘${n}’`).join(', ')}${u.accounts > u.names.length ? ` 외 ${u.accounts - u.names.length}개` : ''}` : '공통 계정');
export const SHARED_ASK = (u) => (u.n && !u.heldN ? `이번에 바꿀 서버 가운데 ${u.n}대가 ${sharedNames(u)}의 비밀번호로 붙습니다 — 나누지 않고 바꾸면 그 공통 계정의 값이 어느 서버와도 맞지 않게 되어, 같은 계정을 쓰는 서버 전부의 수집이 멈출 수 있습니다. ‘나누고’ 단추로 시작하세요(공통 계정은 그대로 쓰고, 바꾼 서버만 자기 비밀번호로 붙습니다).`
  : `공통 계정을 쓰는 서버인지 확인하지 못한 서버가 있어 시작하지 않았습니다: ${heldText(u.held)}`);
export const SHARED_HELD = (u) => `공통 계정을 쓰는 서버의 비밀번호를 나눌 수 없어 시작하지 않았습니다: ${u.heldText}`;
/** 승인하려는데 요청 때 없던 공통 계정 서버가 생겼다 — 승인자는 나누기를 켤 수 없으므로 요청을 지우고 다시 요청하게 한다(‘요청 뒤 대상이 달라졌습니다’ 와 같은 길 · 반증 secweb-4). */
export const SHARED_LATE = '요청 뒤 공통 계정으로 접속하는 서버가 생겼습니다 — 나누고 다시 요청하세요';
/** 나누지 않는 회차가 도는 사이 아직 차례가 오지 않은 서버를 공통 계정으로 옮겼다 — 시작할 때 한 번만 보던 판은 그대로 바꿔, 다음 수집에서 그 계정을 쓰는 서버가 모두 멈췄다(재현). 이어 하기가 다시 물어 ‘나누고’ 단추를 보인다. */
export const SHARED_LATE_RUN = '요청 뒤 공통 계정으로 접속하는 서버가 생겼습니다 — 바꾸지 않은 서버는 대기로 남겨 두고 멈췄습니다. ‘나누고’ 단추로 이어 하세요';
export const SHARED_LATE_HELD = (u) => `공통 계정을 쓰는 서버인지 확인하지 못해 멈췄습니다: ${heldText(u.held)} 바꾸지 않은 서버는 대기로 남습니다.`;

/**
 * 단계 시작. 마지막(전체) 단계이고 2인 승인이 켜진 회차면 승인 요청만 남기고 돌아온다(needApproval).
 * @param {{by:string, corps?:string[], keys?:string[], ackAttention?:boolean, splitShared?:boolean, _approved?:boolean}} o splitShared = 이 회차의 ‘공통 계정 나누기’ 를 지금부터 켠다(만들 때 끈 회차 · 이 칸이 없던 판이 만든 회차)
 */
export async function startWave(opId, { by = '', corps = null, keys = null, ackAttention = false, splitShared = false } = {}) {
  const release = claim(opId);
  try { return await startWaveInner(opId, { by, corps, keys, ackAttention, splitShared, _approved: false }); } finally { release(); }
}
async function startWaveInner(opId, { by = '', corps = null, keys = null, ackAttention = false, splitShared = false, _approved = false } = {}) {
  const pv = await previewWave(opId, { corps, keys });
  const { op, wave, rows, isLast } = pv;
  await ensureIdle(op);
  if (op.phase === 'created' || op.phase === 'prechecked') throw opError(409, '새 값을 먼저 만드세요(계획)');
  { const vs = await L.vaultOk(true); if (!vs.ok) throw Object.assign(new Error(vs.reason), { code: 'PW_VAULT', status: vs.code === 'passwords-need-encryption' ? 409 : 503, vaultCode: vs.code }); }   // 반증 3회차: 회차를 만든 뒤 저장 방식 · 키가 바뀌었으면 시작하지 않는다
  if (!rows.length) throw opError(400, '이 단계에 넣을 서버가 없습니다(사전 점검 통과 · 새 값 있음 · 대기 상태인 서버가 없습니다)');
  // ‘나누고 시작’ — **메모리의 op.cfg 에만** 얹어 판정하고, 저장은 이 시작이 받아들여질 때(승인 요청을 적거나 running 으로 바꿀 때) 그 쓰기에 함께 싣는다. 여기서 먼저 저장하면 거절된 시작이
  //   회차의 설정을 바꿔 놓고(반증 secweb-3 — 다음 시작이 묻지 않고 나눴다), 남이 올린 승인 요청의 내용도 승인자 모르게 바뀐다.
  const turnOn = splitShared === true && op.cfg.splitShared !== true;
  if (turnOn) {
    if (op.cfg.method === 'single') throw opError(400, SPLIT_SINGLE_TEXT, { code: 'bad-input' });
    op.cfg = { ...op.cfg, splitShared: true };
  }
  // 공통 계정으로 붙는 서버를 나누지 않고 바꾸면 그 계정을 쓰는 서버 전부의 수집이 멈춘다 — 나누기를 켜지 않았거나 나눌 수 없으면 시작하지 않는다
  const sh = await waveShared(op, rows);
  if (sh.mode === 'ask' && sh.n + sh.heldN) throw opError(409, SHARED_ASK(sh), { code: 'PW_SHARED', canSplit: sh.n > 0 && !sh.heldN });
  if (sh.mode === 'split' && sh.heldN) throw opError(409, SHARED_HELD(sh), { code: 'PW_SHARED', canSplit: false });
  { const no = op.cfg.settings.credSync === false ? null : await storeRefusal(rows.map(lightRow), { accountsOf: plannedOf(await pwDb(), op.id), split: splitOn(op) }); if (no) throw opError(409, storeRefusedText(no), { code: 'PW_STORE' }); }   // 바꾼 뒤에 저장하지 못할 서버는 시작하지 않는다
  const db = await pwDb();
  if (!pv.resume && op.wave >= 0) {
    // 단계를 법인별로 따지므로 '앞 단계' 는 지금까지 넣은 서버 전부다(끝나지 않은 것이 하나라도 있으면 넘어가지 않는다). 확인 필요는 마지막으로 시작한 단계의 것을 묻는다.
    if (db.all('SELECT state FROM op_targets WHERE op_id = ? AND wave >= 0', op.id).some((r) => !TERMINAL.has(r.state))) throw opError(409, '앞 단계가 아직 끝나지 않았습니다');
    const prev = db.all('SELECT state, pre_state FROM op_targets WHERE op_id = ? AND wave = ?', op.id, op.wave);
    const att = prev.filter((r) => ATTENTION.includes(r.state)).length;
    if (att && !ackAttention) throw opError(409, `앞 단계에 확인이 필요한 서버가 ${att}대 있습니다 — 확인한 뒤 넘어가세요`, { needAck: true, attention: att });
  }
  const keep = turnOn ? { cfg: { ...(await opRow(op.id)).cfg, splitShared: true } } : {};   // 여기까지 왔으면 받아들인 시작이다 — 지금 저장된 cfg 에 이 칸만 얹어 아래 쓰기에 싣는다(앞 실행이 방금 적은 재검증 예약을 덮지 않게)
  if (isLast && !pv.resume && op.cfg.settings.twoPerson !== false && !_approved) {
    const digest = approvalDigest(op, wave, rows.map((r) => r.key));
    await setOp(op.id, { approvals: { wave, requestedBy: by, requestedAt: now(), digest, corps: corps || null, count: rows.length, ackAttention: !!ackAttention }, ...keep });
    return { needApproval: true, wave, count: rows.length, split: sh.mode === 'split' ? sh.n : 0, turnedOn: turnOn && splitOn(op) };
  }
  // 승인된 단계를 이어 하면서 나누기를 켰다 — 승인을 다시 묻지는 않는다(대상도 새 값도 승인받은 그대로고, 켜는 쪽이 더 안전하다). 다만 승인자가 보지 못한 결정이므로 승인 기록에 누가 · 언제 켰는지 남긴다(회차 화면이 보인다)
  const late = turnOn && pv.resume && !!op.approvals?.approvedBy;
  db.tx(() => { for (const t of rows) db.run('UPDATE op_targets SET wave = ?, pilot = ? WHERE op_id = ? AND key = ?', wave, wave === 0 ? 1 : 0, op.id, t.key); });
  await setOp(op.id, { status: 'running', phase: 'wave', wave, note: '', ...(late ? { approvals: { ...op.approvals, splitOnBy: by, splitOnAt: now() } } : isLast ? { approvals: op.approvals?.approvedBy ? op.approvals : null } : {}), ...keep });
  const live = { ...op, wave, phase: 'wave' };
  const set = op.cfg.settings;
  const done = background(live, 'change', async (run) => {
    await execute(live, 'change', rows, run);
    if (set.reverifyHours > 0) { const cur = await opRow(op.id); await setOp(op.id, { cfg: { ...cur.cfg, reverifyAt: now() + set.reverifyHours * 3_600_000, reverifiedAt: null } }); }
  });
  return { started: rows.length, wave, split: sh.mode === 'split' ? sh.n : 0, turnedOn: turnOn && splitOn(op), done };   // turnedOn = 이번 시작이 나누기를 켰다(감사 문구)
}

/** 마지막 단계 승인 — 요청자와 다른 사람이어야 하고, 승인자가 본 대상 목록이 그대로여야 한다. */
export async function approveWave(opId, { by = '' } = {}) {
  const release = claim(opId);
  try { return await approveWaveInner(opId, { by }); } finally { release(); }
}
async function approveWaveInner(opId, { by }) {
  const op = await opRow(opId);
  const ap = op.approvals;
  if (!ap || ap.approvedBy) throw opError(409, '승인을 기다리는 요청이 없습니다');
  if (now() - ap.requestedAt > APPROVAL_TTL_MS) { await setOp(op.id, { approvals: null }); throw opError(409, '승인 요청이 오래되어 지웠습니다 — 다시 요청하세요'); }
  if (!by || String(by).toLowerCase() === String(ap.requestedBy).toLowerCase()) throw opError(403, '요청한 사람은 승인할 수 없습니다 — 다른 설정 소유자가 승인해야 합니다');
  const pv = await previewWave(opId, { corps: ap.corps });
  if (approvalDigest(op, pv.wave, pv.rows.map((r) => r.key)) !== ap.digest) { await setOp(op.id, { approvals: null }); throw opError(409, '요청 뒤 대상이 달라졌습니다 — 다시 요청하세요'); }
  await setOp(op.id, { approvals: { ...ap, approvedBy: by, approvedAt: now() } });
  // 시작이 던지면(저장소 잠김 · 앞 단계 미완 등) 승인 표지를 되돌린다 — '승인됨' 으로 남으면 다시 승인할 수도 요청할 수도 없었다(v3.92 재반증 ②)
  try { return await startWaveInner(opId, { by: ap.requestedBy, corps: ap.corps, ackAttention: ap.ackAttention, _approved: true }); }
  catch (e) {
    // 공통 계정 때문에 막혔으면 되돌려 두지 않는다 — 승인자는 나누기를 켤 수 없고, 승인 대기 중에는 시작 상자도 닫혀 있어 이 요청으로는 나아갈 길이 없다(반증 secweb-4)
    if (e?.code === 'PW_SHARED') { await setOp(op.id, { approvals: null }); throw opError(409, e.canSplit ? SHARED_LATE : `${e.message} 승인 요청은 지웠습니다 — 까닭을 고친 뒤 다시 요청하세요.`, { code: 'PW_SHARED', canSplit: e.canSplit === true }); }
    await setOp(op.id, { approvals: ap }).catch(() => {}); throw e;
  }
}

export async function cancelApproval(opId) { const op = await opRow(opId); if (op.approvals && !op.approvals.approvedBy) await setOp(op.id, { approvals: null }); return { ok: true }; }

/* ── 검증 · 재검증 · 정리 ───────────────────────────────────────────────── */

/** '변경 보냄 · 결과 모름' · '검증 대기' 서버를 새 값으로 확인한다(다시 보내지 않는다). */
export async function startVerify(opId, { re = false, keys = null, auto = false } = {}) {
  const release = claim(opId);
  try { return await startVerifyInner(opId, { re, keys, auto: auto === true }); } finally { release(); }
}
async function startVerifyInner(opId, { re, keys, auto }) {
  const op = await opRow(opId);
  await recover();
  if (_runs.has(op.id) || op.status === 'running') throw opError(409, BUSY_TEXT);
  await fillOldRefs(op.id, { force: true }); const db = await pwDb();
  // 재검증은 변경된 서버 + 바꾼 계정을 포탈에 저장하지 못한 서버(계정 하나는 바뀌고 다른 계정이 거부된 서버 — 다시 저장할 길이 없었다). 거부된 값은 여기 들지 않는다(unsaved.js — 다시 보내지 않는다).
  //   아직 결과를 모르는 서버(변경 보냄 · 검증 대기)는 검증이 먼저다.
  //   엣지의 값이 다르거나 읽히지 않는다던 계정(look)도 다시 묻는다 — 엣지의 지금 값은 재검증의 회신으로만 안다. 포탈에 바꾼 값이 없다고 말하는 것(lost)은 적지 못한 계정뿐이다.
  const redo = new Map(); const lost = new Map(); if (re) for (const [key, e] of await U.unsavedOf(op)) { const miss = new Set([...e.again, ...e.edge]); if (miss.size) lost.set(key, miss); if (miss.size || e.look.size) redo.set(key, new Set([...miss, ...e.look])); }
  let rows = db.all(`SELECT * FROM op_targets WHERE op_id = ? AND state ${re ? "NOT IN ('running','sent','verify-pending')" : "IN ('sent','verify-pending')"} ORDER BY seq`, op.id).filter((t) => !re || t.state === 'changed' || redo.has(t.key));
  if (keys) { const k = new Set(keys.map(String)); rows = rows.filter((t) => k.has(t.key)); }
  if (re) {
    // 재검증은 원장의 현재 값으로 들어가 본다 — 다른 회차가 그 서버를 바꾸는 중(예정 값을 보냈거나 확인 필요)이면 현재 값이 이미 옛 값일 수 있다.
    //   그 서버는 건너뛴다(거부 1회 + 거짓 '확인 필요' 를 만들지 않는다 — v3.93 점검 ①).
    const moving = new Set(db.all("SELECT DISTINCT key FROM ledger WHERE plan IS NOT NULL AND plan_op != ? AND phase IN ('sent','check')", op.id).map((r) => r.key));
    rows = rows.filter((t) => !moving.has(t.key));
  }
  if (!rows.length) throw opError(400, !re ? '검증할 서버가 없습니다' : db.get("SELECT 1 AS x FROM op_targets WHERE op_id = ? AND state IN ('sent','verify-pending') LIMIT 1", op.id) ? '재검증할 서버가 없습니다 — 변경 결과를 모르는 서버는 먼저 ‘검증’ 으로 확인하세요' : '재검증할 서버가 없습니다');
  const closed = op.status === 'done' || op.status === 'cancelled';
  if (!closed) await setOp(op.id, { status: 'running' });
  const done = background(op, 'verify', async (run) => {
    await execute(op, 'verify', rows, run, { re, auto, redo, lost });   // auto = 주기 재검증(사람이 누른 것이 아니다 — 거부된 경유 값을 다시 넣지 않는다)
    if (re) { const cur = await opRow(op.id); await setOp(op.id, { cfg: { ...cur.cfg, reverifiedAt: now() } }); }
  }, { status: op.status, note: op.note || '', closed });
  return { started: rows.length, done };
}

/** 미변경으로 끝난 서버를 다시 대기로(사람이 고른다 — 자동 재시도는 없다). 불일치였던 서버는 사전 점검부터 다시. */
export async function retryTargets(opId, keys = []) {
  const release = claim(opId);
  try { return await retryTargetsInner(opId, keys); } finally { release(); }
}
async function retryTargetsInner(opId, keys) {
  const op = await opRow(opId);
  await ensureIdle(op);
  const db = await pwDb();
  const k = new Set(keys.map(String)); let n = 0;
  db.tx(() => {
    for (const t of db.all("SELECT key, state, detail, hint FROM op_targets WHERE op_id = ? AND state IN ('unreachable','failed','mismatch')", op.id)) {
      if (!k.has(t.key)) continue;
      // 다시 대기로 돌리는 서버의 '다른 통로에서 이미 변경됨' 표지 · 메모는 거둔다(다음 결과가 새로 판정한다)
      if (t.hint != null) db.run('UPDATE op_targets SET hint = NULL, detail = ? WHERE op_id = ? AND key = ?', stripTwinHint(t.detail), op.id, t.key);
      if (t.state === 'mismatch') db.run("UPDATE op_targets SET state = 'pending', reason = '', wave = -1, pilot = 0, pre_state = NULL, pre_reason = NULL, pre_at = NULL, combo = NULL, done_at = NULL WHERE op_id = ? AND key = ?", op.id, t.key);
      else db.run("UPDATE op_targets SET state = 'pending', reason = '', wave = -1, pilot = 0, done_at = NULL WHERE op_id = ? AND key = ?", op.id, t.key);
      n += 1;
    }
  });
  return { reset: n };
}

/** 사람이 서버에서 직접 확인하고 '바뀌지 않았다' 고 정리한다 — 예정 값을 거둔다(이력에는 남는다). */
export async function resolveUnchanged(opId, key) {
  const release = claim(opId, '이 회차가 돌고 있습니다');
  try { return await resolveUnchangedInner(opId, key); } finally { release(); }
}
async function resolveUnchangedInner(opId, key) {
  const op = await opRow(opId);
  const db = await pwDb();
  const t = db.get("SELECT key, state FROM op_targets WHERE op_id = ? AND key = ? AND state IN ('sent','check','verify-pending','reverted')", op.id, String(key));
  if (!t) throw opError(404, '정리할 수 있는 상태의 서버가 아닙니다');
  for (const r of await L.plannedAccounts(op.id, t.key)) await L.dropPlan(op.id, t.key, r.account, 'manual-unchanged');
  db.run("UPDATE op_targets SET state = 'failed', reason = 'manual', done_at = ? WHERE op_id = ? AND key = ?", now(), op.id, t.key);
  return { ok: true };
}

/** 회차 닫기 — 쓰지 않은 예정 값을 거두고(이력에는 남는다) 후보 값을 지운다. '변경 보냄' · '확인 필요' 로 남은 서버의 값은 원장에 그대로 둔다. */
export async function closeOp(opId, { cancel = false } = {}) {
  const release = claim(opId, '돌고 있는 회차는 닫을 수 없습니다 — 먼저 멈추세요');   // 끝날 때까지 잡는다 — 아래에서 양보하는 동안 시작이 끼어들지 못한다
  try { return await closeOpInner(opId, { cancel }); } finally { release(); }
}
async function closeOpInner(opId, { cancel }) {
  const op = await opRow(opId);
  await recover();
  if (op.status === 'running') throw opError(409, '돌고 있는 회차는 닫을 수 없습니다 — 먼저 멈추세요');
  if (op.status === 'done' || op.status === 'cancelled') return { ok: true };
  const db = await pwDb();
  // v3.116 점검 A3(실측 — 8,000대 × 계정 2 에서 3.2초 한 덩어리): 예정 값을 거두는 동안 시간 기준으로 양보한다. 거두다 끊겨도(재시작) 회차는 열린 채라 다시 닫으면 남은 것을 거둔다.
  const pause = createYielder();
  for (const r of db.all("SELECT key, account FROM ledger WHERE plan_op = ? AND phase = 'planned'", op.id)) { await L.dropPlan(op.id, r.key, r.account, 'closed'); await pause(); }
  db.run('DELETE FROM op_cands WHERE op_id = ?', op.id);
  await setOp(op.id, { status: cancel ? 'cancelled' : 'done', finished_at: now(), approvals: null });
  const left = db.get("SELECT COUNT(*) AS n FROM op_targets WHERE op_id = ? AND state IN ('sent','check','verify-pending','reverted')", op.id).n;
  const unsaved = await settleUnsaved(op);
  return { ok: true, attentionLeft: left, ...(unsaved ? { unsavedLeft: unsaved } : {}) };
}

/** 한 틱이 훑는 '재검증 시각이 된 회차' 후보 수의 상한(오래된 것부터 — 남은 것은 다음 틱). */
export const TICK_SCAN_MAX = 500;
/** 주기 확인(index.js 가 건다) — 재검증 시각이 된 회차를 한 번 재검증한다. 돌고 있는 회차는 건드리지 않는다. */
export async function tick() {
  await recover();
  const db = await pwDb();
  // 보존 정리(시도 기록 · 원장 이력 — prune.js). 스로틀은 그쪽이 한다(기동 첫 틱에는 돌지 않는다). 실패해도 재검증 확인은 계속한다.
  try { await pruneTick({ busy: _runs.size > 0 }); } catch (e) { console.warn(`[pwrotate] 보존 정리 실패: ${String(e?.code || e?.message || e).slice(0, 120)}`); }
  // v3.116 점검 A2(재현): 예전에는 '최근 50건' 을 먼저 자르고 시각을 봤다 — 뒤에 만든 회차가 50건이면(법인 28 × 종류 3) 시각이 된 앞 회차가 영영 재검증되지 않았다(무음).
  //   시각 조건을 SQL 에서 먼저 건다(cfg 가 JSON 이 아닌 행은 조건이 NULL 이라 빠진다 — json_extract 가 던지지 않게 json_valid 로 감싼다). 상한은 한 틱이 훑는 후보 수일 뿐이다.
  //   멈춘 회차도 본다(반증 F2 — 재검증은 읽기 전용이고 멈춤 · 메모는 그대로 남는다. 차단기로 멈춘 회차의 '변경됨' 서버가 닫을 때까지 재검증되지 않았다).
  const due = db.all(`SELECT id, cfg FROM ops WHERE status IN ('idle','paused','done')
      AND CASE WHEN json_valid(cfg) THEN json_extract(cfg, '$.reverifyAt') END <= ?
      AND CASE WHEN json_valid(cfg) THEN json_extract(cfg, '$.reverifiedAt') END IS NULL
      ORDER BY created_at LIMIT ${TICK_SCAN_MAX}`, now());
  for (const o of due) {
    const cfg = jparse(o.cfg, {});
    if (!cfg.reverifyAt || cfg.reverifiedAt || cfg.reverifyAt > now() || _runs.has(o.id) || _claims.has(o.id)) continue;
    if ((await refWaits(o.id)).size) continue;   // 재시작 직후 — 주소가 겹치는지 아직 모르는 서버가 있다. 기다림이 끝난 틱이 한다(주기 재검증은 한 번뿐이다 — oldRefs.js)
    try { await startVerify(o.id, { re: true, auto: true }); return; }   // 틱 하나에 실제 시작은 한 회차
    catch (e) {
      // 재검증할 서버가 없는 회차(400)는 끝난 것으로 적고, 그 밖의 오류로 못 시작한 회차는 그대로 두고 **다음 후보로 넘어간다**(한 회차가 계속 던져도 뒤 회차를 막지 않는다)
      if (e?.status === 400) await setOp(o.id, { cfg: { ...cfg, reverifiedAt: now() } }).catch(() => {});
      else console.warn(`[pwrotate] 재검증을 시작하지 못했습니다: ${String(e?.code || e?.status || 'error').slice(0, 60)}`);
    }
  }
}

export function _resetRunnerForTest() { _runs.clear(); _claims.clear(); _pausedBy.clear(); _serverBusy.clear(); _recovered = null; }

/**
 * pwrotate/runner.js — 회차 실행기(중앙). 사전 점검 → 새 값 계획(원장 선기록) → 시험 → 단계 확대 → 검증 · 재검증.
 *
 * 되돌리면 안 되는 규칙(설계 §4-1 · 안정성 장치)
 *  · **원장 먼저**: 새 값은 계획 때 원장에 '변경 예정' 으로 봉인해 두고, 변경을 보내기 직전에 '보냄' 으로 표시한다. 결과를 못 받은 서버는 '변경 보냄 · 결과 모름' 으로
 *    남고, 단계를 이어서 시작해도 **다시 보내지 않는다** — 새 값 로그인(검증)만이 확정한다(이중 변경 금지 — 10번). 검증은 사람이 '결과 모르는 서버 검증' 으로 부른다.
 *  · **자동 재시도 없음**. 실패한 서버를 다시 넣는 것은 사람이 고른다(retryTargets). 시도 예산은 ops.pickTries 가 적용한다(12번).
 *  · 단계 확대는 앞 단계에 **도는 중이거나 아직 보내지 않은 서버가 없을 때만**. 확인이 필요한 서버(결과를 모르는 서버 포함)가 남아 있거나 차단기가 섰으면 사람이 확인했다고 밝혀야 넘어간다(2번 — `ackNeed`).
 *  · 마지막(전체) 단계와, 승인 없이 바꾼 서버의 누계가 문턱을 넘는 시작은 **다른 사람의 승인**이 있어야 한다(7번 — 요청자 ≠ 승인자 · 승인은 그때 본 대상 목록에 묶인다 · `approval.js`).
 *  · 차단기가 서면 새 묶음을 보내지 않는다(11번). 이미 보낸 묶음은 끝까지 받는다. 이어서 시작하려면 살펴봤다고 표시해야 한다(`ackNeed`).
 *  · **실행의 시작과 끝은 한 트랜잭션씩**이다(v3.141): 시작은 단계 배정과 회차 상태를 함께, 끝은 대상 행 정리와 회차 상태를 함께 쓴다(`startWaveInner` · `writeEnd`).
 *    끝을 쓰지 못하면(저장 실패) 메모리에 두었다가 저장이 다시 될 때 쓴다(`healStuck`) — 도는 것이 없는데 '진행 중' 으로 굳은 회차는 어떤 단추도 듣지 않았다.
 *  · 법인 엣지가 묶음을 가져가지 않으면 그 법인은 거기서 멈춘다(보내지 않았으므로 미변경) — 다른 법인은 계속한다.
 *  · 값(비밀번호)은 반환값 · 로그 · 감사에 싣지 않는다.
 */
import { pwDb, jparse } from './db.js';
import { noteRunStart, noteRunEnd } from './inflight.js';
import { opRow, setOp, setOpSync, openCandidates, buildTargetInput, inputBase, sudoSelfFor, openHolders, plannedByOther, plannedMemo, wantPlanned, accountNames, planGaps, PLANNED, phaseOf, madeValues, heldByOther, heldMemo, isPreMemo, deviceAccount, ESXI_ROLE_MEMO, pickWave, stageTally, nextStageOf, isUnchecked, remembered, opError, SPLIT_SINGLE_TEXT, TWIN_HINT_MARK as TWIN_HINT } from './ops.js';
import { APPROVAL_TTL_MS, ackDigestOf, approvalDigest, approvalNeed, approvalPending, approvalWhyText, byCorpOf, sameCorps } from './approval.js';
import { runBatch } from './exec.js';
import { byMode, bindMode, demoChannelsInUse } from './demoMode.js';
import { runTarget } from './engine.js';
import { sanitizeResults, addCredSync, credSyncNote, credSyncHead, credSyncAll, CREDSYNC_ALL } from './sanitize.js';
import { settlePrecheck, settleChange, settleVerify } from './outcome.js';
import { enqueueEdgeJob, cancelQueuedEdgeJobs, resultMs, splitTooOld } from './edgeOps.js';
import { TARGET_MS } from './budget.js';
import { planPasswords, composePassword, sameValueServers, ISSUE_TEXT, splitOn } from './policy.js';
import { ATTENTION, BREAKER_SKIP, TERMINAL, REASONS, UNANSWERED_LOGIN, WRONG_SERVER, accountKey, uniqAccounts } from './classify.js';
import { loadSettings, readableSettings, settingsLoadError, guardSettings, windowOpen, windowOpens, windowNever, REQUESTER_LOST } from './settings.js';
import { syncStoredMany, storeRefusal, flushGuestCopies, rejoinShared, markClosing } from './credsync.js';
import { HELD_REASON, heldNote } from './acctHold.js';
import { splitBefore, holdServers, elsewhereUse, sharedUse, heldText } from './splitShared.js';
import * as U from './unsaved.js';
import { fillOldRefs, refWaits } from './oldRefs.js';
import * as L from './ledger.js';
import { newBatch, holdRowsOf, tallyOf, sameAcct, placeHoldsSync, dropHoldsSync, settleHoldsSync, touchHoldsSync, HOLD_KINDS, SU_ROOT, VERIFY_BATCH } from './holds.js';
import { pruneTick } from './prune.js';
import { poolRun } from '../util/pool.js';
import { pushAll } from '../util/pushAll.js';
import { createYielder, nextLoopTurn } from '../util/timeSlice.js';
import { serverLockKeys, pathLockKeys, nearFinder, execNow, edgesNow, movedVms, sameExec, idracAddr, seatOfReg, settleOldVms } from './targets.js';
import { isServerOf, relatedIn, relatedOf, nearAmong, hintOf, spotOfRow, execKey, putPlace } from './records.js';

const now = () => Date.now();
const _runs = new Map();   // opId → { stop, note, mode, … }
const GROUP_PARALLEL = 6;
const NOTE_MAX = 600;      // 실행 하나가 남기는 회차 메모의 길이

/**
 * 저장소마다 하나씩 두는 것 — 데모와 실제는 회차가 사는 저장소가 다르다(demoMode.js). 섞으면 한쪽의 못 쓴 끝을 다른 쪽에 0줄 쓰고 지운다.
 *  · booted: 재시작 뒤 정리(한 번) · ends: 끝을 쓰지 못한 실행(opId → 쓰려던 { status, note, phase, trip } · 닫힌 회차는 {}) — 저장이 다시 되면 `healStuck` 이 쓴다 ·
 *    sweep: 닫은 뒤 '변경 예정' 을 아직 다 거두지 못한 회차(`sweepPlans`).
 */
const perStore = byMode(() => ({ booted: null, ends: new Map(), sweep: new Set(), edges: null }));
/**
 * 변경 실행이 남긴 끝(opId → { note, paused, shown, shownPaused }) — 그 뒤의 점검 · 검증이 물려받는다(메모리 · 재시작 뒤에는 회차 행의 글이 기준이다).
 * 점검 · 검증이 **자기 오류로** 멈춘 것은 물려받지 않는다 — 다시 돌려 성공하면 풀린다(반증 F2). `shown` 이 회차 행의 지금 글과 다르면(다른 길로 바뀌었으면) 쓰지 않는다.
 */
const _kept = new Map();
const VERIFY_FIRST = '결과를 모르는 서버가 있으면 ‘결과 모르는 서버 검증’ 으로 먼저 확인한 뒤 이어서 시작하세요';
const RESTART_NOTE = `포탈이 다시 시작되어 멈췄습니다 — ${VERIFY_FIRST}`;
const STUCK_NOTE = `실행의 끝을 기록하지 못해(저장 실패) 멈춤으로 두었습니다 — ${VERIFY_FIRST}`;
const UNWRITABLE = '앞 실행의 끝을 아직 기록하지 못했습니다(저장 실패) — 포탈 서버의 디스크 여유 공간을 확인한 뒤 다시 하세요';
/** 실행의 시작 기록(한 트랜잭션) — 저장하지 못하면 아무것도 시작하지 않고 까닭을 말한다(그대로 던지면 화면에는 까닭 모를 오류였다). */
function startTx(db, fn) {
  try { db.tx(fn); } catch (e) {
    if (String(e?.code || '').startsWith('ERR_SQLITE')) throw opError(503, '시작을 기록하지 못했습니다(저장 실패) — 포탈 서버의 디스크 여유 공간을 확인한 뒤 다시 하세요');
    throw e;
  }
}

/**
 * 재시작 뒤 정리(한 번) + 끝을 쓰지 못한 회차 정리(부를 때마다). '진행 중' 으로 남은 것을 사실에 맞게 돌린다 — 변경을 보냈던 서버는 '변경 보냄', 아니면 '대기'.
 * 상태 조회 · 틱 · 모든 동작이 부른다. 정리가 또 실패해도 조회는 막지 않는다(다음 호출이 다시 쓴다).
 */
export async function recover() {
  const m = perStore();
  if (!m.booted) m.booted = recoverOnce().catch((e) => { m.booted = null; throw e; });
  await m.booted;
  try { await healStuck(); } catch { /* 아직 쓸 수 없다 */ }
  m.edges ??= noteOldEdges().catch(() => { m.edges = null; });   // 등록부를 못 읽는 동안은 다음 호출이 다시 본다(그동안은 회차도 시작하지 못한다)
  await m.edges;
}
/**
 * 앞 판이 만든 회차에 지금의 엣지 목록을 적는다(`cfg.edges` — targets.js `sameEdgeOf`). 새 판의 회차는 만들 때 적는다. 적지 않으면 올린 뒤에 엣지 이름이 다른 법인으로 넘어가도 알 수 없다(4차 반증 재현: 앞 판의 열린
 *  회차에서 같은 주소의 남의 서버 네 대가 바뀌었다). 닫은 회차도 적는다 — 주기 재검증이 그 회차의 지금 비밀번호를 보낸다. 기동마다 한 번이다(되돌린 동안 앞 판이 만든 회차는 다시 올린 뒤의 기동이 적는다).
 */
async function noteOldEdges() {
  const db = await pwDb(); const pause = createYielder();
  const old = db.all("SELECT id FROM ops WHERE status != 'cancelled' AND CASE WHEN json_valid(cfg) THEN json_type(cfg, '$.edges') IS NULL END"); if (!old.length) return;
  const edges = await edgesNow();
  for (const o of old) {   // 앞 판은 실행 위치를 고쳐 적지 않았고, 물리 서버의 실행 위치가 곧 줄에 적힌 엣지였다 — 이 판이 고쳐 적기 전에 옮겨 둔다(targets.js `wroteEdge`)
    db.tx(() => { db.run("UPDATE op_targets SET ref = json_set(ref, '$.wrote', CASE WHEN lower(exec) LIKE 'edge:%' THEN substr(exec, 6) ELSE '' END) WHERE op_id = ? AND (key LIKE 'bm:%' OR key LIKE 'x:%') AND json_valid(ref)", o.id); patchCfg(db, o.id, { edges }); });
    await pause();
  }
}
async function recoverOnce() {
  const db = await pwDb();
  db.tx(() => {
    settleRunning(db, null);
    db.run("UPDATE ops SET status = 'paused', note = ?, updated_at = ? WHERE status = 'running'", RESTART_NOTE, now());
  });
  // 닫는 도중에 꺼졌으면 '변경 예정' 이 남아 있다 — 틱이 이어서 거둔다
  for (const r of db.all("SELECT DISTINCT l.plan_op AS id FROM ledger l JOIN ops o ON o.id = l.plan_op WHERE l.phase = 'planned' AND o.status IN ('done','cancelled')")) perStore().sweep.add(r.id);
}
/**
 * 도는 것이 없는데 끝이 기록되지 않은 회차를 정리한다(v3.141 — 재현: 도는 중에 디스크가 가득 차면 회차가 '진행 중' 으로 굳어 공간을 비운 뒤에도 모든 단추가 409 였다 · 포탈 재시작만이 출구).
 * 다른 요청이 잡고 있는 회차(시작하는 중)는 건드리지 않는다 — 단 `only` 는 부르는 쪽이 스스로 잡은 회차다. 쓰지 못하면 던진다.
 */
async function healStuck(only = '') {
  const db = await pwDb(); const { ends } = perStore();
  const ids = new Set(only ? [only] : [...ends.keys(), ...db.all("SELECT id FROM ops WHERE status = 'running'").map((r) => r.id)]);
  for (const id of ids) {
    if (_runs.has(id) || (!only && _claims.has(id))) continue;
    const end = ends.get(id) || (db.get('SELECT status FROM ops WHERE id = ?', id)?.status === 'running' ? { status: 'paused', note: STUCK_NOTE } : null);
    if (!end) continue;
    writeEnd(db, id, end);
    ends.delete(id);
  }
}
/** 대상 행만 바뀐 회차의 갱신 시각 — 열어 둔 화면이 서버별 표를 다시 읽는 표지다(5I-D). 목록의 차례 · 보존 정리는 만든 시각으로, 승인의 셈은 보낸 시각으로 가리므로 달라지지 않는다. */
const touch = (db, id) => db.run('UPDATE ops SET updated_at = ? WHERE id = ?', now(), id);
/** 실행의 끝(동기) — '진행 중' 으로 남은 대상 행의 정리와 회차 상태를 **한 트랜잭션으로** 쓴다. 닫힌 회차의 상태 · 메모는 건드리지 않는다. */
function writeEnd(db, id, end) {
  db.tx(() => {
    settleRunning(db, id);
    if (end.status) db.run("UPDATE ops SET status = ?, note = ?, updated_at = ? WHERE id = ? AND status NOT IN ('done','cancelled')", end.status, end.note || '', now(), id); else touch(db, id);
    if (end.phase) db.run("UPDATE ops SET phase = ? WHERE id = ? AND phase = 'created'", end.phase, id);
    if (end.trip !== undefined) patchCfg(db, id, { trip: end.trip });
  });
}
/** 회차 설정의 몇 칸만 고친다(동기) — 읽어 둔 cfg 를 통째로 되쓰면 그 사이 다른 길이 쓴 칸을 지운다. */
function patchCfg(db, id, patch) {
  for (const [k, v] of Object.entries(patch)) db.run('UPDATE ops SET cfg = json_set(cfg, ?, json(?)) WHERE id = ? AND json_valid(cfg)', `$.${k}`, JSON.stringify(v ?? null), id);
}
/** 회차를 잡고 → 앞 실행의 끝을 정리한 뒤 → 한다(회차를 바꾸는 진입 함수 공통). 잡기는 첫 await 전이다(S1). `whileRunning` = 점검 · 검증이 도는 동안에도 되는 동작(승인 요청 취소). */
async function withClaim(opId, fn, text = BUSY_TEXT, whileRunning = false) {
  const release = claim(opId, text, whileRunning);
  try {
    await recover();
    try { await healStuck(String(opId || '')); } catch { throw opError(503, UNWRITABLE); }
    return await fn();
  } finally { release(); }
}

/** 이 계정의 마지막 '보냄' 계열 이력이 아직 살아 있는가 — 뒤에 '보내지 않음'(not-sent)이나 거둠(되돌림 · 사람이 정리 · 닫기)이 오면 보낸 것이 아니다. */
const SENT_LIVE = new Set(['sent', 'verified', 'check', 'verify-pending']);
/** 예정 값의 진행과 무관한 이력(서버에 있던 값을 적어 둔 것) — '마지막 이력' 으로 단계를 가리는 두 곳이 건너뛴다. */
const SIDE_SQL = L.SIDE_EVENTS.map((e) => `'${e}'`).join(',');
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
      for (const h of db.all(`SELECT account, event FROM ledger_hist WHERE key = ? AND op_id = ? AND event != 'planned' AND event NOT IN (${SIDE_SQL}) AND event NOT LIKE 'viewed-%' ORDER BY id`, t.key, t.op_id)) last.set(h.account, h.event);
      sent = [...last.values()].some((e) => SENT_LIVE.has(e));
    }
    db.run('UPDATE op_targets SET state = ?, reason = ?, done_at = ? WHERE op_id = ? AND key = ?', sent ? 'sent' : 'pending', sent ? 'internal' : '', sent ? now() : null, t.op_id, t.key);
  }
  return rows.length;
}

/**
 * 이 회차가 이 서버에서 **거둔**(바꾸지 않은 채 예정 값을 버린) 계정 — 지금 바꿀 계정 목록에 있고 마지막 이력이 버림인 것(트랜잭션 밖에서 불러도 된다 · 한 서버 한 문장).
 * 잠겨 있어 건너뛴 계정('unchanged')은 넣지 않는다 — 그 계정은 확정이다(남은 계정이 아니다). 점검을 다시 해 목록에서 빠진 계정도 넣지 않는다.
 */
function givenUp(db, opId, key) {
  const names = new Set(accountNames(db.get('SELECT accounts FROM op_targets WHERE op_id = ? AND key = ?', opId, key)?.accounts));
  const last = new Map();
  for (const h of db.all(`SELECT account, event FROM ledger_hist WHERE key = ? AND op_id = ? AND event NOT IN (${SIDE_SQL}) AND event NOT LIKE 'viewed-%' ORDER BY id`, key, opId)) last.set(h.account, h.event);
  return [...last].filter(([a, e]) => names.has(a) && e !== 'unchanged' && L.DROPPED_EVENTS.includes(e)).map(([a]) => a);
}

export const isRunning = (opId) => _runs.has(opId);

/* ── 같은 서버의 두 통로(짝 — v3.118 · 잠금과 메모만) ──────────────────── */

/**
 * 같은 서버 잠금(메모리 · 프로세스 전역 — 회차를 가리지 않는다). 같은 서버일 수 있는(`targets.serverLockKeys` · 통로가 다른 두 줄은 `pathLockKeys` 도 — 열쇠가 하나라도 겹치는) 대상은 **어느 회차의 어느 묶음에서든 한 번에 하나만** 돈다.
 * VM 게스트 통로와 서버 등록부(SSH · WinRM)가 같은 서버를 동시에 바꾸면 둘 다 옛 값으로 들어가 서로 다른 새 값을 넣고, 한쪽 검증이 거부돼 되돌리기가 다른 쪽 값을 덮는다.
 * 잡지 못한 대상은 그 묶음에서 빼 뒤로 미룬다(잡은 채로 기다리지 않는다 — 교착이 없다). 재시작하면 잠금도 실행도 함께 사라진다.
 */
const _serverBusy = new Map();   // 열쇠 → 그것을 잡은 대상들(저마다 풀릴 때 끝나는 Promise) — `pathLockKeys` 의 열쇠는 VM 여럿이 함께 잡는다
export const SERVER_WAIT_POLL_MS = 1000;
/**
 * 이 대상이 잡는 열쇠 — 같은 서버일 수 있는 주소들과 **대상 자신**(key). 주소를 모르는 대상(Tools 가 IP 를 알려 주지 않는 VM) · ESXi 는 주소 열쇠가 없어,
 * 닫은 회차의 재검증과 다른 회차의 변경이 겹치면 옛 값으로 로그인해 방금 검증된 새 값에 '재검증 거부' 표지를 붙였다(v3.141 — 재현 `pwrotateHunt3123i`).
 * @param {(reg:string, corp:string)=>object} near `targets.nearFinder` 의 답 @returns {{hold:string[], not:string[]}} hold = 잡는 열쇠 · not = 남이 잡고 있으면 기다릴 열쇠
 */
const serverKeysOf = (t, near) => {
  const ref = jparse(t.ref, {}); const corp = ref.guess || (ref.agent === undefined && !String(t.key).startsWith('vm:')) ? '' : t.corp;   // 엣지에서 짐작한 법인은 모르는 법인이다 — 아는 법인으로 잠그던 판은 다른 vCenter 의 VM 과 그 등록 줄이 한 서버를 함께 바꿨다(6차 재현). 앞 판이 만든 회차의 줄(`agent` 칸이 없다)은 짐작인지 모른다
  const r = { channel: t.channel, exec: t.exec, ip: ref.host, corp, names: [t.name, ref.hostName, ref.host], ...near(ref.reg || t.key, corp) };   // ref.host — 이름(DNS)으로 등록한 줄은 그 이름이 VM 의 호스트 이름과 같을 수 있다(IP 는 이름이 아니라 걸러진다)
  const own = [...serverLockKeys(r), `key:${t.key}`]; const path = pathLockKeys(r); return { hold: [...own, ...path.mine], not: [...own, ...path.theirs] };
};
function lockServers(chunk, near) {
  const take = []; const later = []; const mine = [];
  for (const t of chunk) {
    const { hold, not } = serverKeysOf(t, near);
    if (not.some((k) => _serverBusy.has(k))) { later.push(t); continue; }   // 다른 묶음(다른 회차 포함)이나 이 묶음의 앞 대상이 그 서버를 잡고 있다
    let done; const free = new Promise((r) => { done = r; });
    for (const k of hold) { const l = _serverBusy.get(k); if (l) l.add(free); else _serverBusy.set(k, new Set([free])); }
    mine.push([hold, free, done]);
    take.push(t);
  }
  return { take, later, release: () => { for (const [hold, free, done] of mine.splice(0)) { for (const k of hold) { const l = _serverBusy.get(k); if (l?.delete(free) && !l.size) _serverBusy.delete(k); } done(); } } };
}
/** 미룬 대상의 서버가 하나라도 풀릴 때까지(또는 잠깐) 기다린다 — 멈춤(run.stop)은 부르는 쪽이 돌 때마다 다시 본다. 아무것도 잡지 않은 채로만 부른다. */
async function waitServers(rows, near) {
  const ps = [...new Set(rows.flatMap((t) => serverKeysOf(t, near).not).flatMap((k) => [...(_serverBusy.get(k) || [])]))];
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
const TWIN_DONE_TAIL = ')에서 이미 변경됨 — 같은 계정을 다시 바꾸지 않았습니다';
/** 메모 문구(고정 — 짝 이름만 끼운다 · 값 없음). */
export const twinHintMemo = (name) => `${TWIN_HINT_HEAD}${String(name ?? '').slice(0, 60)}${TWIN_HINT_TAIL}`;
export const twinDoneMemo = (name) => `${TWIN_HINT_HEAD}${String(name ?? '').slice(0, 60)}${TWIN_DONE_TAIL}`;
/** 대상 메모에서 앞에 붙인 '다른 통로' 메모를 뗀다(표지를 거둘 때). 그 메모가 없으면 그대로. */
export function stripTwinHint(detail) {
  const d = String(detail ?? '');
  if (!d.startsWith(TWIN_HINT_HEAD)) return d;
  const end = [TWIN_HINT_TAIL, TWIN_DONE_TAIL].map((x) => [d.indexOf(x), x.length]).filter(([j]) => j >= 0).sort((a, b) => a[0] - b[0])[0];
  if (!end) return d;
  const rest = d.slice(end[0] + end[1]);
  return rest.startsWith(' · ') ? rest.slice(3) : rest;
}
/**
 * 메모를 붙일 수 있는 결과인가(순수) — **이 실행이 후보를 실제로 넣어 거부된 것이 있는** 불일치만:
 *  · 로그인 후보 불일치: 상태 `mismatch` + 시도 기록에 거부가 하나 이상(사유 `auth-reject` · 거부 뒤 상한에 걸린 `budget`). 후보를 하나도 넣지 못한 불일치(`no-candidate` · 넣기 전 `budget`)는 아니다.
 *  · 승격 후보 불일치: 로그인은 됐는데 root 후보가 거부됨 — 상태 `excluded` + 사유 `no-escalation`(다 넣어 봄) 또는 상태 `mismatch` + 사유 `su-budget`(상한까지만 넣음 · v3.141).
 *    근거는 `su:root` 의 거부뿐이다(앞서 다른 계정의 로그인 후보가 거부됐어도 로그인은 됐다).
 * @param {{state?:string, reason?:string, attempts?:Array<{account?:string, result?:string}>}} res
 */
const rootMiss = (res) => (res?.state === 'excluded' && res.reason === 'no-escalation') || (res?.state === 'mismatch' && res.reason === 'su-budget');
export function twinHintable(res) {
  const att = Array.isArray(res?.attempts) ? res.attempts : [];
  if (rootMiss(res)) return att.some((a) => a?.result === 'reject' && a.account === 'su:root');
  if (res?.state === 'mismatch') return att.some((a) => a?.result === 'reject');
  return false;
}
/**
 * 검증에서 **거부된** 계정 이름(v3.141 — 결과를 모르던 서버를 짝이 그 사이에 바꿨으면 이 통로가 아는 값이 거부된다): 새 값이 거부된 계정 + 거쳐 들어가려다 거부된 로그인 계정.
 * 뒤의 것도 봐야 한다(재현 r27: 짝이 로그인 계정까지 바꾸면 이 통로는 들어가지도 못해 '결과 모름' 에 머물고, 왜 그런지 아무 표시가 없었다).
 */
const verifyRejected = (res) => [...new Set([...(Array.isArray(res?.accounts) ? res.accounts : []).filter((a) => a?.state === 'check').map((a) => a.account), ...(res?.via?.login === 'reject' ? [res.via.account] : [])].filter((a) => typeof a === 'string' && a))];
/** 이 결과에서 후보가 거부된 계정 이름(승격 후보 `su:root` 는 root). 승격 후보 불일치면 root 만 근거다. */
const rejectedAccounts = (res) => [...new Set((Array.isArray(res?.attempts) ? res.attempts : []).filter((a) => a?.result === 'reject' && typeof a.account === 'string' && (a.account === 'su:root' || !rootMiss(res))).map((a) => (a.account === 'su:root' ? 'root' : a.account)))];
const twinOfRow = (t) => { const tw = jparse(t.ref, {})?.twin; return tw && typeof tw === 'object' && typeof tw.key === 'string' && tw.key && tw.key !== t.key ? { key: tw.key, name: typeof tw.name === 'string' ? tw.name : '', hostName: typeof tw.hostName === 'string' ? tw.hostName : '' } : null; };
/** 묶음의 대상마다 같은 서버의 다른 기록들(`records.relatedIn` — 짝 표 + 회차 줄에 적힌 짝). */
const nearTwins = (db, rows) => relatedIn(db, rows.map((t) => t.key), new Map(rows.map((t) => [t.key, hintOf(t.key, t.name, jparse(t.ref, {}))])));
/** 메모에 적을 짝의 이름 — 회차 줄에 적힌 짝이면 그 이름, 아니면 기록에 적힌 이름. */
const twinNameOf = (db, t, key) => { const tw = twinOfRow(t); return (tw?.key === key && tw.name) || db.get('SELECT name FROM recs WHERE key = ?', key)?.name || key; };
/**
 * 변경을 보내기 직전(과 점검에서 값을 넣기 직전) — 이 묶음의 대상 가운데 **짝이 같은 작전에서 이미 바꿔 검증한 계정**(`accs`)과 짝에 새 값을 보냈는데 **들어갔는지 아직 모르는 계정**(`open` — 어느 회차의 것이든):
 *  key → { name, login, accs, open }(대조 열쇠). 앞의 계정은 다시 바꾸지 않고(재현 h26), 뒤의 계정이 걸려 있으면 이 통로로는 보내지 않는다(`other-path-open` — YC-2 재현: 앞 통로의 회신이 사라진 사이
 *  뒤 통로가 같은 root 를 또 바꿨다).
 *  · 짝은 회차 줄에 적힌 것만이 아니다 — 회차를 만든 뒤에 등록부에 올린 서버, 번호가 바뀐 짝의 앞 기록도 본다(`records.relatedIn` — 재현: 둘 다 같은 작전에서 두 번 바뀌었다).
 *  · 왜: 로그인 계정을 바꾸지 않는 회차(root 만 등)는 뒤 통로도 그대로 들어가져, 같은 root 를 두 번 바꾸고 앞 통로의 원장은 틀린 값으로 '검증됨' 이 됐다.
 *  · **같은 서버라고 볼 근거가 있을 때만**이다 — 틀리면 바꿔야 할 서버를 바꾸지 않은 채 남긴다: ① 지금 짝(now — 주소 · 법인이 같고 서로가 유일한 상대 · `targets.twinIndex`) ② 두 줄이 아는 이름(목록의 이름 ·
 *    게스트가 답한 이름) 가운데 하나라도 같다(named · YC-1 재현 — VM 의 표시 이름만 보면 등록부에 호스트 이름으로 적은 같은 서버를 놓쳤다) ③ `accs` 는 이 통로가 들어갈 로그인 계정을 짝이 바꾸지 **않았을** 때만
 *    (짝이 바꾼 계정으로도 들어가진다면 같은 서버가 아니다 — 들어가 보고, 거부되면 예전처럼 불일치 + 메모다).
 *  · 값은 읽지 않는다(계정의 이름만). 판정이 던지면 걸리는 계정이 없다(예전처럼 바꾼다).
 */
async function twinChanges(op, rows) {
  const out = new Map();
  try {
    if (op.kind !== 'os') return out;
    const db = await pwDb(); const near = nearTwins(db, rows);
    const cand = rows.map((t) => ({ t, tws: near.get(t.key).filter((x) => x.path && x.named && x.now) })).filter((c) => c.tws.length); if (!cand.length) return out;
    const done = await L.campaignVerifiedKeys(op.campaign, [...new Set(cand.flatMap((c) => c.tws.map((x) => x.key)))]);
    for (const { t, tws } of cand) {
      const fam = jparse(t.ref, {})?.family; const k = (a) => accountKey(fam, a); const login = k(jparse(t.combo, null)?.a || t.login_account || '');
      const accs = new Set(tws.flatMap((x) => [...(done.get(x.key) || [])].map(k)));
      const open = new Set(tws.flatMap((x) => db.all("SELECT account FROM ledger WHERE key = ? AND plan IS NOT NULL AND phase IN ('sent','check')", x.key).map((r) => k(r.account))));
      out.set(t.key, { name: twinNameOf(db, t, (tws.find((x) => done.get(x.key)?.size) || tws[0]).key), login, accs: accs.has(login) ? new Set() : accs, open });
    }
  } catch { out.clear(); }
  return out;
}
/**
 * 묶음 하나의 결과 가운데 메모를 붙일 대상(key → 메모 문구). 짝이 같은 작전에서 검증한 계정이 있는지는 **묶음 전체를 한 번에** 묻는다.
 * 메모는 덤이다 — 판정이 던져도 결과 반영은 그대로 간다(빈 표).
 * 재검증(`re`)에서 거부된 값은 **짝이 이 통로보다 뒤에** 바꾼 계정일 때만 붙인다(v3.141 — 재현 h26: 짝은 이 통로가 넣은 값을 몰라도 다른 계정으로 들어가 root 를 바꿀 수 있다).
 * @param {Array<{t:object, res:object, re?:boolean}>} pairs @returns {Promise<Map<string, string>>}
 */
async function twinHints(op, pairs, { past = false, verify = false } = {}) {
  const out = new Map();
  try {
    if (op.kind !== 'os') return out;
    const cand = [];
    // 사전 점검을 다시 하는 서버(v3.141): 앞서 거부된 후보는 다시 넣지 않으므로 이번 실행에는 그 거부가 없다 — 시도 기록에 남은 거부를 함께 본다(인증을 더 보내지 않는다).
    //   변경 단계에서는 보지 않는다(메모가 붙은 서버는 차단기가 세지 않는다 — 지난 거부로 이번 단계의 실패를 가리지 않게).
    const db = await pwDb(); const near = nearTwins(db, pairs.map(({ t }) => t)); const twinsOf = (t) => near.get(t.key).filter((x) => x.path && x.now).map((x) => x.key);
    const old = past ? await L.rejectedAccountsOf(pairs.filter(({ t, res }) => (res?.state === 'mismatch' || rootMiss(res)) && twinsOf(t).length).map(({ t }) => t.key)) : new Map();
    // 계정 이름은 대조 열쇠로 견준다(v3.141 — Windows 는 대소문자를 가리지 않는다: 두 통로가 Administrator · administrator 로 달리 적은 같은 계정)
    if (verify) for (const { t, res, re } of pairs) {
      const tws = twinsOf(t); const fam = jparse(t.ref, {})?.family; const miss = verifyRejected(res);
      if (tws.length && miss.length) cand.push({ t, tws, fam, re, accs: new Map(miss.map((a) => [accountKey(fam, a), a])) });
    }
    else for (const { t, res } of pairs) {
      const before = old.get(t.key) || [];   // 승격 후보가 거부된 불일치(no-escalation · su-budget)에는 root 의 거부만 근거가 된다
      const seen = rootMiss(res) ? before.filter((a) => a === 'root') : before;
      if (!twinHintable(res) && !seen.length) continue;
      const tws = twinsOf(t); const fam = jparse(t.ref, {})?.family;
      if (tws.length) cand.push({ t, tws, fam, accs: new Set([...rejectedAccounts(res), ...seen].map((a) => accountKey(fam, a))) });
    }
    if (!cand.length) return out;
    // 5차 2번(재현: 짝이 root 만 바꿨는데 다른 계정 svc 의 거부에도 메모가 붙어, 전 서버의 svc 값이 틀린 회차에서 차단기가 서지 않았다) — **거부된 그 계정**을 짝이 검증했을 때만 붙인다
    const done = await L.campaignVerifiedKeys(op.campaign, [...new Set(cand.flatMap((c) => c.tws))]);
    const at = (key, a) => db.get('SELECT verified_at FROM ledger WHERE key = ? AND account = ?', key, a)?.verified_at || 0;
    const hit = (c, key, a) => { const k = accountKey(c.fam, a); return c.accs.has(k) && (!c.re || at(key, a) > at(c.t.key, c.accs.get(k))); };
    for (const c of cand) { const key = c.tws.find((x) => [...(done.get(x) || [])].some((a) => hit(c, x, a))); if (key) out.set(c.t.key, twinHintMemo(twinNameOf(db, c.t, key))); }
  } catch { /* 메모는 덤이다 */ }
  return out;
}

/** 대상 메모의 앞에 '다른 통로에서 이미 변경됨' 을 붙이거나(하나만) 붙였던 것을 거둔다(동기 · 값 없음). 다른 메모는 그대로다. */
function putTwinHint(db, opId, key, hint) {
  const row = db.get('SELECT detail, hint FROM op_targets WHERE op_id = ? AND key = ?', opId, key);
  if (!row || (!hint && row.hint !== TWIN_HINT)) return;
  const rest = row.hint === TWIN_HINT ? stripTwinHint(row.detail) : String(row.detail || '');
  db.run('UPDATE op_targets SET detail = ?, hint = ? WHERE op_id = ? AND key = ?', (hint ? [hint, rest].filter(Boolean).join(' · ') : rest).slice(0, 300), hint ? TWIN_HINT : null, opId, key);
}

/**
 * 회차 선점(v3.116 점검 S1 — 재현: 같은 틱에 단계 시작을 두 번 부르면 둘 다 '돌고 있지 않음' 을 보고 같은 서버에 변경 명령을 두 번 보냈다).
 * `ensureIdle` 의 확인과 `_runs` 등록 사이에는 await 가 여럿이라 그 사이에 든 둘째 호출을 막지 못했다. 회차를 바꾸는 동작은 **첫 await 전에** 여기서 자리를 잡는다(동기).
 * 실행이 시작되면 `background` 가 `_runs` 에 올린 뒤에 놓고, 시작하지 않는 동작(새 값 만들기 · 닫기 · 정리)은 끝날 때 놓는다 — 그 동작들이 중간에 양보해도 다른 요청이 끼어들지 못한다.
 * @returns {() => void} 놓기(여러 번 불러도 된다)
 */
const _claims = new Set();
const BUSY_TEXT = '이 회차가 이미 돌고 있습니다';
/** @param {string|((running:boolean)=>string)} [text] 거절하는 까닭 — 도는 중인지, 다른 동작이 잡고 있는지에 따라 할 일이 다르면 함수로 준다 */
function claim(opId, text = BUSY_TEXT, whileRunning = false) {
  const id = String(opId || '');
  if ((_runs.has(id) && !whileRunning) || _claims.has(id)) throw opError(409, typeof text === 'function' ? text(_runs.has(id)) : text);
  _claims.add(id);
  let held = true;
  return () => { if (held) { held = false; _claims.delete(id); } };
}
const HALT_TEXT = '회차를 멈췄습니다';   // 멈추면서 거둔 엣지 묶음의 까닭 — 그 묶음의 이야기라 회차 메모에는 옮기지 않는다(`ofEdge`)
export function stopOp(opId) { const r = _runs.get(opId); if (r) { r.stop = true; r.human = true; r.note = r.note || '사람이 멈췄습니다 — 보낸 묶음은 끝까지 받습니다'; cancelQueuedEdgeJobs(opId, HALT_TEXT); } return !!r; }

/**
 * 이 회차에 **지금** 적용되는 설정을 실은 회차(v3.141 C3 — `settings.guardSettings`). 실행은 묶음마다 · 엣지로 나가기 직전에 다시 읽는다: 허용 시간 창 · 시도 상한 · 차단기를 조이면 도는 회차에도 다음 묶음부터 듣는다.
 *   묶음 크기 · 단계 비율 · 새 값 기준은 만들 때의 값이다.
 */
const liveOp = (op) => ({ ...op, cfg: { ...op.cfg, settings: guardSettings(op.baseSettings, loadSettings()) } });
/** 단계에서 빼 대기로 돌릴 때 고치는 칸 — 보낸 적이 없으면 승인 표지도 거둔다(다음 시작이 새로 정한다). */
const OUT_OF_WAVE = 'wave = -1, pilot = 0, approved = CASE WHEN sent_at IS NULL THEN NULL ELSE approved END';
/**
 * 보낼 수 없는 서버(변경) — 단계에서 빼고 까닭만 적는다. **상태는 대기 그대로다**: 아무것도 보내지 않았으므로 '닿지 못함' 이 아니고, 까닭이 풀리면 다음 시작이 저절로 넣는다(허용 시간 밖인 서버와 같은 길). 값 = 사유, 회차, 번호.
 *  '닿지 못함' 으로 적던 판은 중앙이 막 켜져 담당을 아직 모르는 몇 분 사이의 시작이 그 법인 전체를 빼, 사람이 모두 골라 '다시 대기로' 돌려야 했다(6차 재현).
 */
const LEFT_SQL = `UPDATE op_targets SET reason = ?, ${OUT_OF_WAVE} WHERE op_id = ? AND key = ?`;

const lightRow = U.lightRow;

/* ── 결과 반영 ──────────────────────────────────────────────────────────── */

/** 로그인 여부를 실제로 알게 된 결과인가 — 맞음 · 거부만(닿지 못함 · 시한 · 후보 없음 · 상한은 아무것도 알려 주지 않는다). */
const learned = (login) => login === 'ok' || login === 'reject';
/**
 * 로그인 정보 종합(조사 기록)에 한 줄 — 서버마다 최근 것 하나.
 *  · 분류 '로그인 안 됨' 은 **이번 결과에서 후보가 거부됐을 때만**이다(v3.141 — 재현: 후보를 하나도 넣지 못한 서버 · 로그인은 됐는데 root 후보만 거부된 서버가 '로그인 안 됨' 이 됐다).
 *  · 로그인 여부를 알려 주지 못한 결과(닿지 못함 등)는 **앞서 알게 된 줄을 덮지 않는다**(v3.141 — 재현: 잠깐 꺼진 서버의 '관리자로 로그인' 기록이 '모름' 으로 지워졌다).
 *    앞의 줄은 그 줄의 시각과 함께 남는다. 앞 줄이 없거나 그 줄도 모름이면 새 줄로 적는다.
 */
async function saveSurvey(db, op, t, sv, reason) {
  if (!sv) return;
  if (!learned(sv.login) && learned(db.get('SELECT login FROM survey WHERE key = ?', t.key)?.login)) return;
  const ref = jparse(t.ref, {});
  const allLocal = sv.accounts.length ? 1 : (sv.skippedAccounts.length ? 0 : null);
  db.run(`INSERT INTO survey (key, ts, corp, kind, name, ip, family, login, account, escalation, cls, is_local, is_dc, is_admin, builtin_admin, accounts, reason, op_id, combo)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
          ON CONFLICT(key) DO UPDATE SET ts=excluded.ts, corp=excluded.corp, kind=excluded.kind, name=excluded.name, ip=excluded.ip, family=excluded.family, login=excluded.login, account=excluded.account,
            escalation=excluded.escalation, cls=excluded.cls, is_local=excluded.is_local, is_dc=excluded.is_dc, is_admin=excluded.is_admin, builtin_admin=excluded.builtin_admin, accounts=excluded.accounts, reason=excluded.reason, op_id=excluded.op_id, combo=excluded.combo`,
    t.key, now(), t.corp, t.kind, t.name, t.ip, sv.family || ref.family || null, sv.login, sv.account || null, sv.escalation, sv.login === 'reject' ? 'no-login' : sv.cls,
    allLocal, sv.isDc == null ? null : (sv.isDc ? 1 : 0), sv.isAdmin == null ? null : (sv.isAdmin ? 1 : 0), sv.builtinAdmin || null,
    JSON.stringify({ isLocal: sv.isLocal, change: sv.accounts, skipped: sv.skippedAccounts, uses: sv.uses, domain: sv.domain, ...(typeof sv.sudoSelf === 'boolean' ? { sudoSelf: sv.sudoSelf } : {}) }), reason || '', op.id, null);
}

/**
 * 19회차(사용자 결정 2026-12-24 ② '후보 불일치 + 메모'): 서버가 비밀번호를 묻지 않고 받아 준 계정(엔진 `unasked` — SSH 로그인 · 'su:<계정>' 은 그 계정으로의 su)의 대상 메모(값 없음 ·
 *   가운뎃점 없음). 사유가 후보 불일치 · acct-held 여도 이 사실이 남는다. 사유가 이미 pw-unasked 면 까닭 글은 사유 라벨에 있다 — 계정 이름만(같은 글을 두 번 보이지 않는다 · 4차 L3).
 */
export const UNASKED_HEAD = '비밀번호를 묻지 않고 받아 줌(';
export const unaskedMemo = (list, reason = '') => `${UNASKED_HEAD}${(Array.isArray(list) ? list : []).slice(0, 5).join(', ')})${reason === 'pw-unasked' ? '' : ' — 그 계정의 값은 확인하지 않았습니다(빈 비밀번호 허용이나 질문 없는 PAM — sshd 와 PAM 설정을 확인하세요)'}`;
/** 사전 점검이 붙이는 메모(묻지 않고 받아 줌 · 장부 갈래)를 뗀다 — 다시 점검할 때 앞 판정의 메모가 남지 않게. 장부 메모의 머리는 acctHold.heldNote 의 글이다(시험이 대조한다). */
export const HELD_MEMO_HEAD = '게스트 계정 장부';
const isResultMemo = (x) => x.startsWith(UNASKED_HEAD) || x.startsWith(HELD_MEMO_HEAD);
/** 이 결과가 대상 메모에 남길 조각(값 없음) — 묻지 않고 받아 준 계정 · (사유가 acct-held 면) 장부 갈래와 풀리는 시각. */
export function resultMemos(res) {
  const out = [];
  if (res?.reason === HELD_REASON || (Array.isArray(res?.accounts) && res.accounts.some((a) => a?.reason === HELD_REASON))) { const hn = heldNote(res?.held); if (hn) out.push(hn); }
  if (Array.isArray(res?.unasked) && res.unasked.length) out.push(unaskedMemo(res.unasked, res.reason));
  return out;
}

/** 올린 뒤 끊겨 지우지 못한 값 파일(chGuest.js `LEFT`) — 다음에 그 VM 에서 도는 첫 명령이 지우고, 그 결과에서 이 메모가 사라진다. */
const LEFT_HEAD = '비밀번호를 담은 임시 파일이 이 VM 에 남았을 수 있음';
export const leftMemo = (kind) => `${LEFT_HEAD}(${/windows$/.test(kind) ? 'C:\\Windows\\Temp\\' : '/tmp/'}portal-pwr-….in — 올린 뒤 끊겨 지우지 못했습니다. 이 VM 을 다음에 점검하거나 바꿀 때 먼저 지웁니다)`;
/** 대상 메모를 그 조각과 나머지로 가른다(순수) — 칸에서 잘려 머리만 남은 것도 그 조각이다(일곱 자부터 — 여섯 자까지는 ‘비밀번호를 묻지 않고 …’ 와 같다). */
const takeLeft = (detail) => { const all = String(detail || '').split(' · ').filter(Boolean); const rest = all.filter((x) => !x.startsWith(LEFT_HEAD) && !(x.length > 6 && LEFT_HEAD.startsWith(x))); return { rest: rest.join(' · '), had: rest.length < all.length }; };
const leftMemoIn = (db, opId, key) => takeLeft(db.get('SELECT detail FROM op_targets WHERE op_id = ? AND key = ?', opId, key)?.detail);
const addLeft = (detail, kind) => { const memo = leftMemo(kind); return [takeLeft(detail).rest.slice(0, 297 - memo.length), memo].filter(Boolean).join(' · '); };
/** 그 VM 에 들어가지 않고 메모를 새로 쓰는 자리 — 앞 메모가 ‘남음’ 을 말했으면 잇는다(파일은 아직 거기 있다 · 8차 재현). */
const keepLeft = (before, text, kind) => (takeLeft(before).had ? addLeft(text, kind) : text);
/**
 * 그 메모를 결과에 맞춘다 — 남았으면 적고, 이번의 첫 명령이 치웠으면 거두고, 모르면(로그인되지 않았다 · 옛 엣지) 있던 것을 둔다. 메모를 다루는 법이 모드마다 달라(점검은 고르고 · 변경은 새로 쓰고 · 재검증은 조각째
 *   바꾼다) 결과를 적은 뒤에 여기서 한 번에 맞춘다. 맨 끝에 두고 그 자리만큼은 비운다(앞의 메모들은 자기 자리를 읽는다 — 칸은 300자다). @param {boolean} had 결과를 적기 전에 있었는가
 *  · 치웠으면 같은 서버의 **다른 회차** 줄에서도 거둔다 — 닫은 회차에는 다시 실행이 없어, 없는 파일이 영영 남았다고 했다(8차 재현).
 */
function putLeftMemo(db, opId, t, had, res) {
  const put = (id, text) => db.run('UPDATE op_targets SET detail = ? WHERE op_id = ? AND key = ?', text || null, id, t.key);
  if (res?.fileLeft === false) { for (const r of db.all('SELECT op_id, detail FROM op_targets WHERE key = ? AND instr(detail, ?) > 0', t.key, LEFT_HEAD.slice(0, 7))) put(r.op_id, takeLeft(r.detail).rest); }
  else if (had || res?.fileLeft === true) put(opId, addLeft(leftMemoIn(db, opId, t.key).rest, t.kind));
}

async function applyPrecheck(op, t, res, { hint = '', memo = '', rootFp = '' } = {}) {
  const db = await pwDb();
  if (res.attempts.length) await L.recordAttempts(op.id, res.attempts.map((a) => ({ key: t.key, ...a })), rootFp && typeof res.survey?.rootCur === 'boolean' ? { root: { key: t.key, fp: rootFp, same: res.survey.rootCur } } : {});
  const sv = res.survey;
  const combo = sv?.login === 'ok' && sv.account && sv.fp ? { a: sv.account, fp: sv.fp, ...(sv.rootFp ? { rfp: sv.rootFp } : {}) } : (op.kind === 'esxi' && res.state === 'pending' ? { a: deviceAccount(op), fp: '' } : null);
  db.tx(() => {
    db.run(`UPDATE op_targets SET pre_state = ?, pre_reason = ?, pre_at = ?, login_account = ?, escalation = ?, accounts = ?, combo = ?, ms = ?, reason = '' WHERE op_id = ? AND key = ?`,   // 지난 시작에서 보내지 않은 까닭(`LEFT_SQL`)도 거둔다 — 이제 이 점검이 말한다(걸렸으면 pre_reason)
      res.state, res.reason || '', now(), sv?.account || (op.kind === 'esxi' ? deviceAccount(op) : null), sv?.escalation || null,
      JSON.stringify(sv?.accounts || []), combo ? JSON.stringify(combo) : null, res.ms, op.id, t.key);
    // '다른 통로에서 이미 변경됨' 메모(값 없음 — `twinHints`): 사전 점검은 대상 메모를 쓰지 않으므로 여기서만 앞에 붙이고, 조건이 풀리면 붙였던 것만 거둔다
    //   앞 점검이 붙인 것(다른 회차가 잡고 있던 사정 · vCenter 권한 · 묻지 않고 받아 줌 · 장부 갈래)은 떼고 이번 것(`memo` · `resultMemos`)을 붙인다 — 풀렸으면 사라지고, 사유가 후보 불일치여도 그 사실이 보인다
    const row = db.get('SELECT detail, hint FROM op_targets WHERE op_id = ? AND key = ?', op.id, t.key);
    if (row) {
      const old = row.hint === TWIN_HINT ? stripTwinHint(row.detail) : String(row.detail || '');
      const rest = isPreMemo(old) ? [] : old.split(' · ').filter((x) => x && !isPreMemo(x) && !isResultMemo(x));   // 회차 이름에 가운뎃점이 들 수 있어 앞의 것은 통째로 가린다
      const text = [hint, memo, ...resultMemos(res), ...rest].filter(Boolean).join(' · ').slice(0, 300);
      if (text !== String(row.detail || '') || !!hint !== (row.hint === TWIN_HINT)) db.run('UPDATE op_targets SET detail = ?, hint = ? WHERE op_id = ? AND key = ?', text || null, hint ? TWIN_HINT : null, op.id, t.key);
    }
    if (res.state === 'pending') dropGone(db, op, t, sv);
  });
  // 점검 기록이 없는 회신(옛 엣지 · 통로 없음)은 시도 기록에서 아는 만큼만 적는다 — 로그인 후보가 실제로 거부됐을 때만 '거부' 다
  const rejected = res.attempts.some((a) => a.result === 'reject' && a.account !== 'su:root');
  await saveSurvey(db, op, t, sv || (res.state !== 'pending' ? { login: res.state === 'mismatch' && rejected ? 'reject' : 'unknown', family: null, account: '', escalation: null, cls: 'unknown', isAdmin: null, isDc: null, builtinAdmin: '', isLocal: {}, uses: {}, accounts: [], skippedAccounts: [], domain: null } : null), res.reason);
}

/** 점검이 '이 서버에서는 바꿀 수 없다' 고 확정한 사유 가운데 사람이 풀어 줄 것이 없는 것(잠긴 계정은 풀면 바꿀 수 있다). */
const GONE_SKIP = new Set(['account-missing', 'directory-account']);
/**
 * 통과한 점검에서 그 서버에 없거나 디렉터리(LDAP · SSSD) 계정이 된 계정의 **보낸 적 없는** 새 값을 거둔다(동기 — 트랜잭션 안).
 *   v3.141(2차 반증 YC-8 재현): 추가 계정 하나가 남은 서버에서 그 계정이 사라지면, 남은 새 값이 그 서버를 '시작할 수 있음' 으로 붙잡은 채 변경은 '새 값 없음' 으로 되풀이됐고 끝낼 길이 없었다.
 *   보냈거나 확인이 필요한 값은 두고(서버에 들어갔을 수 있다), 읽지 못한 계정(unknown-local)도 둔다 — 모름은 '없음' 이 아니다.
 */
function dropGone(db, op, t, sv) {
  const k = (a) => accountKey(/windows$/.test(t.kind) ? 'windows' : '', a);
  const gone = new Set((sv?.skippedAccounts || []).filter((x) => GONE_SKIP.has(x.why)).map((x) => k(x.account)));
  if (gone.size) for (const r of db.all("SELECT account FROM ledger WHERE key = ? AND plan_op = ? AND phase = 'planned'", t.key, op.id)) if (gone.has(k(r.account))) L.dropPlannedSync(db, op.id, t.key, r.account);
}

/**
 * 대상의 계정 목록에 결과를 **합친다**(v3.116 점검 A1 — 재현). 예전에는 결과의 계정 목록으로 통째로 덮어써, 결과에 없는 계정(보냈는데 결과를 모르는 계정 ·
 * 다시 돌릴 때 건너뛴 이미 끝난 계정)이 목록에서 사라졌다 — `makePlan` 이 줄어든 목록만 보고 '전부 검증됨 → 건너뜀' 으로 닫고, 재검증도 그 계정을 보지 않았다.
 *  · 기존 목록(글자 또는 {account, state} 꼴)의 순서 · 항목을 그대로 두고, 결과에 있는 계정만 상태를 바꾼다. 결과에 없고 '보냄' 목록에 있으면 state 'sent'.
 *  · 잠겨 건너뛴 계정은 state 'skipped'. 재검증(`reverifyAccounts`)은 state 'changed' 인 계정만 본다 — 이름만 있는 항목 · 건너뜀 · 보냄은 이 회차가 확인한 값이 아니다.
 *  · 기존 목록에 없던 계정은 뒤에 붙인다. **계정 이름이 목록에서 사라지는 길은 없다**(바꿀 계정을 다시 정하는 것은 사전 점검뿐이다).
 * @param {string|null} prevText op_targets.accounts @param {{accounts?:Array<{account:string, state:string, reason?:string}>, sentAccounts?:string[]}} res
 */
export function mergeAccounts(prevText, res, lockedSkip = [], wanted = []) {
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
  // 이번 접속의 점검이 '바꿀 계정' 이라고 한 것 가운데 목록에 없던 것 — 이름만 붙인다(v3.141 — 재현: 로그인 계정이 달라진 서버는 새 계정이 어디에도 적히지 않아 그 계정의 새 값을 만들 수 없었다)
  for (const a of Array.isArray(wanted) ? wanted : []) put(a);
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
 * 재검증이 볼 서버(op_targets 의 질의 조각) — ‘변경됨’ 서버와, 다른 까닭으로 끝났어도 **이 회차가 바꾼 계정이 남아 있는** 서버(다른 계정이 거부돼 미변경 · 다시 돌리다 닿지 못함 · 제외 · 다시 대기로 돌림).
 *   재현(4차 4A-C): ‘변경됨’ 만 보던 판은 계정 하나만 바뀐 서버를 주기로도 단추로도 다시 확인하지 않았다 — 그 뒤 누가 그 비밀번호를 바꿔도 아무 말이 없었다.
 *   결과를 모르는 서버(변경 보냄 · 검증 대기 · 확인 필요)는 ‘검증’ 이 먼저다. `sent_at` 은 값싼 앞 거르개다 — 보낸 적이 없는 서버에는 이 회차가 바꾼 계정이 없다(갓 만든 2만 대 회차에서 서버마다 이력을 찾지 않는다).
 */
const RECHECK = `(state = 'changed' OR (state NOT IN ('running','sent','verify-pending','check') AND sent_at IS NOT NULL AND ${L.CHANGED_HERE('op_targets')}))`;
/**
 * 재검증에서 이 서버의 어느 계정으로 들어가 볼지(동기). ‘변경됨’ 서버는 이 회차가 바꾼 계정 + 포탈에 적지 못한 계정(redo — 저장하는 순간 꺼져 이름만 남은 계정과, 엣지가 ‘다르다’ · ‘못 읽었다’ 고 해 다시 물어야 하는 계정 포함),
 * 그 밖의 서버는 redo 가 있으면 그 계정만, 없으면 이 회차가 바꾼 값이 남아 있는 계정(`RECHECK` — 거부된 값은 다시 보내지 않는다). ‘확인 필요’ 서버는 redo 가 있을 때만 여기 온다(나머지는 ‘검증’ 의 일이다).
 * 목록에 상태가 없으면(이름만 — 결과를 적기 전에 꺼짐 · 옛 회차) 이 회차가 확정한 계정으로 좁힌다 — 좁히지 않으면 이 회차가 바꾸지 않은 계정에 앞 회차의 값으로 로그인했다(재현).
 */
function reverifyOf(db, op, t, redo = new Set()) {
  if (t.state !== 'changed' && t._re !== true) return redo.size ? [...redo] : L.changedHere(db, op.id, t.key);   // `_re` = 재검증에서 거부돼 ‘확인 필요’ 가 된 서버를 사람이 다시 본다 — 볼 계정은 재검증과 같다
  const named = reverifyAccounts(t.accounts); if (jparse(t.accounts, []).some?.((a) => a?.state)) return [...new Set([...named, ...redo])];
  const mine = new Set(db.all("SELECT DISTINCT account FROM ledger_hist WHERE key = ? AND op_id = ? AND event = 'verified'", t.key, op.id).map((r) => r.account));
  return [...new Set([...(mine.size ? named.filter((a) => mine.has(a)) : named), ...redo])];
}

/** 관리자를 거쳐 바꾸는 통로인가(ESXi — vCenter 의 계정 관리자). */
const byManager = (op, t) => op.kind === 'esxi' || t.channel === 'esxi';
/** 로그인 계정으로 들어가야 다른 계정을 확인할 수 있는 통로인가 — Linux(해시 대조 · su)와 WinRM. 그 밖(Windows 게스트 · iDRAC · ESXi)은 계정마다 따로 인증한다. */
const goesVia = (op, t, family) => !byManager(op, t) && (family === 'linux' || t.channel === 'winrm');

/** 서버를 바꾸기 전에 멈춘 이유(값 없음) — 바꾼 비밀번호를 포탈의 저장 계정에 적을 수 없다. */
const storeRefusedText = (no) => `${no.label} ${no.n}대의 바꾼 비밀번호를 포탈에 저장할 수 없어 바꾸지 않았습니다: ${no.reason} 저장하지 않고 바꾸려면 일괄 변경 설정에서 ‘포탈에 저장된 수집 계정 값도 함께 갱신’ 을 끄고 회차를 새로 만드세요.`;

/** 이 회차가 서버마다 바꿀(보낸) 계정 — 대상 수만큼 조회하지 않는다. keys = 그 서버들만(도는 묶음 — 묶음마다 회차 전체의 예정 값을 읽지 않는다: 2만 대면 묶음 수만큼 2만 줄이었다). */
function plannedOf(db, opId, keys = null) {
  const rows = keys ? db.all('SELECT key, account FROM ledger WHERE key IN (SELECT value FROM json_each(?)) AND plan_op = ? AND plan IS NOT NULL', JSON.stringify(keys), opId) : db.all('SELECT key, account FROM ledger WHERE plan_op = ? AND plan IS NOT NULL', opId);
  const m = new Map(); for (const r of rows) { if (!m.has(r.key)) m.set(r.key, []); m.get(r.key).push(r.account); }
  return (key) => m.get(key) || [];
}

/** 저장 계정 갱신 결과 → 대상 메모 조각(값 없음). 변경 직후 · 뒤늦은 검증이 같은 문구를 쓴다. 저장하지 못한 것은 적지 않는다 — 화면이 볼 때마다 지금 상태로 판정한다(unsaved.js). */
function syncNotes(s) {
  const notes = [];
  for (const u of new Set(s?.updated || [])) notes.push(u === 'gpu-guest-edge' ? '엣지 배포 사본 갱신 예약(gpu-guest-edge)' : `저장 계정 갱신(${u})`);
  for (const x of new Set((s?.skipped || []).map((k) => `저장 계정 갱신 안 함(${k.where} — ${k.reason})`))) notes.push(x);
  return notes;
}

/** 대상 메모에서 저장 계정 갱신 조각(syncNotes 가 만든 것)과 그 저장소 이름. */
const SYNC_NOTE = /^(?:저장 계정 갱신(?: 실패| 안 함)?|엣지 배포 사본 갱신 예약)\(([a-z-]{1,40})/;
const storeOfNote = (x) => SYNC_NOTE.exec(x)?.[1] || '';
/** 앞서 적힌 조각들에서, 새로 적을 저장 계정 조각과 같은 저장소의 것을 뺀다(고쳐진 '갱신 안 함' 이 남지 않게). */
const dropSync = (list, fresh) => { const at = new Set(fresh.map(storeOfNote).filter(Boolean)); return list.filter((x) => !at.has(storeOfNote(x))); };
/**
 * 원장에 확정하고, 저장 계정에 적을 것을 이 묶음의 목록(`due`)에 넣는다. 적는 것은 묶음 끝에서 **한 번**이다(`syncBatch` — 등록부는 파일 하나라 대상마다 쓰면 묶음 하나가 파일을 열 번 다시 봉인했다).
 * 확정하는 문장이 지금 포탈에 있는 값의 지문을 함께 적으므로(`seen`) 묶음 도중에 꺼져도 ‘아직 적지 못함’ 이 남고(재검증이 다시 저장한다), 적은 것을 확인하면 그렇게 적는다.
 */
async function commitAndStore(op, t, account, { oldValue, sentValue, run = null, due = [], loginNo = 0 } = {}) {
  const row = lightRow(t, await movedVms()); const sync = op.cfg.settings.credSync !== false;
  let was = oldValue ?? null; if (sync && was == null && (String(t.key).startsWith('vm:') || t.channel === 'winrm')) { const c = await L.currentValue(t.key, account); if (c.ok) was = c.value; }   // 바꾸기 전의 값 — 주소만 같은 등록 항목이 같은 서버인지 가린다(storeEntry.js unsureOf)
  if (oldValue == null && !(was != null && await L.fingerprint(was) === passedFp(t.combo, account))) row.unproved = true;   // 그 값을 이번에 로그인으로 확인하지 못했다(sudo 로 바꾼 root) — 원장의 값은 낡았을 수 있어 ‘다른 값이니 다른 서버다’ 의 근거가 되지 못한다
  if (sync) row.had = await U.carried(row, account, run?.view());   // 앞 회차가 적지 못한 채 남긴 자리와 일부러 둔 자리 — 확정하면 그 표지가 밀려난다
  const seen = sync ? await U.seenBefore(row, account, run?.view(), was) : null;
  const others = await U.othersAt(row, account, run?.view());   // 저장 계정 갱신을 끈 회차에도 적는다 — 그런 회차는 저장하지 못한 서버를 세지 않아(unsavedOf) 지금이 볼 수 있는 유일한 때다. 다음에 갱신을 켠 회차가 그 VM 의 줄을 덮었다(재현 — 배포판에도)
  const c = await L.commitVerified(op.id, op.campaign, t.key, account, { oldValue, sentValue, seen, others, method: op.cfg.method, twin: hintOf(t.key, t.name, jparse(t.ref, {})) });
  const nv = c.ok && (sync || loginNo > 0) ? await L.currentValue(t.key, account) : { ok: false };
  if (nv.ok) due.push({ key: t.key, row, account, value: nv.value, seen, was, sync, loginNo });
  return c;
}
/**
 * 묶음에서 확정한 새 값을 저장 계정에 한 번에 적고 결과를 대상 메모에 남긴다(등록부마다 한 번만 쓴다 — `credsync.syncStoredMany`).
 * 적지 못한 서버가 생기면 이번 실행에 표시한다(다음 묶음의 장비를 더 바꾸지 않게 — execute). 그 사실은 메모에 적지 않는다: 화면이 볼 때마다 지금 상태로 판정한다(unsaved.js).
 */
async function syncBatch(op, db, due, run = null) {
  const list = due.filter((d) => d.sync); if (list.length) await storeBatch(op, db, list, run);
  // 이 서버의 비밀번호를 방금 바꿨고 그 값으로 로그인됐다 — 그것이 공통 비밀번호면 ‘거부한 서버’ 기록은 지난 일이다(credsync.js). 저장을 마친 뒤에 부른다. 엣지가 확인한 결과에는 번호가 없다 — 그 엣지가 스스로 지운다.
  //   **재검증은 부르지 않는다**: 바꾼 것이 아니어서, 다른 길로만 통하는 서버를 되풀이해 풀고 다시 거부당한다(재현)
  for (const d of due) await rejoinShared(d.row, d.account, async () => d.value, { loginNo: d.loginNo });
}
async function storeBatch(op, db, due, run) {
  let rs;
  try { rs = await syncStoredMany(due.map(({ row, account, value, was }) => ({ row, account, value, was })), { opId: op.id, split: splitOn(op) }); }
  catch (e) { console.warn(`[pwrotate] 저장 계정 갱신 실패: ${String(e?.code || e?.name || 'error').slice(0, 60)}`); rs = due.map(() => ({ updated: [], skipped: [], failed: [{ where: 'internal' }] })); }
  const byKey = new Map(); const stored = []; const late = U.sharedView(splitOn(op));
  for (const [i, d] of due.entries()) {
    const s = rs[i]; const n = syncNotes(s); if (n.length) byKey.set(d.key, [...(byKey.get(d.key) || []), ...n]);
    if (s.failed.length) {
      if (run) run.unsaved = true;
      // 확정할 때 견준 사본은 잠깐 오래된 것일 수 있다 — 그 사이 사람이 바꾼 값이면 지문이 남지 않아 ‘다시 저장’ 이 아니라 ‘직접 확인’ 이 됐다(재현). 실패한 서버만 지금 값을 다시 본다
      if (d.seen) await L.addSeen(op.id, d.key, d.account, d.seen, await U.seenBefore(d.row, d.account, late(), d.was));
    } else if (d.seen && !s.updated.some((u) => u.startsWith('gpu-guest'))) stored.push({ key: d.key, account: d.account, mark: L.seenMark(op.id, d.seen), half: d.row.late });   // 게스트 설정은 모아서 쓴다 — 쓴 것은 실행이 끝날 때 확인한다(background)
  }
  await L.markStored(op.id, stored);
  for (const [key, notes] of byKey) {
    const cur = db.get('SELECT detail FROM op_targets WHERE op_id = ? AND key = ?', op.id, key)?.detail || '';
    const had = cur ? cur.split(' · ') : []; const kept = dropSync(had.filter((x) => x !== SPLIT_NOTE), notes);
    const next = [...new Set([...kept, ...notes, ...(had.includes(SPLIT_NOTE) ? [SPLIT_NOTE] : [])])].join(' · ').slice(0, 300);   // 저장했다는 말 바로 뒤에 무엇을 저장했는지(이 서버만의 비밀번호)
    if (next !== cur) db.run('UPDATE op_targets SET detail = ? WHERE op_id = ? AND key = ?', next, op.id, key);
  }
}

/** 정책이 거절한 값을 이 회차에서 새로 만들 수 없을 때의 안내(고정 문구 — 값 없음). */
const POLICY_SAME_MEMO = '이 회차의 방식은 다시 만들어도 같은 값입니다 — 서버의 비밀번호 정책을 고친 뒤 다시 대기로 돌리거나, 이 회차를 닫은 뒤 이 서버를 무작위 방식의 새 회차로 바꾸세요';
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

async function applyChange(op, t, input, res, { memo = '', hint = '', due = [], at = now(), run = null, split = null }) {
  const db = await pwDb();
  if (res.attempts.length) {
    await L.recordAttempts(op.id, res.attempts.map((a) => ({ key: t.key, ...a })));
    // 지금 들어간 값이 서버의 값이다 — 원장의 현재 값을 맞춘 뒤에 계정마다의 결과를 적는다. 방금 넣은 **새 값**의 확인은 빼고 본다(그것은 아래의 `commitVerified` 가 적는다 — 먼저 적으면 이전 값이 사라진다)
    await L.noteLogin(op.id, t.key, res.attempts.filter((a) => a.fp !== input.planFps?.[sameAcct(a.account)]), input._fpValue);
  }
  // 변경 직후 확인에서 **거부된 새 값**도 시도 기록에 남긴다(v3.141 — 재현 `pwrotateHunt3123d`): 새 엔진은 시도 줄에 싣는다. 옛 판본 엣지의 결과에는 없으므로 '확인 필요' · '되돌림' 에서 읽는다
  //   (그 계정으로 새 값을 넣어 거부됐다는 뜻이다 · 인증에 넣지 않고 판정한 `noAuth` 는 아니다).
  const missed = res.attemptsAll === true ? [] : res.accounts.filter((a) => a.noAuth !== true && (a.state === 'check' || a.state === 'reverted') && typeof input.plan?.[a.account] === 'string');
  if (missed.length) await L.recordAttempts(op.id, await Promise.all(missed.map(async (a) => ({ key: t.key, account: a.account, fp: await L.fingerprint(input.plan[a.account]), result: 'reject' }))));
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
        const c = await commitAndStore(op, t, a.account, { oldValue, sentValue: input.plan?.[a.account] ?? null, run, due, loginNo: a.loginNo });
        if (!c.ok) { notes.push(`${a.account}: 원장 반영 실패`); continue; }
        if (c.prevIssue) notes.push(`${a.account}: ${L.OLD_ISSUE_TEXT[c.prevIssue]}${c.prevIssue === 'seal-failed' && c.hasPrevious ? ' — 원장의 직전 현재 값이 이전 값으로 남았습니다' : ''}`);
      } else if (a.state === 'check' || a.state === 'verify-pending') {
        const m = await L.markCheck(op.id, t.key, a.account, a.state === 'check' ? { oldValue } : { oldValue, event: 'verify-pending' });
        if (m && m.prevIssue) notes.push(`${a.account}: ${L.OLD_ISSUE_TEXT[m.prevIssue]}`);
      }
      else if (a.state === 'reverted') { await L.unmarkSent(op.id, t.key, a.account); await L.dropPlan(op.id, t.key, a.account, 'reverted'); }
      else await L.unmarkSent(op.id, t.key, a.account);                         // failed · pending — 바뀌지 않음
    }
    // 결과를 모르는 회신: 밝힌 '보낸 계정' 만 보냄으로 남기고 나머지는 거둔다. 밝히지 않았거나 믿을 수 없는 회신(`keepSent` — outcome.js)이면 **아무 표시도 거두지 않는다**.
    //   이 노드에서 돈 묶음은 계정을 보낼 때마다 표시했으므로(원장이 곧 사실이다) 거두지 않아도 보내지 않은 계정이 '보냄' 이 되지 않는다.
    const keep = res.state === 'sent' ? (res.keepSent ? null : new Set(res.sentAccounts)) : new Set();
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
  if (op.cfg.method !== 'random' && res.accounts.some((a) => a.state === 'failed' && a.reason === 'policy-reject')) notes.push(POLICY_SAME_MEMO);
  // 17회차 P-1: 게스트 계정 장부가 막아 로그인을 보내지 않은 서버 — 사유(acct-held)에 더해 갈래 · 풀리는 시각을 메모로(고정 문구 · 값 없음 — 엣지 결과도 정제된 갈래로 중앙이 만든다)
  //   19회차(사용자 결정 ②): 서버가 비밀번호를 묻지 않고 받아 준 계정(엔진 unasked)도 앞에 — 사유가 후보 불일치 · acct-held 여도 그 사실이 남는다(resultMemos 하나 — 사전 점검과 같은 글)
  notes.unshift(...resultMemos(res));
  if (split?.has(t.key) && touchedBy(db, op.id, t.key, split.get(t.key))) notes.push(SPLIT_NOTE);
  if (memo) notes.unshift(memo);
  if (hint) notes.unshift(hint);   // '다른 통로에서 이미 변경됨'(메모만 — 상태 · 사유 · 원장은 그대로). 결과를 적을 때마다 표지를 새로 쓴다(조건이 풀렸으면 거둔다)
  // 엣지 묶음은 시작하는 순간 전 대상에 '보낸 시각' 을 적는다 — 변경 명령까지 가지 않은 서버는 되돌린다(승인 없이 바꾼 서버의 수 · 취소 창의 대수가 이 칸을 센다)
  if (untouched) db.run('UPDATE op_targets SET sent_at = ? WHERE op_id = ? AND key = ?', t.sent_at ?? null, op.id, t.key);
  db.run('UPDATE op_targets SET state = ?, reason = ?, detail = ?, accounts = ?, done_at = ?, ms = ?, hint = ? WHERE op_id = ? AND key = ?',
    res.state, res.reason || '', notes.join(' · ').slice(0, 300), JSON.stringify(mergeAccounts(t.accounts, res, lockedSkip, res.survey?.accounts)), at, res.ms, hint ? TWIN_HINT : null, op.id, t.key);
  if (res.survey) await saveSurvey(db, op, t, res.survey, res.reason);
}

/* ── 재검증 메모(v3.141) ────────────────────────────────────────────────── */
// 대상 메모는 ' · ' 로 이어진 조각들이다 — 재검증 조각 안에는 ' · ' 를 넣지 않는다(아래에서 조각째 바꾼다).
const PASSED_HEAD = '재검증 통과'; const REVERIFY_PASS = `${PASSED_HEAD} `;
/** ‘변경됨’ 이 아닌 서버(일부 계정만 바뀜 · 확인 필요)의 통과 메모 — 어느 계정이 통했는지 밝힌다(이름 없이 ‘통과’ 라고 하면 서버 전체가 확인된 것처럼 읽힌다). */
const passedMemo = (list) => `${PASSED_HEAD}(${list.slice(0, 5).join(', ')}) ${stampZ()}`;
const REVERIFY_MISS = '재검증하지 못함(';
const REJECT_HEAD = '재검증에서 원장 값이 거부됨';
const REVERIFY_REJECT = `${REJECT_HEAD} — 변경 뒤 값이 다시 바뀌었거나 서버의 로그인 방식 설정이 바뀌었을 수 있습니다`;
/** 재검증이 거부된 대상의 메모(고정 문구 · 값 없음) — 포탈에 바꾼 값이 저장돼 있지 않던 계정. */
const LOST_HEAD = '거부될 때 포탈에는 바꾼 값이 저장돼 있지 않았습니다';
export const LOST_MEMO = (list) => `${LOST_HEAD}(${list}) — 포탈의 비밀번호가 맞는지 확인하세요`;
/** 거부됐을 때의 글(앞 판의 문구도) — 볼 계정이 모두 통했을 때만 거둔다(`applyReverify`). */
const isReject = (x) => x.startsWith(REJECT_HEAD);
/** 재검증이 남긴 조각 — 다음 재검증이 거둔다. */
const isReverifyNote = (x) => x.startsWith('재검증 ') || x.startsWith(REVERIFY_MISS);
/** 재검증이 확인하지 못한 계정의 메모(고정 문구 — 값 없음). ‘재검증 ’ 으로 시작한다: 다음 재검증이 앞 메모를 거둔다. 문구 안에 가운뎃점(메모를 나누는 글자)을 쓰지 않는다. */
export const REVERIFY_LEFT = Object.freeze({
  moved: (a) => `재검증 안 함(${a}) — 같은 서버의 다른 등록이나 통로에서 다른 비밀번호가 확인돼 이 회차가 아는 값은 옛 값입니다`,
  known: (a) => `재검증 안 함(${a}) — 앞서 거부됐거나 확인되지 않은 값이라 주기 재검증이 보내지 않았습니다(‘재검증’ 을 누르면 보냅니다)`,
  foreign: (a) => `재검증 안 함(${a}) — 원장의 현재 값이 다른 서버의 것으로 보입니다(이 번호의 등록 주소가 바뀐 적이 있음)`,
  unopened: (a) => `재검증 안 함(${a}) — 원장의 값을 열지 못했습니다`,
  via: (a) => `재검증 확인 안 됨(${a}) — 로그인할 계정이나 앞 계정에서 멈춰 보내지 않았습니다`,
  novia: (a) => `재검증 확인 안 됨(${a}) — 거쳐 들어갈 로그인 계정의 비밀번호를 몰라 보내지 않았습니다`,
  'other-vcenter': (a) => `재검증 확인 안 됨(${a}) — 접속한 vCenter 가 회차를 만들 때와 달라 보내지 않았습니다`,
  'target-gone': (a) => `재검증 확인 안 됨(${a}) — vCenter 에 이 VM 이나 호스트가 없어 보내지 않았습니다`,
  net: (a) => `재검증 확인 안 됨(${a}) — 비밀번호를 보내기 전에 멈췄습니다(연결 실패, 호스트 키나 인증서 미승인, vCenter 나 호스트의 응답 없음, VM 꺼짐이나 작업 중 가운데 하나)`,
  nopw: (a) => `재검증 확인 안 됨(${a}) — ${REASONS['no-password-login'].replaceAll(' · ', ', ')}`,   // 점검의 사유와 같은 글이다 — 잠긴 계정에 묻지 않고 거부하는 서버도 이 답인데 sshd 설정만 보라고 했다
  more: (a) => `재검증 확인 안 됨(${a}) — 서버가 비밀번호 말고 다른 인증도 요구해 들어가지 못했습니다(2단계 인증)`,
  unasked: (a) => `재검증 확인 안 됨(${a}) — 서버가 비밀번호를 묻지 않고 로그인이나 su 를 받아 줘 값을 확인할 수 없었습니다(빈 비밀번호 허용이나 질문 없는 PAM — sshd 와 PAM 설정을 확인하세요)`,
  late: (a) => `재검증 확인 안 됨(${a}) — 답을 받지 못했습니다(시한 초과이거나 연결이 끊김, 주기 재검증은 이 값을 다시 보내지 않습니다)`,
  silent: (a) => `재검증 확인 안 됨(${a}) — 법인 엣지가 결과를 알리지 않았습니다(주기 재검증은 이 값을 다시 보내지 않습니다)`,
  unproven: (a) => `재검증 확인 안 됨(${a}) — 거부됐거나 그 계정의 로그인이 막혀 있을 수 있습니다(주기 재검증은 이 값을 다시 보내지 않습니다)`,
  // 17회차 P-1(병합 — v3.130 의 재검증 메모 표에 옮김): 게스트 계정 장부가 막아 재검증 로그인을 보내지 않았다 — 상태는 그대로(통과도 거부도 아니다) · 메모만. 갈래 · 풀리는 시각은 heldNote(값 없음)
  held: (a, res) => `재검증 보류 ${new Date().toISOString().slice(0, 16)}Z — ${heldNote(res?.held) || REASONS[HELD_REASON]} — 계정 ${a}`,
});
for (const r of WRONG_SERVER) if (!Object.hasOwn(REVERIFY_LEFT, r)) throw new Error(`pwrotate: ${r} 재검증 문구가 등재되지 않았습니다`);
/**
 * 거부된 계정(표지 `ledger_stale` 에서 읽는다) — **지난 일만** 적는다(칸이 300자라 길게 쓰면 다른 메모가 잘린다). ‘거부된 값은 다시 보내지 않는다’ 고 **앞일을 단정하지 말 것**: 나가는지는 통로 · 로그인할 계정인지 ·
 *   누가 눌렀는지에 따라 다르고, 그 조건을 여기서 다시 셈하던 판은 회차마다 다른 경우에 틀린 말을 했다(재현 셋 — 게스트 Windows · 주기 재검증 · 로그인할 계정). ‘그 뒤로 확인되지 않음’ · ‘마지막 거부’ 도 적지 않는다 — 다른 회차가 그 값으로 통하거나 거부돼도 이 글은 고쳐지지 않는다(재현).
 */
export const REVERIFY_REFUSED = (list, ts) => `재검증 거부(${list}) — 바꾼 비밀번호로 로그인되지 않았습니다(${new Date(ts).toISOString().slice(0, 16)}Z). 장비의 비밀번호를 확인하세요`;
/**
 * 대상 메모의 재검증 조각을 새 것으로 바꾼다(순수) — 맨 앞에 **하나만** 둔다(거부됐을 때의 글이 있으면 그 뒤에). 앞서 남은 다른 메모(저장 계정 갱신 · 잠긴 계정 · 이전 값 기록 문제)는 그대로다.
 * 예전에는 재검증이 메모를 통째로 덮어써, 하루 뒤 자동 재검증이 돌면 '저장 계정 갱신 실패' 같은 사람이 봐야 할 메모가 사라졌다(재현 `pwrotateHunt3123a` M3).
 */
export function withReverifyNote(detail, note) {
  const rest = String(detail ?? '').split(' · ').filter((x) => x && !isReverifyNote(x) && !(isReject(x) && isReject(note)));
  return (isReject(rest[0] || '') ? [rest[0], note, ...rest.slice(1)] : [note, ...rest]).join(' · ').slice(0, 300);
}
const stampZ = () => `${new Date().toISOString().slice(0, 16)}Z`;   // 화면(`PwRun.TargetMemo`)이 브라우저 현지 시각으로 바꿔 보인다
/** **서버 단위** 까닭(번호가 다른 서버로 바뀜 · 다른 회차가 바꾸는 중 · 결과를 받지 못함 …)을 대상 행에 적는다 — 계정마다의 까닭은 `REVERIFY_LEFT` 다. 상태는 건드리지 않는다. */
function putReverifyNote(db, opId, key, note) {
  const cur = db.get('SELECT detail FROM op_targets WHERE op_id = ? AND key = ?', opId, key);
  if (cur) db.run('UPDATE op_targets SET detail = ? WHERE op_id = ? AND key = ?', withReverifyNote(cur.detail, note), opId, key);
}

/** 검증에서 새로 알아낸 'sudo 는 이 계정의 값으로 열리는가' 를 조사 기록에 고쳐 적는다(동기) — 다음 점검 · 검증이 같은 것을 다시 묻지 않게(묻기만 해도 root 의 실패가 쌓이는 서버가 있다). */
function noteSudoSelf(db, key, account, sudoSelf) {
  const row = db.get("SELECT accounts FROM survey WHERE key = ? AND login = 'ok' AND account = ?", key, account);
  if (row) db.run('UPDATE survey SET accounts = ? WHERE key = ?', JSON.stringify({ ...jparse(row.accounts, {}), sudoSelf }), key);
}
/** 결과에서 ‘이 계정의 값은 보내지 않았다’ 를 읽는다 — 돈 쪽이 알린 목록 그대로. 그 목록을 모르는 옛 엣지만 로그인 결과로 짐작한다. */
const unsentIn = (res) => { const l = new Map((Array.isArray(res?.accounts) ? res.accounts : []).map((a) => [a?.account, a?.login])); return Array.isArray(res?.unsent) ? (a) => res.unsent.includes(a) : (a) => l.get(a) === 'unreachable' || l.get(a) === 'hostkey'; };
/** 결과에서 로그인이 통한 계정들. */
const passedIn = (res) => new Set((Array.isArray(res?.accounts) ? res.accounts : []).filter((a) => typeof a?.account === 'string' && a.state === 'changed').map((a) => a.account));
/**
 * 재검증 묶음에서 포탈에 적지 못한 계정만, 로그인이 통했을 때만 다시 저장한다 — 전 대상을 원장 값으로 맞추지 않는다(unsaved.js 머리말의 재현 둘). 등록부마다 **묶음에 한 번** 쓴다(대상마다 저장하던 판은 저장하지 못한 서버 수만큼 등록부를 통째로 다시 썼다).
 *   던져도 묶음의 결과는 적는다 — 저장하지 못한 채라는 사실은 화면이 볼 때마다 판정한다.
 * @returns {Promise<Map<string, string[]>>} 대상 번호 → 메모 조각
 */
async function saveAgainIn(op, list, run) {
  const rows = op.cfg.settings.credSync === false ? [] : list.map(({ t, res }) => ({ t, ok: passedIn(res) })).filter((x) => x.ok.size);
  try { return rows.length ? await U.saveAgain(op, rows, run?.view()) : new Map(); } catch (e) { console.warn(`[pwrotate] 저장 계정 갱신 실패: ${String(e?.code || e?.name || 'error').slice(0, 60)}`); return new Map(); }
}
/** 재검증할 계정 가운데 통과도 거부도 아닌 것 — 까닭 → 계정들(`REVERIFY_LEFT` 의 이름). res = null 이면 이 서버의 결과가 없다(보낼 것이 없었거나 엣지가 회신하지 않았다). */
function reverifyLeft(input, res) {
  const out = new Map(); const add = (why, a) => { if (!out.has(why)) out.set(why, []); out.get(why).push(a); };
  for (const a of input?._moved || []) add('moved', a);
  for (const a of input?._skip || []) add('known', a);
  for (const a of input?._foreign || []) add('foreign', a);
  for (const a of input?._unopened || []) add('unopened', a);
  const got = new Map((Array.isArray(res?.accounts) ? res.accounts : []).map((a) => [a?.account, a])); const unsent = unsentIn(res);
  const all = [...(input?.verify || []).map((v) => v.account), ...(input?.via ? [input.via.account] : [])];
  for (const v of input?.verify || []) {
    const a = got.get(v.account);
    if (a?.state === 'changed' || a?.state === 'check') continue;
    if (WRONG_SERVER.has(res?.reason)) add(res.reason, v.account);   // 값의 문제가 아니다 — 회차의 그 서버가 아니어서 아무 값도 보내지 않았다
    else if (input._hold?.has(v.account)) add(input._noVia ? 'novia' : 'via', v.account);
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
 *  · 통과라고 적는 것은 볼 계정을 **모두** 확인했을 때뿐이다. 거부 때도 통과 때도 재검증과 상관없는 메모(잠긴 계정 · 이전 값 기록 …)는 지키고 재검증의 글만 바꾼다.
 *  · 사람이 ‘검증’ 으로 다시 본 ‘확인 필요’ 서버(`t._re` — 재검증에서 거부됐던 서버)도 이 길이다: 통하면 ‘변경됨’ 으로 돌아온다.
 */
async function applyReverify(op, t, res, { again = [], lost = null, att = [], auto = false, seen = null } = {}, input = null) {
  const db = await pwDb(); const accounts = (Array.isArray(res?.accounts) ? res.accounts : []).filter((a) => typeof a?.account === 'string');
  seen?.add(t.key);
  // 결론이 난 서버 — 주기 재검증은 결론이 나지 않은 서버만 다시 본다(`reverifyOpen`). 자동으로 돈 재검증이 **서버에 무엇이든 넣었으면** 결론이 없어도 끝난 것이다(자동 재시도 금지 — XA-10 재현: 두 단계 인증 서버에
  //   맞는 값을 다섯 번 넣어 계정을 잠갔다). 볼 값이 모두 '자동으로는 다시 보내지 않는 값' 인 서버도 끝난 것이다(다음에 봐도 같다). 사람이 누르는 재검증은 언제든 된다
  const sent = auto && !!res && (res.attemptsAll === true ? res.attempts.length > 0 : !!res.via || accounts.some((a) => a.login === 'ok' || a.login === 'reject' || UNANSWERED_LOGIN.has(a.login)));
  const barred = auto && !!input && !(input.verify || []).some((v) => !input._hold?.has(v.account)) && !input._unopened?.length && (input._skip?.length > 0 || input._foreign?.length > 0 || input.viaRejected === true);
  const ended = sent || barred || res?.state === 'check' || res?.state === 'changed';
  // 상태 · 메모 · '끝남'(re_at)은 거부 표지와 시도 기록을 남긴 **뒤에 한 번에** 적는다(이 함수의 끝) — '끝남' 을 먼저 적던 판은 그 사이에 꺼지면 거부가 어디에도 남지 않은 채 그 서버를 다시 보지 않았다(6차 재현)
  const was = db.get('SELECT state, reason, detail FROM op_targets WHERE op_id = ? AND key = ?', op.id, t.key); let row = was;
  if (res?.state === 'check' && was?.state === 'changed') row = { state: 'check', reason: 'verify-reject', detail: withReverifyNote(was.detail, REVERIFY_REJECT) };
  else if (res?.state === 'changed' && t._re === true && was?.state === 'check') row = { ...was, state: 'changed', reason: '' };   // 원장의 값이 다시 통한다 — 확인이 끝났다
  const ok = passedIn(res);   // again = 이 묶음이 저장 계정에 다시 적은 자리의 메모(`saveAgainIn`)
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
  if (!(row?.state === 'check' && String(row.detail || '').includes(REJECT_HEAD))) {
    const now2 = new Set(accounts.filter((a) => a.state === 'check').map((a) => a.account));
    const refused = (await L.staleIn(op.id, t.key, now2)).filter((r) => row?.state !== 'changed' || now2.has(r.account));
    if (refused.length) memos.unshift(REVERIFY_REFUSED(refused.slice(0, 5).map((r) => r.account).join(', '), Math.max(...refused.map((r) => r.ts))));
  }
  // 이름 없는 통과 표시는 ‘변경됨’ 서버에만 — 일부 계정만 바뀐 서버는 통한 계정의 이름을 함께 적는다(적지 않으면 재검증을 눌러도 화면에 아무 일이 없었다). 새로 안 것을 앞에 둔다(칸이 300자다)
  //   앞 재검증의 메모는 언제나 거둔다 — 새로 할 말이 없을 때 그냥 두던 판은 로그인이 통한 뒤에도 ‘보내지 않았습니다’ 가 남았다(재현)
  //   앞서 거부됐을 때의 글은 이 회차가 바꾼 계정이 **이번에 모두** 통했을 때만 거둔다 — ‘거부 표지가 없다’ 로 가르면 앞 계정에서 멈춰 보내지도 못한 계정이 확인된 것처럼 조용해진다(재현)
  //   경유로 통한 계정도 통한 것이다(재검증의 경유는 원장의 지금 값뿐이다 — 후보를 읽지 않는다) — 거부 표지가 있는 계정은 재검증 목록에서 빠지고 경유로만 나가므로, 빼고 세면 모두 통해도 글이 영영 남았다(재현)
  //   바꾼 순간의 ‘같은 서버인지 몰라 적지 않았습니다 … 직접 넣으세요’ 도 그때 거둔다 — 지금도 그런지는 볼 때마다 판정이 말한다(unsaved.js). 두던 판은 안내대로 넣고 재검증해도 그 말이 남았다(8차 재현)
  const allOk = row?.state === 'changed' && res?.state === 'changed' && !memos.length;
  const passed = new Set([...ok, ...(input?.via && res?.via?.login === 'ok' && res.via.account === input.via.account ? [input.via.account] : [])]);
  const mine = ok.size && !allOk ? await L.changedIn(op.id, t.key) : []; const over = allOk || (mine.length > 0 && row?.state !== 'check' && mine.every((a) => passed.has(a)));
  const rest = dropSync(U.withNotes(row?.detail).split(' · ').filter((x) => x && !isReverifyNote(x) && !(over && (isReject(x) || x.startsWith(LOST_HEAD) || U.isHeldNote(x)))), again);
  const part = !allOk && ok.size > 0 && row?.state !== 'changed';
  const fresh = [...(allOk ? [...again, `${REVERIFY_PASS}${stampZ()}`] : [...memos, ...again, ...(part ? [passedMemo([...ok])] : [])])].filter(Boolean);
  const text = [...new Set(isReject(rest[0] || '') ? [rest[0], ...fresh, ...rest.slice(1)] : [...fresh, ...rest])].join(' · ').slice(0, 300);
  if (was) db.tx(() => {
    if (row !== was) db.run('UPDATE op_targets SET state = ?, reason = ? WHERE op_id = ? AND key = ? AND state = ?', row.state, row.reason, op.id, t.key, was.state);
    if (text !== (was.detail || '')) db.run('UPDATE op_targets SET detail = ? WHERE op_id = ? AND key = ?', text, op.id, t.key);
    if (ended) db.run('UPDATE op_targets SET re_at = ? WHERE op_id = ? AND key = ?', now(), op.id, t.key);
  });
}

/** 재검증이 이 서버에 보내려는 (계정, 지문) — 보내기 직전에 적는다(ledger.noteReverifySent). */
const reverifyRows = (input, verify) => [...verify.map((v) => ({ key: input.key, account: v.account, fp: input._fps[v.account] })), ...(input.via && input._viaFp ? [{ key: input.key, account: input.via.account, fp: input._viaFp }] : [])];
/**
 * 결과를 보고 그 줄을 지운다 — 통과한 값 · 보내지 않은 값만. 거부 · 모름 · 답 없음은 남는다(주기 재검증이 다시 보내지 않는다).
 *   두 단계 인증에 막힌 값도 남긴다: 서버가 그 값을 받아들였다고 밝힌 때는 엔진이 '맞음' 으로 답한다(engine.js authOf) — 밝히지 않았으면 맞는지 모르고, 넣을 때마다 서버의 실패가 하나씩 쌓인다(XA-3).
 */
function settleReverifySent(settle, input, rows, res) {
  if (!res || !settle || !rows) return; const got = new Map((Array.isArray(res.accounts) ? res.accounts : []).map((a) => [a?.account, a?.login])); const unsent = unsentIn(res);
  const loginOf = (r) => { const own = input._fps[r.account] === r.fp ? got.get(r.account) : undefined; return own === 'ok' || own === 'reject' ? own : input.via?.account === r.account && input._viaFp === r.fp ? res.via?.login ?? own : own; };
  settle(rows.filter((r) => loginOf(r) === 'ok'));
  settle(rows.filter((r) => loginOf(r) !== 'ok' && loginOf(r) !== 'reject' && unsent(r.account)), { unsent: true });
}

async function applyVerify(op, t, res, { re: all = false, auto = false, seen = null, due = [], hint = '', run = null, lost = null, again = [] } = {}, input = null) {
  const db = await pwDb();
  // `t._re`: 재검증에서 거부돼 '확인 필요' 가 된 서버를 사람이 다시 검증한다(v3.141) — 이 회차의 예정 값이 없으므로 재검증과 같은 길(원장의 현재 값)로 본다.
  //   보통 검증의 길로 보내면 '남은 예정이 없다 → 변경됨' 이 되어 **로그인 한 번 없이** 뒤집힌다.
  const re = all || t._re === true;
  // v3.93 점검 ③-1: 검증의 인증 결과(통과 · 거부)도 시도 기록에 남긴다 — 예전에는 검증의 거부가 시도 예산 밖이었다(계정 잠금 산수에 안 잡혔다). 경유(로그인) 계정의 열기 결과도(v3.118 2차 S4 — 예전에는
  //   어디에도 남지 않아, 틀린 경유 값이 검증할 때마다 다시 나갔다: `verifyInput` 이 이 기록을 본다) · 재검증의 거부도(3차 T7).
  //   재검증의 통과는 그 조합이 거부 집합에 있을 때만 남긴다(그 거부를 푼다) — 전 대상의 통과를 주기마다 쌓지 않는다. 차단기는 대상 상태로 판정하므로 이 기록과 무관하다.
  //   v3.141: 새 엔진은 넣은 값마다의 답을 싣는다(`attempts` — 점검 · 변경과 같은 줄). 옛 판본 엣지의 결과만 계정 판정과 경유 칸에서 읽는다.
  const att = []; const rows = Array.isArray(res.accounts) ? res.accounts : [];
  if (input?._fps) {
    const wrong = (account, fp) => input._rejected?.has(`${accountKey(input._family, account)}\n${fp}`) === true;
    // 재검증의 통과를 남길 것인가 — 자동으로는 보내지 않던 값이거나(`ledger.autoHold` — 이 통과가 그것을 푼다) 그 계정에 거부 표지가 있을 때(시도 기록이 정리된 뒤에도 표지를 지울 수 있게)
    const marked = re ? await L.staleOf(t.key) : null; const told = (account, fp) => { const a = account.replace(/^su:/, ''); return marked.has(a) || input._barred(a, fp, true); };
    const add = (account, fp, result) => { if (fp && (result === 'ok' || result === 'reject') && (!re || result === 'reject' || told(account, fp)) && !(res.attemptsAll !== true && att.some((a) => a.account === account && a.fp === fp))) att.push({ key: t.key, account, fp, result }); };
    if (res.attemptsAll === true) for (const a of res.attempts) add(a.account, a.fp, a.result);
    else {
      for (const a of rows) if (a.noAuth !== true) add(a.account, input._fps[a.account], a.login);
      if (res.via && input.via && res.via.account === input.via.account) add(res.via.account, input._viaFp, res.via.login);
    }
    // 인증에 넣지 않고 판정한 계정(해시 대조 — v3.141): 거부는 서버의 실패가 아니고, 맞음은 '그 길로 로그인됐다' 가 아니다. 앞서 거부로 적힌 값이 맞다고 확인됐을 때만 그 거부를 푼다(root 는 su 로 거부된 것도)
    for (const a of rows) if (a.noAuth === true && a.login === 'ok') for (const name of a.account === 'root' ? ['root', SU_ROOT] : [a.account]) { const fp = input._fps[a.account]; if (fp && wrong(name, fp)) att.push({ key: t.key, account: name, fp, result: 'ok' }); }
    // 같은 비밀번호가 su 로 거부된 적이 있으면 그 거부도 푼다 — ‘su:root’ 의 거부가 남아 사람이 눌러 통과한 서버도 다음 주기 재검증에서 다시 빠졌다(재현)
    for (const a of att.filter((x) => x.result === 'ok' && !x.account.startsWith('su:'))) { const su = `su:${a.account}`; if (wrong(su, a.fp) && !att.some((x) => x.account === su && x.fp === a.fp)) att.push({ ...a, account: su }); }
    // 재검증에서 맞다고 확인됐는데 시도 줄에 맞음이 없는 계정(해시 대조 · 비밀번호는 받아들이고 두 번째 인증을 요구하는 서버) — 자동으로는 보내지 않던 값이거나 이번에 실패가 하나 남았으면 확인된 사실을 남긴다.
    //   남기지 않으면 방금 확인한 값이 다음 주기 재검증에서 '확인되지 않은 값' 으로 빠진다. 서버의 실패 횟수는 보류가 따로 센다(여기서 0 이 되지 않는다)
    if (re) {
      const { keep } = tallyOf('verify', input, res); const same = (x, account, fp) => sameAcct(x.account) === account && x.fp === fp;
      const sure = rows.filter((a) => a.login === 'ok').map((a) => [a.account, input._fps[a.account]]); if (res.via?.login === 'ok' && res.via.account === input.via?.account) sure.push([res.via.account, input._viaFp]);
      for (const [account, fp] of sure) if (fp && !att.some((x) => x.result === 'ok' && same(x, account, fp)) && (input._barred(account, fp, true) || keep.some((x) => x.kind !== 'sudo' && same(x, account, fp)))) att.push({ key: t.key, account, fp, result: 'ok' });
    }
    if (att.length && !re) await L.recordAttempts(op.id, att);
    if (typeof res.sudoSelf === 'boolean' && input.via) noteSudoSelf(db, t.key, input.via.account, res.sudoSelf);
  }
  if (re) return applyReverify(op, t, res, { again, lost, att, auto, seen }, input);
  // 이전 값으로 거쳐 들어갔다(v3.141) — 그 값이 지금 서버의 값이다(원장의 현재 값을 맞춘다). 그 계정에 보낸 새 값이 앞서 거부됐으면 **바뀌지 않은 것**으로 결론낸다: 예정 값은 그대로 두고
  //   단계만 '예정' 으로 돌린다 — 나머지 계정이 확인되면 이 서버는 '일부만 바뀜' 이 되고, 다시 대기로 돌리면 이 계정만 바꾼다
  const old = res.via?.login === 'ok' && input?.via?.account === res.via.account && !!input._viaFp && input._viaFp !== input._fps?.[res.via.account];
  if (old) await L.noteLogin(op.id, t.key, [{ account: input.via.account, fp: input._viaFp, result: 'ok' }], new Map([[input._viaFp, input.via.value]]));
  const intact = old ? input._intact : '';
  // 뒤늦은 검증에서도 저장 계정 갱신의 결과를 대상 메모에 남긴다(v3.116 점검 B8 — 묶음 끝의 `syncBatch`)
  for (const a of res.accounts) {
    if (a.state === 'changed') {
      await commitAndStore(op, t, a.account, { run, due, loginNo: a.loginNo });
    } else if (a.state === 'check') await (a.account === intact ? L.markIntact(op.id, t.key, a.account) : L.markCheck(op.id, t.key, a.account, {}));
  }
  // 대상의 계정 목록에도 검증 결과를 합친다(이름은 지우지 않는다 — mergeAccounts)
  if (res.accounts.length) db.run('UPDATE op_targets SET accounts = ? WHERE op_id = ? AND key = ?', JSON.stringify(mergeAccounts(t.accounts, { accounts: res.accounts.map((a) => (a.account === intact ? { account: a.account, state: 'pending', reason: '' } : { account: a.account, state: a.state, reason: a.state === 'check' ? 'verify-reject' : '' })) })), op.id, t.key);
  const left = await L.plannedAccounts(op.id, t.key);
  const live = left.filter((r) => r.phase === 'sent' || r.phase === 'check');   // 보낸 계정 가운데 아직 확정되지 않은 것
  // 보낸 계정이 전부 확인됐는데 보내지 않은 계정(예정)이 남았으면 '일부만 바뀜' 이다 — 변경됨도 결과 모름도 아니다. 다시 대기로 돌리면 끝난 계정은 건너뛰고 남은 계정만 바꾼다(D5).
  //   남은 예정이 없어도 **거둔 계정**(회차를 닫으며 · 사람이 '미변경' 으로 정리하며)이 있으면 역시 일부만 바뀐 것이다(v3.141 — 재현: 닫은 회차를 검증하면 바꾸지 않은 계정이 있는 서버가 '변경 · 검증됨' 이 됐다).
  const partial = left.length ? !live.length : givenUp(db, op.id, t.key).length > 0;
  const state = partial ? 'failed' : !left.length ? 'changed' : live.some((r) => r.phase === 'check') && res.accounts.some((a) => a.state === 'check') ? 'check' : null;
  const partialWhy = op.status === 'done' || op.status === 'cancelled' ? 'partial-closed' : 'partial-left';
  if (state) db.run('UPDATE op_targets SET state = ?, reason = ?, done_at = ? WHERE op_id = ? AND key = ?', state, state === 'check' ? 'verify-reject' : state === 'failed' ? partialWhy : '', now(), op.id, t.key);
  if (state || hint) putTwinHint(db, op.id, t.key, !state || state === 'check' ? hint : '');   // 확정됐으면 붙였던 메모를 거둔다 · 확정하지 못했는데 짝이 그 계정을 바꿨으면 그 사정을 적는다
  // 3차 T3: 경유 값이 거부된 적이 있어 **인증을 보내지 않고** 남은 서버 — 왜 기다리는지 대상 행의 **사유 코드**로 남긴다(예전에는 아무 표시 없이 '검증 대기' 였다).
  //   4차 L3: 문구는 사유의 라벨(`classify.REASONS`) 하나다 — 대상 메모에 같은 글을 또 싣지 않는다(화면에 두 번 보였다). 덮기 전 사유는 `reason_prev` 에 두었다가
  //   그 사정이 풀린 검증(경유를 넣었다)에서 되돌린다(예전에는 빈 값이 됐다 — '엣지 회신 없음' 같은 원래 사유를 잃었다). 상태가 확정되면 그 사유가 이긴다. 상태는 건드리지 않는다.
  //   v3.141: **경유해야 확인되는 계정**이 기다릴 때만 붙인다 — 직접 확인하는 계정(로그인 계정 자신)이 닿지 못해 기다리는 것은 경유 값의 거부 때문이 아니다. 거쳐 갈 값이 아예 없는 것(`no-via`) · 접속한 vCenter 나 VM 이 회차의 것이 아닌 것(`WRONG_SERVER` — 값의 문제가 아니라 이것이 앞선다)도 같은 길이다.
  const why = WRONG_SERVER.has(res.reason) ? res.reason : input?._noVia ? NO_VIA_REASON : waitReasonOf(input, res);
  const row = db.get('SELECT state, reason, reason_prev FROM op_targets WHERE op_id = ? AND key = ?', op.id, t.key);
  if (row && why && !state && (row.state === 'sent' || row.state === 'verify-pending')) {
    if (row.reason !== why) db.run('UPDATE op_targets SET reason = ?, reason_prev = ? WHERE op_id = ? AND key = ?', why, WAIT_REASONS.has(row.reason) ? row.reason_prev : row.reason || '', op.id, t.key);
  } else if (row && (WAIT_REASONS.has(row.reason) || row.reason_prev != null)) {
    db.run('UPDATE op_targets SET reason = ?, reason_prev = NULL WHERE op_id = ? AND key = ?', WAIT_REASONS.has(row.reason) ? (row.reason_prev || '') : row.reason, op.id, t.key);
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
 *  · 경유 값의 지문(`_viaFp`)을 함께 둔다 — 경유 열기의 맞음 · 거부를 시도 기록에 남긴다(`applyVerify`).
 *  · `_hold` = 서버에 보내지 않고 이 자리에서 적는 계정(v3.141): ① 시도 창 안에 거부된 새 값 ② 새 값이 거부돼 이전 값으로 거쳐 들어가는 로그인 계정 자신 ③ 거쳐 들어갈 값이 없거나 막힌 서버의 나머지 계정.
 */
async function verifyInput(op, t, { re = false, auto = false, redo = null } = {}, cands = []) {
  const ref = jparse(t.ref, {}); const base = await inputBase(t, ref);
  // 재검증은 그 서버 원장의 **지금 표기**로 본다(v3.141 — Windows 는 계정 이름의 대소문자를 가리지 않는다: 뒤의 회차가 다른 표기로 바꾼 계정을 옛 줄의 값으로 두드리지 않게). Linux · 장비는 글자 그대로다.
  const spell = re ? await L.accountSpelling(t.key, ref.family) : new Map();
  const login = spell.get(accountKey(ref.family, t.login_account)) || t.login_account || '';
  // 관리자를 거쳐 바꾸는 통로(ESXi — vCenter 의 계정 관리자): 통로 '열기' 는 그 계정의 인증이 아니다(vCenter 에 호스트가 연결돼 있는지만 본다).
  //   직접 확인(direct)으로 두면 검증이 로그인 없이 '변경됨' 을 확정했다(v3.116 점검 C1 — 재현). 그 계정으로 호스트에 직접 로그인하는 길(validate)로만 확인한다.
  const viaManager = byManager(op, t); const usesVia = goesVia(op, t, ref.family);
  const verify = []; const fps = {}; const hold = new Map();
  const cur = async (a) => { const c = await L.currentValue(t.key, a); return c.ok ? c.value : null; };
  const live = re ? new Set() : new Set((await L.plannedAccounts(op.id, t.key)).filter((r) => r.phase === 'sent' || r.phase === 'check').map((r) => r.account));
  const valueOf = async (a) => { if (re) return cur(a); const p = await L.plannedValue(op.id, t.key, a); return p.ok ? p.value : null; };
  const db = await pwDb(); const accounts = re ? uniqAccounts(ref.family, reverifyOf(db, op, t, redo?.get(t.key)), spell) : [...live];
  const st = await L.attemptState(t.key, { windowMs: op.cfg.settings.tryWindowMin * 60_000, family: ref.family });
  const idOf = (a, fp) => `${accountKey(ref.family, a)}\n${fp}`;   // 시도 기록의 열쇠(Windows 는 대소문자를 가리지 않는다 — v3.141)
  // 보낸 새 값의 거부는 **보낸 뒤에 난 것만** 친다 — 보내기 전의 거부(그 값을 후보로 넣어 본 점검)는 그때 서버에 그 값이 없었다는 뜻일 뿐이다
  const sentAt = new Map();
  for (const a of live) sentAt.set(a, db.get("SELECT ts FROM ledger_hist WHERE key = ? AND account = ? AND op_id = ? AND event = 'sent' ORDER BY ts DESC LIMIT 1", t.key, a, op.id)?.ts || 0);
  const afterSent = (a, fp, as = a) => !live.has(a) || fp !== fps[a] || (st.rejectedAt.get(idOf(as, fp)) || 0) >= sentAt.get(a);
  const justRejected = (a, fp) => (a === 'root' ? ['root', SU_ROOT] : [a]).some((as) => st.rejectedRecent.has(idOf(as, fp)) && afterSent(a, fp, as));   // root 는 su 로 거부된 것도(로그인 계정을 거쳐 확인한 새 값)
  // 주기 재검증은 이 서버에서 통과하지 못한 값을 다시 보내지 않는다(판정은 ledger.autoHold 하나 — 확인할 계정 · 경유할 계정이 함께 쓴다). 같은 서버를 다룬 회차 · 단계가 여럿이면 그 수만큼 자동으로 나가 계정을 잠갔다(재현).
  //   사람이 누른 재검증은 보낸다(통하면 풀린다). 원장의 값을 못 연 계정도 따로 센다 — 말하지 않으면 한 계정을 빼놓고 ‘통과’ 라고 적는다
  const barred = re ? await L.autoHold(t.key, st.rejected, ref.family, relatedOf(db, t.key, hintOf(t.key, t.name, ref)).filter((x) => x.now).map((x) => x.key)) : null;
  const autoNo = auto ? barred : null; const skip = []; const unopened = [];
  // 같은 서버의 다른 줄이 그 뒤에 바꾼 계정 — 이 줄이 아는 값은 옛 값인 줄 안다. 틀릴 값을 넣어 실패를 쌓지 않고(거쳐 들어가는 데도 쓰지 않는다), 나머지 계정만 본다
  //   다른 값으로 로그인된 것뿐이면(사람이 서버에서 바꿨다) 사람이 누른 재검증은 넣어 본다: 되돌려 놓았으면 표지가 걷히고, 아니면 '확인 필요' 로 남는다(6차 K-2 · 7차 7B ①)
  const gone = re ? L.elsewhereIn(db, t.key, { changed: !auto }) : new Map(); const moved = [];
  const others = re ? L.foreignIn(db, t.key) : new Set(); const foreign = [];   // 원장의 지금 값이 다른 서버의 것으로 보이는 계정 — '못 연 값' 과 다르다(다음에 봐도 같다)
  for (const a of accounts) {
    if (gone.has(a)) { moved.push(a); continue; }
    if (others.has(a)) { foreign.push(a); continue; }
    const v = await valueOf(a); if (!v) { unopened.push(a); continue; }
    const fp = await L.fingerprint(v); if (autoNo?.(a, fp, true)) { skip.push(a); continue; }
    // 첫 검증의 값은 이 회차가 그 대상 · 계정에 변경으로 보낸 예정 값이다(live = phase sent · check) — 게스트 계정 장부가 막지 않는다(afterSend · 결과는 센다)
    fps[a] = fp; verify.push({ account: a, value: v, fp, direct: !viaManager && (a === login || ref.family === 'device' && op.kind === 'idrac'), ...(re ? {} : { afterSend: true }) });
    if (!re && justRejected(a, fps[a])) hold.set(a, REJECTED_BEFORE);   // 방금 거부된 새 값 — 시도 창 안에서는 다시 넣지 않는다(나머지 계정만 확인한다)
  }
  // 거쳐 들어갈 로그인 값 고르기
  //  · 순서: 이 회차가 그 계정에 보낸 새 값 → 원장의 현재 값(낡음 표지가 없으면) → **이 서버에서 그 계정으로 실제로 통한 값**(시도 기록의 가장 최근 맞은 지문 `lastOk` → 사전 점검의 조합 지문)
  //    → 보내기 직전에 이력에 남긴 값(`knownValue`) → 낡음 표지가 있는 현재 값. 그 가운데 **한 번도 거부되지 않은 값이 먼저**다.
  //    지문의 값은 이 회차의 후보와 이력에 남긴 값에서만 찾는다(다른 대상의 원장 값은 읽지 않는다 — v3.118 4차: 짝 값 경유를 없앴다).
  //  · v3.141(재현 C1 · B4): 예전에는 로그인 계정에 새 값을 보냈으면 **그 값만** 경유로 썼다 — root 는 바뀌고 로그인 계정은 아직인 채 끊긴 서버(엣지 회신 유실 · 재시작)에서 새 값이 거부되면,
  //    root 를 확인할 길이 영영 없었다(남은 단추 '미변경으로 정리' 는 서버에 들어간 root 값을 버렸다). 이제 거부된 뒤에는 이전 값으로 거쳐 들어가 나머지를 확인하고,
  //    그 로그인이 되면 로그인 계정은 **바뀌지 않은 것**으로 결론낸다(`applyVerify`).
  //  · 시도 상한(계정당 · 서버당)은 여기서 보지 않는다(5차 1번 — 재현: 서버 전체 거부 수로 경유를 막았더니, 사전 점검에서 다른 계정 · su 후보가 거부된 서버는 **거부된 적 없는 로그인 값**으로도
  //    검증하지 못해 시도 창 내내 '검증 대기' 에 갇혔다. 이전 릴리스는 그 서버를 확정했다). 경유는 추측이 아니다 — 넣는 값은 원장 값 · 이 서버에서 통한 값뿐이고, 거부된 (계정, 지문)은 아래에서 막는다.
  //  · 막힌 조합은 넣지 않는다: 사람이 누른 검증은 **시도 창 안에서** 거부된 (계정, 지문), 주기 재검증(자동)은 **한 번이라도** 거부된 (계정, 지문) — 자동으로는 다시 넣지 않는다.
  //    고를 값이 막힌 것뿐이면 경유 없이 간다(`viaRejected` — 경유가 필요한 계정은 인증 없이 '검증 대기'. 대상 행에 사유 `via-rejected` 와 고정 메모를 남긴다 · `applyVerify`).
  //    시도 창이 지난 뒤 사람이 검증을 누르면 그 값을 한 번 다시 넣는다(영영 갇히지 않는다 — 거부되면 다시 기록되고 다음 창까지 막힌다).
  //  · 넣어 볼 값이 **하나도 없으면**(회차가 바꾸지 않는 도메인 계정으로 로그인하는 서버를 닫은 뒤 등) `noVia` — 나머지 계정에 직접 로그인해 보지 않는다(v3.141 재현 C6: 원격 로그인이 막힌 root 에
  //    재검증마다 거부가 쌓였다).
  let via = null; let viaRejected = false; let noVia = false; let intact = '';
  const through = usesVia ? verify.filter((v) => !v.direct && !hold.has(v.account)) : [];   // 로그인 계정을 거쳐야 확인되는 계정
  if (usesVia && login) {
    const order = [];   // 넣어 볼 순서대로 { value, fp }
    const add = async (value) => { if (!value) return; const fp = await L.fingerprint(value); if (!order.some((x) => x.fp === fp)) order.push({ value, fp }); };
    if (!re && live.has(login)) await add(await valueOf(login));
    const c = gone.has(login) ? null : await cur(login); const curFp = c ? await L.fingerprint(c) : '';
    if (c && !await L.isStale(t.key, login)) await add(c);
    // 재검증은 원장의 지금 값이 통하는지 보는 일이다 — 원장에 로그인 계정의 값이 있으면 그것 하나뿐이다. 후보와 조합 지문의 값은 이 회차가 **바꾸기 전**의 값이라, 지금 값이 막혔거나 낡음 표지가 붙은 서버에
    //   그 옛 값이 대신 나갔다(재현 셋 — 주기 재검증이 막힌 값 대신 옛 값으로 로그인함 · 되살아난 로그인을 두고 옛 값을 넣어 저장하지 못함 · 거부된 시각이 새 거부의 것이 아님).
    //   원장에 없는 로그인 계정(회차가 바꾸지 않는 디렉터리 계정)만 열린 회차의 후보로 거쳐 들어간다.
    if (!re || !L.hasCurrent(db, t.key, login)) {
      const known = re ? { ok: false } : await L.knownValue(op.id, t.key, login);
      const pool = new Map(cands.map((x) => [x.fp, x.value])); if (known.ok) pool.set(await L.fingerprint(known.value), known.value);
      const combo = jparse(t.combo, null);
      for (const fp of [st.lastOk.get(accountKey(ref.family, login)), combo?.a === login ? combo.fp : '']) if (fp) await add(pool.get(fp));
      if (known.ok) await add(known.value);
    }
    await add(c);
    const fell = (x) => st.rejected.has(idOf(login, x.fp)) && afterSent(login, x.fp); const blocked = (x) => (autoNo ? autoNo(login, x.fp, x.fp === curFp) : (auto ? st.rejected : st.rejectedRecent).has(idOf(login, x.fp)) && afterSent(login, x.fp));
    const pick = [...order.filter((x) => !fell(x)), ...order.filter(fell)].find((x) => !blocked(x)) || null;
    if (pick && (through.length || pick.fp === fps[login])) via = pick;
    else if (!pick && (order.length || gone.has(login))) viaRejected = through.length > 0;
    // 보낸 새 값이 아닌 값으로 거쳐 들어간다 = 그 새 값은 거부된 적이 있다. 이번에 또 넣지 않는다 — 이전 값의 로그인이 답을 준다
    if (via && !re && fps[login] && via.fp !== fps[login]) { hold.set(login, REJECTED_BEFORE); intact = login; }
  }
  if (through.length && !via && !viaRejected) noVia = true;
  if (!via) for (const v of through) hold.set(v.account, { login: 'error', state: 'verify-pending' });
  const seen = usesVia ? db.get("SELECT account, accounts FROM survey WHERE key = ? AND login = 'ok'", t.key) : null;
  return { ...base, verify, via: via ? { account: login, value: via.value, fp: via.fp, ...(!re && live.has(login) && via.fp === fps[login] ? { afterSend: true } : {}) } : null, ...sudoSelfFor(ref.family, seen, [login]), ...(viaRejected ? { viaRejected: true } : {}), _noVia: noVia, _hold: hold, _intact: intact, _fps: fps, _viaFp: via?.fp || '', _rejected: st.rejected, _barred: barred, _family: ref.family, _skip: skip, _unopened: unopened, _foreign: foreign, _moved: moved };
}
/** 앞서 거부된 새 값 — 이번에는 넣지 않고 '확인 필요' 로 적는다(`noAuth` — 서버의 실패 횟수를 늘리지 않았다). */
const REJECTED_BEFORE = Object.freeze({ login: 'reject', state: 'check', noAuth: true });

/**
 * 경유(로그인) 값이 이 서버에서 거부된 적이 있어 인증 없이 검증 대기로 남긴 대상의 사유 코드. 문구는 그 코드의 라벨(`classify.REASONS` — 화면은 서버 문구를 그대로 보인다) 하나다 —
 * 대상 메모에 같은 글을 싣지 않는다(4차 L3). 주기 · 상한 숫자를 문구에 박지 않는다('시도 창이 지난 뒤').
 */
export const VIA_REJECTED_REASON = 'via-rejected';
/** 거쳐 들어갈 로그인 계정의 값이 어디에도 없어(닫은 회차 · 도메인 계정) 인증 없이 기다리는 대상의 사유 코드. */
export const NO_VIA_REASON = 'no-via';
/** 서버가 비밀번호를 받기 전에 로그인을 받아 줘 확인하지 못함(chSsh.js — 검증 대기의 까닭 · 사유 코드). */
const UNASKED_REASON = 'pw-unasked';
/** 검증이 값을 확인하지 못하고 기다리는 까닭 — 사유를 잠깐 덮고, 사정이 풀리면 덮기 전 사유로 돌린다(`applyVerify`). 등재되지 않은 사유는 엣지 회신의 정제가 internal 로 바꾼다. */
const WAIT_REASONS = new Set([VIA_REJECTED_REASON, NO_VIA_REASON, HELD_REASON, UNASKED_REASON, HASH_DIFFER_REASON, ...WRONG_SERVER, 'exec-conflict', 'exec-none', 'exec-moved', 'exec-unverified', 'other-server']);
for (const r of WAIT_REASONS) if (!Object.hasOwn(REASONS, r)) throw new Error(`pwrotate: ${r} 사유가 등재되지 않았습니다`);
/** 결과를 모르는 서버를 어디서 확인할지 정하지 못했다 — 그 까닭을 사유 칸에 적는다(문구에 나갈 길이 있다). 회차 메모의 짧은 까닭만 있던 판은 그 서버의 줄에 아무 말이 없었다(6차 재현). 덮기 전 사유는 다음 검증이 되돌린다. */
const NO_PLACE_SQL = `UPDATE op_targets SET reason_prev = CASE WHEN reason IN (${[...WAIT_REASONS].map((r) => `'${r}'`).join(',')}) THEN reason_prev ELSE COALESCE(reason, '') END, reason = ? WHERE op_id = ? AND key = ? AND state IN ('sent','verify-pending')`;

/** 승인 뒤 '시작 안 함' 회신을 받은 대상의 메모(고정 문구 — 엣지가 보낸 문구는 싣지 않는다). */
export const AFTER_GO_MEMO = '엣지가 시작 승인 뒤 시작 안 함을 알림 — 다음 변경 전에 검증';

/**
 * 보내기 직전 — 사전 점검에서 통한 값(로그인 계정 · root)을 남긴다(v3.141 — `ledger.noteKnownCurrent`: 원장의 현재 값이 비었으면 그 자리에 · 다른 값이 있으면 이력에만). 결과를 영영 못 받아도 ·
 * 회차를 닫아 후보를 지워도 서버에 있던 값이 남는다. 덤이다 — 남기지 못해도 변경을 막지 않는다.
 *  · 이 회차가 **바꾸지 않는** 로그인 계정도 남긴다(재현 h28: root 만 바꾼 회차를 닫으면 거쳐 들어갈 값이 없어, 결과를 모르는 root 를 확인할 길도 · 재검증할 길도 없었다). 단 **그 서버의 로컬
 *    계정일 때만** — 여러 서버가 나눠 쓰는 디렉터리 계정의 비밀번호를 서버마다 모으지 않는다(점검이 로컬이라고 읽은 것만 · 모르면 남기지 않는다).
 */
async function noteBeforeSend(op, x) {
  const combo = x.input._combo; const values = x.input._fpValue;
  if (!combo || !values) return;
  // 지금 넣으려는 조합일 때만 — 사전 점검 뒤에 거부된 값은 이미 '지금 통하는 값' 이 아니다
  const using = new Set([...(x.input.tries || []).map((v) => `${v.account}\n${v.fp}`), ...(x.input.rootTries || []).map((v) => `root\n${v.fp}`)]);
  const from = { at: x.t.pre_at, twin: hintOf(x.t.key, x.t.name, jparse(x.t.ref, {})), family: x.input.family };
  for (const [account, fp] of new Map([['root', combo.rfp], [combo.a, combo.fp]])) {
    const value = fp && using.has(`${account}\n${fp}`) ? values.get(fp) : null; const mine = !!x.input.plan?.[account];
    if (!value || (!mine && !(account === combo.a && await isLocalLogin(x.t.key, account)))) continue;
    try { await L.noteKnownCurrent(op.id, x.t.key, account, value, { ...from, row: mine ? null : { name: x.t.name, ip: x.t.ip, corp: x.t.corp, kind: x.t.kind } }); } catch { /* 덤이다 */ }
  }
}
/** 마지막 점검이 이 로그인 계정을 **그 서버의 로컬 계정**이라고 읽었는가. */
async function isLocalLogin(key, account) {
  const seen = (await pwDb()).get("SELECT accounts FROM survey WHERE key = ? AND login = 'ok' AND account = ?", key, account);
  return jparse(seen?.accounts, {})?.isLocal?.[account] === 'local';
}

async function runChunk(op, mode, exec, chunk, cands, run, opts) {
  const db = await pwDb();
  const set = op.cfg.settings;
  const inputs = [];
  const byTwin = mode === 'verify' ? new Map() : await twinChanges(op, chunk);
  for (const t of chunk) {
    const ref = jparse(t.ref, {}); const off = !isServerOf(db, t.key, { ...seatOfReg(t.key, ref), ...spotOfRow(t), vcUuid: ref.vcUuid, vcAddr: ref.vcAddr, vmUuid: ref.vmUuid });   // 회차에 적힌 접속처가 원장의 그 서버가 아니다 — 어느 모드에서도 보내지 않는다(`records.isServerOf`)
    if (mode === 'verify') {
      const re = opts?.re === true || t._re === true;
      if (off) {
        if (re) putReverifyNote(db, op.id, t.key, `${REVERIFY_MISS}이 번호의 등록이 다른 서버로 바뀜) ${stampZ()}`);
        opts?.seen?.add(t.key); noteProblem(db, op.id, run, '이 회차를 만든 뒤 같은 번호의 등록이 다른 서버로 바뀐 서버는 확인하지 않았습니다(원장의 값이 그 서버의 것이 아닙니다)');
        continue;
      }
      // 재검증은 원장의 **현재 값**으로 들어간다. 차례를 기다리는 사이 다른 회차가 이 서버에 새 값을 보내고 결과를 모르게 됐으면 그 값은 옛 값일 수 있다 — 넣지 않는다(시작할 때 한 번 본 것으로는 모자란다).
      const hint = re ? hintOf(t.key, t.name, ref) : null;
      if (re && heldByOther(db, op.id, t.key, hint).size) {
        putReverifyNote(db, op.id, t.key, `${REVERIFY_MISS}다른 회차가 이 서버를 바꾸는 중) ${stampZ()}`); opts?.seen?.add(t.key);
        noteProblem(db, op.id, run, '다른 회차가 바꾸는 중인 서버는 재검증하지 않았습니다');
        continue;
      }
      // 이 회차 안의 다른 통로 줄도 같다 — 보낸 변경의 결과를 모르는 동안에는 이 줄의 값이 지금 값인지 모른다
      if (re && relatedOf(db, t.key, hint).some((x) => x.now && db.get("SELECT 1 AS x FROM ledger WHERE key = ? AND plan IS NOT NULL AND phase IN ('sent','check') LIMIT 1", x.key))) {
        putReverifyNote(db, op.id, t.key, `${REVERIFY_MISS}같은 서버의 다른 통로로 보낸 변경의 결과를 아직 모름) ${stampZ()}`); opts?.seen?.add(t.key);
        noteProblem(db, op.id, run, '같은 서버의 다른 통로로 보낸 변경의 결과를 아직 모르는 서버는 재검증하지 않았습니다');
        continue;
      }
      const input = await verifyInput(op, t, re ? { ...opts, re: true } : opts, cands);
      // 볼 계정이 모두 그 뒤에 같은 서버의 다른 줄에서 다른 값으로 확인됐다(그쪽 회차가 바꿨거나, 사람이 바꾼 값으로 그쪽 회차가 들어갔다) — '누군가 바꿨다' 고 하지 않는다. 결론이 난 것이다(지금 값의 재검증은 그 줄의 회차가 한다). 앞서 거부돼 '확인 필요' 였던 서버도 까닭을 알았으므로 풀린다
      if (re && input._moved.length && !input.verify.length && !input._skip.length && !input._foreign.length && !input._unopened.length) {
        db.run('UPDATE op_targets SET re_at = ? WHERE op_id = ? AND key = ?', now(), op.id, t.key);
        if (t._re === true) db.run("UPDATE op_targets SET state = 'changed', reason = '', detail = ? WHERE op_id = ? AND key = ? AND state = 'check'", String(t.detail || '').split(' · ').filter((x) => x && !isReject(x) && !x.startsWith(LOST_HEAD)).join(' · '), op.id, t.key);
        putReverifyNote(db, op.id, t.key, `${REVERIFY_MISS}같은 서버의 다른 등록이나 통로에서 다른 비밀번호가 확인됨) ${stampZ()}`); opts?.seen?.add(t.key);
        noteProblem(db, op.id, run, '같은 서버의 다른 등록이나 통로에서 다른 비밀번호가 확인된 서버는 재검증하지 않았습니다(이 회차가 아는 값은 옛 값입니다)');
        continue;
      }
      inputs.push({ t, input }); continue;
    }
    const input = await buildTargetInput(op, t, cands, mode); let stop = off ? 'other-server' : '';
    if (mode === 'change') {
      input.plan = {};
      const planned = await L.plannedAccounts(op.id, t.key);
      const w = wantPlanned(input, planned.map((r) => r.account));
      input.want = { ...input.want, extra: w.extra };
      const tw = byTwin.get(t.key); const already = [];   // 짝이 이미 바꾼 계정(`twinChanges`)
      for (const r of planned) {
        if (w.drop.includes(r.account)) { if (r.phase === 'planned') await L.dropPlan(op.id, t.key, r.account, 'unchanged'); continue; }   // 고르지 않은 계정의 예정 값은 보내지 않고 거둔다(보낸 적이 없을 때만)
        if (r.phase === 'planned' && tw?.accs.has(accountKey(input.family, r.account))) { await L.dropPlan(op.id, t.key, r.account, 'unchanged'); already.push(r.account); continue; }
        const p = await L.plannedValue(op.id, t.key, r.account); if (p.ok) input.plan[r.account] = p.value;
      }
      // 이 회차가 이미 검증까지 끝낸 계정(다시 돌리는 부분 변경 서버) — 엔진이 건너뛴다(D5)
      //   + 같은 작전의 앞 회차가 검증까지 끝낸 계정(v3.94 — 일부만 바뀐 서버가 다음 회차에 다시 들어오면 남은 계정만 바꾼다. makePlan 이 그 계정의 새 값을 만들지 않는다)
      const doneSet = new Set(db.all("SELECT DISTINCT account FROM ledger_hist WHERE key = ? AND op_id = ? AND event = 'verified'", t.key, op.id).map((r) => r.account));
      for (const r of db.all(`SELECT account FROM ledger WHERE key = ? AND campaign = ? AND phase = 'verified' AND plan IS NULL AND ${L.NOT_STALE()}`, t.key, op.campaign)) doneSet.add(r.account);
      // 끈 선택(로그인에 쓴 계정)은 옛 판본 엣지의 엔진도 지키게 '이미 끝난 계정' 으로 알린다(v3.141) — 새 엔진은 애초에 바꿀 계정에 넣지 않는다
      if (input.family === 'windows' && op.cfg.accounts.loginSelf === false) for (const x of input.tries || []) doneSet.add(x.account);
      for (const a of already) doneSet.add(a);
      input.done = [...doneSet].filter((a) => !(a in input.plan));
      if (already.length) {
        // 이 통로에서 바꾸지 않는 계정은 계정 목록에 '건너뜀' 으로 적는다 — 남은 계정만 바꾸는 서버도(이름만 두면 화면이 그 계정의 상태를 말하지 못한다)
        input._twinDone = twinDoneMemo(tw.name); t.accounts = JSON.stringify(mergeAccounts(t.accounts, { accounts: already.map((a) => ({ account: a, state: 'skipped', reason: '' })) }));
        // 바꿀 계정이 하나도 남지 않은 서버는 들어가지 않는다 — '건너뜀' 과 메모
        if (!Object.keys(input.plan).length) {
          db.run("UPDATE op_targets SET state = 'skipped', reason = '', detail = ?, hint = ?, accounts = ?, done_at = ? WHERE op_id = ? AND key = ?", leftMemoIn(db, op.id, t.key).had ? addLeft(input._twinDone, t.kind) : input._twinDone, TWIN_HINT, t.accounts, stamp(run), op.id, t.key);
          continue;
        }
        db.run('UPDATE op_targets SET accounts = ? WHERE op_id = ? AND key = ?', t.accounts, op.id, t.key);
      }
      // 짝에 보낸 변경의 결과를 모르는 계정을 이 통로가 또 바꾸거나 그 계정으로 들어가려 한다 — 보내지 않는다(예정 값은 남는다: 짝을 검증한 뒤 다시 대기로 돌리면 이미 바뀐 계정은 건너뛴다)
      if (!stop && tw && [tw.login, ...Object.keys(input.plan).map((a) => accountKey(input.family, a))].some((a) => tw.open.has(a))) stop = 'other-path-open';
    }
    // 다른 회차(닫힌 것 포함)가 보낸 값이 살아 있을 수 있는 서버 — 옛 값을 넣어 보지 않는다(v3.141 — 재현 r02b: 거부 1회를 만들고 '후보 불일치' 라고만 했다. 맞는 값은 원장이 들고 있었다)
    const other = mode === 'precheck' ? heldByOther(db, op.id, t.key, hintOf(t.key, t.name, ref)).get(t.key) || '' : '';
    // 이 회차 안의 짝도 같다 — 결과를 모르는 계정에 후보를 넣어 보지 않는다. 바꿀 계정이 그렇다면 넣을 후보가 남지 않았어도 이 까닭이 먼저다(‘시도 상한’ 이라고 하면 창이 지나기를 기다린 뒤에야 진짜 까닭을 알게 된다)
    if (mode === 'precheck' && !other && !stop && [...(input.tries || []).map((x) => x.account), ...(input.want?.root || input.rootTries?.length ? ['root'] : []), ...(input.want?.extra || [])].some((a) => byTwin.get(t.key)?.open.has(accountKey(input.family, a)))) stop = 'other-path-open';
    if (mode === 'precheck' && !other && !stop && dropHalted(run, t, input, set.breaker.minSample)) continue;   // 이 점검에서 멈춘 계정의 후보를 뺐더니 넣을 것이 없다 — 접속도 판정도 하지 않고 점검 전 그대로 둔다
    inputs.push({ t, input, other, stop });
  }
  // 넣을 조합이 없는 서버(후보 소진 · 시도 상한)와 보내지 않기로 한 서버(`other` · `stop`)는 접속하지 않고 그 자리에서 판정한다
  const direct = inputs.filter((x) => mode !== 'verify' && (x.other || x.stop || !x.input.tries?.length));
  const unsent = (x, state, reason) => ({ key: x.t.key, state, reason, attempts: [], survey: null, accounts: [] });
  // 5차 3번(재현: 옛 판본 엣지는 `viaRejected` 를 몰라, 경유 없이 받은 계정을 그 계정으로 **직접 로그인**해 봤다) — 넣지 않기로 한 계정(`verifyInput` 의 `_hold`)은
  //   통로에 아예 보내지 않고(중앙 · 엣지 같은 길) 정한 결과를 아래에서 더한다. 나머지만 `wire` 로 나간다. 엔진의 `viaBlocked` 는 이중 방어로 남는다.
  const held = new Map();
  if (mode === 'verify') for (const x of inputs) if (x.input._hold.size) {
    held.set(x.t.key, [...x.input._hold].map(([account, r]) => ({ account, ...r })));
    x.wire = x.input.verify.filter((v) => !x.input._hold.has(v.account));
  }
  const wireOf = (x) => (x.wire ? { ...x.input, verify: x.wire } : x.input);
  const send = inputs.filter((x) => !direct.includes(x) && (mode !== 'verify' || (x.wire || x.input.verify).length));
  const results = []; const due = [];   // due = 이 묶음에서 검증된 새 값(저장 계정에 끝에서 한 번에 반영한다)
  // 앞서 보낸 시도의 답을 받지 못해(보류 · holds.js) 넣을 수 없는 서버는 '불일치' 가 아니다 — 후보를 다 넣어 본 것도, 틀린 것도 아니다. 접속하지 않고 시도 창을 기다린다
  for (const x of direct) results.push(x.stop ? unsent(x, 'unreachable', x.stop) : x.other ? unsent(x, 'excluded', 'in-other-op') : x.input._holdHit ? unsent(x, 'unreachable', 'try-hold') : await runTarget({}, x.input, mode));
  // 검증할 '보낸 계정' 이 없는 서버(부분 변경 서버를 다시 돌리다 남은 계정을 보내기 전에 죽은 경우 등 — 반증 v3.93): 접속하지 않고 원장으로 판정한다.
  //   예전에는 건너뛰기만 해 '변경 보냄' 으로 사람이 정리할 때까지 남았다. 예정이 없으면 변경됨, 보내지 않은 예정만 남았으면 일부만 바뀜(partial-left).
  if (mode === 'verify' && !opts?.re) for (const x of inputs) if (!x.input.verify.length && !x.t._re) await applyVerify(op, x.t, { accounts: [] }, { ...opts, due, run }, x.input);
  if (mode === 'change' && send.length) db.tx(() => { for (const x of send) db.run("UPDATE op_targets SET state = 'running', started_at = ? WHERE op_id = ? AND key = ?", now(), op.id, x.t.key); });
  if (mode === 'change') for (const x of send) await noteBeforeSend(op, x);

  // 서버에 넣을 수 있는 (계정, 지문)을 **접속하기 직전에** 적어 둔다(holds.js · v3.141) — 결과가 오면 거두고, 답이 끝내 오지 않은 것은 시도 창 안에서 상한에 든다
  const batch = newBatch(mode); const holds = new Map();
  for (const x of send) {
    if (mode === 'change') { x.planFps = {}; for (const [a, v] of Object.entries(x.input.plan)) x.planFps[a] = await L.fingerprint(v); x.input.planFps = x.planFps; }
    holds.set(x.t.key, holdRowsOf(mode, wireOf(x), x.planFps));
  }

  let edgeUnknown = false; let ok = true; let afterGo = false; let edgeUnsaved = false; let refused = false;
  // 보류와 재검증이 보내는 값은 **보내기 직전에** 적는다 — 도는 중에 꺼지거나 엣지가 회신하지 않아도 상한을 넘기지 않고, 주기 재검증이 같은 값을 되풀이하지 않는다.
  //   여기서 도는 서버는 한 대씩(접속하기 직전 · 끝난 직후), 엣지의 묶음은 시작하는 순간에 통째로. 묶음을 먼저 다 적던 판은 도중에 꺼지면 접속하지도 않은 서버까지 한 시도 창 동안 막히고 주기 재검증에서 말없이 빠졌다(재현 5D)
  const reOf = (x) => opts?.re === true || x.t._re === true;   // 원장의 현재 값으로 다시 들어가 보는 서버(재검증 · ‘검증’ 으로 다시 보는 ‘확인 필요’)
  const sentRows = new Map(mode === 'verify' ? send.filter(reOf).map((x) => [x.t.key, reverifyRows(x.input, x.wire || x.input.verify)]) : []);
  let edgeSettle = null;
  const oneByOne = () => {
    const by = new Map(); const inOf = new Map(send.map((x) => [x.t.key, x.input]));
    return {
      onOpen: (key) => { db.tx(() => placeHoldsSync(db, batch, op.id, holds.get(key), now(), TARGET_MS[mode])); if (sentRows.has(key)) by.set(key, L.noteReverifySent(db, op.id, sentRows.get(key))); },
      // 결과는 묶음이 끝날 때 반영한다 — 넣은 값이 모두 통한 서버의 보류는 여기서 거둔다(그 전에 꺼지면 이미 통한 서버까지 막힌다). 통하지 않은 것이 있으면 시도 기록을 남긴 뒤에 거둔다(`settleHolds`)
      onClose: (key, res) => { settleReverifySent(by.get(key), inOf.get(key), sentRows.get(key), res); if (res.attempts.every((a) => a.result === 'ok')) db.tx(() => settleHoldsSync(db, batch, op.id, key)); },
    };
  };
  if (send.length) {
    if (exec === 'local' || demoChannelsInUse()) {   // 데모 회차는 어느 서버든 이 노드의 가짜 통로로 돈다 — 엣지에 맡기면 실제 서버에 접속한다(재현 D-13)
      // '보냄' 을 적지 못했으면 **보내지 않는다** — 던지면 엔진이 그 계정부터 멈춘다(v3.141 — 재현 s2: 예정 값이 그 사이 사라졌는데 그대로 바꿔, 서버에 들어간 값이 포탈 어디에도 없었다)
      const onSent = async (key, account) => {
        if (!await L.markSent(op.id, key, account)) throw Object.assign(new Error('예정 값이 원장에 없습니다'), { code: 'PW_PLAN_GONE' });
        db.run('UPDATE op_targets SET sent_at = ? WHERE op_id = ? AND key = ?', now(), op.id, key);
      };
      const r = await runBatch({ mode, targets: send.map(wireOf) }, { concurrency: set.concurrency, pass: run?.pass ?? null, periodic: opts?.auto === true, onSent, ...oneByOne() });
      pushAll(results, r);
    } else {
      const agent = exec.slice(5);
      // v3.118 점검 한계13: '보냄' 표시는 큐에 넣을 때가 아니라 **실행이 시작되는 그 순간**(시작 확인 묶음 = 승인 직전 · 옛 엣지 = 인출 직전)에 남긴다 — edgeOps 가 같은 틱에서
      //   `표시 → 승인` 순서로 부른다(동기 · 한 트랜잭션). 표시가 던지면 승인이 나가지 않는다. 예전에는 넣을 때 표시해, 줄 서 있는 동안 중앙이 재시작하면
      //   한 번도 나가지 않은 서버가 '변경 보냄 · 결과 모름' 이 됐다. 표시 전의 대상 행은 '진행 중' + 원장 '예정' 이다(재시작 복구 `settleRunning` 이 대기로 돌린다).
      //   시도의 보류(v3.141)는 종류와 무관하게 같은 순간 · 같은 트랜잭션에 적는다 — 못 적으면 시작하지 않는다.
      const markStarted = () => {
        db.tx(() => {
          placeHoldsSync(db, batch, op.id, [...holds.values()].flat(), now(), resultMs(mode, send.length, set.concurrency));
          if (sentRows.size) edgeSettle = L.noteReverifySent(db, op.id, [...sentRows.values()].flat());
          if (mode !== 'change') return;
          const ts = now();
          for (const x of send) { for (const a of Object.keys(x.input.plan)) L.markSentSync(db, op.id, x.t.key, a); db.run('UPDATE op_targets SET sent_at = ? WHERE op_id = ? AND key = ?', ts, op.id, x.t.key); }
        });
      };
      // 겹침 표지는 겹치지 않는다는 답('')도 싣는다 · 모름('?')은 옛 엣지도 언제나 막는 글자('vc')로 바꿔 싣는다 — 옛 엣지는 모르는 글자를 ‘vCenter 가 같으면 이 VM 의 것’ 으로 읽는다
      const names = (t) => ({ names: [t.name, jparse(t.ref, {}).hostName].filter(Boolean) }); const tells = mode !== 'precheck' && set.credSync !== false;   // names — 엣지가 자기 등록부에서 이 VM 과 같은 서버인 줄을 가릴 재료
      const pub = send.map(({ t, input }) => ({ key: input.key, channel: input.channel, family: input.family, host: input.host, port: input.port, vcenterId: input.vcenterId, moref: input.moref, esxHost: input.esxHost, ...(input.sshPort ? { sshPort: input.sshPort } : {}), ...(input.sameIp == null ? {} : { sameIp: input.sameIp === '?' ? 'vc' : input.sameIp }), want: input.want, opts: input.opts, budgetHit: input.budgetHit, done: input.done,
        ...Object.fromEntries(['reg', 'vcUuid', 'vmUuid', 'viaRejected', 'rootMax', 'sudoSelf', 'sudoWho', 'sudoAfter', 'planFps'].filter((k) => input[k] !== undefined).map((k) => [k, input[k]])), ...(tells && input.channel === 'guest' ? names(t) : {}), ...(sentRows.has(t.key) && !opts?.re ? { again: true } : {}) }));   // again — 첫 검증 묶음에 섞인 재검증(바꾼 것이 아니다)
      const secret = { targets: Object.fromEntries(send.map(wireOf).map((input) => [input.key, { tries: input.tries, rootTries: input.rootTries, plan: input.plan, verify: input.verify, via: input.via }])) };
      // 엣지가 자기 등록부의 값을 가릴 지문의 열쇠 · 재검증이면 계정마다 덮어도 되는 값의 지문(unsaved.js edgeMarks) — 변경 · 첫 검증에는 싣지 않는다(언제나 저장). 첫 검증에는 바꾸기 전 값들의 지문을 따로 싣는다(firstMarks)
      if (tells) {
        secret.others = true;   // 이 엣지가 적지 못하는 자리에 남은 옛 값도 서버마다 알려 달라(그 칸을 모르는 옛 엣지는 수만 알린다)
        const again = send.filter((x) => sentRows.has(x.t.key)); const m = await U.edgeMarks(again.length ? again.map((x) => ({ key: x.t.key, told: U.toldHere(x.t), accounts: (x.wire || x.input.verify).map((v) => v.account) })) : null);
        if (m.key) secret.markKey = m.key;
        for (const [key, over] of m.over || []) secret.targets[key].over = over;
        if (m.key && mode === 'verify') for (const [key, was] of await U.firstMarks(m.key, send.filter((x) => !sentRows.has(x.t.key)).map((x) => ({ key: x.t.key, combo: x.t.combo, accounts: (x.wire || x.input.verify).map((v) => v.account) })), cands)) secret.targets[key].was = was;   // 뒤늦은 확정 — 엣지는 바꾸기 전의 값을 모른다
      }
      // 엣지가 자기 등록부로 수집하는 법인: 검증된 서버의 저장 값은 엣지가 그 묶음이 이미 받은 값으로 갱신한다(새 값을 따로 내려보내지 않는다 — B13)
      // 재검증은 엣지의 값이 바꾸기 전의 값일 때만 다시 저장하게 한다(secret 의 over — 계정마다 덮어도 되는 값의 지문). 그 칸을 모르는 옛 엣지는 예전처럼 전부 저장한다
      const r = await enqueueEdgeJob(agent, mode, { targets: pub, credSync: set.credSync !== false, ...(run?.pass ? { pass: run.pass } : {}), ...(opts?.auto === true ? { periodic: true } : {}), ...(splitOn(op) && mode !== 'precheck' ? { split: true } : {}), ...(mode === 'verify' && !opts?.re ? { first: true } : {}) }, secret, {
        concurrency: set.concurrency, tag: op.id,
        // 줄 서 있다가 나가는 묶음: 인출 직전에 멈춤 · 설정 · 허용 시간 창을 다시 본다(넣을 때의 판정으로 최대 15분 뒤에 나가지 않게)
        guard: bindMode(() => {   // 엣지의 요청 안에서 불린다 — 이 회차의 저장소 · 설정을 보게 묶는다
          if (run.stop) return HALT_TEXT;
          try { if (strayed(run, send.map((x) => x.t), true).length) return '도는 사이에 실행할 곳이 바뀌었습니다(다시 시작하면 지금 담당으로 정합니다)'; } catch { return '담당 엣지를 다시 확인하지 못했습니다(등록부를 읽지 못함)'; }
          if (mode === 'verify') return null;
          const cur = liveOp(op).cfg.settings;
          if (settingsLoadError()) return '설정 파일을 읽지 못해 보내지 않았습니다';
          return mode === 'change' && send.some((x) => !windowOpen(cur, corpsOf(x.t))) ? '변경 허용 시간이 지났습니다' : null;
        }),
        beforeStart: bindMode(markStarted),
      });
      if (r.ok && r.result?.credsync) {
        const cs = r.result.credsync; run.edgeSums.set(agent, addCredSync(run.edgeSums.get(agent), cs));
        if (cs.unsaved) run.told.add(agent);
        if (cs.unsaved) await U.noteEdge(op.id, new Map(send.map((x) => [x.t.key, new Set(mode === 'change' ? Object.keys(x.input.plan) : (x.wire || x.input.verify).map((v) => v.account))])), r.result.results, cs.unsaved, cs.was, agent, new Set(send.filter((x) => x.input._late).map((x) => x.t.key)));
        // 그 엣지가 바꾼 비밀번호를 자기 등록부에 적지 못했다 — 다음 묶음의 장비를 더 바꾸지 않는다(이 법인만 · 바꾼 것은 재검증이 다시 저장한다)
        if (mode === 'change' && cs.failed > 0) { edgeUnsaved = true; run.edgeBad.push(`${edgeBadHead(agent)} ${opts?.more ? '이 법인의 다음 서버는 바꾸지 않았습니다' : '재검증이 필요합니다'}`); }
        showNote(db, op.id, run);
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
        dropHoldsSync(db, batch);   // 로그인 시도의 수는 늘 엣지의 회신으로 센다 — 이 회신은 '아무것도 넣지 않았다' 이다(바뀌었는지는 별개다: 상태는 '결과 모름' 으로 둔다)
        noteProblem(db, op.id, run, ofEdge(agent, '엣지가 시작 승인 뒤 시작하지 않았다고 알렸습니다 — 그 서버는 검증으로 확인하세요'));
      } else if (notSent) {
        ok = false; edgeSettle?.([...sentRows.values()].flat(), { unsent: true });
        dropHoldsSync(db, batch);   // 서버에 아무것도 보내지 않았다
        if (mode === 'change') {
          for (const x of send) for (const a of Object.keys(x.input.plan)) await L.unmarkSent(op.id, x.t.key, a);
          db.tx(() => { for (const x of send) db.run("UPDATE op_targets SET state = 'pending', sent_at = ?, started_at = ? WHERE op_id = ? AND key = ?", x.t.sent_at ?? null, x.t.started_at ?? null, op.id, x.t.key); });
          if (r.code === 'edge-old') { refused = true; leaveOut(db, op.id, send.map((x) => x.t), 'edge-old'); }   // 그 엣지가 받지 못하는 서버만 뺀다 — 뒤의 서버는 이어 간다
        }
        noteProblem(db, op.id, run, ofEdge(agent, edgeRefused ? '엣지가 요청 시한이 지나 시작하지 않았습니다' : r.reason));
      } else {
        edgeUnknown = true;
        // 엣지가 보낸 사유 문구는 싣지 않는다(정제 밖 — 고정 문구만)
        noteProblem(db, op.id, run, ofEdge(agent, edgeRefused ? `엣지가 실행 오류로 회신했습니다${mode === 'change' ? ' — 바뀌었는지는 검증으로 확인하세요' : ''}` : r.reason));
      }
    }
  }
  const back = now();   // 답을 기다리기를 그친 때 — 보류의 시각이다(holds.js). 이 묶음에서 값이 확정되는 시각보다 늦지 않다: 늦으면 같은 묶음에 남은 실패가 '확정된 뒤의 실패' 로 읽힌다(ledger.autoHold)
  const clean = sanitizeResults(mode, results, inputs.map((x) => x.t.key), { local: exec === 'local' });
  // 결과의 확정(outcome.js 하나 — v3.141): 로컬 · 새 엣지 · 옛 엣지의 결과가 같은 판정을 지난다. 원장 · 대상 행 · 메모 판정은 이 뒤의 결과만 본다
  for (const x of inputs) { const r = clean.get(x.t.key); if (r) clean.set(x.t.key, mode === 'precheck' ? settlePrecheck(x.input, r) : mode === 'change' ? settleChange(x.input, r) : settleVerify(wireOf(x), r)); }
  // '다른 통로에서 이미 변경됨' 메모를 붙일 대상 — 정제한 결과로 묶음 전체를 한 번에 판정한다(로컬 · 새 엣지 · 옛 엣지 결과가 같은 길 · 인증 없음)
  //   검증은 새 값이 거부된 계정으로 본다(재검증은 짝이 **뒤에** 바꾼 계정일 때만)
  const full = new Map(clean);   // 넣지 않은 계정의 판정까지 더한 결과(시도의 보류는 보낸 것만의 결과 `clean` 으로 거둔다)
  for (const x of inputs) {
    if (edgeSettle && ok) settleReverifySent(edgeSettle, x.input, sentRows.get(x.t.key), clean.get(x.t.key));
    const hold = held.get(x.t.key); if (!hold) continue;
    const res = clean.get(x.t.key); const own = hold.some((a) => a.state === 'check') ? 'check' : 'verify-pending';
    if (res) full.set(x.t.key, { ...res, accounts: [...(Array.isArray(res.accounts) ? res.accounts : []), ...hold], state: res.state === 'changed' || own === 'check' ? own : res.state });
    else if (!send.includes(x)) full.set(x.t.key, { key: x.t.key, state: own, accounts: hold, attempts: [], attemptsAll: true, ms: null });   // 서버에 넣은 것이 없다
  }
  const hints = await twinHints(op, inputs.map((x) => ({ t: x.t, res: full.get(x.t.key), re: reOf(x) })).filter((p) => p.res), { past: mode === 'precheck', verify: mode === 'verify' });
  const again = mode === 'verify' ? await saveAgainIn(op, inputs.filter((x) => reOf(x) && ok).map((x) => ({ t: x.t, res: full.get(x.t.key) })), run) : new Map();
  for (const x of inputs) {
    let res = full.get(x.t.key);
    if (!res) {
      if (mode === 'verify' && reOf(x) && (!send.includes(x) || ok)) await applyReverify(op, x.t, null, { auto: opts?.auto === true, seen: opts?.seen }, x.input);   // 보낼 것이 없었거나 엣지가 회신하지 않았다 — 상태는 두고 메모로 말한다
      if (!send.includes(x) || !ok) continue;                         // 보내지 않았다
      if (mode === 'precheck' && edgeUnknown && x.t.pre_state !== 'pending') db.run("UPDATE op_targets SET pre_state = 'unreachable', pre_reason = 'edge-unknown', pre_at = ? WHERE op_id = ? AND key = ?", now(), op.id, x.t.key);   // 가져간 뒤 결과를 보내지 않았다 — 예전에는 아무 표시가 없었다(앞서 통과한 결과는 지우지 않는다)
      if (mode !== 'change') continue;                                // 점검 · 검증은 결과가 없으면 그대로 둔다(지어내지 않는다)
      res = { key: x.t.key, state: 'sent', reason: afterGo ? 'edge-after-go' : edgeUnknown ? 'edge-unknown' : 'internal', attempts: [], ms: null, survey: null, accounts: [], sentAccounts: [], keepSent: true };
    }
    try {
      const guest = x.t.channel === 'guest'; const had = guest && leftMemoIn(db, op.id, x.t.key).had;
      if (mode === 'precheck') await applyPrecheck(op, x.t, res, { rootFp: x.input.rootTries?.find((r) => r.cur === true)?.fp || '', hint: hints.get(x.t.key) || '', memo: x.other ? heldMemo(x.other) : op.kind === 'esxi' && res.survey?.isAdmin === false ? ESXI_ROLE_MEMO : '' });
      else if (mode === 'change') await applyChange(op, x.t, x.input, res, { memo: [x.input._twinDone, afterGo ? AFTER_GO_MEMO : ''].filter(Boolean).join(' · '), hint: hints.get(x.t.key) || '', due, at: stamp(run), run, split: opts?.split || null });
      else await applyVerify(op, x.t, res, { ...opts, due, run, hint: hints.get(x.t.key) || '', again: again.get(x.t.key) || [] }, x.input);
      if (guest) putLeftMemo(db, op.id, x.t, had, res);
      if (loggedIn(res) && asListed(run, x.t)) putPlace(db, x.t.key, x.t.exec);
      if (send.includes(x) && clean.has(x.t.key)) settleHolds(db, batch, op, mode, x, wireOf(x), clean.get(x.t.key), back);   // 시도 기록을 남긴 뒤에 거둔다
    } catch (e) {
      console.warn(`[pwrotate] 결과 반영 실패(${mode}): ${String(e?.code || e?.message || e).slice(0, 120)}`);
      if (mode === 'change') db.run("UPDATE op_targets SET state = 'sent', reason = 'internal', done_at = ? WHERE op_id = ? AND key = ? AND state = 'running'", stamp(run), op.id, x.t.key);
      noteProblem(db, op.id, run, `결과를 기록하지 못한 서버가 있습니다 — ${mode === 'change' ? '그 서버는 검증으로 확인하세요' : '그 서버를 다시 확인하세요'}`);
    }
  }
  touchHoldsSync(db, batch, back);
  if (mode === 'precheck') countGuess(run, send, clean);
  await syncBatch(op, db, due, run);
  return (ok || refused) && !edgeUnknown && !edgeUnsaved;   // 승인 뒤 '시작 안 함' · 회신 없음 · 실행 오류 · 엣지가 저장하지 못함 — 이 법인 엣지와의 통신이 어긋났다. 이 법인은 여기서 멈춘다(다음 묶음을 잇지 않는다 — 잇달아 '결과 모름' 을 만들지 않게)
}
/** 이 결과가 그 서버에 로그인됐다고 말하는가(순수) — 어느 계정 · 어느 값으로든. 재검증 · 옛 판의 검증은 시도 줄이 아니라 계정의 답(login)으로 말한다. */
export const loggedIn = (res) => [...(res?.attempts || []).map((a) => a?.result), ...(res?.accounts || []).map((a) => a?.login), res?.via?.login].includes('ok');
/** 이 결과를 낸 곳이 **등록이 지금 말하는 곳**인가 — 등록은 다른 곳을 말하는데 써 온 곳에서 이어 간 것(`execNow` 의 line)은 아니다: 그 사이 만든 회차가 적은 곳을 앞 회차가 되돌리지 않는다. 모르면 아니다. */
const asListed = (run, t) => { try { const to = run.where?.ask(t, run.where.as(t)); return !!to && !to.reason && !to.line && sameExec(to.exec, t.exec); } catch { return false; } };
/** 결과를 받은 서버의 보류를 거둔다 — 결과가 말하는 실패만 남기고(`tallyOf`), 맞다고 확인된 계정은 앞 묶음의 것까지 지운다. */
function settleHolds(db, batch, op, mode, x, input, res, at) {
  const { ok, keep } = tallyOf(mode, input, res, x.planFps || null);
  db.tx(() => settleHoldsSync(db, batch, op.id, x.t.key, keep, ok, at));
}

/** 차단기가 끝에서부터 읽는 건수의 여유 — 연속 실패 문구의 대수는 (연속 기준 + 이 값)에서 멈춘다(그 전에 이미 선다). */
export const BREAKER_TAIL_EXTRA = 64;
const NOT_COUNTED = "('unreachable','excluded','skipped','sent','verify-pending')";   // `classify.BREAKER_SKIP` 과 같은 목록(시험이 대조한다)

/**
 * 차단기 입력(집계) — 이번 실행(since 이후)에 이 단계에서 끝난 서버를 **행으로 읽지 않고** 센다.
 *  · groups: 상태 · 사유별 대수(집계 함수는 한 문장에 COUNT 하나 — perf-db 규칙).
 *  · tail: 실패로 세는 상태(닿지 못함 · 제외 · 건너뜀 · 결과 모름 · 검증 대기 제외)의 **최근** 행(끝난 순서의 역순 · 연속 기준 + 여유까지만).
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
export function breakerVerdictAgg({ groups = [], tail = [] } = {}, { consecutive = 3, sameReason = 5, minSample = 10, failPct = 30, pendingOk = false } = {}) {
  const bad = (st) => st === 'check' || st === 'reverted' || st === 'failed' || st === 'mismatch';
  const skip = (st) => BREAKER_SKIP.has(st);
  let run = 0;
  for (const r of tail) { if (skip(r.state)) continue; if (!bad(r.state)) break; run += 1; }
  if (run >= consecutive) return { trip: true, why: 'consecutive', n: run };
  let total = 0; let counted = 0; let fails = 0; let unreach = 0; let unknown = 0; let waiting = 0; const byReason = new Map();
  for (const g of groups) {
    const n = Number(g.n) || 0; total += n;
    if (g.state === 'unreachable') unreach += n; else if (g.state === 'sent') unknown += n; else if (g.state === 'verify-pending') waiting += n;
    if (skip(g.state) || breakerNeutral(g)) continue;   // 닿지 못함 · 제외 · 건너뜀 · 결과 모름 · 검증 대기 · '다른 통로에서 이미 변경됨' 메모가 붙은 불일치 — 실패로도 성공으로도 세지 않는다(전체 대수에는 들어간다)
    counted += n;
    if (bad(g.state)) { fails += n; if (g.reason) byReason.set(g.reason, (byReason.get(g.reason) || 0) + n); }
  }
  for (const [reason, n] of byReason) if (n >= sameReason) return { trip: true, why: 'same-reason', reason, n };
  if (counted >= minSample && (fails * 100) / counted > failPct) return { trip: true, why: 'rate', n: fails, of: counted };
  const dark = unreach + unknown + (pendingOk ? 0 : waiting);
  if (total >= minSample && dark * 2 > total) return { trip: true, why: 'unreachable', n: dark, of: total, unreach, unknown, waiting };
  return { trip: false };
}
/** 차단기가 선 까닭(회차 메모 — 고정 문구 · 대수). 같은 원인은 화면이 쓰는 사유 라벨로 적는다(예전에는 사유 코드가 그대로 보였다). */
export function breakerText(v) {
  if (v.why === 'consecutive') return `차단기: 연속 ${v.n}대 실패 — 멈췄습니다`;
  if (v.why === 'same-reason') return `차단기: 같은 원인(${REASONS[v.reason] || v.reason}) ${v.n}대 — 멈췄습니다`;
  if (v.why === 'rate') return `차단기: 실패 ${v.n}/${v.of}대 — 멈췄습니다`;
  const part = [[v.unreach, '닿지 못함'], [v.unknown, '결과 모름'], [v.waiting, '검증 대기']].filter(([n]) => n > 0).map(([n, t]) => `${t} ${n}대`).join(', ');
  return `차단기: 끝난 ${v.of}대 가운데 절반 넘게 확인하지 못했습니다(${part}) — 멈췄습니다. 통로와 망을 확인하세요`;
}

/* ── 사전 점검의 차단기(v3.141 H4) ──────────────────────────────────────────
 * 후보가 통하는지 보며 간다 — 한 법인에서 로그인이 **한 대도** 되지 않고 거부만 N대(차단기의 최소 표본 `minSample`) 쌓이면 그 법인의 점검을 멈춘다(다른 법인은 계속한다).
 * 왜: 후보가 통째로 틀렸거나 로그인 계정이 여러 서버가 나눠 쓰는 디렉터리 계정이면 서버마다의 시도 상한으로는 막지 못한다(재현 — 거부가 서버 수만큼 한 계정에 쌓여 잠기고, 잠긴 동안 넣은 맞는 값까지
 *   '거부된 값' 으로 적혔다). 이 계정이 디렉터리 계정인지는 들어가 보기 전에는 알 수 없다 — 그래서 '한 대도 되지 않는다' 로 판단한다.
 * 멈춘 법인은 회차에 적어 두고(`cfg.guess`), 다시 점검하면 그 법인은 멈추지 않고 끝까지 간다(메모를 보고 누른 것이다 — 막다른 길을 만들지 않는다). 이번에 점검하지 않는 법인의 표지는 그대로 둔다.
 * 이 회차에서 앞서 통과한 서버가 있는 법인은 멈추지 않는다(v3.141 — 재현 h3: 몇 대가 이미 통과했는데 실패한 서버만 다시 점검하자 '한 대도 되지 않는다' 며 멈췄다).
 *
 * 같은 셈을 **로그인 계정마다** 한 번 더 한다(2차 반증 YC-3 — 재현 y12: 한 법인에서 한 대가 root 로 통과하자, 함께 적은 디렉터리 계정 하나에 틀린 값이 서버 수만큼(60대에 59번) 쌓였다. 법인 스물에 나뉘면 법인마다 10번씩 200번이었다).
 *  · 이 점검에서 한 대도 로그인되지 않고 거부만 N대 쌓인 계정에는 이 점검이 끝날 때까지 더 넣지 않는다(법인을 가로질러 센다 — 디렉터리 계정은 하나다). 다른 계정의 후보는 계속 넣고, 한 번이라도 통한 계정은 멈추지 않는다.
 *  · 서버마다 따로 있는 기본 계정(root · Windows 의 Administrator)은 이렇게 세지 않는다: 거부가 여러 서버에 걸쳐 한 계정에 쌓이지 않고, 세면 root 만 쓰는 회차에서 한 법인의 거부가 다른 법인의 점검까지 멈춘다
 *    (이름만 적은 Administrator 는 그 서버의 로컬 계정이다 — 도메인 컨트롤러에서는 도메인의 것이지만 한 도메인에 몇 대다).
 *  · 넘칠 수 있는 대수: 이미 보낸 묶음은 거두지 못한다 — 나란히 도는 실행 위치(최대 `GROUP_PARALLEL` 곳) × 묶음 크기까지.
 */
const ownEach = (family, a) => accountKey(family, a) === (family === 'windows' ? 'administrator' : 'root');
function countGuess(run, sent, clean) {
  for (const x of sent) {
    const att = (clean.get(x.t.key)?.attempts || []).filter((a) => a.account !== 'su:root' && (a.result === 'ok' || a.result === 'reject'));
    if (!att.length) continue;   // 닿지 못함 · 답을 받지 못함은 아무것도 알려 주지 않는다
    let c = run.guess.get(x.t.corp); if (!c) run.guess.set(x.t.corp, c = { ok: 0, bad: 0, more: 0 });
    if (att.some((a) => a.result === 'ok')) c.ok += 1; else { c.bad += 1; if (x.input.budgetHit && !x.input._cut) c.more += 1; }   // more — 거부됐지만 시도 횟수를 다 써 아직 넣지 않은 후보가 남은 서버(‘모두 거부’ 가 아니다). 멈춘 계정의 후보만 뺀 서버(_cut)는 아니다: 시도 창을 기다리지 않고 다시 누르면 넣는다(`haltAccText` 가 말한다)
    const by = new Map(); for (const a of att) if (!ownEach(x.input.family, a.account)) { const k = accountKey(x.input.family, a.account); by.set(k, by.get(k) || a.result === 'ok'); }
    for (const [k, ok] of by) { let a = run.accs.get(k); if (!a) run.accs.set(k, a = { ok: 0, bad: 0, left: 0 }); if (ok) a.ok += 1; else if (!run.guessAck.has(x.t.corp)) a.bad += 1; }
  }
}
/** 이 점검에서 멈춘 계정의 후보를 이 서버의 입력에서 뺀다 → 넣을 후보가 하나도 남지 않았는가. 다른 계정의 후보가 남았으면 그것만 넣는다(다 거부돼도 사유는 '더 넣지 않음' 이다 — 다시 점검하면 이어서 넣는다). */
function dropHalted(run, t, input, minSample) {
  if (run.guessAck.has(t.corp)) return false;                  // 메모를 보고 다시 누른 법인은 끝까지 간다
  const halted = (x) => { const a = run.accs.get(accountKey(input.family, x.account)); return a && !a.ok && a.bad >= minSample ? a : null; };
  const out = new Set((input.tries || []).map(halted).filter(Boolean)); if (!out.size) return false;
  for (const a of out) a.left += 1;
  input.tries = input.tries.filter((x) => !halted(x)); if (!input.budgetHit) { input.budgetHit = true; input._cut = true; }
  return !input.tries.length;
}
/** 묶음이 끝날 때마다 — 새로 멈출 법인 · 후보를 빼기 시작한 계정이 있으면 표지를 남긴다. */
function haltGuess(db, op, run, chunk, minSample) {
  let more = false;
  for (const t of chunk) {
    const c = run.guess.get(t.corp);
    if (!c || c.ok || c.bad < minSample || run.halted.has(t.corp) || run.guessAck?.has(t.corp)) continue;
    run.halted.set(t.corp, { name: jparse(t.ref, {}).corpName || t.corp || '법인 미지정', bad: c.bad, more: c.more, left: 0 }); more = true;
  }
  if (more) patchCfg(db, op.id, { guess: { ...run.guessKeep, ...Object.fromEntries([...run.halted].map(([k, h]) => [k, h.bad])) } });
  const held = [...run.accs].filter(([, a]) => a.left);
  if (held.length !== (run.accMarks || 0)) { run.accMarks = held.length; patchCfg(db, op.id, { guessAcc: Object.fromEntries(held.map(([k, a]) => [k, a.bad])) }); }
  if (more || held.length) showNote(db, op.id, run);
}
function haltText(run) { return [haltCorpText(run), haltAccText(run)].filter(Boolean).join(' · '); }
function haltAccText(run) {
  const held = [...(run.accs || [])].filter(([, a]) => a.left); if (!held.length) return '';
  const names = held.slice(0, 3).map(([k, a]) => `${k}(${a.bad}대 거부 · ${a.left}대에 넣지 않음)`).join(', ') + (held.length > 3 ? ` 외 ${held.length - 3}개` : '');
  return `로그인 계정 ${names}: 먼저 점검한 서버에서 모두 거부돼 더 넣지 않았습니다 — 여러 서버가 함께 쓰는 계정이면 잠길 수 있습니다. 후보와 로그인 계정을 확인하세요. 그대로 계속하려면 점검을 다시 누르세요`;
}
function haltCorpText(run) {
  const all = [...run.halted.values()]; if (!all.length) return '';
  const sum = (k) => all.reduce((n, h) => n + h[k], 0); const names = all.slice(0, 3).map((h) => h.name).join(', ') + (all.length > 3 ? ` 외 ${all.length - 3}곳` : '');
  const more = sum('more') > 0; const said = more ? '거부' : '모두 거부'; const rest = more ? '시도 횟수를 다 쓴 서버의 남은 후보는 시도 창이 지난 뒤 다시 점검하면 넣습니다. ' : '';   // 넣지 않은 후보가 남았으면 ‘모두 거부’ 가 아니다(재현 6B-8 — 맞는 후보가 아직 나가지 않았는데 후보가 다 틀렸다고 읽혔다)
  if (!sum('left')) return `${names}: 점검한 ${sum('bad')}대에서 넣은 기존 비밀번호가 ${said}됐습니다 — ${rest}후보와 로그인 계정을 확인하세요`;   // 남은 서버가 없다 — 멈춘 것도, 다시 누를 것도 없다
  return `${names}: 먼저 점검한 ${sum('bad')}대에서 넣은 기존 비밀번호가 ${said}돼 점검을 멈췄습니다(남은 ${sum('left')}대에는 넣지 않았습니다) — ${rest}후보와 로그인 계정을 확인하세요. 그대로 계속하려면 점검을 다시 누르세요`;
}

/* ── 실행이 남기는 회차 메모 ────────────────────────────────────────────── */

/**
 * 이 실행의 메모(순수) — 멈춘 까닭 → 저장하지 못한 엣지 → 문제 → 보내지 못한 서버 → 저장 계정 순서(길면 뒤가 잘린다).
 * 엣지가 자기 등록부를 갱신한 결과는 **엣지마다 한 줄**로 합친다(묶음마다 한 줄이던 판은 세 줄이면 메모가 가득 차 엣지가 왜 못 가져갔는지가 밀려났다 — E8). 저장하지 못한 엣지가 없고 넷이 넘으면 모두 합쳐 한 줄이다.
 * base = 이 메모가 뒤에 붙을 앞 메모 — 거기 이미 있는 말은 뺀다(`saidIn`). 문제는 셋을 고르기 **전에** 뺀다: 고른 뒤에 빼면 새 문제가 ‘그 밖 N건’ 에 묻힌다. 담당을 맞춘 글은 문장마다 본다(엣지의 글은 괄호 안에도 가운뎃점이 있어 통째로만).
 */
function endNote(run, note, base = '') {
  const fresh = (x) => !!x && !saidIn(base, x);
  const sums = [...run.edgeSums].map(([agent, s]) => ({ bad: s.failed > 0, text: credSyncNote(s, agent) })).filter((x) => x.text);
  const bad = [...new Set([...run.edgeBad, ...sums.filter((x) => x.bad).map((x) => x.text)])].slice(0, 10); const good = sums.filter((x) => !x.bad).map((x) => x.text);
  const u = edgeLines(run.edgeNotes).map((x) => (EDGE_NAME.test(x) ? [x] : x.split(' · ')).filter(fresh).join(' · ')).filter(Boolean);
  const extra = u.slice(0, 3).join(' / ') + (u.length > 3 ? ` / 그 밖 ${u.length - 3}건` : '');
  const win = run.windowSkipped ? `허용 시간 밖 ${run.windowSkipped}대는 넣지 않았습니다` : '';
  const stray = run.strays ? `도는 사이에 실행할 곳이 바뀐 서버 ${run.strays}대에는 보내지 않았습니다 — ${run.mode === 'precheck' ? '다시 점검하면' : run.mode === 'verify' ? '다시 검증하면' : '이어서 시작하면'} 지금 담당으로 다시 정합니다` : '';
  const kept = run.splitLeft ? `비밀번호는 바뀌지 않았고 이 서버만의 비밀번호가 남은 서버 ${run.splitLeft}대(접속은 그대로 됩니다)` : '';
  return [note, haltText(run), ...bad, extra, stray, run.left, win, kept, ...(good.length > 3 ? [credSyncAll([...run.edgeSums.values()].filter((s) => !s.failed))] : good)].filter(fresh).join(' · ').slice(0, NOTE_MAX);
}
const EDGE_NAME = /^법인 엣지 (‘[^’]*’)/;
/**
 * 엣지의 문제 글(순수) — 까닭이 같은 엣지는 한 줄로 합치고(이름은 셋까지), **결과를 모르는 것**(‘검증으로 확인’ 하라는 글)을 맨 앞에 둔다. 셋까지만 싣는 자리가 같은 까닭의 글로 차, 서버가 바뀌었는지 모르는 엣지의 말이 ‘그 밖 N건’ 에 묻혔다(8차 재현).
 *   ‘가져가지 않았습니다(마지막 인출 N초 전)’ 은 엣지마다 시각이 달라 합쳐지지 않는다 — 그 시각이 그 엣지의 사정이다(방금이면 바쁜 것이고 오래됐으면 꺼진 것이다). 묻히는 것은 차례가 막는다.
 */
function edgeLines(notes) {
  const by = new Map(); for (const x of notes) { const why = x.replace(EDGE_NAME, '‘’'); by.set(why, [...(by.get(why) || []), x]); }
  const lines = [...by].map(([why, all]) => { if (all.length < 2) return all[0]; const more = all.length - 3; const rest = why.slice(2);
    return `법인 엣지 ${all.slice(0, 3).map((x) => EDGE_NAME.exec(x)[1]).join(', ')}${more > 0 ? ` 외 ${more}곳${rest.replace(/^ 가 /, '이 ').replace(/^ 의 /, '의 ')}` : rest}`; });
  const unsure = (x) => x.includes('검증으로 확인'); return [...lines.filter(unsure), ...lines.filter((x) => !unsure(x))];
}
/** 물려받는 메모에서, 이번에 다시 답한 엣지의 앞 저장 요약을 거둔다(모두 저장한 뒤에도 ‘실패 3’ 이 남았다). */
function dropAnswered(text, run) {
  const again = [...run.edgeSums.keys()].map(credSyncHead); if (!again.length) return text;
  return String(text || '').split(' · ').filter((x) => !again.some((h) => x.startsWith(h)) && !CREDSYNC_ALL.test(x)).join(' · ');
}
/* 바꾼 비밀번호를 저장하지 못해 멈춘 까닭 — 포탈 · 법인 엣지. 재검증이 모두 저장하면 거둔다(`dropStored`). */
const STOPPED = '멈췄습니다'; const STORE_STOP = `포탈에 저장할 수 없어 ${STOPPED}: `; const UNSAVED_STOP = '바꾼 비밀번호를 저장하지 못한 서버가 생겼습니다.';
const edgeBadHead = (agent) => `법인 엣지 ‘${agent}’ 가 바꾼 비밀번호를 자기 등록부에 저장하지 못해`;
/**
 * 물려받는 메모에서, 저장이 끝난 ‘저장하지 못해 멈췄습니다’ 를 거둔다 — 저장하는 곳마다 따로 본다(`run.stored.todo` = 이 재검증이 끝났을 때 다시 저장할 것이 남은 곳). 법인 엣지의 것은 그 엣지가 이번에 서버마다 답했을 때만이다(어느 서버인지 꼽지 못하는 옛 엣지는 모른다). 사람이 직접 넣을 서버는 막지 않는다 — 다시 저장할 일이 아니고, 따로 센다.
 *   6차 반증 F3 재현: 안내대로 재검증해 모두 저장한 뒤에도 남아, 맨 위 안내가 ‘아래 사유를 먼저 확인하세요’ 라며 끝난 일을 가리켰다.
 * @returns {{note:string, stop:boolean}} stop = 회차를 멈춘 그 까닭을 거뒀다
 */
function dropStored(text, run) {
  if (!run.stored) return { note: text, stop: false };
  const heads = [...run.told].filter((a) => !run.edgeSums.get(a)?.failed && !run.stored.todo(a)).map(edgeBadHead); const here = !run.stored.todo(); let stop = false;
  const note = String(text || '').split(' · ').filter((x) => { if (here && x.startsWith(STORE_STOP + UNSAVED_STOP)) { stop = true; return false; } return !heads.some((h) => x.startsWith(h)); }).join(' · ');
  return { note, stop };
}
/** 앞 메모에 이미 있는 말인가(순수) — 구분 글자(‘ · ’ · 문제 칸의 ‘ / ’)까지 맞아야 같은 말이다: 앞부분만 같은 글(변경 때의 ‘결과를 보내지 않았습니다 — 바뀌었는지 …’)이 있다고 이번 검증의 같은 일을 빼지 않는다. */
const saidIn = (base, x) => { const flat = (s) => ` · ${s} · `.replaceAll(' / ', ' · '); return flat(base).includes(flat(x)); };
/** 앞 메모 뒤에 이 실행의 메모를 잇는다(이미 들어 있으면 그대로). */
const joinNote = (base, own) => (!own || saidIn(base, own) ? base : [base, own].filter(Boolean).join(' · ')).slice(0, NOTE_MAX * 2);
/**
 * 실행 밖에서 회차 메모를 고친다(동기) — 다음 점검 · 검증이 물려받는 몫(`_kept`)도 함께 고친다. 회차 줄만 고치면 앞 점검이 남긴 메모까지 물려받는다(`endState` 가 '밖에서 바뀐 메모' 로 읽는다).
 * @param {(note:string) => string} edit 순수 함수
 */
function editNote(db, id, edit) {
  const was = db.get('SELECT note FROM ops WHERE id = ?', id)?.note || ''; const next = edit(was); if (next === was) return;
  const k = _kept.get(id); if (k?.shown === was) _kept.set(id, { ...k, note: edit(k.note), shown: next });
  setOpSync(db, id, { note: next });
}
/*
 * 없어진 승인 요청의 메모(3차 반증 ZE-3 재현 — 무효가 된 요청은 승인 상자만 사라지고, 요청한 사람은 까닭을 알 수 없었다). 새 요청을 내거나 단계를 시작하면 거둔다.
 */
const GONE_HEAD = '승인 요청이 없어졌습니다('; const GONE_NOTE = /(?:^| · | \/ )승인 요청이 없어졌습니다\([^()]{0,300}(?:\)|$)/g;
const dropGoneNote = (note) => String(note || '').replace(GONE_NOTE, '').replace(/^ (?:·|\/) /, '');
/** 앞 메모에 그 까닭을 붙인다(순수) — 앞 메모가 길어도 까닭은 잘리지 않는다. */
const withGone = (note, text) => (text ? joinNote(String(note || '').slice(0, NOTE_MAX * 2 - text.length - 3), text) : note);
/** 승인 요청을 지우고 까닭을 회차 메모에 남긴다(동기). 점검 · 검증이 도는 중이면 그 실행이 물려받은 몫에 붙인다(`run.gone`) — 회차 줄에만 적으면 실행의 끝이 덮고, 실행의 문제 메모에 넣으면 문제가 셋을 넘을 때 묻히고 다음 점검에서 사라졌다(4차 반증 4C-6). */
function voidApproval(db, op, why) {
  setOpSync(db, op.id, { approvals: null });
  const text = `${GONE_HEAD}요청한 사람 ${String(op.approvals?.requestedBy || '모름').replace(/[()·/]/g, ' ').slice(0, 64)} — ${why})`;
  const run = _runs.get(op.id); if (run) { run.gone = text; showNote(db, op.id, run); } else editNote(db, op.id, (note) => withGone(note, text));
}
/**
 * 엣지 묶음 하나의 이야기를 회차 메모에 옮길 글(순수) — 어느 엣지의 것인지 밝힌다: 이름 없이 ‘서버에는 아무것도 보내지 않았습니다’ 라고 하면 다른 서버를 이미 바꾼 회차 전체의 말로 읽힌다(7차 반증 재현 — 배포판에도 있다).
 *   멈추면서 거둔 묶음은 말하지 않는다: 멈춘 까닭은 이미 메모에 있고, 그것을 거둔 뒤에는 이 말만 남아 거짓이 됐다.
 */
const ofEdge = (agent, text) => { const s = String(text || ''); return !s || s.startsWith(HALT_TEXT) ? '' : s.includes(`법인 엣지 ‘${agent}’`) ? s : `법인 엣지 ‘${agent}’: ${s}`; };
/**
 * 도는 중에 생긴 문제를 회차 메모에 **바로** 적는다 — 예전에는 실행이 끝나야 보여, 한 법인의 엣지가 꺼진 것을 몇 시간 뒤에 알았다(v3.141 — E8). `updated_at` 은 올리지 않는다(화면이 대상 전체를 다시 읽는다).
 * 적지 못해도 실행은 계속한다(끝에서 다시 적는다).
 */
function noteProblem(db, opId, run, text) {
  if (!text || run.edgeNotes.includes(text)) return;
  run.edgeNotes.push(text);
  showNote(db, opId, run);
}
function showNote(db, opId, run) {
  const base = withGone(dropAnswered(run.base, run), run.gone);
  try { db.run("UPDATE ops SET note = ? WHERE id = ? AND status = 'running'", joinNote(base, endNote(run, run.note, base)), opId); } catch { /* 끝에서 다시 적는다 */ }
}
/** 끝난 시각 — 실행 안에서 되돌아가지 않는다(v3.141 — 재현: 시계가 뒤로 가면 끝난 서버가 '이번 실행 것이 아닌' 것이 되어 차단기가 서지 않았다). */
const stamp = (run) => (run.lastTs = Math.max(now(), (run.lastTs ?? run.startedAt) + 1));

/** 보내지 않은 서버를 단계에서 빼고 까닭을 적는다(대기 그대로 — `LEFT_SQL`). */
const leaveOut = (db, opId, list, why) => db.tx(() => { for (const t of list) db.run(LEFT_SQL, why, opId, t.key); });
/** 기록 번호가 등록 번호와 갈린 VM 인가(같은 번호를 다른 VM 이 이어 쓴다 — records.js). */
const renumbered = (t) => t.key.startsWith('vm:') && (jparse(t.ref, {}).reg || t.key) !== t.key;
async function execute(op, mode, rows, run, opts = {}) {
  const db = await pwDb();
  const { batchSize } = op.cfg.settings;
  // 검증도 후보를 연다(경유 계정의 옛 값 — 점검 ③-1). 닫힌 회차는 후보가 지워져 빈 목록이다. 열지 못하면 검증은 후보 없이 간다(변경 · 점검은 던진다).
  // 재검증도 후보를 연다(v3.141 — 재현: 로그인 계정을 바꾸지 않는 회차는 그 계정의 값이 원장에 없어, 열린 회차인데도 거쳐 들어갈 값을 못 찾아 root 로 직접 로그인하다 '확인하지 못함' 이 됐다). 닫은 회차에는 후보가 없다
  const cands = mode === 'verify' ? await openCandidates(op.id).catch(() => []) : await openCandidates(op.id);
  const groups = new Map();
  for (const t of rows) { if (!groups.has(t.exec)) groups.set(t.exec, []); groups.get(t.exec).push(t); }
  // v3.93 점검 ①-4(재현): 한 그룹이 던지면 poolRun 이 바로 거부돼 회차는 '멈춤' 으로 닫히는데 **다른 그룹은 계속 변경했다**(그 틈에 이어 하기 · 닫기가 열렸다).
  //   그룹마다 잡아서 전체를 멈추고(run.stop), 모든 그룹이 끝난 뒤에 첫 오류를 던진다.
  let firstError = null; const pause = createYielder();
  await poolRun([...groups.entries()], GROUP_PARALLEL, async ([exec, list]) => {
   try {
    // 같은 서버의 대상(짝)은 한 번에 하나만 — 잡지 못한 대상은 줄 끝으로 미룬다(앞쪽이 끝난 뒤에 돈다 · 다른 회차가 잡고 있으면 풀릴 때까지 기다린다)
    const queue = list.slice(); let dropped = 0;
    while (queue.length) {
      await pause();   // 접속하지 않고 끝나는 묶음(시도 상한 · 점검에서 멈춘 계정 · 보낸 계정이 없는 검증)이 수천 개 이어져도 이벤트 루프를 붙잡지 않게(2만 대 재현: 한 덩어리로 4.8초)
      if (run.stop) break;
      if (run.halted.size > dropped) {   // 점검을 멈춘 법인이 늘었다 — 이 줄에 남은 그 법인의 서버를 뺀다(대기로 남는다)
        dropped = run.halted.size;
        const keep = queue.filter((t) => { const h = run.halted.get(t.corp); if (h) h.left += 1; return !h; }); queue.length = 0; pushAll(queue, keep);
        if (!queue.length) break;
      }
      const cur = liveOp(op); const set = cur.cfg.settings;
      // 설정 파일을 읽지 못하는 동안에는 더 보내지 않는다(v3.141 B13) — 지금 적용할 허용 시간 창 · 시도 상한을 알 수 없다. 검증(다시 보내지 않는다)은 막지 않는다
      if (mode !== 'verify' && settingsLoadError()) { run.stop = true; run.note = '설정 파일을 읽지 못해 멈췄습니다 — 설정 탭에서 까닭을 확인한 뒤 이어서 시작하세요(보내지 않은 서버는 대기로 남습니다)'; break; }
      let chunk = queue.splice(0, batchSize);
      if (mode === 'change' && exec !== 'local' && splitOn(cur)) {   // 번호가 갈린 VM 은 따로 묶는다 — 옛 판본 엣지는 나누는 회차에서 그 묶음을 받지 않는다(edgeOps.js). 섞어 보내면 함께 묶인 서버까지 못 간다
        const old = chunk.filter((t) => tooOld(t, exec)); if (old.length) { leaveOut(db, op.id, old, 'edge-old'); noteProblem(db, op.id, run, `${OLD_EDGE_HEAD}에는 보내지 않았습니다 — 대기로 남습니다`); chunk = chunk.filter((t) => !old.includes(t)); }   // 앞 묶음이 거절되며 그 엣지의 판을 알았다
        const late = chunk.filter(renumbered); if (late.length && late.length < chunk.length) { pushAll(queue, late); chunk = chunk.filter((t) => !late.includes(t)); }
      }
      if (mode === 'change' && set.windows.length) {
        const out = chunk.filter((t) => !windowOpen(set, corpsOf(t)));
        if (out.length) {
          db.tx(() => { for (const t of out) db.run(`UPDATE op_targets SET ${OUT_OF_WAVE} WHERE op_id = ? AND key = ?`, op.id, t.key); });   // 허용 시간 밖 — 이 단계에서 뺀다(다음 단계가 다시 고른다)
          run.windowSkipped += out.length;
          chunk = chunk.filter((t) => !out.includes(t));
        }
      }
      let gone = []; try { gone = strayed(run, chunk); } catch { run.stop = true; run.note = WHERE_LOST_TEXT; break; }
      if (gone.length) {   // 상태는 두고 까닭만 남긴다 — 변경이면 이 단계의 '보내지 못한 서버' 로 남아 이어서 시작할 수 있다
        run.strays += gone.length; chunk = chunk.filter((t) => !gone.includes(t));
        if (opts.re) for (const t of gone) { putReverifyNote(db, op.id, t.key, `${REVERIFY_MISS}실행할 곳이 바뀜) ${stampZ()}`); opts.seen?.add(t.key); }
        showNote(db, op.id, run);
      }
      if (!chunk.length) continue;
      const near = await nearFinder(); const lock = lockServers(chunk, near);
      if (lock.later.length) pushAll(queue, lock.later);
      if (!lock.take.length) { await waitServers(lock.later, near); continue; }
      chunk = lock.take;
     let cut = null; let free = null;
     try {
      if (mode === 'change') {
        // 반증 3회차(재현): 도는 중에 저장 방식이 평문으로 바뀌거나 키가 바뀌면 변경은 나가는데 원장 반영이 실패했다 — 묶음을 보내기 전에 멈춘다
        const vs = await L.vaultOk(false);
        if (!vs.ok) { run.stop = true; run.note = '비밀 저장소를 쓸 수 없어 멈췄습니다 — 자격증명 저장 방식과 암호화 키를 확인하세요(보내지 않은 서버는 대기로 남습니다)'; break; }
        const moved = await movedVms(); const light = chunk.map((t) => lightRow(t, moved)); const planned = plannedOf(db, op.id, chunk.map((t) => t.key));
        const no = set.credSync === false ? null : await storeRefusal(light, { accountsOf: planned, split: splitOn(cur) });
        if (no) { run.stop = true; run.storeStop = no.reason; break; }
        const mine = demoChannelsInUse() ? [] : light;   // 데모 회차는 실제 서버 등록부에 표시도 줄도 남기지 않는다
        free = await holdServers(mine);
        // 공통 계정으로 붙는 서버는 바꾸기 전에 이 서버만의 비밀번호를 둔다(splitShared.js — 접속은 그대로다). 두지 못하면 바꾸지 않는다: 바꾸면 옛 공통 비밀번호가 다시 나가 그 계정을 쓰는 서버 전부의 수집이 멈춘다
        const other = otherValue(db, op.id, chunk); if (splitOn(cur)) { cut = await splitBefore(mine, planned, { other }); if (!cut.ok) { run.stop = true; run.storeStop = cut.reason; break; } if (cut.split.size) run.view = U.sharedView(true); }
        else if (splitMode(cur) === 'ask') { const u = await sharedUse(mine, planned, { other }); if (u.n + u.heldN) { run.stop = true; run.note = u.heldN ? SHARED_LATE_HELD(u) : SHARED_LATE_RUN; break; } }   // 시작할 때 본 것은 그때의 등록부다 — 보내기 직전에 다시 본다(나누는 회차는 위에서 묶음마다 본다)
      }
      let ok = false;
      try { ok = await runChunk(cur, mode, exec, chunk, cands, run, { ...opts, more: queue.length > 0, ...(cut?.split.size ? { split: cut.split } : {}) }); }
      finally { if (cut?.split.size) unsplit(db, op, cut, run); }
      if (mode === 'precheck') haltGuess(db, op, run, chunk, set.breaker.minSample);
      // 장비는 바뀌었는데 저장하지 못했다 — 다음 묶음의 장비를 더 바꾸지 않는다(판정이 통과한 뒤에 디스크가 찬 경우 등)
      if (mode === 'change' && run.unsaved) { run.stop = true; run.storeStop ||= UNSAVED_STOP; }
      if (!ok) break;                                                 // 이 법인 엣지가 가져가지 않는다 — 이 법인은 여기서 멈춘다
      if (mode === 'change') {
        // v3.93 점검 ①-3(재현 — 새 실패 없이 16번 눌러야 끝났다): 이번 실행에서 끝난 서버만 센다. 사람이 확인하고 이어 한 뒤에도 앞 실행의 실패가 남아 묶음 하나마다 다시 섰다.
        //   v3.94: 그 행을 전부 읽지 않는다(2만 대 × 묶음 수) — 상태 · 사유별 수(집계 한 문장)와 최근 몇 건(끝에서부터)만 읽어 같은 판정을 낸다.
        //   검증 대기(`pendingOk`): 새 값으로 다시 들어가 볼 수 없는 서버(인증서 미승인 장비 등)를 사람이 살펴보고 이어 했으면 그것만으로 다시 서지 않는다.
        const v = breakerVerdictAgg(breakerInput(db, op.id, op.wave, run.startedAt, set.breaker), { ...set.breaker, pendingOk: run.pendingOk === true });
        if (v.trip) { run.stop = true; run.trip = { why: v.why, at: now() }; run.note = breakerText(v); }
      }
     } finally { free?.(); lock.release(); }
    }
   } catch (e) { run.stop = true; if (!firstError) firstError = e; }
  });
  // 저장하지 못해 멈춘 회차의 메모 — 막힌 묶음의 수가 아니라 남은 서버를 말한다. 이미 바꿨는데 저장하지 못한 서버의 수는 메모에 적지 않는다(화면이 볼 때마다 센다 — unsaved.js)
  if (run.storeStop) { const n = db.get("SELECT COUNT(*) AS n FROM op_targets WHERE op_id = ? AND wave = ? AND state = 'pending'", op.id, op.wave)?.n || 0; run.note = [`${STORE_STOP}${run.storeStop}${n ? ` 아직 바꾸지 않은 서버 ${n}대는 대기로 남습니다.` : ''}`, run.note].filter(Boolean).join(' · '); }   // 차단기 · 사람의 멈춤이 함께 섰으면 그 까닭도 남긴다
  if (firstError) throw firstError;
}

/**
 * 실행이 끝난 회차의 상태 · 메모(순수에 가깝다 — `_kept` 만 고친다).
 *  · 변경 실행(prev 없음): 멈췄거나(차단기 · 사람 · 오류) 보내지 못한 서버가 남았으면 '멈춤'. 그 상태 · 메모는 **다음 변경 실행이 시작될 때까지** 남는다.
 *  · 점검 · 검증(prev 있음): 변경 실행이 남긴 상태 · 메모를 물려받고 이 실행의 메모는 뒤에 붙인다(v3.116 점검 A5 — 재현: 차단기로 멈춘 회차에서 점검 · 검증을 한 번 돌리면 '멈춤' 과 차단기 메모가 사라졌다).
 *    점검 · 검증이 남긴 메모 · 자기 오류로 멈춘 것은 다음 점검 · 검증이 물려받지 않는다(반증 F2 — 원인을 고치고 다시 돌렸는데 '멈춤' 과 옛 오류가 남았다).
 *  · 닫힌 회차(4차 L2 · I2): 상태 · 메모를 쓰지 않는다 — 실행 전 그대로다.
 */
function endState(id, run, note, prev) {
  if (prev?.closed) return {};
  const paused = !!((run.stop && note) || run.failed || run.left);
  if (!prev) { const own = endNote(run, note); _kept.set(id, { note: own, paused, shown: own, shownPaused: paused }); return { status: paused ? 'paused' : 'idle', note: own, trip: run.trip || null }; }
  const k = _kept.get(id); const was = { note: prev.note || '', paused: prev.status === 'paused' };
  const kept = k && k.shown === was.note && k.shownPaused === was.paused ? { note: k.note, paused: k.paused } : was; const done = dropStored(dropAnswered(kept.note, run), run);
  const more = done.stop && (run.stored.waits || run.stored.trip || done.note.includes(STOPPED));   // 멈춘 까닭이 더 있거나(차단기 · 사람 …) 그 단계에 아직 보내지 않은 서버가 있으면 ‘멈춤’ 은 그대로다
  const base = { paused: kept.paused && (!done.stop || more), note: withGone(done.note, run.gone) };
  const text = joinNote(base.note, endNote(run, note, base.note)); const stopped = paused || base.paused;
  _kept.set(id, { ...base, shown: text, shownPaused: stopped });
  return { status: stopped ? 'paused' : 'idle', note: text, ...(run.phase ? { phase: run.phase } : {}) };
}
/** 저장하지 못한 서버를 지금 등록부와 견줘 다시 센다(실행이 끝날 때 · 닫을 때) — 모아 둔 게스트 설정을 먼저 쓰고, 적힌 것을 확인한 계정에 그 표지를 적는다. @returns {Promise<object>} `unsavedSummary` + todo = `todoAt` */
async function settleUnsaved(op) {
  flushGuestCopies();
  const map = await U.unsavedOf(op, { settle: true }); U.forgetView(op.id);
  return { ...U.unsavedSummary(map), todo: U.todoAt(map) };
}
/** 단계에 넣었으나 아직 보내지 않은 서버가 있는가. */
const stageWaits = async (opId) => !!(await pwDb()).get("SELECT 1 AS x FROM op_targets WHERE op_id = ? AND wave >= 0 AND state = 'pending' LIMIT 1", opId);
/**
 * @param {{status?:string, note?:string, closed?:boolean}|null} [prev] 점검 · 검증 실행이 시작하기 전의 회차 상태 · 메모(`endState`). 변경 실행은 주지 않는다.
 * @param {{since?:number, pendingOk?:boolean}} [o] since = 이 실행이 세는 끝난 시각의 시작(앞 실행이 남긴 가장 늦은 시각 뒤 — 시계가 뒤로 가도 앞 실행의 실패를 세지 않는다)
 */
function background(op, mode, fn, prev = null, { since = 0, pendingOk = false } = {}) {
  const t0 = now();
  // edgeBad = 저장하지 못해 멈춘 엣지(문제 · 저장 요약보다 먼저 — 법인이 여럿이면 잘려 아무 데도 남지 않았다) · edgeSums = 엣지별 저장 계정 요약 · view = 이 실행이 나눠 쓰는 저장처 사본
  const run = { stop: false, note: '', mode, edgeNotes: [], edgeBad: [], edgeSums: new Map(), guess: new Map(), halted: new Map(), told: new Set(), stored: null, windowSkipped: 0, splitLeft: 0, where: null, strays: 0, startedAt: Math.max(t0, since), base: prev?.note || '', pendingOk, view: U.sharedView(splitOn(op)),
    pass: `${op.id}:${mode}:${t0}` };   // 실행 한 번의 표지 — 게스트 계정 장부의 굳은 끊김은 식힘 뒤 실행마다 한 번(acctHold.holdGate). 비밀이 아니다(비밀번호에서 만든 값 없음)
  _runs.set(op.id, run);
  noteRunStart(op.id, mode, t0);   // v3.95: 도는 동안 자동 업그레이드 · 중앙 push 가 기다린다(upgrade/manager.js restartBlockers)
  const p = (async () => {
    let note = '';
    try { await fn(run); note = run.note; }
    catch (e) { note = `실행 중 오류로 멈췄습니다 — ${String(e?.expose ? e.message : (e?.code || '내부 오류')).slice(0, 160)}`; console.warn(`[pwrotate] ${mode} 실행 오류: ${String(e?.code || e?.message || e).slice(0, 160)}`); run.failed = true; }
    finally {
      if (mode !== 'precheck') await settleUnsaved(op).then(async (un) => { if (prev) run.stored = { todo: un.todo, waits: await stageWaits(op.id), trip: !!op.cfg.trip }; }).catch((e) => console.warn(`[pwrotate] 저장 계정 확인 실패: ${String(e?.code || e?.message || e).slice(0, 120)}`));   // 실행 표지를 거두기 전에(그 사이 다른 시작이 끼어들지 않게)
      // 끝을 쓴다 — '진행 중' 으로 남은 대상(던진 묶음 · 반영하지 못한 서버)의 정리와 회차 상태를 한 트랜잭션으로. '돌지 않음' 은 **쓴 뒤에** 알린다(그 사이에 다른 요청이 '진행 중인데 도는 것이 없는' 회차를 보지 않게).
      //   쓰지 못하면(저장 실패) 메모리에 두고, 저장이 다시 되면 상태 조회 · 틱 · 다음 동작이 쓴다(`healStuck`).
      const end = endState(op.id, run, note, prev);
      try { writeEnd(await pwDb(), op.id, end); perStore().ends.delete(op.id); }
      catch (e) { perStore().ends.set(op.id, end); console.warn(`[pwrotate] 실행의 끝을 기록하지 못했습니다(저장이 다시 되면 적습니다): ${String(e?.code || e?.name || 'error').slice(0, 60)}`); }
      _runs.delete(op.id); noteRunEnd(op.id);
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

/* ── 담당 엣지 맞추기 ───────────────────────────────────────────────────── */

let _execNow = execNow;
/** 테스트 전용 — 지금의 담당을 정하는 함수를 바꾼다(인자 없음 = 실제). 시험이 주입한 대상은 등록부에 없으므로 `_resetRunnerForTest` 가 '모름'(회차에 적힌 곳 그대로)으로 둔다. */
export const _setExecNowForTest = (fn = execNow) => { _execNow = fn; U._setDutyForTest(fn); };
const ROUTE_NAMES = 3;
const ROUTE_MS = 1_000;
const WHERE_LOST_TEXT = '담당 엣지를 다시 확인하지 못해 멈췄습니다(등록부를 읽지 못함) — 보내지 않은 서버는 그대로 남습니다';
/**
 * 도는 사이에 실행할 곳이 회차에 적힌 곳과 달라진 대상(시작할 때의 `routeNow` 뒤에 담당 · 등록 줄 · vCenter 의 등록 번호가 바뀐 것). 묶음을 만들 때(1초 안에 읽은 것은 다시 쓴다)와 **엣지가 가져가는 순간**(`fresh`)에 본다.
 *  · 왜(3차 반증 재현): 시작할 때 한 번만 맞추면, 단계가 도는 사이 그 이름의 엣지가 다른 법인을 맡게 됐을 때 남은 묶음이 그 법인의 망으로 갔다 — 같은 주소의 남의 서버 10대가 바뀌고 원장은 '검증됨' 이었다.
 *  · 보내지 않고 그대로 둔다. 다시 시작하면 `routeNow` 가 지금의 담당으로 정하고, 정할 수 없으면 그 사유를 적는다. 등록부를 못 읽으면 던진다(옛 위치로 보내지 않는다).
 */
function strayed(run, list, fresh = false) {
  const w = run.where; if (!w) return [];
  if (w.ask.again && (fresh || Math.abs(now() - w.ts) >= ROUTE_MS)) { w.ask = w.ask.again(); w.ts = now(); }
  return list.filter((t) => { const to = w.ask(t, w.as(t)); return !!to && (!!to.reason || !sameExec(to.exec, t.exec) || (!!to.vc && jparse(t.ref, {}).vcenterId !== to.vc)); });
}
/** 실행 위치 묶음의 이름(메모용): 엣지 kr1, 중앙 외 2곳. */
const placesText = (list) => { const n = [...new Set(list)].map((e) => (e === 'local' ? '중앙' : e.startsWith('edge:') ? `엣지 ${e.slice(5)}` : e)); return n.slice(0, ROUTE_NAMES).join(', ') + (n.length > ROUTE_NAMES ? ` 외 ${n.length - ROUTE_NAMES}곳` : ''); };
/**
 * 시작하기 직전 — 회차에 적힌 실행 위치를 **지금의 담당**으로 맞춘다(v3.141 반증 D-4).
 *  · 왜(재현 u08 · u12): 회차를 만든 뒤 담당 엣지가 바뀌면, 회차에 적힌 옛 엣지(이제 다른 법인의 것)로 후보 · 새 비밀번호가 갔다. 엣지를 교체한 법인에서는 결과를 모르는 서버를 확인할 길도 없었다.
 *  · 바뀐 서버는 새 담당으로 고쳐 적고 회차 메모에 남긴다. 어디서 실행할지 정할 수 없는 서버(`stuck`)에는 **보내지 않는다**: 점검은 '닿지 못함' 과 그 사유(까닭을 고친 뒤 다시 점검) · 변경은 대기로 두고 사유만(`LEFT_SQL`) ·
 *    검증은 상태를 두고(결과 모름은 결과 모름이다) 메모만 남긴다. 변경에서는 그 엣지의 판이 낮아 받지 못하는 서버(`unsendable`)도 같다.
 *  · 회차를 만든 뒤 등록을 지웠거나 주소를 고친 서버에도 보내지 않는다(그 주소로 다시 등록한 줄이 있으면 그 줄대로 간다). 이미 보낸 값의 결과를 확정하는 검증만 보낸 그 주소로 간다. 등록부를 못 읽으면 던진다(503 — 옛 위치로 보내지 않는다).
 * @param {'precheck'|'change'|'verify'|'re'} mode verify = 결과를 모르는 서버의 검증(재검증에서 거부된 서버 `_re` 도 섞인다) · re = 재검증
 * @param {{ask:Function, ts:number}|null} [known] 방금 물은 것(`blocks`) — 새것이면 등록부를 다시 읽지 않는다
 * @returns {Promise<{go:object[], stuck:Map<string,string>, note:string, write:()=>void, where:{ask:Function, ts:number, as:Function}}>} `write` = 시작 트랜잭션 안에서 부른다(단계를 배정한 뒤에) · `where` = 도는 동안 다시 볼 것(`strayed` · as = 그 줄이 무엇을 하러 가는가 — `targets.execNow` 의 mode)
 */
async function routeNow(db, op, rows, mode, known = null) {
  const as = (t) => (mode === 're' || t._re === true ? 're' : mode === 'verify' ? 'settle' : '');
  const { ask, ts } = known && Math.abs(now() - known.ts) < ROUTE_MS ? known : await whereNow(op); const where = { ask, ts, as }; const go = []; const moved = []; const back = []; const kept = []; const apart = []; const renum = []; const stuck = new Map(); const pause = createYielder();
  for (const t of rows) {
    await pause(); const to = ask(t, as(t)); const no = mode === 'change' ? unsendable(op, t, to) : to?.reason;
    if (no) { stuck.set(t.key, no); continue; }
    if (to?.vc) { const ref = jparse(t.ref, {}); if (ref.vcenterId !== to.vc) { const reg = ref.reg || t.key; const pre = reg.slice(0, reg.indexOf(':') + 1); t.ref = JSON.stringify({ ...ref, vcenterId: to.vc, reg: `${pre}${to.vc}:${ref.moref}` }); renum.push(t); } }   // 번호가 바뀐 같은 vCenter — 받는 쪽은 지금 번호로 찾는다
    if (to && !sameExec(to.exec, t.exec)) { t.exec = to.exec; moved.push(t); } else if (to?.apart) apart.push(to); else if (to?.line) (to.named ? back : kept).push(to);
    go.push(t);
  }
  const old = [...stuck.values()].filter((r) => r === 'edge-old').length; const why = [...new Set(stuck.values())].filter((r) => r !== 'edge-old').map(reasonHead).join(', ');
  const notes = [];
  if (moved.length) notes.push(`담당이 바뀐 서버 ${moved.length}대는 지금 담당(${placesText(moved.map((t) => t.exec))})에서 실행합니다`);
  if (back.length) notes.push(`서버 ${back.length}대는 등록대로 실행할 곳(${placesText(back.map((x) => x.line))})이 그 서버의 법인을 맡는지 확인되지 않아 값을 보낸 곳(${placesText(back.map((x) => x.exec))})에서 확인합니다 — 그곳을 쓸 수 없으면 등록에 적힌 엣지를 그 법인의 담당으로 정한 뒤(법인을 적지 않은 등록이면 법인을 적은 뒤) 다시 검증하고, 안 되면 서버에서 직접 확인하세요`);
  if (apart.length) notes.push(`등록이 다른 서버를 가리키게 된 서버 ${apart.length}대는 값을 보낸 곳(${placesText(apart.map((x) => x.exec))})에서 그때의 주소로 확인합니다 — 같은 서버면 등록의 주소 · 법인 · 엣지를 되돌린 뒤 다시 검증하세요`);
  if (kept.length) notes.push(`등록대로면 ${placesText(kept.map((x) => x.line))}에서 할 서버 ${kept.length}대는 이 회차가 써 온 곳(${placesText(kept.map((x) => x.exec))})에서 이어서 합니다 — 그곳을 쓸 수 없으면 ${mode === 'verify' || mode === 're' ? '서버에서 직접 확인하세요' : '이 회차를 닫은 뒤 새 회차를 만드세요(새 회차는 등록대로 합니다)'}`);
  const stay = mode === 'change' ? ' — 대기로 남으며, 까닭이 풀리면 다음 시작에 들어갑니다' : '';
  if (stuck.size > old) notes.push(`실행할 곳을 정할 수 없는 서버 ${stuck.size - old}대에는 보내지 않았습니다(${why})${stay}`);
  if (old) notes.push(`${OLD_EDGE_HEAD} ${old}대에는 보내지 않았습니다${stay}`);
  const write = () => {
    for (const t of moved) db.run('UPDATE op_targets SET exec = ? WHERE op_id = ? AND key = ?', t.exec, op.id, t.key);
    for (const t of renum) db.run('UPDATE op_targets SET ref = ? WHERE op_id = ? AND key = ?', t.ref, op.id, t.key);
    if (mode === 're') return;
    if (mode === 'verify') { for (const t of rows) if (stuck.has(t.key) && as(t) === 'settle') db.run(NO_PLACE_SQL, stuck.get(t.key), op.id, t.key); return; }
    for (const [key, reason] of stuck) if (mode === 'change') db.run(LEFT_SQL, reason, op.id, key); else db.run("UPDATE op_targets SET pre_state = 'unreachable', pre_reason = ?, pre_at = ? WHERE op_id = ? AND key = ?", reason, now(), op.id, key);
  };
  return { go, stuck, old, note: notes.join(' · '), write, where };
}
/** 지금 실행할 곳을 묻는 것(`targets.execNow`)과 물은 때 — 등록부를 못 읽으면 던진다. */
const whereNow = async (op) => ({ ask: await _execNow(op.kind, op.cfg.edges, op.created_at), ts: now() });
/** 사유 글의 앞부분(할 일을 뺀 것). */
const reasonHead = (code) => (REASONS[code] || code).split(' — ')[0];
const OLD_EDGE_HEAD = '판이 낮은 법인 엣지가 맡아 이 서버만의 비밀번호를 둘 수 없는 서버';
const tooOld = (t, exec) => String(exec || '').startsWith('edge:') && splitTooOld(exec.slice('edge:'.length), renumbered(t));
/** 이 서버에 지금 **변경을** 보낼 수 없는 까닭(사유 코드 — 보낼 수 있거나 모르면 ''). to = 담당을 물은 답(null = 모름 — 회차에 적힌 곳 그대로 간다). */
const unsendable = (op, t, to) => to?.reason || (splitOn(op) && tooOld(t, to?.exec ?? t.exec) ? 'edge-old' : '');

/* ── 사전 점검 ──────────────────────────────────────────────────────────── */

/** 사전 점검 시작(읽기 전용 — 서버의 아무것도 바꾸지 않는다). 기본은 아직 통과하지 못한 서버만. */
export const startPrecheck = (opId, { keys = null, all = false } = {}) => withClaim(opId, () => startPrecheckInner(opId, { keys, all }));
/**
 * 점검의 차례 — 마지막으로 **통하지 않은** 값을 넣은 때가 오래된 서버부터(그런 적 없는 서버가 맨 앞 · 같으면 목록 차례). 한 회차에 같은 서버의 두 기록(VM 과 서버 등록부)이 들면 둘은 시도 상한을 나눠 쓴다 —
 *  늘 목록 차례로 돌면 앞의 기록이 시도 창마다 상한을 먼저 써, 뒤의 기록은 길이 있는데도 영영 점검되지 않는다(모형 시험에서 찾음). 통한 로그인은 세지 않는다: 상한을 쓰지 않는데, 세면 창마다 로그인까지는 되고
 *  root 만 확인하지 못한 줄이 늘 '방금 넣어 본' 줄이 되어 차례가 바뀌지 않는다(ZA-2 재현).
 */
const OLDEST_TRY = "(SELECT MAX(ts) FROM (SELECT ts FROM attempts a WHERE a.key = op_targets.key AND a.result != 'ok' UNION ALL SELECT ts FROM attempt_holds h WHERE h.key = op_targets.key)), seq";
async function startPrecheckInner(opId, { keys, all }) {
  const op = await opRow(opId);
  await ensureIdle(op); await fillOldRefs(op.id, { force: true });
  readableSettings();   // 점검도 후보를 넣어 본다 — 지금 적용할 시도 상한을 알 수 없는 동안에는 시작하지 않는다(503)
  const db = await pwDb();
  let rows = db.all(`SELECT ${SEAT}, pre_at, pre_state FROM op_targets WHERE op_id = ? AND state = 'pending' ORDER BY ${OLDEST_TRY}`, op.id).filter((t) => all || t.pre_at == null || t.pre_state !== 'pending');
  if (keys) { const k = new Set(keys.map(String)); rows = rows.filter((t) => k.has(t.key)); }
  if (!rows.length) throw opError(400, '점검할 서버가 없습니다');
  // 앞 점검이 '넣은 값이 모두 거부됨' 으로 멈춘 법인 — 다시 눌렀으므로 이번에는 끝까지 간다. 이번에 점검하지 않는 법인의 표지는 남긴다
  const inRun = new Set(rows.map((t) => t.corp)); const mine = new Set(rows.map((t) => t.key));
  const marks = Object.entries(op.cfg.guess || {}); const guessAck = new Set(marks.map(([c]) => c).filter((c) => inRun.has(c))); const guessKeep = Object.fromEntries(marks.filter(([c]) => !inRun.has(c)));
  const before = db.all("SELECT key, corp, kind, login_account AS a FROM op_targets WHERE op_id = ? AND pre_state = 'pending'", op.id).filter((t) => !mine.has(t.key)); const passed = new Set(before.map((t) => t.corp));
  // 계정도 같다 — 앞 점검이 멈춘 계정(메모를 보고 다시 눌렀다)과 이 회차에서 앞서 통한 계정은 통하는 계정으로 친다
  const open = new Set([...Object.keys(op.cfg.guessAcc || {}), ...before.filter((t) => t.a).map((t) => accountKey(/windows$/.test(t.kind) ? 'windows' : '', t.a))]);
  const route = await routeNow(db, op, rows, 'precheck');
  startTx(db, () => { setOpSync(db, op.id, { status: 'running' }); if (guessAck.size) patchCfg(db, op.id, { guess: Object.keys(guessKeep).length ? guessKeep : null }); if (op.cfg.guessAcc) patchCfg(db, op.id, { guessAcc: null }); route.write(); });
  const done = background(op, 'precheck', async (run) => {
    run.guessAck = guessAck; run.guessKeep = guessKeep; for (const c of passed) run.guess.set(c, { ok: 1, bad: 0 });
    run.accs = new Map([...open].map((k) => [k, { ok: 1, bad: 0, left: 0 }])); run.where = route.where;
    if (route.note) noteProblem(db, op.id, run, route.note);
    await execute(op, 'precheck', await fullRows(db, op.id, route.go), run);
    run.phase = 'prechecked';   // 끝과 함께 쓴다(따로 쓰다 실패하면 전부 점검한 회차가 '점검 전' 으로 남아 다음으로 갈 수 없다)
  }, { status: op.status, note: op.note || '' });
  return { started: route.go.length, stuck: route.stuck.size, done };   // 실제로 보내는 대수 · 실행할 곳을 정하지 못해 넣지 않은 대수(v3.141 2차 반증 YC-9: 세 대 가운데 한 대만 점검하고 '3대' 라고 답했다)
}

/* ── 새 값 계획 ─────────────────────────────────────────────────────────── */

/**
 * 새 값을 만들어 원장에 '변경 예정' 으로 봉인해 둔다(묶음 단위 — 도중에 실패하면 앞 묶음은 남고 오류에 `partial` 수가 실린다 · 다시 만들면 남은 서버만 만든다). 사전 점검을 통과한 서버만.
 * @param {{secret?:string, seed?:string, single?:{values:Record<string,string>}}} secrets 요청에서만 오고 저장하지 않는다
 */
export const makePlan = (opId, secrets = {}, { by = '' } = {}) => withClaim(opId, () => makePlanInner(opId, secrets, { by }));   // 끝날 때까지 잡는다 — 아래에서 양보하는 동안 단계 시작 · 닫기가 끼어들지 못한다
/** 새 값 기록 한 번(트랜잭션 하나)에 넣는 값 수 — 서버 경계에서 자른다(한 서버의 계정이 두 묶음으로 갈리지 않게). */
export const PLAN_CHUNK = 400;
/** 규칙 조합의 재료(서버 이름 · 주소). iDRAC 의 주소 칸은 등록값 그대로('https://10.0.0.5')라 주소만 뽑는다(v3.141 B3 — 재현: 주소 조각이 든 규칙은 iDRAC 전부가 '주소를 못 읽음' 으로 실패했다). */
const partsOf = (t, ref = jparse(t.ref, {})) => ({ name: ref.hostName || t.name, ip: t.kind === 'idrac' ? idracAddr(t.ip)?.addr || '' : t.ip });
/**
 * 단일 방식에서 범위(법인 · 종류)끼리 같은 값인가 — **나눠 만든 것**까지 본다(v3.141 C19 — 재현: 법인을 나눠 두 번 만들면 두 법인에 같은 값이 들어갔다. 한 번에 넣은 것끼리는 policy 가 본다):
 *   이 회차가 먼저 만든 범위 · 같은 작전의 다른 회차 가운데 그 값이 살아 있는 것(예정으로 남았거나 검증된 것). 값은 저장하지 않으므로 회차마다 남긴 범위별 지문과 견준다.
 *   범위의 종류가 달라도 본다(재현: '법인마다' 로 만든 회차의 값을 '종류마다' 회차가 그대로 써도 통과했다). 같은 종류의 같은 범위(vc1 과 vc1 · 전부와 전부)만 같은 값을 써도 된다.
 *   '전부 같은 값' 회차도 본다(2차 반증 YC-12 재현: 전부 → 법인마다는 거절인데 법인마다 → 전부는 통과해, 만드는 차례에 따라 답이 달랐다).
 *   회차의 종류(OS · iDRAC · ESXi)가 다르면 견주지 않는다: 이 규칙은 한 종류의 회차를 **나눠 만든 것**을 하나로 보는 것이고(RULES §6 '같은 작전 · 종류'), 범위는 회차마다 따로 고른다 —
 *   OS 회차의 '법인마다' 와 iDRAC 회차의 '법인마다' 를 서로 다르게 하라고 정한 것은 없다.
 */
async function singleClash(db, op, made, list, pause) {
  if (!list.length) return false;
  const past = made ? [{ id: op.id, fps: op.cfg.singleFps, scope: op.cfg.singleScope }] : [];
  for (const o of db.all("SELECT id, cfg FROM ops WHERE campaign = ? AND kind = ? AND id != ? AND (id IN (SELECT plan_op FROM ledger WHERE plan_op IS NOT NULL AND plan IS NOT NULL) OR EXISTS (SELECT 1 FROM ledger_hist h WHERE h.op_id = ops.id AND h.event = 'verified'))", op.campaign, op.kind, op.id)) {
    const c = jparse(o.cfg, {}); if (c.method === 'single') past.push({ id: o.id, fps: c.singleFps, scope: c.singleScope });
    await pause();
  }
  for (const p of past) for (const [k2, fp] of Object.entries(p.fps || {})) {
    for (const [k, v] of list) if ((k2 !== k || p.scope !== op.cfg.singleScope) && (await L.fingerprint(`${p.id}\n${k2}\n${v}`)) === fp) return true;
    await pause();
  }
  return false;
}
async function makePlanInner(opId, secrets, { by }) {
  const op = await opRow(opId);
  await ensureIdle(op);
  const db = await pwDb();
  if (phaseOf(db, op) === 'created') throw opError(409, '사전 점검을 먼저 하세요');
  { const vs = await L.vaultOk(true); if (!vs.ok) throw Object.assign(new Error(vs.reason), { code: 'PW_VAULT', status: vs.code === 'passwords-need-encryption' ? 409 : 503, vaultCode: vs.code }); }   // 반증 3회차: 회차를 만든 뒤 저장 방식 · 키가 바뀌었으면 시작하지 않는다
  // 만들 값 = 바꿀 계정 가운데 이 작전에서 검증되지 않았고 이 회차의 예정 값도 없는 것(**(서버, 계정) 단위** — ops.planGaps). 이미 있는 예정 값은 그대로 둔다.
  const gapOf = planGaps(db, op); const gaps = new Map(); const pause = createYielder();
  let rows = db.all(`SELECT key, kind, accounts, detail, ${PLANNED} FROM op_targets WHERE op_id = ? AND state = 'pending' AND pre_state = 'pending' ORDER BY seq`, op.id).filter((t) => { const g = gapOf(t); gaps.set(t.key, g); return g.state !== 'ready'; });
  if (!rows.length) throw opError(400, '새 값을 만들 서버가 없습니다(사전 점검을 통과한 서버가 없거나 이미 만들었습니다)');
  // 다른 회차가 바꾸는 중이거나 확인이 필요한 채로 남긴 서버는 뺀다(그 값이 살아 있다 — 덮어쓰지 않는다)
  //   + 다른 **열린** 회차가 새 값을 만들어 두고 잡고 있는 서버(v3.141 — 재현 s1 · s11: 그 회차가 로그인하는 사이 예정 값을 덮으면, 서버에 들어간 값이 어디에도 남지 않는다)
  const blocked = new Map([...[...plannedByOther(db, op.id)].map(([k, name]) => [k, plannedMemo(name)]), ...[...heldByOther(db, op.id)].map(([k, name]) => [k, heldMemo(name)])]);
  const hit = rows.filter((t) => blocked.has(t.key));
  if (hit.length) { db.tx(() => { for (const t of hit) db.run("UPDATE op_targets SET state = 'excluded', reason = 'in-other-op', detail = ? WHERE op_id = ? AND key = ?", keepLeft(t.detail, blocked.get(t.key), t.kind), op.id, t.key); }); rows = rows.filter((t) => !blocked.has(t.key)); }

  const sec = { secret: typeof secrets.secret === 'string' ? secrets.secret : '', seed: typeof secrets.seed === 'string' ? secrets.seed : '' };
  if (op.cfg.method === 'single') sec.single = { scope: op.cfg.singleScope, values: secrets.single?.values && typeof secrets.single.values === 'object' ? secrets.single.values : {} };
  // 같은 회차에서 나눠 만들 때 처음 넣은 값과 같아야 한다(다르면 서버마다 규칙이 갈린다) — 풀 수 없는 지문으로만 대조
  const material = op.cfg.method === 'compose' ? sec.secret : op.cfg.method === 'derive' ? sec.seed : op.cfg.method === 'single' ? JSON.stringify(Object.entries(sec.single.values).sort()) : '';
  const secretFp = material ? await L.fingerprint(`${op.id}\n${material}`) : null;
  const made = madeValues(db, op.id);   // 지문은 값보다 먼저 적힌다(아래) — 만든 값이 하나도 없으면 앞서 적힌 지문은 아무것도 묶지 않는다
  if (made && op.cfg.secretFp && secretFp && op.cfg.method !== 'single' && op.cfg.secretFp !== secretFp) throw opError(400, '이 회차에서 처음 넣은 값과 다릅니다 — 같은 값을 넣어야 서버마다 같은 규칙이 됩니다');
  // 단일 방식은 범위(법인 · 종류)마다 값이 달라 통째 지문으로는 대조할 수 없다 — 범위마다 지문을 두고, 나눠 만들 때 **같은 범위에 다른 값**을 넣으면 거절한다(v3.93 점검 ③-3)
  const singleFps = made ? { ...(op.cfg.singleFps || {}) } : {};
  if (op.cfg.method === 'single') {
    const entries = Object.entries(sec.single.values).filter(([, v]) => typeof v === 'string' && v);
    const known = new Set(op.cfg.singleScope === 'all' ? ['*'] : db.all(`SELECT DISTINCT ${op.cfg.singleScope === 'kind' ? 'kind' : 'corp'} AS k FROM op_targets WHERE op_id = ?`, op.id).map((r) => r.k));
    if (entries.some(([k]) => !known.has(k))) throw opError(400, '이 회차에 없는 범위(법인 · 종류)의 값이 들어 있습니다 — 새 값을 만들지 않았습니다', { code: 'bad-input' });
    // 이 회차가 **이미 값을 쓴 범위**는 그 값만 받으므로(아래 고리) 다른 범위와 같은지 다시 묻지 않는다 — singleClash 도 policy 의 ‘범위끼리 같은 값’ 도 이 목록(`own`)을 본다. 새 규칙이 생기기 전의 판에서 두 범위에 같은 값을 쓴 채 열려 있던 회차는,
    //   처음 값은 ‘다른 범위에 쓴 값’ · ‘범위끼리 같은 값’ 이라 · 다른 값은 ‘처음 넣은 값과 다르다’ 고 거절돼 남은 서버의 새 값을 어떤 값으로도 만들 수 없었다(재현 — 두 범위의 남은 서버가 함께 점검을 통과하면 한쪽만 넣을 수도 없다)
    const own = new Set(Object.keys(singleFps)); sec.single.own = own;
    if (await singleClash(db, op, made, entries.filter(([k]) => !own.has(k)), pause)) throw opError(400, '다른 범위(법인 · 종류)에 이미 쓴 값입니다 — 범위마다 서로 다른 값이어야 합니다(이 회차에서 먼저 만든 값과 같은 작전의 다른 회차까지 봅니다)', { code: 'single-same' });
    for (const [k, v] of entries) {
      const fp = await L.fingerprint(`${op.id}\n${k}\n${v}`);
      if (singleFps[k] && singleFps[k] !== fp) throw opError(400, '이 회차에서 같은 범위에 처음 넣은 값과 다릅니다 — 같은 범위의 서버는 같은 값이어야 합니다');
      singleFps[k] = fp;
    }
  }

  // 같은 작전에서 이미 검증된 계정에는 새 값을 만들지 않는다(v3.94 — 일부만 바뀐 서버는 남은 계정만)
  const items = []; const allDone = []; let walked = 0; rows = await fullRows(db, op.id, rows);
  for (const t of rows) {
    if (++walked % PLAN_CHUNK === 0) await pause();
    const ref = jparse(t.ref, {}); const gap = gaps.get(t.key);
    if (gap.state === 'done') { allDone.push(t); continue; }
    for (const a of gap.missing) items.push({ key: `${t.key}\n${a}`, tkey: t.key, account: a, ...partsOf(t, ref), label: t.name || ref.hostName || '', host: t.ip, corp: t.corp, kind: t.kind });
  }
  // 사전 점검으로 보니 바꿀 계정이 전부 이 작전에서 이미 검증된 서버 — 건너뜀으로 닫는다(새 값이 없어 영영 대기로 남지 않게)
  if (allDone.length) { db.tx(() => { for (const t of allDone) db.run("UPDATE op_targets SET state = 'skipped', reason = '', done_at = ? WHERE op_id = ? AND key = ? AND state = 'pending'", now(), op.id, t.key); }); }
  if (!items.length) {
    // 만들 값이 없는 까닭을 수로 답한다: 이미 다 바뀜(skipped) · 다른 회차가 잡고 있음(excluded — 예전에는 전부 이 까닭이면 서버를 '제외' 로 적어 놓고 '바꿀 계정이 없습니다' 라고 거절했다)
    if (allDone.length || hit.length) return { ok: true, servers: 0, values: 0, lengths: { min: 0, max: 0 }, excluded: hit.length, sameValue: 0, skipped: allDone.length, uncompared: 0 };
    throw opError(400, '바꿀 계정이 없습니다');
  }
  await nextLoopTurn();   // 대상 훑기 → 값 만들기 → 견주기 → 기록을 한 덩어리로 잇지 않는다
  const cands = (await openCandidates(op.id)).map((c) => c.value);
  const values = new Map(); const failures = [];
  for (let i = 0; i < items.length; i += PLAN_CHUNK) {   // 값 만들기는 동기 계산이다 — 나눠 부르고 사이에 양보한다(v3.141 — 1만 대에서 257ms 를 한 덩어리로 막았다)
    const p = planPasswords({ method: op.cfg.method, rule: op.cfg.rule, targets: items.slice(i, i + PLAN_CHUNK), secrets: sec, complexity: op.cfg.settings.complexity, candidates: cands, opName: `${op.campaign}\n${op.id}` });
    if (p.errors?.length) return { ok: false, errors: p.errors, failures: [], failureCount: 0 };   // 넣은 값 자체의 문제(비밀 문구 · 씨앗 · 범위)는 첫 묶음에서 드러난다
    for (const [k, v] of p.values || []) values.set(k, v);
    for (const f of p.failures || []) failures.push(f);
    await pause();
  }
  if (failures.length) {
    const byKey = new Map(items.map((i) => [i.key, i]));
    return { ok: false, errors: [], failures: failures.slice(0, 200).map((f) => ({ key: byKey.get(f.key)?.tkey || '', name: byKey.get(f.key)?.name || '', account: byKey.get(f.key)?.account || '', corp: byKey.get(f.key)?.corp || '', issues: f.issues.map((c) => ISSUE_TEXT[c] || c) })), failureCount: failures.length };
  }
  // v3.118(사용자 결정 '거절'): 만든 값이 그 (서버, 계정)의 원장 현재 값과 같으면 **아무 값도 기록하지 않고** 거절한다 — 같은 비밀 문구 · 같은 단일 값을 다시 넣으면
  //   '변경됨' 으로 기록되지만 실제로는 바뀌지 않는다. 현재 값을 못 여는 칸은 견주지 못한 수(uncompared)로 알리고 통과시킨다(같다고 넘겨짚지 않는다).
  const cmp = await L.sameAsCurrent(op.id, items.map((it) => ({ key: it.tkey, account: it.account, value: values.get(it.key) })), { pause });
  if (cmp.same.length) {
    const byId = new Map(items.map((i) => [i.key, i]));
    return { ok: false, errors: [], failures: cmp.same.slice(0, 200).map((f) => { const i = byId.get(`${f.key}\n${f.account}`); return { key: f.key, name: i?.name || '', account: f.account, corp: i?.corp || '', issues: [ISSUE_TEXT['same-as-current']] }; }), failureCount: cmp.same.length, sameServers: new Set(cmp.same.map((f) => f.key)).size, uncompared: cmp.uncompared, noCurrentServers: cmp.noCurrentServers,
      // v3.141: 이 회차에 먼저 만든 새 값이 있으면 비밀 문구 · 씨앗(단일 방식은 그 범위의 값)이 이미 정해져 있다 — '바꾼 뒤 다시 만드세요' 를 따를 수 없으므로 화면이 다른 길을 알리게 표지를 준다
      ...((op.cfg.method === 'single' ? cmp.same.some((f) => { const i = byId.get(`${f.key}\n${f.account}`); return made && !!op.cfg.singleFps?.[op.cfg.singleScope === 'corp' ? i?.corp : op.cfg.singleScope === 'kind' ? i?.kind : '*']; }) : made && !!op.cfg.secretFp) ? { secretLocked: true } : {}) };
  }
  // v3.116 점검 A3(실측 — 8,000대 × 계정 2 에서 1.1초 한 덩어리): 값의 봉인 · 기록을 서버 경계에서 자른 묶음으로 나눠 쓰고 묶음 사이에 양보한다.
  //   묶음 하나는 한 트랜잭션이다(한 서버의 계정들은 같은 묶음 — 서버가 '값이 반만 있는' 채로 남지 않는다). 이 회차는 선점돼 있어(claim) 양보하는 동안 시작 · 닫기가 끼어들지 못한다.
  //   묶음 도중 실패하면(도는 중에 저장 방식 · 키가 바뀜) 앞 묶음은 남는다. 지문(secretFp · singleFps)은 값보다 **먼저** 적으므로 남은 서버를 다른 값 · 다른 규칙으로 만들 수 없다
  //   (v3.141 — 예전에는 값을 다 적은 뒤에 적어, 그 한 줄이 실패하면 새 값도 못 만들고 단계도 시작할 수 없는 회차가 됐다. 회차의 단계도 이제 적어 둔 칸이 아니라 남은 값에서 읽는다 — ops.phaseOf).
  const planned = new Set(); let written = 0;
  db.tx(() => {
    setOpSync(db, op.id, { phase: op.wave < 0 ? 'planned' : op.phase });
    patchCfg(db, op.id, { secretFp: (made && op.cfg.secretFp) || secretFp, ...(op.cfg.method === 'single' ? { singleFps } : {}), plannedAt: now() });
  });
  await pause();
  try {
    for (let i = 0; i < items.length;) {
      let j = Math.min(items.length, i + PLAN_CHUNK);
      while (j < items.length && items[j].tkey === items[j - 1].tkey) j += 1;   // 서버 경계까지
      const part = items.slice(i, j);
      await L.planValues(op.id, op.campaign, part.map((it) => ({ key: it.tkey, account: it.account, value: values.get(it.key), name: it.label, ip: it.host, corp: it.corp, kind: it.kind })), { by });
      for (const it of part) planned.add(it.tkey);
      written += part.length; i = j;
      await pause();
    }
  } catch (e) {
    if (written) {
      // 앞 묶음은 남았다(반증 F4 — 원장 문구는 '기록하지 않았습니다' 인데 사실과 달랐다). 남은 수를 알리고, 다시 만들면 남은 서버만 만든다.
      if (e && typeof e === 'object') { e.partial = written; if (e.code === 'PW_PLAN_BLOCKED') e.message = `다른 회차가 바꾸는 중이거나 확인이 필요한 서버가 있어 도중에 멈췄습니다 — 앞서 만든 값 ${written}개는 남았습니다. 그 서버를 정리한 뒤 다시 만들면 남은 서버만 만듭니다`; }
    }
    throw e;
  }
  let min = Infinity; let max = 0;
  for (const v of values.values()) { min = Math.min(min, v.length); max = Math.max(max, v.length); }
  // 규칙 조합의 '다른 서버와 같은 값' 은 이 회차가 **먼저 만들어 살아 있는 값**(예정 · 검증됨)까지 합쳐 센다(v3.141 B19 — 나눠 만들면 앞 묶음과 같아진 서버를 세지 않았다). 봉인된 값을 열지 않고 같은 재료로 다시 조합한다
  let sameValue = 0;
  if (op.cfg.method === 'compose') {
    const all = new Map(values);
    if (made) for (const h of db.all("SELECT x.key AS key, x.account AS account, t.name AS name, t.ip AS ip, t.kind AS kind, t.ref AS ref FROM (SELECT key, account FROM ledger WHERE plan_op = ? AND plan IS NOT NULL UNION SELECT key, account FROM ledger_hist WHERE op_id = ? AND event = 'verified') x JOIN op_targets t ON t.op_id = ? AND t.key = x.key", op.id, op.id, op.id)) {
      const id = `${h.key}\n${h.account}`; const c = all.has(id) ? null : composePassword(op.cfg.rule, partsOf(h), sec.secret); if (c?.value) all.set(id, c.value);
    }
    sameValue = sameValueServers(all);
  }
  // servers = **값을 만든** 서버 수(v3.116 점검 A4 — 예전에는 사전 점검을 통과한 행 수라, 바꿀 계정이 없어 값을 못 받은 서버까지 셌다)
  return { ok: true, servers: planned.size, values: items.length, lengths: { min, max }, excluded: hit.length, sameValue, skipped: allDone.length, uncompared: cmp.uncompared };
}

/* ── 단계 실행 ──────────────────────────────────────────────────────────── */

/*
 * 대상 행은 **보는 만큼만** 읽는다 — 2만 대의 모든 칸을 읽으면 그것만으로 약 0.2초를 한 덩어리로 막는다(배포판보다 느려진 까닭의 절반 · 2차 반증 YC-13 · YE-8).
 *  고를 때는 고르는 데 보는 칸만(전부를 한 번) → 고른 서버는 `SEAT` 만(어디서 실행하고 · 누구의 승인이 필요하고 · 창이 열려 있고 · 바꾼 값을 저장할 수 있는가 — 이 판정들이 다른 칸을 보게 되면 여기에 더한다) → 온 줄은 실행이 시작된 뒤에 나눠 읽는다(`fullRows`).
 */
const SEAT = 'key, corp, kind, channel, exec, name, state, approved, ref';
const BY_KEYS = 'op_id = ? AND key IN (SELECT value FROM json_each(?))';
/** 고른 서버의 `SEAT` 칸 — 고른 차례 그대로. 고르기와 한 덩어리로 잇지 않는다(먼저 양보). */
async function seatRows(db, opId, picked) {
  await nextLoopTurn(); const by = new Map(db.all(`SELECT ${SEAT} FROM op_targets WHERE ${BY_KEYS}`, opId, JSON.stringify(picked.map((t) => t.key))).map((r) => [r.key, r]));
  return picked.map((t) => by.get(t.key));
}
const ROWS_PER_READ = 1000;
/** 실행할 서버의 줄 전부 — 고른 차례 그대로, 나눠 읽으며 양보한다. 시작 트랜잭션 **뒤에** 부른다(단계 · 실행 위치가 적힌 줄이다). 검증을 고르며 붙인 표지(`_re` — `pickVerify`)는 옮긴다. */
async function fullRows(db, opId, picked) {
  const out = []; const pause = createYielder();
  for (let i = 0; i < picked.length; i += ROWS_PER_READ) {
    const part = picked.slice(i, i + ROWS_PER_READ); const by = new Map(db.all(`SELECT * FROM op_targets WHERE ${BY_KEYS}`, opId, JSON.stringify(part.map((t) => t.key))).map((r) => [r.key, r]));
    for (const t of part) { const r = by.get(t.key); if (!r) continue; if (t._re === true) r._re = true; out.push(r); }
    await pause();
  }
  return out;
}

/**
 * 준 서버 가운데 지금 허용 시간 밖인 것의 번호(적용되는 창이 없으면 null) — 고르는 차례에만 쓴다(`ops.pickWave`). 보내도 되는가는 묶음마다 다시 본다(`execute`).
 *  주소가 같은 목록 서버가 있는 줄만 `ref` 를 읽는다(그 밖의 서버는 적힌 법인의 창이 전부다).
 */
function shutNow(db, op, list) {
  const set = op.cfg.settings; if (!set.windows?.length) return null;
  const refs = new Map(db.all(`SELECT key, ref FROM op_targets WHERE op_id = ? AND state = 'pending' AND kind LIKE 'bm-%' AND ref LIKE '%"same":%'`, op.id).map((r) => [r.key, r.ref]));
  const seen = new Map(); const out = new Set();
  for (const t of list) { const corps = refs.has(t.key) ? corpsOf({ ...t, ref: refs.get(t.key) }) : [t.corp]; const id = corps.join('\n'); if (!seen.has(id)) seen.set(id, windowOpen(set, corps)); if (!seen.get(id)) out.add(t.key); }
  return out;
}

/**
 * 지금 보낼 수 없는 서버를 가리는 것 — 허용 시간 밖(`shut`)과, 실행할 곳을 정하지 못했거나 그 엣지가 받지 못하는 것(`stuck`: 번호 → 사유 코드). 고르는 차례와 시작하기 전의 안내에 쓴다(보낼 때 다시 본다).
 *  · 창은 한 번에 보고, 실행할 곳은 **`read` 로 읽은 서버만** 묻는다(한 번 물은 것은 다시 묻지 않는다) — 보통은 고른 서버만 묻고 끝난다. read 의 답 = 그 서버들의 `SEAT` 칸.
 *  · 등록부를 못 읽어 물을 수 없으면 아무도 막지 않는다(모름은 '보낼 수 없음' 이 아니다) — 시작이 그 까닭으로 거절한다(`routeNow`).
 */
async function blocks(db, op, waiting) {
  const shut = shutNow(db, op, waiting) || new Set(); const stuck = new Map(); const seats = new Map(); const pause = createYielder();
  const where = await whereNow(op).catch(() => null);
  const why = (t) => { if (!where) return ''; try { return unsendable(op, t, where.ask(t, '')); } catch { return ''; } };
  const read = async (list) => {
    const miss = list.filter((t) => !seats.has(t.key));
    for (let i = 0; i < miss.length; i += ROWS_PER_READ) for (const t of await seatRows(db, op.id, miss.slice(i, i + ROWS_PER_READ))) { await pause(); seats.set(t.key, t); const no = why(t); if (no) stuck.set(t.key, no); }
    return list.map((t) => seats.get(t.key));
  };
  return { shut, stuck, where, read, held: (t) => shut.has(t.key) || stuck.has(t.key) };
}

/**
 * 다음 단계에 무엇이 들어가는지(실행하지 않는다) — 화면의 확인 · 승인 요청이 이 값을 보여 준다.
 *  지금 보낼 수 없는 서버(`blocks`)가 나머지를 막지 않는다 — 이 자리의 규칙은 셋이다(4차 · 5차 · 6차 반증에서 까닭마다 따로 고치다 같은 결함이 되풀이됐다):
 *   ① 보낼 수 있는 서버를 먼저 고른다(`pickWave`). 보낼 수 없는 서버도 남는 자리에는 넣어 대수와 까닭을 말한다 — 시작하면 단계에서 빠져 대기로 남는다(`execute` · `LEFT_SQL`).
 *   ② 보낼 수 있는 서버가 한 대도 없는 법인은 이번에 **건너뛴다**(`passed`) — 다음으로 뒤처진 단계의 법인으로 간다. 단계는 법인마다 따지므로 그 법인의 순서(시험 → 비율 → 전체)는 그대로이고, 다음 시작에서 다시 본다.
 *      어느 법인에도 없으면 처음 고른 것을 돌려준다(시작은 거절하며 그 까닭을 말한다 · 그때 `passed` 는 그 밖의 법인이다 — 다른 법인을 골라도 같다는 뜻).
 *   ③ 멈춘 단계(승인받은 단계일 수 있다)는 남은 서버를 모두 보낼 수 없고 **같은 법인에** 보낼 수 있는 서버가 있을 때만 푼다. 다른 법인에만 있으면 풀지 않고 그 수를 알린다(`others` — 법인을 골라 먼저 이어 간다).
 * @param {{corps?:string[], keys?:string[], asked?:{stage:number, resume:boolean|null, spans:number[]|null}|null, split?:boolean}} [o] asked = 걸린 승인 요청의 것을 다시 고른다(`askedOf`) — 건너뛰지도 풀지도 않고, 지금 보낼 수 있는지로 순서를 바꾸지도 않는다: 그 사이 담당이나 창이 달라졌다고 요청이 다른 단계 · 다른 서버로 바뀌지 않게(보낼 수 없는 서버만 시작할 때 빠진다) · split = ‘나누고’ 시작하는 것으로 본다
 * @returns {Promise<{op:object, wave:number, resume:boolean, rows:object[], lastWave:number, isLast:boolean, behind:number, elsewhere:number, released:string[], stuck:Map<string,string>, where:object|null, passed:Array<{corp:string,name:string,n:number,stuck:number}>, others:number, spans?:number[]}>} stuck = `rows` 가운데 보낼 수 없는 서버 → 사유 · spans = 보낼 수 없는 서버를 뒤로 미뤄 달라진 고르기(`spansOf` — 승인 요청이 적어 둔다 · 달라지지 않았으면 없다)
 */
export async function previewWave(opId, { corps = null, keys = null, asked = null, split = false } = {}) {
  const op = await opRow(opId); await fillOldRefs(op.id, { force: true });
  const db = await pwDb();
  const lastWave = op.cfg.settings.waves.length;
  const gapOf = planGaps(db, op);
  const waiting = db.all(`SELECT key, seq, corp, kind, wave, state, pre_state, accounts, ${PLANNED} FROM op_targets WHERE op_id = ? AND state = 'pending' AND (pre_state = 'pending' OR wave >= 0) ORDER BY seq`, op.id);
  // 지금 넣을 수 있는 서버 = 사전 점검 통과 · 바꿀 계정의 새 값이 **전부** 있음(ops.planGaps). eligible = 아직 단계에 넣지 않은 것 · resume = 단계에 넣었으나 보내지 않은 것
  // 단계에 넣어 둔 서버라도 멈춘 뒤 다시 한 점검에서 걸렸거나, 새 값이 빠진 계정이 생겼으면(로그인 계정이 달라짐) 이어 하지 않고 단계에서 뺀다 — 풀리면 다시 뽑힌다
  const eligible = []; const resume = []; const lacking = [];
  for (const t of waiting) { const ok = t.pre_state === 'pending' && gapOf(t).state === 'ready'; if (t.wave >= 0) (ok ? resume : lacking).push(t); else if (ok) eligible.push(t); }
  // 서버를 직접 고르는 것(keys)은 시험 단계에서만 듣는다 — 그 밖에서 오면 말없이 무시하지 않고 거절한다(v3.116 점검 A6 — 재현: 서버 1대를 골랐는데 다른 서버 5대가 들어갔다)
  const KEYS_ONLY_PILOT = '서버를 직접 고르는 것은 시험 단계에서만 됩니다 — 고른 서버를 지우고 시작하세요(이번에 들어가는 서버는 단계가 정합니다)';
  if (resume.length && keys?.length) throw opError(400, KEYS_ONLY_PILOT, { code: 'keys-only-pilot' });
  // v3.141(재현 `pwrotateHunt3123a` M6 · `pwrotateHunt3123d`): 이어 하기도 **고른 법인만** — 예전에는 법인을 골라 시작해도 멈춰 있던 다른 법인 서버까지 바꿨다(한 법인이 문제라 멈춘 회차에서 나머지 법인만 이으려는 경우).
  //   고른 법인에 이어 할 서버가 없으면 **그 법인의 다음 단계**로 간다. 다른 법인에 멈춰 있던 서버(단계에 넣었으나 보낸 적이 없다)는 시작할 때 단계에서 빼 대기로 돌린다(`released` — 그 법인을 고르면 다시 뽑힌다):
  //   한 법인의 엣지가 죽어 한 대도 가져가지 않으면 회차 전체가 그 법인을 기다리며 멈춰, 나머지 법인은 회차를 닫는 것 말고는 길이 없었다. 단계는 법인마다 따지므로 고른 법인의 순서(시험 → 비율 → 전체)는 그대로다.
  let released = [];
  const at = await blocks(db, split ? { ...op, cfg: { ...op.cfg, splitShared: true } } : op, waiting);
  const answer = async (list, o) => { const rows = await at.read(list); return { op, lastWave, behind: 0, released, passed: [], others: 0, where: at.where, ...o, rows, stuck: new Map(rows.filter((t) => at.stuck.has(t.key)).map((t) => [t.key, at.stuck.get(t.key)])) }; };
  if (resume.length && asked?.resume !== false) {
    const only = corps?.length ? new Set(corps.map(String)) : null;
    const rows = only ? resume.filter((t) => only.has(t.corp)) : resume;
    if (rows.length) {
      await at.read(rows); const here = !asked && rows.every(at.held) ? new Set(rows.map((t) => t.corp)) : null;
      const near = here ? eligible.filter((t) => here.has(t.corp) && !at.shut.has(t.key)) : []; await at.read(near);
      if (near.every(at.held)) {
        const far = here ? eligible.concat(resume).filter((t) => !here.has(t.corp) && !at.shut.has(t.key)) : []; await at.read(far);   // 법인을 골랐어도 센다 — 갈 수 있는 법인을 **함께** 고르면 막힌 법인 때문에 거절되고, 따로 고르면 된다는 말이 없었다(7차 반증 재현)
        return answer(rows, { wave: op.wave, resume: true, isLast: op.wave >= lastWave, elsewhere: resume.length - rows.length, others: new Set(far.filter((t) => !at.held(t)).map((t) => t.corp)).size });
      }
    }
  }
  if (resume.length) released = resume.map((t) => t.key);
  const elsewhere = released.length; for (const t of lacking) released.push(t.key);
  const free = new Set(released);
  const unseen = db.all("SELECT corp, kind, wave, state, pre_state, COUNT(*) AS n FROM op_targets WHERE op_id = ? AND state = 'pending' AND pre_state IS NULL AND wave < 0 GROUP BY corp, kind", op.id);   // 아직 점검하지 않은 서버(단계에 넣어 둔 것은 waiting 에 있다)
  const rest = db.all("SELECT corp, kind, wave, state, pre_state, COUNT(*) AS n FROM op_targets WHERE op_id = ? AND state != 'pending' AND pre_state = 'pending' GROUP BY corp, kind, wave, state", op.id);   // 대기가 아닌 서버는 단계를 따지는 데 대수만 쓴다
  const { denomByCorp, assignedByCorp, denomByPart, assignedByPart, piloted } = stageTally(rest.concat(unseen, free.size ? waiting.map((r) => (free.has(r.key) ? { ...r, wave: -1 } : r)) : waiting));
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
  const left = new Map(stageCorps); const passed = new Map(); let first = null; let got;
  for (;;) {
    const wave = asked ? asked.stage : left.size ? Math.min(...left.values()) : Math.min(Math.max(op.wave, 0), lastWave);
    if (wave !== 0 && keySet) throw opError(400, KEYS_ONLY_PILOT, { code: 'keys-only-pilot' });
    if (wave === 0 && keySet && keySet.size > op.cfg.pilotCount) throw opError(400, `시험 단계는 ${op.cfg.pilotCount}대까지입니다 — 고른 서버가 ${keySet.size}대입니다. 줄이거나 시험 뒤 다음 단계에서 바꾸세요`);
    const on = new Set([...left].filter(([, w]) => w === wave).map(([c]) => c));
    const plain = () => pickWave(eligible, { wave, waves: op.cfg.settings.waves, pilotCount: op.cfg.pilotCount, denomByCorp, assignedByCorp, denomByPart, assignedByPart, corps: on, keys: wave === 0 ? keySet : null });
    if (asked) { const inIt = asked.spans ? inSpans(asked.spans) : null; got = { wave, rows: inIt ? eligible.filter((t) => inIt(t.seq)) : plain() }; break; }
    const pick = () => pickWave(eligible, { wave, waves: op.cfg.settings.waves, pilotCount: op.cfg.pilotCount, denomByCorp, assignedByCorp, denomByPart, assignedByPart, corps: on, keys: wave === 0 ? keySet : null, shut: at.shut, stuck: at.stuck });
    let rows = pick(); await at.read(rows);
    if (rows.some((t) => at.stuck.has(t.key))) { await at.read(eligible.filter((t) => on.has(t.corp) && !at.shut.has(t.key))); rows = pick(); await at.read(rows); }   // 고른 것 가운데 보낼 수 없는 서버가 있다 — 그 법인들의 나머지까지 물어 다시 고른다
    got = { wave, rows }; if (at.shut.size || at.stuck.size) { const p = new Set(plain()); if (!rows.every((t) => p.has(t))) got.spans = spansOf(rows); }
    if (keySet || !rows.length || !rows.every(at.held)) break;   // 사람이 고른 서버는 다른 서버로 바꾸지 않는다
    first ??= { ...got, on }; for (const c of on) { left.delete(c); passed.set(c, { corp: c, name: '', n: 0, stuck: 0 }); }
    if (!left.size) { got = first; for (const c of first.on) passed.delete(c); break; }
  }
  const { wave, rows, spans } = got;
  // 이번 시작이 남은 서버를 **전부** 넣으면 단계 이름과 무관하게 전체 단계로 본다(점검 ④-1 재현: 시험 대수를 크게 잡아 시험 한 번으로 전 대상을 승인 없이 바꿨다)
  //   아직 점검하지 않은 서버 · 새 값이 아직 없는 서버도 남은 서버다(3차 반증 ZC-10 재현: 100대 가운데 5대를 먼저 점검해 시험을 시작하면 95대가 남았는데 '남은 서버를 모두 바꾸는 시작' 이라고 했다). 점검에서 걸린 서버는 아니다.
  const later = unseen.reduce((n, r) => n + r.n, 0) + waiting.filter((t) => isUnchecked(t) || (t.pre_state === 'pending' && gapOf(t).state === 'plan')).length;
  const isLast = wave >= lastWave || (rows.length > 0 && rows.length >= eligible.length + elsewhere + later);
  if (passed.size) {
    const one = new Map(); for (const t of eligible) { const p = passed.get(t.corp); if (!p) continue; p.n += 1; if (at.stuck.has(t.key)) p.stuck += 1; if (!one.has(t.corp)) one.set(t.corp, t); }
    for (const t of await at.read([...one.values()])) passed.get(t.corp).name = byCorpOf([t])[0].name;
  }
  return answer(rows, { wave, resume: false, isLast, behind: [...stageCorps].filter(([, w]) => w > wave).length, elsewhere, passed: [...passed.values()].sort((a, b) => b.n - a.n), ...(spans ? { spans } : {}) });
}
/** 고른 서버를 차례 번호(`seq`)의 이어진 묶음들로 — [처음, 끝, 처음, 끝, …]. 수천 대여도 짧다. */
export const spansOf = (rows) => { const out = []; for (const n of rows.map((t) => t.seq).sort((a, b) => a - b)) if (out.length && out.at(-1) === n - 1) out[out.length - 1] = n; else out.push(n, n); return out; };
const inSpans = (spans) => { const on = new Set(); for (let i = 0; i + 1 < spans.length; i += 2) for (let n = spans[i]; n <= spans[i + 1]; n += 1) on.add(n); return (n) => on.has(n); };
/** 걸린 승인 요청의 것을 다시 고르는 재료 — 요청할 때와 같은 범위 · 같은 단계(이어 하기였으면 이어 하기) · (보낼 수 없는 서버를 미뤄 고른 요청이면) 그때 고른 서버. 앞 판이 적은 요청에는 `resume` 이 없다(지금의 상태로 가린다). */
const askedOf = (ap) => ({ corps: ap.corps, keys: ap.keys, asked: { stage: ap.wave, resume: typeof ap.resume === 'boolean' ? ap.resume : null, spans: Array.isArray(ap.spans) ? ap.spans : null } });
/** 이번에 들어가는 서버 가운데 지금 보낼 수 있다고 본 것(허용 시간은 따로 본다). */
const sendable = (pv) => (pv.stuck.size ? pv.rows.filter((t) => !pv.stuck.has(t.key)) : pv.rows);
/**
 * 화면의 미리보기(값 없음) — 승인 요청이 기다리는 동안에는 **그 요청의 것**이다. 공통 계정 때문에 ‘나누고’ 시작할 회차면 나누는 것으로 고른다(그 일을 받지 못하는 엣지의 서버를 미리 가린다).
 * @returns {Promise<{pv:object, shared:object|null, until:number}>} shared = `waveShared` 의 답 · until = 기다리는 승인 요청의 시한(없으면 0)
 */
export async function previewShown(opId, { corps = null } = {}) {
  const ap = (await opRow(opId)).approvals; const asks = approvalPending(ap); const what = asks ? askedOf(ap) : { corps };
  let pv = await previewWave(opId, what); const sharedOf = async () => (pv.rows.length ? waveShared(pv.op, sendable(pv)) : null); let shared = await sharedOf();
  if (shared && sharedStop(shared)?.canSplit && pv.rows.some((t) => tooOld(t, pv.where?.ask(t, '')?.exec ?? t.exec))) { pv = await previewWave(opId, { ...what, split: true }); shared = await sharedOf(); }
  return { pv, shared, until: asks ? ap.requestedAt + APPROVAL_TTL_MS : 0 };
}

/**
 * 단계를 시작하기 전에 사람이 살펴봐야 하는 것(번호 — 화면 `pwText.ackNeed` 와 **같은 셈**이다 · 시험 `pwrotateAckNeed3123` 이 대조한다).
 *  · 단계를 법인별로 따지므로 '앞 단계' 는 지금까지 넣은 서버 전부다 — 도는 중인 것이 하나라도 있으면 넘어가지 않는다(`unfinished`). 확인 필요는 마지막으로 시작한 단계의 것을 묻는다.
 *  · **결과를 모르는 서버**(변경 보냄)는 막지 않고 확인을 묻는다(v3.141 — 재현 `pwrotateHunt3123d`: 한 대만 닿지 않아도 회차 전체가 다음 단계로 갈 수 없었고, 길은 확인하지 않고 '미변경' 으로
 *    정리하는 것뿐이었다 — 살아 있을 수 있는 새 값을 버린다). 그 서버는 '보냄' 그대로 남고 다시 바꾸지 않는다. 어느 단계의 것이든 센다.
 *  · **차단기가 멈춘 회차**(`trip`)도 묻는다(v3.141 — 재현 r06: 한 법인이 통째로 닿지 않아 차단기가 섰는데, '닿지 못함' 은 확인 필요가 아니라서 아무것도 묻지 않고 더 큰 단계가 나갔다).
 *  · '살펴봤다' 는 표시는 **그때 본 것**에만 쓰인다 — `digest` 가 그 표지다(2차 반증 YE-3 재현: 화면에 표시해 둔 사이 다른 사람이 단계를 하나 더 돌리면, 보지 않은 서버까지 살펴본 것으로 넘어갔다).
 * @returns {{unfinished:boolean, unknown:number, attention:number, trip:string, items:string[], digest:string}} attention 은 결과 모름을 포함한 수 · items = 살펴볼 것 하나하나(서버와 그 상태 · 차단기가 멈춘 까닭과 때) · digest = 그 표지(없으면 '')
 */
export function ackNeed(db, op, pv) {
  if (op.wave < 0) return { unfinished: false, unknown: 0, attention: 0, trip: '', items: [], digest: '' };
  const free = new Set(pv.released);
  const seen = db.all(`SELECT key, state, wave FROM op_targets WHERE op_id = ? AND wave >= 0 AND state NOT IN (${SETTLED_SQL})`, op.id).filter((r) => !free.has(r.key));
  const look = seen.filter((r) => r.state === 'sent' || (r.wave === op.wave && ATTENTION.includes(r.state)));
  const trip = typeof op.cfg.trip?.why === 'string' ? op.cfg.trip.why : '';
  const items = [...look.map((r) => `${r.key}\n${r.state}`), ...(trip ? [`\n${trip}\n${op.cfg.trip.at ?? ''}`] : [])].sort();
  return { unfinished: !pv.resume && seen.some((r) => r.state !== 'sent' && !TERMINAL.has(r.state)), unknown: look.filter((r) => r.state === 'sent').length, attention: look.length, trip, items, digest: ackDigestOf(items) };
}
/** 끝났고 살펴볼 것도 없는 상태(대부분의 서버) — 읽지 않는다. */
const SETTLED_SQL = [...TERMINAL].filter((x) => !ATTENTION.includes(x)).map((x) => `'${x}'`).join(',');
/** 살펴봤다고 표시하지 않은 시작을 거절하는 까닭(고정 문구 · 대수). */
function ackText(need, resume) {
  const go = resume ? '이어서 시작하세요' : '넘어가세요';
  const trip = need.trip ? '차단기가 이 회차를 멈췄습니다' : '';
  if (!need.attention) return `${trip} — 회차 메모와 서버별 사유를 확인한 뒤 ${go}`;
  const which = need.unknown ? `(그중 ${need.unknown}대는 바뀌었는지 모릅니다 — ‘결과 모르는 서버 검증’ 을 먼저 하는 것이 안전합니다)` : '';
  return `${trip ? `${trip}. ` : ''}${resume ? '이 단계' : '앞 단계'}에 확인이 필요한 서버가 ${need.attention}대 있습니다${which} — 확인한 뒤 ${go}`;
}

const OUTSIDE_TEXT = '이번에 들어가는 서버의 법인이 모두 변경 허용 시간 밖입니다 — 허용 시간이 되면 시작하세요';
/** 멈춘 단계에는 지금 보낼 수 있는 서버가 없지만 다른 법인에는 있다(사람이 법인을 고르지 않은 시작). */
const OTHERS_TEXT = (n) => ` 지금 보낼 수 있는 서버가 있는 다른 법인 ${n}곳은 법인을 골라 먼저 이어 갈 수 있습니다`;
const STUCK_TEXT = '이번에 들어가는 서버를 모두 지금 보낼 수 없어 시작하지 않았습니다';
/** 보낼 곳이 있는 서버는 모두 창 밖이고 나머지는 보낼 수 없다 — 어느 한 까닭만으로는 '모두' 가 아니라, 확인 · 승인을 받고 0대가 시작됐다(재현 5F-3). */
const NONE_TEXT = (out, stuck) => `지금 보낼 수 있는 서버가 없어 시작하지 않았습니다. ${out.n}대는 ${out.never ? '허용 시간이 함께 열리는 때가 없고' : '변경 허용 시간 밖이고'}, ${stuck.n}대는 보낼 수 없습니다: ${stuck.text}`;
/** 보낼 수 없는 서버의 요약(순수) — 법인별 대수와 까닭. heads = 까닭마다의 앞부분(하나뿐이면 대수를 적지 않는다) · text = 가장 많은 까닭의 글 전부(할 일까지)와 그 밖의 까닭. */
function stuckOf(rows, stuck) {
  const held = stuck.size ? rows.filter((t) => stuck.has(t.key)) : []; if (!held.length) return null;
  const by = new Map(); for (const t of held) { const r = stuck.get(t.key); by.set(r, (by.get(r) || 0) + 1); }
  const list = [...by].sort((a, b) => b[1] - a[1]); const say = ([r, n]) => `${reasonHead(r)} ${n}대`; const [[top]] = list;
  return { n: held.length, all: held.length === rows.length, corps: byCorpOf(held), heads: list.length > 1 ? list.map(say).join(' · ') : reasonHead(top), text: `${REASONS[top] || top}${list.length > 1 ? `. 그 밖에 ${list.slice(1).map(say).join(' · ')}` : ''}` };
}
/**
 * 이번에 들어가는 서버 가운데 지금 보내지 않을 서버(순수 · 값 없음) — 화면의 미리보기(시작 상자 · 승인 상자 · 맨 위 안내)와 시작의 거절이 이 답 하나를 쓴다.
 *   재현(6차): 미리보기는 허용 시간만 알아, 보낼 곳이 없는 3대를 넣은 채 ‘서버 4대의 비밀번호를 바꿉니다’ 라고 하고 승인 뒤에야 1대를 바꿨다.
 * @param {Map<string,string>} stuck 번호 → 사유 코드
 * @returns {{outside:object|null, stuck:object|null, none:boolean}} outside = 보낼 곳은 있으나 허용 시간 밖(`outsideOf`) · none = 지금 보낼 수 있는 서버가 한 대도 없다(시작하면 거절한다)
 */
export function blockedOf(set, rows, stuck, until = 0) {
  const no = stuckOf(rows, stuck); const rest = no ? rows.filter((t) => !stuck.has(t.key)) : rows; const outside = outsideOf(set, rest, until);
  return { outside, stuck: no, none: rows.length > 0 && (!rest.length || outside?.all === true) };
}
/** 지금 보낼 수 있는 서버가 한 대도 없으면 거절한다 — 확인 · 승인을 묻기 전에(승인하고 시작했는데 0대인 일이 없게). 아무것도 적지 않는다: 거절된 시작이 서버의 상태를 바꾸면 남이 올린 승인 요청의 대상이 달라진다(6차 재현). */
function refuseBlocked({ outside, stuck, none }, others = 0) {
  if (!none) return;
  const text = !stuck ? (outside.neverNow ? NEVER_NOW_TEXT : outside.neverThen ? NEVER_THEN_TEXT : outside.never ? NEVER_TEXT : OUTSIDE_TEXT) : outside ? NONE_TEXT(outside, stuck) : `${STUCK_TEXT}: ${stuck.text}`;
  throw opError(409, `${text}${others ? `.${OTHERS_TEXT(others)}` : ''}`, { code: stuck ? 'no-exec' : 'outside-window' });
}
const NEVER_TEXT = '회차를 만들 때의 허용 시간과 지금 설정의 허용 시간이 함께 열리는 때가 없습니다 — 이 회차로는 바꿀 수 없습니다. 설정의 허용 시간을 되돌리거나, 회차를 닫고 새로 만드세요';
/** 만들 때의 창만으로도 함께 열리는 때가 없다(설정은 그 뒤에 고쳤다) — 되돌리면 처음의 막힌 상태다(4차 반증 4D-4). */
const NEVER_THEN_TEXT = '회차를 만들 때의 허용 시간으로는 이 서버들에 함께 열리는 때가 없습니다 — 이 회차로는 바꿀 수 없습니다. 회차를 닫고 새로 만드세요';
/** 지금 설정만으로도 함께 열리는 때가 없다 — 회차는 만들 때의 창도 지키므로, 설정만 고치거나 회차만 새로 만들어서는 풀리지 않는다(3차 반증 Z-D2: 앞 문구는 둘 가운데 하나면 된다고 했다). */
const NEVER_NOW_TEXT = '지금 설정으로는 이 서버들의 허용 시간이 함께 열리는 때가 없습니다(직접 등록한 서버는 주소가 같은 목록 서버의 법인도 허용 시간이어야 합니다) — 설정의 허용 시간을 고친 뒤 회차를 새로 만드세요';
const same = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();
/** 이 서버가 지켜야 하는 허용 시간의 법인들 — 적힌 법인, 그리고 사람이 등록한 서버면 주소가 같은 목록 서버의 법인(`ref.same`). 법인 칸은 사람이 적은 글자라 그것만 보면, 창이 닫힌 법인의 VM 을 창이 열린 법인의 서버로 등록해 바꿀 수 있었다(YC-6 재현). */
const corpsOf = (t) => [t.corp, ...sameCorps(t).map(([c]) => c)];
/**
 * 이번에 바꿀 서버 가운데 공통 계정의 비밀번호로 붙는 서버(읽기 전용 · 값 없음)와, 이 회차가 그 서버를 어떻게 다루는지.
 *   mode: split = 바꾸기 전에 그 서버만의 비밀번호를 둔다(`splitOn`) · ask = 나누지 않으면 시작하지 않는다 · single = 단일 비밀번호(닫을 때 공통 계정을 갱신한다) · nosync = 저장 계정을 갱신하지 않는 회차
 *   edgeN · edgeSame · hubSame = 이 포탈이 나눌 수 없는 자리의 수(splitShared.js elsewhereUse) — 막는 까닭이 아니다. 화면이 시작 전에 말하기만 한다.
 *   나누는 회차(split)의 n · accounts · names · stopped · refusedN 은 **이번에 실제로 보내는** 서버만이다(허용 시간 밖은 실행이 단계에서 뺀다 · total = 뺀 것까지 전부 — 승인 요청의 감사만 쓴다) — 전부를 세던 판은 한 대만 나누고도 감사에 ‘3대는 … 나눔’ 이라고 적었다(5차 반증 H-4 재현).
 *     막을지(ask 의 n · heldN)는 창 밖 서버까지 본다: 승인은 창이 열린 뒤에 할 수 있어, 요청할 때 말하지 않으면 그때 막혀 요청이 지워진다. 그 법인을 빼고 시작하려면 ‘법인 한정’ 으로 고른다.
 *   ⚠ 라우트(wave-preview)는 여기서 `held`(까닭별 대수 — 코드가 열쇠인 내부 칸)와 `total` 만 빼고 **그대로** 싣는다. 이름을 옮겨 적지 말 것 — 화면은 이 이름(heldN · heldText)을 읽는다(반증 secweb-1).
 */
export async function waveShared(op, rows) {
  const db = await pwDb(); const light = []; const pause = createYielder(); const planned = plannedOf(db, op.id); const moved = await movedVms();
  if (!demoChannelsInUse()) for (const t of rows) { await pause(); light.push(lightRow(t, moved)); }   // 데모 회차의 서버는 실제 등록부에 없다
  const o = { other: otherValue(db, op.id, rows), waits: light.some((r) => r.sameIp === '?') ? await refWaits(op.id) : null }; const u = await sharedUse(light, planned, o); const mode = splitMode(op);
  const go = mode === 'split' && u.n ? openNow(op.cfg.settings, rows) : null; const sent = !go || go.size === rows.length ? u : await sharedUse(light.filter((r) => go.has(r.key)), planned, o);
  return { ...u, n: sent.n, accounts: sent.accounts, names: sent.names, stopped: sent.stopped, refusedN: sent.refusedN, total: u.n, ...await elsewhereUse(light, planned), heldText: u.heldN ? heldText(u.held) : '', mode };
}
/** 지금 허용 시간 안인 서버의 번호 — 실행(`execute`)이 묶음마다 보는 것과 같은 판정(법인 묶음마다 한 번만). */
function openNow(set, rows) {
  const seen = new Map(); const out = new Set();
  for (const t of rows) { const corps = corpsOf(t); const id = corps.join('\n'); if (!seen.has(id)) seen.set(id, windowOpen(set, corps)); if (seen.get(id)) out.add(t.key); }
  return out;
}
/** 사전 점검에서 이 계정으로 통한 값의 지문(root 는 su 로 통한 값까지) — 없으면 ''. */
const passedFp = (combo, account) => { const c = jparse(combo, null); return (c?.a === account ? c.fp : account === 'root' ? c?.rfp : '') || ''; };
/**
 * 이 값이 바꾸기 전의 값이 **아닌 것이 분명한가** — 사전 점검에서 통한 값(root 는 su 로 통한 값)과 견준다. 이 계정이 지나온 값이면 우리 값이다. **그런 값이 없으면 모른다(false)**: sudo 로 바꿀 root 는 점검이 값을 확인하지 않는다 —
 *  원장의 현재 값으로 견주던 판은 사람이 그 사이 바꾼 root 의 낡은 원장 값을 믿고, 같은 서버의 줄을 ‘다른 서버’ 라며 막지도 말하지도 않았다: 바꾼 뒤 옛 공통 비밀번호가 나가 공통 계정이 멈춘다(6차 재현).
 */
function otherValue(db, opId, rows) {
  const given = new Map(rows.filter((t) => t.combo !== undefined).map((t) => [t.key, t.combo]));   // 고른 줄에는 조합 칸이 없다(`SEAT`) — 묻는 서버의 것만 읽는다
  return async (key, account, value) => {
    const was = passedFp(given.has(key) ? given.get(key) : db.get('SELECT combo FROM op_targets WHERE op_id = ? AND key = ?', opId, key)?.combo, account); if (!was) return false;
    const fp = await L.fingerprint(value); return fp !== was && !(await L.pastFps(key, account)).has(fp);
  };
}
const splitMode = (op) => (splitOn(op) ? 'split' : op.cfg.settings.credSync === false ? 'nosync' : op.cfg.method === 'single' ? 'single' : 'ask');
const sharedNames = (u) => (u.names.length ? `공통 계정 ${u.names.map((n) => `‘${n}’`).join(', ')}${u.accounts > u.names.length ? ` 외 ${u.accounts - u.names.length}개` : ''}` : '공통 계정');
export const SHARED_ASK = (u) => (u.n && !u.heldN ? `이번에 바꿀 서버 가운데 ${u.n}대가 ${sharedNames(u)}의 비밀번호로 붙습니다 — 나누지 않고 바꾸면 그 공통 계정의 값이 어느 서버와도 맞지 않게 되어, 같은 계정을 쓰는 서버 전부의 수집이 멈출 수 있습니다. ‘나누고’ 단추로 시작하세요(공통 계정은 그대로 쓰고, 바꾼 서버만 자기 비밀번호로 붙습니다).`
  : `공통 계정을 쓰는 서버인지 확인하지 못한 서버가 있어 시작하지 않았습니다: ${heldText(u.held)}`);
export const SHARED_HELD = (u) => `공통 계정을 쓰는 서버의 비밀번호를 나눌 수 없어 시작하지 않았습니다: ${u.heldText}`;
const SHARED_CANNOT = '공통 계정을 쓰는 서버의 비밀번호를 나눌 수 없습니다';
/** 공통 계정 때문에 시작할 수 없는가(`waveShared` 의 답으로 · 순수) — 시작과, 승인하기 전에 미리 알리는 것(`approvalGapOf`)이 같은 판정을 쓴다. @returns {null|{text:string, canSplit:boolean}} */
const sharedStop = (sh) => (sh.mode === 'ask' && sh.n + sh.heldN ? { text: SHARED_ASK(sh), canSplit: sh.n > 0 && !sh.heldN } : sh.mode === 'split' && sh.heldN ? { text: SHARED_HELD(sh), canSplit: false } : null);
/** 승인하려는데 요청 때 없던 공통 계정 서버가 생겼다 — 승인자는 나누기를 켤 수 없으므로 요청을 지우고 다시 요청하게 한다(‘요청 뒤 대상이 달라졌습니다’ 와 같은 길 · 반증 secweb-4). */
const SHARED_LATE_WHY = '요청 뒤 공통 계정으로 접속하는 서버가 생겼습니다';
export const SHARED_LATE = `${SHARED_LATE_WHY} — 나누고 다시 요청하세요`;
/** 나누지 않는 회차가 도는 사이 아직 차례가 오지 않은 서버를 공통 계정으로 옮겼다 — 시작할 때 한 번만 보던 판은 그대로 바꿔, 다음 수집에서 그 계정을 쓰는 서버가 모두 멈췄다(재현). 이어 하기가 다시 물어 ‘나누고’ 단추를 보인다. */
export const SHARED_LATE_RUN = '요청 뒤 공통 계정으로 접속하는 서버가 생겼습니다 — 바꾸지 않은 서버는 대기로 남겨 두고 멈췄습니다. ‘나누고’ 단추로 이어 하세요';
export const SHARED_LATE_HELD = (u) => `공통 계정을 쓰는 서버인지 확인하지 못해 멈췄습니다: ${heldText(u.held)} 바꾸지 않은 서버는 대기로 남습니다.`;

/**
 * 이번에 들어가는 서버 가운데 지금 변경 허용 시간 밖이라 **보내지 않을** 서버(순수 — 화면의 확인 상자 · 시작 응답). 모두 창 안이면 null.
 *   v3.141 반증 E-10(재현): 시작하기 전에는 말이 없었고, 네 대 가운데 두 대만 바꾸고도 '4대를 시작했습니다' 라고 답했다. 수가 많은 법인부터 — 이름은 **닫혀 있는** 법인이다(적힌 법인은 열려 있고 주소가 같은 목록 서버의 법인이 닫혀 있으면 그 법인).
 * @param {number} [until] 이 시작이 기다리는 승인의 시한 — 그 전에 이 서버들의 허용 시간이 하나도 열리지 않으면 `late`(6차 반증 F2 재현: ‘허용 시간이 되면 승인하세요’ 라고 했는데 요청의 시한이 먼저 지났다)
 * @returns {null|{n:number, all:boolean, never:boolean, neverNow?:true, neverThen?:true, late?:true, corps:Array<{corp:string, name:string, n:number}>}} never = 그 서버들은 허용 시간이 함께 열리는 때가 없다 · neverNow = 지금 설정만으로도 그런 서버가 있다(회차를 새로 만들어도 풀리지 않는다) · neverThen = 만들 때의 창만으로 그런 서버가 있다(설정을 되돌려도 풀리지 않는다)
 */
export function outsideOf(set, rows, until = 0) {
  if (!set?.windows?.length) return null;
  const seen = new Map(); const by = new Map(); let n = 0; let never = true; let neverNow = false; let neverThen = false; const then = set.window?.enabled === true ? [set.window] : [];   // 법인 묶음마다 한 번만 판정한다
  for (const t of rows) {
    const corps = corpsOf(t); const id = corps.join('\n');
    if (!seen.has(id)) { const shut = corps.findIndex((c) => !windowOpen(set, c)); const no = shut >= 0 && windowNever(set, corps); seen.set(id, { corps, shut, never: no, now: no && windowNever({ windows: set.windowsNow }, corps), then: no && windowNever({ windows: then }, corps) }); }
    const v = seen.get(id); if (v.shut < 0) continue;
    n += 1; never &&= v.never; neverNow ||= v.now; neverThen ||= v.then; const at = `${v.shut ? 1 : 0}\n${corps[v.shut]}`; let c = by.get(at);
    if (!c) by.set(at, c = { corp: corps[v.shut] || '', name: v.shut ? `${sameCorps(t)[v.shut - 1][1]}(주소가 같은 서버)` : jparse(t.ref, {})?.corpName || t.corp || '', n: 0 });
    c.n += 1;
  }
  const late = n && until && !never ? ![...seen.values()].some((v) => v.shut >= 0 && windowOpens(set, v.corps, until)) : false;
  return n ? { n, all: n === rows.length, never, ...(!never ? (late ? { late } : {}) : neverNow ? { neverNow } : neverThen ? { neverThen } : {}), corps: [...by.values()].sort((a, b) => b.n - a.n) } : null;
}

/**
 * 단계 시작. 다른 사람의 승인이 필요한 시작이면(`approval.approvalNeed` — 전체 단계 · 승인 없이 바꾼 서버가 정한 비율을 넘음) 승인 요청만 남기고 돌아온다(needApproval).
 *  · 다른 사람의 승인 요청이 기다리는 동안에는 시작하지 않는다(말없이 그 요청을 덮거나 지우지 않는다). 요청한 본인이 다시 시작하면 새 요청으로 바뀐다.
 *  · 한 대도 나갈 수 없으면(허용 시간 밖 · 보낼 곳이 없음 — `blockedOf`) 확인 · 승인을 묻기 전에 거절한다(재현 r18 — 승인하고 시작했는데 0대였고 화면은 '시작했습니다' 였다). 일부만 그러면 그 서버는 단계에서 빠져 대기로 남는다.
 *  · `seen` = 누른 사람이 화면에서 본 다음 단계(번호 · 대수). 그 사이 다른 사람이 시작해 단계가 달라졌거나 대수가 늘었으면 시작하지 않는다.
 *  · `ackDigest` = 살펴본 것의 표지(`ackNeed` — 미리보기가 준다). 지금 확인할 것과 다르면 표시(`ackAttention`)를 받지 않는다. 라우트는 늘 글자로 준다(본문에 없으면 '') — undefined 는 견주지 않는다(같은 프로세스 안의 부름).
 *  · `splitShared` = 이 회차의 ‘공통 계정 나누기’ 를 지금부터 켠다(만들 때 끈 회차 · 이 칸이 없던 판이 만든 회차). 받아들인 시작에만 저장한다.
 * @param {{by:string, corps?:string[], keys?:string[], ackAttention?:boolean, ackDigest?:string, seen?:{wave:number,count:number}|null, splitShared?:boolean, _approved?:object}} o `_approved` = 방금 승인한 미리보기(`approveWaveInner` — 다시 고르지 않는다)
 */
export const startWave = (opId, { by = '', corps = null, keys = null, ackAttention = false, ackDigest, seen = null, splitShared = false } = {}) => withClaim(opId, () => startWaveInner(opId, { by, corps, keys, ackAttention, ackDigest, seen, splitShared }));
async function startWaveInner(opId, { by = '', corps = null, keys = null, ackAttention = false, ackDigest, seen = null, splitShared = false, _approved = null } = {}) {
  const pv = _approved || await previewWave(opId, { corps, keys, split: splitShared });
  await nextLoopTurn();   // 고르기 → 배정을 한 덩어리로 잇지 않는다(이 회차는 선점돼 있어 그 사이 이 회차의 줄 · 승인 요청은 바뀌지 않는다). 승인 판정과 배정 사이에는 양보하지 않는다 — 다른 회차가 함께 시작하면 승인 없는 상한을 함께 넘는다
  const { op, wave, rows } = pv;
  await ensureIdle(op);
  readableSettings();
  const db = await pwDb();
  if (['created', 'prechecked'].includes(phaseOf(db, op))) throw opError(409, '새 값을 먼저 만드세요(계획)');
  { const vs = await L.vaultOk(true); if (!vs.ok) throw Object.assign(new Error(vs.reason), { code: 'PW_VAULT', status: vs.code === 'passwords-need-encryption' ? 409 : 503, vaultCode: vs.code }); }   // 반증 3회차: 회차를 만든 뒤 저장 방식 · 키가 바뀌었으면 시작하지 않는다
  if (!rows.length) throw opError(400, '이 단계에 넣을 서버가 없습니다(사전 점검 통과 · 새 값 있음 · 대기 상태인 서버가 없습니다)');
  // ‘나누고 시작’ — **메모리의 op.cfg 에만** 얹어 판정하고, 저장은 이 시작이 받아들여질 때(승인 요청을 적거나 '진행 중' 으로 바꿀 때) 그 쓰기에 함께 싣는다. 여기서 먼저 저장하면 거절된 시작이
  //   회차의 설정을 바꿔 놓고(재현 — 다음 시작이 묻지 않고 나눴다), 남이 올린 승인 요청의 내용도 승인자 모르게 바뀐다.
  const turnOn = splitShared === true && op.cfg.splitShared !== true;
  if (turnOn) {
    if (op.cfg.method === 'single') throw opError(400, SPLIT_SINGLE_TEXT, { code: 'bad-input' });
    op.cfg = { ...op.cfg, splitShared: true };
  }
  if (seen && (seen.wave !== wave || rows.length > seen.count)) throw opError(409, `그 사이 이 회차가 달라졌습니다 — 화면에서 본 것과 다른 단계(${rows.length}대)가 시작될 참이라 멈췄습니다. 다시 계산한 단계를 확인하고 시작하세요`, { code: 'preview-changed' });
  const need = ackNeed(db, op, pv);
  if (need.unfinished) throw opError(409, '앞 단계가 아직 끝나지 않았습니다');
  const set = op.cfg.settings;
  const route = await routeNow(db, op, rows, 'change', pv.where); refuseBlocked(blockedOf(set, rows, route.stuck), pv.others);   // 방금 고를 때 물은 답을 그대로 쓴다(1초 안이면) — 그 사이 막힌 것도 여기서 걸린다
  // 공통 계정으로 붙는 서버를 나누지 않고 바꾸면 그 계정을 쓰는 서버 전부의 수집이 멈춘다 — 나누기를 켜지 않았거나 나눌 수 없으면 시작하지 않는다
  const sh = await waveShared(op, route.go); const no = sharedStop(sh); if (no) throw opError(409, no.text, { code: 'PW_SHARED', canSplit: no.canSplit });
  // 바꾼 뒤에 저장하지 못할 서버가 있으면 시작하지 않는다 — 확인 · 승인을 묻기 전에(고치고 다시 눌러야 하는 것이라 먼저 말한다)
  { const moved = await movedVms(); const no = set.credSync === false ? null : await storeRefusal(route.go.map((t) => lightRow(t, moved)), { accountsOf: plannedOf(db, op.id), split: splitOn(op) }); if (no) throw opError(409, storeRefusedText(no), { code: 'PW_STORE' }); }
  await nextLoopTurn();   // 저장 자리 보기 → 승인 판정 · 배정을 한 덩어리로 잇지 않는다(이 아래로는 양보하지 않는다)
  const splits = { split: sh.mode === 'split' ? sh.n : 0, turnedOn: turnOn && splitOn(op) };   // 화면 · 감사 문구가 읽는다(값 없음) · turnedOn = 이번 시작이 나누기를 켰다
  if (!_approved && approvalPending(op.approvals) && !same(op.approvals.requestedBy, by)) throw opError(409, '다른 설정 소유자의 승인 요청이 기다리고 있습니다 — 그 요청을 승인하거나 취소한 뒤 시작하세요', { code: 'approval-pending' });
  const stale = ackAttention && ackDigest !== undefined && ackDigest !== need.digest;   // 표시는 했는데 그때 본 것이 지금 확인할 것이 아니다
  if (need.digest && (!ackAttention || stale)) throw opError(409, `${stale ? `화면에서 살펴본 것과 지금 확인할 것이 다릅니다${ackDigest ? '' : '(이 화면은 무엇을 살펴봤는지 보내지 않습니다 — 화면을 새로 고치세요)'}. ` : ''}${ackText(need, pv.resume)}`, { needAck: true, attention: need.attention, unknown: need.unknown, trip: need.trip, ackDigest: need.digest, ...(stale ? { code: 'ack-changed' } : {}) });
  const ask = _approved ? null : approvalNeed(db, op, pv);
  if (ask?.need) {
    const digest = approvalDigest(op, wave, rows.map((r) => r.key));
    // 승인할 사람이 볼 것(대수 · 법인별 · 확인 필요 · 까닭)과, 승인할 때 같은 미리보기를 다시 만드는 데 필요한 것(고른 법인 · 서버)을 함께 적는다
    editNote(db, op.id, dropGoneNote);
    const approvals = { wave, requestedBy: by, requestedAt: now(), digest, resume: pv.resume, ...(pv.spans ? { spans: pv.spans } : {}), corps: corps || null, keys: keys?.length ? keys : null, count: rows.length, byCorp: byCorpOf(rows), ackAttention: !!ackAttention, attention: need.attention, unknown: need.unknown, trip: need.trip, acked: need.items, why: ask.why, share: ask.share };
    startTx(db, () => { setOpSync(db, op.id, { approvals }); if (turnOn) patchCfg(db, op.id, { splitShared: true }); });
    return { needApproval: true, wave, count: rows.length, digest, why: ask.why, whyText: approvalWhyText(ask), ...splits, split: sh.mode === 'split' ? sh.total : 0 };   // 요청은 단계의 서버 전부를 말한다(대수도 그렇다) — 실제로 나눈 수는 승인해 시작한 줄에 남는다
  }
  // 시작은 한 트랜잭션이다(v3.141): 단계 배정 · 회차 상태 · 재검증 예약. 예전에는 따로 써서, 배정만 되고 상태 쓰기가 실패하면 돌지 않는 단계가 남았고 · 재검증은 실행이 끝까지 가야만 예약돼
  //   도중에 멈춘 실행(저장 실패 · 재시작)이 바꾼 서버는 영영 재검증되지 않았다(재현 r10b).
  const schedule = () => { const at = now() + set.reverifyHours * 3_600_000; return set.reverifyHours > 0 ? { reverifyAt: at, reverifyFrom: at, reverifiedAt: null, reverifyTries: 0 } : {}; };
  let since = 0; let pendingOk = false;
  startTx(db, () => {
    if (pv.released.length) db.run(`UPDATE op_targets SET ${OUT_OF_WAVE} WHERE ${BY_KEYS} AND state = 'pending'`, op.id, JSON.stringify(pv.released));   // 고르지 않은 법인에 멈춰 있던 서버 — 대기로
    // 승인 표지(approval.js): 이번 시작이 승인을 받았거나 이미 승인받은 서버면 1 · 2인 승인이 꺼져 있으면 0 · 아니면 2
    db.run(`UPDATE op_targets SET wave = ?, pilot = ?, reason = '', approved = CASE WHEN approved = 1 THEN 1 ELSE ? END WHERE ${BY_KEYS}`, wave, wave === 0 ? 1 : 0, _approved ? 1 : set.twoPerson === false ? 0 : 2, op.id, JSON.stringify(rows.map((t) => t.key)));
    route.write();
    since = (db.get('SELECT MAX(done_at) AS t FROM op_targets WHERE op_id = ? AND wave = ?', op.id, wave)?.t || 0) + 1;
    pendingOk = ackAttention === true && !!db.get("SELECT 1 AS x FROM op_targets WHERE op_id = ? AND state = 'verify-pending' LIMIT 1", op.id);
    // 승인 기록은 그 승인으로 시작한 단계가 끝날 때까지(멈췄다 이어 하는 동안에도) 남기고, 다른 시작에는 남기지 않는다 — 대기 중이던 자기 요청도 여기서 거둔다(대상이 달라졌다)
    const keepApproval = op.approvals?.approvedBy && (_approved || (pv.resume && op.approvals.wave === wave));
    //   승인된 단계를 이어 하면서 나누기를 켰으면 승인을 다시 묻지는 않는다(대상도 새 값도 승인받은 그대로고, 켜는 쪽이 더 안전하다). 다만 승인자가 보지 못한 결정이므로 누가 · 언제 켰는지 승인 기록에 남긴다
    setOpSync(db, op.id, { status: 'running', phase: 'wave', wave, note: '', approvals: keepApproval ? (turnOn ? { ...op.approvals, splitOnBy: by, splitOnAt: now() } : op.approvals) : null });
    patchCfg(db, op.id, { trip: null, ...(turnOn ? { splitShared: true } : {}), ...schedule() });
  });
  const live = { ...op, wave, phase: 'wave' };
  const done = background(live, 'change', async (run) => {
    run.where = route.where;
    if (route.note) noteProblem(db, op.id, run, route.note);
    await execute(live, 'change', await fullRows(db, op.id, route.go), run);
    // 이번에 넣기로 했는데 보내지 못한 서버(엣지가 가져가지 않음 · 통신이 어긋나 그 법인에서 멈춤) — 끝난 것처럼 보이지 않게 '멈춤' 으로 두고 대수를 적는다
    if (!run.stop) {
      const mine = new Set(rows.map((r) => r.key));
      const left = db.all("SELECT key FROM op_targets WHERE op_id = ? AND wave >= 0 AND state = 'pending'", op.id).filter((r) => mine.has(r.key)).length;
      if (left) run.left = `보내지 못한 서버 ${left}대가 이 단계에 남아 있습니다 — 까닭을 고친 뒤 이어서 시작하세요`;
    }
    patchCfg(db, op.id, schedule());   // 끝난 시각부터 다시 잰다
  }, null, { since, pendingOk });
  const out = outsideOf(set, route.go)?.n || 0;   // 허용 시간 밖 — 실행이 단계에서 뺀다
  return { started: route.go.length - out, outside: out, stuck: route.stuck.size, old: route.old, wave, ...splits, done };
}

/** 걸려 있는 승인 요청을 이제 승인할 수 없는 까닭(말) → 요청한 사람이 할 일. */
const LOST_WHY = '요청한 사람이 지금은 전체 범위의 설정 소유자가 아닙니다';
const GAP_TEXT = Object.freeze({ targets: '요청 뒤 대상이 달라졌습니다', aged: '포탈을 올리기 전에 낸 요청이라, 지금 판이 고른 대상과 다릅니다', ack: '요청 뒤 확인이 필요한 서버가 늘었거나 달라졌습니다', old: '포탈을 올리기 전에 낸 요청이라, 요청한 사람이 무엇을 살펴봤는지 알 수 없습니다' });
/**
 * 그 요청이 지금도 승인되는가(동기) — '' = 된다. 대상 · 단계가 그대로이고, 요청한 사람이 살펴봤다고 한 것(`acked`)에 없던 것이 생기지 않았어야 한다(줄기만 했으면 된다).
 *   앞 판이 적은 요청에는 살펴본 것이 적혀 있지 않다(3차 반증 ZE-2 재현: 0대로 읽어, 달라진 것이 없는데 '늘었거나 달라졌습니다' 라고 했다) — 살펴볼 것이 없을 때만 승인된다.
 */
function approvalGap(db, op, ap, pv) {
  const known = Array.isArray(ap.acked); if (approvalDigest(op, pv.wave, pv.rows.map((r) => r.key)) !== ap.digest) return known ? 'targets' : 'aged';   // 앞 판의 요청은 대상이 그대로여도 어긋날 수 있다(아직 점검하지 않은 서버를 세는 법이 달라졌다)
  const acked = new Set(known ? ap.acked : []);
  return ackNeed(db, op, pv).items.some((x) => !acked.has(x)) ? (known ? 'ack' : 'old') : '';
}
/**
 * 걸려 있는 승인 요청을 이제 승인할 수 없는 까닭(고정 문구) — 없거나 기다리는 요청이 없으면 ''. **승인할 때와 같은 판정**이라, 승인할 사람은 OTP 를 쓰기 전에, 요청한 사람은 기다리는 동안 안다(ZE-2 · ZE-3).
 * @param {object} pv 방금 계산한 미리보기 — 요청과 같은 서버 · 단계면 그대로 쓰고, 아니면(다른 법인을 본 미리보기 · 고른 서버로 낸 요청) 요청의 범위로 다시 계산해 가린다
 * @param {{requesterOk?:((name:string) => boolean)|null, shared?:object|null}} [o] requesterOk = 요청한 사람이 지금도 자격이 있는가(승인과 같은 것 — 라우트가 준다) · shared = 방금 이 미리보기로 계산한 `waveShared`(다시 계산하지 않게)
 */
export async function approvalGapOf(pv, { requesterOk = null, shared = null } = {}) {
  const { op } = pv; const ap = op.approvals; if (!approvalPending(ap)) return '';
  if (requesterOk && !requesterOk(ap.requestedBy)) return LOST_WHY;
  const db = await pwDb(); let at = pv; let gap = approvalGap(db, op, ap, at);
  if (gap === 'targets' || gap === 'aged') { at = await previewWave(op.id, askedOf(ap)); gap = approvalGap(db, op, ap, at); }
  if (gap) return GAP_TEXT[gap];
  // 공통 계정을 **잠시 읽지 못할 뿐**이면(나눌 수 없음) 까닭으로 올리지 않는다 — 요청은 살아 있어 읽히면 그대로 승인된다. 그때는 승인 상자의 ‘지금은 승인해도 시작하지 않습니다 · 다시 확인’ 하나만 남는다(올리던 판은 같은 상자가 ‘취소하고 다시 요청하라’ 고도 했다 — 5차 반증 H-2)
  return sharedStop(at === pv && shared ? shared : await waveShared(op, sendable(at)))?.canSplit ? SHARED_LATE_WHY : '';
}

/**
 * 승인 — 요청자와 다른 사람이, **화면에서 본 그 요청**(digest)을, 시한 안에, 요청한 사람이 지금도 자격이 있을 때만(`requesterOk` — 라우트가 준다). 대상 · 확인 필요 서버가 요청 뒤 달라졌으면 무효다.
 *   v3.141 C2(재현 r23): 예전에는 표지를 받지 않아, 승인 화면을 열어 둔 사이 다시 만들어진 **다른 요청**(다른 법인 · 다른 대수)이 승인됐다.
 */
export const approveWave = (opId, { by = '', digest = '', requesterOk = null } = {}) => withClaim(opId, () => approveWaveInner(opId, { by, digest, requesterOk }));
async function approveWaveInner(opId, { by, digest, requesterOk }) {
  const op = await opRow(opId);
  await ensureIdle(op);
  readableSettings();   // 못 읽는 동안에는 아래의 '요청을 지운다' 판정도 하지 않는다 — 503 으로 답하고 요청은 둔다(반증 C-13)
  const ap = op.approvals;
  if (!ap || ap.approvedBy) throw opError(409, '승인을 기다리는 요청이 없습니다', { code: 'no-pending' });
  const db = await pwDb(); const drop = (why, code, text = `${why} — 다시 요청하세요`) => { voidApproval(db, op, why); throw opError(409, text, { code }); };
  if (!approvalPending(ap)) drop('승인할 수 있는 시한이 지났습니다', 'approval-expired');
  if (!by || same(by, ap.requestedBy)) throw opError(403, '요청한 사람은 승인할 수 없습니다 — 다른 설정 소유자가 승인해야 합니다', { code: 'same-person' });
  if (typeof digest !== 'string' || digest !== ap.digest) throw opError(409, '화면에서 본 승인 요청과 다릅니다 — 화면을 다시 읽고 확인한 뒤 승인하세요', { code: 'approval-changed' });   // 요청은 살아 있다(낡은 것은 화면이다)
  if (requesterOk && !requesterOk(ap.requestedBy)) drop(LOST_WHY, 'requester-lost', REQUESTER_LOST);
  const pv = await previewWave(opId, askedOf(ap));
  const gap = approvalGap(db, op, ap, pv); if (gap) drop(GAP_TEXT[gap], 'approval-changed', gap === 'targets' || gap === 'aged' ? undefined : `${GAP_TEXT[gap]} — 요청한 사람이 살펴보고 다시 요청해야 합니다`);
  const approvals = { ...ap, approvedBy: by, approvedAt: now() }; await setOp(op.id, { approvals });
  // 시작이 던지면(저장소 잠김 · 앞 단계 미완 등) 승인 표지를 되돌린다 — '승인됨' 으로 남으면 다시 승인할 수도 요청할 수도 없었다(v3.92 재반증 ②)
  try { return { ...await startWaveInner(opId, { by: ap.requestedBy, corps: ap.corps, keys: ap.keys, ackAttention: ap.ackAttention, _approved: { ...pv, op: { ...pv.op, approvals } } }), requestedBy: ap.requestedBy }; }
  catch (e) {
    // 공통 계정 때문에 막혔으면 되돌려 두지 않는다 — 승인하는 사람은 나누기를 켤 수 없어 이 요청으로는 나아갈 길이 없다. 요청한 사람이 까닭을 알게 회차 메모에도 남긴다(`voidApproval`)
    if (e?.code === 'PW_SHARED') { voidApproval(db, op, e.canSplit ? SHARED_LATE_WHY : SHARED_CANNOT); throw opError(409, e.canSplit ? SHARED_LATE : `${e.message} 승인 요청은 지웠습니다 — 까닭을 고친 뒤 다시 요청하세요.`, { code: 'PW_SHARED', canSplit: e.canSplit === true }); }
    await setOp(op.id, { approvals: ap }).catch(() => {}); throw e;
  }
}

/**
 * 승인 요청 취소(적용되지 않는 쪽) — 점검 · 검증이 도는 동안에도 된다. 없는 요청을 '취소했다' 고 답하지 않는다.
 *   `digest` = 화면에서 본 요청(승인과 같은 표지) — 그 사이 다른 요청으로 바뀌었으면 그 요청은 두고 거절한다(옛 화면의 취소가 다른 사람이 새로 낸 요청을 지우지 않게). 없으면 지금 요청(옛 화면 · API).
 *   `by` = 취소한 사람 — 요청한 사람이 아니면 그 사실을 회차 메모에 남긴다(요청한 사람의 화면에서는 상자만 사라진다).
 */
export const cancelApproval = (opId, { digest = '', by = '' } = {}) => withClaim(opId, async () => {
  const op = await opRow(opId);
  if (!op.approvals || op.approvals.approvedBy) throw opError(409, '승인을 기다리는 요청이 없습니다', { code: 'no-pending' });
  if (digest && digest !== op.approvals.digest) throw opError(409, '화면에서 본 승인 요청과 다릅니다 — 취소하지 않았습니다. 화면을 다시 읽고 확인하세요', { code: 'approval-changed' });
  if (by && !same(by, op.approvals.requestedBy)) voidApproval(await pwDb(), op, `${String(by).replace(/[()·/]/g, ' ').slice(0, 64)} 님이 취소했습니다`); else await setOp(op.id, { approvals: null });
  return { ok: true, requestedBy: op.approvals.requestedBy };
}, BUSY_TEXT, true);

/* ── 검증 · 재검증 · 정리 ───────────────────────────────────────────────── */

/** '변경 보냄 · 결과 모름' · '검증 대기' 서버를 새 값으로 확인한다(다시 보내지 않는다). */
export const startVerify = (opId, { re = false, keys = null, auto = false } = {}) => withClaim(opId, () => startVerifyInner(opId, { re, keys, auto: auto === true }));

/* 주기 재검증의 예약(회차 cfg): reverifyAt = 다음에 볼 시각 · reverifyFrom = 처음 예약한 시각(이 시각 뒤에 결론난 서버는 다시 보지 않는다) · reverifyTries = 돌린 횟수 · reverifiedAt = 끝난 시각. */
/** 못 본 서버가 남았을 때 다시 보는 최대 횟수(처음 포함) — 간격은 시도 창(최소 30분)에서 시작해 네 배씩 는다(기본 설정: 1 · 4 · 16 · 64시간 뒤). */
export const REVERIFY_TRIES = 5;
const reverifyFrom = (cfg) => Math.min(Number(cfg?.reverifyFrom) || Infinity, Number(cfg?.reverifyAt) || Infinity);
/** 주기 재검증이 아직 결론내지 못한 서버(닿지 못함 · 엣지가 꺼짐 · 결과를 받지 못함 …). */
const reverifyOpen = (t, from) => t.re_at == null || t.re_at < from;
/**
 * 재검증 실행이 끝난 뒤 예약을 정리한다(동기) — 결론이 나지 않은 서버가 남았으면 뒤로 미뤄 **그 서버만** 다시 본다.
 * v3.141(재현 r10): 예전에는 한 대도 확인하지 못해도(엣지가 꺼짐 · 회선 단절) '재검증 끝' 으로 적고 다시 돌지 않았다 — 닫힌 회차라 메모도 없었다.
 *  · 예약이 없거나 이미 끝났거나 **아직 때가 아니면** 건드리지 않는다: 사람이 예약 전에 눌러 본 재검증이 '하루 뒤에 한 번 더' 를 지우지 않는다.
 *  · 사람이 멈췄으면 끝난 것으로 둔다(멈춘 것을 자동으로 다시 돌리지 않는다 — '재검증' 단추로 언제든 다시 볼 수 있다).
 *  · **다시 보는 것은 아무것도 넣지 않은 서버뿐이다**(XA-10 — 자동 재시도 금지): 결과가 온 서버는 `applyVerify` 가 가리고, 넣었을 수 있는데 결과를 받지 못한 서버(회신 유실 · 도중에 포탈이 꺼짐 — **검증 묶음**의 보류가 남아 있다)는
 *    여기서 끝난 것으로 적고 그 까닭을 메모로 남긴다. 변경 묶음이 남긴 보류는 근거가 아니다 — 재검증이 보낸 것이 아니다. 말없이 끝내던 판은 도는 중에 꺼졌다 켜진 재검증이 확인하지 못한 서버를 어디에도 말하지 않았다(재현 5D).
 *  · 남은 서버는 재검증이 보는 서버 그대로 센다(`RECHECK`). `also` = 거기 들지 않지만 바꾼 값을 포탈에 적지 못해 재검증이 함께 보던 ‘확인 필요’ 서버(번호) — 세지 않으면 닿지도 못한 채 ‘재검증 끝’ 이 된다(4C-5).
 */
function settleReverify(db, opId, { human = false, also = [] } = {}) {
  const cfg = jparse(db.get('SELECT cfg FROM ops WHERE id = ?', opId)?.cfg, {});
  if (!cfg.reverifyAt || cfg.reverifiedAt || cfg.reverifyAt > now()) return;
  const from = reverifyFrom(cfg); const OPEN = `op_id = ? AND (re_at IS NULL OR re_at < ?) AND (${RECHECK} OR (state = 'check' AND key IN (SELECT value FROM json_each(?))))`; const open = [opId, from, JSON.stringify(also)];
  const lost = db.all(`SELECT key, detail FROM op_targets WHERE ${OPEN} AND key IN (SELECT key FROM attempt_holds WHERE op_id = ? AND kind = 'verify' AND batch LIKE '${VERIFY_BATCH}%' AND ts >= ?)`, ...open, opId, from);
  db.tx(() => {
    for (const { key, detail } of lost) {
      if (!String(detail || '').split(' · ').some((x) => isReverifyNote(x) && !x.startsWith(PASSED_HEAD))) putReverifyNote(db, opId, key, `${REVERIFY_MISS}결과를 받지 못함) ${stampZ()}`);   // 이 재검증이 이미 까닭을 적었으면 그것이 더 자세하다
      db.run('UPDATE op_targets SET re_at = ? WHERE op_id = ? AND key = ?', now(), opId, key);
    }
  });
  const left = db.get(`SELECT COUNT(*) AS n FROM op_targets WHERE ${OPEN}`, ...open).n;
  const tries = (Number(cfg.reverifyTries) || 0) + 1;
  if (!left || human || tries >= REVERIFY_TRIES) { patchCfg(db, opId, { reverifiedAt: now(), reverifyTries: tries }); return; }
  patchCfg(db, opId, { reverifyAt: now() + Math.max(30, Number(cfg.settings?.tryWindowMin) || 60) * 60_000 * 4 ** (tries - 1), reverifyFrom: from, reverifyTries: tries });
}
/**
 * 사람이 누른 검증 · ‘미변경’ 정리가 끝난 뒤(동기) — 주기 재검증이 이미 끝난 회차에 **그 뒤로** 재검증이 볼 서버(`RECHECK`)가 된 것이 있으면 재검증을 다시 예약한다(v3.141 — 재현 h7: 하루 뒤 한 번으로 끝나, 늦게 확인된 서버는
 *   영영 재검증되지 않았다). 처음 예약한 시각(`reverifyFrom`)은 그대로라, 이미 결론난 서버는 다시 보지 않는다.
 *   끝난 재검증이 그만 보기로 한 서버(사람이 멈췄거나 횟수를 다 쓴 나머지)는 이때 끝난 것으로 적는다(`re_at`) — 2차 반증 YC-10 재현: 적지 않으면 사람이 멈춘 재검증이, 다른 서버 하나를
 *   검증한 것만으로 전부 되살아났다. 그 서버들도 '재검증' 단추로는 언제든 다시 볼 수 있다.
 */
function rescheduleReverify(db, opId) {
  const cfg = jparse(db.get('SELECT cfg FROM ops WHERE id = ?', opId)?.cfg, {}); const hours = Number(guardSettings(cfg.settings || {}, loadSettings()).reverifyHours) || 0;   // 시작할 때와 같은 값(회차 · 지금 가운데 강한 쪽)
  const end = Number(cfg.reverifiedAt) || 0; const LATE = `op_id = ? AND ${RECHECK} AND COALESCE(done_at, 0)`;
  if (!end || hours <= 0 || !db.get(`SELECT 1 AS x FROM op_targets WHERE ${LATE} >= ? AND re_at IS NULL LIMIT 1`, opId, end)) return;   // 같은 순간이면 뒤의 일이다 — 재검증이 도는 동안에는 끝나는 서버가 없다
  const from = reverifyFrom(cfg);
  db.tx(() => {
    db.run(`UPDATE op_targets SET re_at = ? WHERE ${LATE} < ? AND (re_at IS NULL OR re_at < ?)`, end, opId, end, from);
    patchCfg(db, opId, { reverifiedAt: null, reverifyAt: now() + hours * 3_600_000, reverifyFrom: from, reverifyTries: 0 });
  });
}
/**
 * '확인 필요' 서버 가운데 지금 다시 넣지 않는 것(번호 — 시도 창을 기다린다): 이 회차가 보낸 계정마다 창 안에 거부가 있거나(다시 넣을 것이 남지 않았다), 로그인 계정의 거부가 상한에 닿았다.
 *   v3.141(재현 C1): 예전에는 거부가 하나라도 있으면 서버를 통째로 미뤘다 — 로그인 계정의 새 값만 거부되고 root 는 바뀌었는지 모르는 서버를 시도 창이 지날 때까지 확인할 수 없었다.
 *   root 는 su 로 거부된 것도 센다(`sameAcct`). '보낸 계정의 거부' 는 **변경을 보낸 뒤의 것만**이다 — 그 앞의 거부는 점검이 넣어 본 후보의 것이다. 로그인 계정의 상한은 창 전체로 센다(서버의 횟수다).
 */
function recentlyRejected(db, op) {
  const from = now() - op.cfg.settings.tryWindowMin * 60_000; const idOf = (r) => accountKey(/windows$/.test(r.kind) ? 'windows' : '', sameAcct(r.account));
  const bad = new Map(); const late = new Map();   // key → Map(계정 → 창 안 거부 수) · key → 변경을 보낸 뒤에 거부된 계정
  for (const r of db.all("SELECT a.key AS key, a.account AS account, a.ts AS ts, t.kind AS kind, t.sent_at AS sent_at FROM op_targets t JOIN attempts a ON a.key = t.key WHERE t.op_id = ? AND t.state = 'check' AND a.ts >= ? AND a.result = 'reject'", op.id, from)) {
    if (!bad.has(r.key)) { bad.set(r.key, new Map()); late.set(r.key, new Set()); }
    const m = bad.get(r.key); m.set(idOf(r), (m.get(idOf(r)) || 0) + 1);
    if (r.ts >= (r.sent_at || 0)) late.get(r.key).add(idOf(r));
  }
  if (!bad.size) return new Set();
  const open = new Set();   // 보낸 뒤 거부되지 않은 '보낸 계정' 이 하나라도 있는 서버
  for (const r of db.all("SELECT l.key AS key, l.account AS account, t.kind AS kind FROM ledger l JOIN op_targets t ON t.op_id = l.plan_op AND t.key = l.key WHERE l.plan_op = ? AND l.plan IS NOT NULL AND l.phase IN ('sent','check') AND t.state = 'check'", op.id)) if (!late.get(r.key)?.has(idOf(r))) open.add(r.key);
  const login = new Map(db.all("SELECT key, kind, login_account AS account FROM op_targets WHERE op_id = ? AND state = 'check' AND login_account != ''", op.id).map((r) => [r.key, idOf(r)]));
  return new Set([...bad].filter(([key, m]) => !open.has(key) || (m.get(login.get(key)) || 0) >= op.cfg.settings.perAccountTries).map(([key]) => key));
}
/**
 * 앞선 확인(새 값 로그인)의 답을 `min` 번 넘게 받지 못한 서버(번호) — 거부였을 수 있으므로 시도 창이 지날 때까지 다시 보내지 않는다(v3.141 — holds.js).
 * 사람이 누른 검증은 계정당 상한까지 · 주기 재검증(자동)은 한 번이라도 답을 못 받았으면 보내지 않는다. root 는 su 로 넣은 것도 함께 센다(서버의 횟수는 하나다).
 */
function unansweredVerify(db, op, min) {
  return new Set(db.all("SELECT h.key FROM attempt_holds h JOIN op_targets t ON t.key = h.key WHERE t.op_id = ? AND h.kind = 'verify' AND h.ts >= ? GROUP BY h.key, CASE h.account WHEN 'su:root' THEN 'root' ELSE h.account END HAVING COUNT(*) >= ?",
    op.id, now() - op.cfg.settings.tryWindowMin * 60_000, min).map((r) => r.key));
}
/**
 * 재검증이 **보낼 계정**이 시도 창 안에서 이미 상한을 넘겨 통하지 않은 서버(번호) — 창이 지날 때까지 보내지 않는다. 돌려주는 함수에 서버들을 조각으로 넘긴다(동기).
 *   재현(4차 4A-G): 재검증은 자기가 보낸 확인만 세었다 — 다른 회차의 점검이 상한을 다 쓴 서버에 사람이 재검증을 누를 때마다 root 에 하나씩 더 쌓였다(상한 2회에 네 번 · 3회에 여섯 번).
 *  · **한 번은 보낸다**: 점검은 상한에서 멈추므로 상한 + 1 부터가 재검증까지 어긋난 것이다. 점검을 방금 돌렸다는 까닭으로 맞는 값의 확인을 막지 않는다.
 *  · 세는 것 = 그 계정이 마지막으로 맞은 **뒤의** 거부와 답 없는 시도 — 같은 서버일 수 있는 다른 기록의 것까지(점검과 같은 범위 — `records.nearAmong`). 다만 다른 기록에서 맞은 것으로 이 서버의 실패를 지우는 것은 지금도 같은
 *    서버라고 말할 수 있을 때뿐이다. root 는 su 로 넣은 것 · sudo 에 물어 쌓인 것도 센다(서버의 횟수는 하나다 — holds.js). 로그인 계정이 sudo 에서
 *    쌓은 것은 세지 않는다(그 값은 맞고, 로그인되면 0 으로 돌아간다). **검증** 묶음의 sudo 몫도 세지 않는다 — 검증은 root 의 실패가 될 sudo 에 묻지 않는다: 세면 엣지의 회신을 한 번 잃은 서버(미리 적은 넷이 남는다)를
 *    시도 창이 지날 때까지 다시 확인하지 못했다(재현 `pwrotateHunt3123a` M2). 그 묶음의 답 없는 확인은 한 번으로 센다.
 *  · **보낼 계정만** 본다 — 서버 전체의 수로 막으면, 점검에서 다른 계정의 후보가 거부된 서버를 거부된 적 없는 값으로도 확인하지 못한다(v3.118 5차 1번).
 */
function overTried(db, op, redo = new Map(), auto = false) {
  const { tryWindowMin, perAccountTries } = op.cfg.settings; const from = now() - tryWindowMin * 60_000;
  const failing = new Set(db.all("SELECT key FROM attempts WHERE ts >= ? AND result = 'reject' UNION SELECT key FROM attempt_holds WHERE kind IN (SELECT value FROM json_each(?)) AND ts >= ?", from, JSON.stringify(HOLD_KINDS), from).map((r) => r.key));
  const by = (list) => { const m = new Map(); for (const r of list) { const l = m.get(r.key); if (l) l.push(r); else m.set(r.key, [r]); } return m; };
  return (rows) => {
    const out = new Set(); if (!failing.size || !rows.length) return out; const redone = new Set(rows.filter((t) => t._re === true).map((t) => t.key)); const keys = rows.map((t) => t.key);
    const hints = new Map(db.all(`SELECT key, ref FROM op_targets WHERE ${BY_KEYS} AND instr(ref, '"twin"') > 0`, op.id, JSON.stringify(keys)).map((r) => [r.key, hintOf(r.key, '', jparse(r.ref, {}))]));
    const near = new Map(); for (const [key, more] of nearAmong(db, keys, hints)) { const all = [key, ...more.keys()]; if (all.some((x) => failing.has(x))) near.set(key, { all, same: (k) => k === key || more.get(k) === true }); }
    if (!near.size) return out;
    const some = JSON.stringify([...new Set([...near.values()].flatMap((x) => x.all))]); const IN = 'key IN (SELECT value FROM json_each(?)) AND ts >= ?';
    const tried = by(db.all(`SELECT id, ts, key, account, result FROM attempts WHERE ${IN}`, some, from)); const held = by(db.all(`SELECT ts, batch, key, account, kind FROM attempt_holds WHERE ${IN}`, some, from));
    for (const t of db.all(`SELECT key, kind, channel, state, accounts, login_account, ref FROM op_targets WHERE ${BY_KEYS}`, op.id, JSON.stringify([...near.keys()]))) {
      const family = jparse(t.ref, {}).family; const idOf = (a) => accountKey(family, sameAcct(a)); const { all, same } = near.get(t.key);
      const n = new Map(); const add = (a, k) => { const m = n.get(a) || new Map(); m.set(k, (m.get(k) || 0) + 1); n.set(a, m); };   // 계정 → 기록마다의 실패 수
      const log = all.flatMap((k) => tried.get(k) || []).sort((a, b) => a.ts - b.ts || a.id - b.id); for (const r of log) { const a = idOf(r.account); if (r.result === 'reject') add(a, r.key); else if (same(r.key)) n.delete(a); else n.get(a)?.delete(r.key); }
      // 보류는 맞음이 확인되면 그 기록의 것이 지워진다 — 다른 기록에서 맞은 것만 시각으로 견준다(값은 맞는데 횟수가 느는 서버가 있어, 자기 기록의 맞음과는 견주지 않는다 — 두 단계 인증)
      for (const k of all) for (const h of held.get(k) || []) { const a = idOf(h.account); if ((h.kind !== 'sudo' || (a === 'root' && !h.batch.startsWith(VERIFY_BATCH))) && !log.some((r) => r.key !== k && same(r.key) && r.result !== 'reject' && r.ts > h.ts && idOf(r.account) === a)) add(a, k); }
      const over = [...n].filter(([, m]) => [...m.values()].reduce((x, y) => x + y, 0) > perAccountTries).map(([a]) => a); if (!over.length) continue;
      if (redone.has(t.key)) t._re = true; const not = new Set([...L.elsewhereIn(db, t.key, { changed: !auto }).keys(), ...L.foreignIn(db, t.key)]);   // 이 재검증이 보내지 않는 계정(verifyInput 의 moved · foreign)
      const go = new Set(reverifyOf(db, op, t, redo.get(t.key)).filter((a) => !not.has(a)).map(idOf)); const login = idOf(t.login_account || ''); if (login && goesVia(op, t, family) && [...go].some((a) => a !== login)) go.add(login);
      if (over.some((a) => go.has(a))) out.add(t.key);
    }
    return out;
  };
}
/**
 * 검증할 대상 거르기 — 화면의 단추(`verifiable`)와 실행(`startVerifyInner`)이 이 함수 하나를 쓴다(v3.141 — 재현 h6: 단추에는 '1대' 라고 떴는데 누르면 '검증할 서버가 없습니다' 였다).
 *  · `waiting` = 시도 창이 지나야 하는 서버(방금 거부됐거나 답을 받지 못함) · `moving` = 다른 회차가 바꾸는 중이라 원장의 현재 값이 옛 값일 수 있는 서버(재검증하는 것만).
 *  · `tired` = 재검증할 서버 가운데 상한을 넘긴 것(`overTried`) — 많으면 부르는 쪽이 조각으로 미리 세어 넘긴다.
 *  · `_re` = 이 회차의 예정 값이 없는 '확인 필요'(재검증에서 거부된 서버) — 원장의 현재 값으로 본다(`applyVerify`).
 */
function pickVerify(db, op, rows, { re = false, auto = false, tired = null } = {}) {
  const out = { rows: [], waiting: 0, moving: 0 };
  if (!rows.length) return out;
  const busy = new Set(db.all("SELECT DISTINCT key FROM ledger WHERE plan IS NOT NULL AND plan_op != ? AND phase IN ('sent','check')", op.id).map((r) => r.key));
  const held = unansweredVerify(db, op, auto ? 1 : op.cfg.settings.perAccountTries);
  // v3.141: **'확인 필요' 서버도** 다시 확인한다(예전에는 길이 사람의 '미변경' 정리뿐이라, 서버에서 값을 맞춰 놓아도 포탈이 확인해 주지 못했다)
  const recent = re ? new Set() : recentlyRejected(db, op);
  const mine = re ? new Set() : new Set(db.all("SELECT DISTINCT key FROM ledger WHERE plan_op = ? AND plan IS NOT NULL", op.id).map((r) => r.key));
  const again = (t) => re || t._re === true; if (!re) for (const t of rows) if (t.state === 'check' && !mine.has(t.key)) t._re = true;
  const ask = tired ? [] : rows.filter((t) => again(t) && !held.has(t.key) && !recent.has(t.key)); const worn = tired || (ask.length ? overTried(db, op, new Map(), auto)(ask) : new Set());
  for (const t of rows) {
    if (held.has(t.key) || recent.has(t.key) || worn.has(t.key)) out.waiting += 1;
    else if (again(t) && busy.has(t.key)) out.moving += 1;
    else out.rows.push(t);
  }
  return out;
}
/** 저장 못 한 서버(`unsaved.unsavedOf`)에서 재검증이 볼 계정(번호 → 이름) — `miss` 는 그 가운데 바꾼 값을 적지 못한 것(엣지의 값이 다르거나 읽히지 않는다던 계정 `look` 은 다시 묻기만 한다). */
function redoOf(map) {
  const redo = new Map(); const lost = new Map();
  for (const [key, e] of map) { const miss = new Set([...e.again, ...e.edge]); if (miss.size) lost.set(key, miss); if (miss.size || e.look.size) redo.set(key, new Set([...miss, ...e.look])); }
  return { redo, lost };
}
/** 재검증이 볼 서버 — `RECHECK` + 바꾼 값을 포탈에 적지 못한 ‘확인 필요’ 서버. 자리 = 회차 번호 · 그 서버들의 번호(JSON). */
const RECHECK_ROWS = `op_id = ? AND (${RECHECK} OR (state = 'check' AND key IN (SELECT value FROM json_each(?))))`;
/** '결과 모르는 서버 검증' 을 지금 누르면 확인할 서버 수(`ready`) · 시도 창이 지나야 하는 수 · 다른 회차가 바꾸는 중인 수, 그리고 '재검증' 이 볼 서버 수(`again`) — 화면의 단추. */
export async function verifiable(op) {
  const db = await pwDb(); const { tryWindowMin, perAccountTries } = op.cfg.settings;
  // 화면이 4초마다 묻는다 — 쓴 것이 없으면 앞서 센 것(시도 창이 지나면 달라지므로 길어야 VERIFY_KEEP_MS)
  const counts = remembered(db, op, `verify\n${tryWindowMin}\n${perAccountTries}`, () => {
    const v = pickVerify(db, op, db.all("SELECT key, state FROM op_targets WHERE op_id = ? AND state IN ('sent','verify-pending','check')", op.id));
    return { ready: v.rows.length, waiting: v.waiting, moving: v.moving };
  }, VERIFY_KEEP_MS);
  const { redo } = redoOf(await U.unsavedView(op).catch(() => new Map()));   // 저장 계정을 읽지 못하는 동안 — 그 사정은 회차 응답이 따로 말한다
  const more = redo.size ? db.get("SELECT COUNT(*) AS n FROM op_targets WHERE op_id = ? AND state = 'check' AND key IN (SELECT value FROM json_each(?))", op.id, JSON.stringify([...redo.keys()])).n : 0;
  return { ...counts, again: more + remembered(db, op, 'recheck', () => db.get(`SELECT COUNT(*) AS n FROM op_targets WHERE op_id = ? AND ${RECHECK}`, op.id).n) };
}
const VERIFY_KEEP_MS = 10_000;
const NOT_THIS_SERVER = { 'other-server': '이 번호의 등록이 다른 서버로 바뀜', 'reg-gone': '등록이 지워짐' };
const TIRED_AT_ONCE = 200;   // 한 번에 횟수를 셀 서버 수(그 사이마다 양보한다)
async function startVerifyInner(opId, { re, keys, auto }) {
  const op = await opRow(opId);
  if (_runs.has(op.id) || op.status === 'running') throw opError(409, BUSY_TEXT);
  await fillOldRefs(op.id, { force: true }); const db = await pwDb();
  // 재검증은 이 회차가 바꾼 계정이 있는 서버(`RECHECK`) + 바꾼 계정을 포탈에 저장하지 못한 서버(다시 저장할 길이 없었다). 거부된 값은 여기 들지 않는다(unsaved.js — 다시 보내지 않는다).
  //   아직 결과를 모르는 서버(변경 보냄 · 검증 대기)는 검증이 먼저다.
  //   엣지의 값이 다르거나 읽히지 않는다던 계정(look)도 다시 묻는다 — 엣지의 지금 값은 재검증의 회신으로만 안다. 포탈에 바꾼 값이 없다고 말하는 것(lost)은 적지 못한 계정뿐이다.
  const { redo, lost } = redoOf(re ? await U.unsavedOf(op) : new Map());
  let rows = db.all(`SELECT ${SEAT}, re_at FROM op_targets WHERE ${re ? RECHECK_ROWS : "op_id = ? AND state IN ('sent','verify-pending','check')"} ORDER BY seq`, op.id, ...(re ? [JSON.stringify([...redo.keys()])] : []));
  const also = re ? rows.filter((t) => t.state === 'check').map((t) => t.key) : [];   // 예약을 정리할 때 함께 센다(`settleReverify`)
  if (keys) { const k = new Set(keys.map(String)); rows = rows.filter((t) => k.has(t.key)); }
  if (re && auto) { const from = reverifyFrom(op.cfg); rows = rows.filter((t) => reverifyOpen(t, from)); }   // 주기 재검증은 결론이 나지 않은 서버만 — 이미 통과한 서버에 다시 로그인하지 않는다
  await nextLoopTurn();   // 읽기 → 고르기를 한 덩어리로 잇지 않는다
  // 다른 회차가 바꾸는 중인 서버(원장의 현재 값이 이미 옛 값일 수 있다) · 방금 거부됐거나 답을 받지 못한 서버는 뺀다 — 거부 1회 + 거짓 '확인 필요' 를 만들지 않는다(v3.93 점검 ①)
  let tired = null; if (re) { tired = new Set(); const seek = overTried(db, op, redo, auto); const slice = createYielder(15); for (let i = 0; i < rows.length; i += TIRED_AT_ONCE) { for (const key of seek(rows.slice(i, i + TIRED_AT_ONCE))) tired.add(key); await slice(); } }
  const pick = pickVerify(db, op, rows, { re, auto, tired }); const { waiting, moving } = pick; rows = pick.rows;
  if (!rows.length) throw opError(400, waiting ? `서버 ${waiting}대는 방금 로그인이 거부됐거나 답을 받지 못했습니다 — 계정이 잠기지 않게 시도 창이 지난 뒤에 다시 확인합니다`
    : moving ? `서버 ${moving}대는 다른 회차가 바꾸는 중입니다 — 그 회차가 끝난 뒤 다시 하세요` 
    : !re ? '검증할 서버가 없습니다' : db.get("SELECT 1 AS x FROM op_targets WHERE op_id = ? AND state IN ('sent','verify-pending') LIMIT 1", op.id) ? '재검증할 서버가 없습니다 — 변경 결과를 모르는 서버는 먼저 ‘검증’ 으로 확인하세요' : '재검증할 서버가 없습니다', { ...(waiting || moving ? { waiting, moving } : {}), also });   // also 는 틱이 쓴다(응답에는 싣지 않는다 — 라우트의 fail 이 아는 칸만 옮긴다)
  const closed = op.status === 'done' || op.status === 'cancelled';
  const route = await routeNow(db, op, rows, re ? 're' : 'verify');
  startTx(db, () => { if (!closed) setOpSync(db, op.id, { status: 'running' }); route.write(); });
  const done = background(op, 'verify', async (run) => {
    run.where = route.where;
    if (route.note) noteProblem(db, op.id, run, route.note);
    const seen = re ? new Set() : null;   // 재검증에서 결과를 적은 대상
    try {
      for (const t of rows) if ((re || t._re === true) && route.stuck.has(t.key)) { putReverifyNote(db, op.id, t.key, `${REVERIFY_MISS}${NOT_THIS_SERVER[route.stuck.get(t.key)] || '실행할 엣지를 정할 수 없음'}) ${stampZ()}`); seen?.add(t.key); }
      await execute(op, 'verify', await fullRows(db, op.id, route.go), run, { re, auto, seen, redo, lost });   // auto = 주기 재검증(사람이 누른 것이 아니다 — 거부된 경유 값을 다시 넣지 않는다)
      // 결과가 오지 않은 서버(엣지가 가져가지 않음 · 회신 없음 · 원장 값을 열지 못함)도 '확인하지 못함' 을 남긴다. 사람이 멈춘 재검증은 적지 않는다(시도하지 않은 서버에 까닭을 지어내지 않는다).
      if (re && !run.stop) {
        const silent = rows.filter((t) => !seen.has(t.key)); const at = stampZ(); const slice = createYielder(15);
        for (let i = 0; i < silent.length; i += 200) { db.tx(() => { for (const t of silent.slice(i, i + 200)) putReverifyNote(db, op.id, t.key, `${REVERIFY_MISS}결과를 받지 못함) ${at}`); }); await slice(); }   // 조각으로(수천 대가 한꺼번에 닿지 않아도 이벤트 루프를 붙잡지 않게)
      }
      // 닫힌 회차를 검증하다 '바뀌지 않음' 으로 돌아온 예정 값은 곧바로 거둔다(닫을 때와 같다 — 두면 원장에 닫힌 회차의 '변경 예정' 이 포탈을 다시 띄울 때까지 남는다). 못 거두면 틱이 잇는다
      if (closed && !re) { perStore().sweep.add(op.id); await sweepPlans(op.id).catch(() => {}); }
    } finally { if (re) settleReverify(db, op.id, { human: run.human === true, also }); else rescheduleReverify(db, op.id); }   // 던졌어도 예약을 정리한다(그대로 두면 틱마다 곧바로 다시 돈다)
  }, { status: op.status, note: op.note || '', closed });
  return { started: route.go.length, stuck: route.stuck.size, waiting, moving, done };
}

/** 미변경으로 끝난 서버를 다시 대기로(사람이 고른다 — 자동 재시도는 없다). 불일치였던 서버는 사전 점검부터 다시. */
export const retryTargets = (opId, keys = []) => withClaim(opId, () => retryTargetsInner(opId, keys));
async function retryTargetsInner(opId, keys) {
  const op = await opRow(opId);
  await ensureIdle(op);
  const db = await pwDb();
  const k = new Set(keys.map(String)); let n = 0; let renew = 0; const held = []; const redo = []; const keep = [];   // redo = 점검부터 다시 · keep = 점검은 그대로 두고 대기로
  const holders = await openHolders(db, [...k], op.id);
  db.tx(() => {
    // 변경 단계에서 제외돼 놓아준 서버를 그 사이 다른 회차가 잡았으면 되찾지 않는다(v3.141 — 재현 s2 · s11: 두 회차가 같은 서버를 잡아, 서로의 새 값을 덮고 서버에 들어간 값이 포탈에서 사라졌다)
    const { held: taken, kin } = holders(); const holder = (key) => taken.get(key) ?? kin.get(key); const gapOf = planGaps(db, op);
    // 변경 단계의 점검에서 **제외된** 서버(`excluded` + 사전 점검은 통과했던 것 — 그 사이 sudo 설정이 바뀜 등)도 받는다(v3.141): 까닭을 고쳐도 이 회차에서 되돌릴 길이 없었다. 점검부터 다시 한다.
    //   회차를 만들 때 · 사전 점검에서 제외된 서버는 상태가 다르다(점검 통과 기록이 없다) — 여기 오지 않는다.
    for (const t of db.all(`SELECT key, kind, state, reason, detail, hint, accounts, CASE WHEN reason = 'plan-missing' THEN ${PLANNED.replace(' AS planned', '')} END AS planned FROM op_targets WHERE op_id = ? AND (state IN ('unreachable','failed','mismatch') OR (state = 'excluded' AND pre_state = 'pending'))`, op.id)) {
      if (!k.has(t.key)) continue;
      const by = holder(t.key);
      if (by !== undefined) { held.push(by); db.run('UPDATE op_targets SET detail = ? WHERE op_id = ? AND key = ?', keepLeft(t.detail, [takenMemo(by), ...String(t.detail || '').split(' · ').filter((x) => x && !isTakenMemo(x))].join(' · ').slice(0, 300), t.kind), op.id, t.key); continue; }
      const all = String(t.detail || '').split(' · ').filter((x) => x && !isTakenMemo(x)).join(' · ');   // 앞서 '다른 회차가 잡고 있어' 못 돌렸던 사정은 지금 풀렸다
      const rest = t.hint != null ? stripTwinHint(all) : all; const memo = keepLeft(all, isPreMemo(rest) ? '' : rest, t.kind);
      const nothing = t.reason === 'plan-missing' && gapOf(t).state !== 'plan';   // 새 값이 다 있는데 바꿀 계정이 없던 서버 — 값을 거두기 **전에** 가린다(거둔 뒤에는 늘 '새 값이 모자람' 이다)
      // 서버의 비밀번호 정책이 거절한 새 값은 거둔다(v3.141 — 재현 r13: 같은 값을 다시 보내 또 거절됐고, 새 값을 만들 길이 없었다) — '새 값 만들기' 가 그 계정의 값만 새로 만든다.
      //   무작위 방식만: 규칙 · 씨앗 · 단일 값은 다시 만들어도 같은 값이다(대상 메모가 그렇게 알린다 — `POLICY_SAME_MEMO`).
      if (op.cfg.method === 'random') for (const a of rejectedByPolicy(t.accounts)) if (L.dropPlannedSync(db, op.id, t.key, a)) renew += 1;
      // 다시 대기로 돌리는 서버의 '다른 통로에서 이미 변경됨' 표지 · 메모는 거둔다(다음 결과가 새로 판정한다)
      if (t.hint != null || memo !== (t.detail || '')) db.run('UPDATE op_targets SET hint = NULL, detail = ? WHERE op_id = ? AND key = ?', memo || null, op.id, t.key);
      // 점검부터 다시: 후보 불일치 · 제외, 그리고 새 값이 다 있는데도 바꿀 계정이 없던 서버(2차 반증 YC-8: 사라진 추가 계정 때문에 '새 값 없음' 만 되풀이됐다 · 3차 ZC-8: 정책이 거절했던 계정이 사라지면 다시 그랬다).
      //   새 값이 모자란 서버는 그 값만 만들면 된다.
      (t.state === 'mismatch' || t.state === 'excluded' || nothing ? redo : keep).push(t.key);
      n += 1;
    }
    // 묶어서 고친다 — 한 대씩 고치면 2만 대에서 이 트랜잭션이 이벤트 루프를 0.4초 잡는다
    for (const [list, more] of [[redo, ', pre_state = NULL, pre_reason = NULL, pre_at = NULL, combo = NULL'], [keep, '']]) for (let i = 0; i < list.length; i += ROWS_PER_READ) {
      db.run(`UPDATE op_targets SET state = 'pending', reason = '', ${OUT_OF_WAVE}${more}, done_at = NULL WHERE ${BY_KEYS}`, op.id, JSON.stringify(list.slice(i, i + ROWS_PER_READ)));
    }
    if (n) setOpSync(db, op.id, { phase: phaseOf(db, op) });   // 갱신 시각을 올린다 — 화면이 다음 단계의 대수를 다시 묻는다(v3.141 F-10 — 다시 대기로 돌려도 '다음 단계 0대' 가 남았다)
  });
  if (!n && held.length) throw opError(409, `고른 서버 ${held.length}대는 다른 회차(${held[0]})가 잡고 있습니다 — 그 회차를 닫거나 끝낸 뒤 다시 하세요`, { code: 'in-other-op' });
  if (!n) throw opError(400, '다시 대기로 돌릴 서버가 없습니다 — 변경 단계에서 닿지 못함 · 변경 거절 · 후보 불일치 · 제외로 끝난 서버만 됩니다(사전 점검에서 걸린 서버는 사전 점검을 다시 하세요)');
  return { reset: n, skipped: k.size - n - held.length, renew, held: held.length, ...(redo.length ? { recheck: redo.length } : {}) };   // recheck = 그 가운데 사전 점검부터 다시 할 서버(있을 때만)
}
/** 다른 회차가 잡고 있어 되돌리지 못한 서버의 메모(고정 문구 — 회차 이름만 끼운다). 조각 안에 ' · ' 를 넣지 않는다. */
const TAKEN_HEAD = '다시 대기로 돌리지 못함(다른 회차 ';
const takenMemo = (name) => `${TAKEN_HEAD}${String(name).replaceAll(' · ', ' ')} 가 잡고 있음)`;
const isTakenMemo = (x) => x.startsWith(TAKEN_HEAD);
/** 서버의 비밀번호 정책이 새 값을 거절한 계정(마지막 변경 결과의 계정별 사유). */
const rejectedByPolicy = (text) => { const v = jparse(text, []); return (Array.isArray(v) ? v : []).filter((a) => a && typeof a === 'object' && typeof a.account === 'string' && a.state === 'failed' && a.reason === 'policy-reject').map((a) => a.account); };

/** 사람이 서버에서 직접 확인하고 '바뀌지 않았다' 고 정리한다 — 예정 값을 거둔다(이력에는 남는다). */
export const resolveUnchanged = (opId, key) => withClaim(opId, () => resolveUnchangedInner(opId, key), '이 회차가 돌고 있습니다');
async function resolveUnchangedInner(opId, key) {
  const op = await opRow(opId);
  const db = await pwDb();
  const t = db.get("SELECT key, state FROM op_targets WHERE op_id = ? AND key = ? AND state IN ('sent','check','verify-pending','reverted')", op.id, String(key));
  if (!t) throw opError(404, '정리할 수 있는 상태의 서버가 아닙니다');
  for (const r of await L.plannedAccounts(op.id, t.key)) await L.dropPlan(op.id, t.key, r.account, 'manual-unchanged');
  db.run("UPDATE op_targets SET state = 'failed', reason = 'manual', done_at = ? WHERE op_id = ? AND key = ?", now(), op.id, t.key);
  rescheduleReverify(db, op.id);   // 다른 계정은 바뀐 서버일 수 있다 — 주기 재검증이 이미 끝난 회차에서도 다시 본다
  return { ok: true };
}

const CLOSE_BUSY = '돌고 있는 회차는 닫을 수 없습니다 — 먼저 멈추세요';
const CLOSE_WAIT = '이 회차에서 다른 동작(새 값 만들기 등)이 진행 중입니다 — 끝난 뒤 다시 닫으세요';   // 돌고 있지 않으니 멈출 것이 없다(v3.141 — 재현: 새 값을 만드는 동안 '먼저 멈추세요' 라고 했다)
/** 회차 닫기 — 후보 값을 지우고 쓰지 않은 예정 값을 거둔다(이력에는 남는다). '변경 보냄' · '확인 필요' 로 남은 서버의 값은 원장에 그대로 둔다. willSync — 부르는 쪽이 이어서 공통 계정을 갱신한다(`credsync.syncSharedForOp`): 그 앞에서 꺼져도 남을 메모를 닫힘과 한 번에 적는다. */
export const closeOp = (opId, { cancel = false, willSync = false } = {}) => withClaim(opId, () => closeOpInner(opId, { cancel, willSync }), (running) => (running ? CLOSE_BUSY : CLOSE_WAIT));
/** 닫힌 회차에 남은 '변경 예정' 을 거둔다(여러 번 불러도 된다). 수천 대 × 계정 수라 시간 기준으로 양보한다(v3.116 점검 A3 — 실측 3.2초 한 덩어리). */
async function sweepPlans(opId) {
  const db = await pwDb(); const pause = createYielder();
  for (const r of db.all("SELECT key, account FROM ledger WHERE plan_op = ? AND phase = 'planned'", opId)) { await L.dropPlan(opId, r.key, r.account, 'closed'); await pause(); }
  perStore().sweep.delete(opId);
}
async function closeOpInner(opId, { cancel, willSync }) {
  const op = await opRow(opId);
  if (op.status === 'running') throw opError(409, CLOSE_BUSY);
  if (op.status === 'done' || op.status === 'cancelled') { if (perStore().sweep.has(op.id)) await sweepPlans(op.id); return { ok: true, already: true, status: op.status }; }   // 다시 닫지 않았다 — 라우트가 감사 · 응답을 사실대로 적는다(v3.141)
  // 취소는 변경을 시작하기 전의 회차에만(화면의 단추와 같은 기준 `wave < 0`) — 취소 창을 열어 둔 사이 다른 사람이 단계를 시작했거나 API 로 부르면, 서버를 바꾼 회차가 '취소' 로 남아 주기 재검증 · 공통 계정 갱신에서 빠졌다(v3.141)
  if (cancel && op.wave >= 0) throw opError(409, '이미 변경을 시작한 회차라 취소할 수 없습니다 — ‘회차 닫기’ 로 끝내세요');
  const db = await pwDb();
  // 후보 삭제와 '닫힘' 을 한 트랜잭션으로 먼저 쓰고, 예정 값은 그 뒤에 거둔다(v3.141 — 재현 r28). 예전 순서(거두기 → 후보 삭제 → 상태)는 도중에 끊기면 예정 값이나 후보가 없는 **열린** 회차가 남아,
  //   이어서 돌리면 남은 서버가 전부 '불일치' 가 됐다. 거두다 끊겨도 회차는 닫혔고 남은 것은 틱이 거둔다(재시작 뒤에도 — `recoverOnce`).
  db.tx(() => {
    db.run('DELETE FROM op_cands WHERE op_id = ?', op.id);
    setOpSync(db, op.id, { status: cancel ? 'cancelled' : 'done', finished_at: now(), approvals: null });
    if (willSync) markClosing(db, op);
  });
  perStore().sweep.add(op.id); _kept.delete(op.id);
  try { await sweepPlans(op.id); } catch (e) { console.warn(`[pwrotate] 닫은 회차의 예정 값을 다 거두지 못했습니다(다음 점검이 이어서 거둡니다): ${String(e?.code || e?.name || 'error').slice(0, 60)}`); }
  const left = db.get("SELECT COUNT(*) AS n FROM op_targets WHERE op_id = ? AND state IN ('sent','check','verify-pending','reverted')", op.id).n;
  // 다시 저장할 서버와 사람이 직접 볼 서버를 따로 답한다 — 한 수로 답하던 판은, 덮어쓰지 않으니 직접 넣으라는 서버를 두고도 ‘재검증을 누르면 다시 저장합니다’ 라고 했다(4차 반증 4E-1)
  return { ok: true, attentionLeft: left, ...await closeLeft(op.id) };
}
/** 닫은 회차에서 바꾼 비밀번호가 포탈에 저장돼 있지 않은 서버(unsavedLeft) · 직접 확인할 서버(handLeft)의 수. 닫을 때의 공용 값 갱신이 무언가를 바꿨으면 라우트가 다시 부른다 — 갱신하기 전의 수로 답하면 방금 고쳐진 서버를 아직 저장되지 않았다고 한다(5B-2). 못 세면 null(회차는 이미 닫혔다). */
export async function closeLeft(opId) {
  try { const un = await settleUnsaved(await opRow(opId)); return { ...(un.toSave ? { unsavedLeft: un.toSave } : {}), ...(un.hand ? { handLeft: un.hand } : {}) }; }
  catch (e) { console.warn(`[pwrotate] 닫은 회차의 저장 계정을 확인하지 못했습니다: ${String(e?.code || e?.name || 'error').slice(0, 60)}`); return null; }
}

/** 한 틱이 훑는 '재검증 시각이 된 회차' 후보 수의 상한(오래된 것부터 — 남은 것은 다음 틱). */
export const TICK_SCAN_MAX = 500;
/** 주기 확인(index.js 가 건다) — 재검증 시각이 된 회차를 재검증한다(못 본 서버가 남으면 뒤로 미뤄 다시 — `settleReverify`). 돌고 있는 회차는 건드리지 않는다. */
export async function tick() {
  await recover();
  const db = await pwDb();
  for (const id of [...perStore().sweep]) { if (_claims.has(id)) continue; try { await sweepPlans(id); } catch { /* 다음 틱이 이어서 거둔다 */ } }
  // 보존 정리(시도 기록 · 원장 이력 — prune.js). 스로틀은 그쪽이 한다(기동 첫 틱에는 돌지 않는다). 실패해도 재검증 확인은 계속한다.
  try { await pruneTick({ busy: _runs.size > 0 }); } catch (e) { console.warn(`[pwrotate] 보존 정리 실패: ${String(e?.code || e?.message || e).slice(0, 120)}`); }
  try { await settleOldVms(db); } catch { /* 등록부를 못 읽는 동안 — 다음 틱이 다시 본다 */ }   // 앞 판의 회차가 다룬 VM · ESXi 의 신원 — 화면을 열 때까지 기다리지 않는다(그 사이 vCenter 를 다시 세우면 알 수 없다)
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
      // 지금 재검증할 서버가 없는 회차(400)는 예약을 정리한다 — 남은 서버가 없으면 끝난 것으로, 답을 기다리는 서버 · 다른 회차가 바꾸는 중인 서버가 남았으면 뒤로 미룬다(v3.141 — 예전에는 둘 다 '끝' 이었다).
      //   그 밖의 오류로 못 시작한 회차는 그대로 두고 **다음 후보로 넘어간다**(한 회차가 계속 던져도 뒤 회차를 막지 않는다)
      if (e?.status === 400) { try { settleReverify(db, o.id, { also: e.also }); touch(db, o.id); } catch { /* 다음 틱이 다시 본다 */ } }
      else console.warn(`[pwrotate] 재검증을 시작하지 못했습니다: ${String(e?.code || e?.status || 'error').slice(0, 60)}`);
    }
  }
}

export const _serverBusyForTest = () => _serverBusy.size;
export function _resetRunnerForTest() { for (const m of [_runs, _claims, _kept, _serverBusy]) m.clear(); for (const m of perStore.all()) { m.ends.clear(); m.sweep.clear(); m.booted = m.edges = null; } _setExecNowForTest(async () => () => null); }

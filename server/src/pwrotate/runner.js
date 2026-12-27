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
import { opRow, setOp, openCandidates, buildTargetInput, pickWave, stageTally, nextStageOf, approvalDigest, opError, APPROVAL_TTL_MS, TWIN_HINT_MARK as TWIN_HINT, dropCands, letGo, heldKeys, BACKABLE, refusedOf, unseenChecks } from './ops.js';
import { runBatch } from './exec.js';
import { runTarget, triesFor } from './engine.js';
import { sanitizeResults, credSyncNote } from './sanitize.js';
import { enqueueEdgeJob, cancelQueuedEdgeJobs } from './edgeOps.js';
import { planPasswords, ISSUE_TEXT } from './policy.js';
import { ATTENTION, TERMINAL, REASONS } from './classify.js';
import { inWindow, tzOfCorp } from './settings.js';
import { syncStored, sameBoxText } from './credsync.js';
import { joinNote } from './note.js';
import { isUnsaved, putUnsaved, unsavedCount, noteWithCount, noteWithout, whereText as w } from './unsaved.js';
import * as L from './ledger.js';
import { endpointOf } from './endpoint.js';
import { sameServerKey, normHost } from './targets.js';
import { nowIndex, indexOfRows, whyNot, nowhere, knownEp, learnTarget, learnLedger, learnDevices, recordedDev, kindOfKey } from './nowAt.js';
import { asksAt, forgetQuiet, noteSaid } from './deviceNow.js';
import { pruneTick } from './prune.js';
import { poolRun } from '../util/pool.js';
import { pushAll } from '../util/pushAll.js';
import { createYielder } from '../util/timeSlice.js';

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
      db.run("UPDATE op_targets SET wave = -1, pilot = 0 WHERE state = 'pending' AND wave >= 0 AND pre_state IS NOT NULL AND pre_state != 'pending'");   // 앞 판이 단계에 남겨 둔, 점검에서 빠진 서버(applyPrecheck)
      db.run("UPDATE ops SET status = 'paused', note = ?, updated_at = ? WHERE status = 'running'", '포탈이 다시 시작되어 멈췄습니다 — 이어 하기를 누르면 보낸 서버는 검증부터 합니다', now());
    });
    db.run("UPDATE ops SET status = 'done' WHERE status = 'cancelled' AND id IN (SELECT op_id FROM op_targets WHERE state IN ('sent','verify-pending','check'))");   // 보낸 뒤 취소로 적힌 옛 회차 — 닫은 회차로(검증할 수 있게 · `closeOp`)
    for (const o of db.all("SELECT DISTINCT c.op_id AS id FROM op_cands c JOIN ops o ON o.id = c.op_id WHERE o.status IN ('done','cancelled')")) dropCands(db, o.id);   // 닫은 회차의 마지막 검증을 적은 뒤 · 남긴 후보를 지우기 전에 꺼졌으면 여기서 지운다(다시 부를 자리가 없다)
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
/** 잠글 열쇠들 — 같은 서버(다른 통로 포함)와 **같은 대상**. iDRAC · ESXi · 주소를 모르는 VM 은 앞의 것이 없다(77회차 R77S-4 · L-3 — 두 회차가 같은 iDRAC 을 한쪽은 바꾸고 한쪽은 재검증해, 방금 버린 옛 값이 거부로 남았다). */
const serverKeysOf = (t) => { const ref = jparse(t.ref, {}); return [sameServerKey({ channel: t.channel, exec: t.exec, family: ref.family, ip: ref.host }), `key\n${t.key}`].filter(Boolean); };
function lockServers(chunk) {
  const take = []; const later = []; const mine = [];
  for (const t of chunk) {
    const ks = serverKeysOf(t);
    if (ks.some((k) => _serverBusy.has(k))) { later.push(t); continue; }   // 다른 묶음(다른 회차 포함)이나 이 묶음의 앞 대상이 그 서버를 잡고 있다
    for (const k of ks) { let done; _serverBusy.set(k, new Promise((r) => { done = r; })); mine.push([k, done]); }
    take.push(t);
  }
  return { take, later, release: () => { for (const [k, done] of mine.splice(0)) { _serverBusy.delete(k); done(); } } };
}
/** 미룬 대상의 서버가 하나라도 풀릴 때까지(또는 잠깐) 기다린다 — 멈춤(run.stop)은 부르는 쪽이 돌 때마다 다시 본다. 아무것도 잡지 않은 채로만 부른다. */
async function waitServers(rows) {
  const ps = rows.flatMap((t) => serverKeysOf(t).map((k) => _serverBusy.get(k))).filter(Boolean);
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
    const cand = []; const at = new Map();   // at = 짝의 번호 → 그 서버의 주소(짝은 주소가 같다는 판정이다)
    for (const { t, res } of pairs) { if (!twinHintable(res)) continue; const tw = twinOfRow(t); if (tw) { cand.push({ key: t.key, tw, accs: rejectedAccounts(res) }); at.set(tw.key, jparse(t.ref, {}).host); } }
    if (!cand.length) return out;
    // 5차 2번(재현: 짝이 root 만 바꿨는데 다른 계정 svc 의 거부에도 메모가 붙어, 전 서버의 svc 값이 틀린 회차에서 차단기가 서지 않았다) — **거부된 그 계정**을 짝이 검증했을 때만 붙인다
    const done = await L.campaignVerifiedKeys(op.campaign, cand.map((c) => c.tw.key), (k, h) => !!h && normHost(h) === normHost(at.get(k)));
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

/** 저장 계정 갱신이 볼 대상 — **회차가 접속한** 주소 · 포트 · 장비 번호까지(71회차 R71S-1: 빼고 넘기면 그 사이 주소가 바뀐 항목에 새 비밀번호를 저장했다 · 73회차 R73S-1: 같은 주소의 다른 장비에도). */
const lightRow = (t) => { const ref = jparse(t.ref, {}); return { key: t.key, channel: t.channel, host: ref.host, port: ref.port, uuid: ref.uuid, vcenterId: ref.vcenterId, family: ref.family }; };

/* ── 결과 반영 ──────────────────────────────────────────────────────────── */

/** 원장의 값을 보내지 않은 까닭(대상 메모 — 값 없음). 무엇이 바뀌었는지대로 말한다 — 주소가 바뀜(앞 주소를 적는다) · 주소는 그대로인데 다른 장비(서비스 태그) · 다른 VM 이거나 모름. */
const MOVED_HEAD = '원장의 비밀번호';
function movedNote(moved, t) {
  const who = [...new Set(moved.map((m) => m.account))].slice(0, 5).join(', ');
  const was = [...new Set(moved.filter((m) => m.by === 'addr').map((m) => m.was).filter(Boolean))].slice(0, 2).join(', ');
  const other = !was && moved.some((m) => m.by === 'device') && !String(t.key).startsWith('vm:');
  return `${MOVED_HEAD}(${who})는 보내지 않음 — ${was ? `${was} 에서 확인한 값인데 지금 주소가 다릅니다` : other ? '서비스 태그가 다른 장비에서 확인한 값입니다' : '지금 서버에서 확인한 값이 아닙니다'}. 같은 서버면 원장에서 그 값을 열람해 후보로 넣으세요${other ? '(등록에 적힌 서비스 태그가 옛 장비의 것이면 그것도 고치세요)' : ''}`.slice(0, 300);
}

/** 다른 번호의 장비에서 확인한 값이라 뺀 계정 — 모양은 `buildTargetInput` 의 _moved 와 같다. */
const asideOf = (tries) => [...new Set((tries || []).filter((v) => v.u).map((v) => v.account))].map((account) => ({ account, was: '', by: 'device' }));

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

async function applyPrecheck(op, t, res, input = null, { hint = '', note = '' } = {}) {
  const db = await pwDb();
  const moved = [...(input?._moved || []), ...(res.aside ? asideOf(input?.tries) : [])];
  if (moved.length && res.reason === 'no-candidate') res = { ...res, reason: 'endpoint-moved' };   // 후보가 없던 까닭 — 원장의 값은 다른 주소 · 장비에서 확인한 것이라 보내지 않았다
  if (res.attempts.length) await L.recordAttempts(op.id, res.attempts.map((a) => ({ key: t.key, ...a })));
  const sv = res.survey;
  const combo = sv?.login === 'ok' && sv.account && sv.fp ? { a: sv.account, fp: sv.fp, ...(sv.rootFp ? { rfp: sv.rootFp } : {}), ...(input?._owns?.has(sv.account) ? { own: input._owns.get(sv.account) === sv.fp } : {}) } : (op.kind === 'esxi' && res.state === 'pending' ? { a: op.cfg.accounts.device, fp: '' } : null);
  db.tx(() => {
    db.run('UPDATE op_targets SET pre_state = ?, pre_reason = ?, pre_at = ?, login_account = ?, escalation = ?, accounts = ?, combo = ?, ms = ? WHERE op_id = ? AND key = ?',
      res.state, res.reason || '', now(), sv?.account || (op.kind === 'esxi' ? op.cfg.accounts.device : null), sv?.escalation || null,
      JSON.stringify(sv?.accounts || []), combo ? JSON.stringify(combo) : null, res.ms, op.id, t.key);
    // 통과하지 못한 서버는 단계에서도 뺀다(다시 통과하면 다음 단계가 고른다) — 멈춘 단계에 남겨 두자 ‘이어 하기’ 가 점검 결과를 보지 않고 바꿨다(커밋 전 점검: 그 사이 새 회차가 잡은 서버를 두 회차가 함께 바꿔, 장비에 든 비밀번호가 원장 어디에도 남지 않았다)
    if (res.state !== 'pending') db.run("UPDATE op_targets SET wave = -1, pilot = 0 WHERE op_id = ? AND key = ? AND state = 'pending'", op.id, t.key);
    // 대상 메모(값 없음) — 앞에 '다른 통로에서 이미 변경됨'(`twinHints` · 조건이 풀리면 붙였던 것만 거둔다), 뒤에 원장의 값을 보내지 않은 까닭(말없이 빼지 않는다).
    //   다른 후보로 들어간 서버는 할 일이 없으므로 까닭을 적지 않고, 다시 점검해 해결됐으면 앞 점검의 것을 지운다. 다른 메모는 그대로 둔다.
    const row = db.get('SELECT detail, hint FROM op_targets WHERE op_id = ? AND key = ?', op.id, t.key);
    const had = String(row?.detail || ''); const base = row?.hint === TWIN_HINT ? stripTwinHint(had) : had;
    const rest = joinNote([moved.length && res.state !== 'pending' ? movedNote(moved, t) : '', note]) || (base.startsWith(MOVED_HEAD) ? '' : base);
    const next = joinNote([hint, rest]);
    if (row && (next !== had || (hint ? TWIN_HINT : null) !== (row.hint ?? null))) db.run('UPDATE op_targets SET detail = ?, hint = ? WHERE op_id = ? AND key = ?', next || null, hint ? TWIN_HINT : null, op.id, t.key);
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
 * 저장 계정 갱신 결과 → 대상 메모 조각(값 없음). 변경 직후 · 뒤늦은 검증이 같은 문구를 쓴다.
 * @param {{edge?:boolean}} [o] edge = 법인 엣지가 실행한 대상 — 그 엣지는 자기 등록부를 스스로 고치고 그 수를 회차 메모로 알린다(72회차 R72S-4: 엣지가 이미 고쳤는데 '엣지의 저장 값은 그대로' 라고 했다)
 */
export function syncNotes(s, { edge = false } = {}) {
  const notes = [];   // 저장하지 못한 것(실패 · 주소가 바뀜)은 여기 적지 않는다 — 대상 행의 `unsaved` 칸(unsaved.js)이 화면 글과 대수를 만든다
  for (const u of s?.updated || []) notes.push(u === 'gpu-guest-edge' ? '엣지 배포 사본 갱신 예약(GPU 게스트 계정)' : String(u).endsWith('-hold') ? `엣지로 옮기는 중 — ${edge ? '보관한 중앙 항목 갱신, 엣지 등록부는 회차 메모의 갱신 수를 보세요' : '보관한 중앙 항목만 갱신, 엣지의 저장 값은 그대로'}(${w(u.slice(0, -5))})` : `저장 계정 갱신(${w(u)})`);
  const box = new Map();   // 같은 주소의 다른 등록이 여럿이면 한 조각으로
  for (const k of s?.skipped || []) {
    if (isUnsaved(k)) continue;
    if (!k.name) { notes.push(`저장 계정 갱신 안 함(${w(k.where)} — ${k.reason})`); continue; }
    const id = `${k.code}|${k.where}`; const b = box.get(id) || { k, names: [] }; b.names.push(k.name); box.set(id, b);
  }
  for (const { k, names } of box.values()) notes.push(`저장 계정 갱신 안 함(${w(k.where)} — ${sameBoxText(k.code, names)})`);
  return notes;
}
/** 앞 메모에서 이어받을 조각 = `syncNotes` 가 적은 것 — 일부만 바뀐 서버를 이어서 바꾸면 앞에 끝난 계정의 결과는 다시 만들어지지 않는다(커밋 전 점검: 저장하지 못한 다른 등록의 이름이 사라져, 어느 비밀번호를 고쳐야 하는지 알 수 없었다). */
const syncedNotes = (detail) => String(detail || '').split(' · ').filter((x) => /^(저장 계정 갱신|엣지 배포 사본 갱신|엣지로 옮기는 중 — )/.test(x));
/** 재검증의 결과를 대상 메모 앞에 적는다 — 앞 재검증의 말만 바꾸고 다른 메모는 남긴다(예전에는 통째로 덮었다). */
const REV_MISS = '재검증 못 함 — ';
/** 재검증이 값을 **보냈을 수 있는데 답을 못 받은** 서버(시한이 지남 · 엣지가 결과를 보내지 않음)를 자동으로 다시 보는 횟수의 상한. 틀린 값이면 넣을 때마다 서버의 잠금 산수에 더해지고, 답이 없어 포탈의 시도 기록에는 남지 않는다(76회차 R76S-4 — 하루에 25번 되풀이했다). */
export const REV_SENT_MAX = 3;
const REV_NO_ANSWER = '서버가 답하지 않았습니다 — 값이 전달됐을 수 있습니다';
/** 보낸 것이 없는 까닭은 접속 불가만이 아니다(비밀번호 로그인을 받지 않음 · 게스트의 vCenter 로그인 거부 · 인증서 미승인) — 엔진이 낱낱의 까닭을 남기지 않으므로 전부에 맞는 글 하나다. */
const REV_UNSENT = '서버에 닿지 못했거나 비밀번호를 보내기 전에 멈췄습니다(닿는데도 그러면 로그인 방식/vCenter 계정/인증서 승인을 확인하세요)';
/** 확인하지 못한 까닭 한 줄(계정별 결과에서) — 검증 · 재검증이 같은 말을 쓴다. 사람이 풀 일이 있는 것(인증서 · 잠금)부터. ‘ · ’ 를 넣지 않는다(메모의 칸을 가르는 글자). */
const missText = (miss) => {
  const has = (l) => miss.some((a) => a?.login === l);
  if (has('hostkey')) return '장비 인증서(호스트 키)가 승인되지 않아 비밀번호를 보내지 않았습니다(승인한 뒤 다시 누르세요)';
  if (has('lockout')) return '서버가 로그인을 막고 있습니다(계정 잠금이나 시도 제한 — 풀린 뒤 다시 누르세요)';
  if (has('timeout')) return REV_NO_ANSWER;
  if (!miss.length || !miss.every((a) => a?.login === 'unreachable' || a?.login === 'nopw')) return '';   // 넣어 본 계정이 섞였다 — '보내지 않았다' 고 하지 않는다
  return has('unreachable') ? REV_UNSENT : '서버에 닿았지만 비밀번호 로그인을 받지 않습니다(비밀번호를 보내지 않았습니다 — 서버에서 직접 확인하세요)';
};
const reverifyNote = (db, opId, key, text) => { const old = String(db.get('SELECT detail FROM op_targets WHERE op_id = ? AND key = ?', opId, key)?.detail || '').split(' · ').filter((x) => x && !x.startsWith('재검증 ')); return joinNote([text, ...old]); };

async function applyChange(op, t, input, res, { edge, memo = '', hint = '' }) {
  const db = await pwDb();
  if (res.attempts.length) await L.recordAttempts(op.id, res.attempts.map((a) => ({ key: t.key, ...a })));
  const planned = (await L.plannedAccounts(op.id, t.key)).map((r) => r.account);
  const fpValue = input._fpValue || new Map();
  const notes = []; const had = db.get('SELECT unsaved, detail FROM op_targets WHERE op_id = ? AND key = ?', op.id, t.key); let unsaved = had?.unsaved ?? null;
  const light = lightRow(t);
  const untouched = ['unreachable', 'mismatch', 'excluded'].includes(res.state) || (res.state === 'failed' && !res.accounts.length);
  if (untouched) {
    for (const a of planned) await L.unmarkSent(op.id, t.key, a);
  } else {
    const seen = new Set();
    for (const a of res.accounts) {
      seen.add(a.account);
      const oldValue = a.oldFp ? (fpValue.get(a.oldFp) ?? null) : null;
      if (a.state === 'changed') {
        const c = await L.commitVerified(op.id, op.campaign, t.key, a.account, { oldValue });
        if (!c.ok) { notes.push(`${a.account}: 원장 반영 실패`); continue; }
        if (c.prevIssue) notes.push(`${a.account}: ${L.OLD_ISSUE_TEXT[c.prevIssue]}${c.prevIssue === 'seal-failed' && c.hasPrevious ? ' — 원장의 직전 현재 값이 이전 값으로 남았습니다' : ''}`);
        if (op.cfg.settings.credSync !== false) {
          const nv = await L.currentValue(t.key, a.account);
          if (nv.ok) { const done = await syncStored(light, a.account, nv.value, { opId: op.id }); pushAll(notes, syncNotes(done, { edge })); unsaved = putUnsaved(unsaved, a.account, done); }
        }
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
  if (memo) notes.unshift(memo);
  if (hint) notes.unshift(hint);   // '다른 통로에서 이미 변경됨'(메모만 — 상태 · 사유 · 원장은 그대로). 결과를 적을 때마다 표지를 새로 쓴다(조건이 풀렸으면 거둔다)
  db.run('UPDATE op_targets SET state = ?, reason = ?, detail = ?, accounts = ?, done_at = ?, ms = ?, hint = ?, unsaved = ? WHERE op_id = ? AND key = ?',
    res.state, res.reason || '', joinNote([...notes, ...syncedNotes(had?.detail)]), JSON.stringify(mergeAccounts(t.accounts, res, lockedSkip)), now(), res.ms, hint ? TWIN_HINT : null, unsaved, op.id, t.key);
  if (res.survey) await saveSurvey(db, op, t, res.survey, res.state, res.reason);
}

/** 로그인 계정이 막힌 서버를 푸는 길 — 다음 검증이 무엇을 넣는지 그대로 말한다(verifyInput 의 _next). 할 일을 말하지 않자 같은 글만 되풀이됐다(커밋 전 점검). */
const LOGIN_VALUE = Object.freeze({ cur: '원장의 지금 비밀번호', seen: '사전 점검에서 들어간 비밀번호', plan: '새 비밀번호' });
const wayIn = (op, { _next: n }) => (!n ? '서버에서 직접 확인하세요' : n.now ? `다시 누르면 ${LOGIN_VALUE[n.name]}로 들어가 봅니다` : `서버에서 그 계정을 ${LOGIN_VALUE[n.name]}로 맞추고 ${op.cfg.settings.tryWindowMin}분 뒤 다시 검증하세요. 바뀌지 않은 서버면 ‘미변경으로…’ 로 정리하세요`);
async function applyVerify(op, t, res, { re = false } = {}, input = null) {
  const db = await pwDb();
  // 로그인 계정의 **새 값** 으로 들어갔다 — 그 계정은 확인됐다(커밋 전 점검: 잠깐 거부했다가 받아들인 서버에서, 방금 맞은 값을 '거부' 로 남겼다)
  if (!re && input?._viaPlan && res.via?.login === 'ok' && !res.accounts.some((a) => a.account === res.via.account)) res = { ...res, accounts: [{ account: res.via.account, login: 'ok', state: 'changed' }, ...res.accounts] };
  // v3.93 점검 ③-1: 검증의 인증 결과(통과 · 거부)도 시도 기록에 남긴다 — 예전에는 검증의 거부가 시도 예산 밖이었다(계정 잠금 산수에 안 잡혔다)
  //   v3.118 2차 S4: **경유(로그인) 계정의 열기 결과**도 남긴다 — 예전에는 경유의 거부가 어디에도 남지 않아, 틀린 경유 값이 검증할 때마다 다시 나갔다(`verifyInput` 이 이 기록을 본다).
  //   경유 계정이 곧 검증 대상이면 엔진이 열기 한 번을 그 계정의 판정으로 쓴다(인증 1회) — 기록도 한 줄이다.
  //   v3.118 3차 T7(재현): **재검증**의 인증 거부는 시도 기록에 남지 않았다 — 사람이 누른 재검증의 거부가 잠금 산수 밖이었다.
  //   재검증도 거부를 지문과 함께 남긴다(검증의 거부 기록과 같은 함수 · 같은 효과: 창 안 거부 수 · 거부된 조합 · 원장 값이면 낡음 표지). 재검증의 통과는 그 조합이 거부 집합에
  //   있을 때만 남긴다(그 거부를 푼다) — 전 대상의 통과를 주기마다 쌓지 않는다. 차단기는 대상 상태로 판정하므로 이 기록과 무관하다.
  const att = [];
  if (input?._fps) {
    const keep = (account, fp, result) => !re || result === 'reject' || input._rejected?.has(`${account}\n${fp}`);
    for (const a of Array.isArray(res.accounts) ? res.accounts : []) if ((a.login === 'ok' || a.login === 'reject') && input._fps[a.account] && keep(a.account, input._fps[a.account], a.login)) att.push({ key: t.key, account: a.account, fp: input._fps[a.account], result: a.login });
    const via = res.via;
    if (via && input.via && via.account === input.via.account && input._viaFp && !att.some((a) => a.account === via.account && a.fp === input._viaFp) && keep(via.account, input._viaFp, via.login)) att.push({ key: t.key, account: via.account, fp: input._viaFp, result: via.login });
    if (att.length && !re) await L.recordAttempts(op.id, att);
  }
  if (re) {
    // 재검증(9번) — 원장의 현재 값으로 다시 들어가 본다. 거부가 분명하면 '확인 필요'(누군가 · 무언가 값을 덮어썼다). 원장은 건드리지 않는다.
    if (res.state === 'check') db.run("UPDATE op_targets SET state = 'check', reason = 'verify-reject', detail = ? WHERE op_id = ? AND key = ? AND state = 'changed'", reverifyNote(db, op.id, t.key, '재검증 거부 — 원장의 값이 맞지 않습니다(변경 뒤 값이 다시 바뀌었을 수 있음)'), op.id, t.key);
    else if (res.state === 'changed') db.run('UPDATE op_targets SET detail = ? WHERE op_id = ? AND key = ?', reverifyNote(db, op.id, t.key, `재검증 통과 ${new Date(now()).toISOString().slice(0, 16)}Z`), op.id, t.key);
    // 75회차 R75W-3: 확인하지 못한 것도 말한다(예전에는 아무 말이 없어 본 것과 가릴 수 없었다). 닿지 못했거나 넣지 않은 것(경유 값이 막힌 계정)만 다시 본다 — 넣었는데 판정하지 못한 것(잠금 · 정책)을 자동으로 되풀이하지 않는다. 시한이 지난 것은 값이 갔는지 모른다 — 몇 번만 다시 본다(REV_SENT_MAX).
    const miss = (Array.isArray(res.accounts) ? res.accounts : []).filter((a) => a?.state !== 'changed'); const away = (a) => a?.login === 'unreachable' || a?.login === 'timeout';
    const kept = new Set(input?.viaRejected ? input.verify.filter((v) => !v.direct).map((v) => v.account) : []); const unseen = res.state === 'verify-pending' && miss.every((a) => away(a) || kept.has(a?.account)); const maybe = unseen && (!miss.length || miss.some((a) => a?.login === 'timeout'));
    if (res.state === 'verify-pending') db.run('UPDATE op_targets SET detail = ? WHERE op_id = ? AND key = ?', reverifyNote(db, op.id, t.key, `${REV_MISS}${missText(miss) || (maybe ? REV_NO_ANSWER : '원장의 값이 맞는지 판정하지 못했습니다')}`), op.id, t.key);
    // 거부된 계정은 원장에 '재검증 거부' 표지를 남긴다 — 같은 작전의 다음 회차가 이 서버를 끝난 서버로 건너뛰지 않게(반증 v3.94-7). 통과한 계정은 표지를 지운다.
    for (const a of Array.isArray(res.accounts) ? res.accounts : []) {
      if (typeof a?.account !== 'string') continue;
      if (a.state === 'check' && res.state === 'check') await L.markStale(op.id, t.key, a.account);
      else if (a.state === 'changed') await L.clearStale(t.key, a.account);
    }
    // 시도 기록은 표지 뒤에 남긴다 — 낡음 표지의 이력 사건이 '재검증 거부' 로 남게(먼저 적으면 `recordAttempts` 가 '현재 값 거부' 로 표지를 만든다)
    if (att.length) await L.recordAttempts(op.id, att);
    return maybe ? 'maybe' : unseen ? 'away' : 'seen';
  }
  const light = lightRow(t);
  // 뒤늦은 검증에서도 저장 계정 갱신의 결과(갱신 · 실패 · 건너뜀)를 대상 메모에 남긴다(v3.116 점검 B8 — 예전에는 반환값을 버려 실패가 어디에도 보이지 않았다)
  const notes = []; const combo = jparse(t.combo, null);
  for (const a of res.accounts) {
    if (a.state === 'changed') {
      const c = await L.commitVerified(op.id, op.campaign, t.key, a.account, { own: combo?.own !== false });
      if (c.ok && op.cfg.settings.credSync !== false) { const nv = await L.currentValue(t.key, a.account); if (nv.ok) {
        const done = await syncStored(light, a.account, nv.value, { opId: op.id }); pushAll(notes, syncNotes(done, { edge: String(t.exec).startsWith('edge:') }));
        const was = db.get('SELECT unsaved FROM op_targets WHERE op_id = ? AND key = ?', op.id, t.key)?.unsaved ?? null; const next = putUnsaved(was, a.account, done);
        if (next !== was) db.run('UPDATE op_targets SET unsaved = ? WHERE op_id = ? AND key = ?', next, op.id, t.key);
      } }
    } else if (a.state === 'check') await L.markCheck(op.id, t.key, a.account, {});
  }
  if (notes.length) {
    const cur = db.get('SELECT detail FROM op_targets WHERE op_id = ? AND key = ?', op.id, t.key)?.detail || '';
    db.run('UPDATE op_targets SET detail = ? WHERE op_id = ? AND key = ?', joinNote([cur, ...notes]), op.id, t.key);
  }
  // 대상의 계정 목록에도 검증 결과를 합친다(이름은 지우지 않는다 — mergeAccounts)
  const accounts = mergeAccounts(t.accounts, { accounts: res.accounts.map((a) => ({ account: a.account, state: a.state, reason: a.state === 'check' ? 'verify-reject' : '' })) });
  if (res.accounts.length) db.run('UPDATE op_targets SET accounts = ? WHERE op_id = ? AND key = ?', JSON.stringify(accounts), op.id, t.key);
  const left = await L.plannedAccounts(op.id, t.key);
  const live = left.filter((r) => r.phase === 'sent' || r.phase === 'check');   // 보낸 계정 가운데 아직 확정되지 않은 것
  const refused = refusedOf(accounts);
  // 보낸 계정이 전부 확인됐는데 보내지 않은 계정(예정)이 남았으면 '일부만 바뀜' 이다 — 변경됨도 결과 모름도 아니다. 다시 대기로 돌리면 끝난 계정은 건너뛰고 남은 계정만 바꾼다(D5).
  //   닫은 회차는 보내지 않은 예정이 닫을 때 거둬져 원장에 없다 — 이력에 남은 '닫으며 거둠' 이 같은 뜻이다(77회차 — 로그인 계정은 그대로인데 '변경 · 검증됨' 이 됐다). 대상의 계정 목록으로 가리지 않는다: 대상 시한 · 재시작으로 끊긴 서버의 목록에는 이름만 남는다.
  const unsent = L.droppedAtClose(db, op.id, t.key);
  // 로그인 계정이 새 값도, 들어가 보려던 앞 값도 거부했다 — 단추를 더 눌러도 같다. 사람이 볼 상태로 둔다('결과 모름' 으로 두면 다음 단계가 끝없이 막힌다). 그 계정을 맞춘 뒤 다시 검증할 수 있다(`ops.unseenChecks`).
  const login = t.login_account || ''; const first = !refusedOf(jparse(t.accounts, [])).has(login);   // 새 값이 이번에 처음 거부된 것이면 아직이다 — 넣어 볼 앞 값이 남아 있으면, 다시 누를 때 그것으로 들어가 본다
  const shutOut = !!input && refused.has(login) && (first ? input._old !== 'free' : input._viaShut === true || (res.via?.login === 'reject' && res.via.account === login));
  const state = !left.length && !unsent ? 'changed' : !live.length ? 'failed' : live.every((r) => refused.has(r.account)) || shutOut ? 'check' : null;   // '확인 필요' 는 남은 계정이 **모두** 거부됐거나 더 볼 길이 없을 때다 — 하나라도 모르면 검증을 더 받는다(77회차: 로그인 계정이 거부되자 root 의 새 값을 끝내 확인할 수 없었다)
  if (state) db.run('UPDATE op_targets SET state = ?, reason = ?, done_at = ? WHERE op_id = ? AND key = ?', state, state === 'check' ? 'verify-reject' : state === 'failed' ? 'partial-left' : '', now(), op.id, t.key);
  // 아직 모르는 채로 끝났으면 까닭을 메모에 적는다(77회차 — 인증서 미승인 · 잠금 · 접속 불가가 아무 말도 남기지 않아, 단추를 눌러도 화면이 그대로였다). 경유 값이 막힌 서버는 사유 코드가 말한다.
  const unseen = live.map((r) => r.account).filter((a) => !refused.has(a));
  if (shutOut && unseen.length) { const d = db.get('SELECT detail FROM op_targets WHERE op_id = ? AND key = ?', op.id, t.key)?.detail || ''; db.run('UPDATE op_targets SET detail = ? WHERE op_id = ? AND key = ?', joinNote([`${VER_MISS} — ${unseen.join(', ')} 의 새 비밀번호는 아직 확인하지 못했습니다. 로그인 계정(${login})이 ${input._old ? '새 비밀번호도 앞 비밀번호도 거부했습니다' : '새 비밀번호를 거부했고 이 포탈에는 그 앞 비밀번호가 없습니다'}${input.viaRejected ? '. 거부된 지 얼마 되지 않아 이번에는 보내지 않았습니다' : ''}(서버에서 그 계정을 새 비밀번호로 맞추고 ${op.cfg.settings.tryWindowMin}분 뒤 다시 검증하세요. 바뀌지 않은 서버면 ‘미변경으로…’ 로 정리하세요)`, dropSkip(d)]), op.id, t.key); }
  // 경유 값은 막혔는데 로그인 계정의 새 값이 이번에 맞았다 — 다시 누르면 그 값으로 들어간다. 서버에 가서 고칠 일도, 시도 창을 기다릴 일도 아니다(커밋 전 점검)
  const off = res.via?.login === 'reject' ? res.via.account : input?.thenDirect && input._viaShut ? login : '';   // 들어가지 못한 경유 계정(이번에 거부됨 · 방금 거부돼 넣지 않음)
  const freed = (!!off || input?.viaRejected === true) && !refused.has(login) && res.accounts.some((a) => a.account === login && a.state === 'changed');
  if (!state && input) {
    const said = [missText(res.accounts.filter((a) => a?.state === 'verify-pending'))];
    const bad = live.map((r) => r.account).filter((a) => refused.has(a));
    if (bad.length) said.push(`${bad.join(', ')} 의 새 비밀번호는 거부됐습니다${bad.includes(login) && first && !input.viaRejected ? '(다시 누르면 앞 비밀번호로 들어가 나머지 계정을 확인합니다)' : ''}`);
    if (freed) said.push(`로그인 계정(${login})의 새 비밀번호를 확인했습니다(다시 누르면 그 비밀번호로 들어가 나머지 계정을 확인합니다)`);
    else if (off && !refused.has(off)) said.push(`로그인 계정(${off})의 비밀번호가 거부되어 ${!input.thenDirect ? `나머지 계정을 보지 못했습니다(${wayIn(op, input)})` : asksAt(t.exec) || input._viaShut ? `그 계정을 거치지 않고 확인해 보았지만 판정하지 못했습니다(${wayIn(op, input)})` : '나머지 계정을 보지 못했습니다(곧 다시 누르면 그 계정을 거치지 않고 확인해 봅니다)'}`);   // 옛 엣지는 같은 자리에서 직접 확인하지 않는다 — 곧 다시 누르면 막힌 경유를 빼고 보낸다
    const vague = off || freed || input.viaRejected ? [] : res.accounts.filter((a) => a?.state === 'verify-pending' && (a.login === 'unknown' || a.login === 'error')).map((a) => a.account);   // 넣어 봤지만 맞는지 알 수 없던 계정 — 거부된 계정만 말하면 이 계정이 왜 남았는지 모른다
    if (vague.length) said.push(`${vague.join(', ')} 의 새 비밀번호가 맞는지 판정하지 못했습니다(서버에서 직접 확인하세요)`);
    if (input._shut?.length) said.push(`${input._shut.join(', ')} 의 새 비밀번호를 열지 못했습니다(이 포탈의 암호화 키를 확인하세요)`);
    const text = said.filter(Boolean).join(', ') || (input.viaRejected ? '' : '새 비밀번호가 맞는지 판정하지 못했습니다(서버에서 직접 확인하세요)'); const d = db.get('SELECT detail FROM op_targets WHERE op_id = ? AND key = ?', op.id, t.key)?.detail || '';
    if (text) db.run('UPDATE op_targets SET detail = ? WHERE op_id = ? AND key = ?', joinNote([`${VER_MISS} — ${text}`, dropSkip(d)]), op.id, t.key);
  }
  // 3차 T3: 경유 값이 거부된 적이 있어 **인증을 보내지 않고** 남은 서버 — 왜 기다리는지 대상 행의 **사유 코드**로 남긴다(예전에는 아무 표시 없이 '검증 대기' 였다).
  //   4차 L3: 문구는 사유의 라벨(`classify.REASONS`) 하나다 — 대상 메모에 같은 글을 또 싣지 않는다(화면에 두 번 보였다). 덮기 전 사유는 `reason_prev` 에 두었다가
  //   그 사정이 풀린 검증(경유를 넣었다)에서 되돌린다(예전에는 빈 값이 됐다 — '엣지 회신 없음' 같은 원래 사유를 잃었다). 상태가 확정되면 그 사유가 이긴다. 상태는 건드리지 않는다.
  const waiting = input?.viaRejected === true && !freed && (Array.isArray(res.accounts) ? res.accounts : []).some((a) => a?.state === 'verify-pending');
  const row = db.get('SELECT state, reason, reason_prev FROM op_targets WHERE op_id = ? AND key = ?', op.id, t.key);
  if (row && waiting && !state && (row.state === 'sent' || row.state === 'verify-pending')) {
    if (row.reason !== VIA_REJECTED_REASON) db.run('UPDATE op_targets SET reason = ?, reason_prev = ? WHERE op_id = ? AND key = ?', VIA_REJECTED_REASON, row.reason || '', op.id, t.key);
  } else if (row && (row.reason === VIA_REJECTED_REASON || row.reason_prev != null)) {
    db.run('UPDATE op_targets SET reason = ?, reason_prev = NULL WHERE op_id = ? AND key = ?', row.reason === VIA_REJECTED_REASON ? (row.reason_prev || '') : row.reason, op.id, t.key);
  }
}

/* ── 묶음 실행 ──────────────────────────────────────────────────────────── */

/**
 * 검증 입력. v3.93 점검 ③-1(재현): 예전에는 원장 단계를 보지 않고 예정 값을 먼저 썼다 — 아직 **보내지 않은** 로그인 계정의 예정 값으로 접속해
 * 거부가 두 번 나가고(시도 기록 밖), 실제로 바뀐 계정은 확인되지 못한 채 서버가 '확인 필요' 가 됐다.
 *  · 검증하는 계정 = 이 회차가 **보낸** 계정만(원장 단계 sent · check). 예정 값을 열지 못하면 그 계정은 건너뛴다(옛 값으로 대신 확인하지 않는다 — 옛 값 로그인 성공이 '검증됨' 이 되면 안 된다).
 *  · 경유(로그인) 계정의 값 = 그 계정을 보냈으면 예정 값, 아니면 원장의 현재 값, 그것도 없으면 사전 점검에서 맞은 후보(combo).
 *  · 경유 값의 지문(`_viaFp`)을 함께 둔다 — 경유 열기의 맞음 · 거부를 시도 기록에 남긴다(`applyVerify`).
 */
async function verifyInput(op, t, { re = false, auto = false } = {}, cands = []) {
  const ref = jparse(t.ref, {});
  const base = { key: t.key, channel: t.channel, family: ref.family, host: ref.host, port: ref.port, vcenterId: ref.vcenterId, moref: ref.moref, esxHost: ref.esxHost };
  const login = t.login_account || '';
  // 관리자를 거쳐 바꾸는 통로(ESXi — vCenter 의 계정 관리자): 통로 '열기' 는 그 계정의 인증이 아니다(vCenter 에 호스트가 연결돼 있는지만 본다).
  //   직접 확인(direct)으로 두면 검증이 로그인 없이 '변경됨' 을 확정했다(v3.116 점검 C1 — 재현). 그 계정으로 호스트에 직접 로그인하는 길(validate)로만 확인한다.
  const viaManager = op.kind === 'esxi' || t.channel === 'esxi';
  const verify = []; const fps = {};
  // 원장의 현재 값은 그 값을 확인한 접속처로만 보낸다(72회차 R72S-1 — 1회차의 재검증이 2회차가 새 주소에서 바꾼 값을 옛 주소로 보냈다)
  const ep = endpointOf(t.key, t.channel, t.lent ? { ...ref, uuid: t.lent } : ref); const moved = []; const shut = []; let sealed = false;   // sealed = 원장에 값이 있는데 열지 못했다(암호화 키) — '값이 없다' 가 아니다
  const cur = async (a) => { const c = await L.currentValueAt(t.key, a, ep); if (c.reason === 'endpoint-moved') moved.push({ account: a, was: c.was, by: c.by }); else if (!c.ok && c.reason !== 'empty') sealed = true; return c.ok ? c.value : null; };
  const sent = new Set(re ? [] : (await L.plannedAccounts(op.id, t.key)).filter((r) => r.phase === 'sent' || r.phase === 'check').map((r) => r.account));
  const refused = refusedOf(jparse(t.accounts, [])); const live = new Set([...sent].filter((a) => !refused.has(a)));   // 새 값이 이미 거부된 계정은 다시 넣지 않는다 — 남은 계정만 본다(77회차)
  const valueOf = async (a) => { if (re) return cur(a); const p = await L.plannedValue(op.id, t.key, a); if (!p.ok) { sealed = true; shut.push(a); } return p.ok ? p.value : null; };
  const accounts = re ? reverifyAccounts(t.accounts) : [...live];
  for (const a of accounts) { const v = await valueOf(a); if (v) { verify.push({ account: a, value: v, direct: !viaManager && (a === login || ref.family === 'device' && op.kind === 'idrac') }); fps[a] = await L.fingerprint(v); } }
  // 경유(로그인) 값 고르기 — v3.118 3차 T3(재현: 로그인 계정의 원장 현재 값이 이 서버에서 이미 거부됐는데도 그 값만 경유로 골라, 인증 없이 '검증 대기' 에 영영 갇혔다).
  //  · 순서: 이 회차가 그 계정을 보냈으면 예정 값. 아니면 원장의 현재 값 — 단 그 값이 **거부된 적이 있으면** 뒤로 미루고(재검증의 낡음 표지도 거부 기록과 함께 남는다),
  //    **이 서버에서 그 계정으로 실제로 통한 값**(시도 기록의 가장 최근 맞은 지문 `lastOk` → 사전 점검의 조합 지문)을 먼저 쓴다. 지문의 값은 이 회차의 후보에서만 찾는다
  //    (다른 대상의 원장 값은 읽지 않는다 — 4차: 짝 값 경유를 없앴다). 원장 값이 없을 때도 같은 순서다.
  //  · 시도 상한(계정당 · 서버당)은 여기서 보지 않는다(5차 1번 — 재현: 서버 전체 거부 수로 경유를 막았더니, 사전 점검에서 다른 계정 · su 후보가 거부된 서버는 **거부된 적 없는 로그인 값**으로도
  //    검증하지 못해 시도 창 내내 '검증 대기' 에 갇혔다. 이전 릴리스는 그 서버를 확정했다). 경유는 추측이 아니다 — 넣는 값은 원장 값 · 이 서버에서 통한 값뿐이고, 거부된 (계정, 지문)은 아래에서 막는다.
  //  · 막힌 조합은 넣지 않는다: 사람이 누른 검증은 **시도 창 안에서** 거부된 (계정, 지문), 주기 재검증(자동)은 **한 번이라도** 거부된 (계정, 지문) — 자동으로는 다시 넣지 않는다.
  //    고를 값이 막힌 것뿐이면 경유 없이 간다(`viaRejected` — 경유가 필요한 계정은 인증 없이 '검증 대기'. 대상 행에 사유 `via-rejected` 와 고정 메모를 남긴다 · `applyVerify`).
  //    시도 창이 지난 뒤 사람이 검증을 누르면 그 값을 한 번 다시 넣는다(영영 갇히지 않는다 — 거부되면 다시 기록되고 다음 창까지 막힌다).
  let viaValue = null; let viaFp = ''; let viaRejected = false; let viaPlan = false; let viaShut = false; let next = null; let old = ''; let st = null;   // old = 로그인 계정의 앞 비밀번호: 'free'(아직 넣어 볼 수 있다) · 'shut'(거부돼 막혔다) · ''(이 포탈에 없다)
  if (login) {
    st = await L.attemptState(t.key, { windowMs: op.cfg.settings.tryWindowMin * 60_000, ep });
    const order = [];   // 넣어 볼 순서대로 { value, fp, name } — name = 그 값이 무엇인가(LOGIN_VALUE)
    const add = async (value, name) => { if (!value) return; const fp = await L.fingerprint(value); if (!order.some((x) => x.fp === fp)) order.push({ value, fp, name }); };
    const blocked = (fp) => (auto ? st.rejected : st.rejectedRecent).has(`${login}\n${fp}`);
    // 보낸 로그인 계정이면 예정 값이 먼저다. 그 값이 거부됐으면(로그인 계정은 바뀌지 않았다) 이 서버에서 통하던 값으로 들어가 나머지 계정을 본다 — 예전에는 거기서 끝나 root 의 새 값을 끝내 확인할 수 없었다(77회차)
    const mine = sent.has(login) ? await L.plannedValue(op.id, t.key, login) : null;
    const c = await cur(login);
    const cfp = c ? await L.fingerprint(c) : '';
    const combo = jparse(t.combo, null); const comboFp = combo?.a === login && typeof combo.fp === 'string' ? combo.fp : '';
    await add(c, 'cur');
    for (const seenFp of [st.lastOk.get(login), comboFp]) if (seenFp && seenFp !== cfp) await add(cands.find((x) => x.fp === seenFp)?.value || null, 'seen');
    // 거부된 적이 없는 것 다음에 더 오래전에 거부된 것부터 — 순서를 굳혀 두자, 시도 창이 지날 때마다 앞 값만 다시 넣고 원장의 값은 끝내 넣지 않았다(사람이 원장의 값으로 되돌려 둔 서버 · 커밋 전 점검)
    //   시도 기록은 정리되면 지워진다 — 낡음 표지만 남은 원장 값도 거부된 값이다(가장 오래전에 거부된 것으로 친다)
    const stale = !!c && await L.isStale(t.key, login);
    const when = (x) => st.rejected.get(`${login}\n${x.fp}`) || (stale && x.name === 'cur' ? 1 : 0); order.sort((a, b) => when(a) - when(b));
    if (mine?.ok) {
      const plan = { value: mine.value, fp: await L.fingerprint(mine.value), name: 'plan' }; const was = order.filter((x) => x.fp !== plan.fp); const bad = (x) => st.rejected.has(`${login}\n${x.fp}`);
      old = was.some((x) => !blocked(x.fp)) ? 'free' : was.length ? 'shut' : '';   // 안내가 이것을 본다 — '앞 비밀번호로 들어가 본다' 고 해 놓고 넣을 값이 없었다(커밋 전 점검)
      // 거부된 예정 값은 맨 뒤 — 다른 값이 없으면 '경유 값이 막힘' 으로 기다린다(시도 창이 지나면 한 번 다시). 앞 값도 거부됐으면 예정 값이 먼저다: 사람이 원장의 값으로 맞춰 두었을 것이다
      order.splice(0, order.length, ...(live.has(login) ? [plan] : [...was.filter((x) => !bad(x)), plan, ...was.filter(bad)]));
    }
    const pick = order.find((x) => !blocked(x.fp)); const rest = order.filter((x) => x !== pick); const free = rest.find((x) => !blocked(x.fp)); const then = free || rest[0] || pick;
    if (then) next = { name: then.name, now: !!free };   // 이번 것이 거부되면 다음에 넣을 값 · 지금 다시 눌러도 되는가(아니면 시도 창이 지난 뒤)
    if (pick) { viaValue = pick.value; viaFp = pick.fp; viaPlan = mine?.ok === true && pick.value === mine.value; }
    // 닫은 회차에는 다른 후보를 넣을 길이 없다 — 남겨 둔 값이 막혔으면 거치지 않고 그 계정으로 직접 확인해 본다(후보를 모두 지우던 때와 같다 · 77회차: 사람이 로그인 계정을 따로 바꾸자 기다리기만 했다)
    else if (order.length) { viaShut = true; viaRejected = re || op.status !== 'done'; }
  }
  if (re && moved.length) return { ...base, verify: [], via: null, _fps: {}, _viaFp: '', _rejected: null, _moved: moved };   // 한 계정이라도 다른 곳의 값이면 그 서버는 그 뒤 옮겨 갔다 — 옛 주소에 접속하지 않는다
  if (re && sealed) return { ...base, verify: [], via: null, _fps: {}, _viaFp: '', _rejected: null, _sealed: true };   // 일부만 열리는 서버도 보지 않는다 — 연 계정만 보고 '재검증 통과' 라고 하지 않는다
  if (!re && sealed && !verify.length) return { ...base, verify: [], via: null, _fps: {}, _viaFp: '', _rejected: null, _sealed: true };   // 보낸 값이 있는데 하나도 열지 못했다 — 접속하지 않는다
  return { ...base, ...(op.kind === 'idrac' ? { dev: ep.u } : {}), verify, via: login && viaValue ? { account: login, value: viaValue } : null, ...(viaRejected ? { viaRejected: true } : {}), ...(viaPlan ? { _viaPlan: true } : {}), ...(!re && op.status === 'done' ? { thenDirect: true } : {}), _old: old, _next: next, _viaShut: viaShut, ...(shut.length ? { _shut: shut } : {}), _fps: fps, _viaFp: viaFp, _rejected: st?.rejected || null };
}

/* ── 보내기 직전: 지금도 그 서버인가(74회차 R74M-1) ─────────────────────────
 * 대상의 접속처는 회차를 만들 때 굳는다. 그 사이 장비를 바꾸거나 주소를 고치거나 등록을 지웠으면 **그 옛 접속처로는 아무것도 보내지 않는다** — 사전 점검 · 단계 실행 · 검증 · 재검증이
 * 전부 `runChunk` 를 지나므로 판정은 여기 하나다(예전에는 다음 회차와 재검증만 막았다). 엣지로 갈 묶음은 줄을 서므로 나가기 직전에(guard), 이 포탈이 도는 묶음은 대상마다 한 번 더 본다.
 */
const SKIP_HEAD = Object.freeze({ precheck: '점검 안 함', change: '변경 안 함', verify: '검증 안 함', re: '재검증 안 함' });
/** 보내지 않은 까닭(대상 메모) — 'gone' = 지금 등록에 없다 · 'unread' = 있는지 읽지 못했다(ESXi — vCenter 수집 전 · 끊김 · 점검중) · 'moving' · 'sealed' = 재검증만(다른 회차가 바꾸는 중 · 저장한 값을 열지 못함). ⚠ 글에 ‘ · ’ 를 넣지 않는다 — 메모의 칸을 가르는 글자라 다음 결과가 거두지 못하고 조각이 쌓인다(dropSkip). */
const SKIP_WHY = Object.freeze({
  addr: '회차를 만든 뒤 서버의 접속 주소가 바뀌었습니다(옛 주소에는 비밀번호를 보내지 않습니다)',
  device: '회차를 만들 때와 장비 번호(서비스 태그나 VM 고유 번호)가 다릅니다 — 다른 장비일 수 있어 비밀번호를 보내지 않습니다(같은 장비면 새 회차를 만들어 바로 하세요)',
  silent: '이 주소의 장비가 전에는 서비스 태그를 알려 주었는데 이번에는 알려 주지 않았습니다 — 다른 장비로 바뀌었을 수 있어 비밀번호를 보내지 않았습니다(같은 장비면 다시 누르세요. 바뀌었으면 등록의 서비스 태그를 지금 장비의 것으로 고친 뒤 새 회차에서 하세요)',
  gone: '지금 대상 목록에 없는 서버입니다(그 주소를 지금 누가 쓰는지 몰라 비밀번호를 보내지 않습니다)',
  unread: '이 호스트의 vCenter 를 지금 읽지 못해 같은 호스트인지 확인하지 못했습니다(비밀번호를 보내지 않습니다 — vCenter 가 연결되면 다시 누르세요)',
  split: '이 주소의 iDRAC 이 어느 장비인지 서비스 태그가 엇갈립니다(등록에 적힌 것과 장비가 답한 것이 다르거나 같은 주소의 등록끼리 다릅니다 — 등록의 서비스 태그를 지금 장비의 것으로 맞추거나(법인 엣지가 맡은 서버면 그 엣지의 등록도) 다음 수집 뒤에 다시 누르세요)',
  'edge-unread': '이 서버를 맡은 법인 엣지가 자기 iDRAC 등록부를 읽지 못해 같은 장비인지 확인하지 못했습니다(비밀번호를 보내지 않습니다 — 엣지의 등록부를 고친 뒤 다시 누르세요)',
  moving: '다른 회차가 이 서버의 비밀번호를 바꾸는 중이거나 그 결과를 아직 확인하지 못했습니다(지금 값이 어느 것인지 몰라 비밀번호를 보내지 않습니다 — 그 회차에서 검증하거나 미변경으로 정리한 뒤 다시 누르세요. 닫은 회차도 됩니다)',
  sealed: '저장해 둔 비밀번호를 열지 못했습니다(이 포탈의 암호화 키를 확인한 뒤 다시 누르세요)',
  where: '이 서버를 맡은 곳(이 포탈이나 법인 엣지)을 지금 정할 수 없습니다(어느 쪽에서도 비밀번호를 보내지 않습니다 — 설정 › vCenter 등록·관리에서 담당 엣지를 확인한 뒤 다시 누르세요)',
});
/** 보낸 값의 검증에서만 다른 글 — ‘새 회차에서 하세요’ 라고 하면, 새 회차는 이 회차가 그 서버를 잡고 있어 ‘그 회차에서 검증하세요’ 라고 돌려보낸다. */
const SKIP_VERIFY = Object.freeze({ device: '회차를 만들 때와 장비 번호(서비스 태그나 VM 고유 번호)가 다릅니다 — 다른 장비일 수 있어 비밀번호를 보내지 않습니다(서버에서 직접 확인해 ‘미변경으로…’ 로 정리한 뒤 새 회차에서 하세요)',
  silent: '이 주소의 장비가 전에는 서비스 태그를 알려 주었는데 이번에는 알려 주지 않았습니다 — 다른 장비로 바뀌었을 수 있어 비밀번호를 보내지 않았습니다(같은 장비면 다시 누르세요. 바뀌었으면 서버에서 직접 확인해 ‘미변경으로…’ 로 정리하세요)' });
const skipText = (mode, why, who = '') => { const text = (mode === 'verify' && SKIP_VERIFY[why]) || SKIP_WHY[why]; return `${SKIP_HEAD[mode]} — ${who ? text.replace('다른 회차', () => `다른 회차(${who})`) : text}`; };
/** 보낸 값의 검증이 접속은 했지만 끝까지 보지 못했을 때의 머리말 — 다음 결과가 거둔다(SKIP_HEAD 와 같다). */
const VER_MISS = '검증 못 함';
/** 사람이 정리했거나 다시 대기로 돌린 서버의 메모 — 앞 걸음이 남긴 '보내지 않은 까닭' · '검증하세요' 를 거둔다(할 일이 남은 것처럼 보였다). 저장 계정 갱신의 결과 같은 사실은 남긴다. */
const doneDetail = (detail) => dropSkip(detail).split(' · ').filter((x) => x && x !== AFTER_GO_MEMO).join(' · ') || null;
const dropSkip = (detail) => String(detail || '').split(' · ').filter((x) => x && ![...Object.values(SKIP_HEAD), VER_MISS].some((h) => x.startsWith(`${h} — `))).join(' · ');
/** 지금 등록된 곳과 무엇이 다른가 — 검증은 기록에 번호가 없으면 원장이 빌려준 번호(t.lent)로 견준다. 묶음을 만들 때 · 접속 직전 · 엣지가 가져갈 때가 모두 이것을 본다(커밋 전 점검: 묶음을 만들 때만 견줘, 줄 서 있는 사이에 바꿔 끼운 장비로 새 비밀번호가 갔다). */
const whyNow = (idx, t) => whyNot(idx, t.lent ? { ...t, ref: JSON.stringify({ ...jparse(t.ref, {}), uuid: t.lent }) } : t);
/** 이 자리(t.exec)에서 지금 보내도 되는가 — 아니면 까닭. 맡은 곳이 그새 바뀐 것도 보내지 않는다(다시 누르면 새로 맡은 곳에서 한다).
 *  'unread' 는 변경 · 점검도 막는다(76회차 R76S-1 · L-2 — 예전에는 '변경은 vCenter 를 거친다' 고 통과시켰는데, 바꾼 뒤의 확인은 호스트에 직접 로그인한다: 새 비밀번호가 옛 관리 주소로 갔고,
 *  점검중 · 수집 끔인 vCenter 에서는 담당 엣지를 뺀 뒤에도 앞 엣지가 새 비밀번호를 받았다). */
const blockedBy = (idx, t) => { const why = whyNow(idx, t); if (why && !askable(t, why)) return why; const at = idx.exec(t); return nowhere(at) || (at && at !== t.exec) ? 'where' : ''; };
/** 기록으로는 다른 장비 같지만 **장비에게 물어** 정할 수 있는가(77회차 — iDRAC 은 비밀번호를 넣기 전에 태그를 묻는다: `engine.js askDevice`). 막지 않고 의심(hold)만 실어 보낸다 — 장비가 답하면 그 답으로, 말하지 않으면 그 까닭으로 멈춘다.
 *  예전에는 기록이 틀린 서버일수록 물어보지 못했다(장비를 바꿔 수집이 로그인하지 못하는 iDRAC). 묻는 법을 모르는 옛 엣지에는 기록으로 막는다. */
const askable = (t, why) => (why === 'device' || why === 'split') && asksFirst(t);
const asksFirst = (t) => kindOfKey(t.key) === 'idrac' && asksAt(t.exec);
/** 그 의심 — '' 이면 없다. 'silent' = 기록은 맞지만 그 자리의 장비가 전에 스스로 태그를 말했다: 이번에 말하지 않으면 다른 장비일 수 있다(`deviceNow.js` spoke). 기록이 어긋난 까닭이 먼저다. auto = 사람이 누르지 않은 재검증 — 한 번 멈춘 자리는 사람이 다시 눌러 들어갈 때까지 멈춘다. */
const doubtOf = (idx, t, { auto = false } = {}) => { const why = whyNow(idx, t); if (askable(t, why)) return why; if (why || !asksFirst(t)) return ''; const at = idx.at(t); return at?.spoke || (auto && at?.quiet) ? 'silent' : ''; };
/** 묶음을 보내기 전에 대상마다 **지금 맡은 자리**로 돌린다(75회차 R75S-3 — 예전에는 단계를 시작할 때 한 번만 봤다). 정할 수 없으면 그대로 두고 관문(stillThere)이 까닭을 적는다. */
async function placeNow(db, chunk) { const idx = await nowOf(db); for (const t of chunk) { const at = idx.exec(t); if (at && !nowhere(at)) t.exec = at; } }
/** 서버가 바뀐 것이 아니라 지금 묻지 못한 까닭인가 — 재검증은 이런 서버를 나중에 다시 본다. */
const waitsFor = (why) => Object.hasOwn(WAIT_NOTE, why);
const WAIT_NOTE = Object.freeze({ silent: '전에 알려 주던 서비스 태그를 이번에는 알려 주지 않은 iDRAC 에는 보내지 않았습니다(사유 칸)', split: '서비스 태그가 엇갈려 어느 장비인지 모르는 iDRAC 에는 보내지 않았습니다(사유 칸)', 'edge-unread': '법인 엣지가 자기 iDRAC 등록부를 읽지 못해 보내지 않은 서버가 있습니다(사유 칸)', moving: '다른 회차가 바꾸는 중이거나 그 결과를 확인하지 못한 서버에는 보내지 않았습니다(사유 칸)', where: '맡은 곳(이 포탈이나 법인 엣지)을 정할 수 없는 서버에는 보내지 않았습니다(사유 칸)', unread: 'vCenter 를 지금 읽지 못하는 호스트에는 보내지 않았습니다(사유 칸)',
  sealed: '저장해 둔 비밀번호를 열지 못한 서버는 보지 않았습니다(사유 칸)' });
/** 보내지 않은 대상 하나를 적는다 — 묶음을 만들 때 알았든 접속 직전에 알았든 상태 · 사유 · 메모가 같다. */
async function skipTarget(db, op, t, mode, re, why, run) {
  if (re && waitsFor(why)) run.left?.set(t.key, null); else run.left?.delete(t.key);
  const text = skipText(re ? 're' : mode, why, why === 'moving' ? L.opName(db, L.heldElsewhere(db, op.id, [t.key]).get(t.key)) : '');
  if (waitsFor(why)) {   // 서버가 바뀐 것이 아니다 — 끝난 것으로 적지 않고 대기로 둔다(단계에서는 빼서 다음 시작이 다시 고른다 · 허용 시간 밖과 같다)
    run.edgeNotes.push(WAIT_NOTE[why]);
    if (mode === 'change') db.run("UPDATE op_targets SET state = 'pending', wave = -1, pilot = 0, started_at = NULL WHERE op_id = ? AND key = ?", op.id, t.key);
  }
  const res = { state: 'excluded', reason: why === 'gone' ? 'target-gone' : 'endpoint-moved', attempts: [], accounts: [], sentAccounts: [], survey: null, ms: null };
  if (mode === 'precheck' && !waitsFor(why)) await applyPrecheck(op, t, res, null, { note: text });
  // 앞에서 일부 계정을 이미 바꾼 서버는 '손대지 않음'(제외)이 아니다 — 사람이 볼 상태로 둔다
  else if (mode === 'change' && !waitsFor(why)) await applyChange(op, t, {}, { ...res, state: jparse(t.accounts, []).some((a) => a?.state === 'changed') ? 'failed' : 'excluded' }, { edge: false, memo: text });
  else db.run('UPDATE op_targets SET detail = ? WHERE op_id = ? AND key = ?', re ? reverifyNote(db, op.id, t.key, text) : joinNote([text, dropSkip(t.detail)]), op.id, t.key);
}
/**
 * 장비가 방금 답한 태그를 적는다(77회차) — 결과를 원장에 적기 **전에**: 원장의 값 · 시도 기록 · 저장 계정 갱신이 전부 대상 기록의 번호를 본다(뒤에 채우면 새 장비의 값이 앞 장비의 것으로 적힌다).
 *  · 그 자리 · 그 접속처의 말로 남긴다(`deviceNow.noteSaid`) — 다음 회차는 맞는 번호로 만들어진다.
 *  · 대상 기록에 번호가 비어 있으면 채운다. 검증은 그 장비에서 값이 맞았을 때만(보낸 값의 장비가 이것인지는 로그인이 말한다). 재검증은 기록을 고치지 않는다.
 */
function heardDevice(db, op, t, res, mode, re, at) {
  const ref = jparse(t.ref, {}); noteSaid(db, t.exec, ref.host, res.dev || '', at);
  if (!res.dev) { if (!res.skip && (res.survey?.login === 'ok' || (res.accounts || []).some((a) => a?.login === 'ok'))) forgetQuiet(db, t.exec, ref.host); return; }   // 말하지 않았다 — 전에 들은 말을 지운다(다음에는 기록으로 판정한다). 사람이 다시 눌러 들어갔으면 그 표지도 거둔다
  if (mode === 'verify' && (res.skip || !(res.accounts || []).some((a) => a?.login === 'ok'))) return;
  learnTarget(db, op.id, t, endpointOf(t.key, t.channel, { ...ref, uuid: res.dev }), { save: !re });
}
/**
 * 점검이 넣을 값이 없던 까닭(대상 메모) — 화면의 사유는 '넣을 후보가 없음' 하나라, 후보를 적은 사람은 왜 없는지 알 수 없었다.
 *  · 장비 번호를 방금 알았다: 그 번호로 다시 고른 후보가 있을 때만 '다시 점검하면' 이라고 한다(번호 없이 적힌 거부가 막고 있으면 다시 점검해도 새 회차를 만들어도 같다).
 *  · 적은 값이 모두 이 서버에서 거부된 것이다. 원장의 값을 다른 장비 · 주소의 것이라 뺀 까닭은 `movedNote` 가 말한다.
 */
async function emptyNote(op, x, res, knew, cands) {
  if (res.reason !== 'no-candidate') return '';
  const next = x.t.ref !== knew ? await buildTargetInput(op, x.t, cands) : null;
  if (next && (next.tries.length || next.budgetHit)) return `${SKIP_HEAD.precheck} — 이 장비의 번호를 방금 알았습니다(다시 점검하면 이 장비에 맞는 후보를 고릅니다)`;
  return (next || x.input)._refused ? `${SKIP_HEAD.precheck} — 넣어 볼 값이 모두 이 서버에서 거부된 적이 있습니다(거부된 값은 다시 넣지 않습니다 — 지금 비밀번호를 후보로 넣어 새 회차를 만드세요. 그 값도 거부된 적이 있으면 서버에서 다른 값으로 바꾼 뒤에 하세요)` : '';
}
/** 이 묶음에서 지금도 그 서버인 대상만 남긴다. 아닌 것은 까닭을 적고 뺀다(인증 0회). 그 김에 비어 있던 장비 번호를 채운다. */
async function stillThere(db, op, mode, chunk, { re = false, auto = false } = {}, run) {
  const idx = await nowOf(db); const go = []; const busy = mode === 'verify' && !re ? new Map() : L.heldElsewhere(db, op.id, chunk.map((t) => t.key));   // 보낸 값의 검증은 그 회차의 일이다
  for (const t of chunk) {
    t.lent = mode === 'verify' ? L.lentNumber(db, t, re ? reverifyAccounts(t.accounts) : null) : ''; t.hold = doubtOf(idx, t, { auto });
    const why = blockedBy(idx, t) || (busy.has(t.key) ? 'moving' : '');
    if (!why) {
      if (mode !== 'verify') db.run('UPDATE op_targets SET exec = ? WHERE op_id = ? AND key = ? AND exec <> ?', t.exec, op.id, t.key, t.exec);   // 화면의 '실행 위치' = 비밀번호를 바꾸러 간 곳(75회차 R75S-5 — 회차를 만들 때의 값이 남아 실제와 달랐다)
      const ep = t.hold && t.hold !== 'silent' ? null : knownEp(idx.at(t)); learnTarget(db, op.id, t, ep, { save: !re }); learnLedger(db, t.key, ep);
      const detail = dropSkip(t.detail); if (detail !== String(t.detail || '')) db.run('UPDATE op_targets SET detail = ? WHERE op_id = ? AND key = ?', detail || null, op.id, t.key);
      go.push(t); continue;
    }
    await skipTarget(db, op, t, mode, re, why, run);
  }
  return { idx, go };
}
/** 못 본 서버를 두고 자동 재검증이 기다리는 상한(`revWaits`). */
export const UNREAD_HOLD_MS = 24 * 3_600_000;
let _targetsOf = null;
/** 시험용 — 회차의 대상과 견줄 '지금의 대상 목록' 을 바꾼다(꾸민 대상으로 만든 회차는 등록부에 없다). 빈 값이면 원래대로. */
export const _setTargetsForTest = (fn) => { _targetsOf = fn || null; };
const nowOf = async (db) => (_targetsOf ? indexOfRows(await _targetsOf()) : nowIndex(db));

/**
 * 경유(로그인) 값이 이 서버에서 거부된 적이 있어 인증 없이 검증 대기로 남긴 대상의 사유 코드. 문구는 그 코드의 라벨(`classify.REASONS` — 화면은 서버 문구를 그대로 보인다) 하나다 —
 * 대상 메모에 같은 글을 싣지 않는다(4차 L3). 주기 · 상한 숫자를 문구에 박지 않는다('시도 창이 지난 뒤').
 */
export const VIA_REJECTED_REASON = 'via-rejected';
if (!Object.hasOwn(REASONS, VIA_REJECTED_REASON)) throw new Error('pwrotate: via-rejected 사유가 등재되지 않았습니다');

/** 승인 뒤 '시작 안 함' 회신을 받은 대상의 메모(고정 문구 — 엣지가 보낸 문구는 싣지 않는다). */
export const AFTER_GO_MEMO = '엣지가 시작 승인 뒤 시작 안 함을 알림 — 다음 변경 전에 검증';

async function runChunk(op, mode, exec, chunk, cands, run, opts) {
  const db = await pwDb();
  const set = op.cfg.settings; const re = opts?.re === true;
  const auto = opts?.auto === true; const { idx, go } = await stillThere(db, op, mode, chunk, { re, auto }, run); const doubt = (x) => doubtOf(idx, x.t, { auto }); if (!go.length) return true;
  const inputs = [];
  for (const t of go) {
    if (mode === 'verify') { const input = await verifyInput(op, t, opts, cands); if (t.hold) input.hold = t.hold; inputs.push({ t, input }); continue; }
    const input = await buildTargetInput(op, t, cands); if (t.hold) input.hold = t.hold; if (typeof input.dev === 'string') input.recDev = recordedDev(idx, t);
    if (input.recDev && !asksFirst(t)) { const left = triesFor(input.tries, input.recDev); if (left.length < input.tries.length && left.length) { pushAll(input._moved, asideOf(input.tries)); input.tries = left; } }   // 묻지 않는 옛 엣지는 번호를 견주지 않는다 — 다른 장비에서 확인한 값은 싣지 않는다(그것뿐이면 아래 direct 가 판정한다)
    if (mode === 'change') {
      input.plan = {};
      for (const r of await L.plannedAccounts(op.id, t.key)) { const p = await L.plannedValue(op.id, t.key, r.account); if (p.ok) input.plan[r.account] = p.value; }
      // 이 회차가 이미 검증까지 끝낸 계정(다시 돌리는 부분 변경 서버) — 엔진이 건너뛴다(D5)
      //   + 같은 작전의 앞 회차가 검증까지 끝낸 계정(v3.94 — 일부만 바뀐 서버가 다음 회차에 다시 들어오면 남은 계정만 바꾼다. makePlan 이 그 계정의 새 값을 만들지 않는다)
      const doneSet = new Set(db.all("SELECT DISTINCT account FROM ledger_hist WHERE key = ? AND op_id = ? AND event = 'verified'", t.key, op.id).map((r) => r.account));
      const ep = endpointOf(t.key, t.channel, jparse(t.ref, {}));
      for (const r of db.all(`SELECT account, cur_ep FROM ledger WHERE key = ? AND campaign = ? AND phase = 'verified' AND plan IS NULL AND ${L.NOT_STALE()}`, t.key, op.campaign)) if (L.verifiedAt(r.cur_ep, ep)) doneSet.add(r.account);
      input.done = [...doneSet].filter((a) => !(a in input.plan));
    }
    inputs.push({ t, input });
  }
  // 넣을 조합이 없는 서버(후보 소진 · 시도 상한)는 접속하지 않고 그 자리에서 판정한다
  //   iDRAC 은 그래도 장비에게 묻는다 — 후보가 없는 까닭이 앞 장비의 기록일 수 있다(커밋 전 점검: 묻지 않아 장비 번호를 영영 모르고 막혔다)
  const direct = inputs.filter((x) => mode !== 'verify' && !asksFirst(x.t) && !triesFor(x.input.tries, x.input.recDev).length);
  // 5차 3번(재현: 옛 판본 엣지는 `viaRejected` 를 몰라, 경유 없이 받은 계정을 그 계정으로 **직접 로그인**해 봤다) — 경유가 막힌 서버의 '경유해야 확인되는 계정' 은
  //   통로에 아예 보내지 않고(중앙 · 엣지 같은 길) 여기서 '검증 대기' 로 판정한다. 직접 확인되는 계정만 `wire` 로 나간다. 엔진의 `viaBlocked` 는 이중 방어로 남는다.
  const held = new Map();
  if (mode === 'verify') for (const x of inputs) {
    if (x.input.viaRejected !== true) continue;
    const h = x.input.verify.filter((v) => !v.direct);
    if (h.length) { held.set(x.t.key, h.map((v) => ({ account: v.account, login: 'error', state: 'verify-pending' }))); x.wire = x.input.verify.filter((v) => v.direct); }
  }
  const still = (x) => !blockedBy(idx, x.t); const byKey = new Map(inputs.map((x) => [x.t.key, x]));   // 묶음을 만든 뒤 바뀌지 않았는가(부르기 전에 idx.again())
  const late = new Map();   // 접속 직전에 걸린 대상 → 까닭(Error = 묻지 못했다: 등록부를 못 읽음 — '바뀐 서버' 가 아니다). 보내지 않은 것이므로 결과가 아니라 여기서 적는다
  const askNow = (key) => { idx.again(); let why; const x = byKey.get(key); try { why = blockedBy(idx, x.t); x.input.hold ||= doubt(x); if (typeof x.input.recDev === 'string') x.input.recDev = recordedDev(idx, x.t); } catch (e) { why = e instanceof Error ? e : new Error(String(e)); } if (why) late.set(key, why); return !why; };
  /** 줄 서 있는 동안 생긴 의심은 이미 굳은 묶음에 실을 수 없고, 의심을 실은 묶음은 묻지 않는 엣지(옛 판으로 되돌아간)에 줄 수 없다 — 내주지 않고 대기로 돌린다.
   *  아직 내주기 전이고(out 아님) 묻는 엣지면 'silent' 와 지금 기록이 말하는 번호(recDev)는 그 자리에서 싣는다 — 기록은 그대로인데 엣지가 묻는다는 것을 방금 안 것이다(커밋 전 점검: 포탈을 다시 켠 뒤의 첫 묶음이 통째로 거절되고 ‘주소 · 장비가 바뀌었다’ 고 했다). */
  const asIs = (x, out) => {
    if (!still(x)) return false;
    const dev = typeof x.input.recDev === 'string' ? recordedDev(idx, x.t) : undefined;
    if (dev !== x.input.recDev) { if (out || !asksFirst(x.t)) return false; x.input.recDev = dev; x.pub.recDev = dev; }
    if (x.input.hold) return asksFirst(x.t);
    const why = doubt(x); if (!why) return true; if (why !== 'silent' || out) return false;
    x.input.hold = why; x.pub.hold = why; return true;
  };
  const wireOf = (x) => (x.wire ? { ...x.input, verify: x.wire } : x.input);
  const send = inputs.filter((x) => !direct.includes(x) && (mode !== 'verify' || (x.wire || x.input.verify).length));
  const results = [];
  for (const x of direct) results.push(await runTarget({}, x.input, mode));
  // 검증할 '보낸 계정' 이 없는 서버(부분 변경 서버를 다시 돌리다 남은 계정을 보내기 전에 죽은 경우 등 — 반증 v3.93): 접속하지 않고 원장으로 판정한다.
  //   예전에는 건너뛰기만 해 '변경 보냄' 으로 사람이 정리할 때까지 남았다. 예정이 없으면 변경됨, 보내지 않은 예정만 남았으면 일부만 바뀜(partial-left).
  if (mode === 'verify' && !opts?.re) for (const x of inputs) if (!x.input.verify.length) { if (x.input._sealed) await skipTarget(db, op, x.t, mode, false, 'sealed', run); else { await applyVerify(op, x.t, { accounts: [] }, opts, x.input); run.left?.delete(x.t.key); } }
  if (mode === 'verify' && opts?.re) for (const x of inputs) if (!x.input.verify.length) { if (x.input._sealed) await skipTarget(db, op, x.t, mode, true, 'sealed', run); else run.left?.delete(x.t.key); }   // 넣을 값이 없다(옮겨 간 서버 포함) — 다시 봐도 같다. 값을 열지 못한 것은 열쇠를 고친 뒤 다시 본다(76회차 R76L-3)
  if (mode === 'verify' && opts?.re) for (const x of inputs) if (x.input._moved?.length) db.run('UPDATE op_targets SET detail = ? WHERE op_id = ? AND key = ?', reverifyNote(db, op.id, x.t.key, skipText('re', x.input._moved.some((m) => m.by === 'addr') ? 'addr' : 'device')), op.id, x.t.key);
  if (mode === 'change' && send.length) db.tx(() => { for (const x of send) db.run("UPDATE op_targets SET state = 'running', started_at = ? WHERE op_id = ? AND key = ?", now(), op.id, x.t.key); });

  let edgeUnknown = false; let ok = true; let afterGo = false; const askedAt = now();
  if (send.length) {
    if (exec === 'local') {
      const r = await runBatch({ mode, targets: send.map(wireOf) }, { concurrency: set.concurrency, still: askNow, onSent: async (key, account) => { if (!await L.markSent(op.id, key, account)) return false; db.run('UPDATE op_targets SET sent_at = ? WHERE op_id = ? AND key = ?', now(), op.id, key); } });
      pushAll(results, r);
    } else {
      const agent = exec.slice(5);
      // v3.118 점검 한계13: '보냄' 표시는 큐에 넣을 때가 아니라 **실행이 시작되는 그 순간**(시작 확인 묶음 = 승인 직전 · 옛 엣지 = 인출 직전)에 남긴다 — edgeOps 가 같은 틱에서
      //   `표시 → 승인` 순서로 부른다(동기 · 한 트랜잭션). 표시가 던지면 승인이 나가지 않는다. 예전에는 넣을 때 표시해, 줄 서 있는 동안 중앙이 재시작하면
      //   한 번도 나가지 않은 서버가 '변경 보냄 · 결과 모름' 이 됐다. 표시 전의 대상 행은 '진행 중' + 원장 '예정' 이다(재시작 복구 `settleRunning` 이 대기로 돌린다).
      const markStarted = mode !== 'change' ? null : () => {
        db.tx(() => {
          const ts = now();
          for (const x of send) { for (const a of Object.keys(x.input.plan)) L.markSentSync(db, op.id, x.t.key, a); db.run('UPDATE op_targets SET sent_at = ? WHERE op_id = ? AND key = ?', ts, op.id, x.t.key); }
        });
      };
      const pub = send.map((x) => { const { input } = x; x.pub = { key: input.key, channel: input.channel, family: input.family, host: input.host, port: input.port, vcenterId: input.vcenterId, moref: input.moref, esxHost: input.esxHost, want: input.want, opts: input.opts, budgetHit: input.budgetHit, done: input.done, ...(typeof input.dev === 'string' ? { dev: input.dev } : {}), ...(input.hold ? { hold: input.hold } : {}), ...(input.recDev ? { recDev: input.recDev } : {}), ...(input.viaRejected ? { viaRejected: true } : {}), ...(input.thenDirect ? { thenDirect: true } : {}) }; return x.pub; });
      const secret = { targets: Object.fromEntries(send.map(wireOf).map((input) => [input.key, { tries: input.tries, rootTries: input.rootTries, plan: input.plan, verify: input.verify, via: input.via }])) };
      // 엣지가 자기 등록부로 수집하는 법인: 검증된 서버의 저장 값은 엣지가 그 묶음이 이미 받은 값으로 갱신한다(새 값을 따로 내려보내지 않는다 — B13)
      const r = await enqueueEdgeJob(agent, mode, { targets: pub, credSync: set.credSync !== false }, secret, {
        concurrency: set.concurrency, tag: op.id,
        // 줄 서 있다가 나가는 묶음: 인출 직전에 멈춤 · 허용 시간 창을 다시 본다(넣을 때의 판정으로 최대 15분 뒤에 나가지 않게)
        guard: (out) => (run.stop ? '회차를 멈췄습니다' : (mode === 'change' && send.some((x) => !inWindow(set.window, tzOfCorp(set.window, x.t.corp)))) ? '변경 허용 시간이 지났습니다' : (idx.again(), !send.every((x) => asIs(x, out))) ? '기다리는 사이 주소 · 장비 · 맡은 곳이 바뀌었거나 등록에서 빠진 서버가 있습니다 — 다시 누르면 지금 것으로 봅니다' : null),
        beforeStart: markStarted,
      });
      if (r.ok && r.result?.credsync) { const n = credSyncNote(r.result.credsync); if (n) run.edgeNotes.push(n); }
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
        ok = false;
        if (mode === 'change') {
          for (const x of send) for (const a of Object.keys(x.input.plan)) await L.unmarkSent(op.id, x.t.key, a);
          db.tx(() => { for (const x of send) db.run("UPDATE op_targets SET state = 'pending', sent_at = NULL, started_at = NULL WHERE op_id = ? AND key = ?", op.id, x.t.key); });
        }
        run.edgeNotes.push(edgeRefused ? '엣지가 요청 시한이 지나 시작하지 않았습니다' : r.reason); run.unsentWhy?.set(exec, run.edgeNotes.at(-1));
      } else {
        edgeUnknown = true;
        // 엣지가 보낸 사유 문구는 싣지 않는다(정제 밖 — 고정 문구만)
        run.edgeNotes.push(edgeRefused ? '엣지가 실행 오류로 회신했습니다 — 바뀌었는지는 검증으로 확인하세요' : r.reason); run.unsentWhy?.set(exec, edgeRefused ? '엣지가 실행 오류로 회신했습니다' : r.reason);
      }
    }
  }
  const clean = sanitizeResults(mode, results, inputs.map((x) => x.t.key));
  // '다른 통로에서 이미 변경됨' 메모를 붙일 대상 — 정제한 결과로 묶음 전체를 한 번에 판정한다(로컬 · 새 엣지 · 옛 엣지 결과가 같은 길 · 인증 없음)
  const hints = mode === 'verify' ? new Map() : await twinHints(op, inputs.map((x) => ({ t: x.t, res: clean.get(x.t.key) })).filter((p) => p.res));
  const pause = createYielder();   // 검증된 값은 서버마다 등록부 파일 전체를 다시 쓴다 — 묶음 하나를 한 덩어리로 돌면 2,000대에서 0.4초씩 멈췄다(76회차 R76L-5)
  for (const x of inputs) {
    await pause();
    const why = late.get(x.t.key);
    if (why instanceof Error) continue;   // 묻지 못해 보내지 않았다 — 아래에서 던지고, 실행의 뒷정리가 대기로 되돌린다(settleRunning)
    if (why) { await skipTarget(db, op, x.t, mode, re, why, run); continue; }
    let res = clean.get(x.t.key);
    const knew = x.t.ref; if (res?.dev || (res?.mute && !opts?.auto)) heardDevice(db, op, x.t, res, mode, re, askedAt);   // 사람이 누른 것일 때만 '말하지 않았다' 로 앞의 말을 지운다 — 멈춘 까닭을 본 사람이 다시 누르게
    if (res?.skip) {   // 다른 장비라 비밀번호를 넣지 않았다(77회차 — 장비의 답 · 말하지 않는 장비면 기록) — 보내지 않은 것이다('보냄' 표시를 거둔다)
      if (mode === 'change' && exec !== 'local') { for (const a of Object.keys(x.input.plan)) await L.unmarkSent(op.id, x.t.key, a); db.run('UPDATE op_targets SET sent_at = NULL WHERE op_id = ? AND key = ?', op.id, x.t.key); }
      await skipTarget(db, op, x.t, mode, re, res.skip, run); continue;
    }
    const hold = held.get(x.t.key);
    if (hold) {
      if (res) res = { ...res, accounts: [...(Array.isArray(res.accounts) ? res.accounts : []), ...hold], state: res.state === 'changed' ? 'verify-pending' : res.state };
      else if (!send.includes(x)) res = { key: x.t.key, state: 'verify-pending', accounts: hold, ms: null };
    }
    if (!res) {
      if (!send.includes(x) || !ok) continue;                         // 보내지 않았다
      if (mode !== 'change') { run.maybe?.add(x.t.key); continue; }   // 점검 · 검증은 결과가 없으면 그대로 둔다(지어내지 않는다). 보냈는데 결과가 없다 — 재검증은 몇 번만 다시 본다
      res = { key: x.t.key, state: 'sent', reason: afterGo ? 'edge-after-go' : edgeUnknown ? 'edge-unknown' : 'internal', attempts: [], ms: null, survey: null, accounts: [], sentAccounts: [] };
    }
    try {
      if (mode === 'precheck') await applyPrecheck(op, x.t, res, x.input, { hint: hints.get(x.t.key) || '', note: await emptyNote(op, x, res, knew, cands) });
      else if (mode === 'change') await applyChange(op, x.t, x.input, res, { edge: exec !== 'local', memo: afterGo ? AFTER_GO_MEMO : '', hint: hints.get(x.t.key) || '' });
      else { const saw = await applyVerify(op, x.t, res, opts, x.input); if (saw === 'maybe') run.maybe?.add(x.t.key); if (saw === 'away' || saw === 'maybe') run.left?.set(x.t.key, null); else run.left?.delete(x.t.key); }
    } catch (e) {
      if (mode === 'verify') run.maybe?.add(x.t.key);
      console.warn(`[pwrotate] 결과 반영 실패(${mode}): ${String(e?.code || e?.message || e).slice(0, 120)}`);
      if (mode === 'change') db.run("UPDATE op_targets SET state = 'sent', reason = 'internal', done_at = ? WHERE op_id = ? AND key = ? AND state = 'running'", now(), op.id, x.t.key);
    }
  }
  for (const w of late.values()) if (w instanceof Error) throw w;   // 묶음을 만들 때 못 읽은 것과 같다(503 — 회차가 까닭을 적고 멈춘다)
  return ok && !afterGo;   // 승인 뒤 '시작 안 함' — 이 법인 엣지와의 통신이 어긋났다. 이 법인은 여기서 멈춘다(다음 묶음을 잇지 않는다)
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
  // 실행 위치는 지금 것으로 간다(그 사이 다른 엣지가 맡게 된 서버를 앞 엣지 · 중앙에서 접속하지 않는다: 같은 사설 주소에 다른 장비가 있을 수 있다) — 여기서는 나누려고 보고, 묶음마다 다시 본다
  await placeNow(db, rows);
  const cands = mode === 'verify' ? (opts.re ? [] : await openCandidates(op.id).catch(() => [])) : await openCandidates(op.id);
  const groups = new Map();
  for (const t of rows) { if (!groups.has(t.exec)) groups.set(t.exec, []); groups.get(t.exec).push(t); }
  // v3.93 점검 ①-4(재현): 한 그룹이 던지면 poolRun 이 바로 거부돼 회차는 '멈춤' 으로 닫히는데 **다른 그룹은 계속 변경했다**(그 틈에 이어 하기 · 닫기가 열렸다).
  //   그룹마다 잡아서 전체를 멈추고(run.stop), 모든 그룹이 끝난 뒤에 첫 오류를 던진다.
  let firstError = null;
  await poolRun([...groups.values()], GROUP_PARALLEL, async (list) => {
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
      await placeNow(db, chunk);
      const lock = lockServers(chunk);
      if (lock.later.length) pushAll(queue, lock.later);
      if (!lock.take.length) { await waitServers(lock.later); continue; }
      chunk = lock.take;
     try {
      if (mode === 'change') {
        // 반증 3회차(재현): 도는 중에 저장 방식이 평문으로 바뀌거나 키가 바뀌면 변경은 나가는데 원장 반영이 실패했다 — 묶음을 보내기 전에 멈춘다
        const vs = await L.vaultOk(false);
        if (!vs.ok) { run.stop = true; run.note = '비밀 저장소를 쓸 수 없어 멈췄습니다 — 자격증명 저장 방식과 암호화 키를 확인하세요(보내지 않은 서버는 대기로 남습니다)'; break; }
      }
      const parts = new Map(); for (const t of chunk) { if (!parts.has(t.exec)) parts.set(t.exec, []); parts.get(t.exec).push(t); }   // 보통은 하나 — 도는 사이 맡은 곳이 갈렸을 때만 여럿
      let ok = true; for (const [at, part] of parts) if (!run.stop && !(await runChunk(op, mode, at, part, cands, run, opts))) ok = false;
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
     } finally { lock.release(); }
    }
   } catch (e) { run.stop = true; if (!firstError) firstError = e; }
  });
  if (firstError) throw firstError;
}

/**
 * @param {{status?:string, note?:string}|null} [prev] 점검 · 검증 실행이 시작하기 전의 회차 상태 · 메모(v3.116 점검 A5 — 재현: 차단기로 멈춘 회차에서 사전 점검 · 검증을
 *   한 번 돌리면 '멈춤' 과 차단기 메모가 사라졌다). 주면, 이 실행이 스스로 멈추지 않았을 때 그 상태로 되돌리고 메모는 앞의 것을 남긴다(이 실행의 메모가 있으면 뒤에 붙인다).
 *   변경 실행은 주지 않는다 — 변경 실행이 남긴 멈춤 사유는 다음 변경 실행이 시작될 때만 지워진다.
 */
const READ_ONLY_MODES = new Set(['precheck', 'verify']);
function background(op, mode, fn, prev = null) {
  const run = { stop: false, note: '', mode, edgeNotes: [], windowSkipped: 0, startedAt: now() };
  _runs.set(op.id, run);
  noteRunStart(op.id, mode, run.startedAt);   // v3.95: 도는 동안 자동 업그레이드 · 중앙 push 가 기다린다(upgrade/manager.js restartBlockers)
  const p = (async () => {
    let note = '';
    try { await fn(run); note = run.note; }
    catch (e) { note = `실행 중 오류로 멈췄습니다 — ${String(e?.expose ? e.message : (e?.code || '내부 오류')).slice(0, 160)}`; console.warn(`[pwrotate] ${mode} 실행 오류: ${String(e?.code || e?.message || e).slice(0, 160)}`); run.failed = true; }
    finally {
      // 실행이 던졌으면 그 묶음의 대상이 '진행 중' 으로 남는다 — 재시작 복구와 같은 규칙으로 돌린다(이 시점에는 이 회차의 묶음이 하나도 돌고 있지 않다)
      if (run.failed) { try { const db = await pwDb(); db.tx(() => { settleRunning(db, op.id); }); } catch { /* 다음 재시작의 복구가 다시 본다 */ } }
      _runs.delete(op.id); noteRunEnd(op.id);
      const extra = [...new Set(run.edgeNotes)].slice(0, 3).join(' / ');
      const win = run.windowSkipped ? `허용 시간 밖 ${run.windowSkipped}대는 넣지 않았습니다` : '';
      let kept = ''; try { kept = await unsavedCount(await pwDb(), op.id); } catch { /* 저장소를 못 열면 세지 않는다 */ }   // 점검 뒤에도 센다 — 나머지 서버를 점검하는 사이 앞 단계의 대수가 사라지지 않게
      const own = [note, extra, win, kept].filter(Boolean).join(' · ');
      // 닫힌 회차의 검증 · 재검증(4차 L2 · I2): 회차의 상태 · 메모를 **쓰지 않는다** — 예전에는 여기서 '대기/멈춤' 으로 썼다가 뒤에서 되돌렸고(그 사이 화면 · 다른 요청이 열린 회차로 읽었다),
      //   멈춘 검증의 '사람이 멈췄습니다 …' 메모가 닫힌 회차에 영영 남았다. 닫힌 회차는 실행 전 그대로다(오류는 위에서 콘솔에 남겼다).
      if (!prev?.closed) {
        const stopped = (run.stop && note) || run.failed;
        // 물려받는 멈춤은 변경 실행(차단기 · 사람 · 오류)이 남긴 것 · 출처를 모르는 것(재시작 뒤)뿐이다. 점검 · 검증이 자기 오류로 멈춘 회차는 다시 돌려 성공하면 풀린다(반증 F2 — 재현: 원인을 고치고 다시 점검해도 '멈춤' 과 옛 오류 메모가 남았다).
        const selfPaused = prev?.status === 'paused' && READ_ONLY_MODES.has(_pausedBy.get(op.id));
        const oldPause = prev?.status === 'paused' && !selfPaused;   // 점검 · 검증이 그 위에서 오류로 멈춰도 멈춤의 주인은 그대로다(예전에는 다음 점검이 차단기의 멈춤까지 풀었다)
        if (stopped) { if (!oldPause) _pausedBy.set(op.id, mode); } else if (!oldPause) _pausedBy.delete(op.id);
        // 메모는 변경 실행이 남긴 것(허용 시간 밖 안내 등)만 물려받는다 — 앞 점검 · 검증이 남긴 글(cfg.readNote)은 거둔다(75회차 R75W-4 — 재현: ‘엣지가 가져가지 않았습니다’ 가, 다시 눌러 모두 통과한 뒤에도
        //   단계를 시작할 때까지 남았다). 왜 멈췄는지 모르는 회차(재시작 뒤)의 글은 두고 간다 — 까닭 없는 ‘멈춤’ 이 되지 않게.
        const cur = await opRow(op.id).catch(() => null); const read = cur?.cfg?.readNote || '';
        const base = !prev ? '' : oldPause && !_pausedBy.has(op.id) ? prev.note || '' : noteWithout(prev.note, read);
        const text = (prev ? noteWithCount(`${base} · ${own}`, kept) : own).slice(0, 600);
        const readNote = READ_ONLY_MODES.has(mode) ? noteWithout(noteWithCount(text, ''), base) : '';
        await setOp(op.id, { status: stopped || oldPause ? 'paused' : 'idle', note: text, ...(cur && readNote !== read ? { cfg: { ...cur.cfg, readNote } } : {}) }).catch(() => {});
      } else {
        // 하나만 예외 — '새 비밀번호를 포탈에 저장하지 못한 서버' 대수는 지금 수로 맞춘다(닫은 뒤의 검증이 저장에 실패하거나, 앞서 센 것이 풀렸을 때). 다른 글자 · 상태는 그대로다.
        try {
          await keepCount(op.id, kept); touchOp(await pwDb(), op.id);
        } catch { /* 메모는 덤이다 */ }
      }
    }
  })();
  p.catch(() => {});
  return p;
}

/** 회차의 고친 시각만 새로 — 대상의 메모만 바뀐 실행도 화면이 알아채고 서버별 목록을 다시 읽게(76회차 R76W-2 — 상태별 대수가 그대로라 몰랐다). */
const touchOp = (db, opId) => db.run('UPDATE ops SET updated_at = ? WHERE id = ?', now(), opId);
/** 회차 메모의 '저장하지 못한 서버' 대수만 지금 수로 맞춘다(다른 글자 · 상태는 그대로 — 바뀌었을 때만 쓴다). */
async function keepCount(opId, count) {
  const note = String((await opRow(opId)).note || ''); const next = noteWithCount(note, count).slice(0, 600);
  if (next !== note) await setOp(opId, { note: next });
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
  await ensureIdle(op);
  const db = await pwDb();
  let rows = db.all("SELECT * FROM op_targets WHERE op_id = ? AND state = 'pending' ORDER BY seq", op.id).filter((t) => all || t.pre_at == null || t.pre_state !== 'pending');
  if (keys) { const k = new Set(keys.map(String)); rows = rows.filter((t) => k.has(t.key)); }
  // 이 회차가 놓은 서버(점검이 '바뀐 서버' 로 뺐다)를 그사이 새 회차가 잡았으면 다시 넣지 않는다(77회차)
  const taken = rows.some(letGo) ? heldKeys(db, op.id) : new Set(); const n = rows.length; rows = rows.filter((t) => !(letGo(t) && taken.has(t.key)));
  if (!rows.length) throw opError(400, n ? `점검할 서버가 없습니다 — ${n}대는 다른 회차가 잡고 있습니다` : '점검할 서버가 없습니다');
  // 놓은 서버는 **지금부터** 이 회차가 다시 잡는다(위에서 본 것과 같은 자리 — 사이에 await 를 두지 않는다). 커밋 전 점검: 점검이 끝날 때까지 놓은 채로 두자, 그 사이 만든 새 회차도 그 서버를 잡아 두 회차가
  //   한 서버를 바꾸고 뒤 회차가 앞 회차의 새 값을 원장에서 덮었다 — 장비에 든 비밀번호가 어디에도 남지 않았다
  if (rows.some(letGo)) db.tx(() => { for (const t of rows.filter(letGo)) { db.run('UPDATE op_targets SET pre_state = NULL, pre_reason = NULL, pre_at = NULL WHERE op_id = ? AND key = ?', op.id, t.key); Object.assign(t, { pre_state: null, pre_reason: null, pre_at: null }); } });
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
  const wait = db.all("SELECT * FROM op_targets WHERE op_id = ? AND state = 'pending' ORDER BY seq", op.id).filter((t) => !have.has(t.key)); let rows = wait.filter((t) => t.pre_state === 'pending');
  // 다른 회차가 바꾸는 중이거나 확인이 필요한 채로 남긴 서버는 뺀다(그 값이 살아 있다 — 덮어쓰지 않는다)
  //   대기로 둔다(77회차 R77W-1 — 예전에는 이 회차에서 영영 뺐다: 그 회차를 정리한 뒤에도 돌아올 길이 없었다). 정리한 뒤 다시 만들면 들어온다
  const blocked = L.heldElsewhere(db, op.id);
  const hit = wait.filter((t) => blocked.has(t.key)); const ids = [...new Set(hit.map((t) => blocked.get(t.key)))]; const name = new Map(ids.map((id) => [id, L.opName(db, id)])); const heldBy = L.opNames(db, ids).slice(0, 3);
  if (hit.length) { db.tx(() => { for (const t of hit) if (t.pre_state === 'pending') db.run('UPDATE op_targets SET detail = ? WHERE op_id = ? AND key = ?', joinNote([skipText('change', 'moving', name.get(blocked.get(t.key))), dropSkip(t.detail)]), op.id, t.key); }); rows = rows.filter((t) => !blocked.has(t.key)); }
  if (!rows.length && !hit.length) throw opError(400, '새 값을 만들 서버가 없습니다(사전 점검을 통과한 서버가 없거나 이미 만들었습니다)');
  if (!rows.length) throw opError(400, `새 값을 만들 서버가 없습니다 — ${hit.length.toLocaleString()}대는 다른 회차(${heldBy.join(', ')}${ids.length > heldBy.length ? ` 외 ${ids.length - heldBy.length}개` : ''})가 보낸 새 비밀번호의 결과를 아직 모릅니다. 그 회차에서 검증하거나 미변경으로 정리한 뒤${hit.some((t) => t.pre_state !== 'pending') ? ' 이 회차에서 다시 점검하고' : ''} 다시 만드세요`, { code: 'held-elsewhere', held: hit.length });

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
  const doneInCampaign = new Map(db.all(`SELECT key, account, cur_ep FROM ledger WHERE campaign = ? AND phase = 'verified' AND plan IS NULL AND ${L.NOT_STALE()}`, op.campaign).map((r) => [`${r.key}\n${r.account}`, r.cur_ep]));
  const items = []; const allDone = [];
  for (const t of rows) {
    const ref = jparse(t.ref, {});
    const accts = jparse(t.accounts, []).map((a) => (a && typeof a === 'object' ? a.account : a)).filter((a) => typeof a === 'string' && a);   // 변경을 거친 대상은 [{account, state}] 꼴이다
    const ep = endpointOf(t.key, t.channel, ref);
    const todo = accts.filter((a) => !(doneInCampaign.has(`${t.key}\n${a}`) && L.verifiedAt(doneInCampaign.get(`${t.key}\n${a}`), ep)));   // 다른 접속처에서 끝난 계정은 이 서버의 것이 아니다(R72S-2)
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
  const planned = new Set(); let written = 0; const byRow = new Map(rows.map((t) => [t.key, t]));
  const saveCfg = () => setOp(op.id, { phase: op.phase === 'prechecked' ? 'planned' : op.phase, cfg: { ...op.cfg, secretFp: op.cfg.secretFp || secretFp, ...(op.cfg.method === 'single' ? { singleFps } : {}), plannedAt: now() } });
  await pause();
  try {
    for (let i = 0; i < items.length;) {
      let j = Math.min(items.length, i + PLAN_CHUNK);
      while (j < items.length && items[j].tkey === items[j - 1].tkey) j += 1;   // 서버 경계까지
      const part = items.slice(i, j);
      await L.planValues(op.id, op.campaign, part.map((it) => ({ key: it.tkey, account: it.account, value: r.values.get(it.key), name: it.label, ip: it.ip, corp: it.corp, kind: it.kind })), { by });
      for (const it of part) planned.add(it.tkey);
      // 새 값이다 — 앞 시도의 '거부' 표시를 거둔다(커밋 전 점검: 남은 표시 때문에 새로 보낸 값을 한 번도 넣어 보지 않고 '새 값으로 인증 거부' 라고 했다)
      db.tx(() => { for (const k of new Set(part.map((it) => it.tkey))) { const t = byRow.get(k); const accts = jparse(t.accounts, []); if (refusedOf(accts).size) db.run('UPDATE op_targets SET accounts = ? WHERE op_id = ? AND key = ?', JSON.stringify(accts.map((a) => (a?.state === 'check' ? a.account : a))), op.id, k); } });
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
  const op = await opRow(opId);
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
 * 단계 시작. 마지막(전체) 단계이고 2인 승인이 켜진 회차면 승인 요청만 남기고 돌아온다(needApproval).
 * @param {{by:string, corps?:string[], keys?:string[], ackAttention?:boolean, _approved?:boolean}} o
 */
export async function startWave(opId, { by = '', corps = null, keys = null, ackAttention = false } = {}) {
  const release = claim(opId);
  try { return await startWaveInner(opId, { by, corps, keys, ackAttention, _approved: false }); } finally { release(); }
}
async function startWaveInner(opId, { by = '', corps = null, keys = null, ackAttention = false, _approved = false } = {}) {
  const pv = await previewWave(opId, { corps, keys });
  const { op, wave, rows, isLast } = pv;
  await ensureIdle(op);
  if (op.phase === 'created' || op.phase === 'prechecked') throw opError(409, '새 값을 먼저 만드세요(계획)');
  { const vs = await L.vaultOk(true); if (!vs.ok) throw Object.assign(new Error(vs.reason), { code: 'PW_VAULT', status: vs.code === 'passwords-need-encryption' ? 409 : 503, vaultCode: vs.code }); }   // 반증 3회차: 회차를 만든 뒤 저장 방식 · 키가 바뀌었으면 시작하지 않는다
  if (!rows.length) throw opError(400, '이 단계에 넣을 서버가 없습니다(사전 점검 통과 · 새 값 있음 · 대기 상태인 서버가 없습니다)');
  const db = await pwDb();
  if (!pv.resume && op.wave >= 0) {
    // 단계를 법인별로 따지므로 '앞 단계' 는 지금까지 넣은 서버 전부다(끝나지 않은 것이 하나라도 있으면 넘어가지 않는다). 확인 필요는 마지막으로 시작한 단계의 것을 묻는다.
    const open = db.all('SELECT state FROM op_targets WHERE op_id = ? AND wave >= 0', op.id).filter((r) => !TERMINAL.has(r.state));
    if (open.length) { const n = open.filter((r) => r.state === 'sent').length; throw opError(409, `앞 단계가 아직 끝나지 않았습니다${n ? ` — 결과를 모르는 서버가 ${n.toLocaleString()}대 있습니다. ‘결과 모르는 서버 검증’ 을 누르거나, 서버에서 직접 확인한 뒤 ‘미변경으로…’ 로 정리하세요` : ''}`); }
    const prev = db.all('SELECT state, pre_state FROM op_targets WHERE op_id = ? AND wave = ?', op.id, op.wave);
    const att = prev.filter((r) => ATTENTION.includes(r.state)).length;
    if (att && !ackAttention) throw opError(409, `앞 단계에 확인이 필요한 서버가 ${att}대 있습니다 — 확인한 뒤 넘어가세요`, { needAck: true, attention: att });
  }
  if (isLast && !pv.resume && op.cfg.settings.twoPerson !== false && !_approved) {
    const digest = approvalDigest(op, wave, rows.map((r) => r.key));
    await setOp(op.id, { approvals: { wave, requestedBy: by, requestedAt: now(), digest, corps: corps || null, count: rows.length, ackAttention: !!ackAttention } });
    return { needApproval: true, wave, count: rows.length };
  }
  db.tx(() => { for (const t of rows) db.run('UPDATE op_targets SET wave = ?, pilot = ? WHERE op_id = ? AND key = ?', wave, wave === 0 ? 1 : 0, op.id, t.key); });
  await setOp(op.id, { status: 'running', phase: 'wave', wave, note: '', ...(isLast ? { approvals: op.approvals?.approvedBy ? op.approvals : null } : {}) });
  const live = { ...op, wave, phase: 'wave' };
  const set = op.cfg.settings;
  const done = background(live, 'change', async (run) => {
    await execute(live, 'change', rows, run);
    if (set.reverifyHours > 0) { const cur = await opRow(op.id); await setOp(op.id, { cfg: { ...cur.cfg, reverifyAt: now() + set.reverifyHours * 3_600_000, reverifiedAt: null } }); db.run('UPDATE op_targets SET rev_n = NULL WHERE op_id = ? AND rev_n IS NOT NULL', op.id); }   // 새 차례 — 답 없는 횟수도 처음부터
  });
  return { started: rows.length, wave, done };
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
  catch (e) { await setOp(op.id, { approvals: ap }).catch(() => {}); throw e; }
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
  const db = await pwDb();
  const more = re ? null : unseenChecks(db, op.id);   // '확인 필요' 지만 아직 모르는 계정이 남은 서버도 — 앞 판이 그렇게 남긴 서버도 여기로 온다
  let rows = db.all(`SELECT * FROM op_targets WHERE op_id = ? AND state IN (${re ? "'changed'" : "'sent','verify-pending','check'"}) ORDER BY seq`, op.id).filter((t) => t.state !== 'check' || more.has(t.key));
  if (keys) { const k = new Set(keys.map(String)); rows = rows.filter((t) => k.has(t.key)); }
  const gone = [];   // 재검증에서 뺀 서버 [번호, 까닭](회차를 만든 뒤 접속 주소 · 장비가 바뀌었거나 목록에서 사라졌다)
  if (re) {
    // 재검증은 원장의 현재 값으로 들어가 본다 — 다른 회차가 그 서버를 바꾸는 중(예정 값을 보냈거나 확인 필요)이면 현재 값이 이미 옛 값일 수 있다.
    //   그 서버는 건너뛴다(거부 1회 + 거짓 '확인 필요' 를 만들지 않는다 — v3.93 점검 ①). 까닭을 적고 그 회차가 끝난 뒤 본다(76회차 R76L-4 — 말없이 빼고 회차를 끝난 것으로 적었다).
    const moving = L.heldElsewhere(db, op.id);
    rows = rows.filter((t) => !(auto && op.cfg.reverifyAt && Number(t.rev_at) >= Number(op.cfg.reverifyAt)));   // 75회차 R75W-3: 이번 차례에 이미 본 서버는 다시 보지 않는다(못 본 서버만)
    // 72회차 R72S-1: 재검증은 회차가 끝난 뒤(기본 24시간)에도 돈다 — 그 사이 주소가 바뀐 서버의 **옛 주소**에는 다른 장비가 있을 수 있다(비밀번호가 나가고 거짓 '확인 필요' 가 됐다).
    //   지금 등록된 접속처가 다르면 접속하지 않고 메모를 남긴다. 실행 위치는 지금 것으로 간다(그 사이 다른 엣지가 맡게 된 서버를 앞 엣지에 시키지 않는다).
    //   73회차 R73S-3: **지금 목록에 없는 서버**(지운 등록 · 엣지로 옮겨 간 등록)에도 접속하지 않는다 — 그 주소를 지금 누가 쓰는지 포탈이 모른다(예전에는 대상 기록대로 보내, 같은 주소의 새 장비가
    //   앞 장비의 비밀번호를 받고 닫힌 회차가 '확인 필요' 가 됐다). 엣지로 옮기는 중이라 보관한 항목은 아직 포탈의 서버다. VM 은 vCenter 를 거치므로(주소로 보내지 않는다) 목록에 잠깐 없어도 예전처럼 본다.
    //   등록부 · 보관을 못 읽으면 던진다(503) — 보내지 않고 다음 주기에 다시 본다. **못 읽은 것은 없는 것이 아니다**: ESXi 호스트의 목록은 vCenter 수집에서 온다 — 포탈을 다시 켠 직후이거나 vCenter 가 끊긴 채 켜졌으면
    //   비어 있다. 자동 재검증은 하루까지 미루고(다음 주기에 다시), 사람이 누른 것은 그 까닭을 적는다('없는 서버' 로 보고 끝난 것으로 적으면 다시 돌지 않는다).
    const idx = rows.length ? await nowOf(db) : null; const why = new Map(rows.map((t) => [t.key, moving.has(t.key) ? 'moving' : whyNot(idx, t)])); const unread = [...why.values()].filter(waitsFor).length;
    rows = rows.filter((t) => !why.get(t.key));
    // 지금 볼 서버가 없고 기다리는 서버만 남았으면 자동 재검증은 미룬다 — 주소 · 장비가 바뀐 서버가 섞여 있어도 같다(76회차 R76S-2: 그런 서버가 한 대만 섞여도 '재검증할 서버가 없다' 로 끝나, 못 본 서버를 다시 보지 않았다)
    const hold = auto && unread > 0 && !rows.length && revWaits(op);
    for (const [k, x] of why) if (x && !(hold && waitsFor(x))) gone.push([k, x]);
    if (gone.length) db.tx(() => { for (const [k, x] of gone) db.run('UPDATE op_targets SET detail = ? WHERE op_id = ? AND key = ?', reverifyNote(db, op.id, k, skipText('re', x, x === 'moving' ? L.opName(db, moving.get(k)) : '')), op.id, k); touchOp(db, op.id); });
    if (hold) throw opError(503, `지금 재검증할 수 없는 서버가 ${unread}대 있어 자동 재검증을 미뤘습니다`, { code: 'reverify-waits' });
  }
  if (!rows.length) { try { await keepCount(op.id, await unsavedCount(db, op.id)); } catch { /* 메모는 덤이다 */ } }   // 74회차 R74L-3: 실행이 없어도 '저장하지 못한 서버' 대수는 지금 수로(고친 뒤 눌렀는데 볼 서버가 없으면 옛 대수가 남았다)
  if (!rows.length) throw opError(400, re ? `재검증할 서버가 없습니다${gone.length ? ` — 지금 재검증할 수 없는 ${gone.length}대는 비밀번호를 보내지 않으려고 뺐습니다(까닭은 사유 칸)` : ''}` : '검증할 서버가 없습니다');
  const closed = op.status === 'done' || op.status === 'cancelled';
  if (!closed) await setOp(op.id, { status: 'running' });
  const done = background(op, 'verify', async (run) => {
    if (re || closed) { run.left = new Map([...rows.map((t) => [t.key, '']), ...gone.filter(([, x]) => waitsFor(x)).map(([k]) => [k, null])]); run.unsentWhy = new Map(); run.maybe = new Set(); }
    let ran = false; let broke = null;
    try { await execute(op, 'verify', rows, run, { re, auto }); ran = true; }   // auto = 주기 재검증(사람이 누른 것이 아니다 — 거부된 경유 값을 다시 넣지 않는다)
    catch (e) { broke = e; throw e; }
    finally { if (re) await settleReverify(db, op, rows, run, { auto, whole: !keys, ran }); else if (closed) await settleClosed(db, op, rows, run, broke); }
  }, { status: op.status, note: op.note || '', closed });
  return { started: rows.length, moved: gone.length, done };
}

/** 닫은 회차의 검증이 끝났다 — 닫은 회차에는 회차 메모를 쓰지 않으므로, 보지 못한 서버의 까닭을 그 서버의 메모에 적는다(예전에는 꺼진 엣지 · 읽지 못한 등록부가 어디에도 남지 않았다). 결과가 정해진 만큼 남겨 둔 후보 값도 지운다. */
async function settleClosed(db, op, rows, run, broke) {
  const other = run.stop && !broke ? '사람이 멈췄습니다' : broke ? (broke.expose ? broke.message : '실행 중 오류로 멈췄습니다') : [...run.unsentWhy.values()][0] || '보내지 못했습니다';
  const text = (t) => `${SKIP_HEAD.verify} — ${String(run.maybe.has(t.key) ? '결과를 받지 못했습니다' : (!run.stop && !broke && run.unsentWhy.get(t.exec)) || other).replaceAll(' · ', '/')}`;
  db.tx(() => { for (const t of rows) if (run.left.has(t.key)) db.run('UPDATE op_targets SET detail = ? WHERE op_id = ? AND key = ?', joinNote([text(t), dropSkip(t.detail)]), op.id, t.key); });
  dropCands(db, op.id);
}

/** 자동 재검증이 못 본 서버를 아직 기다리는가 — 예정한 때부터 하루까지(그 뒤에는 까닭을 남기고 끝낸다: 꺼진 엣지 · 끊긴 vCenter 하나가 회차의 재검증을 영영 붙들지 않게). */
const revWaits = (op) => now() < (Number(op.cfg.reverifyAt) || 0) + UNREAD_HOLD_MS;
/**
 * 재검증의 끝맺음(75회차 R75W-3 — 재현: 엣지가 묶음을 가져가지 않으면 한 대도 보지 않고 '재검증했다' 로 적혔고, 다음 틱도 다시 하지 않았다. 화면 · 콘솔 어디에도 말이 없었다).
 *  · 본 서버에는 본 시각(`rev_at`)을, 못 본 서버에는 까닭을 남긴다. **못 본 서버가 있으면 끝난 것으로 적지 않는다** — 자동 재검증이 그 서버만 다시 본다(`tick` — 한 시간에 한 번 · 하루까지).
 *  · 사람이 멈춘 재검증과 하루가 지난 자동 재검증은 끝난 것으로 적는다(까닭은 남는다). 몇 대만 고른 재검증(keys)은 회차의 재검증이 아니다.
 */
async function settleReverify(db, op, rows, run, { auto, whole, ran }) {
  const again = auto && !run.stop && revWaits(op); const at = now(); const pause = createYielder(); const missed = run.left.size;
  for (let i = 0; i < rows.length; i += 200) {
    db.tx(() => {
      for (const t of rows.slice(i, i + 200)) {
        if (!run.left.has(t.key)) { db.run('UPDATE op_targets SET rev_at = ?, rev_n = NULL WHERE op_id = ? AND key = ?', at, op.id, t.key); continue; }
        const known = run.left.get(t.key);
        const sent = auto && run.maybe.has(t.key); const tries = (Number(t.rev_n) || 0) + 1; const enough = sent && tries >= REV_SENT_MAX;   // 값이 갔을 수 있는 서버를 답 없이 되풀이하지 않는다(76회차 R76S-4)
        if (sent) db.run('UPDATE op_targets SET rev_n = ?, rev_at = ? WHERE op_id = ? AND key = ?', enough ? null : tries, enough ? at : t.rev_at ?? null, op.id, t.key);
        if (enough) run.left.delete(t.key);
        if (!enough && (!ran || known === null)) continue;   // 까닭을 이미 적었다 · 실행이 던졌다(까닭은 콘솔과 회차 메모)
        const why = String(run.stop ? '사람이 멈췄습니다' : known === null ? REV_NO_ANSWER : run.unsentWhy.get(t.exec) || (run.maybe.has(t.key) ? '결과를 받지 못했습니다' : [...run.unsentWhy.values()][0] || '보내지 못했습니다')).replaceAll(' · ', '/');   // ' · ' 는 메모의 칸을 가르는 글자다
        db.run('UPDATE op_targets SET detail = ? WHERE op_id = ? AND key = ?', reverifyNote(db, op.id, t.key, `${REV_MISS}${why}${enough && !run.stop ? `(${REV_SENT_MAX}번 해 봤습니다 — 자동으로는 더 넣지 않습니다)` : again ? '(자동으로 다시 봅니다)' : ''}`), op.id, t.key);
      }
    });
    await pause();
  }
  if (!ran) return;
  const n = run.left.size; const more = again && n > 0;
  if (missed && !(more && _unreadTold.has(op.id))) { tellOnce(op.id); console.warn(`[pwrotate] 재검증하지 못한 서버 ${more ? n : missed}대${more ? ' — 자동으로 다시 봅니다' : ''}: ${[...run.unsentWhy.values()][0] || '까닭은 대상의 메모'}`.slice(0, 300)); }
  if (whole && (!n || run.stop || (auto && !again))) { const cur = await opRow(op.id); await setOp(op.id, { cfg: { ...cur.cfg, reverifiedAt: now() } }); _revTried.delete(op.id); _unreadTold.delete(op.id); }
}

/**
 * 미변경으로 끝난 서버를 다시 대기로(사람이 고른다 — 자동 재시도는 없다). 불일치였던 서버는 사전 점검부터 다시.
 * @returns {Promise<{reset:number, held:number}>} held = 고른 것 가운데 아직 다른 회차가 잡고 있어 그대로 둔 수
 */
export async function retryTargets(opId, keys = []) {
  const release = claim(opId);
  try { return await retryTargetsInner(opId, keys); } finally { release(); }
}
async function retryTargetsInner(opId, keys) {
  const op = await opRow(opId);
  await ensureIdle(op);
  const db = await pwDb();
  const k = new Set(keys.map(String)); let n = 0; let held = 0;
  db.tx(() => {
    // 다른 회차가 잡고 있어 뺀 서버도(77회차 — 그 회차가 끝나도 이 회차에서 이어 할 길이 없었다). 뺀 서버는 어느 것이든 지금 잡은 열린 회차가 없을 때만 돌린다 — 규칙은 회차를 만들 때(`ops.js createOp`)와 같다
    // 관문이 단계에서 뺀 서버(75회차 R75L-2 — 주소를 되돌려도 이 회차에서 이어 할 길이 없었다)도 받는다 — 다시 점검이 지금 접속처를 견준다
    const rows = db.all(`SELECT key, state, reason, detail, hint FROM op_targets WHERE op_id = ? AND (state IN ('unreachable','failed','mismatch') OR (state = 'excluded' AND reason IN (${BACKABLE.map((x) => `'${x}'`).join(',')})))`, op.id).filter((t) => k.has(t.key));
    const busy = rows.some((t) => t.state === 'excluded') ? heldKeys(db, op.id) : new Set();   // 열린 회차 전부의 대상을 훑는다 — 뺀 서버를 고른 때만
    for (const t of rows) {
      if (t.state === 'excluded' && busy.has(t.key)) { held += 1; continue; }
      // 다시 대기로 돌리는 서버의 '다른 통로에서 이미 변경됨' 표지 · 메모는 거둔다(다음 결과가 새로 판정한다)
      const detail = doneDetail(t.hint != null ? stripTwinHint(t.detail) : t.detail); if (t.hint != null || detail !== (t.detail || null)) db.run('UPDATE op_targets SET hint = NULL, detail = ? WHERE op_id = ? AND key = ?', detail, op.id, t.key);
      if (t.state === 'mismatch' || t.state === 'excluded') db.run("UPDATE op_targets SET state = 'pending', reason = '', wave = -1, pilot = 0, pre_state = NULL, pre_reason = NULL, pre_at = NULL, combo = NULL, done_at = NULL WHERE op_id = ? AND key = ?", op.id, t.key);
      else db.run("UPDATE op_targets SET state = 'pending', reason = '', wave = -1, pilot = 0, done_at = NULL WHERE op_id = ? AND key = ?", op.id, t.key);
      n += 1;
    }
  });
  return { reset: n, held };
}

/** 사람이 서버에서 직접 확인하고 '바뀌지 않았다' 고 정리한다 — 예정 값을 거둔다(이력에는 남는다). */
export async function resolveUnchanged(opId, key) {
  const release = claim(opId, '이 회차가 돌고 있습니다');
  try { return await resolveUnchangedInner(opId, key); } finally { release(); }
}
async function resolveUnchangedInner(opId, key) {
  const op = await opRow(opId);
  const db = await pwDb();
  const t = db.get("SELECT key, state, detail FROM op_targets WHERE op_id = ? AND key = ? AND state IN ('sent','check','verify-pending','reverted')", op.id, String(key));
  if (!t) throw opError(404, '정리할 수 있는 상태의 서버가 아닙니다');
  for (const r of await L.plannedAccounts(op.id, t.key)) await L.dropPlan(op.id, t.key, r.account, 'manual-unchanged');
  db.run("UPDATE op_targets SET state = 'failed', reason = 'manual', detail = ?, done_at = ? WHERE op_id = ? AND key = ?", doneDetail(t.detail), now(), op.id, t.key);   // 앞 검증이 남긴 ‘검증 못 함 — … 다시 검증하세요’ 는 끝난 일이다
  if (op.status === 'done' || op.status === 'cancelled') dropCands(db, op.id);
  return { ok: true };
}

/** 회차 닫기 — 쓰지 않은 예정 값을 거두고(이력에는 남는다) 후보 값을 지운다(결과를 모르는 서버에 들어갈 때 쓴 값만 남긴다 — `ops.dropCands`). '변경 보냄' · '확인 필요' 로 남은 서버의 값은 원장에 그대로 둔다. */
export async function closeOp(opId, { cancel = false } = {}) {
  const release = claim(opId, '돌고 있는 회차는 닫을 수 없습니다 — 먼저 멈추세요');   // 끝날 때까지 잡는다 — 아래에서 양보하는 동안 시작이 끼어들지 못한다
  try { return await closeOpInner(opId, { cancel }); } finally { release(); }
}
async function closeOpInner(opId, { cancel }) {
  const op = await opRow(opId);
  await recover();
  if (op.status === 'running') throw opError(409, '돌고 있는 회차는 닫을 수 없습니다 — 먼저 멈추세요');
  const db = await pwDb(); const leftNow = () => db.get("SELECT COUNT(*) AS n FROM op_targets WHERE op_id = ? AND state IN ('sent','check','verify-pending','reverted')", op.id).n;
  if (op.status === 'done' || op.status === 'cancelled') return { ok: true, already: true, cancelled: op.status === 'cancelled', attentionLeft: leftNow() };   // 다른 사람이 먼저 끝냈다 — 한 일이 아닌 것을 했다고 적지 않는다
  // 취소는 변경을 시작하기 전의 회차에만(확인 창이 그렇게 말한다) — 창을 열어 둔 사이 다른 사람이 단계를 돌렸으면 **닫은 것**으로 적는다(77회차 — 취소한 회차에는 검증 단추가 없어, 결과 모르는 서버가 남으면 손댈 수 없었다)
  const cancelled = cancel && !db.get('SELECT 1 AS x FROM op_targets WHERE op_id = ? AND sent_at IS NOT NULL LIMIT 1', op.id);
  // v3.116 점검 A3(실측 — 8,000대 × 계정 2 에서 3.2초 한 덩어리): 예정 값을 거두는 동안 시간 기준으로 양보한다. 거두다 끊겨도(재시작) 회차는 열린 채라 다시 닫으면 남은 것을 거둔다.
  const pause = createYielder();
  for (const r of db.all("SELECT key, account FROM ledger WHERE plan_op = ? AND phase = 'planned'", op.id)) { await L.dropPlan(op.id, r.key, r.account, 'closed'); await pause(); }
  dropCands(db, op.id);
  try { await keepCount(op.id, await unsavedCount(db, op.id)); } catch { /* 메모는 덤이다 */ }   // 닫기 전에 사람이 등록부를 고쳤으면 대수에서 뺀다
  await setOp(op.id, { status: cancelled ? 'cancelled' : 'done', finished_at: now(), approvals: null });
  return { ok: true, attentionLeft: leftNow(), ...(cancel ? { cancelled } : {}) };
}

/** 한 틱이 훑는 '재검증 시각이 된 회차' 후보 수의 상한(오래된 것부터 — 남은 것은 다음 틱). */
export const TICK_SCAN_MAX = 500;
const _unreadTold = new Set();   // 못 본 서버가 있다고 이미 알린 회차(다시 보는 동안은 한 번만 말한다)
const tellOnce = (id) => { if (_unreadTold.size > 1000) _unreadTold.clear(); _unreadTold.add(id); };
/** 못 본 서버를 다시 보는 간격 — 꺼진 엣지를 기다리는 동안(묶음 하나 2분) 회차가 '진행 중' 이라 사람의 다른 실행을 막는다. 회차 → 마지막으로 시작한 때. */
export const REV_RETRY_MS = 3_600_000;
const _revTried = new Map();
/** 주기 확인(index.js 가 건다) — 재검증 시각이 된 회차를 한 번 재검증한다. 돌고 있는 회차는 건드리지 않는다. */
export async function tick() {
  await recover();
  const db = await pwDb();
  // 보존 정리(시도 기록 · 원장 이력 — prune.js). 스로틀은 그쪽이 한다(기동 첫 틱에는 돌지 않는다). 실패해도 재검증 확인은 계속한다.
  try { await pruneTick({ busy: _runs.size > 0 }); } catch (e) { console.warn(`[pwrotate] 보존 정리 실패: ${String(e?.code || e?.message || e).slice(0, 120)}`); }
  try { await learnDevices(db, await nowOf(db), { busy: (id) => _runs.has(id) || _claims.has(id) }); } catch (e) { console.warn(`[pwrotate] 장비 번호 채우기 실패: ${String(e?.code || e?.message || e).slice(0, 120)}`); }   // 74회차 R74S-1
  // v3.116 점검 A2(재현): 예전에는 '최근 50건' 을 먼저 자르고 시각을 봤다 — 뒤에 만든 회차가 50건이면(법인 28 × 종류 3) 시각이 된 앞 회차가 영영 재검증되지 않았다(무음).
  //   시각 조건을 SQL 에서 먼저 건다(cfg 가 JSON 이 아닌 행은 조건이 NULL 이라 빠진다 — json_extract 가 던지지 않게 json_valid 로 감싼다). 상한은 한 틱이 훑는 후보 수일 뿐이다.
  //   멈춘 회차도 본다(반증 F2 — 재검증은 읽기 전용이고 멈춤 · 메모는 그대로 남는다. 차단기로 멈춘 회차의 '변경됨' 서버가 닫을 때까지 재검증되지 않았다).
  const due = db.all(`SELECT id, cfg FROM ops WHERE status IN ('idle','paused','done')
      AND CASE WHEN json_valid(cfg) THEN json_extract(cfg, '$.reverifyAt') END <= ?
      AND CASE WHEN json_valid(cfg) THEN json_extract(cfg, '$.reverifiedAt') END IS NULL
      ORDER BY created_at LIMIT ${TICK_SCAN_MAX}`, now());
  for (const o of due) {
    if (now() - (_revTried.get(o.id) || 0) < REV_RETRY_MS) continue;   // 조금 전에 봤다(못 본 서버가 남았다) — 뒤 회차를 막지 않는다
    const cfg = jparse(o.cfg, {});
    if (!cfg.reverifyAt || cfg.reverifiedAt || cfg.reverifyAt > now() || _runs.has(o.id) || _claims.has(o.id)) continue;
    if (_revTried.size > 1000) _revTried.clear(); _revTried.set(o.id, now());
    try { await startVerify(o.id, { re: true, auto: true }); return; }   // 틱 하나에 실제 시작은 한 회차
    catch (e) {
      _revTried.delete(o.id);
      // 재검증할 서버가 없는 회차(400)는 끝난 것으로 적고, 그 밖의 오류로 못 시작한 회차는 그대로 두고 **다음 후보로 넘어간다**(한 회차가 계속 던져도 뒤 회차를 막지 않는다)
      if (e?.status === 400) await setOp(o.id, { cfg: { ...cfg, reverifiedAt: now() } }).catch(() => {});
      else if (e?.code !== 'reverify-waits' || !_unreadTold.has(o.id)) {   // 미루는 동안(10분마다 · 하루까지)은 회차마다 한 번만 알린다
        if (e?.code === 'reverify-waits') tellOnce(o.id);
        console.warn(`[pwrotate] 재검증을 시작하지 못했습니다: ${String(e?.code || e?.status || 'error').slice(0, 60)}`);
      }
    }
  }
}

export function _resetRunnerForTest() { _runs.clear(); _claims.clear(); _pausedBy.clear(); _serverBusy.clear(); _unreadTold.clear(); _revTried.clear(); _recovered = null; }

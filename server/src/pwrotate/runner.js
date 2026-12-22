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
import { opRow, setOp, openCandidates, buildTargetInput, pickWave, stageTally, nextStageOf, approvalDigest, opError, APPROVAL_TTL_MS } from './ops.js';
import { runBatch } from './exec.js';
import { runTarget } from './engine.js';
import { sanitizeResults, credSyncNote } from './sanitize.js';
import { enqueueEdgeJob, cancelQueuedEdgeJobs } from './edgeOps.js';
import { planPasswords, ISSUE_TEXT } from './policy.js';
import { ATTENTION, TERMINAL, REASONS, BREAKER_NEUTRAL, breakerNeutral } from './classify.js';
import { inWindow, tzOfCorp } from './settings.js';
import { syncStored } from './credsync.js';
import * as L from './ledger.js';
import { pruneTick } from './prune.js';
import { poolRun } from '../util/pool.js';
import { pushAll } from '../util/pushAll.js';
import { createYielder } from '../util/timeSlice.js';
import { sameServerKey, twinIndex } from './targets.js';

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

/* ── 같은 서버의 두 통로(짝 — v3.118) ──────────────────────────────────── */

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
 * 이 회차 대상의 짝(key → { key, name }). 회차를 만들 때 굳힌 `ref.twin`(전체 대상 목록에서 판정 — 짝이 다른 회차에 있어도 안다)이 있으면 그것만 쓰고,
 * 그 칸이 없는 회차(v3.118 전에 만든 회차)는 **이 회차의 대상끼리** 같은 판정(`targets.twinIndex`)으로 찾는다. OS 회차만.
 */
function twinMapOf(db, op) {
  const out = new Map();
  if (op.kind !== 'os') return out;
  const legacy = [];
  for (const r of db.all('SELECT key, exec, corp, channel, name, ref FROM op_targets WHERE op_id = ?', op.id)) {
    const ref = jparse(r.ref, {});
    if (Object.prototype.hasOwnProperty.call(ref, 'twin')) { const tw = ref.twin; if (tw && typeof tw.key === 'string' && tw.key && tw.key !== r.key) out.set(r.key, { key: tw.key, name: String(tw.name ?? '').slice(0, 80) }); }
    else legacy.push({ key: r.key, channel: r.channel, exec: r.exec, family: ref.family, ip: ref.host, corp: r.corp, name: r.name });
  }
  for (const [k, v] of twinIndex(legacy)) out.set(k, v);
  return out;
}

/**
 * 짝이 **이 작전에서 검증한** 값을 이 대상의 실행 입력에 붙인다(값은 메모리에서만 — 엣지에는 묶음 비밀로). v3.118 3차 점검 뒤(사용자 승인 원칙):
 *   **짝 값은 사전 점검에서 맞은 후보 '뒤에', 시도 예산이 남을 때만 붙인다. 맞는(사전 점검이 확인한) 후보는 절대 덜지 않는다.
 *   불변식 — 짝이 있을 때의 결과와 거부 수는 짝이 없을 때보다 나쁘지 않다.**
 *   (3차 T1 · T2 재현: 직전 판은 짝 값 자리를 만들려고 후보를 뒤에서 덜었다 — 잘못 이어진 짝에서 사전 점검이 확인한 조합이 밀려나 그 서버가 '불일치 · 시도 상한' 으로 끝났다.)
 * `input.tries` · `input.rootTries` 는 **덜지 않는다**(이 규칙을 모르는 옛 엣지가 받는 묶음도 그대로다). 짝 값은 `input.twin` 으로 따로 가고, 엔진이 두 곳에서만 쓴다:
 *  (a) **후보 뒤**(`login` — 로그인 후보 · `check` 의 root — 승격용 su 후보) (b) **변경 전 확인**(`check` — 거부를 분명히 말하는 수단 `session.confirmStrict` 가 있을 때만).
 *  · **남은 자리**(`left`)를 함께 준다: `target` = 서버당 상한 − 창 안 거부 수 · `accounts[이름]` = 계정당 상한 − 그 계정의 창 안 거부 수. 엔진은 짝 값의 시도 · 확인을
 *    **이 실행이 실제로 만든 거부 + 1 이 그 안일 때만** 보낸다 — 자리가 없으면 넣지 않고, 그 서버는 짝 기능이 없던 때와 똑같이 돈다(3차 T4 재현: 추가 계정의 확인이 서버당 상한 밖에서 나갔다).
 *    자리가 없어 확인하지 못한 계정은 확인 없이 예전대로 바꾼다(확인 수단이 없는 통로와 같은 처리 — 짝 원장의 낡음은 `staleTwin` 이 자기 원장으로 판단한다).
 *  · **이 서버에서 그 계정으로 실제로 통한 값이 짝 값인 경우**(시도 기록의 가장 최근 맞은 지문 → 없으면 사전 점검 조합의 지문 = 짝 값의 지문 — 사전 점검이나 앞 실행이 짝 값으로 들어갔다.
 *    그 값은 후보에도 이 대상의 원장에도 없어 `pickTries` 가 조합을 찾지 못하고 추측 후보로 채운다): 그 값이 곧 확인된 후보다 — 짝 원장에서 꺼내 **유일한 후보**로 둔다
 *    (조합을 찾았을 때의 `pickTries` 와 같은 꼴 · 로그인 후보 · root su 후보 모두).
 *  · 이 대상의 원장에 이미 이 작전의 검증 값이 있는 계정은 붙이지 않는다(자기 원장이 더 새 사실이다).
 *  · 이 서버에서 **이미 거부된** (계정, 지문) · **앞서 판정 불가였던**(`unsure`) (계정, 지문)은 다시 넣지 않는다 — 그 계정은 예전대로 바뀐다(영구 정지 없음).
 *  · 지문(`fps`)은 짝이 값을 가진 계정 전부를 싣는다(값은 쓰는 계정만) — 엔진이 '옛 후보로 들어갔는데 짝은 다른 값을 갖고 있다'(짝 값 반증)를 지문으로 안다.
 * 짝이 값을 가진 계정이면 후보에 못 넣었어도 `input._twin` 은 남긴다 — 이 통로가 그 계정을 스스로 바꾸면 짝 원장이 낡는다(`staleTwin`).
 */
async function attachTwin(op, t, input, twin) {
  const vals = await L.twinValues(op.campaign, twin.key);
  if (!vals.length) return;
  const own = new Set(await L.campaignVerifiedAccounts(op.campaign, t.key));
  const use = vals.filter((v) => !own.has(v.account));
  if (!use.length) return;
  input._twin = { key: twin.key, name: twin.name };   // 결과 반영용(밖으로 내보내지 않는다)
  const ref = jparse(t.ref, {}); const set = op.cfg.settings; const acc = op.cfg.accounts;
  const st = await L.attemptState(t.key, { windowMs: set.tryWindowMin * 60_000 });
  const rej = (n, fp) => st.rejected.has(`${n}\n${fp}`); const rejBy = (n) => st.rejectsByAccount.get(n) || 0;
  const byAcct = new Map(use.map((v) => [v.account, v]));
  const suName = (a) => (ref.family === 'linux' && a === 'root' ? 'su:root' : a);
  const loginAccounts = (ref.family === 'windows' ? acc.winLogin : acc.linuxLogin) || [];
  let tries = Array.isArray(input.tries) ? input.tries : [];
  let rootTries = Array.isArray(input.rootTries) ? input.rootTries : [];
  // 이 서버에서 실제로 통한 값이 짝 값이면 그 값이 확인된 후보다 — pickTries 가 값을 찾지 못해 추측으로 채운 자리를 그 하나로 돌려놓는다
  const combo = jparse(t.combo, null);
  const seenFp = (name, fallback) => st.lastOk.get(name) || (typeof fallback === 'string' ? fallback : '');
  const cv = combo?.a && loginAccounts.includes(combo.a) ? byAcct.get(combo.a) : null;
  if (cv && seenFp(combo.a, combo.fp) === cv.fp && !rej(combo.a, cv.fp) && !tries.some((x) => x.account === combo.a && x.fp === cv.fp)) { tries = [{ account: combo.a, fp: cv.fp, value: cv.value }]; input.tries = tries; }
  const rv = ref.family === 'linux' ? byAcct.get('root') : null;
  if (rv && seenFp('su:root', combo?.rfp) === rv.fp && !rej('su:root', rv.fp) && !rootTries.some((x) => x.fp === rv.fp)) { rootTries = [{ fp: rv.fp, value: rv.value }]; input.rootTries = rootTries; }
  const held = new Set();   // 짝 값이 이미 후보로 들어간 계정(그 값으로 들어가면 엔진이 '이미 변경됨' 으로 닫는다 — 값을 실어야 한다)
  for (const x of tries) if (byAcct.get(x.account)?.fp === x.fp) held.add(x.account);
  if (rv && rootTries.some((x) => x.fp === rv.fp)) held.add('root');
  const login = loginAccounts.filter((a) => { const v = byAcct.get(a); return !!v && !tries.some((x) => x.account === a && x.fp === v.fp) && !rej(a, v.fp); });
  const check = use.filter((v) => !rej(suName(v.account), v.fp) && !st.unsure.has(`${suName(v.account)}\n${v.fp}`)).map((v) => v.account);
  const names = new Set([...login, ...check, ...held]);
  const used = use.filter((v) => names.has(v.account));
  const left = { target: Math.max(0, set.perTargetTries - st.rejectsTotal), accounts: {} };
  for (const n of new Set([...login, ...check.map(suName), ...[...held].map(suName)])) left.accounts[n] = Math.max(0, set.perAccountTries - rejBy(n));
  input.twin = { values: Object.fromEntries(used.map((v) => [v.account, v.value])), fps: Object.fromEntries(use.map((v) => [v.account, v.fp])), login, check, left };
}

/** 짝 통로가 이 서버를 다시 바꿨을 때 짝 대상 행에 남기는 계정 표지(값 없음 — 재검증이 통과하면 지운다). */
export const TWIN_STALE_MARK = 'stale';
/**
 * 이 통로가 **스스로 바꿔 검증한** 계정에 짝(같은 서버의 다른 통로)이 이 작전에서 검증한 값이 있으면, 그 짝 원장 값은 이제 서버 값이 아니다 — 낡음 표지를 남긴다
 * (v3.118 2차 재설계: 까닭 — 짝 값 거부 · 확인 수단 없음 · 앞서 판정 불가 · 옛 엣지 — 과 무관하게 **자기 원장**으로 판단한다. 엔진 · 엣지 회신의 이름 목록에 기대지 않는다).
 *  · 두 값의 지문이 같으면(단일 비밀번호 회차 — 두 통로가 같은 값을 넣었다) 낡지 않았다 — 표지를 남기지 않는다.
 *  · 표지를 남긴 계정은 **짝 대상 행**(같은 작전의 회차에서 '변경됨' 으로 닫힌 것)에도 메모 · 계정 표지(`twin: 'stale'`)를 남긴다. 상태는 '변경됨' 그대로 둔다:
 *    '확인 필요' 로 내리면 그 서버는 재검증 대상에서 빠져(재검증은 '변경됨' 만 본다) 잘못 이어진 짝의 거짓 표지를 지울 길이 없어지고, 이미 끝난 서버를 뒤에서 내리면
 *    같은 단계의 차단기가 그 수를 실패로 센다. 사람이 볼 곳은 메모 · 계정 표지 · 닫을 때의 수(`closeOp` staleLeft)다.
 * 표지는 덤이다 — 못 남겨도 본 반영은 이미 끝났다(던지지 않는다). @returns {Promise<string[]>} 표지를 남긴 계정
 */
async function staleTwin(op, t, twin, accounts) {
  const out = [];
  try {
    if (!twin?.key || !accounts.length) return out;
    const tvals = await L.twinValues(op.campaign, twin.key);
    for (const a of accounts) {
      const tv = tvals.find((x) => x.account === a);
      if (!tv) continue;
      const mine = await L.currentValue(t.key, a);
      if (!mine.ok || (await L.fingerprint(mine.value)) === tv.fp) continue;
      if (await L.markTwinStale(op.id, twin.key, a)) out.push(a);
    }
    if (!out.length) return out;
    const db = await pwDb();
    const memo = `다른 통로(${String(t.name || t.key).slice(0, 60)})가 이 서버를 다시 바꿈(${out.slice(0, 5).join(', ')}) — 이 통로의 원장 값이 서버 값이 아닐 수 있습니다 · 재검증으로 확인하세요`;
    const rows = db.all("SELECT ot.op_id AS op_id, ot.detail AS detail, ot.accounts AS accounts FROM op_targets ot JOIN ops o ON o.id = ot.op_id WHERE ot.key = ? AND o.campaign = ? AND ot.state = 'changed'", twin.key, op.campaign);
    db.tx(() => {
      for (const r of rows) {
        const list = jparse(r.accounts, []);
        const next = (Array.isArray(list) ? list : []).map((x) => { const n = typeof x === 'string' ? x : x?.account; return out.includes(n) ? { ...(typeof x === 'string' ? { account: x } : x), twin: TWIN_STALE_MARK } : x; });
        const detail = [...new Set([...(r.detail ? String(r.detail).split(' · ') : []), ...memo.split(' · ')])].join(' · ').slice(0, 300);
        db.run('UPDATE op_targets SET detail = ?, accounts = ? WHERE op_id = ? AND key = ?', detail, JSON.stringify(next), r.op_id, twin.key);
      }
    });
  } catch { /* 표지는 덤이다 */ }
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

const lightRow = (t) => { const ref = jparse(t.ref, {}); return { key: t.key, vcenterId: ref.vcenterId, family: ref.family }; };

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

async function applyPrecheck(op, t, res) {
  const db = await pwDb();
  if (res.attempts.length) await L.recordAttempts(op.id, res.attempts.map((a) => ({ key: t.key, ...a })));
  const sv = res.survey;
  const combo = sv?.login === 'ok' && sv.account && sv.fp ? { a: sv.account, fp: sv.fp, ...(sv.rootFp ? { rfp: sv.rootFp } : {}) } : (op.kind === 'esxi' && res.state === 'pending' ? { a: op.cfg.accounts.device, fp: '' } : null);
  db.tx(() => {
    db.run('UPDATE op_targets SET pre_state = ?, pre_reason = ?, pre_at = ?, login_account = ?, escalation = ?, accounts = ?, combo = ?, ms = ? WHERE op_id = ? AND key = ?',
      res.state, res.reason || '', now(), sv?.account || (op.kind === 'esxi' ? op.cfg.accounts.device : null), sv?.escalation || null,
      JSON.stringify(sv?.accounts || []), combo ? JSON.stringify(combo) : null, res.ms, op.id, t.key);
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
const TWIN_MARKS = Object.freeze(['miss', 'unknown', TWIN_STALE_MARK]);
export function mergeAccounts(prevText, res, lockedSkip = []) {
  const out = []; const at = new Map();
  const put = (name, v) => { if (typeof name !== 'string' || !name) return; if (at.has(name)) { if (v !== undefined) out[at.get(name)] = v; } else { at.set(name, out.length); out.push(v === undefined ? name : v); } };
  // 짝 값 확인의 표지(v3.118 점검 — 화면의 배지 재료 · 값 없음): 'miss' = 짝이 검증한 값이 있는데 이 통로가 스스로 바꿈(짝 원장이 낡았다) · 'unknown' = 확인하지 못해 바꾸지 않음 ·
  //   'stale' = 짝 통로가 이 서버를 다시 바꿈(이 대상의 원장이 낡았다 — `staleTwin`). 러너만 단다(정제 뒤).
  //   그 계정의 새 결과가 오면 항목째 바뀐다(표지도 그 결과의 것 — 다시 돌려 풀린 '확인 못 함' 이 남지 않는다). 결과가 없으면 앞의 표지를 그대로 둔다.
  //   뒤늦은 검증(`applyVerify`)이 표지 없는 결과로 덮는 것은 의도다: 뒤늦은 검증이 덮는 계정은 '보냄 · 확인 필요' 였던 것뿐이라 'miss'(변경됨 계정에만 단다)는 지워지지 않고,
  //   그 계정이 이제 검증됐으면 짝 원장의 낡음은 그 자리에서 다시 판단해(`staleTwin`) 표지를 새로 단다.
  const mark = (a) => (TWIN_MARKS.includes(a?.twin) ? { twin: a.twin } : {});
  const prev = jparse(prevText, []);
  for (const a of Array.isArray(prev) ? prev : []) {
    if (typeof a === 'string') put(a);
    else if (a && typeof a.account === 'string') put(a.account, { account: a.account, state: a.state, reason: a.reason, ...mark(a) });
  }
  const seen = new Set();
  for (const a of Array.isArray(res?.accounts) ? res.accounts : []) { if (typeof a?.account !== 'string') continue; seen.add(a.account); put(a.account, { account: a.account, state: a.state, reason: a.reason, ...mark(a) }); }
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

/** 저장 계정 갱신 결과 → 대상 메모 조각(값 없음). 변경 직후 · 뒤늦은 검증이 같은 문구를 쓴다. */
function syncNotes(s) {
  const notes = [];
  for (const f of s?.failed || []) notes.push(`저장 계정 갱신 실패(${f.where})`);
  for (const u of s?.updated || []) notes.push(u === 'gpu-guest-edge' ? '엣지 배포 사본 갱신 예약(gpu-guest-edge)' : `저장 계정 갱신(${u})`);
  for (const k of s?.skipped || []) notes.push(`저장 계정 갱신 안 함(${k.where} — ${k.reason})`);
  return notes;
}

async function applyChange(op, t, input, res, { edge, memo = '' }) {
  const db = await pwDb();
  if (res.attempts.length) await L.recordAttempts(op.id, res.attempts.map((a) => ({ key: t.key, ...a })));
  const planned = (await L.plannedAccounts(op.id, t.key)).map((r) => r.account);
  const fpValue = input._fpValue || new Map();
  const notes = [];
  const light = lightRow(t);
  const twinDone = []; let distrust = false; let adoptFailed = false;
  const twinName = String(input._twin?.name || input._twin?.key || '').slice(0, 60);
  const untouched = ['unreachable', 'mismatch', 'excluded'].includes(res.state) || (res.state === 'failed' && !res.accounts.length);
  if (untouched) {
    for (const a of planned) await L.unmarkSent(op.id, t.key, a);
  } else {
    const seen = new Set();
    for (const a of res.accounts) {
      seen.add(a.account);
      const oldValue = a.oldFp ? (fpValue.get(a.oldFp) ?? null) : null;
      if (a.state === 'changed' && a.reason === 'twin-changed') {
        // 다른 통로(짝)에서 이미 바뀐 값이 이 대상에서도 확인됐다 — 자기 예정 값은 버리고 짝의 값을 이 대상의 현재 값으로 적는다(이 서버에는 아무것도 보내지 않았다).
        const fp = input.twin?.fps?.[a.account];
        if (!input._twin || !fp) {
          // 짝 값을 준 적이 없는 계정에 '이미 변경됨' 이 왔다(엣지 회신) — 믿지 않는다. 예정 값을 올리지도 버리지도 않고 사람이 보게 한다.
          await L.markCheck(op.id, t.key, a.account, {});
          a.state = 'check'; a.reason = 'internal'; distrust = true;
          notes.push(`${a.account}: 보내지 않은 짝 값으로 닫힌 회신 — 서버에서 확인하세요`);
          continue;
        }
        const c = await L.adoptTwin(op.id, op.campaign, t.key, a.account, { twinKey: input._twin.key, fp });
        if (!c.ok) {
          // v3.118 점검 결함5(재현): 예전에는 메모만 남기고 대상은 '변경 · 검증됨' 으로 닫혔다 — 원장은 옛 값 · 쓰지 않은 예정 값인데 화면은 끝난 서버였고, 회차를 닫을 때 '확인 필요' 수에도 잡히지 않았다.
          //   이 서버에는 아무것도 보내지 않았다(예정 값은 '보냄' 이 아니다 — 닫을 때 거둔다). 원장에 적지 못한 계정은 '확인 필요 · 내부 오류' 로 내려 사람이 보게 한다.
          await L.unmarkSent(op.id, t.key, a.account);
          a.state = 'check'; a.reason = 'internal'; adoptFailed = true;
          notes.push(`${a.account}: 원장 반영 실패(다른 통로의 값이 그 사이 달라짐 — 그 통로의 원장을 확인하세요)`);
          continue;
        }
        twinDone.push(a.account);
        if (op.cfg.settings.credSync !== false) {
          const nv = await L.currentValue(t.key, a.account);
          if (nv.ok) pushAll(notes, syncNotes(await syncStored(light, a.account, nv.value, { opId: op.id })));
        }
      } else if (a.state === 'changed') {
        const c = await L.commitVerified(op.id, op.campaign, t.key, a.account, { oldValue });
        if (!c.ok) { notes.push(`${a.account}: 원장 반영 실패`); continue; }
        if (c.prevIssue) notes.push(`${a.account}: ${L.OLD_ISSUE_TEXT[c.prevIssue]}${c.prevIssue === 'seal-failed' && c.hasPrevious ? ' — 원장의 직전 현재 값이 이전 값으로 남았습니다' : ''}`);
        if (op.cfg.settings.credSync !== false) {
          const nv = await L.currentValue(t.key, a.account);
          if (nv.ok) pushAll(notes, syncNotes(await syncStored(light, a.account, nv.value, { opId: op.id })));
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
  // 짝(다른 통로) 메모(값 없음 — 사용자 결정 "변경되었으면 이미 변경 되었다고 메모에"): 이미 바뀌어 다시 바꾸지 않은 계정 · 짝이 검증한 값이 있는데 이 통로가 스스로 바꾼 계정
  if (twinDone.length) notes.unshift(`다른 통로(${twinName})에서 이미 변경됨(${twinDone.slice(0, 5).join(', ')})`);
  if (input._twin && !untouched) {
    // 이 통로가 **스스로 바꿔 검증한** 계정 가운데 짝이 검증한 값이 있던 것 — 짝 원장의 낡음 표지는 자기 원장으로 판단한다(`staleTwin` · 엣지 회신의 이름 목록을 믿지 않는다).
    const selfChanged = res.accounts.filter((r) => r.state === 'changed' && r.reason !== 'twin-changed').map((r) => r.account);
    const stale = await staleTwin(op, t, input._twin, selfChanged);
    const rejected = stale.filter((a) => (res.twinMiss || []).includes(a));
    const unchecked = stale.filter((a) => !rejected.includes(a));
    if (rejected.length) notes.push(`다른 통로(${twinName})의 값이 맞지 않아 이 통로에서 바꿈(${rejected.slice(0, 5).join(', ')}) — 그 통로의 원장 값을 확인하세요`);
    if (unchecked.length) notes.push(`다른 통로(${twinName})의 값을 확인하지 않고 이 통로에서 바꿈(${unchecked.slice(0, 5).join(', ')}) — 그 통로의 원장 값을 확인하세요`);
    for (const r of res.accounts) if (stale.includes(r.account)) r.twin = 'miss';   // 대상 행의 계정 목록에 남긴다(화면이 메모 문구를 파싱하지 않게)
  }
  // 짝 값을 확인하지 못해(판정 불가) 바꾸지 않은 계정 — 미변경이어도 남긴다(왜 멈췄는지 사람이 알게). 다음 실행은 그 확인을 빼고 예전대로 바꾼다(시도 기록의 unsure — attachTwin).
  if (input._twin) {
    const unsure = (res.twinUnsure || []).filter((a) => planned.includes(a) && !res.accounts.some((r) => r.account === a && r.state !== 'pending'));
    if (unsure.length) notes.push(`다른 통로(${twinName})의 값을 확인하지 못해 바꾸지 않음(${unsure.slice(0, 5).join(', ')}) — 다시 대기로 돌리면 그 확인을 건너뛰고 이 통로에서 바꿉니다`);
    for (const r of res.accounts) if (unsure.includes(r.account)) r.twin = 'unknown';   // 손댄 계정이 하나도 없으면 계정 결과가 없다 — 그때는 대상의 사유(twin-unknown)가 말한다
  }
  if (memo) notes.unshift(memo);
  if ((distrust || adoptFailed) && res.state === 'changed') { res.state = 'check'; res.reason = 'internal'; }
  db.run('UPDATE op_targets SET state = ?, reason = ?, detail = ?, accounts = ?, done_at = ?, ms = ? WHERE op_id = ? AND key = ?',
    res.state, res.reason || '', notes.join(' · ').slice(0, 300), JSON.stringify(mergeAccounts(t.accounts, res, lockedSkip)), now(), res.ms, op.id, t.key);
  if (res.survey) await saveSurvey(db, op, t, res.survey, res.state, res.reason);
}

async function applyVerify(op, t, res, { re = false } = {}, input = null) {
  const db = await pwDb();
  // v3.93 점검 ③-1: 검증의 인증 결과(통과 · 거부)도 시도 기록에 남긴다 — 예전에는 검증의 거부가 시도 예산 밖이었다(계정 잠금 산수에 안 잡혔다)
  //   v3.118 2차 S4: **경유(로그인) 계정의 열기 결과**도 남긴다 — 예전에는 경유의 거부가 어디에도 남지 않아, 틀린 경유 값이 검증할 때마다 다시 나갔다(`verifyInput` 이 이 기록을 본다).
  //   경유 계정이 곧 검증 대상이면 엔진이 열기 한 번을 그 계정의 판정으로 쓴다(인증 1회) — 기록도 한 줄이다.
  //   v3.118 3차 T7(재현): **재검증**의 인증 거부는 시도 기록에 남지 않았다 — 낡음 표지 안내('재검증으로 확인하세요')를 따라 누른 재검증의 거부가 잠금 산수 밖이었다.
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
    if (res.state === 'check') db.run("UPDATE op_targets SET state = 'check', reason = 'verify-reject', detail = ? WHERE op_id = ? AND key = ? AND state = 'changed'", '재검증에서 원장 값이 거부됨 — 변경 뒤 값이 다시 바뀌었을 수 있습니다', op.id, t.key);
    else if (res.state === 'changed') db.run('UPDATE op_targets SET detail = ? WHERE op_id = ? AND key = ?', `재검증 통과 ${new Date().toISOString().slice(0, 16)}Z`, op.id, t.key);
    // 거부된 계정은 원장에 '재검증 거부' 표지를 남긴다 — 같은 작전의 다음 회차가 이 서버를 끝난 서버로 건너뛰지 않게(반증 v3.94-7). 통과한 계정은 표지를 지운다.
    for (const a of Array.isArray(res.accounts) ? res.accounts : []) {
      if (typeof a?.account !== 'string') continue;
      if (a.state === 'check' && res.state === 'check') await L.markStale(op.id, t.key, a.account);
      else if (a.state === 'changed') await L.clearStale(t.key, a.account);
    }
    // 시도 기록은 표지 뒤에 남긴다 — 낡음 표지의 이력 사건이 '재검증 거부' 로 남게(먼저 적으면 `recordAttempts` 가 '현재 값 거부' 로 표지를 만든다)
    if (att.length) await L.recordAttempts(op.id, att);
    // 재검증을 통과한 계정의 '짝 통로가 다시 바꿈' 표지(`staleTwin` 이 단 것)는 끝났다 — 원장 값이 서버 값임이 방금 확인됐다(잘못 이어진 짝의 거짓 표지가 여기서 지워진다)
    const passed = new Set((Array.isArray(res.accounts) ? res.accounts : []).filter((a) => a?.state === 'changed' && typeof a.account === 'string').map((a) => a.account));
    const list = jparse(t.accounts, []);
    if (passed.size && Array.isArray(list) && list.some((x) => x && typeof x === 'object' && x.twin === TWIN_STALE_MARK && passed.has(x.account))) {
      db.run('UPDATE op_targets SET accounts = ? WHERE op_id = ? AND key = ?', JSON.stringify(list.map((x) => { if (!x || typeof x !== 'object' || x.twin !== TWIN_STALE_MARK || !passed.has(x.account)) return x; const y = { ...x }; delete y.twin; return y; })), op.id, t.key);
    }
    return;
  }
  const light = lightRow(t);
  // 뒤늦은 검증에서도 저장 계정 갱신의 결과(갱신 · 실패 · 건너뜀)를 대상 메모에 남긴다(v3.116 점검 B8 — 예전에는 반환값을 버려 실패가 어디에도 보이지 않았다)
  const notes = []; const committed = [];
  for (const a of res.accounts) {
    if (a.state === 'changed') {
      const c = await L.commitVerified(op.id, op.campaign, t.key, a.account, {});
      if (c.ok) committed.push(a.account);
      if (c.ok && op.cfg.settings.credSync !== false) { const nv = await L.currentValue(t.key, a.account); if (nv.ok) pushAll(notes, syncNotes(await syncStored(light, a.account, nv.value, { opId: op.id }))); }
    } else if (a.state === 'check') await L.markCheck(op.id, t.key, a.account, {});
  }
  // 뒤늦게 검증된 계정도 이 통로가 스스로 바꾼 것이다 — 짝이 검증한 값이 있었으면 그 원장은 낡았다(변경 직후 검증과 같은 판단 · `staleTwin`)
  const staleNow = input?._twin && committed.length ? await staleTwin(op, t, input._twin, committed) : [];
  if (staleNow.length) notes.push(`다른 통로(${String(input._twin.name || input._twin.key).slice(0, 60)})의 값을 확인하지 않고 이 통로에서 바꿈(${staleNow.slice(0, 5).join(', ')}) — 그 통로의 원장 값을 확인하세요`);
  if (notes.length) {
    const cur = db.get('SELECT detail FROM op_targets WHERE op_id = ? AND key = ?', op.id, t.key)?.detail || '';
    db.run('UPDATE op_targets SET detail = ? WHERE op_id = ? AND key = ?', [...new Set([...(cur ? cur.split(' · ') : []), ...notes])].join(' · ').slice(0, 300), op.id, t.key);
  }
  // 대상의 계정 목록에도 검증 결과를 합친다(이름은 지우지 않는다 — mergeAccounts)
  if (res.accounts.length) db.run('UPDATE op_targets SET accounts = ? WHERE op_id = ? AND key = ?', JSON.stringify(mergeAccounts(t.accounts, { accounts: res.accounts.map((a) => ({ account: a.account, state: a.state, reason: a.state === 'check' ? 'verify-reject' : '', ...(staleNow.includes(a.account) ? { twin: 'miss' } : {}) })) })), op.id, t.key);
  const left = await L.plannedAccounts(op.id, t.key);
  const live = left.filter((r) => r.phase === 'sent' || r.phase === 'check');   // 보낸 계정 가운데 아직 확정되지 않은 것
  // 보낸 계정이 전부 확인됐는데 보내지 않은 계정(예정)이 남았으면 '일부만 바뀜' 이다 — 변경됨도 결과 모름도 아니다. 다시 대기로 돌리면 끝난 계정은 건너뛰고 남은 계정만 바꾼다(D5).
  const state = !left.length ? 'changed' : !live.length ? 'failed' : live.some((r) => r.phase === 'check') && res.accounts.some((a) => a.state === 'check') ? 'check' : null;
  if (state) db.run('UPDATE op_targets SET state = ?, reason = ?, done_at = ? WHERE op_id = ? AND key = ?', state, state === 'check' ? 'verify-reject' : state === 'failed' ? 'partial-left' : '', now(), op.id, t.key);
  // 3차 T3: 경유 값이 거부된 적이 있어 **인증을 보내지 않고** 남은 서버 — 왜 기다리는지 대상 행에 사유 코드와 고정 문구를 남긴다(예전에는 아무 표시 없이 '검증 대기' 였다).
  //   그 사정이 풀린 검증(경유를 넣었거나 상태가 확정됨)에서는 사유 · 메모를 거둔다. 상태는 건드리지 않는다.
  const waiting = input?.viaRejected === true && (Array.isArray(res.accounts) ? res.accounts : []).some((a) => a?.state === 'verify-pending');
  const row = db.get('SELECT state, reason, detail FROM op_targets WHERE op_id = ? AND key = ?', op.id, t.key);
  if (row && waiting && !state && (row.state === 'sent' || row.state === 'verify-pending')) {
    db.run('UPDATE op_targets SET reason = ?, detail = ? WHERE op_id = ? AND key = ?', VIA_REJECTED_REASON, [...new Set([...(row.detail ? String(row.detail).split(' · ') : []), ...VIA_REJECTED_MEMO.split(' · ')])].join(' · ').slice(0, 300), op.id, t.key);
  } else if (row && !waiting && (row.reason === VIA_REJECTED_REASON || String(row.detail || '').includes(VIA_REJECTED_MEMO.split(' · ')[0]))) {
    const parts = new Set(VIA_REJECTED_MEMO.split(' · '));
    db.run('UPDATE op_targets SET reason = ?, detail = ? WHERE op_id = ? AND key = ?', row.reason === VIA_REJECTED_REASON ? '' : row.reason, String(row.detail || '').split(' · ').filter((x) => !parts.has(x)).join(' · '), op.id, t.key);
  }
}

/* ── 묶음 실행 ──────────────────────────────────────────────────────────── */

/**
 * 검증 입력. v3.93 점검 ③-1(재현): 예전에는 원장 단계를 보지 않고 예정 값을 먼저 썼다 — 아직 **보내지 않은** 로그인 계정의 예정 값으로 접속해
 * 거부가 두 번 나가고(시도 기록 밖), 실제로 바뀐 계정은 확인되지 못한 채 서버가 '확인 필요' 가 됐다.
 *  · 검증하는 계정 = 이 회차가 **보낸** 계정만(원장 단계 sent · check). 예정 값을 열지 못하면 그 계정은 건너뛴다(옛 값으로 대신 확인하지 않는다 — 옛 값 로그인 성공이 '검증됨' 이 되면 안 된다).
 *  · 경유(로그인) 계정의 값 = 그 계정을 보냈으면 예정 값, 아니면 원장의 현재 값, 그것도 없으면 사전 점검에서 맞은 후보(combo — 짝 값은 그 지문과 같을 때만).
 *  · 경유 값의 지문(`_viaFp`)을 함께 둔다 — 경유 열기의 맞음 · 거부를 시도 기록에 남긴다(`applyVerify`).
 */
async function verifyInput(op, t, { re = false, auto = false } = {}, cands = [], twin = null) {
  const ref = jparse(t.ref, {});
  const base = { key: t.key, channel: t.channel, family: ref.family, host: ref.host, port: ref.port, vcenterId: ref.vcenterId, moref: ref.moref, esxHost: ref.esxHost };
  const login = t.login_account || '';
  // 관리자를 거쳐 바꾸는 통로(ESXi — vCenter 의 계정 관리자): 통로 '열기' 는 그 계정의 인증이 아니다(vCenter 에 호스트가 연결돼 있는지만 본다).
  //   직접 확인(direct)으로 두면 검증이 로그인 없이 '변경됨' 을 확정했다(v3.116 점검 C1 — 재현). 그 계정으로 호스트에 직접 로그인하는 길(validate)로만 확인한다.
  const viaManager = op.kind === 'esxi' || t.channel === 'esxi';
  const verify = []; const fps = {};
  const cur = async (a) => { const c = await L.currentValue(t.key, a); return c.ok ? c.value : null; };
  const live = re ? new Set() : new Set((await L.plannedAccounts(op.id, t.key)).filter((r) => r.phase === 'sent' || r.phase === 'check').map((r) => r.account));
  const valueOf = async (a) => { if (re) return cur(a); const p = await L.plannedValue(op.id, t.key, a); return p.ok ? p.value : null; };
  const accounts = re ? reverifyAccounts(t.accounts) : [...live];
  for (const a of accounts) { const v = await valueOf(a); if (v) { verify.push({ account: a, value: v, direct: !viaManager && (a === login || ref.family === 'device' && op.kind === 'idrac') }); fps[a] = await L.fingerprint(v); } }
  // 경유(로그인) 값 고르기 — v3.118 3차 T3(재현: 로그인 계정의 원장 현재 값이 이 서버에서 이미 거부됐는데도 그 값만 경유로 골라, 인증 없이 '검증 대기' 에 영영 갇혔다).
  //  · 순서: 이 회차가 그 계정을 보냈으면 예정 값. 아니면 원장의 현재 값 — 단 그 값이 **거부된 적이 있거나 낡음 표지**가 있으면 뒤로 미루고,
  //    **이 서버에서 그 계정으로 실제로 통한 값**(시도 기록의 가장 최근 맞은 지문 `lastOk` → 사전 점검의 조합 지문)을 먼저 쓴다. 지문의 값은 후보에서 먼저, 없을 때만 짝이 이 작전에서
  //    검증한 값에서 찾는다(지문이 같지 않으면 짝 값을 쓰지 않는다 — 2차 R-A). 원장 값이 없을 때도 같은 순서다.
  //  · 막힌 조합은 넣지 않는다: 사람이 누른 검증은 **시도 창 안에서** 거부된 (계정, 지문), 주기 재검증(자동)은 **한 번이라도** 거부된 (계정, 지문) — 자동으로는 다시 넣지 않는다.
  //    고를 값이 막힌 것뿐이면 경유 없이 간다(`viaRejected` — 경유가 필요한 계정은 인증 없이 '검증 대기'. 대상 행에 사유 `via-rejected` 와 고정 메모를 남긴다 · `applyVerify`).
  //    시도 창이 지난 뒤 사람이 검증을 누르면 그 값을 한 번 다시 넣는다(영영 갇히지 않는다 — 거부되면 다시 기록되고 다음 창까지 막힌다).
  let viaValue = null; let viaFp = ''; let viaRejected = false; let st = null;
  if (login) {
    st = await L.attemptState(t.key, { windowMs: op.cfg.settings.tryWindowMin * 60_000 });
    const order = [];   // 넣어 볼 순서대로 { value, fp }
    const add = async (value) => { if (!value) return; const fp = await L.fingerprint(value); if (!order.some((x) => x.fp === fp)) order.push({ value, fp }); };
    if (!re && live.has(login)) await add(await valueOf(login));
    else {
      const c = await cur(login);
      const cfp = c ? await L.fingerprint(c) : '';
      const demoted = !!c && (st.rejected.has(`${login}\n${cfp}`) || await L.isStale(t.key, login));
      if (c && !demoted) await add(c);
      else {
        const combo = jparse(t.combo, null);
        const comboFp = combo?.a === login && typeof combo.fp === 'string' ? combo.fp : '';
        let tvals = null;
        for (const seenFp of [st.lastOk.get(login), comboFp]) {
          if (!seenFp || seenFp === cfp) continue;
          let v = cands.find((x) => x.fp === seenFp)?.value || null;
          if (!v && twin?.key) { tvals = tvals || await L.twinValues(op.campaign, twin.key); v = tvals.find((x) => x.account === login && x.fp === seenFp)?.value || null; }
          await add(v);
        }
        await add(c);   // 미뤄 둔 원장 값(맞았던 값을 찾지 못했을 때의 마지막 후보)
      }
    }
    const blocked = (fp) => (auto ? st.rejected : st.rejectedRecent).has(`${login}\n${fp}`);
    const pick = order.find((x) => !blocked(x.fp));
    if (pick) { viaValue = pick.value; viaFp = pick.fp; } else if (order.length) viaRejected = true;
  }
  return { ...base, verify, via: login && viaValue ? { account: login, value: viaValue } : null, ...(viaRejected ? { viaRejected: true } : {}), _fps: fps, _viaFp: viaFp, _rejected: st?.rejected || null, _twin: twin?.key ? { key: twin.key, name: twin.name } : null };
}

/**
 * 경유(로그인) 값이 이 서버에서 거부된 적이 있어 인증 없이 검증 대기로 남긴 대상의 사유 코드 · 메모(고정 문구 — `classify.REASONS` 에 등재한 그 글 · 화면은 서버 문구를 그대로 보인다).
 * 주기 · 상한 숫자를 문구에 박지 않는다('시도 창이 지난 뒤').
 */
export const VIA_REJECTED_REASON = 'via-rejected';
export const VIA_REJECTED_MEMO = REASONS[VIA_REJECTED_REASON];

/** 승인 뒤 '시작 안 함' 회신을 받은 대상의 메모(고정 문구 — 엣지가 보낸 문구는 싣지 않는다). */
export const AFTER_GO_MEMO = '엣지가 시작 승인 뒤 시작 안 함을 알림 — 다음 변경 전에 검증';

async function runChunk(op, mode, exec, chunk, cands, run, opts) {
  const db = await pwDb();
  const set = op.cfg.settings;
  const inputs = [];
  for (const t of chunk) {
    if (mode === 'verify') { inputs.push({ t, input: await verifyInput(op, t, opts, cands, run.twins?.get(t.key) || null) }); continue; }
    const input = await buildTargetInput(op, t, cands);
    // 같은 서버의 다른 통로(짝)가 이 작전에서 검증한 값이 있으면 먼저 확인하게 붙인다(사전 점검 · 변경 — 옛 후보로 거부를 쌓지 않는다)
    const twin = run.twins?.get(t.key);
    if (twin) await attachTwin(op, t, input, twin);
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
  const direct = inputs.filter((x) => mode !== 'verify' && !x.input.tries?.length && !x.input.twin?.login?.length);
  const send = inputs.filter((x) => !direct.includes(x) && (mode !== 'verify' || x.input.verify.length));
  const results = [];
  for (const x of direct) results.push(await runTarget({}, x.input, mode));
  // 검증할 '보낸 계정' 이 없는 서버(부분 변경 서버를 다시 돌리다 남은 계정을 보내기 전에 죽은 경우 등 — 반증 v3.93): 접속하지 않고 원장으로 판정한다.
  //   예전에는 건너뛰기만 해 '변경 보냄' 으로 사람이 정리할 때까지 남았다. 예정이 없으면 변경됨, 보내지 않은 예정만 남았으면 일부만 바뀜(partial-left).
  if (mode === 'verify' && !opts?.re) for (const x of inputs) if (!x.input.verify.length) await applyVerify(op, x.t, { accounts: [] }, opts, x.input);
  if (mode === 'change' && send.length) db.tx(() => { for (const x of send) db.run("UPDATE op_targets SET state = 'running', started_at = ? WHERE op_id = ? AND key = ?", now(), op.id, x.t.key); });

  let edgeUnknown = false; let ok = true; let afterGo = false;
  if (send.length) {
    if (exec === 'local') {
      const r = await runBatch({ mode, targets: send.map((x) => x.input) }, { concurrency: set.concurrency, onSent: async (key, account) => { await L.markSent(op.id, key, account); db.run('UPDATE op_targets SET sent_at = ? WHERE op_id = ? AND key = ?', now(), op.id, key); } });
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
      const pub = send.map(({ input }) => ({ key: input.key, channel: input.channel, family: input.family, host: input.host, port: input.port, vcenterId: input.vcenterId, moref: input.moref, esxHost: input.esxHost, want: input.want, opts: input.opts, budgetHit: input.budgetHit, done: input.done, ...(input.viaRejected ? { viaRejected: true } : {}) }));
      const secret = { targets: Object.fromEntries(send.map(({ input }) => [input.key, { tries: input.tries, rootTries: input.rootTries, plan: input.plan, verify: input.verify, via: input.via, ...(input.twin ? { twin: input.twin } : {}) }])) };
      // 엣지가 자기 등록부로 수집하는 법인: 검증된 서버의 저장 값은 엣지가 그 묶음이 이미 받은 값으로 갱신한다(새 값을 따로 내려보내지 않는다 — B13)
      const r = await enqueueEdgeJob(agent, mode, { targets: pub, credSync: set.credSync !== false }, secret, {
        concurrency: set.concurrency, tag: op.id,
        // 줄 서 있다가 나가는 묶음: 인출 직전에 멈춤 · 허용 시간 창을 다시 본다(넣을 때의 판정으로 최대 15분 뒤에 나가지 않게)
        guard: () => (run.stop ? '회차를 멈췄습니다' : (mode === 'change' && send.some((x) => !inWindow(set.window, tzOfCorp(set.window, x.t.corp)))) ? '변경 허용 시간이 지났습니다' : null),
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
        run.edgeNotes.push(edgeRefused ? '엣지가 요청 시한이 지나 시작하지 않았습니다' : r.reason);
      } else {
        edgeUnknown = true;
        // 엣지가 보낸 사유 문구는 싣지 않는다(정제 밖 — 고정 문구만)
        run.edgeNotes.push(edgeRefused ? '엣지가 실행 오류로 회신했습니다 — 바뀌었는지는 검증으로 확인하세요' : r.reason);
      }
    }
  }
  const clean = sanitizeResults(mode, results, inputs.map((x) => x.t.key));
  for (const x of inputs) {
    let res = clean.get(x.t.key);
    if (!res) {
      if (!send.includes(x) || !ok) continue;                         // 보내지 않았다
      if (mode !== 'change') continue;                                // 점검 · 검증은 결과가 없으면 그대로 둔다(지어내지 않는다)
      res = { key: x.t.key, state: 'sent', reason: afterGo ? 'edge-after-go' : edgeUnknown ? 'edge-unknown' : 'internal', attempts: [], ms: null, survey: null, accounts: [], sentAccounts: [] };
    }
    try {
      if (mode === 'precheck') await applyPrecheck(op, x.t, res);
      else if (mode === 'change') await applyChange(op, x.t, x.input, res, { edge: exec !== 'local', memo: afterGo ? AFTER_GO_MEMO : '' });
      else await applyVerify(op, x.t, res, opts, x.input);
    } catch (e) {
      console.warn(`[pwrotate] 결과 반영 실패(${mode}): ${String(e?.code || e?.message || e).slice(0, 120)}`);
      if (mode === 'change') db.run("UPDATE op_targets SET state = 'sent', reason = 'internal', done_at = ? WHERE op_id = ? AND key = ? AND state = 'running'", now(), op.id, x.t.key);
    }
  }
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
  const groups = db.all('SELECT state, reason, COUNT(*) AS n FROM op_targets WHERE op_id = ? AND wave = ? AND done_at IS NOT NULL AND done_at >= ? GROUP BY state, reason', opId, wave, since);
  // 3차 T5: '짝 값을 확인하지 못해 바꾸지 않음'(failed · twin-unknown)은 연속 실패 줄에 넣지 않는다(늘리지도 끊지도 않는다 — `classify.breakerNeutral`)
  const tail = db.all(`SELECT state, reason FROM op_targets WHERE op_id = ? AND wave = ? AND done_at IS NOT NULL AND done_at >= ? AND state NOT IN ${NOT_COUNTED} AND NOT (state = ? AND COALESCE(reason, '') = ?) ORDER BY done_at DESC LIMIT ?`,
    opId, wave, since, BREAKER_NEUTRAL.state, BREAKER_NEUTRAL.reason, Math.max(1, Math.floor(Number(consecutive) || 3)) + BREAKER_TAIL_EXTRA);
  return { groups, tail };
}

/**
 * 차단기 판정(집계 입력 · 순수) — `classify.breakerVerdict` 와 **같은 판정**이다(같은 입력에서 같은 결과 — 시험 `pwrotateLeft3940a` 가 무작위 입력으로 대조한다).
 * 기준을 바꿀 때는 두 곳을 함께 바꿀 것. 다른 점은 하나: 연속 실패 대수(n)는 tail 길이에서 멈춘다.
 * @param {{groups:Array<{state:string, reason?:string|null, n:number}>, tail:Array<{state:string}>}} agg tail 은 최신 → 오래된 순
 */
export function breakerVerdictAgg({ groups = [], tail = [] } = {}, { consecutive = 3, sameReason = 5, minSample = 10, failPct = 30 } = {}) {
  const bad = (st) => st === 'check' || st === 'reverted' || st === 'failed' || st === 'mismatch';
  const skip = (st) => st === 'unreachable' || st === 'excluded' || st === 'skipped';
  let run = 0;
  for (const r of tail) { if (skip(r.state) || breakerNeutral(r)) continue; if (!bad(r.state)) break; run += 1; }
  if (run >= consecutive) return { trip: true, why: 'consecutive', n: run };
  let total = 0; let counted = 0; let fails = 0; let unreach = 0; const byReason = new Map();
  for (const g of groups) {
    const n = Number(g.n) || 0; total += n;
    if (g.state === 'unreachable') unreach += n;
    if (skip(g.state) || breakerNeutral(g)) continue;   // 닿지 못함 · 제외 · 건너뜀 · 짝 값 확인 판정 불가 — 실패로도 성공으로도 세지 않는다(전체 대수에는 들어간다)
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
  if (mode !== 'verify' || !opts.re) run.twins = twinMapOf(db, op);   // 검증도 짝을 안다(사전 점검이 짝 값으로 들어간 서버의 경유 값 · 뒤늦게 검증된 계정의 짝 원장 낡음 표지). 재검증은 원장의 현재 값만 쓴다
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
     try {
      if (mode === 'change') {
        // 반증 3회차(재현): 도는 중에 저장 방식이 평문으로 바뀌거나 키가 바뀌면 변경은 나가는데 원장 반영이 실패했다 — 묶음을 보내기 전에 멈춘다
        const vs = await L.vaultOk(false);
        if (!vs.ok) { run.stop = true; run.note = '비밀 저장소를 쓸 수 없어 멈췄습니다 — 자격증명 저장 방식과 암호화 키를 확인하세요(보내지 않은 서버는 대기로 남습니다)'; break; }
      }
      const ok = await runChunk(op, mode, exec, chunk, cands, run, opts);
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
      const own = [note, extra, win].filter(Boolean).join(' · ');
      const stopped = (run.stop && note) || run.failed;
      // 물려받는 멈춤은 변경 실행(차단기 · 사람 · 오류)이 남긴 것 · 출처를 모르는 것(재시작 뒤)뿐이다. 점검 · 검증이 자기 오류로 멈춘 회차는 다시 돌려 성공하면 풀린다(반증 F2 — 재현: 원인을 고치고 다시 점검해도 '멈춤' 과 옛 오류 메모가 남았다).
      const selfPaused = prev?.status === 'paused' && READ_ONLY_MODES.has(_pausedBy.get(op.id));
      const inherit = !!prev && !selfPaused;                // 메모는 멈춘 적 없는 회차의 것(허용 시간 밖 안내 등)도 남긴다
      const keepPaused = !stopped && inherit && prev.status === 'paused';
      if (stopped) _pausedBy.set(op.id, mode); else if (!keepPaused) _pausedBy.delete(op.id);
      const text = (inherit ? [...new Set(`${prev.note || ''} · ${own}`.split(' · ').filter(Boolean))].join(' · ') : own).slice(0, 600);
      await setOp(op.id, { status: stopped || keepPaused ? 'paused' : 'idle', note: text }).catch(() => {});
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
  await ensureIdle(op);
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
  //   짝의 값을 현재 값으로 적은 대상(다른 통로에서 이미 변경됨)도 같은 규칙이다 — 그 값이 그 서버의 현재 값이다.
  const cmp = await L.sameAsCurrent(op.id, items.map((it) => ({ key: it.tkey, account: it.account, value: r.values.get(it.key) })), { pause });
  if (cmp.same.length) {
    const byId = new Map(items.map((i) => [i.key, i]));
    return { ok: false, errors: [], failures: cmp.same.slice(0, 200).map((f) => { const i = byId.get(`${f.key}\n${f.account}`); return { key: f.key, name: i?.name || '', account: f.account, corp: i?.corp || '', issues: [ISSUE_TEXT['same-as-current']] }; }), failureCount: cmp.same.length, sameServers: new Set(cmp.same.map((f) => f.key)).size, uncompared: cmp.uncompared };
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
    if (db.all('SELECT state FROM op_targets WHERE op_id = ? AND wave >= 0', op.id).some((r) => !TERMINAL.has(r.state))) throw opError(409, '앞 단계가 아직 끝나지 않았습니다');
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
    if (set.reverifyHours > 0) { const cur = await opRow(op.id); await setOp(op.id, { cfg: { ...cur.cfg, reverifyAt: now() + set.reverifyHours * 3_600_000, reverifiedAt: null } }); }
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
  let rows = db.all(`SELECT * FROM op_targets WHERE op_id = ? AND state IN (${re ? "'changed'" : "'sent','verify-pending'"}) ORDER BY seq`, op.id);
  if (keys) { const k = new Set(keys.map(String)); rows = rows.filter((t) => k.has(t.key)); }
  if (re) {
    // 재검증은 원장의 현재 값으로 들어가 본다 — 다른 회차가 그 서버를 바꾸는 중(예정 값을 보냈거나 확인 필요)이면 현재 값이 이미 옛 값일 수 있다.
    //   그 서버는 건너뛴다(거부 1회 + 거짓 '확인 필요' 를 만들지 않는다 — v3.93 점검 ①).
    const moving = new Set(db.all("SELECT DISTINCT key FROM ledger WHERE plan IS NOT NULL AND plan_op != ? AND phase IN ('sent','check')", op.id).map((r) => r.key));
    rows = rows.filter((t) => !moving.has(t.key));
  }
  if (!rows.length) throw opError(400, re ? '재검증할 서버가 없습니다' : '검증할 서버가 없습니다');
  const closed = op.status === 'done' || op.status === 'cancelled';
  if (!closed) await setOp(op.id, { status: 'running' });
  const done = background(op, 'verify', async (run) => {
    await execute(op, 'verify', rows, run, { re, auto });   // auto = 주기 재검증(사람이 누른 것이 아니다 — 거부된 경유 값을 다시 넣지 않는다)
    if (re) { const cur = await opRow(op.id); await setOp(op.id, { cfg: { ...cur.cfg, reverifiedAt: now() } }); }
  }, { status: op.status, note: op.note || '' }).then(async () => { if (closed) await setOp(op.id, { status: op.status }); });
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
    for (const t of db.all("SELECT key, state FROM op_targets WHERE op_id = ? AND state IN ('unreachable','failed','mismatch')", op.id)) {
      if (!k.has(t.key)) continue;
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
  // '변경됨' 으로 닫혔지만 원장 값에 낡음 표지가 있는 서버(짝 통로가 다시 바꿈 · 재검증 거부 뒤 사람이 돌려놓음 등) — 사람이 재검증으로 가려야 한다(값 없음 · 수만)
  //   3차 F4: **이 회차가 바꾼 계정**(이 회차의 '검증됨' 이력이 있는 계정)의 표지만 센다 — 예전에는 서버 단위라, 이 회차가 손대지 않은 계정(다른 작전의 값)의 표지까지 세었다.
  //   `ops.CLOSE_STALE_SQL`(닫기 미리 보기)과 **글자 그대로 같은 문장**이다(시험이 대조). 집계 함수는 하나 · 대상 수만큼 돌리지 않는다.
  const stale = db.get("SELECT COUNT(*) AS n FROM op_targets t WHERE t.op_id = ? AND t.state = 'changed' AND EXISTS (SELECT 1 FROM ledger_stale st WHERE st.key = t.key AND EXISTS (SELECT 1 FROM ledger_hist h WHERE h.op_id = t.op_id AND h.key = st.key AND h.account = st.account AND h.event = 'verified'))", op.id).n;
  return { ok: true, attentionLeft: left, staleLeft: stale };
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
    try { await startVerify(o.id, { re: true, auto: true }); return; }   // 틱 하나에 실제 시작은 한 회차
    catch (e) {
      // 재검증할 서버가 없는 회차(400)는 끝난 것으로 적고, 그 밖의 오류로 못 시작한 회차는 그대로 두고 **다음 후보로 넘어간다**(한 회차가 계속 던져도 뒤 회차를 막지 않는다)
      if (e?.status === 400) await setOp(o.id, { cfg: { ...cfg, reverifiedAt: now() } }).catch(() => {});
      else console.warn(`[pwrotate] 재검증을 시작하지 못했습니다: ${String(e?.code || e?.status || 'error').slice(0, 60)}`);
    }
  }
}

export function _resetRunnerForTest() { _runs.clear(); _claims.clear(); _pausedBy.clear(); _serverBusy.clear(); _recovered = null; }

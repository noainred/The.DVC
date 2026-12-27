/**
 * pwrotate/holds.js — **답을 아직 받지 못한 로그인 시도**(보류 · v3.123).
 *
 * 왜: 시도 기록(`attempts`)은 결과가 돌아온 뒤에만 남는다. 엣지의 회신이 사라지거나 포탈이 묶음 도중 재시작하면 실제로 나간 거부가 어디에도 남지 않아, 다시 점검할 때마다 같은 후보를
 *   또 넣었다 — 계정당 상한이 2회인데 한 시간 안에 8회가 나갔다(재현 `pwrotateHunt3123f` E1). 서버가 잠그는 기준은 포탈이 답을 받았는지를 가리지 않는다.
 *
 * 되돌리면 안 되는 규칙
 *  · **보내기 직전에** 이번 묶음이 넣을 수 있는 (계정, 지문)을 전부 적는다(`placeHoldsSync` — 동기 · 이 노드에서 돌면 실행 앞, 엣지면 시작 승인 앞). 적지 못하면 보내지 않는다.
 *    서버에 쌓일 수 있는 **가장 많은 수**로 적는다 — 넣지 않을 값도, 묻기만 해도 쌓이는 것(sudo)도(반증 XA-2 — 재현: 회신이 사라지면 묻는 비용이 root 에 하나씩 쌓이는데 포탈은 0 으로 알았다).
 *  · 결과가 오면 그 서버의 것을 지우고(`settleHoldsSync`) 결과가 말하는 **실패만** 남긴다(`tallyOf`). 보내지 않은 것이 확실한 묶음은 통째로 지운다(`dropHoldsSync`).
 *  · **줄 하나가 서버의 실패 하나다** — 한 값이 두 번 들어갔으면 줄도 둘이다. 하나로 합치면 서버가 센 실패보다 적게 세어 상한을 넘긴다. 몇 줄인지는 엔진의 비용 표(engine.js)가 정하고 여기서는 옮기기만 한다.
 *  · **서버의 실패 횟수는 계정마다 하나다**: su 로 넣은 root(`su:root`)와 root 로 직접 로그인한 것은 같은 횟수에 쌓이고, 한쪽이 맞으면 함께 0 이 된다(`sameAcct` — YC-4 · 네 배포판 실측).
 *    '이 값은 거부됐다' 는 기록은 이름마다 따로다 — 원격 로그인이 막힌 서버는 맞는 root 값도 거부한다.
 *  · 보류의 시각은 **답을 기다리기를 그친 때**다(`touchHoldsSync` · `settleHoldsSync`). 보내기 직전의 시각으로 두면 시도 창이 그만큼 일찍 끝나, 서버가 실패를 잊기 전에 다시 넣는다(재현 h25 — 엣지 묶음은 십여 분을 기다린다).
 *  · 남은 보류는 시도 창 안에서 **거부 한 번으로 쳐서** 상한을 본다(`ledger.attemptState` → `ops.pickTries`). 창이 지나면 없는 것과 같다 — 값이 틀렸는지는 모르므로 '거부됨' 집합에는 넣지 않는다(다시 넣을 수 있다).
 *  · 맞다고 확인된 계정의 보류는 지운다(로그인에 성공하면 서버의 실패 횟수도 처음부터다) — 두 단계 인증을 요구하는 서버는 예외다: 값이 맞아도 횟수는 하나 는다(엔진이 'lost' 로 적는다 · XA-3).
 *  · 종류 'sudo' = **로그인에 쓴 값을 sudo 에 넣거나 물어서** 쌓인 것. 그 값의 다음 로그인은 막지 않는다(`ops.pickTries`): 맞는 값이고, 로그인되면 0 으로 돌아간다 — 막으면 승격만 안 되는 서버를 창마다 '시도 대기' 로
 *    돌려세운다. 다른 값을 넣는 것은 막는다.
 *  · **답은 왔는데 맞는지 가리지 못한 시도**(종류 'unclear' — pam_faillock 서버의 su 는 틀린 값에 'Permission denied' 라고만 한다)는 창이 지나도 남겨 두고 다음에 **다른 후보를 먼저** 넣는다
 *    (`ops.pickTries`). 순서만 바꾼다 — 막지 않는다. 답이 오지 않은 것('login')은 값에 대해 알려 준 것이 없으므로 순서도 바꾸지 않는다.
 *  · 새 엔진의 결과(`attemptsAll`)는 넣은 값의 답을 전부 싣는다(도중에 끊긴 검증도 — engine.js sendLog) — 그대로 믿는다. 옛 판본 엣지의 결과만 짐작하고, 짐작하는 코드는 `guessOf` 하나다.
 *  · 값을 적지 않는다(지문만). 표는 늘 작다 — 새로 적을 때 기간이 지난 줄을 지운다(따로 정리하지 않는다).
 */
import crypto from 'node:crypto';
import { UNANSWERED_LOGIN } from './classify.js';
import { SUDO_FAILS } from './linux.js';

/** 보류를 두는 기간 — 시도 창의 최대값(`settings.LIMITS.tryWindowMin`)보다 길어야 한다(시험이 고정). */
export const HOLD_KEEP_MS = 2 * 86_400_000;
/** '가리지 못한 시도' 와 sudo 에 물은 때를 두는 기간 — 후보의 차례를 정하는 근거라 시도 기록의 보존(`prune.ATTEMPT_KEEP_DAYS`)만큼 둔다(시험이 고정). */
export const UNCLEAR_KEEP_MS = 90 * 86_400_000;
export const SU_ROOT = 'su:root';
const KINDS = new Set(['login', 'verify', 'unclear', 'sudo']);
const list = (v) => (Array.isArray(v) ? v : []);
/** 서버가 실패를 세는 계정 — su 로 넣은 root 도 root 다. */
export const sameAcct = (account) => (account === SU_ROOT ? 'root' : account);
const idOf = (a, fp) => `${a}\n${fp}`;
/** 변경이 되지 않았지만 승격은 지난 까닭 — 그 명령이 서버의 실패로 쌓이지 않았다. */
const RAISED = new Set(['policy-reject', 'account-locked', 'plan-missing']);

export const newBatch = () => crypto.randomBytes(9).toString('base64url');

/**
 * 이 입력이 서버에 쌓을 수 있는 실패(순수) — 넣을 수 있는 (계정, 지문)마다 한 줄, 변경은 새 값의 확인(`planFps`)까지, 그리고 승격을 확인하며 sudo 에 쌓일 수 있는 것(가장 많게는 거부 셋 + 묻는 비용).
 *   누구의 비밀번호를 묻는지 모르므로 로그인 계정과 root 양쪽에 같은 수를 적는다 — 이 묶음을 가져간 것이 묻는 계정을 보지 않고 로그인 값을 넣는 옛 판본 엣지일 수 있다(모형 시험: 회신이 사라지면 root 가 모자랐다).
 *   지문이 없는 것(통로가 따로 인증하는 ESXi)은 적지 않는다.
 */
export function holdRowsOf(mode, input, planFps = null) {
  const out = []; const add = (account, fp, kind, n = 1) => { if (account && fp) for (let i = 0; i < n; i += 1) out.push({ key: input.key, account, fp, kind }); };
  const verify = mode === 'verify'; const via = verify ? input.via : null;
  if (verify) {
    for (const v of list(input.verify)) add(v.account, v.fp, 'verify');
    if (via && !out.some((r) => r.account === via.account && r.fp === via.fp)) add(via.account, via.fp, 'verify');
  } else {
    for (const t of list(input.tries)) add(t.account, t.fp, 'login');
    for (const t of list(input.rootTries)) add(SU_ROOT, t.fp, 'login');
    if (mode === 'change') for (const [a, fp] of Object.entries(planFps || {})) add(a, fp, 'verify');
  }
  if (input.family === 'linux' && (!verify || list(input.verify).some((v) => v.direct !== true))) {
    const logins = new Map();   // root 가 아닌 로그인 계정 → 먼저 넣는 값
    for (const t of verify ? [via] : list(input.tries)) if (t?.fp && t.account !== 'root' && !logins.has(t.account)) logins.set(t.account, t.fp);
    for (const [a, fp] of logins) add(a, fp, 'sudo', SUDO_FAILS + 1);
    for (const fp of [...logins.values()].slice(0, 1)) add(SU_ROOT, fp, 'sudo', SUDO_FAILS + 1);
  }
  return out;
}

/**
 * 결과를 받은 서버의 정리(순수) — `ok` = 맞음이 확인된 계정(그 계정의 앞 보류를 지운다) · `keep` = 남길 실패(거부는 시도 기록으로 간다 — 여기 싣지 않는다). 시도 줄을 넣은 차례대로 읽는다: 맞음은 **그 앞의** 것만 0 으로 돌린다.
 * @param {'precheck'|'change'|'verify'} mode @param {object} input 보낸 입력 @param {object} res 정제한 결과(확정 전 · 뒤 어느 쪽이든 — 시도 줄과 로그인 칸만 본다)
 * @param {Record<string,string>|null} [planFps] 변경: 새 값의 지문
 * @returns {{ok:string[], keep:Array<{account:string, fp:string, kind:'login'|'verify'|'unclear'|'sudo'}>}} 같은 (계정, 지문)이 두 번이면 서버에 두 번 쌓인 것이다
 */
export function tallyOf(mode, input, res, planFps = null) {
  const kindOf = (a) => (a.by === 'sudo' ? 'sudo' : mode === 'verify' || (a.fp && a.fp === planFps?.[sameAcct(a.account)]) ? 'verify' : a.result === 'unclear' ? 'unclear' : 'login');
  const ok = new Set(); let keep = [];
  for (const a of res?.attemptsAll === true ? list(res.attempts) : guessOf(mode, input, res, planFps)) {
    if (!a.account) continue;
    if (a.result === 'ok') { ok.add(sameAcct(a.account)); keep = keep.filter((x) => sameAcct(x.account) !== sameAcct(a.account)); }
    else if (a.result !== 'reject' && a.fp) keep.push({ account: a.account, fp: a.fp, kind: kindOf(a) });
  }
  return { ok: [...ok], keep };
}

/**
 * **옛 판본 엣지**의 결과(v3.123.0 까지 — `attemptsAll` 없음) · 도중에 던져진 실행을 새 엔진의 시도 줄로 고쳐 읽는다(순수 · 짐작). 답이 없는 것은 거부였을 수 있다고 본다.
 *  · 엔진은 조합을 순서대로 하나씩 넣고 답이 없으면 거기서 멈춘다 — 답이 없는 것은 시도 기록에 없는 첫 조합 하나다.
 *  · 옛 엔진은 누구의 비밀번호를 묻는지 보지 않고 로그인 값을 sudo 에 넣었고, 그 결과를 알려 주지 않았다(targetpw 서버에서는 root 의 실패다) — sudo 로 열렸다는 근거가 없으면 두 계정 모두의 거부로 본다.
 */
function guessOf(mode, input, res, planFps) {
  const rows = []; const put = (account, fp, result = 'lost', by = '') => { if (account && fp) rows.push({ account, fp, result, ...(by ? { by } : {}) }); };
  const done = (a) => a.noAuth !== true;   // 해시 대조로 판정한 계정은 서버의 실패 횟수를 되돌리지 않는다
  const sudo = (login) => { if (input.family === 'linux' && login?.fp && login.account !== 'root') for (let i = 0; i < SUDO_FAILS; i += 1) { put(login.account, login.fp, 'lost', 'sudo'); put(SU_ROOT, login.fp); } };
  if (mode === 'verify') {
    const got = list(res?.accounts); const via = input.via; const asked = new Map(list(input.verify).map((v) => [v.account, v])); const fpOf = (a) => asked.get(a)?.fp;
    const lost = (a) => UNANSWERED_LOGIN.has(a.login);
    // 값을 보내지 않은 계정을 알려 주는 판본(`unsent` — v3.123.0): 거기에도 없고 판정도 없으면 답을 기다리다 끊긴 것이다. 알려 주지 않는 판본은, 판정이 하나라도 있으면 거기서 멈춘 것이고 하나도 없으면 어디까지 넣었는지 모른다
    const told = Array.isArray(res?.unsent); const never = new Set(told ? res.unsent : []); const via1 = res?.via?.login;
    if (told || !got.length) for (const a of asked.keys()) if (!never.has(a) && !got.some((g) => g.account === a)) put(a, fpOf(a));
    // 로그인 계정을 거쳐 확인하는 계정은 그 경유가 열렸을 때만 값을 넣은 것이다 — 경유가 거부됐으면 넣지 않았고, 경유의 답이 없으면 답 없는 것은 경유 쪽이다
    //   경유가 어떻게 됐는지 아예 알려 주지 않는 옛 엣지(v3.118 이전)는 **둘 다** 남긴다 — 경유만 남겼더니, 경유는 열렸고 su 가 답을 가리지 못한 서버에 root 값을 검증마다 다시 넣었다(재현 u06)
    const inside = got.filter((a) => via && asked.get(a.account)?.direct !== true && !never.has(a.account));
    if (via && via1 === 'ok') { put(via.account, via.fp, 'ok'); if (inside.some(lost)) sudo(via); }
    else if (via && !via1) {
      const own = asked.get(via.account);              // 경유가 곧 확인할 계정이면 위에서 이미 셌다(그 판본은 한 번만 연다)
      if (told ? !never.has(via.account) && !(own?.direct === true && own.fp === via.fp) : !got.length || inside.some(lost)) put(via.account, via.fp);
    } else if (via && UNANSWERED_LOGIN.has(via1)) put(via.account, via.fp);
    for (const a of got) {
      if (a.login === 'ok' && done(a)) put(a.account, fpOf(a.account), 'ok');
      else if (lost(a) && !never.has(a.account) && !(inside.includes(a) && via1 && via1 !== 'ok')) put(a.account, fpOf(a.account));
    }
    return rows;
  }
  const tried = list(res?.attempts); const seen = new Set(tried.map((a) => idOf(a.account, a.fp)));
  const at = tried.findIndex((a) => a.result === 'ok' && a.account !== SU_ROOT); const login = res?.survey?.login; const loggedIn = login === 'ok' || at >= 0;
  const first = (of, result) => { const r = of.find((x) => x.fp && !seen.has(idOf(x.account, x.fp))); if (r) put(r.account, r.fp, result); };
  tried.forEach((a, i) => { rows.push(a); if (i === at && !['root', 'sudo', 'sudo-nopasswd'].includes(res?.survey?.escalation)) sudo(a); });   // 넣은 차례대로 — sudo 의 몫은 로그인 바로 뒤다(그 뒤의 su 가 맞으면 root 의 것은 함께 사라진다)
  if (!loggedIn) { if ((UNANSWERED_LOGIN.has(login) && login !== 'unknown') || (!res?.survey && res?.reason === 'timeout')) first(list(input.tries), login === 'error' ? 'unclear' : 'lost'); return rows; }
  // 로그인은 됐다 — 승격 확인이 답 없이 끝났거나(그 root 후보), 변경 뒤의 확인이 끝나지 않았다(그 계정의 새 값)
  if (res.reason === 'unknown-escalation' || (res.reason === 'timeout' && res.state === 'unreachable')) { first(list(input.rootTries).map((t) => ({ account: SU_ROOT, fp: t.fp })), res.reason === 'unknown-escalation' ? 'unclear' : 'lost'); return rows; }
  for (const a of list(res.accounts)) if (a.state === 'changed' && done(a)) put(a.account, planFps?.[a.account], 'ok');
  const open = new Set([...list(res.sentAccounts), ...list(res.accounts).filter((x) => x.state === 'verify-pending').map((x) => x.account)]);
  for (const a of open) put(a, planFps?.[a]);
  // 승격을 거친 명령(변경 · 해시 대조 · 되돌리기)이 통하지 않고 끝났을 수 있다 — 옛 엔진은 앞 계정을 바꾼 뒤에도 그 전의 값을 sudo 에 넣었다(모형 시험: targetpw 서버의 root 에 셋이 기록 없이 쌓였다)
  if (at >= 0 && (open.size || list(res.accounts).some((a) => a.state === 'check' || (a.state === 'failed' && !RAISED.has(a.reason))))) {
    if (res.survey?.escalation === 'sudo') sudo(tried[at]); else if (res.survey?.escalation === 'su') put(SU_ROOT, res.survey.rootFp);
  }
  return rows;
}

const insert = (db, batch, opId, r, at) => db.run('INSERT INTO attempt_holds (ts, batch, op_id, key, account, fp, kind) VALUES (?,?,?,?,?,?,?)', at, batch, opId || null, r.key, String(r.account).slice(0, 64), String(r.fp).slice(0, 40), KINDS.has(r.kind) ? r.kind : 'login');
/** 보류를 적는다(동기 · 부르는 쪽 트랜잭션 안에서). 던지면 부르는 쪽은 보내지 않는다. */
export function placeHoldsSync(db, batch, opId, rows, at = Date.now()) {
  for (const [kind, keep] of [['login', HOLD_KEEP_MS], ['verify', HOLD_KEEP_MS], ['sudo', UNCLEAR_KEEP_MS], ['unclear', UNCLEAR_KEEP_MS]]) db.run('DELETE FROM attempt_holds WHERE kind = ? AND ts < ?', kind, at - keep);
  for (const r of rows) insert(db, batch, opId, r, at);
}
/** 이 묶음의 보류를 전부 지운다 — 서버에 보내지 않은 것이 확실할 때만. */
export function dropHoldsSync(db, batch) { db.run('DELETE FROM attempt_holds WHERE batch = ?', batch); }
/**
 * 결과를 받은 서버의 보류 정리(동기). 순서가 뜻을 정한다: ① 맞다고 확인된 계정(`okAccounts`)의 것은 앞 묶음의 것까지 지우고 ② 이 묶음의 나머지를 거둔 뒤 ③ 답을 받지 못한 것(`keep`)을 남긴다 —
 *   같은 실행에서 로그인은 맞았고 그 뒤의 sudo 가 답을 가리지 못했으면, 그 한 번은 남아야 한다. 미리 적어 둔 것보다 많으면 새로 적는다.
 */
export function settleHoldsSync(db, batch, opId, key, keep = [], okAccounts = [], at = Date.now()) {
  for (const a of new Set(okAccounts.map(sameAcct))) db.run('DELETE FROM attempt_holds WHERE key = ? AND account IN (?, ?)', key, a, a === 'root' ? SU_ROOT : a);
  const left = new Map();   // (계정, 지문) → 남길 줄들(두 번 들어갔으면 둘)
  for (const x of keep) { const id = idOf(x.account, x.fp); if (!left.has(id)) left.set(id, []); left.get(id).push(x); }
  for (const h of db.all('SELECT id, account, fp FROM attempt_holds WHERE batch = ? AND key = ?', batch, key)) {
    const k = left.get(idOf(h.account, h.fp))?.shift();
    if (k) db.run('UPDATE attempt_holds SET kind = ?, ts = ? WHERE id = ?', KINDS.has(k.kind) ? k.kind : 'login', at, h.id); else db.run('DELETE FROM attempt_holds WHERE id = ?', h.id);
  }
  for (const rest of left.values()) for (const k of rest) insert(db, batch, opId, { ...k, key }, at);
}
/** 답이 끝내 오지 않은 것(회신 유실 · 시한)의 시각을 '기다리기를 그친 때' 로 — 묶음이 끝날 때 한 번(`runner.runChunk`). 결과를 받은 서버의 것은 `settleHoldsSync` 가 이미 맞췄다. */
export function touchHoldsSync(db, batch, at = Date.now()) { db.run('UPDATE attempt_holds SET ts = ? WHERE batch = ?', at, batch); }

/**
 * pwrotate/engine.js — **서버 한 대**의 절차(통로와 무관 · 중앙과 법인 엣지가 같은 코드를 돈다).
 *
 *   닿는지 · 기존 값 찾기 → 점검(읽기 전용) → [변경 보냄 표시 → 변경 → 검증 → (되돌릴 수 있으면) 되돌리기]
 *
 * 되돌리면 안 되는 규칙(설계 §4-1)
 *  · **자동 재시도 없음.** 넣을 조합(`tries`)은 부르는 쪽이 시도 예산을 적용해 미리 정한다 — 여기서는 그 목록을 한 번씩만 넣는다(H4).
 *  · 인증 거부가 아닌 실패(닿지 못함 · 시한 · 호스트 키 · 잠금 표지)를 만나면 **거기서 멈춘다** — 다음 후보를 넣지 않는다.
 *  · 변경을 보내기 **직전에** `hooks.onSent` 를 부른다(원장 '보냄' 표시) — 이후 어디서 끊겨도 재개는 검증부터 한다.
 *  · 검증 실패는 **인증 거부가 분명할 때만**(H3). 그 밖은 '검증 대기' — 되돌리지 않는다.
 *  · 되돌리기는 접속이 유지되는 통로이거나 로그인 계정 ≠ 바꾼 계정일 때, 그리고 이전 값을 알 때만(H2).
 *  · 로그인 계정 자신은 **마지막에** 바꾼다(앞의 계정을 바꾸는 동안 접속 · 승격이 유지되게).
 *  · 반환값에 비밀번호를 싣지 않는다 — 어느 후보였는지는 지문(fp)으로만.
 *  · **시한(`hooks.signal`)이 지나면 다음 걸음을 떼지 않는다**(v3.94 — 게스트 · ESXi 통로는 접속이 끊겨도 스스로 던지지 않는다): 걸음마다 신호를 보고,
 *    변경을 보내기 **전**이면 '닿지 못함 · 시한'(미변경), 보낸 **뒤**면 '변경 보냄 · 결과 모름'(sentAccounts) 으로 끝낸다. 시한 뒤에는 검증 · 되돌리기를 새로 시작하지 않는다.
 *    (시한과 무관하게 변경 결과를 모르고 확인도 판정이 안 난 경우는 예전대로 '변경함 · 검증 대기' 다 — `pwrotateHunt3930` ③-1 이 고정한다.)
 */
import { LOGIN, classifyLoginError, verifyState, discoveryState, surveyClass, surveyChangeable } from './classify.js';

const STOP = new Set(['unreachable', 'timeout', 'hostkey', 'lockout', 'error']);
const STOP_REASON = { unreachable: 'network', timeout: 'timeout', hostkey: 'hostkey', lockout: 'lockout', error: 'network' };
const RANK = ['reverted', 'check', 'sent', 'verify-pending', 'failed', 'changed'];
const worst = (states) => RANK.find((s) => states.includes(s)) || 'changed';

/** 이 장비(번호)에 넣어도 되는 조합 — 다른 번호에서 확인한 값은 뺀다(번호를 모르면 전부 · 어디서 확인했는지 모르는 값은 남긴다). */
export const triesFor = (tries, dev) => (dev ? (tries || []).filter((x) => !x.u || x.u === dev) : tries || []);
/**
 * 비밀번호를 넣기 전에 **장비에게** 어느 장비인지 묻는다(랙 77회차 — iDRAC 만 · 통로에 `ask` 가 있을 때). 예전에는 등록부 · 수집 기록으로 추정했다: 기록은 늘 늦고(수집 주기 · 엣지가 올리는 주기 · 두 번 등록한 서버),
 *   장비를 바꾼 뒤 누가 먼저 읽었는가에 따라 앞 장비의 비밀번호가 새 장비로 갔다. 장비의 답이 있으면 **그 답만** 본다. 물은 결과는 셋이다:
 *  · 들었다 — 회차가 아는 번호(t.dev)와 다르면 그 서버에는 아무것도 넣지 않는다(skip 'device'). 회차가 번호를 모르면, 다른 장비에서 확인한 값(tries[].u)만 뺀다 — 뺐다고 알린다(aside: 말없이 빼면 ‘후보 불일치’ 의 까닭을 알 수 없다).
 *  · 말하지 않는다(태그를 알려 주지 않는 장비 · 이 통로를 모르는 요청) — 기록으로 판정한다: 의심(t.hold — 'device' · 'split' · 'edge-unread' · 전에는 말하던 자리면 'silent')이 있으면 그 까닭으로 멈추고, 없으면 그대로 한다(회차가 번호를 모르고 지금 기록이 말하는 번호가 있으면 — t.recDev — 그것과 다른 장비에서 확인한 값은 뺀다).
 *  · 못 들었다(닿지 못함 · 시한 · 잠금 · 5xx · 끊긴 답) — 말하지 않는 것이 아니다. 비밀번호를 넣지 않고 닿지 못함으로 끝낸다.
 * 한 대상에서 한 번만 묻는다 — 바꾼 뒤의 확인에서 다시 묻지 않는다(보낸 뒤에 '보내지 않음' 이 되는 길을 만들지 않는다).
 * @returns {Promise<{skip:string}|{miss:'unreachable'|'timeout'|'lockout'}|{tries:object[], aside:boolean}>}
 */
async function askDevice(ch, t, hooks) {
  const tries = t.tries || []; let r = null;
  if (typeof ch?.ask === 'function' && typeof t.dev === 'string') { try { r = await ch.ask(t, { signal: hooks.signal }); } catch { r = { miss: 'unreachable' }; } }
  if (r?.miss) return { miss: r.miss };
  if (r) hooks.onDevice?.(r.tag);
  if (!r?.tag && t.hold) return { skip: t.hold };
  if (r?.tag && t.dev && t.dev !== r.tag) return { skip: 'device' };
  const left = triesFor(tries, r?.tag || t.recDev);
  return { tries: left, aside: left.length < tries.length };
}

/**
 * @param {object} ch 통로 — { ask?(t, {signal}) → {tag:string}|{miss:string}, open(t, account, password, {signal}) → {login, session?}, validate(t, account, password, {signal}) → login|'unknown' }
 * @param {object} t 대상 — { key, family:'linux'|'windows'|'device', tries:[{account, fp, value}], rootTries?:[{fp, value}],
 *                           probeAccounts:[], want:{root, login, extra:[]}, plan:{[account]:newValue}, opts:{winMode, revert}, dev?:string, hold?:string, recDev?:string }  recDev = 회차가 번호를 모를 때 지금 기록이 말하는 번호
 * @param {'precheck'|'change'} mode
 * @param {{onSent?:(account:string)=>Promise<boolean|void>|boolean|void, signal?:AbortSignal}} [hooks] onSent 가 false 면 그 계정을 보내지 않는다
 */
export async function runTarget(ch, t, mode, hooks = {}) {
  const t0 = Date.now();
  const attempts = Array.isArray(hooks.attempts) ? hooks.attempts : [];   // 부르는 쪽이 배열을 주면 시한으로 끊겨도 그때까지의 시도가 남는다(시도 예산)
  let aside = false; const out = (state, reason = '', extra = {}) => ({ key: t.key, state, reason, attempts, ms: Date.now() - t0, ...(aside ? { aside } : {}), ...extra });   // aside = 다른 장비에서 확인한 값을 뺐다
  const signal = hooks.signal;
  const gone = () => signal?.aborted === true;
  // 시한에 걸려 '판정 못 함' 으로 끝난 걸음 — 보내기 전이다(미변경). '내부 오류 · 제외' 로 적지 않는다.
  const cut = (extra = {}) => out('unreachable', 'timeout', extra);

  // 1) 기존 값 찾기
  let session = null; let login = null; let rejects = 0;
  const who = await askDevice(ch, t, hooks);
  if (who.skip) return { key: t.key, skip: who.skip, attempts, ms: Date.now() - t0 };
  if (who.miss && t.tries?.length) return gone() ? cut({ survey: { login: 'timeout' } }) : out('unreachable', STOP_REASON[who.miss], { survey: { login: who.miss } });   // 넣을 후보가 없으면 묻지 못했어도 까닭은 '후보 없음' 이다
  const tries = who.tries || []; aside = who.aside === true;
  if (aside && !tries.length && mode !== 'precheck') return { key: t.key, skip: 'device', attempts, ms: Date.now() - t0 };   // 점검이 들어간 값이 다른 장비의 것이었다 — 바꾸지 않는다(점검이면 아래로 가 '후보 없음' 이다)
  let last = tries.length ? '' : 'no-candidate';
  for (const tr of tries) {
    if (gone()) return cut({ survey: { login: 'timeout' } });   // 시한 뒤에는 다음 후보를 넣지 않는다(끊긴 통로에 넣으면 시도 기록만 틀어진다)
    let r;
    try { r = await ch.open(t, tr.account, tr.value, { signal }); }
    catch (e) { r = { login: classifyLoginError(e, ch.errorKinds || {}) }; }
    last = r.login;
    if (r.login === 'ok') { if (tr.fp) attempts.push({ account: tr.account, fp: tr.fp, result: 'ok' }); session = r.session; login = tr; break; }
    if (r.login === 'reject') { attempts.push({ account: tr.account, fp: tr.fp, result: 'reject' }); rejects += 1; continue; }
    if (STOP.has(r.login)) return out('unreachable', STOP_REASON[r.login] || 'network', { survey: { login: r.login } });
  }
  if (!session) return out(discoveryState({ rejects, last }), t.budgetHit ? 'budget' : rejects ? 'auth-reject' : (tries.length ? 'network' : 'no-candidate'), { survey: { login: rejects ? 'reject' : 'unknown' } });

  try {
    if (gone()) return cut({ survey: { login: 'timeout' } });
    // 2) 점검(읽기 전용)
    const probeAccounts = [...new Set([...(t.family === 'linux' ? ['root'] : []), login.account, ...(t.probeAccounts || []), ...(t.want?.extra || [])])];
    const probe = await session.probe(probeAccounts).catch(() => null);
    const survey = { login: 'ok', family: t.family, account: login.account, fp: login.fp, escalation: null, isAdmin: null, isDc: null, isLocal: {}, builtinAdmin: '', domain: null };
    let loginPw = login.value; let rootPw = ''; let rootFp = '';
    if (gone()) return cut({ survey: { ...survey, login: 'timeout' } });   // 시한으로 끊긴 점검을 '내부 오류 · 제외' 로 적지 않는다
    // 점검 결과를 못 읽었다 — 사전 점검에서도 '통과(대기)' 로 두지 않는다(v3.116 점검 A4 — 재현: 바꿀 계정을 모르는 서버가 통과로 남아 단계 분모에 들어가고 영영 대기였다).
    //   못 읽음은 통과가 아니다: 사전 점검이면 '닿지 못함 · 내부 오류'(미변경 · 다시 점검하면 된다), 변경이면 예전대로 제외.
    if (!probe) { survey.cls = 'unknown'; return out(mode === 'precheck' ? 'unreachable' : 'excluded', 'internal', { survey }); }
    if (t.family === 'linux') {
      survey.isLocal = probe.accounts || {}; survey.uses = probe.uses || {};
      let esc = probe.escalation === 'root' ? 'root' : probe.escalation === 'sudo-nopasswd' ? 'sudo-nopasswd' : 'none';
      if (esc === 'none') {
        const s = await session.trySudo(loginPw).catch(() => 'error');   // 방금 로그인에 쓴 값이라 거부가 나올 값이 아니다
        if (s === 'ok') esc = 'sudo';
      }
      if (esc === 'none') {
        for (const rt of t.rootTries || []) {           // root 후보 — 이것도 시도 예산 안의 목록이다
          if (gone()) break;
          const s = await session.trySu('root', rt.value).catch(() => 'error');
          // su 로 넣은 root 값은 'su:root' 로 따로 적는다 — SSH 의 root 로그인 거부(PermitRootLogin no)는 값이 틀렸다는 뜻이 아니어서 섞으면 안 된다
          if (s === 'ok') { attempts.push({ account: 'su:root', fp: rt.fp, result: 'ok' }); esc = 'su'; rootPw = rt.value; rootFp = rt.fp; break; }
          if (s === 'reject') { attempts.push({ account: 'su:root', fp: rt.fp, result: 'reject' }); continue; }
          break;                                         // 판정 못 함 — 더 넣지 않는다
        }
      }
      if (gone()) return cut({ survey: { ...survey, login: 'timeout' } });   // 승격 확인이 시한에 끊겼다 — '승격 불가' 로 단정하지 않는다
      survey.escalation = esc;
    } else if (t.family === 'windows') {
      survey.isAdmin = probe.isAdmin ?? null; survey.isDc = probe.isDc ?? null; survey.builtinAdmin = probe.builtinAdmin || ''; survey.domain = probe.domain ?? null;
      survey.isLocal = probe.accounts || {};
    } else { survey.escalation = 'root'; survey.isLocal = probe.accounts || {}; survey.deviceAccounts = probe.deviceAccounts || null; }
    survey.cls = t.family === 'device' ? 'root-direct' : surveyClass(survey);
    if (rootFp) survey.rootFp = rootFp;

    // 3) 바꿀 계정 정하기(로컬 계정만 — H1)
    const wantSet = [];
    if (t.family === 'linux') { if (t.want?.root) wantSet.push('root'); if (t.want?.login !== false) wantSet.push(login.account); }
    else wantSet.push(login.account);
    for (const a of t.want?.extra || []) wantSet.push(a);
    const accounts = []; const skippedAccounts = [];
    for (const a of [...new Set(wantSet)]) {
      const st = t.family === 'device' ? 'local' : (survey.isLocal[a] || 'unknown');
      if (st === 'local') accounts.push(a); else skippedAccounts.push({ account: a, why: st === 'directory' ? 'directory-account' : st === 'missing' ? 'account-missing' : 'unknown-local' });
    }
    survey.accounts = accounts; survey.skippedAccounts = skippedAccounts;

    let exclude = '';
    if (t.family === 'windows') {
      if (survey.isDc === true) exclude = 'domain-controller'; else if (survey.isDc == null) exclude = 'unknown-dc';
      else if (survey.isAdmin == null) exclude = 'unknown-admin';   // 판정 줄을 못 받았다 — '관리자가 아님' 으로 단정하지 않는다(반증 v3.94-8 · classify 는 같은 null 을 모름으로 본다)
      else if (survey.isAdmin !== true) exclude = 'not-admin';
    } else if (t.family === 'linux' && survey.escalation === 'none') exclude = 'no-escalation';
    if (!exclude && !accounts.length) exclude = skippedAccounts[0]?.why || 'account-missing';

    if (mode === 'precheck') return out(exclude ? 'excluded' : 'pending', exclude, { survey });
    if (exclude || !surveyChangeable(survey.cls)) return out('excluded', exclude || 'no-escalation', { survey });

    // 4) 변경 — 로그인 계정은 마지막
    // 이미 끝난 계정(t.done — 이 회차에서 검증까지 마쳐 원장에 새 값이 없는 계정)은 다시 건드리지 않는다(반증 D5: 부분 변경 서버를 다시 돌리면 'plan-missing' 만 반복했다).
    const already = new Set(Array.isArray(t.done) ? t.done : []);
    const todo = accounts.filter((a) => !already.has(a));
    if (!todo.length) return out('failed', 'plan-missing', { survey });
    const order = [...todo.filter((a) => a !== login.account), ...todo.filter((a) => a === login.account)];
    for (const a of order) if (typeof t.plan?.[a] !== 'string' || !t.plan[a]) return out('failed', 'plan-missing', { survey });
    const results = []; const locked = new Set();
    let unsure = null;   // 보냈는데 결과를 모르는 계정 — { account, reason }
    for (const a of order) {
      if (gone()) break;                                 // 시한 — 이 계정부터는 보내지 않는다(아래에서 '손대지 않음' 으로 남는다)
      const self = a === login.account;
      const newValue = t.plan[a];
      const oldValue = session.viaManager ? null : self ? loginPw : (a === 'root' && rootPw ? rootPw : null);
      const oldFp = self ? login.fp : (a === 'root' && rootFp ? rootFp : null);
      if (await hooks.onSent?.(a) === false) { results.push({ account: a, state: 'failed', reason: 'plan-missing', oldFp }); break; }   // 원장에 ‘보냄’ 을 남기지 못했다(그 예정 값이 이 회차의 것이 아니다) — 남지 않을 값은 넣지 않는다
      let ch1;
      try { ch1 = await session.change({ escalation: survey.escalation, loginPw, rootPw, account: a, newValue, oldValue, self, winMode: t.opts?.winMode || 'change', signal }); }
      // 보내기 전에 실패한 것이 분명하면(값 형식 · 게스트에 파일을 올리지 못함 · 프로그램을 시작하지 못함) '결과 모름' 이 아니다 —
      //   모름으로 두면 새 값 로그인 검증이 거부 1회를 더 만들고 '확인 필요' 가 됐다(v3.93 점검 ②-3).
      catch (e) { ch1 = e?.notStarted === true || e?.code === 'PW_BAD_VALUE' || e?.code === 'PW_BAD_ACCOUNT' ? { ok: false, code: 'change-error' } : { ok: false, unknown: true }; }
      // 잠긴 계정은 건너뛴다(서버는 손대지 않았다) — 잠금을 풀지 않는다. 다른 계정은 계속 한다.
      if (!ch1.ok && ch1.code === 'account-locked') { locked.add(a); skippedAccounts.push({ account: a, why: 'account-locked' }); continue; }
      if (!ch1.ok && !ch1.unknown) { results.push({ account: a, state: 'failed', reason: gone() && (!ch1.code || ch1.code === 'change-error') ? 'timeout' : ch1.code || 'change-error', oldFp }); break; }   // 바뀌지 않음이 분명 — 뒤 계정은 손대지 않는다
      // 변경을 보낸 뒤 시한이 지났다 — 검증을 새로 시작하지 않는다(끊긴 통로의 '판정 못 함' 이 쌓일 뿐이다). 결과는 검증 단계가 확정한다.
      if (gone()) { unsure = { account: a, reason: 'timeout' }; break; }

      // 5) 검증(로그인 경로에 맞춰 — H5)
      let v; let how = '';
      try {
        if (session.viaManager) v = await ch.validate(t, a, newValue, { signal });   // 관리자 경유 재설정(ESXi) — 로그인 계정이라는 개념이 없다
        else if (self) { const r = await ch.open(t, a, newValue, { signal }); v = r.login; if (r.session) { await r.session.close?.().catch?.(() => {}); } }
        else if (t.family === 'linux' && probe.shells?.[a] === 'nologin' && typeof session.verifyHash === 'function') {
          // 로그인할 수 없는 계정(nologin · false 셸) — su 는 맞는 값이어도 실패한다(인증 뒤 셸이 곧바로 끝난다). 값은 shadow 해시 대조로 확인하고(root 권한 ·
          //   값은 표준 입력), 대조 도구가 없으면 '변경 명령 성공 + 이 명령이 해시를 바꿈' 을 근거로 삼는다 — 어느 쪽인지 사유에 남긴다(로그인 확인이 아니다).
          v = await session.verifyHash({ escalation: survey.escalation, loginPw, rootPw, account: a, value: newValue });
          if (v === 'ok') how = 'nologin-hash';
          else if (v !== 'reject' && ch1.ok && ch1.hashChanged === true && !gone()) { v = 'ok'; how = 'nologin-changed'; }
        }
        else if (t.family === 'linux' && probe.uid !== 0) v = await session.trySu(a, newValue);
        else if (t.family === 'linux' && session.trySuDropped) v = await session.trySuDropped(a, newValue);   // root 세션 — 권한을 내려서 확인
        else v = await ch.validate(t, a, newValue, { signal });
      } catch (e) { v = classifyLoginError(e, ch.errorKinds || {}); }
      if (gone() && v !== 'ok') v = 'timeout';           // 시한에 끊긴 확인의 결과(거부처럼 보여도)는 판정이 아니다
      let state = verifyState(v === 'unknown' ? 'error' : v);
      let reason = state === 'check' ? 'verify-reject' : state === 'verify-pending' ? (v === 'unknown' ? 'verify-unknown' : STOP_REASON[v] || 'network') : how;
      // 변경 결과를 모르는데 확인도 시한에 끊겼다 — '변경함 · 검증 대기' 라고 하지 않는다(변경 보냄 · 결과 모름 — exec.js 의 시한 처리와 같은 답)
      if (ch1.unknown && gone()) { unsure = { account: a, reason: 'timeout' }; break; }
      if (state === 'changed') { if (self) { loginPw = newValue; session.rekey?.(newValue); } if (a === 'root' && rootPw) rootPw = newValue; }

      // 6) 되돌리기 — 인증 거부가 분명하고(H3), 되돌릴 수 있는 경우에만(H2). 시한 뒤에는 시작하지 않는다.
      if (state === 'check' && t.opts?.revert !== false && !gone()) {
        if (!(session.persistent || !self)) reason = 'verify-reject';
        else if (typeof oldValue !== 'string' || !oldValue) reason = 'old-unknown';
        else {
          const back = await session.change({ escalation: survey.escalation, loginPw, rootPw, account: a, newValue: oldValue, oldValue: newValue, self, winMode: 'reset', signal }).catch(() => ({ ok: false }));
          if (back.ok) { state = 'reverted'; reason = 'verify-reject'; }
        }
      }
      results.push({ account: a, state, reason, oldFp });
      if (state !== 'changed') break;                    // 문제가 난 서버에서 다음 계정으로 넘어가지 않는다
    }
    if (locked.size) survey.accounts = accounts.filter((a) => !locked.has(a));
    // 보냈는데 결과를 모른다 — 확정된 계정(전부 '변경됨')은 그대로 싣고, 모르는 계정은 sentAccounts 로(원장의 예정 값을 지우지 않는다 — 검증 단계가 확정한다)
    if (unsure) return out('sent', unsure.reason || 'timeout', { survey, accounts: results, sentAccounts: [unsure.account] });
    // 시한이 지났고 아무것도 보내지 않았다 — 미변경
    if (gone() && !results.length) return cut({ survey });
    const done = new Set(results.map((r) => r.account));
    for (const a of order) if (!done.has(a) && !locked.has(a)) results.push({ account: a, state: 'pending', reason: '', oldFp: null });   // 손대지 않은 계정
    if (!results.length && locked.size) return out('excluded', 'account-locked', { survey });   // 바꿀 계정이 전부 잠겨 있다
    const touched = results.filter((r) => r.state !== 'pending');
    const state = worst(touched.map((r) => r.state));
    const partial = results.some((r) => r.state === 'pending') || touched.some((r) => r.state !== 'changed');
    // 시한 때문에 뒤 계정을 보내지 못했다(앞 계정은 바뀌고 확인됨) — '확인 필요(새 값 거부)' 가 아니라 '일부만 바뀜' 이다(다시 대기로 돌리면 남은 계정만 바꾼다)
    if (gone() && state === 'changed' && partial) return out('failed', 'partial-left', { survey, accounts: results });
    // '변경됨' 인데 사람이 알아야 할 것이 있으면 사유로 남긴다(값 없음): 로그인으로 확인하지 못한 계정(nologin) · 건너뛴 잠긴 계정. 계정별 내용은 accounts · survey.skippedAccounts.
    const memo = state === 'changed' && !partial
      ? (touched.some((r) => r.reason === 'nologin-changed') ? 'nologin-changed' : locked.size ? 'account-locked' : touched.some((r) => r.reason === 'nologin-hash') ? 'nologin-hash' : '')
      : '';
    return out(state === 'changed' && partial ? 'check' : state, memo || (state === 'changed' ? '' : touched.find((r) => r.state === state)?.reason) || '', { survey, accounts: results });
  } finally {
    try { await session.close?.(); } catch { /* 이미 닫힘 */ }
  }
}

/**
 * 검증만 한다(재개 · 변경 뒤 재검증) — 새 값으로 한 번씩 로그인해 본다. 바꾸지 않는다.
 * @param {object} t { key, verify:[{account, value, direct:boolean}], via?:{account, value}|null, viaRejected?:boolean, thenDirect?:boolean }
 */
export async function verifyTarget(ch, t, hooks = {}) {
  const t0 = Date.now();
  const signal = hooks.signal;
  const accounts = [];
  const gone = () => signal?.aborted === true;
  const openIsAuth = ch?.openIsAuth !== false;
  const viaBlocked = t.viaRejected === true;   // 경유 값이 이 서버에서 이미 거부됐다(부르는 쪽 판정) — 경유가 필요한 계정에는 인증을 보내지 않는다
  let via = null;   // 직접 로그인이 안 되는 계정(예: SSH 로 못 들어가는 root)은 로그인 계정으로 들어가 su 로 확인한다
  /* 비밀번호가 **실제로 나갔는가**(77회차 R77S-5 · 7 — 재현: 받고 끊는 iDRAC 은 '닿지 못함' 이라 틀린 값을 하루 25번 보냈고, 꺼진 SSH 서버는 '값이 전달됐을 수 있음' 이라 세 번 만에 확인을 그만뒀다).
   *   통로가 알 수 있으면(`tellsPw`) 답을 받지 못한 결과를 그것으로 가른다: 나갔으면 'timeout'(값이 갔는데 답이 없다 — 몇 번만 다시 본다) · 안 나갔으면 'unreachable'(보낸 것이 없다 — 다시 봐도 된다).
   *   분명한 답(맞음 · 거부 · 잠금 · 장비 확인)과 나간 뒤의 '판정 못 함' 은 그대로 둔다. 계정마다 새로 센다 — 그 계정을 확인하려고 거친 경유 로그인도 든다. */
  const tells = ch?.tellsPw === true; let went = false; let viaWent = false;
  const onPw = (yes = true) => { went = yes !== false; };
  let viaProbe;     // 경유 세션의 점검 결과(로컬 계정인가 · 승격) — su 가 판정하지 못했을 때 한 번만 읽는다
  const viaSession = async () => {
    if (via) { if (via.login !== 'ok') went = viaWent; return via; }
    const r = t.via ? await ch.open(t, t.via.account, t.via.value, { signal, onPw }) : { login: 'error' };
    if (r.login === 'reject') went = true;   // 거부는 받은 것이다
    viaWent = went; if (r.login === 'ok') went = false;
    via = r; return r;
  };
  /** 경유 계정이 이 서버에 들어가지 못했다(거부 · 비밀번호 로그인을 받지 않음 · 끊음) — 닫은 회차의 검증(t.thenDirect)은 같은 자리에서 그 계정으로 직접 확인한다: 닫은 회차에는 다른 후보를 넣을 길이 없고, 그 계정은 열린 회차가 확인하던 길로
   *  영영 볼 수 없다(커밋 전 점검 — 앞 판은 한 번에 ‘변경됨’ 이었는데 ‘검증 대기’ 가 되풀이됐다). 서버 단위의 까닭(닿지 못함 · 시한 · 인증서 · 잠금)은 직접 해도 같다 — 넣지 않는다. */
  const direct = (v) => ch.validate(t, v.account, v.value, { signal, onPw, direct: true });
  const viaMiss = async (why, v) => {
    if (t.thenDirect === true && (why === 'reject' || why === 'nopw' || why === 'error') && !gone()) { went = false; return direct(v); }
    return why === 'reject' ? 'error' : why;   // 경유 계정이 안 맞는 것은 이 계정의 거부가 아니다
  };
  /** 경유 계정으로는 들어갔는데 그 안의 확인(su 등 — look)이 판정하지 못했다(su 를 막아 둔 서버 · 터미널을 요구하는 su). 닫은 회차는 여기서도 직접 확인해 본다 — 맞음(과 잠금)만 받고, 나머지는 안에서 본 결과를 그대로 둔다
   *  (커밋 전 점검: 로그인 값을 남겨 두자, 앞 판이 직접 확인해 한 번에 끝내던 서버가 단추를 몇 번 눌러도 ‘판정하지 못했습니다’ 였다). */
  const inside = async (look, v) => {
    let login; try { login = await look(); } catch (e) { if (t.thenDirect !== true) throw e; login = classifyLoginError(e, ch.errorKinds || {}); }
    if (t.thenDirect !== true || login === 'ok' || login === 'reject' || login === 'lockout' || gone()) return login;
    const r = await direct(v).catch(() => ''); went = true;   // 값은 이미 그 안에서 넣었다
    return r === 'ok' || r === 'lockout' ? r : login;
  };
  /**
   * su 가 판정하지 못한 로컬 계정의 값 확인 — 경유 세션이 root 가 될 수 있으면 shadow 해시와 대조한다(linux.verifyHash). 로그인할 수 없는 계정(nologin 셸)은 su 로 영영 알 수 없고,
   * su 를 막아 둔 서버(pam_wheel · 터미널을 요구하는 su)도 그렇다(77회차 — 몇 번을 눌러도 ‘검증 대기’ 였다). 디렉터리 계정은 shadow 에 없다.
   * 경유 계정의 값(t.via.value)은 방금 그 계정으로 로그인한 값이라 sudo 에 넣어도 거부가 나올 값이 아니다. su(root 비밀번호) 승격은 여기서 쓸 수 없다(값이 없다).
   */
  const hashCheck = async (s, v) => {
    if (typeof s.session.verifyHash !== 'function' || typeof s.session.probe !== 'function') return null;
    if (viaProbe === undefined) viaProbe = await s.session.probe([...new Set([t.via.account, ...t.verify.map((x) => x.account)])]).catch(() => null);
    if ((viaProbe?.shells?.[v.account] !== 'nologin' && viaProbe?.accounts?.[v.account] !== 'local') || gone()) return null;
    let esc = viaProbe.escalation === 'root' || viaProbe.escalation === 'sudo-nopasswd' ? viaProbe.escalation : null;
    if (!esc && await s.session.trySudo(t.via.value).catch(() => 'error') === 'ok') esc = 'sudo';
    if (!esc || gone()) return null;
    return s.session.verifyHash({ escalation: esc, loginPw: t.via.value, account: v.account, value: v.value }).catch(() => null);
  };
  const who = await askDevice(ch, t, hooks);
  if (who.skip) return { key: t.key, skip: who.skip, ms: Date.now() - t0 };
  try {
    for (const v of t.verify || []) {
      if (who.miss) { const login = who.miss === 'lockout' ? 'lockout' : 'unreachable'; accounts.push({ account: v.account, login, state: verifyState(login) }); break; }   // 비밀번호를 보내지 않았다
      if (gone()) break;                                 // 시한 — 남은 계정은 넣지 않는다(아래에서 '검증 대기')
      let login; went = false;
      // 경유 값이 이미 거부된 서버 — 경유해야 확인되는 계정은 그대로 '검증 대기' 다(같은 거부를 되풀이하지 않고, 경유 없이 그 계정으로 직접 로그인해 보지도 않는다)
      if (!v.direct && viaBlocked) { accounts.push({ account: v.account, login: 'error', state: verifyState('error') }); continue; }
      try {
        if (v.direct && openIsAuth && t.via && t.via.account === v.account && t.via.value === v.value) {
          // 경유(로그인) 계정이 곧 검증 대상이고 값도 같다 — 경유 열기 한 번의 결과가 그 계정의 판정이다(v3.118 2차 S4: 따로 열어 같은 값의 인증이 두 번 나갔다).
          //   열린 접속은 뒤 계정의 확인에 그대로 쓴다(끝에서 닫는다).
          login = (await viaSession()).login;
        } else if (!v.direct && t.via && ch.validateNeedsLogin === true) {
          // 로그인 계정이 아닌 계정을 그 계정으로 직접 로그인해 확인하면, 원격 로그인 권한이 없는 로컬 계정은 영원히 '검증 대기' 다(WinRM) —
          //   로그인 계정으로 먼저 열고 그 안에서 확인한다(통로의 validate 가 열린 로그인을 쓴다). 경유 계정이 안 열리면 직접 로그인으로 내려가지 않는다(닫은 회차만 — viaMiss).
          const s = await viaSession();
          if (s.login !== 'ok') login = await viaMiss(s.login, v);
          else login = await inside(() => ch.validate(t, v.account, v.value, { signal, onPw }), v);
        } else if (v.direct || t.family !== 'linux' || !t.via) {
          // 통로 '열기' 가 그 계정의 인증이 아닌 통로(관리자를 거치는 ESXi — `openIsAuth: false`)는 열기 성공을 로그인 확인으로 쓰지 않는다(v3.116 점검 C1 — 재현:
          //   vCenter 에 '호스트 연결됨' 만 묻고 '변경됨' 을 확정했다). 그 계정으로 직접 로그인하는 길(validate)만 쓰고, 못 하면 '검증 대기' 로 남는다.
          const r = v.direct && openIsAuth ? await ch.open(t, v.account, v.value, { signal, onPw }) : { login: await ch.validate(t, v.account, v.value, { signal, onPw }) };
          if (r.session) await r.session.close?.();
          login = r.login;
        } else {
          const s = await viaSession();
          if (s.login !== 'ok') login = await viaMiss(s.login, v);
          else {
            went = true;   // su 에 값을 넣는다
            login = await inside(async () => { const r = t.via.account === 'root' ? await s.session.trySuDropped(v.account, v.value) : await s.session.trySu(v.account, v.value); return r !== 'ok' && r !== 'reject' && !gone() ? await hashCheck(s, v) || r : r; }, v);
          }
        }
      } catch (e) { login = classifyLoginError(e, ch.errorKinds || {}); }
      if (gone() && login !== 'ok') login = 'timeout';   // 시한에 끊긴 확인은 판정이 아니다
      if (!LOGIN.includes(login)) login = 'error';
      const stop = STOP.has(login) && login !== 'error';   // 닿지 못하면 나머지 계정도 넣지 않는다 — 아래의 이름 바꿈 **전** 의 결과로 정한다(77회차: 앞 계정이 비밀번호 로그인을 받지 않으면 뒤 계정을 보지 않았다)
      if (tells && (login === 'timeout' || login === 'unreachable')) login = went ? 'timeout' : 'unreachable';
      else if (tells && login === 'error' && !went) login = 'unreachable';
      accounts.push({ account: v.account, login, state: verifyState(login) });
      if (stop) break;
    }
  } finally { try { await via?.session?.close?.(); } catch { /* 이미 닫힘 */ } }
  // 차례가 오지 않은 계정(시한 · 앞 계정에서 멈춤) — 보낸 것이 없다(77회차 R77S-8 — 예전에는 결과에 아예 없어 '값이 전달됐을 수 있음' 으로 셌다)
  for (const v of (t.verify || []).slice(accounts.length)) accounts.push({ account: v.account, login: 'unreachable', state: verifyState('unreachable') });
  const states = accounts.map((a) => a.state);
  const state = states.includes('check') ? 'check' : states.includes('verify-pending') ? 'verify-pending' : 'changed';
  // 경유 열기의 인증 결과(맞음 · 거부만 — 값 없음): 부르는 쪽이 시도 기록에 남긴다(v3.118 2차 S4 — 예전에는 경유의 거부가 어디에도 남지 않아 같은 거부를 되풀이했다)
  const viaOut = t.via && via && (via.login === 'ok' || via.login === 'reject') ? { via: { account: t.via.account, login: via.login } } : {};
  return { key: t.key, state, accounts, ...viaOut, ms: Date.now() - t0 };
}

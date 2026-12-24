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
import { HELD_REASON } from './acctHold.js';

const STOP = new Set(['unreachable', 'timeout', 'hostkey', 'lockout', 'error']);
/** 비밀번호만으로는 그 **계정**에 들어갈 수 없다 — 값이 틀렸다는 뜻도 서버에 닿지 못했다는 뜻도 아니다. sshd 는 계정마다 방식을 정할 수 있어(Match User) 다음 계정은 해 본다
 *  (서버 전체의 일로 보던 판은 root 만 막힌 서버에서 admin 을 시도하지 않고 멈췄고, 재검증은 뒤 계정을 확인하지 않은 채 ‘막힘’ 으로 적었다 — 모두 재현). */
//  pw-unasked(서버가 비밀번호를 받기 전에 받아 줌 — chSsh.js)도 같다: 그 계정의 어느 후보로도 값을 확인할 수 없다 — 나머지 후보를 넣지 않고 · 시도 기록에 넣지 않고 · '맞은 값' 으로 쓰지 않는다.
const SHUT = new Set(['no-password', 'more-auth', 'pw-unasked']);
/** 20회차(R20-M1): 보내지 않은 more-auth(첫 대화가 코드를 함께 물음 — 통로 unsent) — 엔진 안의 표지(바깥으로 나가지 않는다 · 사유는 more-auth). */
const UNSENT_MORE = 'more-auth:unsent';
const STOP_REASON = { unreachable: 'network', timeout: 'timeout', hostkey: 'hostkey', lockout: 'lockout', 'no-password': 'no-password-login', 'more-auth': 'more-auth', 'pw-unasked': 'pw-unasked', error: 'network' };
const RANK = ['reverted', 'check', 'sent', 'verify-pending', 'failed', 'changed'];
const worst = (states) => RANK.find((s) => states.includes(s)) || 'changed';

/**
 * @param {object} ch 통로 — { open(t, account, password, {signal, onSecret}) → {login, session?}, validate(t, account, password, {signal, onSecret}) → login|'unknown' }
 *   `tellsSecret: true` 인 통로는 **받은 비밀번호를 장비에 보냈으면 반드시 onSecret 을 부른다**(접속이 안 됨 · 인증서나 호스트 키에서 멈춤 · VM 이 꺼짐이면 부르지 않는다). 가를 수 없으면 부른다.
 * @param {object} t 대상 — { key, family:'linux'|'windows'|'device', tries:[{account, fp, value}], rootTries?:[{fp, value}],
 *                           probeAccounts:[], want:{root, login, extra:[]}, plan:{[account]:newValue}, opts:{winMode, revert} }
 * @param {'precheck'|'change'} mode
 * @param {{onSent?:(account:string)=>Promise<void>|void, signal?:AbortSignal, pass?:string|null, periodic?:boolean}} [hooks] periodic = 사람이 누르지 않은 실행(주기 재검증 — 20회차 R20-L5: 장부의 굳은 끊김 키로 보내지 않음) pass = 회차의 실행 한 번 표지(19회차 R18-M1 — 장부의 굳은 끊김은 식힘 뒤 실행마다 한 번 · 통로 `holdGate`).
 *   변경 뒤 확인(5단계)은 통로에 `afterSend: true` 를 넘긴다 — 이 회차가 방금 그 대상 · 계정에 보낸 예정 값이다(장부가 막지 않고 결과만 센다 · 묶음 C 약속 fix-C 3절).
 */
export async function runTarget(ch, t, mode, hooks = {}) {
  const t0 = Date.now();
  const attempts = Array.isArray(hooks.attempts) ? hooks.attempts : [];   // 부르는 쪽이 배열을 주면 시한으로 끊겨도 그때까지의 시도가 남는다(시도 예산)
  // 17회차(사용자 결정 P-1): 게스트 계정 장부가 막아 보내지 않은 로그인의 갈래(통로 open 이 돌려준 { why, until } — 처음 것). 결과에 싣는다(값 없음 · 메모용).
  //   그 막힘이 결과를 정했을 때만 싣는다(사유 acct-held — 다른 후보로 들어가 바꿨으면 싣지 않는다).
  let heldInfo = null;
  const noteHeld = (r) => { if (!heldInfo && r?.held && typeof r.held === 'object') heldInfo = { why: r.held.why, until: r.held.until ?? null }; };
  const heldDecided = (reason, extra) => reason === HELD_REASON || (Array.isArray(extra?.accounts) && extra.accounts.some((a) => a?.reason === HELD_REASON));
  // 19회차(사용자 결정 2026-12-24 ② '후보 불일치 + 메모'): 서버가 비밀번호를 묻지 않고 받아 준 계정(SSH 로그인 · su — 'su:<계정>')의 이름 — 사유가 다른 것(후보 불일치 · acct-held)이어도
  //   그 사실이 대상 메모에 남게 결과에 싣는다(값 없음 · 이름만 — runner unaskedMemo · 엣지 정제 sanitize.js).
  const unasked = new Set();
  const out = (state, reason = '', extra = {}) => ({ key: t.key, state, reason, attempts, ms: Date.now() - t0, ...extra, ...(heldInfo && heldDecided(reason, extra) ? { held: heldInfo } : {}), ...(unasked.size ? { unasked: [...unasked] } : {}) });
  const signal = hooks.signal;
  const gone = () => signal?.aborted === true;
  // 시한에 걸려 '판정 못 함' 으로 끝난 걸음 — 보내기 전이다(미변경). '내부 오류 · 제외' 로 적지 않는다.
  const cut = (extra = {}) => out('unreachable', 'timeout', extra);

  // 1) 기존 값 찾기
  let session = null; let login = null; let rejects = 0; let held = 0; let last = t.tries?.length ? '' : 'no-candidate'; const shut = new Map();   // 비밀번호로 들어갈 수 없는 계정 → 까닭
  for (const tr of t.tries || []) {
    if (gone()) return cut({ survey: { login: 'timeout' } });   // 시한 뒤에는 다음 후보를 넣지 않는다(끊긴 통로에 넣으면 시도 기록만 틀어진다)
    if (shut.has(tr.account)) continue;   // 그 계정의 나머지 후보도 같은 답이다
    let r;
    try { r = await ch.open(t, tr.account, tr.value, { signal, pass: hooks.pass, periodic: hooks.periodic === true }); }
    catch (e) { r = { login: classifyLoginError(e, ch.errorKinds || {}) }; }
    if (SHUT.has(r.login)) { shut.set(tr.account, r.login === 'more-auth' && r.unsent === true ? UNSENT_MORE : r.login); if (r.login === 'pw-unasked') unasked.add(tr.account); continue; }
    last = r.login;
    if (r.login === 'ok') { if (tr.fp) attempts.push({ account: tr.account, fp: tr.fp, result: 'ok' }); session = r.session; login = tr; break; }
    if (r.login === 'reject') { attempts.push({ account: tr.account, fp: tr.fp, result: 'reject' }); rejects += 1; continue; }
    // 17회차 P-1: 장부가 그 계정 키를 막아 보내지 않았다 — 시도가 아니다(시도 기록 · 거부 셈에 넣지 않는다). 다른 키(다른 후보 값 · 다른 계정)는 이어서 넣는다.
    if (r.login === 'held') { held += 1; noteHeld(r); continue; }
    if (STOP.has(r.login)) return out('unreachable', STOP_REASON[r.login] || 'network', { survey: { login: r.login } });
  }
  // 거부가 하나도 없었거나, 서버가 어느 값을 맞다고 하면서 다른 인증을 더 요구했다 — ‘맞는 값이 없음’ 이 아니다(틀린 후보가 앞에 하나 있으면 2단계 인증 이야기 없이 ‘후보 불일치’ 로 적혔다 — 재현)
  //   병합(17회차 P-1 × v3.130): 장부가 막아 보내지 않은 후보(held)가 있으면 'more-auth' 가 아닌 한 그 사유(acct-held)를 앞세운다 — 보내지 않은 후보가 남았다(다시 대기로 돌릴 수 있다)
  //   pw-unasked 는 no-password 와 같은 자리다(사용자 결정 2026-12-24 ② — 19회차 PN-L3): 다른 계정의 거부가 실제로 나갔으면 '후보 불일치'(mismatch · auth-reject — 변경 단계 차단기가 센다)이고,
  //   held 가 섞이면 acct-held(풀리는 시각 메모가 실린다). 그 계정이 묻지 않고 받아 줬다는 사실은 대상 메모로 남는다(unasked). 거부 · held 가 없을 때만 사유 pw-unasked(닿지 못함).
  //   (18 ~ 19회차 판은 pw-unasked 를 거부 · held 보다 앞세워 실제로 나간 거부가 상태에 보이지 않았고 차단기 셈에서도 빠졌다 — 재현 R19 C.)
  const shutWhy = [...shut.values()];
  //   20회차(반증 R20-M1 — 재현 · 사용자 결정 2026-12-25 '보내지 않은 것은 뒤로'): more-auth 를 앞세우는 근거는 '서버가 그 값이 맞다고 하면서 다른 인증을 더 요구'(보낸 뒤 부분 성공)다.
  //   첫 대화가 비밀번호와 함께 코드를 물어 **보내지 않고** 끝낸 more-auth(통로 unsent)는 값 판정이 없다 — pw-unasked 와 같은 자리(거부 · held 뒤). 19회차 병합 판은 앞세워
  //   실제로 나간 거부가 '닿지 못함 · more-auth' 에 가려 상태 · 차단기 셈 · held 메모에서 빠졌다.
  const why = shutWhy.includes('more-auth') ? 'more-auth' : rejects || held ? '' : shutWhy.includes('pw-unasked') ? 'pw-unasked' : shutWhy.includes(UNSENT_MORE) ? 'more-auth' : shutWhy[0] || '';
  if (!session && why) return out('unreachable', STOP_REASON[why], { survey: { login: why } });
  // 보내지 않은 후보가 남았다(held) — 거부가 함께 있어도 '후보 불일치' 로 단정하지 않는다(닿지 못함 · 사유 acct-held — 다시 대기로 돌릴 수 있다)
  if (!session) return out(discoveryState({ rejects, last, held }), held ? HELD_REASON : t.budgetHit ? 'budget' : rejects ? 'auth-reject' : (t.tries?.length ? 'network' : 'no-candidate'), { survey: { login: rejects && !held ? 'reject' : 'unknown' } });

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
          // 19회차 PN-M1: su 가 root 비밀번호를 묻지 않고 받아 줬다(빈 비밀번호 + nullok · pam_wheel trust — linux.js trySu) — 그 후보가 맞다는 근거가 아니다.
          //   시도 기록 · rootFp(원장의 이전 값 · 되돌리기 값)에 넣지 않고 그 su 로 승격하지도 않는다(사용자 결정 2026-12-24 ① '묻지 않고 받아 준 세션은 쓰지 않음' 과 같은 뜻 · 어느 후보든 같은 답이다).
          if (s === 'pw-unasked') unasked.add('su:root');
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
    } else if (t.family === 'linux' && survey.escalation === 'none') exclude = unasked.has('su:root') ? 'pw-unasked' : 'no-escalation';   // root 의 su 가 묻지 않고 받아 줬다 — 승격할 길은 있으나 쓰지 않는다(PN-M1 · 사유가 서버 설정을 가리킨다)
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
      await hooks.onSent?.(a);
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
      let v; let how = ''; let bySu = false; let hashDiffer = false; const loginNo = hooks.loginNo?.() || 0;   // 확인을 보내기 직전에 받은 번호 — 이 서버가 앞서 공통 계정을 거부한 기록이 지난 일인지 가른다(credsync.js rejoinShared). 확인한 프로세스 안에서만 뜻이 있다(엣지의 결과에서는 중앙의 정제가 뺀다)
      try {
        if (session.viaManager) v = await ch.validate(t, a, newValue, { signal, pass: hooks.pass, periodic: hooks.periodic === true, afterSend: true });   // 관리자 경유 재설정(ESXi) — 로그인 계정이라는 개념이 없다
        else if (self) { const r = await ch.open(t, a, newValue, { signal, pass: hooks.pass, periodic: hooks.periodic === true, afterSend: true }); v = r.login; if (v === 'held') noteHeld(r); if (r.session) { await r.session.close?.().catch?.(() => {}); } }
        else if (t.family === 'linux' && probe.shells?.[a] === 'nologin' && typeof session.verifyHash === 'function') {
          // 로그인할 수 없는 계정(nologin · false 셸) — su 는 맞는 값이어도 실패한다(인증 뒤 셸이 곧바로 끝난다). 값은 shadow 해시 대조로 확인하고(root 권한 ·
          //   값은 표준 입력), 대조 도구가 없으면 '변경 명령 성공 + 이 명령이 해시를 바꿈' 을 근거로 삼는다 — 어느 쪽인지 사유에 남긴다(로그인 확인이 아니다).
          v = await session.verifyHash({ escalation: survey.escalation, loginPw, rootPw, account: a, value: newValue });
          if (v === 'ok') how = 'nologin-hash';
          else if (v !== 'reject' && ch1.ok && ch1.hashChanged === true && !gone()) { v = 'ok'; how = 'nologin-changed'; }
        }
        else if (t.family === 'linux' && probe.uid !== 0) { bySu = true; v = await session.trySu(a, newValue); }
        else if (t.family === 'linux' && session.trySuDropped) { bySu = true; v = await session.trySuDropped(a, newValue); }   // root 세션 — 권한을 내려서 확인
        else v = await ch.validate(t, a, newValue, { signal, pass: hooks.pass, periodic: hooks.periodic === true, afterSend: true });
      } catch (e) { v = classifyLoginError(e, ch.errorKinds || {}); }
      // 19회차 PN-M1: su 가 새 값을 묻지 않고 받아 줬다('pw-unasked' — linux.js trySu) — '검증됨' 이 아니다(검증 대기 · 사유 pw-unasked). 어느 길이 묻지 않았는지 메모에(값 없음)
      // 20회차(반증 R20-M3 — 재현 · 사용자 결정 2026-12-25 '해시 대조로 확인'): 변경은 root 권한으로 이미 나갔다 — 그 권한으로 shadow 해시를 새 값과 대조한다(nologin 계정과 같은 길 ·
      //   바꾼 값은 PAM 에 보내지 않는다 — 묻지 않는 su 와 무관한 근거 · 승격 방식이 sudo · su 면 승격 비밀번호는 그 승격에 나간다 — 21회차 R21-L7 정정). 19회차 판은 여기서 '검증 대기' 에 머물러 사람이 검증을 눌러도 풀 길이 없었다(저장 계정은 옛 값 그대로).
      //   같으면 변경됨(사유 su-unasked-hash — 로그인 확인이 아님을 밝힌다) · 그 밖은 예전처럼 검증 대기 · pw-unasked.
      if (v === 'pw-unasked' && bySu && typeof session.verifyHash === 'function' && survey.escalation && survey.escalation !== 'none' && !gone()) {
        const h = await session.verifyHash({ escalation: survey.escalation, loginPw, rootPw, account: a, value: newValue }).catch(() => 'unknown');
        //   21회차(반증 R21-L2): '다름' 은 근거로 쓰지 않는다 — 승격 명령이 승격 비밀번호 줄을 읽지 않으면(sudo 의 명령별 NOPASSWD 등 — 추정) 그 줄이 값으로 읽혀 맞는 값이 '다름' 이 되고
        //   되돌리기까지 부른다. '같음' 만 변경됨 · 그 밖은 예전처럼 검증 대기 · pw-unasked(사람이 확인).
        if (h === 'ok') { v = 'ok'; how = 'su-unasked-hash'; } else if (h === 'reject') hashDiffer = true;   // 22회차 R22-L2: '다름' 사실은 사유로 남긴다(되돌리기는 부르지 않음)
      }
      if (v === 'pw-unasked') unasked.add(bySu ? `su:${a}` : a);   // 해시로도 판정하지 못한 것만 메모(해시로 확인됐으면 사유 글이 그 사실을 말한다)
      if (gone() && v !== 'ok') v = 'timeout';           // 시한에 끊긴 확인의 결과(거부처럼 보여도)는 판정이 아니다
      let state = verifyState(v === 'unknown' ? 'error' : v);
      let reason = state === 'check' ? 'verify-reject' : state === 'verify-pending' ? (v === 'unknown' ? 'verify-unknown' : v === 'held' ? HELD_REASON : STOP_REASON[v] || 'network') : how;
      if (hashDiffer && state === 'verify-pending') reason = 'su-unasked-hash-differ';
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
      results.push({ account: a, state, reason, oldFp, ...(state === 'changed' && how !== 'nologin-changed' ? { loginNo } : {}) });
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
 * 이 대상에 **어떤 값을 보냈는가**의 기록 — 통로가 알린 사실만 적는다. 결과(unreachable · timeout …)에서 거꾸로 짐작하던 판은 경유할 계정의 시한 초과 · 비밀번호를 받고 끊는 장비를
 * ‘보내지 않음’ 으로 읽어 주기 재검증이 같은 값을 되풀이했고, vCenter 점검중을 ‘보냈다’ 로 읽어 그 VM 들을 재검증에서 뺐다(모두 재현). 값은 이 호출의 메모리에만 있다.
 */
export function sendLog(t) {
  const sent = new Set(); const id = (x) => `${x.account}\n${x.value}`; const all = [...(t.verify || []), ...(t.via ? [t.via] : [])];
  return {
    accounts: [],   // 지금까지 나온 계정별 판정 — 도중에 끊겨도 앞 계정의 판정이 남는다
    mark: (x) => { sent.add(id(x)); },
    /** 보낸 것으로 적었던 값을 거둔다 — 받는 쪽이 그 값을 읽지 않은 것이 분명할 때만(19회차 PN-M1: su 가 묻지 않고 받아 줌 — 표준 입력의 값 줄이 그대로 남았다). */
    unmark: (x) => { sent.delete(id(x)); },
    /** 어느 값도 보내지 않은 계정들. */
    unsent: () => { const hit = new Set(all.filter((x) => sent.has(id(x))).map((x) => x.account)); return [...new Set(all.map((x) => x.account))].filter((a) => !hit.has(a)); },
  };
}
/** 기록 → 이 대상의 결과(값 없음). */
export function verifyResult(t, log) {
  const states = log.accounts.map((a) => a.state);
  const state = states.includes('check') ? 'check' : states.includes('verify-pending') || states.length < (t.verify || []).length ? 'verify-pending' : 'changed';
  return { key: t.key, state, accounts: [...log.accounts], unsent: log.unsent() };
}

/**
 * 검증만 한다(재개 · 변경 뒤 재검증) — 새 값으로 한 번씩 로그인해 본다. 바꾸지 않는다.
 * @param {object} t { key, verify:[{account, value, direct:boolean}], via?:{account, value}|null, viaRejected?:boolean }
 * @param {{signal?:AbortSignal, log?:ReturnType<typeof sendLog>, pass?:string|null}} [hooks] log = 부르는 쪽이 쥔 기록(도중에 던져도 무엇을 보냈는지 남는다) · pass = 실행 한 번 표지(runTarget 과 같다).
 *   verify · via 항목의 `afterSend: true`(러너 verifyInput — 첫 검증의 보낸 예정 값만)를 통로에 그대로 넘긴다. 재검증 · 원장 값 · 통했던 값의 경유에는 없다.
 * @returns {Promise<{key:string, state:string, accounts:object[], unsent:string[], via?:object, ms:number}>} unsent = 이 서버에 그 값을 **보내지 않은** 계정(부르는 쪽이 ‘보냈는데 확인하지 못함’ 과 가른다)
 */
export async function verifyTarget(ch, t, hooks = {}) {
  const t0 = Date.now();
  const signal = hooks.signal; const log = hooks.log || sendLog(t); const accounts = log.accounts;
  let heldInfo = null;   // 17회차 P-1: 장부가 막아 보내지 않은 열기의 갈래(처음 것 — 메모용 · 값 없음)
  const noteHeld = (r) => { if (!heldInfo && r?.login === 'held' && r.held && typeof r.held === 'object') heldInfo = { why: r.held.why, until: r.held.until ?? null }; };
  const gone = () => signal?.aborted === true;
  const openIsAuth = ch?.openIsAuth !== false; const tells = ch?.tellsSecret === true;
  /** 값 하나를 넣는 호출 하나 — 보냈는지를 기록한다. 알리지 않는 통로는 닿지 못한 것이 아니면 보낸 것으로 본다. 오류는 판정으로 바꿔 돌려준다. */
  //   'held'(17회차 P-1 — 장부가 막아 보내지 않음)는 보낸 것이 아니다(알리지 않는 통로라도).
  const ask = async (x, call, { auth = true } = {}) => {
    let said = false; let r;
    try { r = await call({ signal, onSecret: () => { said = true; }, pass: hooks.pass, periodic: hooks.periodic === true, afterSend: x?.afterSend === true }); } catch (e) { r = { login: classifyLoginError(e, ch.errorKinds || {}) }; }
    if (typeof r === 'string') r = { login: r };
    noteHeld(r);
    if (auth && (said || r?.login === 'ok' || r?.login === 'reject' || (!tells && !['unreachable', 'hostkey', 'no-password', 'pw-unasked', 'held'].includes(r?.login)))) log.mark(x);   // pw-unasked — 비밀번호를 보내기 전에 들어갔다(보내지 않음)
    return r || { login: 'error' };
  };
  const hashDiffer = new Set();   // 23회차(반증 R23-L2): su 가 묻지 않아 해시로 대조했더니 '다름' 인 계정 — 러너가 사유 su-unasked-hash-differ 로 남긴다('모름' 과 구별)
  let viaNo = 0; const judged = (account, l, loginNo) => { const login = gone() && l !== 'ok' ? 'timeout' : LOGIN.includes(l) ? l : 'error'; accounts.push({ account, login, state: verifyState(login), ...(login === 'ok' ? { loginNo } : {}), ...(login === 'pw-unasked' && hashDiffer.has(account) ? { hashDiffer: true } : {}) }); return login; };   // 시한에 끊긴 확인은 판정이 아니다 · ‘모름’ 은 error
  const viaBlocked = t.viaRejected === true;   // 경유 값이 이 서버에서 이미 거부됐다(부르는 쪽 판정) — 경유가 필요한 계정에는 인증을 보내지 않는다
  let via = null;   // 직접 로그인이 안 되는 계정(예: SSH 로 못 들어가는 root)은 로그인 계정으로 들어가 su 로 확인한다. 한 번 연 답(실패 포함)을 뒤 계정이 함께 쓴다 — 계정마다 다시 열지 않는다
  let viaProbe;     // 경유 세션의 점검 결과(셸 종류 · 승격) — nologin 계정을 만났을 때 한 번만 읽는다
  const viaSession = async () => { if (!via) viaNo = hooks.loginNo?.() || 0; if (!via) via = t.via ? await ask(t.via, (o) => ch.open(t, t.via.account, t.via.value, o), { auth: openIsAuth }) : { login: 'error' }; return via; };
  const isVia = (v) => v.direct && openIsAuth && !!t.via && t.via.account === v.account && t.via.value === v.value;
  /**
   * 로그인할 수 없는 계정(nologin 셸)의 값 확인 — su 가 판정하지 못했을 때만. 경유 세션이 root 가 될 수 있으면 shadow 해시와 대조한다(linux.verifyHash).
   * 경유 계정의 값(t.via.value)은 방금 그 계정으로 로그인한 값이라 sudo 에 넣어도 거부가 나올 값이 아니다. su(root 비밀번호) 승격은 여기서 쓸 수 없다(값이 없다).
   */
  // anyShell — 20회차(R20-M3): su 가 묻지 않고 받아 준 계정은 셸과 무관하게 해시로 대조한다(그 su 는 근거가 아니다 · PAM 에 값을 보내지 않는 길)
  const nologinCheck = async (s, v, { anyShell = false } = {}) => {
    if (typeof s.session.verifyHash !== 'function' || typeof s.session.probe !== 'function') return null;
    if (viaProbe === undefined) viaProbe = await s.session.probe([t.via.account, v.account]).catch(() => null);
    if (!viaProbe || (!anyShell && viaProbe.shells?.[v.account] !== 'nologin') || gone()) return null;
    let esc = viaProbe.escalation === 'root' || viaProbe.escalation === 'sudo-nopasswd' ? viaProbe.escalation : null;
    if (!esc && await s.session.trySudo(t.via.value).catch(() => 'error') === 'ok') esc = 'sudo';
    if (!esc || gone()) return null;
    const h = await s.session.verifyHash({ escalation: esc, loginPw: t.via.value, account: v.account, value: v.value }).catch(() => 'unknown');
    return h === 'ok' || h === 'reject' ? h : null;
  };
  /** 확인할 계정 하나 — 판정(login)을 돌려준다. */
  const check = async (v) => {
    // 경유 값이 이미 거부된 서버 — 경유해야 확인되는 계정은 그대로 '검증 대기' 다(같은 거부를 되풀이하지 않고, 경유 없이 그 계정으로 직접 로그인해 보지도 않는다)
    if (!v.direct && viaBlocked) return 'error';
    // 경유(로그인) 계정이 곧 검증 대상이고 값도 같다 — 경유 열기 한 번의 결과가 그 계정의 판정이다(v3.118 2차 S4: 따로 열어 같은 값의 인증이 두 번 나갔다).
    //   열린 접속은 뒤 계정의 확인에 그대로 쓴다(끝에서 닫는다).
    if (isVia(v)) return (await viaSession()).login;
    // 로그인 계정이 아닌 계정을 그 계정으로 직접 로그인해 확인하면, 원격 로그인 권한이 없는 로컬 계정은 영원히 '검증 대기' 다(WinRM) —
    //   로그인 계정으로 먼저 열고 그 안에서 확인한다(통로의 validate 가 열린 로그인을 쓴다). 경유 계정이 안 열리면 직접 로그인으로 내려가지 않는다.
    const inVia = !v.direct && !!t.via && ch.validateNeedsLogin === true;
    if (!inVia && (v.direct || t.family !== 'linux' || !t.via)) {
      // 통로 '열기' 가 그 계정의 인증이 아닌 통로(관리자를 거치는 ESXi — `openIsAuth: false`)는 열기 성공을 로그인 확인으로 쓰지 않는다(v3.116 점검 C1 — 재현:
      //   vCenter 에 '호스트 연결됨' 만 묻고 '변경됨' 을 확정했다). 그 계정으로 직접 로그인하는 길(validate)만 쓰고, 못 하면 '검증 대기' 로 남는다.
      const r = await ask(v, (o) => (v.direct && openIsAuth ? ch.open(t, v.account, v.value, o) : ch.validate(t, v.account, v.value, o)));
      if (r.session) await r.session.close?.();
      return r.login;
    }
    const s = await viaSession();
    if (s.login !== 'ok') return s.login === 'reject' ? 'error' : s.login;        // 경유 계정이 안 맞는 것은 이 계정의 거부가 아니다
    if (inVia) return (await ask(v, (o) => ch.validate(t, v.account, v.value, o))).login;
    log.mark(v);   // su 는 어디서 끊겼는지 가르지 않는다 — 보낸 것으로 본다
    let login;
    try {
      login = t.via.account === 'root' ? await s.session.trySuDropped(v.account, v.value) : await s.session.trySu(v.account, v.value);
      // 19회차 PN-M1: su 가 묻지 않고 받아 줬다 — 그 값은 인증에 쓰이지 않았다(값 줄이 표준 입력에 그대로 남음 · linux.js trySu): '검증됨' 이 아니고(검증 대기 · pw-unasked) 보낸 것도 아니다.
      //   해시 대조로 내려가지 않는다(nologin 계정이 아니다 — su 가 받아 줬다).
      //   20회차(R20-M3 · 사용자 결정 '해시 대조로 확인'): 그 뒤 root 권한이 있으면 shadow 해시로 대조한다(보낸 것으로 적지 않는다 — PAM 에 값이 가지 않는다 · 판정 못 하면 pw-unasked 그대로).
      if (login === 'pw-unasked') { log.unmark(v); if (!gone()) { const h = await nologinCheck(s, v, { anyShell: true }); if (h === 'ok') login = 'ok'; else if (h === 'reject') hashDiffer.add(v.account); } }   // 21회차 R21-L2: '같음' 만 근거 · 23회차 R23-L2: '다름' 은 표지로
      else if (login !== 'ok' && login !== 'reject' && !gone()) login = await nologinCheck(s, v) || login;
    } catch (e) { login = classifyLoginError(e, ch.errorKinds || {}); }
    return login;
  };
  try {
    for (const v of t.verify || []) {
      if (gone()) break;                                 // 시한 — 남은 계정은 넣지 않는다('검증 대기')
      // 'held'(17회차 P-1 — 장부가 막아 보내지 않음)는 judged 가 그대로 둔다(LOGIN 에 있다): 검증 대기이고, 부르는 쪽이 사유(acct-held)를 남긴다. 시도가 아니라 다음 계정은 이어서 본다(STOP 아님).
      const no = hooks.loginNo?.() || 0; const l = await check(v); const login = judged(v.account, l, isVia(v) ? viaNo : no);
      if (STOP.has(login) && login !== 'error') break;   // 닿지 못하면 나머지 계정도 넣지 않는다
    }
    // 앞 계정에서 멈췄어도 경유 열기의 답이 이미 나온 계정은 그 답을 싣는다 — 빼면 통한 계정도 ‘확인 안 됨’ 이 된다
    for (const v of t.verify || []) if (via && isVia(v) && !accounts.some((a) => a.account === v.account)) judged(v.account, via.login, viaNo);
  } finally { try { await via?.session?.close?.(); } catch { /* 이미 닫힘 */ } }
  // 경유 열기의 인증 결과(값 없음): 맞음 · 거부는 부르는 쪽이 시도 기록에 남긴다(v3.118 2차 S4 — 예전에는 경유의 거부가 어디에도 남지 않아 같은 거부를 되풀이했다).
  //   그 계정에 비밀번호만으로 못 들어간 것(SHUT)도 알린다 — 시도 기록에는 남지 않지만, 알리지 않으면 부르는 쪽이 ‘보냈는데 답을 모름’ 으로 붙들어 설정을 되돌린 뒤에도 주기 재검증이 그 서버를 계속 걸렀다(재현)
  const viaOut = t.via && via && (via.login === 'ok' || via.login === 'reject' || SHUT.has(via.login)) ? { via: { account: t.via.account, login: via.login } } : {};
  const heldOut = accounts.some((a) => a.login === 'held') ? { held: heldInfo || { why: null, until: null } } : {};
  return { ...verifyResult(t, log), ...viaOut, ...heldOut, ms: Date.now() - t0 };
}

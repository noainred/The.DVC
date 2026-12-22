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
 *  · **짝(같은 서버의 다른 통로 — `t.twin`, v3.118 · 2차 점검 뒤 재설계)**: '같은 서버' 판정은 주소가 같다는 것뿐이다 — 잘못 이어진 짝에서도 최악이
 *    짝 값은 **후보 뒤**와 **변경 전 확인** 두 곳에서만 쓴다. 불변식(v3.118 3차 점검 뒤 — 사용자 승인): **짝이 있을 때의 결과와 거부 수는 짝이 없을 때보다 나쁘지 않다.**
 *    (a) 후보 **뒤** — 로그인 후보(`twin.login`)와, 승격에 root 비밀번호가 필요할 때의 su 후보(`twin.check` 의 root). 사전 점검이 확인한 후보(`tries` · `rootTries`)를
 *        **먼저 · 하나도 덜지 않고** 넣은 뒤에 한 번씩만 넣고, 맞음 · 거부를 지문과 함께 시도 기록에 남긴다.
 *        **남은 자리**(`twin.left` — 부르는 쪽이 준 '이 서버 · 이 계정이 창 안에서 더 받아도 되는 거부 수')에서 **이 실행이 실제로 만든 거부**를 뺀 것이 1 이상일 때만 넣는다
 *        (짝 값의 시도 · 확인 전부 — `twinRoom`). `left` 가 없으면 짝 값으로는 인증을 한 번도 보내지 않는다.
 *        3차 점검 T1 · T2(재현): 직전 판은 '맨 앞' 이라 잘못 이어진 짝의 값이 거부 1회를 먼저 만들었고, 그 자리를 내려고 부르는 쪽이 맞는 후보를 덜어 서버가 '불일치' 로 끝났다.
 *        **옛 후보로 들어갔으면 그 계정의 짝 값은 이 서버의 값이 아니다**(한 계정의 값은 하나다) — 로그인 계정의 짝 값이 그렇게 반증되면 이 실행에서는 다른 계정의 짝 값 확인도
 *        보내지 않는다(짝이 잘못 이어졌거나 서버가 되돌려졌다 — 예전대로 바꾼다). 옛 root 후보로 su 가 됐으면 root 의 짝 값도 확인하지 않는다.
 *        반대로 **짝 값으로 로그인됐으면**(이 서버에서 그 짝이 증명됐다) root 의 짝 값을 옛 root 후보보다 **먼저** 넣는다 — su 시도의 합은 옛 후보 수(또는 남은 자리)를 넘지 않는다.
 *    (b) 변경 전 확인 — **거부를 분명히 말하는 확인 수단**(`session.confirmStrict` — 통로가 명시한다. 비밀번호를 명시해 su 하는 길)이 있을 때만.
 *        맞으면 **다시 바꾸지 않고** `changed` + 사유 `twin-changed`(onSent 를 부르지 않는다 — 보낸 것이 없다). 거부면 시도 기록에 남기고 예전대로 자기 예정 값으로 바꾼다(`twinMiss`).
 *        수단이 없으면(Windows · nologin 계정 · 관리자 경유 — `ch.validate` 는 거부를 '모름' 으로 돌려준다) **인증 시도를 보내지 않고** 예전대로 바꾼다.
 *        판정 불가(오류 · 닿지 못함)면 그 계정부터 **바꾸지 않고 멈추되**(`twinUnsure` · 사유 `twin-unknown`) 시도 기록에 `unsure` 를 남긴다 — 부르는 쪽이 그 (계정, 지문)을
 *        다음 실행의 확인에서 빼므로(예전대로 바꾼다) 영구 정지가 없다.
 *    이 통로가 스스로 바꾼 계정에 짝의 검증 값이 있었으면 짝 원장의 낡음 표지는 **부르는 쪽(러너)** 이 자기 원장으로 판단해 남긴다(엔진 · 엣지의 말에 기대지 않는다).
 *    짝 값은 `tries` 와 따로 온다 — 이 규칙을 모르는 옛 엣지는 짝 값을 받지 못해 예전 그대로 돈다.
 */
import { classifyLoginError, verifyState, discoveryState, surveyClass, surveyChangeable } from './classify.js';

const STOP = new Set(['unreachable', 'timeout', 'hostkey', 'lockout', 'error']);
const STOP_REASON = { unreachable: 'network', timeout: 'timeout', hostkey: 'hostkey', lockout: 'lockout', error: 'network' };
const RANK = ['reverted', 'check', 'sent', 'verify-pending', 'failed', 'changed'];
const worst = (states) => RANK.find((s) => states.includes(s)) || 'changed';

/**
 * @param {object} ch 통로 — { open(t, account, password, {signal}) → {login, session?}, validate(t, account, password, {signal}) → login|'unknown' }
 * @param {object} t 대상 — { key, family:'linux'|'windows'|'device', tries:[{account, fp, value}], rootTries?:[{fp, value}], twin?:{values:{[account]:string}, fps:{[account]:string}, login:string[], check:string[], left?:{target:number, accounts:{[name:string]:number}}},
 *                           probeAccounts:[], want:{root, login, extra:[]}, plan:{[account]:newValue}, opts:{winMode, revert} }
 * @param {'precheck'|'change'} mode
 * @param {{onSent?:(account:string)=>Promise<void>|void, signal?:AbortSignal}} [hooks]
 */
export async function runTarget(ch, t, mode, hooks = {}) {
  const t0 = Date.now();
  const attempts = Array.isArray(hooks.attempts) ? hooks.attempts : [];   // 부르는 쪽이 배열을 주면 시한으로 끊겨도 그때까지의 시도가 남는다(시도 예산)
  const out = (state, reason = '', extra = {}) => ({ key: t.key, state, reason, attempts, ms: Date.now() - t0, ...extra });
  const signal = hooks.signal;
  const gone = () => signal?.aborted === true;
  // 시한에 걸려 '판정 못 함' 으로 끝난 걸음 — 보내기 전이다(미변경). '내부 오류 · 제외' 로 적지 않는다.
  const cut = (extra = {}) => out('unreachable', 'timeout', extra);

  // 짝(같은 서버의 다른 통로)이 이 작전에서 검증한 값 — 없으면 아무것도 달라지지 않는다
  const tw = t.twin && typeof t.twin === 'object' && t.twin.values && typeof t.twin.values === 'object' ? t.twin : null;
  const twinOf = (a) => (tw && Object.prototype.hasOwnProperty.call(tw.values, a) && typeof tw.values[a] === 'string' && tw.values[a] ? tw.values[a] : null);
  const twinFp = (a) => (tw && tw.fps && typeof tw.fps[a] === 'string' ? tw.fps[a] : '');
  const twinCheck = new Set(tw && Array.isArray(tw.check) ? tw.check : []);
  // 남은 자리(값 없음 — 수만): 이 서버 · 계정이 시도 창 안에서 더 받아도 되는 거부 수. 짝 값의 시도 · 확인은 '이 실행이 만든 거부 + 1' 이 그 안일 때만 보낸다.
  const left = tw && tw.left && typeof tw.left === 'object' ? tw.left : null;
  const leftOf = (name) => { const n = Number(left?.accounts && Object.prototype.hasOwnProperty.call(left.accounts, name) ? left.accounts[name] : 0); return Number.isFinite(n) ? n : 0; };
  let runRej = 0; const runRejBy = new Map();   // 이 실행이 만든 인증 거부(옛 후보 · 짝 값 · 확인 전부)
  const noteRej = (name) => { runRej += 1; runRejBy.set(name, (runRejBy.get(name) || 0) + 1); };
  const twinRoom = (name) => !!left && Number.isFinite(Number(left.target)) && runRej + 1 <= Number(left.target) && (runRejBy.get(name) || 0) + 1 <= leftOf(name);
  const suName = (a) => (t.family === 'linux' && a === 'root' ? 'su:root' : a);   // 시도 기록의 계정 이름(su 로 넣은 root 값은 따로 센다)
  const twinRejected = new Set();   // 이 실행에서 짝 값이 거부된 시도 이름 — 같은 값을 다시 넣지 않는다
  const twinMiss = [];              // 짝 값이 **거부된** 계정 가운데 이 통로가 예전대로 바꾸러 간 것(이름만 — 메모용)
  const twinUnsure = [];            // 짝 값 확인이 판정 불가였던 계정 — 그 계정부터 보내지 않았다
  // 짝 값은 사전 점검이 확인한 후보 **뒤**에 붙인다(같은 값의 후보가 이미 있으면 붙이지 않는다) — 옛 후보로 들어가면 짝 값은 넣지 않는다(첫 성공에서 멈춘다)
  const baseTries = Array.isArray(t.tries) ? t.tries : [];
  const twinTries = (tw && Array.isArray(tw.login) ? tw.login : []).filter((a) => typeof a === 'string' && twinOf(a) && !baseTries.some((x) => x?.account === a && x.value === twinOf(a)))
    .map((a) => ({ account: a, fp: twinFp(a), value: twinOf(a), twin: true }));
  const tries = [...baseTries, ...twinTries];
  const sameAsTwin = (a, tr) => !!tr && (tr.twin === true || (!!twinOf(a) && tr.value === twinOf(a)) || (!!twinFp(a) && !!tr.fp && tr.fp === twinFp(a)));

  // 1) 기존 값 찾기
  let session = null; let login = null; let rejects = 0; let tried = 0; let last = tries.length ? '' : 'no-candidate';
  for (const tr of tries) {
    if (gone()) return cut({ survey: { login: 'timeout' } });   // 시한 뒤에는 다음 후보를 넣지 않는다(끊긴 통로에 넣으면 시도 기록만 틀어진다)
    if (tr.twin && !twinRoom(tr.account)) continue;            // 짝 값을 넣을 자리가 없다 — 넣지 않는다(짝이 없던 때와 같다)
    let r; tried += 1;
    try { r = await ch.open(t, tr.account, tr.value, { signal }); }
    catch (e) { r = { login: classifyLoginError(e, ch.errorKinds || {}) }; }
    last = r.login;
    if (r.login === 'ok') { if (tr.fp) attempts.push({ account: tr.account, fp: tr.fp, result: 'ok' }); session = r.session; login = tr; break; }
    if (r.login === 'reject') { attempts.push({ account: tr.account, fp: tr.fp, result: 'reject' }); rejects += 1; noteRej(tr.account); if (sameAsTwin(tr.account, tr)) twinRejected.add(tr.account); continue; }
    if (STOP.has(r.login)) return out('unreachable', STOP_REASON[r.login] || 'network', { survey: { login: r.login } });
  }
  // 한 번도 넣지 않았다(후보가 없거나 짝 값뿐인데 자리가 없었다) — '넣을 후보 없음' 이다(접속 실패가 아니다)
  if (!session) return out(discoveryState({ rejects, last: tried ? last : 'no-candidate' }), t.budgetHit ? 'budget' : rejects ? 'auth-reject' : (tried ? 'network' : 'no-candidate'), { survey: { login: rejects ? 'reject' : 'unknown' } });

  try {
    if (gone()) return cut({ survey: { login: 'timeout' } });
    // 2) 점검(읽기 전용)
    const probeAccounts = [...new Set([...(t.family === 'linux' ? ['root'] : []), login.account, ...(t.probeAccounts || []), ...(t.want?.extra || [])])];
    const probe = await session.probe(probeAccounts).catch(() => null);
    const survey = { login: 'ok', family: t.family, account: login.account, fp: login.fp, escalation: null, isAdmin: null, isDc: null, isLocal: {}, builtinAdmin: '', domain: null };
    let loginPw = login.value; let rootPw = ''; let rootFp = '';
    // 로그인 계정의 짝 값이 반증됐다(옛 후보로 들어갔는데 짝이 그 계정에 다른 값을 갖고 있다) — 이 실행에서는 짝 값을 어디에도 넣지 않는다(확인 포함)
    //   짝이 그 계정의 값을 갖고 있는지는 지문(`twin.fps` — 값을 싣지 않은 계정도 지문은 온다)으로 본다.
    const twinHas = !!twinOf(login.account) || !!twinFp(login.account);
    const twinProven = twinHas && sameAsTwin(login.account, login);   // 짝 값으로 들어갔다 — 이 서버에서 그 짝이 증명됐다
    const twinOff = twinHas && !twinProven;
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
        // 짝이 검증한 root 값은 옛 root 후보 **뒤**에 넣는다(같은 값의 옛 후보가 있으면 따로 넣지 않는다) — 옛 후보는 받은 대로 전부 먼저 넣는다(덜지 않는다).
        //   **짝 값으로 로그인된 서버**(이 서버에서 그 짝이 증명됐다)이고 짝이 root 의 값도 갖고 있을 때만 순서가 바뀐다: 짝의 root 값을 먼저 넣고, 옛 root 후보는
        //   남은 자리가 있을 때만 넣는다 — 그 서버의 root 는 짝이 바꾼 값이지 옛 후보가 아니다(옛 후보를 그대로 넣으면 올바른 짝에서 거부가 짝이 없을 때보다 1회 는다).
        const baseRoot = Array.isArray(t.rootTries) ? t.rootTries : [];
        const twinRoot = !twinOff && twinCheck.has('root') && twinOf('root') && !baseRoot.some((x) => x?.value === twinOf('root')) ? [{ fp: twinFp('root'), value: twinOf('root'), twin: true }] : [];
        const provenRoot = twinProven && !!twinFp('root');
        for (const rt of provenRoot ? [...twinRoot, ...baseRoot] : [...baseRoot, ...twinRoot]) {           // root 후보 — 이것도 시도 예산 안의 목록이다
          if (gone()) break;
          if ((rt.twin || (provenRoot && rt.value !== twinOf('root'))) && !twinRoom('su:root')) continue;
          const s = await session.trySu('root', rt.value).catch(() => 'error');
          // su 로 넣은 root 값은 'su:root' 로 따로 적는다 — SSH 의 root 로그인 거부(PermitRootLogin no)는 값이 틀렸다는 뜻이 아니어서 섞으면 안 된다
          if (s === 'ok') { attempts.push({ account: 'su:root', fp: rt.fp, result: 'ok' }); esc = 'su'; rootPw = rt.value; rootFp = rt.fp; break; }
          if (s === 'reject') { attempts.push({ account: 'su:root', fp: rt.fp, result: 'reject' }); noteRej('su:root'); if (rt.twin || (twinOf('root') && rt.value === twinOf('root'))) twinRejected.add('su:root'); continue; }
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
    /**
     * 그 계정에 그 값이 들어 있는지 확인한다(로그인 경로에 맞춰 — H5). **변경 뒤의 검증 전용**이다 — 변경 전의 짝 값 확인은 이 길을 쓰지 않는다
     * (거부를 '모름' 으로 돌려주는 수단이 섞여 있다 — v3.118 2차 점검: 그 수단으로 짝 값을 확인해 영구 정지가 됐다). 던질 수 있다(부르는 쪽이 분류).
     * @param {object} ch1 방금 보낸 변경 명령의 결과
     * @returns {Promise<{v:string, how:string}>}
     */
    const confirmValue = async (a, value, self, ch1) => {
      let v; let how = '';
      if (session.viaManager) v = await ch.validate(t, a, value, { signal });   // 관리자 경유 재설정(ESXi) — 로그인 계정이라는 개념이 없다
      else if (self) { const r = await ch.open(t, a, value, { signal }); v = r.login; if (r.session) { await r.session.close?.().catch?.(() => {}); } }
      else if (t.family === 'linux' && probe.shells?.[a] === 'nologin' && typeof session.verifyHash === 'function') {
        // 로그인할 수 없는 계정(nologin · false 셸) — su 는 맞는 값이어도 실패한다(인증 뒤 셸이 곧바로 끝난다). 값은 shadow 해시 대조로 확인하고(root 권한 ·
        //   값은 표준 입력), 대조 도구가 없으면 '변경 명령 성공 + 이 명령이 해시를 바꿈' 을 근거로 삼는다 — 어느 쪽인지 사유에 남긴다(로그인 확인이 아니다).
        v = await session.verifyHash({ escalation: survey.escalation, loginPw, rootPw, account: a, value });
        if (v === 'ok') how = 'nologin-hash';
        else if (v !== 'reject' && ch1?.ok && ch1.hashChanged === true && !gone()) { v = 'ok'; how = 'nologin-changed'; }
      }
      else if (t.family === 'linux' && probe.uid !== 0) v = await session.trySu(a, value);
      else if (t.family === 'linux' && session.trySuDropped) v = await session.trySuDropped(a, value);   // root 세션 — 권한을 내려서 확인
      else v = await ch.validate(t, a, value, { signal });
      return { v, how };
    };
    // 알고 남긴 한계(3차 점검 T8): 비밀번호 없이 su 가 통과하는 서버(pam 설정 등)에서는 confirmStrict 가 틀린 짝 값에도 'ok' 를 돌려준다 — 여기서 가릴 수단이 없다(고치지 않았다).
    // 짝 값의 변경 전 확인에 쓸 수 있는가 — 통로가 '거부를 분명히 말한다' 고 명시한 수단(session.confirmStrict)이 있고, 그 수단이 통하는 계정일 때만.
    //   nologin 셸 계정은 맞는 값이어도 su 가 실패한다(거부를 말하지 못한다) · 관리자 경유 통로는 그 계정으로 인증하는 길이 아니다.
    const strictOk = (a) => typeof session.confirmStrict === 'function' && !session.viaManager && !(t.family === 'linux' && probe.shells?.[a] === 'nologin');
    for (const a of order) {
      if (gone()) break;                                 // 시한 — 이 계정부터는 보내지 않는다(아래에서 '손대지 않음' 으로 남는다)
      const self = a === login.account;
      const newValue = t.plan[a];
      // 짝(다른 통로)이 이 작전에서 검증한 값이 이미 들어 있는가 — 맞으면 다시 바꾸지 않는다(보내지 않았으므로 onSent 도 부르지 않는다)
      const tv = twinOf(a);
      if (tv) {
        let hit = false;
        if (self) hit = login.value === tv;                              // 방금 그 값으로 로그인했다
        else if (a === 'root' && rootPw) hit = rootPw === tv;           // 방금 su 가 된 값이 root 의 값이다 — 같으면 이미 바뀐 것이고, 다르면 짝 값은 이 서버의 값이 아니다(확인을 보내지 않는다)
        else if (!twinOff && twinCheck.has(a) && !twinRejected.has(suName(a)) && strictOk(a) && twinRoom(suName(a))) {
          // 거부를 분명히 말하는 수단으로만 확인한다(통로가 명시 — confirmStrict). 없으면 확인 자체를 보내지 않는다(아래에서 예전대로 바꾼다).
          let c;
          try { c = await session.confirmStrict(a, tv, { root: probe.uid === 0 }); } catch { c = 'error'; }
          // 3차 점검 T6(재현): 예전에는 시한을 **먼저** 봐서, 확인이 거부를 돌려준 순간 시한이 지나면 그 거부가 시도 기록에서 빠졌다(서버는 인증 실패를 이미 셌다).
          //   결과(맞음 · 거부 · 판정 불가)를 먼저 기록하고 그 뒤에 시한을 본다. 시한에 끊긴 '판정 불가' 도 남긴다 — 확인이 매번 시한까지 걸리는 서버가 영영 멈추지 않게.
          const late = gone();
          if (c === 'ok') { hit = true; if (twinFp(a)) attempts.push({ account: suName(a), fp: twinFp(a), result: 'ok' }); }
          else if (c === 'reject') { attempts.push({ account: suName(a), fp: twinFp(a), result: 'reject' }); twinRejected.add(suName(a)); noteRej(suName(a)); }
          // 맞는지 거부인지 가리지 못했다 — '맞지 않음' 으로 넘겨짚어 다시 바꾸지 않는다(이미 다른 통로가 바꾼 값일 수 있다). 이 계정부터 멈춘다.
          //   시도 기록에 'unsure' 를 남긴다 — 부르는 쪽이 다음 실행에서 이 (계정, 지문)의 확인을 빼고 예전대로 바꾼다(영구 정지 없음).
          else { if (twinFp(a)) attempts.push({ account: suName(a), fp: twinFp(a), result: 'unsure' }); if (!late) twinUnsure.push(a); break; }
          if (late && c !== 'ok') break;                                 // 시한에 끊긴 확인은 판정이 아니다 — 이 계정부터는 보내지 않는다(멈춘 까닭은 시한이다)
        }
        if (hit) { results.push({ account: a, state: 'changed', reason: 'twin-changed', oldFp: null }); continue; }
        if (twinRejected.has(suName(a)) || (self && twinRejected.has(a))) twinMiss.push(a);
      }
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
      let v; let how = '';
      try { ({ v, how } = await confirmValue(a, newValue, self, ch1)); }
      catch (e) { v = classifyLoginError(e, ch.errorKinds || {}); }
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
    const tm = { ...(twinMiss.length ? { twinMiss } : {}), ...(twinUnsure.length ? { twinUnsure } : {}) };
    if (unsure) return out('sent', unsure.reason || 'timeout', { survey, accounts: results, sentAccounts: [unsure.account], ...tm });
    // 시한이 지났고 아무것도 보내지 않았다 — 미변경
    if (gone() && !results.length) return cut({ survey });
    // 짝 값을 확인하지 못해 첫 계정부터 멈췄다 — 이 서버에는 아무것도 보내지 않았다(미변경 · 예정 값은 그대로 — 다시 대기로 돌리면 그 확인을 빼고 예전대로 바꾼다)
    if (twinUnsure.length && !results.length) return out('failed', 'twin-unknown', { survey, ...tm });
    const done = new Set(results.map((r) => r.account));
    for (const a of order) if (!done.has(a) && !locked.has(a)) results.push({ account: a, state: 'pending', reason: '', oldFp: null });   // 손대지 않은 계정
    if (!results.length && locked.size) return out('excluded', 'account-locked', { survey });   // 바꿀 계정이 전부 잠겨 있다
    const touched = results.filter((r) => r.state !== 'pending');
    const state = worst(touched.map((r) => r.state));
    const partial = results.some((r) => r.state === 'pending') || touched.some((r) => r.state !== 'changed');
    // 시한 때문에 뒤 계정을 보내지 못했다(앞 계정은 바뀌고 확인됨) — '확인 필요(새 값 거부)' 가 아니라 '일부만 바뀜' 이다(다시 대기로 돌리면 남은 계정만 바꾼다)
    //   짝 값을 확인하지 못해 뒤 계정을 보내지 않은 경우도 같다(앞 계정은 바뀌고 확인됨 · 남은 계정은 손대지 않음).
    if ((gone() || twinUnsure.length) && state === 'changed' && partial) return out('failed', 'partial-left', { survey, accounts: results, ...tm });
    // '변경됨' 인데 사람이 알아야 할 것이 있으면 사유로 남긴다(값 없음): 로그인으로 확인하지 못한 계정(nologin) · 건너뛴 잠긴 계정. 계정별 내용은 accounts · survey.skippedAccounts.
    const memo = state === 'changed' && !partial
      ? (touched.some((r) => r.reason === 'nologin-changed') ? 'nologin-changed' : locked.size ? 'account-locked' : touched.some((r) => r.reason === 'twin-changed') ? 'twin-changed' : touched.some((r) => r.reason === 'nologin-hash') ? 'nologin-hash' : '')
      : '';
    return out(state === 'changed' && partial ? 'check' : state, memo || (state === 'changed' ? '' : touched.find((r) => r.state === state)?.reason) || '', { survey, accounts: results, ...tm });
  } finally {
    try { await session.close?.(); } catch { /* 이미 닫힘 */ }
  }
}

/**
 * 검증만 한다(재개 · 변경 뒤 재검증) — 새 값으로 한 번씩 로그인해 본다. 바꾸지 않는다.
 * @param {object} t { key, verify:[{account, value, direct:boolean}], via?:{account, value}|null, viaRejected?:boolean }
 */
export async function verifyTarget(ch, t, hooks = {}) {
  const t0 = Date.now();
  const signal = hooks.signal;
  const accounts = [];
  const gone = () => signal?.aborted === true;
  const openIsAuth = ch?.openIsAuth !== false;
  const viaBlocked = t.viaRejected === true;   // 경유 값이 이 서버에서 이미 거부됐다(부르는 쪽 판정) — 경유가 필요한 계정에는 인증을 보내지 않는다
  let via = null;   // 직접 로그인이 안 되는 계정(예: SSH 로 못 들어가는 root)은 로그인 계정으로 들어가 su 로 확인한다
  let viaProbe;     // 경유 세션의 점검 결과(셸 종류 · 승격) — nologin 계정을 만났을 때 한 번만 읽는다
  const viaSession = async () => {
    if (via) return via;
    const r = t.via ? await ch.open(t, t.via.account, t.via.value, { signal }) : { login: 'error' };
    via = r; return r;
  };
  /**
   * 로그인할 수 없는 계정(nologin 셸)의 값 확인 — su 가 판정하지 못했을 때만. 경유 세션이 root 가 될 수 있으면 shadow 해시와 대조한다(linux.verifyHash).
   * 경유 계정의 값(t.via.value)은 방금 그 계정으로 로그인한 값이라 sudo 에 넣어도 거부가 나올 값이 아니다. su(root 비밀번호) 승격은 여기서 쓸 수 없다(값이 없다).
   */
  const nologinCheck = async (s, v) => {
    if (typeof s.session.verifyHash !== 'function' || typeof s.session.probe !== 'function') return null;
    if (viaProbe === undefined) viaProbe = await s.session.probe([t.via.account, v.account]).catch(() => null);
    if (!viaProbe || viaProbe.shells?.[v.account] !== 'nologin' || gone()) return null;
    let esc = viaProbe.escalation === 'root' || viaProbe.escalation === 'sudo-nopasswd' ? viaProbe.escalation : null;
    if (!esc && await s.session.trySudo(t.via.value).catch(() => 'error') === 'ok') esc = 'sudo';
    if (!esc || gone()) return null;
    const h = await s.session.verifyHash({ escalation: esc, loginPw: t.via.value, account: v.account, value: v.value }).catch(() => 'unknown');
    return h === 'ok' || h === 'reject' ? h : null;
  };
  try {
    for (const v of t.verify || []) {
      if (gone()) break;                                 // 시한 — 남은 계정은 넣지 않는다(아래에서 '검증 대기')
      let login;
      // 경유 값이 이미 거부된 서버 — 경유해야 확인되는 계정은 그대로 '검증 대기' 다(같은 거부를 되풀이하지 않고, 경유 없이 그 계정으로 직접 로그인해 보지도 않는다)
      if (!v.direct && viaBlocked) { accounts.push({ account: v.account, login: 'error', state: verifyState('error') }); continue; }
      try {
        if (v.direct && openIsAuth && t.via && t.via.account === v.account && t.via.value === v.value) {
          // 경유(로그인) 계정이 곧 검증 대상이고 값도 같다 — 경유 열기 한 번의 결과가 그 계정의 판정이다(v3.118 2차 S4: 따로 열어 같은 값의 인증이 두 번 나갔다).
          //   열린 접속은 뒤 계정의 확인에 그대로 쓴다(끝에서 닫는다).
          login = (await viaSession()).login;
        } else if (!v.direct && t.via && ch.validateNeedsLogin === true) {
          // 로그인 계정이 아닌 계정을 그 계정으로 직접 로그인해 확인하면, 원격 로그인 권한이 없는 로컬 계정은 영원히 '검증 대기' 다(WinRM) —
          //   로그인 계정으로 먼저 열고 그 안에서 확인한다(통로의 validate 가 열린 로그인을 쓴다). 경유 계정이 안 열리면 직접 로그인으로 내려가지 않는다.
          const s = await viaSession();
          if (s.login !== 'ok') login = s.login === 'reject' ? 'error' : s.login;
          else login = await ch.validate(t, v.account, v.value, { signal });
        } else if (v.direct || t.family !== 'linux' || !t.via) {
          // 통로 '열기' 가 그 계정의 인증이 아닌 통로(관리자를 거치는 ESXi — `openIsAuth: false`)는 열기 성공을 로그인 확인으로 쓰지 않는다(v3.116 점검 C1 — 재현:
          //   vCenter 에 '호스트 연결됨' 만 묻고 '변경됨' 을 확정했다). 그 계정으로 직접 로그인하는 길(validate)만 쓰고, 못 하면 '검증 대기' 로 남는다.
          const r = v.direct && openIsAuth ? await ch.open(t, v.account, v.value, { signal }) : { login: await ch.validate(t, v.account, v.value, { signal }) };
          if (r.session) await r.session.close?.();
          login = r.login;
        } else {
          const s = await viaSession();
          if (s.login !== 'ok') login = s.login === 'reject' ? 'error' : s.login;        // 경유 계정이 안 맞는 것은 이 계정의 거부가 아니다
          else {
            login = t.via.account === 'root' ? await s.session.trySuDropped(v.account, v.value) : await s.session.trySu(v.account, v.value);
            if (login !== 'ok' && login !== 'reject' && !gone()) login = await nologinCheck(s, v) || login;
          }
        }
      } catch (e) { login = classifyLoginError(e, ch.errorKinds || {}); }
      if (gone() && login !== 'ok') login = 'timeout';   // 시한에 끊긴 확인은 판정이 아니다
      if (login === 'unknown' || !['ok', 'reject', 'unreachable', 'timeout', 'hostkey', 'lockout', 'error'].includes(login)) login = 'error';
      accounts.push({ account: v.account, login, state: verifyState(login) });
      if (STOP.has(login) && login !== 'error') break;   // 닿지 못하면 나머지 계정도 넣지 않는다
    }
  } finally { try { await via?.session?.close?.(); } catch { /* 이미 닫힘 */ } }
  const states = accounts.map((a) => a.state);
  const state = states.includes('check') ? 'check' : states.includes('verify-pending') || accounts.length < (t.verify || []).length ? 'verify-pending' : 'changed';
  // 경유 열기의 인증 결과(맞음 · 거부만 — 값 없음): 부르는 쪽이 시도 기록에 남긴다(v3.118 2차 S4 — 예전에는 경유의 거부가 어디에도 남지 않아 같은 거부를 되풀이했다)
  const viaOut = t.via && via && (via.login === 'ok' || via.login === 'reject') ? { via: { account: t.via.account, login: via.login } } : {};
  return { key: t.key, state, accounts, ...viaOut, ms: Date.now() - t0 };
}

/**
 * bmusage/onboard/connTest.js — 저장된 OS 등록 항목 연결 시험(7b단계). 라우트 밖에 둔다 — 라우트 파일은 접속 자격 원본을 만지지 않는다(소스 스윕).
 *  · 주소는 **저장값**(v2.480 — 호출부가 id 로 찾은 항목을 넘긴다) · 자격 해석은 폴러와 같은 refs.resolveOsAuth · 한 번(재시도 없음) · 짧은 시한.
 *  · 결과에 비밀 · 출력 원문을 싣지 않는다(종류 · 짧은 문구 · OS 이름 꼴만).
 */
/**
 * 저장 항목 연결 시험(한 번 · 짧은 시한). 결과에 비밀 · 출력 원문을 싣지 않는다(종류 · 짧은 문구만).
 * v3.24 반증 F7: 키 · 공통 계정 사용 기록과 **로그인 거부의 처리**(그 서버만 · 계정 전체)를 여기서 한 번 한다(sshaccess/outcome — 온보딩 연결 시험 라우트 · 서버 접속 화면이 같은 본체).
 * @param {{by?:string, names?:boolean, here?:{uses:boolean, off?:boolean}}} o  names · here — 거부를 말하는 글(outcome.outcomeText). here 를 주지 않으면 등록된 서버의 지금 형편대로 말한다(outcome.hereOf). names 는 설정 소유자의 화면만 켠다: 이 결과는 범위 계정의 응답에도 그대로 실린다
 * @returns {Promise<object>} { ok, kind, reason, … , refusedHere?, accountStopped? } — 공통 계정의 거부가 이 서버만의 일이었는지(다른 서버로 확인함) 계정을 멈췄는지
 */
export async function testSavedOs(s0, { by = '', names = false, here = null } = {}) {
  const { resolveOsAuth, leftAccount } = await import('./refs.js');
  const { loginStart, noteLineOk } = await import('../../sshaccess/accountTrust.js');
  const a = resolveOsAuth(s0, { feature: 'conn-test', ignoreRefused: true });   // v3.9.0: 사람이 누르는 연결 시험 — 허용 기능과 무관(폴더 · 사용 중지는 본다). 이 서버가 공통 계정을 거부한 기록은 넘는다 — 서버 쪽을 고친 뒤 확인하는 길이다(통하면 기록이 지워진다)
  if (!a.ok) return { ok: false, kind: 'auth-unresolved', reason: a.error };
  if (a.authKind === 'none') return { ok: false, kind: 'no-secret', reason: '인증 수단이 없습니다 — 키를 고르거나 비밀번호를 입력하세요.' };
  const started = loginStart(); let { passwordSent, loggedIn, ...r } = await testOnce(s0, a);
  // 서버 자기 비밀번호로 성공했다 — 그 비밀번호의 정지를 푼다(키만 있는 계정 + 비밀번호 고정처럼 스토리지 수집이 허용되지 않은 서버는 ‘지금 수집’ 으로 풀 수 없었다 — 재현). 기록의 자격이 다르면 그대로다(authGuard notMine).
  if (r.ok && a.authKind === 'password' && !(a.accountId && a.secretVersion != null)) {
    const { bmstorNoteManualAuth } = await import('../../bmstor/poller.js');
    bmstorNoteManualAuth({ ...s0, username: a.username, password: a.password }, { ok: true, feature: 'conn-test' });
    if (a.splitOf) noteLineOk(s0, a.splitOf, started);
  }
  if (a.keyFingerprint || a.accountId) {
    const { noteCredOutcome, outcomeText, hereOf } = await import('../../sshaccess/outcome.js');
    const moved = !r.ok && leftAccount({ ...s0, keyFingerprint: a.keyFingerprint, credAccountId: a.accountId });   // 시험하는 사이 이 서버의 비밀번호만 바뀌었다(일괄 변경) — 그 거부로 공통 계정을 멈추지 않는다
    const n = await noteCredOutcome({ ...s0, keyFingerprint: a.keyFingerprint, keyName: a.keyName, credAccountId: a.accountId, credAccountName: a.accountName, ...(a.secretVersion != null ? { credVersion: a.secretVersion } : {}) },
      { ok: !!r.ok, rejected: !r.ok && r.kind === 'auth-rejected', code: r.ok ? 'ok' : r.kind, feature: 'conn-test', trigger: 'manual', by, started, passwordSent: passwordSent === true, loggedIn: loggedIn === true, moved });
    const { bmServerRawOf } = await import('../../bmstor/registry.js');
    const say = (x) => outcomeText(x, { names, said: true, ...(here || hereOf(s0.id ? bmServerRawOf(s0.id) : s0, a.accountId)) });   // 다시 읽는다 — 확인하는 사이 일괄 변경이 이 서버만의 비밀번호를 두었을 수 있다
    if (n.unsure) r = { ...r, ...(n.accountStopped ? { accountStopped: true } : {}), reason: `${r.reason}${say(n)}` };   // 누른 탓에 그 서버의 수집이 쉰다(또는 계정이 멈췄다) — 말하지 않으면 왜 멈췄는지 모른다
    else if (n.old) r = { ...r, reason: `로그인이 거부됐습니다.${say(n)}` };   // 기록하지 않은 거부 — ‘인증 정지 후보’ 라고 하면 하지 않을 일을 하게 한다
    else if (moved && r.kind === 'auth-rejected') r = { ...r, reason: '로그인이 거부됐습니다. 그 사이 이 서버가 쓰는 계정이나 비밀번호가 바뀌어 기록하지 않았습니다 — 다시 눌러 보세요.' };
    else if (n.refusedHere || n.accountStopped) r = { ...r, ...(n.refusedHere ? { refusedHere: true } : { accountStopped: true }), reason: `공통 계정의 로그인이 거부됐습니다(다시 시도하지 않습니다).${say(n)}` };
  }
  return r;
}

async function testOnce(s0, a) {
  const { withSsh } = await import('../../proxy/sshExec.js');
  const { isAuthFailureText, isPeerRejectText } = await import('../../util/authGuard.js'); const { loginTimeoutMs } = await import('../../sshaccess/loginOnce.js');
  const t0 = Date.now(); let sent = false; let logged = false;   // sent 이고 logged 가 아니면 비밀번호를 보낸 뒤 판정을 받지 못했다(passwordSent) — 거부였을 수 있다
  const { pwUnprovenLogin } = await import('../../sshaccess/loginMark.js'); const { PW_UNASKED_REASON } = await import('../../sshaccess/loginOnce.js'); let unproven = false;
  try {
    const out = await withSsh({ host: String(s0.host), port: Number(s0.port) || 22, username: a.username, password: a.password || '', privateKey: a.privateKey, passphrase: a.passphrase, readyTimeout: loginTimeoutMs(), singlePasswordAttempt: true, onPasswordSent: () => { sent = true; } },
      async ({ exec }) => { logged = true; unproven = pwUnprovenLogin({ privateKey: a.privateKey, sent }); return unproven ? null : exec('uname -s', 10_000); });
    // 서버가 비밀번호를 받기 전에 로그인을 받아 줬다(loginMark.js) — 연결 시험은 저장한 비밀번호를 확인하는 것이다: 성공이 아니다(정지를 풀지 않고 · 공통 계정 판정은 닿지 못함 — loginOnce 와 같은 꼴)
    if (unproven) return { ok: false, kind: 'pw-unasked', authKind: a.authKind, reason: PW_UNASKED_REASON };
    const os = String(out?.stdout || '').trim().slice(0, 32);
    return { ok: true, kind: 'ok', authKind: a.authKind, os: /^[A-Za-z0-9_.-]{1,32}$/.test(os) ? os : '', ms: Date.now() - t0 };
  } catch (e) {
    const msg = String(e?.message || e);
    if (isPeerRejectText(msg)) return { ok: false, kind: 'hostkey', authKind: a.authKind, reason: '호스트키를 신뢰하지 않아 끊었습니다 — 설정 › 장비 신뢰에서 지문을 확인 · 승인하세요(무음 신뢰 없음).' };
    if (!logged && isAuthFailureText(msg)) return { ok: false, kind: 'auth-rejected', authKind: a.authKind, reason: '인증이 거부됐습니다 — 인증 정지 후보입니다(자동 재시도 없음 · 주기 수집은 이미 멈춰 있지 않으면 다음 거부에서 멈춥니다). 키 · 계정을 확인하세요.' };
    return { ok: false, kind: 'connect', authKind: a.authKind, reason: `${logged ? '로그인은 됐지만 명령을 실행하지 못했습니다' : '접속하지 못했습니다'}(${msg.replace(/\s+/g, ' ').slice(0, 120)})`, ...(logged ? { loggedIn: true } : sent ? { passwordSent: true } : {}) };
  }
}


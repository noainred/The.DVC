/**
 * sshaccess/loginOnce.js — 공통 계정으로 서버 한 대에 **한 번** 로그인해 보기(본체 하나 — 서버 접속 화면의 확인들 · 거부를 본 뒤 다른 서버로 확인하기).
 * 판정 · 기록은 하지 않는다(부르는 쪽 — service.js · accountTrust.js). accountTrust 가 정적으로 들이므로 service · accountGate · readServer 는 여기서 정적으로 들이지 않는다(순환).
 */
import * as REFS from '../bmusage/onboard/refs.js';
import { pwUnprovenLogin, noPwLoginText, pwUnsentWhy, NO_PW_LOGIN } from './loginMark.js';
import * as ST from './state.js';
import { bmServerRawOf } from '../bmstor/registry.js';
import { reqTimeoutMs } from '../util/envTimeout.js';
import { accountById } from '../bmusage/onboard/keyStore.js';
import { isWithheld } from '../util/sendGuard.js';
/** 서버가 비밀번호를 묻지 않고 로그인을 받아 준 연결 시험 · 확인 로그인의 글(값 · 숫자 없음). */
export const PW_UNASKED_REASON = '서버가 비밀번호를 묻지 않고 로그인을 받아 줬습니다(빈 비밀번호 허용이나 질문 없는 PAM) — 저장한 비밀번호가 맞는지 확인하지 못했습니다. sshd 와 PAM 설정을 확인하세요.';
/** 19회차 PN-L8: 키 로그인인데 서버가 키를 받기 전에 로그인을 받아 줬다(none 수락) — 키가 맞는지 · 설치됐는지 확인하지 못했다. */
export const KEY_UNASKED_REASON = '서버가 키를 받기 전에 로그인을 받아 줬습니다(빈 비밀번호 허용이나 질문 없는 PAM) — 이 키가 맞는지 · 서버에 설치됐는지 확인하지 못했습니다. sshd 와 PAM 설정을 확인하세요.';
/** 묻지 않고 받아 준 로그인의 사유(키 · 비밀번호). */
export const unaskedReason = (privateKey) => (privateKey ? KEY_UNASKED_REASON : PW_UNASKED_REASON);

const t = (v, max = 256) => (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, max).trim();

/**
 * 로그인 답을 기다리는 시한(ms) — 수집 둘(bm-storage · bm-usage)의 시한 설정 가운데 긴 것. 여기만 짧으면 수집은 되는 고지연 서버가 확인에서는 ‘보냈는데 답 모름’ 이 되고, 그것은 계정 전체를 멈추는 답이다.
 *   끝은 2분 — 확인하는 동안 그 계정으로 가는 접속이 모두 기다린다.
 */
export const loginTimeoutMs = (env = process.env) => Math.min(120_000, Math.max(15_000, reqTimeoutMs(env.BMSTOR_SSH_TIMEOUT_MS, 15_000), reqTimeoutMs(env.BMUSAGE_SSH_TIMEOUT_MS, 15_000)));

/**
 * 공통 계정 하나로 저장된 서버 주소에 **한 번** 로그인해 본다(한 대 먼저 확인 · 한 대로 다시 확인 · 거부를 확인하러 가는 로그인). 자동 재시도 없음(계정 잠금 방지).
 * 주소는 등록부 저장값 — 요청 주소를 받지 않는다(v2.480). 자격은 resolveOsAuth 하나로(법인 사용 중지 · 바꿔치기 · 폴더 · OS 계열을 같은 판정으로 본다).
 * @param {object} s  등록부 원본 서버
 * @param {{accountId:string, auth?:''|'password', ignoreAccountStop?:boolean, candidate?:{username:string, password?:string, keyRef?:string, privateKey?:string, passphrase?:string, corps?:string[]}|null, maySend?:(() => boolean)|null}} o
 * @returns {Promise<{ok:boolean, kind:string, pwState:'unsent'|'sent'|'rejected'|'accepted', moreAuth?:true, asksAgain?:true, reason?:string, notSent?:true}>} notSent — 자격 해석이 막아 **접속하지 않았다**(정지 · 사용 중지 · 키 없음 …). 접속한 것이 아니므로 사용 기록 · 확인 순서에 세지 않는다(outcome.js)
 *        pwState — 그 로그인에서 **보낸 비밀번호 답들이 어떻게 됐는가**(답마다 있다 · 로그인 한 번에 두 번까지 답할 수 있다): 보내지 않았다(접속하지 못함 · 서버가 비밀번호 로그인을 받지 않음 · 키로 로그인) ·
 *          보낸 답 가운데 결말을 모르는 것이 있다 · 거부됐다 · **모두** 받아들여졌다(그 뒤가 실패했어도). 비밀번호를 받아들인 서버가 두 번째 인증을 ‘Password: ’ 로 물어 한 번 더 답했으면 받아들여진 것이 아니다 —
 *          그 답은 2단계의 틀린 답으로 셌을 수 있고, ‘받아들임’ 으로 보고 다음 서버로 가면 물은 서버 수만큼 쌓인다(6E 반증 R1 — 세 대에 나갔다).
 *          kind 'auth-rejected' 만 보면 2단계 인증을 더 요구한 서버까지 ‘새 비밀번호를 거부함’ 이 된다(6차 6E-1). 비밀번호 로그인을 받지 않는 서버는 거부가 아니라 kind 'no-password-login' 이고(loginMark.noPwLoginText), kind 'auth-rejected' 에 pwState 'unsent' 면 서버가 비밀번호를 묻지 않고 거부한 것이다 — 그 값의 거부가 아니다.
 *        moreAuth — 서버가 비밀번호 말고 다른 인증도 요구했다. asksAgain — 서버가 비밀번호만 물었는데 한 로그인에 답하는 수(두 번)를 넘었다: 거부하고 다시 물은 것인지 여러 번 묻는 서버인지 모르고, 2단계 인증은 아니다(6E 반증 R3).
 *        candidate — 아직 저장하지 않은 자격으로 확인(계정 저장 전): 새 비밀번호, 저장된 키 하나(keyRef), 아직 저장하지 않은 새 키(privateKey) — 구분 전체 계정 · 대상 전용. corps = 그 계정의 법인(사용 중지 판정 — 141회차).
 *        maySend — 비밀을 보내기 바로 앞에서 묻는다(연결하는 사이 바뀐 것을 본다 — util/sendGuard.js). 아니라면 보내지 않고 {notSent, withheld} 로 끝난다.
 */
export async function loginOnce(s, o = {}) {
  const pw = { pwState: 'unsent' }; const r = await tryOnce(s, o, pw); return { ...r, ...pw };   // 보내는 순간에 적고 답을 들은 뒤 고친다 — 갈래를 빠뜨려도 보낸 것을 보내지 않았다고는 하지 않는다
}
async function tryOnce(s, { accountId = '', auth = '', ignoreAccountStop = false, candidate = null, via = '', port = null, helloMs = 0, maySend = null }, pw) {
  const held = { ok: false, notSent: true, withheld: true, kind: 'withheld', reason: '보내기 직전에 멈췄습니다 — 비밀번호를 보내지 않았습니다.' };
  let a;
  if (candidate) {
    // 법인 사용 중지는 저장 전 확인에도 본다(멈춰 둔 법인에 새 비밀번호를 보내지 않게).
    //   141회차(재현 — 137 남긴 것 P2): **계정 법인**도 — 접속 때 판정(refs.resolveOsAuth stopIssue)은 서버 · 계정 법인을 함께 보는데 여기는 서버 법인만 봐서,
    //   법인 없는 서버가 자기 credRef 로 쓰는 다른 법인 계정의 새 비밀번호가 그 법인 사용 중지(긴급 조치) 중에도 나갔다.
    const si = ST.stopMatch({ corps: [t(s.vcenterId), ...(Array.isArray(candidate.corps) ? candidate.corps.map((c) => t(c, 128)) : [])].filter(Boolean), serverId: t(s.id), addr: '', serverCorp: t(s.vcenterId) });
    if (si?.unreadable) return { ok: false, notSent: true, kind: 'state-unreadable', reason: REFS.AUTH_ERROR['account-state-unreadable'] };
    if (si) return { ok: false, notSent: true, kind: 'corp-stopped', reason: REFS.AUTH_ERROR['account-corp-stopped'] };
    if (candidate.keyRef) {   // 저장된 키 + 새 계정 이름 — 키의 폴더 · 상태 · 원문 대조는 같은 판정(resolveOsAuth)이 본다
      a = REFS.resolveOsAuth({ ...s, keyRef: candidate.keyRef, credRef: '', username: candidate.username, osAuth: '', inherit: undefined, ownFeatures: undefined, password: '', vaultIssue: '' }, { feature: 'conn-test' });
      if (!a.ok) return { ok: false, notSent: true, kind: a.code, reason: a.error };
    } else if (candidate.privateKey) a = { ok: true, username: candidate.username, password: '', privateKey: candidate.privateKey, passphrase: candidate.passphrase || '', authKind: 'key' };
    else a = { ok: true, username: candidate.username, password: candidate.password, authKind: 'password' };
  } else {
    // v3.25 3단계 반증 F4: WinRM 으로 확인하면 비밀번호로 해석한다(키 + 비밀번호 계정에서 키를 고르면 WinRM 확인이 늘 실패했다)
    a = REFS.resolveOsAuth({ ...s, keyRef: '', credRef: accountId, osAuth: auth === 'password' || via === 'winrm' ? 'password' : '', inherit: undefined, password: '', vaultIssue: '', split: undefined }, { feature: 'conn-test', ignoreAccountStop, ignoreRefused: true });   // split — 확인하는 것은 공통 비밀번호다(이 서버만의 비밀번호가 아니라)
    if (!a.ok) return { ok: false, notSent: true, kind: a.code, reason: a.error };
    // 비밀번호로만 붙게 정해진 자리인데 키만 있는 계정 — ‘키도 없다’ 고 말하면 멀쩡한 계정을 고치러 간다
    if (a.authKind === 'none') return { ok: false, notSent: true, kind: 'no-secret', reason: auth === 'password' && accountById(accountId)?.keyRef ? '비밀번호로만 붙도록 정해져 있는데 이 공통 계정에는 비밀번호가 없습니다(키만 있음).' : '이 공통 계정에는 키 · 비밀번호가 없습니다.' };
  }
  const t0 = Date.now();
  // helloMs — 비밀번호를 보내기까지의 시한(확인 로그인만). 보낸 뒤에는 로그인 시한을 그대로 준다: 느린 서버의 답을 끊으면 ‘답 없음’ 이 되어 계정이 멈춘다.
  const ac = helloMs > 0 ? new AbortController() : null; const hello = ac ? setTimeout(() => ac.abort(new Error(`${Math.round(helloMs / 1000)}초 안에 로그인 단계까지 가지 못했습니다`)), helloMs) : null;
  hello?.unref?.(); const reached = () => clearTimeout(hello);
  // v3.25(3단계): Windows 단계 지정이 WinRM 이면 같은 확인을 WinRM HTTPS + NTLM 으로(비밀번호만 · 다시 시도 없음 · 인증서는 장비 신뢰 판정)
  if (via === 'winrm' && s.os === 'windows') {
    const meta = { secretVersion: a.secretVersion ?? null, keyFingerprint: '' };
    if (!a.password) return { ok: false, notSent: true, kind: 'winrm-needs-password', reason: REFS.AUTH_ERROR['winrm-needs-password'], ...meta };
    const { winrmRun, ntlmNameOf, WINRM_PORT, WINRM_CBT_REASON } = await import('../winrm/client.js');
    const { username, domain } = ntlmNameOf(a.username);
    try {
      await winrmRun({ host: String(s.host), port: Number(port) || WINRM_PORT, username, domain, password: a.password, command: 'hostname', timeoutMs: Math.max(30_000, loginTimeoutMs()), onPasswordSent: () => { pw.pwState = 'sent'; reached(); }, maySend, ...(ac ? { signal: ac.signal } : {}) });
      pw.pwState = 'accepted'; return { ok: true, kind: 'ok', authKind: 'password', ms: Date.now() - t0, ...meta };
    } catch (e) {
      if (isWithheld(e)) return { ...held, ...meta };
      const k = e?.kind || ''; if (e?.afterLogin === true) pw.pwState = 'accepted'; else if (k === 'auth-rejected') pw.pwState = 'rejected'; else if (k === 'connection-split') pw.pwState = 'unsent';   // 갈린 연결로는 한 바이트도 나가지 않았다(winrm/client.js)
      if (k === 'tls-peer' || k === 'cbt') return { ok: false, kind: 'tls', reason: k === 'cbt' ? WINRM_CBT_REASON : 'WinRM 인증서를 신뢰하지 않아 끊었습니다 — 설정 › 보안 › 장비 신뢰에서 지문을 확인 · 승인하세요.', ...meta };
      if (k === 'auth-rejected') return { ok: false, kind: 'auth-rejected', reason: `로그인이 거부됐습니다(다시 시도하지 않습니다 — 계정 잠금 방지). WinRM 은 비밀번호가 맞아도 권한(Administrators · Remote Management Users · 원격 UAC)이 없으면 같은 거부(401)를 줄 수 있습니다.${typeof e?.faultWhy === 'string' && e.faultWhy ? ` 서버 사유: ‘${e.faultWhy}’.` : ''}`, ...meta };
      return { ok: false, kind: 'connect', reason: `${e?.afterLogin === true ? 'WinRM 로그인은 됐지만 명령을 실행하지 못했습니다' : 'WinRM 에 접속하지 못했습니다'}(${String(e?.message || e).replace(/\s+/g, ' ').slice(0, 100)})`, ...meta, ...(e?.afterLogin === true ? { loggedIn: true } : e?.passwordSent === true ? { passwordSent: true } : {}) };   // afterLogin — 비밀번호는 통했고 셸 만들기 · 명령이 거절됐다(readServer 와 같은 뜻 — ‘닿지 않음’ 으로 보면 통한 서버 셋을 두고도 계정이 멈춘다)
    } finally { reached(); }
  }
  const { withSsh } = await import('../proxy/sshExec.js');
  const { isAuthFailureText, isPeerRejectText } = await import('../util/authGuard.js');
  let sent = false; let logged = false; let keySent = false;   // sent 이고 logged 가 아니면 비밀번호를 보낸 뒤 판정을 받지 못했다(passwordSent) — 거부였을 수 있다 · keySent — 키를 실제로 냈다(19회차 PN-L8)
  try {
    // ‘echo ok’ — Linux 셸 · Windows cmd · PowerShell 어디서나 같은 출력(uname 은 Windows 에 없다).
    let unproven = false;
    await withSsh({ host: String(s.host), port: Number(s.port) || 22, username: a.username, password: a.password || '', privateKey: a.privateKey, passphrase: a.passphrase, readyTimeout: loginTimeoutMs(), singlePasswordAttempt: true, onPasswordSent: () => { sent = true; pw.pwState = 'sent'; reached(); }, onKeySent: () => { keySent = true; }, maySend, ...(ac ? { signal: ac.signal } : {}) },   // v3.25 반증 F1: 비밀번호는 한 번만(k-i 재시도 없음 — 계정 잠금 횟수)
      // 서버가 비밀번호를 받기 전에 로그인을 받아 줬다(none 수락 · 질문 없는 keyboard-interactive — loginMark.js): 명령은 돌리지 않는다(확인할 것이 없다)
      async ({ exec }) => { logged = true; if (sent) pw.pwState = 'accepted'; unproven = pwUnprovenLogin({ privateKey: a.privateKey, sent, keySent }); return unproven ? null : exec('echo ok', 10_000); });
    // 그 로그인은 저장한 비밀번호가 맞다는 근거가 아니다 — 성공으로 돌려주면 거부 판정의 '다른 서버로 확인'(confirmLogin)이 틀린 공통 비밀번호를 맞다고 보고
    //   그 서버만 멈춰 남은 서버에 계속 보냈고, 연결 시험은 '연결 성공' 이었다. 닿지 못함 꼴로 돌려준다(거부도 '보낸 뒤 모름' 도 아니다 — outcome 은 noteMiss).
    //   notSent 는 달지 않는다: 접속해 로그인까지 됐다(자격 해석이 막은 것이 아니다) — 사용 기록에 'pw-unasked' 로 남고 확인 순서에서는 뒤로 민다(noteMiss — 이 서버로는 비밀번호를 확인할 수 없다).
    //   키 후보(keyRef · privateKey)는 키를 실제로 냈는지(keySent — 19회차 PN-L8)로 가른다: none 이 받아들여져 키를 내지 않았으면 키 확인(키볼트 키 확인 · 접속 시험)도 성공이 아니다.
    if (unproven) return { ok: false, kind: 'pw-unasked', reason: unaskedReason(a.privateKey), secretVersion: a.secretVersion ?? null, keyFingerprint: a.keyFingerprint || '' };
    return { ok: true, kind: 'ok', authKind: a.authKind, ms: Date.now() - t0, secretVersion: a.secretVersion ?? null, keyFingerprint: a.keyFingerprint || '' };
  } catch (e) {
    const msg = String(e?.message || e);
    // 실패에도 비밀번호 판 · 키 지문을 싣는다 — 로그인 거부면 호출부가 계정 단위 정지를 건다(outcome.js).
    const meta = { secretVersion: a.secretVersion ?? null, keyFingerprint: a.keyFingerprint || '' };
    if (isWithheld(e)) return { ...held, ...meta };
    if (isPeerRejectText(msg)) return { ok: false, kind: 'hostkey', reason: '호스트키를 신뢰하지 않아 끊었습니다 — 설정 › 보안 › 장비 신뢰에서 지문을 확인 · 승인하세요.', ...meta };
    const denied = !logged && isAuthFailureText(msg); if (e?.askCap === true) pw.asksAgain = true; else if (e?.sshSecondFactor === true || e?.partialAuth === true) pw.moreAuth = true;
    if (e?.partialAuth === true) { if (e?.pwAgain !== true) pw.pwState = 'accepted'; } else if (denied && sent && e?.pwVerdictUnknown !== true) pw.pwState = 'rejected';
    const how = { denied, privateKey: a.privateKey, sent }; const noPw = noPwLoginText(e, how); if (noPw) return { ok: false, kind: NO_PW_LOGIN, reason: noPw, ...meta };   // 비밀번호 로그인을 받지 않는 서버 — 거부가 아니다: 계정을 멈추지 않고, 거부를 확인하러 온 것이면 다음 서버에게 묻는다
    const why = e?.sshSecondFactor === true ? msg.slice(0, 200) : pwUnsentWhy(e, how);   // 묻지 않고 거부했으면(pwState 'unsent') 그 까닭 — 부르는 곳은 그것을 그 비밀번호의 거부로 세지 않는다(outcome 의 unsent)
    if (denied) return { ok: false, kind: 'auth-rejected', reason: `로그인이 거부됐습니다(다시 시도하지 않습니다 — 계정 잠금 방지).${why ? ` ${why}` : ''}`, ...meta };   // 21회차 R21-L6: 2단계 서버면 그 까닭
    return { ok: false, kind: 'connect', reason: `${logged ? '로그인은 됐지만 명령을 실행하지 못했습니다' : '접속하지 못했습니다'}(${msg.replace(/\s+/g, ' ').slice(0, 100)})`, ...meta, ...(logged ? { loggedIn: true } : sent ? { passwordSent: true } : {}) };
  } finally { reached(); }
}
/** 저장 전 확인이 실패했다 — 응답의 verified 칸. passwordSent: 비밀번호를 보낸 뒤 답을 받지 못했다(거부였을 수 있다 — 가져오기의 ‘한 대 먼저’ 가 다른 대상으로 넘어가지 않는다). loggedIn: 로그인은 됐고 확인 명령만 실패했다(닿지 못한 것이 아니다). pwState · moreAuth · asksAgain: 비밀번호의 행방과 다른 인증도 요구했는가 · 비밀번호를 거듭 물었는가(loginOnce 의 답에만 있다). */
export const failedLogin = (server, r) => ({ server, ok: false, kind: r.kind, ...(r.passwordSent ? { passwordSent: true } : {}), ...(r.loggedIn ? { loggedIn: true } : {}), ...(r.pwState ? { pwState: r.pwState } : {}), ...(r.moreAuth ? { moreAuth: true } : {}), ...(r.asksAgain ? { asksAgain: true } : {}) });

/** 이 서버가 **지금** 이 통로(ssh · winrm)로 이 공통 계정의 이 비밀번호 판을 보내는가 — 보낸다면 그 해석 결과, 아니면 null(엣지 · 꺼 둠 · 지움 · 다른 계정 · 키 · 이 서버만의 비밀번호 · 사용 중지 · 이 서버가 거부함). 비밀은 부르는 쪽이 쓰지 않는다. */
export function askable(sid, id, v, via = 'ssh') {
  const s = bmServerRawOf(sid); if (!s || s.enabled === false || t(s.agent)) return null;
  for (const shared of REFS.authSides(s)) {
    const a = REFS.resolveOsAuth(s, { feature: 'conn-test', peek: true, winrm: via === 'winrm', shared });
    if (a.ok && a.accountId === id && a.authKind === 'password' && a.secretVersion != null && String(a.secretVersion) === String(v) && (via === 'winrm') === (a.via === 'winrm')) return { server: s, port: a.viaPort || null };
  }
  return null;
}
/** 확인하러 간 서버가 비밀번호를 받을 준비를 하기까지의 시한 — 왕복 1초인 곳의 SSH 도 여섯 왕복이면 닿는다. 넘으면 비밀번호를 보내지 않은 채 끊고 다음 서버로 간다. */
export const HELLO_MS = 8_000;
/** 평소에 오래 걸려 통하던 서버에는 그만큼 더 기다린다(걸리던 시간의 1.5배 · 로그인 시한까지) — 그런 서버뿐인 계정은 8초로는 확인이 늘 실패해, 한 서버의 거부가 계정 전체를 멈춘다. 시한을 통째로 주지 않는다: 60초로 늘린 곳에서 말 없는 서버 셋이면 3분을 기다린다. */
export const helloFor = (took = 0) => Math.max(HELLO_MS, Math.min(loginTimeoutMs(), Math.round(took * 1.5)));
/** 거부를 본 뒤 이 서버로 확인한다 — 주소는 등록부, 비밀번호는 지금 저장된 공통 비밀번호. */
export async function confirmLogin(sid, id, v, via = 'ssh', { took = 0 } = {}) {
  const q = askable(sid, id, v, via); if (!q) return { ok: false, notSent: true, kind: 'not-askable' };
  return loginOnce(q.server, { accountId: id, auth: 'password', via: via === 'winrm' ? 'winrm' : '', port: q.port, helloMs: helloFor(took) });
}

/**
 * 지금 정비 창(수집 중단)이 덮는 서버인가 — 그 서버로는 확인하러 가지 않는다: 주기 수집이 일부러 붙지 않는 서버이고, 작업하는 사이의 거부는 그 서버의 형편이다.
 *   창은 bm-usage 의 대상으로 적혀 있어 그 목록에서 등록부 번호로 찾는다. 창이 없거나 읽지 못하면 아무도 빼지 않는다(폴러와 같은 규칙).
 * @returns {Promise<(sid:string)=>boolean>}
 */
export async function maintNow() {
  try {
    const M = await import('../bmusage/maint/runtime.js'); const J = await M.maintJudge(); if (!J.windows.length) return () => false;
    const of = new Map((await M.localTargets()).filter((x) => x?.osHost?.id).map((x) => [String(x.osHost.id), x]));
    return (sid) => { const x = of.get(sid); return !!x && J.stateFor(x, Date.now())?.scopes?.collect === true; };
  } catch { return () => false; }
}

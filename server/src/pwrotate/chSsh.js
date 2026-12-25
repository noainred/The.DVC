/**
 * pwrotate/chSsh.js — SSH 통로(물리 Linux · Tools 없는 Linux VM). 접속 하나를 열어 둔 채 점검 · 변경 · 검증을 한다.
 * 접속 · 호스트 키 확인 · 시한은 `proxy/sshExec.js` 를 그대로 쓴다(새 SSH 코드를 만들지 않는다).
 */
import { withSsh, isSshAuthError, isSshHostKeyError } from '../proxy/sshExec.js';
import { classifyLoginError } from './classify.js';
import { probeLinux, trySudo, trySu, trySuDropped, changeLinux, verifyHash, ACCOUNT_RE } from './linux.js';
import { holdGate } from './acctHold.js';

const READY_MS = 15_000;
export const sshErrorKinds = Object.freeze({ isAuth: isSshAuthError, isHostKey: isSshHostKeyError });

/** withSsh 는 콜백이 끝나면 접속을 닫는다 — 콜백을 붙잡아 두고 close() 때 놓는다. */
function holdSsh(creds, _withSsh = withSsh) {
  return new Promise((resolve, reject) => {
    let release; let opened = false;
    const held = new Promise((r) => { release = r; });
    const run = _withSsh(creds, async (sh) => { opened = true; resolve({ sh, close: async () => { release(); await run.catch(() => {}); } }); await held; return {}; });
    run.catch((e) => { if (!opened) reject(e); });
  });
}

export function createSshChannel({ _withSsh = withSsh } = {}) {
  const open = async (t, account, password, { signal, onSecret, pass = null, afterSend = false, periodic = false } = {}) => {
    if (!ACCOUNT_RE.test(String(account)) || !t.host) return { login: 'error' };
    // 17회차(사용자 결정 P-1 — acctHold.js): 접속 전에 OS 보안 게스트 계정 장부가 이 계정 키를 막았는지 본다(계정 단위만 — 물리 서버의 vcenterId 는 법인 표시라
    //   장부의 vCenter 멈춤(그 vCenter 의 VM 들이 거부)을 대지 않는다). 막혔으면 접속하지 않는다. 검증(validate)도 이 열기를 지난다.
    // 19회차(반증 R18-M1 — holdGate): 굳은 끊김도 식힘 뒤 실행(pass)마다 한 번 · 변경을 보낸 뒤 그 새 값의 확인(afterSend)은 막지 않는다 — 결과는 장부에 알린다(gate.told).
    const gate = await holdGate(account, password, { pass, afterSend, periodic, signal });
    if (gate.held) return { login: 'held', held: gate.held };
    try {
      let held; let told = false;
      try { held = await holdSsh({ host: t.host, port: Number(t.port) || 22, username: account, password, readyTimeout: READY_MS, signal, singlePasswordAttempt: true, onPasswordSent: () => { told = true; onSecret?.(); } }, _withSsh); }
      // 비밀번호를 한 번도 보내지 않았는데 인증이 실패했다 = 서버가 비밀번호 방식을 받지 않는다. 거부로 적으면 맞는 값이 ‘거부된 값’ 이 되어 설정을 되돌린 뒤에도 쓰지 않는다(재현)
      // 비밀번호가 맞아도 다른 인증을 더 요구하면 접속 오류는 거부와 같은 글이다 — 거부로 적으면 맞는 값에 낡음 표지가 붙었다(재현)
      // 장부에 알리는 결과: 보낸 비밀번호의 거부(잠금 표지 포함)만 실패 로그온 · 보냈는데 다른 인증을 더 요구(more-auth — 값은 맞다)는 보내지 않음과 같이 · 그 밖에 보낸 뒤 끊김은 결과 모름
      // 19회차(묶음 A 부탁 — sshExec 의 2단계 오류 둘 · sshExec.js sshSecondFactorError): ① 첫 대화가 비밀번호와 함께 코드를 물어 끝냄(code SSH_SECOND_FACTOR · 인증 실패 꼴 ·
      //   partialAuth 없음 · 비밀번호를 보내지 않음) — 'no-password'(서버가 비밀번호 방식을 받지 않음)가 아니라 'more-auth'(2단계 요구 — 그 계정은 비밀번호로 확인할 수 없음 · 거부 아님).
      //   ② 둘째 대화부터 코드를 물어 끝냄(code SSH_SECOND_FACTOR_UNSURE · pwVerdictUnknown · 비밀번호는 보냄 · 20회차부터 인증 실패 꼴 — 수집기는 거부로 멈춤 · 여기서는 표지가 먼저) — '보낸 뒤 판정 모름' = 'error'
      //   (엔진: 기존 값 찾기를 멈춤 · 검증 대기 · 러너: 재검증 '확인 안 됨' — 다시 보내지 않음). 'more-auth' 로 두지 않는다: 러너는 보낸 more-auth 를 '서버가 그 값이 맞다고 함' 으로 읽어
      //   주기 재검증이 그 값을 다시 보낸다(틀린 값이면 PAM 실패가 주기마다 쌓인다). 사유 글('접속 실패')은 엔진 · 분류 쪽 몫이다(묶음 A · 메인에 부탁).
      catch (e) {
        const l = classifyLoginError(e, sshErrorKinds);
        const login = e?.pwVerdictUnknown === true ? 'error' : l !== 'reject' ? l : e?.partialAuth === true || e?.code === 'SSH_SECOND_FACTOR' ? 'more-auth' : told ? l : 'no-password';
        gate.told(!told || login === 'more-auth' ? 'none' : login === 'reject' || login === 'lockout' ? 'reject' : 'sent');
        // 20회차(반증 R20-M1 · 사용자 결정 2026-12-25 '보내지 않은 것은 뒤로'): ① 의 more-auth 는 비밀번호를 보내지 않았다(값 판정 없음) — 엔진이 거부 · held 뒤로 미룬다(unsent)
        return login === 'more-auth' && !told ? { login, unsent: true } : { login };
      }
      // 서버가 비밀번호를 받기 **전에** 로그인을 받아 줬다(none 수락 — 빈 비밀번호 계정 + PermitEmptyPasswords · 질문 없는 keyboard-interactive — PAM): 들어가기는 했지만
      //   넣은 값이 맞다는 근거가 없다(sshExec 한 번만 모드 — onPasswordSent 가 울리지 않았다). 'ok' 로 돌려주던 판은 아무 후보나 '맞은 값' 이 되어 그 값으로 바꾸고
      //   원장의 이전 값에 올렸고, 바꾼 뒤 확인 · 경유 열기 · validate 가 새 값을 보내지 않은 채 '검증됨' 이었다(재현 — pwrotateNoPw). 세션은 쓰지 않고 닫는다:
      //   그런 PAM 은 su · sudo 도 묻지 않을 수 있어 세션 안의 판정도 근거가 못 되고, 값을 모르는 계정은 되돌릴 수도 없다(안전한 쪽 — 설계 README 'pwrotate SSH — 비밀번호 확인 없는 로그인').
      if (!told) { gate.told('none'); await held.close().catch(() => {}); return { login: 'pw-unasked' }; }
      gate.told('ok');   // 보낸 비밀번호를 서버가 받아들였다
      const { sh } = held;
      return {
        login: 'ok',
        session: {
          persistent: true, family: 'linux',
          probe: (accounts) => probeLinux(sh, accounts),
          trySudo: (pw) => trySudo(sh, pw),
          trySu: (a, pw) => trySu(sh, a, pw),
          trySuDropped: (a, pw) => trySuDropped(sh, a, pw),
          verifyHash: (p) => verifyHash(sh, p),   // 로그인할 수 없는 계정(nologin 셸)의 값 확인 — shadow 해시 대조(v3.94)
          change: (p) => changeLinux(sh, p),
          rekey() { /* 접속이 이미 열려 있다 */ },
          close: () => held.close(),
        },
      };
    } finally { gate.told('none'); }   // 위에서 알리지 못한 길(뜻밖의 오류)은 보내지 않음으로 — 날아가는 표지를 남기지 않는다(한 번만 듣는다)
  };
  return {
    kind: 'ssh', errorKinds: sshErrorKinds, tellsSecret: true, open,
    /** 새 접속으로 확인. 거부는 '값이 틀림' 일 수도 '그 계정의 SSH 로그인이 막힘' 일 수도 있어 모름으로 돌려준다(검증 대기 — H5). */
    async validate(t, account, password, o) {
      const r = await open(t, account, password, o);
      if (r.session) await r.session.close().catch(() => {});
      return r.login === 'reject' ? 'unknown' : r.login;
    },
  };
}

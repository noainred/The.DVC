/**
 * pwrotate/chSsh.js — SSH 통로(물리 Linux · Tools 없는 Linux VM). 접속 하나를 열어 둔 채 점검 · 변경 · 검증을 한다.
 * 접속 · 호스트 키 확인 · 시한은 `proxy/sshExec.js` 를 그대로 쓴다(새 SSH 코드를 만들지 않는다).
 */
import { withSsh, isSshAuthError, isSshHostKeyError } from '../proxy/sshExec.js';
import { classifyLoginError } from './classify.js';
import { probeLinux, trySudo, trySu, trySuDropped, changeLinux, verifyHash, ACCOUNT_RE } from './linux.js';
import { heldOf } from './acctHold.js';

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
  const open = async (t, account, password, { signal, onSecret } = {}) => {
    if (!ACCOUNT_RE.test(String(account)) || !t.host) return { login: 'error' };
    // 17회차(사용자 결정 P-1 — acctHold.js): 접속 전에 OS 보안 게스트 계정 장부가 이 계정 키를 막았는지 본다(계정 단위만 — 물리 서버의 vcenterId 는 법인 표시라
    //   장부의 vCenter 멈춤(그 vCenter 의 VM 들이 거부)을 대지 않는다). 막혔으면 접속하지 않는다. 검증(validate)도 이 열기를 지난다.
    const hold = heldOf(account, password);
    if (hold) return { login: 'held', held: hold };
    let held; let told = false;
    try { held = await holdSsh({ host: t.host, port: Number(t.port) || 22, username: account, password, readyTimeout: READY_MS, signal, singlePasswordAttempt: true, onPasswordSent: () => { told = true; onSecret?.(); } }, _withSsh); }
    // 비밀번호를 한 번도 보내지 않았는데 인증이 실패했다 = 서버가 비밀번호 방식을 받지 않는다. 거부로 적으면 맞는 값이 ‘거부된 값’ 이 되어 설정을 되돌린 뒤에도 쓰지 않는다(재현)
    // 비밀번호가 맞아도 다른 인증을 더 요구하면 접속 오류는 거부와 같은 글이다 — 거부로 적으면 맞는 값에 낡음 표지가 붙었다(재현)
    catch (e) { const l = classifyLoginError(e, sshErrorKinds); return { login: l !== 'reject' ? l : e?.partialAuth === true ? 'more-auth' : told ? l : 'no-password' }; }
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

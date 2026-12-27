/**
 * pwrotate/chSsh.js — SSH 통로(물리 Linux · Tools 없는 Linux VM). 접속 하나를 열어 둔 채 점검 · 변경 · 검증을 한다.
 * 접속 · 호스트 키 확인 · 시한은 `proxy/sshExec.js` 를 그대로 쓴다(새 SSH 코드를 만들지 않는다).
 */
import { withSsh, isSshAuthError, isSshHostKeyError } from '../proxy/sshExec.js';
import { classifyLoginError } from './classify.js';
import { probeLinux, trySudo, trySu, trySuDropped, changeLinux, verifyHash, ACCOUNT_RE } from './linux.js';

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

export function createSshChannel({ _withSsh = withSsh, tells = _withSsh === withSsh } = {}) {
  const open = async (t, account, password, { signal, onPw = null } = {}) => {
    if (!ACCOUNT_RE.test(String(account)) || !t.host) return { login: 'error' };
    let held; let sent = false; const note = onPw ? () => { sent = true; onPw(); } : null;
    try { held = await holdSsh({ host: t.host, port: Number(t.port) || 22, username: account, password, readyTimeout: READY_MS, signal, singlePasswordAttempt: true, onPasswordSent: note }, _withSsh); }
    // 확인(onPw 를 준 부름)에서는 비밀번호를 보내기 전의 거부를 거부로 읽지 않는다 — 비밀번호 로그인을 받지 않는 서버(열쇠만)가 맞는 값을 '확인 필요' 로 만들었다. 점검 · 변경의 판정은 그대로다.
    catch (e) { const login = classifyLoginError(e, sshErrorKinds); return { login: login === 'reject' && tells && note && !sent ? 'nopw' : login }; }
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
    kind: 'ssh', tellsPw: tells, errorKinds: sshErrorKinds, open,
    /** 새 접속으로 확인. 거부는 '값이 틀림' 일 수도 '그 계정의 SSH 로그인이 막힘' 일 수도 있어 모름으로 돌려준다(검증 대기 — H5). */
    async validate(t, account, password, o) {
      const r = await open(t, account, password, o);
      if (r.session) await r.session.close().catch(() => {});
      return r.login === 'reject' ? 'unknown' : r.login;
    },
  };
}

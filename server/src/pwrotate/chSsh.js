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

export function createSshChannel({ _withSsh = withSsh } = {}) {
  const open = async (t, account, password, { signal } = {}) => {
    if (!ACCOUNT_RE.test(String(account)) || !t.host) return { login: 'error' };
    let held;
    try { held = await holdSsh({ host: t.host, port: Number(t.port) || 22, username: account, password, readyTimeout: READY_MS, signal, singlePasswordAttempt: true }, _withSsh); }
    catch (e) { return { login: classifyLoginError(e, sshErrorKinds) }; }
    const { sh } = held;
    return {
      login: 'ok',
      session: {
        persistent: true, family: 'linux',
        probe: (accounts) => probeLinux(sh, accounts),
        trySudo: (pw) => trySudo(sh, pw),
        trySu: (a, pw) => trySu(sh, a, pw),
        trySuDropped: (a, pw) => trySuDropped(sh, a, pw),
        // **거부를 분명히 말하는 확인**(v3.118 2차 — 엔진의 짝 값 변경 전 확인은 이 칸이 있는 세션에서만 한다): 비밀번호를 명시해 su — 'ok' | 'reject' | 그 밖(판정 불가).
        //   root 세션이면 권한을 내려서 su 한다(root 의 su 는 비밀번호를 묻지 않는다). 거부를 '모름' 으로 돌려주는 수단(validate)을 여기에 넣지 말 것.
        confirmStrict: (a, pw, { root = false } = {}) => (root ? trySuDropped(sh, a, pw) : trySu(sh, a, pw)),
        verifyHash: (p) => verifyHash(sh, p),   // 로그인할 수 없는 계정(nologin 셸)의 값 확인 — shadow 해시 대조(v3.94)
        change: (p) => changeLinux(sh, p),
        rekey() { /* 접속이 이미 열려 있다 */ },
        close: () => held.close(),
      },
    };
  };
  return {
    kind: 'ssh', errorKinds: sshErrorKinds, open,
    /** 새 접속으로 확인. 거부는 '값이 틀림' 일 수도 '그 계정의 SSH 로그인이 막힘' 일 수도 있어 모름으로 돌려준다(검증 대기 — H5). */
    async validate(t, account, password, o) {
      const r = await open(t, account, password, o);
      if (r.session) await r.session.close().catch(() => {});
      return r.login === 'reject' ? 'unknown' : r.login;
    },
  };
}

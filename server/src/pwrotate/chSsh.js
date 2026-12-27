/**
 * pwrotate/chSsh.js — SSH 통로(물리 Linux · 사람이 더한 Linux 대상). 접속 하나를 열어 둔 채 점검 · 변경 · 검증을 한다.
 *   VM 은 VMware Tools(게스트) 통로만 쓴다 — Tools 가 없는 Linux VM 을 이 통로로 돌리는 기능은 없다(대상 목록이 '통로 없음' 으로 보인다).
 * 접속 · 호스트 키 확인 · 시한은 `proxy/sshExec.js` 를 그대로 쓴다(새 SSH 코드를 만들지 않는다).
 */
import { withSsh, isSshAuthError, isSshHostKeyError, SSH_LOGIN_EXPIRED, SSH_LOGIN_MORE } from '../proxy/sshExec.js';
import { makeSsrfLookup, ssrfLookupLog, nameNotResolved } from '../util/ssrfLookup.js';
import { classifyLoginError } from './classify.js';
import { probeLinux, trySudo, trySu, trySuDropped, changeLinux, verifyHash, ACCOUNT_RE } from './linux.js';

const READY_MS = 15_000;
export const sshErrorKinds = Object.freeze({ isAuth: isSshAuthError, isHostKey: isSshHostKeyError });
/**
 * 이 통로의 이름 풀이 — 판정은 공용 `ssrfLookup` 그대로(포탈 자신 · 링크로컬로 풀리면 붙지 않는다 · 풀린 **그 주소로만** 붙는다)이고 둘만 다르다(v3.123 반증 A-8 · A-15).
 *  · 시한은 접속 시한과 같다. 공용의 3초는 웹 요청의 것이다 — 첫 DNS 서버가 답하지 않으면 리눅스 리졸버는 기본 5초를 기다린 뒤 다음 서버에 묻는다: 그런 법인의 이름은 전부 '시한 초과' 였다.
 *  · 사내 IPv6(ULA)를 받는다 — RFC1918 과 같은 사내 주소다. IPv6 만 쓰는 서버가 '이 포탈 자신 · 링크로컬' 로 거절됐다. (글자로 적은 IPv6 는 등록에서 받지 않는다 — 이름으로만 온다.)
 */
export const sshLookup = makeSsrfLookup({ ...ssrfLookupLog, timeoutMs: READY_MS, allowUla: true });

/** withSsh 는 콜백이 끝나면 접속을 닫는다 — 콜백을 붙잡아 두고 close() 때 놓는다. */
function holdSsh(creds, _withSsh = withSsh) {
  return new Promise((resolve, reject) => {
    let release; let opened = false;
    const held = new Promise((r) => { release = r; });
    const run = _withSsh(creds, async (sh) => { opened = true; resolve({ sh, close: async () => { release(); await run.catch(() => {}); } }); await held; return {}; });
    run.catch((e) => { if (!opened) reject(e); });
  });
}

/** 서버가 '실패가 너무 많다' 며 끊은 문구 — 비밀번호를 한 번만 넣는 이 통로에서는 계정 잠금이 아니라 그 한 번의 거부다(MaxAuthTries 1). */
const TOO_MANY = /too many authentication failures/i;

/**
 * 열지 못한 까닭(v3.123 — 실제 sshd 로 확인). `sent` = **비밀번호를 실제로 서버에 보냈는가**(sshExec 가 알려 준다 — 서버가 받는 방식이 있을 때만 보낸다).
 *  · 인증 거부인데 보낸 적이 없다 → 그 계정에는 비밀번호 로그인이 막혀 있다(공개키 전용 · Match User). 예전에는 '후보가 틀림' 으로 적혀, 넣지도 않은 값이 '거부된 값' 으로 굳었다.
 *  · 등록한 이름이 이 포탈 자신 · 링크로컬 같은 주소로 풀렸다(ssrfLookup) → 붙지 않았다. 등록할 때는 글자로 적은 주소만 가릴 수 있다(이름은 접속할 때 풀린다 — 재현: 후보 비밀번호가 포탈 서버의 sshd 로 나갔다).
 *  · 비밀번호를 한 번 넣자마자 서버가 끊었다('Too many authentication failures') → 거부다. 예전에는 계정 잠금으로 읽어 다음 후보로 가지 못했다.
 *  · 이름을 주소로 풀지 못했다(없는 이름 · DNS 가 답하지 않음) → 서버가 아니라 DNS 의 일이다('dns').
 *  · 로그인이 비밀번호 하나로 끝나지 않는다(sshExec `strictLogin` — 반증 A-12): 만료 안내 · 두 단계 인증. 거부가 아니다 — 예전에는 맞는 값이 '틀린 값' 으로 굳었다.
 *    `accepted` = 서버가 그 값을 받아들였다(그 뒤에 다른 것을 요구했다) — 값은 맞지만 자동으로 들어갈 수는 없다.
 */
const LOGIN_STOP = Object.freeze({ [SSH_LOGIN_EXPIRED]: { login: 'error', code: 'password-expired' }, [SSH_LOGIN_MORE]: { login: 'more-auth', code: 'more-auth' } });
function openFailed(e, sent) {
  if (LOGIN_STOP[e?.code]) return { ...LOGIN_STOP[e.code], sent, ...(sent && e.accepted === true ? { accepted: true } : {}) };
  if (sent && TOO_MANY.test(String(e?.message || ''))) return { login: 'reject', sent: true };
  if (!sent && e?.code === 'ESSRFBLOCKED') return { login: 'unreachable', sent: false, code: 'blocked-address' };
  if (!sent && nameNotResolved(e)) return { login: e.code === 'ETIMEDOUT' ? 'timeout' : 'unreachable', sent: false, code: 'dns' };
  if (!sent && e?.code === 'ETIMEDOUT') return { login: 'timeout', sent: false };   // 주소가 여럿인 이름 — Node 는 문구 없는 묶음 오류를 준다
  const login = classifyLoginError(e, sshErrorKinds);
  if (login === 'reject' && !sent) return { login: 'no-password', sent: false, code: 'no-password-login' };
  return { login, sent };
}

export function createSshChannel({ _withSsh = withSsh } = {}) {
  const open = async (t, account, password, { signal, onSecret } = {}) => {
    if (!ACCOUNT_RE.test(String(account)) || !t.host) return { login: 'error', sent: false };
    let held; let sent = false;
    try { held = await holdSsh({ host: t.host, port: Number(t.port) || 22, username: account, password, readyTimeout: READY_MS, signal, singlePasswordAttempt: true, strictLogin: true, onPasswordSent: () => { sent = true; onSecret?.(); }, lookup: sshLookup }, _withSsh); }
    catch (e) { return openFailed(e, sent); }
    const { sh } = held;
    return {
      login: 'ok', sent: true,
      session: {
        persistent: true, family: 'linux',
        probe: (accounts) => probeLinux(sh, accounts),
        trySudo: (pw) => trySudo(sh, pw),
        trySu: (a, pw) => trySu(sh, a, pw),
        trySuDropped: (a, pw) => trySuDropped(sh, a, pw),
        verifyHash: (p) => verifyHash(sh, p),   // 로그인 계정이 아닌 계정의 값 확인 — shadow 해시 대조(v3.94 · v3.123 부터 모든 그런 계정에서 먼저)
        /**
         * 새 값이 한 바이트도 나가지 않았으면(이미 끊긴 접속 · 요청의 답이 오지 않음) 미변경이다 — chpasswd 는 줄을 받지 못하면 바꾸지 않는다(반증 A-9: 예전에는 '모름' 이라 새 값으로 로그인해 보고 거부를 쌓았다).
         *  `blank` = 명령 요청은 나갔다 — 서버가 빈 입력으로 돌렸으면 승격(su · sudo)이 한 번 거부된다: 엔진이 답 없는 시도로 적는다.
         */
        async change(p) {
          try { return await changeLinux(sh, p); }
          catch (e) {
            if (e?.notStarted === true) return { ok: false, code: 'network' };
            if (e?.noInput === true) return { ok: false, code: 'network', blank: true };
            throw e;
          }
        },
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
      // 끝까지 들어가지는 못해도(만료 · 두 단계 인증) 서버가 값을 받아들였으면 맞은 값이다 — 그 사정(`accepted` · `code`)도 넘긴다: 무엇으로 볼지는 엔진이 정한다(engine.js authOf · rowOf)
      return { login: r.login === 'reject' ? 'unknown' : r.login, sent: r.sent, ...(r.accepted === true ? { accepted: true } : {}), ...(r.code ? { code: r.code } : {}) };
    },
  };
}

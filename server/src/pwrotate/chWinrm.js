/**
 * pwrotate/chWinrm.js — WinRM 통로(물리 Windows 서버 · v3.93). 접속 · 인증 · 인증서 판정은 `winrm/client.js` 를 그대로 쓴다(새 WinRM 코드를 만들지 않는다).
 *
 * ⚠ **실제 Windows 서버로는 확인하지 못했다**(개발 환경에 Windows 가 없다) — 가짜 WinRM 서버 단위 테스트만 있다. 그래서 읽지 못한 출력은 전부 '모름' 이다.
 *
 *  · HTTPS(기본 5986) + NTLMv2 만(`winrm/CLAUDE.md`). 장비 인증서가 승인되지 않았으면 비밀번호를 보내기 전에 멈춘다(hostkey 로 분류 — '인증서 확인 필요').
 *  · WinRM 은 호출마다 인증한다(열어 두는 접속이 없다 — `persistent:false`). 맞는 값으로 하는 인증이라 잠금 횟수에는 들어가지 않지만,
 *    한 대에 로그인 확인 · 점검 · 변경 · 검증으로 인증이 네 번쯤 나간다.
 *  · **비밀번호는 명령줄에 싣지 않는다** — 스크립트 본문(-EncodedCommand)에는 계정 이름만 있고, 값은 표준 입력(WS-Man Send)으로 보낸다
 *    (명령줄은 프로세스 목록 · 프로세스 생성 감사 4688 에 남는다). 값을 받지 못한 스크립트는 계정에 손대기 전에 실패한다.
 *  · 로그인 계정이 아닌 계정의 검증은 열려 있는 로그인(관리자)으로 그 서버 안에서 한다 — 그 계정에 WinRM 권한이 없어도 판정된다.
 *    '틀림' 은 단정하지 않는다(모름 = 검증 대기) — 스크립트를 실기에서 확인하지 못했기 때문이다.
 */
import { neverSent } from '../util/notSent.js';
import { winrmRun, WINRM_PORT } from '../winrm/client.js';
import { classifyLoginError } from './classify.js';
import { WIN_ACCOUNT_RE, winProbeScript, parseWinProbe, winChangeStdin, parseWinChange, winValidateStdin, parseWinValidate, psEncodedArgs } from './windows.js';

const LOGIN_MS = 20_000;
const RUN_MS = 45_000;
export const winrmErrorKinds = Object.freeze({
  isAuth: (e) => e?.kind === 'auth-rejected',
  // 장비 인증서 미승인 · 채널 바인딩 불가 — 비밀번호를 보내기 전에 멈춘 것. SSH 의 호스트 키와 같은 자리(사람이 먼저 확인해야 한다).
  isHostKey: (e) => e?.kind === 'tls-peer' || e?.kind === 'cbt',
});
/**
 * 그 계정의 값으로 만든 인증(NTLM AUTHENTICATE)이 나갔는가(v3.141 — 시도 예산이 읽는다). `winrm/client.js` 가 오류에 다는 표지로 가른다:
 * 거부 · 로그인 뒤 실패(afterLogin) · 보낸 뒤 판정 모름(passwordSent)이면 나갔고, 그 표지가 없는 그 클라이언트의 오류(접속 · 인증서 · 협상 단계)는 나가지 않은 것이다.
 * 그 클라이언트의 오류가 아니면(kind 없음) 연결을 만들다 난 것이 분명할 때만 나가지 않은 것이고(`neverSent`), 그 밖은 모른다 — 칸을 넣지 않는다(엔진이 보낸 것으로 센다).
 * 로그인 뒤의 실패(원격 셸 꺼짐 · 셸 수 상한 · 그 뒤의 시한)는 값을 **받아들인** 것이다(`accepted`) — '가리지 못함' 으로 적던 판은 다음 점검에서 맞는 값을 맨 뒤로 보내 틀린 후보를 먼저 넣었다(4차 반증 재현).
 * 그 순간을 알려 주는 접속기가 아니라서 `onSecret` 은 요청 앞에서 부른다 — 시한에 끊긴 대상은 '보냈을 수 있음' 으로 남고, 나가지 않은 것이 분명하면 돌려주는 sent 가 false 다.
 */
const sentOf = (e) => (e?.afterLogin ? { sent: true, accepted: true } : e?.passwordSent || e?.kind === 'auth-rejected' ? { sent: true } : e?.kind || neverSent(e) ? { sent: false } : {});
const portOf = (t) => { const p = Number(t.port); return Number.isInteger(p) && p > 0 && p < 65536 ? p : WINRM_PORT; };

export function createWinrmChannel({ _run = winrmRun } = {}) {
  const live = new Map();   // 대상 key → 열려 있는 로그인(다른 계정의 검증에 쓴다)
  const run = (t, creds, o) => _run({ host: t.host, port: portOf(t), username: creds.username, domain: '', password: creds.password, command: 'powershell.exe', maxBytes: 256 * 1024, ...o });

  /** @param {()=>void} [o.onLoginReject] 연 뒤의 호출이 인증 거부로 끝날 때마다 부른다(열 때의 거부는 돌려주는 login 이다) — 엔진이 시도 기록에 싣는다. */
  const open = async (t, account, password, { signal, onLoginReject = null, onSecret = null } = {}) => {
    if (!WIN_ACCOUNT_RE.test(String(account)) || !t.host || typeof password !== 'string' || !password) return { login: 'error', sent: false };
    const credsRef = { creds: { username: String(account), password } };
    let dead = false; let tell = onLoginReject;
    /**
     * 열린 로그인으로 부르는 호출(v3.141 반증 A-17). WinRM 은 호출마다 인증한다 — 그 사이에 값이 바뀌었거나 계정이 잠겼으면 호출 하나가 거부 하나다: 알리고, 같은 값으로는 더 보내지 않는다.
     * 예전에는 점검 · 변경 · 다른 계정의 확인에서 난 거부가 시도 기록에 없어, 서버가 센 실패 횟수보다 적게 세었다.
     */
    const call = async (o) => {
      if (dead) throw Object.assign(new Error('이 값은 이미 거부되어 보내지 않습니다'), { kind: 'auth-rejected' });
      try { return await run(t, credsRef.creds, o); }
      catch (e) { if (winrmErrorKinds.isAuth(e)) { dead = true; tell?.(); } throw e; }
    };
    // 로그인 확인 — 아무것도 바꾸지 않는 한 줄. 인증 뒤의 실패(원격 셸 꺼짐 · 셸 수 상한)는 거부가 아니지만 이 통로로는 일을 못 한다(error).
    try { onSecret?.(); await run(t, credsRef.creds, { args: psEncodedArgs('"PWR hello"'), timeoutMs: LOGIN_MS, signal }); }
    catch (e) { return { login: classifyLoginError(e, winrmErrorKinds), ...sentOf(e) }; }
    const session = {
      persistent: false, family: 'windows',
      async probe(accounts) {
        const r = await call({ args: psEncodedArgs(winProbeScript(accounts)), timeoutMs: RUN_MS, signal });
        return parseWinProbe(r.stdout);
      },
      trySudo: async () => 'unknown', trySu: async () => 'unknown', trySuDropped: async () => 'unknown',
      async change(p) {
        const mode = p.winMode === 'reset' || typeof p.oldValue !== 'string' || !p.oldValue ? 'reset' : 'change';
        let c;
        try { c = winChangeStdin({ account: p.account, mode }); } catch { return { ok: false, code: 'change-error' }; }
        let r;
        try { r = await call({ args: psEncodedArgs(c.script), stdin: c.stdin(p.oldValue, p.newValue), timeoutMs: RUN_MS, signal }); }
        catch (e) {
          // 인증 전 · 인증 거부로 끝났으면 스크립트는 돌지 않았다(분명히 미변경). 로그인 뒤의 실패는 어디까지 갔는지 모른다.
          if (!e?.afterLogin && !e?.passwordSent) return { ok: false, code: winrmErrorKinds.isAuth(e) ? 'auth-reject' : 'change-error' };
          return { ok: false, unknown: true };
        }
        return parseWinChange(r.stdout);
      },
      /** 로그인 계정의 값이 바뀌었다(검증됨) — 이후 호출은 새 값으로. */
      rekey(newValue) { credsRef.creds = { username: String(account), password: newValue }; dead = false; tell = null; },   // 이제부터의 거부는 앞서 넣은 값의 것이 아니다
      async close() { if (live.get(t.key) === entry) { if (entry.prev) live.set(t.key, entry.prev); else live.delete(t.key); } },
    };
    // 로그인 계정 자신의 검증은 새 값으로 한 번 더 연다 — 그 확인이 닫힐 때 먼저 열린 로그인으로 되돌린다
    const entry = { credsRef, call, prev: t.key ? live.get(t.key) || null : null };
    if (t.key) live.set(t.key, entry);
    return { login: 'ok', session, sent: true };
  };

  return {
    kind: 'winrm', errorKinds: winrmErrorKinds, tellsSecret: true, open,
    /**
     * 로그인 계정이 아닌 계정의 확인은 **열린 로그인 안에서** 해야 한다(v3.94) — 검증 단계(engine.verifyTarget)가 이 표지를 보고 경유 계정으로 먼저 연다.
     * 예전에는 검증 단계에 열린 로그인이 없어 그 계정으로 직접 WinRM 로그인을 했고, WinRM 권한이 없는 로컬 계정은 맞는 값이어도 영원히 '검증 대기' 였다.
     */
    validateNeedsLogin: true,
    /**
     * 값 확인. 이 대상에 열린 로그인이 있으면 그 안에서(인증 1회 · 맞음만 단정), 없으면 그 계정으로 직접 로그인해 본다.
     * 직접 로그인의 거부는 '값이 틀림' 일 수도 '그 계정에 WinRM 권한이 없음' 일 수도 있어 모름으로 돌려준다(SSH 통로와 같다).
     * 답을 받지 못한 끝은 {login, sent} — 이 계정의 값이 나갔는지까지(v3.141 — 나가지 않은 확인을 시도로 세지 않게, 나간 것은 빠뜨리지 않게).
     */
    async validate(t, account, password, { signal, onSecret = null } = {}) {
      if (!WIN_ACCOUNT_RE.test(String(account)) || !t.host || typeof password !== 'string' || !password) return { login: 'error', sent: false };
      const via = t.key ? live.get(t.key) : null;
      if (via && via.credsRef.creds.username !== String(account)) {
        try {
          const v = winValidateStdin({ account });
          onSecret?.();
          const r = await via.call({ args: psEncodedArgs(v.script), stdin: v.stdin(password), timeoutMs: RUN_MS, signal });
          return { login: parseWinValidate(r.stdout) === 'ok' ? 'ok' : 'unknown', sent: true };
        } catch (e) { return { login: 'unknown', sent: e?.afterLogin === true || !(e?.kind || neverSent(e)) }; }   // 값은 로그인한 뒤의 표준 입력으로 간다 — 로그인하지 못했으면 나가지 않았다
      }
      try { onSecret?.(); await run(t, { username: String(account), password }, { args: psEncodedArgs('"PWR hello"'), timeoutMs: LOGIN_MS, signal }); return { login: 'ok', sent: true }; }
      catch (e) {
        if (e?.afterLogin) return { login: 'ok', sent: true };   // 비밀번호는 받아들여졌다(그 뒤 셸 단계의 실패)
        const k = classifyLoginError(e, winrmErrorKinds);
        return { login: k === 'reject' ? 'unknown' : k, ...sentOf(e) };
      }
    },
  };
}

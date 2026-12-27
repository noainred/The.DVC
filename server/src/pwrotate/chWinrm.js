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
const portOf = (t) => { const p = Number(t.port); return Number.isInteger(p) && p > 0 && p < 65536 ? p : WINRM_PORT; };

/** 비밀번호(NTLM 응답)가 나간 뒤의 실패인가 — `winrm/client.js` 가 오류에 적는다. 거부에는 따로 적지 않는다(그 종류가 곧 '받았다' 다 — 빼면 거부가 '보내지 않음' 이 돼 엔진이 닿지 못함으로 바꾸고 다음 계정도 확인하지 않는다). */
const pwWent = (e) => e?.passwordSent === true || e?.afterLogin === true || e?.kind === 'auth-rejected';

export function createWinrmChannel({ _run = winrmRun, tells = _run === winrmRun } = {}) {
  const live = new Map();   // 대상 key → 열려 있는 로그인(다른 계정의 검증에 쓴다)
  const run = (t, creds, o) => _run({ host: t.host, port: portOf(t), username: creds.username, domain: '', password: creds.password, command: 'powershell.exe', maxBytes: 256 * 1024, ...o });

  const open = async (t, account, password, { signal, onPw } = {}) => {
    if (!WIN_ACCOUNT_RE.test(String(account)) || !t.host || typeof password !== 'string' || !password) return { login: 'error' };
    const credsRef = { creds: { username: String(account), password } };
    // 로그인 확인 — 아무것도 바꾸지 않는 한 줄. 인증 뒤의 실패(원격 셸 꺼짐 · 셸 수 상한)는 거부가 아니지만 이 통로로는 일을 못 한다(error).
    try { await run(t, credsRef.creds, { args: psEncodedArgs('"PWR hello"'), timeoutMs: LOGIN_MS, signal }); }
    catch (e) { if (pwWent(e)) onPw?.(); return { login: classifyLoginError(e, winrmErrorKinds) }; }
    const session = {
      persistent: false, family: 'windows',
      async probe(accounts) {
        const r = await run(t, credsRef.creds, { args: psEncodedArgs(winProbeScript(accounts)), timeoutMs: RUN_MS, signal });
        return parseWinProbe(r.stdout);
      },
      trySudo: async () => 'unknown', trySu: async () => 'unknown', trySuDropped: async () => 'unknown',
      async change(p) {
        const mode = p.winMode === 'reset' || typeof p.oldValue !== 'string' || !p.oldValue ? 'reset' : 'change';
        let c;
        try { c = winChangeStdin({ account: p.account, mode }); } catch { return { ok: false, code: 'change-error' }; }
        let r;
        try { r = await run(t, credsRef.creds, { args: psEncodedArgs(c.script), stdin: c.stdin(p.oldValue, p.newValue), timeoutMs: RUN_MS, signal }); }
        catch (e) {
          // 인증 전 · 인증 거부로 끝났으면 스크립트는 돌지 않았다(분명히 미변경). 로그인 뒤의 실패는 어디까지 갔는지 모른다.
          if (!e?.afterLogin && !e?.passwordSent) return { ok: false, code: 'change-error' };
          return { ok: false, unknown: true };
        }
        return parseWinChange(r.stdout);
      },
      /** 로그인 계정의 값이 바뀌었다(검증됨) — 이후 호출은 새 값으로. */
      rekey(newValue) { credsRef.creds = { username: String(account), password: newValue }; },
      async close() { if (live.get(t.key) === entry) { if (entry.prev) live.set(t.key, entry.prev); else live.delete(t.key); } },
    };
    // 로그인 계정 자신의 검증은 새 값으로 한 번 더 연다 — 그 확인이 닫힐 때 먼저 열린 로그인으로 되돌린다
    const entry = { credsRef, prev: t.key ? live.get(t.key) || null : null };
    if (t.key) live.set(t.key, entry);
    return { login: 'ok', session };
  };

  return {
    kind: 'winrm', tellsPw: tells, errorKinds: winrmErrorKinds, open,
    /**
     * 로그인 계정이 아닌 계정의 확인은 **열린 로그인 안에서** 해야 한다(v3.94) — 검증 단계(engine.verifyTarget)가 이 표지를 보고 경유 계정으로 먼저 연다.
     * 예전에는 검증 단계에 열린 로그인이 없어 그 계정으로 직접 WinRM 로그인을 했고, WinRM 권한이 없는 로컬 계정은 맞는 값이어도 영원히 '검증 대기' 였다.
     */
    validateNeedsLogin: true,
    /**
     * 값 확인. 이 대상에 열린 로그인이 있으면 그 안에서(인증 1회 · 맞음만 단정), 없으면 그 계정으로 직접 로그인해 본다.
     * 직접 로그인의 거부는 '값이 틀림' 일 수도 '그 계정에 WinRM 권한이 없음' 일 수도 있어 모름으로 돌려준다(SSH 통로와 같다).
     */
    async validate(t, account, password, { signal, onPw, direct = false } = {}) {   // direct = 열어 둔 관리자 로그인을 쓰지 않고 그 계정으로 바로
      if (!WIN_ACCOUNT_RE.test(String(account)) || !t.host || typeof password !== 'string' || !password) return 'error';
      const via = t.key && !direct ? live.get(t.key) : null;
      if (via && via.credsRef.creds.username !== String(account)) {
        try {
          const v = winValidateStdin({ account }); onPw?.();   // 관리자 로그인은 됐고 값을 담은 명령을 보낸다 — 이 뒤의 실패는 값이 갔는지 가르지 못한다(갔을 수 있음)
          const r = await run(t, via.credsRef.creds, { args: psEncodedArgs(v.script), stdin: v.stdin(password), timeoutMs: RUN_MS, signal });
          return parseWinValidate(r.stdout) === 'ok' ? 'ok' : 'unknown';
        } catch { return 'unknown'; }
      }
      try { await run(t, { username: String(account), password }, { args: psEncodedArgs('"PWR hello"'), timeoutMs: LOGIN_MS, signal }); return 'ok'; }
      catch (e) {
        if (pwWent(e)) onPw?.();
        if (e?.afterLogin) return 'ok';   // 비밀번호는 받아들여졌다(그 뒤 셸 단계의 실패)
        const k = classifyLoginError(e, winrmErrorKinds);
        return k === 'reject' ? 'unknown' : k;
      }
    },
  };
}

/**
 * pwrotate/chGuest.js — VMware Tools 게스트 작업 통로(VM Linux · VM Windows). VM 까지 네트워크가 닿지 않아도 된다(vCenter 경유).
 *
 * 이 통로의 성질(코드 근거 `gpu/guestops.js authXml` — 호출마다 계정 · 비밀번호로 인증)
 *  · **유지되는 접속이 없다** → 로그인 계정 자신을 바꾼 뒤에는 옛 값으로 아무것도 못 한다. 되돌리기도 못 한다(`persistent:false` — 설계 §4-1 H2).
 *  · 표준 입력 통로가 없다 → 비밀번호는 0600 임시 파일 하나로 올리고 **스크립트가 읽자마자 지운다**(기존 `addGuestUser` 와 같은 방식).
 *    파일은 게스트 디스크에 잠깐 존재한다(덮어써 지우지는 않는다) — SSH 통로보다 약한 점이다.
 *  · 로그인 계정 자신을 바꾸면 진행 확인이 옛 값으로 **한 번 거부**된다(그것이 '바뀌었다' 는 신호다). 그 한 번은 피할 수 없다 —
 *    곧바로 새 값으로 인증해 성공하면 실패 횟수는 초기화된다.
 * ⚠ Windows 쪽 스크립트는 실기에서 돌려 보지 못했다(windows.js 머리말).
 */
import crypto from 'node:crypto';
import { isGuestLoginFault, validateGuestCreds, startGuestScript, guestProcessState, readGuestText, deleteGuestFiles } from '../gpu/guestops.js';
import { classifyLoginError } from './classify.js';
import { probeScript, parseProbe, trySudo, trySu, trySuDropped, changeLinux, ACCOUNT_RE } from './linux.js';
import { winProbeScript, parseWinProbe, winChangeScript, parseWinChange, winLauncher, WIN_ACCOUNT_RE } from './windows.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const guestErrorKinds = Object.freeze({ isAuth: (e) => isGuestLoginFault(e) || e?.guestAuth === true });
const rid = () => crypto.randomBytes(9).toString('hex');

const DEFAULT_API = { validateGuestCreds, startGuestScript, guestProcessState, readGuestText, deleteGuestFiles };

/**
 * @param {object} p
 * @param {(vcenterId:string)=>Promise<{c:object, dlHostsOf:(t:object)=>string[]}>} p.clientFor  로그인된 vCenter SOAP 클라이언트(배치가 하나를 돌려 쓴다)
 * @param {object} [p._api] 테스트용 대체
 */
export function createGuestChannel({ clientFor, _api = DEFAULT_API, pollMs = 1000, runMs = 45_000 }) {
  const api = _api;

  /** 스크립트 한 번 실행. 반환 { code, stdout, stderr } 또는 { flipped:true }(진행 확인이 게스트 계정 거부로 끊김 — 비밀번호가 바뀌었을 수 있다). */
  async function gexec(t, creds, scriptText, { files = [], isWindows = false } = {}) {
    const { c, dlHostsOf } = await clientFor(t.vcenterId);
    const dlHosts = dlHostsOf(t);
    let st;
    try { st = await api.startGuestScript(c, t.moref, creds, scriptText, { isWindows, dlHosts, files }); }
    catch (e) {
      // v3.93 점검 ②-2(재현): 올린 뒤 시작에 실패하면 비밀번호 임시 파일(.in)이 게스트에 남았다 — 올린 것을 지우고 던진다
      if (Array.isArray(e?.uploaded) && e.uploaded.length) await api.deleteGuestFiles(c, t.moref, creds, e.uploaded).catch(() => {});
      throw e;
    }
    let live = creds; let flipped = false; let ended = null;
    const until = Date.now() + runMs;
    while (Date.now() < until) {
      await sleep(pollMs);
      try { const s = await api.guestProcessState(c, t.moref, live, st.pid); if (s.ended) { ended = s; break; } }
      catch (e) { if (guestErrorKinds.isAuth(e)) { flipped = true; break; } /* 일시 오류 — 다음 주기에 다시 본다 */ }
    }
    if (flipped) return { flipped: true, cleanup: st.uploaded };
    const out = await api.readGuestText(c, t.moref, live, st.outFile, { dlHosts }).catch(() => ({ text: '' }));
    const err = await api.readGuestText(c, t.moref, live, st.errFile, { dlHosts }).catch(() => ({ text: '' }));
    await api.deleteGuestFiles(c, t.moref, live, st.uploaded).catch(() => {});
    return { code: ended ? ended.exitCode : null, stdout: out.text || '', stderr: err.text || '', timedOut: !ended };
  }

  /** linux.js 가 쓰는 `sh.exec` 모양 — 표준 입력 내용은 0600 파일로 올리고 스크립트가 스스로 지운다. */
  function linuxShell(t, credsRef, state) {
    return {
      async exec(cmd, _timeoutMs, opts = {}) {
        const id = rid();
        const inPath = `/tmp/portal-pwr-${id}.in`;
        const script = ['#!/bin/sh', `( ${cmd}\n) < '${inPath}'`, 'rc=$?', `rm -f '${inPath}' "$0"`, 'exit $rc', ''].join('\n');
        const r = await gexec(t, credsRef.creds, script, { files: [{ path: inPath, content: opts.stdin || '', perm: 0o600 }] });
        if (r.flipped) { state.flip = r; return { code: null, stdout: '', stderr: '', flipped: true }; }
        return r;
      },
    };
  }

  const open = async (t, account, password) => {
    const isWindows = t.family === 'windows';
    if (!(isWindows ? WIN_ACCOUNT_RE : ACCOUNT_RE).test(String(account)) || !t.moref) return { login: 'error' };
    const credsRef = { creds: { username: account, password } };
    let c;
    try { ({ c } = await clientFor(t.vcenterId)); await api.validateGuestCreds(c, t.moref, credsRef.creds); }
    catch (e) { return { login: classifyLoginError(e, guestErrorKinds) }; }
    const state = { flip: null };
    const sh = linuxShell(t, credsRef, state);
    const cleanupWith = async (creds, paths) => { if (paths?.length) await api.deleteGuestFiles(c, t.moref, creds, paths).catch(() => {}); };

    const session = {
      persistent: false, family: t.family,
      async probe(accounts) {
        if (!isWindows) { const r = await sh.exec(probeScript(accounts)); return parseProbe(r.stdout); }
        const id = rid(); const ps1 = `C:\\Windows\\Temp\\portal-pwr-${id}.ps1`;
        const r = await gexec(t, credsRef.creds, winLauncher(ps1), { isWindows: true, files: [{ path: ps1, content: winProbeScript(accounts) }] });
        return r.flipped ? null : parseWinProbe(r.stdout);
      },
      trySudo: (pw) => trySudo(sh, pw),
      trySu: (a, pw) => trySu(sh, a, pw),
      trySuDropped: (a, pw) => trySuDropped(sh, a, pw),
      async change(p) {
        state.flip = null;
        if (!isWindows) {
          const r = await changeLinux(sh, p);
          // 로그인 계정 자신을 바꿨고 진행 확인이 거부로 끊겼다 = 바뀌었다는 신호. 결과는 엔진의 검증(새 값 인증)이 확정한다.
          if (state.flip) { session._pendingCleanup = state.flip.cleanup; return p.self ? { ok: true, flipped: true } : { ok: false, unknown: true }; }
          return r;
        }
        const id = rid(); const ps1 = `C:\\Windows\\Temp\\portal-pwr-${id}.ps1`; const pwFile = `C:\\Windows\\Temp\\portal-pwr-${id}.in`;
        const mode = p.winMode === 'reset' || typeof p.oldValue !== 'string' || !p.oldValue ? 'reset' : 'change';
        const r = await gexec(t, credsRef.creds, winLauncher(ps1), { isWindows: true, files: [
          { path: pwFile, content: `${mode === 'change' ? p.oldValue : ''}\r\n${p.newValue}\r\n` },
          { path: ps1, content: winChangeScript({ account: p.account, pwFile, mode }) },
        ] });
        if (r.flipped) { session._pendingCleanup = r.cleanup; return p.self ? { ok: true, flipped: true } : { ok: false, unknown: true }; }
        return parseWinChange(r.stdout);
      },
      /** 로그인 계정의 값이 바뀌었다(검증됨) — 이후 호출 · 정리는 새 값으로. */
      rekey(newValue) { credsRef.creds = { username: account, password: newValue }; },
      async close() { await cleanupWith(credsRef.creds, session._pendingCleanup); session._pendingCleanup = null; },
      _pendingCleanup: null,
    };
    return { login: 'ok', session };
  };

  return {
    kind: 'guest', errorKinds: guestErrorKinds, open,
    /** 인증만 확인(게스트에서 아무것도 실행하지 않는다). 로컬 계정이면 SSH 설정과 무관하게 판정된다. */
    async validate(t, account, password) {
      try { const { c } = await clientFor(t.vcenterId); await api.validateGuestCreds(c, t.moref, { username: account, password }); return 'ok'; }
      catch (e) { return classifyLoginError(e, guestErrorKinds); }
    },
  };
}

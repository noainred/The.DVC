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
import { isGuestLoginFault, validateGuestCreds, startGuestScript, guestProcessState, readGuestText, deleteGuestFiles, guestManagerRefs, OUT_BLOCKED_EXIT } from '../gpu/guestops.js';
import { neverSent } from '../util/notSent.js';
import { classifyLoginError } from './classify.js';
import { probeScript, parseProbe, trySudo, trySu, trySuDropped, changeLinux, verifyHash, ACCOUNT_RE } from './linux.js';
import { winProbeScript, parseWinProbe, winChangeScript, parseWinChange, winLauncher, WIN_ACCOUNT_RE } from './windows.js';
import { holdGate } from './acctHold.js';

/** 기다리되 신호가 오면 바로 깬다(장비당 시한 — 남은 주기를 채우지 않는다). */
const sleep = (ms, signal) => new Promise((r) => {
  if (signal?.aborted) { r(); return; }
  const done = () => { clearTimeout(t); signal?.removeEventListener('abort', done); r(); };
  const t = setTimeout(done, ms);
  signal?.addEventListener('abort', done, { once: true });
});
const notStarted = (msg) => Object.assign(new Error(msg), { name: 'AbortError', notStarted: true });
export const guestErrorKinds = Object.freeze({ isAuth: (e) => isGuestLoginFault(e) || e?.guestAuth === true });
/**
 * 게스트 로그온을 시도하지 않고 끝난 것이 분명한 오류 이름. 이 호출이 선언한 오류는 GuestOperationsFault · InvalidState · TaskInProgress 셋과 그 하위다(vSphere API 의 형 정보 — pyVmomi 9.1 로 확인).
 *   가른 규칙: VM · 호스트의 상태 · 다른 작업 중 · vCenter 권한 · Tools 가 그 기능을 하지 않음 = 시도하지 않음. 이름이 없거나 여기 없는 것(GuestOperationsFault 자체 · 호스트 통신 오류 …)은 보낸 것으로 본다.
 */
const NO_LOGON_FAULTS = new Set(['TaskInProgress', 'VAppTaskInProgress', 'InvalidState', 'InvalidPowerState', 'InvalidVmState', 'InvalidHostState', 'InvalidHostConnectionState', 'InvalidDatastoreState', 'NoActiveHostInCluster',
  'QuestionPending', 'EncryptionKeyRequired', 'GuestOperationsUnavailable', 'GuestComponentsOutOfDate', 'OperationDisabledByGuest', 'OperationNotSupportedByGuest', 'ToolsUnavailable',
  'NoPermission', 'NotAuthenticated', 'RestrictedVersion', 'ManagedObjectNotFound', 'NotSupported', 'HostNotConnected', 'HostNotReachable']);
/**
 * 게스트에 값이 닿기 전에 끝난 것이 분명한 실패 — 위 오류 · vCenter 에 연결하지 못함. vCenter 가 게스트에 로그온을 시도하지 않았다.
 *   ‘보냈다’ 로 세면 vCenter 점검 한 번에 그 vCenter 의 VM 전체가 주기 재검증에서 빠졌다(재현). 이름이 없으면 문구로 본다(vCenter 가 영어로 답할 때만 — 아니면 보낸 것으로 본다).
 */
const beforeGuest = (e) => NO_LOGON_FAULTS.has(e?.fault) || e?.unsupported === true || neverSent(e)
  || (!e?.fault && /guest operations agent could not be contacted|attempted operation cannot be performed in the current state|session is not authenticated/i.test(String(e?.message || '').slice(0, 600)));
/** 로그온 확인이 던진 오류 → 로그인 결과. 값이 나갔으면 onSecret 으로 알린다. 나가지 않은 채 까닭을 모르면 ‘닿지 못함’ 이다(값과 무관한 실패다). 시한에 끊긴 확인은 거부가 아니다. */
function failed(e, asked, { signal, onSecret }, gate = null) {
  const sent = asked && !beforeGuest(e); if (sent) onSecret?.();
  const l = signal?.aborted ? 'timeout' : classifyLoginError(e, guestErrorKinds);
  // 19회차(R18-M1): 장부에 알리는 결과 — 보낸 값의 게스트 계정 거부(잠금 표지 포함)만 실패 로그온 · 보냈는데 판정 못 함은 결과 모름 · 보내지 않음
  gate?.told(!sent ? 'none' : l === 'reject' || l === 'lockout' ? 'reject' : 'sent');
  return !sent && l === 'error' ? 'unreachable' : l;
}
const rid = () => crypto.randomBytes(9).toString('hex');

const DEFAULT_API = { validateGuestCreds, startGuestScript, guestProcessState, readGuestText, deleteGuestFiles, guestManagerRefs };

/**
 * @param {object} p
 * @param {(vcenterId:string, signal?:AbortSignal)=>Promise<{c:object, dlHostsOf:(t:object)=>string[]}>} p.clientFor  로그인된 vCenter SOAP 클라이언트(배치가 세션 하나를 돌려 쓴다).
 *   signal 을 주면 **그 대상의 시한에 묶인** 클라이언트를 받는다(exec.js sessionView) — 시한이 지나면 진행 중인 SOAP 요청이 실제로 끊긴다(v3.94).
 *   이 통로는 그에 더해 걸음마다 신호를 본다: 시작 요청을 보내기 전이면 `notStarted`(미변경), 보낸 뒤면 끝 코드 없는 결과(= 결과 모름)로 돌려준다.
 * @param {object} [p._api] 테스트용 대체
 */
export function createGuestChannel({ clientFor, _api = DEFAULT_API, pollMs = 1000, runMs = 45_000 }) {
  const api = _api;

  /** 관리자 참조(processManager · fileManager · authManager) — 대상마다 한 번 얻어 돌려 쓴다(호출마다 조회하지 않는다 · 시한 뒤 정리에도 쓴다). 못 얻으면 null(예전처럼 호출마다 조회). */
  const refsOf = async (c) => (typeof api.guestManagerRefs === 'function' ? api.guestManagerRefs(c).catch(() => null) : null);

  /**
   * 스크립트 한 번 실행. 반환 { code, stdout, stderr } 또는 { flipped:true }(진행 확인이 게스트 계정 거부로 끊김 — 비밀번호가 바뀌었을 수 있다).
   * 시한(signal): 시작 전이면 notStarted 로 던지고, 시작 뒤면 기다리기를 그만두고 { code:null, timedOut:true }(결과 모름)로 돌려준다. 정리는 시한 뒤에도 보낸다.
   */
  async function gexec(t, creds, scriptText, { files = [], isWindows = false, signal = null, managers = null } = {}) {
    if (signal?.aborted) throw notStarted('대상 시한 — 시작하지 않음');
    const { c, dlHostsOf } = await clientFor(t.vcenterId, signal).catch((e) => { throw Object.assign(e, { notStarted: true }); });
    const dlHosts = dlHostsOf(t);
    const mo = managers ? { managers } : {};
    let st;
    try { st = await api.startGuestScript(c, t.moref, creds, scriptText, { isWindows, dlHosts, files, ...mo }); }
    catch (e) {
      // v3.93 점검 ②-2(재현): 올린 뒤 시작에 실패하면 비밀번호 임시 파일(.in)이 게스트에 남았다 — 올린 것을 지우고 던진다
      if (Array.isArray(e?.uploaded) && e.uploaded.length) await api.deleteGuestFiles(c, t.moref, creds, e.uploaded, { dirs: e.outDir ? [e.outDir] : [], ...mo }).catch(() => {});
      throw e;
    }
    const live = creds; let flipped = false; let ended = null; let sawRunning = false;
    const until = Date.now() + runMs;
    while (Date.now() < until && !signal?.aborted) {
      await sleep(pollMs, signal);
      if (signal?.aborted) break;
      try { const s = await api.guestProcessState(c, t.moref, live, st.pid, mo); if (s.ended) { ended = s; break; } sawRunning = true; }
      catch (e) { if (guestErrorKinds.isAuth(e)) { flipped = true; break; } /* 일시 오류 — 다음 주기에 다시 본다 */ }
    }
    // 출력 폴더가 우리 것인가(v3.78 규약): 미리 만든 폴더면 확정 · 내려간 길이면 '끝 코드가 있고 113 이 아님' 또는 '돌고 있는 것을 봄' 일 때만. 아니면 지우지 않는다(남의 것일 수 있다).
    const blocked = !isWindows && !!st.outDir && !!ended && ended.exitCode === OUT_BLOCKED_EXIT;
    const ownDir = !!st.outDir && (st.made === true || (ended ? ended.exitCode != null && !blocked : sawRunning));
    const dirs = ownDir ? [st.outDir] : [];
    if (flipped) return { flipped: true, cleanup: { paths: st.uploaded, dirs } };
    // 113 — 출력 자리를 남이 차지했거나 확인하지 못했다. 스크립트는 돌지 않았고 그 자리는 읽지 않는다(위조된 출력을 결과로 받지 않는다).
    if (blocked) { await api.deleteGuestFiles(c, t.moref, live, st.uploaded, { dirs, ...mo }).catch(() => {}); return { code: OUT_BLOCKED_EXIT, stdout: '', stderr: '', outputBlocked: true }; }
    const out = await api.readGuestText(c, t.moref, live, st.outFile, { dlHosts, ...mo }).catch(() => ({ text: '' }));
    const err = await api.readGuestText(c, t.moref, live, st.errFile, { dlHosts, ...mo }).catch(() => ({ text: '' }));
    await api.deleteGuestFiles(c, t.moref, live, st.uploaded, { dirs, ...mo }).catch(() => {});
    return { code: ended ? ended.exitCode : null, stdout: out.text || '', stderr: err.text || '', timedOut: !ended };
  }

  /** linux.js 가 쓰는 `sh.exec` 모양 — 표준 입력 내용은 0600 파일로 올리고 스크립트가 스스로 지운다. */
  function linuxShell(t, credsRef, state, ctx) {
    return {
      async exec(cmd, _timeoutMs, opts = {}) {
        const id = rid();
        const inPath = `/tmp/portal-pwr-${id}.in`;
        const script = ['#!/bin/sh', `( ${cmd}\n) < '${inPath}'`, 'rc=$?', `rm -f '${inPath}' "$0"`, 'exit $rc', ''].join('\n');
        const r = await gexec(t, credsRef.creds, script, { files: [{ path: inPath, content: opts.stdin || '', perm: 0o600 }], signal: ctx.signal, managers: ctx.managers });
        if (r.flipped) { state.flip = r; return { code: null, stdout: '', stderr: '', flipped: true }; }
        return r;
      },
    };
  }

  const open = async (t, account, password, { signal, onSecret, pass = null, afterSend = false, periodic = false } = {}) => {
    const isWindows = t.family === 'windows';
    if (!(isWindows ? WIN_ACCOUNT_RE : ACCOUNT_RE).test(String(account)) || !t.moref) return { login: 'error' };
    if (signal?.aborted) return { login: 'timeout' };
    // 17회차(사용자 결정 P-1 — acctHold.js): 로그인(ValidateCredentialsInGuest) 전에 OS 보안 게스트 계정 장부가 이 계정 키 · 이 vCenter 를 막았는지 본다 — 막혔으면 보내지 않는다.
    //   열린 뒤의 호출(시작 · 진행 확인 · 읽기 · 지우기)은 방금 이 VM 이 받아들인 같은 계정이라 다시 보지 않는다(변경 도중에 끊지 않는다).
    // 19회차(반증 R18-M1 — holdGate): 굳은 끊김도 식힘 뒤 실행(pass)마다 한 번 · 변경을 보낸 뒤 그 새 값의 확인(afterSend)은 막지 않는다 — 결과는 장부에 알린다(gate.told).
    const gate = await holdGate(account, password, { vcId: t.vcenterId, pass, afterSend, periodic, signal });
    if (gate.held) return { login: 'held', held: gate.held };
    const credsRef = { creds: { username: account, password } };
    let c; let managers = null; let asked = false;   // asked = 게스트 로그온을 물었다(그 앞의 실패 — vCenter 로그인 · 점검중 · 위임 · 관리자 조회 — 에서는 값이 나가지 않는다)
    try {
      ({ c } = await clientFor(t.vcenterId, signal));
      managers = await refsOf(c);
      await api.validateGuestCreds(c, t.moref, credsRef.creds, { ...(managers?.authManager ? { authManager: managers.authManager } : {}), onAsk: () => { asked = true; } }); onSecret?.();
      gate.told('ok');
    } catch (e) { return { login: failed(e, asked, { signal, onSecret }, gate) }; }
    finally { gate.told('none'); }   // 위에서 알리지 못한 길은 보내지 않음으로(한 번만 듣는다)
    const state = { flip: null };
    const ctx = { signal, managers };
    const sh = linuxShell(t, credsRef, state, ctx);
    const cleanupWith = async (creds, cl) => { if (cl?.paths?.length || cl?.dirs?.length) await api.deleteGuestFiles(c, t.moref, creds, cl.paths || [], { dirs: cl.dirs || [], ...(managers ? { managers } : {}) }).catch(() => {}); };

    const session = {
      persistent: false, family: t.family,
      async probe(accounts) {
        if (!isWindows) { const r = await sh.exec(probeScript(accounts)); return parseProbe(r.stdout); }
        const id = rid(); const ps1 = `C:\\Windows\\Temp\\portal-pwr-${id}.ps1`;
        const r = await gexec(t, credsRef.creds, winLauncher(ps1), { isWindows: true, files: [{ path: ps1, content: winProbeScript(accounts) }], signal, managers });
        return r.flipped ? null : parseWinProbe(r.stdout);
      },
      trySudo: (pw) => trySudo(sh, pw),
      trySu: (a, pw) => trySu(sh, a, pw),
      trySuDropped: (a, pw) => trySuDropped(sh, a, pw),
      ...(isWindows ? {} : { verifyHash: (p) => verifyHash(sh, p) }),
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
        ], signal, managers });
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
    kind: 'guest', errorKinds: guestErrorKinds, tellsSecret: true, open,
    /**
     * 인증만 확인(게스트에서 아무것도 실행하지 않는다). **맞음만 단정한다**(v3.116 점검 C3): 이 함수는 로그인 계정이 아닌 계정의 확인에만 쓰인다
     * (로그인 계정 자신은 엔진이 `open` 으로 확인한다). 그런 계정의 거부는 '값이 틀림' 일 수도 '그 계정의 로그인이 막힘'(사용 중지 · 로컬 로그온 거부)일 수도 있어
     * 모름(검증 대기)으로 돌려준다 — SSH · WinRM 통로와 같다. 예전에는 거부를 그대로 돌려 변경이 성공한 서버가 '확인 필요' 로 멈췄다.
     */
    async validate(t, account, password, { signal, onSecret, pass = null, afterSend = false, periodic = false } = {}) {
      if (signal?.aborted) return 'timeout'; let asked = false;
      // 17회차 P-1 — 장부가 막은 계정 키에는 확인도 보내지 않는다(onSecret 을 부르지 않는다 — 보내지 않았다) · 19회차 — 열기와 같은 holdGate(실행마다 한 번 · afterSend · 결과 알림)
      const gate = await holdGate(account, password, { vcId: t.vcenterId, pass, afterSend, periodic, signal });
      if (gate.held) return 'held';
      try { const { c } = await clientFor(t.vcenterId, signal); await api.validateGuestCreds(c, t.moref, { username: account, password }, { onAsk: () => { asked = true; } }); onSecret?.(); gate.told('ok'); return 'ok'; }
      catch (e) { const k = failed(e, asked, { signal, onSecret }, gate); return k === 'reject' ? 'unknown' : k; }
      finally { gate.told('none'); }
    },
  };
}

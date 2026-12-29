/**
 * sshaccess/readServer.js — **서버 한 대에 한 번 로그인해 기능이 등록한 고정 읽기 묶음을 돌린다**(서버 접속 코어 · 설계 docs/design/server-access §4.2 · §4.5).
 *
 * 순서: ① 등록부에서 서버(엣지 위임 서버는 그 엣지에서 — 중앙은 붙지 않는다 · 수집을 끈 서버는 붙지 않는다) → ② 자격 해석(refs.withResolvedAuth — 서버 단독 →
 *   법인 › OS 종류 → 법인 · 법인 사용 중지 · 허용 기능 · 계정 정지 · 바꿔치기 판정이 여기서 끝난다) → ③ 탐침(공통 계정 비밀번호는 accountGate · 서버 단독 비밀번호는
 *   호출부가 준 일괄 문 `credGate` — 같은 계정명 · 비밀번호로 가는 일괄 안의 접속은 첫 결과를 본 뒤에) → ④ 로그인 한 번 + 명령 하나(시한 · 출력 상한) →
 *   ⑤ 결과 기록(outcome — 키 · 계정 사용 기록 · 로그인 거부면 계정 단위 정지).
 * 하는 일만: 명령은 **기능이 넘긴 고정 문자열**이다(이 함수는 글자를 이어 붙이지 않는다 — 사용자 입력이 명령에 들어갈 길이 없다).
 *   키가 거부되면 비밀번호로 넘어가지 않는다 · 다시 시도하지 않는다 · 비밀번호는 **한 번만** 보낸다(ssh2 의 keyboard-interactive 재시도 끔 — 반증 F1) ·
 *   자격이 없으면 붙지 않는다(빈 비밀번호로 시도해 계정을 잠그지 않게).
 * 시한: 로그인(readyTimeout) + 명령(plan.timeoutMs) < 장비 시한(deadlineMs) — 시험이 산수를 고정한다. 명령 시한 · 출력 상한에 걸리면 던지지 않고 받은 만큼 돌려준다
 *   (`code: 'exec-timeout' | 'exec-truncated'` + stdout — 기능이 끝 표지로 잘림을 판정한다 · 로그인은 성공이므로 탐침은 ok — 반증 F6).
 * 전송: SSH(Windows 는 OpenSSH Server + PowerShell) 또는 **WinRM HTTPS + NTLMv2**(v3.25 3단계 — Windows 단계 지정이 WinRM 일 때 · 비밀번호만 · 인증서는 장비 신뢰 판정 ·
 *   같은 탐침 · 같은 결과 기록). WinRM 은 명령 시한에 받은 칸을 돌려주지 않는다(전부 아니면 실패 — 한계). 실제 Windows 서버로는 확인하지 못했다(설계 §8.4).
 * 돌려주는 것: 비밀 없음 — `{ ok, code, reason, os, via, auth:{kind, account, source}, stdout, stderr, ms, exit }`(exit = 명령의 끝 코드 · 모르면 null)(stdout 은 기능이 해석한다 · 화면 · 저장에 원문을 싣지 않는다).
 */
import { listBmServersRaw, registryLoadError } from '../bmstor/registry.js';
import { withResolvedAuth, effectiveAccountOf, AUTH_ERROR } from '../bmusage/onboard/refs.js';
import { withSsh, isSshAuthError, isSshHostKeyError } from '../proxy/sshExec.js';
import { withDeadline } from '../util/deadline.js';
import { gateAccountLogin } from './accountGate.js';
import { noteLogin } from './accountTrust.js';
import { winrmRun, ntlmNameOf, WINRM_PORT, WINRM_CBT_REASON } from '../winrm/client.js';   // v3.25(3단계) — Windows 단계 지정이 WinRM 일 때
import { noteCredUse } from './outcome.js';
import { authStopText } from '../util/authGuard.js';
// 점검 3회차 R3S-2: 일괄 문 · 열쇠는 무의존 leaf 하나(credGate.js) — 두 폴러(bm-storage · bm-usage)가 주기마다 같은 문을 쓴다. 예전 이름으로도 내보낸다(batch.js · 시험).
import { makeCredGate, credKey } from './credGate.js';
import { markPwUnproven, wasPwUnproven, pwUnprovenLogin, noPwLoginText, pwUnsentLogin, pwUnsentWhy, NO_PW_LOGIN } from './loginMark.js';   // 비밀번호를 받기 전에 받아 준 로그인 — 비밀번호의 판정이 아니다
export { makeCredGate, credKey };
/*
 * 점검 2회차 C1(재현 — 폴러 1회 정지 뒤 서버 명령 3번 → 틀린 비밀번호 +3): 서버 단독 비밀번호(공통 계정 · 키 아님)는 일괄 문(한 일괄 동안)만 지났다 —
 *   설계 §4.2 ④ ‘서버 정지’ 검사가 없어 누를 때마다 같은 틀린 비밀번호가 나갔다. 이제 같은 등록부 서버의 **스토리지 수집 인증 정지**(bmstor-auth-stops — 하나)를
 *   접속 전에 보고, 이 코어가 본 거부 · 성공도 거기에 적는다(폴러와 같은 기록 — 비밀번호를 고치거나, SSH 는 ‘연결 시험’ · ‘지금 수집’ · WinRM 은 ‘한 대로 다시 확인’ 이 통하면 풀린다).
 */
async function bmstorGuard() { try { return await import('../bmstor/poller.js'); } catch { return null; } }

const t = (v, n = 256) => String(v ?? '').trim().slice(0, n);
/** 로그인 시한(ssh2 readyTimeout) — 명령 시한과 더해 장비 시한보다 작아야 한다(시험). */
export const READ_LOGIN_TIMEOUT_MS = 15_000;
export const READ_DEADLINE_MS = 60_000;

/** 읽기 결과 코드(화면 문구 · 시험이 같은 열쇠를 쓴다). */
export const READ_CODES = Object.freeze(['ok', 'not-found', 'registry-unreadable', 'edge-delegated', 'disabled', 'not-configured', 'cred', 'auth-rejected', 'same-cred-rejected',
  'hostkey', 'tls', 'timeout', 'exec-timeout', 'exec-truncated', 'connect', 'no-plan']);

/**
 * 이 서버만의 비밀번호로 WinRM 에 붙는 서버의 정지를 푸는 길 — 연결 시험은 SSH 로 붙어 이 정지를 풀지 못하고, ‘지금 수집’ 은 SSH 가 있는 서버에서만 통한다(안내한 대로 해도 풀리지 않았다 — 재현).
 *   service.verifyAccount 가 그 서버를 고르면 이 서버만의 비밀번호로 WinRM 에 한 번 로그인해 본다.
 */
const WINRM_OWN_RESUME = '설정 › 보안 › 서버 접속 › 공통 계정의 ‘한 대로 다시 확인’ 에서 이 서버를 골라 로그인되면 풀립니다.';

/*
 * 일괄 문(서버 단독 비밀번호 — 반증 F2): 같은 계정명 · 비밀번호(해시)로 가는 일괄 안의 접속은 첫 결과를 본 뒤에 — 본체는 credGate.js(판정 credVerdict 하나 ·
 *   loginMark 의 wasLoggedIn · wasPasswordSent). 거부면 나머지는 보내지 않는다(`same-cred-rejected`) · 성공이면 함께 · 연결 실패면 다음 하나가 탐침(일괄은 끝까지 — missMax 없음).
 */

/**
 * @param {string} serverId  bm-storage 등록부 id
 * @param {{feature:string, plan:{linux?:{command:string,timeoutMs:number,maxBytes?:number,stderrMax?:number}, windows?:{command:string,timeoutMs:number,maxBytes?:number,stderrMax?:number}}, deadlineMs?:number, signal?:AbortSignal,
 *          by?:string, trigger?:string, credGate?:Function}} o
 *   plan — OS 마다 고정 명령 하나. 서버에 OS 를 정하지 않았으면 linux 로 읽는다(추측해서 두 OS 를 차례로 대 보지 않는다 — 계정 잠금).
 */
export async function readServer(serverId, { feature, plan = {}, deadlineMs = READ_DEADLINE_MS, signal, by = '', trigger = 'manual', credGate = null } = {}) {
  const t0 = Date.now();
  if (registryLoadError()) return { ok: false, code: 'registry-unreadable', reason: 'OS 계정 등록부(bm-storage.json)를 읽지 못했습니다 — 접속하지 않았습니다.' };
  const raw = listBmServersRaw().find((s) => s.id === t(serverId, 64));
  if (!raw) return { ok: false, code: 'not-found', reason: '서버를 찾을 수 없습니다.' };
  if (t(raw.agent)) return { ok: false, code: 'edge-delegated', reason: `엣지(${t(raw.agent, 64)})가 수집하는 서버입니다 — 그 엣지 포탈의 같은 화면에서 읽습니다(비밀은 법인 밖으로 나가지 않습니다).` };
  if (raw.enabled === false) return { ok: false, code: 'disabled', reason: '수집을 끈 서버입니다 — 붙지 않습니다(베어메탈 스토리지에서 켜면 읽습니다).' };
  const os = raw.os === 'windows' ? 'windows' : 'linux';
  const step = plan[os];
  if (!step || typeof step.command !== 'string' || !step.command) return { ok: false, code: 'no-plan', os, reason: `이 기능은 ${os === 'windows' ? 'Windows' : 'Linux'} 읽기 묶음이 없습니다.` };
  // 접속 방식은 effectiveAccountOf 하나가 정한다(등록부 원본의 via 칸은 보지 않는다 · v3.25 3단계 반증 F9): 물려받은 Windows 단계 지정 · 구분 전체 계정이 WinRM 일 때만(이 서버만의 비밀번호로 나뉜 서버도 지정은 그대로다).
  const ef = effectiveAccountOf(raw, { feature });
  const viaWinrm = os === 'windows' && ef.via === 'winrm';
  const [srv] = withResolvedAuth([raw], { feature, winrm: viaWinrm });
  const auth = { kind: srv.privateKey ? 'key' : 'password', account: t(srv.credAccountName || '', 64), source: t(srv.credSource || (srv.keyRef || srv.credRef ? 'own' : ''), 16) };
  // 계정이 없는 경우(승인이 풀림 · 승인했지만 지정 없음 — 점검 1회차 T3)는 ‘계정 없음’ 으로 — 판정에 막힌 것과 따로 보인다
  if (['not-configured', 'no-account', 'own-feature', 'inherit-pending'].includes(srv.authErrorCode)) return { ok: false, code: 'not-configured', credCode: srv.authErrorCode, reason: String(srv.authError || '').slice(0, 300), os, auth };
  if (srv.authErrorCode) return { ok: false, code: 'cred', credCode: srv.authErrorCode, reason: String(srv.authError || '').slice(0, 300), os, auth };
  if (!srv.privateKey && !srv.password) return { ok: false, code: 'not-configured', os, auth, reason: '이 서버에 정한 계정이 없습니다(따로 정함 · 물려받기 승인 모두 없음) — 설정 › 보안 › 서버 접속에서 정하세요.' };
  // 시한은 탐침 대기 밖에서 연다(run 안) — 호출부 signal(일괄 취소)과 합친다. 시한이 오면 세션째 끊는다(withSsh signal).
  // 점검 1회차 R2 · T4: 로그인 뒤의 실패(채널 · 연결 끊김 · 시한)는 loggedIn 을 단다 — 비밀번호는 받아들여졌으니 계정 탐침은 ‘성공’ 으로 본다(‘모름’ 이면 같은 계정 서버를 하나씩 직렬로 돌렸다).
  //   2회차 보안 B1: 비밀번호를 보낸 뒤 판정을 받지 못한 실패는 passwordSent 를 단다(탐침 문 · 일괄 문이 남은 서버에 이어 보내지 않는다).
  const run = (hooks = null) => {
    // unproven — 서버가 비밀번호를 받기 전에 로그인을 받아 줬다(sshaccess/loginMark.js): 읽은 것은 그대로 돌려주되 계정 탐침 · 정지 기록 · 사용 기록에 '통함' 으로 넣지 않는다
    //   19회차 PN-L2: 그 순간 문(일괄 문 · 계정 탐침)의 탐침 자리를 판정 없이 놓는다(hooks.unproven — 묻지 않는 서버끼리 하나씩 줄 서지 않게)
    let logged = false; let pwSent = false; let keySent = false; let unproven = false; const mk = (o) => (unproven ? markPwUnproven(o) : o);   // keySent — 키를 실제로 냈다(19회차 PN-L8)
    // v3.141: 비밀번호를 보내지 않은 채 끝났다(pwUnsent — 두 문이 본다) — 비밀번호 로그인을 받지 않는 서버면 거부가 아니다(loginMark)
    const ended = (e) => { const denied = !logged && isSshAuthError(e); const how = { denied, privateKey: srv.privateKey, sent: pwSent }; const noPw = noPwLoginText(e, how);
      return { error: noPw || String(e?.message || e), authFailed: denied && !noPw, noPwLogin: !!noPw, pwUnsent: pwUnsentLogin(how), unsentWhy: pwUnsentWhy(e, how) }; };
    return withDeadline(deadlineMs, (sig) => withSsh({ host: String(srv.host), port: Number(srv.port) || 22, username: srv.username || 'root', password: srv.password || '',
      privateKey: srv.privateKey, passphrase: srv.passphrase, readyTimeout: READ_LOGIN_TIMEOUT_MS, singlePasswordAttempt: true, onPasswordSent: () => { pwSent = true; }, onKeySent: () => { keySent = true; }, signal: signal ? AbortSignal.any([sig, signal]) : sig },
    async ({ exec }) => { logged = true; noteLogin(srv); unproven = pwUnprovenLogin({ privateKey: srv.privateKey, sent: pwSent, keySent }); if (unproven) try { hooks?.unproven?.(); } catch { /* */ } return { out: await exec(step.command, step.timeoutMs, { partial: true, maxBytes: step.maxBytes }) }; })
      // 로그인에 성공하면 명령이 시한 · 상한에 걸려도 ok(탐침 판정 — 비밀번호는 맞았다)
      .then((x) => mk({ ok: true, out: x.out }))
      .catch((e) => mk({ ok: false, ...ended(e), hostkey: isSshHostKeyError(e), notConnected: isSshHostKeyError(e), timeout: sig.aborted || !!signal?.aborted, loggedIn: logged, passwordSent: pwSent && !logged })), '서버 읽기 시한 초과')
      .catch((e) => mk({ ok: false, error: String(e?.message || e), timeout: true, loggedIn: logged, passwordSent: pwSent && !logged }));
  };
  // v3.25(3단계): Windows 단계 지정이 WinRM 이면 WinRM HTTPS + NTLM 으로(비밀번호만 — resolveOsAuth(winrm) 가 키를 쓰지 않게 이미 막았다)
  if (viaWinrm && (!step.winrm || !srv.password)) return { ok: false, code: 'no-plan', os, auth, reason: 'WinRM 으로 읽을 묶음이나 비밀번호가 없습니다.' };
  const runWinrm = () => withDeadline(deadlineMs, async (sig) => {
    const { username, domain } = ntlmNameOf(srv.username);
    try {
      const out = await winrmRun({ host: String(srv.host), port: Number(ef.port) || WINRM_PORT, username, domain, password: srv.password, command: step.winrm.command, args: [...step.winrm.args],
        timeoutMs: Math.max(5_000, deadlineMs - 2_000), signal: signal ? AbortSignal.any([sig, signal]) : sig, maxBytes: step.maxBytes || 1024 * 1024, stderrMax: Number(step.stderrMax) > 0 ? Number(step.stderrMax) : 2000 });
      return { ok: true, out: { code: out.exitCode, stdout: out.stdout, stderr: out.stderr } };
    } catch (e) {
      const k = e?.kind || '';
      return { ok: false, error: String(e?.message || e), authFailed: k === 'auth-rejected', tls: k === 'tls-peer' || k === 'cbt', cbt: k === 'cbt', timeout: k === 'timeout' || sig.aborted, tooLarge: k === 'too-large', loggedIn: e?.afterLogin === true, passwordSent: e?.passwordSent === true, notConnected: e?.preAuthConfig === true, faultWhy: typeof e?.faultWhy === 'string' ? e.faultWhy : '' };
    }
  }, '서버 읽기 시한 초과').catch((e) => ({ ok: false, error: String(e?.message || e), timeout: true }));
  const viaAccount = srv.credAccountId && srv.credVersion != null;
  // 2회차(기능 낮음 7): 걸린 시간은 접속을 시작한 때부터(계정 탐침 · 일괄 문 대기는 넣지 않는다)
  let runAt = 0;
  const doRun = (hooks) => { runAt = Date.now(); return viaWinrm ? runWinrm() : run(hooks); };
  const ownPw = !viaAccount && !srv.privateKey && !srv.keyFingerprint && !!srv.password;
  const BG = ownPw ? await bmstorGuard() : null;
  if (ownPw) {
    const stop = BG?.bmstorAuthStopFor?.(srv, feature || undefined) || null;
    // 3회차 F5: 정지 기록 파일을 못 읽는 동안의 정지는 그 사유 그대로(authStopText — 소비처가 ‘거부’ 문장을 지어내지 않는다 · 127회차 규칙)
    if (stop) return { ok: false, code: 'cred', credCode: 'server-auth-stopped', os, auth, reason: authStopText(stop, (x) => `이 서버의 비밀번호는 앞서 로그인이 거부돼 멈춰 있습니다(${Number(x.attempts) > 0 ? `${x.attempts}회 · ` : ''}계정 잠금 방지 — 보내지 않았습니다). ${viaWinrm ? `비밀번호를 바꿔 넣거나, 서버 쪽을 고쳤다면 ${WINRM_OWN_RESUME}` : '비밀번호를 고치거나(서버 쪽을 되돌렸다면) 서버 접속의 ‘연결 시험’ 이나 베어메탈 스토리지의 ‘지금 수집’ 이 성공하면 풀립니다.'}`) };
  }
  const gated = viaAccount
    ? () => gateAccountLogin(srv, doRun, { feature, channel: viaWinrm ? 'winrm' : 'ssh', rejected: (x) => x?.authFailed === true, stopped: (code) => ({ ok: false, gated: code }) })
    : (!srv.privateKey && typeof credGate === 'function' ? () => credGate(credKey(srv), doRun) : doRun);
  const r = await gated();
  if (r.gated) return { ok: false, code: 'cred', credCode: r.gated, os, auth, reason: AUTH_ERROR[r.gated] || AUTH_ERROR['account-stopped'] };
  if (r.sameCredRejected) return { ok: false, code: 'same-cred-rejected', os, auth, reason: '같은 계정명 · 비밀번호로 이번 일괄에서 먼저 읽은 서버가 로그인을 거부했거나 판정을 시한 안에 받지 못해 이 서버에는 보내지 않았습니다(계정 잠금 방지).' };
  const unproven = wasPwUnproven(r);   // 비밀번호를 받기 전에 받아 준 로그인 — 정지를 풀지 않고 · 사용 기록도 '통함' 이 아니다
  if (ownPw && BG && !r.gated && !r.sameCredRejected && !unproven) BG.bmstorNoteManualAuth?.(srv, { ok: !!r.ok || r.loggedIn === true, rejected: r.authFailed === true, feature });
  // 키 · 공통 계정 · 이 서버만의 비밀번호의 사용 기록(로그인 거부의 처리는 문이 이미 했다 — accountTrust 하나)
  noteCredUse(srv, { ok: !!r.ok && !unproven, rejected: r.authFailed === true, code: unproven ? 'pw-unasked' : r.ok ? 'ok' : r.noPwLogin ? NO_PW_LOGIN : (r.timeout ? 'timeout' : 'fail'), feature, trigger, by });
  const ms = Date.now() - (runAt || t0);
  const via = viaWinrm ? 'winrm' : 'ssh';
  if (!r.ok) {
    const code = r.authFailed ? 'auth-rejected' : r.hostkey ? 'hostkey' : r.tls ? 'tls' : r.tooLarge ? 'exec-truncated' : r.timeout ? 'timeout' : 'connect';
    const reason = code === 'auth-rejected' ? `로그인이 거부됐습니다(다시 시도하지 않습니다 — 계정 잠금 방지).${viaWinrm ? ` WinRM 은 비밀번호가 맞아도 권한(Administrators · Remote Management Users · 원격 UAC)이 없으면 같은 거부(401)를 줄 수 있습니다 — ${ownPw ? `권한을 고친 뒤 ${WINRM_OWN_RESUME}` : '권한을 확인한 뒤 ‘한 대로 다시 확인’ 으로 정지를 푸세요.'}${r.faultWhy ? ` 서버 사유: ‘${r.faultWhy}’.` : ''}` : r.unsentWhy ? ` ${r.unsentWhy}` : ''}`
      : code === 'hostkey' ? '호스트키를 신뢰하지 않아 끊었습니다 — 설정 › 보안 › 장비 신뢰에서 지문을 확인 · 승인하세요.'
        : code === 'tls' ? (r.cbt ? WINRM_CBT_REASON : 'WinRM 인증서를 신뢰하지 않아 끊었습니다(비밀번호를 보내지 않았습니다) — 설정 › 보안 › 장비 신뢰에서 지문을 확인 · 승인하세요.')
          : code === 'exec-truncated' ? '출력이 상한을 넘었습니다(WinRM 은 받은 칸을 돌려주지 않습니다).'
        : code === 'timeout' ? `시한 안에 끝나지 않았습니다(${Math.round(deadlineMs / 1000)}초).`
          : r.noPwLogin ? r.error : `접속하지 못했습니다(${String(r.error || '').replace(/\s+/g, ' ').slice(0, 120)})`;
    // 2회차 B1: 비밀번호를 보낸 뒤 판정을 받지 못했으면 밝힌다(거부였을 수 있다 — 같은 계정의 남은 서버에는 보내지 않는다 · 연달으면 계정 정지)
    if (r.passwordSent && (code === 'timeout' || code === 'connect')) return { ok: false, code, reason: `${reason} 비밀번호를 보낸 뒤 로그인 판정을 받지 못했습니다(거부였을 수 있음 — 이 서버는 잠시 쉬고, 같은 공통 계정에서 성공 없이 3번이면 계정을 멈춥니다 · 서버 단독 비밀번호면 이 일괄의 남은 서버에 보내지 않습니다).`, os, via, auth, ms };
    return { ok: false, code, reason, os, via, auth, ms, ...(unproven ? { pwUnproven: true } : {}) };   // 19회차 PN-L5: 묻지 않고 받아 준 로그인 뒤의 실패도 그 표지를 싣는다(화면이 '정지가 풀리지 않은 까닭' 을 말한다)
  }
  const out = r.out || {};
  const exit = out.code;
  // 152회차(재현): stderr 는 앞 2,000자만 — 기능이 stderr 끝에서 표지를 읽으면(서버 명령 실행의 문장별 끝 코드) `plan.<os>.stderrMax` 로 넓힌다(상한 1MB · 주지 않으면 예전 그대로).
  const stderrMax = Number(step.stderrMax) > 0 ? Math.min(Number(step.stderrMax), 1024 * 1024) : 2000;
  const base = { os, via, auth, ms, exit: Number.isInteger(exit) ? exit : null, stdout: String(out.stdout || ''), stderr: String(out.stderr || '').slice(0, stderrMax) };
  const pu = unproven ? { pwUnproven: true } : {};
  if (out.timedOut) return { ok: false, code: 'exec-timeout', reason: `명령이 시한(${Math.round((step.timeoutMs || 0) / 1000)}초) 안에 끝나지 않았습니다 — 받은 칸만 씁니다.`, partial: true, ...base, ...pu };
  if (out.truncated) return { ok: false, code: 'exec-truncated', reason: '출력이 상한을 넘어 잘랐습니다 — 받은 칸만 씁니다.', partial: true, ...base, ...pu };
  return { ok: true, code: 'ok', ...base, ...(unproven ? { pwUnproven: true } : {}) };   // 읽기는 사실이다 — 비밀번호를 확인하지 않은 로그인이었다는 표지만 싣는다
}

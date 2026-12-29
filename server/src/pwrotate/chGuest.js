/**
 * pwrotate/chGuest.js — VMware Tools 게스트 작업 통로(VM Linux · VM Windows). VM 까지 네트워크가 닿지 않아도 된다(vCenter 경유).
 *
 * 이 통로의 성질(코드 근거 `gpu/guestops.js authXml` — 호출마다 계정 · 비밀번호로 인증)
 *  · **유지되는 접속이 없다** → 로그인 계정 자신을 바꾼 뒤에는 옛 값으로 아무것도 못 한다. 되돌리기도 못 한다(`persistent:false` — 설계 §4-1 H2).
 *  · 표준 입력 통로가 없다 → 비밀번호는 0600 임시 파일 하나로 올리고 **스크립트가 읽자마자 지운다**(기존 `addGuestUser` 와 같은 방식).
 *    파일은 게스트 디스크에 잠깐 존재한다(덮어써 지우지는 않는다) — SSH 통로보다 약한 점이다. 올린 뒤 끊겨 지우지 못한 것은 `LEFT` 가 맡는다.
 *  · 로그인 계정 자신을 바꾸면 진행 확인이 옛 값으로 **한 번 거부**된다(그것이 '바뀌었다' 는 신호다). 그 한 번은 피할 수 없다 —
 *    곧바로 새 값으로 인증해 성공하면 실패 횟수는 초기화된다.
 * ⚠ Windows 쪽 스크립트는 실기에서 돌려 보지 못했다(windows.js 머리말).
 */
import crypto from 'node:crypto';
import { isGuestLoginFault, validateGuestCreds, startGuestScript, guestProcessState, readGuestText, deleteGuestFiles, guestManagerRefs, OUT_BLOCKED_EXIT } from '../gpu/guestops.js';
import { classifyLoginError } from './classify.js';
import { probeLinux, trySudo, trySu, trySuDropped, changeLinux, verifyHash, ACCOUNT_RE } from './linux.js';
import { neverSent } from '../util/notSent.js';
import { otherVcenter, otherId } from './chEsxi.js';
import { winProbeScript, parseWinProbe, winChangeScript, parseWinChange, winLauncher, winSweepScript, WIN_ACCOUNT_RE } from './windows.js';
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
const rid = () => crypto.randomBytes(9).toString('hex');
const OTHER_VC = 'other-vcenter';   // 오류의 종류이자 사유 — 붙은 vCenter 가 회차를 만들 때의 것이 아니다
/** 번호가 가리키는 것이 회차를 만들 때의 것이 아니다(게스트에는 아무것도 보내지 않았다). fault = 아래 `NOT_ASKED` 의 열쇠 — 사유를 거기서 읽는다. */
const wrongTarget = (fault, msg) => Object.assign(new Error(msg), { fault, wrongTarget: true });
/**
 * vCenter 가 **게스트에 묻기 전에** 거절한 종류 → 사유(v3.141 — vSphere API 문서 ValidateCredentialsInGuest 의 fault 목록. '' = 알맞은 사유 없음 · 접속 실패로 본다).
 *   후보 값이 게스트의 로그인에 쓰이지 않았다 — 시도로 세지 않는다. 여기 없는 종류(SystemError · HostCommunication · GuestPermissionDenied 등)는 어디까지 갔는지 모른다: 넣은 것으로 센다.
 *   이 호출이 선언한 오류는 GuestOperationsFault · InvalidState · TaskInProgress 셋과 그 하위다(vSphere API 의 형 정보 — pyVmomi 9.1 로 확인). 가른 규칙: VM · 호스트의 상태 · 다른 작업 중 · vCenter 권한 ·
 *   Tools 가 그 기능을 하지 않음 = 묻지 않음. '보냈다' 로 세면 vCenter 점검 한 번에 그 vCenter 의 VM 전체가 주기 재검증에서 빠졌다(재현).
 */
const NOT_ASKED = new Map([
  ['GuestOperationsUnavailable', 'tools-off'], ['ToolsUnavailable', 'tools-off'], ['GuestComponentsOutOfDate', 'guest-ops-off'], ['OperationDisabledByGuest', 'guest-ops-off'], ['OperationNotSupportedByGuest', 'guest-ops-off'],
  ['InvalidPowerState', 'powered-off'], ['ManagedObjectNotFound', 'target-gone'], ['NoPermission', 'vc-permission'], ['NotAuthenticated', 'vc-login'], [OTHER_VC, OTHER_VC],
  ...['InvalidState', 'InvalidVmState', 'InvalidHostState', 'InvalidHostConnectionState', 'InvalidDatastoreState', 'NoActiveHostInCluster', 'QuestionPending', 'EncryptionKeyRequired', 'TaskInProgress', 'VAppTaskInProgress',
    'RestrictedVersion', 'NotSupported', 'HostNotConnected', 'HostNotReachable'].map((k) => [k, '']),
]);
/** 종류 이름이 없는 답의 문구(vCenter 가 영어로 답할 때만 — 아니면 보낸 것으로 본다). */
const NOT_ASKED_TEXT = /guest operations agent could not be contacted|attempted operation cannot be performed in the current state|session is not authenticated/i;
/**
 * 프로그램 시작(StartProgramInGuest)이 실패로 답했을 때 '돌지 않았다' 고 해도 되는가(v3.141 반증 A-10). 예전에는 전부 '결과 모름' 이라, 바뀌지 않은 서버에 새 값을 넣어 보고(거부 1회) '확인 필요' 로 남겼다.
 *  ① 이 **요청을** 거절한 종류(vSphere API 문서의 그 호출 fault 목록)와 계정 거부 — 돌지 않았다.
 *  ② 그 밖의 fault — VM · 에이전트의 **상태**를 말하거나(GuestOperationsUnavailable · InvalidPowerState · TaskInProgress) 까닭을 모르는 것(SystemError)이라 시작한 뒤에 났을 수도 있다. 올린 값 파일과 스크립트가
 *     **그대로 있었는지**로 가린다: 스크립트는 시작하자마자 그 파일을 지운다 — 우리가 지울 수 있었으면 돌지 않았고, 이제 돌아도 값을 읽지 못한다(`watchLogon.erased`).
 *  ③ 답이 없는 실패(시한 · 끊김)와 ②에서 확인하지 못한 것 — 모른다(결과 모름). 섞지 않는다: '미변경' 이라고 잘못 적으면 바뀐 값을 원장이 놓친다.
 *  ①이라도 **돌았다는 증거**가 있으면 모른다 — 올린 파일이 이미 없거나(`watchLogon.gone`) 자기 계정의 옛 값이 그새 막혔다.
 */
const START_REFUSED = new Set(['GuestComponentsOutOfDate', 'OperationDisabledByGuest', 'OperationNotSupportedByGuest', 'ManagedObjectNotFound', 'NoPermission', 'NotAuthenticated',
  'GuestPermissionDenied', 'CannotAccessFile', 'FileNotFound']);
/** 지우려는 파일이 그 자리에 없다는 답 — 문서는 없는 경로의 fault 를 따로 적지 않았다('게스트의 파일 오류' = FileFault 와 그 갈래). */
const FILE_GONE = new Set(['FileNotFound', 'FileFault', 'CannotAccessFile', 'NotAFile']);
/**
 * 열기 · 확인이 끝까지 가지 못한 까닭 — {login, sent, code?}. atVc = vCenter 에 로그인하는 걸음에서 멈췄다(등록 없음 · 수집 정지 · 거부 · 접속 — 게스트에는 아무것도 보내지 않았다).
 *  asked = 게스트 로그온을 묻는 호출이 나갔다(그 앞의 관리자 조회에서 끝나면 나가지 않은 것이다). 나가지 않은 채 까닭을 모르면 '닿지 못함' 이다 — 값과 무관한 실패다.
 */
function stopped(e, signal, { atVc = false, asked = false } = {}) {
  if (signal?.aborted) return { login: 'timeout', sent: asked };         // 시한에 끊긴 확인은 거부가 아니다
  if (atVc) return { login: 'unreachable', sent: false, code: e?.wrongTarget ? NOT_ASKED.get(e.fault) : 'vc-login' };
  const code = NOT_ASKED.get(e?.fault);
  if (code !== undefined || e?.unsupported === true || neverSent(e) || (!e?.fault && NOT_ASKED_TEXT.test(String(e?.message || '').slice(0, 600)))) return { login: 'unreachable', sent: false, ...(code ? { code } : {}) };
  const login = classifyLoginError(e, guestErrorKinds); const sent = asked || login === 'reject';
  return { login: !sent && login === 'error' ? 'unreachable' : login, sent };
}

/**
 * 한 세션의 게스트 로그온을 지켜본다(v3.141 반증 A-11). 게스트 작업은 호출마다 로그온한다 — 값이 더는 통하지 않으면 호출 하나가 **거부 하나**다(그 계정의 실패 횟수가 는다).
 *  · 한 번 거부된 값으로는 더 보내지 않는다. 예전에는 출력 읽기 둘과 지우기까지 옛 값으로 보내, 바뀐 계정에 거부를 셋까지 쌓았다.
 *  · 거부마다 `onReject` 로 알린다(엔진이 시도 기록에 싣는다 — 게스트가 센 횟수와 맞는다). 로그인 계정 **자신**의 변경을 시작시킨 뒤의 거부는 '바뀌었다' 는 신호일 수 있어 미뤘다가,
 *    새 값이 확인되면(`rekey`) 버리고(그 로그인의 성공이 실패 횟수를 지운다) 확인되지 않은 채 닫히면 그때 알린다.
 *  · `left` — 옛 값으로 지우지 못해 닫을 때 지울 것. 새 값이 확인됐으면 새 값으로 지우고, 아니면 `maybe`(시작했는지 모른다 — 값 파일이 남았을 수 있다)만 옛 값으로 한 번 지운다.
 *  · `erased` — 우리가 실제로 지운 파일(그때까지 있었다) · `gone` — 지우려니 이미 없던 파일.
 */
function watchLogon(onReject) {
  const w = {
    dead: false, own: false, held: false, rekeyed: false, left: [], erased: new Set(), gone: new Set(),
    tell() { if (!w.rekeyed) onReject?.(); },
    rekey() { w.dead = false; w.rekeyed = true; },
    // 클래스의 숨은 칸(#)을 쓰는 클라이언트라 메서드는 원본에 묶어 준다
    wrap: (c) => new Proxy(c, { get(o, k) {
      const v = o[k];
      if (k !== 'callRaw') return typeof v === 'function' ? v.bind(o) : v;
      return async (xml, ...a) => {
        if (w.dead) throw Object.assign(new Error('이 값은 게스트에서 이미 거부되어 보내지 않습니다'), { fault: 'InvalidGuestLogin' });
        const file = xml.startsWith('<DeleteFileInGuest ') ? xml.slice(xml.lastIndexOf('<filePath>') + 10, xml.lastIndexOf('</filePath>')) : null;
        try { const r = await v.call(o, xml, ...a); if (file) { w.erased.add(file); LEFT.delete(file); } return r; }
        catch (e) {
          if (guestErrorKinds.isAuth(e)) { w.dead = true; if (w.own) w.held = true; else w.tell(); } else if (file && FILE_GONE.has(e?.fault)) { w.gone.add(file); LEFT.delete(file); }
          throw e;
        }
      };
    } }),
  };
  return w;
}

/**
 * 게스트에 올린 **값 파일 가운데 없어진 것을 확인하지 못한 것**(경로 → VM). 올린 뒤 시작하기 전에 vCenter 와 끊기면 지우기도 닿지 못한다 — 그 파일에는 지금 쓰는 비밀번호가 들어 있다
 * (7차 재현: 점검이 남긴 root 의 지금 값을 뒤의 점검 · 변경이 치우지도, 남았다고 말하지도 않았다).
 *  · 다음에 그 VM 에서 도는 **첫 명령**이 먼저 지우고, 남은 것이 있으면 `PWR left` 라고 말한다(`sweepOf` · windows.js `winSweepScript`). 결과는 `fileLeft` 로 나가 대상 메모가 된다(runner.js `putLeftMemo`).
 *  · 이 표는 메모리에만 있다 — 포탈을 다시 켠 뒤와 앞 판이 남긴 것은 같은 명령이 이름과 나이로 찾는다. 한 대상의 시한(`budget.TARGET_MS`)보다 오래된 것은 도는 명령의 것일 수 없다(시험이 고정).
 */
const LEFT = new Map(); const LEFT_MAX = 500;
/** 이 실행의 첫 명령이 본 것 — 남았다(true) · 치웠다(false). 첫 명령이 돌지 않은 실행에는 없다(모름). */
const SAID = new WeakMap();
export const SWEEP_MIN = 5;
const vmOf = (t) => `${t.vcenterId}\n${t.moref}`;
const leftOf = (t) => [...LEFT].filter(([, vm]) => vm === vmOf(t)).map(([p]) => p);
const forget = (paths) => { for (const p of paths) LEFT.delete(p); };
const noteLeft = (t, paths) => { for (const p of paths) LEFT.set(p, vmOf(t)); if (LEFT.size > LEFT_MAX) forget([...LEFT.keys()].slice(0, LEFT.size - LEFT_MAX)); };
/**
 * Linux — 앞서 남긴 값 파일을 지우는 줄들. 다른 계정이 남긴 것은 이 계정으로 지울 수 없고(`/tmp` 의 규칙), 표에도 없으면 우리가 남긴 것인지도 모른다 — 있다고만 알린다(`PWR other` → 모름: 있던 메모를 둔다).
 *   세지 않던 판은 포탈을 다시 켠 뒤 다른 계정으로 점검하면 파일이 그대로인데 메모를 거뒀다(8차 재현). `/tmp/` 의 끝 빗금은 `/tmp` 가 링크인 서버 때문이다 — 없으면 find 가 그 안을 보지 않는다.
 *   지우기는 묶어서 한다(`{} +`) — 파일마다 `rm` 을 하나씩 띄우던 판은 같은 꼴 이름이 수만 개인 서버에서 명령 하나의 시한을 다 썼다(8차 재현 — 그 VM 은 점검도 변경도 되지 않았다).
 */
const sweepOf = (paths) => { const q = paths.map((p) => `'${p}'`).join(' '); return [
  ...(q ? [`rm -f ${q} 2>/dev/null; for f in ${q}; do if [ -e "$f" ]; then echo 'PWR left'; fi; done`] : []),
  `PATH="/usr/bin:/bin:$PATH" find /tmp/ -maxdepth 1 -name 'portal-pwr-*.in' -type f -mmin +${SWEEP_MIN} -exec rm -f {} + </dev/null >/dev/null 2>&1`,
  `for f in /tmp/portal-pwr-*.in; do if [ -s "$f" ] && [ ! -h "$f" ]; then if [ -O "$f" ]; then echo 'PWR left'; else echo 'PWR other'; fi; fi; done 2>/dev/null`]; };
/** 첫 명령이 앞서 남은 것을 어떻게 했는지 적는다 — `ran` = 그 줄들이 끝까지 돌았다(아니면 ‘치웠다’ 고 하지 않는다). 출력은 그대로 둔다: 명령의 해석은 저마다 자기 표지 뒤만 읽는다. */
const told = (t, old, r, ran) => {
  const out = r.stdout || ''; const left = /^PWR left\r?$/m.test(out); if (!left && !ran) return;
  if (!left) forget(old); if (left || !/^PWR other$/m.test(out)) SAID.set(t, left);
};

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

  /** 이 대상의 vCenter 접속 — 열기 · 확인 · 명령이 모두 여기를 지난다. 회차를 만들 때의 vCenter 가 아니면 던진다(`otherVcenter`). */
  const vcOf = async (t, signal) => { const got = await clientFor(t.vcenterId, signal); if (otherVcenter(t, got.c)) throw wrongTarget(OTHER_VC, '접속한 vCenter 가 회차를 만들 때의 vCenter 와 다릅니다'); return got; };

  /** 관리자 참조(processManager · fileManager · authManager) — 고정된 값이라 vCenter 마다 한 번 얻어 묶음이 돌려 쓴다(시한 뒤 정리에도 쓴다). 못 얻으면 null(예전처럼 호출마다 조회 — 기억하지 않고 다음 대상이 다시 묻는다). */
  const refs = new Map();
  const refsOf = async (t, c) => {
    if (!refs.has(t.vcenterId) && typeof api.guestManagerRefs === 'function') { const m = await api.guestManagerRefs(c).catch(() => null); if (m) refs.set(t.vcenterId, m); }
    return refs.get(t.vcenterId) || null;
  };
  /**
   * 열기 · 확인의 앞 걸음 — 접속하고, **그 번호(moref)의 VM 이 회차를 만들 때의 그 VM 인지** 본다: vCenter 를 백업에서 되돌리면 vCenter 의 고유 번호는 그대로인데 같은 번호가 다른 VM 에 붙을 수 있다(추정 — 실기 미확인).
   *  고유 번호를 둘 다 알 때만 말한다(`otherId`). 기다리는 왕복은 늘지 않는다 — 대상마다 하던 관리자 참조 조회를 묶음에 한 번으로 줄인 자리에서 묻는다(첫 대상들은 둘을 함께 묻는다).
   */
  const reach = async (t, signal) => {
    const { c } = await vcOf(t, signal);
    const uuidOf = async () => (await c.retrieveObjectProps('VirtualMachine', t.moref, ['config.instanceUuid']))?.[0]?.props?.['config.instanceUuid'];
    const [managers, uuid] = await Promise.all([refsOf(t, c), t.vmUuid ? uuidOf().catch(() => '') : '']);
    if (otherId(t.vmUuid, uuid)) throw wrongTarget('ManagedObjectNotFound', '그 번호의 VM 이 회차를 만들 때의 VM 이 아닙니다');
    return { c, managers, auth: managers?.authManager ? { authManager: managers.authManager } : {} };
  };

  /**
   * 스크립트 한 번 실행. 반환 { code, stdout, stderr } 또는 { flipped:true }(진행 확인이 게스트 계정 거부로 끊김 — 비밀번호가 바뀌었을 수 있다).
   * **출력을 읽지 못했으면 답을 받지 못한 것이다** — 끝 코드를 알아도 { code:null, timedOut:true } 로 돌려준다(시한에 끊긴 것과 같은 꼴 — 읽는 쪽에 갈래를 더하지 않는다).
   * 시한(signal): 시작 전이면 notStarted 로 던지고, 시작 뒤면 기다리기를 그만두고 { code:null, timedOut:true }(결과 모름)로 돌려준다. 정리는 시한 뒤에도 보낸다.
   * watch = 이 세션의 로그온 상태(watchLogon) · self = 로그인 계정 자신을 바꾸는 명령(끝나면 creds 의 값이 더는 통하지 않을 수 있다).
   */
  async function gexec(t, creds, scriptText, { files = [], isWindows = false, signal = null, managers = null, watch, self = false } = {}) {
    if (signal?.aborted) throw notStarted('대상 시한 — 시작하지 않음');
    const got = await vcOf(t, signal).catch((e) => { throw Object.assign(e, { notStarted: true }); });
    const c = watch.wrap(got.c); const dlHosts = got.dlHostsOf(t);
    const mo = managers ? { managers } : {};
    const secret = files.filter((f) => f.content && f.path.endsWith('.in')).map((f) => f.path); noteLeft(t, secret);   // 올리다 끊겨도 남을 수 있다(넣을 값이 없는 명령의 파일은 비어 있다)
    const ran = () => { if (!isWindows) forget(secret); };   // 스크립트가 돈다 — 값 파일은 그 첫 줄이 지운다. Windows 는 PowerShell 이 떠야 지우므로 우리의 지우기가 답한다
    let st;
    try { st = await api.startGuestScript(c, t.moref, creds, scriptText, { isWindows, dlHosts, files, ...mo }); }
    catch (e) {
      const denied = guestErrorKinds.isAuth(e);
      if (denied || START_REFUSED.has(e.fault)) e.notStarted = true;
      const up = Array.isArray(e.uploaded) ? e.uploaded : [];
      if (!up.length) { forget(secret); throw e; }   // 첫 파일(값 파일)을 보내기 전에 멈췄다(관리자 조회 · 올리기를 묻는 호출) — 게스트에 생긴 것이 없다
      const dirs = e.outDir ? [e.outDir] : [];
      if (self) watch.own = true;                                        // 바뀌었을 수 있다 — 이제부터의 거부는 그 신호일 수 있다
      // v3.93 점검 ②-2(재현): 올린 뒤 시작에 실패하면 비밀번호 임시 파일(.in)이 게스트에 남았다 — 올린 것을 지우고 던진다.
      //   답이 없던 자기 계정 변경만 미룬다: 이미 바뀌었을 공산이 커서 옛 값의 지우기가 거부된다 — 새 값의 확인이 끝난 뒤(닫을 때) 지운다
      if (!(self && e.notStarted !== true && !e.fault)) await api.deleteGuestFiles(c, t.moref, creds, up, { dirs, ...mo }).catch(() => {});
      if (e.fault && !denied) {   // 시작 요청의 답이다(올리다 그만둔 것에는 fault 가 없다) — 값 파일 · 스크립트가 그대로 있었나(위 ②): 종류보다 이 증거를 믿는다
        const mine = up.slice(0, files.length + 1);
        if (mine.every((p) => watch.erased.has(p))) e.notStarted = true;
        else if (mine.some((p) => watch.gone.has(p)) || (self && watch.dead)) e.notStarted = false;
      }
      if (self && e.notStarted !== true) watch.left.push({ paths: up, dirs, maybe: true });
      throw e;
    }
    if (self) watch.own = true;
    const live = creds; let flipped = false; let ended = null; let sawRunning = false;
    let valid = false;   // 마지막 진행 확인을 게스트가 받아들였다 — 그때까지는 이 값이 통했다
    const until = Date.now() + runMs;
    while (Date.now() < until && !signal?.aborted) {
      await sleep(pollMs, signal);
      if (signal?.aborted) break;
      try { const s = await api.guestProcessState(c, t.moref, live, st.pid, mo); valid = true; if (s.ended) { ended = s; break; } sawRunning = true; ran(); }
      catch (e) { valid = false; if (guestErrorKinds.isAuth(e)) { flipped = true; break; } /* 일시 오류 — 다음 주기에 다시 본다 */ }
    }
    // 출력 폴더가 우리 것인가(v3.78 규약): 미리 만든 폴더면 확정 · 내려간 길이면 '끝 코드가 있고 113 이 아님' 또는 '돌고 있는 것을 봄' 일 때만. 아니면 지우지 않는다(남의 것일 수 있다).
    const blocked = !isWindows && !!st.outDir && !!ended && ended.exitCode === OUT_BLOCKED_EXIT;
    const ownDir = !!st.outDir && (st.made === true || (ended ? ended.exitCode != null && !blocked : sawRunning));
    const dirs = ownDir ? [st.outDir] : [];
    if (flipped || (ended && ended.exitCode != null && !blocked)) ran();
    if (flipped) { watch.left.push({ paths: st.uploaded, dirs }); return { flipped: true }; }
    // 자기 계정 변경이 도는 채로 시한이 됐고 마지막 확인이 판정을 주지 못했다 — 옛 값이 아직 통하는지 모른다: 여기서 읽지도 지우지도 않는다(읽기 둘 · 지우기로 거부 셋이 쌓였다).
    //   Linux 스크립트는 시작하자마자 값 파일을 지운다 · Windows 는 PowerShell 이 떠야 지운다(늦으면 남아 있다 → maybe)
    if (self && !ended && !valid) { watch.left.push({ paths: st.uploaded, dirs, maybe: isWindows }); return { code: null, stdout: '', stderr: '', timedOut: true }; }
    // 113 — 출력 자리를 남이 차지했거나 확인하지 못했다. 스크립트는 돌지 않았고 그 자리는 읽지 않는다(위조된 출력을 결과로 받지 않는다).
    if (blocked) { await api.deleteGuestFiles(c, t.moref, live, st.uploaded, { dirs, ...mo }).catch(() => {}); return { code: OUT_BLOCKED_EXIT, stdout: '', stderr: '', outputBlocked: true }; }
    // 읽기는 실패를 던지지 않고 { text:'', error } 로 돌려준다 — 버리면 '명령이 아무 말도 하지 않았다' 가 된다(v3.141 반증 XD-4 재현: 바뀐 서버를 '변경 거절(미변경)' 이라고 했다). 크기 0 이라고 알려 온 파일(empty)은 읽은 것이다.
    const read = async (p) => { const r = await api.readGuestText(c, t.moref, live, p, { dlHosts, ...mo }).catch((e) => ({ error: e || true })); return { text: r.text || '', lost: !!r.error && r.empty !== true }; };
    const out = await read(st.outFile); const err = await read(st.errFile);
    await api.deleteGuestFiles(c, t.moref, live, st.uploaded, { dirs, ...mo }).catch(() => {});
    if (watch.dead) watch.left.push({ paths: st.uploaded, dirs });   // 그 사이에 값이 바뀌어 지우지 못했다
    if (out.lost) return { code: null, stdout: '', stderr: '', timedOut: true };   // 표지는 전부 이 출력에 있다. 오류 출력만 못 읽었으면 까닭(문구)만 모른다 — 표지로 판정한다
    return { code: ended ? ended.exitCode : null, stdout: out.text, stderr: err.text, timedOut: !ended };
  }

  /** linux.js 가 쓰는 `sh.exec` 모양 — 표준 입력 내용은 0600 파일로 올리고 스크립트가 **열자마자** 스스로 지운다. */
  function linuxShell(t, credsRef, state, ctx) {
    return {
      async exec(cmd, _timeoutMs, opts = {}) {
        const id = rid();
        const inPath = `/tmp/portal-pwr-${id}.in`;
        // 비밀 파일은 **명령이 돌기 전에** 지운다(열어 둔 서술자로 읽는다 — v3.141). 예전에는 명령이 끝난 뒤에 지워, 명령이 멈추거나 게스트가 꺼지면 값 파일이 게스트에 남았다.
        const old = state.swept ? null : leftOf(t); state.swept = true;   // 이 세션의 첫 명령 — 앞서 끊겨 남긴 값 파일부터 지운다
        const script = ['#!/bin/sh', `exec 3< '${inPath}'`, `rm -f '${inPath}' "$0"`, ...(old ? sweepOf(old) : []), `( ${cmd}\n) <&3 3<&-`, 'exit $?', ''].join('\n');
        const r = await gexec(t, credsRef.creds, script, { files: [{ path: inPath, content: opts.stdin || '', perm: 0o600 }], signal: ctx.signal, managers: ctx.managers, watch: ctx.watch, self: ctx.self });
        if (r.flipped) { state.flip = r; return { code: null, stdout: '', stderr: '', flipped: true }; }
        if (old && !r.outputBlocked) told(t, old, r, r.code != null);
        return r;
      },
    };
  }

  /** 게스트에 그 계정의 값으로 로그온을 물어본다 — {login, sent, code?}. 값을 싣는 호출이 나가기 직전에 `onSecret` 으로 알린다. */
  const askLogon = async (c, t, creds, auth, { signal, onSecret }) => {
    let asked = false;
    try { await api.validateGuestCreds(c, t.moref, creds, { ...auth, onAsk: () => { asked = true; onSecret?.(); } }); return { login: 'ok', sent: true }; }
    catch (e) { return stopped(e, signal, { asked }); }
  };
  /**
   * vCenter 에 붙어 게스트 로그온을 한 번 묻는다(열기 · 확인이 함께 쓴다) — {login, sent, code?, held?, at?} (at = 붙은 자리).
   * 17회차(사용자 결정 P-1 — acctHold.js): 로그온을 보내기 전에 OS 보안 게스트 계정 장부가 이 계정 키 · 이 vCenter 를 막았는지 본다 — 막혔으면 보내지 않는다('held').
   *   열린 뒤의 호출(시작 · 진행 확인 · 읽기 · 지우기)은 방금 이 VM 이 받아들인 같은 계정이라 다시 보지 않는다(변경 도중에 끊지 않는다).
   * 19회차(반증 R18-M1 — holdGate): 굳은 끊김도 식힘 뒤 실행(pass)마다 한 번 · 변경을 보낸 뒤 그 새 값의 확인(afterSend)은 막지 않는다 — 결과는 장부에 알린다(gate.told):
   *   보낸 값의 거부(잠금 표지 포함)만 실패 로그온 · 보냈는데 판정 못 함은 결과 모름 · 나가지 않은 값은 없던 일.
   */
  const logon = async (t, creds, { signal, onSecret, pass = null, afterSend = false, periodic = false }) => {
    const gate = await holdGate(creds.username, creds.password, { vcId: t.vcenterId, pass, afterSend, periodic, signal });
    if (gate.held) return { login: 'held', held: gate.held, sent: false };
    try {
      let at; try { at = await reach(t, signal); } catch (e) { return stopped(e, signal, { atVc: true }); }
      const r = await askLogon(at.c, t, creds, at.auth, { signal, onSecret });
      gate.told(!r.sent ? 'none' : r.login === 'ok' ? 'ok' : r.login === 'reject' || r.login === 'lockout' ? 'reject' : 'sent');
      return r.login === 'ok' ? { ...r, at } : r;
    } finally { gate.told('none'); }   // 위에서 알리지 못한 길은 보내지 않음으로(한 번만 듣는다)
  };

  /** @param {()=>void} [o.onLoginReject] 연 뒤에 게스트가 이 계정의 값을 거부할 때마다 부른다(열 때의 거부는 돌려주는 login 이다) — 엔진이 시도 기록에 싣는다. */
  const open = async (t, account, password, { signal, onLoginReject = null, onSecret = null, pass = null, afterSend = false, periodic = false } = {}) => {
    const isWindows = t.family === 'windows';
    if (!(isWindows ? WIN_ACCOUNT_RE : ACCOUNT_RE).test(String(account)) || !t.moref) return { login: 'error', sent: false };
    if (signal?.aborted) return { login: 'timeout', sent: false };
    const credsRef = { creds: { username: account, password } };
    const said = await logon(t, credsRef.creds, { signal, onSecret, pass, afterSend, periodic }); if (said.login !== 'ok') return said;
    const { c, managers } = said.at;
    const state = { flip: null, swept: false };
    const watch = watchLogon(onLoginReject);
    const ctx = { signal, managers, watch };
    const sh = linuxShell(t, credsRef, state, ctx); const selfSh = linuxShell(t, credsRef, state, { ...ctx, self: true });   // selfSh = 로그인 계정 자신을 바꾸는 명령
    /**
     * 시작 전에 거절된 변경은 미변경이다(반증 A-10) — 까닭을 아는 대로 돌려준다. 시작했는지 모르는 실패는 그대로 던진다(엔진이 '결과 모름' 으로 다룬다).
     *  `atLogin` = 거부된 것은 **게스트 로그인**이다(이미 `onLoginReject` 로 알렸다) — 승격(su · sudo)에는 아무것도 넣지 않았으니 엔진이 그 몫의 시도를 또 적지 않는다.
     */
    const refusedChange = (e) => { if (e?.notStarted !== true) throw e; return guestErrorKinds.isAuth(e) ? { ok: false, code: 'auth-reject', atLogin: true } : { ok: false, code: NOT_ASKED.get(e.fault) || 'change-error' }; };

    const session = {
      persistent: false, family: t.family,
      async probe(accounts) {
        if (!isWindows) return probeLinux(sh, accounts);
        const id = rid(); const ps1 = `C:\\Windows\\Temp\\portal-pwr-${id}.ps1`; const old = leftOf(t);
        const r = await gexec(t, credsRef.creds, winLauncher(ps1), { isWindows: true, files: [{ path: ps1, content: winProbeScript(accounts) + winSweepScript(old, SWEEP_MIN) }], signal, managers, watch });
        told(t, old, r, /^PWR swept\r?$/m.test(r.stdout || ''));
        return r.flipped ? null : parseWinProbe(r.stdout);
      },
      trySudo: (pw) => trySudo(sh, pw),
      trySu: (a, pw) => trySu(sh, a, pw),
      trySuDropped: (a, pw) => trySuDropped(sh, a, pw),
      ...(isWindows ? {} : { verifyHash: (p) => verifyHash(sh, p) }),
      async change(p) {
        state.flip = null;
        if (!isWindows) {
          let r;
          try { r = await changeLinux(p.self === true ? selfSh : sh, p); } catch (e) { return refusedChange(e); }
          // 로그인 계정 자신을 바꿨고 진행 확인이 거부로 끊겼다 = 바뀌었다는 신호. 결과는 엔진의 검증(새 값 인증)이 확정한다.
          if (state.flip) return p.self ? { ok: true, flipped: true } : { ok: false, unknown: true };
          return r;
        }
        const id = rid(); const ps1 = `C:\\Windows\\Temp\\portal-pwr-${id}.ps1`; const pwFile = `C:\\Windows\\Temp\\portal-pwr-${id}.in`;
        const mode = p.winMode === 'reset' || typeof p.oldValue !== 'string' || !p.oldValue ? 'reset' : 'change';
        let r;
        try {
          r = await gexec(t, credsRef.creds, winLauncher(ps1), { isWindows: true, files: [
            { path: pwFile, content: `${mode === 'change' ? p.oldValue : ''}\r\n${p.newValue}\r\n` },
            { path: ps1, content: winChangeScript({ account: p.account, pwFile, mode }) },
          ], signal, managers, watch, self: p.self === true });
        } catch (e) { return refusedChange(e); }
        if (r.flipped) return p.self ? { ok: true, flipped: true } : { ok: false, unknown: true };
        return parseWinChange(r.stdout);
      },
      /** 로그인 계정의 값이 바뀌었다(검증됨) — 이후 호출 · 정리는 새 값으로. */
      rekey(newValue) { credsRef.creds = { username: account, password: newValue }; watch.rekey(); },
      async close() {
        const cw = watch.wrap(c);
        for (const x of watch.left.splice(0)) if (watch.rekeyed || x.maybe) await api.deleteGuestFiles(cw, t.moref, credsRef.creds, x.paths, { dirs: x.dirs, ...(managers ? { managers } : {}) }).catch(() => {});
        if (watch.held) { watch.held = false; watch.tell(); }
      },
    };
    return { login: 'ok', session, sent: true };
  };

  return {
    kind: 'guest', errorKinds: guestErrorKinds, tellsSecret: true, open,
    /** 이 VM 에 비밀번호를 담은 임시 파일이 남았을 수 있는가 — 대상 하나가 끝날 때마다 묻는다(exec.runBatch). 모르면 undefined(이 실행의 첫 명령이 돌지 않았다). */
    fileLeft: (t) => (leftOf(t).length ? true : SAID.get(t)),
    /**
     * 인증만 확인(게스트에서 아무것도 실행하지 않는다). **맞음만 단정한다**(v3.116 점검 C3): 이 함수는 로그인 계정이 아닌 계정의 확인에만 쓰인다
     * (로그인 계정 자신은 엔진이 `open` 으로 확인한다). 그런 계정의 거부는 '값이 틀림' 일 수도 '그 계정의 로그인이 막힘'(사용 중지 · 로컬 로그온 거부)일 수도 있어
     * 모름(검증 대기)으로 돌려준다 — SSH · WinRM 통로와 같다. 예전에는 거부를 그대로 돌려 변경이 성공한 서버가 '확인 필요' 로 멈췄다.
     */
    async validate(t, account, password, { signal, onSecret = null, pass = null, afterSend = false, periodic = false } = {}) {
      if (signal?.aborted) return { login: 'timeout', sent: false };
      const { at, ...r } = await logon(t, { username: account, password }, { signal, onSecret, pass, afterSend, periodic });   // at = 붙은 자리(밖으로 내보내지 않는다)
      return r.login === 'reject' ? { ...r, login: 'unknown' } : r;
    },
  };
}

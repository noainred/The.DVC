/**
 * VMware Tools 게스트 작업으로 게스트 OS 안에서 nvidia-smi를 실행해 GPU 사용률을
 * 수집한다(패스쓰루 GPU는 ESXi에서 안 보이므로 게스트에서만 알 수 있음).
 *
 * 순서(vim25 GuestOperationsManager):
 *   1) processManager/fileManager 조회
 *   2) NamePasswordAuthentication(게스트 계정)
 *   3) StartProgramInGuest 로 nvidia-smi를 임시파일로 리다이렉트 실행
 *   4) ListProcessesInGuest 로 종료 대기
 *   5) InitiateFileTransferFromGuest 로 결과 파일 URL 획득 → HTTP GET → 파싱
 *   6) DeleteFileInGuest 로 정리
 *
 * ⚠️ 베타: 실 vCenter+게스트 환경에서 최종 검증 전입니다. 모든 실패는 격리되어
 * null을 반환하며 폴링 루프를 막지 않습니다. 게스트에 NVIDIA 드라이버/ nvidia-smi가
 * 없으면 해당 VM은 자연스럽게 건너뜁니다.
 */

import crypto from 'node:crypto';
import { VimSoapClient } from '../vcenter/soapClient.js';
import { vcDispatcher } from '../vcenter/restClient.js';
import { readTextCapped } from '../util/readCapped.js';
import { envPositive } from '../util/envNumber.js';
import { NO_REDIRECT, refuseRedirect } from '../util/noRedirect.js'; // v2.742(INJPKG-08): 게스트 파일 전송은 리다이렉트를 따라가지 않는다

// mig.mode.current(Enabled/Disabled/N/A)를 5번째 컬럼으로 추가 수집 → MIG(분할 GPU) 가시화.
// 문자열 컬럼이므로 파서에서 원본 문자열로 별도 처리(숫자 변환 금지).
// v2.650: temperature.gpu(℃)를 **맨 뒤**(6번째)에 붙였다 — 앞 컬럼 위치를 바꾸면 구버전 파서·엣지와 어긋난다.
//   온도는 '사용률 숫자가 실제 동작과 맞는지' 를 보는 근거다(gpu/activity.js). 같은 nvidia-smi 호출이라 수집 부하는 같다.
//   ⚠ 이 쿼리는 게스트(guestops)·SSH(sshCollect) 두 경로가 **같이 쓴다** — 사본을 만들지 말 것.
export const NVSMI_QUERY = '--query-gpu=utilization.gpu,utilization.memory,memory.used,memory.total,mig.mode.current,temperature.gpu --format=csv,noheader,nounits';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// XML 이스케이프(5개 사전정의 엔티티). 비밀번호는 <password> 요소 내용으로만 들어가고
// 셸 명령에는 절대 넣지 않으므로, &<>"' 만 이스케이프하면 특수문자 비밀번호도 안전하다.
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

async function guestManagers(c) {
  const objs = await c.retrieveObjectProps('GuestOperationsManager', c.sc.guestOperationsManager, ['processManager', 'fileManager', 'authManager']);
  const p = objs[0]?.props || {};
  if (!p.processManager || !p.fileManager) throw new Error('GuestOperationsManager 사용 불가');
  return { processManager: p.processManager, fileManager: p.fileManager, authManager: p.authManager };
}
/** 관리 객체 참조 꼴(vim25 moref 값 — 글자 · 숫자 · '-' · '_' · '.' 만). 넘겨받은 참조를 XML 에 넣기 전에 본다. */
const MOREF_RE = /^[A-Za-z0-9._-]{1,80}$/;
const validManagers = (m) => !!m && MOREF_RE.test(String(m.processManager || '')) && MOREF_RE.test(String(m.fileManager || ''));
/**
 * 10회차 L5(반증 — 확인 호출의 관리자 조회가 클라이언트 기본 시한 30초라 세션 뒷일 상한(15초)보다 길었다): vCenter 를 시작할 때 한 번 게스트 작업 관리자 참조를
 * 얻어 둔다(processManager · fileManager · authManager — 세션과 무관한 고정 참조라 다시 로그인한 세션에도 그대로 쓴다). 실패하면 null(호출처는 예전처럼 호출마다 조회).
 * 받은 값은 runGuestScript({ managers }) · validateGuestCreds({ authManager }) 에 넘긴다 — 대상마다의 조회(800ms 법인이면 대상당 한 왕복)도 줄어든다.
 */
export async function guestManagerRefs(c) {
  try { const m = await guestManagers(c); return validManagers(m) ? m : null; } catch { return null; }
}
/**
 * 10회차 D4: vCenter **세션이 끊겼는가**(vpxd 재시작 · 세션 강제 종료 · 유휴 시한) — fault 타입 NotAuthenticated 만(문구로 넓히지 않는다 — 다른 오류를 세션 끊김으로
 * 읽으면 다시 로그인이 늘어난다). 게스트 계정 거부가 아니다(게스트에 닿기 전에 vCenter 가 거절) — 계정 잠금과 무관하다.
 */
export function isVcSessionLost(e) {
  return !!e && (e.vcSessionLost === true || e.fault === 'NotAuthenticated');
}
/**
 * 11회차 K1: 이 오류가 **게스트가 계정을 받아들인 뒤**에 났는가(runGuestScript 가 표지 logonAccepted 를 붙인다 — 게스트 계정을 싣는 호출 하나가 이미 통한 뒤의
 * 거부 아닌 오류: 올리기 요청이 URL 을 돌려준 뒤의 전송 실패 · 시작 뒤의 실패 · 결과를 받지 못함 등). 계정 거부(guestAuth)면 아니다.
 * 호출처(세 도구)는 이것을 '계정은 통함' 으로 넘긴다(다시 시도 중인 vCenter 의 한 번에 하나 · 계정 문을 연다 — 반증 11회차 재현 G: 올리기 전송 실패만 나는
 * vCenter 가 동시 8 설정에서 끝까지 하나씩 돌았다). 올리기 요청(InitiateFileTransferToGuest)이 URL 을 돌려준 것을 계정 수락으로 보는 것은 vSphere 의 게스트
 * 작업이 호출마다 게스트 계정을 확인한다는 이 파일의 전제(R3-1)에서 온다 — 실기 미확인.
 */
export function guestLogonAccepted(e) {
  // xferFailed(올리기 단계 전송 실패 — upErr 가 붙임)는 올리기 요청이 URL 을 돌려준 뒤에만 선다(writeGuestFile transfer) — 그 자체가 수락의 증거
  return !!e && (e.logonAccepted === true || e.xferFailed === true) && e.guestAuth !== true && e.authFailed !== true;
}
/**
 * 10회차 L2: 게스트 작업 오류의 갈래 — 'guest-perm'(vCenter 계정에 게스트 작업 권한 없음 · 게스트 안 권한 거부) · 'guest-xfer'(포탈 ↔ ESXi 파일 전송 실패 — 443 막힘 등) ·
 * 'vc-session'(vCenter 세션 끊김) · 'tools'(VMware Tools 응답 없음) · 'error'(그 밖). 계정 거부(guestAuth)는 여기서 가르지 않는다(호출처가 먼저 본다).
 * 판정은 출처에서 붙인 표지 · fault 타입이 먼저이고, 문구는 vSphere 의 그 문장만 좁게 본다.
 */
export function guestErrorKind(e) {
  if (!e) return 'error';
  if (isVcSessionLost(e)) return 'vc-session';
  if (e.fault === 'NoPermission' || e.fault === 'GuestPermissionDenied' || /\bNoPermission\b|GuestPermissionDenied|Permission to perform this operation was denied/.test(String(e.message || '').slice(0, 2000))) return 'guest-perm';
  if (e.xferFailed === true) return 'guest-xfer';
  if (/tools|guest operations|GuestOperations/i.test(String(e.message || ''))) return 'tools';
  return 'error';
}

// vCenter 게스트 작업 fault 메시지를 사람이 읽기 쉬운 한국어로 요약.
function cleanGuestError(msg) {
  const m = String(msg || '');
  // 5회차 R4-L6: '게스트 로그인 실패' 요약은 계정 거부 판정과 같은 한 벌(GUEST_LOGIN_TEXT_RE)일 때만 — 이 요약 문구를 공용 판정(sshCollect isGpuAuthError)이
  // 글로 다시 읽어 거부로 셌다(올리기 단계: 'authentication' 낱말이 든 다른 fault 도 계정 거부 → VM 정지 · 계정 연속 수). 그 밖의 인증 낱말은 원문 요약으로.
  if (GUEST_LOGIN_TEXT_RE.test(m.slice(0, 2000))) return '게스트 로그인 실패 — 계정/비밀번호 확인';
  if (/authentication|Failed to authenticate/i.test(m.slice(0, 2000))) return `게스트 인증 관련 오류(계정 거부로 보지 않음): ${m.slice(0, 120)}`;
  if (/GuestComponentsOutOfDate|GuestOperationsUnavailable|not (?:installed|running)|tools/i.test(m)) return 'VMware Tools 미실행/구버전 — 게스트 작업 불가';
  if (/timeout|timed out|AbortError/i.test(m)) return '게스트 작업 타임아웃';
  if (/powered ?off|not powered on|InvalidPowerState/i.test(m)) return 'VM 전원 꺼짐';
  return m.slice(0, 160);
}

/**
 * 게스트 계정 거부(`InvalidGuestLogin`)인가 — v2.591(감사 F2).
 * **fault 타입으로 판정한다**(soapClient 가 `err.fault` 로 싣는다). 문구(faultstring)는 로캘·버전마다 달라
 * 보조로만 본다. ⚠ `cleanGuestError` 의 넓은 `authentication` 정규식을 여기 쓰지 말 것 — 요약용이다.
 */
// 4회차 R3-C: 상세 타입(xsi:type)이 없는 응답(문구만)의 계정 거부도 — vSphere 가 InvalidGuestLogin 에 싣는 faultstring 의 **그 문장만**(좁게 · 다른 오류를 거부로
// 오인하면 일시 장애가 계정 정지가 된다 — util/authGuard.js 머리말 4번). 예전에는 타입이 없으면 상태 묻기 · 받기 · 정리가 거부를 삼켜 대상 시한까지 물었다(반증 27번/1.2초).
const GUEST_LOGIN_TEXT_RE = /InvalidGuestLogin|Failed to authenticate with the guest operating system using the supplied credentials/;
export function isGuestLoginFault(e) {
  if (!e) return false;
  if (e.guestAuth === true) return true;
  if (e.fault === 'InvalidGuestLogin') return true;
  return GUEST_LOGIN_TEXT_RE.test(String(e.message || '').slice(0, 2000));
}
/**
 * 오류에 **게스트 계정 거부** 표시를 출처에서 붙인다(v2.591). `authFailed` 는 공용 판정(`isGpuAuthError`)이
 * 보는 플래그이고, `guestAuth` 는 **vCenter 계정 거부와 구분**하는 표지다 — `vcenter/restClient.js isVcAuthError`
 * 가 `guestAuth` 를 제외한다(게스트 오류가 vCenter 주기 수집을 멈추면 안 된다).
 */
function tagGuestAuth(err, cause) {
  if (isGuestLoginFault(cause) || isGuestLoginFault(err)) { err.authFailed = true; err.guestAuth = true; }
  return err;
}
/**
 * 3회차 R3-1(반증 R2-1 — 계정 잠금): 게스트 작업은 대상 하나에 호출이 여러 번이고 **호출마다 게스트 계정으로 로그온한다**(이 파일의 전제 · 실기 미확인이라 보수적으로).
 * 상태 묻기 반복이 계정 거부도 삼켜(`.catch(() => '')`) 회차 도중 계정이 거부되기 시작하면 이미 시작된 대상이 대상 시한까지 1초마다 같은 계정으로 다시 물었다
 * (실제 runGuestScript + 호출마다 계정을 보는 가짜 vCenter 실측: 동시 4 → 계정이 받은 거부 358~364회). 이제 어느 호출이든 계정 거부면 **그 자리에서 멈추고**
 * 계정 거부로 던진다 — 그 뒤 그 계정으로 받기 · 정리를 포함해 어떤 호출도 보내지 않는다(게스트 /tmp 에 우리 파일이 남는 것은 받아들인다 — 정리도 로그온이다).
 */
function guestAuthError(what, cause) {
  const e = new Error(`${what}: ${cleanGuestError(cause?.message || cause)}`);
  e.authFailed = true; e.guestAuth = true;
  return e;
}

// 단계별 trace 기록기 — 게스트 작업의 명령/로그를 UI로 노출하기 위해 결과에 함께 담는다.
// tr이 null이면 무시(폴러 등 trace 불필요 경로). 비밀번호/티켓은 절대 담지 않는다.
const tlog = (tr, msg) => { if (tr) tr.push({ t: Date.now(), msg: String(msg) }); };
// 게스트 임시파일 이름 — Date.now()만 쓰면 예측 가능해 /tmp 심볼릭링크 선점(TOCTOU) 여지가
// 있으므로(감사 M9) 랜덤 접미사를 붙인다.
const tmpId = () => `${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;


/**
 * 자격증명 검증(로그인 테스트) + nvidia-smi 데이터 읽기 테스트를 한 번에.
 * 반환 { login, read, error, sample }.
 *   - login: ValidateCredentialsInGuest 성공 여부(게스트에 명령 실행 X, 인증만 확인)
 *   - read : nvidia-smi로 GPU 사용률을 실제로 읽었는지
 */
/**
 * 게스트 계정 확인만(ValidateCredentialsInGuest — 게스트에 아무것도 실행하지 않는다 · 로그온 한 번). 통하면 true, 계정 거부면 authFailed · guestAuth 로 던진다.
 * 4회차 R3-B: OS 보안 점검 실행기가 '통했던 VM' 으로 계정이 살아 있는지 확인하는 데도 쓴다(testVmGuest 와 한 벌).
 * GuestAuthManager 를 모르면(오래된 vCenter) unsupported 로 던진다 — 확인하지 못함(계정 거부가 아니다).
 */
/**
 * 4회차 보완 F4: 확인 호출의 건별 시한 — OS 보안 점검 실행기는 계정 문을 쥔 채 이 확인을 기다린다(그동안 그 계정의 다른 대상은 못 들어온다).
 * 시한을 넘기면 거부 아닌 오류(판정 못 함 — 실행기는 다른 '통했던 VM' 으로 한 번 더 · 둘 다면 그 회차만 끊음). 세션 뒷일 상한(LOGOUT_HOLD_MAX_MS 15초)보다
 * 짧게 — 확인이 로그아웃 뒤로 밀리지 않게(관리자 조회(guestManagers)는 클라이언트 기본 시한 — 남긴 것).
 */
export const GUEST_VALIDATE_TIMEOUT_MS = 10_000;
export async function validateGuestCreds(c, vmMoref, creds, { authManager = null, timeoutMs = GUEST_VALIDATE_TIMEOUT_MS, onAsk = null } = {}) {   // onAsk — 계정을 실은 호출을 보내기 직전(관리자 조회에서 끝나면 부르지 않는다)
  const am = authManager || (await guestManagers(c)).authManager;
  if (!am) { const e = new Error('GuestAuthManager 를 모름 — 게스트 계정을 확인하지 못함'); e.unsupported = true; throw e; }
  const vmRef = `<vm type="VirtualMachine">${vmMoref}</vm>`; onAsk?.();
  await c.callRaw(`<ValidateCredentialsInGuest xmlns="urn:vim25"><_this type="GuestAuthManager">${am}</_this>${vmRef}${authXml(creds)}</ValidateCredentialsInGuest>`, { timeoutMs })
    .catch((e) => { throw tagGuestAuth(e, e); });
  return true;
}

export async function testVmGuest(c, vmMoref, creds, { isWindows = false, timeoutMs = 15_000, dlHosts = [], trace = null } = {}) {
  const out = { login: false, read: false, error: null, sample: null, trace: trace || [] };
  const tr = out.trace;
  const vmRef = `<vm type="VirtualMachine">${vmMoref}</vm>`;
  const auth = authXml(creds);
  let authManager;
  tlog(tr, `게스트 관리자 조회(GuestOperationsManager)`);
  try {
    ({ authManager } = await guestManagers(c));
  } catch (e) { tlog(tr, `✗ 관리자 조회 실패: ${cleanGuestError(e.message)}`); out.error = cleanGuestError(e.message); return out; }
  // 1) 로그인(자격증명) 검증 — 게스트에 아무것도 실행하지 않고 인증만 확인.
  try {
    tlog(tr, `SOAP ValidateCredentialsInGuest (계정=${creds.username}${creds.password ? '' : ' · 비번없음(passwordless)'}) — 인증만 확인(명령 실행 X)`);
    // 14회차 R14-M3: 확인 호출이 없는 오래된 vCenter(GuestAuthManager 모름)는 '로그인 성공' 을 미리 말하지 않는다 — 읽기 단계가 계정을 받아들였을 때만 login(장부의 통함과 같은 근거)
    if (authManager) { await validateGuestCreds(c, vmMoref, creds, { authManager }); out.login = true; tlog(tr, `✓ 로그인 성공`); }
    else tlog(tr, 'GuestAuthManager 를 모름 — 로그인은 읽기 단계에서 확인합니다');
  } catch (e) {
    tlog(tr, `✗ 로그인 실패: ${cleanGuestError(e.message)}`); out.error = cleanGuestError(e.message);
    if (isGuestLoginFault(e) || e?.authFailed === true) out.authFailed = true;   // 14회차: 계정 거부(장부의 거부) — 다른 오류(Tools · 시한)와 가른다
    return out;
  }
  // 2) 데이터 읽기 — nvidia-smi 실행 후 파싱. 실패 시 구체 사유(stderr/다운로드)를 그대로 표시.
  try {
    const r = await collectVmGpu(c, vmMoref, creds, { isWindows, timeoutMs, dlHosts, trace: tr });
    out.login = true;   // 게스트가 계정을 받아들였다(결과가 왔다)
    if (r && r.utilPct != null) { out.read = true; out.sample = { gpus: r.count, utilPct: r.utilPct, utilNA: !!r.utilNA, utilPartial: r.utilPartial || 0, memUsedPct: r.memUsedPct, migEnabled: r.migEnabled || 0 }; tlog(tr, `✓ 읽기 성공 — GPU ${r.count}개, 사용률 ${r.utilNA ? 'N/A(MIG 모드)' : r.utilPct + '%'}${r.utilPartial ? ` (${r.count}개 중 ${r.count - r.utilPartial}개 기준 — MIG ${r.utilPartial}개 제외)` : ''}`); }
    else { out.error = 'nvidia-smi 출력 없음 — 게스트에 NVIDIA 드라이버/nvidia-smi 확인'; tlog(tr, `✗ ${out.error}`); }
  } catch (e) {
    out.error = e.guestDiag ? e.message : cleanGuestError(e.message); tlog(tr, `✗ 읽기 실패: ${out.error}`);
    if (!out.login) { if (guestLogonAccepted(e)) out.login = true; else if (isGuestLoginFault(e) || e?.authFailed === true) out.authFailed = true; }   // 확인 호출이 없던 경우만
  }
  return out;
}

function authXml(creds) {
  // username/password가 없으면 esc(undefined)가 문자열 'undefined'가 되어 엉뚱한 자격증명으로
  // 인증하므로 빈 문자열로 정규화한다.
  return `<auth xsi:type="NamePasswordAuthentication"><interactiveSession>false</interactiveSession>` +
    `<username>${esc(creds.username ?? '')}</username><password>${esc(creds.password ?? '')}</password></auth>`;
}

// 게스트 파일 1개를 InitiateFileTransferFromGuest → HTTP GET 으로 회수.
// 반환 { text, error } — error 가 있으면 다운로드 단계(포탈→ESXi 도달/인증서/HTTP) 실패.
// path/query(토큰)는 건드리지 않고 호스트(+포트)만 교체 — new URL()의 재인코딩으로 토큰이
// 깨지지 않게 정규식으로 스킴 다음 호스트만 바꾼다('*' 호스트도 포함).
const swapHost = (u, host) => u.replace(/^(https?:\/\/)[^/]+/, `$1${host}`);

/*
 * v2.742(INJPKG-08): 게스트 파일 전송(GET 다운로드·PUT 업로드)은 리다이렉트를 따라가지 않는다(v2.620 SEC2620-01 규약의 형제 누락).
 *   전역 fetch 기본값 redirect:'follow' 는 307/308 에 **PUT 본문(addGuestUser 의 평문 비밀번호 파일)** 을 Location 으로 그대로 다시
 *   보내고, IP 리터럴 대상은 SSRF lookup 도 타지 않는다. ESXi 전송 URL 은 리다이렉트할 이유가 없으므로 3xx 는 그 후보의 실패다
 *   (다음 후보로 넘어간다 — 사유는 시도 기록에 남는다). 본문은 버려 연결을 돌려준다.
 */
async function refuseTransferRedirect(res) {
  const st = Number(res?.status);
  if (!(st >= 300 && st < 400)) return;
  try { await res.body?.cancel?.(); } catch { /* */ }
  refuseRedirect(res, 'ESXi(게스트 파일 전송)');
}

/**
 * 게스트 결과 파일 본문 상한(v2.603 감사 SEC2603-06). nvidia-smi 출력은 수 KB 인데 예전에는 `res.text()` 로 **상한 없이**
 * 읽어, 게스트가 만든(또는 바꿔치기한) 큰 파일이 중앙 메모리로 통째로 들어올 수 있었다. `GPU_GUEST_FILE_MAX_BYTES`.
 */
export const GUEST_FILE_MAX_BYTES = Math.max(65_536, envPositive(process.env.GPU_GUEST_FILE_MAX_BYTES, 8 * 1048576));   // 102회차: Infinity → 기본값(예전엔 이 상한이 꺼졌다)

/**
 * 파일 전송 응답 본문을 상한까지만 읽는다 — 넘으면 `{ text:'', error }`(던지지 않는다 — 호출부의 실패 경로 그대로).
 * `sizeHint` 는 InitiateFileTransferFromGuest 의 `<size>` 다 — 이미 상한을 넘으면 받지 않는다(다운로드 0).
 */
export async function readGuestFileBody(res, sizeHint = null, maxBytes = GUEST_FILE_MAX_BYTES) {
  const sz = sizeHint == null || sizeHint === '' ? NaN : Number(sizeHint);
  if (Number.isFinite(sz) && sz > maxBytes) {
    try { await res?.body?.cancel?.(); } catch { /* */ }
    return { text: '', error: `결과 파일이 상한(${Math.round(maxBytes / 1048576)}MB)을 넘어 받지 않았습니다(size=${sz}B)` };
  }
  try { return { text: await readTextCapped(res, maxBytes, '결과 파일'), error: null }; }
  catch (e) { return { text: '', error: String(e?.message || e) }; }
}

/**
 * 다운로드 실패 본문 → 로그용 100자 요약(v2.606 감사 SEC2606-04). 앞 2KB 만 보고, 태그 제거는 다음 '<' 에서 멈추는
 * 한정 정규식으로 한다 — 예전 /<[^>]+>/g 는 '<' 만 반복된 64KB 본문에서 O(n²)(5.8초 정지)였다. 결과는 어차피 100자다.
 */
export function failBodySnippet(text) {
  return String(text ?? '').slice(0, 2048).replace(/<[^<>]{0,200}>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
}

async function readGuestFile(c, fileManager, vmRef, auth, guestPath, timeoutMs, preferHosts = [], tag = '', tr = null) {
  let ftXml;
  try {
    tlog(tr, `  SOAP InitiateFileTransferFromGuest (${guestPath})`);
    ftXml = await c.callRaw(
      `<InitiateFileTransferFromGuest xmlns="urn:vim25"><_this type="GuestFileManager">${fileManager}</_this>${vmRef}${auth}` +
      `<guestFilePath>${esc(guestPath)}</guestFilePath></InitiateFileTransferFromGuest>`);
  } catch (e) {
    console.warn(`[gpu-guest]     [${tag}] InitiateFileTransferFromGuest 실패: ${e.message}`);
    tlog(tr, `  ✗ 파일전송요청 실패: ${cleanGuestError(e.message)}`);
    return { text: '', error: `파일전송요청 실패: ${cleanGuestError(e.message)}`, ...(e?.fault ? { fault: e.fault } : {}), ...(isGuestLoginFault(e) ? { authFailed: true } : {}) };
  }
  // ⭐ 근본 원인 수정: SOAP 응답의 <url>은 XML이라 '&'가 '&amp;'로 인코딩되어 온다.
  // 디코딩하지 않으면 URL이 'id=N&amp;token=T'가 되어 token 파라미터가 깨지고 → ESXi가
  // 티켓을 못 받아 HTTP404. 엔티티를 디코딩해야 'id=N&token=T'로 올바르게 전달된다.
  const xmlDecode = (s) => String(s)
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&amp;/g, '&'); // &amp; 는 항상 마지막에(이중 인코딩 방지)
  const url = xmlDecode(/<url>([^<]+)<\/url>/.exec(ftXml)?.[1] || '');
  if (!url) return { text: '', error: '파일 전송 URL을 반환하지 않음' };
  // InitiateFileTransferFromGuest 응답의 <size> = 게스트 파일 크기. 0이면 nvidia-smi가
  // stdout을 안 낸 것(드라이버/PATH 문제) → ESXi가 빈 파일 전송에 404를 줄 수 있다.
  const size = /<size>(\d+)<\/size>/.exec(ftXml)?.[1];
  // v2.603(SEC2603-06): 게스트가 알린 크기가 이미 상한을 넘으면 어느 후보에서도 받지 않는다.
  if (size != null && Number(size) > GUEST_FILE_MAX_BYTES) {
    tlog(tr, `  ✗ 결과 파일이 상한(${Math.round(GUEST_FILE_MAX_BYTES / 1048576)}MB)을 넘어 받지 않았습니다(size=${size}B)`);
    return { text: '', error: `결과 파일이 상한(${Math.round(GUEST_FILE_MAX_BYTES / 1048576)}MB)을 넘어 받지 않았습니다(size=${size}B)` };
  }
  // 토큰을 가린 URL(로그용). guestFile 티켓이 노출되지 않게 token/id/value를 마스킹.
  const redact = (u) => String(u).replace(/(([?&])(?:token|id|value)=)[^&]+/gi, '$1***');
  const vcHost = (c.vc.host || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  const origHost = (() => { try { return new URL(url).host; } catch { return '?'; } })();
  // ⭐ 핵심: vSphere가 돌려준 "원본 URL을 그대로" 먼저 시도한다. 호스트만 바꿔치기하면
  // 그 ESXi가 티켓을 모르는 경로로 404가 날 수 있다. 원본 → ESXi 후보(IP/FQDN) → vCenter 폴백.
  const swapped = [...new Set([...preferHosts.filter(Boolean), vcHost])].map((h) => swapHost(url, h));
  const candidates = [...new Set([url, ...swapped])];
  console.log(`[gpu-guest]     [${tag}] 파일전송 URL(원본 host=${origHost}, size=${size ?? '?'}B)=${redact(url)} → 후보 ${candidates.length}개`);
  tlog(tr, `  파일 다운로드 시도(size=${size ?? '?'}B, 후보 ${candidates.length}개): ${candidates.map((u) => { try { return new URL(u).host; } catch { return '?'; } }).join(', ')}`);
  const tries = [];
  for (const cand of candidates) {
    const candHost = (() => { try { return new URL(cand).host; } catch { return '?'; } })();
    const isOrig = cand === url;
    const t0 = Date.now();
    try {
      const res = await fetch(cand, { dispatcher: vcDispatcher, redirect: NO_REDIRECT, signal: AbortSignal.timeout(timeoutMs) });
      await refuseTransferRedirect(res);
      if (res.ok) {
        console.log(`[gpu-guest]     [${tag}] 다운로드 ${candHost}${isOrig ? '(원본)' : ''} → HTTP ${res.status} ✓`);
        tlog(tr, `  ✓ GET ${candHost}${isOrig ? '(원본)' : ''} → HTTP ${res.status} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
        return await readGuestFileBody(res, size);   // v2.603(SEC2603-06): 상한까지만 읽는다
      }
      // 404 등 본문에 ESXi가 사유를 담아주므로(예: 파일없음/티켓무효) 일부를 캡처.
      let body = '';
      try { body = failBodySnippet(await readTextCapped(res, 65_536, '오류 본문')); } catch { /* */ }
      console.warn(`[gpu-guest]     [${tag}] 다운로드 ${candHost}${isOrig ? '(원본)' : ''} → HTTP ${res.status}${body ? ` body="${body}"` : ''}`);
      tlog(tr, `  ✗ GET ${candHost}${isOrig ? '(원본)' : ''} → HTTP ${res.status} (${((Date.now() - t0) / 1000).toFixed(1)}s)${body ? ` "${body.slice(0, 60)}"` : ''}`);
      tries.push(`${candHost}${isOrig ? '(원본)' : ''}=HTTP${res.status}${body ? `(${body})` : ''}`);
    } catch (e) {
      console.warn(`[gpu-guest]     [${tag}] 다운로드 ${candHost}${isOrig ? '(원본)' : ''} → ${e.message}`);
      tlog(tr, `  ✗ GET ${candHost}${isOrig ? '(원본)' : ''} → ${cleanGuestError(e.message)} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
      tries.push(`${candHost}${isOrig ? '(원본)' : ''}=${String(e.message || 'err').slice(0, 60)}`);
    }
  }
  // 10회차 L2: 크기 0 의 404 는 빈 파일일 수 있다 · 11회차 R11-L7: 그때는 empty — 게스트가 크기 0 이라고 알린 파일은 받지 못한 것이 아니라 빈 파일이다(호출처가 빈 출력으로)
  return { text: '', error: `파일 다운로드 실패(size=${size ?? '?'}B): ${tries.join(' | ')}`, transfer: size !== '0', ...(size === '0' ? { empty: true } : {}) };
}

const delFileXml = (fileManager, vmRef, auth, guestPath) => `<DeleteFileInGuest xmlns="urn:vim25"><_this type="GuestFileManager">${fileManager}</_this>${vmRef}${auth}` +
  `<filePath>${esc(guestPath)}</filePath></DeleteFileInGuest>`;
/** 게스트 폴더를 안의 파일째 지운다(DeleteDirectoryInGuest recursive) — 우리가 만든 것이 확인된 출력 폴더에만 쓴다. */
const delDirXml = (fileManager, vmRef, auth, dirPath) => `<DeleteDirectoryInGuest xmlns="urn:vim25"><_this type="GuestFileManager">${fileManager}</_this>${vmRef}${auth}` +
  `<directoryPath>${esc(dirPath)}</directoryPath><recursive>true</recursive></DeleteDirectoryInGuest>`;
/** 정리 호출 하나의 건별 시한 — 정리는 바깥 신호(회차 멈춤 · 데드라인)가 끊긴 뒤에도 보낸다(soapClient callRaw ignoreExternal — logout 과 같은 규칙). */
export const CLEANUP_CALL_TIMEOUT_MS = 10_000;
/**
 * 정리 호출(지우기) — 실패해도 조용히 · 대상 하나의 결과를 기다리게 하지 않는다(대상 하나의 시간을 늘리지 않게).
 * 3회차 R3-1: 정리도 게스트 로그온이다 — 하나씩 차례로 보내고 **계정 거부를 받으면 나머지를 보내지 않는다**(예전에는 한꺼번에 보내, 작업이 끝난 직후
 * 계정이 거부되기 시작하면 대상 하나가 거부를 2번 더 받았다 — 실측 동시 16 에서 정리 거부 4번). 첫 호출은 바로 보낸다.
 * 4회차 R3-A: 차례로 보내면 둘째 이후 호출이 한 왕복씩 늦어, 호출처가 풀을 끝내고 바로 로그아웃하면 **로그아웃 뒤에** 도착해 게스트에 파일이 남았다
 * (반증 실측 Linux 63대 중 22대 · Windows 80개 · GPU .err 주기마다). 이제 사슬 프라미스를 세션(VimSoapClient.holdLogout)에 맡긴다 — 세션이
 * 로그아웃 전에 끝내므로 호출처는 아무것도 기다리지 않아도 된다. holdLogout 이 없는 클라이언트(시험의 가짜)에서도 죽지 않는다.
 * @returns {Promise<void>} 사슬이 끝나면(성공 · 실패 · 거부로 멈춤 모두) 풀린다
 */
function cleanupGuest(c, xmls) {
  const list = xmls.filter(Boolean);
  if (!list.length) return Promise.resolve();
  const opts = { ignoreExternal: true, timeoutMs: CLEANUP_CALL_TIMEOUT_MS };
  const chain = (async () => {
    for (const xml of list) {
      try { await c.callRaw(xml, opts); }
      catch (e) { if (isGuestLoginFault(e)) return; }   // 계정 거부 — 나머지를 보내지 않는다
    }
  })();
  if (typeof c?.holdLogout === 'function') c.holdLogout(chain);
  return chain;
}
/**
 * v3.78(점검 R2 → 2회차 R2-H1): Linux 게스트에서 출력을 받는 **전용 폴더**의 끝 코드 — 폴더를 배타적으로 만들지 못했으면(그 이름에 무엇이든 이미 있음 —
 * 다른 계정이 먼저 만듦) 명령을 돌리지 않고 이 값으로 끝난다. 이 값이면 그 자리는 남의 것이라 읽지도 지우지도 않는다(`outputBlocked`).
 * 명령 자신이 이 값으로 끝나도 같은 길이다(쓰는 명령 없음).
 */
export const OUT_BLOCKED_EXIT = 113;
/** 시험 전용 — 내려간 길의 '로그 한 번' 표지를 지운다. */
export function _resetGuestopsForTest() { warnedMkdirFallback = false; }
const OUT_DIR_RE = /^\/tmp\/[a-z][a-z-]{0,30}-[0-9a-f]{24}$/;
/** 출력 폴더 이름 — /tmp/<접두>-<무작위 96비트>. 이름은 StartProgramInGuest 인자로 게스트의 /proc/<pid>/cmdline 에 보이므로 **비밀이 아니다**(방어는 아래 mkdir). */
export const guestOutDir = (prefix) => `/tmp/${prefix}-${crypto.randomBytes(12).toString('hex')}`;
/**
 * Linux `sh -c` 실행 줄(순수 함수 — 시험이 실제 sh · bash --posix 로 돌린다).
 * 2회차 R2-H1(반증 재현 20회 중 17회 위조 통과): 예전 줄 `set -C; true >OUT || exit 113` 은 **일반 파일** 선점만 막았다 — set -C(noclobber)는
 * 이미 있는 일반 파일이 아닌 것(FIFO · /dev/null 로 가는 링크 · bash 에서 FIFO 로 가는 링크)을 그대로 연다. 출력 이름은 명령줄로 보이니, 다른 계정이
 * 그 이름에 FIFO 를 먼저 만들면 진짜 출력(회차 표지 nonce 포함)을 읽고, 끝난 뒤 그 nonce 를 담은 위조 결과 파일로 바꿔 둘 수 있었다.
 * ('O_EXCL 로 바꿔치지 못하게' 라던 옛 주석은 틀린 주장이었다 — 정정.)
 * 이제 출력은 /tmp 에 직접 두지 않는다: `mkdir -m 700 DIR` 이 먼저 **전용 폴더**를 만든다. mkdir(2) 는 그 이름에 무엇이든(파일 · 폴더 · 링크 —
 * 매달린 링크 포함 · FIFO) 있으면 실패하고 마지막 이름의 링크를 따라가지 않는다. 만든 뒤에는 0700 · 우리 계정 소유라 다른 계정이 그 **안**에
 * 아무것도 만들거나 바꾸지 못하고, /tmp 는 sticky 라 폴더 자체를 지우거나 바꿔치지도 못한다. 못 만들면 명령을 돌리지 않고 OUT_BLOCKED_EXIT.
 *
 * 후속 F-A(메인 판독 — 위 방식의 남은 길): 이름이 명령줄에 실린 **뒤** mkdir 이 돌아, 게스트의 다른 계정이 먼저 그 이름을 차지하면 그 VM 은 매번 113 이었다
 * (위조는 0 · 실측 20회 중 거의 매번 — 로컬 계정 하나로 점검을 계속 막는다). runGuestScript 는 이제 이름이 어디에도 보이기 전에
 * MakeDirectoryInGuest 로 폴더를 먼저 만들고(made: true), 실행 줄은 **확인만** 한다:
 *   진짜 폴더 · 링크 아님 · 실행 계정 소유(`[ -O ]` — dash · bash --posix 실측, busybox 는 이 기계에 없어 미확인)가 아니면 113 ·
 *   맞으면 chmod 700(도구가 0755 · 0777 로 만들었어도 닫는다) · 그 틈에 남이 넣었을 수 있는 cmd.out · cmd.err 를 지운다(rm -f — 폴더면 실패 → 113) ·
 *   실패하면 113. 쓰는 따옴표 · $() 없이(인자 문자열이 이미 "…" 안이다).
 * made: false 는 MakeDirectoryInGuest 가 안 될 때 내려가는 길(위의 mkdir 꼴 그대로).
 * @param {{ dir: string, cmd: string, made?: boolean }} o  dir = guestOutDir(...) · cmd = 코드가 만든 명령(바깥 입력 아님 · `{ cmd; }` 로 묶어 명령 전체의 출력이 폴더로 간다)
 */
export function linuxRunLine({ dir, cmd, made = false }) {
  if (!OUT_DIR_RE.test(String(dir))) throw new Error('게스트 출력 폴더 이름이 형식이 아닙니다');
  const o = outPathsOf(dir);
  // 3회차 R3-3: 안의 cmd.out · cmd.err 는 rm -rf -- 로(도구가 0777 로 만들었다면 그 틈에 '폴더' 로 심긴 cmd.out 도 지운다 — rm 은 링크를 따라가지 않는다 ·
  //   chmod 700 뒤라 안은 우리만 바꾼다). 3회차 R3-2: 내려간 길도 '있으면 우리 것인지 확인하고 쓰고 · 없으면 만든다' — MakeDirectory 가 게스트에서는 됐는데
  //   응답이 끊겨 내려온 경우 우리 폴더 때문에 mkdir 이 113('다른 계정이 먼저 차지함' — 틀린 사유)이 되던 것. 남의 폴더는 소유 확인에서 걸려 mkdir 로 가고, mkdir 은 실패한다(113).
  const own = `[ -d ${dir} ] && [ ! -L ${dir} ] && [ -O ${dir} ] && chmod 700 ${dir} && rm -rf -- ${o.out} ${o.err}`;
  const prep = made
    ? `${own} || exit ${OUT_BLOCKED_EXIT}`
    : `{ ${own}; } || mkdir -m 700 ${dir} || exit ${OUT_BLOCKED_EXIT}`;
  return `umask 077; ${prep}; { ${cmd}; } 1>${o.out} 2>${o.err}`;
}
/** 출력 폴더를 이름이 보이기 전에 만든다(후속 F-A · **실기 미검증** — 가짜 SOAP 으로만 봤다. 그래서 안 되면 실행 줄 mkdir 로 내려가는 길을 둔다). */
function makeGuestDir(c, fileManager, vmRef, auth, dirPath) {
  return c.callRaw(`<MakeDirectoryInGuest xmlns="urn:vim25"><_this type="GuestFileManager">${fileManager}</_this>${vmRef}${auth}` +
    `<directoryPath>${esc(dirPath)}</directoryPath><createParentDirectories>false</createParentDirectories></MakeDirectoryInGuest>`);
}
let warnedMkdirFallback = false;
/** 출력 폴더 안의 표준 출력 · 오류 파일 경로. */
export const outPathsOf = (dir) => ({ out: `${dir}/cmd.out`, err: `${dir}/cmd.err` });
/**
 * ListProcessesInGuest 응답 하나를 읽는다 — 끝났나 · 끝 코드 · (끝나지 않았으면) 그 pid 가 돌고 있음을 봤나.
 * 출력 폴더가 우리 것인지는 '끝 코드가 있고 113 이 아님' 또는 '돌고 있는 것을 봄'(mkdir 은 첫 명령이다)으로만 안다.
 * 둘 다 모르면(끝났는데 끝 코드 없음 · 응답을 한 번도 못 받음 — vSphere 는 끝난 뒤 5분 안에 물으면 끝 코드를 준다) 예전처럼 읽되
 * **지우지는 않는다**(남의 폴더 — 링크일 수도 있다 — 를 통째로 지우지 않게). 113 이 확인되면 읽지도 지우지도 않는다.
 */
function procState(listXml, pid) {
  if (/<endTime>/.test(listXml)) { const ec = /<exitCode>(-?\d+)<\/exitCode>/.exec(listXml); return { ended: true, exitCode: ec ? Number(ec[1]) : null, running: false }; }
  return { ended: false, exitCode: null, running: new RegExp(`<pid>${pid}</pid>`).test(listXml) };
}

/**
 * Run nvidia-smi in one guest and return parsed GPU rows.
 * stdout은 outFile, stderr는 errFile로 분리 캡처해, 결과가 비면 stderr/다운로드
 * 사유를 담아 Error를 던진다(테스트에서 정확한 원인 표시). 폴러는 .catch(()=>null).
 */
/**
 * 12회차 R12-L2(10회차 L4 · 11회차 K6 의 같은 뿌리): Windows 게스트 명령은 실행 파일을 **절대 경로**로 부른다 — 작업 폴더를 주지 않는 게스트 프로그램에서 cmd 는
 * 이름만 준 실행 파일을 작업 폴더에서 먼저 찾는다(낮은 권한 계정이 쓸 수 있는 폴더면 바꿔치기 — 실기 미확인). nvidia-smi 는 드라이버 판에 따라
 * `%SystemRoot%\System32`(DCH 드라이버) 또는 `%ProgramFiles%\NVIDIA Corporation\NVSMI`(옛 드라이버)에 있다 — 둘을 차례로 본다(그 밖의 자리는 찾지 않는다).
 */
export const WIN_NVSMI_SYS = '"%SystemRoot%\\System32\\nvidia-smi.exe"';
export const WIN_NVSMI_OLD = '"%ProgramFiles%\\NVIDIA Corporation\\NVSMI\\nvidia-smi.exe"';
/** collectVmGpu 의 Windows cmd.exe 인자(/c …) — 출력 · 오류를 두 파일로. cmd 의 /c 따옴표 규칙: 첫 글자가 따옴표가 아니면 따옴표를 그대로 둔다. */
export function nvsmiWinArgs(outFile, errFile) {
  const run = (exe) => `${exe} ${NVSMI_QUERY} 1>"${outFile}" 2>"${errFile}"`;
  return `/c if exist ${WIN_NVSMI_SYS} (${run(WIN_NVSMI_SYS)}) else (${run(WIN_NVSMI_OLD)})`;
}
/**
 * 13회차(사용자 결정 1 — GPU 게스트 수집도 포탈 전체 계정 장부): 게스트가 계정을 받아들인 뒤(StartProgramInGuest 가 pid 를 돌려줌)의 오류에는 logonAccepted 표지를 단다 —
 *   runGuestScript 와 같은 규칙(guestLogonAccepted). 폴러가 이것을 장부의 '통함' 으로 넘긴다(nvidia-smi 가 없거나 출력을 받지 못한 VM 도 계정은 통했다).
 */
export async function collectVmGpu(c, vmMoref, creds, opts = {}) {
  let accepted = false;
  try { return await collectVmGpuInner(c, vmMoref, creds, { ...opts, onAccepted: () => { accepted = true; } }); }
  catch (e) { if (accepted && e && typeof e === 'object' && e.guestAuth !== true && e.authFailed !== true) e.logonAccepted = true; throw e; }
}
async function collectVmGpuInner(c, vmMoref, creds, { isWindows, timeoutMs = 20_000, dlHosts = [], trace = null, pollMs = 1200, onAccepted = () => {} } = {}) {
  const tr = trace;
  const { processManager, fileManager } = await guestManagers(c);
  const auth = authXml(creds);
  const vmRef = `<vm type="VirtualMachine">${vmMoref}</vm>`;
  // stdout/stderr 분리 캡처(쉘 리다이렉트). stderr를 버리지 않아야 원인 진단 가능.
  const ts = tmpId();
  // 2회차 R2-H1: Linux 는 /tmp 에 출력 파일을 직접 두지 않고 배타적으로 만든 전용 폴더(0700) 안에 — linuxRunLine 머리말(같은 선점 결함 · Windows 는 그대로)
  const outDir = isWindows ? null : guestOutDir('nvsmi');
  const outFile = isWindows ? `C:\\Windows\\Temp\\nvsmi_${ts}.out` : outPathsOf(outDir).out;
  const errFile = isWindows ? `C:\\Windows\\Temp\\nvsmi_${ts}.err` : outPathsOf(outDir).err;
  // 비대화형 게스트 작업 셸은 PATH가 비어있을 수 있어 /usr/bin 등을 보강(Linux 는 이름 그대로 실행). Windows 는 절대 경로(12회차 R12-L2 — nvsmiWinArgs).
  const prog = isWindows
    ? { path: 'C:\\Windows\\System32\\cmd.exe', args: nvsmiWinArgs(outFile, errFile) }
    : { path: '/bin/sh', args: `-c "${linuxRunLine({ dir: outDir, cmd: `export PATH=$PATH:/usr/bin:/usr/local/bin:/usr/local/sbin:/usr/local/nvidia/bin; nvidia-smi ${NVSMI_QUERY}` })}"` };
  // 정리 — Windows 는 두 파일, Linux 는 **우리가 만든 것이 확인된** 출력 폴더만 통째로(113 · 확인 못 함이면 남의 것일 수 있어 건드리지 않는다)
  let ownDir = false;
  const cleanupOut = () => {
    if (isWindows) cleanupGuest(c, [delFileXml(fileManager, vmRef, auth, outFile), delFileXml(fileManager, vmRef, auth, errFile)]);
    else if (ownDir) cleanupGuest(c, [delDirXml(fileManager, vmRef, auth, outDir)]);
  };

  // 3) StartProgramInGuest — 게스트에서 nvidia-smi 실행
  tlog(tr, `명령: ${prog.path} ${prog.args}`);
  tlog(tr, `SOAP StartProgramInGuest`);
  const startXml =
    `<StartProgramInGuest xmlns="urn:vim25"><_this type="GuestProcessManager">${processManager}</_this>${vmRef}${auth}` +
    `<spec xsi:type="GuestProgramSpec"><programPath>${esc(prog.path)}</programPath><arguments>${esc(prog.args)}</arguments></spec></StartProgramInGuest>`;
  let startRes;
  try { startRes = await c.callRaw(startXml); }
  catch (e) { tlog(tr, `✗ StartProgramInGuest SOAP 실패: ${cleanGuestError(e.message)}`); throw tagGuestAuth(new Error(`StartProgramInGuest SOAP 실패: ${cleanGuestError(e.message)} | raw: ${String(e.message).slice(0, 200)}`), e); }
  const pid = /<returnval>(\d+)<\/returnval>/.exec(startRes)?.[1];
  if (!pid) {
    const fault = /<faultstring>([^<]*)<\/faultstring>/.exec(startRes)?.[1] || startRes.slice(0, 200);
    tlog(tr, `✗ pid 없음: ${fault}`);
    throw new Error(`StartProgramInGuest 실패(pid 없음): ${fault}`);
  }
  onAccepted();   // 게스트가 계정을 받아들였다(이 뒤의 오류는 계정 거부가 아니면 logonAccepted)
  console.log(`[gpu-guest]     [${vmMoref}] StartProgram pid=${pid} → ${outFile}`);
  tlog(tr, `→ pid=${pid}, 출력파일=${outFile}`);

  // 4) 종료 대기(ListProcessesInGuest)
  tlog(tr, `프로세스 종료 대기(ListProcessesInGuest, 최대 ${Math.round(timeoutMs / 1000)}s)`);
  const waitStart = Date.now();
  const deadline = waitStart + timeoutMs;
  let ended = false, polls = 0, exitCode = null, sawRunning = false;
  const poll = Math.max(50, Number(pollMs) || 1200);   // 시험이 줄인다(후속 F-E) — 기본 1.2초 그대로
  while (Date.now() < deadline) {
    await sleep(poll);
    polls++;
    const listXml = await c.callRaw(
      `<ListProcessesInGuest xmlns="urn:vim25"><_this type="GuestProcessManager">${processManager}</_this>${vmRef}${auth}<pids>${pid}</pids></ListProcessesInGuest>`
    ).catch((e) => {
      // R3-1: 계정 거부는 삼키지 않는다 — 그 자리에서 멈추고 더 묻지 않는다(받기 · 정리도 보내지 않는다)
      if (isGuestLoginFault(e)) { tlog(tr, `✗ ListProcesses 계정 거부 — 멈춤`); throw guestAuthError('ListProcessesInGuest 게스트 계정 거부', e); }
      console.warn(`[gpu-guest]     [${vmMoref}] ListProcesses 오류: ${e.message}`); tlog(tr, `  ! ListProcesses 오류: ${cleanGuestError(e.message)}`); return '';
    });
    const ps = procState(listXml, pid);
    if (ps.running) sawRunning = true;
    if (ps.ended) { ended = true; exitCode = ps.exitCode; break; } // 종료됨
  }
  if (!isWindows) {
    // 2회차 R2-H1: 출력 폴더를 못 만들었으면(113 — 그 이름을 다른 계정이 먼저 차지) 그 자리는 남의 것 — 읽지도 지우지도 않는다.
    // 끝 코드도 모르고 돌고 있는 것도 못 봤으면 폴더가 우리 것인지 모른다 — 읽되 지우지 않는다(procState 머리말).
    if (ended && exitCode === OUT_BLOCKED_EXIT) {
      tlog(tr, `✗ 출력 폴더 자리를 다른 계정이 먼저 차지함(끝 코드 ${OUT_BLOCKED_EXIT}) — 읽지 않음`);
      const e = new Error(`출력 폴더 자리(${outDir})를 게스트의 다른 계정이 먼저 차지해 nvidia-smi 를 돌리지 않았습니다 — 읽지 않음`); e.guestDiag = true; e.outputBlocked = true; throw e;
    }
    ownDir = ended ? exitCode != null : sawRunning;
    if (!ownDir) tlog(tr, `! 끝 코드 · 실행 중을 모두 확인하지 못함 — 출력 폴더를 읽되 지우지 않음(우리 것인지 모름)`);
  }
  const waitS = ((Date.now() - waitStart) / 1000).toFixed(1);
  if (!ended) { console.warn(`[gpu-guest]     [${vmMoref}] 프로세스 종료 대기 타임아웃(${Math.round(timeoutMs / 1000)}s) — 그래도 파일 회수 시도`); tlog(tr, `! 종료 대기 타임아웃(${waitS}s, ${polls}회 폴링) — 그래도 회수 시도`); }
  else tlog(tr, `→ 프로세스 종료 확인(${waitS}s, ${polls}회 폴링)`);

  // 5) stdout 회수 → 파싱 (다운로드는 vCenter 실제 IP/ESXi IP 후보 우선).
  // 다운로드는 짧은 타임아웃으로 빠른 실패(도달 안 되는 후보가 전체를 오래 막지 않게).
  // 고RTT 사이트(폴란드·미국 동부 800ms+)는 TLS 핸드셰이크만 ~3RTT라 4초는 과도하게 짧다.
  // 도달 가능한 ESXi가 오탐 타임아웃되지 않게 8초로 완화(작은 파일이라 전송 자체는 즉시).
  const dlTimeout = Math.min(timeoutMs, 8000);
  tlog(tr, `결과(stdout) 회수: ${outFile}`);
  const outRes = await readGuestFile(c, fileManager, vmRef, auth, outFile, dlTimeout, dlHosts, vmMoref, tr);
  if (outRes.authFailed) throw guestAuthError('결과 받기(InitiateFileTransferFromGuest) 게스트 계정 거부', outRes.error);   // R3-1 — 정리도 보내지 않는다
  const parsed = parseNvidiaSmiCsv(outRes.text);
  if (parsed) {
    cleanupOut();
    const lost = gpuLostError(parsed);
    if (lost) throw lost;
    return parsed;
  }
  // 다운로드가 "도달 불가(timeout 등, HTTP 응답 없음)"면 stderr도 같은 실패 → 빠른 실패.
  // 단, "도달은 됨(HTTP 4xx/5xx 응답)"이면 stderr를 읽어 진짜 원인(드라이버/PATH/빈 출력)을 규명.
  const reachable = outRes.error && /HTTP\d/.test(outRes.error);
  if (outRes.error && !reachable) {
    cleanupOut();
    const e = new Error(outRes.error); e.guestDiag = true; throw e;
  }

  // 6) stdout이 비었거나(다운로드 OK인데 내용 없음) 또는 도달은 되는데 .out이 404 →
  //    stderr를 읽어 원인 규명(빈 .out이 ESXi에서 404날 수 있음).
  tlog(tr, `stdout 비어있음/실패 → stderr 회수로 원인 규명: ${errFile}`);
  const errRes = await readGuestFile(c, fileManager, vmRef, auth, errFile, dlTimeout, dlHosts, `${vmMoref}.err`, tr);
  if (errRes.authFailed) throw guestAuthError('오류 받기(InitiateFileTransferFromGuest) 게스트 계정 거부', errRes.error);   // R3-1
  cleanupOut();
  const stderrLine = (errRes.text || '').trim().split(/\r?\n/)[0];
  /*
   * v2.741(감사 DEV-04): stdout 을 **받았는데** CSV 가 아니면(드라이버 실패 문장 — 'NVIDIA-SMI has failed …'·
   * 'Failed to initialize NVML: Driver/library version mismatch'·'No devices were found') 그 첫 줄이 원인이다. 예전에는
   * stderr 가 비면 '출력이 비어 있음(stdout 없음)' 이라 말했다 — **비어 있지 않은 stdout 을 '없다' 고 보고**한 것이고
   * 조치(드라이버 점검)가 아니라 nvidia-smi 경로를 의심하게 만들었다. SSH 경로(sshCollect.js)는 같은 경우 원문을 싣는다.
   */
  const stdoutLine = outRes.error ? '' : String(outRes.text || '').split(/\r?\n/).map((l) => l.trim()).find(Boolean) || '';
  // stderr를 읽었으면 그게 진짜 원인. 없으면 CSV 가 아닌 stdout. 둘 다 못 읽었고(.err도 404) .out도 404였으면 회수단계 문제를 명시.
  const reason = stderrLine ? `게스트 오류: ${stderrLine.slice(0, 180)}`
    : stdoutLine ? `nvidia-smi 가 GPU 값 대신 다음을 출력함(드라이버·장치 확인): ${stdoutLine.slice(0, 180)}`
      : reachable ? `회수 실패(.out/.err 모두 HTTP404 — 파일 비었거나 ESXi가 티켓 거부) · stdout: ${outRes.error}`
        : 'nvidia-smi 출력이 비어 있음(명령은 실행됐으나 stdout 없음)';
  const e = new Error(reason); e.guestDiag = true; throw e;
}

/**
 * v2.601(감사 RECENT2601-04): parseNvidiaSmiCsv 가 '전 GPU 오류(개수 0)' 결과를 주면 수집 실패로 바꾼다 — 원인(오류 줄)을
 * 싣는다. 그 밖이면 null(호출부가 평소대로 진행).
 */
export function gpuLostError(parsed) {
  if (!parsed || parsed.count !== 0 || !parsed.gpuErrors) return null;
  const e = new Error(`GPU 응답 없음(${parsed.gpuErrors}개 오류 — 드라이버·장치 점검 필요): ${(parsed.gpuErrorLines || [])[0] || ''}`.slice(0, 260));
  e.guestDiag = true; e.gpuLost = true;
  return e;
}

/**
 * "12, 8, 2048, 81920, Enabled, 54" 형식(여러 줄=여러 GPU)을 파싱해 집계. 5번째 컬럼은 MIG 모드(문자열), 6번째는 온도(℃).
 * v2.650: 온도 컬럼이 없는 출력(구버전 쿼리·SSH 사본)도 그대로 읽는다 — 온도만 null 이다.
 */
export function parseNvidiaSmiCsv(text) {
  if (!text || !text.trim()) return null;
  const gpus = [];
  // v2.600(감사 COL-2600-08): nvidia-smi 는 고장·분실 GPU 를 CSV 행 대신 오류 문장으로 낸다
  //   ('Unable to determine the device handle for GPU…: Unknown Error'). 예전에는 `raw.length < 4` 로 **조용히** 버려
  //   고장 GPU 가 개수에서 사라졌다. 세어서 gpuErrors 로 밝힌다(앞 3줄은 원문 그대로 — 어느 GPU 인지가 진단이다).
  const errLines = [];
  // '[N/A]' / 'N/A' / 빈값 → null. nounits라도 MIG 모드면 사용률이 '[N/A]'로 온다.
  // v2.593(감사 DATA-04): 빈 칸을 먼저 본다 — Number('') === 0 이라 빈 값이 '0%·utilNA=false' 로 읽혔다(주석과 반대).
  const num = (s) => { const t = String(s ?? '').replace(/[[\]]/g, '').trim(); if (!t) return null; const v = Number(t); return Number.isFinite(v) ? v : null; };
  for (const line of text.trim().split(/\r?\n/)) {
    if (!line.trim()) continue; // 빈 줄 건너뜀
    if (/unable to determine|unknown error|gpu is lost|requires reset|gpu has fallen off/i.test(line)) { errLines.push(line.trim().slice(0, 200)); continue; }
    const raw = line.split(',').map((x) => String(x).trim());
    if (raw.length < 4) continue; // 데이터 행 아님(헤더/잡음)
    const utilPct = num(raw[0]);     // MIG Enabled면 [N/A] → null(아래서 유휴 0% 처리)
    const memUsedMB = num(raw[2]);
    const memTotalMB = num(raw[3]);
    // 실제 GPU 한 장 판별: 총 메모리가 보고되면 GPU다(MIG로 사용률이 N/A여도 메모리는 나옴).
    // 둘 다 없으면(헤더/잡음) 건너뛴다. → MIG GPU가 통째로 누락되던 버그 수정.
    if (memTotalMB == null && utilPct == null) continue;
    // MIG 모드: 'Enabled'/'Disabled'/'N/A'(미지원 GPU). 숫자가 아닌 마지막 컬럼.
    const migRaw = raw.length >= 5 ? raw[4] : '';
    const mig = /enabled/i.test(migRaw) ? 'enabled' : /disabled/i.test(migRaw) ? 'disabled' : null;
    // v2.650: 온도 — 범위 밖(센서 오류값)은 null(0℃ 로 두면 '꺼진 GPU' 처럼 읽힌다). vGPU 게스트는 N/A 일 수 있다(미확인).
    const t = raw.length >= 6 ? num(raw[5]) : null;
    const tempC = t != null && t > -30 && t < 150 ? t : null;
    gpus.push({ utilPct, memUtilPct: num(raw[1]), memUsedMB, memTotalMB, mig, tempC });
  }
  // v2.601(감사 RECENT2601-04): GPU 가 **전부** 오류 문장이면 예전에는 여기서 null 을 돌려 gpuErrors 가 사라졌고, 호출부는
  //   '출력 파싱 실패'·'stdout 비어 있음' 이라는 **엉뚱한 원인**을 말했다. 개수 0 + gpuErrors 로 밝히고, 수집 경로는
  //   gpuLostError() 로 'GPU 응답 없음' 실패를 던진다(사용률을 지어내지 않는다 — utilPct null).
  if (!gpus.length) {
    if (!errLines.length) return null;
    return { count: 0, utilPct: null, utilNA: false, memUsedPct: null, memUsedMB: null, memTotalMB: null, tempC: null, migEnabled: 0, gpuErrors: errLines.length, gpuErrorLines: errLines.slice(0, 3), gpus: [] };
  }
  const avg = (arr) => Math.round(arr.reduce((a, b) => a + b, 0) / arr.length);
  const known = gpus.map((g) => g.utilPct).filter((v) => v != null);
  // v2.597(감사 C2597-06 — 재현): 사용량·전체를 **둘 다** 읽은 GPU 만 더한다 — 사용량이 N/A 인 GPU 를 분모에만 넣으면
  //   사용률이 과소 계산된다(v2.593 DATA-04 는 utilPct 만 고쳤다). 뺀 GPU 수는 memPartial 로 밝힌다.
  const memBoth = gpus.filter((g) => g.memUsedMB != null && g.memTotalMB > 0);
  const memUsed = memBoth.reduce((a, g) => a + g.memUsedMB, 0);
  const memTotal = memBoth.reduce((a, g) => a + g.memTotalMB, 0);
  const memPartial = gpus.length - memBoth.length;
  const migCount = gpus.filter((g) => g.mig === 'enabled').length;
  // 사용률을 아는 GPU가 하나도 없음 = MIG로 GPU 단위 사용률 미제공(인스턴스 미생성=유휴).
  // 이 경우 0%(유휴)로 보고하되 utilNA 플래그로 'N/A(MIG)'임을 구분 가능하게 한다.
  const utilNA = known.length === 0;
  // v2.599(감사 C2599-10): MIG 혼합 호스트에서 사용률을 아는 GPU 만 평균했는데 그 사실을 싣지 않았다 — 값이 'N개 중
  //   M개 기준' 인지 알 길이 없었다(메모리 쪽 memPartial 과 비대칭). 뺀 GPU 수를 utilPartial 로 밝힌다(전부 N/A 면 utilNA).
  const utilPartial = utilNA ? 0 : gpus.length - known.length;
  // v2.650: 온도는 **가장 뜨거운 GPU** 가 대표값이다(평균이면 한 장이 과열이어도 묻힌다). 못 읽은 GPU 수는 tempPartial.
  const temps = gpus.map((g) => g.tempC).filter((v) => v != null);
  const tempPartial = temps.length ? gpus.length - temps.length : 0;
  return {
    count: gpus.length,
    utilPct: known.length ? avg(known) : 0,
    utilNA,
    ...(utilPartial ? { utilPartial } : {}),
    memUsedPct: memTotal ? Math.round((memUsed / memTotal) * 100) : null,
    // v2.650: 절대량(MB) — 비율만 두면 '80GB 중 8GB' 와 '16GB 중 1.6GB' 가 같은 10% 다. 읽은 GPU 합이고 못 읽은 GPU 는 memPartial.
    memUsedMB: memBoth.length ? memUsed : null,
    memTotalMB: memBoth.length ? memTotal : null,
    ...(memPartial ? { memPartial } : {}),
    tempC: temps.length ? Math.max(...temps) : null,
    ...(tempPartial ? { tempPartial } : {}),
    migEnabled: migCount,
    ...(errLines.length ? { gpuErrors: errLines.length, gpuErrorLines: errLines.slice(0, 3) } : {}),
    gpus,
  };
}

// ───────────────────── 게스트 계정 추가(권한 작업) ─────────────────────
// vim25 게스트 작업으로 게스트 OS에 sudo 사용자 계정을 추가한다. 비밀번호는 셸 인자/스크립트에
// 넣지 않고 별도 파일로 업로드해 `chpasswd < file`로 적용 → 노출/인용 문제 회피. root 게스트 권한 필요.

const URL_DECODE = (s) => String(s)
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d))).replace(/&amp;/g, '&');

function candidateUrls(c, url, preferHosts = []) {
  const vcHost = (c.vc.host || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  const swapped = [...new Set([...preferHosts.filter(Boolean), vcHost])].map((h) => swapHost(url, h));
  return [...new Set([url, ...swapped])];
}

/** 게스트로 파일 업로드(InitiateFileTransferToGuest → HTTP PUT). posixPerm=8진수(linux). onPut — 내용을 보내기 직전에 한 번(그 앞에서 멈췄으면 게스트에 생긴 파일이 없다). */
async function writeGuestFile(c, fileManager, vmRef, auth, guestPath, content, { posixPerm = 0o600, isWindows = false, preferHosts = [], timeoutMs = 8000, onPut = null } = {}) {
  const bytes = Buffer.byteLength(content, 'utf8');
  const attrs = isWindows
    ? '<fileAttributes xsi:type="GuestWindowsFileAttributes"></fileAttributes>'
    : `<fileAttributes xsi:type="GuestPosixFileAttributes"><permissions>${posixPerm}</permissions></fileAttributes>`;
  let xml;
  try {
    xml = await c.callRaw(`<InitiateFileTransferToGuest xmlns="urn:vim25"><_this type="GuestFileManager">${fileManager}</_this>${vmRef}${auth}` +
      `<guestFilePath>${esc(guestPath)}</guestFilePath>${attrs}<fileSize>${bytes}</fileSize><overwrite>true</overwrite></InitiateFileTransferToGuest>`);
  } catch (e) { return { ok: false, error: `업로드요청 실패: ${cleanGuestError(e.message)}`, ...(e?.fault ? { fault: e.fault } : {}), ...(isGuestLoginFault(e) ? { authFailed: true } : {}) }; }
  const url = URL_DECODE(/<returnval[^>]*>([^<]+)<\/returnval>/.exec(xml)?.[1] || '');
  if (!url) return { ok: false, error: '업로드 URL을 반환하지 않음' };
  onPut?.();
  const tries = [];
  for (const cand of candidateUrls(c, url, preferHosts)) {
    try {
      const res = await fetch(cand, { method: 'PUT', body: content, dispatcher: vcDispatcher, redirect: NO_REDIRECT, headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(bytes) }, signal: AbortSignal.timeout(timeoutMs) });
      await refuseTransferRedirect(res);
      if (res.ok) return { ok: true };
      tries.push(`HTTP${res.status}`);
    } catch (e) { tries.push(String(e.message).slice(0, 50)); }
  }
  return { ok: false, error: `업로드 실패: ${tries.join(' | ')}`, transfer: true };   // 10회차 L2: 포탈 → ESXi 전송 단계(호출은 됐다)
}

/** 게스트에 스크립트(+부가 파일)를 올려 실행하고 stdout/stderr/exitCode를 회수. */
/*
 * v2.621(감사 A 관찰 → 리드 확인): stdout 을 앞 2000자로 잘랐다 — 로그인 실패 조사(`tail -80`, 줄당 약 150자)는 **오래된 줄만**
 *   남기고 최신 실패를 조용히 버렸다. `outMax`(기본 2000 — 기존 호출부 동작 그대로)로 호출부가 넓힐 수 있고, 잘렸으면
 *   `stdoutTruncated` 로 밝힌다(조용한 상한 금지).
 */
/*
 * 3회차 R3-4(반증 R2-9): 출력 자리가 막혔으면(outputBlocked — 남이 그 이름을 먼저 차지 · 확인 실패) 기본으로 **던진다**(e.outputBlocked · guestDiag · 사람이 읽는 글 —
 *   collectVmGpu 와 같은 꼴). 예전에는 결과로만 돌려줘, outputBlocked 를 보지 않는 호출처(로그인 실패 조사 · 네트워크 카운터 · OS 판별 · 심층 검색)가 빈 출력을
 *   '0건 · 일치 없음' 으로 읽었다. 막힘을 결과로 받고 싶은 호출처(OS 보안 점검 실행기 — 실패 코드 out-blocked)만 blockedAsResult: true 로 받는다.
 */
/*
 * 10회차(반증 R): managers — 미리 얻은 관리자 참조(guestManagerRefs · 꼴이 맞을 때만 쓴다 — 아니면 예전처럼 조회) · workDir — 게스트 프로그램의 작업 폴더
 *   (GuestProgramSpec.workingDirectory — L4: 정하지 않으면 Windows 에서는 어디가 될지 정해져 있지 않다(vSphere 문서 · 기억 기준) · 넘긴 호출처만 · 실기 미확인).
 *   세션 끊김(D4 — fault NotAuthenticated)은 상태 묻기에서도 그 자리에서 던진다(예전에는 삼켜 대상 시한까지 물었다 — 끊긴 세션은 돌아오지 않는다 · 게스트 로그온 아님).
 *   결과의 readFailed — 결과 파일을 받지 못했다({ transfer, error } — L2: 예전에는 빈 출력으로 돌려 '출력 없음' 이 됐다).
 */
export async function runGuestScript(c, vmMoref, creds, scriptText, { isWindows = false, dlHosts = [], timeoutMs = 30_000, files = [], outMax = 2000, pollMs = 1000, blockedAsResult = false, managers = null, workDir = null } = {}) {
  const blocked = (r) => {
    if (blockedAsResult) return r;
    const e = new Error('게스트 출력 폴더 자리를 다른 계정이 먼저 차지했거나 확인하지 못해 스크립트 출력을 읽지 않았습니다(게스트 임시 폴더 확인)');
    e.outputBlocked = true; e.guestDiag = true; e.exitCode = r.exitCode; if (r.outDirFallback) e.outDirFallback = true;
    throw e;
  };
  const cap = Math.min(256_000, Math.max(256, Number.isFinite(Number(outMax)) ? Math.floor(Number(outMax)) : 2000));
  const { processManager, fileManager } = validManagers(managers) ? managers : await guestManagers(c);
  if (workDir != null && !(isWindows ? /^[A-Za-z]:\\[A-Za-z0-9 _\\.-]{0,120}$/ : /^\/[A-Za-z0-9._/-]{0,120}$/).test(String(workDir))) throw new Error('게스트 작업 폴더 형식이 아닙니다');
  const wdXml = workDir != null ? `<workingDirectory>${esc(workDir)}</workingDirectory>` : '';
  const auth = authXml(creds);
  const vmRef = `<vm type="VirtualMachine">${vmMoref}</vm>`;
  const ts = tmpId();
  const scriptPath = isWindows ? `C:\\Windows\\Temp\\portal-acct-${ts}.bat` : `/tmp/portal-acct-${ts}.sh`;
  // v3.78(점검 R2): 출력 · 오류 이름은 스크립트 이름과 **무관한 새 무작위 값**(예전에는 같은 ts 라 스크립트 이름에서 알아내 심은 파일을 결과로 읽었다).
  // 2회차 R2-H1: 이름은 시작 뒤 명령줄로 보여 비밀이 아니다 — Linux 는 배타적으로 만든 전용 폴더(0700) 안에 둔다(linuxRunLine 머리말).
  // Windows 는 이름만 무작위다(cmd 줄에 선점 방지 없음 — 실기 검증 불가로 손대지 않음).
  const ots = crypto.randomBytes(12).toString('hex');
  const outDir = isWindows ? null : guestOutDir('portal-out');
  const outFile = isWindows ? `C:\\Windows\\Temp\\portal-out-${ots}.out` : outPathsOf(outDir).out;
  const errFile = isWindows ? `C:\\Windows\\Temp\\portal-out-${ots}.err` : outPathsOf(outDir).err;
  // v2.591: 업로드 요청이 게스트 계정 거부면 그 표시를 오류에 싣는다(호출부가 VM 단위 정지·회로 차단기를 건다).
  // 10회차: fault 타입(세션 끊김 · 권한) · 전송 단계 실패(L2)도 싣는다 — 호출처가 문구가 아니라 표지로 가른다
  const upErr = (msg, w) => { const e = new Error(msg); if (w?.authFailed) { e.authFailed = true; e.guestAuth = true; } if (w?.fault) e.fault = w.fault; if (w?.transfer) e.xferFailed = true; return e; };
  /*
   * v2.599(감사 SEC2599-03 — 재현): 삭제가 **정상 경로 끝에만** 있어, 스크립트 업로드 실패·StartProgramInGuest 예외·pid 없음에서
   *   이미 올린 파일(addGuestUser 의 **평문 비밀번호 파일**·net user 명령이 담긴 .bat)이 게스트 임시 폴더에 남았다.
   *   이제 올리려 한 경로를 전부 기억해 finally 에서 지운다(없는 파일 삭제는 게스트가 거절할 뿐 — cleanupGuest 가 삼킨다).
   *   업로드 도중 실패한 경로도 넣는다 — 전송이 중간에 끊기면 부분 파일이 남을 수 있다.
   *   ⚠ **게스트 계정 거부로 실패했으면 지우지 않는다** — 삭제도 같은 계정의 게스트 로그온이라 거부가 그만큼 더 쌓이고
   *     (v2.591 회로 차단기가 세는 '시도'가 두 배가 된다 — 계정 잠금), 거부된 계정으로는 어차피 지울 수 없다.
   */
  const cleanup = [];
  let authRejected = false;
  let ownDir = false;   // Linux 출력 폴더를 우리가 만든 것이 확인됐나(그때만 통째로 지운다 — 113 · 모름이면 남의 것일 수 있다)
  // 11회차 K1: 게스트 계정을 싣는 호출 하나가 통했나(올리기 요청이 URL 을 돌려줌 — 그 뒤 전송만 실패해도) — 그 뒤의 거부 아닌 오류에 logonAccepted 를 붙인다
  let accepted = false;
  const wrote = (w) => { if (w?.ok || w?.transfer === true) accepted = true; return w; };
  try {
    for (const f of files) { cleanup.push(f.path); const w = wrote(await writeGuestFile(c, fileManager, vmRef, auth, f.path, f.content, { posixPerm: f.perm ?? 0o600, isWindows, preferHosts: dlHosts })); if (!w.ok) throw upErr(`파일 업로드 실패(${f.path}): ${w.error}`, w); }
    cleanup.push(scriptPath);
    const ws = wrote(await writeGuestFile(c, fileManager, vmRef, auth, scriptPath, scriptText, { posixPerm: 0o600, isWindows, preferHosts: dlHosts }));
    if (!ws.ok) throw upErr(`스크립트 업로드 실패: ${ws.error}`, ws);
    // 후속 F-A: Linux 출력 폴더를 시작 **전에** 만든다 — 이 순간까지 이름은 포탈이 방금 고른 무작위 값이라 어디에도 보이지 않는다.
    //  ① 게스트 계정 거부 → 업로드와 같은 표시(호출부의 정지 · 차단기가 그대로 돈다) ② 이미 있음(FileAlreadyExists) → 스크립트를 돌리지 않고 outputBlocked
    //  ③ 그 밖(도구가 호출을 모름 · 알 수 없는 오류) → 실행 줄 mkdir 로 내려간다(outDirFallback · 로그 한 번 — 그 길의 소유 판정은 끝 코드 · 실행 중)
    let made = false; let fallback = false;
    if (!isWindows) {
      try { await makeGuestDir(c, fileManager, vmRef, auth, outDir); made = true; ownDir = true; }
      catch (e) {
        if (isGuestLoginFault(e)) throw upErr(`출력 폴더 만들기 실패: ${cleanGuestError(e.message)}`, { authFailed: true });
        if (isVcSessionLost(e)) throw e;   // 10회차 D4: 세션이 끊겼다 — 내려간 길로 가지 않는다(다음 호출도 같은 이유로 실패한다)
        if (/FileAlreadyExists/.test(`${e?.fault || ''} ${e?.message || ''}`)) return blocked({ ok: false, exitCode: null, ended: false, stdout: '', stdoutTruncated: false, stderr: '', outputBlocked: true });
        fallback = true;
        if (!warnedMkdirFallback) { warnedMkdirFallback = true; console.warn(`[gpu-guest] MakeDirectoryInGuest 가 되지 않아 실행 줄의 mkdir 로 내려갑니다(한 번만 알림): ${cleanGuestError(e?.message || e)}`); }
      }
    }
    const fb = fallback ? { outDirFallback: true } : {};
    const prog = isWindows
      // v3.78(점검 F1 · 실기 미검증): Microsoft Learn 'cmd' 문서 Remarks — /c 뒤 따옴표가 그대로 남는 것은 '/s 없음 · 따옴표 정확히 한 쌍 ·
      // 그 안에 특수 문자 없음 · 공백 있음 · 실행 파일 이름' 을 모두 만족할 때뿐이고, 아니면 첫 글자가 따옴표일 때 그것과 **마지막** 따옴표를 뗀다.
      // 예전 줄 /c "S" 1>"O" 2>"E" 는 따옴표가 세 쌍이라 'S" 1>"O" 2>"E' 가 되어 리다이렉트가 따옴표 안으로 들어간다(추정).
      // /s 는 첫 · 마지막 따옴표만 떼고 나머지를 그대로 둔다 → 안쪽 "S" 1>"O" 2>"E" 가 정확히 남는다(두 해석 모두에서 같은 꼴).
      ? { path: 'C:\\Windows\\System32\\cmd.exe', args: `/s /c ""${scriptPath}" 1>"${outFile}" 2>"${errFile}""` }
      // v3.78(5축 점검 2-4): umask 077 — 출력 폴더 · 파일을 0700/0600 으로(vmtoolsd 의 umask 022 면 돌아가는 동안 다른 사용자가 읽는다).
      // 2회차 R2-H1: 출력은 배타적으로 만든 전용 폴더 안에 — 못 만들면 스크립트를 돌리지 않고 OUT_BLOCKED_EXIT(linuxRunLine 머리말 · 옛 set -C 줄은 FIFO 를 막지 못했다)
      : { path: '/bin/sh', args: `-c "${linuxRunLine({ dir: outDir, cmd: `sh ${scriptPath}`, made })}"` };
    if (isWindows) cleanup.push(outFile, errFile);   // 시작 요청 이후 — 셸이 리다이렉트로 만들었을 수 있다(Linux 는 폴더째 — 아래 ownDir)
    const startXml = await c.callRaw(`<StartProgramInGuest xmlns="urn:vim25"><_this type="GuestProcessManager">${processManager}</_this>${vmRef}${auth}` +
      `<spec xsi:type="GuestProgramSpec"><programPath>${esc(prog.path)}</programPath><arguments>${esc(prog.args)}</arguments>${wdXml}</spec></StartProgramInGuest>`)
      .catch((e) => { throw tagGuestAuth(e, e); });
    const pid = /<returnval>(\d+)<\/returnval>/.exec(startXml)?.[1];
    if (!pid) { const fault = /<faultstring>([^<]*)<\/faultstring>/.exec(startXml)?.[1] || startXml.slice(0, 160); throw new Error(`StartProgramInGuest 실패: ${cleanGuestError(fault)}`); }
    const deadline = Date.now() + timeoutMs; let exitCode = null, ended = false, sawRunning = false;
    // pollMs — 상태를 묻는 간격(기본 1초 · 시험이 줄인다 — 후속 F-E). 50ms 아래로는 내리지 않는다(게스트 작업 호출 폭주 방지)
    const poll = Math.max(50, Number(pollMs) || 1000);
    while (Date.now() < deadline) {
      await sleep(poll);
      // R3-1: 전송 · 일시 오류는 예전처럼 넘기고 다시 묻는다. 계정 거부는 그 자리에서 멈춘다(던짐 → authRejected — 받기 · 정리도 보내지 않는다)
      const listXml = await c.callRaw(`<ListProcessesInGuest xmlns="urn:vim25"><_this type="GuestProcessManager">${processManager}</_this>${vmRef}${auth}<pids>${pid}</pids></ListProcessesInGuest>`)
        .catch((e) => { if (isGuestLoginFault(e)) throw guestAuthError('ListProcessesInGuest 게스트 계정 거부', e); if (isVcSessionLost(e)) throw e; return ''; });
      const ps = procState(listXml, pid);
      if (ps.running) sawRunning = true;
      if (ps.ended) { ended = true; exitCode = ps.exitCode; break; }
    }
    if (!isWindows) {
      // 113 — 출력 자리가 남의 것이었다(내려간 길: 그 이름을 먼저 차지함 · 만든 길: 확인 실패). 읽지 않는다.
      // 만든 길이면 폴더는 호출 성공으로 우리 것이 확정이라 지운다(ownDir 그대로) · 내려간 길이면 남의 것이라 지우지 않는다.
      if (ended && exitCode === OUT_BLOCKED_EXIT) { if (!made) ownDir = false; return blocked({ ok: false, exitCode, ended, stdout: '', stdoutTruncated: false, stderr: '', outputBlocked: true, ...fb }); }
      // 내려간 길 — 끝 코드도 모르고 돌고 있는 것도 못 봤으면 폴더가 우리 것인지 모른다: 읽되(예전과 같다) 지우지 않는다(procState 머리말)
      if (!made) ownDir = ended ? exitCode != null : sawRunning;
    }
    const dl = Math.min(timeoutMs, 8000);
    const out = await readGuestFile(c, fileManager, vmRef, auth, outFile, dl, dlHosts, vmMoref);
    if (out.authFailed) throw guestAuthError('결과 받기(InitiateFileTransferFromGuest) 게스트 계정 거부', out.error);   // R3-1
    if (out.fault === 'NotAuthenticated') throw Object.assign(new Error(`결과 받기: ${out.error}`), { fault: 'NotAuthenticated', vcSessionLost: true });   // 10회차 D4
    const err = await readGuestFile(c, fileManager, vmRef, auth, errFile, dl, dlHosts, `${vmMoref}.err`);
    if (err.authFailed) throw guestAuthError('오류 받기(InitiateFileTransferFromGuest) 게스트 계정 거부', err.error);
    const rawOut = (out.text || '').trim();
    // 11회차 R11-L7: empty — 게스트가 크기 0 이라고 알린 파일의 받기 실패(빈 출력 — 호출처는 오류 출력과 함께 분류에 맡긴다)
    const readFailed = out.error && !rawOut ? { transfer: out.transfer === true, error: String(out.error).slice(0, 300), ...(out.empty === true ? { empty: true } : {}) } : null;
    return { ok: exitCode === 0 || (exitCode == null && ended), exitCode, ended, stdout: rawOut.slice(0, cap), stdoutTruncated: rawOut.length > cap, stderr: (err.text || '').trim().slice(0, 2000), ...fb, ...(readFailed ? { readFailed } : {}) };
  } catch (e) {
    if (e?.guestAuth || e?.authFailed) authRejected = true;
    else if (accepted && e && typeof e === 'object') e.logonAccepted = true;   // 11회차 K1(guestLogonAccepted)
    throw e;
  } finally {
    if (!authRejected) cleanupGuest(c, [...cleanup.map((p) => delFileXml(fileManager, vmRef, auth, p)), ownDir ? delDirXml(fileManager, vmRef, auth, outDir) : null]);
  }
}

const USERRE = /^[a-z_][a-z0-9_-]{0,31}$/; // 안전한 사용자명만(셸 주입 방지)
/** Windows 의 net.exe — 절대 경로(12회차 R12-L2 · 위 nvsmiWinArgs 머리말). */
export const WIN_NET = '"%SystemRoot%\\System32\\net.exe"';
/** addGuestUser 의 Windows 배치 — 계정 · 암호 검사는 호출처(addGuestUser)가 한다(따옴표 · % · 개행 거부 — 그 처리는 그대로 · 12회차는 실행 파일 경로만 바꿈). */
export function winAddUserScript(u, p) {
  return `@echo off\r\n${WIN_NET} user "${u}" "${p}" /add\r\n${WIN_NET} localgroup Administrators "${u}" /add\r\n${WIN_NET} user "${u}"\r\n`;
}

/** 게스트 OS에 사용자 계정 추가(+sudo). root 게스트 자격증명 필요. */
export async function addGuestUser(c, vmMoref, creds, { username, password, sudo = true, nopasswd = false, isWindows = false, dlHosts = [], timeoutMs = 30_000 } = {}) {
  const u = String(username || '');
  if (!isWindows && !USERRE.test(u)) throw new Error('사용자명 형식 오류(영소문자/숫자/_/-, 첫 글자 영문 또는 _, 32자 이내).');
  if (isWindows && !/^[A-Za-z0-9._-]{1,20}$/.test(u)) throw new Error('Windows 사용자명 형식 오류.');
  if (!password) throw new Error('비밀번호가 필요합니다.');
  // 개행이 섞이면 chpasswd 입력 파일이 여러 줄이 되어 요청과 다른 비밀번호가 설정된다(조용한 변조 금지 — 거부).
  if (!isWindows && /[\r\n]/.test(String(password))) throw new Error('비밀번호에 줄바꿈 문자는 사용할 수 없습니다(그 외 특수문자는 모두 지원).');
  const ts = tmpId(); // 비밀번호 임시파일(portal-pw-*) 경로 예측 차단(감사 M9)
  if (isWindows) {
    const p = String(password);
    // 비밀번호를 조용히 변조(따옴표 제거)하면 요청과 다른 계정이 생겨 잠금된다. 배치에 안전하게
    // 넣을 수 없는 문자(따옴표/퍼센트 변수확장/개행)는 재작성하지 않고 거부한다.
    if (/["%\r\n]/.test(p)) throw new Error('Windows 비밀번호에 사용할 수 없는 문자가 있습니다("(따옴표), %(퍼센트), 개행 제외).');
    return runGuestScript(c, vmMoref, creds, winAddUserScript(u, p), { isWindows: true, dlHosts, timeoutMs });
  }
  const pwPath = `/tmp/portal-pw-${ts}`;
  const lines = [
    '#!/bin/sh', 'set -e',
    `if id "${u}" >/dev/null 2>&1; then echo "user-exists"; else useradd -m -s /bin/bash "${u}"; echo "user-created"; fi`,
    `chpasswd < "${pwPath}"; rm -f "${pwPath}"; echo "password-set"`,
  ];
  if (sudo) lines.push(`if getent group wheel >/dev/null 2>&1; then usermod -aG wheel "${u}"; else usermod -aG sudo "${u}"; fi; echo "sudo-group-added"`);
  if (sudo && nopasswd) lines.push(`printf '%s ALL=(ALL) NOPASSWD:ALL\\n' "${u}" > /etc/sudoers.d/${u}; chmod 440 /etc/sudoers.d/${u}; (visudo -cf /etc/sudoers.d/${u} || rm -f /etc/sudoers.d/${u}); echo "nopasswd-set"`);
  lines.push(`id "${u}"`);
  // 비밀번호는 스크립트가 아니라 별도 파일(0600)로만 전달 → 셸/프로세스 인자 노출 없음.
  return runGuestScript(c, vmMoref, creds, lines.join('\n') + '\n', { isWindows: false, dlHosts, timeoutMs, files: [{ path: pwPath, content: `${u}:${password}\n`, perm: 0o600 }] });
}

/*
 * v3.92 — 관리자 비밀번호 일괄 변경(pwrotate/chGuest.js)이 쓰는 저수준 조각. runGuestScript 를 그대로 쓸 수 없는 이유:
 *   스크립트가 **로그인 계정 자신의 비밀번호**를 바꾸면, 그 뒤의 진행 확인 · 출력 회수 · 파일 삭제가 옛 계정으로 나가 전부 거부된다
 *   (게스트 작업은 호출마다 계정 · 비밀번호로 인증한다). 그래서 시작 · 진행 확인 · 회수 · 삭제를 나눠, 호출부가 단계마다 어느 값으로
 *   인증할지 고르게 한다. 게스트 계정 거부는 전부 `guestAuth` 표지가 붙은 오류다(isGuestLoginFault).
 */
/* 인증만 확인하는 것은 위 validateGuestCreds(4회차 R3-B) 하나를 쓴다 — 사본을 두지 않는다. */
/**
 * 파일(들)과 스크립트를 올리고 시작만 한다. 반환 { pid, scriptPath, outFile, errFile, uploaded[], outDir, made } — 회수 · 삭제는 호출부가 한다.
 * v3.94: Linux 출력은 /tmp 에 직접 두지 않고 v3.78 의 **전용 폴더 규약**을 따른다(`guestOutDir` · MakeDirectoryInGuest 로 먼저 만들고 실행 줄은 확인만 —
 *   `linuxRunLine`. 못 만들면 실행 줄의 mkdir 로 내려간다). 출력 이름은 시작 뒤 명령줄로 보이므로, 예전의 `/tmp/portal-pwr-<ts>.out` 은 다른 계정이 그 자리에
 *   FIFO · 링크를 먼저 놓아 점검 출력을 읽거나 위조할 수 있었다. 끝 코드가 OUT_BLOCKED_EXIT 이면 스크립트는 돌지 않았다(호출부가 출력을 읽지 않는다).
 *   올리는 파일(스크립트 · 0600 값 파일)은 시작 전까지 이름이 어디에도 보이지 않는 무작위 이름 · 0600 그대로 /tmp 에 둔다(sticky — 남이 바꿔치지 못한다). Windows 는 그대로.
 *   시작 요청을 보내기 **전에** 실패한 것은 전부 `notStarted`(호출부가 '보내지 않음' 으로 다룬다) — 바깥 시한(c.signal)이 이미 지났으면 시작을 보내지 않는다.
 * @param {{isWindows?:boolean, dlHosts?:string[], files?:object[], managers?:object|null}} [o] managers — 미리 얻은 관리자 참조(guestManagerRefs · 꼴이 맞을 때만)
 */
export async function startGuestScript(c, vmMoref, creds, scriptText, { isWindows = false, dlHosts = [], files = [], managers = null } = {}) {
  const { processManager, fileManager } = validManagers(managers) ? managers : await guestManagers(c).catch((e) => { throw Object.assign(e, { notStarted: true }); });
  const auth = authXml(creds);
  const vmRef = `<vm type="VirtualMachine">${vmMoref}</vm>`;
  const ts = tmpId();
  const dir = isWindows ? 'C:\\Windows\\Temp\\' : '/tmp/';
  const scriptPath = `${dir}portal-pwr-${ts}${isWindows ? '.bat' : '.sh'}`;
  const outDir = isWindows ? null : guestOutDir('portal-pwr');
  const outFile = isWindows ? `${dir}portal-pwr-${ts}.out` : outPathsOf(outDir).out;
  const errFile = isWindows ? `${dir}portal-pwr-${ts}.err` : outPathsOf(outDir).err;
  const uploaded = [];
  let made = false;
  const fail = (msg, w) => { const e = new Error(msg); if (w?.authFailed) { e.authFailed = true; e.guestAuth = true; } e.uploaded = uploaded; e.outDir = made ? outDir : null; return e; };
  const cutNow = () => c?.signal?.aborted === true;
  const put = (path, content, perm = 0o600) => writeGuestFile(c, fileManager, vmRef, auth, path, content, { posixPerm: perm, isWindows, preferHosts: dlHosts, onPut: () => uploaded.push(path) });   // 보내기 시작한 것만 적는다
  for (const f of files) { const w = await put(f.path, f.content, f.perm); if (!w.ok) throw Object.assign(fail(`파일 업로드 실패: ${w.error}`, w), { notStarted: true }); }
  const ws = await put(scriptPath, scriptText);
  if (!ws.ok) throw Object.assign(fail(`스크립트 업로드 실패: ${ws.error}`, ws), { notStarted: true });   // notStarted: 프로그램을 시작하기 전(호출부가 '보내지 않음' 으로 다룬다)
  if (!isWindows) {
    try { await makeGuestDir(c, fileManager, vmRef, auth, outDir); made = true; }
    catch (e) {
      if (isGuestLoginFault(e)) throw Object.assign(fail(`출력 폴더 만들기 실패: ${cleanGuestError(e.message)}`, { authFailed: true }), { notStarted: true });
      if (isVcSessionLost(e) || cutNow()) throw Object.assign(fail(`출력 폴더 만들기 실패: ${cleanGuestError(e?.message || e)}`), { notStarted: true });
      if (/FileAlreadyExists/.test(`${e?.fault || ''} ${e?.message || ''}`)) throw Object.assign(fail('게스트 출력 폴더 자리를 다른 계정이 먼저 차지했습니다'), { notStarted: true, outputBlocked: true });
      // 그 밖(도구가 호출을 모름 · 알 수 없는 오류) — 실행 줄의 mkdir 로 내려간다(runGuestScript 와 같은 길)
    }
  }
  if (cutNow()) throw Object.assign(fail('시한이 지나 시작하지 않았습니다'), { notStarted: true });
  const prog = isWindows
    ? { path: 'C:\\Windows\\System32\\cmd.exe', args: `/c "${scriptPath}" 1>"${outFile}" 2>"${errFile}"` }
    : { path: '/bin/sh', args: `-c "${linuxRunLine({ dir: outDir, cmd: `sh ${scriptPath}`, made })}"` };
  if (isWindows) uploaded.push(outFile, errFile);   // Linux 출력은 폴더째 지운다(outDir — 우리 것이 확인됐을 때만 · 호출부)
  const startXml = await c.callRaw(`<StartProgramInGuest xmlns="urn:vim25"><_this type="GuestProcessManager">${processManager}</_this>${vmRef}${auth}` +
    `<spec xsi:type="GuestProgramSpec"><programPath>${esc(prog.path)}</programPath><arguments>${esc(prog.args)}</arguments></spec></StartProgramInGuest>`)
    .catch((e) => { const t = tagGuestAuth(e, e); t.uploaded = uploaded; t.outDir = made ? outDir : null; throw t; });
  const pid = /<returnval>(\d+)<\/returnval>/.exec(startXml)?.[1];
  if (!pid) throw fail(`StartProgramInGuest 실패: ${cleanGuestError(/<faultstring>([^<]*)<\/faultstring>/.exec(startXml)?.[1] || startXml.slice(0, 160))}`);
  return { pid, scriptPath, outFile, errFile, uploaded, outDir, made };
}
/** 시작한 프로세스가 끝났는가. { ended, exitCode } — 게스트 계정 거부는 guestAuth 오류(호출부가 '비밀번호가 바뀌었다' 는 신호로 쓴다). */
export async function guestProcessState(c, vmMoref, creds, pid, { managers = null } = {}) {
  const { processManager } = validManagers(managers) ? managers : await guestManagers(c);
  const xml = await c.callRaw(`<ListProcessesInGuest xmlns="urn:vim25"><_this type="GuestProcessManager">${processManager}</_this><vm type="VirtualMachine">${vmMoref}</vm>${authXml(creds)}<pids>${Number(pid)}</pids></ListProcessesInGuest>`)
    .catch((e) => { throw tagGuestAuth(e, e); });
  if (!/<endTime>/.test(xml)) return { ended: false, exitCode: null };
  const ec = /<exitCode>(-?\d+)<\/exitCode>/.exec(xml);
  return { ended: true, exitCode: ec ? Number(ec[1]) : null };
}
/** 게스트 파일 하나를 글로 읽는다. { text, error }. */
export async function readGuestText(c, vmMoref, creds, guestPath, { dlHosts = [], timeoutMs = 8000, managers = null } = {}) {
  const { fileManager } = validManagers(managers) ? managers : await guestManagers(c);
  return readGuestFile(c, fileManager, `<vm type="VirtualMachine">${vmMoref}</vm>`, authXml(creds), guestPath, timeoutMs, dlHosts, `${vmMoref}.pwr`);
}
/**
 * 게스트 파일들을 지운다(실패는 삼킨다 — 없는 파일 · 이미 지운 파일). dirs — 우리 것이 확인된 출력 폴더(guestOutDir 꼴만 · 안의 파일째).
 * managers 를 주면 관리자 조회를 하지 않는다 — 바깥 시한이 지난 뒤에도 정리가 나간다(조회는 바깥 신호에 끊기지만 지우기 호출은 ignoreExternal 이다).
 */
export async function deleteGuestFiles(c, vmMoref, creds, paths = [], { dirs = [], managers = null } = {}) {
  const { fileManager } = validManagers(managers) ? managers : await guestManagers(c);
  const vmRef = `<vm type="VirtualMachine">${vmMoref}</vm>`; const auth = authXml(creds);
  // 정리는 공용 cleanupGuest 로(차례로 · 계정 거부면 나머지를 보내지 않는다 · 세션이 로그아웃 전에 끝낸다 — 3회차 R3-1 · 4회차 R3-A)
  await cleanupGuest(c, [...paths.map((p) => delFileXml(fileManager, vmRef, auth, p)), ...dirs.filter((d) => OUT_DIR_RE.test(String(d))).map((d) => delDirXml(fileManager, vmRef, auth, d))]);
}

export { VimSoapClient };

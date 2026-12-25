/**
 * 14회차(반증 R14-M3 · 사용자 결정 '두 길도 장부에'): 관리자가 누르는 게스트 로그온 두 길 — GPU **게스트 테스트**(`POST /admin/gpu-guest/test`)와
 * **게스트 계정 추가**(`POST /admin/guest/add-user`) — 가 포탈 전체 계정 장부(ossec/acctGate.js)에 붙는 공용 손잡이 · 대상 준비 · 건너뜀 글.
 *
 * 예전에는 두 길이 장부 밖이라 장부가 계정을 끊은 뒤(식힘 안)에도 VM 마다 로그온했고(재현: 한 번 누름에 12대 → 실패 로그온 36 + 12) 거부를 장부에 세지도 않았다.
 * 이제 심층 검색 게스트 탐침(search/deepSearch.js)과 같은 꼴이다:
 *   · 누름 한 번이 수동 실행 하나(`createAcctRun({ manual: true })` — 끝나면 close) · 끊긴 계정은 식힘(30분) 안 0 · 그 뒤 누를 때마다 1(거부면 바로 다시 끊김).
 *   · 대상 준비 공용: vSphere 시스템 VM(vCLS)은 빼고 · Windows VM 에 Linux 공용 계정을 쓰지 않는다(`guestCredsOf` — 16회차: 손으로 넣은 계정이 그 계정과 같아도 · `typedCredsFor`) ·
 *     손으로 넣은 계정은 `|input` 자리(설정 계정의 기록을 덮지 않음).
 *   · 16회차: 게스트 테스트의 SSH 로그인은 그 VM 이 보고한 IP 에서 비밀번호를 보내 받아들여졌을 때만 그 VM 의 계정 근거(`sshLogonCounts`).
 *   · 건너뛴 VM 은 응답에 사유와 함께(조용히 빼지 않는다).
 *   · VM 단위 정지 기록(`vm|<vCenter>|<VM>` — 주기 도구가 읽는다)은 **그 VM 의 주기 도구가 쓰는 계정(설정 계정)일 때만** 쓰고 지운다.
 * 장부를 쓰는 도구는 이로써 일곱이다: OS 보안 점검 실행기 · OS 판별 · 게스트 조사 · 심층 검색 · GPU 게스트 수집 · 게스트 테스트 · 게스트 계정 추가.
 */
import { loadVcenterConfig } from '../config.js';
import { VimSoapClient, validateGuestCreds } from '../gpu/guestops.js';
import { gpuAuthGuard, guestAccountStopDev } from '../gpu/sshCollect.js';
import { gpuStoredCredsOf } from '../gpu/poller.js';   // 19회차(반증 R18-M2 ①): 확인 후보의 '지금 저장 계정'(두 수동 길의 설정 계정은 GPU 게스트 설정 — 같은 함수)
import { vcAuthGuard, isVcAuthError } from '../vcenter/restClient.js';
import { directCollectSkipReason } from '../vcenter/collectTarget.js';
import { createAcctRun, planAccounts, makeVcRelogin, guestCredsOf, shuffleTargets, acctKeyOf, ACCT_THRESHOLD, COOL_MIN, VC_REPEAT_MAX } from '../ossec/acctGate.js';

/** 계정 판정의 시계(식힘 30분) — 시험이 '30분 뒤' 를 만든다. */
let acctClock = () => Date.now();
/** 시험 전용. */
export function _setManualAcctClockForTest(fn = null) { acctClock = typeof fn === 'function' ? fn : () => Date.now(); }
/** 대상 차례를 섞는 난수(acctGate shuffleTargets — 다른 도구와 같은 대상 준비) — 시험이 차례를 고정한다. */
let targetRandom = Math.random;
/** 시험 전용. */
export function _setManualTargetRandomForTest(fn = null) { targetRandom = typeof fn === 'function' ? fn : Math.random; }
/** 대상 차례 섞기(다른 도구와 같은 대상 준비 — 끊김 전에 시도하는 VM 이 늘 같은 VM 이 되지 않게). */
export const shuffleManual = (list) => shuffleTargets(list, targetRandom);

/**
 * vCenter 하나를 도는 수동 실행 하나(장부 손잡이). session — 이미 로그인한 vCenter 세션 · managers — 그 vCenter 의 게스트 작업 관리자 참조(없으면 null) ·
 * targets — [{ creds }](계정 전체 끊김을 남길 vCenter 계획 — D5). 실행이 끝나면 반드시 `close()`(finally).
 * @param {{ vcId: string, session: object, managers?: object|null, concurrency?: number, targets?: {creds: object}[] }} o
 */
export function createManualAcctRun({ vcId, session, managers = null, concurrency = 1, targets = [] }) {
  const out = { cut: [], vcStopped: [] };
  let regIds = [];
  try { regIds = (loadVcenterConfig().vcenters || []).map((v) => v?.id).filter((x) => typeof x === 'string'); } catch { regIds = []; }
  const run = createAcctRun({
    concurrency, guard: gpuAuthGuard, stopDev: guestAccountStopDev, manual: true, now: () => acctClock(),
    validate: (sc, moref, creds, o) => validateGuestCreds(sc, moref, creds, o),
    sessionOf: (id) => (id === vcId ? session : null), managersOf: (id) => (id === vcId ? managers : null),
    relogin: makeVcRelogin({ loadVcenterConfig, newClient: (vc) => new VimSoapClient(vc), vcAuthGuard, isVcAuthError, skipReason: directCollectSkipReason, managersOf: (id) => (id === vcId ? managers : null) }),
    planned: planAccounts(targets.filter((t) => t?.creds).map((t) => ({ vcenterId: vcId, creds: t.creds })), (t) => t.creds),
    regIds,
    credsOf: gpuStoredCredsOf,   // 19회차(R18-M2 ①): 저장 계정이 장부 밖에서 바뀐 VM 은 확인 후보에서 뺀다(게스트 테스트 · 계정 추가)
    hooks: {
      onCut: (kind, id, k, o = {}) => { if (o.own !== false && id === vcId) out.cut.push({ vcenterId: id, kind }); },
      onVcStop: (id, k, o = {}) => { if (o.own !== false && id === vcId) out.vcStopped.push(id); },
    },
  });
  return { run, out };
}

/**
 * 이 VM 에 쓸 계정의 출처 · 설정 계정 여부.
 *   cfg — 그 VM 의 주기 도구가 쓰는 계정(`guestCredsOf(resolveVmCreds(...))` — 없으면 null) · creds — 이번에 쓸 계정(출처가 붙어 있으면 그대로).
 * 돌려주는 creds 의 source: cfg 와 같은 계정(이름 · 비밀번호)이면 cfg 그대로 · 설정에서 온 다른 계정(공용 계정을 고른 경우)이면 그 출처 · 손으로 넣은 계정이면 'input'.
 * isCfg — VM 단위 정지 기록을 쓰고 지워도 되나(그 VM 의 주기 도구가 쓰는 바로 그 계정일 때만 — 손으로 넣은 다른 계정이 설정 계정의 기록을 덮지 않게).
 */
export function cfgOrInput(cfg, creds, { typed = false } = {}) {
  if (!creds?.username) return { creds: null, isCfg: false };
  const same = !!cfg?.username && cfg.username === creds.username && String(cfg.password ?? '') === String(creds.password ?? '');
  if (same) return { creds: cfg, isCfg: true };
  return { creds: typed || !creds.source ? { username: creds.username, password: String(creds.password ?? ''), source: 'input' } : creds, isCfg: false };
}

/**
 * 16회차(반증 R15-L2 = R14-L5): **손으로 넣은 계정**을 그 VM 에 쓸지 — 세 수동 길(게스트 테스트 · 게스트 계정 추가 · 심층 검색 게스트 탐침) 공용.
 *   예전에는 손으로 넣은 계정이면 OS 를 보지 않았다 — 그 계정이 이 vCenter 의 **Linux 공용 계정과 같은 계정**(장부 키 — 표기 무관 · 같은 비밀번호)이면
 *   Windows VM 에 그 계정으로 로그온했고, 계정 키는 출처를 보지 않아 그 거부가 공용 계정 장부에 쌓였다(재현: Windows 8 + Linux 6 · 계정 추가 한 번에 거부 3 →
 *   그 vCenter 의 주기 도구가 맞는 계정의 Linux VM 6대를 30분 건너뜀). 이제 설정 계정 규칙(guestCredsOf — Windows VM 에 Linux 공용 계정을 쓰지 않는다)을 그대로 적용한다.
 *   그 VM 의 주기 도구가 쓰는 계정(cfg — 예: Windows 공용 계정 · VM 별 계정)과 같은 계정이면 막지 않는다(같은 AD 계정을 두 공용 칸에 넣은 경우).
 *   ⚠ 반대 방향(Linux VM 에 Windows 공용 계정)은 막지 않는다 — AD 계정은 Linux(SSSD)에서도 통할 수 있어 틀린 막음이 된다(Linux root 는 Windows 에 없다 — 이쪽만 늘 거부).
 * @param {object|null} cfg 그 VM 의 주기 도구가 쓰는 계정(guestCredsOf(resolveVmCreds(...)) — 없으면 null)
 * @param {{username: string, password?: string}} typed 손으로 넣은 계정
 * @param {{isWindows?: boolean, vcShared?: object|null}} o vcShared — 그 vCenter 의 GPU 게스트 설정(공용 계정 칸 username · password)
 * @returns {{ creds: object|null, isCfg: boolean, why: string }}
 */
export function typedCredsFor(cfg, typed, { isWindows = false, vcShared = null } = {}) {
  const r = cfgOrInput(cfg, typed, { typed: true });
  if (!r.creds || r.isCfg || !isWindows || !vcShared?.username) return { ...r, why: '' };
  const k = acctKeyOf(r.creds);
  const linuxShared = acctKeyOf({ username: vcShared.username, password: vcShared.password || '' });
  if (k !== linuxShared || (cfg?.username && acctKeyOf(cfg) === k)) return { ...r, why: '' };
  return { creds: null, isCfg: false, why: TYPED_LINUX_ON_WINDOWS };
}
/** 손으로 넣은 계정이 Linux 공용 계정과 같아 Windows VM 에 쓰지 않은 사유(세 수동 길 같은 글). */
export const TYPED_LINUX_ON_WINDOWS = '입력한 계정이 이 vCenter 의 Linux 공용 계정과 같아 Windows VM 에는 쓰지 않았습니다(Windows VM 에 Linux 공용 계정을 쓰지 않습니다 — Windows 계정을 입력하거나, 같은 계정이 Windows 에서도 통하면 Windows 공용 계정 칸에 넣으세요)';

/**
 * 16회차(반증 R15-L1 · R15-L5 ⓐ): 게스트 테스트의 SSH 로그인을 **그 VM 의 계정 근거**(장부의 통함 · VM 단위 기록 · SSH 폴백 기록을 푸는 근거)로 쓸 수 있나.
 *   · 접속한 IP 가 그 VM 이 보고한 IP 일 때만(pinOk) — 손으로 넣은 비밀번호의 테스트는 저장 자격증명 보호(핀 검사)를 지나지 않아 아무 IP 로나 접속할 수 있다.
 *     예전에는 그 IP 가 다른 서버여도 로그인이 그 VM 의 통함이 되어 굳은 끊김 · 그 vCenter 의 계정 기록 · 그 VM 의 vm| 기록을 지웠다(재현 §Q3).
 *   · 비밀번호를 실제로 보낸 로그인일 때만 — 결과의 pwSent 가 **false 로 실려 오면**(none 방식을 받아 준 서버 — 비밀번호 확인 없이 로그인) 근거가 아니다.
 *     pwSent 가 없으면(그 칸을 싣지 않는 판) 예전처럼 로그인을 근거로 본다.
 * 근거가 아닌 로그인은 응답 행에 그대로 보이되(로그인 ✓ — 그 서버에 붙은 것은 사실) 장부 · 기록에는 쓰지 않는다. 그 IP 에서의 SSH 거부는 실제 실패 로그온이라
 * 장부의 거부로는 센다(잠금 쪽으로 보수적) — VM 단위 기록(vm| · ssh|)에는 쓰지 않는다(그 VM 의 거부가 아니다).
 * @param {{login?: boolean, pwSent?: boolean}} r testVmGuestSsh 결과 @param {{pinOk?: boolean}} o
 */
export function sshLogonCounts(r, { pinOk = true } = {}) {
  return !!r?.login && pinOk === true && r.pwSent !== false;
}
/** 근거로 쓰지 않은 SSH 로그인의 사유(응답 행 · 실행 로그). */
export const SSH_NOT_EVIDENCE_TEXT = 'SSH 로그인은 됐지만 접속한 IP 가 이 VM 이 보고한 IP 가 아니어서(또는 서버가 비밀번호 확인 없이 받아 줘서) 이 VM 의 계정 판정 · 정지 기록에는 쓰지 않았습니다';
/** 그 VM 이 보고한 IP 가 아닌 곳의 SSH 거부 — VM 단위 기록에는 쓰지 않음(장부의 거부로는 셈). */
export const SSH_FOREIGN_FAIL_TEXT = '접속한 IP 가 이 VM 이 보고한 IP 가 아니라 이 VM 의 정지 기록에는 쓰지 않았습니다(실제 실패 로그온이라 계정 판정의 거부로는 셉니다)';

/**
 * 16회차(반증 R15-L4): SSH 폴백 전용 기록(ssh|)을 **푸는 길**(사람이 읽는 글).
 *   auto 수집 · auto 테스트는 그 기록이 있는 VM 에서 SSH 로 넘어가지 않는다(방식 'SSH 직접' 의 수집은 그 VM 을 수집하지 않는다) — sshd 설정만 고치면(계정 · 비밀번호는 그대로) 지문이 같아 기록이 남는다.
 *   푸는 길: 방식 'SSH 직접' 테스트가 성공(Linux VM) · 계정 · 비밀번호를 바꿈(지문이 바뀜). Windows VM 은 'SSH 직접' 이 auto 로 바뀌어(resolveCollectMethod) 첫 길이 없다.
 * 17회차(반증 R16-M1 · 사용자 결정 '다음 폴에서 확인만 보냄'): ssh| 는 두 갈래다 —
 *   · 확인 통함(pending 거짓 — 게스트 작업이 그 계정을 받아들였는데 SSH 만 거부): 계정은 맞다 · sshd 설정을 본다(위 길).
 *   · 판정 대기(pending — 장부에 자리가 없어 게스트 작업 확인을 아직 보내지 못함): 계정이 맞는지 모른다 — 그 VM 의 비밀번호도 본다 · 다음 GPU 수집이(자리가 있으면) 게스트 작업 확인 하나로 가른다.
 * @param {boolean} isWindows @param {{pending?: boolean}} [o]
 */
export function sshHeldHowText(isWindows, { pending = false } = {}) {
  if (pending) {
    return isWindows
      ? '계정이 맞는지 아직 확인하지 못했습니다 — 그 VM 의 계정 · 비밀번호를 확인하세요(바꾸면 기록이 풀립니다) · 다음 GPU 수집이 자리가 있으면 게스트 작업 확인 하나로 가립니다(SSH 는 다시 보내지 않음)'
      : '계정이 맞는지 아직 확인하지 못했습니다 — 그 VM 의 계정 · 비밀번호를 먼저 확인하세요(틀렸으면 고치면 기록이 풀립니다) · 맞으면 sshd 설정(허용 계정 · PAM)을 보세요 · 다음 GPU 수집이 자리가 있으면 게스트 작업 확인 하나로 가립니다(SSH 는 다시 보내지 않음)';
  }
  return isWindows
    ? 'Windows VM 은 방식 ‘SSH 직접’ 을 골라도 auto 로 바뀌어 SSH 로 다시 확인할 수 없습니다 — 계정 · 비밀번호를 바꾸면 기록이 풀립니다'
    : 'sshd 설정(허용 계정 · PAM)을 고쳤으면 방식 ‘SSH 직접’ 으로 테스트하세요 — 성공하면 기록이 풀리고 다음 수집부터 SSH 로 넘어갑니다(계정 · 비밀번호를 바꿔도 풀립니다)';
}
/** 17회차: SSH 폴백 전용 기록을 읽지 못해(정지 기록 파일을 못 읽는 동안) SSH 로 넘어가지 않은 사유 — 인증 실패가 확인된 것이 아니다(보기만 하는 판정은 못 읽음을 막음으로 본다). */
export const SSH_HELD_UNREAD_TEXT = '정지 기록 파일을 읽지 못해 이 VM 의 SSH 거부 기록을 확인하지 못했습니다 — SSH 로 넘어가지 않았습니다(인증 실패가 확인된 것이 아닙니다)';

/** 공용 계정을 고른 경우의 계정(OS 별 — Windows VM 에 Linux 공용 계정을 쓰지 않는다). 없으면 { creds: null, why }. */
export function sharedCredsOf(vcShared, isWindows) {
  const sh = (isWindows && vcShared?.winUsername)
    ? { username: vcShared.winUsername, password: vcShared.winPassword || '', source: 'vc-win' }
    : (vcShared?.username ? { username: vcShared.username, password: vcShared.password || '', source: 'vc' } : null);
  const creds = guestCredsOf(sh, isWindows);
  return creds ? { creds, why: '' } : { creds: null, why: sh ? NO_LINUX_ON_WINDOWS : '' };
}

/** Windows VM 에 Linux 공용 계정을 쓰지 않는다(세 도구 · 심층 검색과 같은 글). */
export const NO_LINUX_ON_WINDOWS = '게스트 계정 없음(Windows VM 에 Linux 공용 계정을 쓰지 않습니다 — Windows 공용 계정이나 VM 별 계정을 넣으세요)';
/** vSphere 시스템 VM(vCLS) — 고객이 로그온할 수 없다(공용 계정 거부만 쌓인다). */
export const SYSTEM_VM_TEXT = 'vSphere 시스템 VM(vCLS)이라 로그온하지 않았습니다';
/** 정지 기록 파일을 못 읽는 동안(VM 단위 기록) — 인증 실패가 확인된 것이 아니다. */
export const STOP_UNREAD_TEXT = '정지 기록 파일을 읽지 못해 이 VM 은 시도하지 않았습니다 — 인증 실패가 확인된 것이 아닙니다';

/**
 * 17회차(반증 R16-L1 · 사용자 결정 R16-L5): 그 vCenter 만 멈춘 까닭(세 수동 길 · 심층 검색 같은 글). 셈의 뜻대로 — 예전 글 '서로 다른 VM 3대 이상' 은 틀렸다:
 *   ① 게스트 작업 확인 호출의 거부도 서로 다른 대상 하나로 센다(VM 둘로 멈출 수 있다 — 재현 §V3) ② 어디서도 통한 적 없는 계정은 같은 VM 되풀이를 포함한 거부 로그온 수가 VC_REPEAT_MAX 에 닿아도 멈춘다.
 *   수는 박지 않는다(장부의 ACCT_THRESHOLD · VC_REPEAT_MAX).
 */
export function vcStopWhyText() {
  return `같은 게스트 계정의 거부가 이 vCenter 에서 이어져(서로 다른 대상 ${ACCT_THRESHOLD}곳 — 게스트 작업 확인 호출도 한 곳으로 셈 — 또는 어디서도 통한 적 없는 계정은 같은 VM 되풀이를 포함한 거부 ${VC_REPEAT_MAX}번)`;
}

/**
 * 계정 판정(acctGate blockedWhy)으로 건너뛴 VM 의 사유 한 줄. 수동 실행이라 식힘이 지나면 누를 때마다 한 번 시도한다는 사실을 말한다.
 * @param {{why: string}} bw
 */
export function manualBlockedText(bw) {
  const w = bw?.why;
  if (w === 'vc-stopped' || w === 'vc-cool') return `${vcStopWhyText()} 그 vCenter 만 멈췄습니다 — 이 VM 은 시도하지 않았습니다(멈춘 지 ${COOL_MIN}분이 지나면 다시 누를 때 한 번 시도합니다)`;
  if (w === 'acct-cool') return `같은 게스트 계정이 앞서 거부돼 멈춘 지 ${COOL_MIN}분이 안 되어 이 VM 은 시도하지 않았습니다(같은 계정을 쓰는 다른 실행 · 도구가 멈췄을 수 있습니다 — ${COOL_MIN}분이 지나면 다시 누를 때 한 번 시도합니다)`;
  return `같은 게스트 계정의 거부가 이어져(계정 판정 문턱 ${ACCT_THRESHOLD}회 — 같은 계정을 쓰는 실행 · 도구가 함께 셈) 그 계정을 멈췄습니다 — 이 VM 은 시도하지 않았습니다(같은 틀린 비밀번호로 계속 로그온하면 계정이 잠깁니다)`;
}

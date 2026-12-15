/**
 * 14회차(반증 R14-M3 · 사용자 결정 '두 길도 장부에'): 관리자가 누르는 게스트 로그온 두 길 — GPU **게스트 테스트**(`POST /admin/gpu-guest/test`)와
 * **게스트 계정 추가**(`POST /admin/guest/add-user`) — 가 포탈 전체 계정 장부(ossec/acctGate.js)에 붙는 공용 손잡이 · 대상 준비 · 건너뜀 글.
 *
 * 예전에는 두 길이 장부 밖이라 장부가 계정을 끊은 뒤(식힘 안)에도 VM 마다 로그온했고(재현: 한 번 누름에 12대 → 실패 로그온 36 + 12) 거부를 장부에 세지도 않았다.
 * 이제 심층 검색 게스트 탐침(search/deepSearch.js)과 같은 꼴이다:
 *   · 누름 한 번이 수동 실행 하나(`createAcctRun({ manual: true })` — 끝나면 close) · 끊긴 계정은 식힘(30분) 안 0 · 그 뒤 누를 때마다 1(거부면 바로 다시 끊김).
 *   · 대상 준비 공용: vSphere 시스템 VM(vCLS)은 빼고 · Windows VM 에 Linux 공용 계정을 쓰지 않는다(`guestCredsOf`) · 손으로 넣은 계정은 `|input` 자리(설정 계정의 기록을 덮지 않음).
 *   · 건너뛴 VM 은 응답에 사유와 함께(조용히 빼지 않는다).
 *   · VM 단위 정지 기록(`vm|<vCenter>|<VM>` — 주기 도구가 읽는다)은 **그 VM 의 주기 도구가 쓰는 계정(설정 계정)일 때만** 쓰고 지운다.
 * 장부를 쓰는 도구는 이로써 일곱이다: OS 보안 점검 실행기 · OS 판별 · 게스트 조사 · 심층 검색 · GPU 게스트 수집 · 게스트 테스트 · 게스트 계정 추가.
 */
import { loadVcenterConfig } from '../config.js';
import { VimSoapClient, validateGuestCreds } from '../gpu/guestops.js';
import { gpuAuthGuard, guestAccountStopDev } from '../gpu/sshCollect.js';
import { vcAuthGuard, isVcAuthError } from '../vcenter/restClient.js';
import { directCollectSkipReason } from '../vcenter/collectTarget.js';
import { createAcctRun, planAccounts, makeVcRelogin, guestCredsOf, shuffleTargets, ACCT_THRESHOLD, COOL_MIN } from '../ossec/acctGate.js';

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
 * 계정 판정(acctGate blockedWhy)으로 건너뛴 VM 의 사유 한 줄. 수동 실행이라 식힘이 지나면 누를 때마다 한 번 시도한다는 사실을 말한다.
 * @param {{why: string}} bw
 */
export function manualBlockedText(bw) {
  const w = bw?.why;
  if (w === 'vc-stopped' || w === 'vc-cool') return `같은 게스트 계정이 이 vCenter 의 서로 다른 VM ${ACCT_THRESHOLD}대 이상에서 거부돼 그 vCenter 만 멈췄습니다 — 이 VM 은 시도하지 않았습니다(멈춘 지 ${COOL_MIN}분이 지나면 다시 누를 때 한 번 시도합니다)`;
  if (w === 'acct-cool') return `같은 게스트 계정이 앞서 거부돼 멈춘 지 ${COOL_MIN}분이 안 되어 이 VM 은 시도하지 않았습니다(같은 계정을 쓰는 다른 실행 · 도구가 멈췄을 수 있습니다 — ${COOL_MIN}분이 지나면 다시 누를 때 한 번 시도합니다)`;
  return `같은 게스트 계정의 거부가 이어져(계정 판정 문턱 ${ACCT_THRESHOLD}회 — 같은 계정을 쓰는 실행 · 도구가 함께 셈) 그 계정을 멈췄습니다 — 이 VM 은 시도하지 않았습니다(같은 틀린 비밀번호로 계속 로그온하면 계정이 잠깁니다)`;
}

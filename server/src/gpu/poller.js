/**
 * GPU 게스트 폴러 — 설정에서 선택한 법인(vCenter)의 패스쓰루 GPU VM을 게스트 OS
 * 계정으로 폴링해 사용률을 수집한다. 결과는 gpu/store.js 오버레이에 저장되어
 * /tools/gpu 와 metrics 샘플러가 사용한다.
 *
 * 설계 원칙(CLAUDE.md): 법인별 병렬 + per-VM 타임아웃 + 동시성 제한으로 고RTT·
 * 다수 vCenter에서도 이벤트 루프를 막지 않는다. 모든 실패는 격리한다.
 */

import { config, loadVcenterConfig } from '../config.js';
import { morefOf } from '../vcenter/registry.js';   // v2.447: vcenterId 에 콜론이 있어도 안전한 moref 추출(감사 B1)
import { store } from '../store.js';
import { loadGpuGuestSettings, resolveVmCreds, resolveVmIp, resolveCollectMethod } from './settings.js';
import { setGuestGpu, pruneGuestGpu, guestGpuCounts } from './store.js';
import { collectVmGpu, VimSoapClient, validateGuestCreds, guestManagerRefs, guestLogonAccepted } from './guestops.js';
import { collectVmGpuSsh, guestIps, gpuAuthGuard, gpuStopView, isGpuAuthError, pinnedIpCheck, guestAccountStopDev, gpuSshStopDev, confirmSshRejection, confirmSshPending, sshHeldKindOf, markSshHeld } from './sshCollect.js';
// 13회차(사용자 결정 1 '심층 검색 · GPU 게스트 수집도 계정 장부에'): 같은 게스트 계정으로 로그온하는 도구라 포탈 전체 장부 · 정지 기록 · 대상 준비를 같이 쓴다
import { createAcctRun, planAccounts, makeVcRelogin, isSystemVm, guestCredsOf, shuffleTargets, vmStopOf, COOL_MIN, ACCT_THRESHOLD, CRED_COOLDOWN_MS, acctKeyOf } from '../ossec/acctGate.js';
import { vcAuthGuard, isVcAuthError } from '../vcenter/restClient.js';
import { isMovedStop } from '../util/authGuard.js';
import { isStopped } from '../security/emergencyStop.js';
import { poolSettled } from '../util/pool.js'; // v2.579: 동시성 풀 단일 소스(util/pool.js) — 손으로 쓴 사본 제거
import { vmVgpuAllocGB } from './vgpuProfile.js'; // v2.650: 데모 VRAM 용량(vGPU 는 프로파일 크기)
import { directCollectSkipReason, skippedCountsOf } from '../vcenter/collectTarget.js'; // v2.733(C4-01): 직접 수집 대상 판정(store.js 주 폴러와 같은 조건)
import { createChangeLogger } from '../util/logThrottle.js';

/*
 * v2.733(점검 3회차 C4-01): **이 노드가 직접 로그인해 수집하는 vCenter 에만** 게스트 GPU 를 수집한다.
 *   예전에는 설정에서 켠 vCenter 를 등록부 collectMode 와 무관하게 전부 돌았다 — 엣지 위임(site) vCenter 의 스냅샷 항목은
 *   엣지가 보낸 status('connected')를 그대로 가지므로(엣지 push 가 멈춰 stale 이어도) inventoryUnreadReason 을 통과했고,
 *   중앙이 그 vCenter 에 매 주기 SOAP 로그인 + GPU VM 마다 게스트 계정 로그인을 했다(재현: 10초 주기 2회 → Login 2회).
 *   같은 vCenter 를 그 엣지의 배포 설정으로도 켜 두면 vCenter 세션·게스트 로그인이 두 배(잠금 위험도 두 배)이고 같은 VM 값을
 *   중앙(agent '')과 엣지가 번갈아 쓴다. 판정은 v2.732 B4-01 의 vcenter/collectTarget.js 하나(로그·게스트 디스크·OS 판별과 같다).
 *   ⚠ 판정 입력은 **이 노드의 등록부**다 — 엣지에서 돌면 엣지 자신의 vcenters.json(직접 수집 항목)이라 그대로 수집한다.
 *   건너뛴 것은 조용히 빼지 않는다 — 진단(stage)·lastRun.skippedVcenters·skippedCounts·콘솔(사유가 바뀔 때만)에 남긴다.
 *   ⚠ site 는 unreadVcenters 에 **넣지 않는다** — '지금 못 읽었다' 가 아니라 '이 노드의 몫이 아니다' 이고, 넣으면 엣지 push 보류
 *   (gpuGuestPushWithhold)가 영구 사유로 재시작마다 걸린다. 비활성·점검중은 예전처럼 unread 다(예전에도 스냅샷 status
 *   'disabled'·'maintenance' 로 inventoryUnreadReason 이 unread 로 셌다 — push 보류 동작을 바꾸지 않는다).
 */
const SKIP_STAGE = Object.freeze({
  site: '엣지 위임 — 담당 엣지가 수집합니다(이 노드는 로그인하지 않음)',
  disabled: '비활성 vCenter — 수집하지 않음(로그인하지 않음)',
  maintenance: '점검중 vCenter — 수집 일시 중단(로그인하지 않음)',
  invalid: '등록 항목을 읽지 못함 — 수집하지 않음',
});
/** 건너뛴 vCenter 의 진단 항목(순수 — 로그인 0). @returns {{diag:object, unread:string}} unread '' = push 보류 사유 아님 */
export function skippedVcenterDiag(vc, why, now = Date.now()) {
  const vcId = String(vc?.id ?? '');
  const agent = why === 'site' ? String(vc?.remoteAgent || '').slice(0, 128) : '';
  const diag = { vcId, at: now, stage: SKIP_STAGE[why] || SKIP_STAGE.invalid, counts: {}, results: [], error: null, skipped: why, ...(why === 'site' ? { remoteAgent: agent || null } : {}) };
  const unread = why === 'site' ? '' : why === 'disabled' ? '비활성 vCenter(직접 수집 대상 아님)' : why === 'maintenance' ? '점검중 vCenter(수집 일시 중단)' : '등록 항목 오류';
  if (unread) diag.unread = true;
  return { diag, unread };
}
const _skipLog = createChangeLogger({ windowMs: 10 * 60_000, maxKeys: 4 });

let timer = null;
let lastRun = null;
let lastDiag = null; // { at, mode, vcenters:[{vcId, stage, counts, results, error}] }
let running = false;
const learnedMethod = new Map(); // vmId -> 'ssh'|'guestops' : auto 모드에서 직전에 성공한 수집 방식(다음 주기 우선)
/** 13회차: 이 VM 에 쓸 게스트 계정 — 세 도구 공용 규칙(acctGate guestCredsOf: Windows VM 에 Linux 공용 계정을 쓰지 않는다 · 없으면 null). */
const gpuCredsOf = (s, vcId, v) => { const isWindows = /windows/i.test(v?.guestOS || ''); return guestCredsOf(resolveVmCreds(s, vcId, v.id, isWindows), isWindows); };
/**
 * 17회차(반증 R16-M2 ② — 메인 결정): 확인 고리의 손잡이 credsOf — 그 VM 의 **지금 저장 계정**(GPU 게스트 설정을 다시 읽는다 · 확인 고리에서만 불려 드물다).
 * 스냅샷에 VM 이 없으면 후보의 출처('vc-win')로 Windows 를 가른다. 계정이 없으면 null(모름 — 후보를 그대로 둔다). 게스트 조사도 같은 함수를 넘긴다(판정 하나).
 * @param {{vcId: string, vmId: string, creds?: {source?: string}}} x 확인 후보 @returns {null|{username: string, password: string, source: string}}
 */
let storedMemo = { at: -Infinity, gs: null, snap: null, byId: null };
export function gpuStoredCredsOf(x) {
  // 확인 고리 한 번이 후보 수만큼 부른다(vCenter 마다 셋) — 설정(복호 포함)은 2초 · VM 색인은 스냅샷마다 한 번만 만든다(8,000대 · 후보 90 이어도 읽기 한 번)
  const t = Date.now();
  if (!storedMemo.gs || !(t - storedMemo.at < 2_000) || t < storedMemo.at) storedMemo = { at: t, gs: loadGpuGuestSettings(), snap: storedMemo.snap, byId: storedMemo.byId };
  const snap = store.get();
  if (storedMemo.snap !== snap) { storedMemo.snap = snap; storedMemo.byId = new Map((snap?.vms || []).filter((y) => y && y.id != null).map((y) => [y.id, y])); }
  const vm = storedMemo.byId.get(x?.vmId) || null;
  const isWindows = vm ? /windows/i.test(vm.guestOS || '') : x?.creds?.source === 'vc-win';
  return guestCredsOf(resolveVmCreds(storedMemo.gs, x?.vcId, x?.vmId, isWindows), isWindows);
}
/** 시험 전용 — 저장 계정 손잡이의 기억을 비운다. */
export function _resetGpuStoredCredsMemoForTest() { storedMemo = { at: -Infinity, gs: null, snap: null, byId: null }; }
/**
 * 14회차 R14-M1 ②: SSH 전용 기록(ssh|)이 있어 SSH 로 가지 않은 VM 의 사유(진단 결과 행 · 게스트 테스트 auto 도 쓴다).
 * 16회차: ssh| 는 'SSH 가 이 계정을 거부' 의 기록이다(게스트 작업이 받아들였거나 · 확인을 보내지 못했을 때 — 결정 2) · 방식 'ssh' 에도 듣는다.
 *   푸는 길을 글에 적는다(반증 R15-L4 — sshd 만 고치면 지문이 같아 아무 일도 일어나지 않는다).
 */
export const SSH_HELD_TEXT = '이 VM 의 SSH 가 그 계정을 거부한 기록이 있어 SSH 로 넘어가지 않았습니다(sshd 의 허용 계정 · PAM 설정 확인 — sshd 를 고친 뒤 방식 SSH 로 게스트 테스트가 성공하거나 계정 · 비밀번호를 바꾸면 다시 시도합니다)';
/**
 * 17회차(사용자 결정 1 · 반증 R16-M1 — 묶음 사이 약속): ssh| 가 **판정 대기**(sshCollect sshHeldKindOf 'pending' — SSH 가 거부했는데 자리가 없어 게스트 작업 확인을 보내지 못함)인 VM 의 행 글.
 *   머리는 정확히 'SSH 가 그 계정을 거부했고 게스트 작업 확인을 아직 보내지 못했습니다'(웹 gpuGuestAcctText 가 이 머리로 대기 행을 가른다) · SSH_HELD_TEXT 머리는 확인 통함 행에만.
 *   수를 박지 않는다. 대기 동안 실패 로그온은 다음 확인의 거부 1(장부가 센다)뿐이다.
 */
export const SSH_PENDING_TEXT = 'SSH 가 그 계정을 거부했고 게스트 작업 확인을 아직 보내지 못했습니다 — 계정이 맞는지 아직 확인하지 못했습니다(그 VM 의 비밀번호 또는 sshd 의 허용 계정 · PAM 설정 확인 — 자리가 나면 다음 수집이 SSH 없이 게스트 작업으로 한 번 확인합니다)';
/** 17회차: ssh| 기록을 정지 기록 파일을 못 읽어 볼 수 없는 VM(못 읽음은 막는 쪽 — 인증 실패가 확인된 것이 아니다). */
export const SSH_UNREAD_TEXT = '정지 기록 파일을 읽지 못해 SSH 로 넘어가지 않았습니다 — 인증 실패가 확인된 것이 아닙니다(다음 수집이 다시 봅니다)';
/** 16회차(15회차 남긴 것 #C · 메인 결정): 같은 폴에서 같은 계정의 ssh| 가 문턱에 닿아 그 계정의 SSH 를 식힘 동안 멈춘 VM 의 사유. 17회차(C-1): 통하던 VM 은 멈춤에서 뺀다. */
export const SSH_ACCT_HELD_TEXT = `같은 계정의 SSH 거부가 이어져(한 수집에서 VM ${ACCT_THRESHOLD}대 · 또는 SSH 로 통하던 VM 의 거부) 그 계정의 SSH 를 ${COOL_MIN}분 멈췄습니다(계정 잠금 방지 — 멈춤 동안에도 SSH 로 통한 적 있는 VM 은 시도하고 그 VM 이 거부하면 모두 멈춥니다 · sshd 의 허용 계정 · PAM 설정 확인)`;
/*
 * 16회차(15회차 남긴 것 #C — 재현 'mk.sh h': 첫 폴 SSH 실패 로그온 12): ssh| 는 VM 마다라 게스트 작업은 받아들이고 SSH 만 거부하는 VM 이 N 대면 첫 폴에 SSH 실패 로그온이 N 이었다
 *   (장부는 그 계정을 '통함' 으로 본다 — 계정이 맞으므로 거부로 세지 않는다 · 결정 2 의 '확인 통함' 도 같다). 이제 계정(계정 키 — 표기 무관)마다 SSH 문:
 *   · 같은 폴(pollOnce 한 번 — vCenter 를 통틀어)에서 그 계정의 SSH 가 아직 한 번도 받아들여지지 않았으면 '이 폴의 SSH 거부 + 결과를 기다리는 SSH 시도' 가 문턱(3) 아래일 때만
 *     새 SSH 를 보낸다(넘으면 앞선 시도의 결과를 기다림 — 동시 수가 문턱을 넘겨 한꺼번에 거부되지 않게).
 *   · 이 폴의 SSH 거부가 문턱에 닿으면 그 계정의 SSH 를 식힘(30분) 동안 멈춘다(그 폴의 나머지 · 다음 폴들 — 사유 SSH_ACCT_HELD_TEXT).
 *   · 그 계정의 SSH 가 이 폴에서 한 번이라도 받아들여지면 기다리지 않는다(동시 수 그대로 — 모두 통하는 무리의 처리량을 깎지 않게. 그 뒤 거부가 문턱에 닿으면 그때 멈춘다 —
 *     그 순간 안에 있던 시도만큼 넘을 수 있다).
 *   · 멈춤은 그 계정의 모든 VM 이다(SSH 로 결과를 내던 VM 포함 — 무리 전체의 sshd 설정이 바뀐 경우에 VM 수만큼 거부되지 않게). 대가: 일부 VM 만 막는 무리를 방식 'ssh' 로
 *     수집하면 막는 VM 들이 ssh| 를 다 얻을 때까지(멈춤 한 번에 3대) 통하는 VM 도 멈춤 동안 비는 구간이 생긴다(auto 는 게스트 작업으로 수집 — 정직 기록).
 *   메모리(프로세스) 기억 — 재시작이면 다시 최대 3(VM 의 ssh| 는 디스크라 그대로 · 14회차 남긴 것 #7 과 같은 받아들인 한계).
 * 17회차(사용자 결정 2 · 남긴 것 C-1 — 재현 rv §V4: sshd 가 그 계정을 막는 VM 셋으로 멈추면 통하던 GPU VM 까지 30분 동안 수집이 비었다):
 *   멈춤에서 **이 프로세스에서 그 계정으로 SSH 가 통한 적 있는 VM**(sshOkVms — 서버가 이 비밀번호 · 키를 받아들인 로그인)은 뺀다. 그 VM 도 문(이 폴의 거부 + 안의 시도 < 3 —
 *   이 폴에서 받아들여진 적이 있으면 기다리지 않음)은 지나고, 멈춤 동안 그 VM 이 거부하면 **그때 모두 멈춘다**(hard — 그 순간부터 식힘 · 뺀 VM 도 null).
 *   그래서 무리 전체의 sshd 가 바뀌어도 한 폴의 실패는 문턱(3) 안이다(멈춤을 낸 폴은 거부가 이미 3 이라 뺀 VM 도 이 폴에서 받아들여진 적이 없으면 들어가지 않는다 · 다음 폴은 새 셈).
 *   멈춤 한 번(식힘) 안에는 멈춤을 낸 3 + 멈춤 안에 들인 통하던 VM 의 문 3 까지다(그 뒤 모두 멈춤 — 재현 §C1b: 16회차 3 → 6 · 시험 ossecDbg17Ra).
 *   받아들인 한계: ① 재시작이면 뺄 VM 기억이 없다(재시작 직후 첫 폴에서 막는 VM 셋이 먼저 오면 통하는 VM 도 그 멈춤 동안 빈다 — 사용자 결정 3 과 같은 한계 · 재현 rv §V4 그대로)
 *   ② 통하던 VM 가운데 sshd 가 새로 막은 VM 이 멈춤 안에 들어와 거부하면 그 하나로 모두 멈춘다(결정 문구 — 새로 막힌 VM 이 넷 이상이면 넷째가 통하던 VM 의 멈춤을 다시 연다 · 재현 §C1a).
 */
const sshAcctDoor = new Map();   // 계정 키 → { seq, rej, inflight, ok, until, hard, waiters }
const SSH_ACCT_DOOR_MAX = 4_096;
/** 17회차(C-1): 이 프로세스에서 그 계정(계정 키)으로 SSH 가 통한 VM — `계정 키\u0000VM id`. 상한을 넘으면 오래된 것부터. */
const sshOkVms = new Set();
const SSH_OK_VMS_MAX = 20_000;
const okVmKey = (creds, vmKey) => `${acctKeyOf(creds)}\u0000${vmKey}`;
let pollSeq = 0;
function sshDoorOf(creds) {
  const k = acctKeyOf(creds);
  let x = sshAcctDoor.get(k);
  if (!x || x.seq !== pollSeq) {
    const keep = x && x.waiters.length ? x : null;   // 같은 폴의 기다림이 남아 있으면(있을 수 없다 — 폴은 겹치지 않는다) 그대로
    x = keep || { seq: pollSeq, rej: 0, inflight: 0, ok: false, until: x?.until ?? 0, hard: !!x?.hard, waiters: [] };
    if (!keep) {
      sshAcctDoor.delete(k);
      if (sshAcctDoor.size >= SSH_ACCT_DOOR_MAX) { for (const [k2, y] of sshAcctDoor) if (!y.inflight && !y.waiters.length) { sshAcctDoor.delete(k2); break; } }
      sshAcctDoor.set(k, x);
    }
  }
  return x;
}
/**
 * 그 계정의 SSH 시도 자리 — null 이면 멈춤(식힘 안). 받은 자리는 결과로 한 번 놓는다(done: 'ok' 서버가 받아들임 · 'rej' 비밀번호를 받고 거부 · 그 밖).
 * 17회차(C-1): vmKey — 그 VM(이 프로세스에서 그 계정으로 SSH 가 통한 적 있으면 멈춤에서 뺀다 · 머리말).
 * @returns {Promise<null|{ done: (outcome: string) => boolean }>} done 은 이번 거부로 멈췄나
 */
async function sshSlot(creds, vmKey = null) {
  const x = sshDoorOf(creds);
  const known = vmKey != null && sshOkVms.has(okVmKey(creds, vmKey));
  for (;;) {
    const paused = x.until > acctClock();
    if (paused && (!known || x.hard)) return null;
    if (!paused) {
      x.hard = false;
      // 멈춤(식힘)이 이 폴 안에서 지났다(아주 긴 폴) — 새 창으로 센다. 이 줄이 없으면 거부가 문턱에 닿은 채 안에 시도가 없어 기다림이 끝나지 않는다(변이 Q10 — 교착).
      if (x.rej >= ACCT_THRESHOLD) x.rej = 0;
    }
    if (x.ok || x.rej + x.inflight < ACCT_THRESHOLD) break;
    // 멈춤 안의 뺀 VM: 문이 닫혔고 안에 시도가 없으면 기다릴 것이 없다(깨울 이가 없다 — 이 폴은 건너뛴다)
    if (paused && !x.inflight) return null;
    await new Promise((res) => x.waiters.push(res));
  }
  x.inflight += 1;
  const viaPause = known && x.until > acctClock();   // 멈춤 안에 '통한 적 있는 VM' 으로 들어갔나
  let done = false;
  return {
    done(outcome) {
      if (done) return false;
      done = true;
      x.inflight = Math.max(0, x.inflight - 1);
      let paused = false;
      if (outcome === 'ok') {
        x.ok = true;
        if (vmKey != null) {
          const key = okVmKey(creds, vmKey);
          sshOkVms.delete(key); sshOkVms.add(key);
          if (sshOkVms.size > SSH_OK_VMS_MAX) sshOkVms.delete(sshOkVms.values().next().value);
        }
      } else if (outcome === 'rej') {
        x.rej += 1;
        if (vmKey != null) sshOkVms.delete(okVmKey(creds, vmKey));   // 더는 '통하는 VM' 이 아니다
        if (viaPause) {
          // 멈춤 안에 들인 '통한 적 있는 VM' 이 거부 — 무리의 sshd 가 바뀌었을 수 있다: 그때부터 모두 멈춘다(식힘을 새로 · 뺀 VM 도). 멈추기 전에 들어간 시도의 거부는 셈만(예전과 같다).
          if (!x.hard) { x.hard = true; x.until = acctClock() + CRED_COOLDOWN_MS; paused = true; }
        } else if (x.rej >= ACCT_THRESHOLD && x.until <= acctClock()) { x.until = acctClock() + CRED_COOLDOWN_MS; paused = true; }
      }
      for (const w of x.waiters.splice(0)) w();
      return paused;
    },
  };
}
/** 시험 전용 — 계정 SSH 멈춤 기억을 비운다. */
export function _resetGpuSshHoldForTest() { sshAcctDoor.clear(); learnedMethod.clear(); sshOkVms.clear(); storedMemo = { at: -Infinity, gs: null, snap: null, byId: null }; }
/** 13회차: 계정 판정의 시계(식힘 30분 · 다시 시도 시각) — 시험이 '30분 뒤' 를 만든다. */
let acctClock = () => Date.now();
/** 시험 전용. */
export function _setGpuAcctClockForTest(fn = null) { acctClock = typeof fn === 'function' ? fn : () => Date.now(); }
/** 13회차: vCenter 안 대상 차례를 섞는 난수(acctGate shuffleTargets) — 시험이 차례를 고정한다. */
let targetRandom = Math.random;
/** 시험 전용. */
export function _setGpuTargetRandomForTest(fn = null) { targetRandom = typeof fn === 'function' ? fn : Math.random; }
/** 계정 단위 식힘(디스크)을 볼 vCenter id — 등록부 전체(못 읽으면 빈 목록 — 메모리 장부 · 그 vCenter 기록은 그대로 본다). */
const registryIds = () => { try { return (loadVcenterConfig().vcenters || []).map((x) => x?.id).filter((x) => typeof x === 'string'); } catch { return []; } };

// 간단한 동시성 제한 실행기.

export function passthruHostIds(snap, vcId) {
  const ids = new Set();
  for (const h of snap.hosts || []) {
    if (h.vcenterId !== vcId) continue;
    if ((h.gpus || []).some((g) => (g.mode || (g.vgpuMode ? 'vgpu' : 'passthrough')) === 'passthrough')) ids.add(h.name);
  }
  return ids;
}

/** 이 VM이 GPU를 '패스쓰루(DirectPath I/O)'로 할당받았는지 — 게스트 수집 대상 판별. */
export function vmUsesPassthroughGpu(v) {
  const g = v && v.gpu;
  if (!g) return false;
  return (g.passthrough || 0) > 0 || g.type === 'passthrough' || g.type === 'mixed';
}

/** GPU가 달린 호스트(패스쓰루+vGPU 모두). 게스트 수집 호스트 후보. */
export function gpuHostIds(snap, vcId) {
  const ids = new Set();
  for (const h of snap.hosts || []) { if (h.vcenterId === vcId && (h.gpus || []).length) ids.add(h.name); }
  return ids;
}

/** GPU가 할당된 VM이면 게스트 수집 대상(패스쓰루·vGPU 공통). nvidia-smi는 vGPU 게스트에서도 동작. */
export function vmUsesGpu(v) { return !!(v && v.gpu); }

// 데모(mock): 선택 법인의 패스쓰루 호스트/VM에 합성 사용률을 채운다.
function pollMock(snap, vcId) {
  const hostNames = gpuHostIds(snap, vcId);
  // v2.653: 화면의 '값이 없는 이유' 칩이 데모에서도 보이게 일부 VM 은 일부러 읽지 못한 것으로 둔다 —
  //   VM 7대 중 1대는 실패(수집 진단에 사유), 법인 이름 해시로 한 곳은 전부 실패(수집 대상 계정 없음)로 둔다.
  const results = [];
  const vcAllFail = hashStr(vcId) % 5 === 0;
  const hosts = [];
  const vms = [];
  const t = Date.now() / 60000;
  for (const h of snap.hosts || []) {
    if (h.vcenterId !== vcId || !hostNames.has(h.name)) continue;
    const util = Math.round(40 + 45 * Math.abs(Math.sin((hashStr(h.id) % 50) + t / 7)));
    hosts.push({ hostId: h.id, utilPct: Math.min(100, util) });
  }
  for (const v of snap.vms || []) {
    if (v.vcenterId !== vcId || !hostNames.has(v.host) || v.powerState !== 'POWERED_ON' || !vmUsesGpu(v) || v.template) continue;
    if (vcAllFail) continue;
    if (hashStr(v.id) % 7 === 0) {
      results.push({ vm: v.name, host: v.host, vcenterId: vcId, os: 'Linux', account: 'demo(공용)·auto', ok: false, error: '데모: nvidia-smi 결과 없음(드라이버 미설치 시뮬레이션)' });
      continue;
    }
    // v2.650: 데모도 세 동작 상태(연산 중 / 메모리 점유·유휴 / 유휴)가 모두 보이게 VM 마다 성격을 다르게 둔다.
    const kind = hashStr(v.id) % 3;
    const wave = Math.abs(Math.sin((hashStr(v.id) % 80) + t / 5));
    const util = kind === 0 ? Math.round(30 + 60 * wave) : kind === 1 ? Math.round(3 * wave) : Math.round(2 * wave);
    const memTotalMB = Math.round((vmVgpuAllocGB(v.gpu) ?? 80 * Math.max(1, Number(v.gpu?.count) || 1)) * 1024); // vGPU 는 프로파일 크기만 보인다
    const memUsedPct = kind === 0 ? Math.min(100, util + 10) : kind === 1 ? 70 : 1;
    const memUsedMB = Math.round((memTotalMB * memUsedPct) / 100);
    const tempC = Math.round(kind === 0 ? 45 + util * 0.3 : kind === 1 ? 38 : 32);
    vms.push({ vmId: v.id, host: v.host, vcenterId: vcId, utilPct: Math.min(100, util), memUsedPct, memUsedMB, memTotalMB, tempC, gpus: Number(v.gpu?.count) || 1 });
    if (results.length < 200) results.push({ vm: v.name, host: v.host, vcenterId: vcId, os: 'Linux', account: 'demo(공용)·auto', ok: true, util: Math.min(100, util), mem: memUsedPct, temp: tempC, gpus: Number(v.gpu?.count) || 1 });
  }
  const diag = vcAllFail
    ? { vcId, at: Date.now(), stage: '수집 대상 계정 없음', counts: { gpuHosts: hostNames.size }, results: [], error: null }
    : { vcId, at: Date.now(), stage: '완료', counts: { gpuHosts: hostNames.size, candidates: results.length }, results, error: null, collected: vms.length };
  return { hosts, vms, diag };
}

const hashStr = (s) => { let h = 0; for (let i = 0; i < String(s).length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h; };

// 라이브(beta): VMware Tools 게스트 작업으로 nvidia-smi 실행. {hosts, vms, diag} 반환.
/**
 * v2.606(EDGE2606-01): 이 vCenter 의 인벤토리를 **읽었는가**(순수). 첫 수집 전(emptySnapshot)·대기·연결 실패·점검중이면
 * 'GPU 호스트 없음' 이 아니라 **모른다** — 그 빈 결과로 엣지가 push 하면 중앙이 그 법인 GPU 사용률을 지운다.
 * @returns {string} 못 읽은 사유('' = 읽음)
 */
export function inventoryUnreadReason(snap, vcId) {
  const vcs = Array.isArray(snap?.vcenters) ? snap.vcenters : [];
  const v = vcs.find((x) => x && x.id === vcId);
  if (!v) return '인벤토리 미수집(스냅샷에 이 vCenter 없음)';
  const st = String(v.status || '');
  if (st && st !== 'connected') return `인벤토리 미수집(상태 ${st})`;
  if (!(snap.hosts || []).some((h) => h && h.vcenterId === vcId)) return '인벤토리 미수집(호스트 0)';
  return '';
}

async function pollLive(snap, vc, s) {
  // v2.606(EDGE2606-01): 인벤토리를 못 읽은 vCenter 는 '읽지 못함'(unread) — 빈 목록을 정상 결과로 내지 않는다.
  const invUnread = inventoryUnreadReason(snap, vc.id);
  if (invUnread) {
    return { hosts: [], vms: [], unread: invUnread, diag: { vcId: vc.id, at: Date.now(), stage: invUnread, counts: {}, results: [], error: null, unread: true } };
  }
  const hostNames = gpuHostIds(snap, vc.id);
  // 선별 깔때기 — 어느 조건에서 VM이 빠지는지 단계별로 로깅 + 진단 데이터.
  // 대상: GPU(패스쓰루+vGPU) 할당 VM. nvidia-smi는 vGPU 게스트에서도 사용률을 보고한다.
  const onHost = (snap.vms || []).filter((v) => v.vcenterId === vc.id && hostNames.has(v.host));
  const gpuVms = onHost.filter((v) => vmUsesGpu(v) && !v.template);
  // 수집 가능 상태: guestops는 Tools RUNNING 필요. ssh/auto는 Tools 미동작이어도 게스트 IP가 있으면 SSH로 수집 가능.
  const method = s.collectMethod || 'auto';
  const onTools = gpuVms.filter((v) => v.powerState === 'POWERED_ON'
    && (v.toolsStatus === 'RUNNING' || (method !== 'guestops' && guestIps(v).length > 0)));
  // 13회차(사용자 결정 1 — 대상 준비 공용): vSphere 시스템 VM(vCLS)은 빼고 · Windows VM 에 Linux 공용 계정을 쓰지 않는다(그 계정으로 Windows 에 로그온하면 실패 로그온만 쌓인다 —
  //   예전에는 Windows 공용 계정이 없으면 Linux 공용 계정으로 넘어가 시도했다) · vCenter 안 차례를 회차마다 섞는다(OS 보안 점검 · OS 판별 · 게스트 조사와 같은 acctGate 규칙)
  const cands = shuffleTargets(onTools.filter((v) => !isSystemVm(v) && gpuCredsOf(s, vc.id, v)).slice(0, s.maxVmsPerVcenter || 1000), targetRandom);
  const counts = { gpuHosts: hostNames.size, vmsOnHost: onHost.length, gpuVms: gpuVms.length, onTools: onTools.length, candidates: cands.length };
  console.log(`[gpu-guest] ${vc.id} 선별: GPU호스트=${counts.gpuHosts} · 호스트위VM=${counts.vmsOnHost} · GPU할당VM=${counts.gpuVms} · On+Tools=${counts.onTools} · 계정있음(수집대상)=${counts.candidates}`);
  const diag = { vcId: vc.id, at: Date.now(), stage: '선별', counts, results: [], error: null, sshPendingVms: 0 };   // 17회차(약속): 판정 대기로 SSH 를 보내지 않은 VM 수(정수 — 늘 싣는다)
  if (!cands.length) {
    diag.stage = counts.gpuHosts === 0 ? 'GPU 호스트 없음'
      : counts.gpuVms === 0 ? 'GPU 할당 VM 없음'
        : counts.onTools === 0 ? 'On+Tools VM 없음' : '수집 대상 계정 없음';
    return { hosts: [], vms: [], diag };
  }
  // 호스트명 → 게스트파일 다운로드 후보. guestFile은 오직 "그 VM이 떠 있는 ESXi 호스트"만
  // 서빙한다(vCenter는 항상 HTTP404). 따라서 ESXi 자신의 주소만 후보로 둔다:
  //   h.mgmtIp = ESXi 관리 vmk IP(예: 192.168.10.x), h.name = ESXi FQDN.
  // ⚠️ h.mgmtServerIp 는 'ESXi를 관리하는 vCenter IP'라 404만 유발 → 후보에서 제외.
  // (readGuestFile이 마지막 폴백으로 vCenter host를 한 번 더 시도하므로 누락 위험 없음)
  const dlByHost = new Map();
  for (const h of snap.hosts || []) if (h.vcenterId === vc.id) dlByHost.set(h.name, [h.mgmtIp, h.name].filter(Boolean));
  // v2.590(감사 F1): vCenter 계정이 인증 실패로 멈춰 있으면 로그인하지 않는다 — 인벤토리 수집(store)과 **같은
  //   계정**이라 여기서 1분마다 따로 로그인하면 store 가 멈춰도 잠금은 그대로다(같은 정지 기록을 본다).
  const vcStop = vcAuthGuard.authStopFor(vc);
  if (isMovedStop(vcStop)) {   // 옛 접속처의 사본(등록부를 못 읽어 시작 때의 목록으로 왔다) — 이 vCenter 는 멈추지 않았다
    diag.stage = '접속처 변경 — 이번 주기 건너뜀'; diag.error = vcStop.reason; diag.unread = true;
    return { hosts: [], vms: [], diag, unread: '접속처 변경' };
  }
  if (vcStop) {
    diag.stage = 'vCenter 인증 실패 정지'; diag.error = vcStop.reason; diag.authStopped = gpuStopView(vcStop); diag.unread = true;
    return { hosts: [], vms: [], diag, unread: 'vCenter 인증 실패 정지' };
  }
  const c = new VimSoapClient(vc);
  try { await c.login(); }
  catch (e) {
    diag.stage = 'vCenter 로그인 실패'; diag.error = e.message; console.warn(`[gpu-guest] ${vc.id} vCenter 로그인 실패: ${e.message}`);
    if (isVcAuthError(e)) {
      const rec = vcAuthGuard.markAuthStopped(vc.id, vc, e.message);
      if (isMovedStop(rec)) diag.error = rec.reason; else diag.authStopped = gpuStopView(rec);   // 로그인하는 사이 접속처를 고쳤다 — 새 접속처는 멈추지 않았다
    }
    diag.unread = true;
    return { hosts: [], vms: [], diag, unread: 'vCenter 로그인 실패' };
  }
  diag.stage = '수집';
  console.log(`[gpu-guest] ${vc.id} vCenter 로그인 OK → ${cands.length}개 VM 수집 시작(동시 ${s.concurrency}, 타임아웃 ${Math.round((s.timeoutMs || 20000) / 1000)}s)`);
  const vms = [];
  const byHost = new Map();
  /*
   * 13회차(사용자 결정 1): 계정 판정은 OS 보안 점검 · OS 판별 · 게스트 조사 · 심층 검색(14회차부터 게스트 테스트 · 게스트 계정 추가도)과 같은 **포탈 전체 장부**(acctGate createAcctRun — 이 vCenter 의 이번 폴이 주기 실행 하나 ·
   *   끝나면 close). 예전에는 VM 단위 정지만 있어 틀린 공용 계정이면 GPU VM 마다 1번씩 거부가 쌓였고(계정 단위 상한 없음) 다른 도구가 낸 계정 끊김도 보지 않았다.
   *   이제: 어디서도 통하지 않는 계정은 포탈 전체 4 에서 끊김 · 끊긴 뒤 식힘(30분) 안 · 굳은 끊김이 이어지는 동안 그 계정의 VM 은 건너뜀 · 그 vCenter 만 멈춤 ·
   *   soft 기록은 30분 뒤 한 번 다시 · 통했던 VM 으로 확인 · 계정 단위 기록(세 도구가 본다). 건너뛴 VM 은 진단 결과에 사유와 함께(조용히 빼지 않는다).
   *   SSH 로 수집해도 같은 게스트 계정 로그온이라 같은 장부에 센다. 게스트가 계정을 받아들였으면(결과가 왔거나 수락 뒤 오류) 통함이다.
   *   14회차(반증 R14-M1 · M2): SSH 의 거부는 **비밀번호가 실제로 서버에 닿아 거부됐을 때만**(sshd 가 비밀번호 로그인을 받지 않으면 그 VM 의 SSH 수집 실패 — 계정 거부가 아니다) ·
   *   SSH 비밀번호는 로그인 한 번에 한 번만(sshCollect.js singlePasswordAttempt) · 공용 VM 단위 기록은 어느 방식도 받아들이지 않았을 때만.
   */
  const managers = new Map();
  const acct = createAcctRun({
    concurrency: s.concurrency, guard: gpuAuthGuard, stopDev: guestAccountStopDev, now: () => acctClock(),
    validate: (sc, m, cr, o) => validateGuestCreds(sc, m, cr, o),
    sessionOf: (id) => (id === vc.id ? c : null), managersOf: (id) => managers.get(id) || null,
    relogin: makeVcRelogin({ loadVcenterConfig, newClient: (x) => new VimSoapClient(x), vcAuthGuard, isVcAuthError, skipReason: directCollectSkipReason, managersOf: (id) => managers.get(id) || null }),
    credsOf: gpuStoredCredsOf,   // 17회차 R16-M2 ②: 저장 계정이 바뀐 VM 은 확인 후보에서 뺀다
    planned: planAccounts(cands.map((v) => ({ vcenterId: vc.id, v })), (t) => gpuCredsOf(s, vc.id, t.v)),
    regIds: registryIds(),
    hooks: {
      onCut: (kind, id, k, o = {}) => { if (o.own !== false) (diag.acctCut = diag.acctCut || []).push({ vcenterId: id, kind }); console.warn(`[gpu-guest] ${String(id).slice(0, 60)}: 같은 게스트 계정 거부가 이어져 그 계정을 끊었습니다(${kind}${o.own === false ? ' — 같은 계정을 쓰는 다른 실행의 거부' : ''}) — 계정 단위 정지 기록(포탈 전체 장부)`); },
      onVcStop: (id, k, o = {}) => { if (o.own !== false) diag.vcAcctStopped = true; console.warn(`[gpu-guest] ${String(id).slice(0, 60)}: 그 vCenter 에서 게스트 계정 거부(서로 다른 VM)가 이어져 그 vCenter 만 멈춥니다`); },
    },
  });
  /** 결과 행(상한 200) — 넘치면 싣지 않은 수를 센다(16회차 R-b 부탁 ② — 화면이 '표가 잘렸다' 를 말한다). */
  const pushRow = (row) => { if (diag.results.length < 200) diag.results.push(row); else diag.resultsOmitted = (diag.resultsOmitted || 0) + 1; };
  /** 계정 판정으로 건너뛴 VM — 진단 결과에 사유 한 줄(diag.acctSkippedVms 로 센다). */
  const acctSkip = (v, isWindows, creds, text, { unread = false } = {}) => {
    if (unread) diag.acctUnread = (diag.acctUnread || 0) + 1;   // 14회차 R14-L7: 못 읽음은 따로 센다(계정 판정의 건너뜀 수에 넣지 않음 — 화면 글이 둘을 따로 말한다)
    else diag.acctSkippedVms = (diag.acctSkippedVms || 0) + 1;
    // 17회차(약속 보강): 못 읽음 행은 표지 acctUnread(웹이 글 머리로 알아보지 않게) · 방식(method — Windows 조정 뒤)도 싣는다
    pushRow({ vm: v.name, host: v.host, vcenterId: vc.id, os: isWindows ? 'Windows' : 'Linux', account: `${creds.username}(${creds.source})`, method: resolveCollectMethod(s.collectMethod, isWindows), ok: false, acctSkipped: true, ...(unread ? { acctUnread: true } : {}), error: text });
  };
  try {
    managers.set(vc.id, await guestManagerRefs(c));
    /*
     * 17회차(사용자 결정 1 — 판정 대기가 실제로 확인을 얻게): 방식 'ssh' 로 도는 VM 가운데 ssh| 가 판정 대기인 VM 은 **나머지를 다 돈 뒤 하나씩** 본다.
     *   대기의 확인은 장부 자리(roomForCheck — 안에 있는 대상이 모두 거부해도 문턱 안)가 있을 때만 보내는데, 동시 수만큼 대상이 안에 있는 동안에는 자리가 없어
     *   폴마다 건너뛰어 대기가 끝나지 않았다(시험 '결정1 판정 대기'). 끝에 하나씩이면 안에 있는 것은 그 VM 하나다(다른 vCenter 의 폴이 같은 계정으로 겹치면 그만큼 — 그때는 다음 폴).
     *   보기만(peek) · 갈래 판정은 sshCollect sshHeldKindOf 하나.
     */
    const pendingSsh = (v) => {
      const cr = gpuCredsOf(s, vc.id, v);
      if (!cr || resolveCollectMethod(s.collectMethod, /windows/i.test(v.guestOS || '')) !== 'ssh') return false;
      const st = vmStopOf(gpuAuthGuard, gpuSshStopDev(vc.id, v.id, cr), { grant: false });
      return !!st && !st.unread && sshHeldKindOf(st.rec) === 'pending';
    };
    const later = new Set(cands.filter(pendingSsh));
    const runOne = async (v) => {
      const isWindows = /windows/i.test(v.guestOS || '');
      const creds = gpuCredsOf(s, vc.id, v);
      if (!creds) return;
      acct.periodic(vc.id, creds);   // 다시 시도하는 vCenter 면 첫 통함까지 한 번에 하나(줄)
      const g = acct.gateOf(creds);
      const release = await acct.acquire(g, vc.id);
      try {
      const pv = acct.periodic(vc.id, creds);
      if (pv.skip) {
        if (pv.unread) { diag.acctUnread = (diag.acctUnread || 0) + 1; return; }   // 정지 기록 파일을 못 읽음 — 인증 실패가 아니다(VM 단위 탐침이 판정)
        acctSkip(v, isWindows, creds, pv.kind === 'account' ? '같은 게스트 계정이 계정 단위로 멈춰(확인해도 거부 · 어디서도 통하지 않음) 주기 수집을 건너뜁니다 — 계정을 고치면 자동 재개합니다'
          : `같은 게스트 계정이 이 vCenter 에서 멈춰 주기 수집을 건너뜁니다${pv.spent ? '(다시 시도해도 거부 — 계정을 고친 뒤 확인하세요)' : `(멈춘 지 ${COOL_MIN}분 뒤 한 번 다시 시도합니다)`}`);
        return;
      }
      const bw = acct.blockedWhy(g, vc.id, creds);
      if (bw) {
        acctSkip(v, isWindows, creds, bw.why === 'vc-stopped' || bw.why === 'vc-cool' ? `같은 게스트 계정이 이 vCenter 의 서로 다른 VM 에서 거부돼 그 vCenter 만 멈췄습니다 — 이번 수집을 건너뜁니다(멈춘 지 ${COOL_MIN}분이 지나면 다시)`
          : bw.why === 'acct-cool' ? `같은 게스트 계정이 앞서 거부돼 멈춘 지 ${COOL_MIN}분이 안 되어 이번 수집을 건너뜁니다(같은 계정을 쓰는 다른 실행 · 도구가 멈췄을 수 있습니다)`
            : '같은 게스트 계정의 거부가 이어져 그 계정을 멈췄습니다 — 계정을 고치면 자동 재개합니다');
        return;
      }
      const moref = morefOf(v.id, vc.id);
      const dlHosts = dlByHost.get(v.host) || [];
      // Windows는 기본적으로 OpenSSH 서버가 없어 SSH 단독('ssh')이면 수집이 실패한다. Windows VM은
      // VMware Tools 게스트 작업(cmd.exe /c nvidia-smi.exe) 우선(auto)으로 자동 조정(리눅스는 그대로).
      const method = resolveCollectMethod(s.collectMethod, isWindows);
      const winAdjusted = isWindows && (s.collectMethod || 'auto') === 'ssh';
      // v2.590(감사 F2): 이 VM 의 게스트 계정이 인증 실패로 멈춰 있으면 주기 수집에서 건너뛴다(이 폴러는 주기
      //   전용이다 — 수동 확인은 설정 화면의 '게스트 테스트'). 비밀번호를 고치면 credHash 가 바뀌어 자동 재개.
      const guestAuthId = `vm|${vc.id}|${v.id}`;
      const credDev = { id: guestAuthId, username: creds.username, password: creds.password };
      // 14회차 R14-L7: VM 단위 정지는 공용 판정(acctGate vmStopOf — 세 도구와 같은 갈래). 정지 기록 파일을 못 읽는 동안의 정지는 인증 실패가 아니다 —
      //   예전에는 그것을 '인증 실패로 주기 수집 정지(0회)' 로 말하고 authStoppedVms 에 셌다(진단 acctUnread 는 닿지 않는 줄이었다).
      const vs = vmStopOf(gpuAuthGuard, credDev);
      if (vs?.unread) { acctSkip(v, isWindows, creds, '정지 기록 파일을 읽지 못해 이번 수집을 건너뜁니다 — 인증 실패가 확인된 것이 아닙니다(다음 수집이 다시 봅니다)', { unread: true }); return; }
      if (vs) {
        const gStop = vs.rec;
        pushRow({ vm: v.name, host: v.host, vcenterId: vc.id, os: isWindows ? 'Windows' : 'Linux', account: `${creds.username}(${creds.source})`, method, ok: false, authStopped: gpuStopView(gStop), error: `인증 실패로 주기 수집 정지(${gStop.attempts}회) — 비밀번호를 고치면 자동 재개합니다` });
        diag.authStoppedVms = (diag.authStoppedVms || 0) + 1;
        return;
      }
      console.log(`[gpu-guest]   → ${v.name} (${moref}) host=${v.host} 계정=${creds.username}(${creds.source}) OS=${isWindows ? 'Windows' : 'Linux'} 방식=${method}${winAdjusted ? '(Windows용 게스트작업 우선 조정)' : ''} dl후보=[${dlHosts.join(', ')}]`);
      let err = null;
      let authFail = null;   // v2.590: 자격증명 거부(게스트 작업 InvalidGuestLogin · SSH client-authentication)
      // 'ssh'=직접 SSH+nvidia-smi · 'auto'=게스트작업 먼저→실패 시 SSH(+VM별 성공 방식 학습) · 'guestops'=VMware Tools.
      // v2.606(LEFT2606-01): 저장된 고정 IP 는 그 VM 이 보고한 IP 일 때만 쓴다 — 아니면 핀을 버리고(VM 의 알려진 IP 로만
      //   시도) 사유를 진단에 남긴다. 저장 자격증명을 VM 이 보고한 적 없는 주소로 보내지 않는다(연결 테스트와 같은 판정).
      const pin = pinnedIpCheck(v, resolveVmIp(s, vc.id, v.id));
      if (!pin.ok) {
        diag.pinRejected = (diag.pinRejected || 0) + 1;
        console.warn(`[gpu-guest]   ${v.name}: 고정 IP 가 이 VM 의 알려진 IP(${pin.known.join(', ') || '없음'})가 아니라 쓰지 않습니다(저장 자격증명 보호)`);
      }
      // 13회차: 게스트가 계정을 받아들였나(결과가 왔거나 수락 뒤 오류 — 장부의 '통함') — 방식마다 본다.
      // 14회차: 방식을 나눠 든다 — R14-L2 확인 후보(ValidateCredentialsInGuest — VMware Tools 로 묻는다)는 게스트 작업으로 받아들인 VM 만(SSH 로만 되는 VM 은 확인이 판정 못 함으로 기운다).
      // 16회차(사용자 결정 2 · R14-L3 — 14회차 남긴 것 ① 을 닫음): SSH 는 **서버가 이 비밀번호를 받아들인 로그인**이면 받아들임이다(결과가 없어도 — sshCollect '접속됨' ·
      //   비밀번호를 받기 전에 받아 준 로그인은 아니다 — sshPwSent). SSH 먼저 차례에서 SSH 가 받아들이고 게스트 작업이 거부하면: 장부는 통함 · 게스트 작업의 거부는 vm| 기록(아래).
      let gAcc = false; let sAcc = false;
      const took = (via) => { if (via === 'ssh') sAcc = true; else gAcc = true; };
      // 16회차(반증 R15-L5 ⓐ): SSH 는 서버가 이 비밀번호(또는 키)를 받아들였을 때만 — 비밀번호를 받기 전에 받아 준 로그인(none 수락 등)의 결과는 싣되 장부의 통함 · 기록 지우기의 근거가 아니다
      const accepted = (via) => (x) => { if (x && (via !== 'ssh' || x.sshPwSent === true)) took(via); return x; };
      const failed = (via) => (e) => { if (via === 'ssh' ? (e?.sshConnected === true && e?.sshPwSent === true) : guestLogonAccepted(e)) took(via); return null; };
      const sshDev = gpuSshStopDev(vc.id, v.id, creds);
      let sshPausedNow = false;   // 이번 폴에서 이 VM 의 SSH 거부로 그 계정의 SSH 가 멈췄나(#C — 콘솔 한 줄)
      const viaSsh = async () => {
        const slot = await sshSlot(creds, v.id);   // 17회차 C-1: 이 프로세스에서 SSH 로 통한 VM 은 멈춤에서 뺀다
        if (!slot) { const e = new Error(SSH_ACCT_HELD_TEXT); e.sshAcctHeld = true; throw e; }
        try { const x = await collectVmGpuSsh(v, creds, { timeoutMs: s.timeoutMs, port: s.sshPort, preferIp: pin.ip }); slot.done(x?.sshPwSent === true ? 'ok' : ''); return accepted('ssh')(x); }
        catch (e) { sshPausedNow = slot.done(isGpuAuthError(e) ? 'rej' : (e?.sshConnected === true && e?.sshPwSent === true) ? 'ok' : ''); throw e; }
      };
      const viaGuestops = () => collectVmGpu(c, moref, creds, { isWindows, timeoutMs: s.timeoutMs, dlHosts }).then(accepted('guestops'));
      // 14회차 R14-M1 ②: 이 VM 에서 SSH 가 이 계정을 거부한 기록(ssh| — 이 계정 · 비밀번호)이 있으면 SSH 로 가지 않는다(폴마다 SSH 실패 로그온이 쌓이지 않게).
      //   16회차: 방식 'ssh' 에도(결정 2 로 그 방식에서도 ssh| 를 남긴다) · 같은 폴에서 같은 계정의 SSH 거부가 문턱에 닿았으면 그 계정의 SSH 를 식힘 동안 멈춤(#C — viaSsh 의 sshSlot).
      //   정지 기록 파일을 못 읽는 동안은 넘어가지 않는 쪽(못 읽음은 막음 — 보기만 · 탐침을 주지 않는다).
      // 17회차(사용자 결정 1 · 반증 R16-M1): ssh| 의 갈래(sshCollect sshHeldKindOf — 사유 머리) — 'confirmed' 확인 통함(SSH 만 막힘) · 'pending' 판정 대기(확인을 보내지 못함 —
      //   계정이 맞는지 모름) · 못 읽음은 갈래 없음(막는 쪽). 판정 대기면 방식 'ssh' 의 폴은 SSH 를 보내지 않고 게스트 작업 확인 하나만(아래 — 장부 자리가 있을 때만).
      const sshStop = vmStopOf(gpuAuthGuard, sshDev, { grant: false });
      const sshHeld = !!sshStop;
      const sshKind = sshStop && !sshStop.unread ? sshHeldKindOf(sshStop.rec) : null;
      const heldText = sshStop?.unread ? SSH_UNREAD_TEXT : sshKind === 'pending' ? SSH_PENDING_TEXT : SSH_HELD_TEXT;
      const gen0 = acct.begin(g, vc.id, creds);   // 이 대상을 시작할 때의 거부 세대 · 안에 있는 대상 +1(end 는 아래 finally)
      try {
      let r = null, usedMethod = method;
      let sshAuthFail = false;   // 이번 거부가 SSH 의 계정 거부인가(비밀번호를 보내 거부됨 — 14회차 ② · 16회차 결정 2 의 확인 대상)
      let pend = null;           // 17회차: 판정 대기의 확인 결과(confirmSshPending — 장부 손잡이 checkPending 이 셈)
      if (method === 'ssh') {
        if (sshKind === 'pending') {
          pend = await confirmSshPending(acct, g, { vcId: vc.id, vmId: v.id, moref, creds, client: c, authManager: managers.get(vc.id)?.authManager || null, toolsRunning: v.toolsStatus === 'RUNNING', gen: gen0 });
          err = pend.held === 'confirmed' ? `SSH: ${SSH_HELD_TEXT} · ${pend.note}` : pend.held === 'pending' ? `SSH: ${SSH_PENDING_TEXT} · ${pend.note}` : `SSH 가 그 계정을 거부한 VM 을 게스트 작업으로 확인 — ${pend.note}`;
        } else if (sshHeld) err = `SSH: ${heldText}`;
        else r = await viaSsh().catch((e) => { err = e.message; if (isGpuAuthError(e)) { authFail = e; sshAuthFail = true; } return failed('ssh')(e); });
      } else if (method === 'auto') {
        // 직전 성공 방식을 먼저(학습). 처음엔 게스트작업 → 실패하면 SSH 폴백. 추가 설정 없이 자동 수집.
        // Windows는 SSH 폴백이 대개 무의미(무sshd)하므로 항상 게스트작업 우선(학습된 ssh 무시).
        const order = ((!isWindows && learnedMethod.get(v.id) === 'ssh') ? ['ssh', 'guestops'] : ['guestops', 'ssh']).filter((m) => !(sshHeld && m === 'ssh'));
        // v2.583: 시도마다 사유를 따로 모은다. 예전에는 err 하나를 덮어써 **마지막 시도(대개 SSH 폴백)의
        // 사유만** 남았다 — Windows VM 은 sshd 가 없어 항상 'SSH 타임아웃' 이 찍히고, 정작 실패한
        // 게스트 작업(VMware Tools)의 원인이 로그·진단 어디에도 남지 않았다(중앙 저널 판독에서 확인).
        const tried = [];
        for (const m of order) {
          let mErr = '';
          r = await (m === 'ssh' ? viaSsh() : viaGuestops()).catch((e) => { mErr = e.message; if (isGpuAuthError(e)) { authFail = e; sshAuthFail = m === 'ssh'; } return failed(m)(e); });
          if (!(r && r.utilPct != null)) tried.push(`${m === 'ssh' ? 'SSH' : '게스트작업'}: ${mErr || 'nvidia-smi 결과 없음'}`);
          if (r && r.utilPct != null) {
            // 삭제된 VM의 키가 무한 누적되지 않도록 상한 — 넘으면 비우고 다시 학습(무해).
            if (learnedMethod.size > 20000) learnedMethod.clear();
            usedMethod = m; learnedMethod.set(v.id, m); break;
          }
          // v2.590(감사 F2): **자격증명 거부면 다른 방식으로 폴백하지 않는다** — 두 방식 모두 같은 게스트 계정이라
          //   결과가 같고, 폴백하면 실패 로그인이 주기마다 두 배가 된다(공용 계정이면 VM 50대 법인에서 1분에 100회).
          if (authFail) break;
        }
        // 17회차: 판정 대기를 이번 게스트 작업이 갈랐으면(받아들임 → 확인 통함 · 거부 → vm|) 그 글로 · 갈래가 그대로면 대기 글
        if (!(r && r.utilPct != null) && sshHeld && !(sshKind === 'pending' && authFail)) tried.push(`SSH: ${sshKind === 'pending' && gAcc ? SSH_HELD_TEXT : heldText}`);
        if (!(r && r.utilPct != null) && tried.length) err = tried.join(' / ');
      } else {
        r = await viaGuestops().catch((e) => { err = e.message; if (isGpuAuthError(e)) authFail = e; return failed('guestops')(e); });
      }
      if (!(r && r.utilPct != null) && err) console.warn(`[gpu-guest]   ✗ ${v.name}: ${err}`);
      // 16회차(사용자 결정 2 — 15회차 남긴 것 #A · #B): SSH 가 비밀번호를 받고 그 계정을 거부했는데 이번에 어느 방식도 계정을 받아들이지 않았으면 — sshd 가 그 계정만 막는 경우
      //   (AllowUsers · PermitRootLogin prohibit-password 등 — 비밀번호가 맞아도 거부)와 계정이 틀린 경우를 같은 VM 의 게스트 작업 확인(ValidateCredentialsInGuest — 사본 없이
      //   guestops.validateGuestCreds)으로 한 번 가른다 — 판정은 sshCollect confirmSshRejection 하나(게스트 테스트도 같은 함수). 장부 손잡이 channelRejected 가 그 SSH 거부를 먼저 세고
      //   (상한 표 그대로) 확인을 보내도 상한이 깨지지 않을 때만 보낸다:
      //   ⓐ 받아들임 → SSH 쪽 문제로만(ssh| — 장부의 거부 · vm| 아님 · 그 VM 은 확인한 통함) ⓑ 거부 → 장부의 거부 하나 더 + vm| ⓒ Tools 가 안 돼 확인하지 못함 → 지금처럼(장부의 거부 + vm|)
      //   보내지 않음(장부가 막음 · 자리 없음) → 장부의 거부(SSH)만 · 기록은 ssh|(게스트 작업이 거부한 적이 없다 — 다른 도구의 vm| 를 막지 않는다 · 결정 밖 판단).
      //   17회차(사용자 결정 1 · 반증 R16-M1): 그 ssh| 는 '판정 대기'(사유 머리 — sshHeldReason 'pending')다. 16회차에는 확인 통함과 같은 꼴이라 화면이 '계정은 맞다' 로 단정했다 —
      //   다음 폴이 SSH 없이 확인 하나만 보낸다(위 pendingSsh · confirmSshPending).
      let chk = null;
      if (sshAuthFail && !gAcc && !sAcc) {
        chk = await confirmSshRejection(acct, g, { vcId: vc.id, vmId: v.id, moref, creds, client: c, authManager: managers.get(vc.id)?.authManager || null, toolsRunning: v.toolsStatus === 'RUNNING', msg: err || authFail.message });
        err = `${err || authFail.message} · ${chk.note}`;
      }
      const valOk = chk?.logonOk === true || pend?.logonOk === true;
      const gRej = !!authFail && !sshAuthFail;   // 게스트 작업(VMware Tools)이 계정을 거부
      const logonOk = gAcc || sAcc || valOk;
      // 17회차(사용자 결정 1): 판정 대기의 갈래 — 받아들임(확인 · 이번 게스트 작업) → ssh| 를 확인 통함으로 · 거부(확인 · 이번 게스트 작업) → vm| 로 바꾸고 대기는 지운다 · 그 밖은 대기 그대로
      const pendOk = sshKind === 'pending' && (pend?.logonOk === true || gAcc);
      const pendRej = sshKind === 'pending' && (pend?.record === 'vm' || gRej);
      if (sshKind === 'pending' && !pendOk && !pendRej && method !== 'guestops') diag.sshPendingVms = (diag.sshPendingVms || 0) + 1;
      // v2.590: 자격증명 거부 → 이 VM 의 주기 수집을 멈춘다(조용히 멈추지 않는다 — 진단 결과에 `authStopped`).
      // 14회차 R14-M1 ②(반증 §B — 재현): 공용 VM 단위 기록(vm| — 다섯 도구가 읽는다)은 그 VM 의 게스트가 계정을 거부했을 때 — 16회차: 게스트 작업의 거부(SSH 먼저 차례에서
      //   SSH 가 받아들였어도 — 결정 2) · SSH 거부 뒤 게스트 작업 확인도 거부 · 확인하지 못함(ⓒ 지금처럼). SSH 만 거부했으면 SSH 전용 기록(ssh| — GPU 게스트 수집 · 게스트 테스트만 본다).
      let authRec = null;
      if (gRej || chk?.record === 'vm' || pend?.record === 'vm') {
        authRec = gpuAuthGuard.markAuthStopped(guestAuthId, credDev, err || authFail?.message || '게스트 계정 거부');
        diag.authStoppedVms = (diag.authStoppedVms || 0) + 1;
        console.warn(`[gpu-guest]   ${v.name}: 인증 실패로 주기 수집 정지(${authRec.attempts}회) — 비밀번호를 고치면 자동 재개합니다`);
      } else if (sshAuthFail) {
        // 17회차: 기록에 갈래 머리를 단다(확인 통함 · 게스트 작업이 받아들임 → 'confirmed' · 확인을 보내지 못함 → 'pending')
        const held = chk ? (chk.held || 'pending') : 'confirmed';
        const rec = markSshHeld(gpuAuthGuard, sshDev, authFail.message, held);
        console.warn(`[gpu-guest]   ${v.name}: SSH 가 이 계정을 거부해 이 VM 은 SSH 로 가지 않습니다(${held === 'pending' ? '게스트 작업 확인 대기 · ' : ''}${rec.attempts}회)`);
      }
      if (pendRej) gpuAuthGuard.clearAuthStop(sshDev.id, { verified: false });   // 판정 대기가 거부로 갈림 — vm| 로 바꾼다(사용자 결정 1 · 성공 신호가 아닌 정리)
      else if (pendOk) markSshHeld(gpuAuthGuard, sshDev, sshStop?.rec?.reason, 'confirmed');   // 판정 대기가 받아들임으로 갈림 — 확인 통함(SSH 만 막힘)
      if (sshPausedNow) console.warn(`[gpu-guest]   ${v.name}: 같은 계정의 SSH 거부가 이 수집에서 ${ACCT_THRESHOLD}대에 닿아 그 계정의 SSH 를 ${COOL_MIN}분 멈춥니다(계정 잠금 방지)`);
      if (gAcc || valOk || (sAcc && !gRej)) gpuAuthGuard.clearAuthStop(guestAuthId, { dev: credDev });   // 그 VM 의 게스트가 계정을 받아들였다(게스트 작업이 거부했으면 지우지 않는다) · main v3.130.1: 통한 자격을 넘긴다(못 읽는 동안 그 비밀번호만 연다)
      if (sAcc) gpuAuthGuard.clearAuthStop(sshDev.id, { dev: sshDev });   // SSH 로 통했다(기록이 없으면 쓰지 않는다)
      // 13회차: 포탈 전체 장부 — 받아들였으면 통함(근거 · 깨끗한 통함은 세대 규칙대로) · 아니고 계정 거부면 거부(서로 다른 VM 셈 · 문 · 확인 · 끊김)
      //   14회차 R14-L2: 확인 후보는 게스트 작업으로 받아들인 VM 만 — SSH 로만 통한 VM 은 통함(근거 없음 지우기 · 문)에는 쓰되 후보에는 넣지 않는다
      //   16회차: SSH 의 거부는 channelRejected 가 이미 넘겼다(확인 통함 포함) · 게스트 작업의 거부는 SSH 가 받아들였으면 장부에 넘기지 않는다(계정은 맞다 — 결정 2)
      if (gAcc || sAcc) acct.succeed(g, vc.id, gen0, creds, gAcc ? { vcId: vc.id, moref, creds, vmId: v.id } : null);
      else if (gRej) await acct.reject(g, vc.id, err || authFail.message, v.id);
      // 진단에 시도한 OS/계정·실제 사용 방식도 남긴다(인증 실패 시 식별 — 비번 제외).
      const osLabel = isWindows ? 'Windows' : 'Linux';
      const acctLabel = `${creds.username}(${creds.source})·${usedMethod}`;
      if (r && r.utilPct != null) {
        console.log(`[gpu-guest]   ✓ ${v.name}: util=${r.utilNA ? 'N/A(MIG)' : `${r.utilPct}%`} mem=${r.memUsedPct ?? '-'}% temp=${r.tempC ?? '-'}C gpus=${r.count}${r.gpuErrors > 0 ? ` · 응답 없음 ${r.gpuErrors}장` : ''}`);
        // v2.593(감사 DATA-02): MIG 모드로 GPU 단위 사용률이 없으면(utilNA) 파서가 0 을 채운다 — 그 0 을 그대로 저장하면
        //   '사용률 0%(유휴)' 가 되어 호스트 대표값·평균을 끌어내린다. 사용률은 null + utilNA 로 싣고 호스트 대표값에서 뺀다.
        // v2.650: 메모리 절대량(MB)·온도(℃, 가장 뜨거운 GPU)·읽은 GPU 수도 싣는다 — 호스트 상세·GPU 모니터링의 할당/사용/온도.
        // v2.769(점검 R4-D5-3): 일부 GPU 가 '응답 없음'(fallen off bus 등)이면 파서가 gpuErrors 로 세는데 예전에는 어디에도 싣지 않아
        //   2장 중 1장이 죽은 VM 이 'GPU 1장 정상' 으로 보였다. 레코드·진단에 싣고 화면이 'N장 응답 없음' 을 말한다(0 이면 0).
        const gpuErrors = Number.isFinite(r.gpuErrors) && r.gpuErrors > 0 ? Math.floor(r.gpuErrors) : 0;
        vms.push({ vmId: v.id, host: v.host, vcenterId: vc.id, utilPct: r.utilNA ? null : r.utilPct, utilNA: !!r.utilNA, memUsedPct: r.memUsedPct, memUsedMB: r.memUsedMB ?? null, memTotalMB: r.memTotalMB ?? null, tempC: r.tempC ?? null, gpus: r.count, gpuErrors });
        if (!r.utilNA) { const arr = byHost.get(v.host) || []; arr.push(r.utilPct); byHost.set(v.host, arr); }
        pushRow({ vm: v.name, host: v.host, vcenterId: vc.id, os: osLabel, account: acctLabel, method, ok: true, util: r.utilNA ? null : r.utilPct, utilNA: !!r.utilNA, mem: r.memUsedPct ?? null, temp: r.tempC ?? null, gpus: r.count, gpuErrors });
      } else {
        pushRow({ vm: v.name, host: v.host, vcenterId: vc.id, os: osLabel, account: acctLabel, method, ok: false, error: err || 'nvidia-smi 결과 없음(stdout 비어있음)', ...(authRec ? { authStopped: gpuStopView(authRec) } : {}), ...(sshStop?.unread ? { sshUnread: true } : {}), ...(sshKind === 'pending' && !pendOk && !pendRej && method !== 'guestops' ? { sshPending: true } : {}) });
      }
      } finally {
        try { await acct.end(g, vc.id); } catch (e2) { console.warn('[gpu-guest] 계정 상태 끝 처리 실패:', e2?.message || e2); }
      }
      } finally { release(); }
    };
    await poolSettled(cands.filter((v) => !later.has(v)), s.concurrency, runOne);
    if (later.size) await poolSettled([...later], 1, runOne);
  } finally { acct.close(); await c.logout().catch(() => {}); }
  // 호스트 사용률 = 그 호스트 GPU VM들의 최댓값(대표).
  const hosts = [];
  for (const h of snap.hosts || []) {
    if (h.vcenterId !== vc.id) continue;
    const arr = byHost.get(h.name);
    if (arr && arr.length) hosts.push({ hostId: h.id, utilPct: Math.max(...arr) });
  }
  diag.stage = '완료'; diag.collected = vms.length;
  console.log(`[gpu-guest] ${vc.id} 수집 완료: 호스트=${hosts.length} · VM=${vms.length}`);
  return { hosts, vms, diag };
}

async function pollOnce() {
  if (running) return;
  running = true;
  pollSeq += 1;   // 16회차 #C: '같은 폴' 의 셈(계정마다 ssh| 수)
  try {
    if (isStopped()) { lastRun = { at: Date.now(), skipped: '긴급중단' }; return; }
    const s = loadGpuGuestSettings();
    const snap = store.get();
    const mock = snap.source === 'mock';
    // v2.653: 데모(mock)는 설정 없이도 전 법인에 합성 게스트 값을 채운다 — 예전에는 설정을 켜야만 채워져 데모 화면의
    //   온도·메모리·VM 동작이 전부 비어 있었다. 실데이터 경로(live)는 바뀌지 않는다(설정이 꺼져 있으면 그대로 건너뛴다).
    const demoAll = mock && !(s.enabled && Object.values(s.vcenters || {}).some((v) => v && v.enabled));
    if (!s.enabled && !demoAll) { lastRun = { at: Date.now(), skipped: '비활성' }; return; }
    const enabledIds = demoAll ? (snap.vcenters || []).map((v) => v.id).filter(Boolean) : Object.entries(s.vcenters).filter(([, v]) => v.enabled).map(([id]) => id);
    if (!enabledIds.length) { lastRun = { at: Date.now(), skipped: '대상 법인 없음' }; return; }

    const reg = mock ? [] : (loadVcenterConfig().vcenters || []);
    let collectedHosts = 0; let collectedVms = 0; let errors = 0;
    const diags = [];
    // v2.606(EDGE2606-01): 이번 폴에서 **읽지 못한** vCenter(인벤토리 미수집·인증 정지·로그인 실패·미등록·예외).
    //   엣지 push 보류(gpuGuestPushWithhold)가 이것을 보고 '전부 읽은 폴' 에만 중앙 목록을 교체한다.
    const unreadVcenters = [];
    // v2.733(C4-01): 직접 수집 대상이 아니라 로그인하지 않은 vCenter({vcId, why, remoteAgent?}) — 조용히 빼지 않는다.
    const skippedVcenters = [];

    await poolSettled(enabledIds, Math.min(4, enabledIds.length), async (vcId) => {
      try {
        let result;
        if (mock) result = pollMock(snap, vcId);
        else {
          // 차례가 온 순간의 등록부로 — 앞 vCenter 의 수집이 길면 주기 시작 때의 목록은 옛 접속처일 수 있다(그 거부가 새 주소까지 멈췄다 — 재현). 못 읽었으면 시작 때의 목록으로.
          const regNow = loadVcenterConfig();
          const vc = (regNow.readError ? reg : regNow.vcenters || []).find((x) => x.id === vcId);
          if (!vc) { unreadVcenters.push({ vcId, reason: 'vCenter 미등록' }); diags.push({ vcId, at: Date.now(), stage: 'vCenter 미등록(vcenters.json)', counts: {}, results: [], error: '이 agent의 vcenters.json에 해당 id가 없음' }); return; }
          // v2.733(C4-01): site·비활성·점검중은 로그인 전에 거른다(인벤토리 판정·인증 정지보다 먼저 — 등록부가 진실의 원천).
          const why = directCollectSkipReason(vc);
          if (why) {
            const sk = skippedVcenterDiag(vc, why);
            skippedVcenters.push({ vcId, why, ...(why === 'site' ? { remoteAgent: sk.diag.remoteAgent } : {}) }); // remoteAgent 는 콘솔 줄에만(lastRun 에는 싣지 않는다 — 아래)
            if (sk.unread) unreadVcenters.push({ vcId, reason: sk.unread });
            diags.push(sk.diag);
            return;
          }
          result = await pollLive(snap, vc, s);
        }
        if (result.unread) unreadVcenters.push({ vcId, reason: String(result.unread) });
        setGuestGpu(result);
        if (result.diag) diags.push(result.diag);
        collectedHosts += result.hosts.length; collectedVms += result.vms.length;
      } catch (e) { errors++; console.warn(`[gpu-guest] ${vcId} 수집 실패: ${e.message}`); unreadVcenters.push({ vcId, reason: '예외' }); diags.push({ vcId, at: Date.now(), stage: '예외', counts: {}, results: [], error: e.message }); }
    });

    // 3주기 이상 갱신 안 된 항목 정리 — v2.743(LEFT-02): **이 폴러가 넣은 로컬 항목(agent 없음)만**. 엣지가 push 한 항목은
    //   이 노드의 폴 주기와 무관하게 오므로(엣지 push 간격·첫 폴 보류·전송 실패) 독립 GC(gpu/store.js runGuestGpuGc)가 그 엣지 주기로 정리한다.
    pruneGuestGpu(s.pollIntervalMs * 3 + 30_000, { localOnly: true });
    // v2.590: 인증 실패로 주기 수집이 멈춘 VM·vCenter 수를 함께 싣는다(설정 화면이 '멈췄다' 를 말한다).
    const authStoppedVms = diags.reduce((a, d) => a + (d.authStoppedVms || 0), 0);
    // 13회차(사용자 결정 1): 포탈 전체 장부(같은 계정의 끊김 · 그 vCenter 멈춤 · 식힘 · 계정 기록)로 건너뛴 VM 수 — 0 이면 싣지 않는다(예전 상태 모양 그대로)
    const acctSkippedVms = diags.reduce((a, d) => a + (d.acctSkippedVms || 0), 0);
    const vcAuthStopped = diags.filter((d) => d.authStopped).map((d) => d.vcId);
    // v2.733(C4-01): 건너뛴 vCenter 는 개수·사유를 상태에 싣고, 콘솔에는 그 집합이 바뀔 때(또는 10분에 한 번)만 남긴다.
    //   담당 엣지 이름은 진단(전체 범위 전용 라우트)·콘솔에만 — 상태(lastRun)는 설정 화면이 범위 계정에도 주므로 싣지 않는다.
    skippedVcenters.sort((a, b) => String(a.vcId).localeCompare(String(b.vcId)));
    const skippedCounts = skippedCountsOf(skippedVcenters.map((x) => ({ why: x.why })));
    if (skippedVcenters.length) {
      const line = skippedVcenters.map((x) => `${x.vcId}(${x.why === 'site' ? `엣지 위임 → ${x.remoteAgent || '담당 엣지 미지정'}` : x.why === 'disabled' ? '비활성' : x.why === 'maintenance' ? '점검중' : x.why})`).join(', ');
      if (_skipLog('skipped', line)) console.log(`[gpu-guest] 직접 수집 대상이 아닌 vCenter ${skippedVcenters.length}곳은 로그인하지 않습니다: ${line}`);
    }
    lastRun = { at: Date.now(), mode: mock ? 'mock' : 'live', vcenters: enabledIds.length, hosts: collectedHosts, vms: collectedVms, errors, overlay: guestGpuCounts(), authStoppedVms, ...(acctSkippedVms ? { acctSkippedVms } : {}), ...(vcAuthStopped.length ? { vcAuthStopped } : {}), unreadVcenters, skippedVcenters: skippedVcenters.slice(0, 64).map(({ vcId, why }) => ({ vcId, why })), skippedCounts };
    lastDiag = { at: Date.now(), mode: mock ? 'mock' : 'live', vcenters: diags };
  } finally { running = false; }
}

/** 한 주기 실행(타이머와 같은 재진입 가드를 공유한다 — 진행 중이면 그대로 돌아간다). v2.733: 테스트·수동 확인용. */
export function pollGpuGuestOnce() { return pollOnce(); }

export function gpuGuestStatus() {
  const s = loadGpuGuestSettings();
  return { enabled: s.enabled, pollIntervalMs: s.pollIntervalMs, monitored: Object.values(s.vcenters).filter((v) => v.enabled).length, lastRun, overlay: guestGpuCounts() };
}

/** 마지막 수집 진단(선별 깔때기 + VM별 성공/실패·에러) — 웹 '수집 진단'에서 사용. */
export function getGpuGuestDiag() { return lastDiag; }

export function rescheduleGpuGuestPoller() {
  if (timer) clearInterval(timer);
  const { pollIntervalMs } = loadGpuGuestSettings();
  timer = setInterval(() => pollOnce().catch(() => {}), pollIntervalMs);
  timer.unref?.();
  return pollIntervalMs;
}

export function startGpuGuestPoller() {
  setTimeout(() => pollOnce().catch((e) => console.error('[gpu-guest] 폴 실패:', e.message)), 18_000).unref?.();
  const { pollIntervalMs } = loadGpuGuestSettings();
  // v2.591 L9: 기동 스태거 전 reschedule 이 먼저 왔으면 그 interval 을 지운다(게스트 로그인 주기가 두 벌이 되지 않게).
  if (timer) clearInterval(timer);
  timer = setInterval(() => pollOnce().catch(() => {}), pollIntervalMs);
  timer.unref?.();
  console.log(`[gpu-guest] poller started (every ${Math.round(pollIntervalMs / 1000)}s)`);
}

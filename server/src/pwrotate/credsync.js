/**
 * pwrotate/credsync.js — 포탈이 수집에 쓰려고 **저장해 둔 계정**의 사용처 찾기 · 검증 뒤 자동 갱신(2026-12-16 사용자 결정 '자동 갱신').
 *
 *  · 갱신은 **검증된 뒤에만**, 그리고 저장된 계정 이름이 바꾼 계정과 **같을 때만** 한다(다른 계정의 저장 값을 건드리지 않는다).
 *  · VM: 게스트 수집 계정(gpu-guest). vCenter 공용 계정으로 쓰던 VM 이면 공용 값을 바꾸지 않고(다른 VM 이 아직 옛 값이다) **그 VM 전용 계정**으로 적는다.
 *  · 물리 Linux: 베어메탈 스토리지 등록부(bmstor). iDRAC: iDRAC 등록부. ESXi 로컬 계정은 포탈에 저장하는 곳이 없다.
 *  · **등록 줄의 지금 주소가 회차를 만들 때의 주소일 때만** 갱신한다(v3.141 재현: 회차를 만든 뒤 그 줄을 다른 서버로 고치면 새 비밀번호가 그 다른 서버의 저장 비밀번호를 덮었다). 중앙은 법인과
 *    실행하는 곳도 견준다: **둘 다** 달라졌으면 다른 망에서 본 같은 사설 주소다(`movedCode` — 기록 번호와 같은 규칙 `records.sameServer`).
 *  · 같은 서버를 가리키지만 이 회차가 **적지 않는 저장 자리**(여럿이 함께 쓰는 공통 계정 · 엣지가 바꾸는 서버를 이 포탈에도 등록해 둔 줄 · 주소가 다른 기록의 줄)는 대신 고치지 않는다 — 값이 다르면 사람에게
 *    알린다(`storeView().others` · unsaved.js).
 *  · 저장은 각 등록부의 기존 저장 함수로(원자적 쓰기 · 봉인 규약을 그대로 탄다). 실패는 던지지 않고 사유로 돌려준다 — 서버의 비밀번호는 이미 바뀌었고
 *    원장에 있다. 호출한 쪽이 '저장 계정 갱신 실패' 를 대상에 남겨 사람이 보게 한다.
 *  · **공통 계정**(여러 서버가 함께 쓰는 저장 값 — 법인 공통 credRef · 계층 지정 · iDRAC 스캔 대역 계정)은 서버 한 대의 검증으로 바꾸지 않는다. 회차를 닫을 때
 *    `syncSharedForOp` 이 본다(v3.94 — 사용자 결정 '권장안'): 회차가 **단일 비밀번호** 방식이고, 그 계정을 쓰는 서버가 **전부** 이 회차에서 검증됐고(같은 계정 이름),
 *    그 새 값이 전부 같을 때만 갱신한다. 하나라도 다르거나 검증되지 않았으면 건드리지 않고 '낡게 된 공통 계정' 으로 센다(값 · 지문은 싣지 않는다).
 *    v3.118(사용자 결정 '작전 단위로'): '검증됐다' 는 **같은 작전 이름(campaign)의 회차 전체**로 본다 — 같은 작전을 법인별 회차로 나눠도 마지막 회차를 닫을 때 갱신된다.
 *    닫는 회차가 그 계정을 쓰는 서버를 **하나라도 직접 검증했을 때만** 본다(아래 `syncSharedForOp` 의 주석).
 *    OS 공통 계정의 쓰기는 서버 접속 화면과 **같은 길**(sshaccess `saveAccountChecked` — 그 계정을 쓰는 서버 한 대로 먼저 로그인 · 판 · 정지 풀기)로만 한다 —
 *    서버 쪽 승인 · 표지(inherit · credRef · addrOnly)는 건드리지 않는다. 스캔 대역은 `saveScanRanges`(대역 · 엣지 · 계정이 그대로라 실행 이력이 남는다).
 *  · **이 서버만의 비밀번호**(회차의 `splitShared` — pwrotate/splitShared.js · 등록부 `splits`): 서버마다 다른 값을 넣는 회차는 바꾸기 전에 공통 계정으로 붙는 서버마다 줄을 하나 둔다(참조는 그대로).
 *    여기서는 그 줄이 ‘이 서버의 저장 자리’ 다(`placeOf`) — 새 값은 줄에만 적고 공통 계정의 저장 값은 바꾸지 않는다. 그런 서버는 공통 비밀번호를 쓰지 않으므로 공통 계정 갱신의 ‘쓰는 서버’ 도 아니다(`sharedPass`).
 *  · 서버 등록부의 저장 자리는 대상 번호가 아니라 **주소**로 찾는다(`bmFinder`): 비밀번호는 서버의 것이라, VM 통로로 바꾸거나 같은 주소가 두 번 등록돼 있으면 그 주소의 등록 항목이 모두 새 값을 가져야 한다
 *    (번호로만 찾던 판은 나머지 항목이 옛 공통 비밀번호를 계속 보내 공통 계정 전체를 멈췄다 — 재현).
 *  · **법인 엣지의 등록부**(v3.94): 위임 실행(edge:<agent>) 대상이 검증되면 엣지 워커가 `syncEdgeStored` 로 **자기 등록부의 같은 주소 항목**을 갱신한다 — 판정은 중앙과
 *    같은 함수(`ownEntryCode`). 새 값은 엣지가 그 묶음에서 이미 메모리에 가진 것만 쓴다(따로 내려보내지 않는다). 요약(수 · 사유 코드)만 중앙으로 간다.
 *  · **데모(가짜 통로)의 결과로는 어디에도 쓰지 않는다**(v3.141 반증 D-13 — demoMode.js): 데모 회차의 '검증됨' 은 서버에 접속한 것이 아니다. 예전에는 등록부의 실제 비밀번호를 가짜 새 값으로 덮었다.
 *  · 정직한 한계: 포탈 **밖**에서 그 계정을 쓰는 곳(백업 · 모니터링 · 스크립트)은 찾지 못한다.
 */
import { otherUnit, tagKey } from '../bmusage/commonTag.js';
import { CREDSYNC_REASONS, isHeldCode } from './sanitize.js';
import { accountKey } from './classify.js';
import { forgetOldKeys } from './acctHold.js';
import { guestDuty, placeFinder, recordFinder, siteOf } from './targets.js';
import { samePlace, sharesName, spotOfRow } from './records.js';
import { keyReady } from './vault.js';
import { noteRunStart, noteRunEnd, runningPwrotateWork } from './inflight.js';
import { demoChannelsInUse } from './demoMode.js';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { config } from '../config.js';
import { createYielder } from '../util/timeSlice.js';
import { registerExitFlush } from '../util/exitFlush.js';
import * as L from './ledger.js';
import { addrKey } from '../bmusage/onboard/bindRule.js';
import { bmcFinder, bmFinder, bmKey, holdsBack, hostKey, regOf, sameAddr } from './storeEntry.js';
import { isInherited } from '../keyvault/kinds.js';

const lc = (v) => String(v ?? '').trim().toLowerCase();
/**
 * 같은 계정인가(순수) — 이름의 대소문자는 **Windows 만** 가리지 않는다(실행기 · 원장과 같은 판정 `classify.accountKey`).
 * 왜(v3.141 반증 B-7 — 재현): Linux 의 'Admin' 을 바꾼 회차가, 이름이 'admin' 으로 저장된 **다른 계정**의 비밀번호를 새 값으로 덮었다. iDRAC 도 글자 그대로다 — 장비에서 바꿀 계정을 그렇게 찾는다(`chIdrac`).
 */
const sameName = (win, a, b) => { const k = (v) => accountKey(win ? 'windows' : '', String(v ?? '').trim()); return k(a) === k(b); };

/* ── 게스트 계정의 VM 전용 항목 모아 쓰기(v3.95 반증 2회차 N1 — 엣지 배포 사본 · v3.116 점검 B1 — 중앙 자기 설정 · 엣지 로컬 설정까지) ──
 * 게스트 설정 저장소는 **파일 하나를 통째로** 읽고 · 다시 봉인해 fsync 한다. 검증 한 건마다 쓰면:
 *  · 엣지 배포 사본(`setAssignedGpuGuest` — 모든 엣지의 사본이 한 파일): 675KB 에서 건당 23~31ms 동기(N1 실측) + 쓸 때마다 엣지가 사본 전체를 다시 받는다.
 *  · 중앙 자기 설정 · 엣지 로컬 설정(`saveGpuGuestSettings`): 공용 값이 대부분 갱신되지 않아 전용 항목이 지워지지 않고 쌓인다 — 건당 평균 8ms(빈 파일) → 145ms(2,000개)
 *    → 327ms(8,000개). VM 8,000대 회차면 이벤트 루프가 누적 수십 분 막힌다(B1 실측 — 'v3.95 알고 남긴 것' 의 기준선은 빈 파일이었다).
 * 그래서 **저장소마다** 잠깐 모아 한 번에 쓴다(저장소 = 이 포탈의 게스트 설정 'local' · 엣지별 배포 사본 'edge:<agent>').
 *  · 넣을 때의 판정(계정 이름이 같다 · Windows VM 이 Linux 공용 계정으로 풀린 조합이 아니다)은 그대로이고, **쓸 때 방금 읽은 설정으로 한 번 더** 본다
 *    (모으는 사이 사람이 그 VM · vCenter 의 계정을 바꿨으면 적지 않는다 — 옛 이름 · 새 값으로 덮지 않는다).
 *  · 값은 그동안 메모리에만 있다(파일 · 로그 없음). 정상 종료는 `exitFlush` 가 먼저 쓴다. SIGKILL · 정전이면 그 항목은 저장소에 없다 — 서버의 값은 원장에 있다.
 *  · 기다리는 동안은 업그레이드 대기 목록에 있다(`edge-copy` — 자동 재시작이 끼어들어 항목을 잃지 않게).
 *  · 회차를 닫을 때(`syncSharedForOp`) · 엣지 워커가 묶음을 끝낼 때(`syncEdgeStored`)는 먼저 비운다.
 *  · **쓰기 실패**(B5): 그 저장소의 묶음을 다음 비우기에 다시 넣는다(시도 `FLUSH_TRIES` 회 — 넘으면 버리고 센다). 실패 수는 **회차별로** 세어 그 회차의 닫기 요약에만 싣는다
 *    (예전의 전역 수는 먼저 닫힌 무관한 회차 요약에 실렸다). 회차를 모르는 항목('' — 호출부가 opId 를 주지 않았다)은 다음에 닫는 OS 회차가 가져간다. 값 · 계정 이름은 세지 않는다.
 */
const FLUSH_MS = 1500;
const FLUSH_TRIES = 3;
const FLUSH_NOTE = 'edge-copy';
const LOCAL = 'local';
const pendingStores = new Map();   // 저장소 id → { kind:'local'|'edge', agent, mod, resolve, tries, vcenters: { vcId: { vmId: { account, value, isWin, opId } } } }
const copyFailed = new Map();      // 회차 id('' = 모름) → { local:number, edge:number }
let flushTimer = null;
const armFlush = () => { if (flushTimer) return; noteRunStart(FLUSH_NOTE, 'copy'); flushTimer = setTimeout(() => { flushGuestCopies(); }, FLUSH_MS); flushTimer.unref?.(); };
function queueGuestVm(id, store, vcId, vmId, item) {
  let p = pendingStores.get(id);
  if (!p) { p = { ...store, tries: 0, vcenters: Object.create(null) }; pendingStores.set(id, p); }
  if (!p.vcenters[vcId]) p.vcenters[vcId] = Object.create(null);
  p.vcenters[vcId][vmId] = item;
  armFlush();
}
const pendingCount = (p) => { let n = 0; for (const vms of Object.values(p.vcenters)) n += Object.keys(vms).length; return n; };
/** 저장소 하나를 쓴다. 쓴 항목 수(0 = 쓸 것이 없었다). 못 읽은 저장소 · 쓰기 실패는 던진다(던졌으면 파일도 메모리도 앞의 값이다 — 배포 사본의 저장이 되돌린다). */
function writeStore(p) {
  const now = p.kind === LOCAL ? p.mod.gpuGuestSettingsNow() : null;   // 로컬은 방금 읽은 결과의 상태다(한 번 읽는다)
  const cur = now ? now.settings : p.mod.getAssignedGpuGuest(p.agent); const le = now ? now.error : p.mod.gpuGuestConfigLoadError?.();
  if (le) throw Object.assign(new Error('unreadable'), { code: 'settings-unreadable' });   // 못 읽은 설정을 '그 vCenter 가 없다' 로 읽고 버리지 않는다
  const vcenters = {}; let n = 0;
  for (const [vcId, vms] of Object.entries(p.vcenters)) {
    if (!cur?.vcenters?.[vcId]) continue;   // 모으는 사이 그 vCenter 가 빠졌으면 적지 않는다(빈 vCenter 항목을 만들지 않는다)
    const out = {};
    for (const [vmId, it] of Object.entries(vms)) {
      const c = guestUse(p.resolve, cur, vcId, vmId, it.isWin, it.account);
      if (!c) continue;   // 넣을 때와 같은 판정을 방금 읽은 설정으로
      if (c.password === it.value) continue;   // 이미 그 값으로 풀린다(재검증 · 공용 값이 먼저 새 값이 됐다) — 공용 값과 같은 전용 항목을 만들면 뒤에 공용 값을 고쳐도 그 VM 에 닿지 않는다
      out[vmId] = { username: c.username, password: it.value }; n += 1;
    }
    if (Object.keys(out).length) vcenters[vcId] = { vms: out };
  }
  if (!n) return 0;
  if (p.kind === LOCAL) p.mod.saveGpuGuestSettings({ vcenters }); else p.mod.setAssignedGpuGuest(p.agent, { vcenters });
  return n;
}
/** 한 번 비운다. @returns {{written:number, failed:Set<string>}} written = 쓴 저장소 수 · failed = 이번에 쓰지 못한 저장소 id */
function flushOnce() {
  if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
  const batch = [...pendingStores]; pendingStores.clear();
  localMemo = null;
  let written = 0; const failed = new Set();
  for (const [id, p] of batch) {
    try { if (writeStore(p) > 0) written += 1; }
    catch {
      failed.add(id); p.tries += 1;
      if (p.tries < FLUSH_TRIES) {
        // 다음 비우기에 다시 — 그 사이 같은 VM 에 새로 넣은 항목이 이긴다
        const q = pendingStores.get(id);
        if (!q) pendingStores.set(id, p);
        else { q.tries = Math.max(q.tries, p.tries); for (const [vcId, vms] of Object.entries(p.vcenters)) { if (!q.vcenters[vcId]) q.vcenters[vcId] = Object.create(null); for (const [vmId, it] of Object.entries(vms)) if (!q.vcenters[vcId][vmId]) q.vcenters[vcId][vmId] = it; } }
      } else {
        for (const vms of Object.values(p.vcenters)) for (const it of Object.values(vms)) { const k = String(it.opId || ''); const c = copyFailed.get(k) || { local: 0, edge: 0 }; c[p.kind === LOCAL ? 'local' : 'edge'] += 1; copyFailed.set(k, c); }
        console.warn(`[pwrotate] 게스트 계정의 VM 전용 항목 ${pendingCount(p)}건을 ${p.kind === LOCAL ? '게스트 설정' : '엣지 배포 사본'}에 쓰지 못했습니다(${FLUSH_TRIES}회 시도 — 값은 원장에 있습니다)`);
      }
    }
  }
  if (pendingStores.size) armFlush(); else noteRunEnd(FLUSH_NOTE);
  return { written, failed };
}
/** 모아 둔 항목을 저장소마다 한 번에 쓴다. 던지지 않는다. @returns {number} 쓴 저장소 수 */
export function flushGuestCopies() { return flushOnce().written; }
/** 예전 이름(v3.95 — 엣지 배포 사본만 모으던 때). 같은 함수다. */
export const flushEdgeGuestCopies = flushGuestCopies;
/** 남김없이 비운다 — 실패한 묶음은 시도 상한까지 이어서 다시 써 보고, 그래도 안 되면 버리고 센다(회차 닫기용). */
function flushGuestCopiesFinal() { for (let i = 0; i < FLUSH_TRIES && pendingStores.size; i += 1) flushOnce(); }
/** 이 회차의 쓰기 실패 수를 가져간다(가져가면 지운다). */
function takeCopyFailed(opId) { const k = String(opId || ''); const c = copyFailed.get(k); copyFailed.delete(k); return c || { local: 0, edge: 0 }; }
registerExitFlush('pwrotate-guest-copies', () => { flushOnce(); });   // 정상 종료 · 수동 업그레이드에서 모아 둔 항목을 잃지 않는다(쓰기는 전부 동기)
export function _resetGuestCopyQueueForTest() { if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; } pendingStores.clear(); copyFailed.clear(); localMemo = null; noteRunEnd(FLUSH_NOTE); }

/* 이 포탈의 게스트 설정(과 읽기 오류)을 물을 때마다 다시 읽지 않는다(B1 — 읽기도 파일 전체 복호다 · 오류만 따로 묻던 판은 VM 한 대마다 파일 전체를 다시 풀었다 — 재현: 항목 8,000개에서 재검증이 대당 0.1~0.2초씩 멈췄다). 파일이 바뀌면(원자적 쓰기 = 새 inode · 시각 · 크기) 다시 읽고,
 * 비울 때 · 잠깐 뒤에 잊는다(평문 계정을 오래 들고 있지 않는다). 파일 이름은 gpu/settings.js 의 것 — 상태만 본다(읽기 · 쓰기는 그 모듈의 함수로만). */
let localMemo = null; let memoTimer = null;
const GUEST_FILE = () => path.join(config.configDir, 'gpu-guest.json');
/** @returns {{settings:object, error:object|null}} */
function localGuest(G) {
  let key;
  try { const st = fs.statSync(GUEST_FILE()); key = `${st.ino}:${st.mtimeMs}:${st.size}`; } catch (e) { key = e?.code === 'ENOENT' ? 'none' : null; }
  if (key == null) { localMemo = null; return G.gpuGuestSettingsNow(); }   // 상태를 못 읽으면 기억하지 않는다
  if (!localMemo || localMemo.key !== key) {
    localMemo = { key, now: G.gpuGuestSettingsNow() };
    if (memoTimer) clearTimeout(memoTimer);
    memoTimer = setTimeout(() => { memoTimer = null; if (!flushTimer) localMemo = null; }, FLUSH_MS); memoTimer.unref?.();
  }
  return localMemo.now;
}

const SHARED_TEXT = Object.freeze({
  'shared-cred': '공통 계정으로 접속하는 서버 — 공통 계정의 저장 값은 바꾸지 않았습니다',
  'ssh-key': 'SSH 키로 접속하는 서버 — 저장 비밀번호가 없습니다',
  inherit: '계층 지정 계정을 물려받는 서버 — 물려받는 계정의 저장 값은 바꾸지 않았습니다',
  'addr-only': '주소만 등록한 서버 — 저장 비밀번호가 없습니다',
  'no-password': '저장 비밀번호가 없는 서버',
  // 메모는 ' · ' 로 이어 붙이고 다시 나눈다 — 이 표의 문구에 그 글자를 쓰지 않는다
  'address-changed': '등록된 접속 주소나 포트가 회차를 만들 때와 다름 — 비밀번호를 바꾼 장비와 다른 서버일 수 있어 저장 값은 그대로 둡니다',
  'edge-moved': '이 VM 의 vCenter 를 맡지 않는 엣지에 남은 게스트 계정 설정 — 새 비밀번호를 적지 않습니다. 쓰지 않는 설정이면 설정 › GPU 게스트 수집에서 그 엣지 앞 설정의 이 vCenter 계정을 비우세요',
  'unit-changed': '장비가 알려 준 서비스 태그가 회차를 만들 때와 다름 — 그 주소에 다른 장비가 들어와 저장 값은 그대로 둡니다',
  'place-changed': '등록된 법인과 실행하는 곳이 회차를 만들 때와 다름 — 같은 주소의 다른 서버일 수 있어 저장 값은 그대로 둡니다. 같은 서버이면 원장의 값을 직접 넣으세요',
});

/** 서버 등록부 항목이 '이 서버만의 저장 비밀번호' 가 아닌 사유 **코드**(없으면 ''). 순수 — 중앙 · 엣지가 같은 판정을 쓴다. */
export function bmSharedCode(sv, inheritActive) {
  if (!sv) return '';
  if (String(sv.credRef || '').trim()) return 'shared-cred';
  if (String(sv.keyRef || '').trim()) return 'ssh-key';
  if (inheritActive(sv)) return 'inherit';
  if (sv.addrOnly === true) return 'addr-only';
  if (sv.vaultIssue) return '';   // 키볼트: 값을 못 읽었을 뿐 이 서버만의 비밀번호다 — 갱신을 시도한다(저장소를 못 읽으면 저장이 거절되어 ‘실패’ 로 남는다 · ‘없음’ 으로 건너뛰지 않는다)
  if (!(typeof sv.password === 'string' && sv.password !== '')) return 'no-password';
  return '';
}

/**
 * 서버 등록부 항목이 '이 서버만의 저장 비밀번호' 로 접속하지 않는 이유(있으면 갱신하지 않는다). 없으면 ''.
 * 순수 — inheritActive 는 등록부의 판정을 그대로 받는다(사본을 만들지 않는다).
 */
export function bmSharedReason(sv, inheritActive) { const c = bmSharedCode(sv, inheritActive); return c ? SHARED_TEXT[c] : ''; }

/**
 * 저장 항목 하나를 이 계정의 새 값으로 갱신해도 되는가(순수 · 중앙 credsync 와 엣지 워커가 **같은 함수**) — 되면 '', 아니면 사유 코드.
 *  · 항목이 없으면 not-found · 저장된 계정 이름이 다르면 other-account · 그 서버만의 저장 비밀번호가 아니면 bmSharedCode 의 코드.
 *  · 공통 계정으로 붙는 서버의 항목에 적힌 이름은 **쓰이지 않는 이름**이다(대개 기본값 root) — 그 이름만 견주던 판은 바로 그 공통 계정을 바꾸고도 ‘저장된 계정 이름이 다름’ 이라고 했다(엣지 회신의 까닭이 틀렸다 — 재현).
 *    지금 붙는 공통 계정의 이름(sharedLogin)이 바꾼 계정이거나, 계정이 걸려 있는데 그 이름을 읽지 못하면 공통 계정이라고 먼저 말한다. 다른 이름의 공통 계정이면 예전 그대로 이름으로 가린다.
 * @param {object|null} sv 등록부 항목 · @param {string} account 바꾼 계정
 * @param {{inheritActive?:Function, defaultUser?:string, shared?:boolean, win?:boolean, ownLogin?:Function, sharedLogin?:Function}} o shared=false 면 공유 판정을 건너뛴다(iDRAC 등록부) · win = Windows 서버(이름의 대소문자를 가리지 않는다) ·
 *   ownLogin = 공통 계정이 걸려 있어도 이 서버만의 비밀번호로 붙는 서버의 로그인 이름(아래 placeOf)
 */
export function ownEntryCode(sv, account, { inheritActive = () => false, defaultUser = '', shared = true, win = false, ownLogin = null, sharedLogin = null } = {}) {
  if (!sv) return 'not-found';
  const own = (ownLogin && ownLogin(sv)) || '';   // 이 서버만의 비밀번호로 붙는다 — 공통 계정이 걸려 있어도 그 비밀번호는 이 서버만의 것이다
  if (shared && !own && sharedLogin) { const l = sharedLogin(sv); if (l == null ? !!String(sv.credRef || '').trim() || inheritActive(sv) : sameName(win, l, account)) { const c = bmSharedCode(sv, inheritActive); if (c) return c; } }
  if (!sameName(win, own || sv.username || defaultUser, account)) return 'other-account';
  return shared && !own ? bmSharedCode(sv, inheritActive) : '';
}

/**
 * 공통 계정이 걸려 있지만 **이 서버만의 비밀번호**로 붙는 서버의 저장 자리({login, value, issue, line, common}) — 그 밖은 null. common = 줄의 값이 그 공통 계정의 지금 비밀번호 그대로다(아직 이 서버만의 값이 아니다). 둘이다: 그 계정의 이름에 둔 줄(등록부 splits · line) · 서버 자기 비밀번호(키만 있는 공통 계정 + ‘비밀번호’ 고정).
 *   참조가 적혀 있는지로만 보면 ‘공통 계정으로 접속하는 서버’ 로 건너뛰어, 장비만 바뀌고 저장된 값은 옛것으로 남았다(재현). 판정은 접속이 쓰는 해석 하나(refs)다.
 */
const placeOf = (REFS, KS) => (sv) => {
  if (!String(sv?.credRef || '').trim() && !String(sv?.keyRef || '').trim() && !sv?.inherit) return null;
  try { const l = sv.split ? REFS.splitOfAccount(sv, REFS.effectiveAccountOf(sv).accountId) : null; if (l) return { login: l.login, value: l.password, issue: l.issue || '', line: true, common: !l.issue && l.password === KS.accountById(l.acct)?.password }; } catch { /* 아래로 */ }
  // 자기 비밀번호가 **있어야** 한다 — ownPasswordUse 는 ‘있다면 쓰이는가’ 만 답한다(표시 값을 끼워 해석). 이 줄이 없던 판은 물려받은 서버마다 공통 계정의 새 값을 root 의 전용 비밀번호로 적고 승인을 지워, 그 계정을 쓰던 서버 전부가 접속을 잃었다(재현)
  if (!sv.vaultIssue && !(typeof sv.password === 'string' && sv.password !== '')) return null;
  try { if (REFS.ownPasswordUse(sv) !== 'used') return null; const l = REFS.onceLoginOf(sv); return l.ok ? { login: l.username, value: sv.password, issue: sv.vaultIssue || '' } : null; } catch { return null; }
};
/**
 * 등록 항목 하나의 저장 자리들 — 보통은 그 항목 하나. 키볼트: 전용 계정을 일부 기능에만 쓰는 서버는 둘이다(전용 비밀번호 · 물려받은 계정의 이름에 둔 줄): 이름이 같으면 둘 다 그 서버의 같은 계정이라 함께 고친다.
 *   물려받은 쪽은 이 계정으로 붙을 때만 낸다 — 늘 내면 전용 계정을 바꾼 서버마다 ‘물려받은 계정이라 건너뜀’ 이 남는다.
 */
const sidesOf = (REFS, inheritActive) => (sv, account = null, win = false) => {
  if (!Array.isArray(sv?.ownFeatures)) return [sv];
  const rest = REFS.serverForFeature(sv, '', { shared: true }); const ef = REFS.effectiveAccountOf(rest); const l = ef.accountId && !ef.pending ? REFS.onceLoginOf(rest) : null;
  if (!(REFS.isUnread(ef) && inheritActive(sv)) && !(l?.ok && (account == null || sameName(win, l.username, account)))) return [sv];
  const { split: _line, inherit: _approval, ownFeatures: _some, ...own } = sv; return [own, rest];   // 전용 쪽은 ‘전용 계정만 있는 서버’ 로 본다 — 물려받은 쪽의 판정(나눌 것이 있는가)이 섞이지 않게
};
/** 저장 자리 하나의 번호 — 한 서버의 두 쪽은 따로다: 한쪽만 다시 적을 때 나머지 쪽을 가리려고 서버째 빼면 적어야 할 쪽까지 말없이 빠진다. */
const sideId = (sv) => (sv.credShared ? `${sv.id}#shared` : String(sv.id));
export const hadKey = (sid, value) => `${sid}\n${value}`;
/** 그 자리(sideId)의 값이 이 계정에게 무엇이었나 — 'again' 바꾸기 전의 값이다(이번에 통한 값 `was` · 앞 회차가 적지 못한 채 남긴 값) · 'theirs' 다른 VM 의 것일 수 있는 값이다(그 VM 이 보이는 동안 그 자리에 있었다 — unsaved.js theirs) · 그 밖은 덮어도 된다고 말할 수 없다. row.had = 확정하기 전에 아는 것(unsaved.js carried). */
export const hadAt = (row, was, sid, value) => (value != null && value === was ? 'again' : row.had?.get(hadKey(sid, value)) || '');

/**
 * 서버 등록부의 줄이 **이 계정으로 로그인할 때 쓰는** 비밀번호 — 다른 계정이거나 비밀번호로 붙지 않는 줄(SSH 키 · 주소만 등록)이면 null. 풀이는 접속이 쓰는 것 하나(refs)다. 전용 계정을 일부 기능에만 쓰는 서버는 두 쪽을 다 본다.
 *  how = 'shared' 는 여러 서버가 함께 쓰는 공통 계정의 값이다(이 서버만의 비밀번호로 붙으면 ''). 긴급 조치로 멈춰 둔 법인 · 계정도 본다: 저장된 값은 그대로라, 다시 켜면 그 값으로 접속한다.
 */
const lineUse = (REFS, KS) => (entry, account, win) => {
  for (const shared of REFS.authSides(entry)) {
    const sv = REFS.serverForFeature(entry, '', { shared });
    if (String(sv.keyRef || '').trim() && sv.osAuth !== 'password') continue;
    const blind = (code) => code === 'store-unreadable' || code === 'account-state-unreadable';
    const l = REFS.onceLoginOf(sv); if (!l.ok) { if (blind(l.code)) return { state: 'unreadable' }; continue; }
    if (!sameName(win, l.username, account)) continue;
    const a = REFS.resolveOsAuth(sv, { feature: 'conn-test', peek: true, winrm: win });
    if (a.ok) { if (a.password) return { state: 'value', value: a.password, how: a.accountId ? 'shared' : '' }; continue; }
    if (blind(a.code) || a.code === 'account-secret-lost' || (sv.vaultIssue && !a.accountId)) return { state: 'unreadable' };
    const acc = a.accountId ? KS.accountById(a.accountId) : null;
    if (acc?.password) return { state: 'value', value: acc.password, how: 'shared' };
  }
  return null;
};

/** 서버 등록부 항목의 판정 묶음(중앙 · 엣지 공용) — ownEntryCode 에 그대로 넘긴다. place = 저장 자리(참조가 없는 서버는 서버 자기 비밀번호) · use = 이 계정으로 로그인할 때 쓰는 비밀번호(lineUse). */
async function bmEntryOpts(R) {
  const [REFS, KS] = await Promise.all([import('../bmusage/onboard/refs.js'), import('../bmusage/onboard/keyStore.js')]); const place = placeOf(REFS, KS);
  /** 지금 붙는 공통 계정의 이름 — '' 공통 계정이 아니다 · null 읽지 못했다 */
  const sharedLogin = (sv) => { try { const ef = REFS.effectiveAccountOf(sv); if (REFS.isUnread(ef)) return null; const a = ef.accountId && ef.source !== 'none' ? KS.accountById(ef.accountId) : null; return a ? KS.loginNameOf(a) : ef.accountId ? null : ''; } catch { return null; } };
  return { sides: sidesOf(REFS, R.inheritActive), inheritActive: R.inheritActive, defaultUser: 'root', sharedLogin, use: lineUse(REFS, KS), ownLogin: (sv) => place(sv)?.login || '', place: (sv) => place(sv) || { login: '', value: typeof sv.password === 'string' ? sv.password : '', issue: sv.vaultIssue || '' } };
}
/** 이름을 견줄 때 Windows 로 볼 것인가(`sameName`) — 대상이 알면 그대로, 모르면 등록 항목에 적힌 OS. */
const winOf = (row, sv) => (row?.family ? row.family === 'windows' : lc(sv?.os) === 'windows');

/** 대상 번호가 서버 등록부의 항목을 가리키는가 — VM 과 (중앙의) 따로 넣은 대상은 같은 주소의 등록 항목이 있을 때만 이 저장소를 쓴다. */
const bmPrimary = (reg, byHost) => reg.startsWith('bm:') || (byHost && reg.startsWith('x:'));

/** 등록 줄의 지금 법인 · 실행하는 곳(중앙만 — 엣지의 등록부는 모두 그 엣지의 망이다). 법인 등록부를 못 읽으면 null: 주소로만 견준다. */
const placeNow = (byHost) => (byHost ? null : placeFinder().catch(() => null));
/** 주소가 같은 그 번호의 줄이 아직 그 서버의 것인가 — 법인과 실행하는 곳이 **둘 다** 달라졌으면 아니다(다른 망에서 본 같은 사설 주소다 — 기록 번호와 같은 규칙 `targets.placeFinder`). 지금의 자리를 모르면 그렇다고 본다. */
const stayed = (place, prefix, sv, was) => !place || place.stays(`${prefix}:`, sv, was);
/**
 * 대상 번호가 가리키는 등록 줄이 그 사이 **다른 서버의 것**이 되었는가 — 아니면 '', 그렇다면 까닭: 'address-changed' 주소가 바뀌었다(재현 — 옛 장비의 값으로 덮었다) ·
 *   'place-changed' 주소는 같아도 법인과 실행하는 곳이 둘 다 바뀌었다(4차 반증 재현 — 같은 사설 주소를 쓰는 다른 법인의 서버로 고친 줄의 맞는 비밀번호를 앞 서버의 값으로 덮었다).
 *   'unit-changed' 주소는 같아도 iDRAC 이 스스로 말한 서비스 태그가 바뀌었다(주소를 물려받은 새 장비다 — row.unit = 회차를 만들 때의 것 · unit = 지금 것 `idrac/registry.js provenTag`) ·
 *   대상의 주소(SSH 면 포트도)를 **모르면** 바뀐 것으로 본다 — ‘모름’ 을 ‘그대로’ 로 읽으면 다른 서버의 것이 된 줄을 덮는다(재현).
 */
const located = (prefix, row) => !!row?.host && (prefix === 'idrac' || row.channel !== 'ssh' || Number(row.port) > 0);
const movedCode = (prefix, place, row, sv, unit = '') => (!located(prefix, row) || !sameAddr(prefix, row, sv) ? 'address-changed' : otherUnit(row.unit, unit) ? 'unit-changed' : stayed(place, prefix, sv, spotOfRow(row)) ? '' : 'place-changed');

/** 게스트 설정에서 이 VM 이 이 계정으로 쓰는 항목(없으면 null · account 가 null 이면 이름은 보지 않는다). v3.95: Windows VM 이 Linux 공용 계정(source 'vc')으로 풀린 것은 도구들이 쓰지 않는 조합이다(acctGate guestCredsOf) — 전용 항목을 만들면 그 계정이 그 VM 에 쓰이기 시작한다. */
const guestUse = (resolve, settings, vcId, vmId, isWin, account) => { const c = resolve(settings, vcId, vmId, isWin); return c && !(isWin && c.source === 'vc') && (account == null || sameName(isWin, c.username, account)) ? c : null; };

/** 이 서버 · 계정을 포탈 어디가 저장해 쓰는가(값 없음). @returns {Promise<Array<{where:string, source:string}>>} */
export async function storedUses(row, account) {
  const out = []; const win = row.family === 'windows'; const reg = regOf(row);
  try {
    if (reg.startsWith('vm:')) {
      const { loadGpuGuestSettings, resolveVmCreds } = await import('../gpu/settings.js');
      const c = guestUse(resolveVmCreds, loadGpuGuestSettings(), row.vcenterId, reg.slice(3), win, account);
      if (c) out.push({ where: 'gpu-guest', source: c.source });
    } else if (reg.startsWith('bm:')) {
      const R = await import('../bmstor/registry.js'); const opt = await bmEntryOpts(R);
      const entry = R.listBmServersRaw().find((x) => `bm:${x.id}` === reg);
      const hit = (entry ? opt.sides(entry, account, winOf(row, entry)) : []).map((sv) => ({ sv, own: opt.ownLogin(sv) })).filter(({ sv, own }) => sameName(winOf(row, sv), own || sv.username || 'root', account)).map(({ sv, own }) => (!own && bmSharedReason(sv, R.inheritActive) ? 'shared' : 'server'));
      if (hit.length) out.push({ where: 'bmstor', source: hit.includes('server') ? 'server' : 'shared' });
    } else if (reg.startsWith('idrac:')) {
      const { loadRegistry } = await import('../idrac/registry.js');
      const sv = loadRegistry().find((x) => `idrac:${x.id}` === reg);
      if (sv && sameName(false, sv.username, account)) out.push({ where: 'idrac', source: 'server' });
    }
  } catch { /* 못 읽으면 '쓰는 곳 없음' 이 아니라 빈 목록 — 화면이 '확인 못 함' 을 따로 말하지 않는 대신 갱신 단계가 사유를 남긴다 */ }
  return out;
}

/**
 * 자격증명을 **평문으로 저장한다고 알려 온** 엣지인가(v3.141 — 재현: 중앙이 배포 사본에 적은 새 비밀번호가 평문 엣지의 gpu-guest.json 에 그대로 남았다). 중앙이 엣지로 내려보내는 값
 * (게스트 계정의 배포 사본 · 엣지가 스캔하는 iDRAC 대역의 계정)은 엣지가 **자기 저장 방식대로** 파일에 적는다 — 그 엣지로 갈 자리에는 새 값을 넣지 않고 사유 `edge-plain` 을 남긴다
 * (엣지가 자기 등록부에 하는 것과 같은 규칙 — 아래 `syncEdgeStored`).
 *  · 근거는 엣지가 묶음을 가져갈 때마다 알리는 저장 방식이다(`edgeOps.edgeInfoView` — 중앙의 메모리).
 *  · 알려 오지 않은 엣지(옛 판 · 포탈이 막 다시 떴다)는 **모름**이라 예전처럼 적는다. 막으면 암호화 엣지의 사본까지 낡아, 다음 배포가 그 엣지의 VM 전용 항목을 지운다(v3.95 반증 C1).
 * @returns {Promise<(agent:string) => boolean>}
 */
async function plainEdgeCheck() {
  const { edgeInfoView } = await import('./edgeOps.js');
  const plain = new Set(edgeInfoView().filter((e) => e.enc === false).map((e) => lc(e.agent)));
  return (agent) => plain.has(lc(agent));
}

/**
 * 엣지 배포 사본을 못 읽을 때 — 이 VM 의 변경을 막을 일은 아닌가(이 포탈이 직접 다루고, 이 포탈의 게스트 설정에 이 VM 의 항목이 있다). 이런 VM 까지 막거나 세면 저장된 서버를 ‘저장하지 못함’ 이라고 하고 묶음마다 멈춘다(둘 다 재현).
 *   대신 ‘사본은 읽지 못해 모른다’ 고 말한다(storeView 의 aside — 아무 말도 하지 않던 판은 사본을 되돌린 뒤 엣지가 옛 비밀번호를 받아 가는 것을 몰랐다 · 재현). **VM 단위로** 본다 — 계정마다 보던 판은 두 계정을 바꾸는 회차에서 시작 전 판정과 저장이 어긋났다(재현).
 */
const copyAside = (row, here) => here && !String(row?.exec || '').startsWith('edge:');

const keyvault = () => import('../keyvault/own.js');
const SEAL_FILES = Object.freeze({ idrac: ['idrac.json', 'iDRAC 등록부'], 'gpu-guest': ['gpu-guest.json', '게스트 계정 설정'], 'gpu-guest-edge': ['central-agent-gpu-guest.json', '엣지로 보내는 게스트 계정 설정'] });
const sealOk = new Map(); const SEAL_OK_MS = 10_000;
/** 등록부 파일에 봉인해 써도 되는가(keyvault/own.js fileSealRefusal — K 가 그 모듈이다) — 저장마다 파일의 봉인을 다시 세지 않게, 된다고 답한 것만 잠깐 기억한다. 시작 전에는 언제나 새로 본다(fresh). */
function sealRefusal(K, where, { fresh = false } = {}) {
  const at = sealOk.get(where); const t = Date.now(); if (!fresh && at != null && t >= at && t - at < SEAL_OK_MS) return null;
  const no = K.fileSealRefusal(...SEAL_FILES[where]); if (no) sealOk.delete(where); else sealOk.set(where, t);
  return no;
}

const UNREADABLE = 'registry-unreadable';
/*
 * 바꾼 비밀번호를 적어 둘 저장소 — 회차가 다루는 저장소는 아래 `STORES` 의 넷뿐이다.
 *  · at = 사람이 읽을 이름 · mine = 이 저장소를 쓸 수 있는 등록 번호인가 · sure = 자리가 있는지 보지 않고도 이 저장소를 쓰는 대상인가(없으면 mine 이 곧 그것이다) · refusal = ‘지금 쓸 수 있는가’(실제로 써 본다 — 쓸 수 있으면 null)
 */
/** 서버 등록부(값은 키볼트) — 물리 서버 · 따로 넣은 대상 · 같은 주소의 등록 항목이 있는 VM. */
const BM_STORE = {
  where: 'bmstor', label: '베어메탈 서버', at: '베어메탈 스토리지 등록부', mine: bmKey, sure: bmPrimary,
  async refusal() {
    const R = await import('../bmstor/registry.js');
    // 쓰기 거절(읽기 오류)만 보면 손상된 등록부를 빈 목록으로 시작한 포탈이 ‘저장한 서버 없음’ 으로 지나간다(재현)
    if (R.registryLoadError()) return { code: UNREADABLE, reason: '서버 등록부를 읽지 못했습니다(읽기 오류 또는 손상 — 설정 › 보안 › 키볼트의 안내대로 되돌린 뒤 다시 하세요).' };
    return R.bmVaultWriteRefusal();   // 키볼트 + 등록부 파일(실제로 써 본다)
  },
};
const IDRAC_STORE = {
  where: 'idrac', label: 'iDRAC', at: 'iDRAC 등록부', mine: (reg) => reg.startsWith('idrac:'),
  async refusal() {
    const [R, K] = await Promise.all([import('../idrac/registry.js'), keyvault()]);
    if (R.registryLoadError()) return { code: UNREADABLE, reason: 'iDRAC 등록부를 읽지 못했습니다(읽기 오류 또는 손상 — 백업에서 되돌린 뒤 다시 하세요).' };
    return R.registryFileRefusal() || sealRefusal(K, 'idrac', { fresh: true });
  },
};
/** VM — 이 포탈의 게스트 계정 설정(쓰기는 위 '모아 쓰기'). */
const GUEST_STORE = {
  where: 'gpu-guest', label: 'VM', at: '게스트 계정 설정', mine: (reg) => reg.startsWith('vm:'),
  async refusal() {
    const [G, K] = await Promise.all([import('../gpu/settings.js'), keyvault()]);
    if (localGuest(G).error) return { code: UNREADABLE, reason: '게스트 계정 설정을 읽지 못했습니다(읽기 오류 또는 손상 — 백업에서 되돌린 뒤 다시 하세요).' };
    return G.gpuGuestFileRefusal() || sealRefusal(K, 'gpu-guest', { fresh: true });
  },
};
/** 엣지가 담당하는 VM — 게스트 계정은 중앙의 배포 사본이 원본이다. 이 파일을 묻지 않던 판은 사본이 손상된 채 VM 을 끝까지 바꾸고 한 대도 저장하지 못했다(재현). */
const COPY_STORE = {
  where: 'gpu-guest-edge', label: '엣지로 보내는 설정에 계정이 있을 수 있는 VM', at: '엣지로 보내는 게스트 계정 설정', mine: (reg, byHost) => !byHost && reg.startsWith('vm:'),
  async refusal() {
    const [AG, K] = await Promise.all([import('../central/agentGpuGuestConfig.js'), keyvault()]);
    if (AG.gpuGuestConfigLoadError()) return { code: UNREADABLE, reason: '엣지로 보내는 게스트 계정 설정(central-agent-gpu-guest.json)을 읽지 못했습니다(읽기 오류 또는 손상 — 백업에서 되돌린 뒤 다시 하세요).' };
    return AG.listAssignedGpuGuestAgents().length ? AG.gpuGuestConfigFileRefusal() || sealRefusal(K, 'gpu-guest-edge', { fresh: true }) : null;
  },
};
const STORES = Object.freeze([BM_STORE, IDRAC_STORE, GUEST_STORE, COPY_STORE]);

/**
 * 서버를 바꾸기 **전에** 묻는다: 이 대상들 가운데 포탈이 비밀번호를 저장해 쓰는 서버가 있는데 지금 그 저장소에 쓸 수 없는가(등록부를 못 읽음 · 손상 · 키볼트가 새 비밀번호를 거절 · 디스크 여유 없음).
 *   묻지 않으면 장비의 비밀번호만 바뀌고 포탈은 옛 값으로 남아 다음 수집부터 로그인이 거부된다(점검에서 확인 — 거절 사유는 바꾼 뒤에야 메모로 보였다). 저장 계정 갱신을 꺼 둔 회차는 부르지 않는다.
 *   바꿀 계정과 저장된 계정이 다른 서버는 세지 않는다 — 저장할 것이 없다(재현 — 상관없는 서버까지 회차 전체가 409 였다). 베어메탈만 보던 판은 iDRAC 회차를 한 대도 저장하지 못한 채 끝까지 바꿨다(재현).
 *   **평문으로 저장하는 엣지**도 ‘저장할 수 없음’ 이다 — 새 비밀번호를 평문 파일에 적지 않으므로(`edge-plain`), 적을 자리가 있는 서버는 바꾸기 전에 멈추고 암호화로 바꾸라고 말한다. 엣지는 자기 저장 방식을, 중앙은 배포 사본이 내려갈 엣지의 저장 방식을 본다.
 *   데모는 저장 계정을 건드리지 않으므로 묻지 않는다.
 * @param {Array<{key:string, reg?:string, host?:string, port?:number, channel?:string, exec?:string}>} rows exec = 실행 위치(엣지가 담당하는 VM 은 배포 사본도 본다)
 * @param {{accountsOf?:(key:string)=>string[], match?:'key'|'host', split?:boolean}} [o] accountsOf = 그 서버에서 바꿀 계정(없으면 저장된 계정으로 본다) · match 'host' = 법인 엣지(자기 등록부에서 주소로) ·
 *   split = 공통 계정으로 붙는 서버에도 이 서버만의 비밀번호를 두는 회차 — 그 서버도 ‘저장할 것이 있는 서버’ 다
 * @returns {Promise<null|{n:number, where:string, label:string, code:string, reason:string}>}
 */
export async function storeRefusal(rows = [], { accountsOf = null, match = 'key', split = false } = {}) {
  if (demoChannelsInUse()) return null;
  const byHost = match === 'host'; const view = storeView({ match, split });
  const ready = byHost ? keyReady() : { ok: true };   // 중앙은 회차를 만들 때 · 시작할 때 이미 본다
  const shut = ready.ok ? null : { code: ready.code === 'passwords-need-encryption' ? 'edge-plain' : ready.code, reason: ready.reason };
  for (const st of STORES) {
    const placesOf = async (r) => (await view(r, accountsOf ? accountsOf(r.key) : null)).filter((p) => p.where === st.where && p.state !== 'moved' && !p.aside);   // 등록부를 못 읽었으면 모두 ‘못 읽음’ 자리로 나온다
    let mine = rows.filter((r) => st.mine(regOf(r), byHost));
    if (st.sure) { const keep = []; for (const r of mine) if (st.sure(regOf(r), byHost) || (await placesOf(r)).length) keep.push(r); mine = keep; }   // 이 저장소에 자리가 있는 VM 만 — 등록부와 상관없는 VM 묶음마다 디스크에 써 보지 않는다
    if (!mine.length) continue;
    const no = shut || await st.refusal(); if (!no && st !== COPY_STORE) continue;
    let n = 0; let plain = '';
    for (const r of mine) { const ps = await placesOf(r); const hit = no ? ps[0] : ps.find((p) => p.plain); if (hit) { n += 1; plain = plain || hit.plain || ''; } }
    if (n) return { n, where: st.where, label: st.label, code: no ? String(no.code || 'write-failed') : 'edge-plain', reason: String(no ? no.reason || '' : `엣지 ‘${plain}’ 의 자격증명 저장 방식이 평문이라 새 비밀번호를 내려보내지 않습니다 — 그 엣지 포탈의 설정 › 보안 › 자격증명 저장 방식을 암호화로 바꾼 뒤 다시 하세요.`).slice(0, 200) };
  }
  return null;
}

/** 이 서버가 지금 그 계정의 공통 비밀번호로 붙는가(줄을 둘 서버면 그 내용) — splitShared.splitOf 하나를 묻는다. */
async function cutter() { const S = await import('./splitShared.js'); const D = await S.splitDeps(); return (sv, account, family) => S.splitOf(sv, [account], D, family); }

/**
 * 여러 대상의 저장 항목을 보는 **한 시점 사본** — 등록부 · 설정을 한 번만 읽는다(대상마다 다시 읽던 판은 iDRAC 2,000대에서 닫기가 18.7초 멈췄다 — 재현). 쓰지 않는다.
 * @returns {(row:object, accounts:string|string[]|null) => Promise<Array<{where:string, account:string, state:'value'|'moved'|'unreadable', value?:string, empty?:boolean, maybe?:boolean, aside?:boolean, queued?:boolean, plain?:string, loose?:boolean, other?:boolean, port?:boolean, hold?:boolean, line?:boolean, sid?:string, shared?:boolean, common?:string}>>} 자리가 여럿일 수 있다(같은 주소의 등록 항목마다)
 *   저장할 것이 없으면(항목 없음 · 다른 계정 · 공통 계정) 빈 목록. moved = 대상 번호의 항목이 그 사이 다른 서버의 것이 되었다(movedCode) · unreadable = 등록부나 값을 못 읽음(empty = 읽었는데 비어 있음 · maybe = 설정 파일째 못 읽어 이 VM 의 항목이 있는지도 모름 · aside = 그래도 변경을 막지는 않는다 — copyAside) · queued = 아직 쓰지 않고 줄에 있는 값 ·
 *     plain = 이 사본이 내려갈 엣지가 평문으로 저장한다(그 엣지 이름).
 *   split = 나누는 회차 — 아직 공통 비밀번호로 붙는 서버도 **빈 자리**(shared · common = 지금 쓰는 공통 비밀번호)로 센다: 시작 전에는 곧 줄을 둘 서버고, 바꾼 뒤라면 새 값이 어디에도 없는 서버다(사람이 줄을 지웠다 ·
 *     줄이 없던 때의 등록부로 되돌렸다 · 줄을 모르는 이전 판이 등록부를 다시 썼다). common 이 이 서버가 지나온 값이면 재검증이 로그인을 확인하고 줄을 다시 둔다 — 두지 않으면 공통 비밀번호가 나가 그 계정을 쓰는 서버 전부가 멈춘다.
 *   loose = 주소만 같을 뿐 같은 서버인지 확실하지 않은 등록 항목(storeEntry.js unsureOf) — 바꾸기 전의 값이 아니면 다른 서버로 본다(unsaved.js judge). other = 그 가운데 같은 주소를 쓰는 다른 VM 이 **실제로 보여서** 확실하지 않은 자리(회차를 만들 때든 지금이든 — 목록을 몰라서 막는 ‘?’ 는 아니다 · 겹침이 풀리면 이 서버의 줄로 보인다 · 같은 vCenter 의 VM 이면 줄에 무엇을 적어도 가릴 수 없다) — 그 VM 의 줄일 수 있다. port = 그 까닭이 SSH 포트다(더 좁게 본다 — 저장을 확인한 뒤에는 손대지 않는다) ·
 *     hold = 그 가운데 일부러 새 값을 적지 않는 자리(storeEntry.js holdsBack · 같은 장비인지 모르는 iDRAC 줄) — ‘저장하지 못함’ 도 ‘돌아감’ 도 아니고 따로 센다(unsaved.js) · line = 공통 계정을 쓰는 서버의 ‘이 서버만의 비밀번호’ 줄이다(다른 서버면 지워야 한다 — 안내가 갈린다) · sid = 저장 자리의 번호(sideId — 다시 저장이 손대지 않을 자리를 가린다).
 *   accounts 가 null 이면 저장된 계정으로 본다. value 는 이 프로세스 안에서 견주는 데만 쓴다(응답 · 기록에 싣지 않는다). 데모는 실제 등록부를 보지 않는다(언제나 빈 목록).
 *   돌려준 함수의 `others` = 같은 서버를 가리키지만 이 회차가 적지 않는 저장 자리(아래).
 */
export function storeView({ match = 'key', split = false } = {}) {
  if (demoChannelsInUse()) return Object.assign(async () => [], { others: async () => [] });
  const byHost = match === 'host';
  const memo = new Map(); const once = (k, fn) => { if (!memo.has(k)) memo.set(k, fn()); return memo.get(k); };
  const bm = () => once('bm', async () => {
    const R = await import('../bmstor/registry.js'); const [site, opt, cut, place] = await Promise.all([siteOf({ host: byHost }), bmEntryOpts(R), split ? cutter() : null, placeNow(byHost)]);
    if (R.registryLoadError()) return { bad: true };
    const list = R.listBmServersRaw(); const at = new Map(); for (const x of list) { const h = hostKey(x.host); if (h) { if (!at.has(h)) at.set(h, []); at.get(h).push(x); } }
    return { find: bmFinder(list, match, site), at: (host) => at.get(hostKey(host)) || [], opt, cut, place };
  });
  const bmPlaces = async (row, want) => {
    const reg = regOf(row); const R = await bm(); if (R.bad) return bmPrimary(reg, byHost) ? want.map((account) => ({ where: 'bmstor', account: account || '', state: 'unreadable' })) : [];
    const out = []; const { main, rest, unsure } = R.find(row); const plain = row.other ? R.find({ ...row, sameIp: '' }).unsure : null;   // 그 겹침이 없다면(아래 other)
    for (const entry of main ? [main, ...rest] : rest) {   // 같은 서버인가(unsure · moved)는 등록 항목으로 묻는다 — 나눈 쪽은 사본이라 항목끼리 견주는 판정이 어긋난다
      const win = winOf(row, entry); const why = unsure(entry); const moved = entry === main && !!movedCode('bm', R.place, row, entry); const opt = { ...R.opt, win };
      for (const a of want) for (const sv of R.opt.sides(entry, a, win)) {
        const p = R.opt.place(sv); const account = a ?? (p.login || sv.username || 'root'); const more = { sid: sideId(sv), ...(why ? { loose: true } : {}), ...(why && plain && (row.other === 'vc' || !plain(entry)) ? { other: true } : {}), ...(why === 'port' ? { port: true } : {}), ...(p.line ? { line: true } : {}) }; const hold = (common) => (holdsBack(why, common) ? { hold: true } : {});
        const c = R.cut?.(sv, account, row.family); if (c) { if (!moved) out.push({ where: 'bmstor', account, state: 'unreadable', empty: true, shared: true, ...(c.password ? { common: c.password } : {}), ...more, ...hold(true) }); continue; }
        if (ownEntryCode(sv, account, opt)) continue;
        if (moved) out.push({ where: 'bmstor', account, state: 'moved' });
        else if (p.issue || !p.value) out.push({ where: 'bmstor', account, state: 'unreadable', ...(p.issue ? {} : { empty: true }), ...more });
        else out.push({ where: 'bmstor', account, state: 'value', value: p.value, ...more, ...hold(!!p.common) });
      }
    }
    return out;
  };
  const idrac = () => once('idrac', async () => {
    const R = await import('../idrac/registry.js'); const [site, place] = await Promise.all([siteOf({ host: byHost, exec: true }), placeNow(byHost)]);
    return R.registryLoadError() ? { bad: true } : { find: bmcFinder(R.loadRegistryShared().filter(Boolean), match, { ...site, namedIps: R.namedHostIps, unitOf: R.provenTag }), place, unitOf: R.provenTag };
  });
  const idracPlaces = async (row, want) => {
    const where = 'idrac'; const R = await idrac(); if (R.bad) return want.map((account) => ({ where, account: account || '', state: 'unreadable' }));
    const out = []; const { main, rest, clash, unsure } = R.find(row); const held = new Set([...clash, ...unsure]);
    for (const sv of [main, ...rest, ...held].filter(Boolean)) for (const a of want) {
      const account = a ?? (sv.username || ''); const more = { sid: String(sv.id), ...(held.has(sv) ? { loose: true, hold: true } : {}) };
      if (ownEntryCode(sv, account, { shared: false })) continue;
      if (sv === main && movedCode(where, R.place, row, sv, R.unitOf(sv))) out.push({ where, account, state: 'moved' });
      else if (!sv.password) out.push({ where, account, state: 'unreadable', empty: true, ...more });
      else out.push({ where, account, state: 'value', value: sv.password, ...more });
    }
    return out;
  };
  const guests = () => once('guest', async () => {
    const G = await import('../gpu/settings.js'); const now = localGuest(G); const out = [{ id: LOCAL, where: 'gpu-guest', resolve: G.resolveVmCreds, settings: now.settings, bad: !!now.error }]; if (byHost) return out;
    const [AG, plainEdge, duty] = await Promise.all([import('../central/agentGpuGuestConfig.js'), plainEdgeCheck(), guestDuty().catch(() => () => true)]);   // 법인 등록부를 못 읽는 동안에는 가리지 않고 본다(적는 쪽은 적지 않는다)
    if (AG.gpuGuestConfigLoadError()) out.push({ id: 'edge:', where: 'gpu-guest-edge', bad: true });
    else for (const { agent } of AG.listAssignedGpuGuestAgents()) out.push({ id: `edge:${lc(agent)}`, where: 'gpu-guest-edge', resolve: G.resolveVmCreds, settings: AG.getAssignedGpuGuest(agent) || {}, plain: plainEdge(agent) ? String(agent) : '', not: (vcId) => duty(vcId, agent) === false, dim: (vcId) => duty(vcId, agent) === null });
    return out;
  });
  /** VM 의 게스트 계정 자리들 — [자리, 그 값이 vCenter 공용인가]. */
  const guestPlaces = async (row, want) => {
    const out = []; const vmId = regOf(row).slice(3); const isWin = row.family === 'windows';
    const all = await guests(); const here = !all[0].bad && !!guestUse(all[0].resolve, all[0].settings, row.vcenterId, vmId, isWin, null);
    for (const g of all) for (const account of want) {
      if (g.bad) { out.push([{ where: g.where, account: account || '', state: 'unreadable', maybe: true, ...(g.id !== LOCAL && copyAside(row, here) ? { aside: true } : {}) }, false]); continue; }
      const c = guestUse(g.resolve, g.settings, row.vcenterId, vmId, isWin, account); if (!c || g.not?.(row.vcenterId)) continue;   // 담당이 아닌 엣지의 사본에는 적지 않는다(아래 queueGuests 가 알린다)
      const wait = pendingStores.get(g.id); const q = wait?.vcenters?.[row.vcenterId]?.[vmId]; const mine = !!q && sameName(isWin, q.account, c.username);
      const value = mine && !wait.tries ? q.value : c.password;   // 줄에 있는 값은 곧 적힌다고 본다 — 한 번이라도 못 적은 줄이면 파일의 값이 사실이다(닫을 때 ‘모두 저장됨’ 으로 읽혔다)
      out.push([{ where: g.where, account: account || c.username, ...(value ? { state: 'value', value } : { state: 'unreadable', empty: true }), ...(mine ? { queued: true } : {}), ...(g.plain ? { plain: g.plain } : {}), ...(g.dim?.(row.vcenterId) ? { dim: true } : {}) }, c.source !== 'vm']);   // dim — 담당을 아직 모르는 엣지의 사본이다
    }
    return out;
  };
  const view = async (row, accounts) => {
    const reg = regOf(row); const want = accounts == null ? [null] : [].concat(accounts);
    if (reg.startsWith('vm:')) return (await guestPlaces(row, want)).map(([p]) => p).concat(await bmPlaces(row, want));
    return bmKey(reg) ? bmPlaces(row, want) : reg.startsWith('idrac:') ? idracPlaces(row, want) : [];
  };
  /**
   * 이 서버를 가리키지만 **이 회차가 적지 않는** 저장 자리에서 이 계정이 쓰는 비밀번호들 — 부른 쪽이 값을 견줘 사람에게 알린다(고치지 않는다). 이 회차가 적는 자리(위 view)는 들지 않는다.
   *  · 이 회차가 적는 줄이 **공통 계정**으로 붙는다(나누지 않는 회차) — 공통 계정의 비밀번호는 다른 서버도 쓰므로 바꾸지 않았다. 엣지에서는 이것만 본다(이 엣지의 등록부에 공통 계정으로 붙는 줄이 있다는 것을 중앙은 모른다).
   *  · 중앙 — 같은 주소인데 이 회차가 자기 자리로 보지 않은 줄(엣지가 바꾸는 대상과 함께 이 포탈이 직접 등록해 둔 줄 · 지웠다 다시 등록한 줄 …) + near(같은 서버의 다른 기록 — `records.relatedIn`)마다 그 기록의 주소에 있는 줄 · 그 VM 의 게스트 계정.
   *    줄이 그 서버의 것이라고 보는 근거: 그 번호의 줄이거나 · 그 번호의 줄이 아직 거기 있고 같은 자리(포트까지)이거나 · 이름이 같다. 이름도 다르고 앞의 줄도 없으면 주소를 물려받은 새 서버일 수 있다.
   *  · 같은 서버인지 확실하지 않은 줄(storeEntry.js unsureOf — 포트로 갈라졌거나 같은 주소의 VM 이 둘 이상 …)의 공통 계정은 loose 로 표시한다: 부른 쪽은 그 값이 **바꾸기 전의 값**일 때만, ‘같은 서버인지 알 수 없다’ 고 말한다.
   *    빼고 돌려주지 않던 판은 같은 주소에 줄이 하나 더 생기는 것만으로 앞의 줄이 옛 공통 비밀번호로 붙는다는 말이 사라졌다(재현).
   *  · iDRAC 은 없다 — 같은 주소의 줄을 위에서 모두 본다(적을 수 없는 줄은 hold).
   * @param {Array<{reg:string, host?:string, port?:number, corp?:string, place?:string, name?:string}>} [near] host 가 없으면 접속처를 적은 기록이 없는 짝이다(앞 판의 회차에만 적혔다) — VM 이면 그 번호의 게스트 계정을 보고, 등록 줄이면 이 서버의 주소에서 이미 봤다
   * @returns {Promise<Array<{at:string, state:'value'|'unreadable', value?:string, how:''|'shared'|'vc', code:string, loose?:boolean}>>} at = 사람이 읽을 자리(저장처 ‘이름’) · how = 그 값을 여럿이 함께 쓰는가 · code = 엣지가 중앙에 알릴 까닭 코드
   */
  const others = async (row, account, near = []) => {
    const reg = regOf(row); if (!bmKey(reg)) return [];
    const win = row.family === 'windows'; const out = []; const told = new Set([reg]); const R = await bm();
    const add = (store, name, u, code = '') => { if (u) out.push({ at: `${store.at} ‘${name}’`, how: '', ...u, code }); };
    const names = byHost ? row.names || [] : [row.name, row.hostName]; const seen = R.bad ? { rest: [] } : R.find(row);
    for (const x of seen.rest) {
      told.add(`bm:${x.id}`); if (split) continue;   // 나누는 회차는 그 줄에도 적는다(위 view)
      const why = seen.unsure(x); const loose = !!why && !(why === 'corp' && sharesName(names, [x.name]));   // 법인만 모르는 줄은 이름까지 같으면 그 서버다
      const u = R.opt.use(x, account, win); const kind = bmSharedCode(x, R.opt.inheritActive); const unread = u?.state === 'unreadable' && (kind === 'shared-cred' || kind === 'inherit');   // 못 읽은 공통 계정 — 이 서버만의 비밀번호를 못 읽은 것은 위 view 가 말한다
      if (u?.how === 'shared' || unread) add(BM_STORE, x.name || x.host, loose ? { ...u, loose } : u, loose ? heldCode(row) : kind === 'inherit' ? 'inherit' : 'shared-cred');
    }
    if (byHost) return out;
    const lines = (p) => {
      if (R.bad) { if (p.near) add(BM_STORE, p.names[0] || p.reg, { state: 'unreadable' }); return; }   // 자기 자리의 실패로 이미 말한다 — 다른 기록의 줄만
      const all = R.at(p.host); const mine = (x) => `bm:${x.id}` === p.reg && stayed(R.place, 'bm', x, p.was); const here = all.some(mine);
      const spot = { host: p.host, port: p.port, channel: win ? 'winrm' : 'ssh' };
      const same = (x) => samePlace(R.place.at('bm:', x), p.was) && (lc(x.os) === 'windows') === win && ((here && sameAddr('bm', spot, x)) || sharesName(p.names, [x.name]));
      for (const x of all) { const id = `bm:${x.id}`; if (told.has(id) || !(mine(x) || (R.place && same(x)))) continue; told.add(id); add(BM_STORE, x.name || x.host, R.opt.use(x, account, win)); }
    };
    lines({ reg, host: row.host, port: row.port, was: spotOfRow(row), names });
    for (const r of near) {
      if (told.has(r.reg)) continue;
      if (!r.reg.startsWith('vm:')) { if (r.host) lines({ near: true, reg: r.reg, host: r.host, port: r.port, was: { corp: r.corp, place: r.place }, names: [r.name, row.name, row.hostName] }); continue; }
      told.add(r.reg); const at = { reg: r.reg, family: row.family, vcenterId: r.reg.slice(3, r.reg.lastIndexOf(':')) };
      for (const [p, wide] of await guestPlaces(at, [account])) if (p.state === 'value' && !p.dim) add(p.where === GUEST_STORE.where ? GUEST_STORE : COPY_STORE, r.name || r.reg, { state: p.state, value: p.value, how: wide ? 'vc' : '' });
    }
    return out;
  };
  return Object.assign(view, { others });
}

/**
 * 검증된 새 값을 포탈 저장 계정에 반영한다 — 한 건(판정 · 쓰기는 아래 묶음 함수 하나다).
 * @param {{key:string, reg?:string, channel?:string, host?:string, port?:number, sshPort?:number, sameIp?:string, vcenterId?:string, corp?:string, family?:string, exec?:string}} row 대상 — reg = 등록 번호 · host · port = 회차를 만들 때의 주소
 * @param {{match?:'key'|'host', opId?:string, split?:boolean, over?:Set<string>|null, hold?:Set<string>|null, was?:string|null}} [o] 아래 묶음 함수의 것
 * @returns {Promise<{same?:string[], updated:string[], failed:Array<{where:string, reason:string, code:string}>, skipped:Array<{where:string, reason:string, code:string}>}>}
 */
export async function syncStored(row, account, newValue, { over = null, hold = null, was = null, ...o } = {}) {
  return (await syncStoredMany([{ row, account, value: newValue, over, hold, was }], o))[0];
}

/**
 * 검증된 새 값 여러 건을 한 번에 반영한다(v3.141) — 등록부마다 **한 번 읽고 한 번 쓴다**.
 * 왜: 서버 등록부 · iDRAC 등록부는 파일 하나를 통째로 다시 봉인해 fsync 한다. 대상마다 쓰면 10대 묶음 하나가 그 일을 열 번 했다(등록부가 클수록 이벤트 루프가 오래 막힌다).
 *  · 판정(같은 서버인가 · 같은 계정인가 · 그 서버만의 저장 비밀번호인가)은 건마다 하고, 갱신할 것만 모아 쓴다. 게스트 계정은 예전처럼 모아 쓰기 줄에 넣는다(위 '모아 쓰기').
 *  · **쓰지 못하면 그 등록부에 쓰려던 것 전부가 실패다** — 하나도 반영되지 않았다(메모리도 옛 값이다). 다른 등록부의 결과에는 영향이 없다. 그 한 대만 받을 수 없는 것이면 그 서버만 실패다.
 *  · **등록부를 읽지 못했으면 실패다**(`registry-unreadable` — 읽기 오류 · 손상 보존본만 남음). '저장한 곳 없음' 으로 읽으면 빈 결과가 되어 아무도 모른다(v3.141 전의
 *    iDRAC 등록부 · 게스트 설정 · 엣지 배포 사본이 그랬다).
 *  · **이미 새 값이면 쓰지 않는다** — `same` 으로 따로 돌려준다(재검증이 바뀐 것도 없이 등록부 전체를 다시 쓰지 않게 · 쓰지 않은 것을 ‘갱신’ 이라고 하지 않게).
 *  · 등록부 파일의 봉인이 지금 키의 것이 아니면 새 비밀번호를 적지 않는다(`key-changed` — 원래 키를 되돌리면 열 수 없는 값이 된다. 서버 등록부는 키볼트가 스스로 본다).
 * @param {Array<{row:object, account:string, value:string, over?:Set<string>|null, hold?:Set<string>|null, was?:string|null}>} items
 *   over = 덮어도 되는 지금 값들('' = 비었거나 못 읽음 — 재검증의 다시 저장이 준다). 저장 직전의 값이 여기 없으면 사람이 그 사이 넣은 값이라 덮지 않는다(`changed-meanwhile`) ·
 *   hold = 다시 저장에서 손대지 않을 저장 자리(sideId) — 같은 서버인지 확실하지 않은 항목은 값이 over 에 있어도 저마다 판정한 대로다(같은 옛 값을 가진 다른 서버를 함께 덮지 않는다) ·
 *   was = 바꾸기 전에 통한 값(모르면 null) — 같은 서버인지 확실하지 않은 등록 항목(storeEntry.js unsureOf)은 그 값일 때만 덮는다
 * @param {{match?:'key'|'host', opId?:string, split?:boolean, shut?:{code:string, reason?:string}|null}} [o] 'host' = 법인 엣지가 자기 등록부에서 주소로 찾는다(찾지 못함 · 계정 다름도 건너뜀 사유로 돌려준다) ·
 *   split = 아직 공통 계정으로 붙는 서버면(도는 사이 사람이 줄을 지웠다) 새 값으로 이 서버만의 비밀번호를 둔다 ·
 *   shut = 이 포탈이 지금 비밀번호를 적을 수 없는 까닭(엣지의 저장 방식) — 적을 자리마다 이 코드로 남기고 아무것도 쓰지 않는다
 * @returns {Promise<Array<{same?:string[], updated:string[], failed:object[], skipped:object[]}>>} 받은 순서 그대로
 */
export async function syncStoredMany(items, { match = 'key', opId = '', split = false, shut = null } = {}) {
  const byHost = match === 'host'; const list = Array.isArray(items) ? items : [];
  if (demoChannelsInUse()) return list.map(() => ({ updated: [], failed: [], skipped: [] }));
  const work = list.map((it) => ({ row: it?.row || {}, reg: regOf(it?.row), account: it?.account, value: it?.value, over: it?.over || null, hold: it?.hold || null, was: it?.was ?? null, out: { updated: [], failed: [], skipped: [] } }));
  await queueGuests(work.filter((w) => w.reg.startsWith('vm:')), { byHost, opId: String(opId || '').slice(0, 64), shut });
  await writeServers(work.filter((w) => bmKey(w.reg)), { byHost, split, shut });
  await writeIdracs(work.filter((w) => w.reg.startsWith('idrac:')), { byHost, shut });
  return work.map((w) => w.out);
}
const markFailed = (w, where, e, code = 'write-failed') => { w.out.failed.push({ where, reason: String(e?.reason || e?.message || e || '').slice(0, 120), code }); };
const markSkipped = (w, where, code) => { w.out.skipped.push({ where, reason: SHARED_TEXT[code] || CREDSYNC_REASONS[code] || code, code }); };
const markSame = (w, where) => { (w.out.same = w.out.same || []).push(where); };
/** 적을 자리가 있는데 이 포탈이 지금 적을 수 없다(shut) — 저장 방식 때문이면 건너뜀이고, 그 밖은 실패다. */
const markShut = (w, where, shut) => { if (shut.code === 'edge-plain') markSkipped(w, where, shut.code); else markFailed(w, where, shut, shut.code); };
/** 저장 직전의 값이 ‘덮어도 되는 값’ 이 아닌가(over 를 준 부르는 쪽에만 — 못 읽은 값은 ''). */
const taken = (w, now) => !!w.over && !w.over.has(now || '');
/** 이름이 대소문자만 다르면 사람은 같은 계정으로 알고 있을 수 있다 — 말없이 건너뛰지 않는다(sameName 은 다른 계정으로 본다). */
const lookAlike = (a, b) => lc(a) === lc(b);

/** 그 회차를 만든 때와 견준 담당 — 그 뒤 엣지 이름이 다른 기계의 것이 됐으면 새 비밀번호를 그 이름의 설정에 적지 않는다(targets.js `guestDuty`). */
const dutySince = (op) => guestDuty({ edges: op.cfg?.edges, since: op.created_at });
/** VM — 게스트 계정. 쓰기는 모아서 한다(v3.116 B1): 여기서는 판정하고 줄에 넣는다. 'gpu-guest' 는 '쓸 줄에 넣었다' 는 뜻이다(쓰기 실패는 닫기 요약 · 엣지 회신의 수로 간다). */
async function queueGuests(list, { byHost, opId, shut }) {
  if (!list.length) return;
  const each = (where, fn) => {   // 건마다 — 던진 건만 실패로 남긴다
    for (const w of list) {
      const isWin = w.row.family === 'windows';
      try { fn(w, { vcId: w.row.vcenterId, vmId: w.reg.slice(3), isWin, item: { account: w.account, value: w.value, isWin, opId } }); } catch (e) { markFailed(w, where, e); }
    }
  };
  const waiting = (id, vcId, vmId) => !!pendingStores.get(id)?.vcenters?.[vcId]?.[vmId];   // 아직 쓰지 않은 다른 값이 줄에 있으면 ‘이미 같다’ 가 아니다
  const put = (K, w, where, id, store, c, { vcId, vmId, item }) => {
    // 17회차(반증 R16-M2 ① — 메인 결정): 이 VM 은 이제 옛 저장 계정(공용 · 옛 전용 값)으로 로그온하지 않는다 — 게스트 계정 장부(이 프로세스)의 옛 키 확인 후보에서 뺀다.
    //   쓰기(모아 쓰기)를 기다리지 않고 지금 — 그 VM 의 값은 이미 바뀌었다(검증됨). 새 값과 같은 저장 값(두 번째 검증 · 'same')은 보지 않는다(forgetOldKeys). 쓰기를 건너뛰는 갈래에서도 그 VM 은 그 저장 값을 거부하므로 판정과 무관하게 뺀다.
    forgetOldKeys([{ username: c.username, password: c.password }], vcId, vmId, w.value);
    if (c.password === w.value && !waiting(id, vcId, vmId)) { markSame(w, where); return; }
    if (taken(w, c.password)) { markSkipped(w, where, 'changed-meanwhile'); return; }
    if (shut) { markShut(w, where, shut); return; }
    const no = sealRefusal(K, where); if (no) { markFailed(w, where, no, 'key-changed'); return; }
    queueGuestVm(id, store, vcId, vmId, item); w.out.updated.push(where);
  };
  try {
    const [G, K] = await Promise.all([import('../gpu/settings.js'), keyvault()]);
    const now = localGuest(G);
    each('gpu-guest', (w, at) => {
      if (now.error) { markFailed(w, 'gpu-guest', '게스트 계정 설정을 읽지 못해 갱신하지 않았습니다', UNREADABLE); return; }   // 못 읽은 설정을 ‘저장한 곳 없음’ 으로 지나가지 않는다
      const any = guestUse(G.resolveVmCreds, now.settings, at.vcId, at.vmId, at.isWin, null); w.here = !!any;
      if (any && sameName(at.isWin, any.username, w.account)) put(K, w, 'gpu-guest', LOCAL, { kind: LOCAL, agent: '', mod: G, resolve: G.resolveVmCreds }, any, at);
      else if (byHost) markSkipped(w, 'gpu-guest', any ? 'other-account' : 'not-found');
    });
  } catch (e) { each('gpu-guest', () => { throw e; }); }
  // v3.95(반증 C1 — 재현): 엣지 위임 vCenter 의 게스트 계정 **원본은 중앙의 배포 사본**이다. 엣지 워커가 자기 로컬 설정에 만든 VM 전용 항목은 사본에 없어서,
  //   사본이 한 칸이라도 바뀌는 순간 엣지의 pull 병합이 지운다(검증된 VM 이 옛 공용 값으로 되돌아갔다). 중앙이 같은 항목을 사본에도 적는다(pull 이 보존한다).
  if (byHost) return;
  try {
    const { opRowRaw } = await import('./db.js'); const [AG, { resolveVmCreds }, K, plainEdge, duty] = await Promise.all([import('../central/agentGpuGuestConfig.js'), import('../gpu/settings.js'), keyvault(), plainEdgeCheck(), opId ? opRowRaw(opId).then(dutySince, (e) => { if (e?.status === 404) return guestDuty(); throw e; }) : guestDuty()]);
    const broken = !!AG.gpuGuestConfigLoadError();
    const copies = broken ? [] : AG.listAssignedGpuGuestAgents().map(({ agent }) => ({ agent, plain: plainEdge(agent), copy: AG.getAssignedGpuGuest(agent) }));
    each('gpu-guest-edge', (w, at) => {
      if (broken) { if (!copyAside(w.row, w.here)) markFailed(w, 'gpu-guest-edge', '엣지로 보내는 게스트 계정 설정을 읽지 못해 갱신하지 않았습니다', UNREADABLE); return; }   // 조용히 건너뛰면 다음 묶음도 바뀐다
      for (const { agent, plain, copy } of copies) {
        if (!copy?.vcenters?.[at.vcId]) continue;
        const c = guestUse(resolveVmCreds, copy, at.vcId, at.vmId, at.isWin, w.account); if (!c) continue;
        const mine = duty(at.vcId, agent); const no = mine === false ? 'edge-moved' : mine === null ? 'edge-unsure' : plain ? 'edge-plain' : '';
        if (no && c.password !== w.value) { forgetOldKeys([{ username: c.username, password: c.password }], at.vcId, at.vmId, w.value); if (mine === null) markFailed(w, 'gpu-guest-edge', '이 VM 의 vCenter 를 맡은 엣지를 아직 확인하지 못했습니다', no); else markSkipped(w, 'gpu-guest-edge', no); continue; }   // 담당을 모르는 동안은 ‘저장하지 못함’ 이다 — 정해지면 재검증이 적는다
        put(K, w, 'gpu-guest-edge', `edge:${lc(agent)}`, { kind: 'edge', agent, mod: AG, resolve: resolveVmCreds }, c, at);
      }
    });
  } catch (e) { each('gpu-guest-edge', () => { throw e; }); }
}

/** 한 번에 쓴다 — 묶음 저장은 한 대라도 받을 수 없으면 아무것도 쓰지 않으므로, 어느 것인지 알 수 있으면(bad) 그것만 실패로 남기고 나머지로 다시 쓴다. done(항목, 실패 | null). 던지지 않는다. */
function writeAll(list, write, bad, done) {
  for (let todo = list; todo.length;) {
    let r; try { r = write(todo); } catch (e) { r = e; }
    if (r?.ok === true) { for (const x of todo) done(x, null); return; }
    const i = bad(r || {}, todo); if (!(i >= 0)) { for (const x of todo) done(x, r || '결과가 없습니다'); return; }
    done(todo[i], r); todo = todo.filter((_, j) => j !== i);
  }
}

/**
 * 서버 등록부에 적는다 — 같은 주소의 등록 항목 **전부**(머리말). 대상 번호의 항목은 못 적은 까닭을 말하고, 나머지는 적을 자리가 있을 때만 적는다(법인 엣지는 번호가 없으므로 하나도 못 적었을 때 말한다).
 *  · 병합 반증 A6: 공통 계정 · SSH 키 · 계층 지정 · 주소만 등록한 서버는 **이 서버만의 저장 비밀번호가 아니다** — 건드리면 다른 서버가 쓰는 값이 바뀌거나 (공통 계정) 승인 · 주소만 표지가 지워진다.
 *    건너뛰고 사유를 남긴다(공통 계정은 회차를 닫을 때 syncSharedForOp 이 ‘전부 검증됨’ 일 때만 갱신한다). 이 서버만의 비밀번호(줄)가 있으면 줄에만 적는다 — 공통 계정도 서버 칸도 그대로다.
 * 모듈 · 장소를 가져온 뒤 **읽기부터 쓰기까지 양보하지 않는다** — 그 사이 사람이 고친 항목을 앞서 읽은 사본으로 덮지 않게.
 * 같은 서버를 두 건이 함께 고치면(두 계정 · 두 통로) 뒤의 건은 앞의 것을 쓴 뒤 **다시 읽고** 판정한다 — 하나씩 저장한 것과 같은 결과다.
 */
async function writeServers(list, { byHost, split, shut }) {
  if (!list.length) return;
  const left = new Set(list);   // 아직 결론이 없는 것 — 도중에 던지면 이것만 실패로 남긴다
  try {
    const R = await import('../bmstor/registry.js'); const [opt, site, place, cut] = await Promise.all([bmEntryOpts(R), siteOf({ host: byHost }), placeNow(byHost), split ? cutter() : null]);
    // 등록부를 못 읽은 상태(손상 · 보존본만 남음 포함) — '저장한 곳 없음' 이 아니라 실패로 남긴다. 나누는 회차의 VM 도 같다(같은 주소의 등록 항목이 있는지 모른다)
    if (R.registryLoadError()) { for (const w of list) if (bmPrimary(w.reg, byHost) || split) markFailed(w, 'bmstor', '서버 등록부를 읽지 못해 갱신하지 않았습니다', UNREADABLE); return; }
    for (let todo = list; todo.length;) {
      const ids = new Set(todo.map((w) => w.reg)); const hosts = new Set(todo.map((w) => hostKey(w.row.host)).filter(Boolean));
      const find = bmFinder(R.listBmServersRaw((x) => ids.has(`bm:${x.id}`) || hosts.has(hostKey(x.host))), byHost ? 'host' : 'key', site);
      const busy = new Set(); const later = []; const own = []; const lines = [];
      for (const w of todo) {
        const f = find(w.row); if ([f.main, ...f.rest].some((x) => x && busy.has(String(x.id)))) { later.push(w); continue; }
        left.delete(w);
        try { for (const x of judgeServer(w, f, { opt, cut, place, byHost })) { busy.add(x.id); (x.body ? own : lines).push({ w, ...x }); } } catch (e) { markFailed(w, 'bmstor', e); }
      }
      const done = (x, no) => { if (x.quiet) return; if (no) markFailed(x.w, 'bmstor', no, x.code); else x.w.out.updated.push('bmstor'); };   // quiet = 지금 쓰이지 않는 줄이다(judgeServer idle)
      if (shut) { for (const x of own.concat(lines)) if (!x.quiet) markShut(x.w, 'bmstor', shut); }
      else {
        writeAll(own, (l) => R.applyBmServerBatch(l.map((x) => x.body), { src: 'rotate' }), (r) => (Number.isInteger(r.index) ? r.index : -1), done);
        writeAll(lines, (l) => R.putBmServerSplits(l.map((x) => x.line)), (r, l) => (r.id ? l.findIndex((x) => x.id === String(r.id)) : -1), done);
      }
      todo = later;
    }
  } catch (e) { for (const w of left) markFailed(w, 'bmstor', e); }
}

/**
 * 한 건이 서버 등록부에서 할 일 — **쓰지 않는다**: 건너뜀 · 실패 · ‘이미 같음’ 은 w 에 남기고, 적을 것만 돌려준다.
 * @returns {Array<{id:string, body?:object, line?:object, code?:string, quiet?:boolean}>} body = 서버 칸에 적는다 · line = 이 서버만의 비밀번호 줄에 적는다 · quiet = 지금 쓰이지 않는 줄이라 결과를 말하지 않는다
 */
function judgeServer(w, { main, rest, unsure: unsureOf, far = () => false, code: unknown }, { opt, cut, place, byHost }) {
  const { row, account, value, over, hold, was } = w; const primary = bmPrimary(w.reg, byHost); const out = []; const skip = (code) => markSkipped(w, 'bmstor', code);
  if (!main && !rest.length) { if (byHost && primary) skip(unknown || 'not-found'); return out; }   // 중앙: 등록부에 없으면 '저장한 곳 없음'(메모를 남기지 않는다)
  const line = (sv, acct, login, more = {}) => { out.push({ id: String(sv.id), line: { sid: sv.id, acct, login, password: value, expectAddr: addrKey(sv.host, sv.port, sv.username) }, ...more }); };
  /** @returns {string} 적을 자리가 없는 까닭 — '' 면 여기서 결론이 났다(적음 · 이미 같음 · 덮지 않음 · 실패). 같은 서버인가(why · moved)는 등록 항목으로 묻고, 무엇으로 붙는가는 그 쪽(sv)으로 본다 — 전용 · 물려받은 쪽이 같은 규칙을 탄다 */
  const side = (entry, sv, win) => {
    if (hold?.has(sideId(sv))) return '';
    const moved = entry === main ? movedCode('bm', place, row, entry) : ''; const why = unsureOf(entry); const unsure = !!why && !over; const had = (v) => hadAt(row, was, sideId(sv), v); const theirs = (v) => had(v) === 'theirs';
    // 포트로 갈라졌을 수 있는 항목의 공통 비밀번호 · 복제본과 주소가 겹치거나 법인 묶음이 다르게 적힌 항목의 값 — 줄은 두고 값은 바꾸지 않는다(storeEntry.js holdsBack). 다시 저장(over)도 같다 · 법인이 다르게 적혀 있고 값도 이번에 확인한 값과 다르면 다른 서버다(말하지 않는다 — splitShared.js notOurs)
    const keep = (now) => { if (!over && !(!row.unproved && was != null && now !== was && far(entry))) skip('same-host-unsure'); return ''; };
    // 지금 쓰이지 않는 줄(서버가 다른 계정 · 자기 비밀번호를 골랐다)도 이 서버 · 이 이름의 비밀번호다 — 원래 계정을 다시 골랐을 때 옛 값이 나가지 않게 함께 고친다(못 고쳐도 그 서버만의 일이라 말하지 않는다)
    const idle = () => { if (!over && sv.split && sameName(win, sv.split.login, account)) line(sv, sv.split.acct, sv.split.login, { quiet: true }); };
    const c = moved ? null : cut?.(sv, account, row.family);
    if (c) {   // 아직 공통 비밀번호로 붙는다(도는 사이 사람이 줄을 지웠거나, 바꾸기 전에는 내줄 비밀번호가 없었다) — 새 값으로 이 서버만의 비밀번호를 둔다
      if (c.state === 'held') { if (unsure) skip('same-host-unsure'); else markFailed(w, 'bmstor', c, 'split-failed'); }   // 어느 계정으로 붙는 서버인지 모른다
      else if (holdsBack(why, true) || theirs(c.password)) keep(c.password);
      else if (taken(w, '')) skip('changed-meanwhile');
      else if (unsure && had(c.password) !== 'again') skip('same-host-unsure');
      else line(sv, c.acct, c.login, { code: 'split-failed' });
      return '';
    }
    const code = ownEntryCode(sv, account, { ...opt, win }) || moved;
    if (code) { if (!moved && !why) idle(); return code; }
    const p = opt.place(sv); const now = p.issue ? '' : p.value;
    if ((holdsBack(why, !!p.common) || theirs(p.value)) && p.value !== value) return keep(p.value);
    if (now === value) { markSame(w, 'bmstor'); if (!p.line) idle(); }
    else if (taken(w, now)) skip('changed-meanwhile');
    else if (unsure && (p.issue || had(p.value) !== 'again')) skip('same-host-unsure');
    else if (p.line) line(sv, sv.split.acct, sv.split.login);
    else { const { split: _line, ...own } = entry; out.push({ id: String(entry.id), body: { ...own, password: value } }); idle(); }   // 저장은 등록 항목 그대로(entry) — 판정용으로 덜어 낸 칸(승인 · 기능 목록)을 지우지 않는다
    return '';
  };
  // 두 쪽 다 적지 않았으면 바꾼 계정과 이름이 맞는 쪽의 까닭 — 전용 쪽의 것만 말하던 판은 물려받은 계정을 바꿔도 ‘이름이 다름’ 이라고 했다
  const one = (entry) => { const win = winOf(row, entry); const codes = opt.sides(entry, account, win).map((sv) => side(entry, sv, win)); return codes.every(Boolean) ? codes.find((c) => c !== 'other-account') || codes[0] : ''; };
  const code = main ? one(main) : ''; const codes = rest.map(one);
  if (primary && code && (code !== 'other-account' || lookAlike(opt.ownLogin(main) || main.username || 'root', account))) skip(code);
  if (primary && byHost && codes.every(Boolean)) skip(codes[0]);
  return out;
}

/** iDRAC 등록부에 적는다 — 같은 장비의 줄 **전부**(storeEntry.js bmcFinder). 읽기 · 쓰기의 규칙은 서버 등록부와 같다(writeServers). */
async function writeIdracs(list, { byHost, shut }) {
  if (!list.length) return;
  const where = 'idrac'; const left = new Set(list);
  try {
    const [R, K, site, place] = await Promise.all([import('../idrac/registry.js'), keyvault(), siteOf({ host: byHost, exec: true }), placeNow(byHost)]);
    if (R.registryLoadError()) { for (const w of list) markFailed(w, where, 'iDRAC 등록부를 읽지 못해 갱신하지 않았습니다', UNREADABLE); return; }
    const marks = new Set(); const own = (w, sv) => ownEntryCode(sv, w.account, { shared: false });
    for (let todo = list; todo.length;) {
      const find = bmcFinder(R.loadRegistryShared().filter(Boolean), byHost ? 'host' : 'key', { ...site, namedIps: R.namedHostIps, unitOf: R.provenTag });
      const busy = new Set(); const later = []; const due = [];
      for (const w of todo) {
        const { main, rest, clash, unsure } = find(w.row); if ([main, ...rest].some((sv) => sv && busy.has(sv.id))) { later.push(w); continue; }
        left.delete(w);
        /** @returns {string} 적을 자리가 없는 까닭 — '' 면 여기서 결론이 났다 */
        const one = (sv) => {
          const code = own(w, sv) || (sv === main ? movedCode(where, place, w.row, sv, R.provenTag(sv)) : ''); if (code) return code;
          if (sv.password === w.value) { markSame(w, where); if (sv.pwBy !== R.PW_BY_ROTATE) marks.add(sv.id); }   // 표지를 모르던 판이 바꾼 항목 — 한 번만 채운다
          else if (taken(w, sv.password)) markSkipped(w, where, 'changed-meanwhile');
          else if (shut) markShut(w, where, shut);
          else { const no = sealRefusal(K, where); if (no) markFailed(w, where, no, 'key-changed'); else { due.push({ w, id: sv.id }); busy.add(sv.id); } }
          return '';
        };
        const code = main ? one(main) : ''; const codes = rest.map(one);   // 같은 장비의 다른 줄도(bmcFinder)
        const held = [...clash, ...unsure].some((sv) => !own(w, sv) && sv.password !== w.value); if (held && !w.over) markSkipped(w, where, 'same-bmc-unsure');   // 주소는 같지만 같은 장비인지 모르는 줄 — 적지 않고 말한다(storeEntry.js bmcRel)
        if (code && (code !== 'other-account' || lookAlike(main.username, w.account))) markSkipped(w, where, code);
        else if (byHost && codes.every(Boolean) && !held) markSkipped(w, where, codes[0] || 'not-found');
      }
      if (due.length) {
        let r; try { r = R.updateServers(due.map((x) => ({ id: x.id, body: { password: x.w.value } })), { pwBy: R.PW_BY_ROTATE }); } catch (e) { r = e; }   // 못 쓰면 이 묶음 전부가 실패다(파일 · 메모리 모두 옛 값)
        due.forEach(({ w }, i) => { const x = r?.ok === true ? r.results[i] : r; if (x?.ok === true) w.out.updated.push(where); else markFailed(w, where, x); });
      }
      todo = later;
    }
    if (marks.size && !shut && !sealRefusal(K, where)) R.markRotated([...marks]);
  } catch (e) { for (const w of left) markFailed(w, where, e); }
}

/**
 * 일괄 변경이 이 서버의 비밀번호를 바꾸고 그 값으로 로그인되는 것을 확인했다(loginNo = 그 로그인의 번호) — 그 값이 그 서버가 쓰는 공통 비밀번호면, 앞서 그것을 거부해 그 서버만 멈춘 기록을 지운다(accountTrust.noteValueOk).
 *   변경과 그 변경의 뒤늦은 검증만 부른다. 저장을 갱신하지 않는 회차도 부르고(저장과 상관없는 일이다), 재검증 · 로그인 없이 저장만 다시 한 것은 부르지 않는다.
 *   같은 서버인 것이 확실한 등록 항목만. valueOf — 값은 그런 항목이 있을 때만 읽는다. 실패해도 회차의 결과를 바꾸지 않는다(기록이 남을 뿐이다). 데모의 로그인은 실제 로그인이 아니다.
 * @returns {Promise<number>} 풀린 서버 수
 */
export async function rejoinShared(row, account, valueOf, { match = 'key', loginNo = 0 } = {}) {
  const reg = regOf(row); if (!(loginNo > 0) || !bmKey(reg) || demoChannelsInUse()) return 0;
  try {
    const [T, R] = await Promise.all([import('../sshaccess/accountTrust.js'), import('../bmstor/registry.js')]); if (R.registryLoadError()) return 0;
    const byHost = match === 'host'; const hk = hostKey(row.host); const near = R.listBmServersRaw((x) => `bm:${x.id}` === reg || (!!hk && hostKey(x.host) === hk)); if (!near.length) return 0;   // 대상마다 부른다 — 등록 항목이 없는 VM 은 장소를 읽지 않는다
    const [site, place] = await Promise.all([siteOf({ host: byHost }), placeNow(byHost)]); const { main, rest, unsure } = bmFinder(near, match, site)(row);
    const same = [main && !movedCode('bm', place, row, main) ? main : null, ...rest].filter((sv) => sv && !unsure(sv)); if (!same.length) return 0;
    const value = await valueOf(); return value ? same.filter((sv) => T.noteValueOk(sv, account, value, loginNo)).length : 0;
  } catch { return 0; }
}

/**
 * 17회차(반증 R16-M2 ① — '그 VM 의 그 계정 값이 바뀌었다고 확정할 때'): 검증된(changed) VM 계정을 게스트 계정 장부(**이 프로세스** — 묶음이 도는 노드)의
 * 옛 키 확인 후보에서 뺀다. exec.js 가 묶음을 돈 뒤 부른다 — 저장 계정 자동 갱신이 꺼진 회차(저장 계정은 옛 값 그대로)와 법인 엣지의 묶음에서도 닿는다.
 * 옛 키 = 그 VM 이 지금 풀리는 저장 계정(이름이 같을 때 — 도구들이 그 VM 에 쓰는 키) + 부르는 쪽이 아는 옛 후보 값(olds — 그 계정 이름만). 새 값과 같은 값은 보지 않는다.
 * 던지지 않는다 · 값을 반환 · 로그에 싣지 않는다. @returns {Promise<number>} 후보에서 뺀 키 수
 * @param {{key:string, reg?:string, vcenterId?:string, family?:string}} row @param {string} account 검증된 계정 @param {string} newValue 검증된 새 값
 * @param {{olds?: Array<{username:string, password:string}>}} [o]
 */
export async function forgetRotatedVm(row, account, newValue, { olds = [] } = {}) {
  try {
    const reg = regOf(row);
    if (demoChannelsInUse() || !reg.startsWith('vm:') || typeof account !== 'string' || !account || typeof newValue !== 'string' || !newValue) return 0;
    const vmId = reg.slice(3); const isWin = row.family === 'windows';
    const list = (Array.isArray(olds) ? olds : []).filter((c) => c && sameName(isWin, c.username, account));
    try {
      // 병합(main v3.130): 설정 읽기는 localGuest(설정 · 오류) — 못 읽었으면 저장 계정 키는 모른다(옛 후보 값으로만 뺀다) · 판정은 guestUse 하나
      const G = await import('../gpu/settings.js'); const now = localGuest(G);
      const c = now.error ? null : guestUse(G.resolveVmCreds, now.settings, row.vcenterId, vmId, isWin, account);
      if (c) list.push({ username: c.username, password: c.password });
    } catch { /* 저장 계정을 못 읽어도 옛 후보 값으로는 뺀다 */ }
    return forgetOldKeys(list, row.vcenterId, vmId, newValue);
  } catch { return 0; }
}

/* ── 법인 엣지: 자기 등록부 갱신(v3.94) ─────────────────────────────────── */

/** 같은 서버 · 같은 장비인지 몰라 새 값을 적지 않은 자리의 까닭 코드. */
const heldCode = (row) => (row.channel === 'idrac' ? 'same-bmc-unsure' : 'same-host-unsure');

/**
 * 엣지 워커가 묶음을 돈 뒤 부른다 — **검증된(changed) 계정만**, 엣지가 그 묶음에서 이미 가진 새 값으로, 자기 등록부의 같은 주소 항목을 갱신한다.
 * 값은 이 호출의 메모리에서만 쓴다(반환 · 로그에 없다). 등록부 저장은 각 등록부의 기존 저장 함수(원자적 쓰기 · 봉인)로만 한다.
 * **이 엣지의 자격증명 저장 방식이 '암호화' 일 때만 쓴다**(v3.141 — 재현: 설치 기본값인 평문 엣지에서 새 비밀번호가 세 등록부에 평문으로 남았다. 중앙은 같은 상태에서 회차를 만들지도
 *   않는다). 평문이면 적을 자리마다 건너뜀 `edge-plain` 이고 그 (서버, 계정)을 `unsaved` 로 알린다 — 엣지를 암호화로 바꾼 뒤 재검증하면(검증 묶음) 이 함수가 갱신한다(변경 묶음은 시작하기 전에 `storeRefusal` 이 먼저 멈춘다).
 *   저장 방식을 읽지 못했거나 잠겼으면 · 키를 디스크에 두지 못했으면 실패 `write-failed` 다. 판정은 중앙과 같은 함수(`vault.keyReady` — 원장 DB 를 열지 않는다).
 * @param {object} p
 * @param {'change'|'verify'} p.mode · @param {object[]} p.targets 묶음의 대상(key · reg · host · vcenterId · family) · @param {object[]} p.results 실행 결과
 * @param {Record<string, {plan?:object, verify?:Array<{account:string, value:string}>, over?:Record<string, string[]>, was?:Record<string, string[]>}>} p.secrets 대상별 비밀(중앙이 준 그대로) — over = 재검증에서 계정마다 덮어도 되는 값의 지문 ·
 *   was = 첫 검증에서 바꾸기 전 값의 지문(unsaved.js firstMarks — 첫 칸이 바로 앞의 값)
 * @param {boolean} p.enabled 중앙이 이 회차의 '저장 계정 자동 갱신' 이 켜져 있다고 알렸을 때만 true
 * @param {Map<string,string>|null} [p.seen] 검증 묶음을 돌리기 전에 본 저장 값의 지문(`edgeStoredSeen`) · @param {string} [p.markKey] 엣지가 자기 값의 지문을 낼 열쇠(중앙이 묶음에 실어 준다)
 * @param {boolean} [p.split] 중앙이 이 회차에서 공통 계정으로 붙는 서버마다 이 서버만의 비밀번호를 두라고 알렸다(변경 · 첫 검증 · 재검증 — 재검증은 바꾸기 전의 공통 비밀번호로 붙는 서버에만 다시 둔다)
 * @param {boolean} [p.others] 이 엣지가 **적지 않는** 자리(같은 서버의 줄인데 여럿이 함께 쓰는 공통 계정으로 붙는다)에 다른 값이 남았으면 그 코드로 알린다 — 수로만 세면 어느 서버인지 알 수 없고, 재검증 한 번에 그 수도 사라졌다
 *   (4차 반증 재현). 중앙이 묻는다고 했을 때만이다: 옛 중앙은 이 코드들을 ‘재검증하면 다시 저장된다’ 로 읽는다
 * @returns {Promise<{updated:number, skipped:number, failed:number, reasons:Record<string, number>, unsaved:Array<{key:string, account:string, code:string, at?:string}>, was:Array<{key:string, account:string, at:string}>}|null>} 꺼져 있거나 점검 묶음이면 null ·
 *   unsaved = 장비는 바뀌었는데 이 엣지에 적지 못했거나(at = 그때 있던 값의 지문) 지금 값이 달라 덮지 않은(differs) · 읽지 못한(unreadable) (서버, 계정, 까닭 코드) — 늘 싣는다(비어 있어도). 중앙이 ‘모두 저장함’ 과 ‘이 칸을 모르는 옛 엣지’ 를 가른다 ·
 *   was = 저장하면서 밀어낸 값의 지문(같은 주소에 등록된 항목마다). 다른 계정으로 들어가 바꾼 계정은 중앙이 이전 값을 모른다 — 알리지 않으면 이 엣지의 등록부가 백업으로 되돌아갔을 때 바꾸기 전의 값을 ‘사람이 넣은 값’ 으로 읽는다(재현)
 */
export async function syncEdgeStored({ mode, targets = [], results = [], secrets = {}, enabled = false, seen = null, markKey = '', split = false, others = false, _sync = null } = {}) {
  if (enabled !== true || (mode !== 'change' && mode !== 'verify')) return null;
  const out = { updated: 0, skipped: 0, failed: 0, reasons: {}, unsaved: [], was: [] };
  const why = (code) => { const c = Object.prototype.hasOwnProperty.call(CREDSYNC_REASONS, code) ? code : 'internal'; out.reasons[c] = (out.reasons[c] || 0) + 1; };
  const skip = (code) => { out.skipped += 1; why(code); }; const fail = (code) => { out.failed += 1; why(code); };
  const tell = (it, code, at = '') => out.unsaved.push({ key: it.row.key, account: it.account, code, ...(at ? { at } : {}) });   // at = 저장하기 전에 본 값의 지문
  const now = storeView({ match: 'host' }); const view = split ? storeView({ match: 'host', split }) : now; const placesOf = async (row, account) => view(row, account).catch(() => [{ state: 'unreadable' }]);
  const mark = (v) => (markKey && v ? L.edgeMark(markKey, v) : ''); const markOf = (p) => (p.state === 'value' ? mark(p.value) : '');
  const byKey = new Map((Array.isArray(targets) ? targets : []).filter((t) => t && typeof t.key === 'string').map((t) => [t.key, t]));
  const items = []; const checked = [];   // checked = 이 묶음에서 확인된 (서버, 계정, 지금 값) 전부
  const finish = async () => {
    if (!others) return out;
    const told = new Set(out.unsaved.map((u) => `${u.key}\n${u.account}`)); const after = storeView({ match: 'host', split });   // 방금 적은 것까지 본다
    for (const it of checked) {
      if (told.has(`${it.row.key}\n${it.account}`)) continue;   // 자기 자리의 실패가 먼저다
      const p = (await after.others(it.row, it.account).catch(() => [])).filter((x) => x.state === 'value' && x.value !== it.value && (!x.loose || it.ours(x.value))).sort((x, y) => !!x.loose - !!y.loose)[0]; if (p) tell(it, p.code);
    }
    return out;
  };
  for (const r of Array.isArray(results) ? results : []) {
    const t = r && typeof r.key === 'string' ? byKey.get(r.key) : null;
    if (!t) continue;
    const sec = secrets && typeof secrets === 'object' ? secrets[t.key] : null; const may = sec?.over && typeof sec.over === 'object' ? sec.over : null;   // 재검증 — 계정마다 덮어도 되는 값의 지문(변경 · 첫 검증 · 옛 중앙은 싣지 않는다 = 언제나 저장)
    const row = { key: t.key, reg: t.reg, vcenterId: t.vcenterId, family: t.family, host: t.host, channel: t.channel, port: t.port, sshPort: t.sshPort, sameIp: t.sameIp, names: Array.isArray(t.names) ? t.names.slice(0, 4) : [] };
    for (const a of Array.isArray(r.accounts) ? r.accounts : []) {
      if (!a || a.state !== 'changed' || typeof a.account !== 'string') continue;   // 검증된 계정만 — 결과 모름 · 검증 대기는 건드리지 않는다
      const v = mode === 'change' ? sec?.plan?.[a.account] : (Array.isArray(sec?.verify) ? sec.verify.find((x) => x && x.account === a.account)?.value : null);
      if (!(typeof v === 'string' && v !== '')) { skip('no-value'); continue; }
      const ps = (await placesOf(row, a.account)).filter((p) => (p.value ?? p.common) !== v);   // 아직 새 값이 아닌 자리들 — 여럿일 수 있다(같은 주소의 등록 항목)
      const ats = [...new Set(ps.filter((p) => !p.loose).map(markOf).filter(Boolean))]; const it = { row, account: a.account, value: v, ats, at: ats[0] || '', over: null, hold: null, was: null, left: '', ours: () => false }; checked.push(it);   // ours(값) = 바꾸기 전에 이 계정이 쓰던 값인가(같은 서버인지 확실하지 않은 줄을 말할 근거)
      // 재검증 — 덮어도 되는 것은 **바꾸기 전의 값**뿐이다(중앙의 규칙과 같다 · unsaved.js judge). 언제나 저장하면 사람이 엣지에 넣은 값을 덮고, 다르다고 알리기만 하면 되돌아간 옛 값을 아무도 고치지 않았다(둘 다 재현)
      if (may) {
        const marks = Array.isArray(may[a.account]) ? may[a.account] : []; it.ours = (x) => marks.includes(mark(x) || '?'); const gone = (p) => marks.includes(mark(p.common) || '?');   // 줄이 사라져 바꾸기 전의 공통 비밀번호로 붙는다 — 다시 둔다
        const kept = (p) => p.hold || (p.loose && (!marks.includes('') || (p.value ?? p.common) == null));   // 같은 서버인지 확실하지 않은 자리는 **적지 못했다고 알려 온 계정**(marks 의 '')일 때만 — 적은 것을 사람이 되돌렸으면 다른 서버다 · 빈 값은 바꾸기 전의 값이라는 증거가 없다
        const todo = ps.filter((p) => !kept(p) && !(p.empty && !marks.includes('') && !gone(p)));
        const ok = todo.filter((p) => marks.includes(p.state === 'value' ? markOf(p) || '?' : '') || gone(p)); const no = todo.find((p) => !ok.includes(p) && !p.loose);
        if (no) it.left = no.state === 'value' ? 'differs' : 'unreadable';
        else if (ps.some((p) => kept(p) && !(p.shared && (p.hold || p.port)) && marks.includes((p.shared ? mark(p.common) : markOf(p)) || '?'))) it.left = heldCode(row);   // 바꾸기 전의 값이 남아 있다 — 덮지 않고 알린다(unsaved.js 의 hold 와 같은 규칙)
        if (!ok.length) { if (it.left) tell(it, it.left); continue; }   // 저장할 자리가 없거나 이미 그 값이다 · 덮지 않는다
        it.over = new Set(ok.map((p) => p.value ?? '')); it.hold = new Set(ps.filter((p) => p.loose && p.sid && !ok.includes(p)).map((p) => p.sid));
        it.ats = [...new Set(ok.map(markOf).filter(Boolean))]; it.at = it.ats[0] || '';   // 밀어낸 값은 **덮는 자리의 것뿐**이다 — 덮지 않은 줄(사람이 넣은 값 · 주소가 겹친 다른 VM 의 하나뿐인 값)의 지문까지 알리던 판은 중앙이 그것을 지나온 값으로 적어 다음 재검증이 그 줄을 덮었다(7차 재현)
      } else {
        const tries = [...(t.tries || []), ...(t.rootTries || [])]; if (mode === 'change' && a.oldFp) it.was = tries.find((x) => x?.fp === a.oldFp)?.value ?? null;   // 바꾸기 전에 통한 값 — 같은 서버인지 확실하지 않은 등록 항목을 가린다(storeEntry.js unsureOf)
        const ours = new Set([it.was, ...tries.filter((x) => x?.account === a.account).map((x) => x.value)]); if (ps.some((p) => p.hold && !p.shared && ours.has(p.value))) it.left = heldCode(row);   // 같은 서버인지 몰라 적지 않은 자리에 바꾸기 전의 값이 있다 — 중앙은 엣지의 등록부를 볼 수 없다
        // 첫 검증(뒤늦은 확정) — 바꾸기 전의 값을 모르는 대신 그 지문들이 왔다(unsaved.js firstMarks · 첫 칸 = 바로 앞의 값). 지문이 맞는 자리의 값을 ‘바꾸기 전의 값’ 으로 넘긴다 — 포트로 갈린 자리는 바로 앞의 값만(중앙의 judge 와 같다). 옛 중앙은 싣지 않는다 = 예전처럼 확실한 자리에만 적는다
        const prints = mode === 'verify' && Array.isArray(sec?.was?.[a.account]) ? sec.was[a.account].slice(0, 200) : null; it.ours = (x) => ours.has(x) || !!prints?.includes(mark(x) || '?');
        if (prints) {
          const nth = (p) => { const m = mark(p.value ?? p.common); return m ? prints.indexOf(m) : -1; };
          const mine = ps.filter((p) => p.loose && !p.hold && (p.port ? nth(p) === 0 : nth(p) >= 0)).sort((x, y) => nth(x) - nth(y)); if (mine.length) it.was = mine[0].value ?? mine[0].common;
          if (mine.some((p) => (p.value ?? p.common) !== it.was) || ps.some((p) => p.hold && !p.shared && nth(p) >= 0)) it.left = heldCode(row);
        }
        const was = seen?.get(`${t.key}\n${a.account}`); const nowFp = was ? await storedFp(now, row, a.account) : '';   // 지금 못 읽으면('') 저장을 시도해 까닭을 실패로 남긴다 — ‘그 사이 바뀜’ 으로 지나가지 않는다
        if (was && nowFp && nowFp !== was) { skip('changed-meanwhile'); continue; }   // 로그인을 확인하는 사이 사람이 다시 저장한 값은 덮지 않는다
      }
      items.push(it);
    }
  }
  if (!items.length) return finish();
  const ready = keyReady(); const shut = ready.ok ? null : { code: ready.code === 'passwords-need-encryption' ? 'edge-plain' : 'write-failed', reason: ready.reason };   // 적을 수 없어도 판정은 같은 함수가 한다 — 자리가 없는 서버는 그 까닭(엣지 등록부에 없음 …)으로 센다
  // 등록부마다 한 번만 쓴다(`syncStoredMany`). _sync 는 시험이 끼우는 한 건짜리 자리다.
  let done; const opt = { match: 'host', ...(split ? { split: true } : {}), ...(shut ? { shut } : {}) };
  if (_sync) { done = []; for (const it of items) { try { done.push(await _sync(it.row, it.account, it.value, { ...opt, ...(it.over ? { over: it.over, ...(it.hold.size ? { hold: it.hold } : {}) } : {}), ...(it.was != null ? { was: it.was } : {}) })); } catch { done.push(null); } } }
  else { try { done = await syncStoredMany(items.map(({ row, account, value, over, hold, was }) => ({ row, account, value, over, hold, was })), opt); } catch { done = items.map(() => null); } }
  const queued = [];
  done.forEach((s, i) => {
    const it = items[i]; if (!s) { fail('internal'); tell(it, 'internal', it.at); return; }
    out.updated += s.updated.length;
    for (const k of s.skipped) skip(k.code);
    for (const f of s.failed) fail(f.code);
    const no = s.failed[0]?.code || (s.skipped.some((k) => k.code === 'edge-plain') ? 'edge-plain' : '');   // 적지 못했다
    for (const x of it.ats) if ((s.updated.length && !no) || x !== it.at) out.was.push({ key: it.row.key, account: it.account, at: x });   // 못 적었으면 첫 지문은 아래 알림이 싣는다
    if (no) tell(it, no, it.at);
    else if (it.left || (it.over && s.skipped.some((k) => k.code === 'changed-meanwhile'))) tell(it, it.left || 'differs');
    if (!no && s.updated.includes('gpu-guest') && (!it.left || isHeldCode(it.left))) queued.push(it);
  });
  // v3.116(B1): 이 묶음이 넣은 VM 전용 항목을 **한 번에** 쓴다(엣지 로컬 설정 — 예전에는 VM 마다 파일 전체를 다시 썼다). 끝내 못 쓴 것은 갱신이 아니라 실패로 회신한다.
  flushGuestCopiesFinal();
  const lost = takeCopyFailed(''); const n = Math.min(out.updated, lost.local + lost.edge);
  if (n > 0) {
    out.updated -= n; out.failed += n; out.reasons['write-failed'] = (out.reasons['write-failed'] || 0) + n;
    const after = storeView({ match: 'host' }); for (const it of queued) if (!(await after(it.row, it.account)).some((p) => p.where === GUEST_STORE.where && p.value === it.value)) tell(it, 'write-failed', it.at);   // 어느 VM 을 못 적었는가 — 게스트 설정만 본다(같은 주소의 등록 줄에 적힌 것을 보고 넘어가던 판은 그 VM 을 아무도 몰랐다 · 재현)
  }
  return finish();
}
/** 엣지가 이 묶음에서 바꾸고 확인한 값이 이 엣지의 공통 비밀번호와 같은 서버 — 앞선 거부 기록을 지운다(저장을 마친 뒤 부른다 — 줄이 새로 생겼을 수 있다). first = 변경의 뒤늦은 검증이라고 중앙이 알렸다(그 밖의 검증은 재검증이거나 알 수 없다 — 지우지 않는다). 그 묶음에 섞여 온 재검증(`again` — 앞서 저장하지 못한 서버)도 지우지 않는다: 바꾼 것이 아니다. */
export async function rejoinEdge({ mode, first = false, targets, results, secrets }) {
  if (mode !== 'change' && !(mode === 'verify' && first === true)) return;
  const byKey = new Map((Array.isArray(targets) ? targets : []).filter((t) => t && typeof t.key === 'string').map((t) => [t.key, t]));
  for (const r of Array.isArray(results) ? results : []) { const row = r ? byKey.get(r.key) : null; const t = row?.again === true ? null : row; const sec = t ? secrets?.[t.key] : null;
    for (const a of t && Array.isArray(r.accounts) ? r.accounts : []) if (a?.state === 'changed' && a.loginNo > 0) await rejoinShared(t, a.account, () => (mode === 'change' ? sec?.plan?.[a.account] : (Array.isArray(sec?.verify) ? sec.verify : []).find((x) => x?.account === a.account)?.value) || '', { match: 'host', loginNo: a.loginNo }); }
}
/** 이 프로세스의 메모리 안에서만 견주는 지문 — 엣지에 원장 DB(지문 열쇠)를 만들지 않는다. */
const MEM_KEY = crypto.randomBytes(32); const memFp = (v) => crypto.createHmac('sha256', MEM_KEY).update(String(v)).digest('base64url');
/** 이 대상 · 계정의 저장 값 지문(자리가 여럿이면 모아서) — 저장할 것이 없거나 하나라도 못 읽으면 ''. 같은 서버인지 확실하지 않은 자리(loose)는 보지 않는다. */
const storedFp = async (view, row, account) => { const ps = (await view(row, account)).filter((p) => p.state !== 'moved' && !p.loose); return ps.some((p) => p.state !== 'value') ? '' : ps.map((p) => memFp(p.value)).join(','); };
/** 검증 묶음을 돌리기 전에 본 저장 값의 지문(`<대상>\n<계정>` → 지문) — 도는 사이 바뀐 값을 가린다. */
export async function edgeStoredSeen(targets = []) {
  const out = new Map(); const view = storeView({ match: 'host' });
  for (const t of targets) for (const v of Array.isArray(t.verify) ? t.verify : []) if (v && typeof v.account === 'string') { const fp = await storedFp(view, t, v.account).catch(() => ''); if (fp) out.set(`${t.key}\n${v.account}`, fp); }
  return out;
}

/* ── 공통 계정 · iDRAC 스캔 대역(회차 단위 — v3.94) ─────────────────────── */

/**
 * 공통 값 하나를 갱신해도 되는가(순수) — 그 값을 쓰는 서버가 **전부** 이 작전(v3.118 — 같은 작전 이름의 회차 전체)에서 검증됐고 새 값이 전부 같을 때만.
 * @param {string[]} userKeys 그 공통 값을 쓰는 서버의 대상 key 전부 · @param {(key:string)=>string|null} fpOf 이 작전이 그 서버 · 그 계정에 검증한 새 값의 지문(검증되지 않았으면 null)
 * @returns {'none'|'update'|'stale'} none = 이 작전이 그 서버들을 건드리지 않았다 · stale = 일부만 바뀌었거나 값이 갈린다(건드리지 않는다 — 저장 값이 낡았다)
 */
export function sharedVerdict(userKeys, fpOf, { single = false } = {}) {
  const fps = userKeys.map((k) => fpOf(k));
  if (!fps.some(Boolean)) return 'none';
  if (!single || !userKeys.length || fps.some((f) => !f) || new Set(fps).size !== 1) return 'stale';
  return 'update';
}

/**
 * 회차를 닫을 때 — 공통 계정(OS) · iDRAC 스캔 대역 계정을 규칙에 맞으면 갱신하고, 낡게 된 수를 돌려준다(값 · 지문 · 계정 이름 없음). 던지지 않는다.
 * @returns {Promise<{ran:boolean, why?:string, accounts:{updated:number, stale:number, failed:number, same?:number}, scanRanges:{updated:number, stale:number, failed:number}, errors:string[]}>} same = 이미 새 값이던 공통 계정(있을 때만)
 */
export async function syncSharedForOp(opId, { by = '', _deps = null } = {}) {
  const tally = () => ({ updated: 0, stale: 0, failed: 0 });
  let noted = '';
  const out = { ran: false, accounts: tally(), scanRanges: tally(), guestShared: tally(), guestScans: tally(), idracAccounts: tally(), errors: [] };
  if (demoChannelsInUse()) return { ...out, why: 'demo' };
  try {
    const { opRowRaw, pwDb } = await import('./db.js');
    const op = await opRowRaw(opId);
    if (op.cfg?.settings?.credSync === false) return { ...out, why: 'disabled' };
    out.ran = true;
    noted = `shared:${op.id}`; noteRunStart(noted, 'shared');
    // 반증 C6: 여러 저장소를 쓰는 동안 업그레이드 재시작이 끼어들지 않게(noted — 끝에서 반드시 지운다)
    flushGuestCopiesFinal();   // N1: 모아 둔 VM 전용 항목을 먼저 쓴다(아래 판정이 최신 저장소를 본다) · B5: 실패한 묶음은 시도 상한까지 다시 써 본다
    if (op.kind === 'os') {   // 3회차 L1: 게스트 계정을 다루는 OS 회차의 요약에만 · B5: **이 회차의** 실패만(회차를 모르는 항목 '' 은 호출부가 opId 를 주기 전까지 여기서 함께 가져간다)
      const mine = takeCopyFailed(op.id); const anon = takeCopyFailed('');
      if (mine.edge + anon.edge) out.errors.push('edge-copy-failed');
      if (mine.local + anon.local) out.errors.push('guest-copy-failed');
    }
    const db = await pwDb();
    const left = new Map(); const can = startNote(db, op);
    await sharedPass(out, { db, kind: op.kind, campaign: String(op.campaign ?? ''), single: op.cfg?.method === 'single', ownOp: op.id, by, _deps, left, dutyOf: () => dutySince(op) });
    leaveNote(db, op, out, { left, can });
  } catch (e) {
    out.errors.push(String(e?.code || 'internal').slice(0, 40));
  } finally { if (noted) noteRunEnd(noted); }
  return out;
}

/**
 * 공통 값 판정 · 갱신의 본체 — 회차를 닫을 때(`syncSharedForOp` · `ownOp` = 닫는 회차)와 작전 단위 다시 판정(`rejudgeShared` · `ownOp` = null)이 **같은 코드**를 돈다.
 * 다른 점은 하나: `ownOp` 가 있으면 그 회차가 직접 검증한 서버가 하나는 있는 공통 값만 보고, 없으면(사람이 고른 다시 판정) 이 작전이 검증한 서버가 하나라도 있는 공통 값을 본다.
 * 갱신 조건(쓰는 서버 **전부**가 이 작전에서 검증됐고 원장의 현재 값이 한 값 · 단일 비밀번호 방식)은 같다. 던질 수 있다(부르는 쪽이 요약의 errors 로 받는다).
 * `left` 에는 새 값이 되지 못한 공통 계정의 번호를 담는다(→ 'open' 메모에 남길 것: 저장이 실패했다 · 다시 판정이 이번에는 가리지 못했다 · 'skip' 판정이 일부러 건너뛰었다 — 다시 판정은 앞으로도 쓰지 않는다 · '' 쓰기 직전에 그 계정이 바뀌었거나 회차가 돌기 시작해 이번에는 쓰지 않았다) — 요약(out)은 그대로 응답이 되므로 거기 싣지 않는다.
 */
async function sharedPass(out, { db, kind, campaign, single, ownOp = null, by = '', _deps = null, canWrite = null, left = new Map(), dutyOf = guestDuty }) {
  // 다시 판정(ownOp 없음 — v3.118 2차 S5)의 두 가지 좁힘:
  //  · **로그인 확인 없이 쓰는 저장처**(게스트 공용 · 게스트 조사 작업 · iDRAC 스캔 대역 · iDRAC 공통 계정)에는 쓰지 않는다 — 회차를 닫을 때의 갱신은 방금 끝난 검증이 근거지만,
  //    다시 판정은 언제든(몇 주 뒤에도) 불리고 그 저장처들은 새 값으로 들어가 보지 않고 쓴다. 원장 값이 그 사이 서버 값이 아니게 됐어도 걸러 줄 것이 없다. 건너뜀으로 세고
  //    `unchecked-store` 를 남긴다(사람이 그 저장처를 직접 고친다). OS 공통 계정은 쓰기 전에 서버 한 대로 새 값 로그인을 보는 길(saveAccountChecked)이라 그대로 쓴다.
  //  · 쓰기 직전에 `canWrite()` 를 다시 본다(판정이 양보하는 사이 그 작전의 회차가 열리거나 돌기 시작했으면 쓰지 않는다 — `running`).
  const blindOk = !!ownOp;
  const skipBlind = (k) => { out[k].stale += 1; out.errors.push('unchecked-store'); };   // 건마다 남긴다(합계의 reasons 가 그 수다)
  // 평문으로 저장하는 엣지로 내려가는 공통 값(`plainEdgeCheck`)은 옛 값으로 둔다 — 낡음으로 세고 사유를 남긴다. 저장된 값이 이미 새 값이면 막을 것이 없다.
  const plainEdge = await plainEdgeCheck();
  const skipPlain = (k) => { out[k].stale += 1; out.errors.push('edge-plain'); };
  const writable = () => { if (!canWrite || canWrite()) return true; if (!out.errors.includes('running')) out.errors.push('running'); return false; };
  {
    const op = { id: ownOp, kind, campaign };
    // v3.118(사용자 결정 '작전 단위로' — 재현: 같은 작전을 법인별 회차 둘로 나누면 어느 회차도 '전부' 를 채우지 못해 공통 값이 영영 낡은 채였다):
    //   **같은 작전 이름(campaign)의 어느 회차에서든** 검증됐고 지금도 원장의 현재 값인 (서버, 계정). 원장 행의 campaign 은 그 현재 값을 검증한 회차의 작전 이름이다
    //   (`commitVerified` 가 적고, 포탈이 검증하지 않은 값이 현재 값 자리에 오면 `markCheck` 가 비운다) — 닫힌 회차 · 이력이 정리된 회차의 것도 원장에 남아 있다.
    //   예정 값이 걸려 있거나(다른 회차가 바꾸는 중 · 결과 모름) 거부 표지가 있는 계정은 들어오지 않는다. 대상 수만큼 SQL 을 돌리지 않는다(원장을 조각으로 한 번 훑는다 — `eachDone`).
    //   · 종류(OS · iDRAC)는 아래 분기가 보는 대상 key 의 접두(bm: · vm: · idrac:)로 갈린다 — 같은 작전 이름의 OS 회차와 iDRAC 회차는 서로의 서버를 세지 않는다.
    //   · **닫는 회차가 그 공통 값을 쓰는 서버를 하나도 직접 검증하지 않았으면 보지 않는다**(`own` — 'none'): 이 회차와 무관한 공통 값을 닫을 때마다 다시 쓰지 않고
    //     (실패한 저장의 자동 재시도가 되지 않게), 같은 이름을 다시 쓴 옛 작전의 서버만으로는 갱신이 일어나지 않는다.
    //   · 같은 이름의 **옛 작전**은 원장에서 구별되지 않는다(작전은 이름뿐이다 — 다음 회차가 끝난 서버를 건너뛰는 `campaignDoneKeys` 와 같은 기준). 섞여도 갱신은
    //     '쓰는 서버 전부의 **원장 현재 값**(거부 표지 없음)이 한 값' 일 때뿐이라, 옛 값이 다르면 낡음으로 남는다(틀린 값을 쓰지 않는다 — 안전 방향).
    const verified = new Map();   // key → 원장의 계정 이름들(적힌 그대로) — 이 작전 전체
    const own = new Set();        // `${key}\n${원장의 계정 이름}` — 그중 이 회차가 직접 검증한 것
    const doubt = new Map();      // key → 이 작전이 검증했지만 지금은 믿을 수 없는 계정 이름들(다시 판정에서만 — `eachDone`)
    const ownKeys = new Set();
    await eachDone(db, op, (r) => {
      if (r.mine < 0) { doubt.set(r.key, [...(doubt.get(r.key) || []), r.account]); return; }
      if (!verified.has(r.key)) verified.set(r.key, []);
      verified.get(r.key).push(r.account);
      if (r.mine) { own.add(`${r.key}\n${r.account}`); ownKeys.add(r.key); }
    });
    if (!own.size && !doubt.size) return;
    // 등록 항목 → 원장의 기록 번호 — '이 항목의 서버가 이 작전에서 검증됐는가' 를 묻는 열쇠다. 등록 번호로 물으면, 그 줄의 주소를 고치기 전 서버의 검증을 뒤 서버의 것으로 센다(targets.js)
    const unread = () => { out.errors.push('registry-unreadable'); if (single && op.kind === 'os') out.accountsUnread = true; };   // 단일 비밀번호가 아니면 공통 계정을 바꿀 일이 없다
    let recOf; try { recOf = await (_deps?.recordFinder || recordFinder)(db, op.kind); } catch { unread(); return; }
    const memo = new Map();
    const pause = createYielder();
    /** 그 서버의 원장에 적힌 이 계정의 이름(없으면 ''). user = { key, win } — win 은 그 서버가 Windows 인가(`sameName`). acct null = 계정의 이름도 모른다(열지 못한 구분 전체 계정): 그 서버에서 바꾼 계정이면 그것일 수 있다. */
    const nameIn = (names, { key, win }, acct) => { const l = names.get(key) || []; return (acct === null ? l.find((n) => own.has(`${key}\n${n}`)) || l[0] : l.find((n) => n === acct) || l.find((n) => sameName(win, n, acct))) || ''; };
    const nameOn = (user, acct) => nameIn(verified, user, acct);
    const valueOf = async (user, acct) => {   // 값은 이 함수 안에서만 — 밖으로는 지문과(갱신할 때) 값 하나만 나간다
      const name = nameOn(user, acct);
      if (!name) return null;
      const id = `${user.key}\n${name}`;
      if (!memo.has(id)) { const c = await L.currentValue(user.key, name); memo.set(id, c.ok ? { fp: await L.fingerprint(c.value), value: c.value } : ['empty', 'other-server'].includes(c.reason) ? null : { lost: true }); }   // lost — 값은 있는데 열지 못했다(암호화 키가 바뀜) · null — 훑은 뒤에 그 줄이 비워졌거나 다른 서버의 것이 됐다
      return memo.get(id);
    };
    /**
     * VM 전용 항목들(list — v = 든 값) 가운데 그 값을 원장이 아는 것 — 알면 이 포탈이 적었거나 확정할 때 본 값이라 지워도 된다. 모르면 확정한 뒤에 사람이 넣은 값이다(서버에서 직접 바꾸고 맞춰 둔 것 — 지우면 되찾을 곳이 없다 · 재현).
     *  · 아는 값 = 지나온 값(`ledger.pastFps`) · 확정할 때 포탈에 있던 값(`ledger.seen`) — 저장 못 한 서버의 판정(unsaved.js)과 같은 기준이다.
     *  · 빈 값은 확정할 때 이미 비었거나 못 열었고(‘?’) 그 뒤로 적지도 못한 자리일 때만 안다. 그 뒤에 빈 자리는 까닭을 모른다(암호화 키가 바뀌어 못 여는 값일 수 있다 — 지우면 원래 키를 되돌려도 없다).
     *  · 표지가 없으면(NULL) 그때 무엇이 있었는지 적혀 있지 않다: 저장 계정 갱신을 끈 회차가 바꾼 서버는 사람이 맞추는 자리라 모르는 쪽이고, 이 칸이 없던 판이 바꾼 서버는 예전 규칙(C2)대로 안다고 본다.
     */
    const knows = async (list, acct) => {
      const asked = list.map((u) => { const key = recOf(u.reg, u.item); return { u, key, name: nameOn({ key, win: u.win }, acct) }; }); const marks = seenMarks(db, asked); const out = [];
      for (const { u, key, name } of asked) {
        await pause(); const m = marks.get(`${key}\n${name}`); const seen = m?.seen == null ? '' : m.seen.slice(m.seen.indexOf('|') + 1); const fp = u.v ? await L.fingerprint(u.v) : '?';
        if (((u.v || !L.seenStored(seen)) && L.seenFps(seen).includes(fp)) || (u.v && (await L.pastFps(key, name)).has(fp)) || (m?.seen == null && m?.sync !== 0)) out.push(u);
      }
      return out;
    };
    /**
     * @param {Array<{reg:string, item:object, win:boolean}>} list 그 공통 값을 쓰는 서버 전부(reg = 등록 번호 · '' 면 이 값으로 검증된 것이 아니다 — 저장된 계정 이름이 다르다) @param {string|null} acct 계정 이름(null = 모름 — `nameIn`)
     * @returns {Promise<{verdict:'none'|'update'|'stale', value:string|null, shut?:boolean, wait?:boolean}>} 'none' 은 **이 작전이 그 값을 쓰는 서버를 하나도 바꾸지 않았다** 는 뜻 하나뿐이다 — 바꿨는데 정하지 못한 것(의심스러움 · 열지 못함 · 그 사이 비워짐)은 'stale' 이다(6E 반증 R4 — 못 읽은 것을 ‘할 일 없음’ 으로 세던 판은 메모를 거뒀다)
     *   shut = 쓰는 서버가 모두 검증됐는데 원장의 새 값을 열지 못해 정하지 못했다
     *   wait = 다시 판정이 이번에는 가리지 못했다 — 쓰는 서버가 모두 이 작전이 바꾼 것인데 지금은 믿을 수 없거나(회복되면 갱신한다) 세기만 하는 작전이다. 작전 밖의 서버도 쓰는 것은 가린 것이다(일부러 건너뛴다)
     *   held = 다시 판정이 건너뛰는데 저장된 값(stored — 준 때만)이 이미 새 값이다: 이 작전이 바꾼 서버가 모두 그 값이다(사람이 직접 넣었다 — 더 할 일이 없다)
     */
    const judge = async (list, acct, stored = '') => {
      const users = list.map((u) => ({ key: u.reg ? recOf(u.reg, u.item) : '', win: u.win })); const stale = { verdict: 'stale', value: null };
      // v3.118: 이 회차가 직접 검증한 서버가 하나는 있어야 본다 · 이 작전이 바꿨지만 지금 확인할 수 없는 서버(재검증 거부 · 다른 회차가 바꾸는 중)가 쓰면 ‘바꾸지 않았다’ 가 아니다
      const held = async () => { const mine = users.filter((u) => nameOn(u, acct)); for (const u of mine) { if ((await valueOf(u, acct))?.value !== stored) return false; await pause(); } return !!mine.length; };
      const skip = async () => ({ ...stale, wait: !ownOp && users.every((u) => nameOn(u, acct) || nameIn(doubt, u, acct)), held: !ownOp && await held() });
      if (!users.some((u) => own.has(`${u.key}\n${nameOn(u, acct)}`))) return users.some((u) => nameIn(doubt, u, acct)) ? skip() : { verdict: 'none', value: null };
      if (!single || !users.every((u) => nameOn(u, acct))) return skip();   // v3.95: 쓰는 대상이 수천(VM)일 수 있다 — 전부 검증된 것이 아니면 값을 풀어 보지 않는다(풀어도 갱신하지 않는다)
      const got = new Map(); const keys = users.map((u) => u.key);
      for (const u of users) { got.set(u.key, await valueOf(u, acct)); await pause(); }   // 반증 C7(실측 8,000대 207ms 동안 타이머가 한 번도 못 돌았다): 시간 기준 양보
      const vals = [...got.values()]; if (vals.some((v) => !v?.fp)) return { ...stale, shut: vals.every(Boolean) && new Set(vals.map((v) => v.fp).filter(Boolean)).size < 2 };   // 그 사이 비워진 줄이 있거나 연 값끼리 이미 갈리면 열어도 갱신하지 않는다 — 건너뜀이다
      const verdict = sharedVerdict(keys, (k) => got.get(k).fp, { single });
      return { verdict, value: verdict === 'update' ? got.get(keys[0]).value : null };
    };

    if (op.kind === 'os') {
      const D = _deps || {};
      const [B, KS, REFS] = await Promise.all([D.bmstor || import('../bmstor/registry.js'), D.keyStore || import('../bmusage/onboard/keyStore.js'), D.refs || import('../bmusage/onboard/refs.js')]);
      if (B.registryLoadError?.() || KS.keyStoreLoadError?.()) unread();
      else {
        const users = new Map();   // 공통 계정 id → 그 계정으로 접속하는 서버들 { s, ef }(ef = 그 계정을 쓰는 쪽의 판정 · 중앙 등록부 · 엣지 위임 서버는 중앙 공통 계정을 쓰지 않는다)
        let unsure = '';           // 어느 계정으로 붙는지 모르는 서버가 있다(키볼트 저장소 · 법인 목록 · 상태 파일을 못 읽음) — 그 서버가 쓸 수 있는 계정은 ‘쓰는 서버 전부 확인’ 을 말할 수 없다: 'kv' 구분 전체 계정만(묶음에 지정이 없는 서버) · 'all' 묶음 공통 계정도(사용자 구분 · 상태 파일)
        for (const s of B.listBmServersRaw()) {
          if (String(s.agent || '').trim()) continue;
          // 키볼트: 전용 계정을 일부 기능에만 쓰는 서버는 물려받은 쪽의 계정도 쓰는 것이다(그 서버를 빼고 세면 확인하지 않은 값이 그 계정에 저장된다)
          const sides = REFS.accountSides(s); for (const x of sides) if (x.unread) unsure = x.ef.unreadable || String(s.kind || '').trim() ? 'all' : unsure || 'kv';
          const used = new Map(); for (const { ef } of sides) if (ef.accountId && !used.has(ef.accountId) && (ef.source === 'own' || isInherited(ef.source))) used.set(ef.accountId, ef);
          for (const [id, ef] of used) {
            if (REFS.splitOfAccount?.(s, id)) continue;   // 이 서버만의 비밀번호로 붙는 서버는 공통 비밀번호를 쓰지 않는다 — 세면 그 계정은 다시 갱신될 길이 없다
            if (!users.has(id)) users.set(id, []);
            users.get(id).push({ s, ef });
          }
        }
        // 말없이 넘어가던 판은 공통 계정이 옛 값으로 남고, 파일이 돌아온 뒤 첫 수집이 거부돼 그 계정 전체가 멈췄다(재현). 모르는 것과 무관한 계정은 그대로 갱신한다 — 남겨 두면 같은 일이 난다
        if (unsure) { unread(); for (const id of [...users.keys()]) if (unsure === 'all' || KS.isKvAccId?.(id)) users.delete(id); }
        const done = new Set(); const until = Date.now() + PROBE_MORE_MS;   // done = 갱신한 계정으로 붙는 서버의 기록 번호
        for (const [accId, list] of users) {
          const acc = KS.accountById(accId); const lost = !!acc && !acc.password && (!!acc.bad || KS.accountPasswordLost?.(accId) === true);   // 저장된 비밀번호를 열지 못했다(암호화 키가 바뀜) — ‘비밀번호 없음’ 과 같은 꼴로 온다. 열지 못한 구분 전체 계정은 이름도 모른다
          if (!acc || acc.kind !== 'os' || !(acc.password || lost) || acc.logon === 'ad') continue;   // 비밀번호가 없는(키) 계정 · 디렉터리 계정은 대상이 아니다
          const { verdict, value, shut, wait, held } = await judge(list.map(({ s }) => ({ reg: `bm:${s.id}`, item: s, win: lc(s.os) === 'windows' })), lost && !acc.username ? null : acc.username, acc.password);
          if (verdict === 'none') continue;
          if (held) { out.accounts.same = (out.accounts.same || 0) + 1; continue; }   // 낡은 것이 아니다 — 메모에도 남기지 않는다(8차 재현: 작전 밖의 서버가 붙은 뒤에는 사람이 새 값을 넣어도 메모가 걷히지 않았다)
          /** 새 값이 되지 못했다 — codes 가 있으면 실패(까닭), 없으면 건너뜀. */
          const keep = (codes) => { out.accounts.stale += 1; left.set(accId, codes || wait ? 'open' : verdict === 'stale' ? 'skip' : ''); if (codes) { out.accounts.failed += 1; for (const c of codes) out.errors.push(c); } };
          // 열지 못한 값은 ‘할 일 없음’ 이 아니다(6E 반증 R4 — 다시 판정이 0 · 0 · 0 을 답하고 메모를 거뒀다): 실패로 세고 까닭을 말한다. 열지 못한 계정을 새 값으로 덮지도 않는다 — 무엇이 들어 있었는지 모른다
          const closed = [...(shut ? ['account-ledger-lost'] : []), ...(lost && (shut || verdict === 'update') ? ['account-lost'] : [])];
          if (verdict === 'stale' || closed.length) { keep(closed.length ? closed : null); continue; }
          // 쓰기는 서버 접속 화면과 같은 길 — 그 계정을 쓰는 서버 한 대(계정과 OS 가 같은 서버)로 새 값 로그인을 먼저 본다(실패하면 저장하지 않는다)
          //   확인할 서버가 꺼져 있거나 비밀번호 로그인을 받지 않으면 다른 서버로 이어서 본다(H-1 · 6E-1 — 한 대 때문에 공통 계정이 옛 값으로 남아 그 계정의 수집이 모두 멈췄다): 이 서버들은 전부 이 값으로 검증됐다. 틀린 값이었을 수 있는 답에서는 멈춘다(`mayAskNext`)
          const fam = KS.accountFamily(acc); const { pinnedLast } = await import('../sshaccess/service.js'); const probes = pinnedLast(list).map(({ s }) => s).filter((s) => !(s.os === 'linux' || s.os === 'windows') || s.os === fam).slice(0, PROBE_TRIES);
          let r = null; const why = new Set(); const same = acc.password === value;   // 판정할 때 이미 새 값이었다
          for (const probe of probes.length ? probes : [null]) {
            // v3.116: 판정이 양보하는 사이 그 계정이 바뀌었으면(이름 · 값 · 종류) 쓰지 않는다 — 새 값이 바뀐 계정에 적히지 않게(게스트 공용 계정의 S-2 와 같은 규칙)
            const now = KS.accountById(accId);
            if (!now || now.kind !== acc.kind || now.username !== acc.username || now.password !== acc.password || now.logon !== acc.logon || !writable()) { r = null; break; }
            try { const save = D.saveAccountChecked || (KS.isKvAccId?.(acc.id) ? (await import('../keyvault/ops.js')).saveKindPassword : (await import('../sshaccess/service.js')).saveAccountChecked); r = await save({ input: { id: acc.id, password: value }, verifyServerId: probe?.id || '', by }) || { ok: false }; }
            catch { r = { ok: false }; }
            const next = mayAskNext(r); if (!next) why.clear();   // 멈춘 까닭이 있으면 그것만 · 볼 서버를 다 봤으면 서버마다의 까닭을 모두
            why.add(accountFail(r)); if (!next || Date.now() > until) break;
          }
          // 저장하지 못했어도 그 계정에 새 값이 이미 들어 있으면 갱신된 것이다(사람이 먼저 넣었거나 겹친 다시 판정이 적었다) · 이미 새 값이던 계정은 갱신으로 세지 않는다(저장하는 길은 그대로 밟는다 — 새 값을 먼저 넣어 둔 동안 거부돼 멈춘 계정이 풀린다)
          if (r?.ok || KS.accountById(accId)?.password === value) { if (same) out.accounts.same = (out.accounts.same || 0) + 1; else out.accounts.updated += 1; for (const { s } of list) done.add(recOf(`bm:${s.id}`, s)); }
          else keep(r ? why : null);
        }
        savedMemos(db, campaign, done);
      }
      await syncGuestShared({ D, out, judge, knows, touched: await touchedVcenters(db, op, ownKeys), blindOk, skipBlind, plainEdge, skipPlain, writable, dutyOf });
    } else if (op.kind === 'idrac') {
      const D = _deps || {};
      const [SR, R] = await Promise.all([D.scanRanges || import('../idrac/scanRanges.js'), D.idrac || import('../idrac/registry.js')]);
      if (SR.scanRangesLoadError?.() || R.registryLoadError?.()) out.errors.push('registry-unreadable');
      else {
        const devices = R.loadRegistry().filter((s) => s && s.type !== 'ome');
        for (const row of SR.listScanRanges()) {
          const e = SR.getScanRangeRaw(row.id);
          if (!e || !e.username || !e.password) continue;
          const inScope = R.makeScanReplaceScope({ scanRangeId: e.id, ranges: e.ranges });
          const mine = devices.filter((s) => inScope(s) && !R.isHpeEntry(s));   // 그 대역이 등록한 Dell 장비 전부(HPE 는 iLO 계정이 따로다)
          if (!mine.length) continue;
          // 장비에 저장된 계정 이름이 대역 계정과 다르면 그 장비는 이 값으로 검증된 것이 아니다(검증 안 됨으로 본다)
          const { verdict, value } = await judge(mine.map((s) => ({ reg: sameName(false, s.username, e.username) ? `idrac:${s.id}` : '', item: s, win: false })), e.username);
          if (verdict === 'none') continue;
          if (verdict === 'stale') { out.scanRanges.stale += 1; continue; }
          if (!blindOk) { skipBlind('scanRanges'); continue; }
          if (plainEdge(e.agent) && e.password !== value) { skipPlain('scanRanges'); continue; }   // 그 엣지는 찾은 장비를 이 계정으로 자기 등록부에 적는다
          const gap = e.password === value ? '' : await edgeRangeGap(e, inScope, mine); if (gap) { out.scanRanges.stale += 1; out.errors.push(gap); continue; }
          if (!writable()) { out.scanRanges.stale += 1; continue; }
          const now = SR.getScanRangeRaw(row.id);   // v3.116: 쓰기 직전에 다시 읽어 계정 이름 · 값이 그대로일 때만
          if (!now || now.username !== e.username || now.password !== e.password) { out.scanRanges.stale += 1; continue; }
          let r;
          try { r = SR.saveScanRanges({ id: e.id, datacenterId: e.datacenterId, password: value }); } catch { r = { ok: false }; }
          if (r?.ok && !(r.droppedSecrets || []).length) out.scanRanges.updated += 1; else { out.scanRanges.failed += 1; out.scanRanges.stale += 1; }
        }
        // v3.95: iDRAC 공통 계정(온보딩이 장비 항목에 **복사**해 쓰는 계정 — keyStore kind 'idrac'). 쓰는 대상 = 사본 기록(copies) 중 지금 등록부에 있는 Dell 장비.
        //   사본 기록은 추가만 된다 — 지금 그 장비에 저장된 계정 이름이 다르면(사람이 바꿨다) 이 값으로 검증된 것이 아니다(검증 안 됨으로 본다).
        const KS = D.keyStore || await import('../bmusage/onboard/keyStore.js');
        if (KS.keyStoreLoadError?.()) out.errors.push('registry-unreadable');
        else {
          const byId = new Map(devices.map((s) => [String(s.id), s]));
          for (const acc of KS.listAccountsRaw()) {
            if (!acc || acc.kind !== 'idrac' || !acc.username || !acc.password) continue;
            const mine = [...new Set((acc.copies || []).map(String))].map((id) => byId.get(id)).filter((s) => s && !R.isHpeEntry(s));
            if (!mine.length) continue;
            const { verdict, value } = await judge(mine.map((s) => ({ reg: sameName(false, s.username, acc.username) ? `idrac:${s.id}` : '', item: s, win: false })), acc.username);
            if (verdict === 'none') continue;
            if (verdict === 'stale') { out.idracAccounts.stale += 1; continue; }
            if (!blindOk) { skipBlind('idracAccounts'); continue; }
            if (!writable()) { out.idracAccounts.stale += 1; continue; }
            const now = KS.listAccountsRaw().find((x) => x && x.id === acc.id);   // v3.116: 쓰기 직전에 다시 읽어 계정 이름 · 값이 그대로일 때만
            if (!now || now.kind !== 'idrac' || now.username !== acc.username || now.password !== acc.password) { out.idracAccounts.stale += 1; continue; }
            let r;
            try { r = saveIdracCommonAccount(KS, acc, value, by); } catch { r = { ok: false }; }
            if (r?.ok && !(r.droppedSecrets || []).length) out.idracAccounts.updated += 1; else { out.idracAccounts.failed += 1; out.idracAccounts.stale += 1; }
          }
        }
      }
    }
  }
}

/**
 * 엣지가 스캔하는 대역에 **이 작전이 바꾸지 않은 장비**가 있는가 — 그 엣지는 찾은 장비를 자기 등록부에 적는다(중앙 등록부에는 없다). 중앙이 아는 장비만 세어 ‘전부 검증됨’ 이라 하던 판은 대역의 비밀번호를 바꿨고,
 *   그 뒤의 스캔이 아직 옛 비밀번호인 장비들에 새 값을 보냈다(재현 — 계정 잠금). 근거는 그 엣지가 올린 서버 목록이다(collector/remoteInventory.js — 중앙의 메모리).
 *  · 받은 목록이 없다(재시작 직후 · 수집 서버로 등록하지 않은 엣지) · 일부만 받았다 · 오래됐다(central/idracDirect.js 와 같은 기준) · 어느 대역의 장비인지 싣지 않는 옛 엣지다 → 모른다.
 *  · 같은 장비 = 서비스 태그가 같다 · 주소가 같고 태그가 서로 다르게 적혀 있지 않다. HPE 장비는 iLO 계정이 따로라 세지 않는다.
 * iDRAC 공통 계정에는 이 확인이 없다 — 엣지로 보내는 목록에는 그 계정의 이름만 실리고, 엣지는 자기 저장소의 값을 쓴다(bmusage/onboard/edgeDeploy.js).
 * @param {object} e 대역(원본) @param {(s:object) => boolean} inScope 그 대역의 장비인가 @param {object[]} mine 중앙 등록부에 있는 그 대역의 장비(모두 새 값으로 검증됐다)
 * @returns {Promise<'' | 'edge-range-others' | 'edge-range-unknown'>}
 */
async function edgeRangeGap(e, inScope, mine) {
  const agent = String(e.agent || '').trim(); if (!agent || agent === '__local__') return '';
  const [RI, { resolveCollectorByName }, { EDGE_RANGE_STALE_MS }, { idracAddr }] = await Promise.all([import('../collector/remoteInventory.js'), import('../collector/registry.js'), import('../central/edgeIdracRanges.js'), import('./seats.js')]);
  const id = resolveCollectorByName(agent).collector?.id; const got = id ? RI.remoteServersOf(id) : null;
  if (!got || RI.collectorServersDropped(id) || !(Math.abs(Date.now() - got.at) <= EDGE_RANGE_STALE_MS) || got.servers.some((s) => s.type !== 'ome' && s.scanRangeId === undefined)) return 'edge-range-unknown';
  const spot = (host) => { const a = idracAddr(host); return a ? `${a.addr}\n${a.port}` : ''; };
  const tags = new Set(); const at = new Map(); for (const s of mine) { const t = tagKey(s.serviceTag); const k = spot(s.host); if (t) tags.add(t); if (k && (t || !at.has(k))) at.set(k, t); }
  const same = (s) => { const t = tagKey(s.serviceTag); if (t && tags.has(t)) return true; const m = at.get(spot(s.host)); return m !== undefined && !(t && m); };
  return got.servers.some((s) => s.vendor !== 'hpe' && inScope(s) && !same(s)) ? 'edge-range-others' : '';
}

/** 저장 전 로그인으로 볼 서버는 많아야 세 대(거부를 다른 서버로 확인할 때 · 키볼트의 CSV 가져오기와 같은 수) · 한 번 닫을 때 이어서 보기는 1분까지(닫기 요청이 기다린다 — 화면은 3분에 끊는다). */
const PROBE_TRIES = 3; const PROBE_MORE_MS = 60_000;
/** 저장 전 로그인이 실패한 답 다음에 **다른 서버로 이어서 봐도 되는가** — 그 서버에 비밀번호를 보내지 않았거나(닿지 못함 · 비밀번호 로그인을 받지 않음 …) 보낸 답을 그 서버가 **모두** 받아들였을 때만(2단계 인증을 더 요구함 …).
 *   거부 · 보낸 뒤 답 없음 · 두 번째 인증에 비밀번호로 한 번 더 답함(6E 반증 R1 — 그 답은 2단계의 틀린 답이다)이면 틀린 값일 수 있어 다른 서버에 더 보내지 않는다(계정 잠금). 비밀번호의 행방은 sshaccess/loginOnce.js 가 답마다 싣는다(pwState) — 없으면 모르는 것이라 멈춘다. */
const mayAskNext = (r) => r.code === 'verify-failed' && ['unsent', 'accepted'].includes(r.verified?.pwState);
const UNREAD_TEXT = '서버 등록부나 계정 저장소를 읽지 못';
/** 공통 계정을 갱신하지 못한 까닭(코드 → 고정 문구 — 서버 · 계정 이름, 값 없음). 닫기 · 다시 판정의 답과 회차 메모가 같은 글을 쓴다(메모는 ‘ · ’ 로 이어진다 — 이 글에 그 글자를 쓰지 않는다). */
const ACCOUNT_FAIL = Object.freeze({
  'account-unreached': '확인할 서버에 접속하지 못함',
  'account-no-password': '확인할 서버가 비밀번호 로그인을 받지 않음',
  'account-more-auth': '확인한 서버가 2단계 인증을 요구함',
  'account-asks-again': '확인한 서버가 비밀번호를 여러 번 물어 맞는지 확인하지 못함',
  'account-rejected': '확인한 서버가 새 비밀번호를 거부함',
  'account-no-answer': '새 비밀번호를 보낸 뒤 서버의 답을 받지 못함',
  'account-untrusted': '확인할 서버의 지문을 신뢰하지 않음',
  'account-unchecked': '서버에서 새 비밀번호를 확인하지 못함',
  'account-lost': '암호화 키가 바뀌었거나 포탈 밖에서 바뀌어 공통 계정에 저장된 비밀번호를 열지 못함',
  'account-ledger-lost': '암호화 키가 바뀌었거나 값이 손상돼 원장에 있는 새 비밀번호를 열지 못함',
  'account-plain': '자격증명 저장 방식이 암호화가 아님',
  'account-write-failed': '포탈의 계정 저장소에 쓰지 못함',
  'account-unread': `${UNREAD_TEXT}함`,
  'account-not-saved': '포탈에 저장하지 못함',
});
/** 포탈이 저장을 거절한 코드(SSH 키 저장소 · 키볼트) → 까닭 — 고칠 자리가 갈리는 것만 가린다. 나머지는 ‘포탈에 저장하지 못함’. */
const SAVE_FAIL = Object.freeze({ 'passwords-need-encryption': 'account-plain', 'write-failed': 'account-write-failed', 'keyvault-write-failed': 'account-write-failed',
  'registry-unreadable': 'account-unread', 'state-unreadable': 'account-unread', 'dc-unreadable': 'account-unread', 'keyvault-unreadable': 'account-unread', 'kv-unreadable': 'account-unread' });
/** 저장을 거절한 답 → 까닭 코드. */
function accountFail(r) {
  if (r.code !== 'verify-failed') return SAVE_FAIL[r.code] || 'account-not-saved';
  const { kind, pwState, moreAuth, asksAgain } = r.verified || {};
  return moreAuth ? 'account-more-auth' : asksAgain ? 'account-asks-again' : kind === 'no-password-login' ? 'account-no-password' : kind === 'auth-rejected' && pwState !== 'unsent' ? 'account-rejected' : pwState === 'sent' ? 'account-no-answer'
    : kind === 'hostkey' || kind === 'tls' ? 'account-untrusted' : kind === 'connect' && pwState === 'unsent' ? 'account-unreached' : 'account-unchecked';
}
const failTexts = (r) => Object.keys(ACCOUNT_FAIL).filter((k) => r.errors.includes(k)).map((k) => ACCOUNT_FAIL[k]);
/** 까닭을 고친 뒤에 할 일 — 시키는 대로 하면 고쳐지는 것만 말한다. byHand = 이 작전에서는 다시 판정이 쓰지 않는다(`rejudgeKinds`): 갱신하지 못한 계정(known)은 넣을 값이 정해져 있고, 읽지 못해 보지 못했으면 넣어야 하는지부터 모른다. */
const PRESS = '공통 계정 다시 판정을 누르세요'; const byHandOf = (known) => (known ? '그 공통 계정에 새 비밀번호를 직접 넣으세요' : '공통 계정에 새 비밀번호가 들어 있는지 직접 확인하세요');
const todoOf = (r, known) => `까닭을 고친 뒤 ${r.byHand ? byHandOf(known) : PRESS}`;
/** 다시 판정이 도는 작전(이름) — 같은 작전을 두 번 겹쳐 돌리지 않는다(메모리). */
const _rejudging = new Set();

/**
 * 닫을 때 공통 계정을 갱신하지 못했음을 회차 메모에 남긴다(H-1 — 답은 닫은 사람의 화면에만 남아, 새로 연 화면에는 흔적이 없었다). 다시 판정이 고칠 수 있는 것(OS 공통 계정)만 적는다. 지난 일로 적는다 — 사람이 계정을 직접 고친 뒤에도 틀린 말이 되지 않게.
 *  · **어느 계정인가**(번호)를 함께 적고(ops.shared_left), 그 계정이 새 값이 됐을 때 거둔다(`settleNotes`) — ‘하나라도 갱신했으면’ 거두던 판은 둘 중 하나가 옛 값인 채로 메모가 사라졌다(6E-3). 어느 계정인지 모르는 몫(저장소를 읽지 못함 · 도중에 꺼짐)은 '?'.
 *  · 갱신을 시작하기 **전에** 먼저 적어 두고(`startNote`) 끝나면 거둔다 — 닫는 도중 포탈이 꺼지면 공통 계정이 옛 값인 채 아무 말 없이 닫힌 회차만 남았다(재현). 도는 동안 열어 본 사람에게도 틀린 말이 아니어야 한다.
 */
const LEFT_NOTE = /(?:^| · )회차를 닫을 때 공통 계정[^·]{0,600}(?:다시 판정을 누르|직접 넣으|직접 확인하)세요/g; const dropLeft = (note) => note.replace(LEFT_NOTE, '').replace(/^ · /, '');
const AGAIN = '이 글이 계속 보이면 '; const START_NOTE = `회차를 닫을 때 공통 계정 갱신이 끝나지 않았습니다 — ${AGAIN}${PRESS}`;
/** 적어 둔 계정 번호들 — 번호를 적지 않던 판의 메모 · 깨진 칸은 모르는 몫('?')이다. */
const idsOf = (x) => { let v = null; try { v = JSON.parse(x); } catch { v = null; } return Array.isArray(v) ? v : ['?']; };
/** 다시 판정이 쓰지 못하게 된 메모의 할 일을 사람이 하는 것으로 바꾼다(8차 재현 — 몇 번을 눌러도 그대로인 단추 · 화면에 없는 단추를 계속 누르라고 했다). */
const byHandNote = (note, ids) => note.replace(new RegExp(`(?:${AGAIN})?${PRESS}`), byHandOf(ids.some((x) => x !== '?')));
/** 그 회차의 메모에서 이 조각을 바꾼다(text '' = 거둔다). at — 보고 있던 화면이 서버별 목록까지 다시 읽어야 할 때의 갱신 시각(없으면 올리지 않는다). */
function putNote(db, id, text, ids = [], at = null) {
  const was = db.get('SELECT note, shared_left FROM ops WHERE id = ?', id); if (!was) return;
  const note = [dropLeft(was.note || ''), text].filter(Boolean).join(' · '); const left = text ? JSON.stringify(ids) : null;
  if (note !== (was.note || '') || left !== was.shared_left) db.run('UPDATE ops SET note = ?, shared_left = ?, updated_at = COALESCE(?, updated_at) WHERE id = ?', note, left, at, id);
}
/** @returns {boolean} 다시 판정이 이 작전의 공통 계정을 실제로 쓰는가 — 아니면 답도 메모도 그 단추를 누르라고 하지 않는다(`todoOf`). 앞서 닫은 회차의 메모도 그렇다(서버마다 다른 값을 쓴 이 회차가 섞여 그 단추가 없어졌다). */
function startNote(db, op) {
  if (op.kind !== 'os') return false;
  const all = db.all('SELECT id, status, wave, kind, cfg, note, shared_left FROM ops WHERE campaign = ?', op.campaign); const can = !!rejudgeKinds(all).get('os')?.single;
  try { if (can) putNote(db, op.id, START_NOTE, ['?']); else for (const o of all) db.run('UPDATE ops SET note = ? WHERE id = ?', byHandNote(o.note || '', idsOf(o.shared_left)), o.id); } catch { /* 적지 못해도 갱신은 한다 */ }
  return can;
}
/** 그 메모를 **회차를 닫는 트랜잭션 안에서** 먼저 적는다(runner.closeOp 의 willSync) — 닫힌 뒤 갱신을 시작하기 전(예정 값을 거두고 저장하지 못한 서버를 세는 동안)에 꺼져도 흔적이 남게. 거두는 것은 이어지는 `syncSharedForOp` 이므로 그것이 보지 않을 회차(갱신을 껐다 · 데모)에는 적지 않는다. */
export function markClosing(db, op) {
  if (op.cfg?.settings?.credSync === false || demoChannelsInUse()) return;
  try { startNote(db, op); } catch { /* 적지 못해도 회차는 닫는다 */ }
}
const openOf = (left) => [...left].filter(([, how]) => how === 'open').map(([id]) => id);
function leaveNote(db, op, out, { left, can }) {
  const ids = openOf(left); const n = ids.length; if (out.accountsUnread) ids.push('?');
  if (!ids.length) return putNote(db, op.id, '');
  if (!can) out.byHand = true;
  const why = failTexts({ errors: out.accountsUnread ? [...out.errors, 'account-unread'] : out.errors }).join(', ');
  return putNote(db, op.id, `회차를 닫을 때 공통 계정${n ? ` ${n}개를 갱신하지 못했습니다` : '을 확인하지 못했습니다'}(${why}) — ${todoOf(out, n)}`, ids, Date.now());
}
/**
 * 다시 판정이 끝난 뒤 그 작전의 회차들(ids)에 남은 메모를 정리한다 — 적어 둔 계정 가운데 이번에도 새 값이 되지 못한 것(left)만 남기고, 남은 것이 없으면 메모를 거둔다. 지워졌거나 이 작전에서 바꾼 서버가 더는 쓰지 않는 계정은 left 에 없다(할 일이 없다).
 *   어느 계정인지 모르는 몫('?')은 이번에 다 가렸으면(sure) **그냥 닫을 때와 같은 기준**(`openOf`)으로 바꾼다 — 작전 밖의 서버도 써서 일부러 건너뛴 계정까지 남기던 판은, 공통 계정의 일부만 바꾼 회차의 메모가 몇 번을 다시 판정해도 걷히지 않았다(7E-3 — 그냥 닫으면 처음부터 없다).
 *   이 작전이 바꾼 서버가 지금은 믿을 수 없어 가리지 못한 계정은 남긴다(6E 반증 R4). 번호를 적지 않던 판의 메모도 '?' 로 본다.
 *   남은 것이 모두 다시 판정이 쓰지 않는 계정이면(작전 밖의 서버도 쓴다 · 서버마다 값이 갈렸다) 할 일은 사람이 직접 넣는 것이다(`byHandNote`).
 */
function settleNotes(db, ids, left, sure) {
  for (const id of ids) {
    const row = db.get('SELECT note, shared_left FROM ops WHERE id = ?', id); const note = row?.note || ''; if (dropLeft(note) === note) continue;
    const now = [...new Set(idsOf(row.shared_left).flatMap((x) => (x === '?' ? (sure ? openOf(left) : ['?']) : left.has(x) ? [x] : [])))];
    if (now.length) db.run('UPDATE ops SET note = ?, shared_left = ? WHERE id = ?', now.every((x) => left.get(x) === 'skip') ? byHandNote(note, now) : note, JSON.stringify(now), id); else putNote(db, id, '', [], Date.now());
  }
}
/** 공통 계정을 갱신했으면 그 계정으로 붙는 서버의 메모 ‘저장 계정 갱신 안 함(… 바꾸지 않았습니다)’ 는 이제 틀린 말이다 — 그 작전의 회차 전부에서 ‘저장 계정 갱신’ 으로 고친다(대상 수와 상관없이 한 문장). 보고 있던 화면이 목록을 다시 읽게 회차의 갱신 시각도 올린다. */
function savedMemos(db, campaign, keys) {
  if (!keys.size) return;
  const [a, b] = ['shared-cred', 'inherit'].map((c) => `저장 계정 갱신 안 함(bmstor — ${SHARED_TEXT[c]})`); const to = '저장 계정 갱신(bmstor)';
  const r = db.run(`UPDATE op_targets SET detail = replace(replace(detail, ?, ?), ?, ?) WHERE op_id IN (SELECT id FROM ops WHERE campaign = ?) AND key IN (SELECT value FROM json_each(?)) AND (instr(detail, ?) OR instr(detail, ?))`, a, to, b, to, campaign, JSON.stringify([...keys]), a, b);
  if (r.changes) db.run('UPDATE ops SET updated_at = ? WHERE campaign = ?', Date.now(), campaign);
}
/** 다시 판정을 거절하는 사유 코드(고정 문구 — 값 · 계정 이름 없음). */
export const REJUDGE_CODES = Object.freeze({
  'bad-campaign': '작전 이름이 없습니다',
  'not-found': '그 이름의 작전(회차)이 없습니다',
  'op-open': '이 작전에 닫히지 않은 회차가 있습니다 — 회차를 전부 닫거나 취소한 뒤에 다시 판정하세요',
  running: '이 작전의 회차가 돌고 있습니다(검증 · 재검증 · 닫기 뒤 갱신) — 끝난 뒤에 다시 판정하세요',
  busy: '이 작전의 다시 판정이 이미 돌고 있습니다',
  disabled: '이 작전에서 공통 계정을 저장하는 종류(OS · iDRAC)의 회차는 전부 저장 계정 자동 갱신을 꺼 두었습니다',
  demo: '데모 모드에서는 포탈에 저장된 계정을 갱신하지 않습니다',
  'no-store': '이 작전의 종류는 포탈에 저장하는 공통 계정이 없습니다 — 다시 판정할 것이 없습니다',
  internal: '내부 오류',
});

/**
 * 공통 계정의 **작전 단위 다시 판정**(v3.118 점검 한계12 — 사람이 고른다 · 라우트가 본인 OTP · 감사를 건다).
 * 회차를 닫을 때의 갱신(`syncSharedForOp`)은 '닫는 회차가 직접 검증한 서버가 하나는 있는' 공통 값만 본다 — 그 회차를 닫은 **뒤에** 같은 작전의 다른 서버가 뒤늦게 검증되면
 * (닫힌 회차의 뒤늦은 검증) 그 공통 값은 다시 볼 기회가 없었다. 이 함수는 그 조건 없이 작전 전체로 다시 본다. 갱신 조건 자체는 같다(`sharedPass`).
 *  · **그 작전의 회차가 전부 닫힘 · 취소 상태일 때만** — 열린 회차가 있으면 `op-open`, 닫힌 회차의 검증 · 닫기 뒤 갱신이 돌고 있으면 `running`(거절 — 아무것도 쓰지 않는다).
 *  · 저장 계정 자동 갱신을 꺼 둔 회차뿐인 종류(OS · iDRAC)는 보지 않는다. 단일 비밀번호 방식은 그 종류의 (갱신을 켠) 회차가 **전부** 단일일 때만으로 본다
 *    (하나라도 다른 방식이면 예전처럼 '낡음' 으로만 센다 — 값이 전부 같아도 쓰지 않는다 · 안전 방향).
 *  · **쓰는 곳은 OS 공통 계정뿐이다**(v3.118 2차 S5): 쓰기 전에 서버 한 대로 새 값 로그인을 보는 길이라 원장이 낡았어도 틀린 값이 저장되지 않는다. 로그인 확인 없이 쓰는
 *    저장처(게스트 공용 · 조사 작업 · iDRAC 스캔 대역 · iDRAC 공통 계정)는 갱신 조건이 맞아도 **쓰지 않고** 건너뜀 + `unchecked-store` 로 센다(회차를 닫을 때만 갱신된다).
 *    쓰기 직전에는 그 작전의 회차가 다시 열리거나 돌지 않는지 다시 본다(`running` — 그 뒤 것은 쓰지 않는다).
 *  · 공통 값을 저장하는 종류(OS · iDRAC)의 회차가 없는 작전(ESXi 뿐)은 `no-store`, 있는데 전부 갱신을 꺼 두었으면 `disabled`.
 *  · 합계의 `skipped` 는 쓰기 실패를 뺀 수다(실패는 `failed` 로만 센다).
 *  · 반환은 `syncSharedForOp` 의 요약(ran · accounts · scanRanges · guestShared · guestScans · idracAccounts · errors)에 `ok` · `code` · 합계(`updated` · `skipped` = 낡음 ·
 *    `failed` · `reasons` = 오류 코드별 수) · `note`(`sharedSyncNote` 한 줄)를 더한 것이다. **값 · 지문 · 계정 이름은 없다**(수와 코드만). 던지지 않는다.
 * @param {string} campaign 작전 이름(회차의 campaign 과 글자 그대로 같아야 한다)
 * @returns {Promise<{ok:boolean, code?:string, updated:number, skipped:number, failed:number, reasons:Record<string, number>, note:string, ran:boolean,
 *   accounts:{updated:number, stale:number, failed:number, same?:number}, scanRanges:object, guestShared:object, guestScans:object, idracAccounts:object, errors:string[]}>}
 */
export async function rejudgeShared(campaign, { by = '', _deps = null } = {}) {
  const tally = () => ({ updated: 0, stale: 0, failed: 0 });
  const out = { ran: false, accounts: tally(), scanRanges: tally(), guestShared: tally(), guestScans: tally(), idracAccounts: tally(), errors: [] };
  const done = (ok, code) => {
    let updated = 0; let skipped = 0; let failed = 0; const reasons = {};
    // 저장처별 칸의 stale 은 '낡은 채로 남은 수'(쓰기에 실패한 것도 낡은 채다 — 실패할 때 둘 다 오른다). 합계의 건너뜀은 **실패를 뺀 수**다(v3.118 2차 R6 — 같은 건을 두 이름으로 세지 않는다).
    for (const k of ['accounts', 'scanRanges', 'guestShared', 'guestScans', 'idracAccounts']) { updated += out[k].updated; skipped += Math.max(0, out[k].stale - out[k].failed); failed += out[k].failed; }
    for (const e of out.errors) reasons[e] = (reasons[e] || 0) + 1;
    const note = ok ? sharedSyncNote(out) : (REJUDGE_CODES[code] || REJUDGE_CODES.internal);
    return { ok, ...(code ? { code } : {}), updated, skipped, failed, reasons, note, ...out };
  };
  const name = typeof campaign === 'string' ? campaign : '';
  if (!name) return done(false, 'bad-campaign');
  if (demoChannelsInUse()) return done(false, 'demo');
  if (_rejudging.has(name)) return done(false, 'busy');
  _rejudging.add(name);
  let noted = '';
  try {
    const { pwDb } = await import('./db.js');
    const db = await pwDb();
    const ops = db.all('SELECT id, status, wave, kind, cfg FROM ops WHERE campaign = ?', name);
    if (!ops.length) return done(false, 'not-found');
    if (ops.some((o) => o.status !== 'done' && o.status !== 'cancelled')) return done(false, 'op-open');
    // 닫힌 회차도 검증 · 재검증 · 닫기 뒤 갱신은 돈다(상태는 '닫음' 그대로) — 도는 중이면 원장이 움직인다. 업그레이드 대기 목록(inflight)이 그 사실을 안다.
    const live = new Set(runningPwrotateWork().map((w) => w.key));
    if (ops.some((o) => live.has(`pwrotate:run:${o.id}`) || live.has(`pwrotate:run:shared:${o.id}`))) return done(false, 'running');
    const byKind = rejudgeKinds(ops);
    // 저장처가 있는 종류의 회차가 하나도 없는 작전(ESXi 뿐)은 '꺼 둠' 이 아니다 — 사실대로 말한다(v3.118 2차 R4)
    if (!byKind.size) return done(false, ops.some((o) => o.kind === 'os' || o.kind === 'idrac') ? 'disabled' : 'no-store');
    out.ran = true;
    noted = `shared:campaign:${crypto.createHash('sha256').update(name).digest('hex').slice(0, 24)}`; noteRunStart(noted, 'shared');   // 쓰는 동안 업그레이드 재시작이 끼어들지 않게(이름 원문은 싣지 않는다)
    flushGuestCopiesFinal();
    if (byKind.has('os')) {
      let edge = 0; let local = 0;
      for (const id of [...byKind.get('os').ids, '']) { const c = takeCopyFailed(id); edge += c.edge; local += c.local; }
      if (edge) out.errors.push('edge-copy-failed');
      if (local) out.errors.push('guest-copy-failed');
    }
    // 쓰기 직전 재확인(v3.118 2차 S5): 판정은 양보한다 — 그 사이 이 작전의 회차가 다시 돌거나(닫힌 회차의 검증 · 닫기 뒤 갱신) 새 회차가 열렸으면 쓰지 않는다
    const ids = ops.map((o) => o.id);
    const canWrite = () => {
      const w = new Set(runningPwrotateWork().map((x) => x.key));
      if (ids.some((id) => w.has(`pwrotate:run:${id}`) || w.has(`pwrotate:run:shared:${id}`))) return false;
      return !db.get("SELECT 1 AS x FROM ops WHERE campaign = ? AND status NOT IN ('done','cancelled') LIMIT 1", name);
    };
    const left = new Map();
    for (const [kind, k] of byKind) await sharedPass(out, { db, kind, campaign: name, single: k.single, ownOp: null, by, _deps, canWrite, left });
    // 닫을 때 남긴 메모를 거둔다. 이번에도 읽지 못했거나 도는 회차가 있어 쓰지 않았으면 모르는 몫은 그대로 모른다 · 값을 견주기만 하는 작전(서버마다 다른 값이 섞임)은 쓰는 계정이 모두 left 에 남아 따로 볼 것이 없다
    if (byKind.has('os') && !out.accountsUnread) settleNotes(db, ids, left, !out.errors.includes('running'));
    return done(true);
  } catch (e) {
    out.errors.push(String(e?.code || 'internal').slice(0, 40));
    return done(false, 'internal');
  } finally { if (noted) noteRunEnd(noted); _rejudging.delete(name); }
}
/**
 * 그 회차가 검증한 값을 **여러 서버가 함께 쓰는** 저장 값(공통 계정 · 스캔 대역 · 게스트 공용)에도 적는가(순수) — 'single' = 회차를 닫을 때 조건이 맞으면 적는다 · 'each' = 서버마다 다른 값이라 적지 않는다 · 'off' = 저장 계정 갱신을 끄고 만든 회차 · '' = 그런 저장처가 없는 종류(ESXi).
 *   서버마다의 저장 값은 이와 따로, 바꿀 때 이미 적는다('off' 만 빼고). 화면이 보는 칸(닫기 창의 `store` · 다시 판정 단추 — ops.js)도 이 함수로 가린다 — 따로 두면 화면이 없는 일을 말한다(5차 반증 H-5 · H-10).
 */
export const storeUse = (kind, method, credSync) => (kind !== 'os' && kind !== 'idrac' ? '' : credSync === false ? 'off' : method === 'single' ? 'single' : 'each');
/** 다시 판정이 근거로 삼는 그 작전의 회차(종류마다) — single = 전부 단일 비밀번호인가: 서버마다 다른 값을 쓴 회차가 하나라도 있으면 다시 판정은 세기만 하고 쓰지 않는다. 닫을 때의 할 일(`todoOf`)도 이것으로 가린다.
 *   변경을 시작하기 전에 취소한 회차는 보지 않는다(아무 서버도 바꾸지 않았다 — views.js CLOSED 와 같은 기준. 세던 판은 잘못 만들어 취소한 회차 하나 때문에 그 작전의 다시 판정을 끝까지 쓰지 못했다). 그런 회차뿐이면 그 회차로 답한다. */
function rejudgeKinds(ops) {
  const byKind = new Map(); const ran = ops.filter((o) => o.status !== 'cancelled' || o.wave >= 0);
  for (const o of ran.length ? ran : ops) {
    let cfg = null; try { cfg = JSON.parse(o.cfg); } catch { cfg = null; }
    const use = cfg && typeof cfg === 'object' ? storeUse(o.kind, cfg.method, cfg.settings?.credSync) : ''; if (use !== 'single' && use !== 'each') continue;   // 갱신을 꺼 둔 회차 · 설정을 못 읽은 회차는 근거로 삼지 않는다
    const k = byKind.get(o.kind) || { single: true, ids: [] };
    if (use === 'each') k.single = false;
    k.ids.push(o.id); byKind.set(o.kind, k);
  }
  return byKind;
}

/**
 * iDRAC 공통 계정의 저장 — **iDRAC 계정만**. OS 공통 계정은 이 길로 쓰지 않는다(서버 접속 화면과 같은 길 saveAccountChecked — 먼저 로그인 · 승인 · 판 규칙).
 * iDRAC 계정은 그 길이 받지 않고(연결 시험이 없는 복사 방식) 사본(장비 항목)은 검증될 때 이미 갱신됐다.
 */
function saveIdracCommonAccount(KS, acc, value, by) {
  if (!acc || acc.kind !== 'idrac') return { ok: false, code: 'not-idrac' };
  return KS.saveAccount({ id: acc.id, password: value }, { by });
}

/** 게스트 도구(GPU · OS 판별 · 조사 …)가 Windows 로 보는 규칙 그대로 — 그 도구들이 이 값을 쓰므로 같은 판정이어야 한다. */
const guestIsWindows = (v) => /windows/i.test(String(v?.guestOS || '').slice(0, 200));

/**
 * v3.95 — OS 회차: 게스트 공용 계정(GPU 게스트 설정의 vCenter 공용 Linux · Windows 계정 — 중앙 자기 설정 + 엣지별 배포 사본)과
 * 게스트 조사 작업에 직접 저장한 계정. 규칙은 다른 공통 값과 같다(쓰는 VM 이 **전부** 같은 새 값으로 검증됐을 때만).
 *  · 쓰는 VM = 그 vCenter 의 템플릿 · 시스템 VM(vCLS)이 아닌 VM 중 그 OS 쪽 전부 — **꺼진 VM 도 센다**(켜지면 이 값으로 로그인한다. 옛 값인 채로 공용 값을 바꾸면
 *    그 VM 의 거부가 vCenter 공용 계정 정지로 번진다). VM 별 계정이 있는 VM 은 그 계정 이름이 공용과 같을 때만 센다(자동 갱신이 만든 VM 전용 항목이 그렇다).
 *  · 갱신할 때, 공용과 이름이 같은 VM 전용 항목은 지운다(옛 값이 남은 항목이 새 공용 값을 가리지 않게 · 뒤에 공용 값을 고치면 그 VM 에도 닿게 — 비밀번호 없는 계정 표지가 있는 항목은 그대로).
 *    **원장이 모르는 값이 든 항목은 남기고 센다**(v3.141 5C-5 — `knows`): 값을 보지 않고 지우던 판은 검증한 뒤에 사람이 넣은 값을 지웠고, 그 VM 은 틀린 공용 값으로 붙었다(재현).
 *  · 엣지 위임 vCenter 의 실제 값은 엣지에 있고 원본은 중앙의 배포 사본이다 — 사본을 고치면 엣지가 끌어간다(엣지 로컬만 고치면 다음 배포가 되돌린다). 평문으로 저장하는 엣지의 사본은 고치지 않는다(v3.141).
 */
async function syncGuestShared({ D, out, judge, knows, touched, blindOk = true, skipBlind = () => {}, plainEdge = () => false, skipPlain = () => {}, writable = () => true, dutyOf = guestDuty }) {
  let byVc = null; let vcBad = null;
  const vmsOf = async (vcId) => {
    if (!byVc) {
      byVc = new Map();
      const snap = (D.store || (await import('../store.js')).store).get() || {};
      // 반증 C3: 닿지 않는 · 점검 중 · 오래된 스냅샷의 vCenter 는 새 VM 이 빠져 있을 수 있다 — 그 목록으로 '전부 검증됨' 을 말하지 않는다
      vcBad = new Set((snap.vcenters || []).filter((v) => v && (v.status === 'unreachable' || v.status === 'maintenance' || v.stale === true)).map((v) => String(v.id)));
      const isSystemVm = D.isSystemVm || (await import('../ossec/acctGate.js')).isSystemVm;
      for (const v of snap.vms || []) {
        if (!v || v.template || isSystemVm(v)) continue;
        if (!byVc.has(v.vcenterId)) byVc.set(v.vcenterId, []);
        byVc.get(v.vcenterId).push(v);
      }
    }
    return byVc.get(vcId) || [];
  };
  // 쓰는 VM 을 믿고 셀 수 있는가 — 못 세면(스냅샷에 그 vCenter 의 VM 이 없다 · 오래됐다) 이 회차가 그 vCenter 의 VM 을 검증했을 때 '확인 못 함' 으로 남긴다(조용히 건너뛰지 않는다)
  const unsure = new Set();
  // 반증 2회차 N2: '그 OS 의 VM 이 원래 없다 · 전부 다른 전용 계정이다'(users 0 · all > 0)는 못 센 것이 아니다 — 표지 없이 건너뛴다
  const countable = (vcId, users, all) => {
    const bad = vcBad.has(String(vcId)) || !all.length;
    if (!bad) return users.length > 0;
    if (touched(vcId)) unsure.add(String(vcId));
    return false;
  };
  try {
    const G = D.gpu || await import('../gpu/settings.js');
    const AG = D.agentGpu || await import('../central/agentGpuGuestConfig.js');
    const stores = [];
    if (G.gpuGuestSettingsLoadError?.()) out.errors.push('registry-unreadable');
    else stores.push({ s: G.loadGpuGuestSettings(), reload: () => G.loadGpuGuestSettings(), save: (p) => G.saveGpuGuestSettings(p) });
    const ae = AG.gpuGuestConfigLoadError?.();
    if (ae) out.errors.push('registry-unreadable');
    else { const duty = await dutyOf(); for (const a of AG.listAssignedGpuGuestAgents()) { const s = AG.getAssignedGpuGuest(a.agent); if (s) stores.push({ s, duty: (vcId) => duty(vcId, a.agent), plain: plainEdge(a.agent), reload: () => AG.getAssignedGpuGuest(a.agent), save: (p) => AG.setAssignedGpuGuest(a.agent, p) }); } }
    for (const st of stores) {
      for (const [vcId, vc] of Object.entries(st.s?.vcenters || {})) {
        if (!vc || typeof vc !== 'object') continue;
        const all = await vmsOf(vcId);
        for (const slot of [{ user: 'username', pw: 'password', win: false }, { user: 'winUsername', pw: 'winPassword', win: true }]) {
          const name = String(vc[slot.user] || '');
          if (!name || !vc[slot.pw]) continue;
          // Windows 공용 계정이 없으면 Windows VM 은 공용 계정을 쓰지 않는다(acctGate guestCredsOf) — Linux 공용의 쓰는 대상은 언제나 Windows 가 아닌 VM 이다
          const users = all.filter((v) => guestIsWindows(v) === slot.win).filter((v) => { const per = (vc.vms || {})[v.id]; return !per?.username || sameName(slot.win, per.username, name); });
          if (!countable(vcId, users, all)) continue;
          const { verdict, value } = await judge(users.map((v) => ({ reg: `vm:${v.id}`, item: v, win: slot.win })), name);
          if (verdict === 'none') continue;
          if (verdict === 'stale') { out.guestShared.stale += 1; continue; }
          if (!blindOk) { skipBlind('guestShared'); continue; }
          const mine = st.duty ? st.duty(vcId) : true; if (mine !== true && vc[slot.pw] !== value) { out.guestShared.stale += 1; out.errors.push(mine === false ? 'edge-moved' : 'edge-unsure'); continue; }   // 그 vCenter 를 맡지 않는 엣지에 남은 설정 — 적으면 다른 법인의 엣지가 새 비밀번호를 내려받는다 · 맡은 엣지를 아직 모르면 적지 않고 그렇게 말한다
          if (st.plain && vc[slot.pw] !== value) { skipPlain('guestShared'); continue; }
          if (!writable()) { out.guestShared.stale += 1; continue; }
          // VM 전용 항목 가운데 지워도 되는 값(VM → 그 값) — 원장에 묻는 동안 양보하므로 먼저 모아 두고, 다시 읽은 항목의 값이 이것과 **같을 때만** 지운다. 새 값과 같은 항목(거의 전부다 — 확정할 때 이 포탈이 적었다)은 원장에 묻지 않는다
          const okay = new Map(); const ask = [];
          for (const v of users) { const per = (vc.vms || {})[v.id]; const pw = String(per?.password || ''); if (!per?.username || per.passwordless || pw === value) continue; if (pw === vc[slot.pw]) okay.set(v.id, pw); else ask.push({ reg: `vm:${v.id}`, item: v, win: slot.win, v: pw }); }
          if (ask.length) for (const u of await knows(ask, name)) okay.set(u.item.id, u.v);
          // 반증 2회차 S-2: 판정이 양보하는 사이 그 칸이 바뀌었으면(계정 이름 · 값) 쓰지 않는다 — 패치는 이름을 보내지 않아 새 값이 바뀐 계정에 적힌다
          let cur = null; try { cur = (st.reload ? st.reload() : st.s)?.vcenters?.[vcId] || null; } catch { cur = null; }
          if (!cur || cur[slot.user] !== vc[slot.user] || cur[slot.pw] !== vc[slot.pw]) { out.guestShared.stale += 1; continue; }
          const drop = {}; let kept = 0;
          // 반증 C2: 이 순간 쓰는 VM 은 전부 이 값으로 검증됐다 — 공용과 이름이 같은 VM 전용 항목은 지운다(옛 값이 남은 항목이 공용 값을 가리지 않게). 원장이 모르는 값이 든 항목은 남기고 센다(머리말).
          //   지울 목록은 방금 다시 읽은 것에서 만든다(이름 대조는 이 모듈의 다른 곳과 같다 — `sameName`).
          for (const v of users) { const per = (cur.vms || {})[v.id]; if (!per?.username || per.passwordless || !sameName(slot.win, per.username, name)) continue; const pw = String(per.password || ''); if (pw === value || okay.get(v.id) === pw) drop[v.id] = null; else kept += 1; }
          let ok = false;
          try { st.save({ vcenters: { [vcId]: { [slot.pw]: value, ...(Object.keys(drop).length ? { vms: drop } : {}) } } }); ok = true; } catch { ok = false; }
          if (ok) { out.guestShared.updated += 1; if (kept) out.guestKept = (out.guestKept || 0) + kept; } else { out.guestShared.failed += 1; out.guestShared.stale += 1; }
        }
      }
    }
  } catch { out.errors.push('internal'); }
  try {
    const GS = D.guestScans || await import('../security/guestScanScheduler.js');
    if (GS.guestScansReadError?.() || GS.guestScansUndecryptable?.()) out.errors.push('registry-unreadable');
    else {
      for (const j of GS.guestScanCredJobs()) {
        const all = await vmsOf(j.vcenterId);
        let users = all;
        if (j.os === 'linux') users = users.filter((v) => !guestIsWindows(v));
        else if (j.os === 'windows') users = users.filter((v) => guestIsWindows(v));
        if (!countable(j.vcenterId, users, all)) continue;
        const { verdict, value } = await judge(users.map((v) => ({ reg: `vm:${v.id}`, item: v, win: guestIsWindows(v) })), j.guestUser);
        if (verdict === 'none') continue;
        if (verdict === 'stale') { out.guestScans.stale += 1; continue; }
        if (!blindOk) { skipBlind('guestScans'); continue; }
        if (!writable()) { out.guestScans.stale += 1; continue; }
        // v3.116: 쓰기 직전에 다시 읽어 그 작업이 그대로일 때만(계정 이름 · vCenter · OS — 저장된 값을 읽는 함수는 그 모듈에 없어 값은 대조하지 못한다. 이름은 쓰는 함수도 한 번 더 본다)
        const now = GS.guestScanCredJobs().find((x) => x && x.id === j.id);
        if (!now || now.guestUser !== j.guestUser || now.vcenterId !== j.vcenterId || now.os !== j.os) { out.guestScans.stale += 1; continue; }
        let r;
        try { r = GS.setGuestScanPassword(j.id, j.guestUser, value); } catch { r = { ok: false }; }
        if (r?.ok) out.guestScans.updated += 1; else { out.guestScans.failed += 1; out.guestScans.stale += 1; }
      }
    }
  } catch { out.errors.push('internal'); }
  if (unsure.size) out.errors.push('inventory-unavailable');
}

/** 원장 줄(번호 · 계정)을 확정할 때 적은 표지(`ledger.seen`) — 표지가 없는 줄은 그것을 확정한 회차가 저장 계정 갱신을 껐는가(sync 0)도 함께. 대상 수와 상관없이 한 문장으로 읽는다. @param {Array<{key:string}>} list */
function seenMarks(db, list) {
  const rows = db.all(`SELECT l.key AS key, l.account AS account, l.seen AS seen, CASE WHEN l.seen IS NULL THEN (SELECT json_extract(o.cfg, '$.settings.credSync') FROM ledger_hist h JOIN ops o ON o.id = h.op_id WHERE h.key = l.key AND h.account = l.account AND h.event = 'verified' ORDER BY h.id DESC LIMIT 1) END AS sync
    FROM ledger l WHERE l.key IN (SELECT value FROM json_each(?))`, JSON.stringify(list.map((x) => x.key)));
  return new Map(rows.map((r) => [`${r.key}\n${r.account}`, r]));
}

/** 한 번에 읽는 줄 수 — 2만 대 회차의 원장 4만 줄 · 대상 2만 줄을 한 문장으로 읽으면 이벤트 루프가 200ms 넘게 멈췄다(v3.141 반증 B-9 실측). */
const READ_STEP = 2000;
/**
 * 이 작전에서 검증됐고 지금도 원장의 현재 값인 (서버, 계정)마다 `fn({ key, account, mine })` — mine = 이 회차(`id`)가 직접 검증한 것. 회차 없이 부르면(작전 단위 다시 판정) 전부 mine 이고,
 *   이 작전이 검증했지만 **지금은 믿을 수 없는** 줄(재검증에서 거부됨 · 다른 등록에서 바뀜 · 다른 회차가 바꾸는 중)도 mine -1 로 알린다: 검증된 것이 아니지만 ‘이 작전이 건드리지 않은 서버’ 도 아니다(6E 반증 R4 — 도메인 컨트롤러가 잠깐
 *   멈춰 재검증이 모두 거부된 동안 다시 판정이 메모를 거뒀다). 다른 서버의 기록으로 판정된 줄은 이 서버를 바꾼 것이 아니라 알리지 않는다. 회차를 닫을 때는 알리지 않는다 — 닫는 회차가 지금 확신하는 서버가 하나는 있어야 본다(예전 규칙).
 * 원장을 rowid 차례로 조각내 읽고 조각마다 양보한다. 이력 조회(EXISTS)는 이 작전의 줄에만 돈다.
 */
async function eachDone(db, { id, campaign }, fn) {
  const mine = id ? "EXISTS (SELECT 1 FROM ledger_hist h WHERE h.op_id = ? AND h.key = l.key AND h.account = l.account AND h.event = 'verified')" : '1';
  const doubt = id ? '' : "WHEN NOT EXISTS (SELECT 1 FROM ledger_stale st WHERE st.key = l.key AND st.account = l.account AND st.why = 'other-server') THEN -1";
  const sql = `SELECT l.rowid AS rid, l.key AS key, l.account AS account, CASE WHEN l.campaign = ? AND l.cur IS NOT NULL THEN CASE WHEN l.phase = 'verified' AND l.plan IS NULL
    AND NOT EXISTS (SELECT 1 FROM ledger_stale st WHERE st.key = l.key AND st.account = l.account) THEN ${mine} ${doubt} END END AS mine FROM ledger l WHERE l.rowid > ? ORDER BY l.rowid LIMIT ?`;
  const pause = createYielder();
  for (let at = 0; ;) {
    const rows = db.all(sql, String(campaign ?? ''), ...(id ? [id] : []), at, READ_STEP);
    for (const r of rows) if (r.mine != null) fn(r);
    if (rows.length < READ_STEP) return;
    at = rows[rows.length - 1].rid; await pause();
  }
}

/** 이 회차(회차 없이 부르면 이 작전의 회차 전부)가 VM 을 검증한 vCenter — 대상 행의 vcenterId 로 센다(반증 2회차 N2-b: vCenter id 에 콜론이 있을 수 있어 키 접두로 가르면 'vc' 와 'vc:x' 가 섞인다). */
async function touchedVcenters(db, { id, campaign }, ownKeys) {
  const set = new Set(); const pause = createYielder();
  for (const op of id ? [{ id }] : db.all('SELECT id FROM ops WHERE campaign = ?', String(campaign ?? ''))) {
    for (let at = 'vm:'; ;) {
      const rows = db.all("SELECT key, corp FROM op_targets WHERE op_id = ? AND key > ? AND key < 'vm;' ORDER BY key LIMIT ?", op.id, at, READ_STEP);
      for (const r of rows) if (r.corp && ownKeys.has(r.key)) set.add(String(r.corp));   // VM 행의 corp = vcenterId
      if (rows.length < READ_STEP) break;
      at = rows[rows.length - 1].key; await pause();
    }
  }
  return (vcId) => set.has(String(vcId));
}

const OTHER_ERR_TEXT = '등록부 · 인벤토리를 읽지 못해 일부를 확인하지 못함';
/** 요약 → 감사 · 응답용 한 줄(값 없음). 건드린 것이 없으면 ''. */
export function sharedSyncNote(r) {
  if (!r?.ran) return '';
  const a = r.accounts; const s = r.scanRanges; const parts = [];
  // 낱말은 화면과 같이 '갱신 · 건너뜀 · 실패'(v3.118 2차 R6). 건너뜀 = 낡은 채로 둔 수에서 **쓰기 실패를 뺀 수**(실패는 실패로만 센다 — 같은 건을 두 이름으로 보이지 않는다).
  const line = (label, x) => `${label} — 갱신 ${x.updated}${x.same ? ` · 이미 같음 ${x.same}` : ''} · 건너뜀 ${Math.max(0, x.stale - x.failed)}${x.failed ? ` · 실패 ${x.failed}` : ''}`;
  if (a.updated || a.same || a.stale || a.failed) parts.push(line('공통 계정', a));
  const why = failTexts(r); if (why.length) parts.push(`공통 계정을 갱신하지 못한 까닭: ${why.join(', ')} — ${todoOf(r, true)}`);   // 수 바로 뒤에 — 다시 판정의 답은 300자에서 잘린다
  if (r.accountsUnread) parts.push(`${UNREAD_TEXT}해 공통 계정을 확인하지 못함 — ${todoOf(r, false)}`);
  if (s.updated || s.stale || s.failed) parts.push(line('iDRAC 스캔 대역 계정', s));
  for (const [k, label] of [['guestShared', '게스트 공용 계정'], ['guestScans', '게스트 조사 작업 계정'], ['idracAccounts', 'iDRAC 공통 계정']]) {
    const x = r[k];
    if (x && (x.updated || x.stale || x.failed)) parts.push(line(label, x));
  }
  if (['scanRanges', 'guestShared', 'guestScans', 'idracAccounts'].some((k) => r[k]?.failed)) parts.push('게스트 · iDRAC 의 공용 값을 포탈에 저장하지 못함 — 새 비밀번호를 그 설정에 직접 넣으세요');   // 다시 판정은 이 값을 적지 않는다
  if (r.guestKept) parts.push(`게스트 설정의 VM 전용 항목 ${r.guestKept}개는 포탈이 모르는 값이라 그대로 둠 — 그 VM 은 공용 값이 아니라 그 항목의 값을 씁니다(맞는지 확인하세요)`);
  // v3.116(B5): 오류 종류마다 따로 적는다 — 예전에는 종류가 둘 이상이면 전부 '등록부 · 인벤토리를 읽지 못해 …' 한 줄이 되어 쓰기 실패가 가려졌다
  const kinds = new Set(r.errors.filter((e) => !Object.hasOwn(ACCOUNT_FAIL, e) && !(r.accountsUnread && e === 'registry-unreadable')));
  if (kinds.delete('inventory-unavailable')) parts.push('vCenter 인벤토리가 없거나 오래돼 게스트 계정 일부를 확인하지 못함');
  if (kinds.delete('edge-copy-failed')) parts.push('엣지 배포 사본의 게스트 계정 항목 일부를 쓰지 못함');
  if (kinds.delete('guest-copy-failed')) parts.push('게스트 설정의 VM 전용 항목 일부를 쓰지 못함');
  if (kinds.delete('edge-range-others')) parts.push('엣지가 스캔하는 iDRAC 대역에 이 포탈이 바꾸지 않은 장비(그 엣지에만 등록)가 있어 대역의 비밀번호를 그대로 둠');
  if (kinds.delete('edge-range-unknown')) parts.push('엣지가 스캔하는 iDRAC 대역에 그 엣지에만 등록된 장비가 있는지 알 수 없어 대역의 비밀번호를 그대로 둠 — 그런 장비가 없으면 직접 고치세요');
  if (kinds.delete('edge-moved')) parts.push('그 vCenter 를 맡지 않는 엣지에 남은 게스트 설정에는 새 공용 비밀번호를 적지 않음 — 쓰지 않는 설정이면 설정 › GPU 게스트 수집에서 그 엣지 앞 설정의 이 vCenter 계정을 비우세요');
  if (kinds.delete('edge-unsure')) parts.push('그 vCenter 를 맡은 엣지를 아직 확인하지 못해 엣지로 보내는 게스트 설정에 새 공용 비밀번호를 적지 않음 — 그 vCenter 를 맡은 엣지의 설정이면 설정 › GPU 게스트 수집에서 새 비밀번호를 직접 넣으세요');
  if (kinds.delete('edge-plain')) parts.push('평문으로 저장하는 엣지에 내려가는 공통 값은 바꾸지 않음 — 그 엣지를 암호화로 바꾼 뒤 직접 고치세요');
  if (kinds.delete('unchecked-store')) parts.push('로그인 확인 없이 쓰는 저장처(게스트 공용 · 조사 작업 · iDRAC 스캔 대역 · iDRAC 공통 계정)는 다시 판정에서 갱신하지 않음 — 회차를 닫을 때만 갱신합니다(직접 고치세요)');
  if (kinds.delete('running')) parts.push('이 작전의 회차가 다시 열리거나 돌기 시작해 일부를 쓰지 않음');
  if (kinds.size) parts.push(OTHER_ERR_TEXT);
  return parts.join(' · ');
}

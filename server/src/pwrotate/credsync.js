/**
 * pwrotate/credsync.js — 포탈이 수집에 쓰려고 **저장해 둔 계정**의 사용처 찾기 · 검증 뒤 자동 갱신(2026-12-16 사용자 결정 '자동 갱신').
 *
 *  · 갱신은 **검증된 뒤에만**, 그리고 저장된 계정 이름이 바꾼 계정과 **같을 때만** 한다(다른 계정의 저장 값을 건드리지 않는다).
 *  · VM: 게스트 수집 계정(gpu-guest). vCenter 공용 계정으로 쓰던 VM 이면 공용 값을 바꾸지 않고(다른 VM 이 아직 옛 값이다) **그 VM 전용 계정**으로 적는다.
 *  · 물리 Linux: 베어메탈 스토리지 등록부(bmstor). iDRAC: iDRAC 등록부. ESXi 로컬 계정은 포탈에 저장하는 곳이 없다.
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
 *  · 정직한 한계: 포탈 **밖**에서 그 계정을 쓰는 곳(백업 · 모니터링 · 스크립트)은 찾지 못한다.
 */
import { CREDSYNC_REASONS, isHeldCode } from './sanitize.js';
import { forgetOldKeys } from './acctHold.js';
import { noteRunStart, noteRunEnd, runningPwrotateWork } from './inflight.js';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { config } from '../config.js';
import { createYielder } from '../util/timeSlice.js';
import { registerExitFlush } from '../util/exitFlush.js';
import * as L from './ledger.js';
import { addrKey } from '../bmusage/onboard/bindRule.js';
import { bmcFinder, bmFinder, bmKey, holdsBack, hostKey, sameAddr } from './storeEntry.js';
import { siteOf } from './targets.js';
import { isInherited } from '../keyvault/kinds.js';

const lc = (v) => String(v ?? '').trim().toLowerCase();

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
/** 저장소 하나를 쓴다. 쓴 항목 수(0 = 쓸 것이 없었다). 못 읽은 저장소 · 쓰기 실패는 던진다. */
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
  'address-changed': '등록부의 접속 주소가 바뀐 서버 — 비밀번호를 바꾼 장비와 다른 곳이라 저장 값은 그대로 둡니다',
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
 * @param {object|null} sv 등록부 항목 · @param {string} account 바꾼 계정 · @param {{inheritActive?:Function, defaultUser?:string, shared?:boolean, sharedLogin?:Function}} o shared=false 면 공유 판정을 건너뛴다(iDRAC 등록부)
 */
export function ownEntryCode(sv, account, { inheritActive = () => false, defaultUser = '', shared = true, ownLogin = null, sharedLogin = null } = {}) {
  if (!sv) return 'not-found';
  const own = (ownLogin && ownLogin(sv)) || '';   // 자기 비밀번호로 붙는 서버의 로그인 이름 — 공통 계정이 걸려 있어도 그 비밀번호는 이 서버만의 것이다(아래 placeOf)
  if (shared && !own && sharedLogin) { const l = sharedLogin(sv); if (l == null ? !!String(sv.credRef || '').trim() || inheritActive(sv) : lc(l) === lc(account)) { const c = bmSharedCode(sv, inheritActive); if (c) return c; } }
  if (lc(own || sv.username || defaultUser) !== lc(account)) return 'other-account';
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
const sidesOf = (REFS, inheritActive) => (sv, account = null) => {
  if (!Array.isArray(sv?.ownFeatures)) return [sv];
  const rest = REFS.serverForFeature(sv, '', { shared: true }); const ef = REFS.effectiveAccountOf(rest); const l = ef.accountId && !ef.pending ? REFS.onceLoginOf(rest) : null;
  if (!(REFS.isUnread(ef) && inheritActive(sv)) && !(l?.ok && (account == null || lc(l.username) === lc(account)))) return [sv];
  const { split: _line, inherit: _approval, ownFeatures: _some, ...own } = sv; return [own, rest];   // 전용 쪽은 ‘전용 계정만 있는 서버’ 로 본다 — 물려받은 쪽의 판정(나눌 것이 있는가)이 섞이지 않게
};
/** 저장 자리 하나의 번호 — 한 서버의 두 쪽은 따로다: 한쪽만 다시 적을 때 나머지 쪽을 가리려고 서버째 빼면 적어야 할 쪽까지 말없이 빠진다. */
const sideId = (sv) => (sv.credShared ? `${sv.id}#shared` : String(sv.id));
/** 서버 등록부 항목의 판정 묶음(중앙 · 엣지 공용) — ownEntryCode 에 그대로 넘긴다. place = 저장 자리(참조가 없는 서버는 서버 자기 비밀번호). */
async function bmEntryOpts(R) {
  const REFS = await import('../bmusage/onboard/refs.js'); const KS = await import('../bmusage/onboard/keyStore.js'); const place = placeOf(REFS, KS);
  /** 지금 붙는 공통 계정의 이름 — '' 공통 계정이 아니다 · null 읽지 못했다 */
  const sharedLogin = (sv) => { try { const ef = REFS.effectiveAccountOf(sv); if (REFS.isUnread(ef)) return null; const a = ef.accountId && ef.source !== 'none' ? KS.accountById(ef.accountId) : null; return a ? KS.loginNameOf(a) : ef.accountId ? null : ''; } catch { return null; } };
  return { sides: sidesOf(REFS, R.inheritActive), inheritActive: R.inheritActive, defaultUser: 'root', sharedLogin, ownLogin: (sv) => place(sv)?.login || '', place: (sv) => place(sv) || { login: '', value: typeof sv.password === 'string' ? sv.password : '', issue: sv.vaultIssue || '' } };
}

/** 대상 번호가 서버 등록부의 항목을 가리키는가 — VM 과 (중앙의) 따로 넣은 대상은 같은 주소의 등록 항목이 있을 때만 이 저장소를 쓴다. */
const bmPrimary = (key, byHost) => key.startsWith('bm:') || (byHost && key.startsWith('x:'));

/**
 * 엣지 배포 사본을 못 읽을 때 — 이 VM 의 변경을 막을 일은 아닌가(이 포탈이 직접 다루고, 이 포탈의 게스트 설정에 이 VM 의 항목이 있다). 이런 VM 까지 막거나 세면 저장된 서버를 ‘저장하지 못함’ 이라고 하고 묶음마다 멈춘다(둘 다 재현).
 *   대신 ‘사본은 읽지 못해 모른다’ 고 말한다(storeView 의 aside — 아무 말도 하지 않던 판은 사본을 되돌린 뒤 엣지가 옛 비밀번호를 받아 가는 것을 몰랐다 · 재현). **VM 단위로** 본다 — 계정마다 보던 판은 두 계정을 바꾸는 회차에서 시작 전 판정과 저장이 어긋났다(재현).
 */
const copyAside = (row, here) => here && !String(row?.exec || '').startsWith('edge:');
/** 등록부 파일에 봉인해 써도 되는가(keyvault/own.js fileSealRefusal) — 저장마다 파일의 봉인을 다시 세지 않게, 된다고 답한 것만 잠깐 기억한다. 시작 전에는 언제나 새로 본다(fresh). */
const SEAL_FILES = Object.freeze({ idrac: ['idrac.json', 'iDRAC 등록부'], 'gpu-guest': ['gpu-guest.json', '게스트 계정 설정'], 'gpu-guest-edge': ['central-agent-gpu-guest.json', '엣지로 보내는 게스트 계정 설정'] });
const sealOk = new Map(); const SEAL_OK_MS = 10_000;
async function sealRefusal(where, { fresh = false } = {}) {
  const at = sealOk.get(where); const t = Date.now(); if (!fresh && at != null && t >= at && t - at < SEAL_OK_MS) return null;
  const no = (await import('../keyvault/own.js')).fileSealRefusal(...SEAL_FILES[where]); if (no) sealOk.delete(where); else sealOk.set(where, t);
  return no;
}

/** 바꾼 비밀번호를 적어 둘 저장소 — 이름 · 대상 고르기 · ‘지금 쓸 수 있는가’(실제로 써 본다). 회차가 다루는 저장소는 여기 있는 것뿐이다. */
const STORES = Object.freeze([
  { where: 'bmstor', label: '베어메탈 서버', mine: bmKey, sure: bmPrimary,
    async refusal() {
      const R = await import('../bmstor/registry.js');
      // 쓰기 거절(읽기 오류)만 보면 손상된 등록부를 빈 목록으로 시작한 포탈이 ‘저장한 서버 없음’ 으로 지나간다(재현)
      if (R.registryLoadError()) return { code: 'registry-unreadable', reason: '서버 등록부를 읽지 못했습니다(읽기 오류 또는 손상 — 설정 › 키볼트의 안내대로 되돌린 뒤 다시 하세요).' };
      return R.bmVaultWriteRefusal();   // 키볼트 + 등록부 파일(실제로 써 본다)
    } },
  { where: 'idrac', label: 'iDRAC', mine: (k) => k.startsWith('idrac:'),
    async refusal() {
      const R = await import('../idrac/registry.js');
      if (R.registryLoadError()) return { code: 'registry-unreadable', reason: 'iDRAC 등록부를 읽지 못했습니다(읽기 오류 또는 손상 — 백업에서 되돌린 뒤 다시 하세요).' };
      return R.registryFileRefusal() || sealRefusal('idrac', { fresh: true });
    } },
  { where: 'gpu-guest', label: 'VM', mine: (k) => k.startsWith('vm:'),
    async refusal() {
      const G = await import('../gpu/settings.js');
      if (localGuest(G).error) return { code: 'registry-unreadable', reason: '게스트 계정 설정을 읽지 못했습니다(읽기 오류 또는 손상 — 백업에서 되돌린 뒤 다시 하세요).' };
      return G.gpuGuestFileRefusal() || sealRefusal('gpu-guest', { fresh: true });
    } },
  // 엣지가 담당하는 VM 의 게스트 계정은 중앙의 배포 사본이 원본이다 — 이 파일을 묻지 않던 판은 사본이 손상된 채 VM 을 끝까지 바꾸고 한 대도 저장하지 못했다(재현)
  { where: 'gpu-guest-edge', label: '엣지로 보내는 설정에 계정이 있을 수 있는 VM', mine: (k, byHost) => !byHost && k.startsWith('vm:'),
    async refusal() {
      const AG = await import('../central/agentGpuGuestConfig.js');
      if (AG.gpuGuestConfigLoadError()) return { code: 'registry-unreadable', reason: '엣지로 보내는 게스트 계정 설정(central-agent-gpu-guest.json)을 읽지 못했습니다(읽기 오류 또는 손상 — 백업에서 되돌린 뒤 다시 하세요).' };
      return AG.listAssignedGpuGuestAgents().length ? AG.gpuGuestConfigFileRefusal() || sealRefusal('gpu-guest-edge', { fresh: true }) : null;
    } },
]);

/**
 * 서버를 바꾸기 **전에** 묻는다: 이 대상들 가운데 포탈이 비밀번호를 저장해 쓰는 서버가 있는데 지금 그 저장소에 쓸 수 없는가(등록부를 못 읽음 · 손상 · 키볼트가 새 비밀번호를 거절 · 디스크 여유 없음).
 *   묻지 않으면 장비의 비밀번호만 바뀌고 포탈은 옛 값으로 남아 다음 수집부터 로그인이 거부된다(점검에서 확인 — 거절 사유는 바꾼 뒤에야 메모로 보였다). 저장 계정 갱신을 꺼 둔 회차는 부르지 않는다.
 *   바꿀 계정과 저장된 계정이 다른 서버는 세지 않는다 — 저장할 것이 없다(재현 — 상관없는 서버까지 회차 전체가 409 였다). 베어메탈만 보던 판은 iDRAC 회차를 한 대도 저장하지 못한 채 끝까지 바꿨다(재현).
 * @param {Array<{key:string, host?:string, port?:number, channel?:string, exec?:string}>} rows exec = 실행 위치(엣지가 담당하는 VM 은 배포 사본도 본다)
 * @param {{accountsOf?:(key:string)=>string[], match?:'key'|'host', split?:boolean}} [o] accountsOf = 그 서버에서 바꿀 계정(없으면 저장된 계정으로 본다) · match 'host' = 법인 엣지(자기 등록부에서 주소로) ·
 *   split = 공통 계정으로 붙는 서버에도 이 서버만의 비밀번호를 두는 회차 — 그 서버도 ‘저장할 것이 있는 서버’ 다
 * @returns {Promise<null|{n:number, where:string, label:string, code:string, reason:string}>}
 */
export async function storeRefusal(rows = [], { accountsOf = null, match = 'key', split = false } = {}) {
  const view = storeView({ match, split });
  for (const st of STORES) {
    const byHost = match === 'host'; const has = async (r) => (await view(r, accountsOf ? accountsOf(r.key) : null)).some((p) => p.where === st.where && p.state !== 'moved' && !p.aside);
    let mine = rows.filter((r) => st.mine(String(r?.key || ''), byHost));
    if (st.sure) { const keep = []; for (const r of mine) if (st.sure(String(r?.key || ''), byHost) || await has(r)) keep.push(r); mine = keep; }   // 이 저장소에 자리가 있는 VM 만 — 등록부와 상관없는 VM 묶음마다 디스크에 써 보지 않는다
    if (!mine.length) continue;
    const no = await st.refusal(); if (!no) continue;
    let n = 0; for (const r of mine) if (await has(r)) n += 1;   // 등록부를 못 읽었으면 모두 ‘못 읽음’ 자리로 나온다
    if (n) return { n, where: st.where, label: st.label, code: String(no.code || 'write-failed'), reason: String(no.reason || '').slice(0, 200) };
  }
  return null;
}

/** 이 서버 · 계정을 포탈 어디가 저장해 쓰는가(값 없음). @returns {Promise<Array<{where:string, source:string}>>} */
export async function storedUses(row, account) {
  const out = [];
  try {
    if (row.key.startsWith('vm:')) {
      const { loadGpuGuestSettings, resolveVmCreds } = await import('../gpu/settings.js');
      const c = resolveVmCreds(loadGpuGuestSettings(), row.vcenterId, row.key.slice(3), row.family === 'windows');
      if (c && !(row.family === 'windows' && c.source === 'vc') && lc(c.username) === lc(account)) out.push({ where: 'gpu-guest', source: c.source });   // v3.95: Windows VM 의 Linux 공용 계정은 쓰이지 않는 조합
    } else if (row.key.startsWith('bm:')) {
      const R = await import('../bmstor/registry.js'); const opt = await bmEntryOpts(R);
      const entry = R.listBmServersRaw().find((x) => `bm:${x.id}` === row.key);
      const hit = (entry ? opt.sides(entry, account) : []).map((sv) => ({ sv, own: opt.ownLogin(sv) })).filter(({ sv, own }) => lc(own || sv.username || 'root') === lc(account)).map(({ sv, own }) => (!own && bmSharedReason(sv, R.inheritActive) ? 'shared' : 'server'));
      if (hit.length) out.push({ where: 'bmstor', source: hit.includes('server') ? 'server' : 'shared' });
    } else if (row.key.startsWith('idrac:')) {
      const { loadRegistry } = await import('../idrac/registry.js');
      const sv = loadRegistry().find((x) => `idrac:${x.id}` === row.key);
      if (sv && lc(sv.username) === lc(account)) out.push({ where: 'idrac', source: 'server' });
    }
  } catch { /* 못 읽으면 '쓰는 곳 없음' 이 아니라 빈 목록 — 화면이 '확인 못 함' 을 따로 말하지 않는 대신 갱신 단계가 사유를 남긴다 */ }
  return out;
}

/** 게스트 설정에서 이 VM 이 이 계정으로 쓰는 항목(없으면 null) — Windows VM 이 Linux 공용 계정으로 풀린 것은 도구들이 쓰지 않는 조합이다. */
const guestUse = (resolve, settings, vcId, vmId, isWin, account) => { const c = resolve(settings, vcId, vmId, isWin); return c && !(isWin && c.source === 'vc') && (account == null || lc(c.username) === lc(account)) ? c : null; };

/**
 * 여러 대상의 저장 항목을 보는 **한 시점 사본** — 등록부 · 설정을 한 번만 읽는다(대상마다 다시 읽던 판은 iDRAC 2,000대에서 닫기가 18.7초 멈췄다 — 재현). 쓰지 않는다.
 * @returns {(row:object, accounts:string|string[]|null) => Promise<Array<{where:string, account:string, state:'value'|'moved'|'unreadable', value?:string, empty?:boolean, maybe?:boolean, aside?:boolean, queued?:boolean, loose?:boolean, port?:boolean, hold?:boolean, line?:boolean, sid?:string, shared?:boolean, common?:string}>>} 자리가 여럿일 수 있다(같은 주소의 등록 항목마다)
 *   저장할 것이 없으면(항목 없음 · 다른 계정 · 공통 계정) 빈 목록. moved = 항목의 주소가 로그인한 곳과 다름 · unreadable = 등록부나 값을 못 읽음(empty = 읽었는데 비어 있음 · maybe = 설정 파일째 못 읽어 이 VM 의 항목이 있는지도 모름 · aside = 그래도 변경을 막지는 않는다 — copyAside) · queued = 아직 쓰지 않고 줄에 있는 값.
 *   split = 나누는 회차 — 아직 공통 비밀번호로 붙는 서버도 **빈 자리**(shared · common = 지금 쓰는 공통 비밀번호)로 센다: 시작 전에는 곧 줄을 둘 서버고, 바꾼 뒤라면 새 값이 어디에도 없는 서버다(사람이 줄을 지웠다 ·
 *     줄이 없던 때의 등록부로 되돌렸다 · 줄을 모르는 이전 판이 등록부를 다시 썼다). common 이 이 서버가 지나온 값이면 재검증이 로그인을 확인하고 줄을 다시 둔다 — 두지 않으면 공통 비밀번호가 나가 그 계정을 쓰는 서버 전부가 멈춘다.
 *   loose = 주소만 같을 뿐 같은 서버인지 확실하지 않은 등록 항목(storeEntry.js unsureOf) — 바꾸기 전의 값이 아니면 다른 서버로 본다(unsaved.js judge). port = 그 까닭이 SSH 포트다(더 좁게 본다 — 저장을 확인한 뒤에는 손대지 않는다) ·
 *     hold = 그 가운데 일부러 새 값을 적지 않는 자리(storeEntry.js holdsBack · 같은 장비인지 모르는 iDRAC 줄) — ‘저장하지 못함’ 도 ‘돌아감’ 도 아니고 따로 센다(unsaved.js) · line = 공통 계정을 쓰는 서버의 ‘이 서버만의 비밀번호’ 줄이다(다른 서버면 지워야 한다 — 안내가 갈린다) · sid = 저장 자리의 번호(sideId — 다시 저장이 손대지 않을 자리를 가린다).
 *   accounts 가 null 이면 저장된 계정으로 본다. value 는 이 프로세스 안에서 견주는 데만 쓴다(응답 · 기록에 싣지 않는다).
 */
export function storeView({ match = 'key', split = false } = {}) {
  const memo = new Map(); const once = (k, fn) => { if (!memo.has(k)) memo.set(k, fn()); return memo.get(k); };
  const bm = () => once('bm', async () => { const R = await import('../bmstor/registry.js'); if (R.registryLoadError()) return { bad: true }; return { find: bmFinder(R.listBmServersRaw(), match, await siteOf({ host: match === 'host' })), opt: await bmEntryOpts(R), cut: split ? await cutter() : null }; });
  const bmPlaces = async (row, key, want) => {
    const reg = await bm(); if (reg.bad) return bmPrimary(key, match === 'host') ? want.map((account) => ({ where: 'bmstor', account: account || '', state: 'unreadable' })) : [];
    const out = []; const { main, rest, unsure } = reg.find(row);
    for (const entry of main ? [main, ...rest] : rest) for (const a of want) for (const sv of reg.opt.sides(entry, a)) {   // 같은 서버인가(unsure · at)는 등록 항목으로 묻는다 — 나눈 쪽은 사본이라 항목끼리 견주는 판정이 어긋난다
      const p = reg.opt.place(sv); const account = a ?? (p.login || sv.username || 'root'); const at = entry !== main || sameAddr('bm', row, entry); const why = unsure(entry); const more = { sid: sideId(sv), ...(why ? { loose: true } : {}), ...(why === 'port' ? { port: true } : {}), ...(p.line ? { line: true } : {}) }; const hold = (common) => (holdsBack(why, common) ? { hold: true } : {});
      const c = reg.cut?.(sv, account); if (c) { if (at) out.push({ where: 'bmstor', account, state: 'unreadable', empty: true, shared: true, ...(c.password ? { common: c.password } : {}), ...more, ...hold(true) }); continue; }
      if (ownEntryCode(sv, account, reg.opt)) continue;
      if (!at) out.push({ where: 'bmstor', account, state: 'moved' });
      else if (p.issue || !p.value) out.push({ where: 'bmstor', account, state: 'unreadable', ...(p.issue ? {} : { empty: true }), ...more });
      else out.push({ where: 'bmstor', account, state: 'value', value: p.value, ...more, ...hold(!!p.common) });
    }
    return out;
  };
  const idrac = () => once('idrac', async () => { const R = await import('../idrac/registry.js'); if (R.registryLoadError()) return { bad: true }; return { find: bmcFinder(R.loadRegistryShared().filter(Boolean), match, { ...await siteOf({ host: match === 'host', exec: true }), namedIps: R.namedHostIps }), opt: { shared: false } }; });
  const guests = () => once('guest', async () => {
    const G = await import('../gpu/settings.js'); const now = localGuest(G); const out = [{ id: LOCAL, where: 'gpu-guest', resolve: G.resolveVmCreds, settings: now.settings, bad: !!now.error }]; if (match === 'host') return out;
    const AG = await import('../central/agentGpuGuestConfig.js');
    if (AG.gpuGuestConfigLoadError()) out.push({ id: 'edge:', where: 'gpu-guest-edge', bad: true });
    else for (const a of AG.listAssignedGpuGuestAgents()) out.push({ id: `edge:${lc(a.agent)}`, where: 'gpu-guest-edge', resolve: G.resolveVmCreds, settings: AG.getAssignedGpuGuest(a.agent) || {} });
    return out;
  });
  return async (row, accounts) => {
    const key = String(row?.key || ''); const out = []; const want = accounts == null ? [null] : [].concat(accounts);
    if (key.startsWith('vm:')) {
      const vmId = key.slice(3); const isWin = row.family === 'windows';
      const all = await guests(); const here = !all[0].bad && !!guestUse(all[0].resolve, all[0].settings, row.vcenterId, vmId, isWin, null);
      for (const g of all) for (const account of want) {
        if (g.bad) { out.push({ where: g.where, account: account || '', state: 'unreadable', maybe: true, ...(g.id !== LOCAL && copyAside(row, here) ? { aside: true } : {}) }); continue; }
        const c = guestUse(g.resolve, g.settings, row.vcenterId, vmId, isWin, account); if (!c) continue;
        const wait = pendingStores.get(g.id); const q = wait?.vcenters?.[row.vcenterId]?.[vmId]; const mine = q && lc(q.account) === lc(c.username);
        const value = mine && !wait.tries ? q.value : c.password;   // 줄에 있는 값은 곧 적힌다고 본다 — 한 번이라도 못 적은 줄이면 파일의 값이 사실이다(닫을 때 ‘모두 저장됨’ 으로 읽혔다)
        out.push({ where: g.where, account: account || c.username, ...(value ? { state: 'value', value } : { state: 'unreadable', empty: true }), ...(mine ? { queued: true } : {}) });
      }
      return out.concat(await bmPlaces(row, key, want));
    }
    if (bmKey(key)) return bmPlaces(row, key, want);
    if (!key.startsWith('idrac:')) return out;
    const where = 'idrac'; const reg = await idrac();
    if (reg.bad) return want.map((account) => ({ where, account: account || '', state: 'unreadable' }));
    const { main, rest, clash, unsure } = reg.find(row); const held = new Set([...clash, ...unsure]);
    for (const sv of [main, ...rest, ...held].filter(Boolean)) for (const a of want) {
      const account = a ?? (sv.username || ''); const more = held.has(sv) ? { loose: true, hold: true, sid: String(sv.id) } : {};
      if (ownEntryCode(sv, account, reg.opt)) continue;
      if (sv === main && !sameAddr(where, row, sv)) out.push({ where, account, state: 'moved' });
      else if (!sv.password) out.push({ where, account, state: 'unreadable', empty: true, ...more });
      else out.push({ where, account, state: 'value', value: sv.password, ...more });
    }
    return out;
  };
}

/** 이 서버가 지금 그 계정의 공통 비밀번호로 붙는가(줄을 둘 서버면 그 내용) — splitShared.splitOf 하나를 묻는다. */
async function cutter() { const S = await import('./splitShared.js'); const D = await S.splitDeps(); return (sv, account) => S.splitOf(sv, [account], D); }

/**
 * 검증된 새 값을 포탈 저장 계정에 반영한다.
 * @param {{key:string, vcenterId?:string, family?:string, host?:string}} row
 * @param {{match?:'key'|'host', opId?:string, over?:Set<string>|null, hold?:Set<string>|null, split?:boolean, was?:string|null}} [o] split = 아직 공통 계정으로 붙는 서버면(도는 사이 사람이 줄을 지웠다) 새 값으로 이 서버만의 비밀번호를 둔다 · 'host' = 법인 엣지가 자기 등록부에서 주소로 찾는다(찾지 못함 · 계정 다름도 건너뜀 사유로 돌려준다) ·
 *   was = 바꾸기 전에 통한 값(모르면 null) — 같은 서버인지 확실하지 않은 등록 항목(storeEntry.js unsureOf)은 그 값일 때만 덮는다 ·
 *   over = 덮어도 되는 지금 값('' = 비었거나 못 읽음 — 재검증의 다시 저장이 준다). 저장 직전의 값이 여기 없으면 사람이 그 사이 넣은 값이라 덮지 않는다 ·
 *   hold = 다시 저장에서 손대지 않을 등록 번호 — 같은 서버인지 확실하지 않은 항목은 값이 over 에 있어도 저마다 판정한 대로다(같은 옛 값을 가진 다른 서버를 함께 덮지 않는다)
 * @returns {Promise<{same?:string[], updated:string[], failed:Array<{where:string, reason:string, code:string}>, skipped:Array<{where:string, reason:string, code:string}>}>}
 */
export async function syncStored(row, account, newValue, { match = 'key', opId = '', over = null, hold = null, split = false, was = null } = {}) {
  const updated = []; const failed = []; const skipped = []; const same = [];   // same = 저장된 값이 이미 이 값이다(쓰지 않는다 — 재검증이 전 대상의 저장소를 다시 쓰지 않게)
  const byHost = match === 'host'; const queued = (id, vc, vm) => !!pendingStores.get(id)?.vcenters?.[vc]?.[vm];   // 아직 쓰지 않은 다른 값이 줄에 있으면 ‘이미 같다’ 가 아니다
  const done = () => ({ updated, failed, skipped, ...(same.length ? { same } : {}) });
  const fail = (where, e, code = 'write-failed') => failed.push({ where, reason: String(e?.reason || e?.message || e || '').slice(0, 120), code });
  const skip = (where, code) => skipped.push({ where, reason: SHARED_TEXT[code] || CREDSYNC_REASONS[code] || code, code });
  const taken = (v) => !!over && !over.has(v || '');
  const key = String(row?.key || '');
  if (key.startsWith('vm:')) {
    const vmId = key.slice(3); const isWin = row.family === 'windows';
    const item = { account, value: newValue, isWin, opId: String(opId || '').slice(0, 64) }; let here = false;
    // v3.116(B1): 쓰기는 모아서 한다(위 '모아 쓰기') — 여기서는 판정하고 줄에 넣는다. 'gpu-guest' 는 '쓸 줄에 넣었다' 는 뜻이다(쓰기 실패는 닫기 요약 · 엣지 회신의 수로 간다).
    try {
      const G = await import('../gpu/settings.js');
      const now = localGuest(G); if (now.error) throw Object.assign(new Error('게스트 계정 설정을 읽지 못해 갱신하지 않았습니다'), { code: 'registry-unreadable' });   // 못 읽은 설정을 ‘저장한 곳 없음’ 으로 지나가지 않는다
      const any = guestUse(G.resolveVmCreds, now.settings, row.vcenterId, vmId, isWin, null); const c = any && lc(any.username) === lc(account) ? any : null; here = !!any;
      // v3.95: Windows VM 이 Linux 공용 계정(source 'vc')으로 풀린 것은 도구들이 쓰지 않는 조합이다(acctGate guestCredsOf) — 전용 항목을 만들면 그 계정이 그 VM 에 쓰이기 시작한다
      // 17회차(반증 R16-M2 ① — 메인 결정): 이 VM 은 이제 옛 저장 계정(공용 · 옛 전용 값)으로 로그온하지 않는다 — 게스트 계정 장부(이 프로세스)의 옛 키 확인 후보에서 뺀다.
      //   쓰기(모아 쓰기)를 기다리지 않고 지금 — 그 VM 의 값은 이미 바뀌었다(검증됨). 새 값과 같은 저장 값(두 번째 검증 · 'same')은 보지 않는다(forgetOldKeys).
      //   병합(v3.130 저장 판정): 쓰기를 건너뛰는 갈래(그 사이 바뀜 · 봉인 키 바뀜)에서도 그 VM 은 그 저장 값을 거부한다 — 판정과 무관하게 뺀다.
      if (c) forgetOldKeys([{ username: c.username, password: c.password }], row.vcenterId, vmId, newValue);
      if (c && c.password === newValue && !queued(LOCAL, row.vcenterId, vmId)) same.push('gpu-guest');
      else if (c && taken(c.password)) skip('gpu-guest', 'changed-meanwhile');
      else if (c && await sealRefusal('gpu-guest')) fail('gpu-guest', await sealRefusal('gpu-guest'), 'key-changed');
      else if (c) { queueGuestVm(LOCAL, { kind: LOCAL, agent: '', mod: G, resolve: G.resolveVmCreds }, row.vcenterId, vmId, item); updated.push('gpu-guest'); }
      else if (byHost) skip('gpu-guest', any ? 'other-account' : 'not-found');
    } catch (e) { fail('gpu-guest', e, e?.code === 'registry-unreadable' ? e.code : undefined); }
    // v3.95(반증 C1 — 재현): 엣지 위임 vCenter 의 게스트 계정 **원본은 중앙의 배포 사본**이다. 엣지 워커가 자기 로컬 설정에 만든 VM 전용 항목은 사본에 없어서,
    //   사본이 한 칸이라도 바뀌는 순간 엣지의 pull 병합이 지운다(검증된 VM 이 옛 공용 값으로 되돌아갔다). 중앙이 같은 항목을 사본에도 적는다(pull 이 보존한다).
    if (!byHost) {
      try {
        const [AG, { resolveVmCreds }] = await Promise.all([import('../central/agentGpuGuestConfig.js'), import('../gpu/settings.js')]);
        if (AG.gpuGuestConfigLoadError()) { if (!copyAside(row, here)) fail('gpu-guest-edge', { reason: '엣지로 보내는 게스트 계정 설정을 읽지 못해 갱신하지 않았습니다' }, 'registry-unreadable'); }   // 조용히 건너뛰면 다음 묶음도 바뀐다
        else {
          for (const a of AG.listAssignedGpuGuestAgents()) {
            const copy = AG.getAssignedGpuGuest(a.agent);
            if (!copy?.vcenters?.[row.vcenterId]) continue;
            const c = guestUse(resolveVmCreds, copy, row.vcenterId, vmId, isWin, account);
            if (!c) continue;
            forgetOldKeys([{ username: c.username, password: c.password }], row.vcenterId, vmId, newValue);   // 17회차 R16-M2 ① — 이 프로세스 장부에 그 사본의 키가 있으면(드묾)
            if (c.password === newValue && !queued(`edge:${lc(a.agent)}`, row.vcenterId, vmId)) { same.push('gpu-guest-edge'); continue; }
            if (taken(c.password)) { skip('gpu-guest-edge', 'changed-meanwhile'); continue; }
            const no = await sealRefusal('gpu-guest-edge'); if (no) { fail('gpu-guest-edge', no, 'key-changed'); continue; }
            queueGuestVm(`edge:${lc(a.agent)}`, { kind: 'edge', agent: a.agent, mod: AG, resolve: resolveVmCreds }, row.vcenterId, vmId, item); updated.push('gpu-guest-edge');
          }
        }
      } catch (e) { fail('gpu-guest-edge', e); }
    }
  } else if (key.startsWith('idrac:')) {
    try {
      const { loadRegistryShared, updateServer, markRotated, registryWriteRefusal, namedHostIps } = await import('../idrac/registry.js'); const site = await siteOf({ host: byHost, exec: true });
      if (byHost && registryWriteRefusal?.()) { fail('idrac', { reason: 'iDRAC 등록부를 읽지 못해 갱신하지 않았습니다' }, 'registry-unreadable'); return done(); }
      const { main, rest, clash, unsure } = bmcFinder(loadRegistryShared().filter(Boolean), match, { ...site, namedIps: namedHostIps })(row);
      /** @returns {string} 적을 자리가 없는 까닭 — '' 면 여기서 처리했다 */
      const one = async (sv) => {
        const code = ownEntryCode(sv, account, { shared: false }) || (sv !== main || sameAddr('idrac', row, sv) ? '' : 'address-changed'); if (code) return code;
        if (sv.password === newValue) { if (sv.pwBy !== 'rotate' && !await sealRefusal('idrac')) markRotated([sv.id]); same.push('idrac'); }   // 표지를 모르던 판이 바꾼 항목 — 한 번만 채운다
        else if (taken(sv.password)) skip('idrac', 'changed-meanwhile');
        else if (await sealRefusal('idrac')) fail('idrac', await sealRefusal('idrac'), 'key-changed');
        else { const r = updateServer(sv.id, { password: newValue }, { pwBy: 'rotate' }); if (r?.ok === false) fail('idrac', r); else updated.push('idrac'); }
        return '';
      };
      const code = main ? await one(main) : ''; const codes = []; for (const sv of rest) codes.push(await one(sv));   // 같은 장비의 다른 줄도(bmcFinder)
      const held = [...clash, ...unsure].some((sv) => !ownEntryCode(sv, account, { shared: false }) && sv.password !== newValue); if (held && !over) skip('idrac', 'same-bmc-unsure');   // 주소는 같지만 같은 장비인지 모르는 줄 — 적지 않고 말한다(storeEntry.js bmcRel)
      if (code === 'address-changed') skip('idrac', code); else if (byHost && codes.every(Boolean) && !held) skip('idrac', codes[0] || 'not-found');
    } catch (e) { fail('idrac', e); }
  }
  if (bmKey(key)) try { await syncBm(row, account, newValue, { match, over, hold, split, was, updated, same, fail, skip, taken }); } catch (e) { fail('bmstor', e); }
  return done();
}

/**
 * 일괄 변경이 이 서버의 비밀번호를 바꾸고 그 값으로 로그인되는 것을 확인했다(loginNo = 그 로그인의 번호) — 그 값이 그 서버가 쓰는 공통 비밀번호면, 앞서 그것을 거부해 그 서버만 멈춘 기록을 지운다(accountTrust.noteValueOk).
 *   변경과 그 변경의 뒤늦은 검증만 부른다. 저장을 갱신하지 않는 회차도 부르고(저장과 상관없는 일이다), 재검증 · 로그인 없이 저장만 다시 한 것은 부르지 않는다.
 *   같은 서버인 것이 확실한 등록 항목만. valueOf — 값은 그런 항목이 있을 때만 읽는다. 실패해도 회차의 결과를 바꾸지 않는다(기록이 남을 뿐이다).
 * @returns {Promise<number>} 풀린 서버 수
 */
export async function rejoinShared(row, account, valueOf, { match = 'key', loginNo = 0 } = {}) {
  if (!(loginNo > 0) || !bmKey(String(row?.key || ''))) return 0;
  try {
    const [T, R] = await Promise.all([import('../sshaccess/accountTrust.js'), import('../bmstor/registry.js')]); if (R.registryLoadError()) return 0;
    const byHost = match === 'host'; const hk = hostKey(row.host); const { main, rest, unsure } = bmFinder(R.listBmServersRaw((x) => `bm:${x.id}` === row.key || (!!hk && hostKey(x.host) === hk)), match, await siteOf({ host: byHost }))(row);
    const same = [main && (byHost || sameAddr('bm', row, main)) ? main : null, ...rest].filter((sv) => sv && !unsure(sv)); if (!same.length) return 0;
    const value = await valueOf(); return value ? same.filter((sv) => T.noteValueOk(sv, account, value, loginNo)).length : 0;
  } catch { return 0; }
}

/**
 * 서버 등록부에 적는다 — 같은 주소의 등록 항목 **전부**(머리말). 대상 번호의 항목은 못 적은 까닭을 말하고, 나머지는 적을 자리가 있을 때만 적는다(법인 엣지는 번호가 없으므로 하나도 못 적었을 때 말한다).
 *  · 병합 반증 A6: 공통 계정 · SSH 키 · 계층 지정 · 주소만 등록한 서버는 **이 서버만의 저장 비밀번호가 아니다** — 건드리면 다른 서버가 쓰는 값이 바뀌거나 (공통 계정) 승인 · 주소만 표지가 지워진다.
 *    건너뛰고 사유를 남긴다(공통 계정은 회차를 닫을 때 syncSharedForOp 이 ‘전부 검증됨’ 일 때만 갱신한다). 이 서버만의 비밀번호(줄)가 있으면 줄에만 적는다 — 공통 계정도 서버 칸도 그대로다.
 */
async function syncBm(row, account, newValue, { match, over, hold, split, was, updated, same, fail, skip, taken }) {
  const key = String(row.key); const byHost = match === 'host'; const primary = bmPrimary(key, byHost);
  const R = await import('../bmstor/registry.js');
  // 등록부를 못 읽은 상태(손상 · 보존본만 남음 포함) — '저장한 곳 없음' 이 아니라 실패로 남긴다. 나누는 회차의 VM 도 같다(같은 주소의 등록 항목이 있는지 모른다)
  if (R.registryLoadError()) { if (primary || split) fail('bmstor', { reason: '서버 등록부를 읽지 못해 갱신하지 않았습니다' }, 'registry-unreadable'); return; }
  const site = await siteOf({ host: byHost }); const hk = hostKey(row.host); const { main, rest, unsure: unsureOf, code: unknown } = bmFinder(R.listBmServersRaw((x) => `bm:${x.id}` === key || (!!hk && hostKey(x.host) === hk)), match, site)(row);
  if (!main && !rest.length) { if (byHost && primary) skip('bmstor', unknown || 'not-found'); return; }   // 중앙: 등록부에 없거나 다른 계정이면 '저장한 곳 없음'(예전 그대로 — 메모를 남기지 않는다)
  const opt = await bmEntryOpts(R); const shared = split ? await cutter() : null;
  const putLine = (sv, acct, login) => R.putBmServerSplits([{ sid: sv.id, acct, login, password: newValue, expectAddr: addrKey(sv.host, sv.port, sv.username) }]);
  const wrote = (r, code) => { if (r?.ok === false) fail('bmstor', r, code); else updated.push('bmstor'); };
  /** @returns {string} 적을 자리가 없는 까닭 — '' 면 여기서 처리했다(적음 · 이미 같음 · 덮지 않음 · 실패) */
  const one = (entry) => { const codes = opt.sides(entry, account).map((sv) => side(entry, sv)); return codes.every(Boolean) ? codes.find((c) => c !== 'other-account') || codes[0] : ''; };   // 두 쪽 다 적지 않았으면 바꾼 계정과 이름이 맞는 쪽의 까닭 — 전용 쪽의 것만 말하던 판은 물려받은 계정을 바꿔도 ‘이름이 다름’ 이라고 했다
  const side = (entry, sv) => {   // 같은 서버인가(why · at)는 등록 항목으로 묻고, 무엇으로 붙는가는 그 쪽(sv)으로 본다 — 전용 · 물려받은 쪽이 같은 규칙을 탄다
    const at = entry !== main || byHost || sameAddr('bm', row, entry); const c = at ? shared?.(sv, account) : null; const why = unsureOf(entry); const firm = !!why && why !== 'corp'; const unsure = !!why && !over; if (hold?.has(sideId(sv))) return '';
    const keep = (now) => { if (!over && !(why === 'dc' && was != null && now !== was)) skip('bmstor', 'same-host-unsure'); return ''; };   // 포트로 갈라졌을 수 있는 항목의 공통 비밀번호 · 복제본과 주소가 겹치거나 법인 묶음이 다르게 적힌 항목의 값 — 줄은 두고 값은 바꾸지 않는다(storeEntry.js holdsBack). 다시 저장(over)도 같다 · 법인이 다르고 값도 다르면 다른 서버다(말하지 않는다)
    if (c?.state === 'held') { if (unsure) skip('bmstor', 'same-host-unsure'); else fail('bmstor', c, 'split-failed'); return ''; }   // 어느 계정으로 붙는 서버인지 모른다
    if (c && holdsBack(why, true)) return keep(c.password);
    if (c) {   // 아직 공통 비밀번호로 붙는다(도는 사이 사람이 줄을 지웠거나, 바꾸기 전에는 내줄 비밀번호가 없었다) — 새 값으로 이 서버만의 비밀번호를 둔다
      if (taken('')) skip('bmstor', 'changed-meanwhile'); else if (unsure && c.password !== was) skip('bmstor', 'same-host-unsure'); else wrote(putLine(sv, c.acct, c.login), 'split-failed');
      return '';
    }
    const code = ownEntryCode(sv, account, opt) || (at ? '' : 'address-changed'); if (code) { if (at && !unsure && !firm) idle(sv); return code; }
    const p = opt.place(sv); if (holdsBack(why, !!p.common) && p.value !== newValue) return keep(p.value);
    if (!p.issue && p.value === newValue) { same.push('bmstor'); if (!p.line) idle(sv); }
    else if (taken(p.issue ? '' : p.value)) skip('bmstor', 'changed-meanwhile');
    else if (unsure && (p.issue || p.value !== was)) skip('bmstor', 'same-host-unsure');
    else { const { split: _line, ...own } = entry; wrote(p.line ? putLine(sv, sv.split.acct, sv.split.login) : R.saveBmServer({ ...own, password: newValue }, { src: 'rotate' })); if (!p.line) idle(sv); }   // 저장은 등록 항목 그대로(entry) — 판정용으로 덜어 낸 칸(승인 · 기능 목록)을 지우지 않는다
    return '';
  };
  // 지금 쓰이지 않는 줄(서버가 다른 계정 · 자기 비밀번호를 골랐다)도 이 서버 · 이 이름의 비밀번호다 — 원래 계정을 다시 골랐을 때 옛 값이 나가지 않게 함께 고친다(못 고쳐도 그 서버만의 일이라 말하지 않는다)
  const idle = (sv) => { if (!over && sv.split && lc(sv.split.login) === lc(account)) putLine(sv, sv.split.acct, sv.split.login); };
  const code = main ? one(main) : ''; const codes = rest.map(one);
  if (primary && code && code !== 'other-account') skip('bmstor', code);
  if (primary && byHost && codes.every(Boolean)) skip('bmstor', codes[0]);
}

/**
 * 17회차(반증 R16-M2 ① — '그 VM 의 그 계정 값이 바뀌었다고 확정할 때'): 검증된(changed) VM 계정을 게스트 계정 장부(**이 프로세스** — 묶음이 도는 노드)의
 * 옛 키 확인 후보에서 뺀다. exec.js 가 묶음을 돈 뒤 부른다 — 저장 계정 자동 갱신이 꺼진 회차(저장 계정은 옛 값 그대로)와 법인 엣지의 묶음에서도 닿는다.
 * 옛 키 = 그 VM 이 지금 풀리는 저장 계정(이름이 같을 때 — 도구들이 그 VM 에 쓰는 키) + 부르는 쪽이 아는 옛 후보 값(olds — 그 계정 이름만). 새 값과 같은 값은 보지 않는다.
 * 던지지 않는다 · 값을 반환 · 로그에 싣지 않는다. @returns {Promise<number>} 후보에서 뺀 키 수
 * @param {{key:string, vcenterId?:string, family?:string}} row @param {string} account 검증된 계정 @param {string} newValue 검증된 새 값
 * @param {{olds?: Array<{username:string, password:string}>}} [o]
 */
export async function forgetRotatedVm(row, account, newValue, { olds = [] } = {}) {
  try {
    const key = String(row?.key || '');
    if (!key.startsWith('vm:') || typeof account !== 'string' || !account || typeof newValue !== 'string' || !newValue) return 0;
    const vmId = key.slice(3); const isWin = row.family === 'windows';
    const list = (Array.isArray(olds) ? olds : []).filter((c) => c && lc(c.username) === lc(account));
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

/**
 * 엣지 워커가 묶음을 돈 뒤 부른다 — **검증된(changed) 계정만**, 엣지가 그 묶음에서 이미 가진 새 값으로, 자기 등록부의 같은 주소 항목을 갱신한다.
 * 값은 이 호출의 메모리에서만 쓴다(반환 · 로그에 없다). 등록부 저장은 각 등록부의 기존 저장 함수(원자적 쓰기 · 봉인)로만 한다.
 * @param {object} p
 * @param {'change'|'verify'} p.mode · @param {object[]} p.targets 묶음의 대상(key · host · vcenterId · family) · @param {object[]} p.results 실행 결과
 * @param {Record<string, {plan?:object, verify?:Array<{account:string, value:string}>, over?:object, was?:Record<string, string[]>}>} p.secrets 대상별 비밀(중앙이 준 그대로)
 * @param {boolean} [p.split] 중앙이 이 회차에서 공통 계정으로 붙는 서버마다 이 서버만의 비밀번호를 두라고 알렸다(변경 · 첫 검증 · 재검증 — 재검증은 바꾸기 전의 공통 비밀번호로 붙는 서버에만 다시 둔다)
 * @param {boolean} p.enabled 중앙이 이 회차의 '저장 계정 자동 갱신' 이 켜져 있다고 알렸을 때만 true
 * @returns {Promise<{updated:number, skipped:number, failed:number, reasons:Record<string, number>, unsaved:Array<{key:string, account:string, code:string, at?:string}>, was:Array<{key:string, account:string, at:string}>}|null>} 꺼져 있거나 점검 묶음이면 null ·
 *   unsaved = 장비는 바뀌었는데 이 엣지에 적지 못했거나(at = 그때 있던 값의 지문) 지금 값이 달라 덮지 않은(differs) · 읽지 못한(unreadable) (서버, 계정, 까닭 코드) — 늘 싣는다(비어 있어도). 중앙이 ‘모두 저장함’ 과 ‘이 칸을 모르는 옛 엣지’ 를 가른다 ·
 *   was = 저장하면서 밀어낸 값의 지문(같은 주소에 등록된 항목마다). 다른 계정으로 들어가 바꾼 계정은 중앙이 이전 값을 모른다 — 알리지 않으면 이 엣지의 등록부가 백업으로 되돌아갔을 때 바꾸기 전의 값을 ‘사람이 넣은 값’ 으로 읽는다(재현)
 */
export async function syncEdgeStored({ mode, targets = [], results = [], secrets = {}, enabled = false, seen = null, markKey = '', split = false, _sync = syncStored } = {}) {
  if (enabled !== true || (mode !== 'change' && mode !== 'verify')) return null;
  const out = { updated: 0, skipped: 0, failed: 0, reasons: {}, unsaved: [], was: [] }; const queuedVms = [];
  const view = storeView({ match: 'host', split }); const placesOf = async (row, account) => view(row, account).catch(() => [{ state: 'unreadable' }]); const markOf = (p) => (markKey && p?.state === 'value' ? L.edgeMark(markKey, p.value) : '');
  const gone = (p, marks) => !!p.common && !!markKey && marks.includes(L.edgeMark(markKey, p.common));   // 줄이 사라져 바꾸기 전의 공통 비밀번호로 붙는다 — 다시 둔다
  const miss = (row, account, code, at) => out.unsaved.push({ key: row.key, account, code, ...(at ? { at } : {}) });   // at = 저장하기 전에 본 값의 지문
  const why = (code) => { const c = Object.prototype.hasOwnProperty.call(CREDSYNC_REASONS, code) ? code : 'internal'; out.reasons[c] = (out.reasons[c] || 0) + 1; };
  const byKey = new Map((Array.isArray(targets) ? targets : []).filter((t) => t && typeof t.key === 'string').map((t) => [t.key, t]));
  for (const r of Array.isArray(results) ? results : []) {
    const t = r && typeof r.key === 'string' ? byKey.get(r.key) : null;
    if (!t) continue;
    const sec = secrets && typeof secrets === 'object' ? secrets[t.key] : null; const may = sec?.over && typeof sec.over === 'object' ? sec.over : null;   // 재검증 — 계정마다 덮어도 되는 값의 지문(변경 · 첫 검증 · 옛 중앙은 싣지 않는다 = 언제나 저장)
    for (const a of Array.isArray(r.accounts) ? r.accounts : []) {
      if (!a || a.state !== 'changed' || typeof a.account !== 'string') continue;   // 검증된 계정만 — 결과 모름 · 검증 대기는 건드리지 않는다
      const v = mode === 'change' ? sec?.plan?.[a.account] : (Array.isArray(sec?.verify) ? sec.verify.find((x) => x && x.account === a.account)?.value : null);
      if (!(typeof v === 'string' && v !== '')) { out.skipped += 1; why('no-value'); continue; }
      let s; const row = { key: t.key, vcenterId: t.vcenterId, family: t.family, host: t.host, channel: t.channel, port: t.port, sshPort: t.sshPort, sameIp: t.sameIp };
      // 재검증 — 덮어도 되는 것은 **바꾸기 전의 값**뿐이다(중앙의 규칙과 같다 · unsaved.js judge). 언제나 저장하면 사람이 엣지에 넣은 값을 덮고, 다르다고 알리기만 하면 되돌아간 옛 값을 아무도 고치지 않았다(둘 다 재현)
      let over = null; let left = null; const ps = (await placesOf(row, a.account)).filter((p) => (p.value ?? p.common) !== v); const ats = [...new Set(ps.filter((p) => !p.loose).map(markOf).filter(Boolean))]; const at = ats[0] || ''; let hold = null;   // 자리가 여럿일 수 있다(같은 주소의 등록 항목)
      if (may) {
        const marks = Array.isArray(may[a.account]) ? may[a.account] : []; const kept = (p) => p.hold || (p.loose && !marks.includes(''));   // 같은 서버인지 확실하지 않은 자리
        const todo = ps.filter((p) => !kept(p) && !(p.empty && !marks.includes('') && !gone(p, marks)));   // 확실하지 않은 자리는 **적지 못했다고 알려 온 계정**(marks 의 '')일 때만 — 적은 것을 사람이 되돌렸으면 다른 서버다
        const ok = todo.filter((p) => marks.includes(p.state === 'value' ? markOf(p) || '?' : '') || gone(p, marks)); const no = todo.find((p) => !ok.includes(p) && !p.loose);
        if (no) left = { key: t.key, account: a.account, code: no.state === 'value' ? 'differs' : 'unreadable' };
        else { const h = ps.find((p) => kept(p) && !(p.shared && (p.hold || p.port)) && marks.includes(markOf(p.shared ? { state: 'value', value: p.common } : p) || '?')); if (h) left = { key: t.key, account: a.account, code: heldCode(row) }; }   // 바꾸기 전의 값이 남아 있다 — 덮지 않고 알린다(unsaved.js 의 hold 와 같은 규칙)
        if (!ok.length) { if (left) out.unsaved.push(left); continue; }   // 저장할 자리가 없거나 이미 그 값이다 · 덮지 않는다
        over = new Set(ok.map((p) => p.value ?? '')); hold = new Set(ps.filter((p) => p.loose && p.sid && !ok.includes(p)).map((p) => p.sid));
      }
      let old = !over && mode === 'change' && a.oldFp ? [...(t.tries || []), ...(t.rootTries || [])].find((x) => x?.fp === a.oldFp)?.value ?? null : null;   // 바꾸기 전에 통한 값 — 같은 서버인지 확실하지 않은 등록 항목을 가린다(storeEntry.js unsureOf)
      if (!over) { const ours = new Set([old, ...[...(t.tries || []), ...(t.rootTries || [])].filter((x) => x?.account === a.account).map((x) => x.value)]); if (ps.some((p) => p.hold && !p.shared && ours.has(p.value))) left = { key: t.key, account: a.account, code: heldCode(row) }; }   // 같은 서버인지 몰라 적지 않은 자리에 바꾸기 전의 값이 있다 — 중앙은 엣지의 등록부를 볼 수 없다
      // 첫 검증(뒤늦은 확정) — 바꾸기 전의 값을 모르는 대신 그 지문들이 왔다(unsaved.js firstMarks · 첫 칸 = 바로 앞의 값). 지문이 맞는 자리의 값을 ‘바꾸기 전의 값’ 으로 넘긴다 — 포트로 갈린 자리는 바로 앞의 값만(중앙의 judge 와 같다). 옛 중앙은 싣지 않는다 = 예전처럼 확실한 자리에만 적는다
      const prints = !may && mode === 'verify' && Array.isArray(sec?.was?.[a.account]) ? sec.was[a.account].slice(0, 200) : null;
      if (prints) {
        const nth = (p) => { const value = p.value ?? p.common; const m = value ? markOf({ state: 'value', value }) : ''; return m ? prints.indexOf(m) : -1; };
        const mine = ps.filter((p) => p.loose && !p.hold && (p.port ? nth(p) === 0 : nth(p) >= 0)).sort((x, y) => nth(x) - nth(y)); if (mine.length) old = mine[0].value ?? mine[0].common;
        if (mine.some((p) => (p.value ?? p.common) !== old) || ps.some((p) => p.hold && !p.shared && nth(p) >= 0)) left = { key: t.key, account: a.account, code: heldCode(row) };
      }
      const was = over ? '' : seen?.get(`${t.key}\n${a.account}`); const nowFp = was ? await storedFp(storeView({ match: 'host' }), row, a.account) : '';   // 지금 못 읽으면('') 저장을 시도해 까닭을 실패로 남긴다 — ‘그 사이 바뀜’ 으로 지나가지 않는다
      if (was && nowFp && nowFp !== was) { out.skipped += 1; why('changed-meanwhile'); continue; }   // 로그인을 확인하는 사이 사람이 다시 저장한 값은 덮지 않는다
      try { s = await _sync(row, a.account, v, { match: 'host', ...(over ? { over, ...(hold?.size ? { hold } : {}) } : {}), ...(split ? { split: true } : {}), ...(old != null ? { was: old } : {}) }); }
      catch { out.failed += 1; why('internal'); miss(row, a.account, 'internal', at); continue; }
      out.updated += s.updated.length;
      for (const k of s.skipped) { out.skipped += 1; why(k.code); }
      for (const f of s.failed) { out.failed += 1; why(f.code); }
      for (const x of ats) if ((s.updated.length && !s.failed.length) || x !== at) out.was.push({ key: t.key, account: a.account, at: x });   // 못 적었으면 첫 지문은 아래 miss 가 싣는다
      if (s.failed.length) miss(row, a.account, s.failed[0].code, at); else if (left || (over && s.skipped.some((k) => k.code === 'changed-meanwhile'))) out.unsaved.push(left || { key: t.key, account: a.account, code: 'differs' }); if (!s.failed.length && s.updated.includes('gpu-guest') && (!left || isHeldCode(left.code))) queuedVms.push({ row, account: a.account, v, at });
    }
  }
  // v3.116(B1): 이 묶음이 넣은 VM 전용 항목을 **한 번에** 쓴다(엣지 로컬 설정 — 예전에는 VM 마다 파일 전체를 다시 썼다). 끝내 못 쓴 것은 갱신이 아니라 실패로 회신한다.
  flushGuestCopiesFinal();
  const lost = takeCopyFailed(''); const n = Math.min(out.updated, lost.local + lost.edge);
  if (n > 0) { out.updated -= n; out.failed += n; out.reasons['write-failed'] = (out.reasons['write-failed'] || 0) + n; }
  if (n > 0) { const after = storeView({ match: 'host' }); for (const q of queuedVms) if (!(await after(q.row, q.account)).some((p) => p.value === q.v)) miss(q.row, q.account, 'write-failed', q.at); }   // 어느 VM 을 못 적었는가
  return out;
}
/** 엣지가 이 묶음에서 바꾸고 확인한 값이 이 엣지의 공통 비밀번호와 같은 서버 — 앞선 거부 기록을 지운다(저장을 마친 뒤 부른다 — 줄이 새로 생겼을 수 있다). first = 변경의 뒤늦은 검증이라고 중앙이 알렸다(그 밖의 검증은 재검증이거나 알 수 없다 — 지우지 않는다). */
export async function rejoinEdge({ mode, first = false, targets, results, secrets }) {
  if (mode !== 'change' && !(mode === 'verify' && first === true)) return;
  const byKey = new Map((Array.isArray(targets) ? targets : []).filter((t) => t && typeof t.key === 'string').map((t) => [t.key, t]));
  for (const r of Array.isArray(results) ? results : []) { const t = r ? byKey.get(r.key) : null; const sec = t ? secrets?.[t.key] : null;
    for (const a of t && Array.isArray(r.accounts) ? r.accounts : []) if (a?.state === 'changed' && a.loginNo > 0) await rejoinShared(t, a.account, () => (mode === 'change' ? sec?.plan?.[a.account] : (Array.isArray(sec?.verify) ? sec.verify : []).find((x) => x?.account === a.account)?.value) || '', { match: 'host', loginNo: a.loginNo }); }
}
const heldCode = (row) => (row.channel === 'idrac' ? 'same-bmc-unsure' : 'same-host-unsure');
/** 이 프로세스의 메모리 안에서만 견주는 지문 — 엣지에 원장 DB(지문 열쇠)를 만들지 않는다. */
const MEM_KEY = crypto.randomBytes(32); const memFp = async (v) => crypto.createHmac('sha256', MEM_KEY).update(String(v)).digest('base64url');
/** 이 대상 · 계정의 저장 값 지문(자리가 여럿이면 모아서) — 저장할 것이 없거나 하나라도 못 읽으면 ''. */
const storedFp = async (view, row, account) => { const ps = (await view(row, account)).filter((p) => p.state !== 'moved' && !p.loose); return ps.some((p) => p.state !== 'value') ? '' : (await Promise.all(ps.map((p) => memFp(p.value)))).join(','); };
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
 * @returns {Promise<{ran:boolean, why?:string, accounts:{updated:number, stale:number, failed:number}, scanRanges:{updated:number, stale:number, failed:number}, errors:string[]}>}
 */
export async function syncSharedForOp(opId, { by = '', _deps = null } = {}) {
  const tally = () => ({ updated: 0, stale: 0, failed: 0 });
  let noted = '';
  const out = { ran: false, accounts: tally(), scanRanges: tally(), guestShared: tally(), guestScans: tally(), idracAccounts: tally(), errors: [] };
  try {
    const { opRow, pwDb } = await import('./db.js');
    const op = await opRow(opId);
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
    await sharedPass(out, { db: await pwDb(), kind: op.kind, campaign: String(op.campaign ?? ''), single: op.cfg?.method === 'single', ownOp: op.id, by, _deps });
  } catch (e) {
    out.errors.push(String(e?.code || 'internal').slice(0, 40));
  } finally { if (noted) noteRunEnd(noted); }
  return out;
}

/**
 * 공통 값 판정 · 갱신의 본체 — 회차를 닫을 때(`syncSharedForOp` · `ownOp` = 닫는 회차)와 작전 단위 다시 판정(`rejudgeShared` · `ownOp` = null)이 **같은 코드**를 돈다.
 * 다른 점은 하나: `ownOp` 가 있으면 그 회차가 직접 검증한 서버가 하나는 있는 공통 값만 보고, 없으면(사람이 고른 다시 판정) 이 작전이 검증한 서버가 하나라도 있는 공통 값을 본다.
 * 갱신 조건(쓰는 서버 **전부**가 이 작전에서 검증됐고 원장의 현재 값이 한 값 · 단일 비밀번호 방식)은 같다. 던질 수 있다(부르는 쪽이 요약의 errors 로 받는다).
 */
async function sharedPass(out, { db, kind, campaign, single, ownOp = null, by = '', _deps = null, canWrite = null }) {
  // 다시 판정(ownOp 없음 — v3.118 2차 S5)의 두 가지 좁힘:
  //  · **로그인 확인 없이 쓰는 저장처**(게스트 공용 · 게스트 조사 작업 · iDRAC 스캔 대역 · iDRAC 공통 계정)에는 쓰지 않는다 — 회차를 닫을 때의 갱신은 방금 끝난 검증이 근거지만,
  //    다시 판정은 언제든(몇 주 뒤에도) 불리고 그 저장처들은 새 값으로 들어가 보지 않고 쓴다. 원장 값이 그 사이 서버 값이 아니게 됐어도 걸러 줄 것이 없다. 건너뜀으로 세고
  //    `unchecked-store` 를 남긴다(사람이 그 저장처를 직접 고친다). OS 공통 계정은 쓰기 전에 서버 한 대로 새 값 로그인을 보는 길(saveAccountChecked)이라 그대로 쓴다.
  //  · 쓰기 직전에 `canWrite()` 를 다시 본다(판정이 양보하는 사이 그 작전의 회차가 열리거나 돌기 시작했으면 쓰지 않는다 — `running`).
  const blindOk = !!ownOp;
  const skipBlind = (k) => { out[k].stale += 1; out.errors.push('unchecked-store'); };   // 건마다 남긴다(합계의 reasons 가 그 수다)
  const writable = () => { if (!canWrite || canWrite()) return true; if (!out.errors.includes('running')) out.errors.push('running'); return false; };
  {
    const op = { id: ownOp, kind, campaign };
    // v3.118(사용자 결정 '작전 단위로' — 재현: 같은 작전을 법인별 회차 둘로 나누면 어느 회차도 '전부' 를 채우지 못해 공통 값이 영영 낡은 채였다):
    //   **같은 작전 이름(campaign)의 어느 회차에서든** 검증됐고 지금도 원장의 현재 값인 (서버, 계정). 원장 행의 campaign 은 그 현재 값을 검증한 회차의 작전 이름이다
    //   (`commitVerified` 가 적고, 포탈이 검증하지 않은 값이 현재 값 자리에 오면 `markCheck` 가 비운다) — 닫힌 회차 · 이력이 정리된 회차의 것도 원장에 남아 있다.
    //   예정 값이 걸려 있거나(다른 회차가 바꾸는 중 · 결과 모름) 거부 표지가 있는 계정은 들어오지 않는다. 대상 수만큼 SQL 을 돌리지 않는다(한 문장 · mine = 이 회차가 직접 검증했다).
    //   · 종류(OS · iDRAC)는 아래 분기가 보는 대상 key 의 접두(bm: · vm: · idrac:)로 갈린다 — 같은 작전 이름의 OS 회차와 iDRAC 회차는 서로의 서버를 세지 않는다.
    //   · **닫는 회차가 그 공통 값을 쓰는 서버를 하나도 직접 검증하지 않았으면 보지 않는다**(`own` — 'none'): 이 회차와 무관한 공통 값을 닫을 때마다 다시 쓰지 않고
    //     (실패한 저장의 자동 재시도가 되지 않게), 같은 이름을 다시 쓴 옛 작전의 서버만으로는 갱신이 일어나지 않는다.
    //   · 같은 이름의 **옛 작전**은 원장에서 구별되지 않는다(작전은 이름뿐이다 — 다음 회차가 끝난 서버를 건너뛰는 `campaignDoneKeys` 와 같은 기준). 섞여도 갱신은
    //     '쓰는 서버 전부의 **원장 현재 값**(거부 표지 없음)이 한 값' 일 때뿐이라, 옛 값이 다르면 낡음으로 남는다(틀린 값을 쓰지 않는다 — 안전 방향).
    const verified = new Map();   // key → Map<계정 소문자, 원장의 계정 이름> — 이 작전 전체
    const own = new Set();        // `${key}\n${계정 소문자}` — 그중 이 회차가 직접 검증한 것
    const ownKeys = new Set();
    const DONE_SQL = "FROM ledger l WHERE l.campaign = ? AND l.phase = 'verified' AND l.plan IS NULL AND l.cur IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ledger_stale st WHERE st.key = l.key AND st.account = l.account)";
    // 작전 단위 다시 판정(ownOp 없음)은 '직접 검증한 회차' 조건이 없다 — 전부 mine. 어느 쪽이든 한 문장이다.
    const doneRows = db.all(`SELECT l.key AS key, l.account AS account, ${ownOp ? "EXISTS (SELECT 1 FROM ledger_hist h WHERE h.op_id = ? AND h.key = l.key AND h.account = l.account AND h.event = 'verified')" : '1'} AS mine ${DONE_SQL}`,
      ...(ownOp ? [op.id] : []), String(op.campaign ?? ''));
    for (const r of doneRows) {
      if (!verified.has(r.key)) verified.set(r.key, new Map());
      verified.get(r.key).set(lc(r.account), r.account);
      if (r.mine) { own.add(`${r.key}\n${lc(r.account)}`); ownKeys.add(r.key); }
    }
    if (!own.size) return;
    const memo = new Map();
    const pause = createYielder();
    const valueOf = async (key, acct) => {   // 값은 이 함수 안에서만 — 밖으로는 지문과(갱신할 때) 값 하나만 나간다
      const name = verified.get(key)?.get(lc(acct));
      if (!name) return null;
      const id = `${key}\n${name}`;
      if (!memo.has(id)) { const c = await L.currentValue(key, name); memo.set(id, c.ok ? { fp: await L.fingerprint(c.value), value: c.value } : null); }
      return memo.get(id);
    };
    const judge = async (keys, acct) => {
      // v3.95: 쓰는 대상이 수천(VM)일 수 있다 — 전부 검증된 것이 아니면 값을 다 풀지 않는다(하나라도 읽히면 낡음 · 판정은 sharedVerdict 와 같다)
      const a = lc(acct);
      if (!keys.some((k) => own.has(`${k}\n${a}`))) return { verdict: 'none', value: null };   // v3.118: 이 회차가 직접 검증한 서버가 하나는 있어야 본다
      const mine = keys.filter((k) => verified.get(k)?.has(a));
      if (!single || mine.length < keys.length) {
        for (const k of mine) if (await valueOf(k, acct)) return { verdict: 'stale', value: null };
        return { verdict: 'none', value: null };
      }
      const got = new Map();
      for (const k of keys) { got.set(k, verified.has(k) ? await valueOf(k, acct) : null); await pause(); }   // 반증 C7(실측 8,000대 207ms 동안 타이머가 한 번도 못 돌았다): 시간 기준 양보
      const verdict = sharedVerdict(keys, (k) => got.get(k)?.fp || null, { single });
      return { verdict, value: verdict === 'update' ? got.get(keys[0]).value : null };
    };

    if (op.kind === 'os') {
      const D = _deps || {};
      const [B, KS, REFS] = await Promise.all([D.bmstor || import('../bmstor/registry.js'), D.keyStore || import('../bmusage/onboard/keyStore.js'), D.refs || import('../bmusage/onboard/refs.js')]);
      if (B.registryLoadError?.() || KS.keyStoreLoadError?.()) out.errors.push('registry-unreadable');
      else {
        const users = new Map();   // 공통 계정 id → 그 계정으로 접속하는 서버(중앙 등록부 · 엣지 위임 서버는 중앙 공통 계정을 쓰지 않는다)
        let unsure = '';           // 어느 계정으로 붙는지 모르는 서버가 있다(키볼트 저장소 · 법인 목록 · 상태 파일을 못 읽음) — 그 서버가 쓸 수 있는 계정은 ‘쓰는 서버 전부 확인’ 을 말할 수 없다: 'kv' 구분 전체 계정만(묶음에 지정이 없는 서버) · 'all' 묶음 공통 계정도(사용자 구분 · 상태 파일)
        for (const s of B.listBmServersRaw()) {
          if (String(s.agent || '').trim()) continue;
          // 키볼트: 전용 계정을 일부 기능에만 쓰는 서버는 물려받은 쪽의 계정도 쓰는 것이다(그 서버를 빼고 세면 확인하지 않은 값이 그 계정에 저장된다)
          const sides = REFS.accountSides(s); for (const x of sides) if (x.unread) unsure = x.ef.unreadable || String(s.kind || '').trim() ? 'all' : unsure || 'kv';
          for (const id of new Set(sides.map((x) => x.ef).filter((ea) => ea.accountId && (ea.source === 'own' || isInherited(ea.source))).map((ea) => ea.accountId))) {
            if (REFS.splitOfAccount?.(s, id)) continue;   // 이 서버만의 비밀번호로 붙는 서버는 공통 비밀번호를 쓰지 않는다 — 세면 그 계정은 다시 갱신될 길이 없다
            if (!users.has(id)) users.set(id, []);
            users.get(id).push(s);
          }
        }
        // 말없이 넘어가던 판은 공통 계정이 옛 값으로 남고, 파일이 돌아온 뒤 첫 수집이 거부돼 그 계정 전체가 멈췄다(재현). 모르는 것과 무관한 계정은 그대로 갱신한다 — 남겨 두면 같은 일이 난다
        if (unsure) { out.errors.push('registry-unreadable'); for (const id of [...users.keys()]) if (unsure === 'all' || KS.isKvAccId?.(id)) users.delete(id); }
        for (const [accId, list] of users) {
          const acc = KS.accountById(accId);
          if (!acc || acc.kind !== 'os' || !acc.password || acc.logon === 'ad') continue;   // 비밀번호가 없는(키) 계정 · 디렉터리 계정은 대상이 아니다
          const { verdict, value } = await judge(list.map((s) => `bm:${s.id}`), acc.username);
          if (verdict === 'none') continue;
          if (verdict === 'stale') { out.accounts.stale += 1; continue; }
          // 쓰기는 서버 접속 화면과 같은 길 — 그 계정을 쓰는 서버 한 대(계정과 OS 가 같은 서버)로 새 값 로그인을 먼저 본다(실패하면 저장하지 않는다)
          // v3.116: 판정이 양보하는 사이 그 계정이 바뀌었으면(이름 · 값 · 종류) 쓰지 않는다 — 새 값이 바뀐 계정에 적히지 않게(게스트 공용 계정의 S-2 와 같은 규칙)
          const now = KS.accountById(accId);
          if (!now || now.kind !== acc.kind || now.username !== acc.username || now.password !== acc.password || now.logon !== acc.logon) { out.accounts.stale += 1; continue; }
          if (!writable()) { out.accounts.stale += 1; continue; }
          const fam = KS.accountFamily(acc);
          const probe = list.find((s) => !(s.os === 'linux' || s.os === 'windows') || s.os === fam);
          let r;
          try { const save = D.saveAccountChecked || (KS.isKvAccId?.(acc.id) ? (await import('../keyvault/ops.js')).saveKindPassword : (await import('../sshaccess/service.js')).saveAccountChecked); r = await save({ input: { id: acc.id, password: value }, verifyServerId: probe?.id || '', by }); }
          catch { r = { ok: false }; }
          if (r?.ok) out.accounts.updated += 1; else { out.accounts.failed += 1; out.accounts.stale += 1; }
        }
      }
      await syncGuestShared({ D, out, judge, touched: await touchedVcenters(db, { opId: ownOp, campaign: op.campaign }, ownKeys), blindOk, skipBlind, writable });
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
          const keys = mine.map((s) => (lc(s.username) === lc(e.username) ? `idrac:${s.id}` : `idrac-other:${s.id}`));
          const { verdict, value } = await judge(keys, e.username);
          if (verdict === 'none') continue;
          if (verdict === 'stale') { out.scanRanges.stale += 1; continue; }
          if (!blindOk) { skipBlind('scanRanges'); continue; }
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
            const keys = mine.map((s) => (lc(s.username) === lc(acc.username) ? `idrac:${s.id}` : `idrac-other:${s.id}`));
            const { verdict, value } = await judge(keys, acc.username);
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

/** 다시 판정이 도는 작전(이름) — 같은 작전을 두 번 겹쳐 돌리지 않는다(메모리). */
const _rejudging = new Set();
/** 다시 판정을 거절하는 사유 코드(고정 문구 — 값 · 계정 이름 없음). */
export const REJUDGE_CODES = Object.freeze({
  'bad-campaign': '작전 이름이 없습니다',
  'not-found': '그 이름의 작전(회차)이 없습니다',
  'op-open': '이 작전에 닫히지 않은 회차가 있습니다 — 회차를 전부 닫거나 취소한 뒤에 다시 판정하세요',
  running: '이 작전의 회차가 돌고 있습니다(검증 · 재검증 · 닫기 뒤 갱신) — 끝난 뒤에 다시 판정하세요',
  busy: '이 작전의 다시 판정이 이미 돌고 있습니다',
  disabled: '이 작전에서 공통 계정을 저장하는 종류(OS · iDRAC)의 회차는 전부 저장 계정 자동 갱신을 꺼 두었습니다',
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
 *   accounts:{updated:number, stale:number, failed:number}, scanRanges:object, guestShared:object, guestScans:object, idracAccounts:object, errors:string[]}>}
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
  if (_rejudging.has(name)) return done(false, 'busy');
  _rejudging.add(name);
  let noted = '';
  try {
    const { pwDb } = await import('./db.js');
    const db = await pwDb();
    const ops = db.all('SELECT id, status, kind, cfg FROM ops WHERE campaign = ?', name);
    if (!ops.length) return done(false, 'not-found');
    if (ops.some((o) => o.status !== 'done' && o.status !== 'cancelled')) return done(false, 'op-open');
    // 닫힌 회차도 검증 · 재검증 · 닫기 뒤 갱신은 돈다(상태는 '닫음' 그대로) — 도는 중이면 원장이 움직인다. 업그레이드 대기 목록(inflight)이 그 사실을 안다.
    const live = new Set(runningPwrotateWork().map((w) => w.key));
    if (ops.some((o) => live.has(`pwrotate:run:${o.id}`) || live.has(`pwrotate:run:shared:${o.id}`))) return done(false, 'running');
    const byKind = new Map(); let storeKind = false;
    for (const o of ops) {
      if (o.kind !== 'os' && o.kind !== 'idrac') continue;                                   // 공통 값이 있는 종류만(ESXi 는 저장하는 곳이 없다)
      storeKind = true;
      let cfg = null; try { cfg = JSON.parse(o.cfg); } catch { cfg = null; }
      if (!cfg || typeof cfg !== 'object' || cfg.settings?.credSync === false) continue;   // 갱신을 꺼 둔 회차 · 설정을 못 읽은 회차는 근거로 삼지 않는다
      const k = byKind.get(o.kind) || { single: true, ids: [] };
      if (cfg.method !== 'single') k.single = false;
      k.ids.push(o.id); byKind.set(o.kind, k);
    }
    // 저장처가 있는 종류의 회차가 하나도 없는 작전(ESXi 뿐)은 '꺼 둠' 이 아니다 — 사실대로 말한다(v3.118 2차 R4)
    if (!byKind.size) return done(false, storeKind ? 'disabled' : 'no-store');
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
    for (const [kind, k] of byKind) await sharedPass(out, { db, kind, campaign: name, single: k.single, ownOp: null, by, _deps, canWrite });
    return done(true);
  } catch (e) {
    out.errors.push(String(e?.code || 'internal').slice(0, 40));
    return done(false, 'internal');
  } finally { if (noted) noteRunEnd(noted); _rejudging.delete(name); }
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
 *  · 갱신한 뒤, 공용과 이름 · 값이 같아진 VM 전용 항목은 지운다(뒤에 공용 값을 고치면 그 VM 에도 닿게 — 비밀번호 없는 계정 표지가 있는 항목은 그대로).
 *  · 엣지 위임 vCenter 의 실제 값은 엣지에 있고 원본은 중앙의 배포 사본이다 — 사본을 고치면 엣지가 끌어간다(엣지 로컬만 고치면 다음 배포가 되돌린다).
 */
async function syncGuestShared({ D, out, judge, touched, blindOk = true, skipBlind = () => {}, writable = () => true }) {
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
    else for (const a of AG.listAssignedGpuGuestAgents()) { const s = AG.getAssignedGpuGuest(a.agent); if (s) stores.push({ s, reload: () => AG.getAssignedGpuGuest(a.agent), save: (p) => AG.setAssignedGpuGuest(a.agent, p) }); }
    for (const st of stores) {
      for (const [vcId, vc] of Object.entries(st.s?.vcenters || {})) {
        if (!vc || typeof vc !== 'object') continue;
        const all = await vmsOf(vcId);
        for (const slot of [{ user: 'username', pw: 'password', win: false }, { user: 'winUsername', pw: 'winPassword', win: true }]) {
          const name = String(vc[slot.user] || '');
          if (!name || !vc[slot.pw]) continue;
          // Windows 공용 계정이 없으면 Windows VM 은 공용 계정을 쓰지 않는다(acctGate guestCredsOf) — Linux 공용의 쓰는 대상은 언제나 Windows 가 아닌 VM 이다
          const users = all.filter((v) => guestIsWindows(v) === slot.win).filter((v) => { const per = (vc.vms || {})[v.id]; return !per?.username || lc(per.username) === lc(name); });
          if (!countable(vcId, users, all)) continue;
          const { verdict, value } = await judge(users.map((v) => `vm:${v.id}`), name);
          if (verdict === 'none') continue;
          if (verdict === 'stale') { out.guestShared.stale += 1; continue; }
          if (!blindOk) { skipBlind('guestShared'); continue; }
          if (!writable()) { out.guestShared.stale += 1; continue; }
          // 반증 2회차 S-2: 판정이 양보하는 사이 그 칸이 바뀌었으면(계정 이름 · 값) 쓰지 않는다 — 패치는 이름을 보내지 않아 새 값이 바뀐 계정에 적힌다
          let cur = null; try { cur = (st.reload ? st.reload() : st.s)?.vcenters?.[vcId] || null; } catch { cur = null; }
          if (!cur || cur[slot.user] !== vc[slot.user] || cur[slot.pw] !== vc[slot.pw]) { out.guestShared.stale += 1; continue; }
          const drop = {};
          // 반증 C2: 이 순간 쓰는 VM 은 전부 이 값으로 검증됐다 — 공용과 이름이 같은 VM 전용 항목은 **값과 무관하게** 지운다(옛 값이 남은 항목이 공용 값을 가리지 않게).
          //   지울 목록은 방금 다시 읽은 것에서 만든다(이름 대조는 이 모듈의 다른 곳과 같이 대소문자 무시).
          for (const v of users) { const per = (cur.vms || {})[v.id]; if (per?.username && !per.passwordless && lc(per.username) === lc(name)) drop[v.id] = null; }
          let ok = false;
          try { st.save({ vcenters: { [vcId]: { [slot.pw]: value, ...(Object.keys(drop).length ? { vms: drop } : {}) } } }); ok = true; } catch { ok = false; }
          if (ok) out.guestShared.updated += 1; else { out.guestShared.failed += 1; out.guestShared.stale += 1; }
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
        const { verdict, value } = await judge(users.map((v) => `vm:${v.id}`), j.guestUser);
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

/** 이 회차가 VM 을 검증한 vCenter — 대상 행의 vcenterId 로 센다(반증 2회차 N2-b: vCenter id 에 콜론이 있을 수 있어 키 접두로 가르면 'vc' 와 'vc:x' 가 섞인다). 한 문장. */
async function touchedVcenters(db, { opId = null, campaign = '' }, ownKeys) {
  const set = new Set();
  // 작전 단위 다시 판정(opId 없음)은 그 작전의 회차 전체의 VM 행을 한 문장으로 읽는다
  const rows = opId
    ? db.all("SELECT key, corp FROM op_targets WHERE op_id = ? AND key LIKE 'vm:%'", opId)
    : db.all("SELECT t.key AS key, t.corp AS corp FROM op_targets t JOIN ops o ON o.id = t.op_id WHERE o.campaign = ? AND t.key LIKE 'vm:%'", String(campaign ?? ''));
  for (const r of rows) if (r.corp && ownKeys.has(r.key)) set.add(String(r.corp));   // VM 행의 corp = vcenterId
  return (vcId) => set.has(String(vcId));
}

const OTHER_ERR_TEXT = '등록부 · 인벤토리를 읽지 못해 일부를 확인하지 못함';
/** 요약 → 감사 · 응답용 한 줄(값 없음). 건드린 것이 없으면 ''. */
export function sharedSyncNote(r) {
  if (!r?.ran) return '';
  const a = r.accounts; const s = r.scanRanges; const parts = [];
  // 낱말은 화면과 같이 '갱신 · 건너뜀 · 실패'(v3.118 2차 R6). 건너뜀 = 낡은 채로 둔 수에서 **쓰기 실패를 뺀 수**(실패는 실패로만 센다 — 같은 건을 두 이름으로 보이지 않는다).
  const line = (label, x) => `${label} — 갱신 ${x.updated} · 건너뜀 ${Math.max(0, x.stale - x.failed)}${x.failed ? ` · 실패 ${x.failed}` : ''}`;
  if (a.updated || a.stale || a.failed) parts.push(line('공통 계정', a));
  if (s.updated || s.stale || s.failed) parts.push(line('iDRAC 스캔 대역 계정', s));
  for (const [k, label] of [['guestShared', '게스트 공용 계정'], ['guestScans', '게스트 조사 작업 계정'], ['idracAccounts', 'iDRAC 공통 계정']]) {
    const x = r[k];
    if (x && (x.updated || x.stale || x.failed)) parts.push(line(label, x));
  }
  // v3.116(B5): 오류 종류마다 따로 적는다 — 예전에는 종류가 둘 이상이면 전부 '등록부 · 인벤토리를 읽지 못해 …' 한 줄이 되어 쓰기 실패가 가려졌다
  const kinds = new Set(r.errors);
  if (kinds.delete('inventory-unavailable')) parts.push('vCenter 인벤토리가 없거나 오래돼 게스트 계정 일부를 확인하지 못함');
  if (kinds.delete('edge-copy-failed')) parts.push('엣지 배포 사본의 게스트 계정 항목 일부를 쓰지 못함');
  if (kinds.delete('guest-copy-failed')) parts.push('게스트 설정의 VM 전용 항목 일부를 쓰지 못함');
  if (kinds.delete('unchecked-store')) parts.push('로그인 확인 없이 쓰는 저장처(게스트 공용 · 조사 작업 · iDRAC 스캔 대역 · iDRAC 공통 계정)는 다시 판정에서 갱신하지 않음 — 회차를 닫을 때만 갱신합니다(직접 고치세요)');
  if (kinds.delete('running')) parts.push('이 작전의 회차가 다시 열리거나 돌기 시작해 일부를 쓰지 않음');
  if (kinds.size) parts.push(OTHER_ERR_TEXT);
  return parts.join(' · ');
}

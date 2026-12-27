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
 *  · **법인 엣지의 등록부**(v3.94): 위임 실행(edge:<agent>) 대상이 검증되면 엣지 워커가 `syncEdgeStored` 로 **자기 등록부의 같은 주소 항목**을 갱신한다 — 판정은 중앙과
 *    같은 함수(`ownEntryCode`). 새 값은 엣지가 그 묶음에서 이미 메모리에 가진 것만 쓴다(따로 내려보내지 않는다). 요약(수 · 사유 코드)만 중앙으로 간다.
 *  · 정직한 한계: 포탈 **밖**에서 그 계정을 쓰는 곳(백업 · 모니터링 · 스크립트)은 찾지 못한다.
 */
import { CREDSYNC_REASONS } from './sanitize.js';
import { noteRunStart, noteRunEnd, runningPwrotateWork } from './inflight.js';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { config } from '../config.js';
import { createYielder } from '../util/timeSlice.js';
import { registerExitFlush } from '../util/exitFlush.js';
import { idracTagNow } from '../idrac/deviceTag.js';
import { hostKey, endpointOf, sameEndpoint, endpointChange } from './endpoint.js';
import { SHARED_TEXT, bmSharedReason, ownEntryCode } from './ownEntry.js';
import { nowIndex, nowhere } from './nowAt.js';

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
  const cur = p.kind === LOCAL ? p.mod.loadGpuGuestSettings() : p.mod.getAssignedGpuGuest(p.agent);
  const le = p.kind === LOCAL ? p.mod.gpuGuestSettingsLoadError?.() : p.mod.gpuGuestConfigLoadError?.();   // 로컬은 방금 읽은 결과의 상태다(읽은 뒤에 묻는다)
  if (le) throw Object.assign(new Error('unreadable'), { code: 'settings-unreadable' });   // 못 읽은 설정을 '그 vCenter 가 없다' 로 읽고 버리지 않는다
  const vcenters = {}; let n = 0;
  for (const [vcId, vms] of Object.entries(p.vcenters)) {
    if (!cur?.vcenters?.[vcId]) continue;   // 모으는 사이 그 vCenter 가 빠졌으면 적지 않는다(빈 vCenter 항목을 만들지 않는다)
    const out = {};
    for (const [vmId, it] of Object.entries(vms)) {
      const c = p.resolve(cur, vcId, vmId, it.isWin);
      if (!c || (it.isWin && c.source === 'vc') || lc(c.username) !== lc(it.account)) continue;   // 넣을 때와 같은 판정을 방금 읽은 설정으로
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

/* 이 포탈의 게스트 설정을 넣을 때마다 다시 읽지 않는다(B1 — 읽기도 파일 전체 복호다). 파일이 바뀌면(원자적 쓰기 = 새 inode · 시각 · 크기) 다시 읽고,
 * 비울 때 · 잠깐 뒤에 잊는다(평문 계정을 오래 들고 있지 않는다). 파일 이름은 gpu/settings.js 의 것 — 상태만 본다(읽기 · 쓰기는 그 모듈의 함수로만). */
let localMemo = null; let memoTimer = null;
const GUEST_FILE = () => path.join(config.configDir, 'gpu-guest.json');
function localGuestSettings(G) {
  let key;
  try { const st = fs.statSync(GUEST_FILE()); key = `${st.ino}:${st.mtimeMs}:${st.size}`; } catch (e) { key = e?.code === 'ENOENT' ? 'none' : null; }
  if (key == null) { localMemo = null; return G.loadGpuGuestSettings(); }   // 상태를 못 읽으면 기억하지 않는다
  if (!localMemo || localMemo.key !== key) {
    localMemo = { key, settings: G.loadGpuGuestSettings() };
    if (memoTimer) clearTimeout(memoTimer);
    memoTimer = setTimeout(() => { memoTimer = null; if (!flushTimer) localMemo = null; }, FLUSH_MS); memoTimer.unref?.();
  }
  return localMemo.settings;
}

export { SHARED_TEXT, bmSharedCode, bmSharedReason, ownEntryCode } from './ownEntry.js';   // 판정은 ownEntry.js 하나(73회차 — unsaved.js 가 같이 쓴다)
export { hostKey };   // 판정은 endpoint.js 하나(72회차)

/** 이 서버 · 계정을 포탈 어디가 저장해 쓰는가(값 없음). @returns {Promise<Array<{where:string, source:string}>>} */
export async function storedUses(row, account) {
  const out = [];
  try {
    if (row.key.startsWith('vm:')) {
      const { loadGpuGuestSettings, resolveVmCreds } = await import('../gpu/settings.js');
      const c = resolveVmCreds(loadGpuGuestSettings(), row.vcenterId, row.key.slice(3), row.family === 'windows');
      if (c && !(row.family === 'windows' && c.source === 'vc') && lc(c.username) === lc(account)) out.push({ where: 'gpu-guest', source: c.source });   // v3.95: Windows VM 의 Linux 공용 계정은 쓰이지 않는 조합
    } else if (row.key.startsWith('bm:')) {
      const { listBmServersRaw, inheritActive } = await import('../bmstor/registry.js');
      const sv = listBmServersRaw().find((x) => `bm:${x.id}` === row.key);
      if (sv && lc(sv.username || 'root') === lc(account)) out.push({ where: 'bmstor', source: bmSharedReason(sv, inheritActive) ? 'shared' : 'server' });
    } else if (row.key.startsWith('idrac:')) {
      const { loadRegistry } = await import('../idrac/registry.js');
      const sv = loadRegistry().find((x) => `idrac:${x.id}` === row.key);
      if (sv && lc(sv.username) === lc(account)) out.push({ where: 'idrac', source: 'server' });
    }
  } catch { /* 못 읽으면 '쓰는 곳 없음' 이 아니라 빈 목록 — 화면이 '확인 못 함' 을 따로 말하지 않는 대신 갱신 단계가 사유를 남긴다 */ }
  return out;
}

/** 목록에서 이 대상의 항목 찾기 — 중앙은 등록부 id(key), 엣지는 **주소**(등록부가 달라 id 가 다르다 · 같은 주소가 여럿이면 고르지 않는다). */
/** 주소 문자열에 실린 포트(iDRAC 등록부는 포트 칸이 없어 host 에 싣는다) — 없으면 https 기본 443. 못 읽으면 0. */
function hostPort(v) {
  let h = String(v ?? '').trim().toLowerCase().slice(0, 300);
  if (h.startsWith('https://')) h = h.slice(8); else if (h.startsWith('http://')) h = h.slice(7);
  const sl = h.indexOf('/'); if (sl >= 0) h = h.slice(0, sl);
  const c = h.lastIndexOf(':');
  if (c < 0 || c !== h.indexOf(':')) return 443;   // 포트 없음(또는 IPv6 꼴 — 포트를 가르지 않는다)
  const n = Number(h.slice(c + 1));
  return Number.isInteger(n) && n > 0 && n < 65536 ? n : 0;
}

function pick(list, row, prefix, match) {
  if (match !== 'host') return { sv: list.find((x) => `${prefix}:${x.id}` === row.key) || null };
  const want = hostKey(row.host);
  if (!want) return { sv: null };
  // 재확인 A: iDRAC 은 host 문자열의 포트까지(NAT 로 포트만 다른 iDRAC) · WinRM 대상은 등록부의 Windows 항목만(같은 주소의 Linux 항목 — SSH 포트 포워딩 — 을 덮지 않는다).
  if (prefix === 'idrac') {
    const p = hostPort(row.host); if (!p) return { sv: null };
    const hit = list.filter((x) => hostKey(x.host) === want && hostPort(x.host) === p);
    return hit.length > 1 ? { sv: null, code: 'ambiguous' } : { sv: hit[0] || null };
  }
  if (row.channel === 'winrm') list = list.filter((x) => String(x?.os || '').toLowerCase() === 'windows');
  // SSH 통로는 **포트까지** 대조한다(반증 v3.94-4 — 재현: 같은 주소에 포트만 다른 서버(NAT · 포트 포워딩)의 저장 값을 덮었다).
  // 포트를 모르는 SSH 대상은 고르지 않는다. WinRM 은 등록부의 port 가 SSH 포트라 견주지 않는다(주소만).
  const ssh = row.channel === 'ssh';
  const wantPort = Number(row.port);
  if (ssh && !(Number.isInteger(wantPort) && wantPort > 0)) return { sv: null };
  const hit = list.filter((x) => hostKey(x.host) === want && (!ssh || (Number(x.port) || 22) === wantPort));
  return hit.length > 1 ? { sv: null, code: 'ambiguous' } : { sv: hit[0] || null };
}

/**
 * 이 항목이 지금 가리키는 곳이 회차가 **실제로 접속한 곳**(대상 기록의 주소 · 포트)과 다른가(71회차 R71S-1 — 재현: 회차가 도는 사이 주소만 바꾼 항목에 앞 장비의 새 비밀번호가
 *   저장되고 다음 수집이 새 주소로 보냈다). 무엇이 '다른 곳' 인지는 각 등록부가 저장 비밀번호를 버리는 규칙과 같다 — iDRAC 은 스킴 · 주소 · 포트(idrac/hostForm.js) ·
 *   서버 등록부는 주소 · SSH 포트(WinRM 대상의 포트는 등록부 값이 아니라 설정값이라 견주지 않는다). 접속한 주소를 모르면 다른 곳으로 본다(저장하지 않는 쪽).
 *   iDRAC 은 서비스 태그(tag — 장비가 스스로 답한 것 · idracTag)도 본다(73회차 R73S-1 — 재현: 회차 도중 다른 법인이 같은 주소 · 같은 id 로 등록한 장비의 저장 비밀번호를 덮었다).
 *   ⚠ 동기 — 이 판정과 저장 사이에 양보(await)를 넣지 않는다(그 사이 주소가 바뀌면 판정이 옛것이 된다).
 */
function endpointMoved(prefix, row, sv, tag = '') {
  const key = `${prefix}:`;
  return !sameEndpoint(endpointOf(key, row.channel, row), endpointOf(key, row.channel, { host: sv.host, port: sv.port, uuid: tag }));   // 판정은 endpoint.js 하나(원장이 값을 보낼 때와 같은 규칙)
}
/**
 * iDRAC 등록이 지금 회차가 접속한 그 장비를 가리키는가. d = 지금 어느 장비인가(`idx.device`). 말이 갈릴 때(split · 77회차)는 회차가 아는 번호가 그 말들 가운데 있으면(또는 회차가 번호를 모르면) 주소로 본다 —
 *   회차는 방금 그 주소의 장비에 로그인해 값을 확인했다. 그 말들에 없으면 다른 장비다.
 */
const idracMoved = (row, x, d) => { const was = endpointOf('idrac:', 'idrac', row).u; return endpointMoved('idrac', row, x, !d.split ? d.tag : was && !d.tags.includes(was) ? d.tags[0] : ''); };
/**
 * 같은 장비를 가리키는 **다른 등록들**(74회차 R74M-4 — 재현: 파일로 등록한 서버를 대역 스캔이 한 번 더 등록하면 id 가 달라 두 줄이 된다. 회차는 앞 등록 하나로 비밀번호를 바꾸고 뒤 등록은
 *   '같은 주소' 라 빼는데(`targets.js` duplicate-address), 뒤 등록에는 옛 비밀번호가 남아 수집이 그것으로 계속 로그인했다). 무엇이 같은 장비인지는 빼는 규칙과 같다: 통로 · 실행 위치 · 접속처.
 *   실행 위치의 규칙도 하나다(`targets.execAt` · 75회차 R75S-1 — 등록에서 지운 vCenter 의 iDRAC 을 목록은 이 포탈의 것으로 빼고 여기서는 '모름' 으로 봐, 둘째 등록에 옛 비밀번호가 말없이 남았다).
 *   지금 맡은 곳을 정할 수 없거나 모를 때는 같은 법인의 것 · 장비 번호까지 같은 것만 같은 자리다. 이 장비 번호는 **이 포탈이 읽었거나 등록된 것**만 친다(76회차 R76S-6 — 엣지가 올린 번호로 보면,
 *   같은 사설 주소를 쓰는 다른 법인의 등록에 새 비밀번호를 덮어쓰게 만들 수 있다).
 * 동기 — 답은 부르는 쪽이 양보 없이 바로 쓴다. list 는 읽기 전용 공유본(등록부 전체를 복사하지 않는다) — 항목을 고치지 않는다.
 * @param {(x:object)=>void} [onSplit] 그 등록이 어느 장비의 것인지 말이 갈린다(77회차) — 저장하지 않고 알린다(다른 장비의 등록에 이 장비의 비밀번호를 적지 않는다)
 */
function sameBoxEntries(prefix, row, first, list, idx, onSplit = () => {}) {
  const win = row.channel === 'winrm'; const winOf = (x) => lc(x.os) === 'windows';
  const near = list().filter((x) => x && x.id !== first.id && x.type !== 'ome' && (prefix !== 'bm' || winOf(x) === win) && !endpointMoved(prefix, row, x)); if (!near.length) return [];
  idx.again();
  const at = (x) => { try { const p = idx.exec({ key: `${prefix}:${x.id}` }); return nowhere(p) ? '' : p; } catch { return ''; } };
  const here = at(first); const corp = (x) => (prefix === 'bm' ? lc(x.agent) : String(x.vcenterId || '')); const own = (x) => (prefix === 'idrac' ? idracTagNow(x) : '');
  return near.filter((x) => {
    if (corp(x) !== corp(first) && !(here && at(x) === here) && !(own(x) && own(x) === own(first))) return false;
    const d = prefix === 'idrac' ? idx.device(x) : null;
    if (d?.split || (d?.tag && corp(x) !== corp(first) && own(x) && own(x) !== d.tag)) { onSplit(x); return false; }   // 다른 법인의 등록인데 태그까지 다르다 — 그 법인 망의 같은 사설 주소일 수 있다(같은 법인이면 옛 태그가 남은 것이다)
    return !endpointMoved(prefix, row, x, d ? d.tag : '');
  });
}
let vmSnap = { vms: null, uuid: new Map() };   // 스냅샷이 바뀌면 다시 만든다(대상 수만큼 목록을 돌지 않게)
/** 그 번호(moref)가 지금 **다른 VM** 을 가리키는가(vCenter 를 다시 지음 — instanceUuid 가 양쪽에 있고 다를 때만). 그 VM 의 전용 계정으로 앞 VM 의 비밀번호를 적지 않는다(73회차 S 의 추정 — 재현해 고침). */
async function otherVmNow(vmId, uuid) {
  const was = String(uuid || '').trim().toLowerCase(); if (!was) return false;
  const { vms } = (await import('../store.js')).store.get() || {};
  if (vmSnap.vms !== vms) vmSnap = { vms, uuid: new Map((vms || []).map((v) => [String(v?.id), String(v?.instanceUuid || '').trim().toLowerCase()])) };
  const now = vmSnap.uuid.get(vmId); return !!now && now !== was;
}
/** 엣지로 옮기는 중이라 등록부에서 빼 둔 항목(moveHold.js) — 그것도 포탈의 저장 계정이다(R71S-3: 새 값이 적히지 않아 되살리면 옛 비밀번호였다). */
const heldOf = (H, prefix, key) => H.heldEntries(prefix === 'bm' ? 'os' : 'idrac').find((x) => `${prefix}:${x.id}` === key) || null;

/** 같은 장비 · 같은 주소의 다른 등록에 저장하지 않은 말 한 줄 — 등록이 여럿이면 이름을 모은다(한 등록에 한 줄씩이면 메모가 길어져 상한에서 이름이 사라졌다 · 77회차). ‘ · ’ 를 넣지 않는다(메모의 칸을 가르는 글자). */
export function sameBoxText(code, names) {
  const who = `${names.slice(0, 3).map((n) => `‘${n}’`).join(', ')}${names.length > 3 ? ` 외 ${names.length - 3}개` : ''}`;
  return code === 'same-box-split' ? `같은 주소의 다른 등록(${who})은 서비스 태그가 엇갈려 저장하지 않았습니다 — 그 등록의 서비스 태그와 비밀번호를 확인하세요` : `같은 장비의 다른 등록(${who})에는 저장하지 못했습니다 — 그 등록의 비밀번호를 직접 고치세요`;
}

/**
 * 검증된 새 값을 포탈 저장 계정에 반영한다.
 * @param {{key:string, vcenterId?:string, family?:string, host?:string, port?:number, channel?:string}} row  중앙('key')도 host 가 있어야 저장한다 — 회차가 접속한 주소와 항목의 지금 주소를 견준다(endpointMoved)
 * @param {{match?:'key'|'host'}} [o] 'host' = 법인 엣지가 자기 등록부에서 주소로 찾는다(찾지 못함 · 계정 다름도 건너뜀 사유로 돌려준다)
 * @returns {Promise<{updated:string[], failed:Array<{where:string, reason:string, code:string}>, skipped:Array<{where:string, reason:string, code:string}>}>}
 */
export async function syncStored(row, account, newValue, { match = 'key', opId = '' } = {}) {
  const updated = []; const failed = []; const skipped = [];
  const byHost = match === 'host';
  const fail = (where, e, code = 'write-failed') => failed.push({ where, reason: String(e?.reason || e?.message || e || '').slice(0, 120), code });
  const skip = (where, code) => skipped.push({ where, reason: SHARED_TEXT[code] || CREDSYNC_REASONS[code] || code, code });
  // 같은 장비의 둘째 등록(sameBoxEntries)에 저장하지 못한 것 — '저장하지 못한 서버' 칸(unsaved.js)은 이 대상의 항목만 다시 보므로 거기 두면 곧바로 풀린 것이 된다. 메모로 남긴다
  const sameBox = (code, where, x) => { const name = String(x.name || x.host || x.id).replaceAll(' · ', ' ').slice(0, 60); skipped.push({ where, name, reason: sameBoxText(code, [name]), code }); };
  const sameBoxFail = (where, x) => sameBox('same-box-write-failed', where, x); const sameBoxSplit = (x) => sameBox('same-box-split', 'idrac', x);
  const key = String(row?.key || '');
  if (key.startsWith('vm:')) {
    const vmId = key.slice(3); const isWin = row.family === 'windows';
    if (!byHost && await otherVmNow(vmId, row.uuid)) { skip('gpu-guest', 'endpoint-moved'); return { updated, failed, skipped }; }
    const item = { account, value: newValue, isWin, opId: String(opId || '').slice(0, 64) };
    // v3.116(B1): 쓰기는 모아서 한다(위 '모아 쓰기') — 여기서는 판정하고 줄에 넣는다. 'gpu-guest' 는 '쓸 줄에 넣었다' 는 뜻이다(쓰기 실패는 닫기 요약 · 엣지 회신의 수로 간다).
    try {
      const G = await import('../gpu/settings.js');
      const c = G.resolveVmCreds(localGuestSettings(G), row.vcenterId, vmId, isWin);
      // v3.95: Windows VM 이 Linux 공용 계정(source 'vc')으로 풀린 것은 도구들이 쓰지 않는 조합이다(acctGate guestCredsOf) — 전용 항목을 만들면 그 계정이 그 VM 에 쓰이기 시작한다
      const unused = c && isWin && c.source === 'vc';
      if (c && !unused && lc(c.username) === lc(account)) { queueGuestVm(LOCAL, { kind: LOCAL, agent: '', mod: G, resolve: G.resolveVmCreds }, row.vcenterId, vmId, item); updated.push('gpu-guest'); }
      else if (byHost) skip('gpu-guest', c && !unused ? 'other-account' : 'not-found');
    } catch (e) { fail('gpu-guest', e); }
    // v3.95(반증 C1 — 재현): 엣지 위임 vCenter 의 게스트 계정 **원본은 중앙의 배포 사본**이다. 엣지 워커가 자기 로컬 설정에 만든 VM 전용 항목은 사본에 없어서,
    //   사본이 한 칸이라도 바뀌는 순간 엣지의 pull 병합이 지운다(검증된 VM 이 옛 공용 값으로 되돌아갔다). 중앙이 같은 항목을 사본에도 적는다(pull 이 보존한다).
    if (!byHost) {
      try {
        const [AG, { resolveVmCreds }] = await Promise.all([import('../central/agentGpuGuestConfig.js'), import('../gpu/settings.js')]);
        if (!AG.gpuGuestConfigLoadError()) {
          for (const a of AG.listAssignedGpuGuestAgents()) {
            const copy = AG.getAssignedGpuGuest(a.agent);
            if (!copy?.vcenters?.[row.vcenterId]) continue;
            const c = resolveVmCreds(copy, row.vcenterId, vmId, isWin);
            if (!c || (isWin && c.source === 'vc') || lc(c.username) !== lc(account)) continue;
            queueGuestVm(`edge:${lc(a.agent)}`, { kind: 'edge', agent: a.agent, mod: AG, resolve: resolveVmCreds }, row.vcenterId, vmId, item); updated.push('gpu-guest-edge');
          }
        }
      } catch (e) { fail('gpu-guest-edge', e); }
    }
  } else if (key.startsWith('bm:') || (byHost && key.startsWith('x:'))) {
    try {
      const { listBmServersShared, saveBmServer, inheritActive, registryLoadError } = await import('../bmstor/registry.js');
      if (registryLoadError()) {   // 등록부를 못 읽은 상태(손상 포함 — 74회차 R74S-2: 쓰기 거절만 보면 손상된 빈 목록이 통과했다) — '저장한 곳 없음' 이 아니라 실패로 남긴다
        fail('bmstor', { reason: '서버 등록부를 읽지 못해 갱신하지 않았습니다' }, 'registry-unreadable'); return { updated, failed, skipped }; }
      const HM = byHost ? null : await import('../bmusage/onboard/moveHold.js'); const idx = byHost ? null : await nowIndex(null);   // ⚠ 여기부터 저장까지 양보하지 않는다(endpointMoved)
      const found = pick(listBmServersShared(), row, 'bm', match);
      const H = found.sv ? null : HM;
      if (H?.holdLoadError()) { fail('bmstor', { reason: H.HOLD_UNREADABLE }, 'registry-unreadable'); return { updated, failed, skipped }; }
      const held = H ? heldOf(H, 'bm', key) : null; const sv = found.sv || held;
      const own = ownEntryCode(sv, account, { inheritActive, defaultUser: 'root' });
      // 저장할 까닭이 없는 서버(다른 계정 · 공통 계정 · SSH 키 …)가 먼저다 — 주소까지 바뀌었다고 '저장하지 못했다' 고 세지 않는다(73회차 R73W-2). 비밀번호가 비어 있는 것은 주소를 바꾸며 버린 것일 수 있어 주소를 먼저 말한다.
      const code = found.code || (own !== 'no-password' ? own : '') || (!byHost && sv && endpointMoved('bm', row, sv) ? 'endpoint-moved' : '') || own;
      // 병합 반증 A6: 공통 계정 · SSH 키 · 계층 지정 · 주소만 등록한 서버는 **이 서버만의 저장 비밀번호가 아니다** — 건드리면 다른 서버가 쓰는 값이 바뀌거나
      //   (공통 계정) 승인 · 주소만 표지가 지워진다. 건너뛰고 사유를 남긴다(공통 계정은 회차를 닫을 때 syncSharedForOp 이 '전부 검증됨' 일 때만 갱신한다).
      if (!code) { const r = held ? H.editHeld('os', (x) => (x.id === held.id ? { ...x, password: newValue } : x)) : saveBmServer({ ...sv, password: newValue }); if (r?.ok === false) fail('bmstor', r); else updated.push(held ? 'bmstor-hold' : 'bmstor'); }
      else if (byHost || (code !== 'not-found' && code !== 'other-account')) skip('bmstor', code);   // 중앙: 등록부에 없거나 다른 계정이면 '저장한 곳 없음'(예전 그대로 — 메모를 남기지 않는다)
      if (!byHost && sv) for (const x of sameBoxEntries('bm', row, sv, listBmServersShared, idx)) if (!ownEntryCode(x, account, { inheritActive, defaultUser: 'root' })) { const r = saveBmServer({ ...x, password: newValue }); if (r?.ok === false) sameBoxFail('bmstor', x); }
    } catch (e) { fail('bmstor', e); }
  } else if (key.startsWith('idrac:')) {
    try {
      const { loadRegistryShared, updateServer, registryLoadError, withPassword } = await import('../idrac/registry.js');
      const HM = byHost ? null : await import('../bmusage/onboard/moveHold.js'); const idx = byHost ? null : await nowIndex(null);   // ⚠ 여기부터 저장까지 양보하지 않는다(endpointMoved)
      if (registryLoadError()) { fail('idrac', { reason: 'iDRAC 등록부를 읽지 못해 갱신하지 않았습니다' }, 'registry-unreadable'); return { updated, failed, skipped }; }
      const found = pick(byHost ? loadRegistryShared().filter((x) => x && x.type !== 'ome') : loadRegistryShared(), row, 'idrac', match);
      const H = found.sv ? null : HM;
      if (H?.holdLoadError()) { fail('idrac', { reason: H.HOLD_UNREADABLE }, 'registry-unreadable'); return { updated, failed, skipped }; }
      const held = H ? heldOf(H, 'idrac', key) : null; const sv = found.sv || held;
      const code = found.code || ownEntryCode(sv, account, { shared: false }) || (!byHost && sv && idracMoved(row, sv, idx.device(sv)) ? 'endpoint-moved' : '');
      if (!code) { const r = held ? H.editHeld('idrac', (x) => (x.id === held.id ? withPassword(x, newValue) : x)) : updateServer(sv.id, { password: newValue }, { sameDevice: true }); if (r?.ok === false) fail('idrac', r); else updated.push(held ? 'idrac-hold' : 'idrac'); }
      else if (byHost || (code !== 'not-found' && code !== 'other-account')) skip('idrac', code);
      if (!byHost && sv) for (const x of sameBoxEntries('idrac', row, sv, loadRegistryShared, idx, (x) => { if (!ownEntryCode(x, account, { shared: false })) sameBoxSplit(x); })) if (!ownEntryCode(x, account, { shared: false })) { const r = updateServer(x.id, { password: newValue }, { sameDevice: true }); if (r?.ok === false) sameBoxFail('idrac', x); }
    } catch (e) { fail('idrac', e); }
  }
  return { updated, failed, skipped };
}

/* ── 법인 엣지: 자기 등록부 갱신(v3.94) ─────────────────────────────────── */

/**
 * 엣지 워커가 묶음을 돈 뒤 부른다 — **검증된(changed) 계정만**, 엣지가 그 묶음에서 이미 가진 새 값으로, 자기 등록부의 같은 주소 항목을 갱신한다.
 * 값은 이 호출의 메모리에서만 쓴다(반환 · 로그에 없다). 등록부 저장은 각 등록부의 기존 저장 함수(원자적 쓰기 · 봉인)로만 한다.
 * @param {object} p
 * @param {'change'|'verify'} p.mode · @param {object[]} p.targets 묶음의 대상(key · host · vcenterId · family) · @param {object[]} p.results 실행 결과
 * @param {Record<string, {plan?:object, verify?:Array<{account:string, value:string}>}>} p.secrets 대상별 비밀(중앙이 준 그대로)
 * @param {boolean} p.enabled 중앙이 이 회차의 '저장 계정 자동 갱신' 이 켜져 있다고 알렸을 때만 true
 * @returns {Promise<{updated:number, skipped:number, failed:number, reasons:Record<string, number>}|null>} 꺼져 있거나 점검 묶음이면 null
 */
export async function syncEdgeStored({ mode, targets = [], results = [], secrets = {}, enabled = false, _sync = syncStored } = {}) {
  if (enabled !== true || (mode !== 'change' && mode !== 'verify')) return null;
  const out = { updated: 0, skipped: 0, failed: 0, reasons: {} };
  const why = (code) => { const c = Object.prototype.hasOwnProperty.call(CREDSYNC_REASONS, code) ? code : 'internal'; out.reasons[c] = (out.reasons[c] || 0) + 1; };
  const byKey = new Map((Array.isArray(targets) ? targets : []).filter((t) => t && typeof t.key === 'string').map((t) => [t.key, t])); const pause = createYielder();
  for (const r of Array.isArray(results) ? results : []) {
    await pause();
    const t = r && typeof r.key === 'string' ? byKey.get(r.key) : null;
    if (!t) continue;
    const sec = secrets && typeof secrets === 'object' ? secrets[t.key] : null;
    for (const a of Array.isArray(r.accounts) ? r.accounts : []) {
      if (!a || a.state !== 'changed' || typeof a.account !== 'string') continue;   // 검증된 계정만 — 결과 모름 · 검증 대기는 건드리지 않는다
      const v = mode === 'change' ? sec?.plan?.[a.account] : (Array.isArray(sec?.verify) ? sec.verify.find((x) => x && x.account === a.account)?.value : null);
      if (!(typeof v === 'string' && v !== '')) { out.skipped += 1; why('no-value'); continue; }
      let s;
      try { s = await _sync({ key: t.key, vcenterId: t.vcenterId, family: t.family, host: t.host, channel: t.channel, port: t.port }, a.account, v, { match: 'host' }); }
      catch { out.failed += 1; why('internal'); continue; }
      out.updated += s.updated.length;
      for (const k of s.skipped) { out.skipped += 1; why(k.code); }
      for (const f of s.failed) { out.failed += 1; why(f.code); }
    }
  }
  // v3.116(B1): 이 묶음이 넣은 VM 전용 항목을 **한 번에** 쓴다(엣지 로컬 설정 — 예전에는 VM 마다 파일 전체를 다시 썼다). 끝내 못 쓴 것은 갱신이 아니라 실패로 회신한다.
  flushGuestCopiesFinal();
  const lost = takeCopyFailed(''); const n = Math.min(out.updated, lost.local + lost.edge);
  if (n > 0) { out.updated -= n; out.failed += n; out.reasons['write-failed'] = (out.reasons['write-failed'] || 0) + n; }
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
    const [{ opRow }, L, { pwDb }] = await Promise.all([import('./ops.js'), import('./ledger.js'), import('./db.js')]);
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
    await sharedPass(out, { db: await pwDb(), L, kind: op.kind, campaign: String(op.campaign ?? ''), single: op.cfg?.method === 'single', ownOp: op.id, by, _deps });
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
async function sharedPass(out, { db, L, kind, campaign, single, ownOp = null, by = '', _deps = null, canWrite = null }) {
  // 다시 판정(ownOp 없음 — v3.118 2차 S5)의 두 가지 좁힘:
  //  · **로그인 확인 없이 쓰는 저장처**(게스트 공용 · 게스트 조사 작업 · iDRAC 스캔 대역 · iDRAC 공통 계정)에는 쓰지 않는다 — 회차를 닫을 때의 갱신은 방금 끝난 검증이 근거지만,
  //    다시 판정은 언제든(몇 주 뒤에도) 불리고 그 저장처들은 새 값으로 들어가 보지 않고 쓴다. 원장 값이 그 사이 서버 값이 아니게 됐어도 걸러 줄 것이 없다. 건너뜀으로 세고
  //    `unchecked-store` 를 남긴다(사람이 그 저장처를 직접 고친다). OS 공통 계정은 쓰기 전에 서버 한 대로 새 값 로그인을 보는 길(saveAccountChecked)이라 그대로 쓴다
  //    — 들어가 볼 서버가 등록부에 없으면(쓰는 서버가 전부 엣지로 옮기는 중) 이것도 쓰지 않는다(73회차 R73L-5 — `mustVerify`).
  //  · 쓰기 직전에 `canWrite()` 를 다시 본다(판정이 양보하는 사이 그 작전의 회차가 열리거나 돌기 시작했으면 쓰지 않는다 — `running`).
  const blindOk = !!ownOp;
  const { jparse } = await import('./db.js');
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
    const eps = new Map();        // `${key}\n${계정 소문자}` → 그 값을 확인한 접속처(모르면 null)
    const own = new Set();        // `${key}\n${계정 소문자}` — 그중 이 회차가 직접 검증한 것
    const ownKeys = new Set();
    const DONE_SQL = "FROM ledger l WHERE l.campaign = ? AND l.phase = 'verified' AND l.plan IS NULL AND l.cur IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ledger_stale st WHERE st.key = l.key AND st.account = l.account)";
    // 작전 단위 다시 판정(ownOp 없음)은 '직접 검증한 회차' 조건이 없다 — 전부 mine. 어느 쪽이든 한 문장이다.
    const doneRows = db.all(`SELECT l.key AS key, l.account AS account, l.cur_ep AS cur_ep, ${ownOp ? "EXISTS (SELECT 1 FROM ledger_hist h WHERE h.op_id = ? AND h.key = l.key AND h.account = l.account AND h.event = 'verified')" : '1'} AS mine
      ${ownOp ? ", (SELECT group_concat(DISTINCT a.fp) FROM attempts a WHERE a.key = l.key AND a.op_id = ? AND a.result = 'ok' AND a.account IN (l.account, 'su:' || l.account)) AS okfp" : ''} ${DONE_SQL}`,
      ...(ownOp ? [op.id, op.id] : []), String(op.campaign ?? ''));
    // 73회차 R73L-1: '직접 검증했다' 에는 **이 회차가 원장의 현재 값으로 그 서버에 로그인했다**도 든다 — 주소가 바뀐 서버를 사람이 그 값으로 다시 확인하면 할 일이 없어(이미 변경됨 — 건너뜀)
    //   `verified` 이력이 생기지 않는다. 그 회차를 닫아도 공통 값이 옛 값으로 남았고 다시 볼 길도 없었다. 값이 같은지는 아래 judge 가 지문으로 본다(여기서 값을 풀지 않는다).
    const okHere = new Map();     // `${key}\n${계정 소문자}` → 이 회차에서 맞은 값의 지문들
    for (const r of doneRows) {
      if (!verified.has(r.key)) verified.set(r.key, new Map());
      verified.get(r.key).set(lc(r.account), r.account); eps.set(`${r.key}\n${lc(r.account)}`, jparse(r.cur_ep, null));
      if (r.mine) { own.add(`${r.key}\n${lc(r.account)}`); ownKeys.add(r.key); } else if (r.okfp) okHere.set(`${r.key}\n${lc(r.account)}`, new Set(String(r.okfp).split(',')));
    }
    if (!own.size && !okHere.size) return;
    // 71 · 72회차: 원장의 값을 **확인한 접속처**(`ledger.cur_ep`)와 항목의 지금 주소가 다르면 그 항목은 검증된 것이 아니다(R71S-1 — 같은 작전의 다른 회차가 검증한 서버도 같은 규칙) ·
    //   엣지로 옮기는 중인 보관 항목도 쓰는 서버다(R71S-2). 접속처를 모르는 값도 검증된 것으로 치지 않는다(저장하지 않는 쪽).
    const H = (_deps || {}).hold || await import('../bmusage/onboard/moveHold.js'); const idx = await nowIndex(db);
    const movedFrom = new Map();   // **주소만** 바뀌어 검증된 것이 아닌 열쇠 → 원래 열쇠('이 회차가 직접 검증했다' 는 원래 열쇠로 본다 — 닫기 전에 주소가 바뀐 서버를 말없이 넘기지 않게 · 장비가 바뀐 것은 이 회차의 서버가 아니다)
    const at = (prefix, id, acct, here) => {
      const key = `${prefix}:${id}`;
      const ep = verified.get(key)?.has(lc(acct)) ? eps.get(`${key}\n${lc(acct)}`) : undefined;
      const now = endpointOf(key, ep?.c, here); if (ep === undefined || sameEndpoint(ep, now)) return key;
      if (endpointChange(ep, now) === 'addr' && !(ep.u && now.u && ep.u !== now.u)) movedFrom.set(`${prefix}-moved:${id}`, key);
      return `${prefix}-moved:${id}`;
    };
    const userKey = (prefix, s, acct) => {
      const d = prefix === 'idrac' ? idx.device(s) : null; const key = `${prefix}:${s.id}`;
      if (d?.split && verified.get(key)?.has(lc(acct))) { movedFrom.set(`${prefix}-moved:${s.id}`, key); return `${prefix}-moved:${s.id}`; }   // 어느 장비인지 말이 갈린다(77회차) — 검증된 것으로 치지 않되 말없이 넘기지도 않는다
      return at(prefix, s.id, acct, { host: s.host, port: s.port, uuid: d ? d.tag : '' });
    };
    const vmKey = (v, acct) => at('vm', v.id, acct, { uuid: v.instanceUuid });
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
      const mineOf = (k) => own.has(`${movedFrom.get(k) || k}\n${a}`);
      if (!keys.some(mineOf)) {   // v3.118: 이 회차가 직접 검증한 서버가 하나는 있어야 본다
        let seen = false;
        for (const k of keys) { const fps = okHere.get(`${k}\n${a}`); if (fps && fps.has((await valueOf(k, acct))?.fp)) { seen = true; ownKeys.add(k); break; } if (fps) await pause(); }
        if (!seen) return { verdict: 'none', value: null };
      }
      const mine = keys.filter((k) => verified.get(k)?.has(a));
      if (!single || mine.length < keys.length) {
        for (const k of mine) if (await valueOf(k, acct)) return { verdict: 'stale', value: null };
        return { verdict: keys.some((k) => movedFrom.has(k) && mineOf(k)) ? 'stale' : 'none', value: null };
      }
      const got = new Map();
      for (const k of keys) { got.set(k, verified.has(k) ? await valueOf(k, acct) : null); await pause(); }   // 반증 C7(실측 8,000대 207ms 동안 타이머가 한 번도 못 돌았다): 시간 기준 양보
      const verdict = sharedVerdict(keys, (k) => got.get(k)?.fp || null, { single });
      return { verdict, value: verdict === 'update' ? got.get(keys[0]).value : null };
    };

    if (op.kind === 'os') {
      const D = _deps || {};
      const [B, KS, REFS] = await Promise.all([D.bmstor || import('../bmstor/registry.js'), D.keyStore || import('../bmusage/onboard/keyStore.js'), D.refs || import('../bmusage/onboard/refs.js')]);
      if (B.registryLoadError?.() || KS.keyStoreLoadError?.() || H.holdLoadError()) out.errors.push('registry-unreadable');
      else {
        const users = new Map();   // 공통 계정 id → 그 계정으로 접속하는 서버(중앙 등록부 · 엣지 위임 서버는 중앙 공통 계정을 쓰지 않는다)
        const heldOs = new Set(H.heldEntries('os'));
        for (const s of [...B.listBmServersRaw(), ...heldOs]) {
          if (String(s.agent || '').trim()) continue;
          const ea = REFS.effectiveAccountOf(s);
          if (!ea?.accountId || !['own', 'os', 'corp'].includes(ea.source)) continue;
          if (!users.has(ea.accountId)) users.set(ea.accountId, []);
          users.get(ea.accountId).push(s);
        }
        for (const [accId, list] of users) {
          const acc = KS.accountById(accId);
          if (!acc || acc.kind !== 'os' || !acc.password || acc.logon === 'ad') continue;   // 비밀번호가 없는(키) 계정 · 디렉터리 계정은 대상이 아니다
          const { verdict, value } = await judge(list.map((s) => userKey('bm', s, acc.username)), acc.username);
          if (verdict === 'none') continue;
          if (verdict === 'stale') { out.accounts.stale += 1; continue; }
          // 쓰기는 서버 접속 화면과 같은 길 — 그 계정을 쓰는 서버 한 대(계정과 OS 가 같은 서버)로 새 값 로그인을 먼저 본다(실패하면 저장하지 않는다)
          // v3.116: 판정이 양보하는 사이 그 계정이 바뀌었으면(이름 · 값 · 종류) 쓰지 않는다 — 새 값이 바뀐 계정에 적히지 않게(게스트 공용 계정의 S-2 와 같은 규칙)
          const now = KS.accountById(accId);
          if (!now || now.kind !== acc.kind || now.username !== acc.username || now.password !== acc.password || now.logon !== acc.logon) { out.accounts.stale += 1; continue; }
          if (!writable()) { out.accounts.stale += 1; continue; }
          const fam = KS.accountFamily(acc);
          const fits = (s) => !(s.os === 'linux' || s.os === 'windows') || s.os === fam;
          const probe = list.find((s) => !heldOs.has(s) && fits(s)) || list.find(fits);   // 들어가 볼 서버는 등록부의 것(옮기는 중인 항목은 확인 후보가 아니다)
          let r;
          try { const save = D.saveAccountChecked || (await import('../sshaccess/service.js')).saveAccountChecked; r = await save({ input: { id: acc.id, password: value }, verifyServerId: probe?.id || '', by, ...(blindOk ? {} : { mustVerify: true }) }); }
          catch { r = { ok: false }; }
          if (r?.code === 'no-verify-server') { skipBlind('accounts'); continue; }
          if (r?.ok) out.accounts.updated += 1; else { out.accounts.failed += 1; out.accounts.stale += 1; }
        }
      }
      await syncGuestShared({ D, out, judge, touched: await touchedVcenters(db, { opId: ownOp, campaign: op.campaign }, ownKeys), blindOk, skipBlind, writable, vmKey });
    } else if (op.kind === 'idrac') {
      const D = _deps || {};
      const [SR, R] = await Promise.all([D.scanRanges || import('../idrac/scanRanges.js'), D.idrac || import('../idrac/registry.js')]);
      if (SR.scanRangesLoadError?.() || R.registryLoadError?.() || H.holdLoadError()) out.errors.push('registry-unreadable');
      else {
        const devices = [...R.loadRegistry(), ...H.heldEntries('idrac')].filter((s) => s && s.type !== 'ome');
        for (const row of SR.listScanRanges()) {
          const e = SR.getScanRangeRaw(row.id);
          if (!e || !e.username || !e.password) continue;
          const inScope = R.makeScanReplaceScope({ scanRangeId: e.id, ranges: e.ranges });
          const mine = devices.filter((s) => inScope(s) && !R.isHpeEntry(s));   // 그 대역이 등록한 Dell 장비 전부(HPE 는 iLO 계정이 따로다)
          if (!mine.length) continue;
          // 장비에 저장된 계정 이름이 대역 계정과 다르면 그 장비는 이 값으로 검증된 것이 아니다(검증 안 됨으로 본다)
          const keys = mine.map((s) => (lc(s.username) === lc(e.username) ? userKey('idrac', s, e.username) : `idrac-other:${s.id}`));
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
            const keys = mine.map((s) => (lc(s.username) === lc(acc.username) ? userKey('idrac', s, acc.username) : `idrac-other:${s.id}`));
            const { verdict, value } = await judge(keys, acc.username);
            if (verdict === 'none') continue;
            if (verdict === 'stale') { out.idracAccounts.stale += 1; continue; }
            if (!blindOk) { skipBlind('idracAccounts'); continue; }
            if (!writable()) { out.idracAccounts.stale += 1; continue; }
            const now = KS.listAccountsRaw().find((x) => x && x.id === acc.id);   // v3.116: 쓰기 직전에 다시 읽어 계정 이름 · 값이 그대로일 때만
            if (!now || now.kind !== 'idrac' || now.username !== acc.username || now.password !== acc.password) { out.idracAccounts.stale += 1; continue; }
            let r;
            try { r = saveIdracCommonAccount(KS, acc, value, by); } catch { r = { ok: false }; }
            if (r?.ok && !(r.droppedSecrets || []).length) {
              out.idracAccounts.updated += 1;
              // 2026-12-22(온보딩 사본 표지 credCopy): 이 회차가 바꾸지 않은 사본(HPE 등)은 옛 값 그대로가 맞다 — 표지를 지워 온보딩 적용이 '계정이 바뀌었다' 로 보고 새 값으로 덮지 않게 한다.
              const done = new Set(mine.map((s) => String(s.id)));
              (D.refs || await import('../bmusage/onboard/refs.js')).markIdracCopies({ accountId: acc.id, clear: (acc.copies || []).map(String).filter((id) => !done.has(id)) });   // 던지지 않는다 — 표지 실패는 갱신을 되돌리지 않는다
            } else { out.idracAccounts.failed += 1; out.idracAccounts.stale += 1; }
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
    const [L, { pwDb }] = await Promise.all([import('./ledger.js'), import('./db.js')]);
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
    for (const [kind, k] of byKind) await sharedPass(out, { db, L, kind, campaign: name, single: k.single, ownOp: null, by, _deps, canWrite });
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
async function syncGuestShared({ D, out, judge, touched, vmKey, blindOk = true, skipBlind = () => {}, writable = () => true }) {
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
          const { verdict, value } = await judge(users.map((v) => vmKey(v, name)), name);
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
        const { verdict, value } = await judge(users.map((v) => vmKey(v, j.guestUser)), j.guestUser);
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
  if (kinds.delete('unchecked-store')) parts.push('로그인 확인 없이 쓰는 저장처(게스트 공용 · 조사 작업 · iDRAC 스캔 대역 · iDRAC 공통 계정 · 들어가 볼 서버가 없는 OS 공통 계정)는 다시 판정에서 갱신하지 않음 — 회차를 닫을 때만 갱신합니다(직접 고치세요)');
  if (kinds.delete('running')) parts.push('이 작전의 회차가 다시 열리거나 돌기 시작해 일부를 쓰지 않음');
  if (kinds.size) parts.push(OTHER_ERR_TEXT);
  return parts.join(' · ');
}

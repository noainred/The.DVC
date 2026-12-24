/**
 * 에이전트 위임 iDRAC 스캔 — 온디맨드 작업큐(인메모리).
 *
 * 중앙 포탈은 원격 사이트의 iDRAC(사설/내부망)에 직접 못 닿으므로, 그 사이트의 현장
 * 에이전트가 스캔을 대행한다. UI가 "에이전트 X로 스캔"을 요청하면 reqId로 잡을 적재하고,
 * 에이전트가 자기 이름으로 잡을 인출→로컬 스캔→현지 자동등록→발견 목록을 회신한다.
 * UI는 reqId로 결과를 폴링한다.
 *
 *   UI    → POST /api/admin/idrac/scan(agent, ips, ...)        → enqueueIdracScan → reqId
 *   Agent ← GET  /api/central/idrac-scan-jobs?agent=NAME       → takeIdracScanJobs
 *   Agent → POST /api/central/idrac-scan-result(reqId, found)  → setIdracScanResult
 *   UI    ← GET  /api/admin/idrac/scan-result?reqId=...        → getIdracScanResult
 */

import crypto from 'node:crypto';
import { expandIpList } from '../idrac/iprange.js';
import { saveUnsupportedServers } from './unsupportedServers.js'; // v2.495: 비-Dell(미지원) 서버 영속 보관
import { appendIdracScanLog } from '../idrac/scanLog.js';
import { recordScanRangeRunByReqId, getScanRangeRaw } from '../idrac/scanRanges.js';
import { buildPendingRemedy, buildPushErrorRemedy } from './scanRemedy.js';
// 자격증명 지문은 공용 모듈 하나가 소유한다(v2.528) — 스토리지 401 진단이 같은 표기를 쓴다.
// 두 벌로 두면 표기가 갈라져 '법인 간 눈으로 대조' 라는 이 기능의 목적이 깨진다.
import { credFingerprint } from '../util/credFingerprint.js';
import { numOrNull } from '../util/numOrNull.js';
import { capStr } from '../util/capStr.js';
import { envPositive } from '../util/envNumber.js'; // v3.17.6: 양수 env 는 하나로(음수 · Infinity 를 통과시키지 않는다)


const jobs = new Map();    // reqId -> { reqId, agent, ips, username, password, state, createdAt, takenAt, result, doneAt, progress, events }
const byAgent = new Map(); // agentLower -> Set<reqId> (대기 중)

// 재인출 대기셋에서 reqId 제거(v2.287, #15). ack(진행/결과) 시 호출해, reap 로 대기셋에 되돌아온
// reqId 가 running/done 이 된 뒤에도 셋에 남아 중복 재인출되거나 MAX_PENDING 을 유령 점유하는 것을 막는다.
function dropWaiting(j, reqId) {
  const key = String(j?.agent || '').trim().toLowerCase();
  const pend = byAgent.get(key);
  if (pend) { pend.delete(reqId); if (!pend.size) byAgent.delete(key); }
}
const agentPolls = new Map(); // agentLower -> 마지막 잡 인출 폴링 시각(ms) — '에이전트가 살아있나' 진단용
/*
 * v2.604(감사 TIM2604-04): 폴링 기록은 **이름 길이·개수를 묶는다**. 공유 토큰 호출자는 ?agent= 를 마음대로 고를 수 있어
 *   예전에는 이름마다 항목이 영원히 쌓였다(삭제·상한 0). 이름은 128자(수집 서버 id 상한과 같다)로 자르고, 상한을 넘으면
 *   가장 오래 폴링하지 않은 항목부터 버린다(다시 넣을 때 지우고 넣어 최근 항목이 뒤로 간다 — v2.594 EDGE2-02 규약).
 */
export const AGENT_POLLS_MAX = 256;
function notePoll(key) {
  const k = capStr(key, 128); // v2.607(TIM2607-01)
  agentPolls.delete(k);
  agentPolls.set(k, Date.now());
  while (agentPolls.size > AGENT_POLLS_MAX) agentPolls.delete(agentPolls.keys().next().value);
}
export function _agentPollsSizeForTest() { return agentPolls.size; }

const TTL = 10 * 60_000;   // 완료/오류 잡 보존 10분
const MAX_PENDING = 50;    // 에이전트당 동시 대기 잡 상한(남용 방지)
const MAX_EVENTS = 300;    // 잡당 이벤트 로그 상한
// claim→ack 2단계 확인응답: 인출(claim) 후 첫 진행/결과 보고(ack)가 ACK_TIMEOUT 내에 없으면,
// 엣지가 인출 직후 재시작/단절된 것으로 보고 잡을 다시 대기로 되돌려 재인출 가능하게 한다(유실 방지).
const ACK_TIMEOUT_MS = envPositive(process.env.IDRAC_SCAN_ACK_TIMEOUT_MS, 90_000);
const MAX_CLAIMS = 3;      // 재인출 한도(초과 시 오류 종결)
/**
 * v2.621(감사 EDGE-01): 폴 한 번에 인출하는 잡 수. 엣지 워커(agent/idracScanWorker.js)는 받은 잡을 **순차로** 돌고 그동안
 *   다시 폴하지 않는다. 예전에는 대기 전량을 인출해 전부 running + claim 기한(90초)을 걸었으므로, 앞 잡이 도는 동안 뒤 잡은
 *   ack 없이 '엣지 재시작 가능성' 으로 재대기(takenAt=null)됐고 앞 잡들의 합이 10분을 넘으면 gc 가 지워 **그 결과가 200 과
 *   함께 버려졌다**. v2.591 collectRequestQueue take(max) 와 같은 판단 — 엣지가 처리하는 만큼만 인출한다. 남은 잡은 대기로
 *   남아 앞 잡이 끝난 뒤의 다음 폴(기본 5초)에 간다. 구버전 엣지도 받은 목록을 처리할 뿐이라 그대로 동작한다.
 */
export const TAKE_MAX = 1;
const agentKeyOf = (j) => String(j?.agent || '').trim().toLowerCase();

/** 잡 이벤트 로그 한 줄 추가(로그창용 타임라인). level: info|warn|error */
function addEvent(j, msg, level = 'info') {
  if (!j.events) j.events = [];
  j.events.push({ ts: Date.now(), level, msg: capStr(msg, 300) }); // v2.607(TIM2607-01)
  if (j.events.length > MAX_EVENTS) j.events.splice(0, j.events.length - MAX_EVENTS);
}

/**
 * claim→ack 재수확: 인출(running)됐지만 아직 첫 보고(ack)가 없고 claim 기한을 넘긴 잡을 처리한다.
 * - 재인출 한도(MAX_CLAIMS) 미만: 다시 대기(pending)로 되돌려 재인출 가능하게 한다.
 * - 한도 이상: 오류로 종결(엣지 재시작/네트워크 문제로 판단).
 * push(중앙 동기) 잡은 대상이 아니다. now는 테스트를 위해 주입 가능.
 */
export function reapClaims(now = Date.now()) {
  let requeued = 0, failed = 0;
  for (const [reqId, j] of jobs) {
    if (j.state !== 'running' || j.acked || j.dispatch === 'push') continue;
    if (!j.claimDeadline || now <= j.claimDeadline) continue;
    if ((j.claims || 0) >= MAX_CLAIMS) {
      j.state = 'error'; j.doneAt = now;
      j.result = { scanned: 0, foundCount: 0, found: [], registered: 0, error: `인출 후 확인 응답(진행/결과)이 ${MAX_CLAIMS}회 연속 없어 종료 — 엣지 재시작/네트워크를 확인하세요.` };
      addEvent(j, `인출 후 확인 응답 없음이 ${MAX_CLAIMS}회 반복 — 잡을 오류로 종료(엣지 재시작/네트워크 확인).`, 'error');
      closeRangeRun(reqId, j.result.error);
      failed++;
      continue;
    }
    // 다시 대기로 되돌려 재인출.
    j.state = 'pending'; j.takenAt = null; j.acked = false; j.claimDeadline = null;
    const key = String(j.agent || '').trim().toLowerCase();
    const pend = byAgent.get(key) || new Set();
    pend.add(reqId); byAgent.set(key, pend);
    addEvent(j, `인출 후 ${Math.round(ACK_TIMEOUT_MS / 1000)}초간 진행/결과 보고가 없어 다시 대기로 되돌렸습니다(엣지 재시작 가능성) — 재인출 대기(시도 ${j.claims || 0}/${MAX_CLAIMS}).`, 'warn');
    requeued++;
  }
  return { requeued, failed };
}

/**
 * v2.621(감사 EDGE-01): 에이전트별 '살아서 일하는' 마지막 시각 — 진행 중(running, 폴 인출) 잡의 인출·진행 보고 시각.
 *   엣지는 잡을 하나씩 처리하므로 앞 잡이 도는 동안 뒤 잡이 인출되지 못한 채 기다리는 것이 정상이다.
 */
function agentActiveMap() {
  const m = new Map();
  for (const j of jobs.values()) {
    if (j.state !== 'running' || j.dispatch === 'push') continue;
    const k = agentKeyOf(j);
    const at = Math.max(j.takenAt || 0, j.progress?.at || 0);
    if (at > (m.get(k) || 0)) m.set(k, at);
  }
  return m;
}

function gc(now = Date.now()) {
  reapClaims(now); // 만료된 claim을 먼저 재수확(재인출 대기로 복귀 또는 오류 종결)
  const active = agentActiveMap();
  for (const [reqId, j] of jobs) {
    const done = j.state === 'done' || j.state === 'error';
    // 미완료 잡은 '마지막 활동'(생성/인출/진행 보고) 기준으로 만료 — createdAt 기준이면 2048 IP처럼
    // 10분을 넘기는 정상 진행(running) 잡이 도중에 삭제돼 에이전트의 결과 회신이 유실된다.
    // v2.621(감사 EDGE-01): **대기** 잡은 그 에이전트의 활동(앞 잡의 진행 보고·잡 인출 폴)도 활동으로 본다 — 순서를 기다리는
    //   잡이 앞 잡들의 합 10분을 넘겨 지워지면 그 결과가 버려졌다. 폴도 진행도 없는 오프라인 에이전트는 예전처럼 10분 뒤 정리된다.
    const waitingAt = j.state === 'pending' ? Math.max(active.get(agentKeyOf(j)) || 0, agentLastScanPoll(j.agent) || 0) : 0;
    const lastActivity = done
      ? (j.doneAt || 0)
      : Math.max(j.createdAt || 0, j.takenAt || 0, j.progress?.at || 0, waitingAt);
    if (now - lastActivity > TTL) {
      // v2.622(감사 RECENT-03·EDGE-02): 미완료 잡을 **조용히 지우지 않는다** — 예전에는 jobs.delete 만 해서 사용자는 '스캔을
      //   요청했는데 사라졌다(state unknown)' 만 봤다. 먼저 오류로 종결하고 사유를 이벤트·결과·대역 최근 결과·콘솔에 남긴다.
      //   삭제는 완료 잡 보존(TTL)이 지난 다음 gc 가 한다. 그 사이 늦게 온 결과는 applyIdracScanResult 가 받는다(410 이 아니다).
      if (!done) { expireUndone(reqId, j, now); continue; }
      jobs.delete(reqId);
      // byAgent 대기 셋도 함께 정리 — 남겨두면 유령 reqId가 MAX_PENDING을 영구 점유해
      // 오프라인 에이전트로의 신규 위임이 전부 거부된다.
      const key = String(j.agent || '').trim().toLowerCase();
      const pend = byAgent.get(key);
      if (pend) { pend.delete(reqId); if (!pend.size) byAgent.delete(key); }
    }
  }
}

/**
 * v2.622(감사 RECENT-03·EDGE-02): 활동 없이 TTL 을 넘긴 미완료 잡을 오류로 종결한다(조용한 삭제 금지). 대기 잡이면 '에이전트가
 *   인출하지 않았다', 진행 잡이면 '진행 보고가 끊겼다' 로 원인을 나눠 적는다 — 조치가 다르다(엣지 폴링 확인 / 엣지 스캔 확인).
 */
/**
 * v2.630(감사 A4-01): 잡을 오류로 닫는 모든 경로가 스캔 대역 '최근 결과' 의 대기 표시(pending:true)도 함께 닫는다.
 *   예전에는 결과 수신·gc 만료 두 경로만 닫아, 재인출 소진·개별 취소·전체 중지로 끝난 잡의 대역이 다음 스캔까지
 *   '결과 대기 N분째' 로 남았다(잡은 이미 오류인데 화면은 기다리라고 말했다).
 */
function closeRangeRun(reqId, why) {
  try { recordScanRangeRunByReqId(reqId, { pending: false, ok: false, error: why }); } catch { /* 기록 실패가 종결을 막지 않는다 */ }
}

let _gcExpired = 0;
function expireUndone(reqId, j, now) {
  const wasPending = j.state === 'pending';
  const mins = Math.round(TTL / 60_000);
  const why = wasPending
    ? `에이전트 '${j.agent}' 가 ${mins}분 동안 이 잡을 인출하지 않아 만료했습니다 — 엣지가 꺼져 있거나 AGENT_NAME 이 다르거나, 엣지가 오래 걸리는 다른 스캔을 돌리는 중(구버전 엣지는 그동안 폴링하지 않는다)일 수 있습니다.`
    : `에이전트 '${j.agent}' 의 진행 보고가 ${mins}분 동안 끊겨 만료했습니다 — 엣지 재시작·네트워크를 확인하세요. 늦게 온 결과는 계속 받습니다.`;
  j.state = 'error'; j.doneAt = now; j.acked = true; j.claimDeadline = null; j.expired = true;
  j.result = { scanned: j.progress?.scanned || 0, foundCount: 0, found: [], registered: 0, error: why, expired: true };
  addEvent(j, why, 'error');
  dropWaiting(j, reqId);
  closeRangeRun(reqId, why);
  _gcExpired++;
  console.warn(`[idrac-scan-jobs] 잡 ${reqId} 만료(${wasPending ? '미인출' : '진행 보고 끊김'}) — 에이전트 '${j.agent}'`);
}
/** 테스트·진단용 — gc 를 주입한 시각으로 돌린다. */
export function _gcForTest(now) { gc(now); }
/** 만료로 종결한 미완료 잡 수(프로세스 수명 누계). */
export function idracScanGcExpiredCount() { return _gcExpired; }

/**
 * v2.622(감사 RECENT-03·EDGE-02): 엣지가 스캔 잠금 중이라 잡을 인출하지 않는 동안에도 '살아 있음' 만 알린다(?busy=1).
 *   예전 엣지는 잠금 중에 폴 자체를 건너뛰어 폴 시각이 멈췄고, 그 엣지의 대기 잡이 오프라인으로 보여 10분 뒤 사라졌다.
 *   잡은 주지 않는다 — 받아도 잠금 때문에 실행할 수 없다.
 */
export function noteIdracScanBusyPoll(agentName) {
  const key = String(agentName || '').trim().toLowerCase();
  if (!key) return false;
  notePoll(key);
  return true;
}

let seq = 0;
function newReqId() {
  seq = (seq + 1) % 1e6;
  return `idscan_${Date.now().toString(36)}_${seq.toString(36)}`;
}

/** UI가 위임 스캔 요청 → reqId 반환. noRegister=true면 에이전트가 스캔만 하고 등록은 보류(UI 확인 후 등록). */
export function enqueueIdracScan(agent, { ips, username, password, ilo = null, vcenterId = '', datacenterId = '', noRegister = false, service = '', trigger = 'manual', rangeId = '' }) {
  ilo = iloOrNull(ilo);   // v2.610: HPE iLO 계정(선택)
  gc();
  const key = String(agent || '').trim().toLowerCase();
  if (!key) return null;
  const pend = byAgent.get(key) || new Set();
  // 중복 적재 방지: 같은 에이전트+법인(datacenterId)+대역(ips)의 '대기 중' 스캔 잡이 이미 있으면
  // 새로 만들지 않고 그 reqId를 그대로 반환한다(스캔 버튼 중복 클릭·주기 스캐너 겹침 방지).
  // ips를 키에 포함해야 한다 — 수동 스캔은 datacenterId를 넘기지 않아(dcNorm='') 서로 다른
  // 대역으로 보낸 두 스캔이 같은 잡으로 병합되어 두 번째 요청이 조용히 유실되던 버그 방지.
  const dcNorm = String(datacenterId || '').trim();
  const ipsNorm = String(ips || '').trim();
  for (const rid of pend) {
    const jj = jobs.get(rid);
    if (!jj) { pend.delete(rid); continue; } // gc로 사라진 잡의 잔여 reqId 정리
    if ((jj.action || 'scan') === 'scan' && jj.state === 'pending'
      && String(jj.datacenterId || '').trim() === dcNorm
      && (!jj.rangeId || !rangeId || jj.rangeId === String(rangeId))   // v3.125: 같은 주소를 두 항목으로 둔 대역은 합치지 않는다(다른 항목의 계정으로 덮이고 결과가 한쪽에만 간다)
      && String(jj.ips || '').trim() === ipsNorm) {
      // 대상(대역·법인)이 같아도 자격증명/등록플래그가 다르면 병합하면 안 된다 — 비밀번호를
      // 고쳐 재스캔했는데 옛 잡을 재사용해 틀린 비번으로 스캔되거나, noRegister 의도(등록 보류
      // ↔ 자동등록)가 뒤바뀐다. 다르면 기존 대기 잡을 새 값으로 갱신(가장 최근 의도 반영).
      if (String(jj.username || '') !== String(username || '') || String(jj.password || '') !== String(password || '')
        || iloKey(jj.ilo) !== iloKey(ilo)
        || !!jj.noRegister !== !!noRegister || String(jj.vcenterId || '') !== String(vcenterId || '')) {
        jj.username = username; jj.password = password; jj.ilo = ilo; jj.iloRequested = Boolean(ilo); jj.noRegister = !!noRegister; jj.vcenterId = vcenterId;
        // v2.591: 주기/수동 구분도 가장 최근 의도로 — 수동 '지금 스캔' 이 대기 중인 주기 잡에 병합되면
        //   엣지가 그것을 주기로 보고 인증 정지 IP 를 건너뛴다(수동은 전부 시도해야 한다).
        if (trigger === 'manual') jj.trigger = 'manual';
        addEvent(jj, '동일 대상의 대기 중 스캔 잡을 새 자격증명/옵션으로 갱신했습니다.');
        return rid;
      }
      if (trigger === 'manual') jj.trigger = 'manual'; // v2.591: 위와 같은 이유 — 수동 요청이 병합되면 수동으로 올린다
      addEvent(jj, '동일 대상의 대기 중 스캔 잡이 있어 새 요청을 이 잡으로 병합했습니다(중복 방지).');
      return rid;
    }
  }
  if (pend.size >= MAX_PENDING) return null;
  const reqId = newReqId();
  // 총 IP 수를 미리 계산해 UI가 진행률 분모를 바로 표시할 수 있게 한다(스캔 max=2048 반영).
  let total = 0;
  try { total = Math.min(expandIpList(ips).ips.length, 2048); } catch { total = 0; }
  const j = { reqId, agent, action: 'scan', ips, username, password, ilo, iloRequested: Boolean(ilo), vcenterId, datacenterId, service, trigger, rangeId: String(rangeId || ''), noRegister: !!noRegister, state: 'pending', createdAt: Date.now(), progress: { scanned: 0, total, at: Date.now() } };
  addEvent(j, `스캔 잡 생성 — 에이전트 '${agent}'${datacenterId ? ` · 법인 ${datacenterId}` : ''} · 대상 IP ${total}개. 에이전트 인출 대기 중.`);
  // 사용된 자격증명 지문(평문 아님) — 법인 간 비교로 "이 법인만 인증 실패" 원인 파악용.
  addEvent(j, `사용 자격증명: ${credFingerprint(username, password)} (평문 미기록 — 정상 법인과 계정/길이/지문 비교하세요)`);
  if (ilo) addEvent(j, `HPE iLO 계정도 함께 사용: ${credFingerprint(ilo.username, ilo.password)} — Dell 과 HPE 를 한 번에 찾습니다.`);
  jobs.set(reqId, j);
  pend.add(reqId); byAgent.set(key, pend);
  return reqId;
}

/**
 * 중앙→엣지 직접(PUSH) 스캔 잡 생성 — 엣지가 중앙으로 폴링하지 않아도, 중앙이 수집 서버(원격)
 * URL로 엣지에 직접 스캔을 시켜 결과를 받는다. 폴링 대기 없이 즉시 'running'으로 시작하며,
 * 실제 전송/결과 반영은 호출측(idracScanPush)이 setIdracScanResult로 처리한다.
 * 폴링 큐(byAgent)에는 넣지 않는다 — 에이전트 인출 대상이 아님.
 * @returns reqId 또는 null(대기 한도 초과)
 */
export function createPushScanJob(agent, { ips, username, password, ilo = null, vcenterId = '', datacenterId = '', noRegister = false, mode = 'merge', edgeUrl = '', service = '', trigger = 'manual', rangeId = '' }) {
  ilo = iloOrNull(ilo);
  gc();
  // 인메모리 잡 총량 상한(폴링 큐와 별개) — 남용/누수 방지.
  if (jobs.size >= MAX_PENDING * 20) return null;
  const reqId = newReqId();
  let total = 0;
  try { total = Math.min(expandIpList(ips).ips.length, 2048); } catch { total = 0; }
  const now = Date.now();
  const j = {
    reqId, agent, action: 'scan', dispatch: 'push', edgeUrl,
    ips, username, password, ilo, iloRequested: Boolean(ilo), vcenterId, datacenterId, service, trigger, rangeId: String(rangeId || ''), noRegister: !!noRegister, mode: mode || 'merge',
    state: 'running', createdAt: now, takenAt: now, progress: { scanned: 0, total, at: now },
  };
  addEvent(j, `중앙→엣지 직접 전송(PUSH) 스캔 시작 — 에이전트 '${agent}'${datacenterId ? ` · 법인 ${datacenterId}` : ''} · 대상 IP ${total}개 · 엣지 ${edgeUrl || '(URL 미상)'}. 엣지 폴링 없이 중앙이 직접 실행합니다.`);
  addEvent(j, `사용 자격증명: ${credFingerprint(username, password)} (평문 미기록 — 정상 법인과 계정/길이/지문 비교하세요)`);
  if (ilo) addEvent(j, `HPE iLO 계정도 함께 사용: ${credFingerprint(ilo.username, ilo.password)} — Dell 과 HPE 를 한 번에 찾습니다.`);
  jobs.set(reqId, j);
  return reqId;
}

/**
 * 등록하려는 주소마다 그것을 찾은 **가장 나중 스캔 잡을 맡긴 때**(보존 중인 끝난 잡만 — 10분). 등록 잡의 회신에는 언제 로그인됐는지가 없다: 등록 잡을 만든 때로 견주면 스캔과 등록 사이에 바꾼 장비를
 *   ‘거부됨’ 으로 적는다. 찾은 스캔을 모르면 등록 잡을 만든 때를 쓴다(그 앞에 바꾼 계정은 예전처럼 표시한다 — 맞지 않는 값을 ‘적용’ 으로 두지 않는 쪽).
 */
function scansThatFound(key, found) {
  const at = new Map(found.map((x) => [String(x?.ip ?? ''), 0])); at.delete('');
  for (const j of jobs.values()) {
    if (agentKeyOf(j) !== key || (j.action || 'scan') !== 'scan' || !Array.isArray(j.result?.found)) continue;
    for (const x of j.result.found) if (at.has(x.ip) && j.createdAt > at.get(x.ip)) at.set(x.ip, j.createdAt);
  }
  return at;
}

/** UI가 위임 '등록' 요청(스캔에서 확인한 found 목록을 에이전트 현지에 등록) → reqId 반환. */
export function enqueueIdracRegister(agent, { found, username, password, vcenterId = '', datacenterId = '', mode = 'merge' }) {
  gc();
  const key = String(agent || '').trim().toLowerCase();
  if (!key) return null;
  if (!Array.isArray(found) || !found.length) return null;
  const pend = byAgent.get(key) || new Set();
  if (pend.size >= MAX_PENDING) return null;
  const reqId = newReqId();
  jobs.set(reqId, { reqId, agent, action: 'register', foundAt: scansThatFound(key, found), found, username, password, vcenterId, datacenterId, mode, state: 'pending', createdAt: Date.now(), progress: { scanned: 0, total: found.length, at: Date.now() } });
  pend.add(reqId); byAgent.set(key, pend);
  return reqId;
}

/** 에이전트가 자기 이름의 대기 잡을 인출(인출 즉시 running으로 전환, 비밀번호 포함). */
export function takeIdracScanJobs(agentName) {
  reapClaims(); // 만료된 claim을 먼저 재수확 → 되돌아온 잡을 이번 인출에 바로 포함
  const key = String(agentName || '').trim().toLowerCase();
  if (!key) return [];
  notePoll(key); // 빈 폴링이어도 '에이전트 살아있음'으로 기록(로그창 진단용)
  const pend = byAgent.get(key);
  if (!pend || !pend.size) return [];
  const out = [];
  for (const reqId of [...pend]) {
    const j = jobs.get(reqId);
    // ⚠ 회귀 방지(v2.287, 확정 버그 #15): 'pending' 상태만 claim 한다. reapClaims 가 만료 claim 을
    // pending 으로 되돌려 대기셋에 다시 넣은 뒤 늦은 ack(setIdracScanProgress/Result)가 도착하면
    // 그 잡은 running/done 인데도 대기셋에 남아 있어(ack 가 셋에서 안 뺐음), 상태 검사가 없으면
    // 여기서 재인출돼 같은 대역을 중복 스캔하고 진행 상태가 역행했다. 진행/완료된 잡은 건너뛰고 셋에서도 뺀다.
    if (!j || j.state !== 'pending') { pend.delete(reqId); continue; }
    // v2.621(감사 EDGE-01): 엣지 처리량(TAKE_MAX)만큼만 인출한다 — 나머지는 대기셋에 남아 다음 폴에 간다.
    if (out.length >= TAKE_MAX) continue;
    pend.delete(reqId);
    // claim: running으로 전환하되 첫 보고(ack) 전까지는 claim 기한을 둔다. 기한 내 보고 없으면 재수확.
    j.state = 'running'; j.takenAt = Date.now(); j.acked = false;
    j.claims = (j.claims || 0) + 1;
    j.claimDeadline = j.takenAt + ACK_TIMEOUT_MS;
    addEvent(j, `에이전트 '${j.agent}'가 잡을 인출 — 현지 스캔 시작(대기 ${Math.round((j.takenAt - j.createdAt) / 1000)}초, 시도 ${j.claims}/${MAX_CLAIMS}).`);
    // v2.591(감사 F3): trigger·rangeId 를 싣는다 — 엣지가 '주기 스캔이면 인증 정지 IP 를 건너뛴다' 를 판정한다.
    //   구버전 엣지는 두 필드를 모르므로 예전처럼 전부 시도한다(안전한 쪽).
    out.push({ reqId, action: j.action || 'scan', ips: j.ips, username: j.username, password: j.password, vcenterId: j.vcenterId || '', datacenterId: j.datacenterId || '', noRegister: !!j.noRegister, found: j.found || undefined, mode: j.mode || 'merge', trigger: j.trigger === 'periodic' ? 'periodic' : 'manual', rangeId: j.rangeId || '', ...(j.ilo ? { ilo: j.ilo } : {}) });
  }
  if (!pend.size) byAgent.delete(key);
  return out;
}

/** 에이전트의 마지막 잡 인출 폴링 시각(ms). 없으면 null — 로그창에서 '에이전트 미접속' 진단. */
export function agentLastScanPoll(agentName) {
  return agentPolls.get(String(agentName || '').trim().toLowerCase().slice(0, 128)) || null;
}

/** 최근 withinMs 이내에 잡 인출 폴링한 에이전트 이름(소문자) 목록 — AGENT_NAME 불일치 진단용. */
export function recentPollingAgents(withinMs = 30_000) {
  const now = Date.now();
  const out = [];
  for (const [name, ts] of agentPolls) if (now - ts <= withinMs) out.push(name);
  return out;
}

/**
 * '스캔 중지' — 아직 에이전트가 인출하지 않은 '대기' 잡을 모두 취소한다(큐에서 제거 + error 종결).
 * 이미 인출된(진행 중) 잡은 원격에서 멈출 수 없어 그대로 둔다. 반환: 취소된 잡 수.
 */
export function cancelPendingIdracScanJobs() {
  let n = 0;
  for (const [key, pend] of byAgent) {
    for (const reqId of [...pend]) {
      const j = jobs.get(reqId);
      if (!j || j.state !== 'pending') { pend.delete(reqId); continue; }
      j.state = 'error';
      j.doneAt = Date.now();
      j.result = { scanned: 0, foundCount: 0, found: [], registered: 0, error: '사용자가 스캔을 중지(취소)했습니다.' };
      addEvent(j, '사용자가 스캔을 중지 — 대기 중이던 잡을 취소했습니다.', 'warn');
      closeRangeRun(reqId, j.result.error);
      pend.delete(reqId);
      n++;
    }
    if (!pend.size) byAgent.delete(key);
  }
  return n;
}

/**
 * 개별 대기 잡 취소 — reqId 하나만 큐에서 제거하고 error로 종결한다. 잘못된 AGENT_NAME으로
 * 만들어져 영원히 '대기'하는 잡을 전체 중지 없이 정리할 때 사용. 이미 인출된(running) 잡이나
 * 이미 종료된 잡은 취소하지 않는다. 반환: { ok, reason? }.
 */
export function cancelIdracScanJob(reqId) {
  const rid = String(reqId || '');
  const j = jobs.get(rid);
  if (!j) return { ok: false, reason: '잡을 찾을 수 없습니다(이미 정리되었을 수 있음).' };
  if (j.state !== 'pending') return { ok: false, reason: `이 잡은 '${j.state}' 상태라 개별 취소할 수 없습니다(대기 상태만 취소 가능).` };
  j.state = 'error';
  j.doneAt = Date.now();
  j.result = { scanned: 0, foundCount: 0, found: [], registered: 0, error: '관리자가 이 대기 잡을 취소했습니다.' };
  addEvent(j, '관리자가 이 대기 잡을 개별 취소했습니다.', 'warn');
  closeRangeRun(rid, j.result.error);
  const key = String(j.agent || '').trim().toLowerCase();
  const pend = byAgent.get(key);
  if (pend) { pend.delete(rid); if (!pend.size) byAgent.delete(key); }
  return { ok: true };
}

/**
 * v3.125: 법인 관리로 바뀐 대역의 중앙 작업을 거둔다 — 아직 가져가지 않았거나, 가져갔지만 확인이 없어 다시 내려갈 수 있는(재인출) 작업. 작업에는 계정이 실려 있다.
 *   이미 진행 보고가 온 작업은 엣지가 돌리는 중이라 그대로 둔다(계정은 이미 엣지에 있다). 대역의 최근 결과는 건드리지 않는다(실패가 아니다).
 */
export function dropRangeScanJobs(rangeId) {
  const id = String(rangeId || ''); let n = 0;
  if (!id) return 0;
  for (const [rid, j] of jobs) {
    if (j.rangeId !== id || j.dispatch === 'push' || !(j.state === 'pending' || (j.state === 'running' && !j.acked))) continue;
    const why = '대역이 법인 관리로 바뀌어 중앙 스캔 작업을 거뒀습니다.';
    j.state = 'error'; j.doneAt = Date.now(); j.claimDeadline = null; j.password = ''; j.ilo = null;
    j.result = { scanned: 0, foundCount: 0, found: [], registered: 0, error: why };
    addEvent(j, why, 'info');
    const key = String(j.agent || '').trim().toLowerCase(); const pend = byAgent.get(key);
    if (pend) { pend.delete(rid); if (!pend.size) byAgent.delete(key); }
    n += 1;
  }
  return n;
}

/** 에이전트가 스캔 진행률 보고(중간) — { scanned, total, found }. */
export function setIdracScanProgress(reqId, { scanned, total, found } = {}) {
  const j = jobs.get(reqId);
  if (!j) return false;
  // v2.621(감사 EDGE-07): 결과가 이미 온(종료) 잡에 늦게 도착한 진행 보고는 반영하지 않는다 — 진행 보고는 엣지가 기다리지 않고
  //   보내므로(fire-and-forget) 결과보다 늦게 올 수 있고, 반영하면 진행률이 결과보다 뒤로 간다. 받은 것으로는 답한다(재전송 불필요).
  if (j.state === 'done' || j.state === 'error') return true;
  j.acked = true; j.claimDeadline = null; // 첫 진행 보고 = ack(claim 확정) → 재수확 대상 아님
  dropWaiting(j, reqId); // reap 로 되돌아온 reqId 를 대기셋에서 제거(중복 재인출 방지)
  const prevFound = j.progress?.found || 0;
  j.progress = {
    scanned: Number(scanned) || 0,
    total: Number(total) || j.progress?.total || 0,
    found: found != null ? Number(found) || 0 : (j.progress?.found || 0),
    at: Date.now(),
  };
  if (j.state === 'running' || j.state === 'pending') j.state = 'running';
  // 진행 이벤트는 스팸 방지 스로틀: 발견 수가 늘었거나, 마지막 진행 이벤트 후 10초 지났을 때만 기록.
  const now = Date.now();
  if (j.progress.found > prevFound || now - (j._lastProgEvt || 0) >= 10_000) {
    j._lastProgEvt = now;
    addEvent(j, `진행 ${j.progress.scanned}/${j.progress.total}${j.progress.found ? ` · iDRAC 발견 ${j.progress.found}대` : ''}`);
  }
  return true;
}

/*
 * ⚠⚠ v2.600 CEN2600-06 — **엣지가 올린 스캔 결과는 아는 필드·타입만 담는다**(v2.598 CENTRAL 규약).
 * 예전에는 `error`·`authFailReason`·수치(`foundCount` 등)를 원문 그대로 저장해, `error:{a:1}` 하나로 스캔 작업 화면
 * (`IdracScanJobs.jsx` 의 `(j.result?.error || '').slice`)이 TypeError 로 죽거나 객체가 텍스트 자식으로 가 React #31 이 됐다.
 * 정제는 저장 함수 안에 둔다(라우트·push 경로 어느 쪽으로 와도 같다).
 */
const scanStr = (v, n) => (typeof v === 'string' ? capStr(v, n) : // v2.607(TIM2607-01)
  typeof v === 'number' && Number.isFinite(v) ? String(v) : null);
/** 음이 아닌 개수 — 못 읽으면 null(아래 기존 `?? `·`|| 0` 폴백이 그대로 동작한다). */
const scanCnt = (v) => { const n = numOrNull(v); return n != null && n >= 0 ? Math.floor(n) : null; };
const scanIps = (v, max) => (Array.isArray(v) ? v.slice(0, max).map((x) => scanStr(x, 64)).filter(Boolean) : undefined);
const FOUND_KEYS = ['ip', 'serviceTag', 'model', 'manufacturer', 'hostName'];
/**
 * v2.611(감사 CEN2611-01): v2.610 필드도 화이트리스트에 넣는다. v2.610 이 hpeCountsOf 를 추가하면서 정제를 갱신하지 않아
 *   **신버전 엣지가 보낸 HPE 대수·iloEnabled·발견 항목의 vendor/credSet 이 여기서 사라졌다**(아래 v2.495 주석이 적어 둔 함정 그대로).
 *   iLO 계정 대역에서는 HPE 가 미지원 목록에 들어가지 않으므로 폴백도 0 → 화면이 'HPE 0대' 라는 거짓을 말했다.
 *   vendor 는 'dell'|'hpe' 만, credSet 은 'ilo'|'idrac' 만(모르는 값은 버린다 — 빈 문자열).
 */
const FOUND_ENUMS = { vendor: ['dell', 'hpe'], credSet: ['ilo', 'idrac'] };
const NOCREDS_IPS_MAX = 200;
const UNSUP_KEYS = ['ip', 'vendor', 'vendorLabel', 'evidence', 'product', 'model', 'manufacturer', 'hostName'];
function scanObjs(v, keys, max) {
  if (!Array.isArray(v)) return undefined;
  const out = [];
  for (const x of v) {
    if (out.length >= max) break;
    if (!x || typeof x !== 'object') continue;
    const o = {};
    for (const k of keys) o[k] = scanStr(x[k], 200) ?? '';
    if (!o.ip) continue;
    if (keys === FOUND_KEYS) {
      for (const [k, allowed] of Object.entries(FOUND_ENUMS)) if (typeof x[k] === 'string' && allowed.includes(x[k])) o[k] = x[k];
    }
    if ('authFailed' in x) o.authFailed = x.authFailed === true;
    // v2.621(감사 WEB-05): 계정이 없어 로그인하지 않은 미지원 장비 — 이 표시가 빠지면 위임 스캔 결과에서 '통과' 로 보인다.
    if ('noCreds' in x) o.noCreds = x.noCreds === true;
    // 로그인이 통했는지 보지 못한 발견 — 이 표지가 빠지면 ‘등록’ 이 그 장비의 저장된 계정을 대역 계정으로 덮는다(idrac/registry.js registerScanned).
    if (x.loginUnknown === true) o.loginUnknown = true;
    if ('at' in x) o.at = numOrNull(x.at);
    out.push(o);
  }
  return out;
}
export function sanitizeIdracScanData(raw) {
  const d = raw && typeof raw === 'object' ? raw : {};
  const o = {
    error: scanStr(d.error, 500), authFailReason: scanStr(d.authFailReason, 500),
    // v2.744(감사 EDGE-03): 엣지가 등록부를 읽지 못해 발견분을 현지 등록하지 않은 사유 — 없으면 '현지 등록 0대' 가 이유 없이 보였다.
    registerError: scanStr(d.registerError, 500),
    found: scanObjs(d.found, FOUND_KEYS, 5000), unsupported: scanObjs(d.unsupported, UNSUP_KEYS, 200),
    authFailedIps: scanIps(d.authFailedIps, 200), blockedIps: scanIps(d.blockedIps, 50),
    authFailedIpsTruncated: d.authFailedIpsTruncated === true, unsupportedTruncated: d.unsupportedTruncated === true,
    truncated: d.truncated === true, aborted: d.aborted === true,
    // v2.611(CEN2611-01): iLO — 불리언은 === true 만. 부재 판정(EDGE2611-02)은 정제 **전** 원본에서 한다(여기서는 false 가 된다).
    iloEnabled: d.iloEnabled === true,
    noCredsIps: noCredsList(d.noCredsIps), noCredsTruncated: d.noCredsTruncated === true,
    // v2.770(점검 R5-E4-01): 인증서 미신뢰(교체 → 병합 강등 사유)·교체로 지운 현지 등록·강등 표지 — 엣지가 판정하고 중앙은 보여 주기만 한다.
    tlsUntrustedIps: scanIps(d.tlsUntrustedIps, 200), loginUnknownIps: scanIps(d.loginUnknownIps, 200), removedIps: scanIps(d.removedIps, 200),
    modeDowngraded: d.modeDowngraded === true, modeDowngradedReason: scanStr(d.modeDowngradedReason, 500),
    ownPasswordIps: scanIps(d.ownPasswordIps, 200), overwrote: overwroteList(d.overwrote),
  };
  for (const k of ['scanned', 'foundCount', 'registered', 'unreachable', 'notIdrac', 'authFailed', 'authSkipped', 'authSkippedRegistered', 'blocked', 'unsupportedCount', 'durationMs', 'httpStatus',
    'hpeFound', 'hpeDetected', 'hpeAuthFailed', 'dellFound', 'noCreds', 'tlsUntrusted', 'loginUnknown', 'removed', 'ownPassword', 'ownPasswordSkipped', 'ownPasswordFailed']) o[k] = scanCnt(d[k]);
  return o;
}
/** 엣지가 저장된 비밀번호를 이번 스캔의 값으로 바꾼 장비 — `{ip, username}` 만(값은 엣지도 싣지 않는다) · 200대까지. 원장 표시에만 쓴다. */
function overwroteList(v) {
  const out = []; if (!Array.isArray(v)) return out;
  for (const x of v.slice(0, 200)) { const ip = scanStr(x?.ip, 64); const username = scanStr(x?.username, 128); if (ip && username) out.push({ ip, username }); }
  return out;
}
/** noCredsIps — `{ip, vendor}`(v2.610 scan.js 모양)만, 상한 200. vendor 는 짧은 글자. 옛 모양(문자열 IP)도 받는다. */
function noCredsList(v) {
  if (!Array.isArray(v)) return [];
  const out = [];
  for (const x of v) {
    if (out.length >= NOCREDS_IPS_MAX) break;
    const ip = scanStr(typeof x === 'string' ? x : x?.ip, 64);
    if (!ip) continue;
    out.push({ ip, vendor: scanStr(x?.vendor, 32) || 'unknown' });
  }
  return out;
}

/** 자기 비밀번호를 쓰는 등록 장비(엣지가 자기 등록부로 판정 — idrac/scanAuth.js ⑥) 한 줄. 고칠 것이 아니라 알려 주는 것이다. */
function ownPasswordEvent(d) {
  const skip = d.ownPasswordSkipped || 0; const fail = d.ownPasswordFailed || 0;
  return `이 대역과 다른 자기 비밀번호로 등록된 서버 ${d.ownPassword}대${skip ? ` · 주기 스캔이라 ${skip}대에는 로그인하지 않고 등록 정보를 그대로 두었습니다` : ''}${fail ? ` · 시도한 ${fail}대는 대역 비밀번호를 거부했습니다(인증실패에 포함)` : ''}`;
}

/** 에이전트가 스캔 결과 보고. 반영했으면(또는 같은 결과의 재전송이면) true, 모르는 reqId 면 false. */
export function setIdracScanResult(reqId, rawData = {}) { return applyIdracScanResult(reqId, rawData).ok; }

/** v2.621(감사 EDGE-07): 정제본의 서명 — 같은 본문의 재전송을 가려낸다(원본의 iloEnabled 유무도 판정에 쓰이므로 함께). */
function resultSig(data, hasIloField) {
  let s;
  try { s = JSON.stringify(data); } catch { s = String(Math.random()); }
  return crypto.createHash('sha1').update(`${hasIloField ? 1 : 0}|${s}`).digest('hex');
}

/**
 * 에이전트(또는 PUSH 경로)가 스캔 결과를 보고한다.
 * v2.621(감사 EDGE-07): **멱등**이다. 엣지 postResult 는 retries 2 라, 중앙이 처리했지만 고RTT 로 응답이 시한(30초)을 넘기면
 *   **같은 본문**이 다시 온다. 예전에는 상태를 보지 않고 '완료' 이벤트·대역 최근 결과·미지원 목록·스캔 로그 결과 줄을 다시 만들어
 *   이력이 두 줄로 부풀었다(라우트는 수집 서버 pull 도 다시 걸었다). 정제본 서명이 직전 반영분과 같으면 ack 만 하고 아무것도 하지
 *   않는다. 다른 결과(재인출돼 다시 스캔한 경우 등)는 예전처럼 새 결과로 반영한다(최신이 이긴다).
 * @returns {{ok:boolean, duplicate?:boolean, unknown?:boolean}}  unknown = 중앙에 그 잡이 없다(만료·중앙 재시작)
 */
export function applyIdracScanResult(reqId, rawData = {}) {
  const data = sanitizeIdracScanData(rawData);
  const j = jobs.get(reqId);
  if (!j) return { ok: false, unknown: true };
  const hasIloField = !!(rawData && typeof rawData === 'object' && Object.hasOwn(rawData, 'iloEnabled'));
  const sig = resultSig(data, hasIloField);
  if (j.resultSig && j.resultSig === sig && (j.state === 'done' || j.state === 'error')) return { ok: true, duplicate: true };
  j.resultSig = sig;
  // v2.611(감사 EDGE2611-02): iLO 계정을 실어 보냈는데 회신에 iloEnabled **필드 자체가 없으면** 구버전(< 2.610) 엣지가 ilo 를
  //   무시한 것이다. 정제본은 부재를 false 로 만들므로 **원본**에서 본다. 예전에는 hpeInfo 가 이것을 'iLO 계정이 없어 등록하지
  //   않음' 으로 말했다(대역엔 iLO 계정이 있다 — 원인 단정 오류). 오류 회신(error)은 필드가 없는 것이 정상이라 제외한다.
  const iloIgnoredByEdge = Boolean(j.iloRequested) && !data.error && !hasIloField;
  if (iloIgnoredByEdge) addEvent(j, 'HPE iLO 계정을 함께 보냈지만 엣지 회신에 iLO 결과가 없습니다 — 이 엣지가 2.610 미만이라 iLO 계정을 무시했습니다. HPE 를 찾으려면 엣지를 업그레이드하세요.', 'warn');
  j.acked = true; j.claimDeadline = null; // 결과 회신 = ack
  dropWaiting(j, reqId); // 완료된 reqId 를 대기셋에서 제거(중복 재인출·MAX_PENDING 유령 점유 방지)
  j.state = data.error ? 'error' : 'done';
  j.doneAt = Date.now();
  const af = data.authFailed || 0;
  if (data.error) addEvent(j, `오류로 종료 — ${data.error}`, 'error');
  else {
    addEvent(j, `완료 — 스캔 ${data.scanned || 0}개 · iDRAC ${data.foundCount ?? (Array.isArray(data.found) ? data.found.length : 0)}대 발견 · 현지 등록 ${data.registered || 0}대 · 무응답 ${data.unreachable || 0} · 비iDRAC ${data.notIdrac || 0} · 인증실패 ${af}${data.durationMs ? ` · 소요 ${Math.round(data.durationMs / 1000)}초` : ''}`);
    // 인증실패가 있으면 원인을 별도 경고 이벤트로 남긴다('계정 맞는데 401'의 실제 이유).
    if (af > 0 && data.authFailReason) addEvent(j, `인증실패 원인: ${data.authFailReason}`, 'warn');
    if (data.registerError) addEvent(j, `현지 등록 안 함: ${data.registerError}`, 'warn'); // v2.744(EDGE-03)
    // v2.591(감사 F3): 주기 스캔이 인증 실패 정지로 건너뛴 IP — 조용히 빼면 '전부 스캔했다' 는 거짓이 된다.
    if (Number(data.authSkipped) > 0) addEvent(j, `인증 실패 정지로 이번 주기에 시도하지 않은 IP ${Number(data.authSkipped)}개${Number(data.authSkippedRegistered) > 0 ? `(그중 ${Number(data.authSkippedRegistered)}개는 등록 서버의 전력 수집이 같은 계정으로 이미 정지)` : ''} — 계정을 고치면 자동 재개되고, '지금 스캔'(수동)은 전부 시도합니다.`, 'warn');
    if (data.ownPassword > 0) addEvent(j, ownPasswordEvent(data));
    if (data.overwrote.length) addEvent(j, `등록된 비밀번호가 맞지 않아 이 대역의 비밀번호로 바꾼 서버 ${data.overwrote.length}대${data.overwrote.length <= 10 ? `: ${data.overwrote.map((x) => x.ip).join(', ')}` : ''}`, 'warn');
    // v2.537: 차단 대역(루프백·링크로컬)이라 찌르지 않은 IP — 조용히 빼면 '전부 스캔했다' 는 거짓이 된다.
    if (Number(data.blocked) > 0) addEvent(j, `차단 대역이라 스캔하지 않은 IP ${Number(data.blocked)}개${Array.isArray(data.blockedIps) && data.blockedIps.length ? `: ${data.blockedIps.slice(0, 10).join(', ')}${data.blockedIps.length > 10 ? ' …' : ''}` : ''}`, 'warn');
    // '계정 맞는데 막힌' IP 목록을 이벤트에 남긴다(어느 iDRAC을 점검할지 — 처음 몇 개는 인라인, 전체는 result).
    if (af > 0 && Array.isArray(data.authFailedIps) && data.authFailedIps.length) {
      const ips = data.authFailedIps;
      const preview = ips.slice(0, 20).join(', ');
      addEvent(j, `인증 거부 IP(${ips.length}${data.authFailedIpsTruncated ? '+' : ''}): ${preview}${ips.length > 20 ? ` … 외 ${ips.length - 20}개(전체는 로그창 하단)` : ''}`, 'warn');
    }
  }
  // v2.441: 위임 스캔의 결과를 그 대역 엔트리의 '최근 결과' 에 반영한다 —
  // 예전에는 스캔 로그에만 남고 표는 '위임(…) · 시각' 에서 멈춰 몇 대를 찾았는지 알 수 없었다.
  try {
    const foundN = data.foundCount ?? (Array.isArray(data.found) ? data.found.length : 0);
    const hv = { ...hpeCountsOf(data), ...(iloIgnoredByEdge ? { iloIgnoredByEdge: true } : {}) };
    recordScanRangeRunByReqId(reqId, {
      ...(data.error ? {} : hv),   // v2.610: HPE 판별·등록 대수(구버전 엣지는 미지원 목록에서 하한으로 센다)
      pending: false, ok: !data.error,
      scanned: data.scanned ?? null, found: data.error ? null : foundN, registered: data.error ? null : (data.registered || 0),
      unreachable: data.unreachable ?? null, authFailed: data.authFailed ?? null,
      blocked: data.blocked ?? null, // v2.537
      authSkipped: Number(data.authSkipped) || 0, // v2.591(감사 F3)
      noCreds: data.noCreds ?? null, // v2.611(RECENT2611-04) — 구버전 엣지는 필드가 없어 null(0 으로 지어내지 않는다)
      loginUnknown: data.loginUnknown ?? null,
      ownPassword: data.ownPassword ?? null, ownPasswordSkipped: data.ownPasswordSkipped ?? null, ownPasswordFailed: data.ownPasswordFailed ?? null, ...(data.overwrote.length ? { overwrote: data.overwrote.length } : {}),   // 이 칸을 모르는 엣지는 null
      durationMs: data.durationMs ?? null, error: data.error || null,
    });
  } catch { /* 기록 실패가 결과 처리를 막지 않는다 */ }
  // 비밀번호 등 민감정보는 저장하지 않는다(result는 발견 목록·요약만).
  j.result = {
    scanned: data.scanned || 0,
    foundCount: data.foundCount ?? (Array.isArray(data.found) ? data.found.length : 0),
    found: Array.isArray(data.found) ? data.found.slice(0, 5000) : [],
    unreachable: data.unreachable || 0,
    notIdrac: data.notIdrac || 0,
    blocked: Number(data.blocked) || 0, // v2.537
    authSkipped: Number(data.authSkipped) || 0, // v2.591(감사 F3)
    authSkippedRegistered: Number(data.authSkippedRegistered) || 0,
    authFailed: af,
    authFailReason: data.authFailReason || null,
    authFailedIps: Array.isArray(data.authFailedIps) ? data.authFailedIps.slice(0, 200) : [],
    authFailedIpsTruncated: !!data.authFailedIpsTruncated,
    // v2.495: 비-Dell Redfish 장비(HPE iLO 등). 화이트리스트에 넣지 않으면 엣지가 보내도 여기서 사라진다.
    unsupported: Array.isArray(data.unsupported) ? data.unsupported.slice(0, 200) : [],
    unsupportedCount: Number(data.unsupportedCount) || (Array.isArray(data.unsupported) ? data.unsupported.length : 0),
    ...hpeCountsOf(data),   // v2.610
    // v2.611(CEN2611-01·RECENT2611-04): 중앙 직접 경로와 대칭 — 계정이 없어 시도하지 않은 서버·Dell 발견 수.
    noCreds: data.noCreds ?? null, noCredsIps: data.noCredsIps || [], noCredsTruncated: !!data.noCredsTruncated,
    dellFound: data.dellFound ?? null, hpeAuthFailed: data.hpeAuthFailed ?? null,
    loginUnknown: data.loginUnknown ?? null, loginUnknownIps: data.loginUnknownIps || [],
    ownPassword: data.ownPassword ?? null, ownPasswordSkipped: data.ownPasswordSkipped ?? null, ownPasswordFailed: data.ownPasswordFailed ?? null, ownPasswordIps: data.ownPasswordIps || [], overwrote: data.overwrote.length,
    ...(iloIgnoredByEdge ? { iloIgnoredByEdge: true } : {}),
    unsupportedTruncated: !!data.unsupportedTruncated,
    registered: data.registered || 0,
    truncated: !!data.truncated,
    durationMs: data.durationMs || null,
    error: data.error || null,
  };
  if (data.overwrote.length) markEdgeOverwrites(j, data.overwrote);
  // v2.495: 미지원 서버 영속 보관 — 성공한 '스캔' 잡에서만(오류·중단 시 직전 스냅샷 보존). 귀속은 본문이
  // 아니라 잡 레코드(j.agent/j.datacenterId/j.service)에서, 항목은 잡의 대상 IP 범위 안의 것만(침해된
  // 엣지가 임의 IP 를 심는 것 차단 — ip-scan-result 선례). 스캔이 절단(truncated)됐어도 받은 만큼은 저장한다.
  if (!data.error && (j.action || 'scan') === 'scan' && !data.aborted) {
    try {
      let allowed = null;
      try { allowed = new Set(expandIpList(j.ips).ips); } catch { allowed = null; }
      const raw = j.result.unsupported;
      const inRange = allowed ? raw.filter((x) => allowed.has(String(x?.ip || '').trim())) : raw;
      if (allowed && inRange.length !== raw.length) console.warn(`[central] idrac-scan-result: ${j.agent} 대상 범위 밖 미지원 항목 ${raw.length - inRange.length}개 드롭(위조 방지)`);
      saveUnsupportedServers({ agent: j.agent, datacenterId: j.datacenterId, service: j.service, trigger: j.trigger }, inRange,
        { count: j.result.unsupportedCount, truncated: j.result.unsupportedTruncated });
    } catch (e) { console.warn('[central] 미지원 서버 저장 실패:', e?.message); }
  }
  // 스캔 로그(이력) — 위임 스캔의 '결과'를 영속 기록한다(설정 > 수집 서버 > 스캔 로그).
  // 폴러가 위임 요청 시 남긴 phase=dispatch 기록과 reqId로 짝을 이룬다. 등록(register) 잡은 제외.
  if ((j.action || 'scan') === 'scan') {
    appendIdracScanLog({
      trigger: j.trigger === 'periodic' ? 'periodic' : 'manual', phase: 'result', kind: 'delegated',
      datacenterId: j.datacenterId || '', service: j.service || '', agent: j.agent || '',
      dispatch: j.dispatch === 'push' ? 'push' : 'poll', reqId,
      scanned: data.scanned ?? null, found: j.result.foundCount, registered: data.registered ?? null,
      durationMs: data.durationMs ?? null, error: data.error || null,
      unreachable: data.unreachable ?? null, authFailed: data.authFailed ?? null, authSkipped: Number(data.authSkipped) || 0,
      noCreds: data.noCreds ?? null, loginUnknown: data.loginUnknown ?? null,
      ownPassword: data.ownPassword ?? null, ownPasswordSkipped: data.ownPasswordSkipped ?? null, overwrote: data.overwrote.length,
    });
  }
  return { ok: true };
}

/**
 * 엣지가 덮은 장비 가운데 일괄 변경이 바꾼 iDRAC 이 있으면 원장에 거부 표지를 남긴다(원장은 중앙에만 있다). 대역 밖의 주소는 버린다(엣지가 다른 서버의 표지를 세우지 못하게) · 계정은 이 잡에 실어 보낸 것만 견준다.
 * 엣지 회신에는 스캔을 시작한 때가 없다(소요 시간은 있지만 회신이 늦게 · 여러 번 만에 올 수 있어 거꾸로 셀 수 없다). 그래서 **잡을 만든 때**를 쓴다 — 어떤 스캔 시작보다 앞이고, 엣지가 다시 가져가도(takenAt 이 바뀐다)
 *   그대로다. 잡을 만든 뒤에 바꾼 장비를 이 스캔이 대역 값으로 로그인했다면 그 로그인은 바꾸기 전의 일이므로 표시하지 않는다(시작 모습을 모르는 구버전 엣지가 등록부를 덮었어도 원장의 값은 맞다).
 * 결과 처리를 기다리게 하지 않는다 — 실패는 콘솔에 남긴다(표지가 없어도 그 서버의 수집기가 멈추면 정책 준수 현황이 따로 안다).
 */
function markEdgeOverwrites(j, list) {
  let allowed; try { allowed = new Set(expandIpList(j.action === 'register' ? (j.found || []).map((f) => f?.ip).join('\n') : j.ips).ips); } catch { return; }
  const mine = list.filter((x) => allowed.has(x.ip)); if (!mine.length) return;
  const raw = j.rangeId ? getScanRangeRaw(j.rangeId) : null;
  import('../pwrotate/idracLink.js').then((m) => m.noteScanOverwrites(mine, [{ username: j.username || raw?.username, password: j.password || raw?.password }, j.ilo || raw?.ilo || null], { agent: j.agent, since: (ip) => j.foundAt?.get(ip) || j.createdAt }))
    .catch((e) => console.warn(`[central] idrac-scan-result: 원장 표시 실패(${j.agent}) — ${String(e?.code || e?.message || e).slice(0, 120)}`));
}

/** reqId 의 배정 agent(소유권 판정용). 없으면 빈 문자열 — reqId 는 예측가능해 결과/진행 위조 주입 방지에 쓴다. */
export function agentOfReq(reqId) {
  const j = jobs.get(String(reqId || ''));
  return j ? String(j.agent || '') : '';
}

/** UI가 결과 폴링 — { state: pending|running|done|error|unknown, agent, ...result }. */
export function getIdracScanResult(reqId) {
  gc();
  const j = jobs.get(reqId);
  if (!j) return { state: 'unknown' };
  return { state: j.state, agent: j.agent, takenAt: j.takenAt || null, progress: j.progress || null, ...(j.result || {}) };
}

/**
 * 잡 하나의 세부 로그(이벤트 타임라인 + 진단) — '스캔 현황' 로그창용. 비밀번호 미포함.
 * 진단(hints): 멈춘 것처럼 보일 때 어디를 봐야 하는지 서버가 판정해 함께 내려준다.
 */
export function getIdracScanJobLog(reqId, opts = {}) {
  gc();
  const j = jobs.get(reqId);
  if (!j) return { ok: false, reason: '잡을 찾을 수 없습니다(완료 후 10분이 지나 정리됐을 수 있음).' };
  const now = Date.now();
  const lastPoll = agentLastScanPoll(j.agent);
  // 이 에이전트가 '수집 서버(원격)'로 등록돼 있는지(id/이름, 소문자). 등록·정상인데 폴링만
  // 없으면 방향이 반대인 '스캔 폴링(엣지→중앙)' 미설정이 원인일 가능성이 크다.
  const collectorSet = opts.collectors instanceof Set ? opts.collectors : null;
  const agentKey = String(j.agent || '').trim().toLowerCase();
  const isRegisteredCollector = collectorSet ? collectorSet.has(agentKey) : false;
  const hints = [];
  let remedy = null;   // v2.440: 구체적 조치 카드(대기 + 폴링 없음일 때)
  // v2.621(감사 EDGE-01): 같은 에이전트의 앞선 잡이 진행 중이면(진행 보고 60초 이내) 이 잡은 **순서를 기다리는 것**이다 —
  //   엣지는 잡을 하나씩 처리하고 그동안 폴하지 않으므로 '폴링하지 않습니다' 는 틀린 원인이다.
  const ahead = j.state === 'pending'
    ? [...jobs.values()].find((x) => x !== j && x.state === 'running' && x.dispatch !== 'push' && agentKeyOf(x) === agentKey
      && now - Math.max(x.takenAt || 0, x.progress?.at || 0) <= 60_000)
    : null;
  if (ahead) {
    const pos = 1 + [...jobs.values()].filter((x) => x !== j && x.state === 'pending' && agentKeyOf(x) === agentKey && (x.createdAt || 0) <= (j.createdAt || 0)).length;
    hints.push({ level: 'info', msg: `에이전트 '${j.agent}'가 앞선 잡(${ahead.reqId}, 진행 ${ahead.progress?.scanned || 0}/${ahead.progress?.total || 0})을 처리 중입니다 — 엣지는 잡을 하나씩 처리하므로 그 잡이 끝나면 이 잡을 인출합니다(대기 순번 ${pos}).` });
  } else if (j.state === 'pending') {
    if (!lastPoll) {
      hints.push({ level: 'error', msg: `에이전트 '${j.agent}'의 잡 인출 폴링 기록이 없습니다 — 엣지 포탈이 꺼져 있거나 AGENT_NAME 불일치, CENTRAL_URL/CENTRAL_TOKEN 미설정일 수 있습니다.` });
      // 다른 이름으로 폴링 중인 에이전트가 있으면 AGENT_NAME 불일치를 바로 짚어준다(가장 흔한 원인).
      const others = recentPollingAgents(30_000);
      if (isRegisteredCollector) {
        // 수집 서버로는 등록·정상인데 스캔 폴링만 없는 전형적 케이스 — 방향 차이를 명확히 설명.
        hints.push({ level: 'warn', msg: `'${j.agent}'는 수집 서버(원격)로 등록되어 있습니다(중앙이 엣지에서 수집 = 중앙→엣지 PULL). 하지만 위임 스캔은 반대로 엣지가 중앙으로 '폴링'해야 동작합니다(엣지→중앙). 수집이 정상이어도 스캔 폴링은 별개이므로, 엣지 포탈에 CENTRAL_URL(중앙 주소)과 CENTRAL_TOKEN이 설정·재시작됐는지 확인하세요. 엣지 로그에 '[idrac-scan-agent] started (central=…, name=${j.agent})'가 보여야 합니다.` });
      }
      if (others.length) hints.push({ level: 'warn', msg: `현재 폴링 중인 에이전트: ${others.join(', ')} — 이 잡은 '${j.agent}'용인데 그 이름으로는 폴링이 없습니다. 엣지의 AGENT_NAME이 '${j.agent}'와 일치하는지(대소문자 무관) 확인하세요.` });
      else hints.push({ level: 'warn', msg: '현재 중앙에 폴링하는 에이전트가 하나도 없습니다 — 엣지 프로세스 미기동, CENTRAL_URL 미설정, 또는 네트워크/토큰 문제일 수 있습니다.' });
      // v2.440: 원인 설명에서 멈추지 않고 **확인 명령·수정 절차·검증 방법·바로 갈 화면**까지 만든다
      // (사용자 요구 '해결방법을 구체적으로 화면에 표시'). 판정은 순수 모듈(scanRemedy)에 둔다.
      remedy = buildPendingRemedy({
        agent: j.agent, pollingAgents: others, isRegisteredCollector,
        deployTarget: opts.deployTarget || null,
      });
    }
    else if (now - lastPoll > 30_000) hints.push({ level: 'warn', msg: `에이전트가 ${Math.round((now - lastPoll) / 1000)}초째 폴링하지 않습니다(정상 주기 5초) — 엣지 포탈 상태/네트워크를 확인하세요.` });
    else hints.push({ level: 'info', msg: '에이전트는 정상 폴링 중이며 곧 잡을 인출합니다.' });
  }
  // v2.440: PUSH 실패(오류 종결)도 조치 카드를 만든다 — 상태코드마다 원인이 갈리는데
  // 화면에는 한 줄 오류만 남아 사용자가 토큰부터 뒤지곤 했다(실제로는 401=구버전).
  if (j.state === 'error' && j.result?.error) {
    remedy = buildPushErrorRemedy({
      agent: j.agent, httpStatus: j.result.httpStatus || 0, error: j.result.error, collectorUrl: j.edgeUrl || '',
    });
  }
  if (j.state === 'running') {
    if (j.dispatch === 'push') {
      // PUSH는 중앙이 엣지에 동기 요청 → 결과 반영까지 진행 보고가 없다(정상). 장시간이면 대역이 큰 것.
      hints.push({ level: 'info', msg: `중앙→엣지 직접 전송(PUSH)으로 실행 중입니다 — 엣지가 대역을 스캔하고 결과를 회신할 때까지 대기합니다(대역이 크면 수십 초~수 분). 엣지 폴링 설정은 필요 없습니다.` });
    } else {
      const progAt = j.progress?.at || j.takenAt || j.createdAt;
      if (now - progAt > 60_000) hints.push({ level: 'warn', msg: `진행 보고가 ${Math.round((now - progAt) / 1000)}초째 없습니다 — 엣지에서 스캔이 멈췄거나(재시작 등) 결과 회신이 유실됐을 수 있습니다. 엣지 포탈 로그(journalctl)에서 [idrac-scan-agent]를 확인하세요.` });
      if (lastPoll && now - lastPoll > 60_000) hints.push({ level: 'warn', msg: `에이전트의 중앙 폴링도 ${Math.round((now - lastPoll) / 1000)}초째 끊겼습니다 — 엣지 프로세스 중단/네트워크 단절 가능성이 큽니다.` });
    }
  }
  return {
    ok: true,
    reqId: j.reqId,
    agent: j.agent,
    action: j.action || 'scan',
    datacenterId: j.datacenterId || '',
    vcenterId: j.vcenterId || '',
    ips: j.ips || '', // 스캔 대상 대역(관리자 로그창 — 어떤 대역이 멈췄는지 식별용)
    state: j.state,
    createdAt: j.createdAt || null,
    takenAt: j.takenAt || null,
    doneAt: j.doneAt || null,
    agentLastPoll: lastPoll,
    progress: j.progress ? { ...j.progress } : null,
    result: j.result ? { ...j.result, found: undefined, foundCount: j.result.foundCount || 0 } : null,
    hints,
    remedy,
    events: [...(j.events || [])],
  };
}

/**
 * 진행 중·최근 위임 스캔/등록 잡 목록(민감정보 제외). '스캔 현황' 패널이 어디서든 진행을 확인하게 한다.
 * 최신순 정렬. 비밀번호/IP 원문은 노출하지 않고 요약만.
 */
export function listIdracScanJobs() {
  gc();
  const out = [];
  for (const j of jobs.values()) {
    out.push({
      reqId: j.reqId,
      agent: j.agent,
      action: j.action || 'scan',
      datacenterId: j.datacenterId || '', // '대상' 칸에 표시할 스캔 대상 법인(DataCenter)
      vcenterId: j.vcenterId || '',
      state: j.state,
      progress: j.progress ? { scanned: j.progress.scanned || 0, total: j.progress.total || 0, found: j.progress.found || 0, at: j.progress.at || null } : null,
      result: j.result ? { foundCount: j.result.foundCount || 0, registered: j.result.registered || 0, scanned: j.result.scanned || 0, error: j.result.error || null, durationMs: j.result.durationMs || null } : null,
      createdAt: j.createdAt || null,
      takenAt: j.takenAt || null,
      doneAt: j.doneAt || null,
    });
  }
  out.sort((a, z) => (z.createdAt || 0) - (a.createdAt || 0));
  return out;
}

// 폴링 트래픽이 없어도(엣지가 인출만 하고 사라진 경우) 만료 claim이 재수확되도록 주기 실행.
const reapTimer = setInterval(() => { try { reapClaims(); } catch { /* */ } }, 30_000);
reapTimer.unref?.();

/** v2.610: iLO 계정 정규화 — 둘 다 있을 때만 객체, 아니면 null(= iLO 스캔 안 함). */
function iloOrNull(ilo) {
  const u = String(ilo?.username ?? '').trim();
  const p = typeof ilo?.password === 'string' ? ilo.password : '';
  return (u && p) ? { username: u, password: p } : null;
}
const iloKey = (ilo) => (ilo ? `${ilo.username}\u0001${ilo.password}` : '');

/**
 * v2.610: 스캔 결과에서 HPE 대수를 뽑는다(아는 필드만, 숫자만).
 *  - hpeDetected : 서비스 루트로 HPE 로 판별된 대수(로그인 성패 무관). v2.610 미만 엣지는 이 값이 없어
 *    **미지원 목록 중 vendor=hpe 개수**로 센다 — 목록 상한(200)이 있어 하한이므로 hpeDetectedApprox 로 밝힌다.
 *  - hpeFound    : iLO 계정으로 로그인해 발견(등록 대상)한 대수.
 */
export function hpeCountsOf(data) {
  // v2.611: numOrNull — 정제본은 없는 필드를 null 로 싣는다. 예전 `Number(v)` 는 null 을 0 으로 읽어 구버전 엣지 회신에서
  //   hpeDetected 가 '정확히 0' 이 되고 미지원 목록 폴백(하한)이 영원히 안 돌았다(Number(null)===0 — 아홉 번째).
  const n = (v) => { const x = numOrNull(v); return x != null && x >= 0 ? Math.floor(x) : null; };
  const out = { hpeFound: n(data?.hpeFound) ?? 0, iloEnabled: data?.iloEnabled === true };
  const det = n(data?.hpeDetected);
  if (det != null) { out.hpeDetected = det; out.hpeDetectedApprox = false; }
  else {
    const list = Array.isArray(data?.unsupported) ? data.unsupported : [];
    out.hpeDetected = list.filter((u) => u && typeof u === 'object' && u.vendor === 'hpe').length;
    out.hpeDetectedApprox = Boolean(data?.unsupportedTruncated) || (n(data?.unsupportedCount) ?? 0) > list.length;
  }
  return out;
}

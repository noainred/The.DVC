/**
 * Arista CloudVision(CVP) 수집 화면 라우트(v2.608) — 특수기능 'CVP 네트워크 스위치'(도구 키 `cvp`).
 *
 * 접근 규약(SAN 스위치·스토리지와 같다):
 *  - 조회: `requirePerm('tools')` + **전체 범위 계정만**(CVP 는 vCenter 귀속이 없는 인프라라 범위 계정에 나눌 축이 없다 — v2.525 규약).
 *    비-admin 에는 관리 주소(CVP host·장비 관리 IP·계정명)를 비우고 `addressHidden` 으로 밝힌다(v2.599 AUTHZ-2599-03 기준).
 *  - '지금 수집': requireRole('admin','operator') + tools(상태 변경 — requirePerm 만으로는 역할을 보지 않는다 — v2.590 D1).
 *  - 등록부 CRUD·연결 테스트·설정: adminOnly(자격증명) + 감사로그(비밀 미기재).
 *  - 연결 테스트가 저장 비밀을 물려받으면 **host·계정·인증 방식을 저장값으로 고정**한다(v2.480 — 저장 비밀이 요청자 호스트로 가지 않게).
 */
import { heavyJson, heavyKey } from '../../cvp/heavyGate.js';   // v3.42: 무거운 조회 동시 상한 + 같은 조회 합류
import { createYielder } from '../../util/timeSlice.js';
import { isDemoGuest } from '../../auth/demoGuest.js';
import { requireRole, requirePerm } from '../../auth/auth.js';
import { isAdminReq, maskPollerStatus, scrubHosts } from '../../auth/addressMask.js';
import { logAudit } from '../../audit.js';
import { fullScopeOnlyWith } from '../admin/shared.js';
import { knownAgentNames } from '../../central/knownAgents.js';
import { listServers, getServer, getServerWithSecret, saveServer, deleteServer, agentKeyEq, registryWriteRefusal, registryLoadError } from '../../cvp/registry.js';
import { registryMark } from '../settingsUnreadMark.js';   // 128회차: 등록부를 못 읽은 동안의 빈 목록은 '등록 없음' 이 아니다
import { loadSettings, saveSettings, cvpSettingsLoadError, LIMITS } from '../../cvp/settings.js';
import { cvpPollerStatus, pollCvpOnce, isPollerBusy, testServerConnection } from '../../cvp/poller.js';
import { getStatus, dropStatus } from '../../cvp/store.js';
import * as cdb from '../../cvp/db.js';
import { partsSummary, bgpSummary, devicePower as cvpDevicePower, powerSupplies } from '../../cvp/parse.js'; // v2.647: devicePower · v2.741 DEV-03: powerSupplies
import { edgeCvpStatuses, edgeCvpSummary, edgeVersionOf, classifyCvpEdge, MIN_CVP_EDGE_VERSION } from '../../central/cvpEdge.js';
import { allCollectorStatus } from '../../collector/state.js'; // v2.613 CONTRACT2613-04: 엣지 버전 게이트
import { requestCvpCollect, hasPendingCvpRequest, recentCvpCollectDrops } from '../../cvp/collectRequests.js';
import { secretProvided } from '../../util/secretCarry.js';
import { capStr } from '../../util/capStr.js';
import { listDatacenters } from '../../datacenter/store.js';
import { pickAgent, pickDatacenter } from '../../cvp/formChoices.js';
import { buildCvpOverview, corpResolver, freshnessBounds, RECENT_EVENTS_MAX, rowOwnerOf } from '../../cvp/overview.js'; // v2.645 · v2.732(B2-02): 담당 판정 공용
// v2.740(감사 F-03): '지금 값' 판정(장비 확인 불가 + 부품 낡음)은 cvp/confirm.js 하나 — 전체 소비 전력(power/total.js)도 같은 함수를 쓴다.
import { cvpDeviceConfirm, cvpPartsStaleReason } from '../../cvp/confirm.js';
import { runCvpFaultScan, cvpFaultScanStatus } from '../../cvp/faultScan.js';   // v2.640 ③ 장애 전이 판정(중앙)
import { previewParse, PREVIEW_KINDS, PREVIEW_TEXT_MAX } from '../../cvp/preview.js'; // v2.640 ② 파서 시험(왕복 0)
import { buildPortMap, summaryRow, shortOf } from '../../cvp/portmap.js'; // v3.37 포트 구성도(판정 코어 — 웹은 그리기만)
import { csvLine, CSV_BOM } from '../../util/csv.js';
import { fileStamp, localStamp } from '../../util/dayKey.js';
import { isMockMode } from '../../mock/demo/flags.js'; // v2.708 데모(mock 전용)
import { cvpDemoActive, isDemoId as isDemoCvpId } from '../../mock/demo/cvp.js';
// v2.643: CSV·텍스트 가져오기/내보내기는 관리자 이상 + 'data.csv' 권한(super_admin 항상, admin 은 권한 설정에서 끌 수 있다).
const csvPerm = requirePerm('data.csv');

/**
 * v2.708: mock 모드에서 아직 이번 기동에 수집한 CVP 가 없으면 데모 시드 + 첫 수집을 바로 시작한다(폴러 첫 주기는 기동 45초 뒤).
 *   응답을 기다리게 하지 않는다 — 다음 새로고침부터 채워진다. 재진입은 pollCvpOnce 의 가드가 막는다.
 */
export function kickDemo() {
  if (!isMockMode() || isPollerBusy()) return;
  const servers = listServers();
  if (servers.length && servers.some((x) => getStatus(x.id))) return;
  pollCvpOnce({ trigger: 'demo' }).catch(() => {});
}

const adminOnly = requireRole('admin');
const writer = requireRole('admin', 'operator');
const toolsPerm = requirePerm('tools');
const fullScopeOnly = fullScopeOnlyWith('CVP 네트워크 스위치는 전체 범위(vCenter 제한 없는) 계정만 조회할 수 있습니다.');
// 6회차 A1: 파서 시험(parse-preview)만 읽기성 POST — 본문만 파싱(왕복 0 · 저장 0 · 저장 비밀 0)하는 혼자 쓰이는 진단이라 쓰기 범위 판정에서 뺀다(예외 목록 security-api.md).
const fullScopeReadPost = fullScopeOnlyWith('CVP 네트워크 스위치는 전체 범위(vCenter 제한 없는) 계정만 조회할 수 있습니다.', { readPost: true });
const DEVICE_LIST_MAX = 5000;
/** v2.641: CPU·메모리 '높음' 경계(%) — 웹 cvpText.SYS_HIGH_PCT 와 같은 값(테스트 대조). */
export const SYS_HIGH_PCT = 80;

/** 중앙 프로세스 기동 시각(silent 판정의 기준 — 보관분은 파일이라 재시작을 넘어 남지만 '기다렸다' 의 기준은 이번 기동이다). */
const CENTRAL_STARTED_AT = Date.now() - Math.round(process.uptime() * 1000);

/** 그 CVP 의 최근 수집 상태 — 중앙 직접이면 이 노드의 스토어, 엣지 위임이면 그 엣지의 보고. */
function statusOf(srv) {
  if (!String(srv.agent || '').trim()) {
    const st = getStatus(srv.id);
    return st ? { ...pickStatus(st), source: 'central' } : { pending: true, ok: null, source: 'central', note: '이번 기동 뒤 아직 수집하지 않았습니다' };
  }
  // v2.611(CEN2611-02): 대소문자만 다른 보관분이 여럿이면(구버전 중앙이 남긴 것) **가장 최근에 push 한 것** — 삽입 순서로 고르면
  //   옛 정상 행이 현재 오류를 가렸다(재현).
  const st = pickEdgeStatus(edgeCvpStatuses(), srv);
  if (st) return { ...pickStatus(st), source: 'edge', pushedAt: st.pushedAt ?? null };
  // v2.613(CONTRACT2613-04): 보고가 없는 이유를 나눈다 — 구버전(업그레이드) / 버전 미상(수집 서버 연결) / silent(엣지 로그) / 첫 보고 대기.
  //   예전에는 전부 '보고가 아직 없습니다'(= 기다리면 된다)였다. 문장은 웹 `cvpText.serverState` 가 kind 로 만든다.
  const edgeVersion = edgeVersionOf(srv.agent, allCollectorStatus());
  const kind = classifyCvpEdge({ edgeVersion, sinceMs: CENTRAL_STARTED_AT, intervalMs: loadSettings().intervalMs });
  return { pending: true, ok: null, source: 'edge', kind, edgeVersion, minEdgeVersion: MIN_CVP_EDGE_VERSION, note: `엣지(${srv.agent})의 보고가 아직 없습니다` };
}
/** 엣지 보고 중 그 CVP·담당(대소문자 무시)에 맞는 것 — 여럿이면 pushedAt 이 가장 늦은 것(순수 — 테스트 고정). */
export function pickEdgeStatus(list, srv) {
  return (Array.isArray(list) ? list : []).filter((x) => x && x.cvpId === srv.id && agentKeyEq(x.agent, srv.agent))
    .reduce((best, x) => (!best || (Number(x.pushedAt) || 0) > (Number(best.pushedAt) || 0) ? x : best), null);
}

/**
 * 장비 행 → KPI 합계(순수 — 테스트 고정). v2.611(WEB2611-02): BGP·포트를 **읽지 못한 장비 수**도 센다 —
 *   예전엔 조용히 건너뛰어 'down 0' 이 '전부 확인했다' 처럼 보였다.
 */
/**
 * v2.720(감사 B1-02)·v2.732(감사 B2-03): 장비 KPI 의 확인 불가 판정(cvpDeviceConfirm)과 부품 값의 '지금 값이 아닌 이유'(cvpPartsStaleReason)는
 *   v2.740(감사 F-03)에 cvp/confirm.js 로 올렸다 — 전체 소비 전력(power/total.js)이 같은 함수를 쓴다. 여기서는 가져다 쓰고 예전 이름으로 다시 내보낸다.
 * CVP_STALE_REASONS 는 그 함수가 내는 사유 코드 목록이고 웹 문구 표(cvpPowerText.js CVP_STALE_REASON_TEXT)와 1:1 이다(웹 테스트가 이 소스를 읽어 대조한다).
 */
export { cvpDeviceConfirm, cvpPartsStaleReason };
export const CVP_STALE_REASONS = Object.freeze(['parts-stale', 'stale', 'never', 'not-streaming', 'telemetry-failed']);
function emptyStaleBy() { return Object.fromEntries(CVP_STALE_REASONS.map((k) => [k, 0])); }

/**
 * @param {object[]} rows DB 장비 행
 * @param {{now?:number, intervalMs?:number, partsEveryMs?:number}} [opts] v2.720(감사 B1-02): 주면 확인 불가 장비를 합산에서 빼고
 *   `unconfirmed`·`unconfirmedBy` 로 따로 센다(라우트는 언제나 준다). 주지 않으면 예전 합산(신선도 판정 없음 — 순수 합산 시험용).
 */
export function cvpTotals(rows, opts = null) {
  const totals = { devices: 0, streaming: 0, partsFault: 0, partsWarn: 0, partsUnknown: 0, partsUnread: 0, bgpDown: 0, bgpStateUnknown: 0, bgpUnread: 0, bgpEmpty: 0, portsDown: 0, portsNoLink: 0, portsUnread: 0, portsEmpty: 0,
    cpuHigh: 0, memHigh: 0, sysUnread: 0, cpuMax: null, memMax: null,
    unconfirmed: 0, unconfirmedBy: { never: 0, stale: 0, 'not-streaming': 0, 'telemetry-failed': 0 }, partsStale: 0, notStreaming: 0 };
  for (const d of Array.isArray(rows) ? rows : []) {
    if (!d || typeof d !== 'object') continue;
    totals.devices++;
    const c = opts ? cvpDeviceConfirm(d, opts) : { unconfirmed: null, partsStale: false };
    // v2.721(감사 R2-03): '스트리밍 아님' 은 notStreaming(= unconfirmedBy['not-streaming']) 뿐이다 — 낡음·기록 없음·텔레메트리 실패로 빠진
    //   장비를 장비 − 스트리밍 중 뺄셈으로 '스트리밍 아님' 에 넣지 않게 화면(cvpText.streamingMeta)이 이 필드를 읽는다.
    if (c.unconfirmed) {
      totals.unconfirmed++; totals.unconfirmedBy[c.unconfirmed] = (totals.unconfirmedBy[c.unconfirmed] || 0) + 1;
      if (c.unconfirmed === 'not-streaming') totals.notStreaming++;
      continue;
    }
    if (d.streaming === true) totals.streaming++;
    else if (!opts && d.streaming === false) totals.notStreaming++; // 신선도 판정 없는 순수 합산(시험용)도 같은 뜻을 지킨다
    const p = c.partsStale ? null : partsSummary(d.partsList);
    if (c.partsStale) totals.partsStale++;
    else if (p) { totals.partsFault += p.fault; totals.partsWarn += p.warn; totals.partsUnknown += p.unknown; } else totals.partsUnread++;
    if (d.bgpPeers) { const b = bgpSummary(d.bgpPeers); totals.bgpDown += b.down; totals.bgpStateUnknown += b.stateUnknown || 0; } else totals.bgpUnread++; // v2.630 A2-03: 모르는 상태는 down 이 아니다
    if (d.ports) { totals.portsDown += d.ports.down; totals.portsNoLink += d.ports.noLink || 0; } else totals.portsUnread++; // v2.630 A2-02
    // v2.641: 빈 응답(경로에 값 없음)으로 못 읽은 장비는 따로 센다 — '형식을 못 읽음' 과 조치가 다르다.
    if (!d.bgpPeers && d.info?.bgpEmpty) totals.bgpEmpty++;
    if (!d.ports && d.info?.portsEmpty) totals.portsEmpty++;
    // v2.641 ③: CPU·메모리 — 80% 이상을 '높음' 으로 센다(임계는 화면 문구와 같은 값). 못 읽은 장비는 sysUnread.
    if (d.cpuPct == null && d.memPct == null) totals.sysUnread++;
    if (d.cpuPct != null) { if (d.cpuPct >= SYS_HIGH_PCT) totals.cpuHigh++; totals.cpuMax = Math.max(totals.cpuMax ?? 0, d.cpuPct); }
    if (d.memPct != null) { if (d.memPct >= SYS_HIGH_PCT) totals.memHigh++; totals.memMax = Math.max(totals.memMax ?? 0, d.memPct); }
  }
  return totals;
}

function pickStatus(st) {
  return {
    ok: st.pending ? null : st.ok === true, pending: st.pending === true, collectedAt: st.collectedAt ?? null, lastAttemptAt: st.lastAttemptAt ?? null,
    durationMs: st.durationMs ?? null, deviceCount: st.deviceCount ?? null, error: st.error ?? null, authStopped: st.authStopped || null,
    usedPaths: st.usedPaths || {}, missing: st.missing || {}, seenFields: st.seenFields || {}, truncated: st.truncated || null, cvpVersion: st.cvpVersion || '',
    ...(st.dbUnavailable ? { dbUnavailable: true } : {}),
    ...(st.partsDueUnread ? { partsDueUnread: true, partsNotTried: Number.isFinite(st.partsNotTried) ? st.partsNotTried : null } : {}), // v2.612 RECENT2612-01
    ...(st.pruneHeld && typeof st.pruneHeld === 'object' ? { pruneHeld: st.pruneHeld } : {}),
    ...(st.samples && typeof st.samples === 'object' ? { samples: st.samples } : {}), // v2.640 ②: 원문 표본(라우트가 admin 에게만 싣는다)
    ...(Array.isArray(st.probes) ? { probes: st.probes } : {}), // v2.641: 경로 탐색 표본(admin 만 — stripSamples 가 뺀다)
    ...(Object.hasOwn(st, 'events') ? { events: st.events } : {}), // v2.641 ④: 이벤트 요약(null = 못 읽음)
    // v2.940(C-③ 남긴 것 · 반증 M-1): EndpointLocation 주기 요약 — 수와 열거값뿐(주소 없음). 예전에는 이 화이트리스트에 없어 화면이 늘 '—' 였다.
    ...(st.endpoints && typeof st.endpoints === 'object' ? { endpoints: st.endpoints } : {}),
  };
}

/** v2.640 ②: 원문 표본은 호스트명·IP·오류 본문이 그대로 들어간다 — 비-admin 응답에서는 통째로 뺀다(가림이 아니라 제거). */
function stripSamples(st) {
  if (!st || typeof st !== 'object' || (!st.samples && !st.probes)) return st;
  const { samples, probes, ...rest } = st; // v2.641: 경로 탐색 표본도 같은 등급(원문 응답 — 관리 IP·피어 IP 가 들어 있다)
  return { ...rest, samplesHidden: true };
}

/** v2.640 ①(AUTHZ2611-06): BGP 피어 주소는 장비 관리 주소와 같은 등급으로 본다 — 비-admin 에는 비운다(화면은 '—'). */
function maskPeers(peers, admin) {
  if (admin || !Array.isArray(peers)) return peers;
  return peers.map((p) => (p && typeof p === 'object' ? { ...p, peer: '' } : p));
}

/*
 * 등록부 담당과 맞는 행만(엣지가 바뀌었는데 옛 엣지 행이 남은 경우를 거짓으로 섞지 않게) — v2.732(감사 B2-02): 판정은
 *   cvp/overview.js rowBelongs·rowOwnerOf 하나다(Overview 카드·전체 소비 전력이 같은 함수를 쓴다 — 이 파일에 사본을 두지 말 것).
 */

/**
 * v3.42(버그 점검 1회차 A3-F1): 비관리자 MLAG 문자열(도메인 · 피어 링크 · 로컬 인터페이스) 가림 — 그 값이 실리는 응답 전부(장비 목록 · 상세 · 포트 구성도 · 이중화)가
 *   이 함수 하나를 쓴다. 예전에는 /tools/cvp/redundancy 만 가려 형제 세 경로로 원문이 나갔다.
 */
export function maskMlag(ms, admin, hosts = []) {
  if (admin || !ms || typeof ms !== 'object') return ms;
  const mk = (v) => (v == null ? v : maskErrText(String(v), hosts));
  return { ...ms, domain: mk(ms.domain), peerLink: mk(ms.peerLink), localIntf: mk(ms.localIntf) };
}
function publicInfo(info, admin) {
  if (!info) return null;
  if (admin) return info;
  const { mac, ...rest } = info;   // 관리 식별자 등급
  return rest.mlagStatus ? { ...rest, mlagStatus: maskMlag(rest.mlagStatus, false, listServers().map((x) => x.host)) } : rest;
}

function publicDevice(d, admin, confirm = null) {
  return {
    // v2.720(감사 B1-02): 화면의 필터 KPI(cvpText.totalsFromDevices)가 같은 판정을 쓰도록 서버 판정 결과를 싣는다(판정은 한 벌).
    ...(confirm ? { unconfirmed: confirm.unconfirmed, partsStale: confirm.partsStale } : {}),
    key: d.key, cvpId: d.cvpId, agent: d.agent, hostname: d.hostname, model: d.model, serial: d.serial,
    mgmtIp: admin ? d.mgmtIp : '', eosVersion: d.eosVersion, streaming: d.streaming,
    parts: partsSummary(d.partsList), partsAt: d.partsAt,
    bgp: d.bgpPeers ? bgpSummary(d.bgpPeers) : null,
    ports: d.ports, collectedAt: d.collectedAt, telemetry: d.telemetry,
    // v2.641 ②③: CPU·메모리 최신값(못 읽으면 null) · 개요(비-admin 에는 MAC 을 뺀다 — 관리 식별자 등급)
    cpuPct: d.cpuPct ?? null, memPct: d.memPct ?? null, sysAt: d.sysAt ?? null,
    info: publicInfo(d.info, admin),
  };
}

function maskServer(s, admin) {
  if (admin) return s;
  return { ...s, host: '', username: '' };
}

/**
 * v2.620(SEC2620-03): 비-admin 응답의 오류 문구에서 주소를 가린다. poller 는 maskPollerStatus 를 거치는데
 * servers[].status.error·edges[].error(엣지 원문 최대 1,000자)는 원문 그대로였다 — 특히 리다이렉트 사유는
 * Location 의 출처(등록부에 없는 주소일 수 있다)를 싣는다. 등록 주소는 표식으로, 그 밖의 URL·IPv4 는 일반 표식으로.
 */
export function maskErrText(v, hosts = []) {
  if (typeof v !== 'string' || !v) return v;
  return scrubHosts(v, hosts)
    .replace(/\bhttps?:\/\/[^\s,)'"]{1,300}/g, '(주소 가림)')
    // v3.42(버그 점검 2회차 A3-F1): 끝 조건은 '숫자 · 점+숫자' 가 아닐 때 — 예전 (?![\d.]) 는 문장 끝 마침표가 붙은 '10.1.1.1.' 을 가리지 않았다.
    .replace(/(?<![\d.])\d{1,3}(?:\.\d{1,3}){3}(?!\d|\.\d)/g, '(주소 가림)')
    .replace(IPV6_CAND, (m) => (isIpv6Like(m) ? '(주소 가림)' : m));
}

/**
 * v3.47(결정 D-1 — 사용자 선택 '권고'): LLDP 이웃 포트 ID 가 **MAC 모양**이면(서버 NIC MAC — 스위치는 인터페이스 이름을 준다) 비-admin 에게 가린다.
 *   장비 MAC · chassisId 와 같은 등급. 인터페이스 이름(Ethernet1 · vmnic0 · eth0)은 그대로. 위치 찾기의 MAC 은 v3.64 부터 비관리자에게 가린다(사용자 2026-12-02 — 칸 단위 가림 `routes/api/cvpNet.js maskLocateMacs` · 이 함수는 쓰지 않는다).
 *   호스트 상세 업링크 근거(hostSan net-uplinks)도 쓰지 않는다 — 같은 화면 NIC 표가 그 호스트 NIC MAC 을 이미 보인다(같은 사용자 · 같은 값).
 *   모든 반복에 상한(콜론 · 하이픈 6마디 · 점 3마디 · 맨 12자리) — 선형. 글자 길이도 먼저 자른다.
 */
// 5회차 A3(추정 → 반영): 4-4-4 하이픈(화웨이 · H3C · HPE Comware) · 콜론의 앞자리 0 생략(0:50:56:a:bb:cc)도 MAC 이다. 하이픈 2자리 표기는 앞자리 생략을 받지 않는다(판 번호 '4-27-4-1-2-3' 류를 가리지 않게).
const MAC_TOKEN = /(?<![0-9a-f][:.-])\b(?:(?:[0-9a-f]{1,2}:){5}[0-9a-f]{1,2}|(?:[0-9a-f]{2}-){5}[0-9a-f]{2}|(?:[0-9a-f]{4}\.){2}[0-9a-f]{4}|(?:[0-9a-f]{4}-){2}[0-9a-f]{4}|[0-9a-f]{12})\b(?![:.-][0-9a-f])/gi;   // 앞뒤로 마디가 더 붙은 것(8바이트 WWN 등)은 MAC 이 아니다
/**
 * 수정 검토 V5: 새 표기(4-4-4 하이픈 · 콜론 앞자리 생략)는 MAC 아닌 값과 겹친다 — 십진수만인 4-4-4('1588-1234-5678' 전화 · 날짜 꼴)와
 *   십진수만이면서 한 자리 마디가 있는 콜론 표기('1:1:1:1:1:1' 슬롯 경로)는 MAC 으로 보지 않는다. 16진 글자가 섞인 4-4-4('dc01-a001-b002')는 MAC 과 구별할 수 없어 가린다(가리는 쪽).
 */
function looksMac(m) {
  if (/^\d{4}-\d{4}-\d{4}$/.test(m)) return false;
  if (/^[\d:]+$/.test(m) && m.includes(':') && m.split(':').some((x) => x.length === 1)) return false;
  return true;
}
/** 글자 전체가 MAC 하나인가(maskMacText 와 같은 표기 · 같은 looksMac 판정 — 위치 찾기 · 경로 추적의 '키가 시스템 MAC 인 장비' 판정 하나 · v3.64 반증 NL2). */
const MAC_EXACT = /^(?:(?:[0-9a-f]{1,2}:){5}[0-9a-f]{1,2}|(?:[0-9a-f]{2}-){5}[0-9a-f]{2}|(?:[0-9a-f]{4}\.){2}[0-9a-f]{4}|(?:[0-9a-f]{4}-){2}[0-9a-f]{4}|[0-9a-f]{12})$/i;
export function isMacString(v) {
  const s = typeof v === 'string' ? v.trim() : '';
  return s.length >= 12 && s.length <= 17 && MAC_EXACT.test(s) && looksMac(s);
}
/** MAC 글자 → 12자리 소문자(콜론 앞자리 생략도 채운다). MAC 이 아니면 null — 표기가 달라도 같은 MAC 인지 비교할 때(v3.64 반증 NL3). */
export function macHex(v) {
  if (!isMacString(v)) return null;
  const s = v.trim().toLowerCase();
  if (s.includes(':')) return s.split(':').map((x) => x.padStart(2, '0')).join('');
  return s.replace(/[^0-9a-f]/g, '');
}
export function maskMacText(v) {
  if (typeof v !== 'string' || !v) return v;
  return v.slice(0, 4000).replace(MAC_TOKEN, (m) => (looksMac(m) ? '(MAC 가림)' : m));
}
/**
 * 5회차 A3-F1 · F2: LLDP 에서 온 글자(시스템 이름 · 포트 ID · 포트 설명)는 **주소 가림 + MAC 가림** 둘 다 — 화면마다 따로 걸어 포트 구성도 · 토폴로지는 IP 모양 포트 ID 를,
 *   포트 구성도는 MAC 모양 시스템 이름을 원문으로 냈다(전후 비교만 둘 다 걸었다). LLDP 글자를 싣는 응답은 이 함수 하나로.
 */
export function maskLldpText(v, hosts = []) {
  if (typeof v !== 'string' || !v) return v;
  return maskMacText(maskErrText(v, hosts));
}
/** 5회차 A3-F3: 글자 안의 MAC 가운데 own(12자리 소문자 집합)에 없는 것만 가린다 — 호스트 업링크 근거에서 그 호스트 NIC 가 아닌 MAC(이름이 겹친 다른 호스트)을 숨긴다. */
export function maskForeignMacs(v, own = new Set()) {
  if (typeof v !== 'string' || !v) return v;
  return v.slice(0, 4000).replace(MAC_TOKEN, (m) => {
    if (!looksMac(m)) return m;
    const parts = m.toLowerCase().split(/[:.-]/);
    const hex = parts.length === 6 ? parts.map((x) => x.padStart(2, '0')).join('') : parts.join('');
    return own.has(hex) ? m : '(MAC 가림)';
  });
}

/**
 * v2.769(점검 R4-D5-2): IPv6 리터럴 후보 — 앞뒤가 영숫자·밑줄·콜론(앞은 점도)이 아닌 곳에서 시작·끝나는 '16진수 0~4자 + 콜론' 2~7회 + 16진수 0~4자.
 * 모든 반복에 상한이 있고 lookbehind 가 영숫자·콜론 연속의 **첫 글자**에서만 시작을 허용하므로 시작점마다 상수 시도(선형 — 정규식 규약).
 * 시각('12:30:45')·MAC 은 후보가 될 수 있어 isIpv6Like 로 '::' 축약이 있거나 콜론 7개(완전 표기)인 것만 가린다.
 */
const IPV6_CAND = /(?<![0-9A-Za-z_:.])(?:[0-9A-Fa-f]{0,4}:){2,7}[0-9A-Fa-f]{0,4}(?![0-9A-Za-z_:])/g;
function isIpv6Like(m) {
  if (!/[0-9A-Fa-f]/.test(m)) return false; // '::' 만(16진수 없음)은 주소가 아니다
  if (m.includes('::')) return true;
  let colons = 0; for (const ch of m) if (ch === ':') colons++;
  return colons === 7;
}

/**
 * v2.769(점검 R4-D5-2): 비-admin BGP 장애 라벨 — 피어 부분을 통째로 '(주소 가림)' 으로 바꾸고 VRF 만 남긴다(maskPeers 와 같은 등급).
 * 예전에는 maskErrText(IPv4·URL·등록 주소만)를 거쳐 IPv6 피어('2001:db8::1 (default)')가 그대로 나갔다(cvp.md '세 응답 전부' 위반).
 * 라벨 = faults.js bgpObservation 의 `${peer} (${vrf})`(vrf 없으면 peer), faultKey = `bgp:${vrf||'default'}|${peer}` — 둘을 대조해
 * VRF 를 정확히 고른다(정규식 없음 — faultKey 는 256자 상한). 대조가 안 되면 VRF 도 빼고 '(주소 가림)' 만(지어내지 않는다).
 */
export function maskBgpLabel(f, hosts = []) {
  const label = typeof f?.label === 'string' ? f.label : '';
  const fk = typeof f?.faultKey === 'string' && f.faultKey.startsWith('bgp:') ? f.faultKey.slice(4, 4 + 512) : null;
  if (fk != null && label) {
    for (let i = fk.indexOf('|'); i >= 0; i = fk.indexOf('|', i + 1)) {
      const vrf = fk.slice(0, i); const peer = fk.slice(i + 1);
      if (label === `${peer} (${vrf})`) return `(주소 가림) (${maskErrText(vrf, hosts)})`;
      if (vrf === 'default' && label === peer) return '(주소 가림)';
    }
  }
  return '(주소 가림)';
}

/**
 * v2.682(감사 R3S-06): 장비 상세의 포트 목록 — 비-admin 은 포트 MAC 을 빼고(장비 MAC `info.mac` 을 publicDevice 가
 * 빼는 것과 같은 '관리 식별자 등급') 포트 설명은 주소를 가린다(설명에는 피어 호스트명·IP 가 흔하다).
 * null(포트를 못 읽음)은 그대로 둔다 — 빈 배열로 바꾸면 '포트 0개' 라는 거짓이 된다.
 */
export function maskDevicePorts(ports, admin, hosts = []) {
  if (admin || !Array.isArray(ports)) return ports;
  return ports.map((p) => {
    if (!p || typeof p !== 'object') return p;
    const { mac, ...rest } = p;
    return { ...rest, desc: maskErrText(rest.desc, hosts) };
  });
}

/**
 * v2.621(감사 RECENT-07): 비-admin 응답의 servers[].status 에서 **주소가 실릴 수 있는 문자열 칸 전부**를 가린다.
 *   v2.620 은 status.error 만 가렸는데 status.missing 의 값도 같은 사유 문구다 — 텔레메트리·인벤토리 경로가 리다이렉트되면
 *   `…실패(HTTP 302 → https://출처)`·`경로: 리다이렉트 사유` 를 싣고(cvp/client.js), 토큰 모드에서는 인벤토리가 첫 요청이라
 *   error 는 가려져도 missing.inventory 로 같은 출처(등록 주소)가 원문 그대로 나갔다. authStopped.reason 도 같은 계열이다.
 */
export function maskStatusText(st, hosts = []) {
  if (!st || typeof st !== 'object') return st;
  const out = { ...st, error: maskErrText(st.error, hosts) };
  if (st.missing && typeof st.missing === 'object') {
    out.missing = Object.fromEntries(Object.entries(st.missing).map(([k, v]) => [k, maskErrText(v, hosts)]));
  }
  if (st.authStopped && typeof st.authStopped === 'object') out.authStopped = { ...st.authStopped, reason: maskErrText(st.authStopped.reason, hosts) };
  return out;
}

export function registerCvp(api) {

api.get('/tools/cvp', toolsPerm, fullScopeOnly, async (req, res) => {
  kickDemo();
  const admin = isAdminReq(req);
  const settings = loadSettings();
  const servers = listServers();
  const { rows, unavailable } = await cdb.listDeviceRows();
  const mine = rows.filter(rowOwnerOf(servers));
  const totals = cvpTotals(mine, { now: Date.now(), intervalMs: settings.intervalMs }); // v2.720(감사 B1-02)
  const poller = cvpPollerStatus();
  const hosts = servers.map((s) => s.host);
  res.json({
    enabled: settings.enabled || cvpDemoActive(servers), settings, ...(cvpDemoActive(servers) ? { demo: true } : {}),
    poller: admin ? poller : maskPollerStatus(poller, servers.map((s) => s.host)),
    servers: servers.map((s) => {
      const st = statusOf(s);
      return { ...maskServer(s, admin), status: admin || !st ? st : stripSamples(maskStatusText(st, hosts)), pendingRequest: hasPendingCvpRequest(s.id) };
    }),
    totals,
    // v2.640 ③: 열린 장애 개수 + 마지막 판정 — 화면 KPI 와 '장애 이력' 카드가 쓴다. DB 불가면 counts 가 unavailable 을 말한다.
    faults: await cdb.faultCounts().catch((e) => ({ unavailable: true, error: capStr(e?.message, 200) })),
    faultScan: faultScanView(cvpFaultScanStatus()),
    orphanRows: rows.length - mine.length,
    edges: admin ? edgeCvpSummary() : edgeCvpSummary().map((e) => ({ ...e, error: maskErrText(e.error, hosts) })),
    collectDrops: recentCvpCollectDrops(),
    ...(unavailable ? { dbUnavailable: true } : {}),
    ...(admin ? { db: await cdb.dbStats() } : { addressHidden: true }),
    ...registryMark(registryLoadError()),   // 128회차
  });
});

api.get('/tools/cvp/devices', toolsPerm, fullScopeOnly, async (req, res) => {
  kickDemo();
  const admin = isAdminReq(req);
  const cvpId = typeof req.query.cvpId === 'string' && req.query.cvpId ? req.query.cvpId : null;
  const q = capStr(typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '', 128);
  const servers = listServers();
  const { rows, unavailable } = await cdb.listDeviceRows({ cvpId });
  let list = rows.filter(rowOwnerOf(servers));
  if (q) list = list.filter((d) => [d.hostname, d.model, d.serial, d.eosVersion, d.key, ...(admin ? [d.mgmtIp] : [])].some((x) => String(x || '').toLowerCase().includes(q)));
  const omitted = Math.max(0, list.length - DEVICE_LIST_MAX);
  // v2.645: 법인(= 그 CVP 서버에 지정한 DataCenter) — 화면의 법인·모델 칩이 쓴다. 지정이 없으면 corpId '' ('법인 미지정').
  const corpOf = corpResolver(servers, dcList());
  const confOpts = { now: Date.now(), intervalMs: loadSettings().intervalMs }; // v2.720(감사 B1-02)
  res.json({
    devices: list.slice(0, DEVICE_LIST_MAX).map((d) => { const c = corpOf(d.cvpId); return { ...publicDevice(d, admin, cvpDeviceConfirm(d, confOpts)), corpId: c.corpId, corpName: c.corpName, ...(c.missing ? { corpMissing: true } : {}) }; }),
    omitted, ...(unavailable ? { dbUnavailable: true } : {}), ...(admin ? {} : { addressHidden: true }),
  });
});

/**
 * v2.645 — CVP Overview: 관리 상태·법인별 상태·모델·EOS 버전·신선도·법인별 트래픽 합·최근 장애 전이를 한 번에(판정은 cvp/overview.js).
 *   장비·엣지 왕복 0(중앙 DB 최신값만). 화면은 폴링하지 않는다(마운트 1회 + 새로고침). 법인 = CVP 서버에 지정한 DataCenter.
 */
api.get('/tools/cvp/overview', toolsPerm, fullScopeOnly, async (req, res) => {
  kickDemo();
  const admin = isAdminReq(req);
  const settings = loadSettings();
  const servers = listServers();
  const hosts = servers.map((s) => s.host);
  const { rows, unavailable } = await cdb.listDeviceRows();
  const own = rowOwnerOf(servers);
  const devices = rows.filter(own);
  const { staleMs } = freshnessBounds(settings.intervalMs);
  const [faults, traffic, events, faultEvents, usage] = await Promise.all([
    cdb.listOpenFaults().catch(() => ({ rows: [], unavailable: true })),
    cdb.trafficByDevice({ staleMs }).catch(() => ({ rows: [], unavailable: true })),
    cdb.listEvents({ sinceMs: 24 * 3600_000, limit: 2000 }).catch(() => ({ events: [], unavailable: true })),
    cdb.recentFaultEvents({ sinceMs: 7 * 86_400_000, limit: RECENT_EVENTS_MAX * 20 }).catch(() => ({ rows: [], unavailable: true })),
    cdb.portUsage({ limit: 1, staleMs, keep: own }).catch(() => ({ counts: null, unavailable: true })),
  ]);
  const ov = buildCvpOverview({
    devices, servers, datacenters: dcList(), intervalMs: settings.intervalMs, highPct: SYS_HIGH_PCT,
    openFaults: (faults.rows || []).filter(own), traffic: (traffic.rows || []).filter(own),
    events: (events.events || []).filter(own), eventsTruncated: events.truncated === true,
  });
  const corpOf = corpResolver(servers, dcList());
  const nameOf = new Map(servers.map((s) => [String(s.id), s.name || s.id]));
  const recent = (faultEvents.rows || []).filter(own).slice(0, RECENT_EVENTS_MAX).map((f) => {
    const c = corpOf(f.cvpId);
    const base = { at: f.at, event: f.event, state: f.state, prevState: f.prevState, kind: f.kind, label: f.label, detail: f.detail, closeReason: f.closeReason,
      cvpId: f.cvpId, deviceKey: f.deviceKey, deviceName: f.deviceName, cvpName: nameOf.get(String(f.cvpId)) || f.cvpId, corpId: c.corpId, corpName: c.corpName };
    return admin ? base : { ...base, detail: maskErrText(base.detail, hosts), label: f.kind === 'bgp' ? maskBgpLabel(f, hosts) : base.label };
  });
  res.json({
    ...ov, enabled: settings.enabled || cvpDemoActive(servers), ...(cvpDemoActive(servers) ? { demo: true } : {}),
    servers: servers.length,
    serverStates: servers.map((s) => { const st = statusOf(s); return { id: s.id, name: s.name || s.id, ok: st?.ok ?? null, pending: st?.pending === true, collectedAt: st?.collectedAt ?? null }; }),
    portUsage: usage.counts || null, highPct: SYS_HIGH_PCT,
    recentFaults: recent,
    unavailable: {
      devices: !!unavailable, faults: !!faults.unavailable, traffic: !!traffic.unavailable, events: !!events.unavailable,
      faultEvents: !!faultEvents.unavailable, portUsage: !!usage.unavailable,
    },
    ...(admin ? {} : { addressHidden: true }),
  });
});

api.get('/tools/cvp/device', toolsPerm, fullScopeOnly, async (req, res) => {
  const admin = isAdminReq(req);
  const cvpId = typeof req.query.cvpId === 'string' ? req.query.cvpId : '';
  const key = typeof req.query.key === 'string' ? req.query.key : '';
  const srv = cvpId ? getServer(cvpId) : null;
  if (!srv || !key) return res.status(404).json({ ok: false, reason: '없는 장비입니다.' });
  const agents = await cdb.agentsForDevice(cvpId, key);
  const agent = String(srv.agent || '').trim() ? agents.find((a) => agentKeyEq(a, srv.agent)) : (agents.includes(cdb.LOCAL_AGENT) ? cdb.LOCAL_AGENT : undefined);
  if (agent === undefined) return res.status(404).json({ ok: false, reason: '수집된 장비 정보가 없습니다.' });
  const det = await cdb.deviceDetail(agent, cvpId, key);
  if (!det) return res.status(404).json({ ok: false, reason: '수집된 장비 정보가 없습니다.' });
  // v2.621(감사 RECENT-07): 장비 상세도 같은 status.missing 을 싣는다 — 목록과 같은 가림(형제 경로).
  const st0 = statusOf(srv);
  const hosts = listServers().map((x) => x.host);
  const st = admin ? st0 : maskStatusText(st0, hosts);
  // v2.645: 이 장비의 열린 장애 · 장애 전이 이력(30일) · 이벤트(7일, 장비 식별자 = 시리얼·장비 키) — 한 화면에서 이력을 보게.
  //   전부 중앙 DB(장비 왕복 0). BGP 라벨·상세·이벤트 본문은 비-admin 에 주소를 가린다(/tools/cvp/faults·/events 와 같은 규칙).
  const maskF = (f) => (admin ? f : { ...f, detail: maskErrText(f.detail, hosts), label: f.kind === 'bgp' ? maskBgpLabel(f, hosts) : f.label, faultKey: f.kind === 'bgp' ? '(가림)' : f.faultKey });
  const HIST_MAX = 100;
  const [of, fe, ev] = await Promise.all([
    cdb.listOpenFaults({ agent, cvpId }).catch(() => ({ rows: [], unavailable: true })),
    cdb.recentFaultEvents({ agent, cvpId, deviceKey: key, sinceMs: 30 * 86_400_000, limit: HIST_MAX + 1 }).catch(() => ({ rows: [], unavailable: true })),
    cdb.listEvents({ agent, cvpId, sinceMs: 7 * 86_400_000, limit: 2000 }).catch(() => ({ events: [], unavailable: true })),
  ]);
  const ids = new Set([det.device.serial, det.device.key].filter(Boolean).map((x) => String(x).toLowerCase()));
  const devOpen = (of.rows || []).filter((f) => f.deviceKey === key).map(maskF);
  const devFaultEv = (fe.rows || []).filter((f) => f.deviceKey === key);
  const devEv = (ev.events || []).filter((e) => (Array.isArray(e.devices) ? e.devices : []).some((d) => ids.has(String(d).toLowerCase())));
  const corp = corpResolver(listServers(), dcList())(cvpId);
  res.json({
    device: { ...publicDevice(det.device, admin), corpId: corp.corpId, corpName: corp.corpName },
    cvpName: srv.name || srv.id,
    history: {
      openFaults: devOpen,
      // v2.680(감사 B-04): 장비 키로 SQL 에서 고른다 — CVP 단위 상한 뒤에 거르면 그 장비 이력이 조용히 잘렸다.
      // v2.681(감사 R2A-03): HIST_MAX+1 건만 읽으므로 생략 개수는 모른다 — 숫자(언제나 1)를 지어내지 않고 '더 있음' 만 싣는다.
      faultEvents: devFaultEv.slice(0, HIST_MAX).map(maskF), faultEventsOmitted: devFaultEv.length > HIST_MAX ? null : 0,
      faultEventsMore: devFaultEv.length > HIST_MAX,
      events: devEv.slice(0, HIST_MAX).map((e) => (admin ? e : { ...e, title: maskErrText(e.title, hosts), desc: maskErrText(e.desc, hosts) })),
      eventsOmitted: Math.max(0, devEv.length - HIST_MAX),
      // 이벤트는 CVP 단위 최근 2,000건 안에서 이 장비를 고른다 — 넘치면 7일 전부를 본 것이 아니다(화면이 밝힌다).
      eventsScanTruncated: ev.truncated === true,
      faultDays: 30, eventDays: 7,
      unavailable: !!(of.unavailable || fe.unavailable || ev.unavailable),
    },
    parts: det.device.partsList,
    ports: maskDevicePorts(det.ports, admin, hosts),
    bgp: det.device.bgpPeers ? { peers: maskPeers(det.device.bgpPeers, admin), summary: bgpSummary(det.device.bgpPeers) } : null,
    partsMissingKinds: det.device.extra?.partsMissingKinds || [],
    usedPaths: st.usedPaths || {}, missing: st.missing || {}, seenFields: st.seenFields || {},
    // v2.640 ②: 그 CVP 의 종류별 원문 표본(첫 장비의 응답 앞부분) — admin 만. 장비마다 다르지 않다(표본은 CVP 단위).
    ...(admin ? { samples: st0.samples || null, probes: st0.probes || null } : { addressHidden: true, samplesHidden: true }),
  });
});

// ── v3.37 포트 구성도(docs/design/cvp-port-map) — 전면 배치 · 포트별 연결 장비(설명 + LLDP) · 사용/예비 ─────────────────
/**
 * 장비 한 대의 포트 구성도. 판정은 cvp/portmap.js 하나(분류 · 근거 · 배치표). 장비 · 엣지 왕복 0(중앙 DB 최신값 · v2.924 LLDP 표 · 일 롤업).
 *   게이트는 형제 /tools/cvp/device 와 같다(tools + 전체 범위). 비-admin 은 설명 · LLDP 문자열의 주소를 가리고 chassisId(MAC)는 싣지 않는다 · MAC 모양 포트 ID 는 가린다(v3.47 D-1).
 */
api.get('/tools/cvp/portmap', toolsPerm, fullScopeOnly, async (req, res) => {
  kickDemo();
  const admin = isAdminReq(req);
  const cvpId = typeof req.query.cvpId === 'string' ? req.query.cvpId : '';
  const key = typeof req.query.key === 'string' ? req.query.key : '';
  const srv = cvpId ? getServer(cvpId) : null;
  if (!srv || !key) return res.status(404).json({ ok: false, reason: '없는 장비입니다.' });
  const agent = await agentFor(srv, cvpId, key);
  if (agent === undefined) return res.status(404).json({ ok: false, reason: '수집된 장비 정보가 없습니다.' });
  const det = await cdb.deviceDetail(agent, cvpId, key);
  if (!det) return res.status(404).json({ ok: false, reason: '수집된 장비 정보가 없습니다.' });
  const [ll, days, names] = await Promise.all([
    cdb.lldpForDevice(agent, cvpId, key).catch(() => ({ rows: [], read: false, at: null, failing: false, unavailable: true })),
    cdb.lastLinkDays(agent, cvpId, key).catch(() => ({ last: new Map(), since: null, unavailable: true })),
    cdb.deviceNameIndex().catch(() => ({ rows: [] })),
  ]);
  const switchNames = new Set((names.rows || []).map((r) => shortOf(r.hostname)).filter(Boolean));   // v3.42(3회차 반증 R8): 짧은 이름은 portmap.shortOf 하나(IP 이름은 통째로)
  const m = buildPortMap({ model: det.device.model, ports: det.ports, parts: det.device.partsList, lldp: ll.rows, lldpRead: ll.read, lastLink: days.last, switchNames });
  const hosts = listServers().map((x) => x.host);
  const mk = (v) => (admin || v == null ? v : maskErrText(v, hosts));
  const mkL = (v) => (admin || v == null ? v : maskLldpText(v, hosts));
  const corp = corpResolver(listServers(), dcList())(cvpId);
  res.json({
    device: { ...publicDevice(det.device, admin), corpId: corp.corpId, corpName: corp.corpName },
    cvpName: srv.name || srv.id,
    portsRead: m.portsRead, faceplate: m.faceplate, counts: m.counts, bySpeed: m.bySpeed,
    // 5회차 A3-F1 · F2: LLDP 에서 온 글자는 maskLldpText 하나(주소 + MAC) — 연결 장비 이름(device)도 LLDP 시스템 이름에서 올 수 있다.
    ports: m.ports ? m.ports.map((p) => ({ ...p, desc: mk(p.desc), device: mkL(p.device), lldp: p.lldp ? { ...p.lldp, sysName: mkL(p.lldp.sysName), portDesc: mkL(p.lldp.portDesc), portId: mkL(p.lldp.portId) } : null })) : null,
    xcvrRead: !!m.xcvrRead, partsAt: det.device.partsAt ?? null, collectedAt: det.device.collectedAt ?? null,
    lldp: { read: ll.read, at: ll.at, failing: !!ll.failing, ...(ll.unavailable ? { unavailable: true } : {}) },
    linkHistory: { since: days.since, ...(days.unavailable ? { unavailable: true } : {}) },
    ...(admin ? {} : { addressHidden: true }),
  });
});

/** 전 스위치 포트 여유 — 장비마다 사용 · 예비 · 확인 필요 · 꺼짐(LLDP 없이 분류만). 화면은 마운트 1회 + 새로고침(폴링 없음). */
  const PORTMAP_SUMMARY_PORTS_MAX = 200_000;
api.get('/tools/cvp/portmap/summary', toolsPerm, fullScopeOnly, async (req, res) => {
  kickDemo();
  const admin = isAdminReq(req);
  const servers = listServers();
  const own = rowOwnerOf(servers);
  return heavyJson(req, res, heavyKey('portmap-summary', admin), async (hx) => {
    const { rows, unavailable } = await cdb.listDeviceRows();
    hx.check();
    if (unavailable) return { status: 503, body: { ok: false, reason: '중앙 CVP DB 를 열지 못했습니다.' } };
    const devs = rows.filter(own);
    // v3.42(반증 C5): 포트 전량 한 번의 동기 조회 대신 장비별 PK 조회 + 시간 기준 양보(cdb.portRowsOf — 새 화면 라우트와 같은 함수 · 포트를 못 읽은 장비는 뺀다).
    const pr = await cdb.portRowsOf(devs, { limit: PORTMAP_SUMMARY_PORTS_MAX });
    hx.check();
    if (pr.unavailable) return { status: 503, body: { ok: false, reason: '중앙 CVP DB 를 열지 못했습니다.' } };
    const byDev = new Map();
    for (const r of pr.rows) {
      const k = `${r.agent}\u0000${r.cvpId}\u0000${r.key}`;
      if (!byDev.has(k)) byDev.set(k, []);
      byDev.get(k).push({ name: r.port, oper: r.oper, admin: r.admin, desc: r.desc, speedBps: r.speedBps });
    }
    const corpOf = corpResolver(servers, dcList());
    const byId = new Map(servers.map((x) => [x.id, x]));
    // v3.42(2회차 A4-F8): 장비마다 구성도 분류(summaryRow — 500대 45~100ms)를 시간 기준 양보로 나눈다.
    const list = []; const y = createYielder(15);
    for (const d of devs) {
      const ports = d.portsRead ? (byDev.get(`${d.agent}\u0000${d.cvpId}\u0000${d.key}`) || []) : null;
      const s = summaryRow({ model: d.model, ports, parts: d.partsList });
      const c = corpOf(d.cvpId);
      list.push({ cvpId: d.cvpId, key: d.key, hostname: d.hostname || d.key, model: d.model || '', corpId: c.corpId, corpName: c.corpName,
        cvpName: byId.get(d.cvpId)?.name || d.cvpId, portsRead: s.portsRead, counts: s.counts, spareHigh: s.spareHigh, spareSpeedUnknown: s.spareSpeedUnknown || 0, source: s.source || null });
      await y();
    }
    // 여유 부족 기준(예비 이 개수 이하) — 화면에 숫자를 박지 않고 이 값을 쓴다.
    return { body: { devices: list, lowSpareMax: 4, ...(pr.truncated ? { truncated: true, portsMax: PORTMAP_SUMMARY_PORTS_MAX } : {}), ...(admin ? {} : { addressHidden: true }) } };
  });
});

// ── v2.641 ③ CPU·메모리 추이 · ④ 이벤트 · ⑤ 포트 사용량 ──────────────────────────
/** 장비 행을 가진 agent 를 등록부 담당으로 고른다(port-series 와 같은 규칙). */
async function agentFor(srv, cvpId, key) {
  const agents = await cdb.agentsForDevice(cvpId, key);
  return String(srv.agent || '').trim() ? agents.find((a) => agentKeyEq(a, srv.agent)) : (agents.includes(cdb.LOCAL_AGENT) ? cdb.LOCAL_AGENT : undefined);
}
api.get('/tools/cvp/device-series', toolsPerm, fullScopeOnly, async (req, res) => {
  const cvpId = typeof req.query.cvpId === 'string' ? req.query.cvpId : '';
  const key = typeof req.query.key === 'string' ? req.query.key : '';
  const srv = cvpId ? getServer(cvpId) : null;
  if (!srv || !key) return res.status(404).json({ ok: false, reason: '없는 장비입니다.' });
  const agent = await agentFor(srv, cvpId, key);
  const s = loadSettings();
  if (agent === undefined) return res.json({ points: [], intervalMs: s.intervalMs, rawRetentionDays: s.rawRetentionDays });
  const hours = Math.max(1, Math.min(24 * 90, Math.floor(Number(req.query.hours)) || 24));
  const r = await cdb.devSeries({ agent, cvpId, key, hours });
  res.json({ ...r, intervalMs: s.intervalMs, rawRetentionDays: s.rawRetentionDays, highPct: SYS_HIGH_PCT });
});

/**
 * CVP 이벤트 목록(최신 순) + 기간 안 심각도별 개수. 이벤트 본문(description)에 장비 관리 IP·피어 IP 가 들어갈 수 있어
 *   비-admin 에는 주소를 가린다(maskErrText — 등록 주소 + 일반 IPv4·URL).
 */
api.get('/tools/cvp/events', toolsPerm, fullScopeOnly, async (req, res) => {
  const admin = isAdminReq(req);
  const servers = listServers();
  const cvpId = typeof req.query.cvpId === 'string' && req.query.cvpId ? req.query.cvpId : null;
  if (cvpId && !servers.some((x) => x.id === cvpId)) return res.status(404).json({ ok: false, reason: '없는 CVP 서버입니다.' });
  // v2.646: 'errors' = 오류 묶음(critical+error) — 이벤트 화면의 '오류' 칩(사용자 요청 '이벤트: 경고 · 오류').
  const sev = req.query.severity === 'errors' ? ['critical', 'error']
    : ['critical', 'error', 'warning', 'info', 'debug', 'unknown'].includes(req.query.severity) ? req.query.severity : null;
  const hours = Math.max(1, Math.min(24 * 30, Math.floor(Number(req.query.hours)) || 24));
  // v2.645: 법인 필터(?corp=<DataCenter id>, '' 는 '법인 미지정'). 그 법인의 CVP 서버들로 좁힌다 — 모르는 법인은 결과 0(전체로 넓히지 않는다).
  const corpOf = corpResolver(servers, dcList());
  const corpParam = typeof req.query.corp === 'string' ? capStr(req.query.corp, 128) : null;
  const cvpIds = corpParam == null ? null : servers.filter((x) => corpOf(x.id).corpId === corpParam).map((x) => x.id);
  const r = await cdb.listEvents({ cvpId, cvpIds, severity: sev, sinceMs: hours * 3600_000, limit: Math.floor(Number(req.query.limit)) || 500, byCvp: true });
  if (r.unavailable) return res.status(503).json({ ok: false, reason: '중앙 CVP DB 를 열지 못했습니다.' });
  const hosts = servers.map((x) => x.host);
  // 등록부 담당과 맞는 행만(옛 담당 엣지의 이벤트를 섞지 않는다 — rowBelongs 와 같은 규칙).
  const byId = new Map(servers.map((x) => [x.id, x]));
  const own = rowOwnerOf(servers); // v2.732(B2-02): 판정은 cvp/overview.js 하나
  // v2.643: 장비 식별자(시리얼·장비 키) → 호스트명·장비 키(상세 열기용). 등록부 담당 행만 쓴다(rowBelongs 와 같은 규칙).
  //   못 찾으면 원문 식별자를 그대로 둔다(호스트명을 지어내지 않는다 — refs 에 hostname 이 없다).
  const idx = new Map();
  for (const d of (await cdb.deviceNameIndex({ cvpId })).rows) {
    if (!own(d)) continue;
    const v = { key: d.key, hostname: d.hostname };
    for (const id of [d.serial, d.key]) { if (id) { const k = `${d.cvpId}\u0000${String(id).toLowerCase()}`; if (!idx.has(k)) idx.set(k, v); } }
  }
  const refsOf = (e) => (Array.isArray(e.devices) ? e.devices : []).map((id) => {
    const hit = idx.get(`${e.cvpId}\u0000${String(id).toLowerCase()}`);
    return hit ? { id: String(id), key: hit.key, hostname: hit.hostname || '' } : { id: String(id) };
  });
  const list = r.events.filter(own).map((e) => { const c = corpOf(e.cvpId); return { ...e, deviceRefs: refsOf(e), cvpName: byId.get(e.cvpId)?.name || e.cvpId, corpId: c.corpId, corpName: c.corpName, ...(admin ? {} : { title: maskErrText(e.title, hosts), desc: maskErrText(e.desc, hosts) }) }; });
  // v2.645: 법인별 심각도 개수(조회 기간·CVP 적용, 법인·심각도 필터 전) — 등록부 담당 행만. 법인 칩이 쓴다.
  const corpCounts = new Map();
  for (const x of (r.countsByCvp || [])) {
    if (!own(x)) continue;
    const c = corpOf(x.cvpId);
    const row = corpCounts.get(c.corpId) || { corpId: c.corpId, corpName: c.corpName, total: 0, bySeverity: {} };
    row.total += x.n; row.bySeverity[x.severity] = (row.bySeverity[x.severity] || 0) + x.n;
    corpCounts.set(c.corpId, row);
  }
  // 이벤트를 읽었는지(서버별 events 요약) — null 이면 '못 읽음', 없으면 '보고 없음'. 화면이 0건과 구분한다.
  const readState = servers.filter((x) => !cvpId || x.id === cvpId).map((x) => { const st = statusOf(x); return { cvpId: x.id, name: x.name || x.id, events: Object.hasOwn(st || {}, 'events') ? st.events : undefined, missing: admin ? (st?.missing?.events || null) : maskErrText(st?.missing?.events || null, hosts) }; });
  res.json({ events: list, counts: r.counts, corpCounts: [...corpCounts.values()], corp: corpParam, hours, ...(r.truncated ? { truncated: true, limit: r.limit } : {}), readState, retentionDays: cdb.EVENT_RETENTION_DAYS, ...(admin ? {} : { addressHidden: true }) });
});

/**
 * v2.646 — GBIC 광신호(수신 광량) 목록. 전 장비의 트랜시버 파트 중 DOM 을 읽은 것을 수신 광량 낮은 순으로 준다(중앙 DB 최신값 — 왕복 0).
 *   판정은 수집 시(parse.judgeOptics — 링크가 올라온 포트만) 끝나 있다. DOM 을 못 읽은 트랜시버·링크 없는 포트는 개수로 밝힌다.
 */
const OPTICS_MAX = 3000;
api.get('/tools/cvp/optics', toolsPerm, fullScopeOnly, async (req, res) => {
  const servers = listServers();
  const cvpId = typeof req.query.cvpId === 'string' && req.query.cvpId ? req.query.cvpId : null;
  if (cvpId && !servers.some((x) => x.id === cvpId)) return res.status(404).json({ ok: false, reason: '없는 CVP 서버입니다.' });
  const { rows, unavailable } = await cdb.listDeviceRows({ cvpId });
  if (unavailable) return res.status(503).json({ ok: false, reason: '중앙 CVP DB 를 열지 못했습니다.' });
  const corpOf = corpResolver(servers, dcList());
  const nameOf = new Map(servers.map((x) => [String(x.id), x.name || x.id]));
  const s = loadSettings();
  // v2.732(감사 B2-03): staleDevices·staleXcvr·staleBy = 부품 값이 지금 값이 아니어서 판정 KPI 에서 뺀 장비·트랜시버(나머지 칸은 지금 값만 센다).
  const counts = { xcvr: 0, present: 0, absent: 0, withDom: 0, noDom: 0, judged: 0, ok: 0, warn: 0, fault: 0, notLinked: 0, devicesNoXcvrRead: 0,
    staleDevices: 0, staleXcvr: 0, staleBy: emptyStaleBy() };
  const list = [];
  const confOpts = { now: Date.now(), intervalMs: s.intervalMs };
  for (const d of rows.filter(rowOwnerOf(servers))) {
    const parts = Array.isArray(d.partsList) ? d.partsList.filter((p) => p && p.kind === 'xcvr') : null;
    // v2.732(감사 B2-03): 수집이 낡았거나 부품 목록이 낡은 장비의 광량 판정은 '지금 장애' 가 아니다 — 판정 KPI 에서 빼고 행은 표지와 함께 남긴다
    //   (장애 판정 faults.observeDevice 도 같은 partsFresh 로 보류한다). 직전 판정은 lastRxState 로만 싣는다.
    const staleReason = cvpPartsStaleReason(d, confOpts);
    if (staleReason) {
      counts.staleDevices++; counts.staleBy[staleReason] = (counts.staleBy[staleReason] || 0) + 1;
      for (const p of parts || []) {
        counts.staleXcvr++;
        const o = p.optic && typeof p.optic === 'object' ? p.optic : null;
        if (p.state === 'absent' || (!p.dom && !o)) continue;
        const c = corpOf(d.cvpId);
        list.push({
          cvpId: d.cvpId, cvpName: nameOf.get(String(d.cvpId)) || d.cvpId, key: d.key, hostname: d.hostname || '', corpId: c.corpId, corpName: c.corpName,
          intf: o?.intf || null, part: p.name, state: p.state, rx: o?.rx ?? p.dom?.rxPower ?? null, tx: o?.tx ?? p.dom?.txPower ?? null,
          temperature: p.dom?.temperature ?? null, voltage: p.dom?.voltage ?? null, txBias: p.dom?.txBias ?? null,
          linked: o ? o.linked : null, judged: false, rxState: null, lastRxState: o?.judged ? (o.rxState || null) : null, basis: null, partsAt: d.partsAt,
          stale: true, staleReason,
        });
      }
      continue;
    }
    if (!parts) { counts.devicesNoXcvrRead++; continue; }
    for (const p of parts) {
      counts.xcvr++;
      if (p.state === 'absent') { counts.absent++; continue; }
      counts.present++;
      const o = p.optic && typeof p.optic === 'object' ? p.optic : null;
      if (!p.dom && !o) { counts.noDom++; continue; }
      counts.withDom++;
      if (o && o.judged) { counts.judged++; if (o.rxState && Object.hasOwn(counts, o.rxState)) counts[o.rxState]++; }
      else if (o && o.lanesPartial === true) counts.lanesPartial = (counts.lanesPartial || 0) + 1;   // v3.42(2회차 반증 R7): 링크 없음과 따로
      else if (o && !o.linked) counts.notLinked++;
      const c = corpOf(d.cvpId);
      list.push({
        cvpId: d.cvpId, cvpName: nameOf.get(String(d.cvpId)) || d.cvpId, key: d.key, hostname: d.hostname || '', corpId: c.corpId, corpName: c.corpName,
        intf: o?.intf || null, part: p.name, state: p.state, rx: o?.rx ?? p.dom?.rxPower ?? null, tx: o?.tx ?? p.dom?.txPower ?? null,
        temperature: p.dom?.temperature ?? null, voltage: p.dom?.voltage ?? null, txBias: p.dom?.txBias ?? null,
        linked: o ? o.linked : null, ...(o?.lanesPartial === true ? { lanesPartial: true } : {}), judged: !!o?.judged, rxState: o?.rxState || null, basis: o?.basis || null, partsAt: d.partsAt, stale: false,
      });
    }
  }
  // 수신 광량 낮은 순(판정한 것 먼저 — 링크 없는 포트의 낮은 값이 위를 덮지 않게), 값 없는 것은 뒤.
  list.sort((a, b) => (Number(b.judged) - Number(a.judged)) || ((a.rx ?? Infinity) - (b.rx ?? Infinity)));
  const omitted = Math.max(0, list.length - OPTICS_MAX);
  res.json({
    optics: list.slice(0, OPTICS_MAX), counts, thresholds: { warnDbm: s.xcvrRxWarnDbm, faultDbm: s.xcvrRxFaultDbm },
    ...(omitted ? { omitted, limit: OPTICS_MAX } : {}),
  });
});

/**
 * v2.647 — 네트워크 장비 소비전력(사용자 요청 '전체 네트워크 장비의 소비전력'). 장착된 PSU 의 입력 전력 합(parse.devicePower)을 장비별·법인별·
 *   모델별로 준다(중앙 DB 최신값 — 왕복 0). 합계는 **값을 읽은 장비만** 더하고, 못 읽은 장비는 사유별 개수로 밝힌다(0W 로 채우지 않는다).
 *   PSU 전력 필드 이름은 실장비 미확인 추정이다(parse.PSU_POWER_FIELDS).
 */
api.get('/tools/cvp/power', toolsPerm, fullScopeOnly, async (req, res) => {
  const servers = listServers();
  const cvpId = typeof req.query.cvpId === 'string' && req.query.cvpId ? req.query.cvpId : null;
  if (cvpId && !servers.some((x) => x.id === cvpId)) return res.status(404).json({ ok: false, reason: '없는 CVP 서버입니다.' });
  const { rows, unavailable } = await cdb.listDeviceRows({ cvpId });
  if (unavailable) return res.status(503).json({ ok: false, reason: '중앙 CVP DB 를 열지 못했습니다.' });
  const corpOf = corpResolver(servers, dcList());
  const nameOf = new Map(servers.map((x) => [String(x.id), x.name || x.id]));
  // v2.732(감사 B2-03): stale·staleBy = 부품(PSU) 값이 지금 값이 아니어서 합계에서 뺀 장비. 항등식 devices = read + stale + Σunread.
  const totals = { devices: 0, read: 0, partial: 0, watts: 0, capW: 0, capDevices: 0, unread: { partsNotRead: 0, noPsu: 0, noPowerField: 0 }, basis: { input: 0, output: 0, mixed: 0 },
    stale: 0, staleBy: emptyStaleBy() };
  const corps = new Map(); const models = new Map(); const devices = [];
  const confOpts = { now: Date.now(), intervalMs: loadSettings().intervalMs };
  for (const d of rows.filter(rowOwnerOf(servers))) {
    totals.devices++;
    const c = corpOf(d.cvpId);
    if (!corps.has(c.corpId)) corps.set(c.corpId, { corpId: c.corpId, corpName: c.corpName, ...(c.missing ? { missing: true } : {}), devices: 0, read: 0, partial: 0, watts: 0, stale: 0 });
    const cr = corps.get(c.corpId); cr.devices++;
    const model = String(d.model || '');
    if (!models.has(model)) models.set(model, { model, devices: 0, read: 0, watts: 0, stale: 0 });
    const mr = models.get(model); mr.devices++;
    const parts = Array.isArray(d.partsList) ? d.partsList : null;
    const pw = cvpDevicePower(parts);
    // v2.732(감사 B2-03): 며칠 전 PSU 값을 지금 소비전력으로 더하지 않는다 — 장비 KPI·Overview·장애 판정과 같은 신선도(partsFresh).
    //   행은 남기되 소비전력 칸은 비우고(watts null) 직전 값은 lastWatts 로만 싣는다.
    const staleReason = cvpPartsStaleReason(d, confOpts);
    if (staleReason) {
      totals.stale++; totals.staleBy[staleReason] = (totals.staleBy[staleReason] || 0) + 1;
      cr.stale++; mr.stale++;
      devices.push({
        cvpId: d.cvpId, cvpName: nameOf.get(String(d.cvpId)) || d.cvpId, key: d.key, hostname: d.hostname || '', model: d.model || '', corpId: c.corpId, corpName: c.corpName,
        watts: null, lastWatts: pw ? pw.watts : null, psus: pw ? pw.psus : null, psuRead: pw ? pw.read : null, partial: !!pw?.partial, basis: pw?.basis || null, capW: pw?.capW ?? null, partsAt: d.partsAt,
        stale: true, staleReason,
      });
      continue;
    }
    if (!pw) {
      // v2.741(감사 DEV-03): 슬롯 전원 항목만 있는 장비는 'PSU 없음' 이다 — 합산(devicePower)과 같은 PSU 목록으로 가른다.
      const psus = parts ? powerSupplies(parts).length : 0;
      totals.unread[!parts ? 'partsNotRead' : psus === 0 ? 'noPsu' : 'noPowerField']++;
    } else {
      totals.read++; totals.watts += pw.watts; totals.basis[pw.basis]++;
      if (pw.partial) totals.partial++;
      if (pw.capW != null) { totals.capW += pw.capW; totals.capDevices++; }
      cr.read++; cr.watts += pw.watts; if (pw.partial) cr.partial++;
      mr.read++; mr.watts += pw.watts;
    }
    devices.push({
      cvpId: d.cvpId, cvpName: nameOf.get(String(d.cvpId)) || d.cvpId, key: d.key, hostname: d.hostname || '', model: d.model || '', corpId: c.corpId, corpName: c.corpName,
      watts: pw ? pw.watts : null, psus: pw ? pw.psus : null, psuRead: pw ? pw.read : null, partial: !!pw?.partial, basis: pw?.basis || null, capW: pw?.capW ?? null, partsAt: d.partsAt,
      stale: false,
    });
  }
  devices.sort((a, b) => (b.watts ?? -1) - (a.watts ?? -1));
  const corpList = [...corps.values()].sort((a, b) => (a.corpId === '' ? 1 : 0) - (b.corpId === '' ? 1 : 0) || String(a.corpName).localeCompare(String(b.corpName), 'ko', { numeric: true }));
  const modelList = [...models.values()].map((m) => ({ ...m, avgW: m.read ? m.watts / m.read : null })).sort((a, b) => b.watts - a.watts);
  const LIMIT = 5000;
  res.json({ totals, corps: corpList, models: modelList, devices: devices.slice(0, LIMIT), ...(devices.length > LIMIT ? { omitted: devices.length - LIMIT, limit: LIMIT } : {}) });
});

/**
 * 포트 사용량 — 전 장비 포트를 사용률 높은 순으로(⑤). 사용률을 계산할 수 없는 포트는 사유별 개수로 밝힌다(0% 로 세지 않는다).
 * v2.732(감사 B3-04): 포트 설명(desc)은 사람이 입력하는 자유 문자열이라 피어 IP·관리 URL 이 흔하다 — 비-admin(operator 는 tools 를
 *   기본 보유)에는 장비 상세(maskDevicePorts — v2.682 R3S-06)와 **같은 가림**(maskErrText — 등록 주소 + 일반 IPv4·URL)을 쓰고
 *   `addressHidden` 으로 밝힌다. 예전에는 같은 설명이 장비 상세에서는 가려지고 이 화면에서는 원문으로 나갔다(형제 비대칭).
 */
api.get('/tools/cvp/port-usage', toolsPerm, fullScopeOnly, async (req, res) => {
  const admin = isAdminReq(req);
  const servers = listServers();
  const cvpId = typeof req.query.cvpId === 'string' && req.query.cvpId ? req.query.cvpId : null;
  if (cvpId && !servers.some((x) => x.id === cvpId)) return res.status(404).json({ ok: false, reason: '없는 CVP 서버입니다.' });
  const s = loadSettings();
  // 처리량이 '지금 값' 인지 — 수집 주기의 3배(최소 15분)보다 오래되면 순위에서 뺀다.
  const staleMs = Math.max(15 * 60_000, s.intervalMs * 3);
  const byId = new Map(servers.map((x) => [x.id, x]));
  const own = rowOwnerOf(servers); // v2.732(B2-02): 판정은 cvp/overview.js 하나
  const r = await cdb.portUsage({ cvpId, limit: Math.floor(Number(req.query.limit)) || 200, minUtil: Number(req.query.minUtil) || 0, staleMs, keep: own });
  if (r.unavailable) return res.status(503).json({ ok: false, reason: '중앙 CVP DB 를 열지 못했습니다.' });
  const hosts = servers.map((x) => x.host);
  const ports = r.ports.map((p) => ({ ...p, cvpName: byId.get(p.cvpId)?.name || p.cvpId, ...(admin ? {} : { desc: maskErrText(p.desc, hosts) }) }));
  res.json({ ports, counts: r.counts, staleMs, intervalMs: s.intervalMs, highPct: SYS_HIGH_PCT, ...(r.omitted ? { omitted: r.omitted, limit: r.limit } : {}), ...(admin ? {} : { addressHidden: true }) });
});

/** v2.640 ③: 판정 상태 → 화면 모양(주소 없음). */
function faultScanView(st) {
  const o = st && typeof st === 'object' ? st : {};
  return { at: o.at ?? null, reason: o.reason ?? null, devices: o.devices ?? null, opened: o.opened ?? null, updated: o.updated ?? null, closed: o.closed ?? null,
    held: o.held ?? null, notified: o.notified ?? null, durationMs: o.durationMs ?? null, error: o.error ?? null, unavailable: o.unavailable === true, pending: o.pending ?? 0, debounceMs: o.debounceMs ?? null };
}

/**
 * v2.640 ③ — 장애 이력: 열린 장애(보류 사유 포함) + 최근 전이 이벤트. 조회는 tools + 전체 범위(목록과 같다).
 * 비-admin 에는 detail(BGP 피어 주소가 들어간다)·오류 문구를 가린다.
 */
api.get('/tools/cvp/faults', toolsPerm, fullScopeOnly, async (req, res) => {
  const admin = isAdminReq(req);
  const cvpId = typeof req.query.cvpId === 'string' && req.query.cvpId ? req.query.cvpId : null;
  const days = Math.max(1, Math.min(365, Math.floor(Number(req.query.days)) || 30));
  const servers = listServers();
  const known = new Set(servers.map((s) => String(s.id)));
  const hosts = servers.map((s) => s.host);
  const nameOf = new Map(servers.map((s) => [String(s.id), s.name || s.id]));
  const mask = (f) => (admin ? f : { ...f, detail: maskErrText(f.detail, hosts), label: f.kind === 'bgp' ? maskBgpLabel(f, hosts) : f.label, faultKey: f.kind === 'bgp' ? '(가림)' : f.faultKey });
  let open = []; let events = []; let unavailable = false;
  try {
    const o = await cdb.listOpenFaults({ cvpId });
    const e = await cdb.recentFaultEvents({ sinceMs: days * 86_400_000, limit: 500, cvpId });
    if (o.unavailable || e.unavailable) unavailable = true;
    open = (o.rows || []).filter((f) => known.has(String(f.cvpId))).map((f) => mask({ ...f, cvpName: nameOf.get(String(f.cvpId)) || f.cvpId }));
    events = (e.rows || []).filter((f) => known.has(String(f.cvpId))).map((f) => mask({ ...f, cvpName: nameOf.get(String(f.cvpId)) || f.cvpId }));
  } catch (e) { unavailable = true; console.warn(`[cvp] 장애 이력 조회 실패: ${e.message}`); }
  const settings = loadSettings();
  res.json({
    open, events, days, unavailable,
    counts: await cdb.faultCounts().catch(() => ({ unavailable: true })),
    scan: faultScanView(cvpFaultScanStatus()),
    settings: { enabled: settings.enabled || cvpDemoActive(servers), faultAlerts: settings.faultAlerts === true, faultAlertsClosed: settings.faultAlertsClosed !== false, intervalMs: settings.intervalMs },
    ...(admin ? {} : { addressHidden: true }),
  });
});

/** v2.640 ③ — '지금 판정': 중앙 DB 의 최신값만 다시 판정한다(장비·엣지 왕복 0 — 연타해도 부하 없음). admin·operator. */
api.post('/tools/cvp/faults/scan', writer, toolsPerm, fullScopeOnly, async (req, res) => {
  try {
    const r = await runCvpFaultScan({ reason: 'manual' });
    logAudit({ user: req.user?.username, action: 'CVP 장애 판정 실행', target: 'cvp-faults', detail: `열림 ${r?.opened ?? '?'} · 변경 ${r?.updated ?? '?'} · 닫힘 ${r?.closed ?? '?'} · 보류 ${r?.held ?? '?'}` });
    res.json({ ok: true, result: faultScanView({ ...r, at: r?.at ?? Date.now() }) });
  } catch (e) { res.status(500).json({ ok: false, reason: capStr(e?.message, 300) }); }
});

/**
 * v2.640 ③ — 수동 닫기(adminOnly · 사유 필수 · 감사): 등록 삭제·담당 변경으로 관측이 사라진 장애는 자동으로 닫히지 않는다
 * (보고 부재 ≠ 고침 — v2.548 C5). 화면 문구가 '고쳐졌다는 뜻이 아니다' 를 적는다.
 */
api.post('/tools/cvp/faults/close', adminOnly, toolsPerm, fullScopeOnly, async (req, res) => {
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  const pick = (k, n) => (typeof b[k] === 'string' ? capStr(b[k], n) : '');
  const agent = typeof b.agent === 'string' ? capStr(b.agent, 128) : '';
  const cvpId = pick('cvpId', 128); const deviceKey = pick('deviceKey', 128); const faultKey = pick('faultKey', 256); const reason = pick('reason', 300);
  if (!cvpId || !deviceKey || !faultKey) return res.status(400).json({ ok: false, reason: 'cvpId·deviceKey·faultKey 가 필요합니다.' });
  if (!reason.trim()) return res.status(400).json({ ok: false, reason: '닫는 사유를 적어야 합니다(감사 기록).' });
  try {
    const r = await cdb.closeFaultManual({ agent, cvpId, deviceKey, faultKey, reason, user: req.user?.username || '' });
    if (r?.unavailable) return res.status(503).json({ ok: false, reason: '중앙 CVP DB 를 열지 못했습니다.' });
    const closed = Number(r?.closed || 0) > 0;
    logAudit({ user: req.user?.username, action: 'CVP 장애 수동 닫기', target: `${cvpId}/${deviceKey}/${faultKey}`, detail: `${closed ? '닫음' : '대상 없음'} · 사유: ${reason}` });
    if (!closed) return res.status(404).json({ ok: false, reason: '열린 장애가 없습니다(이미 닫혔거나 키가 다릅니다).' });
    res.json({ ok: true, closed: 1 });
  } catch (e) { res.status(500).json({ ok: false, reason: capStr(e?.message, 300) }); }
});

/**
 * v2.640 ② — 파서 시험(adminOnly): 관리자가 CVP 응답 원문을 붙여넣으면 이 포탈의 파서가 무엇을 읽는지 보여준다. **네트워크 왕복 0**,
 * 저장 0. 본문 상한은 express.json 기본(1MB) — 그보다 큰 응답은 앞부분만 붙여넣으라고 화면이 말한다(PREVIEW_TEXT_MAX 는 문자 기준).
 */
api.post('/tools/cvp/parse-preview', adminOnly, toolsPerm, fullScopeReadPost, (req, res) => {
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  const kind = typeof b.kind === 'string' ? b.kind : '';
  if (!PREVIEW_KINDS.includes(kind)) return res.status(400).json({ ok: false, reason: `kind 는 ${PREVIEW_KINDS.join('·')} 중 하나여야 합니다.`, kinds: PREVIEW_KINDS });
  const text = typeof b.text === 'string' ? b.text : '';
  if (!text.trim()) return res.status(400).json({ ok: false, reason: '응답 원문을 붙여넣으세요.' });
  res.json({ ok: true, kinds: PREVIEW_KINDS, textMax: PREVIEW_TEXT_MAX, preview: previewParse(kind, text) });
});

/**
 * v2.640 ④ — 장비 목록 CSV(목록 라우트와 같은 필터·같은 가림). 파일명은 ASCII(v2.519 규약) · 수식 가드(util/csv) · BOM.
 * 수치가 없으면 빈 칸(0 을 지어내지 않는다).
 */
api.get('/tools/cvp/devices.csv', csvPerm, toolsPerm, fullScopeOnly, async (req, res) => {
  const admin = isAdminReq(req);
  const cvpId = typeof req.query.cvpId === 'string' && req.query.cvpId ? req.query.cvpId : null;
  const q = capStr(typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '', 128);
  const servers = listServers();
  const nameOf = new Map(servers.map((s) => [String(s.id), s.name || s.id]));
  const { rows, unavailable } = await cdb.listDeviceRows({ cvpId });
  if (unavailable) return res.status(503).json({ ok: false, reason: '중앙 CVP DB 를 열지 못했습니다.' });
  let list = rows.filter(rowOwnerOf(servers));
  if (q) list = list.filter((d) => [d.hostname, d.model, d.serial, d.eosVersion, d.key, ...(admin ? [d.mgmtIp] : [])].some((x) => String(x || '').toLowerCase().includes(q)));
  const n = (v) => (v == null ? '' : v);
  const head = ['호스트명', '모델', '시리얼', '관리 주소', 'EOS', '스트리밍', '파트 정상', '파트 주의', '파트 장애', '파트 미확인', '빈 슬롯', '포트 up', '포트 down', '포트 전체', 'BGP established', 'BGP down', 'BGP 피어', 'CVP', '엣지', '수집 시각', '텔레메트리'];
  const lines = [csvLine(head)];
  for (const d of list) {
    const p = partsSummary(d.partsList); const bg = d.bgpPeers ? bgpSummary(d.bgpPeers) : null; const po = d.ports;
    lines.push(csvLine([d.hostname, d.model, d.serial, admin ? d.mgmtIp : '', d.eosVersion, d.streaming === true ? 'yes' : d.streaming === false ? 'no' : '',
      n(p?.ok), n(p?.warn), n(p?.fault), n(p?.unknown), n(p?.absent), n(po?.up), n(po?.down), n(po?.total), n(bg?.established), n(bg?.down), n(bg?.peers),
      nameOf.get(String(d.cvpId)) || d.cvpId, d.agent || '', localStamp(d.collectedAt), d.telemetry || '']));
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="cvp-devices-${fileStamp()}.csv"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(CSV_BOM + lines.join('\r\n') + '\r\n');
});

api.get('/tools/cvp/port-series', toolsPerm, fullScopeOnly, async (req, res) => {
  const cvpId = typeof req.query.cvpId === 'string' ? req.query.cvpId : '';
  const key = typeof req.query.key === 'string' ? req.query.key : '';
  const port = typeof req.query.port === 'string' ? req.query.port : '';
  const srv = cvpId ? getServer(cvpId) : null;
  if (!srv || !key || !port) return res.status(404).json({ ok: false, reason: '없는 포트입니다.' });
  const agents = await cdb.agentsForDevice(cvpId, key);
  const agent = String(srv.agent || '').trim() ? agents.find((a) => agentKeyEq(a, srv.agent)) : cdb.LOCAL_AGENT;
  if (agent === undefined) return res.json({ points: [], source: 'raw', intervalMs: loadSettings().intervalMs });
  const s = loadSettings();
  const hours = Math.max(1, Math.min(24 * 3650, Math.floor(Number(req.query.hours)) || 24));
  const r = await cdb.portSeries({ agent, cvpId, key, port, hours, rawRetentionDays: s.rawRetentionDays, intervalMs: s.intervalMs });
  res.json(r);
});

api.post('/tools/cvp/collect', writer, toolsPerm, fullScopeOnly, async (req, res) => {
  const only = typeof req.body?.cvpId === 'string' && req.body.cvpId ? req.body.cvpId : null;
  const servers = listServers().filter((s) => s.enabled !== false && (!only || s.id === only));
  if (only && !servers.length) return res.status(404).json({ ok: false, reason: '없는(또는 꺼진) CVP 서버입니다.' });
  const direct = servers.filter((s) => !String(s.agent || '').trim());
  const edge = servers.filter((s) => String(s.agent || '').trim());
  let busy = false;
  if (direct.length) {
    if (isPollerBusy()) busy = true;
    else pollCvpOnce({ manual: true, only: direct.map((s) => s.id), demoOnly: isDemoGuest(req.user), trigger: 'manual' }).catch((e) => console.warn(`[cvp] 수동 수집 실패: ${e.message}`));
  }
  let requested = 0;
  // v2.720(감사 R1-06): 데모 계정은 엣지 위임 서버에도 데모(mock-) 서버만 요청한다 — 사람이 등록한 위임 CVP 에 재수집을 걸면
  //   엣지가 다음 설정 pull 때 실제로 로그인한다(중앙 직접 수집만 demoOnly 로 막고 이 분기가 빠져 있었다). 뺀 대수는 밝힌다.
  const demoGuest = isDemoGuest(req.user);
  const edgeRun = demoGuest ? edge.filter((s) => isDemoCvpId(s.id)) : edge;
  const skippedNonDemo = edge.length - edgeRun.length;
  for (const s of edgeRun) { requestCvpCollect(s.id, s.agent); requested++; }
  logAudit({ user: req.user?.username, action: 'CVP 지금 수집', target: only || '(전체)', detail: `중앙 즉시 ${busy ? 0 : direct.length}대${busy ? '(진행 중이라 건너뜀)' : ''} · 엣지 요청 ${requested}대${skippedNonDemo ? ` · 데모 계정이라 엣지 요청 제외 ${skippedNonDemo}대` : ''}` });
  res.json({ ok: true, direct: busy ? 0 : direct.length, requested, ...(skippedNonDemo ? { skippedNonDemo } : {}), ...(busy ? { busy: true, directBusy: direct.length, reason: '이전 수집이 진행 중입니다 — 끝난 뒤 다시 누르세요' } : {}) }); // v2.743(감사 WEB-03): busy 면 시작하지 않은 중앙 직접 대수(directBusy) — direct 는 구버전 화면 호환으로 0
});

// ── 등록부(adminOnly — 자격증명) ────────────────────────────────────────────
api.get('/tools/cvp/servers', adminOnly, toolsPerm, fullScopeOnly, (_req, res) => {
  res.json({ servers: listServers(), agents: knownAgentNames(), datacenters: dcList(), ...registryMark(registryLoadError()) });   // 128회차: 표지
});

// DataCenter 목록 — 폼 드롭다운과 저장 검증이 같은 목록을 본다(v2.609).
function dcList() {
  try { return listDatacenters().map((d) => ({ id: String(d.id), name: String(d.name || d.id) })); } catch { return []; }
}

const saveRoute = (req, res) => {
  // 결정(78 남긴 것 ①): 등록부 읽기 오류 중에는 409(원본은 그대로 — 읽히면 다시 열린다). 읽지 못한 빈 목록으로 agent · 법인을 고르지 않게 맨 앞에서.
  const refused = registryWriteRefusal();
  if (refused) return res.status(409).json(refused);
  try {
    const input = { ...(req.body && typeof req.body === 'object' ? req.body : {}), ...(req.params.id ? { id: req.params.id } : {}) };
    // 담당 엣지·DataCenter 는 기존 목록의 표기로 맞추고, 목록에 없는 새 값은 거부한다(오타 방지 — v2.609).
    const prev = req.params.id ? getServer(req.params.id) : null;
    const ag = pickAgent(input.agent, knownAgentNames(), prev?.agent || '');
    if (ag.error) return res.status(400).json({ ok: false, reason: ag.error, field: 'agent' });
    const dc = pickDatacenter(input.datacenterId, dcList(), prev?.datacenterId || '');
    if (dc.error) return res.status(400).json({ ok: false, reason: dc.error, field: 'datacenterId' });
    input.agent = ag.value;
    input.datacenterId = dc.value;
    const saved = saveServer(input);
    logAudit({ user: req.user?.username, action: req.params.id ? 'CVP 서버 수정' : 'CVP 서버 등록', target: `${saved.name}(${saved.host})`,
      detail: `${saved.authMode}${saved.agent ? ` 엣지 ${saved.agent}` : ' 중앙 직접'}${saved.droppedSecrets ? ` · 접속 대상 변경으로 저장 비밀 폐기(${saved.droppedSecrets.join(',')})` : ''}` });
    res.json({ ok: true, server: saved });
  } catch (e) { res.status(400).json({ ok: false, reason: e.message }); }
};
api.post('/tools/cvp/servers', adminOnly, toolsPerm, fullScopeOnly, (req, res) => saveRoute(req, res));
api.put('/tools/cvp/servers/:id', adminOnly, toolsPerm, fullScopeOnly, (req, res) => saveRoute(req, res));

api.delete('/tools/cvp/servers/:id', adminOnly, toolsPerm, fullScopeOnly, async (req, res) => {
  const refused = registryWriteRefusal();   // 결정(78 남긴 것 ①): '없는 CVP 서버' 404 보다 먼저
  if (refused) return res.status(409).json(refused);
  const srv = getServer(req.params.id);
  if (!deleteServer(req.params.id)) return res.status(404).json({ ok: false, reason: '없는 CVP 서버입니다.' });
  dropStatus(req.params.id);
  try { await cdb.pruneDevices(cdb.LOCAL_AGENT, {}, { cvpIds: listServers().filter((s) => !String(s.agent || '').trim()).map((s) => s.id) }); } catch { /* 다음 주기 폴러가 다시 정리한다 */ }
  // v2.640 ③: 등록을 지우면 그 CVP 의 열린 장애도 지운다(관측이 영영 오지 않으므로 'missing' 보류로 남기면 화면에 유령이 된다). 이벤트 이력은 남긴다.
  try { await cdb.deleteFaultsFor(null, req.params.id); } catch (e) { console.warn(`[cvp] 삭제한 CVP 의 장애 행 정리 실패: ${e.message}`); }
  logAudit({ user: req.user?.username, action: 'CVP 서버 삭제', target: `${srv?.name || ''}(${req.params.id})` });
  res.json({ ok: true });
});

api.post('/tools/cvp/servers/:id/test', adminOnly, toolsPerm, fullScopeOnly, async (req, res) => {
  const saved = getServerWithSecret(req.params.id);
  if (!saved) return res.status(404).json({ ok: false, reason: '없는 CVP 서버입니다.' });
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  const mode = b.authMode === 'password' || b.authMode === 'token' ? b.authMode : saved.authMode;
  const newSecret = mode === 'password' ? secretProvided(b.password) : secretProvided(b.token);
  // 저장 비밀을 물려받으면 접속 대상(host·계정·인증 방식)을 저장값으로 고정한다(v2.480).
  const target = newSecret
    ? { ...saved, host: typeof b.host === 'string' && b.host.trim() ? b.host.trim() : saved.host, authMode: mode,
      username: typeof b.username === 'string' ? b.username.trim() : saved.username, verifyTls: typeof b.verifyTls === 'boolean' ? b.verifyTls : saved.verifyTls,
      ...(mode === 'password' ? { password: String(b.password) } : { token: String(b.token).trim() }) }
    : { ...saved, verifyTls: typeof b.verifyTls === 'boolean' ? b.verifyTls : saved.verifyTls };
  if (newSecret) {
    const { baseUrlOf } = await import('../../cvp/registry.js');
    const bu = baseUrlOf(target.host);
    if (bu.issue) return res.status(400).json({ ok: false, reason: bu.issue, error: bu.issue });
  }
  const r = await testServerConnection(newSecret ? { ...target, id: undefined } : target);
  logAudit({ user: req.user?.username, action: 'CVP 연결 테스트', target: `${saved.name}(${newSecret ? target.host : saved.host})`, detail: `${target.authMode}${newSecret ? ' 새 비밀' : ' 저장 비밀'} → ${r.ok ? `성공 ${r.deviceCount}대` : `실패: ${capStr(r.reason, 200)}`}` });
  res.json({
    ok: !!r.ok, ms: r.ms ?? null, ranOn: 'central',
    ...(r.ok ? { deviceCount: r.deviceCount, usedPath: r.usedPath, seenFields: r.seenFields || [], ...(r.cvpVersion ? { cvpVersion: r.cvpVersion } : {}) } : { reason: r.reason, error: r.reason, authFailed: !!r.authFailed }),
    ...(r.sample && typeof r.sample === 'object' ? { sample: r.sample } : {}), // v2.640 ②: 원문 표본(adminOnly 라우트)
    ...(String(saved.agent || '').trim() ? { note: `이 CVP 는 엣지(${saved.agent})가 수집합니다 — 중앙에서 닿지 않는 것은 정상일 수 있습니다(엣지의 다음 수집 결과를 보세요).` } : {}),
  });
});

// ── 설정(adminOnly) ──────────────────────────────────────────────────────────
api.get('/tools/cvp/settings', adminOnly, toolsPerm, fullScopeOnly, (_req, res) => {
  const le = cvpSettingsLoadError();   // 25회차 F-2: 손상이면 밝힌다(화면의 값은 저장값이 아니라 기본값)
  res.json({ settings: loadSettings(), limits: LIMITS, ...(le ? { loadError: { reason: String(le.reason || '').slice(0, 200) } } : {}) });
});
api.put('/tools/cvp/settings', adminOnly, toolsPerm, fullScopeOnly, (req, res) => {
  // 25회차 F-2: 손상 중 저장은 받지 않는다 — 기본값(짧은 보존)을 굳히고 표지를 풀어 이력이 정리됐다. 서비스 점검 확정 · 보존본 복구로만.
  // 103회차 F20: 읽기 오류는 원본이 그대로라 조치가 다르다(권한 · 디스크 — 확정 불가 · 재시작 불필요).
  if (cvpSettingsLoadError()?.readError) return res.status(409).json({ ok: false, code: 'settings-unreadable', readError: true, reason: `CloudVision 수집 설정 파일을 읽지 못한 상태라 저장하지 않았습니다 — 읽기 오류이고 원본은 그대로 있습니다. 파일 권한 · 소유자 · 디스크를 확인하세요(30초마다 다시 읽고, 읽히면 저장이 다시 열립니다).` });
  if (cvpSettingsLoadError()) return res.status(409).json({ ok: false, code: 'settings-unreadable', reason: 'CloudVision 수집 설정 파일을 읽지 못한 상태라 저장하지 않았습니다 — 지금 저장하면 기본값(짧은 보존)이 굳습니다. 서비스 점검에서 기본값으로 확정하거나 손상 보존본을 되돌리고 재시작하세요.' });
  const before = loadSettings();
  const next = saveSettings(req.body && typeof req.body === 'object' ? req.body : {});
  logAudit({ user: req.user?.username, action: 'CVP 수집 설정 변경', target: 'cvp-settings', detail: JSON.stringify({ before, after: next }).slice(0, 500) });
  res.json({ ok: true, settings: next, limits: LIMITS });
});
}


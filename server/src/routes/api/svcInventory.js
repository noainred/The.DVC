/**
 * routes/api/svcInventory.js — 특수 기능 '서비스 인벤토리'(도구 키 `svc-inventory`, v2.887).
 *   설계: docs/design/service-map/README.md(시안 A 3차 + 4차 검토, 사용자 선택 '시안 2 — 카탈로그 + 매트릭스').
 *
 * VM(vCenter)과 베어메탈(iDRAC/OS)을 법인 › 폴더 › 서비스로 묶는다. ESXi 호스트는 구성원이 아니라 파생(영향 호스트).
 * **새 수집기가 없다** — 스냅샷·통합 서버 인벤토리·베어메탈 사용률·부품 장애·Bareos 원장을 읽는 시점에 조인한다(장비·vCenter 왕복 0).
 *
 * 구조: 입력 수집(gather — 여기, 라우트 계층: 법인별 사용량 라우트의 입력 헬퍼를 재사용하므로 도메인 모듈에 두지 않는다 — 의존 방향 규약)
 *       → 판정·집계·큐(servicemap/build.js — 순수) → 범위 절단·가림.
 *
 * ── 권한 ─────────────────────────────────────────────────────────────────────
 *  · 조회: `tools` + vCenter 범위(요청 필터보다 먼저). 법인 귀속 없는 서버는 범위 계정에 주지 않는다.
 *  · 법인 쓰기(폴더·서비스·규칙·별칭·고정·스캔 라벨): admin/operator · 데모 계정 아님 · '조회 밖 404 → 쓰기 밖 403'(corpWriteAccess).
 *    쓰기 범위 미설정 = 조회 범위 전체에 쓰기 가능(auth/scope.js 기본값 — 4차 반증 6).
 *  · 전역 카탈로그·태그 카테고리·손상 초기화: admin · 전체 범위.
 *  · 비관리자 판본: 스캔 엔트리 대역(CIDR)·주소처럼 보이는 이름을 싣지 않는다(4차 반증 13).
 * ── 캐시 ─────────────────────────────────────────────────────────────────────
 *  · 입력 수집: 스냅샷 세대 + 태그 카테고리마다 1회(무거운 분류·사용률·장애 조회).
 *  · 응답: memoJson + extraKey = 범위 | 쓰기 범위 | 관리자 판본 | 저장소 rev (4차 반증 8 — 같은 범위의 다른 계정이 서로의 판본을 받지 않게).
 * ⚠ 폴링하지 않는다(화면은 마운트 1회 + 새로고침 + 쓰기 뒤 재조회).
 */
import crypto from 'node:crypto';
import { requirePerm, requireRole } from '../../auth/auth.js';
import { scopedVcenterIds, inUserScope, inUserWriteScope, writeScopedVcenterIds } from '../../auth/scope.js';
import { userToolAllowed } from '../../auth/permissions.js';
import { isDemoGuest, isAdminDetailUser } from '../../auth/demoGuest.js';
import { todayStamp } from '../../util/dayKey.js';   // 파일명 날짜 = 설정 오프셋의 '오늘'(UTC 날짜 금지 — v2.582 BUG-3)
import { addressMatcher, maskedAddressName, maskedIdToken, MASK_TOKEN_PREFIX } from '../../auth/addressMask.js';
import { store } from '../../store.js';
import { loadVcenterConfig } from '../../config.js';
import { memoJson, scopeKey } from './shared.js';
import { logAudit } from '../../audit.js';
import { numOrNull } from '../../util/numOrNull.js';
import { csvLine, CSV_BOM } from '../../util/csv.js';
import { acquireExport } from '../../util/exportBusy.js';
import { buildCorpUsage } from '../../corpusage/build.js';
import { idOf } from '../../bmusage/targets.js';
import { loadBmUsageSettings } from '../../bmusage/settings.js';
import { latestUsage } from '../../bmusage/db.js';
import { vmRefOf, vmTagsOf, tagsPartialOf, tagVmKnown } from '../../tags/analyze.js';
import { bareosClass, bareosVmView, directorFailed } from '../../bareos/vmView.js';   // 8차 보강 D1: 백업 칸 판정 코어 하나(Bareos 화면과 같은 분류)
import { buildInventoryAsync, buildCoreAsync, hostKeyOf } from '../../servicemap/build.js';
import { createYielder } from '../../util/timeSlice.js';   // 8차 보강 C5: 판정 · 집계는 15ms 조각으로 양보
import { bmFolderMatches } from '../../servicemap/resolve.js';
import { CORP_OPS, FLEET_OPS } from '../../servicemap/ops.js';
import { storeUnreadReason, storeResetRefusal } from '../../util/storeUnreadReason.js';   // 화면 반증 11d S11d-4: 읽기 오류 · 섞임 사유 하나
import { getMap, getPins, peekMap, peekPins, storeRev, storeLoadError, storeSaveError, unsafeCorpId, mutateMap, mutatePins, flushStore, resetCorrupt, LIMITS, cleanFolderPath, pinFor, pinEntries, withPin, withoutPin, setPinRec } from '../../servicemap/store.js';
import { mergeLatestRows, rowsByAgentKeyOf, makeCapOf, clampEdgeTs } from './corpUsage.js';
// v2.987 물리서버 폴더 규칙 — 배치 판정은 물리서버 폴더의 것 하나를 부른다(도메인 모듈 — routes 를 import 하지 않는다)
import { peekMain as bmfPeekMain, peekAssign as bmfPeekAssign, storeRev as bmfStoreRev, storeLoadError as bmfStoreError } from '../../bmfolders/store.js';
import { placeMember as bmfPlaceMember, sortRules as bmfSortRules, aliasGuardOf as bmfAliasGuardOf } from '../../bmfolders/build.js';
import { lowSameLen, TAG_MASK_MIN } from '../../util/ruleName.js';
import { scopeSig } from '../../util/scopeSig.js';
import { codeOf503 } from '../../util/persistent503.js';
import { ensureSvcInvDemo, purgeSvcInvDemoIfLive } from '../../mock/demo/svcinv.js';   // v3.31.0 데모(mock 전용 · 빈 저장소에만)
import { textFields, stripCoercionTraps } from '../../util/coercionTrap.js';   // 163회차: 본문 값이 객체 · 배열이면 String()/Number()/.trim() 이 던져 500 이었다 — 400

const toolsPerm = requirePerm('tools');
const csvPerm = requirePerm('data.csv');
const writeRole = requireRole('admin', 'operator');
const t = (v) => String(v ?? '').trim();
const lc = (v) => t(v).toLowerCase();

// ───────── 구성원 키 ─────────
/** VM 키 — instanceUuid 가 있으면 `iu:<vcenterId>:<uuid>`(vCenter 안에서만 유일 — 4차 반증 17), 없으면 `vm:<vm.id>`(moref). */
export function vmKeyOf(vm) {
  const u = lc(vm?.instanceUuid);
  return u ? { key: `iu:${t(vm.vcenterId)}:${u}`, keyKind: 'instanceUuid' } : { key: `vm:${t(vm?.id)}`, keyKind: 'moref' };
}
/** 베어메탈 키 — 서비스태그가 있으면 `st:<태그 소문자>`, 없으면 `fl:<fleetId 해시>`(fleetId 가 주소일 수 있어 원문을 키에 싣지 않는다). */
export function bmKeyOf(b) {
  const tag = lc(b?.serviceTag);
  if (tag) return { key: `st:${tag}`, keyKind: 'serviceTag' };
  const f = lc(b?.fleetId || b?.serverId || b?.name);
  return { key: `fl:${crypto.createHash('sha1').update(f).digest('hex').slice(0, 16)}`, keyKind: 'fleetId' };
}
/**
 * 5차 R15 — 키 등급이 오르면(VM: moref → instanceUuid · 베어메탈: fleetId → 서비스태그) 그 전에 낮은 등급 키로 저장한 고정을 잃지 않게
 * **낮은 등급 키를 별칭으로** 싣는다. 판정은 별칭 고정을 그 구성원의 고정으로 쓰고(resolveMember), 유령으로 보지 않는다(buildQueues live).
 * 별칭 고정은 다음 고정 쓰기 때 새 키로 옮기거나 검토 탭 '새 키로 옮기기'(`pins.rekey`)로 옮긴다 — 읽기 경로에서는 쓰지 않는다.
 */
/**
 * v2.996(묶음 D — 엣지 포탈 화면): 엣지가 올린 베어메탈의 **엣지 쪽 키** — 엣지는 자기 함대 행으로 bmKeyOf 를 부른다(태그 → st: · 없으면 그 엣지 fleetId 의 fl:).
 *   중앙 serverId 는 `edge:<agent>:<fleetId>`(central/fleet.js) — 태그가 없으면 그 꼬리가 엣지 fleetId 다. 엣지 출처가 아니거나 모르면 ''.
 */
export function edgeKeyOfRow(b) {
  if (t(b?.source) !== 'edge') return '';
  if (lc(b?.serviceTag)) return bmKeyOf({ serviceTag: b.serviceTag }).key;
  const sid = t(b?.serverId); const pre = `edge:${t(b?.remoteAgent)}:`;
  if (!t(b?.remoteAgent) || !sid.startsWith(pre) || sid.length === pre.length) return '';
  return bmKeyOf({ fleetId: sid.slice(pre.length) }).key;
}
export function vmAliasKeys(vm, keyKind) { return keyKind === 'instanceUuid' && t(vm?.id) ? [`vm:${t(vm.id)}`] : []; }
export function bmAliasKeys(b, keyKind) {
  if (keyKind !== 'serviceTag') return [];
  // 태그가 없을 때의 fleetId — 함대 분류(`insights/fleetInventory.js`)와 같은 규칙: 일반 행 norm(serverId) · ESXi 호스트 행(host:) norm(name).
  // ⚠ 4차 반증 1: 예전에는 lc(fleetId) 로 만들었는데 태그가 읽힌 뒤 fleetId 는 태그라서 옛 키와 절대 맞지 않았다(승계가 동작하지 않음).
  // 엣지 보고분은 serverId 자체가 `edge:<agent>:<fleetId>` 라 태그가 읽히면 바뀐다 — 엣지가 보낸 '태그 없을 때 id' 로 만든 serverId 를 쓴다(6차 2).
  //   구버전 엣지(필드 없음)는 승계하지 못한다(예전과 같다 — 옛 고정은 유령으로 보인다).
  const sid = t(b?.untaggedServerId) || t(b?.serverId);
  const f = !b?.untaggedServerId && sid.startsWith('host:') ? lc(b?.name) : lc(sid);
  return f ? [`fl:${crypto.createHash('sha1').update(f).digest('hex').slice(0, 16)}`] : [];
}
/**
 * v2.989(③-나 — 설계 §6 '수집 서버(pull) 경로 키 대조' 의 결과): 함대 서버 목록(universe)은 iDRAC 등록부 서버를 전력이 없어도 넣지만
 * 수집 서버 서버는 **전력 항목으로만** 넣는다 — pull 이 전력 값 없는 서버를 전력 항목에서 빼고(collector/puller.js) 실패가 길면 항목이 오래돼 빠진다(2시간).
 * 그래서 수집 서버가 지금도 보고하는(인벤토리에 있는) 서버의 고정 · 물리서버 폴더 등록이 '없어짐 — 정리 대상' 이 됐다(엣지 push 경로는 그렇지 않다).
 * 이 함수는 그 키(st:<태그> · 태그 없을 때의 fl: — 함대 fleetId `remote:<수집기>:<서버>` 와 같은 해시)를 돌려준다. 순수.
 *   · 시한: 그 수집 서버가 **마지막으로 성공한 지** holdMs(기본 UNREADABLE_HOLD_MS 24시간) 안일 때만(상태 `at` — 실패 기록은 직전 성공 시각을 그대로 둔다)
 *   · 꺼진 · 지워진 수집 서버는 빼고(그쪽은 fleetKeySources 가 '못 읽음' 으로 이미 전부 보류한다) · **지금 ESXi 호스트인 서버(태그 · 이름)는 뺀다**
 *     (4차 반증 2 — '함대가 아직 안다' 로 보류하면 가상화 호스트가 된 서버의 고정을 영원히 붙잡았다)
 */
export function collectorHeldKeys({ remoteServers = [], statusOf = () => null, collectors = [], hosts = [], now = Date.now(), holdMs = 86_400_000,
  powerEntries = [], powerFreshMs = 2 * 3_600_000, fleetTags = {} } = {}) {
  const out = new Set();
  const enabled = new Set((collectors || []).filter((c) => c && t(c.id) && c.enabled !== false).map((c) => t(c.id)));
  // ESXi 호스트 대조는 이름 전부(짧은 이름 포함 — 함대가 원격 서버를 호스트 이름으로도 ESXi 에 맞춘다, 반증 3a B2). 넓게 빼면 예전처럼 '없어짐' 이 될 뿐이다(안전한 쪽).
  const short = (x) => { const d = x.indexOf('.'); return d > 0 ? x.slice(0, d) : x; };
  const hostTags = new Set(); const hostNames = new Set();
  for (const h of hosts || []) { if (t(h?.serviceTag)) hostTags.add(lc(h.serviceTag)); const n = lc(h?.name); if (n) { hostNames.add(n); hostNames.add(short(n)); } }
  // 신선한 전력 항목이 있는 서버는 함대 목록에 들어간다 — 그런데도 빠졌다면 다른 이유(분류 예외 등)이므로 보류하지 않는다(반증 3a B1)
  const fresh = new Set();
  for (const r of powerEntries || []) {
    if (!r || !Number.isFinite(Number(r.watts)) || r.watts == null) continue;
    const ts = numOrNull(r.ts); if (ts == null || now - ts > powerFreshMs) continue;
    if (r.serverId != null && t(r.serverId)) fresh.add(`${t(r.collectorId)}\u0000${lc(r.serverId)}`);
    if (t(r.host)) fresh.add(`${t(r.collectorId)}\u0000h:${lc(r.host)}`);
  }
  const fl = (s) => `fl:${crypto.createHash('sha1').update(s).digest('hex').slice(0, 16)}`;
  for (const s of remoteServers || []) {
    const cid = t(s?.collectorId);
    if (!cid || !enabled.has(cid)) continue;
    const at = numOrNull(statusOf(cid)?.at);
    if (at == null || now - at > holdMs) continue;
    const tag = lc(s.serviceTag || s.inv?.system?.serviceTag);
    const sid = lc(s.id);
    const names = [s.name, s.host, s.hostName, ...(Array.isArray(s.hostNames) ? s.hostNames.slice(0, 8) : [])].map(lc).filter(Boolean);
    if ((tag && hostTags.has(tag)) || names.some((n) => hostNames.has(n) || hostNames.has(short(n)))) continue;   // 지금 ESXi 호스트(4차 반증 2)
    if ((sid && fresh.has(`${cid}\u0000${sid}`)) || names.some((n) => fresh.has(`${cid}\u0000h:${n}`))) continue;
    // 사람이 분류에서 뺀(exclude) · 가상화로 정한 서버는 보류 대상이 아니다(반증 3b 2 — 분류 키는 함대와 같은 태그 → serverId 순)
    const ft = (tag && fleetTags?.[tag]) || fleetTags?.[lc(`remote:${cid}:${s.id}`)] || '';
    if (ft === 'exclude' || ft === 'virtualization') continue;
    if (tag) out.add(`st:${tag}`);
    if (sid) out.add(fl(lc(`remote:${cid}:${s.id}`)));
    // 구버전 엣지(전력 항목에 serverId 없음)의 함대 id 는 remote:<수집기>:<호스트> — 그 키도(반증 3a B 의 빈틈)
    for (const h of [s.host, s.hostName].map(lc).filter(Boolean)) out.add(fl(`remote:${lc(cid)}:${h}`));
  }
  return out;
}
/**
 * Bareos 원장 → VM 백업 칸(순수). 판정은 Bareos 코어 하나 — `bareosClass` · Director 상태(`directorState` 의 resultsKnown · partial)를 그대로 쓴다
 * (8차 보강 D1: 예전에는 따로 판정해 사람이 멈춘 실행 · 꺼 둔 잡 · 막 등록한 잡 · Director 를 못 읽는 법인을 모두 '실패·지연' 으로 셌다).
 *   undefined = Bareos 미사용 · null = 모름(원장을 못 읽음 · Director 결과를 믿을 수 없음 · 잘린 조회의 진행 중 VM) · 'none' 잡 없음 ·
 *   'fail' 마지막 실행 오류 또는 켜진 잡이 24시간 넘게 성공 없음(Bareos old) · 'never' 켜진 잡이 아직 한 번도 성공 없음(첫 실행 중 포함) ·
 *   'off' 잡을 꺼 둠 · 'cancel' 마지막 실행을 사람이 멈춤(24시간 안 성공은 있음) · 'ok' 24시간 안 성공(경고 포함).
 * 순서는 Bareos 우선 확인(priorityKind: 실패 → 오래됨 → 백업 전)과 같다. 잡 유무 · 켜짐은 원장만 보면 알아 결과를 몰라도 센다(corpCounts 와 같음).
 */
export function backupOf(view, now, dir = null) {
  if (view === null) return null;
  if (!view || view.job === false) return 'none';
  const k = bareosClass(view, { rpoDays: 1, now });
  const known = dir?.resultsKnown !== false && !(dir?.partial === true && k.run);
  if (known && k.fail) return 'fail';
  if (k.off) return 'off';
  if (!known) return null;
  if (k.old) return 'fail';
  if (k.never) return 'never';
  if (k.cancel) return 'cancel';
  return 'ok';
}

/**
 * 베어메탈의 스캔 엔트리(순수 — 5차 R6·R18). 등록부 서버는 등록부 scanRangeId, 엣지 push 는 serverId, 수집 서버 pull 은 `remote:<수집기>:<서버>` 로 찾는다.
 * scan 이 없으면 이유: 'unknown-entry'(엔트리 id 는 왔는데 중앙 등록부에 없음) · 'old-source'(엣지·수집 서버가 필드를 보내지 않음 = 구버전) ·
 * 'not-reported'(엣지·수집 서버 출처인데 그 서버의 등록 정보가 오지 않음 — OME 장치·서버 목록을 보내지 않는 수집 서버·아직 못 받음) · 없음(수동 등록).
 * ⚠ 'not-reported' 를 수동 등록으로 단정하지 말 것(2차 반증 1 — 값이 없는 이유를 단정하지 않는다).
 * 수집 서버 경로가 엔트리 id 를 주지 않으면(null·undefined) **같은 서비스 태그의 엣지 push 값**을 쓴다(2차 반증 5 — 혼합 버전 기간에
 * 2.887~2.892 엣지가 이미 보낸 id 를 버리지 않게). 태그가 둘 이상의 엣지 기록에서 다른 값이면 쓰지 않는다(edgeScanByTag 에 넣지 않는다).
 */
export function scanInfoOf(b, { edgeScan = new Map(), remoteScan = new Map(), regById = new Map(), scanEntries = new Map(), edgeScanByTag = new Map(), dcOfServer = null, entriesUnread = false } = {}) {
  const sid = t(b?.serverId);
  const viaEdge = b?.source === 'edge' || b?.source === 'remote';
  let reported = b?.source === 'edge' ? edgeScan.get(sid) : b?.source === 'remote' ? remoteScan.get(sid) : t(regById.get(sid)?.scanRangeId);
  if (b?.source === 'remote' && typeof reported !== 'string') {
    const byTag = edgeScanByTag.get(lc(b?.serviceTag));
    // v2.901(점검 E5): 서비스 태그 폴백은 그 엔트리의 DataCenter 가 이 서버 법인의 DataCenter 와 같을 때만 — 다른 법인 엣지가 보낸 같은 태그로
    //   남의 엔트리(라벨)를 붙이지 않게. 서버 법인의 DataCenter 를 모르거나 중앙에 없는 엔트리면 쓰지 않는다(맞춰 볼 수 없다).
    //   빈 값(엣지 등록부에 엔트리 없음 = 수동 등록)은 붙일 라벨이 없어 그대로 받는다.
    const dc = typeof dcOfServer === 'function' ? t(dcOfServer(b)) : '';
    if (typeof byTag === 'string' && (byTag === '' || (dc && t(scanEntries.get(byTag)?.datacenterId) === dc))) reported = byTag;
  }
  const entryId = typeof reported === 'string' ? reported : '';
  const e = entryId ? scanEntries.get(entryId) : null;
  if (e) return { scan: { entryId, label: e.service }, scanWhy: undefined };
  if (entryId) return { scan: null, scanWhy: entriesUnread ? 'entries-unread' : 'unknown-entry' };   // 8차 보강 A1: 표를 못 읽었으면 '모르는 엔트리' 가 아니다
  if (viaEdge && reported === null) return { scan: null, scanWhy: 'old-source' };
  if (viaEdge && reported === undefined) return { scan: null, scanWhy: 'not-reported' };
  // 8차 보강 D5: iDRAC 등록부 밖 중앙 출처(OME 장치 · 베어메탈로 정한 vCenter 호스트)는 스캔 엔트리 정보가 없다 — '수동 등록' 이 아니다(엣지 쪽은 v2.901 E4)
  if (!viaEdge && t(b?.source) && t(b.source) !== 'idrac') return { scan: null, scanWhy: 'outside-registry' };
  return { scan: null, scanWhy: undefined };
}
/**
 * v2.901(점검 E4): 엣지 push 의 scanRangeId 가 '등록부의 값' 인가 — 엣지는 iDRAC 등록부 밖 장치(OME · 수집 서버 경유)에도 빈 문자열을 싣는다.
 * 그 빈 값은 '수동 등록' 이 아니라 '보고되지 않음' 이다. 출처를 모르는 옛 기록('')은 받은 값 그대로(지어내지 않는다).
 */
export const edgeScanReportable = (s) => !s?.edgeSource || s.edgeSource === 'idrac';
/** 엣지 push 의 스캔 엔트리 id 표(serverId → id · 등록부 밖 장치는 넣지 않는다 = 보고되지 않음). 순수. */
export function edgeScanOf(edgeServers = []) {
  return new Map((edgeServers || []).filter(edgeScanReportable).map((s) => [t(s.serverId), typeof s.scanRangeId === 'string' ? t(s.scanRangeId) : null]));
}
/** 엣지 push 의 서비스 태그 → 스캔 엔트리 id(문자열만 · 같은 태그가 다른 값이면 뺀다 · 등록부 밖 장치는 보지 않는다). 순수. */
export function edgeScanByTagOf(edgeServers = []) {
  const out = new Map(); const bad = new Set();
  for (const s of edgeServers || []) {
    const tag = lc(s?.serviceTag); if (!tag || bad.has(tag) || typeof s?.scanRangeId !== 'string' || !edgeScanReportable(s)) continue;
    const v = t(s.scanRangeId);
    if (out.has(tag) && out.get(tag) !== v) { out.delete(tag); bad.add(tag); continue; }
    out.set(tag, v);
  }
  return out;
}

// ───────── 입력 수집(스냅샷 세대 + 태그 카테고리 + 입력 세대마다 1회) ─────────
let _gather = { key: '', rev: -1, promise: null };
let _inputRev = 0;   // 저장소 밖 입력을 다시 읽어야 할 때(입력 다시 읽기 · 이 화면의 스캔 라벨 변경) 올린다 — 응답 캐시·판정 memo 도 넘긴다
const GATHER_CHAIN_MAX_MS = 15_000;
/**
 * 단일 비행: 같은 키·같은 입력 세대면 진행 중인 수집을 함께 기다린다.
 * 입력 세대만 바뀌었으면(같은 스냅샷 — 입력 다시 읽기·라벨 변경) **진행 중인 수집이 끝난 뒤** 새로 모은다 — 예전에는 `_gather` 만 비워
 * 진행 중 수집과 새 수집이 겹쳐 두 벌 돌았다(2차 반증 4). 앞 수집이 멈춰도 뒤가 영원히 묶이지 않게 기다림에 상한을 둔다.
 */
async function gather(snap, tagCategory) {
  const key = `${snap?.generatedAt || 0}|${tagCategory}`;
  if (_gather.key === key && _gather.rev === _inputRev && _gather.promise) return _gather.promise;
  const prev = _gather.key === key ? _gather.promise : null;
  const rev = _inputRev;
  const p = (async () => {
    if (prev) {
      let tm;
      await Promise.race([prev.catch(() => {}), new Promise((r) => { tm = setTimeout(r, GATHER_CHAIN_MAX_MS); tm.unref?.(); })]);
      clearTimeout(tm);
    }
    return gatherNow(snap, tagCategory);
  })().catch((e) => { if (_gather.promise === p) _gather = { key: '', rev: -1, promise: null }; throw e; });
  _gather = { key, rev, promise: p };
  return p;
}

/**
 * v2.984 물리서버 폴더(`routes/api/bmFolders.js`)가 같은 입력(함대 분류 · 법인 귀속 · 사용률 · 부품 장애)을 **같은 단일 비행으로** 쓴다 —
 * 베어메탈 목록 판정을 두 벌 만들지 않는다(판정 코어는 하나). 태그 카테고리는 서비스 인벤토리 설정 그대로(같은 키 = 같은 수집 공유).
 */
export function sharedGather(snap) {
  let cat = '';
  try { cat = peekMap()?.settings?.tagCategory || ''; } catch { cat = ''; }
  return gather(snap, cat);
}
/** 입력 세대(입력 다시 읽기 · 스캔 라벨 변경 때 오른다) — 물리서버 폴더 응답 캐시 열쇠에 넣는다. */
export const sharedInputRev = () => _inputRev;
/** 입력 다시 읽기(물리서버 폴더 화면) — 서비스 인벤토리와 **같은 상한 하나**(포탈 전체 FRESH_MIN_MS 에 한 번)를 쓴다. 함수 선언은 아래(호이스팅). */
export const sharedFresh = (now = Date.now()) => forceFresh(now);
/** 관리 주소에서 스킴 · 경로를 뗀 호스트(‘https://10.0.0.5:443/x’ → ‘10.0.0.5:443’). 정규식 없이. */
function hostOnly(v) {
  let s = typeof v === 'string' ? v.trim().slice(0, 300) : '';
  const i = s.indexOf('://'); if (i >= 0) s = s.slice(i + 3);
  const j = s.indexOf('/'); if (j >= 0) s = s.slice(0, j);
  return s;
}

const _gatherStats = { runs: 0, inFlight: 0, maxInFlight: 0 };
/** 시험용 — 입력 수집이 몇 번 돌았고 동시에 몇 벌까지 겹쳤는가(2차 반증 4 회귀). */
export function _gatherStatsForTest() { return { ..._gatherStats }; }
async function gatherNow(snap, tagCategory) {
  _gatherStats.runs += 1; _gatherStats.inFlight += 1; _gatherStats.maxInFlight = Math.max(_gatherStats.maxInFlight, _gatherStats.inFlight);
  try { return await gatherNowInner(snap, tagCategory); } finally { _gatherStats.inFlight -= 1; }
}
async function gatherNowInner(snap, tagCategory) {
  const sourceErrors = [];
  const now = Date.now();
  const [{ getFleetInventory, fleetKeySources }, { loadRegistry }, { getInventory }, { allRemoteServers }, edgeUsage, { attributeBareMetalFromSnap },
    { unreadVcenterReasons }, { getEdgeFleetServers, UNREADABLE_HOLD_MS }, { listScanRanges, scanRangesLoadError }, pf, bareosReg, { datacenterOfVcenter }, { getCollectorStatus, remotePowerEntries, REMOTE_FRESH_MS }, { loadCollectors }, { loadFleetTags, fleetTagsLoadError }, { fleetAssignLoadError }] = await Promise.all([
    import('../../insights/fleetInventory.js'), import('../../idrac/registry.js'), import('../../idrac/invCache.js'),
    import('../../collector/remoteInventory.js'), import('../../central/bmUsageEdgePull.js'), import('../../idrac/corpAttribution.js'),
    import('../../metrics/unreadVcenters.js'), import('../../central/fleet.js'), import('../../idrac/scanRanges.js'),
    Promise.all([import('../../partfault/db.js'), import('../../partfault/settings.js')]), import('../../bareos/registry.js'),
    import('../../datacenter/store.js'), import('../../collector/state.js'), import('../../collector/registry.js'), import('../../insights/fleetTags.js'),
    import('../../insights/fleetAssign.js'),
  ]);
  const [bareosSet, bareosSvc, bareosPoller, bareosViewsMod] = await Promise.all([import('../../bareos/settings.js'), import('../../bareos/service.js'), import('../../bareos/poller.js'), import('./bareosViews.js')]);
  const vcenters = snap?.vcenters || [];
  const corpNames = new Map(vcenters.filter((v) => v && t(v.id)).map((v) => [t(v.id), t(v.name) || t(v.id)]));
  const unread = (() => { try { return unreadVcenterReasons(snap); } catch { return new Map(); } })();
  const unreadCorps = new Set(unread instanceof Map ? [...unread.keys()].map(t) : []);

  // ── 부품 장애(못 읽으면 null — 0 이 아니다) ──
  const [pfDb, pfSet] = pf;
  let faultsMeta = { available: false, reason: 'off' };
  let faultBy = null;
  try {
    if (!pfSet.partFaultEnabled().enabled) faultsMeta = { available: false, reason: 'off' };
    else if (!pfDb.partFaultDbExists()) faultsMeta = { available: false, reason: 'no-db' };
    else {
      const st = await pfDb.partFaultDbStatus();
      if (!st.available) faultsMeta = { available: false, reason: 'unreadable' };
      else {
        faultBy = new Map();
        for (const f of await pfDb.openFaults()) { const k = lc(f.deviceKey); if (k) faultBy.set(k, (faultBy.get(k) || 0) + 1); }
        faultsMeta = { available: true };
      }
    }
  } catch (e) { faultsMeta = { available: false, reason: 'unreadable' }; sourceErrors.push(`부품 장애: ${String(e?.message || e).slice(0, 160)}`); }
  const faultsOf = (...keys) => {
    if (!faultBy) return null;
    for (const k of keys) { const n = faultBy.get(lc(k)); if (n) return n; }
    return 0;
  };

  // ── Bareos(VM 백업) — (vcenterId, vmId) 조인(이름 아님 — 4차 반증 11) ──
  // 법인 · vCenter · Bareos 는 1:1:1 — 백업 칸은 **그 법인에 Director 매핑(sites[].vcenterId)이 있을 때만** 센다(5차 검토 M1: 예전에는
  // 함대 어디든 잡이 하나라도 있으면 Bareos 를 안 쓰는 법인 VM 까지 '잡 없음' 으로 셌다). 매핑이 없는 법인 = undefined(해당 없음).
  let backupMeta = { used: false };
  let bareosBy = null;
  let bareosCorps = new Set();
  let bareosSettingsUnreadable = false; let bareosLedgerUnread = false;
  // ⚠ loadSettings 는 손상이어도 던지지 않고 빈 설정을 준다 — 손상은 settingsLoadError 로만 안다(5차 1차 반증 2: 손상이 '해당 없음' 으로 보였다).
  try {
    if (bareosSet.settingsLoadError()) throw new Error('Bareos 설정 파일을 읽지 못했습니다');
    // 8차 보강 반증 4: 어느 법인이 Bareos 를 쓰는지도 Director 판정과 같은 설정(데모면 메모리 데모 설정 — Bareos 화면과 같은 출처)으로 본다
    bareosCorps = new Set((bareosSvc.effectiveSettings().sites || []).map((s) => t(s?.vcenterId)).filter(Boolean));
  } catch (e) { bareosSettingsUnreadable = true; sourceErrors.push(`Bareos 설정: ${String(e?.message || e).slice(0, 160)}`); }
  try {
    if (bareosSettingsUnreadable) backupMeta = { used: true, unreadable: true };
    else if (bareosReg.registryLoadError()) { bareosLedgerUnread = true; backupMeta = bareosCorps.size ? { used: true, unreadable: true, corps: bareosCorps.size } : { used: false }; } else {
      const jobs = bareosReg.jobDigests();
      // 매핑이 지워졌어도 원장에 잡이 남은 법인은 센다(반증 10 — 옛 잡이 '해당 없음' 으로 가려지지 않게)
      for (const j of jobs) if (t(j.vcenterId)) bareosCorps.add(t(j.vcenterId));
      bareosBy = new Map(jobs.map((j) => [`${t(j.vcenterId)}|${t(j.vmId)}`, j]));
      backupMeta = bareosCorps.size ? { used: true, corps: bareosCorps.size } : { used: false };
    }
  } catch (e) { bareosLedgerUnread = true; backupMeta = { used: true, unreadable: true }; sourceErrors.push(`Bareos 원장: ${String(e?.message || e).slice(0, 160)}`); }
  // 8차 보강 D1: 그 법인 Director 의 결과를 믿을 수 있나 — Bareos 화면 · 그룹 · Summary 와 같은 판정(directorInfo → vmView.directorState).
  //   조회 정지 · 실패 · 미설정 법인의 결과는 모름이다(예전에는 원장의 옛 성공 시각으로 그 법인 VM 이 전부 '실패·지연' 이었다).
  //   판정을 못 하면(던짐) 모름 — 안다고 보지 않는다. 입력은 수집 한 번에 한 벌(설정 · 폴러 상태).
  const dirMemo = new Map();
  let dirInputs = null;
  let dirFailed = false;
  const dirOf = (vc) => {
    if (dirMemo.has(vc)) return dirMemo.get(vc);
    let v;
    try {
      dirInputs ||= { s: bareosSvc.effectiveSettings(), p: bareosPoller.pollerStatus(), demo: bareosSvc.isDemoActive() };
      const d = bareosViewsMod.directorInfo(vc, dirInputs.s, dirInputs.p, dirInputs.demo);
      v = { resultsKnown: d?.resultsKnown === true, partial: d?.partial === true, failed: directorFailed(d) };
    } catch (e) {
      v = { resultsKnown: false, partial: false, failed: true };
      if (!dirFailed) { dirFailed = true; sourceErrors.push(`Bareos Director 상태: ${String(e?.message || e).slice(0, 160)}`); }
    }
    dirMemo.set(vc, v);
    return v;
  };
  const backupOfVm = (vm) => {
    if (!backupMeta.used) return undefined;
    if (bareosSettingsUnreadable) return null;   // 어느 법인이 Bareos 를 쓰는지 모른다 — 모름
    if (!bareosCorps.has(t(vm.vcenterId))) return undefined;
    if (backupMeta.unreadable) return null;
    const j = bareosBy?.get(`${t(vm.vcenterId)}|${t(vm.id)}`) || null;
    return backupOf(j ? bareosVmView(j, '') : { job: false }, now, j ? dirOf(t(vm.vcenterId)) : null);
  };
  /**
   * 서비스 트리의 'VM 백업' — Bareos 가 이 VM 을 백업하는가(잡이 있는가)와 마지막 성공 시각. Backup › Summary 의 실제 백업(backupPolicy.js actualOf ← veeam.js backupVmRows · withBareos)과 같은 판정이다:
   *   설정 · 원장을 못 읽었거나 그 법인 Director 를 지금 읽지 못하면 모름 · 잘린 조회의 진행 중 VM 도 모름. 결과가 좋은지는 보지 않는다(그것은 backupOfVm).
   *   undefined = 그 vCenter 는 Bareos 와 이어지지 않았다 · { job: true|false|null(모름), ok: 마지막 성공 시각|null }
   */
  const UNKNOWN_JOB = Object.freeze({ job: null, ok: null });
  const bareosOfVm = (vm) => {
    if (bareosSettingsUnreadable || bareosLedgerUnread) return UNKNOWN_JOB;   // 매핑 없이 원장의 잡으로만 이어진 vCenter 가 있다 — 원장을 못 읽는 동안에는 '이어지지 않음' 도 모른다(Summary 의 withBareos 와 같다)
    if (!backupMeta.used) return undefined;
    const vc = t(vm.vcenterId); if (!bareosCorps.has(vc)) return undefined;
    const dir = dirOf(vc); if (!dir || dir.failed) return UNKNOWN_JOB;
    const j = bareosBy?.get(`${vc}|${t(vm.id)}`); if (!j) return { job: false, ok: null };
    const v = bareosVmView(j, ''); return dir.partial && v.run ? UNKNOWN_JOB : { job: true, ok: v.ok };
  };

  // ── VM 구성원 ──
  const tagInvOf = new Map(vcenters.map((v) => [t(v.id), v.tagInv || null]));
  const members = [];
  const gy = createYielder(15);   // 8차 보강 C9(4축 F8): 입력 수집도 15ms 조각으로 양보(새 세대마다 45~55ms · 콜드 190~275ms 단일 블록이었다)
  let gTick = 0;
  for (const vm of snap?.vms || []) {
    if ((++gTick & 511) === 0) await gy();
    if (!vm || vm.template) continue;
    const vc = t(vm.vcenterId);
    const { key, keyKind } = vmKeyOf(vm);
    const powered = vm.powerState === 'POWERED_ON' ? true : (vm.powerState === 'POWERED_OFF' || vm.powerState === 'SUSPENDED' ? false : null);
    let tags;
    if (tagCategory) {
      const inv = tagInvOf.get(vc);
      const ref = vmRefOf(vc, vm.id);
      const got = inv && ref ? vmTagsOf(inv, ref).tags : null;
      const mine = Array.isArray(got) ? got.filter((x) => lc(x.category) === lc(tagCategory)).map((x) => x.tag) : null;
      // 못 읽었거나(태그 null) 일부만 읽었는데 이 VM 태그가 없으면 '확인 안 됨'(미지정과 다르다)
      tags = mine == null ? null : (mine.length || !tagsPartialOf(inv) ? mine : null);
      // 8차 보강 D9: 태그 연결을 읽을 때 없던 VM(그 뒤에 생김 — 수집기 tagVms 에 없음)의 빈 태그는 '태그 없음' 이 아니라 모름
      if (Array.isArray(tags) && !tags.length && tagVmKnown(inv, ref) === false) tags = null;
    }
    const cpu = numOrNull(vm.cpuUsagePct); const mem = numOrNull(vm.memUsagePct);
    const usage = powered === false ? { state: 'unread' }
      : unreadCorps.has(vc) ? { state: 'stale', cpuPct: null, memPct: null, src: 'vcenter' }
        : (cpu == null && mem == null) ? { state: 'unread', cpuPct: null, memPct: null, src: null }
          : { state: 'ok', cpuPct: cpu, memPct: mem, src: 'vcenter' };
    members.push({
      key, keyKind, aliasKeys: vmAliasKeys(vm, keyKind), kind: 'vm', corp: vc, name: t(vm.name), folderPath: typeof vm.folderPath === 'string' ? vm.folderPath : vm.vmParentless === true ? null : undefined, tags,   // null = 위치 없음(vApp 안 — 부모 폴더 없음) · 그 밖(필드 없음 · 따라가지 못함)은 undefined = 모름(8차 보강 A4 · 반증 N4 · B4)
      host: t(vm.host), powered, cores: numOrNull(vm.cpuCount), memGB: numOrNull(vm.memMB) != null ? Math.round((vm.memMB / 1024) * 10) / 10 : null,
      storageGB: numOrNull(vm.storageGB), usage, backup: backupOfVm(vm), ip: t(vm.ipAddress), vmId: t(vm.id),
    });
  }

  // ── Hyper-V VM 구성원(v3.133) ── 키 `hv:<등록 id>:<VMId>` — VMId 는 호스트 사이를 옮겨도(실시간 이동) 그대로다(등록 id 로 포탈 안에서 유일).
  //   법인 = 등록의 vcenterId. 폴더·vCenter 태그가 없으므로 자동 분류는 **이름 규칙**뿐이고, 그 밖은 사람이 고정한다(resolve.js 'hyperv-no-name-rule').
  //   백업 칸은 해당 없음(undefined — Bareos·Veeam 조인이 vCenter VM id 기준이다). 사용률은 지금 읽은 등록(ok·partial)만 '지금 값' 이고
  //   못 읽어 직전 값을 들고 있는 등록(stale)은 구성원만 유지하고 사용률은 비운다(낡은 값을 현재처럼 평균에 넣지 않는다).
  //   hypervHold = 지금 전부 읽지 못한 등록 id — 그 등록의 hv: 고정은 유령이 아니라 판정 보류다(build.js 'hyperv-unread').
  let hypervHold = new Set(['*']);   // 아래 블록이 끝까지 돌지 못하면 전부 보류다(빈 집합 = '전부 온전히 읽었다' 가 아니다 — 점검 I-2)
  try {
    const { hypervEntries, isLiveState, hypervHoldIds } = await import('../../hyperv/view.js');
    hypervHold = hypervHoldIds({ now });
    if (hypervHold.has('*')) sourceErrors.push('Hyper-V: 등록부를 읽지 못했습니다 — Hyper-V VM 고정은 판정을 보류합니다');
    for (const e of hypervEntries({ now })) {
      const vc = t(e.reg.vcenterId); const rid = t(e.reg.id);
      if (!vc || !rid) continue;
      const live = isLiveState(e.state);
      for (const vm of e.snap?.vms || []) {
        if (!vm || !t(vm.id)) continue;
        const cpu = live ? numOrNull(vm.cpuPct) : null;
        const dem = numOrNull(vm.memDemandMB); const asg = numOrNull(vm.memAssignedMB);
        const mem = live && dem != null && asg > 0 ? Math.min(100, Math.round((dem / asg) * 1000) / 10) : null;
        const usage = vm.powered === false ? { state: 'unread' }
          : !live ? { state: 'stale', cpuPct: null, memPct: null, src: 'hyperv' }
            : (cpu == null && mem == null) ? { state: 'unread', cpuPct: null, memPct: null, src: null }
              : { state: 'ok', cpuPct: cpu, memPct: mem, src: 'hyperv' };
        // 메모리 = 켜진 VM 은 지금 할당분, 꺼진 VM 은 시작 메모리(꺼진 VM 의 할당 0 을 사양으로 쓰지 않는다)
        const memMB = vm.powered === true && asg > 0 ? asg : numOrNull(vm.memStartupMB);
        members.push({
          key: `hv:${rid}:${t(vm.id)}`, keyKind: 'hypervId', aliasKeys: [], kind: 'vm', platform: 'hyperv', corp: vc, name: t(vm.name), folderPath: null,
          tags: tagCategory ? [] : undefined, host: t(vm.host), powered: vm.powered ?? null, cores: numOrNull(vm.cpuCount),
          memGB: memMB != null ? Math.round((memMB / 1024) * 10) / 10 : null, storageGB: numOrNull(vm.diskGB), usage, backup: undefined,
          ip: t((vm.ips || [])[0]), vmId: t(vm.id),
        });
      }
    }
  } catch (e) { sourceErrors.push(`Hyper-V: ${String(e?.message || e).slice(0, 160)}`); }

  // ── 베어메탈 구성원(통합 서버 인벤토리 분류 + 법인 귀속 규칙 — 4차 반증 2) + 사용률(법인별 사용량과 같은 판정) ──
  // 8차 보강 A3: 분류가 던지면 베어메탈 목록이 통째로 빈다 — 그 동안 베어메탈 고정 · 등록은 '없어짐' 이 아니라 판정 보류(아래 bmBlocked · fail-closed)
  await gy();
  let fleetFailed = '';
  const fleet = await getFleetInventory(snap).catch((e) => { fleetFailed = String(e?.message || e).slice(0, 200); sourceErrors.push(`분류: ${fleetFailed}`); return { bareMetal: [], virtualizationHosts: [] }; });
  const attr = attributeBareMetalFromSnap(fleet.bareMetal || [], snap);
  if (attr.error) sourceErrors.push(`법인 귀속: ${attr.error}`);
  const central = await latestUsage().catch((e) => { sourceErrors.push(`사용률 DB: ${String(e?.message || e).slice(0, 200)}`); return []; });
  const edges = (() => { try { return edgeUsage.listEdgeBmUsage(); } catch { return []; } })();
  const freshOf = (ms) => Math.max(30 * 60_000, 3 * (numOrNull(ms) || 300_000));
  const edgeRows = edges.flatMap((e) => {
    const f = freshOf(e?.snap?.settings?.intervalMs); const at = numOrNull(e?.snapAt);
    return (e?.snap?.rows || []).filter((r) => r && typeof r === 'object').map((r) => ({ ...r, ts: clampEdgeTs(r.ts, at), _freshMs: f, _agent: t(e?.agent) }));
  });
  const registry = (() => { try { return loadRegistry(); } catch { return []; } })();
  const remoteServers = (() => { try { return allRemoteServers(); } catch { return []; } })();
  const hostByName = new Map((snap?.hosts || []).map((h) => [`${t(h.vcenterId)}|${lc(h.name)}`, h]));
  // v3.133: Hyper-V 호스트의 지금 사용률(법인별 서버 사용량 라우트와 같은 보탬 — 같은 판정이 되게). 같은 키의 ESXi 호스트는 덮지 않는다.
  try { const { hypervHostUsageMap } = await import('../../hyperv/view.js'); for (const [k, v] of hypervHostUsageMap()) if (!hostByName.has(k)) hostByName.set(k, v); } catch (e) { sourceErrors.push(`Hyper-V 호스트 사용률: ${String(e?.message || e).slice(0, 160)}`); }
  const vcOwner = new Map(vcenters.filter((v) => v && (v.collectSource === 'site' || v.collectMode === 'site')).map((v) => [t(v.id), t(v.collectedBy || v.agent)]).filter(([id, a]) => id && a));
  const cu = buildCorpUsage({
    vcenters, bareMetal: attr.bareMetal || [], virtHosts: fleet.virtualizationHosts || [], rowsByKey: mergeLatestRows(central), rowsByAgentKey: rowsByAgentKeyOf(edgeRows),
    hostByKey: hostByName, capOf: makeCapOf({ getInventory, registry, remoteServers }), allowed: null, now, freshMs: freshOf(loadBmUsageSettings().intervalMs), unreadVcenters: unread, vcOwner, withServers: true,
  });
  const judged = new Map();   // `${vc}|${role}|${key or lcname}` → 서버 판정
  for (const c of cu.corps || []) for (const x of c.servers || []) judged.set(x.role === 'bm' ? `${c.vcenterId}|bm|${x.key}` : `${c.vcenterId}|virt|${lc(x.name)}`, x);
  for (const x of cu.unassigned?.servers || []) judged.set(`|bm|${x.key}`, x);
  const regById = new Map(registry.map((r) => [t(r.id), r]));
  // 스캔 엔트리 id — 엣지 push(serverId) · 수집 서버 pull(remote:<수집기>:<엣지 서버 id>). 값 null = 보고한 쪽이 구버전(필드 없음 — 5차 R6·R18).
  const edgeServers = (() => { try { return getEdgeFleetServers() || []; } catch { return []; } })();
  const edgeScan = edgeScanOf(edgeServers);
  const remoteScan = new Map(remoteServers.map((s) => [`remote:${t(s.collectorId)}:${t(s.id)}`, typeof s.scanRangeId === 'string' ? t(s.scanRangeId) : null]));
  const edgeScanByTag = edgeScanByTagOf(edgeServers);
  // 8차 보강 A1: listScanRanges 는 손상 · 읽기 오류에도 던지지 않고 빈 표를 준다 — 오류 표지를 따로 본다. 못 읽으면 엔트리 id 가 있는 서버의 스캔 라벨 순위를
  //   확인하지 못한 것이다('모르는 엔트리' 가 아니다 · scanWhy 'entries-unread' → resolve.js 가 아래 순위 판정에 'unchecked').
  const scanUnread = (() => { try { const e = scanRangesLoadError(); return e ? String(e.reason || e.code || '읽기 오류').slice(0, 160) : ''; } catch (e) { return String(e?.message || e).slice(0, 160); } })();
  if (scanUnread) sourceErrors.push(`스캔 대역: ${scanUnread}`);
  const entries = scanUnread ? [] : (() => { try { return listScanRanges(); } catch (e) { sourceErrors.push(`스캔 대역: ${String(e?.message || e).slice(0, 160)}`); return []; } })();
  const scanEntries = new Map(entries.map((e) => [t(e.id), { service: t(e.service), datacenterId: t(e.datacenterId), range: (e.ranges || []).slice(0, 4).join(', ') }]));
  const isAddr = addressMatcher(registry.map((r) => r.host).filter(Boolean));
  // 서버 법인의 DataCenter(E5 — 수집 서버가 준 값 우선, 없으면 귀속 vCenter 의 매핑). 매핑을 못 읽으면 '' = 폴백을 쓰지 않는다
  const dcOfServer = (b) => { if (t(b?.datacenterId)) return t(b.datacenterId); try { return t(datacenterOfVcenter(t(b?.vcenterId))); } catch { return ''; } };
  const seenBm = new Set();
  const assignUnread = (() => { try { return !!fleetAssignLoadError(); } catch { return true; } })();   // 8차 보강 D8
  await gy();
  for (const b of attr.bareMetal || []) {
    if ((++gTick & 255) === 0) await gy();
    if (!b || typeof b !== 'object') continue;
    const vc = t(b.vcenterId);
    const { key, keyKind } = bmKeyOf(b);
    if (seenBm.has(key)) continue;   // 같은 박스를 두 번 세지 않는다(분류가 이미 dedup — 방어선)
    seenBm.add(key);
    const id = idOf(b);
    const x = judged.get(`${vc}|bm|${id.key}`) || null;
    const sid = t(b.serverId);
    const { scan, scanWhy } = scanInfoOf(b, { edgeScan, remoteScan, regById, scanEntries, edgeScanByTag, dcOfServer, entriesUnread: !!scanUnread });
    // 법인 귀속이 없는 이유(5차 R18 둘째 절): 귀속 판정 자체가 실패 · 같은 서비스 태그가 두 법인에 걸려 보류 · 어느 규칙에도 맞지 않음
    // 8차 보강 D8: 수동 소속(fleet-assign)을 못 읽는 동안 귀속이 비면 '어느 규칙에도 맞지 않음' 이 아니다 — 사람이 정한 소속을 지금 모른다
    const corpWhy = vc ? undefined : attr.error ? 'attr-error' : attr.conflictTags?.has(lc(b.serviceTag)) ? 'tag-conflict' : assignUnread ? 'assign-unread' : undefined;
    let powered = null;
    try { const inv = b.source === 'edge' ? null : getInventory(sid); const ps = lc(inv?.powerState); powered = ps === 'on' ? true : ps === 'off' ? false : null; } catch { powered = null; }
    members.push({
      key, keyKind, aliasKeys: bmAliasKeys(b, keyKind), kind: 'bm', corp: vc, name: t(b.name), nameIsAddr: isAddr(t(b.name)), serviceTag: t(b.serviceTag), source: t(b.source), remoteAgent: t(b.remoteAgent),
      ...(t(b.source) === 'edge' ? { edgeKey: edgeKeyOfRow(b) } : {}),   // v2.996(묶음 D): 엣지 쪽 키 — 물리서버 폴더 엣지 묶음만 쓴다(서비스 인벤토리 응답 memberRow 에는 싣지 않는다)
      scan, ...(scanWhy ? { scanWhy } : {}), ...(corpWhy ? { corpWhy } : {}), powered, cores: x?.cores ?? null, memGB: x?.memGB ?? null,
      usage: x ? { state: x.state, cpuPct: x.cpuPct, memPct: x.memPct, src: x.src, ...(x.srcBy ? { srcBy: x.srcBy } : {}), ...(x.at ? { at: x.at } : {}), ...(x.io ? { io: x.io } : {}) } : { state: 'unread' },   // io = 디스크 · 네트워크 속도(서비스 트리 '추가 자료' 만 쓴다)
      faults: faultsOf(b.serviceTag, sid), corpRule: b.vcSource === 'corp-rule',
      // v2.984 물리서버 폴더(bmfolders)가 함께 쓰는 입력 — 서비스 인벤토리 응답에는 싣지 않는다(memberRow 가 고른다)
      model: t(b.model), watts: numOrNull(b.watts), collectorId: t(b.collectorId),
      // v2.987 물리서버 폴더: 사용률 이력 키(bm-usage 적재 키 — idOf) · 관리 주소(등록부 iDRAC 주소 — 관리자 판본만 싣는다)
      usageKey: id.key, mgmtHost: b.source === 'idrac' ? hostOnly(regById.get(sid)?.host) : '',
      serverId: sid,   // v3.3.0 물리서버 폴더 하드웨어(iDRAC) 요약 — 인벤토리 찾기 열쇠(로컬 등록부 id · remote:<수집 서버>:<id> · edge:<엣지>:<fleetId>). 응답에 싣지 않는다
    });
  }
  // ── 파생 호스트(구성원이 아니다): 가상화 호스트의 사용률·장애 ──
  const hostByKey = new Map();
  for (const h of fleet.virtualizationHosts || []) {
    const vc = t(h.vcenterId); if (!vc) continue;
    const x = judged.get(`${vc}|virt|${lc(h.name)}`) || null;
    hostByKey.set(hostKeyOf(vc, h.name), { name: t(h.name), corp: vc, serviceTag: t(h.serviceTag), usage: x ? { state: x.state, cpuPct: x.cpuPct, memPct: x.memPct, src: x.src, ...(x.srcBy ? { srcBy: x.srcBy } : {}), ...(x.at ? { at: x.at } : {}), ...(x.vcUnread ? { vcUnread: true } : {}) } : null, faults: faultsOf(h.serviceTag), connectionState: t(h.connectionState), model: t(h.model), watts: numOrNull(h.watts) });
  }
  let bmBlocked = false; let bmBlockedSources = [];
  try {
    const fk = fleetKeySources(snap);
    bmBlockedSources = (fk.unreadable || []).filter((u) => u.source !== 'vcenter').slice(0, 20).map((u) => ({ source: t(u.source), reason: t(u.reason).slice(0, 200) }));
    // 8차 보강 A2 · A3: 분류의 입력인 수동 분류(fleet-tags) · 수동 소속(fleet-assign)을 못 읽거나 분류가 던졌으면 베어메탈 목록을 믿을 수 없다 —
    //   fleet-tags 를 못 읽으면 '베어메탈' 로 정한 서버가 가상화 호스트로 되돌아가 목록에서 빠졌다(재현: 그 고정이 유령 → 정리로 지워짐).
    const extra = [];
    try { const m = fleetTagsLoadError(); if (m) extra.push({ source: 'fleet-tags', reason: `통합 서버 인벤토리 수동 분류를 읽지 못함(${t(m.reason).slice(0, 120)})` }); } catch (e) { extra.push({ source: 'fleet-tags', reason: String(e?.message || e).slice(0, 120) }); }
    try { const m = fleetAssignLoadError(); if (m) extra.push({ source: 'fleet-assign', reason: `통합 서버 인벤토리 수동 소속을 읽지 못함(${t(m.reason).slice(0, 120)})` }); } catch (e) { extra.push({ source: 'fleet-assign', reason: String(e?.message || e).slice(0, 120) }); }
    if (fleetFailed) extra.push({ source: 'fleet-classify', reason: `서버 분류가 실패함(${fleetFailed.slice(0, 120)})` });
    bmBlockedSources = [...extra, ...bmBlockedSources].slice(0, 20);
    bmBlocked = bmBlockedSources.length > 0;
  } catch (e) { bmBlocked = true; bmBlockedSources = [{ source: 'fleet-keys', reason: `베어메탈 출처 목록을 만들지 못했습니다(${String(e?.message || e).slice(0, 120)})` }]; }
  // v2.989(③-나): 수집 서버(pull)가 지금 보고하는데 분류 목록에서 빠진 베어메탈 키 — 그 키의 고정 · 물리서버 폴더 등록은 '없어짐' 이 아니라 보류.
  const bmHeldKeys = (() => {
    try {
      return collectorHeldKeys({ remoteServers, statusOf: getCollectorStatus, collectors: loadCollectors(), hosts: snap?.hosts, now, holdMs: UNREADABLE_HOLD_MS,
        powerEntries: remotePowerEntries(), powerFreshMs: REMOTE_FRESH_MS, fleetTags: (() => { try { return loadFleetTags() || {}; } catch { return {}; } })() });
    } catch (e) { sourceErrors.push(`수집 서버 보류 키: ${String(e?.message || e).slice(0, 160)}`); return new Set(); }
  })();
  // VM 식별 키(instanceUuid)를 못 읽는 법인 — VM 이 있는데 instanceUuid 가 하나도 없다(REST 폴백 수집 등). 그 법인의 iu: 고정은 유령이 아니라 판정 보류(4차 반증 5).
  const vmTotal = new Map(); const vmUuid = new Map();
  for (const vm of snap?.vms || []) { if (!vm || vm.template) continue; const vc = t(vm.vcenterId); vmTotal.set(vc, (vmTotal.get(vc) || 0) + 1); if (t(vm.instanceUuid)) vmUuid.set(vc, (vmUuid.get(vc) || 0) + 1); }
  const uuidUnreadCorps = new Set([...vmTotal.keys()].filter((vc) => !vmUuid.get(vc)));
  // 첫 수집 전(pending)·꺼진(disabled) vCenter — 그 법인 구성원이 '없다' 가 아니라 '아직 모른다'(6차 1 — unreadVcenters 는 pending 을 일부러 뺀다).
  // 수집 전 골격 스냅샷(initial)이면 어느 법인 구성원도 모른다.
  const corpHold = new Map();
  for (const v of vcenters) { const id = t(v?.id); if (!id) continue; if (v.status === 'pending') corpHold.set(id, 'corp-pending'); else if (v.status === 'disabled') corpHold.set(id, 'corp-disabled'); }
  const snapInitial = !snap || snap.initial === true;
  const bareosDirUnknown = new Set([...dirMemo].filter(([, v]) => !v.resultsKnown).map(([vc]) => vc));   // 8차 보강 D1: 결과를 모르는 법인(화면 안내)
  return { members, hostByKey, unreadCorps, bmBlocked, bmBlockedSources, bmHeldKeys, uuidUnreadCorps, corpHold, hypervHold, snapInitial, corpNames, scanEntries, faultsMeta, backupMeta, bareosCorps, bareosDirUnknown, sourceErrors, backupOfVm, bareosOfVm, at: now };   // backupOfVm — 서비스 트리(svcTree.js)가 템플릿까지 같은 판정으로 센다
}

// ───────── 권한 ─────────
/** 법인 쓰기 — 알 수 없는 법인 404 · 조회 밖 404 · 쓰기 밖 403. 순수에 가깝다(스냅샷만 읽는다). */
export function corpWriteAccess(user, snap, corp) {
  const vc = t(corp);
  if (!vc || !(snap?.vcenters || []).some((v) => t(v.id) === vc)) return { status: 404, reason: '법인(vCenter)을 찾지 못했습니다.' };
  if (!inUserScope(user, snap, vc)) return { status: 404, reason: '법인(vCenter)을 찾지 못했습니다.' };
  if (!inUserWriteScope(user, snap, vc)) return { status: 403, reason: '이 법인은 조회 전용입니다(쓰기 범위 밖).' };
  return null;
}
const writerOk = (user) => ['admin', 'operator'].includes(user?.role) && !isDemoGuest(user);
function writeKeyOf(user, snap) {
  if (!writerOk(user)) return 'none';
  const w = writeScopedVcenterIds(user, snap);
  return scopeSig(w);
}
// 등록 해제된 vCenter(스냅샷에 없음)는 쓰기 연산이 전부 404 라 버튼을 열지 않는다(5차 반증 R2 — 예전에는 writable:true 로 버튼이 열렸다).
const inSnap = (snap, vc) => (snap?.vcenters || []).some((v) => t(v.id) === t(vc));
const writableOf = (user, snap, vc) => writerOk(user) && inSnap(snap, vc) && inUserWriteScope(user, snap, vc);
/** vCenter 등록부(vcenters.json)의 id — 못 읽었거나 비었으면 null(모른다). 비밀은 쓰지 않고 id 만 본다. */
function registryIds() {
  try { const l = (loadVcenterConfig().vcenters || []).map((v) => t(v?.id)).filter(Boolean); return l.length ? new Set(l) : null; } catch { return null; }
}
/**
 * '알려진 법인' = 스냅샷 vCenter ∪ 등록부 vCenter. 둘 중 하나라도 비었거나 못 읽었으면 null — 그때는 어느 법인도 '등록 해제' 로 보지 않는다.
 * ⚠ 스냅샷만 보면 안 된다(5차 1차 반증 1 — 재현): 등록 직후 스냅샷이 갱신되기 전(수 초~수십 초)과 mock 데이터 소스(등록부를 무시)에서
 *   등록된 vCenter 가 '등록 해제' 로 보이고 법인 항목 정리가 그 법인 서비스·규칙을 지웠다.
 */
export function knownCorpsOf(snap) {
  const s = (snap?.vcenters || []).map((v) => t(v?.id)).filter(Boolean);
  const reg = registryIds();
  if (!s.length || !reg) return null;
  return new Set([...s, ...reg]);
}
// v2.901(점검 S1 — 재현): 전 법인 공용 쓰기는 조회 범위만 보면 안 된다(server/CLAUDE.md v2.733) — 조회는 무제한이어도 쓰기 범위(writeVcenters)가 지정된
//   관리자가 전역 카탈로그 · 태그 카테고리 · 법인 항목 정리 · 초기화를 통과했다. 형제 라우트의 fullWriteOnly 와 같은 판정(던지면 거부).
const fleetAdmin = (user, snap) => {
  if (!isAdminDetailUser(user) || scopedVcenterIds(user, snap)) return false;
  try { return !writeScopedVcenterIds(user, snap); } catch { return false; }
};   // 관리자 판본 판정은 isAdminDetailUser 하나(role 직접 비교 금지)

// ───────── 응답 조립 ─────────
// 읽기 경로는 동결 참조(복사 없음 — 5차 검토 R5: 요청마다 고정 5만 건 깊은 복사 114ms). 쓰기는 mutate* 만.
function loadState() {
  // v3.31.0: 데모(mock) 모드 · 비어 있는 저장소에만 한 번 데모 트리 · 규칙 · 고정을 넣는다(키 규칙은 이 파일의 vmKeyOf 를 넘긴다 — 복제 금지).
  try { ensureSvcInvDemo(store.get?.(), { vmKeyOf }); } catch (e) { console.warn(`[mock] 서비스 인벤토리 데모 실패: ${e?.message || e}`); }
  // 8차 F2: mock 이 아니면(live · auto) 데모 항목을 걷어 낸다 — 운영 판정 · 응답에 데모 서비스 · 전역 · 고정이 섞이지 않게(저장소 세대마다 한 번 확인)
  try { purgeSvcInvDemoIfLive(); } catch (e) { console.warn(`[svcinv] 데모 항목 정리 실패: ${e?.message || e}`); }
  return { map: peekMap(), pins: peekPins(), rev: storeRev(), err: storeLoadError(), bmRev: bmfRevSafe() };
}
/** 물리서버 폴더 저장소 세대(v2.987 — 물리서버 폴더 규칙이 그 배치를 읽는다. 판정 memo · 응답 캐시 열쇠에 넣는다). 손상이면 'x'. */
function bmfRevSafe() { try { return bmfStoreError() ? 'x' : bmfStoreRev(); } catch { return 'x'; } }
/** 법인 → 물리서버 폴더 경로 목록(명시 폴더 ∪ 배치 경로 · 조상). 저장소를 못 읽으면 빈 Map. */
function bmFolderPathsOf(members = []) {
  const out = new Map();
  try {
    if (bmfStoreError()) return out;
    const add = (vc, p) => {
      if (!vc || !p) return;
      if (!out.has(vc)) out.set(vc, new Set());
      const segs = String(p).split('\\');
      for (let i = 1; i <= segs.length; i += 1) out.get(vc).add(segs.slice(0, i).join('\\'));
    };
    for (const [vc, c] of Object.entries(bmfPeekMain().corps || {})) for (const p of c.folders || []) add(vc, p);
    const placed = bmFolderMapOf(members);
    if (placed) for (const m of members) if (m?.kind === 'bm' && m.corp) add(m.corp, placed.get(m.key));
  } catch { return new Map(); }
  return new Map([...out].map(([vc, set]) => [vc, [...set].sort((a, b) => a.localeCompare(b, 'ko')).slice(0, 500)]));
}
/**
 * 베어메탈 키 → 물리서버 폴더 경로(미분류 '') — 물리서버 폴더 화면과 **같은 판정**(bmfolders/build.js placeMember)을 부른다(복제 금지).
 * 물리서버 폴더 저장소를 못 읽으면 null — 물리서버 폴더 규칙을 건너뛴다(모르는 배치로 판정하지 않는다).
 */
export function bmFolderMapOf(members = []) {
  try {
    if (bmfStoreError()) return null;
    const main = bmfPeekMain(); const assign = bmfPeekAssign();
    const sorted = bmfSortRules(main.rules || []); const auto = main.settings?.autoRules === true;
    const out = new Map();
    const aliasOk = bmfAliasGuardOf(members);   // 별칭 가드도 물리서버 폴더 화면과 같게(반증 3a A1)
    for (const m of members) if (m?.kind === 'bm') out.set(m.key, bmfPlaceMember(m, assign, sorted, auto, aliasOk).path || '');
    return out;
  } catch { return null; }
}
/**
 * 판정·집계 결과 memo(5차 검토 M10/R5 — 실측: 6,500 구성원 buildInventory 중앙값 77ms 를 구성원·큐·후보·CSV 요청마다 되풀이했고,
 * 쓰기 한 번에 화면이 3요청을 보냈다). 키 = 스냅샷 세대 · 저장소 rev · 입력 세대(gather 시각 · inputRev) · 알려진 법인 · 범위 · 관리자 판본.
 * '세대가 바뀌면 무엇이 지워지는가': 키의 어느 값이 바뀌어도 새 키다 — 쓰기(rev) · 새 스냅샷 · 입력 다시 읽기 · 라벨 변경 · vCenter 등록부 변경.
 * 결과는 동결 참조를 품으므로 호출부는 고치지 않는다.
 * 8차 보강 C1 · C4 · C5(5축 4축 F1 — 실측: 판본마다 판정을 다시 해 80~300ms 단일 블록 · 4개 FIFO 라 판본 6개가 번갈아 오면 18/18 miss):
 *   ① 판정 core(색인 · resolveMember — 판본과 무관)는 판본 밖 키로 한 번(`_coreMemo`) ② 판본 memo 는 최근 사용 순(LRU) 8개
 *   ③ 진행 중인 계산을 같은 키의 요청이 함께 기다린다(양보가 생겨 동시 요청이 두 번 계산하지 않게) ④ 계산은 15ms 조각으로 양보한다(createYielder).
 */
const INV_MEMO_MS = 12_000;
const QUEUE_SHOW = 500;   // 8차 보강 C6: 드리프트 · 불일치 큐에 싣는 앞 N건(전체 수는 따로)
const _queueOrder = new WeakMap();   // inv(판본 memo 결과) → 보이는 키 순 유령 · 보류(판본마다 한 번)
const _queueOrderStats = { sorts: 0 };
export function _queueOrderStatsForTest() { return { ..._queueOrderStats }; }
const INV_MEMO_MAX = 8;
const CORE_MEMO_MAX = 2;   // 백스톱 — 세대 축출(gen = core 키)로 실제로는 지금 세대 한 칸만 남는다
const _invMemo = new Map();    // key → { at, p(Promise<{inv, members, bmUnread}>) } — 최근 사용이 뒤
const _coreMemo = new Map();   // coreKey → { at, p(Promise<{idx, resolved, bmf}>) }
const _invStats = { hits: 0, misses: 0, coreHits: 0, coreMisses: 0 };
export function _invMemoStats() { return { ..._invStats, size: _invMemo.size, coreSize: _coreMemo.size }; }
/**
 * 최근 사용 순 memo 한 칸(진행 중 약속을 같이 기다린다 · 실패하면 지운다 · TTL · 상한).
 * gen — 키의 세대(판정 core 키 = 스냅샷 세대 · 저장소 rev · 입력 세대): 새 세대를 넣을 때 다른 세대 항목을 버린다(쓰기 뒤 옛 rev 판정 —
 *   전형 규모 한 칸 약 12MB — 이 상한 8개까지 남아 힙이 +92MB 였다. 진행 중인 계산은 그 약속을 기다리는 요청이 그대로 받는다).
 */
function memoTake(map, key, max, now, make, stats, hitName, missName, gen = null) {
  for (const [k, v] of map) if (now - v.at >= INV_MEMO_MS || (gen != null && v.gen !== gen)) map.delete(k);
  const hit = map.get(key);
  if (hit) { map.delete(key); map.set(key, hit); stats[hitName] += 1; return hit.p; }   // 최근 사용으로 옮긴다
  stats[missName] += 1;
  const p = make();
  map.set(key, { at: now, p, gen });
  p.catch(() => { if (map.get(key)?.p === p) map.delete(key); });
  while (map.size > max) map.delete(map.keys().next().value);
  return p;
}
async function inventoryFor(req, snap) {
  const st = loadState();
  const g = await gather(snap, st.map.settings.tagCategory || '');
  const allowed = scopedVcenterIds(req.user, snap);
  const admin = isAdminDetailUser(req.user);
  const known = knownCorpsOf(snap);
  const coreKey = [snap?.generatedAt || 0, st.rev, st.bmRev, g.at, _inputRev].join('|');
  const key = [coreKey, known ? `k${scopeSig(known)}` : '-', scopeSig(allowed), admin ? 'a' : 'u'].join('|');
  const now = Date.now();
  const r = await memoTake(_invMemo, key, INV_MEMO_MAX, now, async () => {
    // 판정 core — 판본과 무관(같은 세대 · rev 의 관리자 · 운영자 · 범위 계정이 같이 쓴다)
    const core = await memoTake(_coreMemo, coreKey, CORE_MEMO_MAX, now, async () => {
      const bmf = bmFolderMapOf(g.members);   // null = 물리서버 폴더 저장소를 못 읽음 — 그 규칙이 있는 법인의 베어메탈 판정은 '확인 안 됨'(8차 F1)
      const c = await buildCoreAsync({ members: g.members, map: st.map, pins: st.pins, bmFolderOf: bmf, bmFolderUnread: bmf === null }, createYielder(15));
      return { ...c, bmf };
    }, _invStats, 'coreHits', 'coreMisses', coreKey);
    // v2.990: 목록 · 큐에 싣는 순서 — 가린 판본은 보이는 이름 → 보이는 키(`visibleOrder`), 전체 범위 관리자는 수집 순서 그대로.
    // 판정(resolved · 집계)은 **수집 순서 그대로** 돌린다(판본마다 판정이 달라지지 않게) — 큐를 채우는 순회만 이 순서를 쓴다(`queueMembers`).
    const members = visibleOrder(g.members, admin, !!allowed);
    const inv = await buildInventoryAsync({ members: g.members, queueMembers: members, map: st.map, pins: st.pins, core, hostByKey: g.hostByKey, allowed, unreadCorps: g.unreadCorps, bmBlocked: g.bmBlocked, bmHeldKeys: g.bmHeldKeys, uuidUnreadCorps: g.uuidUnreadCorps, corpHold: g.corpHold, hypervHold: g.hypervHold, snapInitial: g.snapInitial, corpNames: g.corpNames, scanEntries: g.scanEntries, adminView: admin, knownCorps: known }, createYielder(15));
    return { inv, members, bmUnread: core.bmf === null };
  }, _invStats, 'hits', 'misses', coreKey);
  return { st, g, inv: r.inv, members: r.members, allowed, admin, bmUnread: r.bmUnread };
}

/**
 * '입력 다시 읽기'(5차 검토 M2 · 결정 ② 쓰기 계정) — 입력 수집(gather)은 스냅샷 세대마다 한 번이라, 이 화면 밖에서 바뀐 입력
 * (등록부 법인 귀속 · iDRAC 화면의 스캔 라벨 · 부품 장애 · Bareos 원장)은 다음 수집 주기까지 옛값이었다. 쓰기 계정이 지금 다시 읽게 한다.
 * 28법인 조인 비용 보호로 프로세스당 FRESH_MIN_MS 에 한 번(화면은 meta.limits 의 값으로 안내 — 숫자를 박지 않는다).
 */
const FRESH_MIN_MS = 30_000;
let _lastFresh = 0;
export function _resetFreshForTest() { _lastFresh = 0; }
function forceFresh(now = Date.now()) {
  if (now - _lastFresh < FRESH_MIN_MS) return { ok: false, waitSec: Math.ceil((FRESH_MIN_MS - (now - _lastFresh)) / 1000), agoSec: Math.max(0, Math.floor((now - _lastFresh) / 1000)) };
  _lastFresh = now;
  _inputRev += 1;   // 진행 중 수집은 비우지 않는다 — gather 가 그 뒤에 잇는다(2차 반증 4)
  return { ok: true };
}
/** 백업 메타를 범위로 자른다 — 범위 계정에 함대 전체의 Bareos 매핑 법인 수를 싣지 않는다(5차 1차 Chromium 확인). */
export function backupMetaFor(g, allowed) {
  const m0 = g.backupMeta || { used: false };
  // 8차 보강 D1: Director 결과를 믿을 수 없는 법인 수(범위 안만) — 화면이 '모름' 의 이유를 말한다
  const unk = m0.used ? [...(g.bareosDirUnknown || [])].filter((vc) => !allowed || allowed.has(vc)).length : 0;
  const m = unk ? { ...m0, resultsUnknown: unk } : m0;
  if (!allowed || !m.used || m.corps == null) return m;
  const n = [...(g.bareosCorps || [])].filter((vc) => allowed.has(vc)).length;
  return n ? { ...m, corps: n } : { used: false };
}
/**
 * 판정 보류 시작 시각(5차 R10 — '보류에는 시한'). 저장하지 않는다 — 이 프로세스가 처음 보류로 본 시각이고 재시작하면 다시 센다(화면이 그렇게 밝힌다).
 * 지우지는 않는다(보류는 지우지 않는 것이 목적) — 오래 보류된 것을 사람이 보고 원인(못 읽는 법인·출처)을 고치게 한다.
 * 정리는 전체 범위 계산에서만 한다(범위 계정 계산은 일부만 보므로 남의 기록을 지우지 않게) · 상한으로 메모리를 묶는다.
 */
const HELD_SINCE_MAX = 50_000;
const _heldSince = new Map();
export function _resetHeldSinceForTest() { _heldSince.clear(); }
export function heldWithSince(list, full, now = Date.now()) {
  const seen = new Set();
  const out = (list || []).map((x) => {
    const hk = `${x.key}|${x.corp || ''}`;   // 반증 B6: 법인별 고정 — 같은 키의 다른 법인 보류는 따로 센다
    seen.add(hk);
    if (!_heldSince.has(hk)) {
      if (_heldSince.size >= HELD_SINCE_MAX) _heldSince.delete(_heldSince.keys().next().value);   // 가장 오래 넣은 것부터 버린다(새 보류가 null 이 되지 않게 — 3차 반증 6)
      _heldSince.set(hk, now);
    }
    return { ...x, heldSince: _heldSince.get(hk) ?? null };
  });
  if (full) for (const k of [..._heldSince.keys()]) if (!seen.has(k)) _heldSince.delete(k);
  return out;
}
/**
 * 5차 R7 · 결정 ⑤ — **범위가 지정된 계정 판본은 베어메탈 서비스태그를 싣지 않는다**(통합 서버 인벤토리 `/insights/fleet` 이 범위 계정에 403 인 것과 같은 기준).
 * 서비스태그는 키(`st:<태그>`)에도 들어 있으므로 베어메탈 키(st:·fl:)는 **프로세스 HMAC 토큰**(`auth/addressMask.js maskedIdToken`)으로 바꿔 싣는다
 * (`fl:` 은 fleetId sha1 이라 주소 공간을 전수하면 되돌릴 수 있다). 토큰은 재시작하면 바뀐다 — 화면은 매번 새로 받아 쓴다.
 * 쓰기 연산은 토큰을 원래 키로 되돌린다(`keyResolverFor`) — 범위 계정이 **원문 베어메탈 키를 보내면 받지 않는다**(태그를 맞혀 보는 길을 막는다).
 * VM 키(iu:·vm:)는 그대로다(instanceUuid·moref 는 서비스태그 기준 밖).
 */
/**
 * 8차 보강 A11: 지우거나 덮어쓴 고정의 **이전 값**(되돌릴 근거) — 서비스별 개수 + 앞 15건(키 → 서비스 · 쓴 사람). 고정 파일은 설정 변경 백업 밖이라(R1)
 * 잘못 누른 대량 정리를 되살릴 근거가 감사 기록뿐이다. 감사 상세 상한(900자) 안에 들게 짧게 만든다.
 */
export function prevPinsText(list = [], budget = 480) {
  if (!list.length) return '';
  const bySvc = new Map(); for (const [, p] of list) { const k = p?.serviceId || '?'; bySvc.set(k, (bySvc.get(k) || 0) + 1); }
  const svc = [...bySvc].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, n]) => `${String(k).slice(0, 40)} ${n}`).join(', ');
  // 반증 B1: 감사 상세 상한(900자) 안에 들게 글자 수로 자른다 — 키 목록 뒤에 붙이면 대량 쓰기에서 통째로 잘려 사라졌다(이전 값을 먼저 싣는다)
  let head = ''; let n = 0;
  for (const [k, p] of list) {
    const one = `${k}→${p?.serviceId || '?'}${p?.by ? `(${String(p.by).slice(0, 24)})` : ''}`;
    if (head.length + one.length + 2 > budget) break;
    head += (head ? ', ' : '') + one; n += 1;
  }
  return ` · 이전 값(서비스별: ${svc}) ${head}${list.length > n ? ` 외 ${list.length - n}건` : ''}`;
}
/** 시험 전용(8차 보강 A10): 고정 쓰기의 판정과 쓰기 사이에 끼어들 함수 — 지금은 그 사이에 양보가 없어 경합을 만들 수 없다. 운영에서는 늘 null. */
let _beforePinsWrite = null;
export function _setBeforePinsWriteForTest(fn) { _beforePinsWrite = typeof fn === 'function' ? fn : null; }
const GHOST_SHOW = 500;          // 검토 화면에 싣는 유령·보류 행 상한(6차 8)
const GHOST_PRUNE_MAX = 5000;    // 유령 정리 한 번에 받는·미리 보여 주는 키 상한
const isBmKey = (k) => typeof k === 'string' && (k.startsWith('st:') || k.startsWith('fl:'));
/**
 * 8차 F5 — 가린 판본의 키 가림 방식(판정 하나): 범위 계정(hide)은 베어메탈 키(st: · fl:) 전부, **비관리자(전체 범위)는 fl: 만**.
 * fl: 은 fleetId 의 sha1 이고 태그를 아직 못 읽은 서버의 fleetId 는 관리 주소다 — 이름은 '이름 가림' 인데 키로 대역을 전수하면 주소가 되돌아왔다
 * (재현: 10.20/16 전수 16ms). 서비스태그(st:)는 비관리자 전체 범위 판본에 원래 실린다(R7 은 범위 계정 기준) — 그대로 둔다.
 * 값: 'bm' · 'fl' · ''(가리지 않음 — 전체 범위 관리자). 예전 호출의 불리언 hide 는 true = 'bm' 으로 읽는다.
 */
export const keyMask = (admin, hide) => (hide ? 'bm' : admin ? '' : 'fl');
const maskModeOf = (v) => (v === true ? 'bm' : v === 'bm' || v === 'fl' ? v : '');
const keyMasked = (k, mode) => (mode === 'bm' ? isBmKey(k) : mode === 'fl' ? typeof k === 'string' && k.startsWith('fl:') : false);
export const pubKey = (k, hide) => (keyMasked(k, maskModeOf(hide)) ? maskedIdToken(k) : k);
/** 가린 판본이 보낸 키 → 원래 키(모르면 ''). 후보는 그 계정 범위 안 구성원·고정 키만. 가리는 종류의 원문 키는 받지 않는다(맞혀 보는 길을 막는다). */
export function keyResolverFor(hide, candidates = []) {
  const mode = maskModeOf(hide);
  if (!mode) return (k) => k;
  let byToken = null;
  return (k) => {
    if (typeof k !== 'string' || !k) return '';
    if (k.startsWith(MASK_TOKEN_PREFIX)) {
      if (!byToken) { byToken = new Map(); for (const c of candidates) if (keyMasked(c, mode)) byToken.set(maskedIdToken(c), c); }
      return byToken.get(k) || '';
    }
    return keyMasked(k, mode) ? '' : k;
  };
}
export const maskName = (m, admin, hide = false) => {
  if (!admin && m.kind === 'bm' && m.nameIsAddr) return maskedAddressName(m.name);
  // 이름이 곧 서비스태그인 베어메탈(호스트 이름 없이 등록) — 범위 계정 판본에서는 이름도 가린다(R7)
  if (hide && m.kind === 'bm' && m.serviceTag && lc(m.name) === lc(m.serviceTag)) return `서버 ${pubKey(m.key, true).slice(-6)}`;
  // 이름에 태그가 들어 있으면(iDRAC 기본 이름 'idrac-<태그>' 등) 그 부분만 가린다(4차 반증 3). 정규식 없이 선형으로(외부 입력).
  if (hide && m.kind === 'bm' && t(m.serviceTag).length >= TAG_MASK_MIN) return stripTag(m.name, m.serviceTag);
  return m.name;
};

/** 이름에서 태그(대소문자 무시)를 '•••' 로 바꾼다 — 길이를 먼저 자르고 indexOf 로(외부 입력에 정규식 금지). */
export function stripTag(name, tag) {
  const n = String(name ?? '').slice(0, 256); const tg = lowSameLen(String(tag ?? '').trim());
  if (!tg) return n;
  // 길이가 바뀌는 소문자화('İ' → 'i̇' 2글자)로 색인이 어긋나면 태그 대신 엉뚱한 글자를 가리고 태그가 드러났다(2차 반증 5) — 글자별로 길이를 지킨다
  const low = lowSameLen(n); let out = ''; let i = 0;
  for (let j = low.indexOf(tg); j >= 0; j = low.indexOf(tg, i)) { out += `${n.slice(i, j)}•••`; i = j + tg.length; }
  return out + n.slice(i);
}

/**
 * v2.990(v2.989 반증 B-6) — **가린 판본의 목록 순서는 보이는 이름 → 보이는 키**.
 * 입력 수집 순서는 함대 정렬(전력 내림차순 → **원문** 이름 — `insights/fleetInventory.js`)이다. 그대로 실으면 이름이 전부 'idrac-•••' 로 보이는 서버들이
 * 원문 태그 순으로 나와 가린 서비스 태그(범위 계정) · 가린 주소(비관리자)의 상대 순서가 드러났다. 순서는 **그 계정이 응답에서 보는 값만으로** 정한다.
 *  · 가린 판본 = 범위 계정(`hide`) 또는 비관리자(`!admin`) — 판정은 `isMaskedView` 하나. 전체 범위 관리자 판본(가리는 것이 없다)은 받은 순서 그대로 돌려준다.
 *  · 자르기(CAP · slice) **앞에** 부른다 — 자른 뒤 정렬하면 '어느 것이 잘렸는가' 로 원문 순서가 남는다.
 *  · 이름이 같으면 키(토큰) 순 — 토큰은 프로세스 HMAC 이라 원문 순서와 무관하다. 찾기(`bmFolders.js /search` — 반증 6)와 같은 비교 하나를 쓴다.
 * 원본 배열은 고치지 않는다(입력 수집 결과는 여러 요청이 함께 쓴다).
 */
const VISIBLE_COLLATOR = new Intl.Collator('ko');   // localeCompare(…, 'ko') 와 같은 비교 — 요청마다 만들지 않는다(실측: 6,500건 15ms → 5.5ms)
export const isMaskedView = (admin, hide) => !!hide || !admin;
export function visibleOrder(list, admin, hide, { nameOf = (x) => maskName(x, admin, hide), keyOf = (x) => pubKey(x.key, keyMask(admin, hide)), always = false } = {}) {
  if (!always && !isMaskedView(admin, hide)) return list;
  const deco = list.map((x) => ({ x, n: String(nameOf(x) ?? ''), k: String(keyOf(x) ?? '') }));
  deco.sort((a, b) => VISIBLE_COLLATOR.compare(a.n, b.n) || (a.k < b.k ? -1 : a.k > b.k ? 1 : 0));
  return deco.map((d) => d.x);
}
/** 이름이 실리지 않는 키 목록(유령 · 정리 미리보기 · 불일치) — 보이는 키 순. */
export const visibleKeyOrder = (keys, admin, hide, keyOf = (k) => pubKey(k, keyMask(admin, hide))) => visibleOrder(keys, admin, hide, { nameOf: () => '', keyOf });

function memberRow(m, r, admin, hide = false, allowed = null) {
  return {
    key: pubKey(m.key, keyMask(admin, hide)), keyKind: m.keyKind, kind: m.kind, ...(m.platform ? { platform: m.platform } : {}), corp: m.corp, name: maskName(m, admin, hide), serviceId: r.serviceId, src: r.src, via: r.src === 'folder' || r.src === 'bmfolder' || r.src === 'scan' || r.src === 'tag' || r.src === 'rule' ? r.via : '',
    reason: r.reason || '', drift: !!r.drift, unchecked: !!r.unchecked, ...(r.uncheckedBy ? { uncheckedBy: r.uncheckedBy } : {}),
    // 반증 C1: 범위 계정에는 범위 밖 법인의 잠든 고정을 알리지 않는다(큐 · 개수에서 뺀 것과 같은 기준 — B7)
    pinMismatch: r.pinMismatch && (!allowed || (r.pinMismatch.corps || [r.pinMismatch.corp]).some((c) => allowed.has(c))) ? true : undefined,
    // 반증 N7: 고정한 구성원도 자동 판정을 확인하지 못했으면 알린다(판정은 auto 에 있다 — unchecked 는 고정 행에서 늘 false 였다)
    ...(r.src === 'pin' && r.auto?.unchecked ? { autoUnchecked: true, uncheckedBy: r.auto.uncheckedBy || '' } : {}),
    autoServiceId: r.src === 'pin' ? (r.auto?.serviceId || null) : undefined,
    powered: m.powered, cores: m.cores, memGB: m.memGB, storageGB: m.kind === 'vm' ? m.storageGB : undefined,
    usage: m.usage ? { state: m.usage.state, cpu: m.usage.cpuPct ?? null, mem: m.usage.memPct ?? null, src: m.usage.src || null } : null,
    faults: m.faults, backup: m.backup, host: m.host || '', ip: m.kind === 'vm' ? m.ip : '', folderPath: m.kind === 'vm' ? m.folderPath : undefined,
    serviceTag: m.kind === 'bm' && !hide ? m.serviceTag : undefined, source: m.kind === 'bm' ? m.source : undefined, scanEntry: m.scan ? m.scan.entryId : undefined,
    // 태그 여럿(5차 M5·R14) — 태그로 정해진 구성원만. 값은 소문자 정렬 순 최대 8개 · 둘 이상의 서비스에 걸리면 tagAmbiguous
    tagValues: r.src === 'tag' && r.multi ? r.tagValues : undefined, tagAmbiguous: r.src === 'tag' && r.tagAmbiguous ? true : undefined,
    ruleOverlap: (r.src === 'rule' || r.src === 'bmfolder') && r.ruleOverlap ? r.ruleOverlap : undefined,
  };
}

export function registerSvcInventory(api) {
  // ── 메인: 트리·서비스별 집계·전역 축·큐 개수 ──
  api.get('/tools/svc-inventory', toolsPerm, async (req, res) => {
    const snap = store.get();
    if (req.query.fresh === '1') {
      if (!writerOk(req.user)) return res.status(403).json({ ok: false, error: 'forbidden', reason: '입력 다시 읽기는 쓰기 계정(관리자·운영자)만 쓸 수 있습니다.' });
      const f = forceFresh();
      // 상한은 포탈 전체에 하나다 — 다른 사용자가 방금 읽었을 수 있고, 그 입력은 일반 새로고침으로 이미 받을 수 있다(2차 반증 3)
      if (!f.ok) return res.status(429).json({ ok: false, error: 'tooSoon', reason: `입력은 ${f.agoSec}초 전에 이미 다시 읽었습니다(다른 사용자일 수 있습니다) — 새로고침하면 그 입력이 보입니다. ${f.waitSec}초 뒤에 다시 읽을 수 있습니다.`, waitSec: f.waitSec, agoSec: f.agoSec });
    }
    const err = storeLoadError();
    // 화면 반증 11c S11c-2: 읽기 오류(파일은 온전)면 초기화를 권하지 않는다 — 초기화가 읽히는 원본을 .corrupt 로 치웠다. 저장소가 30초마다 다시 읽는다.
    //   11d S11d-4: 하나는 읽기 오류 · 하나는 손상(mixed)이면 '원본은 그대로' 만 말하지 않는다 — 사유는 util/storeUnreadReason.js 하나(물리서버 폴더와 같은 판정).
    if (err) return res.status(503).json({ ok: false, error: 'registryUnreadable', reason: storeUnreadReason(err, '서비스 인벤토리 저장소') || `서비스 인벤토리 저장소를 읽지 못했습니다 — ${err.map || err.pins}. 빈 트리로 시작하지 않습니다(백업 복원 또는 전체 범위 관리자의 초기화).`, corrupt: err, canReset: !err.readError && fleetAdmin(req.user, snap), ...(err.readError ? { readError: true } : {}), ...(err.mixed ? { mixed: true } : {}) });
    // 8차 F3: 물리서버 폴더 경로 목록은 그 도구(bm-folders) 접근이 있는 계정에만 — 물리서버 폴더 쪽이 svcLinks 를 svc-inventory 접근으로 거르는 것과 짝. 캐시 열쇠에도 넣는다
    const bmfOk = userToolAllowed(req.user, 'bm-folders');
    const extraKey = `${scopeKey(req.user, snap)}|w${writeKeyOf(req.user, snap)}|${isAdminDetailUser(req.user) ? 'a' : 'u'}|f${bmfOk ? 1 : 0}|r${storeRev()}|b${bmfRevSafe()}|i${_inputRev}|s${storeSaveError() ? 1 : 0}`;   // s: 디스크 저장 실패 표지(8차 보강 A7 — 세대가 그대로여도 띠가 바뀐다)
    const genKey = `r${storeRev()}.b${bmfRevSafe()}.i${_inputRev}`;   // 8차 보강 C7: 쓰기 · 입력 다시 읽기마다 옛 응답을 캐시에서 버린다(같은 세대 안에서도)
    const compact = req.query.compact === '1';   // 8차 보강 C10 · 반증 4: 빈 집계 압축은 새 화면이 청할 때만
    await memoJson(req, res, 'svc-inventory', async (s) => {
      const { st, g, inv, allowed, bmUnread } = await inventoryFor(req, s);
      const q = inv.queues;
      const mm = allowed ? q.mismatch.filter((x) => allowed.has(x.pinCorp)) : q.mismatch;   // 반증 B7: 범위 밖 법인의 잠든 고정은 세지 않는다
      return {
        ok: true, at: g.at, rev: st.rev, scoped: !!allowed,
        settings: { tagCategory: st.map.settings.tagCategory || '' },
        canFleet: fleetAdmin(req.user, s), canWrite: writerOk(req.user),
        corps: (() => {
          // v2.987: 법인마다 물리서버 폴더 경로(명시 폴더 ∪ 서버가 놓인 경로 · 조상 포함) — 소속 규칙 탭의 '물리서버 폴더 규칙' 고르기 목록
          const bmf = bmfOk ? bmFolderPathsOf(g.members) : new Map();
          return inv.corps.map((c) => ({ ...c, writable: writableOf(req.user, s, c.vcenterId), bmFolders: bmf.get(c.vcenterId) || [], ...(bmfOk ? {} : { bmFoldersDenied: true }) }));
        })(),
        // 8차 보강 C10(4축 F4 — 응답 3.4MB 현실 / 9.8MB 전형, 대부분 빈 서비스의 같은 집계): 구성원이 없는 서비스 · 전역의 집계는 null 로 싣고
        //   그 한 벌을 emptyStat 으로 한 번만 보낸다 — 화면이 받자마자 채운다(svcInventoryText.js withEmptyStats).
        //   반증 4: 새 화면이 ?compact=1 을 보낼 때만 — 업그레이드 전에 열어 둔 탭(옛 번들)은 stat 을 가드 없이 읽어 깨졌다(응답 캐시 열쇠에 주소가 들어가 둘이 섞이지 않는다).
        ...(compact ? { emptyStat: inv.emptyStat } : {}),
        services: compact ? inv.services.map((x) => (x.stat === inv.emptyStat ? { ...x, stat: null } : x)) : inv.services, noCorp: inv.noCorp,
        global: compact ? { ...inv.global, globals: inv.global.globals.map((x) => (x.stat === inv.emptyStat ? { ...x, stat: null } : x)) } : inv.global,
        queues: { unassigned: q.unassigned.reduce((a, x) => a + x.n, 0), unassignedGroups: q.unassigned.length, unmapped: q.unmapped.length, drift: q.drift.length, mismatch: new Set(mm.map((x) => x.key)).size, redundant: q.redundant.length, ghosts: q.ghosts.length, ghostsHeld: q.ghostsHeld.length, orphaned: q.orphaned.length, tagAmbiguous: q.tagAmbiguous.length, ruleOverlap: q.ruleOverlap.length, aliasPins: q.aliasPins.length, dangling: q.dangling.length },
        // 법인을 고른 화면의 탭 숫자가 KPI 와 같은 기준이 되도록 법인별로도 센다(전 법인 숫자를 법인 화면에 쓰지 않는다).
        queuesByCorp: (() => {
          const o = {};
          const bump = (c, k, n = 1) => { const id = c || ''; (o[id] ||= { unassigned: 0, unmapped: 0, drift: 0, ghosts: 0, ghostsHeld: 0, mismatch: 0, redundant: 0, orphaned: 0, tagAmbiguous: 0, ruleOverlap: 0, aliasPins: 0, dangling: 0 })[k] += n; };
          for (const x of q.unassigned) bump(x.corp, 'unassigned', x.n);
          for (const x of q.unmapped) bump(x.corp, 'unmapped');
          for (const x of q.drift) bump(x.corp, 'drift');
          for (const x of q.ghosts) bump(x.corp, 'ghosts');
          for (const x of q.ghostsHeld) bump(x.corp, 'ghostsHeld');
          // 구성원 수로 센다 — 한 구성원이 새 키·옛 키 불일치를 함께 가지면 행이 둘이다(6차 반증 2회차 R1)
          { const seen = new Set(); for (const x of mm) { if (seen.has(x.key)) continue; seen.add(x.key); bump(x.corp, 'mismatch'); } }
          for (const x of q.redundant) bump(x.corp, 'redundant');
          for (const x of q.tagAmbiguous) bump(x.corp, 'tagAmbiguous');
          for (const x of q.ruleOverlap) bump(x.corp, 'ruleOverlap');
          for (const x of q.aliasPins) bump(x.corp, 'aliasPins');
          for (const x of q.dangling) bump(x.corp, 'dangling');
          for (const x of q.orphaned) bump(x.corp, 'orphaned');
          return o;
        })(),
        // bmFoldersUnread(8차 F1): 물리서버 폴더 저장소를 못 읽는 동안 그 규칙을 판정에 쓰지 못한다 — 화면이 띄운다(불필요한 고정 · 드리프트는 그 동안 보류)
        meta: { bmFoldersUnread: !!bmUnread, faults: g.faultsMeta, backup: backupMetaFor(g, allowed), unreadCorps: [...g.unreadCorps].filter((v) => !allowed || allowed.has(v)), bmBlocked: g.bmBlocked, sourceErrors: fleetAdmin(req.user, s) ? g.sourceErrors : [],   // 8차 보강 A18: 오류 원문은 전체 범위 관리자만(비관리자 · 쓰기 범위 관리자에게 싣지 않는다)
          storeUnsaved: !!storeSaveError(), limits: { ...LIMITS, freshMinMs: FRESH_MIN_MS }, snapAt: s?.generatedAt || null, inputsAt: g.at,
          // 8차 보강 D2 · D7: 첫 수집 전 · 꺼진 법인(범위 안) · '확인 안 됨' 원인별 수 — 원문 없이 이유를 밝힌다(합계가 부분 합인 까닭 · 판정 보류 까닭)
          heldCorps: [...(g.corpHold || new Map())].filter(([v]) => !allowed || allowed.has(v)).map(([vc, why]) => ({ vc, why })),
          uncheckedBy: inv.uncheckedBy || {} },
      };
    }, { ttlMs: 12_000, extraKey, genKey, dropSuperseded: true });
  });

  // ── 구성원 + 파생 호스트 ──
  api.get('/tools/svc-inventory/members', toolsPerm, async (req, res) => {
    try {
      const snap = store.get();
      if (storeLoadError()) return res.status(503).json({ ok: false, error: 'registryUnreadable' });
      const { g, inv, members, allowed, admin, st } = await inventoryFor(req, snap);
      const corp = t(req.query.corp); const svc = t(req.query.service); const gid = t(req.query.global); const unassigned = req.query.unassigned === '1';
      // 법인 귀속이 없는 미지정 구성원만(6차 6 — 예전에는 corp='' 가 '조건 없음' 으로 읽혀 전 법인 미지정이 나왔다). 범위 계정에는 싣지 않는다.
      const nocorp = req.query.nocorp === '1';
      if (corp && allowed && !allowed.has(corp)) return res.status(404).json({ ok: false, reason: '법인(vCenter)을 찾지 못했습니다.' });
      const svcCorp = svc ? inv.services.find((s) => s.id === svc)?.corp : null;
      if (svc && !svcCorp) return res.status(404).json({ ok: false, reason: '서비스를 찾지 못했습니다.' });
      const gSvc = gid ? new Set(inv.services.filter((s) => s.globalId === gid).map((s) => s.id)) : null;
      const pick = (m) => {
        if (allowed && !allowed.has(m.corp)) return false;
        if (nocorp) return !m.corp && !inv.resolved.get(m.key)?.serviceId;
        if (corp && m.corp !== corp) return false;
        const r = inv.resolved.get(m.key);
        if (svc) return r.serviceId === svc;
        if (gSvc) return !!r.serviceId && gSvc.has(r.serviceId);
        if (unassigned) return !r.serviceId;
        return !!corp;   // 법인만 주면 그 법인 전부 — 아무 조건도 없으면 빈 목록(전 함대를 한 번에 내리지 않는다)
      };
      const list = members.filter(pick);   // 가린 판본은 보이는 순서(v2.990) — 자르기(CAP)보다 먼저
      const CAP = 5000;
      const rows = list.slice(0, CAP).map((m) => memberRow(m, inv.resolved.get(m.key), admin, !!allowed, allowed));
      // 영향 호스트 — 호스트별 VM 을 한 번만 묶는다(전 법인 보기에서 호스트 수 × 구성원 수로 돌지 않게).
      const hostOf = (m) => hostKeyOf(m.corp, m.host);
      const listByHost = new Map();
      for (const m of list) if (m.kind === 'vm' && m.host) { const hk = hostOf(m); listByHost.set(hk, (listByHost.get(hk) || 0) + 1); }
      const onHostBy = new Map();
      for (const m of g.members) {
        if (m.kind !== 'vm' || !m.host) continue;
        const hk = hostOf(m); if (!listByHost.has(hk)) continue;
        if (!onHostBy.has(hk)) onHostBy.set(hk, []);
        onHostBy.get(hk).push(m);
      }
      const nameOfSvc = new Map(inv.services.map((s) => [s.id, s.name]));
      // '함께 떠받치는 서비스' 는 **다른** 서비스다 — 전역 서비스로 볼 때 자기 법인 서비스 id 도 뺀다(예전에는 svc 만 빼서 NTP 호스트에 NTP 가 떴다).
      const self = new Set([svc, ...(gSvc || [])].filter(Boolean));
      const hosts = [...listByHost.keys()].map((hk) => {
        const h = g.hostByKey.get(hk) || { name: hk.slice(hk.indexOf('|') + 1), corp: hk.slice(0, hk.indexOf('|')), usage: null, faults: null };
        const onHost = onHostBy.get(hk) || [];
        const mine = listByHost.get(hk) || 0;
        const others = [...new Set(onHost.map((m) => inv.resolved.get(m.key)?.serviceId).filter((id) => id && !self.has(id)).map((id) => nameOfSvc.get(id) || id))].slice(0, 20);
        const unassignedOn = onHost.filter((m) => !inv.resolved.get(m.key)?.serviceId).length;
        return { name: h.name, corp: h.corp, serviceTag: allowed ? '' : (h.serviceTag || ''), usage: h.usage, faults: h.faults, vmHere: mine, others, unassignedOn };
      }).sort((a, b) => b.vmHere - a.vmHere || a.name.localeCompare(b.name));
      res.json({ ok: true, rev: st.rev, members: rows, omitted: Math.max(0, list.length - CAP), hosts, faults: g.faultsMeta, backup: backupMetaFor(g, allowed) });
    } catch (e) { if (!res.headersSent) res.status(500).json({ ok: false, reason: String(e?.message || e).slice(0, 300) }); }
  });

  // ── 운영 큐: 미지정 묶음 · 매핑 안 된 값 · 드리프트 · 법인 불일치 · 유령(판정 보류 포함) ──
  api.get('/tools/svc-inventory/queues', toolsPerm, async (req, res) => {
    try {
      const snap = store.get();
      if (storeLoadError()) return res.status(503).json({ ok: false, error: 'registryUnreadable' });
      const { inv, allowed, admin, st, g } = await inventoryFor(req, snap);
      const corp = t(req.query.corp);
      if (corp && allowed && !allowed.has(corp)) return res.status(404).json({ ok: false, reason: '법인(vCenter)을 찾지 못했습니다.' });
      const q = inv.queues;
      // nocorp=1 — 트리 '(법인 미지정)': 법인 귀속 없는 항목만(6차 6). 범위 계정 큐에는 원래 법인 없는 항목이 없다(buildQueues inScope).
      const nocorp = req.query.nocorp === '1';
      const inCorp = (x) => (nocorp ? !x.corp : !corp || x.corp === corp);
      const byKey = new Map(g.members.map((m) => [m.key, m]));
      const hide = !!allowed;   // R7 — 범위 계정 판본은 베어메탈 키를 토큰으로
      const km = keyMask(admin, hide);   // 8차 F5 — 비관리자는 fl: 키도 토큰으로
      const mask = (list) => list.map((x) => ({ ...x, key: pubKey(x.key, km), name: byKey.get(x.key) ? maskName(byKey.get(x.key), admin, hide) : x.name }));
      const maskKeyOnly = (list) => list.map((x) => ({ ...x, key: pubKey(x.key, km) }));
      res.json({
        ok: true, rev: st.rev,
        unassigned: q.unassigned.filter(inCorp).map((x) => ({ ...x, names: mask(x.names), keys: x.keys.map((k) => pubKey(k, km)) })),
        // 8차 보강 C6(4축 F6): 드리프트 · 불일치도 다른 큐처럼 '전체 수 + 앞 QUEUE_SHOW 건'(예전: 상한 없이 2,500행 — 응답 830KB)
        unmapped: q.unmapped.filter(inCorp), ...(() => { const l = q.drift.filter(inCorp); return { drift: mask(l.slice(0, QUEUE_SHOW)), driftN: l.length }; })(),
        // 고정이 가리키는 법인이 이 계정 범위 밖이면 그 법인 id·서비스 id 를 싣지 않는다(6차 5 — '어딘가 다른 법인에 고정돼 있다' 만)
        // 옛 키(별칭) 불일치 행의 aliasKey 도 베어메탈이면 토큰으로(R7 — fl:·st: 원문을 범위 계정에 싣지 않는다)
        // 반증 B7(법인별 고정): 범위 밖 법인의 잠든 고정은 이 법인 판정과 무관하다 — 범위 계정에는 싣지 않는다(예전: '범위 밖 법인' 행으로 법인 수가 드러났고 처리할 수 없는 행이 검토 수에 남았다)
        ...(() => {
          const l = q.mismatch.filter(inCorp).filter((x) => !allowed || allowed.has(x.pinCorp));
          return { mismatchN: l.length, mismatch: mask(l.slice(0, QUEUE_SHOW)).map((x) => ({ ...x, ...(x.aliasKey ? { aliasKey: pubKey(x.aliasKey, km) } : {}) }))
            .map((x) => (allowed && !allowed.has(x.pinCorp) ? { ...x, pinCorp: '', serviceId: '', pinCorpHidden: true } : x)) };
        })(),
        // 불필요한 고정 — 고른 법인 것만(5차 반증 R9: 예전에는 법인을 골라도 전 범위 합계였다) · 정리 버튼이 키를 쓰므로 500건까지 싣는다.
        redundant: (() => { const l = q.redundant.filter(inCorp); return { n: l.length, items: mask(l.slice(0, LIMITS.pinBatch)) }; })(),
        tagAmbiguous: (() => { const l = q.tagAmbiguous.filter(inCorp); return { n: l.length, items: mask(l.slice(0, 200)) }; })(),
        ruleOverlap: (() => { const l = q.ruleOverlap.filter(inCorp); return { n: l.length, items: mask(l.slice(0, 200)) }; })(),
        // 옛 키로 저장된 고정(R15) — 옛 키(aliasKey)도 베어메탈이면 토큰으로
        // movable = '새 키로 옮기기' 가 실제로 무언가 할 법인(옛 키만 있음·중복) — 충돌만 남은 법인에는 버튼을 열지 않는다(6차 남긴 것 ③)
        aliasPins: (() => { const l = q.aliasPins.filter(inCorp); return { n: l.length, corps: [...new Set(l.map((x) => x.corp))], movable: [...new Set(l.filter((x) => x.state === 'alias' || x.state === 'dup').map((x) => x.corp))], items: mask(l.slice(0, 200)).map((x) => ({ ...x, aliasKey: pubKey(x.aliasKey, km) })) }; })(),
        // 판정 보류(5차 R10): 언제부터(이 포탈 프로세스가 처음 본 시각 — 재시작하면 다시 센다) · 무엇이 막혔는지. 출처 문구는 관리자 판본만(장비·수집 서버 이름).
        // 유령·보류는 앞 GHOST_SHOW 건만 싣고 전체 개수·법인별 개수를 따로 준다(6차 8 — 실측: 상한 없이 고정 5만 건이면 응답 4.8MB). 정리 버튼은 법인별 개수로 연다.
        ...(() => {
          // 유령 · 보류는 고정 저장 순서(= 누군가 고정을 건 순서 — 관리자가 함대 순서 목록에서 한꺼번에 걸었으면 원문 순서)다 — 가린 판본은 보이는 키 순(v2.990), 자르기보다 먼저
          // 8차 보강 C6: 보이는 키 순 정렬은 판본(inv)마다 한 번(유령 5만 건을 요청마다 정렬 · 토큰 계산하던 것 — 운영자 판본 43~75ms) · 법인 거르기는 순서를 지킨다
          let ord = _queueOrder.get(inv);
          if (!ord) { const byKeyOrder = (l) => visibleKeyOrder(l, admin, hide, (x) => pubKey(x.key, km)); ord = { ghosts: byKeyOrder(q.ghosts), held: byKeyOrder(q.ghostsHeld) }; _queueOrder.set(inv, ord); _queueOrderStats.sorts += 1; }
          const gl = ord.ghosts.filter(inCorp); const hl = heldWithSince(ord.held, !allowed).filter(inCorp);
          const byCorp = {}; for (const x of gl) byCorp[x.corp] = (byCorp[x.corp] || 0) + 1;
          return { ghosts: maskKeyOnly(gl.slice(0, GHOST_SHOW)), ghostsN: gl.length, ghostsByCorp: byCorp, ghostsHeld: maskKeyOnly(hl.slice(0, GHOST_SHOW)), ghostsHeldN: hl.length };
        })(),
        orphaned: q.orphaned.filter(inCorp).length, bmBlocked: g.bmBlocked,
        // 없는 서비스를 가리키는 고정(7차 반증 5) — 판정은 자동으로 돌아가 있다. 행의 '고정 지우기' 로 지운다
        dangling: mask(q.dangling.filter(inCorp).slice(0, 200)).map((x) => ({ ...x, ...(x.aliasKey ? { aliasKey: pubKey(x.aliasKey, km) } : {}) })),
        // 문구(장비·수집 서버 이름)는 **전체 범위** 관리자만 — 범위가 지정된 관리자에게 다른 법인 출처 이름을 싣지 않는다(3차 반증 2 · sourceErrors 와 같은 기준)
        // 8차 보강 A16: 범위 계정에는 함대 전체의 못 읽은 출처 수 · 종류를 싣지 않는다(물리서버 폴더의 { any } 와 같은 기준 — bmBlocked 불리언만)
        bmBlockedSources: g.bmBlocked && !allowed ? (g.bmBlockedSources || []).map((u) => (admin ? u : { source: u.source })) : [],
      });
    } catch (e) { if (!res.headersSent) res.status(500).json({ ok: false, reason: String(e?.message || e).slice(0, 300) }); }
  });

  // ── 한 대씩 고정 후보 ──
  api.get('/tools/svc-inventory/candidates', toolsPerm, async (req, res) => {
    try {
      const snap = store.get();
      // 손상 저장소면 빈 트리 기준(전부 '미소속')으로 답하지 않는다(5차 검토 M6 — members·queues 와 같은 규칙).
      if (storeLoadError()) return res.status(503).json({ ok: false, error: 'registryUnreadable', reason: '서비스 인벤토리 저장소를 읽지 못했습니다.' });
      const { inv, members, allowed, admin } = await inventoryFor(req, snap);
      const kind = req.query.kind === 'vm' ? 'vm' : 'bm';
      const corp = t(req.query.corp); const qq = lc(req.query.q).slice(0, 64); const onlyUn = req.query.unassignedOnly !== '0';
      const hide = !!allowed;   // R7 — 범위 계정은 서비스태그로 찾지 않는다(찾기가 태그를 맞혀 보는 길이 되지 않게)
      const km = keyMask(admin, hide);   // 8차 F5
      if (corp && allowed && !allowed.has(corp)) return res.status(404).json({ ok: false, reason: '법인(vCenter)을 찾지 못했습니다.' });
      // 가린 판본은 보이는 순서(v2.990 — `inventoryFor` 의 members) · 자르기(CAP)보다 먼저
      const list = members.filter((m) => m.kind === kind && m.corp && (!allowed || allowed.has(m.corp)) && (!corp || m.corp === corp)
        && (!onlyUn || !inv.resolved.get(m.key)?.serviceId)
        && (!qq || lc(maskName(m, admin, hide)).includes(qq) || (!hide && lc(m.serviceTag).includes(qq)) || lc(m.folderPath).includes(qq) || lc(m.ip).includes(qq)));
      const CAP = 2000;
      res.json({ ok: true, items: list.slice(0, CAP).map((m) => ({ key: pubKey(m.key, km), name: maskName(m, admin, hide), kind: m.kind, ...(m.platform ? { platform: m.platform } : {}), corp: m.corp, serviceTag: hide ? '' : (m.serviceTag || ''), folderPath: m.folderPath ?? null, source: m.source || '', scanEntry: m.scan?.entryId || '', serviceId: inv.resolved.get(m.key)?.serviceId || null, src: inv.resolved.get(m.key)?.src || 'none' })), omitted: Math.max(0, list.length - CAP) });
    } catch (e) { if (!res.headersSent) res.status(500).json({ ok: false, reason: String(e?.message || e).slice(0, 300) }); }
  });

  // ── CSV(범위 안 구성원 전부) ──
  api.get('/tools/svc-inventory.csv', toolsPerm, csvPerm, async (req, res) => {
    if (storeLoadError()) return res.status(503).json({ ok: false, error: 'registryUnreadable', reason: '서비스 인벤토리 저장소를 읽지 못해 내보내지 않았습니다(빈 트리 기준 파일을 만들지 않습니다).' });
    const lock = acquireExport('svc-inventory-csv', req);
    if (!lock.ok) return res.status(lock.status).json(lock.body);
    try {
      const snap = store.get();
      const { g, inv, members, allowed, admin } = await inventoryFor(req, snap);
      const svcById = new Map(inv.services.map((s) => [s.id, s]));
      // 시안 충실 v3.117(판 '구성원 CSV'): ?service=<id> 면 그 서비스 구성원만 — inv.services 는 이미 범위 안 법인만이라 범위 밖 · 없는 서비스는 404(구성원 API 와 같은 응답).
      //   열 · 가림 · 내보내기 잠금은 전체 CSV 와 같은 경로를 탄다(따로 만들지 않는다).
      const onlySvc = t(req.query.service);
      if (onlySvc && !svcById.has(onlySvc)) return res.status(404).json({ ok: false, reason: '서비스를 찾지 못했습니다.' });
      const SRC = { pin: '고정', folder: 'vCenter 폴더 규칙', bmfolder: '물리서버 폴더 규칙', scan: '스캔 엔트리', tag: '태그', rule: '이름 규칙', none: '미지정' };
      // 5차 M11·R19: 전역 서비스·등급·담당자 · 드리프트 · 키 종류 · 백업은 화면과 같은 말(영문 코드 금지)
      const BACKUP = { ok: '성공', fail: '실패·지연', never: '백업 전', off: '잡 꺼짐', cancel: '취소', none: '잡 없음' };   // 8차 보강 D1(Bareos 분류)
      const KEY_KIND = { instanceUuid: 'instanceUuid', hypervId: 'Hyper-V VMId', moref: 'moref(임시)', serviceTag: '서비스태그', fleetId: 'fleetId(임시)' };
      const globalById = new Map((inv.global?.globals || []).map((x) => [x.id, x]));
      const lines = [CSV_BOM + csvLine(['법인', '폴더', '서비스', '전역 서비스', '등급', '담당자', '종류', '이름', '키', '키 종류', '소속 근거', '근거 값', '드리프트', '전원', 'CPU%', '메모리%', 'vCPU/코어', '메모리GB', '스토리지GB', '부품 장애', '백업 24h', '호스트', 'IP'])];
      for (const m of members) {   // 가린 판본은 보이는 순서(v2.990)
        if (allowed && !allowed.has(m.corp)) continue;
        if (!m.corp && allowed) continue;
        const r = inv.resolved.get(m.key);
        if (onlySvc && r.serviceId !== onlySvc) continue;
        const s = r.serviceId ? svcById.get(r.serviceId) : null;
        const gl = s?.globalId ? globalById.get(s.globalId) : null;
        // 드리프트 칸 — 고정한 구성원만 뜻이 있다. 자동 판정을 모르면(태그 못 읽음) '없음' 과 구별해 적는다(3차 반증 9)
        const drift = r.src !== 'pin' ? '' : r.drift ? `고정과 다름(자동: ${svcById.get(r.auto?.serviceId)?.name || r.auto?.serviceId || '—'})`
          : r.auto?.unchecked ? '모름(윗 순위 입력을 못 읽어 자동 판정 확인 안 됨)'
          // 8차 보강 D3: '고정 유지' 로 검토한 드리프트(drift false)는 '같음' 이 아니다 — 자동 판정이 여전히 다르다
          : r.auto?.serviceId && r.auto.serviceId !== r.serviceId ? `다름 — 고정 유지 검토함(자동: ${svcById.get(r.auto.serviceId)?.name || r.auto.serviceId})`
          : r.auto?.serviceId ? '같음' : '자동 판정 없음';
        lines.push(csvLine([g.corpNames.get(m.corp) || m.corp || '(법인 미지정)', s?.path || '', s?.name || '(미지정)', gl?.name || '', s ? (s.tier ?? '') : '', s?.owner || '',
          m.kind === 'vm' ? 'VM' : '베어메탈', maskName(m, admin, !!allowed), pubKey(m.key, keyMask(admin, !!allowed)), KEY_KIND[m.keyKind] || m.keyKind || '', SRC[r.src] || r.src, r.via || r.reason || '', drift,
          m.powered === true ? '켜짐' : m.powered === false ? '꺼짐' : '모름', m.usage?.cpuPct ?? '', m.usage?.memPct ?? '', m.cores ?? '', m.memGB ?? '', m.kind === 'vm' ? (m.storageGB ?? '') : '',
          m.faults == null ? '' : m.faults, m.kind !== 'vm' ? '' : m.backup === undefined ? '해당 없음' : (m.backup === null ? '모름' : (Object.hasOwn(BACKUP, m.backup) ? BACKUP[m.backup] : '모름')), m.host || '', m.kind === 'vm' ? m.ip : '']));
      }
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      // 파일 이름에는 서비스 id 의 안전한 글자만(이름은 한글 · 따옴표가 들어갈 수 있어 싣지 않는다)
      const svcTag = onlySvc ? `-${onlySvc.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40) || 'svc'}` : '';
      res.setHeader('Content-Disposition', `attachment; filename="svc-inventory${svcTag}-${todayStamp()}.csv"`);
      res.send(lines.join('\r\n'));
    } catch (e) { if (!res.headersSent) res.status(500).json({ ok: false, reason: String(e?.message || e).slice(0, 300) }); }
    finally { lock.release(); }
  });

  // ── 쓰기 연산 하나로 ──
  // 8차 F4: 글자로 받는 칸 전부 — 객체 · 배열이면 '[object Object]' · 'DB,X' 규칙으로 저장되거나 500 이었다(재현). 웹 본문은 이 칸을 모두 글자로 보낸다.
  // 8차 보강 A9: 목록 밖 칸(keys 원소 · key · expect · expectAuto …)의 `{"toString":1}` 이 String() · Number() 에서 던져 500 이었다 — 자기 속성 함정을 지운다(그 뒤 각 검사가 거른다)
  api.post('/tools/svc-inventory/op', writeRole, toolsPerm, textFields('op', 'corp', 'prefix', 'path', 'name', 'value', 'id', 'serviceId', 'entryId', 'label', 'kind', 'match', 'globalId', 'owner', 'note'), (req, _res, next) => { stripCoercionTraps(req.body); next(); }, async (req, res) => {
    try {
      const snap = store.get();
      const user = req.user;
      if (isDemoGuest(user)) return res.status(403).json({ ok: false, error: 'forbidden', reason: '데모 계정은 바꿀 수 없습니다.' });
      const b = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
      const op = t(b.op);
      const who = user?.username || 'unknown';
      const audit = (target, detail) => logAudit({ user: who, action: `svc-inventory.${op}`, target: String(target || '').slice(0, 200), detail: String(detail || '').slice(0, 900) });
      // 8차 보강 A7: 디스크 쓰기가 실패해도 변경은 메모리에 반영돼 있다(메모리가 진실 · 저장소가 점점 늘려 다시 저장한다) — '다시 시도하십시오' 라고 하면
      //   다시 누른 쓰기가 '이미 있습니다' 409 였다. 있는 그대로 알리고 감사에도 남긴다.
      const done = (result) => {
        if (!flushStore()) {
          try { logAudit({ user: who, action: 'svc-inventory.save-failed', target: op, detail: '변경은 반영됐지만 디스크에 저장하지 못함 — 자동으로 다시 저장을 시도' }); } catch { /* 감사 실패는 응답을 바꾸지 않는다 */ }
          return res.status(500).json({ ok: false, applied: true, error: 'saveFailed', reason: '변경은 반영됐지만 디스크에 저장하지 못했습니다 — 자동으로 다시 저장을 시도합니다. 그 전에 포탈이 재시작되면 이 변경은 사라집니다(다시 누르지 마십시오).', rev: storeRev(), result });
        }
        return res.json({ ok: true, rev: storeRev(), result });
      };
      if (unsafeCorpId(t(b.corp))) return res.status(400).json({ ok: false, reason: '쓸 수 없는 법인 id 입니다.' });   // 8차 보강 A8

      // 전체 범위 관리자 연산
      // 158회차(재현 — 153회차 N153-3 과 같은 꼴): 연산 표는 **자기 키만**. `FLEET_OPS['constructor']` · 'toString' · 'valueOf' 는 상속된 함수라 참이어서
      //   모르는 연산이 400 이 아니라 200(rev 올림 · 파일 쓰기 · 감사 기록 'svc-inventory.constructor')이었고 '__proto__' 는 500 이었다.
      const fleetOp = Object.hasOwn(FLEET_OPS, op) ? FLEET_OPS[op] : null;
      const corpOp = Object.hasOwn(CORP_OPS, op) ? CORP_OPS[op] : null;
      if (fleetOp || op === 'store.reset' || op === 'corp.purge') {
        if (!fleetAdmin(user, snap)) return res.status(403).json({ ok: false, error: 'forbidden', reason: '전역 카탈로그·태그 카테고리·초기화·법인 항목 정리는 전체 범위 관리자만 바꿀 수 있습니다.' });
        if (op === 'corp.purge') {
          // 등록 해제된 vCenter 의 법인 항목(서비스·폴더·규칙·별칭·이름 규칙)과 그 법인 고정을 지운다(5차 반증 R2 — 법인 쓰기는 스냅샷에 없으면 404 라
          // 다른 길이 없었다). 아직 등록된 vCenter·스냅샷이 비었을 때(판단 불가)는 거부한다. dry 는 지울 개수만 돌려준다.
          const corp = t(b.corp);
          if (!corp) return res.status(400).json({ ok: false, reason: '법인(vCenter)을 지정하십시오.' });
          if (storeLoadError()) return res.status(503).json({ ok: false, error: 'registryUnreadable', reason: '저장소를 읽지 못해 쓰기를 막았습니다.' });
          const known = knownCorpsOf(snap);
          if (!known) return res.status(409).json({ ok: false, reason: '인벤토리 스냅샷이나 vCenter 등록부를 읽지 못해 등록 해제 여부를 판단할 수 없습니다 — 수집 뒤 다시 시도하십시오.' });
          if (known.has(corp)) return res.status(409).json({ ok: false, reason: '이 vCenter 는 아직 등록돼 있습니다(등록부 또는 인벤토리) — 법인 항목 정리는 등록 해제된 vCenter 에만 씁니다.' });
          const c = getMap().corps[corp] || null;
          const pinKeys = Object.entries(peekPins()).filter(([, rec]) => pinFor(rec, corp)).map(([k]) => k);   // 법인별 고정 — 그 법인 고정이 있는 키
          if (!c && !pinKeys.length) return res.status(404).json({ ok: false, reason: '그 법인 항목이 없습니다.' });
          const counts = { services: c?.services.length || 0, folders: c?.folders.length || 0, folderRules: c?.folderRules.length || 0, aliases: c?.aliases.length || 0, nameRules: c?.nameRules.length || 0, bmFolderRules: c?.bmFolderRules?.length || 0, pins: pinKeys.length };   // bmFolderRules: 8차 F6(지우면서 확인창에 안 보였다)
          if (b.dry === true) return res.json({ ok: true, result: { corp, counts } });
          // 화면이 본 개수와 지금 개수가 다르면 지우지 않는다(미리보기 뒤 다른 법인을 골랐거나 그 사이 바뀜 — 반증 7)
          // 8차 보강 A12: 미리보기 개수(expect) 없이는 지우지 않는다 — 예전에는 빠지면(API 직접 호출) 대조 없이 지웠다
          if (!b.expect || typeof b.expect !== 'object' || Array.isArray(b.expect)) return res.status(400).json({ ok: false, reason: '먼저 미리보기(dry)로 지울 개수를 확인하고 그 개수(expect)를 보내십시오.', result: { counts } });
          if (b.expect && typeof b.expect === 'object' && Object.keys(counts).some((k) => Number(b.expect[k]) !== counts[k])) return res.status(409).json({ ok: false, reason: '지울 개수가 미리보기와 다릅니다 — 다시 확인하십시오.', result: { counts } });
          if (c) { const r1 = mutateMap((d) => { delete d.corps[corp]; return { result: {} }; }); if (!r1.ok) return res.status(r1.status).json({ ok: false, reason: r1.error, ...codeOf503(r1) }); }
          const purgedPins = pinKeys.map((k) => [k, pinFor(peekPins()[k], corp)]);   // 8차 보강 A11
          if (pinKeys.length) {
            const r2 = mutatePins((d) => { for (const k of pinKeys) setPinRec(d, k, withoutPin(d.pins[k], corp)); return { result: {} }; });   // 다른 법인 고정은 남긴다
            if (!r2.ok) return res.status(r2.status).json({ ok: false, reason: `법인 항목은 지웠지만 고정 정리에 실패했습니다 — ${r2.error}`, ...codeOf503(r2) });
          }
          audit(corp, `등록 해제된 vCenter 의 법인 항목 정리 ${JSON.stringify(counts)}${prevPinsText(purgedPins)}`);
          return done({ corp, counts });
        }
        if (op === 'store.reset') {
          if (!storeLoadError()) return res.status(409).json({ ok: false, reason: '저장소가 정상입니다 — 초기화할 것이 없습니다.' });
          { const le = storeLoadError(); if (le.readError) return res.status(409).json({ ok: false, error: 'readError', ...(le.mixed ? { mixed: true } : {}), reason: storeResetRefusal(le) }); }   // 화면 반증 11c S11c-2 · 11d S11d-4(섞임)
          const r = resetCorrupt(); audit('service-map', `손상본 보존: ${r.moved.join(', ') || '(없음)'}${r.notMoved ? ` · 옮기지 못해 초기화하지 않음: ${r.notMoved.join(', ')}` : ''}${!r.ok && !r.notMoved ? ' · 빈 저장소를 디스크에 쓰지 못함(자동 재시도)' : ''}`);
          // 반증 N3: 문구는 실제로 한 일(moved · notMoved)대로 — 옮기지 못한 손상본은 그대로 두고 초기화하지 않는다
          if (r.notMoved) return res.status(500).json({ ok: false, error: 'preserveFailed', reason: `손상본(${r.notMoved.join(', ')})을 옮기지 못해 그 파일은 초기화하지 않았습니다 — 파일 권한 · 디스크를 확인한 뒤 다시 하십시오.`, rev: storeRev(), result: r });
          if (!r.ok) return res.status(500).json({ ok: false, applied: true, error: 'saveFailed', reason: `손상본을 보존했고(${r.moved.join(', ') || '없음'}) 빈 저장소로 바꿨지만 디스크에 쓰지 못했습니다 — 자동으로 다시 저장을 시도합니다.`, rev: storeRev(), result: r });
          return res.json({ ok: true, rev: storeRev(), result: r });
        }
        const r = mutateMap((d) => fleetOp(d, b));
        if (!r.ok) return res.status(r.status).json({ ok: false, reason: r.error, ...codeOf503(r) });
        // 되돌릴 근거를 남긴다(7차 반증 6): 수정은 바꾸기 전 값(before) · 삭제는 지운 이름과 연결이 풀린 법인 서비스 수
        audit(b.id || b.name || op, JSON.stringify({ name: b.name, tier: b.tier, owner: b.owner, value: b.value,
          ...(r.result?.before ? { before: r.result.before } : {}), ...(op === 'global.remove' ? { removedName: r.result?.name, unlinked: r.result?.unlinked } : {}) }).slice(0, 600));
        return done(r.result);
      }

      // 이하 법인 연산 — 쓰기 범위 확인('조회 밖 404 → 쓰기 밖 403')
      const deny = corpWriteAccess(user, snap, b.corp);
      if (deny) return res.status(deny.status).json({ ok: false, error: deny.status === 403 ? 'forbidden' : 'not_found', reason: deny.reason, ...codeOf503(deny) });
      const corp = t(b.corp);
      if (storeLoadError()) return res.status(503).json({ ok: false, error: 'registryUnreadable', reason: '저장소를 읽지 못해 쓰기를 막았습니다.' });

      // 8차 F3: 물리서버 폴더 규칙을 만들고 바꾸는 것(미리보기 포함 — 임의 경로의 서버 수 · 분포)은 물리서버 폴더 도구 접근이 있는 계정만. 지우기는 막지 않는다(정리는 늘 가능하게).
      if ((op === 'bmrule.add' || op === 'bmrule.update') && !userToolAllowed(user, 'bm-folders')) return res.status(403).json({ ok: false, error: 'forbidden', reason: '물리서버 폴더(Bare Metal Server) 도구 권한이 없어 물리서버 폴더 규칙을 만들거나 바꿀 수 없습니다.' });
      // v2.987 물리서버 폴더 규칙 미리보기 — 만들기 전에 그 폴더(하위 포함) 베어메탈이 지금 어느 서비스에 있는지 센다(만들면 옮겨 갈 구성원을 사람이 보고 누르게).
      // 8차 보강 A12: 추가는 화면이 미리 본 개수(expect: { members, kept })와 지금 개수를 대조한다 — 미리 본 뒤 그 폴더의 서버가 바뀌었으면 409
      let bmRuleJudgedRev = '';
      const wantExpect = op === 'bmrule.add' && b.dry !== true && b.expect && typeof b.expect === 'object' && !Array.isArray(b.expect);
      if ((op === 'bmrule.add' && b.dry === true) || wantExpect) {
        // 저장과 같은 정리(cleanFolderPath)를 거친 경로로 센다 — 끝의 '\\' · 공백이 다른 미리보기를 만들지 않게(2차 반증 4)
        const cp = cleanFolderPath(b.prefix);
        if (cp.error || !cp.value) return res.status(400).json({ ok: false, reason: cp.error || '물리서버 폴더를 지정하십시오.' });
        const p = cp.value;
        const { g, inv, st: previewSt } = await inventoryFor(req, snap);
        bmRuleJudgedRev = previewSt.rev;   // 반증 N5: 미리보기를 낸 세대 — 추가가 그 세대에서 쓰이는지 대조한다
        const placed = bmFolderMapOf(g.members);
        if (!placed) return res.status(503).json({ ok: false, error: 'registryUnreadable', reason: '물리서버 폴더 저장소를 읽지 못해 배치를 모릅니다.' });
        const from = new Map(); let n = 0; let kept = 0;
        for (const m of g.members) {
          if (m.kind !== 'bm' || m.corp !== corp || !bmFolderMatches(p, placed.get(m.key))) continue;
          n += 1; const r = inv.resolved.get(m.key);
          // 더 긴(같은) 기존 물리서버 폴더 규칙이 잡고 있는 서버는 새 규칙이 와도 그대로다(긴 경로 우선) — 옮겨 갈 대수에 넣지 않는다(2차 반증 4)
          if (r?.src === 'bmfolder' && String(r.via || '').length >= p.length) { kept += 1; continue; }
          const k = r?.src === 'pin' ? `pin:${r.serviceId}` : (r?.serviceId || '');
          from.set(k, (from.get(k) || 0) + 1);
        }
        if (b.dry === true) return res.json({ ok: true, result: { prefix: p, members: n, kept, from: [...from].map(([k, c]) => (k.startsWith('pin:') ? { serviceId: k.slice(4), pinned: true, n: c } : { serviceId: k || null, n: c })) } });
        if (Number(b.expect.members) !== n || Number(b.expect.kept) !== kept) return res.status(409).json({ ok: false, reason: `미리 본 뒤 그 폴더의 서버가 바뀌었습니다(미리 본 ${Number(b.expect.members) || 0}대 · 지금 ${n}대) — 다시 확인하십시오.`, result: { members: n, kept } });
      }
      if (corpOp) {
        if (bmRuleJudgedRev && _beforePinsWrite) await _beforePinsWrite();
        const r = mutateMap((d) => (bmRuleJudgedRev && storeRev() !== bmRuleJudgedRev ? { error: '그 사이 서비스 인벤토리가 바뀌었습니다 — 다시 확인하십시오.', status: 409 } : corpOp(d, { ...b, corp })));
        if (!r.ok) return res.status(r.status).json({ ok: false, reason: r.error, ...codeOf503(r) });
        // 서비스를 지우면 그 서비스를 가리키는 고정도 지운다(구성원은 미지정으로 — 자동 규칙이 있으면 그쪽으로).
        let pinsRemoved = 0; const prevList = [];
        if (op === 'service.remove') {
          const rp = mutatePins((d) => { for (const k of Object.keys(d.pins)) { const p = pinFor(d.pins[k], corp); if (p && p.serviceId === r.result.removed) { prevList.push([k, p]); setPinRec(d, k, withoutPin(d.pins[k], corp)); pinsRemoved += 1; } } return pinsRemoved ? { result: {} } : { noop: true }; });
          if (!rp.ok) return res.status(rp.status).json({ ok: false, reason: `서비스는 지웠지만 고정 정리에 실패했습니다 — ${rp.error}`, ...codeOf503(rp) });
        }
        audit(corp, `${op} ${JSON.stringify({ id: b.id, name: b.name, path: b.path, prefix: b.prefix, kind: b.kind, match: b.match, value: b.value, serviceId: b.serviceId, globalId: b.globalId, enabled: b.enabled, moveUp: b.moveUp === true || undefined, keepAlias: Array.isArray(b.keepAlias) ? b.keepAlias.slice(0, 2) : undefined, from: r.result?.from }).slice(0, 600)}${pinsRemoved ? ` · 고정 ${pinsRemoved}건 정리${prevPinsText(prevList)}` : ''}`);
        return done({ ...r.result, ...(pinsRemoved ? { pinsRemoved } : {}) });
      }

      if (op === 'pins.set' || op === 'pins.clear' || op === 'pins.review') {
        const rawKeys = (Array.isArray(b.keys) ? b.keys : [b.key]).map(t).filter(Boolean);
        if (!rawKeys.length) return res.status(400).json({ ok: false, reason: '대상이 없습니다.' });
        if (rawKeys.length > LIMITS.pinBatch) return res.status(400).json({ ok: false, reason: `한 번에 ${LIMITS.pinBatch}대까지입니다.` });
        const map = getMap();
        const serviceId = op === 'pins.set' ? t(b.serviceId) : '';
        if (op === 'pins.set' && !(map.corps[corp]?.services || []).some((s) => s.id === serviceId)) return res.status(404).json({ ok: false, reason: '대상 서비스를 찾지 못했습니다.' });
        const g = await gather(snap, map.settings.tagCategory || '');
        const corpOfKey = new Map(g.members.map((m) => [m.key, m.corp]));
        // 범위 계정은 베어메탈 키를 토큰으로 받았다 — 이 법인 구성원·고정 키 안에서만 되돌린다(R7). 되돌리지 못한 키는 건너뛴다.
        const resolveKey = keyResolverFor(keyMask(isAdminDetailUser(user), !!scopedVcenterIds(user, snap)), [...g.members.filter((m) => m.corp === corp).map((m) => m.key), ...Object.entries(peekPins()).filter(([, rec]) => pinFor(rec, corp)).map(([k]) => k)]);
        const keys = rawKeys.map(resolveKey).filter(Boolean);
        const unresolved = rawKeys.length - keys.length;
        // '고정 유지' 는 지금의 자동 판정을 함께 적는다 — 자동 판정이 다른 서비스로 바뀌면 다시 드리프트로 묻는다(5차 반증 R8).
        // 화면이 본 자동 판정(expectAuto)과 지금 판정이 다르면 그 키는 검토하지 않는다 — 사람이 보지 못한 새 드리프트를 숨기지 않게(5차 1차 반증 3).
        // pins.clear + onlyIfRedundant: 지금도 '고정 = 자동 판정' 인 키만 지운다(반증 8 — 그 사이 바뀐 고정을 지우면 소속이 조용히 바뀐다).
        // pins.clear + onlyIfUnused: 지금 판정에 쓰이는 고정이면 지우지 않는다 — 불일치·보류·없는 서비스 행의 '고정 지우기' 가 보낸다(7차 반증 1: 거짓 불일치 행의
        //   지우기가 다른 구성원이 쓰는 고정을 지웠다. 화면 판정이 틀려도 서버가 마지막에 막는다).
        const onlyIfUnused = op === 'pins.clear' && b.onlyIfUnused === true;
        const needNow = op === 'pins.review' || (op === 'pins.clear' && (b.onlyIfRedundant === true || onlyIfUnused));
        const invRes = needNow ? await inventoryFor(req, snap) : null;
        const invNow = invRes ? invRes.inv : null;
        const judgedRev = invRes ? invRes.st.rev : '';   // 8차 보강 A10: 이 세대의 판정으로 정했다 — 쓰는 순간 세대가 다르면 409(입력 수집에 양보가 들어오면 경합이 된다)
        const autoNow = invNow ? invNow.resolved : null;
        const usedPinKeys = new Set();
        // 법인별 고정: 이 법인 구성원이 이 법인 고정으로 쓰는 키만(다른 법인 구성원이 같은 키의 자기 법인 고정을 쓰는 것은 이 법인 고정과 무관하다)
        if (onlyIfUnused) for (const m of g.members) { if (m.corp !== corp) continue; const rr = autoNow.get(m.key); if (rr?.src === 'pin') usedPinKeys.add(rr.pinKey || m.key); }
        const expectAuto = op === 'pins.review' && b.expectAuto && typeof b.expectAuto === 'object' && !Array.isArray(b.expectAuto)
          ? Object.fromEntries(Object.entries(b.expectAuto).slice(0, LIMITS.pinBatch).map(([k, v]) => [resolveKey(t(k)), v]).filter(([k]) => k)) : null;
        let changed = 0; let skipped = unresolved; let stale = 0; let aliasRemoved = 0; let unknown = 0;   // unknown: 자동 판정 확인 안 됨(8차 F1)
        const prevList = [];   // 8차 보강 A11: 지우거나 덮어쓴 고정의 이전 값
        // 키 등급이 오른 구성원은 고정이 낮은 등급 키(별칭)에 있을 수 있다(5차 R15) — 쓰는 김에 새 키로 옮긴다(읽기 경로는 쓰지 않는다).
        const aliasOf = new Map(g.members.filter((m) => m.corp === corp && m.aliasKeys?.length).map((m) => [m.key, m.aliasKeys]));
        // 새 키에 고정이 없으면 옛 키 고정을 새 키로 옮긴다(소속 그대로). 새 키에 고정이 있을 때 옛 키 고정을 지우는 범위는 연산이 정한다(7차 반증 3):
        //   'all' — 고정 지정·지우기(사람이 이 구성원의 소속을 새로 정했다 · 지우기는 옛 키가 되살아나지 않게) · 'dup' — 고정 유지(같은 서비스인 중복만 —
        //   서비스가 다른 충돌은 '옛 키로 저장된 고정' 카드에서 사람이 고른다). 지운 개수는 결과·감사에 남긴다.
        // 법인별 고정: 이 법인 고정만 옮기고 지운다(같은 키의 다른 법인 고정은 그대로 — pinFor · withPin · withoutPin)
        // 반증 C3: withPin 이 상한(16)을 넘어 뺀 잠든 다른 법인 고정도 이전 값으로 감사에 남긴다
        const putPin = (d, k, e) => { const before = pinEntries(d.pins[k]); d.pins[k] = withPin(d.pins[k], corp, e); const keep = new Set(pinEntries(d.pins[k]).map(([c]) => c)); for (const [c, p] of before) if (c !== corp && !keep.has(c)) prevList.push([k, p]); };
        const moveAlias = (d, k, mode) => {
          for (const a of aliasOf.get(k) || []) {
            const pa = pinFor(d.pins[a], corp); if (!pa) continue;
            const cur = pinFor(d.pins[k], corp);
            if (!cur) { putPin(d, k, pa); setPinRec(d, a, withoutPin(d.pins[a], corp)); continue; }
            if (mode === 'all' || pa.serviceId === cur.serviceId) { prevList.push([a, pa]); setPinRec(d, a, withoutPin(d.pins[a], corp)); aliasRemoved += 1; }
          }
        };
        const aliasPinOf = (d, k) => { for (const a of aliasOf.get(k) || []) { const pa = pinFor(d.pins[a], corp); if (pa) return pa; } return null; };
        if (_beforePinsWrite) await _beforePinsWrite();
        const r = mutatePins((d) => {
          // 서비스 존재는 쓰는 순간 다시 본다 — 위의 확인과 이 쓰기 사이(입력 수집 await)에 서비스가 지워지면 없는 서비스를 가리키는 고정이 남았다(7차 반증 5)
          if (judgedRev && storeRev() !== judgedRev) return { error: '그 사이 서비스 인벤토리가 바뀌었습니다 — 새로 고쳐 다시 확인하십시오.', status: 409 };
          if (op === 'pins.set' && !(peekMap().corps[corp]?.services || []).some((x) => x.id === serviceId)) return { error: '대상 서비스가 그 사이 지워졌습니다 — 새로 고쳐 다시 고르십시오.', status: 409 };
          for (const k of keys) {
            if (op === 'pins.set') {
              // 살아 있는 구성원이고 그 법인 것이어야 한다(법인을 넘는 지정 금지 — 법인 귀속이 없는 서버는 통합 서버 인벤토리에서 먼저 정한다).
              if (corpOfKey.get(k) !== corp) { skipped += 1; continue; }
              // 8차 보강(법인별 고정 — A6 을 대체): 이 법인 고정만 넣거나 바꾼다. 같은 키의 다른 법인 고정은 잠든 채 남는다(예전: 덮어써서 귀속이 돌아오면 그 법인의
              //   지정이 사라졌다 · 막으면 범위 계정끼리 풀 수 없었다). 바꾼 이 법인 고정의 이전 값은 감사에 남긴다.
              const was = pinFor(d.pins[k], corp);
              if (was) prevList.push([k, was]);
              moveAlias(d, k, 'all');
              putPin(d, k, { serviceId, by: who, at: Date.now(), reviewed: false }); changed += 1;
            } else {
              // 고칠지 먼저 정하고(건너뛰는 키는 옛 키도 건드리지 않는다 — 7차 반증 3 둘째 절) 그다음 옮기거나 지운다
              // onlyIfUnused 는 그 키의 고정만 본다(옛 키로 되짚어 가면 그 구성원이 지금 쓰는 옛 키 고정을 지울 수 있다)
              const p0 = pinFor(d.pins[k], corp) || (onlyIfUnused ? null : aliasPinOf(d, k));
              if (!p0) { skipped += 1; continue; }
              const cur = autoNow?.get(k);
              if (op === 'pins.clear') {
                if (b.onlyIfRedundant === true && !(cur?.src === 'pin' && cur.redundant)) { stale += 1; if (cur?.auto?.unchecked) unknown += 1; continue; }
                if (onlyIfUnused && usedPinKeys.has(k)) { stale += 1; continue; }
                moveAlias(d, k, 'all');
                { const cur = pinFor(d.pins[k], corp); if (cur) prevList.push([k, cur]); }
                setPinRec(d, k, withoutPin(d.pins[k], corp)); changed += 1;
              } else {
                // 자동 판정을 확인하지 못했으면(태그 · 물리서버 폴더를 못 읽음) '고정 유지' 를 적지 않는다 — 모르는 판정을 검토한 값으로 남기지 않게(8차 F1)
                if (cur?.auto?.unchecked) { stale += 1; unknown += 1; continue; }
                const now = cur?.auto?.serviceId ?? null;
                if (expectAuto && Object.prototype.hasOwnProperty.call(expectAuto, k) && (expectAuto[k] ?? null) !== now) { stale += 1; continue; }
                moveAlias(d, k, 'dup');
                // 항목은 동결된 지금 값이다 — 고치지 않고 새 객체로 바꿔 넣는다(6차 8 — mutatePins 는 바뀐 키만 정리한다)
                // 반증 N2: 이 법인 고정만 고친다(예전 꼴 `{ ...d.pins[k] }` 는 다른 법인 대표 고정을 고칠 수 있었다)
                d.pins[k] = withPin(d.pins[k], corp, { ...pinFor(d.pins[k], corp), reviewed: true, reviewedAuto: now }); changed += 1;
              }
            }
          }
          if (!changed && stale && unknown === stale) return { error: '자동 판정을 확인하지 못했습니다(태그 · 물리서버 폴더 · 스캔 대역 · vCenter 폴더 경로 가운데 윗 순위 입력을 읽지 못함) — 읽힌 뒤 새로 고쳐 다시 하십시오.', status: 409 };
          if (!changed && stale) {
            return { error: op === 'pins.review' ? '자동 판정이 화면과 달라졌습니다 — 새로 고쳐 다시 확인하십시오.'
              : onlyIfUnused ? '지금 판정에 쓰는 고정이라 지우지 않았습니다 — 다른 구성원의 소속입니다(새로 고쳐 다시 확인하십시오).'
                : '지금은 불필요한 고정이 아닙니다(자동 판정이 바뀜) — 새로 고쳐 다시 확인하십시오.', status: 409 };
          }
          const result = { changed, skipped, ...(stale ? { stale } : {}), ...(unknown ? { unknown } : {}), ...(aliasRemoved ? { aliasRemoved } : {}) };
          if (!changed && !aliasRemoved) return { noop: true, result };   // 8차 보강 A15: 바꾼 것이 없으면 세대를 올리지 않는다
          return { result };
        });
        if (!r.ok) return res.status(r.status).json({ ok: false, reason: r.error, ...codeOf503(r) });
        if (r.noop) return res.json({ ok: true, rev: storeRev(), result: r.result });
        audit(corp, `${op} ${changed}건${serviceId ? ` → ${serviceId}` : ''}${skipped ? ` · 건너뜀 ${skipped}(다른 법인·없는 키)` : ''}${stale ? ` · 그대로 둠 ${stale}` : ''}${aliasRemoved ? ` · 옛 키 고정 ${aliasRemoved}건 함께 지움` : ''}${prevPinsText(prevList)} · 키 ${keys.slice(0, 20).join(',')}${keys.length > 20 ? ` 외 ${keys.length - 20}` : ''}`);   // 반증 N6 · B1: 이전 값을 먼저(상한에 잘리지 않게) · 그다음 바뀐 키 목록
        return done(r.result);
      }

      // 낮은 등급 키(별칭)로 저장된 고정을 새 키로 옮긴다(5차 R15) — 판정은 이미 별칭 고정을 쓰고 있으므로 소속은 바뀌지 않는다.
      // 새 키에도 고정이 있으면: 서비스가 같으면(중복) 옛 키만 지운다(dropped). **서비스가 다르면(충돌 — 6차 3) 건너뛴다**(conflicts) —
      // 판정은 새 키를 쓰고 있지만 옛 키 쪽이 사람이 의도한 값일 수 있다. 충돌은 `keys` 로 그 구성원을 고르고 `keepNew:true` 일 때만 옛 키를 지운다
      // (옛 키 서비스를 남기려면 화면이 그 서비스로 pins.set 을 보낸다 — 그때 moveAlias 가 옛 키를 정리한다).
      if (op === 'pins.rekey') {
        const g = await gather(snap, getMap().settings.tagCategory || '');
        const hideKeys = keyMask(isAdminDetailUser(user), !!scopedVcenterIds(user, snap));   // 8차 F5 — 'bm' · 'fl' · ''
        const corpMembers = g.members.filter((m) => m.corp === corp && m.aliasKeys?.length);
        let only = null;
        if (Array.isArray(b.keys)) {
          const resolveKey = keyResolverFor(hideKeys, corpMembers.map((m) => m.key));
          const known = new Set(corpMembers.map((m) => m.key));   // 이 법인에서 옛 키를 가진 구성원만(모르는 키는 건너뛴다 — 조용히 0건 성공이 되지 않게)
          only = new Set(b.keys.slice(0, LIMITS.pinBatch).map((k) => resolveKey(t(k))).filter((k) => k && known.has(k)));
          if (!only.size) return res.status(400).json({ ok: false, reason: '대상이 없습니다(새로 고쳐 다시 고르십시오).' });
        }
        const keepNew = only && b.keepNew === true;
        let moved = 0; let dropped = 0; let conflicts = 0; const prevList = [];
        const r = mutatePins((d) => {
          for (const m of corpMembers) {
            if (only && !only.has(m.key)) continue;
            for (const a of m.aliasKeys) {
              // 법인별 고정: 이 법인 고정만 옮긴다(같은 키의 다른 법인 고정은 그대로 · 6차 반증 F6 의 '다른 법인 새 키 고정' 은 이제 막히지 않는다 — 나란히 둔다)
              const p = pinFor(d.pins[a], corp); if (!p) continue;
              const cur = pinFor(d.pins[m.key], corp);
              if (cur && cur.serviceId !== p.serviceId && !keepNew) { conflicts += 1; continue; }
              if (cur) { dropped += 1; prevList.push([a, p]); } else {
                // 반증 4회차(C3 와 같은 꼴): 상한을 넘어 빠지는 잠든 다른 법인 고정도 감사에
                const before = pinEntries(d.pins[m.key]); d.pins[m.key] = withPin(d.pins[m.key], corp, p); moved += 1;
                const keep = new Set(pinEntries(d.pins[m.key]).map(([c]) => c)); for (const [c, x] of before) if (c !== corp && !keep.has(c)) prevList.push([m.key, x]);
              }
              setPinRec(d, a, withoutPin(d.pins[a], corp));
            }
          }
          const result = { moved, dropped, ...(conflicts ? { conflicts } : {}) };
          return !moved && !dropped ? { noop: true, result } : { result };   // 8차 보강 A15
        });
        if (!r.ok) return res.status(r.status).json({ ok: false, reason: r.error, ...codeOf503(r) });
        if (r.noop) return res.json({ ok: true, rev: storeRev(), result: r.result });
        audit(corp, `옛 키 고정 ${moved}건을 새 키로 옮김${dropped ? ` · 새 키에 이미 있던 ${dropped}건은 옛 키만 지움${keepNew ? '(충돌 — 새 키 유지 선택)' : ''}` : ''}${conflicts ? ` · 서비스가 다른 ${conflicts}건은 건너뜀` : ''}${prevPinsText(prevList)}`);
        return done(r.result);
      }

      if (op === 'ghosts.prune') {
        const { inv, st: judgedSt } = await inventoryFor(req, snap);
        const ghostKeys = new Set(inv.queues.ghosts.filter((x) => x.corp === corp).map((x) => x.key));
        const hideKeys = keyMask(isAdminDetailUser(user), !!scopedVcenterIds(user, snap));   // R7 — 범위 계정에는 토큰으로 보이고 토큰으로 받는다 · 비관리자는 fl: 만(8차 F5)
        // dry 는 앞 GHOST_PRUNE_MAX 건의 키만 준다(6차 8 — 받는 쪽 상한과 같다). 그보다 많으면 total 로 알리고 화면이 '다시 누르면 다음' 을 안내한다.
        // 가린 판본은 보이는 키 순으로 자른다(v2.990 — 고정 저장 순서를 싣지 않는다)
        if (b.dry === true) return res.json({ ok: true, result: { keys: visibleKeyOrder([...ghostKeys], isAdminDetailUser(user), hideKeys === 'bm', (k) => pubKey(k, hideKeys)).slice(0, GHOST_PRUNE_MAX).map((k) => pubKey(k, hideKeys)), total: ghostKeys.size, max: GHOST_PRUNE_MAX, held: inv.queues.ghostsHeld.filter((x) => x.corp === corp).length } });
        const resolveGhost = keyResolverFor(hideKeys, [...ghostKeys]);
        // 화면이 미리 본 **키**와 지금 유령의 교집합만 지운다(5차 R11 · 3차 반증 3 — 개수만 비교하면 확인창에 없던 키가 끼어 지워졌다. insights fleet/prune 과 같은 방식).
        // 옛 화면(키 없이 개수만 · 아무것도 없이)도 받는다: expect 는 정수만, 다르면 409.
        let targets = ghostKeys; let skipped = 0;
        if (Array.isArray(b.keys)) {
          const raw = [...new Set(b.keys.slice(0, GHOST_PRUNE_MAX).map((k) => t(k)).filter(Boolean))];   // 같은 키 두 번은 한 번(4차 반증 7)
          const asked = [...new Set(raw.map(resolveGhost).filter(Boolean))];
          skipped = raw.length - asked.length;   // 되돌리지 못한 토큰
          targets = new Set(asked.filter((k) => ghostKeys.has(k)));
          skipped += asked.length - targets.size;
        } else if (b.expect != null) {
          if (!Number.isInteger(b.expect)) return res.status(400).json({ ok: false, reason: 'expect 는 정수여야 합니다.' });
          if (b.expect !== ghostKeys.size) return res.status(409).json({ ok: false, reason: `유령 고정 수가 미리 본 것(${b.expect})과 지금(${ghostKeys.size})이 다릅니다 — 새로 고쳐 다시 확인하십시오.` });
        }
        let removed = 0; const prevList = [];
        if (_beforePinsWrite) await _beforePinsWrite();
        const r = mutatePins((d) => {
          if (storeRev() !== judgedSt.rev) return { error: '그 사이 서비스 인벤토리가 바뀌었습니다 — 새로 고쳐 다시 확인하십시오.', status: 409 };   // 반증 N5: 판정 세대 대조
          for (const k of targets) { const p = pinFor(d.pins[k], corp); if (p) { prevList.push([k, p]); setPinRec(d, k, withoutPin(d.pins[k], corp)); removed += 1; } }   // 이 법인 고정만
          return removed ? { result: { removed, skipped } } : { noop: true, result: { removed, skipped } };   // 8차 보강 A15
        });
        if (!r.ok) return res.status(r.status).json({ ok: false, reason: r.error, ...codeOf503(r) });
        if (r.noop) return res.json({ ok: true, rev: storeRev(), result: r.result });
        audit(corp, `유령 고정 ${removed}건 정리(판정 보류 제외)${skipped ? ` · 미리 본 뒤 유령이 아니게 된 ${skipped}건 건너뜀` : ''}${prevPinsText(prevList)}`);
        return done(r.result);
      }

      if (op === 'scan.label') {
        const { listScanRanges, setScanRangeLabel } = await import('../../idrac/scanRanges.js');
        const { datacenterOfVcenter, getDatacenterAssign } = await import('../../datacenter/store.js');
        const entry = listScanRanges().find((e) => t(e.id) === t(b.entryId));
        if (!entry) return res.status(404).json({ ok: false, reason: '스캔 엔트리를 찾지 못했습니다.' });
        const dc = t(datacenterOfVcenter(corp));
        if (!dc) {
          if (!fleetAdmin(user, snap)) return res.status(403).json({ ok: false, error: 'forbidden', reason: '이 법인에 DataCenter 매핑이 없어 엔트리 소속을 확인할 수 없습니다 — 전체 범위 관리자만 라벨을 정할 수 있습니다.' });
        } else {
          if (t(entry.datacenterId) !== dc) return res.status(403).json({ ok: false, error: 'forbidden', reason: '이 엔트리는 다른 DataCenter 소속입니다.' });
          // 라벨은 그 DataCenter 의 모든 vCenter 에 걸린다 — 그 vCenter 전부에 쓰기 범위가 있어야 한다.
          const vcsOfDc = Object.entries(getDatacenterAssign() || {}).filter(([, d]) => t(d) === dc).map(([v]) => t(v));
          const outside = vcsOfDc.filter((v) => !inUserWriteScope(user, snap, v));
          // 8차 보강 A17: 개수를 싣지 않는다 — 조회 밖 법인 수(같은 DataCenter)를 알려 줬다
          if (outside.length) return res.status(403).json({ ok: false, error: 'forbidden', reason: '이 DataCenter 의 다른 법인 가운데 쓰기 범위가 없는 곳이 있어 라벨을 정할 수 없습니다(라벨은 DataCenter 공용).' });
        }
        const r = setScanRangeLabel(entry.id, b.label, { datacenterId: t(entry.datacenterId) });
        if (!r.ok) return res.status(r.status).json({ ok: false, reason: r.reason, ...codeOf503(r) });
        audit(corp, `스캔 엔트리 ${entry.id} 라벨 '${t(b.label).slice(0, 128)}'`);
        _inputRev += 1;   // 라벨은 입력이다 — 다음 조회가 (진행 중 수집 뒤에) 새로 모은다
        return res.json({ ok: true, rev: storeRev(), result: { entryId: entry.id } });
      }
      return res.status(400).json({ ok: false, reason: `알 수 없는 연산: ${op.slice(0, 40)}` });
    } catch (e) { if (!res.headersSent) res.status(500).json({ ok: false, reason: String(e?.message || e).slice(0, 300) }); }
  });
}

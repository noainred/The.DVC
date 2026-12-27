/**
 * routes/api/bmFolders.js — 특수 기능 '물리서버 폴더'(도구 키 `bm-folders`, v2.984).
 *   설계: docs/design/bm-folders/README.md(시안 2차 · 사용자 '기본값대로 구현' — 1단계 = 목록 + 일괄 등록 + 옆 패널).
 *
 * 물리서버(베어메탈)를 **법인 › 폴더**에 등록해 서비스별로 묶어 본다(vCenter 의 호스트 ↔ 클러스터처럼 한 서버 한 폴더).
 * **새 수집기가 없다** — 서비스 인벤토리의 입력 수집(`sharedGather` — 함대 분류 · 법인 귀속 · 사용률 · 부품 장애)을 같은 단일 비행으로 쓴다.
 * 엣지 · 수집 서버가 보고한 베어메탈도 그 수집에 이미 들어 있다 — 등록 정보는 **중앙에만** 저장한다(엣지 push 계약 변경 없음).
 *
 * ── 권한 ─────────────────────────────────────────────────────────────────────
 *  · 조회: `tools` + 도구 접근(`bm-folders`) + vCenter 범위(요청 필터보다 먼저). 법인 귀속 없는 서버 · 엣지 이름은 범위 계정에 주지 않는다.
 *  · 범위 계정 판본: 서비스 태그를 싣지 않고 키는 토큰(`pubKey`) · 쓰기는 토큰만 받는다(`keyResolverFor` — 원문 st:/fl: 키 거부) ·
 *    서비스 태그로 찾지 않는다(찾기가 태그를 맞혀 보는 길이 되지 않게) — 서비스 인벤토리 5차 R7 과 같은 기준.
 *  · 비관리자 판본: 주소처럼 보이는 이름을 가린다(`maskName`).
 *  · 법인 쓰기(폴더 · 등록 · 법인 규칙): admin/operator · 데모 계정 아님 · '조회 밖 404 → 쓰기 밖 403'(`corpWriteAccess`).
 *    여러 법인을 한 번에 등록하면 쓰기 밖 법인 서버는 건너뛰고 개수를 밝힌다(전부 쓰기 밖이면 403).
 *  · 전 법인 규칙('*') · 자동 규칙 켜기 · 손상 초기화: 전체 범위(조회 ∧ 쓰기) 관리자(`fleetAdmin`).
 * ── 캐시 ─────────────────────────────────────────────────────────────────────
 *  · 메인 조회: memoJson + extraKey = 범위 | 쓰기 범위 | 관리자 판본 | 저장소 rev | 입력 세대. 찾기 · 쓰기는 캐시하지 않는다.
 * ⚠ 폴링하지 않는다(화면은 마운트 1회 + 새로고침 + 쓰기 뒤 재조회).
 */
import { requirePerm, requireRole } from '../../auth/auth.js';
import { usageSrcOf } from '../../bmfolders/usageSrc.js'; // v2.993: 사용률 지표별 출처(출처 색)
import { usageWhyOf, currentWhyIndex } from '../../bmfolders/usageWhy.js'; // v2.994: 값 없음 사유
import { buildEdgeBundle, edgeSyncOf } from '../../bmfolders/edgeBundle.js'; // v2.996: 엣지 묶음 · 엣지 전달 상태
import { hwSummaryOf, hwDetailOf, mgmtHostOf } from '../../idrac/hwSummary.js'; // v3.3.0: 하드웨어(iDRAC) 요약 · 상세 · 관리 주소
import { scopedVcenterIds, inUserScope, inUserWriteScope, writeScopedVcenterIds } from '../../auth/scope.js';
import { isDemoGuest, isAdminDetailUser } from '../../auth/demoGuest.js';
import { todayStamp, fileStamp as fileStampOf } from '../../util/dayKey.js';
import { store } from '../../store.js';
import { config } from '../../config.js'; // v2.996: 엣지 포탈 판정(CENTRAL_URL)
import { memoJson, scopeKey } from './shared.js';
import { logAudit } from '../../audit.js';
import { textFields } from '../../util/coercionTrap.js';   // v3.50 케이스 적기 — 글자 칸만
import { csvLine, CSV_BOM } from '../../util/csv.js';
import { pushAll } from '../../util/pushAll.js';   // 큰 배열 스프레드 push 금지(스윕 audit2603a)
import { numOrNull } from '../../util/numOrNull.js';
import { storeUnreadReason, storeResetRefusal } from '../../util/storeUnreadReason.js';   // 화면 반증 11d S11d-4 · 6: 읽기 오류 · 섞임 사유 하나
import { cleanFolderPath, cleanText, peekMap as smPeekMap, mutateMap as smMutateMap, flushStore as smFlushStore, storeLoadError as smLoadError, storeRev as smStoreRev } from '../../servicemap/store.js';
import { sharedGather, sharedInputRev, sharedFresh, bmKeyOf, pubKey, keyMask, keyResolverFor, maskName, corpWriteAccess, stripTag, visibleOrder, visibleKeyOrder } from './svcInventory.js';
import { userToolAllowed } from '../../auth/permissions.js';
import { buildFolders, searchMembers, parseTokens, srcClassOf, assignOf, aliasRegsOf, applyKeyMigration, keyMigrationPending } from '../../bmfolders/build.js';
import {
  storeLoadError, storeRev, peekMain, peekAssign, mutateMain, mutateAssign, flushStore, resetCorrupt,
  LIMITS, newRuleId, underPath, ancestorsOf, isMemberKey,
} from '../../bmfolders/store.js';
import { scopeSig } from '../../util/scopeSig.js';
import { bmCheckFor, bmCheckForAsync, chkRowOf } from '../../bmcheck/state.js';
import { createYielder } from '../../util/timeSlice.js';
import { healthRowOf, HEALTH_RULES, HEALTH_BANDS, HEALTH_MIN } from '../../bmcheck/health.js';   // v3.50 건강 점수(⑩)
import { maskHwLogText, readHwLogLimited, demoHwLog } from '../../idrac/hwLog.js';   // v3.50 하드웨어 이벤트 로그(⑤) — 판본에 따른 가림   // v3.45 물리서버 점검(보증 · 펌웨어 기준선 · BIOS 편차)
import { memCeOf } from '../../idrac/partLife.js';   // v3.51 부품 수명(⑧) — 메모리 교정 오류 경고 슬롯별 수
import { POWER_ACTIONS, LED_WANTS, runDeviceAction, powerGapIssue } from '../../idrac/power.js';   // v3.52 원격 전원 · LED(⑦ ⑥)
import { remotePower } from '../../idrac/remotePowerSettings.js';
import { ownOtpGate } from './reauth.js';
import { assetStore, fwBaselineStore, adminBaselineLookup, advisoryStore, caseStore, upsertCase, removeCase, casesOfTag, CASE_STATUSES } from '../../bmcheck/store.js';
import { WARRANTY_SOON_DAYS } from '../../bmcheck/warranty.js';
import { codeOf503 } from '../../util/persistent503.js';
import { judgePeerGroup, avgValueOf, PEER_MIN, PEER_GROUP_MAX, PEER_AVG_MIN_SAMPLES, PEER_AVG_MIN_COVERAGE } from '../../bmcheck/peer.js';   // v3.48 같은 묶음 대비

const toolsPerm = requirePerm('tools');
const csvPerm = requirePerm('data.csv');
const writeRole = requireRole('admin', 'operator');
const t = (v) => (typeof v === 'string' ? v.trim() : (typeof v === 'number' ? String(v) : ''));
const lc = (v) => t(v).toLowerCase();

const writerOk = (user) => ['admin', 'operator'].includes(user?.role) && !isDemoGuest(user);
function writeKeyOf(user, snap) {
  if (!writerOk(user)) return 'none';
  const w = writeScopedVcenterIds(user, snap);
  return scopeSig(w);
}
const inSnap = (snap, vc) => (snap?.vcenters || []).some((v) => t(v.id) === t(vc));
const writableOf = (user, snap, vc) => writerOk(user) && inSnap(snap, vc) && inUserWriteScope(user, snap, vc);
/** 전 법인 설정 — 조회 ∧ 쓰기 무제한 관리자만(server/CLAUDE.md v2.733 · v2.904 — 조회 범위만 보면 writeVcenters 관리자가 통과한다). */
const fleetAdmin = (user, snap) => {
  try { return isAdminDetailUser(user) && !scopedVcenterIds(user, snap) && !writeScopedVcenterIds(user, snap); } catch { return false; }   // 판정이 던지면 거절(500 이 아니라 — 반증 A 후속)
};
// 화면 반증 11d S11d-6: 쓰기 거절(503)도 읽기 오류 · 섞임이면 '초기화' 를 권하지 않는다 — 사유는 util/storeUnreadReason.js 하나(GET 503 과 같은 판정).
const bmUnreadBody = (le) => ({ ok: false, error: 'registryUnreadable', ...(le?.readError ? { readError: true } : {}), ...(le?.mixed ? { mixed: true } : {}),
  reason: storeUnreadReason(le, '물리서버 폴더 저장소') || '물리서버 폴더 저장소를 읽지 못했습니다 — 빈 트리로 시작하지 않습니다(백업에서 복원하거나 전체 범위 관리자가 초기화).' });
const unreadable = (res) => res.status(503).json(bmUnreadBody(storeLoadError()));

// ───────── 입력: 서비스 인벤토리 입력 수집에서 베어메탈 + ESXi 호스트 ─────────
/** 구성원 목록(베어메탈 전부 + ESXi 호스트 전부 — ESXi 는 폴더에 넣은 것만 화면에 나온다). */
export function membersOf(g) {
  const out = [];
  const seen = new Set();
  let dupKeys = 0;
  for (const m of g?.members || []) {
    if (m?.kind !== 'bm') continue;
    if (seen.has(m.key)) { dupKeys += 1; continue; }
    seen.add(m.key);
    out.push({
      key: m.key, keyKind: m.keyKind, kind: 'bm', corp: t(m.corp), name: t(m.name), nameIsAddr: !!m.nameIsAddr, serviceTag: t(m.serviceTag), model: t(m.model),
      source: t(m.source), remoteAgent: t(m.remoteAgent), collectorId: t(m.collectorId), powered: m.powered ?? null, usage: m.usage || { state: 'unread' },
      faults: m.faults ?? null, watts: m.watts ?? null, cores: m.cores ?? null, memGB: m.memGB ?? null, usageKey: t(m.usageKey), mgmtHost: t(m.mgmtHost),
      // v2.989(③-가): 키 등급이 오르기 전 키(태그를 읽기 전 fl:) — 그 키로 한 등록을 승계한다(서비스 인벤토리 고정과 같은 별칭 규칙 `bmAliasKeys`)
      aliasKeys: Array.isArray(m.aliasKeys) ? m.aliasKeys.filter((a) => typeof a === 'string' && a && a !== m.key).slice(0, 4) : [],
      ...(typeof m.edgeKey === 'string' && m.edgeKey ? { edgeKey: m.edgeKey } : {}),   // v2.996(묶음 D): 엣지 쪽 키(엣지 묶음 전용 — 화면 응답에 싣지 않는다)
      serverId: t(m.serverId),   // v3.3.0: 하드웨어(iDRAC) 인벤토리 찾기 열쇠 — 화면 응답에 싣지 않는다
    });
  }
  for (const h of g?.hostByKey?.values?.() || []) {
    // 키는 서비스 인벤토리 bmKeyOf 와 같은 규칙(태그 → st:) — 같은 박스가 베어메탈로 분류가 바뀌어도 같은 키다.
    // 태그가 없으면 **법인을 붙인 이름**의 해시(반증 4: 이름만이면 두 법인의 같은 이름(사설 IP 재사용) 호스트가 한 키로 겹쳐 한쪽이 사라졌다).
    const { key, keyKind } = bmKeyOf({ serviceTag: h.serviceTag, fleetId: `host:${t(h.corp)}:${t(h.name)}` });
    if (seen.has(key)) { dupKeys += 1; continue; }
    seen.add(key);
    out.push({
      key, keyKind, kind: 'esxi', corp: t(h.corp), name: t(h.name), nameIsAddr: false, serviceTag: t(h.serviceTag), model: t(h.model), source: 'vcenter',
      remoteAgent: '', collectorId: '', powered: null, usage: h.usage ? { state: h.usage.state, cpuPct: h.usage.cpuPct, memPct: h.usage.memPct, src: h.usage.src, ...(h.usage.srcBy ? { srcBy: h.usage.srcBy } : {}), ...(h.usage.at ? { at: h.usage.at } : {}), ...(h.usage.vcUnread ? { vcUnread: true } : {}) } : { state: 'unread' },
      faults: h.faults ?? null, watts: h.watts ?? null, cores: null, memGB: null,
    });
  }
  return { members: out, dupKeys };
}

async function stateFor(req, snap) {
  const g = await sharedGather(snap);
  const { members: gathered, dupKeys } = membersOf(g);
  const allowed = scopedVcenterIds(req.user, snap);
  const admin = isAdminDetailUser(req.user);
  // v2.990(v2.989 반증 B-6): 가린 판본(범위 계정 · 비관리자)은 **보이는 이름 → 보이는 키** 순 — 수집 순서는 함대 정렬(전력 → 원문 이름)이라
  //   그대로 실으면 가린 태그 · 주소의 상대 순서가 드러난다. 서버 목록 · CSV · 불일치가 이 순서를 쓴다. 전체 범위 관리자는 수집 순서 그대로.
  //   판정(buildFolders)은 구성원마다 독립이고 키가 겹치지 않아(membersOf) 순서에 달리지 않는다.
  const members = visibleOrder(gathered, admin, !!allowed, { nameOf: (m) => nameOf(m, admin, !!allowed) });
  const holdCorps = new Set(g.corpHold instanceof Map ? [...g.corpHold.keys()] : []);
  const b = buildFolders({ members, main: peekMain(), assign: peekAssign(), allowed, bmBlocked: !!g.bmBlocked, holdCorps, snapInitial: !!g.snapInitial,
    heldKeys: g.bmHeldKeys instanceof Set ? g.bmHeldKeys : null, nameFn: (m) => nameOf(m, admin, !!allowed) });
  return { g, members, dupKeys, allowed, b };
}

/**
 * v2.996(묶음 D — 설계 §11): 그 엣지에 내려보낼 묶음. 사람 요청이 아니라 **인증된 엣지**의 받기 — 전체 범위로 판정하고(범위 계정 없음)
 *   그 엣지가 수집하는 법인만 싣는다(edgeBundle.js — 다른 법인 · 법인 미지정 · 등록자 · 규칙 값 · 주소 없음). 저장소를 못 읽으면 { unreadable }.
 */
export async function edgeBundleFor(agent, D = {}) {
  if ((D.storeLoadError || storeLoadError)()) return { unreadable: true };
  const snap = (D.snap || (() => store.get()))();
  const g = await (D.gather || sharedGather)(snap);
  const { members } = membersOf(g);
  const holdCorps = new Set(g.corpHold instanceof Map ? [...g.corpHold.keys()] : []);
  const main = (D.peekMain || peekMain)();
  const b = buildFolders({ members, main, assign: (D.peekAssign || peekAssign)(), allowed: null, bmBlocked: !!g.bmBlocked, holdCorps, snapInitial: !!g.snapInitial,
    heldKeys: g.bmHeldKeys instanceof Set ? g.bmHeldKeys : null, nameFn: (m) => m.name });
  let corps = null;
  try { const f = D.corpsOf !== undefined ? D.corpsOf : (await import('../../ipam/scanDatacenterSource.js')).corpsOfFactory(snap); corps = f ? f(agent) : null; } catch { corps = null; }
  const corpSet = new Set([...(corps || [])]);
  for (const m of members) if (m.kind === 'bm' && String(m.remoteAgent || '').toLowerCase() === String(agent).toLowerCase() && m.corp) corpSet.add(m.corp);
  return buildEdgeBundle({ agent, members, b, main, corps: corpSet, corpNames: g.corpNames instanceof Map ? g.corpNames : new Map(), svcLinks: (D.svcLinksFor || svcLinksFor)([...corpSet]), rev: (D.storeRev || storeRev)() });
}

/** 이름 — 주소 가림(비관리자) · 태그 가림(범위 계정). 서비스 인벤토리 maskName 그대로(ESXi 도 같은 기준으로 본다). */
const nameOf = (m, admin, hide) => maskName({ ...m, kind: 'bm' }, admin, hide);
/** 목록에서 사라진 등록의 이름 — 등록 순간 이름(태그는 키에서 꺼내 가린다). */
const missingName = (x, admin, hide) => {
  const tag = x.key.startsWith('st:') ? x.key.slice(3) : '';
  // key 를 꼭 넘긴다 — 이름이 곧 태그면 maskName 이 키 토큰으로 이름을 만든다(반증 1: key 없이 불러 범위 계정 메인 조회가 500 이었다)
  return nameOf({ key: x.key, name: x.name || '(이름 모름)', serviceTag: tag, nameIsAddr: x.addr === true }, admin, hide);
};

/*
 * v2.995(묶음 C — 폴더 등록 키 정리): 등록 저장 키 자동 변경. 조회 응답을 만든 **뒤** 한 번 쓴다(setImmediate — 응답을 막지 않는다 · 진행 중이면 겹쳐 쓰지 않는다).
 *   사람이 고른 위치(경로)는 바뀌지 않는다 — 열쇠만 태그 키로. 저장소를 못 읽었으면 mutateAssign 이 503 으로 막는다(쓰지 않음).
 *   감사 로그에 '시스템' 으로 남긴다(누가 바꿨나 — 자동). 세대가 올라 응답 캐시가 새로 만들어지고, 그때는 별칭을 쓰지 않으니 다시 옮기지 않는다.
 */
let _migrating = false;
export function scheduleKeyMigration(list, { mutate = mutateAssign, peek = peekAssign, audit = logAudit, defer = setImmediate, loadErr = storeLoadError } = {}) {
  if (_migrating || !Array.isArray(list) || !list.length) return false;
  // 두 파일 중 하나라도 손상이면 쓰지 않는다(이 폴더 규약 — 두 파일을 함께 보는 판정이라 한쪽만 정상이어도 옮기지 않는다)
  try { if (loadErr()) return false; } catch { return false; }
  let pending = false;
  try { pending = keyMigrationPending(peek(), list); } catch { pending = false; }
  if (!pending) return false;
  _migrating = true;
  defer(() => {
    try {
      let moved = 0;
      const r = mutate((draft) => { moved = applyKeyMigration(draft.assign, list); return { result: moved }; });
      if (r?.ok && moved) {
        try { audit({ user: 'system', action: '물리서버 폴더 등록 키 자동 변경(태그를 읽음 · fl: → st:)', target: `${moved}건`, detail: list.slice(0, 10).map((x) => `${x.from}→${x.to}`).join(', ').slice(0, 400), ip: '' }); } catch { /* 감사 실패는 쓰기를 되돌리지 않는다 */ }
      }
    } catch (e) { console.warn(`[bm-folders] 등록 키 자동 변경 실패: ${String(e?.message || e).slice(0, 160)}`); }
    finally { _migrating = false; }
  });
  return true;
}

/*
 * v3.3.0(사용자 요청 '여기 기능에 iDRAC 에서 수집한 데이터 보여줘 — CPU · 메모리 · 디스크 · NIC · HBA · OS 종류 · iDRAC IP'):
 *   구성원 → 인벤토리 · 하드웨어 요약 · 관리 주소. 찾는 순서는 통합 서버 인벤토리 내보내기와 같다(insights/hwExport/rows.js makeInvOf —
 *   로컬 등록부 id → remote:<수집 서버>:<id> → 같은 서비스 태그). 엣지가 올린 서버(edge:)는 중앙에 인벤토리가 없어 엣지가 fleet push 에 실은 요약만.
 *   요약은 인벤토리 객체마다 한 번(WeakMap — 인벤토리를 새로 읽으면 새 객체라 저절로 다시 계산).
 */
const _hwMemo = new WeakMap();
function hwOfInv(inv) {
  if (!inv || typeof inv !== 'object') return null;
  let h = _hwMemo.get(inv);
  if (h === undefined) { h = hwSummaryOf(inv); _hwMemo.set(inv, h); }
  return h;
}
/** 요청마다 한 벌(O(N)) — (m) → { inv, hw, mgmt, via:'local'|'remote'|'edge'|'' } | null(ESXi). D 는 시험 주입. */
export async function hwLookupFactory(D = {}) {
  const pick = async (k, mod, fn) => (D[k] !== undefined ? D[k] : (await import(mod))[fn]);
  const getInventory = await pick('getInventory', '../../idrac/invCache.js', 'getInventory');
  const loadRegistry = await pick('loadRegistry', '../../idrac/registry.js', 'loadRegistry');
  const allRemoteServers = await pick('allRemoteServers', '../../collector/remoteInventory.js', 'allRemoteServers');
  const getEdgeFleetServers = await pick('getEdgeFleetServers', '../../central/fleet.js', 'getEdgeFleetServers');
  const makeInvOf = await pick('makeInvOf', '../../insights/hwExport/rows.js', 'makeInvOf');
  const safe = (fn) => { try { const v = fn(); return Array.isArray(v) ? v : []; } catch { return []; } };
  const registry = safe(loadRegistry); const remote = safe(allRemoteServers); const edge = safe(getEdgeFleetServers);
  const invOf = makeInvOf({ getInventory, registry, remoteServers: remote });
  const remById = new Map(remote.map((r) => [`remote:${t(r.collectorId)}:${t(r.id)}`, r]));
  const edgeById = new Map(edge.map((e) => [t(e.serverId), e]));
  return (m) => {
    if (m?.kind !== 'bm') return null;
    const sid = t(m.serverId);
    if (t(m.source) === 'edge' || sid.startsWith('edge:')) {
      const e = edgeById.get(sid);
      // v3.45: 엣지가 보낸 펌웨어 구성요소 · BIOS 설정(정제본 — 없으면 undefined = 보내지 않음). 물리서버 점검(bmcheck/state.js)이 쓴다
      return { inv: null, hw: e?.hw || null, mgmt: mgmtHostOf(e?.mgmtHost), via: 'edge', fw: e?.fw, bios: e?.bios, led: e?.led || '' };
    }
    let r = { inv: null, via: '' };
    try { r = invOf({ serverId: sid, serviceTag: m.serviceTag }); } catch { r = { inv: null, via: '' }; }
    return { inv: r.inv, hw: hwOfInv(r.inv), mgmt: t(m.mgmtHost) || mgmtHostOf(remById.get(sid)?.host), via: r.via };
  };
}
/**
 * v3.50 하드웨어 이벤트 로그를 **누가 읽는가**(순수 — 시험이 고정). 구성원의 serverId 꼴로 정한다:
 *   edge:<엣지>:<열쇠>        → 그 엣지(remoteAgent 와 같은 이름일 때만)가 열쇠(k)로 — 엣지가 함대 push 에 실은 fleetId(태그 · 등록 id 소문자)
 *   remote:<수집 서버>:<id>    → 그 수집 서버가 등록부 id 로
 *   그 밖(빈 값 제외)          → 이 노드가 등록부 id 로(등록부에 없으면 라우트가 ‘읽을 길 없음’)
 * @returns {{ via:'edge'|'remote', agent:string, q:{k?:string, id?:string} } | { via:'local', id:string } | null}
 */
export function hwLogSourceOf(m) {
  const sid = t(m?.serverId); const ag = t(m?.remoteAgent);
  if (!sid) return null;
  if (sid.startsWith('edge:')) {
    if (!ag || !sid.startsWith(`edge:${ag}:`)) return null;
    const k = sid.slice(`edge:${ag}:`.length);
    return k ? { via: 'edge', agent: ag, q: { k } } : null;
  }
  if (sid.startsWith('remote:')) {
    const rest = sid.slice('remote:'.length); const i = rest.indexOf(':');
    const cid = i > 0 ? rest.slice(0, i) : ''; const rid = i > 0 ? rest.slice(i + 1) : '';
    return cid && rid ? { via: 'remote', agent: cid, q: { id: rid } } : null;
  }
  if (sid.startsWith('host:')) return null;   // vCenter 호스트 꼴 — 등록부 id 가 아니다
  return { via: 'local', id: sid };
}
/** 화면용 요약 — OS 호스트명은 관리자 판본만(범위 판본은 태그를 가린다 — 이 파일 주소 가림과 같은 규칙). */
function hwView(hw, admin, hide, tag) {
  if (!hw) return null;
  return { ...hw, host: admin && hw.host ? (hide ? stripTag(hw.host, tag) : hw.host) : '' };
}

/**
 * v3.45 물리서버 점검의 저장소 입력 — 원장 · 기준 파일을 **못 읽었으면 그 판정만 뺀다**(빈 원장으로 보고 전부 '모름' 이라 하지 않는다 · 지정 기준이 없다고 하지 않는다).
 *   assets null = 보증 판정 안 함(assetsErr) · adminBase null + baseErr = 다수 버전으로만 대조했다고 밝힌다.
 */
export function checkInputs(D = {}) {
  const A = D.assetStore || assetStore; const B = D.fwBaselineStore || fwBaselineStore;
  let assets = null; let assetsErr = false; let assetsMeta = null; let adminBase = null; let baseErr = false; let advisories = null; let advErr = false; let advMeta = null;
  const V = D.advisoryStore || advisoryStore;
  try { if (V.loadError()) advErr = true; else { const d = V.get(); advisories = d.rows; advMeta = { n: d.rows.length, at: d.at }; } } catch { advErr = true; advisories = null; }
  try { if (A.loadError()) assetsErr = true; else { const d = A.get(); assets = d.rows; assetsMeta = { n: Object.keys(d.rows).length, at: d.at, by: d.by }; } } catch { assetsErr = true; assets = null; }
  try { if (B.loadError()) baseErr = true; else adminBase = adminBaselineLookup(B.get()); } catch { baseErr = true; adminBase = null; }
  return { assets, assetsErr, assetsMeta, adminBase, baseErr, advisories, advErr, advMeta };
}
/** 응답 캐시 열쇠 조각 — 원장 · 기준 세대 + 오늘(보증 남은 일수는 날이 바뀌면 달라진다). */
const checkRevKey = () => { try { return `${assetStore.rev()}.${fwBaselineStore.rev()}.${advisoryStore.rev()}.${todayStamp()}`; } catch { return 'x'; } };

function serverRow(m, p, admin, hide, ix, hx, chk) {
  const mgmt = t(m.mgmtHost) || t(hx?.mgmt);
  return {
    key: pubKey(m.key, keyMask(admin, hide)), kind: m.kind, corp: m.corp, name: nameOf(m, admin, hide), serviceTag: hide ? undefined : m.serviceTag, model: m.model,
    src: srcClassOf(m), agent: hide ? undefined : (m.remoteAgent || (m.collectorId ? `수집 서버 ${m.collectorId}` : '')),
    path: p?.path || '', place: p?.src || null, moved: p?.moved ? true : undefined,
    powered: m.powered, usage: m.usage?.state || 'unread', cpu: m.usage?.cpuPct ?? null, mem: m.usage?.memPct ?? null,
    // v2.993(출처 색): 지표별 출처 { cpu, mem } — 'os' · 'idrac' · 'vcenter' · null. 장비 단서가 아니라 판본 구분 없이 싣는다.
    usrc: usageSrcOf(m.usage) || undefined,
    // v2.994(값 없음 사유 — 설계 §12): 사용률이 없을 때 서버가 판정한 사유 코드(+ 오래됨이면 마지막 값 시각). 코드만 — 계정 · 주소 · 엣지 이름을 싣지 않는다.
    why: ix !== undefined ? usageWhyOf(m, ix) || undefined : undefined,
    // v2.995(묶음 C): 서비스 태그를 아직 읽지 못해 임시 키(fl: — 이름 해시)로 다루는 서버 — 태그가 읽히면 등록이 태그 키로 저절로 옮겨 간다
    tmpKey: String(m.key).startsWith('fl:') ? true : undefined,   // 키 접두어로(keyKind 는 'fleetId' 등 — 값이 다르다)
    watts: m.watts ?? null, faults: m.faults ?? null, cores: m.cores ?? null, memGB: m.memGB ?? null,
    // 관리 주소 — 관리자 판본만(비관리자 · 데모에게 장비 주소를 싣지 않는다 — isAdminDetailUser 하나로 판정)
    // 범위 계정 판본(범위 지정 관리자 포함)에서는 주소 속 태그도 가린다(2차 반증 1: Dell 기본 이름 'idrac-<태그>' 주소로 가린 태그가 드러났다)
    //   v3.3.0: 등록부 주소가 없는 수집 서버 · 엣지 서버는 그쪽이 보낸 iDRAC 주소(hwLookupFactory — 호스트 글자만)
    addr: admin && mgmt ? (hide ? stripTag(mgmt, m.serviceTag) : mgmt) : undefined,
    // v3.3.0: 하드웨어(iDRAC) 요약 — 베어메탈만(ESXi 행은 undefined). 인벤토리가 없으면 null(화면 '—' + hwWhy)
    ...(m.kind === 'bm' && hx !== undefined ? { hw: hwView(hx?.hw || null, admin, hide, m.serviceTag), hwVia: hx?.via || '' } : {}),
    // v3.45 물리서버 점검 요약 — { w 보증 상태 · wd 남은 일수 · fw 펌웨어 상태 · fwn 뒤처진 구성요소 수 · bios 편차 상태 · biosn 다른 설정 수 }.
    //   상태 글자와 수뿐이다(태그 · 주소 · 계약 번호 없음). 판정하지 못한 항목은 키가 없다(화면이 정상으로 읽지 않는다).
    chk: chk || undefined,
    // v3.50 건강 점수(⑩) — 이 행이 가진 판정(부품 장애 수 · chk)만으로. 못 읽은 항목 수(u)를 늘 함께 싣는다(못 읽어서 100 점처럼 보이지 않게).
    hs: healthRowOf({ faults: m.faults ?? null, chk, kind: m.kind }),
  };
}

const TREND_METRICS = Object.freeze(['cpu_pct', 'mem_pct']);
/** 엣지 추이 당김 합치기 — 성공 60초 · 실패 15초 기억 · 진행 중 공유 · 최대 200건(가장 오래된 것부터 버림). */
const TREND_OK_MS = 60_000; const TREND_FAIL_MS = 15_000; const TREND_MAX = 200;
const _trendMemo = new Map();
export function _resetTrendMemoForTest() { _trendMemo.clear(); }
async function trendOnce(key, fn, now = Date.now()) {
  const hit = _trendMemo.get(key);
  if (hit && (hit.pending || now - hit.at < (hit.ok ? TREND_OK_MS : TREND_FAIL_MS))) return hit.p;
  const ent = { at: now, ok: false, pending: true, p: null };
  ent.p = Promise.resolve().then(fn).then((r) => { ent.ok = !!r?.ok; ent.busy = r?.kind === 'busy' || r?.kind === 'edge-busy'; return r; }, (e) => ({ ok: false, kind: 'error', reason: String(e?.message || e).slice(0, 160) }))
    .finally(() => {
      ent.pending = false; ent.at = Date.now();
      if (_trendMemo.get(key) !== ent) return;   // 진행 중에 밀려난 항목 — 해제 타이머로 결과를 쥐지 않는다(디버깅 3회차 성능 R4)
      if (ent.busy) { _trendMemo.delete(key); return; }   // 동시 상한 busy 는 기억하지 않는다 — 자리가 비면 바로 다시 읽게(3회차 성능 R3)
      // 기한이 지나면 결과를 놓는다 — 개수로만 밀어내면 묵은 결과(한 벌 수백 KB)를 붙잡고 있었다(v3.52 디버깅 1회차 성능 P9)
      ent.timer = setTimeout(() => { if (_trendMemo.get(key) === ent) _trendMemo.delete(key); }, ent.ok ? TREND_OK_MS : TREND_FAIL_MS);
      ent.timer.unref?.();
    });
  // 밀려난 항목의 해제 타이머도 지운다 — 타이머가 결과를 쥐고 있어 개수 상한으로 밀려난 것이 60초 동안 남았다(디버깅 2회차 성능 Q6)
  const drop = (k) => { const old = _trendMemo.get(k); if (old?.timer) clearTimeout(old.timer); _trendMemo.delete(k); };
  drop(key); _trendMemo.set(key, ent);
  while (_trendMemo.size > TREND_MAX) drop(_trendMemo.keys().next().value);
  return ent.p;
}
/**
 * 2026-12-25(시안 ⑰ · 사용자 결정 ‘OS SSH 수집 값’) — 드로어 OS 줄의 커널. 출처는 베어메탈 사용률의 OS(SSH) 수집이 읽은 `uname -r`
 *   (parse/linuxHealth.js kern= → usage.js detail.hfacts.kernel → cycleOps 점검 칸 health.cells.uptime.kernel).
 *   · 이 노드 서버: 최신 행 한 줄(기본 키 조회) — 점검 칸 → 이번 주기 사실 순.
 *   · 엣지 서버: 중앙이 이미 받아 둔 보관분(엣지 봉투의 성능 항목 detail.health — 중앙 정제 healthOf full)에서만. 엣지가 올리지 않았으면
 *     (구버전 · 봉투 상한으로 상세를 뺌 · 그 서버 OS 수집 없음) **비운다** — 지어내지 않고 엣지에 따로 묻지 않는다.
 *   글자는 커널 꼴(`uname -r` — 80자)만. 꼴이 아니면 버린다(잘라 쓰지 않는다).
 * @returns {string} 커널 글자 또는 ''
 */
const KERNEL_RE = /^[A-Za-z0-9._+-]{1,80}$/;
const EDGE_KERNEL_CLIP = 64;   // central/bmPerfSanitize.js healthOf 의 글자 칸 상한(str(…, 64))
export function kernelFromDetail(det) {
  if (!det || typeof det !== 'object') return '';
  for (const v of [det.health?.cells?.uptime?.kernel, det.hfacts?.kernel]) {
    if (typeof v === 'string' && KERNEL_RE.test(v)) return v;
  }
  return '';
}
const parseDetail = (v) => { if (typeof v !== 'string' || !v) return null; try { const o = JSON.parse(v); return o && typeof o === 'object' && !Array.isArray(o) ? o : null; } catch { return null; } };
/**
 * 그 서버의 커널 · 읽은 시각 — 해석(법인, 키)은 추이와 같은 함수 하나(resolvePerfTarget · 범위 · 가림 토큰). 실패 · 대상 아님은 null(드로어는 커널 없이 그린다).
 * @returns {Promise<{kernel:string, at:number|null}|null>}
 */
export async function kernelFor(req, m, { allowed, admin }) {
  // 법인 미지정 서버는 찾지 않는다 — 대상 해석의 법인 조건이 ''(아무 법인)이 되어 다른 법인의 같은 키 서버 커널을 붙일 수 있다(반증 6 · /trend 의 m.corp 조건과 같게)
  if (!m || m.kind !== 'bm' || !m.usageKey || !m.corp) return null;
  const D = await trendDeps();
  // 대상 목록은 짧게 기억한 것으로(반증 7 — 드로어를 열 · 넘길 때마다 함대 분류를 한 번 더 돌렸다). 시험 의존에는 readTargets 가 없어 D.targets 를 쓴다
  const found = await D.resolvePerfTarget(req, D.readTargets || D.targets, { allowed, isAdmin: admin, key: m.usageKey, vcenterId: m.corp });
  if (!found || D.perfTargetFail(found)) return null;
  if (found.via === 'local') {
    const row = await D.latestDetail({ agent: found.agent, key: found.realKey });
    const k = kernelFromDetail(parseDetail(row?.detail_json));
    return k ? { kernel: k, at: numOrNull(row?.os_at) } : null;
  }
  const entry = (Array.isArray(found.rec?.snap?.perf) ? found.rec.snap.perf : []).find((p) => p && t(p.key) === found.realKey) || null;
  const k = kernelFromDetail(entry?.detail);
  // 중앙 정제(healthOf)는 이 칸을 64자로 자른다 — 64자 꼭 찬 값은 잘렸을 수 있어 싣지 않는다(잘린 커널 이름을 보이지 않는다)
  return k && k.length < EDGE_KERNEL_CLIP ? { kernel: k, at: numOrNull(entry?.osAt) } : null;
}
/**
 * 짧게 기억하는 비동기 값(진행 중인 호출 공유 · ttlMs 동안 같은 결과 · 실패는 기억하지 않는다).
 *   세대: ttlMs 가 지나면 다음 호출이 새로 계산한다 — 지우는 것은 시각뿐(쓰기 경로가 없다).
 */
export function ttlShared(fn, ttlMs, nowFn = Date.now) {
  let ent = null;
  const get = () => {
    const now = nowFn();
    if (ent && now - ent.at < ttlMs) return ent.p;
    const cur = { at: now, p: Promise.resolve().then(fn) };
    ent = cur;
    cur.p.catch(() => { if (ent === cur) ent = null; });
    return cur.p;
  };
  get.reset = () => { ent = null; };
  return get;
}
/** 커널 찾기 전용 대상 목록(currentTargets — 함대 분류) — 15초. 쓰기 · 전원 조작 경로는 그대로 매번 계산한다(D.targets). */
const KERNEL_TARGETS_TTL_MS = 15_000;
const _kernelTargets = ttlShared(async () => (await import('../../bmusage/poller.js')).currentTargets(), KERNEL_TARGETS_TTL_MS);
export function _resetKernelTargetsForTest() { _kernelTargets.reset(); }
/** 추이 의존(서버 비교와 같은 함수들 — 시험에서 갈아 끼운다). */
let _trendDeps = null;
export function _setTrendDepsForTest(d) { _trendDeps = d; _trendMemo.clear(); }   // 의존을 바꾸면 합친 결과도 비운다
async function trendDeps() {
  if (_trendDeps) return _trendDeps;
  const bu = await import('./bmUsage.js');
  return {
    // 서버 비교(bmUsage.js)와 같은 해석 함수를 그대로 — 호출은 라우트에서(소스 스윕 bmPerfKeyPair ⑤ 가 vcenterId · perfTargetFail 을 본다)
    resolvePerfTarget: bu.resolvePerfTarget, perfTargetFail: bu.perfTargetFail,
    targets: {
      currentTargets: async () => (await import('../../bmusage/poller.js')).currentTargets(),
      listEdgeBmUsage: async () => (await import('../../central/bmUsageEdgePull.js')).listEdgeBmUsage(),
    },
    readTargets: {
      currentTargets: _kernelTargets,
      listEdgeBmUsage: async () => (await import('../../central/bmUsageEdgePull.js')).listEdgeBmUsage(),
    },
    localSeries: async (o) => (await import('../../bmusage/perfOpsView.js')).localPerfOps('compare-series', o),
    // 2026-12-25 시안 ⑰ — 이 노드 서버의 최신 행 한 줄(OS 수집 시각 · 상세 JSON — 커널). 엣지 서버는 보관분의 성능 항목에서 읽는다(WAN 왕복 없음)
    latestDetail: async (o) => (await import('../../bmusage/db.js')).latestDetailOf(o),
    edgeSeries: async (agent, o) => (await import('../../central/bmComparePull.js')).pullEdgeCompareSeries(agent, o),
    // v3.48 같은 묶음 대비 — 이 노드 서버 여러 대 · 엣지마다 요청 1개(서버마다 WAN 을 왕복하지 않는다)
    localPeer: async (o) => (await import('../../bmusage/peerAvg.js')).peerAvgFor(o),
    edgePeer: async (agent, o) => (await import('../../central/bmPeerPull.js')).pullEdgePeerAvg(agent, o),
    // v3.50 하드웨어 이벤트 로그(⑤) — 이 노드 서버는 등록부 항목으로 직접 · 엣지 · 수집 서버 서버는 그쪽이 읽는다
    // 등록부를 못 읽으면 던진다(호출부가 ‘등록부 밖’ 과 가른다 — 디버깅 2회차 엣지 #5)
    hwLogEntry: async (id) => { const R = await import('../../idrac/registry.js'); if (R.registryLoadError()) throw Object.assign(new Error('registry-unreadable'), { code: 'registry-unreadable' }); const e = R.loadRegistry().find((x) => String(x.id) === String(id)); return e && e.enabled !== false && e.host ? e : null; },
    hwLogLocal: async (entry) => readHwLogLimited(entry),   // 노드 동시 상한(디버깅 2회차 성능 Q10)
    hwLogEdge: async (agent, q) => (await import('../../central/bmHwLogPull.js')).pullEdgeHwLog(agent, q),
    hwLogDemo: async (key) => { const { isMockMode } = await import('../../mock/demo/flags.js'); return isMockMode() ? demoHwLog(key) : null; },
    // v3.52 원격 전원 조작 · 위치 LED(⑦ ⑥) — 이 노드 서버는 등록부 항목으로 직접 · 엣지 · 수집 서버 서버는 그쪽이 보낸다 · 데모는 장비에 보내지 않는다
    powerLocal: async (entry, o) => runDeviceAction(entry, o),
    powerEdge: async (agent, q) => (await import('../../central/bmPowerPull.js')).pullEdgePower(agent, q),
    powerDemo: async () => { const { isMockMode } = await import('../../mock/demo/flags.js'); return isMockMode() ? { ok: true, status: 'accepted', http: 204, message: '데모 — 장비에 보내지 않았습니다.' } : null; },
    // 수집 서버(pull) 출처 서버를 맡은 엣지 — 구성원에는 collectorId 만 있다(반증 A2). 조회는 등록부 하나(findCollectorByName — id 가 먼저 맞는다).
    //   돌려주는 것은 등록 **id**(표시 이름은 겹칠 수 있다 — pullFromEdge 는 id 로도 찾는다).
    collectorName: async (id) => { const c = (await import('../../collector/registry.js')).findCollectorByName(id); return c && typeof c.id === 'string' ? c.id : ''; },
  };
}
/** 비교 계열 응답(metrics.<col>.spark = [[t, 평균, 최고]…]) → 시각순 [{ ts, cpu, mem }]. 못 읽은 칸은 null 그대로. */
export function sparkRows(body) {
  const by = new Map();
  for (const [col, k] of [['cpu_pct', 'cpu'], ['mem_pct', 'mem']]) {
    for (const p of Array.isArray(body?.metrics?.[col]?.spark) ? body.metrics[col].spark : []) {
      const ts = numOrNull(Array.isArray(p) ? p[0] : null); if (ts == null) continue;
      const row = by.get(ts) || { ts, cpu: null, mem: null };
      row[k] = numOrNull(p[1]);
      by.set(ts, row);
    }
  }
  return [...by.values()].sort((a, b) => a.ts - b.ts);
}

/**
 * 추이 점 줄이기 — 시각순 rows 를 최대 n 구간으로 나눠 구간 평균(못 읽은 값은 평균에 넣지 않는다 — 구간에 값이 하나도 없으면 null).
 * 0 으로 채우지 않는다('못 읽은 값은 0 이 아니다').
 */
export function downsample(rows = [], n = 240) {
  const list = [...rows].sort((a, b) => a.ts - b.ts);
  if (list.length <= n) return list;
  const out = []; const step = list.length / n;
  for (let i = 0; i < n; i += 1) {
    const part = list.slice(Math.floor(i * step), Math.floor((i + 1) * step));
    if (!part.length) continue;
    const avg = (k) => { const v = part.map((x) => x[k]).filter((x) => x != null); return v.length ? Math.round((v.reduce((s, x) => s + x, 0) / v.length) * 10) / 10 : null; };
    out.push({ ts: part[part.length - 1].ts, cpu: avg('cpu'), mem: avg('mem') });
  }
  return out;
}

// ───────── 서비스 인벤토리 연결(v2.987) ─────────
/** 법인별 물리서버 폴더 규칙 → [{ prefix, serviceId, service }]. 서비스 인벤토리 저장소를 못 읽으면 빈 값(연결을 지어내지 않는다). */
function svcLinksFor(corps = []) {
  const out = {};
  try {
    if (smLoadError()) return out;
    const map = smPeekMap();
    for (const vc of corps) {
      const c = map.corps?.[vc];
      if (!c?.bmFolderRules?.length) continue;
      const name = new Map((c.services || []).map((s) => [s.id, s.name]));
      out[vc] = c.bmFolderRules.filter((r) => name.has(r.serviceId)).map((r) => ({ prefix: r.prefix, serviceId: r.serviceId, service: name.get(r.serviceId) }));
    }
  } catch { return {}; }
  return out;
}
/** 이름 바꾸기 전에 — 옮길 규칙 수 · 바뀐 경로가 다른 규칙과 겹치는가 · 서비스 인벤토리 저장소를 읽는가. 쓰지 않는다. */
function svcRulePlan(corp, from, swap) {
  try {
    if (smLoadError()) return { n: 0, collide: [], unreadable: true };
    const rules = smPeekMap().corps?.[corp]?.bmFolderRules || [];
    const moving = rules.filter((r) => underPath(r.prefix, from));
    const staying = new Set(rules.filter((r) => !underPath(r.prefix, from)).map((r) => r.prefix));
    return { n: moving.length, collide: moving.map((r) => swap(r.prefix)).filter((p) => staying.has(p)), unreadable: false };
  } catch { return { n: 0, collide: [], unreadable: true }; }
}
/** 폴더 이름 바꾸기 → 그 법인의 물리서버 폴더 규칙 경로도 함께(같은 swap). 겹침 · 저장소 손상은 svcRulePlan 이 먼저 막는다. */
function svcRuleRename(corp, from, swap) {
  try {
    if (smLoadError()) return { n: 0, error: '서비스 인벤토리 저장소를 읽지 못했습니다' };
    const hit = (smPeekMap().corps?.[corp]?.bmFolderRules || []).filter((r) => underPath(r.prefix, from)).length;
    if (!hit) return { n: 0 };
    const r = smMutateMap((d) => {
      const c = d.corps?.[corp]; if (!c) return { result: {} };
      const taken = new Set((c.bmFolderRules || []).filter((x) => !underPath(x.prefix, from)).map((x) => x.prefix));
      // 겹침은 svcRulePlan 이 409 로 먼저 막는다 — 그 사이 생긴 겹침이면 버리지 않고 전체를 되돌린다(던지면 상태 그대로)
      if ((c.bmFolderRules || []).some((x) => underPath(x.prefix, from) && taken.has(swap(x.prefix)))) return { status: 409, error: '그 사이 서비스 인벤토리 규칙이 겹치게 바뀌었습니다 — 새로고침 뒤 다시 하십시오.' };
      c.bmFolderRules = (c.bmFolderRules || []).map((x) => (underPath(x.prefix, from) ? { ...x, prefix: swap(x.prefix) } : x));
      return { result: {} };
    });
    if (!r.ok) return { n: 0, error: r.error };
    if (!smFlushStore()) return { n: 0, error: '서비스 인벤토리 저장 실패(디스크 쓰기)' };
    return { n: hit };
  } catch (e) { return { n: 0, error: String(e?.message || e).slice(0, 120) }; }
}
export const _svcRuleRenameForTest = svcRuleRename;
const svcRulesUnder = (corp, base) => { try { return smLoadError() ? 0 : (smPeekMap().corps?.[corp]?.bmFolderRules || []).filter((r) => underPath(r.prefix, base)).length; } catch { return 0; } };

/** 범위 안에서 보이는 규칙 — 그 법인 규칙 + 전 법인('*') 규칙(범위 계정은 읽기만). */
const visibleRules = (main, allowed) => (main.rules || []).filter((r) => r.corp === '*' || !allowed || allowed.has(r.corp));

/*
 * v2.996(묶음 D — 설계 §11): **엣지 포탈**의 물리서버 폴더 — 중앙 사본(bm-folders-central.json — 그 엣지 법인 것만 · 엣지 키) 위에 이 엣지의 지금 값을 얹는다.
 *   읽기 전용(결정 1-(가)) · 이 엣지에서 예전에 만든 폴더는 지우지 않고 쓰지도 않는다 — 개수와 CSV(기존 /tools/bm-folders.csv)만(결정 2-(가)).
 *   범위 · 가림은 중앙 판본과 같다(scopedVcenterIds · serverRow · nameOf). '이 엣지 밖 등록' 이름은 관리자 판본(전체 범위)만 — 그 밖은 개수만.
 */
export const isEdgeNode = () => !!config.agent?.centralUrl;
export async function edgeViewFor(req, snap, D = {}) {
  const { copy, error } = (D.loadCopy || (await import('../../bmfolders/edgeCopy.js')).loadCopy)();
  const g = await (D.gather || sharedGather)(snap);
  const { members } = membersOf(g);
  const allowed = scopedVcenterIds(req.user, snap);
  const admin = isAdminDetailUser(req.user); const hide = !!allowed;
  const ix = D.ix !== undefined ? D.ix : await currentWhyIndex();
  const inScope = (vc) => !!vc && (!allowed || allowed.has(vc));
  const place = copy?.place || {};
  const servers = [];
  for (const m of visibleOrder(members, admin, hide, { nameOf: (x) => nameOf(x, admin, hide) })) {
    if (m.kind !== 'bm' || !inScope(m.corp)) continue;
    const pl = place[m.key];
    // 사본의 법인과 이 엣지가 보는 법인이 다르면 놓지 않는다(중앙 판정의 '다른 법인 등록' 과 같은 뜻 — 다른 법인 폴더에 조용히 넣지 않는다)
    const p = pl && pl.corp === m.corp ? { path: pl.path, src: pl.src } : null;
    servers.push(serverRow(m, p, admin, hide, ix));
  }
  const corps = (copy?.corps || []).filter((c) => inScope(c.vcenterId)).map((c) => ({ vcenterId: c.vcenterId, name: c.name, folders: c.folders, services: c.services }));
  const outsideAll = (copy?.outside || []).filter((o) => inScope(o.corp));
  let local = null;
  try {
    const le = storeLoadError();
    const main = le ? null : peekMain(); const asg = le ? null : peekAssign();
    local = le ? { error: true } : {
      folders: Object.entries(main.corps || {}).filter(([vc]) => inScope(vc)).reduce((n, [, c]) => n + (Array.isArray(c?.folders) ? c.folders.length : 0), 0),
      regs: Object.values(asg || {}).filter((a) => inScope(a?.corp)).length,
    };
  } catch { local = { error: true }; }
  let pull = null;
  try { pull = (D.pullStatus || (await import('../../agent/bmFoldersPull.js')).bmFoldersPullStatus)(); } catch { pull = null; }
  return {
    ok: true, edge: true, scoped: hide, admin, canPull: writerOk(req.user), canFleet: fleetAdmin(req.user, snap), usageOff: !!ix?.off,   // canFleet — 엣지 포탈의 이벤트 구독 창(v3.52 반증 B1)
    copy: copy ? { rev: copy.rev, savedAt: copy.savedAt, at: copy.at } : null, ...(error ? { copyError: error } : {}),
    pull: pull ? { intervalMs: pull.intervalMs, last: pull.last ? { at: pull.last.at, ok: !!pull.last.ok, ...(admin && !hide ? { error: pull.last.error || pull.last.note || undefined } : {}) } : null, running: !!pull.running } : null,
    corps, servers,
    outside: admin && !hide ? outsideAll : undefined, outsideCount: outsideAll.length + (admin && !hide ? (copy?.outsideMore || 0) : 0),
    noEdgeKey: admin && !hide ? copy?.noEdgeKey || 0 : undefined,
    local,
  };
}

export function registerBmFolders(api) {
  // v2.996(묶음 D): 엣지 포탈 — '지금 받기'(중앙 사본). 쓰기 계정만(사본만 바꾼다 · 중앙 저장소는 바꾸지 않는다).
  api.post('/tools/bm-folders/edge/pull', writeRole, toolsPerm, async (req, res) => {
    if (!isEdgeNode()) return res.status(409).json({ ok: false, reason: '엣지 포탈에서만 씁니다(이 포탈은 중앙입니다).' });
    if (isDemoGuest(req.user)) return res.status(403).json({ ok: false, error: 'forbidden', reason: '데모 계정은 쓸 수 없습니다.' });
    const { pullBmFoldersNow } = await import('../../agent/bmFoldersPull.js');
    const r = await pullBmFoldersNow();
    const admin = isAdminDetailUser(req.user);
    res.status(r?.ok ? 200 : 502).json({ ok: !!r?.ok, ...(r?.ok ? { corps: r.corps, place: r.place } : { reason: admin && !scopedVcenterIds(req.user, store.get()) ? (r?.error || r?.note || r?.reason || '받지 못했습니다') : '받지 못했습니다 — 지난 사본은 그대로입니다.' }) });
  });

  // ── 메인: 트리 · 법인별 현황 · 서버 · 보류/없어짐 · 미분류 묶음 ──
  api.get('/tools/bm-folders', toolsPerm, async (req, res) => {
    const snap = store.get();
    if (isEdgeNode()) {   // v2.996(묶음 D): 엣지 포탈은 중앙 사본 읽기 전용 화면
      try { res.set('Cache-Control', 'no-store'); return res.json(await edgeViewFor(req, snap)); }
      catch (e) { return res.status(500).json({ ok: false, reason: String(e?.message || e).slice(0, 200) }); }
    }
    { const le = storeLoadError();   // 화면 반증 11c S11c-2: 읽기 오류(파일은 온전)면 초기화를 권하지 않는다 — 저장소가 30초마다 다시 읽는다
      if (le) {
        const b = bmUnreadBody(le);   // 11d: 읽기 오류 · 섞임 · 손상 사유는 쓰기 거절과 같은 판정
        return res.status(503).json({ ...b, error: 'registryUnreadable', canReset: !le.readError && fleetAdmin(req.user, snap),   // 표지는 글자로(지속 503 판정 규칙 — rackR14fix1201 P14-1 · 펼침만으로는 못 본다)
          reason: le.readError ? b.reason : '물리서버 폴더 저장소를 읽지 못했습니다 — 빈 트리로 시작하지 않고 쓰기를 막았습니다(백업에서 복원하거나 전체 범위 관리자가 초기화).' });
      } }
    // 입력 다시 읽기(?fresh=1) — 새로 넣은 iDRAC 서버 · 귀속 변경을 다음 인벤토리 주기 전에. 쓰기 계정 · 서비스 인벤토리와 같은 상한 하나(429 + 대기 초).
    if (req.query.fresh === '1') {
      if (!writerOk(req.user)) return res.status(403).json({ ok: false, error: 'forbidden', reason: '입력 다시 읽기는 쓰기 계정(관리자 · 운영자)만 쓸 수 있습니다.' });
      const f = sharedFresh();
      if (!f.ok) return res.status(429).json({ ok: false, error: 'tooSoon', waitSec: f.waitSec, agoSec: f.agoSec, reason: `입력은 ${f.agoSec}초 전에 이미 다시 읽었습니다(다른 사용자 · 서비스 인벤토리일 수 있습니다) — 새로고침하면 그 입력이 보입니다. ${f.waitSec}초 뒤에 다시 읽을 수 있습니다.` });
    }
    const admin = isAdminDetailUser(req.user);
    // 서비스 인벤토리 저장소 세대도 넣는다(svcLinks — 그쪽 규칙을 바꾸면 이 응답도 새로)
    // 서비스 인벤토리 도구 접근(svcLinks 를 싣는가)도 열쇠에 — 빠지면 접근 있는 계정의 응답이 캐시로 샌다
    const svcOk = userToolAllowed(req.user, 'svc-inventory');
    const extraKey = `${scopeKey(req.user, snap)}|w${writeKeyOf(req.user, snap)}|${admin ? 'a' : 'u'}|v${svcOk ? 1 : 0}|r${storeRev()}|s${(() => { try { return smStoreRev(); } catch { return 'x'; } })()}|i${sharedInputRev()}|c${checkRevKey()}`;
    await memoJson(req, res, 'bm-folders', async (s) => {
      const { g, members, dupKeys, allowed, b } = await stateFor(req, s);
      const hide = !!allowed;
      const full = fleetAdmin(req.user, s);
      const main = peekMain();
      let edgeAt = new Map();
      if (!hide) {
        try { const { listEdgeFleet } = await import('../../central/fleet.js'); edgeAt = new Map(listEdgeFleet().map((e) => [e.agent, e.at || null])); } catch { edgeAt = new Map(); }
      }
      scheduleKeyMigration(b.migrate);   // v2.995(묶음 C): 태그를 읽은 서버의 등록 저장 키를 st: 로(응답 뒤 · 다시 확인하고 쓴다)
      const servers = [];
      const ix = await currentWhyIndex();   // v2.994: 값 없음 사유 — 베어메탈 사용률 대상 해석(60초 memo · 실패면 null = '확인 못 함')
      // v3.3.0: 하드웨어(iDRAC) 요약 — 찾기를 못 만들면 요약 없이(화면 '—') 목록은 그대로
      let hxOf = null;
      try { hxOf = await hwLookupFactory(); } catch { hxOf = null; }
      const shown = [];
      for (const m of members) {
        if (!m.corp ? hide || m.kind !== 'bm' : !(allowed ? allowed.has(m.corp) : true)) continue;
        const p = b.placeOf.get(m.key);
        if (m.kind !== 'bm' && !p?.src) continue;   // ESXi 는 폴더에 넣은 것만
        shown.push([m, p]);
      }
      // v3.45 물리서버 점검: 이 응답에 싣는 구성원만으로 판정한다(묶음이 법인을 넘지 않아 결과가 같다 — bmcheck/state.js). 실패해도 목록은 그대로(요약만 빠진다)
      const ci = checkInputs();
      let chk = null;
      // 1,000대 목록은 입력 모으기 · 행 만들기가 수백 ms 한 덩어리였다 — 시간 기준 양보(v3.52 디버깅 1회차 성능 P10). 판정 결과는 같다
      const y = createYielder(15);
      try { chk = await bmCheckForAsync({ members: shown.map((x) => x[0]), placeOf: b.placeOf, hxOf, assets: ci.assets, adminBase: ci.adminBase, today: todayStamp(), advisories: ci.advisories }, y); } catch { chk = null; }
      for (const [m, p] of shown) {
        await y();
        // 찾기를 못 만들었으면 hx = undefined → 행에 hw 키를 싣지 않는다(화면이 '인벤토리 없음' 으로 단정하지 않고 '요약을 만들지 못함' 으로 — 반증 F11)
        let hx;
        if (hxOf) { try { hx = hxOf(m); } catch { hx = null; } }
        let c;
        if (chk) { try { c = chkRowOf(chk.ofMember(m)); } catch { c = undefined; } }
        servers.push(serverRow(m, p, admin, hide, ix, hx, c));
      }
      return {
        ok: true, at: g.at, rev: storeRev(), scoped: hide, admin, canWrite: writerOk(req.user), canFleet: full,
        usageOff: !!ix?.off,   // v2.994: 이 노드의 베어메탈 사용률 수집이 꺼져 있다(화면 위 띠 — 칸마다 같은 이유를 보지 않게)
        // v3.45 물리서버 점검 표지 — 보증 '곧' 의 기준 일수(화면이 숫자를 박지 않게) · 자산 원장 상태(줄 수 · 올린 시각 — 올린 사람은 관리자 판본만) ·
        //   못 읽은 저장소(unreadable — 그 판정은 하지 않았다) · 찾기를 만들지 못함(noHw — 펌웨어 · BIOS 판정 없음).
        check: {
          soonDays: WARRANTY_SOON_DAYS,
          // 원장 줄 수 · 올린 시각은 전 법인 값이다 — 범위 계정에는 싣지 않는다(함대 전체 개수를 싣지 않는 규칙 — 반증 A8). 올린 사람은 전체 범위 관리자 판본만
          assets: ci.assetsErr ? { unreadable: true } : hide ? {} : { n: ci.assetsMeta?.n ?? 0, at: ci.assetsMeta?.at ?? null, ...(admin ? { by: ci.assetsMeta?.by || '' } : {}) },
          ...(ci.baseErr ? { baselineUnreadable: true } : {}), ...(!hxOf || !chk ? { noHw: true } : {}),
          // v3.50 건강 점수의 감점 규칙 · 경계(화면이 숫자를 박지 않게 — 같은 상수 하나)
          health: { rules: HEALTH_RULES, bands: HEALTH_BANDS, min: HEALTH_MIN },
          // v3.50 보안 권고 표 — 줄 수 · 올린 시각(전 법인 값이라 범위 계정에는 싣지 않는다) · 못 읽음
          advisories: ci.advErr ? { unreadable: true } : hide ? {} : { n: ci.advMeta?.n ?? 0, at: ci.advMeta?.at ?? null },
        },
        settings: { autoRules: b.autoRules },
        corps: b.corps.map((c) => ({
          ...c, name: g.corpNames?.get(c.vcenterId) || c.vcenterId, writable: writableOf(req.user, s, c.vcenterId),
          agents: hide ? [] : c.agents.map((a) => ({ agent: a, at: a.startsWith('collector:') ? null : (edgeAt.get(a) ?? null), expired: !a.startsWith('collector:') && !edgeAt.has(a),
            // v2.996(묶음 D '엣지 전달'): 그 엣지가 폴더 사본을 받아 갔는가 — { at, current } · 받은 적 없으면 null(재시작 뒤 다음 받기까지도 null)
            ...(a.startsWith('collector:') ? {} : { sync: edgeSyncOf(a, storeRev()) }) })),
        })).sort((a, b2) => a.name.localeCompare(b2.name, 'ko')),
        servers,
        // 목록에 없는 등록은 등록 저장 순서(= 누군가 등록한 순서)다 — 가린 판본은 보이는 이름 → 보이는 키 순(v2.990). 불일치는 이름을 싣지 않으므로 보이는 키 순
        missing: visibleOrder(b.missing, admin, hide, { nameOf: (x) => missingName(x, admin, hide) }).map((x) => ({ key: pubKey(x.key, keyMask(admin, hide)), corp: x.corp, path: x.path, name: missingName(x, admin, hide), state: x.state, why: x.why })),
        mismatch: visibleKeyOrder(b.mismatch, admin, hide, (x) => pubKey(x.key, keyMask(admin, hide))).map((x) => ({ key: pubKey(x.key, keyMask(admin, hide)), corp: x.corp, was: x.was, path: x.path })),
        noCorp: hide ? undefined : b.noCorp,
        prefixGroups: b.prefixGroups,
        rules: visibleRules(main, allowed).map((r) => ({ id: r.id, corp: r.corp, value: r.value, path: r.path, by: r.by, at: r.at, writable: r.corp === '*' ? full : writableOf(req.user, s, r.corp) })),
        // 베어메탈 출처 중 못 읽은 것 — 없어짐 판정을 미룬 이유. 사유 문구는 전체 범위 관리자만(서비스 인벤토리 3차 반증 2 와 같은 기준)
        // 범위 계정에는 함대 전체 개수를 싣지 않는다(반증 8) — 못 읽은 출처가 '있다' 만
        blocked: hide ? { any: !!(g.bmBlockedSources || []).length } : { n: (g.bmBlockedSources || []).length, sources: full ? (g.bmBlockedSources || []) : undefined },
        faultsMeta: g.faultsMeta || null,
        // 서비스 인벤토리 연결(v2.987) — 법인별 물리서버 폴더 규칙(경로 → 서비스 이름). 화면은 고른 폴더에 걸리는 가장 긴 규칙을 보인다.
        // 서비스 인벤토리 도구 접근이 없는 계정에는 서비스 이름을 싣지 않는다(2차 반증 3)
        svcLinks: svcOk ? svcLinksFor(b.corps.map((c) => c.vcenterId)) : {},
        dupKeys: hide ? undefined : (dupKeys || 0),
        limits: { batch: LIMITS.batch, searchRows: LIMITS.searchRows, foldersPerCorp: LIMITS.foldersPerCorp, rules: LIMITS.rules, includeTokens: LIMITS.includeTokens },
      };
    }, { extraKey });
  });

  // ── 찾기(일괄 등록) — 읽기. GET 쿼리: inc=db,ora · exc=bak · fields=name,tag,model · kinds=bm,esxi · corp= · unassigned=1 ──
  api.get('/tools/bm-folders/search', toolsPerm, async (req, res) => {
    try {
      if (storeLoadError()) return unreadable(res);
      const snap = store.get();
      const corp = t(req.query.corp);
      if (corp && !inUserScope(req.user, snap, corp)) return res.status(404).json({ ok: false, error: 'not_found', reason: '법인(vCenter)을 찾지 못했습니다.' });
      const { members, allowed, b } = await stateFor(req, snap);
      const admin = isAdminDetailUser(req.user);
      const hide = !!allowed;
      const fl = new Set(String(req.query.fields ?? 'name').split(',').map((x) => x.trim()));
      const kd = new Set(String(req.query.kinds ?? 'bm').split(',').map((x) => x.trim()));
      const r = searchMembers(members, b.placeOf, {
        include: String(req.query.inc ?? '').slice(0, 1024), exclude: String(req.query.exc ?? '').slice(0, 1024),
        fields: { name: fl.has('name'), tag: fl.has('tag'), model: fl.has('model'), addr: fl.has('addr') }, kinds: { bm: kd.has('bm'), esxi: kd.has('esxi') }, showAddr: admin && !hide,   // 주소로 찾기는 전체 범위 관리자만(범위 판본은 가린 주소라 찾기가 태그를 맞혀 보는 길이 된다 — 2차 반증 1)
        corp, allowed, unassignedOnly: req.query.unassigned === '1', hideTag: hide,
        // 이름은 화면에 보이는 이름(가린 이름)으로만 맞춘다 — 가린 부분(주소 · 태그)으로 맞혀 보는 길을 막는다
        nameFn: (m) => nameOf(m, admin, hide),
      });
      // 보이는 이름 → 키 토큰 순(반증 6: 원문 이름 순이면 가린 태그의 상대 순서가 드러났다). 찾기는 모든 판본에서 이 순서다(always) — 목록과 같은 비교 `visibleOrder` 하나
      const rows = visibleOrder(r.rows, admin, hide, { nameOf: (x) => nameOf(x.m, admin, hide), keyOf: (x) => pubKey(x.m.key, keyMask(admin, hide)), always: true });
      res.json({
        ok: true, total: r.total, shown: Math.min(r.total, LIMITS.searchRows), facets: r.facets, hideTag: hide,
        tokens: { include: parseTokens(String(req.query.inc ?? '').slice(0, 1024)), exclude: parseTokens(String(req.query.exc ?? '').slice(0, 1024)) },
        rows: rows.slice(0, LIMITS.searchRows).map((x) => ({ ...serverRow(x.m, x.place, admin, hide), on: x.on })),
      });
    } catch (e) { if (!res.headersSent) res.status(500).json({ ok: false, reason: String(e?.message || e).slice(0, 300) }); }
  });

  // ── 옆 패널 24시간 CPU · 메모리 추이(v2.987) — 서버 비교(6단계)와 **같은 대상 해석 · 같은 경로**를 쓴다(판정 하나):
  //   이 노드가 수집한 서버 = 로컬 비교 계열 · 엣지가 수집한 서버 = 그 엣지에서 서버당 요청 1개(central/bmComparePull — 지표마다 WAN 왕복하지 않는다).
  //   숫자 · 시각만 싣는다(주소 · 계정 단서 없음) · 못 읽은 칸은 null(0 으로 채우지 않는다) · 범위 계정에는 엣지 실패 사유(엣지 이름이 들어 있다)를 싣지 않는다.
  // v3.3.0: 서버 한 대의 하드웨어(iDRAC) 상세 — 옆 패널이 열릴 때 1건(목록에는 요약만). 범위 밖 · 없는 키는 404(존재 은닉).
  //   관리 NIC IPv4 · OS 호스트명 · 관리 주소는 관리자 판본만(범위 판본은 태그를 가린다). 엣지가 올린 서버는 요약만(부품 목록은 그 엣지 포탈).
  api.get('/tools/bm-folders/hw', toolsPerm, async (req, res) => {
    try {
      const snap = store.get();
      const { members, allowed } = await stateFor(req, snap);
      const hide = !!allowed;
      const admin = isAdminDetailUser(req.user);
      // 목록과 같은 노출 규칙 — 법인 미지정 베어메탈은 범위 없는 계정에만
      const visible = members.filter((m) => (m.corp ? (!allowed || allowed.has(m.corp)) : (!hide && m.kind === 'bm')));
      const k = keyResolverFor(keyMask(admin, hide), visible.map((m) => m.key))(typeof req.query.key === 'string' ? req.query.key.slice(0, 200) : '');
      const m = k ? visible.find((x) => x.key === k) : null;
      if (!m) return res.status(404).json({ ok: false, error: 'not_found', reason: '서버를 찾지 못했습니다.' });
      res.set('Cache-Control', 'no-store');
      if (m.kind !== 'bm') return res.json({ ok: true, kind: m.kind, why: 'esxi' });
      const hx = (await hwLookupFactory())(m) || { inv: null, hw: null, mgmt: '', via: '' };
      // 시안 ⑰ 커널(OS(SSH) 수집 값) — 못 구하면 싣지 않는다(드로어는 OS 이름만 그린다). 실패가 하드웨어 응답을 막지 않는다
      const kx = await kernelFor(req, m, { allowed, admin }).catch(() => null);
      const kern = kx ? { kernel: kx.kernel, ...(kx.at ? { kernelAt: kx.at } : {}) } : {};
      const mgmt = t(m.mgmtHost) || t(hx.mgmt);
      const addr = admin && mgmt ? (hide ? stripTag(mgmt, m.serviceTag) : mgmt) : undefined;
      if (hx.inv) {
        const d = hwDetailOf(hx.inv, { admin: admin && !hide });
        const os = { ...d.os, host: admin && d.os.host ? (hide ? stripTag(d.os.host, m.serviceTag) : d.os.host) : '' };
        return res.json({ ok: true, kind: 'bm', via: hx.via, addr, ...kern, detail: { ...d, summary: hwView(d.summary, admin, hide, m.serviceTag), os } });
      }
      if (hx.hw) return res.json({ ok: true, kind: 'bm', via: hx.via, addr, ...kern, summary: hwView(hx.hw, admin, hide, m.serviceTag), why: 'summary-only', ...(hx.led ? { led: hx.led } : {}) });
      // 요약이 없어도 엣지가 실은 LED 상태는 싣는다(반증 A15 — 같은 인벤토리에서 오므로 드물다)
      return res.json({ ok: true, kind: 'bm', via: hx.via, addr, ...kern, why: hx.via === 'edge' ? 'edge-none' : 'no-inv', ...(hx.led ? { led: hx.led } : {}) });
    } catch (e) { if (!res.headersSent) res.status(500).json({ ok: false, reason: String(e?.message || e).slice(0, 300) }); }
  });

  // v3.50 제조사 케이스(시안 ⑫) — 포탈은 제조사에 직접 접수하지 않는다. 접수 자료 묶음을 만들고 케이스 번호 · 진행 상태를 적어 따라간다.
  //   케이스는 서비스 태그 + 법인으로 묶는다(태그를 모르는 서버는 적지 않는다 · 같은 태그가 다른 법인 서버로 나타나도 남의 법인 케이스를 읽거나 고치지 못한다 — v3.50 반증 A2). 읽기는 /hw 와 같은 노출 규칙 · 쓰기는 그 서버 법인의 쓰기 범위(조회 밖 404 → 쓰기 밖 403) ·
  //   admin/operator · 데모 계정 아님 · 감사 로그. 엣지 포탈에서는 답하지 않는다(기록은 중앙에 있다).
  const caseMember = async (req, res) => {
    if (isEdgeNode()) { res.status(404).json({ ok: false, error: 'central-only', reason: '케이스 기록은 중앙 포탈에 있습니다.' }); return null; }
    const snap = store.get();
    const st = await stateFor(req, snap);
    const { members, allowed } = st;
    const hide = !!allowed;
    const admin = isAdminDetailUser(req.user);   // 8차 F5 — 비관리자는 fl: 키를 토큰으로 받고 보낸다
    const visible = members.filter((m) => (m.corp ? (!allowed || allowed.has(m.corp)) : (!hide && m.kind === 'bm')));
    const raw = typeof req.query.key === 'string' ? req.query.key : typeof req.body?.key === 'string' ? req.body.key : '';
    const k = keyResolverFor(keyMask(admin, hide), visible.map((m) => m.key))(raw.slice(0, 200));
    const m = k ? visible.find((x) => x.key === k) : null;
    if (!m) { res.status(404).json({ ok: false, error: 'not_found', reason: '서버를 찾지 못했습니다.' }); return null; }
    return { m, snap, hide, members, allowed, b: st.b };
  };
  const caseView = (c) => ({ id: c.id, part: c.part, caseNo: c.caseNo, status: c.status, note: c.note, by: c.by, at: c.at, created: c.created, hist: c.hist });
  api.get('/tools/bm-folders/cases', toolsPerm, async (req, res) => {
    try {
      const x = await caseMember(req, res); if (!x) return;
      res.set('Cache-Control', 'no-store');
      if (caseStore.loadError()) return res.status(503).json({ ok: false, error: 'registryUnreadable', reason: '물리서버 케이스 기록(bm-cases.json)을 읽지 못했습니다.' });
      const tag = t(x.m.serviceTag);
      const w = corpWriteAccess(req.user, x.snap, x.m.corp);
      return res.json({ ok: true, ...(tag ? {} : { why: 'no-tag' }), cases: tag ? casesOfTag(tag, { corp: t(x.m.corp) }).slice(0, 50).map(caseView) : [], canWrite: !!tag && writerOk(req.user) && !w, statuses: CASE_STATUSES });
    } catch (e) { if (!res.headersSent) res.status(500).json({ ok: false, reason: String(e?.message || e).slice(0, 300) }); }
  });
  api.post('/tools/bm-folders/cases', toolsPerm, textFields('key', 'id', 'part', 'caseNo', 'status', 'note'), async (req, res) => {
    try {
      if (!writerOk(req.user)) return res.status(403).json({ ok: false, reason: '케이스를 적으려면 운영자 이상 권한이 필요합니다.' });
      const x = await caseMember(req, res); if (!x) return;
      const w = corpWriteAccess(req.user, x.snap, x.m.corp);
      if (w) return res.status(w.status).json({ ok: false, reason: w.reason, ...codeOf503(w) });
      const tag = t(x.m.serviceTag);
      if (!tag) return res.status(400).json({ ok: false, reason: '서비스 태그를 모르는 서버에는 케이스를 적을 수 없습니다.' });
      const refused = caseStore.refusal();
      if (refused) return res.status(409).json({ ok: false, ...refused });
      const b = req.body || {};
      const r = upsertCase({ id: String(b.id || ''), tag, corp: t(x.m.corp), part: String(b.part || '').trim(), caseNo: String(b.caseNo || '').trim(), status: String(b.status || 'open'), note: String(b.note || ''), by: String(req.user?.username || '') });
      if (!r.ok) return res.status(r.status || 500).json({ ok: false, reason: r.reason || '저장하지 못했습니다.', ...codeOf503(r) });
      if (r.changed) logAudit({ user: req.user?.username, action: b.id ? '물리서버 제조사 케이스 고침' : '물리서버 제조사 케이스 적음', target: `${x.m.name || ''}`.slice(0, 120), detail: `상태 ${String(b.status || 'open')}${b.caseNo ? ` · 케이스 ${String(b.caseNo).slice(0, 64)}` : ''}`, ip: req.ip });
      return res.json({ ok: true, id: r.id, changed: !!r.changed });
    } catch (e) { if (!res.headersSent) res.status(500).json({ ok: false, reason: String(e?.message || e).slice(0, 300) }); }
  });
  // 끝난 케이스 지우기(v3.50 — 상한이 차면 새 케이스를 막는데 지울 길이 없었다: 반증 A11). 쓰기 게이트 · 감사는 적기와 같다. 진행 중인 케이스는 지우지 않는다.
  api.post('/tools/bm-folders/cases/delete', toolsPerm, textFields('key', 'id'), async (req, res) => {
    try {
      if (!writerOk(req.user)) return res.status(403).json({ ok: false, reason: '케이스를 지우려면 운영자 이상 권한이 필요합니다.' });
      const x = await caseMember(req, res); if (!x) return;
      const w = corpWriteAccess(req.user, x.snap, x.m.corp);
      if (w) return res.status(w.status).json({ ok: false, reason: w.reason, ...codeOf503(w) });
      const tag = t(x.m.serviceTag);
      if (!tag) return res.status(404).json({ ok: false, reason: '케이스를 찾지 못했습니다.' });
      const refused = caseStore.refusal();
      if (refused) return res.status(409).json({ ok: false, ...refused });
      const r = removeCase({ id: String(req.body?.id || ''), tag, corp: t(x.m.corp) });
      if (!r.ok) return res.status(r.status || 500).json({ ok: false, reason: r.reason || '지우지 못했습니다.', ...codeOf503(r) });
      logAudit({ user: req.user?.username, action: '물리서버 제조사 케이스 지움', target: `${x.m.name || ''}`.slice(0, 120), detail: `끝난 케이스${r.removed.caseNo ? ` ${r.removed.caseNo}` : ''}`.slice(0, 120), ip: req.ip });
      return res.json({ ok: true });
    } catch (e) { if (!res.headersSent) res.status(500).json({ ok: false, reason: String(e?.message || e).slice(0, 300) }); }
  });
  // v3.52 원격 전원 조작 · 위치 LED 켜기/끄기(시안 ⑦ ⑥) — **장비 상태를 바꾼다**. 기본 꺼짐(remotePowerSettings — 전체 범위 관리자 + OTP 로 켠다).
  //   게이트: 운영자 이상 · 데모 아님 → 조회 밖 404 → 그 서버 법인의 쓰기 범위 밖 403 → 켜기 스위치 → (전원) 본인 OTP · 서버 이름을 그대로 입력 · 사유 4자 이상 ·
  //   강제 동작은 따로 허용될 때만. 그 서버를 수집하는 노드가 보낸다(hwLogSourceOf — 이 노드 · 엣지 · 수집 서버). 다시 보내지 않는다 · 감사(성공 · 실패 모두).
  //   결과 ‘받음’ 은 장비가 요청을 받았다는 뜻이지 끝났다는 뜻이 아니다(화면이 밝힌다). 장비 오류 글자는 전체 범위 관리자 판본만 원문.
  const powerGate = async (req, res, kind) => {
    if (!writerOk(req.user)) { res.status(403).json({ ok: false, reason: '원격 전원 · LED 는 운영자 이상 권한이 필요합니다.' }); return null; }
    const x = await caseMember(req, res); if (!x) return null;
    const fleet = fleetAdmin(req.user, x.snap);
    // 전원은 전체 범위(조회 ∧ 쓰기) 관리자만 — 설계 ⑦(‘전체 범위 관리자 · OTP · 이름 재입력’). LED 는 운영자 이상 · 그 법인 쓰기 범위.
    if (kind === 'power' && !fleet) { res.status(403).json({ ok: false, code: 'power-admin', reason: '원격 전원 조작은 전체 범위 관리자만 할 수 있습니다.' }); return null; }
    if (x.m.kind !== 'bm') { res.status(400).json({ ok: false, reason: 'ESXi 호스트 행은 이 화면에서 전원을 다루지 않습니다.' }); return null; }
    // 법인 귀속이 없는 서버(미분류) — 법인 쓰기 범위로 가를 수 없다: 전체 범위 관리자만(반증 A13 — 전에는 관리자에게도 ‘법인 없음’ 404)
    if (!x.m.corp) { if (!fleet) { res.status(404).json({ ok: false, error: 'not_found', reason: '서버를 찾지 못했습니다.' }); return null; } }
    else {
      const w = corpWriteAccess(req.user, x.snap, x.m.corp);
      if (w) { res.status(w.status).json({ ok: false, reason: w.reason, ...codeOf503(w) }); return null; }
    }
    const st = remotePower.get();
    if (!st.enabled) { res.status(403).json({ ok: false, code: 'remote-power-off', reason: '원격 전원 · LED 가 꺼져 있습니다(전체 범위 관리자가 Bare Metal Server › 원격 전원 설정에서 켭니다).' }); return null; }
    return { ...x, st, kind };
  };
  /** 보낼 길 — OTP 앞에서 정한다(길이 없거나 이 노드에서 진행 중이면 OTP 를 쓰기 전에 거절 — 반증 A11). @returns {{via, demo?, agent?, q?, entry?}} 또는 응답을 보낸 뒤 null */
  const powerRoute = async (res, D, x, kind) => {
    const demo = await D.powerDemo?.().catch(() => null);
    if (demo) return { via: 'demo', demo };
    const src = hwLogSourceOf(x.m);
    const noWay = () => { res.status(400).json({ ok: false, reason: '이 포탈이 보낼 길이 없는 서버입니다(iDRAC 등록부 밖 · 꺼진 등록 등).' }); return null; };
    if (!src) return noWay();
    if (src.via !== 'local') return { via: src.via, agent: src.agent, q: src.q };
    let regErr = false;
    const entry = await D.hwLogEntry(src.id).catch((e) => { regErr = e?.code === 'registry-unreadable'; return null; });
    if (regErr) { res.status(503).json({ ok: false, error: 'registryUnreadable', reason: '이 포탈의 iDRAC 등록부를 읽지 못했습니다 — 보내지 않았습니다(서비스 점검에서 등록부를 확인).' }); return null; }
    if (!entry) return noWay();
    const busy = powerGapIssue(`${kind}|${String(entry.id ?? entry.host ?? '')}`);
    if (busy) { res.status(409).json({ ok: false, status: 'busy', reason: busy }); return null; }
    return { via: 'local', entry };
  };
  const powerRun = async (req, res, x, kind, action, reason, route, D) => {
    const { m } = x;
    const full = isAdminDetailUser(req.user) && !x.hide;
    const finish = (via, r) => {
      const ok = r?.ok === true && r.status === 'accepted';
      const message = r?.message ? (full ? String(r.message) : maskHwLogText(String(r.message), { tag: m.serviceTag })).slice(0, 300) : '';
      logAudit({ user: req.user?.username, action: kind === 'power' ? '물리서버 원격 전원 조작' : '물리서버 위치 LED', target: `${m.name || ''}`.slice(0, 120),
        detail: `${action} · ${via === 'demo' ? '데모(장비에 보내지 않음)' : ok ? '장비가 받음' : r?.status || r?.kind || '실패'}${r?.reset ? ` · ${r.reset}` : ''} · ${via}${reason ? ` · 사유 ${reason}` : ''}`.slice(0, 300), ip: req.ip });   // 데모는 ‘받음’ 이라 적지 않는다(반증 B6)
      // 엣지 대행 실패 — 요청이 장비에 가기 전에 멈춘 것이 확실하면 ‘보내지 않음’(edge-refused), 아니면 ‘모름’(edge-fail · 디버깅 1회차 엣지 #4)
      const refusedKinds = ['not-registered', 'ambiguous', 'disabled', 'disabled-central', 'no-url', 'auth', 'bad-args', 'edge-ambiguous', 'edge-registry'];
      const kindStatus = r?.kind === 'old-version' ? 'old-version' : r?.kind === 'not-found' ? 'not-found' : r?.kind === 'edge-disabled' ? 'edge-disabled' : r?.kind === 'edge-force-off' ? 'force-off' : r?.kind === 'edge-rate' ? 'rate'
        : refusedKinds.includes(r?.kind) || (r?.kind === 'http' && r?.body?.sent === false) ? 'edge-refused' : 'edge-fail';
      return res.json({ ok, via, status: r?.status || kindStatus,
        ...(r?.http ? { http: r.http } : {}), ...(r?.reset ? { reset: r.reset } : {}), ...(r?.prop ? { prop: r.prop } : {}), ...(r?.before ? { before: r.before } : {}), ...(message ? { message } : {}),
        ...(typeof r?.tagChecked === 'boolean' ? { tagChecked: r.tagChecked } : {}), ...(full && typeof r?.gotTag === 'string' ? { gotTag: r.gotTag } : {}), ...(full && !r?.ok && r?.reason ? { reason: String(r.reason).slice(0, 200) } : {}), ...(!full && !r?.ok && ['edge-ambiguous', 'edge-registry', 'not-registered', 'disabled-central'].includes(r?.kind) && r?.reason ? { reason: String(r.reason).slice(0, 200) } : {}) });
    };
    if (route.via === 'demo') return finish('demo', route.demo);
    // 보내기 전에도 감사(요청 도중 재시작되면 결과 기록이 없다 — 반증 A12)
    logAudit({ user: req.user?.username, action: kind === 'power' ? '물리서버 원격 전원 조작 요청' : '물리서버 위치 LED 요청', target: `${m.name || ''}`.slice(0, 120), detail: `${action} · ${route.via}${reason ? ` · 사유 ${reason}` : ''}`.slice(0, 300), ip: req.ip });
    if (route.via !== 'local') {
      const r = await D.powerEdge(route.agent, { ...route.q, kind, action, by: req.user?.username || '', reason });
      return finish(route.via, r?.ok ? r.body : r);
    }
    const rl = await D.powerLocal(route.entry, { kind, action, expectTag: m.serviceTag || route.entry.serviceTag || '' });
    // LED 를 바꿨으면 다음 폴링에서 인벤토리를 다시 읽게 — 드로어의 LED 상태가 30분 옛 값으로 남지 않게(디버깅 1회차 판정 #9)
    if (kind === 'led' && rl?.ok) { try { (await import('../../idrac/invCache.js')).markInventoryStale(String(route.entry.id)); } catch { /* 표시 실패가 결과를 막지 않는다 */ } }
    return finish('local', rl);
  };
  api.post('/tools/bm-folders/power', toolsPerm, textFields('key', 'action', 'reason', 'confirm', 'otp'), async (req, res, next) => {
    // 게이트(권한 · 범위 · 스위치 · 입력 · 보낼 길)를 OTP 보다 먼저 — 범위 밖 계정 · 보낼 수 없는 요청이 OTP 를 소모하지 않게(조회 밖 404 → 쓰기 밖 403 → 꺼짐 403 → OTP)
    try {
      const x = await powerGate(req, res, 'power'); if (!x) return;
      const b = req.body || {};
      const action = String(b.action || '');
      if (!Object.hasOwn(POWER_ACTIONS, action)) return res.status(400).json({ ok: false, reason: '모르는 전원 동작입니다.' });
      if (POWER_ACTIONS[action].force && !x.st.allowForce) return res.status(403).json({ ok: false, code: 'force-off', reason: '강제 재시작 · 강제 끄기는 허용되지 않았습니다(원격 전원 설정에서 따로 엽니다).' });
      const reason = String(b.reason || '').trim().slice(0, 200);
      if (reason.length < 4) return res.status(400).json({ ok: false, reason: '사유를 4자 이상 적으십시오(감사 로그에 남습니다).' });
      if (String(b.confirm || '').trim() !== String(x.m.name || '').trim() || !String(x.m.name || '').trim()) return res.status(400).json({ ok: false, code: 'confirm', reason: '확인을 위해 서버 이름을 그대로 입력하십시오.' });
      const D = await trendDeps();
      const route = await powerRoute(res, D, x, 'power'); if (!route) return;
      req._power = { x, action, reason, route, D };
      return next();
    } catch (e) { if (!res.headersSent) res.status(500).json({ ok: false, reason: String(e?.message || e).slice(0, 300) }); return undefined; }
  }, ownOtpGate('물리서버 원격 전원 조작'), async (req, res) => {
    try { const { x, action, reason, route, D } = req._power; return await powerRun(req, res, x, 'power', action, reason, route, D); } catch (e) { if (!res.headersSent) res.status(500).json({ ok: false, reason: String(e?.message || e).slice(0, 300) }); return undefined; }
  });
  api.post('/tools/bm-folders/led', toolsPerm, textFields('key', 'state'), async (req, res) => {
    try {
      const x = await powerGate(req, res, 'led'); if (!x) return;
      const state = String(req.body?.state || '');
      if (!LED_WANTS.includes(state)) return res.status(400).json({ ok: false, reason: 'LED 상태는 on · blink · off 가운데 하나입니다.' });
      const D = await trendDeps();
      const route = await powerRoute(res, D, x, 'led'); if (!route) return;
      return await powerRun(req, res, x, 'led', state, '', route, D);
    } catch (e) { if (!res.headersSent) res.status(500).json({ ok: false, reason: String(e?.message || e).slice(0, 300) }); return undefined; }
  });
  // 화면용 — 켜기 스위치 · 강제 허용 · 이 계정이 쓸 수 있는가(서버 집행과 같은 판정의 앞부분 — 범위는 서버마다 라우트가 다시 본다)
  api.get('/tools/bm-folders/power-state', toolsPerm, (req, res) => {
    const st = remotePower.get();
    res.set('Cache-Control', 'no-store');
    res.json({ ok: true, enabled: st.enabled, allowForce: st.allowForce, canUse: writerOk(req.user), canPower: fleetAdmin(req.user, store.get()), otpRequired: !!config.auth.enabled, ...(remotePower.loadError() ? { unreadable: true } : {}), actions: Object.fromEntries(Object.entries(POWER_ACTIONS).map(([k, v]) => [k, { label: v.label, force: v.force }])) });
  });

  // 접수 자료 묶음(JSON 내려받기) — 서버 · 보증 · 열린 부품 장애 · 뒤처진 펌웨어 · 최근 위험 · 주의 기록(인벤토리 주기에 읽은 것) · 하드웨어 요약.
  //   서비스 태그 · 계약 번호는 그것을 볼 수 있는 판본에만(태그: 범위 판본이 아님 · 계약: 전체 범위 관리자).
  //   묶음은 제조사에 붙여 보내는 파일이다 — 기록 글자는 **판본과 관계없이 늘 가린다**(IPv4 · IPv6 · MAC · 호스트 이름 · ‘for 계정 from’ 꼴 계정 · 태그 —
  //   maskHwLogText 의 알려진 꼴. 인벤토리 기록은 SEL 이 비면 Lifecycle 로그에서 오고 로그인 실패 문구에 계정 · 주소가 든다: v3.50 반증 A3).
  //   부품 장애는 그 서버의 수집 주체 · 태그로 SQL 에서 고른다(다른 법인 엣지의 같은 태그 기록을 싣지 않는다 · 전량을 JS 로 읽지 않는다 — 반증 A14).
  api.get('/tools/bm-folders/case-bundle', toolsPerm, async (req, res) => {
    try {
      const x = await caseMember(req, res); if (!x) return;
      const { m, hide, members, allowed, b } = x;
      if (m.kind !== 'bm') return res.status(400).json({ ok: false, reason: 'ESXi 호스트 행은 물리서버 화면에서 접수 자료를 만들지 않습니다.' });
      const admin = isAdminDetailUser(req.user);
      let hxOf = null; try { hxOf = await hwLookupFactory(); } catch { hxOf = null; }
      const hx = (hxOf && hxOf(m)) || { inv: null, hw: null };
      const ci = checkInputs();
      const peersOf = members.filter((y) => y.corp === m.corp && (!allowed || allowed.has(y.corp)));
      const c = bmCheckFor({ members: peersOf, placeOf: b.placeOf, hxOf, assets: ci.assets, adminBase: ci.adminBase, today: todayStamp(), advisories: ci.advisories }).ofMember(m);
      // 못 읽은 것은 null(빈 목록 [] = 읽었고 없음) — ‘없음’ 으로 읽히지 않게 unread 에 이유를 함께 싣는다(반증 B6)
      const unread = [];
      let faults = null;
      try {
        const pf = await import('../../partfault/db.js');
        if (!pf.partFaultDbExists()) unread.push('faults: 부품 장애 기록이 없습니다(이 포탈에서 부품 장애 수집을 쓰지 않음)');
        else {
          const src = hwLogSourceOf(m);
          const rows = await pf.openFaultsOfDevice({ scope: 'idrac', agent: src?.via === 'edge' ? src.agent : '', key: t(m.serviceTag), id: src?.via === 'local' ? src.id : '', limit: 20 });
          faults = rows.map((f) => ({ part: t(f.label) || t(f.partId), kind: t(f.kind), state: t(f.state), since: f.firstSeenAt ?? null, detail: maskHwLogText(t(f.detail), { tag: m.serviceTag }) }));
        }
      } catch { faults = null; unread.push('faults: 부품 장애 기록을 읽지 못했습니다'); }
      const evOk = hx.inv?.collections?.events === 'ok' && Array.isArray(hx.inv?.events);
      if (!evOk) unread.push(hx.inv ? 'recentEvents: 인벤토리 주기에 이벤트 로그를 읽지 못했습니다' : 'recentEvents: 이 서버의 인벤토리가 이 포탈에 없습니다(엣지 · 수집 서버 서버는 요약만 받습니다)');
      const events = evOk ? hx.inv.events.slice(0, 3).map((e) => ({ sev: t(e.severity), at: t(e.created), msg: maskHwLogText(t(e.message), { tag: m.serviceTag }) })) : null;
      if (!c.fw || !['ok', 'behind', 'split'].includes(c.fw.state)) unread.push(`firmwareBehind: 펌웨어를 기준과 견주지 못했습니다(${c.fw?.state === 'none' ? '기준 없음' : c.fw?.state === 'unsent' ? '엣지에서 받지 못함' : '못 읽음'})`);
      if (!hx.hw) unread.push('hardware: 하드웨어 요약이 없습니다');
      const w = c.warranty || null;
      const out = {
        kind: 'bm-support-bundle', v: 1, at: new Date().toISOString(),
        server: { name: nameOf(m, admin, hide), model: m.model || '', ...(hide ? {} : { serviceTag: m.serviceTag || '' }), corp: m.corp || '' },
        warranty: w ? { state: w.state, end: w.end || '', type: w.type || '', ...(admin && !hide && w.contract ? { contract: w.contract } : {}) } : null,
        faults,
        // 펌웨어: 기준과 견준 서버만 목록([] = 견줬고 뒤처진 것 없음) · 못 읽음 · 기준 없음은 null. differ 는 ‘순서 모름’ 으로 표시
        firmwareBehind: c.fw && ['ok', 'behind', 'split'].includes(c.fw.state) && Array.isArray(c.fw.rows)
          ? c.fw.rows.filter((r) => r.state === 'behind' || r.state === 'differ').slice(0, 20).map((r) => ({ type: r.type, label: r.label, installed: r.installed, baseline: r.baseline, ...(r.state === 'differ' ? { order: 'unknown' } : {}) })) : null,
        // 권고: 대조 상태를 함께(no-table · no-fw · unmatched · unknown · clear · hit) — 걸린 것만 목록
        advisoryCheck: c.adv ? c.adv.state : null,
        advisories: c.adv && c.adv.state === 'hit' ? c.adv.hits.slice(0, 10).map((h) => ({ id: h.id, sev: h.sev, label: h.label, installed: h.installed, fixed: h.fixed })) : c.adv && ['clear', 'unmatched'].includes(c.adv.state) ? [] : null,
        recentEvents: events,
        hardware: hx.hw ? { cpu: hx.hw.cpu || null, mem: hx.hw.mem || null, disk: hx.hw.disk || null, at: hx.hw.at ?? null } : null,
        unread,
        note: '포탈은 제조사에 직접 접수하지 않습니다 — 이 자료를 제조사 지원 창구에 붙여 접수하고, 받은 케이스 번호를 포탈에 적으십시오.',
      };
      logAudit({ user: req.user?.username, action: '물리서버 접수 자료 묶음 내려받기', target: `${m.name || ''}`.slice(0, 120), ip: req.ip });
      res.set('Cache-Control', 'no-store');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="bm-support-${fileStampOf()}.json"`);
      return res.send(JSON.stringify(out, null, 2));
    } catch (e) { if (!res.headersSent) res.status(500).json({ ok: false, reason: String(e?.message || e).slice(0, 300) }); }
  });

  // v3.50 하드웨어 이벤트 로그(시안 ⑤) — 드로어에서 ‘읽기’ 를 누를 때 1건. 그 서버를 수집하는 노드가 SEL 을 읽는다:
  //   이 노드 등록부 서버 → 이 노드가 · 엣지가 올린 서버(edge:<엣지>:<열쇠>) → 그 엣지가 · 수집 서버(pull) 서버(remote:<수집 서버>:<id>) → 그 수집 서버가.
  //   같은 서버는 60초에 한 번만(진행 중이면 함께 기다린다 — trendOnce). /hw 와 같은 노출 규칙(범위 밖 · 없는 키 404).
  //   내용 글자의 IPv4 주소 · 서비스 태그는 전체 범위 관리자 판본에만 그대로(장비 주소를 싣지 않는 규칙 — maskHwLogText). 엣지 실패 사유도 그 판본만.
  api.get('/tools/bm-folders/hwlog', toolsPerm, async (req, res) => {
    try {
      const snap = store.get();
      const { members, allowed } = await stateFor(req, snap);
      const hide = !!allowed;
      const admin = isAdminDetailUser(req.user);
      const visible = members.filter((m) => (m.corp ? (!allowed || allowed.has(m.corp)) : (!hide && m.kind === 'bm')));
      const k = keyResolverFor(keyMask(admin, hide), visible.map((m) => m.key))(typeof req.query.key === 'string' ? req.query.key.slice(0, 200) : '');
      const m = k ? visible.find((x) => x.key === k) : null;
      if (!m) return res.status(404).json({ ok: false, error: 'not_found', reason: '서버를 찾지 못했습니다.' });
      res.set('Cache-Control', 'no-store');
      if (m.kind !== 'bm') return res.json({ ok: true, why: 'esxi' });
      const D = await trendDeps();
      const full = admin && !hide;
      const finish = async (via, r) => {
        // 엣지가 가른 사유(겹침 · 등록부 못 읽음)는 그대로 — ‘잠시 뒤 다시’ 로 뭉개지 않는다(디버깅 2회차 엣지 #6)
        const WHY_OF = { 'old-version': 'old-version', 'not-found': 'not-found', 'edge-ambiguous': 'edge-ambiguous', 'edge-registry': 'edge-registry', busy: 'busy', 'edge-busy': 'busy' };
        // 서버 사유는 뭉뚱그린 ‘edge-fail’ 에만 싣는다 — 따로 문구가 있는 why 에 덧붙이면 같은 문장이 두 번 보였다(디버깅 3회차 화면 N4)
        const why = WHY_OF[r?.kind] || 'edge-fail';
        //   구버전 사유(판 번호 등)는 문구와 겹치지 않아 그대로 싣는다
        if (!r || r.ok !== true) return res.json({ ok: true, via, why, ...(full && (why === 'edge-fail' || why === 'old-version') && r?.reason ? { reason: String(r.reason).slice(0, 200) } : {}) });
        const rows = (Array.isArray(r.rows) ? r.rows : []).map((x) => (full ? x : { ...x, msg: maskHwLogText(x.msg, { tag: m.serviceTag }) }));
        // v3.51 부품 수명(⑧): 메모리 교정 오류 경고 — 가리기 전 원문에서 슬롯별로 센다(슬롯 이름은 주소 · 계정이 아니다). DIMM 목록은 이 노드 인벤토리가 있을 때만(0 인 슬롯도 줄로)
        let dimms = [];
        if (via === 'local' || via === 'demo') { try { const hx = (await hwLookupFactory())(m); dimms = Array.isArray(hx?.inv?.memoryDimms) ? hx.inv.memoryDimms.map((d) => d?.locator) : []; } catch { dimms = []; } }
        const memCe = memCeOf(r, { now: Date.now(), dimms });
        return res.json({ ok: true, via, at: r.at ?? null, status: r.status, read: r.read ?? rows.length, total: r.total ?? null, stopped: r.stopped || '', gap: r.gap || 0, counts: r.counts, rows, ...(memCe ? { memCe } : {}), ...(r.demo ? { demo: true } : {}) });
      };
      // 데모(mock) — 장비 없이 합성 기록(화면이 ‘데모’ 를 밝힌다)
      const demo = typeof D.hwLogDemo === 'function' ? await D.hwLogDemo(m.key).catch(() => null) : null;
      if (demo) return await finish('demo', demo);
      const src = hwLogSourceOf(m);
      if (!src) return res.json({ ok: true, why: 'no-source' });
      if (src.via !== 'local') {
        const qk = src.q.k ? `k|${src.q.k}` : `id|${src.q.id}`;
        const r = await trendOnce(`hwlog|${src.agent}|${qk}`, () => D.hwLogEdge(src.agent, src.q).then((x) => (x?.ok ? { ok: true, ...x.body } : x)));
        return await finish(src.via, r);
      }
      const sid = src.id;
      let regErr = false;
      const entry = sid ? await D.hwLogEntry(sid).catch((e) => { regErr = e?.code === 'registry-unreadable'; return null; }) : null;
      if (regErr) return res.json({ ok: true, why: 'registry-unreadable' });
      if (!entry) return res.json({ ok: true, why: 'no-source' });   // 이 노드 iDRAC 등록부 밖(OME · 꺼진 등록 등) — 읽을 길이 없다
      const r = await trendOnce(`hwlog||id|${sid}`, () => D.hwLogLocal(entry));
      return await finish('local', r);
    } catch (e) { if (!res.headersSent) res.status(500).json({ ok: false, reason: String(e?.message || e).slice(0, 300) }); }
  });

  // v3.45 물리서버 점검 상세 — 드로어가 열릴 때 1건(목록에는 상태 요약만). 보증 · 계약(자산 원장) · 펌웨어 기준선 대조 · BIOS 설정 편차.
  //   범위 밖 · 없는 키는 404(존재 은닉 — /hw 와 같은 노출 규칙). 판정은 이 계정에 보이는 구성원만으로(묶음이 법인을 넘지 않는다).
  //   계약 번호 · 비고는 **전체 범위 관리자 판본만**(원장은 전 법인 자산을 서비스 태그 하나로 찾는다 — 엣지가 남의 태그를 자기 서버로 올리면 범위 관리자에게
  //   다른 법인 자산의 계약 번호 · 비고가 보였다: 반증 A4. 날짜 · 종류는 판본 구분 없이). 서비스 태그 · 주소는 싣지 않는다.
  //   엣지 포탈에서는 답하지 않는다(원장 · 기준 · 폴더 저장소는 중앙에 있다 — 엣지의 빈 로컬 저장소로 ‘원장에 없음’ · ‘미분류’ 라 하지 않는다: 반증 A11).
  api.get('/tools/bm-folders/check', toolsPerm, async (req, res) => {
    try {
      if (isEdgeNode()) return res.status(404).json({ ok: false, error: 'central-only', reason: '물리서버 점검(보증 · 펌웨어 기준선 · BIOS 편차)은 중앙 포탈에서 봅니다.' });
      // 폴더 저장소를 못 읽었으면 목록과 같이 503 — 못 읽은 배치를 ‘미분류’ 로 판정하지 않는다(반증 A10)
      if (storeLoadError()) return res.status(503).json({ ok: false, error: 'registryUnreadable', reason: '물리서버 폴더 저장소를 읽지 못해 점검을 판정하지 않았습니다.' });
      const snap = store.get();
      const { members, allowed, b } = await stateFor(req, snap);
      const hide = !!allowed;
      const admin = isAdminDetailUser(req.user);
      const visible = members.filter((m) => (m.corp ? (!allowed || allowed.has(m.corp)) : (!hide && m.kind === 'bm')));
      const k = keyResolverFor(keyMask(admin, hide), visible.map((m) => m.key))(typeof req.query.key === 'string' ? req.query.key.slice(0, 200) : '');
      const m = k ? visible.find((x) => x.key === k) : null;
      if (!m) return res.status(404).json({ ok: false, error: 'not_found', reason: '서버를 찾지 못했습니다.' });
      res.set('Cache-Control', 'no-store');
      let hxOf = null;
      try { hxOf = await hwLookupFactory(); } catch { hxOf = null; }
      const ci = checkInputs();
      // 한 대의 판정에는 **그 법인의 서버만** 넣는다 — 묶음이 법인을 넘지 않아 결과가 같고, 드로어를 열 때마다 함대 전체를 다시 판정하지 않는다
      //   (반증 A6 실측: 658대 전체를 넣으면 한 번에 83ms 동기 — /hw 는 2ms). 법인이 없는 서버는 묶음이 없으므로 자기만.
      const peersOf = m.corp ? visible.filter((x) => x.corp === m.corp) : [m];
      const c = bmCheckFor({ members: peersOf, placeOf: b.placeOf, hxOf, assets: ci.assets, adminBase: ci.adminBase, today: todayStamp(), advisories: ci.advisories }).ofMember(m);
      const w = c.warranty ? (admin && !hide ? c.warranty : { ...c.warranty, contract: '', note: '' }) : null;
      const place = b.placeOf.get(m.key);
      return res.json({
        ok: true, kind: m.kind, soonDays: WARRANTY_SOON_DAYS,
        warranty: w, ...(ci.assetsErr ? { assetsUnreadable: true } : {}),
        // invAt = 판정에 쓴 인벤토리를 읽은 시각(없으면 null) — 화면이 ‘언제 값인가’ 를 보인다(반증 A7)
        ...(m.kind === 'bm' ? { adv: c.adv || null, ...(ci.advErr ? { advUnreadable: true } : {}) } : {}),
        ...(m.kind === 'bm' ? { fw: c.fw || null, bios: c.bios || null, invAt: c.invAt ?? null, model: m.model || '', path: place?.src ? place.path : '',
          ...(ci.baseErr ? { baselineUnreadable: true } : {}), ...(!hxOf ? { noHw: true } : {}),
          // 기준 지정(전 법인 공통)은 조회 ∧ 쓰기 무제한 관리자만 — 단추를 그릴지의 표지(집행은 관리 라우트)
          canBaseline: fleetAdmin(req.user, snap) && !!m.model && !ci.baseErr } : {}),
      });
    } catch (e) { if (!res.headersSent) res.status(500).json({ ok: false, reason: String(e?.message || e).slice(0, 300) }); }
  });

  // v3.48 같은 묶음 대비(시안 ⑨) — 드로어가 열릴 때 1건. 묶음 = 같은 법인 · 같은 폴더 · 같은 모델(BIOS 편차와 같은 묶음 — 폴더에 넣은 서버만).
  //   CPU · 메모리 · 전력 = 지난 24시간 평균 / 흡기 온도 = 지금 값. 값은 그 서버를 수집하는 노드가 낸다: 이 노드 서버는 로컬, 엣지 위임 서버는 **엣지마다 요청 1개**
  //   (같은 (엣지, 키 묶음)은 60초 동안 한 번 — trendOnce). 판정은 bmcheck/peer.js 하나. 응답에는 다른 서버의 이름 · 키를 싣지 않는다(값 점만 — 묶음은 같은 법인이다).
  //   범위 밖 · 없는 키 404(/hw 와 같은 노출 규칙) · 엣지 실패 사유(주소가 들어갈 수 있다)는 전체 범위 관리자 판본만.
  api.get('/tools/bm-folders/peer', toolsPerm, async (req, res) => {
    try {
      if (isEdgeNode()) return res.status(404).json({ ok: false, error: 'central-only', reason: '같은 묶음 대비는 중앙 포탈에서 봅니다.' });
      if (storeLoadError()) return res.status(503).json({ ok: false, error: 'registryUnreadable', reason: '물리서버 폴더 저장소를 읽지 못해 묶음을 정하지 못했습니다.' });
      const snap = store.get();
      const { members, allowed, b } = await stateFor(req, snap);
      const hide = !!allowed;
      const admin = isAdminDetailUser(req.user);
      const visible = members.filter((m) => (m.corp ? (!allowed || allowed.has(m.corp)) : (!hide && m.kind === 'bm')));
      const k = keyResolverFor(keyMask(admin, hide), visible.map((m) => m.key))(typeof req.query.key === 'string' ? req.query.key.slice(0, 200) : '');
      const me = k ? visible.find((x) => x.key === k) : null;
      if (!me) return res.status(404).json({ ok: false, error: 'not_found', reason: '서버를 찾지 못했습니다.' });
      res.set('Cache-Control', 'no-store');
      const hours = 24;
      const base = { ok: true, hours, min: PEER_MIN, minSamples: PEER_AVG_MIN_SAMPLES, minCoverage: PEER_AVG_MIN_COVERAGE };
      if (me.kind !== 'bm') return res.json({ ...base, why: 'esxi' });
      const place = b.placeOf.get(me.key);
      if (!place?.src || !me.corp) return res.json({ ...base, why: 'unplaced' });
      if (!t(me.model)) return res.json({ ...base, why: 'no-model' });
      const model = lc(me.model);
      const all = visible.filter((x) => x.kind === 'bm' && x.corp === me.corp && lc(x.model) === model && (() => { const p = b.placeOf.get(x.key); return !!p?.src && p.path === place.path; })());
      const group = { path: place.path, model: me.model, size: all.length };
      if (all.length < PEER_MIN) return res.json({ ...base, why: 'few', group });
      // 상한 — 이 서버는 반드시 넣는다(넘친 수를 밝힌다). 나머지는 **원문 키 순서**로 고른다 — 보이는 순서(판본마다 다르다)로 고르면
      //   같은 서버가 관리자에게는 ‘묶음 안’ · 운영자에게는 ‘묶음 밖’ 이었다(반증 A1).
      const others = all.filter((x) => x.key !== me.key).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
      const used = [me, ...others.slice(0, PEER_GROUP_MAX - 1)];
      if (all.length > used.length) group.truncated = all.length - used.length;
      const to = Date.now(); const from = to - hours * 3_600_000;
      const D = await trendDeps();
      // 대상 해석은 추이와 같은 함수 하나(resolvePerfTarget — (법인, 키) 쌍). 대상 목록 두 조회는 이 요청 동안 한 번만 만든다(서버 수만큼 다시 만들지 않는다).
      const onceOf = (fn) => { let p = null; return () => (p ||= Promise.resolve().then(() => (typeof fn === 'function' ? fn() : null))); };
      const T = { currentTargets: onceOf(D.targets?.currentTargets), listEdgeBmUsage: onceOf(D.targets?.listEdgeBmUsage) };
      const local = []; const byAgent = new Map(); const targetOf = new Map(); let noTarget = 0;
      for (const m of used) {
        if (!m.usageKey) { noTarget += 1; continue; }
        let found = null;
        try { found = await D.resolvePerfTarget(req, T, { allowed, isAdmin: admin, key: m.usageKey, vcenterId: m.corp }); } catch { found = null; }
        // 사용률 수집 대상이 아니다(그 법인 수집 꺼짐 등) — CPU · 메모리는 없다. 전력 · 흡기 온도는 그 서버를 수집하는 노드가 iDRAC 값으로 답한다(사용률 수집과 무관):
        //   엣지가 올린 서버(remoteAgent — 인증된 엣지 이름)는 그 엣지에, 그 밖은 이 노드에 같은 키로 묻는다(그 노드의 목록에 없으면 값 없음으로 돌아온다).
        if (!found || D.perfTargetFail(found)) {
          noTarget += 1;
          const ag = t(m.remoteAgent) || (t(m.collectorId) && typeof D.collectorName === 'function' ? await D.collectorName(t(m.collectorId)).catch(() => '') : '');
          found = ag ? { via: 'edge', agent: ag, realKey: m.usageKey } : { via: 'local', agent: '', realKey: m.usageKey };
        }
        targetOf.set(m.key, found);
        if (found.via === 'local') local.push(found.realKey);
        else { const a = byAgent.get(found.agent) || []; a.push(found.realKey); byAgent.set(found.agent, a); }
      }
      const got = new Map();   // `${agent}\u0000${realKey}` → 값 줄
      const put = (agent, rows) => { for (const r of Array.isArray(rows) ? rows : []) if (r && typeof r.key === 'string') got.set(`${agent}\u0000${r.key}`, r); };
      const fails = [];
      const jobs = [];
      let unknown = 0;   // 수집 노드가 자기 목록에 없다고 답한 서버 수(값 없음의 이유 — 반증 A8)
      // 이 노드 계산에는 이 요청에서 만든 대상 목록을 넘긴다(대상 목록을 두 번 만들지 않는다 — 반증 A7)
      if (local.length) jobs.push((async () => { const r = await D.localPeer({ keys: local, from, to, deps: { targets: T.currentTargets } }).catch((e) => ({ ok: false, reason: String(e?.message || e).slice(0, 160) })); if (r?.ok) { put('', r.rows); unknown += numOrNull(r.unknown) || 0; } else fails.push({ agent: '', kind: 'local', reason: r?.reason || '' }); })());
      for (const [agent, keys] of byAgent) {
        jobs.push((async () => {
          // 합치는 열쇠 = (엣지, 구간, 키 묶음) — 키 묶음은 JSON 으로(글자 join 은 구분자가 든 키에서 다른 묶음과 겹친다)
          const sig = JSON.stringify([...keys].sort());
          const r = await trendOnce(`peer|${agent}|${hours}|${sig}`, () => D.edgePeer(agent, { keys, from, to }));
          if (r?.ok) { put(agent, r.body?.rows); unknown += numOrNull(r.body?.unknown) || 0; } else fails.push({ agent, kind: r?.kind === 'old-version' ? 'old-version' : 'edge-fail', reason: r?.reason || '' });
        })());
      }
      await Promise.all(jobs);
      // 24시간 평균은 표본 수 · 구간 비율이 모두 될 때만 값으로 본다(avgValueOf — 최근 1시간의 점들을 하루 평균이라 하지 않는다).
      //   전력도 수집 노드의 24시간 평균이다 — 목록 행의 ‘지금 전력’ 으로 대신 채우지 않는다(기준이 다른 값을 한 지표에 섞지 않는다).
      let self = null;
      const cut = (s) => (s && typeof s === 'object' ? { n: numOrNull(s.n), cov: numOrNull(s.cov) } : null);
      const rows = used.map((x) => {
        const f = targetOf.get(x.key);
        const v = f ? got.get(`${f.via === 'local' ? '' : f.agent}\u0000${f.realKey}`) : null;
        if (x.key === me.key && v) self = { cpu: cut(v.cpu), mem: cut(v.mem), power: cut(v.power) };
        return { id: x.key, cpu: avgValueOf(v?.cpu), mem: avgValueOf(v?.mem), power: avgValueOf(v?.power), inlet: numOrNull(v?.inletC) };
      });
      const j = judgePeerGroup(rows, me.key);
      const oldEdge = fails.filter((f) => f.kind === 'old-version').length; const edgeFail = fails.filter((f) => f.kind === 'edge-fail').length; const localFail = fails.filter((f) => f.kind === 'local').length;
      return res.json({
        ...base, group: { ...group, used: used.length }, metrics: j.metrics, out: j.out, judged: j.judged, ...(self ? { self } : {}),
        notes: { ...(noTarget ? { noTarget } : {}), ...(unknown ? { unknown } : {}), ...(oldEdge ? { oldEdge } : {}), ...(edgeFail ? { edgeFail } : {}), ...(localFail ? { localFail } : {}) },
        ...(admin && !hide && fails.length ? { reasons: fails.map((f) => String(f.reason || '').slice(0, 200)).filter(Boolean).slice(0, 5) } : {}),
      });
    } catch (e) { if (!res.headersSent) res.status(500).json({ ok: false, reason: String(e?.message || e).slice(0, 300) }); }
  });

  api.get('/tools/bm-folders/trend', toolsPerm, async (req, res) => {
    try {
      const snap = store.get();
      const { members, allowed } = await stateFor(req, snap);
      const hide = !!allowed;
      const admin = isAdminDetailUser(req.user);
      const inScope = members.filter((m) => m.corp && (!allowed || allowed.has(m.corp)));
      const k = keyResolverFor(keyMask(admin, hide), inScope.map((m) => m.key))(typeof req.query.key === 'string' ? req.query.key.slice(0, 200) : '');
      const m = k ? inScope.find((x) => x.key === k) : null;
      if (!m) return res.status(404).json({ ok: false, error: 'not_found', reason: '서버를 찾지 못했습니다.' });
      if (m.kind !== 'bm' || !m.usageKey) return res.json({ ok: true, rows: [], why: m.kind !== 'bm' ? 'esxi' : 'no-key' });
      const hours = Math.min(168, Math.max(1, Math.floor(Number(req.query.hours) || 24)));
      const to = Date.now(); const from = to - hours * 3_600_000;
      const D = await trendDeps();
      // 쌍(법인, 키) — 법인은 요청이 아니라 범위로 거른 구성원의 법인(서버가 정한 값)
      const found = await D.resolvePerfTarget(req, D.targets, { allowed, isAdmin: admin, key: m.usageKey, vcenterId: m.corp });
      if (!found || D.perfTargetFail(found)) return res.json({ ok: true, rows: [], why: 'no-target' });   // 베어메탈 사용률 수집 대상이 아님(또는 아직)
      let body = null;
      if (found.via === 'local') {
        const r = await D.localSeries({ key: found.realKey, q: { metrics: TREND_METRICS.join(','), from, to } }).catch((e) => ({ ok: false, reason: String(e?.message || e).slice(0, 160) }));
        if (!r?.ok) return res.json({ ok: true, rows: [], why: 'none', ...(admin && !hide ? { reason: String(r?.reason || '').slice(0, 200) } : {}) });
        body = r;
      } else {
        // 같은 (엣지, 서버, 구간)은 60초 동안 한 번만 WAN 으로 — 진행 중이면 함께 기다린다(2차 반증: 칸을 빠르게 누르면 요청이 전부 나갔다)
        const r = await trendOnce(`${found.agent}|${found.realKey}|${hours}`, () => D.edgeSeries(found.agent, { key: found.realKey, metrics: TREND_METRICS, from, to }));
        // 실패 사유(fetch 오류 원문 — 엣지 URL · IP 가 들어갈 수 있다)는 전체 범위 관리자 판본에만
        if (!r?.ok) return res.json({ ok: true, rows: [], why: r?.kind === 'old-version' ? 'old-version' : 'edge-fail', ...(admin && !hide ? { reason: String(r?.reason || '').slice(0, 200) } : {}) });
        body = r.body;
      }
      const rows = downsample(sparkRows(body), 240);
      res.json({ ok: true, hours, via: found.via, rows, why: rows.some((x) => x.cpu != null || x.mem != null) ? '' : 'none' });
    } catch (e) { if (!res.headersSent) res.status(500).json({ ok: false, reason: String(e?.message || e).slice(0, 300) }); }
  });

  // ── CSV(범위 안 서버 + 폴더) ──
  api.get('/tools/bm-folders.csv', toolsPerm, csvPerm, async (req, res) => {
    try {
      if (storeLoadError()) return res.status(503).json({ ok: false, error: 'registryUnreadable', reason: '물리서버 폴더 저장소를 읽지 못해 내보내지 않았습니다(빈 폴더 기준 파일을 만들지 않습니다).' });
      const snap = store.get();
      const { g, members, allowed, b } = await stateFor(req, snap);
      const admin = isAdminDetailUser(req.user);
      const hide = !!allowed;
      const SRC = { central: '중앙', edge: '엣지', collector: '수집 서버' };
      const PLACE = { manual: '손 등록', rule: '자동 규칙' };
      const head = ['법인', '폴더', '이름', '종류', ...(hide ? [] : ['서비스 태그']), '모델', '받는 길', '등록 방식', '전원', 'CPU%', '메모리%', '전력(W)', '부품 장애'];
      const lines = [CSV_BOM + csvLine(head)];
      for (const m of members) {
        if (!m.corp ? hide || m.kind !== 'bm' : (allowed && !allowed.has(m.corp))) continue;
        const p = b.placeOf.get(m.key) || {};
        if (m.kind !== 'bm' && !p.src) continue;
        lines.push(csvLine([g.corpNames?.get(m.corp) || m.corp || '(법인 미지정)', p.src ? p.path.split('\\').join(' › ') : (m.corp ? '(미분류)' : ''), nameOf(m, admin, hide),
          m.kind === 'bm' ? '베어메탈' : 'ESXi 호스트', ...(hide ? [] : [m.serviceTag]), m.model, SRC[srcClassOf(m)], PLACE[p.src] || '',
          m.powered === true ? '켜짐' : m.powered === false ? '꺼짐' : '모름', m.usage?.cpuPct ?? '', m.usage?.memPct ?? '', m.watts ?? '', m.faults == null ? '' : m.faults]));
      }
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="bm-folders-${todayStamp()}.csv"`);
      res.send(lines.join('\r\n'));
    } catch (e) { if (!res.headersSent) res.status(500).json({ ok: false, reason: String(e?.message || e).slice(0, 300) }); }
  });

  // ── 쓰기 연산 하나로 ──
  api.post('/tools/bm-folders/op', writeRole, toolsPerm, async (req, res) => {
    // v2.996(묶음 D 결정 1-(가)): 엣지 포탈은 읽기 전용 — 저장소는 중앙 하나(엣지에서 바꾸면 중앙 판정과 갈라진다)
    if (isEdgeNode()) return res.status(409).json({ ok: false, error: 'edge-readonly', reason: '엣지 포탈에서는 폴더를 바꾸지 않습니다 — 중앙 포탈의 물리서버 폴더에서 편집하면 10분 안에 이 엣지로 옵니다.' });
    try {
      const snap = store.get();
      const user = req.user;
      if (isDemoGuest(user)) return res.status(403).json({ ok: false, error: 'forbidden', reason: '데모 계정은 바꿀 수 없습니다.' });
      const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
      const op = t(body.op);
      // 반증 N8(8차 보강): 법인 id 가 객체의 상속 속성 이름(__proto__ · constructor · toString …)이면 `if (!d.corps[corp])` 꼴이 상속 값을 봐 500 이었다 — 400
      if ([body.corp, body.to].some((v) => typeof v === 'string' && t(v) in Object.prototype)) return res.status(400).json({ ok: false, reason: '쓸 수 없는 법인 id 입니다.' });
      const who = user?.username || 'unknown';
      const audit = (target, detail) => logAudit({ user: who, action: `bm-folders.${op}`, target: String(target || '').slice(0, 200), detail: String(detail || '').slice(0, 900) });
      const done = (result) => {
        if (!flushStore()) return res.status(500).json({ ok: false, reason: '저장에 실패했습니다(디스크 쓰기) — 다시 시도하십시오.' });
        return res.json({ ok: true, rev: storeRev(), result });
      };
      const fail = (r) => res.status(r.status).json({ ok: false, reason: r.error, ...codeOf503(r) });

      if (op === 'store.reset') {
        if (!fleetAdmin(user, snap)) return res.status(403).json({ ok: false, error: 'forbidden', reason: '초기화는 전체 범위 관리자만 할 수 있습니다.' });
        if (!storeLoadError()) return res.status(409).json({ ok: false, reason: '저장소가 정상입니다 — 초기화할 것이 없습니다.' });
        { const le = storeLoadError(); if (le.readError) return res.status(409).json({ ok: false, error: 'readError', ...(le.mixed ? { mixed: true } : {}), reason: storeResetRefusal(le) }); }   // 화면 반증 11c S11c-2 · 11d S11d-4(섞임)
        const r = resetCorrupt(); audit('bm-folders', `손상본 보존: ${r.moved.join(', ') || '(없음)'}${r.notMoved ? ` · 옮기지 못해 초기화하지 않음: ${r.notMoved.join(', ')}` : ''}`);
        if (r.notMoved) return res.status(500).json({ ok: false, error: 'preserveFailed', reason: `손상본(${r.notMoved.join(', ')})을 옮기지 못해 그 파일은 초기화하지 않았습니다 — 파일 권한 · 디스크를 확인한 뒤 다시 하십시오.`, rev: storeRev(), result: r });
        return res.json({ ok: r.ok, rev: storeRev(), result: r });
      }
      // 두 파일을 함께 바꾸는 연산이 있으므로 하나라도 손상이면 전부 막는다(한쪽만 바뀌어 폴더와 등록이 어긋나지 않게)
      if (storeLoadError()) return unreadable(res);

      if (op === 'settings') {
        if (!fleetAdmin(user, snap)) return res.status(403).json({ ok: false, error: 'forbidden', reason: '자동 규칙 켜기 · 끄기는 전체 범위 관리자만 바꿀 수 있습니다(전 법인에 걸린다).' });
        if (typeof body.autoRules !== 'boolean') return res.status(400).json({ ok: false, reason: 'autoRules(참/거짓)를 지정하십시오.' });
        const before = peekMain().settings.autoRules;
        const r = mutateMain((d) => { d.settings = { ...d.settings, autoRules: body.autoRules }; return { result: { autoRules: body.autoRules } }; });
        if (!r.ok) return fail(r);
        audit('settings', `자동 규칙 ${before ? '켜짐' : '꺼짐'} → ${body.autoRules ? '켜짐' : '꺼짐'}`);
        return done(r.result);
      }

      if (op === 'rule.add' || op === 'rule.remove') {
        let rule = null;
        if (op === 'rule.remove') {
          rule = (peekMain().rules || []).find((x) => x.id === t(body.id)) || null;
          if (!rule || (rule.corp !== '*' && !inUserScope(user, snap, rule.corp))) return res.status(404).json({ ok: false, error: 'not_found', reason: '규칙을 찾지 못했습니다.' });
        }
        const corp = op === 'rule.add' ? t(body.corp) : rule.corp;
        if (corp === '*') {
          if (!fleetAdmin(user, snap)) return res.status(403).json({ ok: false, error: 'forbidden', reason: '전 법인 규칙은 전체 범위 관리자만 바꿀 수 있습니다.' });
        } else {
          const deny = corpWriteAccess(user, snap, corp);
          if (deny) return res.status(deny.status).json({ ok: false, error: deny.status === 403 ? 'forbidden' : 'not_found', reason: deny.reason, ...codeOf503(deny) });
        }
        if (op === 'rule.remove') {
          const r = mutateMain((d) => { d.rules = d.rules.filter((x) => x.id !== rule.id); return { result: { id: rule.id } }; });
          if (!r.ok) return fail(r);
          audit(rule.id, JSON.stringify({ corp: rule.corp, value: rule.value, path: rule.path }));
          return done(r.result);
        }
        const v = cleanText(body.value, LIMITS.ruleValue, { label: '규칙 값' });
        if (v.error) return res.status(400).json({ ok: false, reason: v.error });
        const p = cleanFolderPath(body.path);
        if (p.error || !p.value) return res.status(400).json({ ok: false, reason: p.error || '넣을 폴더를 지정하십시오.' });
        const r = mutateMain((d) => {
          if (d.rules.some((x) => x.corp === corp && lc(x.value) === lc(v.value) && x.path === p.value)) return { status: 409, error: '같은 규칙이 이미 있습니다.' };
          const id = newRuleId();
          d.rules.push({ id, corp, value: v.value, path: p.value, by: who, at: Date.now() });
          return { result: { id } };
        });
        if (!r.ok) return fail(r);
        audit(r.result.id, JSON.stringify({ corp, value: v.value, path: p.value }));
        return done({ ...r.result, autoRules: peekMain().settings.autoRules });
      }

      // 이하 등록 · 폴더 연산 — 지금 목록(판정 포함)이 필요하다
      const { members, allowed, b } = await stateFor(req, snap);
      const hide = !!allowed;
      const admin = isAdminDetailUser(user);

      if (op === 'assign' || op === 'unassign' || op === 'ghost.prune') {
        const rawKeys = Array.isArray(body.keys) ? body.keys : [];
        if (op !== 'ghost.prune' && !rawKeys.length) return res.status(400).json({ ok: false, reason: '서버를 고르십시오.' });
        if (rawKeys.length > LIMITS.batch) return res.status(400).json({ ok: false, reason: `한 번에 최대 ${LIMITS.batch}대까지 바꿉니다.` });
        const assign = peekAssign();
        const candidates = [...members.filter((m) => m.corp && (!allowed || allowed.has(m.corp))).map((m) => m.key),
          ...Object.entries(assign).filter(([, a]) => !allowed || allowed.has(a.corp)).map(([k]) => k)];
        const resolve = keyResolverFor(keyMask(admin, hide), candidates);
        const keys = [...new Set(rawKeys.map((k) => resolve(typeof k === 'string' ? k.slice(0, 200) : '')))];

        if (op === 'ghost.prune') {
          // 없어짐(출처를 다 읽었는데 목록에 없음)만 · 쓰기 범위 안만. 보류는 지우지 않는다. 실행은 미리 본 키 ∩ 지금 없어짐(그 사이 끼어든 키를 지우지 않게)
          const ghosts = b.missing.filter((x) => x.state === 'ghost' && inUserWriteScope(user, snap, x.corp)).map((x) => x.key);
          // 미리보기 키도 가린 판본은 보이는 키 순으로 자른다(v2.990 — 등록 저장 순서를 싣지 않는다)
          if (body.dry === true) return res.json({ ok: true, result: { keys: visibleKeyOrder(ghosts, admin, hide).slice(0, 5000).map((k) => pubKey(k, keyMask(admin, hide))), n: ghosts.length, held: b.missing.filter((x) => x.state === 'held').length } });
          const want = new Set(keys.filter(Boolean));
          const del = ghosts.filter((k) => want.has(k));
          if (!del.length) return done({ removed: 0 });
          const r = mutateAssign((d) => { for (const k of del) delete d.assign[k]; return { result: { removed: del.length } }; });
          if (!r.ok) return fail(r);
          audit(`${del.length}건`, del.slice(0, 20).join(', '));
          return done(r.result);
        }

        const skipped = { notFound: 0, noCorp: 0, readOnly: 0, otherCorp: 0, inOther: 0, same: 0, noFolder: 0, notAssigned: 0, otherCorpReg: 0, badKey: 0 };
        if (op === 'unassign') {
          const del = [];
          let servers = 0;
          for (const k of keys) {
            // 지금 서버면 같은 법인 별칭 등록(키 등급이 오르기 전 키 — 반증 3a A1 가드: 다른 서버의 지금 키 · 겹친 별칭 · 다른 법인 것은 아니다)도 그 서버의 등록이다 — 함께 지운다
            const m = k ? b.byKey.get(k) : null;
            const hitA = m ? assignOf(m, assign, b.aliasOk) : (k && assign[k] ? { a: assign[k], k } : null);
            const a = hitA?.a;
            if (!a) { skipped.notAssigned += 1; continue; }
            if (!inUserScope(user, snap, a.corp)) { skipped.notFound += 1; continue; }
            if (!writableOf(user, snap, a.corp)) { skipped.readOnly += 1; continue; }
            servers += 1;
            del.push(hitA.k);
            if (m) for (const x of [m.key, ...aliasRegsOf(m, assign, b.aliasOk)]) if (x !== hitA.k && assign[x] && assign[x].corp === a.corp) del.push(x);
          }
          if (!del.length && skipped.readOnly) return res.status(403).json({ ok: false, error: 'forbidden', reason: '고른 서버의 법인이 전부 조회 전용입니다(쓰기 범위 밖).' });
          if (!del.length) return done({ removed: 0, skipped });
          // removed = 서버 수(지금 키 · 별칭 키 등록을 함께 지워도 한 대 — 반증 3b 사소) · entries = 지운 등록 항목 수
          const r = mutateAssign((d) => { for (const k of del) delete d.assign[k]; return { result: { removed: servers, entries: del.length, skipped } }; });
          if (!r.ok) return fail(r);
          audit(`${servers}대(등록 ${del.length}건)`, del.slice(0, 20).join(', '));
          return done(r.result);
        }

        // assign — 각 서버를 **자기 법인**의 path 폴더로. corp 를 주면 그 법인 서버만(폴더 화면의 옮기기).
        const p = cleanFolderPath(body.path);
        if (p.error || !p.value) return res.status(400).json({ ok: false, reason: p.error || '넣을 폴더를 지정하십시오.' });
        const onlyCorp = t(body.corp);
        if (onlyCorp) {
          const deny = corpWriteAccess(user, snap, onlyCorp);
          if (deny) return res.status(deny.status).json({ ok: false, error: deny.status === 403 ? 'forbidden' : 'not_found', reason: deny.reason, ...codeOf503(deny) });
        }
        const moveExisting = body.moveExisting === true;
        const createMissing = body.createMissing !== false;
        const main = peekMain();
        const known = new Map(b.corps.map((c) => [c.vcenterId, new Set(c.folders.map((f) => f.path))]));
        const plan = [];
        const newFolders = new Map();   // vc → Set(path)
        for (const k of keys) {
          const m = k ? b.byKey.get(k) : null;
          if (!m || (allowed && !allowed.has(m.corp))) { skipped.notFound += 1; continue; }
          if (!m.corp) { skipped.noCorp += 1; continue; }
          if (onlyCorp && m.corp !== onlyCorp) { skipped.otherCorp += 1; continue; }
          if (!writableOf(user, snap, m.corp)) { skipped.readOnly += 1; continue; }
          if (!isMemberKey(k)) { skipped.badKey += 1; continue; }   // 저장할 수 없는 키(반증 3 — 예전에는 added 로 세고 조용히 버렸다)
          const hitA = assignOf(m, assign, b.aliasOk);   // 같은 법인 별칭 등록도 이 서버의 지금 등록이다(v2.989 ③-가 · 반증 3a A1 가드)
          const cur = hitA?.a;
          // 다른 법인에 남은 예전 등록(서버 귀속이 바뀜)은 그 법인에 쓸 수 있을 때만 덮어쓴다(반증 2 — unassign 은 막는데 assign 이 덮어썼다)
          if (cur && cur.corp !== m.corp && !writableOf(user, snap, cur.corp)) { skipped.otherCorpReg += 1; continue; }
          if (cur && cur.corp === m.corp && cur.path === p.value) { skipped.same += 1; continue; }
          if (cur && cur.corp === m.corp && !moveExisting) { skipped.inOther += 1; continue; }
          const isKnown = (x) => known.get(m.corp)?.has(x) || (main.corps[m.corp]?.folders || []).includes(x) || newFolders.get(m.corp)?.has(x);
          if (!isKnown(p.value)) {
            if (!createMissing) { skipped.noFolder += 1; continue; }
            if (!newFolders.has(m.corp)) newFolders.set(m.corp, new Set());
            // 새로 생기는 조상 폴더도 센다(아래 쓰기가 조상을 함께 만든다 — 예전에는 'A\\B' 로 A · A\\B 둘이 생겨도 1개라고 답했다)
            for (const x of [p.value, ...ancestorsOf(p.value)]) if (!isKnown(x)) newFolders.get(m.corp).add(x);
          }
          // 같은 법인 별칭 등록은 전부 지운다(지금 키 등록과 함께 남은 옛 등록 포함 — 반증 3a A2). 다른 서버의 키 · 다른 법인 등록은 건드리지 않는다(A1)
          plan.push({ k, corp: m.corp, name: m.name, addr: !!m.nameIsAddr, drop: aliasRegsOf(m, assign, b.aliasOk).filter((x) => x !== k) });
        }
        if (!plan.length && skipped.readOnly && !onlyCorp) return res.status(403).json({ ok: false, error: 'forbidden', reason: '고른 서버의 법인이 전부 조회 전용입니다(쓰기 범위 밖).' });
        if (!plan.length) return done({ added: 0, skipped, newFolders: 0 });
        // 폴더(명시)를 먼저 — 등록과 같은 경로가 트리에 남도록. 넘치면 등록도 하지 않는다.
        const corpsTouched = [...new Set(plan.map((x) => x.corp))];
        const r1 = mutateMain((d) => {
          for (const vc of corpsTouched) {
            if (!d.corps[vc]) d.corps[vc] = { folders: [] };
            if (!d.corps[vc].folders.includes(p.value)) { d.corps[vc].folders.push(p.value); pushAll(d.corps[vc].folders, ancestorsOf(p.value)); }
          }
          return { result: {} };
        });
        if (!r1.ok) return fail(r1);
        const now = Date.now();
        // 별칭 키로 남은 옛 등록은 새 키로 옮기고 지운다(한 서버에 등록 둘이 남지 않게 — v2.989 ③-가)
        const r2 = mutateAssign((d) => { for (const x of plan) { d.assign[x.k] = { corp: x.corp, path: p.value, name: x.name, ...(x.addr ? { addr: true } : {}), by: who, at: now }; for (const o of x.drop) delete d.assign[o]; } return { result: {} }; });
        if (!r2.ok) return fail(r2);
        const nf = [...newFolders.values()].reduce((s, x) => s + x.size, 0);
        audit(`${p.value} ← ${plan.length}대`, JSON.stringify({ corps: corpsTouched, moveExisting, newFolders: nf, skipped, keys: plan.slice(0, 20).map((x) => x.k) }));
        return done({ added: plan.length, skipped, newFolders: nf, corps: corpsTouched.length });
      }

      // ── 폴더 연산(법인 하나) ──
      if (op === 'folder.add' || op === 'folder.rename' || op === 'folder.move' || op === 'folder.remove' || op === 'folder.copy') {
        const corp = t(op === 'folder.copy' ? body.to : body.corp);
        const deny = corpWriteAccess(user, snap, corp);
        if (deny) return res.status(deny.status).json({ ok: false, error: deny.status === 403 ? 'forbidden' : 'not_found', reason: deny.reason, ...codeOf503(deny) });
        const tree = b.corps.find((c) => c.vcenterId === corp);
        const existing = new Set((tree?.folders || []).map((f) => f.path));

        if (op === 'folder.copy') {
          const from = t(body.from);
          if (!from || from === corp || !inUserScope(user, snap, from)) return res.status(404).json({ ok: false, error: 'not_found', reason: '복사할 법인을 찾지 못했습니다.' });
          const src = (b.corps.find((c) => c.vcenterId === from)?.folders || []).map((f) => f.path);
          const add = src.filter((x) => !existing.has(x));
          if (!add.length) return done({ added: 0 });
          const r = mutateMain((d) => { if (!d.corps[corp]) d.corps[corp] = { folders: [] }; pushAll(d.corps[corp].folders, add); return { result: { added: add.length } }; });
          if (!r.ok) return fail(r);
          audit(`${from} → ${corp}`, `폴더 ${add.length}개 복사`);
          return done(r.result);
        }

        const p = cleanFolderPath(body.path);
        if (p.error || !p.value) return res.status(400).json({ ok: false, reason: p.error || '폴더를 지정하십시오.' });

        if (op === 'folder.add') {
          if (existing.has(p.value)) return res.status(409).json({ ok: false, reason: '같은 폴더가 이미 있습니다.' });
          const r = mutateMain((d) => { if (!d.corps[corp]) d.corps[corp] = { folders: [] }; d.corps[corp].folders.push(p.value); return { result: { path: p.value } }; });
          if (!r.ok) return fail(r);
          audit(`${corp}:${p.value}`, '폴더 만들기');
          return done(r.result);
        }

        if (!existing.has(p.value)) return res.status(404).json({ ok: false, error: 'not_found', reason: '폴더를 찾지 못했습니다(그 사이 바뀌었을 수 있습니다 — 새로고침).' });
        const assign = peekAssign();
        const underKeys = Object.entries(assign).filter(([, a]) => a.corp === corp && underPath(a.path, p.value)).map(([k]) => k);
        const corpRules = (peekMain().rules || []).filter((x) => x.corp === corp && underPath(x.path, p.value));
        const starRules = (peekMain().rules || []).filter((x) => x.corp === '*' && underPath(x.path, p.value)).length;

        if (op === 'folder.rename' || op === 'folder.move') {
          let to;
          if (op === 'folder.rename') {
            const nm = cleanText(body.name, 60, { label: '폴더 이름' });
            if (nm.error) return res.status(400).json({ ok: false, reason: nm.error });
            if (nm.value.includes('\\')) return res.status(400).json({ ok: false, reason: '폴더 이름에 \\ 를 쓸 수 없습니다.' });
            const segs = p.value.split('\\');
            to = [...segs.slice(0, -1), nm.value].join('\\');
          } else {
            // v2.997(폴더 끌어 옮기기): 부모만 바꾼다 — **같은 법인 안**(등록 · 규칙이 법인에 묶여 있다). parent '' = 법인 바로 아래.
            //   하위 폴더 · 등록 · 법인 규칙 · 서비스 인벤토리 규칙은 이름 바꾸기와 같은 길(아래 공통부)로 함께 옮긴다.
            if (typeof body.parent !== 'string') return res.status(400).json({ ok: false, reason: '옮길 곳(폴더 또는 법인 바로 아래)을 지정하십시오.' });
            let parent = '';
            if (body.parent !== '') {
              const pp = cleanFolderPath(body.parent);
              if (pp.error || !pp.value) return res.status(400).json({ ok: false, reason: pp.error || '옮길 곳이 올바르지 않습니다.' });
              parent = pp.value;
              if (!existing.has(parent)) return res.status(404).json({ ok: false, error: 'not_found', reason: '옮길 곳 폴더를 찾지 못했습니다(그 사이 바뀌었을 수 있습니다 — 새로고침).' });
            }
            if (parent && underPath(parent, p.value)) return res.status(409).json({ ok: false, reason: '폴더를 자기 자신이나 자기 하위 폴더 안으로 옮길 수 없습니다.' });
            const tp = cleanFolderPath(parent ? `${parent}\\${p.value.split('\\').pop()}` : p.value.split('\\').pop());
            if (tp.error || !tp.value) return res.status(400).json({ ok: false, reason: tp.error || '옮길 곳이 올바르지 않습니다.' });
            to = tp.value;
          }
          if (to === p.value) return done({ path: to });
          if (existing.has(to)) return res.status(409).json({ ok: false, reason: op === 'folder.move' ? '옮길 곳에 같은 이름의 폴더가 이미 있습니다.' : '같은 이름의 폴더가 이미 있습니다.' });
          const swap = (x) => (underPath(x, p.value) ? to + x.slice(p.value.length) : x);
          // v2.997: 하위 폴더의 새 경로도 검증한다(옮기면 깊이 · 길이 상한을 넘을 수 있다 — 이름 바꾸기도 같은 규칙)
          for (const x of existing) {
            if (!underPath(x, p.value)) continue;
            const c = cleanFolderPath(swap(x));
            if (c.error || c.value !== swap(x)) return res.status(400).json({ ok: false, reason: `하위 폴더 ‘${swap(x).split('\\').join(' › ')}’ 가 상한을 넘습니다 — ${c.error || '경로가 올바르지 않습니다'}` });
          }
          // 서비스 인벤토리의 물리서버 폴더 규칙도 함께 옮긴다 — 아무것도 쓰기 전에 옮길 수 있는지 먼저 본다(2차 반증 2: 바뀐 경로에 다른 규칙이 있으면 옮기던 규칙을 버리고도 '옮겼다' 고 했다)
          const pre = svcRulePlan(corp, p.value, swap);
          if (pre.collide.length) return res.status(409).json({ ok: false, reason: `접어 둔 앞 서비스 인벤토리의 물리서버 폴더 규칙 ‘${pre.collide.slice(0, 3).join(', ')}’ 이(가) 이미 있어 이름을 바꾸면 규칙이 겹칩니다 — 다른 이름을 적어 주십시오.` });
          if (pre.n && !userToolAllowed(user, 'svc-inventory')) return res.status(403).json({ ok: false, error: 'forbidden', reason: `이 폴더를 가리키는 서비스 인벤토리 규칙 ${pre.n}개도 바뀌어야 하는데 서비스 인벤토리 도구 접근이 없습니다 — 관리자에게 요청하십시오.` });
          if (pre.unreadable) return res.status(503).json({ ok: false, error: 'registryUnreadable', reason: '서비스 인벤토리 저장소를 읽지 못해 그 규칙을 함께 옮길 수 없습니다 — 이름을 바꾸면 서비스 소속이 풀릴 수 있어 막았습니다.' });
          const r1 = mutateMain((d) => {
            if (!d.corps[corp]) d.corps[corp] = { folders: [] };
            const set = new Set([...existing].map(swap));
            d.corps[corp].folders = [...set];
            d.rules = d.rules.map((x) => (x.corp === corp && underPath(x.path, p.value) ? { ...x, path: swap(x.path) } : x));
            return { result: {} };
          });
          if (!r1.ok) return fail(r1);
          if (underKeys.length) {
            const r2 = mutateAssign((d) => { for (const k of underKeys) d.assign[k] = { ...d.assign[k], path: swap(d.assign[k].path) }; return { result: {} }; });
            if (!r2.ok) return fail(r2);
          }
          // v2.987: 서비스 인벤토리의 물리서버 폴더 규칙도 새 경로로 옮긴다(이름만 바꿨는데 서비스 소속이 풀리지 않게). 그 저장소를 못 읽으면 밝힌다.
          const svc = svcRuleRename(corp, p.value, swap);
          audit(`${corp}:${p.value}`, `${op === 'folder.move' ? '옮기기 ' : ''}→ ${to} · 등록 ${underKeys.length} · 규칙 ${corpRules.length} · 서비스 인벤토리 규칙 ${svc.n}${svc.error ? `(못 옮김: ${svc.error})` : ''}`);
          return done({ path: to, moved: underKeys.length, rules: corpRules.length, starRules, svcRules: svc.n, ...(svc.error ? { svcRulesNotMoved: svc.error } : {}) });
        }

        // folder.remove — 서버는 지우지 않고 (미분류)로 돌린다. 미리 본 대수와 다르면 지우지 않는다.
        if (body.expect != null && Number(body.expect) !== underKeys.length) {
          return res.status(409).json({ ok: false, reason: `폴더 안 등록이 미리 본 ${Number(body.expect)}대와 지금 ${underKeys.length}대가 다릅니다 — 새로고침 뒤 다시 확인하십시오.`, n: underKeys.length });
        }
        const r1 = mutateMain((d) => {
          if (d.corps[corp]) d.corps[corp].folders = d.corps[corp].folders.filter((x) => !underPath(x, p.value));
          d.rules = d.rules.filter((x) => !(x.corp === corp && underPath(x.path, p.value)));
          return { result: {} };
        });
        if (!r1.ok) return fail(r1);
        if (underKeys.length) {
          const r2 = mutateAssign((d) => { for (const k of underKeys) delete d.assign[k]; return { result: {} }; });
          if (!r2.ok) return fail(r2);
        }
        // 서비스 인벤토리의 물리서버 폴더 규칙은 지우지 않는다(서비스 쪽 설정 — 그쪽 화면에서 지운다). 몇 개가 이 경로를 가리키는지 밝힌다.
        const svcLeft = svcRulesUnder(corp, p.value);
        audit(`${corp}:${p.value}`, `폴더 삭제 · 미분류로 ${underKeys.length}대 · 법인 규칙 ${corpRules.length}개 삭제 · 남은 서비스 인벤토리 규칙 ${svcLeft}`);
        return done({ removed: underKeys.length, rules: corpRules.length, starRules, svcRules: svcLeft });
      }

      return res.status(400).json({ ok: false, reason: `알 수 없는 연산입니다: ${op.slice(0, 40)}` });
    } catch (e) { if (!res.headersSent) res.status(500).json({ ok: false, reason: String(e?.message || e).slice(0, 300) }); }
  });
}

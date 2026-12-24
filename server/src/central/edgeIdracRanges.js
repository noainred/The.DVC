/**
 * central/edgeIdracRanges.js — 엣지(법인 포탈)가 올린 **iDRAC 스캔 대역 요약**의 중앙 보관 + 중앙 스캔 대역과의 대조(v3.124.0 —
 * iDRAC 법인 전환 5-1 단계 · 사용자 컨펌 2026-12-23 · 시안 docs/design/corp-federation-idrac/).
 *
 * 왜: 지금은 중앙이 대역과 iDRAC · iLO 계정을 갖고 스캔 때마다 계정을 엣지로 내려보낸다. 엣지 포탈에 직접 넣은 대역은 엣지가 혼자 스캔하지만 중앙은 그런 대역이 있는지 몰랐다.
 *   이 단계는 **동작을 바꾸지 않는다** — 엣지 요약을 받아 두고 중앙 대역과 나란히 보여 줄 뿐이다(넘겨주기 · 중앙 비밀번호 삭제는 5-2).
 *
 * 규칙:
 *  - 보관 · 판 번호 · 못 읽음 · 공유 토큰 분리는 공용 한 벌(central/edgeSummaryStore.js).
 *  - 아는 칸만: id · service · ranges(스캔 가능한 조각만) · enabled · mode · last(시각 · 결과 · 발견 수 · 인증 실패 수). **계정 · 비밀번호 · '계정 있음' 여부 · 법인은 받지 않는다**
 *    (시안 '항목별 주인' — 계정은 '있음' 표시도 중앙에 두지 않는다 · 법인 귀속은 중앙이 정한다).
 *  - '같은 대역' 은 적은 모양이 아니라 **IP 집합**이 같은지로 본다(idrac/iprange.js scanCoverage — 실제로 스캔하는 주소).
 */
import { createEdgeSummaryStore } from './edgeSummaryStore.js';
import { handoverView } from './idracHandover.js';
import { capStr } from '../util/capStr.js';
import { numOrNull } from '../util/numOrNull.js';
import { tokenInterval, scanCoverage, intervalOverlap } from '../idrac/iprange.js';

export const EDGE_RANGE_MAX_ITEMS = 500;       // 엣지 하나가 올릴 수 있는 대역 항목 수
export const EDGE_RANGE_MAX_TOKENS = 10_000;   // 엣지 하나의 대역 조각 합(본문 1MB 아래 — 조각당 32B 안팎)
/** 요약이 이보다 오래되면 '낡음'(엣지 기본 주기 5분의 4배). */
const DIRECT_SCAN_MAX_AGE_MS = 24 * 3_600_000;   // v3.128: 전환 판정에 쓰는 엣지 스캔의 나이 상한(엣지 주기의 3배가 더 길면 그것)
export const EDGE_RANGE_STALE_MS = 20 * 60_000;

const lc = (s) => String(s ?? '').trim().toLowerCase();
const LAST_STATES = new Set(['ok', 'fail', 'auth', 'stopped']);
const isPlain = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
// eslint-disable-next-line no-control-regex
const CTRL = /[\x00-\x1f\x7f]/;
/** 0 이상 정수(글자 수치도 수로) — 아니면 null(모름 — 0 이 아니다). */
function count(v, max = 1e9) { const n = numOrNull(v); return n != null && Number.isInteger(n) && n >= 0 && n <= max ? n : null; }

/** 한 항목 정제 — 아는 칸만. 못 쓰면 null. ctx.tokens = 이 엣지 묶음에서 받은 조각 수. */
export function sanitizeEdgeRangeItem(raw, ctx = {}) {
  if (!isPlain(raw)) return null;
  const id = typeof raw.id === 'string' || typeof raw.id === 'number' ? String(raw.id).trim() : '';
  if (!id || id.length > 128 || CTRL.test(id)) return null;
  const ranges = []; let bad = count(raw.badTokens) || 0; let cut = raw.rangesTruncated === true;
  for (const t of Array.isArray(raw.ranges) ? raw.ranges : []) {
    if ((ctx.tokens || 0) >= EDGE_RANGE_MAX_TOKENS) { cut = true; break; }
    const s = typeof t === 'string' && t.length <= 64 ? t.trim() : '';
    if (!s || CTRL.test(s) || tokenInterval(s).error) { bad += 1; continue; }
    ranges.push(capStr(s, 64)); ctx.tokens = (ctx.tokens || 0) + 1;
  }
  const l = isPlain(raw.last) ? raw.last : null;
  const at0 = l ? numOrNull(l.at) : null;
  const at = at0 != null && at0 > 0 ? (Number.isFinite(ctx.now) ? Math.min(at0, ctx.now) : at0) : null;   // 엣지 시각은 수신 시각으로 자른다
  return {
    id, service: capStr(typeof raw.service === 'string' ? raw.service : '', 128), ranges, badTokens: Math.min(bad, 1e6), rangesTruncated: cut,
    ...(raw.copy === 1 ? { copy: 1 } : {}), ...(raw.holds === 1 ? { holds: 1 } : {}), enabled: raw.enabled !== false, mode: raw.mode === 'replace-datacenter' ? 'replace-datacenter' : 'merge',
    // stamp = 엣지 시계 그대로의 시각(같은 스캔인지 알아보는 표식일 뿐 — 화면 · 다른 시각과 섞지 말 것) · req = 그 스캔이 어느 넘겨주기 뒤의 계정으로 돌았는가(전환 판정).
    last: at != null ? { at, stamp: count(l.stamp, 1e14) || count(at0, 1e14), ...(typeof l.req === 'string' && l.req && l.req.length <= 64 && !CTRL.test(l.req) ? { req: capStr(l.req, 64) } : {}), state: LAST_STATES.has(l.state) ? l.state : 'fail', found: count(l.found), authFailed: count(l.authFailed), ...(l.cur === 1 ? { cur: true } : {}), ...(count(l.authSkipped) ? { authSkipped: count(l.authSkipped) } : {}),
      ...(count(l.own) ? { own: count(l.own) } : {}), ...(count(l.ownFailed) ? { ownFailed: count(l.ownFailed) } : {}) } : null,
  };
}

const _store = createEdgeSummaryStore({
  fileName: 'edge-idrac-ranges.json', sanitizeItem: sanitizeEdgeRangeItem, maxItems: EDGE_RANGE_MAX_ITEMS,
  // 엣지 전체 칸(omitted = 엣지가 항목 상한 때문에 싣지 못한 수): 스캔 주기(ms · 0 = 주기 끔 · null = 모름) · 엣지가 직접 스캔하지 않는 대역 수(스캔 주체가 다른 이름).
  sanitizeExtra: (b) => ({ intervalMs: count(b?.intervalMs, 31 * 86_400_000), notLocal: count(b?.notLocal, 1e6) || 0, omitted: count(b?.omitted, 1e6) || 0,
    handover: b?.handover === 1 ? 1 : 0, scanReq: b?.scanReq === 1 ? 1 : 0, scanRun: capStr(typeof b?.scanRun === 'string' && !CTRL.test(b.scanRun) ? b.scanRun : '', 64), ver: capStr(typeof b?.ver === 'string' && !CTRL.test(b.ver) ? b.ver : '', 32) }),   // v3.125: 넘겨받기를 아는 엣지인가 · 엣지 판
  copyItem: (it) => ({ ...it }),   // 원본은 고치지 않는다(대조는 읽기만) — 구조 복제는 항목이 많을 때 느렸다
});
export const edgeIdracRangesLoadError = () => _store.loadError();
export const ingestEdgeIdracRanges = (agent, body, now = Date.now(), opts = {}) => _store.ingest(agent, body, now, opts);
export const removeEdgeIdracRanges = (agent) => _store.remove(agent);
export const listEdgeIdracRanges = () => _store.list();
export const listSharedEdgeIdracRanges = () => _store.listShared();
export function _resetEdgeIdracRangesForTest() { _store._reset(); }

/** 대조 상태 — API · 화면 · 시험이 함께 쓰는 키(바꾸지 않는다). 라벨은 시안 문구. */
export const RANGE_COMPARE_STATES = Object.freeze({
  'corp-deleted': '법인에서 삭제됨', // v3.127: 담당 엣지의 확실한 목록에 그 대역이 없다 — 표시만 하고 중앙 관리자가 확인하고 지운다
  corp: '법인 관리',                // v3.125: 대역 · 계정의 주인이 법인(엣지) — 중앙에 계정이 없다
  switching: '전환 중',            // v3.125: 넘겨주기 · 엣지 첫 스캔 확인 중(중앙 스캔 · 비밀번호는 아직 그대로)
  both: '양쪽 등록 — 전환 준비',   // 중앙 대역과 같은 IP 집합을 엣지도 갖고 있다
  diff: '대역 다름',               // 일부만 겹친다 — 사람이 어느 쪽이 맞는지 본다
  target: '전환 대상',             // 스캔 주체가 엣지인데 계정 · 대역은 중앙에만 있다
  central: '중앙 관리',            // 중앙 직접 스캔 · 엣지 등록 없음
  'edge-only': '승인 대기',        // 엣지에만 있는 대역
  'need-token': '승인 대기 — 개별 토큰 필요',
});

const isDelegated = (e) => !!String(e?.agent || '').trim() && String(e.agent).trim() !== '__local__';
/** 응답에 싣는 행 · 행마다 싣는 대역 조각 상한 — 넘으면 수로 말한다(rowsOmitted · rangeCount). */
export const COMPARE_MAX_ROWS = 5000;
const VIEW_RANGES = 30;
/** 한 항목이 스캔하는 주소는 4,096개까지라 구간 하나의 폭도 그 이하다 — 겹칠 수 있는 구간은 시작 주소가 이만큼 앞까지만 보면 된다. */
const MAX_SPAN = 4096;
/** vcPrep.LOCAL_UNKNOWN 과 같은 값(시험이 대조) — 로컬 수집 프로세스 설정을 못 읽었다. */
const LOCAL_UNKNOWN = '\u0000local-unknown';

/** 시작 주소로 정렬한 구간 색인 — 겹치는 항목만 찾는다(항목 × 대역 전부를 견주지 않는다). */
function indexOf(list) {
  const seg = [];
  list.forEach((x, i) => { for (const [a, b] of x.iv) seg.push([a, b, i]); });
  seg.sort((p, q) => p[0] - q[0]);
  return (iv) => {
    const hit = new Set();
    for (const [a, b] of iv) {
      let lo = 0; let hi = seg.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (seg[m][0] < a - MAX_SPAN) lo = m + 1; else hi = m; }
      for (; lo < seg.length && seg[lo][0] <= b; lo++) if (seg[lo][1] >= a) hit.add(list[seg[lo][2]]);
    }
    return hit;
  };
}

/** 그 엣지 대역의 법인 후보(소문자) — 중앙 항목과 짝이 됐으면 그 법인, 아니면 엣지에 정해 둔 법인들. 비면 모름. */
const corpsOfItem = (x, edgeCorp) => (x.corp && x.corp !== '-' ? new Set([x.corp]) : x.pairCorp ? new Set([x.pairCorp]) : edgeCorp.get(x.key) || new Set());
/** 두 구간 목록의 겹치는 부분. */
function clip(a, b) { const out = []; for (const [p, q] of a) for (const [r, s] of b) { const lo = Math.max(p, r); const hi = Math.min(q, s); if (lo <= hi) out.push([lo, hi]); } return out; }
const note = (by, key, agent, iv, unknownCorp) => { if (!iv.length) return; const cur = by.get(key) || { agent, iv: [], unknownCorp: false }; for (const x of iv) cur.iv.push(x); if (unknownCorp) cur.unknownCorp = true; by.set(key, cur); };
/** 구간 목록이 덮는 주소 수(겹치는 부분은 한 번만). */
function countUnion(iv) { let n = 0; let end = -1; for (const [a, b] of [...iv].sort((p, q) => p[0] - q[0])) { const lo = Math.max(a, end + 1); if (b >= lo) { n += b - lo + 1; end = b; } } return n; }

/** 화면에 낼 마지막 스캔 — 내부 표식(stamp · req)은 뺀다. */
const viewLast = (l) => { if (!l) return null; const { stamp: _s, req: _r, ...v } = l; return v; };

/**
 * 중앙 스캔 대역 · 엣지 요약을 IP 집합으로 대조한다(순수 — 파일 · 시계를 보지 않는다).
 * @param {{ central: object[], edges: object[], shared?: object[], now: number, staleMs?: number, localAgent?: string,
 *   aliasesOf?: (agent:string)=>string[], edgeCorp?: Map<string,Set<string>> }} a
 *   central = scanRanges listScanRanges()(비밀번호 가림) · aliasesOf = 중앙 대역의 스캔 주체 이름이 가리킬 수 있는 엣지 이름들(수집 서버 id · 표시 이름) ·
 *   edgeCorp = 엣지 이름(소문자) → 관리자가 정한 법인 id 들(vcPrep corpMaps) · localAgent = 중앙의 로컬 수집 프로세스 이름(중앙 자신의 스캔이라 법인 엣지로 보지 않는다)
 */
export function compareIdracRanges({ central = [], edges = [], shared = [], now, staleMs = EDGE_RANGE_STALE_MS, localAgent = '', aliasesOf = null, edgeCorp = new Map(), edgeCorpUnread = false, legacyOf = () => '', maxRows = COMPARE_MAX_ROWS }) {
  const edgeRows = []; const items = []; const sharedItems = [];
  const info = new Map(); const sharedNames = new Set();
  const localUnknown = localAgent === LOCAL_UNKNOWN; const localKey = localUnknown ? '' : lc(localAgent);
  const addEdge = (e, isShared) => {
    const key = lc(e.agent); const stale = !Number.isFinite(e.recvAt) || now - e.recvAt > staleMs;
    const omitted = (e.omitted || 0) + (e.truncated || 0);
    edgeRows.push({ agent: e.agent, recvAt: e.recvAt || null, stale, unreadable: e.unreadable ? { code: e.unreadable.code, since: e.unreadable.since || null } : null,
      count: e.listed === false ? null : e.items.length,   // 목록을 한 번도 받지 못했으면 0 이 아니라 모름
      truncated: omitted, dropped: e.dropped || 0, intervalMs: e.intervalMs ?? null, notLocal: e.notLocal || 0,
      ...(isShared ? { shared: true } : {}), ...(!isShared && localKey && key === localKey ? { localCollector: true } : {}) });
    if (isShared) sharedNames.add(key);
    // partial = 이 엣지의 목록이 전부가 아니다(한 번도 못 받음 · 상한 초과 · 버린 항목 · 잘린 대역) — '엣지에 없다' 고 말할 수 없다.
    else info.set(key, { agent: e.agent, handover: e.handover === 1, scanReq: e.scanReq === 1, ver: e.ver || '', intervalMs: e.intervalMs ?? null, stale, unreadable: !!e.unreadable, recvAt: e.recvAt || null, partial: e.listed === false || omitted > 0 || (e.dropped || 0) > 0 || e.items.some((it) => it.rangesTruncated) });
    for (const it of e.items) {
      const cov = scanCoverage(it.ranges);
      (isShared ? sharedItems : items).push({ agent: e.agent, key, item: it, iv: cov.iv, n: cov.n, overCap: cov.overCap, stale, recvAt: e.recvAt || null, shared: isShared, local: !isShared && !!localKey && key === localKey, used: false });
    }
  };
  for (const e of edges) addEdge(e, false);
  for (const e of shared) addEdge(e, true);

  const cut = (ranges) => ({ ranges: (ranges || []).slice(0, VIEW_RANGES), rangeCount: (ranges || []).length });
  const edgeView = (x, overlap = null, unknownCorp = false) => ({ ...(unknownCorp ? { corpUnknown: true } : {}), agent: x.agent, id: x.item.id, service: x.item.service, ...cut(x.item.ranges), ips: x.n, enabled: x.item.enabled, mode: x.item.mode, last: viewLast(x.item.last), stale: x.stale,
    ...(overlap != null ? { overlap } : {}) });
  const flagsOfEdge = (x, flags) => {
    if (x.stale) flags.add('stale');
    if (!x.shared && info.get(x.key)?.unreadable) flags.add('unreadable');
    if (x.item.rangesTruncated) flags.add('ranges-cut');
    if (x.item.badTokens) flags.add('bad-ranges');
    if (x.overCap) flags.add('over-cap');
    if (x.local) flags.add('local-collector'); else if (localUnknown && !x.shared) flags.add('local-unknown');
    if (edgeCorpUnread && !x.shared && !x.local && !x.corp) flags.add('corp-unread');
  };
  /** 관리자가 정한 법인이 서로 다르면 같은 사설 IP 를 쓰는 다른 법인이다 — 견주지 않는다. */
  const otherCorp = (x, corp) => { const cs = edgeCorp.get(x.key); return !!(cs?.size && corp && !cs.has(corp)); };

  const nearItems = indexOf(items);
  const cents = central.map((c) => { const cov = scanCoverage(c.ranges); return { c, iv: cov.iv, n: cov.n, cov, corp: lc(c.datacenterId), delegated: isDelegated(c) }; });
  const rows = [];
  const itemOf = (agent, id) => (id ? items.find((x) => x.key === lc(agent) && x.item.id === id) : null) || null;
  const centralView = (c, n, delegated) => ({ id: c.id, datacenterId: capStr(c.datacenterId, 128), service: capStr(c.service, 128), ...cut(c.ranges), ips: n, agent: delegated ? capStr(c.agent, 64) : '', dispatch: c.dispatch === 'push' ? 'push' : 'poll',
    enabled: c.enabled !== false, passwords: (c.hasPassword ? 1 : 0) + (c.iloHasPassword ? 1 : 0) });
  // v3.125: 법인 관리 항목은 IP 가 아니라 담당 엣지 · 대역 번호로 잇는다(주인이 엣지라 대역이 바뀌어도 같은 항목이다). 그 엣지 대역은 다른 중앙 대역과 견주지 않는다.
  for (const { c, n, delegated } of cents) {
    if (c.managedBy !== 'corp') continue;
    const flags = new Set(); let deleted = false; const v = info.get(lc(c.corpAgent)); const x = itemOf(c.corpAgent, c.corpRangeId);
    if (x) { x.used = true; x.corp = lc(c.datacenterId) || '-'; flagsOfEdge(x, flags); if (otherCorp(x, x.corp)) flags.add('corp-differs'); } else if (!v) flags.add(sharedNames.has(lc(c.corpAgent)) ? 'shared-only' : 'no-summary'); else if (v.partial) flags.add('partial'); else if (!v.unreadable) deleted = true;   // 다 받은 목록에 없을 때만 '삭제됨'(못 읽음 · 일부만 받음은 모름)
    if (v?.stale) flags.add('stale'); if (v?.unreadable) flags.add('unreadable');
    // v3.128(절차 나 3단계): 중앙 직접 수집에서 바꾼 직후 한 주기 — 그 뒤에 받은 첫 요약까지 '전환 중'(요약이 끊겨도 시한 뒤에는 '법인 관리' + 낡음 표지).
    const settling = !deleted && c.corpSwitchedAt > 0 && now >= c.corpSwitchedAt && now - c.corpSwitchedAt < staleMs && !(v?.recvAt > c.corpSwitchedAt);
    rows.push({ key: `c:${c.id}`, state: deleted ? 'corp-deleted' : settling ? 'switching' : 'corp', ...(settling ? { switchedAt: c.corpSwitchedAt } : {}), ...(x ? { items: [x] } : {}), scanReq: !!v?.scanReq, flags: [...flags], lastRecvAt: v?.recvAt || null, central: { ...centralView(c, n, delegated), managedBy: 'corp', corpAgent: capStr(c.corpAgent, 64), corpRangeId: c.corpRangeId || '', placeBy: c.corpBy === 'preset' ? 'preset' : '' }, edge: x ? [edgeView(x)] : [] });
  }
  /** 전환 절차 가를 시작할 수 있는가 — { agent, block, ver, intervalMs }. block 이 비면 가능. 모름은 통과가 아니다. */
  const handTarget = (c, n, corp, names, state, { off = false, overlapsCorp = false, ownCopy = false, iv = [] } = {}) => {
    const k = [...names].find((x) => info.has(x)); const v = k ? info.get(k) : null;
    let block = '';
    if (!v) block = [...names].some((x) => sharedNames.has(x)) ? '공유 토큰 엣지입니다 — 개별 토큰을 발급한 뒤 전환하세요.' : '엣지 업그레이드 필요 — 엣지가 대역 요약을 아직 올리지 않았습니다.';
    else if (localUnknown) block = '중앙의 로컬 수집 프로세스 설정을 읽지 못했습니다 — 다시 시도하세요.';
    else if (k === localKey) block = '중앙의 로컬 수집 프로세스입니다 — 법인 엣지가 아닙니다.';
    else if (v.unreadable) block = '엣지가 자기 대역 파일을 읽지 못하고 있습니다.';
    else if (v.stale) block = '엣지 요약이 오래됐습니다 — 엣지 통신을 확인하세요.';
    else if (!v.handover) block = `엣지 업그레이드 필요 — 넘겨받기를 모르는 판입니다${v.ver ? `(${v.ver})` : ''}.`;
    else if (otherCorp({ key: k }, corp)) block = '이 엣지에 정해 둔 법인이 대역의 법인과 다릅니다.';
    else if (state === 'diff' && !ownCopy) block = '엣지에 일부만 겹치는 대역이 있습니다 — 어느 쪽이 맞는지 먼저 맞추세요.';
    else if (overlapsCorp) block = '이미 법인 관리인 대역과 주소가 겹칩니다 — 이 항목을 지우거나 대역을 나누세요.';
    else if (off) block = '엣지에 같은 대역이 꺼진 채로 있습니다 — 법인 포탈에서 먼저 켜세요.';
    else if (c.enabled === false) block = '꺼진 대역입니다 — 켠 뒤 전환하세요.';
    else if (!n) block = '스캔할 주소가 없습니다.';
    else if (legacyOf(c.agent, iv)) block = legacyOf(c.agent, iv);
    else if (!(c.hasPassword && c.username) && !(c.iloHasPassword && c.iloUsername)) block = '넘겨줄 계정이 중앙에 없습니다.';
    return { agent: v?.agent || '', block, ver: v?.ver || '', intervalMs: v?.intervalMs ?? null };
  };
  /**
   * v3.128(5-4 전환 절차 나): 중앙이 직접 스캔하는 대역을 법인 관리로 바꿀 상대 엣지 — { agent, rangeId, block }. 수 대조는 등록부 · 엣지 서버가 필요해 central/idracDirect.js 가 마저 한다.
   *   같은 대역을 가진 엣지가 하나이고 그 엣지의 법인이 하나로 정해져 이 대역의 법인과 같을 때만. 모름은 통과가 아니다.
   */
  const directTarget = (c, iv, corp, cand, overlapsCorp) => {
    const same = cand.filter((k) => k.same); const k = same[0]; const v = info.get(k.x.key); const l = k.x.item.last;
    const fails = Math.max(0, (l?.authFailed || 0) - (l?.ownFailed || 0)) + (l?.authSkipped || 0);   // 자기 비밀번호로 등록된 장비의 거부는 대역 계정의 잘못이 아니다(idracHandover.js judgeFirstScan 과 같다)
    const twin = cents.some((o) => o.c.id !== c.id && o.c.managedBy !== 'corp' && !o.delegated && o.c.enabled !== false && o.corp === corp && intervalOverlap(iv, o.iv) > 0);
    let block = '';
    if (localUnknown) block = '중앙의 로컬 수집 프로세스 설정을 읽지 못했습니다 — 다시 시도하세요.';
    else if (edgeCorpUnread) block = '엣지에 정해 둔 법인을 읽지 못했습니다 — 다시 시도하세요.';
    else if (same.length > 1) block = '같은 대역을 등록한 엣지가 둘 이상입니다 — 한 곳만 남기세요.';
    else if (k.unknown) block = '이 엣지의 법인이 하나로 정해져 있지 않습니다 — 엣지에 법인을 먼저 정하세요.';
    else if (v.unreadable) block = '엣지가 자기 대역 파일을 읽지 못하고 있습니다.';
    else if (v.stale) block = '엣지 요약이 오래됐습니다 — 엣지 통신을 확인하세요.';
    else if (overlapsCorp) block = '이미 법인 관리인 대역과 주소가 겹칩니다 — 이 항목을 지우거나 대역을 나누세요.';
    else if (twin) block = '중앙이 직접 스캔하는 다른 대역과 주소가 겹칩니다 — 대역을 나누거나 하나를 지우세요.';
    else if (legacyOf(k.x.agent, iv)) block = legacyOf(k.x.agent, iv);
    else if (k.x.item.enabled === false) block = '엣지에 같은 대역이 꺼진 채로 있습니다 — 법인 포탈에서 먼저 켜세요.';
    else if (!l) block = '엣지가 아직 이 대역을 스캔하지 않았습니다.';
    else if (l.state === 'auth' || fails > 0) block = `엣지 스캔 인증 실패 ${fails}대 — 법인 포탈에서 계정을 확인하세요.`;
    else if (l.state !== 'ok') block = l.state === 'stopped' ? '엣지에서 스캔을 중지했습니다 — 끝까지 돈 스캔이 필요합니다.' : '엣지 스캔이 실패했습니다 — 법인 포탈에서 확인하세요.';
    else if (!l.cur) block = '엣지가 지금의 대역 · 계정으로 스캔한 기록이 없습니다 — 법인 포탈에서 한 번 스캔하세요(v3.128 이상 엣지만 알려 줍니다).';
    else if (Math.abs(now - l.at) > Math.max(DIRECT_SCAN_MAX_AGE_MS, 3 * (v.intervalMs || 0))) block = '엣지의 마지막 스캔이 오래됐습니다 — 법인 포탈에서 다시 스캔하세요.';
    else if (l.found == null) block = '엣지 스캔 결과 수를 모릅니다.';
    return { agent: k.x.agent, rangeId: k.x.item.id, found: l?.found ?? null, ver: v.ver, intervalMs: v.intervalMs ?? null, block };
  };
  for (const { c, iv, n, cov, corp, delegated } of cents) {
    if (c.managedBy === 'corp') continue;
    const flags = new Set();
    const names = delegated ? new Set([c.agent, ...(aliasesOf ? aliasesOf(c.agent) : [])].map(lc)) : null;
    const cand = [];
    for (const x of nearItems(iv)) {
      // 위임 대역은 그 엣지의 요약만 · 중앙 직접 대역은 다른 법인과 로컬 수집 프로세스(중앙 자신의 스캔)를 뺀 엣지.
      if (delegated ? !names.has(x.key) : (x.local || otherCorp(x, corp))) continue;
      if (x.corp) { if (x.corp === corp) flags.add('overlaps-corp'); continue; }   // 같은 엣지 · 같은 법인의 '법인 관리' 대역과 주소가 겹친다 — 두 곳이 스캔한다
      const o = intervalOverlap(iv, x.iv);
      if (o) cand.push({ x, o, same: o === n && o === x.n && !x.item.rangesTruncated });
    }
    const same = cand.some((k) => k.same);
    cand.sort((a, b) => Number(b.same) - Number(a.same) || b.o - a.o);
    let lastRecvAt = null;
    for (const k of cand) {
      // 법인을 모르는 엣지가 중앙 직접 대역과 주소가 겹친 것만으로 그 법인이라고 하지 않는다 — 나란히 보이되 그 엣지 대역은 '승인 대기' 로도 남는다(결정 I3).
      k.unknown = !delegated && (edgeCorpUnread || edgeCorp.get(k.x.key)?.size !== 1);   // 없거나 둘 이상(또는 못 읽음)이면 겹친 주소로 법인을 정하지 않는다
      if (!k.unknown) { k.x.used = true; k.x.pairCorp = corp; }
      (k.x.pairs ||= new Set()).add(c.id); flagsOfEdge(k.x, flags); lastRecvAt = Math.max(lastRecvAt || 0, k.x.recvAt || 0) || null;
      if (k.unknown) flags.add('corp-unknown');
    }
    if (same && cand.some((k) => !k.same)) flags.add('also-partial');   // 같은 대역을 가진 엣지 말고도 일부 겹치는 등록이 있다
    if (!cand.length) {
      // 겹치는 등록이 안 보일 때, 그 엣지의 목록을 다 알지 못하면 '없음' 이 아니라 모름이다.
      const look = delegated ? [...names].map((k) => info.get(k)).filter(Boolean)
        : [...info].filter(([k]) => k !== localKey && !!corp && edgeCorp.get(k)?.has(corp)).map(([, v]) => v);
      if (delegated && !look.length) flags.add([...names].some((k) => sharedNames.has(k)) ? 'shared-only' : 'no-summary');
      for (const v of look) {
        if (delegated) lastRecvAt = v.recvAt;
        if (delegated && v.stale) flags.add('stale');
        if (v.unreadable) flags.add('unreadable');
        if (v.partial) flags.add('partial');
      }
    }
    if (!n) flags.add('no-ips');
    if (cov.bad) flags.add('bad-ranges');
    if (cov.overCap) flags.add('over-cap');
    let state = same ? 'both' : cand.length ? 'diff' : delegated ? 'target' : 'central';
    const hx = c.handover ? itemOf(c.handover.agent, c.handover.edgeId || c.id) : null;
    const hand = c.handover ? handoverView(c, hx?.item || null, now, hx?.recvAt ?? null) : null;
    const target = delegated ? handTarget(c, n, corp, names, state, { iv, off: cand.some((k) => k.same && k.x.item.enabled === false), overlapsCorp: flags.has('overlaps-corp'), ownCopy: cand.length > 0 && cand.every((k) => k.x.item.copy === 1 && k.x.item.id === c.id) }) : null;
    if (hand?.active) state = 'switching';
    rows.push({ key: `c:${c.id}`, state, flags: [...flags], lastRecvAt, ...(hand ? { handover: hand } : {}),
      ...(target && !hand?.active ? { convertible: !target.block, ...(target.block ? { convertBlock: target.block } : { handAgent: target.agent, handVersion: target.ver, handIntervalMs: target.intervalMs, handEdge: same ? (cand.some((k) => k.same && !k.x.item.copy) ? 'own' : 'copy') : cand.length ? 'copy' : '' }) } : {}),
      ...(!delegated && same ? { direct: directTarget(c, iv, corp, cand, flags.has('overlaps-corp')) } : {}),
      items: cand.map((k) => k.x), central: centralView(c, n, delegated),
      edge: cand.map((k) => edgeView(k.x, k.o, k.unknown)) });
  }
  // 중앙 대역과 짝이 되지 않은 엣지 대역.
  for (const x of [...items, ...sharedItems]) {
    if (x.used) continue;
    const flags = new Set(); flagsOfEdge(x, flags);
    if (!x.n) flags.add('no-ips');
    rows.push({ key: `${x.shared ? 's' : 'e'}:${x.agent}:${x.item.id}`, ...(x.shared || x.local ? {} : { items: [x], approvable: x.n > 0 && !localUnknown && !edgeCorpUnread, corps: [...(edgeCorp.get(x.key) || [])] }), ...(x.pairs ? { alsoPaired: true } : {}), state: x.shared ? 'need-token' : x.local ? 'central' : 'edge-only', flags: [...flags], lastRecvAt: x.recvAt, central: null, edge: [edgeView(x)] });
  }
  // I5(v3.127): 서로 다른 엣지가 같은 주소를 스캔한다 — 막지 않고 엣지 이름 · 겹치는 IP 수로 표시한다. 법인이 다르면 같은 사설 주소를 쓰는 다른 망이라 세지 않는다.
  const active = items.filter((x) => !x.local && x.item.enabled && x.iv.length);
  const nearActive = indexOf(active);
  // 중앙이 계정을 갖고 스캔시키는 대역(중앙 직접 · 다른 엣지에 맡김)도 같은 주소에 로그인한다 — 짝이 된 것은 이미 상태로 말하므로 뺀다.
  const scanned = cents.filter((k) => k.c.managedBy !== 'corp' && k.c.enabled !== false && k.iv.length)
    .map((k) => ({ ...k, names: k.delegated ? new Set([k.c.agent, ...(aliasesOf ? aliasesOf(k.c.agent) : [])].map(lc)) : null }));
  const nearScanned = indexOf(scanned);
  for (const r of rows) {
    const mine = r.items || []; delete r.items;
    const by = new Map();
    for (const x of mine) {
      if (x.local || !x.item.enabled) continue;
      const cx = corpsOfItem(x, edgeCorp);
      for (const o of nearActive(x.iv)) {
        if (o.key === x.key) continue;
        const co = corpsOfItem(o, edgeCorp);
        if (cx.size && co.size && ![...cx].some((c) => co.has(c))) continue;
        note(by, o.key, o.agent, clip(x.iv, o.iv), !cx.size || !co.size);
      }
      for (const k of nearScanned(x.iv)) {
        if ((r.central && x.pairs?.has(k.c.id)) || k.names?.has(x.key) || (cx.size && k.corp && !cx.has(k.corp))) continue;
        note(by, k.delegated ? lc(k.c.agent) : '\u0000central', k.delegated ? capStr(k.c.agent, 64) : '중앙 직접 스캔', clip(x.iv, k.iv), !cx.size || !k.corp);
      }
    }
    if (by.size) {
      const list = [...by.values()].map((o) => ({ agent: o.agent, ips: countUnion(o.iv), ...(o.unknownCorp ? { unknownCorp: true } : {}) })).sort((a, b) => b.ips - a.ips || a.agent.localeCompare(b.agent));
      r.overlaps = list.slice(0, 10); if (list.length > 10) r.overlapsMore = list.length - 10;
    }
  }
  const counts = Object.fromEntries(Object.keys(RANGE_COMPARE_STATES).map((k) => [k, 0]));
  const sum = { overlaps: rows.filter((r) => r.overlaps && !r.alsoPaired).length, delegated: 0, direct: 0, corp: 0, passwords: 0, total: rows.length };
  for (const r of rows) {
    counts[r.state] += 1;
    if (r.central) { sum[r.central.managedBy === 'corp' ? 'corp' : r.central.agent ? 'delegated' : 'direct'] += 1; sum.passwords += r.central.passwords; }
  }
  edgeRows.sort((a, b) => a.agent.localeCompare(b.agent) || Number(!!a.shared) - Number(!!b.shared));
  return { rows: rows.slice(0, maxRows), ...(rows.length > maxRows ? { rowsOmitted: rows.length - maxRows } : {}), edges: edgeRows, labels: RANGE_COMPARE_STATES, summary: { counts, ...sum } };
}

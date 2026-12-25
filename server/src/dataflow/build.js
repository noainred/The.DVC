/**
 * dataflow/build.js — '데이터 흐름 지도' 의 판정(v2.587, 순수 함수).
 *
 * 사용자 요청(2026-09-23): "엣지에서 수집하는 모든 데이터 … iDRAC · GPU · 전력 … 엣지에서 포탈로 통신하는 모든
 * 데이터, push pull 로 가져오는 모든 데이터를 표시한다" + 노드 그래프 영상(가운데 버스·좌우 노드·하단 패널).
 *
 * ── 무엇을 그리는가 ───────────────────────────────────────────────────────────
 * 포탈 사이를 오가는 **모든 경로**다. 경로 목록은 손으로 적지 않는다 — 실제 express 라우터(`centralRouter`·
 * `collectorRouter`)의 선언을 읽어 받는다(`routes` 입력). 여기서는 그 경로를 **데이터 종류**(CATS)와
 * **방향**(KINDS)으로 나누기만 한다. 규칙에 걸리지 않은 경로는 버리지 않고 `other` 로 두고 `unmapped` 로
 * 밝힌다 — 테스트가 그 목록이 비어 있음을 고정하므로 새 경로를 만들면 CI 가 분류를 요구한다.
 *
 * ── 판정 규칙(각각 테스트가 고정) ────────────────────────────────────────────
 *  ① **기록이 없는 연결은 그리지 않는다** — '정상' 으로 칠하지 않는다. 경로 자체에 기록이 하나도 없으면 그 경로는
 *     `none`(회색)이다. 이 계측은 전부 인메모리라 **중앙 재시작 직후에는 전부 none** 이고, 화면이 `since` 로 밝힌다.
 *  ② 마지막 실패가 마지막 성공보다 **뒤**면 `fail`. 앞이면 이미 회복된 과거 기록이다(v2.570 거부 순서 규약).
 *  ③ 낡음 경계 = `max(그 연결의 관측 간격 × STALE_FACTOR, STALE_MIN_MS)`. 숫자를 박으면 주기가 긴 경로
 *     (스토리지 1시간·용량 보고)가 영원히 낡음이 된다(v2.584 통신 지도와 같은 판단).
 *  ④ 이름을 증명하지 못한 기록(공유 토큰 pull · 거부된 push)은 `unverified` 를 싣는다 — 화면이 그 사실을 말한다.
 *  ⑤ 등록부에 없는 이름도 노드를 만든다(`registered:false`). 지우면 '누가 보냈는지 모르는 요청' 이 사라진다.
 *
 * ⚠ 엣지 **안의** 수집(56개 작업)은 여기 없다 — 사용자 선택이 '누를 때만 가져오기' 라 화면이
 *   `/tools/edge-log/fetch` 로 그 엣지 한 곳만 당긴다(v2.549 경로 재사용).
 */

import { PULL_UNAUTH_KEY } from '../central/pullStats.js';

/**
 * v2.600 WEB2600-04: 인증에 실패한 요청을 모은 **집계 칸**(`PULL_UNAUTH_KEY`, v2.589·v2.599)의 내부 id.
 * ⚠ 이 칸은 엣지가 아니다 — 이름을 버리고 한 곳에 센 것이라 '등록부에 없는 엣지' 로 그리면 엣지 수가
 *   하나 늘고, 누르면 '등록부에 없음' 이라는 **틀린 조치**가 뜬다. 노드·선·합계에서 빼고 `unauth` 로 밝힌다.
 */
export const UNAUTH_EDGE_ID = '!unauth';
export { PULL_UNAUTH_KEY };

export const STALE_FACTOR = 3;
export const STALE_MIN_MS = 10 * 60_000;
export const RECENT_MAX = 40;

/** 데이터 종류 — 순서가 화면 순서다. `test` 는 `side:path` 에 대한 정규식이고 **처음 맞는 것** 하나를 쓴다. */
export const CATS = Object.freeze([
  // Hyper-V 호스트·VM 목록(엣지가 그 법인 Hyper-V 를 읽어 올린다 — 등록 pull · 결과 push)도 인벤토리 칸이다(웹 CAT_COLOR 에 새 칸을 만들지 않는다).
  { id: 'inv', label: '인벤토리(vCenter · Hyper-V)', test: /^central:\/(inventory|fleet|capacity-report|guest-disk|inv-live|vmseries(-config)?|os-scan(-config)?|vc-registry-report|hyperv-(data|config))$|^collector:\/export$/ },   // v3.86 inv-live — 엣지 실시간 칸(인벤토리 보관)   // v3.107 vc-registry-report — 엣지 vCenter 등록 요약(법인 전환 1단계)   // v3.73 os-scan(-config) — 엣지 로컬 게스트 조회(실제 OS 5단계)
  // v2.763(V2-3): Veeam 백업 상태는 인벤토리 칸에서 뺐다 — 공유 토큰 엣지의 veeam 403 이 'vCenter 인벤토리' 를 빨갛게 칠했다(인벤토리는 정상).
  { id: 'backup', label: 'Veeam 백업', test: /^central:\/veeam-(data|config)$/ },
  // v2.824: Bareos 법인 Director 대행 — 배정 pull 은 백업 칸 옆이 아니라 운영 작업 칸(작업·회신과 함께 본다)
  { id: 'idrac', label: 'iDRAC·서버', test: /^central:\/(idrac-scan-(jobs|progress|result)|idrac-range-(report|handover-result|scan-result)|assignment|ip-scan-(assignment|result)|bmusage-config|bm-onboard|bm-maint|bm-folders|focus-mon\/sync)$|^collector:\/(idrac-scan|focus-mon\/wake|bm-usage|bm-usage\/(trend|devices|nics|snapshot|snapshots|focus|focus\/stop|changes|baseline|compare|compare-series|peer-avg|logs|capacity|top|top\/band)|bm-hwlog|bm-power)$/ },
  { id: 'gpu', label: 'GPU', test: /^central:\/gpu-guest-(data|config)$/ },
  { id: 'power', label: '전력·PDU', test: /^central:\/pdu-(data|config)$/ },
  // v2.736: 아이실론 디렉터리 사용량(엣지가 그 법인 아이실론에 SSH 로 du — 대상 pull · 결과 push)도 스토리지 칸이다.
  { id: 'storage', label: '스토리지', test: /^central:\/(storage-(data|config)|bmstor-(jobs|result)|isidu-(data|config))$|^collector:\/(bmstor-collect|isidu-(run|test)|storage-run)$/ },
  // v2.608: Arista CloudVision(CVP) 도 같은 '스위치' 칸에 둔다(웹 CAT_COLOR 에 새 칸을 만들지 않으려고 — 라벨이 그 사실을 말한다).
  { id: 'san', label: 'SAN·네트워크 스위치', test: /^central:\/(sanswitch-(data|config|perf|test-result|flow-result)|cvp-(data|config|cfg|flow|l3))$/ },   // v3.60 cvp-cfg(설정 백업) · v3.62 cvp-flow(흐름 요약) · cvp-l3(경로 표)
  // v2.735: 법인 간 전송 속도 측정(중앙이 엣지와 10MB 를 주고받는다)도 회선 감시라 이 칸이다.
  { id: 'watch', label: '장애·감시', test: /^central:\/(part-faults|partfault-config|disk-bad|disk-bad-job|svcmon-(config|config-ack|report)|link-check(-config)?|svc-status(-config)?|ping-(jobs|result))$|^collector:\/(ping|xfer-test)$/ },
  // v3.106: 엣지 작업 기록 중앙 수집(D11 · D12)도 사용자 칸이다 — 누가 무엇을 했는지.
  { id: 'users', label: '사용자·세션', test: /^central:\/(curuser(-config)?|users-config|audit-report)$/ },
  // v2.793: VM 백업 법인 위임(엣지가 담당 vCenter 의 잡 정의·작업을 당기고 상태를 올린다)도 운영 작업 칸이다.
  { id: 'ops', label: '운영 작업', test: /^central:\/(capture-(jobs|result)|rma-(poll|result|credential)|log-quer(ies|y-result)|edge-log-(jobs|result)|result|vm-clone-(sync|report)|veeam-run-(ops|result)|bareos-(config|ops|op-result)|onefs-(ops|op-result)|pwrotate-(ops|start|result))$|^collector:\/edge-log$/ },
  { id: 'reg', label: '등록·설정', test: /^central:\/(register-collector|agent-config|health-probe)$|^collector:\/(token-check|upgrade|set-password|central-token)$/ },
]);

/**
 * 방향 — 조치가 다른 것만 나눈다.
 *  push  엣지 → 중앙(자료 올림)        reply 엣지 → 중앙(작업 결과 회신)
 *  pull  엣지가 중앙에서 설정·자료를 가져감   job   엣지가 중앙에서 작업을 인출
 *  cpull 중앙이 엣지에서 가져옴           cpush 중앙이 엣지에 보냄(명령·번들)
 */
export const KINDS = Object.freeze(['push', 'reply', 'pull', 'job', 'cpull', 'cpush']);
// v3.131.1: `-jobs?` — `/disk-bad-job`(엣지가 점검 작업을 가져간다 · 단수)이 '설정·자료 가져감' 으로 분류됐다.
const JOB_PATHS = /^\/(.*-jobs?|assignment|ip-scan-assignment|log-queries|rma-poll|rma-credential|veeam-run-ops|bareos-ops|onefs-ops|pwrotate-ops)$/;
const REPLY_PATHS = /^\/(.*-result|.*-progress|svcmon-config-ack|result)$/;

export function kindOf(side, method, path) {
  const m = String(method || '').toUpperCase();
  if (side === 'collector') return m === 'GET' ? 'cpull' : 'cpush';
  if (JOB_PATHS.test(path)) return 'job';
  if (m === 'GET') return 'pull';
  if (REPLY_PATHS.test(path)) return 'reply';
  return 'push';
}

export function catOf(side, path) {
  const k = `${side}:${path}`;
  for (const c of CATS) if (c.test.test(k)) return c.id;
  return 'other';
}

const t = (v) => String(v ?? '').trim();
const norm = (v) => t(v).toLowerCase();
export function originOf(url) { try { return new URL(t(url)).origin; } catch { return ''; } }
/**
 * v2.601(감사 WEB2601-01): 수집 서버의 **주소 기준**(origin + 경로 접두, 끝 슬래시 제거). 등록부는
 * `https://gw/siteA` 같은 경로 접두를 받고 puller 는 `${url}/api/collector/export` 로 부른다 —
 * origin 만으로 맞추면 한 게이트웨이 뒤의 엣지 여럿이 한 노드로 합쳐진다. outboundStats 행의 `base` 와 비교한다.
 */
export function baseOf(url) {
  try { const u = new URL(t(url)); return `${u.origin}${u.pathname.replace(/\/+$/, '')}`; } catch { return ''; }
}

/** 한 연결의 상태(규칙 ①~③). okAt/failAt 이 둘 다 없으면 null(연결 없음). */
export function linkState({ okAt = 0, failAt = 0, intervalMs = null, now = Date.now() } = {}) {
  if (!okAt && !failAt) return null;
  if (failAt > okAt) return 'fail';
  const bound = Math.max(STALE_MIN_MS, intervalMs ? intervalMs * STALE_FACTOR : 0);
  return now - okAt > bound ? 'stale' : 'ok';
}

/**
 * @param p.routes    [{side:'central'|'collector', method, path}] — 실제 라우터에서 읽은 선언
 * @param p.collectors 수집 서버 등록부
 * @param p.ingest    getIngestStats()   (엣지 → 중앙 POST 성공)
 * @param p.pulls     pullStats()        (엣지 → 중앙 GET)
 * @param p.rejects   rejectStats()      (거부된 POST — 이름 미검증)
 * @param p.outbound  outboundStats()    (이 노드 → 다른 포탈)
 */
export function buildDataFlow(p = {}) {
  const now = Number(p.now) || Date.now();
  // ── 경로 ──
  const seenRoute = new Set();
  const routes = [];
  for (const r of p.routes || []) {
    const side = r?.side === 'collector' ? 'collector' : 'central';
    const path = t(r?.path);
    const method = t(r?.method).toUpperCase();
    if (!path || !method) continue;
    const id = `${side}:${method} ${path}`;
    if (seenRoute.has(id)) continue;
    seenRoute.add(id);
    routes.push({ id, side, method, path, kind: kindOf(side, method, path), cat: catOf(side, path) });
  }
  const routeBy = new Map(routes.map((r) => [r.id, r]));
  const rid = (side, method, path) => `${side}:${String(method).toUpperCase()} ${path}`;

  // ── 엣지 노드(등록부 + 기록에만 있는 이름) ──
  const alias = new Map();
  const edges = new Map();
  // v2.601(감사 WEB2601-02): 주소(base)가 같은 수집 서버가 둘 이상이면 예전엔 **첫 엣지**에 기록을 합치고
  //   둘째는 '기록 없음' 이었다(매분 403 인 엣지가 회색이 되고 정상 엣지에 실패가 섞였다). 이제 목록으로 들고,
  //   태그(수집 서버 id — puller 가 붙인다)가 있는 행은 그 엣지에, 없는 행은 **유일할 때만** 붙인다.
  const byBase = new Map();
  const byOriginAll = new Map(); // base 가 없는 행(구버전 기록 형식)용 — origin 이 같은 수집 서버 전부
  for (const c of p.collectors || []) {
    const id = t(c?.id || c?.name); if (!id) continue;
    alias.set(norm(id), id);
    const origin = originOf(c?.url);
    const base = baseOf(c?.url);
    if (base) { if (!byBase.has(base)) byBase.set(base, []); byBase.get(base).push(id); }
    if (origin) { if (!byOriginAll.has(origin)) byOriginAll.set(origin, []); byOriginAll.get(origin).push(id); }
    edges.set(id, { id, name: t(c?.name) || id, registered: true, enabled: c?.enabled !== false, origin, unverifiedOnly: false });
  }
  // 63회차 F5: 표시 이름은 id 를 다 넣은 뒤에, 비어 있는 칸에만 — 다른 엣지의 표시 이름이 이 엣지 id 를 덮지 않게(통신 지도 aliasMap 과 같은 규칙).
  for (const c of p.collectors || []) { const id = t(c?.id || c?.name); const n = norm(c?.name); if (id && n && !alias.has(n)) alias.set(n, id); }
  for (const ids of byBase.values()) {
    if (ids.length < 2) continue;
    for (const id of ids) edges.get(id).sharedUrlWith = ids.filter((x) => x !== id);
  }
  // 이름 → 엣지 id(노드를 만들지 않는다 — 있는지만 볼 때 쓴다)
  const edgeIdOf = (name) => {
    const n = t(name) || '(unknown)';
    if (n === PULL_UNAUTH_KEY) return UNAUTH_EDGE_ID; // 엣지 노드를 만들지 않는다(위 UNAUTH_EDGE_ID 설명)
    return alias.get(norm(n)) || `?${n}`;
  };
  const edgeOf = (name, { verified = true } = {}) => {
    const n = t(name) || '(unknown)';
    const key = edgeIdOf(n);
    if (key === UNAUTH_EDGE_ID || alias.has(norm(n))) return key; // 인증 실패 칸 · 등록된 엣지는 그대로
    if (!edges.has(key)) edges.set(key, { id: key, name: n, registered: false, enabled: true, origin: '', unverifiedOnly: !verified });
    else if (verified) edges.get(key).unverifiedOnly = false;
    return key;
  };

  // ── 연결 기록 모으기 ── key = edgeId|routeId
  // v3.131.1: 근거를 **검증된 것(v)** 과 **미검증(u)** 으로 나눠 든다 — 판정은 '검증된 근거가 하나라도 있으면 그것만으로, 없으면 미검증 근거로(이름 미검증 표시)'.
  //   검증됨 = 개별 토큰으로 온 요청(이름 = 토큰의 이름) · 중앙이 등록부 주소로 건 호출. 미검증 = 공유 토큰이 주장한 이름.
  //   예전에는 ① 거부가 한 번이라도 있으면 그 연결이 끝까지 '이름 미검증' 이었고(검증된 엣지의 push 가 한 번 거부된 뒤 계속 성공해도)
  //   ② 공유 토큰으로 온 push 는 미검증 표시가 없었으며(pull 만 표시 — 비대칭) ③ 같은 이름을 쓴 공유 토큰 요청이 개별 토큰 엣지의 마지막 성공을 올려
  //   죽은 엣지의 선이 '정상' 으로 그려졌다(재현). 횟수(count · failCount · seen) · 크기는 나누지 않는다(계측기가 합쳐 센다).
  //   **간격은 나눈다**(반증 D1): 검증된 근거로 판정하는 연결의 '낡음' 경계는 검증된 요청끼리의 간격(intervalMsV)으로만 잡는다 — 합친 간격을 쓰면
  //   공유 토큰 보유자가 요청 수로 그 경계를 움직인다(40건으로 1시간 주기 연결이 '낡음' · 한 건으로 죽은 엣지가 '정상' — 재현).
  const acc = new Map();
  const ev0 = () => ({ okAt: 0, failAt: 0, reason: '' });
  const slot = (edge, route) => {
    const k = `${edge}|${route}`;
    let s = acc.get(k);
    // seen = 관측한 요청 수(성공 + 실패) — `count` 는 계측기마다 뜻이 다르다(POST 는 성공만 · GET 과 중앙 → 엣지는 실패 포함).
    //   둘을 `count + failCount` 로 더하면 GET · 중앙 → 엣지의 실패를 두 번 센다(v3.131.1 — 인증 실패 묶음 건수가 2배였다). 합계는 seen 으로만 낸다.
    if (!s) { s = { edge, route, v: ev0(), u: ev0(), count: 0, failCount: 0, seen: 0, bytes: 0, intervalMs: null, intervalMsV: null }; acc.set(k, s); }
    return s;
  };
  /** 근거 한 건 — 실패 사유는 그 실패 시각에 묶어 둔다(판정이 실패일 때만 내보낸다). */
  const note = (s, verified, okAt, failAt, reason) => {
    const e = verified ? s.v : s.u;
    if (okAt > e.okAt) e.okAt = okAt;
    if (failAt > e.failAt) { e.failAt = failAt; e.reason = t(reason); }
  };
  const N = (v) => Number(v) || 0;
  const extra = []; // 라우터에 없는 경로로 온 기록(구버전 경로 등) — 버리지 않고 밝힌다
  const ensureRoute = (side, method, path) => {
    const id = rid(side, method, path);
    if (routeBy.has(id)) return id;
    const r = { id, side, method: String(method).toUpperCase(), path, kind: kindOf(side, method, path), cat: catOf(side, path), undeclared: true };
    routes.push(r); routeBy.set(id, r); extra.push(id);
    return id;
  };

  for (const row of p.ingest?.rows || []) {
    // v2.591(PR-2): 수신 행도 이름 검증 여부를 싣는다(예전엔 무조건 검증됨 — 공유 토큰의 주장 이름이 검증된 엣지로 그려졌다).
    const rowV = row.verified !== false;
    const e = edgeOf(row.agent, { verified: rowV });
    for (const ep of row.byEndpoint || []) {
      const s = slot(e, ensureRoute('central', 'POST', t(ep.endpoint)));
      const at = N(ep.lastAt);
      // 경로별 검증 시각(`lastVerifiedAt` — v3.131.1)을 싣지 않는 입력(구형 · 손으로 만든 입력)은 행 표지로 가른다(예전 동작).
      const legacy = ep.lastVerifiedAt === undefined;
      if (legacy) note(s, rowV, at, 0);
      else { const vAt = N(ep.lastVerifiedAt); if (vAt) note(s, true, vAt, 0); if (at > vAt) note(s, false, at, 0); }
      s.count += N(ep.count); s.seen += N(ep.count);
      s.bytes = Number(ep.lastBytes ?? 0) || s.bytes;
      if (ep.intervalMsEwma != null) s.intervalMs = Math.round(ep.intervalMsEwma);
      // 검증된 push 끼리의 간격. 구형 입력(경로별 검증 시각 없음)은 행 표지가 검증됨이면 합친 간격이 곧 그 간격이다.
      if (ep.intervalMsEwmaVerified != null) s.intervalMsV = Math.round(ep.intervalMsEwmaVerified);
      else if (legacy && rowV && ep.intervalMsEwma != null) s.intervalMsV = Math.round(ep.intervalMsEwma);
    }
  }
  for (const row of p.pulls?.rows || []) {
    const e = edgeOf(row.agent, { verified: !!row.verified });
    for (const ep of row.byEndpoint || []) {
      const s = slot(e, ensureRoute('central', 'GET', t(ep.endpoint)));
      const okAt = N(ep.lastOkAt), failAt = N(ep.lastFailAt);
      const why = `HTTP ${N(ep.lastStatus)}`; // 마지막 요청의 상태 — 마지막이 실패일 때만 그 실패의 사유다(판정이 실패일 때만 내보낸다)
      const legacy = ep.lastVerifiedOkAt === undefined && ep.lastVerifiedFailAt === undefined;
      if (legacy) note(s, !!row.verified, okAt, failAt, why); // 구형 입력 — 행 표지
      else {
        const vOk = N(ep.lastVerifiedOkAt), vFail = N(ep.lastVerifiedFailAt);
        if (vOk || vFail) note(s, true, vOk, vFail, `HTTP ${N(ep.lastVerifiedFailStatus)}`);
        if (okAt > vOk || failAt > vFail) note(s, false, okAt > vOk ? okAt : 0, failAt > vFail ? failAt : 0, why);
      }
      s.count += N(ep.count); s.failCount += N(ep.failCount);
      s.seen += Math.max(N(ep.count), N(ep.failCount)); // count 가 실패를 포함한다(pullStats) — 더하지 않는다
      s.bytes = N(ep.lastBytes) || s.bytes;
      if (ep.intervalMs != null) s.intervalMs = ep.intervalMs;
      if (ep.intervalMsVerified != null) s.intervalMsV = ep.intervalMsVerified;
      else if (legacy && row.verified && ep.intervalMs != null) s.intervalMsV = ep.intervalMs;
    }
  }
  // 거부(POST): 건수는 에이전트 · 경로별 **누적**(`rows[].byEndpoint`)에서, 시각 · 사유는 경로별 마지막 거부(`rows[].lastByEndpoint` — v2.778)에서 읽는다.
  //   v3.131.1: 예전에는 둘 다 최근 원문(`recent` — 전 에이전트가 나눠 쓰는 최근 KEEP 건)에서만 읽었다 — ① 건수가 KEEP 에서 멈췄고(60건이 50건)
  //   ② 한 엣지가 거부를 쏟아내면 다른 엣지의 거부 원문이 밀려나 그 엣지의 실패가 선에서 사라졌다. 최근 원문은 이제 보조다(사유의 종류 낱말 ·
  //   누적을 싣지 않는 입력). 경로를 가를 수 없는 건('(기타)' — 경로 종류 상한을 넘어 합쳐진 것)은 개수만 밝힌다(`rejectsWithoutTime`).
  //   거부의 검증 여부는 그 요청의 것(`verified`) — 개별 토큰으로 인증된 뒤 핸들러가 거부한 것만 검증됨이다.
  const rejSlot = (agent, endpoint, verified) => slot(edgeOf(agent, { verified }), ensureRoute('central', 'POST', endpoint));
  const whyOf = (x, fallback) => t(x?.reason) || (N(x?.status) ? `거부 HTTP ${N(x.status)}` : fallback);
  const recentN = new Map(); // 연결 → 최근 원문에서 센 수(누적이 없는 입력의 하한)
  for (const r of p.rejects?.recent || []) {
    if (!t(r.endpoint) || r.endpoint === '(기타)') continue;
    const s = rejSlot(r.agent, t(r.endpoint), r.verified === true);
    note(s, r.verified === true, 0, N(r.at), t(r.reason) || `거부 ${r.kind || ''}`.trim());
    recentN.set(s, (recentN.get(s) || 0) + 1);
  }
  const rowsN = new Map(); // 연결 → 누적 건수
  let unauthOther = 0;     // 인증 실패 묶음에서 경로를 가르지 못한 건('(기타)') — 묶음 건수에는 넣는다(선이 아니라 건수라 경로가 필요 없다)
  for (const row of p.rejects?.rows || []) {
    const by = row?.byEndpoint && typeof row.byEndpoint === 'object' ? row.byEndpoint : {};
    const last = row?.lastByEndpoint && typeof row.lastByEndpoint === 'object' ? row.lastByEndpoint : {};
    const isUnauth = edgeIdOf(row.agent) === UNAUTH_EDGE_ID;
    for (const [ep0, n0] of Object.entries(by)) {
      const ep = t(ep0), n = N(n0);
      if (!ep || n <= 0) continue;
      if (ep === '(기타)') { if (isUnauth) unauthOther += n; continue; }
      const lv = last[ep0]?.verified && typeof last[ep0].verified === 'object' ? last[ep0].verified : null;
      const at = N(last[ep0]?.at), vAt = N(lv?.at);
      const key = `${edgeIdOf(row.agent)}|${rid('central', 'POST', ep)}`;
      if (!at && !vAt && !acc.has(key)) continue; // 시각을 모른다 — 선에 올리지 않는다(개수는 rejectsWithoutTime)
      const s = rejSlot(row.agent, ep, !!vAt || row.verified === true);
      if (vAt) note(s, true, 0, vAt, whyOf(lv, '거부'));
      if (at > vAt) note(s, false, 0, at, whyOf(last[ep0], '거부'));
      rowsN.set(s, (rowsN.get(s) || 0) + n);
    }
  }
  let rejectsPlaced = unauthOther; // 선 · 묶음에 실제로 넣은 개수 — '경로 · 시각 모름' 은 전체에서 이것만 뺀다('(기타)' 로 빠진 건이 사라지지 않게 — v2.589)
  for (const s of new Set([...recentN.keys(), ...rowsN.keys()])) {
    const n = Math.max(rowsN.get(s) || 0, recentN.get(s) || 0);
    s.failCount += n; s.seen += n; rejectsPlaced += n;
  }
  const ambiguous = new Map(); // base → { base, edges, routes:Set, count } — 태그 없이 같은 주소를 쓰는 엣지 여럿
  for (const o of p.outbound?.rows || []) {
    const path = t(o.path);
    if (!path.startsWith('/api/collector/')) continue; // 이 노드가 중앙일 때 의미 있는 방향만
    const base = t(o.base) || t(o.origin); // 구버전 행(base 없음)은 origin 으로만 맞춘다
    const tagged = t(o.tag) ? alias.get(norm(o.tag)) : null;
    const cands = (t(o.base) ? byBase.get(base) : byOriginAll.get(base)) || [];
    let e;
    if (tagged) e = tagged;
    else if (cands.length === 1) e = cands[0];
    else if (cands.length > 1) {
      // 어느 엣지의 호출인지 모른다 — 한쪽에 붙이면 거짓 상태가 된다. 붙이지 않고 개수로 밝힌다.
      const a = ambiguous.get(base) || { base, edges: cands, routes: new Set(), count: 0 };
      a.routes.add(path); a.count += (Number(o.count) || 0);
      ambiguous.set(base, a);
      continue;
    } else e = edgeOf(originOf(base) || t(o.origin) || '(알 수 없는 주소)'); // 노드 이름은 origin 만(경로에 비밀이 실릴 수 있다)
    const s = slot(e, ensureRoute('collector', o.method || 'GET', path.slice('/api/collector'.length)));
    note(s, true, N(o.lastOkAt), N(o.lastFailAt), o.lastError); // 중앙이 등록부 주소로 건 호출 — 이름을 주장받지 않는다
    s.count += N(o.count); s.failCount += N(o.failCount);
    s.seen += Math.max(N(o.count), N(o.failCount)); // count 가 실패를 포함한다(outboundStats) — 더하지 않는다
    s.bytes = N(o.lastBytes) || s.bytes;
  }

  // ── 판정 ──
  const links = [];
  const unauthRows = [];
  for (const s of acc.values()) {
    if (s.edge === UNAUTH_EDGE_ID) {
      // 인증 실패는 경로 상태·엣지 합계에 넣지 않는다 — 실제 엣지의 선을 빨갛게 만들면 거짓 장애다(v2.589).
      const route = routeBy.get(s.route);
      unauthRows.push({ route: s.route, side: route?.side || '', method: route?.method || '', path: route?.path || '',
        count: s.seen, lastAt: Math.max(s.u.okAt, s.u.failAt, s.v.okAt, s.v.failAt), reason: s.u.reason || s.v.reason });
      continue;
    }
    const hasV = !!(s.v.okAt || s.v.failAt);
    const ev = hasV ? s.v : s.u; // 검증된 근거가 있으면 그것만으로 판정한다
    const intervalMs = hasV ? s.intervalMsV : s.intervalMs; // 판정에 쓴 근거와 같은 쪽의 간격(반증 D1) — 화면의 '간격' 칸도 이 값이다
    const state = linkState({ okAt: ev.okAt, failAt: ev.failAt, intervalMs, now });
    if (!state) continue;
    links.push({ edge: s.edge, route: s.route, okAt: ev.okAt, failAt: ev.failAt, count: s.count, failCount: s.failCount, seen: s.seen,
      bytes: s.bytes, intervalMs,
      // 사유는 **지금 실패일 때만** — 예전에는 거부 사유가 뒤의 성공 뒤에도 남아 '정상' 연결 옆에 실렸다(GET 은 실패일 때만 실었다 — 방향마다 달랐다).
      reason: state === 'fail' ? ev.reason : '',
      unverified: !hasV, state, lastAt: Math.max(ev.okAt, ev.failAt) });
  }
  unauthRows.sort((a, b) => b.lastAt - a.lastAt || b.count - a.count);
  // otherCount — 경로 종류 상한을 넘어 경로를 가르지 못한 인증 실패 POST. 묶음 건수(count)에는 들어 있고 routes[] 에는 없다.
  const unauth = unauthRows.length || unauthOther
    ? { key: PULL_UNAUTH_KEY, reason: 'unauth-bucket', count: unauthRows.reduce((a, r) => a + r.count, 0) + unauthOther,
      lastAt: unauthRows[0]?.lastAt || null, routes: unauthRows, otherCount: unauthOther }
    : null;
  links.sort((a, b) => (a.edge < b.edge ? -1 : a.edge > b.edge ? 1 : a.route < b.route ? -1 : 1));

  // ── 주장만 한 연결(claimed · 반증 D3) ──
  //   개별 토큰으로 확인된 엣지(= 그 엣지가 보낸 요청 중 검증된 근거가 있는 연결이 하나라도 있다)에 붙은 **미검증 연결**은, 공유 토큰을 가진 누군가가
  //   그 이름을 주장한 기록이다 — 그 엣지의 것인지 모른다. 연결 판정(위)은 이미 갈랐지만 엣지 합계는 가르지 않아, 공유 토큰 요청이 검증된 엣지의 카드를
  //   '실패 N' 으로 만들었다(재현 — 그 엣지가 쓰지 않는 경로로 실패를 내면 된다). 그런 연결은 표지(`claimed`)를 달고 엣지 합계 · 마지막 시각에서 빼
  //   따로 센다(`edges[].claimed` · `claimedFail`). 화면의 방향 요약 · 카드 시각도 이 표지로 뺀다(web dataFlowLayout edgeDirections · dataFlowText edgeLasts).
  //   ⚠ '검증됨' 을 중앙 → 엣지 호출(등록부 주소로 건 호출)까지 넓히지 말 것 — 공유 토큰만 쓰는 설치는 그 호출만 검증됨이고 엣지의 push · pull 은 전부 미검증이다.
  //     그것까지 빼면 그런 엣지의 실제 실패가 카드에서 사라진다. 기준은 **엣지가 보낸 요청**(중앙 수신 쪽 경로)의 검증된 근거다.
  //   경로 상태 · 전체 합계(totals)는 그대로 전 연결을 센다 — 공유 토큰 보유자는 이름을 지어내 미등록 엣지의 연결도 만들 수 있어, 거기서 빼도 막지 못한다(연결마다 '이름 미검증' 을 밝힌다).
  const tokenEdges = new Set();
  for (const l of links) if (!l.unverified && routeBy.get(l.route)?.side === 'central') tokenEdges.add(l.edge);
  for (const l of links) if (l.unverified && tokenEdges.has(l.edge)) l.claimed = true;

  const zero = () => ({ ok: 0, stale: 0, fail: 0 });
  const routeState = new Map(routes.map((r) => [r.id, zero()]));
  const edgeState = new Map([...edges.keys()].map((k) => [k, { ...zero(), used: 0, lastAt: 0, claimed: 0, claimedFail: 0 }]));
  for (const l of links) {
    routeState.get(l.route)[l.state]++;
    const es = edgeState.get(l.edge);
    if (l.claimed) { es.claimed++; if (l.state === 'fail') es.claimedFail++; continue; }
    es[l.state]++; es.used++; es.lastAt = Math.max(es.lastAt, l.lastAt);
  }
  const routesOut = routes.map((r) => {
    const s = routeState.get(r.id);
    const any = s.ok + s.stale + s.fail;
    return { ...r, ...s, state: !any ? 'none' : s.fail ? 'fail' : s.stale ? 'stale' : 'ok' };
  });
  const catDefs = [...CATS.map((c) => ({ id: c.id, label: c.label }))];
  if (routesOut.some((r) => r.cat === 'other')) catDefs.push({ id: 'other', label: '분류 안 됨' });
  const cats = catDefs.map((c) => {
    const rs = routesOut.filter((r) => r.cat === c.id);
    return { ...c, routes: rs.length,
      ok: rs.reduce((a, r) => a + r.ok, 0), stale: rs.reduce((a, r) => a + r.stale, 0), fail: rs.reduce((a, r) => a + r.fail, 0),
      none: rs.filter((r) => r.state === 'none').length };
  }).filter((c) => c.routes > 0);
  const order = new Map(catDefs.map((c, i) => [c.id, i]));
  routesOut.sort((a, b) => (order.get(a.cat) - order.get(b.cat)) || (KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind)) || (a.path < b.path ? -1 : 1));

  const edgesOut = [...edges.values()].map((e) => ({ ...e, ...edgeState.get(e.id) }))
    .sort((a, b) => (Number(b.registered) - Number(a.registered)) || (a.name < b.name ? -1 : 1));

  const recent = [...links].sort((a, b) => b.lastAt - a.lastAt).slice(0, RECENT_MAX);
  const totals = links.reduce((a, l) => { a[l.state]++; return a; }, { ok: 0, stale: 0, fail: 0 });
  totals.links = links.length;
  totals.routesNone = routesOut.filter((r) => r.state === 'none').length;
  totals.routes = routesOut.length;

  const sinceVals = [p.ingestSince, p.pulls?.since, p.outbound?.since].map(Number).filter((v) => v > 0);
  return {
    routes: routesOut, cats, edges: edgesOut, links, recent, totals, unauth,
    unmapped: routesOut.filter((r) => r.cat === 'other').map((r) => r.id),
    undeclared: extra,
    // v2.601(WEB2601-02): 같은 주소를 쓰는 엣지 여럿에 걸려 어느 엣지에도 붙이지 않은 중앙 → 엣지 기록.
    sharedUrl: [...ambiguous.values()].map((a) => ({ origin: originOf(a.base), edges: a.edges, routes: [...a.routes].sort(), count: a.count })),
    rejectsWithoutTime: Math.max(0, (p.rejects?.rows || []).reduce((a, r) => a + (Number(r.total) || 0), 0) - rejectsPlaced),
    // 기록기가 시작된 시각(≈ 중앙이 시작된 시각 — 요청 · 호출 기록기는 모듈이 로드될 때 시각을 든다). **가장 오래된 기록의 시각이 아니다**(반증 D5 —
    //   기록이 하나도 없어도 값이 있다). 화면은 '중앙이 시작된 뒤부터만 기록이 있다' 고만 말한다.
    since: sinceVals.length ? Math.min(...sinceVals) : null,
    rules: { staleFactor: STALE_FACTOR, staleMinMs: STALE_MIN_MS },
  };
}

/**
 * boardModel.js — 수집 흐름 관제판(`#/tools/data-flow/live`)의 자료 정리(순수).
 *
 * `GET /api/tools/data-flow` 응답 하나를 관제판이 그리는 모양으로 바꾼다. 시안: `docs/design/collect-flow-live/`(README 5 · 6절).
 * ⚠ **판정은 하지 않는다** — 상태 · 묶음 · 엣지 × 묶음의 가장 나쁜 상태 · 한도는 전부 서버(`server/src/dataflow/build.js`)가 준다.
 *   여기서 하는 것은 순서 정하기(나쁜 순 · 최신순)와 세기뿐이다.
 * ⚠ 주장만 한 연결(`claimed` — 공유 토큰이 확인된 엣지의 이름을 쓴 기록)은 그 엣지의 것인지 모른다 — 목록 · 확인 칸 · 최근 통신 · 흐르는 빛에
 *   넣지 않고 `claimed` · `claimedFail` 로 따로 센다(머리줄 합계 · 카드는 서버 합계 그대로라 들어 있다).
 */
import { numOrNull } from '../../../numOrNull.js';
import { edgeLasts, seenOf } from '../dataFlowText.js';

/** 최근 통신 줄 수 · 재생에 넣는 확인 필요 연결 수 · 카드 경로 줄 수 · 확인 칸 줄 수(시안의 자리 수 — 넘치는 수는 화면이 밝힌다). */
export const LOG_N = 7;
export const BAD_N = 6;
export const CARD_ROWS = 4;
export const ATTN_ROWS = 3;

/** 나쁜 순 — 카드의 줄 순서에만 쓴다(색 · 상태는 서버 값). */
const RANK = Object.freeze({ none: 0, skip: 1, ok: 2, stale: 3, fail: 4 });
const rankOf = (s) => RANK[s] ?? 0;
const KIND_ORDER = Object.freeze(['push', 'reply', 'pull', 'job', 'cpull', 'cpush']);
/** 자료가 중앙으로 오는 종류 — 빛점 · 화살의 방향. */
const UP_KINDS = new Set(['push', 'reply', 'cpull']);
/** ‘관측한 요청’ 의 네 줄. */
export const KIND_ROWS = Object.freeze([
  Object.freeze({ label: '자료 올림 · 회신', kinds: Object.freeze(['push', 'reply']) }),
  Object.freeze({ label: '설정·자료 가져감', kinds: Object.freeze(['pull']) }),
  Object.freeze({ label: '작업 인출', kinds: Object.freeze(['job']) }),
  Object.freeze({ label: '중앙 → 엣지', kinds: Object.freeze(['cpull', 'cpush']) }),
]);
/** 흐르는 빛 — 조회 한 번 사이에 연결 하나가 낼 수 있는 빛의 상한. */
const PULSE_MAX = 4;

const arr = (v) => (Array.isArray(v) ? v : []);
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const count = (v) => numOrNull(v) ?? 0; // 서버가 세어 준 정수(상태별 연결 수) — 칸이 없으면 0건

export const linkKey = (l) => `${l.edge}|${l.route}`;

/**
 * @param {object} data   /tools/data-flow 응답
 * @param {number} pollMs 화면의 조회 주기 — 흐르는 빛이 ‘조회 주기 안에 관측된 연결’ 을 가르는 창
 */
export function buildBoardModel(data, { pollMs }) {
  const d = data && typeof data === 'object' ? data : {};
  const gen = numOrNull(d.generatedAt);
  const G = arr(d.groups).map((g, i) => ({
    i, id: g.id, name: g.name, short: g.short, routes: count(g.routes), edgeSide: count(g.edgeSide), centralSide: count(g.centralSide),
    sub: arr(g.cats).map((c) => `${c.label} ${c.routes}`).join(' · '),
    ok: count(g.ok), stale: count(g.stale), fail: count(g.fail), skip: count(g.skip), none: count(g.none), rs: [], top: [],
  }));
  const gIdx = new Map(G.map((g) => [g.id, g.i]));

  // 경로 — 묶음 → 종류 → 이름 순. 눈금의 자리와 가닥 모양의 씨앗이 이 번호에서 나온다(조회마다 흔들리지 않는다 — 선언이 바뀔 때만 바뀐다).
  const routes = arr(d.routes).filter((r) => gIdx.has(r.group)).map((r) => ({
    id: r.id, g: gIdx.get(r.group), kind: r.kind, method: r.method, side: r.side, path: r.path, up: UP_KINDS.has(r.kind),
    state: r.state, ok: count(r.ok), stale: count(r.stale), fail: count(r.fail), skip: count(r.skip),
    edges: count(r.ok) + count(r.stale) + count(r.fail) + count(r.skip), fresh: 0, pulses: 0,
  })).sort((a, b) => (a.g - b.g) || (KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind)) || cmp(a.path, b.path) || cmp(a.method, b.method) || cmp(a.side, b.side));
  routes.forEach((r, i) => { r.i = i; G[r.g].rs.push(r); });
  const routeOf = new Map(routes.map((r) => [r.id, r]));

  // 엣지 — 응답 순서 그대로(등록된 것 먼저 · 이름순). 화면이 다시 정렬하지 않는다.
  const edges = arr(d.edges).map((e, i) => ({
    i, id: e.id, name: e.name || e.id, registered: !!e.registered, enabled: e.enabled !== false, used: count(e.used),
    ok: count(e.ok), stale: count(e.stale), fail: count(e.fail), skip: count(e.skip),
    gs: G.map((g) => e.groups?.[g.id]?.state || 'none'), gok: G.map((g) => count(e.groups?.[g.id]?.ok)),
    gfresh: G.map(() => 0), gpulses: G.map(() => 0), gup: G.map(() => 0), unverifiedAll: false, upAt: null,
    sharedUrlWith: arr(e.sharedUrlWith),
  }));
  const edgeOf = new Map(edges.map((e) => [e.id, e]));

  const links = [];
  const byEdge = new Map(edges.map((e) => [e.id, []]));
  let claimed = 0, claimedFail = 0;
  const seen = Object.fromEntries(KIND_ORDER.map((k) => [k, 0]));
  for (const l of arr(d.links)) {
    const r = routeOf.get(l.route), e = edgeOf.get(l.edge);
    if (!r || !e) continue;
    seen[r.kind] = (seen[r.kind] || 0) + (seenOf(l) ?? 0);
    if (l.claimed) { claimed += 1; if (l.state === 'fail') claimedFail += 1; continue; }
    const okAt = numOrNull(l.okAt) || null, failAt = numOrNull(l.failAt) || null;
    const period = numOrNull(l.periodMs);
    const x = { key: linkKey(l), r, e, g: r.g, state: l.state, okAt, failAt, at: l.state === 'fail' ? failAt : okAt, failCount: numOrNull(l.failCount),
      bytes: numOrNull(l.bytes), periodMs: period, boundMs: numOrNull(l.boundMs), reason: l.reason || '', unverified: !!l.unverified, fresh: false, pulses: 0 };
    x.fresh = l.state === 'ok' && okAt != null && gen != null && gen - okAt <= pollMs;
    if (x.fresh) {
      x.pulses = Math.max(1, Math.min(PULSE_MAX, period > 0 ? Math.round(pollMs / period) : 1));
      r.fresh += 1; r.pulses += x.pulses;
      e.gfresh[r.g] += 1; e.gpulses[r.g] += x.pulses; e.gup[r.g] += r.up ? x.pulses : -x.pulses;
    }
    links.push(x); byEdge.get(e.id).push(l);
  }
  for (const e of edges) {
    const own = byEdge.get(e.id);
    e.unverifiedAll = own.length > 0 && own.every((l) => l.unverified);
    e.upAt = edgeLasts(e.id, own, routeOf).up || null; // 자료 올림 · 회신의 마지막 성공 — 기존 지도의 ‘↑ 올림’ 과 같은 값
  }
  for (const g of G) g.top = [...g.rs].sort((a, b) => (rankOf(b.state) - rankOf(a.state)) || (b.edges - a.edges) || cmp(a.path, b.path) || cmp(a.method, b.method) || cmp(a.side, b.side));

  // 확인이 필요한 연결 — 실패 → 낡음, 그 안에서 마지막 성공이 오래된 것부터(한 번도 성공하지 못한 것이 맨 앞).
  const okOr0 = (l) => l.okAt ?? 0;
  const bad = links.filter((l) => l.state === 'fail' || l.state === 'stale').sort((a, b) => (rankOf(b.state) - rankOf(a.state)) || (okOr0(a) - okOr0(b)) || cmp(a.key, b.key));
  // 최근 통신 — 연결마다 마지막 1건, 최신순. 작업 인출은 뺀 개수를 밝힌다(몇 초마다 도는 확인이라 표를 다 채운다).
  const nonJob = links.filter((l) => l.r.kind !== 'job').sort((a, b) => ((b.at ?? 0) - (a.at ?? 0)) || cmp(a.key, b.key));

  const tot = d.totals || {};
  const shared = arr(d.sharedUrl);
  return {
    ready: G.length > 0 && routes.length > 0,
    G, routes, edges, links, byKey: new Map(links.map((l) => [l.key, l])),
    bad, badTop: bad.slice(0, BAD_N), recent: nonJob.slice(0, LOG_N), dataLinks: nonJob.length, jobLinks: links.length - nonJob.length,
    claimed, claimedFail,
    // 같은 주소를 쓰는 엣지들의 중앙 호출 — 어느 엣지의 것인지 몰라 서버가 선에 넣지 않은 것(기존 지도의 sharedUrlNote 와 같은 자료)
    shared: { edges: new Set(shared.flatMap((x) => arr(x?.edges))).size, count: shared.reduce((a, x) => a + count(x?.count), 0) },
    totals: { ok: count(tot.ok), stale: count(tot.stale), fail: count(tot.fail), skip: count(tot.skip), links: count(tot.links) },
    noEdge: edges.filter((e) => !e.used).length,
    kinds: KIND_ROWS.map((k) => ({ label: k.label, kinds: k.kinds, n: k.kinds.reduce((a, x) => a + (seen[x] || 0), 0) })),
    generatedAt: gen, since: numOrNull(d.since) || null, staleMinMs: numOrNull(d.rules?.staleMinMs),
    unauthAt: d.unauth ? (numOrNull(d.unauth.lastAt) || null) : null, unauth: !!d.unauth,
    rejectsWithoutTime: count(d.rejectsWithoutTime), undeclared: arr(d.undeclared).length, registryUnreadable: !!d.registryUnreadable, pollMs,
  };
}

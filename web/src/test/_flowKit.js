/**
 * 관제판 시험 재료 — **서버의 실제 판정 코드**(server/src/dataflow/build.js)에 기록을 넣어 응답을 만든다.
 * 손으로 만든 응답으로만 시험하면 서버가 칸 이름을 바꿔도 화면 시험은 녹색이다(칸이 없으면 0 · 빈 값으로 보인다).
 */
import { buildDataFlow } from '../../../server/src/dataflow/build.js';
import { CADENCE } from '../../../server/src/dataflow/cadence.js';

export const M = 60_000, H = 60 * M;
/** 기준 시각 — 실제 시각에서 정시 경계로 떨어뜨린다(고정 epoch · Date.now() 직접은 둘 다 깨진다). */
export const NOW = Math.floor(Date.now() / H) * H + 7 * M;
export const ROUTES = Object.keys(CADENCE).map((id) => { const [, side, method, path] = /^(central|collector):(\S+) (.*)$/.exec(id); return { side, method, path }; });
export const POLL = 15_000;

/** 엣지 n 곳 — 이름순이 곧 번호순. */
export const collectors = (n, over = {}) => Array.from({ length: n }, (_, i) => { const id = `e${String(i + 1).padStart(2, '0')}`; return { id, name: `Edge-${id}`, url: `https://${id}.example`, enabled: true, ...(over[id] || {}) }; });

/**
 * @param o.push [{ e, ep, ago, bytes, n, v }]          엣지 → 중앙 POST 성공
 * @param o.pull [{ e, ep, ago, failAgo, status, n, failN, v }]  엣지 → 중앙 GET
 * @param o.out  [{ e, m, path, ago, failAgo, err, n, failN, bytes }] 중앙 → 엣지
 * @param o.rej  [{ e, ep, ago, n, reason, v }]         거부된 POST
 */
export function flow(o = {}) {
  const now = o.now ?? NOW, at = (ago) => (ago == null ? 0 : now - ago);
  const rows = (xs, make) => { const by = new Map(); for (const x of xs || []) { if (!by.has(x.e)) by.set(x.e, []); by.get(x.e).push(x); } return [...by].map(([e, list]) => make(e, list)); };
  const p = {
    now, routes: o.routes || ROUTES, collectors: o.collectors || collectors(3), ingestSince: o.since === undefined ? now - 3 * 24 * H : o.since,
    ingest: { rows: rows(o.push, (agent, xs) => ({ agent, verified: xs.every((x) => x.v !== false), byEndpoint: xs.map((x) => ({ endpoint: x.ep, count: x.n ?? 5, lastAt: at(x.ago), lastBytes: x.bytes ?? 1024, lastVerifiedAt: x.v === false ? 0 : at(x.ago) })) })) },
    pulls: { rows: rows(o.pull, (agent, xs) => ({ agent, verified: xs.every((x) => x.v !== false), byEndpoint: xs.map((x) => ({ endpoint: x.ep, count: x.n ?? 5, failCount: x.failN ?? (x.failAgo == null ? 0 : 1), lastOkAt: at(x.ago), lastFailAt: at(x.failAgo), lastStatus: x.status ?? 200,
      lastVerifiedOkAt: x.v === false ? 0 : at(x.ago), lastVerifiedFailAt: x.v === false ? 0 : at(x.failAgo), lastVerifiedFailStatus: x.status ?? 0 })) })) },
    rejects: { recent: [], rows: rows(o.rej, (agent, xs) => ({ agent, total: xs.reduce((a, x) => a + (x.n ?? 1), 0), byEndpoint: Object.fromEntries(xs.map((x) => [x.ep, x.n ?? 1])),
      lastByEndpoint: Object.fromEntries(xs.map((x) => [x.ep, { at: at(x.ago), reason: x.reason || '거부', ...(x.v ? { verified: { at: at(x.ago), reason: x.reason || '거부' } } : {}) }])) })) },
    outbound: o.outbound || { rows: (o.out || []).map((x) => ({ tag: x.e, base: `https://${x.e}.example`, method: x.m || 'GET', path: `/api/collector${x.path}`, count: x.n ?? 5, failCount: x.failN ?? (x.failAgo == null ? 0 : 1),
      lastOkAt: at(x.ago), lastFailAt: at(x.failAgo), lastError: x.err || '', lastBytes: x.bytes ?? 2048 })) },
    settingPeriod: o.settingPeriod,
  };
  return { ...buildDataFlow(p), generatedAt: now, ...(o.extra || {}) };
}

/** 흔한 한 판 — 엣지 n 곳이 정상으로 올리고 당긴다. 실패 1(e02 /export) · 낡음 1(e03 /storage-data). 판정 안 함은 없다(필요하면 over.out 에 `/edge-log`). */
export function usual(n = 3, over = {}) {
  const cs = collectors(n, over.edges);
  const push = [], pull = [], out = [];
  cs.forEach((c, i) => {
    push.push({ e: c.id, ep: '/inventory', ago: 5000 + i * 100, bytes: 4096 }, { e: c.id, ep: '/fleet', ago: 8000 + i * 100, bytes: 2048 }, { e: c.id, ep: '/storage-data', ago: c.id === 'e03' ? 47 * M : 40_000 + i * 100 });
    pull.push({ e: c.id, ep: '/capture-jobs', ago: 1000 + i * 10, n: 100 }, { e: c.id, ep: '/users-config', ago: 30_000 + i * 100, n: 7 });
    out.push(c.id === 'e02' ? { e: c.id, path: '/export', ago: 4 * M, failAgo: 48_000, err: 'HTTP 504', failN: 4, n: 20 } : { e: c.id, path: '/export', ago: 20_000 + i * 100, n: 20 });
  });
  return flow({ collectors: cs, push: [...push, ...(over.push || [])], pull: [...pull, ...(over.pull || [])], out: [...out, ...(over.out || [])], rej: over.rej, extra: over.extra, since: over.since, now: over.now });
}

/* 재 온 상자(boardFit.js measureBoard 의 결과와 같은 모양) — 좌표 · 글자 시험이 함께 쓴다. */
export const box = (x, y, w, h) => ({ x, y, w, h });
/** 1440 판과 비슷한 상자. */
export const wide = (n, o = {}) => ({ w: 1416, h: 572, narrow: false, rail: box(646, 0, 54, 572), spine: box(862, 0, 20, 572), listBox: box(1044, 0, 372, 572), lsTop: 40, bannerH: 0, hasBody: true,
  ports: Array.from({ length: 6 }, (_, i) => box(646, i * 96, 54, 92)), rows: Array.from({ length: n }, (_, i) => box(1045, 41 + i * (520 / n), 370, 520 / n)), ...o });
export const narrow = (n) => ({ w: 376, h: 1400, narrow: true, rail: box(0, 260, 376, 38), spine: box(0, 378, 376, 20), listBox: box(0, 470, 376, 700), lsTop: 40, bannerH: 0, hasBody: true,
  ports: Array.from({ length: 6 }, (_, i) => box(i * 63, 260, 60, 38)), rows: Array.from({ length: n }, (_, i) => box(1, 510 + i * 22, 374, 22)) });

/** 관제판 자료 정리 — 서버의 실제 판정 결과를 넣어, 세는 것 · 순서 · 빼는 것이 서버의 말과 어긋나지 않는지 본다. */
import { describe, it, expect } from 'vitest';
import { flow, usual, collectors, NOW, M, POLL, ROUTES } from '../../../test/_flowKit.js';
import { buildBoardModel, LOG_N, BAD_N, linkKey } from './boardModel.js';

const model = (d) => buildBoardModel(d, { pollMs: POLL });

describe('buildBoardModel', () => {
  it('전제 — 시험 재료에 네 상태가 다 있다', () => {
    const d = usual(4, { out: [{ e: 'e01', m: 'GET', path: '/token-check', ago: 5 * M }] });
    expect(d.totals.fail).toBe(1); expect(d.totals.stale).toBe(1); expect(d.totals.skip).toBeGreaterThan(0); expect(d.totals.ok).toBeGreaterThan(10);
  });
  it('묶음 여섯 · 경로 수의 합이 선언한 경로 전부다(버린 경로가 없다)', () => {
    const m = model(usual());
    expect(m.G.map((g) => g.short)).toEqual(['vCenter', '서버', '스토리지', '스위치', '운영', '감시']);
    expect(m.routes).toHaveLength(ROUTES.length);
    expect(m.G.reduce((a, g) => a + g.routes, 0)).toBe(ROUTES.length);
    for (const g of m.G) { expect(g.rs).toHaveLength(g.routes); expect(g.edgeSide + g.centralSide).toBe(g.routes); }
  });
  it('묶음의 상태별 수는 합계와 같고, 그 묶음 경로들의 합과도 같다', () => {
    const m = model(usual(5));
    for (const k of ['ok', 'stale', 'fail', 'skip']) {
      expect(m.G.reduce((a, g) => a + g[k], 0)).toBe(m.totals[k]);
      for (const g of m.G) expect(g.rs.reduce((a, r) => a + r[k], 0)).toBe(g[k]);
    }
  });
  it('경로 번호는 상태가 바뀌어도 그대로다(가닥이 조회마다 흔들리지 않는다)', () => {
    const a = model(usual()), b = model(flow({}));
    expect(b.routes.map((r) => r.id)).toEqual(a.routes.map((r) => r.id));
    expect(a.routes.every((r, i) => r.i === i)).toBe(true);
    for (let i = 1; i < a.routes.length; i++) expect(a.routes[i].g).toBeGreaterThanOrEqual(a.routes[i - 1].g);
  });
  it('엣지는 응답의 순서 그대로 — 화면이 다시 정렬하지 않는다', () => {
    const d = usual(6);
    expect(model(d).edges.map((e) => e.id)).toEqual(d.edges.map((e) => e.id));
  });
  it('카드의 줄은 나쁜 순 — 실패 · 낡음이 앞, 기록 없음이 맨 뒤', () => {
    const m = model(usual());
    expect(m.G[0].top[0].path).toBe('/export'); expect(m.G[2].top[0].path).toBe('/storage-data');
    const rank = { fail: 4, stale: 3, ok: 2, skip: 1, none: 0 };
    for (const g of m.G) for (let i = 1; i < g.top.length; i++) expect(rank[g.top[i].state]).toBeLessThanOrEqual(rank[g.top[i - 1].state]);
  });
  it('쓴 엣지가 적어도 실패한 경로가 앞이다 · 같은 상태면 쓴 엣지가 많은 순', () => {
    const m = model(flow({ push: ['e01', 'e02', 'e03'].flatMap((e) => [{ e, ep: '/fleet', ago: 10 }]).concat([{ e: 'e01', ep: '/inventory', ago: 10 }, { e: 'e01', ep: '/capacity-report', ago: 90 * M }]) }));
    expect(m.G[0].top.slice(0, 3).map((r) => `${r.path} ${r.state} ${r.edges}`)).toEqual(['/capacity-report stale 1', '/fleet ok 3', '/inventory ok 1']);
  });
  it('확인이 필요한 연결 — 실패가 낡음보다 앞, 그 안에서는 마지막 성공이 오래된 것 · 한 번도 성공하지 못한 것이 맨 앞', () => {
    const m = model(flow({ push: [{ e: 'e01', ep: '/inventory', ago: 90 * M }, { e: 'e02', ep: '/inventory', ago: 50 * M }],
      out: [{ e: 'e01', path: '/export', ago: 4 * M, failAgo: M }, { e: 'e02', path: '/export', ago: null, failAgo: M }, { e: 'e03', path: '/export', ago: 9 * M, failAgo: M }] }));
    expect(m.bad.map((l) => `${l.state} ${l.e.id}`)).toEqual(['fail e02', 'fail e03', 'fail e01', 'stale e01', 'stale e02']);
  });
  it('확인이 필요한 연결의 시각은 실패면 실패 시각, 그 밖은 마지막 성공', () => {
    const m = model(usual());
    const f = m.bad[0]; expect(f.state).toBe('fail'); expect(f.at).toBe(NOW - 48_000); expect(f.okAt).toBe(NOW - 4 * M);
    const s = m.bad[1]; expect(s.state).toBe('stale'); expect(s.at).toBe(NOW - 47 * M);
  });
  it('재생에 넣는 확인 필요 연결은 앞에서 정한 수까지지만 전체 수는 잃지 않는다', () => {
    const n = BAD_N + 5;
    const m = model(flow({ collectors: collectors(n), out: collectors(n).map((c) => ({ e: c.id, path: '/export', failAgo: M })) }));
    expect(m.badTop).toHaveLength(BAD_N); expect(m.bad).toHaveLength(n);
  });
  it('최근 통신 — 작업 인출을 뺀 최신순, 뺀 수를 따로 센다', () => {
    const m = model(usual(4));
    expect(m.recent).toHaveLength(LOG_N);
    expect(m.recent.some((l) => l.r.kind === 'job')).toBe(false);
    for (let i = 1; i < m.recent.length; i++) expect(m.recent[i].at).toBeLessThanOrEqual(m.recent[i - 1].at);
    expect(m.jobLinks).toBe(4); expect(m.dataLinks + m.jobLinks).toBe(m.links.length);
  });
  it('주장만 한 연결은 목록 · 확인 칸 · 최근 통신에 넣지 않고 따로 센다(합계에는 서버 값대로 들어 있다)', () => {
    const d = usual(3, { rej: [{ e: 'e01', ep: '/part-faults', ago: 2000, reason: '공유 토큰' }] });
    const c = d.links.filter((l) => l.claimed);
    expect(c).toHaveLength(1); expect(c[0].state).toBe('fail'); // 전제
    const m = model(d);
    expect(m.claimed).toBe(1); expect(m.claimedFail).toBe(1);
    expect(m.byKey.has(linkKey(c[0]))).toBe(false);
    expect([...m.bad, ...m.recent].some((l) => l.key === linkKey(c[0]))).toBe(false);
    expect(m.totals.fail).toBe(2); expect(m.edges.find((e) => e.id === 'e01').fail).toBe(0);
  });
  it('이름 미검증 꼬리표 — 그 엣지의 연결이 전부 미검증일 때만', () => {
    const m = model(flow({ push: [{ e: 'e01', ep: '/inventory', ago: 5000, v: false }, { e: 'e02', ep: '/inventory', ago: 5000 }] }));
    const mixed = model(flow({ push: [{ e: 'e01', ep: '/inventory', ago: 5000, v: false }], out: [{ e: 'e01', path: '/export', ago: 5000 }] }));
    expect(mixed.edges[0].unverifiedAll).toBe(false); expect(mixed.links.filter((l) => l.unverified)).toHaveLength(1);
    expect(m.edges.find((e) => e.id === 'e01').unverifiedAll).toBe(true);
    expect(m.edges.find((e) => e.id === 'e02').unverifiedAll).toBe(false);
    expect(m.edges.find((e) => e.id === 'e03').unverifiedAll).toBe(false); // 연결이 없으면 ‘전부 미검증’ 이라 하지 않는다
  });
  it('흐르는 빛 — 조회 주기 안에 관측된 정상 연결만, 관측되지 않은 것은 0', () => {
    const m = model(flow({ push: [{ e: 'e01', ep: '/inventory', ago: POLL }, { e: 'e02', ep: '/inventory', ago: POLL + 1 }], out: [{ e: 'e03', path: '/export', ago: null, failAgo: 1000 }] }));
    const inv = m.routes.find((r) => r.id === 'central:POST /inventory');
    expect(inv.fresh).toBe(1);
    expect(m.links.filter((l) => l.fresh).map((l) => l.e.id)).toEqual(['e01']);
    expect(m.edges.find((e) => e.id === 'e01').gfresh[0]).toBe(1); expect(m.edges.find((e) => e.id === 'e02').gfresh[0]).toBe(0);
  });
  it('흐르는 빛 — 실패한 연결과 판정하지 않은 연결은 방금 관측됐어도 넣지 않는다', () => {
    const m = model(flow({ out: [{ e: 'e01', path: '/export', ago: 5000, failAgo: 1000 }, { e: 'e02', path: '/token-check', ago: 1000 }] }));
    expect(m.links.map((l) => l.state).sort()).toEqual(['fail', 'skip']); expect(m.links.every((l) => !l.fresh)).toBe(true); expect(m.routes.every((r) => r.pulses === 0)).toBe(true);
  });
  it('빛의 수 — 주기가 짧으면 여럿이되 상한이 있다', () => {
    const one = model(flow({ push: [{ e: 'e01', ep: '/inventory', ago: 1000 }] })).links[0]; expect(one.pulses).toBe(1);
    const d = flow({ pull: [{ e: 'e01', ep: '/capture-jobs', ago: 1000 }] }); d.links[0].periodMs = 1000;
    expect(model(d).links[0].pulses).toBe(4);
  });
  it('관측한 요청 — 네 줄의 합이 연결에서 관측한 요청 수의 합이다(실패를 두 번 세지 않는다)', () => {
    const d = usual(3);
    const m = model(d);
    expect(m.kinds.reduce((a, k) => a + k.n, 0)).toBe(d.links.reduce((a, l) => a + l.seen, 0));
    expect(m.kinds.map((k) => k.n)).toEqual([3 * 3 * 5, 3 * 7, 3 * 100, 3 * 20]);
  });
  it('↑ 올림은 자료 올림 · 회신의 마지막 성공이다 — 설정을 가져간 시각이 섞이지 않는다', () => {
    const m = model(flow({ push: [{ e: 'e01', ep: '/inventory', ago: 3 * M }], pull: [{ e: 'e01', ep: '/users-config', ago: 1000 }, { e: 'e02', ep: '/users-config', ago: 1000 }] }));
    expect(m.edges.find((e) => e.id === 'e01').upAt).toBe(NOW - 3 * M);
    expect(m.edges.find((e) => e.id === 'e02').upAt).toBe(null);
  });
  it('비활성은 서버가 그렇다고 한 엣지만 — 칸이 없으면 비활성이라 하지 않는다', () => {
    const d = flow({ collectors: collectors(3, { e02: { enabled: false } }) }); delete d.edges[2].enabled;
    expect(model(d).edges.map((e) => e.enabled)).toEqual([true, false, true]);
  });
  it('기록 없는 엣지 — 쓴 연결이 하나도 없는 엣지 수', () => {
    expect(model(usual(3)).noEdge).toBe(0); expect(model(flow({ push: [{ e: 'e01', ep: '/inventory', ago: 1000 }] })).noEdge).toBe(2);
  });
  it('빈 응답 · 모르는 칸 · 묶음 없는 옛 응답에서 죽지 않고 ‘그릴 수 없음’ 이다', () => {
    for (const d of [null, undefined, {}, { groups: null, routes: 'x', edges: {}, links: [{}] }]) { const m = model(d); expect(m.ready).toBe(false); expect(m.bad).toEqual([]); expect(m.generatedAt).toBe(null); }
    const old = usual(); delete old.groups;
    expect(model(old).ready).toBe(false);
  });
});
describe('주소 공유', () => {
  it('선에 넣지 못한 호출의 수와 그 엣지 수를 센다 · 자료가 없으면 0', () => {
    const m = (sharedUrl) => buildBoardModel({ ...usual(3), sharedUrl }, { pollMs: POLL }).shared;
    expect(m([{ edges: ['e01', 'e02'], count: 5 }, { edges: ['e02', 'e03'], count: 7 }])).toEqual({ edges: 3, count: 12 }); expect(m(undefined)).toEqual({ edges: 0, count: 0 }); expect(m([null, { edges: null, count: null }])).toEqual({ edges: 0, count: 0 });
  });
});

/** 차례로 비추기 — 자료가 조회마다 바뀌어도 비추는 연결 · 고정 · 멈춤이 제멋대로 바뀌지 않는지 본다. */
import { describe, it, expect } from 'vitest';
import { flow, usual, collectors, POLL, M } from '../../../test/_flowKit.js';
import { buildBoardModel, linkKey } from './boardModel.js';
import { initialPlay, playItems, currentOf, moveBy, holdCurrent, stepBy, togglePause, togglePin, trailOf, TRAIL_MAX } from './boardPlay.js';

const model = (d) => buildBoardModel(d, { pollMs: POLL });
const cur = (p, m) => currentOf(p, m, playItems(m));

describe('재생 목록', () => {
  it('확인이 필요한 연결 다음에 최근 통신 — 같은 연결을 두 번 넣지 않는다', () => {
    const m = model(flow({ push: [{ e: 'e01', ep: '/inventory', ago: 1000 }, { e: 'e02', ep: '/inventory', ago: 50 * M }], out: [{ e: 'e03', path: '/export', failAgo: 500 }] }));
    const items = playItems(m);
    expect(items.map((l) => l.state)).toEqual(['fail', 'stale', 'ok']);
    expect(new Set(items.map((l) => l.key)).size).toBe(items.length);
  });
});
describe('걸음', () => {
  const m = model(usual(4));
  const n = playItems(m).length;
  it('처음은 첫 연결 · 앞으로 끝까지 가면 처음으로 · 뒤로 가면 끝으로', () => {
    expect(cur(initialPlay, m).at).toBe(0);
    let p = initialPlay; for (let i = 0; i < n; i++) p = moveBy(p, m, 1);
    expect(cur(p, m).at).toBe(0); expect(p.tick).toBe(n);
    expect(cur(moveBy(initialPlay, m, -1), m).at).toBe(n - 1);
  });
  it('지나온 연결을 최신부터 기억한다(상한 · 중복 없음)', () => {
    let p = initialPlay; for (let i = 0; i < n * 3; i++) p = moveBy(p, m, 1);
    expect(p.trail.length).toBeLessThanOrEqual(TRAIL_MAX); expect(new Set(p.trail).size).toBe(p.trail.length);
    expect(p.trail[0]).toBe(playItems(m)[n - 1].key);
    const big = model(flow({ collectors: collectors(8), push: collectors(8).map((c) => ({ e: c.id, ep: '/inventory', ago: 10 })), out: collectors(8).map((c) => ({ e: c.id, path: '/export', failAgo: 5000 })) }));
    const N = playItems(big).length; expect(N).toBeGreaterThan(TRAIL_MAX); // 전제 — 차례가 상한보다 길다
    let q = initialPlay; for (let i = 0; i < N * 2; i++) q = moveBy(q, big, 1); expect(q.trail).toHaveLength(TRAIL_MAX);
  });
  it('한 걸음 도중 새 자료가 와서 자리가 밀려도 비추는 연결은 그대로다', () => {
    let p = initialPlay; for (let i = 0; i < 3; i++) p = moveBy(p, m, 1);
    const key = cur(p, m).cur.key;
    const m2 = model(usual(4, { out: [{ e: 'e04', m: 'POST', path: '/bmstor-collect', failAgo: 100, err: 'x' }] })); // 새 실패가 맨 앞에 끼어든다
    const c = cur(p, m2);
    expect(c.cur.key).toBe(key); expect(c.at).toBe(4);
    expect(cur(moveBy(p, m2, 1), m2).at).toBe(5);
  });
  it('비추던 연결이 차례 밖으로 밀려나면 그 연결을 계속 비추되 자리는 없다고 한다', () => {
    let p = initialPlay; for (let i = 0; i < 3; i++) p = moveBy(p, m, 1);
    const held = cur(p, m).cur;
    const m2 = model(usual(4, { push: ['/part-faults', '/link-check', '/curuser', '/cvp-data', '/pdu-data', '/veeam-data', '/bm-maint', '/sanswitch-data'].map((ep, i) => ({ e: 'e01', ep, ago: 10 + i })) }));
    expect(playItems(m2).some((l) => l.key === held.key)).toBe(false); // 전제
    const c = cur(p, m2); expect(c.cur.key).toBe(held.key); expect(c.at).toBe(-1);
  });
  it('비추던 연결이 자료에서 사라지면 그 자리의 연결로 간다 · 비출 것이 없으면 없음', () => {
    let p = initialPlay; for (let i = 0; i < 3; i++) p = moveBy(p, m, 1);
    const m2 = model(flow({ push: [{ e: 'e01', ep: '/inventory', ago: 1000 }] }));
    expect(cur(p, m2).cur.r.path).toBe('/inventory');
    const m0 = model(flow({})); expect(cur(p, m0)).toEqual({ cur: null, at: -1, pinned: false, stalePin: false });
    expect(moveBy(p, m0, 1)).toBe(p);
  });
});
describe('걸음이 없는 동안(멈춤 · 움직임 줄이기)에도 비추는 연결을 붙든다', () => {
  const m = model(usual(4)), m2 = model(usual(4, { out: [{ e: 'e01', m: 'POST', path: '/bmstor-collect', failAgo: 100, err: 'x' }] }));
  it('첫 화면의 연결 — 새 실패가 맨 앞에 끼어들어도 그대로다', () => {
    expect(cur(initialPlay, m2).cur).not.toBe(undefined); expect(cur(initialPlay, m2).cur.key).not.toBe(cur(initialPlay, m).cur.key); // 전제 — 자리로만 고르면 바뀐다
    const p = holdCurrent(initialPlay, m); expect(p.key).toBe(playItems(m)[0].key); expect(cur(p, m2).cur.key).toBe(p.key);
  });
  it('이미 붙들었거나 고정했거나 비출 것이 없으면 같은 객체다(다시 그리지 않는다)', () => {
    const p = holdCurrent(initialPlay, m); expect(holdCurrent(p, m)).toBe(p); const q = togglePin(p, m.bad[1].key); expect(holdCurrent(q, m)).toBe(q); expect(holdCurrent(initialPlay, model(flow({})))).toBe(initialPlay);
  });
  it('비추던 연결이 사라지면 그 자리의 연결을 새로 붙든다 — 처음 자리가 아니다', () => {
    let p = initialPlay; for (let i = 0; i < 2; i++) p = moveBy(p, m, 1); const gone = model({ ...usual(4), links: usual(4).links.filter((l) => linkKey(l) !== p.key) });
    expect(gone.byKey.has(p.key)).toBe(false); const h = holdCurrent(p, gone); expect(h.idx).toBe(2); expect(h.key).toBe(playItems(gone)[2].key); expect(h.key).not.toBe(playItems(gone)[0].key);
    const few = model(flow({ push: [{ e: 'e01', ep: '/inventory', ago: 5 }, { e: 'e02', ep: '/fleet', ago: 6 }] })); expect(holdCurrent({ ...initialPlay, idx: 5, key: 'x' }, few).idx).toBe(1); // 줄어든 목록에서는 자리도 그 목록의 것으로 적는다
  });
});
describe('멈춤 · 고정', () => {
  const m = model(usual(4));
  it('◀ ▶ 는 재생을 멈춘다 — 자동 넘김이 막혀 있을 때는 멈춤을 세우지 않는다', () => {
    expect(stepBy(initialPlay, m, 1, false).paused).toBe(true);
    expect(stepBy(initialPlay, m, 1, true).paused).toBe(false);
  });
  it('막혀 있으면 재생 단추는 아무 일도 하지 않는다', () => { expect(togglePause(initialPlay, m, true)).toBe(initialPlay); expect(togglePause(initialPlay, m, false).paused).toBe(true); });
  it('고정 — 같은 줄을 다시 누르면 풀고, 다른 줄이면 옮긴다', () => {
    const [a, b] = m.bad; const p = togglePin(initialPlay, a.key);
    expect(cur(p, m)).toMatchObject({ pinned: true, at: 0 }); expect(cur(p, m).cur).toBe(a);
    expect(cur(togglePin(p, b.key), m).cur).toBe(b); expect(togglePin(p, a.key).pin).toBe(null);
  });
  it('고정 중에 재생을 누르면 풀고 그 연결부터 잇는다 · ◀ ▶ 도 거기서부터 옮긴다', () => {
    const p = togglePin({ ...initialPlay, paused: true }, m.bad[1].key);
    const q = togglePause(p, m, false); expect(q).toMatchObject({ pin: null, paused: false, idx: 1 });
    expect(cur(moveBy(p, m, 1), m).at).toBe(2);
  });
  it('고정한 연결이 자료에서 사라지면 고정이 아니라고 알린다(남의 연결에 ‘고정’ 이 붙지 않게)', () => {
    const p = togglePin(initialPlay, m.bad[0].key);
    const m2 = model(flow({ push: [{ e: 'e01', ep: '/inventory', ago: 1000 }] }));
    expect(cur(p, m2)).toMatchObject({ pinned: false, stalePin: true });
  });
  it('꼬리표 — 지금 것 + 방금 지난 것(경로마다 하나). 고정 중에는 지금 것만', () => {
    let p = initialPlay; for (let i = 0; i < 6; i++) p = moveBy(p, m, 1);
    const t = trailOf(p, m, cur(p, m), 5);
    expect(t[0]).toBe(cur(p, m).cur); expect(t.length).toBeLessThanOrEqual(5); expect(new Set(t.map((l) => l.r.id)).size).toBe(t.length); expect(t.length).toBeGreaterThan(1);
    const q = togglePin(p, m.bad[0].key); expect(trailOf(q, m, cur(q, m), 5)).toEqual([m.bad[0]]);
  });
});

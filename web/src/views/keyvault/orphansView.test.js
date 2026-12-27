import { describe, it, expect } from 'vitest';
import { ORPHAN_LIMIT, drawnState, orphanRows, orphansGoneText, toggleDrawn } from './orphansView.js';

describe('등록부에 없는 서버의 비밀번호', () => {
  it('접속처 표지를 주소 · 계정으로 나눈다 · 표지나 시각이 없으면 모름(0 · 1970 이 아니다)', () => {
    expect(orphanRows([{ id: 'a', addr: '10.1.1.1:22|root', at: 5, lost: false }, { id: 'b', addr: '[2001:db8::1]:22|a|b', at: 0, lost: true }, { id: 'c', addr: '', at: null }])).toEqual([
      { id: 'a', host: '10.1.1.1:22', user: 'root', at: 5, lost: false }, { id: 'b', host: '[2001:db8::1]:22', user: 'a|b', at: null, lost: true }, { id: 'c', host: '모름', user: '모름', at: null, lost: false }]);
    for (const v of [null, undefined, {}, 'x']) expect(orphanRows(v)).toEqual([]);
  });
  it('지운 결과 — 건드리지 않은 것과 남은 것을 말한다', () => {
    expect(orphansGoneText({ removed: 1200, kept: 0, left: { n: 0 } })).toBe('서버 목록에 없는 비밀번호 1,200건을 지웠습니다.');
    const t = orphansGoneText({ removed: 1, kept: 2, left: { n: 3 } }); expect(t).toMatch(/2건은 그 사이/); expect(t).toMatch(/3건이 남아/);
  });
  it('‘모두 고르기’ 는 그린 줄만 넣고 뺀다 — 그리지 않은 줄은 지우기에 들어가지 않는다', () => {
    const rows = Array.from({ length: 1000 }, (_, i) => ({ id: `r${i}` })); const drawn = rows.slice(0, ORPHAN_LIMIT).map((r) => r.id); const s = toggleDrawn(new Set(), drawn);
    expect(s.size).toBe(200); expect(s.has('r200')).toBe(false); expect(drawnState(s, drawn, rows)).toEqual({ all: true, some: false, hidden: 0 }); expect(toggleDrawn(s, drawn).size).toBe(0);
    const one = new Set(['r5', 'r900']); expect(drawnState(one, drawn, rows)).toEqual({ all: false, some: true, hidden: 1 }); expect([...toggleDrawn(one, drawn)]).toHaveLength(201); expect(one.size).toBe(2);   // 받은 집합을 바꾸지 않는다
    expect(drawnState(new Set(), [], [])).toEqual({ all: false, some: false, hidden: 0 }); expect(toggleDrawn(one, []).size).toBe(2);
  });
  it('정렬이 바뀌어 보이지 않게 된 고른 것을 센다', () => { const rows = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]; expect(drawnState(new Set(['a', 'c']), ['b'], rows).hidden).toBe(2); expect(drawnState(new Set(['x']), ['b'], rows).hidden).toBe(0); });
});

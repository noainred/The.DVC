// 13회차(사용자 결정 1 — GPU 게스트 수집도 포탈 전체 계정 장부): 진단의 계정 판정 칸 글(순수)
import { describe, it, expect } from 'vitest';
import { gpuAcctLines, resultCounts, isAcctSkipped } from './gpuGuestAcctText.js';

describe('gpuGuestAcctText', () => {
  it('건너뛴 행은 실패 수에 넣지 않는다', () => {
    const rows = [{ ok: true }, { ok: false, error: 'x' }, { ok: false, acctSkipped: true, error: 'y' }, { ok: false, acctSkipped: 'true' }, null];
    expect(resultCounts(rows)).toEqual({ fail: 2, skip: 1 });   // 글자 'true' 는 건너뜀이 아니다(정확히 true 만)
    expect(resultCounts(undefined)).toEqual({ fail: 0, skip: 0 });
    expect(isAcctSkipped({ acctSkipped: true })).toBe(true);
    expect(isAcctSkipped({ acctSkipped: 1 })).toBe(false);
  });
  it('칸이 없거나 못 읽은 값이면 말하지 않는다(0 이 아니다)', () => {
    expect(gpuAcctLines(null)).toEqual([]);
    expect(gpuAcctLines({})).toEqual([]);
    expect(gpuAcctLines({ acctSkippedVms: null, acctUnread: '3', vcAcctStopped: 'true', acctCut: 'x' })).toEqual([]);
    expect(gpuAcctLines({ acctSkippedVms: 0, acctUnread: -1 })).toEqual([]);
  });
  it('네 칸을 차례로 말한다 · 백틱 없음', () => {
    const t = gpuAcctLines({ vcAcctStopped: true, acctCut: [{ vcenterId: 'vc1', kind: 'nobasis' }], acctSkippedVms: 7, acctUnread: 2 });
    expect(t).toHaveLength(4);
    expect(t[0]).toMatch(/이 vCenter 의 수집을 멈췄습니다/);
    expect(t[1]).toMatch(/그 계정을 끊었습니다/);
    expect(t[1]).toMatch(/심층 검색/);
    // 14회차: 장부를 쓰는 도구 일곱(게스트 테스트 · 게스트 계정 추가) · 장부는 그 포탈(중앙 또는 그 엣지) 안의 것
    expect(t[1]).toMatch(/게스트 테스트 · 게스트 계정 추가/);
    expect(t[1]).toMatch(/중앙 또는 그 엣지/);
    expect(t[1]).not.toMatch(/포탈 전체가/);
    expect(t[2]).toMatch(/VM 7대의 수집을 건너뛰었습니다/);
    expect(t[2]).toMatch(/실패가 아닙니다/);
    expect(t[3]).toMatch(/VM 2대/);
    expect(t[3]).toMatch(/인증 실패가 아닙니다/);
    for (const x of t) expect(x).not.toMatch(/`/);
  });
});

import { describe, it, expect } from 'vitest';
import { acceptNotes, agoText, CENTRAL, historyResultText, resultText, sourceKeyOf } from './edgeMoveText.js';

describe('담당 엣지 이관 화면 판정(결정 D7)', () => {
  it('sourceKeyOf — 대소문자 · 공백 무시, 빈 담당은 중앙', () => {
    expect(sourceKeyOf(' Edge-A ')).toBe('edge-a');
    expect(sourceKeyOf('')).toBe(CENTRAL);
    expect(sourceKeyOf(null)).toBe(CENTRAL);
    expect(sourceKeyOf('central')).not.toBe(CENTRAL);
  });
  it('agoText — 모르면 0분이 아니라 기록 없음', () => {
    const now = 10 * 86_400_000;
    expect(agoText(null, now)).toBe('기록 없음');
    expect(agoText(NaN, now)).toBe('기록 없음');
    expect(agoText(now - 30_000, now)).toBe('방금');
    expect(agoText(now - 5 * 60_000, now)).toBe('5분 전');
    expect(agoText(now - 3 * 3_600_000, now)).toBe('3시간 전');
    expect(agoText(now - 3 * 86_400_000, now)).toBe('3일 전');
  });
  it('resultText — 종류마다 옮김 · 건너뜀 · 실패를 따로', () => {
    const lines = resultText({ toText: 'edge-b', results: [
      { kind: 'storage', label: '스토리지', changed: 2, same: 1, missing: 0 },
      { kind: 'cvp', label: 'Arista CVP', changed: 0, same: 0, missing: 0, conflict: [{ id: 'c', name: 'cvp-kr' }] },
      { kind: 'pdu', label: 'PDU', changed: 0, same: 0, missing: 0, error: '읽지 못함' },
    ], malformed: 1 });
    expect(lines[0]).toContain('edge-b');
    expect(lines[1]).toBe('스토리지: 2대 옮김 · 건너뜀 — 이미 그 담당 1대');
    expect(lines[2]).toContain('cvp-kr');
    expect(lines[2]).toContain('0대 옮김');
    expect(lines[3]).toBe('PDU: 실패 — 읽지 못함');
    expect(lines[4]).toContain('1개');
    expect(resultText({ ok: false, reason: '거절' })).toEqual(['옮기지 못했습니다: 거절']);
  });
  it('acceptNotes — 받지 못하는 종류만 미리 알린다(중앙은 없음)', () => {
    const picked = [{ kind: 'veeam' }, { kind: 'cvp' }, { kind: 'storage' }];
    expect(acceptNotes(picked, undefined)).toEqual([]);
    expect(acceptNotes(picked, { veeam: { state: 'ok' }, cvp: { state: 'ok' } })).toEqual([]);
    const n = acceptNotes(picked, { veeam: { state: 'no', reason: '토큰 없음' }, cvp: { state: 'unknown-version', reason: '판 모름' } });
    expect(n).toHaveLength(2);
    expect(n[0]).toContain('토큰 없음');
    expect(n[1]).toContain('판 모름');
    expect(acceptNotes([{ kind: 'storage' }], { veeam: { state: 'no' }, cvp: { state: 'no', reason: 'x' } })).toEqual([]);
    // v3.111 V10 — 법인 관리 vCenter: 중앙으로는 옮기지 않는다 · 개별 토큰 엣지만
    expect(acceptNotes([{ kind: 'vcenter' }], undefined, {}, { toCentral: true })[0]).toMatch(/중앙 직접으로는 옮기지 않습니다/);
    expect(acceptNotes([{ kind: 'storage' }], undefined, {}, { toCentral: true })).toEqual([]);
    expect(acceptNotes([{ kind: 'vcenter' }], { vcenter: { state: 'no', reason: '개별 토큰 없음' } })).toEqual(['vCenter(법인 관리): 옮기지 않습니다 — 개별 토큰 없음']);
    expect(acceptNotes([{ kind: 'vcenter' }], { vcenter: { state: 'ok' } })).toEqual([]);
  });
  it('resultText — 주의와 CVP 장애 정리를 싣는다', () => {
    const l = resultText({ to: 'e', results: [{ kind: 'cvp', label: 'CVP', changed: 1, same: 0, missing: 0, note: '판 모름' }], cvpFaultCleanup: { removed: 2, failed: 0 } });
    expect(l.join('\n')).toContain('주의: 판 모름');
    expect(l.join('\n')).toContain('2건');
  });
});

describe('결정 D7 — 지난 이관 표', () => {
  it('서버가 남기는 세 action 을 결과 말로 · 모르는 값은 그대로', () => {
    expect(historyResultText('담당 엣지 이관')).toBe('옮김');
    expect(historyResultText('담당 엣지 이관 건너뜀')).toBe('건너뜀');
    expect(historyResultText('담당 엣지 이관 실패')).toBe('실패');
    expect(historyResultText('')).toBe('—');
    expect(historyResultText('다른 것')).toBe('다른 것');
  });
});

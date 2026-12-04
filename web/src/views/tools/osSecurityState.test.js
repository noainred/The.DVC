/**
 * v3.78 OS 보안 점검 화면 상태 판정(osSecurityState.js) — 점검 수정(W2 · W5 · W8 · W13 · W17 · W19 · W20).
 */
import { describe, it, expect } from 'vitest';
import * as S from './osSecurityState.js';

const TABS = [['overview', '전체 현황'], ['targets', '대상별'], ['checks', '항목별'], ['settings', '설정 · 예외'], ['service', '보안 서비스']];

describe('osSecurityState', () => {
  it('W2 진행 여부 — /service 를 읽었으면 그것만(처음 읽은 전체 현황의 실행 상태가 남지 않는다)', () => {
    const base = { runner: { running: { id: 'r1', done: 16, planned: 4935 } } };
    expect(S.runningOf(null, base)).toEqual({ id: 'r1', done: 16, planned: 4935 }, '아직 /service 를 못 읽었으면 전체 현황의 값');
    expect(S.runningOf({ runner: { running: null } }, base)).toBeNull();
    expect(S.runningOf({ up: false, runner: { running: null } }, base)).toBeNull();
    expect(S.runningOf({ runner: { running: { id: 'r2' } } }, { runner: { running: null } })).toEqual({ id: 'r2' });
    expect(S.runningOf({}, base)).toBeNull();
    expect(S.runningOf(null, null)).toBeNull();
  });
  it('W5 탭 — 503 본문의 detail · canWrite 로 보이고, 없어진 탭에 서 있으면 첫 탭으로', () => {
    const down = { error: 'ossec-unavailable', detail: true, canWrite: true };
    expect(S.visibleTabs(TABS, down).map(([k]) => k)).toEqual(['overview', 'targets', 'checks', 'settings', 'service']);
    expect(S.visibleTabs(TABS, { detail: false, canWrite: false }).map(([k]) => k)).toEqual(['overview', 'checks', 'service']);
    expect(S.visibleTabs(TABS, null).map(([k]) => k)).toEqual(['overview', 'checks', 'service']);
    const viewer = S.visibleTabs(TABS, { detail: false });
    expect(S.fixTab('settings', viewer)).toBe('overview');
    expect(S.fixTab('checks', viewer)).toBe('checks');
    expect(S.fixTab('x', [])).toBe('overview');
  });
  it('W13 수 칸 — 친 글자를 판정만 · 범위 밖 · 수 아님 · 빈 칸은 잠금(범위는 API 값)', () => {
    const r = { min: 1, max: 16 };
    expect(S.intField('4', r)).toEqual({ ok: true, value: 4, error: '' });
    expect(S.intField(' 16 ', r).value).toBe(16);
    for (const bad of ['', '0', '17', '8a', 'NaN', '1e1', '0x4', '-1', '2.5']) {
      const x = S.intField(bad, r);
      expect(x.ok).toBe(false);
      expect(x.value).toBeNull();
      expect(x.error).toMatch(/1 ~ 16/);
    }
    expect(S.intField('', r).error).toMatch(/값을 넣으세요/);
    expect(S.intField('17', r).error).toMatch(/범위 밖/);
    expect(S.intField('8a', r).error).toMatch(/정수만/);
    // API 범위가 없으면 정수 · 1 이상만(범위는 서버 거절 글로)
    expect(S.intField('600', undefined).ok).toBe(true);
    expect(S.intField('0', undefined).ok).toBe(false);
    expect(S.rangeLabel({ min: 30, max: 600 })).toBe(' · 30 ~ 600');
    expect(S.rangeLabel(undefined)).toBe('');
  });
  it('W20 대상 수 글 — 거르기에 맞게(못 읽음 · 겹침은 점수가 없어 이름순)', () => {
    expect(S.targetsCountText(540, 500, 'unread')).toMatch(/이름순으로 500대 표시/);
    expect(S.targetsCountText(540, 500, 'unread')).not.toMatch(/점수 낮은/);
    expect(S.targetsCountText(4935, 500, '')).toMatch(/점수 낮은 순으로 500대/);
    expect(S.targetsCountText(12, 12, '')).toBe('12대');
    expect(S.targetsCountText(null, 0, '')).toBe('—');
  });
  it('W8 보안 서비스 탭 출처 — 읽는 중 · 읽지 못함을 응답 없음으로 단정하지 않는다', () => {
    const baseSvc = { up: true, health: { app: '3.78' } };
    expect(S.serviceSource(null, false, null)).toEqual({ src: null, fromBase: false, pending: true, failed: false });
    expect(S.serviceSource(null, true, null)).toEqual({ src: null, fromBase: false, pending: false, failed: true });
    expect(S.serviceSource(null, true, baseSvc)).toMatchObject({ src: baseSvc, fromBase: true, failed: true });
    expect(S.serviceSource({ up: false }, true, baseSvc)).toMatchObject({ src: { up: false }, fromBase: false, failed: false });
  });
  it('W17 · W19 상세 쓰기 — 조회 실패 · 미조회 · 보내는 중이면 잠금 · 뺀 대상은 다시 점검 없음', () => {
    const d = { name: 'a' };
    expect(S.detailWritable({ d, err: null, disabled: false, busy: false })).toBe(true);
    expect(S.detailWritable({ d: null, err: null, disabled: false, busy: false })).toBe(false);
    expect(S.detailWritable({ d, err: '오류', disabled: false, busy: false })).toBe(false);
    expect(S.detailWritable({ d, err: null, disabled: true, busy: false })).toBe(false);
    expect(S.detailWritable({ d, err: null, disabled: false, busy: true })).toBe(false);
    expect(S.rerunAllowed({ d, err: null, disabled: false, busy: false, running: false })).toBe(true);
    expect(S.rerunAllowed({ d, err: null, disabled: false, busy: false, running: true })).toBe(false);
    expect(S.rerunAllowed({ d: { exclusion: { reason: 'x' } }, err: null, disabled: false, busy: false, running: false })).toBe(false);
  });
});

// v3.136 — 시안 대조 결함 B18(CVP › 광신호 › 추세): 이미 주의 임계 이하인 광모듈의 예상 칸이 '이미 주의 임계 이하' 로 끝나
// 장애 임계 도달 예상(서버 faultEta)이 보이지 않았다. 서버가 같은 점으로 낸 장애 예측의 상태(faultState)를 싣고, 화면 글이 그것을 붙인다.
// 서버 쪽은 server/test/cvpOpticAlready3133.test.js.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { stripComments } from '../../test/_stripComments.js';
import { opticTrendSortKey, opticTrendText, opticTrendTitle, relDaysText } from './cvpNetText.js';

const DAY = 86_400_000;
const now = Math.floor(Date.now() / DAY) * DAY + 12 * 3_600_000;

describe('opticTrendText — 이미 주의 이하(B18)', () => {
  it('장애 예측 eta → 시안 ⑮ 글 그대로 짧게(장애 임계까지 약 N주) — 날짜는 칸 제목에(반증 M1: 날짜를 붙인 글이 1440 에서 표를 넘쳤다)', () => {
    expect(opticTrendText({ state: 'already', faultState: 'eta', faultEta: now + 35 * DAY }, { now, horizonDays: 365 })).toBe('장애 임계까지 약 5주');
    expect(opticTrendText({ state: 'already', faultState: 'eta', faultEta: now + 19 * DAY }, { now, horizonDays: 365 })).toBe('장애 임계까지 약 3주');
    expect(opticTrendText({ state: 'already', faultState: 'eta', faultEta: now + 9 * DAY }, { now })).toBe('장애 임계까지 약 9일');
    expect(opticTrendText({ state: 'already', faultState: 'eta', faultEta: now + 200 * DAY }, { now })).toBe('장애 임계까지 약 7개월');
    expect(opticTrendText({ state: 'already', faultState: 'eta', faultEta: now }, { now })).toBe('장애 임계까지 곧');
    expect(opticTrendText({ state: 'already', faultState: 'eta', faultEta: null }, { now })).toBe('이미 주의 임계 이하');   // 날짜가 없으면 지어내지 않는다
    // 글 길이 상한 — 이 행의 글은 14자 이하('장애 임계까지 약 12개월')(같은 칸의 주의 예상 글 '2027-01-13 무렵(약 19일)' 폭 안 · 실제 폭은 CI ⑥ 이 Chromium 으로 잰다)
    for (const d of [0, 1, 13, 14, 59, 60, 364]) expect(opticTrendText({ state: 'already', faultState: 'eta', faultEta: now + d * DAY }, { now }).length).toBeLessThanOrEqual(14);
    expect(opticTrendText({ state: 'already', faultState: 'far' }, { now, horizonDays: 365 }).length).toBeLessThanOrEqual(14);
  });
  it('relDaysText 경계', () => {
    expect([0.5, 1, 13, 14, 59, 60].map(relDaysText)).toEqual(['곧', '약 1일', '약 13일', '약 2주', '약 8주', '약 2개월']);
  });
  it('장애 예측 far → 예측 기간 넘게', () => {
    expect(opticTrendText({ state: 'already', faultState: 'far', faultEta: now + 500 * DAY }, { now, horizonDays: 365 })).toBe('장애 임계까지 1년 넘게');
  });
  it('칸 제목 — 임계 값 · 날짜 · 예상하지 않는 이유(이미 주의 이하 행만)', () => {
    const r = { state: 'already', warnDbm: -10, faultDbm: -14, faultState: 'eta', faultEta: now + 35 * DAY };
    expect(opticTrendTitle(r)).toMatch(/^이미 주의 임계\(-10\.0 dBm\) 이하 — 지금 추세면 장애 임계\(-14\.0 dBm\)에 \d{4}-\d{2}-\d{2} 무렵 닿습니다$/);
    expect(opticTrendTitle({ ...r, faultState: 'nolimit', faultDbm: null })).toMatch(/장비가 장애 임계를 주지 않아/);
    expect(opticTrendTitle({ ...r, faultState: 'flat' })).toMatch(/더 내려가지 않아/);
    expect(opticTrendTitle({ state: 'eta' })).toBeUndefined();
  });
  it('장애 예측 flat → 더 내려가지 않음(짧게 — 둘을 이은 글은 칸을 251px 로 키웠다)', () => {
    expect(opticTrendText({ state: 'already', faultState: 'flat' }, { now })).toBe('더 내려가지 않음');
  });
  it('기록 부족 · 끊김 · 장애 임계 없음 · 상태 없음(옛 서버 응답)은 예상을 지어내지 않는다', () => {
    for (const faultState of ['short', 'stale', 'nolimit', undefined, null, 'already']) {   // nolimit = 장비가 주의 임계만 줌(반증 M2 — '더 내려가지 않음' 이 아니다)
      expect(opticTrendText({ state: 'already', faultState, faultEta: now + 3 * DAY }, { now })).toBe('이미 주의 임계 이하');
    }
  });
  it('이미 장애 이하 · 주의 예측 행은 예전 글 그대로', () => {
    expect(opticTrendText({ state: 'alreadyFault', faultState: 'eta', faultEta: now + DAY }, { now })).toBe('이미 장애 임계 이하');
    expect(opticTrendText({ state: 'eta', warnEta: now + 10 * DAY }, { now, horizonDays: 365 })).not.toMatch(/장애/);
  });
  it('화면(CvpOpticsTrend.jsx)이 예상 칸 제목에 opticTrendTitle 을 쓴다 — 짧은 글의 근거(임계 · 날짜)가 사라지지 않게', () => {
    const src = stripComments(fs.readFileSync(new URL('./CvpOpticsTrend.jsx', import.meta.url), 'utf8'));
    expect(src).toMatch(/title=\{opticTrendTitle\(x, \{ horizonDays: r\.horizonDays \}\)\}><Pill color=\{FORECAST_TONE\[x\.state\]/);
  });
  it('도달 예상 행도 시안 ⑮ 글(주의 임계까지 약 N주 · 장애 임계까지 약 N주) — 날짜는 칸 제목(반증 2회차 L-f: 같은 칸에 날짜 글과 주 글이 섞였다)', () => {
    expect(opticTrendText({ state: 'eta', warnEta: now + 28 * DAY }, { now })).toBe('주의 임계까지 약 4주');
    expect(opticTrendText({ state: 'eta', target: 'fault', faultEta: now + 14 * DAY }, { now })).toBe('장애 임계까지 약 2주');
    expect(opticTrendText({ state: 'eta', warnEta: now + 9 * DAY }, { now })).toBe('주의 임계까지 약 9일');
    expect(opticTrendTitle({ state: 'eta', warnEta: now + 28 * DAY, warnDbm: -10 })).toMatch(/^지금 추세면 주의 임계\(-10\.0 dBm\)에 \d{4}-\d{2}-\d{2} 무렵 닿습니다$/);
    expect(opticTrendTitle({ state: 'eta', target: 'fault', faultEta: now + 14 * DAY, faultDbm: -14 })).toMatch(/^지금 추세면 장애 임계\(-14\.0 dBm\)에 /);
    expect(opticTrendTitle({ state: 'eta' })).toBeUndefined();
    expect(opticTrendTitle({ state: 'far' })).toBeUndefined();
  });
  it('예상 칸 정렬 값 — 이미 장애 < 이미 주의(장애 도달 빠른 순) < 그 밖의 이미 주의 < 도달 예상(빠른 순) · 없음은 빈 값(반증 2회차 L-e)', () => {
    const rows = [
      { id: 'warn-eta-late', state: 'eta', warnEta: now + 90 * DAY },
      { id: 'already-12mo', state: 'already', faultState: 'eta', faultEta: now + 364 * DAY },
      { id: 'already-flat', state: 'already', faultState: 'flat' },
      { id: 'fault-eta', state: 'eta', target: 'fault', faultEta: now + 5 * DAY },
      { id: 'already-3d', state: 'already', faultState: 'eta', faultEta: now + 3 * DAY },
      { id: 'alreadyFault', state: 'alreadyFault' },
    ];
    const order = [...rows].sort((a, b) => opticTrendSortKey(a) - opticTrendSortKey(b)).map((r) => r.id);
    expect(order).toEqual(['alreadyFault', 'already-3d', 'already-12mo', 'already-flat', 'fault-eta', 'warn-eta-late']);
    expect(opticTrendSortKey({ state: 'short' })).toBe('');
    expect(opticTrendSortKey({ state: 'already', faultState: 'eta', faultEta: null })).toBe(1e6);
  });
});

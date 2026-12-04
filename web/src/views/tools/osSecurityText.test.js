/**
 * v3.78 OS 보안 점검 화면 글(osSecurityText.js) — 못 읽음 · 판정 부족은 0 점이 아니다 · 값이 없으면 '—' · 기한이 지나도 '계속 뺌'.
 */
import { describe, it, expect } from 'vitest';
import * as T from './osSecurityText.js';

const NOW = Date.UTC(2026, 11, 4, 3, 30);

describe('osSecurityText', () => {
  it('점수 칸 — 숫자 · 못 읽음 · 판정 부족 · 겹침 · 빈 값', () => {
    expect(T.scoreText({ state: 'ok', scoreState: 'ok', score: 71 })).toBe('71');
    expect(T.scoreText({ state: 'ok', scoreState: 'ok', score: 0 })).toBe('0');
    expect(T.scoreText({ state: 'ok', scoreState: 'insufficient', score: null })).toBe('판정 부족');
    expect(T.scoreText({ state: 'unread', reason: 'x' })).toBe('못 읽음');
    expect(T.scoreText({ state: 'busy' })).toBe('겹침');
    expect(T.scoreText({ state: 'ok', scoreState: 'none', score: null })).toBe('—');
    expect(T.scoreText({ state: 'ok', scoreState: 'ok', score: '' })).toBe('—', '빈 글자는 0 이 아니다');
    expect(T.scoreText(null)).toBe('—');
    expect(T.scoreSort({ state: 'unread' })).toBe('', '못 읽음은 정렬에서 뒤로');
    expect(T.scoreSort({ state: 'ok', scoreState: 'ok', score: 7 })).toBe('007');
    expect(T.scoreTone({ state: 'ok', scoreState: 'ok', score: 59 })).toBe('bad');
    expect(T.scoreTone({ state: 'unread' })).toBe('muted', '못 읽음은 빨강이 아니다');
  });
  it('변화 · 건너뜀 · 주기 · 기한', () => {
    expect(T.deltaText(44, 41)).toBe('+3');
    expect(T.deltaText(41, 41)).toBe('변화 없음');
    expect(T.deltaText(null, 41)).toBe('—');
    expect(T.avgDeltaText(-1.5)).toBe('-1.5점');
    expect(T.avgDeltaText(null)).toBe('—');
    expect(T.skippedText({ delegated: 3, off: 0, excludedExpired: 2 })).toBe('엣지 위임 vCenter(2차) 3 · 뺀 대상(날짜 지남) 2');
    expect(T.skippedText(null)).toBe('');
    expect(T.scheduleText({ enabled: false })).toMatch(/꺼짐/);
    expect(T.scheduleText({ enabled: true, schedule: { weekday: 2, hour: 2 } })).toBe('매주 화요일 02시(포탈 시각)');
    expect(T.untilState(NOW - 1, NOW)).toEqual({ text: '날짜 지남 — 계속 뺌', tone: 'warn', expired: true });
    expect(T.untilState(NOW + 3 * 86_400_000, NOW).text).toBe('3일 남음');
    expect(T.untilState(null, NOW).text).toBe('—');
    expect(T.untilFromDays('30', NOW)).toBe(NOW + 30 * 86_400_000);
    for (const bad of ['0', '366', '1.5', '', 'x', '-3']) expect(T.untilFromDays(bad, NOW)).toBeNull();
  });
  it('보조 표기 · 오류 글', () => {
    expect(T.bytesText(null)).toBe('—');
    expect(T.bytesText(1_900_000_000)).toBe('1.77GB');
    expect(T.uptimeText(3 * 86_400_000 + 4 * 3_600_000)).toBe('3일 4시간');
    expect(T.uptimeText(undefined)).toBe('—');
    expect(T.errorText({ status: 503, body: { error: 'ossec-unavailable', message: '보안 서비스가 응답하지 않습니다' } })).toBe('보안 서비스가 응답하지 않습니다');
    expect(T.errorText({ status: 403, body: { reason: '관리자만' } })).toBe('관리자만');
    expect(T.errorText({ status: 409, body: {} })).toMatch(/겹쳤습니다/);
    expect(T.unreadReasonsText([{ reason: '게스트 계정 없음', n: 611 }])).toBe('게스트 계정 없음 611');
    expect(T.withUnit(4797, '대')).toBe('4,797대');
    expect(T.withUnit(0, '대')).toBe('0대');
    for (const miss of [null, undefined, '', 'x']) expect(T.withUnit(miss, '대')).toBe('—', '값이 없으면 단위를 붙이지 않는다');
  });
  it('결과 어휘가 서버와 같다', () => {
    expect(Object.keys(T.RESULT_TEXT).sort()).toEqual(['exception', 'fail', 'na', 'pass', 'unread']);
    for (const v of Object.values({ ...T.RESULT_TEXT, ...T.STATE_TEXT, ...T.MODE_TEXT, ...T.SKIP_TEXT })) expect(v.includes('`')).toBe(false);
  });
});

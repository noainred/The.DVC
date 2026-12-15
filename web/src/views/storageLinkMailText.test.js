/** v3.90.0 — 설정 › 스토리지 수집 주기의 생존 확인 · 수집 실패 메일 구역(순수). */
import { describe, test, expect } from 'vitest';
import { formOf, bodyOf, afterOptions, svcSummaryText, mailStateText, policyText } from './storageLinkMailText.js';

describe('storageLinkMailText', () => {
  test('폼 ↔ 본문 — 받는 사람은 쉼표 · 세미콜론 · 줄바꿈, 빈 횟수는 보내지 않는다(현재 값 유지)', () => {
    const f = formOf({ enabled: true, after: 2, recovery: false, includeAdmin: true, to: ['a@x.kr', 'b@x.kr'] });
    expect(f.to).toBe('a@x.kr\nb@x.kr');
    expect(bodyOf({ ...f, to: 'a@x.kr; b@x.kr,\n c@x.kr' })).toEqual({ enabled: true, recovery: false, includeAdmin: true, to: ['a@x.kr', 'b@x.kr', 'c@x.kr'], after: 2 });
    expect(bodyOf({ ...f, after: '' })).not.toHaveProperty('after');
  });
  test('횟수 선택지는 서버 범위', () => {
    expect(afterOptions({ after: { min: 1, max: 4 } })).toEqual([1, 2, 3, 4]);
  });
  test('생존 확인 요약 — 서비스 상태 설정 값으로(숫자를 박지 않는다) · 꺼짐 · 못 읽음', () => {
    expect(svcSummaryText({ enabled: true, storageOn: true, intervalMs: 60_000, failThreshold: 3, alertsDown: true })).toMatch(/60초마다 .* 3회 연달아 실패하면 끊김/);
    expect(svcSummaryText({ enabled: true, storageOn: true, intervalMs: 120_000, failThreshold: 5, alertsDown: false })).toContain('끊김 메일은 꺼져');
    expect(svcSummaryText({ enabled: false })).toContain('측정이 꺼져');
    expect(svcSummaryText({ enabled: true, storageOn: false })).toContain('스토리지 측정이 꺼져');
    expect(svcSummaryText(null)).toContain('읽지 못했습니다');
  });
  test('메일 상태 — 꺼짐 · SMTP 없음 · 종류 꺼짐 · 받는 사람 없음 · 정상', () => {
    const base = { mail: { enabled: true, smtp: true, kindOff: false }, adminTo: ['admin@x.kr'], settings: { includeAdmin: true, to: [] } };
    expect(mailStateText(base)).toEqual({ tone: 'green', text: '받는 사람: 관리자 1명.' });
    expect(mailStateText({ ...base, mail: { ...base.mail, enabled: false } }).tone).toBe('amber');
    expect(mailStateText({ ...base, mail: { ...base.mail, smtp: false } }).text).toContain('SMTP');
    expect(mailStateText({ ...base, mail: { ...base.mail, kindOff: true } }).text).toContain('종류가 꺼져');
    expect(mailStateText({ ...base, adminTo: [] }).text).toContain('받는 사람이 없습니다');
    expect(mailStateText({ ...base, settings: { includeAdmin: false, to: ['o@x.kr'] } }).text).toBe('받는 사람: 관리자 제외 + 추가 1명.');
    expect(mailStateText({}).tone).toBe('amber');
  });
  test('보내지 않은 까닭은 사람 말로 — 서버 정책 코드(5축 점검 #8)', () => {
    for (const c of ['off', 'no-smtp', 'kind-off', 'no-recipients', 'demo', 'settings-off']) expect(policyText(c)).not.toBe(c);
    expect(policyText('mystery')).toBe('mystery');
  });
});

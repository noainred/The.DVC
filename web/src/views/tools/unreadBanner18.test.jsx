// 18회차 F18-2: Veeam '백업 안 된 VM' 메일 패널 — 설정 파일 읽기 오류(서버 unreadableRead)면 보존본을 찾게 하지 않는다(실제 렌더).
import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import BackupSummaryAlert from './BackupSummaryAlert.jsx';

const FINDER = { n: 7, unit: 'd', src: 'all', excludeNone: true, onlyOn: true, includeNever: true, vc: '' };
const base = { canEdit: true, settings: { enabled: false, time: '08:30', q: FINDER }, status: null, mail: { enabled: true, kindEnabled: true }, unreadable: true };
describe('18회차 F18-2: 메일 패널 못 읽음 안내', () => {
  it('읽기 오류 — 원본 그대로 · 권한 · 소유자 · 디스크(보존본 없음)', () => {
    const html = renderToStaticMarkup(<BackupSummaryAlert alert={{ ...base, unreadableRead: true }} finder={FINDER} vcName={(x) => x} />);
    expect(html).toContain('메일 설정 파일을 읽지 못해 보내지 않고 저장도 막았습니다');
    expect(html).toContain('읽기 오류라 손상 보존본은 없습니다');
    expect(html).not.toContain('backup-stale-alert.json.corrupt');
  });
  it('손상(또는 옛 서버 — 표지 없음) — 보존본 안내 그대로', () => {
    for (const a of [{ ...base }, { ...base, unreadableRead: false }]) {
      const html = renderToStaticMarkup(<BackupSummaryAlert alert={a} finder={FINDER} vcName={(x) => x} />);
      expect(html).toContain('손상본(backup-stale-alert.json.corrupt.*)을 확인하세요.');
    }
  });
});

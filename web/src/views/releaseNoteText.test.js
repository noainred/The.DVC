import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { releaseLineText, releaseUnreadText } from './releaseNoteText.js';
import { boldParts } from '../components/boldText.jsx';

describe('releaseLineText (WEB2607-08)', () => {
  it('백틱 구간을 ‘ ’ 로 바꾸고 강조는 BoldText 가 굵게 한다', () => {
    const t = releaseLineText('**BUG-D — 무음 반환**: `statusOnly` 본문을 보낸다');
    expect(t).toBe('**BUG-D — 무음 반환**: ‘statusOnly’ 본문을 보낸다');
    const parts = boldParts(t);
    expect(parts[0]).toEqual({ b: true, t: 'BUG-D — 무음 반환' });
    expect(parts.map((p) => p.t).join('').includes('*')).toBe(false);
  });
  it('짝 없는 백틱·일반 문자열은 그대로', () => {
    expect(releaseLineText('a ` b')).toBe('a ` b');
    expect(releaseLineText('plain')).toBe('plain');
    expect(releaseLineText(null)).toBe('');
  });
});

describe('releaseUnreadText (반증 11e N4)', () => {
  it('표지가 없으면 null — 정상 목록에는 줄이 없다', () => {
    for (const v of [null, undefined, {}, 'x', 3]) expect(releaseUnreadText(v)).toBe(null);
  });
  it('사용자 노트 읽기 오류 — 빠졌다 · 원본 그대로 · 추가 · 삭제 거절을 말하고 손상이라 하지 않는다', () => {
    const t = releaseUnreadText({ user: 'EACCES' }, { admin: true });
    expect(t).toContain('EACCES'); expect(t).toContain('목록에서 빠졌습니다'); expect(t).toContain('원본은 그대로'); expect(t).toContain('거절');
    expect(t).toContain('파일 권한');
    expect(t).not.toMatch(/손상돼|손상되었/); expect(t).not.toMatch(/`/);
  });
  it('반증 11f R4: 비관리자에게는 서버 조치(파일 권한 · 디스크)를 말하지 않고 관리자에게 알리라고 한다', () => {
    for (const u of [{ user: 'EACCES' }, { builtin: 'EIO' }, { user: 'EACCES', builtin: 'EIO' }]) {
      const t = releaseUnreadText(u);
      expect(t).toContain('목록에서 빠졌습니다'); expect(t).toContain('관리자에게 알려'); expect(t).not.toMatch(/권한|디스크|거절/);
    }
    expect(releaseUnreadText({ builtin: 'EIO' }, { admin: true })).toContain('디스크를 확인하십시오');
    expect(releaseUnreadText({ user: 'EACCES', builtin: 'EIO' }, { admin: true })).not.toMatch(/디스크을|을 확인/);   // Chromium 21: 조사 '디스크을'
    expect(releaseUnreadText({ user: 'EACCES' }, { admin: true })).toContain('파일 권한 · 소유자 · 디스크를 확인하십시오.');
    const src = fs.readFileSync(new URL('./ReleaseNotes.jsx', import.meta.url), 'utf8');
    expect(src.split('releaseUnreadText(data.unread, { admin: isAdmin })').length - 1).toBe(2);
  });
  it('내장본 읽기 오류도 따로 말한다 · 코드 모양이 아니면 그대로 그리지 않는다', () => {
    expect(releaseUnreadText({ builtin: 'EIO' })).toContain('내장 변경 이력');
    const t = releaseUnreadText({ user: '<b>x</b>' });
    expect(t).not.toContain('<b>'); expect(t).toContain('(읽기 오류)');
  });
});

describe('ReleaseNotes 목록 줄바꿈(Chromium 20 — 공백 없는 긴 덩어리가 목록을 가로로 넘쳤다)', () => {
  it('목록 상자는 keep-all + anywhere · 제목 칸 min-width 0 · 날짜는 줄바꿈하지 않는다', () => {
    const src = fs.readFileSync(new URL('./ReleaseNotes.jsx', import.meta.url), 'utf8');
    expect(src).toMatch(/maxHeight: '56vh', overflow: 'auto', wordBreak: 'keep-all', overflowWrap: 'anywhere'/);
    expect(src).toMatch(/<div style=\{\{ minWidth: 0 \}\}>/);
    expect(src).toMatch(/fontSize: 12, flex: 'none', whiteSpace: 'nowrap'/);
    expect(src).toMatch(/data-testid="release-unread" style=\{\{ marginBottom: 10, wordBreak: 'keep-all', overflowWrap: 'anywhere' \}\}/);   // Chromium 21: 안내 줄 낱말 중간 줄바꿈
  });
});

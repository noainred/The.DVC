// v3.59.0 묶음 C ⑨ 그룹별 쓰기 권한 — 화면 판정 · 문구(focusMonAclText.js). 판정은 서버가 내려 준 groupAcl 값만 읽는다.
import { describe, it, expect } from 'vitest';
import { aclInfo, aclBadge, canWriteTarget, blockedNames, blockedText, aclSavedText, ACL_NO_WRITE } from './focusMonAclText.js';

const G = { DB: { restricted: true, canWrite: false, writers: ['b', 'c'] }, WAS: { restricted: true, canWrite: true, writers: ['a'] } };

describe('focusMonAclText', () => {
  it('제한 없는 그룹 · 그룹 없음 · 이상한 값은 쓸 수 있음(서버가 다시 막는다)', () => {
    expect(aclInfo(G, '')).toEqual({ restricted: false, canWrite: true, writers: [] });
    expect(aclInfo(G, 'ETC').canWrite).toBe(true);
    expect(aclInfo(null, 'DB').canWrite).toBe(true);
    expect(aclInfo({ toString: { restricted: true } }, 'toString').canWrite).toBe(false);
    expect(aclInfo(G, 'DB')).toEqual({ restricted: true, canWrite: false, writers: ['b', 'c'] });
  });
  it('표지 — 못 쓰는 그룹은 경고 · 쓰는 계정 이름을 제목에', () => {
    expect(aclBadge(aclInfo(G, 'ETC'))).toBeNull();
    const b = aclBadge(aclInfo(G, 'DB'));
    expect(b.tone).toBe('warn'); expect(b.text).toBe('쓰기 제한 · 나는 못 바꿈'); expect(b.title).toContain(ACL_NO_WRITE); expect(b.title).toContain('b, c');
    expect(aclBadge(aclInfo(G, 'WAS'))).toEqual({ text: '쓰기 제한 · 1명', tone: 'off', title: '쓸 수 있는 계정: a' });
    expect(aclBadge({ restricted: true, canWrite: true, writers: [] }).text).toBe('쓰기 제한 · —명');
  });
  it('고른 서버 가운데 못 바꾸는 것 · 문구', () => {
    const byId = new Map([['1', { id: '1', name: 'db-01', group: 'DB' }], ['2', { id: '2', name: 'was-01', group: 'WAS' }], ['3', { id: '3', name: 'x', group: '' }]]);
    expect(canWriteTarget(G, byId.get('1'))).toBe(false);
    expect(blockedNames(G, ['1', '2', '3', '9'], byId)).toEqual(['db-01']);
    expect(blockedText([])).toBe('');
    expect(blockedText(['a', 'b', 'c', 'd'])).toBe('쓰기 제한 그룹의 서버 4대(a, b, c 등)는 바꿀 수 없습니다 — 고르기에서 빼세요.');
    expect(aclSavedText('DB', [])).toBe('그룹 DB 의 쓰기 제한을 풀었습니다.');
    expect(aclSavedText('DB', ['b'])).toContain('b 계정(과 설정 소유자)만');
  });
  it('문구에 백틱이 없다(BoldText 규약)', async () => {
    const M = await import('./focusMonAclText.js');
    for (const v of Object.values(M)) if (typeof v === 'string') expect(v).not.toContain('`');
  });
});

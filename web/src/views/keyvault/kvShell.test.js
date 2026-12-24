// 키볼트 껍데기의 판정(kvShell.js) · 공용 문구(kvText.js 의 이름 끊기 · 못 푼 계정의 허용 기능).
import { describe, it, expect } from 'vitest';
import { accountsHash, cellForTarget, closesForm, coversTarget } from './kvShell.js';
import { dropNotice, noticeRole, pushNotice } from './kvNotices.js';
import { NOT_IN_BACKUP, acctFeaturesText, breakParts, refFromHash } from './kvText.js';
import { hashSegments } from '../../hooks/hashTab.js';

describe('알림 줄', () => {
  it('실패 · 주의는 뒤의 성공이 지우지 않고, 성공 · 안내만 다음 것으로 바뀐다', () => {
    let l = pushNotice([], { id: 1, text: '그 사이 다른 사람이 이 계정을 고쳤습니다', tone: 'bad' }); l = pushNotice(l, { id: 2, text: '내보냈습니다', tone: 'ok' }); l = pushNotice(l, { id: 3, text: '저장했습니다', tone: 'ok' });
    expect(l.map((x) => x.id)).toEqual([1, 3]); l = pushNotice(l, { id: 4, text: '일부만 바뀌었습니다', tone: 'warn' }); expect(l.map((x) => x.id)).toEqual([1, 4]); expect(dropNotice(l, 1).map((x) => x.id)).toEqual([4]);
  });
  it('같은 실패를 다시 누르면 한 줄로 · 빈 말은 무시 · 읽어 주는 방식', () => {
    const l = pushNotice(pushNotice([], { id: 1, text: 'x', tone: 'bad' }), { id: 2, text: 'x', tone: 'bad' }); expect(l).toEqual([{ id: 2, text: 'x', tone: 'bad' }]);
    expect(pushNotice(l, { id: 3, text: '' })).toBe(l); expect(pushNotice(null, { id: 1, text: 'a' })).toEqual([{ id: 1, text: 'a', tone: 'muted' }]); expect([noticeRole('bad'), noticeRole('warn'), noticeRole('ok'), noticeRole('muted')]).toEqual(['alert', 'alert', 'status', 'status']);
  });
});

describe('폼을 연 채 칸을 옮길 때', () => {
  const pl = { corp: 'pl', kind: 'bm-linux' }; const us = { corp: 'us', kind: 'bm-linux' };
  it('추가 폼은 법인이나 구분이 실제로 바뀔 때 닫는다 — 앞 법인에 저장되지 않게', () => {
    expect(closesForm({ k: 1 }, pl, us)).toBe(true); expect(closesForm({ k: 1 }, pl, { corp: 'pl', kind: 'bm-windows' })).toBe(true); expect(closesForm({ k: 1 }, pl, { ...pl })).toBe(false);
  });
  it('처음 칸을 정할 때 · 고치기 · 대상 하나의 전용 계정은 닫지 않는다', () => {
    expect(closesForm({ k: 1 }, null, pl)).toBe(false); expect(closesForm(null, pl, us)).toBe(false); expect(closesForm({ k: 1, account: { acct: 'kv_1' } }, pl, us)).toBe(false); expect(closesForm({ k: 1, scope: 'target', ref: 'bm:1' }, pl, us)).toBe(false);
  });
});

describe('연 대상과 주소 · 표', () => {
  const t = { ref: 'bm:b1', corp: 'pl', kind: 'db', base: 'bm-linux' };
  it('담고 있으면 옮기지 않고(전체 · 그 구분 · 바탕), 아니면 그 대상의 칸으로', () => {
    for (const kind of ['', 'db', 'bm-linux']) { expect(coversTarget({ corp: 'pl', kind }, t)).toBe(true); expect(cellForTarget({ corp: 'pl', kind }, t)).toBe(null); }
    expect(cellForTarget({ corp: 'kr', kind: 'bm-linux' }, t)).toEqual({ corp: 'pl', kind: 'db' }); expect(cellForTarget(null, t)).toEqual({ corp: 'pl', kind: 'db' }); expect(cellForTarget({ corp: 'pl', kind: 'idrac' }, t)).toEqual({ corp: 'pl', kind: 'db' });
    expect(cellForTarget({ corp: 'kr', kind: '' }, null)).toBe(null);                                   // 대상을 읽지 못했으면 그대로
    expect(cellForTarget({ corp: 'kr', kind: '' }, { corp: '', kind: 'vm-linux', base: 'vm-linux' })).toEqual({ corp: '', kind: 'vm-linux' });   // 법인에 넣지 않은 대상
  });
  it('주소는 연 대상을 따라가고, 다시 읽으면 같은 대상이다 · 닫으면 대상이 빠진다', () => {
    expect(refFromHash(hashSegments(accountsHash('vm:vc-1:vm-10')))).toBe('vm:vc-1:vm-10'); expect(accountsHash('')).toBe('#/settings/key-vault/accounts'); expect(refFromHash(hashSegments(accountsHash('')))).toBe('');
  });
});

describe('공용 문구', () => {
  it('이름은 점 · 붙임표 뒤에서만 끊는다 — 이으면 원래 이름이고 낱말은 나뉘지 않는다', () => {
    expect(breakParts('b1-server.corp.example')).toEqual(['b1-', 'server.', 'corp.', 'example']);
    for (const n of ['b1-server.corp.example', '--a__b', 'CORP\\svc@x', '한글 이름', 'plain', '']) expect(breakParts(n).join('')).toBe(n); expect(breakParts(null)).toEqual([]);
  });
  it('풀지 못한 계정의 허용 기능은 ‘모름’ — 제한이 없는 계정만 ‘모든 기능’', () => {
    expect(acctFeaturesText({ features: null, featuresUnknown: true })).toBe('모름'); expect(acctFeaturesText({ features: null })).toBe('모든 기능'); expect(acctFeaturesText({ features: ['a'] }, [{ id: 'a', label: '사용률' }])).toBe('사용률');
  });
  it('백업에 들어가지 않는 것을 말한다', () => { expect(NOT_IN_BACKUP).toMatch(/구분 전체 계정은 포탈 백업에 들어가지 않습니다/); expect(NOT_IN_BACKUP).not.toContain('`'); });
});

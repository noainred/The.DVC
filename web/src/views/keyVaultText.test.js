// 키볼트 화면 문구(순수) — 못 읽은 수를 0 으로 보이지 않는가 · 상태마다 다른 말을 하는가.
import { describe, it, expect } from 'vitest';
import { vaultHeadline, vaultKpis, firstMoveText, kindRow } from './keyVaultText.js';

const on = (over = {}) => ({ policy: 'encrypted', bm: { mode: 'on', targets: 5, held: 3, lost: [], lostTotal: 0, shadowed: 1, pending: null, otherKey: false, ...over }, kinds: [{ key: 'bm-linux', name: '베어메탈 Linux', store: 'vault', counts: { targets: 5, own: 3, shared: 1, waiting: 0, edge: 0, none: 1, unread: 0, osUnknown: 2 } }, { key: 'vm-linux', name: 'VM Linux', store: 'legacy', counts: null }] });

describe('키볼트 상태 띠', () => {
  it('상태마다 다른 말', () => {
    expect(vaultHeadline(on()).tone).toBe('ok');
    expect(vaultHeadline({ policy: 'plain', bm: { mode: 'off' } })).toMatchObject({ tone: 'muted', link: { href: '#/settings/secrets' } });
    expect(vaultHeadline({ policy: 'unavailable', bm: { mode: 'off' } }).tone).toBe('bad');
    expect(vaultHeadline({ policy: 'encrypted', rebuildGuide: '파일을 옮기세요', bm: { mode: 'unreadable', issue: { reason: '읽지 못했습니다.' } } }).text).toMatch(/접속하지 않습니다.*파일을 옮기세요/);
    expect(vaultHeadline(on({ otherKey: true })).title).toMatch(/키가 다름/);
    expect(vaultHeadline({ ...on(), policy: 'unavailable' }).title).toBe('읽기만 됨');
    expect(vaultHeadline(on({ pending: { reason: '디스크' } })).tone).toBe('warn');
    expect(vaultHeadline(on({ lost: [{ id: 'a' }], lostTotal: 1 })).tone).toBe('warn');
  });
  it('백틱을 쓰지 않는다(BoldText 는 강조만 해석한다)', () => {
    for (const v of [on(), on({ otherKey: true }), on({ pending: {} }), { policy: 'plain', bm: { mode: 'off' } }, { policy: 'encrypted', bm: { mode: 'unreadable' } }]) expect(vaultHeadline(v).text).not.toMatch(/`/);
  });
});
describe('키볼트 숫자', () => {
  it('켜지지 않았거나 못 읽으면 0 이 아니라 —', () => {
    for (const v of [{ policy: 'plain', bm: { mode: 'off' }, kinds: [] }, { policy: 'encrypted', bm: { mode: 'unreadable' }, kinds: [{ key: 'bm-linux', counts: null, unreadable: true }] }]) for (const k of vaultKpis(v)) expect(k.n).toBe('—');
    expect(vaultKpis(on()).map((k) => k.n)).toEqual(['3', '0', '1', '1']);
  });
  it('구분 줄 — 옮기지 않은 구분은 세지 않는다 · 못 읽은 목록은 이유를 적는다', () => {
    const [a, b] = on().kinds.map(kindRow);
    expect(a).toMatchObject({ store: '키볼트', targets: '5', own: '3', none: '1' }); expect(a.note).toMatch(/2대/);
    expect(b).toMatchObject({ store: '그 기능의 지금 저장소', targets: '—', none: '—' });
    expect(kindRow({ key: 'bm-linux', name: 'x', store: 'vault', counts: null, unreadable: true }).note).toMatch(/읽지 못해/);
  });
  it('처음 옮긴 결과 — 없으면 빈 글자', () => {
    expect(firstMoveText({}, String)).toBe(''); expect(firstMoveText({ first: { at: 1, moved: 3, lost: 0 } }, () => 'T')).toBe('T 에 베어메탈 서버 비밀번호 3건을 옮겼습니다.');
    expect(firstMoveText({ first: { at: 1, moved: 3, lost: 2 } }, () => 'T')).toMatch(/2건은 암호를 풀지 못해/);
  });
});

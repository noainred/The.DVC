// v3.81.0 묶음 C ⑨ 그룹별 쓰기 권한 — 화면 판정 · 문구(focusMonAclText.js). 판정은 서버가 내려 준 groupAcl 값만 읽는다.
import { describe, it, expect } from 'vitest';
import { aclInfo, aclBadge, canWriteTarget, blockedNames, blockedText, aclSavedText, sessionWritable, settledText, groupEditIssue, groupAliasText, ACL_NO_WRITE, ACL_NOTE, ACL_GROUP_OWNER_ONLY } from './focusMonAclText.js';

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
  it('서버가 내려 준 잠금 목록(같은 기계의 별칭까지)이 그룹 이름보다 먼저 — 반증 acl-5 · acl-6', () => {
    const blocked = new Set(['x2']);
    expect(canWriteTarget(G, { id: 'x1', group: 'DB' }, blocked)).toBe(true);   // 목록이 있으면 목록만 본다
    expect(canWriteTarget(G, { id: 'x2', group: '' }, blocked)).toBe(false);  // 그룹 없는 별칭도 잠김
    expect(canWriteTarget(G, { id: 'x1', group: 'DB' }, null)).toBe(false);   // 옛 응답(목록 없음)은 그룹으로
    expect(blockedNames(G, ['x1', 'x2'], new Map([['x1', { id: 'x1', name: 'a' }], ['x2', { id: 'x2', name: 'b' }]]), blocked)).toEqual(['b']);
    expect(sessionWritable({ targets: ['x1', 'x2'] }, blocked)).toBe(false);
    expect(sessionWritable({ targets: ['x1'] }, blocked)).toBe(true);
    expect(sessionWritable({ targets: ['x2'] }, null)).toBe(true);
    const st = settledText([{ status: 'fulfilled' }, { status: 'rejected', reason: { body: { reason: '쓰기 제한 그룹' } } }], '끝냄', '못 끝낸 것');
    expect(st).toEqual({ tone: 'bad', text: '못 끝낸 것 1건 — 쓰기 제한 그룹' });
    expect(settledText([{ status: 'fulfilled' }], '끝냄', 'x')).toEqual({ tone: 'ok', text: '끝냄' });
  });
  it('반증 3차 — 같은 서버 판정을 그대로 말한다(같은 IP · 같은 담당 노드의 다른 등록만 · 둘째 IP 는 따로) · 403 까닭 등록 이름이 보인다', () => {
    for (const t of [ACL_NO_WRITE, ACL_NOTE]) {
      expect(t).toContain('같은 IP · 같은 담당 노드의 다른 등록');
      expect(t).toContain('포트 · 계정만 다른 것');
      expect(t).not.toMatch(/호스트 이름|같은 VM|같은 서버로 보이는/);   // 권한은 추정 근거(호스트 이름 · VM)를 쓰지 않는다
    }
    expect(ACL_NOTE).toContain('다른 IP 로 등록한 것(둘째 NIC 등)은 따로 보므로');
    // 반증 4차 acl4-2(사실 정정): 소유자가 넣을 수 있는 것은 이미 있는 등록뿐 — 목록 밖 계정의 새 등록(다른 IP)은 막지 못한다고 말한다
    expect(ACL_NOTE).toContain('이미 있는 그런 등록은 이 그룹에도 넣으세요');
    expect(ACL_NOTE).toContain('다른 IP 로 새로 등록하는 것은 막지 못합니다');
    // 서버 403 의 사유에 까닭이 된 등록 이름이 들어 있다 — 묶음 요청의 실패 문구가 그대로 보인다
    const body = { code: 'group-acl', via: [{ id: 'fm-1', name: 'db-31', group: 'DB' }], reason: '쓰기 제한 그룹(‘DB’)의 서버(같은 IP · 같은 담당 노드의 다른 등록 포함)는 그 그룹에 지정된 계정만 바꿀 수 있습니다 — 같은 IP · 담당 노드의 다른 등록 ‘db-31’ 때문입니다.' };
    expect(settledText([{ status: 'rejected', reason: { body } }], '끝냄', '못 끝낸 것').text).toContain('‘db-31’ 때문');
  });
  it('반증 4차 acl4-1 — 그룹 카드의 이름 바꾸기 · 지우기: 그룹 서버 가운데 잠긴 것(별칭)이 있으면 둘 다 막는다', () => {
    const ts = [
      { id: 's', name: 'db-31', group: 'DB' }, { id: 'o1', name: 'db-31-ops', group: 'OPS' }, { id: 'o2', name: 'ops-2', group: 'OPS' },
      { id: 'dm', name: 'demo-1', group: 'OPS', demo: true }, { id: 'h1', name: 'h-1', group: 'H' }, { id: 'w1', name: 'was-1', group: 'WAS' },
      { id: 'n1', name: 'n-1', group: '' },
    ];
    const blocked = new Set(['s', 'o1', 'dm', 'n1']);
    expect(groupEditIssue(G, 'H', ts, blocked)).toEqual({ rename: '', remove: '' });                   // 잠긴 서버 없음 · 제한 없음
    const ops = groupEditIssue(G, 'OPS', ts, blocked);
    expect(ops.rename).toBe(groupAliasText(['db-31-ops'])); expect(ops.remove).toBe(ops.rename);      // 데모 서버는 세지 않는다(서버가 넣지 않는다)
    expect(groupEditIssue(G, 'DB', ts, blocked)).toEqual({ rename: ACL_NO_WRITE, remove: ACL_GROUP_OWNER_ONLY });
    expect(groupEditIssue(G, 'WAS', ts, blocked)).toEqual({ rename: '', remove: ACL_GROUP_OWNER_ONLY }); // 쓰는 계정 — 이름은 바꾸고 지우기는 소유자만
    expect(groupEditIssue(G, 'WAS', ts, new Set(['w1']))).toEqual({ rename: groupAliasText(['was-1']), remove: ACL_GROUP_OWNER_ONLY });
    expect(groupEditIssue({ WAS: { restricted: true, canWrite: true, writers: [] } }, 'WAS', ts, new Set(), true)).toEqual({ rename: '', remove: '' });   // 소유자 등급
    expect(groupEditIssue(G, 'OPS', ts, null)).toEqual({ rename: '', remove: '' });                     // 옛 응답(잠금 목록 없음)은 그룹 이름으로만
    expect(groupEditIssue(G, 'OPS', null, blocked)).toEqual({ rename: '', remove: '' });
    expect(groupAliasText([])).toBe('');
    expect(groupAliasText(['a', 'b', 'c', 'd'])).toBe('이 그룹 서버 4대(a, b, c 등)와 같은 IP · 같은 담당 노드의 다른 등록이 내가 못 쓰는 쓰기 제한 그룹에 있어 이 그룹의 이름을 바꾸거나 지울 수 없습니다(설정 소유자에게 요청하세요).');
  });
  it('문구에 백틱이 없다(BoldText 규약)', async () => {
    const M = await import('./focusMonAclText.js');
    for (const v of Object.values(M)) if (typeof v === 'string') expect(v).not.toContain('`');
  });
});

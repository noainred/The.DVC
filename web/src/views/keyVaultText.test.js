// 키볼트 화면 문구(순수) — 못 읽은 수를 0 으로 보이지 않는가 · 상태마다 다른 말을 하는가.
import { describe, it, expect } from 'vitest';
import { vaultHeadline, plainSwitchText, vaultKpis, vaultScopeText, lostTodo, firstMoveText, orphanText, kindRow, lostStoreText } from './keyVaultText.js';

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
  it('서버 목록을 못 읽었으면 — 저장 방식 탓으로 돌리지 않고 · 수는 모두 — · 옮긴 결과도 말하지 않는다', () => {
    for (const mode of ['off', 'on']) {   // 읽기 오류면 off(맞추지 않음) · 손상이면 on 에 빈 목록
      const v = { policy: 'encrypted', bm: { mode, targets: 0, held: 0, lost: [], lostTotal: 0, shadowed: 0, registryUnreadable: true, first: { at: 1, moved: 3 } }, kinds: [{ key: 'bm-linux', counts: null, unreadable: true }] };
      expect(vaultHeadline(v)).toMatchObject({ tone: 'bad', title: '서버 목록을 읽지 못함' }); for (const k of vaultKpis(v)) expect(k.n).toBe('—');
      expect(firstMoveText(v.bm, () => 'T')).toBe(''); expect(vaultScopeText(v)).not.toMatch(/옮겨져 있습니다/);
    }
  });
  it('손상(저장은 된다)과 읽기 오류(저장하지 않는다)를 다르게 말한다 · 저장 방식을 못 읽으면 새 비밀번호를 받지 않는다고 말한다', () => {
    const reg = (w) => vaultHeadline({ policy: 'encrypted', bm: { mode: 'on', lost: [], registryUnreadable: true, registryWritable: w } }).text;
    expect(reg(true)).toMatch(/빈 목록으로 시작/); expect(reg(true)).not.toMatch(/저장하지 않습니다/); expect(reg(false)).toMatch(/새 비밀번호도 저장하지 않습니다/);
    expect(vaultHeadline({ policy: 'unavailable', bm: { mode: 'off' } }).text).toMatch(/새 비밀번호는 저장하지 않습니다/);
  });
  it('옮겨져 있다는 말은 실제로 옮겼을 때만 · 비밀번호를 받지 않는 상태에서는 다시 넣으라고 하지 않는다', () => {
    expect(vaultScopeText(on())).toMatch(/옮겨져 있습니다/);
    for (const v of [{ policy: 'plain', bm: { mode: 'off' } }, on({ pending: { reason: 'x' } }), { policy: 'encrypted', bm: { mode: 'unreadable' } }]) expect(vaultScopeText(v)).not.toMatch(/옮겨져 있습니다/);
    expect(lostTodo(on({ lostTotal: 1 }))).toBe(''); expect(lostTodo(on({ otherKey: true }))).toMatch(/원래 암호화 키/); expect(lostTodo({ ...on(), policy: 'unavailable' })).toMatch(/저장 방식을 먼저/);
    expect(vaultKpis(on({ otherKey: true, lostTotal: 2 }))[1]).toMatchObject({ n: '2', tone: 'bad' }); expect(vaultKpis(on({ otherKey: true, lostTotal: 2 }))[1].sub).not.toMatch(/다시 넣/);
  });
  it('서버 목록 손상 — 키볼트를 쓰지 않는 포탈에는 키볼트 말을 하지 않고 · 겹친 고장(저장 방식 · 저장소)을 가리지 않는다', () => {
    const t = (over) => vaultHeadline({ policy: 'encrypted', ...over, bm: { mode: 'on', registryUnreadable: true, registryWritable: true, ...over.bm } }).text;
    expect(t({})).toMatch(/키볼트의 비밀번호는 지우지 않고/); expect(t({ policy: 'plain', bm: { mode: 'off' } })).not.toMatch(/키볼트/); expect(t({ policy: 'plain', bm: { mode: 'off' } })).not.toMatch(/저장하지 않습니다/);
    expect(t({ policy: 'unavailable' })).toMatch(/저장 방식.*읽지 못해 \*\*새 비밀번호를 저장하지 않습니다/); expect(t({ rebuildGuide: '파일을 옮기세요', bm: { mode: 'unreadable' } })).toMatch(/저장소도 읽지 못해.*파일을 옮기세요/);
  });
  it('키 · 공통 계정의 비밀도 못 풀면 — 초록이 아니고 · ‘영향이 없다’ 고 하지 않는다(암호화 키를 잃었다고 선언한 뒤에도)', () => {
    const v = on({ lostTotal: 0, lostUnused: 0, lostBlocked: 2 }); expect(vaultHeadline(v)).toMatchObject({ tone: 'warn', link: { href: '#/settings/ssh-access' } }); expect(vaultHeadline(v).text).toMatch(/2대는.*접속하지 않습니다/); expect(vaultHeadline(v).text).not.toMatch(/아래 서버/);
    expect(vaultKpis(v)[1]).toMatchObject({ n: '2', tone: 'bad' }); expect(vaultKpis(v)[1].sub).toMatch(/접속에 쓸 SSH 키 · 공통 계정이 없거나 풀지 못했습니다/); expect(vaultKpis(v)[1].sub).not.toMatch(/영향이 없|모두 풀 수/);
    expect(vaultHeadline(on({ lost: [{ id: 'a' }], lostTotal: 1, lostBlocked: 1 })).text).toMatch(/아래 서버는.*1대는/);
  });
  it('키가 다르면서 저장 방식도 못 읽으면 할 일은 맨 위 띠와 같은 말(원래 키)이다', () => { expect(lostTodo({ policy: 'unavailable', bm: { mode: 'on', otherKey: true } })).toMatch(/원래 암호화 키/); });
  it('키를 정말 잃었다고 확정하고 재시작했으면 — ‘원래 키를 되돌리라’ 가 아니라 다시 넣으라고 한다 · 서버 목록 손상과 키 다름이 겹치면 함께 말한다', () => {
    const v = on({ lostBlocked: 2 }); expect(vaultHeadline(v).text).toMatch(/그 키 · 계정이 없거나 풀지 못해.*그 키 · 계정을 확인하세요\(.*원래 키를 되돌리고 재시작/); const l = vaultHeadline({ ...v, keyLost: true }).text; expect(l).toMatch(/비밀번호를 다시 넣으세요/); expect(l).not.toMatch(/되돌리/);
    expect(vaultHeadline(on({ registryUnreadable: true, registryWritable: true, otherKey: true })).text).toMatch(/암호화 키도.*\*\*새 비밀번호를 저장하지 않습니다/); expect(vaultHeadline(on({ registryUnreadable: true, registryWritable: true })).text).not.toMatch(/암호화 키도/);
  });
  it('서버 목록 파일이 없고 예전 보존본만 있으면 — ‘방금 손상돼 옮겼다’ 고 하지 않는다 · 되돌린 목록의 비밀번호가 키볼트 값을 대신한다고 말한다', () => {
    const v = (o) => vaultHeadline({ ...on({ registryUnreadable: true, registryWritable: true, ...o }) }); const gone = v({ registryGone: true }); const now = v({});
    expect([gone.title, now.title]).toEqual(['서버 목록 파일이 없음', '서버 목록이 손상됨']); expect(gone.text).toMatch(/가 없고 예전에 손상돼 옮겨 둔 보존본/); expect(gone.text).toMatch(/최근 백업을 복원하거나\(보존본은/); expect(now.text).not.toMatch(/최근 백업|가 없고/);
    for (const t of [gone.text, now.text]) expect(t).toMatch(/키볼트의 값을 그 값으로 바꿉니다/); expect(v({ registryGone: true, mode: 'off' }).text).not.toMatch(/키볼트/);
  });
  it('키 확인 값이 아직 없으면 — 키가 바뀌었다고 단정하지 않는다(제목 · 할 일 · 손상에 겹친 말)', () => {
    const none = { otherKey: true, keyCheck: 'none' }; const h = vaultHeadline(on(none)); expect(h).toMatchObject({ tone: 'bad', title: '저장된 비밀번호를 풀지 못함' }); expect(h.text).toMatch(/키가 바뀌었거나, 예전에 키를 잃은 뒤 남은 값.*SECRETS_KEY_LOST=true/);
    expect(vaultHeadline(on({ otherKey: true, keyCheck: 'other' })).title).toBe('암호화 키가 다름'); expect(lostTodo({ policy: 'encrypted', bm: none })).toMatch(/암호화 키부터 확인/); expect(lostTodo({ policy: 'encrypted', bm: { otherKey: true, keyCheck: 'other' } })).toMatch(/원래 암호화 키를 되돌리고/);
    const also = (k) => vaultHeadline(on({ registryUnreadable: true, registryWritable: true, otherKey: true, keyCheck: k })).text; expect(also('none')).toMatch(/풀지 못해 \*\*새 비밀번호를 저장하지 않습니다\*\* — 암호화 키부터 확인/); expect(also('other')).toMatch(/원래 키를 먼저 되돌리세요/);
  });
  it('목록에 없는 비밀번호 가운데 지금 키로 풀지 못하는 것 — ‘돌아오면 이어진다’ 고 하지 않는다', () => {
    const t = (n, lost) => orphanText({ mode: 'on', orphans: { n, lost } }); expect(t(3, 0)).toMatch(/다시 이어집니다/); expect(t(3, 0)).not.toMatch(/풀지 못해/);
    expect(t(3, 1)).toMatch(/다시 이어집니다.*그 가운데 1건은 지금 암호화 키로 풀지 못해/); expect(t(2, 2)).toMatch(/모두 지금 암호화 키로 풀지 못해/); expect(t(2, 2)).not.toMatch(/다시 이어집니다/);
  });
  it('자기 비밀번호가 하나도 없는 포탈 — 새 비밀번호를 받지 못하거나 키 · 공통 계정으로 붙는 서버가 못 붙으면 초록이 아니다(여섯 번째 반증 R6)', () => {
    const no = vaultHeadline(on({ held: 0, writeIssue: { code: 'SECRETS_KEY_MISSING', reason: '암호화 키를 쓸 수 없습니다.' }, blockedAuth: 3 }));
    expect(no).toMatchObject({ tone: 'bad', title: '새 비밀번호를 저장할 수 없음' }); expect(no.text).toMatch(/^암호화 키를 쓸 수 없습니다\. SSH 키 · 공통 계정으로 붙는 서버 3대는/); expect(no.text).not.toMatch(/이미 저장한 비밀번호로는 접속/);
    expect(vaultHeadline(on({ writeIssue: { code: 'x', reason: '읽기 전용입니다.' } })).text).toBe('읽기 전용입니다. 이미 저장한 비밀번호로는 접속합니다.');
    const lostToo = on({ writeIssue: { code: 'x', reason: '읽기 전용입니다.' }, lost: [{ id: 'a' }], lostTotal: 1 }); expect(vaultHeadline(lostToo).text).toMatch(/풀지 못해 접속하지 않습니다\.$/); expect(lostTodo(lostToo)).toMatch(/맨 위 안내를 먼저/);
    const b = on({ blockedAuth: 3 }); expect(vaultHeadline(b)).toMatchObject({ tone: 'warn', title: '접속하지 못하는 서버가 있음', link: { href: '#/settings/ssh-access' } }); const k = vaultKpis(b)[1]; expect(k).toMatchObject({ n: '0', tone: 'warn' }); expect(k.sub).toMatch(/^3대는 접속에 쓸/);
    expect(vaultHeadline(on({ pending: { reason: '디스크' }, writeIssue: { code: 'x', reason: 'r' } })).title).toBe('저장소에 아직 쓰지 못함');
    // 일곱 번째 반증 — 아직 쓰지 못함 · 저장 방식을 못 읽음에서도 새 비밀번호가 거절된다는 것과 못 붙는 서버를 말한다
    expect(vaultHeadline(on({ pending: { reason: '디스크.' }, writeIssue: { code: 'x', reason: 'r' } })).text).toMatch(/그동안 \*\*새 비밀번호는 저장하지 않습니다\*\*/); expect([vaultScopeText({ policy: 'plain', bm: { mode: 'off' } }), kindRow({ key: 'bm-linux', name: 'n', store: 'legacy', unreadable: true }, 'off').store, kindRow({ key: 'idrac', name: 'n', store: 'legacy' }, 'on').store]).toEqual(['구분 하나씩 옮기며 베어메탈 서버의 비밀번호가 첫 번째입니다 — 저장 방식이 암호화일 때만 옮깁니다.', '확인하지 못함', '그 기능의 지금 저장소']); expect(vaultHeadline(on({ pending: { reason: '디스크.' } })).text).not.toMatch(/새 비밀번호는/);
    const pol = vaultHeadline({ ...on({ blockedAuth: 5 }), policy: 'unreadable' }); expect(pol.title).toBe('읽기만 됨'); expect(pol.text).toMatch(/서버 5대는/); expect(pol.text).not.toMatch(/이미 저장한 비밀번호로는 접속합니다/);
    expect(vaultHeadline(on({ fileSealed: 2 }))).toMatchObject({ tone: 'warn', title: '등록부 파일에 아직 적지 못함' }); expect(vaultHeadline(on({ fileSealed: 2 })).text).toMatch(/2건/);
    const both = vaultHeadline(on({ pending: { reason: '손상.' }, fileSealed: 2, blockedAuth: 1 })).text; expect(both).toMatch(/^손상\. 접속은 이어지고.*재시작하지 마세요\*\* — 비밀번호 2건.*서버 1대는/); expect(vaultHeadline(on({ pending: { reason: '손상.' } })).text).not.toMatch(/재시작/);
    const kind = { key: 'bm-linux', store: 'vault', counts: {} }; expect(kindRow(kind, 'on').tone).toBe('ok'); expect(kindRow(kind, 'on', { code: 'x' }).tone).toBe('warn');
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
  it('못 푼 비밀번호 — 쓰이지 않는 것은 접속에 영향이 없다고 말하고 빨갛게 하지 않는다', () => {
    const idle = vaultKpis(on({ lostTotal: 0, lostUnused: 2 }))[1]; expect(idle).toMatchObject({ n: '2', tone: '' }); expect(idle.sub).toMatch(/2건은 쓰이지 않는/); expect(idle.sub).not.toMatch(/다시 넣/); expect(vaultHeadline(on({ lostUnused: 2 })).tone).toBe('ok');
    expect(vaultKpis(on({ lostTotal: 1, lostUnused: 2 }))[1]).toMatchObject({ n: '3', tone: 'bad' });
  });
  it('— 아래에는 할 일을 말하지 않는다 · 0 이면 다시 넣으라고 하지 않는다(화면 확인에서 나온 어긋남)', () => {
    for (const v of [{ policy: 'plain', bm: { mode: 'off' }, kinds: [] }, { policy: 'encrypted', bm: { mode: 'unreadable' }, kinds: [] }, { policy: 'unavailable', bm: { mode: 'off' }, kinds: [] }]) for (const k of vaultKpis(v)) expect(k.sub).toBe('');
    for (const v of [on(), { ...on(), policy: 'unavailable' }]) expect(vaultKpis(v)[1].sub).toBe('모두 풀 수 있습니다');
    expect(vaultKpis(on({ lostTotal: 1 }))[1].sub).toMatch(/다시 넣어야/);
  });
  it('저장소를 못 읽는 중이면 구분 줄도 초록이 아니다(옮기지 않은 구분은 그대로)', () => {
    const [a, b] = on().kinds.map((k) => kindRow(k, 'unreadable'));
    expect(a).toMatchObject({ tone: 'bad' }); expect(a.store).toMatch(/읽지 못함/); expect(b.tone).toBe('muted');
  });
  it('구분 줄 — 옮기지 않은 구분은 세지 않는다 · 못 읽은 목록은 이유를 적는다', () => {
    const [a, b] = on().kinds.map(kindRow);
    expect(a).toMatchObject({ store: '키볼트', targets: '5', own: '3', none: '1' }); expect(a.note).toMatch(/2대/);
    expect(b).toMatchObject({ store: '그 기능의 지금 저장소', targets: '—', none: '—' });
    const gone = kindRow({ key: 'bm-linux', name: 'x', store: 'vault', counts: null, unreadable: true });
    expect(gone.note).toMatch(/서버 목록이 없어/); expect(gone.tone).toBe('muted');   // 서버 목록이 없는데 초록 칩이면 거짓이다
  });
  it('처음 옮긴 결과 — 없으면 빈 글자', () => {
    expect(firstMoveText({}, String)).toBe(''); expect(firstMoveText({ first: { at: 1, moved: 3, lost: 0 } }, () => 'T')).toBe('T 에 베어메탈 서버 비밀번호 3건을 옮겼습니다.');
    expect(firstMoveText({ first: { at: 1, moved: 3, lost: 2 } }, () => 'T')).toMatch(/2건은 암호를 풀지 못해/);
    expect(firstMoveText({ first: { at: 1, moved: 0, lost: 0 } }, () => 'T')).toBe(''); expect(firstMoveText({ first: { at: 1, moved: 0, lost: 2 } }, () => 'T')).toMatch(/0건을 옮겼습니다 — 2건은/);
  });
  it('서버 목록에 없는 비밀번호 — 몇 건 · 접속에 쓰지 않음 · 스스로 지우지 않음 · 켜져 있을 때만', () => {
    const t = orphanText({ mode: 'on', orphans: { n: 1200, lost: 0 } });
    expect(t).toMatch(/비밀번호 1,200건이/); expect(t).toMatch(/접속에는 쓰지 않고 포탈이 스스로 지우지도 않습니다/); expect(t).toMatch(/돌아오면 다시 이어집니다/); expect(t).not.toContain('`');
    for (const v of [undefined, {}, { mode: 'off', orphans: { n: 2 } }, { mode: 'unreadable', orphans: { n: 2 } }, { mode: 'on', orphans: { n: 0 } }, { mode: 'on' }]) expect(orphanText(v)).toBe('');
  });
});

/* 변이 검증에서 살아남은 줄(원본은 맞게 동작 — 지키는 시험이 없었다) */
const onView = (over = {}) => ({ policy: 'encrypted', bm: { mode: 'on', targets: 5, held: 3, lost: [], lostTotal: 0, shadowed: 1, pending: null, otherKey: false, ...over }, kinds: [] });
describe('키볼트 문구 — 변이 검증 보강', () => {
  it('서버 목록 손상에 저장소도 못 읽는 중이면 — 비밀번호를 지우지 않고 두었다고 단정하지 않고 · 안내가 없어도 undefined 를 보이지 않는다', () => {
    const t = vaultHeadline({ policy: 'encrypted', bm: { mode: 'unreadable', registryUnreadable: true, registryWritable: true } }).text;
    expect(t).toMatch(/키볼트 저장소도 읽지 못해/); expect(t).not.toMatch(/지우지 않고 두었습니다/); expect(t).not.toMatch(/undefined/); expect(t).not.toMatch(/ {2}/);
  });
  it('서버 비밀번호만 못 풀었으면 서버 접속 화면으로 보내지 않는다(할 일은 아래 표)', () => {
    const h = vaultHeadline(onView({ lost: [{ id: 'a' }], lostTotal: 1 })); expect(h.tone).toBe('warn'); expect(h.link).toBeUndefined();
  });
  it('저장소를 못 읽는 중(—)에는 못 푼 수가 실려 와도 빨갛게 하지 않는다', () => {
    const k = vaultKpis({ policy: 'encrypted', bm: { mode: 'unreadable', lost: [], lostTotal: 1, lostUnused: 1, lostBlocked: 2 }, kinds: [] })[1]; expect(k).toMatchObject({ n: '—', sub: '', tone: '' });
  });
});

describe('구분 · 구분 전체 계정 때문에 못 붙는 서버(status.bm.blockedVault)', () => {
  const head = (blockedVault, over = {}, top = {}) => vaultHeadline({ ...on({ blockedVault, ...over }), ...top });
  it('하나라도 있으면 초록이 아니고, 원인마다 할 일을 말한다 — SSH 키 저장소를 보라고 하지 않는다', () => {
    const kind = head({ n: 3, kindMissing: 3, noAccount: 0 }); expect(kind).toMatchObject({ tone: 'warn', title: '접속하지 못하는 서버가 있음', link: { href: '#/settings/key-vault/kinds' } });
    expect(kind.text).toMatch(/구분이 키볼트에 없는 서버 3대는 접속하지 않습니다.*같은 키로 구분을 다시 만들거나/); expect(kind.text).not.toMatch(/SSH 키|서버 접속에서|걸린 계정이 없는/);
    const none = head({ n: 2, kindMissing: 0, noAccount: 2 }); expect(none.tone).toBe('warn'); expect(none.text).toMatch(/걸린 계정이 없는 서버 2대.*계정을 다시 넣으세요/); expect(none.text).not.toMatch(/구분이 키볼트에 없는|SSH 키/); expect(none.link).toBeUndefined();
    const other = head({ n: 4, kindMissing: 0, noAccount: 0 }); expect(other.text).toMatch(/읽지 못했거나 쓸 수 없는 서버 4대/); expect(other.text).not.toMatch(/다시 만들거나|다시 넣으세요/);   // 원인을 모르면 할 일을 단정하지 않는다
  });
  it('나머지 수는 확실한 만큼만 — 구분 없음에는 승인 전 서버도 들어 있어 전체보다 클 수 있다', () => {
    expect(head({ n: 9, kindMissing: 3, noAccount: 2 }).text).toMatch(/쓸 수 없는 서버 4대/); const over = head({ n: 0, kindMissing: 5, noAccount: 0 }); expect(over.tone).toBe('warn'); expect(over.text).toMatch(/없는 서버 5대/); expect(over.text).not.toMatch(/쓸 수 없는 서버/);
    for (const x of [undefined, null, {}, { n: 0, kindMissing: 0, noAccount: 0 }, { n: null }]) expect(head(x).tone).toBe('ok');
  });
  it('SSH 키 · 공통 계정 쪽과 겹쳐도 둘 다 말한다 · 다른 고장이 위에 있어도 빠지지 않는다', () => {
    const both = head({ n: 1, kindMissing: 0, noAccount: 1 }, { blockedAuth: 2 }); expect(both.text).toMatch(/공통 계정으로 붙는 서버 2대/); expect(both.text).toMatch(/걸린 계정이 없는 서버 1대/); expect(both.link.href).toBe('#/settings/ssh-access');
    const bv = { n: 1, kindMissing: 1, noAccount: 0 }; const said = /구분이 키볼트에 없는 서버 1대/;
    expect(head(bv, { writeIssue: { reason: '디스크가 가득 찼습니다.' } })).toMatchObject({ tone: 'bad', text: expect.stringMatching(said) }); expect(head(bv, { pending: { reason: '디스크' } }).text).toMatch(said); expect(head(bv, {}, { policy: 'unavailable' }).text).toMatch(said); expect(head(bv, { mode: 'off' }, { policy: 'unavailable' }).text).toMatch(said);
  });
  it('평문 — 저장한 계정은 지워진 것이 아니라 쓰지 않을 뿐이다. ‘걸린 계정이 없으니 다시 넣으세요’ 라고 하지 않는다(그대로 하면 거절된다)', () => {
    const h = (blockedVault, over = {}) => vaultHeadline({ policy: 'plain', bm: { mode: 'off', blockedVault, ...over } }); const x = h({ n: 3, kindMissing: 0, noAccount: 2 }, { blockedPart: { auth: 0, vault: 1 } });
    expect(x.tone).toBe('warn'); expect(x.text).toMatch(/평문인 동안에는 .*서버 \*\*3대는 접속하지 않습니다\*\*.*지우지 않았고, 저장 방식을 암호화로 바꾸면 다시 씁니다\. 그 가운데 1대는 전용 계정을 일부 기능에만/); expect(x.text).not.toMatch(/다시 넣으세요|걸린 계정이 없는|`/);
    expect(h({ n: 0, kindMissing: 0, noAccount: 0 }).tone).toBe('muted'); expect(h({ n: 0, kindMissing: 0, noAccount: 0 }).text).not.toMatch(/접속하지 않습니다/);
  });
  it('일부 기능만 막힌 수 — 서버가 통째로 멈춘 것으로 읽히지 않게 덧붙인다. 없거나 모르면 말하지 않는다', () => {
    const none = { n: 2, kindMissing: 0, noAccount: 2 }; const part = /그 가운데 (\d)대는 전용 계정을 일부 기능에만 쓰는 서버라, 전용 계정을 쓰지 않는 기능만 접속하지 못합니다/; expect(head(none, { blockedPart: { auth: 0, vault: 2 } }).text.match(part)?.[1]).toBe('2'); expect(head({ n: 0, kindMissing: 0, noAccount: 0 }, { blockedAuth: 2, blockedPart: { auth: 1, vault: 0 } }).text.match(part)?.[1]).toBe('1');
    for (const blockedPart of [undefined, null, {}, { auth: 0, vault: 0 }, { vault: null }]) expect(head(none, { blockedPart }).text).not.toMatch(part);
  });
  it('평문으로 바꾸기 전 — 멈출 서버가 없으면 말하지 않고, 수를 모르면 모른다고 한다', () => {
    expect(plainSwitchText({ bm: { kvUsers: 0 } })).toBe(''); expect(plainSwitchText({ bm: { kvUsers: 1200 } })).toMatch(/\*\*1,200대의 접속이 멈춥니다\*\*/); for (const x of [null, undefined, {}, { bm: {} }, { bm: { kvUsers: null } }, { bm: { kvUsers: '3' } }]) expect(plainSwitchText(x)).toMatch(/몇 대인지는 읽지 못했습니다/);
  });
  it('숫자 칸도 ‘모두 풀 수 있습니다’ 라고 하지 않는다', () => {
    const ok = vaultKpis(on()).map((k) => k.sub).join('|'); expect(ok).toContain('모두 풀 수 있습니다');
    const all = vaultKpis(on({ blockedVault: { n: 2, kindMissing: 0, noAccount: 2 } })); expect(all.map((k) => k.sub).join('|')).toMatch(/2대는 구분이나 구분 전체 계정 때문에 접속하지 않습니다/); expect(all.map((k) => k.sub).join('|')).not.toContain('모두 풀 수 있습니다'); expect(all.some((k) => k.tone === 'warn')).toBe(true);
  });
});
describe('백업에 들어가지 않는 것 · 정상일 때의 말', () => {
  it('저장소가 새로 만들어졌을 때 · 못 읽을 때 — 포탈 백업으로는 돌아오지 않는다고 말한다', () => {
    const t = lostStoreText({ mayBeLost: true }); expect(t).toMatch(/사라졌을 수 있습니다/); expect(t).toMatch(/포탈 백업에 들어가지 않습니다 — 포탈 백업을 되돌려도 돌아오지 않습니다/); expect(t).not.toContain('`'); expect(lostStoreText({ mayBeLost: false })).toBe(''); expect(lostStoreText(null)).toBe('');
    expect(vaultHeadline({ policy: 'encrypted', bm: { mode: 'unreadable', issue: { reason: '읽지 못했습니다.' } } }).text).toMatch(/포탈 백업에 들어가지 않습니다/);
  });
  it('정상 — 시안의 칸 그대로 ‘암호화 · 값을 저장할 수 있습니다’ 와 흐린 설명', () => { expect(vaultHeadline(on())).toEqual({ tone: 'ok', title: '암호화', strong: '값을 저장할 수 있습니다', text: '평문 방식이면 저장 · 가져오기가 막힙니다' }); });
});

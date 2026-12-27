// 키볼트 ‘계정 — 법인 × 구분’ 탭의 셈 · 칸 모양 · 문구(accountsView.js). 숫자 · 문구의 기준은 컨펌한 시안 2판 ②(docs/design/key-vault/Vault.dc.html).
import React from 'react';
import { describe, it, expect } from 'vitest';
import { sortChildren } from '../../components/sortableText.js';
import * as V from './accountsView.js';
import { STATE } from './kvText.js';

const DAY = 86_400_000; const NOW = Date.UTC(2026, 11, 22, 3, 0, 0);
const K = (key, name, family, os, o = {}) => ({ key, name, base: key, family, os, custom: false, hidden: false, ...o });
const KINDS = [
  K('bm-linux', '베어메탈 Linux', 'bm', 'linux'), K('bm-windows', '베어메탈 Windows', 'bm', 'windows'), K('vm-linux', 'VM Linux', 'vm', 'linux'), K('vm-windows', 'VM Windows', 'vm', 'windows'),
  K('idrac', 'iDRAC', 'idrac', ''), K('network', '네트워크 장비', 'network', ''), K('db', 'DB 서버', 'bm', 'linux', { base: 'bm-linux', custom: true }),
];
const C = (corp, kind, covered, total, o = {}) => ({ corp, kind, total, covered, none: total - covered - (o.pending || 0) - (o.unknown || 0) - (o.edge || 0), pending: 0, unknown: 0, edge: 0, stopped: 0, unverified: 0, ...o });
const CELLS = [
  C('kr', 'bm-linux', 412, 412, { stopped: 1, unverified: 1 }), C('kr', 'bm-windows', 96, 96), C('kr', 'vm-linux', 1187, 1204, { unverified: 3 }), C('kr', 'vm-windows', 380, 380), C('kr', 'idrac', 502, 508), C('kr', 'network', 12, 12), C('kr', 'db', 38, 38),
  C('pl', 'bm-linux', 88, 88), C('pl', 'vm-linux', 236, 240), C('pl', 'vm-windows', 0, 61), C('pl', 'network', 4, 4),
  C('us', 'bm-linux', 120, 131, { unknown: 4, stopped: 3 }), C('us', 'network', 3, 6),
];
const view = (o = {}) => ({ kinds: KINDS, corps: [{ id: 'kr', name: '한국' }, { id: 'pl', name: '폴란드' }, { id: 'us', name: '미국 동부' }], cells: CELLS, errors: {}, missing: [], ...o });
const ix = V.indexCells(CELLS); const col = (key, mode = 'kind', kinds = KINDS) => V.columnsOf(kinds, mode).find((c) => c.key === key || c.key === `${mode}:${key}`);
const row = (o) => ({ ref: 'bm:1', name: 'kr-app-101', addr: '192.0.2.101:22', kind: 'bm-linux', base: 'bm-linux', level: 'base', who: 'svc_mon', acct: 'a1', auth: 'ssh-key', features: null, state: 'ok', group: '', groupId: '', edge: '', lastOkAt: 0, setAt: null, ...o });

describe('묶어 보기 — 열과 합계', () => {
  it('구분별은 사용자 구분까지 한 열씩, 숨긴 구분은 뺀다', () => {
    expect(V.columnsOf(KINDS).map((c) => c.label)).toEqual(['베어메탈 Linux', '베어메탈 Windows', 'VM Linux', 'VM Windows', 'iDRAC', '네트워크 장비', 'DB 서버']);
    expect(V.columnsOf(KINDS).find((c) => c.key === 'db').custom).toBe(true);
    expect(V.columnsOf(KINDS.map((k) => ({ ...k, hidden: k.key === 'idrac' }))).some((c) => c.key === 'idrac')).toBe(false);
  });
  it('종류별 · OS별은 기본 구분만 더한다 — 사용자 구분의 대상은 바탕에 이미 들어 있다(두 번 세지 않는다)', () => {
    expect(V.columnsOf(KINDS, 'type').map((c) => c.label)).toEqual(['VM', '베어메탈', 'iDRAC', '네트워크 장비']);
    expect(V.columnsOf(KINDS, 'os').map((c) => c.label)).toEqual(['Linux', 'Windows']);
    expect(V.cellOf(ix, 'kr', col('bm', 'type'), view()).sum).toMatchObject({ total: 508, covered: 508 });      // 412 + 96(DB 서버 38 은 더하지 않는다)
    expect(V.cellOf(ix, 'kr', col('vm', 'type'), view()).sum).toMatchObject({ total: 1584, covered: 1567, none: 17 });
    expect(V.cellOf(ix, 'kr', col('linux', 'os'), view()).sum).toMatchObject({ total: 1616, covered: 1599 });
  });
  it('숨긴 기본 구분도 묶음 합계에는 남는다(숨기기는 화면에서만 뺀다)', () => {
    const kinds = KINDS.map((k) => ({ ...k, hidden: k.key === 'vm-windows' }));
    expect(V.cellOf(ix, 'pl', col('vm', 'type', kinds), view({ kinds })).sum.total).toBe(301);
    expect(V.censusExtra('kind', [{ name: 'VM Windows' }])).toContain('숨긴 구분(VM Windows)');
    expect(V.censusExtra('kind', [])).toBe(''); expect(V.censusExtra('os')).toContain('iDRAC · 네트워크 장비'); expect(V.censusExtra('type', [{ name: 'x' }])).toBe('');
  });
});

describe('칸 모양', () => {
  it('시안의 막대 — 다 걸림 초록 · 조금 모자람 초록 · 하나도 없음 빨강 · 많이 모자람 노랑', () => {
    const bar = (covered, total, o) => V.barOf(C('x', 'y', covered, total, o));
    expect(bar(412, 412)).toEqual({ width: 100, tone: 'ok' }); expect(bar(1187, 1204)).toEqual({ width: 98, tone: 'ok' });
    expect(bar(0, 61)).toEqual({ width: 3, tone: 'bad' }); expect(bar(120, 131)).toEqual({ width: 91, tone: 'warn' }); expect(bar(3, 6)).toEqual({ width: 50, tone: 'warn' });
  });
  it('엣지가 정하거나 못 읽은 것만 남았으면 모자란 것으로 칠하지 않는다', () => {
    expect(V.barOf(C('x', 'y', 0, 10, { edge: 10 })).tone).toBe('muted'); expect(V.barOf(C('x', 'y', 5, 10, { unknown: 5 })).tone).toBe('muted');
    expect(V.barOf(C('x', 'y', 5, 10, { pending: 5 })).tone).toBe('warn');
  });
  it('칸이 없으면 ‘대상 없음’(기본 구분) · ‘—’(사용자 구분), 못 읽었으면 ‘모름’ — 서로 섞지 않는다', () => {
    expect(V.cellOf(ix, 'us', col('vm-linux'), view()).shape).toBe('none'); expect(V.cellOf(ix, 'us', col('db'), view()).shape).toBe('dash');
    const bad = view({ errors: { vm: { code: 'x', reason: '못 읽음' } } });
    expect(V.cellOf(ix, 'us', col('vm-linux'), bad)).toMatchObject({ shape: 'unknown', sort: '' }); expect(V.cellOf(ix, 'us', col('bm-linux'), bad).shape).toBe('count');
    expect(V.cellOf(ix, 'us', col('vm-linux'), view({ missing: ['vm'] })).shape).toBe('unknown');
  });
  it('일부만 읽은 묶음 칸은 수로 말하지 않는다 — 읽은 것은 귀띔에만', () => {
    const read = V.indexCells(CELLS.filter((c) => !c.kind.startsWith('vm-')));   // 못 읽은 바탕의 칸은 오지 않는다(server view.js census)
    const c = V.cellOf(read, 'kr', col('linux', 'os'), view({ errors: { vm: {} } }));
    expect(c.shape).toBe('unknown'); expect(c.sum).toBeUndefined(); expect(c.title).toContain('412대');
  });
  it('제목을 한 번 누르면 계정 없음이 많은 순이고, 대상 없음 · 모름은 어느 방향이든 뒤로 간다(STable 의 정렬과 맞물려)', () => {
    const cells = [C('a', 'vm-linux', 90, 100), C('b', 'vm-linux', 0, 61), C('c', 'vm-linux', 50, 50), C('d', 'vm-linux', 0, 1200)]; const m = V.indexCells(cells); const c = col('vm-linux');
    const trs = ['a', 'none', 'b', 'c', 'd'].map((id) => React.createElement('tr', { key: id }, React.createElement('td', { 'data-sort': V.cellOf(m, id, c, view()).sort }, id)));
    const order = (dir) => React.Children.toArray(sortChildren(trs, 0, dir)).map((e) => String(e.key).replace(/^\.\$/, ''));
    expect(order('asc')).toEqual(['d', 'b', 'a', 'c', 'none']); expect(order('desc')).toEqual(['c', 'a', 'b', 'd', 'none']);
  });
});

describe('법인의 합 — 왼쪽 목록 · 정지 열', () => {
  it('계정이 없는 대상 수 — 통째로 비면 빨강, 일부면 노랑, 없으면 초록', () => {
    const v = view(); const chip = (id) => V.gapChip(V.corpSum(v, ix, id));
    expect(chip('kr')).toMatchObject({ text: '23', tone: 'warn' }); expect(chip('pl')).toMatchObject({ text: '65', tone: 'bad' }); expect(chip('us')).toMatchObject({ text: '10', tone: 'warn' });
    const ok = V.indexCells([C('kr', 'bm-linux', 5, 5)]); expect(V.gapChip(V.corpSum(v, ok, 'kr'))).toMatchObject({ text: '0', tone: 'ok' });
    const dim = V.indexCells([C('kr', 'bm-linux', 3, 5, { unknown: 2 })]); expect(V.gapChip(V.corpSum(v, dim, 'kr'))).toMatchObject({ text: '0', tone: 'muted' });
    expect(V.gapChip(V.corpSum(v, V.indexCells([]), 'kr')).text).toBe('—');
    const own = V.indexCells([C('kr', 'bm-linux', 5, 10), C('kr', 'db', 1, 4)]); expect(V.gapChip(V.corpSum(v, own, 'kr')).text).toBe('5');   // 사용자 구분의 3대는 바탕의 5대 안에 있다
  });
  it('못 읽은 구분이 있으면 부분 합을 수로 말하지 않는다', () => {
    const s = V.corpSum(view({ errors: { vm: {} } }), ix, 'kr'); expect(s.none).toBe(6);
    expect(V.gapChip(s)).toMatchObject({ text: '모름', tone: 'muted' }); expect(V.stopCell(s).chips).toEqual([['bad', '정지 1'], ['warn', '미확인 1'], ['muted', '모름']]);
    expect(V.stopCell(V.corpSum(view({ errors: { bm: {}, vm: {} } }), ix, 'kr')).sort).toBe('');
  });
  it('정지가 많은 순 → 미확인이 많은 순으로 정렬된다', () => {
    const at = (id) => Number(V.stopCell(V.corpSum(view(), ix, id)).sort); expect(V.stopCell(V.corpSum(view(), ix, 'pl')).chips).toEqual([]);
    expect(at('us')).toBeLessThan(at('kr')); expect(at('kr')).toBeLessThan(at('pl')); expect(at('pl')).toBe(0);
    expect(Number(V.stopCell({ stopped: 1, unverified: 0 }).sort)).toBeLessThan(Number(V.stopCell({ stopped: 0, unverified: 900 }).sort));
  });
  it('법인 등록부를 못 읽었으면 ‘넣지 않은 대상’ 이라고 단정하지 않는다', () => {
    expect(V.corpLabel({ corpsUnreadable: true }, '', '법인에 넣지 않은 대상')).toBe('법인을 알 수 없는 대상'); expect(V.corpLabel({}, '', '법인에 넣지 않은 대상')).toBe('법인에 넣지 않은 대상'); expect(V.corpLabel({ corpsUnreadable: true }, 'kr', '한국')).toBe('한국');
  });
});

describe('고른 칸', () => {
  it('처음에는 대상이 있는 첫 칸, 고른 것은 그대로, 사라진 구분은 처음 칸으로', () => {
    expect(V.pickSel(view(), null)).toEqual({ corp: 'kr', kind: 'bm-linux' }); expect(V.pickSel(view(), { corp: 'pl', kind: 'vm-windows' })).toEqual({ corp: 'pl', kind: 'vm-windows' });
    expect(V.pickSel(view(), { corp: 'pl', kind: '' })).toEqual({ corp: 'pl', kind: '' }); expect(V.pickSel(view(), { corp: 'pl', kind: 'gone' })).toEqual({ corp: 'pl', kind: 'bm-linux' });
    expect(V.pickSel(view(), { corp: 'gone', kind: 'idrac' })).toEqual({ corp: 'kr', kind: 'idrac' }); expect(V.pickSel(view({ corps: [] }), null)).toBeNull();
    expect(V.pickSel(view({ cells: [C('us', 'network', 3, 6)] }), null)).toEqual({ corp: 'us', kind: 'network' });
  });
  it('묶어 보기의 칸은 계정 없는 대상이 가장 많은 구분을 연다', () => {
    expect(V.kindOfCell(ix, 'pl', col('vm', 'type'))).toBe('vm-windows'); expect(V.kindOfCell(ix, 'kr', col('vm', 'type'))).toBe('vm-linux'); expect(V.kindOfCell(ix, 'kr', col('bm', 'type'))).toBe('bm-linux'); expect(V.kindOfCell(ix, 'kr', col('db'))).toBe('db');
  });
  it('파란 테두리 — 묶어 보기에서는 사용자 구분도 바탕의 열에 켜지고, 구분별에서는 자기 열에만 켜진다', () => {
    const sel = { corp: 'kr', kind: 'db' };
    expect(V.isCellOn(sel, 'kr', col('db'), KINDS)).toBe(true); expect(V.isCellOn(sel, 'kr', col('bm-linux'), KINDS)).toBe(false); expect(V.isCellOn(sel, 'kr', col('bm', 'type'), KINDS)).toBe(true);
    expect(V.isCellOn(sel, 'pl', col('db'), KINDS)).toBe(false); expect(V.isCellOn({ corp: 'kr', kind: '' }, 'kr', col('db'), KINDS)).toBe(false);
  });
  it('구분 단추의 수 — 없으면 ‘없음’, 못 읽으면 ‘모름’', () => {
    const k = (key) => KINDS.find((x) => x.key === key);
    expect(V.kindCount(ix, 'kr', k('vm-linux'), view())).toBe('1,204'); expect(V.kindCount(ix, 'pl', k('db'), view())).toBe('없음'); expect(V.kindCount(ix, 'kr', k('vm-linux'), view({ errors: { vm: {} } }))).toBe('모름');
  });
  it('법인 목록 — 많으면 접고, 고른 법인은 접힌 자리에 있어도 보인다', () => {
    const many = Array.from({ length: 28 }, (_, i) => ({ id: `c${i}`, name: `법인 ${i}` }));
    expect(V.corpList(many, { sel: 'c0' })).toMatchObject({ rest: 20 }); expect(V.corpList(many, { sel: 'c20' }).items.map((c) => c.id)).toContain('c20'); expect(V.corpList(many, { sel: 'c20' }).rest).toBe(19);
    expect(V.corpList(many, { open: true }).items).toHaveLength(28); expect(V.corpList(many, { q: ' 27 ' }).items.map((c) => c.id)).toEqual(['c27']); expect(V.corpList(many, { q: '없는 곳' })).toEqual({ items: [], rest: 0 });
    expect(V.corpList(many.slice(0, 9), {}).rest).toBe(0);
  });
});

describe('걸린 계정', () => {
  it('대상 전용 줄 — ‘14개 · 비밀번호 11 · SSH 키 3 · 계정마다 다름’', () => {
    const o = V.ownLine({ level: 'target', n: 14, uses: 12, byAuth: { 'ssh-key': 3, password: 11 }, unverified: 1, stopped: 0, unknown: 0 });
    expect(o.text).toBe('14개 · 비밀번호 11 · SSH 키 3 · 계정마다 다름'); expect([o.count, o.auth, o.features, o.uses]).toEqual(['14개', '비밀번호 11 · SSH 키 3', '계정마다 다름', '12대']); expect(o.chips).toEqual([['warn', '미확인 1']]);
  });
  it('대상 전용 줄 — 문제가 없으면 확인됨, 있으면 정지 · 미확인 · 모름을 센다', () => {
    expect(V.ownLine({ n: 2, uses: 2, byAuth: { password: 2 } }).chips).toEqual([['ok', '확인됨']]);
    const a = { n: 6, uses: 6, byAuth: { password: 5, unknown: 1 }, stopped: 2, unverified: 3, unknown: 1 };
    expect(V.ownLine(a).chips.map((c) => c[1])).toEqual(['정지 2', '미확인 3', '모름 1']); expect(V.ownLine(a).auth).toBe('비밀번호 5 · 모름 1');
    expect(V.ownRank(a)).toBe(V.rowSort(row({ state: 'stopped' })).state); expect(V.ownRank({ unverified: 1 })).toBe(V.rowSort(row({ state: 'unverified' })).state); expect(V.ownRank({})).toBe(V.rowSort(row({ state: 'ok' })).state);
  });
  it('비밀번호 없이 쓰는 VM 계정은 ‘모름’ 이 아니라 ‘빈 비밀번호’ 다', () => {
    const bare = row({ ref: 'vm:9', level: 'target', auth: '', who: 'app' }); expect(V.rowAuth(bare)).toBe('빈 비밀번호'); expect(V.rowSort(bare).auth).toBe('빈 비밀번호');
    expect(V.ownLine({ n: 3, uses: 3, byAuth: { password: 1, unknown: 2 } }, [bare, row({ ref: 'vm:8', level: 'target', auth: '', who: '' })]).auth).toBe('비밀번호 1 · 빈 비밀번호 1 · 모름 1');
    expect(V.rowAuth(row({ auth: '' }))).toBe('—'); expect(V.rowAuth(row({ ref: 'vm:7', level: '', auth: '', who: '' }))).toBe('—');
  });
  it('차례 — 구분 전체 → 사용자 구분 → 묶음(많이 쓰는 순) → 대상 전용', () => {
    const xs = [{ level: 'target' }, { level: 'group', group: 'B', uses: 28 }, { level: 'group', group: 'A', uses: 1150 }, { level: 'kind' }, { level: 'base' }];
    expect(V.orderAccounts(xs).map((a) => a.group || a.level)).toEqual(['base', 'kind', 'A', 'B', 'target']); expect(xs[0].level).toBe('target');
  });
  it('‘열기’ 가 넘기는 처음 값 · 둘째 줄 · 까닭', () => {
    const g = { level: 'group', kind: 'vm-linux', groupId: 'vc|linux', group: 'vCenter A', os: '', acct: 'x', who: 'gpuops', name: '공용' };
    expect(V.accountPrefill(g, 'kr')).toEqual({ corp: 'kr', kind: 'vm-linux', scope: 'group', groupId: 'vc|linux', account: g }); expect(V.accountPrefill({ level: 'base', kind: 'bm-linux' }, 'kr')).toMatchObject({ scope: 'kind', kind: 'bm-linux' }); expect(V.accountPrefill({ level: 'base', kind: 'bm-linux' }, 'kr')).not.toHaveProperty('groupId');
    expect(V.accountSub(g, '', (k) => `[${k}]`)).toBe('[vm-linux] · 공통 계정 ‘공용’'); expect(V.accountSub({ ...g, name: 'gpuops', os: 'windows' }, 'vm-linux')).toBe('Windows 만'); expect(V.accountSub({ level: 'kind', kind: 'db' }, 'bm-linux', () => 'DB')).toBe('');
    expect(V.keyLine({ keyType: 'ed25519', keyHasPassphrase: true })).toBe('ed25519 · 키 암호 있음'); expect(V.keyLine({ keyType: 'ed25519' })).toBe('ed25519'); expect(V.keyLine({})).toBe('');
    expect(V.accountWhy({ state: 'stopped', stoppedAt: NOW - 3 * 3_600_000, stoppedOn: 'kr-web-021' }, NOW)).toBe('3시간 전 · kr-web-021 에서 거부'); expect(V.accountWhy({ state: 'ok', stoppedOn: 'x' }, NOW)).toBe(''); expect(V.accountWhy({ missing: true, state: 'unknown' }, NOW)).toContain('목록에 없습니다'); expect(V.accountWhy({ why: '서버 까닭', bad: 'x' }, NOW)).toBe('서버 까닭');
  });
});

describe('대상 표', () => {
  const rows = [row({}), row({ ref: 'bm:2', name: 'kr-db-014', kind: 'db', level: 'kind', who: 'svc_db', acct: 'a2', auth: 'password' }), row({ ref: 'bm:2', name: 'kr-db-014', kind: 'db', level: 'target', who: 'root', acct: 'own:2', auth: 'password', features: ['server-cmd'] }), row({ ref: 'bm:3', name: 'kr-new-044', addr: '192.0.2.44:22', state: 'pending' }), row({ ref: 'bm:4', name: 'x', level: '', who: '', acct: '', auth: '', state: 'none' }), row({ ref: 'bm:5', name: 'y', level: 'group', acct: 'a1', groupId: 'g', group: 'vCenter A', state: '이상한 값' })];
  it('한 대상에 계정이 둘이면 두 줄 · 한 대', () => { expect(new Set(rows.map(V.rowKey)).size).toBe(6); expect(V.targetCount(rows)).toBe(5); });
  it('상태 · 어느 계정 · 검색으로 거르고, 모르는 상태는 ‘모름’ 에 든다', () => {
    expect(V.filterRows(rows, { state: 'pending' }).map((r) => r.ref)).toEqual(['bm:3']); expect(V.filterRows(rows, { state: 'unknown' }).map((r) => r.ref)).toEqual(['bm:5']);
    expect(V.filterRows(rows, { source: 'target' }).map((r) => r.who)).toEqual(['root']); expect(V.filterRows(rows, { source: 'none' }).map((r) => r.ref)).toEqual(['bm:4']);
    expect(V.filterRows(rows, { q: ' DB-014 ' })).toHaveLength(2); expect(V.filterRows(rows, { q: '2.44' })).toHaveLength(1); expect(V.filterRows(rows, { q: 'svc_db' })).toHaveLength(1); expect(V.filterRows(rows, V.EMPTY_FILTER)).toHaveLength(6);
    expect(V.isFiltered({ q: '  ' })).toBe(false); expect(V.isFiltered({ q: 'a' })).toBe(true); expect(V.isFiltered({ state: 'ok' })).toBe(true);
  });
  it('‘어느 계정을 쓰나’ — 같은 계정이라도 걸린 자리가 다르면 따로, 고른 값으로 걸러진 수가 적힌 수와 같다', () => {
    const o = V.sourceOptions(rows, (k) => (k === 'db' ? 'DB 서버' : k)); expect(o.map((x) => x.label)).toEqual(['svc_mon — 구분 전체(기본 계정)', 'svc_db — DB 서버(사용자 구분)', 'svc_mon — 묶음 vCenter A', '대상 전용', '쓰는 계정 없음']);
    for (const x of o) expect(V.filterRows(rows, { source: x.value })).toHaveLength(x.n);
    for (const x of V.stateOptions(rows)) expect(V.filterRows(rows, { state: x.value })).toHaveLength(x.n);
    const two = ['g1', 'g2'].map((g) => row({ level: 'group', acct: 'same', groupId: g, group: g })); expect(V.sourceOptions(two).map((x) => x.n)).toEqual([1, 1]);   // 같은 공통 계정을 두 묶음에 걸어도 따로 고른다
    expect(V.stateOptions(rows).map((x) => x.value)).toEqual(['unknown', 'none', 'pending', 'ok']);
  });
  it('다시 읽은 뒤 사라진 고른 값은 0 으로 남긴다(조용히 ‘전체’ 로 바뀌지 않는다)', () => {
    const o = V.stateOptions(rows); expect(V.keepOption(o, 'stopped', V.stateLabel('stopped'))).toContainEqual({ value: 'stopped', label: '정지', n: 0 }); expect(V.keepOption(o, 'ok', 'x')).toBe(o); expect(V.keepOption(o, '', '')).toBe(o);
  });
  it('어느 범위의 계정인가 — 일부 기능 · 공통 계정 · 엣지', () => {
    const catalog = [{ id: 'server-cmd', label: '서버 명령 실행' }];
    expect(V.rangeOf(rows[2], { catalog })).toEqual({ text: '대상 전용', only: '서버 명령 실행에만', split: '', edge: '' }); expect(V.rangeOf(rows[1], { kindName: 'DB 서버' }).text).toBe('DB 서버(사용자 구분)');
    expect(V.rangeOf(row({ level: 'target', features: [] })).only).toBe('쓰는 기능 없음'); expect(V.rangeOf(row({ level: 'target', sharedName: '공용', edge: 'kr-edge' }))).toEqual({ text: '대상 전용 · 공통 계정 ‘공용’', only: '', split: '', edge: 'kr-edge' });
    // 출처(시안 ① ‘출처’) — 대상 전용 비밀번호만 · 언제를 함께 · 모르면 쓰지 않는다
    const at = new Date(2026, 11, 20, 12).getTime(); const T = (o) => V.rangeOf(row({ level: 'target', ...o })).text;
    expect([T({ src: 'rotate', setAt: at }), T({ src: 'import', setAt: at }), T({ src: 'moved', setAt: null, setSince: at }), T({ src: 'set', setAt: at }), T({ src: 'rotate' }), T({ src: 'constructor', setAt: at })])
      .toEqual(['대상 전용 · 비밀번호 일괄 변경(12-20)', '대상 전용 · 가져오기(12-20)', '대상 전용 · 이전(12-20)', '대상 전용 · 직접 입력', '대상 전용 · 비밀번호 일괄 변경', '대상 전용']);
    expect(V.rangeOf(row({ level: 'base', src: 'rotate', setAt: at })).text).toBe('구분 전체(기본 계정)');
    expect(V.rangeOf(row({ features: ['server-cmd'] }), { catalog }).only).toBe(''); expect(V.rangeOf(rows[4]).text).toBe('—');
  });
  it('값 나이 · 정렬 기준 — 모르는 것은 빈 값이라 뒤로 간다', () => {
    expect(V.rowAge(row({ setAt: NOW - 163 * DAY }), NOW)).toBe('163일'); expect(V.rowAge(row({ setAt: NOW - 163 * DAY, state: 'pending' }), NOW)).toBe('—'); expect(V.rowAge(row({ setSince: NOW - 5 * DAY }), NOW)).toBe('5일 넘음'); expect(V.rowAge(row({}), NOW)).toBe('—');
    expect(V.rowSort(row({ setAt: NOW - DAY }), { now: NOW }).age).toBe(String(DAY)); expect(V.rowSort(row({ setSince: NOW - DAY }), { now: NOW }).age).toBe(String(DAY)); expect(V.rowSort(row({ setAt: NOW - DAY, state: 'pending' }), { now: NOW }).age).toBe('');
    expect(V.rowSort(row({ setAt: NOW + DAY }), { now: NOW }).age).toBe('0'); expect(V.rowSort(row({}), { now: NOW })).toMatchObject({ age: '', last: '', range: '구분 전체(기본 계정)', auth: 'SSH 키' }); expect(V.rowSort(rows[4])).toMatchObject({ who: '', auth: '', range: '' });
    expect(V.rowSort(row({ lastOkAt: 5 })).last).toBe('5'); expect(V.lastOk(row({ lastOkAt: NOW - 180_000 }), NOW)).toBe('3분 전');
  });
  it('상태 정렬은 봐야 할 것이 먼저 — 화면의 모든 상태가 차례에 있다', () => {
    expect([...V.STATE_ORDER].sort()).toEqual(Object.keys(STATE).sort()); const at = (s) => Number(V.rowSort(row({ state: s })).state);
    expect(at('stopped')).toBeLessThan(at('rejected')); expect(at('unknown')).toBeLessThan(at('none')); expect(at('unverified')).toBeLessThan(at('ok')); expect(at('처음 보는 값')).toBe(at('unknown'));
  });
  it('못 읽은 것이 있으면 부분 합을 전체처럼 말하지 않는다 — 등록부 하나만 못 읽어 읽은 줄이 함께 올 때도', () => {
    expect(V.targetsText({ targets: 412 }, false)).toBe('412대'); expect(V.targetsText({ targets: 0 }, false)).toBe('0대'); expect(V.targetsText({ targets: 0 }, true)).toBe('모름'); expect(V.targetsText({ targets: 8 }, true)).toBe('모름(읽은 것 8대)');
    expect(V.unreadNote('network', { rows: [row({})], accounts: [] })).toContain('읽은 것만'); expect(V.unreadNote('network', { rows: [], accounts: [] })).toBe('이 구분의 계정과 대상은 ‘모름’ 입니다.'); expect(V.unreadNote('', { rows: [], accounts: [] })).toContain('읽은 것만');
  });
  it('자른 표는 전체 수를 말한다', () => { expect(V.limitNote(1204)).toMatch(/^1,204줄 가운데 앞 300줄만/); expect(V.limitNote(300)).toBe(''); expect(V.limitNote(301, 600)).toBe(''); });
});

describe('같은 법인의 다른 구분', () => {
  it('종류가 다른 것부터 셋 — 베어메탈 Linux 에서는 VM Linux · iDRAC · 네트워크 장비(시안)', () => {
    const keys = (kind, v = view(), corp = 'kr') => V.siblingKinds(v, V.indexCells(v.cells), { corp, kind }).map((k) => k.key);
    expect(keys('bm-linux')).toEqual(['vm-linux', 'idrac', 'network']); expect(keys('idrac')).toEqual(['bm-linux', 'vm-linux', 'network']); expect(keys('bm-linux', view(), 'us')).toEqual(['network']); expect(keys('')).toEqual([]);
    expect(keys('bm-linux', view({ errors: { idrac: {} } }), 'us')).toEqual(['idrac', 'network']);   // 못 읽은 종류는 ‘모름’ 카드로 보인다
    expect(keys('bm-linux', view({ kinds: KINDS.map((k) => ({ ...k, hidden: k.key === 'idrac' })) }))).toEqual(['vm-linux', 'network', 'bm-windows']);
  });
  const vm = KINDS.find((k) => k.key === 'vm-linux'); const text = (l) => `${l.b} ${l.t || ''}${l.who || ''}${l.after || ''}`;
  const many = (n, o) => Array.from({ length: n }, (_, i) => row({ ...o, ref: `${o.f}:${o.p}${i}`, kind: o.kind, base: o.kind }));
  it('VM — 묶음마다 한 줄 · VM 전용 · 계정 없음(까닭이 하나면 함께)', () => {
    const scope = { errors: {}, accounts: [{ level: 'group', kind: 'vm-linux', group: 'vCenter B', who: 'svc_guest', auth: 'password', uses: 28 }, { level: 'group', kind: 'vm-linux', group: 'vCenter A', who: 'gpuops', auth: 'password', uses: 1150 }, { level: 'base', kind: 'bm-linux', who: 'svc_mon', auth: 'ssh-key', uses: 9 }, { level: 'target', n: 9 }],
      rows: [...many(8, { f: 'vm', p: 'o', kind: 'vm-linux', level: 'target', auth: 'password' }), ...many(1, { f: 'vm', p: 'b', kind: 'vm-linux', level: 'target', auth: '' }), ...many(17, { f: 'vm', p: 'n', kind: 'vm-linux', level: '', acct: '', who: '', state: 'none', why: 'vCenter C 에 계정이 걸려 있지 않음' }), row({})] };
    expect(V.siblingLines(view(), scope, vm).map(text)).toEqual(['묶음 vCenter A — gpuops · 비밀번호 · 1,150대', '묶음 vCenter B — svc_guest · 비밀번호 · 28대', 'VM 전용 9대 (1대는 빈 비밀번호 계정)', '계정 없음 17대 — vCenter C 에 계정이 걸려 있지 않음']);
    const two = { ...scope, rows: [...scope.rows, row({ ref: 'vm:z', kind: 'vm-linux', base: 'vm-linux', level: '', state: 'none', why: '다른 까닭' })] }; expect(V.siblingLines(view(), two, vm).map(text)).toContain('계정 없음 18대');
  });
  it('묶음이 많으면 셋만 적고 나머지는 몇 개 · 몇 대인지 말한다', () => {
    const scope = { rows: [], accounts: [5, 4, 3, 2, 1].map((n) => ({ level: 'group', kind: 'vm-linux', group: `g${n}`, who: 'a', auth: 'password', uses: n })) };
    const out = V.siblingLines(view(), scope, vm).map(text); expect(out).toHaveLength(5); expect(out[3]).toBe('그 밖 묶음 2개 3대'); expect(out[4]).toBe('VM 전용 없음');
  });
  it('네트워크 장비 — 종류마다 대수와 인증, 계정 이름은 모두 같을 때만', () => {
    const net = KINDS.find((k) => k.key === 'network'); const base = { kind: 'network', level: 'target' };
    const scope = (who2) => ({ accounts: [], rows: [...many(2, { ...base, f: 'network', p: 'cvp.', sub: 'CVP', who: '', auth: 'token' }), ...many(9, { ...base, f: 'network', p: 'san.', sub: 'SAN 스위치', who: 'monuser', auth: 'password' }), ...many(1, { ...base, f: 'network', p: 'san.x', sub: 'SAN 스위치', who: who2, auth: 'password' })] });
    const mix = { accounts: [], rows: [row({ ref: 'network:cvp.a', kind: 'network', level: 'target', sub: 'CVP', who: 'admin', auth: 'password' }), row({ ref: 'network:cvp.b', kind: 'network', level: 'target', sub: 'CVP', who: '', auth: 'token' })] }; expect(V.siblingLines(view(), mix, net).map(text)).toEqual(['CVP 서버 2대 — 비밀번호 · API 토큰']);   // 한 대만의 계정 이름을 모두의 것처럼 적지 않는다
    expect(V.siblingLines(view(), scope('monuser'), net).map(text)).toEqual(['CVP 서버 2대 — API 토큰', 'SAN 스위치 10대 — monuser · 비밀번호']); expect(V.siblingLines(view(), scope('other'), net).map(text)[1]).toBe('SAN 스위치 10대 — 비밀번호');
  });
  it('베어메탈 — 기본 계정 · 사용자 구분 계정 · 승인 대기', () => {
    const scope = { accounts: [{ level: 'base', kind: 'bm-linux', who: 'svc_mon', auth: 'ssh-key', uses: 360 }, { level: 'kind', kind: 'db', kindName: 'DB 서버', who: 'svc_db', auth: 'password', uses: 38 }], rows: [row({ state: 'pending', why: '' })] };
    expect(V.siblingLines(view(), scope, KINDS[0]).map(text)).toEqual(['기본 계정 svc_mon · SSH 키 · 360대', 'DB 서버 (사용자 구분) — svc_db · 비밀번호 · 38대', '서버 전용 없음', '승인 대기 1대']); expect(V.siblingLines(view(), scope, KINDS[6]).map(text)[0]).toBe('DB 서버 계정 svc_db · 비밀번호 · 38대');
  });
  it('못 읽은 종류는 null — 현황에서 못 읽었거나 이 응답에서 못 읽었거나', () => {
    expect(V.siblingLines(view({ errors: { vm: {} } }), { rows: [], accounts: [] }, vm)).toBeNull(); expect(V.siblingLines(view(), { rows: [], accounts: [], errors: { vm: { code: 'x' } } }, vm)).toBeNull();
    expect(V.siblingLines(view(), { rows: [], accounts: [], groupsUnreadable: true }, vm).map(text)).toContain('묶음 모름 — 읽지 못한 묶음이 있습니다');
  });
});

describe('아직 세지 못한 곳(gaps) · 대상 없이 걸린 계정(held) · 지운 법인', () => {
  const WHY = 'vCenter vc-9 의 VM 목록을 아직 받지 못했습니다'; const gaps = [{ corp: 'pl', kinds: ['vm-linux', 'vm-windows'], why: WHY }];
  it('세지 못한 곳이 있는 칸은 ‘모름’ 이고 까닭을 말한다 — ‘대상 없음’ 도 읽은 만큼의 수도 아니다', () => {
    const v = view({ gaps }); const x = V.cellOf(ix, 'pl', col('vm-linux'), v); expect(x.shape).toBe('unknown'); expect(x.sort).toBe(''); expect(x.title).toContain(WHY); expect(x.title).toContain('읽은 것만'); expect(V.cellOf(ix, 'pl', col('vm', 'type'), v).shape).toBe('unknown');
    const empty = view({ gaps: [{ corp: 'us', kinds: ['vm-linux'], why: '' }] }); expect(V.cellOf(ix, 'us', col('vm-linux'), empty)).toMatchObject({ shape: 'unknown', title: expect.stringContaining('다 받지 못했습니다') }); expect(V.cellOf(ix, 'us', col('vm-windows'), empty).shape).toBe('none');
    expect(V.cellOf(ix, 'kr', col('vm-linux'), v).shape).toBe('count'); expect(V.cellOf(ix, 'pl', col('bm-linux'), v).shape).toBe('count');   // 다른 법인 · 다른 구분은 그대로
    expect(V.cellOf(ix, 'kr', col('db'), view({ gaps: [{ corp: 'kr', kinds: ['bm-linux'], why: 'x' }] })).shape).toBe('unknown');              // 사용자 구분은 바탕을 따른다
  });
  it('법인의 합 · 구분 단추도 ‘모름’ — 읽은 정지는 숨기지 않는다', () => {
    const v = view({ gaps: [{ corp: 'kr', kinds: ['vm-linux'], why: WHY }] }); const s = V.corpSum(v, ix, 'kr'); expect(s).toMatchObject({ unread: true, stopped: 1, unverified: 4 }); expect(V.gapChip(s)).toMatchObject({ text: '모름', tone: 'muted', title: expect.stringContaining(WHY) }); expect(V.stopCell(s)).toMatchObject({ chips: [['bad', '정지 1'], ['warn', '미확인 4'], ['muted', '모름']], title: expect.stringContaining(WHY) });
    expect(V.kindCount(ix, 'kr', KINDS[2], v)).toBe('모름'); expect(V.kindCount(ix, 'kr', KINDS[0], v)).toBe('412'); expect(V.gapChip(V.corpSum(v, ix, 'pl')).text).toBe('65');
  });
  it('저장소를 못 읽어 물려받는 계정을 모르는 법인은 ‘계정 없는 대상 0’ 이라고 하지 않는다', () => {
    const c = V.indexCells([C('kr', 'bm-linux', 0, 4, { unknown: 4 }), C('pl', 'network', 4, 4)]); const v = view({ acctsUnreadable: { code: 'x', reason: 'r' } }); expect(V.gapChip(V.corpSum(v, c, 'kr'))).toMatchObject({ text: '모름', title: expect.stringContaining('저장소를 읽지 못해') }); expect(V.gapChip(V.corpSum(v, c, 'pl')).text).toBe('0');
    expect(V.gapChip(V.corpSum(view({ corpsUnreadable: true }), c, 'kr'))).toMatchObject({ text: '모름', title: expect.stringContaining('법인 목록을 읽지 못해') }); expect(V.gapChip(V.corpSum(view(), c, 'kr')).text).toBe('0');
  });
  it('까닭이 많으면 셋만 적고 몇 곳이 더 있는지 말한다', () => { expect(V.whyText(['a', 'b'])).toBe('a · b'); expect(V.whyText(['a', 'b', 'c', 'd', 'e'])).toBe('a · b · c · 그 밖 2곳'); });
  const goneView = (o = {}) => view({ corps: [...view().corps, { id: 'old', name: '지운 법인(old)', gone: true }], held: [{ corp: 'old', kind: 'bm-linux', n: 2 }, { corp: 'us', kind: 'db', n: 1 }], ...o });
  it('대상이 0이어도 걸린 계정이 보이고 눌러서 열 수 있다 — 지운 법인도', () => {
    const v = goneView(); expect(V.cellOf(ix, 'old', col('bm-linux'), v)).toMatchObject({ shape: 'held', held: 2, sort: '', title: expect.stringContaining('구분 전체 계정 2개') }); expect(V.cellOf(ix, 'old', col('idrac'), v).shape).toBe('none');
    expect(V.corpsOf(v).map((c) => c.id)).toContain('old'); expect(V.pickSel(v, { corp: 'old', kind: '' })).toEqual({ corp: 'old', kind: '' }); expect(V.pickSel(v, { corp: 'old', kind: 'gone' })).toEqual({ corp: 'old', kind: 'bm-linux' });
    expect(V.kindCount(ix, 'old', KINDS[0], v)).toBe('계정 2개'); expect(V.gapChip(V.corpSum(v, ix, 'old'))).toMatchObject({ text: '—', title: expect.stringContaining('구분 전체 계정 2개') });
    expect(V.goneCorpText(v, 'old')).toMatch(/새 계정을 걸 수 없습니다.*지울 수 있습니다/); expect(V.goneCorpText(v, 'kr')).toBe(''); expect(V.goneCorpText(v, '')).toBe('');
  });
  it('묶어 보기의 칸은 그 바탕을 따르는 사용자 구분의 계정도 세고, 누르면 그 구분을 연다', () => {
    const v = goneView({ cells: [] }); const none = V.indexCells([]); expect(V.cellOf(none, 'us', col('bm', 'type'), v)).toMatchObject({ shape: 'held', held: 1 }); expect(V.kindOfCell(none, 'us', col('bm', 'type'), v)).toBe('db'); expect(V.cellOf(none, 'us', col('bm-linux'), v).shape).toBe('none'); expect(V.cellOf(none, 'us', col('db'), v).shape).toBe('held');
  });
  it('저장소를 못 읽었으면 대상 없는 칸도 ‘걸린 계정이 없다’ 고 하지 않는다', () => { expect(V.cellOf(ix, 'us', col('idrac'), view({ acctsUnreadable: { code: 'x', reason: 'r' } })).title).toContain('걸린 계정이 있는지는 읽지 못했습니다'); });
  it('대상이 하나도 없이 세지 못한 곳만 있는 자리도 목록에 보인다', () => {
    const v = view({ gaps: [{ corp: '', kinds: ['vm-linux', 'vm-windows'], why: WHY }] }); expect(V.corpsOf(v).at(-1)).toEqual({ id: '', name: '법인에 넣지 않은 대상' }); expect(V.pickSel(v, { corp: '', kind: 'vm-linux' })).toEqual({ corp: '', kind: 'vm-linux' }); const plain = view(); expect(V.corpsOf(plain)).toBe(plain.corps);
  });
  it('같은 법인의 다른 구분 — 세지 못한 곳이 있으면 카드가 보이고 ‘없음’ 대신 까닭을 적는다', () => {
    const v = view({ gaps: [{ corp: 'us', kinds: ['vm-linux', 'vm-windows'], why: WHY }], held: [{ corp: 'us', kind: 'idrac', n: 1 }] }); expect(V.siblingKinds(v, ix, { corp: 'us', kind: 'bm-linux' }).map((k) => k.key)).toEqual(['vm-linux', 'idrac', 'network']);
    const lines = V.siblingLines(v, { corp: 'us', rows: [], accounts: [], errors: {} }, KINDS[2]); expect(lines).toEqual([{ b: '모름', t: WHY }]); expect(V.siblingLines(view(), { corp: 'us', rows: [], accounts: [], errors: {} }, KINDS[2])[0].t).toContain('없음');
    expect(V.siblingLines(view(), { corp: 'kr', rows: [], accounts: [], errors: {}, acctsUnreadable: { reason: 'r' } }, KINDS[0])[0]).toEqual({ b: '구분 전체 계정', t: '모름 — 저장소를 읽지 못했습니다' });
  });
});

describe('맨 위 숫자', () => {
  const kpi = { total: 100, covered: 80, none: 15, pending: 2, unknown: 1, edge: 2, stopped: 3, unverified: 4, idle: 5, idleUnknown: 1, idleDays: 90 };
  it('다 읽었으면 그대로', () => { expect(V.kpiOf(view({ kpi }))).toMatchObject({ total: 100, covered: 80, none: 15, stopped: 3, unverified: 4, idle: 5, partial: false, title: '' }); });
  it('못 읽은 바탕 · 준비 안 된 바탕 · 세지 못한 곳이 하나라도 있으면 합을 말하지 않는다(0 도 아니다)', () => {
    for (const o of [{ errors: { vm: { code: 'x', reason: 'r' } } }, { missing: ['idrac'] }, { gaps: [{ corp: 'kr', kinds: ['vm-linux'], why: 'w' }] }]) { const k = V.kpiOf(view({ kpi, ...o })); expect(k).toMatchObject({ total: null, covered: null, none: null, stopped: null, unverified: null, partial: true }); expect(k.title).toMatch(/읽은 것만.*전체 100대/); expect(k.idle).toBe(5); }
  });
  it('저장소를 못 읽으면 대상의 전체 수만 말한다 · 오래 안 쓰인 계정은 저장소나 베어메탈 등록부를 못 읽으면 ‘모름’', () => {
    const a = V.kpiOf(view({ kpi, acctsUnreadable: { code: 'x', reason: 'r' } })); expect(a).toMatchObject({ idle: null, idleUnknown: 0, total: 100, covered: null, none: null, stopped: null, unverified: null, unknown: 1 }); expect(V.kpiOf(view({ kpi, errors: { bm: { code: 'x', reason: 'r' } } })).idle).toBe(null); expect(V.kpiOf(view({ kpi: { ...kpi, idle: null } })).idle).toBe(null); expect(V.kpiOf({}).total).toBe(null);
  });
  it('왜 ‘모름’ 인지 한 줄로 — 많으면 세 곳만', () => {
    const name = (id) => ({ kr: '한국', pl: '폴란드' })[id] || id; const g = (n) => Array.from({ length: n }, (_, i) => ({ corp: 'kr', kinds: ['vm-linux'], why: `까닭 ${i}` })); expect(V.gapNote(view(), name)).toBe('');
    expect(V.gapNote(view({ gaps: g(1) }), name)).toContain('한국 › VM Linux — 까닭 0'); const t = V.gapNote(view({ gaps: g(5) }), name); expect(t).toContain('까닭 2'); expect(t).not.toContain('까닭 3'); expect(t).toContain('그 밖 2곳');
  });
});

describe('고른 칸에서 못 읽은 것 — 비어 보여도 ‘없습니다’ 라고 하지 않는다', () => {
  const s = (o) => ({ corp: 'kr', kind: 'bm-linux', rows: [], accounts: [], gap: [], acctsUnreadable: null, error: null, errors: {}, groupsUnreadable: false, ...o }); const at = (o, v = view(), kind = 'bm-linux') => V.scopeUnread(v, s(o), kind);
  it('다 읽었을 때만 ‘없습니다’', () => { expect(at({})).toEqual({ accounts: false, targets: false, notes: [] }); expect(V.noAccountsText(false, 'x')).toBe('이 구분에 걸린 계정이 없습니다.'); expect(V.noAccountsText(false, '')).toBe('이 법인에 걸린 계정이 없습니다.'); });
  it('저장소를 못 읽으면 계정은 모름 · 대상은 그대로', () => {
    const u = at({ acctsUnreadable: { code: 'read-failed', reason: '키볼트 저장소(keyvault.db)를 읽지 못했습니다(손상). 계속 읽지 못하면 파일을 옮기세요.' } }); expect(u.notes[0]).not.toContain('옮기세요'); expect(u).toMatchObject({ accounts: true, targets: false }); expect(u.notes[0]).toMatch(/keyvault\.db.*구분 전체 계정과 사용자 구분은 ‘모름’/); expect(V.noAccountsText(u.accounts, 'x')).toMatch(/^모름/); expect(V.noTargetsText(u.targets, 'x', false)).toBe('이 법인에 이 구분의 대상이 없습니다.');
  });
  it('묶음 · 세지 못한 곳 · 바탕 · 법인 목록', () => {
    expect(at({ groupsUnreadable: true })).toMatchObject({ accounts: true, targets: false }); expect(at({ gap: ['vCenter A 목록을 받지 못했습니다'] })).toMatchObject({ accounts: true, targets: true, notes: [expect.stringContaining('vCenter A')] });
    expect(at({ error: { code: 'x', reason: '등록부를 읽지 못했습니다.' }, errors: { bm: { code: 'x', reason: '등록부를 읽지 못했습니다.' } } })).toMatchObject({ accounts: true, targets: true }); expect(at({ errors: { vm: { code: 'x', reason: 'r' } } }).targets).toBe(false); expect(at({ errors: { vm: { code: 'x', reason: 'r' } } }, view(), '').targets).toBe(true);
    const lost = at({ corp: '' }, view({ corpsUnreadable: true })); expect(lost).toMatchObject({ accounts: true, targets: false }); expect(lost.notes[0]).toMatch(/법인 목록을 읽지 못해/); expect(at({ corp: '' }).accounts).toBe(false);
  });
  it('표가 빌 때 — 못 읽은 법인 목록과 만들지 않은 법인은 다르다', () => { expect(V.noCorpsText({ corpsUnreadable: true })).toMatch(/법인 목록을 읽지 못했습니다/); expect(V.noCorpsText({})).toMatch(/등록된 법인이 없습니다/); expect(V.noTargetsText(true, 'x', true)).toMatch(/^모름/); expect(V.noTargetsText(false, '', true)).toBe('조건에 맞는 대상이 없습니다.'); });
});

describe('정지된 구분 전체 계정 — 한 대로 다시 확인', () => {
  const a = { level: 'base', kind: 'bm-linux', acct: 'kv_abc', who: 'svc_mon', state: 'ok' };
  it('키볼트의 구분 전체 계정만 — 정지됐거나 한 대라도 거부했을 때', () => {
    const rej = [row({ acct: 'kv_abc', state: 'rejected' })]; expect(V.needsRetry({ ...a, state: 'stopped' }, [])).toBe(true); expect(V.needsRetry(a, rej)).toBe(true); expect(V.needsRetry(a, [row({ acct: 'kv_abc' })])).toBe(false); expect(V.needsRetry(a, [row({ acct: 'kv_other', state: 'rejected' })])).toBe(false);
    expect(V.needsRetry({ ...a, acct: 'a1', level: 'group', state: 'stopped' }, rej)).toBe(false); expect(V.needsRetry({ level: 'target', acct: '', state: 'stopped' }, rej)).toBe(false); expect(V.needsRetry({ ...a, level: 'kind', state: 'stopped' }, [])).toBe(true);
  });
  it('확인할 서버 — 이 계정으로 이 포탈이 직접 붙는 것만 · 거부된 것이 먼저 · 두 줄짜리 대상은 한 번', () => {
    const rows = [row({ ref: 'bm:s1', name: 'a', acct: 'kv_abc' }), row({ ref: 'bm:s1', name: 'a', acct: 'kv_abc' }), row({ ref: 'bm:s2', name: 'b', acct: 'kv_abc', state: 'pending' }), row({ ref: 'bm:s3', name: 'c', acct: 'kv_abc', edge: 'edge-1' }), row({ ref: 'bm:s4', name: 'd', acct: 'kv_abc', state: 'rejected' }), row({ ref: 'bm:s5', name: 'e', acct: 'kv_z' }), row({ ref: 'vm:v:1', acct: 'kv_abc' })];
    expect(V.retryTargets(a, rows).map((x) => [x.id, x.bad])).toEqual([['s4', true], ['s1', false]]); expect(V.retryTargets(a, [])).toEqual([]);
  });
  it('이 서버만의 비밀번호로 붙는 서버는 그 계정을 확인해 주지 못한다 — 다시 확인할 서버도, 다시 확인할 까닭도 아니다 · 범위 칸이 그렇게 말한다', () => {
    const own = row({ ref: 'bm:s6', name: 'f', acct: 'kv_abc', state: 'rejected', split: 'own' }); expect(V.retryTargets(a, [own, row({ ref: 'bm:s1', name: 'a', acct: 'kv_abc' })]).map((x) => x.id)).toEqual(['s1']); expect(V.needsRetry(a, [own])).toBe(false);
    expect([V.rangeOf(row({ level: 'base', split: 'own' })), V.rangeOf(row({ level: 'target', sharedName: '공용', split: 'missing' }))].map((x) => [x.text, x.split])).toEqual([['구분 전체(기본 계정)', '이 서버만의 비밀번호'], ['대상 전용 · 공통 계정 ‘공용’', '이 서버만의 비밀번호 없음']]);
  });
  it('결과 — 키로 붙어 정지가 남았으면 성공으로 칠하지 않는다', () => {
    expect(V.retryText('verify', { ok: true, server: 's1', resumed: true }, 'svc')).toEqual({ tone: 'ok', text: '‘svc’ — s1 에서 로그인됨 · 계정 정지를 풀었습니다.' }); expect(V.retryText('verify', { ok: true, server: 's1', resumed: false }, 'svc').text).not.toContain('정지');
    expect(V.retryText('verify', { ok: true, server: 's1', keptStop: true, reason: '키로 붙었습니다 — 정지는 그대로입니다.' }, 'svc')).toMatchObject({ tone: 'warn', text: expect.stringContaining('정지는 그대로') }); expect(V.retryText('resume', { ok: true }, 'svc')).toMatchObject({ tone: 'ok', text: expect.stringContaining('풀었습니다') }); expect(V.retryText('resume', { ok: true, already: true }, '').text).toMatch(/이미/);
  });
});

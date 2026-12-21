// 서비스 인벤토리 8차 보강 B단계 — 화면 문구 · 판정 읽기(순수). 서버와 두 벌인 값(백업 분류 문구)은 같은 입력으로 대조한다.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { stripComments } from '../../test/_stripComments.js';
import {
  backupView, backupFailOf, BACKUP_KINDS, BACKUP_MEMBER, BACKUP_UNKNOWN_TITLE, backupUnknownTitle, matrixCellValue, regionCell, cellUnknown, heldText,
  partialText, allocUnknownText, uncheckedBannerText, heldCorpsText, staleAfterWrite, reloadFailText, withEmptyStats, REASON_TEXT, GROUP_TITLE, UNCHECKED_CAUSE,
} from './svcInventoryText.js';

const serverSrc = fs.readFileSync(new URL('../../../../server/src/routes/api/svcInventory.js', import.meta.url), 'utf8');

describe('D1 백업 칸 — Bareos 분류', () => {
  it('서버 CSV 문구와 화면 문구가 같은 분류 · 같은 말(두 벌 대조)', () => {
    const m = serverSrc.match(/const BACKUP = (\{[^}]*\});/);
    expect(m).toBeTruthy();
    const csv = Function(`return (${m[1]});`)();
    expect(Object.keys(csv).sort()).toEqual(Object.keys(BACKUP_MEMBER).sort());
    for (const [k, v] of Object.entries(csv)) expect(BACKUP_MEMBER[k].text).toBe(v);
    expect([...BACKUP_KINDS].sort()).toEqual([...Object.keys(BACKUP_MEMBER), 'unknown'].sort());
  });
  it('칸 합계 — 새 분류를 싣고 · 원장을 못 읽었으면 모름 · Bareos 미사용은 해당 없음', () => {
    expect(backupView({ ok: 2, never: 1, off: 3, cancel: 1, na: 4 }, { used: true })).toEqual({ ok: 2, fail: 0, never: 1, off: 3, cancel: 1, none: 0, unknown: 0, na: 4 });
    expect(backupView({ off: 1 }, { used: true, unreadable: true })).toEqual({ unknown: true });
    expect(backupView({ ok: 1 }, { used: false })).toBe(null);
  });
  it('W10 장애·백업 실패 카드 — 미사용 · 못 읽음은 0 이 아니다', () => {
    expect(backupFailOf({ fail: 2, unknown: 1 }, { used: true })).toEqual({ na: false, fail: 2, unknown: 1 });
    expect(backupFailOf({}, { used: false })).toEqual({ na: true, fail: null, unknown: 0 });
    expect(backupFailOf({ fail: 2 }, { used: true, unreadable: true })).toEqual({ na: false, fail: null, unknown: null });
  });
  it('반증 7: 결과를 믿을 수 없는 법인 수를 모름 뜻에 붙인다', () => {
    expect(backupUnknownTitle({ used: true, resultsUnknown: 2 })).toContain('법인 2곳');
    expect(backupUnknownTitle({ used: true })).toBe(BACKUP_UNKNOWN_TITLE);
  });
  it('모름 뜻에 Director 를 말한다(원장만이 아니다)', () => {
    expect(BACKUP_UNKNOWN_TITLE).toContain('Director');
    for (const v of Object.values(BACKUP_MEMBER)) { expect(v.text.includes('`')).toBe(false); expect(v.title.includes('`')).toBe(false); }
  });
});

describe('D2 부분 합 표지', () => {
  const live = { n: 3, faults: 1, stale: false, alloc: { vcpu: 8 }, usage: { cpu: 50, cpuUsed: 10, cpuTotal: 20 } };
  const held = { n: 0, empty: true, held: 'corp-pending', stale: false, alloc: { vcpu: 0 }, usage: {} };
  const unread = { n: 0, empty: true, stale: true, alloc: { vcpu: 0 }, usage: {} };
  it('구성원이 없는 못 읽음 · 보류 칸은 0 이 아니라 —', () => {
    expect(cellUnknown(held)).toBe(true); expect(cellUnknown(unread)).toBe(true); expect(cellUnknown(live)).toBe(false);
    expect(cellUnknown({ n: 2, stale: true })).toBe(false);   // 이월 데이터가 있는 못 읽음 칸은 값을 보인다(? 표지는 따로)
    for (const mode of ['n', 'vcpu', 'cpu', 'faults']) expect(matrixCellValue(held, mode, true)).toEqual({ v: null, text: '—' });
    // 구성원 0 을 아는 빈 칸(짧은 형태 — 집계 객체 없음)은 vCPU 0(모름 '—' 가 아니다)
    expect(matrixCellValue({ n: 0, vm: 0, bm: 0, faults: 0, hosts: 0, stale: false, empty: true }, 'vcpu', true)).toEqual({ v: 0, text: '0' });
  });
  it('지역 합계 — 보류 법인 수를 싣고 · 전부 모름이면 —', () => {
    expect(regionCell([live, held, unread], 'n', true)).toMatchObject({ v: 3, stale: 1, held: 1, corps: 3 });
    expect(regionCell([held, unread], 'n', true)).toMatchObject({ v: null, text: '—', held: 1, stale: 1 });
    // 반증 3: 장애 합 — 구성원을 모르는 보류 칸은 '읽은 법인' 이 아니다(예전 '0')
    expect(regionCell([held, { ...live, stale: true }], 'faults', true)).toMatchObject({ v: null, text: '—' });
    expect(regionCell([held, live], 'faults', true)).toMatchObject({ v: 1, text: '1' });
  });
  it('문구', () => {
    // 반증 8: 못 읽는 법인은 마지막 값이 합계에 들어 있고, 보류 법인은 VM 이 빠진다 — 다른 말로
    expect(partialText({ stale: 1, held: 2 })).toBe('지금 못 읽는 법인 1곳(마지막으로 읽은 값) · 첫 수집 전 · 꺼진 법인 2곳(VM 이 합계에 없음)');
    expect(partialText({ stale: 0, held: 0 })).toBe('');
    expect(partialText(undefined)).toBe('');
    expect(heldText('corp-pending')).toBe('첫 수집 전'); expect(heldText('corp-disabled')).toBe('수집 꺼짐');
    expect(heldCorpsText([{ vc: 'a', why: 'corp-pending' }, { vc: 'b', why: 'corp-disabled' }, { vc: 'c', why: 'corp-pending' }], (x) => x.toUpperCase()))
      .toBe('첫 수집 전 법인 2곳(A, C) · 수집이 꺼진 법인 1곳(B)');
    expect(heldCorpsText([])).toBe('');
  });
});

describe('D6 · D7 · W1', () => {
  it('할당 모름 대수', () => {
    expect(allocUnknownText([['vCPU', 2], ['코어', 0]])).toBe(' · 모름 vCPU 2대');
    expect(allocUnknownText([['vCPU', 0]])).toBe('');
  });
  it('확인 안 됨 원인 띠 — 수 · 원인 · 없으면 빈 문구', () => {
    const t = uncheckedBannerText({ tag: 2, scan: 1 });
    expect(t).toContain('3대'); expect(t).toContain(UNCHECKED_CAUSE.tag); expect(t).toContain(UNCHECKED_CAUSE.scan);
    expect(uncheckedBannerText({})).toBe(''); expect(uncheckedBannerText(null)).toBe(''); expect(uncheckedBannerText({ tag: 0 })).toBe('');
    expect(uncheckedBannerText({ zzz: 1 })).toContain('그 밖의 입력');
    expect(t.includes('`')).toBe(false);
  });
  it('재조회 실패 띠의 짧은 원인 — 권한 · 미가용 · 연결 실패를 나눈다', () => {
    expect(reloadFailText({ status: 403 })).toContain('권한');
    expect(reloadFailText({ status: 503 })).toBe('서버가 응답하지 못함 · HTTP 503');
    expect(reloadFailText(new Error('x'))).toBe('연결하지 못함');
    expect(reloadFailText({ status: '' })).toBe('연결하지 못함');   // 못 읽은 값은 0 이 아니다
  });
  it('쓰기 뒤 재조회 실패 — 경고로 바꾸고 보이는 값이 쓰기 전 것임을 밝힌다', () => {
    expect(staleAfterWrite({ ok: true, text: '저장했습니다.' })).toEqual({ ok: true, warn: true, text: '저장했습니다. 단, 화면을 다시 읽지 못해 보이는 값은 쓰기 전 것입니다 — 새로고침하십시오.' });
    expect(staleAfterWrite({ ok: false, warn: true, text: '바뀐 것이 없습니다.' }).ok).toBe(false);
  });
});

describe('D5 · D8 사유 문구', () => {
  it('등록부 밖 출처는 수동 등록이 아니다 · 수동 소속을 못 읽음은 규칙 불일치가 아니다', () => {
    expect(REASON_TEXT['source-outside-registry']).toContain('수동 등록이 아닙니다');
    expect(GROUP_TITLE.manual({ value: 'outside-registry' })).not.toContain('수동 등록 iDRAC');
    expect(REASON_TEXT['no-corp-assign-unread']).toContain('수동 소속');
    expect(GROUP_TITLE.nocorp({ value: 'assign-unread' })).toContain('수동 소속');
    expect(GROUP_TITLE.nocorp({ value: 'assign-unread' })).not.toContain('어느 귀속 규칙에도');
  });
  it('서버가 내는 법인 없음 · 스캔 없음 사유는 모두 화면 문구가 있다(소스 대조)', () => {
    const resolveSrc = fs.readFileSync(new URL('../../../../server/src/servicemap/resolve.js', import.meta.url), 'utf8');
    const keys = new Set([...resolveSrc.matchAll(/'((?:no-corp|source|scan-entr)[a-z-]*)'/g)].map((x) => x[1]));
    expect(keys.size).toBeGreaterThan(5);
    for (const k of keys) expect(REASON_TEXT[k], k).toBeTruthy();
  });
});

describe('화면 배선(소스 — 컴포넌트를 두 번 그리는 시험은 DOM 이 없어 못 한다 · Chromium 으로 실측함)', () => {
  const ui = stripComments(fs.readFileSync(new URL('./SvcInventory.jsx', import.meta.url), 'utf8'));
  // v3.101: 서비스 속성 카드(AttrCard)는 서비스 상세 드로어의 '속성' 탭으로 옮겼다 — 카드 안 규칙은 그 파일에서 본다
  const drawer = stripComments(fs.readFileSync(new URL('./svcInventory/SvcDrawer.jsx', import.meta.url), 'utf8'));
  it('W3: 늦게 끝난 저장은 그 서비스 카드만 닫는다(함수형 갱신) · 삭제도 그 서비스가 골라져 있을 때만 선택을 옮긴다', () => {
    // v3.114 판(시안 B_Main 편입): 닫기는 그 서비스 판만(함수형 갱신) — 좁은 화면이 넣은 기록 칸도 같이 되돌린다
    expect(ui).toMatch(/onClose=\{\(id\) => \{ (?:if \(attrRef\.current === id\) planScroll\(id, ''\); )?setAttrFor\(\(cur\) => \(cur === id \? '' : cur\)\);/);
    expect(ui).toMatch(/setSel\(\(cur\) => \(cur\.type === 'svc' && cur\.id === id \?/);
    expect(drawer).toContain('const requestClose = () => { if (leaveOk()) onClose(s.id); };');
    expect(ui).not.toMatch(/function AttrCard\b/);   // 한 벌만(드로어) — 옛 카드가 본 화면에 되살아나 두 벌이 되지 않게
  });
  it('W1: 쓰기 뒤 재조회가 실패하면 카드를 닫지 않는다 · 재조회 실패 띠는 데이터가 있어도 뜬다', () => {
    // v3.114: 저장해도 판은 열린 채 읽기 상태로 돌아간다(시안 B_Main '편집' 상태) — 다시 읽기에 실패하면 편집 상태를 거두지 않는다(옛 값 화면으로 돌아가지 않게)
    expect(drawer).toMatch(/if \(r && !r\.reloadFailed\) setEditing\(false\)/);
    expect(ui).toMatch(/if \(st === 'fail'\) \{ setNote\(staleAfterWrite\(n\)\); return \{ \.\.\.r, reloadFailed: true \}; \}/);
    expect(ui).toMatch(/\{err \? \(\s*<div className="card"/);
  });
  it('W4: 축을 바꾸면 카드를 닫고 · 같은 서비스를 다시 누르면 그대로 둔다', () => {
    // v3.114: 같은 축을 다시 누르면 그대로 · 저장 안 한 편집이 있으면 먼저 묻는다(판 닫기 확인 — closeRef)
    expect(ui).toMatch(/const setAxis = \(a\) => \{\s*if \(a === axisShown && a === axis\) return;[\s\S]{0,260}if \(!panelLeaveOk\(\)\) return; setAxisState\(a\); setAttrFor\(''\);/);
    expect(ui).toMatch(/setAttrFor\(\(cur\) => \(x\.type === 'svc' && x\.id === cur \? cur : ''\)\)/);
  });
  it('반증 6 · 9: 속성 카드 안에도 재조회 실패 경고 · 모르는 칸을 누르면 \'없음\' 이 아니라 \'모름\'', () => {
    expect(drawer).toContain('setStaleWarn(!!r?.reloadFailed)');
    expect(drawer).toMatch(/useEffect\(\(\) => \{ setStaleWarn\(false\); \}, \[loadedAt\]\)/);   // 반증 2회차 1: 다시 읽으면 경고를 내린다
    expect(drawer).toMatch(/<AttrCard [^>]*loadedAt=\{loadedAt\}/);
    expect(ui).toMatch(/<SvcDrawer [^>]*loadedAt=\{loadedAt\}/);   // 본 화면 → 드로어 → 카드로 이어진다
    const ga = stripComments(fs.readFileSync(new URL('./svcInventory/GlobalAxis.jsx', import.meta.url), 'utf8'));
    expect(ga).toMatch(/emptyText=\{cellUnknown\(cells\[gcorp\]\)/);
    expect(ga).toMatch(/\{c\.stale \|\| c\.held \? <span className="svi-dim">\?<\/span> : null\}/);   // 베어메탈만 있는 보류 칸에도 '?'(v3.114 시안 A_Global 칸 표지)
  });
  it('W9 · W11: 트리 노드는 키보드로 누른다 · 좁은 화면(트리가 세로로 쌓이는 폭)은 트리 대신 고르기 상자(v3.101)', () => {
    expect(ui).toMatch(/className=\{`svi-tn[^`]*`\}[^>]*\n?[^>]*\{\.\.\.pressable\(/);   // v3.114 시안 A_Corp 트리(svi-tn)
    expect(ui).toContain("const NARROW_Q = '(max-width: 1099px)'");
    expect(ui).toContain('useNarrowScreen(NARROW_Q)');
    // v3.114 시안 A_Narrow: 좁은 화면은 따로 그린다(트리 대신 '법인 · 폴더' 고르기 상자) · 판을 열면 트리를 접는다(제안 — 사용자 컨펌 '열면 트리 접기')
    expect(ui).toMatch(/if \(narrow\) \{\s*corpBody = \(\s*<>\s*<label className="svi-nlabel">법인 · 폴더/);
    expect(ui).toContain('const panelWide = !!drawer && !narrow;');
    expect(ui).toMatch(/\{svcView && !panelWide \? \(\s*<CorpTree /);
  });
});

describe('8차 보강 C10: 빈 집계는 null + emptyStat 한 벌 — 받자마자 채운다', () => {
  it('서비스 · 전역의 null 집계를 emptyStat 으로 채우고, 집계가 있으면 그대로 · emptyStat 이 없는 응답(구버전 서버)은 그대로', () => {
    const e = { n: { total: 0, vm: 0, bm: 0 } };
    const full = { n: { total: 3, vm: 3, bm: 0 } };
    const r = withEmptyStats({ emptyStat: e, services: [{ id: 'a', stat: null }, { id: 'b', stat: full }], global: { globals: [{ id: 'g', stat: null }] } });
    expect(r.services[0].stat).toBe(e); expect(r.services[1].stat).toBe(full); expect(r.global.globals[0].stat).toBe(e);
    const old = { services: [{ id: 'a', stat: full }] };
    expect(withEmptyStats(old)).toBe(old);
    expect(withEmptyStats(null)).toBe(null);
  });
  it('화면은 응답을 받자마자 채운다(load 한 곳)', () => {
    const ui = stripComments(fs.readFileSync(new URL('./SvcInventory.jsx', import.meta.url), 'utf8'));
    expect(ui).toContain('setD(withEmptyStats(r))');
    expect(ui).toMatch(/fetchJson\('\/tools\/svc-inventory', fresh \? \{ fresh: '1', compact: '1' \} : \{ compact: '1' \}/);   // 반증 4: 새 화면만 압축을 청한다
  });
});

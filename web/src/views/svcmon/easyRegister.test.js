import { describe, it, expect } from 'vitest';
import { idsByFolder, folderCheck, toggleIds, selectionInfo, corpPlan, pickedPlan, trialHeadline } from './easyRegister.js';

const T = (id, path, o = {}) => ({ id, path, name: id, tests: [{ id: `${id}-1` }, { id: `${id}-2` }], ...o });

describe('v2.960 쉬운 등록 — 트리 선택', () => {
  const targets = [T('a', 'X\\Y'), T('b', 'X\\Y\\Z', { enabled: false, agent: 'e1' }), T('c', 'X'), T('d', 'Q', { enabled: false })];
  const m = idsByFolder(targets);
  it('폴더 → 하위 포함 대상 id(Root 는 전체)', () => {
    expect(m.get('')).toEqual(['a', 'b', 'c', 'd']);
    expect(m.get('X')).toEqual(['a', 'b', 'c']);
    expect(m.get('X\\Y')).toEqual(['a', 'b']);
    expect(m.get('X\\Y\\Z')).toEqual(['b']);
  });
  it('폴더 체크 상태 · 누르면 전부 골라져 있을 때만 뺀다', () => {
    expect(folderCheck(m.get('X'), new Set())).toBe('none');
    expect(folderCheck(m.get('X'), new Set(['a']))).toBe('some');
    expect(folderCheck(m.get('X'), new Set(['a', 'b', 'c']))).toBe('all');
    expect(folderCheck([], new Set(['a']))).toBe('none');
    const p1 = toggleIds(new Set(['a']), m.get('X'));
    expect([...p1].sort()).toEqual(['a', 'b', 'c']);
    expect([...toggleIds(p1, m.get('X\\Y'))]).toEqual(['c']);
  });
  it('고른 대상 요약 — 중지 · 사용 · 엣지 전용', () => {
    expect(selectionInfo(new Set(['a', 'b', 'd', 'ghost']), targets)).toEqual({ targets: 3, tests: 6, off: 2, on: 1, edge: 1 });
  });
});

describe('v2.960 쉬운 등록 — 법인별 추천 등록', () => {
  const rows = [
    { key: 'k1', state: 'new', corpKey: 'dc-fra', corp: 'Frankfurt 법인', corpAgent: 'Edge-FRA', kind: 'set:idrac', kindLabel: 'iDRAC', checks: [{ name: 'TCP 443' }] },
    { key: 'k2', state: 'new', corpKey: 'dc-fra', corp: 'Frankfurt 법인', corpAgent: 'Edge-FRA', kind: 'set:pdu', kindLabel: 'PDU' },
    { key: 'k3', state: 'linked', corpKey: 'dc-fra', corp: 'Frankfurt 법인', kind: 'set:cvp', kindLabel: 'Arista CVP', targetId: 'g1', targetEnabled: false },
    { key: 'k4', state: 'linked', corpKey: 'dc-sel', corp: 'Seoul 법인', kind: 'set:cvp', kindLabel: 'Arista CVP', targetId: 'g2', targetEnabled: true },
    { key: 'k5', state: 'new', corpKey: '', corp: '전역', kind: 'set:bmstor', kindLabel: '베어메탈 스토리지(SSH)' },
    { key: 'k6', state: 'excluded', corpKey: 'dc-fra', kind: 'set:webhook' },
    { key: 'k7', state: 'problem', corp: '전역', kind: 'set:pdu', kindLabel: 'PDU' },   // 서버의 설정 문제 행은 corpKey 가 없다(법인 미상으로 센다)
    { key: 'k8', state: 'gone', corpKey: 'dc-fra', kind: 'set:pdu', targetId: 'g9', targetEnabled: false },
  ];
  const g = corpPlan(rows);
  it('법인 묶음 — 미감시(미등록 + 등록됐지만 중지) 많은 순 · 법인 미상은 맨 뒤 · 제외 · 사라짐은 빼고 설정 문제는 따로 센다', () => {
    expect(g.map((x) => [x.key, x.label, x.unmonitored, x.total])).toEqual([['dc-fra', 'Frankfurt 법인', 3, 3], ['dc-sel', 'Seoul 법인', 0, 1], ['', '법인 미상', 1, 1]]);
    expect(g[0].agent).toBe('Edge-FRA');
    expect(g[1].problem).toBe(0);
    expect(g[2].problem).toBe(1, '설정 문제 행은 법인 미상 묶음에서 센다');
    expect(g[0].kinds.find((k) => k.kind === 'set:idrac').checks).toBe('TCP 443');
  });
  it('고른 법인 · 뺀 종류 → 등록할 키 · 켤 대상(사용 중인 것은 건드리지 않는다)', () => {
    expect(pickedPlan(g, new Set(['dc-fra', 'dc-sel']))).toEqual({ keys: ['k1', 'k2'], offIds: ['g1'], fixKeys: [], corps: 1, newN: 2, offN: 1 });
    expect(pickedPlan(g, new Set(['dc-fra']), new Set(['dc-fra|set:pdu', 'dc-fra|set:cvp']))).toEqual({ keys: ['k1'], offIds: [], fixKeys: [], corps: 1, newN: 1, offN: 0 });
    expect(pickedPlan(g, new Set())).toEqual({ keys: [], offIds: [], fixKeys: [], corps: 0, newN: 0, offN: 0 });
  });
  it('설정 연동 1회차 W3 — 변경(changed)이면서 중지인 대상은 켜기 전에 적용할 키(fixKeys)로도 싣는다(건수는 한 번만)', () => {
    const g2 = corpPlan([
      { key: 'c1', state: 'changed', corpKey: 'dc-pl', corp: 'PL', kind: 'set:collector', kindLabel: '수집 서버', targetId: 't1', targetEnabled: false },
      { key: 'c2', state: 'changed', corpKey: 'dc-pl', corp: 'PL', kind: 'set:collector', kindLabel: '수집 서버', targetId: 't2', targetEnabled: true },
      { key: 'c3', state: 'linked', corpKey: 'dc-pl', corp: 'PL', kind: 'set:collector', kindLabel: '수집 서버', targetId: 't3', targetEnabled: false },
    ]);
    const p = pickedPlan(g2, new Set(['dc-pl']));
    expect(p.offIds).toEqual(['t1', 't3']);
    expect(p.fixKeys).toEqual(['c1']);   // 켜진 변경(c2)은 건드리지 않는다 · 연동(c3)은 고칠 정의가 없다
    expect(p.offN).toBe(2);
  });
  it('감시 범위 카드 — 정의를 고칠 키를 적용 라우트에 먼저 보내고, 커밋 뒤 실패도 선택을 비우고 다시 읽는다(W2 · W3 · W6)', async () => {
    const fs = await import('node:fs');
    const src = fs.readFileSync(new URL('./CoverageCard.jsx', import.meta.url), 'utf8');
    expect(src).toMatch(/const applyKeys = mode === 'stop' \? plan\.keys : \[\.\.\.plan\.keys, \.\.\.fixKeys\]/);
    expect(src).toMatch(/if \(committed \|\| finished\)/);
    expect(src).toMatch(/const \[loading, setLoading\] = useState\(false\)/);
    expect(src).toMatch(/disabled=\{!writable \|\| busy \|\| loading \|\| !goCount\}/);
  });
  it('반증 N8 · N9 — 카드의 적용은 다시 나타난 중지 대상을 켜지 않고(restoreGoneOff:false) · 추가가 취소돼도 정의 갱신이 반영됐으면 다시 읽는다', async () => {
    const fs = await import('node:fs');
    const src = fs.readFileSync(new URL('./CoverageCard.jsx', import.meta.url), 'utf8');
    expect(src).toMatch(/postJson\('\/svcmon\/settings-sync\/apply', \{[^}]*restoreGoneOff: false \}\)/);
    expect(src).toMatch(/const fixedN = \(res\.changed \|\| \[\]\)\.length;\s*if \(fixedN\) committed = true;/);
  });
  it('시험 작업 머리 문구', () => {
    expect(trialHeadline({ counts: { pass: 9, fail: 2, wait: 2, skip: 0, running: 0 } })).toBe('통과 9 · 실패 2 · 엣지 보고 대기 2');
    expect(trialHeadline(null)).toBe('대상 없음');
  });
});

describe('v2.988 isFullScopeEditor — 서버 canEdit + fullScopeOnly 와 같은 기준(사용/중지 · 시험 · 지금 한 번 점검)', async () => {
  const { isFullScopeEditor } = await import('./svcmonAccess.js');
  it('판정', () => {
    expect(isFullScopeEditor({ role: 'admin' })).toBe(true);
    expect(isFullScopeEditor({ role: 'operator' })).toBe(true);
    expect(isFullScopeEditor({ role: 'operator', scope: { vcenters: ['vc-pl'] } })).toBe(false);   // v2.960 은 스위치를 열고 403 을 받았다
    expect(isFullScopeEditor({ role: 'operator', scope: { regions: ['EU'] } })).toBe(false);
    expect(isFullScopeEditor({ role: 'viewer' })).toBe(false);
    expect(isFullScopeEditor({ role: 'admin', demoGuest: true })).toBe(false);
    expect(isFullScopeEditor(null)).toBe(false);
    // 설정 연동 1회차 P1(재현): 쓰기 범위가 일부(writeVcenters)면 서버 쓰기 게이트(isFullReadWriteScope)가 403 — 화면도 열지 않는다.
    expect(isFullScopeEditor({ role: 'admin', scope: { vcenters: [], regions: [], writeVcenters: ['vc-pl'] } })).toBe(false);
    expect(isFullScopeEditor({ role: 'admin', scope: { vcenters: [], regions: [], writeVcenters: [] } })).toBe(true);
  });
  it('1회차 P1 — isFullScopeAdmin 도 쓰기 범위를 본다', async () => {
    const { isFullScopeAdmin } = await import('./svcmonAccess.js');
    expect(isFullScopeAdmin({ role: 'admin', scope: { writeVcenters: ['vc-pl'] } })).toBe(false);
    expect(isFullScopeAdmin({ role: 'admin', scope: { writeVcenters: [] } })).toBe(true);
  });
  it('트리 스위치 · 상세 창 버튼이 이 판정을 쓰고, 지금 한 번 점검은 실행 역할일 때만', async () => {
    const fs = await import('node:fs');
    const src = fs.readFileSync(new URL('../SvcMonitor.jsx', import.meta.url), 'utf8');
    expect(src).toMatch(/const canToggle = canEdit && isFullScopeEditor\(me\) && data\?\.centralNode !== false/);
    expect(src).toMatch(/\{canToggle && data\?\.executes !== false && \(\(\) => \{/);
  });
  it('1회차 P1 후속 — 설정 변경 배너(읽기)는 조회 범위 전체 관리자에게 · 그 안의 확인 버튼(쓰기)만 쓰기 범위까지 본다', async () => {
    const { isFullReadScopeAdmin } = await import('./svcmonAccess.js');
    expect(isFullReadScopeAdmin({ role: 'admin', scope: { vcenters: [], regions: [], writeVcenters: ['vc-pl'] } })).toBe(true);
    expect(isFullReadScopeAdmin({ role: 'admin', scope: { vcenters: ['vc-pl'] } })).toBe(false);
    expect(isFullReadScopeAdmin({ role: 'admin', scope: { regions: ['EU'] } })).toBe(false);
    expect(isFullReadScopeAdmin({ role: 'operator', scope: {} })).toBe(false);
    expect(isFullReadScopeAdmin({ role: 'admin', demoGuest: true })).toBe(false);
    const fs = await import('node:fs');
    const src = fs.readFileSync(new URL('../SvcMonitor.jsx', import.meta.url), 'utf8');
    expect(src).toMatch(/const driftBanner = isAdminRead && !driftHidden/);
    expect(src).toMatch(/\{isAdminFull && \(drift\.new \|\| 0\) > 0 && <button[^>]*onClick=\{ackDrift\}/);
  });
  it('1회차 W11 — 그룹 머리줄 스위치 이름은 상태와 무관하다(상태는 aria-checked 가 말한다 — "감시 중지, 꺼짐" 이중 부정 금지)', async () => {
    const fs = await import('node:fs');
    const src = fs.readFileSync(new URL('../SvcMonitor.jsx', import.meta.url), 'utf8');
    expect(src).toContain('aria-label={`${target.name} 감시 사용`}');
    expect(src).not.toMatch(/aria-label=\{`[^`]*\$\{target\.enabled !== false \? '사용' : '중지'\}`\}/);
  });
});

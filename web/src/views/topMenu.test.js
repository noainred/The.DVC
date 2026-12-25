// topMenu.test.js — v2.725 상단 메뉴 재구성(시안 A '2단 탭')의 계약.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MENU_GROUPS, BAREMETAL_SEG, hashOf, locate, visibleMenu, entryOf, tabsOf, menuTabOf } from './topMenu.js';
import { TOOLS } from './specialToolsList.js';
import { stripComments } from '../test/_stripComments.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (rel) => fs.readFileSync(path.resolve(HERE, rel), 'utf8');

const allItems = () => MENU_GROUPS.flatMap((g) => (g.children ? g.children.map((c) => ({ g, c })) : [{ g, c: null }]));
// v2.915: 한 항목이 여러 탭을 맡는다(가상화 플랫폼 — tab + tabs) — 메뉴의 탭 집합은 tabsOf 로 센다
const tabsInMenu = () => new Set(allItems().flatMap(({ g, c }) => tabsOf(c || g)));

describe('메뉴 구성', () => {
  it('대메뉴는 사용자가 정한 순서다(업그레이드는 설정 아래 · v2.787 백업 대메뉴는 서버 › Veeam 으로 옮김 · v2.864 이슈 · v2.881 위키 추가)', () => {
    expect(MENU_GROUPS.map((g) => g.label)).toEqual(['Overview', 'Summary', '서버', '스토리지', '네트워크', '자원관리', '자원 최적화', '특수 기능', '이슈', '위키', '게시판', '설정']);
    expect(MENU_GROUPS.find((g) => g.id === 'backup')).toBe(undefined);
    const settings = MENU_GROUPS.find((g) => g.id === 'settings');
    // v2.827: 엣지 토큰 맞추기가 설정 그룹의 독립 항목(도구)으로 들어왔다
    expect(settings.children.map((c) => c.tab || `tool:${c.tool}`)).toEqual(['settings', 'upgrade', 'tool:edge-tokens']);
  });

  it('App 의 탭은 전부 어느 메뉴엔가 있다(빠지면 그 화면으로 갈 메뉴가 없다)', () => {
    const app = read('../App.jsx');
    const block = app.slice(app.indexOf('const TABS = ['), app.indexOf('];', app.indexOf('const TABS = [')));
    const ids = [...block.matchAll(/\{ id: '([a-z0-9-]+)'/g)].map((m) => m[1]);
    expect(ids.length).toBeGreaterThanOrEqual(14);
    const inMenu = tabsInMenu();
    for (const id of ids) expect(inMenu.has(id), id).toBe(true);
    for (const id of inMenu) expect(ids.includes(id), `메뉴의 탭 ${id} 가 App TABS 에 없다`).toBe(true);
  });

  it('메뉴가 가리키는 도구는 카탈로그에 실재하고 패널이 있는 도구다', () => {
    const keys = allItems().map(({ c }) => c?.tool).filter(Boolean);
    expect(keys.length).toBe(21);               // 서버 분석(serveranalysis)은 서버 › 'Physical Server'(baremetal) 와 자원관리 › 'Physical Server(전체)' 두 자리(v3.19.0 이름) · v2.787 Veeam 1(Detail 은 also) · v2.789 스토리지 사용량 보고서 1 · v2.827 엣지 토큰 맞추기 1 · v2.948 SAN 스토리지 성능 1 · v2.965 PowerScale 장비 점검 1 · v3.88.0 통신 경로 점검 1 · v3.89.0 아이실론 OneFS 1
    expect(new Set(keys).size).toBe(20);   // v3.89.0 isilon-onefs
    for (const k of keys) {
      const t = TOOLS.find((x) => x.k === k);
      expect(t, k).toBeTruthy();
      expect(!!t.external || !!t.topTab || !!t.comingSoon, k).toBe(false);
    }
  });

  it('하위 메뉴 이름은 사용자가 정한 것이다', () => {
    const labels = (id) => MENU_GROUPS.find((g) => g.id === id).children.map((c) => c.label);
    // v2.915(사용자 요청 '세 메뉴를 하나로' · 이름 '가상화 플랫폼'): 가상화 서버 · ESXi 호스트 · vCenter → 항목 하나(탭은 vcenters + hosts · vms)
    // v2.994(사용자 요청 2026-11-13 · 설계 docs/design/server-menu-rename): 'Virtual Machine(VM)'(vms + vcenters) · 'Hypervisor'(hosts) 둘로 ·
    //   물리 서버 → 'Physical Server · Baremetal'. id · 탭 id · 도구 키는 그대로.
    // v3.19.0(사용자 요청 2026-11-18): 'Virtual Machine(VM)' → 'Virtual Machine'(처음 여는 탭 vcenters — vCenter 카드 화면) ·
    //   'Physical Server · Baremetal' → 'Physical Server'(자원관리 쪽은 'Physical Server(전체)'). id · 탭 id · 도구 키는 그대로.
    expect(labels('server')).toEqual(['Virtual Machine', 'Hypervisor', 'Physical Server', 'Backup', '알람']);
    const srv = MENU_GROUPS.find((g) => g.id === 'server').children;
    expect(srv.map((c) => c.id)).toEqual(['virt', 'hv', 'bm', 'veeam', 'alarm']);
    const virt = srv.find((c) => c.id === 'virt');
    expect(tabsOf(virt)).toEqual(['vcenters', 'vms']);
    expect(hashOf(virt)).toBe('#/vcenters');   // v3.19.0: 메뉴를 누르면 vCenter 카드 화면
    expect(tabsOf(srv.find((c) => c.id === 'hv'))).toEqual(['hosts']);
    expect(srv.find((c) => c.id === 'bm')).toMatchObject({ tool: 'serveranalysis', seg: BAREMETAL_SEG });
    expect(tabsOf({ tool: 'x' })).toEqual([]);
    expect(tabsOf({ tab: 'a', tabs: ['a', 'b', ''] })).toEqual(['a', 'b']);
    // v2.789: 사용자 요청 '스토리지 사용량을 일간/주간 별로 정리해서 보는 기능'(새 메뉴 선택)으로 증가량 보고서 다음에 한 줄을 더했다.
    // v2.948: 'SAN 스토리지 성능'(독립 도구 san-storage) 추가 · 기존 'san' 항목은 이름만 'SAN 스위치 모니터링'(id · 도구 키 그대로 — 사용자 결정 '기존 메뉴도 보존').
    // v2.965: 사용자 요청 '법인별로 전체 power scale 장비의 장비 점검을 하는 기능'(독립 도구 ps-inspect)을 스토리지 현황 바로 아래에 더했다.
    // v3.89.0: 사용자 컨펌(2026-12-13 '메뉴와 위치 좋아') — 아이실론 OneFS 내장 메뉴(독립 도구 isilon-onefs)를 PowerScale 장비 점검 다음에.
    expect(labels('storage')).toEqual(['스토리지 현황', 'PowerScale 장비 점검', '아이실론 OneFS', '데이터스토어', '스토리지 증가량 보고서', '스토리지 사용량 보고서', '스토리지 사용량 추이', '베어메탈 스토리지', 'SAN 스위치 모니터링', 'SAN 스토리지 성능']);
    // v3.88.0: 사용자 요청 'VM · 베어메탈이 어디와 통신하고 드롭 · 로스가 어느 구간에서 나는지'(새 도구 net-path)를 전체 네트워크 장비 바로 아래에 더했다.
    expect(labels('network')).toEqual(['전체 네트워크 장비', '통신 경로 점검', '가상화 네트워크', '통신 지도', '글로벌 네트워크 점검', 'IP관리', 'Monitoring']);
    expect(labels('resource')).toEqual(['Physical Server(전체)', 'GPU 인벤토리', '전력 분석']);   // v2.994 '서버 분석' → 'Physical Server' · v3.19.0 → 'Physical Server(전체)'(도구 키 serveranalysis 그대로)
    expect(labels('optimize')).toEqual(['Optimization', 'Infra Observability']);   // v2.878 이름 변경(id·도구 키 idrac-trend 그대로)
  });
});

describe('locate — 지금 화면이 어느 메뉴인가', () => {
  it('모든 메뉴 항목은 자기 주소로 자기 자신을 가리킨다', () => {
    for (const { g, c } of allItems()) {
      const item = c || g;
      const tab = item.tool ? 'tools' : item.tab;
      expect(locate(tab, hashOf(item)), `${g.id}/${c?.id}`).toEqual({ group: g.id, child: c ? c.id : null });
    }
  });
  it('물리 서버와 서버 분석은 같은 도구지만 주소 셋째 조각으로 가른다(하위 탭이 붙어도 같다)', () => {
    expect(locate('tools', `#/tools/serveranalysis/${BAREMETAL_SEG}`)).toEqual({ group: 'server', child: 'bm' });
    expect(locate('tools', `#/tools/serveranalysis/${BAREMETAL_SEG}/gpu`)).toEqual({ group: 'server', child: 'bm' });
    expect(locate('tools', '#/tools/serveranalysis')).toEqual({ group: 'resource', child: 'sa' });
    expect(locate('tools', '#/tools/serveranalysis/gpu')).toEqual({ group: 'resource', child: 'sa' });
  });
  it('특수 기능 카드로 연 메뉴 도구는 그 메뉴가, 메뉴에 없는 도구·목록은 특수 기능이 켜진다', () => {
    expect(locate('tools', '#/tools/storage-mon/faults')).toEqual({ group: 'storage', child: 'mon' });
    expect(locate('tools', '#/tools/pdu')).toEqual({ group: 'tools', child: null });
    expect(locate('tools', '#/tools')).toEqual({ group: 'tools', child: null });
  });
  it('v2.727(A-06): 사용자 메뉴에서 특수 기능이 하위 항목이어도 도구는 자기 자리가 먼저다 · 폴백 그룹 id 를 박지 않는다', () => {
    const groups = [
      { id: 'overview', label: 'Overview', tab: 'overview' },
      { id: 'mine', label: '내 그룹', children: [{ id: 'tools', label: '특수 기능', tab: 'tools' }, { id: 'mon', label: '스토리지 현황', tool: 'storage-mon' }] },
      { id: 'later', label: '뒤 그룹', children: [{ id: 'gpu', label: 'GPU', tool: 'gpu' }] },
    ];
    expect(locate('tools', '#/tools/storage-mon', groups)).toEqual({ group: 'mine', child: 'mon' });
    expect(locate('tools', '#/tools/gpu', groups)).toEqual({ group: 'later', child: 'gpu' });
    expect(locate('tools', '#/tools/pdu', groups)).toEqual({ group: 'mine', child: 'tools' });
    expect(locate('tools', '#/tools', groups)).toEqual({ group: 'mine', child: 'tools' });
    expect(locate('tools', '#/tools/pdu', [{ id: 'overview', label: 'Overview', tab: 'overview' }])).toEqual({ group: null, child: null });
    const src = stripComments(read('./topMenu.js'));
    const body = src.slice(src.indexOf('export function locate('), src.indexOf('function groupOfTool('));
    expect(body).not.toMatch(/group:\s*'tools'/);
  });
  it('옛 탭 주소는 새 메뉴 자리로 간다(#/hosts → 서버 › Hypervisor, #/upgrade → 설정 › 업그레이드)', () => {
    // v2.915: 세 탭 모두 '서버 › 가상화 플랫폼' 한 항목(옛 주소 · 탭 id 는 그대로)
    // v2.994: hosts 는 'Hypervisor'(hv) · vms · vcenters 는 'Virtual Machine(VM)'(virt · v3.19.0 이름 'Virtual Machine'). 호스트 개체 보기(#/vcenters/…/host/…)는 vcenters 탭이라 virt.
    expect(locate('hosts', '#/hosts')).toEqual({ group: 'server', child: 'hv' });
    expect(locate('vms', '#/vms')).toEqual({ group: 'server', child: 'virt' });
    expect(locate('vcenters', '#/vcenters')).toEqual({ group: 'server', child: 'virt' });
    expect(locate('vcenters', '#/vcenters/vc-a/host/h1')).toEqual({ group: 'server', child: 'virt' });
    expect(locate('hosts', '#/hosts?vc=x')).toEqual({ group: 'server', child: 'hv' });
    expect(locate('datastores', '#/datastores')).toEqual({ group: 'storage', child: 'ds' });
    expect(locate('upgrade', '#/upgrade')).toEqual({ group: 'settings', child: 'upgrade' });
    expect(locate('settings', '#/settings/collectors')).toEqual({ group: 'settings', child: 'settings' });
  });
});

describe('visibleMenu · entryOf', () => {
  it('하위 메뉴가 모두 가려진 대메뉴는 빠지고, 특수 기능은 항상 보인다', () => {
    const m = visibleMenu({ tabOk: (t) => ['overview', 'vms'].includes(t), toolOk: () => false });
    expect(m.map((g) => g.id)).toEqual(['overview', 'server', 'tools']);
    expect(m.find((g) => g.id === 'server').children.map((c) => c.id)).toEqual(['virt']);
    // v2.915: 하나라도 허용이면 보이고 처음 여는 탭은 허용된 것 중 첫째(entryTab) — hashOf 가 그리로
    // v2.994: virt 의 처음 탭이 vms 가 됐다 · hosts 는 hv 항목
    // v3.19.0: virt 의 처음 탭이 vcenters(vCenter 카드)로 — dashboard 권한(vcenters 탭)이 없으면 entryTab 이 vms 로 떨어진다
    expect(hashOf(m.find((g) => g.id === 'server').children[0])).toBe('#/vms');
    expect(m.find((g) => g.id === 'server').children[0].entryTab).toBe('vms');
    const m2 = visibleMenu({ tabOk: (t) => ['overview', 'hosts', 'vcenters'].includes(t), toolOk: () => false });
    expect(m2.find((g) => g.id === 'server').children.map((c) => c.id)).toEqual(['virt', 'hv']);
    const it2 = m2.find((g) => g.id === 'server').children[0];
    expect(hashOf(it2)).toBe('#/vcenters');
    expect(it2.entryTab).toBe(undefined);
    const m3 = visibleMenu({ tabOk: (t) => ['overview', 'alarms'].includes(t), toolOk: () => false });
    expect(m3.find((g) => g.id === 'server').children.map((c) => c.id)).toEqual(['alarm']);
  });
  it('v2.994 메뉴 클릭 진입 탭(menuTabOf) — 마지막으로 본 탭이 아니라 그 항목의 처음 허용 탭 · 권한별', () => {
    const srv = (tabs) => visibleMenu({ tabOk: (t) => tabs.includes(t), toolOk: () => true }).find((g) => g.id === 'server')?.children || [];
    const pick = (tabs, id) => srv(tabs).find((c) => c.id === id) || null;
    // 전부 허용: Virtual Machine → vCenter 카드 탭(v3.19.0 — v2.994~v3.18 은 VM 탭) · Hypervisor → 호스트 탭
    expect(menuTabOf(pick(['vms', 'hosts', 'vcenters'], 'virt'))).toBe('vcenters');
    expect(menuTabOf(pick(['vms', 'hosts', 'vcenters'], 'hv'))).toBe('hosts');
    // inv.vms 없음 → 그대로 vCenter 탭
    expect(menuTabOf(pick(['hosts', 'vcenters'], 'virt'))).toBe('vcenters');
    // inv.hosts 없음 → Hypervisor 항목이 보이지 않는다 · Virtual Machine 은 그대로 vCenter 탭
    expect(pick(['vms', 'vcenters'], 'hv')).toBe(null);
    expect(menuTabOf(pick(['vms', 'vcenters'], 'virt'))).toBe('vcenters');
    // v3.19.0: dashboard 권한(vcenters 탭)이 없으면 VM 탭으로 떨어진다(항목은 보인다)
    expect(menuTabOf(pick(['vms', 'hosts'], 'virt'))).toBe('vms');
    expect(menuTabOf(pick(['vms'], 'virt'))).toBe('vms');
    // vCenter 만 → virt 는 vcenters · hosts 만 → virt 가 사라지고 hv 만
    expect(menuTabOf(pick(['vcenters'], 'virt'))).toBe('vcenters');
    expect(srv(['hosts']).filter((c) => !c.tool).map((c) => c.id)).toEqual(['hv']);   // 도구 항목(bm · veeam)은 toolOk 로 따로 보인다
    // 도구 항목 · 빈 값은 null
    expect(menuTabOf(pick(['vms'], 'bm'))).toBe(null);
    expect(menuTabOf(null)).toBe(null);
    // App 은 이 판정 하나로 간다 — 옛 '마지막 본 탭' 기억(loadLastTab · saveLastTab)은 지웠다
    const app = stripComments(read('../App.jsx'));
    expect(app).toMatch(/const dest = menuTabOf\(item\);/);
    expect(app).not.toMatch(/loadLastTab|saveLastTab|platform\.tab/);
  });
  it('설정 소유자가 아니어도 업그레이드를 볼 수 있으면 설정 메뉴는 업그레이드 하나로 남는다', () => {
    const m = visibleMenu({ tabOk: (t) => t === 'upgrade', toolOk: () => false });
    expect(m.find((g) => g.id === 'settings').children.map((c) => c.id)).toEqual(['upgrade']);
  });
  it('관리자 전용 도구가 잠긴 계정에는 물리 서버·서버 분석·iDRAC 통합 추이가 보이지 않는다', () => {
    const adminOnly = new Set(TOOLS.filter((t) => t.adminOnly).map((t) => t.k));
    const m = visibleMenu({ tabOk: () => true, toolOk: (k) => !adminOnly.has(k) });
    const ids = m.flatMap((g) => (g.children || []).map((c) => `${g.id}/${c.id}`));
    expect(ids).not.toContain('server/bm');
    expect(ids).not.toContain('resource/sa');
    expect(ids).not.toContain('optimize/idrac');
    expect(ids).toContain('resource/gpu');
  });
  it('대메뉴를 누르면 마지막으로 본 하위 메뉴, 없거나 지금 안 보이면 첫 하위 메뉴', () => {
    const g = visibleMenu().find((x) => x.id === 'storage');
    expect(entryOf(g, {}).id).toBe('mon');
    expect(entryOf(g, { storage: 'san' }).id).toBe('san');
    expect(entryOf(g, { storage: 'gone' }).id).toBe('mon');
    const ov = visibleMenu().find((x) => x.id === 'overview');
    expect(entryOf(ov, {})).toBe(ov);
  });
});

describe('화면 배선(소스)', () => {
  const app = stripComments(read('../App.jsx'));
  it('v2.726: 메뉴는 좌측 사이드바(Sidebar)가 그리고, 상단 탭·하위 메뉴 줄은 없다', () => {
    expect(app).toMatch(/<Sidebar mode=\{sbMode\}/);
    expect(app).not.toMatch(/<nav className="tabs"/);
    expect(app).not.toMatch(/<nav className="subtabs"/);
    // 메뉴 해석(내 메뉴 > 배포 메뉴 > 기본)은 sideMenu.resolveMenu 하나 — App 은 그 결과를 visibleMenu·locate 에 넘긴다.
    expect(app).toMatch(/resolveMenu\(\{/);
    expect(app).toMatch(/visibleMenu\(\{[^}]*\},\s*resolvedMenu\.groups\)/);
    expect(app).toMatch(/locate\(tab, hashNow, resolvedMenu\.groups\)/);
    // 도구 노출은 특수 기능 카드와 같은 잠금 판정을 쓴다(규칙을 App 에 다시 쓰지 않는다).
    expect(app).toMatch(/lockReasonOf\(meta,/);
    // v2.727(A-01): 조회 상태 세 값 · 실패는 resolveMenu 의 failed 로 · 재시도 간격은 sideMenu.retryDelayMs(숫자를 App 에 박지 않는다)
    expect(app).toMatch(/useState\('loading'\)/);
    expect(app).toMatch(/failed: menuState === 'error'/);
    expect(app).toMatch(/setTimeout\(load, retryDelayMs\(fails\)\)/);
    expect(app).toMatch(/menuState=\{menuState\} onRetry=\{retryMenu\}/);
    // v2.727(E-06): 서랍이 열리면 본문 스크롤을 잠그고 닫히면 복원한다
    expect(app).toMatch(/const unlock = lockScroll\(\);\s*return \(\) => \{ window\.removeEventListener\('keydown', onKey\); unlock\(\); \};/); // v3.138.0: 잠금은 components/scrollLock.js 하나(겹쳐 잠가도 풀린다)
    const sb = stripComments(read('./sidebar/Sidebar.jsx'));
    expect(sb).toMatch(/querySelector\('\.sb-nav \.sb-item'\)/);
    expect(sb).toMatch(/el\.focus\(\)/);
    // v2.727(A-01·A-04·A-05·A-14): 편집 창은 조회 상태로 저장을 잠그고, 추가 대상은 그룹 id, 바뀐 항목은 저장 기준, 기본 overrides 는 상수.
    const me = stripComments(read('./sidebar/MenuEditor.jsx'));
    expect(me).toMatch(/const locked = menuState !== 'ok'/);
    expect(me).toMatch(/disabled=\{!!busy \|\| locked \|\| changed === 0\}/);
    expect(me).toMatch(/groups\.findIndex\(\(g\) => g\.id === targetId\)/);
    expect(me).toMatch(/changesToSave\(baseline, groups\)/);
    expect(me).toMatch(/data\?\.overrides \|\| NO_OVERRIDES/);
    expect(me).not.toMatch(/useState\(\(\) => firstGroup\(/);
  });
  it('사이드바 CSS 는 .sb 아래로 한정하고 대문자 변환을 쓰지 않는다 · 옛 하위 메뉴 줄(.subtabs) 규칙은 없다', () => {
    const css = read('../styles.css').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css).not.toMatch(/\.subtabs/);
    const rules = css.match(/[^{}]*\.sb-(?:nav|item|sub|group|foot)[^{]*\{[^}]*\}/g) || [];
    expect(rules.length).toBeGreaterThan(5);
    for (const r of rules) {
      const sel = r.slice(0, r.indexOf('{')).trim();
      expect(sel.split(',').every((x) => /^\.sb(\b|-)/.test(x.trim())), sel).toBe(true);
      expect(r).not.toMatch(/text-transform/);
    }
  });
  it('물리 서버 모드: 서버 분석이 주소로 Baremetal 을 고정하고, 모드가 바뀌면 화면을 새로 만든다', () => {
    const hw = stripComments(read('tools/HardwareTools.jsx'));
    expect(hw).toMatch(/<ServerAnalysisView key=\{bm \? 'bm' : 'all'\} bm=\{bm\} \/>/);
    expect(hw).toMatch(/useState\(bm \? 'baremetal' : ''\)/);
    expect(hw).toMatch(/disabled=\{bm\}/);
    expect(hw).toMatch(/base: bm \? \['tools', 'serveranalysis', BAREMETAL_SEG\]/);
  });
});

describe('v2.785→v2.787 Veeam — 주소·도구 키는 그대로 · 옛 이름으로도 찾힌다', async () => {
  const { TOOLS } = await import('./specialToolsList.js');
  const { searchTools } = await import('./toolSearch.js');
  it('서버 › Veeam 하나가 두 도구를 맡는다(Detail 화면에서도 같은 메뉴가 켜진다) · 도구 키 그대로 · 특수 기능 카드 이름', () => {
    const v = MENU_GROUPS.find((x) => x.id === 'server').children.find((c) => c.id === 'veeam');
    expect([v.label, v.tool, v.also]).toEqual(['Backup', 'backup-summary', ['backup-detail', 'backup-em', 'backup-run', 'bareos-backup', 'bareos-summary', 'bareos-detail']]);   // v2.828 Bareos 조회 화면 2개도 같은 항목   // v2.788 EM 탭 · v2.818 백업 실행 탭 · v2.822 Bareos 탭
    expect(locate('tools', '#/tools/backup-summary')).toEqual({ group: 'server', child: 'veeam' });
    expect(locate('tools', '#/tools/backup-detail')).toEqual({ group: 'server', child: 'veeam' });
    expect(locate('tools', '#/tools/backup-em')).toEqual({ group: 'server', child: 'veeam' });
    expect(locate('tools', '#/tools/backup-run')).toEqual({ group: 'server', child: 'veeam' });
    expect(locate('tools', '#/tools/bareos-backup/settings')).toEqual({ group: 'server', child: 'veeam' });   // v2.822 — 하위 탭 주소도
    expect(TOOLS.filter((t) => t.k.startsWith('backup-')).map((t) => [t.k, t.label])).toEqual([['backup-summary', 'Backup 현황 · Summary'], ['backup-detail', 'Backup 현황 · Detail'], ['backup-em', 'Backup 현황 · Veeam'], ['backup-run', 'Backup 현황 · 백업 실행']]);
  });
  it('특수 기능 검색 — 옛 이름(백업 서머리·백업 세부내용)과 새 이름 모두', () => {
    expect(searchTools(TOOLS, '백업 서머리')[0].k).toBe('backup-summary');
    expect(searchTools(TOOLS, '백업 세부내용')[0].k).toBe('backup-detail');
    expect(searchTools(TOOLS, 'Veeam 현황').map((t) => t.k)).toEqual(expect.arrayContaining(['backup-summary', 'backup-detail']));
  });
});


// v3.19.0(사용자 요청 2026-11-18): 서버 › 'Physical Server'(bm) 와 자원관리 › 'Physical Server(전체)'(sa) — 이름이 같은 메뉴 항목은 둘이 되지 않는다.
describe('v3.19.0 메뉴 이름 — 같은 이름의 항목이 두 개 없다', () => {
  it('기본 메뉴 전체에서 항목 이름(대메뉴 단독 · 하위 항목)은 겹치지 않는다', () => {
    const names = allItems().map(({ g, c }) => (c || g).label);
    const dup = names.filter((n, i) => names.indexOf(n) !== i);
    expect(dup).toEqual([]);
  });
  it('Physical Server 두 자리 — 서버 쪽은 Baremetal 조각 · 자원관리 쪽은 (전체) · 같은 도구 키', () => {
    const srv = MENU_GROUPS.find((g) => g.id === 'server').children;
    const res = MENU_GROUPS.find((g) => g.id === 'resource').children;
    expect(srv.find((c) => c.id === 'bm')).toMatchObject({ label: 'Physical Server', tool: 'serveranalysis', seg: BAREMETAL_SEG });
    expect(res.find((c) => c.id === 'sa')).toMatchObject({ label: 'Physical Server(전체)', tool: 'serveranalysis' });
    expect(res.find((c) => c.id === 'sa').seg).toBe(undefined);
    // 옛 이름은 메뉴에 남지 않는다
    const names = allItems().map(({ g, c }) => (c || g).label);
    for (const old of ['Virtual Machine(VM)', 'Physical Server · Baremetal']) expect(names, old).not.toContain(old);
  });
});

// v2.994(사용자 요청 2026-11-13 · 설계 docs/design/server-menu-rename): 도구 이름 변경 — 키는 그대로 · 옛 이름은 aka 로 찾힌다.
describe('v2.994 Physical Server · Bare Metal Server — 도구 키 그대로 · 옛 이름으로도 찾힌다', async () => {
  const { searchTools } = await import('./toolSearch.js');
  it('카탈로그 이름 · aka', () => {
    const sa = TOOLS.find((t) => t.k === 'serveranalysis'); const bf = TOOLS.find((t) => t.k === 'bm-folders');
    expect([sa.label, bf.label]).toEqual(['Physical Server', 'Bare Metal Server']);
    expect(sa.aka).toEqual(expect.arrayContaining(['서버 분석', '서버분석']));
    expect(bf.aka).toEqual(expect.arrayContaining(['물리서버 폴더', '물리 서버 폴더']));
  });
  it('옛 이름 · 새 이름 모두 첫 결과로', () => {
    for (const q of ['서버 분석', '서버분석', 'Physical Server', 'physical']) expect(searchTools(TOOLS, q)[0].k, q).toBe('serveranalysis');
    for (const q of ['물리서버 폴더', '물리 서버 폴더', 'Bare Metal Server', 'bare metal']) expect(searchTools(TOOLS, q)[0].k, q).toBe('bm-folders');
  });
});

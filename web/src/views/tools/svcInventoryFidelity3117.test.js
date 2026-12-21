// 서비스 인벤토리 시안 충실(v3.117 — 사용자 '28건 모두 시안대로' · 시안 docs/design/svc-inventory-simplify · 제안 17건 '제안대로 모두').
// 화면 배선(소스 — DOM 이 없다 · Chromium 1440/400 으로 실측함). 3101 시험이 고정하는 것과 겹치지 않는 v3.117 새 결정만 둔다.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { stripComments } from '../../test/_stripComments.js';
import { SETTINGS_SECTIONS, svcInvHashOf, svcInvRouteOf, svcInvPanelHashOf, panelUrlStep, panelNavStep, stayReturnOk, scrollPlanKind, heldOfCorp, svcHostsOf } from './svcInventoryText.js';

const read = (p) => stripComments(fs.readFileSync(new URL(p, import.meta.url), 'utf8'));
const main = read('./SvcInventory.jsx');
const settings = read('./svcInventory/Settings.jsx');
const queues = read('./svcInventory/Queues.jsx');
const special = read('../SpecialTools.jsx');
const css = fs.readFileSync(new URL('../../styles.css', import.meta.url), 'utf8');
const fnBody = (src, name) => {
  const at = src.search(new RegExp(`^(?:export )?(?:default )?function ${name}\\(`, 'm'));
  expect(at, name).toBeGreaterThanOrEqual(0);
  const next = src.slice(at + 1).search(/^(?:export )?(?:default )?function \w+\(/m);
  return next < 0 ? src.slice(at) : src.slice(at, at + 1 + next);
};

describe('설정 — 한 쪽 5절 · 법인 고르기 하나(제안 12)', () => {
  it('절 메뉴는 절 표(SETTINGS_SECTIONS) 순서 그대로 5개 · 시안 이름', () => {
    expect(SETTINGS_SECTIONS.map(([k]) => k)).toEqual(['rules', 'globals', 'folders', 'tags', 'maint']);
    expect(SETTINGS_SECTIONS.map(([, l]) => l)).toEqual(['소속 규칙', '전역 서비스', '폴더', '태그 카테고리', '유지 관리']);
  });
  it('본문 절 순서 = 메뉴 순서(스크롤 대상이 메뉴와 같은 차례)', () => {
    const body = fnBody(settings, 'SvcInvSettings');
    const at = (s) => body.indexOf(s);
    const order = [at("secId('rules')"), at('<GlobalsSection '), at('<FoldersSection '), at('<TagsSection '), at('<MaintSection ')];
    for (const x of order) expect(x).toBeGreaterThan(0);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    for (const k of ['globals', 'folders', 'tags', 'maint']) {
      const name = { globals: 'GlobalsSection', folders: 'FoldersSection', tags: 'TagsSection', maint: 'MaintSection' }[k];
      expect(fnBody(settings, name), name).toContain(`id={secId('${k}')}`);
    }
  });
  it('두 절(소속 규칙 · 폴더)의 법인 고르기는 값 하나 — 다른 절 주소로 가도 잃지 않는다 · 주소에 법인이 있으면 그것', () => {
    expect(settings).toContain("const [pick, setPick] = useState(route.corp || '');");
    expect(settings).toContain('useEffect(() => { if (route.corp) setPick(route.corp); }, [route.corp]);');
    expect(settings).toContain("<RulesView corp={corp} corpRow={corpRow} corpSel={corpSel('rules')}");
    expect(settings).toContain("<FoldersSection corp={corp} corpRow={corpRow} corpSel={corpSel('folders')}");
    // 메뉴 주소: 법인은 규칙 · 폴더 절에만 싣는다(주소 규약 — svcInvHashOf)
    expect(settings).toContain("svcInvHashOf('settings', k, k === 'rules' || k === 'folders' ? corpIn : '')");
    expect(svcInvHashOf('settings', 'globals', 'vc-1')).toBe('#/tools/svc-inventory/settings/globals');
  });
  it('같은 주소의 메뉴를 누르면 hashchange 가 없으니 바로 그 절로 스크롤 · 지금 절은 aria-current', () => {
    expect(settings).toContain("onClick={(e) => { if (window.location.hash === href) { e.preventDefault(); scrollToSec(k); } }}");
    expect(settings).toContain("aria-current={section === k ? 'location' : undefined}");
  });
  it('못 쓰는 추가 단추는 숨기지 않고 꺼 두고 까닭을 title 에(제안 6)', () => {
    expect(fnBody(settings, 'GlobalsSection')).toContain('<button type="button" className="svi-ss-add" disabled={!fleet || adding} title={fleet ? undefined : FLEET_ONLY} onClick={() => setAdding(true)}>＋ 전역 서비스</button>');
    expect(fnBody(settings, 'TagsSection')).toContain('disabled={!fleet || busy || v === cur} title={fleet ? undefined : FLEET_ONLY}');
    expect(fnBody(queues, 'RulesView')).toContain('<button type="button" className="svi-ss-add primary" disabled title={why}>＋ 규칙 ▾</button>');
  });
  it('저장소 초기화는 설정에서 켜지 않는다(시안의 꺼진 단추만 — 본 화면 오류 판이 그 자리)', () => {
    const m = fnBody(settings, 'MaintSection');
    expect(m).not.toContain("op: 'store.reset'");
    expect(m).toMatch(/<button type="button" className="svi-sb" disabled title="저장소 파일을 읽지 못하면[^"]*">초기화…<\/button>/);
  });
});

describe('소속 규칙 머리(시안 Settings · 제안 1)', () => {
  const rv = fnBody(queues, 'RulesView');
  it('법인 고르기 옆에 태그 규칙 체크(쓸 수 있을 때만) · ＋ 규칙 ▾ 은 공용 MoreMenu 세 항목', () => {
    expect(rv).toMatch(/\{corpSel\}\s*\{corp && writable \? \(\s*<label className="svi-ss-chk">/);
    expect(rv).toContain("op({ op: 'tag.enable', corp, enabled: e.target.checked }");
    expect(rv).toContain('<MoreMenu label="＋ 규칙 ▾" items={addItems} className="svi-ss-add primary" />');
    expect([...rv.matchAll(/\{ key: '(folder|bm|name)', label: '([^']+)'/g)].map((m) => m[2])).toEqual(['vCenter 폴더 규칙', '물리서버 폴더 규칙', '이름 규칙']);
  });
  it('판정 순서 칩 다섯 + (미지정) · 각 단계 자세히는 펼침(aria-expanded)', () => {
    expect(queues).toMatch(/const ORDER_CHIPS = \['1 고정\(한 대씩\)', '2 vCenter 폴더\(VM\) · 물리서버 폴더\(베어메탈\)', '3 스캔 엔트리 라벨', '4 태그\(선택\)', '5 이름 규칙\(선택\)'\];/);
    expect(rv).toContain('<li className="un">어디에도 없으면 (미지정)</li>');
    expect(rv).toContain('aria-expanded={more} onClick={() => setMore(!more)}>각 단계 자세히</button>');
  });
  it('규칙 표 열 = 종류 | 값 | 대상 서비스 | 동작(쓸 수 있을 때만)', () => {
    const heads = [...rv.matchAll(/<th(?: [^>]*)?>([^<{]*)</g)].map((m) => m[1].trim()).filter(Boolean);
    expect(heads.slice(0, 3)).toEqual(['종류', '값', '대상 서비스']);
    expect(rv).toMatch(/\{writable \? <th data-nosort>동작<\/th> : null\}/);
  });
});

describe('본 화면(시안 A_Corp · A_Narrow · A_Todo)', () => {
  it('셸 머리(제목 · 범위 고르기 줄)를 그리지 않는다 — 시안의 자체 머리(경로 · h1 · 설정 단추)만', () => {
    expect(special).toContain("const OWN_HEADER_TOOLS = Object.freeze(['svc-inventory']);");
    expect(special).toContain('{OWN_HEADER_TOOLS.includes(tool) ? null : (');
  });
  it('정리할 것 카드의 예시 이름은 셋(시안 A_Todo) — 한 상수', () => {
    expect(queues).toContain('export const TODO_EXAMPLE_N = 3;');
    expect(queues).not.toMatch(/\.slice\(0, [0-9]+\)\.map\(\(x\) => x\.name\)/);
  });
  it('판을 연 상태는 주소(…/svc/<id>)가 정본 — 예전 기록 칸 장치(drawerHist · popstate)는 없다(반증 2 재설계 · 반증 4 에서 스크롤 뒤쫓기 popstate 도 걷음)', () => {
    expect(main).not.toContain('drawerHist');
    // popstate 는 뒤로 · 앞으로의 떠나기 직전 자리를 **적기만** 한다(등록 · 해제 한 쌍) — 거기서 스크롤을 고치거나 판 상태를 바꾸지 않는다(반증 4 에서 걷은 뒤쫓기 금지)
    expect(main.match(/'popstate'/g)).toHaveLength(2);
    expect(main).toContain('const onPop = () => { try { travRef.current = { hash: window.location.hash, y: window.scrollY }; } catch { travRef.current = null; } };');
    expect(main).toMatch(/window\.addEventListener\('popstate', onPop\);\s*if \(nav\) nav\.addEventListener\('currententrychange', onEntry\);\s*return \(\) => \{ stayGoRef\.current = null; window\.removeEventListener\('hashchange', on\); window\.removeEventListener\('popstate', onPop\); if \(nav\) nav\.removeEventListener\('currententrychange', onEntry\); \};/);
    expect(main).not.toContain('requestAnimationFrame(() => { const a');
    expect(main).toContain("const [attrFor, setAttrFor] = useState(() => readRoute().panel || '');");
    // 판 상태 → 주소는 판정 코어(panelUrlStep)만 따른다 — 동기화 효과와 '머물기로 되돌아온 도착' 이 같은 함수(syncPanelUrl)를 쓴다
    const sync = main.slice(main.indexOf('const syncPanelUrl = (want) => {'), main.indexOf('const pushPanelUrl = (id) => {'));
    expect(sync.length).toBeGreaterThan(300);
    expect(sync).toMatch(/const r = routeRef\.current;\s*if \(r\.view !== 'main'\) return;/);
    expect(sync).toMatch(/const step = panelUrlStep\(r\.panel, want, !!\(st && st\.sviPanel\)\);\s*if \(step\.kind === 'none'\) return;\s*routeRef\.current = \{ \.\.\.r, panel: want \};/);
    expect(sync).toMatch(/if \(step\.kind === 'push'\) window\.history\.pushState\(\{ sviPanel: 1 \}, '', step\.hash\);\s*else if \(step\.kind === 'replace'\) window\.history\.replaceState\(st, '', step\.hash\);\s*else \{ backPendingRef\.current = true; window\.history\.back\(\); \}/);
    // 효과: 머물기로 판 칸에 되돌아가는 중에는 기록을 건드리지 않는다(그 순간 주소는 거절한 칸 — 바꿔 쓰면 그 칸이 변질되고 도착한 판 칸과 화면이 어긋난다)
    expect(main).toMatch(/useEffect\(\(\) => \{\s*if \(stayGoRef\.current\) return;\s*syncPanelUrl\(attrFor\);\s*\}, \[attrFor\]\);/);
    expect(main.match(/syncPanelUrl\(/g)).toHaveLength(2);   // 부르는 곳은 효과 · 되돌아온 도착 둘
    expect(main).not.toMatch(/panelUrlStep\(r\.panel, attrFor/);
    // ← · ✕ · 지움 · 전역 링크는 상태만 닫는다(주소는 위 효과가)
    expect(main).toContain("onClose={(id) => { if (attrRef.current === id) planScroll(id, ''); setAttrFor((cur) => (cur === id ? '' : cur)); }}");
    expect(main.match(/window\.history\.back\(\)/g)).toHaveLength(1);   // 뒤로는 동기화 효과 한 곳(판을 닫는 다른 길은 상태만 바꾼다)
    expect(main).not.toMatch(/window\.location\.replace/);
  });
  it('넓은 화면에서 판을 열면 트리를 접는다(Q1 — [절 | 판 420px])', () => {
    expect(main).toContain('const panelWide = !!drawer && !narrow;');
    expect(main).toMatch(/\{svcView && !panelWide \? \(\s*<CorpTree/);
    expect(main).toContain("<div className={panelWide ? 'svi-docked' : svcView ? 'svi-main' : 'svi-col'}>");
    expect(css).toMatch(/\.svi-docked \{[^}]*grid-template-columns: minmax\(0, 1fr\) 420px;/);
  });
  it('펼친 행의 구성원은 시안 A_Corp 대로 4줄 · 나머지는 전체 보기', () => {
    expect(main).toMatch(/^const PEEK_N = 4;/m);
    expect(main).toContain('{ms.slice(0, PEEK_N).map((m) => (');
  });
  it('전역 매트릭스는 지역을 펼쳐도 정렬이 산다 — 마지막 머리 줄에 모든 열(제안 8)', () => {
    const ga = read('./svcInventory/GlobalAxis.jsx');
    expect(ga).not.toContain('sortable={!anyOpen}');
    expect(ga).not.toMatch(/rowSpan=/);
    // 마지막 머리 줄: 전역 서비스 · 등급 · 법인 · 합계 + 지역(접힘 = 단추 · 펼침 = 법인 열)
    expect(ga).toMatch(/<tr>\s*<th className="svi-stick">전역 서비스<\/th>\s*<th>등급<\/th>\s*<th className="r" title="[^"]*">법인<\/th>\s*<th className="r svi-gsum">합계<\/th>\s*\{cols\.flatMap\(/);
    // 펼친 지역의 이름 · 접기 단추는 위 줄(colSpan) — 마지막 줄의 열 수를 바꾸지 않는다
    expect(ga).toMatch(/<th key=\{g\.region\} colSpan=\{g\.corps\.length\} className="r">\s*<button type="button" className="svi-greg" aria-expanded onClick=\{\(\) => toggle\(g\.region\)\}/);
  });
  it('전역 \'목록\' 보기를 지웠다(제안 16)', () => {
    expect(main).not.toMatch(/axis === 'list'|setAxis\('list'\)/);
  });
});

describe('스타일 — 시안 색 토큰은 .svi 안에만 · 대문자 변환 없음', () => {
  it('설정 블록 클래스 · 토큰', () => {
    expect(css).toMatch(/\.svi \{[^}]*--svi-off: #5d6b85;/);
    for (const c of ['.svi-set {', '.svi-set-nav {', '.svi-set-body {', '.svi-ss {', '.svi-ss-h {', '.svi-order {', '.svi-srow {', '.svi-sform {', '.svi-ul {', '.svi-stag {']) expect(css, c).toContain(c);
  });
});

// ───────── 5축 점검 · 반증(v3.117) 수정 고정 ─────────
describe('순수 함수 — 시안 글자(5축 5-1)', () => {
  it('memberCountText: 0 인 쪽은 빼고 둘 다 0 이면 0 · 못 읽은 값은 0 으로 세지 않는다(빠진다)', async () => {
    const { memberCountText } = await import('./svcInventoryText.js');
    expect(memberCountText({ vm: 38, bm: 4 })).toBe('VM 38 · BM 4');
    expect(memberCountText({ vm: 60, bm: 0 })).toBe('VM 60');
    expect(memberCountText({ vm: 0, bm: 2 })).toBe('BM 2');
    expect(memberCountText({ vm: null, bm: '' })).toBe('0');
    expect(memberCountText({ vm: 1234 })).toBe('VM 1,234');
  });
  it('usagePairText: 둘 다 모르면 — · 일부를 못 읽었으면 ? 와 그 수(title)', async () => {
    const { usagePairText } = await import('./svcInventoryText.js');
    expect(usagePairText({ cpu: 41, mem: 63 })).toEqual({ text: '41% · 63%', partial: 0, title: '' });
    const p = usagePairText({ cpu: 41, mem: 63, unread: 2, stale: 1 });
    expect(p.text).toBe('41% · 63%?'); expect(p.partial).toBe(3); expect(p.title).toContain('3대');
    expect(usagePairText({ cpu: null, mem: '' }).text).toBe('—');
    expect(usagePairText({ cpu: null, mem: null, unread: 4 }).title).toContain('4대');
  });
  it('backupLine: 넓은 판은 실패 0 도 적고 · 좁은 판은 0 인 실패를 뺀다 · Bareos 미사용 · 원장 못 읽음은 문장', async () => {
    const { backupLine } = await import('./svcInventoryText.js');
    const meta = { used: true };
    expect(backupLine({ ok: 40, fail: 0, never: 1, none: 1 }, meta)).toBe('성공 40 · 실패 0 · 기록 없음 2');
    expect(backupLine({ ok: 40, fail: 0, never: 1, none: 1 }, meta, true)).toBe('성공 40 · 없음 2');
    expect(backupLine({ ok: 1, fail: 2, off: 1, cancel: 3 }, meta)).toBe('성공 1 · 실패 2 · 잡 꺼짐 1 · 취소 3');
    expect(backupLine({ ok: 1 }, { used: false })).toBe('해당 없음(Bareos 미사용)');
    expect(backupLine({ ok: 1 }, { used: true, unreadable: true })).toBe('모름(Bareos 원장을 못 읽음)');
  });
  it('memberSrcText · folderText · monthDayText', async () => {
    const { memberSrcText, folderText, monthDayText } = await import('./svcInventoryText.js');
    expect(memberSrcText({ src: 'pin' })).toBe('고정');
    expect(memberSrcText({ src: 'folder', folderPath: '/ERP/prod' })).toBe('폴더 /ERP/prod');
    expect(memberSrcText({ src: 'folder' })).toBe('폴더 규칙');
    expect(memberSrcText({ src: 'bmfolder', via: '랙\\A' })).toBe('물리서버 폴더 랙 › A');
    expect(memberSrcText({ src: 'scan', via: 'erp' })).toBe('스캔 라벨 erp');
    expect(memberSrcText({ src: 'tag' })).toBe('태그');
    expect(memberSrcText({ src: 'rule', via: 'erp-*' })).toBe('이름 규칙 erp-*');
    expect(memberSrcText({})).toBe('미지정');
    expect(folderText('')).toBe('(루트)');
    expect(folderText('업무\\개발')).toBe('업무 › 개발');
    expect(monthDayText(new Date(2026, 11, 15, 10).getTime())).toBe('12/15');   // 사용자 로컬 날짜
    expect(monthDayText('')).toBe('');
    expect(monthDayText(null)).toBe('');
    expect(monthDayText('없는 날짜')).toBe('');
  });
  it('svcCsvNameOf: 서비스 id 의 안전한 글자만 · 40자 · 비면 svc · 사용자 로컬 날짜 — 서버 Content-Disposition 과 같은 규칙(5축 2-2)', async () => {
    const { svcCsvNameOf } = await import('./svcInventoryText.js');
    const day = new Date(2026, 11, 21, 9);
    expect(svcCsvNameOf('s-1_A', day)).toBe('svc-inventory-s-1_A-2026-12-21.csv');
    expect(svcCsvNameOf('../"x y"', day)).toBe('svc-inventory-xy-2026-12-21.csv');
    expect(svcCsvNameOf('한글', day)).toBe('svc-inventory-svc-2026-12-21.csv');
    expect(svcCsvNameOf('a'.repeat(60), day)).toBe(`svc-inventory-${'a'.repeat(40)}-2026-12-21.csv`);
    const server = stripComments(fs.readFileSync(new URL('../../../../server/src/routes/api/svcInventory.js', import.meta.url), 'utf8'));
    expect(server).toContain("const svcTag = onlySvc ? `-${onlySvc.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40) || 'svc'}` : '';");
  });
});

describe('KPI 영향 호스트 — 못 읽은 법인은 0 이 아니다(5축 1-1)', () => {
  const corps = [
    { vcenterId: 'a', hosts: 3, folderHosts: { 업무: 2 } },
    { vcenterId: 'b', hosts: 5, stale: true, folderHosts: {} },
    { vcenterId: 'c', hosts: null, held: 'corp-pending', folderHosts: null },
  ];
  it('전체 법인: 아는 법인만 더하고 보류 · 오래됨을 partial 로', async () => {
    const { kpiHostsOf, partialText } = await import('./svcInventoryText.js');
    const r = kpiHostsOf({ type: 'all' }, corps);
    expect(r).toEqual({ applies: true, n: 8, partial: { held: 1, stale: 1 } });
    expect(partialText(r.partial)).toContain('첫 수집 전');
    expect(kpiHostsOf({ type: 'all' }, [corps[2]]).n).toBeNull();   // 모두 모르면 0 이 아니라 모름
    expect(kpiHostsOf({ type: 'all' }, []).n).toBe(0);              // 법인이 없으면 0
  });
  it('한 법인 · 폴더 · 서비스 — 보류 법인이면 모름(null) · 폴더 값이 없으면 0(그 폴더에 호스트 없음)', async () => {
    const { kpiHostsOf } = await import('./svcInventoryText.js');
    expect(kpiHostsOf({ type: 'corp', corp: 'a' }, corps).n).toBe(3);
    expect(kpiHostsOf({ type: 'corp', corp: 'c' }, corps).n).toBeNull();
    expect(kpiHostsOf({ type: 'folder', corp: 'a', path: '업무' }, corps).n).toBe(2);
    expect(kpiHostsOf({ type: 'folder', corp: 'a', path: '없음' }, corps).n).toBe(0);
    expect(kpiHostsOf({ type: 'folder', corp: 'c', path: '업무' }, corps).n).toBeNull();
    expect(kpiHostsOf({ type: 'svc', corp: 'a', id: 's1' }, corps, { stat: { hosts: 2 } }).n).toBe(2);
    expect(kpiHostsOf({ type: 'svc', corp: 'c', id: 's9' }, corps, { stat: { hosts: 0 } }).n).toBeNull();
    expect(kpiHostsOf({ type: 'un', corp: 'a' }, corps).applies).toBe(false);
    expect(kpiHostsOf({ type: 'corp', corp: 'b' }, corps).partial).toEqual({ held: 0, stale: 1 });
  });
  it('화면은 모르면 —, 부분 합이면 ? + 까닭(title) — 0 을 쓰지 않는다', () => {
    expect(main).toContain('const hk = kpiHostsOf(sel, corps, selSvc);');
    expect(main).toContain("${hk.applies ? ` · 영향 호스트 ${hk.n == null ? '—' : hk.n.toLocaleString()}${kpiPartial && hk.n != null ? '?' : ''}` : ''}");
    expect(main).not.toMatch(/sumOrNull|hostsN/);
  });
});

describe('판이 다시 그려져도 편집이 남는다(반증 1)', () => {
  it('넓은 화면 두 보기(서비스 · 정리할 것)는 같은 뼈대 — 판 자리는 하나', () => {
    expect(main.match(/'svi-docked'/g)).toHaveLength(1);   // 판 자리(클래스)는 한 곳 — 판 높이 맞춤의 선택자('.svi-docked > .svi-panel')는 따로
    expect(main.match(/\{panelWide \? drawer : null\}/g)).toHaveLength(1);
    // 판을 그리는 자리는 둘뿐 — 넓은 화면 붙는 줄 하나 · 좁은 화면 전체 판 하나(변이 N13: 보기별 자리를 다시 두면 잡는다)
    expect(main.match(/\? drawer : null/g)).toHaveLength(2);
    expect(main).toContain('{drawer && narrow && !onSettings ? drawer : null}');
    expect(main).toContain("const svcView = view !== 'todo';");
    expect(main).not.toMatch(/else if \(view === 'todo'\) \{\s*corpBody/);
  });
  it('본 화면이 서비스별 초안을 보관 · 새로 열 때와 닫힌 뒤 지운다', () => {
    expect(main).toContain('const draftsRef = useRef(new Map());');
    expect(main).toMatch(/draft=\{draftOf\(drawerSvc\.id\)\}/);
    expect(main).toContain("if (attrFor !== s.id) draftsRef.current.delete(s.id);");
    expect(main).toMatch(/const p = prevAttrRef\.current; if \(p && p !== attrFor\) draftsRef\.current\.delete\(p\);/);
  });
  it('렌더: 초안이 편집 중이면 고치던 값으로 · 초안이 읽기면 editKey 가 있어도 읽기 상태로(저장 뒤 다시 편집으로 열리지 않게)', async () => {
    const React = (await import('react')).default;
    const { renderToStaticMarkup } = await import('react-dom/server');
    const SvcDrawer = (await import('./svcInventory/SvcDrawer.jsx')).default;
    const s = { id: 's1', name: 'ERP', corp: 'vc-a', tier: 2, owner: '', note: '', path: '', globalId: '', stat: { n: { total: 3, vm: 3, bm: 0 }, src: {}, usage: {}, backup: {} } };
    const d = { corps: [{ vcenterId: 'vc-a', writable: true }], meta: {}, global: { globals: [] } };
    const props = { s, d, tab: 'attr', setTab: () => {}, writable: true, op: async () => null, busy: false, folderOptions: [], loadedAt: 0, corpName: (x) => x, onClose: () => {}, onDeleted: () => {}, onPin: null, reloadKey: 0, editKey: 1 };
    const v = { tier: '2', owner: '', note: '', path: '', globalId: '', name: 'ERP-고침' };
    const editing = renderToStaticMarkup(React.createElement(SvcDrawer, { ...props, draft: { editing: true, editKey: 1, v, base: { ...v, name: 'ERP' } } }));
    expect(editing).toContain('value="ERP-고침"');
    const readBack = renderToStaticMarkup(React.createElement(SvcDrawer, { ...props, draft: { editing: false, editKey: 1 } }));
    expect(readBack).not.toContain('aria-label="서비스 이름"');
    const fresh = renderToStaticMarkup(React.createElement(SvcDrawer, { ...props, draft: {} }));
    expect(fresh).toContain('value="ERP"');   // 새로 연 판은 행 '편집'(editKey 1)으로 편집 상태 · 지금 값
  });
  it('정리할 것의 \'전체 법인\' — 판의 확인에서 머물면 보기도 그대로', () => {
    expect(main).toMatch(/if \(attrFor && !keepPanel && !panelLeaveOk\(\)\) return false;/);
    expect(main.match(/if \(onTreeSel\(\{ type: 'all' \}\)\) setView\('svc'\);/g)).toHaveLength(2);
    expect(main).not.toMatch(/onTreeSel\(\{ type: 'all' \}\); setView\('svc'\)/);
  });
});

describe('판 밖 이동 · 기록 칸 · Esc(반증 2 · 3 · 8 · 5축 4-3 · 4-4)', () => {
  it('뿌리의 링크 가로채기: 이 도구 안 해시 링크는 판의 확인을 먼저 · 물은 이동은 해시 듣기가 다시 묻지 않게 적어 둔다', () => {
    expect(main).toContain('<div ref={rootRef} className={`svi${narrow ? \' narrow\' : \'\'}`} onClickCapture={onLinkCapture}>');
    const g = main.slice(main.indexOf('const onLinkCapture = (e) => {'), main.indexOf('onClickCapture={onLinkCapture}'));
    expect(g).toMatch(/if \(!panelLeaveOk\(\)\) \{ e\.preventDefault\(\); e\.stopPropagation\(\); return; \}/);
    expect(g).toContain("a.getAttribute('data-svi-nav') === 'own'");
    expect(g).not.toContain('window.location.replace');
    expect(g).toContain('approvedHashRef.current = new URL(href, window.location.href).hash;');
    expect(read('./svcInventory/SvcDrawer.jsx')).toMatch(/<a href=\{svcInvHashOf\(\)\} data-svi-nav="own" onClick=/);
    expect(main).toContain("onClick={() => { if (panelLeaveOk()) onBack(); }}>특수 기능</button>");
  });
  it('해시 듣기: 판이 바뀌는 이동(뒤로 · 앞으로 · 설정)은 저장 안 한 편집을 묻고, 머물면 판 주소를 다시 넣는다 · 링크에서 물은 이동은 다시 묻지 않는다', () => {
    const h = main.slice(main.indexOf('    const on = () => {\n      const h = window.location.hash;'), main.indexOf("window.addEventListener('hashchange', on);"));
    expect(h.length).toBeGreaterThan(500);
    expect(h).toContain('if (!isUnderBase(h, SVCINV_BASE)) return;');   // 다른 도구로 가는 이동은 묻지 않는다(거짓 확인창 금지 — 반증 2 결함 2)
    expect(h).toMatch(/const approved = approvedHashRef\.current && approvedHashRef\.current === h;\s*approvedHashRef\.current = '';/);
    expect(h).toMatch(/const next = r\.view === 'main' \? \(r\.panel \|\| ''\) : '';/);
    // 판정은 코어 하나(panelNavStep) — 떠나기 직전 자리 · 이 화면이 부른 뒤로 가기 표지는 한 번 읽고 지운다
    expect(h).toMatch(/const trav = travRef\.current && travRef\.current\.hash === h \? travRef\.current : null;\s*travRef\.current = null;/);
    expect(h).toMatch(/const ownBack = backPendingRef\.current;\s*backPendingRef\.current = false;/);
    expect(h).toContain("if (panelNavStep({ cur, next, approved, ownBack, leaveOk: closeRef.current }) === 'stay') {");
    // 머물기: 떠나온 판 칸으로 되돌아간다(내비게이션 API 가 그 칸을 줄 때 — 반증 7 결함 2) · 모르면 판 주소를 다시 넣고 그 칸을 manual 로 ·
    //   브라우저가 굴린 자리를 되돌린 뒤 끝낸다(판 상태를 바꾸지 않는다). 판을 닫으며 부른 뒤로 가기(ownBack)는 되돌아가지 않는다(목록 칸 위에 넣는 것이 맞다).
    const stay = h.slice(h.indexOf("=== 'stay') {"), h.indexOf('routeRef.current = r;'));
    expect(stay).toContain('const want = svcInvPanelHashOf(cur);');
    //   되돌아가기는 칸의 key 로(순번 차이로 가면 그 사이 끼어든 이동만큼 엉뚱한 칸) · 비동기라 표지(token)를 세우고 · 가지 못하면(약속 거절) 표지가 아직
    //   이 건의 것일 때만 옛 방식으로 정리한다(표지가 남아 주소 동기화가 멈추지 않게).
    expect(stay).toContain('const from = ownBack ? null : navFromRef.current;');
    expect(stay).toContain('const going = from && stayReturnOk(from, navIndexNow(), want) ? navTraverseTo(from.key) : null;');
    expect(stay).toMatch(/if \(going\) \{\s*let y = null; try \{ y = trav \? trav\.y : window\.scrollY; \} catch \{ y = null; \}\s*const token = \{ want, y \};\s*stayGoRef\.current = token;\s*going\.then\(null, \(\) => \{ if \(stayGoRef\.current === token\) \{ stayGoRef\.current = null; pushPanelUrl\(attrRef\.current\); \} \}\);\s*\} else pushPanelUrl\(cur\);\s*if \(trav\) \{ try \{ window\.scrollTo\(0, trav\.y\); \}[^]*routeRef\.current = keep;\s*setRoute\(keep\);\s*return;/);
    expect(stay).not.toContain('setAttrFor');
    expect(main).not.toMatch(/window\.history\.go\(/);
    // 옛 방식(지금 칸 위에 판 주소를 다시 넣기) — 그 칸을 manual 로 · 판이 없으면(그 사이 닫힘) 본 화면 주소
    const push = main.slice(main.indexOf('const pushPanelUrl = (id) => {'), main.indexOf('    const on = () => {\n      const h = window.location.hash;'));
    expect(push).toMatch(/const a = id \|\| '';\s*try \{ window\.history\.pushState\(a \? \{ sviPanel: 1 \} : null, '', svcInvPanelHashOf\(a\)\); \}[^]*setScrollRestore\('main'\);\s*routeRef\.current = \{ view: 'main', section: '', corp: '', panel: a \};/);
    expect(main.match(/pushPanelUrl\(/g)).toHaveLength(2);
    // 되돌아온 도착: 표지를 한 번 읽고 지운 뒤, 그 판 주소일 때만 칸의 방식을 맞추고 — 판이 그대로면 보던 자리로, 그 사이 판이 닫혔거나 바뀌었으면
    //   주소를 판 상태에 맞춘다(그냥 끝내면 주소는 판인데 화면에 판이 없다). 판정 · 판 상태에는 닿지 않는다. 다른 주소면 평소대로.
    const arrive = h.slice(0, h.indexOf('if (!isUnderBase(h, SVCINV_BASE)) return;'));
    expect(arrive).toMatch(/const sg = stayGoRef\.current;\s*stayGoRef\.current = null;\s*if \(sg && h === sg\.want\) \{\s*travRef\.current = null;\s*setScrollRestore\('main'\);\s*if \(attrRef\.current === routeRef\.current\.panel\) \{ if \(sg\.y != null\) \{ try \{ window\.scrollTo\(0, sg\.y\); \}[^]*\} \}\s*else syncPanelUrl\(attrRef\.current\);\s*return;\s*\}/);
    expect(arrive).not.toMatch(/setAttrFor|setRoute|panelNavStep/);
    // 떠나온 칸은 내비게이션 API 가 적는다(적기만 — 쓰는 곳은 머물기 한 곳). 없는 브라우저는 등록하지 않는다
    expect(main).toMatch(/const nav = navApi\(\);\s*const onEntry = \(e\) => \{ navFromRef\.current = navFromOf\(e, nav\); \};/);
    expect(main.match(/navFromRef\.current/g)).toHaveLength(2);
    expect(main.match(/stayGoRef\.current/g)).toHaveLength(7);   // 세움 1 · 도착 읽기 · 지움 2 · 실패 정리 2 · 동기화 미룸 1 · 떠날 때 내림 1
    expect(fnBody(main, 'navApi')).toContain("try { const n = window.navigation; return n && typeof n.addEventListener === 'function' && n.currentEntry ? n : null; } catch { return null; }");
    expect(fnBody(main, 'navIndexNow')).toContain('try { const i = navApi()?.currentEntry?.index; return Number.isInteger(i) ? i : -1; } catch { return -1; }');
    const nf = fnBody(main, 'navFromOf');
    expect(nf).toContain('if (!from || !nav || !nav.currentEntry) return null;');
    expect(nf).toContain('return { from: from.index, at: nav.currentEntry.index, hash: new URL(from.url).hash, key: from.key };');
    const nt = fnBody(main, 'navTraverseTo');
    expect(nt).toContain("if (!nav || typeof nav.traverseTo !== 'function') return null;");
    expect(nt).toContain('const res = nav.traverseTo(key);');
    expect(nt).toContain("if (!res || !res.committed || typeof res.committed.then !== 'function') return null;");
    expect(nt).toContain("if (res.finished && typeof res.finished.then === 'function') res.finished.then(null, () => {});");
    expect(nt).toContain('return res.committed;');
    // 판을 닫는 뒤로 가기는 부르기 직전에 표지를 세운다(실패하면 내린다)
    expect(main).toContain('else { backPendingRef.current = true; window.history.back(); }');
    expect(main).toContain('} catch { backPendingRef.current = false;');
    expect(h).toMatch(/if \(next !== cur\) \{ if \(viewChange\) scrollPlanRef\.current = null; else planScroll\(cur, next\); setAttrFor\(next\); setPin\(null\); \}/);   // 판이 바뀌면 판에서 연 고정 창도 닫는다(반증 3 결함 3)
  });
  it('머물기에서 떠나온 판 칸으로 되돌아가도 되는가(stayReturnOk) — 떠나온 칸이 지금 판의 칸 · 지금 칸의 기록 · 그 칸이 남아 있을 때만(아니면 옛 방식)(반증 7 결함 2)', () => {
    const P = '#/tools/svc-inventory/svc/s1';
    const ok = (nf, cur, want = P) => stayReturnOk(nf, cur, want);
    expect(ok({ from: 5, at: 6, hash: P, key: 'k5' }, 6)).toBe(true);    // 주소 입력 · 앞으로
    expect(ok({ from: 5, at: 4, hash: P, key: 'k5' }, 4)).toBe(true);    // 뒤로
    expect(ok({ from: 3, at: 7, hash: P, key: 'k3' }, 7)).toBe(true);    // 여러 칸 건너뛴 이동도
    expect(ok({ from: 7, at: 2, hash: P, key: 'k7' }, 2)).toBe(true);
    expect(ok({ from: 0, at: 1, hash: P, key: 'k0' }, 1)).toBe(true);    // 순번 0 은 있는 칸이다
    expect(ok(null, 6)).toBe(false);                                     // 내비게이션 API 없음
    expect(ok(undefined, 6)).toBe(false);
    expect(ok({ from: -1, at: 6, hash: P, key: 'k' }, 6)).toBe(false);   // 떠나온 칸이 사라짐(바꿔 쓴 칸)
    expect(ok({ from: 5, at: -1, hash: P, key: 'k' }, -1)).toBe(false);
    expect(ok({ from: 5, at: 6, hash: P, key: 'k' }, 7)).toBe(false);    // 그 기록이 지금 칸의 것이 아님(다른 이동의 것)
    expect(ok({ from: 5, at: 6, hash: P, key: 'k' }, -1)).toBe(false);
    expect(ok({ from: 5, at: 6, hash: P, key: 'k' }, undefined)).toBe(false);
    expect(ok({ from: 6, at: 6, hash: P, key: 'k' }, 6)).toBe(false);    // 같은 칸
    expect(ok({ from: 5, at: 6, hash: '#/tools/svc-inventory/svc/s2', key: 'k' }, 6)).toBe(false);   // 떠나온 칸이 지금 판의 칸이 아님
    expect(ok({ from: 5, at: 6, hash: '#/tools/svc-inventory/settings', key: 'k' }, 6)).toBe(false);
    expect(ok({ from: 5, at: 6, hash: P, key: 'k' }, 6, '')).toBe(false);
    expect(ok({ from: 5, at: 6, hash: '', key: 'k' }, 6, '')).toBe(false);   // 판 주소가 비면(판 없음) 떠나온 칸 주소가 같아도 되돌아가지 않는다
    expect(stayReturnOk({ from: 5, at: 6, key: 'k' }, 6, undefined)).toBe(false);
    expect(ok({ from: 5, at: 6, key: 'k' }, 6)).toBe(false);
    expect(ok({ from: '5', at: 6, hash: P, key: 'k' }, 6)).toBe(false);   // 수가 아닌 순번은 믿지 않는다
    expect(ok({ from: 5.5, at: 6, hash: P, key: 'k' }, 6)).toBe(false);
    expect(ok({ from: 5, at: '6', hash: P, key: 'k' }, 6)).toBe(false);
    expect(ok({ from: 5, at: 6, hash: P }, 6)).toBe(false);              // key 를 모르면 갈 수 없다
    expect(ok({ from: 5, at: 6, hash: P, key: '' }, 6)).toBe(false);
    expect(ok({ from: 5, at: 6, hash: P, key: 5 }, 6)).toBe(false);
    expect(ok({ from: 5, at: 6, hash: P, key: null }, 6)).toBe(false);
  });
  it('해시 듣기의 판 이동 판정 코어(panelNavStep) — 묻기는 필요할 때만 · 이 화면이 부른 뒤로 가기보다 먼저 다시 연 판은 묻지 않고 지킨다(반증 6 결함 C)', () => {
    let asked = 0;
    const ok = () => { asked++; return true; }; const no = () => { asked++; return false; };
    const k = (x) => panelNavStep(x);
    expect(k({ cur: '', next: 'A', leaveOk: no })).toBe('go');                 // 열린 판 없음
    expect(k({ cur: 'A', next: 'A', leaveOk: no })).toBe('go');                // 같은 판
    expect(asked).toBe(0);                                                     // 물을 일이 없으면 묻지 않는다(거짓 확인창 금지)
    expect(k({ cur: 'A', next: '', leaveOk: ok })).toBe('go');
    expect(k({ cur: 'A', next: 'B', leaveOk: no })).toBe('stay');              // 저장 안 한 편집 — 거절
    expect(asked).toBe(2);
    expect(k({ cur: 'A', next: '', approved: true, leaveOk: no })).toBe('go'); // 링크에서 이미 물음 — 다시 묻지 않는다
    expect(asked).toBe(2);
    expect(k({ cur: 'A', next: '', ownBack: true, leaveOk: ok })).toBe('stay'); // 닫으며 부른 뒤로 가기가 늦게 도착 — 다시 연 판을 지킨다 · 묻지 않는다
    expect(k({ cur: 'A', next: 'B', ownBack: true, approved: true })).toBe('stay');
    expect(asked).toBe(2);
    expect(k({ cur: '', next: '', ownBack: true, leaveOk: no })).toBe('go');   // 평소의 닫기(다시 열지 않음) — 그대로 닫힌다
    expect(k({ cur: 'A', next: '' })).toBe('go');                              // 판이 확인 함수를 아직 건네지 않았으면 막지 않는다
    expect(k({ cur: 'A', next: '', leaveOk: null })).toBe('go');
    expect(k()).toBe('go');
  });
  it('스크롤은 이 화면이 정한다 — 본 화면 칸만 scrollRestoration manual · 설정 칸은 auto · 떠나면 늘 auto(반증 3 · 4 구조 교체 · 반증 5 결함 1 · 반증 6 결함 B)', () => {
    // 맡는 범위 = 본 화면 칸(목록 · 판). 설정 칸까지 manual 이면 설정에서 굴린 자리로 뒤로 돌아오던 옛 동작(v3.113)을 잃는다
    expect(fnBody(main, 'setScrollRestore')).toContain("window.history.scrollRestoration = view === 'main' ? 'manual' : 'auto';");
    expect(main).toMatch(/useEffect\(\(\) => \{\s*setScrollRestore\(routeRef\.current\.view\);/);
    expect(main).toMatch(/routeRef\.current = r;\s*setRoute\(r\);\s*setScrollRestore\(r\.view\);/);   // 칸의 방식은 그 칸에 있을 때만 바꿀 수 있다 — 도착할 때마다
    expect(main).toMatch(/return \(\) => \{ try \{ window\.history\.scrollRestoration = 'auto'; \}/);
    // 들어올 때 지금 칸의 값을 읽어 되돌리지 않는다 — 다시 들어온 칸은 이 화면이 남긴 manual 이라 다른 도구 칸으로 샜다
    expect(main).not.toMatch(/=\s*window\.history\.scrollRestoration/);
    // 포탈에서 이 값을 바꾸는 곳은 이 화면뿐이다(그래서 떠날 때 'auto' 가 곧 원래 값) — 새로 바꾸는 곳이 생기면 이 되돌림을 다시 설계할 것
    const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]));
    const root = new URL('../../', import.meta.url).pathname.replace(/\/$/, '');
    const setters = walk(root).filter((f) => /\.(jsx?|tsx?)$/.test(f) && !/\.test\./.test(f))
      .filter((f) => /scrollRestoration\s*=(?!=)/.test(stripComments(fs.readFileSync(f, 'utf8'))))
      .map((f) => f.slice(root.length + 1));
    expect(setters).toEqual(['views/tools/SvcInventory.jsx']);
  });
  it('판이 바뀌기 직전에 스크롤 계획을 적고 판이 그려진 직후(그리기 전) 한 번 쓴다 — 누른 곳 · 해시 듣기(확인창 뒤) · 삭제는 지운 행을 빼고', () => {
    // 계획을 적는 곳: 열기(openDrawer) · ✕/Esc/←(onClose) · 삭제(onDeleted — 지운 행 제외) · 주소(해시 듣기 — 확인창 뒤)
    const open = main.slice(main.indexOf('const openDrawer = (s, tab = \'\') => {'), main.indexOf('const editLabel = '));
    expect(open).toMatch(/planScroll\(attrFor, s\.id\);\s*setAttrFor\(s\.id\);/);
    expect(open.indexOf('planScroll(')).toBeGreaterThan(open.indexOf('panelLeaveOk()'));   // 머물기를 고르면 계획도 없다
    expect(main).toContain("onDeleted={(id, corp) => { deletedRef.current = id; if (attrRef.current === id) planScroll(id, '', id);");
    // 계획: 판정 코어 → 기준 행 · 맨 위 · 목록 자리. 좁은 화면 목록 자리는 열 때 적고 닫을 때 한 번 쓴다
    const plan = main.slice(main.indexOf('const planScroll = (cur, next, exceptId = \'\') => {'), main.indexOf('useLayoutEffect(() => {'));
    expect(plan).toContain('const k = scrollPlanKind(cur, next, narrowRef.current);');
    expect(plan).toContain("if (k.list === 'save') listYRef.current = window.scrollY;");
    expect(plan).toMatch(/const listY = listYRef\.current;\s*if \(k\.list === 'take' \|\| k\.list === 'drop'\) listYRef\.current = null;/);
    expect(plan).toContain("if (k.kind === 'anchor') p = scrollAnchorOf(k.prefer, exceptId);");
    expect(plan).toContain("else if (k.kind === 'top') p = { id: '', top: 0, y: 0 };");
    // 좁은 닫기: 적은 목록 자리 · 없으면 닫는 서비스 카드를 상단 바 아래에(지운 서비스는 고르지 않는다 → 맨 위)
    expect(plan).toContain("else if (k.kind === 'list') p = listY != null ? { id: '', top: 0, y: listY } : { id: k.prefer === exceptId ? '' : k.prefer, top: topBarH() + 8, y: 0 };");
    expect(plan).toContain("scrollPlanRef.current = p ? { ...p, for: next || '', at: Date.now() } : null;");
    // 쓰기: 그 판으로 바뀐 그리기에서만 · 1초 넘은 계획은 버린다 · 한 번 쓰면 지운다
    expect(main).toMatch(/useLayoutEffect\(\(\) => \{\s*const p = scrollPlanRef\.current; scrollPlanRef\.current = null;\s*if \(p && p\.for === attrFor && Date\.now\(\) - p\.at < 1000\) applyScrollPlan\(p\);\s*\}, \[attrFor\]\);/);
    // 기준 행: 본 표 서비스 행(data-sid) · 연/닫는 행이 보이면 그 행 · 아니면 처음 보이는 행 · 지우는 행 제외 · 행이 없으면 자리(픽셀)
    expect(main).toContain("const ANCHOR_ROWS = '.svi table.svi-t tbody tr.svi-row[data-sid]';");
    expect(main).toMatch(/<tr className=\{`svi-row\$\{on \? ' on' : ''\}\$\{s\.unassigned \? ' un' : ''\}`\} data-sid=\{s\.id\}/);
    const anc = fnBody(main, 'scrollAnchorOf'); const app = fnBody(main, 'applyScrollPlan');
    expect(anc).toContain('if (prefer && prefer !== exceptId) {');
    expect(anc).toContain('if (r && seen(r)) return { id: prefer, top: r.top, y };');
    expect(anc).toContain('if (!id || id === exceptId) continue;');
    // 보이는 몫이 글 한 줄(19px)보다 적은 행은 기준으로 삼지 않는다 — 판을 여닫을 때 행 높이가 17 ~ 18px 달라져 그 행이 바 밑으로 사라진다(반증 7 결함 1)
    expect(main).toContain('const ANCHOR_MIN_SEEN = 19;');
    expect(anc).toContain('const seen = (r) => r.bottom > top0 + ANCHOR_MIN_SEEN && r.top < window.innerHeight - 8;');
    expect(anc).not.toMatch(/top0 \+ \d/);
    expect(main).toContain("const ANCHOR_CARDS = '.svi .svi-cards .svi-card[data-sid]';");
    // 셸 치수는 :root 가 아니라 .app-body 에 있다 — 도구 뿌리에서 상속으로 읽는다(:root 에서 읽으면 늘 기본값 — 좁은 화면 상단 바 95px 를 56 으로 봤다 · 반증 6 결함 A)
    const shell = fnBody(main, 'shellPx');
    expect(shell).toContain("const el = document.querySelector('.svi') || document.querySelector('.app-body') || document.documentElement;");
    expect(shell).toContain('return Number.isFinite(v) && v > 0 ? v : fallback;');
    expect(main).toContain("const topBarH = () => shellPx('--topbar-h', 56);");
    expect(main).not.toMatch(/getComputedStyle\(document\.documentElement\)\.getPropertyValue\('--(?:topbar|statusbar)-h'\)/);
    expect(read('../../App.jsx')).toMatch(/<div className="app-body" style=\{\{ '--topbar-h': `\$\{shellH\.top\}px`, '--statusbar-h': `\$\{shellH\.bottom\}px` \}\}>/);
    expect(app).toContain("[...document.querySelectorAll(`${ANCHOR_ROWS}, ${ANCHOR_CARDS}`)].find((x) => x.getAttribute('data-sid') === p.id)");
    const card = fnBody(main, 'ServiceCard');
    expect(card).toContain('<div className="svi-card un" data-sid={s.id} ');
    expect(card).toContain("<div className={`svi-card${on ? ' on' : ''}`} data-sid={s.id} ");
    expect(app).toContain('if (tr) window.scrollBy(0, tr.getBoundingClientRect().top - p.top);');
    expect(app).toContain('else window.scrollTo(0, p.y);');
  });
  it('스크롤 계획 판정 코어(scrollPlanKind) — 넓은 화면 열기 · 닫기는 기준 행, 판 바꾸기는 그대로 · 좁은 화면은 맨 위 / 목록 자리', () => {
    const k = (c, n, nw) => { const x = scrollPlanKind(c, n, nw); return `${x.kind}|${x.prefer}|${x.list}`; };
    expect(k('', '', false)).toBe('none||keep');
    expect(k('A', 'A', true)).toBe('none||keep');
    expect(k('', 'A', false)).toBe('anchor|A|drop');    // 열기 — 연 서비스 행을 먼저 · 넓은 화면은 좁은 화면이 적은 목록 자리를 버린다(반증 5 결함 3)
    expect(k('A', '', false)).toBe('anchor|A|drop');    // 닫기 — 닫는 서비스 행을 먼저
    expect(k('A', 'B', false)).toBe('none||drop');      // 판 바꾸기 — 붙은 판 폭이 같다
    expect(k('', 'A', true)).toBe('top||save');         // 좁은: 목록에서 열기 — 목록 자리를 적고 맨 위
    expect(k('A', 'B', true)).toBe('top||keep');        // 좁은: 판 바꾸기 — 목록 자리는 그대로
    expect(k('A', '', true)).toBe('list|A|take');       // 좁은: 닫기 — 목록 자리로(쓰고 지운다) · 없으면 닫는 서비스 카드
    expect(k(null, undefined, false)).toBe('none||keep');
  });
  it('붙은 판의 높이는 판의 지금 위치부터 상태 줄 위까지(반증 4 — 3차 결함 9 철회) · 스크롤 · 창 크기 · 위쪽 내용이 바뀌면 다시 잰다', () => {
    const fit = main.slice(main.indexOf('const rootRef = useRef(null);'), main.indexOf('const deletedRef = useRef'));
    expect(fit).toContain("if (!attrFor || narrow) return undefined;");
    expect(fit).toContain("rootRef.current.querySelector('.svi-docked > .svi-panel')");
    expect(fit).toContain('Math.max(240, Math.floor(window.innerHeight - sb - 8 - Math.max(0, p.getBoundingClientRect().top)))');
    expect(fit).toContain("const sb = shellPx('--statusbar-h', 34);");
    expect(fit).toContain("window.addEventListener('scroll', on, { passive: true });");
    expect(fit).toContain("window.addEventListener('resize', on);");
    expect(fit).toContain('ro = new ResizeObserver(on);');
    // 뿌리와 본문(main) 둘 다 — 도구 위 알림 띠는 뿌리 크기를 바꾸지 않고 위치만 민다(반증 5 결함 4)
    expect(fit).toContain("if (rootRef.current) { ro.observe(rootRef.current); const host = rootRef.current.closest('main') || rootRef.current.parentElement; if (host) ro.observe(host); }");
    expect(fit).toContain("if (el) el.style.maxHeight = '';");
    expect(fit).toMatch(/\}, \[attrFor, narrow\]\);/);
    expect(main).toContain('<div ref={rootRef} className={`svi${narrow ? \' narrow\' : \'\'}`} onClickCapture={onLinkCapture}>');
  });
  it('서비스별 축을 저장한 사람에게 판 주소가 오면 법인별로 보인다(판은 법인별에만 붙는다 · 저장한 축은 그대로 — 반증 4 결함 6)', () => {
    expect(main).toContain("const axisShown = attrFor && !narrow && axis === 'svc' ? 'corp' : axis;");
    expect(main).toContain("{axisShown === 'svc' ? (");
    expect(main).toContain("{axisShown === 'corp' && view === 'svc' ? strip : null}");
    expect(main).toContain("aria-pressed={axisShown === 'svc'}");
    expect(main).toContain("aria-pressed={axisShown === 'corp'}");
    const sa = main.slice(main.indexOf('const setAxis = (a) => {'), main.indexOf('const op = useCallback('));
    expect(sa).toContain('if (a === axisShown && a === axis) return;');
    expect(sa).toContain('if (a === axisShown) { setAxisState(a); save(); return; }');   // 판 때문에 법인별로 보이던 중 '법인별' — 판을 닫지 않는다
    expect(sa).toContain("if (!panelLeaveOk()) return; setAxisState(a); setAttrFor(''); save();");
    expect(main).not.toMatch(/\{axis === '(svc|corp)'/);
  });
  it('보던 서비스가 목록에서 사라지면 판을 닫고 알린다 — 다른 문구가 있으면 지우지 않고 뒤에 붙인다(반증 2 결함 6) · 이 화면이 지운 경우는 알리지 않는다', () => {
    expect(main).toContain('const vanished = !!(attrFor && d && !services.some((x) => x.id === attrFor));');
    expect(main).not.toMatch(/setNote\(\(cur\) => cur \|\| /);
    expect(main).toMatch(/setNote\(\(cur\) => \(cur && cur\.text \? \(cur\.text\.includes\(msg\) \? cur : \{ \.\.\.cur, ok: false, warn: cur\.ok \? true : cur\.warn, text: `\$\{cur\.text\} \$\{msg\}` \}\)/);   // 같은 까닭은 한 번만(반증 3 결함 4)
    expect(main).toMatch(/onDeleted=\{\(id, corp\) => \{ deletedRef\.current = id;/);
  });
  it('Esc: 판 밖 입력 칸 · 메뉴 안의 Esc 는 건드리지 않는다 · 메뉴는 Esc 를 먹는다(preventDefault)', () => {
    const drawer = read('./svcInventory/SvcDrawer.jsx');
    expect(drawer).toContain('const inPanel = !!(a && rootRef.current && rootRef.current.contains(a));');
    expect(drawer).toMatch(/if \(!inPanel && a && typeof a\.matches === 'function' && a\.matches\('input, textarea, select/);
    expect(read('./svcInventory/parts.jsx')).toContain("const esc = (e) => { if (e.key === 'Escape') { e.preventDefault(); setOpen(false);");
  });
});

describe('배치 · 정렬(반증 4 · 5 · 6 · 7 · 5축 4-1 · 4-2 · 4-8)', () => {
  it('본 표 · 매트릭스 행의 칸은 컴포넌트가 아니라 td — STable 정렬이 칸 값을 읽는다', () => {
    const ga = read('./svcInventory/GlobalAxis.jsx');
    expect(ga).not.toMatch(/<MatrixCell|<RegionCell|function MatrixCell|function RegionCell/);
    expect(ga).toContain('matrixCellOf(c.vcenterId, { c: cells[g.id]?.[c.vcenterId], faultsOn, mode })');
    expect(main).not.toMatch(/<ServiceRow\b|function ServiceRow\b/);
    expect(main).toMatch(/<React\.Fragment key=\{s\.id\}>\{serviceRowOf\(/);
  });
  it('행은 키보드로도 누른다(pressable)', () => {
    expect(fnBody(main, 'serviceRowOf')).toContain('{...pressable(onClick)}');
  });
  it('매트릭스 위 머리 줄의 붙박이는 첫 칸 폭만', () => {
    const ga = read('./svcInventory/GlobalAxis.jsx');
    expect(ga).toMatch(/<th className="svi-stick" aria-hidden="true" \/>\s*<th colSpan=\{3\} aria-hidden="true" \/>/);
    expect(ga).not.toContain('<th colSpan={4} className="svi-stick"');
  });
  it('붙은 판은 화면에 붙어 따라온다(sticky · 보이는 높이 안 · 넘치면 판 안 스크롤)', () => {
    expect(css).toMatch(/\.svi-docked > \.svi-panel \{ position: sticky; top: calc\(var\(--topbar-h, 56px\) \+ 8px\); max-height: calc\(100vh - [^;]+\); overflow: hidden; \}/);
  });
  it('판이 열리면 본 표 최소 폭을 줄이고 · 판 안 구성원 표는 판 폭에 맞춘다', () => {
    expect(main).toContain('<STable className="svi-t" minWidth={drawerSvc && !narrow ? 680 : 760}>');
    const parts = read('./svcInventory/parts.jsx');
    expect(parts).toContain('minWidth={compact ? 330 : (selectable ? 820 : 780)');
    expect(parts).toContain('minWidth={compact ? 330 : 680 + (corpName ? 80 : 0)}');
  });
  it('판이 붙으면 정리할 것의 넓은 표(미지정 · 매핑 안 된 값 · 드리프트)도 최소 폭을 줄인다 · 판 안 구성원은 카드 틀을 겹치지 않고 이름 칸은 줄을 바꾼다', () => {
    expect(main).toContain('docked={!!drawerSvc && !narrow}');
    expect(queues).toContain('tw: docked ? 680 : 760');
    expect(queues.match(/<STable className="svi-t" minWidth=\{tw\}>/g)).toHaveLength(3);
    expect(queues).not.toContain('minWidth={760}');
    const parts = read('./svcInventory/parts.jsx');
    expect(parts.match(/<div className=\{compact \? 'svi-mp' : 'card'\} style=\{\{ minWidth: 0 \}\}>/g)).toHaveLength(2);
    expect(parts).toContain("style={compact ? WRAP_CELL : undefined}");
    expect(css).toMatch(/\.svi-mp \{[^}]*min-width: 0;/);
  });
  it('등록 해제 법인 서비스의 전역 연결 단추는 열지 않는다(5축 2-1)', () => {
    expect(settings).toContain('const can = fleet && writableOf(u.corp) && !orphan;');
  });
  it('옛 .svcinv-* 배치 · 설정 규칙은 지웠다 · 남은 것은 쓰는 것만(5축 5-2)', () => {
    for (const dead of ['.svcinv-layout', '.svcinv-tree-box', '.svcinv-set', '.svcinv-linkbtn', '.svcinv-abtn', '.svcinv-stick']) expect(css).not.toContain(dead);
    for (const kept of ['.svcinv-tn', '.svcinv-more', '.svcinv-a', 'table.svcinv-t thead th']) expect(css).toContain(kept);
    const parts = read('./svcInventory/parts.jsx');
    expect(parts).not.toMatch(/export function (MemberCount|TierBadge|FaultCell|SrcCell)\(/);
  });
});

describe('반증 2 — 판 주소 · 보류 판정 · 동작 열 · 판 머리 · 매트릭스 정렬', () => {
  it('주소 해석: …/svc/<id> 는 판 · 인코딩을 풀고 · 깨진 인코딩은 판 없음 · 다른 주소는 판 없음', () => {
    expect(svcInvRouteOf('#/tools/svc-inventory')).toEqual({ view: 'main', section: '', corp: '', panel: '' });
    expect(svcInvRouteOf('#/tools/svc-inventory/svc/s-1').panel).toBe('s-1');
    expect(svcInvRouteOf('#/tools/svc-inventory/svc/a%2Fb%20c').panel).toBe('a/b c');
    expect(svcInvRouteOf('#/tools/svc-inventory/svc/%E0%A4%A').panel).toBe('');
    expect(svcInvRouteOf('#/tools/svc-inventory/svc').panel).toBe('');
    expect(svcInvRouteOf('#/tools/other/svc/s-1').panel).toBe('');
    expect(svcInvRouteOf('#/tools/svc-inventory/settings/rules').panel).toBeUndefined();   // 설정에는 판이 없다
    for (const id of ['s-1', 'a/b', '서비스 1', 'x%y']) expect(svcInvRouteOf(svcInvPanelHashOf(id)).panel).toBe(id);
    expect(svcInvPanelHashOf('')).toBe('#/tools/svc-inventory');
    expect(svcInvPanelHashOf('\ud800')).toBe('#/tools/svc-inventory');   // 인코딩할 수 없는 id 는 본 화면 주소(던지지 않는다)
  });
  it('panelUrlStep: 연다 = push(주소에 판 없음) · replace(다른 판) / 닫는다 = back(이 화면이 넣은 칸) · replace(딥링크)', () => {
    expect(panelUrlStep('', '', false).kind).toBe('none');
    expect(panelUrlStep('a', 'a', true).kind).toBe('none');
    expect(panelUrlStep('', 'a', false)).toEqual({ kind: 'push', hash: '#/tools/svc-inventory/svc/a' });
    expect(panelUrlStep('a', 'b', true)).toEqual({ kind: 'replace', hash: '#/tools/svc-inventory/svc/b' });
    expect(panelUrlStep('a', '', true)).toEqual({ kind: 'back', hash: '' });
    expect(panelUrlStep('a', '', false)).toEqual({ kind: 'replace', hash: '#/tools/svc-inventory' });
    expect(panelUrlStep(undefined, '', false).kind).toBe('none');
  });
  it('기록 흉내: 열고 · 바꾸고 · 닫으면 기록에 죽은 칸이 남지 않는다 · 딥링크로 연 판을 닫아도 뒤로 가기 한 번에 이전 화면', () => {
    // 기록 칸 [주소, sviPanel] 과 현재 위치 — 판정 코어만으로 한 차례를 돌린다
    const sim = (startHash, startState) => {
      const st = { stack: [['#/tools', null], [startHash, startState]], at: 1 };
      const cur = () => st.stack[st.at];
      const panelOf = () => svcInvRouteOf(cur()[0]).panel || '';
      const apply = (want) => {
        const step = panelUrlStep(panelOf(), want, !!(cur()[1] && cur()[1].sviPanel));
        if (step.kind === 'push') { st.stack = st.stack.slice(0, st.at + 1).concat([[step.hash, { sviPanel: 1 }]]); st.at += 1; }
        else if (step.kind === 'replace') st.stack[st.at] = [step.hash, cur()[1]];
        else if (step.kind === 'back') st.at -= 1;
      };
      return { st, apply, panelOf, cur };
    };
    const a = sim('#/tools/svc-inventory', null);
    a.apply('s1'); expect(a.cur()[0]).toBe('#/tools/svc-inventory/svc/s1');
    a.apply('s2'); expect(a.st.stack).toHaveLength(3);   // 판 바꾸기는 칸을 늘리지 않는다
    a.apply(''); expect(a.cur()[0]).toBe('#/tools/svc-inventory'); expect(a.st.at).toBe(1);   // 뒤로 — 다음 뒤로 가기는 #/tools
    const b = sim('#/tools/svc-inventory/svc/s9', null);   // 딥링크 · 새로고침
    b.apply(''); expect(b.cur()[0]).toBe('#/tools/svc-inventory'); expect(b.st.at).toBe(1);   // 바꿔 쓴다(뒤로 가면 도구를 떠난다)
  });
  it('보류 판정 코어 하나: 표 행 · 좁은 화면 카드 · 판이 같이 쓴다 · 보류면 호스트는 모름(null)', () => {
    const corps = [{ vcenterId: 'a', held: 'corp-pending' }, { vcenterId: 'b' }];
    expect(heldOfCorp(corps, 'a')).toBe('corp-pending');
    expect(heldOfCorp(corps, 'b')).toBeNull();
    expect(heldOfCorp(null, 'a')).toBeNull();
    expect(svcHostsOf({ hosts: 0 }, 'corp-pending')).toBeNull();
    expect(svcHostsOf({ hosts: 0 }, null)).toBe(0);
    expect(svcHostsOf({ hosts: '' }, null)).toBeNull();
    expect(svcHostsOf({ hosts: 3 }, null)).toBe(3);
    const drawer = read('./svcInventory/SvcDrawer.jsx');
    expect(drawer).toContain('const held = heldOfCorp(d.corps, s.corp);');
    expect(drawer).toContain('const hosts = svcHostsOf(st, held);');
    expect(drawer).toMatch(/\{held \? '—' : n0v\(st\.n\?\.vm\)\.toLocaleString\(\)\} · \{n0v\(st\.n\?\.bm\)\.toLocaleString\(\)\}/);
    const row = fnBody(main, 'serviceRowOf'); const card = fnBody(main, 'ServiceCard');
    for (const b of [row, card]) { expect(b).toContain('heldOfCorp(d.corps, s.corp)'); expect(b).toContain('svcHostsOf(st, held)'); expect(b).not.toContain('numOrNull(st.hosts)'); }
    expect(card).toContain("held ? heldText(held) : ''");
    expect(drawer).not.toContain('numOrNull(st.hosts)');
  });
  it('동작 열은 오른쪽에 붙는다(1100 ~ 1439px 가로 스크롤에서도 편집 · 연결 · 고르기가 보이게) — 본 표 · 정리할 것의 단추 있는 표 전부 · 좁은 화면은 풀어 둔다', () => {
    expect(main).toContain('<th className="svi-act" data-nosort>');
    expect(main).toContain('<td className="svi-act">{editText ?');
    // 미지정 · 미매핑 · 드리프트 · 조치 표 다섯(8) + 유령 키 '상태'(정렬되는 글자 열 — 1). 칸은 유령 키 두 갈래를 더해 10(반증 3 결함 6)
    expect(queues.match(/<th className="svi-act" data-nosort>/g)).toHaveLength(8);
    expect(queues.match(/<th className="svi-act">상태<\/th>/g)).toHaveLength(1);
    expect(queues.match(/<td className="svi-act">/g)).toHaveLength(10);
    // 단추가 든 칸(type="button")을 가진 Queues 의 표는 모두 동작 열이 붙는다 — 규칙 · 별칭 표(동작 머리)는 판 안이 아니라 설정 쪽 목록이라 제외
    const tables = queues.split('<STable').slice(1).map((t) => t.slice(0, t.indexOf('</STable>')));
    const withBtn = tables.filter((t) => /type="button"/.test(t) && !/>동작<\/th>/.test(t));
    for (const t of withBtn) expect(t).toMatch(/className="svi-act/);
    // 좁은 화면(400px)은 표가 좁아 붙은 열이 화면 대부분을 덮었다(반증 3 결함 7) — 넓은 화면에서만 붙인다
    expect(css).toContain('.svi:not(.narrow) table.svi-t th.svi-act, .svi:not(.narrow) table.svi-t td.svi-act { position: sticky; right: 0; z-index: 1; background: var(--panel); }');
    expect(css).not.toMatch(/(^|\})\s*table\.svi-t th\.svi-act, table\.svi-t td\.svi-act \{ position: sticky/);
    // 줄 색(마우스 올림 · 고름 · 미지정)은 붙은 칸에도 — 정리할 것 표의 행(svi-row 아님)도 마우스 올림 색을 받는다(반증 3 결함 5)
    expect(css).toMatch(/\.svi:not\(\.narrow\) table\.svi-t tbody tr:hover > td\.svi-act \{ background: linear-gradient/);
    expect(css).toMatch(/\.svi:not\(\.narrow\) table\.svi-t tbody tr\.svi-row\.on > td\.svi-act \{ background: linear-gradient/);
    expect(css).toMatch(/\.svi:not\(\.narrow\) table\.svi-t tbody tr\.svi-row\.un > td\.svi-act \{ background: linear-gradient/);
  });
  it('붙은 판은 머리 · 탭을 두고 본문만 스크롤한다(반증 2 결함 7)', () => {
    expect(css).toMatch(/\.svi-docked > \.svi-panel \{ position: sticky;[^}]*overflow: hidden; \}/);
    expect(css).toContain('.svi-docked > .svi-panel > .svi-ph, .svi-docked > .svi-panel > .svi-ptabs { flex: none; }');
    expect(css).toContain('.svi-docked > .svi-panel > .svi-pb { flex: 1 1 auto; min-height: 0; overflow: auto; }');
  });
  it('매트릭스: 열 구성이 바뀌면(지역 접기 · 펴기) 정렬을 처음으로 — 열 번호 정렬이 다른 열로 옮겨 가지 않게(반증 2 결함 4)', () => {
    const ga = read('./svcInventory/GlobalAxis.jsx');
    expect(ga).toContain("<STable key={cols.map((g) => `${g.region}${expanded.has(g.region) ? '+' : ''}`).join('|')} className=\"svi-t svi-gt\"");
  });
});

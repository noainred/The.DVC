// 서비스 인벤토리 시안 충실(v3.117 — 사용자 '28건 모두 시안대로' · 시안 docs/design/svc-inventory-simplify · 제안 17건 '제안대로 모두').
// 화면 배선(소스 — DOM 이 없다 · Chromium 1440/400 으로 실측함). 3101 시험이 고정하는 것과 겹치지 않는 v3.117 새 결정만 둔다.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { stripComments } from '../../test/_stripComments.js';
import { SETTINGS_SECTIONS, svcInvHashOf, svcInvRouteOf, svcInvPanelHashOf, panelUrlStep, panelNavStep, stayPushState, navIndexOf, closeGapStart, closeGapLive, closeGapStep, closeGapOnPop, followCloseGap, CLOSE_GAP_TTL_MS, scrollPlanKind, heldOfCorp, svcHostsOf } from './svcInventoryText.js';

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
    // popstate 듣기는 하나(등록 · 해제 한 쌍) — 뒤로 · 앞으로의 떠나기 직전 자리를 **적고** 닫기 틈을 따라간다(아래 '닫기 틈 배선' 시험).
    //   거기서 스크롤을 고치지 않는다(반증 4 에서 걷은 뒤쫓기 금지)
    expect(main.match(/'popstate'/g)).toHaveLength(2);
    expect(main).toContain('try { travRef.current = { hash: window.location.hash, y: window.scrollY }; } catch { travRef.current = null; }');
    const pop = main.slice(main.indexOf('    const onPop = () => {'), main.indexOf("    window.addEventListener('hashchange', on);"));
    expect(pop.length).toBeGreaterThan(200);
    expect(pop).not.toMatch(/scrollTo|scrollRestoration|setAttrFor|setRoute|requestAnimationFrame|setTimeout/);
    expect(main).toMatch(/window\.addEventListener\('popstate', onPop\);\s*return \(\) => \{\s*window\.removeEventListener\('hashchange', on\); window\.removeEventListener\('popstate', onPop\);/);
    expect(main).not.toContain('requestAnimationFrame(() => { const a');
    expect(main).toContain("const [attrFor, setAttrFor] = useState(() => readRoute().panel || '');");
    // 동기화 효과는 판정 코어(panelUrlStep)만 따른다
    expect(main).toMatch(/const step = panelUrlStep\(r\.panel, attrFor, !!\(st && st\.sviPanel\)\);/);
    expect(main).toMatch(/if \(step\.kind === 'push'\) window\.history\.pushState\(\{ sviPanel: 1 \}, '', step\.hash\);\s*else if \(step\.kind === 'replace'\) window\.history\.replaceState\(st, '', step\.hash\);\s*else if \(!gap\) \{ gapRef\.current = closeGapStart\(navIndexOf\(window\), Date\.now\(\)\); window\.history\.back\(\); \}/);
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
    const h = main.slice(main.indexOf('    const on = () => {\n      const h = window.location.hash;'), main.indexOf('    const onPop = () => {'));
    expect(h.length).toBeGreaterThan(500);
    expect(h).toContain('if (!isUnderBase(h, SVCINV_BASE)) return;');   // 다른 도구로 가는 이동은 묻지 않는다(거짓 확인창 금지 — 반증 2 결함 2)
    expect(h).toMatch(/const approved = approvedHashRef\.current && approvedHashRef\.current === h;\s*approvedHashRef\.current = '';/);
    expect(h).toMatch(/const next = r\.view === 'main' \? \(r\.panel \|\| ''\) : '';/);
    // 판정은 코어 하나(panelNavStep) — 떠나기 직전 자리 · 이 화면이 부른 뒤로 가기 표지는 한 번 읽고 지운다
    expect(h).toMatch(/const trav = travRef\.current && travRef\.current\.hash === h \? travRef\.current : null;\s*travRef\.current = null;/);
    expect(h).toMatch(/const ownBack = ownBackRef\.current;\s*ownBackRef\.current = false;/);
    expect(h).toContain("if (panelNavStep({ cur, next, approved, ownBack, leaveOk: closeRef.current }) === 'stay') {");
    // 머물기: 판 주소를 그 자리에서 다시 넣고(표지는 판정 코어 stayPushState — 도착한 칸이 목록일 때만) · 그 칸을 manual 로 · 브라우저가 굴린 자리를 되돌린 뒤
    //   끝낸다(판 상태를 바꾸지 않는다). 비동기 되돌아가기(내비게이션 API)는 쓰지 않는다 — 그 틈에 한 이동이 사라졌다(반증 8 결함 A).
    const stay = h.slice(h.indexOf("=== 'stay') {"), h.indexOf('routeRef.current = r;'));
    expect(stay).toMatch(/try \{ window\.history\.pushState\(stayPushState\(r\), '', svcInvPanelHashOf\(cur\)\); \}[^]*setScrollRestore\('main'\);[^]*if \(trav\) \{ try \{ window\.scrollTo\(0, trav\.y\); \}[^]*routeRef\.current = keep;\s*setRoute\(keep\);\s*return;/);
    expect(stay).not.toMatch(/pushState\(\{ sviPanel: 1 \}/);   // 표지를 늘 싣지 않는다(반증 7 결함 2)
    expect(stay).not.toMatch(/\.then\(|await |setTimeout|requestAnimationFrame/);   // 머물기는 그 자리에서 끝난다 — 미뤄 둔 뒷일이 없다
    expect(main).not.toMatch(/traverseTo|currententrychange|window\.navigation|history\.go\(|history\.forward\(/);
    expect(main.match(/window\.history\.back\(\)/g)).toHaveLength(1);   // 이 화면이 부르는 비동기 이동은 판을 닫는 뒤로 가기 하나
    expect(main.match(/stayPushState\(/g)).toHaveLength(1);
    // 해시 듣기는 주소를 직접 바꾸지 않는다 · 이벤트의 목적지(newURL)를 읽지 않는다 — hashchange 는 뒤로 가기 도착보다 먼저도 뒤에도 온다(순서가 고정이 아님)
    expect(main).toMatch(/const on = \(\) => \{\s*const h = window\.location\.hash;\s*if \(!isUnderBase\(h, SVCINV_BASE\)\) return;/);
    expect(main).not.toMatch(/window\.location\.hash = |newURL|oldURL|backPendingRef|lostNavHash|regainLostNavOnce/);
    expect(h).not.toMatch(/gapRef|closeGap/);
    expect(stay).not.toContain('setAttrFor');
    expect(h).toMatch(/if \(next !== cur\) \{ if \(viewChange\) scrollPlanRef\.current = null; else planScroll\(cur, next\); setAttrFor\(next\); setPin\(null\); \}/);   // 판이 바뀌면 판에서 연 고정 창도 닫는다(반증 3 결함 3)
  });
  it('머물기로 다시 넣는 칸의 표지(stayPushState) — 도착한 칸이 이 화면의 목록일 때만 { sviPanel: 1 }(닫으면 뒤로) · 아니면 null(닫으면 그 칸을 목록으로)(반증 7 결함 2 · 반증 8)', () => {
    const of = (hash) => stayPushState(svcInvRouteOf(hash));
    expect(of('#/tools/svc-inventory')).toEqual({ sviPanel: 1 });                        // 뒤로 가기를 거절 · 목록 주소 입력
    expect(of('#/tools/svc-inventory/')).toEqual({ sviPanel: 1 });
    expect(of('#/tools/svc-inventory/svc/s2')).toBeNull();                               // 다른 판 주소 입력
    expect(of('#/tools/svc-inventory/settings')).toBeNull();                             // 설정으로 가는 '앞으로' · 주소 입력
    expect(of('#/tools/svc-inventory/settings/rules/vc-a')).toBeNull();
    expect(of('#/tools/svc-inventory/svc/%E0%A4%A')).toEqual({ sviPanel: 1 });           // 깨진 판 주소는 판 없는 본 화면으로 읽힌다(목록이 보인다)
    expect(stayPushState({ view: 'main', panel: '' })).toEqual({ sviPanel: 1 });
    expect(stayPushState({ view: 'main' })).toEqual({ sviPanel: 1 });
    expect(stayPushState({ view: 'main', panel: 's1' })).toBeNull();
    expect(stayPushState({ view: 'settings', panel: '' })).toBeNull();
    expect(stayPushState({ view: 'settings' })).toBeNull();
    expect(stayPushState({})).toBeNull();
    expect(stayPushState(null)).toBeNull();
    expect(stayPushState(undefined)).toBeNull();
    // 싣는 값은 동기화 효과가 '이 화면이 넣은 칸' 으로 읽는 바로 그 모양이다
    expect(!!(stayPushState({ view: 'main', panel: '' }) || {}).sviPanel).toBe(true);
  });
  it('기록 흉내(머물기): 뒤로 가기를 거절한 뒤 닫으면 뒤로(목록) · 주소 입력 · 앞으로를 거절한 뒤 닫으면 그 칸이 목록이 된다 — 어느 쪽도 거절했던 곳으로 가지 않는다', () => {
    // 기록 칸 [주소, 상태] 와 현재 위치 — 머물기는 stayPushState, 닫기는 panelUrlStep 만으로 돌린다
    const mk = () => ({ stack: [['#/tools', null], ['#/tools/svc-inventory', null], ['#/tools/svc-inventory/svc/s1', { sviPanel: 1 }]], at: 2 });
    const cur = (st) => st.stack[st.at];
    const typed = (st, hash) => { st.stack = st.stack.slice(0, st.at + 1).concat([[hash, null]]); st.at += 1; };   // 주소 입력 = 새 칸
    const stay = (st, panel) => { const mark = stayPushState(svcInvRouteOf(cur(st)[0])); st.stack = st.stack.slice(0, st.at + 1).concat([['#/tools/svc-inventory/svc/' + panel, mark]]); st.at += 1; };
    const close = (st) => {
      const step = panelUrlStep(svcInvRouteOf(cur(st)[0]).panel || '', '', !!(cur(st)[1] && cur(st)[1].sviPanel));
      if (step.kind === 'back') st.at -= 1; else if (step.kind === 'replace') st.stack[st.at] = [step.hash, cur(st)[1]];
      return step.kind;
    };
    // ① 뒤로 가기를 거절: 목록 칸에 닿았다 → 그 위에 표지 있는 판 칸 → 닫으면 뒤로 = 목록(죽은 칸 없음)
    const a = mk(); a.at = 1; stay(a, 's1');
    expect(a.stack).toHaveLength(3); expect(cur(a)).toEqual(['#/tools/svc-inventory/svc/s1', { sviPanel: 1 }]);
    expect(close(a)).toBe('back'); expect(cur(a)[0]).toBe('#/tools/svc-inventory'); expect(a.at).toBe(1);
    // ② 설정 주소 입력을 거절: 설정 칸 위에 표지 없는 판 칸 → 닫으면 그 칸이 목록(설정으로 가지 않는다)
    const b = mk(); typed(b, '#/tools/svc-inventory/settings/globals'); stay(b, 's1');
    expect(cur(b)).toEqual(['#/tools/svc-inventory/svc/s1', null]);
    expect(close(b)).toBe('replace'); expect(cur(b)[0]).toBe('#/tools/svc-inventory'); expect(b.at).toBe(4);
    expect(b.stack[3][0]).toBe('#/tools/svc-inventory/settings/globals');   // 거절한 칸은 기록에 남는다(뒤로 가면 그곳 — 남긴 것)
    // ③ '앞으로'(있던 설정 칸)를 거절: 같은 모양
    const c = mk(); c.stack.push(['#/tools/svc-inventory/settings', null]); c.at = 3; stay(c, 's1');
    expect(close(c)).toBe('replace'); expect(cur(c)[0]).toBe('#/tools/svc-inventory');
    // ④ 다른 판 주소 입력을 거절: 표지 없음 → 닫으면 목록
    const d = mk(); typed(d, '#/tools/svc-inventory/svc/s2'); stay(d, 's1');
    expect(cur(d)[1]).toBeNull(); expect(close(d)).toBe('replace'); expect(cur(d)[0]).toBe('#/tools/svc-inventory');
    // ⑤ 목록 주소 입력을 거절: 새 목록 칸 위에 표지 있는 판 칸 → 닫으면 뒤로 = 그 목록 칸
    const e = mk(); typed(e, '#/tools/svc-inventory'); stay(e, 's1');
    expect(cur(e)[1]).toEqual({ sviPanel: 1 }); expect(close(e)).toBe('back'); expect(cur(e)[0]).toBe('#/tools/svc-inventory'); expect(e.at).toBe(3);
    // ⑥ 거절을 거듭해도(설정 주소 입력 다섯 번) 닫으면 목록
    const f = mk(); for (let i = 0; i < 5; i += 1) { typed(f, '#/tools/svc-inventory/settings'); stay(f, 's1'); }
    expect(close(f)).toBe('replace'); expect(cur(f)[0]).toBe('#/tools/svc-inventory');
    // ⑦ 머문 뒤 판을 바꾸고(같은 칸을 바꿔 쓴다 — 상태 유지) 닫아도 목록
    const g = mk(); typed(g, '#/tools/svc-inventory/settings'); stay(g, 's1');
    g.stack[g.at] = [panelUrlStep('s1', 's3', false).hash, cur(g)[1]];
    expect(close(g)).toBe('replace'); expect(cur(g)[0]).toBe('#/tools/svc-inventory');
  });
  it('닫기 틈 배선(화면): 닫는 자리에서 틈을 열고 · popstate 가 도착을 알아보고 · 틈에 또 닫으면 뒤로 가기를 다시 부르지 않는다 · 화면이 내려가면 틈을 넘긴다(반증 9 · 자체 측정)', () => {
    // 판 → 주소 효과: 틈이 열려 있으면 사용자의 이동 기록(last)을 지우고(이 화면의 주소 쓰기가 더 나중 일) · 표지를 내리고 · 닫기는 틈이 없을 때만 뒤로 가기를 부른다
    expect(main).toMatch(/routeRef\.current = \{ \.\.\.r, panel: attrFor \};\s*const gap = closeGapLive\(gapRef\.current, Date\.now\(\)\) \? gapRef\.current : null;\s*ownBackRef\.current = false;\s*if \(gap\) gap\.last = '';\s*try \{\s*if \(step\.kind === 'push'\)[^\n]*\s*else if \(step\.kind === 'replace'\)[^\n]*\s*else if \(!gap\) \{ gapRef\.current = closeGapStart\(navIndexOf\(window\), Date\.now\(\)\); window\.history\.back\(\); \}\s*\} catch \{ if \(!gap\) gapRef\.current = null;/);
    // popstate 듣기: 표지를 먼저 내리고 · 자리를 적고 · 틈이 있으면 코어에 묻는다. 더 기다림이면 끝 · 아니면 틈을 닫고 · 도착(되살릴 이동 없음)이면 표지를 세우고
    //   판이 다시 열려 있으면 그 자리에서 해시 듣기를 부른다(머물기 — 판 주소를 다시 넣는다)
    expect(main).toMatch(/const onPop = \(\) => \{\s*ownBackRef\.current = false;\s*try \{ travRef\.current = \{ hash: window\.location\.hash, y: window\.scrollY \}; \} catch \{ travRef\.current = null; \}\s*const gap = gapRef\.current;\s*if \(!gap\) return;\s*const out = closeGapOnPop\(window, gap\);\s*if \(out === 'wait'\) return;\s*gapRef\.current = null;\s*if \(out !== 'arrive'\) return;\s*ownBackRef\.current = true;\s*if \(attrRef\.current\) on\(\);\s*\};/);
    // 화면이 내려갈 때 틈이 열려 있으면 그대로 넘긴다(닫자마자 사이드바) — 없으면 넘기지 않는다
    expect(main).toMatch(/return \(\) => \{\s*window\.removeEventListener\('hashchange', on\); window\.removeEventListener\('popstate', onPop\);\s*const gap = gapRef\.current;\s*gapRef\.current = null;\s*if \(gap\) followCloseGap\(window, gap\);\s*\};\s*\}, \[\]\);/);
    for (const k of ['closeGapOnPop(', 'followCloseGap(', 'closeGapStart(', 'window.history.back()']) expect(main.split(k)).toHaveLength(2);
    expect(main.match(/ownBackRef\.current = true/g)).toHaveLength(1);
  });
  it('기록 번호(navIndexOf) · 틈 열기(closeGapStart) — 못 읽으면 null(추정하지 않는다)', () => {
    expect(navIndexOf({ navigation: { currentEntry: { index: 3 } } })).toBe(3);
    expect(navIndexOf({ navigation: { currentEntry: { index: 0 } } })).toBe(0);
    for (const w of [null, undefined, {}, { navigation: null }, { navigation: {} }, { navigation: { currentEntry: null } }, { navigation: { currentEntry: { index: -1 } } },
      { navigation: { currentEntry: { index: 1.5 } } }, { navigation: { currentEntry: { index: '3' } } }, { navigation: { get currentEntry() { throw new Error('x'); } } }]) expect(navIndexOf(w)).toBe(null);
    expect(closeGapStart(2, 1000)).toEqual({ idx: 2, last: '', at: 1000, done: false });
    for (const i of [null, undefined, '2', 2.5, NaN]) expect(closeGapStart(i, 5).idx).toBe(null);
    expect(CLOSE_GAP_TTL_MS).toBe(5000);
    // 살아 있는 틈: 끝나지 않았고 시한 안(딱 시한까지) — 없는 틈 · 끝난 틈 · 시한 지남 · 이상한 시각은 죽은 것
    const live = closeGapStart(2, 1000);
    expect(closeGapLive(live, 1000)).toBe(true); expect(closeGapLive(live, 1000 + CLOSE_GAP_TTL_MS)).toBe(true); expect(closeGapLive(live, 1000 + CLOSE_GAP_TTL_MS + 1)).toBe(false);
    expect(closeGapLive({ ...live, done: true }, 1000)).toBe(false); expect(closeGapLive(null, 1000)).toBe(false); expect(closeGapLive(undefined, 1000)).toBe(false);
    expect(closeGapLive(live, NaN)).toBe(false); expect(closeGapLive(live, undefined)).toBe(false);
  });
  it('닫기 틈의 popstate 판정(closeGapStep) — 도착은 닫은 칸 바로 밑 번호 · 틈의 이동은 닫은 칸보다 뒤 번호만 적는다(마지막이 이긴다) · 번호가 없으면 적지 않는다', () => {
    const L = '#/tools/svc-inventory'; const SET = '#/tools/svc-inventory/settings';
    const g = (over = {}) => ({ ...closeGapStart(2, 1000), ...over });
    const k = (gap, hash, idx, now = 1010) => closeGapStep(gap, { hash, idx, now });
    // 틈이 없거나 끝났다
    expect(k(null, L, 1)).toEqual({ kind: 'none' }); expect(k(undefined, L, 1)).toEqual({ kind: 'none' }); expect(k(g({ done: true }), L, 1)).toEqual({ kind: 'none' });
    expect(closeGapStep(g())).toEqual({ kind: 'drop' });   // 이벤트 정보가 없으면(시각 모름) 버린다
    // 시한: 딱 시한까지는 본다 · 넘으면 버린다 · 시각이 이상하면 버린다
    expect(k(g(), L, 1, 1000 + CLOSE_GAP_TTL_MS).kind).toBe('arrive');
    expect(k(g(), L, 1, 1000 + CLOSE_GAP_TTL_MS + 1)).toEqual({ kind: 'drop' });
    expect(k(g(), L, 1, NaN)).toEqual({ kind: 'drop' }); expect(closeGapStep(g(), { hash: L, idx: 1 })).toEqual({ kind: 'drop' });
    expect(k(g({ last: SET }), '#/overview', 3, 1000 + CLOSE_GAP_TTL_MS + 1)).toEqual({ kind: 'drop' });   // 시한 뒤에는 적지도 않는다
    // 도착(번호): 닫은 칸(2) 바로 밑(1) — 되살릴 주소는 틈에 마지막으로 간 곳 · 없으면 ''
    expect(k(g(), L, 1)).toEqual({ kind: 'arrive', regain: '' });
    expect(k(g({ last: SET }), L, 1)).toEqual({ kind: 'arrive', regain: SET });
    expect(k(g({ last: '#/overview' }), L, 1)).toEqual({ kind: 'arrive', regain: '#/overview' });
    expect(k(g({ last: L + '/svc/s2' }), L, 1)).toEqual({ kind: 'arrive', regain: L + '/svc/s2' });
    // 틈에 마지막으로 간 곳이 이 화면의 목록이면 되살릴 것이 없다(이미 목록 — 같은 칸을 하나 더 넣지 않는다)
    for (const last of [L, L + '/', '#tools/svc-inventory', L + '/svc/%E0%A4%A']) expect(k(g({ last }), L, 1)).toEqual({ kind: 'arrive', regain: '' });
    // 번호를 알면 주소로 도착을 가리지 않는다: 목록 주소라도 뒤 번호면 사용자가 목록으로 간 것(적는다) · 밑 번호면 주소가 무엇이든 도착
    expect(k(g({ last: '#/overview' }), L, 4)).toEqual({ kind: 'note', last: L });   // 떠났다가 곧바로 돌아옴 — 되살릴 곳이 목록으로 바뀐다
    expect(k(g(), '#/x', 1).kind).toBe('arrive');
    // 틈의 이동: 닫은 칸보다 뒤 번호만 적는다 · 그 밖의 번호(남의 뒤로 · 앞으로)는 적지 않고 기다린다
    expect(k(g(), SET, 3)).toEqual({ kind: 'note', last: SET });
    expect(k(g({ last: SET }), '#/overview', 4)).toEqual({ kind: 'note', last: '#/overview' });
    expect(k(g(), SET, 2)).toEqual({ kind: 'skip' }); expect(k(g(), '#/tools', 0)).toEqual({ kind: 'skip' });
    // 적을 수 없는 주소: 빈 것 · '#' 하나 · 문자열 아님 · 너무 긴 것(딱 상한까지는 적는다)
    for (const hash of ['', '#', undefined, null, 42]) expect(k(g(), hash, 3)).toEqual({ kind: 'skip' });
    expect(k(g(), '#/' + 'x'.repeat(4094), 3).kind).toBe('note'); expect(k(g(), '#/' + 'x'.repeat(4095), 3)).toEqual({ kind: 'skip' });
    // 번호를 모르면(틈 쪽 · 이벤트 쪽 어느 하나라도): 이 화면의 목록 주소가 도착 · 다른 주소는 적지 않는다(도착과 '목록으로 간 이동' 을 가릴 수 없다)
    for (const [gap, idx] of [[g({ idx: null }), 1], [g(), null], [g({ idx: null }), null], [g(), undefined], [g(), '1']]) {
      expect(k(gap, L, idx)).toEqual({ kind: 'arrive', regain: '' });
      expect(k(gap, L + '/', idx).kind).toBe('arrive');
      expect(k(gap, SET, idx)).toEqual({ kind: 'skip' }); expect(k(gap, '#/overview', idx)).toEqual({ kind: 'skip' }); expect(k(gap, L + '/svc/s1', idx)).toEqual({ kind: 'skip' });
    }
  });
  // 브라우저 기록 흉내 — Chromium 실측(앱 없는 시험 · scratchpad r10/probe_hist.cjs)대로: 주소 이동(location.hash =)은 새 칸을 넣고 popstate 를 그 자리에서(동기)
  //   내고 hashchange 는 줄에 세운다 · history.back() 은 부른 때 목적지 칸을 정하고 나중에 도착한다(popstate → hashchange) · 새 칸은 지금 칸의 스크롤 방식을 물려받는다.
  const fakeWin = ({ nav = true, stack = ['#/tools', '#/tools/svc-inventory', '#/tools/svc-inventory/svc/s1'], at = 2 } = {}) => {
    const w = { stack: stack.map((hash) => ({ hash, sr: /svc-inventory(\/svc\/|$)/.test(hash) ? 'manual' : 'auto' })), at, pending: [], hcq: [], ls: { popstate: [], hashchange: [] }, sets: [] };
    const fire = (t, e) => { for (const f of [...w.ls[t]]) f(e); };
    w.addEventListener = (t, f) => { if (w.ls[t]) w.ls[t].push(f); };
    w.removeEventListener = (t, f) => { if (w.ls[t]) w.ls[t] = w.ls[t].filter((x) => x !== f); };
    w.location = {};
    Object.defineProperty(w.location, 'hash', { configurable: true, get: () => w.stack[w.at].hash, set: (v) => {
      if (v === w.stack[w.at].hash) return;
      const old = w.stack[w.at]; w.stack = w.stack.slice(0, w.at + 1).concat([{ hash: v, sr: old.sr }]); w.at += 1; w.sets.push(v);
      fire('popstate', {}); w.hcq.push({ oldURL: old.hash, newURL: v });
    } });
    w.history = { back: () => { w.pending.push(w.at - 1); }, replaceState: (st, _t, url) => { w.reps.push([w.at, st, url]); w.stack[w.at].st = st; }, get state() { return w.stack[w.at].st === undefined ? null : w.stack[w.at].st; } };
    w.reps = [];
    Object.defineProperty(w.history, 'scrollRestoration', { configurable: true, get: () => w.stack[w.at].sr, set: (v) => { w.stack[w.at].sr = v; } });
    if (nav) w.navigation = { get currentEntry() { return { index: w.at }; } };
    w.arrive = () => { const to = w.pending.shift(); const old = w.stack[w.at]; w.at = to; fire('popstate', {}); if (old.hash !== w.stack[to].hash) w.hcq.push({ oldURL: old.hash, newURL: w.stack[to].hash }); };
    w.flush = () => { const q = w.hcq; w.hcq = []; for (const e of q) fire('hashchange', e); };
    w.hashes = () => w.stack.map((x) => x.hash);
    return w;
  };
  it('닫기 틈 처리(closeGapOnPop) — 뒤로 가기가 도착한 popstate 안에서 틈의 마지막 이동을 되살린다: hashchange 순서(앞 · 뒤)와 무관 · 이동이 둘이면 마지막 · 밖으로 가는 칸은 auto(반증 9 R1 · R2 · 자체 측정 순서 B)', () => {
    const L = '#/tools/svc-inventory'; const SET = L + '/settings';
    // 화면이 하는 대로 붙인다: popstate 마다 코어에 묻고 결과를 적는다 · 해시 듣기는 그때의 주소만 적는다
    const run = (moves, { order = 'A', nav = true, now } = {}) => {
      const w = fakeWin({ nav }); const outs = []; const seen = [];
      const gap = closeGapStart(navIndexOf(w), 1000);
      w.addEventListener('popstate', () => { outs.push(closeGapOnPop(w, gap, now || (() => 1010))); });
      w.addEventListener('hashchange', () => { seen.push(w.location.hash); });
      w.history.back();
      for (const m of moves) { w.location.hash = m; if (order === 'B') w.flush(); }   // B: 주 스레드가 한가해 이동의 hashchange 가 도착보다 먼저 처리된다
      w.arrive(); w.flush();
      return { w, gap, outs, seen, now: w.location.hash, stack: w.hashes(), sr: w.history.scrollRestoration };
    };
    for (const order of ['A', 'B']) {
      // 틈에 한 일이 없다 — 목록에 닿고 아무것도 넣지 않는다(판 칸은 앞쪽 기록으로 남는다)
      const a = run([], { order });
      expect(a.outs).toEqual(['arrive']); expect(a.now).toBe(L); expect(a.stack).toEqual(['#/tools', L, L + '/svc/s1']); expect(a.w.sets).toEqual([]); expect(a.gap.done).toBe(true);
      // 닫자마자 '설정' — 되살아난다 · 기록은 목록 위에 설정 한 칸 · 이 화면 안이라 스크롤 방식은 코어가 건드리지 않는다(화면의 해시 듣기가 정한다)
      const b = run([SET], { order });
      expect(b.now).toBe(SET); expect(b.stack).toEqual(['#/tools', L, SET]); expect(b.outs[b.outs.length - 1]).toBe('regain'); expect(b.sr).toBe('manual');
      expect(b.seen[b.seen.length - 1]).toBe(SET);
      // 닫자마자 다른 화면 — 되살아나고 그 칸은 auto(목록 칸의 manual 을 물려받은 채 두지 않는다) · 목록 칸은 그대로 manual
      const c = run(['#/overview'], { order });
      expect(c.now).toBe('#/overview'); expect(c.stack).toEqual(['#/tools', L, '#/overview']); expect(c.sr).toBe('auto'); expect(c.w.stack[1].sr).toBe('manual');
      // 틈에 이동이 둘 — 마지막 것(첫 것이 아니다)
      const d = run(['#/overview', '#/tools'], { order });
      expect(d.now).toBe('#/tools'); expect(d.stack).toEqual(['#/tools', L, '#/tools']); expect(d.sr).toBe('auto');
      const e = run([SET, '#/overview'], { order });
      expect(e.now).toBe('#/overview'); expect(e.sr).toBe('auto');
      const f = run(['#/overview', SET], { order });
      expect(f.now).toBe(SET); expect(f.sr).toBe('manual');
      // 떠났다가 곧바로 목록으로 돌아옴 — 마지막 뜻이 목록이다(떠났던 곳으로 되돌리지 않는다)
      const h = run(['#/overview', L], { order });
      expect(h.now).toBe(L); expect(h.w.at).toBe(1); expect(h.outs[h.outs.length - 1]).toBe('arrive');
      // 닫자마자 다른 판 주소 — 되살아나고, 그 칸에 '이 화면이 넣은 칸' 표지가 실린다(닫으면 뒤로 = 목록 · 반증 10 D3) · 주소는 그대로 · 목록 칸에는 싣지 않는다
      const pn = run([L + '/svc/s2'], { order });
      expect(pn.now).toBe(L + '/svc/s2'); expect(pn.stack).toEqual(['#/tools', L, L + '/svc/s2']); expect(pn.w.history.state).toEqual({ sviPanel: 1 });
      expect(pn.w.reps).toEqual([[2, { sviPanel: 1 }, undefined]]);   // 주소 인자 없이(그 칸의 주소를 바꾸지 않는다) expect(pn.w.stack[1].st).toBeUndefined(); expect(pn.sr).toBe('manual');
      expect(panelUrlStep('s2', '', !!pn.w.history.state.sviPanel).kind).toBe('back'); expect(panelUrlStep('s2', '', false).kind).toBe('replace');   // 그 판을 닫으면 뒤로 간다(주소 바꿔 쓰기가 아니다)
      // 판이 아닌 곳(설정 · 다른 화면 · 목록)을 되살릴 때는 표지를 싣지 않는다
      for (const r of [b, c, d, e, f, h, a]) { expect(r.w.reps).toEqual([]); expect(r.w.history.state).toBe(null); }
      // 한가한 순서(B)에서 해시 듣기는 목록 주소를 한 번도 보지 않는다 — 되살리기가 도착한 popstate 안에서 끝난다
      if (order === 'B') { expect(b.seen).not.toContain(L); expect(c.seen).not.toContain(L); expect(d.seen).not.toContain(L); }
      // 어느 순서든 되살린 뒤의 hashchange 는 모두 되살린 주소를 본다(목록을 보는 hashchange 가 없다)
      if (order === 'A') { expect(new Set(b.seen)).toEqual(new Set([SET])); expect(new Set(d.seen)).toEqual(new Set(['#/tools'])); }
    }
    // 기록 번호가 없는 브라우저: 적지 않는다 → 되살리지 않는다(목록에 남는다 — 예전과 같다) · 도착은 목록 주소로 알아본다
    const n = run([SET], { nav: false });
    expect(n.now).toBe(L); expect(n.outs).toEqual(['wait', 'arrive']); expect(n.w.sets).toEqual([SET]);
    // 시한이 지난 도착 — 되살리지 않고 틈을 버린다
    let t = 1010; const late = run(['#/overview'], { now: () => t });
    expect(late.now).toBe('#/overview');   // (시한 안)
    t = 1000 + CLOSE_GAP_TTL_MS + 1; const w2 = fakeWin(); const g2 = closeGapStart(2, 1000); g2.last = '#/overview';
    w2.history.back(); w2.arrive();
    expect(closeGapOnPop(w2, g2, () => t)).toBe('drop'); expect(w2.sets).toEqual([]); expect(g2.done).toBe(true);
    // 끝난 틈은 다시 처리하지 않는다 — 되살리며 난 popstate(같은 듣기가 다시 불린다) · 그 뒤의 도착처럼 보이는 popstate
    expect(b0()).toBe(true);
    function b0() { const r = run([SET]); const before = r.w.sets.length; r.w.pending.push(1); r.w.arrive(); return r.w.sets.length === before && r.outs[r.outs.length - 1] === 'drop'; }
    // 주소를 못 읽으면 버리고 · 못 넣으면 목록에 남고(도착) · 스크롤 방식을 못 바꿔도 이동은 됐다 — 던지지 않는다
    const x1 = fakeWin(); const gx1 = closeGapStart(2, 1000); Object.defineProperty(x1, 'location', { get: () => { throw new Error('x'); } });
    expect(closeGapOnPop(x1, gx1, () => 1010)).toBe('drop'); expect(gx1.done).toBe(true);
    const x2 = fakeWin(); const gx2 = closeGapStart(2, 1000); gx2.last = '#/overview'; x2.at = 1; Object.defineProperty(x2.location, 'hash', { get: () => L, set: () => { throw new Error('x'); } });
    expect(closeGapOnPop(x2, gx2, () => 1010)).toBe('arrive'); expect(gx2.done).toBe(true); expect(x2.history.scrollRestoration).toBe('manual');
    const x3 = fakeWin(); const gx3 = closeGapStart(2, 1000); gx3.last = '#/overview'; x3.at = 1; Object.defineProperty(x3.history, 'scrollRestoration', { get: () => 'manual', set: () => { throw new Error('x'); } });
    expect(closeGapOnPop(x3, gx3, () => 1010)).toBe('regain'); expect(x3.location.hash).toBe('#/overview');
    // 표지를 못 실어도(replaceState 가 던짐) 되살린 것은 그대로 · 주소가 조용히 안 들어갔으면(지금 주소가 넣은 주소와 다름) 목록 칸에 표지를 싣지 않는다
    const x5 = fakeWin(); const gx5 = closeGapStart(2, 1000); gx5.last = L + '/svc/s2'; x5.at = 1; x5.history.replaceState = () => { throw new Error('x'); };
    expect(closeGapOnPop(x5, gx5, () => 1010)).toBe('regain'); expect(x5.location.hash).toBe(L + '/svc/s2');
    const x6 = fakeWin(); const gx6 = closeGapStart(2, 1000); gx6.last = L + '/svc/s2'; x6.at = 1; Object.defineProperty(x6.location, 'hash', { get: () => L, set: () => {} });
    expect(closeGapOnPop(x6, gx6, () => 1010)).toBe('regain'); expect(x6.reps).toEqual([]);
    const x7 = fakeWin(); const gx7 = closeGapStart(2, 1000); gx7.last = L + '/svc/s2'; x7.at = 1; let reads = 0;
    Object.defineProperty(x7.location, 'hash', { get: () => { reads += 1; if (reads > 1) throw new Error('x'); return L; }, set: () => {} });
    expect(closeGapOnPop(x7, gx7, () => 1010)).toBe('regain'); expect(x7.reps).toEqual([]);
    expect(closeGapOnPop(fakeWin(), null, () => 1010)).toBe('drop');
    // 기본 시계(Date.now)로도 돈다
    const x4 = fakeWin(); const gx4 = closeGapStart(2, Date.now()); x4.at = 1; expect(closeGapOnPop(x4, gx4)).toBe('arrive');
  });
  it('화면이 내려간 뒤의 닫기 틈(followCloseGap) — 틈을 이어받아 끝까지 따라가고 스스로 뗀다: 내려가기 전에 적힌 이동 · 내려간 뒤의 이동 모두 · 끝난 틈은 다시 처리하지 않는다', () => {
    const L = '#/tools/svc-inventory';
    // ① 닫자마자 사이드바: 떠난 이동은 화면이 내려가기 전에 적혔다(popstate 는 동기) → 도착하면 그 주소를 다시 넣고 떼어진다
    const a = fakeWin(); const ga = closeGapStart(2, Date.now()); a.history.back(); a.location.hash = '#/overview'; ga.last = '#/overview';
    expect(followCloseGap(a, ga)).toBe(true); expect(a.ls.popstate).toHaveLength(1);
    a.arrive(); a.flush();
    expect(a.location.hash).toBe('#/overview'); expect(a.hashes()).toEqual(['#/tools', L, '#/overview']); expect(a.history.scrollRestoration).toBe('auto'); expect(a.ls.popstate).toHaveLength(0);
    // ② 내려간 뒤에 한 이동도 적는다(셸이 화면을 먼저 바꾸고 주소를 나중에 바꾸는 경우 · 틈에 한 번 더 이동) — 기다리는 동안은 붙어 있고 마지막 것이 이긴다
    const b = fakeWin(); const gb = closeGapStart(2, Date.now()); b.history.back(); followCloseGap(b, gb);
    b.location.hash = '#/overview'; expect(b.ls.popstate).toHaveLength(1); b.location.hash = '#/tools'; expect(gb.last).toBe('#/tools');
    b.arrive(); b.flush();
    expect(b.location.hash).toBe('#/tools'); expect(b.history.scrollRestoration).toBe('auto'); expect(b.ls.popstate).toHaveLength(0);
    // ③ 틈에 한 일이 없으면(화면만 내려감) 넣지 않고 떼어진다
    const c = fakeWin(); const gc = closeGapStart(2, Date.now()); c.history.back(); followCloseGap(c, gc); c.arrive();
    expect(c.sets).toEqual([]); expect(c.location.hash).toBe(L); expect(c.ls.popstate).toHaveLength(0);
    // ④ 시한이 지나서 온 popstate — 넣지 않고 떼어진다(딱 시한까지는 본다)
    let t = 1000; const clock = () => t;
    const d = fakeWin(); const gd = closeGapStart(2, 1000); d.history.back(); d.location.hash = '#/overview'; gd.last = '#/overview'; followCloseGap(d, gd, { now: clock });
    t = 1000 + CLOSE_GAP_TTL_MS; d.arrive(); expect(d.location.hash).toBe('#/overview');
    t = 1000; const e = fakeWin(); const ge = closeGapStart(2, 1000); e.history.back(); e.location.hash = '#/overview'; ge.last = '#/overview'; followCloseGap(e, ge, { now: clock });
    t = 1000 + CLOSE_GAP_TTL_MS + 1; e.arrive(); expect(e.location.hash).toBe(L); expect(e.ls.popstate).toHaveLength(0);
    // ⑤ 떼기가 안 먹어도(같은 듣기가 다시 불려도) 한 번만 — 끝난 틈(done)
    const f = fakeWin(); const gf = closeGapStart(2, Date.now()); f.history.back(); f.location.hash = '#/overview'; gf.last = '#/overview'; f.removeEventListener = () => {}; followCloseGap(f, gf);
    f.arrive(); const n1 = f.sets.length; f.pending.push(1); f.arrive();
    expect(f.sets.length).toBe(n1); expect(f.location.hash).toBe(L);
    // ⑥ 붙이지 않는 경우: 틈 없음 · 끝난 틈 · 창 없음 · 뗄 수 없는 창(붙이기를 부르지도 않는다) · 붙일 수 없는 창 · 붙이다 던짐
    const ok = closeGapStart(2, 1);
    expect(followCloseGap(fakeWin(), null)).toBe(false); expect(followCloseGap(fakeWin(), { ...ok, done: true })).toBe(false);
    expect(followCloseGap(null, ok)).toBe(false); expect(followCloseGap(undefined, ok)).toBe(false); expect(followCloseGap({}, ok)).toBe(false);
    let added = 0; expect(followCloseGap({ addEventListener: () => { added++; } }, ok)).toBe(false); expect(added).toBe(0);
    expect(followCloseGap({ removeEventListener: () => {} }, ok)).toBe(false);
    const g = fakeWin(); g.addEventListener = () => { throw new Error('x'); }; expect(followCloseGap(g, ok)).toBe(false);
    // ⑦ 떼다가 던져도 밖으로 던지지 않는다
    const h = fakeWin(); const gh = closeGapStart(2, Date.now()); h.history.back(); followCloseGap(h, gh); h.removeEventListener = () => { throw new Error('x'); };
    expect(() => h.arrive()).not.toThrow();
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
    // 포탈에서 이 값을 바꾸는 곳은 이 화면과 그 판정 코어(닫기 틈 — 이 화면 밖으로 되살린 칸을 'auto' 로 되돌리는 한 곳)뿐이다(그래서 떠날 때 'auto' 가
    //   곧 원래 값) — 새로 바꾸는 곳이 생기면 이 되돌림을 다시 설계할 것. 코어는 'manual' 을 쓰지 않는다
    const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]));
    const root = new URL('../../', import.meta.url).pathname.replace(/\/$/, '');
    const setters = walk(root).filter((f) => /\.(jsx?|tsx?)$/.test(f) && !/\.test\./.test(f))
      .filter((f) => /scrollRestoration\s*=(?!=)/.test(stripComments(fs.readFileSync(f, 'utf8'))))
      .map((f) => f.slice(root.length + 1));
    expect(setters.sort()).toEqual(['views/tools/SvcInventory.jsx', 'views/tools/svcInventoryText.js']);
    const core = stripComments(fs.readFileSync(new URL('./svcInventoryText.js', import.meta.url), 'utf8'));
    expect(core.match(/scrollRestoration\s*=(?!=)[^;]*;/g)).toEqual(["scrollRestoration = 'auto';"]);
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

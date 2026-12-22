// 서비스 인벤토리 메뉴 단순화(v3.101 — 시안 docs/design/svc-inventory-simplify · 사용자 컨펌 'A안 + 드로어').
// 순수 함수(주소 · 정리할 것 · 확인할 것 · 좁은 화면 고르기 · 소속 근거 · 0건 종류)와 화면 배선(소스 — DOM 이 없다 · Chromium 으로 실측함).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { stripComments } from '../../test/_stripComments.js';
import {
  SVCINV_BASE, SETTINGS_SECTIONS, svcInvRouteOf, svcInvHashOf, todoSummary, reviewSummary, noticeItems, narrowOptions, narrowIndexOf, liveSel, selAfterRename,
  rulesForService, emptyKindsOf, uncheckedBannerText, heldCorpsText,
} from './svcInventoryText.js';

const read = (p) => stripComments(fs.readFileSync(new URL(p, import.meta.url), 'utf8'));
const main = read('./SvcInventory.jsx');
const settings = read('./svcInventory/Settings.jsx');
const drawer = read('./svcInventory/SvcDrawer.jsx');
const queues = read('./svcInventory/Queues.jsx');
const globalAxis = read('./svcInventory/GlobalAxis.jsx');
const parts = read('./svcInventory/parts.jsx');
const pinModal = read('./svcInventory/PinModal.jsx');
const css = fs.readFileSync(new URL('../../styles.css', import.meta.url), 'utf8');
// 파일 안의 최상위 function 하나의 본문(다음 최상위 function 앞까지)
const fnBody = (src, name) => {
  const at = src.search(new RegExp(`^(?:export )?(?:default )?function ${name}\\(`, 'm'));
  expect(at, name).toBeGreaterThanOrEqual(0);
  const next = src.slice(at + 1).search(/^(?:export )?(?:default )?function \w+\(/m);
  return next < 0 ? src.slice(at) : src.slice(at, at + 1 + next);
};

describe('주소 — 본 화면 · 설정(svcInvRouteOf · svcInvHashOf)', () => {
  it('본 화면 · 다른 도구 · 빈 해시는 main', () => {
    for (const h of ['', '#', '#/tools/svc-inventory', '#/tools/svc-inventory/', '#/tools/svc-status/settings', '#/tools/svc-inventory-x/settings', '#/tools']) {
      expect(svcInvRouteOf(h)).toEqual({ view: 'main', section: '', corp: '', panel: '' });
    }
  });
  it('설정 — 절이 없거나 모르는 절이면 첫 절(소속 규칙) · 아는 절은 그대로', () => {
    expect(svcInvRouteOf('#/tools/svc-inventory/settings')).toEqual({ view: 'settings', section: 'rules', corp: '' });
    expect(svcInvRouteOf('#/tools/svc-inventory/settings/zzz')).toEqual({ view: 'settings', section: 'rules', corp: '' });
    for (const [k] of SETTINGS_SECTIONS) expect(svcInvRouteOf(`#/tools/svc-inventory/settings/${k}`).section).toBe(k);
  });
  it('법인은 소속 규칙 · 폴더 절에만 · 인코딩은 풀고 깨진 인코딩은 빈 값(화면이 깨지지 않게)', () => {
    expect(svcInvRouteOf('#/tools/svc-inventory/settings/rules/vc-1').corp).toBe('vc-1');
    expect(svcInvRouteOf('#/tools/svc-inventory/settings/folders/vc%2F1%20x').corp).toBe('vc/1 x');
    expect(svcInvRouteOf('#/tools/svc-inventory/settings/rules/%E0%A4%A').corp).toBe('');
    expect(svcInvRouteOf('#/tools/svc-inventory/settings/tags/vc-1').corp).toBe('');
    expect(svcInvRouteOf('#/tools/svc-inventory/settings/maint/vc-1').corp).toBe('');
  });
  it('만든 주소를 다시 읽으면 같은 보기(왕복) · 법인은 규칙 · 폴더 절에만 싣는다', () => {
    expect(svcInvHashOf()).toBe('#/tools/svc-inventory');
    expect(svcInvHashOf('main', 'rules', 'vc-1')).toBe('#/tools/svc-inventory');
    expect(svcInvHashOf('settings')).toBe('#/tools/svc-inventory/settings/rules');
    expect(svcInvHashOf('settings', 'maint', 'vc-1')).toBe('#/tools/svc-inventory/settings/maint');
    expect(svcInvHashOf('settings', 'nope')).toBe('#/tools/svc-inventory/settings/rules');
    for (const corp of ['vc-1', 'vc/1 x', '한글 법인', 'a%b#c']) {
      for (const sec of ['rules', 'folders']) expect(svcInvRouteOf(svcInvHashOf('settings', sec, corp))).toEqual({ view: 'settings', section: sec, corp });
    }
  });
  it('도구 키는 그대로(권한 파일의 값 — 바꾸지 않는다)', () => {
    expect([...SVCINV_BASE]).toEqual(['tools', 'svc-inventory']);
    expect(SETTINGS_SECTIONS.map(([k]) => k)).toEqual(['rules', 'globals', 'folders', 'tags', 'maint']);
  });
});

describe('정리할 것 — 미지정 · 매핑 안 된 값 · 검토를 한 수로(todoSummary)', () => {
  it('없으면 0 · 정리할 것 없음', () => {
    expect(todoSummary({})).toMatchObject({ n: 0, unassigned: 0, unmapped: 0, meta: '정리할 것 없음' });
    expect(todoSummary()).toMatchObject({ n: 0 });
  });
  it('수 = 정리할 것 탭에 카드로 보이는 묶음의 합(v3.117 제안 10 — 시안 A_Corp KPI 부제 · 탭 수) · 부제에 종류마다 나눠 적는다', () => {
    const q = { unassigned: 5, unmapped: 2, drift: 1, ghosts: 2, ghostsHeld: 3, redundant: 9, aliasPins: 4 };
    const t = todoSummary(q);
    expect(t.review.n).toBe(reviewSummary(q).n);
    expect(t.n).toBe(5 + 2 + 3 + 9 + 4);   // 불필요한 고정 · 옛 키 고정은 넣고, 판정 보류 유령은 사람이 지금 할 일이 아니어서 넣지 않는다
    expect(t.meta).toBe('미지정 5 · 매핑 안 된 값 2 · 드리프트 1 · 유령 키 2 · 불필요한 고정 9 · 옛 키 고정 4 (판정 보류 3 — 수에 넣지 않음)');
    expect(t.sub).toBe('미지정 5 · 매핑 안 된 값 2 · 드리프트 1 · 유령 키 2 · 불필요한 고정 9 · 옛 키 고정 4');
  });
  it('천 단위 구분 · 수에 넣지 않는 것(판정 보류 · 등록 해제 법인 고정)은 꼬리에만', () => {
    expect(todoSummary({ unassigned: 1234 }).meta).toBe(`미지정 ${(1234).toLocaleString()}`);
    expect(todoSummary({ ghostsHeld: 2, orphaned: 1 }).n).toBe(0);
  });
  it('반증 2: 수에 넣지 않는 카드만 있으면 0 이어도 부제가 그 카드를 말한다(예전 검토 KPI 의 판정 보류 문구 복원)', () => {
    expect(todoSummary({ ghostsHeld: 4, redundant: 7, aliasPins: 2 }).meta).toBe('불필요한 고정 7 · 옛 키 고정 2 (판정 보류 4 — 수에 넣지 않음)');
    expect(todoSummary({ ghostsHeld: 4, redundant: 7, aliasPins: 2 }).n).toBe(9);
    expect(todoSummary({ ghostsHeld: 1 }).meta).toBe('정리할 것 없음 (판정 보류 1 — 수에 넣지 않음)');
    expect(todoSummary({ redundant: '' }).meta).toBe('정리할 것 없음');
    expect(todoSummary({ orphaned: 2 }).meta).toBe('정리할 것 없음 (등록 해제 법인 고정 2 — 수에 넣지 않음)');   // 재반증 5 메모
  });
  it('못 읽은 값(빈 문자열 · null · 문자)은 0 으로 더하지 않고 빠진다(NaN 이 되지 않는다)', () => {
    const t = todoSummary({ unassigned: '', unmapped: null, drift: 'x' });
    expect(t.n).toBe(0);
    expect(Number.isFinite(t.n)).toBe(true);
  });
});

describe('확인할 것 — 예전 띠 4장을 한 줄로(noticeItems)', () => {
  const name = (vc) => `이름-${vc}`;
  it('없으면 빈 목록 · 저장 대기(데이터 손실 위험)는 여기에 넣지 않는다(따로 붉게)', () => {
    expect(noticeItems({})).toEqual([]);
    expect(noticeItems(undefined)).toEqual([]);
    expect(noticeItems({ storeUnsaved: true })).toEqual([]);
    expect(noticeItems({ uncheckedBy: { tag: 0 }, unreadCorps: [], heldCorps: [] })).toEqual([]);
  });
  it('네 종류 · 순서 · 짧은 말 · 펼친 문구는 예전 띠와 같은 말', () => {
    const meta = { bmFoldersUnread: true, unreadCorps: ['a', 'b', 'c', 'd', 'e', 'f'], heldCorps: [{ vc: 'h', why: 'corp-pending' }], uncheckedBy: { tag: 4, scan: 2 } };
    const xs = noticeItems(meta, name);
    expect(xs.map((x) => x.key)).toEqual(['bmf', 'unread', 'held', 'unchecked']);
    expect(xs.map((x) => x.short)).toEqual(['물리서버 폴더 못 읽음', '못 읽는 법인 6', '첫 수집 전 1', '확인 안 됨 6']);   // v3.117 시안 A_Corp 띠의 짧은 말
    expect(xs.map((x) => x.mid)).toEqual(['물리서버 폴더를 읽지 못함(베어메탈 일부 확인 안 됨)', '지금 읽지 못하는 법인 6곳(이름-a, 이름-b, 이름-c 외 — 사용률이 ‘오래됨’)', '첫 수집 전 법인 1곳(구성원을 모름)', '자동 판정을 확인 못 한 구성원 6대']);
    expect(xs[1].text).toContain('이름-a, 이름-b, 이름-c, 이름-d, 이름-e)');   // 다섯 곳까지만 이름
    expect(xs[1].text).not.toContain('이름-f');
    expect(xs[2].text.startsWith(heldCorpsText(meta.heldCorps, name))).toBe(true);
    expect(xs[3].text).toBe(uncheckedBannerText(meta.uncheckedBy));
    expect(xs[0].text).toContain('Bare Metal Server');
  });
  it('v3.117 제안 4: 범위 계정 안내 · 장애 칸이 꺼진 이유도 띠의 항목(끝에) · 없으면 넣지 않는다', () => {
    const xs = noticeItems({ unreadCorps: ['a'] }, name, { scoped: true, faultsOff: '부품 장애 원장을 읽지 못함' });
    expect(xs.map((x) => x.key)).toEqual(['unread', 'scoped', 'faults']);
    expect(xs[2].text).toBe('장애 칸을 지금 판정하지 못합니다 — 부품 장애 원장을 읽지 못함');
    expect(noticeItems({}, name, { scoped: false, faultsOff: '' })).toEqual([]);
  });
  it('모양이 틀린 값(배열이 아님)은 무시한다', () => {
    expect(noticeItems({ unreadCorps: 'a', heldCorps: { vc: 'h' } })).toEqual([]);
  });
});

describe('좁은 화면 고르기 상자(narrowOptions · narrowIndexOf) — 값은 항목 번호', () => {
  const corps = [
    { vcenterId: 'vc-a', name: 'vcenter-a', folders: ['업무', '업무\\개발', '빈'], unassigned: { n: { total: 3 } } },
    { vcenterId: 'vc-b', name: 'vcenter-b', folders: [] },
  ];
  const svcs = {
    'vc-a': [{ id: 's1', corp: 'vc-a', path: '업무\\개발', name: 'X', stat: { n: { total: 4 } } }, { id: 's2', corp: 'vc-a', path: '', name: 'Y', stat: { n: { total: 1 } } }],
    'vc-b': [{ id: 's3', corp: 'vc-b', path: '', name: 'Z', stat: { n: { total: 2 } } }],
  };
  const servicesOf = (vc) => svcs[vc] || [];
  const opts = narrowOptions(corps, servicesOf, { n: { total: 7 } });
  const keyOf = (o) => `${o.sel.type}|${o.sel.corp ?? ''}|${o.sel.path ?? ''}`;
  it('전체 · 법인 · 폴더(깊이 순) · 법인 미지정 · (법인 미지정) — 서비스는 넣지 않는다 · 수는 트리와 같다', () => {
    expect(opts.map(keyOf)).toEqual(['all||', 'corp|vc-a|', 'folder|vc-a|빈', 'folder|vc-a|업무', 'folder|vc-a|업무\\개발', 'un|vc-a|', 'corp|vc-b|', 'un||']);
    expect(opts[0].label).toBe('전체 법인 (17)');   // 5 + 3(미지정) + 2 + 7(법인 미지정)
    expect(opts[1].label).toBe('a (8)');
    expect(opts[4].label).toBe('a › 업무 › 개발 (4)');
    expect(opts[5].label).toBe('a › (미지정) (3)');
  });
  it('미지정이 없으면 그 줄이 없다 · 법인 미지정이 없으면 끝 줄이 없다', () => {
    const o2 = narrowOptions([corps[1]], servicesOf, null);
    expect(o2.map(keyOf)).toEqual(['all||', 'corp|vc-b|']);
  });
  it('항목 → 번호 왕복 — 모든 항목이 자기 번호를 찾는다', () => {
    opts.forEach((o, i) => expect(narrowIndexOf(opts, o.sel, [])).toBe(i));
  });
  it('반증 7: vCenter id 에 ‘:’ 가 있어도(‘corp’ · ‘corp:dr’) 다른 법인이 골라지지 않는다', () => {
    const cs = [{ vcenterId: 'apac', name: 'apac', folders: ['vc01'] }, { vcenterId: 'apac:vc01', name: 'dr', folders: ['업무'] }];
    const o = narrowOptions(cs, () => [], null);
    const i = narrowIndexOf(o, { type: 'folder', corp: 'apac:vc01', path: '업무' }, []);
    expect(o[i].sel).toEqual({ type: 'folder', corp: 'apac:vc01', path: '업무' });
    expect(narrowIndexOf(o, { type: 'folder', corp: 'apac', path: 'vc01' }, [])).not.toBe(i);
    expect(o[narrowIndexOf(o, { type: 'corp', corp: 'apac:vc01' }, [])].sel.corp).toBe('apac:vc01');
  });
  it('서비스를 고른 상태는 그 폴더(루트면 법인)로 보인다 · 목록에 없으면 -1(화면은 ‘고르십시오’)', () => {
    const all = [...svcs['vc-a'], ...svcs['vc-b']];
    expect(opts[narrowIndexOf(opts, { type: 'svc', corp: 'vc-a', id: 's1' }, all)].sel).toEqual({ type: 'folder', corp: 'vc-a', path: '업무\\개발' });
    expect(opts[narrowIndexOf(opts, { type: 'svc', corp: 'vc-a', id: 's2' }, all)].sel).toEqual({ type: 'corp', corp: 'vc-a' });
    expect(narrowIndexOf(opts, null, [])).toBe(0);
    expect(narrowIndexOf(opts, { type: 'folder', corp: 'vc-a', path: '사라짐' }, [])).toBe(-1);
    expect(narrowIndexOf(opts, { type: 'un', corp: 'vc-b' }, [])).toBe(-1);   // 미지정 0 이라 줄이 없다
    expect(main).toContain('{narrowIdx < 0 ? <option value="-1" disabled>');
    expect(main).not.toMatch(/selOfValue|valueOfSel/);
  });
});

describe('선택 보정(liveSel) · 이름 바꾸기 따라가기(selAfterRename) — 반증 1 · 5축 1', () => {
  const corps = [{ vcenterId: 'vc-a', folders: ['업무', '업무\\개발\\웹'] }, { vcenterId: 'vc-b', folders: [] }];
  const services = [{ id: 's1', corp: 'vc-a', path: '운영' }, { id: 's2', corp: 'vc-b', path: '' }];
  it('살아 있으면 같은 객체(메모 의존이 매번 바뀌지 않게)', () => {
    for (const x of [{ type: 'all' }, { type: 'corp', corp: 'vc-a' }, { type: 'un', corp: '' }, { type: 'un', corp: 'vc-b' }, { type: 'svc', corp: 'vc-a', id: 's1' },
      { type: 'folder', corp: 'vc-a', path: '업무' }, { type: 'folder', corp: 'vc-a', path: '업무\\개발' }, { type: 'folder', corp: 'vc-a', path: '운영' }]) {
      expect(liveSel(x, corps, services)).toBe(x);
    }
  });
  it('지운 폴더는 가장 가까운 살아 있는 위 폴더 · 없으면 법인 · 법인이 없으면 전체', () => {
    expect(liveSel({ type: 'folder', corp: 'vc-a', path: '업무\\사라짐\\더' }, corps, services)).toEqual({ type: 'folder', corp: 'vc-a', path: '업무' });
    expect(liveSel({ type: 'folder', corp: 'vc-a', path: '없음' }, corps, services)).toEqual({ type: 'corp', corp: 'vc-a' });
    expect(liveSel({ type: 'folder', corp: 'vc-x', path: '업무' }, corps, services)).toEqual({ type: 'all' });
    expect(liveSel({ type: 'corp', corp: 'vc-x' }, corps, services)).toEqual({ type: 'all' });   // 법인 항목 정리 뒤(예전 onPurged)
    expect(liveSel({ type: 'un', corp: 'vc-x' }, corps, services)).toEqual({ type: 'all' });
    expect(liveSel({ type: 'svc', corp: 'vc-a', id: 'gone' }, corps, services)).toEqual({ type: 'corp', corp: 'vc-a' });
    expect(liveSel({ type: 'svc', corp: 'vc-a', id: 's2' }, corps, services)).toEqual({ type: 'corp', corp: 'vc-a' });   // 다른 법인의 같은 id 로 살리지 않는다
    expect(liveSel(null, corps, services)).toEqual({ type: 'all' });
  });
  it('이름 바꾸기 — 그 폴더와 아래 폴더만 · 다른 법인 · 이름이 겹치는 형제는 그대로', () => {
    const a = { type: 'folder', corp: 'vc-a', path: '업무' };
    expect(selAfterRename(a, 'vc-a', '업무', '운영')).toEqual({ type: 'folder', corp: 'vc-a', path: '운영' });
    expect(selAfterRename({ ...a, path: '업무\\개발' }, 'vc-a', '업무', '운영')).toEqual({ type: 'folder', corp: 'vc-a', path: '운영\\개발' });
    expect(selAfterRename({ ...a, path: '업무2' }, 'vc-a', '업무', '운영').path).toBe('업무2');
    expect(selAfterRename(a, 'vc-b', '업무', '운영')).toBe(a);
    expect(selAfterRename({ type: 'corp', corp: 'vc-a' }, 'vc-a', '업무', '운영')).toEqual({ type: 'corp', corp: 'vc-a' });
  });
  it('배선 — 본 화면은 보정한 선택을 쓰고 · 보정값을 원래 값에도 적고(쓰기 중이 아닐 때) · 이름 바꾸기는 다시 읽기 전에 따라간다 · 설정으로 가면 ＋ 서비스 입력을 닫는다', () => {
    expect(main).toContain('const [selRaw, setSel] = useState(');
    expect(main).toContain('const sel = useMemo(() => liveSel(selRaw, corps, services), [selRaw, corps, services]);');
    expect(main).toContain('useEffect(() => { if (d && !busy && !err && sel !== selRaw) setSel(sel); }, [d, busy, err, sel, selRaw]);');   // 재반증 1C · 반증 3회차 1b(읽기 실패 뒤에는 적지 않는다)
    expect(main).toContain("const follow = (res) => { if (body?.op === 'folder.rename' && res?.to) setSel((cur) => selAfterRename(cur, body.corp, body.path, res.to)); };");
    // follow 는 다시 읽기(reload) 앞 — 성공 · 500 applied 둘 다
    const opBody = main.slice(main.indexOf('const op = useCallback('), main.indexOf('finally { setBusy(false); }'));
    expect(opBody.indexOf('follow(r.result);')).toBeGreaterThan(0);
    expect(opBody.indexOf('follow(r.result);')).toBeLessThan(opBody.indexOf('const st = await reload();'));
    expect(opBody.indexOf('follow(e.body.result);')).toBeGreaterThan(0);
    expect(opBody.indexOf('follow(e.body.result);')).toBeLessThan(opBody.lastIndexOf('const st = await reload();'));
    expect(settings).toContain("op({ op: 'folder.rename', corp, path: ch.path, name: form.v }");   // 따라가기에 쓰는 corp · path 를 보낸다
    expect(main).toMatch(/if \(r\.view === 'settings'\) \{ setPin\(null\); setAdding\(false\); \}/);
    expect(main).toMatch(/const next = r\.view === 'main' \? \(r\.panel \|\| ''\) : '';/);   // 설정에는 판이 없다 — 판은 next('')로 닫힌다(v3.117 판 주소)
  });
  it('＋ 서비스 폴더 칸 — 보낼 값이 선택지에 없으면 그 값을 그대로 보인다(‘(루트)’ 로 보이고 옛 경로를 보내지 않게)', () => {
    expect(main).toMatch(/const fvExtra = fv\.path && !folderOptions\.includes\(fv\.path\)/);
    expect(main).toContain('{fvExtra ? <option value={fv.path}>{fvExtra}</option> : null}');
  });
});

describe('드로어 소속 근거 — 이 서비스를 가리키는 규칙(rulesForService)', () => {
  const corpRow = {
    bmFolderRules: [{ prefix: 'DC\\랙1', serviceId: 's1' }, { prefix: 'DC\\랙2', serviceId: 's2' }],
    folderRules: [{ prefix: '/Prod/App', serviceId: 's1' }],
    aliases: [{ kind: 'scan', value: 'erp', serviceId: 's1' }, { kind: 'tag', value: 'App', serviceId: 's1' }, { kind: 'tag', value: 'Web', serviceId: 's2' }],
    nameRules: [{ match: 'prefix', value: 'erp-', serviceId: 's1' }, { match: 'suffix', value: '-db', serviceId: 's1' }, { match: 'contains', value: 'hana', serviceId: 's1' }],
  };
  it('그 서비스 것만 · 종류 이름 · 물리서버 폴더 경로는 › 로', () => {
    expect(rulesForService(corpRow, 's1')).toEqual([
      { kind: '물리서버 폴더', value: 'DC › 랙1' },
      { kind: 'vCenter 폴더 접두', value: '/Prod/App' },
      { kind: '스캔 라벨 별칭', value: 'erp' },
      { kind: '태그 별칭', value: 'App' },
      { kind: '이름 접두', value: 'erp-' },
      { kind: '이름 접미', value: '-db' },
      { kind: '이름 포함', value: 'hana' },
    ]);
    expect(rulesForService(corpRow, 's2').map((r) => r.value)).toEqual(['DC › 랙2', 'Web']);
  });
  it('법인 행이나 id 가 없으면 빈 목록 · 규칙 배열이 없는 법인 행도 깨지지 않는다', () => {
    expect(rulesForService(null, 's1')).toEqual([]);
    expect(rulesForService(corpRow, '')).toEqual([]);
    expect(rulesForService({}, 's1')).toEqual([]);
  });
});

describe('정리할 것의 0건 종류 한 줄(emptyKindsOf)', () => {
  it('아무것도 없으면 열 종류 전부', () => {
    expect(emptyKindsOf({})).toHaveLength(10);
  });
  it('서버가 준 전체 수(…N · n)가 실린 행보다 먼저 — 잘린 목록이어도 0 이 아니다', () => {
    expect(emptyKindsOf({ drift: [], driftN: 3 })).not.toContain('드리프트');
    expect(emptyKindsOf({ drift: [{}], driftN: 0 })).toContain('드리프트');
    expect(emptyKindsOf({ ghosts: [], ghostsN: 0, ghostsHeldN: 2 })).not.toContain('유령 키');
    expect(emptyKindsOf({ unassigned: [{}], redundant: { n: 1 } })).not.toEqual(expect.arrayContaining(['미지정', '불필요한 고정']));
    expect(emptyKindsOf({ tagAmbiguous: { n: 0, items: [] } })).toContain('태그 모호');
  });
});

describe('화면 배선(소스)', () => {
  // 이전 화면(v3.100)이 보내던 쓰기 연산 — 메뉴를 옮기며 하나도 잃지 않았다(옮긴 곳: 설정 · 드로어 · 정리할 것)
  const OPS_BEFORE = ['alias.add', 'alias.remove', 'bmrule.add', 'bmrule.remove', 'corp.purge', 'folder.add', 'folder.remove', 'folder.rename', 'ghosts.prune',
    'global.add', 'global.remove', 'global.update', 'namerule.add', 'namerule.remove', 'pins.clear', 'pins.rekey', 'pins.review', 'pins.set', 'rule.add', 'rule.remove',
    'scan.label', 'service.add', 'service.createLinked', 'service.remove', 'service.update', 'settings.tagCategory', 'store.reset', 'tag.enable'];
  const all = [main, settings, drawer, queues, globalAxis, parts, pinModal].join('\n');
  const opsIn = (src) => new Set([...src.matchAll(/op: '([a-zA-Z.]+)'/g)].map((m) => m[1]));
  it('쓰기 연산 28종이 그대로 있다', () => {
    const now = opsIn(all);
    for (const o of OPS_BEFORE) expect(now.has(o), o).toBe(true);
    expect([...now].sort()).toEqual([...OPS_BEFORE].sort());   // 새로 생긴 쓰기도 없다(이번 변경은 화면 배치만)
  });
  it('한 번 정해 두는 쓰기는 설정으로 옮겼다(본 화면 · 전역 축 · 규칙 탭에서 빠짐)', () => {
    for (const o of ['folder.add', 'folder.rename', 'folder.remove', 'corp.purge']) { expect(opsIn(main).has(o), o).toBe(false); expect(opsIn(settings).has(o), o).toBe(true); }
    for (const o of ['global.add', 'global.update', 'global.remove']) { expect(opsIn(globalAxis).has(o), o).toBe(false); expect(opsIn(settings).has(o), o).toBe(true); }
    expect(opsIn(queues).has('settings.tagCategory')).toBe(false);
    expect(opsIn(settings).has('settings.tagCategory')).toBe(true);
    expect(opsIn(main).has('store.reset')).toBe(true);   // 저장소를 못 읽으면 설정도 못 그린다 — 초기화 단추는 본 화면 오류 판에 남는다
  });
  it('설정 화면은 한 쪽에 5절을 모두 그린다(시안 Settings · 제안 12) · 설정에 있는 동안 본 화면은 내리지 않고 가린다(하위 상태 유지 — 5축 9)', () => {
    // 절마다 id 를 단 section 이 하나씩 — 메뉴 · 옛 '/settings/<절>' 주소는 그 절로 스크롤한다(절을 골라 하나만 그리지 않는다)
    expect(settings).not.toMatch(/section === '(rules|globals|folders|tags|maint)' \?/);
    expect(settings).toContain('const secId = (k) => `svi-set-${k}`;');
    expect(settings).toContain("<section id={secId('rules')} className=\"svi-ss\"");
    for (const k of ['globals', 'folders', 'tags', 'maint']) expect(settings).toMatch(new RegExp(`<section id=\\{secId\\('${k}'\\)\\} className="svi-ss`));
    expect(settings).toMatch(/\{SETTINGS_SECTIONS\.map\(\(\[k, l, w\]\) => \{/);   // 메뉴 = 절 표 하나(이름 · 바꿀 수 있는 사람)
    expect(main).toContain("const onSettings = route.view === 'settings';");
    expect(main).not.toMatch(/if \(route\.view === 'settings'\) \{\s*return /);
    // 좁은 화면 판(B_Narrow)은 화면 전체 — 본 화면을 내리지 않고 가린다(닫으면 펼침 · 스크롤 상태 그대로)
    expect(main).toContain("<div style={{ display: onSettings || (drawer && narrow) ? 'none' : 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>");
    expect(main).toContain('{drawer && narrow && !onSettings ? drawer : null}');
    expect(main).toContain('isUnderBase(h, SVCINV_BASE)');   // 남의 화면 주소로 이 화면 상태를 바꾸지 않는다
    expect(main).toContain("window.addEventListener('hashchange', on)");
    expect(main).toContain("window.removeEventListener('hashchange', on)");
  });
  it('본 화면 탭은 서비스 · 정리할 것 둘 · KPI 셋 · 예전 탭 보기를 직접 부르지 않는다', () => {
    expect(main).toContain("{['svc', 'todo'].map((k) => (");
    expect(main).toContain('role="tab" className="svi-tab" aria-selected={view === k}');
    expect(main).not.toMatch(/UnassignedView|UnmappedView|ReviewView|RulesView/);
    expect((main.match(/className="svi-kpi"/g) || []).length).toBe(3);   // 시안 A_Corp KPI 셋(서비스 · 구성원 · 정리할 것 — 셋째는 누르면 정리할 것)
    expect(main).toContain('<TodoView ');
    expect(queues).toMatch(/export function TodoView\(/);
    expect(queues).not.toMatch(/export function (UnassignedView|UnmappedView|ReviewView)\(/);
  });
  it('드로어 — 조회 전용이면 개요부터 · 쓸 수 있으면 속성부터 · 등록 해제 법인은 쓰기 아님', () => {
    expect(main).toContain("setDrawerTab(canEdit(s.corp) ? 'attr' : 'overview')");
    expect(main).toContain('const canEdit = (vc) => writableOf(vc) && !orphanOf(vc);');
    expect(main).toMatch(/<SvcDrawer [^>]*writable=\{canEdit\(drawerSvc\.corp\)\}/);
    // Esc 닫기는 판이 직접 듣는다(v3.117 반증 8 — 판 밖 입력 · 메뉴의 Esc 를 가로채지 않게 EscClose 대신)
    expect(drawer).toContain("window.addEventListener('keydown', onKey);");
    // v3.117 시안 B_Main: 판은 표 옆에 붙는 패널(모달 아님 — 덮개 · 포커스 가두기 없음) · 좁은 화면은 화면 전체(B_Narrow)
    expect(drawer).not.toContain('aria-modal');
    expect(drawer).toMatch(/<aside ref=\{rootRef\} className=\{`svi-panel\$\{narrow \? ' narrow' : ''\}`\} aria-label=\{`서비스 상세 — \$\{s\.name\}`\} tabIndex=\{-1\}>/);
    expect(drawer).toMatch(/writable && onPin \?/);   // 조회 전용 계정에는 '한 대씩 고정' 이 없다
    expect(drawer).toMatch(/\{writable \? <button type="button" className="primary" disabled=\{busy\} aria-pressed=\{editing\} onClick=\{startEdit\}>편집<\/button> : null\}/);   // 조회 전용이면 '편집' 단추가 없다(제안 5)
  });
  it('설정으로 가면 드로어 · 고정 창을 닫고 · 보기가 바뀌면 맨 위로', () => {
    expect(main).toContain("if (r.view === 'settings') { setPin(null); setAdding(false); }");
    expect(main).toContain('if (next !== cur) { if (viewChange) scrollPlanRef.current = null; else planScroll(cur, next); setAttrFor(next); setPin(null); }');
    expect(main).toContain('const viewChange = prev.view !== r.view;');
    expect(main).toMatch(/if \(viewChange\) \{ if \(r\.view === 'main' && !next\) listYRef\.current = null; try \{ window\.scrollTo\(0, 0\);/);   // 설정 안에서 절만 바뀌면 설정이 그 절로 스크롤(맨 위로 올리지 않는다)
    expect(settings).toMatch(/if \(first && section === SETTINGS_SECTIONS\[0\]\[0\]\) return;\s*scrollToSec\(section\);/);
    expect(settings).toContain('if (sec !== section) quietRef.current = true;');   // 법인 고르기로 주소가 바뀐 것은 스크롤하지 않는다
  });
  it('행의 편집 단추는 행 누름(구성원 펼침)으로 번지지 않는다', () => {
    expect(main).toContain('onClick={(e) => { e.stopPropagation(); onEdit(s); }}');
    expect(main).toContain('<th className="svi-act" data-nosort><span className="svi-sr">동작</span></th>');
  });
  it('확인할 것 띠 · 저장 대기는 따로 · 재조회 실패 띠는 설정 화면에도', () => {
    expect(main).toContain("noticeItems(d.meta, corpName, { scoped: !!d.scoped, faultsOff:");
    // 띠는 시안대로 법인별 · 서비스 탭에만(A_Corp · A_Narrow) — 정리할 것 · 서비스별 판에는 띠가 없다
    expect(main).toContain("{axisShown === 'corp' && view === 'svc' ? strip : null}");
    expect(main).toMatch(/\{d\.meta\?\.storeUnsaved \? <div className="card" style=\{\{ padding: '8px 12px', borderLeft: '3px solid var\(--red\)'/);
    expect(main).toContain('{onSettings ? <SvcInvSettings d={d} route={route} op={op} busy={busy} corpName={corpName} writableOf={writableOf} servicesOf={servicesOf} onBack={onBack} title={title}>{banners}</SvcInvSettings> : null}');
    // 재반증 3: 가려 둔 본 화면은 설정에 있는 동안 다시 읽지 않는다(숨은 정리할 것 · 구성원 패널의 /queues)
    expect(main).toContain("if (route.view !== 'settings') mainKeyRef.current = reloadKey;");
    expect([...main.matchAll(/reloadKey=\{mainReloadKey\}/g)]).toHaveLength(2);   // 정리할 것 · 전역 축(v3.117 '목록' 보기 삭제 — 제안 16)
    expect(main).toContain('const peek = useMembersPeek(peekQuery, mainReloadKey);');   // 펼친 행 구성원도 같은 키
    expect(main).toMatch(/<TodoView [^>]*reloadKey=\{mainReloadKey\}/);
    expect(settings).toMatch(/\{children\}/);
  });
  it('구성원 패널의 좁은 표시(v3.117 판 폭 420)는 넓은 열을 뺀다', () => {
    expect(drawer).toMatch(/<MembersPanel [^>]*compact/);
    expect(parts).toContain("{compact ? null : <th>소속 근거</th>}");
    expect(parts).toMatch(/minWidth=\{compact \? 330 :/);   // v3.117 반증 7 — 440 이면 판 안쪽(약 348px)에서 열이 가로 스크롤 뒤로 숨었다
  });
  it('글자 링크는 이 화면 링크 색(전역 링크 색이 없다 — v3.117 은 .svi 안의 a 전부에 시안 링크 색) · 공용 드로어 폭은 스크롤 막대를 뺀 폭', () => {
    expect(css).toContain('.svi a { color: var(--svi-link); }');
    expect(css).toMatch(/\.svi \{ --svi-text2: #c8d6e8;[^}]*--svi-link: #7fb2ff;/);
    expect(main).toMatch(/<div (?:ref=\{rootRef\} )?className=\{`svi\$\{narrow \? ' narrow' : ''\}`\} onClickCapture=\{onLinkCapture\}>/);   // 설정 · 판 · 정리할 것 · 전역 축이 모두 이 안에 그려진다
    expect(css).toMatch(/\.svcinv-a \{ color: var\(--accent\);/);
    const hub = fs.readFileSync(new URL('../vms/vmHub.css', import.meta.url), 'utf8');
    expect(hub).toContain('width: min(640px, 100%);');
    expect(hub).not.toMatch(/\.vmh-drawer \{[^}]*100vw/);
  });
  it('좁은 화면 기준 폭(1100px) · 설정 절 클래스는 본 화면 절(svi-sec)과 이름이 겹치지 않는다', () => {
    expect(main).toContain("const NARROW_Q = '(max-width: 1099px)'");
    // Chromium 실측(v3.117): 설정 절을 svi-sec 로 지었더니 본 화면의 '.svi-sec { flex: 999 1 640px }' 이 세로 칸에서 높이 640px 로 늘렸다
    expect(settings).not.toMatch(/className="svi-sec[" -]/);
    expect(fnBody(queues, 'RulesView')).not.toMatch(/svi-sec[" -]/);
    const at = css.indexOf('/* v3.117 설정 한 쪽 5절');
    expect(at).toBeGreaterThan(0);
    expect(css.slice(at, css.indexOf('.svi-stag {', at))).not.toMatch(/\.svi-sec\b/);
    expect(css).toContain('.svi-order > ol > li {');   // 칩 모양이 '각 단계 자세히' 목록(ul li)에 번지지 않게(Chromium 실측)
  });
  it('문구 규약 — 백틱 인용 없음(BoldText 는 ** 만) · 대문자 변환 없음', () => {
    for (const src of [main, settings, drawer, globalAxis, queues]) {
      expect(src).not.toMatch(/>[^<>{}\n]*`[^<>{}\n]*</);   // JSX 글자 노드 안의 백틱(값 인용은 ‘ ’ — 템플릿 문자열 코드는 대상 아님)
    }
    expect(css.slice(css.indexOf('.svi {'), css.indexOf('.svi-stag {'))).not.toMatch(/text-transform/);
  });
});

describe('설정 절의 권한 표지 = 서버 연산 표(시안 5절 — 구현 때 API 판정과 대조해 고정)', () => {
  const opsSrc = stripComments(fs.readFileSync(new URL('../../../../server/src/servicemap/ops.js', import.meta.url), 'utf8'));
  const routeSrc = stripComments(fs.readFileSync(new URL('../../../../server/src/routes/api/svcInventory.js', import.meta.url), 'utf8'));
  const namesIn = (s) => new Set([...s.matchAll(/^ {2}'([a-zA-Z]+\.[a-zA-Z]+)'\(/gm)].map((m) => m[1]));
  const corpAt = opsSrc.indexOf('export const CORP_OPS = {');
  const fleetAt = opsSrc.indexOf('export const FLEET_OPS = {');
  const CORP = namesIn(opsSrc.slice(corpAt, fleetAt));
  const FLEET = namesIn(opsSrc.slice(fleetAt));
  // 연산 표 밖에서 라우트가 따로 전체 범위 관리자로 묶는 연산(store.reset · corp.purge).
  const ROUTE_FLEET = new Set([...((routeSrc.match(/if \(fleetOp((?: \|\| op === '[a-zA-Z.]+')+)\)/) || [])[1] || '').matchAll(/'([a-zA-Z.]+)'/g)].map((m) => m[1]));
  const opsOf = (...bodies) => [...new Set(bodies.flatMap((b) => [...b.matchAll(/op: '([a-zA-Z]+\.[a-zA-Z]+)'/g)].map((m) => m[1])))];
  const SECTION_OPS = {
    rules: opsOf(fnBody(queues, 'RulesView'), fnBody(queues, 'BmRuleAdd')),
    globals: opsOf(fnBody(settings, 'GlobalsSection'), fnBody(settings, 'GlobalEdit')),
    folders: opsOf(fnBody(settings, 'FoldersSection')),
    tags: opsOf(fnBody(settings, 'TagsSection')),
    maint: opsOf(fnBody(settings, 'MaintSection'), fnBody(settings, 'OrphanBar')),
  };
  it('서버 연산 표를 읽었다(빈 집합으로 통과하지 않게)', () => {
    expect(CORP.has('folder.add') && CORP.has('rule.add') && CORP.has('service.update')).toBe(true);
    expect(FLEET.has('global.add') && FLEET.has('settings.tagCategory')).toBe(true);
    expect([...ROUTE_FLEET].sort()).toEqual(['corp.purge', 'store.reset']);
    for (const k of Object.keys(SECTION_OPS)) expect(SECTION_OPS[k].length, k).toBeGreaterThan(0);
  });
  it('절마다 쓰는 연산의 게이트 종류 = 그 절의 권한 표지', () => {
    const gateOf = (o) => (FLEET.has(o) || ROUTE_FLEET.has(o) ? 'fleet' : CORP.has(o) ? 'corp' : 'unknown');
    // 전역 서비스 절의 '연결'(service.update)은 서버에서 법인 쓰기 연산이지만 이 절은 전체 범위 관리자 절이라
    // 화면이 d.canFleet **그리고** 그 법인 쓰기 범위일 때만 연다(시안 Settings › 전역 연결이 없는 법인 서비스 — 법인 쓰기 범위는 판의 '편집' 에서 연결한다).
    const gs = fnBody(settings, 'GlobalsSection');
    expect(gs).toContain('const can = fleet && writableOf(u.corp) && !orphan;');   // v3.117 5축 2-1 — 등록 해제 법인은 서버가 쓰기를 막는다
    expect(gs.slice(gs.indexOf('const can = fleet && writableOf(u.corp) && !orphan;'))).toMatch(/\{can && globals\.length \? \([\s\S]*op: 'service\.update'/);
    const fleetGated = { globals: new Set(['service.update']) };
    for (const [k, , who] of SETTINGS_SECTIONS) {
      const gates = new Set(SECTION_OPS[k].map((o) => (fleetGated[k]?.has(o) ? 'fleet' : gateOf(o))));
      expect(gates.has('unknown'), `${k}: ${SECTION_OPS[k].join(',')}`).toBe(false);
      expect(who.includes('전체 범위 관리자'), `${k} 표지 '${who}' · 연산 ${SECTION_OPS[k].join(',')}`).toBe(gates.has('fleet'));
      expect(who.includes('법인 쓰기 범위'), `${k} 표지 '${who}' · 연산 ${SECTION_OPS[k].join(',')}`).toBe(gates.has('corp'));
    }
  });
});

describe('드로어 — 편집 보존 · 닫기 확인 · 포커스(반증 4 · 5축 2 · 3)', () => {
  it('속성 탭은 탭을 바꿔도 내리지 않는다(가린다) — 조건부로 그리지 않는다', () => {
    expect(drawer).not.toMatch(/tab === 'attr' \? \(/);
    expect(drawer).toMatch(/<div hidden=\{tab !== 'attr'\}>\s*<AttrCard key=\{s\.id\}/);
  });
  it('저장하지 않은 편집이 있으면 ✕ · ← · Esc · 설정 링크 · 판 밖 동작(closeRef)이 묻는다 · 저장 뒤에는 판을 닫지 않고 읽기 상태로', () => {
    expect(drawer).toContain("const leaveOk = () => !dirtyRef.current || window.confirm(");
    expect(drawer).not.toContain('vmh-drawer-overlay');   // 모달 아님 — 덮개가 없다(시안 B_Main)
    expect(drawer).not.toContain('<EscClose');
    expect(drawer).toMatch(/if \(layered\) return undefined;\s*const onKey = \(e\) => \{\s*if \(e\.key !== 'Escape' \|\| e\.defaultPrevented \|\| e\.isComposing \|\| e\.keyCode === 229\) return;/);
    expect(drawer).toMatch(/aria-label="닫기" title="닫기\(Esc\)" onClick=\{requestClose\}/);
    expect(drawer).toMatch(/className="svi-back" aria-label="목록으로" title="목록으로\(뒤로 가기와 같음\)" onClick=\{requestClose\}/);
    // 판 밖에서 판을 바꾸는 동작(다른 서비스 · 트리 · 보는 방식 · 전역 링크 · 뒤로 가기)도 같은 확인을 탄다
    expect(drawer).toMatch(/if \(!closeRef\) return undefined;\s*closeRef\.current = \(\) => leaveOk\(\);\s*return \(\) => \{ if \(closeRef\.current\) closeRef\.current = null; \};/);
    expect(main).toContain('const panelLeaveOk = () => (closeRef.current ? closeRef.current() : true);');
    expect(main).toContain("if (attrFor && attrFor !== s.id && !panelLeaveOk()) return;");
    expect(main).toMatch(/const setAxis = \(a\) => \{\s*if \(a === axisShown && a === axis\) return;[\s\S]{0,260}if \(!panelLeaveOk\(\)\) return;/);
    expect(main).toMatch(/onGlobal=\{\(gid\) => \{ if \(!panelLeaveOk\(\)\) return;/);
    // 판 안 '규칙은 설정' 링크의 확인은 본 화면 뿌리의 링크 가로채기 하나가 한다(v3.117 — 머리 '설정' · 정리할 것 링크와 같은 확인 · 두 번 묻지 않게)
    expect(drawer).toContain("<a href={svcInvHashOf('settings', 'rules', s.corp)}>규칙은 설정 › 소속 규칙에서 →</a>");
    expect(main).toContain('onClickCapture={onLinkCapture}');
    expect(drawer).not.toMatch(/onClick=\{\(\) => onClose\(s\.id\)\}/);
    expect(drawer).toContain("onDirty={(x) => { dirtyRef.current = x; }}");
    // 편집 여부는 마지막으로 저장한 값과 비교 — 저장은 됐는데 다시 읽기만 실패한 경우를 '저장 안 함' 으로 묻지 않게
    expect(drawer).toContain("const dirty = !!writable && !!editing && ['tier', 'owner', 'note', 'path', 'globalId', 'name'].some((k) => v[k] !== base[k]);");
    expect(drawer).toMatch(/\.then\(\(r\) => \{ setStaleWarn\(!!r\?\.reloadFailed\); if \(r\) setBase\(v\); if \(r && !r\.reloadFailed\) setEditing\(false\);/);
    expect(drawer).not.toMatch(/onClose\?\.\(s\.id\)/);
  });
  it('판은 모달이 아니다 — Tab 을 가두지 않는다(표 · 트리로 나갈 수 있다) · 처리 중에 닫으면 처리 중이라고 말한다', () => {
    // v3.117 시안 B_Main: 표 옆에 붙는 패널 — 예전 모달 드로어의 Tab 가두기(onTrap)를 걷었다
    expect(drawer).not.toContain('onTrap');
    expect(drawer).not.toMatch(/key !== 'Tab'/);
    // 처리 중 문구는 '저장하지 않은' 이라 단정하지 않는다(보낸 처리는 계속 · 보내지 않은 편집만 사라진다 — 반증 3회차 4)
    expect(drawer).toMatch(/window\.confirm\(busy\s*\? '처리 중인 작업이 있습니다 — 닫아도 그 처리는 계속되고 결과는 화면 위 알림에 보입니다\. 아직 보내지 않은 속성 편집은 사라집니다\./);
  });
  it('위에 뜬 층(고정 창)이 있으면 판의 Esc 는 쉰다 · 고정 창은 포커스를 받고 돌려준다', () => {
    expect(drawer).toMatch(/onPin, reloadKey, layered = false,/);
    expect(main).toContain('reloadKey={reloadKey} layered={!!pin}');
    const pinSrc = read('./svcInventory/PinModal.jsx');
    expect(pinSrc).toContain('qRef.current?.focus({ preventScroll: true })');
    expect(pinSrc).toContain('if (back?.isConnected) back.focus({ preventScroll: true });');
    expect(pinSrc).toContain('<input ref={qRef} className="input" value={q}');
  });
  it('열 때 포커스를 드로어로 · 닫을 때 원래 자리로(VmDrawer 와 같은 규약)', () => {
    expect(drawer).toMatch(/<aside ref=\{rootRef\} className=\{`svi-panel[^>]*tabIndex=\{-1\}>/);
    expect(drawer).not.toContain('role="dialog"');
    expect(drawer).toContain('rootRef.current?.focus({ preventScroll: true })');
    expect(drawer).toContain('backRef.current?.focus?.({ preventScroll: true })');
  });
  it('소속 근거 — 규칙이 없을 때 ‘고정으로만’ 이라 하지 않는다 · 이름으로 들어온 수(byName)를 보인다', () => {
    expect(drawer).not.toContain('고정으로만');
    expect(drawer).toContain('스캔 엔트리 라벨 · 태그 값이 서비스 이름과 같을 때 들어옵니다');
    expect(drawer).toMatch(/const byName = s\.stat\?\.byName \|\| \{\};/);
  });
  it('내보내기는 쓰는 것만(DRAWER_TABS · AttrCard 는 파일 안에서만)', () => {
    expect(drawer).not.toMatch(/export (const DRAWER_TABS|function AttrCard)/);
  });
});

describe('그 밖의 점검 반영(5축 6 · 7 · 8 · 9 · 반증 5)', () => {
  it('설정 › 전역 서비스 표는 시안 열(이름 · 등급 · 전역 담당 · 연결된 법인)만 — 구성원 수 칸이 없어 부분 합 표지도 없다', () => {
    const gs = fnBody(settings, 'GlobalsSection');
    expect(gs).not.toContain('partialText');
    const heads = [...gs.matchAll(/<th(?: [^>]*)?>([^<{]*)</g)].map((m) => m[1].trim()).filter(Boolean);
    expect(heads.slice(0, 4)).toEqual(['이름', '등급', '전역 담당', '연결된 법인']);
  });
  it('유지 관리 — 저장 대기 중에는 ‘지금 정상입니다’ 라 하지 않는다', () => {
    expect(settings).toMatch(/\{d\.meta\?\.storeUnsaved \? '[^']*저장하지 못한 변경[^']*' : '지금 정상'\}/);
  });
  it('더 보기는 펼침(disclosure) — 메뉴라고 표시하지 않는다 · Esc 면 단추로 포커스를 돌린다', () => {
    expect(main).not.toContain('aria-haspopup');
    expect(parts).not.toContain('aria-haspopup');
    // 더 보기 · 새로고침 ▾ · ＋ 규칙 ▾ 은 공용 MoreMenu 하나(parts.jsx)
    expect(parts).toMatch(/if \(e\.key === 'Escape'\) \{ e\.preventDefault\(\); setOpen\(false\); try \{ btnRef\.current\?\.focus\(\);/);
    expect(parts).toContain('aria-expanded={open}');
  });
  it('없어진 ‘소속 규칙’ 탭으로 안내하지 않는다 — 그 규칙은 접어 둔 앞 화면의 것이라고 말한다(서버 409 · 물리서버 폴더 문구)', () => {
    const rd = (p2) => stripComments(fs.readFileSync(new URL(p2, import.meta.url), 'utf8'));
    expect(rd('../../../../server/src/servicemap/ops.js')).not.toContain('소속 규칙 탭에서');
    for (const f of ['../../../../server/src/routes/api/bmFolders.js', './BmFolders.jsx', './bmFoldersText.js', './bmFolders/folderMove.js']) {
      const src = rd(f);
      expect(src, f).not.toMatch(/서비스 인벤토리 › (설정 › )?소속 규칙/);
      expect(src, f).toContain('접어 둔 앞 서비스 인벤토리의 물리서버 폴더 규칙');
    }
  });
  it('죽은 34vh 트리 규칙을 지웠다(1100px 미만은 트리를 그리지 않는다)', () => {
    expect(css).not.toMatch(/\.svcinv-tree-box \{ max-height: 34vh; \}/);
  });
  it('반증 5: 짝 없는 서로게이트가 든 법인 id 로 주소를 만들어도 던지지 않는다(법인을 빼고 연다)', () => {
    expect(() => svcInvHashOf('settings', 'folders', 'x\uD800y')).not.toThrow();
    expect(svcInvHashOf('settings', 'folders', 'x\uD800y')).toBe('#/tools/svc-inventory/settings/folders');
    expect(svcInvHashOf('settings', 'folders', 'a:b')).toBe('#/tools/svc-inventory/settings/folders/a%3Ab');
  });
});

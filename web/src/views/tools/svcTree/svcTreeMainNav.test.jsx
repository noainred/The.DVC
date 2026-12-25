/**
 * 서비스 인벤토리 본 화면 — 왼쪽 **한 트리를 실제로 눌러 본다**(test/_miniReact.js · 시안 docs/design/svc-inventory-tree 4절 ‘동작’).
 *   머리의 글 · 화살표 · 서비스 줄 · 법인 쪽 줄 · 오른쪽 칸에서 누른 것 · 찾기 · 설정에 다녀옴 — 고른 줄 · 편 묶음 · 기억(svcTree.groups)이 어떻게 바뀌는가.
 *   DOM 이 없다 — 초점 · 붙는 자리 · 실제 스크롤은 Chromium 으로 본다. 스크롤 자리의 계산은 svcTreeCorpView.test.jsx(jumpTop)가 고정하고,
 *   그 계산이 화면에 **이어져 있는지**(머리를 눌렀을 때 · 고른 줄 맞춤 · 좁은 화면의 칸 닫기)는 맨 아래 'ref 대역' 묶음이 본다(H.setDom — 스크롤 칸의 scrollTop · 칸의 폭을 흉내 낸다).
 *   오른쪽 칸(Detail)은 받은 것만 적어 두는 대역이다 — 무엇을 보이라고 받았는지(t) · 누름을 돌려주는 길(onGo)만 쓴다.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const H = await vi.hoisted(async () => ({ ...(await import('../../../test/_miniReact.js')).makeMini(), api: {}, detail: null, store: new Map(), nav: null, setNav: null }));
vi.mock('react', async (orig) => H.mockReact(await orig()));
vi.mock('../../../api.js', async (orig) => ({ ...(await orig()), fetchJson: (...a) => H.api.fetchJson(...a), canCsv: () => false }));
vi.mock('./svcTreeSplit.css', () => ({}));
vi.mock('../../../components/ui.jsx', () => ({ Loading: () => <i data-loading="" />, ErrorBox: ({ error }) => <p role="alert">{String(error?.message || error)}</p> }));
vi.mock('./Detail.jsx', () => ({ Detail: (p) => { H.detail = p; return <section data-kind={p.t.kind}>{p.t.name}</section>; }, isLater: () => false }));
vi.mock('./CorpPicker.jsx', () => ({ CorpButton: ({ lay, onPick }) => <span>{[null, ...lay.groups].map((g) => <button key={g ? g.id : '*'} type="button" aria-label={`법인 고르기: ${g ? g.label : '전체'}`} onClick={() => onPick(g)} />)}</span>, CorpList: () => null }));
const { all, click, flush, textOf } = await import('../../../test/_miniReact.js'); const { Main } = await import('./Main.jsx'); const T = await import('./svcTreeText.js'); const P = await import('./svcTreeSplit.js');

const id = T.idOf; const C = T.corpIdOf;
const st = (vm) => ({ v: [vm, vm * 2, 0, vm * 1024, 0, vm * 10, 0, vm * 5, 0, 1], o: 0, on: vm, b: 0, k: [vm, vm, 0, 0, 0, 0], ko: 0 });
const F = (k, p, d, n, vm) => ({ k, p, d, n, s: st(vm) }); const V = (vc, vm, rows) => ({ vc, name: `vcenter-${vc}`, state: 'ok', mode: 'list', hid: [0, 0, 0], s: st(vm), rows });
const VCS = [V('kr1', 40, [F('f:1', '', 1, 'Commerce', 30), F('f:2', 'f:1', 2, 'Web', 20), F('f:4', '', 1, 'Data', 6)]), V('kr2', 10, [F('f:9', '', 1, 'Commerce', 10)]), V('us1', 25, [F('f:1', '', 1, 'Commerce', 25)])];
const DATA = { ok: true, rev: '1', at: '2026-12-25T00:00:00Z', vcs: VCS, total: st(75), corps: { list: [{ id: 'kr', name: 'KR', label: 'KR 법인', vcs: ['kr1', 'kr2'], s: st(50) }, { id: 'us', name: 'US', label: 'US 법인', vcs: ['us1'], s: st(25) }] },
  svcs: { by: 'corp', rest: st(4), restBy: {}, list: [{ id: 'commerce', n: 'Commerce', s: st(65), corps: [{ id: 'kr', label: 'KR 법인', s: st(40), at: [['kr1', 'f:1'], ['kr2', 'f:9']] }, { id: 'us', label: 'US 법인', s: st(25), at: [['us1', 'f:1']] }] }, { id: 'data', n: 'Data', s: st(6), corps: [{ id: 'kr', label: 'KR 법인', s: st(6), at: [['kr1', 'f:4']] }] }] } };

/** 설정 화면과 탐색 상태(nav)를 같이 쓰는 틀(SvcTree.jsx 와 같다) — show 를 끄면 설정에 가 있는 것이다(본 화면은 사라지고 nav 는 남는다). */
function Host({ show = true }) { const [nav, setNav] = React.useState(() => ({ sel: '', opened: new Set() })); H.nav = nav; H.setNav = setNav; return show ? <Main title="서비스 인벤토리" nav={nav} setNav={setNav} /> : <i />; }
let data; let roots;
beforeEach(() => {
  H.store = new Map(); H.detail = null; data = DATA; roots = [];
  vi.stubGlobal('window', { localStorage: { getItem: (k) => (H.store.has(k) ? H.store.get(k) : null), setItem: (k, v) => { H.store.set(k, String(v)); }, removeItem: (k) => { H.store.delete(k); } }, addEventListener() {}, removeEventListener() {}, innerHeight: 900, scrollY: 0 });
  vi.stubGlobal('document', { activeElement: null, body: null, querySelector: () => null });
  H.api = { fetchJson: (url) => (String(url).endsWith('/find') ? new Promise(() => {}) : Promise.resolve(data)) };
});
afterEach(() => { for (const r of roots) H.unmount(r); vi.unstubAllGlobals(); });

const open = async () => { const r = H.mount(<Host />); roots.push(r); await flush(); return r; };
const away = async (r) => { H.update(r, <Host show={false} />); await flush(); }; const back = async (r) => { H.update(r, <Host />); await flush(); };
const has = (n, c) => new RegExp(`(?:^| )${c}(?: |$)`).test(n.props?.className || ''); const nm = (row) => textOf(all(row, (n) => n.type === 'button' && n.props.className === 'nm')[0]).replace(/ · \d+단계$/, '');   // 폴더 줄의 이름 단추에는 화면 읽기용 단계 글이 붙는다
/** 줄 — kind: 'gh' 머리 · 'sv' 서비스 줄 · 'fr' 찾은 줄 · '' 법인 쪽 줄. 이름이 같은 줄이 여럿이면 첫 줄. */
const row = (r, name, kind = '') => { const x = all(r, (n) => n.type === 'div' && has(n, 'svp-r') && ['gh', 'sv', 'fr'].every((k) => has(n, k) === (k === kind)) && nm(n).startsWith(name))[0]; if (!x) throw new Error(`줄 ${name}(${kind || '트리'}) 이 없다`); return x; };
const press = async (node, ev = { stopPropagation() {}, preventDefault() {} }) => { node.props.onClick(ev); await flush(); };
const arrow = async (r, label) => { const ev = { stopPropagation: vi.fn(), preventDefault() {} }; expect(click(r, label), label).toBe(true); await flush(); return ev; };
const heads = (r) => Object.fromEntries(all(r, (n) => n.type === 'button' && /^(서비스별|법인별|vCenter별) (접기|펴기)$/.test(n.props['aria-label'] || '')).map((n) => [n.props['aria-label'].split(' ')[0], n.props['aria-expanded']]));
const picked = (r) => all(r, (n) => n.type === 'div' && has(n, 'svp-r') && has(n, 'sel')).map(nm); const marked = (r) => all(r, (n) => n.props?.['aria-current'] === 'true').length;
const lines = (r) => all(r, (n) => n.type === 'div' && has(n, 'svp-r')).map(nm); const stored = () => (H.store.has('svcTree.groups') ? H.store.get('svcTree.groups') : null);
const type = async (r, v) => { all(r, (n) => n.type === 'input' && n.props.type === 'search')[0].props.onChange({ target: { value: v } }); await flush(); }; const typed = (r) => all(r, (n) => n.type === 'input' && n.props.type === 'search')[0].props.value;
const shown = () => [H.detail.t.kind, H.detail.t.name];

describe('한 트리 — 처음 모습과 머리(시안 4절 · 결정 1 ~ 3)', () => {
  it('처음: 법인별을 펴고 그 머리를 고른 것으로 시작한다 · 서비스별은 접혀 있다 · 기억에 쓴 것이 없다', async () => {
    const r = await open(); expect(heads(r)).toEqual({ 서비스별: false, 법인별: true }); expect(picked(r)).toEqual(['법인별']); expect(marked(r)).toBe(1); expect(shown()).toEqual(['all', '전체 법인']); expect(H.detail.svcs, '법인 쪽을 볼 때 오른쪽 칸에 서비스 목록을 넘기지 않는다').toBe(null);
    expect(lines(r)).toEqual(['서비스별', '법인별', 'KR 법인', 'US 법인']); expect(stored()).toBe(null); expect(textOf(all(r, (n) => has(n, 'svp-ph'))[0])).toBe('탐색VM');
  });
  it('접힌 머리의 글 = 그 묶음의 전체 보기 + 펴기 · 화살표 = 접기와 펴기만(고른 것 · 오른쪽 칸은 그대로)', async () => {
    const r = await open(); await press(row(r, '서비스별', 'gh')); expect(heads(r)).toEqual({ 서비스별: true, 법인별: true }); expect(picked(r)).toEqual(['서비스별']); expect(shown()).toEqual(['svcAll', '전체 서비스']); expect(H.detail.svcs).not.toBe(null); expect(stored()).toBe('svc,corp'); expect(H.nav.grp).toBe('svc');
    expect(lines(r)).toEqual(['서비스별', 'Commerce', 'Data', '법인별', 'KR 법인', 'US 법인']);
    // 화살표 — 머리의 고르기(줄의 onClick)로 번지지 않는다
    const b = all(r, (n) => n.type === 'button' && n.props['aria-label'] === '법인별 접기')[0]; const ev = { stopPropagation: vi.fn(), preventDefault() {} }; b.props.onClick(ev); await flush(); expect(ev.stopPropagation).toHaveBeenCalledTimes(1);
    expect(heads(r), '다른 묶음은 그대로').toEqual({ 서비스별: true, 법인별: false }); expect(picked(r)).toEqual(['서비스별']); expect(shown()).toEqual(['svcAll', '전체 서비스']); expect(stored()).toBe('svc');
    await arrow(r, '서비스별 접기'); expect(heads(r)).toEqual({ 서비스별: false, 법인별: false }); expect(stored(), '둘 다 접음 = 빈 글').toBe(''); expect(picked(r), '머리를 고른 동안에는 접어도 다시 펴지 않는다').toEqual(['서비스별']); expect(lines(r)).toEqual(['서비스별', '법인별']);
    await arrow(r, '법인별 펴기'); expect(heads(r), '펴기도 그 묶음만').toEqual({ 서비스별: false, 법인별: true }); expect(stored()).toBe('corp'); expect(shown()).toEqual(['svcAll', '전체 서비스']);
    await press(row(r, '법인별', 'gh')); expect(picked(r)).toEqual(['법인별']); expect(shown()).toEqual(['all', '전체 법인']); expect(H.nav.grp).toBe('corp');
  });
  it('접고 편 상태는 이 브라우저에 기억한다 — 다시 들어오면 그대로(옛 판의 보는 기준 값은 읽지 않는다)', async () => {
    H.store.set('svcTree.groups', 'svc'); H.store.set('svcTree.by', 'svc'); const r = await open(); expect(heads(r)).toEqual({ 서비스별: true, 법인별: false }); expect(picked(r), '고른 것은 처음처럼 법인별 머리').toEqual(['법인별']); expect(shown()).toEqual(['all', '전체 법인']);
    H.unmount(r); H.store.set('svcTree.groups', ''); const r2 = await open(); expect(heads(r2)).toEqual({ 서비스별: false, 법인별: false });
  });
});

describe('한 트리 — 고른 줄은 트리에 하나', () => {
  it('서비스 줄을 고르면 법인 쪽에서 고른 줄이 풀리고, 법인 쪽 줄을 고르면 서비스가 풀린다', async () => {
    const r = await open(); await arrow(r, '서비스별 펴기'); await press(row(r, 'Commerce', 'sv')); expect(picked(r)).toEqual(['Commerce']); expect(marked(r)).toBe(1); expect(shown()).toEqual(['svc', 'Commerce']); expect(H.nav).toMatchObject({ grp: 'svc', svc: 'commerce' });
    await press(row(r, 'KR 법인')); expect(picked(r)).toEqual(['KR 법인']); expect(marked(r)).toBe(1); expect(shown()).toEqual(['corp', 'KR 법인']); expect(H.nav).toMatchObject({ grp: 'corp', sel: C('kr') }); expect(H.detail.svcs).toBe(null);
    await press(row(r, 'Data', 'sv')); expect(picked(r)).toEqual(['Data']); expect(shown()).toEqual(['svc', 'Data']); expect(H.nav.sel, '법인 쪽에서 골랐던 줄은 지우지 않는다(트리에는 표시하지 않는다)').toBe(C('kr'));
  });
  it('오른쪽 칸에서 누른 것도 같은 규칙 — 서비스 · 줄 · 서비스가 있는 곳(법인별 묶음의 그 폴더까지 펴서 고르고 찾는 글은 지운다)', async () => {
    const r = await open(); await arrow(r, '법인별 접기'); H.detail.onGo({ svc: 'data' }); await flush(); expect(heads(r), '고른 서비스가 든 묶음을 편다 — 다른 묶음은 접힌 채').toEqual({ 서비스별: true, 법인별: false }); expect(picked(r)).toEqual(['Data']); expect(stored()).toBe('svc');
    await type(r, 'web'); expect(typed(r)).toBe('web'); H.detail.onGo({ place: ['kr1', 'f:2'] }); await flush(); expect(typed(r)).toBe(''); expect(heads(r)).toEqual({ 서비스별: true, 법인별: true }); expect(picked(r)).toEqual(['Web']); expect(shown()).toEqual(['folder', 'Web']);
    for (const k of [C('kr'), id('kr1', ''), id('kr1', 'f:1')]) expect(H.nav.opened.has(k), `위 줄 ${k} 이 펴졌다`).toBe(true); expect(H.nav.grp).toBe('corp');
    H.detail.onGo({ sel: C('us') }); await flush(); expect(picked(r)).toEqual(['US 법인']); expect(H.nav.grp).toBe('corp');
    H.detail.onGo({ svc: 'data' }); await flush(); H.detail.onGo({ sel: C('kr') }); await flush(); expect(H.nav.grp, '서비스를 보다가 줄로 가면 법인 쪽으로').toBe('corp'); expect(picked(r)).toEqual(['KR 법인']); expect(shown()).toEqual(['corp', 'KR 법인']);
  });
});

describe('한 트리 — 길 펴기: 사람이 고른 때 한 번, 접은 것은 그대로', () => {
  it('머리를 거쳐 같은 서비스를 다시 골라도 접힌 묶음을 편다(반증 2026-12-26 — 고른 줄이 트리에 없었다)', async () => {
    const r = await open(); await arrow(r, '서비스별 펴기'); await press(row(r, 'Commerce', 'sv')); await press(row(r, '서비스별', 'gh')); expect(shown()).toEqual(['svcAll', '전체 서비스']); await arrow(r, '서비스별 접기'); expect(heads(r).서비스별).toBe(false);
    H.detail.onGo({ svc: 'commerce' }); await flush(); expect(shown()).toEqual(['svc', 'Commerce']); expect(heads(r).서비스별).toBe(true); expect(picked(r)).toEqual(['Commerce']);
  });
  it('법인 쪽도 같다 — 머리 → 접기 → 같은 법인 줄', async () => {
    const r = await open(); await press(row(r, 'KR 법인')); await press(row(r, '법인별', 'gh')); await arrow(r, '법인별 접기'); expect(lines(r)).toEqual(['서비스별', '법인별']);
    H.detail.onGo({ sel: C('kr') }); await flush(); expect(heads(r).법인별).toBe(true); expect(picked(r)).toEqual(['KR 법인']);
  });
  it('줄을 고른 채 접은 묶음은 그대로다 — 자료를 다시 받아도 · 보기를 바꿔도 · 고르지 않고 찾다 지워도 · 설정에 다녀와도(기억도 바뀌지 않는다)', async () => {
    const r = await open(); await arrow(r, '서비스별 펴기'); await press(row(r, 'Commerce', 'sv')); await arrow(r, '서비스별 접기'); expect(stored()).toBe('corp'); expect(picked(r), '접힌 묶음 안의 줄은 표시가 없다').toEqual([]); expect(shown()).toEqual(['svc', 'Commerce']);
    click(r, 'VM 만'); await flush(); expect(heads(r).서비스별).toBe(false);
    await type(r, 'zz'); expect(lines(r)).toEqual([]); await type(r, ''); expect(heads(r).서비스별, '찾는 글을 넣었다 지움').toBe(false); expect(stored()).toBe('corp');
    await away(r); await back(r); expect(shown()).toEqual(['svc', 'Commerce']); expect(heads(r).서비스별, '설정에 다녀옴').toBe(false); expect(stored()).toBe('corp'); expect(H.nav.path, '폈던 줄의 열쇠는 설정과 같이 쓰는 nav 에 남는다').toBe('s:commerce');
    data = { ...DATA, rev: '2' }; await away(r); await back(r); expect(heads(r).서비스별, '다시 받은 자료').toBe(false);
  });
  it('설정에서 줄을 고르고 돌아오면 그 줄이 고른 줄이다 — 서비스를 보다 갔어도 · 법인별을 접어 두었어도', async () => {
    const r = await open(); await arrow(r, '서비스별 펴기'); await press(row(r, 'Data', 'sv')); await arrow(r, '법인별 접기'); expect(stored()).toBe('svc');
    await away(r); H.setNav((c) => P.navTo.row(c, id('kr1', 'f:2'))); await flush(); await back(r);
    expect(shown()).toEqual(['folder', 'Web']); expect(heads(r)).toEqual({ 서비스별: true, 법인별: true }); expect(picked(r)).toEqual(['Web']); expect(H.nav.opened.has(id('kr1', 'f:1'))).toBe(true);
  });
  it('법인 고르기로 법인을 바꿔도 접어 둔 묶음은 그대로다(사람이 줄을 고른 것이 아니다) — 그 법인에 없는 서비스였으면 전체 서비스(머리)로', async () => {
    const r = await open(); await arrow(r, '서비스별 펴기'); await press(row(r, 'Data', 'sv')); await arrow(r, '서비스별 접기'); click(r, '법인 고르기: KR 법인'); await flush(); expect(H.store.get('svcTree.corp')).toBe('kr'); expect(heads(r).서비스별, '접어 둔 묶음은 그대로').toBe(false); expect(shown()).toEqual(['svc', 'Data']);
    await arrow(r, '서비스별 펴기'); expect(picked(r)).toEqual(['Data']);
    click(r, '법인 고르기: US 법인'); await flush(); expect(shown()).toEqual(['svcAll', '전체 서비스']); expect(picked(r)).toEqual(['서비스별']); expect(lines(r).slice(0, 2), 'US 법인의 서비스만').toEqual(['서비스별', 'Commerce']);
  });
  it('법인이 바뀌어 고른 줄 위의 줄이 달라지면 그 줄들만 편다 — 접어 둔 묶음은 그대로(펴면 고른 줄이 보인다)', async () => {
    const r = await open(); click(r, '법인 고르기: KR 법인'); await flush(); H.detail.onGo({ place: ['kr1', 'f:2'] }); await flush(); expect(picked(r)).toEqual(['Web']); expect(H.nav.opened.has(C('kr')), '한 법인만 볼 때는 법인 줄이 없다').toBe(false);
    await arrow(r, '법인별 접기'); click(r, '법인 고르기: 전체'); await flush(); expect(heads(r).법인별, '접어 둔 묶음은 그대로').toBe(false); expect(H.nav.opened.has(C('kr')), '새로 생긴 위 줄(법인 줄)은 펴 둔다').toBe(true);
    await arrow(r, '법인별 펴기'); expect(picked(r)).toEqual(['Web']);
  });
  it('법인 목록을 잠깐 읽지 못해 묶는 꼴이 바뀌어도(법인별 ↔ vCenter별) 접어 둔 묶음은 그대로다(점검 2026-12-26 — 다시 펴졌다)', async () => {
    const r = await open(); H.detail.onGo({ place: ['kr1', 'f:2'] }); await flush(); await arrow(r, '법인별 접기'); expect(heads(r)).toEqual({ 서비스별: false, 법인별: false });
    data = { ...DATA, rev: '2', corps: { unread: true, list: [] } }; H.detail.onRev('2', DATA.at); await flush(); expect(H.detail.data.rev).toBe('2'); expect(heads(r), '법인 목록을 못 읽음 — vCenter별').toEqual({ 서비스별: false, vCenter별: false }); expect(shown()).toEqual(['folder', 'Web']);
    data = { ...DATA, rev: '3' }; H.detail.onRev('3', DATA.at); await flush(); expect(heads(r), '법인 목록이 돌아옴').toEqual({ 서비스별: false, 법인별: false }); expect(stored()).toBe('');
  });
  it('오른쪽 칸에서 그 법인의 이 서비스로 가면(고른 서비스는 같다) 접어 둔 묶음을 편다 — 사람이 고른 것이다', async () => {
    const r = await open(); await arrow(r, '서비스별 펴기'); await press(row(r, 'Commerce', 'sv')); await arrow(r, '서비스별 접기'); H.detail.onGo({ corp: 'us' }); await flush(); expect(H.store.get('svcTree.corp')).toBe('us'); expect(shown()).toEqual(['svc', 'Commerce']); expect(heads(r).서비스별).toBe(true); expect(picked(r)).toEqual(['Commerce']);
  });
  it('서비스를 고를 때는 법인 쪽의 위 줄을 펴지 않는다 — 법인 쪽에 고른 줄이 남아 있어도 접어 둔 법인 줄은 그대로', async () => {
    const r = await open(); H.detail.onGo({ place: ['kr1', 'f:2'] }); await flush(); expect(H.nav.opened.has(C('kr'))).toBe(true); await arrow(r, 'KR 법인 접기'); expect(H.nav.opened.has(C('kr'))).toBe(false);
    await arrow(r, '서비스별 펴기'); await press(row(r, 'Data', 'sv')); expect(picked(r)).toEqual(['Data']); expect(H.nav.sel, '법인 쪽에 고른 줄은 남아 있다').toBe(id('kr1', 'f:2')); expect(H.nav.opened.has(C('kr')), '서비스를 골랐다고 법인 줄을 다시 펴지 않는다').toBe(false);
  });
  it('사람이 접은 위 줄은 자료를 다시 받아 위 줄이 달라져도 그대로다 — 새로 생긴 위 줄만 편다(3차 점검: 법인 목록을 못 읽자 접어 둔 vCenter 줄이 펴졌다)', async () => {
    const r = await open(); H.detail.onGo({ place: ['kr1', 'f:2'] }); await flush(); expect(picked(r)).toEqual(['Web']); await arrow(r, 'vcenter-kr1 접기'); expect(H.nav.opened.has(id('kr1', ''))).toBe(false); expect(picked(r)).toEqual([]);
    data = { ...DATA, rev: '2', corps: { unread: true, list: [] } }; H.detail.onRev('2', DATA.at); await flush(); expect(H.detail.data.rev).toBe('2'); expect(heads(r)).toEqual({ 서비스별: false, vCenter별: true });
    expect(H.nav.opened.has(id('kr1', '')), '법인 목록을 못 읽음 — 접어 둔 vCenter 줄은 그대로').toBe(false); expect(shown()).toEqual(['folder', 'Web']);
    data = { ...DATA, rev: '3' }; H.detail.onRev('3', DATA.at); await flush(); expect(H.detail.data.rev).toBe('3'); expect(H.nav.opened.has(id('kr1', '')), '법인 목록이 돌아옴').toBe(false); expect(H.nav.opened.has(C('kr'))).toBe(true);
    await press(row(r, 'KR 법인')); H.detail.onGo({ place: ['kr1', 'f:2'] }); await flush(); expect(picked(r), '사람이 다시 고르면 편다').toEqual(['Web']);
  });
  it('접어 둔 법인 줄은 위 줄이 없어졌다 돌아와도 접힌 채다 — 법인 목록을 한 번 못 읽음(4차 점검: 바로 앞의 위 줄만 기억해 돌아온 법인 줄을 새 위 줄로 알고 다시 폈다)', async () => {
    const r = await open(); H.detail.onGo({ place: ['kr1', 'f:2'] }); await flush(); expect(picked(r)).toEqual(['Web']); expect(H.nav.opened.has(C('kr'))).toBe(true);
    await arrow(r, 'KR 법인 접기'); expect(H.nav.opened.has(C('kr'))).toBe(false); expect(picked(r)).toEqual([]);
    data = { ...DATA, rev: '2', corps: { unread: true, list: [] } }; H.detail.onRev('2', DATA.at); await flush(); expect(H.detail.data.rev).toBe('2'); expect(heads(r)).toEqual({ 서비스별: false, vCenter별: true }); expect(picked(r), '법인 줄이 없는 동안은 고른 줄이 보인다').toEqual(['Web']);
    data = { ...DATA, rev: '3' }; H.detail.onRev('3', DATA.at); await flush(); expect(H.detail.data.rev).toBe('3'); expect(heads(r)).toEqual({ 서비스별: false, 법인별: true });
    expect(H.nav.opened.has(C('kr')), '법인 목록이 돌아옴 — 접어 둔 법인 줄은 그대로').toBe(false); expect(picked(r)).toEqual([]); expect(H.nav.opened.has(id('kr1', '')), 'vCenter 줄은 펴 둔 채').toBe(true); expect(shown()).toEqual(['folder', 'Web']);
    await press(row(r, 'KR 법인')); H.detail.onGo({ place: ['kr1', 'f:2'] }); await flush(); expect(picked(r), '사람이 다시 고르면 편다').toEqual(['Web']);
  });
  it('접어 둔 법인 줄은 그 법인을 골랐다 ‘전체’ 로 돌아와도 접힌 채다 — 장애 없이 평소 조작만으로(4차 점검)', async () => {
    const r = await open(); H.detail.onGo({ place: ['kr1', 'f:2'] }); await flush(); expect(picked(r)).toEqual(['Web']); await arrow(r, 'KR 법인 접기'); expect(H.nav.opened.has(C('kr'))).toBe(false);
    click(r, '법인 고르기: KR 법인'); await flush(); expect(picked(r), '그 법인만 — 법인 줄이 없다').toEqual(['Web']); expect(lines(r)).not.toContain('KR 법인');
    click(r, '법인 고르기: 전체'); await flush(); expect(lines(r)).toContain('KR 법인'); expect(H.nav.opened.has(C('kr')), '전체로 — 접어 둔 채').toBe(false); expect(picked(r)).toEqual([]); expect(shown()).toEqual(['folder', 'Web']);
    for (let k = 0; k < 3; k += 1) { click(r, '법인 고르기: KR 법인'); await flush(); click(r, '법인 고르기: 전체'); await flush(); } expect(H.nav.opened.has(C('kr')), '몇 번을 오가도').toBe(false);
  });
  it('고른 줄이 나타나기 전에 접은 묶음은 그 줄이 나타나도 펴지 않는다 — 고른 뒤에 접은 것이 이긴다(3차 점검: 법인을 풀자 접어 둔 법인별이 펴지고 기억이 바뀌었다)', async () => {
    const r = await open(); click(r, '법인 고르기: KR 법인'); await flush(); H.setNav((c) => P.navTo.row(c, id('us1', 'f:1'))); await flush(); expect(picked(r), '지금 범위에 없는 줄 — 머리가 대신').toEqual(['법인별']); expect(H.nav.path).toBe('');
    await arrow(r, '법인별 접기'); expect(stored()).toBe(''); expect(H.nav.path, '길 펴기를 끝난 것으로').toBe(P.PATH_HELD);
    click(r, '법인 고르기: 전체'); await flush(); expect(shown()).toEqual(['folder', 'Commerce']); expect(heads(r).법인별, '접은 채').toBe(false); expect(stored(), '기억도 그대로').toBe(''); expect(H.nav.path).not.toBe(P.PATH_HELD);
    await arrow(r, '법인별 펴기'); expect(picked(r), '위 줄은 펴 두었다 — 묶음을 펴면 고른 줄이 보인다').toEqual(['Commerce']);
    // 접지 않았으면 그 줄이 나타날 때 편다(대역 동안 '방금 골랐다' 가 남는다) · 다른 묶음의 화살표는 상관없다
    H.unmount(r); H.store.set('svcTree.groups', ''); const r2 = await open(); click(r2, '법인 고르기: KR 법인'); await flush(); H.setNav((c) => P.navTo.row(c, id('us1', 'f:1'))); await flush(); await arrow(r2, '서비스별 펴기'); await arrow(r2, '서비스별 접기'); expect(H.nav.path, '다른 묶음을 접은 것은 상관없다').toBe('');
    click(r2, '법인 고르기: 전체'); await flush(); expect(heads(r2).법인별).toBe(true); expect(picked(r2)).toEqual(['Commerce']);
  });
  it('찾아서 고른 서비스 — 그 사이 서비스 목록을 받지 못했다가 돌아와도 고른 서비스가 든 묶음을 편다(3차 점검: 법인 쪽이 대신 보이는 동안 열쇠를 적어 안 펴졌다)', async () => {
    const r = await open(); await type(r, 'comm'); await press(row(r, 'Commerce', 'fr')); expect(shown()).toEqual(['svc', 'Commerce']);
    const { svcs, ...rest } = DATA; expect(svcs).toBeDefined(); data = { ...rest, rev: '2' }; H.detail.onRev('2', DATA.at); await flush(); expect(H.detail.data.rev).toBe('2');
    await type(r, ''); expect(heads(r), '서비스별 머리가 없다').toEqual({ 법인별: true }); expect(H.nav.path, '법인 쪽이 대신 보이는 동안에는 적지 않는다').toBe('');
    data = { ...DATA, rev: '3' }; H.detail.onRev('3', DATA.at); await flush(); expect(H.detail.data.rev).toBe('3'); expect(heads(r).서비스별, '목록이 돌아옴').toBe(true); expect(picked(r)).toEqual(['Commerce']); expect(shown()).toEqual(['svc', 'Commerce']);
  });
  it('고른 줄의 위 줄이 달라지면 새 위 줄을 편다 — 다른 사람이 폴더를 옮김: 자리에서 다시 받아도 · 설정에 다녀와도(반증 2026-12-26 — 고른 줄이 트리에 없었다) · 접어 둔 묶음은 그대로', async () => {
    const moved = (rev) => ({ ...DATA, rev, vcs: [V('kr1', 40, [F('f:1', '', 1, 'Commerce', 30), F('f:4', '', 1, 'Data', 6), F('f:2', 'f:4', 2, 'Web', 20)]), VCS[1], VCS[2]] });
    const r = await open(); H.detail.onGo({ place: ['kr1', 'f:2'] }); await flush(); expect(picked(r)).toEqual(['Web']); expect(H.nav.opened.has(id('kr1', 'f:4'))).toBe(false);
    data = moved('2'); H.detail.onRev('2', DATA.at); await flush(); expect(H.detail.data.rev).toBe('2'); expect(H.nav.opened.has(id('kr1', 'f:4')), '새 위 줄(Data)').toBe(true); expect(picked(r)).toEqual(['Web']); expect(shown()).toEqual(['folder', 'Web']);
    await away(r); data = { ...DATA, rev: '3' }; await back(r); expect(picked(r), '도로 옮겨짐 — 그 위 줄은 앞서 펴 두었다').toEqual(['Web']);
    H.unmount(r); const r2 = await open(); H.detail.onGo({ place: ['kr1', 'f:2'] }); await flush(); await away(r2); data = moved('4'); await back(r2); expect(picked(r2), '설정에 다녀오는 사이 옮겨짐').toEqual(['Web']);
    await arrow(r2, '법인별 접기'); data = { ...DATA, rev: '5' }; H.detail.onRev('5', DATA.at); await flush(); data = moved('6'); H.detail.onRev('6', DATA.at); await flush(); expect(heads(r2).법인별, '접어 둔 묶음은 그대로').toBe(false); await arrow(r2, '법인별 펴기'); expect(picked(r2)).toEqual(['Web']);
  });
  it('vCenter 가 하나인 법인의 합친 줄을 고른 채 그 vCenter 를 못 읽게 되면(줄이 법인 › vCenter 로 갈린다) 법인 줄을 펴 고른 줄이 보인다', async () => {
    const r = await open(); await press(row(r, 'US 법인')); const sel = H.nav.sel; expect(picked(r)).toEqual(['US 법인']);
    data = { ...DATA, rev: '2', vcs: [VCS[0], VCS[1], { ...VCS[2], state: 'unread', rows: [] }] }; H.detail.onRev('2', DATA.at); await flush(); expect(H.detail.data.rev).toBe('2'); expect(H.nav.sel).toBe(sel); expect(picked(r).length, '고른 줄이 트리에 하나').toBe(1); expect(marked(r)).toBe(1);
  });
  it('머리를 고른 채 서비스 목록을 받지 못해 법인 쪽으로 떨어져도(예전에 고른 줄이 다시 고른 줄이 된다) 접어 둔 묶음은 그대로다 — 사람이 고른 것이 아니다(점검 2026-12-26)', async () => {
    const r = await open(); await press(row(r, 'KR 법인')); await press(row(r, '서비스별', 'gh')); expect(H.nav.path, '머리를 고른 동안에도 열쇠를 적는다').toBe('h:svc'); await arrow(r, '법인별 접기'); expect(stored()).toBe('svc');
    const { svcs, ...rest } = DATA; expect(svcs).toBeDefined(); data = { ...rest, rev: '2' }; H.detail.onRev('2', DATA.at); await flush(); expect(H.detail.data.rev).toBe('2'); expect(shown()).toEqual(['corp', 'KR 법인']); expect(heads(r), '서비스별 머리는 없다 · 법인별은 접힌 채').toEqual({ 법인별: false }); expect(stored(), '기억도 그대로').toBe('svc');
  });
  it('처음(아무것도 고르지 않음)의 머리도 열쇠만 적고 펴지 않는다 — 기억한 접힘 그대로', async () => {
    H.store.set('svcTree.groups', ''); const r = await open(); expect(H.nav.path).toBe('h:corp'); expect(heads(r)).toEqual({ 서비스별: false, 법인별: false }); expect(stored()).toBe('');
  });
  it('길을 펼 때 앞서 펴 둔 다른 줄은 그대로 둔다', async () => {
    const r = await open(); await arrow(r, 'KR 법인 펴기'); expect(H.nav.opened.has(C('kr'))).toBe(true); H.detail.onGo({ place: ['us1', 'f:1'] }); await flush(); expect(shown()).toEqual(['folder', 'Commerce']); expect(H.nav.opened.has(C('kr')), '펴 둔 KR 법인').toBe(true);
    H.detail.onGo({ place: ['kr1', 'f:2'] }); await flush(); for (const k of [C('kr'), id('kr1', ''), id('kr1', 'f:1')]) expect(H.nav.opened.has(k)).toBe(true);
  });
});

describe('한 트리 — 찾기 · 서비스 목록을 받지 못했을 때', () => {
  it('찾은 것 맨 위에 서비스 묶음 — 고르면 그 서비스, 지우면 서비스별이 펴지고 그 줄이 고른 줄(결정 5)', async () => {
    const r = await open(); await type(r, 'comm'); expect(all(r, (n) => has(n, 'svp-gt')).map(textOf)).toEqual(['서비스 1', '폴더 3']); expect(textOf(all(r, (n) => has(n, 'svp-ph'))[0])).toBe('찾은 것 4지우면 트리로 돌아갑니다'); expect(heads(r), '찾는 동안에는 트리를 그리지 않는다').toEqual({});
    await press(row(r, 'Commerce', 'fr')); expect(shown()).toEqual(['svc', 'Commerce']); expect(picked(r), '찾은 줄에도 고른 표시').toEqual(['Commerce서비스 · 법인 2곳의 이름이 같은 폴더']); expect(stored(), '찾는 동안에는 펴지 않는다').toBe(null);
    await type(r, ''); expect(heads(r)).toEqual({ 서비스별: true, 법인별: true }); expect(picked(r)).toEqual(['Commerce']); expect(stored()).toBe('svc,corp');
    // 고른 채 접어 두었다가 찾아서 같은 서비스를 다시 골라도 편다(사람이 고를 때마다)
    await arrow(r, '서비스별 접기'); await type(r, 'comm'); await press(row(r, 'Commerce', 'fr')); await type(r, ''); expect(heads(r).서비스별, '같은 서비스를 다시 고름').toBe(true); expect(picked(r)).toEqual(['Commerce']);
  });
  it('찾은 폴더를 고르고 지우면 법인별에서 그 폴더까지 펴진다(접어 두었어도)', async () => {
    const r = await open(); await arrow(r, '법인별 접기'); await type(r, 'web'); await press(row(r, 'Web', 'fr')); expect(shown()).toEqual(['folder', 'Web']); await type(r, ''); expect(heads(r).법인별).toBe(true); expect(picked(r)).toEqual(['Web']);
    // 고른 채 접어 두었다가 찾아서 같은 폴더를 다시 골라도 편다(사람이 고를 때마다)
    await arrow(r, '법인별 접기'); await type(r, 'web'); await press(row(r, 'Web', 'fr')); await type(r, ''); expect(heads(r).법인별, '같은 폴더를 다시 고름').toBe(true); expect(picked(r)).toEqual(['Web']);
  });
  it('서비스 목록이 없는 응답 — 서비스별 머리가 없고 그 사실을 알린다 · 서비스를 보던 중이었으면 법인별로 본다', async () => {
    const r = await open(); await arrow(r, '서비스별 펴기'); await press(row(r, 'Commerce', 'sv')); expect(H.nav.grp).toBe('svc');
    const { svcs, ...rest } = DATA; expect(svcs).toBeDefined(); data = rest; await away(r); await back(r);
    expect(heads(r)).toEqual({ 법인별: true }); expect(all(r, (n) => has(n, 'svp-notes')).map(textOf)).toEqual(['서비스 목록을 받지 못해 ‘서비스별’ 묶음을 보이지 않습니다']); expect(shown()).toEqual(['all', '전체 법인']); expect(picked(r)).toEqual(['법인별']); expect(H.detail.svcs).toBe(null);
    await type(r, 'comm'); expect(all(r, (n) => has(n, 'svp-gt')).map(textOf), '서비스는 찾지 않는다').toEqual(['폴더 3']);
  });
  it('머리글 아래의 알림 — Hyper-V 등록을 읽지 못함(전부 · 일부) · 물리 서버 일부 · 저장 못 함은 한 트리에서도 그대로 보인다(main 의 v3.138 알림을 병합 때 잃지 않게)', async () => {
    const notes = (r) => all(r, (n) => has(n, 'svp-notes')).map((n) => all(n, (x) => x.type === 'span').map(textOf))[0] || [];
    data = { ...DATA, meta: { ...DATA.meta, hvUnreadAll: true, hvUnread: 1 } }; let r = await open(); expect(notes(r)).toEqual(['Hyper-V 등록 목록을 읽지 못했습니다 — Hyper-V VM 이 빠져 있습니다']);
    data = { ...DATA, meta: { ...DATA.meta, hvUnread: 2, bmUnread: true, unsaved: true } }; r = await open();
    expect(notes(r)).toEqual(['물리 서버 목록을 일부 읽지 못했습니다 — 물리 서버 수가 실제보다 적을 수 있습니다', 'Hyper-V 등록 2곳을 지금 온전히 읽지 못했습니다 — 그 등록의 VM 은 일부 또는 전부 빠져 있습니다', '마지막 변경을 파일에 저장하지 못했습니다']);
    data = DATA; r = await open(); expect(notes(r)).toEqual([]);
  });
  it('서비스가 하나도 없는데 읽지 못한 vCenter 가 있으면 0개가 아니라 — 와 까닭', async () => {
    data = { ...DATA, vcs: VCS.map((v) => ({ ...v, state: 'unread', rows: [] })), svcs: { by: 'corp', list: [] } }; const r = await open(); await arrow(r, '서비스별 펴기');
    expect(textOf(all(row(r, '서비스별', 'gh'), (n) => has(n, 'cx'))[0])).toBe('—'); expect(all(r, (n) => has(n, 'svp-en')).map(textOf)).toEqual(['서비스를 알 수 없습니다 — vCenter 읽지 못함']);
  });
});

describe('한 트리 — 첫 수집 전', () => {
  it('첫 수집 전(응답의 initial)에는 0개 · 0곳이 아니라 — 와 까닭(읽은 값이 아니다)', async () => {
    data = { ...DATA, initial: true, vcs: [], corps: { list: [] }, svcs: { by: 'vc', list: [] } }; const r = await open(); await arrow(r, '서비스별 펴기'); const side = (name) => textOf(all(row(r, name, 'gh'), (n) => has(n, 'cx'))[0]);
    expect([side('서비스별'), side('vCenter별')]).toEqual(['—', '—']); expect(all(r, (n) => has(n, 'svp-en')).map(textOf)).toEqual(['서비스를 알 수 없습니다 — 첫 수집 전', 'vCenter 를 알 수 없습니다 — 첫 수집 전']); expect(H.detail.t.empty, '왼쪽 둘째 머리 아래 글 = 오른쪽 칸의 빈 글').toBe('vCenter 를 알 수 없습니다 — 첫 수집 전');
    expect(H.detail.t, '오른쪽 칸도 같은 말').toMatchObject({ kind: 'all', side: 'vCenter —', off: 'pending', unknown: true }); expect(all(r, (n) => n.type === 'span' || n.type === 'div').map(textOf).some((x) => x.includes('vCenter 0곳')), '위 머리글에도 0곳이 없다').toBe(false);
    await press(row(r, '서비스별', 'gh')); expect(H.detail.t).toMatchObject({ kind: 'svcAll', unknown: true, empty: '서비스를 알 수 없습니다 — 첫 수집 전', side: '서비스 — · vCenter —' });
  });
});

describe('한 트리 — 찾은 장비를 고르면 그 폴더의 서버 탭에서 그 장비를 가리킨다', () => {
  it('장비 줄 → 그 폴더 · 서버 탭 · 그 장비(hit) · 이어서 폴더 줄을 고르면 가리키던 장비는 지운다', async () => {
    H.api = { fetchJson: (url) => Promise.resolve(String(url).endsWith('/find') ? { n: 1, devs: [{ vc: 'kr1', k: 'f:2', key: 'vm-7', n: 'web-01', t: 'vm' }] } : data) };
    const r = await open(); await type(r, 'web'); await new Promise((ok) => setTimeout(ok, 400)); await flush(); expect(all(r, (n) => has(n, 'svp-gt')).map(textOf)).toEqual(['폴더 1', '장비 1']);
    await press(row(r, 'web-01', 'fr')); expect(shown()).toEqual(['folder', 'Web']); expect(H.detail.hit, '찾아서 고른 장비').toBe('vm-7'); expect(H.detail.picked).toEqual({ tab: 'dev', kind: '' });
    await press(row(r, 'Web', 'fr')); expect(H.detail.hit, '폴더를 고르면 장비 표시는 지운다').toBe(''); await type(r, ''); expect(picked(r)).toEqual(['Web']);
  });
  it('가리키던 장비는 다음에 무엇을 고르든 지운다 — 트리 줄 · 서비스 줄 · 머리(다른 폴더에서 엉뚱한 장비를 가리키지 않는다)', async () => {
    H.api = { fetchJson: (url) => Promise.resolve(String(url).endsWith('/find') ? { n: 1, devs: [{ vc: 'kr1', k: 'f:2', key: 'vm-7', n: 'web-01', t: 'vm' }] } : data) }; const r = await open();
    const find = async () => { await type(r, 'web'); await new Promise((ok) => setTimeout(ok, 400)); await flush(); await press(row(r, 'web-01', 'fr')); await type(r, ''); expect(H.detail.hit, '찾는 글을 지워도 가리키던 장비는 그대로').toBe('vm-7'); };
    await find(); await press(row(r, 'US 법인')); expect(H.detail.hit, '트리 줄').toBe('');
    await find(); if (!heads(r).서비스별) await arrow(r, '서비스별 펴기'); await press(row(r, 'Data', 'sv')); expect(H.detail.hit, '서비스 줄').toBe('');
    await find(); await press(row(r, '법인별', 'gh')); expect(H.detail.hit, '머리').toBe('');
  });
});

describe('ref 대역 — 스크롤 계산이 화면에 이어져 있다(머리를 눌렀을 때 · 고른 줄 맞춤 · 좁은 화면)', () => {
  // 서비스 30개: 서비스별(34) + 30줄 + 법인별(위 틈 2 + 34) + 법인 줄 2 · 목록의 위 여백 6 → 법인별의 제자리 = 6 + 34 + 960 + 2
  let W; let ls; let R; const log = []; const Y2 = 6 + 34 + 30 * 32 + 2; const many = () => ({ ...DATA, svcs: { ...DATA.svcs, list: Array.from({ length: 30 }, (_, i) => ({ ...DATA.svcs.list[1], id: `s${i}`, n: `S${i}` })) } });
  beforeEach(() => {
    W = 1400; ls = null; R = null; log.length = 0; vi.stubGlobal('getComputedStyle', () => ({ paddingLeft: '0', paddingRight: '0', paddingTop: '0', paddingBottom: '0', getPropertyValue: () => '' })); document.documentElement = {};
    H.setDom((type, props) => { const box = () => ({ top: 0, left: 0, width: W, height: 800 }); let top = 0; const mine = has({ props }, 'svp-ls');
      // scrollTop 을 읽고 쓴 때를 적는다(몇 번째 그리기였는가 — R 을 준 시험만) — 옮긴 그 그리기 안에서 다시 재는지 보려고
      const el = { get scrollTop() { if (mine) log.push(['get', R?.renders]); return top; }, set scrollTop(v) { if (mine) log.push(['set', R?.renders]); top = v; }, clientHeight: 200, querySelector: () => null, focus() {}, getBoundingClientRect: box, parentElement: { getBoundingClientRect: box } }; if (mine) ls = el; return el; });
  });
  afterEach(() => { H.setDom(null); });
  /** 누르는 순간의 자리를 적는다 — 브라우저에서는 스크롤 칸의 click 잡기(onClickCapture)가 줄의 onClick 보다 먼저 돈다. */
  const cap = (r) => all(r, (n) => n.type === 'div' && has(n, 'svp-ls'))[0].props.onClickCapture();
  it('② 바닥에 붙은 법인별의 글 → 그 묶음이 보이게(본 화면 → NavTree → List 로 jump 가 이어진다)', async () => {
    data = many(); const r = await open(); await arrow(r, '서비스별 펴기'); expect(ls.scrollTop, '첫 줄이 보이면 그대로').toBe(0); cap(r); await press(row(r, '법인별', 'gh')); expect(ls.scrollTop).toBe(Y2 - 34);
    cap(r); await press(row(r, '법인별', 'gh')); expect(ls.scrollTop, '이미 보이면 그대로').toBe(Y2 - 34);
  });
  it('① 접힌 묶음을 화살표로 펴면 그 묶음의 첫 줄부터 — 그 자리에 우연히 온 줄이 아니라', async () => {
    data = many(); const r = await open(); await arrow(r, '법인별 접기'); await arrow(r, '서비스별 펴기'); ls.scrollTop = 0; cap(r); await arrow(r, '법인별 펴기'); expect(ls.scrollTop).toBe(Y2 - 34);
    await arrow(r, '서비스별 접기'); ls.scrollTop = 0; cap(r); await arrow(r, '서비스별 펴기'); expect(ls.scrollTop).toBe(0); await arrow(r, '서비스별 접기'); ls.scrollTop = 40; cap(r); await arrow(r, '서비스별 펴기'); expect(ls.scrollTop, '머리가 붙어 있었으면 처음으로').toBe(0);
    // 머리의 글로 펴도 같다(펴 있던 묶음의 글과 다르다 — 그때는 한 줄이라도 보이면 그대로)
    await arrow(r, '서비스별 접기'); ls.scrollTop = 40; cap(r); await press(row(r, '서비스별', 'gh')); expect(heads(r).서비스별).toBe(true); expect(ls.scrollTop).toBe(0); ls.scrollTop = 200; cap(r); await press(row(r, '서비스별', 'gh')); expect(ls.scrollTop, '펴 있던 묶음 — 줄이 보인다').toBe(200);
  });
  it('③ 법인 쪽을 보다가 위에 붙은 서비스별을 접어도 보던 줄은 제자리다 — 접은 묶음의 줄을 보고 있었으면 맨 위로', async () => {
    data = many(); const r = await open(); await arrow(r, '서비스별 펴기'); ls.scrollTop = 980; cap(r); await arrow(r, '서비스별 접기'); expect(heads(r).서비스별).toBe(false); expect(ls.scrollTop, 'KR 법인 줄이 같은 자리(서비스 30줄 = 960px 만큼 당긴다)').toBe(980 - 30 * 32);
    await arrow(r, '서비스별 펴기'); ls.scrollTop = 300; cap(r); await arrow(r, '서비스별 접기'); expect(ls.scrollTop, '보던 서비스 줄은 사라졌다').toBe(0);
    // 바닥에 붙은 법인별을 접을 때 — 보던 서비스 줄이 그대로라 움직이지 않는다
    await arrow(r, '서비스별 펴기'); ls.scrollTop = 300; cap(r); await arrow(r, '법인별 접기'); expect(ls.scrollTop).toBe(300);
  });
  // ── 자료가 바뀌어 고른 줄이 밀려났을 때(5차 점검) — 보고 있었으면 다시 보이게 · 딴 데를 보고 있었으면 그대로 · 사람이 접고 펴서 밀려난 것은 그대로
  const tall = () => ({ ...DATA, vcs: [V('kr1', 40, [...VCS[0].rows, ...Array.from({ length: 12 }, (_, i) => F(`f:${i + 20}`, '', 1, `K${i}`, 1))]), VCS[1], VCS[2]] });
  /** 사람이 스크롤했다 — 브라우저는 scroll 이벤트를 보낸다(대역은 scrollTop 을 써도 보내지 않는다). */
  const scrollTo = (r, y) => { ls.scrollTop = y; all(r, (n) => n.type === 'div' && has(n, 'svp-ls'))[0].props.onScroll(); };
  const lost = (rev) => ({ ...tall(), rev, corps: { unread: true, list: [] } }); const got = (rev) => ({ ...tall(), rev }); const feed = async (d) => { data = d; H.detail.onRev(d.rev, d.at); await flush(); expect(H.detail.data.rev).toBe(d.rev); };
  it('보고 있던 고른 줄이 자료가 바뀌어 밀려나면 다시 보이게 맞춘다 — 위 줄이 줄어들기만 해도(5차 점검: 법인 목록을 못 읽자 접어 둔 법인의 vCenter 줄들이 위에 나타나 고른 줄이 화면 밖으로)', async () => {
    data = tall(); const r = await open(); await arrow(r, 'KR 법인 펴기'); await arrow(r, 'vcenter-kr1 펴기'); await arrow(r, 'KR 법인 접기'); H.detail.onGo({ place: ['us1', 'f:1'] }); await flush(); expect(picked(r)).toEqual(['Commerce']); const top0 = ls.scrollTop;
    expect(top0, '고른 줄이 맨 위에서 보인다').toBe(0);
    await feed(lost('2')); expect(lines(r).length, 'vCenter 줄들이 위에 나타났다').toBeGreaterThan(15); expect(picked(r)).toEqual(['Commerce']); const y = 6 + 34 + 2 + 34 + 17 * 32; expect(ls.scrollTop, '고른 줄이 칸 가운데로(vCenter별 머리 아래 17줄 뒤)').toBe(y - 100);
    await feed(got('3')); expect(picked(r)).toEqual(['Commerce']); expect(ls.scrollTop, '법인 목록이 돌아와 목록이 줄었다 — 그 줄을 따라 위로').toBe(40); expect(H.nav.opened.has(C('kr')), '접어 둔 법인 줄은 그대로').toBe(false);
  });
  it('딴 데를 보고 있으면 새 위 줄이 생겨도(법인 목록이 돌아옴) 고른 줄로 끌려가지 않는다 — 길은 펴 둔다', async () => {
    data = tall(); const r = await open(); await arrow(r, 'KR 법인 펴기'); await arrow(r, 'vcenter-kr1 펴기'); await feed(lost('2')); H.detail.onGo({ place: ['us1', 'f:1'] }); await flush(); expect(picked(r)).toEqual(['Commerce']); expect(ls.scrollTop, '고른 줄로').toBe(520);
    scrollTo(r, 0); await feed(got('3')); expect(picked(r), '새 법인 줄은 펴 둔다(길 펴기)').toEqual(['Commerce']); expect(ls.scrollTop, '보던 자리 그대로').toBe(0);
    // 다시 그 줄을 보고 있으면(스크롤해 돌아옴) 자료가 바뀌어 밀려날 때 따라간다
    scrollTo(r, 560); await feed(lost('4')); expect(ls.scrollTop, '법인 줄이 없어져 그 줄이 한 줄 위로(붙은 머리 밑으로) — 따라간다').toBe(520);
  });
  it('딴 데로 스크롤한 뒤에는 자료가 바뀌어도 옮기지 않는다 — 스크롤이 ‘보고 있는가’ 를 고친다(길이 그대로여도)', async () => {
    data = tall(); const r = await open(); await arrow(r, 'KR 법인 펴기'); await arrow(r, 'vcenter-kr1 펴기'); H.detail.onGo({ place: ['us1', 'f:1'] }); await flush(); expect(picked(r)).toEqual(['Commerce']); const at = ls.scrollTop; expect(at).toBeGreaterThan(400);
    await feed(got('2')); expect(ls.scrollTop, '보고 있었고 여전히 보인다 — 그대로').toBe(at);
    scrollTo(r, 0); await feed(lost('3')); expect(ls.scrollTop, '맨 위를 보는 중 — 위 줄이 줄어 목록이 달라져도 그대로').toBe(0); await feed(got('4')); expect(ls.scrollTop).toBe(0);
  });
  it('사람이 위의 줄을 펴서 고른 줄이 밀려난 것은 맞추지 않는다 — 그 뒤 자료가 바뀌어도(보고 있지 않았다)', async () => {
    data = tall(); const r = await open(); H.detail.onGo({ place: ['us1', 'f:1'] }); await flush(); expect(picked(r)).toEqual(['Commerce']); expect(ls.scrollTop).toBe(0);
    await arrow(r, 'KR 법인 펴기'); await arrow(r, 'vcenter-kr1 펴기'); expect(lines(r).length).toBeGreaterThan(15); expect(ls.scrollTop, '편 줄을 보려는 것이다').toBe(0); await feed(got('2')); expect(ls.scrollTop, '밀려난 뒤로는 보고 있지 않았다').toBe(0);
    // 사람이 다시 접어 그 줄이 보이게 됐다 — 이제 보고 있다: 자료가 밀어내면 따라간다
    await arrow(r, 'KR 법인 접기'); expect(ls.scrollTop).toBe(0); await feed(lost('3')); expect(ls.scrollTop, '다시 보고 있었다').toBe(6 + 34 + 2 + 34 + 17 * 32 - 100);
  });
  it('스크롤이 ‘보고 있는가’ 를 고친다 — 다시 그리기 없이 자료가 바뀌어도 · 줄이 없는 동안의 스크롤은 건드리지 않는다(한 트리를 직접 그린다: 본 화면은 자료를 받기 전에 한 번 더 그려 이 틈이 가려진다)', async () => {
    const B = await import('./TreeBody.jsx'); const heads = [{ id: 'svc', icon: 'layers', name: '서비스별', side: '', title: '', empty: '' }, { id: 'corp', icon: 'building', name: '법인별', side: '', title: '', empty: '' }]; const open1 = ['corp']; const no = () => {};
    const mk = (n, k) => Array.from({ length: n }, (_, i) => ({ n: { id: `${k}${i}`, n: `${k}${i}`, d: 0 }, st: { vm: 1, bm: 0 }, kids: 0, open: false })); const mine = mk(1, 'me'); const yOf = (n) => 6 + 34 + 2 + 34 + n * 32;
    const el = (rows, gen, trail = 't') => <B.NavTree heads={heads} open={open1} svcs={null} rows={rows} pick="n:me0" view="all" off scope="" keep="n:me0|0" gen={gen} trail={trail} onHead={no} onFold={no} onSvc={no} onSelect={no} onToggle={no} />;
    const r = H.mount(el([...mk(20, 'x'), ...mine], 1)); roots.push(r); await flush(); expect(ls.scrollTop, '처음 — 고른 줄로').toBe(yOf(20) - 100);
    scrollTo(r, 0); H.update(r, el([...mk(30, 'x'), ...mine], 2)); await flush(); expect(ls.scrollTop, '딴 데로 스크롤했다 — 자료가 바뀌어도 그대로').toBe(0);
    scrollTo(r, yOf(30) - 100); H.update(r, el([...mk(40, 'x'), ...mine], 3)); await flush(); expect(ls.scrollTop, '돌아와 보고 있었다 — 따라간다').toBe(yOf(40) - 100);
    // 자료 탓에 그 줄이 숨었다(목록이 줄어 scrollTop 이 잘리면 scroll 이벤트가 온다 — 사람이 한 것이 아니다) → 길을 펴서 돌아오면 맞춘다
    H.update(r, el(mk(40, 'x'), 4)); await flush(); scrollTo(r, 300); H.update(r, el([...mk(40, 'x'), ...mine], 4, 't2')); await flush(); expect(ls.scrollTop, '숨기 전에 보고 있었다').toBe(yOf(40) - 100);
  });
  /** 고른 줄의 제자리(목록 안) — 접힌 서비스별(34) + 법인별(틈 2 + 34) 아래의 몇 번째 줄인가로 센다. */
  const yOfRow = (r, name) => { const i = lines(r).indexOf(name); expect(i, `${name} 이 목록에 있다`).toBeGreaterThan(1); return 6 + 34 + 2 + 34 + (i - 2) * 32; };
  it('한 법인만 보며 고른 줄은 ‘전체 법인’ 으로 돌아와도 보인다 — 닫힌 새 위 줄(법인) 밑이라 그때는 목록에 없고, 길이 펴진 그리기에서 갚는다(6차 점검: 길만 펴지고 고른 줄이 화면 밖에 남았다)', async () => {
    data = tall(); const r = await open(); click(r, '법인 고르기: KR 법인'); await flush(); await arrow(r, 'vcenter-kr1 펴기'); await press(row(r, 'K11')); expect(picked(r)).toEqual(['K11']);
    click(r, '법인 고르기: 전체'); await flush(); expect(picked(r), '법인 줄이 펴져 고른 줄이 보인다').toEqual(['K11']); expect(H.nav.opened.has(C('kr'))).toBe(true); const y = yOfRow(r, 'K11'); expect(y, '맨 위에서는 안 보이는 자리다').toBeGreaterThan(200);
    expect(ls.scrollTop, '고른 줄이 칸 가운데로').toBe(y - 100);
    // 다시 오가면 법인 줄은 이미 펴져 있다(범위 효과가 바로 맞춘다) — 같은 자리
    click(r, '법인 고르기: KR 법인'); await flush(); click(r, '법인 고르기: 전체'); await flush(); expect(ls.scrollTop).toBe(y - 100);
  });
  it('찾는 중에 ‘전체 법인’ 으로 바꾸고 찾는 글을 지워도 · 법인 목록을 못 읽는 중에 고르고 설정에 다녀오는 사이 목록이 돌아와도 고른 줄이 보인다(6차 점검 — 목록이 새로 그려질 때 그 줄이 닫힌 새 위 줄 밑이다)', async () => {
    data = tall(); const r = await open(); click(r, '법인 고르기: KR 법인'); await flush(); await arrow(r, 'vcenter-kr1 펴기'); await press(row(r, 'K11')); await type(r, 'zz'); click(r, '법인 고르기: 전체'); await flush(); await type(r, '');
    expect(picked(r)).toEqual(['K11']); expect(ls.scrollTop, '찾는 글을 지워 돌아왔다').toBe(yOfRow(r, 'K11') - 100);
    for (const x of roots.splice(0)) H.unmount(x); H.store.clear();
    data = lost('2'); const q = await open(); await arrow(q, 'vcenter-kr1 펴기'); await press(row(q, 'K11')); expect(picked(q)).toEqual(['K11']); await away(q); data = got('3'); await back(q);
    expect(picked(q), '돌아온 법인 줄을 폈다').toEqual(['K11']); expect(ls.scrollTop, '설정에 다녀오는 사이 법인 목록이 돌아왔다').toBe(yOfRow(q, 'K11') - 100);
  });
  it('사람이 접어 둔 위 줄 밑의 고른 줄 — 범위를 오가도 펴지 않고, 사람이 펴서 나타난 것은 맞추지 않는다(편 줄을 보려는 것이다 · 뒤늦게 갚지도 않는다)', async () => {
    data = tall(); const r = await open(); await arrow(r, 'KR 법인 펴기'); await arrow(r, 'vcenter-kr1 펴기'); await press(row(r, 'K11')); await arrow(r, 'KR 법인 접기'); expect(picked(r)).toEqual([]);
    click(r, '법인 고르기: KR 법인'); await flush(); expect(picked(r), '그 법인만 — 법인 줄이 없어 보인다').toEqual(['K11']); click(r, '법인 고르기: 전체'); await flush(); expect(picked(r), '접어 둔 법인 줄은 그대로').toEqual([]); expect(ls.scrollTop).toBe(0);
    await arrow(r, 'KR 법인 펴기'); expect(picked(r)).toEqual(['K11']); expect(ls.scrollTop, '사람이 폈다 — 그 자리 그대로').toBe(0); await feed(got('2')); expect(ls.scrollTop, '자료가 다시 와도(보고 있지 않았다)').toBe(0);
  });
  it('접어 둔 위 줄 밑의 못 맞춘 것은 한참 뒤 폴더가 옮겨져 나타나도 갚지 않는다 — 딴 데를 보던 사람을 끌어가지 않는다(7차 점검: 빚이 줄이 없는 동안 계속 남아 새 위 줄이 생기는 날 갚았다)', async () => {
    const moved = (rev) => { const d = tall(); return { ...d, rev, vcs: [{ ...d.vcs[0], rows: d.vcs[0].rows.map((x) => (x.k === 'f:2' ? { ...x, p: 'f:4' } : x)) }, d.vcs[1], d.vcs[2]] }; };
    data = tall(); const r = await open(); await arrow(r, 'KR 법인 펴기'); await arrow(r, 'vcenter-kr1 펴기'); await arrow(r, 'Commerce 펴기'); await press(row(r, 'Web')); expect(picked(r)).toEqual(['Web']); await arrow(r, 'Commerce 접기'); expect(picked(r)).toEqual([]);
    click(r, '법인 고르기: KR 법인'); await flush(); click(r, '법인 고르기: 전체'); await flush(); expect(picked(r), '접어 둔 위 폴더 밑이다 — 못 맞췄다').toEqual([]); expect(ls.scrollTop).toBe(0);
    await feed(moved('2')); expect(picked(r), '다른 사람이 폴더를 옮겼다 — 새 위 줄을 펴 고른 줄이 보인다(길 펴기)').toEqual(['Web']); expect(yOfRow(r, 'Web'), '맨 위에서는 안 보이는 자리다').toBeGreaterThan(200 - 36); expect(ls.scrollTop, '보던 자리 그대로').toBe(0);
  });
  it('갚지 못한 맞춤 — 길이 펴져 나타난 그리기에서 한 번만 갚는다 · 줄이 없는 동안에는 잊지 않는다 · 사람이 펴서(자료만으로) 나타난 것은 갚지 않고 지운다(한 트리를 직접 그린다)', async () => {
    const B = await import('./TreeBody.jsx'); const heads = [{ id: 'svc', icon: 'layers', name: '서비스별', side: '', title: '', empty: '' }, { id: 'corp', icon: 'building', name: '법인별', side: '', title: '', empty: '' }]; const open1 = ['corp']; const no = () => {};
    const mk = (n, k) => Array.from({ length: n }, (_, i) => ({ n: { id: `${k}${i}`, n: `${k}${i}`, d: 0 }, st: { vm: 1, bm: 0 }, kids: 0, open: false })); const mine = mk(1, 'me'); const yOf = (n) => 6 + 34 + 2 + 34 + n * 32;
    const el = (rows, gen, trail) => <B.NavTree heads={heads} open={open1} svcs={null} rows={rows} pick="n:me0" view="all" off scope="" keep="n:me0|0" gen={gen} trail={trail} onHead={no} onFold={no} onSvc={no} onSelect={no} onToggle={no} />;
    const start = async () => { const r = H.mount(el(mk(20, 'x'), 1, 't')); roots.push(r); await flush(); expect(ls.scrollTop, '처음 — 고른 줄이 목록에 없다').toBe(0); return r; };
    let r = await start(); H.update(r, el(mk(20, 'x'), 1, 't')); await flush(); H.update(r, el(mk(20, 'x'), 1, 't')); await flush(); H.update(r, el([...mk(20, 'x'), ...mine], 1, 't2')); await flush(); expect(ls.scrollTop, '그 사이 다른 것이 다시 그려져도 — 길이 펴져 나타나면 갚는다').toBe(yOf(20) - 100);
    scrollTo(r, 0); H.update(r, el([...mk(30, 'x'), ...mine], 1, 't3')); await flush(); expect(ls.scrollTop, '갚은 것은 한 번이다 — 딴 데를 보는 중 길이 또 바뀌어도 그대로').toBe(0);
    r = await start(); H.update(r, el(mk(20, 'x'), 2, 't')); await flush(); H.update(r, el([...mk(20, 'x'), ...mine], 2, 't2')); await flush(); expect(ls.scrollTop, '줄이 없는 채 자료가 바뀌었다 — 빚은 그때의 자료에서만 유효하다(뒤늦게 길이 펴져도 갚지 않는다)').toBe(0);
    r = await start(); H.update(r, el([...mk(20, 'x'), ...mine], 1, 't')); await flush(); expect(ls.scrollTop, '사람이 펴서 나타났다').toBe(0); H.update(r, el([...mk(21, 'x'), ...mine], 1, 't2')); await flush(); expect(ls.scrollTop, '지웠다 — 뒤늦게 갚지 않는다').toBe(0);
    r = await start(); H.update(r, el([...mk(20, 'x'), ...mine], 2, 't')); await flush(); expect(ls.scrollTop, '자료만으로 나타났다').toBe(0); H.update(r, el([...mk(21, 'x'), ...mine], 2, 't2')); await flush(); expect(ls.scrollTop).toBe(0);
  });
  it('고른 줄이 바닥에 붙은 머리에 가리면 비켜 맞춘다(under)', async () => { data = many(); const r = await open(); await arrow(r, '서비스별 펴기'); ls.scrollTop = 0; await press(row(r, 'S3', 'sv')); expect(ls.scrollTop).toBe(6 + 34 + 3 * 32 - 100); });
  it('좁은 화면 — 머리의 글을 누르면 고르는 칸이 닫힌다(화살표는 닫지 않는다)', async () => {
    W = 380; const r = await open(); const pick = () => all(r, (n) => n.type === 'button' && has(n, 'svp-pick'))[0]; await press(pick()); expect(pick().props['aria-expanded']).toBe(true);
    await arrow(r, '서비스별 펴기'); expect(pick().props['aria-expanded'], '화살표는 접고 펴기만').toBe(true); await press(row(r, '서비스별', 'gh')); expect(pick().props['aria-expanded']).toBe(false);
  });
  it('좁은 화면 — 줄(법인 쪽 · 서비스)을 고르면 고르는 칸이 닫힌다', async () => {
    W = 380; H.store.set('svcTree.groups', 'svc,corp'); const r = await open(); const pick = () => all(r, (n) => n.type === 'button' && has(n, 'svp-pick'))[0];
    await press(pick()); expect(pick().props['aria-expanded']).toBe(true); await press(row(r, 'US 법인')); expect(pick().props['aria-expanded'], '법인 쪽 줄').toBe(false);
    await press(pick()); expect(pick().props['aria-expanded']).toBe(true); await press(row(r, 'Data', 'sv')); expect(pick().props['aria-expanded'], '서비스 줄').toBe(false);
  });
  it('접어 둔 묶음 안의 같은 줄을 다시 고르면 펴고 그 줄이 보이게 맞춘다 — 고른 줄은 그대로라(rowKey 가 같다) 맞춤 신호를 따로 준다', async () => {
    data = many(); const r = await open(); await arrow(r, '서비스별 펴기'); await press(row(r, 'S25', 'sv')); expect(ls.scrollTop, '화면 밖의 줄을 고르면 그 줄로').toBeGreaterThan(0);
    await arrow(r, '서비스별 접기'); ls.scrollTop = 0; expect(lines(r)).not.toContain('S25'); H.detail.onGo({ svc: 's25' }); await flush();
    expect(heads(r).서비스별).toBe(true); expect(picked(r)).toEqual(['S25']); expect(ls.scrollTop, '다시 고른 줄로').toBeGreaterThan(0);
  });
  it('고른 것이 머리면 그 묶음이 보이게 맞춘다 — 처음 그릴 때 · 좁은 화면에서 머리를 눌러 칸이 닫혔다가 다시 열 때(목록이 새로 그려진다). 접어 둔 묶음이면 그대로', async () => {
    H.store.set('svcTree.groups', 'svc,corp'); data = many(); const r = await open(); expect(picked(r)).toEqual(['법인별']); expect(ls.scrollTop, '법인 줄이 하나도 안 보였다').toBe(Y2 - 34); H.unmount(r);
    H.store.set('svcTree.groups', 'svc'); const r2 = await open(); expect(heads(r2)).toEqual({ 서비스별: true, 법인별: false }); expect(ls.scrollTop, '접어 둔 묶음 — 보일 줄이 없다').toBe(0); H.unmount(r2);
    H.store.set('svcTree.groups', 'corp'); const r3 = await open(); expect(ls.scrollTop, '이미 보인다').toBe(0); H.unmount(r3);
    W = 380; H.store.set('svcTree.groups', 'svc,corp'); const r4 = await open(); const pick = () => all(r4, (n) => n.type === 'button' && has(n, 'svp-pick'))[0]; await press(pick()); await press(row(r4, '서비스별', 'gh')); expect(pick().props['aria-expanded']).toBe(false);
    ls = null; await press(pick()); expect(ls.scrollTop, '서비스 줄이 보인다').toBe(0); await press(row(r4, '법인별', 'gh')); ls = null; await press(pick()); expect(ls.scrollTop, '다시 연 칸 — 법인 줄부터').toBe(Y2 - 34);
  });
  it('목록이 새로 그려질 때(찾는 글을 지워 돌아옴) 예전에 누른 머리로 다시 옮기지 않는다 — 고른 줄이 보이는 자리 그대로', async () => {
    data = many(); const r = await open(); await arrow(r, '서비스별 펴기'); cap(r); await press(row(r, '법인별', 'gh')); expect(ls.scrollTop).toBe(Y2 - 34); ls.scrollTop = 0; await press(row(r, 'S1', 'sv')); expect(picked(r)).toEqual(['S1']); expect(ls.scrollTop).toBe(0);
    await type(r, 'zz'); ls = null; await type(r, ''); expect(picked(r)).toEqual(['S1']); expect(ls.scrollTop, '새 목록 — 고른 줄은 맨 위에서 보인다').toBe(0);
  });
  it('큰 목록(보이는 구간만 그린다)에서 머리를 눌러 자리를 옮기면 그 자리의 줄을 바로 그린다 — 스크롤 이벤트를 기다리지 않는다(한 프레임 빔)', async () => {
    data = { ...DATA, svcs: { ...DATA.svcs, list: Array.from({ length: 900 }, (_, i) => ({ ...DATA.svcs.list[1], id: `s${i}`, n: `S${i}` })) } }; const r = await open(); await arrow(r, '서비스별 펴기'); expect(lines(r)).not.toContain('KR 법인'); expect(lines(r).length, '보이는 구간만').toBeLessThan(200);
    cap(r); await press(row(r, '법인별', 'gh')); expect(ls.scrollTop).toBe(6 + 34 + 900 * 32 + 2 - 34); expect(lines(r), '옮긴 자리의 줄').toContain('KR 법인'); expect(lines(r)).not.toContain('S1');
  });
  it('자리를 옮긴 그 그리기 안에서 보이는 구간을 다시 잰다 — 다음 그리기를 기다리면 큰 목록이 한 프레임 빈다(옮기는 곳마다 재지 않고, 옮기는 효과들 뒤에 한 번)', async () => {
    data = { ...DATA, svcs: { ...DATA.svcs, list: Array.from({ length: 900 }, (_, i) => ({ ...DATA.svcs.list[1], id: `s${i}`, n: `S${i}` })) } }; const r = await open(); R = r; await arrow(r, '서비스별 펴기');
    const sameDraw = () => { const i = log.map(([k]) => k).lastIndexOf('set'); return i >= 0 && log.slice(i + 1).some(([k, n]) => k === 'get' && n === log[i][1]); };
    log.length = 0; cap(r); await press(row(r, '법인별', 'gh')); expect(ls.scrollTop, '머리를 눌러 옮김').toBeGreaterThan(20000); expect(sameDraw(), '머리 누름').toBe(true);
    ls.scrollTop = 0; log.length = 0; await press(row(r, 'KR 법인')); expect(ls.scrollTop, '고른 줄로 옮김(스크롤 칸만 맨 위로 돌려 둔 뒤 — 그려 둔 줄은 그대로라 누를 수 있다)').toBeGreaterThan(20000); expect(sameDraw(), '고른 줄 맞춤').toBe(true);
  });
  it('법인을 바꾸면 다른 목록이다 — 맨 위부터', async () => {
    data = many(); const r = await open(); await press(row(r, '서비스별', 'gh')); ls.scrollTop = 500; click(r, '법인 고르기: KR 법인'); await flush(); expect(H.store.get('svcTree.corp')).toBe('kr'); expect(ls.scrollTop).toBe(0);
  });
  it('자리에서 자료를 다시 받아도(설정에 다녀오지 않고) 접어 둔 묶음은 그대로', async () => {
    const r = await open(); await arrow(r, '서비스별 펴기'); await press(row(r, 'Commerce', 'sv')); await arrow(r, '서비스별 접기'); data = { ...DATA, rev: '2' }; H.detail.onRev('2', DATA.at); await flush(); expect(H.detail.data.rev).toBe('2'); expect(heads(r).서비스별).toBe(false);
  });
});


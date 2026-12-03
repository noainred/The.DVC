// v3.77.0 보류 쓰기 결과 · 진행 — 구조 재설계(r3770 ④ → r3770b → 화면 2차 → r3770c → r3770d 로 부분 수정마다 새 결함이 났다).
//   ① 결과(실패 사유)는 VM 키마다 하나(풀기는 ‘*’), 스냅샷 화면(부모)이 갖는다(snapText.holdNotesSet) — 창 · 보류 탭 지역 상태는 안 보이거나 언마운트로 버려졌다.
//   ② 보류를 바꾸는 요청은 화면에 하나씩(runHold) — 진행 중이면 보류 단추를 모두 잠근다(탭을 옮겨도).
// 실제 SnapshotTool · HoldList 를 훅 흉내로 돌린다(r3770c 반증의 틀 — 그리는 도구 없이 함수로 부르고 훅은 칸 배열).
//   흉내 규칙: 클릭은 누른 뒤 곧바로 다시 그린다 · 응답 뒤 그리기는 다음 클릭 · 화면 읽기 때 · 잠긴(disabled) 단추는 누를 수 없다(실제 브라우저처럼 — 반증 r3770d T2).
//   효과(useEffect)는 보류 목록을 받는 것만 deps 가 바뀔 때 돌린다 — 409 뒤 ‘다시 받기’ 를 세려고(반증 r3770d T1: 이 줄을 지워도 시험이 다 통과했다).
//   HoldList 가 그려지지 않은 판에서는 그 칸을 버린다(React 의 언마운트 — 탭을 옮기면 연장 창이 사라진다).
import { describe, it, expect, vi } from 'vitest';

const H = vi.hoisted(() => ({ slots: [], i: 0, effects: [], fetched: [], holdsBody: null, dataBody: null }));
vi.mock('react', async (orig) => {
  const R = await orig();
  // 칸은 상자 { v } — 언마운트(칸을 버림) 뒤 옛 인스턴스의 늦은 갱신은 버려진 상자에 쓴다(React 처럼 새로 마운트된 인스턴스에 닿지 않는다 — r3770e C1)
  const box = (make) => { const i = H.i++; if (!H.slots[i]) H.slots[i] = { v: make() }; return H.slots[i]; };
  const useState = (init) => { const b = box(() => (typeof init === 'function' ? init() : init)); return [b.v, (v) => { b.v = typeof v === 'function' ? v(b.v) : v; }]; };
  const useRef = (init) => box(() => ({ current: init })).v;
  const useMemo = (fn) => fn();
  const useEffect = (fn, deps) => {
    const st = box(() => ({ deps: null, clean: null })).v;
    const changed = !st.deps || !deps || deps.length !== st.deps.length || deps.some((d, j) => !Object.is(d, st.deps[j]));
    // 보류 목록 받기 · 스냅샷 목록 받기(r3770f M5 — VM 줄 409 뒤 다시 받는 길도 지킨다)만 돌린다 ·
    //   앞 실행의 정리 함수(cleanup)를 React 처럼 먼저 부른다(r3770i M6 — 보류 목록 받기의 live 가드: 밀려난 받기의 늦은 응답은 버린다)
    if (changed) {
      st.deps = deps || [];
      if (/\/tools\/snapshots(\/holds)?['"]/.test(String(fn))) H.effects.push(() => { if (typeof st.clean === 'function') st.clean(); st.clean = fn(); });
    }
  };
  return { ...R, default: { ...R.default, useState, useRef, useMemo, useEffect }, useState, useRef, useMemo, useEffect };
});
// 받기 응답: H.holdsBody · H.dataBody 가 함수면 시험이 답을 쥔다(늦게 · 뒤바뀌어 — r3770g G1 · M11)
const put = vi.fn();
const post = vi.fn();
vi.mock('../../../api.js', async (orig) => ({ ...(await orig()), fetchJson: (url) => { H.fetched.push(url); const b = url === '/tools/snapshots/holds' ? H.holdsBody : url === '/tools/snapshots' ? H.dataBody : null; return typeof b === 'function' ? b(url) : b ? Promise.resolve(b) : new Promise(() => {}); }, putJson: (...a) => put(...a), postJson: (...a) => post(...a),
  canCsv: () => true, toolAllowed: () => true, hasRole: () => true }));
const { snapshotToolView, holdRows } = await import('../../../../../server/src/snaphist/view.js');
const { default: SnapshotTool, HoldForm } = await import('./SnapshotTool.jsx');
const { default: HoldList, HoldNote } = await import('./HoldList.jsx');
const T = await import('./snapText.js');

const DAY = 86_400_000;
const NOW = Math.floor(Date.now() / 3_600_000) * 3_600_000;
const INV = {
  vcenters: [{ id: 'va', name: 'VC-A', status: 'connected' }], datastores: [],
  vms: [{ id: 'va:a', vcenterId: 'va', name: 'alpha', snapshotCount: 2, snapshotSizeGB: 20, snapshotOldestTs: NOW - 40 * DAY },
    { id: 'va:b', vcenterId: 'va', name: 'beta', snapshotCount: 1, snapshotSizeGB: 10, snapshotOldestTs: NOW - 30 * DAY },
    { id: 'va:c', vcenterId: 'va', name: 'gamma', snapshotCount: 1, snapshotSizeGB: 5, snapshotOldestTs: NOW - 20 * DAY }],
};
const HOLDS = [{ vcenterId: 'va', vmId: 'va:c', vmName: 'gamma', until: NOW + 10 * DAY, reason: '이관 중', by: 'kim.ops', at: NOW - DAY }];
const DATA = snapshotToolView(INV, { hygiene: { snapAgeDays: 7, snapCount: 3, snapSizeGB: 100, exceptions: [] }, now: NOW });
const HOLDS_BODY = { ok: true, holds: holdRows(INV, HOLDS, { now: NOW, registered: new Set(['va']), admin: true }), daysMax: 90, max: 2000, total: 1 };
const KA = 'va\nva:a'; const KB = 'va\nva:b'; const KC = 'va\nva:c';

/** 한 판 그리기 — HoldForm · HoldNote(훅 없음) · HoldList(훅 — SnapshotTool 칸 뒤에 이어 씀)를 펼친 나무를 만든다. HoldList 가 없으면 그 칸을 버린다(언마운트). */
function expand(el) {
  if (el == null || typeof el === 'boolean' || typeof el !== 'object') return el;
  if (Array.isArray(el)) return el.map(expand);
  if (el.type === HoldForm || el.type === HoldNote || el.type === HoldList) { expand.list ||= el.type === HoldList; return { type: el.type, props: { ...el.props, children: expand(el.type(el.props)) } }; }
  return { type: el.type, props: { ...el.props, children: expand(el.props?.children) } };
}
function screen() {
  H.i = 0;
  const top = SnapshotTool({ initial: DATA, initialHist: { ok: false }, initialCreators: { ok: false }, initialHolds: HOLDS_BODY, initialTab: 'now' });
  const base = H.i; expand.list = false;
  const tree = expand(top);
  if (!expand.list) H.slots.length = base;
  for (const f of H.effects.splice(0)) f();
  return tree;
}
function walk(el, visit) {
  if (el == null || typeof el === 'boolean') return;
  if (Array.isArray(el)) { for (const c of el) walk(c, visit); return; }
  if (typeof el !== 'object') { visit(el); return; }
  visit(el); walk(el.props?.children, visit);
}
const textOf = (el) => { const out = []; walk(el, (n) => { if (typeof n !== 'object') out.push(String(n)); }); return out.join('').trim(); };
const find = (tree, pred) => { let hit = null; walk(tree, (n) => { if (!hit && n && typeof n === 'object' && pred(n)) hit = n; }); return hit; };
const findAll = (tree, pred) => { const out = []; walk(tree, (n) => { if (n && typeof n === 'object' && pred(n)) out.push(n); }); return out; };
const count = (s, part) => s.split(part).length - 1;
const click = (el) => { expect(el, '누를 단추가 없음').toBeTruthy(); expect(el.props.disabled, `잠긴 단추 ‘${textOf(el)}’`).toBeFalsy(); el.props.onClick(); return screen(); };
const btn = (tree, label) => find(tree, (n) => n.type === 'button' && textOf(n) === label);
const vmBtn = (name) => find(screen(), (n) => n.type === 'button' && n.props.className === 'snp-vm' && String(n.props.title || '').startsWith(`${name} `));
const tabBtn = (prefix) => find(screen(), (n) => n.type === 'button' && n.props['aria-pressed'] !== undefined && textOf(n).startsWith(prefix));
const vmHoldBtn = () => find(screen(), (n) => n.type === 'button' && /^보류(…| 바꾸기 · 풀기…)$/.test(textOf(n)));
const forms = (tree) => findAll(tree, (n) => n.type === HoldForm).map((n) => n.props.form);
const notesOf = () => H.slots.map((b) => b?.v).find((v) => v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).some((k) => (k.includes('\n') || k === '*') && v[k]?.text));
const holdsFetches = () => H.fetched.filter((u) => u === '/tools/snapshots/holds').length;
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { await tick(); await tick(); };
/** 지금 보이는 보류 창에 사유를 적고 저장을 누른다 — 응답은 돌려준 r(본문) · j(던짐)로 나중에(요청은 runHold 의 다음 틱에 나간다). */
async function saveVisible(label = '보류', reason = '이관 끝날 때까지') {
  const done = {}; put.mockReset(); put.mockImplementation(() => new Promise((r, j) => { done.r = r; done.j = j; }));
  const f = find(screen(), (n) => n.type === HoldForm);
  const input = find(f, (n) => n.type === 'input');
  if (input && reason != null) { expect(input.props.disabled, '잠긴 입력').toBeFalsy(); input.props.onChange({ target: { value: reason } }); }   // r3770e C4
  click(btn(screen(), label));
  await tick();
  expect(done.r, '요청이 나가지 않음').toBeTruthy();
  return done;
}
/** 보류 탭의 확인 줄에서 ‘풀기’ — 응답은 나중에. */
async function releaseVisible() {
  const done = {}; post.mockReset(); post.mockImplementation(() => new Promise((r, j) => { done.r = r; done.j = j; }));
  const ask = find(screen(), (n) => n.props?.role === 'alertdialog');
  click(btn(ask, '풀기'));
  await tick();
  expect(done.r, '풀기 요청이 나가지 않음').toBeTruthy();
  return done;
}
const reset = () => { H.slots = []; H.effects = []; H.fetched = []; H.holdsBody = HOLDS_BODY; H.dataBody = null; screen(); };   // 스냅샷 목록은 H.dataBody 를 넣은 시험만 답한다   // 보류 목록 받기는 H.holdsBody 로 답한다(다시 받은 판 — r3770e C2)
const isChip = (n) => n.type === 'button' && String(n.props.className || '').includes('snp-hfail') && textOf(n) === '보류 저장 실패';
const offBand = (tree) => find(tree, (n) => n.props?.className === 'snp-hnotes');
const R400 = { ok: false, reason: '보류는 2000건까지입니다.' };
const R409 = { ok: false, code: 'hold-changed', changed: 1, reason: '목록을 받은 뒤 다른 관리자가 이 보류를 바꿨습니다 — 아무것도 바꾸지 않았습니다.' };

describe('VM 줄 — 실패는 그 VM 의 결과로 남는다(창이 보이든 말든)', () => {
  it('r3770c 순서: 저장 → 다른 줄 펼침 → 거절 → 다른 줄 창 열기 → 앞 줄을 다시 펼치면 사유가 보이고, 다른 줄 창은 그대로', async () => {
    reset(); click(vmBtn('alpha')); click(vmHoldBtn());
    const res = await saveVisible();
    click(vmBtn('beta'));
    res.r(R400); await settle();
    click(vmHoldBtn());                                   // beta 창(응답 뒤라 잠기지 않았다)
    expect(forms(screen())[0].key).toBe(KB);
    find(find(screen(), (n) => n.type === HoldForm), (n) => n.type === 'input').props.onChange({ target: { value: '적던 것' } });
    click(vmBtn('alpha'));
    expect(count(textOf(screen()), '보류를 저장하지 못했습니다 — 보류는 2000건까지입니다.')).toBe(1);
    click(vmBtn('beta'));
    expect(forms(screen())[0]).toMatchObject({ key: KB, reason: '적던 것' });   // 앞 창의 응답이 새 창을 덮지 않는다(r3770b)
  });
  it('보이는 창의 거절(400): 창은 열어 둔 채(고쳐서 다시) 사유는 창 아래 한 번 — 창 안에 겹쳐 적지 않는다', async () => {
    reset(); click(vmBtn('alpha')); click(vmHoldBtn());
    const res = await saveVisible();
    res.r(R400); await settle();
    const tree = screen();
    expect(forms(tree)[0]).toMatchObject({ key: KA, busy: false });
    expect(forms(tree)[0].error || '').toBe('');
    expect(count(textOf(tree), '보류는 2000건까지입니다.')).toBe(1);
    expect(btn(tree, '보류').props.disabled).toBeFalsy();   // 잠김이 풀렸다(다시 저장)
  });
  it('판이 바뀐 거절(409): 창(옛 판)을 닫고 서버 사유를 그대로 · 보류 목록을 다시 받는다 — 줄을 접어도 신호 칸에 ‘보류 저장 실패’', async () => {
    reset(); click(vmBtn('alpha')); click(vmHoldBtn());
    const before = holdsFetches();
    const res = await saveVisible();
    res.r(R409); await settle();
    let tree = screen();
    expect(holdsFetches()).toBe(before + 1);              // T1: 다시 받기(setTick)를 시험이 지킨다
    expect(forms(tree)).toEqual([]);
    expect(textOf(tree)).toContain('다른 관리자가 이 보류를 바꿨습니다');
    expect(textOf(tree)).not.toContain('저장하지 못했습니다');
    tree = click(vmBtn('alpha'));                         // 접기
    const chip = find(tree, (n) => isChip(n));
    expect(chip?.props.title).toContain('다른 관리자가 이 보류를 바꿨습니다');
    const nameCell = find(tree, (n) => n.type === 'td' && n.props['data-sort'] === 'alpha');
    expect(find(nameCell, (n) => n === chip), '표시는 VM 이름 칸에(r3770e N7 — 신호 칸은 좁은 폭에서 화면 밖)').toBeTruthy();
    expect(findAll(tree, (n) => isChip(n))).toHaveLength(1);   // 다른 VM 줄에는 없다
    expect(offBand(tree)).toBe(null);                     // 줄이 그려져 있으면 표 위 줄은 없다(한 곳)
  });
  it('지우는 때 — 그 VM 창을 다시 열 때 · 다시 저장을 누를 때(응답 전) · 저장 성공 · ‘지우기’ · 창 닫기', async () => {
    const failOnce = async () => { reset(); click(vmBtn('alpha')); click(vmHoldBtn()); const r = await saveVisible(); r.r(R400); await settle(); expect(notesOf()?.[KA]).toBeTruthy(); };
    await failOnce(); click(vmHoldBtn()); expect(notesOf()?.[KA]).toBeUndefined();                          // 창 단추(토글)
    await failOnce(); const r2 = await saveVisible(); expect(notesOf()?.[KA]).toBeUndefined();               // 다시 저장(응답 전)
    r2.r({ ok: true }); await settle(); expect(forms(screen())).toEqual([]);                                // 성공 — 창 닫힘
    expect(notesOf()?.[KA]).toBeUndefined();
    await failOnce(); click(btn(screen(), '지우기')); expect(notesOf()?.[KA]).toBeUndefined();               // 지우기
    await failOnce(); click(btn(screen(), '닫기')); expect(notesOf()?.[KA]).toBeUndefined();                 // 창 닫기
  });
  it('연결 끊김(던짐) — 결과를 모른다: ‘실패’ 라 단정하지 않고(확인 필요) 사유를 남긴다(r3770i I3)', async () => {
    reset(); click(vmBtn('alpha')); click(vmHoldBtn());
    const res = await saveVisible();
    click(vmBtn('alpha'));                                // 접기
    res.j(new Error('Failed to fetch')); await settle();
    const chip = find(screen(), (n) => n.type === 'button' && String(n.props.className || '').includes('snp-hfail'));
    expect(textOf(chip)).toBe('보류 저장 확인 필요');
    expect(chip.props.title).toBe('보류를 저장했는지 확인하지 못했습니다 — Failed to fetch · 다시 받은 목록에서 지금 상태를 확인해 주세요');
    expect(chip.props['aria-label']).toBe('보류 저장 확인 필요(누르면 줄을 펼쳐 사유를 봅니다)');
  });
  it('VM 줄의 실패는 보류 탭 목록 위에도(이름 · vCenter) — 탭을 옮겨도 남는다', async () => {
    reset(); click(vmBtn('alpha')); click(vmHoldBtn());
    const res = await saveVisible();
    click(tabBtn('보류 '));                               // 저장 중 보류 탭으로
    res.r(R400); await settle();
    expect(textOf(screen())).toContain('alpha · VC-A — 보류를 저장하지 못했습니다 — 보류는 2000건까지입니다.');
    expect(find(screen(), (n) => n.type === 'button' && n.props['aria-label'] === 'alpha · VC-A 안내 지우기')).toBeTruthy();   // 읽는 이름에 어느 VM 인지(D6)
    click(tabBtn('지금 있는 것'));                        // alpha 는 펼친 그대로 — 창 아래에 같은 사유
    expect(forms(screen())[0]).toMatchObject({ key: KA, busy: false });
    expect(textOf(screen())).toContain('보류를 저장하지 못했습니다 — 보류는 2000건까지입니다.');
  });
  it('표에서 빠진 VM(찾기)의 결과는 표 위 한 줄로 — 그 VM 이 다시 보이면 줄 쪽으로(r3770d D2)', async () => {
    reset(); click(vmBtn('alpha')); click(vmHoldBtn());
    const res = await saveVisible();
    find(screen(), (n) => n.type === 'input' && n.props.className === 'snp-find').props.onChange({ target: { value: 'beta' } });
    res.r(R400); await settle();
    let tree = screen();
    expect(vmBtn('alpha')).toBe(null);
    expect(textOf(offBand(tree))).toContain('alpha · VC-A — 보류를 저장하지 못했습니다 — 보류는 2000건까지입니다.');
    find(tree, (n) => n.type === 'input' && n.props.className === 'snp-find').props.onChange({ target: { value: '' } });
    tree = screen();
    expect(offBand(tree)).toBe(null);
    expect(find(tree, (n) => isChip(n))).toBeTruthy();
  });
});

describe('보류를 바꾸는 요청은 화면에 하나씩 — 진행 중이면 보류 단추를 모두 잠근다(r3770d D3 · D8 · D9)', () => {
  it('VM 줄 저장 중: 그 줄 · 다른 줄의 ‘보류…’ 와 보류 탭의 연장 · 풀기가 잠기고, 끝나면 풀린다', async () => {
    reset(); click(vmBtn('alpha')); click(vmHoldBtn());
    const res = await saveVisible();
    expect(vmHoldBtn().props.disabled).toBe(true);        // 같은 키 창을 닫았다 다시 열 수 없다(D3)
    click(vmBtn('beta'));
    expect(vmHoldBtn().props.disabled).toBe(true);
    click(tabBtn('보류 '));
    expect(btn(screen(), '연장…').props.disabled).toBe(true);
    expect(btn(screen(), '풀기').props.disabled).toBe(true);
    res.r({ ok: true }); await settle();
    expect(btn(screen(), '연장…').props.disabled).toBeFalsy();
    expect(btn(screen(), '풀기').props.disabled).toBeFalsy();
  });
  it('풀기 중 탭을 왕복해도 잠김이 남는다 — 같은 풀기를 두 번 보내지 않는다(D9) · 끝나면 결과가 남는다', async () => {
    reset(); click(tabBtn('보류 '));
    click(btn(screen(), '풀기'));
    const res = await releaseVisible();
    click(tabBtn('지금 있는 것')); click(tabBtn('보류 '));
    expect(btn(screen(), '풀기').props.disabled).toBe(true);
    expect(post).toHaveBeenCalledTimes(1);
    res.j(new Error('Failed to fetch')); await settle();
    // r3770h H2: 답을 못 받았으면 서버가 풀었는지 모른다 — 보류 목록을 다시 받을 때까지 그 보류를 잠근다
    expect(btn(screen(), '풀기').props.disabled).toBe(true);
    await settle();
    expect(btn(screen(), '풀기').props.disabled).toBeFalsy();
  });
  it('겹친 요청은 보내지 않는다(같은 틱의 두 번 누름 — 상태보다 먼저 막는다) · 겹친 쪽의 거절은 결과로 남기지 않는다(첫 요청의 결과가 남는다)', async () => {
    reset(); click(vmBtn('alpha')); click(vmHoldBtn());
    const done = {}; put.mockReset(); put.mockImplementation(() => new Promise((r) => { done.r = r; }));
    find(find(screen(), (n) => n.type === HoldForm), (n) => n.type === 'input').props.onChange({ target: { value: '사유' } });
    const s2 = btn(screen(), '보류');
    s2.props.onClick(); s2.props.onClick();               // 다시 그리기 전에 두 번
    await settle();
    expect(put).toHaveBeenCalledTimes(1);
    expect(notesOf()?.[KA]).toBeUndefined();              // ‘다른 보류 요청을 처리하는 중’ 이 결과로 남지 않는다
    expect(forms(screen())[0]).toMatchObject({ key: KA, busy: true });   // r3770e N1: 첫 요청이 도는 동안 창은 저장 중 그대로(닫기 · 입력 잠김)
    expect(btn(screen(), '닫기').props.disabled).toBe(true);
    done.r({ ok: true }); await settle();
    expect(forms(screen())).toEqual([]);
    expect(notesOf()?.[KA]).toBeUndefined();
  });
  it('풀기도 — 같은 틱 두 번이면 요청 하나 · 성공 뒤에 ‘처리하는 중’ 안내가 남지 않는다', async () => {
    reset(); click(tabBtn('보류 '));
    click(btn(screen(), '풀기'));
    const done = {}; post.mockReset(); post.mockImplementation(() => new Promise((r) => { done.r = r; }));
    const b = btn(find(screen(), (n) => n.props?.role === 'alertdialog'), '풀기');
    b.props.onClick(); b.props.onClick();
    await settle();
    expect(post).toHaveBeenCalledTimes(1);
    done.r({ ok: true, released: 1 }); await settle();
    expect(notesOf()?.['*']).toBeUndefined();
    expect(textOf(screen())).not.toContain('처리하는 중');
  });
});

const openExtC = () => { reset(); click(tabBtn('보류 ')); click(btn(screen(), '연장…')); expect(forms(screen())[0]?.key).toBe(KC); };
describe('보류 탭 — 연장 창 · 풀기도 같은 결과 표', () => {
  const openExt = () => { reset(); click(tabBtn('보류 ')); click(btn(screen(), '연장…')); expect(forms(screen())[0]?.key).toBe(KC); };
  it('연장 저장 중 탭을 옮기면(연장 창은 사라진다) 거절이 와도 남는다 — 돌아오면 목록 위에 그 VM 이름으로', async () => {
    openExt();
    const res = await saveVisible('보류', null);
    click(tabBtn('지금 있는 것'));
    res.r(R400); await settle();
    expect(find(screen(), (n) => isChip(n))?.props.title).toContain('보류를 저장하지 못했습니다');   // 지금 탭에서는 gamma 줄(접힘)의 신호 칸
    expect(offBand(screen())).toBe(null);
    click(tabBtn('보류 '));
    const tree = screen();
    expect(forms(tree)).toEqual([]);                      // 창은 언마운트로 사라졌다
    expect(textOf(tree)).toContain('gamma · VC-A — 보류를 저장하지 못했습니다 — 보류는 2000건까지입니다.');
    click(btn(tree, '지우기'));
    expect(notesOf()?.[KC]).toBeUndefined();
  });
  it('보이는 연장 창의 거절(400)은 창 아래 한 번(목록 위에 겹치지 않음) · 창은 열어 둔다', async () => {
    openExt();
    const res = await saveVisible('보류', null);
    res.r(R400); await settle();
    const tree = screen();
    expect(forms(tree)[0]).toMatchObject({ key: KC, busy: false });
    expect(count(textOf(tree), '보류는 2000건까지입니다.')).toBe(1);
    const ext = find(tree, (n) => n.props?.className === 'snp-hext');
    expect(textOf(ext)).toContain('보류를 저장하지 못했습니다 — 보류는 2000건까지입니다.');
  });
  it('연장의 409: 창(옛 판)을 닫고 목록 위에 서버 사유 · 보류 목록을 다시 받는다', async () => {
    openExt();
    const before = holdsFetches();
    const res = await saveVisible('보류', null);
    res.r(R409); await settle();
    const tree = screen();
    expect(holdsFetches()).toBe(before + 1);              // T1
    expect(forms(tree)).toEqual([]);
    expect(textOf(tree)).toContain('gamma · VC-A — 목록을 받은 뒤 다른 관리자가 이 보류를 바꿨습니다');
  });
  it('풀기의 409: 목록 위 맨 앞(‘*’) · 다시 받기 — 풀기를 고르기만 하거나 다른 VM 연장을 열어도 남고, 새 풀기를 보내면 지운다(D5 · D7)', async () => {
    reset(); click(tabBtn('보류 '));
    const before = holdsFetches();
    click(btn(screen(), '풀기'));
    const res = await releaseVisible();
    res.r(R409); await settle(); screen(); await settle();   // 다시 받은 보류 목록이 와야 그 보류를 다시 풀 수 있다(r3770g G1)
    expect(holdsFetches()).toBe(before + 1);              // T1
    expect(T.holdNoteLines(notesOf())[0].key).toBe('*');
    expect(textOf(screen())).toContain('다른 관리자가 이 보류를 바꿨습니다');
    click(btn(screen(), '풀기')); click(btn(find(screen(), (n) => n.props?.role === 'alertdialog'), '닫기'));
    click(btn(screen(), '연장…'));
    expect(textOf(screen())).toContain('다른 관리자가 이 보류를 바꿨습니다');
    click(btn(screen(), '연장…'));                        // 연장 창 닫기
    click(btn(screen(), '풀기'));
    const r2 = await releaseVisible();
    expect(textOf(screen())).not.toContain('다른 관리자가 이 보류를 바꿨습니다');
    r2.r({ ok: true, released: 1 }); await settle();
  });
  it('풀기의 다른 거절(연결 끊김)도 결과 표로 — 탭을 옮겨도 남고 ‘지금 있는 것’ 표 위에도 보인다(D1)', async () => {
    reset(); click(tabBtn('보류 '));
    click(btn(screen(), '풀기'));
    const res = await releaseVisible();
    click(tabBtn('지금 있는 것'));
    res.j(new Error('Failed to fetch')); await settle();
    expect(textOf(offBand(screen()))).toContain('보류를 풀었는지 확인하지 못했습니다 — Failed to fetch');
    click(tabBtn('보류 '));
    expect(textOf(screen())).toContain('보류를 풀었는지 확인하지 못했습니다 — Failed to fetch');
  });
  it('연장 창 토글 · 닫기는 그 VM 결과를 지운다', async () => {
    openExt();
    const r1 = await saveVisible('보류', null); r1.r(R400); await settle();
    click(btn(screen(), '연장…'));                        // 토글(닫기)
    expect(notesOf()?.[KC]).toBeUndefined();
    click(btn(screen(), '연장…'));
    const r2 = await saveVisible('보류', null); r2.r(R400); await settle();
    click(btn(find(screen(), (n) => n.props?.className === 'snp-hext'), '닫기'));
    expect(notesOf()?.[KC]).toBeUndefined();
  });
  it('풀기 성공은 그 VM 의 지난 결과를 지운다 — 풀기를 고르기만 해서는 남는다', async () => {
    openExt();
    const r1 = await saveVisible('보류', null); r1.r(R400); await settle();
    click(btn(screen(), '풀기'));                         // 확인 줄 — 연장 창은 닫히고 결과는 목록 위로
    expect(forms(screen())).toEqual([]);
    expect(notesOf()?.[KC]).toBeTruthy();
    const res = await releaseVisible();
    res.r({ ok: true, released: 1 }); await settle();
    expect(notesOf()?.[KC]).toBeUndefined();
  });
});

describe('반증 r3770e — 잠긴 이유 · 풀기 대상 · 다시 받은 판 · 언마운트 뒤 늦은 갱신', () => {
  it('잠긴 이유를 보이는 글로 — VM 줄 저장 중 다른 줄 · 보류 탭(N6)', async () => {
    reset(); click(vmBtn('alpha')); click(vmHoldBtn());
    const res = await saveVisible();
    expect(textOf(screen())).not.toContain('저장하는 중입니다 — ');   // 제 창은 ‘저장 중…’ 이 말한다
    click(vmBtn('beta'));
    expect(textOf(screen())).toContain('보류를 저장하는 중입니다(alpha · VC-A) — 끝나면 풀립니다');
    click(tabBtn('보류 '));
    expect(textOf(screen())).toContain('보류를 저장하는 중입니다(alpha · VC-A) — 끝날 때까지 연장 · 풀기를 잠급니다.');
    expect(btn(screen(), '풀기').props.title).toBe('보류를 저장하는 중입니다(alpha · VC-A) — 끝난 뒤 다시 눌러 주세요.');
    res.r({ ok: true }); await settle();
    expect(textOf(screen())).not.toContain('저장하는 중입니다 — ');
  });
  it('풀기 거절 안내에 대상 — 한 건이면 VM · vCenter(N2)', async () => {
    reset(); click(tabBtn('보류 '));
    click(btn(screen(), '풀기'));
    const res = await releaseVisible();
    res.r({ ok: false, reason: '이 vCenter 는 쓰기 범위 밖입니다.' }); await settle();
    expect(textOf(screen())).toContain('gamma · VC-A — 보류를 풀지 못했습니다 — 이 vCenter 는 쓰기 범위 밖입니다.');
  });
  it('409 뒤 다시 받은 판으로 연장 창을 다시 열면 새 판(at)을 보낸다 — 옛 판으로 계속 409 이던 r3770 원결함', async () => {
    openExtC();
    const r1 = await saveVisible('보류', null);
    const NEW_AT = NOW - 1000;
    H.holdsBody = { ...HOLDS_BODY, holds: HOLDS_BODY.holds.map((h) => ({ ...h, at: NEW_AT })) };
    r1.r(R409); await settle(); screen(); await settle();
    click(btn(screen(), '연장…'));
    await saveVisible('보류', null);
    expect(put.mock.calls[0][1].expect).toEqual({ held: true, at: NEW_AT });
  });
  it('풀기 중 탭을 왕복한 뒤 새 목록에서 고른 것은, 옛 목록의 늦은 409 처리가 지우지 않는다(C1 — 틀이 React 처럼 옛 인스턴스 갱신을 버린다)', async () => {
    reset(); click(tabBtn('보류 '));
    click(btn(screen(), '풀기'));
    const res = await releaseVisible();
    click(tabBtn('지금 있는 것')); click(tabBtn('보류 '));
    const isPick = (n) => n.type === 'button' && /^gamma 고르기$/.test(String(n.props['aria-label'] || ''));
    const pick = find(screen(), isPick);
    expect(pick, '새 목록의 고르기 단추').toBeTruthy();
    click(pick);
    expect(find(screen(), isPick).props['aria-pressed']).toBe(true);
    res.r(R409); await settle(); screen(); await settle();
    expect(textOf(screen())).toContain('다른 관리자가 이 보류를 바꿨습니다');
    expect(find(screen(), isPick).props['aria-pressed'], '옛 인스턴스의 setSel({}) 이 새 목록의 고름을 지움').toBe(true);
  });
});

describe('재반증 r3770f — 진행 중 표시는 부모의 holdBusy 하나에서 · 요청 주인 · 접힌 표시 · VM 줄 다시 받기', () => {
  const LOCK_TAB = ' — 끝날 때까지 연장 · 풀기를 잠급니다.';
  it('F1: 풀기 중 탭을 오가면(확인 줄이 버려져도) 보류 탭이 ‘보류를 푸는 중’ 을 말한다 · 확인 줄이 보일 때는 겹쳐 쓰지 않는다(M8)', async () => {
    reset(); click(tabBtn('보류 '));
    click(btn(screen(), '풀기'));
    const res = await releaseVisible();
    let t = textOf(screen());
    expect(t).toContain('푸는 중…');
    expect(t).not.toContain(LOCK_TAB);                    // 확인 줄이 말한다
    click(tabBtn('지금 있는 것')); click(tabBtn('보류 '));
    t = textOf(screen());
    expect(t).not.toContain('푸는 중…');                  // 확인 줄은 버려졌다
    expect(t).toContain(`보류를 푸는 중입니다(gamma · VC-A)${LOCK_TAB}`);
    res.r({ ok: true, released: 1 }); await settle();
    expect(textOf(screen())).not.toContain(LOCK_TAB);
  });
  it('F2: 연장 중 탭을 오가면 ‘다른 요청’ 이 아니라 그 VM 을 말한다 · 연장 창이 보일 때는 겹쳐 쓰지 않는다(M8)', async () => {
    openExtC();
    const res = await saveVisible('보류', null);
    expect(textOf(screen())).not.toContain(LOCK_TAB);   // 창이 ‘저장 중…’ 을 말한다
    click(tabBtn('지금 있는 것')); click(tabBtn('보류 '));
    const t = textOf(screen());
    expect(t).toContain(`보류를 저장하는 중입니다(gamma · VC-A)${LOCK_TAB}`);
    expect(t).not.toContain('다른 보류 요청');
    res.r({ ok: true }); await settle();
  });
  it('F3: VM 줄 — 진행 중인 요청이 그 VM 의 것(보류 탭 연장)이면 ‘이 VM’ · 다른 VM 이면 그 이름', async () => {
    openExtC();
    const res = await saveVisible('보류', null);
    click(tabBtn('지금 있는 것'));
    click(vmBtn('gamma'));
    expect(textOf(screen())).toContain('이 VM 의 보류를 저장하는 중입니다 — 끝나면 풀립니다');
    click(vmBtn('alpha'));
    expect(textOf(screen())).toContain('보류를 저장하는 중입니다(gamma · VC-A) — 끝나면 풀립니다');
    expect(vmHoldBtn().props.title).toBe('보류를 저장하는 중입니다(gamma · VC-A) — 끝난 뒤 다시 눌러 주세요.');
    res.r({ ok: true }); await settle();
  });
  it('F4: 같은 VM 의 다른 창(보류 탭 연장)이 도는 동안 VM 줄 창의 옛 판 저장이 거절돼도 그 창은 ‘저장 중’ 으로 남지 않는다(주인 = 창)', async () => {
    reset(); click(vmBtn('gamma')); click(vmHoldBtn());
    const f0 = find(screen(), (n) => n.type === HoldForm);
    find(f0, (n) => n.type === 'input').props.onChange({ target: { value: '이관' } });
    const staleSave = btn(screen(), '보류').props.onClick;   // 이 판의 저장(잠기기 전의 클로저)
    click(tabBtn('보류 ')); click(btn(screen(), '연장…'));
    const res = await saveVisible('보류', null);           // 보류 탭 연장(같은 VM)
    click(tabBtn('지금 있는 것'));
    staleSave(); await settle();
    const tree = screen();
    expect(forms(tree)[0]).toMatchObject({ key: KC, busy: false });
    expect(btn(tree, '닫기').props.disabled).toBeFalsy();
    expect(put).toHaveBeenCalledTimes(1);                   // 옛 판 저장은 나가지 않았다
    res.r({ ok: true }); await settle();
  });
  it('F5: 접힌 줄 ‘보류 저장 실패’ 는 단추 — 누르면 줄이 펼쳐져 사유가 보이고, 이름에 사유를 싣는다', async () => {
    reset(); click(vmBtn('alpha')); click(vmHoldBtn());
    const res = await saveVisible();
    res.r(R400); await settle();
    let tree = click(vmBtn('alpha'));                       // 접기
    const chip = find(tree, isChip);
    expect(chip.props['aria-label']).toBe('보류 저장 실패(누르면 줄을 펼쳐 사유를 봅니다)');   // 사유는 title(설명)로 한 번만(r3770g G4)
    expect(chip.props.title).toBe('보류를 저장하지 못했습니다 — 보류는 2000건까지입니다.');
    expect(textOf(tree)).not.toContain('보류는 2000건까지입니다.');   // 접혀 있으면 사유 줄은 없다
    tree = click(chip);
    expect(vmBtn('alpha').props['aria-expanded']).toBe(true);
    expect(textOf(tree)).toContain('보류를 저장하지 못했습니다 — 보류는 2000건까지입니다.');   // 펼친 줄의 사유(창 아래)
    expect(find(tree, isChip), '펼친 줄에는 표시가 없다(눌러도 아무 일이 없던 단추 — r3770g G4)').toBe(null);
  });
  it('M5: VM 줄 409 → 스냅샷 목록을 다시 받아 → 다시 연 창은 새 판(at)을 보낸다(옛 판으로 409 가 되풀이되던 r3770 원결함 — VM 줄 길)', async () => {
    reset();
    const NEW_AT = NOW - 2000;
    H.dataBody = snapshotToolView(INV, { hygiene: { snapAgeDays: 7, snapCount: 3, snapSizeGB: 100, exceptions: [], holds: new Map([[KA, { until: NOW + 5 * DAY, reason: '다른 관리자', at: NEW_AT }]]) }, now: NOW });
    click(vmBtn('alpha')); click(vmHoldBtn());
    expect(forms(screen())[0].expect).toEqual({ held: false, at: null });
    const res = await saveVisible();
    res.r(R409); await settle(); screen(); await settle();
    expect(textOf(vmHoldBtn())).toBe('보류 바꾸기 · 풀기…');   // 다시 받은 목록 — 그 사이 다른 관리자가 건 보류
    click(vmHoldBtn());
    expect(forms(screen())[0].expect).toEqual({ held: true, at: NEW_AT });
    await saveVisible('풀기', null);                       // 걸린 보류의 창은 0일(풀기)로 열린다
    expect(put.mock.calls[0][1].expect).toEqual({ held: true, at: NEW_AT });
  });
});

describe('재반증 r3770g — 다시 받기 전 옛 판 · 풀기 대상 · 같은 이름 · 펼친 줄 표시 · 창 title · 저장 중 재호출 · 늦은 응답', () => {
  const HYG = { snapAgeDays: 7, snapCount: 3, snapSizeGB: 100, exceptions: [] };
  const dataWith = (entries) => snapshotToolView(INV, { hygiene: { ...HYG, holds: new Map(entries) }, now: NOW });
  const deferred = () => { const q = []; const fn = () => new Promise((r) => q.push(r)); fn.q = q; return fn; };
  it('G1 VM 줄: 409 뒤 스냅샷 목록이 오기 전에는 그 VM 의 보류 창을 열지 않는다 — 온 뒤 새 판으로', async () => {
    reset(); const NEW_AT = NOW - 3000;
    click(vmBtn('alpha')); click(vmHoldBtn());
    const res = await saveVisible();
    const dq = deferred(); H.dataBody = dq;
    res.r(R409); await settle(); screen(); await settle();
    expect(dq.q).toHaveLength(1);                          // 다시 받기가 나갔고 아직 안 왔다
    let b = vmHoldBtn();
    expect(b.props.disabled).toBe(true);
    expect(b.props.title).toBe('최신 보류 상태를 다시 받는 중입니다 — 받은 뒤 다시 열어 주세요.');
    expect(textOf(screen())).toContain('최신 보류 상태를 다시 받는 중입니다 — 받으면 다시 열 수 있습니다');
    dq.q[0](dataWith([[KA, { until: NOW + 5 * DAY, reason: '다른 관리자', at: NEW_AT }]])); await settle();
    b = vmHoldBtn();
    expect(b.props.disabled).toBeFalsy();
    expect(textOf(screen())).not.toContain('최신 보류 상태를 다시 받는 중');
    click(vmHoldBtn());
    expect(forms(screen())[0].expect).toEqual({ held: true, at: NEW_AT });
  });
  it('G1 보류 탭: 연장 409 뒤 보류 목록이 오기 전에는 그 보류의 연장 · 풀기를 잠근다 — 온 뒤 새 판으로', async () => {
    openExtC(); const NEW_AT = NOW - 4000;
    const r1 = await saveVisible('보류', null);
    const hq = deferred(); H.holdsBody = hq;
    r1.r(R409); await settle(); screen(); await settle();
    expect(hq.q).toHaveLength(1);
    expect(btn(screen(), '연장…').props.disabled).toBe(true);
    expect(btn(screen(), '풀기').props.disabled).toBe(true);
    expect(btn(screen(), '연장…').props.title).toBe('최신 보류 상태를 다시 받는 중입니다 — 받은 뒤 다시 눌러 주세요.');
    expect(textOf(screen())).toContain('최신 보류 상태를 다시 받는 중입니다 — 받을 때까지 그 보류의 연장 · 풀기를 잠급니다.');
    hq.q[0]({ ...HOLDS_BODY, holds: HOLDS_BODY.holds.map((h) => ({ ...h, at: NEW_AT })) }); await settle();
    expect(btn(screen(), '연장…').props.disabled).toBeFalsy();
    click(btn(screen(), '연장…'));
    await saveVisible('보류', null);
    expect(put.mock.calls[0][1].expect).toEqual({ held: true, at: NEW_AT });
  });
  it('G1 풀기: 409 뒤 보류 목록이 오기 전에는 그 보류를 다시 풀 수 없다', async () => {
    reset(); click(tabBtn('보류 '));
    click(btn(screen(), '풀기'));
    const res = await releaseVisible();
    const hq = deferred(); H.holdsBody = hq;
    res.r(R409); await settle(); screen(); await settle();
    expect(btn(screen(), '풀기').props.disabled).toBe(true);
    hq.q[0](HOLDS_BODY); await settle();
    expect(btn(screen(), '풀기').props.disabled).toBeFalsy();
  });
  it('G1: 보류 탭 409 를 받은 VM 의 VM 줄 창(옛 판)이 열려 있으면 닫는다 — 저장하면 같은 409 였다', async () => {
    reset(); click(vmBtn('gamma')); click(vmHoldBtn());
    expect(forms(screen()).map((f) => f.key)).toEqual([KC]);
    click(tabBtn('보류 ')); click(btn(screen(), '연장…'));
    const r1 = await saveVisible('보류', null);
    r1.r(R409); await settle();
    click(tabBtn('지금 있는 것'));
    expect(forms(screen())).toEqual([]);
  });
  it('G2: 풀기 중 VM 줄 — 그 풀기에 든 VM 은 ‘이 VM’, 다른 VM 은 대상(이름 · vCenter)', async () => {
    reset(); click(tabBtn('보류 '));
    click(btn(screen(), '풀기'));
    const res = await releaseVisible();
    click(tabBtn('지금 있는 것'));
    click(vmBtn('gamma'));
    expect(textOf(screen())).toContain('이 VM 의 보류를 푸는 중입니다 — 끝나면 풀립니다');
    click(vmBtn('alpha'));
    expect(textOf(screen())).toContain('보류를 푸는 중입니다(gamma · VC-A) — 끝나면 풀립니다');
    res.r({ ok: true, released: 1 }); await settle();
  });
  it('G5: 열어 둔 창의 저장 단추 title 도 같은 글(부모 holdBusy) — 다른 VM 이면 대상, 같은 VM 이면 ‘이 VM’', async () => {
    reset(); click(vmBtn('alpha')); click(vmHoldBtn());
    click(tabBtn('보류 ')); click(btn(screen(), '연장…'));
    const res = await saveVisible('보류', null);
    click(tabBtn('지금 있는 것'));
    expect(btn(screen(), '보류').props.title).toBe('보류를 저장하는 중입니다(gamma · VC-A) — 끝난 뒤 다시 눌러 주세요.');
    res.r({ ok: true }); await settle();
  });
  it('G6: 저장 중인 판의 저장을 다시 불러도(단추 밖 입구) 요청은 하나 · 창은 저장 중 그대로', async () => {
    reset(); click(vmBtn('alpha')); click(vmHoldBtn());
    const res = await saveVisible();
    const again = find(screen(), (n) => n.type === 'button' && textOf(n) === '저장 중…');
    expect(again.props.disabled).toBe(true);
    again.props.onClick(); await settle();
    expect(put).toHaveBeenCalledTimes(1);
    expect(forms(screen())[0]).toMatchObject({ key: KA, busy: true });
    res.r({ ok: true }); await settle();
  });
  it('M11: 스냅샷 목록 응답이 뒤바뀌어 와도 늦게 온 이전 응답은 버린다(seq)', async () => {
    reset(); const dq = deferred(); H.dataBody = dq;
    click(vmBtn('alpha')); click(vmHoldBtn());
    let res = await saveVisible(); res.r({ ok: true }); await settle(); screen();
    click(vmBtn('beta')); click(vmHoldBtn());
    res = await saveVisible(); res.r({ ok: true }); await settle(); screen();
    expect(dq.q).toHaveLength(2);
    dq.q[1](dataWith([[KA, { until: NOW + 5 * DAY, reason: '새 판', at: NOW - 5000 }]])); await settle();
    dq.q[0](DATA); await settle();
    click(vmBtn('alpha'));
    expect(textOf(vmHoldBtn())).toBe('보류 바꾸기 · 풀기…');
  });
});

describe('재반증 r3770h — 쓰기가 끝나면(성공 · 409 · 답 없음) 한 곳에서 다시 받기 잠금 · 받기 번호로 해제', () => {
  const HYG = { snapAgeDays: 7, snapCount: 3, snapSizeGB: 100, exceptions: [] };
  const dataWith = (entries) => snapshotToolView(INV, { hygiene: { ...HYG, holds: new Map(entries) }, now: NOW });
  const deferred = () => { const q = []; const fn = () => new Promise((r, j) => q.push({ r, j })); fn.q = q; return fn; };
  const openExtC = () => { reset(); click(tabBtn('보류 ')); click(btn(screen(), '연장…')); };
  it('H2 VM 줄: 저장 성공 뒤 스냅샷 목록이 오기 전에는 그 VM 의 보류 창을 열지 않는다 — 온 뒤 새 판(at)으로(옛 판이면 곧바로 409 였다)', async () => {
    reset(); const NEW_AT = NOW - 6000;
    click(vmBtn('alpha')); click(vmHoldBtn());
    const res = await saveVisible();
    const dq = deferred(); H.dataBody = dq;
    res.r({ ok: true }); await settle(); screen(); await settle();
    expect(dq.q).toHaveLength(1);
    const b = vmHoldBtn();
    expect(b.props.disabled).toBe(true);
    expect(b.props.title).toBe(`${T.HOLD_RESYNC_TEXT} — 받은 뒤 다시 열어 주세요.`);
    click(vmBtn('beta'));
    expect(vmHoldBtn().props.disabled).toBeFalsy();           // 다른 VM 은 잠그지 않는다
    click(vmBtn('alpha'));
    dq.q[0].r(dataWith([[KA, { until: NOW + 30 * DAY, reason: '이관 끝날 때까지', at: NEW_AT }]])); await settle();
    expect(vmHoldBtn().props.disabled).toBeFalsy();
    click(vmHoldBtn());
    expect(forms(screen())[0].expect).toEqual({ held: true, at: NEW_AT });
  });
  it('H3 보류 탭: 연장 성공 뒤 보류 목록이 오기 전에는 그 보류의 연장 · 풀기를 잠근다 — 온 뒤 새 판으로', async () => {
    openExtC(); const NEW_AT = NOW - 7000;
    const r1 = await saveVisible('보류', null);
    const hq = deferred(); H.holdsBody = hq;
    r1.r({ ok: true }); await settle(); screen(); await settle();
    expect(hq.q).toHaveLength(1);
    expect(btn(screen(), '연장…').props.disabled).toBe(true);
    expect(btn(screen(), '풀기').props.disabled).toBe(true);
    hq.q[0].r({ ...HOLDS_BODY, holds: HOLDS_BODY.holds.map((h) => ({ ...h, at: NEW_AT })) }); await settle();
    click(btn(screen(), '연장…'));
    await saveVisible('보류', null);
    expect(put.mock.calls[0][1].expect).toEqual({ held: true, at: NEW_AT });
  });
  it('H4 풀기: 성공 뒤 그 VM 의 VM 줄은 스냅샷 목록을 다시 받을 때까지 잠긴다(옛 판 = 아직 보류 중으로 보낸다)', async () => {
    reset(); const dq = deferred(); H.dataBody = dq;
    click(tabBtn('보류 ')); click(btn(screen(), '풀기'));
    const res = await releaseVisible();
    res.r({ ok: true, released: 1 }); await settle(); screen(); await settle();
    click(tabBtn('지금 있는 것')); click(vmBtn('gamma'));
    expect(vmHoldBtn().props.disabled).toBe(true);
    dq.q.at(-1).r(dataWith([])); await settle();
    click(vmHoldBtn());
    expect(forms(screen())[0].expect).toEqual({ held: false, at: null });
  });
  it('H1: 표시한 뒤 · 새 받기가 시작되기 전에 도착한 앞선 받기(옛 판)는 잠금을 풀지 않는다', async () => {
    reset(); const dq = deferred(); H.dataBody = dq;
    click(vmBtn('beta')); click(vmHoldBtn());
    let res = await saveVisible(); res.r({ ok: true }); await settle();
    click(vmBtn('alpha'));                                     // 이 그리기에서 받기 ①(beta 저장 뒤 · alpha 저장 전)이 나간다 — 아직 안 옴
    expect(dq.q).toHaveLength(1);
    click(vmHoldBtn());
    res = await saveVisible(); res.r({ ok: true }); await settle();   // alpha 표시 · tick — 새 받기는 다음 그리기에
    dq.q[0].r(DATA); await settle();                           // 받기 ①(alpha 저장 전 시작 — 옛 판)이 지금 도착
    expect(vmHoldBtn().props.disabled).toBe(true);            // 이 그리기 뒤에 받기 ② 가 나간다
    await settle();
    expect(dq.q).toHaveLength(2);
    expect(vmHoldBtn().props.disabled).toBe(true);
    dq.q[1].r(dataWith([[KA, { until: NOW + 30 * DAY, reason: 'r', at: NOW - 8000 }]])); await settle();
    expect(vmHoldBtn().props.disabled).toBeFalsy();
  });
  it('Mc: 표시 뒤에 시작했어도 더 새 받기에 밀려 버려진 응답은 잠금을 풀지 않는다(보이는 목록이 바뀌지 않았다)', async () => {
    reset(); const dq = deferred(); H.dataBody = dq;
    click(vmBtn('alpha')); click(vmHoldBtn());
    let res = await saveVisible(); res.r({ ok: true }); await settle();
    click(vmBtn('beta'));                                      // 받기 ①(alpha 표시 뒤)이 나간다
    click(vmHoldBtn());
    res = await saveVisible(); res.r({ ok: true }); await settle();
    click(vmBtn('alpha'));                                     // 받기 ②(beta 표시 뒤)가 나간다 — ① 은 이제 옛 받기
    expect(dq.q).toHaveLength(2);
    dq.q[0].r(dataWith([[KA, { until: NOW + 30 * DAY, reason: 'r', at: NOW - 9000 }]])); await settle();   // ① 이 늦게 — 버린다(seq)
    expect(vmHoldBtn().props.disabled).toBe(true);
    dq.q[1].r(dataWith([[KA, { until: NOW + 30 * DAY, reason: 'r', at: NOW - 9000 }]])); await settle();
    expect(vmHoldBtn().props.disabled).toBeFalsy();
  });
  it('Ma · Mb: 다시 받기가 실패해도(스냅샷 목록 · 보류 목록) 그 칸은 내린다 — 더 기다려도 오지 않는다', async () => {
    const resyncOf = () => H.slots.map((b) => b?.v).find((v) => v && typeof v === 'object' && !Array.isArray(v)
      && Object.values(v).some((e) => e && typeof e === 'object' && 'data' in e && 'holds' in e));
    reset(); const dq = deferred(); const hq = deferred(); H.dataBody = dq; H.holdsBody = hq;
    click(vmBtn('gamma')); click(vmHoldBtn());
    const res = await saveVisible();
    res.r({ ok: true }); await settle(); screen(); await settle();
    expect(vmHoldBtn().props.disabled).toBe(true);
    expect(resyncOf()?.[KC]).toBeTruthy();
    dq.q.at(-1).j(new Error('Failed to fetch')); await settle();
    expect(vmHoldBtn().props.disabled).toBeFalsy();           // Ma: 옛 목록을 그대로 둔 채 풀린다(열면 옛 판 — 409 면 다시 받는다)
    expect(resyncOf()?.[KC]?.holds).not.toBeNull();
    hq.q.at(-1).j(new Error('Failed to fetch')); await settle();
    expect(resyncOf()?.[KC]).toBeUndefined();                  // Mb: 보류 목록 실패면 목록 대신 오류가 보인다(잠글 줄이 없다) — 표의 칸도 내린다
  });
  it('본문이 있는 그 밖의 거절(400)은 서버가 바꾸지 않았다 — 잠그지 않고 창을 열어 둔다', async () => {
    reset(); click(vmBtn('alpha')); click(vmHoldBtn());
    const res = await saveVisible();
    const n0 = H.fetched.length;
    res.r(R400); await settle(); screen(); await settle();
    expect(forms(screen())[0]).toMatchObject({ key: KA, busy: false });
    expect(H.fetched.length).toBe(n0);                         // 다시 받지도 않는다
    expect(textOf(screen())).not.toContain(T.HOLD_RESYNC_TEXT);
  });
  it('H6: 목록에 없는 키만 다시 받는 중이면 보류 탭에 잠금 줄을 쓰지 않는다', async () => {
    reset(); const hq = deferred(); H.holdsBody = hq;
    click(vmBtn('alpha')); click(vmHoldBtn());
    const res = await saveVisible();
    res.r({ ok: true }); await settle(); screen(); await settle();
    click(tabBtn('보류 '));
    expect(textOf(screen())).not.toContain(T.HOLD_RESYNC_TEXT);   // 보류 탭 목록(옛 판)에 alpha 가 없다
    expect(btn(screen(), '연장…').props.disabled).toBeFalsy();
  });
});

describe('재반증 r3770i — 결과를 모르면(답 없음 · 5xx · 빈 본문) 409 와 같이 창을 닫고 다시 받는다 · 보류 목록 쪽 받기 번호', () => {
  const HYG = { snapAgeDays: 7, snapCount: 3, snapSizeGB: 100, exceptions: [] };
  const dataWith = (entries) => snapshotToolView(INV, { hygiene: { ...HYG, holds: new Map(entries) }, now: NOW });
  const deferred = () => { const q = []; const fn = () => new Promise((r, j) => q.push({ r, j })); fn.q = q; return fn; };
  const openExtC = () => { reset(); click(tabBtn('보류 ')); click(btn(screen(), '연장…')); };
  const HTTP = (status, body, m = `/tools/snapshots/holds -> ${status}`) => Object.assign(new Error(m), { status, body });
  it('I3 VM 줄: 답을 못 받으면 창(옛 판)을 닫는다 — 다시 받은 뒤 다시 열면 새 판(at)으로(서버가 실제로 저장했던 경우)', async () => {
    reset(); const NEW_AT = NOW - 11000; const dq = deferred(); H.dataBody = dq;
    click(vmBtn('alpha')); click(vmHoldBtn());
    const res = await saveVisible();
    res.j(new Error('Failed to fetch')); await settle(); screen(); await settle();
    expect(forms(screen())).toEqual([]);
    expect(vmHoldBtn().props.disabled).toBe(true);
    expect(textOf(screen())).toContain('보류를 저장했는지 확인하지 못했습니다 — Failed to fetch');
    dq.q.at(-1).r(dataWith([[KA, { until: NOW + 30 * DAY, reason: '이관 끝날 때까지', at: NEW_AT }]])); await settle();
    click(vmHoldBtn());
    expect(forms(screen())[0].expect).toEqual({ held: true, at: NEW_AT });
  });
  it('I1 VM 줄: 앞단 502(빈 본문) · 공통 오류 500 도 결과를 모른다 — 닫고 다시 받는다 · 권한 403 은 서버가 바꾸지 않았다 — 창을 열어 둔다', async () => {
    for (const e of [HTTP(502, {}), HTTP(500, { ok: false, error: 'internal error' }, 'internal error')]) {
      reset(); click(vmBtn('alpha')); click(vmHoldBtn());
      const res = await saveVisible();
      const n0 = H.fetched.length;
      res.j(e); await settle(); screen(); await settle();
      expect(forms(screen())).toEqual([]);
      expect(H.fetched.length).toBeGreaterThan(n0);
    }
    reset(); click(vmBtn('alpha')); click(vmHoldBtn());
    const res = await saveVisible();
    const n0 = H.fetched.length;
    res.j(HTTP(403, { error: 'forbidden', requiredRole: ['admin'] }, '권한이 없습니다')); await settle(); screen(); await settle();
    expect(forms(screen())[0]).toMatchObject({ key: KA, busy: false });
    expect(H.fetched.length).toBe(n0);
    expect(textOf(screen())).toContain('보류를 저장하지 못했습니다 — 권한이 없습니다');
  });
  it('I2 보류 탭: 연장의 답을 못 받으면 연장 창(옛 판)을 닫고 · 그 줄을 다시 받을 때까지 잠근다 — 온 뒤 새 판으로', async () => {
    openExtC(); const NEW_AT = NOW - 12000;
    const r1 = await saveVisible('보류', null);
    const hq = deferred(); H.holdsBody = hq;
    r1.j(new Error('signal timed out')); await settle(); screen(); await settle();
    expect(find(screen(), (n) => n.type === HoldForm)).toBeNull();
    expect(btn(screen(), '연장…').props.disabled).toBe(true);
    expect(textOf(screen())).toContain('gamma · VC-A — 보류를 저장했는지 확인하지 못했습니다 — signal timed out');
    hq.q.at(-1).r({ ...HOLDS_BODY, holds: HOLDS_BODY.holds.map((h) => ({ ...h, at: NEW_AT })) }); await settle();
    click(btn(screen(), '연장…'));
    await saveVisible('보류', null);
    expect(put.mock.calls[0][1].expect).toEqual({ held: true, at: NEW_AT });
  });
  it('고른 것 풀기: 결과를 모르면(답 없음) 409 와 같이 고른 것을 비운다 · 서버가 바꾸지 않았다고 답하면(400) 고른 것을 남긴다(다시 시도)', async () => {
    const isPick = (n) => n.type === 'button' && /^gamma 고르기$/.test(String(n.props['aria-label'] || ''));
    for (const [fail, kept] of [[new Error('Failed to fetch'), false], [Object.assign(new Error('r'), { status: 400, body: { ok: false, reason: 'r' } }), true]]) {
      reset(); click(tabBtn('보류 '));
      click(find(screen(), isPick));
      click(btn(screen(), '고른 것 풀기'));
      const res = await releaseVisible();
      res.j(fail); await settle(); screen(); await settle();
      expect(!!find(screen(), isPick).props['aria-pressed'], String(fail.message)).toBe(kept);
    }
  });
  it('M7 보류 목록 쪽 H1: 표시 뒤 · 새 받기 전에 도착한 앞선 보류 목록 받기(옛 판)는 그 줄의 잠금을 풀지 않는다', async () => {
    reset(); const hq = deferred(); H.holdsBody = hq;
    click(vmBtn('alpha')); click(vmHoldBtn());
    let res = await saveVisible(); res.r({ ok: true }); await settle();
    click(tabBtn('보류 '));                                     // 받기 ①(alpha 표시 뒤 · gamma 연장 전)이 나간다
    expect(hq.q).toHaveLength(1);
    click(btn(screen(), '연장…'));
    res = await saveVisible('보류', null); res.r({ ok: true }); await settle();   // gamma 표시 — 새 받기는 다음 그리기에
    hq.q[0].r(HOLDS_BODY); await settle();                       // 받기 ①(gamma 연장 전 시작 — 옛 판)이 지금 도착
    expect(btn(screen(), '연장…').props.disabled).toBe(true);     // 이 그리기 뒤에 받기 ② 가 나간다
    await settle();
    expect(hq.q).toHaveLength(2);
    expect(btn(screen(), '연장…').props.disabled).toBe(true);
    hq.q[1].r({ ...HOLDS_BODY, holds: HOLDS_BODY.holds.map((h) => ({ ...h, at: NOW - 13000 })) }); await settle();
    expect(btn(screen(), '연장…').props.disabled).toBeFalsy();
  });
  it('M6 보류 목록 쪽 Mc: 더 새 받기에 밀려 버려진(live 아님) 보류 목록 응답은 잠금을 풀지 않는다', async () => {
    reset(); const hq = deferred(); H.holdsBody = hq;
    click(tabBtn('보류 ')); click(btn(screen(), '연장…'));
    let res = await saveVisible('보류', null); res.r({ ok: true }); await settle();
    screen();                                                    // 받기 ①(gamma 표시 뒤)
    click(tabBtn('지금 있는 것')); click(vmBtn('alpha')); click(vmHoldBtn());
    res = await saveVisible(); res.r({ ok: true }); await settle();
    click(tabBtn('보류 '));                                      // 받기 ② — ① 은 이제 live 아님
    expect(hq.q).toHaveLength(2);
    hq.q[0].r({ ...HOLDS_BODY, holds: HOLDS_BODY.holds.map((h) => ({ ...h, at: NOW - 14000 })) }); await settle();
    expect(btn(screen(), '연장…').props.disabled).toBe(true);
    hq.q[1].r({ ...HOLDS_BODY, holds: HOLDS_BODY.holds.map((h) => ({ ...h, at: NOW - 14000 })) }); await settle();
    expect(btn(screen(), '연장…').props.disabled).toBeFalsy();
  });
});

describe('결과 표 판정 함수(snapText)', () => {
  it('holdNoteText — 409 는 서버 사유 그대로 · 그 밖은 무엇이 실패했는지 붙인다(풀기는 따로)', () => {
    expect(T.holdNoteText('바뀜', 'hold-changed')).toBe('바뀜');
    expect(T.holdNoteText('바뀜', 'hold-changed', { unsure: true })).toBe('바뀜');
    expect(T.holdNoteText('보류는 2000건까지입니다.', '')).toBe('보류를 저장하지 못했습니다 — 보류는 2000건까지입니다.');
    expect(T.holdNoteText('못 읽음', 'holdsUnreadable')).toBe('보류를 저장하지 못했습니다 — 못 읽음');
    expect(T.holdNoteText('없음', '', { release: true })).toBe('보류를 풀지 못했습니다 — 없음');
    // r3770i I3: 결과를 모르면 단정하지 않는다
    expect(T.holdNoteText('signal timed out', '', { unsure: true })).toBe('보류를 저장했는지 확인하지 못했습니다 — signal timed out · 다시 받은 목록에서 지금 상태를 확인해 주세요');
    expect(T.holdNoteText('끊김', '', { release: true, unsure: true })).toBe('보류를 풀었는지 확인하지 못했습니다 — 끊김 · 다시 받은 목록에서 지금 상태를 확인해 주세요');
    expect(T.holdChip({ unsure: true })).toBe('보류 저장 확인 필요'); expect(T.holdChip({ text: 'x' })).toBe('보류 저장 실패');
  });
  it('holdNotesSet — 넣기 · 지우기, 지울 것이 없으면 같은 객체(상태가 바뀌지 않게)', () => {
    const a = T.holdNotesSet({}, 'A', { text: 'x' });
    expect(a).toEqual({ A: { text: 'x' } });
    expect(T.holdNotesSet(a, 'A', null)).toEqual({});
    expect(T.holdNotesSet(a, 'B', null)).toBe(a);
    expect(T.holdNotesSet(null, 'B', null)).toEqual({});
  });
  it('holdNoteLines — 여러 건 풀기(‘*’)가 먼저 · VM 은 ‘이름 · vCenter — 사유’ · 지우기 단추의 읽는 이름', () => {
    expect(T.holdNoteLines({ A: { text: '거절', name: 'alpha', where: 'VC-A' }, '*': { text: '바뀜' } })).toEqual([
      { key: '*', text: '바뀜', label: '보류 풀기 안내 지우기' }, { key: 'A', text: 'alpha · VC-A — 거절', label: 'alpha · VC-A 안내 지우기' }]);
    expect(T.holdNoteLines({ A: { text: '거절', name: 'alpha' } })[0].text).toBe('alpha — 거절');
    expect(T.holdNoteLines(null)).toEqual([]);
  });
  it('holdBusyText — 이름이 비어도 vCenter 는 남긴다(r3770h H6)', () => {
    expect(T.holdBusyText({ key: 'A', name: '', where: 'VC-A' })).toBe('보류를 저장하는 중입니다(VC-A)');
    expect(T.holdBusyText({ key: 'A', name: 'alpha', where: 'VC-A' })).toBe('보류를 저장하는 중입니다(alpha · VC-A)');
    expect(T.holdBusyText({ key: 'A', name: '', where: '' })).toBe('다른 보류 요청을 처리하는 중입니다');
  });
  it('holdStaleAfter · holdRefused — 서버가 바꾸지 않았다고 확실히 답한 것만 ‘안 바뀜’ · 그 밖(409 · 답 없음 · 5xx · 빈 본문)은 다시 받는다(r3770i I1)', () => {
    const E = (extra) => Object.assign(new Error('x'), extra);
    expect(T.holdStaleAfter(E({ body: { ok: false, code: 'hold-changed', reason: 'r' }, changeRejected: true }))).toBe(true);
    expect(T.holdStaleAfter(E({ status: 409, body: { ok: false, code: 'hold-changed', reason: 'r' } }))).toBe(true);
    expect(T.holdStaleAfter(new Error('Failed to fetch'))).toBe(true);
    expect(T.holdStaleAfter(null)).toBe(true);
    expect(T.holdStaleAfter(E({ status: 502, body: {} }))).toBe(true);                                        // 앞단 HTML — api.js 의 빈 본문
    expect(T.holdStaleAfter(E({ status: 500, body: { ok: false, error: 'internal error' } }))).toBe(true);     // 공통 오류 처리기 — 쓰기 뒤일 수 있다
    expect(T.holdStaleAfter(E({ status: 500, body: { ok: false, reason: '무엇' } }))).toBe(true);              // 5xx 는 사유가 있어도 모른다
    expect(T.holdStaleAfter(E({ status: 503, body: { ok: false, reason: '업그레이드 중' } }))).toBe(true);
    expect(T.holdStaleAfter(E({ body: { ok: false, reason: '400' } }))).toBe(true);                            // 상태도 changeRejected 도 없으면 모른다
    expect(T.holdStaleAfter(E({ body: { ok: false, reason: '400' }, changeRejected: true }))).toBe(false);      // 400 본문(sendJson 이 돌려줌)
    expect(T.holdStaleAfter(E({ status: 400, body: { ok: false, reason: 'r' } }))).toBe(false);
    expect(T.holdStaleAfter(E({ status: 404, body: { ok: false, reason: 'r' } }))).toBe(false);
    expect(T.holdStaleAfter(E({ status: 403, body: { ok: false, reason: 'r' } }))).toBe(false);
    expect(T.holdStaleAfter(E({ status: 403, body: { error: 'forbidden', requiredRole: ['admin'] } }))).toBe(false);
    expect(T.holdStaleAfter(E({ status: 503, body: { ok: false, code: 'holdsUnreadable', reason: 'r' } }))).toBe(false);
    expect(T.holdStaleAfter(E({ status: 400, body: { ok: false, reason: '  ' } }))).toBe(true);               // 사유가 빈 거절은 우리 서버 모양이 아니다
    expect(T.holdRefused(E({ status: 400, body: [] }))).toBe(false);
  });
  it('holdResyncMark · Done — 표시 번호보다 뒤에 시작한 받기만 그 칸을 내린다 · 둘 다 내리면 키를 지운다 · 바뀔 것이 없으면 같은 객체', () => {
    const s = T.holdResyncMark({}, ['A'], { data: 3, holds: 5 });
    expect(s).toEqual({ A: { data: 3, holds: 5 } });
    expect(T.holdResyncDone(s, 'data', 3)).toBe(s);           // 표시할 때 이미 나가 있던 받기(옛 판)
    const d = T.holdResyncDone(s, 'data', 4);
    expect(d).toEqual({ A: { data: null, holds: 5 } });
    expect(T.holdResyncWaits(d, 'A', 'data')).toBe(false); expect(T.holdResyncWaits(d, 'A', 'holds')).toBe(true);
    expect(T.holdResyncDone(d, 'holds', 6)).toEqual({});
    expect(T.holdResyncWaits(null, 'A', 'data')).toBe(false);
    expect(T.holdResyncMark({}, ['A'], { data: 0, holds: 0 }).A).toEqual({ data: 0, holds: 0 });   // 0 도 기다림(null 만 아님)
  });
});

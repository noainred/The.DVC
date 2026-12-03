// v3.77.0 보류 저장 결과 — 구조 재설계(r3770 ④ → r3770b → 화면 2차 → r3770c 로 부분 수정이 네 번 새 결함을 냈다).
//   결과(실패 사유)는 VM 키마다 하나, 스냅샷 화면(부모)이 갖는다(snapText.holdNotesSet). 창(VM 줄 · 보류 탭 연장)은 결과를 들지 않는다 —
//   창은 펼친 줄 · 탭 · 다른 줄 창에 따라 안 보이거나 버려져, 창에 넣은 사유가 어디에도 남지 않았다(r3770c 재현 순서가 아래 첫 시험).
// 실제 SnapshotTool · HoldList 를 훅 흉내로 돌린다(r3770c 반증의 틀 — 그리는 도구 없이 함수로 부르고 훅은 칸 배열).
//   흉내 규칙: 클릭은 누른 뒤 곧바로 다시 그린다 · 응답 뒤 그리기는 다음 클릭 · 화면 읽기 때.
//   HoldList 가 그려지지 않은 판에서는 그 칸을 버린다(React 의 언마운트 — 탭을 옮기면 연장 창이 사라진다).
import { describe, it, expect, vi } from 'vitest';

const H = vi.hoisted(() => ({ slots: [], i: 0 }));
vi.mock('react', async (orig) => {
  const R = await orig();
  const slot = (make) => { const i = H.i++; if (!(i in H.slots)) H.slots[i] = make(); return i; };
  const useState = (init) => { const i = slot(() => (typeof init === 'function' ? init() : init)); return [H.slots[i], (v) => { H.slots[i] = typeof v === 'function' ? v(H.slots[i]) : v; }]; };
  const useRef = (init) => H.slots[slot(() => ({ current: init }))];
  const useMemo = (fn) => fn();
  const useEffect = () => {};
  return { ...R, default: { ...R.default, useState, useRef, useMemo, useEffect }, useState, useRef, useMemo, useEffect };
});
const put = vi.fn();
const post = vi.fn();
vi.mock('../../../api.js', async (orig) => ({ ...(await orig()), fetchJson: () => new Promise(() => {}), putJson: (...a) => put(...a), postJson: (...a) => post(...a),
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
const click = (el) => { expect(el, '누를 단추가 없음').toBeTruthy(); el.props.onClick(); return screen(); };
const btn = (tree, label) => find(tree, (n) => n.type === 'button' && textOf(n) === label);
const vmBtn = (name) => find(screen(), (n) => n.type === 'button' && n.props.className === 'snp-vm' && String(n.props.title || '').startsWith(`${name} `));
const tabBtn = (prefix) => find(screen(), (n) => n.type === 'button' && n.props['aria-pressed'] !== undefined && textOf(n).startsWith(prefix));
const vmHoldBtn = () => find(screen(), (n) => n.type === 'button' && /^보류(…| 바꾸기 · 풀기…)$/.test(textOf(n)));
const forms = (tree) => findAll(tree, (n) => n.type === HoldForm).map((n) => n.props.form);
const notesOf = () => H.slots.find((v) => v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).some((k) => k.includes('\n') && v[k]?.text));
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { await tick(); await tick(); };
/** 지금 보이는 보류 창에 사유를 적고 저장을 누른다 — 응답은 돌려준 r(본문) · j(던짐)로 나중에. */
function saveVisible(label = '보류', reason = '이관 끝날 때까지') {
  let done; put.mockReset(); put.mockImplementation(() => new Promise((r, j) => { done = { r, j }; }));
  const f = find(screen(), (n) => n.type === HoldForm);
  const input = find(f, (n) => n.type === 'input');
  if (input && reason != null) { input.props.onChange({ target: { value: reason } }); }
  click(btn(screen(), label));
  return done;
}
const reset = () => { H.slots = []; screen(); };
const R400 = { ok: false, reason: '보류는 2000건까지입니다.' };
const R409 = { ok: false, code: 'hold-changed', changed: 1, reason: '목록을 받은 뒤 다른 관리자가 이 보류를 바꿨습니다 — 아무것도 바꾸지 않았습니다.' };

describe('VM 줄 — 실패는 그 VM 의 결과로 남는다(창이 보이든 말든)', () => {
  it('r3770c 순서: 저장 → 다른 줄 펼침 → 거절 → 다른 줄 창 열기 → 앞 줄을 다시 펼치면 사유가 보이고, 다른 줄 창은 그대로', async () => {
    reset(); click(vmBtn('alpha')); click(vmHoldBtn());
    const res = saveVisible();
    click(vmBtn('beta'));
    res.r(R400); await settle();
    click(vmHoldBtn());                                   // beta 창
    const bf = forms(screen())[0];
    expect(bf.key).toBe(KB);
    find(find(screen(), (n) => n.type === HoldForm), (n) => n.type === 'input').props.onChange({ target: { value: '적던 것' } });
    click(vmBtn('alpha'));
    const t = textOf(screen());
    expect(count(t, '보류를 저장하지 못했습니다 — 보류는 2000건까지입니다.')).toBe(1);
    click(vmBtn('beta'));
    expect(forms(screen())[0]).toMatchObject({ key: KB, reason: '적던 것' });   // 앞 창의 응답이 새 창을 덮지 않는다(r3770b)
  });
  it('보이는 창의 거절(400): 창은 열어 둔 채(고쳐서 다시) 사유는 창 아래 한 번 — 창 안에 겹쳐 적지 않는다', async () => {
    reset(); click(vmBtn('alpha')); click(vmHoldBtn());
    const res = saveVisible();
    res.r(R400); await settle();
    const tree = screen();
    expect(forms(tree)[0]).toMatchObject({ key: KA, busy: false });
    expect(forms(tree)[0].error || '').toBe('');
    expect(count(textOf(tree), '보류는 2000건까지입니다.')).toBe(1);
  });
  it('판이 바뀐 거절(409): 창(옛 판)을 닫고 서버 사유를 그대로 — 줄을 접어도 신호 칸에 ‘보류 저장 실패’', async () => {
    reset(); click(vmBtn('alpha')); click(vmHoldBtn());
    const res = saveVisible();
    res.r(R409); await settle();
    let tree = screen();
    expect(forms(tree)).toEqual([]);
    expect(textOf(tree)).toContain('다른 관리자가 이 보류를 바꿨습니다');
    expect(textOf(tree)).not.toContain('저장하지 못했습니다');
    tree = click(vmBtn('alpha'));                         // 접기
    const chip = find(tree, (n) => n.type === 'em' && textOf(n) === '보류 저장 실패');
    expect(chip?.props.title).toContain('다른 관리자가 이 보류를 바꿨습니다');
    expect(findAll(tree, (n) => n.type === 'em' && textOf(n) === '보류 저장 실패')).toHaveLength(1);   // 다른 VM 줄에는 없다
  });
  it('지우는 때 — 그 VM 창을 다시 열 때 · 다시 저장을 누를 때(응답 전) · 저장 성공 · ‘지우기’ · 창 닫기', async () => {
    const failOnce = async () => { reset(); click(vmBtn('alpha')); click(vmHoldBtn()); const r = saveVisible(); r.r(R400); await settle(); expect(notesOf()?.[KA]).toBeTruthy(); };
    await failOnce(); click(vmHoldBtn()); expect(notesOf()?.[KA]).toBeUndefined();                          // 창 단추(토글)
    await failOnce(); const r2 = saveVisible(); expect(notesOf()?.[KA]).toBeUndefined();                     // 다시 저장(응답 전)
    r2.r({ ok: true }); await settle(); expect(forms(screen())).toEqual([]);                                // 성공 — 창 닫힘
    expect(notesOf()?.[KA]).toBeUndefined();
    await failOnce(); click(btn(screen(), '지우기')); expect(notesOf()?.[KA]).toBeUndefined();               // 지우기
    await failOnce(); click(btn(screen(), '닫기')); expect(notesOf()?.[KA]).toBeUndefined();                 // 창 닫기
  });
  it('같은 VM 의 다른 창(보류 탭 연장)이 먼저 실패해도, 뒤에 온 VM 줄 저장 성공이 그 VM 의 결과를 지운다(마지막 결과가 성공)', async () => {
    reset(); click(vmBtn('gamma')); click(vmHoldBtn());
    const r1 = saveVisible(forms(screen())[0].days ? '보류' : '풀기');
    click(tabBtn('보류 ')); click(btn(screen(), '연장…'));
    const r2 = saveVisible('보류', null);
    r2.r(R400); await settle();
    expect(notesOf()?.[KC]).toBeTruthy();
    r1.r({ ok: true }); await settle();
    expect(notesOf()?.[KC]).toBeUndefined();
  });
  it('연결 끊김(던짐)도 사유로 남긴다 — 무엇이 실패했는지 붙여서', async () => {
    reset(); click(vmBtn('alpha')); click(vmHoldBtn());
    const res = saveVisible();
    click(vmBtn('alpha'));                                // 접기
    res.j(new Error('Failed to fetch')); await settle();
    const tree = screen();
    expect(find(tree, (n) => n.type === 'em' && textOf(n) === '보류 저장 실패')?.props.title).toBe('보류를 저장하지 못했습니다 — Failed to fetch');
  });
  it('VM 줄의 실패는 보류 탭 목록 위에도(이름을 붙여) — 탭을 옮겨도 남는다', async () => {
    reset(); click(vmBtn('alpha')); click(vmHoldBtn());
    const res = saveVisible();
    click(tabBtn('보류 '));                               // 저장 중 보류 탭으로
    res.r(R400); await settle();
    expect(textOf(screen())).toContain('alpha — 보류를 저장하지 못했습니다 — 보류는 2000건까지입니다.');
    click(tabBtn('지금 있는 것'));                        // alpha 는 펼친 그대로 — 창 아래에 같은 사유
    expect(forms(screen())[0]).toMatchObject({ key: KA, busy: false });
    expect(textOf(screen())).toContain('보류를 저장하지 못했습니다 — 보류는 2000건까지입니다.');
  });
});

describe('보류 탭 — 연장 창 · 여러 건 풀기도 같은 결과 표', () => {
  const openExt = () => { reset(); click(tabBtn('보류 ')); click(btn(screen(), '연장…')); expect(forms(screen())[0]?.key).toBe(KC); };
  it('연장 저장 중 탭을 옮기면(연장 창은 사라진다) 거절이 와도 남는다 — 돌아오면 목록 위에 그 VM 이름으로', async () => {
    openExt();
    const res = saveVisible('보류', null);
    click(tabBtn('지금 있는 것'));
    res.r(R400); await settle();
    click(tabBtn('보류 '));
    const tree = screen();
    expect(forms(tree)).toEqual([]);                      // 창은 언마운트로 사라졌다
    expect(textOf(tree)).toContain('gamma — 보류를 저장하지 못했습니다 — 보류는 2000건까지입니다.');
    click(btn(tree, '지우기'));
    expect(notesOf()?.[KC]).toBeUndefined();
  });
  it('보이는 연장 창의 거절(400)은 창 아래 한 번(목록 위에 겹치지 않음) · 창은 열어 둔다', async () => {
    openExt();
    const res = saveVisible('보류', null);
    res.r(R400); await settle();
    const tree = screen();
    expect(forms(tree)[0]).toMatchObject({ key: KC, busy: false });
    expect(count(textOf(tree), '보류는 2000건까지입니다.')).toBe(1);
    const ext = find(tree, (n) => n.props?.className === 'snp-hext');
    expect(textOf(ext)).toContain('보류를 저장하지 못했습니다 — 보류는 2000건까지입니다.');
  });
  it('연장의 409: 창(옛 판)을 닫고 목록 위에 서버 사유 — VM 줄을 펼치면 그 줄에도', async () => {
    openExt();
    const res = saveVisible('보류', null);
    res.r(R409); await settle();
    const tree = screen();
    expect(forms(tree)).toEqual([]);
    expect(textOf(tree)).toContain('gamma — 목록을 받은 뒤 다른 관리자가 이 보류를 바꿨습니다');
  });
  it('여러 건 풀기의 409 는 목록 위 맨 앞(키 ‘*’) — 다시 풀기를 고르면 지운다', async () => {
    reset(); click(tabBtn('보류 '));
    post.mockReset(); post.mockResolvedValue(R409);
    click(btn(screen(), '풀기'));                         // 줄의 풀기 → 확인 줄
    const ask = find(screen(), (n) => n.props?.role === 'alertdialog');
    click(btn(ask, '풀기')); await settle();
    expect(textOf(screen())).toContain('다른 관리자가 이 보류를 바꿨습니다');
    expect(T.holdNoteLines(notesOf() || H.slots.find((v) => v && typeof v === 'object' && v['*']))[0].key).toBe('*');
    click(btn(screen(), '풀기'));
    expect(textOf(screen())).not.toContain('다른 관리자가 이 보류를 바꿨습니다');
  });
});

describe('결과 표 판정 함수(snapText)', () => {
  it('holdNoteText — 409 는 서버 사유 그대로 · 그 밖은 무엇이 실패했는지 붙인다', () => {
    expect(T.holdNoteText('바뀜', 'hold-changed')).toBe('바뀜');
    expect(T.holdNoteText('signal timed out', '')).toBe('보류를 저장하지 못했습니다 — signal timed out');
    expect(T.holdNoteText('못 읽음', 'holdsUnreadable')).toBe('보류를 저장하지 못했습니다 — 못 읽음');
  });
  it('holdNotesSet — 넣기 · 지우기, 지울 것이 없으면 같은 객체(상태가 바뀌지 않게)', () => {
    const a = T.holdNotesSet({}, 'A', { text: 'x' });
    expect(a).toEqual({ A: { text: 'x' } });
    expect(T.holdNotesSet(a, 'A', null)).toEqual({});
    expect(T.holdNotesSet(a, 'B', null)).toBe(a);
    expect(T.holdNotesSet(null, 'B', null)).toEqual({});
  });
  it('holdNoteLines — 여러 건 풀기(‘*’)가 먼저 · VM 은 ‘이름 — 사유’', () => {
    expect(T.holdNoteLines({ A: { text: '거절', name: 'alpha' }, '*': { text: '바뀜' } })).toEqual([{ key: '*', text: '바뀜' }, { key: 'A', text: 'alpha — 거절' }]);
    expect(T.holdNoteLines(null)).toEqual([]);
  });
});

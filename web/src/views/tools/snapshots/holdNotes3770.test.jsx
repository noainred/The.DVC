// v3.77.0 보류 쓰기 결과 · 진행 — 구조 재설계(r3770 ④ → r3770b → 화면 2차 → r3770c → r3770d 로 부분 수정마다 새 결함이 났다).
//   ① 결과(실패 사유)는 VM 키마다 하나(풀기는 ‘*’), 스냅샷 화면(부모)이 갖는다(snapText.holdNotesSet) — 창 · 보류 탭 지역 상태는 안 보이거나 언마운트로 버려졌다.
//   ② 보류를 바꾸는 요청은 화면에 하나씩(runHold) — 진행 중이면 보류 단추를 모두 잠근다(탭을 옮겨도).
// 실제 SnapshotTool · HoldList 를 훅 흉내로 돌린다(r3770c 반증의 틀 — 그리는 도구 없이 함수로 부르고 훅은 칸 배열).
//   흉내 규칙: 클릭은 누른 뒤 곧바로 다시 그린다 · 응답 뒤 그리기는 다음 클릭 · 화면 읽기 때 · 잠긴(disabled) 단추는 누를 수 없다(실제 브라우저처럼 — 반증 r3770d T2).
//   효과(useEffect)는 보류 목록을 받는 것만 deps 가 바뀔 때 돌린다 — 409 뒤 ‘다시 받기’ 를 세려고(반증 r3770d T1: 이 줄을 지워도 시험이 다 통과했다).
//   HoldList 가 그려지지 않은 판에서는 그 칸을 버린다(React 의 언마운트 — 탭을 옮기면 연장 창이 사라진다).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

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
// r3770j: 화면은 상태를 버리지 않는 sendJsonStatus({ status, data })로 쓴다. 시험은 예전처럼 put · post 에 본문(성공 { ok:true } · 409 hold-changed · 그 밖 400 모양)이나
//   HttpError 모양(status · body — 그 상태 그대로)을 주고, 상태 없이 던진 오류는 답을 받지 못한 것(연결 · 시한)이다.
const wire = (fn) => (path, body) => Promise.resolve().then(() => fn(path, body)).then(
  (b) => (b && typeof b === 'object' && Number.isInteger(b.status) && 'data' in b ? b : { status: b?.ok === true ? 200 : b?.code === 'hold-changed' ? 409 : 400, data: b }),
  (e) => { if (e?.status) return { status: e.status, data: e.body ?? null }; throw e; });
vi.mock('../../../api.js', async (orig) => ({ ...(await orig()), fetchJson: (url) => { H.fetched.push(url); const b = url === '/tools/snapshots/holds' ? H.holdsBody : url === '/tools/snapshots' ? H.dataBody : null; return typeof b === 'function' ? b(url) : b ? Promise.resolve(b) : new Promise(() => {}); },
  sendJsonStatus: (path, method, body) => wire(method === 'PUT' ? put : post)(path, body),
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
    r2.r({ ok: true, hold: null }); await settle(); expect(forms(screen())).toEqual([]);                                // 성공 — 창 닫힘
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
    expect(chip.props.title).toBe('보류를 저장했는지 확인하지 못했습니다 — 응답을 받지 못했습니다(Failed to fetch) · 다시 받은 목록에서 지금 상태를 확인해 주세요');
    expect(chip.props['aria-label']).toBe('보류 저장 확인 필요(누르면 줄을 펼쳐 사유를 봅니다)');
    expect(chip.props.className).toBe('snp-tg a snp-hfail');   // r3770j: 결과를 모르면 빨강(실패)이 아니라 노랑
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
    res.r({ ok: true, hold: null }); await settle();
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
    done.r({ ok: true, hold: null }); await settle();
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
    expect(textOf(offBand(screen()))).toContain('보류를 풀었는지 확인하지 못했습니다 — 응답을 받지 못했습니다(Failed to fetch)');
    click(tabBtn('보류 '));
    expect(textOf(screen())).toContain('보류를 풀었는지 확인하지 못했습니다 — 응답을 받지 못했습니다(Failed to fetch)');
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
    res.r({ ok: true, hold: null }); await settle();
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
    res.r({ ok: true, hold: null }); await settle();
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
    res.r({ ok: true, hold: null }); await settle();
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
    res.r({ ok: true, hold: null }); await settle();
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
    res.r({ ok: true, hold: null }); await settle();
  });
  it('G6: 저장 중인 판의 저장을 다시 불러도(단추 밖 입구) 요청은 하나 · 창은 저장 중 그대로', async () => {
    reset(); click(vmBtn('alpha')); click(vmHoldBtn());
    const res = await saveVisible();
    const again = find(screen(), (n) => n.type === 'button' && textOf(n) === '저장 중…');
    expect(again.props.disabled).toBe(true);
    again.props.onClick(); await settle();
    expect(put).toHaveBeenCalledTimes(1);
    expect(forms(screen())[0]).toMatchObject({ key: KA, busy: true });
    res.r({ ok: true, hold: null }); await settle();
  });
  it('M11: 스냅샷 목록 응답이 뒤바뀌어 와도 늦게 온 이전 응답은 버린다(seq)', async () => {
    reset(); const dq = deferred(); H.dataBody = dq;
    click(vmBtn('alpha')); click(vmHoldBtn());
    let res = await saveVisible(); res.r({ ok: true, hold: null }); await settle(); screen();
    click(vmBtn('beta')); click(vmHoldBtn());
    res = await saveVisible(); res.r({ ok: true, hold: null }); await settle(); screen();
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
    res.r({ ok: true, hold: null }); await settle(); screen(); await settle();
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
    r1.r({ ok: true, hold: null }); await settle(); screen(); await settle();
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
    let res = await saveVisible(); res.r({ ok: true, hold: null }); await settle();
    click(vmBtn('alpha'));                                     // 이 그리기에서 받기 ①(beta 저장 뒤 · alpha 저장 전)이 나간다 — 아직 안 옴
    expect(dq.q).toHaveLength(1);
    click(vmHoldBtn());
    res = await saveVisible(); res.r({ ok: true, hold: null }); await settle();   // alpha 표시 · tick — 새 받기는 다음 그리기에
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
    let res = await saveVisible(); res.r({ ok: true, hold: null }); await settle();
    click(vmBtn('beta'));                                      // 받기 ①(alpha 표시 뒤)이 나간다
    click(vmHoldBtn());
    res = await saveVisible(); res.r({ ok: true, hold: null }); await settle();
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
    res.r({ ok: true, hold: null }); await settle(); screen(); await settle();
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
    res.r({ ok: true, hold: null }); await settle(); screen(); await settle();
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
    expect(textOf(screen())).toContain('보류를 저장했는지 확인하지 못했습니다 — 응답을 받지 못했습니다(Failed to fetch)');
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
    expect(H.fetched.length).toBeGreaterThan(n0);                       // r3770k K3: 403 은 줄의 쓰기 표지가 옛것일 수 있어 다시 받기만(잠그지 않는다)
    expect(vmHoldBtn().props.disabled).toBeFalsy();
    expect(textOf(screen())).toContain('보류를 저장하지 못했습니다 — 권한이 없습니다');
  });
  it('I2 보류 탭: 연장의 답을 못 받으면 연장 창(옛 판)을 닫고 · 그 줄을 다시 받을 때까지 잠근다 — 온 뒤 새 판으로', async () => {
    openExtC(); const NEW_AT = NOW - 12000;
    const r1 = await saveVisible('보류', null);
    const hq = deferred(); H.holdsBody = hq;
    r1.j(new Error('signal timed out')); await settle(); screen(); await settle();
    expect(find(screen(), (n) => n.type === HoldForm)).toBeNull();
    expect(btn(screen(), '연장…').props.disabled).toBe(true);
    expect(textOf(screen())).toContain('gamma · VC-A — 보류를 저장했는지 확인하지 못했습니다 — 응답을 받지 못했습니다(signal timed out)');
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
    let res = await saveVisible(); res.r({ ok: true, hold: null }); await settle();
    click(tabBtn('보류 '));                                     // 받기 ①(alpha 표시 뒤 · gamma 연장 전)이 나간다
    expect(hq.q).toHaveLength(1);
    click(btn(screen(), '연장…'));
    res = await saveVisible('보류', null); res.r({ ok: true, hold: null }); await settle();   // gamma 표시 — 새 받기는 다음 그리기에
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
    let res = await saveVisible('보류', null); res.r({ ok: true, hold: null }); await settle();
    screen();                                                    // 받기 ①(gamma 표시 뒤)
    click(tabBtn('지금 있는 것')); click(vmBtn('alpha')); click(vmHoldBtn());
    res = await saveVisible(); res.r({ ok: true, hold: null }); await settle();
    click(tabBtn('보류 '));                                      // 받기 ② — ① 은 이제 live 아님
    expect(hq.q).toHaveLength(2);
    hq.q[0].r({ ...HOLDS_BODY, holds: HOLDS_BODY.holds.map((h) => ({ ...h, at: NOW - 14000 })) }); await settle();
    expect(btn(screen(), '연장…').props.disabled).toBe(true);
    hq.q[1].r({ ...HOLDS_BODY, holds: HOLDS_BODY.holds.map((h) => ({ ...h, at: NOW - 14000 })) }); await settle();
    expect(btn(screen(), '연장…').props.disabled).toBeFalsy();
  });
});

describe('재반증 r3770j — 판정은 상태 하나(holdOutcome): 받지 않은 거절은 창 · 입력을 남기고, 목록이 옛것이면 다시 받는다', () => {
  const HTTP = (status, body, m = `/tools/snapshots/holds -> ${status}`) => Object.assign(new Error(m), { status, body });
  const isPick = (n) => n.type === 'button' && /^gamma 고르기$/.test(String(n.props['aria-label'] || ''));
  const daysSel = (tree) => find(find(tree, (n) => n.type === HoldForm), (n) => n.props?.sort === false && typeof n.props.onChange === 'function');
  // J1: r3770i 는 본문 모양(ok:false + 사유 글자)으로 ‘안 바뀜’ 을 골라, 아래 거절을 ‘결과 모름’ 으로 읽고 창을 닫아 적던 사유를 버렸다
  const J1 = [
    [HTTP(429, { error: '요청이 너무 많습니다. 잠시 후 다시 시도하세요.', retryAfterSec: 3 }), '요청이 너무 많습니다. 잠시 후 다시 시도하세요.'],
    [HTTP(413, { ok: false, error: 'payload too large' }), '요청 본문이 너무 큽니다(HTTP 413 · payload too large)'],
    [HTTP(403, { error: 'otp_enrollment_required', reason: 'OTP 등록을 마쳐야 포탈을 사용할 수 있습니다.' }), 'OTP 등록을 마쳐야 포탈을 사용할 수 있습니다.'],
    [HTTP(400, { ok: false, error: 'bad request' }), '요청이 거절되었습니다(HTTP 400 · bad request)'],
    [HTTP(400, null), '요청이 거절되었습니다(HTTP 400)'],                                                   // 앞단 HTML 400
  ];
  it('J1 VM 줄: 429 · 413 · OTP 403 · 본문 오류 400 은 서버가 받지 않았다 — 창 · 적던 사유를 남기고 다시 받지 않는다 · ‘실패’(빨강)', async () => {
    for (const [e, m] of J1) {
      reset(); click(vmBtn('alpha')); click(vmHoldBtn());
      const res = await saveVisible('보류', '적던 사유');
      const n0 = H.fetched.length;
      res.j(e); await settle(); screen(); await settle();
      expect(forms(screen())[0], m).toMatchObject({ key: KA, busy: false, reason: '적던 사유' });
      expect(H.fetched.length > n0, m).toBe(e.status === 403);          // r3770k K3: 403 만 다시 받는다(잠그지 않고) — 429 에는 요청을 더 보내지 않는다
      expect(vmHoldBtn().props.disabled, m).toBeFalsy();
      expect(textOf(screen())).toContain(`보류를 저장하지 못했습니다 — ${m}`);
      click(vmBtn('alpha'));
      expect(find(screen(), isChip)?.props.className, m).toBe('snp-tg r snp-hfail');
    }
  });
  it('J1 보류 탭 연장: 429 도 연장 창 · 적던 사유를 남긴다 · 그 줄을 잠그지 않는다', async () => {
    reset(); click(tabBtn('보류 ')); click(btn(screen(), '연장…'));
    const res = await saveVisible('보류', '연장 사유');
    const n0 = H.fetched.length;
    res.j(J1[0][0]); await settle(); screen(); await settle();
    expect(find(screen(), (n) => n.type === HoldForm)?.props.form).toMatchObject({ key: KC, busy: false, reason: '연장 사유' });
    expect(H.fetched.length).toBe(n0);
    expect(btn(screen(), '풀기').props.disabled).toBeFalsy();
  });
  it('J2 VM 줄 창에서 0일(풀기)을 고른 결과는 ‘풀기’ 로 말한다 — 결과 모름은 ‘보류 풀기 확인 필요’(노랑) · 거절은 ‘보류를 풀지 못했습니다’', async () => {
    for (const [fail, chip, cls, text] of [[new Error('Failed to fetch'), '보류 풀기 확인 필요', 'a', '보류를 풀었는지 확인하지 못했습니다 — 응답을 받지 못했습니다(Failed to fetch)'],
      [HTTP(400, R400), '보류 풀기 실패', 'r', `보류를 풀지 못했습니다 — ${R400.reason}`]]) {
      reset(); click(vmBtn('gamma')); click(vmHoldBtn());
      daysSel(screen()).props.onChange({ target: { value: '0' } }); screen();
      const res = await saveVisible('풀기', null);
      expect(put.mock.calls[0][1].days).toBe(0);
      res.j(fail); await settle(); screen(); await settle();
      expect(textOf(screen())).toContain(text);
      click(vmBtn('gamma'));                                 // 접기 — 이름 칸의 결과 단추
      const c = find(screen(), (n) => n.type === 'button' && String(n.props.className || '').includes('snp-hfail'));
      expect([textOf(c), c.props.className]).toEqual([chip, `snp-tg ${cls} snp-hfail`]);
    }
  });
  it('J2 보류 탭 연장 창에서 0일(보류 풀기)을 고른 결과도 ‘풀기’ 로 — ‘지금 있는 것’ 의 그 VM 줄 표시가 ‘보류 풀기 확인 필요’', async () => {
    reset(); click(tabBtn('보류 ')); click(btn(screen(), '연장…'));
    daysSel(screen()).props.onChange({ target: { value: '0' } }); screen();
    const res = await saveVisible('풀기', null);
    expect(put.mock.calls[0][1].days).toBe(0);
    res.j(new Error('Failed to fetch')); await settle(); screen(); await settle();
    expect(textOf(screen())).toContain('gamma · VC-A — 보류를 풀었는지 확인하지 못했습니다');
    click(tabBtn('지금 있는 것'));
    const c = find(screen(), (n) => n.type === 'button' && String(n.props.className || '').includes('snp-hfail'));
    expect([textOf(c), c.props.className]).toEqual(['보류 풀기 확인 필요', 'snp-tg a snp-hfail']);
  });
  it('J3 고른 것 풀기 404(목록에 없는 보류): 아무것도 풀지 않았지만 목록이 옛것 — 다시 받고 고른 것을 비운다 · ‘확인 필요’ 가 아니다', async () => {
    reset(); click(tabBtn('보류 '));
    click(find(screen(), isPick));
    click(btn(screen(), '고른 것 풀기'));
    const res = await releaseVisible();
    const n0 = holdsFetches();
    const m = '찾을 수 없는 보류가 1건 있어 아무것도 풀지 않았습니다 — 이미 풀렸거나 기한이 지났을 수 있습니다(목록을 다시 받아 주세요).';
    res.j(HTTP(404, { ok: false, reason: m, missing: 1 })); await settle(); screen(); await settle();
    expect(holdsFetches()).toBeGreaterThan(n0);
    expect(!!find(screen(), isPick)?.props['aria-pressed']).toBe(false);
    expect(textOf(screen())).toContain(`보류를 풀지 못했습니다 — ${m}`);
    expect(textOf(screen())).not.toContain('확인하지 못했습니다');                       // 결과 모름이 아니다(서버가 아무것도 풀지 않았다고 답했다)
  });
  it('J4(화면): 앞단이 JSON 이 아닌 200 을 주면 성공이 아니다 — 결과를 모른다(창을 닫고 다시 받는다 · ‘확인 필요’)', async () => {
    reset(); click(vmBtn('alpha')); click(vmHoldBtn());
    const res = await saveVisible();
    const n0 = H.fetched.length;
    res.r({ status: 200, data: null }); await settle(); screen(); await settle();
    expect(forms(screen())).toEqual([]);
    expect(H.fetched.length).toBeGreaterThan(n0);
    expect(textOf(screen())).toContain('보류를 저장했는지 확인하지 못했습니다 — 응답 본문을 읽지 못했습니다(HTTP 200)');
    expect(textOf(screen())).not.toContain('30일 보류했습니다');
  });
});

describe('재반증 r3770k — 풀기 진행 글 · 다른 응답을 성공으로 읽지 않기 · 거절 뒤 표지 다시 받기', () => {
  const HTTP = (status, body, m = `/tools/snapshots/holds -> ${status}`) => Object.assign(new Error(m), { status, body });
  const daysSel = (tree) => find(find(tree, (n) => n.type === HoldForm), (n) => n.props?.sort === false && typeof n.props.onChange === 'function');
  it('K2 VM 줄 창에서 0일(풀기)을 보내는 동안 — 창 단추 ‘푸는 중…’ · 다른 줄은 ‘보류를 푸는 중입니다(gamma · VC-A)’', async () => {
    reset(); click(vmBtn('gamma')); click(vmHoldBtn());
    daysSel(screen()).props.onChange({ target: { value: '0' } }); screen();
    const res = await saveVisible('풀기', null);
    expect(btn(screen(), '푸는 중…')).toBeTruthy(); expect(btn(screen(), '저장 중…')).toBeNull();
    const t = click(vmBtn('alpha'));                     // 다른 줄을 펼치면 그 줄의 잠긴 이유 글
    expect(textOf(t)).toContain('보류를 푸는 중입니다(gamma · VC-A) — 끝나면 풀립니다');
    expect(textOf(t)).not.toContain('보류를 저장하는 중입니다');
    res.r({ ok: true, hold: null }); await settle();
  });
  it('K1 성공 모양이 아닌 2xx(다른 라우트의 { ok:true }) · 넘겨진 응답은 결과를 모른다 — 창을 닫고 다시 받는다 · ‘보류했습니다’ 가 아니다', async () => {
    for (const [r, m] of [[{ status: 200, data: { ok: true, holds: [] } }, '예상하지 못한 응답입니다(HTTP 200)'], [{ status: 200, data: { ok: true, hold: null }, redirected: true }, '요청이 다른 주소로 넘겨졌습니다(HTTP 200)']]) {
      reset(); click(vmBtn('alpha')); click(vmHoldBtn());
      const res = await saveVisible();
      const n0 = H.fetched.length;
      res.r(r); await settle(); screen(); await settle();
      expect(forms(screen()), m).toEqual([]);
      expect(H.fetched.length).toBeGreaterThan(n0);
      expect(textOf(screen())).toContain(`보류를 저장했는지 확인하지 못했습니다 — ${m}`);
      expect(textOf(screen())).not.toContain('보류했습니다 —');
    }
  });
  it('K3 연장의 503 holdsUnreadable — 창 · 입력을 남기고(받지 않은 거절) 보류 목록은 다시 받는다(못 읽음 표지가 오게) · 그 줄을 잠그지 않는다', async () => {
    reset(); click(tabBtn('보류 ')); click(btn(screen(), '연장…'));
    const res = await saveVisible('보류', '연장 사유');
    const n0 = holdsFetches();
    res.j(HTTP(503, { ok: false, code: 'holdsUnreadable', reason: '보류 목록 파일을 읽지 못해 저장하지 않습니다 — 파일을 확인한 뒤 다시 시도하세요.' })); await settle(); screen(); await settle();
    expect(find(screen(), (n) => n.type === HoldForm)?.props.form).toMatchObject({ key: KC, busy: false, reason: '연장 사유' });
    expect(holdsFetches()).toBeGreaterThan(n0);
    expect(btn(screen(), '풀기').props.disabled).toBeFalsy();
    expect(textOf(screen())).toContain('보류를 저장하지 못했습니다 — 보류 목록 파일을 읽지 못해');   // 연장 창이 열려 있으면 그 창 아래에(목록 위 줄에서는 뺀다)
  });
  it('holdBusyText · holdRefreshAfter · holdOutcome(넘겨짐) · holdWrite(모양)', async () => {
    expect(T.holdBusyText({ key: 'A', name: 'g', where: 'VC', release: true })).toBe('보류를 푸는 중입니다(g · VC)');
    expect(T.holdBusyText({ key: 'A', release: true }, 'A')).toBe('이 VM 의 보류를 푸는 중입니다');
    const E = (o, status) => Object.assign(new Error('m'), { holdOutcome: o, status });
    expect([E('refused', 403), E('refused', 503), E('refused', 429), E('refused', 400), E('refused', 413), E('unknown', 503), E('changed', 409), null].map(T.holdRefreshAfter))
      .toEqual([true, true, false, false, false, false, false, false]);
    expect(T.holdOutcome(200, { ok: true }, true)).toBe('unknown'); expect(T.holdOutcome(404, null, true)).toBe('unknown'); expect(T.holdOutcome(200, { ok: true }, false)).toBe('ok');
    const e = await T.holdWrite(() => ({ status: 200, data: { ok: true } }), (d) => Object.hasOwn(d, 'hold')).catch((x) => x);
    expect([e.holdOutcome, e.message]).toEqual(['unknown', '예상하지 못한 응답입니다(HTTP 200)']);
    expect(await T.holdWrite(() => ({ status: 200, data: { ok: true, hold: null } }), (d) => Object.hasOwn(d, 'hold'))).toEqual({ ok: true, hold: null });
  });
});

describe('재반증 r3770l — 다시 받은 표지(못 읽음 · 쓰기 범위 밖)는 줄 단추와 함께 열린 창도 잠근다(닫지 않는다 — 적던 사유) · 0일 제목', () => {
  const HTTP = (status, body, m = `/tools/snapshots/holds -> ${status}`) => Object.assign(new Error(m), { status, body });
  const daysSel = (tree) => find(find(tree, (n) => n.type === HoldForm), (n) => n.props?.sort === false && typeof n.props.onChange === 'function');
  const formOf = () => find(screen(), (n) => n.type === HoldForm);
  const WHY503 = '보류 목록 파일을 읽지 못해 저장하지 않습니다 — 파일을 확인한 뒤 다시 시도하세요.';
  const UNREAD = '보류 목록 파일을 읽지 못해 지금은 보류를 바꿀 수 없습니다 — 서버가 다시 읽으면 저절로 풀립니다';
  const SCOPE = '쓰기 범위 밖이라 이 VM 의 보류를 바꿀 수 없습니다';
  // 못 읽음이면 화면이 HOLD_RECHECK_MS 뒤 보류 목록을 다시 확인한다(r3770m M1) — 시험이 끝난 뒤 남은 시계가 돌지 않게 가짜 시계(실제 시간만큼은 흐른다)
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true }); });
  afterEach(() => { vi.useRealTimers(); });
  it('L1 연장 창 503 → 다시 받은 목록이 못 읽음이면 창은 열린 채(적던 사유) ‘보류’ 를 잠그고 이유를 보인다 — 같은 거절 · 다시 받기를 되풀이하지 않는다', async () => {
    reset(); click(tabBtn('보류 ')); click(btn(screen(), '연장…'));
    H.holdsBody = { ...HOLDS_BODY, unreadable: true };
    const res = await saveVisible('보류', '연장 사유');
    const n0 = holdsFetches();
    res.j(HTTP(503, { ok: false, code: 'holdsUnreadable', reason: WHY503 })); await settle(); screen(); await settle();
    expect(holdsFetches()).toBe(n0 + 1);
    const f = formOf();
    expect(f?.props.form).toMatchObject({ key: KC, busy: false, reason: '연장 사유' });   // 닫지 않는다
    expect(f.props.blocked).toBe(UNREAD);
    const save = btn(f, '보류');
    expect(save.props.disabled).toBe(true);
    expect(save.props.title).toBe(UNREAD);
    expect(textOf(f)).toContain(`${UNREAD} — 적던 내용은 그대로 둡니다.`);
    put.mockReset(); save.props.onClick(); await settle();   // 단추 밖 입구(Enter 등)로 불러도 보내지 않는다
    expect(put).not.toHaveBeenCalled();
    expect(btn(f, '닫기').props.disabled).toBeFalsy();                    // 닫기는 열려 있다
  });
  it('L1b 연장 창 403 → 다시 받은 줄이 쓰기 범위 밖이면 창의 ‘보류’ 도 잠근다(이유 글)', async () => {
    reset(); click(tabBtn('보류 ')); click(btn(screen(), '연장…'));
    H.holdsBody = { ...HOLDS_BODY, holds: HOLDS_BODY.holds.map((h) => ({ ...h, writable: false })) };
    const res = await saveVisible('보류', '연장 사유');
    res.j(HTTP(403, { ok: false, reason: '이 vCenter 는 쓰기 범위 밖입니다.' })); await settle(); screen(); await settle();
    const f = formOf();
    expect(f?.props.form).toMatchObject({ key: KC, busy: false, reason: '연장 사유' });
    expect(btn(f, '보류').props.disabled).toBe(true);
    expect(textOf(f)).toContain(SCOPE);
  });
  it('L1c VM 줄 창 503 → 보류 목록이 못 읽음이면 VM 줄의 ‘보류…’ 단추와 열린 창을 함께 잠그고 이유를 보인다(전에는 보류 탭만 읽었다)', async () => {
    reset(); click(vmBtn('alpha')); click(vmHoldBtn());
    H.holdsBody = { ...HOLDS_BODY, unreadable: true };
    const res = await saveVisible('보류', '적던 사유');
    res.j(HTTP(503, { ok: false, code: 'holdsUnreadable', reason: WHY503 })); await settle(); screen(); await settle();
    const f = formOf();
    expect(f?.props.form).toMatchObject({ key: KA, busy: false, reason: '적던 사유' });
    expect(btn(f, '보류').props.disabled).toBe(true);
    expect(textOf(f)).toContain(UNREAD);
    expect(vmHoldBtn().props.disabled).toBe(true);
    expect(vmHoldBtn().props.title).toBe(UNREAD);
    expect(textOf(screen())).toContain(UNREAD);   // 줄의 보이는 글(창을 닫아도 남는다)
    click(btn(f, '닫기'));
    expect(forms(screen())).toEqual([]);
    expect(find(screen(), (n) => n.type === 'span' && textOf(n) === UNREAD)).toBeTruthy();
  });
  it('L1c 들어올 때 받은 보류 목록이 못 읽음이면 VM 줄 ‘보류…’ 는 잠겨 있고 이유를 보인다(창을 열 수 없다)', async () => {
    reset(); H.holdsBody = { ...HOLDS_BODY, unreadable: true };
    H.slots = []; H.effects = []; screen(); await settle();   // 새로 마운트 — 들어올 때 받은 보류 목록이 못 읽음
    click(vmBtn('alpha'));
    expect(vmHoldBtn().props.disabled).toBe(true);
    expect(textOf(screen())).toContain(UNREAD);
  });
  it('L1c VM 줄 창 403 → 다시 받은 스냅샷 목록이 쓰기 범위 밖(writable:false)이면 줄은 사유 글 · 열린 창은 잠긴 채 남는다', async () => {
    reset(); click(vmBtn('alpha')); click(vmHoldBtn());
    H.dataBody = snapshotToolView(INV, { writable: new Set(), hygiene: { snapAgeDays: 7, snapCount: 3, snapSizeGB: 100, exceptions: [] }, now: NOW });
    const res = await saveVisible('보류', '적던 사유');
    res.j(HTTP(403, { ok: false, reason: '이 vCenter 는 쓰기 범위 밖입니다.' })); await settle(); screen(); await settle();
    expect(textOf(screen())).toContain('보류 — 쓰기 범위 밖이라 바꿀 수 없습니다');   // 줄(결정 3)
    expect(vmHoldBtn()).toBeNull();
    const f = formOf();
    expect(f?.props.form).toMatchObject({ key: KA, busy: false, reason: '적던 사유' });
    expect(btn(f, '보류').props.disabled).toBe(true);
    expect(textOf(f)).toContain(SCOPE);
  });
  it('L1c VM 줄 창 403 → 다시 받은 목록에서 그 VM 이 예외 목록에 들었으면(보류 단추 없음) 열린 창도 잠근다', async () => {
    reset(); click(vmBtn('alpha')); click(vmHoldBtn());
    H.dataBody = snapshotToolView(INV, { hygiene: { snapAgeDays: 7, snapCount: 3, snapSizeGB: 100, exceptions: ['alpha'] }, now: NOW });
    const res = await saveVisible('보류', '적던 사유');
    res.j(HTTP(403, { ok: false, reason: '권한이 없습니다' })); await settle(); screen(); await settle();
    expect(vmHoldBtn()).toBeNull();
    const f = formOf();
    expect(f?.props.form).toMatchObject({ key: KA, busy: false, reason: '적던 사유' });
    expect(btn(f, '보류').props.disabled).toBe(true);
    expect(textOf(f)).toContain('지금 받은 목록으로는 이 VM 의 보류를 바꿀 수 없습니다');
  });
  it('L3 연장 창에서 0일(보류 풀기)을 고르면 제목도 ‘보류 풀기’', async () => {
    reset(); click(tabBtn('보류 ')); click(btn(screen(), '연장…'));
    const box = () => find(screen(), (n) => n.props?.className === 'snp-hext');
    expect(textOf(box())).toContain('gamma 연장 — 오늘부터 고른 기간');
    daysSel(screen()).props.onChange({ target: { value: '0' } });
    expect(textOf(box())).toContain('gamma 보류 풀기 — 다음 판정부터 사내 기준으로 다시 봅니다');
    expect(textOf(box())).not.toContain('연장 —');
  });
  it('holdBlockText — 못 읽음 > 쓰기 범위 밖 > 바꿀 수 없는 줄 · 아무것도 아니면 빈 글', () => {
    expect(T.holdBlockText()).toBe('');
    expect(T.holdBlockText({ unreadable: true, outOfScope: true, off: true })).toBe(UNREAD);
    expect(T.holdBlockText({ outOfScope: true, off: true })).toBe(SCOPE);
    expect(T.holdBlockText({ off: true })).toBe('지금 받은 목록으로는 이 VM 의 보류를 바꿀 수 없습니다');
  });
});

describe('재반증 r3770m — 못 읽음은 보류 목록만 다시 확인해 저절로 풀린다 · 보류 탭은 줄 · 창 · 확인 줄이 판정 하나(holdRowBlock)', () => {
  const HTTP = (status, body, m = `/tools/snapshots/holds -> ${status}`) => Object.assign(new Error(m), { status, body });
  const formOf = () => find(screen(), (n) => n.type === HoldForm);
  const askOf = () => find(screen(), (n) => n.props?.role === 'alertdialog');
  const UNREAD = '보류 목록 파일을 읽지 못해 지금은 보류를 바꿀 수 없습니다 — 서버가 다시 읽으면 저절로 풀립니다';
  const SCOPE = '쓰기 범위 밖이라 이 VM 의 보류를 바꿀 수 없습니다';
  const snapFetches = () => H.fetched.filter((u) => u === '/tools/snapshots').length;
  const mount = async (holdsBody, dataBody = null) => { reset(); H.holdsBody = holdsBody; H.dataBody = dataBody; H.slots = []; H.effects = []; screen(); await settle(); screen(); };
  const TWO = { ...HOLDS_BODY, holds: holdRows(INV, [...HOLDS, { vcenterId: 'va', vmId: 'va:b', vmName: 'beta', until: NOW + 20 * DAY, reason: '검증', by: 'kim.ops', at: NOW - 2 * DAY }], { now: NOW, registered: new Set(['va']), admin: true }), total: 2 };
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true }); });
  afterEach(() => { vi.useRealTimers(); });
  it('M1 못 읽는 동안 보류 목록만 HOLD_RECHECK_MS 마다 다시 확인 — 읽히면 잠금이 저절로 풀리고 더 받지 않는다 · 못 읽는 동안 스냅샷 목록은 다시 받지 않는다', async () => {
    await mount({ ...HOLDS_BODY, unreadable: true }, DATA);
    click(vmBtn('alpha'));
    expect(vmHoldBtn().props.disabled).toBe(true);
    const n0 = holdsFetches(); const s0 = snapFetches();
    await vi.advanceTimersByTimeAsync(T.HOLD_RECHECK_MS - 200); screen(); await settle();
    expect(holdsFetches()).toBe(n0);                                     // 간격 전에는 받지 않는다
    await vi.advanceTimersByTimeAsync(200); screen(); await settle(); screen();
    expect(holdsFetches()).toBe(n0 + 1);                                 // 아직 못 읽음 — 한 번 더 확인
    expect(snapFetches()).toBe(s0);                                      // 못 읽는 동안 무거운 스냅샷 목록은 다시 받지 않는다
    expect(vmHoldBtn().props.disabled).toBe(true);
    H.holdsBody = HOLDS_BODY;                                            // 서버가 다시 읽었다
    await vi.advanceTimersByTimeAsync(T.HOLD_RECHECK_MS); screen(); await settle(); screen(); await settle(); screen();
    expect([holdsFetches() - n0, snapFetches() - s0]).toEqual([3, 1]);   // 읽힘 확인 1 + 풀릴 때 한 번 새로 받기(r3770n N1 — 보류 · 스냅샷 목록)
    expect(vmHoldBtn().props.disabled).toBeFalsy();                      // 누르지 않아도 풀린다
    expect(textOf(screen())).not.toContain(UNREAD);
    await vi.advanceTimersByTimeAsync(T.HOLD_RECHECK_MS * 3); screen(); await settle();
    expect([holdsFetches() - n0, snapFetches() - s0]).toEqual([3, 1]);   // 읽히면 멈춘다
  });
  it('M1 다시 확인이 실패하면(목록을 못 받음) 멈춘다 — 잠금도 풀린다(모름 — 서버가 503 으로 막는다)', async () => {
    await mount({ ...HOLDS_BODY, unreadable: true });
    const n0 = holdsFetches();
    H.holdsBody = () => Promise.reject(new Error('Failed to fetch'));
    await vi.advanceTimersByTimeAsync(T.HOLD_RECHECK_MS); screen(); await settle(); screen();
    expect(holdsFetches()).toBe(n0 + 1);
    await vi.advanceTimersByTimeAsync(T.HOLD_RECHECK_MS * 3); screen(); await settle();
    expect(holdsFetches()).toBe(n0 + 1);
    click(vmBtn('alpha'));
    expect(vmHoldBtn().props.disabled).toBeFalsy();
  });
  it('M1 글은 사실대로 — 보류 탭 표지 · VM 줄 글이 ‘저절로 풀립니다’', async () => {
    await mount({ ...HOLDS_BODY, unreadable: true });
    click(vmBtn('alpha'));
    expect(textOf(screen())).toContain(UNREAD);
    click(tabBtn('보류 '));
    expect(textOf(screen())).toContain('그동안 풀기 · 연장은 잠급니다 — 서버가 다시 읽으면 저절로 풀립니다.');
    expect(textOf(screen())).not.toContain('다시 읽음)');
  });
  it('M2 보류 탭 연장 창 — 다시 받은 줄이 연장하지 않는 상태(스냅샷 없음 · VM 없음)면 줄의 ‘연장…’ 과 함께 창도 잠근다(풀기는 남는다)', async () => {
    for (const [state, txt] of [['none', '스냅샷 없음'], ['gone', 'VM 없음']]) {
      reset(); click(tabBtn('보류 ')); click(btn(screen(), '연장…'));
      H.holdsBody = { ...HOLDS_BODY, holds: HOLDS_BODY.holds.map((h) => ({ ...h, state })) };
      const res = await saveVisible('보류', '연장 사유');
      res.j(HTTP(403, { ok: false, reason: '권한이 없습니다' })); await settle(); screen(); await settle();
      const t = screen();
      expect(btn(t, '연장…'), state).toBeNull();
      expect(findAll(t, (n) => n.type === 'button' && textOf(n) === '풀기').length).toBeGreaterThan(0);
      const f = formOf();
      expect(f.props.form).toMatchObject({ key: KC, busy: false, reason: '연장 사유' });
      expect(btn(f, '보류').props.disabled).toBe(true);
      expect(textOf(f)).toContain(`지금 받은 목록에서 이 보류는 ‘${txt}’ 이라 연장하지 않습니다(풀기는 됩니다)`);
    }
  });
  it('M3 풀기 확인 줄 — 열어 둔 사이 ‘다시 받기’ 로 받은 목록이 못 읽음 · 쓰기 범위 밖이면 ‘풀기’ 를 잠그고 이유를 보인다(보내지 않는다)', async () => {
    for (const [body, why] of [[{ ...HOLDS_BODY, unreadable: true }, UNREAD], [{ ...HOLDS_BODY, holds: HOLDS_BODY.holds.map((h) => ({ ...h, writable: false })) }, SCOPE]]) {
      await mount(HOLDS_BODY, DATA);
      click(tabBtn('보류 ')); click(btn(screen(), '풀기'));
      expect(btn(askOf(), '풀기').props.disabled, why).toBeFalsy();
      H.holdsBody = body;
      click(btn(screen(), '다시 받기')); await settle(); screen();
      const b = btn(askOf(), '풀기');
      expect(b.props.disabled, why).toBe(true);
      expect(b.props.title).toBe(why);
      expect(textOf(askOf())).toContain(why);
      post.mockReset(); b.props.onClick(); await settle();
      expect(post).not.toHaveBeenCalled();
      H.holdsBody = HOLDS_BODY;                                          // 다시 읽히면 풀린다
      click(btn(screen(), '다시 받기')); await settle(); screen();
      expect(btn(askOf(), '풀기').props.disabled).toBeFalsy();
    }
  });
  it('M3 고른 것 풀기 확인 줄 — 고른 것 중 하나가 쓰기 범위 밖이 되면 그 VM 이름과 이유', async () => {
    await mount(TWO, DATA);
    click(tabBtn('보류 '));
    click(find(screen(), (n) => n.type === 'button' && n.props['aria-label'] === '보이는 보류 모두 고르기'));
    click(btn(screen(), '고른 것 풀기'));
    H.holdsBody = { ...TWO, holds: TWO.holds.map((h) => (h.vmName === 'beta' ? { ...h, writable: false } : h)) };
    click(btn(screen(), '다시 받기')); await settle(); screen();
    expect(btn(askOf(), '풀기').props.disabled).toBe(true);
    expect(textOf(askOf())).toContain(`고른 보류 중 ‘beta’ — ${SCOPE}`);
  });
  it('관찰: VM 줄 창이 잠기면 같은 이유 글을 줄에서는 빼고 창에만(위아래 두 번 쓰지 않는다)', async () => {
    reset(); click(vmBtn('alpha')); click(vmHoldBtn());
    H.holdsBody = { ...HOLDS_BODY, unreadable: true };
    const res = await saveVisible('보류', '적던 사유');
    res.j(HTTP(503, { ok: false, code: 'holdsUnreadable', reason: '보류 목록 파일을 읽지 못해 저장하지 않습니다.' })); await settle(); screen(); await settle();
    expect(count(textOf(screen()), UNREAD)).toBe(1);
    click(btn(formOf(), '닫기'));
    expect(count(textOf(screen()), UNREAD)).toBe(1);                       // 창을 닫으면 줄이 말한다
  });
  it('holdRowBlock — 못 읽음 > 쓰기 범위 밖 > 관리자 아님 · 연장은 스냅샷이 있는 보류만', () => {
    const h = { state: 'has', writable: true, vmName: 'g' };
    expect(T.holdRowBlock(h, { admin: true })).toEqual({ release: '', extend: '' });
    expect(T.holdRowBlock(h, { admin: true, unreadable: true })).toEqual({ release: UNREAD, extend: UNREAD });
    expect(T.holdRowBlock({ ...h, writable: false }, { admin: true, unreadable: true }).release).toBe(UNREAD);
    expect(T.holdRowBlock({ ...h, writable: false }, { admin: true })).toEqual({ release: SCOPE, extend: SCOPE });
    expect(T.holdRowBlock(h, { admin: false }).release).toBe('지금 받은 목록으로는 이 VM 의 보류를 바꿀 수 없습니다');
    expect(T.holdRowBlock(null, { admin: true }).release).toBe('지금 받은 목록으로는 이 VM 의 보류를 바꿀 수 없습니다');
    expect(T.holdRowBlock({ ...h, state: 'unknown', why: 'x' }, { admin: true })).toEqual({ release: '', extend: '지금 받은 목록에서 이 보류는 ‘확인 못 함’ 이라 연장하지 않습니다(풀기는 됩니다)' });
    expect(T.holdRowBlock({ ...h, writable: undefined }, { admin: true }).release).toBe('');   // 표지 없음은 막지 않는다(서버가 판정)
    expect(T.HOLD_RECHECK_MS).toBe(30_000);
  });
});

describe('재반증 r3770n — 못 읽음에서 풀리면 스냅샷 목록도 한 번 새로 받는다(받을 때까지 VM 줄 잠금) · 0일 창은 풀기 판정', () => {
  const formOf = () => find(screen(), (n) => n.type === HoldForm);
  const daysSel = (tree) => find(find(tree, (n) => n.type === HoldForm), (n) => n.props?.sort === false && typeof n.props.onChange === 'function');
  const snapFetches = () => H.fetched.filter((u) => u === '/tools/snapshots').length;
  const mount = async (holdsBody, dataBody = null) => { reset(); H.holdsBody = holdsBody; H.dataBody = dataBody; H.slots = []; H.effects = []; screen(); await settle(); screen(); };
  const deferred = () => { const q = []; const fn = () => new Promise((r) => q.push(r)); fn.q = q; return fn; };
  const HELD = snapshotToolView(INV, { hygiene: { snapAgeDays: 7, snapCount: 3, snapSizeGB: 100, exceptions: [], holds: new Map([[KC, { until: NOW + 10 * DAY, reason: '이관 중', at: NOW - DAY }]]) }, now: NOW });
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true }); });
  afterEach(() => { vi.useRealTimers(); });
  it('N1 다시 확인으로 읽히면 스냅샷 목록을 한 번 새로 받고, 받을 때까지 VM 줄 보류를 ‘다시 받는 중’ 으로 잠근다 — 온 뒤에는 새 판(보류 중)으로 연다', async () => {
    // 서버가 파일을 못 읽는 채로 다시 시작: 보류 목록은 빈 목록 + 못 읽음, 스냅샷 목록에도 보류가 없다(DATA — gamma 에 x.hold 없음)
    await mount({ ...HOLDS_BODY, holds: [], unreadable: true }, DATA);
    click(vmBtn('gamma'));
    expect(vmHoldBtn().props.disabled).toBe(true);
    const s0 = snapFetches(); const h0 = holdsFetches();
    const dq = deferred(); H.dataBody = dq;
    H.holdsBody = HOLDS_BODY;                                            // 파일을 바로잡았다 — gamma 는 보류 중
    await vi.advanceTimersByTimeAsync(T.HOLD_RECHECK_MS); screen(); await settle(); screen(); await settle(); screen();
    expect(snapFetches()).toBe(s0 + 1);                                  // 풀릴 때 한 번 새로 받는다
    let b = vmHoldBtn();
    expect(b.props.disabled).toBe(true);                                 // 받을 때까지 잠금(옛 판으로 열지 않게)
    expect(b.props.title).toBe(`${T.HOLD_RESYNC_TEXT} — 받은 뒤 다시 열어 주세요.`);
    expect(textOf(screen())).toContain(`${T.HOLD_RESYNC_TEXT} — 받으면 다시 열 수 있습니다`);
    dq.q.shift()(HELD); await settle(); screen();
    b = vmHoldBtn();
    expect(b.props.disabled).toBeFalsy();
    expect(textOf(b)).toBe('보류 바꾸기 · 풀기…');                       // 새 판 — 보류 중
    click(b);
    expect(forms(screen())[0].expect).toEqual({ held: true, at: NOW - DAY });
    const h1 = holdsFetches(); const s1 = snapFetches();
    await vi.advanceTimersByTimeAsync(T.HOLD_RECHECK_MS * 3); screen(); await settle();
    expect([holdsFetches() - h1, snapFetches() - s1]).toEqual([0, 0]);   // 풀릴 때 한 번뿐 — 되풀이하지 않는다
    expect(holdsFetches() - h0).toBeLessThanOrEqual(2);                  // 다시 확인 1 + 새로 받기 1
  });
  it('N1 · r3770o: 손으로 ‘다시 받기’ 로 읽힌 것을 알아도 한 번 더 새로 받는다 — 같은 받기의 스냅샷 목록은 풀림 전에 처리됐을 수 있다(전에는 ‘같이 받았으니 충분’ 으로 넘겼다)', async () => {
    await mount({ ...HOLDS_BODY, unreadable: true }, DATA);
    H.holdsBody = HOLDS_BODY; H.dataBody = DATA;
    const s0 = snapFetches(); const h0 = holdsFetches();
    click(btn(screen(), '다시 받기')); await settle(); screen(); await settle(); screen(); await settle(); screen();
    expect([snapFetches() - s0, holdsFetches() - h0]).toEqual([2, 2]);   // 다시 받기 1 + 풀림 새로 받기 1 — 끝
    click(vmBtn('alpha'));
    expect(vmHoldBtn().props.disabled).toBeFalsy();
  });
  it('N1 새로 받기가 실패해도 잠금은 풀린다(영구 잠금 없음 — 옛 판이면 서버가 409)', async () => {
    await mount({ ...HOLDS_BODY, unreadable: true }, DATA);
    H.dataBody = () => Promise.reject(new Error('Failed to fetch'));
    H.holdsBody = HOLDS_BODY;
    await vi.advanceTimersByTimeAsync(T.HOLD_RECHECK_MS); screen(); await settle(); screen(); await settle(); screen();
    click(vmBtn('alpha'));
    expect(vmHoldBtn().props.disabled).toBeFalsy();
  });
  it('N2 연장 창에서 0일(풀기)을 고른 창은 풀기 판정 — 다시 받은 줄이 ‘스냅샷 없음’ 이어도 창의 ‘풀기’ 는 열려 있다 · 연장으로 돌리면 잠긴다', async () => {
    await mount(HOLDS_BODY, DATA);
    click(tabBtn('보류 ')); click(btn(screen(), '연장…'));
    daysSel(screen()).props.onChange({ target: { value: '0' } }); screen();
    H.holdsBody = { ...HOLDS_BODY, holds: HOLDS_BODY.holds.map((h) => ({ ...h, state: 'none' })) };
    click(btn(screen(), '다시 받기')); await settle(); screen(); await settle(); screen();
    let f = formOf();
    expect(f.props.blocked).toBe('');
    expect(btn(f, '풀기').props.disabled).toBeFalsy();
    expect(textOf(f)).not.toContain('연장하지 않습니다');
    daysSel(screen()).props.onChange({ target: { value: '30' } }); screen();
    f = formOf();
    expect(btn(f, '보류').props.disabled).toBe(true);
    expect(textOf(f)).toContain('지금 받은 목록에서 이 보류는 ‘스냅샷 없음’ 이라 연장하지 않습니다(풀기는 됩니다)');
  });
  it('holdResyncMarkAll · holdDataWaits — 모든 VM 줄 칸은 그 번호보다 뒤에 시작한 스냅샷 목록 받기가 오면 내린다 · 키 칸은 건드리지 않는다', () => {
    const s = T.holdResyncMarkAll(T.holdResyncMark({}, ['A'], { data: 1, holds: 2 }), 5);
    expect(T.holdDataWaits(s, 'B')).toBe(true);
    expect(T.holdDataWaits(T.holdResyncDone(s, 'data', 5), 'B')).toBe(true);   // 표시 때 이미 나가 있던 받기
    const d = T.holdResyncDone(s, 'data', 6);
    expect(T.holdDataWaits(d, 'B')).toBe(false);
    expect(T.holdResyncWaits(d, 'A', 'holds')).toBe(true);                     // 키의 보류 목록 기다림은 그대로
    expect(Object.hasOwn(d, T.HOLD_RESYNC_ALL)).toBe(false);                   // 모든 줄 칸은 스냅샷 목록만 기다린다 — 내리면 칸이 남지 않는다(변이 T10)
    expect(T.holdDataWaits(null, 'A')).toBe(false);
  });
});

describe('재반증 r3770o — 풀림은 어느 받기가 봤든 상태 전이(못 읽음 → 읽힘)로 안다 · VM 줄은 그 뒤 시작한 스냅샷 목록이 올 때까지 잠근다', () => {
  const formOf = () => find(screen(), (n) => n.type === HoldForm);
  const snapFetches = () => H.fetched.filter((u) => u === '/tools/snapshots').length;
  const mount = async (holdsBody, dataBody = null) => { reset(); H.holdsBody = holdsBody; H.dataBody = dataBody; H.slots = []; H.effects = []; screen(); await settle(); screen(); };
  const deferred = () => { const q = []; const fn = () => new Promise((r, j) => q.push({ r, j })); fn.q = q; return fn; };
  const flush = async () => { screen(); await settle(); screen(); await settle(); screen(); };
  const EMPTY_UNREAD = { ...HOLDS_BODY, holds: [], unreadable: true };   // 못 읽는 채 서버가 다시 시작(holds.js _last = [])
  const HELD = snapshotToolView(INV, { hygiene: { snapAgeDays: 7, snapCount: 3, snapSizeGB: 100, exceptions: [], holds: new Map([[KC, { until: NOW + 10 * DAY, reason: '이관 중', at: NOW - DAY }]]) }, now: NOW });
  const WAIT_TITLE = `${T.HOLD_RESYNC_TEXT} — 받은 뒤 다시 열어 주세요.`;
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true }); });
  afterEach(() => { vi.useRealTimers(); });

  it('O1a 다시 확인 받기가 나간 뒤 ‘다시 받기’ 를 눌러도(다시 확인 응답은 버려진다) 풀림을 알고 잠근다 — 앞서 나간 스냅샷 목록(옛 판)으로는 풀지 않는다', async () => {
    await mount(EMPTY_UNREAD, DATA);
    click(vmBtn('gamma'));
    expect(vmHoldBtn().props.disabled).toBe(true);
    const hq = deferred(); H.holdsBody = hq;
    await vi.advanceTimersByTimeAsync(T.HOLD_RECHECK_MS); await flush();
    expect(hq.q.length).toBe(1);                                         // 다시 확인 받기가 나가 있다
    const dq = deferred(); H.dataBody = dq; H.holdsBody = HOLDS_BODY;    // 파일을 바로잡았다 — gamma 보류 중
    click(btn(screen(), '다시 받기')); await flush();
    hq.q.shift().r(HOLDS_BODY); await flush();                           // 늦게 온 다시 확인 응답 — 버려진다
    expect(dq.q.length).toBe(2);                                         // 다시 받기의 받기 N + 풀림 새로 받기 N+1
    let b = vmHoldBtn();
    expect(b.props.disabled).toBe(true);
    expect(b.props.title).toBe(WAIT_TITLE);
    dq.q.shift().r(DATA); await flush();                                 // N — 풀림 전에 처리된 옛 판(보류 없음)
    expect(vmHoldBtn().props.disabled).toBe(true);                       // 내리지 않는다
    dq.q.shift().r(HELD); await flush();
    b = vmHoldBtn();
    expect([b.props.disabled, textOf(b)]).toEqual([false, '보류 바꾸기 · 풀기…']);
    click(b);
    expect(forms(screen())[0].expect).toEqual({ held: true, at: NOW - DAY });
  });

  it('O1b 시계 전에 ‘다시 받기’ 로 읽힌 것을 알아도 — 온 스냅샷 목록이 못 읽음 때 판이어도(서버 응답 캐시) 잠그고 한 번 더 받아 바로잡는다 · 그 뒤로는 받지 않는다', async () => {
    await mount(EMPTY_UNREAD, DATA);
    click(vmBtn('gamma'));
    const dq = deferred(); H.dataBody = dq; H.holdsBody = HOLDS_BODY;
    click(btn(screen(), '다시 받기')); await flush();
    expect(dq.q.length).toBe(2);
    expect(vmHoldBtn().props.disabled).toBe(true);
    dq.q.shift().r(DATA); await flush();
    expect(vmHoldBtn().props.disabled).toBe(true);
    dq.q.shift().r(HELD); await flush();
    expect(textOf(vmHoldBtn())).toBe('보류 바꾸기 · 풀기…');
    const s1 = snapFetches(); const h1 = holdsFetches();
    await vi.advanceTimersByTimeAsync(T.HOLD_RECHECK_MS * 3); await flush();
    expect([snapFetches() - s1, holdsFetches() - h1]).toEqual([0, 0]);
    click(tabBtn('보류 '));
    expect(textOf(screen())).toContain('이관 중');                        // 보류 탭과 VM 줄이 같은 판
  });

  it('O1 범위(고른 vCenter)를 바꾼 받기가 풀림을 봐도 같다', async () => {
    await mount(EMPTY_UNREAD, DATA);
    click(vmBtn('gamma'));
    const dq = deferred(); H.dataBody = dq; H.holdsBody = HOLDS_BODY;
    expect(Array.isArray(H.slots[1].v)).toBe(true);                      // vcPick 칸
    H.slots[1].v = ['va']; await flush();
    expect(dq.q.length).toBe(2);
    expect(vmHoldBtn().props.disabled).toBe(true);
    dq.q.shift().r(DATA); dq.q.shift().r(HELD); await flush();
    expect(textOf(vmHoldBtn())).toBe('보류 바꾸기 · 풀기…');
  });

  it('O1 읽히는 동안의 받기 · 받기 실패는 풀림이 아니다 — 한 번씩만 받는다 · 실패 뒤 읽힘은 마지막으로 넣은 값(못 읽음)에서의 전이', async () => {
    await mount(HOLDS_BODY, DATA);
    for (let i = 0; i < 2; i++) {
      const s = snapFetches(); const h = holdsFetches();
      click(btn(screen(), '다시 받기')); await flush();
      expect([holdsFetches() - h, snapFetches() - s]).toEqual([1, 1]);
    }
    H.holdsBody = EMPTY_UNREAD; click(btn(screen(), '다시 받기')); await flush();
    H.holdsBody = () => Promise.reject(new Error('Failed to fetch'));
    click(btn(screen(), '다시 받기')); await flush();                   // 모름 — 마지막 값(못 읽음)을 그대로 둔다
    H.holdsBody = HOLDS_BODY; H.dataBody = HELD;
    const s = snapFetches(); const h = holdsFetches();
    click(btn(screen(), '다시 받기')); await flush(); await flush();
    expect([holdsFetches() - h, snapFetches() - s]).toEqual([2, 2]);    // 실패를 사이에 둔 풀림도 한 번 더 받는다
  });

  it('O1 버려진 늦은 응답(못 읽음)은 마지막 값을 바꾸지 않는다 — 다음 ‘다시 받기’ 를 풀림으로 읽어 한 번 더 받지 않는다', async () => {
    await mount(EMPTY_UNREAD, DATA);
    const hq = deferred(); H.holdsBody = hq;
    await vi.advanceTimersByTimeAsync(T.HOLD_RECHECK_MS); await flush();
    expect(hq.q.length).toBe(1);                                         // 다시 확인 받기(서버는 아직 못 읽음 때 처리)
    H.holdsBody = HOLDS_BODY; H.dataBody = HELD;
    click(btn(screen(), '다시 받기')); await flush(); await flush();       // 풀림 — 한 번 더 받고 끝
    hq.q.shift().r(EMPTY_UNREAD); await flush();                         // 늦게 온 다시 확인 응답 — 버려진다
    expect(textOf(screen())).not.toContain('보류 목록 파일을 읽지 못해');
    const s = snapFetches(); const h = holdsFetches();
    click(btn(screen(), '다시 받기')); await flush(); await flush();
    expect([holdsFetches() - h, snapFetches() - s]).toEqual([1, 1]);
  });

  it('V11 풀림 뒤 새로 받는 동안 이미 열린 VM 줄 창도 잠근다(저장 단추 · ‘다시 받는 중’) — 온 뒤에 풀린다', async () => {
    await mount(HOLDS_BODY, DATA);
    click(vmBtn('gamma')); click(vmHoldBtn());
    expect(formOf()).toBeTruthy();
    H.holdsBody = EMPTY_UNREAD; click(btn(screen(), '다시 받기')); await flush();
    expect(formOf().props.blocked).toMatch(/^보류 목록 파일을 읽지 못해/);
    const dq = deferred(); H.dataBody = dq; H.holdsBody = HOLDS_BODY;
    await vi.advanceTimersByTimeAsync(T.HOLD_RECHECK_MS); await flush();
    let f = formOf();
    expect([f.props.blocked, f.props.locked, f.props.lockText]).toEqual(['', true, T.HOLD_RESYNC_TEXT]);
    expect(btn(f, '보류').props.disabled).toBe(true);
    dq.q.shift().r(HELD); await flush();
    f = formOf();
    expect(f.props.locked).toBe(false);
  });

  it('축1: 시계와 ‘다시 받기’ 가 한 그리기에 묶여도 한 번 더 받을 뿐 · 풀린 뒤 ‘다시 받기’ 는 한 번씩', async () => {
    await mount(EMPTY_UNREAD, DATA);
    const before = screen();
    H.holdsBody = HOLDS_BODY; H.dataBody = HELD;
    const s0 = snapFetches(); const h0 = holdsFetches();
    await vi.advanceTimersByTimeAsync(T.HOLD_RECHECK_MS);                // 시계: hre+1(아직 그리지 않음)
    click(btn(before, '다시 받기')); await flush();                      // 같은 그리기에 tick 도
    await vi.advanceTimersByTimeAsync(T.HOLD_RECHECK_MS * 4); await flush();
    expect([holdsFetches() - h0, snapFetches() - s0]).toEqual([2, 2]);
    for (let i = 0; i < 3; i++) {
      const s = snapFetches(); const h = holdsFetches();
      click(btn(screen(), '다시 받기')); await flush();
      expect([holdsFetches() - h, snapFetches() - s]).toEqual([1, 1]);
    }
    click(vmBtn('gamma'));
    expect(textOf(vmHoldBtn())).toBe('보류 바꾸기 · 풀기…');
  });

  it('축2(변이: 잠금 번호를 하나 앞으로): 풀림 응답과 같은 틈에 앞서 나간 스냅샷 목록 N 이 와도(React 는 효과를 그린 뒤에 돌린다) N 으로는 잠금을 내리지 않는다', async () => {
    await mount(EMPTY_UNREAD, DATA);
    click(vmBtn('gamma'));
    const dq = deferred(); H.dataBody = dq;
    click(btn(screen(), '다시 받기')); await flush();                    // 받기 N(느림) · 보류 목록은 못 읽음 → 시계
    const hq = deferred(); H.holdsBody = hq;
    await vi.advanceTimersByTimeAsync(T.HOLD_RECHECK_MS); await flush();
    expect([hq.q.length, dq.q.length]).toEqual([1, 1]);
    hq.q.shift().r(HOLDS_BODY); dq.q.shift().r(DATA); await settle();   // 그리기 전 같은 틈에 둘 다
    expect(dq.q.length).toBe(0);                                         // 새로 받기 N+1 은 다음 그리기의 효과
    await flush();
    expect(dq.q.length).toBe(1);
    expect(vmHoldBtn().props.disabled).toBe(true);
    dq.q.shift().r(HELD); await flush();
    expect(textOf(vmHoldBtn())).toBe('보류 바꾸기 · 풀기…');
  });

  it('축2: 새로 받기 중 범위를 바꾸면 그 뒤 받기가 와야 내린다 · 실패여도 내린다(영구 잠금 없음)', async () => {
    await mount(EMPTY_UNREAD, DATA);
    click(vmBtn('gamma'));
    const dq = deferred(); H.dataBody = dq; H.holdsBody = HOLDS_BODY;
    await vi.advanceTimersByTimeAsync(T.HOLD_RECHECK_MS); await flush();
    expect(vmHoldBtn().props.disabled).toBe(true);
    H.slots[1].v = ['va']; await flush();
    expect(dq.q.length).toBe(2);
    dq.q.shift().r(HELD); await flush();
    expect(vmHoldBtn().props.disabled).toBe(true);                       // 밀려난 받기는 내리지 못한다
    dq.q.shift().j(new Error('Failed to fetch')); await flush();
    expect(vmHoldBtn().props.disabled).toBeFalsy();
    expect(textOf(screen())).toContain('다시 받지 못했습니다');
  });

  it('축3: 파일이 깜빡이면(읽힘 → 못 읽음 → 읽힘) 전이마다 한 번씩 · 끝없는 되풀이 없음', async () => {
    await mount(EMPTY_UNREAD, DATA);
    const seqBodies = [HOLDS_BODY, EMPTY_UNREAD, HOLDS_BODY];
    H.holdsBody = () => Promise.resolve(seqBodies.length > 1 ? seqBodies.shift() : seqBodies[0]);
    H.dataBody = HELD;
    const s0 = snapFetches(); const h0 = holdsFetches();
    await vi.advanceTimersByTimeAsync(T.HOLD_RECHECK_MS); await flush();
    expect([holdsFetches() - h0, snapFetches() - s0]).toEqual([2, 1]);
    await vi.advanceTimersByTimeAsync(T.HOLD_RECHECK_MS); await flush();
    expect([holdsFetches() - h0, snapFetches() - s0]).toEqual([4, 2]);
    await vi.advanceTimersByTimeAsync(T.HOLD_RECHECK_MS * 10); await flush();
    expect([holdsFetches() - h0, snapFetches() - s0]).toEqual([4, 2]);
  });

  it('재반증 r3770p Q3: 읽히던 중 받기 실패 → 읽힘은 전이가 아니다 — ‘다시 받기’ 한 번에 한 번씩만 받는다(실패는 마지막 값을 바꾸지 않는다)', async () => {
    await mount(HOLDS_BODY, DATA);
    H.holdsBody = () => Promise.reject(new Error('Failed to fetch'));
    click(btn(screen(), '다시 받기')); await flush();
    H.holdsBody = HOLDS_BODY;
    const s = snapFetches(); const h = holdsFetches();
    click(btn(screen(), '다시 받기')); await flush(); await flush();
    expect([holdsFetches() - h, snapFetches() - s]).toEqual([1, 1]);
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
    // r3770j J2: 창에서 0일(풀기)을 고른 결과는 ‘풀기’ 로 · 색은 결과 모름만 노랑
    expect(T.holdChip({ release: true })).toBe('보류 풀기 실패'); expect(T.holdChip({ release: true, unsure: true })).toBe('보류 풀기 확인 필요');
    expect(T.holdChipCls({ unsure: true })).toBe('a'); expect(T.holdChipCls({ text: 'x' })).toBe('r'); expect(T.holdChipCls(null)).toBe('r');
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
  it('holdOutcome — 상태가 먼저, 본문은 그 안에서만(재반증 r3770j · 판정 하나)', () => {
    const O = T.holdOutcome;
    expect(O(200, { ok: true })).toBe('ok'); expect(O(201, { ok: true, hold: null })).toBe('ok');
    expect(O(200, { ok: false, reason: 'r' })).toBe('refused');
    for (const d of [null, {}, [], 'ok', { hold: 1 }]) expect(O(200, d), JSON.stringify(d)).toBe('unknown');   // J4: JSON 이 아닌 2xx · ok 없는 본문은 성공이 아니다
    expect(O(409, { ok: false, code: 'hold-changed', reason: 'r' })).toBe('changed');
    expect(O(409, null)).toBe('refused'); expect(O(409, { ok: false, reason: 'r' })).toBe('refused');            // J4: 앞단 HTML 409 — 받지 않았다
    expect(O(404, { ok: false, reason: '찾을 수 없습니다.' })).toBe('gone'); expect(O(404, null)).toBe('gone');   // J3: 목록이 옛것 — 다시 받는다
    // J1: 서버 · 앞단이 받지 않은 4xx 는 본문 모양과 상관없이 거절
    for (const [st, d] of [[400, { ok: false, reason: 'r' }], [400, null], [400, { ok: false, error: 'bad request' }], [403, { error: 'forbidden', requiredRole: ['admin'] }],
      [403, { error: 'otp_enrollment_required', reason: 'OTP 등록을 마쳐야 합니다.' }], [413, { ok: false, error: 'payload too large' }], [413, null],
      [429, { error: '요청이 너무 많습니다. 잠시 후 다시 시도하세요.', retryAfterSec: 3 }], [400, { ok: false, reason: '  ' }], [408, null]]) expect(O(st, d), `${st} ${JSON.stringify(d)}`).toBe('refused');
    expect(O(503, { ok: false, code: 'holdsUnreadable', reason: 'r' })).toBe('refused');                          // 쓰기 앞의 거절
    for (const [st, d] of [[500, { ok: false, error: 'internal error' }], [500, { ok: false, reason: '무엇' }], [502, null], [504, {}], [503, { ok: false, reason: '업그레이드 중' }], [503, null],
      [0, null], [undefined, undefined], [302, null], [100, null]]) expect(O(st, d), `${st} ${JSON.stringify(d)}`).toBe('unknown');
  });
  it('holdWrite — 성공은 본문, 아니면 holdOutcome · status · body 를 단 오류(사람이 읽을 한글 사유가 먼저 · 영문 코드는 괄호에)', async () => {
    const W = (r) => T.holdWrite(() => r).catch((e) => e);
    expect(await T.holdWrite(() => Promise.resolve({ status: 200, data: { ok: true, released: 2 } }))).toEqual({ ok: true, released: 2 });
    let e = await W({ status: 400, data: { ok: false, reason: '보류 사유를 적어 주세요.' } });
    expect([e.holdOutcome, e.status, e.message, e.body.reason]).toEqual(['refused', 400, '보류 사유를 적어 주세요.', '보류 사유를 적어 주세요.']);
    e = await W({ status: 429, data: { error: '요청이 너무 많습니다. 잠시 후 다시 시도하세요.', retryAfterSec: 3 } });
    expect([e.holdOutcome, e.message]).toEqual(['refused', '요청이 너무 많습니다. 잠시 후 다시 시도하세요.']);
    expect((await W({ status: 403, data: { error: 'forbidden', requiredRole: ['admin'] } })).message).toBe('권한이 없습니다(HTTP 403 · forbidden)');
    expect((await W({ status: 413, data: { ok: false, error: 'payload too large' } })).message).toBe('요청 본문이 너무 큽니다(HTTP 413 · payload too large)');
    expect((await W({ status: 400, data: null })).message).toBe('요청이 거절되었습니다(HTTP 400)');
    e = await W({ status: 502, data: null }); expect([e.holdOutcome, e.message]).toEqual(['unknown', '서버 · 앞단 오류(HTTP 502)']);
    e = await W({ status: 200, data: null }); expect([e.holdOutcome, e.message]).toEqual(['unknown', '응답 본문을 읽지 못했습니다(HTTP 200)']);
    e = await W({ status: 200, data: { ok: false } }); expect([e.holdOutcome, e.message]).toEqual(['refused', '요청이 거절되었습니다(HTTP 200)']);   // 사유 없는 2xx 거절 — ‘본문을 못 읽음’ 이 아니다
    e = await W({ status: 409, data: { ok: false, code: 'hold-changed', reason: '바뀜' } }); expect([e.holdOutcome, e.message, e.body.code]).toEqual(['changed', '바뀜', 'hold-changed']);
    e = await W(Promise.reject(new Error('Failed to fetch'))); expect([e.holdOutcome, e.status, e.message]).toEqual(['unknown', 0, '응답을 받지 못했습니다(Failed to fetch)']);
    e = await W(Promise.reject(Object.assign(new Error('세션이 만료되었습니다.'), { status: 401 }))); expect([e.holdOutcome, e.message]).toEqual(['refused', '세션이 만료되었습니다.']);
    e = await T.holdWrite(() => { throw new Error('x'); }).catch((x) => x); expect(e.holdOutcome).toBe('unknown');   // 보내기 전 예외도 모름 쪽(안전)
  });
  it('holdStaleAfter · holdFailNote — 받지 않은 거절 · 겹친 누름만 판이 그대로 · 결과 모름만 ‘확인 필요’', () => {
    const E = (o, m = 'm') => Object.assign(new Error(m), { holdOutcome: o });
    expect([E('refused'), E('busy')].map(T.holdStaleAfter)).toEqual([false, false]);
    expect([E('changed'), E('gone'), E('unknown'), new Error('x'), null].map(T.holdStaleAfter)).toEqual([true, true, true, true, true]);
    expect(T.holdFailNote(E('refused', '거절'))).toEqual({ text: '보류를 저장하지 못했습니다 — 거절', unsure: false, stale: false, release: false });
    expect(T.holdFailNote(E('changed', '바뀜'))).toEqual({ text: '바뀜', unsure: false, stale: true, release: false });
    expect(T.holdFailNote(E('gone', '없음'), { release: true })).toEqual({ text: '보류를 풀지 못했습니다 — 없음', unsure: false, stale: true, release: true });
    expect(T.holdFailNote(E('unknown', '끊김'), { release: true })).toEqual({ text: '보류를 풀었는지 확인하지 못했습니다 — 끊김 · 다시 받은 목록에서 지금 상태를 확인해 주세요', unsure: true, stale: true, release: true });
    expect(T.holdRefused, '옛 본문 모양 판정은 걷었다').toBeUndefined();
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

// 일괄 변경 회차 화면 — 나눌 수 없는 자리를 시작 전에 말한다(막지 않는다) · 승인 뒤 켠 나누기의 기록. 수는 서버가 센다(server/test/pwrotateTellBefore.test.js) — 여기는 그 수를 받은 화면만 본다.
//   DOM 없는 훅 실행기는 pwPolicy.test.jsx 와 같다(vi.mock 이 파일마다 따로라 가져다 쓰지 못한다).
import { describe, it, expect, vi, beforeEach } from 'vitest';

const H = vi.hoisted(() => {
  const H = { rt: null, api: {} };
  const same = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => Object.is(x, b[i]));
  const slot = (init) => {
    const rt = H.rt; const i = rt.i++;
    if (!(i in rt.slots)) rt.slots[i] = init();
    return [rt, i, rt.slots[i]];
  };
  const schedule = (rt) => {
    if (rt.queued || rt.dead) return;
    rt.queued = true;
    queueMicrotask(() => { rt.queued = false; H.render(rt); });
  };
  H.hooks = {
    useState(init) {
      const [rt, , s] = slot(() => ({ v: typeof init === 'function' ? init() : init }));
      if (!s.set) s.set = (u) => { const nv = typeof u === 'function' ? u(s.v) : u; if (Object.is(nv, s.v)) return; s.v = nv; schedule(rt); };
      return [s.v, s.set];
    },
    useReducer(red, initArg, initFn) {
      const [rt, , s] = slot(() => ({ v: initFn ? initFn(initArg) : initArg }));
      if (!s.set) s.set = (a) => { const nv = red(s.v, a); if (Object.is(nv, s.v)) return; s.v = nv; schedule(rt); };
      return [s.v, s.set];
    },
    useRef(init) { const [, , s] = slot(() => ({ current: init })); return s; },
    useMemo(fn, deps) {
      const [, , s] = slot(() => ({ fresh: true }));
      if (s.fresh || !deps || !same(deps, s.deps)) { s.v = fn(); s.deps = deps; s.fresh = false; }
      return s.v;
    },
    useCallback(fn, deps) { return H.hooks.useMemo(() => fn, deps); },
    useEffect(fn, deps) {
      const [rt, i, s] = slot(() => ({ fresh: true }));
      if (s.fresh || !deps || !same(deps, s.deps)) { s.fresh = false; s.deps = deps; rt.pending.push({ i, fn }); }
    },
    useLayoutEffect(fn, deps) { return H.hooks.useEffect(fn, deps); },
    useContext(ctx) { return ctx?._currentValue; },
  };
  H.render = (rt) => {
    if (rt.dead) return;
    if (++rt.renders > 400) throw new Error('렌더가 끝나지 않는다(무한 갱신)');
    rt.i = 0; rt.pending = [];
    H.rt = rt;
    try { rt.out = rt.Comp(rt.props); } finally { H.rt = null; }
    for (const e of rt.pending) {
      const s = rt.slots[e.i];
      if (typeof s.cleanup === 'function') { try { s.cleanup(); } catch { /* 정리 실패는 시험 대상이 아니다 */ } }
      const c = e.fn();
      s.cleanup = typeof c === 'function' ? c : null;
    }
  };
  return H;
});

vi.mock('react', async (orig) => {
  const real = await orig();
  const base = real.default || real;
  const wrap = (name) => (...a) => (H.rt ? H.hooks[name](...a) : base[name](...a));
  const hooks = Object.fromEntries(['useState', 'useReducer', 'useRef', 'useMemo', 'useCallback', 'useEffect', 'useLayoutEffect', 'useContext'].map((n) => [n, wrap(n)]));
  return { ...real, ...hooks, default: { ...base, ...hooks } };
});

vi.mock('../../../api.js', async (orig) => {
  const real = await orig(); const call = (name) => (...a) => H.api[name](...a);
  return { ...real, usePolling: call('usePolling'), fetchJson: call('fetchJson'), postJson: call('postJson'), downloadFile: call('downloadFile') };
});
const { default: PwRun } = await import('./PwRun.jsx'); const { approvalNotice, sharedNotice } = await import('./pwText.js');

function mount(Comp, props = {}) {
  const rt = { Comp, props, slots: [], i: 0, out: null, pending: [], queued: false, renders: 0, dead: false };
  H.render(rt);
  return rt;
}
function unmount(rt) {
  rt.dead = true;
  for (const s of rt.slots) if (s && typeof s.cleanup === 'function') { try { s.cleanup(); } catch { /* */ } }
}
const realSetImmediate = globalThis.setImmediate;
async function flush(n = 30) { for (let k = 0; k < n; k++) await new Promise((r) => realSetImmediate(r)); }
const isEl = (n) => !!n && typeof n === 'object' && '$$typeof' in n && 'props' in n;
function* walk(n) {
  if (n == null || typeof n === 'boolean') return;
  if (Array.isArray(n)) { for (const c of n) yield* walk(c); return; }
  if (!isEl(n)) return;
  yield n;
  for (const [k, v] of Object.entries(n.props || {})) {
    if (k === 'children' || isEl(v) || (Array.isArray(v) && v.some(isEl))) yield* walk(v);
  }
}
const textOf = (n) => {
  if (n == null || typeof n === 'boolean') return '';
  if (typeof n === 'string' || typeof n === 'number') return String(n);
  if (Array.isArray(n)) return n.map(textOf).join('');
  if (isEl(n)) return textOf(n.props?.children);
  return '';
};
const all = (rt, pred) => [...walk(rt.out)].filter(pred);
const btn = (rt, pred) => all(rt, (e) => e.type === 'button' && pred(e))[0];

const attr = (rt, k) => all(rt, (e) => e.props?.[k] !== undefined && typeof e.type === 'string')[0]; const button = (rt, re) => btn(rt, (e) => re.test(textOf(e)));
const status = { labels: { kind: {}, state: { pending: '대기', changed: '변경됨' }, reason: {}, issue: {}, survey: {}, escalation: {} }, attention: [], authEnabled: true, me: 'own' };
const op = { id: 'o1', campaign: 'C', title: '', status: 'idle', phase: 'planned', wave: -1, running: false, updatedAt: 1, prechecked: 1, plannedValues: 1, candidates: 1, corps: [{ corp: 'vcA', corpName: 'KR-SEL', summary: { total: 1, by: { pending: 1 } } }], cfg: { method: 'random', pilotCount: 5, scope: {}, splitShared: false }, splits: false, settings: { waves: [100] }, summary: { total: 1, by: { pending: 1 }, active: 0 }, approval: null };
const sh = (over) => ({ n: 0, accounts: 0, names: [], stopped: 0, heldN: 0, heldText: '', edgeN: 0, edgeSame: 0, hubSame: 0, mode: 'ask', ...over });
beforeEach(() => { H.api = { downloadFile: async () => {}, postJson: async () => ({ ok: true }) }; });
const show = async (shared, over = {}) => {
  const o = { ...op, ...over }; H.api.usePolling = () => ({ data: { ok: true, op: o } }); H.api.fetchJson = async (p) => (p.endsWith('/wave-preview') ? { ok: true, wave: 0, lastWave: 2, count: 3, byCorp: { vcA: 3 }, shared } : { ok: true, rows: [] });
  const outer = mount(PwRun, { status: { ...status, ops: [o] }, sel: 'o1', setSel() {}, notes: {}, setNotes() {} }); await flush(); const el = all(outer, (e) => e.type?.name === 'OpPanel')[0]; const rt = mount(el.type, el.props); await flush();
  all(rt, (e) => e.type?.name === 'OtpField')[0]?.props.onChange('123456'); await flush(); return rt;   // 단추는 본인 OTP 여섯 자리를 넣어야 열린다 — 여기서 보는 것은 그 다음의 잠금이다
};
const start = (rt) => button(rt, /시험 변경 시작$/); const approve = (rt) => button(rt, /^승인하고 시작$/);
const BLIND = '법인 엣지의 공통 계정 서버는 미리 셀 수 없습니다 — 나누지 않고 바꾸면 그 엣지에서 같은 공통 계정을 쓰는 서버의 수집이 멈출 수 있습니다';

describe('회차 화면 — 이 포탈이 나눌 수 없는 자리', () => {
  it('나누지 않는 회차에 법인 엣지의 서버가 있으면 말하고, 시작은 그대로 할 수 있다 · 나누는 회차면 말하지 않는다', async () => {
    let rt = await show(sh({ edgeN: 1234 })); let t = textOf(attr(rt, 'data-pw-shared')); expect(t).toContain(BLIND); expect(t).toContain('1,234대'); expect(t).toMatch(/새 회차를 만들 때 ‘.+’ 를 켜면/); expect(start(rt).props.disabled).toBe(false); expect(textOf(start(rt))).toBe('시험 변경 시작'); unmount(rt);
    rt = await show(sh({ mode: 'split', edgeN: 3 }), { splits: true }); expect(attr(rt, 'data-pw-shared')).toBeUndefined(); unmount(rt);
    for (const mode of ['single', 'nosync']) { t = sharedNotice(sh({ mode, edgeN: 2 })).text; expect(t).toContain(BLIND); expect(t).not.toMatch(/켜면/); }
  });
  it('막는 안내가 있으면 그 아래에 덧붙인다 — 막은 까닭도 단추도 그대로다 · 셋이 다 있으면 셋 다 말한다', async () => {
    const all3 = { n: 2, accounts: 1, names: ['법인 공통'], edgeN: 1, edgeSame: 2, hubSame: 3 }; let rt = await show(sh(all3)); const t = textOf(attr(rt, 'data-pw-shared'));
    for (const x of ['서버 2대가 이번 단계에 있습니다', BLIND, '중앙이 바꾸는 서버와 같은 주소를 법인 엣지가 수집하는 등록 서버가 2대', '법인 엣지가 바꾸는 서버와 같은 주소를 중앙이 직접 수집하는 등록 서버가 3대']) expect(t).toContain(x);
    expect(t).not.toMatch(/\*\*|`/); expect(textOf(start(rt))).toBe('나누고 시험 변경 시작'); expect(start(rt).props.disabled).toBe(false); unmount(rt);
    rt = await show(sh({ mode: 'split', heldN: 1, heldText: '1대 — 까닭', edgeSame: 1 }), { splits: true }); expect(start(rt).props.disabled).toBe(true); expect(textOf(attr(rt, 'data-pw-shared'))).toMatch(/1대 — 까닭.*등록 서버가 1대/); expect(button(rt, /^다시 확인$/)).toBeTruthy(); unmount(rt);
  });
  it('승인 상자도 같은 말을 한다 — 승인을 막지 않는다 · 본문이 없으면 ‘승인하면’ 을 붙이지 않는다 · 막힌 요청은 막힌 채로', async () => {
    const wait = { approval: { wave: 2, requestedBy: 'a', requestedAt: 1, count: 3, corps: [], approvedBy: '', approvedAt: null } };
    let rt = await show(sh({ edgeN: 2, edgeSame: 1 }), wait); const t = textOf(attr(rt, 'data-pw-approval-shared')); expect(t.startsWith(BLIND)).toBe(true); expect(t).toContain('등록 서버가 1대'); expect(approve(rt).props.disabled).toBe(false); unmount(rt);
    rt = await show(sh({ n: 1, accounts: 1, names: ['X'], hubSame: 1 }), wait); expect(approve(rt).props.disabled).toBe(true); expect(textOf(attr(rt, 'data-pw-approval-shared'))).toMatch(/나누지 않는 요청입니다.*중앙이 직접 수집하는 등록 서버가 1대/); unmount(rt);
    expect(approvalNotice(sh({ mode: 'split', edgeN: 9 }))).toBeNull(); expect(approvalNotice(null)).toBeNull();
  });
  it('같은 서버인지 모르는 등록 서버 — 까닭을 빠짐없이 말한다 · 기다리면 풀릴 것이 있을 때만 그 수를 따로 말한다(더하지 않는다) · 나누지 않는 회차에는 없다', () => {
    for (const mode of ['split', 'ask']) { const { text } = sharedNotice(sh({ mode, unsureN: 1200, waitN: 0 })); expect(text).toMatch(/같은 서버인지 알 수 없는 등록 서버가 1,200대/); for (const x of ['SSH 포트가 다르거나', '둘 이상이거나', '법인이 다르게 적혀 있음', '다른 서버면 그대로 두되', '‘공통 비밀번호로 되돌리기’']) expect(text).toContain(x); expect(text).not.toMatch(/첫 수집/); }
    const w = sharedNotice(sh({ mode: 'split', unsureN: 5, waitN: 2 })); expect(w.text).toMatch(/등록 서버가 5대.*그 가운데 2대는 vCenter 의 첫 수집을 기다리는 중/); expect(w.text).not.toMatch(/7대/); expect(w.block).toBe(false); expect(approvalNotice(sh({ mode: 'split', unsureN: 5, waitN: 2 })).text).toMatch(/그 가운데 2대는/);
    expect(sharedNotice(sh({ mode: 'split', unsureN: 1 })).text).not.toMatch(/첫 수집|undefined|NaN/); for (const mode of ['single', 'nosync']) expect(sharedNotice(sh({ mode, unsureN: 3, waitN: 3 }))).toBeNull();
  });
  it('이 칸이 없던 서버의 답(업그레이드 직후의 옛 응답)에도 잘못 말하지 않는다', () => { const old = { n: 0, accounts: 0, names: [], stopped: 0, heldN: 0, heldText: '', mode: 'ask' }; expect(sharedNotice(old)).toBeNull(); expect(sharedNotice({ ...old, n: 1, accounts: 1, names: ['X'] }).notes).toBeUndefined(); });
});

describe('회차 화면 — 승인 뒤 켠 나누기', () => {
  const done = (over) => ({ splits: true, approval: { wave: 2, requestedBy: 'alice', requestedAt: 1, count: 3, corps: [], approvedBy: 'bob', approvedAt: 1_800_000_000_000, splitOnBy: '', splitOnAt: null, ...over } });
  it('누가 · 언제 켰는지 보인다 · 켠 적이 없거나 이 칸이 없는 옛 기록이면 줄이 없다', async () => {
    let rt = await show(sh({ mode: 'split' }), done({ splitOnBy: 'alice', splitOnAt: 1_800_000_600_000 })); const t = textOf(attr(rt, 'data-pw-split-later')); expect(t).toMatch(/^승인\(bob · .+\) 뒤 alice 님이 .+ 에 공통 계정 나누기를 켰습니다/); expect(t).not.toMatch(/—\s*\)|님이 — 에/); expect(attr(rt, 'data-pw-approval-shared')).toBeUndefined(); unmount(rt);
    for (const over of [done(), done({ splitOnBy: undefined, splitOnAt: undefined }), {}]) { rt = await show(sh({ mode: 'split' }), over); expect(attr(rt, 'data-pw-split-later')).toBeUndefined(); unmount(rt); }
  });
});

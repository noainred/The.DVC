// v3.86.1 디버깅(2026-12-08 · VM 성격 수동 지정) — 지정 칸의 효과 · 저장 결과를 훅 흉내로 돌린다(그리는 도구 없이 함수로 부르고 훅은 칸 배열 —
//   스냅샷 보류 시험 holdNotes3770 의 틀). 찾은 것:
//   D1 5,991대를 '모두 선택' 하면 상한(500)을 넘는데도 미리 보기를 보내 400 을 받고, 같은 안내('한 번에 500대까지')가 두 번 보였다.
//   D2 지정 칸을 연 채로 다른 사람이 바꾸면(409) 위 알림과 칸 안 오류가 비슷한 말로 두 번 보였다.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const H = vi.hoisted(() => ({ slots: [], i: 0, effects: [], tool: { loading: false, data: null, error: null } }));
vi.mock('react', async (orig) => {
  const R = await orig();
  const box = (make) => { const i = H.i++; if (!H.slots[i]) H.slots[i] = { v: make() }; return H.slots[i]; };
  const useState = (init) => { const b = box(() => (typeof init === 'function' ? init() : init)); return [b.v, (v) => { b.v = typeof v === 'function' ? v(b.v) : v; }]; };
  const useRef = (init) => box(() => ({ current: init })).v;
  const useMemo = (fn) => fn();
  const useEffect = (fn, deps) => {
    const st = box(() => ({ deps: null, clean: null })).v;
    const changed = !st.deps || !deps || deps.length !== st.deps.length || deps.some((d, j) => !Object.is(d, st.deps[j]));
    if (changed) { st.deps = deps || []; H.effects.push(() => { if (typeof st.clean === 'function') st.clean(); st.clean = fn(); }); }
  };
  return { ...R, default: { ...R.default, useState, useRef, useMemo, useEffect }, useState, useRef, useMemo, useEffect };
});
const send = vi.fn();
vi.mock('../../api.js', async (orig) => ({ ...(await orig()), fetchJson: () => new Promise(() => {}), sendJsonStatus: (...a) => send(...a), canCsv: () => true }));
vi.mock('./shared.jsx', async (orig) => ({ ...(await orig()), useTool: () => H.tool }));
const { NaturePanel, NatureList } = await import('./GuestOsNature.jsx');
const { GuestOsActual } = await import('./GuestOsActual.jsx');
const T = await import('./guestOsActualText.js');

const LIMITS = { batchMax: 2, reasonMax: 200, productMax: 100 };
const row = (i, extra = {}) => ({ vcenterId: 'vc-1', id: `vc-1:${i}`, name: `vm-${i}`, uuid: `uu-${i}`, nature: 'general', status: 'ended', ...extra });
/** 한 번 그리고(함수로 부름) 쌓인 효과를 돌린다. */
function render(props) { H.i = 0; const el = NaturePanel(props); const fx = H.effects.splice(0); for (const f of fx) f(); return el; }
/** 그린 나무에서 조건에 맞는 요소들. */
function find(el, pred, out = []) {
  if (!el || typeof el !== 'object') return out;
  if (Array.isArray(el)) { for (const x of el) find(x, pred, out); return out; }
  if (el.props) { if (pred(el)) out.push(el); find(el.props.children, pred, out); }
  return out;
}
const textOf = (el) => (el == null || typeof el === 'boolean' ? '' : typeof el !== 'object' ? String(el) : Array.isArray(el) ? el.map(textOf).join('') : textOf(el.props?.children));
const flush = async () => { for (let k = 0; k < 6; k += 1) await Promise.resolve(); };

beforeEach(() => { H.slots = []; H.i = 0; H.effects = []; send.mockReset(); vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('D1 상한을 넘으면 미리 보기를 부르지 않는다(안내는 하나)', () => {
  it('3대(상한 2) — 미리 보기 요청 없음 · 칸에는 상한 안내만', async () => {
    const props = { rows: [row(1), row(2), row(3)], limits: LIMITS, unreadable: false, resync: false, onDone() {}, onStale() {}, onCancel() {} };
    render(props); vi.advanceTimersByTime(400); await flush();
    expect(send).not.toHaveBeenCalled();
    const t = textOf(render(props));
    expect(t).toMatch(/한 번에 2대까지 바꿀 수 있습니다/);
    expect(t).not.toMatch(/·\s*한 번에/, '앞에 글이 없으면 가운뎃점으로 시작하지 않는다(400px 화면 확인)');
    expect(t).not.toMatch(/바뀌는 수를 계산하지 못했습니다/);
    expect(t).not.toMatch(/계산하는 중/);
  });
  it('2대(상한 안) — 미리 보기를 한 번 부른다', async () => {
    send.mockResolvedValue({ status: 200, data: { ok: true, before: { ended: 2, appliance: 0 }, after: { ended: 0, appliance: 2 } } });
    render({ rows: [row(1), row(2)], limits: LIMITS, unreadable: false, resync: false, onDone() {}, onStale() {}, onCancel() {} });
    vi.advanceTimersByTime(400); await flush();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toBe('/tools/guest-os/nature/preview');
  });
});

describe('D2 목록을 다시 받는 결과는 위 알림 하나 · 받지 않은 거절만 칸 안에', () => {
  const run = async (resp) => {
    const onStale = vi.fn(); const onRefresh = vi.fn(); const onSubmit = vi.fn();
    const props = { rows: [row(1)], limits: LIMITS, unreadable: false, resync: false, onDone() {}, onStale, onRefresh, onCancel() {}, onSubmit };
    send.mockImplementation((path) => (path.endsWith('/preview') ? new Promise(() => {}) : Promise.resolve(resp)));
    const el = render(props);
    const btn = find(el, (e) => e.type === 'button' && e.props.className === 'login-btn')[0];
    btn.props.onClick(); await flush(); await flush();
    return { onStale, onRefresh, onSubmit, text: textOf(render(props)) };
  };
  it('409 판이 바뀜 — 위 알림(onStale) 하나 · 칸 안 오류 없음', async () => {
    const r = await run({ status: 409, data: { ok: false, code: 'nature-changed', reason: '그 사이 다른 사람이 1대의 지정을 바꿨습니다 — 목록을 다시 받은 뒤 다시 시도하세요.' } });
    expect(r.onStale).toHaveBeenCalledTimes(1);
    expect(r.onStale.mock.calls[0][0]).toMatch(/^그 사이 다른 사람이 지정을 바꿨습니다 — 아무것도 바꾸지 않았고 목록을 다시 받았습니다/);
    expect(r.text).not.toMatch(/그 사이 다른 사람이 1대의/);
  });
  it('결과 모름(500) — 위 알림에 원인을 덧붙인다 · 칸 안 오류 없음', async () => {
    const r = await run({ status: 500, data: {} });
    expect(r.onStale.mock.calls[0][0]).toMatch(/^결과를 확인하지 못했습니다 — .*\(.*HTTP 500.*\)$/);
    expect(r.text).not.toMatch(/HTTP 500/);
  });
  it('받지 않은 거절(400 사유) — 칸 안에 적고 위 알림은 없다 · 저장을 누르면 지난 위 알림을 비운다(반증 X-1)', async () => {
    const r = await run({ status: 400, data: { ok: false, reason: '사유는 200자까지입니다.', field: 'reason' } });
    expect(r.onStale).not.toHaveBeenCalled();
    expect(r.onSubmit).toHaveBeenCalledTimes(1);
    expect(r.text).toMatch(/사유는 200자까지입니다/);
  });
  it('받지 않은 거절 403 — 칸 안에 적고 목록만 다시 받는다', async () => {
    const r = await run({ status: 403, data: { ok: false, reason: '쓰기 범위 밖 vCenter 의 VM 이 있습니다.' } });
    expect(r.onStale).not.toHaveBeenCalled();
    expect(r.onRefresh).toHaveBeenCalledTimes(1);
    expect(r.text).toMatch(/쓰기 범위 밖/);
  });
});

describe('D4 법인 엣지 포탈 — 지정은 중앙에서(이유를 말하고 · 할 수 없는 일을 안내하지 않는다)', () => {
  const listText = (data) => { H.slots = []; H.tool = { loading: false, data, error: null }; H.i = 0; return textOf(NatureList({ scope: '' })); };
  const base = { ok: true, rows: [], reviewAfterDays: 365, max: 3000, batchMax: 500, reasonMax: 200, productMax: 100, total: 0 };
  it('지정 목록: 엣지 — 엣지 안내 · 빈 목록 글은 중앙에서 지정한다', () => {
    const t = listText({ ...base, central: false, canDesignate: false, detail: true });
    expect(t).toContain(T.NATURE_EDGE_TEXT);
    expect(t).toContain(T.NATURE_EDGE_EMPTY);
    expect(t).not.toMatch(/줄을 골라/);
  });
  it('지정 목록: 중앙 · 지정할 수 없는 계정(운영자 · 데모) — 할 수 없는 일을 안내하지 않는다', () => {
    const t = listText({ ...base, central: true, canDesignate: false, detail: false });
    expect(t).toMatch(/수동 지정이 없습니다\./);
    expect(t).not.toMatch(/줄을 골라/);
    expect(t).not.toContain(T.NATURE_EDGE_TEXT);
  });
  it('지정 목록: 중앙 · 관리자 — 고르는 법을 안내한다', () => {
    expect(listText({ ...base, central: true, canDesignate: true, detail: true })).toMatch(/줄을 골라 ‘선택한 VM 성격 지정’ 으로 지정합니다/);
  });
  it('VM 목록: 엣지 표지(natureEdge)면 안내 줄', () => {
    const vms = { items: [], total: 0, counts: { all: 0 }, kinds: [], asOf: '2026-12-01', canDesignate: false };
    H.slots = []; H.i = 0; H.tool = { loading: false, data: { ...vms, natureEdge: true }, error: null };
    expect(textOf(GuestOsActual({ scope: '' }))).toContain(T.NATURE_EDGE_TEXT);
    H.slots = []; H.i = 0; H.tool = { loading: false, data: vms, error: null };
    expect(textOf(GuestOsActual({ scope: '' }))).not.toContain(T.NATURE_EDGE_TEXT);
  });
});

describe('X-1 VM 목록이 지정 칸에 지난 알림을 비우는 길을 넘긴다', () => {
  it('GuestOsActual → NaturePanel onSubmit 은 위 알림(notice)을 비운다', () => {
    const vms = { items: [{ vcenterId: 'vc-1', id: 'vc-1:1', name: 'vm-1', uuid: 'uu-1', nature: 'general', os: 'CentOS', status: 'ended' }], total: 1, counts: { all: 1 }, kinds: [], asOf: '2026-12-01', canDesignate: true, natureLimits: LIMITS };
    H.slots = []; H.i = 0; H.tool = { loading: false, data: vms, error: null };
    const el0 = GuestOsActual({ scope: '' }); for (const f of H.effects.splice(0)) f();
    // 줄을 고르고 지정 칸을 연다(상태 칸을 직접 — 체크 · 단추 처리기)
    const box = find(el0, (e) => e.type === 'input' && e.props.type === 'checkbox' && /vm-1 선택/.test(e.props['aria-label'] || ''))[0];
    box.props.onChange();
    H.i = 0; const el1 = GuestOsActual({ scope: '' });
    find(el1, (e) => e.type === 'button' && textOf(e) === '선택한 VM 성격 지정')[0].props.onClick();
    H.i = 0; const el2 = GuestOsActual({ scope: '' });
    const panel = find(el2, (e) => e.type === NaturePanel)[0];
    expect(panel).toBeTruthy();
    panel.props.onStale('지난 409 알림');
    H.i = 0; expect(textOf(GuestOsActual({ scope: '' }))).toContain('지난 409 알림');
    H.i = 0; const el3 = GuestOsActual({ scope: '' });
    find(el3, (e) => e.type === NaturePanel)[0].props.onSubmit();
    H.i = 0; expect(textOf(GuestOsActual({ scope: '' }))).not.toContain('지난 409 알림');
  });
});

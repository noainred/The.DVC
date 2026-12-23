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
const { NaturePanel, NatureList, NatureNotice, NatureAlerts, NatureReload } = await import('./GuestOsNature.jsx');
const { DateText } = await import('./realOsCells.jsx');
const { natureSaveBlock: T_BLOCK } = await import('./guestOsActualText.js');
const { GuestOsActual } = await import('./GuestOsActual.jsx');
const T = await import('./guestOsActualText.js');
const W = await import('./natureWrites.js');   // 쓰기 결과 알림 · 판 한 벌(디버깅 2회차)

const LIMITS = { batchMax: 2, reasonMax: 200, productMax: 100 };
const row = (i, extra = {}) => ({ vcenterId: 'vc-1', id: `vc-1:${i}`, name: `vm-${i}`, uuid: `uu-${i}`, nature: 'general', status: 'ended', ...extra });
/** 한 번 그리고(함수로 부름) 쌓인 효과를 돌린다. */
function render(props) { H.i = 0; const el = NaturePanel(props); const fx = H.effects.splice(0); for (const f of fx) f(); return el; }
/** 훅 없는 하위 부품은 펼쳐 본다(경고 묶음 · 목록 다시 받기 · 날짜 글). 훅이 있는 것(NatureNotice · NaturePanel · NatureList)은 요소로만 본다. */
const PLAIN = new Set([NatureAlerts, NatureReload, DateText]);
const inner = (el) => (PLAIN.has(el.type) ? el.type(el.props) : el.props.children);
/** 그린 나무에서 조건에 맞는 요소들. */
function find(el, pred, out = []) {
  if (!el || typeof el !== 'object') return out;
  if (Array.isArray(el)) { for (const x of el) find(x, pred, out); return out; }
  if (el.props) { if (pred(el)) out.push(el); find(inner(el), pred, out); }
  return out;
}
const textOf = (el) => (el == null || typeof el === 'boolean' ? '' : typeof el !== 'object' ? String(el) : Array.isArray(el) ? el.map(textOf).join('')
  : el.type === NatureNotice ? el.props.notice?.text || '' : textOf(el.props ? inner(el) : null));
/** 표의 줄마다 칸(td) 목록 — 칸 폭에 기대지 않는다. */
const cellsOf = (el) => find(el, (e) => e.type === 'tr' && e.props['data-rowid']).map((tr) => find(tr, (e) => e.type === 'td'));
/** 쓰기 하나를 시작해 바로 끝낸다(알림 · 판) — 화면이 지나는 길(begin → finish) 그대로. */
const put = (notice, opt, kind = 'set') => W.finishNatureWrite(W.beginNatureWrite(kind), notice, opt);
const flush = async () => { for (let k = 0; k < 6; k += 1) await Promise.resolve(); };

beforeEach(() => { H.slots = []; H.i = 0; H.effects = []; send.mockReset(); vi.useFakeTimers(); W._resetNatureWritesForTest(); });
afterEach(() => { vi.useRealTimers(); });

describe('D1 상한을 넘으면 미리 보기를 부르지 않는다(안내는 하나)', () => {
  it('3대(상한 2) — 미리 보기 요청 없음 · 칸에는 상한 안내만', async () => {
    const props = { rows: [row(1), row(2), row(3)], limits: LIMITS, blocked: '', resync: false, view: 'vms|', onDone() {}, onCancel() {} };
    render(props); vi.advanceTimersByTime(400); await flush();
    expect(send).not.toHaveBeenCalled();
    const t = textOf(render(props));
    expect(t).toMatch(/한 번에 2대까지 바꿀 수 있습니다/);
    expect(t).not.toMatch(/·\s*한 번에/, '앞에 글이 없으면 가운뎃점으로 시작하지 않는다(400px 화면 확인)');
    expect(t).not.toMatch(/바뀌는 수를 계산하지 못했습니다/);
    expect(t).not.toMatch(/계산하는 중/);
  });
  it('2대(상한 안) — 미리 보기를 한 번 부른다', async () => {
    send.mockResolvedValue({ status: 200, data: { ok: true, before: { ended: 2, appliance: 0 }, after: { ended: 0, appliance: 2 }, out: { ended: 2 }, in: {} } });
    render({ rows: [row(1), row(2)], limits: LIMITS, blocked: '', resync: false, view: 'vms|', onDone() {}, onCancel() {} });
    vi.advanceTimersByTime(400); await flush();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toBe('/tools/guest-os/nature/preview');
  });
});

describe('D2 쓰기 결과는 알림 한 벌(natureWrites) — 목록을 다시 받는 결과는 판을 올리고, 받지 않은 거절은 사유(디버깅 2회차 구조)', () => {
  const run = async (resp) => {
    const onDone = vi.fn();
    const props = { rows: [row(1)], limits: LIMITS, blocked: '', resync: false, view: 'vms|', onDone, onCancel() {} };
    send.mockImplementation((path) => (path.endsWith('/preview') ? new Promise(() => {}) : Promise.resolve(resp)));
    put({ ok: false, text: '지난 알림' }, { bump: false });
    render(props);
    find(render(props), (e) => e.type === 'input' && e.props['aria-label'] === '사유')[0].props.onChange({ target: { value: '사유' } });
    const btn = find(render(props), (e) => e.type === 'button' && e.props.className === 'login-btn')[0];
    btn.props.onClick();
    const cleared = W.natureWritesNow().notice;   // 누르는 순간 지난 알림을 비운다(반증 X-1)
    await flush(); await flush();
    return { onDone, cleared, now: W.natureWritesNow(), text: textOf(render(props)) };
  };
  it('409 판이 바뀜 — 알림 하나(고른 것 모두 안 바뀜 · 목록을 다시 받음) · 판 오름 · 칸 안 글 없음', async () => {
    const r = await run({ status: 409, data: { ok: false, code: 'nature-changed', reason: '그 사이 다른 사람이 1대의 지정을 바꿨습니다 — 목록을 다시 받은 뒤 다시 시도하세요.' } });
    expect(r.cleared).toBe(null);
    expect(r.now.notice.text).toMatch(/^그 사이 다른 사람이 지정을 바꿨습니다 — 고른 것 모두 아무것도 바꾸지 않았고 목록을 다시 받았습니다/);
    expect([r.now.notice.refused, r.now.version]).toEqual([undefined, 1]);
    expect(r.text.split('그 사이')).toHaveLength(2, '칸 안에는 알림 하나뿐(같은 말을 두 번 하지 않는다)');
    expect(r.onDone).not.toHaveBeenCalled();
  });
  it('결과 모름(500) — 원인을 덧붙인다 · 판 오름', async () => {
    const r = await run({ status: 500, data: {} });
    expect(r.now.notice.text).toMatch(/^결과를 확인하지 못했습니다 — .*\(.*HTTP 500.*\)$/);
    expect(r.now.version).toBe(1);
  });
  it('받지 않은 거절(400 사유) — 사유 그대로 · 판은 그대로(목록 표지가 바뀌지 않는 거절)', async () => {
    const r = await run({ status: 400, data: { ok: false, reason: '사유는 200자까지입니다.', field: 'reason' } });
    expect([r.now.notice.text, r.now.notice.refused, r.now.version]).toEqual(['사유는 200자까지입니다.', true, 0]);
  });
  it('받지 않은 거절 403 — 사유 그대로 · 판 오름(쓰기 범위 표지가 옛것일 수 있다)', async () => {
    const r = await run({ status: 403, data: { ok: false, reason: '쓰기 범위 밖 vCenter 의 VM 이 있습니다.' } });
    expect([r.now.notice.text, r.now.notice.refused, r.now.version]).toEqual(['쓰기 범위 밖 vCenter 의 VM 이 있습니다.', true, 1]);
  });
  it('쓰기 실패(503 natureWriteFailed) — 결과 모름이 아니라 거절(아무것도 바뀌지 않음 · 서버 사유)', async () => {
    const r = await run({ status: 503, data: { ok: false, code: 'natureWriteFailed', reason: '지정 파일을 쓰지 못해 저장하지 않았습니다(아무것도 바뀌지 않았습니다) — 설정 폴더의 권한 · 디스크를 확인하세요.' } });
    expect(r.now.notice.refused).toBe(true);
    expect(r.now.notice.text).toMatch(/^지정 파일을 쓰지 못해 저장하지 않았습니다/);
  });
  it('성공 — 알림 · 판 오름 · onDone', async () => {
    const r = await run({ status: 200, data: { ok: true, changed: 1 } });
    expect([r.now.notice.ok, r.now.notice.text, r.now.version]).toEqual([true, '1대를 어플라이언스로 지정했습니다.', 1]);
    expect(r.onDone).toHaveBeenCalledTimes(1);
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

describe('X-1 지난 알림은 새 지정 칸을 열면 비운다 · 알림은 VM 목록 · 지정 목록 어느 보기에서든 보인다(디버깅 2회차)', () => {
  it('GuestOsActual — 알림을 그리고, 지정 칸을 열면 비운다 · 수동 지정 보기에서도 그린다', () => {
    const vms = { items: [{ vcenterId: 'vc-1', id: 'vc-1:1', name: 'vm-1', uuid: 'uu-1', nature: 'general', os: 'CentOS', status: 'ended' }], total: 1, counts: { all: 1 }, kinds: [], asOf: '2026-12-01', canDesignate: true, natureLimits: LIMITS };
    H.slots = []; H.i = 0; H.tool = { loading: false, data: vms, error: null };
    put({ ok: false, text: '지난 409 알림' }, { bump: false });
    const el0 = GuestOsActual({ scope: '' }); for (const f of H.effects.splice(0)) f();
    expect(textOf(el0)).toContain('지난 409 알림');
    find(el0, (e) => e.type === 'input' && e.props.type === 'checkbox' && /vm-1 선택/.test(e.props['aria-label'] || ''))[0].props.onChange();
    H.i = 0; const el1 = GuestOsActual({ scope: '' });
    find(el1, (e) => e.type === 'button' && textOf(e) === '선택한 VM 성격 지정')[0].props.onClick();
    expect(W.natureWritesNow().notice).toBe(null);
    // 수동 지정 보기에서도 알림을 그린다(목록 컴포넌트가 내려가도 사유가 남는다)
    put({ ok: false, refused: true, text: '쓰기 범위 밖' }, { bump: false });
    H.slots = []; H.i = 0;
    expect(find(GuestOsActual({ scope: '', chip0: 'manual' }), (e) => e.type === NatureList)).toHaveLength(1);
    H.slots = []; H.i = 0; H.tool = { loading: false, data: { ok: true, rows: [], central: true, canDesignate: true, detail: true, reviewAfterDays: 365 }, error: null };
    expect(textOf(NatureList({ scope: '' }))).toContain('쓰기 범위 밖');   // 지정 목록의 알림은 그 목록의 단추 줄 아래(디버깅 3회차)
  });
});

// ───────────── 디버깅 반복 1회차(2026-12-23 · '버그 안나올때까지 디버깅') — 화면 쪽 확정 결함 고정 ─────────────
const listOf = (data) => { H.slots = []; H.i = 0; H.effects = []; H.tool = { loading: false, data, error: null }; return NatureList({ scope: '' }); };
const LIST_BASE = { ok: true, reviewAfterDays: 365, max: 3000, batchMax: 500, reasonMax: 200, productMax: 100, central: true, canDesignate: true, detail: true };
const lrow = (i, extra = {}) => ({ vcenterId: 'vc-1', vcenterName: 'VC1', uuid: `uu-${i}`, vmId: `vc-1:${i}`, vmName: `vm-${i}`, nature: 'appliance', rev: 100 + i, at: 1, state: 'ok', why: [], present: true, writable: true, ...extra });

describe('R1 디버깅 반복 1회차 — 지정 칸', () => {
  const panel = (rows, extra = {}) => ({ rows, limits: LIMITS, blocked: '', resync: false, view: 'vms|', onDone() {}, onCancel() {}, ...extra });
  const btnOf = (el) => find(el, (e) => e.type === 'button' && e.props.className === 'login-btn')[0];
  it('#4 되돌리기 단추 수는 수동 지정이 있는 줄만 · 없으면 잠그고 이유를 말한다', () => {
    const p = panel([row(1, { manual: 'appliance', manualRev: 5 }), row(2)]);
    render(p);
    find(render(p), (e) => e.type === 'input' && e.props.value === 'auto')[0].props.onChange();
    let el = render(p);
    expect(textOf(btnOf(el))).toBe('1대 되돌리기');
    expect(btnOf(el).props.disabled).toBe(false);
    expect(textOf(el)).toMatch(/수동 지정이 없는 1대는 그대로입니다/);
    H.slots = []; const q = panel([row(3)]);
    render(q); find(render(q), (e) => e.type === 'input' && e.props.value === 'auto')[0].props.onChange();
    el = render(q);
    expect(btnOf(el).props.disabled).toBe(true);
    expect(textOf(el)).toMatch(/고른 VM 에 수동 지정이 없어 되돌릴 것이 없습니다/);
  });
  it('#13 보이는 글자가 없는 사유(0폭 · 결합 문자 · 공백)는 잠그고 이유를 말한다 — 보이는 사유는 연다(붙여 넣은 제어 문자는 적을 때 걷어 낸다 · 디버깅 3회차)', () => {
    const p = panel([row(1)]);
    for (const [v, ok] of [['\u200b\u200d', false], ['\u0301\u0301', false], ['   ', false], ['a\tb', true], ['\t\u202E', false], ['\u3164', false], ['보안 장비', true], ['\u202Ex', true]]) {
      H.slots = []; render(p);
      find(render(p), (e) => e.type === 'input' && e.props['aria-label'] === '사유')[0].props.onChange({ target: { value: v } });
      const el = render(p);
      expect(btnOf(el).props.disabled, JSON.stringify(v)).toBe(!ok);
      if (!ok && v.trim()) expect(textOf(el)).toMatch(/사유에 보이는 글자를 적어 주세요/);
    }
    // 제품 이름 — 비우는 것은 된다 · 보이는 글자 없이 채우면 잠금
    H.slots = []; render(p);
    find(render(p), (e) => e.type === 'input' && e.props['aria-label'] === '사유')[0].props.onChange({ target: { value: '사유' } });
    find(render(p), (e) => e.type === 'input' && e.props['aria-label'] === '제품 이름')[0].props.onChange({ target: { value: '\u200b' } });
    const el = render(p);
    expect(btnOf(el).props.disabled).toBe(true);
    expect(textOf(el)).toMatch(/제품 이름에 보이는 글자가 없습니다/);
  });
  it('#7 400px — 두 입력 칸은 줄바꿈 묶음(격자 span 2 의 숨은 열 없음)', () => {
    const el = render(panel([row(1)]));
    const labels = find(el, (e) => e.type === 'label' && e.props.style?.flexDirection === 'column');
    expect(labels).toHaveLength(2);
    expect(labels.every((l) => l.props.style.gridColumn === undefined && typeof l.props.style.flex === 'string')).toBe(true);
  });
  it('#31 VM 이름은 하나씩 <bdi> 로 가두고 수 글은 다른 요소(RTL 제어 문자가 수를 뒤집지 않게)', () => {
    const el = render(panel([row(1, { name: '\u202Ertl-vm-01', vcenterName: 'AZ' }), row(2, { vcenterName: 'AZ' })]));
    const bdis = find(el, (e) => e.type === 'bdi').map(textOf);
    expect(bdis).toEqual(['\u202Ertl-vm-01', 'vm-2', 'AZ', ' — 지금 판정: 일반 VM(제품 정보 없음)']);
  });
  it('#28 VM id 가 다른 VM 을 가리킴(409 nature-vm-changed) — 서버 사유 그대로(거절) · 판 오름(목록을 다시 받는다)', async () => {
    const onDone = vi.fn();
    const p = panel([row(1)], { onDone });
    send.mockImplementation((path) => (path.endsWith('/preview') ? new Promise(() => {}) : Promise.resolve({ status: 409, data: { ok: false, code: 'nature-vm-changed', reason: '그 사이 VM 1대가 바뀌었습니다(같은 VM id 가 다른 VM 을 가리킵니다) — 아무것도 바꾸지 않았습니다.' } })));
    render(p);
    find(render(p), (e) => e.type === 'input' && e.props['aria-label'] === '사유')[0].props.onChange({ target: { value: '사유' } });
    btnOf(render(p)).props.onClick(); await flush(); await flush();
    const now = W.natureWritesNow();
    expect([now.notice.refused, now.version]).toEqual([true, 1]);
    expect(now.notice.text).toMatch(/같은 VM id 가 다른 VM 을 가리킵니다/);
    expect(onDone).not.toHaveBeenCalled();
  });
  it('화면이 보이던 OS 와 지금 OS 가 다름(409 nature-os-changed · 디버깅 3회차) — 서버 사유 그대로 · 판 오름(지금 OS 를 다시 받아 보인다)', async () => {
    const p = panel([row(1, { kind: 'centos', version: '7' })]);
    send.mockImplementation((path) => (path.endsWith('/preview') ? new Promise(() => {}) : Promise.resolve({ status: 409, data: { ok: false, code: 'nature-os-changed', reason: '그 사이 VM 1대의 OS 가 바뀌었습니다 — 아무것도 바꾸지 않았습니다.' } })));
    render(p);
    find(render(p), (e) => e.type === 'input' && e.props['aria-label'] === '사유')[0].props.onChange({ target: { value: '사유' } });
    btnOf(render(p)).props.onClick(); await flush(); await flush();
    expect(send.mock.calls.at(-1)[2].targets[0].expectOs).toBe('centos|7|');
    expect([W.natureWritesNow().notice.refused, W.natureWritesNow().version]).toEqual([true, 1]);
  });

});

describe('R1 디버깅 반복 1회차 — VM 목록', () => {
  const vms = (extra = {}) => ({ items: [{ vcenterId: 'vc-1', id: 'vc-1:1', name: 'vm-1', uuid: 'uu-1', nature: 'general', os: 'CentOS', status: 'ended' }], total: 1, counts: { all: 1 },
    kinds: [{ kind: 'windows-server', name: 'Windows Server', count: 3 }, { kind: 'photon', name: 'VMware Photon OS', count: 1 }], asOf: '2026-12-01', canDesignate: true, natureLimits: LIMITS, ...extra });
  const draw = () => { H.i = 0; const el = GuestOsActual({ scope: '' }); for (const f of H.effects.splice(0)) f(); return el; };
  it('#3 고른 종류가 선택지에서 빠져도 드롭다운이 그 종류를 보인다(0) — 걸러진 이유가 보이게', () => {
    H.slots = []; H.effects = []; H.tool = { loading: false, data: vms(), error: null };
    draw();
    const sel = find(draw(), (e) => e.props?.['aria-label'] === '실제 OS 종류')[0];
    sel.props.onChange({ target: { value: 'windows-server' } });
    H.tool = { loading: false, data: vms({ kinds: [{ kind: 'photon', name: 'VMware Photon OS', count: 1 }] }), error: null };
    draw();
    const el = draw();
    const s2 = find(el, (e) => e.props?.['aria-label'] === '실제 OS 종류')[0];
    expect(s2.props.value).toBe('windows-server');
    const opts = find(s2, (e) => e.type === 'option').map((o) => [o.props.value, textOf(o)]);
    expect(opts).toContainEqual(['windows-server', 'Windows Server (0)']);
  });
  it('#9 · #4 거절 사유는 칸이 닫혀도 남고(목록을 다시 받아 고른 줄이 잠김) · 스스로 닫으면(선택 풀기) 비운다', () => {
    H.slots = []; H.effects = []; H.tool = { loading: false, data: vms(), error: null };
    const el0 = draw();
    find(el0, (e) => e.type === 'input' && e.props.type === 'checkbox' && /vm-1 선택/.test(e.props['aria-label'] || ''))[0].props.onChange();
    find(draw(), (e) => e.type === 'button' && textOf(e) === '선택한 VM 성격 지정')[0].props.onClick();
    expect(find(draw(), (e) => e.type === NaturePanel)).toHaveLength(1);
    put({ ok: false, refused: true, text: '쓰기 범위 밖 vCenter 의 VM 이 들어 있습니다 — 아무것도 바꾸지 않았습니다.' });
    let el = draw();
    // 칸이 열려 있으면 알림은 칸 안의 단추 바로 아래에만(목록 위에 따로 그리면 400px 에서 화면 밖이었다 · 디버깅 3회차) — 칸을 그려 본다
    expect(textOf(el)).not.toContain('쓰기 범위 밖 vCenter 의 VM 이 들어 있습니다');
    const pn = find(el, (e) => e.type === NaturePanel)[0];
    { const keep = H.slots; H.slots = []; H.i = 0; expect(textOf(NaturePanel(pn.props))).toContain('쓰기 범위 밖 vCenter 의 VM 이 들어 있습니다'); H.slots = keep; H.effects = []; }
    // 목록을 다시 받아 그 줄이 쓰기 범위 밖(ro) — 고른 줄이 0 이 되어 칸이 닫힌다 · 사유는 남는다
    H.tool = { loading: false, data: vms({ items: [{ ...vms().items[0], ro: true }] }), error: null };
    draw(); el = draw();
    expect(find(el, (e) => e.type === NaturePanel)).toHaveLength(0);
    expect(textOf(el)).toContain('쓰기 범위 밖 vCenter 의 VM 이 들어 있습니다');
    // 다른 줄을 골랐다가 '선택 풀기' — 거절 알림을 비운다(#4)
    H.tool = { loading: false, data: vms(), error: null };
    draw();
    find(draw(), (e) => e.type === 'input' && e.props.type === 'checkbox' && /vm-1 선택/.test(e.props['aria-label'] || ''))[0].props.onChange();
    find(draw(), (e) => e.type === 'button' && textOf(e) === '선택 풀기')[0].props.onClick();
    expect(W.natureWritesNow().notice).toBe(null);
  });

  it('#27 못 읽음과 손상이 함께면 둘 다 그린다(Summary · 점검 카드 · VM 목록 · 지정 목록 한 벌)', () => {
    const both = T.natureFileBanners({ natureUnreadable: true, natureCorrupt: true });
    expect(both).toHaveLength(2);
    expect(both[0]).toBe(T.natureUnreadText({ natureUnreadable: true }));
    expect(both[1]).toBe(T.natureCorruptText({ natureCorrupt: true }));
    const list = T.natureFileBanners({ unreadable: true, neverRead: true, corrupt: true, dropped: 2 }, { list: true });
    expect(list).toHaveLength(3);
    expect(list[0]).toBe(T.natureListUnreadText({ neverRead: true }));
    expect(T.natureFileBanners({ natureUnreadable: true }, { list: true }), '목록 칸 이름이 아니면 목록 판정에 쓰지 않는다').toEqual([]);
    H.slots = []; H.effects = []; H.tool = { loading: false, data: vms({ natureUnreadable: true, natureCorrupt: true }), error: null };
    const t = textOf(draw());
    expect(t).toContain(T.natureUnreadText({})); expect(t).toContain(T.natureCorruptText({}));
  });
  it('#8 시스템 VM 을 일반 VM 으로 지정하면 지정한 성격을 말한다', () => {
    expect(T.natureText({ nature: 'system', manual: 'general', manualBy: 'kim', manualAt: Date.UTC(2026, 11, 1) })).toMatchObject({ badge: '시스템 VM', text: '일반 VM 으로 지정', manual: true });
    expect(T.natureText({ nature: 'system' })).toMatchObject({ badge: '시스템 VM', text: '', manual: false });
  });
  it('#10 · #17 범위 밖 문제 · 엣지에서 쓰지 않는 지정 파일을 말한다(수는 범위 안 것만 — 서버가 뺀다)', () => {
    expect(T.natureFileIssueText({ natureIssueElsewhere: true })).toEqual(['VM 성격 지정 파일에 이 계정 범위 밖의 고쳐야 할 항목이 있어 지금은 저장할 수 없습니다 — 전체 범위 관리자에게 파일을 고쳐 달라고 알리세요.']);
    expect(T.natureFileIssueText({ issueElsewhere: true })).toHaveLength(1);
    expect(T.natureFileIssueText({ natureEdgeIgnored: 5 })[0]).toMatch(/그 지정 5건은 판정에 쓰지 않습니다/);
    expect(T.natureFileIssueText({ edgeIgnored: '' })).toEqual([], '못 읽은 값은 0 도 수도 아니다');
  });
});

describe('R1 디버깅 반복 1회차 — 지정 목록', () => {
  it('#5 판이 바뀜(409) — 고른 것 모두 바뀌지 않았고 목록을 다시 받았다고 말한다(서버 원문 아님)', async () => {
    send.mockResolvedValue({ status: 409, data: { ok: false, code: 'nature-changed', reason: '그 사이 다른 사람이 1대의 지정을 바꿨습니다 — 목록을 다시 받은 뒤 다시 시도하세요.' } });
    const data = { ...LIST_BASE, rows: [lrow(1), lrow(2)], total: 2 };
    let el = listOf(data);
    for (const f of H.effects.splice(0)) f();
    H.i = 0; el = NatureList({ scope: '' });
    const all = find(el, (e) => e.type === 'input' && e.props['aria-label'] === '보이는 지정 모두 선택')[0];
    all.props.onChange({ target: { checked: true } });
    H.i = 0; el = NatureList({ scope: '' });
    find(el, (e) => e.type === 'button' && textOf(e) === '고른 것 다시 확인함')[0].props.onClick();
    await flush(); await flush();
    const t = W.natureWritesNow().notice.text;   // 알림 한 벌(지정 목록이 내려가도 남는다 — 디버깅 2회차)
    expect(t).toMatch(/그 사이 다른 사람이 지정을 바꿨습니다 — 고른 것 모두 아무것도 바꾸지 않았고 목록을 다시 받았습니다/);
    expect(t).not.toMatch(/다시 받은 뒤 다시 시도하세요/);
    expect(W.natureWritesNow().version).toBe(1);
  });
  it('#6 상태 정렬 열쇠는 심각도 순(다시 확인 · 정리 대상 · 확인 못 함 · 정상)', () => {
    const el = listOf({ ...LIST_BASE, rows: [lrow(1, { state: 'ok' }), lrow(2, { state: 'review', why: ['old'] }), lrow(3, { state: 'cleanup', why: ['sameAsAuto'] }), lrow(4, { state: 'unknown', present: null })], total: 4 });
    const keys = cellsOf(el).map((tds) => tds.at(-1).props['data-sort']);   // 상태 — 마지막 칸
    expect(keys).toEqual([3, 0, 1, 2]);
  });
  it('#11 고를 수 없는 계정에는 단추로 하라고 안내하지 않는다', () => {
    const ro = textOf(listOf({ ...LIST_BASE, canDesignate: false, rows: [lrow(1)], total: 1 }));
    expect(ro).not.toMatch(/고른 것 다시 확인함/);
    expect(ro).toMatch(/‘정리 대상’ 은 지워도 판정이 달라지지 않는 지정입니다/);
    expect(textOf(listOf({ ...LIST_BASE, rows: [lrow(1)], total: 1 }))).toMatch(/확인했으면 ‘고른 것 다시 확인함’ 으로 날짜를 새로 적고/);
  });
  it('#21 3천 건이면 300줄만 그리고 모두 보기 단추', () => {
    const rows = Array.from({ length: 301 }, (_, i) => lrow(i));
    const el = listOf({ ...LIST_BASE, rows, total: 301 });
    const tbl = find(el, (e) => e.props?.minWidth === 980)[0];
    expect(tbl.props.limit).toBe(300);
    expect(find(el, (e) => e.type === 'button' && textOf(e) === '모두 보기(301)')).toHaveLength(1);
    expect(find(listOf({ ...LIST_BASE, rows: rows.slice(0, 300), total: 300 }), (e) => e.type === 'button' && /^모두 보기/.test(textOf(e)))).toHaveLength(0);
  });
  it('시안 ② — 지정한 성격 두 칸은 성격별 전체(합 = 전체 · 1회차의 \'바꾼 지정만\' 은 시안 임의 변경이라 되돌림)', () => {
    const rows = [lrow(1, { nature: 'appliance', auto: 'general' }), lrow(2, { nature: 'general', auto: 'appliance' }), lrow(3, { nature: 'general', auto: 'general', state: 'cleanup', why: ['sameAsAuto'] }),
      lrow(4, { nature: 'appliance', auto: null, state: 'cleanup', why: ['missing'], present: false }), lrow(5, { nature: 'appliance', auto: 'appliance', state: 'cleanup', why: ['sameAsAuto'], autoProduct: { name: 'LB', version: '3' } })];
    const k = T.natureKpis(rows);
    expect([k.appliance, k.general, k.appliance + k.general, k.sameAsAuto, k.missing]).toEqual([3, 2, 5, 2, 1]);
    // '제품 정보가 생김' 은 지정할 때 제품 정보가 없던 VM 만(서버 productNew — 디버깅 3회차: 지정 전부터 있던 제품에도 '생김' 이라 했다)
    expect(textOf(listOf({ ...LIST_BASE, rows, total: 5 }))).not.toContain('제품 정보가 생김');
    expect(textOf(listOf({ ...LIST_BASE, rows: [{ ...rows[4], productNew: true }], total: 1 }))).toContain('LB 3 — 제품 정보가 생김');
    const el = listOf({ ...LIST_BASE, rows, total: 5 });
    expect(find(el, (e) => e.props?.label === '어플라이언스로 지정')[0].props.meta).toBe('지원 상태 경고에서 뺀 VM');
    expect(find(el, (e) => e.props?.label === '일반 VM 으로 지정')[0].props.meta).toBe('지원 상태 경고에 다시 넣은 VM', '시안 글 그대로');
  });

});

// ───────────── 디버깅 반복 2회차(2026-12-23) — 화면 쪽 확정 결함 고정 ─────────────
describe('R2 디버깅 반복 2회차 — 쓰기 판 · 보기 전환', () => {
  const vms2 = (extra = {}) => ({ items: [{ vcenterId: 'vc-1', id: 'vc-1:1', name: 'vm-1', uuid: 'uu-1', nature: 'general', os: 'CentOS', status: 'ended' }, { vcenterId: 'vc-1', id: 'vc-1:2', name: 'vm-2', uuid: 'uu-2', nature: 'general', os: 'CentOS', status: 'ended' }],
    total: 2, counts: { all: 2 }, kinds: [], asOf: '2026-12-01', canDesignate: true, natureLimits: LIMITS, ...extra });
  const draw = (props = { scope: '' }) => { H.i = 0; const el = GuestOsActual(props); for (const f of H.effects.splice(0)) f(); return el; };
  it('#6 지정 목록 — 쓰기 뒤 이 판의 목록이 오기 전에는 고르기 · 단추를 잠근다(옛 판으로 다시 보내지 않게)', () => {
    const data = { ...LIST_BASE, rows: [lrow(1), lrow(2)], total: 2 };
    let el = listOf(data); for (const f of H.effects.splice(0)) f();
    H.i = 0; el = NatureList({ scope: '' });
    expect(find(el, (e) => e.type === 'input' && e.props.type === 'checkbox').every((c) => !c.props.disabled)).toBe(true);
    // 쓰기(판 오름) — 새 판의 목록을 받는 중(useTool 은 새 열쇠면 data 가 없다)
    put({ ok: true, text: '1대의 확인 날짜를 새로 적었습니다.' });
    H.tool = { loading: true, data: undefined, error: null };
    H.i = 0; el = NatureList({ scope: '' });
    expect(find(el, (e) => e.type === 'input' && e.props.type === 'checkbox').every((c) => c.props.disabled)).toBe(true);
    expect(find(el, (e) => e.type === 'button' && /고른 것/.test(textOf(e))).every((b) => b.props.disabled)).toBe(true);
    expect(textOf(el)).toContain('최신 목록을 다시 받는 중입니다');
    // 다시 받기가 실패하면 풀린다(옛 판이면 서버가 409 로 막는다)
    H.tool = { loading: false, data: undefined, error: 'HTTP 502' };
    H.i = 0; el = NatureList({ scope: '' });
    expect(find(el, (e) => e.type === 'input' && e.props.type === 'checkbox').every((c) => !c.props.disabled)).toBe(true);
  });
  it('#10 · #7 \'수동 지정\' 보기를 오가면 고른 줄 · 지정 칸을 비운다(돌아와서 옛 목록으로 칸이 다시 열리지 않게)', () => {
    H.slots = []; H.effects = []; H.tool = { loading: false, data: vms2(), error: null };
    const el0 = draw();
    find(el0, (e) => e.type === 'input' && e.props.type === 'checkbox' && /vm-1 선택/.test(e.props['aria-label'] || ''))[0].props.onChange();
    find(draw(), (e) => e.type === 'button' && textOf(e) === '선택한 VM 성격 지정')[0].props.onClick();
    expect(find(draw(), (e) => e.type === NaturePanel)).toHaveLength(1);
    // '수동 지정' 보기 → 다시 '전체'(주소 · 칩이 chip0 으로 바꾼다)
    draw({ scope: '', chip0: 'manual' }); draw({ scope: '', chip0: 'manual' });
    draw({ scope: '', chip0: 'all' }); draw({ scope: '', chip0: 'all' });
    expect(find(draw(), (e) => e.type === NaturePanel)).toHaveLength(0);
  });
  it('#22 VM 목록 머리 체크박스는 보이는 줄만(시안 \'보이는 VM 모두 선택\') — 표가 그린 줄(onOrder) 밖은 고르지 않는다', () => {
    H.slots = []; H.effects = []; H.tool = { loading: false, data: vms2(), error: null };
    const el0 = draw();
    const tbl = find(el0, (e) => typeof e.props?.onOrder === 'function')[0];
    tbl.props.onOrder(['vc-1:2']);   // 표가 그린 줄 — vm-2 만(정렬 · 상한 뒤)
    const head = find(draw(), (e) => e.type === 'input' && e.props['aria-label'] === '보이는 VM 모두 선택')[0];
    head.props.onChange({ target: { checked: true } });
    const el = draw();
    const boxes = find(el, (e) => e.type === 'input' && e.props.type === 'checkbox' && / 선택/.test(e.props['aria-label'] || '') && e.props['aria-label'] !== '보이는 VM 모두 선택');
    expect(boxes.map((b) => [b.props['aria-label'], b.props.checked])).toEqual([['vm-1 선택', false], ['vm-2 선택', true]]);
  });
  it('#21 지정 목록 — 보이는 지정만 고르고 · 한 번에 바꿀 수(batchMax)를 넘으면 단추를 잠그고 이유를 말한다', () => {
    const rows = [lrow(1), lrow(2), lrow(3)];
    let el = listOf({ ...LIST_BASE, batchMax: 2, rows, total: 3 }); for (const f of H.effects.splice(0)) f();
    H.i = 0; el = NatureList({ scope: '' });
    find(el, (e) => typeof e.props?.onOrder === 'function')[0].props.onOrder(['vc-1\nuu-1', 'vc-1\nuu-2']);
    H.i = 0; el = NatureList({ scope: '' });
    find(el, (e) => e.type === 'input' && e.props['aria-label'] === '보이는 지정 모두 선택')[0].props.onChange({ target: { checked: true } });
    H.i = 0; el = NatureList({ scope: '' });
    expect(textOf(el)).toContain('2건 선택');
    // 셋째 줄도 직접 고르면 3건 — 상한 2 를 넘는다
    find(el, (e) => e.type === 'input' && e.props['aria-label'] === 'vm-3 선택')[0].props.onChange();
    H.i = 0; el = NatureList({ scope: '' });
    expect(textOf(el)).toContain('한 번에 2건까지 바꿀 수 있습니다');
    expect(find(el, (e) => e.type === 'button' && /고른 것/.test(textOf(e))).every((b) => b.props.disabled)).toBe(true);
  });
});

describe('R2 디버깅 반복 2회차 — 표시 · 문구', () => {
  it('#24 VM 목록 성격 칸 아래 줄 조각을 따로 가둔다(제품 정보의 방향 제어 문자가 지정자 · 날짜를 뒤집지 않게)', () => {
    const vmsX = { items: [{ vcenterId: 'vc-1', id: 'vc-1:1', name: 'vm-1', uuid: 'uu-1', nature: 'general', manual: 'general', auto: 'appliance', autoProduct: { vendor: '\u202eEvil', name: 'P', version: '1' }, manualBy: 'kim', manualAt: Date.UTC(2026, 11, 1), os: 'CentOS', status: 'ended' }], total: 1, counts: { all: 1 }, kinds: [], asOf: '2026-12-01', canDesignate: false };
    H.slots = []; H.i = 0; H.tool = { loading: false, data: vmsX, error: null };
    const el = GuestOsActual({ scope: '' });
    const bdis = find(el, (e) => e.type === 'bdi').map(textOf);
    expect(bdis.some((t) => t.startsWith('자동 판정은 어플라이언스(\u202eEvil'))).toBe(true);
    expect(bdis).toEqual(expect.arrayContaining(['kim', '2026-12-01']));   // 지정자 · 날짜도 따로
  });
  it('#25 · #23 지정 목록 — 지정자 이름은 칸 안에서 줄을 바꾸고 사유 · 제품 · 지정자를 가둔다', () => {
    const el = listOf({ ...LIST_BASE, rows: [lrow(1, { by: 'L' + 'x'.repeat(62) + 'z', reason: '\u202e사유', product: '\u202e제품' })], total: 1 });
    const byCell = find(el, (e) => e.type === 'td' && e.props['data-sort'] === 1 && /Lx+z/.test(textOf(e)))[0];
    expect(byCell.props.style.whiteSpace).not.toBe('nowrap');
    expect(byCell.props.style.overflowWrap).toBe('anywhere');
    const bdis = find(el, (e) => e.type === 'bdi').map(textOf);
    expect(bdis).toEqual(expect.arrayContaining(['\u202e사유', '\u202e제품', 'L' + 'x'.repeat(62) + 'z']));
  });
  it('#26 \'모두 보기\' 단추는 44px(두 목록)', () => {
    const rows = Array.from({ length: 301 }, (_, i) => lrow(i));
    const b1 = find(listOf({ ...LIST_BASE, rows, total: 301 }), (e) => e.type === 'button' && /^모두 보기/.test(textOf(e)))[0];
    expect(b1.props.style.minHeight).toBe(44);
    const items = Array.from({ length: 301 }, (_, i) => ({ vcenterId: 'vc-1', id: `vc-1:${i}`, name: `vm-${i}`, uuid: `uu-${i}`, nature: 'general', os: 'CentOS', status: 'ended' }));
    H.slots = []; H.i = 0; H.tool = { loading: false, data: { items, total: 301, counts: { all: 301 }, kinds: [], asOf: '2026-12-01' }, error: null };
    const b2 = find(GuestOsActual({ scope: '' }), (e) => e.type === 'button' && /^모두 보기/.test(textOf(e)))[0];
    expect(b2.props.style.minHeight).toBe(44);
  });
  it('#30 미리 보기 글은 한글 낱말을 음절 사이에서 끊지 않는다(keep-all)', () => {
    const el = render({ rows: [row(1)], limits: LIMITS, blocked: '', resync: false, view: 'vms|', onDone() {}, onCancel() {} });
    const span = find(el, (e) => e.type === 'span' && e.props.style?.flex === '1 1 320px')[0];
    expect([span.props.style.wordBreak, span.props.style.overflowWrap]).toEqual(['keep-all', 'anywhere']);
  });
  it('#13 저장소를 못 읽는 동안 지정 목록에 배너 · \'OS 가 바뀜\' 수는 모름(\'—\')', () => {
    const el = listOf({ ...LIST_BASE, storeUnavailable: true, rows: [lrow(1, { state: 'unknown', osChangeUnread: true })], total: 1 });
    expect(textOf(el)).toContain(T.NATURE_STORE_DOWN_TEXT);
    expect(find(el, (e) => e.props?.label === '다시 확인')[0].props.meta).toMatch(/^지정한 뒤 OS 가 바뀜 — · /);
    const ok = listOf({ ...LIST_BASE, rows: [lrow(1)], total: 1 });
    expect(textOf(ok)).not.toContain(T.NATURE_STORE_DOWN_TEXT);
  });
  it('#2 · #35 · #38 엣지 — 쓰지 않는 파일은 그 사실만(읽을 수 없는 파일도) · 판정 · 저장을 말하는 배너는 서버가 싣지 않는다', () => {
    expect(T.natureFileBanners({ natureEdgeFileUnreadable: true })).toEqual(['이 엣지 포탈에 VM 성격 지정 파일(vm-nature-manual.json)이 있지만 판정에 쓰지 않습니다(읽을 수 없는 파일) — 지정은 중앙 포탈에서 합니다(필요 없으면 파일을 지워도 됩니다).']);
    expect(T.natureFileBanners({ edgeFileUnreadable: true }, { list: true })).toHaveLength(1);
    expect(T.natureFileBanners({ natureEdgeIgnored: 3, natureEdgeFileUnreadable: true })).toHaveLength(1);
  });
  it('#18 지정 · 확인 시각이 미래인 지정은 그 사실을 말한다', () => {
    expect(T.natureWhyText({ why: ['futureAt'], present: true })).toEqual(['지정 · 확인 시각이 서버 시계보다 미래 — 서버 시계를 확인하세요(그동안 기한 · OS 바뀜을 판정하지 못함)']);
  });
});

describe('시안대로(사용자 결정 2026-12-23 — 15군데) — 지정 칸 · VM 목록', () => {
  it('성격 필터에 \'수동 지정만\' · 제품 이름 라벨 \'(선택)\' · 안내 글(시안 ① 문장)', () => {
    const vms = { items: [], total: 0, counts: { all: 0 }, kinds: [], asOf: '2026-12-01', canDesignate: true, natureLimits: LIMITS };
    H.slots = []; H.i = 0; H.tool = { loading: false, data: vms, error: null };
    const el = GuestOsActual({ scope: '' });
    const sel = find(el, (e) => e.props?.['aria-label'] === '성격')[0];
    expect(find(sel, (e) => e.type === 'option').map((o) => [o.props.value, textOf(o)])).toContainEqual(['manual', '수동 지정만']);
    expect(textOf(el)).toContain('지정은 저장하는 즉시 이 목록 · Summary · 점검 카드에 반영됩니다. 확인 안 된 VM');
    expect(textOf(el)).toContain('보여 줍니다. 어플라이언스는 vCenter 의 제품 정보로 자동 판정합니다.');
    H.slots = [];
    const p = render({ rows: [row(1)], limits: LIMITS, blocked: '', resync: false, view: 'vms|', onDone() {}, onCancel() {} });
    expect(textOf(p)).toContain('제품 이름 (선택)'); expect(textOf(p)).not.toContain('어플라이언스일 때');
    expect(textOf(p)).toContain('(필수 — 감사 기록에 남습니다)');
  });
  it('400px(시안 ④) — 단추 \'성격 지정\' · 짧은 설명 · \'사유 (필수)\' · 미리 보기에 Summary 문장 없음', async () => {
    const orig = globalThis.window;
    globalThis.window = { ...(orig || {}), matchMedia: (q) => ({ matches: q === '(max-width: 480px)', addEventListener() {}, removeEventListener() {} }) };
    try {
      const vms = { items: [], total: 0, counts: { all: 0 }, kinds: [], asOf: '2026-12-01', canDesignate: true, natureLimits: LIMITS };
      H.slots = []; H.i = 0; H.tool = { loading: false, data: vms, error: null };
      const bar = find(GuestOsActual({ scope: '' }), (e) => e.type === 'button' && textOf(e) === '성격 지정');
      expect(bar).toHaveLength(1);
      // 단추 줄은 한 줄을 다 쓴다 — 왼쪽 'N대 선택' · 오른쪽 단추 둘
      H.slots = []; H.i = 0;
      const line = find(GuestOsActual({ scope: '' }), (e) => e.type === 'span' && /^0대 선택선택 풀기성격 지정$/.test(textOf(e)))[0];
      expect([line.props.style.flex, line.props.style.marginLeft]).toEqual(['1 1 100%', undefined]);
      expect(find(line, (e) => e.type === 'button').map((e) => e.props.style.marginLeft)).toEqual(['auto', undefined]);
      H.slots = [];
      send.mockResolvedValue({ status: 200, data: { ok: true, before: { ended: 2, appliance: 0 }, after: { ended: 0, appliance: 2 }, out: { ended: 2 }, in: {} } });
      const props = { rows: [row(1), row(2)], limits: LIMITS, blocked: '', resync: false, view: 'vms|', onDone() {}, onCancel() {} };
      render(props); vi.advanceTimersByTime(400); await flush();
      const el = render(props); const t = textOf(el);
      // 지정 칸의 단추 둘이 한 줄을 채운다(취소 1 : 지정 2) · 안쪽 여백 12
      expect(find(el, (e) => e.type === 'button').slice(-2).map((e) => e.props.style.flex)).toEqual(['1 1 100px', '2 1 180px']);
      expect([el.props.style.padding, el.props.style.gap]).toEqual([12, 12]);
      expect(t).toContain('지원 상태 경고에 다시 넣음'); expect(t).toContain('(필수)'); expect(t).not.toContain('감사 기록에 남습니다');
      expect(t).toContain('지정하면 지원 상태 경고에서 2대가 빠집니다 — 지원 종료 2.'); expect(t).not.toContain('Summary 의 어플라이언스');
    } finally { if (orig === undefined) delete globalThis.window; else globalThis.window = orig; }
  });
});

// ───────────── 디버깅 반복 3회차(2026-12-23) — 화면 쪽 확정 결함 고정 ─────────────
const VM = (i, extra = {}) => ({ vcenterId: 'vc-1', id: `vc-1:${i}`, name: `vm-${i}`, uuid: `uu-${i}`, nature: 'general', os: 'CentOS', kind: 'centos', version: '7', status: 'ended', ...extra });
const VMS = (extra = {}) => ({ items: [VM(1), VM(2)], total: 2, counts: { all: 2 }, kinds: [], asOf: '2026-12-01', canDesignate: true, natureLimits: LIMITS, ...extra });
const tool = (data, x = {}) => { H.tool = { loading: false, data, error: null, ...x }; };
const drawVms = (props = { scope: '' }) => { H.i = 0; const el = GuestOsActual(props); for (const f of H.effects.splice(0)) f(); return el; };
const drawList = (props = { scope: '' }) => { H.i = 0; const el = NatureList(props); for (const f of H.effects.splice(0)) f(); return el; };
const boxOf = (el, name) => find(el, (e) => e.type === 'input' && e.props.type === 'checkbox' && e.props['aria-label'] === name)[0];
const btn = (el, t) => find(el, (e) => e.type === 'button' && textOf(e) === t)[0];
const notices = (el) => find(el, (e) => e.type === NatureNotice);
const openPanel = () => { boxOf(drawVms(), 'vm-1 선택').props.onChange(); btn(drawVms(), '선택한 VM 성격 지정').props.onClick(); return drawVms(); };
const later = () => { let done; const p = new Promise((r) => { done = r; }); return { p, done }; };

describe('R3 디버깅 반복 3회차 — 지정 칸을 연 동안의 고르기(시안 ① · ④ — 체크박스 · 단추가 살아 있다)', () => {
  beforeEach(() => { H.slots = []; H.effects = []; tool(VMS()); });
  const panels = (el) => find(el, (e) => e.type === NaturePanel);
  it('칸을 연 채로 줄을 더 고르고 뺀다 — 칸은 고른 줄을 따라간다(칸을 다시 만들지 않아 적은 글이 남는다)', () => {
    const el = openPanel();
    expect([boxOf(el, 'vm-2 선택').props.disabled, boxOf(el, '보이는 VM 모두 선택').props.disabled, btn(el, '선택한 VM 성격 지정').props.disabled]).toEqual([false, false, false]);
    boxOf(el, 'vm-2 선택').props.onChange();
    const two = panels(drawVms())[0];
    expect([panels(el)[0].props.rows.map((r) => r.id), two.props.rows.map((r) => r.id), panels(el)[0].key, two.key]).toEqual([['vc-1:1'], ['vc-1:1', 'vc-1:2'], null, null]);
    boxOf(drawVms(), 'vm-1 선택').props.onChange();
    expect(panels(drawVms())[0].props.rows.map((r) => r.id)).toEqual(['vc-1:2']);
  });
  it('마지막 줄까지 빼면 칸을 스스로 닫은 것과 같다 — 지난 거절 알림도 비운다(한 줄씩 · 머리 체크박스)', () => {
    openPanel(); put({ ok: false, refused: true, text: '쓰기 범위 밖' }, { bump: false });
    boxOf(drawVms(), 'vm-2 선택').props.onChange(); boxOf(drawVms(), 'vm-1 선택').props.onChange();
    expect([panels(drawVms()).length, W.natureWritesNow().notice?.text]).toEqual([1, '쓰기 범위 밖'], '남은 줄이 있으면 그대로');
    boxOf(drawVms(), 'vm-2 선택').props.onChange();
    expect([panels(drawVms()).length, W.natureWritesNow().notice]).toEqual([0, null]);
    boxOf(drawVms(), 'vm-1 선택').props.onChange();
    expect(panels(drawVms())).toHaveLength(0, '다시 골라도 칸이 저절로 열리지 않는다');
    btn(drawVms(), '선택한 VM 성격 지정').props.onClick(); put({ ok: false, refused: true, text: '또 거절' }, { bump: false });
    boxOf(drawVms(), '보이는 VM 모두 선택').props.onChange({ target: { checked: false } });
    expect([panels(drawVms()).length, W.natureWritesNow().notice]).toEqual([0, null]);
  });
  it('칸을 연 채 단추를 다시 누르면 고른 성격으로 초점을 옮긴다 — 적던 칸 · 거절 알림은 그대로 · 새로 열 때는 옮기지 않는다', () => {
    openPanel(); put({ ok: false, refused: true, text: '쓰기 범위 밖' }, { bump: false });
    expect(panels(drawVms())[0].props.focusTick).toBe(0);
    btn(drawVms(), '선택한 VM 성격 지정').props.onClick();
    expect([panels(drawVms())[0].props.focusTick, W.natureWritesNow().notice?.text]).toEqual([1, '쓰기 범위 밖']);
    W.refetchNatureLists(); tool(undefined, { loading: true });   // 다시 받는 중에도(칸이 열려 있으면) 단추는 살아 있다
    drawVms(); expect(btn(drawVms(), '선택한 VM 성격 지정').props.disabled).toBe(false);
    tool(VMS()); btn(drawVms(), '선택 풀기').props.onClick(); boxOf(drawVms(), 'vm-1 선택').props.onChange(); btn(drawVms(), '선택한 VM 성격 지정').props.onClick();
    expect(panels(drawVms())[0].props.focusTick).toBe(0);
    // 칸 안 — 고른 성격 하나에만 초점을 옮긴다
    const props = { rows: [row(1)], limits: LIMITS, blocked: '', resync: false, view: 'v', onDone() {}, onCancel() {} };
    H.slots = []; H.effects = []; H.i = 0; const radios = find(NaturePanel(props), (e) => e.type === 'input' && e.props.type === 'radio');
    expect(radios.map((e) => [e.props.checked, !!e.ref])).toEqual([[true, true], [false, false], [false, false]]);
    const focus = vi.fn(); radios[0].ref.current = { focus };   // 효과가 돌기 전에 자리를 채운다 — 처음 열 때의 효과까지 본다
    for (const f of H.effects.splice(0)) f();
    expect(focus).toHaveBeenCalledTimes(0, '새로 연 칸은 초점을 가져가지 않는다');
    render({ ...props, focusTick: 1 }); render({ ...props, focusTick: 1 }); expect(focus).toHaveBeenCalledTimes(1);
    render({ ...props, focusTick: 2 }); expect(focus).toHaveBeenCalledTimes(2);
  });
  it('다시 받은 목록에 고른 VM 이 없으면 칸을 닫고 고른 것을 비운다 — 다른 줄을 고를 수 있다(예전: 칸은 안 보이는데 모든 체크박스가 잠긴 채)', () => {
    expect(panels(openPanel())).toHaveLength(1);
    tool(VMS({ items: [VM(1, { ro: true }), VM(2)] }));
    expect(boxOf(drawVms(), 'vm-2 선택').props.disabled).toBe(false, '켜짐 표지가 남아 있어도 잠그지 않는다');
    const el = drawVms();
    expect(find(el, (e) => e.type === NaturePanel)).toHaveLength(0);
    expect(boxOf(el, 'vm-2 선택').props.disabled).toBe(false);
    expect(boxOf(el, '보이는 VM 모두 선택').props.disabled).toBe(false);
    // 그 줄이 다시 고를 수 있게 되어도 칸이 저절로 다시 열리지 않는다
    tool(VMS()); drawVms(); const back = drawVms();
    expect([boxOf(back, 'vm-1 선택').props.checked, find(back, (e) => e.type === NaturePanel).length]).toEqual([false, 0]);
  });
  it('쓰기 뒤 다시 받는 중(목록이 아직 옛것) · 다시 받기 실패에는 칸을 닫지 않는다', () => {
    openPanel();
    W.refetchNatureLists(); tool(undefined, { loading: true });
    drawVms(); expect(find(drawVms(), (e) => e.type === NaturePanel)[0].props.resync).toBe(true);
    tool(undefined, { error: 'HTTP 502' });
    drawVms(); const p = find(drawVms(), (e) => e.type === NaturePanel)[0];
    expect(p.props.resync).toBe(false);
  });
});

describe('R3 — 진행 중인 쓰기는 두 화면이 함께 안다(natureWrites.pending)', () => {
  it('저장하는 동안 보기를 오가도 잠겨 있고 이유를 말한다 · 같은 저장을 두 번 보내지 않는다', async () => {
    const w = later();
    send.mockImplementation((path) => (path.endsWith('/preview') ? new Promise(() => {}) : w.p));
    H.slots = []; H.effects = []; tool({ ...LIST_BASE, rows: [lrow(1), lrow(2)], total: 2 });
    drawList(); boxOf(drawList(), 'vm-1 선택').props.onChange();
    btn(drawList(), '고른 것 다시 확인함').props.onClick();
    expect(btn(drawList(), '적는 중…').props.disabled).toBe(true);
    btn(drawList(), '적는 중…').props.onClick();   // 잠긴 단추의 처리기를 억지로 불러도
    await flush();
    expect(send.mock.calls.filter((c) => /\/review$/.test(c[0]))).toHaveLength(1);
    // 목록이 내려갔다가 다시 그려져도(보기 전환) 잠겨 있다
    H.slots = []; H.effects = []; drawList(); const again = drawList();
    expect([boxOf(again, 'vm-2 선택').props.disabled, btn(again, '적는 중…').props.disabled, btn(again, '고른 것 자동 판정으로 되돌리기').props.disabled]).toEqual([true, true, true]);
    // VM 목록에서도 — 이유를 말한다
    H.slots = []; H.effects = []; tool(VMS()); drawVms(); const v = drawVms();
    expect(textOf(v)).toContain('확인 날짜를 적는 중입니다');
    expect([boxOf(v, 'vm-1 선택').props.disabled, boxOf(v, '보이는 VM 모두 선택').props.disabled, btn(v, '선택한 VM 성격 지정').props.disabled]).toEqual([true, true, true]);
    w.done({ status: 200, data: { ok: true, changed: 1 } }); await flush(); await flush();
    const after = drawVms();
    expect([W.natureWritesNow().pending, boxOf(after, 'vm-1 선택').props.disabled]).toEqual([null, false]);
    expect(textOf(after)).toContain('1대의 확인 날짜를 새로 적었습니다.');
  });
  it('되돌리는 중 — 지정 목록을 다시 그려도 확인 줄 없이 이유를 말한다', () => {
    H.slots = []; H.effects = []; tool({ ...LIST_BASE, rows: [lrow(1)], total: 1 });
    W.beginNatureWrite('revert'); drawList(); const el = drawList();
    expect(textOf(el)).toContain('지정을 되돌리는 중입니다');
    expect(btn(el, '고른 것 다시 확인함').props.disabled).toBe(true);
  });
  it('저장이 끝나기 전에 칸이 내려가면 그 뒤 새로 고른 줄을 건드리지 않는다(onDone 을 부르지 않는다)', async () => {
    const w = later(); const onDone = vi.fn();
    send.mockImplementation((path) => (path.endsWith('/preview') ? new Promise(() => {}) : w.p));
    const props = { rows: [row(1)], limits: LIMITS, blocked: '', resync: false, view: 'vms|', onDone, onCancel() {} };
    H.slots = []; render(props);
    find(render(props), (e) => e.type === 'input' && e.props['aria-label'] === '사유')[0].props.onChange({ target: { value: '사유' } });
    btn(render(props), '1대를 어플라이언스로 지정').props.onClick();
    for (const s of H.slots) if (typeof s.v?.clean === 'function') s.v.clean();   // 칸이 내려감(효과 정리)
    w.done({ status: 200, data: { ok: true, changed: 1 } }); await flush(); await flush();
    expect(onDone).not.toHaveBeenCalled();
    expect(W.natureWritesNow().notice.text).toBe('1대를 어플라이언스로 지정했습니다.');
  });
  it('지정 칸의 저장 단추 — 저장하는 중 · 다른 화면의 쓰기 · 파일이 저장을 막는 동안 · 다시 받는 동안 잠그고 까닭을 말한다', () => {
    const base = { rows: [row(1)], limits: LIMITS, blocked: '', resync: false, view: 'v', onDone() {}, onCancel() {} };
    H.slots = []; render(base);
    find(render(base), (e) => e.type === 'input' && e.props['aria-label'] === '사유')[0].props.onChange({ target: { value: '사유' } });
    const last2 = (p) => { const el = render(p); return [...find(el, (e) => e.type === 'button').slice(-2).map((e) => [textOf(e), !!e.props.disabled]), textOf(el)]; };
    expect(last2(base).slice(0, 2)).toEqual([['취소', false], ['1대를 어플라이언스로 지정', false]]);
    const blocked = T_BLOCK({ natureUnreadable: true });
    let [cancel, save, t] = last2({ ...base, blocked });
    expect([cancel[1], save[1]]).toEqual([false, true]); expect(t).toContain(blocked);
    [cancel, save, t] = last2({ ...base, resync: true });
    expect([cancel[1], save[1]]).toEqual([false, true]); expect(t).toContain('최신 목록을 다시 받는 중입니다');
    const tk = W.beginNatureWrite('review');
    [cancel, save, t] = last2(base);
    expect([cancel[1], save[1]]).toEqual([true, true]); expect(t).toContain('확인 날짜를 적는 중입니다');
    W.finishNatureWrite(tk, null, { bump: false }); W.beginNatureWrite('set');
    [cancel, save] = last2(base);
    expect([cancel, save]).toEqual([['취소', true], ['저장하는 중…', true]]);
  });
  it('다른 사람이 로그인하면 앞사람의 알림 · 진행 중이 보이지 않는다', async () => {
    const { setCurrentUser } = await import('../../api.js');
    try {
      setCurrentUser({ username: 'kim' });
      const tk = W.beginNatureWrite('set');
      expect(W.beginNatureWrite('review')).toBe(null, '끝나기 전에는 또 시작하지 않는다');
      setCurrentUser({ username: 'lee' });
      expect(W.natureWritesNow()).toMatchObject({ pending: null, notice: null });
      W.finishNatureWrite(tk, { ok: false, refused: true, text: 'kim 의 거절' });
      expect(W.natureWritesNow().notice).toBe(null);
      setCurrentUser({ username: 'kim' });
      expect([W.natureWritesNow().notice.text, W.natureWritesNow().pending]).toEqual(['kim 의 거절', null]);
    } finally { setCurrentUser(null); }
  });
});

describe('R3 — 도구를 떠날 때', () => {
  it('그 사람의 알림만 비운다 — 로그아웃으로 내려가 로그인 이름이 이미 없어도(그릴 때의 이름)', async () => {
    const { setCurrentUser } = await import('../../api.js');
    try {
      setCurrentUser({ username: 'kim' }); put({ ok: true, text: 'kim 의 결과' }, { bump: false });
      H.slots = []; H.i = 0; H.effects = []; W.useClearNatureNoticeOnLeave(); for (const f of H.effects.splice(0)) f();
      expect(W.natureWritesNow().notice.text).toBe('kim 의 결과', '떠나기 전에는 남는다');
      setCurrentUser(null);
      for (const s of H.slots) if (typeof s.v?.clean === 'function') s.v.clean();
      setCurrentUser({ username: 'kim' });
      expect(W.natureWritesNow().notice).toBe(null);
    } finally { setCurrentUser(null); }
  });
});

describe('R3 — 알림은 누른 단추 바로 아래 · 처음 보는 알림만 화면 안으로', () => {
  it('지정 칸이 열려 있으면 칸 안에만 · 닫혀 있으면 단추 줄 아래 하나 · 보기 이름을 함께 준다', () => {
    H.slots = []; H.effects = []; tool(VMS());
    expect(notices(drawVms({ scope: 'vc-1' })).map((e) => e.props.view)).toEqual(['vms|vc-1']);
    H.slots = []; const el = openPanel();
    expect(notices(el)).toHaveLength(0);
    expect(find(el, (e) => e.type === NaturePanel)[0].props.view).toBe('vms|');
    H.slots = []; H.effects = []; tool({ ...LIST_BASE, rows: [lrow(1)], total: 1 });
    expect(notices(drawList({ scope: 'vc-1' })).map((e) => e.props.view)).toEqual(['list|vc-1']);
  });
  it('scrollIntoView — 새 알림 · 같은 보기에서 자리를 옮긴 알림만(보기를 오간 것으로는 튀지 않는다)', () => {
    const spy = vi.fn();
    const mount = (notice, view) => { H.slots = [{ v: { current: { scrollIntoView: spy } } }]; H.effects = []; H.i = 0; NatureNotice({ notice, view }); for (const f of H.effects.splice(0)) f(); };
    const a = { id: 101, ok: false, text: 'x' };
    mount(a, 'vms|'); expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith({ block: 'nearest' });
    mount(a, 'vms|'); expect(spy).toHaveBeenCalledTimes(2, '칸이 닫혀 단추 줄 아래로 옮긴 것');
    mount(a, 'list|'); mount(a, 'vms|'); expect(spy).toHaveBeenCalledTimes(2, '보기만 오갔다');
    mount({ ...a, id: 102 }, 'vms|'); expect(spy).toHaveBeenCalledTimes(3);
    mount(null, 'vms|'); expect(spy).toHaveBeenCalledTimes(3);
    // 고정된 머리줄 · 상태바에 가리지 않을 여백 · 거절은 alert
    H.slots = []; H.i = 0; const el = NatureNotice({ notice: a, view: 'v' });
    expect([el.props.role, el.props.style.scrollMarginTop, el.props.style.scrollMarginBottom]).toEqual(['alert', 'calc(var(--topbar-h, 56px) + 8px)', 'calc(var(--statusbar-h, 34px) + 8px)']);
    H.effects = [];
  });
});

describe('R3 — 지정 목록', () => {
  const start = (data) => { H.slots = []; H.effects = []; tool({ ...LIST_BASE, ...data }); drawList(); return drawList(); };
  it('되돌리기 확인 줄 — 실패하면 닫히고 고른 것은 남는다 · 고른 지정이 새 목록에 없으면 닫힌다', async () => {
    send.mockResolvedValue({ status: 403, data: { ok: false, reason: '쓰기 범위 밖 vCenter 의 지정이 들어 있습니다 — 아무것도 바꾸지 않았습니다.' } });
    boxOf(start({ rows: [lrow(1), lrow(2)], total: 2 }), 'vm-1 선택').props.onChange();
    btn(drawList(), '고른 것 자동 판정으로 되돌리기').props.onClick();
    expect(btn(drawList(), '1건 되돌리기').props.disabled).toBe(false);
    btn(drawList(), '1건 되돌리기').props.onClick(); await flush(); await flush();
    let el = drawList(); el = drawList();
    expect(textOf(el)).not.toContain('자동 판정으로 되돌립니다 — 지원 상태');
    expect(boxOf(el, 'vm-1 선택').props.checked).toBe(true);
    // 서버 사유가 이미 '아무것도 바꾸지 않았습니다' 라 하면 되풀이하지 않는다
    expect(W.natureWritesNow().notice.text).toBe('쓰기 범위 밖 vCenter 의 지정이 들어 있습니다 — 아무것도 바꾸지 않았습니다.');
    btn(el, '고른 것 자동 판정으로 되돌리기').props.onClick();
    expect(btn(drawList(), '1건 되돌리기')).toBeDefined();
    tool({ ...LIST_BASE, rows: [lrow(2)], total: 1 }); drawList(); el = drawList();
    expect(textOf(el)).not.toContain('고른 0건');
    tool({ ...LIST_BASE, rows: [lrow(1), lrow(2)], total: 2 }); drawList();
    expect(btn(drawList(), '1건 되돌리기')).toBeUndefined();   // 그 줄이 돌아와도 확인 줄이 저절로 열리지 않는다
  });
  it('판이 바뀜 · 결과 모름 — 고른 것을 비운다(옛 목록에서 고른 것 — 바뀐 내용을 보고 다시 고르게) · 받지 않은 거절은 남긴다', async () => {
    for (const [resp, kept] of [[{ status: 409, data: { ok: false, code: 'nature-changed', reason: 'x' } }, false], [{ status: 500, data: {} }, false], [{ status: 400, data: { ok: false, reason: '확인할 지정이 없습니다' } }, true]]) {
      send.mockResolvedValue(resp);
      boxOf(start({ rows: [lrow(1)], total: 1 }), 'vm-1 선택').props.onChange();
      btn(drawList(), '고른 것 다시 확인함').props.onClick(); await flush(); await flush();
      expect(boxOf(drawList(), 'vm-1 선택').props.checked).toBe(kept, JSON.stringify(resp));
    }
  });
  it('OS 저장소를 못 읽는 동안의 까닭은 저장소 · 멀쩡하면 그 VM 의 OS 를 모름', () => {
    const rows = [lrow(1, { state: 'unknown', why: [], osChangeUnread: true })];
    expect(textOf(start({ rows, total: 1, storeUnavailable: true }))).toContain('OS 저장소를 읽지 못해 지정한 뒤 OS 가 바뀌었는지 확인하지 못함');
    expect(textOf(start({ rows, total: 1 }))).toContain('지금 OS 를 확인하지 못해 지정한 뒤 OS 가 바뀌었는지 모름');
  });
  it('받지 않은 거절에는 고른 것을 모두 바꾸지 않았다고 덧붙인다(서버 사유에 없을 때만)', async () => {
    send.mockResolvedValue({ status: 400, data: { ok: false, reason: '확인할 지정이 없습니다' } });
    boxOf(start({ rows: [lrow(1)], total: 1 }), 'vm-1 선택').props.onChange();
    btn(drawList(), '고른 것 다시 확인함').props.onClick(); await flush(); await flush();
    expect(W.natureWritesNow().notice.text).toBe('확인할 지정이 없습니다 — 고른 것 모두 바꾸지 않았습니다.');
  });
  it('저장이 막힌 파일 상태면 단추를 잠그고 옆에 이유 · \'목록 다시 받기\' 가 있다(누르면 판만 오르고 알림은 남는다)', () => {
    let el = start({ rows: [lrow(1)], total: 1, dropped: 2 });
    boxOf(el, 'vm-1 선택').props.onChange(); el = drawList();
    expect([btn(el, '고른 것 자동 판정으로 되돌리기').props.disabled, btn(el, '고른 것 다시 확인함').props.disabled]).toEqual([true, true]);
    expect(textOf(el)).toContain('지정 파일에 고칠 항목이 있어 지금은 저장할 수 없습니다');
    put({ ok: false, refused: true, text: '앞의 거절' }, { bump: false });
    btn(el, '목록 다시 받기').props.onClick();
    expect([W.natureWritesNow().version, W.natureWritesNow().notice.text]).toEqual([1, '앞의 거절']);
    expect(btn(start({ rows: [lrow(1)], total: 1 }), '목록 다시 받기')).toBeUndefined();   // 경고가 없으면 없다
  });
  it('시안 ② — 배지는 짧은 글 · 지정일과 확인 날짜는 날짜마다만 한 줄(표가 1440px 에서 넘쳐 상태 칸이 잘렸다)', () => {
    const at = new Date(2026, 11, 4, 9).getTime(); const re = new Date(2026, 11, 20, 9).getTime();
    const el = start({ rows: [lrow(1, { nature: 'general', auto: 'appliance', by: 'kim', at, reviewedAt: re, vm: { os: 'Ubuntu', kind: 'ubuntu', version: '20.04', status: 'standardEnded' } })], total: 1 });
    expect(find(el, (e) => e.type === 'span' && /badge/.test(e.props.className || '')).map(textOf)).toContain('표준 지원 종료');
    expect(textOf(el)).not.toContain('유료 연장 별도');
    const cell = find(el, (e) => e.type === 'td' && e.props['data-sort'] === at)[0];
    expect(textOf(cell)).toBe('kim2026-12-04 · 확인 2026-12-20');
    expect(find(cell, (e) => e.type === 'span' && e.props.style?.whiteSpace === 'nowrap').map(textOf)).toEqual(['2026-12-04', '확인 2026-12-20']);
    expect(find(cell, (e) => e.type === 'div')[0].props.style.whiteSpace).toBeUndefined();
    const eff = find(el, (e) => e.type === 'div' && textOf(e) === '경고에 포함')[0];
    expect(eff.props.style.whiteSpace).toBeUndefined();
  });
  it('상태 사유의 날짜는 하이픈에서 끊지 않는다 · 제품 정보를 읽지 못한 줄은 \'—\' 옆에 까닭', () => {
    const el = start({ rows: [lrow(1, { state: 'cleanup', why: ['missing'], present: false, lastSeenAt: new Date(2026, 9, 30, 9).getTime(), auto: null }), lrow(2, { state: 'unknown', why: ['productUnread'], auto: null, vm: { os: 'CentOS', kind: 'centos', version: '7', status: 'vendor' } })], total: 2 });
    expect(find(el, (e) => e.type === DateText).map((e) => e.props.text)).toContain('VM 이 인벤토리에 없음 — 마지막으로 본 날 2026-10-30');
    expect(cellsOf(el).map((tds) => textOf(tds[5]))).toEqual(['—', '—제품 정보 확인 못 함']);   // 자동 판정(지금)
  });
});

describe('R3 — 시안 ① 지정 칸의 값', () => {
  it('넓은 화면 — 안쪽 여백 16 · 간격 14 · 고른 성격만 파란 바탕 · 단추는 오른쪽에', () => {
    const props = { rows: [row(1)], limits: LIMITS, blocked: '', resync: false, view: 'v', onDone() {}, onCancel() {} };
    H.slots = []; const el = render(props);
    expect([el.props.style.padding, el.props.style.gap, el.props.style.background, el.props.style.border]).toEqual([16, 14, '#101a30', '1px solid rgba(59,130,246,.55)']);
    const opts = find(find(el, (e) => e.props.role === 'radiogroup')[0], (e) => e.type === 'label');
    expect(opts.map((e) => e.props.style.background)).toEqual(['rgba(59,130,246,.12)', 'var(--panel-deep)', 'var(--panel-deep)']);
    expect(find(el, (e) => e.type === 'button').slice(-2).map((e) => e.props.style.flex)).toEqual([undefined, 'none']);
  });
});

describe('R3 — VM 목록', () => {
  it('칩 수는 가장 나중에 받은 응답 — 지정 목록에서 바꾼 뒤 VM 목록으로 와도 옛 수로 돌아가지 않는다', () => {
    H.slots = []; H.effects = []; tool(VMS({ natureTotal: 5 }));
    drawVms({ scope: '', chip0: 'all' });
    const go = (chip0) => { drawVms({ scope: '', chip0 }); return drawVms({ scope: '', chip0 }); };   // 보기 전환 — 칩 상태는 효과로 따라온다
    tool(undefined, { loading: true }); go('manual');
    tool({ ...VMS({ natureTotal: 4 }), items: [VM(9)] }); go('manual');   // 지정 목록 보기의 응답(limit 1 — 수만 쓴다)
    tool(undefined, { loading: true }); const el = go('all');
    expect(find(el, (e) => e.type === 'button' && /^수동 지정/.test(textOf(e))).map(textOf)).toEqual(['수동 지정 4']);
    // 표는 이 보기가 마지막으로 받은 목록(지정 목록 보기의 한 줄짜리 응답이 아니다) — 다시 받을 때까지 열기는 잠긴다
    expect(find(el, (e) => e.type === 'tr' && e.props['data-rowid']).map((e) => e.props['data-rowid'])).toEqual(['vc-1:1', 'vc-1:2']);
  });
  it('고른 줄은 옅은 파랑(시안 ① tr.pick) · 잠긴 줄의 이름은 이유 · 쓰기 범위 밖은 vCenter 옆에(400px 은 아래 줄)', () => {
    H.slots = []; H.effects = []; tool(VMS({ items: [VM(1), VM(2, { ro: true }), VM(3, { noKey: true, uuid: undefined, manualUnused: 'general' })] }));
    drawVms(); boxOf(drawVms(), 'vm-1 선택').props.onChange();
    const el = drawVms();
    const rows = find(el, (e) => e.type === 'tr' && e.props['data-rowid']);
    expect(rows.map((r) => r.props.style?.background)).toEqual(['rgba(59,130,246,.09)', undefined, undefined]);
    expect(boxOf(el, 'vm-2 — 쓰기 범위 밖').props.disabled).toBe(true);
    expect(boxOf(el, 'vm-3 — VM 고유 ID 를 읽지 못함').props.disabled).toBe(true);
    expect(textOf(rows[1])).toContain(' · 쓰기 범위 밖');
    expect(textOf(rows[2])).toContain('VM 고유 ID 를 읽지 못해 지정할 수 없음일반 VM 지정이 있지만 지금은 판정에 쓰지 않음');
  });
  it('법인 엣지 — 안내 글에서 지정 얘기를 빼고 자동 판정만 말한다', () => {
    H.slots = []; H.effects = []; tool(VMS({ canDesignate: false, natureEdge: true }));
    const t = textOf(find(drawVms(), (e) => e.type === 'p')[0]);
    expect(t).toContain('어플라이언스는 vCenter 의 제품 정보로 자동 판정합니다.');
    expect(t).not.toMatch(/관리자가 성격을 지정합니다|지정은 저장하는 즉시/);
  });
  it('경고가 하나라도 있으면 \'목록 다시 받기\' — 다시 받아도 고른 줄 · 지정 칸은 남는다 · 처음부터 못 받았을 때도', () => {
    H.slots = []; H.effects = []; tool(VMS({ natureUnreadable: true }));
    const el = openPanel();
    expect(find(el, (e) => e.type === NaturePanel)[0].props.blocked).toBe('지정 파일을 읽지 못해 지금은 저장할 수 없습니다');
    btn(el, '목록 다시 받기').props.onClick();
    expect(W.natureWritesNow().version).toBe(1);
    tool(VMS()); drawVms(); const back = drawVms();
    expect(find(back, (e) => e.type === NaturePanel).map((e) => e.props.blocked)).toEqual(['']);
    expect(btn(back, '목록 다시 받기')).toBeUndefined();
    H.slots = []; H.effects = []; tool(undefined, { error: 'HTTP 502' });
    expect(btn(drawVms(), '목록 다시 받기')).toBeDefined();
  });
});

describe('R3 — 붙여 넣은 글', () => {
  it('적는 동안 제어 문자는 빈칸 하나 · 방향 제어 문자는 지운다 — 저장할 때의 정리(서버 cleanLine)와 같은 글이 된다', async () => {
    const V = await import('../../visibleText.js');
    const cases = ['보안 장비\t사유', 'a\r\nb', '\u202Eabc', ' 앞뒤 빈칸 ', '\t\t', '한 글', '', 'x\u0000y'];
    expect(cases.map(V.typedLine)).toEqual(['보안 장비 사유', 'a b', 'abc', ' 앞뒤 빈칸 ', ' ', '한 글', '', 'x y']);
    for (const c of cases) expect(V.cleanLine(V.typedLine(c))).toBe(V.cleanLine(c));
    expect([V.typedLine(null), V.typedLine(3)]).toEqual(['', '']);
    const props = { rows: [row(1)], limits: LIMITS, blocked: '', resync: false, view: 'v', onDone() {}, onCancel() {} };
    H.slots = []; render(props);
    const input = (n) => find(render(props), (e) => e.type === 'input' && e.props['aria-label'] === n)[0];
    input('사유').props.onChange({ target: { value: 'ISO 로 설치\t(보안팀)' } }); input('제품 이름').props.onChange({ target: { value: '\u202EAcme\tFW' } });
    expect([input('사유').props.value, input('제품 이름').props.value]).toEqual(['ISO 로 설치 (보안팀)', 'Acme FW']);
  });
});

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
const { NaturePanel, NatureList, NatureNotice, NatureAlerts, NatureReload, PickNames, HeldRows } = await import('./GuestOsNature.jsx');
const { DateText, OsText } = await import('./realOsCells.jsx');
const { BREAK_MAX_MONO } = await import('./realOsProbeText.js');
const { natureSaveBlock: T_BLOCK } = await import('./guestOsActualText.js');
const { GuestOsActual } = await import('./GuestOsActual.jsx');
const T = await import('./guestOsActualText.js');
const W = await import('./natureWrites.js');   // 쓰기 결과 알림 · 판 한 벌(디버깅 2회차)

const LIMITS = { batchMax: 2, reasonMax: 200, productMax: 100 };
const row = (i, extra = {}) => ({ vcenterId: 'vc-1', id: `vc-1:${i}`, name: `vm-${i}`, uuid: `uu-${i}`, nature: 'general', status: 'ended', ...extra });
/** 한 번 그리고(함수로 부름) 쌓인 효과를 돌린다. */
function render(props) { H.i = 0; const el = NaturePanel(props); const fx = H.effects.splice(0); for (const f of fx) f(); return el; }
/** 훅 없는 하위 부품은 펼쳐 본다(경고 묶음 · 목록 다시 받기 · 날짜 글). 훅이 있는 것(NatureNotice · NaturePanel · NatureList)은 요소로만 본다. */
const PLAIN = new Set([NatureAlerts, NatureReload, DateText, PickNames, HeldRows]);
const inner = (el) => (PLAIN.has(el.type) ? el.type(el.props) : el.props.children);
/** 그린 나무에서 조건에 맞는 요소들. */
function find(el, pred, out = []) {
  if (!el || typeof el !== 'object') return out;
  if (Array.isArray(el)) { for (const x of el) find(x, pred, out); return out; }
  if (el.props) { if (pred(el)) out.push(el); find(inner(el), pred, out); }
  return out;
}
/** 결과 알림(훅이 있다) — 그 요소의 속성으로 따로 그려 본다(훅 칸 · 효과는 건드리지 않는다). */
const noticeOf = (el) => { const keep = [H.slots, H.i, H.effects]; H.slots = []; H.i = 0; H.effects = []; const out = NatureNotice(el.props); [H.slots, H.i, H.effects] = keep; return out; };
const textOf = (el) => (el == null || typeof el === 'boolean' ? '' : typeof el !== 'object' ? String(el) : Array.isArray(el) ? el.map(textOf).join('')
  : el.type === NatureNotice ? textOf(noticeOf(el)) : textOf(el.props ? inner(el) : null));
/** 잠긴 단추인가 — 누르는 동안 잠그는 단추는 aria-disabled(초점을 지킨다 · components/lockedButton.js), 그 밖은 disabled. */
const locked = (b) => !!(b.props.disabled || b.props['aria-disabled']);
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
  it('409 판이 바뀜 — 알림 하나(고른 것 모두 안 바뀜 · 누가 바꿨는지 단정하지 않는다 · 디버깅 4회차) · 판 오름 · 칸 안 글 없음', async () => {
    const r = await run({ status: 409, data: { ok: false, code: 'nature-changed', reason: '그 사이 다른 사람이 1대의 지정을 바꿨습니다 — 목록을 다시 받은 뒤 다시 시도하세요.' } });
    expect(r.cleared).toBe(null);
    // 앞서 보낸 저장이 처리됐는데 응답만 잃었으면(결과 모름) 다음 저장은 자기 저장과 부딪친다 — '다른 사람이' 라 하지 않는다. '목록을 다시 받았습니다' 는 목록이 온 뒤(next)
    expect([r.now.notice.text, r.now.notice.next, r.now.notice.refetch]).toEqual(['그 사이 지정이 바뀌었습니다(다른 사람이 바꿨거나, 앞서 보낸 저장이 처리됐을 수 있습니다) — 고른 것 모두 아무것도 바꾸지 않았습니다.', '목록을 다시 받았습니다 — 바뀐 내용을 확인한 뒤 다시 하세요.', true]);
    expect([r.now.notice.refused, r.now.version]).toEqual([undefined, 1]);
    expect(r.text.split('그 사이')).toHaveLength(2, '칸 안에는 알림 하나뿐(같은 말을 두 번 하지 않는다)');
    expect(r.onDone).not.toHaveBeenCalled();
  });
  it('결과 모름(500) — 원인을 덧붙인다 · 판 오름', async () => {
    const r = await run({ status: 500, data: {} });
    expect(r.now.notice.text).toMatch(/^결과를 확인하지 못했습니다\(.*HTTP 500.*\) — 서버가 처리했을 수 있습니다\.$/);
    expect(r.now.notice.next).toBe('목록을 다시 받았습니다 — 바뀐 내용을 확인하세요.');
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
    expect(locked(btnOf(el))).toBe(false);
    expect(textOf(el)).toMatch(/수동 지정이 없는 1대는 그대로입니다/);
    H.slots = []; const q = panel([row(3)]);
    render(q); find(render(q), (e) => e.type === 'input' && e.props.value === 'auto')[0].props.onChange();
    el = render(q);
    expect(locked(btnOf(el))).toBe(true);
    expect(textOf(el)).toMatch(/고른 VM 에 수동 지정이 없어 되돌릴 것이 없습니다/);
  });
  it('#13 보이는 글자가 없는 사유(0폭 · 결합 문자 · 공백)는 잠그고 이유를 말한다 — 보이는 사유는 연다(붙여 넣은 제어 문자는 적을 때 걷어 낸다 · 디버깅 3회차)', () => {
    const p = panel([row(1)]);
    for (const [v, ok] of [['\u200b\u200d', false], ['\u0301\u0301', false], ['   ', false], ['a\tb', true], ['\t\u202E', false], ['\u3164', false], ['보안 장비', true], ['\u202Ex', true]]) {
      H.slots = []; render(p);
      find(render(p), (e) => e.type === 'input' && e.props['aria-label'] === '사유')[0].props.onChange({ target: { value: v } });
      const el = render(p);
      expect(locked(btnOf(el)), JSON.stringify(v)).toBe(!ok);
      if (!ok && v.trim()) expect(textOf(el)).toMatch(/사유에 보이는 글자를 적어 주세요/);
    }
    // 제품 이름 — 비우는 것은 된다 · 보이는 글자 없이 채우면 잠금
    H.slots = []; render(p);
    find(render(p), (e) => e.type === 'input' && e.props['aria-label'] === '사유')[0].props.onChange({ target: { value: '사유' } });
    find(render(p), (e) => e.type === 'input' && e.props['aria-label'] === '제품 이름')[0].props.onChange({ target: { value: '\u200b' } });
    const el = render(p);
    expect(locked(btnOf(el))).toBe(true);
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
  it('#5 판이 바뀜(409) — 고른 것 모두 바뀌지 않았고(서버 원문 아님) · 새 목록이 온 뒤에만 목록을 다시 받았다고 말한다(디버깅 4회차)', async () => {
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
    expect(t).toMatch(/^그 사이 지정이 바뀌었습니다\(.*\) — 고른 것 모두 아무것도 바꾸지 않았습니다\.$/);
    expect(t).not.toMatch(/다시 받은 뒤 다시 시도하세요/);
    expect(W.natureWritesNow().version).toBe(1);
    H.tool = { loading: true, data: undefined, error: null }; H.i = 0; expect(textOf(NatureList({ scope: '' }))).not.toContain('목록을 다시 받았습니다');
    H.tool = { loading: false, data, error: null }; H.i = 0; expect(textOf(NatureList({ scope: '' }))).toContain('목록을 다시 받았습니다 — 바뀐 내용을 확인한 뒤 다시 하세요.');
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
    expect(find(el, (e) => e.type === 'button' && /고른 것/.test(textOf(e))).every(locked)).toBe(true);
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
    expect(find(el, (e) => e.type === 'button' && /고른 것/.test(textOf(e))).every(locked)).toBe(true);
  });
});

describe('R2 디버깅 반복 2회차 — 표시 · 문구', () => {
  it('#24 VM 목록 성격 칸 아래 줄 조각을 따로 가둔다(제품 정보의 방향 제어 문자가 지정자 · 날짜를 뒤집지 않게)', () => {
    const vmsX = { items: [{ vcenterId: 'vc-1', id: 'vc-1:1', name: 'vm-1', uuid: 'uu-1', nature: 'general', manual: 'general', auto: 'appliance', autoProduct: { name: '\u202eEvil', version: '1' }, manualBy: 'kim', manualAt: Date.UTC(2026, 11, 1), os: 'CentOS', status: 'ended' }], total: 1, counts: { all: 1 }, kinds: [], asOf: '2026-12-01', canDesignate: false };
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
    expect([boxOf(el, 'vm-2 선택').props.disabled, boxOf(el, '보이는 VM 모두 선택').props.disabled, locked(btn(el, '선택한 VM 성격 지정'))]).toEqual([false, false, false]);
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
    drawVms(); expect(locked(btn(drawVms(), '선택한 VM 성격 지정'))).toBe(false);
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
    const press = btn(drawList(), '고른 것 다시 확인함').props.onClick; press();
    expect([locked(btn(drawList(), '적는 중…')), btn(drawList(), '적는 중…').props.onClick]).toEqual([true, undefined]);
    press();   // 다시 그려지기 전에 한 번 더 누른 것(앞 그림의 처리기)
    await flush();
    expect(send.mock.calls.filter((c) => /\/review$/.test(c[0]))).toHaveLength(1);
    // 목록이 내려갔다가 다시 그려져도(보기 전환) 잠겨 있다
    H.slots = []; H.effects = []; drawList(); const again = drawList();
    expect([boxOf(again, 'vm-2 선택').props.disabled, locked(btn(again, '적는 중…')), locked(btn(again, '고른 것 자동 판정으로 되돌리기'))]).toEqual([true, true, true]);
    // VM 목록에서도 — 이유를 말한다
    H.slots = []; H.effects = []; tool(VMS()); drawVms(); const v = drawVms();
    expect(textOf(v)).toContain('확인 날짜를 적는 중입니다');
    expect([boxOf(v, 'vm-1 선택').props.disabled, boxOf(v, '보이는 VM 모두 선택').props.disabled, locked(btn(v, '선택한 VM 성격 지정'))]).toEqual([true, true, true]);
    w.done({ status: 200, data: { ok: true, changed: 1 } }); await flush(); await flush();
    const after = drawVms();
    expect([W.natureWritesNow().pending, boxOf(after, 'vm-1 선택').props.disabled]).toEqual([null, false]);
    expect(textOf(after)).toContain('1건의 확인 날짜를 새로 적었습니다.');
  });
  it('되돌리는 중 — 지정 목록을 다시 그려도 확인 줄 없이 이유를 말한다', () => {
    H.slots = []; H.effects = []; tool({ ...LIST_BASE, rows: [lrow(1)], total: 1 });
    W.beginNatureWrite('revert'); drawList(); const el = drawList();
    expect(textOf(el)).toContain('지정을 되돌리는 중입니다');
    expect(locked(btn(el, '고른 것 다시 확인함'))).toBe(true);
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
    const last2 = (p) => { const el = render(p); return [...find(el, (e) => e.type === 'button').slice(-2).map((e) => [textOf(e), locked(e)]), textOf(el)]; };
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
    expect(locked(btn(drawList(), '1건 되돌리기'))).toBe(false);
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
    expect([locked(btn(el, '고른 것 자동 판정으로 되돌리기')), locked(btn(el, '고른 것 다시 확인함'))]).toEqual([true, true]);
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
    expect(textOf(rows[1])).toContain('\u00a0· 쓰기 범위 밖');
    expect(find(rows[1], (e) => e.type === 'span' && e.props.style?.whiteSpace === 'nowrap' && textOf(e) === '쓰기 범위 밖')).toHaveLength(1);   // '밖' 한 글자만 떨어지지 않게(디버깅 4회차)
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

// ───────────── 디버깅 반복 4회차(2026-12-23) — 시안 대조에서 확정한 화면 차이 고정(배치는 scripts/ui-fit/osNature.cjs '시안의 배치') ─────────────
describe('R4 — 시안 대조', () => {
  const cells = (el, i = 0) => find(find(el, (e) => e.type === 'tr' && e.props['data-rowid'])[i], (e) => e.type === 'td');
  const vmsOf = (rows) => { H.slots = []; H.effects = []; tool(VMS({ items: rows })); return drawVms(); };
  const start = (data) => { H.slots = []; H.effects = []; tool({ ...LIST_BASE, ...data }); drawList(); return drawList(); };
  it('VM 목록 — 배지(짧은 이름)와 달까지의 날짜가 한 칸 한 줄 조각 · 전원 점의 이름 · 고정폭 커널 · 제조사 없는 제품 글', () => {
    const el = vmsOf([VM(1, { powerState: 'POWERED_ON', status: 'standardEnded', end: '2025-05-31', kernel: '5.15.0-91-lowlatency' }),
      VM(2, { powerState: 'POWERED_OFF', nature: 'appliance', status: 'vendor', product: { vendor: 'VMware, Inc.', name: 'VMware vCenter Server Appliance', version: '8.0.3' } }), VM(3, { status: 'notLatestMinor', end: '2029-05-31' })]);
    const life = cells(el)[5]; const [badge, date] = find(life, (e) => e.type === 'span');
    expect([textOf(badge), badge.props.className, badge.props.style.whiteSpace, textOf(date), date.props.style.whiteSpace]).toEqual(['표준 지원 종료', 'badge amber', 'nowrap', '2025-05', 'nowrap']);
    expect(find(life, (e) => e.type === 'div')).toHaveLength(0);
    expect(textOf(cells(el, 2)[5])).toBe('최신 마이너 아님');
    expect(find(el, (e) => e.props?.role === 'img').map((e) => e.props['aria-label'])).toEqual(['켜짐', '꺼짐', '전원 상태 모름']);
    const kern = cells(el)[4]; expect([kern.props.style.fontFamily, kern.props.className]).toEqual(['var(--mono)', 'muted']);
    expect(find(kern, (e) => e.props?.mono)[0].props.max).toBe(BREAK_MAX_MONO);   // 여덟 자마다 끊어 'lowlaten' ⏎ 'cy' 였다
    expect(textOf(cells(el, 1)[7])).toBe('어플라이언스VMware vCenter Server Appliance 8.0.3');
    // 종류 이름은 OsText 한 벌(칸은 WRAP_CELL — 낱말 사이에서만) · 지정 목록도 같은 것
    expect([find(el, (e) => e.type === OsText).length, cells(el)[3].props.style.overflowWrap]).toEqual([3, 'anywhere']);
    expect(find(start({ rows: [lrow(1, { vm: { os: 'CentOS', kind: 'centos', version: '7', status: 'ended' } }), lrow(2, { vm: null })], total: 2 }), (e) => e.type === OsText)).toHaveLength(1);
  });
  it('지정 목록 — 지정은 건으로 센다(되돌리기 결과도) · 자동 판정의 제품 글은 VM 목록과 같은 것 · ‘경고에서 뺌’ 은 한 덩어리', async () => {
    const auto = (p) => textOf(cells(start({ rows: [lrow(1, { nature: 'general', auto: 'appliance', autoProduct: p })], total: 1 }))[5]);
    expect([auto({ vendor: 'Acme', name: 'Acme Gate', version: '12.4' }), auto({ vendor: 'Acme', name: null, version: '2' })]).toEqual(['어플라이언스Acme Gate 12.4', '어플라이언스Acme 2']);
    const eff = (st) => textOf(cells(start({ rows: [lrow(1, { auto: 'general', vm: { os: 'Rocky Linux', kind: 'rocky', version: '9.4', status: 'vendor', generalStatus: st } })], total: 1 }))[3]);
    expect([eff('ended'), eff('notLatestMinor'), eff('supported')]).toEqual(['제조사 관리지원 종료를 경고에서\u00a0뺌', '제조사 관리최신 마이너 아님을 경고에서\u00a0뺌', '제조사 관리']);
    for (const [first, then, want] of [['고른 것 자동 판정으로 되돌리기', '1건 되돌리기', '1건의 수동 지정을 지웠습니다(자동 판정으로).'], ['고른 것 다시 확인함', null, '1건의 확인 날짜를 새로 적었습니다.']]) {
      W._resetNatureWritesForTest(); send.mockReset(); send.mockResolvedValue({ status: 200, data: { ok: true, changed: 1 } });
      boxOf(start({ rows: [lrow(1)], total: 1 }), 'vm-1 선택').props.onChange();
      btn(drawList(), first).props.onClick(); if (then) btn(drawList(), then).props.onClick();
      await flush(); await flush();
      expect(W.natureWritesNow().notice.text).toBe(want);
    }
  });
  it('빈 지정 목록의 안내는 그 폭에 있는 단추 이름을 부른다(400px 은 ‘성격 지정’)', () => {
    const orig = globalThis.window; const at = (narrow) => { globalThis.window = { ...(orig || {}), matchMedia: () => ({ matches: narrow, addEventListener() {}, removeEventListener() {} }) }; return textOf(start({ rows: [], total: 0 })); };
    try {
      expect(at(false)).toContain('VM 목록에서 줄을 골라 ‘선택한 VM 성격 지정’ 으로 지정합니다');
      expect(at(true)).toContain('VM 목록에서 줄을 골라 ‘성격 지정’ 으로 지정합니다');
    } finally { if (orig === undefined) delete globalThis.window; else globalThis.window = orig; }
  });
});

// ───────────── 디버깅 반복 4회차(2026-12-23) — 화면 동작에서 확정한 결함(고른 VM 한 벌 · 결과 알림 · 미리 보기 · 초점 · 칩 수) ─────────────
describe('R4 — 고른 VM 한 벌(새 목록에 맞추고 · 빠진 VM 을 말한다)', () => {
  beforeEach(() => { H.slots = []; H.effects = []; tool(VMS()); });
  const panels = (el) => find(el, (e) => e.type === NaturePanel);
  const checked = (el) => find(el, (e) => e.type === 'input' && e.props.type === 'checkbox' && e.props.checked).map((e) => e.props['aria-label']).filter((x) => x !== '보이는 VM 모두 선택');
  const lostOf = (el) => textOf(notices(el)[0] ? noticeOf(notices(el)[0]) : null);
  /** 두 대를 고르고 칸을 연다. */
  const openTwo = () => { boxOf(drawVms(), 'vm-1 선택').props.onChange(); boxOf(drawVms(), 'vm-2 선택').props.onChange(); btn(drawVms(), '선택한 VM 성격 지정').props.onClick(); return drawVms(); };
  it('VM id 를 다른 VM 이 다시 받음 — 고른 것으로 남지 않고(적은 사유가 그 VM 에 저장되지 않게) 이름을 말한다', () => {
    const before = openTwo(); expect(panels(before)[0].props.rows.map((r) => r.name)).toEqual(['vm-1', 'vm-2']);
    tool(VMS({ items: [VM(1, { uuid: 'uu-9', name: 'other-vm' }), VM(2)] })); drawVms();
    const el = drawVms(); const p = panels(el);
    // 칸은 그대로(적은 글이 남는다) — 남은 한 대만 · 빠진 VM 을 칸 안의 알림이 말한다
    expect([p.length, p[0].key, p[0].props.rows.map((r) => r.uuid), checked(el)]).toEqual([1, null, ['uu-2'], ['vm-2 선택']]);
    const inPanel = () => { const pp = panels(drawVms())[0].props; const keep = [H.slots, H.i, H.effects]; H.slots = []; H.i = 0; H.effects = []; const t = textOf(NaturePanel(pp)); [H.slots, H.i, H.effects] = keep; return t; };
    expect(inPanel()).toContain('고른 VM 가운데 1대를 고른 것에서 뺐습니다 — vm-1 (vc-1). 다시 받은 목록에 없거나(지워짐 · 다른 VM 으로 바뀜 · 고른 조건에 맞지 않게 됨) 지금은 지정할 수 없습니다.');
    // 줄을 더 고르는 동안에는 그대로 둔다(비우면 표가 위로 밀려 다음 누름이 다른 줄에 놓인다)
    boxOf(drawVms(), 'other-vm 선택').props.onChange(); drawVms();
    expect(inPanel()).toContain('— vm-1 (vc-1).');
    expect(panels(drawVms())[0].props.rows.map((r) => r.uuid)).toEqual(['uu-9', 'uu-2'], '목록 순서');
    // 새로 쓰기 시작하면 거둔다 · 고른 것은 그대로
    const tk = W.beginNatureWrite('set'); drawVms(); expect(inPanel()).not.toContain('고른 것에서 뺐습니다'); W.finishNatureWrite(tk, null, { bump: false }); drawVms();
    expect(panels(drawVms())[0].props.rows).toHaveLength(2);
  });
  it('빠진 VM 의 알림은 칸을 닫거나 다시 열 때 거둔다(방금 빠진 것처럼 다시 보이지 않게) · 고른 것은 남는다', () => {
    const drop = () => { tool(VMS({ items: [VM(1)] })); drawVms(); drawVms(); };
    openTwo(); drop(); panels(drawVms())[0].props.onCancel(); let el = drawVms(); expect([panels(el).length, lostOf(el), checked(el)]).toEqual([0, '', ['vm-1 선택']]);
    H.slots = []; H.effects = []; tool(VMS()); drawVms(); boxOf(drawVms(), 'vm-1 선택').props.onChange(); boxOf(drawVms(), 'vm-2 선택').props.onChange(); drop();
    expect(lostOf(drawVms())).toContain('1대를 고른 것에서 뺐습니다 — vm-2');   // 칸이 닫혀 있으면 단추 줄 아래
    btn(drawVms(), '선택한 VM 성격 지정').props.onClick(); el = drawVms(); expect([panels(el)[0].props.lost, panels(el)[0].props.rows.length]).toEqual([[], 1]);
    // 모두 빠진 뒤 다른 줄을 골라도 그대로 · '선택 풀기' 면 거둔다
    tool(VMS({ items: [VM(3)] })); drawVms(); boxOf(drawVms(), 'vm-3 선택').props.onChange(); expect(lostOf(drawVms())).toContain('뺐습니다 — vm-1');
    btn(drawVms(), '선택 풀기').props.onClick(); expect([lostOf(drawVms()), checked(drawVms())]).toEqual(['', []]);
  });
  it('고른 VM 이 모두 빠지면 칸을 닫고 단추 줄 아래에서 말한다 · 네 대까지 이름 · 나머지는 수', () => {
    const many = [1, 2, 3, 4, 5, 6].map((i) => VM(i, { vcenterName: i < 4 ? 'AZ' : 'OC' }));
    tool(VMS({ items: many, natureLimits: { ...LIMITS, batchMax: 9 } })); drawVms();
    boxOf(drawVms(), '보이는 VM 모두 선택').props.onChange({ target: { checked: true } });
    btn(drawVms(), '선택한 VM 성격 지정').props.onClick(); expect(panels(drawVms())).toHaveLength(1);
    tool(VMS({ items: [VM(7)] })); drawVms(); const el = drawVms();
    expect([panels(el).length, checked(el)]).toEqual([0, []]);
    expect(lostOf(el)).toMatch(/^고른 VM 가운데 6대를 고른 것에서 뺐습니다 — vm-1 · vm-2 · vm-3 \(AZ\) · vm-4 \(OC\) 외 2대\. /);
    expect(find(el, (e) => e.type === 'b' && textOf(e) === '0대 선택')).toHaveLength(1);
    // 조건을 바꾸면 비운다(스스로 바꾼 것)
    find(drawVms(), (e) => e.props?.['aria-label'] === '성격')[0].props.onChange({ target: { value: 'general' } }); drawVms();
    expect(lostOf(drawVms())).toBe('');
  });
  it('순수 — 바뀐 것이 없으면 같은 객체 · 새 목록의 줄로 바꾼다(판 · 지정이 새것) · 잠긴 줄은 뺀다 · 읽지 못한 vCenter 의 VM 은 붙든다', () => {
    const [a, b, c] = [VM(1), VM(2), VM(3)]; const p = T.picksOf([a, b, c], T.VM_PICKS);
    expect(T.syncPicks(p, [c, a, b], T.VM_PICKS)).toBe(p);
    expect([T.syncPicks(T.NO_PICKS, [a], T.VM_PICKS), T.picksOf([], T.VM_PICKS)]).toEqual([T.NO_PICKS, T.NO_PICKS]);
    const a2 = VM(1, { manual: 'general', manualRev: 9 });
    const q = T.syncPicks(p, [a2, VM(2, { ro: true })], T.VM_PICKS);
    expect([[...q.map.values()], q.lost]).toEqual([[a2], [b, c]]);
    expect(T.natureBody(T.pickedRows(q, [a2], T.VM_PICKS), 'general', '', 'x').targets[0].expectRev).toBe(9);
    // 한 번 뺀 줄은 다음 목록에 돌아와도 고르지 않는다 · 앞서 뺀 줄의 이름은 쌓인다
    const r = T.syncPicks(q, [b, c], T.VM_PICKS); expect([[...r.map.keys()], r.lost]).toEqual([[], [b, c, a2]]);
    // 빠진 것이 없어도 줄이 바뀌었으면 새 줄로 든다 — 그 뒤에 빠지면 마지막으로 본 이름으로 말한다(이름이 바뀐 VM)
    const renamed = T.syncPicks(p, [{ ...a, name: '새 이름' }, b, c], T.VM_PICKS); expect([renamed === p, renamed.lost, T.syncPicks(renamed, [b, c], T.VM_PICKS).lost.map((x) => x.name)]).toEqual([false, [], ['새 이름']]);
    // 거두기 — 고른 것은 그대로 · 거둘 것이 없으면 같은 객체
    expect([T.seenLost(q), T.seenLost(r), T.seenLost(p) === p]).toEqual([{ map: q.map, lost: [] }, T.NO_PICKS, true]);
    expect([T.picksOf([], T.VM_PICKS, [b]).lost, T.picksOf([a], T.VM_PICKS, [b]).lost]).toEqual([[b], [b]]);
    // held — 목록에 없어도 앞서 본 줄로(그 vCenter 를 아직 읽지 못함). 목록에 있는데 잠긴 줄은 붙들지 않는다
    const held = T.syncPicks(p, [VM(2, { noKey: true })], T.VM_PICKS, (x) => x.name !== 'vm-3');
    expect([[...held.map.values()], held.lost.map((x) => x.name)]).toEqual([[a], ['vm-2', 'vm-3']]);
    expect(T.pickedRows(p, [c], T.VM_PICKS, () => true).map((x) => x.name)).toEqual(['vm-3', 'vm-1', 'vm-2']);
  });
  it('지정 목록도 같은 규칙 — 다시 받은 목록에 없는 지정을 말한다(건으로 센다)', () => {
    H.slots = []; H.effects = []; tool({ ...LIST_BASE, rows: [lrow(1), lrow(2)], total: 2 }); drawList();
    boxOf(drawList(), '보이는 지정 모두 선택').props.onChange({ target: { checked: true } }); expect(textOf(drawList())).toContain('2건 선택');
    tool({ ...LIST_BASE, rows: [lrow(1, { writable: false }), lrow(2)], total: 2 }); drawList(); const el = drawList();
    expect(textOf(el)).toContain('1건 선택');
    expect(textOf(el)).toContain('고른 지정 가운데 1건을 고른 것에서 뺐습니다 — vm-1 (VC1). 다시 받은 목록에 없거나(되돌림 · 고른 조건에 맞지 않게 됨) 지금은 바꿀 수 없습니다.');
    boxOf(drawList(), 'vm-2 선택').props.onChange(); expect(textOf(drawList())).toContain('0건 선택'); expect(textOf(drawList())).toContain('고른 것에서 뺐습니다');   // 줄을 빼도 그대로(표가 밀리지 않게)
    const tk = W.beginNatureWrite('review'); drawList(); expect(textOf(drawList())).not.toContain('고른 것에서 뺐습니다'); W.finishNatureWrite(tk, null, { bump: false }); drawList();   // 새로 쓰기 시작하면 거둔다
    // 파일을 잠시 못 읽는 동안(고를 수 없음)에는 고른 것을 버리지 않는다
    tool({ ...LIST_BASE, rows: [lrow(1), lrow(2)], total: 2 }); drawList(); boxOf(drawList(), 'vm-2 선택').props.onChange();
    tool({ ...LIST_BASE, rows: [lrow(1), lrow(2)], total: 2, unreadable: true }); drawList(); drawList();
    tool({ ...LIST_BASE, rows: [lrow(1), lrow(2)], total: 2 }); drawList();
    expect(boxOf(drawList(), 'vm-2 선택').props.checked).toBe(true);
  });
});

describe('R4 — 결과 알림은 목록을 다시 받은 결과까지 말한다', () => {
  const note = (el) => { const x = notices(el)[0]; return x ? noticeOf(x) : null; };
  const BANNER = '목록을 다시 읽지 못했습니다: HTTP 502 — 아래는 직전에 받은 목록입니다.';
  it('다시 받는 동안에는 받았다고 하지 않는다 · 오면 다음 할 일 · 실패하면 그 자리에서 말하고 단추를 준다(같은 말을 위 배너가 되풀이하지 않는다)', () => {
    H.slots = []; H.effects = []; tool(VMS()); drawVms(); drawVms();
    put({ ok: true, text: '1대를 어플라이언스로 지정했습니다.' }); tool(undefined, { loading: true });
    let x = note(drawVms()); expect([textOf(x), x.props.role, x.props.className.trim()]).toEqual(['1대를 어플라이언스로 지정했습니다.', 'status', 'banner']);
    tool(undefined, { error: 'HTTP 502' }); drawVms(); const el = drawVms(); x = note(el);
    expect(textOf(x)).toBe('1대를 어플라이언스로 지정했습니다.목록은 다시 받지 못했습니다(HTTP 502) — 아래는 직전에 받은 목록입니다.목록 다시 받기');
    expect([x.props.role, x.props.className]).toEqual(['alert', 'banner warn'], '저장은 됐어도 표는 옛 판정이다');
    expect(textOf(el)).not.toContain(BANNER);
    btn(x, '목록 다시 받기').props.onClick(); expect(W.natureWritesNow().version).toBe(2);
    // 쓰기와 무관한 다시 받기 실패(알림 없음) — 위 배너가 말한다
    W.clearNatureNotice(); drawVms(); expect(textOf(drawVms())).toContain(BANNER);
    // 알림이 있어도 목록을 다시 받지 않는 거절이면 위 배너가 말한다
    put({ ok: false, refused: true, text: '사유는 200자까지입니다.' }, { bump: false }); expect(textOf(drawVms())).toContain(BANNER);
  });
  it('지정 칸 · 지정 목록도 같다 — 거절 뒤 목록이 오면 next · 실패하면 단추', () => {
    H.slots = []; H.effects = []; tool(VMS()); openPanel();
    put({ ok: false, text: '그 사이 지정이 바뀌었습니다.', next: 'N — 다시 하세요.' }); tool(undefined, { error: 'HTTP 502' }); drawVms();
    const pn = find(drawVms(), (e) => e.type === NaturePanel)[0];
    expect(pn.props.list).toEqual({ state: 'failed', error: 'HTTP 502' });
    const inner1 = () => { const keep = [H.slots, H.i, H.effects]; H.slots = []; H.i = 0; H.effects = []; const e = NaturePanel(pn.props); [H.slots, H.i, H.effects] = keep; return e; };
    expect(textOf(inner1())).toContain('목록은 다시 받지 못했습니다(HTTP 502)');
    tool(VMS()); drawVms(); expect(find(drawVms(), (e) => e.type === NaturePanel)[0].props.list.state).toBe('ok');
    H.slots = []; H.effects = []; tool({ ...LIST_BASE, rows: [lrow(1)], total: 1 }); drawList();
    expect(textOf(note(drawList()))).toBe('그 사이 지정이 바뀌었습니다.N — 다시 하세요.');
    tool(undefined, { error: 'HTTP 502' }); const li = drawList();
    expect(btn(note(li), '목록 다시 받기')).toBeDefined(); expect(textOf(li)).not.toContain(BANNER);
  });
  it('그 쓰기 뒤의 목록을 한 번 받았으면 — 조건을 바꿔 다시 부르다 실패해도 \'못 받았다\' 로 돌아가지 않는다(그 실패는 위 배너가)', () => {
    H.slots = []; H.effects = []; tool(VMS()); drawVms(); put({ ok: false, text: 'x', next: '목록을 다시 받았습니다 — 확인하세요.' });
    drawVms(); drawVms();
    find(drawVms(), (e) => e.props?.['aria-label'] === '성격')[0].props.onChange({ target: { value: 'general' } });
    tool(undefined, { loading: true }); drawVms(); expect(textOf(note(drawVms()))).toBe('x목록을 다시 받았습니다 — 확인하세요.');
    tool(undefined, { error: 'HTTP 502' }); drawVms(); const el = drawVms();
    expect(textOf(note(el))).toBe('x목록을 다시 받았습니다 — 확인하세요.'); expect(textOf(el)).toContain(BANNER);
  });
  it('다시 받는 동안 단추를 치우지 않는다(누른 단추의 초점) — 잠그고 \'다시 받는 중…\' · 오면 치운다 · 그 알림에서 실패한 적이 없으면 없다', () => {
    const props = { notice: { id: 7, ok: true, refetch: true, text: '저장', next: '' }, view: 'v' };
    const show = (state) => { H.i = 0; const el = NatureNotice({ ...props, list: { state, error: 'HTTP 502' } }); for (const f of H.effects.splice(0)) f(); return el; };
    H.slots = []; H.effects = []; show('loading'); expect(find(show('loading'), (e) => e.type === 'button')).toHaveLength(0);
    show('failed'); const again = show('loading'); const b = btn(again, '다시 받는 중…');
    expect([locked(b), b.props.disabled, textOf(again)]).toEqual([true, undefined, '저장목록을 다시 받는 중입니다.다시 받는 중…']);
    show('ok'); expect(find(show('ok'), (e) => e.type === 'button')).toHaveLength(0);
    expect(find(show('loading'), (e) => e.type === 'button')).toHaveLength(0, '받은 뒤의 다른 다시 받기 — 옛 알림에 단추가 다시 나타나지 않는다');
  });
  it('새로 생긴 실패 · 빠진 VM 은 화면 안으로 데려온다(400px — 알림이 화면 밖에 있었다)', () => {
    const spy = vi.fn(); const n = { id: 301, ok: true, refetch: true, text: '저장' };
    const mount = (x) => { H.slots = [{ v: { current: { scrollIntoView: spy } } }]; H.effects = []; H.i = 0; NatureNotice({ view: 'vms|', ...x }); for (const f of H.effects.splice(0)) f(); };
    mount({ notice: n, list: { state: 'loading' } }); expect(spy).toHaveBeenCalledTimes(1);
    mount({ notice: n, list: { state: 'failed', error: 'x' }, view: 'other|' }); expect(spy).toHaveBeenCalledTimes(2);
    mount({ notice: n, list: { state: 'ok' }, lost: [VM(1)], view: 'vms|' }); expect(spy).toHaveBeenCalledTimes(3);
    mount({ notice: null, lost: [VM(1)], view: 'vms|x' }); expect(spy).toHaveBeenCalledTimes(4, '알림이 없어도 빠진 VM 은 말한다');
    mount({ notice: null, lost: [VM(1)], view: 'list|' }); expect(spy).toHaveBeenCalledTimes(4, '보기만 오갔다');
  });
  it('바뀐 내용을 보고 다시 할 거절(VM id · OS)에만 다음 할 일을 붙인다 — 그 밖의 거절은 사유뿐', async () => {
    for (const [status, code, next] of [[409, 'nature-vm-changed', '목록을 다시 받았습니다 — 바뀐 내용을 확인한 뒤 다시 하세요.'], [409, 'nature-os-changed', '목록을 다시 받았습니다 — 바뀐 내용을 확인한 뒤 다시 하세요.'], [400, 'no-key', undefined], [403, undefined, undefined]]) {
      W._resetNatureWritesForTest(); send.mockReset(); send.mockResolvedValue({ status, data: { ok: false, ...(code ? { code } : {}), reason: '서버 사유 — 아무것도 바꾸지 않았습니다.' } });
      H.slots = []; H.effects = []; tool({ ...LIST_BASE, rows: [lrow(1)], total: 1 }); drawList(); boxOf(drawList(), 'vm-1 선택').props.onChange();
      btn(drawList(), '고른 것 다시 확인함').props.onClick(); await flush(); await flush();
      const x = W.natureWritesNow().notice; expect([x.text, x.next, x.refetch], code || String(status)).toEqual(['서버 사유 — 아무것도 바꾸지 않았습니다.', next, true]);
    }
  });
});

describe('R4 — 이미 지정한 VM 을 다시 고치기(사유 · 제품 이름을 고칠 길은 이 칸뿐이다 — 빈칸 · 반대 성격으로 시작해 제품 이름을 지우거나 지정을 뒤집었다)', () => {
  const M = (i, manual, reason, product = '', x = {}) => row(i, { manual, nature: manual, manualRev: i, manualReason: reason, product: product ? { name: product, vendor: null, version: null, manual: true } : null, ...x });
  const P = (rows) => ({ rows, limits: { ...LIMITS, batchMax: 9 }, blocked: '', resync: false, view: 'v', onDone() {}, onCancel() {} });
  const box = (el, name) => find(el, (e) => e.type === 'input' && e.props['aria-label'] === name)[0].props;
  const pick = (el, key) => find(el, (e) => e.type === 'input' && e.props.type === 'radio' && e.props.value === key)[0].props;
  /** 칸의 모습 — [고른 성격, 제품 이름, 사유, 제품 이름의 빈칸 글, 사유의 빈칸 글, 저장 단추가 열렸는가]. */
  const look = (el) => [['appliance', 'general', 'auto'].find((k) => pick(el, k).checked), box(el, '제품 이름').value, box(el, '사유').value, box(el, '제품 이름').placeholder, box(el, '사유').placeholder,
    !locked(find(el, (e) => e.type === 'button').at(-1))];
  const draw = (rows) => { H.slots = []; H.effects = []; return P(rows); };
  beforeEach(() => { send.mockResolvedValue({ status: 200, data: { ok: true, changed: 1 } }); });
  it('같은 성격으로 지정한 줄만 골랐으면 지금 성격 · 제품 이름 · 사유로 시작한다 — 사유만 고쳐 저장해도 제품 이름이 남는다', async () => {
    const p = draw([M(1, 'appliance', '장비 담당 확인', 'Acme Gate 12')]);
    expect(look(render(p))).toEqual(['appliance', 'Acme Gate 12', '장비 담당 확인', '적어 둔 이름 1건 — 비우면 지워집니다', '적어 둔 사유 1건은 새 사유로 바뀝니다', true]);
    box(render(p), '사유').onChange({ target: { value: '장비 담당 다시 확인' } });
    find(render(p), (e) => e.type === 'button').at(-1).props.onClick(); await flush();
    const put1 = send.mock.calls.find((c) => c[1] === 'PUT')[2];
    expect([put1.nature, put1.product, put1.reason, put1.targets[0].expectRev]).toEqual(['appliance', 'Acme Gate 12', '장비 담당 다시 확인', 1]);
    expect(look(render(draw([M(1, 'general', 'OVA 로 배포한 일반 서버', '', { status: 'ended' })])))).toEqual(['general', '', 'OVA 로 배포한 일반 서버', undefined, '적어 둔 사유 1건은 새 사유로 바뀝니다', true]);
  });
  it('비우면 비운 대로(지울 수 있어야 한다) · 성격을 뒤집으면 빈칸(앞 사유는 반대 판정의 까닭) · 되돌아오면 다시 지금 값 · 적은 글은 성격을 바꿔도 남는다', () => {
    const p = draw([M(1, 'appliance', '장비', 'Acme')]);
    box(render(p), '제품 이름').onChange({ target: { value: '' } }); expect(look(render(p)).slice(0, 3)).toEqual(['appliance', '', '장비']);
    pick(render(p), 'general').onChange();
    expect(look(render(p))).toEqual(['general', '', '', '적어 둔 이름 1건은 지워집니다', '적어 둔 사유 1건은 새 사유로 바뀝니다', false]);
    pick(render(p), 'auto').onChange(); expect(look(render(p))).toEqual(['auto', '', '', undefined, undefined, true]);
    pick(render(p), 'appliance').onChange(); expect(look(render(p)).slice(0, 3)).toEqual(['appliance', '', '장비']);
    box(render(p), '사유').onChange({ target: { value: '새 사유' } }); pick(render(p), 'general').onChange(); expect(look(render(p))[2]).toBe('새 사유');
  });
  it('값이 서로 다르면 다른 칸만 비우고 몇 건이 바뀌는지 말한다 · 지정하지 않은 줄이 섞이면 채우지 않는다(한 VM 의 사유를 다른 VM 에 옮기지 않게)', () => {
    expect(look(render(draw([M(1, 'appliance', '같은 사유', 'A'), M(2, 'appliance', '같은 사유', 'B'), M(3, 'appliance', '같은 사유')])))).toEqual(
      ['appliance', '', '같은 사유', '적어 둔 이름 2건 — 비우면 지워집니다', '적어 둔 사유 3건은 새 사유로 바뀝니다', true]);
    expect(look(render(draw([M(1, 'appliance', '가', 'A'), M(2, 'appliance', '나', 'A')]))).slice(0, 3)).toEqual(['appliance', 'A', '']);
    expect(look(render(draw([M(1, 'appliance', '가', 'A'), row(2)])))).toEqual(['appliance', '', '', '적어 둔 이름 1건 — 비우면 지워집니다', '적어 둔 사유 1건은 새 사유로 바뀝니다', false]);
    expect(look(render(draw([M(1, 'general', '가'), M(2, 'general', '가'), M(3, 'appliance', '가', 'A')])))).toEqual(['appliance', '', '', '적어 둔 이름 1건 — 비우면 지워집니다', '적어 둔 사유 3건은 새 사유로 바뀝니다', false]);
    // 지정이 없는 줄(시안 ①) — 예전 그대로: 빈칸 · 빈칸 글 없음 · 자동 판정 어플라이언스만이면 '일반 VM'
    expect(look(render(draw([row(1), row(2)])))).toEqual(['appliance', '', '', undefined, undefined, false]);
    expect(look(render(draw([row(1, { nature: 'appliance', product: { name: 'VMware vCenter Server Appliance', vendor: 'VMware, Inc.' } })])))).toEqual(['general', '', '', undefined, undefined, false]);
    // 자동 판정의 제품 이름은 지정에 적은 이름이 아니다 — 채우지 않는다
    expect(look(render(draw([M(1, 'appliance', '확인', '', { product: { name: 'Acme OVA', vendor: 'Acme' } })])))).toEqual(['appliance', '', '확인', undefined, '적어 둔 사유 1건은 새 사유로 바뀝니다', true]);
  });
  it('칸을 연 동안 다른 사람이 바꾼 지정이 오면 손대지 않은 칸은 새 값을 따른다 · 적은 글은 남는다(409 뒤 다시 저장할 때 다른 사람의 제품 이름을 지우지 않게)', () => {
    const p = draw([M(1, 'appliance', '가', 'A')]); render(p); box(render(p), '사유').onChange({ target: { value: '내 사유' } });
    p.rows = [M(1, 'appliance', '나', 'Y 제품')]; expect(look(render(p)).slice(0, 3)).toEqual(['appliance', 'Y 제품', '내 사유']);
    p.rows = [M(1, 'general', '나')]; expect(look(render(p)).slice(0, 3)).toEqual(['appliance', '', '내 사유'], '고른 성격은 저절로 바뀌지 않는다');
  });
  it('파일에 손으로 적어 사유가 없는 지정 · 못 읽은 값 — 던지지 않고 빈칸', () => {
    expect(look(render(draw([M(1, 'appliance', undefined)])))).toEqual(['appliance', '', '', undefined, undefined, false]);
    expect(T.savedNatureOf(null)).toEqual({ nature: null, product: '', reason: '', products: 0, reasons: 0 }); expect(T.savedNatureOf([])).toEqual({ nature: null, product: '', reason: '', products: 0, reasons: 0 });
  });
});

describe('R4 — 미리 보기 · 초점 · 칩 수', () => {
  it('목록을 새로 받으면 미리 보기를 다시 계산한다(고른 줄이 그대로여도 — OS 가 바뀜 · 앞의 미리 보기 실패) · 같은 응답이면 다시 부르지 않는다', async () => {
    send.mockResolvedValue({ status: 502, data: {} });
    const a = {}; const props = { rows: [row(1)], limits: LIMITS, blocked: '', resync: false, view: 'v', stamp: a, onDone() {}, onCancel() {} };
    H.slots = []; render(props); vi.advanceTimersByTime(400); await flush(); await flush();
    expect(textOf(render(props))).toContain('바뀌는 수를 계산하지 못했습니다'); vi.advanceTimersByTime(400); expect(send).toHaveBeenCalledTimes(1);
    send.mockResolvedValue({ status: 200, data: { ok: true, before: { ended: 1, appliance: 0 }, after: { ended: 0, appliance: 1 }, out: { ended: 1 }, in: {} } });
    const next = { ...props, stamp: {} }; render(next); vi.advanceTimersByTime(400); await flush(); await flush();
    expect(send).toHaveBeenCalledTimes(2); expect(textOf(render(next))).toContain('지원 상태 경고에서 1대가 빠집니다');
    // VM 목록은 지금 응답을 준다
    H.slots = []; H.effects = []; const d1 = VMS(); tool(d1); openPanel(); expect(find(drawVms(), (e) => e.type === NaturePanel)[0].props.stamp).toBe(d1);
    const d2 = VMS(); tool(d2); expect(find(drawVms(), (e) => e.type === NaturePanel)[0].props.stamp).toBe(d2);
  });
  it('누르는 단추는 잠가도 disabled 를 걸지 않는다(초점이 문서 처음으로 떨어지지 않게) · 사라지는 단추의 초점이 갈 자리는 표 밖', () => {
    const RESCUE = (el) => find(el, (e) => e.props?.['data-focus-rescue']);
    H.slots = []; H.effects = []; tool(VMS({ natureUnreadable: true })); drawVms(); const el = drawVms();
    for (const name of ['선택 풀기', '선택한 VM 성격 지정']) expect([name, locked(btn(el, name)), btn(el, name).props.disabled]).toEqual([name, true, undefined]);
    const [area] = RESCUE(el); expect(RESCUE(el)).toHaveLength(1);
    expect(find(el, (e) => e.props?.id === area.props['data-focus-rescue']).map(textOf)).toEqual(['선택한 VM 성격 지정']);
    expect([find(area, (e) => typeof e.props?.onOrder === 'function').length, btn(area, '목록 다시 받기') !== undefined, typeof el.props.ref === 'function' || typeof el.ref === 'function']).toEqual([0, true, true]);
    H.slots = []; H.effects = []; const p = render({ rows: [row(1)], limits: LIMITS, blocked: '', resync: false, view: 'v', onDone() {}, onCancel() {} });
    const save = btn(p, '1대를 어플라이언스로 지정'); expect([locked(save), save.props.disabled, save.props.style.opacity]).toEqual([true, undefined, 0.5]);
    H.slots = []; H.effects = []; tool({ ...LIST_BASE, rows: [lrow(1)], total: 1 }); drawList(); boxOf(drawList(), 'vm-1 선택').props.onChange();
    btn(drawList(), '고른 것 자동 판정으로 되돌리기').props.onClick(); W.beginNatureWrite('set'); const li = drawList();
    for (const name of ['고른 것 자동 판정으로 되돌리기', '고른 것 다시 확인함', '1건 되돌리기']) expect([name, locked(btn(li, name)), btn(li, name).props.disabled]).toEqual([name, true, undefined]);
    const [la] = RESCUE(li); expect(find(li, (e) => e.props?.id === la.props['data-focus-rescue']).map(textOf)).toEqual(['고른 것 자동 판정으로 되돌리기']);
    expect(find(la, (e) => typeof e.props?.onOrder === 'function')).toHaveLength(0);
  });
  it('지정 목록 보기에서 칩의 수를 받지 못하면 말한다 — 받은 적이 없으면 \'—\'(칩 줄은 그대로 있다)', () => {
    const chipTexts = (el) => find(el, (e) => e.type === 'button' && typeof e.props['aria-pressed'] === 'boolean').map(textOf);
    H.slots = []; H.effects = []; tool(undefined, { error: 'HTTP 502' });
    let el = drawVms({ scope: '', chip0: 'manual' }); expect(chipTexts(el)).toEqual(['전체 —', '지원 종료 —', '표준 지원 종료 —', '최신 마이너 아님 —', '설정값과 다름 —', '확인 안 됨 —', '수동 지정 —']);
    const list = find(el, (e) => e.type === NatureList)[0]; expect(list.props).toMatchObject({ chipsError: 'HTTP 502', chipsSeen: false });
    H.slots = []; H.effects = []; tool(VMS({ natureTotal: 5 })); drawVms(); tool(undefined, { error: 'HTTP 502' }); drawVms({ scope: '', chip0: 'manual' }); el = drawVms({ scope: '', chip0: 'manual' });
    expect(chipTexts(el)).toContain('수동 지정 5'); expect(find(el, (e) => e.type === NatureList)[0].props.chipsSeen).toBe(true);
    const say = (p) => { H.slots = []; H.effects = []; tool({ ...LIST_BASE, rows: [lrow(1)], total: 1 }); return textOf(drawList({ scope: '', ...p })); };
    expect(say({ chipsError: 'HTTP 502', chipsSeen: true })).toContain('위 칩의 수를 다시 받지 못했습니다: HTTP 502 — 앞서 받은 수입니다.');
    expect(say({ chipsError: 'HTTP 502', chipsSeen: false })).toContain('위 칩의 수를 받지 못했습니다: HTTP 502목록 다시 받기');
    expect(say({})).not.toContain('위 칩의 수');
  });
  it('손상 배너 — 범위 계정에는 두 파일이 모든 범위의 지정을 담는다고 말한다(안내대로 되돌리거나 지워 다른 법인의 지정을 바꾸지 않게 · 범위 밖에 지정이 있는지는 말하지 않는다)', () => {
    const t = (x) => T.natureCorruptText({ natureCorrupt: true, ...x });
    const S = '이 알림이 사라집니다. 두 파일은 모든 범위의 지정을 함께 담으므로, 되돌리거나 지우기 전에 전체 범위 관리자와 확인하세요.';
    expect(t({ natureCorruptShared: true })).toMatch(/되돌리면 지정이 돌아오고, 필요 없으면 지우면/); expect(t({ natureCorruptShared: true }).endsWith(S)).toBe(true);
    expect(t({ natureCorruptNow: 2, natureCorruptShared: true })).toContain('새로 한 지정 2건이 있어, 보존 파일을 그대로 되돌리면 그 지정이 덮입니다'); expect(t({ natureCorruptNow: 2, natureCorruptShared: true }).endsWith(S)).toBe(true);
    for (const x of [{}, { natureCorruptNow: 2 }]) expect(t(x)).not.toMatch(/모든 범위|전체 범위 관리자|범위 밖/);
    expect(T.natureCorruptText({ corrupt: true, corruptShared: true }).endsWith(S)).toBe(true);
  });
});

describe('R4 — 재시작 직후(첫 수집 전) · 아직 읽지 못한 vCenter: 빈 목록은 0 이 아니고, 고른 VM 이 없어진 것도 아니다', () => {
  beforeEach(() => { H.slots = []; H.effects = []; tool(VMS()); });
  const BOOT = { items: [], total: 0, counts: { all: 0 }, initial: true };
  const panels = (el) => find(el, (e) => e.type === NaturePanel);
  const names = (el) => panels(el)[0].props.rows.map((r) => r.name);
  const chipsOf = (el) => find(el, (e) => e.type === 'button' && e.props['aria-pressed'] !== undefined).map(textOf);
  const head = (el, name) => find(el, (e) => e.type === 'input' && e.props['aria-label'] === name)[0];
  const openTwo = () => { boxOf(drawVms(), 'vm-1 선택').props.onChange(); boxOf(drawVms(), 'vm-2 선택').props.onChange(); btn(drawVms(), '선택한 VM 성격 지정').props.onClick(); return drawVms(); };
  it('VM 목록 — 첫 수집 전에 다시 받아도 고른 것 · 지정 칸(적던 사유)이 남고, 수는 \'—\' · 까닭 · \'목록 다시 받기\' 를 보인다', () => {
    expect(names(openTwo())).toEqual(['vm-1', 'vm-2']);
    tool(VMS(BOOT)); drawVms(); let el = drawVms();
    // 칸은 새로 만들지 않는다(key 가 없다 = 적은 글이 남는다) · 빠졌다고 말하지 않는다
    expect([panels(el).length, panels(el)[0].key, names(el), panels(el)[0].props.lost]).toEqual([1, null, ['vm-1', 'vm-2'], []]);
    const t = textOf(el);
    expect(t).toContain(T.FIRST_COLLECTION_TEXT);
    expect(t).toContain('— VM · 지원 기준 표'); expect(t).not.toMatch(/0 VM/);
    expect(chipsOf(el)).toEqual(chipsOf(el).map((x) => x.replace(/[\d,]+$/, '—'))); expect(chipsOf(el)[0]).toBe('전체 —');
    expect(t).toContain(T.FIRST_EMPTY); expect(t).not.toContain('조건에 맞는 VM 이 없습니다');
    expect(t).toContain('고른 것 가운데 2대는 지금 목록에 보이지 않습니다 — vm-1 · vm-2 (vc-1). 그 vCenter 의 VM 목록을 아직 읽지 못한 것이라 고른 것에서 빼지 않았습니다.');
    expect(t).toContain('2대 선택');
    // 안내는 경고가 아니다(붉은 상자로 겁주지 않는다) · 단추로 다시 받는다
    expect(find(el, (e) => e.type === 'div' && e.props.role === 'note' && textOf(e) === T.FIRST_COLLECTION_TEXT)[0].props.className).toBe('banner');
    btn(el, '목록 다시 받기').props.onClick(); expect(W.natureWritesNow().version).toBe(1);
    // 첫 수집이 끝난 목록 — 안내가 걷히고 고른 것은 새 줄로 이어진다
    tool(VMS({ items: [VM(1, { manual: 'general', manualRev: 9 }), VM(2)] })); drawVms(); el = drawVms();
    expect([names(el), panels(el)[0].props.rows[0].manualRev, btn(el, '목록 다시 받기')]).toEqual([['vm-1', 'vm-2'], 9, undefined]);
    expect(textOf(el)).not.toMatch(/첫 수집|목록에 보이지 않습니다/); expect(textOf(el)).toContain('2 VM · 지원 기준 표');
    // 첫 수집이 끝났는데도 없으면 그때 뺀다(이름을 말한다)
    tool(VMS(BOOT)); drawVms(); drawVms(); tool(VMS({ items: [VM(2)], total: 1 })); drawVms(); el = drawVms();
    expect([names(el), panels(el)[0].props.lost.map((x) => x.name)]).toEqual([['vm-2'], ['vm-1']]);
  });
  it('아직 읽지 못해 VM 이 하나도 실리지 않은 vCenter 의 고른 줄만 붙든다 — 다른 vCenter 의 없어진 줄은 뺀다', () => {
    const b = VM(7, { vcenterId: 'vc-2', id: 'vc-2:7', vcenterName: '부산' });
    tool(VMS({ items: [VM(1), VM(2), b] })); drawVms();
    head(drawVms(), '보이는 VM 모두 선택').props.onChange({ target: { checked: true } }); btn(drawVms(), '선택한 VM 성격 지정').props.onClick(); drawVms();
    tool(VMS({ items: [VM(1)], total: 1, unreadVcs: ['vc-2'] })); drawVms(); let el = drawVms();
    expect([names(el), panels(el)[0].props.lost.map((x) => x.name)]).toEqual([['vm-1', 'vm-7'], ['vm-2']]);
    expect(textOf(el)).toContain('고른 것 가운데 1대는 지금 목록에 보이지 않습니다 — vm-7 (부산).');
    expect(textOf(el)).not.toContain(T.FIRST_COLLECTION_TEXT); expect(btn(el, '목록 다시 받기')).toBeDefined();
    // 머리 체크박스는 보이는 줄만 고르고 뺀다 — 안 보이는 고른 줄은 그대로
    expect(head(el, '보이는 VM 모두 선택').props.checked).toBe(true);
    head(el, '보이는 VM 모두 선택').props.onChange({ target: { checked: false } }); el = drawVms(); expect(names(el)).toEqual(['vm-7']);
    head(el, '보이는 VM 모두 선택').props.onChange({ target: { checked: true } }); expect(names(drawVms())).toEqual(['vm-1', 'vm-7']);
    // 그 vCenter 를 읽은 뒤에는 보통 규칙
    tool(VMS({ items: [VM(1)], total: 1 })); drawVms(); expect(names(drawVms())).toEqual(['vm-1']);
  });
  it('지정 목록 — 상태를 모르는 동안 \'다시 확인\' · \'정리 대상\' 은 \'—\'(0 이 아니다) · 지정한 수는 그대로 · 줄이 오지 않는 계정은 모두 \'—\'', () => {
    const cards = (el) => find(el, (e) => typeof e.type === 'function' && e.props.label && e.props.meta).map((e) => [e.props.label, e.props.value, e.props.meta.includes('—')]);
    const un = (i, x) => lrow(i, { state: 'unknown', why: ['unread'], present: false, ...x });
    H.slots = []; H.effects = []; tool({ ...LIST_BASE, rows: [un(1), un(2, { nature: 'general' })], total: 2, initial: true }); drawList(); let el = drawList();
    expect(cards(el).map((x) => x.slice(0, 2))).toEqual([['어플라이언스로 지정', '1'], ['일반 VM 으로 지정', '1'], ['다시 확인', '—'], ['정리 대상', '—']]);
    expect(cards(el).slice(2).map((x) => x[2])).toEqual([true, true], '사유별 수도 모른다');
    expect(chipsOf(el)).toEqual(['전체 2', '확인 못 함 2']);
    expect(textOf(el)).toContain(T.FIRST_COLLECTION_TEXT); expect(btn(el, '목록 다시 받기')).toBeDefined();
    // 지역 범위 계정은 범위가 아직 비어 줄이 오지 않는다 — 고른 것을 버리지 않고, 없다고도 하지 않는다
    H.slots = []; H.effects = []; tool({ ...LIST_BASE, rows: [lrow(1), lrow(2)], total: 2 }); drawList(); boxOf(drawList(), 'vm-1 선택').props.onChange(); drawList();
    tool({ ...LIST_BASE, rows: [], total: 0, initial: true }); drawList(); el = drawList();
    expect(cards(el).map((x) => x[1])).toEqual(['—', '—', '—', '—']); expect(chipsOf(el)).toEqual(['전체 —']);
    const t = textOf(el); expect(t).toContain(T.FIRST_EMPTY); expect(t).not.toMatch(/수동 지정이 없습니다|이 조건에 맞는 지정이 없습니다/);
    expect(t).toContain('1건 선택'); expect(t).toContain('고른 것 가운데 1건은 지금 목록에 보이지 않습니다 — vm-1 (VC1).');
    tool({ ...LIST_BASE, rows: [lrow(1), lrow(2)], total: 2 }); drawList(); el = drawList();
    expect(boxOf(el, 'vm-1 선택').props.checked).toBe(true); expect(textOf(el)).not.toMatch(/첫 수집|목록에 보이지 않습니다/);
    // 머리 체크박스는 보이는 줄만 고르고 뺀다 — 아직 읽지 못한 vCenter 의 고른 줄(목록에 없다)은 그대로 둔다(말없이 빠지지 않는다)
    const far = lrow(7, { vcenterId: 'vc-2', vcenterName: '부산' });
    H.slots = []; H.effects = []; tool({ ...LIST_BASE, rows: [lrow(1), lrow(2), far], total: 3 }); drawList(); boxOf(drawList(), 'vm-7 선택').props.onChange(); drawList();
    tool({ ...LIST_BASE, rows: [lrow(1), lrow(2)], total: 2, unreadVcs: ['vc-2'] }); drawList(); el = drawList();
    const heads = [];
    for (const on of [true, false]) { head(el, '보이는 지정 모두 선택').props.onChange({ target: { checked: on } }); el = drawList(); heads.push([head(el, '보이는 지정 모두 선택').props.checked, find(el, (e) => /^\d+건 선택$/.test(textOf(e))).map(textOf)[0], textOf(el).includes('1건은 지금 목록에 보이지 않습니다 — vm-7 (부산).')]); }
    expect(heads).toEqual([[true, '3건 선택', true], [false, '1건 선택', true]]);
    // 첫 수집이 끝난 목록이 비면 평소의 빈 목록 글
    H.slots = []; H.effects = []; tool({ ...LIST_BASE, rows: [], total: 0 }); drawList(); el = drawList();
    expect(cards(el).map((x) => x[1])).toEqual(['0', '0', '0', '0']); expect(textOf(el)).toContain('수동 지정이 없습니다');
  });
  it('순수 — 붙드는 줄의 판정 · 안 보이는 고른 줄', () => {
    const [a, b, c] = [VM(1), VM(2, { vcenterId: 'vc-2' }), VM(3)];
    expect([T.heldOf(null), T.heldOf({}), T.heldOf({ unreadVcs: [] }), T.heldOf({ unreadVcs: 'vc-2' })]).toEqual([null, null, null, null]);
    expect([a, b].map(T.heldOf({ unreadVcs: ['vc-2'] }))).toEqual([false, true]); expect([a, b].map(T.heldOf({ unreadVcs: [2] }))).toEqual([false, false]);
    expect([a, b].map(T.heldOf({ initial: true }))).toEqual([true, true]);
    expect(T.unseenPicks([], [a], [a], T.rowKey)).toEqual({ away: [], unseen: [] });
    expect(T.unseenPicks([a, b, c], [a, c], [a], T.rowKey)).toEqual({ away: [b], unseen: [b, c] });
  });
});

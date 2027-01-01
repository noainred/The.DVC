/**
 * 서버 관리자 비밀번호 일괄 변경 — 진행 탭과 공통 조각의 회귀(v3.141 점검 F축 · C축 — 재현 스크립트의 번호를 그대로 쓴다).
 *   가장 중요한 것은 F-2: 줄을 누르지 않고 보던 회차가 다른 사람이 회차를 만들자 말없이 그 회차로 바뀌었고, 같은 자리의 단추가 남의 서버 비밀번호를 바꿨다.
 *
 * 이 저장소의 웹 시험 환경에는 DOM 이 없다(vitest node). 소스 꼴만 대조하면 '연결은 돼 있는데 동작하지 않는' 결함을 못 잡으므로, 부품 함수를 작은 실행기(`mount`)로 **실제로 돌린다** —
 *   훅(state · ref · memo · effect)만 흉내 내고, 자식 부품은 react-dom/server 로 그려 글자 · 잠금을 본다. 서버 응답은 `world` 가 준다. 실제 브라우저 확인은 Chromium 으로 따로 한다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';

const world = vi.hoisted(() => ({ poll: {}, err: {}, get: {}, reply: {}, gets: [], posts: [], polled: [], asked: [], gap: false }));
vi.mock('../../../api.js', async (orig) => {
  const { useRef } = await import('react');
  return {
    ...(await orig()),
    // 실제 훅과 같은 뜻 — 경로가 비면 폴링을 멈추고 마지막 값 · 오류를 그대로 둔다
    //   물음(params)이 바뀌면 새 답이 올 때까지 값을 비운다(그 사이는 world.gap 으로 만든다)
    usePolling(path, params = {}) {
      const last = useRef({ data: null, error: null, q: null });
      const q = JSON.stringify(params);
      world.polled.push(path); world.asked.push({ path, q });
      if (path && last.current.q !== q && world.gap) return { data: null, error: null, loading: true };
      if (path) last.current = { data: world.poll[path] ?? last.current.data, error: world.err[path] || null, q };
      return { data: last.current.data, error: last.current.error, loading: false };
    },
    async fetchJson(path, params = {}) { world.gets.push({ path, params }); const v = world.get[path]; if (v instanceof Error) throw v; return typeof v === 'function' ? v(params) : (v ?? { ok: true }); },
    async postJson(path, body = {}) { world.posts.push({ path, body }); const v = world.reply[path]; if (v instanceof Error) throw v; return typeof v === 'function' ? v(body) : (v ?? { ok: true }); },
  };
});

const { default: PwRun } = await import('./PwRun.jsx');
const { default: PwRotateTool } = await import('../PwRotateTool.jsx');
const { default: DeviceFacetBar } = await import('../DeviceFacetBar.jsx');
const C = await import('./pwCommon.jsx');
const T = await import('./pwText.js');
const { serviceDownKind } = await import('../../../components/serviceDownText.js');
const { HttpError } = await import('../../../api.js');

/* ── 실행기 ─────────────────────────────────────────────────────────────── */

const HOOKS = React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentDispatcher;
const live = new Set();
/** 부품 하나를 돌린다 — 상태가 바뀌면 다시 부르고, 그린 뒤 의존성이 바뀐 effect 를 선언 순서대로 돌린다(리액트와 같은 순서). 자식은 돌리지 않는다. */
function mount(Comp, props) {
  const cells = []; let at = 0; let p = props; let out = null; let dirty = true;
  const cell = (make) => { if (at >= cells.length) cells.push(make()); return cells[at++]; };
  const same = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, k) => Object.is(x, b[k]));
  const D = {
    useState(init) {
      const c = cell(() => { const n = { v: typeof init === 'function' ? init() : init }; n.set = (u) => { const v = typeof u === 'function' ? u(n.v) : u; if (!Object.is(v, n.v)) { n.v = v; dirty = true; } }; return n; });
      return [c.v, c.set];
    },
    useRef: (v) => cell(() => ({ current: v })),
    useMemo(fn, deps) { const c = cell(() => ({})); if (!same(c.deps, deps)) { c.v = fn(); c.deps = deps; } return c.v; },
    useCallback: (fn, deps) => D.useMemo(() => fn, deps),
    useEffect(fn, deps) { const c = cell(() => ({ effect: true })); c.due = !same(c.deps, deps); c.fn = fn; c.deps = deps; },
    useContext: (ctx) => ctx._currentValue,
  };
  D.useLayoutEffect = D.useEffect;
  const flush = () => {
    for (let n = 0; dirty; n += 1) {
      if (n > 60) throw new Error('다시 그리기가 끝나지 않습니다');
      dirty = false; at = 0;
      const prev = HOOKS.current; HOOKS.current = D;
      try { out = Comp(p); } finally { HOOKS.current = prev; }
      for (const c of cells) if (c.effect && c.due) { c.due = false; if (typeof c.off === 'function') c.off(); c.off = c.fn(); }
    }
  };
  const h = {
    get tree() { return out; },
    get html() { return renderToStaticMarkup(out); },
    get text() { return plain(out); },
    props(next = {}) { p = { ...p, ...next }; dirty = true; flush(); return h; },
    async settle() { for (let k = 0; k < 12; k += 1) { await new Promise((r) => { setTimeout(r, 0); }); flush(); } return h; },
    act(fn) { const r = fn(); flush(); return r; },
    unmount() { for (const c of cells) if (typeof c.off === 'function') c.off(); live.delete(h); },
  };
  live.add(h);
  flush();
  return h;
}
const plain = (node) => renderToStaticMarkup(React.createElement(React.Fragment, null, node)).replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
/** 그려진 나무에서 조건에 맞는 요소 전부(부품은 펼치지 않는다). */
function all(node, hit, out = []) {
  if (Array.isArray(node)) { for (const x of node) all(x, hit, out); return out; }
  if (!node || typeof node !== 'object' || !node.props) return out;
  if (hit(node)) out.push(node);
  for (const [k, v] of Object.entries(node.props)) if (k === 'children' || (v && typeof v === 'object' && v.$$typeof)) all(v, hit, out);
  return out;
}
const named = (node, name) => all(node, (e) => typeof e.type === 'function' && e.type.name === name);
const panelOf = (h) => named(h.tree, 'OpPanel')[0] || null;
const rowOf = (h, id) => all(h.tree, (e) => e.type === 'tr' && e.key === id)[0];
const btns = (h, re) => all(h.tree, (e) => e.type === 'button' && re.test(plain(e.props.children)));
const btn = (h, re) => { const a = btns(h, re); if (a.length !== 1) throw new Error(`단추 ${re} — ${a.length}개`); return a[0]; };
const locked = (h, re) => !!btn(h, re).props.disabled;
/** 사람이 누르는 것 — 잠긴 단추는 눌리지 않는다. */
async function press(h, re) { const b = btn(h, re); if (b.props.disabled) throw new Error(`잠긴 단추입니다: ${re}`); h.act(() => b.props.onClick()); await h.settle(); }
const typeOtp = (h, v) => h.act(() => named(h.tree, 'OtpField')[0].props.onChange(v));
const boxesIn = (h) => all(h.tree, (e) => e.type === 'input' && e.props.type === 'checkbox');

beforeEach(() => { for (const k of ['poll', 'err', 'get', 'reply']) world[k] = {}; world.gets.length = 0; world.posts.length = 0; world.polled.length = 0; world.asked.length = 0; world.gap = false; });
afterEach(() => { for (const h of [...live]) h.unmount(); });

/* ── 재료 ───────────────────────────────────────────────────────────────── */

const T0 = 1_760_000_000_000;
const by = (o = {}) => ({ pending: 0, running: 0, sent: 0, changed: 0, 'verify-pending': 0, check: 0, reverted: 0, mismatch: 0, unreachable: 0, failed: 0, excluded: 0, skipped: 0, other: 0, ...o });
const ATT = ['reverted', 'check', 'sent', 'verify-pending', 'failed', 'mismatch'];
const sum = (o = {}) => { const b = by(o); return { total: Object.values(b).reduce((x, y) => x + y, 0), by: b, done: b.changed + b.skipped, attention: ATT.reduce((n, k) => n + b[k], 0), untouched: 0, active: b.running }; };
const opRow = (id, o = {}) => ({ id, campaign: `작전 ${id}`, title: '', kind: 'os', scope: 'keys', status: 'idle', phase: 'created', wave: -1, lastWave: 3, running: false, createdBy: 'op1', createdAt: T0, updatedAt: 1, note: '', summary: sum({ pending: 6 }), ...o });
const LABELS = { state: { changed: '변경됨', pending: '대기', mismatch: '후보 불일치', check: '확인 필요', sent: '보냄 · 결과 모름', failed: '변경 거절', unreachable: '닿지 못함' }, reason: {}, kind: { 'vm-linux': 'VM Linux' }, issue: {}, escalation: {} };
const statusOf = (ops, o = {}) => ({ ok: true, authEnabled: true, me: 'op1', key: { ok: true }, ops, labels: LABELS, attention: ATT, settingsApprovers: 1, ...o });
const opFull = (o = {}) => ({
  ...opRow('op-a', { phase: 'wave', wave: 0, summary: sum({ pending: 4, changed: 2 }) }), sharedStore: true, sharedRejudge: true, cfg: { method: 'random', pilotCount: 2, scope: {} },
  settings: { twoPerson: true, waves: [10, 50, 100] }, lastWave: 3, waveCount: 4, candidates: 1, plannedValues: 4, prechecked: 6, stages: { min: 0, max: 0, mixed: false }, corps: [{ corp: 'vc-a', corpName: '서울', summary: sum({ pending: 4, changed: 2 }), stage: null }], approval: null, ...o,
});
/** 서버의 목록 한 줄 — 점검 결과 칸(preState)은 서버처럼 보이는 상태와 맞춘다(아직 대기인데 다른 상태로 보이면 그것이 점검 결과다). */
const row = (key, o = {}) => ({ key, corp: 'vc-a', corpName: '서울', exec: 'local', kind: 'vm-linux', type: 'vm-linux', name: `srv-${key}`, ip: '10.1.0.1', wave: -1, pilot: false, state: 'pending', rawState: 'pending', reason: '', detail: '', prechecked: true, preState: o.prechecked === false ? '' : (o.rawState ?? 'pending') === 'pending' ? (o.state ?? 'pending') : 'pending', accounts: [], twin: null, twinMemo: null, doneAt: null, ...o });
const P = '/admin/pwrotate/ops/op-a';
const PV = { ok: true, wave: 1, resume: false, isLast: false, lastWave: 3, count: 4, behind: 0, elsewhere: 0, byCorp: { 'vc-a': 4 }, keys: [], needApproval: false };
const SEEN = { wave: 1, count: 4 };   // 화면에 보인 단계 · 대수 — 그 사이 달라졌으면 서버가 시작하지 않는다
/** 회차 상자를 띄운다 — op · 서버 줄 · 미리보기를 정해 준다. */
/** 위 목록의 한 줄 — 서버처럼 승인 대기를 참 · 거짓으로만 싣는다. */
const listRow = (op) => ({ ...op, approvalPending: !!op.approval && !op.approval.approvedAt });
async function panel(op, { rows = [], preview = PV, status = {}, closeNote = null, otp = '123456', onNote, onPin, reread } = {}) {
  world.poll[P] = { ok: true, op }; world.get[`${P}/targets`] = rows instanceof Error || typeof rows === 'function' ? rows : { ok: true, rows }; world.get[`${P}/wave-preview`] = preview;
  const host = mount(PwRun, { status: statusOf([listRow(op)], status), go() {}, reread });
  const el = panelOf(host); host.unmount();
  const h = mount(el.type, { ...el.props, closeNote, ...(onNote ? { onNote } : {}), ...(onPin ? { onPin } : {}) });
  await h.settle();
  if (otp && named(h.tree, 'OtpField').length) typeOtp(h, otp);
  return h;
}
const repoll = async (h, op) => { world.poll[P] = { ok: true, op }; h.props(); await h.settle(); };
const hint = (o) => T.nextHint(opFull(o));

/** 벽시계를 손으로 돌린다 — 1초가 넘는 타이머는 붙잡아 두고(그 시각이 되면 부른다), 탭이 숨는 것 · 다시 보이는 것을 흉내 낸다. */
function wall(start) {
  let now = start; let no = 0; const late = new Map(); const seen = new Set(); const real = [globalThis.setTimeout, globalThis.clearTimeout];
  const doc = { hidden: false, addEventListener: (_k, f) => seen.add(f), removeEventListener: (_k, f) => seen.delete(f) };
  const spy = vi.spyOn(Date, 'now').mockImplementation(() => now);
  vi.stubGlobal('setTimeout', (f, ms, ...rest) => { if (!(ms > 1000)) return real[0](f, ms, ...rest); no += 1; late.set(-no, { f, at: now + ms }); return -no; });
  vi.stubGlobal('clearTimeout', (t) => { if (!late.delete(t)) real[1](t); });
  vi.stubGlobal('document', doc);
  return { doc, seen, late, off() { spy.mockRestore(); vi.unstubAllGlobals(); },
    async pass(h, ms) { now += ms; for (const [k, t] of [...late]) if (t.at <= now) { late.delete(k); h.act(t.f); } await h.settle(); } };
}

/* ══ F-2 — 보던 회차가 말없이 바뀌지 않는다 ══ */

describe('F-2 진행 탭이 보이는 회차', () => {
  const A = opRow('op-a'); const B = opRow('op-b', { createdBy: 'op2' }); const D = opRow('op-c');

  it('줄을 누르지 않고 보던 회차는 다른 사람이 회차를 만들어도 그대로다(목록 맨 앞에 새 열린 회차가 온다)', () => {
    const h = mount(PwRun, { status: statusOf([A]), go() {} });
    expect(panelOf(h).props.id).toBe('op-a');
    h.props({ status: statusOf([B, A]) });
    expect(panelOf(h).props.id).toBe('op-a');
    h.props({ status: statusOf([D, B, A]) });
    expect(panelOf(h).props.id).toBe('op-a');
    // 보던 회차가 닫혀도(다른 사람이 닫음) 상자는 그 회차다 — 열린 다른 회차로 넘어가지 않는다
    h.props({ status: statusOf([D, B, { ...A, status: 'done' }]) });
    expect(panelOf(h).props.id).toBe('op-a');
    expect(panelOf(h).props.closeNote).toBe(null);   // 옮겨 온 것이 아니므로 아무 말도 하지 않는다
  });

  it('목록을 처음 읽었을 때 비어 있었으면(회차 없음) 그 뒤 처음 보인 회차를 굳힌다', () => {
    const h = mount(PwRun, { status: statusOf([]), go() {} });
    expect(panelOf(h)).toBe(null);
    h.props({ status: statusOf([A]) }); expect(panelOf(h).props.id).toBe('op-a');
    h.props({ status: statusOf([B, A]) }); expect(panelOf(h).props.id).toBe('op-a');
    // 목록이 잠깐 비었다 돌아와도(갱신 오류) 그 회차다
    h.props({ status: statusOf([]) }); h.props({ status: statusOf([B, A]) });
    expect(panelOf(h).props.id).toBe('op-a');
  });

  it('사람이 줄을 누르면 그 회차로 바뀌고, 그 뒤에도 그대로다', () => {
    const h = mount(PwRun, { status: statusOf([B, A]), go() {} });
    expect(panelOf(h).props.id).toBe('op-b');
    h.act(() => rowOf(h, 'op-a').props.onClick());
    expect(panelOf(h).props.id).toBe('op-a');
    h.props({ status: statusOf([D, B, A]) });
    expect(panelOf(h).props.id).toBe('op-a');
  });

  it('고른 회차가 목록에서 사라졌을 때만 기본 선택으로 옮기고, 그 사실을 상자 위에 적는다(상자가 새로 만들어져 OTP 칸이 빈다)', async () => {
    const h = mount(PwRun, { status: statusOf([B, A]), go() {} });
    h.act(() => rowOf(h, 'op-a').props.onClick());
    const before = panelOf(h).key;
    h.props({ status: statusOf([D, B]) });
    expect(panelOf(h).props.id).toBe('op-c');
    expect(panelOf(h).key).not.toBe(before);   // key 가 다르면 리액트가 상자(OTP 칸 포함)를 새로 만든다
    expect(panelOf(h).props.closeNote.text).toBe(T.MOVED_TEXT);
    // 그 뒤로는 다시 굳는다
    h.props({ status: statusOf([opRow('op-e'), D, B]) });
    expect(panelOf(h).props.id).toBe('op-c');
    const p = await panel(opFull(), { closeNote: panelOf(h).props.closeNote });
    expect(p.text).toContain('보던 회차를 목록에서 찾지 못해 다른 회차를 보이고 있습니다'); expect(all(p.tree, (e) => e.props['data-pw-top-note'] === '')[0].props.role).toBe('alert');
    // 위 한 줄은 위에만, 닫기 결과는 닫힌 상자에만 — 같은 글이 두 번 보이지 않는다
    const times = (h, t) => h.text.split(t).length - 1; const shut = opFull({ status: 'done', summary: sum({ changed: 6 }) });
    expect(times(await panel(shut, { closeNote: panelOf(h).props.closeNote }), T.MOVED_TEXT)).toBe(1); expect(times(await panel(shut, { closeNote: { ok: true, text: '회차를 닫았습니다.' } }), '회차를 닫았습니다.')).toBe(1);
  });

  it('사람이 줄을 고르면 ‘다른 회차를 보이고 있습니다’ 는 거둔다 — 스스로 고른 회차에 그 말이 다시 붙지 않는다(만든 직후의 결과는 그대로)', () => {
    const made = { ok: true, text: '만들었습니다', top: 'created' }; let notes = { 'op-b': made };
    const h = mount(PwRun, { status: statusOf([B, A]), go() {}, notes, setNotes: (u) => { notes = typeof u === 'function' ? u(notes) : u; } });
    h.act(() => rowOf(h, 'op-a').props.onClick()); h.props({ status: statusOf([D, B]) }); expect(notes['op-c'].top).toBe('moved'); h.props({ notes });
    h.act(() => rowOf(h, 'op-b').props.onClick()); h.props({ notes }); h.act(() => rowOf(h, 'op-c').props.onClick()); h.props({ notes });
    expect(panelOf(h).props.id).toBe('op-c'); expect(panelOf(h).props.closeNote).toBe(null); expect(notes['op-b']).toBe(made);
  });

  it('굳히는 순간에 사람이 다른 줄을 눌렀으면 그 선택이 먼저다', () => {
    let sel = '';
    const setSel = (u) => { sel = typeof u === 'function' ? u('op-b') : u; };   // 부모의 지금 값은 이미 사람이 고른 op-b
    mount(PwRun, { status: statusOf([A, B]), go() {}, sel: '', setSel, notes: {}, setNotes() {} });
    expect(sel).toBe('op-b');
  });

  it('방금 만든 회차는 목록에 아직 없어도 열리고, 다른 탭을 다녀와도 그대로다', () => {
    const h = mount(PwRun, { status: statusOf([A]), go() {}, openOp: 'op-new' });
    expect(panelOf(h).props.id).toBe('op-new');
    // 다른 탭을 다녀오면 진행 탭이 새로 만들어진다 — 고른 회차(sel)는 도구가 갖고 있다. 목록은 아직 옛것이다
    let sel = 'op-new'; const notes = [];
    const again = mount(PwRun, { status: statusOf([A]), go() {}, openOp: '', sel, setSel: (u) => { sel = typeof u === 'function' ? u(sel) : u; }, notes: {}, setNotes: (u) => notes.push(u) });
    expect(panelOf(again).props.id).toBe('op-new');
    expect(sel).toBe('op-new'); expect(notes).toEqual([]);
  });

  it('기본 선택의 순서는 그대로다 — 닫히지 않은 첫 회차 → 없으면 목록의 첫 회차', () => {
    expect(T.pickOp('', [{ id: 'x', status: 'done' }, { id: 'y', status: 'paused' }])).toBe('y');
    const h = mount(PwRun, { status: statusOf([{ ...B, status: 'done' }, A]), go() {} });
    expect(panelOf(h).props.id).toBe('op-a');
    expect(T.holdOp('', '')).toBe(null); expect(T.holdOp('a', 'a')).toBe(null);
    expect(T.holdOp('', 'a')).toEqual({ sel: 'a', moved: false }); expect(T.holdOp('a', 'b')).toEqual({ sel: 'b', moved: true });
  });
});

/* ══ F-29 — 주소에 회차를 싣는다 ══ */

/** 가짜 브라우저 — 주소 해시 · 이력만. 해시를 바꾸면 이력이 쌓이고 hashchange 가 난다(replaceState 는 둘 다 아니다). */
function fakeWindow(hash) {
  const heard = new Set(); const stack = [hash]; let at = 0;
  const w = {
    location: { get hash() { return stack[at]; }, set hash(v) { if (v === stack[at]) return; stack.splice(at + 1); stack.push(v); at += 1; w.fire(); } },
    history: { replaceState: (s, t, url) => { stack[at] = url; } },
    addEventListener: (n, f) => { if (n === 'hashchange') heard.add(f); }, removeEventListener: (n, f) => { if (n === 'hashchange') heard.delete(f); },
    fire: () => { for (const f of [...heard]) f(); }, back: () => { at -= 1; w.fire(); }, get depth() { return stack.length; },
  };
  return w;
}
describe('F-29 주소에 회차를 싣는다', () => {
  const A = opRow('op-a'); const B = opRow('op-b');
  let tool; let child;
  const status = (ops, o) => { world.poll['/admin/pwrotate/status'] = statusOf(ops, o); };
  /** 도구를 다시 그리고 진행 탭에도 새 값을 넘긴다(상태가 도구에 있으므로 몇 번 오간다). */
  const sync = () => { for (let k = 0; k < 6; k += 1) { tool.props(); const el = named(tool.tree, 'PwRun')[0]; if (!el) { child?.unmount(); child = null; return; } if (child) child.props(el.props); else child = mount(el.type, el.props); } };
  const open = (hash) => { globalThis.window = fakeWindow(hash); child = null; tool = mount(PwRotateTool, {}); sync(); };
  const shown = () => panelOf(child)?.props.id;
  const tab = (re) => { tool.act(() => btn(tool, re).props.onClick()); sync(); };
  afterEach(() => { for (const h of [...live]) h.unmount(); delete globalThis.window; });

  it('주소 읽기 — 회차 id 에 쓰는 글자만, 64자까지', () => {
    expect(T.hashOp('#/tools/pwrotate/run/op-1a2b')).toBe('op-1a2b');
    expect(T.hashOp('#/tools/pwrotate/run')).toBe(''); expect(T.hashOp('#/tools/pwrotate/new/op-1')).toBe(''); expect(T.hashOp('#/tools/other/run/op-1')).toBe(''); expect(T.hashOp('')).toBe(''); expect(T.hashOp(null)).toBe('');
    expect(T.hashOp('#/tools/pwrotate/run/../../x')).toBe('');
    expect(T.hashOp('#/tools/pwrotate/run/op-1?x=1')).toBe('op-1');
    expect(T.hashOp(`#/tools/pwrotate/run/${'a'.repeat(200)}`)).toHaveLength(64);
    expect(T.runHash('op-1')).toBe('#/tools/pwrotate/run/op-1'); expect(T.runHash('')).toBe('#/tools/pwrotate/run'); expect(T.hashOp(T.runHash('op-1'))).toBe('op-1');
    expect(T.isRunHash('#/tools/pwrotate/run')).toBe(true); expect(T.isRunHash('#/tools/pwrotate/run/op-1')).toBe(true); expect(T.isRunHash('#/tools/pwrotate/running')).toBe(false);
    for (const h of ['#/tools/pwrotate', '#/tools/pwrotate/', '#tools/pwrotate']) expect(T.isRunHash(h), h).toBe(true);   // 탭을 적지 않은 주소는 진행 탭이다
    for (const h of ['#/tools/pwrotate/ledger', '#/tools/pwrotate/ledger/run', '#/tools/pwrotate2', '#/tools', '', null]) expect(T.isRunHash(h), String(h)).toBe(false);
  });

  it('보던 회차가 주소에 실리고(이력은 쌓이지 않는다), 그 주소로 열면 같은 회차다 — 새 회차가 맨 앞에 있어도', () => {
    status([A]); open('#/tools/pwrotate/run');
    expect(shown()).toBe('op-a'); expect(window.location.hash).toBe('#/tools/pwrotate/run/op-a'); expect(window.depth).toBe(1);
    status([B, A]); child.unmount(); tool.unmount(); open('#/tools/pwrotate/run/op-a');   // 새로고침
    expect(shown()).toBe('op-a');
    child.act(() => rowOf(child, 'op-b').props.onClick()); sync();
    expect(shown()).toBe('op-b'); expect(window.location.hash).toBe('#/tools/pwrotate/run/op-b'); expect(window.depth).toBe(1);
  });

  it('도구를 막 열었을 때 주소의 회차가 첫 화면부터 보인다 — 다른 회차가 잠깐이라도 보이지 않는다', () => {
    status([B, A]); globalThis.window = fakeWindow('#/tools/pwrotate/run/op-a');
    tool = mount(PwRotateTool, {}); const el = named(tool.tree, 'PwRun')[0];
    world.polled.length = 0;
    const seen = []; const Spy = (p) => { const t = el.type(p); seen.push(named(t, 'OpPanel')[0]?.props.id); return t; };
    mount(Spy, el.props);
    expect([...new Set(seen)]).toEqual(['op-a']);
  });

  it('다른 탭의 주소는 건드리지 않고, 돌아오면 보던 회차다', () => {
    status([B, A]); open('#/tools/pwrotate/run/op-a');
    tab(/^비밀번호 원장$/); expect(window.location.hash).toBe('#/tools/pwrotate/ledger');
    tab(/^진행$/); expect(shown()).toBe('op-a'); expect(window.location.hash).toBe('#/tools/pwrotate/run/op-a');
    // 이미 진행 탭에서 ‘진행’ 을 또 눌러도 주소에 회차가 남는다
    tab(/^진행$/); expect(window.location.hash).toBe('#/tools/pwrotate/run/op-a'); expect(shown()).toBe('op-a');
  });

  it('도구 메뉴를 다시 눌러 탭도 회차도 없는 주소가 돼도 보던 회차를 다시 채운다 — 진행 탭에서도, 다른 탭에서도(그대로 새로고침하면 다른 회차가 열렸다)', () => {
    status([B, A]); open('#/tools/pwrotate/run/op-a');
    window.location.hash = '#/tools/pwrotate'; sync(); expect(shown()).toBe('op-a'); expect(window.location.hash).toBe('#/tools/pwrotate/run/op-a');
    tab(/^비밀번호 원장$/); window.location.hash = '#/tools/pwrotate'; sync(); expect(shown()).toBe('op-a'); expect(window.location.hash).toBe('#/tools/pwrotate/run/op-a');
  });

  it('열려 있는 화면의 주소가 다른 회차로 바뀌면(받은 링크 · 뒤로 가기) 그 회차를 연다', () => {
    status([B, A]); open('#/tools/pwrotate/run/op-a');
    window.location.hash = '#/tools/pwrotate/run/op-b'; sync(); expect(shown()).toBe('op-b');
    window.back(); sync(); expect(shown()).toBe('op-a');
    window.location.hash = '#/tools/pwrotate/run/op-z'; sync(); expect(shown()).toBe('op-z'); window.back(); sync(); expect(shown()).toBe('op-a');   // 목록에 아직 없는 회차의 링크도 그 회차를 연다(다른 회차를 대신 보이지 않는다)
    tab(/^비밀번호 원장$/); window.location.hash = '#/tools/pwrotate/run/op-b'; sync(); expect(shown()).toBe('op-b');
  });

  it('주소의 회차가 목록에 없으면 다른 회차를 대신 보이지 않는다 — 없는 회차라고 말하고 조회를 멈춘다', async () => {
    status([A]); open('#/tools/pwrotate/run/op-gone'); expect(shown()).toBe('op-gone');
    const gone = Object.assign(new Error('없는 회차입니다'), { status: 404 });
    world.err['/admin/pwrotate/ops/op-gone'] = '없는 회차입니다'; world.get['/admin/pwrotate/ops/op-gone/targets'] = gone;
    const el = panelOf(child); const p = mount(el.type, el.props); await p.settle();
    expect(p.html).toContain('없는 회차입니다');
    world.polled.length = 0; p.props(); expect(world.polled).toEqual([null]);
    // 잠깐의 오류(연결 · 503)는 멈추지 않는다
    world.get['/admin/pwrotate/ops/op-gone/targets'] = Object.assign(new Error('잠시 뒤'), { status: 503 });
    const p2 = mount(el.type, el.props); await p2.settle(); world.polled.length = 0; p2.props(); expect(world.polled).toEqual(['/admin/pwrotate/ops/op-gone']);
    // 이미 읽은 회차는 목록 조회 한 번의 404 로 멈추지 않는다
    const h = await panel(opFull()); world.get[`${P}/targets`] = gone; h.act(() => btn(h, /^목록 새로고침$/).props.onClick()); await h.settle(); world.polled.length = 0; h.props(); expect(world.polled).toEqual([P]);
  });

  it('새 회차를 만들면 그 회차를 열고 결과 한 줄을 상자 위에 보인다(다음 동작을 시작하면 거둔다)', async () => {
    status([A]); open('#/tools/pwrotate/new');
    const note = { ok: true, text: '대상 201대 가운데 바꿀 수 있는 서버 180대 · 제외 21대' };
    tool.act(() => named(tool.tree, 'PwNew')[0].props.onCreated('op-new', note)); sync();
    expect(shown()).toBe('op-new'); expect(window.location.hash).toBe('#/tools/pwrotate/run/op-new');
    expect(panelOf(child).props.closeNote.text).toBe(note.text);
    const seen = []; const p = await panel(opFull(), { closeNote: panelOf(child).props.closeNote, onNote: (id, n) => seen.push([id, n]) });
    expect(p.text).toContain(note.text);
    expect(all(p.tree, (e) => e.props['data-pw-top-note'] === '')[0].props.role).toBe('status');
    await press(p, /^점검 안 한 서버 점검$/);
    expect(seen).toEqual([['op-a', { ...note, top: 'created', shown: true }], ['op-a', null]]);
  });

  it('만든 직후의 결과 · 회차가 옮겨졌다는 말은 처음 나타날 때 한 번만 보이는 자리로 옮긴다 — 다른 회차를 보고 돌아왔을 때는 화면을 움직이지 않는다', async () => {
    const line = (h) => all(h.tree, (e) => e.props['data-pw-top-note'] === '')[0]; const pulls = (e) => { if (typeof e.ref !== 'function') return 0; const n = []; e.ref({ scrollIntoView: (o) => n.push(o) }); e.ref(null); expect(n).toEqual([{ block: 'nearest' }]); return n.length; };
    for (const [top, ok] of [['created', true], ['created', false], ['moved', false]]) {
      const first = { ok, text: '결과 한 줄', top }; let note = first; const h = await panel(opFull(), { closeNote: first, onNote: (_id, n) => { note = n; } });
      expect(line(h).props.style.scrollMarginBlock, '고정된 머리띠와 아래 띠를 비킨다').toBe('110px 70px'); expect(pulls(line(h))).toBe(1); expect(note).toEqual({ ...first, shown: true });
      h.props({ closeNote: note }); expect([pulls(line(h)), plain(line(h))]).toEqual([0, '결과 한 줄']); expect(line(await panel(opFull(), { closeNote: note, onNote: () => { throw new Error('다시 적지 않는다'); } })).ref ?? null).toBe(null);
    }
    const seen = []; await panel(opFull({ status: 'done', summary: sum({ changed: 6 }) }), { closeNote: { ok: true, text: '회차를 닫았습니다.' }, onNote: (...a) => seen.push(a) }); expect(seen, '닫힌 상자의 결과는 이 규칙이 아니다').toEqual([]);
  });

  it('만들기의 응답이 늦게 와 이미 다른 화면을 보고 있으면 그 화면을 바꾸지 않는다(문구만 그 회차에 남긴다)', () => {
    status([A]); open('#/tools/pwrotate/new');
    const made = named(tool.tree, 'PwNew')[0].props.onCreated;
    tab(/^진행$/); expect(shown()).toBe('op-a');
    tool.act(() => made('op-new', { ok: false, text: '만들었습니다' })); sync();
    expect(shown()).toBe('op-a'); expect(window.location.hash).toBe('#/tools/pwrotate/run/op-a');
    status([opRow('op-new'), A]); sync(); expect(shown()).toBe('op-a');
    child.act(() => rowOf(child, 'op-new').props.onClick()); sync();
    expect(panelOf(child).props.closeNote).toMatchObject({ ok: false, text: '만들었습니다' });   // 넣지 못한 서버가 있다는 결과(ok:false)를 성공처럼 보이지 않는다
    // 문구 없이 불러도(옛 새 회차 탭) 열린다
    tab(/^새 회차$/); tool.act(() => named(tool.tree, 'PwNew')[0].props.onCreated('op-x')); sync(); expect(shown()).toBe('op-x'); expect(panelOf(child).props.closeNote).toBe(null);
  });

  /* 2차 E-6 — 만들기를 누른 폼과 응답이 왔을 때 화면의 폼이 다른 것일 수 있다(재현: 두 번째 폼을 적는 중에 회차 화면으로 넘어가고 고른 서버 · 작전 이름이 사라졌다) */
  const newTab = () => named(tool.tree, 'PwNew')[0]?.props;
  const lateOf = () => all(tool.tree, (e) => e.props['data-pw-late'] === '')[0];
  const startFrom = (name, p) => { tab(/^대상$/); tool.act(() => named(tool.tree, 'PwTargets')[0].props.onNew(p)); sync(); expect(newTab().preset, name).toBe(p); };
  const NOTE = { ok: true, text: '회차를 만들었습니다 — 대상 2대 가운데 바꿀 수 있는 서버 2대.' };

  it('E-6 만들기를 누른 폼을 그대로 보고 있으면, 기다리는 동안 상태 조회로 틀이 몇 번을 다시 그려져도 그 회차로 옮긴다', () => {
    const asked = () => world.asked.filter((a) => a.path === '/admin/pwrotate/status').at(-1).q;
    status([A]); open('#/tools/pwrotate/targets'); startFrom('폼', { keys: ['k1'] }); const made = newTab().onCreated;
    for (let i = 0; i < 3; i += 1) { status([A]); sync(); }
    const q = asked(); tool.act(() => made('op-new', NOTE)); sync();
    expect(shown()).toBe('op-new'); expect(window.location.hash).toBe('#/tools/pwrotate/run/op-new'); expect(lateOf()).toBe(undefined); expect(panelOf(child).props.closeNote).toMatchObject({ ok: true, text: NOTE.text });
    expect(asked()).not.toBe(q);   // 목록에 새 회차가 곧바로 보이게 상태를 한 번 더 읽는다
    tab(/^새 회차$/); expect(newTab().preset).toBe(null);   // 이미 쓴 범위로 다음 폼을 열지 않는다
  });

  it('E-6 만들기를 누른 뒤 다른 폼을 새로 열었으면 늦게 온 응답이 그 폼을 덮지 않는다 — 알림 한 줄만, 새 폼의 범위도 그대로', () => {
    status([A]); open('#/tools/pwrotate/targets'); const P1 = { keys: ['k1', 'k2'] }; const P2 = { keys: ['k9'] };
    startFrom('폼 1', P1); const made = newTab().onCreated;
    startFrom('폼 2', P2);
    tool.act(() => made('op-new', NOTE)); sync();
    expect(window.location.hash).toBe('#/tools/pwrotate/new'); expect(newTab().preset).toBe(P2);
    expect(plain(lateOf())).toContain(NOTE.text); expect(lateOf().props.role).toBe('status');
    expect(plain(lateOf())).toContain('지금 화면은 그대로 두었습니다'); expect(plain(lateOf())).not.toContain('작전 op-new');   // 목록에 아직 없으면 이름을 적지 않는다
    status([opRow('op-new'), A]); sync(); expect(plain(lateOf())).toContain('작전 op-new');   // 상태를 다시 읽으면 어느 작전인지 말한다
    // 그 회차를 열면 결과가 그 회차 상자 위에 있고, 틀의 알림은 거둔다
    tab(/^진행$/); expect(lateOf()).toBe(undefined);
    child.act(() => rowOf(child, 'op-new').props.onClick()); sync(); expect(shown()).toBe('op-new'); expect(panelOf(child).props.closeNote).toMatchObject({ ok: true, text: NOTE.text, top: 'created' });
  });

  it('E-6 두 번째 폼이 같은 범위를 이어 받아 열려 있어도 그 범위를 거두지 않는다(적는 중에 범위가 전체로 넓어지지 않게) · 다른 탭이면 쓴 범위만 거둔다', () => {
    status([A]); open('#/tools/pwrotate/targets'); const P1 = { folder: { vcenterId: 'vc-a', path: '/a' } };
    startFrom('폼 1', P1); const made = newTab().onCreated;
    tab(/^진행$/); tab(/^새 회차$/); expect(newTab().preset).toBe(P1);
    tool.act(() => made('op-new', NOTE)); sync(); expect(newTab().preset).toBe(P1); expect(window.location.hash).toBe('#/tools/pwrotate/new');
    // 폼이 닫힌 채 다른 탭을 보고 있으면 이미 쓴 범위는 거둔다(다음에 여는 폼이 끝난 범위로 시작하지 않게)
    const again = newTab().onCreated; tab(/^비밀번호 원장$/); tool.act(() => again('op-2', NOTE)); sync();
    expect(window.location.hash).toBe('#/tools/pwrotate/ledger'); expect(plain(lateOf())).toContain(NOTE.text);
    tab(/^새 회차$/); expect(newTab().preset).toBe(null); expect(lateOf()).toBe(undefined);
    // 그 사이 다른 범위를 골라 두었으면 그것은 남긴다
    const P2 = { keys: ['k9'] }; startFrom('폼 3', P1); const late = newTab().onCreated; startFrom('폼 4', P2); tab(/^비밀번호 원장$/);
    tool.act(() => late('op-3', NOTE)); sync(); tab(/^새 회차$/); expect(newTab().preset).toBe(P2);
  });

  it('E-6 응답이 왔을 때 이미 그 회차를 보고 있으면 ‘그 회차는 목록에서 여세요’ 라고 하지 않는다 — 결과는 그 회차 상자 위에 있다', () => {
    status([A]); open('#/tools/pwrotate/new'); const made = newTab().onCreated; tab(/^진행$/);
    status([opRow('op-new'), A]); sync(); child.act(() => rowOf(child, 'op-new').props.onClick()); sync(); expect(shown()).toBe('op-new');
    tool.act(() => made('op-new', NOTE)); sync(); expect(lateOf()).toBe(undefined); expect(panelOf(child).props.closeNote).toMatchObject({ ok: true, text: NOTE.text });
    // 같은 탭이어도 다른 회차를 보고 있으면 알린다
    tab(/^새 회차$/); const two = newTab().onCreated; tab(/^진행$/); tool.act(() => two('op-3', NOTE)); sync(); expect(shown()).toBe('op-new'); expect(plain(lateOf())).toContain('목록에서 여세요');
    child.act(() => rowOf(child, 'op-a').props.onClick()); sync(); expect(shown()).toBe('op-a'); expect(lateOf()).toBe(undefined);   // 탭은 그대로여도 회차를 옮기면 거둔다
    // 그 회차를 열어 둔 채 다른 탭으로 갔으면 알린다(상자 위의 한 줄은 지금 보이지 않는다) · 문구를 주지 않은 응답이면 만들었다고만 말한다
    tab(/^새 회차$/); const three = newTab().onCreated; tab(/^진행$/); child.act(() => rowOf(child, 'op-new').props.onClick()); sync(); tab(/^비밀번호 원장$/);
    tool.act(() => three('op-new')); sync(); expect(plain(lateOf())).toContain('회차를 만들었습니다.'); expect(lateOf().props.style.color).toBe('var(--green)');
  });

  it('E-21 회차를 만들거나 동작이 끝나면 상태를 한 번 더 읽는다 — 다시 읽는 동안 앞의 값을 그대로 보이고(탭이 새로 만들어지지 않는다), 주기 조회는 하나다', () => {
    const asked = () => world.asked.filter((a) => a.path === '/admin/pwrotate/status').map((a) => a.q);
    status([A]); open('#/tools/pwrotate/run'); expect(new Set(asked())).toEqual(new Set(['{}']));
    const before = named(tool.tree, 'PwRun')[0]; world.gap = true; status([opRow('op-a', { status: 'done' })]);
    tool.act(() => before.props.reread()); expect(asked().at(-1)).not.toBe('{}');
    const now = named(tool.tree, 'PwRun')[0]; expect(now.props.status.ops[0].status).toBe('idle');   // 아직 답이 없다 — 앞의 값 그대로(읽는 중 화면으로 바뀌지 않는다)
    world.gap = false; tool.props(); expect(named(tool.tree, 'PwRun')[0].props.status.ops[0].status).toBe('done');
    const q = asked().at(-1); tool.act(() => named(tool.tree, 'PwRun')[0].props.reread()); expect(asked().at(-1)).not.toBe(q);   // 누를 때마다 다시 읽는다
    // 아홉 탭이 모두 받는다
    for (const [k, name] of [[/^새 회차$/, 'PwNew'], [/^VM 폴더$/, 'PwFolder'], [/^대상$/, 'PwTargets'], [/^정책 준수$/, 'PwPolicy'], [/^비밀번호 원장$/, 'PwLedger'], [/^로그인 정보 종합$/, 'PwSurvey'], [/^AD 연결$/, 'PwAd'], [/^설정$/, 'PwSettings']]) { tab(k); expect(typeof named(tool.tree, name)[0].props.reread, name).toBe('function'); }
  });

  it('E-6 넣지 못한 결과(ok:false)는 성공처럼 보이지 않는다 · 도구를 떠난 뒤 온 응답은 화면을 도구로 끌고 오지 않는다', () => {
    status([A]); open('#/tools/pwrotate/new'); const made = newTab().onCreated; tab(/^비밀번호 원장$/);
    tool.act(() => made('op-new', { ok: false, text: '바꿀 수 있는 서버가 한 대도 없습니다 — 회차는 만들어졌습니다.' })); sync();
    expect(lateOf().props.style.color).toBe('var(--red)'); expect(plain(lateOf())).toContain('한 대도 없습니다');
    tab(/^새 회차$/); const last = newTab().onCreated; child?.unmount(); tool.unmount(); window.location.hash = '#/overview';
    last('op-9', NOTE); expect(window.location.hash).toBe('#/overview');
  });
});

/* ══ 2차 E-14 — 한글이 낱말 가운데서 꺾이지 않는다 ══ */

describe('E-14 낱말 꺾임', () => {
  it('도구 뿌리에 keep-all + 긴 글자는 끊기 — 물려받는 속성이라 아홉 탭과 확인 · 열람 창(그 자리에 그려지는 공용 Modal)까지 이어진다', () => {
    globalThis.window = fakeWindow('#/tools/pwrotate/run'); world.poll['/admin/pwrotate/status'] = statusOf([]);
    const h = mount(PwRotateTool, {}); const root = all(h.tree, (e) => e.props['data-pwrotate'] === '')[0];
    // anywhere 가 아니라 break-word — anywhere 는 칸의 최소 폭까지 줄여, 긴 법인 이름(36자부터 · 400px) 옆의 대수 ‘16’ 이 ‘1/6’ 두 줄로 꺾였다
    expect(root.props.style).toMatchObject({ wordBreak: 'keep-all', overflowWrap: 'break-word' });
    h.unmount(); delete globalThis.window;
  });
  it('공용 필터 막대의 법인 단추: 이름은 줄 안에 들 때까지 꺾고 옆의 대수는 꺾지 않는다 — keep-all 로는 띄어쓰기 없는 이름이 한 덩어리라 400px 에서 22자부터 가로로 넘쳤다(36자 210px)', () => {
    const read = (f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8');
    expect(read('../PwRotateTool.jsx')).toContain("import './pwrotate/pwRotate.css';");
    const rules = Object.fromEntries([...read('./pwRotate.css').replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)].map((m) => [m[1].trim(), m[2].trim()]));
    const chip = '[data-pwrotate] .vc-quicknav .qn-btn[aria-pressed]';
    expect(rules).toMatchObject({ [chip]: 'min-width: 0; overflow-wrap: anywhere;', [`${chip} > .muted`]: 'flex: none; white-space: nowrap;' });
    for (const sel of Object.keys(rules)) expect(sel, sel).toMatch(/^\[data-pwrotate\] /);   // 이 도구 안에서만 듣는다(다른 화면의 같은 막대는 그대로)
    // 규칙이 가리키는 꼴이 공용 막대에 실제로 있다 — 공용 막대가 바뀌면 여기서 드러난다
    const bar = (extra) => renderToStaticMarkup(React.createElement(DeviceFacetBar, { dcChips: [{ dc: '서울', list: [], count: 16 }], typeChips: [{ type: 'linux', list: [], count: 9 }], dcSel: new Set(), typeSel: new Set(), onQuery() {}, ...extra }));
    expect(bar()).toMatch(/^<div class="vc-quicknav".*<button class="qn-btn" aria-pressed="false"[^>]*>서울<span class="muted"[^>]*>16<\/span><\/button>.*<button class="qn-btn" aria-pressed="false"[^>]*>linux<span class="muted"[^>]*>9<\/span><\/button>/);
    expect(bar({ dcSel: new Set(['서울']) })).toMatch(/<button class="qn-btn"(?![^>]*aria-pressed)[^>]*>✕ 필터 해제/);   // ‘필터 해제’ 는 규칙에 들지 않는다(줄 끝에서 세로로 꺾이지 않게)
  });
  it('‘법인 한정’ 칩은 그 칸에서 끊는다 — 한 덩어리로 긴 법인 이름(공백 · 하이픈 없는 120자)이 400px 화면을 밀어내지 않게', async () => {
    const h = await panel(opFull({ corps: ['x'.repeat(120), '파리'].map((n, i) => ({ corp: `vc-${i}`, corpName: n, summary: sum({ pending: 2 }), stage: null })) }));
    const chips = all(h.tree, (e) => e.type === 'button' && e.props.className === 'tab'); expect(chips.map((c) => plain(c).trim())).toEqual(['x'.repeat(120), '파리']);
    for (const c of chips) expect(c.props.style.overflowWrap).toBe('anywhere');
  });
});

/* ══ 2차 E-4 — 첫 읽기 실패 뒤 다시 읽을 길 ══ */

describe('E-4 첫 읽기 실패 상자(ReadFail)', () => {
  it('오류 상자와 ‘다시 읽기’ 단추 — 누르면 한 번 부르고(이벤트를 넘기지 않는다), 길이 없으면 단추도 없다', () => {
    const seen = []; const el = C.ReadFail({ message: '서버 등록부를 읽지 못했습니다', onRetry: (...a) => seen.push(a) });
    expect(plain(el)).toContain('서버 등록부를 읽지 못했습니다');
    const b = all(el, (e) => e.type === 'button'); expect(b).toHaveLength(1); expect(plain(b[0])).toBe('다시 읽기'); expect(b[0].props.type).toBe('button');
    b[0].props.onClick({ type: 'click' }); expect(seen).toEqual([[]]);
    expect(all(C.ReadFail({ message: 'x' }), (e) => e.type === 'button')).toHaveLength(0);
  });
  it('오류 문구는 공용 오류 상자가 그린다(권한 거부 · 일시적 미가용 안내가 그대로 나온다)', () => {
    expect(named(C.ReadFail({ message: 'x', onRetry() {} }), 'ErrorBox')[0].props.message).toBe('x');
  });
});

/* ══ C2 · F-9 — 승인할 사람이 무엇을 승인하는지 본다 ══ */

describe('E-4 진행 탭 — 서버별 목록의 첫 읽기 실패', () => {
  const box = (h) => named(h.tree, 'ReadFail')[0]?.props; const otpIn = (h) => named(h.tree, 'OtpField')[0].props.value;
  it('까닭과 ‘다시 읽기’ 를 보인다 — 연결이 돌아오면 페이지를 스스로 새로 고치는 공용 안내 카드가 되지 않는다(적던 회차 비밀 문구 · OTP 가 사라졌다)', async () => {
    for (const e of [new TypeError('Failed to fetch'), new HttpError('/admin/pwrotate/ops/op-x/targets -> 502', { status: 502 }), new HttpError('잠시 뒤 다시 시도하세요', { status: 503 }), new Error('signal timed out')]) {
      expect(serviceDownKind(e.message, e), e.message).not.toBe(null);   // 그대로 넘기면 그 카드가 되는 오류다
      const h = await panel(opFull(), { rows: e }); expect(box(h).message, e.message).toMatch(/^서버별 목록을 읽지 못했습니다\. .*적어 둔 값은 그대로 있습니다 — 잠시 뒤 ‘다시 읽기’ 를 누르세요\.$/); expect(serviceDownKind(box(h).message)).toBe(null); expect(named(h.tree, 'ErrorBox')).toHaveLength(0);
      const n = world.gets.filter((g) => g.path === `${P}/targets`).length; world.get[`${P}/targets`] = { ok: true, rows: [row('a')] }; h.act(() => box(h).onRetry()); expect(box(h)).toBe(undefined);   // 눌린 것이 보인다(‘읽는 중’)
      await h.settle(); expect(world.gets.filter((g) => g.path === `${P}/targets`).length).toBe(n + 1); expect(box(h)).toBe(undefined); expect(h.text).toContain('srv-a'); expect(otpIn(h)).toBe('123456'); h.unmount();
    }
  });
  it('이미 읽은 목록의 갱신이 실패하면 옛 표를 둔 채 옛 값이라고 말하고, 다시 읽히면 그 말을 거둔다', async () => {
    const h = await panel(opFull(), { rows: [row('a')] }); const stale = () => named(h.tree, 'StaleNote').map((e) => e.props.error).filter(Boolean);
    const again = async (v) => { world.get[`${P}/targets`] = v; h.act(() => btn(h, /^목록 새로고침$/).props.onClick()); await h.settle(); };
    expect(stale()).toEqual([]); await again(new TypeError('Failed to fetch')); expect(stale()).toEqual(['Failed to fetch']); expect(h.text).toContain('srv-a'); expect(box(h)).toBe(undefined);
    await again({ ok: true, rows: [row('b')] }); expect(stale()).toEqual([]); expect(h.text).toContain('srv-b'); expect(h.text).not.toContain('srv-a');
  });
  it('서버가 사유를 밝힌 오류는 그 글 그대로다(권한 안내 · 저장소를 읽지 못함 — 다시 해도 같다)', async () => {
    for (const e of [new HttpError('이 회차를 볼 권한이 없습니다', { status: 403 }), new HttpError('원장 파일을 확인하세요', { status: 503, body: { reason: 'settingsUnreadable' } })]) { const h = await panel(opFull(), { rows: e }); expect(box(h).message).toBe(e.message); h.unmount(); }
  });
});

describe('C2 · F-9 승인 상자', () => {
  const AP = { wave: 3, count: 120, byCorp: [{ corp: 'c1', name: '바르샤바', n: 30 }, { corp: 'c2', name: '서울', n: 50 }, { corp: 'c3', name: '상하이', n: 20 }, { corp: 'c4', name: '애틀랜타', n: 10 }, { corp: 'c5', name: '뮌헨', n: 5 }, { corp: 'c6', name: '도쿄', n: 3 }, { corp: 'c7', name: '파리', n: 2 }],
    attention: 3, ackAttention: true, requestedBy: 'op2', requestedAt: T0, expiresAt: T0 + 1_800_000, expired: false, digest: 'd'.repeat(32), approvedBy: '', approvedAt: null };
  const OP = { approval: AP };
  const box = (h) => plain(all(h.tree, (e) => e.type === 'div' && e.props['data-pw-approval'] === '')[0]);

  it('단계 · 대수 · 법인별 수(앞 5곳 + N곳 더) · 확인 필요를 알고 넘김 · 요청한 사람 · 요청 시각 · 유효 시각을 보인다', async () => {
    const h = await panel(opFull(OP)); const t = box(h);
    expect(t).toContain('전체 단계 승인 대기'); expect(t).toContain('서버 120대의 비밀번호를 바꿉니다');
    expect(t).toContain('서울 50대 · 바르샤바 30대 · 상하이 20대 · 애틀랜타 10대 · 뮌헨 5대 · 2곳 더(5대)');
    expect(t).toMatch(/확인 필요 3대를 알고 넘기는 요청/); expect(t).toContain('op2 님이'); expect(t).toContain(T.fmtTs(T0)); expect(t).toContain(T.fmtTs(T0 + 1_800_000));
    expect(locked(h, /^승인하고 시작$/)).toBe(false);
  });

  it('승인 본문에 본 것의 표지(digest)를 싣는다 — 서버가 거절하면 사유를 그대로 보인다', async () => {
    const h = await panel(opFull(OP));
    world.reply[`${P}/approve`] = { ok: false, code: 'approval-changed', reason: '요청한 뒤 대상이 달라졌습니다 — 다시 확인하세요' };
    await press(h, /^승인하고 시작$/);
    expect(world.posts.at(-1)).toEqual({ path: `${P}/approve`, body: { otp: '123456', digest: AP.digest } });
    expect(h.text).toContain('요청한 뒤 대상이 달라졌습니다 — 다시 확인하세요');
  });

  it('요청 취소도 화면에서 본 그 요청의 표지를 싣는다 — 그 사이 바뀐 요청이면 서버의 거절을 그대로 보이고, 취소했다고 하지 않는다', async () => {
    const h = await panel(opFull(OP)); const why = '화면에서 본 승인 요청과 다릅니다 — 취소하지 않았습니다. 화면을 다시 읽고 확인하세요'; world.reply[`${P}/approval-cancel`] = new HttpError(why, { status: 409, body: { code: 'approval-changed' } });
    await press(h, /^요청 취소$/); expect(world.posts.at(-1)).toEqual({ path: `${P}/approval-cancel`, body: { digest: AP.digest } }); expect(h.text).toContain(why); expect(h.text).not.toContain('승인 요청을 취소했습니다.');
    world.reply[`${P}/approval-cancel`] = { ok: true }; await press(h, /^요청 취소$/); expect(h.text).toContain('승인 요청을 취소했습니다.'); expect(h.text).not.toContain(why);
  });

  it('ZE-2 · ZE-3 이제 승인할 수 없는 요청이면(미리보기가 승인과 같은 판정을 준다) 누르기 전에 까닭과 할 일을 말하고 승인을 잠근다 — 취소는 된다', async () => {
    const GAP = '요청 뒤 확인이 필요한 서버가 늘었거나 달라졌습니다'; const LINE = `${GAP} — 이 요청으로는 시작할 수 없습니다. 요청을 취소하고 다시 요청하세요.`; const pv = (gap) => ({ preview: { ...PV, wave: 3, isLast: true, needApproval: true, approvalGap: gap } });
    const lines = (h) => all(h.tree, (e) => e.props['data-pw-approval-gap'] !== undefined).map((e) => plain(e)); const tones = (h) => named(h.tree, 'Note').filter((n) => plain(n) === LINE).map((n) => n.props.tone);
    const h = await panel(opFull(OP), pv(GAP)); expect(lines(h)).toEqual([LINE]); expect(tones(h)).toEqual(['red']); expect(box(h)).not.toMatch(/알고 넘기는 요청/); expect(locked(h, /^승인하고 시작$/)).toBe(true); expect(btn(h, /^승인하고 시작$/).props.title).toBe(LINE); expect(locked(h, /^요청 취소$/)).toBe(false);
    expect(h.text).toContain('승인 요청은 이제 승인할 수 없습니다 — 아래 상자에서 까닭을 확인하고, 요청을 취소한 뒤 다시 시작을 누르세요.');
    // 달라진 것이 없다 · 그 칸을 주지 않는 판 · 미리보기가 아직 오지 않음 — 지금 그대로다(모르는 것을 지어내 잠그지 않는다)
    for (const o of [pv(''), pv(undefined), {}, { preview: null }]) { const n = await panel(opFull(OP), o); expect(lines(n)).toEqual([]); expect(box(n)).toMatch(/확인 필요 3대를 알고 넘기는 요청/); expect(locked(n, /^승인하고 시작$/)).toBe(false); expect(n.text).not.toContain('이제 승인할 수 없습니다'); n.unmount(); }
    // 시한이 지난 요청은 시한만 말한다 · 요청한 사람에게도 보인다 · 요청이 없으면 그 줄도 없다
    const late = await panel(opFull({ approval: { ...AP, expired: true } }), pv(GAP)); expect(lines(late)).toEqual([]); expect(btn(late, /^승인하고 시작$/).props.title).toBe('시한이 지났습니다'); const me = await panel(opFull(OP), { ...pv(GAP), status: { me: 'op2' } }); expect(lines(me)).toEqual([LINE]);
    expect(lines(await panel(opFull({ approval: null }), pv(GAP)))).toEqual([]); expect(T.approvalView(opFull(OP), GAP).gap).toBe(LINE); expect([T.approvalView(opFull(OP)).gap, T.approvalView(opFull({ approval: { ...AP, expired: true } }), GAP).gap]).toEqual(['', '']);
    const hint = (gap) => T.nextHint(opFull(OP), { gap }); expect(hint(GAP)).toContain('이제 승인할 수 없습니다'); expect(hint('')).toBe(T.nextHint(opFull(OP))); expect(hint('')).not.toContain('이제 승인할 수 없습니다');
  });

  it('내가 낸 승인 요청의 결과 줄은 그 요청이 끝나면 거둔다 — 승인돼 도는 중 · 조회 사이에 다 바뀜 · 취소됨 · 시한 지남', async () => {
    const SAID = '시험 변경 6대의 승인을 요청했습니다'; const at = { wave: -1, phase: 'planned', updatedAt: 5 }; const wait = { ...at, updatedAt: 6, approval: { ...AP, wave: 0, count: 6 } };
    const ask = async () => { const h = await panel(opFull(at), { preview: { ...PV, wave: 0, count: 6, needApproval: true } }); world.reply[`${P}/wave`] = { ok: true, needApproval: true, wave: 0, count: 6 }; await press(h, /^시험 변경 승인 요청$/); expect(h.text).toContain(SAID); return h; };
    // 답 바로 뒤에 온 옛 상태(요청하기 전에 떠난 것)와 기다리는 동안에는 남는다
    const ends = { '도는 중': { wave: 0, phase: 'wave', updatedAt: 7, running: true, status: 'running' }, '다 바뀜': { wave: 0, phase: 'wave', updatedAt: 9, summary: sum({ changed: 6 }) }, 취소됨: { ...at, updatedAt: 8 }, '시한 지남': { ...wait, updatedAt: 6, approval: { ...wait.approval, expired: true } } };
    for (const [name, end] of Object.entries(ends)) { const h = await ask(); await repoll(h, opFull(at)); expect(h.text, name).toContain(SAID); await repoll(h, opFull(wait)); expect(h.text, name).toContain(SAID); await repoll(h, opFull(wait)); expect(h.text, name).toContain(SAID); await repoll(h, opFull(end)); expect(h.text, name).not.toContain(SAID); h.unmount(); }
    { const h = await ask(); await repoll(h, opFull(ends['다 바뀜'])); expect(h.text, '기다리는 것을 한 번도 보지 못했다').not.toContain(SAID); h.unmount(); }
    // 내 요청이 이제 승인할 수 없게 됐다(결과를 모르는 서버가 늘었다) — ‘승인을 요청했습니다 · 다른 분이 승인하면 시작합니다’ 를 그 아래 빨간 줄과 나란히 두지 않는다
    { const h = await ask(); await repoll(h, opFull(wait)); expect(h.text).toContain(SAID); world.get[`${P}/wave-preview`] = { ...PV, wave: 0, count: 6, needApproval: true, approvalGap: '요청 뒤 확인이 필요한 서버가 늘었거나 달라졌습니다' }; await repoll(h, opFull({ ...wait, updatedAt: 7 })); expect(h.text).toContain('이 요청으로는 시작할 수 없습니다'); expect(h.text).not.toContain(SAID); h.unmount(); }
    // 그 뒤에 한 다른 동작의 결과는 지우지 않는다 · 요청이 아니라 시작이었으면 그 결과도 남는다
    { const h = await ask(); await repoll(h, opFull(wait)); world.reply[`${P}/approval-cancel`] = { ok: true }; await press(h, /^요청 취소$/); await repoll(h, opFull({ ...at, updatedAt: 8 })); await repoll(h, opFull({ ...at, updatedAt: 9 })); expect(h.text).toContain('승인 요청을 취소했습니다.'); expect(h.text).not.toContain(SAID); h.unmount(); }
    { const h = await panel(opFull(at), { preview: { ...PV, wave: 0, count: 6 } }); world.reply[`${P}/wave`] = { ok: true, needApproval: false, wave: 0, count: 6, outside: 0 }; await press(h, /^시험 변경 시작$/); await repoll(h, opFull(ends['도는 중'])); await repoll(h, opFull(ends['다 바뀜'])); expect(h.text).toContain('6대를 시작했습니다.'); }
  });

  it('시험 · 비율 단계의 승인도 그 단계 이름으로 말한다(‘전체 단계’ 로 박지 않는다)', async () => {
    expect(box(await panel(opFull({ approval: { ...AP, wave: 0 } })))).toContain('시험 변경 승인 대기');
    expect(box(await panel(opFull({ approval: { ...AP, wave: 2 } })))).toContain('2단계(누적 50%) 승인 대기');
    const h = await panel(opFull({ wave: -1, phase: 'planned' }), { preview: { ...PV, wave: 0, count: 6, needApproval: true } });
    expect(btns(h, /승인 요청$/).map((b) => plain(b.props.children))).toEqual(['시험 변경 승인 요청']);
    world.reply[`${P}/wave`] = { ok: true, needApproval: true, wave: 0, count: 6 };
    await press(h, /^시험 변경 승인 요청$/);
    expect(h.text).toContain('시험 변경 6대의 승인을 요청했습니다'); expect(h.text).not.toContain('전체 단계 6대');
  });

  it('서버가 주지 않은 칸은 지어내지 않는다 — 0대 · ‘없음’ 으로 읽지 않는다', async () => {
    const t = box(await panel(opFull({ approval: { wave: 3, requestedBy: 'op2', requestedAt: T0, approvedBy: '', approvedAt: null } })));
    expect(t).toContain('전체 단계 승인 대기'); expect(t).not.toMatch(/0대|—대|undefined|NaN|확인 필요|까지/);
    expect(box(await panel(opFull({ approval: { ...AP, attention: null } })))).toMatch(/확인 필요 서버를 알고 넘기는 요청/);
    expect(box(await panel(opFull({ approval: { ...AP, attention: 0, ackAttention: false } })))).toContain('확인 필요 서버는 없습니다');
    // 눈에 띄게(주황) 보일지는 문구가 아니라 수로 정한다 — 없다고 확인된 때만 보통 글자
    // 요청에 든 법인 — 승인하는 사람의 미리보기를 이 범위로 계산한다. 늘 같은 순서다(순서만 달라졌다고 다시 계산하지 않는다) · '' = 법인 미지정
    expect(T.approvalView(opFull({ approval: { ...AP, byCorp: [{ corp: 'vc-b', n: 1 }, { corp: '', n: 1 }, { corp: 'vc-a', n: 2 }, null, { n: 3 }] } })).corpIds).toEqual(['', 'vc-a', 'vc-b']); expect(T.approvalView(opFull({ approval: { ...AP, byCorp: undefined } })).corpIds).toEqual([]);
    const warn = (o) => T.approvalView(opFull({ approval: { ...AP, ...o } })).warn; expect([warn({}), warn({ attention: null }), warn({ ackAttention: false, attention: 2 })]).toEqual([true, true, true]); expect([warn({ attention: 0 }), warn({ ackAttention: false, attention: 0 })]).toEqual([false, false]);
    expect(box(await panel(opFull({ approval: { ...AP, attention: 4, ackAttention: false } })))).toMatch(/확인 필요 4대.*표시하지 않았습니다/);
    const tone = async (o) => named((await panel(opFull({ approval: { ...AP, ...o } }))).tree, 'Note').find((n) => /^확인 필요/.test(plain(n))).props.tone; expect(await tone({})).toBe('amber'); expect(await tone({ attention: 0 })).toBeUndefined();
  });

  it('시한이 지났으면 승인을 잠그고 그렇게 말하며, 요청한 사람이 다시 시작을 누를 수 있게 단계 상자를 연다', async () => {
    const h = await panel(opFull({ approval: { ...AP, expired: true } }), { preview: { ...PV, wave: 3, isLast: true, needApproval: true } });
    expect(box(h)).toContain('시한이 지났습니다 — 요청한 사람이 다시 시작을 눌러야 합니다'); expect(locked(h, /^승인하고 시작$/)).toBe(true);
    expect(box(h)).toContain('전체 단계 승인 요청'); expect(box(h)).not.toMatch(/승인 대기|비밀번호를 바꿉니다|알고 넘기는|까지 승인/);   // 이제 승인할 수 없는 요청이다 — 기다리는 것처럼 말하지 않는다
    expect(locked(h, /^전체 단계 승인 요청$/)).toBe(false);
    // 시한 안의 요청이 있으면 단계 상자는 닫혀 있다(지금 그대로)
    expect(btns(await panel(opFull(OP)), /승인 요청$/)).toEqual([]);
  });

  it('요청한 사람은 승인할 수 없다(대소문자가 달라도 같은 사람) · 키 문제면 승인도 잠근다', async () => {
    const h = await panel(opFull(OP), { status: { me: 'OP2' } }); expect(locked(h, /^승인하고 시작$/)).toBe(true); expect(locked(h, /^요청 취소$/)).toBe(false);
    expect(locked(await panel(opFull(OP), { status: { key: { ok: false, reason: '키 없음' } } }), /^승인하고 시작$/)).toBe(true);
    // 요청한 사람에게만 알리는 길을 말한다(그 주소로 열면 이 회차다 — F-29)
    expect(box(h)).toMatch(/승인할 사람에게 이 화면의 주소를 보내면/); expect(box(await panel(opFull(OP)))).not.toMatch(/주소를 보내면/);
  });

  it('목록과 회차 상자의 상태 배지가 ‘승인 대기’ 다', async () => {
    const h = mount(PwRun, { status: statusOf([opRow('op-a', { approvalPending: true }), opRow('op-b')]), go() {} });
    expect(plain(rowOf(h, 'op-a'))).toContain('승인 대기'); expect(plain(rowOf(h, 'op-b'))).toContain('쉬는 중');
    // 도는 중이면 도는 중이 먼저다
    h.props({ status: statusOf([opRow('op-a', { approvalPending: true, running: true })]) }); expect(plain(rowOf(h, 'op-a'))).toContain('도는 중');
    const p = await panel(opFull(OP)); expect(named(p.tree, 'Badge').some((b) => plain(b.props.children) === '승인 대기')).toBe(true);
    expect(named((await panel(opFull({ approval: { ...AP, expired: true } }))).tree, 'Badge').some((b) => plain(b.props.children) === '승인 대기')).toBe(false);
  });
});

/* ══ F-8 · F-11 · F-12 — 지금 할 일 한 줄 ══ */

describe('F-8 · F-11 · F-12 안내 한 줄', () => {
  it('결과를 모르는 서버(보냄 · 검증 대기)가 있으면 그 검증이 먼저다 — 멈춘 회차여도, 대기가 남았어도', () => {
    const s = sum({ sent: 2, 'verify-pending': 1, pending: 5, changed: 2 });
    for (const o of [{ summary: s }, { summary: s, status: 'paused', note: '차단기' }, { summary: s, waiting: { precheck: 0, plan: 0, ready: 5 } }]) {
      expect(hint(o)).toMatch(/^결과를 모르는 서버가 3대/); expect(hint(o)).toContain('‘결과 모르는 서버 검증’');
      // 서버는 확인했다고 표시하면 다음 단계를 받는다 — 닿지 않는 한 대 때문에 회차가 막힌 것처럼 말하지 않는다
      expect(hint(o)).toMatch(/그대로면 ⑤ 에서 살펴봤다고 표시하고 넘어갈 수 있습니다/);
    }
    for (const o of [{ summary: sum({ sent: 1, changed: 5 }), waiting: { precheck: 0, plan: 0, ready: 0 } }, { summary: sum({ sent: 1, pending: 2 }), waiting: { precheck: 0, plan: 2, ready: 0 } }]) expect(hint(o)).not.toMatch(/넘어갈 수 있습니다/);   // 넘어갈 다음 단계가 없다
  });

  it('결과를 모르는 서버가 전부 시도 창을 기다리는 중이면 잠긴 단추를 누르라고 하지 않는다 — 언제 되는지 · 기다리지 않는 길을 말한다', () => {
    const s = sum({ sent: 2, pending: 5, changed: 2 }); const w = hint({ summary: s, verify: { ready: 0, waiting: 2 } });
    expect(w).toBe('결과를 모르는 서버가 2대 있습니다 — 시도 창이 지나면 ⑥ 의 ‘결과 모르는 서버 검증’ 으로 다시 확인할 수 있습니다. 기다리지 않으려면 ⑤ 에서 살펴봤다고 표시하고 넘어갈 수 있습니다.');
    expect(hint({ summary: sum({ sent: 2, changed: 4 }), verify: { ready: 0, waiting: 2 } })).not.toMatch(/넘어갈 수 있습니다/);
    expect(hint({ summary: s, verify: { ready: 1, waiting: 1 } })).toMatch(/을 먼저 누르세요/); expect(hint({ summary: s })).toMatch(/을 먼저 누르세요/);
  });

  it('대기를 셋으로 나눠 말한다 — 점검 전 → ② · 새 값 없음 → ③ · 시작할 수 있음 → 다음 단계', () => {
    const w = (precheck, plan, ready, o = {}) => hint({ waiting: { precheck, plan, ready }, summary: sum({ pending: precheck + plan + ready, changed: 2 }), ...o });
    expect(w(3, 2, 4)).toMatch(/점검 전 3대 → ②.*새 값 없는 2대 → ③.*준비된 4대 → ⑤/);
    expect(w(3, 0, 4)).not.toContain('③'); expect(w(3, 0, 4)).toMatch(/3대.*②.*4대.*⑤/);
    // 한 가지뿐이면 그 일만 — 새 값이 없는 서버뿐인데 ‘다음 단계를 시작할 수 있습니다’ 라고 하지 않는다(F-12)
    expect(w(0, 4, 0)).toMatch(/③ 새 값/); expect(w(0, 4, 0)).toContain('4대'); expect(w(0, 4, 0)).not.toMatch(/다음 단계|시작할 수 있/);
    expect(w(4, 0, 0)).toMatch(/② 사전 점검/); expect(w(4, 0, 0)).not.toMatch(/다음 단계/);
    expect(w(0, 0, 4)).toMatch(/⑤ 다음 단계를 시작할 수 있습니다/);
    expect(w(0, 0, 4, { wave: -1, phase: 'planned' })).toMatch(/④ 시험 변경/);
    expect(w(0, 0, 4)).not.toMatch(/확인 필요/); expect(w(0, 0, 4, { summary: sum({ pending: 4, failed: 1 }) })).toMatch(/⑤ 다음 단계를 시작할 수 있습니다.*확인 필요 1대를 먼저 살펴보세요/);
  });

  it('멈춘 회차는 사유를 먼저 보게 하고 그다음 할 일을 말한다', () => {
    const o = { status: 'paused', note: '차단기: 연속 3대 실패 — 멈췄습니다' };
    expect(hint({ ...o, waiting: { precheck: 0, plan: 0, ready: 4 } })).toMatch(/^멈춘 회차입니다 — 아래 사유를 확인한 뒤 이어서 시작하세요/);
    expect(hint({ ...o, waiting: { precheck: 0, plan: 3, ready: 0 }, summary: sum({ pending: 3 }) })).toMatch(/^멈춘 회차입니다 — 아래 사유를 먼저 확인하세요.*③ 새 값/);
    expect(hint(o)).toMatch(/^멈춘 회차입니다 — 아래 사유를 확인한 뒤 이어서 시작하세요/);
    expect(hint({ ...o, note: '' })).not.toContain('아래 사유');   // 적힌 사유가 없으면 ‘아래 사유’ 라고 하지 않는다
  });

  it('대기가 없어도 바뀌지 않은 서버가 있으면 ‘모든 서버를 처리했습니다’ 라고 하지 않는다', () => {
    const z = { waiting: { precheck: 0, plan: 0, ready: 0 } };
    for (const k of ['unreachable', 'mismatch', 'failed']) { const t = hint({ ...z, summary: sum({ changed: 5, [k]: 2 }) }); expect(t).toMatch(/바뀌지 않은 서버 2대/); expect(t).toMatch(/다시 대기로.*닫은 뒤 새 회차/); expect(t).not.toContain('모든 서버를 처리'); }
    expect(hint({ ...z, summary: sum({ changed: 5, unreachable: 1, mismatch: 1, failed: 1 }) })).toContain('바뀌지 않은 서버 3대');
    // 확인 필요(검증 실패) · 되돌림은 서버에서 직접 봐야 한다 — ‘바뀌지 않았다’ 고 단정하지 않는다
    for (const k of ['check', 'reverted']) { const t = hint({ ...z, summary: sum({ changed: 5, [k]: 2 }) }); expect(t).toMatch(/2대.*서버에서 직접 확인/); expect(t).not.toMatch(/바뀌지 않은 서버|모든 서버를 처리/); }
    const t = hint({ ...z, summary: sum({ changed: 5, check: 1, failed: 2 }) }); expect(t).toContain('바뀌지 않은 서버 2대'); expect(t).toMatch(/1대.*직접 확인/);
    // 확인 필요도 시도 창이 지나면 화면에서 다시 확인할 수 있다 — 그 길을 먼저 말한다 · 창 안이면 언제 되는지
    const c = { ...z, summary: sum({ changed: 5, check: 2 }) };
    expect(hint({ ...c, verify: { ready: 2, waiting: 0 } })).toMatch(/^확인 필요 서버가 2대 있습니다 — ⑥ 의 ‘결과 모르는 서버 검증’ 으로 다시 확인할 수 있습니다\. 서버에서 직접 확인/);
    expect(hint({ ...c, verify: { ready: 1, waiting: 1 } })).toMatch(/그 가운데 1대는 ⑥ 의 ‘결과 모르는 서버 검증’/);
    expect(hint({ ...c, verify: { ready: 0, waiting: 2 } })).toMatch(/확인 필요 서버가 2대 있습니다 — 시도 창이 지나면.*직접 확인/);
    expect(hint(c)).toMatch(/^확인 필요 서버가 2대 있습니다 — 서버에서 직접 확인/);   // 옛 서버 — 다시 검증하지 않으므로 말하지 않는다
  });

  it('전부 끝났으면 닫으라고 한다 — 제외가 있으면 그 수를 함께 · 바꾼 서버가 하나도 없으면 ‘처리했다’ 고 하지 않는다', () => {
    const z = { waiting: { precheck: 0, plan: 0, ready: 0 } };
    expect(hint({ ...z, summary: sum({ changed: 6 }) })).toBe('모든 서버를 처리했습니다 — 회차를 닫으세요.');
    expect(hint({ ...z, summary: sum({ changed: 4, skipped: 1, excluded: 3 }) })).toMatch(/처리했습니다.*제외 3대.*닫으세요/);
    expect(hint({ ...z, summary: sum({ excluded: 6 }), wave: -1, phase: 'created' })).toMatch(/바꿀 서버가 없습니다.*제외 6대.*취소하세요/); expect(hint({ ...z, summary: sum({ excluded: 6 }) })).toMatch(/바꿀 서버가 없습니다.*닫으세요/);   // 취소는 시작 전에만 된다
    expect(hint({ ...z, summary: sum({ changed: 4, other: 2 }) })).not.toContain('모든 서버를 처리');
  });

  it('도는 중 · 승인 대기 · 닫힘이 가장 먼저이고, 옛 서버(waiting 없음)에서는 지금 문구다', () => {
    expect(hint({ running: true, summary: sum({ sent: 3 }) })).toMatch(/^돌고 있습니다/);
    expect(hint({ status: 'done' })).toBe('닫은 회차입니다.'); expect(hint({ status: 'cancelled' })).toBe('취소한 회차입니다.');
    const approval = { wave: 1, requestedBy: 'op2', requestedAt: T0, approvedAt: null };
    expect(hint({ approval, summary: sum({ sent: 1, pending: 3 }) })).toMatch(/^1단계\(누적 10%\) 승인을 기다립니다 — 요청한 사람\(op2\)이 아닌/);
    expect(hint({ approval: { ...approval, expired: true } })).toMatch(/^1단계\(누적 10%\) 승인 요청의 시한이 지났습니다/);
    expect(hint({ approval: { ...approval, approvedAt: T0 } })).not.toMatch(/승인/);
    expect(hint({ phase: 'created', wave: -1, summary: sum({ pending: 6 }) })).toMatch(/사전 점검을 돌리세요/);
    expect(hint({ phase: 'prechecked', wave: -1, summary: sum({ pending: 6 }) })).toMatch(/새 값을 만드세요/);
    expect(hint({ phase: 'planned', wave: -1, summary: sum({ pending: 6 }) })).toMatch(/시험 변경을 시작하세요/);
    expect(hint({ summary: sum({ pending: 6 }) })).toMatch(/다음 단계를 시작할 수 있습니다/);
    expect(T.nextHint(null)).toBe('');
  });
});

/* ══ F-21 — 도는 시험에 끝났다는 표시를 붙이지 않는다 ══ */

describe('F-21 단계 줄', () => {
  const st = (o, k) => T.opSteps(opFull(o)).find((x) => x.k === k);
  it('시험이 도는 중 · 멈춘 채면 ④ 에 ✓ 를 붙이지 않고 진행 중으로 보인다', () => {
    for (const o of [{ running: true }, { status: 'paused', note: '차단기' }]) { expect(st(o, 'pilot')).toMatchObject({ done: false, on: true }); expect(st(o, 'wave').on).toBe(false); }
    expect(st({}, 'pilot')).toMatchObject({ done: true, on: false }); expect(st({}, 'wave').on).toBe(true);
    // 시험을 지난 회차는 다음 단계가 돌아도 ✓ 그대로다
    for (const o of [{ wave: 1, running: true }, { wave: 2, status: 'paused' }]) expect(st(o, 'pilot')).toMatchObject({ done: true, on: false });
    expect(st({ phase: 'planned', wave: -1 }, 'pilot')).toMatchObject({ done: false, on: true });
    // 시험에 전부 넣고 멈춘 회차 — 대기가 0대여도 ⑤ 를 끝냈다거나 ⑥ 차례라고 하지 않는다
    const all6 = { status: 'paused', note: '차단기', summary: sum({ failed: 6 }) }; expect(st(all6, 'wave').done).toBe(false); expect(st(all6, 'close').on).toBe(false);
  });
  it('닫은 · 취소한 회차에는 진행 중으로 보이는 단계가 없다(끝난 것만 ✓)', () => {
    for (const o of [{ status: 'done' }, { status: 'cancelled', phase: 'planned', wave: -1 }]) { const l = T.opSteps(opFull(o)); expect(l.some((x) => x.on), o.status).toBe(false); expect(l.at(-1).done).toBe(true); }
    expect(st({ status: 'done' }, 'wave').done).toBe(false);   // 다 넣지 않고 닫은 회차 — 끝냈다고 하지 않는다
  });
});

/* ══ F-17 · F-10 — 표와 다음 단계가 낡은 채 남지 않는다 ══ */

describe('F-17 · F-10 다시 읽기', () => {
  const reads = (what) => world.gets.filter((g) => g.path === `${P}/${what}`).length;
  it('도는 것을 한 번도 못 본 채 끝난 점검(폴링 사이) 뒤에도 서버 목록을 다시 읽는다 — 상태 요약이 같아도', async () => {
    const op = opFull({ phase: 'created', wave: -1, prechecked: 0, updatedAt: 5, summary: sum({ pending: 3 }) });
    const h = await panel(op); const n = reads('targets');
    await repoll(h, op); expect(reads('targets')).toBe(n);                                           // 바뀐 것이 없으면 다시 읽지 않는다
    await repoll(h, { ...op, prechecked: 3 }); expect(reads('targets')).toBe(n + 1);                 // 점검한 수만 달라졌다
    await repoll(h, { ...op, prechecked: 3, updatedAt: 9 }); expect(reads('targets')).toBe(n + 2);   // 같은 서버를 다시 점검(수가 같다)
    await repoll(h, { ...op, prechecked: 3, updatedAt: 10, running: true }); const m = reads('targets');
    await repoll(h, { ...op, prechecked: 4, updatedAt: 11, running: true }); expect(reads('targets')).toBe(m);   // 도는 동안에는 큰 목록을 폴링마다 읽지 않는다
  });
  it('닫힌 회차도 같다 — 조회 사이에 끝난 재검증은 상태별 수를 바꾸지 않고 서버의 메모만 바꾼다(5I-D)', async () => {
    const op = opFull({ status: 'done', phase: 'wave', updatedAt: 5, finishedAt: 5, summary: sum({ changed: 3 }) }); const h = await panel(op); const n = reads('targets');
    await repoll(h, op); expect(reads('targets')).toBe(n); await repoll(h, { ...op, updatedAt: 9 }); expect(reads('targets')).toBe(n + 1);
  });
  it('대기로 돌린 뒤 다음 단계를 곧바로 다시 계산한다 — 회차의 갱신 시각이 그대로여도', async () => {
    const op = opFull({ summary: sum({ failed: 2, changed: 4 }), updatedAt: 7 }); const h = await panel(op, { preview: { ...PV, count: 0 } }); const n = reads('wave-preview');
    await repoll(h, op); expect(reads('wave-preview')).toBe(n);
    await repoll(h, { ...op, summary: sum({ pending: 2, changed: 4 }) }); expect(reads('wave-preview')).toBe(n + 1);
    await repoll(h, { ...op, summary: sum({ pending: 2, changed: 4 }), waiting: { precheck: 0, plan: 0, ready: 2 } }); expect(reads('wave-preview')).toBe(n + 2);
  });
});

/* ══ F-18 — 보낼 수 없는 요청은 보내지 않는다 ══ */

const OTP_BTNS = [/^점검 안 한 서버 점검$/, /^새 값 만들기$/, /시작$/, /^결과 모르는 서버 검증$/, /^변경된 서버 재검증$/, /다시 대기로$/, /^고른 1대만$/];
describe('F-18 단추 잠금', () => {
  const OP = opFull({ summary: sum({ pending: 4, changed: 2, sent: 1, failed: 1 }), waiting: { precheck: 1, plan: 2, ready: 1 } });
  const ROWS = [row('f1', { state: 'failed', rawState: 'failed', wave: 0 }), row('s1', { state: 'sent', rawState: 'sent', wave: 0 }), row('p1', { prechecked: false })];
  const pickAll = (h) => { for (const b of boxesIn(h).filter((x) => /선택$/.test(x.props['aria-label'] || ''))) h.act(() => b.props.onChange({ target: { checked: true } })); };
  const ackBox = (h) => all(h.tree, (e) => e.type === 'label' && e.props['data-pw-ack'] === '').map((l) => all(l, (e) => e.type === 'input')[0])[0];
  const ackOn = (h) => { const b = ackBox(h); if (b) h.act(() => b.props.onChange({ target: { checked: true } })); };

  it('OTP 6자리를 넣기 전에는 OTP 가 필요한 단추가 전부 잠기고 까닭을 말한다 — 멈춤처럼 OTP 없는 단추는 그대로', async () => {
    const h = await panel(OP, { rows: ROWS, otp: '' }); pickAll(h); ackOn(h);
    for (const v of ['', '12345', '1234567']) { typeOtp(h, v); for (const re of OTP_BTNS) { expect(locked(h, re), `${v} ${re}`).toBe(true); expect(btn(h, re).props.title).toBe(C.OTP_NEED); } }
    expect(locked(h, /^회차 닫기…$/)).toBe(false);
    typeOtp(h, '123456'); for (const re of OTP_BTNS) expect(locked(h, re), String(re)).toBe(false);
    expect(world.posts).toEqual([]);
    const r = await panel({ ...OP, running: true }, { otp: '' }); expect(locked(r, /^멈춤/)).toBe(false);
  });
  it('인증이 꺼진 데모는 OTP 를 묻지 않으므로 잠그지 않는다', async () => {
    const h = await panel(OP, { rows: ROWS, otp: '', status: { authEnabled: false } }); pickAll(h); ackOn(h);
    for (const re of OTP_BTNS) expect(locked(h, re), String(re)).toBe(false);
  });
  it('승인 단추도 OTP 가 있어야 열리고, 요청 취소는 OTP 없이 된다', async () => {
    const h = await panel(opFull({ approval: { wave: 3, count: 1, requestedBy: 'op2', requestedAt: T0, approvedAt: null } }), { otp: '' });
    expect(locked(h, /^승인하고 시작$/)).toBe(true); expect(locked(h, /^요청 취소$/)).toBe(false); typeOtp(h, '123456'); expect(locked(h, /^승인하고 시작$/)).toBe(false);
  });
  it('확인 창의 실행 단추도 같은 규칙이다(OTP 칸이 있는 창만)', () => {
    const run = (o) => all(C.ConfirmModal({ title: 't', onClose() {}, onConfirm() {}, confirmLabel: '실행', ...o }), (e) => e.type === 'button' && plain(e) === '실행')[0].props;
    const setOtp = () => {};
    expect(run({ setOtp, otp: '' }).disabled).toBe(true); expect(run({ setOtp, otp: '' }).title).toBe(C.OTP_NEED); expect(run({ setOtp, otp: '12345' }).disabled).toBe(true);
    expect(run({ setOtp, otp: '123456' }).disabled).toBe(false); expect(run({ setOtp, otp: '123456', ready: false }).disabled).toBe(true); expect(run({ setOtp, otp: '123456', busy: true }).disabled).toBe(true);
    expect(run({ setOtp, otp: '', authEnabled: false }).disabled).toBe(false); expect(run({}).disabled).toBe(false);
  });
  it('확인 필요 서버가 있으면 확인 상자가 처음부터 보이고, 표시하기 전에는 시작이 잠긴다', async () => {
    const h = await panel(OP, { rows: ROWS });
    expect(ackBox(h)).toBeTruthy(); expect(plain(h.tree)).toMatch(/확인이 필요한 서버가 2대 있습니다/); expect(locked(h, /시작$/)).toBe(true);
    ackOn(h); expect(locked(h, /시작$/)).toBe(false);
    world.reply[`${P}/wave`] = { ok: true, wave: 1, count: 4 }; await press(h, /시작$/);
    expect(world.posts.at(-1).body).toEqual({ otp: '123456', ackAttention: true, seen: SEEN });
    // 시작한 뒤에는 다시 물어본다(다음 단계의 확인은 새로)
    typeOtp(h, '123456'); expect(locked(h, /시작$/)).toBe(true);
    // 시작 전 단계(시험)에는 앞 단계가 없다 · 확인 필요가 없으면 묻지 않는다
    expect(ackBox(await panel(opFull({ wave: -1, phase: 'planned', summary: sum({ pending: 5, mismatch: 1 }) }), { preview: { ...PV, wave: 0 } }))).toBeUndefined();
    const c = await panel(opFull({ summary: sum({ pending: 4, changed: 2, unreachable: 3 }) })); expect(ackBox(c)).toBeUndefined(); expect(locked(c, /시작$/)).toBe(false);
  });
  it('표시한 뒤 확인 필요 수가 달라지면 다시 묻고, 시작이 거절되면 표시를 남긴다', async () => {
    const h = await panel(OP, { rows: ROWS }); ackOn(h); expect(locked(h, /시작$/)).toBe(false);
    world.reply[`${P}/wave`] = Object.assign(new Error('OTP 코드가 맞지 않습니다'), { status: 401, body: { ok: false, reason: 'OTP 코드가 맞지 않습니다' } });
    await press(h, /시작$/); expect(h.text).toContain('OTP 코드가 맞지 않습니다'); typeOtp(h, '123456'); expect(locked(h, /시작$/)).toBe(false);
    world.get[`${P}/targets`] = { ok: true, rows: [...ROWS, row('f2', { state: 'failed', rawState: 'failed', wave: 0 })] };
    await repoll(h, { ...OP, updatedAt: 2, summary: sum({ pending: 3, changed: 2, sent: 1, failed: 2 }) }); expect(locked(h, /시작$/)).toBe(true); expect(plain(h.tree)).toMatch(/확인이 필요한 서버가 3대 있습니다/);
  });
  it('묻는 수는 서버가 세는 수와 같다 — 결과 모름은 어느 단계든 · 그 밖은 마지막으로 시작한 단계만(점검에서 걸린 서버 · 앞 단계에서 이미 살펴본 서버는 다시 묻지 않는다)', async () => {
    const at = (state, wave, o = {}) => row(`${state}${wave}${o.n || ''}`, { state, rawState: state, wave, ...o });
    const MIX = [at('failed', 0), at('check', 0), at('sent', 0), at('failed', 1), at('verify-pending', 1), at('changed', 1), at('unreachable', 1), row('m', { state: 'mismatch', rawState: 'pending' }), row('p')];
    const op = opFull({ wave: 1, summary: sum({ pending: 1, changed: 1, unreachable: 1, failed: 2, check: 1, sent: 1, 'verify-pending': 1, mismatch: 1 }) });
    expect(T.ackNeed(op, MIX, ATT)).toEqual({ n: 3, unknown: 1, trip: '' }); expect(T.ackNeed(op, [...MIX, at('sent', -1)], ATT)).toEqual({ n: 3, unknown: 1, trip: '' });   // 단계에 넣지 않은 서버는 세지 않는다
    const h = await panel(op, { rows: MIX }); expect(plain(h.tree)).toMatch(/확인이 필요한 서버가 3대 있습니다\(그중 1대는 바뀌었는지 모릅니다 — ‘결과 모르는 서버 검증’ 을 먼저 하는 것이 안전합니다\)\. 살펴봤고/);
    // 마지막 단계에 남은 것이 없으면 묻지 않는다(점검 불일치만 남은 회차에서 단계마다 체크를 요구하지 않는다)
    const q = await panel(opFull({ wave: 1, summary: sum({ pending: 1, changed: 3, failed: 1, mismatch: 1 }) }), { rows: [at('failed', 0), at('changed', 1), row('m', { state: 'mismatch', rawState: 'pending' }), row('p')] }); expect(ackBox(q)).toBeUndefined(); expect(locked(q, /시작$/)).toBe(false);
    // 목록을 아직 못 읽었으면 회차 전체의 수로 묻는다 — 모름을 0 으로 읽지 않는다 · 시작 전이면 0
    expect(T.ackNeed(op, null, ATT)).toEqual({ n: 6, unknown: 1, trip: '' }); expect(T.ackNeed(opFull({ wave: -1 }), MIX, ATT)).toEqual({ n: 0, unknown: 0, trip: '' });
  });
  it('차단기가 멈춘 회차는 확인할 서버가 0대여도 묻는다 — 표시해야 열리고, 다시 멈추면 새로 묻는다', async () => {
    const ROWS0 = [row('u1', { state: 'unreachable', rawState: 'unreachable', wave: 1 }), row('p1', { wave: 1 }), row('p2')];
    const trip = (at, o = {}) => opFull({ status: 'paused', wave: 1, note: '차단기: …', summary: sum({ pending: 3, unreachable: 1 }), cfg: { ...opFull().cfg, trip: { why: 'unreachable', at } }, ...o });
    expect(T.ackNeed(trip(5), ROWS0, ATT)).toEqual({ n: 0, unknown: 0, trip: 'unreachable' });
    const h = await panel(trip(5), { rows: ROWS0, preview: { ...PV, wave: 1, resume: true } });
    expect(plain(h.tree)).toMatch(/차단기가 이 회차를 멈췄습니다 — 회차 메모와 서버별 사유를 살펴봤고, 그대로 이어서 시작합니다\./); expect(locked(h, /시작$/)).toBe(true);
    ackOn(h); expect(locked(h, /시작$/)).toBe(false);
    await repoll(h, { ...trip(9), updatedAt: 3 }); expect(locked(h, /시작$/)).toBe(true);   // 그 뒤에 또 멈췄다 — 앞의 표시는 이번 것이 아니다
    ackOn(h); world.reply[`${P}/wave`] = { ok: true, wave: 1, count: 1 }; await press(h, /시작$/); expect(world.posts.at(-1).body.ackAttention).toBe(true);
    // 서버가 되물었는데 확인할 서버가 0대(차단기뿐)면 '1대' 라고 지어내지 않는다
    const z = await panel(opFull()); world.reply[`${P}/wave`] = { ok: false, needAck: true, attention: 0, unknown: 0, trip: 'unreachable', reason: '차단기가 이 회차를 멈췄습니다 — 확인한 뒤 이어서 시작하세요' };
    await press(z, /시작$/); expect(plain(z.tree)).not.toMatch(/확인이 필요한 서버가 \d+대/); expect(plain(z.tree)).toMatch(/차단기가 이 회차를 멈췄습니다 — 회차 메모와/); expect(locked(z, /시작$/)).toBe(true);
    // 확인할 서버와 차단기가 함께면 둘 다 말한다
    expect(T.ackText({ n: 2, unknown: 1, trip: 'rate' }, false)).toBe('차단기가 이 회차를 멈췄습니다. 앞 단계에 확인이 필요한 서버가 2대 있습니다(그중 1대는 바뀌었는지 모릅니다 — ‘결과 모르는 서버 검증’ 을 먼저 하는 것이 안전합니다). 살펴봤고, 그대로 다음 단계로 넘어갑니다.');
  });
  it('변경할 때의 점검에서 제외된 서버는 다시 대기로, 사전 점검에서 제외된 서버는 그 서버만 다시 점검으로 고를 수 있다 — 회차를 만들 때 제외된 서버는 고르지 못한다', async () => {
    const R = [row('x1', { state: 'excluded', rawState: 'excluded', preState: 'pending', wave: 0 }), row('x2', { state: 'excluded', rawState: 'excluded', preState: null }), row('x3', { state: 'excluded', rawState: 'pending', preState: 'excluded' })];
    const h = await panel(opFull({ summary: sum({ pending: 3, excluded: 3 }) }), { rows: R });
    const box = (k) => all(h.tree, (e) => e.type === 'input' && e.props['aria-label'] === `srv-${k} 선택`)[0];
    expect(['x1', 'x2', 'x3'].map((k) => !!box(k))).toEqual([true, false, true]); h.act(() => box('x3').props.onChange());
    expect(plain(h.tree)).toMatch(/고른 0대 다시 대기로/); expect(plain(h.tree)).toMatch(/고른 1대만/);
    h.act(() => box('x1').props.onChange()); expect(plain(h.tree)).toMatch(/고른 1대 다시 대기로/); expect(plain(h.tree)).toMatch(/고른 1대만/);
  });
  it('멈춘 단계를 이어 할 때도 묻는다 — 이어서 시작한다는 말로', async () => {
    const h = await panel(opFull({ status: 'paused', note: '차단기', summary: sum({ pending: 4, failed: 2 }) }), { rows: [row('f1', { state: 'failed', rawState: 'failed', wave: 0 }), row('f2', { state: 'failed', rawState: 'failed', wave: 0 })], preview: { ...PV, wave: 0, resume: true, count: 4 } });
    expect(plain(h.tree)).toMatch(/확인이 필요한 서버가 2대 있습니다\. 살펴봤고, 그대로 이어서 시작합니다/); expect(locked(h, /시작$/)).toBe(true);
    h.act(() => all(h.tree, (e) => e.type === 'label' && e.props['data-pw-ack'] === '').map((l) => all(l, (e) => e.type === 'input')[0])[0].props.onChange({ target: { checked: true } })); expect(locked(h, /시작$/)).toBe(false);
  });
  it('서버가 확인을 요구하면(409) 그 수로 묻는다 — 화면이 모르던 때도', async () => {
    const h = await panel(opFull()); expect(ackBox(h)).toBeUndefined();
    world.reply[`${P}/wave`] = { ok: false, needAck: true, attention: 5, unknown: 2, reason: '앞 단계에 확인이 필요한 서버가 5대 있습니다 — 확인한 뒤 넘어가세요' }; await press(h, /시작$/);
    typeOtp(h, '123456'); expect(plain(h.tree)).toMatch(/확인이 필요한 서버가 5대 있습니다\(그중 2대는 바뀌었는지 모릅니다[^)]*\)\. 살펴봤고/); expect(locked(h, /시작$/)).toBe(true); ackOn(h); expect(locked(h, /시작$/)).toBe(false);
    world.reply[`${P}/wave`] = { ok: true, wave: 1, count: 4 }; await press(h, /시작$/); expect(world.posts.at(-1).body.ackAttention).toBe(true);
    // 살펴봤다고 표시한 적이 없으면 표시했다고 보내지 않는다(서버가 아는 서버를 사람이 못 본 채 넘기지 않게)
    const z = await panel(opFull()); await press(z, /시작$/); expect(world.posts.at(-1).body).toEqual({ otp: '123456', ackAttention: false, seen: SEEN });
    // 되물은 수는 그때의 것이다 — 요약이 달라지면 지금 목록의 수로 다시 묻는다
    world.reply[`${P}/wave`] = { ok: false, needAck: true, attention: 5, reason: '확인' }; typeOtp(z, '123456'); await press(z, /시작$/); expect(plain(z.tree)).toMatch(/확인이 필요한 서버가 5대/);
    world.get[`${P}/targets`] = { ok: true, rows: [row('f', { state: 'failed', rawState: 'failed', wave: 0 })] }; await repoll(z, opFull({ updatedAt: 9, summary: sum({ pending: 4, changed: 1, failed: 1 }) })); expect(plain(z.tree)).toMatch(/확인이 필요한 서버가 1대/);
  });
  it('잠근 까닭은 OTP 보다 먼저 말하고, 요청이 도는 동안에는 모든 단추가 잠긴다', async () => {
    const h = await panel(opFull({ phase: 'created', wave: -1, prechecked: 0, summary: sum({ pending: 6 }) }), { otp: '' });
    expect(btn(h, /^새 값 만들기$/).props.title).toBe('사전 점검을 먼저 돌리세요'); expect(btn(h, /^점검 안 한 서버 점검$/).props.title).toBe(C.OTP_NEED);
    typeOtp(h, '123456'); expect(locked(h, /^새 값 만들기$/)).toBe(true); expect(locked(h, /^점검 안 한 서버 점검$/)).toBe(false);
    const g = await panel(OP, { rows: ROWS }); pickAll(g); ackOn(g); for (const re of OTP_BTNS) expect(locked(g, re), String(re)).toBe(false);
    world.reply[`${P}/precheck`] = () => new Promise(() => {}); g.act(() => btn(g, /^점검 안 한 서버 점검$/).props.onClick()); await g.settle(); for (const re of [...OTP_BTNS, /^회차 닫기…$/]) expect(locked(g, re), String(re)).toBe(true);
  });
  it('고른 법인만 싣고, 아무것도 고르지 않았으면 싣지 않는다', async () => {
    const two = opFull({ corps: [{ corp: 'vc-a', corpName: '서울', summary: sum({ pending: 4 }), stage: null }, { corp: 'vc-b', corpName: '파리', summary: sum({ pending: 2 }), stage: null }] });
    const h = await panel(two); h.act(() => btn(h, /^파리/).props.onClick()); await h.settle(); expect(world.gets.at(-1)).toEqual({ path: `${P}/wave-preview`, params: { corps: '["vc-b"]' } }); await press(h, /시작$/); expect(world.posts.at(-1).body).toEqual({ otp: '123456', ackAttention: false, corps: ['vc-b'], seen: SEEN });
  });
  it('E-5 법인 미지정 · 쉼표 든 법인 번호도 미리보기와 시작이 같은 법인을 말한다', async () => {
    const C1 = (corp, corpName) => ({ corp, corpName, summary: sum({ pending: 2 }), stage: null });
    const h = await panel(opFull({ corps: [C1('vc-a', '서울'), C1('', '법인 미지정'), C1('seoul,main', '서울 본사')] })); const asked = () => { const c = world.gets.at(-1).params.corps; return c === undefined ? null : JSON.parse(c); };
    expect(asked()).toBe(null);   // 고르지 않았으면 싣지 않는다(전 법인)
    h.act(() => btn(h, /^법인 미지정/).props.onClick()); await h.settle(); expect(asked()).toEqual(['']); await press(h, /시작$/); expect(world.posts.at(-1).body.corps).toEqual(['']);
    h.act(() => btn(h, /^서울 본사/).props.onClick()); await h.settle(); expect(asked()).toEqual(['', 'seoul,main']); typeOtp(h, '123456'); await press(h, /시작$/); expect(world.posts.at(-1).body.corps).toEqual(['', 'seoul,main']);
    h.act(() => btn(h, /^법인 미지정/).props.onClick()); h.act(() => btn(h, /^서울 본사/).props.onClick()); await h.settle(); expect(asked()).toBe(null); typeOtp(h, '123456'); await press(h, /시작$/); expect(world.posts.at(-1).body.corps).toBe(undefined);
  });
  it('화면에서 본 단계를 함께 보내고, 그 사이 달라졌다는 답이 오면 까닭을 보이고 다시 계산한다', async () => {
    const h = await panel(opFull()); const reads = () => world.gets.filter((g) => g.path === `${P}/wave-preview`).length; const before = reads(); world.get[`${P}/wave-preview`] = { ...PV, wave: 2, count: 9 };
    world.reply[`${P}/wave`] = { ok: false, code: 'preview-changed', reason: '그 사이 이 회차가 달라졌습니다' }; await press(h, /시작$/); await h.settle();
    expect(plain(h.tree)).toContain('그 사이 이 회차가 달라졌습니다'); expect(reads()).toBe(before + 1);
    world.reply[`${P}/wave`] = { ok: true, wave: 2, count: 9 }; typeOtp(h, '123456'); await press(h, /시작$/); expect(world.posts.at(-1).body.seen).toEqual({ wave: 2, count: 9 });
  });
  it('승인이 필요한 까닭을 시작하기 전에 말한다', async () => {
    const why = '승인 없이 바꾼 서버가 정한 비율을 넘습니다 — 서울: 이미 5대에 이번 4대를 더하면'; expect((await panel(opFull(), { preview: { ...PV, needApproval: true, approvalWhy: why } })).text).toContain(why); expect((await panel(opFull())).text).not.toContain('승인 없이 바꾼 서버가');
  });
  it('시도 창 안이라 아직 검증하지 못하는 서버가 있으면 ⑥ 에 그렇게 적는다', async () => {
    const t = async (verify) => (await panel(opFull({ summary: sum({ pending: 3, sent: 1, check: 2 }), verify }))).text; expect(await t({ ready: 1, waiting: 2 })).toContain('결과 모름 · 확인 필요 서버 가운데 2대는 시도 창이 지난 뒤 다시 확인할 수 있습니다.'); expect(await t({ ready: 3, waiting: 0 })).not.toContain('시도 창이 지난 뒤');
  });
  it('서버가 결과 모름의 수를 따로 주지 않으면 화면이 아는 수로 말한다 — 되물음을 받았다고 ‘바뀌었는지 모릅니다’ 가 사라지지 않는다', async () => {
    const h = await panel(opFull({ summary: sum({ pending: 3, changed: 2, sent: 1 }) }), { rows: [row('s', { state: 'sent', rawState: 'sent', wave: 0 })] }); ackOn(h);
    world.reply[`${P}/wave`] = { ok: false, needAck: true, attention: 2, reason: '앞 단계에 확인이 필요한 서버가 2대 있습니다 — 확인한 뒤 넘어가세요' }; await press(h, /시작$/);
    typeOtp(h, '123456'); expect(plain(h.tree)).toMatch(/확인이 필요한 서버가 2대 있습니다\(그중 1대는 바뀌었는지 모릅니다/); expect(locked(h, /시작$/)).toBe(true);
  });
  it('0대라고 이미 아는 단추는 잠근다 — 검증 · 재검증 · 새 값 · 점검', async () => {
    const none = await panel(opFull({ summary: sum({ pending: 6 }), wave: -1, phase: 'planned', waiting: { precheck: 0, plan: 0, ready: 6 } }));
    for (const re of [/^결과 모르는 서버 검증$/, /^변경된 서버 재검증$/, /^새 값 만들기$/, /^점검 안 한 서버 점검$/]) { expect(locked(none, re), String(re)).toBe(true); expect(btn(none, re).props.title).toMatch(/없습니다/); }
    // 점검에서 걸린 서버(불일치 · 닿지 못함 · 제외)는 같은 단추로 다시 점검한다 — ‘점검 전 0대’ 만 보고 잠그지 않는다
    for (const k of ['mismatch', 'unreachable', 'excluded']) expect(locked(await panel(opFull({ summary: sum({ pending: 5, [k]: 1 }), waiting: { precheck: 0, plan: 0, ready: 5 } })), /^점검 안 한 서버 점검$/), k).toBe(false);
    // 검증할 서버 수는 서버가 준 것(op.verify)이다 — 확인 필요(검증 실패)도 시도 창이 지나면 다시 확인한다. 창 안이면 잠그고 까닭을 말한다
    const V = /^결과 모르는 서버 검증$/; const chk = sum({ pending: 5, check: 1 });
    expect(locked(await panel(opFull({ summary: chk, verify: { ready: 1, waiting: 0 } })), V)).toBe(false);
    const w = await panel(opFull({ summary: chk, verify: { ready: 0, waiting: 1 } })); expect(locked(w, V)).toBe(true); expect(btn(w, V).props.title).toBe('시도 창이 지난 뒤 다시 확인할 수 있습니다');
    expect(locked(await panel(opFull({ summary: sum({ pending: 5, sent: 1 }), verify: { ready: 0, waiting: 0 } })), V)).toBe(true);
    // 그 칸이 없으면(옛 서버) 보냄 · 검증 대기만 센다
    for (const k of ['sent', 'verify-pending']) expect(locked(await panel(opFull({ summary: sum({ pending: 5, [k]: 1 }) })), V), k).toBe(false);
    expect(locked(await panel(opFull({ summary: chk })), V)).toBe(true);
    // 수를 받지 못했으면(옛 서버) 잠그지 않는다 — 모름은 0 이 아니다
    const old = await panel(opFull({ summary: sum({ pending: 6 }), wave: -1, phase: 'planned' })); expect(locked(old, /^새 값 만들기$/)).toBe(false); expect(locked(old, /^점검 안 한 서버 점검$/)).toBe(false);
  });
});

describe('법인을 골라 시작할 때 다른 법인에 멈춘 서버', () => {
  const line = (h) => plain(all(h.tree, (e) => e.type === 'span' && e.props['data-pw-elsewhere'] === '')[0] || null);
  const go = (o) => panel(opFull({ corps: [{ corp: 'vc-a', corpName: '서울', summary: sum({ pending: 4 }), stage: null }, { corp: 'vc-b', corpName: '파리', summary: sum({ pending: 2 }), stage: null }] }), { preview: { ...PV, ...o } });
  it('이어 하기면 건드리지 않는다고, 다음 단계면 대기로 돌린다고 말한다 — ‘다음 단계로 넘어갈 수 없다’ 는 말은 없다', async () => {
    expect(line(await go({ resume: true, elsewhere: 1200 }))).toBe('고르지 않은 법인에 멈춘 서버 1,200대는 이번에 건드리지 않습니다.');
    const tone = (h) => named(h.tree, 'Note').find((x) => all(x, (e) => e.props['data-pw-elsewhere'] === '').length).props.tone; expect(tone(await go({ resume: true, elsewhere: 2 }))).toBeUndefined(); expect(tone(await go({ resume: false, elsewhere: 2 }))).toBe('amber');   // 상태가 바뀌는 쪽만 눈에 띄게
    const n = await go({ resume: false, elsewhere: 3 }); expect(line(n)).toBe('다른 법인에 멈춰 있던 서버 3대는 시작할 때 대기로 돌립니다 — 그 법인을 고르면 다시 들어갑니다.'); expect(n.text).not.toMatch(/건드리지 않습니다|넘어갈 수 없습니다/);
    expect(line(await go({ resume: false, elsewhere: 0 }))).toBe('');
    // 고른 법인에 넣을 서버가 0대면 시작할 수 없으므로 대기로 돌아가지도 않는다 — 이어 가는 길을 말한다
    const z = await go({ resume: false, elsewhere: 3, count: 0 }); expect(line(z)).toBe('고른 법인에는 넣을 서버가 없습니다 — 다른 법인에 멈춘 서버가 3대 있습니다. 그 법인을 고르거나 법인 고르기를 풀면 이어 갑니다.');
    expect(z.text).not.toMatch(/넘어갈 수 없습니다|대기로 돌립니다/); expect(btn(z, /시작$/).props.title).toBe('이 단계에 넣을 서버가 없습니다');
  });
});

/* ══ 2차 E-8 — ‘확인 필요’ 는 한 화면에서 한 수다 ══ */

const ackBoxOf = (h) => all(h.tree, (e) => e.type === 'label' && e.props['data-pw-ack'] === '')[0];
const tick = (h) => h.act(() => all(ackBoxOf(h), (e) => e.type === 'input')[0].props.onChange({ target: { checked: true } }));
/** 첫 열의 제목으로 표를 찾는다 — { 제목들, 줄의 글자(제목 → 값) }. */
const tableOf = (h, first) => {
  const t = named(h.tree, 'STable').find((x) => plain(all(x, (e) => e.type === 'th')[0].props.children) === first);
  const head = all(t, (e) => e.type === 'th').map((e) => plain(e.props.children));
  const line = (key) => { const tr = all(t, (e) => e.type === 'tr' && e.key === key)[0]; const c = React.Children.toArray(tr.props.children).map((x) => plain(x)); if (c.length !== head.length) throw new Error(`칸 ${c.length} · 제목 ${head.length}`); return Object.fromEntries(head.map((k, i) => [k, c[i]])); };
  return { t, head, line };
};
describe('E-8 확인 필요의 수', () => {
  const at = (state, wave, o = {}) => row(`${state}${wave}${o.n || ''}`, { state, rawState: state, wave, ...o });
  const hintOf = (h) => plain(named(h.tree, 'Note').find((n) => /지금 단계:/.test(plain(n))));
  const PRE = (n) => row(`pre${n}`, { state: 'mismatch', rawState: 'pending', preState: 'mismatch' });
  // 앞 단계(0)에서 이미 살펴본 실패 1 · 마지막 단계(1)의 실패 · 검증 실패 · 불일치 3 · 점검에서 걸린 불일치 2 · 시작할 수 있는 서버 4
  const ROWS = [at('failed', 0), at('failed', 1), at('check', 1), at('mismatch', 1), at('changed', 1), PRE(1), PRE(2), ...[1, 2, 3, 4].map((n) => row(`p${n}`))];
  const OP = opFull({ wave: 1, summary: sum({ failed: 2, check: 1, mismatch: 3, changed: 1, pending: 4 }), waiting: { precheck: 0, plan: 0, ready: 4 }, verify: { ready: 0, waiting: 0 } });

  it('안내 줄 · 확인 칸이 같은 수다 — 점검에서 걸린 후보 불일치는 따로 말한다', async () => {
    const h = await panel(OP, { rows: ROWS }); const t = hintOf(h);
    expect(plain(ackBoxOf(h))).toMatch(/^앞 단계에 확인이 필요한 서버가 3대 있습니다\. 살펴봤고/); expect(t).toMatch(/앞 단계의 확인 필요 3대를 먼저 살펴보세요/);
    expect(t).toContain('후보 불일치 2대는 이번에 들어가지 않습니다(② 에서 다시 점검할 수 있습니다)');
    // 물을 서버가 없고 불일치뿐이면 ‘확인 필요’ 라고 하지 않는다
    const q = await panel(opFull({ wave: 1, summary: sum({ mismatch: 1, changed: 1, pending: 1 }), waiting: { precheck: 0, plan: 0, ready: 1 } }), { rows: [PRE(1), at('changed', 1), row('p')] });
    expect(ackBoxOf(q)).toBe(undefined); expect(hintOf(q)).toMatch(/^⑤ 다음 단계를 시작할 수 있습니다\(준비된 1대\)\. 후보 불일치 1대는 이번에 들어가지 않습니다/); expect(hintOf(q)).not.toContain('확인 필요');
    // 서버가 다른 수로 되물었으면 두 곳 다 그 수다
    const z = await panel(opFull({ waiting: { precheck: 0, plan: 0, ready: 4 } })); world.reply[`${P}/wave`] = { ok: false, needAck: true, attention: 5, unknown: 0, reason: '확인' }; await press(z, /시작$/);
    expect(plain(ackBoxOf(z))).toContain('확인이 필요한 서버가 5대'); expect(hintOf(z)).toContain('확인 필요 5대를 먼저');
  });
  it('이어 하기면 ‘이 단계’ 라고 하고, 서버별 목록을 아직 못 읽었으면(회차 전체의 넓은 수) 어느 단계인지 말하지 않는다', async () => {
    const h = await panel({ ...OP, status: 'paused', note: '차단기' }, { rows: ROWS, preview: { ...PV, wave: 1, resume: true } }); expect(plain(ackBoxOf(h))).toMatch(/^이 단계에 확인이 필요한 서버가 3대/);
    world.poll[P] = { ok: true, op: OP }; const host = mount(PwRun, { status: statusOf([OP]), go() {} }); const el = panelOf(host); host.unmount();
    world.get[`${P}/wave-preview`] = PV; world.get[`${P}/targets`] = new Error('잠시 뒤'); const b = mount(el.type, el.props); await b.settle();
    expect(plain(ackBoxOf(b))).toMatch(/^확인이 필요한 서버가 6대 있습니다\. /); expect(hintOf(b)).toMatch(/— 확인 필요 6대를 먼저 살펴보세요/); expect(hintOf(b)).not.toContain('후보 불일치');
    tick(b); world.reply[`${P}/wave`] = { ok: false, needAck: true, attention: 5, unknown: 0, reason: '확인' }; typeOtp(b, '123456'); await press(b, /시작$/);
    expect(plain(ackBoxOf(b))).toMatch(/^앞 단계에 확인이 필요한 서버가 5대 있습니다\. /);   // 되물은 수는 서버가 단계로 센 것이다
  });
  it('시작할 서버가 없으면 살펴봤는지 묻지 않는다(넘어갈 것이 없다) — 안내 줄의 수와 다른 수를 나란히 두지 않는다', async () => {
    const op = opFull({ wave: 1, summary: sum({ failed: 2, check: 1, changed: 3 }), waiting: { precheck: 0, plan: 0, ready: 0 }, verify: { ready: 0, waiting: 0 } });
    const h = await panel(op, { rows: [at('failed', 1), at('failed', 1, { n: 'b' }), at('check', 1)], preview: { ...PV, wave: 2, count: 0, byCorp: {} } });
    expect(ackBoxOf(h)).toBe(undefined); expect(btn(h, /시작$/).props.title).toBe('이 단계에 넣을 서버가 없습니다'); expect(hintOf(h)).toMatch(/바뀌지 않은 서버 2대.*확인 필요 서버가 1대 있습니다/);
  });
  it('법인별 진행 표의 열은 겹치지 않는다 — 더하면 전체가 된다(어떤 상태가 섞여도)', async () => {
    const corp = (k, o) => ({ corp: k, corpName: k, summary: sum(o), stage: null });
    const all12 = { pending: 3, running: 1, sent: 1, changed: 2, 'verify-pending': 1, check: 1, reverted: 1, mismatch: 2, unreachable: 1, failed: 1, excluded: 1, skipped: 1, other: 1 };
    const h = await panel(opFull({ corps: [corp('vc-a', all12), corp('vc-b', { mismatch: 1, changed: 2 })] })); const { head, line } = tableOf(h, '법인'); const a = line('vc-a');
    expect(a).toMatchObject({ 전체: '17', 변경됨: '2', 대기: '3', '확인 필요': '5', '닿지 못함': '1', '후보 불일치': '2', 제외: '1', '진행 중': '1', 건너뜀: '1', '상태 모름': '1' });
    for (const k of ['vc-a', 'vc-b']) { const { 법인: _n, 전체, ...rest } = line(k); expect(Object.values(rest).reduce((n, v) => n + Number(v), 0), k).toBe(Number(전체)); }
    expect(line('vc-b')).toMatchObject({ 전체: '3', '확인 필요': '0', '후보 불일치': '1' });
    // 드문 상태의 열은 있을 때만 생기고, 늘 있는 열의 자리(정렬 기준)를 밀지 않게 맨 뒤에 온다
    const two = await panel(opFull({ corps: [corp('vc-a', { pending: 4, changed: 2 }), corp('vc-b', { mismatch: 1 })] })); const plainHead = ['법인', '전체', '변경됨', '대기', '확인 필요', '닿지 못함', '후보 불일치', '제외'];
    expect(tableOf(two, '법인').head).toEqual(plainHead); expect(head).toEqual([...plainHead, '진행 중', '건너뜀', '상태 모름']);
  });
  it('위 목록의 ‘확인 필요’ 도 같은 셈이다 — 후보 불일치는 그 옆에 따로 적는다', () => {
    const h = mount(PwRun, { status: statusOf([opRow('op-a', { summary: sum({ pending: 3, failed: 1, mismatch: 2 }) }), opRow('op-b', { summary: sum({ pending: 3, mismatch: 1 }) }), opRow('op-c', { summary: sum({ pending: 3, check: 1 }) })]), go() {} });
    const { t, line } = tableOf(h, '작전 · 회차'); expect([line('op-a'), line('op-b'), line('op-c')].map((x) => x['확인 필요'])).toEqual(['1 · 불일치 2', '0 · 불일치 1', '1']);
    const td = (k) => all(all(t, (e) => e.type === 'tr' && e.key === k)[0], (e) => e.type === 'td')[5]; expect([td('op-a').props['data-sort'], td('op-b').props['data-sort']]).toEqual([1, 0]);
    const help = all(t, (e) => e.type === 'th' && plain(e.props.children) === '확인 필요')[0].props.title; expect(help).toMatch(/을\(를\) 합한 수입니다\. 후보 불일치는 바꾸지 않은 서버라 따로 셉니다/); expect(help.split('을(를) 합한 수')[0]).not.toContain('후보 불일치');   // 합한 것에는 넣지 않는다
    expect(T.attentionHelp({ attention: ['check'], labels: LABELS })).not.toContain('후보 불일치');   // 서버가 그 상태를 세지 않으면 말하지 않는다
    expect(T.attentionOf({ attention: 1, by: { mismatch: 3 } })).toBe(0); expect(T.attentionOf(undefined)).toBe(0);   // 서버의 합에 불일치가 들지 않았어도 음수로 보이지 않는다
    expect([T.attentionHelp({ attention: ['mismatch'], labels: LABELS }), T.attentionHelp({}), T.attentionHelp(null)]).toEqual(['', '', '']);   // 합한 것이 무엇인지 모르면 아무 말도 하지 않는다
  });
});

/* ══ 2차 E-9 — 점검할 서버가 없는데 열린 단추 ══ */

describe('E-9 점검할 서버가 있는가', () => {
  const B = /^점검 안 한 서버 점검$/;
  const go = (extra, by, o = {}) => panel(opFull({ summary: sum({ pending: 1, ...by }), waiting: { precheck: 0, plan: 0, ready: 1 }, ...o }), { rows: [row('p'), ...extra] });
  it('만들 때 제외된 서버 · 변경 단계에서 끝난 서버는 다시 점검하지 않으므로 세지 않는다 — 잠그고 까닭을 말한다', async () => {
    for (const k of ['excluded', 'mismatch', 'unreachable', 'failed', 'check', 'sent', 'changed', 'reverted', 'verify-pending', 'skipped']) {
      const h = await go([row('x', { state: k, rawState: k, wave: 0 })], { [k]: 1 }); expect(locked(h, B), k).toBe(true); expect(btn(h, B).props.title, k).toBe('점검할 서버가 없습니다');
    }
  });
  it('점검한 적이 없거나 점검에서 걸린 서버(아직 대기)가 있으면 연다', async () => {
    for (const k of ['mismatch', 'unreachable', 'excluded']) expect(locked(await go([row('x', { state: k, rawState: 'pending', preState: k })], { [k]: 1 }), B), k).toBe(false);
    expect(locked(await go([row('x', { prechecked: false })], { pending: 2 }, { waiting: { precheck: 1, plan: 0, ready: 1 } }), B)).toBe(false);
  });
  it('서버별 목록을 다 받지 못했으면 0대라고 하지 않는다 — 회차 응답이 목록보다 새것이면 그쪽을 믿는다', async () => {
    expect(locked(await panel(opFull({ summary: sum({ pending: 1, excluded: 1 }), waiting: { precheck: 0, plan: 0, ready: 1 } }), { rows: [row('p')] }), B)).toBe(false);   // 두 대 가운데 한 줄만 받음
    expect(locked(await go([row('x', { state: 'excluded', rawState: 'excluded' })], { excluded: 1 }, { waiting: { precheck: 2, plan: 0, ready: 0 } }), B)).toBe(false);      // 목록이 낡았다(그 사이 두 대가 점검 전이 됐다)
    expect(locked(await panel(opFull({ summary: sum({ pending: 2 }), waiting: { precheck: 0, plan: 0, ready: 2 } }), { rows: [row('p', { prechecked: false }), row('q', { prechecked: false })] }), B)).toBe(true);   // 반대로 목록이 낡아 ‘점검 전’ 으로 남았다
    expect(T.precheckLeft(null, null)).toBe(null); expect(T.precheckLeft(opFull(), null)).toBe(null);
  });
});

/* ══ 2차 E-10 — 변경 허용 시간 ══ */

describe('E-10 허용 시간 밖', () => {
  const OUT = (o = {}) => ({ n: 2, all: false, never: false, corps: [{ corp: 'vc-b', name: '바르샤바', n: 2 }], ...o });
  const OP = opFull({ wave: -1, phase: 'planned', summary: sum({ pending: 4 }), waiting: { precheck: 0, plan: 0, ready: 4 } }); const PV0 = { ...PV, wave: 0, count: 4 };
  const note = (h) => { const e = all(h.tree, (x) => x.props['data-pw-outside'] === ''); if (e.length > 1) throw new Error('두 번 적음'); return plain(e[0] || null); };
  const hintOf = (h) => plain(named(h.tree, 'Note').find((n) => /지금 단계:/.test(plain(n))));
  const S = /(시작|승인 요청)$/;

  it('일부 법인만 밖이면 넣지 않을 대수를 법인과 함께 미리 말하고 시작은 열어 둔다 — 시작한 뒤에는 실제로 시작한 대수로 말한다', async () => {
    const h = await panel(OP, { preview: { ...PV0, outside: OUT() } }); expect(note(h)).toBe('2대는 허용 시간 밖이라 이번에 넣지 않습니다(바르샤바 2대) — 대기로 남습니다.'); expect(locked(h, S)).toBe(false);
    expect(hintOf(h)).toContain('준비된 4대 · 이번 단계의 2대는 허용 시간 밖'); expect(hintOf(h)).not.toContain('시작할 수 있는 4대');
    world.reply[`${P}/wave`] = { ok: true, wave: 0, count: 2, outside: 2 }; await press(h, S);
    expect(world.posts.at(-1).body.seen).toEqual({ wave: 0, count: 4 });   // 본 단계의 대조는 미리보기의 수 그대로(창 밖 포함)
    expect(h.text).toContain('2대를 시작했습니다. 허용 시간 밖 2대는 넣지 않았습니다.');
  });
  it('전부 밖이면 까닭을 말하고 시작을 잠근다 — 안내 줄도 ‘시작할 수 있다’ 고 하지 않는다', async () => {
    const h = await panel(OP, { preview: { ...PV0, outside: OUT({ n: 4, all: true, corps: [{ corp: 'vc-a', name: '서울', n: 3 }, { corp: '', name: '', n: 1 }] }) } });
    expect(note(h)).toBe('이번에 넣을 서버가 모두 변경 허용 시간 밖입니다(서울 3대 · 법인 미지정 1대) — 허용 시간이 되면 시작하세요.'); expect(locked(h, S)).toBe(true); expect(btn(h, S).props.title).toBe(note(h));
    expect(hintOf(h)).toMatch(/^④ 시험 변경은 허용 시간이 되면 시작하세요\(준비된 4대\) — 지금은 이번에 넣을 서버가 모두 변경 허용 시간 밖입니다\./); expect(hintOf(h)).not.toMatch(/시작할 수 있/);
    // 멈춘 회차 · 여러 할 일 · 결과 모름이 남은 회차의 안내 줄도 같은 사실을 따른다
    const all4 = OUT({ n: 4, all: true }); const T1 = (o) => T.nextHint(opFull(o), { held: { outside: all4, none: true } }); expect(T.nextHint(opFull({ waiting: { precheck: 0, plan: 0, ready: 4 } }), { held: { outside: all4 } }), '그 칸(none)을 모르는 서버').toMatch(/^⑤ 다음 단계는 허용 시간이 되면 시작하세요/); const W = { precheck: 0, plan: 0, ready: 4 };
    expect(T1({ status: 'paused', note: '차단기', waiting: W })).toMatch(/^멈춘 회차입니다 — 아래 사유를 먼저 확인하세요\. ⑤ 다음 단계는 허용 시간이 되면 시작하세요/); expect(T1({ status: 'paused', note: '차단기', waiting: W })).not.toContain('이어서 시작하세요');
    expect(T1({ waiting: { precheck: 1, plan: 0, ready: 4 } })).toMatch(/준비된 4대 → ⑤ 다음 단계\(지금은 허용 시간 밖\)/);
    expect(T1({ summary: sum({ pending: 4, sent: 1 }), waiting: W })).not.toMatch(/넘어갈 수 있습니다/);
  });
  it('멈춘 단계가 전부 밖이어도 보낼 수 있는 다른 법인은 골라서 먼저 이을 수 있다고 말한다 — 단추를 잠그면 서버의 같은 안내(거절 문구)를 볼 수 없다(재현: ‘허용 시간이 되면’ · ‘다음 시작에서 이어 갑니다’ 만 보여 기다리게 했다)', async () => {
    const O2 = opFull({ waiting: { precheck: 0, plan: 0, ready: 8 }, summary: sum({ changed: 2, pending: 8 }) }); const shut = (o = {}) => OUT({ n: 1, all: true, corps: [{ corp: 'vc-b', name: '바르샤바', n: 1 }], ...o }); const PV1 = (o = {}) => ({ ...PV, wave: 1, count: 1, behind: 1, none: true, others: 1, outside: shut(), ...o });
    const tip = ' 지금 보낼 수 있는 서버가 있는 다른 법인 1곳은 ‘법인 한정’ 에서 골라 먼저 이어 갈 수 있습니다.'; const waits = '다음 시작에서 이어 갑니다';
    const h = await panel(O2, { preview: PV1() }); expect(note(h)).toBe(`이번에 넣을 서버가 모두 변경 허용 시간 밖입니다(바르샤바 1대) — 허용 시간이 되면 시작하세요.${tip}`); expect(btn(h, S).props.title).toBe(note(h)); expect(locked(h, S)).toBe(true); expect(h.text).not.toContain(waits);
    expect(hintOf(h)).toMatch(/^⑤ 다음 단계는 허용 시간이 되면 시작하세요\(준비된 8대\) — 지금은 이번에 넣을 서버가 모두 변경 허용 시간 밖입니다\(지금 보낼 수 있는 다른 법인은 ⑤ 에서 골라 먼저 이어 갈 수 있습니다\)\./);
    const never = await panel(O2, { preview: PV1({ outside: shut({ never: true }) }) }); expect(note(never)).toMatch(/^허용 시간이 열리는 때가 없는 설정입니다/); expect(note(never).endsWith(tip)).toBe(true); expect(never.text).not.toContain(waits);
    // 잠그지 않는 때(일부만 밖 · 전부 안)에는 앞 단계 설명을 그대로 두고, 다른 법인이 없으면 아무 말도 더하지 않는다
    for (const outside of [shut({ all: false }), null]) { const x = await panel(O2, { preview: PV1({ count: 3, outside, none: false, others: 0 }) }); expect(x.text).toContain(`더 앞선 법인 1곳은 ${waits}`); expect(x.text).not.toContain('골라 먼저 이어'); }
    for (const others of [0, undefined]) { const x = await panel(O2, { preview: PV1({ others }) }); expect(note(x)).toMatch(/시작하세요\.$/); expect(x.text).not.toContain('골라 먼저 이어'); }
    // 승인 상자에는 법인을 고르는 자리가 없다
    const ap = { wave: 1, count: 1, requestedBy: 'op2', requestedAt: T0, approvedAt: null, digest: 'd', byCorp: [{ corp: 'vc-b', name: '바르샤바', n: 1 }] }; const x = await panel({ ...O2, approval: ap }, { preview: PV1({ others: 0 }) }); expect(note(x)).toMatch(/허용 시간이 되면 승인하세요\.$/); expect(x.text).not.toContain('골라 먼저 이어');
    expect(hintOf(x)).toMatch(/승인을 기다립니다 — 지금은 승인해도 시작할 수 없습니다\(까닭은 아래 상자의 안내를 보세요\)\./);
    // 요청의 시한이 먼저 지난다(서버의 `late`) — 기다렸다 승인하라고 하지 않는다(6차 F2 재현: ‘허용 시간이 되면 승인하세요’ 와 ‘14:27 까지 승인할 수 있습니다’ 가 함께였고 창은 15:57 에 열렸다)
    const y = await panel({ ...O2, approval: ap }, { preview: PV1({ others: 0, outside: shut({ late: true }) }) }); expect(note(y)).toBe('이번에 넣을 서버가 모두 변경 허용 시간 밖입니다(바르샤바 1대) — 이 요청의 승인 시한 안에는 허용 시간이 열리지 않습니다. 요청을 취소하고, 허용 시간이 된 뒤 다시 요청하세요.');
    expect(hintOf(y)).toMatch(/승인 요청의 시한 안에는 허용 시간이 열리지 않습니다 — 요청을 취소하고, 허용 시간이 된 뒤 다시 시작을 누르세요\./); expect(locked(y, /^승인하고 시작$/)).toBe(true); expect(btn(y, /^승인하고 시작$/).props.title).toBeTruthy();
  });
  it('보낼 곳이 없는 서버(담당 엣지를 모름 · 그 엣지의 판이 낮음 …)도 누르기 전에 말한다 — 대수 · 법인 · 까닭, 한 대도 없으면 잠그고 ‘다시 확인’ 으로 다시 묻는다(6차 F1 재현: ‘4대의 비밀번호를 바꿉니다’ 라고 하고 1대를 바꿨다)', async () => {
    const WHY = '담당 엣지가 바뀜 — 그 법인의 담당을 다시 정하세요'; const stuck = (o = {}) => ({ n: 3, all: false, corps: [{ corp: 'vc-b', name: '바르샤바', n: 3 }], heads: ['담당 엣지가 바뀜 3대'], text: WHY, ...o }); const held = (h) => { const e = all(h.tree, (x) => x.props['data-pw-held'] === ''); if (e.length > 1) throw new Error('두 번 적음'); return e[0] ? plain(named(e[0], 'Note')[0]) : ''; };
    let h = await panel(OP, { preview: { ...PV0, stuck: stuck() } }); expect(held(h)).toBe(`3대는 지금 보낼 수 없습니다(바르샤바 3대) — 이번에 넣지 않고 대기로 남깁니다. 까닭: ${WHY}.`); expect([locked(h, S), note(h)]).toEqual([false, '']); expect(hintOf(h)).toContain('준비된 4대 · 이번 단계의 3대는 보낼 수 없음'); expect(hintOf(h)).not.toContain('시작할 수 있는');
    world.reply[`${P}/wave`] = { ok: true, wave: 0, count: 1, outside: 0, stuck: 3 }; await press(h, S); expect(h.text).toContain('1대를 시작했습니다. 3대는 보낼 수 없어 대기로 남겼습니다(까닭은 서버별 사유에 적어 두었습니다).');
    h = await panel(OP, { preview: { ...PV0, none: true, stuck: stuck({ n: 4, all: true, corps: [{ corp: 'vc-b', name: '바르샤바', n: 4 }] }) } }); expect(held(h)).toBe(`이번에 넣을 서버를 모두 지금 보낼 수 없습니다(바르샤바 4대). 까닭: ${WHY}.`); expect(locked(h, S)).toBe(true); expect(btn(h, S).props.title).toBe(held(h)); expect(hintOf(h)).toMatch(/지금 시작할 수 없습니다/); expect(hintOf(h)).not.toMatch(/시작하세요\(|시작할 수 있는/);
    world.get[`${P}/wave-preview`] = { ...PV0 }; await press(h, /^다시 확인$/); expect([held(h), locked(h, S)]).toEqual(['', false]);
    // 허용 시간 밖과 겹치면 한 줄로 둘 다
    h = await panel(OP, { preview: { ...PV0, none: true, outside: OUT({ n: 1, all: true }), stuck: stuck() } }); expect(held(h)).toBe(`지금 보낼 수 있는 서버가 없습니다 — 1대는 변경 허용 시간 밖이고(바르샤바 2대), 3대는 보낼 수 없습니다(바르샤바 3대). 까닭: ${WHY}.`); expect([note(h), locked(h, S)]).toEqual(['', true]);
    h = await panel(OP, { preview: { ...PV0, none: true, outside: OUT({ n: 1, all: true, never: true }), stuck: stuck() } }); expect(held(h)).toBe(`지금 보낼 수 있는 서버가 없습니다 — 1대는 허용 시간이 열리는 때가 없는 설정이고(바르샤바 2대), 3대는 보낼 수 없습니다(바르샤바 3대). 까닭: ${WHY}.`);
    // 승인 상자 — 승인할 사람이 OTP 를 쓰기 전에
    const ap = { wave: 0, count: 4, requestedBy: 'op2', requestedAt: T0, approvedAt: null, digest: 'd', byCorp: [{ corp: 'vc-b', name: '바르샤바', n: 4 }] }; h = await panel({ ...OP, approval: ap }, { preview: { ...PV0, stuck: stuck() } }); expect(held(h)).toBe(`3대는 지금 보낼 수 없습니다(바르샤바 3대) — 승인해 시작할 때도 그러면 이번에 넣지 않습니다. 까닭: ${WHY}.`); expect(btn(h, /^승인하고 시작$/).props.title || '').not.toContain('보낼 수 없');
    h = await panel({ ...OP, approval: ap }, { preview: { ...PV0, none: true, stuck: stuck({ n: 4, all: true }) } }); expect(btn(h, /^승인하고 시작$/).props).toMatchObject({ disabled: true, title: held(h) }); expect(hintOf(h)).toContain('지금은 승인해도 시작할 수 없습니다');
    // 허용 시간이 요청의 시한 안에 열리지 않는 서버와 보낼 수 없는 서버가 섞였다 — 까닭이 하나가 아니므로 ‘허용 시간이 된 뒤 다시’ 라고 하지 않는다
    h = await panel({ ...OP, approval: ap }, { preview: { ...PV0, none: true, outside: OUT({ n: 1, all: true, late: true }), stuck: stuck() } }); expect(hintOf(h)).toContain('지금은 승인해도 시작할 수 없습니다(까닭은 아래 상자의 안내를 보세요)'); expect(hintOf(h)).not.toContain('허용 시간이 된 뒤 다시');
    const LATE = '시한 안에 그 까닭도 풀리지 않으면 이 요청으로는 시작할 수 없습니다 — 요청을 취소하고, 허용 시간이 되거나 까닭이 풀린 뒤 다시 요청하세요.'; expect(held(h), '창을 기다리다 시한을 넘기지 않게(7차 재현)').toBe(`지금 보낼 수 있는 서버가 없습니다 — 1대는 이 요청의 승인 시한 안에 허용 시간이 열리지 않고(바르샤바 2대), 3대는 보낼 수 없습니다(바르샤바 3대). 까닭: ${WHY}. ${LATE}`); expect(btn(h, /^승인하고 시작$/).props.title).toBe(held(h));
    for (const outside of [OUT({ n: 1, all: true }), OUT({ n: 1, all: true, never: true, late: true }), OUT({ n: 0, late: true }), null]) expect(T.heldView({ none: true, outside, stuck: stuck() }, { approval: true, act: '승인' }).lock, JSON.stringify(outside)).not.toMatch(/시한/);
  });
  it('대기 줄에 남은 사유는 지난 시작에서 보내지 않은 까닭이라고 때를 밝힌다 — 지금도 그렇다는 말로 읽히던 것(7차 재현: 담당 엣지를 안 뒤에도 ‘아직 확인하지 못함’) · 점검에서 걸렸거나 끝난 서버의 사유는 그대로다', async () => {
    const seen = async (r) => { const h = await panel(OP, { preview: PV0, rows: [row('a', r)] }); return h.text; }; const LB = LABELS.reason; const code = 'login-timeout'; const said = T.reasonLabel(LB, code); const past = `지난 시작에서 보내지 않음: ${said}`;
    expect(await seen({ state: 'pending', rawState: 'pending', reason: code })).toContain(past);
    for (const o of [{ state: 'unreachable', rawState: 'pending', reason: code }, { state: 'failed', rawState: 'failed', reason: code }]) { const text = await seen(o); expect(text).toContain(said); expect(text).not.toContain('지난 시작에서'); }
    expect(await seen({ state: 'pending', rawState: 'pending', reason: '' })).not.toContain('지난 시작에서'); expect([T.rowWhy(LB, code, true), T.rowWhy(LB, code), T.rowWhy(LB, '', true), T.rowWhy(LB, null)]).toEqual([past, said, '', '']);
  });
  it('건너뛴 법인을 말한다 — 지금 보낼 수 있는 서버가 없어 이번 단계에 들지 않은 까닭을 알 수 없었다', async () => {
    const said = (h) => plain(all(h.tree, (x) => x.props['data-pw-passed'] === '')[0] || null); const passed = [{ corp: 'vc-b', name: '바르샤바', n: 12, stuck: 0 }, { corp: 'vc-c', name: '뉴욕', n: 3, stuck: 3 }, { corp: 'vc-d', name: '', n: 2, stuck: 1 }];
    expect(said(await panel(OP, { preview: { ...PV0, passed } }))).toBe('법인 3곳은 지금 보낼 수 있는 서버가 없어 이번에 건너뜁니다 — 바르샤바 12대(허용 시간 밖), 뉴욕 3대(보낼 수 없음), vc-d 2대(허용 시간 밖 · 보낼 수 없음). 다음 시작에서 다시 봅니다.');
    expect(said(await panel(OP, { preview: { ...PV0, passed: passed.slice(0, 1), none: true, outside: OUT({ n: 4, all: true }) } }))).toBe('다른 법인 1곳도 지금 보낼 수 있는 서버가 없습니다 — 바르샤바 12대(허용 시간 밖).'); for (const p of [[], undefined, null]) expect(said(await panel(OP, { preview: { ...PV0, passed: p } }))).toBe('');
    { const h = await panel(OP, { preview: { ...PV0, count: 2, passed: passed.slice(0, 1) } }); expect(hintOf(h), '맨 위의 대수는 준비된 서버의 수다 — 지금 시작할 수 있는 수라고 하지 않는다(7차 재현: 6대라 하고 2대를 바꿨다)').toMatch(/^④ 시험 변경을 시작하세요\(준비된 4대\)/); expect(h.text).not.toMatch(/시작할 수 있는 \d/); expect(locked(h, S)).toBe(false); }
    const lag = (h) => all(h.tree, (x) => x.type === 'div' || x.props['data-note'] !== undefined).length >= 0 && /이번에는 (.*?)가장 뒤처진 단계의 법인만 넣고, 더 앞선 법인 2곳은/.exec(h.text)?.[1]; for (const [p, want] of [[passed, '지금 보낼 수 있는 법인 가운데 '], [[], '']]) expect(lag(await panel(OP, { preview: { ...PV0, behind: 2, passed: p } }))).toBe(want);
    expect(T.passedText(Array.from({ length: 8 }, (_, i) => ({ corp: `c${i}`, name: `법인${i}`, n: 1, stuck: 0 })))).toMatch(/^법인 8곳은 .*법인4 1대\(허용 시간 밖\) 외 3곳\. 다음 시작에서 다시 봅니다\.$/);
  });
  it('창이 열리는 때가 없는 설정이면 기다리라고 하지 않는다', async () => {
    const h = await panel(OP, { preview: { ...PV0, outside: OUT({ n: 4, all: true, never: true }) } }); const both = '설정의 허용 시간을 고친 뒤 회차를 새로 ';
    expect(note(h)).toMatch(/^허용 시간이 열리는 때가 없는 설정입니다\(바르샤바 2대\) — 회차를 만들 때의 .*설정의 허용 시간을 되돌리거나, 회차를 닫고 새로 만드세요\.$/);
    // 지금 설정만으로도 열리는 때가 없으면(주소가 같은 다른 법인) 하나만 해서는 풀리지 않는다
    const now = await panel(OP, { preview: { ...PV0, outside: OUT({ n: 4, all: true, never: true, neverNow: true }) } }); expect(note(now)).toBe(`허용 시간이 열리는 때가 없는 설정입니다(바르샤바 2대) — 직접 등록한 서버는 주소가 같은 목록 서버의 법인도 허용 시간이어야 합니다. ${both}만드세요.`); expect(locked(now, S)).toBe(true);
    const part = await panel(OP, { preview: { ...PV0, outside: OUT({ never: true, neverNow: true }) } }); expect(note(part)).toBe(`2대는 허용 시간이 열리는 때가 없는 설정이라 넣지 않습니다(바르샤바 2대) — ${both}만들어야 바꿀 수 있습니다.`); expect(locked(part, S)).toBe(false); expect(note(h)).not.toContain('허용 시간이 되면'); expect(btn(h, S).props.title).toBe(note(h)); expect(locked(h, S)).toBe(true);
    // 만들 때의 창만으로 그렇다(설정은 그 뒤에 고쳤다) — 되돌리라고 하지 않는다
    const then = await panel(OP, { preview: { ...PV0, outside: OUT({ n: 4, all: true, never: true, neverThen: true }) } }); expect(note(then)).toBe('허용 시간이 열리는 때가 없는 설정입니다(바르샤바 2대) — 회차를 만들 때의 허용 시간이 그렇습니다(지금 설정을 고쳐도 이 회차에는 그대로 남습니다). 회차를 닫고 새로 만드세요.'); expect(locked(then, S)).toBe(true);
    expect(note(await panel(OP, { preview: { ...PV0, outside: OUT({ never: true, neverThen: true }) } }))).toBe('2대는 허용 시간이 열리는 때가 없는 설정이라 넣지 않습니다(바르샤바 2대) — 회차를 새로 만들어야 바꿀 수 있습니다.');
    expect(hintOf(h)).toMatch(/허용 시간이 열리는 때가 없는 설정/); expect(hintOf(h)).not.toMatch(/되면 시작/);
    const some = await panel(OP, { preview: { ...PV0, outside: OUT({ never: true }) } }); expect(note(some)).toBe('2대는 허용 시간이 열리는 때가 없는 설정이라 넣지 않습니다(바르샤바 2대) — 설정의 허용 시간을 되돌리거나 회차를 새로 만들어야 바꿀 수 있습니다.'); expect(locked(some, S)).toBe(false);
  });
  it('그 칸이 없거나(옛 응답) 전부 창 안이면 아무 말도 더하지 않는다', async () => {
    for (const outside of [undefined, null, { n: 0, all: false, never: false, corps: [] }, { all: true }]) { const h = await panel(OP, { preview: { ...PV0, ...(outside === undefined ? {} : { outside }) } }); expect(note(h)).toBe(''); expect(locked(h, S)).toBe(false); expect(hintOf(h)).toContain('준비된 4대)'); expect(h.text).not.toContain('허용 시간'); }
    const h = await panel(OP, { preview: PV0 }); world.reply[`${P}/wave`] = { ok: true, wave: 0, count: 4 }; await press(h, S); expect(h.text).toContain('4대를 시작했습니다.'); expect(h.text).not.toMatch(/넣지 않았습니다|undefined/);
  });
  it('법인이 많으면 앞 다섯 곳만 적는다', () => {
    const corps = Array.from({ length: 8 }, (_, i) => ({ corp: `c${i}`, name: `법인${i}`, n: 10 - i })); expect(T.outsideView({ n: 52, all: false, never: false, corps }).text).toContain('(법인0 10대 · 법인1 9대 · 법인2 8대 · 법인3 7대 · 법인4 6대 · 3곳 더(12대))');
    expect(T.outsideView({ n: 1200, all: false, never: false, corps: null }).text).toBe('1,200대는 허용 시간 밖이라 이번에 넣지 않습니다 — 대기로 남습니다.');
  });
  it('승인이 필요한 단계 — 요청하기 전 · 승인할 때 모두 같은 사실을 말하고, 전부 밖이면 승인도 잠근다(승인 = 시작)', async () => {
    const a = await panel(OP, { preview: { ...PV0, needApproval: true, outside: OUT() } }); expect(note(a)).toBe('2대는 지금 변경 허용 시간 밖입니다(바르샤바 2대) — 승인해 시작할 때도 밖이면 이번에 넣지 않습니다.'); expect(locked(a, S)).toBe(false);
    // 승인할 사람의 화면: 요청에 실린 법인으로 다시 계산한다(그 사람이 고른 법인이 아니라)
    const ap = { wave: 0, count: 4, requestedBy: 'op2', requestedAt: T0, approvedAt: null, digest: 'd', byCorp: [{ corp: '', name: '법인 미지정', n: 1 }, { corp: 'vc-b', name: '바르샤바', n: 3 }] };
    world.gets.length = 0; const b = await panel({ ...OP, approval: ap }, { preview: { ...PV0, needApproval: true, outside: OUT({ n: 4, all: true, corps: [] }) } });
    expect(world.gets.filter((g) => /wave-preview$/.test(g.path)).map((g) => JSON.parse(g.params.corps))).toEqual([['', 'vc-b']]);
    expect(note(b)).toBe('이번에 넣을 서버가 모두 변경 허용 시간 밖입니다 — 허용 시간이 되면 승인하세요.'); expect(locked(b, /^승인하고 시작$/)).toBe(true); expect(btn(b, /^승인하고 시작$/).props.title).toBe(note(b)); expect(locked(b, /^요청 취소$/)).toBe(false);
    // 그 사이 두 사람 승인 설정이 꺼졌어도(미리보기는 필요 없다고 한다) 이 요청은 승인해야 돈다
    const c = await panel({ ...OP, approval: ap }, { preview: { ...PV0, needApproval: false, outside: OUT() } }); expect(note(c)).toMatch(/^2대는 지금 변경 허용 시간 밖입니다.*승인해 시작할 때도 밖이면/); expect(locked(c, /^승인하고 시작$/)).toBe(false);
    world.reply[`${P}/approve`] = { ok: true, wave: 0, count: 2, outside: 2 }; await press(c, /^승인하고 시작$/); expect(c.text).toContain('승인했습니다 — 2대를 시작합니다. 허용 시간 밖 2대는 넣지 않았습니다.');
    // 요청에 법인이 적혀 있지 않으면(앞 판의 요청) 전 법인으로 계산한다
    await panel({ ...OP, approval: { ...ap, byCorp: undefined } }, { preview: PV0 }); expect(world.gets.filter((g) => /wave-preview$/.test(g.path)).at(-1).params).toEqual({});
  });
  it('허용 시간을 쓰는 회차는 창이 열리고 닫힐 수 있는 분에 스스로 다시 계산한다 — 주기 조회가 아무것도 바꾸지 않아도(304 — 화면이 다시 그려지지 않는다) 열리면 풀리고 닫히면 잠긴다 · 숨은 탭은 쉬다가 다시 보이면 곧바로 · 설정의 창이 바뀌어도 곧바로', async () => {
    const reads = () => world.gets.filter((g) => g.path === `${P}/wave-preview`).length; const win = (start, end) => ({ ...OP, settings: { ...OP.settings, windows: [{ enabled: true, start, end }] } }); const op = win('22:00', '06:00');
    const shut = () => { world.get[`${P}/wave-preview`] = { ...PV0, outside: OUT({ n: 4, all: true }) }; }; const open = () => { world.get[`${P}/wave-preview`] = { ...PV0, outside: null }; };
    const w = wall(Date.UTC(2026, 11, 22, 12, 59, 30));   // 서울 21:59:30
    try {
      const h = await panel(op, { preview: { ...PV0, outside: OUT({ n: 4, all: true }) } }); const n = reads(); expect(locked(h, S)).toBe(true);
      await w.pass(h, 20_000); expect(reads()).toBe(n);                                    // 같은 분이다
      open(); await w.pass(h, 10_100); expect(reads()).toBe(n);                             // 22:00 정각에는 아직 — 포탈 시계가 조금 늦으면 닫힌 채로 계산된다
      await w.pass(h, 900); expect(reads()).toBe(n + 1); expect(locked(h, S)).toBe(false); expect(note(h)).toBe('');   // 22:00
      await w.pass(h, 60_000); await w.pass(h, 60_000); expect(reads()).toBe(n + 3);       // 이 PC 의 시계가 빨라도 — 뒤 2분은 분마다 한 번 더
      for (let k = 0; k < 12; k += 1) await w.pass(h, 60_000); expect(reads()).toBe(n + 3); // 그 사이 분에는 바뀔 수 없다 — 묻지 않는다
      shut(); await w.pass(h, 60_000); expect(reads()).toBe(n + 4); expect(locked(h, S)).toBe(true);                             // 15분 눈금(시차는 15분 단위)
      w.doc.hidden = true; await w.pass(h, 60_000); await w.pass(h, 3_600_000); expect(reads()).toBe(n + 4);
      open(); w.doc.hidden = false; h.act(() => w.seen.forEach((f) => f())); await h.settle(); expect(reads()).toBe(n + 5); expect(locked(h, S)).toBe(false);
      await w.pass(h, 900_000); expect(reads()).toBe(n + 6);                                // 다시 보인 뒤에도 시계가 돈다
      await w.pass(h, 60_000); await w.pass(h, 60_000); expect(reads()).toBe(n + 7);        // 14:33(UTC) — 앞 창이면 다음 때는 14:45
      shut(); await repoll(h, win('22:07', '06:00')); expect(reads()).toBe(n + 8); expect(locked(h, S)).toBe(true);              // 설정의 창이 바뀌었다
      await repoll(h, win('22:07', '06:00')); expect(reads()).toBe(n + 8); expect(w.late.size).toBe(1);
      open(); await w.pass(h, 240_000); expect(reads()).toBe(n + 9); expect(locked(h, S)).toBe(false);                            // 시계도 새 창에 맞춘다(14:37)
      h.unmount(); expect([w.late.size, w.seen.size]).toEqual([0, 0]);
      // 허용 시간을 쓰지 않는 회차 · 시작할 수 없는 회차(점검 전 · 도는 중)는 시계를 켜지 않는다
      for (const o of [OP, { ...op, phase: 'prechecked' }, { ...op, running: true }]) { const x = await panel(o, { preview: PV0 }); expect(w.late.size).toBe(0); x.unmount(); }
    } finally { w.off(); }
  });
  it('다음에 다시 계산할 때 — 창의 시작 · 끝과 15로 나눈 나머지가 같은 분과 그 뒤 2분 · 꼴을 모르면 다음 분(잠긴 채 남지 않게)', () => {
    const at = (hm, ...wins) => { const now = Date.UTC(2026, 11, 22, +hm.slice(0, 2), +hm.slice(3, 5), 20); const ms = T.windowWait(wins.map(([start, end]) => ({ start, end })), now); expect((now + ms) % 60_000).toBe(0); return new Date(now + ms).toISOString().slice(11, 16); };
    expect(['00:00', '00:01', '00:02', '00:14', '00:15', '23:50'].map((hm) => at(hm, ['22:00', '05:30']))).toEqual(['00:01', '00:02', '00:15', '00:15', '00:16', '00:00']);
    expect(['00:05', '00:08', '00:12'].map((hm) => at(hm, ['06:20', '07:40']))).toEqual(['00:06', '00:10', '00:20']);   // 나머지 5 · 10
    expect(at('00:03', ['22:00', '05:00'], ['22:10', '05:00'])).toBe('00:10');                                       // 창이 둘이면 둘 다
    for (const bad of [undefined, null, '', '7:00', '25시', 5]) expect(at('00:07', ['22:00', bad]), String(bad)).toBe('00:08');
    expect(T.windowWait([{ start: '22:00', end: '05:00' }], Date.UTC(2026, 11, 22, 0, 0, 0))).toBe(60_000);                 // 정각에는 다음 때로 — 0 이면 쉬지 않고 묻는다
  });
});

describe('다음 단계에 넣을 서버가 없을 때', () => {
  const line = (h) => named(h.tree, 'Note').map((n) => plain(n)).find((t) => /^다음:|넣을 서버가 없습니다/.test(t));
  const op = (o = {}) => opFull({ summary: sum({ changed: 4, unreachable: 2 }), waiting: { precheck: 0, plan: 0, ready: 0 }, ...o });
  it('‘다음: … — 0대’ 라고 하지 않고 무엇이 들어가는지를 말한다 · 고른 법인만 비었으면 그렇게 말한다', async () => {
    const h = await panel(op(), { preview: { ...PV, count: 0, byCorp: {} } }); expect(line(h)).toBe('지금 넣을 서버가 없습니다 — 사전 점검을 통과했고 새 값이 있는 대기 서버만 들어갑니다.'); expect(h.text).not.toMatch(/— 0대/); expect(btn(h, /시작$/).props.title).toBe('이 단계에 넣을 서버가 없습니다');
    const CO = [{ corp: 'vc-a', corpName: '서울', summary: sum({ pending: 4 }), stage: null }, { corp: 'vc-b', corpName: '파리', summary: sum({ changed: 2 }), stage: null }];
    const two = await panel(opFull({ corps: CO, waiting: { precheck: 0, plan: 0, ready: 4 } })); world.get[`${P}/wave-preview`] = { ...PV, count: 0, byCorp: {} }; two.act(() => btn(two, /^파리/).props.onClick()); await two.settle();
    expect(line(two)).toBe('고른 법인에는 지금 넣을 서버가 없습니다 — 사전 점검을 통과했고 새 값이 있는 대기 서버만 들어갑니다.');
    // 다른 법인에 멈춘 서버가 있으면 그 줄이 같은 말을 이미 한다 — 두 번 적지 않는다
    const e = await panel(opFull({ corps: CO }), { preview: { ...PV, count: 0, elsewhere: 3 } }); expect(named(e.tree, 'Note').map((n) => plain(n)).filter((t) => /넣을 서버가 없습니다/.test(t))).toHaveLength(1);
    expect(line(await panel(opFull()))).toMatch(/^다음: 1단계\(누적 10%\) — 4대\./);
  });
  it('계산하지 못했으면 까닭과 함께 다시 계산하는 길을 말한다 — ‘목록 새로고침’ 이 이 계산도 다시 한다', async () => {
    const h = await panel(opFull(), { preview: new Error('설정을 읽지 못했습니다') }); const box = () => all(h.tree, (e) => e.props.className === 'error-box').map((e) => plain(e))[0];
    expect(box()).toContain('설정을 읽지 못했습니다'); expect(box()).toContain('‘목록 새로고침’ 을 누르면 다시 계산합니다.'); expect(btns(h, /시작$/)).toHaveLength(0);
    world.get[`${P}/wave-preview`] = PV; h.act(() => btn(h, /^목록 새로고침$/).props.onClick()); await h.settle(); expect(box()).toBe(undefined); expect(btns(h, /시작$/)).toHaveLength(1);
  });
});

/* ══ 2차 — 다른 회차가 잡은 서버(서버가 준 `op.verify.moving` · 되돌리기의 `held` · 시작의 `no-exec`) ══ */

describe('다른 회차가 바꾸는 중인 서버', () => {
  const V = /^결과 모르는 서버 검증$/; const AFTER = '다른 회차가 바꾸는 중이라 그 회차의 결과가 나온 뒤'; const s = sum({ sent: 3, pending: 5, changed: 2 });
  const titleOf = async (verify) => { const h = await panel(opFull({ summary: s, verify })); return [locked(h, V), btn(h, V).props.title]; };
  const note6 = async (verify) => named((await panel(opFull({ summary: s, verify }))).tree, 'Note').map((n) => plain(n)).find((t) => /^검증은 서버에/.test(t)).replace(/^검증은 .*?봅니다\./, '');

  it('검증 단추 — 지금 확인할 서버가 0대면 잠그고, 시도 창과 다른 회차를 따로 말한다 · 확인할 서버가 있으면 열고 나머지를 아래 줄에서 말한다', async () => {
    expect(await titleOf({ ready: 0, waiting: 0, moving: 3 })).toEqual([true, '다른 회차가 바꾸는 중 3대 — 그 회차의 결과가 나온 뒤 다시 확인할 수 있습니다']);
    expect(await titleOf({ ready: 0, waiting: 1, moving: 2 })).toEqual([true, '시도 창이 지나야 하는 서버 1대 · 다른 회차가 바꾸는 중 2대 — 그 뒤에 다시 확인할 수 있습니다']);
    expect(await titleOf({ ready: 0, waiting: 3, moving: 0 })).toEqual([true, '시도 창이 지난 뒤 다시 확인할 수 있습니다']); expect(await titleOf({ ready: 0, waiting: 0, moving: 0 })).toEqual([true, '결과를 모르는 서버가 없습니다']);
    expect((await titleOf({ ready: 1, waiting: 0, moving: 2 }))[0]).toBe(false);
    expect(await note6({ ready: 1, waiting: 0, moving: 2 })).toBe(` 결과 모름 · 확인 필요 서버 가운데 2대는 ${AFTER} 다시 확인할 수 있습니다.`);
    expect(await note6({ ready: 0, waiting: 1, moving: 2 })).toBe(` 결과 모름 · 확인 필요 서버 가운데 1대는 시도 창이 지난 뒤 다시 확인할 수 있습니다. 2대는 ${AFTER} 다시 확인할 수 있습니다.`);
    expect(await note6({ ready: 3, waiting: 0, moving: 0 })).toBe(''); for (const odd of [undefined, null, -1, '2', 1.5]) expect(await note6({ ready: 3, waiting: 0, moving: odd }), String(odd)).toBe('');
  });
  it('안내 줄 — 잠긴 단추를 누르라고 하지 않는다: 결과 모름 · 확인 필요 모두', () => {
    const go = ' ⑥ 의 ‘결과 모르는 서버 검증’ 으로 다시 확인할 수 있습니다.'; const skip = ' 기다리지 않으려면 ⑤ 에서 살펴봤다고 표시하고 넘어갈 수 있습니다.';
    expect(hint({ summary: s, verify: { ready: 0, waiting: 0, moving: 3 } })).toBe(`결과를 모르는 서버가 3대 있습니다 — ${AFTER}${go}${skip}`);
    expect(hint({ summary: s, verify: { ready: 0, waiting: 1, moving: 2 } })).toBe(`결과를 모르는 서버가 3대 있습니다 — 1대는 시도 창이 지나면, 2대는 ${AFTER}${go}${skip}`);
    expect(hint({ summary: s, verify: { ready: 1, waiting: 0, moving: 2 } })).toMatch(/을 먼저 누르세요/);
    const c = { summary: sum({ changed: 4, check: 3 }), waiting: { precheck: 0, plan: 0, ready: 0 } }; const own = '서버에서 직접 확인해 예전 비밀번호로 로그인되면 표의 ‘미변경으로…’ 로 정리하세요.'; const direct = ` 그래도 남으면 ${own}`;   // 바뀌는 도중에는 예전 값이 아직 통할 수 있다 — 그것을 보고 정리하라고 하지 않는다
    expect(hint({ ...c, verify: { ready: 0, waiting: 0, moving: 3 } })).toBe(`확인 필요 서버가 3대 있습니다 — ${AFTER}${go}${direct}`);
    expect(hint({ ...c, verify: { ready: 0, waiting: 0, moving: 2 } })).toBe(`확인 필요 서버가 3대 있습니다 — 그 가운데 2대는 ${AFTER}${go}${direct}`);
    expect(hint({ ...c, verify: { ready: 0, waiting: 1, moving: 1 } })).toBe(`확인 필요 서버가 3대 있습니다 — 1대는 시도 창이 지나면, 1대는 ${AFTER}${go}${direct}`);
    expect(hint({ ...c, verify: { ready: 1, waiting: 0, moving: 2 } })).toBe(`확인 필요 서버가 3대 있습니다 — 그 가운데 1대는${go}${direct}`);
    expect(hint({ ...c, verify: { ready: 0, waiting: 3, moving: 0 } })).toBe(`확인 필요 서버가 3대 있습니다 — 시도 창이 지나면${go} ${own}`); expect(hint({ ...c, verify: { ready: 0, waiting: 0, moving: 0 } })).toBe(`확인 필요 서버가 3대 있습니다 — ${own}`);
  });
  it('닫은 회차 — 단추는 보이되 잠기고, 그 회차의 결과를 먼저 보라고 한다(바꾸는 중인 서버를 직접 확인해 정리하라고 하지 않는다)', async () => {
    const shut = (verify) => panel(opFull({ status: 'done', summary: sum({ changed: 4, sent: 2 }), verify })); const line = (h) => plain(all(h.tree, (e) => e.props['data-pw-closed-left'] === '')[0]);
    const h = await shut({ ready: 0, waiting: 0, moving: 2 }); expect(locked(h, V)).toBe(true); expect(btn(h, V).props.title).toMatch(/^다른 회차가 바꾸는 중 2대/);
    expect(line(h)).toBe(`결과 모름 · 확인 필요 서버 2대가 남아 있습니다 — ${AFTER} ‘결과 모르는 서버 검증’ 으로 다시 볼 수 있습니다. 그래도 남으면 서버에서 직접 확인한 뒤 표의 ‘미변경으로…’ 로 정리하세요.`);
    expect(line(await shut({ ready: 0, waiting: 2, moving: 0 }))).toBe('결과 모름 · 확인 필요 서버 2대가 남아 있습니다 — 시도 창이 지나면 ‘결과 모르는 서버 검증’ 으로 다시 볼 수 있습니다. 그 전이라도 서버에서 직접 확인한 뒤 표의 ‘미변경으로…’ 로 정리하세요.');
    expect(line(await shut({ ready: 1, waiting: 0, moving: 1 }))).toBe(`결과 모름 · 확인 필요 서버 2대가 남아 있습니다 — ‘결과 모르는 서버 검증’ 으로 새 값이 들어갔는지 다시 보세요. 1대는 ${AFTER} 다시 확인할 수 있습니다. 그래도 남으면 서버에서 직접 확인한 뒤 표의 ‘미변경으로…’ 로 정리하세요.`);
    expect(line(await shut({ ready: 2, waiting: 0, moving: 0 }))).toBe('결과 모름 · 확인 필요 서버 2대가 남아 있습니다 — ‘결과 모르는 서버 검증’ 으로 새 값이 들어갔는지 다시 보거나, 서버에서 직접 확인한 뒤 표의 ‘미변경으로…’ 로 정리하세요.');
  });
  it('누른 뒤 — 이번에 넣지 않은 까닭을 따로 말하고, 서버가 거절하면 그 말을 그대로 보인다', async () => {
    const h = await panel(opFull({ summary: s, verify: { ready: 1, waiting: 0, moving: 2 } }));
    world.reply[`${P}/verify`] = { ok: true, started: 1, waiting: 1, moving: 1 }; await press(h, V); expect(h.text).toContain(`1대를 검증합니다(다시 보내지 않음). 나머지 1대는 시도 창이 지난 뒤 다시 확인할 수 있습니다. 1대는 ${AFTER} 다시 확인할 수 있습니다.`);
    typeOtp(h, '123456'); const said = '다른 회차가 바꾸는 중 3대 — 서버가 준 말'; world.reply[`${P}/verify`] = Object.assign(new Error(said), { status: 400, body: { ok: false, moving: 3, reason: said } }); await press(h, V); expect(h.text).toContain(said);
  });
  it('다시 대기로 — 되돌린 수 · 다른 회차가 잡고 있어 못 되돌린 수를 함께 말하고, 같은 서버를 두 번 세지 않는다', async () => {
    const ROWS = ['a', 'b', 'c'].map((k) => row(k, { state: 'failed', rawState: 'failed' })); const HELD = (n) => ` 고른 서버 가운데 ${n}대는 다른 열린 회차가 잡고 있어 되돌리지 못했습니다(서버별 사유에 적어 두었습니다).`; const OVER = / 고른 서버 가운데 1대는 지금 상태로는/;
    const go = async (reply) => { const h = await panel(opFull({ summary: sum({ failed: 3, changed: 1 }) }), { rows: ROWS }); for (const k of ['a', 'b', 'c']) h.act(() => boxesIn(h).find((x) => x.props['aria-label'] === `srv-${k} 선택`).props.onChange()); world.reply[`${P}/retry`] = reply; await press(h, /다시 대기로$/); return h.text; };
    // skipped 에 held 가 들어 있든(고른 수 − 되돌린 수) 따로든 같은 말이다
    for (const skipped of [2, 0, undefined]) { const t = await go({ ok: true, reset: 1, skipped, held: 2 }); expect(t).toContain(`1대를 다시 대기로 돌렸습니다.${HELD(2)}`); expect(t).not.toMatch(/지금 상태로는/); }
    for (const skipped of [2, 1]) { const t = await go({ ok: true, reset: 1, skipped, held: 1 }); expect(t).toContain(HELD(1)); expect(t).toMatch(OVER); }
    expect(await go({ ok: true, reset: 3, skipped: 0, held: 0 })).not.toMatch(/되돌리지 못했습니다|지금 상태로는/);
    // 점검부터 다시 할 서버가 있으면 할 일을 말한다(3차 ZE — ‘다시 대기로 돌렸습니다’ 만으로는 ③ 을 눌렀다가 새 값을 만들 서버가 없다는 거절을 받았다)
    const CHECK = '② 사전 점검부터 다시 합니다.'; expect(await go({ ok: true, reset: 3, recheck: 3 })).toContain(`3대를 다시 대기로 돌렸습니다. ${CHECK}`); expect(await go({ ok: true, reset: 3, recheck: 2, renew: 1 })).toContain(`3대를 다시 대기로 돌렸습니다. 그 가운데 2대는 ${CHECK} 서버의 비밀번호 정책이 거절한 새 값 1개는 거뒀습니다`); for (const recheck of [0, undefined, null]) expect(await go({ ok: true, reset: 3, recheck })).not.toContain('② 사전 점검부터');
    const said = '고른 서버를 모두 다른 열린 회차가 잡고 있습니다(서버의 말)'; expect(await go(Object.assign(new Error(said), { status: 409, body: { ok: false, code: 'in-other-op', reason: said } }))).toContain(said);
  });
  it('시작 — 실행할 곳을 한 대도 정하지 못하면(no-exec) 서버의 말을 그대로 보이고, 살펴봤는지 되묻는 칸을 열지 않는다', async () => {
    const h = await panel(opFull({ wave: 1, summary: sum({ pending: 4, changed: 4 }), waiting: { precheck: 0, plan: 0, ready: 4 } })); const said = '실행할 곳을 정하지 못했습니다(서버의 말)';
    world.reply[`${P}/wave`] = Object.assign(new Error(said), { status: 409, body: { ok: false, code: 'no-exec', reason: said } }); await press(h, /시작$/);
    expect(h.text).toContain(said); expect(all(h.tree, (e) => e.props['data-pw-ack'] === '')).toHaveLength(0);
  });
});

/* ══ 2차 E-21 — 위 목록이 아래 상자를 따라온다 ══ */

describe('E-21 동작 뒤 다시 읽기', () => {
  const OP = opFull({ summary: sum({ pending: 4, changed: 2 }), waiting: { precheck: 1, plan: 0, ready: 3 } });
  const B = /^점검 안 한 서버 점검$/; const qs = () => world.asked.filter((a) => a.path === P).map((a) => a.q);
  const go = async (op = OP) => { let n = 0; const h = await panel(op, { reread: () => { n += 1; } }); return { h, n: () => n }; };
  it('동작이 성공하면 이 회차와 위 목록을 곧바로 한 번 더 읽는다 — 거절되면 목록은 읽지 않는다', async () => {
    const { h, n } = await go(); expect(new Set(qs())).toEqual(new Set(['{}'])); expect(n()).toBe(0);
    await press(h, B); expect(n()).toBe(1); const q = qs().at(-1); expect(q).not.toBe('{}');
    world.reply[`${P}/precheck`] = { ok: false, reason: 'OTP 코드가 맞지 않습니다' }; typeOtp(h, '123456'); await press(h, B); expect(n()).toBe(1); expect(qs().at(-1)).not.toBe(q);   // 회차는 거절 뒤에도 다시 읽는다(그 사이 달라졌다는 거절일 수 있다)
    // 승인 요청 취소 · 멈춤처럼 OTP 없는 동작도 같다
    const a = await go(opFull({ approval: { wave: 0, count: 1, requestedBy: 'op1', requestedAt: T0, approvedAt: null } })); await press(a.h, /^요청 취소$/); expect(a.n()).toBe(1);
    const s = await go(opFull({ running: true })); await press(s.h, /^멈춤/); expect(s.n()).toBe(1);
  });
  it('회차를 다시 읽는 동안 상자가 비지 않는다 — 열어 둔 확인 창 · 고른 법인 · 적던 글자가 남는다', async () => {
    const { h } = await go(opFull({ ...OP, corps: [{ corp: 'vc-a', corpName: '서울', summary: sum({ pending: 4 }), stage: null }, { corp: 'vc-b', corpName: '파리', summary: sum({ pending: 2 }), stage: null }] }));
    h.act(() => btn(h, /^파리/).props.onClick()); await h.settle(); world.gap = true; await press(h, B);
    expect(h.text).toContain('작전 op-a'); expect(h.text).not.toContain('회차를 읽는 중'); expect(btn(h, /^파리/).props.className).toContain('active');
    world.gap = false; await repoll(h, opFull({ ...OP, running: true })); expect(btns(h, /^멈춤/)).toHaveLength(1);
  });
  it('위 목록과 아래 상자가 다른 상태를 말하면 목록을 한 번 읽는다(실행이 끝남 · 다른 사람이 닫음 · 승인 요청 · 늦게 온 옛 목록) — 같은 말을 하는 동안 · 답을 기다리는 동안에는 읽지 않는다', async () => {
    const run = opFull({ running: true, summary: sum({ pending: 4 }) }); const { h, n } = await go(run); expect(n()).toBe(0);
    const list = async (o) => { h.props({ status: statusOf([listRow(o)]) }); await h.settle(); };
    await repoll(h, opFull({ running: true, summary: sum({ pending: 2, changed: 2 }), updatedAt: 3 })); expect(n()).toBe(0);   // 숫자만 움직인다
    const idle = opFull({ summary: sum({ changed: 4 }), updatedAt: 4 }); await repoll(h, idle); expect(n()).toBe(1);   // 상자는 쉬는 중 · 목록은 아직 도는 중
    await repoll(h, opFull({ ...idle, updatedAt: 5 })); expect(n()).toBe(1); await list(idle); expect(n()).toBe(1);
    const wait = opFull({ ...idle, approval: { wave: 1, count: 1, requestedBy: 'op2', requestedAt: T0, approvedAt: null } }); await repoll(h, wait); expect(n()).toBe(2); await list(wait); expect(n()).toBe(2);
    const done = opFull({ status: 'done', summary: sum({ changed: 4 }) }); await repoll(h, done); expect(n()).toBe(3); await list(done); expect(n()).toBe(3);
    await list(run); expect(n()).toBe(4); await list(done); expect(n()).toBe(4);   // 끝나기 직전에 떠난 목록이 늦게 닿았다
    // 1초 안에 끝난 실행 — 상자는 ‘도는 중’ 을 한 번도 못 보고 목록만 도는 중으로 읽혔다
    const q = await go(idle); h.props({}); q.h.props({ status: statusOf([listRow(run)]) }); await q.h.settle(); expect(q.n()).toBe(1);
    // 목록에 아직 없는 회차(방금 만든 것)는 견줄 것이 없다
    const f = await go(idle); f.h.props({ status: statusOf([]) }); await f.h.settle(); expect(f.n()).toBe(0);
  });
  it('부모가 주지 않으면(옛 틀) 그대로 돈다', async () => { const h = await panel(OP); await press(h, B); expect(world.posts).toHaveLength(1); });
});

/* ══ F-15 — 다시 대기로 ══ */

describe('F-15 다시 대기로', () => {
  const OP = opFull({ summary: sum({ pending: 1, changed: 2, failed: 2, mismatch: 2 }) });
  const ROWS = [row('a', { state: 'failed', rawState: 'failed' }), row('b', { state: 'failed', rawState: 'failed' }), row('m', { state: 'mismatch', rawState: 'pending' }), row('n', { prechecked: false }), row('c', { state: 'changed', rawState: 'changed' })];
  const pick = (h, name) => h.act(() => boxesIn(h).find((x) => x.props['aria-label'] === `srv-${name} 선택`).props.onChange());
  it('건너뛴 서버가 있으면 몇 대인지 말한다', async () => {
    const h = await panel(OP, { rows: ROWS }); pick(h, 'a'); pick(h, 'b');
    world.reply[`${P}/retry`] = { ok: true, reset: 1, skipped: 1 }; await press(h, /다시 대기로$/);
    expect(world.posts.at(-1).body).toEqual({ otp: '123456', keys: ['a', 'b'] }); expect(h.text).toMatch(/1대를 다시 대기로 돌렸습니다.*1대는.*돌리지 않았습니다/);
    // 수를 주지 않는 서버에서도 보낸 수와 견준다 · 전부 돌렸으면 덧붙이지 않는다
    const h2 = await panel(OP, { rows: ROWS }); pick(h2, 'a'); pick(h2, 'b'); world.reply[`${P}/retry`] = { ok: true, reset: 1 }; await press(h2, /다시 대기로$/); expect(h2.text).toMatch(/1대는.*돌리지 않았습니다/);
    const h3 = await panel(OP, { rows: ROWS }); pick(h3, 'a'); pick(h3, 'b'); world.reply[`${P}/retry`] = { ok: true, reset: 2, skipped: 0 }; await press(h3, /다시 대기로$/); expect(h3.text).toContain('2대를 다시 대기로 돌렸습니다.'); expect(h3.text).not.toContain('돌리지 않았습니다');
    expect(btns(h3, /^고른 0대 다시 대기로$/)).toHaveLength(1);   // 성공하면 고른 것을 비운다
    // 서버가 수를 주면 그 수로 말한다(보낸 수와의 차이로 지어내지 않는다)
    const h4 = await panel(OP, { rows: ROWS }); pick(h4, 'a'); pick(h4, 'b'); world.reply[`${P}/retry`] = { ok: true, reset: 1, skipped: 0 }; await press(h4, /다시 대기로$/); expect(h4.text).not.toContain('돌리지 않았습니다');
  });
  it('실패하면(OTP 틀림 · 연결 끊김) 고른 것을 그대로 둔다', async () => {
    for (const e of [Object.assign(new Error('OTP 코드가 맞지 않습니다'), { status: 401, body: { ok: false } }), new TypeError('Failed to fetch')]) {
      const h = await panel(OP, { rows: ROWS }); pick(h, 'a'); pick(h, 'b'); world.reply[`${P}/retry`] = e; await press(h, /^고른 2대 다시 대기로$/);
      typeOtp(h, '123456'); expect(locked(h, /^고른 2대 다시 대기로$/)).toBe(false);
    }
  });
  it('단추의 대수는 그 동작이 받는 서버만 센다 — 점검에서 걸린 서버는 ‘고른 N대만’, 변경에서 걸린 서버는 ‘다시 대기로’', async () => {
    const h = await panel(OP, { rows: ROWS }); for (const k of ['a', 'b', 'm', 'n']) pick(h, k);
    expect(btns(h, /^고른 2대 다시 대기로$/)).toHaveLength(1); expect(btns(h, /^고른 2대만$/)).toHaveLength(1);
    // 되돌릴 수 있는 것은 서버와 같은 셋 — 변경 단계에서 닿지 못함 · 변경 거절 · 후보 불일치로 끝난 서버
    const three = ['unreachable', 'failed', 'mismatch'].map((k) => row(k, { state: k, rawState: k, wave: 0 })); const g = await panel(OP, { rows: [...three, row('v', { state: 'check', rawState: 'check', wave: 0 })] }); for (const b of boxesIn(g).filter((x) => /선택$/.test(x.props['aria-label'] || ''))) g.act(() => b.props.onChange());
    expect(btns(g, /^고른 3대 다시 대기로$/)).toHaveLength(1);
    await press(h, /^고른 2대만$/); expect(world.posts.at(-1)).toEqual({ path: `${P}/precheck`, body: { otp: '123456', keys: ['m', 'n'] } });
    // 그 사이 상태가 바뀌어 표에서 고를 수 없게 된 서버는 세지 않는다(보이지 않는 선택이 남지 않는다)
    world.get[`${P}/targets`] = { ok: true, rows: ROWS.map((r) => (r.key === 'a' ? { ...r, state: 'changed', rawState: 'changed' } : r)) }; h.act(() => btn(h, /^목록 새로고침$/).props.onClick()); await h.settle();
    expect(btns(h, /^고른 1대 다시 대기로$/)).toHaveLength(1);
    // 점검하지 않은 서버를 고른 뒤 다른 사람의 점검이 통과했으면 다시 점검할 서버가 아니다
    expect(btns(h, /^고른 2대만$/)).toHaveLength(1);
    world.get[`${P}/targets`] = { ok: true, rows: ROWS.map((r) => (['m', 'n'].includes(r.key) ? { ...r, state: 'pending', rawState: 'pending', preState: 'pending', prechecked: true } : r)) }; h.act(() => btn(h, /^목록 새로고침$/).props.onClick()); await h.settle();
    expect(btns(h, /^고른 \d+대만$/)).toHaveLength(0);
  });
});

/* ══ F-4 — 닫은 회차에 남은 서버 ══ */

describe('F-4 닫은 회차에 남은 서버', () => {
  const left = opFull({ status: 'done', summary: sum({ changed: 4, sent: 1, check: 1 }), verify: { ready: 1, waiting: 1 } });
  const ROWS = [row('s', { state: 'sent', rawState: 'sent' }), row('k', { state: 'check', rawState: 'check' }), row('c', { state: 'changed', rawState: 'changed' })];
  it('결과를 모르는 서버가 남았으면 ‘결과 모르는 서버 검증’ 과 줄의 ‘미변경으로…’ 를 쓸 수 있다', async () => {
    const h = await panel(left, { rows: ROWS }); expect(locked(h, /^결과 모르는 서버 검증$/)).toBe(false); expect(btns(h, /^미변경으로…$/)).toHaveLength(2);
    world.reply[`${P}/verify`] = { ok: true, started: 1, waiting: 1 }; await press(h, /^결과 모르는 서버 검증$/); expect(world.posts.at(-1)).toEqual({ path: `${P}/verify`, body: { otp: '123456' } }); expect(h.text).toContain('1대를 검증합니다(다시 보내지 않음). 나머지 1대는 시도 창이 지난 뒤 다시 확인할 수 있습니다.');
    h.act(() => btns(h, /^미변경으로…$/)[0].props.onClick()); const w = named(h.tree, 'ResolveConfirm')[0]; expect(w.props.row.key).toBe('s'); typeOtp(h, '654321');
    await named(h.tree, 'ResolveConfirm')[0].props.onConfirm(); await h.settle(); expect(world.posts.at(-1)).toEqual({ path: `${P}/resolve`, body: { otp: '654321', key: 's', confirmed: true } });
    expect(h.text).toMatch(/2대.*남아 있습니다/);
  });
  it('남은 서버가 없으면 그 단추가 없다 · 취소한 회차에도 없다 · 도는 중이면 잠긴다', async () => {
    const none = await panel(opFull({ status: 'done', summary: sum({ changed: 6 }) }), { rows: [ROWS[2]] }); expect(btns(none, /^결과 모르는 서버 검증$/)).toEqual([]); expect(btns(none, /^미변경으로…$/)).toEqual([]); expect(none.text).not.toContain('남아 있습니다');
    expect(btns(await panel(opFull({ status: 'cancelled', summary: sum({ pending: 6 }) }), { otp: '' }), /검증/)).toEqual([]); expect(btns(await panel(opFull({ status: 'cancelled', summary: sum({ pending: 5, sent: 1 }) }), { rows: ROWS, otp: '' }), /^미변경으로…$/)).toEqual([]);
    const run = await panel({ ...left, running: true }, { rows: ROWS }); expect(locked(run, /^결과 모르는 서버 검증$/)).toBe(true); expect(btns(run, /^미변경으로…$/)).toEqual([]);
    // 확인 필요만 남았으면 — 시도 창이 지났으면 검증도 열리고, 창 안이면 단추는 보이되 잠기고 까닭을 말한다
    const V = /^결과 모르는 서버 검증$/; const chk = { status: 'done', summary: sum({ changed: 5, check: 1 }) };
    expect(locked(await panel(opFull({ ...chk, verify: { ready: 1, waiting: 0 } }), { rows: ROWS }), V)).toBe(false);
    const w = await panel(opFull({ ...chk, verify: { ready: 0, waiting: 1 } }), { rows: ROWS }); expect(locked(w, V)).toBe(true); expect(btn(w, V).props.title).toMatch(/시도 창이 지난 뒤/);
    const rev = await panel(opFull({ status: 'done', summary: sum({ changed: 5, reverted: 1 }) }), { rows: [row('r', { state: 'reverted', rawState: 'reverted' })] }); expect(btns(rev, /^결과 모르는 서버 검증$/)).toEqual([]); expect(btns(rev, /^미변경으로…$/)).toHaveLength(1); expect(rev.text).toMatch(/1대.*남아 있습니다/);
  });
  it('고른 서버를 쓰는 단추가 없으므로 표에 고르는 칸도 없다(닫음 · 취소) — 열린 회차에는 그대로 있다', async () => {
    const rows = [row('u', { state: 'unreachable', rawState: 'unreachable', wave: 0 }), row('n', { prechecked: false })]; const by = sum({ changed: 4, unreachable: 1, pending: 1 });
    for (const [o, n] of [[{}, 2], [{ status: 'done' }, 0], [{ status: 'cancelled', wave: -1, phase: 'planned' }, 0]]) expect(boxesIn(await panel(opFull({ ...o, summary: by }), { rows, otp: '' })).filter((x) => /선택$/.test(x.props['aria-label'] || '')), o.status || '열림').toHaveLength(n);
  });
  it('닫은 뒤 검증 · 정리를 시작하면 지난 닫기 문구(‘N대는 그대로 남습니다’)를 거둔다 — 다른 동작이 없으면 그대로 둔다', async () => {
    const note = { ok: true, text: '회차를 닫았습니다 — 결과 모름 · 확인 필요 2대는 원장에 그대로 남습니다.' }; const seen = [];
    const h = await panel(left, { rows: ROWS, closeNote: note, onNote: (id, n) => seen.push([id, n]) }); expect(h.text).toContain(note.text); expect(seen).toEqual([]);
    // 다시 판정은 아직 결과가 없다 — 실패하면(OTP 틀림) 지난 결과가 그대로 남아 있어야 한다
    h.act(() => btn(h, /^공통 계정 다시 판정…$/).props.onClick()); world.reply['/admin/pwrotate/campaigns/rejudge'] = { ok: false, reason: 'OTP 코드가 맞지 않습니다' }; h.act(() => named(h.tree, 'RejudgeConfirm')[0].props.onConfirm()); await h.settle(); expect(world.posts.at(-1).path).toMatch(/rejudge$/); expect(seen).toEqual([]);
    h.act(() => named(h.tree, 'RejudgeConfirm')[0].props.onClose()); expect(h.text).not.toContain('OTP 코드가 맞지 않습니다');   // 창을 닫으면 그 창에서 난 결과도 거둔다
    typeOtp(h, '123456'); world.reply[`${P}/verify`] = { ok: true, started: 1 }; await press(h, /^결과 모르는 서버 검증$/); expect(seen).toEqual([['op-a', null]]);
  });
  it('확인 창을 연 채 다른 줄 · 다른 단추의 창을 열면 새 창이다 — 앞 서버에 체크한 ‘서버에서 직접 확인했습니다’ 가 뒤 서버의 창에 남지 않는다(공용 창은 초점을 가두지 않아 키보드로 뒤의 단추에 닿는다)', async () => {
    const h = await panel(opFull({ wave: -1, phase: 'planned', summary: sum({ pending: 4, sent: 2 }) }), { rows: ['a', 'b'].map((k) => row(k, { state: 'sent', rawState: 'sent' })) });
    const open = (re, i, type) => { h.act(() => btns(h, re)[i].props.onClick()); const e = named(h.tree, type); expect(e).toHaveLength(1); expect(e[0].key, type).toBeTruthy(); return e[0]; };
    const [a, b] = [0, 1].map((i) => open(/^미변경으로…$/, i, 'ResolveConfirm')); expect([a, b].map((e) => e.props.row.name)).toEqual(['srv-a', 'srv-b']); expect(a.key).not.toBe(b.key);
    expect(open(/^회차 닫기…$/, 0, 'CloseConfirm').key).not.toBe(open(/^회차 취소…$/, 0, 'CloseConfirm').key);   // 수는 창을 열 때 읽는다
  });
  it('닫기 확인 창이 가리키는 원장 칸의 이름은 원장 탭 열람 창의 칸 이름 그대로다', async () => {
    const name = /dropped: '([^']+)'/.exec(fs.readFileSync(new URL('./PwLedger.jsx', import.meta.url), 'utf8'))[1]; world.get[`${P}/close-preview`] = { ok: true, changed: 4, dropValues: 2, unknownLeft: 0, checkLeft: 0, candidates: 1 };
    const h = await panel(opFull({ summary: sum({ changed: 4, pending: 2 }) })); h.act(() => btn(h, /^회차 닫기…$/).props.onClick()); const el = named(h.tree, 'CloseConfirm')[0]; const c = mount(el.type, el.props); await c.settle();
    expect(named(c.tree, 'KvList')[0].props.rows.find((r) => r.k === 'drop').hint).toBe(`아직 바꾸지 않은 서버의 새 값 — 원장 이력의 ‘${name}’ 으로만 남습니다`); c.unmount();
  });
  it('닫기 결과 문구가 그 길을 말한다', async () => {
    const seen = []; const h = await panel(opFull({ summary: sum({ changed: 4, sent: 1, check: 1 }), verify: { ready: 1, waiting: 1 } }), { rows: ROWS, onNote: (id, n) => seen.push(n) });
    h.act(() => btn(h, /^회차 닫기…$/).props.onClick()); world.reply[`${P}/close`] = { ok: true, attentionLeft: 2 }; await named(h.tree, 'CloseConfirm')[0].props.onConfirm(); await h.settle();
    expect(seen.at(-1).text).toMatch(/결과 모름 · 확인 필요 2대.*아래.*‘결과 모르는 서버 검증’.*‘미변경으로…’/);
    world.reply[`${P}/close`] = { ok: true, attentionLeft: 0 }; h.act(() => btn(h, /^회차 닫기…$/).props.onClick()); await named(h.tree, 'CloseConfirm')[0].props.onConfirm(); await h.settle(); expect(seen.at(-1).text).toBe('회차를 닫았습니다.');
    // 창을 열어 둔 사이 다른 사람이 먼저 닫았거나 취소했다 — 내가 닫았다고(취소했다고) 하지 않는다
    for (const [cancel, status, want] of [[false, 'cancelled', /^이미 취소한 회차입니다/], [true, 'done', /^이미 닫은 회차입니다/], [false, 'done', /^이미 닫은 회차입니다/]]) {
      const x = await panel(opFull({ wave: -1, phase: 'planned', summary: sum({ pending: 6 }) }), { onNote: (id, n) => seen.push(n) }); x.act(() => btn(x, cancel ? /^회차 취소…$/ : /^회차 닫기…$/).props.onClick());
      world.reply[`${P}/close`] = { ok: true, already: true, status }; await named(x.tree, 'CloseConfirm')[0].props.onConfirm(); await x.settle(); expect(seen.at(-1).text).toMatch(want); expect(seen.at(-1).text).toContain('바뀐 것은 없습니다'); expect(seen.at(-1).text).not.toMatch(/닫았습니다|취소했습니다/);
    }
    // 검증으로 다시 볼 수 없는 서버(되돌림)만 남으면 없는 단추를 말하지 않는다
    const r = await panel(opFull({ summary: sum({ changed: 5, reverted: 1 }) }), { rows: [row('r', { state: 'reverted', rawState: 'reverted' })], onNote: (id, n) => seen.push(n) }); r.act(() => btn(r, /^회차 닫기…$/).props.onClick());
    world.reply[`${P}/close`] = { ok: true, attentionLeft: 1 }; await named(r.tree, 'CloseConfirm')[0].props.onConfirm(); await r.settle(); expect(seen.at(-1).text).toMatch(/1대는 원장에 그대로 남습니다.*‘미변경으로…’/); expect(seen.at(-1).text).not.toContain('결과 모르는 서버 검증');
  });
  it('4E-1 닫은 뒤 — ‘재검증’ 이 다시 저장할 서버와 사람이 값을 직접 넣을 서버를 가려 말한다(직접 넣을 서버를 두고도 ‘재검증을 누르면 다시 저장합니다’ 라고 해서, 눌러도 저장되지 않았다)', async () => {
    const AGAIN = (n) => `바꾼 비밀번호가 포탈에 저장돼 있지 않은 서버가 ${n}대 있습니다 — 까닭을 고친 뒤 재검증을 누르면 다시 저장합니다`; const HAND = (n) => `저장된 비밀번호를 직접 확인할 서버가 ${n}대 있습니다 — 재검증이 덮어쓰지 않으니, 맞는 값을 직접 넣으세요`; const count = (t, w) => t.split(w).length - 1;
    const seen = []; const h = await panel(opFull({ summary: sum({ changed: 6 }) }), { onNote: (id, n) => seen.push(n) });
    for (const [r, again, hand] of [[{ unsavedLeft: 3, handLeft: 2 }, 3, 2], [{ unsavedLeft: 1 }, 1, 0], [{ handLeft: 4 }, 0, 4], [{}, 0, 0], [{ unsavedLeft: 0, handLeft: 0 }, 0, 0]]) {
      world.reply[`${P}/close`] = { ok: true, attentionLeft: 0, ...r }; h.act(() => btn(h, /^회차 닫기…$/).props.onClick()); await named(h.tree, 'CloseConfirm')[0].props.onConfirm(); await h.settle(); const { ok, text } = seen.at(-1); const name = JSON.stringify(r);
      expect(ok, name).toBe(true); expect(text.startsWith('회차를 닫았습니다'), name).toBe(true); expect([count(text, '포탈에 저장돼 있지 않은 서버'), count(text, '직접 확인할 서버')], name).toEqual([again ? 1 : 0, hand ? 1 : 0]); if (again) expect(text, name).toContain(AGAIN(again)); if (hand) expect(text, name).toContain(HAND(hand)); expect(text.includes('재검증'), name).toBe(!!(again || hand)); expect(text, name).not.toMatch(/undefined|NaN|null|`/);
    }
    // 결과 모름이 함께 남아 있어도 셋을 모두 말하고, 취소한 회차 · 이미 닫힌 회차에는 붙이지 않는다
    const all3 = T.closedText({ ok: true, attentionLeft: 2, unsavedLeft: 3, handLeft: 1 }, { canVerify: true }); for (const x of ['결과 모름 · 확인 필요 2대', AGAIN(3), HAND(1)]) expect(all3).toContain(x);
    for (const t of [T.closedText({ ok: true, unsavedLeft: 3, handLeft: 1 }, { cancel: true }), T.closedText({ ok: true, already: true, status: 'done', unsavedLeft: 3, handLeft: 1 })]) expect(t).not.toMatch(/저장돼 있지 않은|직접 확인할/);
    expect(T.closedText({ ok: true, attentionLeft: 0, unsavedLeft: 1, sharedSync: { note: '공통 계정 1개를 갱신했습니다' } })).toMatch(/다시 저장합니다.*공통 계정 1개를 갱신했습니다/);
  });
  it('F4 닫은 뒤의 결과 줄은 지금의 수로 말한다 — 다른 관리자가 그 사이 재검증 · 정리했으면 옛 대수를 두지 않고, 할 일이 남은 닫기는 초록이 아니다(재현: 모두 저장된 뒤에도 초록으로 ‘3대 있습니다’)', async () => {
    const line = (h) => { const e = all(h.tree, (x) => x.props['data-pw-close-note'] !== undefined)[0]; return e ? [e.props['data-pw-close-note'], e.props.style.color, plain(e)] : null; }; const un = (toSave, hand = 0) => ({ left: toSave + hand, toSave, hand, text: '' });
    const at = async (r, o = {}, cancel = false) => line(await panel(opFull({ status: cancel ? 'cancelled' : 'done', summary: sum({ changed: 6 }), ...o }), { closeNote: { ok: true, text: '그때의 글', closed: { r: { ok: true, ...r }, cancel, canVerify: false } } })); const SAVE = '바꾼 비밀번호가 포탈에 저장돼 있지 않은 서버가 3대 있습니다'; const DONE = '회차를 닫았습니다.';
    const was = { attentionLeft: 0, unsavedLeft: 3 }; expect(await at(was, { unsaved: un(3) })).toEqual(['amber', 'var(--amber)', expect.stringContaining(SAVE)]); expect(await at(was, { unsaved: un(0) })).toEqual(['green', 'var(--green)', DONE]); expect((await at(was, { unsaved: un(1, 2) }))[2]).toMatch(/않은 서버가 1대 .*직접 확인할 서버가 2대/); expect(await at(was, { unsaved: un(0, 2) }), '재검증이 다시 저장할 것은 없어도 사람이 할 일이 남았다').toEqual(['amber', 'var(--amber)', expect.stringContaining('직접 확인할 서버가 2대')]);
    // 지금의 수를 모르면(확인하지 못함 · 그 칸이 없는 서버) 닫을 때의 수 그대로 — 0 으로 읽지 않는다
    for (const unsaved of [undefined, null, { left: null, text: '확인하지 못했습니다' }]) expect(await at(was, { unsaved })).toEqual(['amber', 'var(--amber)', expect.stringContaining(SAVE)]);
    // 결과 모름 · 확인 필요도 지금의 수 · 갱신하지 못한 공용 값은 빨강 · 취소와 이미 닫힌 회차는 초록
    expect((await at({ attentionLeft: 2 }, { summary: sum({ changed: 5, check: 1 }), unsaved: un(0) })).slice(0, 3)).toEqual(['amber', 'var(--amber)', expect.stringContaining('확인 필요 1대는')]); expect(await at({ attentionLeft: 2 }, { unsaved: un(0) })).toEqual(['green', 'var(--green)', DONE]);
    for (const sharedSync of [{ accounts: { failed: 1 }, note: '공통 계정 — 실패 1' }, { accountsUnread: true, note: '읽지 못함' }]) expect((await at({ ...was, sharedSync }, { unsaved: un(0) })).slice(0, 2)).toEqual(['red', 'var(--red)']);
    expect(await at({}, { unsaved: un(3) }, true)).toEqual(['green', 'var(--green)', '회차를 취소했습니다.']); expect((await at({ already: true, status: 'done' }, { unsaved: un(3) })).slice(0, 2)).toEqual(['green', 'var(--green)']);
    // 다시 판정의 결과 줄은 그대로다
    expect(line(await panel(opFull({ status: 'done', summary: sum({ changed: 6 }) }), { closeNote: { ok: false, text: '다시 판정함' } }))).toEqual(['red', 'var(--red)', '다시 판정함']);
  });
  it('H-1 공용 값을 갱신하지 못한 닫기 · 다시 판정은 초록으로 끝나지 않고, 같은 수를 두 번 말하지 않으며, 다시 판정하면 회차를 곧바로 다시 읽는다', async () => {
    const seen = []; const onNote = (id, n) => seen.push(n); const none = () => ({ updated: 0, stale: 0, failed: 0 }); const shared = (o = {}) => ({ ran: true, accounts: none(), scanRanges: none(), guestShared: none(), guestScans: none(), idracAccounts: none(), errors: [], note: '', ...o });
    const WHY = '공통 계정 — 갱신 0 · 건너뜀 0 · 실패 1 · 공통 계정을 갱신하지 못한 까닭: 확인할 서버에 접속하지 못함 — 까닭을 고친 뒤 공통 계정 다시 판정을 누르세요'; const h = await panel(opFull({ summary: sum({ changed: 6 }) }), { onNote });
    for (const [sharedSync, ok] of [[shared({ accounts: { ...none(), failed: 1, stale: 1 }, note: WHY }), false], [shared({ accountsUnread: true, errors: ['registry-unreadable'], note: '읽지 못함' }), false], ...['scanRanges', 'guestShared', 'guestScans', 'idracAccounts'].map((k) => [shared({ [k]: { ...none(), failed: 1, stale: 1 } }), false]),
      [shared({ accounts: { ...none(), updated: 1 }, note: '공통 계정 — 갱신 1 · 건너뜀 0' }), true], [shared({ accounts: { ...none(), stale: 2 }, note: '공통 계정 — 갱신 0 · 건너뜀 2' }), true], [null, true], [undefined, true]]) {
      world.reply[`${P}/close`] = { ok: true, attentionLeft: 0, ...(sharedSync === undefined ? {} : { sharedSync }) }; h.act(() => btn(h, /^회차 닫기…$/).props.onClick()); await named(h.tree, 'CloseConfirm')[0].props.onConfirm(); await h.settle();
      expect(seen.at(-1), JSON.stringify(sharedSync)).toMatchObject({ ok, text: `회차를 닫았습니다.${sharedSync?.note ? ` ${sharedSync.note}` : ''}` });
    }
    for (const [ans, ok, text] of [[{ updated: 1, skipped: 0, failed: 0, note: '공통 계정 — 갱신 1 · 건너뜀 0', reasons: {} }, true, '공통 계정을 다시 판정했습니다. 공통 계정 — 갱신 1 · 건너뜀 0'], [{ updated: 0, skipped: 0, failed: 1, note: WHY, reasons: {} }, false, `공통 계정을 다시 판정했습니다. ${WHY}`],
      [{ updated: 0, skipped: 0, failed: 0, note: '읽지 못함', reasons: { 'registry-unreadable': 1 } }, false, '공통 계정을 다시 판정했습니다. 읽지 못함'], [{ updated: 0, skipped: 3, failed: 0, note: '' }, true, '공통 계정을 다시 판정했습니다 — 갱신 0 · 건너뜀 3 · 실패 0.']]) {
      const d = await panel(opFull({ status: 'done', summary: sum({ changed: 6 }) }), { onNote }); const asks = () => world.asked.filter((x) => x.path === P).at(-1).q; const was = asks();
      world.reply['/admin/pwrotate/campaigns/rejudge'] = { ok: true, ...ans }; d.act(() => btn(d, /^공통 계정 다시 판정…$/).props.onClick()); await named(d.tree, 'RejudgeConfirm')[0].props.onConfirm(); await d.settle();
      expect(seen.at(-1)).toEqual({ ok, text }); expect(asks(), '남은 메모가 걷혔는지 곧바로 다시 읽는다').not.toBe(was); expect(named(d.tree, 'RejudgeConfirm')).toEqual([]);
    }
  });
});

describe('멈춤', () => {
  it('E-16 다른 동작의 답을 기다리는 동안에도 누를 수 있고, 두 결과가 서로를 지우지 않는다', async () => {
    const h = await panel(opFull()); let answer; world.reply[`${P}/wave`] = () => new Promise((r) => { answer = r; });
    h.act(() => btn(h, /시작$/).props.onClick()); await h.settle(); await repoll(h, opFull({ running: true }));   // 시작의 답은 아직인데 회차는 이미 돈다
    expect(locked(h, /^멈춤/)).toBe(false); world.reply[`${P}/stop`] = { ok: true, stopped: true }; await press(h, /^멈춤/);
    expect(world.posts.map((p) => p.path)).toEqual([`${P}/wave`, `${P}/stop`]); expect(h.text).toContain('멈춤을 요청했습니다');
    answer({ ok: true, wave: 1, count: 4 }); await h.settle(); expect(h.text).toContain('4대를 시작했습니다.'); expect(h.text).toContain('멈춤을 요청했습니다');
    // 다음 동작을 시작하면 지난 멈춤 문구를 거둔다
    await repoll(h, opFull({ status: 'paused', note: '' })); typeOtp(h, '123456'); await press(h, /^변경된 서버 재검증$/); expect(h.text).not.toContain('멈춤을 요청했습니다');
  });
  it('E-16 멈춤의 답을 기다리는 동안에는 다시 누를 수 없고(까닭을 말한다), 그 사이 끝났으면 새 동작도 기다리게 한다 — 늦게 닿은 멈춤이 새 실행을 세우지 않게 · 적어 둔 OTP 는 지우지 않는다', async () => {
    const h = await panel(opFull({ running: true })); let answer; world.reply[`${P}/stop`] = () => new Promise((r) => { answer = r; });
    h.act(() => btn(h, /^멈춤/).props.onClick()); await h.settle(); expect(locked(h, /^멈춤/)).toBe(true); expect(btn(h, /^멈춤/).props.title).toBe('멈춤을 요청하는 중입니다');
    await repoll(h, opFull({ waiting: { precheck: 1, plan: 0, ready: 3 } })); expect(locked(h, /^점검 안 한 서버 점검$/)).toBe(true); expect(btn(h, /^점검 안 한 서버 점검$/).props.title).toBe('멈춤을 요청하는 중입니다');
    answer({ ok: true, stopped: false }); await h.settle(); expect(h.text).toContain('돌고 있지 않아 멈출 것이 없었습니다.'); expect(locked(h, /^점검 안 한 서버 점검$/)).toBe(false); expect(named(h.tree, 'OtpField')[0].props.value).toBe('123456');
  });
  it('E-16 닫은 회차의 재검증도 같은 멈춤을 쓴다 — 결과를 그 상자에 보인다', async () => {
    const h = await panel(opFull({ status: 'done', running: true, summary: sum({ changed: 6 }) })); world.reply[`${P}/stop`] = { ok: true, stopped: true }; await press(h, /^멈춤/); expect(h.text).toContain('멈춤을 요청했습니다');
  });
  it('누르면 끝난 지난 동작의 문구를 거두고, 답이 오면 회차 상자 · 서버별 목록 · 위 회차 목록을 곧바로 다시 읽는다 — 멈추지 못했으면 목록은 그대로', async () => {
    let lists = 0; const h = await panel(opFull(), { reread: () => { lists += 1; } }); await press(h, /시작$/); await repoll(h, opFull({ running: true })); expect(h.text).toContain('대를 시작했습니다.'); lists = 0;
    const q = () => world.asked.filter((a) => a.path === P).at(-1).q; const rowsRead = () => world.gets.filter((g) => g.path === `${P}/targets`).length; const [q0, n0] = [q(), rowsRead()];
    world.reply[`${P}/stop`] = { ok: true, stopped: true }; await press(h, /^멈춤/); expect(h.text).toContain('멈춤을 요청했습니다'); expect(h.text).not.toContain('대를 시작했습니다.');
    expect(q()).not.toBe(q0); expect(rowsRead()).toBe(n0 + 1); expect(lists).toBe(1);
    world.reply[`${P}/stop`] = new Error('저장소를 읽지 못했습니다'); await press(h, /^멈춤/); expect(h.text).toContain('저장소를 읽지 못했습니다'); expect(lists).toBe(1); expect(rowsRead()).toBe(n0 + 2);
  });
  it('멈출 것이 없었으면(그 사이 끝남) 멈췄다고 하지 않는다', async () => {
    for (const [r, want] of [[{ ok: true, stopped: true }, '멈춤을 요청했습니다 — 새 묶음을 보내지 않습니다.'], [{ ok: true }, '멈춤을 요청했습니다 — 새 묶음을 보내지 않습니다.'], [{ ok: true, stopped: false }, '돌고 있지 않아 멈출 것이 없었습니다.']]) {
      const h = await panel(opFull({ running: true }), { otp: '' }); world.reply[`${P}/stop`] = r; await press(h, /^멈춤/); expect(h.text).toContain(want);
    }
  });
});

/* ══ F-23 — 연결이 끊겼을 때 ══ */

describe('F-23 응답을 받지 못했을 때', () => {
  const act = () => mount(() => { const a = C.useAct(); return React.createElement('i', { a }); }, {});
  const run = async (h, fn, ok) => { const r = h.act(() => h.tree.props.a.run('x', fn, ok)); await h.settle(); return r; };
  const msg = (h) => h.tree.props.a.msg;
  it('연결 끊김 · 시한 초과는 ‘처리됐는지 알 수 없습니다’ 로 말한다(영문 그대로 보이지 않는다)', async () => {
    for (const e of [new TypeError('Failed to fetch'), new TypeError('NetworkError when attempting to fetch resource.'), Object.assign(new Error('signal timed out'), { name: 'TimeoutError' }), Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' })]) {
      const h = act(); await run(h, async () => { throw e; }); expect(msg(h)).toEqual({ ok: false, text: C.NO_ANSWER }); expect(h.tree.props.a.busy).toBe('');
    }
    expect(C.NO_ANSWER).toContain('요청이 처리됐는지 알 수 없습니다');
  });
  it('서버가 답한 거절 · 세션 만료는 그 사유 그대로다', async () => {
    const h = act(); await run(h, async () => { throw Object.assign(new Error('OTP 코드가 맞지 않습니다'), { status: 401 }); }); expect(msg(h).text).toBe('OTP 코드가 맞지 않습니다');
    await run(h, async () => { throw new Error('세션이 만료되었습니다.'); }); expect(msg(h).text).toBe('세션이 만료되었습니다.');
    await run(h, async () => { throw Object.assign(new TypeError('중앙이 거절했습니다'), { status: 502 }); }); expect(msg(h).text).toBe('중앙이 거절했습니다');   // HTTP 상태가 있으면 답을 받은 것이다
    await run(h, async () => ({ ok: false, reason: '도는 중입니다' })); expect(msg(h).text).toBe('도는 중입니다');
  });
  it('답은 왔는데 읽지 못했으면(본문이 끊김) 성공이라고 하지 않는다', async () => {
    const h = act(); const r = await run(h, async () => ({}), (x) => `${x.count}대를 시작했습니다.`); expect(msg(h)).toEqual({ ok: false, text: C.NO_ANSWER }); expect(r?.ok).toBe(false);
    await run(h, async () => ({ ok: true, count: 3 }), (x) => `${x.count}대를 시작했습니다.`); expect(msg(h)).toEqual({ ok: true, text: '3대를 시작했습니다.' });
    for (const v of [undefined, true, []]) { await run(h, async () => v, '받았습니다'); expect(msg(h), String(v)).toEqual({ ok: true, text: '받았습니다' }); }   // 돌려주는 값이 없는(또는 객체가 아닌) 동작 — 파일 내려받기 — 은 그대로 성공이다
    await run(h, async () => ({ ok: true }), (x) => x.lengths.min); expect(msg(h).ok).toBe(false); expect(msg(h).text).not.toBe(C.NO_ANSWER);   // 답은 받았다 — 문구를 만들다 난 오류를 ‘연결하지 못했다’ 고 하지 않는다
  });
});

/* ══ F-30 · 승인할 사람 · 엣지 상태 ══ */

describe('F-30 키 문제가 있으면 새 값 · 단계 시작을 열지 않는다', () => {
  const OP = opFull({ summary: sum({ pending: 4, changed: 2, sent: 1 }), waiting: { precheck: 1, plan: 2, ready: 1 } });
  it('새 값 만들기 · 단계 시작은 잠기고, 점검 · 검증은 그대로다', async () => {
    const h = await panel(OP, { rows: [row('s1', { state: 'sent', rawState: 'sent', wave: 0 })], status: { key: { ok: false, reason: '암호화 키 파일을 읽지 못했습니다' } } });
    const b = all(h.tree, (e) => e.type === 'label' && /그대로 .*넘어갑니다/.test(plain(e))).map((l) => all(l, (e) => e.type === 'input')[0])[0]; h.act(() => b.props.onChange({ target: { checked: true } }));
    for (const re of [/^새 값 만들기$/, /시작$/]) { expect(locked(h, re), String(re)).toBe(true); expect(btn(h, re).props.title).toMatch(/암호화 키/); }
    for (const re of [/^점검 안 한 서버 점검$/, /^결과 모르는 서버 검증$/, /^변경된 서버 재검증$/]) expect(locked(h, re), String(re)).toBe(false);
    for (const key of [undefined, { ok: null }]) expect(locked(await panel(OP, { status: { key } }), /^새 값 만들기$/)).toBe(false);   // 키 상태를 받지 못한 것은 키 문제가 아니다
  });
});
describe('승인할 사람이 없는 설치', () => {
  const said = (h) => /승인할 수 있는 설정 소유자가 없습니다/.test(h.text);
  it('2인 승인 회차인데 승인할 다른 소유자가 없으면 미리 말하고 두 가지 길을 적는다', async () => {
    const h = await panel(opFull(), { status: { settingsApprovers: 0 } }); expect(said(h)).toBe(true); expect(h.text).toMatch(/소유자를 한 명 더/); expect(h.text).toMatch(/2인 승인을 끈 뒤 새 회차/);
    expect(said(await panel(opFull(), { status: { settingsApprovers: 1 } }))).toBe(false);
    expect(said(await panel(opFull(), { status: { settingsApprovers: undefined } }))).toBe(false);   // 모름은 0 이 아니다
    expect(said(await panel(opFull({ settings: { twoPerson: false, waves: [10, 50, 100] } }), { status: { settingsApprovers: 0 } }))).toBe(false); expect(T.noApproverText({ settings: {} }, { settingsApprovers: 0, authEnabled: true })).toBe('');
    // 요청을 이미 넣은 뒤에도(승인 상자) 같은 말을 한다
    const mine = await panel(opFull({ approval: { wave: 3, count: 3, requestedBy: 'op1', requestedAt: T0, approvedAt: null } }), { status: { settingsApprovers: 0 } });
    expect(said(mine)).toBe(true); expect(mine.text).not.toMatch(/주소를 보내면/);   // 보낼 사람이 없다
    // 시한이 지난 요청이면 단계 상자가 다시 열려 거기서 말한다 — 두 번 적지 않는다
    const late = await panel(opFull({ approval: { wave: 3, count: 3, requestedBy: 'op1', requestedAt: T0, approvedAt: null, expired: true } }), { status: { settingsApprovers: 0 } }); expect(all(late.tree, (e) => e.props['data-pw-no-approver'] === '')).toHaveLength(1);
    // 다른 사람의 요청을 보고 있는 사람은 자기가 승인할 수 있다 — ‘승인할 사람이 없다’ 고 하지 않는다(그 수는 ‘나 말고’ 를 센 것이다)
    expect(said(await panel(opFull({ approval: { wave: 3, count: 3, requestedBy: 'op2', requestedAt: T0, approvedAt: null } }), { status: { settingsApprovers: 0 } }))).toBe(false);
  });
  it('인증이 꺼진 데모에서는 사람을 더 두는 길을 권하지 않는다', async () => {
    const h = await panel(opFull(), { status: { settingsApprovers: 0, authEnabled: false } }); expect(h.text).toMatch(/인증이 꺼진/); expect(h.text).toMatch(/2인 승인을 끈 뒤 새 회차/); expect(h.text).not.toMatch(/한 명 더/);
    // 인증이 꺼진 포탈은 모두 같은 사람이다 — 요청이 걸린 뒤에도 말한다
    const p = await panel(opFull({ approval: { wave: 3, count: 3, requestedBy: 'anonymous', requestedAt: T0, approvedAt: null } }), { status: { settingsApprovers: 0, authEnabled: false, me: 'anonymous' } }); expect(plain(all(p.tree, (e) => e.type === 'div' && e.props['data-pw-approval'] === '')[0])).toMatch(/인증이 꺼진/);
    expect(locked(p, /^승인하고 시작$/)).toBe(true); expect(btn(p, /^승인하고 시작$/).props.title).toMatch(/요청한 사람은 승인할 수 없습니다/); expect(p.text).not.toMatch(/주소를 보내면/);   // 서버가 늘 거절하는 단추를 열어 두지 않는다
  });
});
describe('법인 엣지 상태 — 도구 맨 위', () => {
  const lines = (edges) => T.edgeNotices(edges).map((x) => x.text);
  it('평문 중앙 주소 · 평문 저장 엣지만 이름과 함께 말하고, 모름은 말하지 않는다', () => {
    expect(lines([{ agent: 'warsaw', tls: false, enc: true }, { agent: 'seoul', tls: true, enc: null }, { agent: 'tokyo', tls: null, enc: null }])).toEqual([expect.stringMatching(/^법인 엣지 warsaw — .*평문 http.*내려보내지 않습니다/)]);
    expect(lines([{ agent: 'seoul', tls: true, enc: false }])).toEqual([expect.stringMatching(/^법인 엣지 seoul — .*저장 방식이 평문.*저장 계정은 갱신하지 않습니다/)]);
    expect(lines([{ agent: 'a', tls: false, enc: false }])).toHaveLength(2);
    // 운영자가 예외로 둔 평문 엣지에는 실제로 내려보낸다 — '내려보내지 않습니다' 라고 하지 않고, 멈춤 상자로도 보이지 않는다(서버의 답 `httpAllowed`)
    const mixed = T.edgeNotices([{ agent: 'warsaw', tls: false, httpAllowed: false }, { agent: 'madrid', tls: false, httpAllowed: true }, { agent: 'seoul', tls: true, httpAllowed: true }]);
    expect(mixed.map((x) => [x.k, x.stop, x.text.split(' — ')[0]])).toEqual([['tls', true, '법인 엣지 warsaw'], ['tls-allowed', false, '법인 엣지 madrid']]);
    expect(mixed[1].text).toMatch(/평문 http 이지만 예외\(중앙 portal\.env 의 PWROTATE_HTTP_ALLOW\)로 두어, 비밀번호가 암호화되지 않은 회선으로 내려갑니다\.$/);
    for (const none of [undefined, null, [], {}, [{ agent: 'x', tls: true, enc: true }], [null, { tls: false }]]) expect(lines(none)).toEqual([]);
    const many = Array.from({ length: 8 }, (_, i) => ({ agent: `e${i}`, tls: false })); expect(lines(many)[0]).toContain('e0 · e1 · e2 · e3 · e4 · 3곳 더');
  });
  it('데모로 도는 엣지 — 맡기지 않는 까닭과 고칠 곳을 말한다 · 모름(옛 엣지)과 참 아닌 값은 말하지 않는다', () => {
    const X = { agent: 'warsaw', demo: true, tls: true, enc: true };
    expect(lines([X, { agent: 'seoul', demo: false, tls: true, enc: true }, { agent: 'tokyo', demo: null }, { agent: 'old' }, { agent: 'odd', demo: 1 }, { agent: 'text', demo: 'true' }])).toEqual([
      '법인 엣지 warsaw — 데모 모드(DATA_SOURCE=mock)로 돌고 있어 비밀번호 작업을 맡기지 않습니다. 그 엣지의 portal.env 에 DATA_SOURCE=live 를 넣고 다시 시작하세요.']);
    // 같은 엣지에 고칠 것이 더 있으면 함께 말한다 — 하나씩 알리면 고치고 다시 시작한 뒤에야 다음 것을 안다
    expect(T.edgeNotices([{ ...X, tls: false, enc: false }]).map((x) => [x.k, x.stop])).toEqual([['demo', true], ['tls', true], ['enc', false]]);
    // 중앙도 데모면 그 엣지 탓이 아니다(데모 회차는 어느 엣지에도 맡기지 않는다) — live 로 바꾸라고 하지 않는다. 나머지는 그대로 말한다
    expect(T.edgeNotices([{ ...X, tls: false }], { demo: true }).map((x) => x.k)).toEqual(['tls']);
  });
  it('그 엣지에 맡긴 서버를 바꿀 수 없는 상태(데모 · 평문 주소)는 눈에 띄는 상자로 · 저장 계정에만 걸리는 것은 조용한 상자로', () => {
    globalThis.window = fakeWindow('#/tools/pwrotate/ledger');
    try {
      const boxes = (over) => { world.poll['/admin/pwrotate/status'] = statusOf([], { edges: [{ agent: 'warsaw', demo: true, tls: false, enc: false }], ...over }); const h = mount(PwRotateTool, {}); const got = all(h.tree, (e) => e.props?.['data-pw-edge']).map((e) => [e.props['data-pw-edge'], e.props.className]); h.unmount(); return got; };
      expect(boxes({ demo: false })).toEqual([['demo', 'error-box'], ['tls', 'error-box'], ['enc', 'card muted']]);
      expect(boxes({ demo: true })).toEqual([['tls', 'error-box'], ['enc', 'card muted']]);
    } finally { delete globalThis.window; }
  });
  it('데모 안내 — 여기서 만든 것이 어디에 남고 무엇을 바꾸지 않는지, 설정만 함께 쓴다는 것을 말한다 · 실제 모드에는 나오지 않는다', () => {
    globalThis.window = fakeWindow('#/tools/pwrotate/ledger');
    try {
      const demo = (on) => { world.poll['/admin/pwrotate/status'] = statusOf([], { demo: on }); const h = mount(PwRotateTool, {}); const t = plain(h.tree); h.unmount(); return t; };
      expect(demo(true)).toContain('데모(mock) 모드입니다 — 서버에 접속하지 않고 가짜 통로로 흐름만 보여 줍니다. 여기서 바꾼 값은 실제 서버와 관계없습니다. '
        + '여기서 만든 회차 · 원장 · 추가 대상 · AD 연결은 데모 저장소에만 남아 실제 데이터 소스에서는 보이지 않고, 포탈에 저장된 서버 비밀번호도 바꾸지 않습니다. 설정 탭의 값은 실제 모드와 함께 쓰므로 여기서 바꾸면 실제 모드에도 남습니다.');
      expect(demo(false)).not.toMatch(/데모/);
    } finally { delete globalThis.window; }
  });
  it('도구 화면에 실제로 나온다', () => {
    globalThis.window = fakeWindow('#/tools/pwrotate/ledger');
    try {
      world.poll['/admin/pwrotate/status'] = statusOf([], { edges: [{ agent: 'warsaw', tls: false, enc: null }] });
      const h = mount(PwRotateTool, {}); expect(all(h.tree, (e) => e.type === 'div' && /warsaw/.test(plain(e.props.children)) && typeof e.props.children === 'string').length).toBe(1); h.unmount();
    } finally { delete globalThis.window; }
  });
});

describe('새 값 만들기의 결과', () => {
  const R = (o = {}) => ({ ok: true, servers: 0, values: 0, lengths: { min: 0, max: 0 }, excluded: 0, sameValue: 0, skipped: 0, uncompared: 0, ...o });
  it('만든 수와 길이 · 건너뛴 수 · 다른 회차 때문에 뺀 수를 모두 말한다 — 0 인 것은 적지 않는다', () => {
    expect(T.planDone(R({ servers: 1200, values: 2400, lengths: { min: 16, max: 20 } }))).toEqual({ ok: true, text: '서버 1,200대 · 값 2,400개를 원장에 기록했습니다(길이 16~20자).' });
    const t = T.planDone(R({ servers: 2, values: 3, lengths: { min: 9, max: 9 }, skipped: 4, excluded: 5, sameValue: 6, uncompared: 7 })); expect(t.ok).toBe(true);
    for (const x of ['이미 다 바뀐 4대는 건너뜁니다.', '보낸 서버 5대는 제외했습니다', '같은 값이 된 서버가 6대', '못한 값이 7개']) expect(t.text).toContain(x);
    // 옛 서버가 주지 않는 칸은 말하지 않는다
    expect(T.planDone({ ok: true, servers: 1, values: 1, lengths: { min: 8, max: 8 } }).text).toBe('서버 1대 · 값 1개를 원장에 기록했습니다(길이 8~8자).');
  });
  it('하나도 만들지 않았으면 기록했다고도, 길이가 0자라고도 하지 않는다 — 뺀 서버만 있으면 성공(초록)이 아니다', async () => {
    expect(T.planDone(R({ skipped: 3 }))).toEqual({ ok: true, text: '새로 만든 값이 없습니다. 같은 작전에서 이미 다 바뀐 3대는 건너뜁니다.' });
    const none = T.planDone(R({ excluded: 2 })); expect(none.ok).toBe(false); expect(none.text).toBe('새로 만든 값이 없습니다. 다른 회차가 새 값을 만들었거나 보낸 서버 2대는 제외했습니다(까닭과 할 일은 서버별 사유에 적어 두었습니다).'); expect(T.planDone(undefined)).toEqual({ ok: true, text: '새로 만든 값이 없습니다.' });
    const said = async (r) => { const h = await panel(opFull({ wave: -1, phase: 'prechecked', plannedValues: 0, summary: sum({ pending: 2 }) }), { preview: { ok: true, count: 0 } }); world.reply[`${P}/plan`] = r; await press(h, /^새 값 만들기$/); const m = named(h.tree, 'ActMsg').map((e) => e.props.msg).find(Boolean); h.unmount(); return [m.ok, m.text]; };
    expect(await said(R({ excluded: 2 }))).toEqual([false, none.text]); expect((await said(R({ servers: 2, values: 2, lengths: { min: 16, max: 16 }, excluded: 1 })))[0]).toBe(true); expect(await said(R({ skipped: 2 }))).toEqual([true, '새로 만든 값이 없습니다. 같은 작전에서 이미 다 바뀐 2대는 건너뜁니다.']);
  });
});

/* ══ 3차 YE-3 — 살펴봤다는 표시는 그때 본 서버에만 쓴다 ══ */

describe('YE-3 확인 체크의 열쇠', () => {
  const S = /(시작|승인 요청)$/; const W = `${P}/wave`; const PVW = `${P}/wave-preview`; const TG = `${P}/targets`; const later = () => new Promise(() => {});
  const at = (key, wave, state = 'check') => row(key, { state, rawState: state, wave });
  const opAt = (wave, o = {}) => opFull({ wave, updatedAt: 10 + wave, summary: sum({ pending: 4, changed: 2, check: 1 }), waiting: { precheck: 0, plan: 0, ready: 4 }, ...o });
  const A = [at('a', 0), row('p')]; const B = [at('a', 0), at('b', 1), row('p')];   // 시험 단계의 a 가 확인 필요 → 다음 단계가 끝난 뒤에는 그 단계의 b(여전히 1대)
  const input = (h) => all(ackBoxOf(h), (e) => e.type === 'input')[0].props; const checked = (h) => input(h).checked; const MOVED = '확인할 내용이 바뀌었습니다. 다시 살펴보세요.';
  const tick = (h) => { if (input(h).disabled) throw new Error('잠긴 확인 칸입니다'); h.act(() => input(h).onChange({ target: { checked: true } })); }; const held = () => { let give; const p = new Promise((r) => { give = r; }); return [() => p, (rows) => give({ ok: true, rows })]; };
  const open = (ackDigest = 'mark-a', o = {}) => panel(opAt(0), { rows: A, preview: { ...PV, ackDigest }, ...o });

  it('살펴본 서버가 다른 서버로 바뀌면 대수 · 차단기가 같아도 표시가 풀리고 다시 살펴보라고 말한다', async () => {
    const h = await open(); expect(locked(h, S)).toBe(true); tick(h); expect(locked(h, S)).toBe(false); expect(h.text).not.toContain(MOVED);
    world.get[TG] = { ok: true, rows: B }; world.get[PVW] = { ...PV, wave: 2, ackDigest: 'mark-b' }; await repoll(h, opAt(1));   // 다른 사람이 다음 단계를 시작해 끝났다
    expect(plain(ackBoxOf(h))).toMatch(/^앞 단계에 확인이 필요한 서버가 1대/); expect(checked(h)).toBe(false); expect(locked(h, S)).toBe(true); expect(h.text).toContain(MOVED);
    tick(h); expect(h.text).not.toContain(MOVED); await press(h, S); expect(world.posts.at(-1).body).toEqual({ otp: '123456', ackAttention: true, ackDigest: 'mark-b', seen: { wave: 2, count: 4 } });
  });
  it('승인이 필요한 단계의 요청에도 본 것의 표지를 싣는다 — 표시하지 않았으면 싣지 않는다', async () => {
    const h = await open('mark-a', { preview: { ...PV, wave: 3, needApproval: true, ackDigest: 'mark-a' } }); tick(h); world.reply[W] = { ok: true, needApproval: true, wave: 3, count: 4 }; await press(h, /승인 요청$/); expect(world.posts.at(-1).body).toMatchObject({ ackAttention: true, ackDigest: 'mark-a' });
    const q = await panel(opFull(), { preview: { ...PV, ackDigest: '' } }); await press(q, S); expect(world.posts.at(-1).body).toEqual({ otp: '123456', ackAttention: false, seen: SEEN });
  });
  it('서버가 확인할 것이 바뀌었다고 거절하면(409) 다시 읽은 답을 기다리지 않고 표시를 풀고 새 대수 · 사유로 묻는다 — 새 표지를 실어야 넘어간다', async () => {
    const h = await open(); tick(h); const [late, arrive] = held(); world.get[PVW] = later; world.get[TG] = late;
    world.reply[W] = { ok: false, needAck: true, code: 'ack-changed', attention: 2, unknown: 1, trip: 'rate', ackDigest: 'mark-b', reason: '그 사이 확인할 서버가 달라졌습니다' }; await press(h, S); expect(world.posts.at(-1).body.ackDigest).toBe('mark-a');
    expect(plain(ackBoxOf(h))).toMatch(/^차단기가 이 회차를 멈췄습니다\. 앞 단계에 확인이 필요한 서버가 2대 있습니다\(그중 1대는 바뀌었는지 모릅니다/); expect(checked(h)).toBe(false); expect(h.text).toContain(MOVED); expect(h.text).toContain('그 사이 확인할 서버가 달라졌습니다');
    typeOtp(h, '123456'); expect(btn(h, S).props.title).toBe('살펴봤다는 칸에 먼저 표시하세요'); expect(input(h).disabled).toBe(true);   // 새 서버가 든 목록이 아직 오지 않았다
    arrive(B); await h.settle(); expect(checked(h)).toBe(false); expect(plain(ackBoxOf(h))).toMatch(/확인이 필요한 서버가 2대/); tick(h); world.reply[W] = { ok: true, wave: 1, count: 4 }; await press(h, S); expect(world.posts.at(-1).body).toMatchObject({ ackAttention: true, ackDigest: 'mark-b' });
    // 다시 읽은 표지가 그것과도 다르면(그 사이 또 바뀌었다) 되물은 수를 버리고 지금 목록의 수로 묻는다
    const z = await open(); tick(z); world.get[PVW] = { ...PV, ackDigest: 'mark-c' }; world.reply[W] = { ok: false, needAck: true, attention: 5, unknown: 0, ackDigest: 'mark-b', reason: '확인' }; await press(z, S); expect(plain(ackBoxOf(z))).toMatch(/확인이 필요한 서버가 1대/); expect(checked(z)).toBe(false);
    // 같은 표지면 되물은 수가 남는다(서버가 단계로 센 수다)
    const y = await open('mark-a', { rows: [row('p')] }); tick(y); world.get[PVW] = { ...PV, ackDigest: 'mark-b' }; await press(y, S); expect(plain(ackBoxOf(y))).toMatch(/확인이 필요한 서버가 5대/); await repoll(y, opAt(0, { updatedAt: 99 })); expect(plain(ackBoxOf(y))).toMatch(/확인이 필요한 서버가 5대/);
  });
  it('상태가 바뀌면 그 상태의 목록이 와야 다시 표시할 수 있다 — 표지가 먼저 와도 옛 목록을 보고 새 표지로 넘어가지 못한다', async () => {
    const h = await open(); tick(h); const [late, arrive] = held(); world.get[TG] = late; world.get[PVW] = { ...PV, wave: 2, ackDigest: 'mark-b' }; await repoll(h, opAt(1)); expect(checked(h)).toBe(false); expect(h.text).toContain(MOVED);
    expect(input(h).disabled).toBe(true); expect(ackBoxOf(h).props.title).toMatch(/목록을 읽는 중/); expect(plain(ackBoxOf(h))).toMatch(/^확인이 필요한 서버가 1대 있습니다\. /);   // 기다리는 동안에는 옛 목록으로 세지 않는다(회차 전체의 수)
    arrive(B); await h.settle(); expect(plain(ackBoxOf(h))).toMatch(/^앞 단계에 확인이 필요한 서버가 1대/); expect(checked(h)).toBe(false); tick(h); expect(locked(h, S)).toBe(false); expect(h.text).not.toContain(MOVED);
    // 내가 시작한 단계가 조회 사이에 끝난 때 — 회차를 다시 읽기 전이라도 옛 목록으로는 다시 표시하지 못한다
    const [slow, come] = held(); const m = await open(); tick(m); world.get[TG] = slow; world.get[PVW] = { ...PV, wave: 2, ackDigest: 'mark-b' }; world.reply[W] = { ok: true, wave: 1, count: 4 }; await press(m, S); expect(input(m).disabled).toBe(true); come(B); await m.settle(); expect(input(m).disabled).toBe(false);
    // 그 목록을 끝내 읽지 못하면 막지 않되, 옛 목록으로 세지 않고 회차 전체의 수로 묻는다 — 목록을 읽게 되면 다시 묻는다
    const e = await open(); world.get[TG] = new Error('잠시 뒤'); world.get[PVW] = { ...PV, wave: 2, ackDigest: 'mark-b' }; await repoll(e, opAt(1, { summary: sum({ pending: 1, changed: 2, check: 4 }) })); expect(plain(ackBoxOf(e))).toMatch(/^확인이 필요한 서버가 4대 있습니다\. /); tick(e); expect(locked(e, S)).toBe(false);
    world.get[TG] = { ok: true, rows: B }; h.act(() => btn(e, /^목록 새로고침$/).props.onClick()); await e.settle(); expect(plain(ackBoxOf(e))).toMatch(/^앞 단계에 확인이 필요한 서버가 1대/); expect(checked(e)).toBe(false);
    let give;
    // 목록이 먼저 온 때 — 표지가 올 때까지는 앞의 표시다(누르면 서버가 그 옛 표지를 거절한다). 표지가 오면 풀리고 다시 묻는다
    const z = await open(); tick(z); world.get[TG] = { ok: true, rows: B }; world.get[PVW] = () => new Promise((r) => { give = r; }); await repoll(z, opAt(1)); typeOtp(z, '123456'); world.reply[W] = later; await press(z, S); expect(world.posts.at(-1).body.ackDigest).toBe('mark-a'); give({ ...PV, wave: 2, ackDigest: 'mark-b' }); await z.settle(); expect(checked(z)).toBe(false); expect(z.text).toContain(MOVED);
  });
  it('본 것이 그대로면 표시가 남고 바뀌었다고 하지 않는다 — 목록 새로고침 · 틀린 OTP · 다른 수의 변화 · 법인 고르기', async () => {
    const corps = [{ corp: 'vc-a', corpName: '서울', summary: sum({ pending: 4 }), stage: null }, { corp: 'vc-b', corpName: '파리', summary: sum({ pending: 2 }), stage: null }]; const op = opAt(0, { corps });
    const h = await panel(op, { rows: A, preview: (q) => ({ ...PV, wave: q.corps ? 2 : 1, count: q.corps ? 2 : 4, ackDigest: 'mark-a' }) }); const same = (why) => { expect(checked(h), why).toBe(true); expect(h.text, why).not.toContain(MOVED); }; tick(h);
    world.get[TG] = { ok: true, rows: [row('p'), row('q'), at('a', 0)] }; h.act(() => btn(h, /^목록 새로고침$/).props.onClick()); await h.settle(); same('목록 새로고침(줄의 차례가 달라도)');
    const again = world.get[TG]; const [late, arrive] = held(); world.get[TG] = late; world.reply[W] = { ok: false, reason: 'OTP 코드가 맞지 않습니다' }; await press(h, S); same('틀린 OTP — 목록을 다시 읽는 동안'); arrive(again.rows); await h.settle(); same('틀린 OTP');
    for (const [v, why] of [[new Error('잠시 뒤'), '같은 상태에서 새로고침이 실패함'], [again, '다시 읽음']]) { world.get[TG] = v; h.act(() => btn(h, /^목록 새로고침$/).props.onClick()); await h.settle(); same(why); }
    h.act(() => btn(h, /^파리/).props.onClick()); await h.settle(); same('법인 고르기'); await repoll(h, { ...op, updatedAt: 77, summary: sum({ pending: 3, changed: 3, check: 1 }) }); same('다른 수'); typeOtp(h, '123456'); expect(locked(h, S)).toBe(false);
    // 표시를 스스로 지운 것 · 시작해서 끝난 것 · 확인할 것이 없어진 것은 ‘바뀌었습니다’ 가 아니다
    tick(h); h.act(() => all(ackBoxOf(h), (e) => e.type === 'input')[0].props.onChange({ target: { checked: false } })); expect(h.text).not.toContain(MOVED); tick(h); world.reply[W] = { ok: true, wave: 2, count: 2 }; await press(h, S);
    world.get[TG] = { ok: true, rows: B }; world.get[PVW] = { ...PV, wave: 2, ackDigest: 'mark-b' }; await repoll(h, opAt(1, { corps })); expect(checked(h)).toBe(false); expect(h.text).not.toContain(MOVED);
    const n = await open(); tick(n); world.get[TG] = { ok: true, rows: [row('p')] }; world.get[PVW] = { ...PV, ackDigest: '' }; await repoll(n, opFull({ updatedAt: 50 })); expect(ackBoxOf(n)).toBe(undefined); expect(n.text).not.toContain(MOVED); expect(locked(n, S)).toBe(false);
  });
  it('표시해 둔 채 재검증 · 점검이 지나가도 확인할 것이 그대로면 표시가 남는다 — 목록을 다시 기다리는 동안에도 바뀌었다고 하지 않는다', async () => {
    const h = await open(); tick(h); await repoll(h, opAt(0, { updatedAt: 60, running: { mode: 'verify', done: 0, total: 2 } })); const [late, arrive] = held(); let give; world.get[PVW] = () => new Promise((r) => { give = r; }); await repoll(h, opAt(0, { updatedAt: 61 })); world.get[TG] = late;
    give({ ...PV, ackDigest: 'mark-a' }); await h.settle(); expect(input(h).disabled).toBe(true); expect(checked(h)).toBe(true); expect(h.text).not.toContain(MOVED); arrive(A); await h.settle(); expect(input(h).disabled).toBe(false); expect(checked(h)).toBe(true); expect(h.text).not.toContain(MOVED);
    // 목록을 읽지 못한 채 한 표시는 다르다 — 목록이 오면 대수 · 표지가 같아도 다시 묻는다(그 서버들을 아직 보지 않았다)
    const e = await open('mark-a', { rows: new Error('잠시 뒤') }); tick(e); expect(checked(e)).toBe(true); world.get[TG] = { ok: true, rows: A }; e.act(() => btn(e, /^목록 새로고침$/).props.onClick()); await e.settle(); expect(checked(e)).toBe(false); expect(e.text).toContain(MOVED); tick(e); expect(checked(e)).toBe(true);
  });
  it('다음 단계만 다시 계산했는데(법인 고르기 · 허용 시간) 표지가 달라졌으면 목록도 다시 읽고, 올 때까지 표시할 수 없다 — 그대로면 무거운 목록을 다시 읽지 않는다', async () => {
    const op = opAt(0, { corps: [{ corp: 'vc-a', corpName: '서울', summary: sum({ pending: 4 }), stage: null }, { corp: 'vc-b', corpName: '파리', summary: sum({ pending: 2 }), stage: null }] }); const h = await panel(op, { rows: A, preview: { ...PV, ackDigest: 'mark-a' } });
    const n = (k) => world.gets.filter((g) => g.path === k).length; const chip = async (re) => { h.act(() => btn(h, re).props.onClick()); await h.settle(); }; tick(h); let was = n(TG); await chip(/^서울/); expect(n(TG)).toBe(was); expect(checked(h)).toBe(true);
    const [late, arrive] = held(); world.get[TG] = late; world.get[PVW] = { ...PV, ackDigest: 'mark-b' }; was = n(TG); await chip(/^파리/); expect(checked(h)).toBe(false); expect(h.text).toContain(MOVED); expect(input(h).disabled).toBe(true); expect(n(TG)).toBe(was + 1);
    arrive([at('a', 0), at('z', 0)]); await h.settle(); expect(input(h).disabled).toBe(false); expect(plain(ackBoxOf(h))).toMatch(/확인이 필요한 서버가 2대/); expect(n(TG)).toBe(was + 1); expect(n(PVW)).toBeLessThan(6); tick(h); expect(locked(h, S)).toBe(false);
  });
  it('표지보다 먼저 읽은 목록으로는 표시할 수 없다 — 목록을 읽은 뒤에 서버가 바뀌어 표지만 그 뒤의 것이면, 그 표지 뒤에 읽은 목록이 와야 한다', async () => {
    let give; const slow = () => new Promise((r) => { give = (ackDigest) => r({ ...PV, ackDigest }); }); const lists = () => world.gets.filter((g) => g.path === TG).length; const NEW = [at('a', 0, 'failed'), row('p')];
    const ways = { '회차를 연 때': async () => open('', { preview: slow }), '상태가 바뀐 때': async () => { const h = await open(); world.get[PVW] = slow; await repoll(h, opAt(0, { updatedAt: 55 })); return h; }, '목록 새로고침': async () => { const h = await open(); world.get[PVW] = slow; h.act(() => btn(h, /^목록 새로고침$/).props.onClick()); await h.settle(); return h; } };
    for (const [why, way] of Object.entries(ways)) {
      const h = await way(); const was = lists(); const [late, arrive] = held(); world.get[TG] = late; give('mark-b'); await h.settle();   // 목록(A)은 이미 와 있다 — 표지는 그 뒤에 바뀐 서버까지 든 것이다
      expect(input(h).disabled, why).toBe(true); expect(lists(), why).toBe(was + 1); arrive(NEW); await h.settle(); expect(lists(), why).toBe(was + 1); tick(h); await press(h, S); expect(world.posts.at(-1).body.ackDigest, why).toBe('mark-b');
    }
    const h = await open(); tick(h); world.get[PVW] = slow; await repoll(h, opAt(0, { updatedAt: 56 })); const was = lists(); give('mark-a'); await h.settle(); expect(lists()).toBe(was); expect(checked(h)).toBe(true);   // 표지가 그대로면 무거운 목록을 다시 읽지 않는다
    await repoll(h, opAt(0, { updatedAt: 57, running: { mode: 'change', done: 0, total: 4 } })); expect(lists()).toBe(was + 1);   // 실행이 시작돼 표지가 없어져도 한 번만 읽는다
    const z = await open('', { preview: { ...PV, count: 0, ackDigest: 'mark-a' } }); const had = lists(); world.get[PVW] = { ...PV, count: 0, ackDigest: 'mark-b' }; await repoll(z, opAt(0, { updatedAt: 57 })); expect(lists()).toBe(had + 1);   // 시작할 서버가 없어 묻지도 않는 회차(끝난 뒤 하나씩 정리할 때)에서는 두 번 읽지 않는다
  });
  it('무거운 목록은 회차를 열 때 · 실행이 끝났을 때 다음 단계의 답을 받은 뒤 한 번만 더 읽는다 — 기다리는 동안 보던 목록은 그대로고, 그 답을 읽지 못해도 목록은 읽는다', async () => {
    const lists = () => world.gets.filter((g) => g.path === TG).length; const host = mount(PwRun, { status: statusOf([listRow(opAt(0))]), go() {} }); const el = panelOf(host); host.unmount();
    for (const pv of [{ ...PV, ackDigest: 'mark-a' }, { ...PV, ackDigest: '' }, PV, new Error('잠시 뒤')]) {
      const why = pv.message || String(pv.ackDigest); let give; const slow = () => new Promise((r, no) => { give = () => (pv instanceof Error ? no(pv) : r(pv)); });
      world.gets.length = 0; delete world.poll[P]; world.get[TG] = { ok: true, rows: A }; world.get[PVW] = slow; const h = mount(el.type, el.props); await h.settle(); expect(lists(), why).toBe(1);   // 회차의 답을 기다리지 않고 먼저 청한다
      await repoll(h, opAt(0)); expect(lists(), why).toBe(1); expect(h.text, why).toContain('srv-a'); give(); await h.settle(); expect(lists(), why).toBe(2);
      await repoll(h, opAt(0, { updatedAt: 60, running: { mode: 'verify', done: 0, total: 2 } })); expect(lists(), why).toBe(3); world.get[TG] = { ok: true, rows: [...A, row('z')] };
      await repoll(h, opAt(0, { updatedAt: 61 })); expect(lists(), why).toBe(3); expect(h.text, why).toContain('srv-a'); give(); await h.settle(); expect(lists(), why).toBe(4); expect(h.text, why).toContain('srv-z'); h.unmount();
    }
  });
  it('서버별 목록이 처음 오기 전에는 표시할 수 없다(살펴볼 것이 아직 없다) — 목록이 온 것을 바뀌었다고 하지 않는다. 읽지 못한 것이면 표시할 수 있다', async () => {
    for (const preview of [{ ...PV, ackDigest: 'mark-a' }, PV]) {   // 뒤의 것 = 표지를 모르는 옛 서버
      const [late, arrive] = held(); const h = await open('', { rows: late, preview }); expect(input(h).disabled).toBe(true); expect(ackBoxOf(h).props.title).toMatch(/목록을 읽는 중/); expect(locked(h, S)).toBe(true);
      arrive(A); await h.settle(); expect(input(h).disabled).toBe(false); expect(ackBoxOf(h).props.title).toBe(undefined); expect(h.text).not.toContain(MOVED); tick(h); expect(locked(h, S)).toBe(false);
      world.get[TG] = later; h.act(() => btn(h, /^목록 새로고침$/).props.onClick()); await h.settle(); expect(input(h).disabled).toBe(false); expect(checked(h)).toBe(true);   // 보던 목록이 있으면 다시 읽는 동안에도 잠그지 않는다
    }
    const bad = await open('mark-a', { rows: new Error('잠시 뒤') }); expect(input(bad).disabled).toBe(false); tick(bad); expect(locked(bad, S)).toBe(false);
  });
  it('물을지는 서버의 표지가 정한다 — 빈 표지면 묻지 않고, 표지가 있으면 목록에 아직 없어도 묻는다(대수를 지어내지 않는다)', async () => {
    const hintOf = (h) => plain(named(h.tree, 'Note').find((n) => /지금 단계:/.test(plain(n))));
    const q = await open(''); expect(ackBoxOf(q)).toBe(undefined); expect(locked(q, S)).toBe(false);
    const wide = await open('', { rows: new Error('잠시 뒤') }); expect(ackBoxOf(wide)).toBe(undefined); expect(hintOf(wide)).toMatch(/^⑤ 다음 단계를 시작할 수 있습니다/); expect(hintOf(wide)).not.toContain('살펴보세요');   // 목록을 못 읽어도 회차 전체의 넓은 수로 묻지 않는다(위 안내 줄도) — 서버가 없다고 했다
    const z = await panel(opFull(), { preview: { ...PV, ackDigest: 'mark-a' } }); expect(plain(ackBoxOf(z))).toBe('회차 메모와 서버별 사유를 살펴봤고, 그대로 다음 단계로 넘어갑니다.'); expect(locked(z, S)).toBe(true); tick(z); expect(locked(z, S)).toBe(false);
    expect(ackBoxOf(await open('mark-a', { preview: { ...PV, count: 0, ackDigest: 'mark-a' } }))).toBe(undefined);   // 넣을 서버가 없으면 묻지 않는다
  });
  it('서버가 확인하라고 거절하면서 빈 표지를 주어도(약속 밖) 확인 칸이 나온다 — 표시할 길이 없이 되풀이 거절되지 않는다', async () => {
    const h = await open(''); expect(ackBoxOf(h)).toBe(undefined); world.reply[W] = { ok: false, needAck: true, attention: 2, unknown: 0, trip: '', ackDigest: '', reason: '확인한 뒤 넘어가세요' }; await press(h, S);
    expect(plain(ackBoxOf(h))).toMatch(/확인이 필요한 서버가 2대/); expect(locked(h, S)).toBe(true); tick(h); typeOtp(h, '123456'); world.reply[W] = { ok: true, wave: 1, count: 4 }; await press(h, S); expect(world.posts.at(-1).body).toMatchObject({ ackAttention: true, ackDigest: '' });
  });
  it('표지를 모르는 서버(옛 서버)에서도 막히지 않는다 — 본문에 싣지 않고, 다른 서버로 바뀐 것은 목록으로 안다', async () => {
    const h = await panel(opAt(0), { rows: A }); expect(locked(h, S)).toBe(true); tick(h); world.get[TG] = { ok: true, rows: B }; await repoll(h, opAt(1)); expect(checked(h)).toBe(false); expect(h.text).toContain(MOVED);
    tick(h); await press(h, S); expect(JSON.parse(JSON.stringify(world.posts.at(-1).body))).toEqual({ otp: '123456', ackAttention: true, seen: SEEN });
    // 차단기를 까닭으로 되물으면(대수는 같다) 회차를 다시 읽기 전이라도 표시를 푼다 · 시작한 뒤에는 되물은 수를 쓰지 않는다(요약의 수가 같아도)
    const z = await panel(opAt(0), { rows: A }); tick(z); world.reply[W] = { ok: false, needAck: true, attention: 1, unknown: 0, trip: 'rate', reason: '확인' }; await press(z, S); expect(plain(ackBoxOf(z))).toMatch(/^차단기가 이 회차를 멈췄습니다\. 앞 단계에 확인이 필요한 서버가 1대/); expect(checked(z)).toBe(false); expect(z.text).toContain(MOVED);
    typeOtp(z, '123456'); tick(z); world.reply[W] = { ok: false, needAck: true, attention: 3, unknown: 0, reason: '확인' }; await press(z, S); expect(plain(ackBoxOf(z))).toMatch(/서버가 3대/); typeOtp(z, '123456'); tick(z); world.reply[W] = { ok: true, wave: 1, count: 4 }; world.get[TG] = { ok: true, rows: B }; await press(z, S); await repoll(z, opAt(1)); expect(plain(ackBoxOf(z))).toMatch(/^앞 단계에 확인이 필요한 서버가 1대/);
    const s = (rows) => T.ackSeen(opAt(1), rows, ATT); expect(s(B)).not.toBe(s(A)); const TWO = [...B, at('c', 1)]; expect(s(TWO)).toBe(s([...TWO].reverse())); expect(s(TWO)).not.toBe(s(B)); expect(s([at('a', 0, 'sent')])).not.toBe(''); expect(s([at('b', 1, 'failed')])).not.toBe(s([at('b', 1)])); expect(s([at('a', 0), row('p'), at('c', 1, 'changed')])).toBe(''); expect(s(null)).toBe('');
  });
  it('다른 사람이 서버를 정리하면(회차의 갱신 시각 · 대기 수는 그대로) 표지를 다시 읽는다', async () => {
    const h = await open(); const n = () => world.gets.filter((g) => g.path === PVW).length; const was = n(); await repoll(h, opAt(0)); expect(n()).toBe(was);
    await repoll(h, opAt(0, { summary: sum({ pending: 4, changed: 2, failed: 1 }) })); expect(n()).toBe(was + 1);
  });
});

/* ══ 3차 YE-5 — 열린 회차는 상한에 잘리지 않는다 ══ */

describe('YE-5 회차 목록의 상한', () => {
  const id = (k) => `c${String(k).padStart(2, '0')}`; const shut = (n) => Array.from({ length: n }, (_, k) => opRow(id(k + 1), { status: k % 3 ? 'done' : 'cancelled', createdAt: T0 - k - 1 }));
  const old = ['old-x', 'old-y'].map((k, i) => opRow(k, { createdAt: T0 - 5000 - i, status: i ? 'paused' : 'idle' })); const OPS = [opRow('new', { createdAt: T0 }), ...shut(56), ...old];   // 서버의 차례(만든 때 내림차순) — 오래된 열린 회차가 맨 뒤다
  /** 회차 목록과 **실제 표 부품**을 함께 돌린다 — 정렬은 표 안에서 일어나고, 표가 알린 차례로 화면이 다시 그려진다. */
  const both = (ops) => {
    const h = mount(PwRun, { status: statusOf(ops), go() {} }); const el = () => named(h.tree, 'STable')[0]; const t = mount(el().type, el().props); const sync = () => { for (let k = 0; k < 3; k += 1) { h.act(() => {}); t.props(el().props); } }; sync();
    return { h, sort(re) { t.act(() => all(t.tree, (e) => e.type === 'th' && re.test(plain(e)))[0].props.onClick({})); sync(); }, give(next) { h.props({ status: statusOf(next) }); sync(); },
      ids: () => all(t.tree, (e) => e.type === 'tr' && !!e.key && all(e, (x) => x.type === 'td').length > 0).filter((e) => e.props.style?.display !== 'none').map((e) => e.props['data-rowid'] ?? String(e.key).replace(/^\.\$/, '')), says: () => named(h.tree, 'Note').map((n) => plain(n)).filter((x) => /보입니다/.test(x)) };
  };
  const NOTE = '닫힌 회차(취소 포함)는 지금 순서의 앞 50개만 보입니다. 열린 회차와 확인할 서버가 남은 회차는 모두 보입니다.';   // 몇 개가 가려졌는지는 말하지 않는다 — 서버도 오래된 닫힌 회차를 잘라서 준다

  it('열린 회차가 늘 맨 위에 있고, 닫힌 회차만 앞 50개로 자른다 — 문구도 그대로 말한다', () => {
    const l = both(OPS); expect(l.ids()).toEqual(['new', 'old-x', 'old-y', ...shut(50).map((o) => o.id)]); expect(l.says()).toEqual([NOTE]); expect(panelOf(l.h).props.id).toBe('new');
  });
  it('제목을 누르면 그 정렬을 따르되 열린 회차는 잘리지 않는다 — 닫힌 회차는 그 정렬의 앞 50개다', () => {
    const l = both(OPS); l.sort(/^만든 시각/);   // 오래된 것부터
    expect(l.ids()).toEqual(['old-y', 'old-x', ...Array.from({ length: 50 }, (_, k) => id(56 - k)), 'new']); expect(l.says()).toEqual([NOTE]);
    l.sort(/^만든 시각/); expect(l.ids()).toEqual(['new', ...shut(50).map((o) => o.id), 'old-x', 'old-y']); l.sort(/^만든 시각/); expect(l.ids().slice(0, 3)).toEqual(['new', 'old-x', 'old-y']);   // 새것부터 → 정렬 해제
    l.sort(/^작전 · 회차/); const s = l.ids(); expect(s).toHaveLength(53); expect(s.filter((x) => !/^c/.test(x))).toEqual(['new', 'old-x', 'old-y']); expect(s.slice(0, 50)).toEqual(shut(50).map((o) => o.id));
  });
  it('닫힌 회차가 50개까지면 모두 보이고 아무 말도 하지 않는다 — 열린 회차가 50개를 넘어도 모두 보인다', () => {
    const l = both(shut(50)); expect(l.ids()).toHaveLength(50); expect(l.says()).toEqual([]); const many = Array.from({ length: 70 }, (_, k) => opRow(`o${k}`)); const m = both([...many, ...shut(50)]); expect(m.ids()).toHaveLength(120); expect(m.says()).toEqual([]);
  });
  it('닫힌 회차라도 확인할 서버(결과 모름 · 확인 필요)가 남았으면 잘리지 않는다 — 서버도 그런 회차는 목록에서 빼지 않는다', () => {
    for (const st of ['sent', 'verify-pending', 'check', 'reverted']) { const l = both([...shut(56), opRow('left', { status: 'done', createdAt: T0 - 9000, summary: sum({ changed: 8, [st]: 1 }) })]); expect(l.ids(), st).toEqual([...shut(50).map((o) => o.id), 'left']); expect(l.says(), st).toEqual([NOTE]); }
    // 거절된 서버 · 닿지 못한 서버만 남은 닫힌 회차는 그 회차에서 더 할 것이 없다 — 다른 닫힌 회차와 같이 자른다
    const done = both([...shut(56), opRow('left', { status: 'done', createdAt: T0 - 9000, summary: sum({ changed: 8, failed: 1, mismatch: 1, unreachable: 1, excluded: 1 }) })]); expect(done.ids()).not.toContain('left');
    // 앞 50개에 드는 것은 그대로 센다 · 가려지는 회차가 없으면 말하지 않는다
    const mid = both([opRow('left', { status: 'done', createdAt: T0, summary: sum({ check: 1 }) }), ...shut(56)]); expect(mid.ids()).toEqual(['left', ...shut(49).map((o) => o.id)]); const all51 = both([...shut(50), opRow('left', { status: 'done', createdAt: T0 - 9000, summary: sum({ check: 1 }) })]); expect(all51.ids()).toHaveLength(51); expect(all51.says()).toEqual([]);
  });
  it('보던 사이 회차가 닫히거나 새로 만들어져도 같은 규칙이다', () => {
    const l = both(OPS); l.give(OPS.map((o) => (o.id === 'old-y' ? { ...o, status: 'done' } : o))); expect(l.ids()).toEqual(['new', 'old-x', ...shut(50).map((o) => o.id)]); expect(l.says()).toEqual([NOTE]);
    l.sort(/^만든 시각/); expect(l.ids().slice(0, 2)).toEqual(['old-y', 'old-x']); l.give([opRow('newer', { createdAt: T0 + 9 }), ...OPS]); expect(l.ids()).toHaveLength(54); expect(l.ids().slice(-2)).toEqual(['new', 'newer']);
  });
});

/* ══ 4차 4C-1 — 화면이 누르라고 한 단추는 눌려야 한다 ══ */

describe('4C-1 재검증할 서버의 수', () => {
  const RE = /^변경된 서버 재검증$/; const none = sum({ pending: 5, failed: 1 });
  it('서버가 준 수(op.verify.again)로 단추를 열고 잠근다 — ‘변경됨’ 이 0대여도 일부 계정만 바뀐 서버 · 저장하지 못한 서버가 있으면 누를 수 있다 · 열린 회차와 닫은 회차가 같다', async () => {
    for (const status of ['idle', 'done']) {
      const open = await panel(opFull({ status, summary: none, verify: { ready: 0, waiting: 0, again: 1 } })); expect(locked(open, RE), status).toBe(false); world.reply[`${P}/verify`] = { ok: true, started: 1, waiting: 2 }; await press(open, RE); expect(world.posts.at(-1).body).toMatchObject({ re: true }); expect(open.text).toContain('1대를 재검증합니다. 나머지 2대는 시도 창이 지난 뒤 다시 확인할 수 있습니다.');
      const shut = await panel(opFull({ status, summary: none, verify: { ready: 0, waiting: 0, again: 0 } })); expect(locked(shut, RE), status).toBe(true); expect(btn(shut, RE).props.title).toBe('재검증할 서버가 없습니다');
    }
    const run = await panel(opFull({ status: 'done', running: true, summary: none, verify: { ready: 0, waiting: 0, again: 3 } })); expect(locked(run, RE)).toBe(true); expect(btn(run, RE).props.title).toBe('이 회차가 도는 중입니다');
  });
  it('그 칸을 주지 않는 서버(앞 판)면 변경된 서버의 수로 센다 — 값이 이상하면 0대로 본다', () => {
    expect(T.recheckLeft({ summary: sum({ changed: 3 }) })).toBe(3); expect(T.recheckLeft({ summary: sum({ changed: 3 }), verify: { ready: 0 } })).toBe(3); expect(T.recheckLeft({ summary: sum({ changed: 3 }), verify: { again: null } })).toBe(3);
    expect(T.recheckLeft({ summary: sum({ changed: 3 }), verify: { again: 5 } })).toBe(5); expect(T.recheckLeft({ summary: sum({ changed: 3 }), verify: { again: 0 } })).toBe(0); expect(T.recheckLeft({ verify: { again: -1 } })).toBe(0); expect(T.recheckLeft(null)).toBe(0); expect(T.recheckLeft({})).toBe(0);
  });
});

/* ══ 3차 YC-9 — 시작한 대수는 실제로 보낸 대수다 ══ */

describe('YC-9 점검 · 검증을 시작한 뒤의 결과 줄', () => {
  const STUCK = '2대는 실행할 곳을 정하지 못해 보내지 않았습니다'; const OP = opFull({ summary: sum({ pending: 4, changed: 2, sent: 3 }), waiting: { precheck: 3, plan: 0, ready: 1 }, verify: { ready: 3, waiting: 0 } }); const ROWS = [row('n1', { prechecked: false }), row('n2', { prechecked: false })];
  const go = async (path, re, r, { pick = false, rows = ROWS } = {}) => { const h = await panel(OP, { rows }); if (pick) h.act(() => boxesIn(h).find((b) => /^srv-n1 선택$/.test(b.props['aria-label'] || '')).props.onChange()); world.reply[`${P}/${path}`] = { ok: true, ...r }; await press(h, re); const m = named(h.tree, 'ActMsg').map((e) => e.props.msg).find(Boolean); return [m.ok, m.text]; };
  const CHECK = ['precheck', /^점검 안 한 서버 점검$/]; const ONE = ['precheck', /^고른 1대만$/]; const VERIFY = ['verify', /^결과 모르는 서버 검증$/]; const AGAIN = ['verify', /^변경된 서버 재검증$/];
  it('실행할 곳을 정하지 못해 보내지 않은 서버가 있으면 그 수를 이어 적는다', async () => {
    expect(await go(...CHECK, { started: 5, stuck: 2 })).toEqual([true, `5대의 사전 점검을 시작했습니다 · ${STUCK}.`]); expect(await go(...ONE, { started: 1, stuck: 2 }, { pick: true })).toEqual([true, `1대의 사전 점검을 시작했습니다 · ${STUCK}.`]);
    expect(await go(...VERIFY, { started: 1, stuck: 2, waiting: 4 })).toEqual([true, `1대를 검증합니다(다시 보내지 않음) · ${STUCK}. 나머지 4대는 시도 창이 지난 뒤 다시 확인할 수 있습니다.`]); expect(await go(...AGAIN, { started: 9, stuck: 1200 })).toEqual([true, `9대를 재검증합니다 · ${STUCK.replace('2', '1,200')}.`]);
  });
  it('그런 서버가 없거나(0) 그 칸을 모르는 서버면 말하지 않는다', async () => {
    for (const r of [{ stuck: 0 }, {}]) { expect(await go(...CHECK, { started: 5, ...r })).toEqual([true, '5대의 사전 점검을 시작했습니다.']); expect(await go(...VERIFY, { started: 3, ...r })).toEqual([true, '3대를 검증합니다(다시 보내지 않음).']); expect(await go(...AGAIN, { started: 2, ...r })).toEqual([true, '2대를 재검증합니다.']); }
  });
  it('한 대도 보내지 못했으면 시작했다고도, 성공(초록)으로도 말하지 않는다', async () => {
    for (const b of [CHECK, VERIFY, AGAIN]) expect(await go(...b, { started: 0, stuck: 2 }), b[0]).toEqual([false, `보낸 서버가 없습니다 — ${STUCK}.`]);
    expect(await go('retry', /다시 대기로$/, { reset: 1 }, { pick: true, rows: [row('n1', { state: 'failed', rawState: 'failed', wave: 0 })] })).toEqual([true, '1대를 다시 대기로 돌렸습니다.']);   // 시작한 대수를 주지 않는 동작의 성공은 그대로다
  });
});

/* ══ 5차 반증 H-3 · H-6 — 맨 위 한 줄이 바로 아래 상자와 다른 말을 하지 않는다 ══ */

describe('맨 위 안내와 아래 상자', () => {
  const Z = { precheck: 0, plan: 0, ready: 0 }; const topOf = (h) => plain(named(h.tree, 'Note').find((n) => /지금 단계:/.test(plain(n)))); const DONE = '모든 서버를 처리했습니다 — 회차를 닫으세요.';
  // 서버 `unsaved.unsavedSummary` 의 꼴 — 줄은 그 서버의 문장이다(여기서는 앞부분만)
  const un = (o = {}) => { const c = { again: 0, edge: 0, back: 0, hand: 0, unread: 0, hold: 0, toSave: 0, ...o }; const lines = ['저장된 비밀번호 안내']; return { ...c, lines, text: lines[0], left: c.toSave + c.hand }; };
  const SAVE = '바꾼 비밀번호가 포탈에 저장돼 있지 않은 서버가 1대 있습니다 — 까닭을 고친 뒤 ⑥ 의 ‘변경된 서버 재검증’ 을 누르세요.'; const HAND = '저장된 비밀번호를 직접 확인할 서버가 2대 있습니다 — 회차를 닫기 전에 아래 안내대로 맞는 값을 직접 넣으세요.'; const LOOK = '모든 서버를 처리했습니다 — 아래 안내를 확인한 뒤 회차를 닫으세요.';

  it('H-3 저장하지 못한 서버가 남아 있으면 닫으라고 하지 않고 재검증을 누르라고 한다 — 그 단추가 실제로 열려 있다', async () => {
    const h = await panel(opFull({ status: 'paused', note: '포탈에 저장할 수 없어 멈췄습니다', summary: sum({ changed: 3 }), waiting: Z, verify: { ready: 0, waiting: 0, moving: 0, again: 3 }, unsaved: un({ again: 1, toSave: 1 }) }));
    expect(topOf(h)).toContain(`멈춘 회차입니다 — 아래 사유를 먼저 확인하세요. ${SAVE}`); expect(topOf(h)).not.toMatch(/닫으세요|처리했습니다/); expect(locked(h, /^변경된 서버 재검증$/)).toBe(false); expect(all(h.tree, (e) => e.props['data-pw-unsaved'] === '')).toHaveLength(1);
    for (const o of [{ edge: 1 }, { back: 1 }]) expect(hint({ summary: sum({ changed: 3 }), waiting: Z, unsaved: un({ ...o, toSave: 1 }) }), JSON.stringify(o)).toBe(SAVE);
    expect(hint({ summary: sum({ changed: 1200 }), waiting: Z, unsaved: un({ again: 1200, toSave: 1200 }) })).toContain('서버가 1,200대 있습니다');
  });
  it('H-3 직접 확인할 서버 · 읽지 못한 서버 · 같은 서버인지 모르는 항목 · 확인 자체를 못 함 — 상자를 보라고 한 뒤에 닫으라고 한다 · 그런 것이 없으면 지금 문구다', () => {
    const at = (unsaved, o = {}) => hint({ summary: sum({ changed: 3 }), waiting: Z, unsaved, ...o }); const none = un(); none.lines = []; none.text = '';
    expect(at(un({ hand: 2 }))).toBe(HAND); expect(at(un({ again: 1, hand: 2, toSave: 1 }))).toBe(`${SAVE} ${HAND}`);
    for (const u of [un({ unread: 2 }), un({ hold: 1 }), { left: null, text: '바뀐 비밀번호가 포탈에 저장됐는지 확인하지 못했습니다(내부 오류).' }]) expect(at(u), JSON.stringify(u)).toBe(LOOK);
    for (const u of [none, undefined, null]) expect(at(u)).toBe(DONE);
    expect(at(un({ hold: 1 }), { summary: sum({ changed: 3, excluded: 2 }) })).toBe('모든 서버를 처리했습니다(제외 2대는 바꾸지 않았습니다) — 아래 안내를 확인한 뒤 회차를 닫으세요.');
  });
  it('H-3 저장된 비밀번호의 일은 다른 남은 일보다 앞에 적는다(그대로 두면 수집 로그인이 거부된다) · 먼저 할 검증 · 이어 할 단계가 있으면 그 말이 먼저인 것은 그대로다 · 닫힌 회차는 아래 상자가 말한다', () => {
    const u = un({ again: 1, hand: 2, toSave: 1 });
    expect(hint({ summary: sum({ changed: 3, failed: 1, check: 1 }), waiting: Z, unsaved: u })).toMatch(new RegExp(`^${SAVE} ${HAND} 바뀌지 않은 서버 1대.*확인 필요 서버가 1대`));
    expect(hint({ summary: sum({ changed: 3, sent: 1 }), waiting: Z, unsaved: u })).toMatch(/^결과를 모르는 서버가 1대/); expect(hint({ summary: sum({ changed: 3, pending: 4 }), waiting: { ...Z, ready: 4 }, unsaved: u })).toMatch(/^⑤ 다음 단계를 시작할 수 있습니다/);
    for (const status of ['done', 'cancelled']) expect(hint({ status, summary: sum({ changed: 3 }), waiting: Z, unsaved: u })).toMatch(/^(닫은|취소한) 회차입니다\.$/);
  });

  const held = { n: 0, accounts: 0, names: [], stopped: 0, refusedN: 0, heldN: 2, heldText: '2대 — 저장소를 읽지 못했습니다.', edgeN: 0, edgeSame: 0, hubSame: 0, unsureN: 0, waitN: 0, mode: 'split' };
  const W4 = { ...Z, ready: 4 }; const PILOT = { wave: -1, phase: 'planned', summary: sum({ pending: 4 }), waiting: W4 }; const NO = '지금 시작할 수 없습니다 — 공통 계정을 쓰는 서버의 비밀번호를 나눌 수 없습니다(그 상자의 안내를 보세요).';

  it('H-6 공통 계정을 나눌 수 없어 시작이 잠기면 맨 위도 지금은 시작할 수 없다고 한다 — 시작할 수 있는 대수를 말하지 않고, 풀리면 지금 문구로 돌아온다', async () => {
    for (const mode of ['split', 'ask']) {
      const h = await panel(opFull(PILOT), { preview: { ...PV, wave: 0, count: 4, shared: { ...held, mode } } });
      expect(topOf(h), mode).toBe(`④ 시험 변경은 ${NO} 지금 단계: 시험 변경`); expect(locked(h, /^시험 변경 시작$/)).toBe(true); expect(btn(h, /^시험 변경 시작$/).props.title).toMatch(/나눌 수 없어 시작할 수 없습니다/);
      world.get[`${P}/wave-preview`] = { ...PV, wave: 0, count: 4, shared: { ...held, heldN: 0, heldText: '', n: 2, accounts: 1, names: ['법인 공통'], mode } }; await press(h, /^다시 확인$/); expect(topOf(h), mode).toMatch(/^④ 시험 변경을 시작하세요\(준비된 4대\)/); expect(locked(h, /시험 변경 시작$/)).toBe(false); h.unmount();
    }
  });
  it('H-6 멈춘 회차 · 여러 할 일 · 결과 모름 · 허용 시간 밖이 함께여도 시작할 수 있다고 하지 않는다 — 나눌 수 있는 · 나누지 않는 회차의 문구는 그대로다', () => {
    const at = (o, shared = held, more = {}) => T.nextHint(opFull({ summary: sum({ changed: 2, pending: 4 }), waiting: W4, ...o }), { shared, ...more }); const S = /시작하세요|시작할 수 있|넘어갈 수 있/;
    expect(at({})).toBe(`⑤ 다음 단계는 ${NO}`); expect(at({ status: 'paused', note: '차단기' })).toBe(`멈춘 회차입니다 — 아래 사유를 먼저 확인하세요. ⑤ 다음 단계는 ${NO}`); expect(at({ status: 'paused', note: '' })).toBe(`멈춘 회차입니다. ⑤ 다음 단계는 ${NO}`);
    expect(at({ waiting: { precheck: 1, plan: 2, ready: 4 } })).toBe('대기 서버가 남았습니다 — 점검 전 1대 → ② 사전 점검 · 새 값 없는 2대 → ③ 새 값 만들기 · 준비된 4대 → ⑤ 다음 단계(지금은 시작할 수 없음).');
    expect(at({ summary: sum({ changed: 2, pending: 4, sent: 1 }) })).toMatch(/^결과를 모르는 서버가 1대/); expect(at({ summary: sum({ changed: 2, pending: 4, sent: 1 }) })).not.toMatch(S); expect(at({ summary: sum({ changed: 2, pending: 4, sent: 1 }), verify: { ready: 0, waiting: 1 } })).not.toMatch(S);
    const all4 = { n: 4, all: true, never: false, corps: [] }; expect(at({}, held, { held: { outside: all4, none: true } })).toBe(`⑤ 다음 단계는 ${NO}`);
    for (const sh of [{ ...held, heldN: 0 }, { ...held, heldN: 0, n: 2 }, { ...held, heldN: 0, n: 2, mode: 'ask' }, { ...held, n: 2, mode: 'single' }, { ...held, n: 2, mode: 'nosync' }, { ...held, heldN: 0, edgeN: 3, mode: 'ask' }]) expect(at({}, sh), JSON.stringify(sh)).toBe(at({}, null));
    expect(at({}, null)).toMatch(/^⑤ 다음 단계를 시작할 수 있습니다\(준비된 4대\)/);
  });
  it('암호화 키가 준비되지 않아 ③ · ④ · ⑤ 단추가 잠기면 맨 위도 그것을 누르라고 하지 않는다 — 점검은 그대로 하라고 한다', async () => {
    const KEY = '암호화 키가 준비되지 않았습니다(맨 위 안내).'; const bad = { status: { key: { ok: false, reason: '암호화 키 파일을 읽지 못했습니다' } } }; const show = async (o, st = bad) => { const h = await panel(opFull(o), { ...st, preview: { ...PV, wave: 0, count: 4 } }); const t = topOf(h).replace(/ 지금 단계:.*/, ''); h.unmount(); return t; };
    expect(await show(PILOT)).toBe(`④ 시험 변경은 지금 시작할 수 없습니다 — ${KEY}`); expect(await show({ ...PILOT, phase: 'prechecked', waiting: { ...Z, plan: 4 } })).toBe(`③ 새 값은 지금 만들 수 없습니다 — ${KEY}`);
    expect(await show({ waiting: { precheck: 1, plan: 2, ready: 1 }, summary: sum({ pending: 4, changed: 2 }) })).toBe('대기 서버가 남았습니다 — 점검 전 1대 → ② 사전 점검 · 새 값 없는 2대 → ③ 새 값 만들기(지금은 만들 수 없음) · 준비된 1대 → ⑤ 다음 단계(지금은 시작할 수 없음).');
    expect(await show({ ...PILOT, phase: 'created', waiting: { ...Z, precheck: 4 } })).toMatch(/^② 사전 점검을 돌리세요\(점검 전 4대\)/); expect(await show({ waiting: Z, summary: sum({ changed: 6 }) })).toBe(DONE);
    for (const key of [undefined, { ok: null }, { ok: true }]) expect(await show(PILOT, { status: { key } })).toMatch(/^④ 시험 변경을 시작하세요/);   // 키 상태를 받지 못한 것은 키 문제가 아니다
    expect(T.nextHint(opFull(PILOT), { noKey: true, shared: held })).toBe(`④ 시험 변경은 지금 시작할 수 없습니다 — ${KEY}`);   // 단추가 잠긴 까닭과 같은 차례
  });
  it('승인할 다른 설정 소유자가 없어 상자가 ‘이대로는 시작할 수 없습니다’ 라고 하는 단계를 맨 위가 시작할 수 있다고 하지 않는다 — 승인이 필요 없는 단계 · 승인할 사람이 있으면 지금 문구다', async () => {
    const show = async (preview, status, o = {}) => { const h = await panel(opFull({ wave: 2, summary: sum({ changed: 8, pending: 4 }), waiting: W4, ...o }), { status, preview: { ...PV, wave: 3, isLast: true, ...preview } }); const r = [topOf(h).replace(/ 지금 단계:.*/, ''), /이대로는 2인 승인이 필요한 단계/.test(h.text)]; h.unmount(); return r; };
    const ALONE = '지금 시작할 수 없습니다 — 승인할 수 있는 다른 설정 소유자가 없습니다(그 상자의 안내를 보세요).';
    expect(await show({ needApproval: true }, { settingsApprovers: 0 })).toEqual([`⑤ 다음 단계는 ${ALONE}`, true]); expect(await show({ needApproval: true }, { settingsApprovers: 0 }, { status: 'paused', note: '' })).toEqual([`멈춘 회차입니다. ⑤ 다음 단계는 ${ALONE}`, true]);
    const can = /^⑤ 다음 단계를 시작할 수 있습니다\(준비된 4대\)/; for (const [pv, st] of [[{ needApproval: false }, { settingsApprovers: 0 }], [{ needApproval: true }, { settingsApprovers: 1 }], [{ needApproval: true }, { settingsApprovers: undefined }]]) expect((await show(pv, st))[0], JSON.stringify([pv, st])).toMatch(can);
  });
  it('다음 단계를 계산하지 못해 시작 단추가 아예 없는 동안 맨 위가 시작할 수 있다고 하지 않는다 — ‘목록 새로고침’ 으로 계산되면 지금 문구로 돌아온다', async () => {
    const WHY = '지금 시작할 수 없습니다 — 이번 단계를 계산하지 못했습니다(그 상자의 안내를 보세요).'; const said = (h) => topOf(h).replace(/ 지금 단계:.*/, '');
    for (const [o, want, back] of [[PILOT, `④ 시험 변경은 ${WHY}`, /^④ 시험 변경을 시작하세요\(준비된 4대\)/], [{ summary: sum({ pending: 4, changed: 2 }), waiting: W4 }, `⑤ 다음 단계는 ${WHY}`, /^⑤ 다음 단계를 시작할 수 있습니다\(준비된 4대\)/], [{ status: 'paused', note: '차단기', summary: sum({ pending: 4, changed: 2 }), waiting: W4 }, `멈춘 회차입니다 — 아래 사유를 먼저 확인하세요. ⑤ 다음 단계는 ${WHY}`, /^멈춘 회차입니다 — 아래 사유를 확인한 뒤 이어서 시작하세요\.$/]]) {
      const h = await panel(opFull(o), { preview: new Error('저장소가 잠겨 있습니다') }); expect(said(h)).toBe(want); expect(btns(h, /시작$/)).toHaveLength(0); world.get[`${P}/wave-preview`] = { ...PV, wave: 0, count: 4 }; h.act(() => btn(h, /^목록 새로고침$/).props.onClick()); await h.settle(); expect(said(h)).toMatch(back); expect(btns(h, /시작$/)).toHaveLength(1); h.unmount();
    }
    const first = await panel(opFull(PILOT), { preview: () => new Promise(() => {}) }); expect(first.text).toContain('다음 단계를 계산하는 중'); expect(said(first), '첫 답을 기다리는 동안은 실패가 아니다').toMatch(/^④ 시험 변경을 시작하세요/); first.unmount();
  });
  it('설정 파일을 읽지 못하는 동안 — 맨 위 상자가 하지 않는다고 한 사전 점검 · 변경 · 승인을 누르라고 하지 않고, 그 단추를 까닭과 함께 잠근다 · 새 값 만들기 · 검증은 그대로다', async () => {
    const bad = { status: { settingsError: { kind: 'corrupt', reason: '설정 파일이 손상돼 읽지 못했습니다. 그때까지 회차 만들기 · 사전 점검 · 변경은 시작하지 않습니다.' } } }; const SET = '설정 파일을 읽지 못했습니다(맨 위 안내).'; const WHY = /설정 파일을 읽지 못해/;
    const show = async (o, st = bad) => { const h = await panel(opFull(o), { ...st, preview: { ...PV, wave: 0, count: 4 } }); return [h, topOf(h).replace(/ 지금 단계:.*/, '')]; };
    let [h, t] = await show({ ...PILOT, phase: 'created', waiting: { ...Z, precheck: 4 } }, { ...bad, rows: [row('a', { prechecked: false })] }); expect(t).toBe(`② 사전 점검은 지금 돌릴 수 없습니다 — ${SET}`);
    h.act(() => all(h.tree, (e) => e.type === 'input' && e.props['aria-label'] === 'srv-a 선택')[0].props.onChange()); for (const re of [/^점검 안 한 서버 점검$/, /^고른 1대만$/]) expect(btn(h, re).props, String(re)).toMatchObject({ disabled: true, title: expect.stringMatching(WHY) }); h.unmount();
    [h, t] = await show(PILOT); expect(t).toBe(`④ 시험 변경은 지금 시작할 수 없습니다 — ${SET}`); expect(btn(h, /^시험 변경 시작$/).props).toMatchObject({ disabled: true, title: expect.stringMatching(WHY) }); h.unmount();
    [h, t] = await show({ ...PILOT, phase: 'prechecked', waiting: { ...Z, plan: 4 } }); expect(t).toMatch(/^③ 새 값을 만드세요\(새 값 없는 4대\)/); expect(btn(h, /^새 값 만들기$/).props.title || '').not.toMatch(WHY); h.unmount();
    [h, t] = await show({ waiting: { precheck: 1, plan: 2, ready: 1 }, summary: sum({ pending: 4, changed: 2 }), verify: { ready: 0, waiting: 0, moving: 0, again: 2 } }); expect(t).toBe('대기 서버가 남았습니다 — 점검 전 1대 → ② 사전 점검(지금은 돌릴 수 없음) · 새 값 없는 2대 → ③ 새 값 만들기 · 준비된 1대 → ⑤ 다음 단계(지금은 시작할 수 없음).'); expect(locked(h, /^변경된 서버 재검증$/)).toBe(false); h.unmount();
    [h] = await show({ approval: { wave: 3, count: 3, requestedBy: 'op2', requestedAt: T0, approvedAt: null, digest: 'd' }, summary: sum({ pending: 4, changed: 2 }) }); expect(btn(h, /^승인하고 시작$/).props).toMatchObject({ disabled: true, title: expect.stringMatching(WHY) }); h.unmount();
    for (const st of [{}, { status: { settingsError: null } }]) { [h, t] = await show(PILOT, st); expect(t).toMatch(/^④ 시험 변경을 시작하세요/); expect(locked(h, /^시험 변경 시작$/)).toBe(false); h.unmount(); }
  });
});

/* ══ v3.141 5차(H-5 · H-10) — 닫을 때 · 닫은 뒤에 저장 계정에 실제로 하는 일만 말한다(판정은 서버가 준 칸 — `store` · `sharedRejudge` · `rejudgeNo`) ══ */

describe('닫을 때 · 닫은 뒤의 저장 계정 안내', () => {
  const notes = (tree) => named(tree, 'NoteBox').map(plain); const LAST = '닫은 회차는 다시 열 수 없습니다 — 남은 서버는 새 회차로 바꿉니다.';
  const dialog = async (re, body) => { world.get[`${P}/close-preview`] = body; const h = await panel(opFull({ wave: -1, phase: 'planned', summary: sum({ pending: 6 }) })); h.act(() => btn(h, re).props.onClick()); const el = named(h.tree, 'CloseConfirm')[0]; const c = mount(el.type, el.props); await c.settle(); return c; };
  it('H-5 닫기 확인 창 — 컨펌한 시안의 문장은 그대로이고, 이 회차가 실제로 하는 일을 뒤에 보탠다: 서버마다 다른 값이면 함께 쓰는 계정은 갱신하지 않는다 · 갱신을 끈 회차면 직접 고친다 · 저장하는 곳이 없는 종류 · 수를 읽지 못한 창에는 보태지 않는다 · 취소 창에는 그 줄이 없다', async () => {
    const DRAWN = '저장 계정 갱신은 같은 작전의 회차 전체에서 그 계정이 모두 검증됐을 때만 합니다.'; const say = Object.fromEntries(['single', 'each', 'off'].map((k) => [k, `${DRAWN} ${T.CLOSE_STORE[k]}`]));
    for (const [store, text] of Object.entries(say)) { const c = await dialog(/^회차 닫기…$/, { ok: true, changed: 4, store }); expect(notes(c.tree), store).toEqual([text, LAST]); c.unmount(); }
    for (const body of [{ ok: true, changed: 4, store: '' }, { ok: true, changed: 4 }]) { const c = await dialog(/^회차 닫기…$/, body); expect(notes(c.tree)).toEqual([DRAWN, LAST]); c.unmount(); }
    const x = await dialog(/^회차 취소…$/, { ok: true, sentChanges: 0, store: 'single' }); expect(notes(x.tree)).toEqual(['취소한 회차는 다시 열 수 없습니다.']); x.unmount();
    for (const t of Object.values(say)) expect(t).not.toMatch(/[`*]/);
  });
  it('H-10 닫은 회차 — 다시 판정으로 갱신될 수 있을 때만 단추를 둔다 · 아니면 그 자리에서 까닭을 말한다(종류 · 방식 · 갱신 끔)', async () => {
    const box = (h) => all(h.tree, (e) => e.props['data-pw-closed'] === '')[0]; const RE = /^공통 계정 다시 판정…$/; const none = (h) => all(h.tree, (e) => e.props['data-pw-rejudge-none'] !== undefined).map(plain); const op = (o) => opFull({ status: 'done', summary: sum({ changed: 6 }), sharedStore: true, ...o });
    const yes = await panel(op({ sharedRejudge: true, rejudgeNo: '' })); expect(btns(yes, RE)).toHaveLength(1); expect(none(yes)).toEqual([]); expect(plain(box(yes))).toContain('그 계정을 쓰는 서버가 모두 검증됐을 때만 갱신하고');
    for (const [rejudgeNo, text] of [['each', T.REJUDGE_NONE.each], ['off', T.REJUDGE_NONE.off], ['', '이 종류의 공통 계정은 회차를 닫을 때만 갱신합니다 — 닫은 뒤의 다시 판정으로는 갱신되지 않습니다.']]) { const h = await panel(op({ sharedRejudge: false, rejudgeNo })); expect(btns(h, RE), rejudgeNo).toEqual([]); expect(none(h)).toEqual([text]); expect(plain(box(h))).not.toMatch(/다시 판정할 수 있습니다/); }
    const no = await panel(op({ sharedStore: false, sharedRejudge: false, rejudgeNo: '' })); expect(btns(no, RE)).toEqual([]); expect(none(no)).toEqual([]); expect(plain(box(no))).toContain('이 종류의 회차는 포탈에 저장된 공통 계정이 없어 다시 판정할 것이 없습니다.');
    for (const t of Object.values(T.REJUDGE_NONE)) expect(t).not.toMatch(/[`*]/);
  });
});

/* ══ 3차 사소 — 정리 창의 상태 · 까닭 없이 잠긴 단추 ══ */

describe('정리 창 · 닫힌 회차의 단추', () => {
  const DONE = (o) => opFull({ status: 'done', summary: sum({ changed: 4, sent: 1 }), verify: { ready: 1, waiting: 0 }, ...o }); const list = (rows) => { world.get[`${P}/targets`] = { ok: true, rows }; };
  it('정리 창을 연 사이 그 서버의 상태가 바뀌면 창도 지금 상태를 보인다 — 목록에서 찾지 못하면 연 때의 것을 둔다', async () => {
    const h = await panel(DONE(), { rows: [row('s', { state: 'sent', rawState: 'sent' })] }); h.act(() => btns(h, /^미변경으로…$/)[0].props.onClick()); const w = () => named(h.tree, 'ResolveConfirm')[0].props.row; expect(w().state).toBe('sent');
    list([row('c'), row('s', { state: 'changed', rawState: 'changed' })]); await repoll(h, DONE({ updatedAt: 99, summary: sum({ changed: 5 }) })); expect(w()).toMatchObject({ key: 's', state: 'changed' });   // 다른 사람이 검증했다
    list([row('c')]); await repoll(h, DONE({ updatedAt: 100, summary: sum({ changed: 5 }) })); expect(w()).toMatchObject({ key: 's', state: 'sent' });
  });
  it('정리 창을 연 사이 정리할 것이 없어지면 체크를 거두고 실행을 잠그며 까닭을 말한다 — 다시 정리할 상태가 되면 그 사이 한 체크만 남는다', async () => {
    const h = await panel(DONE(), { rows: [row('s', { state: 'sent', rawState: 'sent' })] }); h.act(() => btns(h, /^미변경으로…$/)[0].props.onClick()); const el = named(h.tree, 'ResolveConfirm')[0]; const at = (state) => ({ ...el.props, row: { ...el.props.row, state, rawState: state } }); const m = mount(el.type, at('sent'));
    const look = () => { const c = all(m.tree, (e) => e.type === 'input' && e.props.type === 'checkbox')[0].props; return [c.checked, !!c.disabled, named(m.tree, 'ConfirmModal')[0].props.ready, all(m.tree, (e) => e.props['data-pw-resolve-gone'] !== undefined).length]; }; const check = (v) => { m.act(() => all(m.tree, (e) => e.type === 'input' && e.props.type === 'checkbox')[0].props.onChange({ target: { checked: v } })); };
    expect(look()).toEqual([false, false, false, 0]); check(true); expect(look()).toEqual([true, false, true, 0]);
    for (const s of ['changed', 'failed', 'unreachable', 'pending', 'excluded']) { m.props(at(s)); expect(look(), s).toEqual([false, true, false, 1]); } expect(m.text).toContain('창을 연 사이 이 서버의 상태가 달라졌습니다 — 위의 지금 상태에서는 정리할 것이 없습니다. 창을 닫으세요.');
    for (const s of ['check', 'sent']) { m.props(at(s)); expect(look(), s).toEqual([true, false, true, 0]); } check(false); expect(look()).toEqual([false, false, false, 0]);
  });
  it('닫힌 회차에서 재검증이 도는 동안 ‘공통 계정 다시 판정…’ 은 까닭을 말하며 잠긴다', async () => {
    const op = DONE({ summary: sum({ changed: 6 }), sharedStore: true, sharedRejudge: true }); const h = await panel(op); const b = () => { const p = btn(h, /^공통 계정 다시 판정…$/).props; return [p.disabled, p.title]; };
    expect(b()).toEqual([false, undefined]); await repoll(h, { ...op, running: { mode: 'verify', done: 0, total: 6 } }); expect(b()).toEqual([true, '이 회차가 도는 중입니다']);
  });
});

/* ══ 공통 계정 나누기(v3.130)와 맞물린 자리 — 두 갈래를 합치며 정한 규칙 ══ */

describe('공통 계정 안내와 승인 요청이 함께 있을 때', () => {
  const sh = (o = {}) => ({ n: 2, accounts: 1, names: ['법인 공통'], stopped: 0, refusedN: 0, heldN: 0, heldText: '', edgeN: 0, edgeSame: 0, hubSame: 0, unsureN: 0, waitN: 0, mode: 'ask', ...o });
  const AP = { wave: 1, count: 4, byCorp: [{ corp: 'vc-a', name: '서울', n: 4 }], corps: [], attention: 0, ackAttention: false, requestedBy: 'op2', requestedAt: T0, expiresAt: T0 + 1_800_000, expired: false, digest: 'd'.repeat(32), approvedBy: '', approvedAt: null };
  const APPROVE = /^승인하고 시작$/; const GAP = '요청 뒤 대상이 달라졌습니다'; const asks = (name) => world.gets.filter((g) => g.path === `${P}/${name}`).map((g) => g.params);
  const box = (h) => plain(all(h.tree, (e) => e.props['data-pw-approval'] === '')[0]); const told = (h) => ['data-pw-shared', 'data-pw-approval-shared'].map((k) => all(h.tree, (e) => e.props[k] !== undefined).map((e) => e.props[k]).join());   // [시작 상자, 승인 상자]

  it('‘나누고 … 시작’ 도 화면에서 본 단계 · 대수와 살펴본 표지를 싣고, OTP 를 넣기 전에는 잠겨 있다 · 나누지 않는 시작에는 나누기를 싣지 않는다', async () => {
    const h = await panel(opFull({ summary: sum({ pending: 4, changed: 1, check: 1 }) }), { preview: { ...PV, ackDigest: 'mark-a', shared: sh() }, rows: [row('a', { state: 'check', rawState: 'check', wave: 0 })], otp: '' }); const GO = /^나누고 1단계 시작$/;
    expect(btn(h, GO).props.title).toBe('살펴봤다는 칸에 먼저 표시하세요'); tick(h); expect([locked(h, GO), btn(h, GO).props.title]).toEqual([true, C.OTP_NEED]); typeOtp(h, '123456'); await press(h, GO);
    expect(world.posts.at(-1)).toEqual({ path: `${P}/wave`, body: { otp: '123456', ackAttention: true, ackDigest: 'mark-a', seen: SEEN, splitShared: true } });
    for (const mode of ['split', 'single', 'nosync']) { const p = await panel(opFull(), { preview: { ...PV, shared: sh({ mode }) } }); await press(p, /^1단계 시작$/); expect(world.posts.at(-1).body, mode).toEqual({ otp: '123456', ackAttention: false, seen: SEEN }); p.unmount(); }
  });
  it('요청의 시한이 지나면 다음 단계만 다시 묻는다 — 무거운 목록은 다시 읽지 않는다 · 공통 계정은 이제 시작 상자가 말하고 승인 상자는 되풀이하지 않는다', async () => {
    const op = (o) => opFull({ approval: { ...AP, ...o } }); const h = await panel(op(), { preview: { ...PV, ackDigest: 'mark-a', shared: sh() } }); const n = () => [asks('targets').length, asks('wave-preview').length]; const [lists, looks] = n();
    expect(told(h)).toEqual(['', 'ask']); expect(btn(h, APPROVE).props.title).toMatch(/나누지 않는 요청입니다.*‘요청 취소’/); await repoll(h, op({ expired: true }));
    expect(n()).toEqual([lists, looks + 1]); expect(told(h)).toEqual(['ask', '']); expect(btn(h, APPROVE).props.title).toBe('시한이 지났습니다'); expect(btns(h, /^나누고 1단계 시작$/)).toHaveLength(1);
  });
  it('다른 요청으로 바뀌면 앞 요청의 ‘승인할 수 없는 까닭’ 을 새 요청에 붙이지 않는다 — 그 요청의 답이 올 때까지 확인하는 중이라고 한다', async () => {
    const h = await panel(opFull({ approval: AP }), { preview: { ...PV, approvalGap: GAP } }); expect(box(h)).toContain(GAP); expect(locked(h, APPROVE)).toBe(true);
    let give; world.get[`${P}/wave-preview`] = () => new Promise((r) => { give = r; }); await repoll(h, opFull({ updatedAt: 2, approval: { ...AP, requestedAt: T0 + 5, digest: 'e'.repeat(32) } }));
    expect(box(h)).not.toContain(GAP); expect(h.text).not.toContain('이제 승인할 수 없습니다'); expect(box(h)).toContain('공통 계정으로 접속하는 서버가 있는지 확인하는 중…'); expect(locked(h, APPROVE)).toBe(false);
    give({ ...PV, approvalGap: '', shared: sh({ mode: 'split' }) }); await h.settle(); expect(told(h)).toEqual(['', 'split']); expect(box(h)).not.toContain('확인하는 중');
  });
  it('요청한 범위로 묻는다 — 서버가 준 범위(빈 목록 = 전체)가 먼저고, 그 칸이 없는 판이면 법인별 수의 법인이다 · 다음 단계를 묻지 않는 때에는 확인하는 중이라고 하지 않는다', async () => {
    const asked = async (o) => { const h = await panel(opFull({ approval: { ...AP, ...o } })); h.unmount(); return asks('wave-preview').at(-1); };
    expect(await asked({})).toEqual({}); expect(await asked({ corps: ['vc-b', 'vc-a'] })).toEqual({ corps: '["vc-a","vc-b"]' }); expect(await asked({ corps: undefined })).toEqual({ corps: '["vc-a"]' });
    const n = asks('wave-preview').length; const h = await panel(opFull({ phase: 'prechecked', approval: AP })); expect(asks('wave-preview')).toHaveLength(n); expect(box(h)).toContain('승인 대기'); expect(box(h)).not.toContain('확인하는 중');
  });
  it('까닭만으로 거절됐을 때 — 승인은 요청도 답도 그대로라 다시 묻지 않고, 시작 · 점검은 다음 단계를 다시 계산한다(화면이 본 단계가 이미 지났을 수 있다)', async () => {
    const no = new HttpError('지금은 할 수 없습니다', { status: 409, body: { ok: false, reason: '지금은 할 수 없습니다' } });
    const again = async (op, path, re) => { const h = await panel(op); const n = asks('wave-preview').length; world.reply[`${P}/${path}`] = no; await press(h, re); expect(h.text).toContain('지금은 할 수 없습니다'); h.unmount(); return asks('wave-preview').length - n; };
    expect(await again(opFull({ approval: AP }), 'approve', APPROVE)).toBe(0); expect(await again(opFull(), 'wave', /^1단계 시작$/)).toBe(1); expect(await again(opFull(), 'precheck', /^점검 안 한 서버 점검$/)).toBe(1);
  });
});

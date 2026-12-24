/**
 * 키볼트 › 가져오기 화면(ImportPage · ImportsTab · KeyVaultSettings)의 동작 — 단계 3 점검에서 나온 결함(W-02~15 · V-02)의 회귀.
 * 서버 응답은 공통 설계 1절의 모양으로 만든 가짜다. 글과 판정은 importView.test.js 가 본다 — 여기서는 단추를 누르고 답을 돌려주며 화면이 무엇을 하는가를 본다.
 * 실행기는 secResidual1127BackupKey.test.jsx 의 작은 훅 실행기를 자식까지 펼치게 넓힌 것이다(node 환경 · DOM 없음 — 레이아웃은 Chromium 몫).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const H = vi.hoisted(() => {
  const H = { inst: null, api: {}, calls: [] };
  const same = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => Object.is(x, b[i]));
  const slot = (init) => { const c = H.inst; const i = c.i++; if (!(i in c.slots)) c.slots[i] = init(); return [c, i, c.slots[i]]; };
  H.hooks = {
    useState(init) { const [c, , s] = slot(() => ({ v: typeof init === 'function' ? init() : init })); if (!s.set) s.set = (u) => { const nv = typeof u === 'function' ? u(s.v) : u; if (Object.is(nv, s.v) || c.dead) return; s.v = nv; H.schedule(c.root); }; return [s.v, s.set]; },
    useRef(init) { return slot(() => ({ current: init }))[2]; },
    useMemo(fn, deps) { const s = slot(() => ({ fresh: true }))[2]; if (s.fresh || !deps || !same(deps, s.deps)) { s.v = fn(); s.deps = deps; s.fresh = false; } return s.v; },
    useCallback(fn, deps) { return H.hooks.useMemo(() => fn, deps); },
    useEffect(fn, deps) { const [c, , s] = slot(() => ({ fresh: true })); if (s.fresh || !deps || !same(deps, s.deps)) { s.fresh = false; s.deps = deps; c.root.pending.push({ s, fn }); } },
    useLayoutEffect(fn, deps) { return H.hooks.useEffect(fn, deps); },
    useContext(ctx) { return ctx?._currentValue; },
    useSyncExternalStore(subscribe, get) { const v = get(); const [, bump] = H.hooks.useState(0); H.hooks.useEffect(() => { if (!Object.is(get(), v)) bump((n) => n + 1); return subscribe(() => bump((n) => n + 1)); }, [subscribe]); return v; },
    useId() { return 'id'; },
  };
  H.schedule = (root) => { if (root.queued || root.dead) return; root.queued = true; queueMicrotask(() => { root.queued = false; H.render(root); }); };
  const clean = (s) => { if (typeof s?.cleanup === 'function') { const f = s.cleanup; s.cleanup = null; f(); } };
  const kill = (c) => { c.dead = true; c.slots.forEach(clean); };
  /** 엘리먼트 → 호스트 노드만 남은 나무. 자식 컴포넌트는 자리(path)마다 자기 훅을 갖는다. */
  const expand = (n, path, root) => {
    if (n == null || typeof n === 'boolean') return null; if (typeof n !== 'object') return String(n); if (Array.isArray(n)) return n.map((x, i) => expand(x, `${path}/${x?.key ?? i}`, root)).flat(9).filter((x) => x !== null);
    const { type, props } = n; if (typeof type === 'symbol') return expand(props.children, `${path}/f`, root); const Comp = typeof type === 'function' ? type : type?.render;
    if (Comp) {
      const id = `${path}<${type.displayName || Comp.name}>`; let c = root.insts.get(id); if (!c) { c = { slots: [], root }; root.insts.set(id, c); } c.seen = root.renders; c.i = 0; const was = H.inst; H.inst = c; let out; try { out = Comp(props, n.ref || null); } finally { H.inst = was; } return expand(out, id, root);
    }
    if (n.ref && typeof n.ref === 'object' && !n.ref.current) n.ref.current = { tag: type, value: '', click: () => H.calls.push(['click', type]) };
    const kids = expand(props.children, `${path}/${type}`, root); return { tag: type, props, kids: kids == null ? [] : [kids].flat(9) };
  };
  H.render = (root) => {
    if (root.dead) return; if (++root.renders > 500) throw new Error('렌더가 끝나지 않는다(무한 갱신)'); root.pending = []; root.out = [expand(root.el(), 'r', root)].flat(9);
    for (const [id, c] of root.insts) if (c.seen !== root.renders) { root.insts.delete(id); kill(c); }
    for (const { s, fn } of root.pending) { clean(s); const f = fn(); s.cleanup = typeof f === 'function' ? f : null; }
  };
  H.unmount = (root) => { root.dead = true; for (const c of root.insts.values()) kill(c); };
  return H;
});
vi.mock('react', async (orig) => {
  const real = await orig(); const base = real.default || real; const wrap = (name) => (...a) => (H.inst ? H.hooks[name](...a) : base[name](...a));
  const hooks = Object.fromEntries(Object.keys(H.hooks).map((n) => [n, wrap(n)])); return { ...real, ...hooks, default: { ...base, ...hooks } };
});
vi.mock('../../api.js', async (orig) => {
  const real = await orig(); const call = (name) => (...a) => { H.calls.push([name, ...a]); if (!H.api[name]) throw new Error(`시험이 정하지 않은 호출 ${name} ${a[0]}`); return H.api[name](...a); };
  return { ...real, fetchJson: call('fetchJson'), postJson: call('postJson'), delJson: call('delJson'), downloadFile: call('downloadFile') };
});

const { default: React } = await import('react');
const { setCurrentUser } = await import('../../api.js');
const { default: ImportPage } = await import('./ImportPage.jsx');
const { default: ImportsTab } = await import('./ImportsTab.jsx');
const { NO_JOB, jobNote } = await import('./kvShell.js');

/* ── 화면 다루기 ─────────────────────────────────────────────── */

const roots = []; const tick = globalThis.setImmediate; const flush = async (n = 12) => { for (let k = 0; k < n; k++) await new Promise((r) => tick(r)); };
const mount = (el) => { const root = { el, insts: new Map(), renders: 0, out: [], pending: [] }; roots.push(root); H.render(root); return root; };
const walk = (xs, f, up = []) => { for (const x of xs) { if (!x || typeof x === 'string') continue; f(x, up); walk(x.kids, f, [...up, x]); } };
const all = (root, ok) => { const out = []; walk(root.out, (x) => { if (ok(x)) out.push(x); }); return out; };
const text = (x) => (x == null ? '' : typeof x === 'string' ? x : Array.isArray(x) ? x.map(text).join('') : text(x.kids)); const page = (root) => text(root.out);
const btn = (root, re) => { const xs = all(root, (x) => x.tag === 'button' && re.test(text(x))); if (xs.length !== 1) throw new Error(`단추 ${re} 가 ${xs.length}개다 — ${all(root, (x) => x.tag === 'button').map(text).join(' | ')}`); return xs[0]; };
const has = (root, re) => all(root, (x) => x.tag === 'button' && re.test(text(x))).length > 0;
const press = async (root, re) => { const b = btn(root, re); if (b.props.disabled) throw new Error(`단추 ${re} 가 닫혀 있다`); b.props.onClick({ target: {} }); await flush(); };
const otpIn = async (root, v = '123456') => { all(root, (x) => x.props.autoComplete === 'one-time-code')[0].props.onChange({ target: { value: v } }); await flush(); };
const box = (root, i) => all(root, (x) => x.tag === 'input' && x.props.type === 'checkbox')[i]; const pick = async (root, f) => { all(root, (x) => x.props.type === 'file')[0].props.onChange({ target: { files: [f] } }); await flush(); };
const calls = (name) => H.calls.filter((c) => c[0] === name); const deferred = () => { let ok; let no; const p = new Promise((a, b) => { ok = a; no = b; }); return { p, ok, no }; };

/* ── 가짜 서버(설계 1절의 모양) ───────────────────────────────── */

const FILE = { name: '계정.xlsx', size: 9, arrayBuffer: async () => new TextEncoder().encode('abc').buffer };
const ROW = { line: 2, verdict: 'new', corpName: '폴란드', kindName: '베어메탈 Linux', scope: 'target', name: 'pl-db-01', group: '', auth: 'password', who: 'Administrator', value: { state: 'given' }, reason: '' };
const PLAN = (x = {}) => ({ ok: true, format: 'xlsx', encoding: 'xlsx', columns: 13, unknownColumns: [], rows: [ROW], counts: { new: 1, same: 0, confirm: 0, skip: 0 }, kinds: [{ key: 'bm-linux', name: '베어메탈 Linux', n: 1 }], planSig: 'sig', sheet: { name: '계정', others: 0, hidden: 0 }, commented: { n: 0, lines: [] }, replaces: 0, replacesAsk: 0, ...x });
const TESTABLE = (x = {}) => ({ holds: 0, targets: 0, blocked: 0, blockedNames: [], already: { ok: 0, rejected: 0 }, ...x });
const STATUS = (x = {}) => ({ ok: true, limits: { mb: 4, rows: 5000, cell: 1024, cols: 64 }, writeIssue: null, features: [], featureSets: [], holds: [], job: null, testable: TESTABLE(), testableError: '', history: [], historyMore: false, ...x });
const JOB = (x = {}) => ({ id: 'j1', by: 'park', startedAt: 1000, endedAt: 2000, running: false, stopping: false, total: 1, done: 1, ok: 0, rejected: 0, failed: 0, held: 0, skipped: 0, unverified: 0, edge: 0, cut: 0, tripped: [], results: [], ...x });
const VIEW = (x = {}) => ({ at: 3000, corps: [{ id: 'pl', name: '폴란드' }], kinds: [{ key: 'bm-linux', name: '베어메탈 Linux', family: 'bm' }], cells: [{ corp: 'pl', kind: 'bm-linux', none: 5, unknown: 0 }], errors: {}, gaps: [], missing: [], writeIssue: null, ...x });
/** 껍데기(KeyVaultSettings)의 kv — reload 가 끝나면 rev 가 오른다 · 끝난 시험은 읽은 때와 견준다(실제와 같은 함수). */
const KV = (view = VIEW()) => { let jobs = NO_JOB; const kv = { view, rev: 1, sel: null, said: [], tags: [], reloads: 0, noteJob: (job) => { const x = jobNote(jobs, job, view.at); jobs = x.next; if (x.reload) kv.reload(); }, say: (t, tone, tag) => { kv.said.push([t, tone]); kv.tags.push(tag); }, roots: [], reload: () => { kv.reloads += 1; kv.rev += 1; kv.cur = { ...kv }; for (const r of roots) H.schedule(r); } }; kv.cur = { ...kv }; return kv; };
const open = async (kv, status = STATUS()) => { let s = status; H.api.fetchJson ||= async () => { if (s instanceof Error) throw s; return s; }; const root = mount(() => React.createElement(ImportPage, { kv: kv.cur })); await flush(); return { root, set: (x) => { s = x; } }; };

beforeEach(() => { for (const r of roots.splice(0)) H.unmount(r); H.api = {}; H.calls = []; setCurrentUser({ role: 'admin', superAdmin: true }); });

/* ── 시험 ──────────────────────────────────────────────────── */

describe('① 양식 — 못 읽음 · 법인 없음을 ‘없습니다’ 로 말하지 않는다(W-05)', () => {
  it('정상 — 수가 든 단추가 열려 있고, 고른 법인 · 구분을 보낸다', async () => { const { root } = await open(KV()); H.api.downloadFile = async () => {}; await press(root, /계정 없는 대상 5대를 채운 양식/); expect(calls('downloadFile')[0][1]).toBe('/settings/key-vault/import/template?fill=1&corp=pl&kind=bm-linux'); });
  it('등록부를 못 읽었다 — 단추가 닫히고 까닭과 띠가 보인다', async () => {
    const { root } = await open(KV(VIEW({ cells: [], errors: { bm: { reason: 'OS 계정 등록부를 읽지 못했습니다.' } } }))); expect(btn(root, /지금은 셀 수 없습니다/).props.disabled).toBe(true); expect(page(root)).not.toContain('계정 없는 대상이 없습니다'); expect(page(root)).toContain('OS 계정 등록부를 읽지 못했습니다. 이 종류의 대상은 지금 세지도 찾지도 못합니다');
  });
  it('법인이 없다 — 법인에 넣지 않은 대상 5대를 세어 단추를 열지 않고, 법인 등록으로 보낸다', async () => {
    const { root } = await open(KV(VIEW({ corps: [{ id: '', name: '법인에 넣지 않음' }], cells: [{ corp: '', kind: 'bm-linux', none: 5 }] }))); expect(btn(root, /등록된 법인이 없습니다/).props.disabled).toBe(true); expect(all(root, (x) => x.props.href === '#/settings/datacenter-admin')).toHaveLength(1); expect(has(root, /채운 양식/)).toBe(false);
  });
});

describe('② 파일 올리기', () => {
  it('네모 칸을 눌러도 파일 고르기가 열린다 — 단추에서 올라온 클릭으로는 두 번 열지 않는다(W-12)', async () => {
    const { root } = await open(KV()); const drop = () => all(root, (x) => /kv-i-drop/.test(x.props.className || ''))[0]; const from = (hit) => ({ target: { closest: () => (hit ? {} : null) } }); expect(typeof drop().props.onClick).toBe('function');
    drop().props.onClick(from(false)); expect(H.calls.filter((c) => c[0] === 'click')).toHaveLength(1); drop().props.onClick(from(true)); expect(H.calls.filter((c) => c[0] === 'click')).toHaveLength(1);
  });
  it('적용하는 동안에는 네모 칸을 눌러도 열리지 않는다', async () => {
    const { root } = await open(KV()); const hang = deferred(); H.api.postJson = (p) => (p.endsWith('/preview') ? Promise.resolve(PLAN()) : hang.p); await pick(root, FILE); await otpIn(root); await press(root, /1건 적용/);
    all(root, (x) => /kv-i-drop/.test(x.props.className || ''))[0].props.onClick({ target: { closest: () => null } }); expect(H.calls.filter((c) => c[0] === 'click')).toHaveLength(0);
  });
  it('파일을 읽는 동안 켠 체크가 미리보기에 실린다(W-13)', async () => {
    const { root } = await open(KV()); const read = deferred(); H.api.postJson = async () => PLAN(); await pick(root, { ...FILE, arrayBuffer: () => read.p }); box(root, 0).props.onChange(); await flush(); read.ok(new TextEncoder().encode('abc').buffer); await flush();
    expect(calls('postJson')).toHaveLength(1); expect(calls('postJson')[0][2]).toMatchObject({ overwrite: true, fileName: '계정.xlsx' }); expect(box(root, 0).props.checked).toBe(true);
  });
  it('체크 묶음에 이름이 있다(W-14④)', async () => { const { root } = await open(KV()); const fs = all(root, (x) => x.tag === 'fieldset')[0]; expect(text(fs.kids[0])).toBe('가져오는 방법'); expect(fs.kids[0].tag).toBe('legend'); });
});

describe('CSV 가져오기 권한(data.csv)이 없는 관리자', () => {
  it('양식 단추와 올리기를 닫고 까닭을 말한다 — 접속 시험은 그대로', async () => {
    setCurrentUser({ role: 'admin', superAdmin: false, permissions: [] }); const { root } = await open(KV(), STATUS({ testable: TESTABLE({ targets: 2 }) })); expect(page(root)).toContain('CSV 가져오기/내보내기는 관리자 이상만'); expect(has(root, /양식/)).toBe(false); expect(btn(root, /^파일 고르기$/).props.disabled).toBe(true);
    H.api.postJson = async () => PLAN(); await pick(root, FILE); all(root, (x) => /kv-i-drop/.test(x.props.className || ''))[0].props.onDrop({ preventDefault: () => {}, dataTransfer: { files: [FILE] } }); await flush(); expect(calls('postJson')).toHaveLength(0); expect(btn(root, /미확인 2건 접속 시험/).props.disabled).toBe(false);
  });
  it('이력의 가져오기 링크도 감춘다', async () => { const link = async () => { H.api.fetchJson = async () => STATUS(); const kv = KV(); const root = mount(() => React.createElement(ImportsTab, { kv: kv.cur })); await flush(); return all(root, (x) => x.tag === 'a').length; }; expect(await link()).toBe(1); setCurrentUser({ role: 'admin', permissions: [] }); expect(await link()).toBe(0); });
});

describe('⑤ 기다리는 계정 · 시험 시작(R5W-3 · R5W-4 · R5W-7)', () => {
  const HOLD = (x = {}) => ({ id: 'h1', scope: 'many', corpName: '폴란드', kindName: '베어메탈 Linux', who: 'svc@corp.example', n: 2, names: ['a', 'b'], rejected: false, saved: false, createdAt: 1, expiresAt: 2, ...x });
  it('거부된 대기만 남았으면 ‘접속 시험이 통해야 저장됩니다’ 라고 하지 않는다 — 기다리는 것이 하나라도 있으면 말한다', async () => {
    const said = async (holds) => { H.api = {}; const { root } = await open(KV(), STATUS({ holds })); return page(root).includes('접속 시험이 통해야 저장됩니다'); };
    expect(await said([HOLD({ rejected: true })])).toBe(false); expect(await said([HOLD({ rejected: true }), HOLD({ id: 'h2' })])).toBe(true); expect(await said([HOLD({ saved: true })])).toBe(false);
  });
  it('대상이 모두 바뀐 대기는 단추의 수가 아니라 까닭으로 말한다', async () => { const { root } = await open(KV(), STATUS({ testable: TESTABLE({ already: { ok: 0, rejected: 0, gone: 3 } }) })); expect(btn(root, /시험할 계정이 없습니다/).props.disabled).toBe(true); expect(page(root)).toContain('대상이 모두 바뀌어 저장할 수 없는 3건'); });
  it('시험을 누르고 답이 오기 전에 화면을 떠나도, 껍데기는 시험이 돈다는 것을 안다', async () => {
    const kv = KV(); const jobs = []; const note = kv.noteJob; kv.noteJob = (j) => { jobs.push(j?.id ?? null); note(j); }; kv.cur = { ...kv }; const { root } = await open(kv, STATUS({ testable: TESTABLE({ targets: 1 }) })); const hang = deferred(); H.api.postJson = () => hang.p; await press(root, /미확인 1건 접속 시험/); H.unmount(root); roots.length = 0; expect(jobs.filter(Boolean)).toEqual([]);
    hang.ok({ ok: true, total: 1, job: JOB({ id: 'j9', running: true, endedAt: null, done: 0 }) }); await flush(); expect(jobs).toContain('j9');
  });
});

describe('③ 미리보기', () => {
  it('읽은 시트 · 숨긴 행 · 읽지 않은 행을 말하고, 등록 주소를 이름 아래에 보인다', async () => {
    const { root } = await open(KV()); H.api.postJson = async () => PLAN({ sheet: { name: '계정', others: 2, hidden: 1 }, commented: { n: 1, lines: [7] }, rows: [{ ...ROW, addr: '10.1.2.3:22' }, { ...ROW, line: 3, name: '10.1.2.4', addr: '10.1.2.4' }] }); await pick(root, FILE);
    expect(page(root)).toContain('시트 ‘계정’ 을 읽었습니다 — 다른 시트 2개는 읽지 않았습니다 · 숨긴 행 1개도 함께 읽었습니다 · ‘#’ 으로 시작하는 행 1개는 설명으로 보고 읽지 않았습니다(7행)'); const heads = all(root, (x) => x.tag === 'th' && x.props.scope === 'row' && 'data-sort' in x.props).map(text); expect(heads).toEqual(['pl-db-0110.1.2.3:22', '10.1.2.4']);
  });
  it('본문의 행 머리(th scope=row)가 정렬과 함께 된다(W-14④)', async () => {
    const { root } = await open(KV()); H.api.postJson = async () => PLAN({ rows: ['c', 'a', 'b'].map((name, i) => ({ ...ROW, line: i + 2, name })) }); await pick(root, FILE); const names = () => all(root, (x) => x.tag === 'th' && x.props.scope === 'row' && 'data-sort' in x.props).map(text); expect(names()).toEqual(['c', 'a', 'b']);
    all(root, (x) => x.tag === 'th' && text(x).startsWith('범위 · 대상'))[0].props.onClick({}); await flush(); expect(names()).toEqual(['a', 'b', 'c']);
  });
  it('표마다 본문의 각 줄에 행 머리가 하나씩 있다(W-14④)', async () => {
    const { root } = await open(KV(), STATUS({ job: JOB({ rejected: 1, results: [{ name: 'a', place: '폴란드', who: 'root', result: 'rejected', kind: 'auth', reason: 'x' }] }) })); H.api.postJson = async () => PLAN(); await pick(root, FILE); const bodies = all(root, (x) => x.tag === 'tbody'); expect(bodies.length).toBe(4);
    for (const b of bodies) for (const tr of b.kids) expect(tr.kids.filter((c) => c.tag === 'th' && c.props.scope === 'row')).toHaveLength(1);
  });
});

describe('③ 미리보기의 순서 — 서버는 큰 파일을 한 번에 하나만 읽는다(WEB2-2)', () => {
  const busy = () => Object.assign(new Error('x'), { status: 503, body: { ok: false, error: 'busy', reason: 'central-parse-busy', retryAfterSec: 5 } });
  /** 답하지 않는 서버 — 끊으면 브라우저처럼 AbortError 로 끝난다. */
  const slow = (xs) => (p, b, o) => { const d = deferred(); xs.push({ ...d, name: b.fileName, body: b, signal: o?.signal }); o?.signal?.addEventListener('abort', () => d.no(new DOMException('The user aborted a request.', 'AbortError'))); return d.p; };
  const clock = async (f) => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] }); try { await f(async (ms) => { vi.advanceTimersByTime(ms); await flush(); }); } finally { vi.useRealTimers(); } };
  it('읽는 동안 체크를 이어서 바꾸면 앞의 것을 끊고 마지막 상태로 한 번만 보낸다 — 앞의 답을 기다리지 않는다(WEB3-4)', () => clock(async (pass) => {
    const { root } = await open(KV()); const xs = []; H.api.postJson = slow(xs); await pick(root, FILE); expect(xs).toHaveLength(1); expect(xs[0].signal.aborted).toBe(false);
    box(root, 0).props.onChange(); await flush(); expect(xs[0].signal.aborted).toBe(true); box(root, 1).props.onChange(); await flush(); expect(xs).toHaveLength(1); await pass(1000); expect(xs).toHaveLength(2); expect(xs[1].body).toMatchObject({ overwrite: true, shared: true }); expect(page(root)).not.toContain('abort'); expect(has(root, /건 적용/)).toBe(false);
    xs[1].ok(PLAN({ columns: 14 })); await flush(); expect(page(root)).toContain('14열'); expect(xs).toHaveLength(2);
  }));
  it('답이 오지 않는 파일을 취소하고 다른 파일을 고르면 곧바로 새것을 보낸다 — 끊은 것을 오류로 말하지 않는다(WEB3-4)', () => clock(async (pass) => {
    const { root } = await open(KV()); const xs = []; H.api.postJson = slow(xs); await pick(root, FILE); const said = () => all(root, (x) => /(^| )kv-note( |$)/.test(x.props.className || '') || x.props.role === 'alert').map(text); const quiet = said(); await press(root, /^취소$/); expect(xs[0].signal.aborted).toBe(true); expect(said().filter((x) => !quiet.includes(x))).toEqual([]); await pick(root, { ...FILE, name: '둘째.xlsx' }); await pass(1000); expect(xs.map((x) => x.name)).toEqual(['계정.xlsx', '둘째.xlsx']); expect(page(root)).not.toContain('aborted'); expect(all(root, (x) => x.props.role === 'alert')).toHaveLength(0); xs[1].ok(PLAN()); await flush(); expect(has(root, /1건 적용/)).toBe(true);
    await pick(root, { ...FILE, name: '셋째.xlsx' }); expect(xs).toHaveLength(3);   // 끊은 것이 없으면 기다리지도 않는다
    await pick(root, { ...FILE, name: '넷째.xls' }); expect(xs[2].signal.aborted).toBe(true);   // 받지 않는 파일을 골라도 앞의 것은 끊는다
  }));
  it('끊은 신호보다 먼저 닿아 503 이 나면 기다렸다 다시 보낸다 — 그 사이에 또 바꾸면 옛것은 나가지 않는다', () => clock(async (pass) => {
    const { root } = await open(KV()); const xs = []; const s = slow(xs); let left = 0; H.api.postJson = (p, b, o) => { if (left-- > 0) { xs.push({ busy: true }); return Promise.reject(busy()); } return s(p, b, o); }; await pick(root, FILE); left = 1; box(root, 0).props.onChange(); await flush(); await pass(400); expect(xs).toHaveLength(2); expect(page(root)).toContain('서버가 다른 큰 파일을 읽는 중입니다');
    await pass(5000); expect(xs).toHaveLength(3); expect(xs[2].body).toMatchObject({ overwrite: true }); expect(page(root)).not.toContain('다른 큰 파일을 읽는 중입니다'); left = 1; box(root, 1).props.onChange(); await flush(); await pass(400); box(root, 1).props.onChange(); await flush(); await pass(60_000); expect(xs).toHaveLength(5); expect(xs[4].body).toMatchObject({ overwrite: true, shared: false });
  }));
  it('끊었는데 늦게 온 답은 버린다 · 화면을 떠나도 끊는다', () => clock(async (pass) => {
    const { root } = await open(KV()); const xs = []; H.api.postJson = (p, b, o) => { const d = deferred(); xs.push({ ...d, signal: o.signal }); return d.p; }; await pick(root, FILE); box(root, 0).props.onChange(); await flush(); await pass(1000); expect(xs).toHaveLength(2); xs[0].ok(PLAN({ columns: 99 })); await flush(); expect(page(root)).not.toContain('99열'); expect(btn(root, /읽는 중/)).toBeTruthy(); H.unmount(root); roots.length = 0; expect(xs[1].signal.aborted).toBe(true);
  }));
  it('서버가 바쁘다고 하면 기다렸다 다시 보내고, 끝내 안 되면 한국어로 말하고 다시 읽는 단추를 둔다', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const { root } = await open(KV()); let left = 2; H.api.postJson = async () => { if (left-- > 0) throw busy(); return PLAN(); }; await pick(root, FILE); expect(page(root)).toContain('서버가 다른 큰 파일을 읽는 중입니다'); expect(page(root)).not.toContain('central-parse-busy'); vi.advanceTimersByTime(4999); await flush(); expect(calls('postJson')).toHaveLength(1);
      vi.advanceTimersByTime(1); await flush(); vi.advanceTimersByTime(5000); await flush(); expect(calls('postJson')).toHaveLength(3); expect(has(root, /1건 적용/)).toBe(true); expect(page(root)).not.toContain('읽는 중입니다');
      left = 99; box(root, 0).props.onChange(); await flush(); for (let i = 0; i < 6; i += 1) { vi.advanceTimersByTime(5000); await flush(); } expect(calls('postJson')).toHaveLength(7); expect(page(root)).toContain('미리보기를 읽지 못했습니다'); expect(has(root, /건 적용/)).toBe(false); left = 0; await press(root, /^미리보기 다시 읽기$/); expect(has(root, /1건 적용/)).toBe(true); expect(calls('postJson').at(-1)[2]).toMatchObject({ overwrite: true });
      left = 99; box(root, 0).props.onChange(); await flush(); const n = calls('postJson').length; await press(root, /^취소$/); vi.advanceTimersByTime(60_000); await flush(); expect(calls('postJson')).toHaveLength(n);
    } finally { vi.useRealTimers(); }
  });
});

describe('③ 칸 수 물음 — 머리글보다 칸이 적은 줄(RD-2)', () => {
  const ASK = { width: 14, short: 7, lines: [3, 5, 6, 9, 11] }; const masked = PLAN({ shape: ASK, counts: { new: 0, same: 0, confirm: 1, skip: 0 }, rows: [{ ...ROW, verdict: 'confirm', code: 'shape', who: '(표시하지 않음)' }] });
  const shapeBox = (root) => all(root, (x) => x.tag === 'label' && /끝의 빈 칸을 생략한 것입니다/.test(text(x)))[0]?.kids.find((x) => x.tag === 'input'); const server = async (p, b) => (p.endsWith('/preview') ? (b.shapeOk ? PLAN() : masked) : { ok: true, saved: 1, held: 0, direct: 0 });
  it('답하기 전에는 적용 단추도 행 체크도 잠겨 있고, 답하면 그 답을 실어 다시 읽는다 — 적용에도 실린다', async () => {
    const { root } = await open(KV()); H.api.postJson = server; await pick(root, FILE); expect(page(root)).toContain('머리글은 14칸인데 7줄은 그보다 적습니다(3 · 5 · 6 · 9 · 11번 줄 등)'); expect(shapeBox(root).props.checked).toBe(false); expect(calls('postJson')[0][2]).not.toHaveProperty('shapeOk');
    const ack = all(root, (x) => x.props['aria-label'] === '2행 넣기')[0]; expect(ack.props.disabled).toBe(true); await otpIn(root); expect(btn(root, /건 적용/).props.disabled).toBe(true); expect(page(root)).toContain('위의 칸 수 물음에 답해야 적용할 수 있습니다'); expect(page(root)).not.toContain('체크한 것만 들어갑니다');
    shapeBox(root).props.onChange(); await flush(); expect(calls('postJson')[1][2]).toMatchObject({ shapeOk: true }); expect(shapeBox(root).props.checked).toBe(true); expect(page(root)).toContain('새로 넣음 1건을 키볼트에 저장합니다'); await otpIn(root); await press(root, /1건 적용/); expect(calls('postJson').at(-1)[2]).toMatchObject({ shapeOk: true, planSig: 'sig', otp: '123456' }); expect(page(root)).toContain('고른 파일 없음');
  });
  it('답을 거두면 다시 잠긴다 · 다른 체크를 바꿔도 답은 남는다 · 다른 파일을 고르면 다시 묻는다', async () => {
    const { root } = await open(KV()); H.api.postJson = server; await pick(root, FILE); shapeBox(root).props.onChange(); await flush(); box(root, 0).props.onChange(); await flush(); expect(calls('postJson').at(-1)[2]).toMatchObject({ overwrite: true, shapeOk: true }); expect(shapeBox(root).props.checked).toBe(true);
    shapeBox(root).props.onChange(); await flush(); expect(calls('postJson').at(-1)[2]).not.toHaveProperty('shapeOk'); await otpIn(root); expect(btn(root, /건 적용/).props.disabled).toBe(true); shapeBox(root).props.onChange(); await flush(); await pick(root, { ...FILE, name: '둘째.csv' }); expect(calls('postJson').at(-1)[2]).not.toHaveProperty('shapeOk'); expect(calls('postJson').at(-1)[2]).toMatchObject({ overwrite: true }); expect(shapeBox(root).props.checked).toBe(false);
  });
  it('서버가 행을 ‘새로 넣음’ 으로 주더라도 답하기 전에는 적용할 수 없다', async () => { const { root } = await open(KV()); H.api.postJson = async () => PLAN({ shape: ASK }); await pick(root, FILE); await otpIn(root); expect(btn(root, /건 적용/).props.disabled).toBe(true); shapeBox(root).props.onChange(); await flush(); await otpIn(root); expect(btn(root, /1건 적용/).props.disabled).toBe(false); });
  it('묻지 않는 파일에는 상자가 없다 — 앞 파일의 물음이 남지 않는다', async () => { const { root } = await open(KV()); H.api.postJson = server; await pick(root, FILE); expect(shapeBox(root)).toBeTruthy(); H.api.postJson = async () => PLAN(); await pick(root, { ...FILE, name: '둘째.csv' }); expect(shapeBox(root)).toBeUndefined(); expect(page(root)).not.toContain('그보다 적습니다'); });
});

describe('④ 적용', () => {
  const ready = async (kv, status, plan = PLAN()) => { const o = await open(kv, status); H.api.postJson = async (p) => (p.endsWith('/preview') ? plan : { ok: true, importId: 'im_1', saved: 1, held: 0, direct: 0, waitingApprove: 0, counts: {}, kinds: [] }); await pick(o.root, FILE); return o; };
  it('살펴볼 것이 있는 적용 — 접속 시험을 시작하면 할 일만 사라지고 주의는 남는다', async () => {
    const { clearNotices, noticeSayer, notices, watchNotices } = await import('./kvNotices.js'); clearNotices(); const kv = KV(); kv.say = noticeSayer(); kv.cur.say = kv.say; const stop = watchNotices(() => {}); const { root } = await ready(kv, STATUS({ testable: TESTABLE({ targets: 1 }) })); H.api.postJson = async (p) => (p.endsWith('/apply') ? { ok: true, importId: 'im_1', saved: 1, held: 1, direct: 0, waitingApprove: 0, counts: {}, kinds: [], note: '물려받던 계정의 승인이 풀린 서버가 1대 있습니다.' } : { ok: true, job: JOB({ running: true }) });
    await otpIn(root); await press(root, /1건 적용/); const said = () => notices().map((n) => [n.tone, n.text]); expect(said()).toEqual([['warn', '가져온 계정 — 물려받던 계정의 승인이 풀린 서버가 1대 있습니다.'], ['ok', expect.stringContaining('⑤ 접속 시험을 돌리세요')]]);
    await press(root, /미확인 1건 접속 시험/); await flush(); expect(said()).toEqual([['warn', '가져온 계정 — 물려받던 계정의 승인이 풀린 서버가 1대 있습니다.']]); stop(); clearNotices();
  });
  it('지금 값을 바꾸는 건수를 적고, 적용에 성공하면 덮어쓰기 체크를 끈다(W-02)', async () => {
    const kv = KV(); const { root } = await ready(kv, STATUS(), PLAN({ replaces: 1 })); expect(page(root)).toContain('새로 넣음 1건(그중 지금 있는 값을 바꾸는 것 1건)을 키볼트에 저장합니다.'); box(root, 0).props.onChange(); await flush(); expect(box(root, 0).props.checked).toBe(true);
    await otpIn(root); await press(root, /1건 적용/); expect(calls('postJson').at(-1)[2]).toMatchObject({ overwrite: true, otp: '123456', planSig: 'sig' }); expect(kv.said).toEqual([['', 'warn'], ['1건을 넣었습니다.', 'ok']]); expect(kv.tags).toEqual([undefined, 'import-done']); expect(box(root, 0).props.checked).toBe(false); expect(page(root)).toContain('고른 파일 없음');
  });
  it('취소 · 거절된 적용에서는 체크를 지우지 않는다(W-02 반증 ⑤)', async () => {
    const { root } = await ready(KV(), STATUS()); box(root, 0).props.onChange(); await flush(); H.api.postJson = async (p) => { if (p.endsWith('/preview')) return PLAN(); throw Object.assign(new Error('x'), { status: 401, body: { needOtp: true, reason: 'OTP 가 틀렸습니다.' } }); };
    await otpIn(root); await press(root, /1건 적용/); expect(page(root)).toContain('OTP 가 틀렸습니다.'); expect(box(root, 0).props.checked).toBe(true); expect(btn(root, /1건 적용/).props.disabled).toBe(true); await press(root, /^취소$/); expect(box(root, 0).props.checked).toBe(true);
  });
  it('OTP 칸에 ‘6자리’ 안내가 있다(W-14①)', async () => { const { root } = await ready(KV(), STATUS()); expect(all(root, (x) => x.props.autoComplete === 'one-time-code')[0].props.placeholder).toBe('6자리'); });
  it('막힌 까닭의 링크는 저장 방식일 때만 · 막혀도 취소는 남는다(W-15③)', async () => {
    const link = (root) => all(root, (x) => x.props.href === '#/settings/secrets').length; const a = await ready(KV(), STATUS({ writeIssue: { code: 'keyvault-unreadable', reason: '키볼트 저장소를 읽지 못했습니다.' } })); expect(page(a.root)).toContain('키볼트 저장소를 읽지 못했습니다.'); expect(link(a.root)).toBe(0); expect(has(a.root, /건 적용/)).toBe(false);
    await press(a.root, /^취소$/); expect(page(a.root)).toContain('고른 파일 없음'); H.api = {}; const b = await ready(KV(), STATUS({ writeIssue: { code: 'passwords-need-encryption', reason: '평문이라 저장하지 않습니다.' } })); expect(link(b.root)).toBe(1);
  });
  it('답을 잃은 적용 — 미리보기와 이력을 다시 읽기 전에는 적용 단추를 열지 않고, 저장된 것을 말한다(W-07)', async () => {
    const kv = KV(); const { root, set } = await ready(kv, STATUS({ history: [{ id: 'old', file: '계정.xlsx', at: 1 }] })); const pre = deferred(); H.api.postJson = (p) => (p.endsWith('/preview') ? pre.p : Promise.reject(new TypeError('Failed to fetch')));
    await otpIn(root); await press(root, /1건 적용/); expect(page(root)).toContain('저장됐는지 모릅니다'); expect(page(root)).not.toContain('Failed to fetch'); expect(btn(root, /건 적용/).props.disabled).toBe(true); await otpIn(root); expect(btn(root, /건 적용/).props.disabled).toBe(true);
    set(STATUS({ history: [{ id: 'new', file: '계정.xlsx', at: 1_800_000_000_000, by: 'park' }, { id: 'old', file: '계정.xlsx', at: 1 }], testable: TESTABLE({ targets: 1 }) }));   // 서버는 미리보기를 앞의 적용 뒤에 돌린다 — 이력은 그 답이 온 뒤에 읽어야 새 줄이 보인다
    pre.ok(PLAN({ counts: { new: 0, same: 1, confirm: 0, skip: 0 }, rows: [{ ...ROW, verdict: 'same' }] })); await flush(); expect(page(root)).toContain('저장된 것으로 보입니다'); expect(page(root)).toContain('계정.xlsx'); expect(page(root)).toContain('미확인 1건 접속 시험'); expect(kv.reloads).toBeGreaterThan(0); expect(btn(root, /0건 적용/).props.disabled).toBe(true);
  });
  it('답을 잃었고 다시 읽지도 못했다 — 계속 잠그고 ‘다시 읽기’ 로 푼다(W-07)', async () => {
    const { root, set } = await ready(KV(), STATUS()); set(new Error('끊김')); H.api.postJson = async (p) => { if (p.endsWith('/preview')) return PLAN(); throw new TypeError('Failed to fetch'); }; await otpIn(root); await press(root, /1건 적용/); expect(page(root)).toContain('다시 읽지도 못했습니다'); await otpIn(root); expect(btn(root, /1건 적용/).props.disabled).toBe(true);
    set(STATUS()); await press(root, /^다시 읽기$/); expect(page(root)).toContain('저장되지 않은 것으로 보입니다'); await otpIn(root); expect(btn(root, /1건 적용/).props.disabled).toBe(false);
  });
  it('다시 읽지 못한 채 파일을 취소하고 ‘다시 읽기’ 를 누르면, 읽지 않은 미리보기를 다시 읽었다고 하지 않는다(R5W-5)', async () => {
    const { root, set } = await ready(KV(), STATUS()); set(new Error('끊김')); H.api.postJson = async (p) => { if (p.endsWith('/preview')) return PLAN(); throw new TypeError('Failed to fetch'); }; await otpIn(root); await press(root, /1건 적용/); await press(root, /^취소$/); const n = calls('postJson').length;
    set(STATUS()); await press(root, /^다시 읽기$/); expect(calls('postJson')).toHaveLength(n); expect(page(root)).toContain('지금 가져오기 이력에는 이 파일이 없습니다 — 저장이 늦게 끝났을 수 있으니'); expect(page(root)).not.toContain('미리보기를 다시 읽었으니');
  });
  it('답을 잃어 다시 읽는 사이에 화면을 떠나도 저장됐는지 모른다는 말은 남는다(R5W-6)', async () => {
    const kv = KV(); const { root } = await ready(kv, STATUS()); const pre = deferred(); H.api.postJson = (p) => (p.endsWith('/preview') ? pre.p : Promise.reject(new TypeError('Failed to fetch'))); await otpIn(root); await press(root, /1건 적용/); expect(page(root)).toContain('다시 읽는 중입니다'); expect(kv.said).toHaveLength(0);
    H.unmount(root); roots.length = 0; pre.ok(PLAN()); await flush(); expect(kv.said).toHaveLength(1); expect(kv.said[0][0]).toContain('계정.xlsx'); expect(kv.said[0][0]).toContain('이력에 이 파일이 있는지 확인하세요');
  });
  it('첫 미리보기가 저장보다 먼저 답했다 — ‘이력에 없음’ 이면 한 번 더 읽고 말한다(WEB3-2)', async () => {
    const { root, set } = await ready(KV(), STATUS()); let n = 0; H.api.postJson = async (p) => { if (!p.endsWith('/preview')) throw new TypeError('Failed to fetch'); n += 1; if (n === 2) set(STATUS({ history: [{ id: 'new', file: '계정.xlsx', at: 1_800_000_000_000, by: 'park' }] })); return PLAN({ columns: 10 + n }); };
    await otpIn(root); await press(root, /1건 적용/); expect(n).toBe(2); expect(page(root)).toContain('저장된 것으로 보입니다'); expect(page(root)).not.toContain('저장되지 않은 것으로'); expect(page(root)).toContain('12열');
  });
  it('두 번 읽어도 없으면 저장되지 않은 것으로 보인다고 한다 — 그 뒤로는 더 읽지 않는다 · 이력에 있으면 한 번으로 끝난다(WEB3-2)', async () => {
    const lose = async (kv, after) => { let n = 0; H.api.fetchJson = undefined; const { root, set } = await ready(kv, STATUS()); H.api.postJson = async (p) => { if (!p.endsWith('/preview')) throw new TypeError('Failed to fetch'); n += 1; return PLAN(); }; await otpIn(root); if (after) set(after); await press(root, /1건 적용/); return [n, page(root)]; };
    const [a, x] = await lose(KV()); expect(a).toBe(2); expect(x).toContain('저장되지 않은 것으로 보입니다'); const [b, y] = await lose(KV(), STATUS({ history: [{ id: 'new', file: '계정.xlsx', at: 1_800_000_000_000 }] })); expect(b).toBe(1); expect(y).toContain('저장된 것으로 보입니다'); const [c, z] = await lose(KV(), STATUS({ historyUnreadable: true })); expect(c).toBe(1); expect(z).toContain('이력에서도 확인하지 못했습니다');
  });
  it('두 번째 읽기가 실패하면 저장되지 않았다고 하지 않고 계속 잠근다(WEB3-2)', async () => {
    const { root } = await ready(KV(), STATUS()); let n = 0; H.api.postJson = async (p) => { if (!p.endsWith('/preview')) throw new TypeError('Failed to fetch'); n += 1; if (n === 2) throw new TypeError('Failed to fetch'); return PLAN(); }; await otpIn(root); await press(root, /1건 적용/); expect(page(root)).toContain('다시 읽지도 못했습니다'); expect(page(root)).not.toContain('저장되지 않은 것으로'); expect(has(root, /건 적용/)).toBe(false);
  });
  it('확인하지 않고 바로 저장할 건수를 누르기 전에 말한다(WEB3-1)', async () => { const { root } = await ready(KV(), STATUS(), PLAN({ rows: [{ ...ROW, first: 'direct' }, { ...ROW, line: 3, first: 'check' }], counts: { new: 2, same: 0, confirm: 0, skip: 0, first: 1, direct: 1 } })); expect(page(root)).toContain('1건은 이 포탈이 붙을 수 있는 대상이 없어 확인하지 않고 바로 저장합니다'); expect(page(root)).toContain('1건은 여러 대상이 함께'); });
  it('대기 자리가 모자라면 OTP 를 넣기 전에 말하고, 자리를 만든 뒤 다시 읽을 수 있다(RDV-2)', async () => {
    const { root } = await ready(KV(), STATUS(), PLAN({ limit: { code: 'too-many', need: 501, room: 500 } })); expect(page(root)).toContain('한 대 먼저 확인할 계정이 501개인데 지금 남은 자리는 500개입니다'); H.api.postJson = async () => PLAN({ limit: null }); await press(root, /^미리보기 다시 읽기$/); expect(page(root)).not.toContain('남은 자리는'); expect(has(root, /1건 적용/)).toBe(true);
  });
  it('알아볼 수 없는 미리보기 답(본문을 읽다 끊긴 빈 답)으로 화면이 깨지지 않는다', async () => { const { root } = await open(KV()); H.api.postJson = async () => ({}); await pick(root, FILE); expect(page(root)).toContain('알아볼 수 없는 답'); expect(has(root, /건 적용/)).toBe(false); });
  it('이력은 읽었는데 미리보기를 못 읽었다 — 옛 판정으로 적용하지 않게 계속 잠근다(W-07)', async () => {
    const { root } = await ready(KV(), STATUS()); H.api.postJson = async () => { throw new TypeError('Failed to fetch'); }; await otpIn(root); await press(root, /1건 적용/); expect(page(root)).toContain('다시 읽지도 못했습니다'); expect(has(root, /건 적용/)).toBe(false); expect(page(root)).not.toContain('저장되지 않은 것으로 보입니다');
  });
  it('성공이라고 하지 않은 답(가운데 장비의 빈 200)은 성공이 아니다 — 저장됐는지 모른다고 하고 파일을 남긴다(W-07)', async () => {
    const kv = KV(); const { root } = await ready(kv, STATUS()); H.api.postJson = async (p) => (p.endsWith('/preview') ? PLAN() : {}); await otpIn(root); await press(root, /1건 적용/); expect(kv.said).toEqual([]); expect(page(root)).toContain('저장되지 않은 것으로 보입니다'); expect(page(root)).toContain('계정.xlsx');
  });
  it('화면을 떠난 뒤 답을 잃었다 — 알림이 이력을 확인하라고 하고 키볼트를 다시 읽는다(W-07)', async () => {
    const kv = KV(); const { root } = await ready(kv, STATUS()); const hang = deferred(); H.api.postJson = () => hang.p; await otpIn(root); await press(root, /1건 적용/); H.unmount(root); roots.length = 0; hang.no(new TypeError('Failed to fetch')); await flush(); expect(kv.said).toHaveLength(1); expect(kv.said[0][0]).toContain('이력에 이 파일이 있는지 확인하세요'); expect(kv.reloads).toBe(1);
  });
  it('적용하는 동안 다른 탭에 갔다 와도 ⑤ 가 새 상태를 읽는다(W-04)', async () => {
    const kv = KV(); const first = await ready(kv, STATUS()); const hang = deferred(); H.api.postJson = () => hang.p; await otpIn(first.root); await press(first.root, /1건 적용/); H.unmount(first.root); roots.length = 0; const again = await open(kv); expect(page(again.root)).toContain('시험할 계정이 없습니다');
    first.set(STATUS({ testable: TESTABLE({ targets: 1 }) })); hang.ok({ ok: true, saved: 1, held: 0, direct: 0 }); await flush(); expect(page(again.root)).toContain('미확인 1건 접속 시험');
  });
});

describe('⑤ 접속 시험', () => {
  const R = (x) => ({ name: 'pl-db-01', place: '폴란드 · 베어메탈 Linux', who: 'root', result: 'rejected', kind: 'auth', reason: '거부', ...x });
  it('읽는 중 · 못 읽음 · 셀 수 없음을 ‘없습니다’ 로 말하지 않는다(W-05)', async () => {
    const hang = deferred(); H.api.fetchJson = () => hang.p; const a = await open(KV()); expect(btn(a.root, /시험할 계정을 읽는 중/).props.disabled).toBe(true); hang.no(new Error('끊김')); await flush(); expect(has(a.root, /시험할 계정을 읽지 못했습니다/)).toBe(true); H.api.fetchJson = async () => STATUS({ testable: null, testableError: '등록부를 읽지 못했습니다.' }); await press(a.root, /^다시 읽기$/);
    expect(has(a.root, /지금은 셀 수 없습니다/)).toBe(true); expect(page(a.root)).toContain('등록부를 읽지 못했습니다.'); expect(page(a.root)).not.toContain('시험할 계정이 없습니다');
  });
  it('단추는 실제로 시험할 수만 · 멈춘 것과 이미 정해진 것은 따로 말한다(W-01 의 화면)', async () => {
    const { root } = await open(KV(), STATUS({ testable: TESTABLE({ blocked: 6, blockedNames: ['pl-1', 'pl-2'], already: { ok: 1, rejected: 2 } }) })); expect(btn(root, /시험할 계정이 없습니다/).props.disabled).toBe(true); expect(page(root)).toMatch(/같은 계정이 거부돼 보내지 않은 6건\(pl-1 · pl-2\) — .*파일을 고쳐 다시 가져오세요/); expect(page(root)).toContain('이미 거부된 2건'); expect(page(root)).toContain('이미 확인된 1건');
  });
  it('시작하지 못해도 다시 읽어, 다른 창이 돌리는 시험이 보인다(W-10)', async () => {
    const kv = KV(); const { root, set } = await open(kv, STATUS({ testable: TESTABLE({ targets: 3 }) })); H.api.postJson = async () => { throw Object.assign(new Error('x'), { status: 409, body: { code: 'busy', reason: '다른 시험이 돌고 있습니다.' } }); }; set(STATUS({ testable: TESTABLE({ targets: 3 }), job: JOB({ running: true, total: 3, done: 1, by: 'kim' }) })); await press(root, /미확인 3건 접속 시험/);
    expect(kv.said[0][0]).toContain('다른 시험이 돌고 있습니다.'); expect(btn(root, /시험하는 중/).props.disabled).toBe(true); expect(has(root, /^멈추기$/)).toBe(true); expect(page(root)).toContain('kim');
  });
  it('시험이 끝나면 키볼트의 숫자를 다시 읽는다 — 첫 조회보다 먼저 끝나 ‘진행 중’ 을 본 적이 없어도(WEB2-4). 처음 열 때와 같은 시험을 다시 볼 때는 읽지 않는다', async () => {
    const a = KV(); const x = await open(a, STATUS({ job: JOB(), testable: TESTABLE({ targets: 1 }) })); expect(a.reloads).toBe(0); H.api.postJson = async () => ({ ok: true }); x.set(STATUS({ job: JOB({ id: 'j2', endedAt: 5000 }) })); await press(x.root, /미확인 1건 접속 시험/); await flush(); expect(a.reloads).toBe(1);
    H.api = {}; vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); try { const b = KV(); const y = await open(b, STATUS({ job: JOB({ running: true, endedAt: 0 }) })); expect(b.reloads).toBe(0); y.set(STATUS({ job: JOB() })); vi.advanceTimersByTime(2000); await flush(); expect(b.reloads).toBe(1); } finally { vi.useRealTimers(); }
  });
  it('새로 가져온 뒤에는 앞 시험이라고 말하되, 거부된 목록은 지우지 않는다(W-10)', async () => {
    const job = JOB({ rejected: 1, results: [R()] }); const a = await open(KV(), STATUS({ job, history: [{ id: 'a', at: 500, kinds: [] }] })); expect(page(a.root)).not.toContain('앞 시험'); expect(page(a.root)).toContain('park'); expect(page(a.root)).toMatch(/접속 시험에서 확인되지 않은 계정 1개 — \d{4}-\d\d-\d\d \d\d:\d\d 끝남 · park/); H.api = {};
    const b = await open(KV(), STATUS({ job, history: [{ id: 'b', at: 9000, kinds: [] }, { id: 'a', at: 500, kinds: [] }] })); expect(page(b.root)).toContain('앞 시험 — 진행 1 / 1'); expect(page(b.root)).toContain('앞 접속 시험에서 확인되지 않은 계정 1개'); expect(page(b.root)).toContain('pl-db-01');
  });
  it('원인별 이름 — 신원을 못 믿어 끊은 것은 ‘닿지 않음’ 이 아니다(W-11)', async () => {
    const { root } = await open(KV(), STATUS({ job: JOB({ total: 2, done: 2, failed: 1, held: 1, results: [R({ result: 'failed', kind: 'hostkey', reason: '지문이 바뀌었습니다' }), R({ name: '구분 전체', result: 'held', kind: 'connect' })] }) })); expect(page(root)).not.toContain('닿지 않음'); expect(page(root)).toContain('신원을 확인하지 못해 보내지 않음 1 · 아직 안 쓰임 1'); const cells = all(root, (x) => x.tag === 'td' && /ssa-chip/.test(x.kids[0]?.props?.className || '')).map(text); expect(cells).toEqual(['신원을 확인하지 못해 보내지 않음', '아직 안 쓰임']);
  });
  it('제목의 수는 줄 수가 아니라 건수 · 싣지 않은 수를 말한다(V-02)', async () => {
    const { root } = await open(KV(), STATUS({ job: JOB({ total: 1300, done: 1300, rejected: 700, failed: 600, cut: 1298, results: [R(), R({ name: 'pl-db-02', result: 'failed', kind: 'connect' })] }) })); expect(page(root)).toContain('확인되지 않은 계정 1,300개'); expect(page(root)).toContain('1,298건은 줄로 싣지 않았습니다'); expect(page(root)).toContain('거부됨 700 · 확인하지 못함 600');
  });
  it('저장된 계정의 대기 — 제목 · 할 일 · 단추가 다르고, 지운 뒤 계정이 남아 있다고 말한다(W-03)', async () => {
    const hold = (x) => ({ id: 'hd_1', corpName: '한국', kindName: '베어메탈 Linux', scope: 'all', who: 'svc', auth: 'password', until: 1_900_000_000_000, why: '거부했습니다.', triedOn: 'kr-02', ...x }); const kv = KV(); const { root } = await open(kv, STATUS({ holds: [hold({ saved: true, rejected: true, using: 3 }), hold({ id: 'hd_2', corpName: '독일' })] }));
    expect(page(root)).toContain('접속 시험을 기다리는 계정 1개 — 아직 접속에 쓰이지 않습니다'); expect(page(root)).toContain('서버 승인만 남은 계정 1개 — 계정은 이미 저장돼 있습니다'); expect(page(root)).toContain('계정은 저장돼 3대가 쓰고 있습니다'); expect(all(root, (x) => x.props.href === '#/settings/key-vault/accounts' && /열기/.test(text(x)))).toHaveLength(1);
    H.api.delJson = async () => ({ ok: true }); await press(root, /남은 승인 그만두기/); await otpIn(root); await press(root, /그만두기 — 확인/); expect(calls('delJson')[0][1]).toBe('/settings/key-vault/import/holds/hd_1?otp=123456'); expect(kv.said.at(-1)[0]).toContain('계정은 그대로 남아 있습니다'); expect(has(root, /대기 지우기/)).toBe(true);
  });
});

describe('⑤ 접속 시험 — 3차 고침', () => {
  it('시험을 시작하면 ‘접속 시험을 돌리세요’ 알림을 치운다 — 시작하지 못했으면 둔다', async () => {
    const { clearNotices, noticeSayer, notices } = await import('./kvNotices.js'); for (const ok of [false, true]) {
      clearNotices(); noticeSayer()('접속 시험을 돌리세요', 'ok', 'import-done'); const { root } = await open(KV(), STATUS({ testable: TESTABLE({ targets: 1 }) })); H.api.postJson = async () => { if (!ok) throw Object.assign(new Error('x'), { status: 409, body: { reason: '이미 돌고 있습니다.' } }); return { ok: true, job: JOB({ running: true }) }; }; await press(root, /미확인 1건 접속 시험/); await flush(); expect(notices()).toHaveLength(ok ? 0 : 1); H.unmount(root); roots.length = 0; H.api = {};
    } clearNotices();
  });
  const many = (x) => ({ id: 'hd_1', corpName: '폴란드', kindName: '네트워크 장비', scope: 'many', n: 2, first: 'pl-san-0', who: 'admin', auth: 'password', until: 1_900_000_000_000, why: '', ...x });
  it('기다리는 계정이 있을 때만 — 주기 수집으로는 확인되지 않고 날 수가 지나면 지운다고 말한다. 날 수는 서버의 값(WEB3-5)', async () => {
    const a = await open(KV(), STATUS({ limits: { mb: 4, rows: 5000, cell: 1024, cols: 64, holdDays: 5 }, holds: [many()] })); expect(page(a.root)).toContain('주기 수집으로는 확인되지 않고, 가져온 지 5일이 지나면 값을 지웁니다'); H.api = {}; const b = await open(KV(), STATUS({ holds: [many({ saved: true })] })); expect(page(b.root)).not.toContain('주기 수집으로는 확인되지 않고'); H.api = {}; const c = await open(KV()); expect(page(c.root)).not.toContain('주기 수집으로는 확인되지 않고');
  });
  it('같은 계정 이름의 대기 둘을 대상 이름으로 가르고, 지우기 전에 무엇인지 말한다(WEB3V-2)', async () => {
    const kv = KV(); const { root } = await open(kv, STATUS({ holds: [many(), many({ id: 'hd_2', first: 'pl-san-2', names: ['pl-san-2', 'pl-san-3'] })] })); const rows = all(root, (x) => /(^| )kv-i-hold( |$)/.test(x.props.className || '')); expect(rows.map((x) => text(x.kids[0].kids[0]))).toEqual(['폴란드 · 네트워크 장비 · pl-san-0 외 1대', '폴란드 · 네트워크 장비 · pl-san-2 외 1대']);
    rows[1].kids.at(-1).props.onClick({}); await flush(); expect(page(root)).toContain('pl-san-2 · pl-san-3 에 넣을 계정입니다. 지우면 이 대상들에는 저장되지 않습니다.'); H.api.delJson = async () => ({ ok: true }); await otpIn(root); await press(root, /지우기 — 확인/); expect(calls('delJson')[0][1]).toContain('/holds/hd_2?'); expect(kv.said.at(-1)[0]).toBe('폴란드 · 네트워크 장비 · pl-san-2 외 1대 의 대기를 지웠습니다.');
  });
  it('도는 동안 — 한 줄이 여러 대상을 대신하면 다 보이는 것이다(WEB3-6)', async () => {
    const res = [{ name: 'pl-1', result: 'rejected', reason: 'x' }, { name: '나머지 대상 4대', n: 4, result: 'skipped', kind: 'rest', reason: 'y' }]; const job = JOB({ running: true, total: 6, done: 5, rejected: 1, skipped: 4, results: res }); const { root } = await open(KV(), STATUS({ job })); expect(page(root)).toContain('확인되지 않은 계정 5개'); expect(page(root)).not.toContain('건만 보입니다');
  });
  it('확인된 줄의 덧붙은 말(만료일 · 메모를 적지 못함)이 보이고, ‘확인되지 않은 계정’ 에는 세지 않는다(HOLD-5 의 화면)', async () => {
    const { root } = await open(KV(), STATUS({ job: JOB({ total: 3, done: 3, ok: 3, results: [{ name: 'pl-1', who: 'svc', result: 'ok', note: '계정은 저장했지만 만료일 · 메모는 적지 못했습니다.' }] }) })); expect(page(root)).toContain('pl-1(svc) — 계정은 저장했지만 만료일 · 메모는 적지 못했습니다.'); expect(page(root)).not.toContain('확인되지 않은 계정'); expect(all(root, (x) => x.tag === 'tbody' && /pl-1/.test(text(x)))).toHaveLength(0);
  });
});

describe('가져오기 이력(W-09)', () => {
  const HIST = (x) => ({ id: 'a', at: 1_800_000_000_000, by: 'park', file: '계정.xlsx', total: 3, kinds: [{ key: 'bm-linux', name: '베어메탈 Linux', added: 3, same: 0, skipped: 0 }], counts: { new: 3, held: 2 }, ...x }); const show = async (s) => { H.api.fetchJson = async () => s; const kv = KV(); const root = mount(() => React.createElement(ImportsTab, { kv: kv.cur })); await flush(); return page(root); };
  it('넣은 건수에 든 대기를 말하고, 잘렸으면 최근 것만이라고 말한다', async () => { const x = await show(STATUS({ history: [HIST(), HIST({ id: 'b', counts: { new: 3 } })], historyMore: true })); expect(x.match(/그중 접속 시험을 기다린 것 2건/g)).toHaveLength(1); expect(x).toContain('최근 2건만 보입니다'); });
  it('기한이 지나 지운 대기를 이력이 말한다(WEB3V-3)', async () => { expect(await show(STATUS({ history: [HIST({ expired: 2 })] }))).toContain('(그중 접속 시험을 기다린 것 2건 — 그중 2건은 기한이 지나 지움)'); });
  it('다 보이면 말하지 않는다', async () => { expect(await show(STATUS({ history: [HIST()] }))).not.toContain('최근'); });
});

describe('껍데기(KeyVaultSettings) — 가져오기 화면에도 ‘다시 읽지 못했습니다’ 가 보인다(W-05)', () => {
  it('키볼트를 다시 읽지 못하면 옛 화면이라고 말하고, 가져오던 것은 그대로 둔다', async () => {
    vi.stubGlobal('window', { location: { hash: '#/settings/key-vault/import' }, addEventListener: () => {}, removeEventListener: () => {}, history: { replaceState: () => {} } });
    try {
      const { default: KeyVaultSettings } = await import('../KeyVaultSettings.jsx'); let down = false; H.api.fetchJson = async (p) => { if (p.endsWith('/import')) return STATUS({ testable: TESTABLE({ targets: 1 }) }); if (down) throw new Error('끊김'); return VIEW({ status: { policy: 'encrypted', bm: { mode: 'on' } } }); };
      H.api.postJson = async (p) => (p.endsWith('/preview') ? PLAN() : { ok: true, saved: 1, held: 0, direct: 0 }); const root = mount(() => React.createElement(KeyVaultSettings)); await flush(); expect(page(root)).toContain('계정 가져오기 — CSV · Excel'); expect(page(root)).not.toContain('다시 읽지 못했습니다');
      await pick(root, FILE); await otpIn(root); down = true; await press(root, /1건 적용/); expect(page(root)).toContain('1건을 넣었습니다.'); expect(page(root)).toContain('다시 읽지 못했습니다 — 아래는 이전에 읽은 화면입니다'); expect(page(root)).toContain('미확인 1건 접속 시험');
    } finally { for (const r of roots.splice(0)) H.unmount(r); vi.unstubAllGlobals(); }
  });
});

describe('껍데기(KeyVaultSettings) — 다른 탭에서 접속 시험을 기다려도 끝난 뒤의 숫자가 맞다(WEB3-3)', () => {
  const HASH = '#/settings/key-vault/'; let hear = [];
  const stage = async (f) => {
    hear = []; const loc = { hash: `${HASH}import` }; vi.stubGlobal('window', { location: loc, addEventListener: (k, fn) => { if (k === 'hashchange') hear.push(fn); }, removeEventListener: (k, fn) => { hear = hear.filter((x) => x !== fn); }, history: { replaceState: () => {} } }); vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const go = async (tab) => { loc.hash = `${HASH}${tab}`; for (const fn of [...hear]) fn(); await flush(); }; const pass = async (ms) => { vi.advanceTimersByTime(ms); await flush(); };
    try { const { default: KeyVaultSettings } = await import('../KeyVaultSettings.jsx'); const srv = { at: 1000, job: null, vault: 0, status: 0 }; H.api.fetchJson = async (p) => { if (p.endsWith('/import')) { srv.status += 1; return STATUS({ job: srv.job, testable: TESTABLE({ targets: 1 }) }); } if (p !== '/settings/key-vault') return { ok: true, at: srv.at, accounts: [], rows: [], targets: 0, errors: {}, error: null, notReady: '', gap: '' }; srv.vault += 1; return VIEW({ at: srv.at, cells: [{ corp: 'pl', kind: 'bm-linux', none: srv.none ?? 5, unknown: 0 }], kpi: { total: 6, covered: 6 - (srv.none ?? 5), none: srv.none ?? 5, unverified: 0, stopped: 0 }, status: { policy: 'encrypted', bm: { mode: 'on' } } }); }; const root = mount(() => React.createElement(KeyVaultSettings)); await flush(); await f({ root, srv, go, pass }); } finally { for (const r of roots.splice(0)) H.unmount(r); vi.useRealTimers(); vi.unstubAllGlobals(); }
  };
  const run = (x) => JOB({ running: true, startedAt: 1100, endedAt: null, ...x }); const end = (x) => JOB({ startedAt: 1100, endedAt: 2000, ...x });
  it('이력 탭에서 기다린다 — 도는 동안만 묻고, 끝나면 키볼트를 한 번 다시 읽고 멈춘다', () => stage(async ({ root, srv, go, pass }) => {
    srv.job = run(); await go('imports'); await go('import'); expect(srv.vault).toBe(1); await go('imports'); const n = srv.status; await pass(20_000); expect(srv.status).toBeGreaterThan(n); expect(srv.vault).toBe(1);
    srv.job = end(); srv.at = 2500; srv.none = 1; await pass(20_000); expect(srv.vault).toBe(2); const m = srv.status; await pass(120_000); expect([srv.vault, srv.status]).toEqual([2, m]); await go('import'); expect(has(root, /계정 없는 대상 1대를 채운 양식/)).toBe(true); expect(srv.vault).toBe(2);
  }));
  it('계정 탭에서 기다려도 위의 숫자가 바뀐다', () => stage(async ({ root, srv, go, pass }) => {
    const kpi = () => all(root, (x) => x.props.className === 'ssa-kpi').map(text).filter((x) => /^(계정이 걸린|계정 없음)/.test(x)); srv.job = run(); await go('imports'); await go('import'); await go('accounts'); expect(kpi()).toEqual(['계정이 걸린 대상1 / 6', '계정 없음5']); srv.job = end(); srv.at = 2500; srv.none = 1; await pass(20_000); expect(kpi()).toEqual(['계정이 걸린 대상5 / 6', '계정 없음1']); expect(srv.vault).toBe(2);
  }));
  it('떠난 동안의 끝을 아무도 보지 못했어도 돌아온 화면이 한 번 다시 읽는다 — 앞서 본 시험이면 읽지 않는다', () => stage(async ({ srv, go, pass }) => {
    srv.job = end({ endedAt: 900 }); await go('imports'); await go('import'); await pass(60_000); expect(srv.vault).toBe(1);   // 키볼트를 읽기 전에 끝난 시험
    await go('accounts').catch(() => {}); srv.job = end({ id: 'j2', endedAt: 1500 }); srv.at = 1400; await go('import'); expect(srv.vault).toBe(2); await pass(60_000); expect(srv.vault).toBe(2);   // 서버 시계가 뒤로 가 읽은 때가 여전히 앞이어도 되풀이하지 않는다
  }));
  it('조회가 끊겨도 이어서 묻고, 작업이 통째로 사라졌으면(포탈이 다시 시작함) 한 번 다시 읽는다', () => stage(async ({ srv, go, pass }) => {
    srv.job = run(); await go('imports'); await pass(1); const f = H.api.fetchJson; H.api.fetchJson = async (p) => { if (p.endsWith('/import')) { srv.status += 1; throw new Error('끊김'); } return f(p); }; const n = srv.status; await pass(30_000); await pass(30_000); expect(srv.status).toBeGreaterThan(n); expect(srv.vault).toBe(1); H.api.fetchJson = f; srv.job = null; await pass(30_000); expect(srv.vault).toBe(2);
  }));
  it('도는 시험이 없으면 다른 탭에서 묻지 않는다', () => stage(async ({ srv, go, pass }) => { await go('imports'); const n = srv.status; await pass(300_000); expect(srv.status).toBe(n); }));
});

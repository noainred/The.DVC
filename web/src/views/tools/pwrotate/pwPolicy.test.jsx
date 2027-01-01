// 난수 비밀번호 정책 대응 — 정책 준수 화면 · 새 회차의 ‘나누기’ · 회차 화면의 시작 전 안내(막음 · 나누고 시작).
//   이 저장소의 웹 시험은 DOM 이 없다 — audit2733k 와 같은 작은 훅 실행기로 컴포넌트 하나를 돌린다(자식은 요소로만 남는다 · 모양은 Chromium 몫).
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
const { CSV_DENIED_NOTE, setCurrentUser } = await import('../../../api.js'); const { default: PwPolicy } = await import('./PwPolicy.jsx'); const { default: PwNew } = await import('./PwNew.jsx'); const { default: PwRun } = await import('./PwRun.jsx'); const { default: PwTargets } = await import('./PwTargets.jsx'); const { approvalNotice, sharedNotice, policyCanPick, policyCorpRows, policyHead, policyNotes } = await import('./pwText.js');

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
const byText = (rt, re) => btn(rt, (e) => re.test(textOf(e))); const box = (rt, re) => all(rt, (e) => e.type === 'label' && re.test(textOf(e))).flatMap((l) => [...walk(l)]).find((e) => e.type === 'input');
const check = (rt, label) => all(rt, (e) => e.type === 'input' && e.props['aria-label'] === label)[0]; const kpi = (rt, label) => all(rt, (e) => e.type?.name === 'Kpi' && e.props.label === label)[0]; const attr = (rt, k) => all(rt, (e) => e.props?.[k] !== undefined && typeof e.type === 'string')[0];
const click = async (e) => { e.props.onClick(); await flush(); }; const set = async (e, v) => { e.props.onChange(typeof v === 'boolean' ? { target: { checked: v } } : { target: { value: v } }); await flush(); };

const status = { labels: { kind: { 'vm-linux': 'Linux VM', 'bm-linux': '물리 Linux' }, state: { pending: '대기', changed: '변경됨' }, reason: {}, issue: {}, survey: {}, escalation: {} }, methods: ['compose', 'single', 'derive', 'random'], singleScopes: ['corp', 'kind', 'all'], maxCandidates: 5, attention: [],
  settings: { linuxLogin: ['root'], winLogin: ['Administrator'], perAccountTries: 2, perTargetTries: 3, twoPerson: true, waves: [5, 100], complexity: { minLen: 14 }, credSync: true }, limits: { pilotMax: 200, pilotSharePct: 10, pilotFloor: 5 }, authEnabled: true, key: { ok: true }, me: 'own' };
const DAY = 86_400_000; const NOW = 1_800_000_000_000;
const row = (n, st, over = {}) => ({ key: `vm:${n}`, kind: 'vm-linux', name: n, ip: '10.0.0.1', corp: 'vcA', corpName: 'KR-SEL', channel: 'guest', noChannelText: '', exec: 'local', laps: false, vmFolder: '', status: st, accounts: [], changedAt: null, twin: null, firstSeen: null, ...over });
const zero = { total: 0, ok: 0, old: 0, other: 0, none: 0, unknown: 0, rejected: 0, blocked: 0, fresh: 0 }; const cnt = { ...zero, total: 4, ok: 1, none: 1, unknown: 1, blocked: 1, fresh: 1 };
const policy = { ok: true, kind: 'os', asOf: NOW, maxAgeDays: 90, total: cnt, corps: [{ corp: 'vcA', corpName: 'KR-SEL', ...cnt }], empty: ['PL-WAW'],
  rows: [row('s-ok', 'ok', { changedAt: NOW - 3 * DAY, accounts: [{ account: 'root', status: 'ok', method: 'random', changedAt: NOW - 3 * DAY }] }), row('s-none', 'none', { firstSeen: NOW - DAY }), row('s-unk', 'unknown'), row('s-off', 'blocked', { channel: 'none', noChannelText: '전원이 꺼져 있습니다' })] };
beforeEach(() => { H.api = { usePolling: () => ({ data: null, loading: true }), fetchJson: async () => policy, postJson: async () => ({ ok: true }), downloadFile: async () => {} }; setCurrentUser({ role: 'admin', permissions: ['tools', 'data.csv'] }); });
const open = async (Comp, props) => { const rt = mount(Comp, { status, ...props }); await flush(); return rt; };

describe('정책 준수 화면', () => {
  it('수와 비율 · 통로 없는 까닭 · 수집 안 된 법인을 말하고, 바꿔야 할 서버만 골라 무작위 방식의 새 회차로 넘긴다', async () => {
    const onNew = vi.fn(); const go = vi.fn(); const rt = await open(PwPolicy, { go, onNew }); const t = textOf(rt.out);
    for (const x of ['대상 4대 가운데 1대(25.0%)에 난수 비밀번호가 적용돼 있습니다.', '전원이 꺼져 있습니다', 'PL-WAW', '새로 보임', 'root — 난수 적용됨 · 무작위', '3일', '90일이 넘으면']) expect(t).toContain(x);
    expect(t).not.toMatch(/\*\*|`/); expect(byText(rt, /난수로 바꾸는 회차 만들기/).props.disabled).toBe(true); expect(check(rt, 's-off 선택').props.disabled).toBe(true);
    await click(byText(rt, /바꿔야 할 1대 고르기/)); await click(byText(rt, /난수로 바꾸는 회차 만들기/)); expect(onNew).toHaveBeenCalledWith(expect.objectContaining({ kind: 'os', keys: ['vm:s-none'], method: 'random' })); await click(byText(rt, /기준 날수 바꾸기/)); expect(go).toHaveBeenCalledWith('settings'); unmount(rt);
  });
  it('칸을 누르면 그 상태만 · 새로고침이 실패하면 옛 값임을 말한다 · 종류를 바꾸면 고른 것을 비운다', async () => {
    const calls = []; H.api.fetchJson = async (p, q) => { calls.push([p, q]); return policy; }; const rt = await open(PwPolicy, { go() {}, onNew() {} }); await click(kpi(rt, '변경 기록 없음')); expect(check(rt, 's-ok 선택')).toBeUndefined(); expect(check(rt, 's-none 선택')).toBeTruthy(); await click(kpi(rt, '새로 보인 서버')); expect(check(rt, 's-none 선택')).toBeTruthy(); expect(check(rt, 's-unk 선택')).toBeUndefined();
    await set(check(rt, 's-none 선택'), true); expect(byText(rt, /난수로 바꾸는 회차/).props.disabled).toBe(false); H.api.fetchJson = async () => { throw new Error('끊김'); }; await click(byText(rt, /^새로고침$/)); expect(all(rt, (e) => e.type?.name === 'StaleNote')[0].props.error).toBe('끊김');
    H.api.fetchJson = async (p, q) => { calls.push([p, q]); return { ...policy, kind: 'idrac' }; }; await click(byText(rt, /^iDRAC 관리 계정$/)); expect(calls.at(-1)).toEqual(['/admin/pwrotate/policy', { kind: 'idrac' }]); expect(byText(rt, /난수로 바꾸는 회차/).props.disabled).toBe(true); unmount(rt);
  });
  it('세지 못한 것을 말한다 — 까닭은 서버가 준 말 그대로 · 엣지에만 등록된 iDRAC 은 대수와 법인을 · 그런 것이 있으면 100% 라 하지 않는다', async () => {
    const full = { ...zero, total: 2, ok: 2 }; const gaps = [{ corp: 'v2', name: 'PL-WAW', code: 'unreachable', text: 'vCenter 에 연결되지 않습니다' }, { corp: 'v3', name: 'US-EST', code: 'stale', text: '마지막으로 받은 목록으로 셌습니다' }];
    const edgeOnly = { total: 1500, waiting: 2, corps: [{ corp: '', corpName: 'BR-SAO', n: 1200 }, { corp: 'vcA', corpName: 'KR-SEL', n: 300 }] };
    const d = { ...policy, total: full, corps: [{ corp: 'vcA', corpName: 'KR-SEL', ...full }, { corp: 'vcB', corpName: 'DE-MUC', ...full }], empty: ['PL-WAW'], stale: ['US-EST'], gaps, edgeOnly };
    H.api.fetchJson = async () => d; const rt = await open(PwPolicy, { go() {}, onNew() {} }); const t = textOf(rt.out);
    expect(textOf(attr(rt, 'data-pw-policy-head'))).toBe('대상 2대 가운데 2대에 난수 비밀번호가 적용돼 있습니다. 세지 못한 서버가 있어 비율은 적지 않습니다.');
    for (const x of ['위 숫자에 VM 이 들어 있지 않은 법인: PL-WAW(vCenter 에 연결되지 않습니다)', '마지막으로 받은 목록으로 센 법인: US-EST — 지금 목록과 다를 수 있습니다.', '법인 엣지에만 등록된 iDRAC 1,500대는 위 숫자에 없습니다: BR-SAO 1,200대 · KR-SEL 300대', '엣지 2곳의 iDRAC 목록을 아직 받지 못했습니다', '엣지에만 등록']) expect(t).toContain(x);
    const tr = (n) => textOf(all(rt, (e) => e.type === 'tr' && textOf(e).startsWith(n))[0]); expect(tr('KR-SEL')).toMatch(/22—/); expect(tr('DE-MUC')).toMatch(/22100\.0%/); expect(tr('BR-SAO')).toMatch(/^BR-SAO00—.*1,200$/); unmount(rt);
    expect(policyHead({ ...zero }, { ...d, gaps: [] })).toBe('이 포탈이 셀 수 있는 대상 서버가 없습니다 — 세지 못한 서버는 아래에 적었습니다.'); expect(policyHead({ ...zero }, { gaps: [], edgeOnly: { total: 0, corps: [], waiting: 1 } })).toMatch(/셀 수 있는/);
    expect(policyHead({ ...zero }, { gaps: [gaps[1]], edgeOnly: null })).toBe('이 종류의 대상 서버가 없습니다.'); expect(policyHead(full, { gaps: [gaps[1]], edgeOnly: null })).toBe('대상 2대 가운데 2대(100.0%)에 난수 비밀번호가 적용돼 있습니다.'); expect(policyHead(full, { gaps: [], edgeOnly: { total: 0, corps: [], waiting: 0 } })).toMatch(/\(100\.0%\)/); expect(policyHead(full, { gaps: [], edgeOnly: { total: 3, corps: [], waiting: 0 } })).toMatch(/세지 못한 서버가 있어/);
    expect(policyHead(cnt, d)).toBe('대상 4대 가운데 1대(25.0%)에 난수 비밀번호가 적용돼 있습니다.'); expect(policyNotes({ gaps: [], edgeOnly: null, empty: ['X'] })).toEqual([]); expect(policyNotes({ empty: ['X'] })).toEqual(['이 종류의 서버가 하나도 없는 법인: X — 아직 수집하지 못했을 수 있어 위 숫자에 들어 있지 않습니다.']);
    expect(policyCorpRows(policy)).toEqual([{ ...policy.corps[0], edgeN: 0, partial: false }]); expect(policyCorpRows({ corps: d.corps, gaps: [{ ...gaps[0], name: 'DE-MUC' }] }).map((c) => c.partial)).toEqual([false, true]);
  });
  it('까닭이 있는 상태는 까닭을 함께 말한다 — 서버 줄(note)과 계정 줄(whyText) · 엣지 칸은 iDRAC 에만', async () => {
    const whyText = '수집기가 이 비밀번호로 접속하다 거부돼 멈춰 있습니다'; H.api.fetchJson = async () => ({ ...policy, edgeOnly: null, gaps: [], empty: [], rows: [row('s-rej', 'rejected', { note: whyText, accounts: [{ account: 'root', status: 'rejected', method: 'random', changedAt: NOW, why: 'auth-stop', whyText }, { account: 'old', status: 'none', method: '', changedAt: null, gone: true, whyText: '가장 최근 사전 점검에서 이 서버에 없는 계정으로 읽혔습니다' }] })] });
    const rt = await open(PwPolicy, { go() {}, onNew() {} }); const cells = [...walk(all(rt, (e) => e.type === 'tr' && textOf(e).startsWith('s-rej'))[0])].filter((e) => e.type === 'td').map(textOf); expect(cells[5]).toBe(`바꾼 값이 거부됨${whyText}`); expect(cells[6]).toMatch(new RegExp(`^root — 바꾼 값이 거부됨 · 무작위 · .+ — ${whyText}old — 변경 기록 없음 — 가장 최근 사전 점검에서`)); expect(textOf(rt.out)).not.toContain('엣지에만 등록'); expect(textOf(rt.out)).not.toContain('들어 있지 않은 법인'); unmount(rt);
  });
  it('서버 등록부를 읽지 못한 답 — 법인이 아니라 물리 서버 전체를 세지 못했다고 말하고, 법인별 비율에도 100% 를 남기지 않는다', async () => {
    const full = { ...zero, total: 2, ok: 2 }; const reg = { corp: '', name: '물리 서버 전체', code: 'registry', text: '서버 등록부를 읽지 못해 물리 서버를 세지 않았습니다' }; const miss = { corp: 'v2', name: 'PL-WAW', code: 'unreachable', text: 'vCenter 에 연결되지 않습니다' };
    const d = { ...policy, total: full, corps: [{ corp: 'vcA', corpName: 'KR-SEL', ...full }, { corp: 'vcB', corpName: 'DE-MUC', ...full }], empty: [], stale: [], gaps: [reg], edgeOnly: null };
    H.api.fetchJson = async () => d; const rt = await open(PwPolicy, { go() {}, onNew() {} }); const t = textOf(rt.out); const tr = (n) => textOf(all(rt, (e) => e.type === 'tr' && textOf(e).startsWith(n))[0]);
    expect(textOf(attr(rt, 'data-pw-policy-head'))).toMatch(/세지 못한 서버가 있어 비율은 적지 않습니다/); expect(tr('KR-SEL')).toMatch(/22—/); expect(tr('DE-MUC')).toMatch(/22—/); expect(t).not.toContain('100.0%'); expect(t).toContain('서버 등록부를 읽지 못해 물리 서버를 세지 않았습니다 — '); expect(t).not.toContain('들어 있지 않은 법인'); unmount(rt);
    const both = policyNotes({ ...d, gaps: [miss, reg] }); expect(both).toHaveLength(2); expect(both[0]).toBe('위 숫자에 VM 이 들어 있지 않은 법인: PL-WAW(vCenter 에 연결되지 않습니다)'); expect(both[1]).toMatch(/^서버 등록부를 읽지 못해/); expect(both.join()).not.toMatch(/`|\*\*/);
  });
  it('‘새로 보임’ 표지는 칸 · 거르개와 같은 조건이다 — 난수가 적용된 서버에는 붙이지 않는다', async () => {
    H.api.fetchJson = async () => ({ ...policy, rows: [row('n-ok', 'ok', { firstSeen: NOW - 60 * DAY }), row('n-old', 'old', { firstSeen: NOW - 60 * DAY }), row('n-none', 'none', { firstSeen: NOW })] });
    const rt = await open(PwPolicy, { go() {}, onNew() {} }); const has = (n) => all(rt, (e) => e.type === 'tr' && textOf(e).startsWith(n)).map((e) => textOf(e).includes('새로 보임'))[0]; expect([has('n-ok'), has('n-old'), has('n-none')]).toEqual([false, true, true]); unmount(rt);
  });
  it('새로 보인 서버 수를 모르면(처음 본 때를 적지 못함) 0 이 아니라 ‘—’ 이고 까닭을 말한다', async () => {
    const un = { ...cnt, fresh: null }; H.api.fetchJson = async () => ({ ...policy, total: un, corps: [{ corp: 'vcA', corpName: 'KR-SEL', ...un }, { corp: 'vcB', corpName: 'DE-MUC', ...cnt, fresh: 0 }] });
    const rt = await open(PwPolicy, { go() {}, onNew() {} }); const k = kpi(rt, '새로 보인 서버'); expect([k.props.value, k.props.tone]).toEqual(['—', undefined]); expect(k.props.meta).toMatch(/적지 못해/); const cell = (n) => [...walk(all(rt, (e) => e.type === 'tr' && textOf(e).startsWith(n))[0])].filter((e) => e.type === 'td').at(-1); expect([textOf(cell('KR-SEL')), cell('KR-SEL').props['data-sort'], textOf(cell('DE-MUC'))]).toEqual(['—', '', '0']); unmount(rt);
  });
  it('고를 서버 — 결과를 모르는 서버와 통로 없는 서버는 넣지 않는다', () => { expect(['none', 'other', 'old', 'rejected', 'ok', 'unknown'].map((s) => policyCanPick({ channel: 'ssh', status: s }))).toEqual([true, true, true, true, false, false]); expect(policyCanPick({ channel: 'none', status: 'other' })).toBe(false); });
  it('고른 서버가 없으면 회차 만들기 · 고르기 비우기가 왜 잠겼는지 말한다 — 대상 탭의 같은 단추와 같은 글이다', async () => {
    const rt = await open(PwPolicy, { go() {}, onNew() {} }); const why = () => [/난수로 바꾸는 회차 만들기$/, /^고르기 비우기$/].map((re) => byText(rt, re).props.title);
    expect(why()).toEqual(['표에서 서버를 먼저 고르세요', '고른 서버가 없습니다']); await set(check(rt, 's-none 선택'), true); expect(why()).toEqual([undefined, undefined]); unmount(rt);
  });
  it('CSV · 한꺼번에 고르기도 왜 잠겼는지 말한다 — 아직 읽지 못함 · 보이는 것 가운데 바꿔야 할 서버가 없음', async () => {
    const why = (rt, re) => { const b = byText(rt, re); return [!!b.props.disabled, b.props.title]; }; let give; H.api.fetchJson = () => new Promise((r) => { give = r; });
    const rt = await open(PwPolicy, { go() {}, onNew() {} }); expect(why(rt, /^CSV 내보내기/)).toEqual([true, '아직 현황을 읽지 못했습니다']);
    give({ ...policy, rows: [row('s-ok', 'ok')] }); await flush(); expect(why(rt, /^CSV 내보내기/)).toEqual([false, undefined]); expect(why(rt, /바꿔야 할 0대 고르기$/)).toEqual([true, '보이는 서버 가운데 바꿔야 할 서버가 없습니다']); unmount(rt);
    H.api.fetchJson = async () => ({ ...policy, rows: [row('s-none', 'none')] }); const r2 = await open(PwPolicy, { go() {}, onNew() {} }); expect(why(r2, /바꿔야 할 1대 고르기$/)).toEqual([false, undefined]); unmount(r2);
  });
  it('CSV 권한이 꺼진 관리자에게는 내보내기 단추를 잠그고 까닭을 말한다 — 누르면 늘 거절(HTTP 403)되는 단추를 열어 두지 않는다 · 판정과 글은 다른 화면과 같은 것이다(H-8)', async () => {
    const see = async (user, fetch = async () => policy) => { setCurrentUser(user); H.api.fetchJson = fetch; const rt = await open(PwPolicy, { go() {}, onNew() {} }); const b = byText(rt, /^CSV 내보내기/); const v = [!!b.props.disabled, b.props.title]; unmount(rt); return v; };
    expect(await see({ role: 'admin', permissions: ['tools'] })).toEqual([true, CSV_DENIED_NOTE]); expect(await see({ role: 'admin', permissions: ['tools'] }, () => new Promise(() => {}))).toEqual([true, CSV_DENIED_NOTE]);
    for (const u of [{ role: 'admin', permissions: ['tools', 'data.csv'] }, { role: 'admin', superAdmin: true, permissions: ['tools'] }]) expect(await see(u)).toEqual([false, undefined]);
  });
});

describe.each([['정책 준수', PwPolicy, policy], ['대상', PwTargets, { ok: true, rows: [{ key: 'vm:1', kind: 'vm-linux', name: 's1', ip: '1.1.1.1', corp: 'vcA', corpName: 'KR-SEL', channel: 'guest', ad: 'unknown', exec: 'local' }] }]])('종류를 바꾼 뒤 조회가 실패해도 갇히지 않는다 — %s 탭', (name, Comp, good) => {
  const err = (rt) => all(rt, (e) => ['ErrorBox', 'ReadFail'].includes(e.type?.name))[0]?.props.message; const kinds = (rt) => ['서버 OS', 'ESXi', 'iDRAC'].map((x) => !!byText(rt, new RegExp(`^${x}`)));
  let gate; let down;
  beforeEach(() => { gate = null; down = {}; H.api.fetchJson = async (p, q) => { if (p.endsWith('/extra-targets')) return { ok: true, rows: [] }; if (gate) await gate; if (down[q.kind]) throw new Error(down[q.kind]); return { ...good, kind: q.kind }; }; });
  it('처음부터 실패해도 종류 단추 · 새로고침이 남고, 다시 읽으면 오류가 사라진다', async () => {
    down.os = 'OS 끊김'; const rt = await open(Comp, { go() {}, onNew() {} }); expect(err(rt)).toBe('OS 끊김'); expect(kinds(rt)).toEqual([true, true, true]); expect(textOf(rt.out)).not.toMatch(/읽는 중/);
    let open1; gate = new Promise((r) => { open1 = r; }); await click(byText(rt, /^새로고침$/)); expect(err(rt)).toBeUndefined(); expect(textOf(rt.out)).toMatch(/읽는 중/);   // 눌렀는데 지난 오류가 그대로면 눌린 것인지 알 수 없다
    down = {}; open1(); gate = null; await flush(); expect(textOf(rt.out)).not.toMatch(/읽는 중/); expect(err(rt)).toBeUndefined(); expect(byText(rt, /^새로고침$/)).toBeTruthy(); unmount(rt);
  });
  it('앞 종류의 오류 · 표를 지금 종류의 것처럼 보이지 않는다 · 읽는 중에도 다른 종류로 갈 수 있다', async () => {
    const rt = await open(Comp, { go() {}, onNew() {} }); expect(err(rt)).toBeUndefined(); const shown = textOf(rt.out).length;
    down.idrac = 'iDRAC 끊김'; await click(byText(rt, /^iDRAC/)); expect(err(rt)).toBe('iDRAC 끊김'); expect(kinds(rt)).toEqual([true, true, true]); expect(textOf(rt.out).length).toBeLessThan(shown);
    let open2; gate = new Promise((r) => { open2 = r; }); await click(byText(rt, /^ESXi/)); expect(err(rt)).toBeUndefined(); expect(textOf(rt.out)).toMatch(/읽는 중/); expect(kinds(rt)).toEqual([true, true, true]);
    open2(); gate = null; await flush(); expect(err(rt)).toBeUndefined(); expect(textOf(rt.out)).not.toMatch(/읽는 중/); unmount(rt);
  });
  it('같은 종류를 다시 눌러도 표가 비지 않는다 · 표가 있을 때의 실패는 옛 값임을 말한다', async () => {
    const rt = await open(Comp, { go() {}, onNew() {} }); const before = textOf(rt.out); await click(byText(rt, /^서버 OS/)); expect(textOf(rt.out)).toBe(before);
    down.os = '끊김'; await click(byText(rt, /^새로고침$/)); expect(all(rt, (e) => e.type?.name === 'StaleNote')[0].props.error).toBe('끊김'); expect(err(rt)).toBeUndefined(); expect(textOf(rt.out)).toBe(before); unmount(rt);
  });
});

describe('새 회차 — 공통 계정 나누기', () => {
  const targets = { rows: [{ key: 'vm:1', kind: 'vm-linux', type: 'vm-linux', name: 's1', ip: '1.1.1.1', corp: 'vcA', corpName: 'KR-SEL', channel: 'guest', ad: 'unknown', exec: 'local' }] }; let sent;
  beforeEach(() => { sent = []; H.api.fetchJson = async () => targets; H.api.postJson = async (p, b) => { sent.push(b); return { ok: true, id: 'o1', targets: 1, candidates: 1 }; }; });
  const fill = async (rt) => { await set(all(rt, (e) => e.type === 'input' && /침해 대응/.test(e.props.placeholder || ''))[0], '작전'); all(rt, (e) => e.props?.ariaLabel === '기존 비밀번호 후보 1')[0].props.onChange('x'); await flush(); };
  const create = async (rt) => { await click(byText(rt, /^회차 만들기\(/)); return sent.at(-1); };
  it('기본으로 켜져 있고, 끄면 끈 채로 보낸다 · 정책 화면에서 오면 방식이 무작위다', async () => {
    let rt = await open(PwNew, { preset: { kind: 'os', keys: ['vm:1'], method: 'random' } }); await fill(rt); let b = await create(rt); expect([b.method, b.splitShared]).toEqual(['random', true]); unmount(rt);
    rt = await open(PwNew, {}); await fill(rt); expect(textOf(attr(rt, 'data-pw-split'))).toMatch(/비밀번호만 서버마다 나눈다.*공통 계정에서 떼어 내지 않습니다/); await set(box(rt, /비밀번호만 서버마다 나눈다/), false); b = await create(rt); expect([b.method, b.splitShared]).toEqual(['compose', false]); unmount(rt);
  });
  it('단일 비밀번호 · ESXi 에는 묻지도 보내지도 않는다 · 포탈 저장이 꺼져 있으면 나누지 않는다고 말한다', async () => {
    const rt = await open(PwNew, { status: { ...status, settings: { ...status.settings, credSync: false } } }); await fill(rt); expect(textOf(attr(rt, 'data-pw-split'))).toContain('나누지 않습니다'); await set(box(rt, /^단일 비밀번호/), true); expect(attr(rt, 'data-pw-split')).toBeUndefined(); expect((await create(rt)).splitShared).toBeUndefined();
    await set(box(rt, /^무작위/), true); expect(attr(rt, 'data-pw-split')).toBeTruthy(); await click(byText(rt, /ESXi 호스트/)); expect(attr(rt, 'data-pw-split')).toBeUndefined(); unmount(rt);
  });
});

describe('회차 화면 — 시작 전 안내', () => {
  const op = { id: 'o1', campaign: 'C', title: '', status: 'idle', phase: 'planned', wave: -1, running: false, updatedAt: 1, prechecked: 1, plannedValues: 1, candidates: 1, corps: [{ corp: 'vcA', corpName: 'KR-SEL', summary: { total: 1, by: { pending: 1 } } }], cfg: { method: 'random', pilotCount: 5, scope: {}, splitShared: false }, splits: false, settings: { waves: [100] }, summary: { total: 1, by: { pending: 1 }, active: 0 }, approval: null };
  const typeOtp = async (rt) => { all(rt, (e) => e.type?.name === 'OtpField')[0].props.onChange('123456'); await flush(); return rt; };   // 단추는 본인 OTP 여섯 자리를 넣어야 열린다 — 여기서 보는 것은 그 다음의 잠금이다
  let sent; let previews; let asked;
  const show = async (shared, over = {}, answer = { ok: true, count: 3 }) => {
    sent = []; previews = 0; const o = { ...op, ...over }; H.api.usePolling = () => ({ data: { ok: true, op: o } }); H.api.fetchJson = async (p, q) => { if (!p.endsWith('/wave-preview')) return { ok: true, rows: [] }; previews += 1; asked = q; if (shared instanceof Error) throw shared; return { ok: true, wave: 0, lastWave: 2, count: 3, byCorp: { vcA: 3 }, shared }; };
    H.api.postJson = async (p, b) => { sent.push(b); if (answer instanceof Error) throw answer; return answer; }; const outer = mount(PwRun, { status: { ...status, ops: [o] }, sel: 'o1', setSel() {}, notes: {}, setNotes() {} }); await flush(); const el = all(outer, (e) => e.type?.name === 'OpPanel')[0]; return typeOtp(await open(el.type, el.props));
  };
  const sh = (over) => ({ n: 2, accounts: 1, names: ['법인 공통'], stopped: 0, heldN: 0, heldText: '', mode: 'ask', ...over }); const start = (rt) => byText(rt, /시험 변경 시작$/);
  it('나누기를 끈 회차 — 막은 까닭을 말하고 ‘나누고 시작’ 으로만 시작한다', async () => {
    const rt = await show(sh()); expect(textOf(start(rt))).toBe('나누고 시험 변경 시작'); expect(textOf(attr(rt, 'data-pw-shared'))).toMatch(/공통 계정\(‘법인 공통’\)으로 접속하는 서버 2대가 이번 단계에 있습니다/); await click(start(rt)); expect(sent[0].splitShared).toBe(true); unmount(rt);
  });
  it('켠 회차는 알리고 그대로 시작 · 나눌 수 없으면 단추가 잠긴다 · 없으면 아무 말이 없다', async () => {
    let rt = await show(sh({ mode: 'split', stopped: 1 })); expect(textOf(start(rt))).toBe('시험 변경 시작'); expect(textOf(rt.out)).toMatch(/그 서버만의 비밀번호를 따로 둡니다.*그 가운데 1대는 공통 계정이 정지돼 있어/); await click(start(rt)); expect('splitShared' in sent[0]).toBe(false); unmount(rt);
    rt = await show(sh({ mode: 'split', n: 0, heldN: 2, heldText: '2대 — 이 법인의 접속이 사용 중지돼 있습니다' })); expect(start(rt).props.disabled).toBe(true); expect(textOf(rt.out)).toContain('사용 중지돼 있습니다'); { const n = previews; await click(byText(rt, /^다시 확인$/)); expect(previews).toBe(n + 1); } unmount(rt);
    rt = await show(sh({ n: 0 })); expect(start(rt).props.disabled).toBe(false); expect(attr(rt, 'data-pw-shared')).toBeUndefined(); unmount(rt);
  });
  it('미리보기 뒤에 공통 계정이 바뀌어 서버가 막으면 — 다시 계산해 지금 상태로 보인다', async () => { const rt = await show(sh({ n: 0 }), {}, Object.assign(new Error('막음'), { status: 409, body: { reason: '막음', code: 'PW_SHARED', canSplit: true } })); const n = previews; await click(start(rt)); expect(previews).toBe(n + 1); unmount(rt); });
  it('머리의 ‘나눔’ 은 서버가 준 splits 만 읽는다 — 켜 두었어도 나누지 않는 회차를 나눈다고 하지 않는다', async () => {
    let rt = await show(sh({ mode: 'nosync' }), { cfg: { ...op.cfg, splitShared: true }, splits: false }); expect(textOf(rt.out)).not.toMatch(/공통 계정 서버는 비밀번호 나눔/); expect(textOf(rt.out)).toMatch(/꺼져 있어 나누지 않고/); expect(start(rt).props.disabled).toBe(false); unmount(rt);
    rt = await show(sh({ mode: 'split' }), { splits: true }); expect(textOf(rt.out)).toMatch(/공통 계정 서버는 비밀번호 나눔/); unmount(rt);
  });
  const wait = (over = {}) => ({ approval: { wave: 2, requestedBy: 'a', requestedAt: 1, count: 1234, corps: ['vcB', 'vcA'], approvedBy: '', approvedAt: null, ...over } }); const approve = (rt) => byText(rt, /^승인하고 시작$/); const said = (rt) => textOf(attr(rt, 'data-pw-approval-shared'));
  it('승인 상자 — 요청한 대수와, 요청한 범위로 다시 물은 지금의 안내를 보인다(고정 문장이 아니다)', async () => {
    let rt = await show(sh({ mode: 'split' }), { splits: true, ...wait() }); expect(textOf(rt.out)).toMatch(/대상 1,234대/); expect(asked).toEqual({ corps: '["vcA","vcB"]' }); expect(said(rt)).toMatch(/^승인하면 공통 계정\(‘법인 공통’\)으로 접속하는 서버 2대는 바꾸기 직전에 그 서버만의 비밀번호를/); expect(approve(rt).props.disabled).toBe(false); expect(start(rt)).toBeUndefined(); unmount(rt);
    // 나누지 않는 회차 — ‘승인하면 나눕니다’ 라고 하지 않는다
    rt = await show(sh({ mode: 'nosync' }), { cfg: { ...op.cfg, splitShared: true }, splits: false, ...wait() }); expect(said(rt)).toMatch(/꺼져 있어 나누지 않고/); expect(textOf(rt.out)).not.toMatch(/승인하면/); expect(approve(rt).props.disabled).toBe(false); unmount(rt);
    rt = await show(null, wait({ corps: [], count: null })); expect(asked).toEqual({}); expect(attr(rt, 'data-pw-approval-shared')).toBeUndefined(); expect(textOf(rt.out)).not.toMatch(/확인하는 중|대상 /); expect(approve(rt).props.disabled).toBe(false); unmount(rt);
  });
  it('승인해도 시작하지 못할 요청이면 단추를 잠그고 나아갈 길을 말한다 · 확인하지 못했으면 그렇게 말하고 막지 않는다(서버가 다시 판정한다)', async () => {
    let rt = await show(sh(), wait()); expect(said(rt)).toMatch(/나누지 않는 요청입니다.*‘요청 취소’/); expect(approve(rt).props.disabled).toBe(true); { const n = previews; await click(byText(rt, /^다시 확인$/)); expect(previews).toBe(n + 1); } unmount(rt);
    rt = await show(sh({ mode: 'split', n: 0, heldN: 2, heldText: '2대 — 저장소를 읽지 못했습니다' }), { splits: true, ...wait() }); expect(said(rt)).toMatch(/지금은 승인해도 시작하지 않습니다.*2대 — 저장소를 읽지 못했습니다/); expect(approve(rt).props.disabled).toBe(true); unmount(rt);
    rt = await show(new Error('끊김'), wait()); expect(textOf(rt.out)).toMatch(/있는지 확인하지 못했습니다: 끊김/); expect(approve(rt).props.disabled).toBe(false); unmount(rt);
    rt = await show(sh({ mode: 'split' }), wait({ requestedBy: 'own' })); expect(approve(rt).props.disabled).toBe(true); unmount(rt);
  });
  it('요청이 막 생겼을 때 — 시작 상자의 앞 답(나누지 않으면 막힘)을 그 요청의 것으로 보이지 않는다', async () => {
    const rt = await show(sh()); expect(textOf(attr(rt, 'data-pw-shared'))).toMatch(/이번 단계에 있습니다/); let open1; const gate = new Promise((r) => { open1 = r; }); const o2 = { ...op, splits: true, ...wait({ requestedAt: 5 }) };
    H.api.usePolling = () => ({ data: { ok: true, op: o2 } }); H.api.fetchJson = async (p) => { if (!p.endsWith('/wave-preview')) return { ok: true, rows: [] }; await gate; return { ok: true, wave: 0, lastWave: 2, count: 3, byCorp: { vcA: 3 }, shared: sh({ mode: 'split' }) }; };
    H.render(rt); await flush(); expect(attr(rt, 'data-pw-approval-shared')).toBeUndefined(); expect(textOf(rt.out)).toMatch(/있는지 확인하는 중/); expect(approve(rt).props.disabled).toBe(false); open1(); await flush(); expect(said(rt)).toMatch(/^승인하면/); unmount(rt);
  });
  it('승인이 공통 계정 때문에 막히면(서버가 요청을 지운다) 다음 단계를 다시 계산한다 · 다른 거절은 그대로', async () => {
    const no = (code) => Object.assign(new Error('막음'), { status: 409, body: { reason: '막음', ...(code ? { code } : {}) } });
    let rt = await show(sh({ n: 0 }), wait(), no('PW_SHARED')); let n = previews; await click(approve(rt)); expect(previews).toBe(n + 1); unmount(rt);
    rt = await show(sh({ n: 0 }), wait(), no('')); n = previews; await click(approve(rt)); expect(previews).toBe(n); unmount(rt);
  });
  it('문구 — 단일 · 저장 꺼짐은 막지 않고 알린다 · 이름은 다섯까지', () => {
    expect([sharedNotice(sh({ mode: 'single' })).block, sharedNotice(sh({ mode: 'nosync', heldN: 3 })).block, sharedNotice(sh({ mode: 'ask', heldN: 1, heldText: 'x' })).split, sharedNotice(null)]).toEqual([false, false, false, null]); expect(['single', 'nosync', 'split', 'ask'].map((mode) => [sharedNotice(sh({ mode, n: 0 })), approvalNotice(sh({ mode, n: 0 }))])).toEqual([[null, null], [null, null], [null, null], [null, null]]);
    for (const mode of ['single', 'nosync']) expect(sharedNotice(sh({ mode, n: 0, heldN: 3, heldText: 'x' }))).toBeNull();   // ‘서버 0대가 있습니다’ 라고 하지 않는다
    for (const mode of ['split', 'ask']) expect(sharedNotice(sh({ mode })).text).toMatch(/공통 계정은 그대로 쓰고.*쓸 수 있는 기능 · 법인 사용 중지도 그대로/);
    expect(sharedNotice(sh({ accounts: 7, names: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] })).text).toContain('‘e’ 외 2개');
  });
});

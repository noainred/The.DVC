/**
 * 17회차(반증 W16-4 — 시험 공백): GPU 수집 진단 · VM별 계정 화면의 **연결(JSX)** 을 그려서 본다.
 *   16회차 글 · 판정은 순수 함수(gpuGuestAcctText.js)만 시험했고, 화면이 그 함수를 부르는 줄 — '실패한 VM만' 이 failOnlyRows 를 쓰는지 · 행 상한(API resultsCap)을 넘기는지 ·
 *   SSH 거부 기록 줄 · 안내 줄에 view 를 넘기는지 · 실행 로그의 skip 표지 · '이 VM 판정에 쓰지 않음' 두 곳 — 은 어떤 시험도 보지 않아 변이 7/7 이 살아남았다(J1 ~ J7).
 *   여기서는 audit2741j · audit2733k 와 같은 **아주 작은 훅 실행기**로 화면 함수를 부르고(효과 · setState 다시 그리기), 자식 컴포넌트(VcDiag · TestResult)는
 *   실행기가 남긴 요소 그대로 react-dom/server 로 그린다(요소의 props 가 화면이 실제로 넘긴 값이다). 레이아웃 · 실제 DOM 은 보지 못한다(Chromium 몫).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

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

vi.mock('../api.js', async (orig) => {
  const real = await orig();
  const call = (name) => (...a) => (H.api[name] ? H.api[name](...a) : real[name](...a));
  return {
    ...real,
    usePolling: (...a) => H.api.usePolling(...a),
    fetchJson: call('fetchJson'), postJson: call('postJson'), putJson: call('putJson'), delJson: call('delJson'),
    patchJson: call('patchJson'), downloadFile: call('downloadFile'),
    toolAllowed: () => true, canCsv: () => true, hasRole: () => true, can: () => true,
    getCurrentUser: () => ({ username: 'admin', role: 'admin' }),
  };
});

if (typeof globalThis.window === 'undefined') {
  globalThis.window = {
    location: { hash: '' },
    history: { replaceState() {} },
    addEventListener() {}, removeEventListener() {},
    confirm: () => true,
  };
}

// ── 실행기 도우미(audit2733k 와 같은 모양) ────────────────────────────────────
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
const routes = (table) => (path, ...rest) => {
  const p = String(path).split('?')[0];
  const key = Object.keys(table).find((k) => k === path || k === p);
  if (!key) return Promise.resolve({});
  const v = table[key];
  return typeof v === 'function' ? v(path, ...rest) : Promise.resolve(v);
};


beforeEach(() => {
  H.api = {
    usePolling: () => ({ data: null, error: null, errorInfo: null, loading: true }),
    fetchJson: () => new Promise(() => {}),
  };
});
const fnName = (e) => (typeof e?.type === 'function' ? e.type.name : '');
const html = (el) => renderToStaticMarkup(el);
const vmNames = (h) => [...h.matchAll(/<td><b>([^<]+)<\/b><\/td>/g)].map((m) => m[1]);

// 폴러 글의 머리(묶음 사이 약속 — 실제 폴러 글과의 대조는 서버 시험 ossecDbg17Rb)
const HELD = '이 VM 의 SSH 가 그 계정을 거부한 기록이 있어 SSH 로 넘어가지 않았습니다(sshd 의 허용 계정 · PAM 설정 확인)';
const PEND = 'SSH 가 그 계정을 거부했고 게스트 작업 확인을 아직 보내지 못했습니다(계정이 맞는지 아직 모릅니다)';
const UNREAD = '정지 기록 파일을 읽지 못해 이번 수집을 건너뜁니다 — 인증 실패가 확인된 것이 아닙니다(다음 수집이 다시 봅니다)';
const okRow = (i) => ({ vm: `ok-${i}`, host: 'h1', os: 'Linux', account: 'root(vc)·auto', ok: true, util: 10, mem: 20, gpus: 1 });
/** 행 상한(200)에 닿은 진단 한 칸 — 실패 1 · 계정 판정 건너뜀 1(서버 집계는 9) · 못 읽음 1 · 확인 통함 1(auto) · 판정 대기 1('SSH 직접' — 서버 집계 sshPendingVms 는 3) · 나머지 성공. */
function capDiag() {
  const rows = [
    { vm: 'fail-1', host: 'h1', os: 'Linux', account: 'root(vc)·auto', ok: false, error: '게스트작업: nvidia-smi 결과 없음' },
    { vm: 'skip-1', host: 'h1', os: 'Linux', account: 'root(vc)', ok: false, acctSkipped: true, error: '같은 게스트 계정의 거부가 이어져 그 계정을 멈췄습니다 — 계정을 고치면 자동 재개합니다' },
    { vm: 'unread-1', host: 'h1', os: 'Linux', account: 'root(vc)', ok: false, acctSkipped: true, error: UNREAD },
    { vm: 'held-1', host: 'h1', os: 'Linux', account: 'root(vc)·auto', ok: false, error: `게스트작업: nvidia-smi 결과 없음 / SSH: ${HELD}` },
    { vm: 'pend-1', host: 'h1', os: 'Linux', account: 'root(vc)·ssh', ok: false, error: `SSH: ${PEND}` },
  ];
  while (rows.length < 200) rows.push(okRow(rows.length));
  return { vcId: 'vc-a', stage: '완료', at: 1, counts: {}, results: rows, acctSkippedVms: 9, acctUnread: 1, resultsOmitted: 5, sshPendingVms: 3 };
}
const okDiag = () => ({ vcId: 'vc-b', stage: '완료', at: 1, counts: {}, results: Array.from({ length: 200 }, (_, i) => okRow(i)), resultsOmitted: 37 });

describe('W16-4 GPU 수집 진단 — 화면이 판정 · API 값을 넘기고 그 글을 그린다', () => {
  const open = async () => {
    const { default: GpuGuestDiag } = await import('./GpuGuestDiag.jsx');
    H.api.fetchJson = routes({
      '/admin/gpu-guest/diag': { local: { at: 1, vcenters: [capDiag(), okDiag()] }, agents: [], resultsCap: 200, coolMin: 30 },
      '/vcenters': [{ id: 'vc-a', name: 'A' }, { id: 'vc-b', name: 'B' }],
    });
    const rt = mount(GpuGuestDiag, {}); await flush();
    return rt;
  };
  const diags = (rt) => all(rt, (e) => fnName(e) === 'VcDiag');
  const failOnlyBox = (rt) => all(rt, (e) => e.type === 'input' && e.props?.type === 'checkbox' && typeof e.props.onChange === 'function')[0];

  it('J2 — 행 상한 · 식힘은 API 값을 그대로 넘긴다(VcDiag 의 cap · coolMin) · 그 값으로 상한 줄을 그린다', async () => {
    const rt = await open();
    const [a, b] = diags(rt);
    expect(a.props.cap).toBe(200);
    expect(a.props.coolMin).toBe(30);
    expect(b.props.cap).toBe(200);
    expect(html(a)).toMatch(/결과 표는 vCenter 마다 앞 200건까지만 싣습니다 — 표에 싣지 않은 결과가 5건 있습니다/);
    unmount(rt);
  });
  it("J1 · W14-5 — '실패한 VM만' 은 건너뜀 행(계정 판정 · 정지 기록 못 읽음)을 빼고 실패 행만 · 체크가 VcDiag 에 닿는다", async () => {
    const rt = await open();
    expect(diags(rt)[0].props.failOnly).toBe(false);
    expect(vmNames(html(diags(rt)[0]))).toContain('skip-1');
    failOnlyBox(rt).props.onChange({ target: { checked: true } }); await flush();
    const [a] = diags(rt);
    expect(a.props.failOnly).toBe(true);
    expect(vmNames(html(a)).sort()).toEqual(['fail-1', 'held-1', 'pend-1']);
    unmount(rt);
  });
  it("W16-3 — 행 상한에 닿은 표의 '실패한 VM만' 빈 표는 '실패한 VM 없음' 이라고 단정하지 않는다", async () => {
    const rt = await open();
    failOnlyBox(rt).props.onChange({ target: { checked: true } }); await flush();
    const h = html(diags(rt)[1]);
    expect(h).toMatch(/표에 실린 행에는 실패한 VM 이 없습니다\(표에 싣지 않은 결과 37건은 이 거르기로 볼 수 없습니다\)/);
    expect(h).not.toMatch(/>실패한 VM 없음/);
    unmount(rt);
  });
  it('J3 · R16-M1 — SSH 거부 기록 줄: 확인 통함과 판정 대기를 따로 그린다(대기는 계정이 맞다고 말하지 않는다)', async () => {
    const rt = await open();
    const h = html(diags(rt)[0]);
    expect(h).toMatch(/VM 1대는 SSH 로 넘어가지 않았습니다 — 확인 통함\(sshd 만 거부 · 계정은 맞음\)/);
    expect(h).toMatch(/VM 3대는 SSH 로 넘어가지 않았습니다 — 판정 대기\(계정이 맞는지 아직 확인하지 못함\)/);   // 서버 집계(sshPendingVms)를 넘긴다
    expect(h).toMatch(/진단 집계는 3대이고 아래 표의 실패 행은 1행입니다/);
    expect(h).toMatch(/방식 ‘SSH 직접’ 인 1대는 수집하지 않았습니다/);
    expect(h).not.toMatch(/SSH 폴백만 멈춤/);
    unmount(rt);
  });
  it('J4 · W14-6 — 안내 줄에 행 상한 view 를 넘긴다(잘렸으면 "그 VM 행에 있습니다" 라고 단정하지 않는다)', async () => {
    const rt = await open();
    const h = html(diags(rt)[0]);
    expect(h).toMatch(/계정 판정으로 VM 9대의 수집을 건너뛰었습니다/);
    expect(h).toMatch(/아래 표에는 건너뜀 행이 1개만 있습니다/);
    expect(h).not.toMatch(/사유는 아래 표의 그 VM 행에 있습니다\./);
    unmount(rt);
  });
  it("W16-5 — 머리 표지 · 행 머리가 '정지 기록 못 읽음' 을 '계정 판정' 건너뜀과 나눈다", async () => {
    const rt = await open();
    const h = html(diags(rt)[0]);
    expect(h).toMatch(/>건너뜀 1</);
    expect(h).toMatch(/>기록 못 읽음 1</);
    expect(h).toMatch(/건너뜀\(정지 기록 못 읽음\) · 정지 기록 파일을 읽지 못해/);
    expect(h).toMatch(/건너뜀\(계정 판정\) · 같은 게스트 계정의 거부가/);
    expect(h).not.toMatch(/건너뜀\(계정 판정\) · 정지 기록 파일을/);
    unmount(rt);
  });
});

describe('W16-4 VM별 계정 — 실행 로그의 skip 표지 · 이 VM 판정에 쓰지 않음(결과 칸 · 판정 줄)', () => {
  const VMS = { vms: ['1', '2', '3'].map((n) => ({ id: `vc1:vm-${n}`, name: `gpu-vm-${n}`, host: 'esx-1', powerState: 'POWERED_ON', toolsStatus: 'RUNNING', guestOS: 'Ubuntu', ipAddresses: ['10.0.0.5'] })) };
  const RESULTS = [
    // 옛 서버의 건너뜀 줄('✗ 건너뜀') — 행이 acctSkipped 면 실패 색이 아니다(skip 표지)
    { vmId: 'vc1:vm-1', login: false, read: false, acctSkipped: true, error: '같은 게스트 계정이 앞서 거부돼', trace: [{ t: 1, msg: '✗ 건너뜀 — 같은 게스트 계정이 앞서 거부돼(옛 서버)' }] },
    // 그 VM 이 보고한 IP 가 아닌 곳의 SSH 로그인(notEvidence) — 로그인 ✓ · 읽기 실패
    { vmId: 'vc1:vm-2', login: true, read: false, notEvidence: true, error: 'nvidia-smi 결과 없음', trace: [{ t: 2, msg: 'ℹ SSH 로그인은 됐지만 …' }] },
    { vmId: 'vc1:vm-3', login: false, read: false, error: 'SSH 인증 실패', trace: [{ t: 3, msg: '✗ SSH 인증 실패' }] },
  ];
  const open = async () => {
    const { VmCredManager } = await import('./gpu-guest/VmCredManager.jsx');
    H.api.fetchJson = (path) => (String(path).startsWith('/admin/gpu-guest/vms') ? Promise.resolve(structuredClone(VMS)) : Promise.resolve({}));
    H.api.postJson = (path) => (path === '/admin/gpu-guest/test' ? Promise.resolve({ results: structuredClone(RESULTS) }) : Promise.resolve({}));
    const rt = mount(VmCredManager, { vcs: [{ id: 'vc1', name: 'VC1' }], vcenters: {}, collectMethod: 'auto', onSavedShared: () => {}, deployAgent: '' });
    await flush();
    const pick = all(rt, (e) => typeof e.props?.onChange === 'function' && textOf(e).includes('법인(vCenter) 선택'))[0];
    pick.props.onChange({ target: { value: 'vc1' } }); await flush();
    btn(rt, (e) => textOf(e).startsWith('⚡')).props.onClick(); await flush();
    return rt;
  };
  const logLines = (rt) => all(rt, (e) => e.type === 'pre')[0]?.props.children.map((d) => ({ tone: d.props['data-tone'], text: textOf(d) })) || [];

  it('J5 — 행이 계정 판정 건너뜀이면 그 행의 줄은 skip 색(옛 서버의 ✗ 건너뜀 줄도) · 다른 행의 ✗ 는 실패 색', async () => {
    const rt = await open();
    const ls = logLines(rt);
    const old = ls.find((l) => l.text.includes('[gpu-vm-1] ✗ 건너뜀'));
    expect(old?.tone).toBe('skip');
    expect(ls.find((l) => l.text.includes('[gpu-vm-1] = ⏭ 건너뜀'))?.tone).toBe('skip');
    expect(ls.find((l) => l.text.includes('[gpu-vm-3] ✗ SSH 인증 실패'))?.tone).toBe('bad');
    expect(ls.find((l) => l.text.includes('[gpu-vm-2] ℹ'))?.tone).toBe('info');
    unmount(rt);
  });
  it('J7 — 판정 줄 꼬리 "(이 VM 의 계정 판정 · 정지 기록에는 쓰지 않음)" 은 notEvidence 행에만', async () => {
    const rt = await open();
    const ls = logLines(rt);
    expect(ls.find((l) => l.text.includes('[gpu-vm-2] = '))?.text).toMatch(/\(이 VM 의 계정 판정 · 정지 기록에는 쓰지 않음\)$/);
    expect(ls.find((l) => l.text.includes('[gpu-vm-3] = '))?.text).not.toMatch(/쓰지 않음/);
    unmount(rt);
  });
  it('J6 — 결과 칸(TestResult)에 서버 행이 그대로 닿고 notEvidence 면 "이 VM 판정에 쓰지 않음"', async () => {
    const rt = await open();
    const cells = all(rt, (e) => fnName(e) === 'TestResult');
    const byVm = Object.fromEntries(cells.map((e) => [e.props.t?.vmId, html(e)]));
    expect(byVm['vc1:vm-2']).toMatch(/이 VM 판정에 쓰지 않음/);
    expect(byVm['vc1:vm-2']).toMatch(/로그인 ✓/);
    expect(byVm['vc1:vm-3']).not.toMatch(/쓰지 않음/);
    expect(byVm['vc1:vm-1']).toMatch(/건너뜀: 같은 게스트 계정이 앞서 거부돼/);
    unmount(rt);
  });
  it('R16-M1 — 아래 안내 줄이 SSH 거부 기록을 확인 통함 · 판정 대기 두 갈래로 말한다', async () => {
    const rt = await open();
    const t = textOf(rt.out);
    expect(t).toMatch(/확인 통함/);
    expect(t).toMatch(/판정 대기/);
    expect(t).toMatch(/계정이 맞는지 모름/);
    expect(t).not.toMatch(/게스트 작업은 받아들였는데 SSH 가 거부한 기록\)은 sshd 설정을 고친 뒤/);
    unmount(rt);
  });
});

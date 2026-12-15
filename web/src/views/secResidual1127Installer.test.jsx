/**
 * 보안 잔여 11-27 G4 후속(반증 2회차 [12]) — 엣지 배포 화면(에이전트 추가 · 현황 · 대량 배포)의 설치 패키지 판 경고와 '낮은 판 설치 패키지 허용'.
 * 서버(agent/deploy.js)는 중앙보다 낮은 판의 설치 패키지를 SSH 전에 거절한다 — 화면은 미리 경고하고, 허용을 켰을 때만 요청에 정확히 true 를 싣는다.
 * 실행기는 audit2733k 와 같은 아주 작은 훅 실행기다(node 환경 · DOM 없음 — 레이아웃은 Chromium 몫).
 * 반증 3회차 must: 예전 시험은 postJson 을 **resolve 하는 가짜**로 바꿔, 실제 postJson 이 400 을 던지고 catch 가 거절 코드를 버리는 것을 가렸다.
 *   이제 postJson 은 실제 api.js 것이고 fetch 만 대역이다(서버와 같은 상태 코드 — 거절 · SSH 실패는 400, 전체 배포 · 대량 배포는 200).
 */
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

vi.mock('../api.js', async (orig) => {
  const real = await orig();
  const call = (name) => (...a) => (H.api[name] ? H.api[name](...a) : real[name](...a));
  return {
    ...real,
    usePolling: (...a) => H.api.usePolling(...a),
    fetchJson: call('fetchJson'), postJson: call('postJson'), putJson: call('putJson'), delJson: call('delJson'),
    patchJson: call('patchJson'), downloadFile: call('downloadFile'),
    toolAllowed: () => true, canCsv: () => true, hasRole: () => true, getCurrentUser: () => ({ username: 'admin', role: 'admin' }),
  };
});

// useHashTab(AgentDeploy) 가 window 를 읽는다 — node 환경에는 없으므로 최소한만 둔다.
if (typeof globalThis.window === 'undefined') {
  globalThis.window = {
    location: { hash: '' },
    history: { replaceState() {} },
    addEventListener() {}, removeEventListener() {},
    confirm: () => true,
  };
}

// ── 실행기 도우미 ─────────────────────────────────────────────────────────────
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
/** 경로 → 응답 표(함수면 호출 결과). 없는 경로는 빈 객체. */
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


// 실제 api.js postJson 을 쓴다 — authHeaders 가 저장소를 읽으므로 node 환경에 최소한만 둔다.
if (!globalThis.localStorage) { const m = new Map(); globalThis.localStorage = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; }
if (!globalThis.sessionStorage) globalThis.sessionStorage = globalThis.localStorage;
/** fetch 대역 — handler(경로, 본문) → [상태 코드, 응답 본문]. 보낸 것은 posted 에 [경로, 본문] 으로 쌓인다. */
function serve(posted, handler) {
  globalThis.fetch = async (url, init) => {
    const p = String(url).replace(/^\/api/, '');
    const b = init?.body ? JSON.parse(init.body) : {};
    posted.push([p, b]);
    const [status, data] = await handler(p, b);
    return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
  };
}

const OLDER = { available: true, name: 'vmware-portal-offline-3.70.0-el9-x64.tar.gz', sizeBytes: 1048576, version: '3.70.0', centralVersion: '3.80.0', versionRelation: 'older' };
const SAME = { ...OLDER, name: 'vmware-portal-offline-3.80.0-el9-x64.tar.gz', version: '3.80.0', versionRelation: 'same' };
const base = {
  '/admin/packages': {}, '/admin/central-token': {}, '/admin/agent-deploy/defaults': {},
  '/admin/vcenters': { vcenters: [] }, '/admin/datacenters': { datacenters: [] },
  '/admin/agent-deploy/targets': { targets: [{ id: 't1', host: '10.0.0.9', port: 22, username: 'root', agentName: 'e9' }] },
  '/admin/agent-deploy/bulk': { runs: [] }, '/admin/agent-deploy/bulk/presets': { presets: [], defaultPreset: 'host-name-user-pass' },
  '/admin/agent-deploy/collector-sync': { rows: [], orphans: [], summary: {} },
};
const allowBox = (rt) => all(rt, (e) => e.type === 'label' && textOf(e).includes('낮은 판 설치 패키지 허용'))
  .map((l) => [...walk(l)].find((x) => x.type === 'input' && x.props.type === 'checkbox')).find(Boolean);
// 서버(agent/deploy.js)가 돌려주는 거절 본문 — 상태 코드 400
const REFUSE_AUTO = { ok: false, code: 'installer-older', installer: OLDER.name, installerVersion: '3.70.0', centralVersion: '3.80.0',
  reason: '설치 패키지의 판(3.70.0)이 중앙 판(3.80.0)보다 낮아 배포하지 않았습니다 — … 일부러 낮은 판으로 설치하려면 ‘낮은 판 설치 패키지 허용’ 을 켜고 다시 실행하세요.' };
const REFUSE_EXPLICIT = { ...REFUSE_AUTO, installerExplicit: true,
  reason: '설치 패키지의 판(3.70.0)이 중앙 판(3.80.0)보다 낮아 배포하지 않았습니다 — … 이 배포는 지정한 설치 패키지 경로의 파일을 그대로 씁니다 … ‘설치 패키지 경로’ 를 비워(저장된 대상은 대상 편집에서) 자동 선택을 쓰게 하거나 중앙 판 이상의 파일 경로로 바꾼 뒤 다시 배포하세요. 일부러 …' };
const SSH_FAIL = { ok: false, reason: 'SSH 접속 실패: connect ECONNREFUSED', installerVersion: '3.70.0', centralVersion: '3.80.0', olderInstallerAllowed: true };
const typeHost = async (rt) => {
  const hostInput = all(rt, (e) => e.type === 'input' && e.props.placeholder === '10.30.0.21')[0];
  hostInput.props.onChange({ target: { value: '10.30.0.21', type: 'text' } }); await flush();
};
const click = async (rt, label) => { btn(rt, (e) => textOf(e) === label).props.onClick(); await flush(); };

describe('에이전트 추가/변경 — 설치 패키지 판 경고 · 허용 표지', () => {
  it('낮은 판 → 경고(판 둘 · 받을 탭) · 허용 칸 · 꺼 두면 false, 켜면 true · 그 배포 뒤에는 다시 꺼진다', async () => {
    const { default: AgentDeploy } = await import('./AgentDeploy.jsx');
    window.location.hash = '#/settings/agent-deploy/add';
    const posted = [];
    H.api.fetchJson = routes({ ...base, '/admin/agent-deploy/installer': OLDER });
    serve(posted, (p, b) => (b.allowOlderInstaller === true ? [400, SSH_FAIL] : [400, REFUSE_AUTO]));
    const rt = mount(AgentDeploy, {}); await flush();
    const t = textOf(rt.out);
    expect(t).toContain('판 3.70.0 · 중앙 3.80.0');
    expect(t).toContain('판(‘3.70.0’)이 중앙 판(‘3.80.0’)보다 낮습니다');
    expect(btn(rt, (e) => textOf(e) === '설치 패키지 받으러 가기')).toBeTruthy();
    const box = allowBox(rt);
    expect(box, '허용 칸').toBeTruthy();
    expect(box.props.checked).toBe(false);
    await typeHost(rt);
    await click(rt, '배포 + 설치');
    expect(posted.at(-1)[0]).toBe('/admin/agent-deploy');
    expect(posted.at(-1)[1].allowOlderInstaller).toBe(false);
    expect(textOf(rt.out)).toContain('보다 낮아 배포하지 않았습니다');
    allowBox(rt).props.onChange({ target: { checked: true } }); await flush();
    await click(rt, '배포 + 설치');
    expect(posted.at(-1)[1].allowOlderInstaller).toBe(true);
    // 반증 3회차 nit(8): '이번 배포에만' — 배포가 끝나면(성공이든 실패든) 칸이 다시 꺼진다
    expect(allowBox(rt).props.checked, '배포 뒤 꺼짐').toBe(false);
    expect(textOf(rt.out)).toContain('ECONNREFUSED');
    await click(rt, '배포 + 설치');
    expect(posted.at(-1)[1].allowOlderInstaller).toBe(false);
    unmount(rt);
  });
  it('반증 must — 자동 선택은 같은 판 · 지정한 경로가 옛 판이라 400 으로 거절되면 허용 칸이 열리고 경로를 비우라는 사유가 보인다', async () => {
    const { default: AgentDeploy } = await import('./AgentDeploy.jsx');
    window.location.hash = '#/settings/agent-deploy/add';
    const posted = [];
    H.api.fetchJson = routes({ ...base, '/admin/agent-deploy/installer': SAME });
    serve(posted, (p, b) => (b.allowOlderInstaller === true ? [400, SSH_FAIL] : [400, REFUSE_EXPLICIT]));
    const rt = mount(AgentDeploy, {}); await flush();
    expect(allowBox(rt)).toBeFalsy();
    await typeHost(rt);
    const pathInput = all(rt, (e) => e.type === 'input' && e.props.placeholder === '(비우면 자동 선택)')[0];
    pathInput.props.onChange({ target: { value: '/opt/pkgs/vmware-portal-offline-3.70.0-el9-x64.tar.gz', type: 'text' } }); await flush();
    await click(rt, '배포 + 설치');
    expect(posted.at(-1)[1].installerPath).toContain('3.70.0');
    expect(posted.at(-1)[1].allowOlderInstaller).toBe(false);
    const t = textOf(rt.out);
    expect(t).toContain('‘설치 패키지 경로’ 를 비워');
    expect(allowBox(rt), '400 거절 뒤 허용 칸').toBeTruthy();
    allowBox(rt).props.onChange({ target: { checked: true } }); await flush();
    await click(rt, '배포 + 설치');
    expect(posted.at(-1)[1].allowOlderInstaller).toBe(true);
    unmount(rt);
  });
  it('같은 판 → 경고 · 허용 칸 없음 · false 를 보낸다', async () => {
    const { default: AgentDeploy } = await import('./AgentDeploy.jsx');
    window.location.hash = '#/settings/agent-deploy/add';
    const posted = [];
    H.api.fetchJson = routes({ ...base, '/admin/agent-deploy/installer': SAME });
    serve(posted, () => [200, { ok: true, active: 'active' }]);
    const rt = mount(AgentDeploy, {}); await flush();
    expect(textOf(rt.out)).not.toContain('보다 낮습니다');
    expect(allowBox(rt)).toBeFalsy();
    await typeHost(rt);
    await click(rt, '배포 + 설치');
    expect(posted.at(-1)[1].allowOlderInstaller).toBe(false);
    unmount(rt);
  });
  it('함께 찾은 것 — 400 으로 끝난 배포의 실행 로그 · glibc 가 화면에 남는다(예전 catch 는 사유만 남겼다)', async () => {
    const { default: AgentDeploy } = await import('./AgentDeploy.jsx');
    window.location.hash = '#/settings/agent-deploy/add';
    const posted = [];
    H.api.fetchJson = routes({ ...base, '/admin/agent-deploy/installer': SAME });
    serve(posted, () => [400, { ok: false, reason: 'install.sh 실패(종료 1)', glibc: '2.28', log: '[install] 단계 3 — 서비스 등록 실패' }]);
    const rt = mount(AgentDeploy, {}); await flush();
    await typeHost(rt);
    await click(rt, '배포 + 설치');
    const t = textOf(rt.out);
    expect(t).toContain('install.sh 실패(종료 1)');
    expect(t).toContain('[install] 단계 3 — 서비스 등록 실패');
    expect(t).toContain('glibc: 2.28');
    unmount(rt);
  });
});

describe('에이전트 현황 — 저장된 대상 배포 · 전체 배포도 같은 표지', () => {
  it('낮은 판 경고가 현황 탭에도 보이고, 켜면 전체 배포 본문이 true · 그 뒤 꺼져 대상 배포는 다시 켜야 true', async () => {
    const { default: AgentDeploy } = await import('./AgentDeploy.jsx');
    window.location.hash = '#/settings/agent-deploy/status';
    const posted = [];
    H.api.fetchJson = routes({ ...base, '/admin/agent-deploy/installer': OLDER });
    serve(posted, (p) => (p === '/admin/agent-deploy/deploy-all' ? [200, { ok: true, deployed: 0, total: 1, results: [] }] : [400, SSH_FAIL]));
    const rt = mount(AgentDeploy, {}); await flush();
    expect(textOf(rt.out)).toContain('보다 낮습니다');
    await click(rt, '전체 배포');
    expect(posted.at(-1)).toEqual(['/admin/agent-deploy/deploy-all', { allowOlderInstaller: false }]);
    allowBox(rt).props.onChange({ target: { checked: true } }); await flush();
    await click(rt, '전체 배포');
    expect(posted.at(-1)).toEqual(['/admin/agent-deploy/deploy-all', { allowOlderInstaller: true }]);
    expect(allowBox(rt).props.checked, '전체 배포 뒤 꺼짐').toBe(false);
    await click(rt, '배포');
    expect(posted.at(-1)).toEqual(['/admin/agent-deploy/targets/t1/deploy', { allowOlderInstaller: false }]);
    allowBox(rt).props.onChange({ target: { checked: true } }); await flush();
    await click(rt, '배포');
    expect(posted.at(-1)).toEqual(['/admin/agent-deploy/targets/t1/deploy', { allowOlderInstaller: true }]);
    expect(allowBox(rt).props.checked, '대상 배포 뒤 꺼짐').toBe(false);
    await click(rt, '배포');
    expect(posted.at(-1)).toEqual(['/admin/agent-deploy/targets/t1/deploy', { allowOlderInstaller: false }]);
    unmount(rt);
  });
  it('반증 must — 자동 선택은 같은 판이어도 저장된 대상의 옛 지정 경로가 400 으로 거절되면 허용 칸을 연다(실제 postJson)', async () => {
    const { default: AgentDeploy } = await import('./AgentDeploy.jsx');
    window.location.hash = '#/settings/agent-deploy/status';
    const posted = [];
    H.api.fetchJson = routes({ ...base, '/admin/agent-deploy/installer': SAME });
    let mode = 'refuse';
    serve(posted, () => (mode === 'refuse' ? [400, REFUSE_EXPLICIT] : [200, { ok: true, active: 'active' }]));
    const rt = mount(AgentDeploy, {}); await flush();
    expect(allowBox(rt)).toBeFalsy();
    await click(rt, '배포');
    expect(posted.at(-1)).toEqual(['/admin/agent-deploy/targets/t1/deploy', { allowOlderInstaller: false }]);
    expect(textOf(rt.out)).toContain('보다 낮아 배포하지 않았습니다');
    expect(textOf(rt.out)).toContain('‘설치 패키지 경로’ 를 비워');
    expect(allowBox(rt), '400 거절 뒤 허용 칸').toBeTruthy();
    // 켜고 다시 배포 → true. 그 배포가 성공해 칸이 사라지면, 켜 둔 값이 다음 배포로 새지 않는다
    allowBox(rt).props.onChange({ target: { checked: true } }); await flush();
    mode = 'ok';
    await click(rt, '배포');
    expect(posted.at(-1)[1]).toEqual({ allowOlderInstaller: true });
    expect(allowBox(rt), '성공 뒤에는 칸이 숨는다').toBeFalsy();
    await click(rt, '배포');
    expect(posted.at(-1)[1]).toEqual({ allowOlderInstaller: false });
    unmount(rt);
  });
  it('전체 배포(200)의 행이 낮은 판으로 거절되면 허용 칸을 연다', async () => {
    const { default: AgentDeploy } = await import('./AgentDeploy.jsx');
    window.location.hash = '#/settings/agent-deploy/status';
    const posted = [];
    H.api.fetchJson = routes({ ...base, '/admin/agent-deploy/installer': SAME });
    serve(posted, () => [200, { ok: true, deployed: 0, total: 1, results: [{ id: 't1', host: '10.0.0.9', ok: false, code: 'installer-older', reason: REFUSE_EXPLICIT.reason, installerVersion: '3.70.0', centralVersion: '3.80.0' }] }]);
    const rt = mount(AgentDeploy, {}); await flush();
    expect(allowBox(rt)).toBeFalsy();
    await click(rt, '전체 배포');
    expect(allowBox(rt)).toBeTruthy();
    unmount(rt);
  });
});

describe('대량 배포 — 설치 패키지 판 경고 · 허용 표지', () => {
  it('낮은 판 → 경고 · 허용 칸 · 켜면 실행 본문이 true(끄면 false) · 시작하면 다시 꺼진다', async () => {
    const { default: BulkDeploy } = await import('./BulkDeploy.jsx');
    const posted = [];
    H.api.fetchJson = routes({ ...base, '/admin/agent-deploy/installer': OLDER });
    serve(posted, (p) => {
      if (p === '/admin/agent-deploy/bulk/preview') return [200, { ok: true, total: 1, summary: { ready: 1, error: 0, new: 1, known: 0 }, report: [], skipped: [] }];
      return [200, { ok: true, runId: 'r1', total: 1 }];
    });
    const rt = mount(BulkDeploy, {}); await flush();
    const t = textOf(rt.out);
    expect(t).toContain('판 3.70.0 · 중앙 3.80.0');
    expect(t).toContain('보다 낮습니다');
    const ta = all(rt, (e) => e.type === 'textarea' && e.props.rows === 9)[0];
    ta.props.onChange({ target: { value: '10.0.0.1\tAZ' } }); await flush();
    btn(rt, (e) => textOf(e) === '미리보기').props.onClick(); await flush();
    btn(rt, (e) => textOf(e).startsWith('배포 시작')).props.onClick(); await flush();
    expect(posted.at(-1)[0]).toBe('/admin/agent-deploy/bulk/run');
    expect(posted.at(-1)[1].allowOlderInstaller).toBe(false);
    allowBox(rt).props.onChange({ target: { checked: true } }); await flush();
    const runBtn = () => btn(rt, (e) => textOf(e).startsWith('배포 시작') || textOf(e).startsWith('배포 진행'));
    runBtn().props.onClick(); await flush();
    let runs = posted.filter((x) => x[0] === '/admin/agent-deploy/bulk/run');
    expect(runs.at(-1)[1].allowOlderInstaller).toBe(true);
    expect(allowBox(rt).props.checked, '시작 뒤 꺼짐').toBe(false);
    runBtn().props.onClick(); await flush();
    runs = posted.filter((x) => x[0] === '/admin/agent-deploy/bulk/run');
    expect(runs.at(-1)[1].allowOlderInstaller).toBe(false);
    unmount(rt);
  });
});

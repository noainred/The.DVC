/**
 * 점검 3회차(v2.733) 그룹 k — 웹 화면의 '못 읽음을 없음으로'·'실패를 성공으로'·'범위 계정 미적용을 저장됨으로'·레이아웃(C5-01~04).
 *
 * 이 저장소의 웹 테스트는 node 환경(DOM 없음)이라, audit2731g4b 와 같은 **아주 작은 훅 실행기**를 둔다 — 'react' 의 훅을 이 파일
 * 안에서만 갈아 끼워 시험할 컴포넌트 함수 하나를 직접 부르고(자식 컴포넌트는 그리지 않는다 — 요소로만 남는다) 효과를 실행하고
 * setState 로 다시 그린다. 클릭·선택은 요소의 onClick·onChange prop 을 그대로 부른다. 레이아웃·실제 DOM 은 보지 못한다(Chromium 몫).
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

const { readFailText, installerState, agentTokSummary, objParticle } = await import('./readFailText.js');
const { scopeSavedText } = await import('./scopeSaveMsg.js');
const { vmCredSaveOutcome } = await import('./gpu-guest/VmCredManager.jsx');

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
const httpErr = (status, message) => Object.assign(new Error(message), { status, name: 'HttpError' });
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

// ── 순수 판정 ───────────────────────────────────────────────────────────────
describe('readFailText — 조회 실패를 0개·없음으로 말하지 않는다(C5-02)', () => {
  it('사유를 싣고 "~라는 뜻이 아닙니다" 를 말한다 · 목적격 조사는 받침으로', () => {
    expect(readFailText('저장된 배포 대상 목록', new Error('/admin/agent-deploy/targets -> 503'), { notMeaning: '대상이 없다는 뜻이 아닙니다' }))
      .toBe('저장된 배포 대상 목록을 읽지 못했습니다(/admin/agent-deploy/targets -> 503) — 대상이 없다는 뜻이 아닙니다.');
    expect(objParticle('수신 통계')).toBe('를');
    expect(objParticle('vCenter 목록')).toBe('을');
    expect(objParticle('vCenter')).toBe('을(를)');
  });
  it('직전 값이 있으면 그 사실을 · 403 은 권한 문장 · 오류가 없으면 null', () => {
    expect(readFailText('수신 통계', new Error('x'), { stale: true })).toContain('다시 읽지 못했습니다(x) — 아래는 직전에 읽은 값입니다');
    expect(readFailText('개별 토큰 발급 현황', httpErr(403, 'forbidden'))).toContain('볼 권한이 없습니다(forbidden)');
    expect(readFailText('수신 통계', null)).toBeNull();
    expect(readFailText('수신 통계', {})).toContain('사유를 읽지 못한 오류입니다');
  });
  it('installerState — 실패는 unknown(배포는 서버가 판정) · 서버가 없다고 하면 missing', () => {
    expect(installerState(null, new Error('503'))).toMatchObject({ kind: 'unknown', canDeploy: true });
    expect(installerState(null, new Error('503')).text).toContain('패키지가 없다는 뜻이 아닙니다');
    expect(installerState(null, new Error('503')).text).not.toContain('찾을 수 없습니다');
    expect(installerState({ available: false }, null)).toMatchObject({ kind: 'missing', canDeploy: false });
    expect(installerState({ available: true, name: 'a.tgz', sizeBytes: 1 }, new Error('x'))).toMatchObject({ kind: 'ok', canDeploy: true });
    expect(installerState(null, null)).toMatchObject({ kind: 'loading', canDeploy: false });
  });
  it('agentTokSummary — 못 읽으면 개수를 말하지 않는다 · 직전 값이 있으면 그 개수 + 다시 읽지 못함', () => {
    expect(agentTokSummary(null, new Error('503'))).toBe('발급 현황을 읽지 못함');
    expect(agentTokSummary(null, new Error('503'))).not.toMatch(/0개/);
    expect(agentTokSummary(null, null)).toBe('불러오는 중…');
    expect(agentTokSummary({ tokens: [{}, {}], auth: { uses: 3 } }, null)).toBe('2개 발급 · 공유 토큰 사용 3회');
    expect(agentTokSummary({ tokens: [{}] }, new Error('x'))).toBe('1개 발급 · 다시 읽지 못함(직전 값)');
  });
});

describe('scopeSavedText — 범위 계정의 전역 값 미적용을 "저장됨·즉시 적용" 으로 말하지 않는다(C5-03)', () => {
  const scoped = { ok: true, settings: {}, ignoredGlobal: ['gpuUtilIntervalSec'], ignoredReason: '전 법인 공용 값은 전체 범위 계정만 바꿀 수 있습니다 — 적용하지 않았습니다.' };
  it('경고가 있으면 적용 주장(즉시 적용)을 붙이지 않고 형제 화면과 같은 경고 문장을 쓴다', () => {
    const o = scopeSavedText(scoped, '저장되었습니다.', ' 새 주기가 즉시 적용됩니다.');
    expect(o.partial).toBe(true);
    expect(o.text).not.toContain('즉시 적용');
    expect(o.text).toContain('⚠ 일부는 적용되지 않았습니다');
    expect(o.text).toContain('적용하지 않은 항목: gpuUtilIntervalSec');
  });
  it('경고가 없으면 예전 문장 그대로', () => {
    expect(scopeSavedText({ ok: true, settings: {} }, '저장되었습니다.', ' 새 주기가 즉시 적용됩니다.')).toEqual({ text: '저장되었습니다. 새 주기가 즉시 적용됩니다.', partial: false });
  });
});

describe('vmCredSaveOutcome — 서버 거부를 성공으로 읽지 않는다(C5-01)', () => {
  it('400 { ok:false, reason, rejected } → 실패 + 사유 + 거부된 IP + 입력 유지 안내', () => {
    const o = vmCredSaveOutcome({ ok: false, reason: '고정 IP 1개가 그 VM 이 보고한 IP 가 아닙니다', rejected: [{ vmId: 'vm1', ip: '10.0.0.9' }] }, {});
    expect(o.ok).toBe(false);
    expect(o.text).toContain('저장하지 못했습니다 — 고정 IP 1개가 그 VM 이 보고한 IP 가 아닙니다');
    expect(o.text).toContain('거부된 IP: 10.0.0.9');
    expect(o.text).toContain('입력한 값은 그대로 두었습니다');
  });
  it('성공 + 비밀번호 폐기 → 저장 문장 뒤에 폐기 안내', () => {
    const o = vmCredSaveOutcome({ ok: true, droppedSecrets: ['password'] }, {});
    expect(o.ok).toBe(true);
    expect(o.text).toContain('VM별 계정을 저장했습니다');
    expect(o.text).toContain('비밀번호을(를) 폐기했습니다');
  });
  it('범위 계정이 보낸 collectMethod 는 적용되지 않았으므로 "auto 로 바꿔 켰습니다" 라고 말하지 않는다', () => {
    const o = vmCredSaveOutcome({ ok: true, ignoredGlobal: ['collectMethod'], ignoredReason: 'r' }, { bumpToAuto: true });
    expect(o.bumped).toBe(false);
    expect(o.text).not.toContain('바꿔 켰습니다');
    expect(o.text).toContain('⚠ 일부는 적용되지 않았습니다');
    expect(vmCredSaveOutcome({ ok: true }, { bumpToAuto: true }).bumped).toBe(true);
  });
});

// ── C5-01 VM별 계정 저장 ─────────────────────────────────────────────────────
describe('C5-01 VmCredManager — 저장 400 은 사유를 말하고 입력을 지우지 않는다 · 성공 문구는 다시 읽은 뒤에도 남는다', () => {
  const VMS = { vms: [{ id: 'vc1:vm-1', name: 'gpu-vm-1', host: 'esx-1', powerState: 'POWERED_ON', toolsStatus: 'RUNNING', guestOS: 'Ubuntu', ipAddresses: ['10.0.0.5', '10.0.0.6'] }] };
  const open = async (putImpl, vmsImpl) => {
    const { VmCredManager } = await import('./gpu-guest/VmCredManager.jsx');
    let vmCalls = 0;
    H.api.fetchJson = (path) => {
      if (String(path).startsWith('/admin/gpu-guest/vms')) { vmCalls++; return vmsImpl ? vmsImpl(vmCalls) : Promise.resolve(structuredClone(VMS)); }
      return Promise.resolve({});
    };
    H.api.putJson = putImpl;
    const rt = mount(VmCredManager, { vcs: [{ id: 'vc1', name: 'VC1' }], vcenters: {}, collectMethod: 'auto', onSavedShared: () => {}, deployAgent: '' });
    await flush();
    const pick = all(rt, (e) => typeof e.props?.onChange === 'function' && textOf(e).includes('법인(vCenter) 선택'))[0];
    pick.props.onChange({ target: { value: 'vc1' } }); await flush();
    return { rt, vmCalls: () => vmCalls };
  };
  const ipSelect = (rt) => all(rt, (e) => typeof e.props?.title === 'string' && e.props.title.startsWith('SSH 접속에 사용할 IP'))[0];

  it('고정 IP 를 고르고 저장 → 서버 400 → 오류 + 사유가 보이고, 고른 IP 가 그대로이며, 목록을 다시 읽지 않는다', async () => {
    const { rt, vmCalls } = await open(() => Promise.resolve({ ok: false, reason: '고정 IP 1개가 그 VM 이 보고한 IP 가 아닙니다 — 저장 자격증명을 VM 이 보고한 적 없는 주소로 보내지 않습니다(VM 의 알려진 IP 중에서 고르세요).', rejected: [{ vmId: 'vc1:vm-1', ip: '10.0.0.6' }] }));
    expect(vmCalls()).toBe(1);
    ipSelect(rt).props.onChange({ target: { value: '10.0.0.6' } }); await flush();
    btn(rt, (e) => textOf(e) === 'VM별 계정 저장').props.onClick(); await flush();
    const t = textOf(rt.out);
    expect(t).toContain('저장하지 못했습니다');
    expect(t).toContain('고정 IP 1개가 그 VM 이 보고한 IP 가 아닙니다');
    expect(ipSelect(rt).props.value, '고른 IP 가 사라졌다(다시 읽어 덮었다)').toBe('10.0.0.6');
    expect(vmCalls(), '거부된 저장 뒤에 목록을 다시 읽었다').toBe(1);
    unmount(rt);
  });

  it('설정을 저장하는 동안(locked)은 저장 단추가 까닭을 말하며 잠기고, 자기 저장의 답이 올 때까지만 위 화면에 알린다 — 그 사이 화면에서 사라져도 답이 와야 푼다', async () => {
    let done; const { rt } = await open(() => new Promise((ok) => { done = () => ok({ ok: true }); })); const save = () => btn(rt, (e) => /^VM별 계정 저장$|저장(하는)? 중…$/.test(textOf(e))); const told = []; rt.props = { ...rt.props, locked: true, onBusy: (b) => told.push(b) }; H.render(rt); expect(save().props.disabled).toBe(true); expect(textOf(save())).toBe('위 설정을 저장하는 중…');
    rt.props = { ...rt.props, locked: false }; H.render(rt); expect(save().props.disabled).toBe(false); save().props.onClick(); await flush(); expect(told).toEqual([true]); done(); await flush(); expect(told.at(-1)).toBe(false); told.length = 0; save().props.onClick(); await flush(); unmount(rt); expect(told, '저장은 아직 돌고 있다').toEqual([true]); done(); await flush(); expect(told.at(-1)).toBe(false);
    // 답이 온 뒤 목록을 다시 읽는 동안에는 풀려 있다 · 끊긴 저장도 푼다
    let list; const slow = await open(() => Promise.resolve({ ok: true }), (n) => (n === 1 ? Promise.resolve(structuredClone(VMS)) : new Promise((ok) => { list = () => ok(structuredClone(VMS)); }))); const seen = []; slow.rt.props = { ...slow.rt.props, onBusy: (b) => seen.push(b) }; H.render(slow.rt); btn(slow.rt, (e) => textOf(e) === 'VM별 계정 저장').props.onClick(); await flush(); expect([slow.vmCalls(), seen]).toEqual([2, [true, false]]); list(); await flush(); expect(seen, '늦게 끝난 다시 읽기가 또 풀면, 그 사이 시작된 다음 저장의 잠금이 풀린다').toEqual([true, false]); unmount(slow.rt);
    const cut = await open(() => Promise.reject(new Error('끊김'))); const heard = []; cut.rt.props = { ...cut.rt.props, onBusy: (b) => heard.push(b) }; H.render(cut.rt); btn(cut.rt, (e) => textOf(e) === 'VM별 계정 저장').props.onClick(); await flush(); expect(heard).toEqual([true, false]); expect(textOf(cut.rt.out)).toContain('오류: 끊김'); unmount(cut.rt);
  });

  it('저장 200 + 비밀번호 폐기 → 다시 읽은 뒤에도 "저장했습니다"·폐기 안내가 남는다', async () => {
    const { rt, vmCalls } = await open(() => Promise.resolve({ ok: true, droppedSecrets: ['password'] }));
    btn(rt, (e) => textOf(e) === 'VM별 계정 저장').props.onClick(); await flush();
    expect(vmCalls()).toBe(2); // 성공이면 다시 읽는다
    const t = textOf(rt.out);
    expect(t).toContain('VM별 계정을 저장했습니다');
    expect(t).toContain('폐기했습니다');
    unmount(rt);
  });

  it('저장은 됐는데 다시 읽기가 실패하면 저장 사실 + 다시 읽기 실패를 함께 말한다', async () => {
    const { rt } = await open(() => Promise.resolve({ ok: true }), (n) => (n === 1 ? Promise.resolve(structuredClone(VMS)) : Promise.reject(new Error('/admin/gpu-guest/vms -> 503'))));
    btn(rt, (e) => textOf(e) === 'VM별 계정 저장').props.onClick(); await flush();
    const t = textOf(rt.out);
    expect(t).toContain('VM별 계정을 저장했습니다');
    expect(t).toContain('VM 목록을 다시 불러오지 못했습니다');
    unmount(rt);
  });

  it('VM 목록 조회 실패 문구가 화면에 보인다(행이 없어도)', async () => {
    const { rt } = await open(() => Promise.resolve({ ok: true }), () => Promise.reject(new Error('/admin/gpu-guest/vms -> 503')));
    expect(textOf(rt.out)).toContain('오류: VM 목록을 불러오지 못했습니다');
    unmount(rt);
  });
});

// ── C5-02 조회 실패를 '0개·없음' 으로 ─────────────────────────────────────────
describe('C5-02 Edge 설치 — 대상·설치 패키지 조회 실패', () => {
  const base = {
    '/admin/packages': {}, '/admin/central-token': {}, '/admin/agent-deploy/defaults': {},
    '/admin/vcenters': { vcenters: [] }, '/admin/datacenters': { datacenters: [] },
  };
  it('대상 조회 503 → "(0)"·"저장된 대상이 없습니다" 가 아니라 읽지 못했다 + 다시 읽기', async () => {
    const { default: AgentDeploy } = await import('./AgentDeploy.jsx');
    window.location.hash = '#/settings/agent-deploy/status';
    H.api.fetchJson = routes({ ...base, '/admin/agent-deploy/installer': { available: true, name: 'p.tgz', sizeBytes: 1048576 }, '/admin/agent-deploy/targets': () => Promise.reject(new Error('/admin/agent-deploy/targets -> 503')) });
    const rt = mount(AgentDeploy, {}); await flush();
    const t = textOf(rt.out);
    expect(t).not.toContain('저장된 대상 (0)');
    expect(t).not.toContain('저장된 대상이 없습니다');
    expect(t).toContain('저장된 배포 대상 목록을 읽지 못했습니다');
    expect(t).toContain('대상이 없다는 뜻이 아닙니다');
    expect(btn(rt, (e) => textOf(e) === '다시 읽기')).toBeTruthy();
    unmount(rt);
  });
  it('설치 패키지 조회 503 → "찾을 수 없습니다"(틀린 원인)가 아니고 배포 버튼을 잠그지 않는다', async () => {
    const { default: AgentDeploy } = await import('./AgentDeploy.jsx');
    window.location.hash = '#/settings/agent-deploy/add';
    H.api.fetchJson = routes({ ...base, '/admin/agent-deploy/targets': { targets: [] }, '/admin/agent-deploy/installer': () => Promise.reject(new Error('/admin/agent-deploy/installer -> 503')) });
    const rt = mount(AgentDeploy, {}); await flush();
    const t = textOf(rt.out);
    expect(t).not.toContain('설치 패키지를 찾을 수 없습니다');
    expect(t).toContain('설치 패키지 상태를 읽지 못했습니다');
    // host 를 넣으면 배포 버튼이 열린다(설치 패키지 판정은 서버가 한다)
    const hostInput = all(rt, (e) => e.type === 'input' && e.props.placeholder === '10.30.0.21')[0];
    hostInput.props.onChange({ target: { value: '10.30.0.21', type: 'text' } }); await flush();
    expect(btn(rt, (e) => textOf(e) === '배포 + 설치').props.disabled).toBe(false);
    unmount(rt);
  });
  it('서버가 패키지가 없다고 하면(available:false) 예전 문구와 잠금 그대로', async () => {
    const { default: AgentDeploy } = await import('./AgentDeploy.jsx');
    window.location.hash = '#/settings/agent-deploy/add';
    H.api.fetchJson = routes({ ...base, '/admin/agent-deploy/targets': { targets: [] }, '/admin/agent-deploy/installer': { available: false } });
    const rt = mount(AgentDeploy, {}); await flush();
    expect(textOf(rt.out)).toContain('설치 패키지를 찾을 수 없습니다');
    // 반증 4 · 5회차 nit(5 · N4): 허용 폴더 밖을 가리키는 링크는 자동 선택에서 빠진다 — 화면 문구도 조건(허용 폴더 세 곳 · 링크는 실파일 기준)을 말한다
    const { INSTALLER_RULE_TEXT } = await import('./installerVersionText.js');
    expect(textOf(rt.out)).toContain(INSTALLER_RULE_TEXT);
    expect(INSTALLER_RULE_TEXT).toMatch(/download\/ · 에이전트 설치 패키지 자동 다운로드 탭의 저장 경로 · 환경변수 PACKAGE_DIR/);
    expect(INSTALLER_RULE_TEXT).toMatch(/심볼릭 링크는 링크 이름과 실파일이 모두 이 조건/);   // 운영 반증 6회차 nit 2 ②: 지정 경로 · 자동 선택 모두 링크 이름을 먼저 본다
    expect(INSTALLER_RULE_TEXT).toMatch(/el9\(또는 cent9\)/);                                // ①: INSTALLER_RE 는 el9|cent9
    expect(INSTALLER_RULE_TEXT).toMatch(/PACKAGE_DIR\(없으면 설정 폴더의 packages\/\)/);     // ③: config.packages.dir 기본값
    expect(INSTALLER_RULE_TEXT).toMatch(/자동 선택은 각 폴더 맨 위의 이름만 보므로 하위 폴더의 파일은 지정 경로\(또는 맨 위의 링크\)로/);   // 운영 반증 7회차 nit 2: 맨 위 링크 → 하위 폴더 실파일은 자동 선택이 고른다
    expect(INSTALLER_RULE_TEXT).not.toMatch(/경로를 지정하세요/);   // 지정 경로 거절 문구(INSTALLER_PATH_REFUSED_TEXT)에도 실린다 — '경로를 지정하세요' 가 아니다(agent/CLAUDE.md)
    const hostInput = all(rt, (e) => e.type === 'input' && e.props.placeholder === '10.30.0.21')[0];
    hostInput.props.onChange({ target: { value: '10.30.0.21', type: 'text' } }); await flush();
    expect(btn(rt, (e) => textOf(e) === '배포 + 설치').props.disabled).toBe(true);
    unmount(rt);
  });
});

describe('C5-02 수집 서버 — 수신 통계·개별 토큰 조회 실패', () => {
  const base = { '/admin/collectors': { collectors: [], transport: null }, '/health': { version: '2.733.0' }, '/admin/datacenters': { datacenters: [] } };
  it('수신 통계 503 → "아직 수신된 push가 없습니다" 가 아니라 읽지 못했다', async () => {
    const { default: Collectors } = await import('./Collectors.jsx');
    H.api.fetchJson = routes({ ...base, '/admin/central/agent-tokens': { tokens: [], auth: {} }, '/admin/central/ingest-stats': () => Promise.reject(new Error('/admin/central/ingest-stats -> 503')) });
    const rt = mount(Collectors, {}); await flush();
    const ing = all(rt, (e) => typeof e.type === 'function' && e.type.name === 'IngestStats')[0];
    expect(ing, 'IngestStats 요소').toBeTruthy();
    const sub = mount(ing.type, ing.props); await flush();
    const t = textOf(sub.out);
    expect(t).not.toContain('아직 수신된 push가 없습니다');
    expect(t).toContain('수신 통계를 읽지 못했습니다');
    unmount(sub); unmount(rt);
  });
  it('개별 토큰 503 → "(0개 발급" 이 아니라 "발급 현황을 읽지 못함" + 사유', async () => {
    const { default: Collectors } = await import('./Collectors.jsx');
    H.api.fetchJson = routes({ ...base, '/admin/central/ingest-stats': { rows: [] }, '/admin/central/agent-tokens': () => Promise.reject(new Error('/admin/central/agent-tokens -> 503')) });
    const rt = mount(Collectors, {}); await flush();
    const t = textOf(rt.out);
    expect(t).not.toMatch(/\(0개 발급/);
    expect(t).toContain('발급 현황을 읽지 못함');
    expect(t).toContain('개별 토큰 발급 현황을 읽지 못했습니다');
    unmount(rt);
  });
});

describe('C5-02 GPU 게스트 설정 — vCenter 목록 조회 실패', () => {
  it('vCenter 목록 503 → "등록된 vCenter가 없습니다" 가 아니라 읽지 못했다', async () => {
    const { default: GpuGuestSettings } = await import('./GpuGuestSettings.jsx');
    H.api.fetchJson = routes({
      '/admin/gpu-guest/settings': { settings: { enabled: false, vcenters: {} }, status: {} },
      '/admin/gpu-guest/deploy/agents': { agents: [] },
      '/admin/vcenters': () => Promise.reject(new Error('/admin/vcenters -> 503')),
    });
    const rt = mount(GpuGuestSettings, {}); await flush();
    const t = textOf(rt.out);
    expect(t).not.toContain('등록된 vCenter가 없습니다');
    expect(t).toContain('vCenter 목록을 읽지 못했습니다');
    expect(t).toContain('등록된 vCenter 가 없다는 뜻이 아닙니다');
    unmount(rt);
  });
});

/* 2026-12-23 반증(재현): 설정 파일을 못 읽는 동안 연 화면은 빈 폼을 들고 있다 — 읽히게 되면 저장 잠금만 풀려, 그대로 저장하면 공용 계정 비밀번호가 지워지고 수집이 꺼졌다. */
describe('GPU 게스트 설정 — 못 읽는 동안 채운 폼은 읽히면 저장된 값으로 다시 채운다', () => {
  const SAVED = { enabled: true, collectMethod: 'guestops', pollIntervalMs: 120_000, vcenters: { vcA: { enabled: true, username: 'svc', password: '********' } } };
  const EMPTY = { enabled: false, pollIntervalMs: 60_000, vcenters: {} };
  const formUser = (rt) => all(rt, (e) => e.props?.vcenters && e.props?.onSavedShared)[0]?.props.vcenters.vcA?.username;
  const saveBtn = (rt) => btn(rt, (e) => /설정 저장$/.test(textOf(e)));
  const pick = async (rt, value) => { all(rt, (e) => typeof e.props?.onChange === 'function' && /이 포탈\(로컬 수집\)/.test(textOf(e)))[0].props.onChange({ target: { value } }); await flush(); };
  const open = async (agent) => {
    const S = { unread: true, vcFail: false, puts: [] };
    const le = () => (S.unread ? { loadError: { readError: true, reason: '읽지 못했습니다(EACCES)' } } : {});
    H.api.fetchJson = routes({
      '/admin/gpu-guest/settings': () => Promise.resolve({ settings: structuredClone(S.unread ? EMPTY : SAVED), status: {}, ...le() }),
      '/admin/gpu-guest/deploy/edge-a': () => Promise.resolve({ assigned: true, settings: structuredClone(S.unread ? EMPTY : SAVED), ...le() }),
      '/admin/gpu-guest/deploy/agents': { agents: [{ agent: 'edge-a' }] },
      '/admin/vcenters': () => (S.vcFail ? Promise.reject(new Error('/admin/vcenters -> 503')) : Promise.resolve({ vcenters: [{ id: 'vcA', name: 'vcA' }] })),
    });
    H.api.putJson = async (p, b) => { S.puts.push(b); return { ok: true, settings: structuredClone(b), status: {} }; };
    const { default: GpuGuestSettings } = await import('./GpuGuestSettings.jsx');
    const rt = mount(GpuGuestSettings, {}); await flush();
    if (agent) { S.vcFail = true; all(rt, (e) => typeof e.props?.onChange === 'function' && /이 포탈\(로컬 수집\)/.test(textOf(e)))[0].props.onChange({ target: { value: agent } }); await flush(); S.vcFail = false; }
    return { S, rt };
  };
  it('이 포탈 — 30초 조회가 폼을 다시 채운다 · 저장해도 계정과 켜짐이 남는다 · 읽은 뒤의 입력은 다음 조회가 덮지 않는다', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const { S, rt } = await open('');
      expect([formUser(rt), !!saveBtn(rt).props.disabled]).toEqual(['', true]);
      vi.advanceTimersByTime(30_000); await flush(); expect(!!saveBtn(rt).props.disabled).toBe(true);
      S.unread = false; vi.advanceTimersByTime(30_000); await flush();
      expect([formUser(rt), !!saveBtn(rt).props.disabled]).toEqual(['svc', false]);
      const on = () => all(rt, (e) => e.type === 'input' && e.props.type === 'checkbox')[0];
      expect(on().props.checked).toBe(true); on().props.onChange({ target: { checked: false } }); await flush();
      vi.advanceTimersByTime(30_000); await flush(); expect(on().props.checked).toBe(false);
      saveBtn(rt).props.onClick(); await flush();
      expect([S.puts.length, S.puts[0].enabled, S.puts[0].vcenters.vcA.username]).toEqual([1, false, 'svc']);
      unmount(rt);
    } finally { vi.useRealTimers(); }
  });
  it('원격 엣지 — vCenter 목록 안내의 ‘다시 읽기’ 로 풀려도 폼이 저장된 값으로 채워진다', async () => {
    const { S, rt } = await open('edge-a');
    expect([formUser(rt) || '', !!saveBtn(rt).props.disabled]).toEqual(['', true]);
    S.unread = false; btn(rt, (e) => textOf(e) === '다시 읽기').props.onClick(); await flush();
    expect([formUser(rt), !!saveBtn(rt).props.disabled]).toEqual(['svc', false]);
    unmount(rt);
  });
  it('손상된 배포 사본에 저장한 뒤의 입력은 다음 조회가 덮지 않는다 · 대상 전환의 조회가 실패했으면 다음 조회가 폼을 채운다', async () => {
    const { S, rt } = await open(''); const bad = { reason: '손상', readError: false }; let kind = 'corrupt'; const base = H.api.fetchJson;
    H.api.fetchJson = (p) => (/deploy\/edge-a$/.test(p) ? Promise.resolve({ assigned: true, settings: structuredClone(kind === 'corrupt' ? EMPTY : S.puts[0]), ...(kind === 'corrupt' ? { loadError: bad } : {}) }) : base(p));
    S.unread = false; S.vcFail = true; await pick(rt, 'edge-a'); S.vcFail = false; const again = btn(rt, (e) => textOf(e) === '다시 읽기').props.onClick;
    expect(!!saveBtn(rt).props.disabled, '손상은 저장이 해제 길이다').toBe(false); saveBtn(rt).props.onClick(); await flush(); expect(S.puts.length).toBe(1); kind = '';
    const on = () => all(rt, (e) => e.type === 'input' && e.props.type === 'checkbox')[0]; const was = on().props.checked; on().props.onChange({ target: { checked: !was } }); await flush(); again(); await flush(); expect(on().props.checked, '저장 뒤의 입력').toBe(!was); unmount(rt);
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const o = await open(''); o.S.unread = false; vi.advanceTimersByTime(30_000); await flush(); expect(formUser(o.rt)).toBe('svc'); await pick(o.rt, 'edge-a');
      const ok = H.api.fetchJson; H.api.fetchJson = (p) => (p === '/admin/gpu-guest/settings' ? Promise.reject(new Error('503')) : ok(p)); await pick(o.rt, ''); expect(formUser(o.rt), '전제 — 조회 실패').toBeUndefined();
      H.api.fetchJson = ok; vi.advanceTimersByTime(30_000); await flush(); expect(formUser(o.rt)).toBe('svc'); unmount(o.rt);
    } finally { vi.useRealTimers(); }
  });
  /* 2026-12-23 반증(재현): 저장의 답을 기다리는 사이 다른 엣지를 고르면, 늦은 답이 폼을 앞 엣지의 값으로 되돌렸다(공용 비밀번호가 지워졌다). 답을 뒤처리하는 고침은 되돌아온 화면 · 그 사이의 입력에서 다시 어긋나, 저장하는 동안 화면을 잠근다. */
  it('저장하는 동안 설정 대상과 입력 칸이 잠긴다 — 답이 오면 풀리고 저장된 값이 보인다 · 실패 · 던짐에도 풀리고 입력은 남는다', async () => {
    const { rt } = await open(''); let release; const lock = () => all(rt, (e) => e.type === 'fieldset')[0]; const inside = (pred) => all({ out: lock() }, pred).length;
    H.api.putJson = (p, b) => new Promise((ok, no) => { release = (r) => (r instanceof Error ? no(r) : ok(r || { ok: true, settings: structuredClone(b), status: {} })); });
    await pick(rt, 'edge-a'); await pick(rt, ''); expect([!!lock().props.disabled, lock().props.style.minWidth]).toEqual([false, 0]);
    // 잠금 안에 대상 고르기 · 전역 칸 · 공용 계정 표가 모두 있다
    expect(inside((e) => typeof e.props?.onChange === 'function' && /이 포탈\(로컬 수집\)/.test(textOf(e)))).toBeGreaterThan(0); const inputs = all(rt, (e) => e.type === 'input' && typeof e.props.onChange === 'function' && e.props.type !== 'search').length; expect(inside((e) => e.type === 'input')).toBe(inputs); expect(inputs).toBeGreaterThan(5);
    const user = () => all(rt, (e) => e.type === 'input' && e.props.placeholder === 'root')[0]; const typeIt = async (v) => { user().props.onChange({ target: { value: v } }); await flush(); };
    for (const [reply, shown] of [[null, 'n1'], [{ ok: false, reason: '설정 파일을 읽지 못했습니다' }, 'n2'], [new Error('끊김'), 'n3']]) { await typeIt(shown); saveBtn(rt).props.onClick(); await flush(); expect(lock().props.disabled).toBe(true); release(reply); await flush(); expect([!!lock().props.disabled, user().props.value]).toEqual([false, shown]); }
    expect(textOf(rt.out)).toContain('오류: 끊김'); unmount(rt);
  });
  it('설정 저장과 VM 계정 저장은 겹치지 않는다 — 겹치면 늦게 온 답이 수집 방식을 앞 값으로 되돌린다(반증 재현): 한쪽이 도는 동안 다른 쪽 저장이 잠긴다', async () => {
    const { rt } = await open(''); let release; H.api.putJson = (p, b) => new Promise((ok) => { release = () => ok({ ok: true, settings: structuredClone(b), status: {} }); }); await pick(rt, 'edge-a'); await pick(rt, '');
    const mgr = () => all(rt, (e) => e.props?.vcenters && e.props?.onSavedShared)[0].props; expect(mgr().locked).toBe(false); saveBtn(rt).props.onClick(); await flush(); expect(mgr().locked).toBe(true); release(); await flush(); expect(mgr().locked).toBe(false);
    const btns = () => all(rt, (e) => e.type === 'button' && /설정 저장$|^VM별 계정을 저장하는 중…$/.test(textOf(e))); const saves = () => btns().map((e) => !!e.props.disabled); const free = saves(); const locked = () => !!all(rt, (e) => e.type === 'fieldset' && 'disabled' in e.props)[0].props.disabled; expect([free.length, locked()]).toEqual([2, false]); mgr().onBusy(true); await flush(); expect(saves()).toEqual([true, true]); expect(btns().map(textOf)).toEqual(Array(2).fill('VM별 계정을 저장하는 중…')); expect(locked(), '설정 대상을 바꿨다 돌아오면 잠금이 풀렸다').toBe(true); mgr().onBusy(false); await flush(); expect(saves()).toEqual(free); expect(locked()).toBe(false); unmount(rt);
  });
  it('다른 대상을 거쳐 막 돌아왔는데 VM 계정 저장의 답이 먼저 오면, 저장 전에 떠난 조회로 폼을 채우지 않는다', async () => {
    const { S, rt } = await open(''); S.unread = false; await pick(rt, 'edge-a'); await pick(rt, ''); const mgr = () => all(rt, (e) => e.props?.vcenters && e.props?.onSavedShared)[0].props; const late = mgr().onSavedShared; expect(mgr().collectMethod).toBe('guestops');
    await pick(rt, 'edge-a'); const base = H.api.fetchJson; let first; let n = 0; H.api.fetchJson = (p) => { if (p !== '/admin/gpu-guest/settings') return base(p); n += 1; if (n > 1) return Promise.resolve({ settings: { ...structuredClone(SAVED), collectMethod: 'auto' }, status: {} }); return new Promise((ok) => { first = () => ok({ settings: structuredClone(SAVED), status: {} }); }); };
    await pick(rt, ''); late('auto'); await flush(); first(); await flush(); expect([n, mgr().collectMethod]).toEqual([2, 'auto']); unmount(rt);
  });
  it('VM 계정을 저장하며 수집 방식이 자동으로 올라가면 폼의 그 칸도 맞춘다 · 그 사이 대상을 바꿨으면 건드리지 않는다', async () => {
    const { S, rt } = await open(''); S.unread = false; await pick(rt, 'edge-a'); await pick(rt, ''); const mgr = () => all(rt, (e) => e.props?.vcenters && e.props?.onSavedShared)[0].props;
    const before = mgr().collectMethod; expect(before).not.toBe('auto'); const late = mgr().onSavedShared; mgr().onSavedShared('auto'); await flush(); expect([mgr().collectMethod, formUser(rt)]).toEqual(['auto', 'svc']);
    saveBtn(rt).props.onClick(); await flush(); expect(S.puts.at(-1).collectMethod).toBe('auto');
    await pick(rt, 'edge-a'); late('auto'); await flush(); expect(mgr().collectMethod).toBe(before); unmount(rt);
  });
});

describe('C5-02 VM 생성 — 원본 목록 조회 실패', () => {
  it('원본 503 → "0개 일치"·"일치하는 템플릿/VM이 없습니다" 가 아니라 읽지 못했다', async () => {
    const { default: VmProvision } = await import('./VmProvision.jsx');
    H.api.usePolling = (path) => (path === '/vcenters' ? { data: [{ id: 'vc1', name: 'VC1' }], error: null, loading: false } : { data: null, loading: true });
    H.api.fetchJson = routes({
      '/provision/placement': {},
      '/provision/sources': () => Promise.reject(new Error('/provision/sources -> 503')),
    });
    H.api.postJson = () => Promise.resolve({ count: 0 });
    const rt = mount(VmProvision, {});
    await new Promise((r) => setTimeout(r, 320)); // 원본 조회는 250ms 디바운스
    await flush();
    const t = textOf(rt.out);
    expect(t).not.toContain('0개 일치');
    expect(t).not.toContain('일치하는 템플릿/VM이 없습니다');
    expect(t).toContain('복제할 원본(템플릿/VM) 목록을 읽지 못했습니다');
    unmount(rt);
  });
});

// ── C5-03 범위 계정 저장 ─────────────────────────────────────────────────────
describe('C5-03 범위 계정 저장 응답(ignoredGlobal)을 화면이 말한다', () => {
  const REASON = '전 법인 공용 값은 전체 범위 계정만 바꿀 수 있습니다 — 적용하지 않았습니다.';
  const metrics = { settings: { sampleIntervalMs: 60000, retentionDays: 1830, rawRetentionDays: 0, gpuUtilEnabled: true, gpuUtilIntervalSec: 60 }, status: {}, limits: { minIntervalMs: 10000, maxIntervalMs: 86400000 } };
  it('지표 수집 주기 — "새 주기가 즉시 적용됩니다" 대신 미적용 경고', async () => {
    const { default: MetricsSettings } = await import('./MetricsSettings.jsx');
    H.api.fetchJson = routes({ '/admin/metrics/settings': structuredClone(metrics) });
    H.api.putJson = (path, body) => Promise.resolve({ ok: true, ...structuredClone(metrics), ignoredGlobal: Object.keys(body).filter((k) => body[k] !== undefined), ignoredReason: REASON });
    const rt = mount(MetricsSettings, {}); await flush();
    btn(rt, (e) => textOf(e) === '저장').props.onClick(); await flush();
    const t = textOf(rt.out);
    expect(t).not.toContain('즉시 적용됩니다');
    expect(t).toContain('⚠ 일부는 적용되지 않았습니다');
    unmount(rt);
  });
  it('GPU 사용량 수집 — 같은 규칙', async () => {
    const { default: GpuSettings } = await import('./GpuSettings.jsx');
    H.api.fetchJson = routes({ '/admin/metrics/settings': structuredClone(metrics) });
    H.api.putJson = () => Promise.resolve({ ok: true, ...structuredClone(metrics), ignoredGlobal: ['gpuUtilEnabled', 'gpuUtilIntervalSec'], ignoredReason: REASON });
    const rt = mount(GpuSettings, {}); await flush();
    btn(rt, (e) => textOf(e) === '저장').props.onClick(); await flush();
    const t = textOf(rt.out);
    expect(t).not.toContain('즉시 적용됩니다');
    expect(t).toContain('적용하지 않은 항목: gpuUtilEnabled, gpuUtilIntervalSec');
    unmount(rt);
  });
  it('전원 꺼짐 점검 — "저장됨 — N시간마다 점검(…적용)" 만 말하지 않는다', async () => {
    const { default: PowerOffCheckSettings } = await import('./PowerOffCheckSettings.jsx');
    const cur = { ok: true, settings: { enabled: true, intervalHours: 6 }, limits: { minHours: 1, maxHours: 168 } };
    H.api.fetchJson = routes({ '/tools/waste/off-check': structuredClone(cur) });
    H.api.putJson = () => Promise.resolve({ ok: true, settings: { enabled: true, intervalHours: 6 }, ignoredGlobal: ['enabled', 'intervalHours'], ignoredReason: REASON });
    const rt = mount(PowerOffCheckSettings, {}); await flush();
    btn(rt, (e) => textOf(e) === '저장').props.onClick(); await flush();
    const t = textOf(rt.out);
    expect(t).not.toContain('다음 틱부터 적용');
    expect(t).toContain('⚠ 일부는 적용되지 않았습니다');
    unmount(rt);
  });
  it('게스트 디스크 — 응답을 읽어 미적용을 말한다(예전엔 조용히 되돌아갔다)', async () => {
    const { default: GuestDiskReport } = await import('./tools/GuestDiskReport.jsx');
    const data = { rows: [], vmCount: 0, settings: { enabled: false, intervalHours: 12 }, poller: {}, db: {}, clusters: [] };
    H.api.fetchJson = routes({ '/tools/guest-disk': structuredClone(data) });
    let puts = 0;
    H.api.putJson = () => { puts++; return Promise.resolve({ ok: true, settings: { enabled: false, intervalHours: 12 }, ignoredGlobal: ['enabled', 'intervalHours'], ignoredReason: REASON }); };
    const rt = mount(GuestDiskReport, {}); await flush();
    const save = btn(rt, (e) => textOf(e) === '저장');
    expect(save, '설정 저장 버튼').toBeTruthy();
    save.props.onClick(); await flush();
    expect(puts).toBe(1);
    const t = textOf(rt.out);
    expect(t).toContain('⚠ 일부는 적용되지 않았습니다');
    expect(t).toContain('적용하지 않은 항목: enabled, intervalHours');
    unmount(rt);
  });
});

// ── C5-04 레이아웃 ─────────────────────────────────────────────────────────
describe('C5-04 로그 분석 — "유형" 입력칸이 110px 라벨 밖으로 넘치지 않는다', () => {
  it('유형 입력칸은 최소폭을 풀고(minWidth 0) 라벨 폭을 채운다', async () => {
    const { default: AnalyzeTab } = await import('./svcmon/AnalyzeTab.jsx');
    H.api.fetchJson = routes({ '/svcmon/log/windows': { files: [] } });
    const rt = mount(AnalyzeTab, {}); await flush();
    const inp = all(rt, (e) => e.type === 'input' && e.props.placeholder === 'ping/tcp…')[0];
    expect(inp).toBeTruthy();
    expect(inp.props.style?.minWidth).toBe(0);
    expect(inp.props.style?.width).toBe('100%');
    unmount(rt);
  });
});

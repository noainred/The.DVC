/**
 * 보안 잔여 11-27 G7 화면 관찰(데모 계정 판본) — 웹 쪽.
 *  ③ 리소스 적정성(#/tools/capacity-advisor): 서버(routes/capacity.js demoMaskedOf)가 데모 계정 판본에서 사람 엣지를 빼고 demoMasked.hosts 를 싣는데
 *     화면이 그 사실을 말하지 않았다 — 다른 데모 판본 안내(demoOmitNote)와 같은 한 줄을 호스트 선택 카드에.
 *  ① Bareos(#/tools/bareos-backup): 서버가 사람 Director 를 뺐을 때(demoMasked.directors) 머리 줄이 '설정되지 않았습니다' 대신 뺀 사실을 ·
 *     백업 그룹 탭 빈 상태도 같은 사실을 · 그룹 · 진행 현황 · 재해 복구 · 복원 검증은 뺀 수 한 줄(groups · corps · runs).
 *
 * 컴포넌트는 audit2741j 와 같은 **아주 작은 훅 실행기**로 직접 부른다(자식 컴포넌트는 그리지 않는다 — 요소로만 남는다). 레이아웃 · 실제 DOM 은 Chromium 몫.
 */
import { describe, it, expect, vi } from 'vitest';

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
    toolAllowed: () => true, canCsv: () => true, hasRole: () => true, can: () => true,
    getCurrentUser: () => ({ username: 'thedvcdemp', role: 'admin' }),
  };
});

if (typeof globalThis.window === 'undefined') {
  globalThis.window = { location: { hash: '' }, history: { replaceState() {} }, addEventListener() {}, removeEventListener() {}, confirm: () => true };
}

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
const omitNodes = (rt) => all(rt, (e) => 'data-demo-omit' in (e.props || {}));

const { demoOmitNote } = await import('./demoOmitText.js');

describe('G7 — 데모 판본 안내 문구(demoOmitNote 새 종류)', () => {
  it('directors · groups · corps · runs · hosts — 데모 표지와 양의 정수일 때만 · 개수 · 백틱 없음', () => {
    const cases = { directors: /법인 Director 2개/, groups: /백업 그룹 2개/, corps: /법인 2곳/, runs: /회차 2건/, hosts: /엣지 2대/ };
    for (const [k, re] of Object.entries(cases)) {
      const t = demoOmitNote({ demoOnly: true, demoMasked: { [k]: 2 } }, k);
      expect(t, k).toMatch(re);
      expect(t).toMatch(/데모 계정/);
      expect(t).not.toMatch(/`/);
      expect(demoOmitNote({ demoMasked: { [k]: 2 } }, k), `${k} 데모 표지 없음`).toBe(null);
      expect(demoOmitNote({ demoOnly: true, demoMasked: { [k]: 0 } }, k)).toBe(null);
      expect(demoOmitNote({ demoOnly: true, demoMasked: { [k]: '2' } }, k)).toBe(null);
    }
    expect(demoOmitNote({ demoOnly: true, demoMasked: { other: 2 } }, 'other')).toBe(null);
  });
});

describe('③ 리소스 적정성 — 데모 계정 판본에서 뺀 엣지 수를 호스트 선택 카드에 한 줄로', () => {
  const summaryBase = { hosts: [{ k: 'local', fresh: true, groups: { cpu: 'ok' }, lastTs: Date.now() }, { k: 'mock-Edge-Seoul', fresh: true, groups: { cpu: 'ok' }, lastTs: Date.now() }],
    collectors: [], windows: [], summaryAt: Date.now() - 60_000, summaryTtlMs: 60_000, summaryRefreshing: false };
  const render = async (summary) => {
    const { default: CapacityAdvisor } = await import('./CapacityAdvisor.jsx');
    H.api.usePolling = (p) => (p === '/capacity/summary' ? { data: summary, error: null, loading: false } : { data: null, loading: true });
    return mount(CapacityAdvisor, {});
  };
  it('데모 판본(demoOnly + demoMasked.hosts) — 안내 한 줄', async () => {
    const rt = await render({ ...summaryBase, demoOnly: true, demoMasked: { hosts: 1 } });
    const n = omitNodes(rt);
    expect(n.length).toBe(1);
    expect(textOf(n[0])).toBe('데모 계정에는 사람이 등록한 엣지 1대의 자원 측정을 표시하지 않습니다 — 위 목록은 이 포탈과 데모 엣지만 보입니다.');
    expect(n[0].props.className).toBe('muted');
    expect(String(n[0].props.style?.textTransform || '')).toBe('');
    unmount(rt);
  });
  it('관리자 판본 · 뺀 것 없음 — 안내 없음', async () => {
    for (const s of [summaryBase, { ...summaryBase, demoOnly: true, demoMasked: { hosts: 0 } }, { ...summaryBase, demoMasked: { hosts: 3 } }]) {
      const rt = await render(s);
      expect(omitNodes(rt).length).toBe(0);
      unmount(rt);
    }
  });
});

describe('① Bareos — 사람 Director 를 모두 뺀 데모 판본', () => {
  const data = { demo: false, configured: false, directors: [], jobs: [], demoOnly: true, demoMasked: { jobs: 1, directors: 1 }, poller: { at: Date.now(), directors: {} }, defaults: { pollIntervalSec: 60 } };
  it('머리 줄 — "설정되지 않았습니다" 가 아니라 뺀 사실', async () => {
    const { directorLine } = await import('./tools/bareosText.js');
    const t = directorLine(data);
    expect(t).toBe(demoOmitNote(data, 'directors'));
    expect(t).not.toMatch(/설정되지 않았습니다/);
    // 관리자 판본 · 데모 모드는 예전 그대로
    expect(directorLine({ ...data, demoOnly: undefined, demoMasked: undefined })).toMatch(/Director 가 설정되지 않았습니다/);
    expect(directorLine({ ...data, demo: true, demoOnly: undefined, demoMasked: undefined })).toMatch(/^데모 Director/);
    // 데모 판본이어도 보이는 Director 가 있으면(데모 모드 — 뺀 수만 있는 경우) 평소 요약
    expect(directorLine({ ...data, configured: true, directors: [{ id: 'dir_demo_1', name: 'x', configured: true, poll: { ok: true } }] })).toMatch(/^법인 Director 1개/);
  });
  it('백업 그룹 탭 — 법인이 없을 때 데모 판본 문구', async () => {
    H.api.fetchJson = (p) => (String(p) === '/vcenters' ? Promise.resolve([{ id: 'vc-us-east', name: 'vcenter-us-east-01' }]) : Promise.resolve({}));
    const { default: BareosGroupsTab } = await import('./tools/BareosGroupsTab.jsx');
    const rt = mount(BareosGroupsTab, { d: data });
    await flush();
    const n = omitNodes(rt);
    expect(n.length).toBe(1);
    expect(textOf(n[0])).toMatch(/데모 계정에 표시할 데모 Director 의 법인이 없습니다/);
    expect(textOf(rt.out)).not.toMatch(/설정<\/b> 탭에서|탭에서 법인별 Director 를 추가/);
    unmount(rt);
    const rt2 = mount(BareosGroupsTab, { d: { ...data, demoOnly: undefined, demoMasked: undefined } });
    await flush();
    expect(omitNodes(rt2).length).toBe(0);
    expect(textOf(rt2.out)).toMatch(/Director 에 묶인 법인\(vCenter\)이 없습니다/);
    unmount(rt2);
  });
  it('백업 그룹 탭 — 데모 모드(데모 Director 는 보임)에서 지운 사람 Director 의 그룹을 뺐으면 뺀 수 한 줄', async () => {
    const dd = { demo: true, directors: [{ id: 'dir_demo_1', name: 'demo-dir', vcenters: ['vc-us-east'] }] };
    for (const [extra, want] of [[{ demoOnly: true, demoMasked: { groups: 2 } }, '데모 계정에는 사람이 등록한 Director 의 백업 그룹 2개를 표시하지 않습니다.'], [{}, null]]) {
      const tree = { ok: true, vcenterId: 'vc-us-east', vcName: 'vcenter-us-east-01', groups: [], vms: [], writable: true, mapped: true, marksKnown: true, limits: {}, ...extra };
      H.api.fetchJson = (p) => (String(p) === '/vcenters' ? Promise.resolve([{ id: 'vc-us-east', name: 'vcenter-us-east-01' }])
        : String(p).endsWith('/groups/tree') ? Promise.resolve(tree) : Promise.resolve({}));
      const { default: BareosGroupsTab } = await import('./tools/BareosGroupsTab.jsx');
      const rt = mount(BareosGroupsTab, { d: dd });
      await flush();
      const n = omitNodes(rt);
      if (want) { expect(n.length).toBe(1); expect(textOf(n[0])).toBe(want); } else expect(n.length).toBe(0);
      unmount(rt);
    }
  });
  it('진행 현황 탭 — 뺀 법인 수 한 줄 · "Director 를 묶으세요" 설정 안내는 내지 않는다', async () => {
    const { default: BareosLiveTab } = await import('./tools/BareosLiveTab.jsx');
    const live = { ok: true, corps: [], liveMs: 15_000, demoOnly: true, demoMasked: { corps: 1 } };
    H.api.usePolling = (p) => (p === '/tools/bareos-backup/live' ? { data: live, error: null } : { data: null });
    const rt = mount(BareosLiveTab, {});
    const n = omitNodes(rt);
    expect(n.length).toBe(1);
    expect(textOf(n[0])).toBe('데모 계정에는 사람이 등록한 Director 의 법인 1곳을 표시하지 않습니다.');
    expect(textOf(rt.out)).not.toMatch(/Director 를 묶으세요/);
    unmount(rt);
    H.api.usePolling = (p) => (p === '/tools/bareos-backup/live' ? { data: { ok: true, corps: [], liveMs: 15_000 }, error: null } : { data: null });
    const rt2 = mount(BareosLiveTab, {});
    expect(omitNodes(rt2).length).toBe(0);
    expect(textOf(rt2.out)).toMatch(/볼 수 있는 법인이 없습니다/);
    unmount(rt2);
  });
  it('재해 복구 — 그 법인의 뺀 회차 수 한 줄(관리자 판본은 없음)', async () => {
    const { default: BareosDisaster } = await import('./tools/BareosDisaster.jsx');
    const dd = { jobs: [{ id: 'bj_demo', vcenterId: 'vc-us-east', vmId: 'vc-us-east:vm-1', vmName: 'demo-1', directorId: 'dir_demo_1', writable: true }], directors: [] };
    for (const [resp, want] of [
      [{ ok: true, runs: [], demoOnly: true, demoMasked: { runs: 1 } }, '데모 계정에는 사람이 등록한 Director 의 회차 1건을 표시하지 않습니다.'],
      [{ ok: true, runs: [] }, null],
    ]) {
      H.api.usePolling = () => ({ data: null, error: null });
      H.api.fetchJson = (p) => (String(p).endsWith('/dr/runs') ? Promise.resolve(resp) : Promise.resolve({ ok: true, items: [], checks: [] }));
      const rt = mount(BareosDisaster, { d: dd, reload: () => {} });
      await flush();
      const n = omitNodes(rt);
      if (want) { expect(n.length).toBe(1); expect(textOf(n[0])).toBe(want); } else expect(n.length).toBe(0);
      unmount(rt);
    }
  });
  it('복원 검증 — 뺀 회차 수 한 줄(관리자 판본은 없음)', async () => {
    const { default: BareosRehearsal } = await import('./tools/BareosRehearsal.jsx');
    for (const [resp, want] of [
      [{ ok: true, policy: { enabled: false }, results: [], runs: [], weeks: [], demoOnly: true, demoMasked: { runs: 2 } }, '데모 계정에는 사람이 등록한 Director 의 회차 2건을 표시하지 않습니다.'],
      [{ ok: true, policy: { enabled: false }, results: [], runs: [], weeks: [] }, null],
    ]) {
      H.api.fetchJson = (p) => (String(p).endsWith('/rehearsal') ? Promise.resolve(resp) : Promise.resolve({ items: [] }));
      const rt = mount(BareosRehearsal, { directors: [] });
      await flush();
      const n = omitNodes(rt);
      if (want) { expect(n.length).toBe(1); expect(textOf(n[0])).toBe(want); } else expect(n.length).toBe(0);
      unmount(rt);
    }
  });
});

describe('G7 반증 6회차 — SAN 플로우 · 법인 메모의 데모 판본 안내(서버 demoMasked 를 화면이 말한다)', () => {
  it('demoOmitNote sanFlow — 장비 · 플로우 기록 · 작업 중 양의 정수만 한 줄로 · notes', () => {
    const d = (m) => ({ demoOnly: true, demoMasked: m });
    expect(demoOmitNote(d({ devices: 2, flows: 3, flowJobs: 1 }), 'sanFlow'))
      .toBe('데모 계정에는 사람이 등록한 SAN 스위치의 것(장비 2대 · 플로우 기록 3건 · 작업 1건)을 표시하지 않습니다 — 아래 목록과 수는 데모 스위치의 것만 셉니다.');
    expect(demoOmitNote(d({ flowJobs: 4 }), 'sanFlow')).toBe('데모 계정에는 사람이 등록한 SAN 스위치의 것(작업 4건)을 표시하지 않습니다 — 아래 목록과 수는 데모 스위치의 것만 셉니다.');
    expect(demoOmitNote(d({ devices: 0, flows: '2', flowJobs: 1.5 }), 'sanFlow')).toBe(null);
    expect(demoOmitNote({ demoMasked: { devices: 2 } }, 'sanFlow'), '데모 표지 없음').toBe(null);
    expect(demoOmitNote(d({ notes: 3 }), 'notes')).toBe('데모 계정에는 법인 메모 3건을 표시하지 않습니다(관리자가 적는 자유 글자라 데모 법인의 메모도 비웁니다).');
    expect(demoOmitNote(d({ notes: 0 }), 'notes')).toBe(null);
    expect(demoOmitNote(d({ regions: 2 }), 'regions')).toBe('데모 계정에는 vCenter 지역으로 확인되지 않은 법인 리전 2건을 표시하지 않습니다(관리자가 적는 글자).');
    expect(demoOmitNote(d({ devices: 2 }), 'sanFlow'), '장비만 뺀 가장 흔한 경우 — 조사 어긋남 없음').toBe('데모 계정에는 사람이 등록한 SAN 스위치의 것(장비 2대)을 표시하지 않습니다 — 아래 목록과 수는 데모 스위치의 것만 셉니다.');
    for (const k of ['sanFlow', 'notes']) expect(demoOmitNote(d({ devices: 1, notes: 1 }), k)).not.toMatch(/`/);
  });
  const sanBase = { ok: true, devices: [], flows: [], jobs: [], showEveryMs: 300_000, edgeDeadlineMs: 60_000 };
  it('SAN 플로우 화면 — 데모 판본이면 안내 한 줄 · 관리자 판본은 없음', async () => {
    const { default: SanFlowTool } = await import('./tools/SanFlowTool.jsx');
    for (const [resp, want] of [
      [{ ...sanBase, demoOnly: true, demoMasked: { devices: 1, flowJobs: 2 } }, '데모 계정에는 사람이 등록한 SAN 스위치의 것(장비 1대 · 작업 2건)을 표시하지 않습니다 — 아래 목록과 수는 데모 스위치의 것만 셉니다.'],
      [sanBase, null],
      [{ ...sanBase, demoMasked: { devices: 1 } }, null],
    ]) {
      H.api.fetchJson = (p) => (String(p) === '/tools/san-flow' ? Promise.resolve(resp) : Promise.resolve({}));
      const rt = mount(SanFlowTool, {});
      await flush();
      const n = omitNodes(rt);
      if (want) { expect(n.length).toBe(1); expect(textOf(n[0])).toBe(want); expect(n[0].props.className).toBe('muted'); } else expect(n.length).toBe(0);
      unmount(rt);
    }
  });
  it('법인 관리 화면 — 데모 판본이면 메모 안내 한 줄 · 관리자 판본은 없음', async () => {
    const { default: DatacenterAdmin } = await import('./DatacenterAdmin.jsx');
    for (const [resp, want] of [
      [{ datacenters: [{ id: 'dc-1', name: 'KR', region: '', note: '' }], assign: {}, demoOnly: true, demoMasked: { notes: 2 } }, '데모 계정에는 법인 메모 2건을 표시하지 않습니다(관리자가 적는 자유 글자라 데모 법인의 메모도 비웁니다).'],
      [{ datacenters: [{ id: 'dc-1', name: 'KR', region: '', note: '' }], assign: {}, demoOnly: true, demoMasked: { notes: 1, regions: 1 } }, '데모 계정에는 법인 메모 1건을 표시하지 않습니다(관리자가 적는 자유 글자라 데모 법인의 메모도 비웁니다). 데모 계정에는 vCenter 지역으로 확인되지 않은 법인 리전 1건을 표시하지 않습니다(관리자가 적는 글자).'],
      [{ datacenters: [{ id: 'dc-1', name: 'KR', region: 'APAC', note: '메모' }], assign: {} }, null],
    ]) {
      H.api.fetchJson = (p) => (String(p) === '/admin/datacenters' ? Promise.resolve(resp) : String(p) === '/admin/vcenters' ? Promise.resolve({ vcenters: [] }) : Promise.resolve({}));
      const rt = mount(DatacenterAdmin, {});
      await flush();
      const n = omitNodes(rt);
      if (want) { expect(n.length).toBe(1); expect(textOf(n[0])).toBe(want); } else expect(n.length).toBe(0);
      unmount(rt);
    }
  });
});

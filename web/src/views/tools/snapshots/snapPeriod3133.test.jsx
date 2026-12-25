// v3.133.0 — 시안 ⑪ ②: 추이 기간은 추이에만. 전에는 한 값(tp)이 추이 · 법인 카드 그림 · ‘정리된 것’ 탭 기간을 함께 바꿨다(7일을 고르면 정리 목록도 7일).
//   실제 SnapshotTool 을 훅 흉내로 돌려 기간 단추를 눌러 본다(holdNotes3770.test.jsx 와 같은 틀 — 그리는 도구 없이 함수로 부르고 훅은 칸 배열).
//   ⑤ 만든 계정으로 찾기도 여기서(찾기 칸에 글자를 넣어 본다).
import { describe, it, expect, vi, beforeEach } from 'vitest';

const H = vi.hoisted(() => ({ slots: [], i: 0, effects: [], fetched: [] }));
vi.mock('react', async (orig) => {
  const R = await orig();
  const box = (make) => { const i = H.i++; if (!H.slots[i]) H.slots[i] = { v: make() }; return H.slots[i]; };
  const useState = (init) => { const b = box(() => (typeof init === 'function' ? init() : init)); return [b.v, (v) => { b.v = typeof v === 'function' ? v(b.v) : v; }]; };
  const useRef = (init) => box(() => ({ current: init })).v;
  const useMemo = (fn) => fn();
  const useEffect = (fn, deps) => {
    const st = box(() => ({ deps: null })).v;
    const changed = !st.deps || !deps || deps.length !== st.deps.length || deps.some((d, j) => !Object.is(d, st.deps[j]));
    if (changed) { st.deps = deps || []; if (/snapshots\/history['"]/.test(String(fn))) H.effects.push(fn); }
  };
  return { ...R, default: { ...R.default, useState, useRef, useMemo, useEffect }, useState, useRef, useMemo, useEffect };
});

const DAY = 86_400_000;
const NOW = Math.floor(Date.now() / 3_600_000) * 3_600_000;
const localKey = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const series = (n, gb) => Array.from({ length: n }, (_, i) => ({ day: `d${i}`, vms: 1, gb: gb + i, over: 0, missing: 0 }));
const histOf = (days) => ({ ok: true, status: { available: true, started: localKey(NOW - 9 * DAY), recordHour: 3, retentionDays: 400 },
  days: series(days, 0).map((p) => p.day), series: series(days, days * 100), byCorp: { 'vc:va': series(days, days * 100) }, gaps: [], ago7: null,
  gone: Array.from({ length: days === 30 ? 3 : 1 }, (_, i) => ({ vcenterId: 'va', vmId: 'va:alpha', vmName: 'alpha', name: `s${i}`, createTs: NOW - 9 * DAY, firstSeen: NOW - 9 * DAY, lastSeen: NOW - 2 * DAY, goneAt: NOW - DAY, reason: 'snap' })),
  goneMore: false });
vi.mock('../../../api.js', async (orig) => ({ ...(await orig()),
  fetchJson: (url, params) => { H.fetched.push([url, params?.days]); return url === '/tools/snapshots/history' ? Promise.resolve(histOf(params.days)) : new Promise(() => {}); },
  canCsv: () => true, toolAllowed: () => true, hasRole: () => true }));
const { snapshotToolView } = await import('../../../../../server/src/snaphist/view.js');
const { default: SnapshotTool } = await import('./SnapshotTool.jsx');

const INV = { vcenters: [{ id: 'va', name: 'VC-A', status: 'connected' }], datastores: [], vms: [
  { id: 'va:alpha', vcenterId: 'va', name: 'alpha', powerState: 'POWERED_ON', snapshotCount: 1, snapshotSizeGB: 20, snapshotOldestTs: NOW - 20 * DAY },
  { id: 'va:beta', vcenterId: 'va', name: 'beta', powerState: 'POWERED_ON', snapshotCount: 1, snapshotSizeGB: 10, snapshotOldestTs: NOW - 10 * DAY }] };
const DATA = snapshotToolView(INV, { hygiene: { snapAgeDays: 7, snapCount: 3, snapSizeGB: 100, exceptions: [] }, now: NOW });
const CREATORS = { ok: true, byVm: { 'va\nva:beta': { user: 'kim.ops', ts: NOW - DAY } }, vcenters: {} };

function walk(el, visit) {
  if (el == null || typeof el === 'boolean') return;
  if (Array.isArray(el)) { for (const c of el) walk(c, visit); return; }
  if (typeof el !== 'object') { visit(el); return; }
  visit(el); walk(el.props?.children, visit);
}
const textOf = (el) => { const out = []; walk(el, (n) => { if (typeof n === 'string' || typeof n === 'number') out.push(String(n)); else if (n?.props?.label) out.push(String(n.props.label)); }); return out.join(' ').replace(/\s+/g, ' '); };
const flush = async () => { for (let k = 0; k < 6; k += 1) await Promise.resolve(); };
let props;
async function screen() {
  // 효과가 받은 값을 넣고 다시 그리기를 반복한다(받기 → 상태 → 다음 효과)
  let tree;
  for (let k = 0; k < 4; k += 1) {
    H.i = 0; tree = SnapshotTool(props);
    const fx = H.effects.splice(0);
    for (const f of fx) f();
    await flush();
    if (!fx.length) break;
  }
  H.i = 0; return SnapshotTool(props);
}
const button = (tree, label) => { let hit = null; walk(tree, (n) => { if (!hit && n?.type === 'button' && textOf(n.props.children).trim() === label) hit = n; }); return hit; };
const sparkLabels = (tree) => { const out = []; walk(tree, (n) => { if (n?.props?.label && /추이/.test(n.props.label)) out.push(n.props.label); }); return out; };

beforeEach(() => { H.slots = []; H.effects = []; H.fetched = []; props = { initial: DATA, initialCreators: CREATORS }; });

describe('추이 기간은 추이에만(시안 ⑪ ②)', () => {
  it('처음에는 30일 하나만 받는다', async () => {
    const t = textOf(await screen());
    expect(H.fetched.filter(([u]) => u === '/tools/snapshots/history')).toEqual([['/tools/snapshots/history', 30]]);
    expect(t).toMatch(/정리된 것 · 30 일 3/);
    expect(t).toMatch(/30일 중 처음 3,000 GB|30일 중 처음 2\.9 TB/);
  });
  it('7일을 고르면 추이만 7일로 — 정리된 것 · 법인 카드 그림은 30일 그대로', async () => {
    let tree = await screen();
    button(tree, '7일').props.onClick();
    tree = await screen();
    expect(H.fetched.filter(([u]) => u === '/tools/snapshots/history').map(([, d]) => d)).toEqual([30, 7]);
    const t = textOf(tree);
    expect(t).toMatch(/7일 중 처음 700 GB/);
    expect(t).toMatch(/정리된 것 · 30 일 3/);   // 7일 응답의 gone(1건)이 아니라 30일 응답(3건)
    expect(sparkLabels(tree).filter((l) => /스냅샷 크기 30일 추이/.test(l)).length).toBeGreaterThanOrEqual(1);
    expect(sparkLabels(tree).some((l) => /스냅샷 크기 7일/.test(l))).toBe(false);
    // 30일로 돌아오면 다시 받지 않고 처음 값을 쓴다
    button(tree, '30일').props.onClick();
    tree = await screen();
    expect(H.fetched.filter(([u]) => u === '/tools/snapshots/history').length).toBe(2);
    expect(textOf(tree)).toMatch(/30일 중 처음/);
  });
  it('기록 시작부터 — 시작일부터 오늘까지(10일)를 받는다', async () => {
    let tree = await screen();
    button(tree, '기록 시작부터').props.onClick();
    tree = await screen();
    expect(H.fetched.filter(([u]) => u === '/tools/snapshots/history').map(([, d]) => d)).toEqual([30, 10]);
    const t = textOf(tree);
    expect(t).toMatch(/10일 중 처음 1,000 GB|10일 중 처음 1,000/);
    expect(t).toMatch(/기록 시작 .* 10일/);
  });
});

describe('만든 계정으로 찾기(시안 ⑪ ⑤)', () => {
  it('관리자 판본이면 만든 계정 이름으로 VM 을 찾는다 · 찾기 안내에 만든 계정', async () => {
    let tree = await screen();
    let input = null; walk(tree, (n) => { if (!input && n?.type === 'input' && n.props.type === 'search') input = n; });
    expect(input.props.placeholder).toMatch(/만든 계정/);
    input.props.onChange({ target: { value: 'kim.ops' } });
    tree = await screen();
    const t = textOf(tree);
    expect(t).toMatch(/2 대 중 1 대/);
    expect(t).toMatch(/beta/);
  });
  it('계정 이름을 받지 못한 판본(userMasked)에서는 안내에 만든 계정이 없다', async () => {
    props = { initial: DATA, initialCreators: { ...CREATORS, byVm: { 'va\nva:beta': { user: null, ts: NOW } }, userMasked: true } };
    const tree = await screen();
    let input = null; walk(tree, (n) => { if (!input && n?.type === 'input' && n.props.type === 'search') input = n; });
    expect(input.props.placeholder).not.toMatch(/만든 계정/);
  });
});

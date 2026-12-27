/**
 * 아주 작은 훅 실행기(node 환경 · DOM 없음) — 부품이 여럿인 화면을 실제로 눌러 보고, 떠난 뒤(언마운트) 온 답이 어디로 가는지 시험한다. 레이아웃은 Chromium 몫이다.
 * 쓰는 법: `const H = await vi.hoisted(async () => (await import('<…>/test/_miniReact.js')).makeMini()); vi.mock('react', async (orig) => H.mockReact(await orig()));` 뒤에 화면을 import 한다.
 * key 가 바뀐 부품은 새로 만들어지고(상태를 버린다) fieldset disabled 안의 단추는 잠긴 것으로 본다.
 * ref 는 보통 비어 있다. `H.setDom((type, props) => 대역)` 을 주면 ref 가 붙은 태그에 그 대역을 넣는다 — 스크롤 자리(scrollTop) · 칸의 폭처럼 화면을 읽고 쓰는 코드를 시험할 때(끝나면 `H.setDom(null)`).
 */
const same = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => Object.is(x, b[i]));
const isEl = (n) => !!n && typeof n === 'object' && '$$typeof' in n && 'props' in n;

export function makeMini() {
  let cur = null; let dom = null;
  const slot = (init) => { const c = cur; const i = c.i; c.i += 1; if (!(i in c.slots)) c.slots[i] = init(); return [c, c.slots[i]]; };
  const schedule = (root) => { if (root.queued || root.dead) return; root.queued = true; queueMicrotask(() => { root.queued = false; render(root); }); };
  const hooks = {
    useState(init) { const [c, s] = slot(() => ({ v: typeof init === 'function' ? init() : init })); if (!s.set) s.set = (u) => { if (c.dead) return; const nv = typeof u === 'function' ? u(s.v) : u; if (!Object.is(nv, s.v)) { s.v = nv; schedule(c.root); } }; return [s.v, s.set]; },
    useRef(init) { return slot(() => ({ current: init }))[1]; },
    useMemo(fn, deps) { const [, s] = slot(() => ({ fresh: true })); if (s.fresh || !deps || !same(deps, s.deps)) { s.v = fn(); s.deps = deps; s.fresh = false; } return s.v; },
    useCallback(fn, deps) { return hooks.useMemo(() => fn, deps); },
    useEffect(fn, deps) { const [c, s] = slot(() => ({ fresh: true })); if (s.fresh || !deps || !same(deps, s.deps)) { s.fresh = false; s.deps = deps; c.root.effects.push({ s, fn }); } },
    useLayoutEffect(fn, deps) { return hooks.useEffect(fn, deps); },
    useContext(ctx) { return ctx?._currentValue; },
    useId() { const [c, s] = slot(() => ({})); s.id ??= `m${c.path}`; return s.id; },
    useSyncExternalStore(subscribe, get) { const v = get(); const [, bump] = hooks.useState(0); hooks.useEffect(() => { if (!Object.is(get(), v)) bump((n) => n + 1); return subscribe(() => bump((n) => n + 1)); }, [subscribe]); return v; },
  };
  const drop = (c) => { c.dead = true; for (const s of c.slots) if (typeof s?.cleanup === 'function') s.cleanup(); };
  function walk(root, node, path, locked) {
    if (node == null || typeof node === 'boolean') return null; if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map((x, i) => walk(root, x, `${path}/${isEl(x) && x.key != null ? `k:${x.key}` : i}`, locked));
    if (!isEl(node)) return null; let { type } = node; const { props } = node; const at = `${path}/${node.key != null ? `k:${node.key}` : ''}`;
    if (type?.type) type = type.type;   // memo
    if (typeof type === 'symbol' || type?._context) return walk(root, props.children, at, locked);
    if (typeof type === 'string') { const off = locked || (type === 'fieldset' && !!props.disabled); const ref = node.ref ?? props.ref; if (dom && ref && typeof ref === 'object' && !ref.current) ref.current = dom(type, props); return { type, props, locked: off || !!props.disabled, kids: walk(root, props.children, `${at}<${type}>`, off) }; }
    const fn = type?.render ? (p) => type.render(p, node.ref ?? null) : type; const id = `${at}{${type.name || 'c'}}`;
    let c = root.at.get(id); if (!c || c.type !== type) { if (c) drop(c); c = { root, type, path: id, slots: [], i: 0, dead: false }; root.at.set(id, c); }
    root.seen.add(id); c.i = 0; const was = cur; cur = c; let out; try { out = fn(props); } finally { cur = was; } return walk(root, out, id, locked);
  }
  function render(root) {
    if (root.dead) return; root.renders += 1; if (root.renders > 800) throw new Error('렌더가 끝나지 않는다(무한 갱신)');
    root.effects = []; root.seen = new Set(); root.out = walk(root, root.el, '', false); for (const [id, c] of [...root.at]) if (!root.seen.has(id)) { drop(c); root.at.delete(id); }
    for (const { s, fn } of root.effects.splice(0)) { if (typeof s.cleanup === 'function') s.cleanup(); const r = fn(); s.cleanup = typeof r === 'function' ? r : null; }
  }
  const names = Object.keys(hooks);
  return {
    mockReact(real) { const base = real.default || real; const mine = Object.fromEntries(names.map((n) => [n, (...a) => (cur ? hooks[n](...a) : base[n](...a))])); return { ...real, ...mine, default: { ...base, ...mine } }; },
    mount(el) { const root = { el, at: new Map(), seen: null, effects: [], out: null, renders: 0, queued: false, dead: false }; render(root); return root; },
    update(root, el) { root.el = el; render(root); },
    unmount(root) { root.dead = true; for (const c of root.at.values()) drop(c); root.at.clear(); },
    setDom(fn) { dom = fn; },
  };
}
const flat = (n) => (n == null ? [] : Array.isArray(n) ? n.flatMap(flat) : typeof n === 'string' ? [n] : [n, ...flat(n.kids)]);
export const textOf = (n) => (n == null ? '' : typeof n === 'string' ? n : Array.isArray(n) ? n.map(textOf).join('') : textOf(n.kids));
export const all = (root, pick) => flat(root.out ?? root.kids).filter((n) => typeof n === 'object' && pick(n));
/** 글이나 aria-label 이 맞는 단추 하나(없거나 둘 이상이면 던진다). */
export function button(root, name) { const xs = all(root, (n) => n.type === 'button' && (typeof name === 'string' ? [textOf(n).trim(), n.props['aria-label']].includes(name) : name.test(n.props['aria-label'] || textOf(n)))); if (xs.length !== 1) throw new Error(`단추 ${name} 이 ${xs.length}개`); return xs[0]; }
/** 누른다 — 잠긴 단추는 눌리지 않는다. */
export function click(root, name) { const b = typeof name === 'object' && name.type ? name : button(root, name); if (b.locked) return false; b.props.onClick?.({ preventDefault() {}, stopPropagation() {} }); return true; }
const later = globalThis.setImmediate;
export async function flush(n = 12) { for (let k = 0; k < n; k += 1) await new Promise((r) => later(r)); }
/** 지금 답하지 않는 요청 — ok(값) · fail(서버의 거절 본문) · lost(답을 받지 못함)로 나중에 답한다. */
export function held() { let ok; let no; const p = new Promise((a, b) => { ok = a; no = b; }); return { p, ok, lost: () => no(new Error('시간이 초과되었습니다')), fail: (body, status = 409) => no(Object.assign(new Error(body.reason || 'x'), { status, body: { ok: false, ...body } })) }; }

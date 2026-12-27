// 서버 접속 화면 — 이 서버만의 비밀번호가 있는 서버의 계정을 바꾸거나 승인할 때 저장하기 전에 말하는 것 · 실제로 로그인하는 이름(서버 응답 splitOther · lineOther · accountLogin).
//   판정은 서버가 한다 — 여기는 그 모양의 응답으로 화면이 무엇을 말하고 무엇을 보내는지만 본다. DOM 이 없어 serverSplit.test.jsx 와 같은 작은 훅 실행기를 쓴다(모양은 Chromium 몫).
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
  const real = await orig(); const call = (name) => (...a) => H.api[name](...a);
  return { ...real, usePolling: call('usePolling'), fetchJson: call('fetchJson'), postJson: call('postJson'), putJson: call('putJson'), delJson: call('delJson'), getCurrentUser: () => H.user, toolAllowed: () => true, canCsv: () => true, hasRole: () => true };
});
if (typeof globalThis.window === 'undefined') globalThis.window = { location: { hash: '' }, history: { replaceState() {} }, addEventListener() {}, removeEventListener() {}, confirm: () => true };
const { HierTab, AccountsTab } = await import('./ServerAccessHier.jsx'); const { serverSplitText, serverRefused, verifiedText, verifyNote, approvedUncheckedText, sendsPassword, verifyTargets } = await import('./serverAccessText.js'); const { ServersTab } = await import('./SshAccessSettings.jsx'); const { serverStatus, splitLabelOf, splitOtherText, candidateText } = await import('./sshAccessText.js');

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
const all = (rt, pred) => [...walk(rt.out)].filter(pred); const attr = (rt, k) => all(rt, (e) => e.props?.[k] !== undefined && typeof e.type === 'string');
const buttons = (rt, re) => all(rt, (e) => e.type === 'button' && re.test(textOf(e))); const click = async (e) => { e.props.onClick(); await flush(); };
const typeOtp = async (rt) => { all(rt, (e) => e.type?.name === 'Otp')[0].props.onChange('123456'); await flush(); };

const srv = (id, over = {}) => ({ id, name: `s-${id}`, host: `10.0.0.${id}`, port: 22, addr: `10.0.0.${id}|22|monitor`, username: 'monitor', loginName: 'monitor', vcenterId: 'vcA', os: 'linux', agent: '', source: 'own', accountId: 'a1', accountName: '공용-모니터', keyMode: 'password', inheritKey: 'k', split: '', ...over });
const acc = (over = {}) => ({ id: 'a1', name: '공용-모니터', corp: 'vcA', os: 'linux', username: 'monitor', hasPassword: true, features: ['bm-usage'], ...over });
const view = (servers, over = {}) => ({ corps: [{ id: 'vcA' }], servers, accounts: [acc()], assign: [], keys: [], features: [], policyMode: 'encrypted', ...over });
let said; let reloads; const props = (v) => ({ v, corpName: (x) => x, reload: () => { reloads += 1; }, say: (t, tone) => said.push([t, tone]) });
const open = async (Comp, p) => { const rt = mount(Comp, p); await flush(); return rt; };
let sent;
beforeEach(() => { said = []; reloads = 0; sent = []; H.user = { name: 'own', role: 'admin', settingsOwnerTier: true }; const no = (n) => async () => { throw new Error(`부르면 안 되는 호출: ${n}`); };
  H.api = { usePolling: () => ({ data: null }), fetchJson: no('fetchJson'), putJson: no('putJson'), delJson: no('delJson'), postJson: async (p, b) => { sent.push([p, b]); return { ok: true, test: { ok: true } }; } }; });

/** ‘먼저 확인할 서버’ 고르기 — [값, 글자] 목록과 지금 값. */
const verifySelect = (rt) => { const label = all(rt, (e) => e.type === 'label' && /^먼저 확인할 서버/.test(textOf(e)))[0]; return label ? [...walk(label.props.children)].find((e) => e.props?.onChange && 'value' in e.props) : null; };
const optionsOf = (sel) => [...walk(sel)].filter((e) => e.type === 'option').map((e) => [e.props.value, textOf(e)]);
const selectNamed = (rt, re) => { const label = all(rt, (e) => e.type === 'label' && re.test(textOf(e)))[0]; return [...walk(label.props.children)].find((e) => e.props?.onChange && 'value' in e.props); };
const choose = async (sel, value) => { sel.props.onChange({ target: { value } }); await flush(); };
const warns = (rt) => attr(rt, 'data-sah-split-other').map((e) => [e.props['data-sah-split-other'], textOf(e)]);
const WARN2 = '이 서버만의 비밀번호가 있는 2대는 새 공통 비밀번호로 붙지 못할 수 있습니다(s-1 · s-2). 그 비밀번호는 다른 공통 계정에 묶여 있어 이 계정으로는 쓰이지 않습니다. 로그인을 거부한 서버는 그 서버만 멈춥니다. 확인하러 간 다른 서버도 거부하거나 확인할 서버가 없으면 이 계정을 쓰는 서버의 수집이 모두 멈춥니다.';
const needVerify = (more = {}) => Object.assign(new Error('409'), { status: 409, body: { ok: false, code: 'need-verify', reason: '저장하기 전에 한 대로 먼저 확인합니다', candidates: [{ id: '3', name: 's-3' }, { id: '1', name: 's-1', splitOther: true }, { id: '2', name: 's-2', splitOther: true }], splitOther: { n: 2, names: ['s-1', 's-2'] }, ...more } });
const accts = [acc(), acc({ id: 'b1', name: '새-모니터' }), acc({ id: 'c1', name: '다른-이름', username: 'svcmon' })];

describe('문구', () => {
  it('몇 대인지와 이름(상한 · 나머지 수)을 말한다 · 없으면 빈 글자', () => {
    expect(splitOtherText({ n: 2, names: ['s-1', 's-2'] })).toBe(WARN2); expect(splitOtherText({ n: 1234, names: ['a'] })).toMatch(/^이 서버만의 비밀번호가 있는 1,234대는 .*\(a 외 1,233대\)\./); for (const x of [null, undefined, {}, { n: 0, names: [] }, { n: 'x' }]) expect(splitOtherText(x)).toBe(''); expect(splitOtherText({ n: 3 })).toMatch(/있습니다\. 그/);
    expect([candidateText({ name: 'a' }), candidateText({ name: 'a', splitOther: true })]).toEqual(['a', 'a — 이 서버만의 비밀번호 있음']); expect(WARN2).not.toMatch(/`/);
  });
  it('나눈 뒤 공통 계정의 이름을 바꾼 서버 — 도움말이 실제로 로그인하는 이름과 공통 계정의 지금 이름을 말한다 · 같으면 예전 그대로', () => {
    const same = srv('1', { split: 'own' }); expect(splitLabelOf(same)).toEqual(serverSplitText(same)); expect(splitLabelOf(srv('1'))).toBeNull(); expect(splitLabelOf(srv('1', { split: 'own', accountLogin: 'svcmon', keyMode: 'corp-default' }))).toBeNull();
    const x = splitLabelOf(srv('1', { split: 'own', accountLogin: 'svcmon' })); expect(x.label).toBe('이 서버만의 비밀번호'); expect(x.title).toMatch(/^비밀번호를 나눌 때의 이름\(monitor\)으로 로그인하고.*공통 계정의 지금 이름은 svcmon 입니다/); expect(x.title).not.toMatch(/공통 계정의 이름으로 로그인/); expect(serverStatus(srv('1', { split: 'own', accountLogin: 'svcmon' })).title).toBe(x.title);
  });
});

describe('계층 탭', () => {
  it('서버 줄 — 로그인 이름은 서버가 준 이름(실제로 보내는 이름) · 설명이 까닭을 덧붙인다', async () => {
    let rt = await open(HierTab, props(view([srv('1', { split: 'own', accountLogin: 'svcmon' }), srv('2', { loginName: 'svcmon' })]))); expect(all(rt, (e) => e.type === 'code').map(textOf).filter((t) => !t.startsWith('10.'))).toEqual(['monitor', 'svcmon']); expect(textOf(attr(rt, 'data-sah-split-note')[0])).toMatch(/나눌 때의 이름으로 로그인합니다/); unmount(rt);
    rt = await open(HierTab, props(view([srv('1', { split: 'own' })]))); expect(textOf(attr(rt, 'data-sah-split-note')[0])).not.toMatch(/나눌 때의 이름/); unmount(rt);
  });
  it('지정 — 저장 전에 받은 409 의 수와 이름을 말하고, 후보에 표시한다 · 계정을 바꾸면 앞 계정의 후보와 경고를 버린다(확인 서버를 실어 보내지 않는다) · 저장된 뒤에도 말한다', async () => {
    const put = []; let answer = async () => { throw needVerify(); }; H.api.putJson = async (p, b) => { put.push([p, b]); return answer(); };
    const rt = await open(HierTab, props(view([srv('1'), srv('2'), srv('3')], { accounts: accts, corps: [{ id: 'vcA' }] }))); await click(buttons(rt, /^여기서 정하기$/)[0]); await choose(selectNamed(rt, /^계정/), 'b1'); expect(warns(rt)).toEqual([]);
    await typeOtp(rt); await click(buttons(rt, /^확인하고 저장$/)[0]); expect(put[0][1]).toMatchObject({ accountId: 'b1', verifyServerId: '' }); expect(warns(rt)).toEqual([['assign', WARN2]]); expect(said.at(-1)[1]).toBe('warn'); expect(reloads).toBe(0);
    expect(verifySelect(rt).props.value).toBe('3'); expect(optionsOf(verifySelect(rt))).toEqual([['', '고르세요'], ['3', 's-3'], ['1', 's-1 — 이 서버만의 비밀번호 있음'], ['2', 's-2 — 이 서버만의 비밀번호 있음']]);
    for (const [re, value, back] of [[/^계정/, 'c1', 'b1'], [/^로그인 방식/, 'password', '']]) { await choose(selectNamed(rt, re), value); expect(warns(rt)).toEqual([]); expect(verifySelect(rt)).toBeFalsy(); await choose(selectNamed(rt, re), back); await click(buttons(rt, /^확인하고 저장$/)[0]); expect(put.at(-1)[1]).toMatchObject({ accountId: 'b1', auth: '', verifyServerId: '' }); expect(warns(rt)).toHaveLength(1); }
    answer = async () => ({ ok: true, affected: 3, willUse: 3, verified: { server: 's-3', ok: true }, splitOther: { n: 2, names: ['s-1', 's-2'] } }); await click(buttons(rt, /^확인하고 저장$/)[0]); expect(put.at(-1)[1]).toMatchObject({ verifyServerId: '3' }); expect(said.at(-1)[0].endsWith(` ${WARN2}`)).toBe(true); expect(said.at(-1)[1]).toBe('warn'); expect(warns(rt)).toEqual([]); expect(reloads).toBe(1); unmount(rt);
  });
  it('지정 — 해당이 없으면 예전 그대로다(경고 없음 · 초록) · 지우기의 409 도 말하고, 취소하면 사라진다', async () => {
    let answer = async () => { throw needVerify({ splitOther: undefined, candidates: [{ id: '1', name: 's-1' }] }); }; H.api.putJson = async () => answer();
    let rt = await open(HierTab, props(view([srv('1')], { accounts: accts }))); await click(buttons(rt, /^여기서 정하기$/)[0]); await choose(selectNamed(rt, /^계정/), 'c1'); await typeOtp(rt); await click(buttons(rt, /^확인하고 저장$/)[0]); expect(warns(rt)).toEqual([]); expect(optionsOf(verifySelect(rt))).toEqual([['', '고르세요'], ['1', 's-1']]);
    answer = async () => ({ ok: true, affected: 1, willUse: 1, verified: { server: 's-1', ok: true } }); await click(buttons(rt, /^확인하고 저장$/)[0]); expect(said.at(-1)).toEqual(['vcA 단계에 계정을 정했습니다 — 지금 물려받는 서버 1대 · s-1 에서 먼저 확인함.', 'ok']); unmount(rt);
    answer = async () => { throw needVerify(); }; rt = await open(HierTab, props(view([srv('1')], { accounts: accts, assign: [{ corp: 'vcA', level: 'all', account: 'a1', auth: '' }] }))); await typeOtp(rt); await click(buttons(rt, /^지우기$/)[0]); expect(warns(rt)).toEqual([['clear', WARN2]]); expect(optionsOf(verifySelect(rt))[2]).toEqual(['1', 's-1 — 이 서버만의 비밀번호 있음']);
    await click(buttons(rt, /^다른 계정으로 바꾸기$/)[0]); expect(warns(rt)).toEqual([]); unmount(rt);
  });
  it('승인 — 누르기 전에 고른 서버로 말한다(확인 서버를 고르지 않으면 바로 승인되므로) · 그런 서버는 뒤로 · 저장된 뒤에도 말한다', async () => {
    H.api.postJson = async (p, b) => { sent.push([p, b]); return { ok: true, approved: 2, verified: { server: 's-2' }, splitOther: { n: 1, names: ['s-1'] } }; };
    const rt = await open(HierTab, props(view([srv('1', { lineOther: { pick: ['b1'], inherit: true } }), srv('2', { lineOther: { pick: ['b1'], inherit: false } }), srv('3')], { accounts: accts }))); const tick = async (name) => { all(rt, (e) => e.type === 'input' && e.props['aria-label'] === `${name} 고르기`)[0].props.onChange(); await flush(); };
    await tick('s-2'); expect(warns(rt)).toEqual([]); expect(optionsOf(verifySelect(rt))).toEqual([['', '고른 서버의 첫 대'], ['2', 's-2']]); await tick('s-1'); expect(warns(rt)).toEqual([['approve', `물려받기를 승인하면, ${WARN2.replace('2대', '1대').replace('s-1 · s-2', 's-1')}`]]);
    expect(optionsOf(verifySelect(rt))).toEqual([['', '거부 · 자기 비밀번호 표시가 없는 첫 서버'], ['2', 's-2'], ['1', 's-1 — 이 서버만의 비밀번호 있음']]); await typeOtp(rt); await click(buttons(rt, /^물려받기 승인$/)[0]); expect(sent[0][1]).toMatchObject({ verifyServerId: '', clearOwn: false }); expect(said.at(-1)[0]).toMatch(/2대를 물려받도록 승인했습니다.*이 서버만의 비밀번호가 있는 1대는/); expect(said.at(-1)[1]).toBe('warn'); unmount(rt);
  });
  it('따로 정하기 — 고른 계정이 그런 계정일 때만 저장 전에 말한다', async () => {
    const rt = await open(HierTab, props(view([srv('1', { split: 'own', lineOther: { pick: ['b1'], inherit: false } })], { accounts: accts }))); await click(buttons(rt, /^따로 정하기$/)[0]); expect(warns(rt)).toEqual([]); const sel = () => selectNamed(rt, /^공통 계정/); await choose(sel(), 'c1'); expect(warns(rt)).toEqual([]); await choose(sel(), 'b1'); expect(warns(rt)).toHaveLength(1); expect(warns(rt)[0][1]).toMatch(/고른 계정의 공통 비밀번호로 붙지 못할 수 있습니다.*거부되면 이 서버의 설정은 되돌립니다.*확인할 서버가 없으면 고른 계정을 쓰는 서버의 수집이 모두 멈춥니다/); await choose(sel(), 'a1'); expect(warns(rt)).toEqual([]); unmount(rt);
  });
});

describe('공통 계정을 거부한 서버 — 그 서버만 멈춘다', () => {
  const ref = (over = {}) => ({ n: 2, names: ['s-1', 's-2'], at: 1, ...over }); const table = () => view([srv('1', { refused: true }), srv('2', { refused: true }), srv('3')], { accounts: [acc({ refused: ref() }), acc({ id: 'b1', name: '새-모니터' })] });
  it('계정 표 — 몇 대 · 이름을 말하고, 다시 확인은 거부하지 않은 서버부터 고른다(거부한 서버는 표시) · 다시 시도는 본인 OTP 와 함께 지우기만 한다', async () => {
    const del = []; H.api.delJson = async (p) => { del.push(p); return { ok: true, cleared: 2 }; }; let rt = await open(AccountsTab, props(table())); const box = attr(rt, 'data-sah-refused'); expect(box).toHaveLength(1); expect(textOf(box[0])).toBe('거부한 서버 2대s-1 · s-2'); expect(buttons(rt, /^정지 풀기$/)).toHaveLength(0);
    await click(buttons(rt, /^한 대로 다시 확인$/)[0]); const sel = selectNamed(rt, /^서버/); expect(sel.props.value).toBe('3'); expect(optionsOf(sel)).toEqual([['1', 's-1 (이 계정을 거부함)'], ['2', 's-2 (이 계정을 거부함)'], ['3', 's-3']]); await click(buttons(rt, /^닫기$/)[0]);
    await click(buttons(rt, /^거부한 서버 다시 시도$/)[0]); expect(del).toEqual([]); expect(said.at(-1)[1]).toBe('warn'); await typeOtp(rt); await click(buttons(rt, /^거부한 서버 다시 시도$/)[0]); expect(del).toEqual(['/settings/ssh-access/accounts/a1/refused?otp=123456']); expect(said.at(-1)[0]).toMatch(/거부한 서버 2대의 기록을 지웠습니다/); expect(reloads).toBe(1); unmount(rt);
    // 거부하지 않은 서버가 자기 비밀번호를 쓰는 서버뿐이면 — 그 서버로는 공통 비밀번호를 확인할 수 없으니 거부한 서버를 고른다
    rt = await open(AccountsTab, props(view([srv('1', { refused: true }), srv('2', { split: 'own', via: 'winrm' })], { accounts: [acc({ refused: ref({ n: 1, names: ['s-1'] }) })] }))); await click(buttons(rt, /^한 대로 다시 확인$/)[0]); expect(selectNamed(rt, /^서버/).props.value).toBe('1'); unmount(rt);
    rt = await open(AccountsTab, props(view([srv('1')], { accounts: [acc({ refused: null })] }))); expect(attr(rt, 'data-sah-refused')).toHaveLength(0); expect(buttons(rt, /거부한 서버/)).toHaveLength(0); expect(all(rt, (e) => e.type?.name === 'Otp')).toHaveLength(0); unmount(rt);
  });
  it('계층 탭 — 거부한 서버의 줄에만 표시한다', async () => {
    const rt = await open(HierTab, props(table())); const marks = attr(rt, 'data-sah-refused'); expect(marks.map(textOf)).toEqual(['공통 계정을 거부함', '공통 계정을 거부함']); unmount(rt);
  });
  it('계층 탭 — 공통 계정이 멈춰 있으면 그 계정으로 붙는 서버의 줄도 그렇게 말한다(자기 비밀번호 · 키 · 엣지 서버는 아니다 · 거부한 서버는 그 표시 하나만)', async () => {
    const list = [srv('1'), srv('2', { split: 'own' }), srv('3', { keyMode: 'corp-default' }), srv('4', { agent: 'edge-a' }), srv('5', { refused: { at: 1 } }), srv('6', { keyMode: 'corp-default', via: 'winrm' }), srv('7', { split: 'own', heldByAccount: true }), srv('8', { split: 'own', heldByAccount: true, keyMode: 'corp-default' }), srv('9', { split: 'own', heldByAccount: true, keyMode: 'corp-default', via: 'winrm' })];
    const of = async (stop) => attr(await open(HierTab, props(view(list, { accounts: [acc(stop ? { stop: { current: true, server: 's-1', at: 1 } } : {})] }))), 'data-sah-stopped').map(textOf);
    expect(await of(true)).toEqual(['공통 계정 정지 중', '키 · WinRM 정지 중', '공통 계정 정지 중', '키 · WinRM 정지 중']); expect(await of(false)).toEqual([]);
  });
  it('한 대로 다시 확인이 실패하면 화면을 다시 읽는다 — 그 서버만 멈췄는지 계정이 멈췄는지가 바뀌었다 · 후보의 거부 표시', async () => {
    H.api.postJson = async () => { throw Object.assign(new Error('409'), { body: { code: 'verify-failed', reason: '로그인 거부 — 이 서버만 멈췄습니다' } }); }; const rt = await open(AccountsTab, props(table())); const n = reloads; await click(buttons(rt, /^한 대로 다시 확인$/)[0]); await typeOtp(rt); await click(buttons(rt, /^한 번 로그인해 보기$/)[0]); expect(said.at(-1)[1]).toBe('bad'); expect(reloads).toBe(n + 1); unmount(rt);
    expect(candidateText({ name: 's-1', refused: true })).toBe('s-1 — 이 계정을 거부함'); expect(candidateText({ name: 's-1', refused: true, splitOther: true })).toBe('s-1 — 이 서버만의 비밀번호 있음 · 이 계정을 거부함'); expect(candidateText({ name: 's-1' })).toBe('s-1'); expect(candidateText(null)).toBe('');
    expect(serverStatus(srv('1', { refused: true })).label).toBe('공통 계정을 거부함'); expect(serverStatus(srv('1', { refused: true, accountMissing: true })).label).toBe('공통 계정 없음');
  });
  it('계정이 멈춰 있을 때 — 다시 시도가 지운 것과 아직 접속하지 않는 것을 함께 말한다(초록이 아니다) · 서버 줄도 이 서버만의 일로 말하지 않는다', async () => {
    let r = { ok: true, cleared: 2, stopped: true }; H.api.delJson = async () => r; const stopped = view([srv('1', { refused: true }), srv('3')], { accounts: [acc({ refused: ref(), stop: { current: true, at: 1, server: 's-3' } })] });
    let rt = await open(AccountsTab, props(stopped)); expect(buttons(rt, /^거부한 서버 다시 시도$/)[0].props.title).toMatch(/정지를 풀기 전에는 접속하지 않습니다/); await typeOtp(rt); await click(buttons(rt, /^거부한 서버 다시 시도$/)[0]); expect(said.at(-1)[1]).toBe('warn'); expect(said.at(-1)[0]).toMatch(/2대의 기록을 지웠습니다\. 계정이 멈춰 있어 정지를 풀기 전에는/); expect(said.at(-1)[0]).not.toMatch(/다음 수집이/); unmount(rt);
    // 화면이 읽은 뒤에 멈췄어도 응답이 말한 대로 · 멈춰 있지 않으면 예전 그대로
    rt = await open(AccountsTab, props(table())); await typeOtp(rt); await click(buttons(rt, /^거부한 서버 다시 시도$/)[0]); expect(said.at(-1)[1]).toBe('warn'); r = { ok: true, cleared: 2, stopped: false }; await typeOtp(rt); await click(buttons(rt, /^거부한 서버 다시 시도$/)[0]); expect(said.at(-1)).toEqual([expect.stringMatching(/다음 수집이 다시 로그인해 봅니다/), 'ok']); unmount(rt);
    const mark = async (v) => { const x = await open(HierTab, props(v)); const m = attr(x, 'data-sah-refused')[0]; unmount(x); return m.props.title || [...walk(m)].map((e) => e.props?.title).find(Boolean); }; expect(await mark(stopped)).toMatch(/지금은 계정이 멈춰 있어/); expect(await mark(table())).toMatch(/이 서버에만 접속하지 않습니다/);
  });
  it('거부한 뒤 할 일 — 자기 비밀번호로 붙는 서버는 통로마다 안내가 다르다(연결 시험은 SSH 로만 붙는다)', () => {
    expect(serverRefused(srv('1'))).toBeNull(); expect(serverRefused(srv('1', { refused: true })).title).toMatch(/‘한 대로 다시 확인’/); expect(serverRefused(srv('1', { refused: true, split: 'own' })).title).toMatch(/‘연결 시험’/); const w = serverRefused(srv('1', { refused: true, split: 'own', via: 'winrm' })).title; expect(w).toMatch(/‘한 대로 다시 확인’/); expect(w).not.toMatch(/연결 시험/);
    for (const r of [{ resumed: true, rejoined: true }, { rejoined: true }]) expect(verifiedText({ ...r, server: 's-1', ownPassword: true }, 'A')).toMatch(/이 서버가 거부했던 기록을 지웠습니다/); expect(verifiedText({ server: 's-1', ownPassword: true }, 'A')).not.toMatch(/거부했던/);
  });
  it('누르기 전에 말한다 — 거부가 다른 서버로 번질 수 있는 자리에만(이미 거부한 서버 · 키로 붙는 서버 · 멈춘 계정 · 이 서버만의 비밀번호는 아니다)', async () => {
    const RISK = /최근에 로그인된 다른 서버로 한 번 더 확인하고/; expect(verifyNote(srv('1'))).toMatch(RISK); for (const x of [srv('1', { refused: true }), srv('1', { keyMode: 'corp-default' }), srv('1', { split: 'own', via: 'winrm' }), undefined]) expect(verifyNote(x)).not.toMatch(RISK); expect(verifyNote(srv('1', { keyMode: 'corp-default', via: 'winrm' }))).toMatch(RISK); expect(verifyNote(srv('1'), { stopped: true })).not.toMatch(RISK);
    // 서버에 고정한 키로 확인하지 않는다 — 그 계정의 자격으로 붙는다: 계정에 기본 키가 없으면 공통 비밀번호가 나간다
    expect(verifyNote(srv('1', { keyMode: 'pinned' }))).toMatch(RISK); expect(verifyNote(srv('1', { keyMode: 'pinned' }), { accKey: true })).not.toMatch(RISK); expect(verifyNote(srv('1'), { accKey: true })).toMatch(RISK);
    for (const [keyRef, n] of [['', 1], ['k1', 0]]) { const k = await open(AccountsTab, props(view([srv('1', { keyMode: 'pinned' })], { accounts: [acc({ keyRef })] }))); await click(buttons(k, /^한 대로 다시 확인$/)[0]); expect(RISK.test(textOf(attr(k, 'data-sah-verify')[0])) ? 1 : 0).toBe(n); unmount(k); }
    let rt = await open(AccountsTab, props(table())); await click(buttons(rt, /^한 대로 다시 확인$/)[0]); expect(textOf(attr(rt, 'data-sah-verify')[0])).toMatch(RISK); await choose(selectNamed(rt, /^서버/), '1'); expect(textOf(attr(rt, 'data-sah-verify')[0])).not.toMatch(RISK); unmount(rt);
    rt = await open(HierTab, props(view([srv('1')], { accounts: accts }))); expect(textOf(rt.out)).not.toMatch(RISK); await click(buttons(rt, /^여기서 정하기$/)[0]); expect(textOf(rt.out)).toMatch(RISK); await click(buttons(rt, /^취소$/)[0]); await click(buttons(rt, /^따로 정하기$/)[0]); expect(textOf(rt.out)).toMatch(RISK); unmount(rt);
  });
  it('누르기 전에 말한다 — 단계의 지정을 지우면 위 단계 계정으로 먼저 로그인해 본다(위 단계가 없거나 키로 붙으면 말하지 않는다) · 키로 붙는 계정을 고르면 말하지 않는다', async () => {
    const RISK = /최근에 로그인된 다른 서버로 한 번 더 확인하고/; const at = async (assign) => { const rt = await open(HierTab, props(view([srv('1')], { accounts: accts, assign }))); await click(all(rt, (e) => e.type === 'button' && /^\s*Linux/.test(textOf(e)))[0]); const m = attr(rt, 'data-sah-risk').map(textOf); unmount(rt); return m; };
    const linux = { corp: 'vcA', level: 'linux', account: accts[0].id, auth: '' }; const both = await at([linux, { corp: 'vcA', level: 'all', account: accts[1].id, auth: '' }]); expect(both).toHaveLength(1); expect(both[0]).toMatch(RISK); expect(both[0]).toContain(accts[1].name); const none = await at([linux]); expect(none).toHaveLength(1); expect(none[0]).toMatch(/쓸 계정이 없어 접속하지 않습니다 — 법인 단계에 계정이 없습니다/); expect(none[0]).not.toMatch(RISK);
    // 법인 단계 계정의 OS 가 다르면 그 계정으로 가지 않는다 — 서버는 확인하지 않고 지운다. Windows 단계 ← 법인 Linux 도 같다
    const cross = async (level, corpOs) => { const list = [{ ...accts[0], os: level, family: level }, { ...accts[1], os: corpOs, family: corpOs }]; const rt = await open(HierTab, props(view([srv('1', { os: level })], { accounts: list, assign: [{ corp: 'vcA', level, account: list[0].id, auth: '' }, { corp: 'vcA', level: 'all', account: list[1].id, auth: '' }] }))); await click(all(rt, (e) => e.type === 'button' && (level === 'windows' ? /^\s*Windows/ : /^\s*Linux/).test(textOf(e)))[0]); const m = attr(rt, 'data-sah-risk'); const r = [m.length, m[0]?.props?.['data-sah-risk'], textOf(m[0])]; unmount(rt); return r; };
    for (const [lv, co, kind] of [['linux', 'windows', 'clear-none'], ['windows', 'linux', 'clear-none'], ['windows', 'windows', 'clear'], ['linux', 'linux', 'clear']]) { const [n, k, text] = await cross(lv, co); expect([lv, co, n, k]).toEqual([lv, co, 1, kind]); if (kind === 'clear-none') { expect(text).toMatch(/OS 가 달라 닿지 않습니다\(먼저 로그인해 보지 않습니다\)/); expect(text).not.toMatch(RISK); } }
    const byKey = [accts[0], { ...accts[1], keyRef: 'k1' }]; const at2 = async (auth) => { const rt = await open(HierTab, props(view([srv('1')], { accounts: byKey, assign: [linux, { corp: 'vcA', level: 'all', account: accts[1].id, auth }] }))); await click(all(rt, (e) => e.type === 'button' && /^\s*Linux/.test(textOf(e)))[0]); const n = attr(rt, 'data-sah-risk').length; unmount(rt); return n; }; expect([await at2(''), await at2('password')]).toEqual([0, 1]);
    // 지정 폼 · 따로 정하기 — 기본 키가 있는 계정이면 비밀번호가 나가지 않는다(비밀번호 고정 · WinRM 이면 나간다)
    const rt = await open(HierTab, props(view([srv('1')], { accounts: byKey }))); await click(buttons(rt, /^따로 정하기$/)[0]); expect(textOf(rt.out)).toMatch(RISK); await choose(all(rt, (e) => e.props?.value !== undefined && Array.isArray(e.props?.children) && textOf(e).includes(accts[1].name))[0], accts[1].id); expect(textOf(rt.out)).not.toMatch(RISK); unmount(rt);
    for (const [acc, o, n] of [[byKey[1], {}, false], [byKey[1], { auth: 'password' }, true], [byKey[1], { via: 'winrm' }, true], [byKey[0], {}, true], [null, {}, false]]) expect(sendsPassword(acc, o)).toBe(n);
  });
  it('서버 표 — 계정이 멈춰 있으면 거부한 서버도 그렇게 말한다 · 다시 확인 창은 다시 읽은 계정의 상태로 말하고, 계정이 없어지면 닫힌다', async () => {
    const stopped = [acc({ refused: ref(), stop: { current: true, at: 1, server: 's-3' } })]; const bad = srv('1', { refused: true }); const title = async (accounts) => { const rt = await open(ServersTab, props(view([bad], { accounts }))); const t = [...walk(rt.out)].map((e) => e.props?.title).filter((x) => typeof x === 'string' && /거부|멈춰/.test(x)); unmount(rt); return t.join('|'); };
    expect(await title(stopped)).toMatch(/지금은 계정이 멈춰 있어/); expect(await title([acc({ refused: ref() })])).not.toMatch(/지금은 계정이 멈춰 있어/); expect(serverStatus(bad, { accStopped: true }).title).toBe(serverRefused(bad, true).title); expect(serverStatus(bad).title).toBe(serverRefused(bad).title);
    for (const [o, l] of [[{}, '공통 계정 정지 중'], [{ accountId: '' }, '비밀번호'], [{ keyMode: 'corp-default' }, '키'], [{ split: 'own' }, '이 서버만의 비밀번호'], [{ agent: 'edge-a' }, '비밀번호'], [{ keyMode: 'corp-default', via: 'winrm' }, '키 · WinRM 정지 중']]) expect(serverStatus(srv('1', { keyMode: 'password', ...o }), { accStopped: true }).label).toBe(l); expect(serverStatus(srv('1', { keyMode: 'password' })).label).toBe('비밀번호');
    expect(serverStatus(srv('1', { keyMode: 'corp-default', via: 'winrm' }), { accStopped: true })).toMatchObject({ tone: 'warn', title: expect.stringMatching(/WinRM 으로는 접속하지 않습니다.*SSH 키로 하는 수집은 이 정지와 상관없습니다/) }); expect(serverStatus(srv('1', { keyMode: 'password' }), { accStopped: true }).title).not.toMatch(/WinRM/);
    // 이 서버만의 비밀번호가 아직 공통 비밀번호와 같다 — 공통 계정과 함께 멈춰 있다(정상처럼 보이지 않게)
    expect(serverStatus(srv('1', { split: 'own', heldByAccount: true }), { accStopped: true })).toMatchObject({ label: '공통 계정 정지 중', tone: 'bad', title: expect.stringMatching(/아직 공통 비밀번호와 같아/) }); expect(serverStatus(srv('1', { split: 'own', heldByAccount: true })).label).toBe('이 서버만의 비밀번호');
    //   키로 붙는 서버는 비밀번호의 정지와 상관없고, WinRM 만 멈춘 서버는 SSH 수집이 계속된다(전부 멈췄다고 하지 않는다)
    expect(serverStatus(srv('1', { split: 'own', heldByAccount: true, keyMode: 'corp-default' }), { accStopped: true }).label).toBe('키'); expect(serverStatus(srv('1', { split: 'own', heldByAccount: true, keyMode: 'corp-default', via: 'winrm' }), { accStopped: true })).toMatchObject({ label: '키 · WinRM 정지 중', tone: 'warn', title: expect.stringMatching(/아직 공통 비밀번호와 같아.*SSH 키로 하는 수집은 이 정지와 상관없습니다/) });
    // 거부한 서버도 같다 — SSH 는 키로 붙는 서버면 멈춘 것은 WinRM 접속뿐이다
    for (const [o, re] of [[{ keyMode: 'corp-default', via: 'winrm' }, /이 서버에 WinRM 으로는 접속하지 않습니다/], [{ keyMode: 'corp-default', via: 'winrm', split: 'own' }, /같아 이 서버에 WinRM 으로는 접속하지 않습니다/], [{ keyMode: 'password', via: 'winrm' }, /이 서버에만 접속하지 않습니다/], [{ keyMode: 'password' }, /이 서버에만 접속하지 않습니다/], [{ keyMode: 'password', split: 'own' }, /같아 이 서버에 접속하지 않습니다/]]) expect(serverRefused(srv('1', { refused: true, ...o })).title).toMatch(re);
    expect(serverRefused(srv('1', { refused: true, keyMode: 'corp-default', via: 'winrm' }), true).title).toMatch(/정지를 풀어도 이 서버에는 WinRM 으로는 접속하지 않습니다/); expect(serverRefused(srv('1', { refused: true, keyMode: 'password' }), true).title).toMatch(/정지를 풀어도 이 서버에는 접속하지 않습니다/);
    expect(verifyTargets([srv('1', { keyMode: 'pinned' }), srv('2'), srv('3', { split: 'own', via: 'winrm' }), srv('4', { split: 'own' })]).map((s) => s.id)).toEqual(['2', '1', '3']);
    const RISK = /최근에 로그인된 다른 서버로 한 번 더 확인하고/; const rt = await open(AccountsTab, props(view([srv('3')], { accounts: [acc()] }))); await click(buttons(rt, /^한 대로 다시 확인$/)[0]); expect(textOf(attr(rt, 'data-sah-verify')[0])).toMatch(RISK);
    rt.props = props(view([srv('3')], { accounts: stopped })); H.render(rt); expect(textOf(attr(rt, 'data-sah-verify')[0])).not.toMatch(RISK); rt.props = props(view([srv('3')], { accounts: [] })); H.render(rt); expect(attr(rt, 'data-sah-verify')).toHaveLength(0); unmount(rt);
  });
  it('지정 · 지우기가 거부되면 후보를 다시 받는다 — 방금 거부한 서버가 골라진 채 남지 않는다(승인은 그대로) · 확인할 서버가 없던 까닭을 갈라 말한다', async () => {
    let n = 0; const sent = []; H.api.postJson = async (_p, b) => { sent.push(b.verifyServerId); n += 1; if (n === 1) throw needVerify({ candidates: [{ id: '3', name: 's-3' }, { id: '1', name: 's-1' }] }); throw Object.assign(new Error('409'), { body: { code: 'verify-failed', reason: '로그인 거부' } }); };
    const rt = await open(HierTab, props(view([srv('1'), srv('3')], { accounts: accts }))); all(rt, (e) => e.type === 'input' && e.props['aria-label'] === 's-3 고르기')[0].props.onChange(); await flush(); const go = async () => { await typeOtp(rt); await click(buttons(rt, /승인/)[0]); };
    await go(); expect(verifySelect(rt).props.value).toBe('3'); await go(); expect(sent).toEqual(['', '3']); expect(verifySelect(rt).props.value).toBe('3'); unmount(rt);   // 승인은 비우지 않는다 — 빈 값은 ‘첫 대’ 라 고르지 않은 서버로 바로 로그인한다
    // 승인에 확인 서버를 골라 둔 채 다른 서버의 ‘따로 정하기’ 가 실패해도 그대로다
    { const keep = { ...H.api }; const r3 = await open(HierTab, props(view([srv('1'), srv('3')], { accounts: accts }))); all(r3, (e) => e.type === 'input' && e.props['aria-label'] === 's-3 고르기')[0].props.onChange(); await flush(); n = 0; await typeOtp(r3); await click(buttons(r3, /승인/)[0]); expect(verifySelect(r3).props.value).toBe('3'); await click(buttons(r3, /^따로 정하기$/)[0]); await choose(all(r3, (e) => e.props?.value !== undefined && Array.isArray(e.props?.children) && textOf(e).includes(accts[1].name))[0], accts[1].id); H.api.putJson = async () => { throw Object.assign(new Error('409'), { body: { code: 'test-failed', reason: '로그인 거부' } }); }; H.api.postJson = H.api.putJson; await typeOtp(r3); await click(buttons(r3, /이 계정|사용|저장/)[0]); expect(verifySelect(r3).props.value).toBe('3'); unmount(r3); Object.assign(H.api, keep); }
    const x = await open(HierTab, props(view([srv('1'), srv('3')], { accounts: accts, assign: [{ corp: 'vcA', level: 'linux', account: accts[0].id, auth: '' }] }))); await click(all(x, (e) => e.type === 'button' && /^\s*Linux/.test(textOf(e)))[0]); n = 0; sent.length = 0; const drop = async () => { await typeOtp(x); await click(buttons(x, /지우기/)[0]); }; const picks = () => all(x, (e) => e.props?.value !== undefined && Array.isArray(e.props?.children) && /먼저|고르세요|s-1/.test(textOf(e)) && /s-3/.test(textOf(e)));
    H.api.delJson = H.api.putJson = H.api.postJson; await drop(); expect(picks().map((e) => e.props.value)).toEqual(['3']); await drop(); expect(picks()).toEqual([]); unmount(x);
    expect(approvedUncheckedText({ using: 2 })).toMatch(/쓰게 되는 2대는 모두 이 서버만의 비밀번호를 써서/); for (const x of [{ using: 0 }, {}, null]) expect(approvedUncheckedText(x)).toMatch(/지금 닿는 계정이 없어/);
    H.api.postJson = async () => ({ ok: true, approved: 1, using: 1 }); const o = await open(HierTab, props(view([srv('1', { split: 'own' })], { accounts: accts }))); all(o, (e) => e.type === 'input' && e.props['aria-label'] === 's-1 고르기')[0].props.onChange(); await flush(); await typeOtp(o); await click(buttons(o, /승인/)[0]); expect(said.at(-1)[0]).toMatch(/모두 이 서버만의 비밀번호를 써서/); unmount(o);
  });
  it('먼저 확인할 서버 — 승인하면 쓸 계정을 이미 거부한 서버는 표시하고 뒤로 보낸다 · 계정 저장 폼의 후보는 ‘지금까지의 비밀번호’ 라고 한다', async () => {
    const rt = await open(HierTab, props(view([srv('1', { refusedInherit: true }), srv('2', { lineOther: { pick: [], inherit: true } }), srv('3')], { accounts: accts }))); const tick = async (name) => { all(rt, (e) => e.type === 'input' && e.props['aria-label'] === `${name} 고르기`)[0].props.onChange(); await flush(); };
    await tick('s-1'); expect(optionsOf(verifySelect(rt))).toEqual([['', '고른 서버의 첫 대'], ['1', 's-1 — 이 계정을 거부함']]); await tick('s-2'); await tick('s-3'); expect(optionsOf(verifySelect(rt))).toEqual([['', '거부 · 자기 비밀번호 표시가 없는 첫 서버'], ['3', 's-3'], ['2', 's-2 — 이 서버만의 비밀번호 있음'], ['1', 's-1 — 이 계정을 거부함']]); unmount(rt);
    H.api.postJson = H.api.putJson = async () => { throw needVerify({ candidates: [{ id: '3', name: 's-3' }, { id: '1', name: 's-1', refused: true }] }); }; const f = await open(AccountsTab, props(table())); await click(buttons(f, /^수정$/)[0]); await choose(all(f, (e) => e.type === 'input' && e.props.type === 'password')[0], 'New#Common-1'); await typeOtp(f); await click(buttons(f, /저장/).at(-1)); expect(optionsOf(verifySelect(f)).slice(-2)).toEqual([['3', 's-3'], ['1', 's-1 — 지금까지의 비밀번호를 거부함']]); unmount(f);
  });
  it('연결 시험 — 거부했던 서버가 통하거나 접속하지 못하면 화면을 다시 읽는다 · 통하던 서버가 또 통하면 읽지 않는다', async () => {
    const run = async (s, answer) => { H.api.postJson = async () => answer(); reloads = 0; const rt = await open(ServersTab, props(view([s]))); await click(buttons(rt, /^연결 시험$/)[0]); unmount(rt); return reloads; }; const ok = () => ({ ok: true, connected: true, authKind: 'password' });
    expect(await run(srv('1', { refused: true }), ok)).toBe(1); expect(await run(srv('1'), ok)).toBe(0); expect(await run(srv('1'), () => ({ ok: true, connected: false, reason: '로그인 거부' }))).toBe(1); expect(await run(srv('1'), () => { throw new Error('404'); })).toBe(1);
  });
});

describe('누른 결과 글 — 화면을 내려도 보인다(폼은 표 아래에 열린다 · 실패를 못 보고 다시 누르면 같은 비밀번호가 또 나간다)', () => {
  it('글이 없으면 그리지 않는다 · 있으면 그 글과 닫기 단추', async () => {
    const { SayBar } = await import('./sshAccessParts.jsx'); for (const msg of [null, undefined, { text: '' }]) expect(SayBar({ msg, onClose() {} })).toBe(null);
    let closed = 0; const el = SayBar({ msg: { text: '확인하지 못해 되돌렸습니다', tone: 'bad' }, onClose: () => { closed += 1; } }); expect([el.props.role, el.props.className]).toEqual(['status', 'ssa-say']); expect(textOf(el)).toBe('확인하지 못해 되돌렸습니다닫기'); el.props.children[1].props.onClick(); expect(closed).toBe(1);
  });
  it('붙어 있을 수 있는 자리다 — 부모가 격자면 sticky 가 자기 칸을 벗어나지 못한다', async () => {
    const fs = await import('node:fs'); const read = (f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8'); const css = read('./sshAccess.css');
    expect(css).toMatch(/\.ssa-say \{ position: sticky; top: calc\(var\(--topbar-h/); expect(css).toMatch(/\.ssa\.ssa-page \{ display: flex; flex-direction: column; \}/); expect(css).toMatch(/\.ssa\.ssa-page > \* \{ flex: 0 0 auto; \}/); expect(read('./SshAccessSettings.jsx')).toMatch(/<div className="ssa ssa-page">\n(?:(?!<div className="ssa).*\n)*? {6}<SayBar /);
  });
});

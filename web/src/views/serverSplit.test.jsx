// 이 서버만의 비밀번호(공통 계정과 겹쳐 쓰는 서버 — 서버 응답 `split`) — 서버 접속 화면의 표지 · 되돌리기 · 공통 계정의 셈과, 베어메탈 스토리지 서버 폼의 안내.
//   판정은 서버가 한다(목록의 split · splitN) — 여기는 그 모양의 응답으로 화면이 무엇을 말하고 무엇을 보내는지만 본다. DOM 이 없어 audit2733k 와 같은 작은 훅 실행기를 쓴다(모양은 Chromium 몫).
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
const { HierTab, AccountsTab } = await import('./ServerAccessHier.jsx'); const { default: BmStorageTool } = await import('./tools/BmStorageTool.jsx'); const { default: BmOnboardPanel } = await import('./tools/BmOnboardPanel.jsx'); const { CsvImportModal } = await import('../components/CsvBulkModals.jsx');
const { serverSplitText, splitFormNote, usesSharedPassword, verifiedText, SPLIT_MISSING_WHY, accountUsers, sourceCounts, leafText, serverSides } = await import('./serverAccessText.js'); const { default: SshAccessSettings, SecurityTab, ServersTab, FoldersTab } = await import('./SshAccessSettings.jsx'); const { default: SecretsSettings } = await import('./SecretsSettings.jsx'); const { serverStatus } = await import('./sshAccessText.js');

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

describe('서버 접속 — 계층 탭의 서버 줄', () => {
  it('자기 비밀번호를 쓰는 서버에만 표지와 되돌리기 — 본인 OTP 와 본 주소를 함께 보내고, 통했을 때만 지웠다고 말한다', async () => {
    const rt = await open(HierTab, props(view([srv('1', { split: 'own' }), srv('2'), srv('3', { split: 'missing' })])));
    const marks = attr(rt, 'data-sah-split'); expect(marks.map((e) => e.props['data-sah-split'])).toEqual(['own', 'missing']); expect(textOf(marks[0])).toBe('이 서버만의 비밀번호'); expect(textOf(marks[1])).toBe(`이 서버만의 비밀번호 없음${SPLIT_MISSING_WHY}`); expect(attr(rt, 'data-sah-split-note')).toHaveLength(1);
    const back = buttons(rt, /^공통 비밀번호로 되돌리기$/); expect(back).toHaveLength(2); await click(back[0]); expect(sent).toEqual([]); expect(said.at(-1)[0]).toMatch(/본인 OTP/);
    await typeOtp(rt); await click(buttons(rt, /^공통 비밀번호로 되돌리기$/)[0]); expect(sent).toEqual([['/settings/ssh-access/servers/1/shared-password', { expectAddr: '10.0.0.1|22|monitor', otp: '123456' }]]); expect(said.at(-1)).toEqual(['s-1 — 공통 계정 공용-모니터 의 비밀번호로 로그인되는 것을 확인하고, 이 서버만의 비밀번호를 지웠습니다.', 'ok']); expect(reloads).toBe(1);
    expect(all(rt, (e) => e.type?.name === 'Otp')[0].props.value).toBe(''); unmount(rt);
  });
  it('따로 정하기 — 같은 계정을 다시 골라도 자기 비밀번호를 계속 쓴다고 말한다(공통 비밀번호를 쓰는 서버에는 말하지 않는다)', async () => {
    const rt = await open(HierTab, props(view([srv('1', { split: 'own' }), srv('2')]))); const pick = async (i) => { await click(buttons(rt, /^따로 정하기$/)[i]); return textOf(rt.out); }; expect(await pick(0)).toMatch(/그대로 골라도 이 서버만의 비밀번호를 계속 씁니다/); expect(await pick(1)).not.toMatch(/그대로 골라도/); unmount(rt);
  });
  it('실패(ok:false · 던짐)는 까닭 그대로 — 지웠다고 하지 않고, 다시 보내지 않는다', async () => {
    const rt = await open(HierTab, props(view([srv('1', { split: 'own' })])));
    for (const answer of [async () => ({ ok: false, code: 'test-failed', reason: '공통 비밀번호가 거부됐습니다 — 그대로 둡니다' }), async () => { throw Object.assign(new Error('409'), { body: { reason: '공통 비밀번호가 거부됐습니다 — 그대로 둡니다' } }); }]) {
      let n = 0; H.api.postJson = async () => { n += 1; return answer(); }; await typeOtp(rt); await click(buttons(rt, /^공통 비밀번호로 되돌리기$/)[0]); expect(n).toBe(1); expect(said.at(-1)).toEqual(['공통 비밀번호가 거부됐습니다 — 그대로 둡니다', 'bad']); expect(reloads, '로그인해 본 실패만 다시 읽는다(멈춤이 바뀌었을 수 있다)').toBe(1);
    } unmount(rt);
  });
  it('엣지가 정하는 서버 · 키로 붙는 서버에는 되돌리기가 없다 · 나눈 서버가 없으면 설명도 없다', async () => {
    let rt = await open(HierTab, props(view([srv('1', { split: 'own', agent: 'edge-1' }), srv('2', { split: 'own', keyMode: 'corp-default' })]))); expect(buttons(rt, /되돌리기$/).filter((b) => /공통 비밀번호/.test(textOf(b)))).toHaveLength(0); unmount(rt);
    rt = await open(HierTab, props(view([srv('1')]))); expect(attr(rt, 'data-sah-split-note')).toHaveLength(0); expect(attr(rt, 'data-sah-split')).toHaveLength(0); unmount(rt);
  });
});

describe('서버 접속 — 공통 계정 탭', () => {
  const again = (rt) => buttons(rt, /^한 대로 다시 확인$/)[0];
  it('자기 비밀번호를 쓰는 서버 수를 말하고, 그 서버로는 공통 비밀번호를 확인하지 않는다', async () => {
    const rt = await open(AccountsTab, props(view([srv('1', { split: 'own' }), srv('2'), srv('3', { split: 'missing' })], { accounts: [acc({ splitN: 2 })] })));
    expect(textOf(attr(rt, 'data-sah-splitn')[0])).toBe('2대는 자기 비밀번호'); await click(again(rt)); const sel = all(rt, (e) => e.props?.value === '2' && e.type !== 'option')[0]; expect(sel).toBeTruthy(); expect([...walk(sel)].filter((e) => e.type === 'option').map((e) => e.props.value)).toEqual(['2']);
    await typeOtp(rt); await click(buttons(rt, /^한 번 로그인해 보기$/)[0]); expect(sent[0]).toEqual(['/settings/ssh-access/accounts/a1/verify', { serverId: '2', otp: '123456' }]); unmount(rt);
  });
  it('이 서버만의 비밀번호로 WinRM 에 붙는 서버는 여기서 확인한다 — 공통 비밀번호로 붙는 서버가 먼저 · 화면이 본 접속처를 함께 보낸다 · 무엇을 확인하고 무엇을 풀었는지 가른다 · SSH 로 붙는 서버 · 값이 없는 서버는 없다', async () => {
    const list = [srv('1', { split: 'own', via: 'winrm', addr: '10.0.0.1:22|svc' }), srv('2'), srv('3', { split: 'missing', via: 'winrm' }), srv('4', { split: 'own' })]; const said = []; const pr = props(view(list, { accounts: [acc({ splitN: 3 })] })); pr.say = (...a) => said.push(a);
    let rt = await open(AccountsTab, pr); await click(again(rt)); const sel = () => all(rt, (e) => ['1', '2'].includes(e.props?.value) && e.type !== 'option' && e.props.onChange)[0];
    expect([...walk(sel())].filter((e) => e.type === 'option').map((e) => [e.props.value, textOf(e)])).toEqual([['2', list[1].name], ['1', `${list[0].name} (이 서버만의 비밀번호)`]]); expect(textOf(attr(rt, 'data-sah-verify')[0])).toMatch(/성공하면 계정 정지를 풀고/);
    sel().props.onChange({ target: { value: '1' } }); await flush(); expect(textOf(attr(rt, 'data-sah-verify')[0])).toMatch(/이 서버만의 비밀번호로 이 서버에 WinRM 으로 한 번만.*계정의 정지와 확인 기록은 그대로/);
    const post = H.api.postJson; H.api.postJson = async (p, b) => { sent.push([p, b]); return { ok: true, server: 's-1', ownPassword: true, resumed: true }; }; await typeOtp(rt); await click(buttons(rt, /^한 번 로그인해 보기$/)[0]); H.api.postJson = post;
    expect(sent.at(-1)).toEqual(['/settings/ssh-access/accounts/a1/verify', { serverId: '1', expectAddr: '10.0.0.1:22|svc', otp: '123456' }]); expect(said.at(-1)).toEqual(['s-1 — 이 서버만의 비밀번호로 로그인됨 · 이 서버의 접속 정지를 풀었습니다. 공통 계정의 정지와 확인 기록은 그대로입니다.', 'ok']); unmount(rt);
    // 그런 서버만 있어도 확인할 수 있다 — 다만 새 공통 비밀번호를 ‘확인하고 저장’ 할 서버는 아니다
    rt = await open(AccountsTab, props(view([list[0]], { accounts: [acc({ splitN: 1 })] }))); expect(again(rt).props.disabled).toBe(false); expect(again(rt).props.title).toBeUndefined(); await click(buttons(rt, /^수정$/)[0]); all(rt, (e) => e.type === 'input' && e.props.type === 'password')[0].props.onChange({ target: { value: 'New#1' } }); await flush(); expect(buttons(rt, /^저장$/)).toHaveLength(1); unmount(rt);
    expect(verifiedText({ server: 's', ownPassword: true, resumed: false }, '계정')).toBe('s — 이 서버만의 비밀번호로 로그인됨. 공통 계정의 정지와 확인 기록은 그대로입니다.'); expect(verifiedText({ server: 's', resumed: true }, '계정')).toBe('계정 — s 에서 로그인됨 · 계정 정지를 풀었습니다.'); expect(verifiedText({ server: 's', keptStop: true, reason: '까닭' }, '계정')).toBe('계정 — s 에서 로그인됨. 까닭');
  });
  it('쓰는 서버가 모두 자기 비밀번호면 확인할 서버가 없다 — 단추를 잠그고 까닭을 단다 · 새 비밀번호 저장도 ‘확인하고’ 라 하지 않는다', async () => {
    const rt = await open(AccountsTab, props(view([srv('1', { split: 'own' })], { accounts: [acc({ splitN: 1 })] }))); expect(again(rt).props.disabled).toBe(true); expect(again(rt).props.title).toMatch(/모두 자기 비밀번호를 써서/);
    await click(buttons(rt, /^수정$/)[0]); const pw = all(rt, (e) => e.type === 'input' && e.props.type === 'password')[0]; pw.props.onChange({ target: { value: 'New#1' } }); await flush(); expect(buttons(rt, /^저장$/)).toHaveLength(1); unmount(rt);
    const r2 = await open(AccountsTab, props(view([srv('1')], { accounts: [acc({ splitN: 0 })] }))); expect(attr(r2, 'data-sah-splitn')).toHaveLength(0); expect(again(r2).props.disabled).toBe(false); expect(again(r2).props.title).toBeUndefined(); unmount(r2);
    const r3 = await open(AccountsTab, props(view([]))); expect(again(r3).props.disabled).toBe(true); expect(again(r3).props.title).toBeUndefined(); unmount(r3);
  });
});

describe('문구 도우미', () => {
  it('표지 — 키로 붙는 서버는 말하지 않는다(WinRM 은 키가 없다) · 없는 까닭을 하나로 단정하지 않는다', () => {
    expect(serverSplitText(srv('1'))).toBeNull(); expect(serverSplitText(null)).toBeNull(); expect(serverSplitText(srv('1', { split: 'missing', keyMode: 'pinned' }))).toBeNull(); expect(serverSplitText(srv('1', { split: 'missing', keyMode: 'corp-default', via: 'winrm' })).tone).toBe('bad'); expect(serverSplitText(srv('1', { split: 'missing', keyMode: 'none' })).tone).toBe('bad');
    expect(SPLIT_MISSING_WHY).toMatch(/없거나 읽지 못해/); expect(['own', 'missing', '', undefined].map((split) => usesSharedPassword({ split }))).toEqual([false, false, true, true]); expect(usesSharedPassword(null)).toBe(false);
  });
  it('서버 표의 상태 — 값이 없는 서버를 ‘비밀번호’ 라고 하지 않는다 · 실제로 막는 키 사유가 먼저', () => {
    expect(serverStatus(srv('1'))).toEqual({ label: '비밀번호', tone: 'warn' }); expect([serverStatus(srv('1', { split: 'own' })).label, serverStatus(srv('1', { split: 'own' })).tone]).toEqual(['이 서버만의 비밀번호', 'warn']); expect(serverStatus(srv('1', { split: 'missing', keyMode: 'none' }))).toEqual({ label: '이 서버만의 비밀번호 없음', tone: 'bad', title: SPLIT_MISSING_WHY });
    expect(serverStatus(srv('1', { split: 'own', accountMissing: true })).label).toBe('공통 계정 없음'); expect(serverStatus(srv('1', { split: 'own', keyMode: 'pinned' })).label).toBe('키');
  });
  it('스토리지 폼 — 고른 인증이 그 공통 계정일 때만 · 주소가 바뀌면 지운다고 먼저 말한다 · 값이 없으면 접속하지 않는다고 말한다', () => {
    const saved = { id: 'x', host: '10.0.0.5', port: 22, username: 'monitor', credRef: 'a1', hasPassword: false, split: { acct: 'a1', login: 'monitor', at: 1, state: 'ok' } }; const accounts = [{ id: 'a1', name: '공용-모니터' }]; const f = (over = {}) => ({ ...saved, auth: 'acc:a1', password: '', ...over });
    const n = splitFormNote(saved, f(), { accounts }); expect(n).toEqual({ head: '공통 계정 ‘공용-모니터’ 의 이름에 이 서버만의 비밀번호를 씁니다 — 아래 비밀번호 칸에 넣으면 그 비밀번호가 바뀝니다(공통 계정의 비밀번호는 그대로입니다).', drop: '', tone: '' }); expect(splitFormNote(saved, f()).head).toMatch(/공통 계정 ‘monitor’/);
    for (const auth of ['', 'acc:a2', 'key:k1']) expect(splitFormNote(saved, f({ auth }), { accounts }).head).toBe(''); for (const s of [null, undefined, { ...saved, split: undefined }]) expect(splitFormNote(s, f(), { accounts })).toEqual({ head: '', drop: '', tone: '' }); expect(splitFormNote(saved, null)).toEqual({ head: '', drop: '', tone: '' });
    for (const ch of [{ host: '10.0.0.6' }, { port: 2222 }]) expect(splitFormNote(saved, f(ch), { accounts }).drop).toMatch(/이 서버만의 비밀번호를 지웁니다.*새 비밀번호를 넣거나 공통 비밀번호로 되돌릴 때까지/); for (const ch of [{ host: ' 10.0.0.5 ', port: '' }, { username: 'root' }, { host: '10.0.0.6', password: 'x' }]) expect(splitFormNote(saved, f(ch), { accounts }).drop).toBe('');
    // 로그인 이름이 같은 다른 공통 계정(서버 판정 splitOther) — 저장하기 전에 말한다(막지 않는다). 그 표지가 없는 계정(이름이 다름 · 키로 붙음)은 말하지 않는다
    const other = splitFormNote(saved, f({ auth: 'acc:a2' }), { accounts: [...accounts, { id: 'a2', name: '새-모니터', splitOther: true }] }); expect(other.tone).toBe('warn'); expect(other.drop).toBe(''); expect(other.head).toMatch(/^이 서버에는 이 서버만의 비밀번호가 있습니다 — 고른 공통 계정의 비밀번호로는 붙지 못할 수 있습니다/); expect(other.head).toMatch(/다른 공통 계정에 묶여 있어/); expect(other.head).not.toMatch(/`/);
    expect(splitFormNote(saved, f({ auth: 'acc:a2' }), { accounts: [{ id: 'a2', name: 'x', splitOther: false }, { id: 'a3', splitOther: true }] }).head).toBe(''); expect(splitFormNote({ ...saved, split: undefined }, f({ auth: 'acc:a2' }), { accounts: [{ id: 'a2', splitOther: true }] }).head).toBe('');
    const gone = { ...saved, split: { ...saved.split, state: 'missing' } }; expect(splitFormNote(gone, f(), { accounts })).toMatchObject({ tone: 'warn' }); expect(splitFormNote(gone, f(), { accounts }).head).toMatch(/없거나 읽지 못해 이 서버에 접속하지 않습니다 — 아래 비밀번호 칸에 새로 넣거나/); expect(splitFormNote(gone, f({ host: 'b' }), { accounts, locked: true })).toMatchObject({ head: expect.stringMatching(/설정 소유자가 아래/), drop: expect.stringMatching(/설정 소유자가 새 비밀번호를 넣거나/) });
    // 위 단계에서 물려받는 서버 — 여기 넣은 비밀번호는 이 줄의 값이 아니라 그 서버의 자격이 된다(물려받지 않게 된다)
    const inh = { ...saved, credRef: '', inherit: { key: 'k' } }; expect(splitFormNote(inh, f({ auth: '' }), { accounts }).head).toMatch(/물려받지 않고 여기 적은 계정과 비밀번호로/);
    // 주소가 바뀌면 물려받기 승인도 풀린다 — 되돌릴 공통 비밀번호가 없으므로 다시 승인하거나 여기 새 비밀번호를 넣으라고 한다(공통 계정으로 묶인 서버의 문구와 다르다)
    const iDrop = (locked) => splitFormNote(inh, f({ auth: '', host: '10.0.0.6' }), { accounts, locked }).drop; expect(iDrop(false)).toBe('주소 · 포트를 바꾸면 이 서버만의 비밀번호를 지우고 물려받기 승인도 풀립니다 — 설정 › 보안 › 서버 접속에서 다시 승인하거나 여기에 새 비밀번호를 넣으세요.'); expect(iDrop(true)).toMatch(/설정 소유자가 여기에 새 비밀번호를/); expect(splitFormNote(inh, f({ auth: '' }), { accounts }).drop).toBe('');
    expect(splitFormNote({ ...inh, inherit: { key: '' } }, f({ auth: '' }), { accounts }).head).toBe('');
  });
});

describe('베어메탈 스토리지 — 서버 폼', () => {
  const bm = { id: 'x', name: 'bm-1', host: '10.0.0.5', port: 22, username: 'monitor', agent: '', dispatch: 'poll', groups: [], mounts: ['/'], enabled: true, credRef: 'a1', hasPassword: false, split: { acct: 'a1', login: 'monitor', at: 1, state: 'ok' } };
  const data = (over = {}) => ({ ok: true, total: { count: 1, size: 0, used: 0, avail: 0, pct: null }, groups: [], servers: [{ id: 'x', name: 'bm-1', host: '10.0.0.5', groups: [], mounts: [], agent: '', enabled: true }], config: [bm], settings: { intervalMinutes: 10 }, status: {}, agents: [], datacenters: [], keyvault: false, ...over });
  const form = async (d) => { H.api.fetchJson = async (p) => (p.includes('auth-choices') ? { ok: true, keys: [], accounts: [{ id: 'a1', name: '공용-모니터', username: 'monitor', selectable: true }, { id: 'a2', name: '새-모니터', username: 'monitor', selectable: true, splitOther: true }, { id: 'a3', name: '다른-이름', username: 'svc', selectable: true }] } : p === '/tools/bm-storage' ? d : { ok: true }); H.api.usePolling = () => ({ data: null });
    const rt = await open(BmStorageTool, {}); await click(buttons(rt, /^(수정|편집)$/)[0]); await new Promise((r) => setTimeout(r, 340)); await flush(); return rt; };
  it('안내가 비밀번호 칸 위에 있고, 주소를 바꾸면 폐기를 먼저 말한다 · 공통 계정만 쓰는 서버에는 없다', async () => {
    let rt = await form(data()); const head = attr(rt, 'data-bm-split'); expect(textOf(head[0])).toMatch(/^공통 계정 ‘공용-모니터’ 의 이름에 이 서버만의 비밀번호를 씁니다 — 아래 비밀번호 칸에/); const order = all(rt, (e) => e === head[0] || (e.type === 'input' && e.props.type === 'password')); expect(order[0]).toBe(head[0]); expect(attr(rt, 'data-bm-split-drop')).toHaveLength(0);
    all(rt, (e) => e.type === 'input' && e.props.value === '10.0.0.5')[0].props.onChange({ target: { value: '10.0.0.9' } }); await flush(); expect(textOf(attr(rt, 'data-bm-split-drop')[0])).toMatch(/이 서버만의 비밀번호를 지웁니다/); unmount(rt);
    rt = await form(data({ config: [{ ...bm, split: undefined }] })); expect(attr(rt, 'data-bm-split')).toHaveLength(0); unmount(rt);
    // 키볼트가 켜진 포탈에는 비밀번호 칸이 없다 — 상태 한 줄이 이 서버만의 비밀번호라고 말하고, 주소를 바꾸면 계정을 지운다고 먼저 말한다
    rt = await form(data({ keyvault: true, config: [{ ...bm, access: { source: 'own', split: true, who: 'monitor' } }] })); expect(attr(rt, 'data-bm-split')).toHaveLength(0); expect(all(rt, (e) => e.type === 'input' && e.props.type === 'password')).toHaveLength(0); expect(all(rt, (e) => typeof e.type === 'function' && e.props.notice && !e.props.compact).map((e) => e.props.notice.why).join(' ')).toContain('이 서버만의 비밀번호로');
    all(rt, (e) => e.type === 'input' && e.props.value === '10.0.0.5')[0].props.onChange({ target: { value: '10.0.0.9' } }); await flush(); expect(textOf(rt.out)).toContain('이 서버에 정해 둔 계정(비밀번호 · 키 · 고른 계정 · 물려받기 승인)을 지웁니다'); unmount(rt);
  });

  it('로그인 이름이 같은 다른 공통 계정을 고르면 저장하기 전에 말한다(고르기 목록의 splitOther 를 그대로 따른다) · 저장은 막지 않는다', async () => {
    const rt = await form(data()); H.api.fetchJson = async () => ({ ok: true }); const pick = async (v) => { all(rt, (e) => String(e.props?.value || '').startsWith('acc:') && e.type !== 'option' && e.props.onChange)[0].props.onChange({ target: { value: v } }); await flush(); };
    await pick('acc:a2'); expect(textOf(attr(rt, 'data-bm-split')[0])).toMatch(/고른 공통 계정의 비밀번호로는 붙지 못할 수 있습니다/); expect(attr(rt, 'data-bm-split')[0].props.style.color).toBe('var(--amber)'); expect(buttons(rt, /^저장$/)[0].props.disabled).toBeFalsy(); await pick('acc:a3'); expect(attr(rt, 'data-bm-split')).toHaveLength(0); unmount(rt);
  });

  // 폼에 적고 저장을 누른다 — 보낸 본문과 답에 따른 화면
  const typeIn = async (rt, pred, value) => { all(rt, (e) => e.type === 'input' && pred(e.props))[0].props.onChange({ target: { value } }); await flush(); }; const pwBox = (p) => p.type === 'password'; const hostBox = (p) => p.placeholder === '192.168.10.5'; const otpBox = (rt) => all(rt, (e) => e.type === 'input' && e.props.autoComplete === 'one-time-code');
  const saveWith = async (rt, answer) => { const sent = []; H.api.postJson = async (_p, b) => { sent.push(b); if (answer instanceof Error) throw answer; return answer; }; await click(buttons(rt, /^저장$/)[0]); return sent[0]; };
  it('이 서버만의 비밀번호를 바꾸는 저장만 그렇게 밝힌다(passwordFor) — 비밀번호를 비운 저장 · 다른 인증을 고른 저장 · 줄이 없는 서버에는 없다', async () => {
    let rt = await form(data()); await typeIn(rt, pwBox, 'New#Line-1'); let b = await saveWith(rt, { ok: true }); expect(b.passwordFor).toBe('split'); expect([b.credRef, b.password, 'auth' in b, 'otpAsk' in b]).toEqual(['a1', 'New#Line-1', false, false]); unmount(rt);
    rt = await form(data()); b = await saveWith(rt, { ok: true }); expect('passwordFor' in b).toBe(false); unmount(rt);
    rt = await form(data()); await typeIn(rt, pwBox, 'Indiv#1'); all(rt, (e) => e.props?.value === 'acc:a1' && e.type !== 'option' && e.props.onChange)[0].props.onChange({ target: { value: '' } }); await flush(); b = await saveWith(rt, { ok: true }); expect(['passwordFor' in b, b.credRef]).toEqual([false, '']); unmount(rt);
    rt = await form(data({ config: [{ ...bm, split: undefined }] })); await typeIn(rt, pwBox, 'x#1'); b = await saveWith(rt, { ok: true }); expect('passwordFor' in b).toBe(false); unmount(rt);
  });
  it('묶인 서버의 주소 · 포트 · 계정 이름만 고쳐도 본인 OTP 칸이 뜬다 · 이름만 고치면 뜨지 않는다 · 소유자가 아니면 없다 · 서버가 OTP 를 요구하면 연다', async () => {
    for (const [pred, v, n] of [[hostBox, '10.0.0.9', 1], [(p) => p.type === 'number' && p.max === 65535, '2222', 1], [(p) => p.value === 'monitor', 'svc', 1], [(p) => p.value === 'bm-1', 'bm-2', 0]]) { const rt = await form(data()); expect(otpBox(rt)).toHaveLength(0); await typeIn(rt, pred, v); expect(otpBox(rt), v).toHaveLength(n); unmount(rt); }
    let rt = await form(data()); await typeIn(rt, hostBox, '10.0.0.9'); await typeIn(rt, (p) => p.autoComplete === 'one-time-code', '123456'); expect((await saveWith(rt, { ok: true })).otp).toBe('123456'); unmount(rt);
    rt = await form(data()); expect(otpBox(rt)).toHaveLength(0); const e = Object.assign(new Error('403'), { status: 403, body: { ok: false, needOtp: true, reason: '본인 OTP 가 필요합니다' } }); await saveWith(rt, e); expect(otpBox(rt)).toHaveLength(1); expect(textOf(rt.out)).toMatch(/본인 OTP 가 필요합니다/); expect('otpAsk' in (await saveWith(rt, { ok: true }))).toBe(false); unmount(rt);
    const u0 = H.user; H.user = { name: 'adm', role: 'admin', settingsOwnerTier: false }; try { rt = await form(data()); await typeIn(rt, hostBox, '10.0.0.9'); expect(otpBox(rt)).toHaveLength(0); unmount(rt); } finally { H.user = u0; }
  });
  it('키볼트가 켜진 포탈 — 저장 본문에 계정 칸이 하나도 없고, 묶인 서버의 주소를 바꿔도 OTP 칸을 미리 열지 않는다(서버가 요구하면 연다)', async () => {
    const d = () => data({ keyvault: true, config: [{ ...bm, access: { source: 'own', split: true, who: 'monitor' } }] }); let rt = await form(d()); await typeIn(rt, (p) => p.value === 'bm-1', 'bm-2'); let b = await saveWith(rt, { ok: true }); expect(['username', 'password', 'keyRef', 'credRef', 'osAuth', 'passwordFor', 'auth', 'otp'].filter((k) => k in b)).toEqual([]); expect([b.id, b.name, b.host, b.port]).toEqual(['x', 'bm-2', '10.0.0.5', 22]); unmount(rt);
    rt = await form(d()); await typeIn(rt, hostBox, '10.0.0.9'); expect(otpBox(rt)).toHaveLength(0); await saveWith(rt, Object.assign(new Error('403'), { status: 403, body: { ok: false, needOtp: true, reason: '본인 OTP 가 필요합니다' } })); expect(otpBox(rt)).toHaveLength(1); await typeIn(rt, (p) => p.autoComplete === 'one-time-code', '123456'); b = await saveWith(rt, { ok: true }); expect([b.otp, 'credRef' in b]).toEqual(['123456', false]); unmount(rt);
  });
  it('저장 · 삭제가 말한다 — 지운 이 서버만의 비밀번호 · 그대로 둔 비밀번호(note) · 삭제 확인 창과 삭제 뒤', async () => {
    let rt = await form(data()); await typeIn(rt, hostBox, '10.0.0.9'); await saveWith(rt, { ok: true, droppedSecrets: ['split'] }); expect(textOf(rt.out)).toMatch(/주소 · 포트가 바뀌어 이 서버만의 비밀번호를 지웠습니다/); expect(buttons(rt, /^저장$/)).toHaveLength(1); unmount(rt);
    rt = await form(data()); await saveWith(rt, { ok: true, splitKept: true, note: '이 서버만의 비밀번호는 바꾸지 않았습니다' }); expect(buttons(rt, /^저장$/)).toHaveLength(0); expect(textOf(rt.out)).toMatch(/이 서버만의 비밀번호는 바꾸지 않았습니다/); unmount(rt);
    const asked = []; const c0 = globalThis.window.confirm; globalThis.window.confirm = (t) => { asked.push(t); return true; };
    try {
      H.api.delJson = async () => ({ ok: true, splitRemoved: true, note: '함께 지웠습니다' }); rt = await form(data()); await click(buttons(rt, /^삭제$/)[0]); expect(asked[0]).toMatch(/이 서버만의 비밀번호도 지워집니다/); expect(textOf(rt.out)).toMatch(/함께 지웠습니다/); unmount(rt);
      H.api.delJson = async () => ({ ok: true }); rt = await form(data({ config: [{ ...bm, split: undefined }] })); await click(buttons(rt, /^삭제$/)[0]); expect(asked[1]).not.toMatch(/비밀번호/); unmount(rt);
    } finally { globalThis.window.confirm = c0; }
  });
});

describe('서버 등록(CSV) · CSV 모달 — 이 서버만의 비밀번호', () => {
  const inner = async (name) => { const panel = await open(BmOnboardPanel, { vcenters: [] }); const el = all(panel, (e) => e.type?.name === name)[0]; expect(el, name).toBeTruthy(); const rt = await open(el.type, el.props); unmount(panel); return rt; };
  const row = (line, over = {}) => ({ line, name: `r${line}`, action: 'update', via: 'edge', agent: 'edge-a', warnings: [], changes: [], ...over }); const W = (code, text = code) => ({ code, text });
  it('따로 확인할 행은 행마다 체크해야 하고 확인한 행 번호만 보낸다 · OTP 는 실제로 적용할 행만 보고 묻는다 · 건너뛴 행을 말한다', async () => {
    const rows = [row(2, { needConfirm: true, warnings: [W('needs-owner'), W('os-split-edge', '이 서버는 이 서버만의 비밀번호로 접속합니다')] }), row(3, { needConfirm: true, warnings: [W('os-split-edge')] }), row(4)]; const sent = [];
    H.api.fetchJson = async () => ({ ok: true }); H.api.postJson = async (p, b) => { if (p.endsWith('/analyze')) return { ok: true, rows, summary: { new: 0, update: 3, reject: 0, total: 3, needOwner: 1 }, sig: 's1', resultCsv: '' }; sent.push(b); return { ok: true, applied: { os: 0, idrac: 0, edge: 2, removed: 1, tags: 0, blocked: 0, unconfirmed: 1 }, unconfirmedRows: [{ line: 3, name: 'r3', reason: 'x' }] }; };
    const rt = await inner('ImportSection'); all(rt, (e) => e.type === 'input' && e.props.type === 'file')[0].props.onChange({ target: { files: [{ name: 'o.csv', arrayBuffer: async () => new ArrayBuffer(4) }], value: '' } }); await flush();
    const ask = attr(rt, 'data-bmob-ask'); expect(textOf(ask[0])).toMatch(/따로 확인할 행 2개.*이 서버는 이 서버만의 비밀번호로 접속합니다.*2행 · r2 · edge-a 엣지로 옮깁니다/s); const boxes = () => [...walk(attr(rt, 'data-bmob-ask')[0])].filter((e) => e.type === 'input'); const otp = () => all(rt, (e) => e.type === 'input' && e.props.autoComplete === 'one-time-code');
    expect(boxes().map((b) => b.props.checked)).toEqual([false, false]); expect(otp()).toHaveLength(0); const apply = () => buttons(rt, /^적용$/)[0]; expect(apply().props.disabled).toBe(false);
    boxes()[0].props.onChange({ target: { checked: true } }); await flush(); expect(otp()).toHaveLength(1); expect(apply().props.disabled).toBe(true); otp()[0].props.onChange({ target: { value: '123456' } }); await flush();
    const asked = []; const c0 = globalThis.window.confirm; globalThis.window.confirm = (t) => { asked.push(t); return true; }; try { await click(apply()); } finally { globalThis.window.confirm = c0; }
    expect(asked[0]).toMatch(/따로 확인하지 않은 1 행은 건너뜁니다/); expect(sent[0]).toMatchObject({ sig: 's1', confirm: [2], otp: '123456' }); expect(textOf(rt.out)).toMatch(/확인하지 않아 건너뛴 행 1개\(3행 r3\)/); unmount(rt);
  });
  it('5C-8 — 일괄 변경으로 바꾼 서버를 공통 계정으로 다시 묶는 행도 같은 상자에서 확인한다: 까닭 · 하는 일을 사실대로 말하고, 확인하지 않으면 건너뛴 까닭을 말한다', async () => {
    const rows = [row(2, { via: 'central', agent: '', needConfirm: true, warnings: [W('needs-owner'), W('os-rotated-shared', '이 서버의 비밀번호는 비밀번호 일괄 변경으로 바꾼 값입니다')] }), row(3, { needConfirm: true, warnings: [W('os-split-edge', '이 서버는 이 서버만의 비밀번호로 접속합니다')] })]; const sent = [];
    H.api.fetchJson = async () => ({ ok: true }); H.api.postJson = async (p, b) => { if (p.endsWith('/analyze')) return { ok: true, rows, summary: { new: 0, update: 2, reject: 0, total: 2, needOwner: 1 }, sig: 's1', resultCsv: '' }; sent.push(b); return { ok: true, nothing: true, applied: { os: 0, idrac: 0, edge: 0, removed: 0, tags: 0, blocked: 0, unconfirmed: 2 }, unconfirmedRows: [{ line: 2, name: 'r2', reason: 'x', toShared: true }, { line: 3, name: 'r3', reason: 'y' }] }; };
    const rt = await inner('ImportSection'); all(rt, (e) => e.type === 'input' && e.props.type === 'file')[0].props.onChange({ target: { files: [{ name: 'o.csv', arrayBuffer: async () => new ArrayBuffer(4) }], value: '' } }); await flush();
    const ask = textOf(attr(rt, 'data-bmob-ask')[0]); expect(ask).toMatch(/따로 확인할 행 2개.*일괄 변경으로 바꾼 값입니다.*이 서버만의 비밀번호로 접속합니다.*2행 · r2 · 공통 계정의 비밀번호로 접속하게 바꿉니다.*3행 · r3 · edge-a 엣지로 옮깁니다/s); expect(ask).not.toMatch(/r2 · 엣지로|needs-owner/);
    const c0 = globalThis.window.confirm; globalThis.window.confirm = () => true; try { await click(buttons(rt, /^적용$/)[0]); } finally { globalThis.window.confirm = c0; }
    expect(sent[0].confirm).toBe(undefined); expect(textOf(rt.out)).toMatch(/건너뛴 행 2개\(2행 r2, 3행 r3\) — 이 서버만의 비밀번호로 접속하는 서버를 엣지로 옮기는 행이나 이 서버만의 비밀번호 대신 공통 계정의 비밀번호로 접속하게 바꾸는 행입니다/); unmount(rt);
  });
  it('6E-2 — 저장된 비밀번호를 지우는 행도 같은 상자에서 확인한다(중앙에 있는 행을 엣지로 옮긴다고 하지 않는다) · 적용한 뒤 지운 수를 말한다', async () => {
    const rows = [row(2, { via: 'central', agent: '', needConfirm: true, warnings: [W('os-cred-dropped', '접속처가 바뀌어 저장된 비밀번호를 지웁니다')] })]; const sent = [];
    H.api.fetchJson = async () => ({ ok: true }); H.api.postJson = async (p, b) => { if (p.endsWith('/analyze')) return { ok: true, rows, summary: { new: 0, update: 1, reject: 0, total: 1, needOwner: 0 }, sig: 's1', resultCsv: '' }; sent.push(b); return { ok: true, applied: { os: 1, idrac: 0, edge: 0, removed: 0, tags: 0, blocked: 0, osDropped: 1 } }; };
    const rt = await inner('ImportSection'); all(rt, (e) => e.type === 'input' && e.props.type === 'file')[0].props.onChange({ target: { files: [{ name: 'o.csv', arrayBuffer: async () => new ArrayBuffer(4) }], value: '' } }); await flush();
    const box = () => attr(rt, 'data-bmob-ask')[0]; expect(textOf(box())).toMatch(/따로 확인할 행 1개.*접속처가 바뀌어 저장된 비밀번호를 지웁니다.*2행 · r2 · 저장된 비밀번호를 지웁니다/s); expect(textOf(box())).not.toMatch(/엣지로/);
    [...walk(box())].filter((e) => e.type === 'input')[0].props.onChange({ target: { checked: true } }); await flush(); const c0 = globalThis.window.confirm; globalThis.window.confirm = () => true; try { await click(buttons(rt, /^적용$/)[0]); } finally { globalThis.window.confirm = c0; }
    expect(sent[0]).toMatchObject({ sig: 's1', confirm: [2] }); expect(textOf(rt.out)).toMatch(/적용했습니다 — OS 1 .* · 저장된 OS 비밀번호를 지움 1/); unmount(rt);
  });
  it('배포 목록에서 빼기 — 일괄 변경으로 비밀번호를 바꾼 기록이 있으면 말하고, 못 읽었으면 모른다고 말한다 · 뺀 답의 안내를 보인다', async () => {
    const r = (name, rotated) => ({ name, corp: 'c', osHost: '10.0.0.1', osCred: 'x', ...(rotated === undefined ? {} : { rotated }) }); H.api.fetchJson = async () => ({ ok: true, agents: [{ agent: 'e1', total: 4, rows: [r('a', true), r('b', null), r('c', false), r('d')] }] }); H.api.delJson = async () => ({ ok: true, rotated: true, note: '재검증을 먼저 하세요' });
    const rt = await inner('EdgeRowsSection'); const asked = []; const c0 = globalThis.window.confirm; globalThis.window.confirm = (t) => { asked.push(t); return true; }; try { for (let i = 0; i < 4; i += 1) await click(buttons(rt, /^빼기$/)[i]); } finally { globalThis.window.confirm = c0; }
    expect(asked[0]).toMatch(/바꾼 기록이 있습니다.*이 서버만의 비밀번호도 함께 지워집니다.*재검증/s); expect(asked[1]).toMatch(/원장을 읽지 못해.*모릅니다/s); for (const t of [asked[2], asked[3]]) expect(t).toBe(`e1 배포 목록에서 ${t === asked[2] ? 'c' : 'd'} 을 뺍니다 — 엣지가 다음 인출에서 자기가 만든 등록을 지웁니다.`); expect(textOf(rt.out)).toMatch(/재검증을 먼저 하세요/); unmount(rt);
  });
  it('CSV 가져오기 — 서버가 실은 안내(notes)를 미리보기와 결과에 보인다 · 없으면 없다', async () => {
    for (const notes of [['이 서버만의 비밀번호로 접속하는 서버 2대 — 서버 칸에만'], undefined]) {
      H.api.postJson = async (_p, b) => (b.dryRun ? { ok: true, total: 1, summary: { add: 0, overwrite: 0, error: 0 }, report: [], ...(notes ? { notes } : {}) } : { ok: true, total: 1, added: 0, overwritten: 1, ...(notes ? { notes } : {}) });
      const rt = await open(CsvImportModal, { title: 't', importPath: '/x', samplePath: '/s', columns: [], overwriteLabel: () => '' }); const shown = () => all(rt, (e) => e.type?.name === 'CsvNotes').map((e) => textOf(e.type(e.props))).join('|');
      all(rt, (e) => e.type === 'textarea')[0].props.onChange({ target: { value: 'host\nh1' } }); await flush(); await click(buttons(rt, /검증\(드라이런\)/)[0]); expect(shown()).toBe(notes ? notes[0] : ''); await click(buttons(rt, /가져오기 실행/)[0]); expect(shown()).toBe(notes ? notes[0] : ''); unmount(rt);
    }
  });

  it('CSV 가져오기 — 저장할 비밀번호가 있는데 본인 OTP 칸이 비었으면 실행 단추를 막고 까닭을 단다 · 코드가 필요 없는 계정(서버가 ownOtp: false)은 칸도 막음도 없다', async () => {
    for (const [check, blocked] of [[{ ownerOtpRows: { add: 1, overwrite: 0 } }, true], [{ ownerOtpRows: { add: 1, overwrite: 0 }, ownOtp: false }, false], [{}, false]]) {
      const posts = []; H.api.postJson = async (_p, b) => { posts.push(b); return b.dryRun ? { ok: true, total: 1, report: [], summary: { add: 1, overwrite: 0, error: 0 }, ...check } : { ok: true, total: 1, added: 1, overwritten: 0, skipped: [], failed: [] }; };
      const rt = await open(CsvImportModal, { title: 't', importPath: '/x', samplePath: '/s', columns: [], overwriteLabel: () => '' }); all(rt, (e) => e.type === 'textarea')[0].props.onChange({ target: { value: 'host\nh1' } }); await flush(); await click(buttons(rt, /검증\(드라이런\)/)[0]);
      const go = () => buttons(rt, /가져오기 실행/)[0]; const box = () => all(rt, (e) => e.type === 'input' && e.props.autoComplete === 'one-time-code'); expect(go().props.disabled).toBe(blocked); expect(box()).toHaveLength(blocked ? 1 : 0);
      if (blocked) { expect(go().props.title).toMatch(/본인 OTP/); box()[0].props.onChange({ target: { value: '  ' } }); await flush(); expect(go().props.disabled).toBe(true); box()[0].props.onChange({ target: { value: '123456' } }); await flush(); expect(go().props.disabled).toBe(false); }
      await click(go()); expect(posts.at(-1).otp).toBe(blocked ? '123456' : undefined); unmount(rt);
    }
  });
});

/* 한 서버에 계정 둘 — 전용 계정을 일부 기능에만 쓰면(서버 응답 `sharedSide`) 나머지 기능은 물려받은 계정으로 붙는다. 화면은 두 쪽을 따로 말한다. */
describe('서버 접속 — 전용 계정을 일부 기능에만 쓰는 서버', () => {
  const inh = (over = {}) => ({ source: 'corp', access: { source: 'corp' }, accountId: 'a1', accountName: '공용-모니터', loginName: 'monitor', keyMode: 'password', split: '', ...over });
  const two = (id, side = {}, over = {}) => srv(id, { accountId: '', accountName: '', loginName: 'cmd', username: 'cmd', access: { source: 'own' }, sharedSide: inh(side), ...over });
  it('서버 표 — 물려받은 쪽의 출처 · 계정 · 거부가 둘째 줄에 있고, 어느 쪽의 일인지 도움말이 먼저 말한다. 전용 계정만 있는 서버에는 둘째 줄이 없다', async () => {
    const rt = await open(HierTab, props(view([two('1', { refused: { at: 1 } }), srv('2'), two('3', { source: 'none', access: { source: 'none', code: 'no-account' }, accountId: '', accountName: '' })])));
    const part = attr(rt, 'data-sah-part'); expect(part.map((e) => e.props['data-sah-part'])).toEqual(['source', 'account', 'source']); expect(textOf(part[0])).toMatch(/^전용 계정을 쓰지 않는 기능법인/); expect(textOf(part[1])).toMatch(/^전용 계정을 쓰지 않는 기능공용-모니터monitor/);
    expect([...walk(part[1])].filter((e) => e.props?.['data-sah-refused'] !== undefined)).toHaveLength(1); expect([...walk(part[1])].find((e) => /물려받은 계정의 상태입니다 — 전용 계정을 쓰는 기능과는 상관없습니다/.test(e.props?.title || ''))).toBeTruthy(); expect(attr(rt, 'data-sah-refused')).toHaveLength(1);
    expect(textOf(part[2])).toBe('전용 계정을 쓰지 않는 기능물려받을 계정 없음'); unmount(rt);
  });
  it('물려받은 쪽이 이 서버만의 비밀번호를 쓰면 표지 · 설명 · 되돌리기가 있다', async () => {
    const rt = await open(HierTab, props(view([two('1', { split: 'own' })]))); expect(attr(rt, 'data-sah-split').map((e) => e.props['data-sah-split'])).toEqual(['own']); expect(attr(rt, 'data-sah-split-note')).toHaveLength(1); await typeOtp(rt); await click(buttons(rt, /^공통 비밀번호로 되돌리기$/)[0]); expect(sent[0][0]).toBe('/settings/ssh-access/servers/1/shared-password'); unmount(rt);
  });
  it('공통 계정 탭 — 물려받은 쪽으로 이 계정을 쓰는 서버도 센다. 그 서버로 다시 확인할 수 있다', async () => {
    const rt = await open(AccountsTab, props(view([two('1'), two('2', { refused: { at: 1 } }), srv('3', { accountId: 'zz' })]))); await click(buttons(rt, /^한 대로 다시 확인$/)[0]); const sel = all(rt, (e) => e.props?.value === '1' && e.type !== 'option' && e.props.onChange)[0]; expect(sel).toBeTruthy();
    expect([...walk(sel)].filter((e) => e.type === 'option').map((e) => [e.props.value, textOf(e)])).toEqual([['1', 's-1 (전용 계정을 쓰지 않는 기능만)'], ['2', 's-2 (이 계정을 거부함)']]); unmount(rt);
  });
  it('서버 탭 — 상태 칸의 둘째 줄이 물려받은 쪽의 상태를 말한다', async () => {
    const rt = await open(ServersTab, props(view([two('1', { refused: { at: 1 } }, { hasPassword: true }), srv('2')], { accounts: [acc()] }))); const part = attr(rt, 'data-ssa-part'); expect(part).toHaveLength(1); expect(textOf(part[0])).toMatch(/^전용 계정을 쓰지 않는 기능 — 공용-모니터/); expect(textOf(part[0])).toMatch(/거부/); unmount(rt);
  });
  it('머리 숫자 — 물려받은 쪽만 붙지 못하는 서버와 물려받은 쪽의 거부를 센다. 그런 서버가 없으면 말하지 않는다', async () => {
    const head = async (servers) => { H.api.fetchJson = async () => ({ ok: true, ...view(servers), check: { summary: {}, items: [] } }); const rt = await open(SshAccessSettings, {}); const r = [attr(rt, 'data-ssa-stuck-part'), attr(rt, 'data-ssa-refused')].map((x) => x.map(textOf)); unmount(rt); return r; };
    expect(await head([two('1', { refused: { at: 1 }, access: { source: 'corp', code: 'account-refused-here' } }), two('2')])).toEqual([[expect.stringMatching(/^일부 기능이 붙지 못함 1대$/)], [expect.stringMatching(/1대/)]]); expect(await head([two('2'), srv('3')])).toEqual([[], []]);
  });
  it('‘쓰는 서버’ 칸 — 응답의 servers(직접 고른 것만 센 수)가 아니라 두 쪽으로 센 수다 · 읽지 못한 서버가 있으면 전부라고 하지 않는다', async () => {
    const lost = srv('9', { source: 'none', accountId: '', keyMode: 'none', inheritApproved: true, access: { source: 'none', code: 'kv-unreadable' } }); const k = { id: 'k1', name: 'key-1', status: 'active', algo: 'ed25519', folderCorp: 'vcA', features: ['bm-usage'], servers: 0 };
    const cells = async (list, over = {}) => { const v = view(list, { accounts: [acc({ servers: 0 })], keys: [k], ...over }); const out = []; for (const T of [AccountsTab, ServersTab, FoldersTab]) { const rt = await open(T, props(v)); out.push(attr(rt, 'data-ssa-users').map((e) => /^(?:서버 )?(\d+대(?: 이상)?|모름|—)/.exec(textOf(e))?.[1]).join()); unmount(rt); } return out; };
    const list = [two('1', { keyId: 'k1' }), srv('2', { keyId: 'k1' }), srv('3', { accountId: 'zz' }), srv('4', { agent: 'e', keyId: 'k1' })]; expect(await cells(list)).toEqual(['2대', '2대', '2대']); expect(await cells([...list, lost])).toEqual(['2대 이상', '2대 이상', '2대 이상']); expect(await cells([lost])).toEqual(['모름', '모름', '모름']);
    expect(await cells([srv('3', { accountId: 'zz' }), { ...lost, inheritApproved: false }])).toEqual(['0대', '0대', '0대']); expect(await cells([], { registryUnreadable: true })).toEqual(['—', '—', '—']);
    expect(await cells([{ ...lost, access: { source: 'none', code: 'account-state-unreadable' } }])).toEqual(['모름', '모름', '모름']);
    const rt = await open(FoldersTab, props(view(list, { keys: [{ ...k, features: [] }] }))); await click(buttons(rt, /^폴더 · 기능/)[0]); expect(all(rt, (e) => e.type === 'p' && /어느 기능도 접속하지 않습니다/.test(textOf(e))).map(textOf)).toEqual([expect.stringMatching(/쓰는 서버 2대의 수집이 멈춥니다/)]); unmount(rt);
  });
  it('사용 기록 — 앞 판이 적은 ‘보내지 않은 확인’ 은 로그인 실패(붉은색)로 칠하지 않고, 영문 코드를 그대로 보이지 않는다', async () => {
    const recent = ['ok', 'account-stopped', 'auth-rejected', 'timeout'].map((code, i) => ({ at: i + 1, server: `s-${i}`, keyName: 'k', feature: 'conn-test', trigger: 'manual', ok: code === 'ok', code }));
    H.api.fetchJson = async (p) => (/usage/.test(p) ? { ok: true, recent, retainDays: 90 } : { ok: true, items: [] }); const rt = await open(SecurityTab, props(view([])));
    const chips = all(rt, (e) => typeof e.type === 'function' && e.props.tone && /^(성공|보내지|로그인 실패|시한)/.test(textOf(e))); expect(chips.map((e) => [e.props.tone, textOf(e)])).toEqual([['ok', '성공'], ['warn', '보내지 않음(계정 정지)'], ['bad', '로그인 실패'], ['bad', '시한 넘음']]); unmount(rt);
  });
  it('쓰는 서버 · 머리 숫자 · 트리 잎 — 한 서버를 두 번 세지 않는다. 엣지 서버 · 이 계정을 쓰지 않는 서버는 빼고, 계정이 없으면 0대다', () => {
    const bad = { source: 'corp', code: 'account-refused-here' }; const list = [two('1', { access: bad }), two('2'), srv('3', { access: { source: 'own' } }), srv('4', { agent: 'e', accountId: 'a1' }), srv('5', { source: 'corp', access: bad })];
    expect(accountUsers(list, 'a1').map((s) => [s.id, !!s.partly])).toEqual([['1', true], ['2', true], ['3', false], ['5', false]]); expect(accountUsers(list, '')).toEqual([]); expect(sourceCounts(list)).toMatchObject({ own: 3, inherit: 1, edge: 1, stuck: { own: 0, inherit: 1, part: 1 } });
    expect(leafText(list[0])).toMatch(/ · 일부 /); expect(leafText(list[1])).not.toMatch(/일부/); expect(serverSides(list[0])[1]).toMatchObject({ partly: true, vaultIssue: '', passwordPinned: false, sharedSide: null }); expect(serverSides(null)).toEqual([]);
  });
});

describe('자격증명 저장 방식 — 평문으로 바꾸기 전에', () => {
  const P = { policy: { mode: 'encrypted', level: 2, algorithm: '' }, files: [], keySource: 'file' }; const saveBtn = (rt) => all(rt, (e) => e.type === 'button' && e.props.onClick && /login-btn/.test(e.props.className || '')).at(-1);
  const pickPlain = async (rt) => { const r = all(rt, (e) => e.props?.onChange && (e.props.value === 'plain' || (e.type === 'input' && e.props.type === 'radio')))[0]; (r.props.onChange)({ target: { value: 'plain' } }); await flush(); };
  it('멈출 서버 수를 말한다 · 세는 동안에는 저장이 잠긴다 · 못 읽으면 모른다고 한다 · 없으면 말하지 않는다', async () => {
    for (const [status, want] of [[{ bm: { kvUsers: 3 } }, /서버 \*\*3대의 접속이 멈춥니다/], [{ bm: { kvUsers: null } }, /몇 대인지는 읽지 못했습니다/], ['err', /몇 대인지는 읽지 못했습니다/], [{ bm: { kvUsers: 0 } }, null]]) {
      let go; const asked = []; H.api.fetchJson = async (p) => { asked.push(p); if (p === '/admin/secrets/policy') return P; await new Promise((ok) => { go = ok; }); if (status === 'err') throw new Error('403'); return { status }; };
      const rt = await open(SecretsSettings, {}); expect(attr(rt, 'data-sec-plain')).toHaveLength(0); expect(asked).toEqual(['/admin/secrets/policy']); await pickPlain(rt); const otp = all(rt, (e) => e.type === 'input' && e.props.onChange && 'maxLength' in e.props)[0]; otp.props.onChange({ target: { value: '123456' } }); await flush();
      expect(textOf(attr(rt, 'data-sec-plain')[0])).toMatch(/세는 중/); expect(saveBtn(rt).props.disabled).toBe(true); go(); await flush(); expect(saveBtn(rt).props.disabled).toBe(false);
      const box = attr(rt, 'data-sec-plain'); if (!want) expect(box).toHaveLength(0); else expect([...walk(box[0])].map((e) => e.props.text || '').join('')).toMatch(want); expect(asked).toEqual(['/admin/secrets/policy', '/settings/key-vault']); unmount(rt);
    }
  });
});

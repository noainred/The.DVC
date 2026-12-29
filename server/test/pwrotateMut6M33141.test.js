import './_isolateConfig.js';
/**
 * pwrotateMut6M33141.test.js — v3.141(6차 변이 검증): 5차 뒤에 고친 자리 가운데, 되돌려도 그때까지의 시험이 모두 지나가던 것을 고정한다.
 *   ① 같은 서버의 두 통로를 함께 돌리지 않는 잠금 — 두 이름 · 갈린 기록 번호 · 여럿이 함께 잡은 열쇠 · 기다리는 법 · 법인의 다른 이름  ② 짝 찾기의 둘째 바퀴와 ‘확실하지 않은’ 같은 vCenter  ③ VM 의 지금 주소 — 겹침과 ‘아직 모름’
 *   ④ 옮긴 VM 의 둘째 주소에 남은 옛 비밀번호  ⑤ 같은 사설 주소를 쓰는 다른 법인의 서버인지 묻는 값
 * 등록부 · 대상 목록 · 회차는 실제 코드이고 서버만 가짜다. 절대 시간 단언 없음(기다림은 횟수의 비율로 본다).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pwBox } from './_pwBox.js';

const B = await pwBox('pwmut6m3', { source: 'live' }); const { L, O, R, X, db, C, reset, st, val, precheck, plan, wave } = B;
const T = await import('../src/pwrotate/targets.js'); const U = await import('../src/pwrotate/unsaved.js'); const SS = await import('../src/pwrotate/splitShared.js'); const Reg = await import('../src/bmstor/registry.js');
const KS = await import('../src/bmusage/onboard/keyStore.js'); const DC = await import('../src/datacenter/store.js'); const STATE = await import('../src/sshaccess/state.js'); const { store } = await import('../src/store.js'); const boot = store.snapshot;   // 포탈이 막 켜졌을 때의 스냅샷 그 객체
after(() => { X._setChannelsForTest(null); store.snapshot = boot; try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });

/* ── 준비 ─────────────────────────────────────────────────────────────── */

const TABLES = db.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != 'meta'").map((r) => r.name); const OLD = C[0]; const BRIDGE = '172.17.0.1'; const LINUX = 'Rocky Linux 9 (64-bit)'; const me = 'vm:vc1:vm-1'; const VCS = path.join(B.tmp, 'vcenters.json');
const pause = (ms = 5) => new Promise((r) => { setTimeout(r, ms); });
/** 그 일이 일어날 때까지 — 일어났으면 true(끝까지 안 일어나면 false). */
const until = async (f, tries = 2000) => { for (let i = 0; i < tries; i += 1) { if (await f()) return true; await pause(); } return !!await f(); };
/** 법인 { 번호: 담당 엣지('' = 중앙이 직접) } · hosts = 그 vCenter 의 주소(주지 않으면 저마다 다르다). */
const vcs = (map, hosts = {}) => fs.writeFileSync(VCS, JSON.stringify({ vcenters: Object.entries(map).map(([id, agent], i) => ({ id, name: id, host: hosts[id] || `https://10.1.0.${i + 1}`, ...(agent ? { collectMode: 'site', managedBy: 'corp', remoteAgent: agent, corpAgent: agent } : { collectMode: 'direct' }) })) }));
/** 수집 목록 — VM [vCenter, 번호, 이름, 주소들(대표가 앞), 고유 번호, 게스트가 답한 이름] · uuids = vCenter 의 고유 번호('' = 모른다 · 주지 않으면 저마다 다르다). */
const snap = (vms, uuids = {}) => { store.snapshot = { ...boot, source: 'live', initial: false, generatedAt: new Date().toISOString(), hosts: [], vcenters: [...new Set(vms.map((v) => v[0]))].map((id) => ({ id, status: 'connected', instanceUuid: uuids[id] ?? `U-${id}` })), vms: vms.map(([vc, moref, name, ips, iu = `I-${moref}`, answered = '']) => ({ powerState: 'POWERED_ON', toolsStatus: 'RUNNING', template: false, guestOS: LINUX, id: `${vc}:${moref}`, vcenterId: vc, name, ipAddress: ips[0] || '', ...(ips.length ? { ipAddresses: ips } : {}), instanceUuid: iu, ...(answered ? { guestHostName: answered } : {}) })) }; };
async function fresh(map = { vc1: '' }, settings = {}, hosts = {}) { for (const t of TABLES) db.run(`DELETE FROM ${t}`); for (const b of Reg.listBmServers()) Reg.removeBmServer(b.id); await reset({ credSync: true, ...settings }); R._setExecNowForTest(); vcs(map, hosts); snap([]); }
const bm = (name, host, o = {}) => { const r = Reg.saveBmServer({ name, host, os: 'linux', port: 22, username: 'root', password: OLD, mounts: ['/'], vcenterId: 'vc1', enabled: true, ...o }); assert.ok(r.ok, r.reason); return `bm:${r.server.id}`; };
const raw = (key) => Reg.listBmServersRaw().find((s) => `bm:${s.id}` === key); const edit = (key, o) => { const r = Reg.saveBmServer({ ...raw(key), ...o }); assert.ok(r.ok, r.reason); };
const ROOT = { root: true, linuxLogin: ['root'], loginSelf: true, extra: [] }; let round = 0; const open = async (keys, o = {}) => (await O.createOp({ campaign: `분기 ${round += 1}`, kind: 'os', method: 'random', candidates: C, pilotCount: 50, accounts: ROOT, scope: { keys }, ...o }, { by: 'alice' })).id;
const listed = async () => (await T.loadTargets('os')).rows; const twinOf = (rows, key) => rows.find((r) => r.key === key)?.twin?.key || ''; const notes = async (id, key) => (await U.unsavedOf(await O.opRow(id))).get(key)?.notes || [];

/** 한 서버(sv)로 가는 두 통로 — 어느 주소로 오든 그 서버다. `hold` 뒤에는 SSH 가 접속을 연 채로 머문다: `held` 가 그 접속이 열린 순간을, `go` 가 놓아주는 자리를 준다. seen = 변경 명령을 보낸 통로들. */
function twoPaths(sv) {
  const seen = []; let opened; let free; const held = new Promise((r) => { opened = r; }); const gate = new Promise((r) => { free = r; }); B.servers.set('box!1', sv); let slow = false; let guests = 0;
  const wrap = (kind) => { const base = B.chan(kind); const at = (t) => ({ ...t, host: 'box!1' });
    return { ...base, async open(t, a, pw) { const r = await base.open(at(t), a, pw); if (kind === 'guest') guests += 1; if (!r.session) return r; const { change } = r.session; r.session.change = async (p) => { seen.push(kind); return change(p); }; if (kind === 'ssh' && slow) { opened(); await gate; } return r; }, validate: (t, a, pw) => base.validate(at(t), a, pw) }; };
  X._setChannelsForTest(() => ({ ssh: wrap('ssh'), guest: wrap('guest'), winrm: wrap('winrm'), idrac: wrap('idrac') }));
  return { seen, held, guests: () => guests, go: () => free(), hold: () => { slow = true; } };
}
/** 회차를 바꾸는 동안 SSH 를 붙잡아 두고, 그 사이 게스트가 끼어들 틈을 준 뒤 놓는다. edge = VM 을 맡은 법인 엣지(가짜 엣지가 그 묶음을 돈다). */
async function race(id, two, edge = '') {
  two.hold(); let done = false; const r = await R.startWave(id, { by: 'alice', ackAttention: true }); const run = r.done.finally(() => { done = true; }); const turn = edge ? B.edgeTurn(edge, null, { tries: 4000 }) : null;
  await Promise.race([two.held, run]); await until(() => done || two.seen.length > 0, 60); two.go(); await run; await turn;
}

/* ═══ ① 잠금 ═══ */

test('① VM 의 주소를 모를 때는 표시 이름과 게스트가 답한 이름을 **둘 다** 등록 줄의 이름과 견준다 — 어느 쪽 하나만 같아도 두 통로가 함께 바꾸지 않는다', async () => {
  for (const [what, name, answered] of [['게스트가 답한 이름만 같다', '결제 서버(운영)', 'srv1'], ['표시 이름만 같다', 'srv1', 'localhost']]) {
    await fresh(); snap([['vc1', 'vm-1', name, [], 'I-1', answered]]); const k = bm('srv1', '10.9.2.1'); const sv = { acc: { root: OLD }, log: [] }; const two = twoPaths(sv); const id = await open([me, k]); await precheck(id); await plan(id); await race(id, two);
    assert.equal(two.seen.length, 1, `${what}: 변경 명령 ${two.seen.join(' ')}`); const [done] = [me, k].filter((x) => st(id, x)[0] === 'changed'); assert.equal(await val(done, 'root'), sv.acc.root, `${what}: 원장의 값`);
  }
});

test('① 번호를 이어받은 VM(기록 번호가 갈린 줄)도 지금 주소는 **등록 번호**로 찾는다 — 회차 뒤에 등록 줄의 주소로 옮겨도 두 통로가 함께 바꾸지 않고, 대표가 컨테이너 다리여도 등록 줄과 짝이다', async () => {
  const A = '10.9.2.1'; await fresh(); snap([['vc1', 'vm-1', 'old-vm', ['10.9.2.70'], 'I-OLD']]); await R.closeOp(await open([me]), { cancel: true });
  const later = (ips) => snap([['vc1', 'vm-1', 'app-7', ips, 'I-NEW']]); later([BRIDGE, A]); const k = bm('phys-1', A); const key = `${me}~2`; const rows = await listed(); assert.deepEqual([rows.find((r) => r.key === key)?.reg, twinOf(rows, key), twinOf(rows, k)], [me, k, key], '대상 목록의 짝');
  later(['10.9.2.77']); const sv = { acc: { root: OLD }, log: [] }; const two = twoPaths(sv); const id = await open([key, k]); await precheck(id); await plan(id); later([A]); await race(id, two);
  assert.equal(two.seen.length, 1, `변경 명령 ${two.seen.join(' ')}`); const [done] = [key, k].filter((x) => st(id, x)[0] === 'changed'); assert.equal(await val(done, 'root'), sv.acc.root);
});

test('① 같은 열쇠를 VM 둘이 함께 잡고 있으면 **하나가 끝나도** 남은 VM 이 끝날 때까지 그 주소의 등록 줄은 기다린다 — 컨테이너 다리 주소로 등록된 줄은 어느 VM 의 것인지 모른다', async () => {
  await fresh(); const at = (i) => `10.9.3.${i}`; snap([1, 2].map((i) => ['vc1', `vm-${i}`, `node${i}`, [at(i), BRIDGE]])); const odd = bm('bridge', BRIDGE); for (const h of [at(1), at(2), BRIDGE]) B.servers.set(h, { acc: { root: OLD }, log: [] });
  let free; const gate = new Promise((r) => { free = r; }); let first = false; let ssh = 0; const wrap = (kind) => { const base = B.chan(kind); return { ...base, async open(t, ...a) { if (kind === 'ssh') ssh += 1; if (t.host === at(1)) { first = true; await gate; } return base.open(t, ...a); } }; };
  X._setChannelsForTest(() => ({ ssh: wrap('ssh'), guest: wrap('guest'), winrm: wrap('winrm'), idrac: wrap('idrac') }));
  const one = await open([me]); const two = await open(['vm:vc1:vm-2', odd]); const a = await R.startPrecheck(one); assert.equal(await until(() => first), true, '첫 VM 이 접속했다'); const b = await R.startPrecheck(two);
  assert.equal(await until(() => B.pre(two, 'vm:vc1:vm-2')[0]), true, '둘째 VM 의 점검이 끝났다'); await until(() => ssh > 0, 60); const early = ssh; free(); await a.done; await b.done;
  assert.equal(early, 0, '첫 VM 이 도는 동안 그 줄로 접속하지 않는다'); assert.ok(ssh > 0, '그 뒤에 접속했다'); assert.deepEqual([B.pre(one, me)[0], B.pre(two, odd)[0], R._serverBusyForTest()], ['pending', 'pending', 0]);
});

test('① 기다리는 회차는 헛돌지 않고(눈금마다 한 번만 다시 본다), 앞 통로가 놓는 즉시 이어진다 — 눈금을 기다리지 않는다', async () => {
  await fresh(); snap([['vc1', 'vm-1', 'srv1', []]]); const k = bm('srv1', '10.9.2.1'); const two = twoPaths({ acc: { root: OLD }, log: [] }); two.hold(); const [front, back] = [await open([k]), await open([me])];
  const real = globalThis.setTimeout; const late = []; const get = store.get; let looks = 0;
  try {
    const a = await R.startPrecheck(front); await two.held; const was = two.guests(); store.get = function (...x) { looks += 1; return get.apply(this, x); };
    globalThis.setTimeout = (cb, ms, ...x) => { if (ms !== R.SERVER_WAIT_POLL_MS) return real(cb, ms, ...x); late.push(cb); return real(() => {}, 0); };   // 눈금이 오지 않는다 — 깨우는 것은 앞 통로가 놓는 것뿐이다
    let done = false; const b = await R.startPrecheck(back); const end = b.done.finally(() => { done = true; }); await until(() => late.length > 0); const from = looks; let ticks = 0; for (; ticks < 60; ticks += 1) await new Promise((r) => { real(r, 5); });
    assert.deepEqual([two.guests() - was, done], [0, false], '앞 통로가 도는 동안 접속하지 않는다'); assert.ok(looks - from < ticks / 4, `기다리는 동안 목록을 ${looks - from}번 다시 봤다`);
    two.go(); await a.done; const woke = await until(() => done, 1500); if (!woke) for (const f of late) f(); await end; assert.equal(woke, true, '놓는 즉시 이어진다');
  } finally { globalThis.setTimeout = real; store.get = get; two.go(); }
});

test('① 잠금은 묶음마다 **그때의** 주소로 잡는다 — 실행이 도는 사이 등록 줄의 주소로 옮긴 VM 은 그 줄이 끝날 때까지 기다린다', async () => {
  const at = (i) => `10.9.7.${i}`; const Z = at(9); const vms = (ips) => snap([1, 2].map((i) => ['vc1', `vm-${i}`, `node${i}`, [ips[i - 1]]])); await fresh({ vc1: '' }, { batchSize: 1 }); vms([at(1), at(2)]); const k = bm('phys-1', Z); for (const h of [at(1), at(2), Z]) B.servers.set(h, { acc: { root: OLD }, log: [] });
  const gate = {}; const wait = {}; for (const kind of ['guest', 'ssh']) wait[kind] = new Promise((r) => { gate[kind] = r; }); let head = ''; let line = false; let guests = 0;   // 첫 VM 과 등록 줄은 접속한 채로 머문다
  const wrap = (kind) => { const base = B.chan(kind); return { ...base, async open(t, ...a) { if (kind === 'guest' && !head) { head = t.host; await wait.guest; } else if (kind === 'guest') guests += 1; else { line = true; await wait.ssh; } return base.open(t, ...a); } }; };
  X._setChannelsForTest(() => ({ ssh: wrap('ssh'), guest: wrap('guest'), winrm: wrap('winrm'), idrac: wrap('idrac') })); const [one, two] = [await open([me, 'vm:vc1:vm-2']), await open([k])]; const a = await R.startPrecheck(one); assert.equal(await until(() => head), true, '첫 VM 이 접속했다');
  const next = head === at(1) ? 2 : 1; vms(next === 2 ? [at(1), Z] : [Z, at(2)]); const b = await R.startPrecheck(two); assert.equal(await until(() => line), true, '등록 줄이 접속했다');   // 첫 묶음이 도는 사이 다음 VM 이 그 주소로 옮겼다
  gate.guest(); assert.equal(await until(() => B.pre(one, `vm:vc1:vm-${3 - next}`)[0]), true, '첫 묶음이 끝났다'); await until(() => guests > 0, 60); const early = guests; gate.ssh(); await a.done; await b.done;
  assert.equal(early, 0, '등록 줄이 도는 동안 같은 주소의 VM 에 접속하지 않는다'); assert.ok(guests > 0, '그 뒤에 접속했다'); assert.deepEqual([me, 'vm:vc1:vm-2'].map((x) => B.pre(one, x)[0]), ['pending', 'pending']);
});

const FAR = Array.from({ length: 40 }, (_, i) => `far-${i}`).find((corp) => !T.serverLockKeys({ channel: 'ssh', ip: '10.9.0.1', corp }).some((k) => T.serverLockKeys({ channel: 'ssh', ip: '10.9.0.1', corp: 'vc1' }).includes(k)));   // vc1 과 다른 칸에 드는 법인(법인은 몇 칸으로 나눠 잠근다)
/** 법인 묶음 하나에 넣는다. */
const group = (id, ...vcIds) => { assert.ok(DC.ensureDatacenter({ id, name: id }).ok !== false); for (const v of vcIds) DC.setVcenterDatacenter(v, id); };

test('① 법인 엣지가 도는 VM 과 중앙이 도는 등록 줄 — 법인 글자가 달라도 같은 vCenter 의 다른 번호이거나 한 법인 묶음의 다른 vCenter 이면 함께 바꾸지 않는다', async () => {
  const A = '10.9.2.1';
  for (const [what, order, uuids, prep] of [
    ['같은 vCenter 의 다른 번호(엣지 쪽이 먼저 등록됐다)', { vc1: 'edge-1', [FAR]: '' }, { vc1: 'U-1', [FAR]: 'U-1' }], ['같은 vCenter 의 다른 번호(중앙 쪽이 먼저 등록됐다)', { [FAR]: '', vc1: 'edge-1' }, { vc1: 'U-1', [FAR]: 'U-1' }],
    ['한 법인 묶음의 다른 vCenter', { vc1: 'edge-1', [FAR]: '' }, {}, () => group('dcg', 'vc1', FAR)],
  ]) {
    await fresh(order); try {
      prep?.(); snap([['vc1', 'vm-1', 'app-1', [A], 'I-1'], [FAR, 'vm-8', 'etc', ['10.9.2.8']]], uuids); const near = await T.nearFinder(); const vm = { channel: 'guest', exec: 'edge:edge-1', ip: A, corp: 'vc1' }; const line = { channel: 'ssh', exec: 'local', ip: A, corp: FAR };
      const waits = (x, y) => { const [p, q] = [T.pathLockKeys(x), T.pathLockKeys(y)]; return p.theirs.some((k) => q.mine.includes(k)); }; assert.equal(waits(vm, line), false, '전제 — 적힌 글자만으로는 모른다'); const [a, b] = [{ ...vm, ...near(me, 'vc1') }, { ...line, ...near('bm:x', FAR) }]; assert.deepEqual([waits(a, b), waits(b, a)], [true, true], what);
      const k = bm('phys-1', A, { vcenterId: FAR }); const sv = { acc: { root: OLD }, log: [] }; const two = twoPaths(sv); const id = await open([me, k]); assert.deepEqual([me, k].map((x) => B.row(id, x).exec), ['edge:edge-1', 'local'], what);
      const p = await R.startPrecheck(id); await Promise.all([p.done, B.edgeTurn('edge-1', null, { tries: 4000 })]); await plan(id); await race(id, two, 'edge-1');
      assert.equal(two.seen.length, 1, `${what}: 변경 명령 ${two.seen.join(' ')}`); const [done] = [me, k].filter((x) => st(id, x)[0] === 'changed'); assert.equal(await val(done, 'root'), sv.acc.root, what);
    } finally { if (prep) for (const v of ['vc1', FAR]) DC.setVcenterDatacenter(v, ''); }
  }
});

/* ═══ ② 짝 ═══ */

const g = (key, ip, o = {}) => ({ key, channel: 'guest', family: 'linux', exec: 'local', corp: 'vc1', ip, name: key, hostName: '', ...o }); const s = (key, ip, o = {}) => ({ ...g(key, ip), channel: 'ssh', ...o });
const pairs = (rows, ips = {}) => Object.fromEntries([...T.twinIndex(rows, { ipsOf: (k) => ips[k] })].map(([k, t]) => [k, t.key]));

test('② 나머지 주소로 찾는 둘째 바퀴 — 이미 짝이 있는 VM 에 다른 줄을 붙이지 않고, 대표 주소만 아는 VM 도 그 주소의 상대로 세고, 등록 줄이 없는 주소가 겹치는 것(컨테이너 다리)은 흐리지 않는다', () => {
  const [X1, X2, X3] = ['10.9.0.1', '10.9.0.2', '10.9.0.3']; const both = { v: 'b', b: 'v' };
  for (const [what, rows, ips, want] of [
    ['둘째 주소의 다른 등록 줄은 짝이 아니다', [g('v', X1), s('b', X1), s('c', X2)], { v: [X1, X2] }, both],
    ['그 주소를 대표로 쓰는 VM 이 둘 더 있다(나머지 주소는 모른다)', [g('w', X1), g('u', X1), g('v', BRIDGE), s('b', X1)], { v: [BRIDGE, X1] }, {}],
    ['컨테이너를 돌리는 VM 이 셋', [g('v', BRIDGE), g('w', BRIDGE), g('u', BRIDGE), s('b', X1)], { v: [BRIDGE, X1], w: [BRIDGE, X2], u: [BRIDGE, X3] }, both],
  ]) { assert.deepEqual(pairs(rows, ips), want, what); assert.deepEqual(pairs([...rows].reverse(), ips), want, `${what}(차례를 뒤집어도)`); }
});

const LOOSE = [{ vc1: '', vcE: 'edge-1' }, {}, { vc1: 'https://10.1.0.10', vcE: 'https://10.1.0.10' }];   // 중앙과 엣지가 저마다 10.1.0.10 이라고 부르는 vCenter — 고유 번호를 모르면 같은 것인지 알 수 없다(사설 대역이 겹친다)
test('② 고유 번호를 모르고 주소 글자만 같은 두 vCenter 는 같은 법인이라고 하지 않는다 — 그 번호를 법인으로 적은 등록 줄은 짝이 아니다 · 옮긴 VM 과 저쪽의 VM 이 같은 주소를 써도 다른 곳에서 도는 vCenter 면 겹친 것이 아니다(회차를 만들 때와 같은 규칙)', async () => {
  const X1 = '10.9.1.5'; const Z = '10.9.1.6'; const no = { vc1: '', vcE: '' }; await fresh(...LOOSE); snap([['vc1', 'vm-1', 'srv1', [X1], 'I-1'], ['vcE', 'vm-9', 'etc', ['10.9.1.9']]], no); const k = bm('srv1', X1, { vcenterId: 'vcE', agent: 'edge-1' }); const rows = await listed(); assert.deepEqual([twinOf(rows, me), twinOf(rows, k)], ['', '']);
  const two = (uuids) => { snap([['vc1', 'vm-1', 'srv1', [Z], 'I-1'], ['vcE', 'vm-1', 'srv1', [Z], 'I-1']], uuids); }; for (const u of [no, { vc1: 'U-1', vcE: 'U-1' }]) { two(u); assert.deepEqual((await T.movedVms())(me, X1), { host: Z, ips: [Z], sameIp: '' }); }
  // 한 곳에서 도는 두 vCenter — 한 VM 의 두 줄인지는 **대상 목록과 같은 판정**이다(moref · 이름 · VM 의 고유 번호가 같고 두 vCenter 가 다르다는 증거가 없다). 그 밖에는 저쪽의 VM 이 이 주소를 쓰는 것이다
  await fresh({ vc1: '', vcE: '' }, {}, { vc1: 'https://10.1.0.10', vcE: 'https://10.1.0.11' }); const far = (o, uuids) => { const [moref, name, iu] = o; snap([['vc1', 'vm-1', 'srv1', [Z], 'I-1'], ['vcE', moref, name, [Z], iu]], uuids); };
  for (const [what, o, uuids, want] of [['한 VM 의 두 줄', ['vm-1', 'srv1', 'I-1'], no, ''], ['두 vCenter 의 고유 번호가 다르다(베낀 VM)', ['vm-1', 'srv1', 'I-1'], { vc1: 'U-1', vcE: 'U-2' }, 'any'], ['VM 의 고유 번호가 다르다', ['vm-1', 'srv1', 'I-2'], no, 'any'], ['VM 의 고유 번호를 모른다', ['vm-1', 'srv1', ''], no, 'any'], ['다른 VM', ['vm-9', 'srv9', 'I-9'], no, 'any']]) {
    far(o, uuids); assert.equal((await T.movedVms())(me, X1).sameIp, want, what); const rows = (await listed()).filter((r) => r.key.startsWith('vm:') && r.channel === 'guest'); assert.equal(rows.length, want ? 2 : 1, `${what} — 대상 목록도 같은 답이다`);
  }
});

/* ═══ ③ VM 의 지금 주소 ═══ */

test('③ 고유 번호를 모르는 두 VM 이 한 vCenter 에서 같은 주소를 쓰면 겹친 것이다 — 번호가 둘 다 빈 것도, 둘 다 같은 것(vCenter 가 겹치지 않게 관리하므로 잘못 읽은 것)도 같은 VM 이라는 뜻이 아니다', async () => {
  const Z = '10.9.4.2'; await fresh(); for (const iu of ['', 'I-SAME']) { snap([['vc1', 'vm-1', 'srv1', [Z], iu], ['vc1', 'vm-2', 'srv2', [Z], iu]]); assert.equal((await T.movedVms())(me, '10.9.4.1').sameIp, 'vc', iu || '빈칸'); }
});

test('③ 목록이 아직 없는 동안은 ‘겹치지 않는다’ 고도 ‘옮기지 않았다’ 고도 하지 않는다 — 막 켜진 포탈 · 데모에서 막 바꾼 포탈 · 법인 등록부를 못 읽는 동안. 엣지가 소식을 끊은 vCenter 는 기다리지 않는다', async () => {
  const [X1, Z] = ['10.9.4.1', '10.9.4.2']; const unknown = { host: X1, ips: [X1], sameIp: '?' }; const now = async () => (await T.movedVms())(me, X1); await fresh();
  store.snapshot = boot; assert.deepEqual(await now(), unknown, '막 켜진 포탈 — 스냅샷에는 아무 표지도 없다');
  snap([['vc1', 'vm-1', 'demo-1', [Z]]]); store.snapshot = { ...store.snapshot, source: 'mock' }; assert.deepEqual(await now(), unknown, '데모 목록의 같은 번호는 이 VM 이 아니다');
  snap([['vc1', 'vm-1', 'srv1', [Z]]]); assert.deepEqual(await now(), { host: Z, ips: [Z], sameIp: '' }, '목록이 있다'); const was = fs.readFileSync(VCS); const say = console.error; console.error = () => {};
  try { fs.writeFileSync(VCS, '{ 깨짐'); snap([['vc1', 'vm-1', 'srv1', [Z]]]); assert.deepEqual(await now(), { host: Z, ips: [Z], sameIp: '?' }, '법인 등록부를 못 읽는다'); } finally { fs.writeFileSync(VCS, was); console.error = say; }
  vcs({ vc1: '', vc2: '' }); for (const [stale, want] of [[false, '?'], [true, '']]) { snap([['vc1', 'vm-1', 'srv1', [Z]]]); store.snapshot.vcenters.push({ id: 'vc2', status: 'pending', stale }); assert.equal((await now()).sameIp, want, `첫 수집을 기다리는 vCenter(소식이 끊김 ${stale})`); }
});

/* ═══ ④ 옮긴 VM 의 둘째 주소 ═══ */

test('④ 주소를 옮긴 VM 의 대표가 컨테이너 다리여도, **지금 주소 가운데 하나에** 있는 같은 서버의 다른 줄(이 회차가 적지 않는 줄)에 옛 비밀번호가 남았으면 말한다', async () => {
  const [X1, Z] = ['10.9.5.1', '10.9.5.2']; await fresh({ vc1: '', vcE: 'edge-1' }); const at = (ips) => snap([['vc1', 'vm-1', 'srv1', ips]]); at([X1]); const sv = { acc: { root: OLD }, log: [] }; for (const h of [X1, Z, BRIDGE]) B.servers.set(h, sv);
  const line = bm('srv1', X1, { agent: 'edge-1' }); const id = await open([me]); await precheck(id); await plan(id); await wave(id, { ackAttention: true }); assert.deepEqual(st(id, me), ['changed', '']); assert.equal((await notes(id, me)).length, 1, '전제 — 이 회차가 적지 않는 짝의 줄'); await R.closeOp(id, {});
  at([BRIDGE, Z]); assert.deepEqual(await notes(id, me), [], '내준 주소의 줄은 이제 이 VM 에 닿지 않는다'); edit(line, { host: Z, password: OLD }); await R.closeOp(await open([me]), { cancel: true }); edit(line, { name: 'db-main', password: OLD });   // 줄도 함께 옮겼고 이름까지 고쳤다 — 기록 번호로 알아본다
  const told = await notes(id, me); assert.equal(told.length, 1, told.join()); assert.match(told[0], /같은 서버로 보이는 다른 등록에 저장된 비밀번호가 바꾼 값과 다름\(.*‘db-main’/);
});

/* ═══ ⑤ 다른 서버인지 묻는 값 ═══ */

const A5 = '10.9.6.1'; let nth = 0;
/** 공통 계정(username · pw)으로 붙는 등록 줄 — 묶음 dcb(회차의 VM 은 dca)를 적었다. o = 줄에 덮을 칸. */
const shared = (pw, o = {}, username = 'root') => { nth += 1; const acc = KS.saveAccount({ name: `공통-${nth}`, kind: 'os', corp: '', username, password: pw }, { by: 'a' }); assert.ok(acc.ok, acc.reason); const key = bm('pl-srv', A5, { vcenterId: '', datacenterId: 'dcb', password: '', ...o }); assert.equal(Reg.setBmServerCredRef(key.slice(3), acc.account.id).ok, true); return { key, acc: acc.account.id }; };
const site5 = async (sv) => { await fresh(); group('dca', 'vc1'); group('dcb'); snap([['vc1', 'vm-1', 'srv1', [A5]]]); B.servers.set(A5, sv); };
const count = async (id) => { await plan(id); const u = await R.waveShared(await O.opRow(id), db.all('SELECT * FROM op_targets WHERE op_id = ?', id)); return [u.n, u.unsureN]; }; const [MAYBE, NOT] = [[1, 1], [0, 0]];   // 같은 서버일 수 있다(막고 묻는다) · 다른 서버다

test('⑤ 다른 법인의 줄이 쓰는 공통 비밀번호가 이 서버가 **지나온** 값이면 같은 서버일 수 있다고 본다 — 지나온 적 없는 값이면 다른 서버다 · root 로 직접 들어가지 않는 서버는 su 로 통한 값과 견주고, sudo 로 들어가 그 값을 확인하지 못했으면 다른 서버라고 하지 않는다(원장의 현재 값은 낡았을 수 있다)', async () => {
  const sv = { acc: { root: C[1] }, log: [] }; await site5(sv); const first = await open([me]); await precheck(first); await plan(first); await wave(first, { ackAttention: true }); assert.deepEqual(st(first, me), ['changed', '']); await R.closeOp(first, {});
  for (const [pw, want, what] of [[C[1], MAYBE, '앞 회차가 바꾸기 전의 값'], [C[2], NOT, '지나온 적 없는 값']]) { const { key } = shared(pw); const id = await open([me], { candidates: [sv.acc.root] }); await precheck(id); assert.deepEqual(B.pre(id, me), ['pending', ''], what); assert.deepEqual(await count(id), want, what); await R.closeOp(id, { cancel: true }); Reg.removeBmServer(key.slice(3)); }
  const VIA = { root: true, linuxLogin: ['admin'], loginSelf: false, extra: [] }; const box = (o) => ({ acc: { admin: C[1], root: C[0] }, noDirect: ['root'], log: [], ...o });
  for (const [how, o, answers] of [['su 로 root 가 됐다', {}, [[C[0], MAYBE], [C[2], NOT]]], ['sudo 로 root 가 됐다 — root 의 비밀번호를 모른다', { sudo: 'ok' }, [[C[0], MAYBE], [C[2], MAYBE]]]]) for (const [pw, want] of answers) {
    const srv = box(o); await site5(srv); shared(pw); const id = await open([me], { accounts: VIA }); await precheck(id); assert.deepEqual(B.pre(id, me), ['pending', ''], how); assert.deepEqual(await count(id), want, `${how} · 공통 비밀번호 ${C.indexOf(pw) + 1}번`);
  }
  { const srv = box({ sudo: 'ok' }); await site5(srv); const id = await open([me], { accounts: VIA }); await precheck(id); await plan(id); await wave(id, { ackAttention: true }); assert.deepEqual(st(id, me), ['changed', '']); await R.closeOp(id, {}); shared(C[2]); const next = await open([me], { accounts: VIA }); await precheck(next); assert.deepEqual(B.pre(next, me), ['pending', '']); assert.deepEqual(await count(next), MAYBE, '원장이 root 의 값을 적고 있어도 이번 점검이 확인한 것이 아니다 — 그 사이 사람이 바꿨을 수 있다'); }
});

test('⑤ 같은 서버가 확실한 등록 줄은 공통 비밀번호가 이미 틀려 있어도(바꾸기 전의 값과 다르다) 이 서버의 것이다 — 시작 전에 세고, 이 서버만의 비밀번호를 두고, 바꾼 값을 적는다', async () => {
  const sv = { acc: { root: C[1] }, log: [] }; await site5(sv); const { key, acc } = shared(C[0], { vcenterId: 'vc1', datacenterId: '' }); const id = await open([me], { splitShared: true }); await precheck(id); assert.deepEqual(await count(id), [1, 0]);
  await wave(id, { ackAttention: true }); assert.deepEqual([st(id, me), raw(key).split?.password === sv.acc.root, KS.accountById(acc).password === C[0], await notes(id, me)], [['changed', ''], true, true, []]); assert.notEqual(sv.acc.root, C[1]);
});

test('⑤ 다른 서버인지 묻는 것은 **대상마다 · 물어본 값에만** 답이 된다 — 묻는 사이 공통 비밀번호가 바뀌었으면 그 답을 쓰지 않고, 그 줄 자신이 대상이면 나눈다 · 묻는 길이 없으면 같은 서버일 수 있다고 본다', async () => {
  const sv = { acc: { root: C[1] }, log: [] }; await site5(sv); const { key, acc } = shared(C[0]); const id = await open([me, key]); const [vm, line] = [me, key].map((k) => U.lightRow(B.row(id, k))); const root = () => ['root']; const own = () => raw(key).split?.password ?? null;
  const u = await SS.sharedUse([vm], root); assert.deepEqual([u.n, u.unsureN], MAYBE, '묻는 길이 없다'); assert.deepEqual([(await SS.splitBefore([vm], root, { other: async () => true })).ids.size, own()], [0, null], '다른 서버다 — 두지 않는다');
  for (const rows of [[vm, line], [line, vm]]) { const cut = await SS.splitBefore(rows, root, { other: async (k) => k === me }); assert.deepEqual([cut.ok, [...cut.ids.values()].map((x) => [...x.keys]), own() === C[0]], [true, [[key]], true], '그 줄 자신은 나눈다'); assert.equal(cut.undo([...cut.ids.keys()]).done, 1); assert.equal(own(), null); }
  const cut = await SS.splitBefore([vm], root, { other: async () => { assert.equal(KS.saveAccount({ id: acc, password: C[3] }, { by: 'a' }).ok, true); return true; } }); assert.deepEqual([cut.ok, cut.ids.size, own() === C[3]], [true, 1, true], '물어본 것은 앞의 비밀번호였다');
});

test('⑤ su 로 통한 값은 root 의 것이다 — 바꿀 계정이 하나 더 있고 그 계정의 지금 값을 모르면, 그 계정의 공통 비밀번호가 root 의 것과 다르다고 다른 서버라고 하지 않는다', async () => {
  const sv = { acc: { admin: C[1], root: C[0], app: C[2] }, noDirect: ['root'], log: [] }; await site5(sv); shared(C[2], {}, 'app'); const id = await open([me], { accounts: { root: true, linuxLogin: ['admin'], loginSelf: false, extra: ['app'] } }); await precheck(id); assert.deepEqual(B.pre(id, me), ['pending', '']); assert.deepEqual(await count(id), MAYBE);
});

test('⑤ 정지 기록을 못 읽어 그 줄이 무엇으로 붙는지 모르면 다른 서버라고도 하지 않는다 — 시작 전에 막을 서버로 센다', async () => {
  const sv = { acc: { root: C[1] }, log: [] }; await site5(sv); shared(C[0]); const id = await open([me], { splitShared: true }); await precheck(id); assert.deepEqual(await count(id), NOT, '전제 — 읽히면 다른 서버다'); const f = path.join(B.tmp, STATE.STATE_FILE_NAME); const was = fs.existsSync(f) ? fs.readFileSync(f) : null; const say = [console.error, console.warn]; console.error = () => {}; console.warn = () => {};
  try { fs.writeFileSync(f, '{ 깨짐'); STATE._resetSshAccessStateForTest(); const u = await R.waveShared(await O.opRow(id), db.all('SELECT * FROM op_targets WHERE op_id = ?', id)); assert.deepEqual([u.n, u.heldN], [0, 1]); } finally { try { if (was) fs.writeFileSync(f, was); else fs.unlinkSync(f); } catch { /* 깨진 파일은 읽는 쪽이 옆으로 치운다 */ } STATE._resetSshAccessStateForTest(); [console.error, console.warn] = say; }
});

import './_isolateConfig.js';
/**
 * pwrotateMerge3124.test.js — v3.141: 기록 번호 · 시도 기록 · 재검증 예약이 **저장 계정**(포탈과 법인 엣지의 등록부 · 키볼트)과 맞물리는 자리.
 *   ① 번호가 갈린 서버의 저장  ② 실제 엣지 프로세스 — 자기 등록부 · 옛 판본에서 올린 뒤 · 저장할 수 없는 엣지  ③ 재검증이 거쳐 들어가는 값  ④ 묶음 저장  ⑤ 데모
 * 서버는 가짜다(접속하지 않는다). 엣지는 따로 도는 프로세스다(`_pwEdgeProc.js` — 한 프로세스면 중앙과 엣지가 같은 등록부를 읽는다). 절대 시간 단언 없음.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pwBox } from './_pwBox.js';
import { edgeProc, driveEdges } from './_pwEdgeProc.js';

const B = await pwBox('pwmerge3124', { source: 'live' });
const { E, L, O, R, X, db, C, HOUR, lin, put, reset, mk, row, st, val, age, precheck, plan, wave, verify } = B;
const Reg = await import('../src/bmstor/registry.js'); const I = await import('../src/idrac/registry.js');
const Db = await import('../src/pwrotate/db.js'); const U = await import('../src/pwrotate/unsaved.js'); const M = await import('../src/pwrotate/demoMode.js'); const { store } = await import('../src/store.js');
const emptySnap = store.snapshot; const e1 = await edgeProc('edge-1'); const edges = [e1];   // 따로 도는 엣지 한 대(② 의 시험들이 나눠 쓴다)
after(async () => { for (const e of edges) await e.stop(); X._setChannelsForTest(null); store.snapshot = emptySnap; try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });

/* ── 준비 ─────────────────────────────────────────────────────────────── */

const TABLES = db.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != 'meta'").map((r) => r.name);
const VCS = path.join(B.tmp, 'vcenters.json'); const REG = path.join(B.tmp, 'bm-storage.json'); const OLD = C[0];
/** 법인 — { id: { host, agent('' = 중앙이 직접) } } */
const vcs = (map) => fs.writeFileSync(VCS, JSON.stringify({ vcenters: Object.entries(map).map(([id, o]) => ({ id, name: id, host: o.host, ...(o.agent ? { collectMode: 'site', managedBy: 'corp', remoteAgent: o.agent, corpAgent: o.agent } : { collectMode: 'direct' }) })) }));
/** 스냅샷 — VM 과 그 vCenter 의 고유 번호. */
const snap = (vms, uuid = 'U-1') => { store.snapshot = { ...emptySnap, source: 'live', initial: false, generatedAt: new Date().toISOString(), hosts: [], vms, vcenters: ['vcA', 'vcL'].map((id) => ({ id, status: 'connected', instanceUuid: `${uuid}-${id}` })) }; };
const vm = (n, ip, uuid) => ({ id: `vcA:vm-${n}`, vcenterId: 'vcA', name: `vm-${n}`, ipAddress: ip, powerState: 'POWERED_ON', guestOS: 'Rocky Linux 9 (64-bit)', toolsStatus: 'RUNNING', template: false, folderPath: '/a', instanceUuid: uuid });
async function fresh(o = {}) {
  for (const t of TABLES) db.run(`DELETE FROM ${t}`);
  for (const b of Reg.listBmServers()) Reg.removeBmServer(b.id);
  for (const d of I.loadRegistry()) I.removeServer(d.id);
  await reset({ credSync: true, perAccountTries: 2, ...o }); R._setExecNowForTest(); vcs({ vcA: { host: 'https://10.1.0.1', agent: 'edge-1' }, vcL: { host: 'https://10.1.0.2' } }); snap([]);
}
const ROOT = { root: true, linuxLogin: ['root'], loginSelf: true, extra: [] };
/** 실제 대상 목록으로 만든 회차. */
const make = async (name, o = {}) => (await O.createOp({ campaign: name, kind: 'os', method: 'random', candidates: C, scope: {}, pilotCount: 50, accounts: ROOT, ...o }, { by: 'alice' })).id;
const start = (id) => R.startWave(id, { by: 'alice', ackAttention: true }); const again = (id) => R.startVerify(id, { re: true });
const see = async (id) => { U.forgetView(id); const u = (await O.opView(id)).unsaved; return [u.again, u.edge, u.back, u.hand, u.unread, u.left]; };   // 다시 저장 · 엣지 · 되돌아감 · 직접 확인 · 못 읽음 · 남음
const memo = async (id, key) => { U.forgetView(id); return (await O.listOpTargets(id)).find((x) => x.key === key).detail || ''; };
const note = async (id) => (await O.opRow(id)).note || '';
const quiet = async (fn) => { const [w, e] = [console.warn, console.error]; console.warn = () => {}; console.error = () => {}; try { return await fn(); } finally { console.warn = w; console.error = e; } };
/** 등록부 파일에 쓰기 — bad 면 실패한다(디스크가 찼다). 돌려준 것 = 쓴 횟수를 세는 것 · 되돌리는 것. */
const watchReg = (bad = false) => { const mv = fs.renameSync; const w = { n: 0, undo: () => { fs.renameSync = mv; } }; fs.renameSync = (a, b) => { if (b === REG) { w.n += 1; if (bad) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); } return mv(a, b); }; return w; };
/** 중앙이 직접 맡는 물리 서버(저장 비밀번호 있음) + 그 가짜 서버. */
const bm = (name, host, o = {}) => { const r = Reg.saveBmServer({ name, host, os: 'linux', port: 22, username: 'root', password: OLD, mounts: ['/'], vcenterId: 'vcL', enabled: true, ...o }); assert.equal(r.ok, true, r.reason); B.servers.set(host, { acc: { root: OLD }, log: [] }); return `bm:${r.server.id}`; };
const reg = (key) => Reg.listBmServersRaw().find((s) => `bm:${s.id}` === key); const real = (host) => B.servers.get(host).acc.root;

/* ═══ ① 번호가 갈린 서버 ═══ */

test('① 등록 줄을 다른 서버의 주소로 고친 뒤의 회차(기록 번호가 갈린다) — 저장 · 저장하지 못한 서버의 수 · 다시 저장이 모두 지금 그 등록 줄에 닿고, 앞 서버의 회차는 그 줄을 건드리지 않는다', async () => {
  await fresh(); const key = bm('srv', '10.4.0.1'); const one = await make('갈림 하나'); await precheck(one); await plan(one); await wave(one); assert.equal(reg(key).password, real('10.4.0.1'), '전제'); await R.closeOp(one);
  bm('srv', '10.4.0.2', { ...reg(key), host: '10.4.0.2', password: OLD }); const key2 = `${key}~2`; age(HOUR);
  const two = await make('갈림 둘'); assert.deepEqual(db.all('SELECT key FROM op_targets WHERE op_id = ?', two).map((r) => r.key), [key2]); await precheck(two); await plan(two);
  const w = watchReg(true); try { await quiet(() => wave(two)); } finally { w.undo(); } assert.deepEqual([st(two, key2)[0], reg(key).password], ['changed', OLD], '바뀌었지만 저장하지 못했다');
  assert.deepEqual([await see(two), await see(one)], [[1, 0, 0, 0, 0, 1], [0, 0, 0, 0, 0, 0]], '앞 서버의 회차는 세지 않는다 — 그 줄은 이제 다른 서버의 것이다'); assert.match(await memo(two, key2), /^저장 계정 갱신 실패\(bmstor\)/);
  age(HOUR); await verify(one, { re: true }); assert.equal(reg(key).password, OLD, '앞 서버의 재검증은 그 줄에 앞 서버의 값을 적지 않는다'); assert.match(await memo(one, key), /재검증하지 못함\(이 번호의 등록이 다른 서버로 바뀜\)/, '다른 서버가 된 줄의 앞 주소로는 보내지 않는다');
  await verify(two, { re: true }); assert.equal(reg(key).password, real('10.4.0.2')); assert.notEqual(real('10.4.0.1'), real('10.4.0.2')); assert.deepEqual(await see(two), [0, 0, 0, 0, 0, 0]);
});

/* ═══ ② 따로 도는 엣지 ═══ */

const right = async (hosts, kind = 'bm') => { const { acc } = await e1.call('acc'); const s = (await e1.call('stored'))[kind]; return Object.entries(hosts).map(([at, h]) => (s[at] === acc[h].root ? '맞음' : s[at] === OLD ? '옛 값' : '다름')); };   // 엣지에 저장된 값이 서버의 값과 같은가

test('② 엣지가 자기 등록부로 수집하는 법인 — 번호가 갈린 VM 도 엣지의 그 VM 자리에 저장된다 · 기록 번호를 모르는 판에는 저장을 시키지 않고 그렇다고 말하며, 올린 뒤 재검증하면 저장된다', async () => {
  await fresh(); const hosts = { 'vcA:vm-1': '10.6.0.1', 'vcA:vm-2': '10.6.0.2' }; const two = { 'vcA:vm-1': '10.6.0.11', 'vcA:vm-2': '10.6.0.12' };
  const conf = () => ({ enabled: true, vcenters: { vcA: { username: '', password: '', vms: Object.fromEntries(Object.keys(hosts).map((i) => [i, { username: 'root', password: OLD }])) } } });
  await e1.call('net', { set: Object.fromEntries([...Object.values(hosts), ...Object.values(two)].map((h) => [h, { acc: { root: OLD } }])) }); await e1.call('guest', { set: conf() });
  snap([vm(1, '10.6.0.1', 'a1'), vm(2, '10.6.0.2', 'a2')]); const one = await make('VM 하나'); await driveEdges(E, R.startPrecheck(one), [e1]); await plan(one); let t = await driveEdges(E, start(one), [e1]);
  assert.deepEqual([t[0].credSync, t[0].credsync.updated, t[0].over, await right(hosts, 'vm')], [true, 2, {}, ['맞음', '맞음']]); await R.closeOp(one);
  // 같은 번호를 다른 vCenter 로 다시 등록했다 — VM 번호는 같지만 다른 서버다(기록 번호가 갈린다). 엣지의 자리에는 사람이 새 서버의 값을 넣었다
  vcs({ vcA: { host: 'https://10.1.0.77', agent: 'edge-1' }, vcL: { host: 'https://10.1.0.2' } }); snap([vm(1, '10.6.0.11', 'b1'), vm(2, '10.6.0.12', 'b2')], 'U-2'); await e1.call('guest', { set: conf() }); age(HOUR);
  const id = await make('VM 둘'); const keys = Object.keys(hosts).map((i) => `vm:${i}~2`); assert.deepEqual(db.all('SELECT key FROM op_targets WHERE op_id = ? ORDER BY key', id).map((r) => r.key), keys);
  await driveEdges(E, R.startPrecheck(id), [e1], { old: true }); assert.ok(!(await note(id)).includes('옛 판본'), '점검은 저장하는 일이 아니다'); await plan(id); t = await driveEdges(E, start(id), [e1], { old: true }); assert.deepEqual([t[0].kind, t[0].credSync, t[0].credsync, await right(two, 'vm')], ['change', false, null, ['옛 값', '옛 값']]);
  const line = '법인 엣지 ‘edge-1’ 저장 계정 — 엣지가 옛 판본이라 서버 2대의 저장 비밀번호는 갱신하지 않음(엣지를 업그레이드한 뒤 재검증하면 저장된 값을 확인해, 바꾸기 전의 값이면 갱신합니다)'; assert.equal(await note(id), line);
  age(HOUR); t = await driveEdges(E, again(id), [e1]); assert.deepEqual([t[0].kind, t[0].credSync, Object.keys(t[0].over).sort(), t[0].credsync.updated], ['verify', true, keys, 2]); assert.deepEqual(await right(two, 'vm'), ['맞음', '맞음']); assert.ok(!(await note(id)).includes('옛 판본'), await note(id)); assert.deepEqual(await see(id), [0, 0, 0, 0, 0, 0]);
  assert.doesNotMatch(JSON.stringify(t), new RegExp(C.map((c) => c.replace(/[!]/g, '\\$&')).join('|')), '덮어도 되는 값은 지문으로만 간다');
});

test('② 옛 판본에서 바꾼 서버의 이전 값을 중앙이 모르면(sudo 로 바꾼 root) — 올린 뒤의 재검증은 그 값을 덮지 않고 ‘직접 확인’ 으로 말한다(메모가 말한 조건 그대로)', async () => {
  await fresh(); const at = { 'vcA:vm-3': '10.6.0.33' }; await e1.call('net', { set: { '10.6.0.33': { acc: { root: 'Unknown-Root-77!', admin: OLD }, noDirect: ['root'], sudo: 'ok' } } }); await e1.call('guest', { set: { enabled: true, vcenters: { vcA: { username: '', password: '', vms: { 'vcA:vm-3': { username: 'root', password: 'Unknown-Root-77!' } } } } } });
  snap([vm(3, '10.6.0.3', 'a3')]); const old = await make('앞 서버', { accounts: ROOT }); await R.closeOp(old); vcs({ vcA: { host: 'https://10.1.0.78', agent: 'edge-1' }, vcL: { host: 'https://10.1.0.2' } }); snap([vm(3, '10.6.0.33', 'b3')], 'U-3');
  const id = await make('모르는 root', { accounts: { root: true, linuxLogin: ['admin'], loginSelf: false, extra: [] } }); const [{ key }] = db.all('SELECT key FROM op_targets WHERE op_id = ?', id); assert.equal(key, 'vm:vcA:vm-3~2');
  await driveEdges(E, R.startPrecheck(id), [e1], { old: true }); await plan(id); await driveEdges(E, start(id), [e1], { old: true }); assert.deepEqual([st(id, key)[0], await right(at, 'vm')], ['changed', ['다름']]);
  age(HOUR); const t = await driveEdges(E, again(id), [e1]); assert.deepEqual(t[0].credsync.unsaved.map((u) => [u.key, u.code]), [[key, 'differs']]); assert.deepEqual([await right(at, 'vm'), await see(id)], [['다름'], [0, 0, 0, 1, 0, 1]]); assert.match(await memo(id, key), /^법인 엣지의 비밀번호가 바꾼 값과 다름\(법인 엣지 edge-1/);
});

test('② 물리 서버와 iDRAC — 엣지는 주소로 자기 등록부를 찾는다: 번호가 갈려도, 기록 번호를 모르는 판이어도 저장한다', async () => {
  await fresh(); const hosts = { '10.5.0.1': '10.5.0.1', '10.5.0.9': '10.5.0.9' }; await e1.call('net', { set: Object.fromEntries(Object.keys(hosts).map((h) => [h, { acc: { root: OLD } }])) }); await e1.call('bm', { rows: Object.keys(hosts).map((h) => ({ name: h, host: h, password: OLD })) });
  const central = { name: 'p1', os: 'linux', port: 22, username: 'root', addrOnly: true, mounts: ['/'], vcenterId: 'vcA', agent: 'edge-1' }; assert.equal(Reg.saveBmServer({ ...central, host: '10.5.0.1' }).ok, true); const [{ id: bid }] = Reg.listBmServers();
  const one = await make('물리 하나'); await driveEdges(E, R.startPrecheck(one), [e1]); await plan(one); await driveEdges(E, start(one), [e1]); assert.deepEqual(await right(hosts), ['맞음', '맞음']); await R.closeOp(one);
  assert.equal(Reg.saveBmServer({ ...central, id: bid, host: '10.5.0.9' }).ok, true); age(HOUR); const id = await make('물리 둘'); assert.deepEqual(db.all('SELECT key FROM op_targets WHERE op_id = ?', id).map((r) => r.key), [`bm:${bid}~2`]);
  await driveEdges(E, R.startPrecheck(id), [e1], { old: true }); await plan(id); const t = await driveEdges(E, start(id), [e1], { old: true }); assert.deepEqual([t[0].credSync, t[0].credsync.updated, await right(hosts)], [true, 1, ['맞음', '맞음']]); assert.ok(!(await note(id)).includes('옛 판본'), '갱신을 시킨 묶음에는 붙이지 않는다');
  // iDRAC — 중앙의 등록부에는 주소만 있고(값은 엣지가 갖는다), 그 줄의 주소를 다른 장비로 고쳤다
  const dev = { 'https://10.5.0.21': 'https://10.5.0.21', 'https://10.5.0.22': 'https://10.5.0.22' }; await e1.call('net', { set: Object.fromEntries(Object.keys(dev).map((h) => [h, { acc: { root: OLD } }])) }); await e1.call('idrac', { rows: Object.keys(dev).map((h, i) => ({ id: `e${i}`, name: `e${i}`, host: h, username: 'root', password: OLD, vcenterId: 'vcA' })) });
  assert.equal(I.addServer({ id: 'd1', name: 'd1', host: 'https://10.5.0.21', username: 'root', password: '', vcenterId: 'vcA' }).ok, true); const idr = async (name, o) => { const x = await make(name, { kind: 'idrac', accounts: {} }); await driveEdges(E, R.startPrecheck(x), [e1], o); await plan(x); return [x, await driveEdges(E, start(x), [e1], o)]; };
  const [d1, t1] = await idr('장비 하나'); assert.deepEqual([t1[0].keys, t1[0].credsync.updated, await right(dev, 'idrac')], [['idrac:d1'], 1, ['맞음', '맞음']]); await R.closeOp(d1); assert.equal(I.updateServer('d1', { host: 'https://10.5.0.22', username: 'root' }).ok, true); age(HOUR);
  const [d2, t2] = await idr('장비 둘', { old: true }); assert.deepEqual([t2[0].keys, t2[0].credSync, t2[0].credsync.updated, await right(dev, 'idrac'), await see(d2)], [['idrac:d1~2'], true, 1, ['맞음', '맞음'], [0, 0, 0, 0, 0, 0]]);
});

test('② 바꾼 비밀번호를 저장할 수 없는 엣지 — 시작 승인 전에 거절하므로 아무것도 보내지 않은 것이다(대기 · 예정 값 · 시도 수 그대로) · 저장할 자리가 없는 서버는 막지 않는다 · 고치고 이어서 시작하면 모두 바뀐다', async () => {
  const e2 = await edgeProc('edge-2', { plain: true }); edges.push(e2); await fresh({ batchSize: 2 }); vcs({ vcA: { host: 'https://10.1.0.1', agent: 'edge-2' }, vcL: { host: 'https://10.1.0.2' } });
  const hosts = [1, 2, 3, 4, 5].map((n) => `10.5.1.${n}`); hosts.forEach((h, i) => assert.equal(Reg.saveBmServer({ name: `q${i + 1}`, os: 'linux', host: h, port: 22, username: 'root', addrOnly: true, mounts: ['/'], vcenterId: 'vcA', agent: 'edge-2' }).ok, true));
  await e2.call('net', { set: Object.fromEntries(hosts.map((h) => [h, { acc: { root: OLD } }])) }); await e2.call('bm', { rows: [{ name: 'has', host: hosts[2], password: OLD }] });   // 셋째 서버만 엣지의 등록부에 있다
  const id = await make('평문 엣지'); await driveEdges(E, R.startPrecheck(id), [e2]); await plan(id); const tries = () => db.get('SELECT COUNT(*) AS n FROM attempts').n; const by = () => Object.fromEntries(db.all('SELECT ip, state FROM op_targets WHERE op_id = ?', id).map((r) => [r.ip, r.state]));
  const had = tries(); let t = await driveEdges(E, start(id), [e2]); const stopped = t.at(-1); assert.equal(stopped.refused, 'edge-plain'); const ran = t.filter((x) => !x.refused).flatMap((x) => x.keys); assert.equal(ran.length, 2, '첫 묶음(q1 · q2)에는 저장할 자리가 있는 서버가 없다 — 막지 않는다'); const { log } = await e2.call('acc');
  const now = by(); assert.equal(now[hosts[2]], 'pending', '저장할 자리가 있는 서버'); assert.equal(Object.values(now).filter((s) => s === 'changed').length, ran.length); assert.ok(stopped.keys.every((k) => row(id, k).state === 'pending' && row(id, k).sent_at == null)); assert.equal(log[hosts[2]].some((x) => x.includes('change')), false);
  assert.deepEqual([db.get('SELECT COUNT(*) AS n FROM attempt_holds').n, db.get("SELECT COUNT(*) AS n FROM ledger WHERE phase = 'planned'").n], [0, hosts.length - ran.length]); assert.equal(tries(), had + ran.length * 2, '거절한 묶음은 시도로 세지 않는다(바꾼 서버는 로그인과 확인)');
  assert.match(await note(id), /법인 엣지 ‘edge-2’ 가 바꾼 비밀번호를 자기 포탈에 저장할 수 없어 실행하지 않았다고 알렸습니다 — 서버에는 아무것도 보내지 않았습니다\. 그 엣지의 서버 등록부\(설정 › 보안 › 키볼트\)를 평문으로 저장하고 있어/); assert.equal((await O.opRow(id)).status, 'paused');
  // 그 엣지를 암호화로 바꾼 뒤(여기서는 정책 파일을 넣고 다시 띄운다) 이어서 시작한다
  const { acc } = await e2.call('acc'); await e2.stop({ keep: true }); for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(e2.dir, f), JSON.stringify({ mode: 'encrypted', level: 1 })); const e3 = await edgeProc('edge-2', { dir: e2.dir }); edges.push(e3); await e3.call('net', { set: Object.fromEntries(Object.entries(acc).map(([h, a]) => [h, { acc: a }])) });
  t = await driveEdges(E, start(id), [e3]); assert.ok(t.every((x) => !x.refused)); assert.deepEqual([...new Set(Object.values(by()))], ['changed']); const s = await e3.call('stored'); assert.equal(s.bm[hosts[2]], (await e3.call('acc')).acc[hosts[2]].root); assert.ok(!(await note(id)).includes('저장할 수 없어'), await note(id));
});

/* ═══ ③ 재검증이 거쳐 들어가는 값 ═══ */

const SU = { accounts: { linuxLogin: ['ops'] } };                       // ops 로 들어가 su — root 와 ops 를 바꾼다
const ready = async (name, rows, extra = SU) => { const { id } = await mk(name, rows, extra); await precheck(id); await plan(id); await wave(id); return id; };
const two = (o = {}) => ({ acc: { root: C[0], ops: C[0] }, noDirect: ['root'], ...o });
const logOf = (sv, fn) => { sv.log.length = 0; return fn().then(() => sv.log.map((x) => x.replace(/^guest:/, ''))); };
const auto = (id) => quiet(() => verify(id, { re: true, auto: true })).catch((e) => assert.match(e.message, /재검증할 서버가 없습니다|검증할 서버가 없습니다/));

test('③ 열린 회차의 재검증 — 로그인 계정의 지금 값이 막혔으면 거기서 멈춘다: 이 회차가 바꾸기 **전의** 값(후보이고, 점검 때 통했고, 지금도 서버에서 통한다)을 대신 보내지 않는다 · 사람이 눌러도 지금 값만 한 번 보낸다', async () => {
  await reset(); const a = lin('m-via'); const sv = put(a, two()); const one = await ready('막힌 로그인 앞', [a]); await R.closeOp(one); age(HOUR);
  Object.assign(sv.acc, { ops: C[0], root: C[0] }); const id = await ready('막힌 로그인', [a]); const cur = await val(a, 'ops'); assert.deepEqual([st(id, a)[0], sv.acc.ops], ['changed', cur], '되돌려진 서버에 후보(C1)로 들어가 다시 바꿨다');
  sv.acc.ops = C[0]; age(HOUR);   // 로그인 계정만 또 옛 값으로 되돌려졌다 — 닫은 앞 회차의 주기 재검증이 먼저 찾는다
  assert.deepEqual(await logOf(sv, () => auto(one)), ['ops/?'], '원장의 지금 값 하나'); assert.deepEqual([st(one, a)[0], st(id, a)[0]], ['check', 'changed']); age(HOUR);
  assert.deepEqual(await logOf(sv, () => auto(id)), [], '막힌 값이라 자동으로는 아무것도 보내지 않는다 — 통할 옛 값을 알아도'); assert.match(row(id, a).detail, /재검증 확인 안 됨\(root\)/); assert.equal(st(id, a)[0], 'changed'); age(HOUR);
  assert.deepEqual(await logOf(sv, () => verify(id, { re: true })), ['ops/?'], '사람이 눌렀다 — 지금 값만 한 번'); assert.equal(await val(a, 'ops'), cur, '원장은 그대로다'); assert.equal(st(id, a)[0], 'check');
  // 그 로그인이 되살아났다 — 거부 표지가 붙어 있어도 원장의 지금 값으로 들어가 나머지까지 확인하고 표지를 거둔다(‘확인 필요’ 가 된 서버는 ‘검증’ 단추가 같은 길로 본다)
  sv.acc.ops = cur; age(HOUR); assert.deepEqual(await logOf(sv, () => verify(id)), ['ops/?', 'su root/?']); assert.equal(st(id, a)[0], 'changed'); assert.match(row(id, a).detail, /재검증 통과/); assert.equal(db.get('SELECT COUNT(*) AS n FROM ledger_stale WHERE key = ?', a.key).n, 0);
});

test('③ 원장에 없는 로그인 계정(회차가 바꾸지 않는 디렉터리 계정)만 열린 회차의 후보로 거쳐 들어간다 — 닫으면 후보가 없어 보내지 않고 그렇다고 적는다', async () => {
  await reset(); const a = lin('m-dir'); const sv = put(a, two({ dir: ['ops'] })); const id = await ready('디렉터리 로그인', [a], { accounts: { linuxLogin: ['ops'], loginSelf: false } }); assert.deepEqual([st(id, a)[0], await val(a, 'ops')], ['changed', null]); age(HOUR);
  assert.deepEqual(await logOf(sv, () => verify(id, { re: true })), ['ops/1', 'su root/?']); assert.match(row(id, a).detail, /재검증 통과/); await R.closeOp(id); age(HOUR); assert.deepEqual(await logOf(sv, () => verify(id, { re: true })), []); assert.match(row(id, a).detail, /재검증 확인 안 됨\(root\) — 거쳐 들어갈 로그인 계정의 비밀번호를 몰라 보내지 않았습니다/);
  // 원장의 로그인 값이 다른 서버의 것으로 보이면(앞 판이 남긴 원장) 없는 것과 같다 — 이력에 남은 ‘보내기 직전에 통한 값’ 도 재검증에서는 읽지 않는다
  await reset(); const b = lin('m-other'); const sb = put(b, two()); const x = await ready('다른 서버의 값', [b], { accounts: { linuxLogin: ['ops'], loginSelf: false } }); await R.closeOp(x); age(HOUR); assert.equal(await val(b, 'ops'), C[0]);
  db.run("INSERT INTO ledger_stale (key, account, ts, op_id, why) VALUES (?, 'ops', ?, ?, 'other-server')", b.key, Date.now(), x); assert.deepEqual(await logOf(sb, () => verify(x, { re: true })), []);
});

/* ═══ ④ 묶음 저장 ═══ */

/** 바뀌었지만 포탈에 저장하지 못한 서버 n대. */
async function unsavedOp(name, n, net) {
  await fresh(); const keys = Array.from({ length: n }, (_, i) => bm(`${net}-${i}`, `10.4.${net}.${i + 1}`)); const id = await make(name); await precheck(id); await plan(id);
  const w = watchReg(true); try { await quiet(() => wave(id)); } finally { w.undo(); } return { id, keys };
}
const saved = (keys) => keys.filter((k) => reg(k).password === B.servers.get(reg(k).host).acc.root).length;

test('④ 저장하지 못한 서버들의 재검증 — 등록부를 묶음에 한 번만 쓴다(서버마다 통째로 다시 쓰지 않는다) · 이미 저장된 뒤의 재검증은 쓰지 않는다', async () => {
  const { id, keys } = await unsavedOp('묶음 저장', 8, 7); assert.deepEqual([db.get("SELECT COUNT(*) AS n FROM op_targets WHERE op_id = ? AND state = 'changed'", id).n, saved(keys), (await see(id))[0]], [8, 0, 8], '전제 — 한 묶음(10대)');
  age(HOUR); let w = watchReg(); try { await verify(id, { re: true }); } finally { w.undo(); } assert.deepEqual([w.n, saved(keys), await see(id)], [1, 8, [0, 0, 0, 0, 0, 0]]); for (const k of keys) assert.match(await memo(id, k), /재검증 통과 .*저장 계정 갱신\(bmstor\)|저장 계정 갱신\(bmstor\).*재검증 통과/);
  age(HOUR); w = watchReg(); try { await verify(id, { re: true }); } finally { w.undo(); } assert.equal(w.n, 0);
});

test('④ 다시 저장하다 예기치 못한 오류가 나도 그 묶음의 재검증 결과는 남는다 — 통과는 통과로, 거부는 거부로 적고, 저장하지 못한 채라는 것은 화면이 다시 센다', async () => {
  const { id, keys } = await unsavedOp('저장 오류', 3, 8); B.servers.get('10.4.8.3').acc.root = 'Someone-Else-55!'; age(HOUR); const was = (await O.opRow(id)).status; const run = db.run;
  db.run = (sql, ...a) => { if (sql.includes('UPDATE ledger SET seen')) throw Object.assign(new Error('database is locked'), { code: 'ERR_SQLITE_ERROR' }); return run.call(db, sql, ...a); };
  try { await quiet(() => verify(id, { re: true })); } finally { db.run = run; }
  const by = Object.fromEntries(keys.map((k) => [reg(k).host, [row(id, k).state, /재검증 통과/.test(row(id, k).detail)]])); assert.deepEqual(by, { '10.4.8.1': ['changed', true], '10.4.8.2': ['changed', true], '10.4.8.3': ['check', false] }); assert.equal((await O.opRow(id)).status, was); assert.equal(R.isRunning(id), false);
});

/* ═══ ⑤ 데모 ═══ */

test('⑤ 데모 회차는 저장 계정을 묻지도 세지도 쓰지도 않는다 — 등록부에 있는 서버를 골라도, 등록부를 못 쓰는 때에도 끝까지 돌고, 같은 때 실제 회차는 시작 전에 거절된다', async () => {
  const { demoHash } = await import('../src/mock/demo/flags.js'); const smooth = (k) => { const h = demoHash(`pwrotate|${k}`) % 100; return h > 11 && h % 5 > 0; };   // 데모 통로에서 순조롭게 바뀌는 번호(등록 번호가 무작위라 셋이 될 때까지 넣는다)
  await fresh(); const keys = []; for (let i = 1; keys.filter(smooth).length < 3; i += 1) keys.push(bm(`demo-${i}`, `10.4.9.${i}`)); const live = await make('실제 회차'); await precheck(live); await plan(live); const mine = keys.filter(smooth).slice(0, 3);
  const w = watchReg(true); const open = fs.openSync; fs.openSync = (p, f, ...r) => { if (p === REG && f === 'r+') throw Object.assign(new Error('EROFS'), { code: 'EROFS' }); return open(p, f, ...r); };
  try {
    await assert.rejects(quiet(() => R.startWave(live, { by: 'alice' })), (e) => { assert.deepEqual([e.status, e.code], [409, 'PW_STORE'], e.message); return true; }); assert.ok(keys.every((k) => real(reg(k).host) === OLD));
    X._setChannelsForTest(null); const rows = mine.map((k) => ({ ...lin(k), key: k, kind: 'bm-linux', channel: 'ssh', vcenterId: 'vcL', corp: 'vcL', corpName: 'vcL', ip: reg(k).host, port: 22 }));
    await M.inMode(true, async () => {
      const { id } = await O.createOp({ campaign: '데모 회차', kind: 'os', method: 'random', candidates: [C[0]], pilotCount: 5, accounts: ROOT }, { by: 'alice', _targets: { rows } }); { const r = await R.startPrecheck(id); await r.done; } await R.makePlan(id, {}, { by: 'alice' }); const r = await R.startWave(id, { by: 'alice' }); await r.done;
      assert.equal((await Db.pwDb()).get("SELECT COUNT(*) AS n FROM op_targets WHERE op_id = ? AND state = 'changed'", id).n, 3); const o = await O.opView(id); assert.deepEqual([o.unsaved.left, o.unsaved.text], [0, '']);
      const v = await R.startVerify(id, { re: true }); await v.done; assert.doesNotMatch((await O.listOpTargets(id)).map((t) => t.detail || '').join(' '), /저장 계정/); assert.equal((await R.closeOp(id)).unsavedLeft ?? 0, 0);
    });
  } finally { w.undo(); fs.openSync = open; }
  assert.ok(keys.every((k) => reg(k).password === OLD)); assert.equal(w.n, 0, '등록부에 쓰려고 하지도 않았다');
});

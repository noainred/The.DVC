import './_isolateConfig.js';
/**
 * pwrotateNear3141.test.js — v3.141(5차 반증): 한 서버가 **두 통로**(VM 게스트 ↔ 서버 등록부의 SSH · WinRM)로 한꺼번에 돌지 않고, 서로의 짝으로 알아본다 — 회차에 적힌 대표 주소만으로는 같은 서버인지 모르는 때에도.
 *   ① 잠금 열쇠(순수)  ② 짝 찾기의 나머지 주소 · 두 번 등록한 vCenter(순수)  ③ 실제로 돌렸을 때 변경 명령은 한 번이고 원장의 '검증됨' 은 서버의 값이다  ④ 서로 다른 VM 은 줄 서지 않는다  ⑤ 목록이 아직 없는 동안 옮긴 주소
 * 왜: 5차 재현 — VM 의 주소를 모르거나 · 대표가 컨테이너 다리이거나 · 회차 뒤에 주소를 옮겼거나 · 같은 vCenter 가 두 번호이면 열쇠가 겹치지 않아, SSH 가 접속을 열어 둔 사이 게스트가 바꾸고 확인까지 마친 뒤 그 SSH 가 다시 바꿨다.
 * 등록부 · 대상 목록 · 회차는 실제 코드이고 서버만 가짜다. 절대 시간 단언 없음.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pwBox } from './_pwBox.js';

const B = await pwBox('pwnear3141', { source: 'live' }); const { O, R, X, db, C, HOUR, reset, st, val, age, precheck, plan, wave, verify } = B;
const T = await import('../src/pwrotate/targets.js'); const U = await import('../src/pwrotate/unsaved.js'); const Reg = await import('../src/bmstor/registry.js'); const { store } = await import('../src/store.js'); const empty = store.snapshot;
after(() => { X._setChannelsForTest(null); store.snapshot = empty; try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });

/* ── 준비 ─────────────────────────────────────────────────────────────── */

const TABLES = db.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != 'meta'").map((r) => r.name); const OLD = C[0]; const BRIDGE = '172.17.0.1'; const LINUX = 'Rocky Linux 9 (64-bit)';
/** 법인 { 번호: 담당 엣지('' = 중앙이 직접) }. */
const vcs = (map) => fs.writeFileSync(path.join(B.tmp, 'vcenters.json'), JSON.stringify({ vcenters: Object.entries(map).map(([id, agent], i) => ({ id, name: id, host: `https://10.1.0.${i + 1}`, ...(agent ? { collectMode: 'site', managedBy: 'corp', remoteAgent: agent, corpAgent: agent } : { collectMode: 'direct' }) })) }));
/** 수집 목록 — VM [vCenter, 번호, 이름, 주소들(대표가 앞), 고유 번호] · uuids = vCenter 의 고유 번호(주지 않으면 저마다 다르다). */
const snap = (vms, uuids = {}) => { store.snapshot = { ...empty, source: 'live', initial: false, generatedAt: new Date().toISOString(), hosts: [], vcenters: [...new Set(vms.map((v) => v[0]))].map((id) => ({ id, status: 'connected', instanceUuid: uuids[id] || `U-${id}` })), vms: vms.map(([vc, moref, name, ips, iu]) => ({ powerState: 'POWERED_ON', toolsStatus: 'RUNNING', template: false, guestOS: LINUX, id: `${vc}:${moref}`, vcenterId: vc, name, ipAddress: ips[0] || '', ...(ips.length ? { ipAddresses: ips } : {}), instanceUuid: iu || `I-${moref}` })) }; };
async function fresh(map = { vc1: '' }, settings = {}) { for (const t of TABLES) db.run(`DELETE FROM ${t}`); for (const b of Reg.listBmServers()) Reg.removeBmServer(b.id); await reset({ credSync: true, ...settings }); R._setExecNowForTest(); vcs(map); snap([]); }
const bm = (name, host, o = {}) => { const r = Reg.saveBmServer({ name, host, os: 'linux', port: 22, username: 'root', password: OLD, mounts: ['/'], vcenterId: 'vc1', enabled: true, ...o }); assert.ok(r.ok, r.reason); return `bm:${r.server.id}`; };
const stored = (key) => Reg.listBmServersRaw().find((s) => `bm:${s.id}` === key).password;
const open = async (keys) => (await O.createOp({ campaign: '두 통로', kind: 'os', method: 'random', candidates: C, pilotCount: 50, accounts: { root: true, linuxLogin: ['root'], loginSelf: true, extra: [] }, scope: { keys } }, { by: 'alice' })).id;
const notes = async (id, key) => (await U.unsavedOf(await O.opRow(id))).get(key)?.notes || []; const twinOf = (rows, key) => rows.find((r) => r.key === key)?.twin?.key || '';
const listed = async () => (await T.loadTargets('os')).rows;

/** 한 서버(sv)로 가는 두 통로 — SSH 는 접속을 연 채로 머문다: `held` 가 그 접속이 열린 순간을, `go` 가 놓아주는 자리를 준다. 게스트는 곧바로 끝난다 — late 면 SSH 가 열릴 때까지(열리지 않으면 잠깐) 기다린다: 엣지는 묶음을 가져가는 데 시간이 걸려, 기다리지 않으면 게스트가 먼저 끝나 함께 도는지를 볼 수 없다. */
function twoPaths(sv, late = false) {
  const seen = []; let opened; let free; const held = new Promise((r) => { opened = r; }); const gate = new Promise((r) => { free = r; }); B.servers.set('box!1', sv); let slow = false;
  const wrap = (kind) => { const base = B.chan(kind); const at = (t) => ({ ...t, host: 'box!1' });
    return { ...base, async open(t, a, pw) { if (kind === 'guest' && slow && late) await Promise.race([held, new Promise((r) => { setTimeout(r, 250); })]); const r = await base.open(at(t), a, pw); if (!r.session) return r; const { change } = r.session; r.session.change = async (p) => { seen.push(kind); return change(p); }; if (kind === 'ssh' && slow) { opened(); await gate; } return r; }, validate: (t, a, pw) => base.validate(at(t), a, pw) }; };
  X._setChannelsForTest(() => ({ ssh: wrap('ssh'), guest: wrap('guest'), winrm: wrap('winrm'), idrac: wrap('idrac') }));
  return { seen, held, go: () => free(), hold: () => { slow = true; } };
}

/* ═══ ① 잠금 열쇠 ═══ */

const FAR = Array.from({ length: 40 }, (_, i) => `far-${i}`).find((corp) => !T.serverLockKeys({ channel: 'ssh', ip: '10.9.0.1', corp }).some((k) => T.serverLockKeys({ channel: 'ssh', ip: '10.9.0.1', corp: 'vc1' }).includes(k)));   // vc1 과 다른 칸에 드는 법인(법인은 몇 칸으로 나눠 잠근다 — 우연히 같은 칸이면 기다릴 뿐이다)
const K = T.pathLockKeys; const vm = (o = {}) => ({ channel: 'guest', exec: 'local', ip: '', corp: 'vc1', ...o }); const line = (o = {}) => ({ channel: 'ssh', exec: 'local', ip: '10.9.0.1', corp: 'vc1', ...o });
/** 서로를 기다리는가 — 한쪽만 기다리면 차례에 따라 함께 돈다. */
const waits = (a, b) => { const [x, y] = [K(a), K(b)]; const one = x.theirs.some((k) => y.mine.includes(k)); assert.equal(one, y.theirs.some((k) => x.mine.includes(k)), '기다림은 서로 같아야 한다'); return one; };

test('① VM 과 등록 줄은 VM 이 아는 **주소 전부**와 이름으로 서로를 기다린다 — 대표 주소가 컨테이너 다리 · 둘째 NIC 이어도, 주소를 몰라도', () => {
  for (const [what, a, b] of [
    ['회차에 적힌 주소', vm({ ip: '10.9.0.1' }), line()], ['지금 주소들 가운데 하나', vm({ ip: BRIDGE, ips: [BRIDGE, '10.9.0.1'] }), line()], ['회차 뒤에 옮긴 주소', vm({ ip: '10.9.0.77', ips: ['10.9.0.1'] }), line()],
    ['주소를 모르고 이름만 같다', vm({ names: ['SRV1', ''] }), line({ names: ['srv1.corp.example'] })], ['게스트가 답한 이름', vm({ names: ['표시 이름', 'srv1'] }), line({ names: ['srv1'] })], ['WinRM', vm({ ip: '10.9.0.1' }), line({ channel: 'winrm' })],
    ['엣지가 도는 줄', vm({ ip: BRIDGE, ips: ['10.9.0.1'] }), line({ exec: 'edge:e1' })], ['법인을 적지 않은 줄', vm({ exec: 'edge:e1', ip: BRIDGE, ips: ['10.9.0.1'] }), line({ corp: '' })], ['같은 곳에서 도는 다른 법인', vm({ ip: BRIDGE, ips: ['10.9.0.1'] }), line({ corp: FAR })],
    ['같은 vCenter 의 다른 번호', vm({ exec: 'edge:e1', ip: '10.9.0.1', corps: ['vc1'] }), line({ corp: FAR, corps: ['vc1'] })],
  ]) assert.equal(waits(a, b), true, what);
  for (const [what, a, b] of [['주소도 이름도 다르다', vm({ ip: '10.9.0.2', names: ['a'] }), line({ names: ['b'] })], ['주소 글자는 이름이 아니다', vm({ names: ['10.9.0.1'] }), line({ ip: '10.9.0.3', names: ['10.9.0.1'] })], ['다른 법인 · 다른 곳의 같은 주소', vm({ exec: 'edge:e1', ip: '10.9.0.1' }), line({ corp: FAR, exec: 'edge:e2' })], ['이름은 같아도 다른 법인', vm({ names: ['srv1'] }), line({ corp: FAR, names: ['srv1'] })]]) assert.equal(waits(a, b), false, what);
});

test('① VM 끼리 · 등록 줄끼리는 이 열쇠로 기다리지 않는다 — 컨테이너를 돌리는 VM 은 모두 172.17.0.1 을 가진다 · 장비와 통로 없는 대상은 열쇠가 없다', () => {
  assert.equal(waits(vm({ ip: '10.9.0.1', ips: ['10.9.0.1', BRIDGE], names: ['node'] }), vm({ ip: '10.9.0.2', ips: ['10.9.0.2', BRIDGE], names: ['node'] })), false); assert.equal(waits(line({ names: ['x'] }), line({ names: ['x'] })), false);
  for (const o of [{ channel: 'idrac' }, { channel: 'esxi' }, { channel: 'none' }, null, undefined]) assert.deepEqual(K(o && { ...line(), ...o }), { mine: [], theirs: [] }, JSON.stringify(o));
  assert.deepEqual(K(vm({ corp: '' })), { mine: [], theirs: [] }, '주소도 이름도 모른다');
});

/* ═══ ② 짝 ═══ */

const g = (key, ip, o = {}) => ({ key, channel: 'guest', family: 'linux', exec: 'local', corp: 'vc1', ip, name: key, hostName: '', ...o }); const s = (key, ip, o = {}) => ({ ...g(key, ip), channel: 'ssh', ...o });
const pairs = (rows, ips = {}, corpOf) => Object.fromEntries([...T.twinIndex(rows, { ipsOf: (k) => ips[k], ...(corpOf ? { corpOf } : {}) })].map(([k, t]) => [k, t.key]));

test('② 대표 주소로 짝을 찾지 못한 VM 은 나머지 주소로 찾는다 — 서로가 유일할 때만이고, 대표 주소로 찾은 짝은 바뀌지 않는다', () => {
  const both = { v: 'b', b: 'v' };
  assert.deepEqual(pairs([g('v', BRIDGE), s('b', '10.9.0.1')], { v: [BRIDGE, '10.9.0.1'] }), both, '대표가 컨테이너 다리다'); assert.deepEqual(pairs([g('v', ''), s('b', '10.9.0.1')], { v: ['10.9.0.1'] }), both); assert.deepEqual(pairs([g('v', '10.9.0.1'), s('b', '10.9.0.1')]), both, '나머지 주소를 모른다');
  assert.deepEqual(pairs([g('v', BRIDGE), s('b', '10.9.0.1')]), {}, '나머지 주소를 모르면 말하지 않는다'); assert.deepEqual(pairs([g('v', BRIDGE), s('b', '10.9.0.1', { family: 'windows' })], { v: [BRIDGE, '10.9.0.1'] }), {}, '운영체제가 다르다');
  assert.deepEqual(pairs([g('v', '10.9.0.1'), s('b', '10.9.0.1'), g('w', BRIDGE)], { v: ['10.9.0.1'], w: [BRIDGE, '10.9.0.1'] }), both, '대표 주소의 짝은 그대로다 — 나머지 주소가 겹치는 다른 VM 이 흐리지 않는다');
  for (const [what, rows, ips] of [
    ['그 주소를 가진 VM 이 둘', [g('v', BRIDGE), g('w', BRIDGE), s('b', '10.9.0.1')], { v: [BRIDGE, '10.9.0.1'], w: [BRIDGE, '10.9.0.1'] }], ['그 주소의 등록 줄이 둘', [g('v', BRIDGE), s('b', '10.9.0.1'), s('c', '10.9.0.1')], { v: [BRIDGE, '10.9.0.1'] }],
    ['주소마다 다른 등록 줄', [g('v', BRIDGE), s('b', '10.9.0.1'), s('c', '10.9.0.2')], { v: [BRIDGE, '10.9.0.1', '10.9.0.2'] }], ['한 주소는 유일하지만 다른 주소에서는 상대가 둘', [g('v', BRIDGE), s('b', '10.9.0.1'), s('c', '10.9.0.2'), s('d', '10.9.0.2')], { v: [BRIDGE, '10.9.0.1', '10.9.0.2'] }],
    ['다른 법인의 줄', [g('v', BRIDGE), s('b', '10.9.0.1', { corp: 'vc9' })], { v: [BRIDGE, '10.9.0.1'] }],
  ]) { assert.deepEqual(pairs(rows, ips), {}, what); assert.deepEqual(pairs([...rows].reverse(), ips), {}, `${what}(차례를 뒤집어도)`); }
  const one = (id) => (id === 'vcX' ? 'vc1' : id); assert.deepEqual(pairs([g('v', '10.9.0.1'), s('b', '10.9.0.1', { corp: 'vcX', exec: 'edge:e1' })], {}, one), both, '같은 vCenter 의 두 번호'); assert.deepEqual(pairs([g('v', '10.9.0.1'), s('b', '10.9.0.1', { corp: 'vc9', exec: 'edge:e1' })], {}, one), {});
});

test('② 한 법인의 두 엣지는 저마다의 망에서 같은 사설 주소를 쓴다 — 주소만으로는 짝이 아니고, 서버 이름까지 같으면(한 망의 두 엣지) 짝이다 · 중앙이 붙는 줄과는 예전대로 법인으로 잇는다', () => {
  const both = { v: 'b', b: 'v' }; const at = '10.9.0.1'; const E = (key, e, o = {}) => (key === 'v' ? g : s)(key, at, { exec: `edge:${e}`, ...o });
  assert.deepEqual(pairs([E('v', 'e1'), E('b', 'e4')]), {}, '다른 센터의 같은 주소'); assert.deepEqual(pairs([E('v', 'e1'), E('b', 'E1')]), both, '이름의 대소문자'); assert.deepEqual(pairs([E('v', 'e1'), s('b', at)]), both, '중앙이 붙는 줄');
  assert.deepEqual(pairs([E('v', 'e1', { name: 'SRV1' }), E('b', 'e4', { name: 'srv1.corp.example' })]), both, '이름까지 같다'); assert.deepEqual(pairs([E('v', 'e1', { name: '표시 이름', hostName: 'srv1' }), E('b', 'e4', { name: 'srv1' })]), both, '게스트가 답한 이름');
  assert.deepEqual(pairs([E('v', 'e1'), E('b', 'e1'), E('c', 'e4')]), both, '다른 엣지의 줄은 이 짝을 흐리지 않는다'); assert.deepEqual(pairs([E('v', 'e1', { name: 'x' }), E('b', 'e1', { name: 'y' }), E('c', 'e4', { name: 'x' })]), {}, '이름이 같은 다른 엣지의 줄까지 둘이면 모른다');
  for (const rows of [[E('v', 'e1', { name: 'x' }), E('b', 'e4', { name: 'x' }), E('c', 'e5', { name: 'x' })], [E('v', 'e1'), s('b', at), E('c', 'e4')]]) for (const list of [rows, [...rows].reverse()]) assert.deepEqual(pairs(list), {}, '상대가 둘이다');
  assert.deepEqual([pairs([E('v', 'e1'), E('b', 'e1', { corp: '' })]), pairs([E('v', 'e1'), E('b', 'e4', { corp: '' })])], [both, {}], '법인을 모르는 줄은 실행 위치로'); assert.deepEqual(pairs([E('v', 'e1', { name: 'x' }), E('b', 'e4', { name: 'x', corp: 'vc9' })]), {}, '다른 법인은 이름이 같아도 아니다');
  const more = { v: [BRIDGE, at] }; const v = (o) => g('v', BRIDGE, { exec: 'edge:e1', ...o }); assert.deepEqual([pairs([v({}), E('b', 'e4')], more), pairs([v({ name: 'x' }), E('b', 'e4', { name: 'x' })], more), pairs([v({}), E('b', 'e1')], more)], [{}, both, both], '나머지 주소로 찾을 때도 같다');
});

test('② 대상 목록에서 — 대표가 컨테이너 다리인 VM 과 그 등록 줄 · 두 번 등록한 vCenter 의 다른 번호를 법인으로 적은 등록 줄이 짝이다', async () => {
  await fresh(); snap([['vc1', 'vm-1', 'srv1', [BRIDGE, '10.9.1.1']], ['vc1', 'vm-2', 'srv2', [BRIDGE, '10.9.1.2']]]); const [a, b] = [bm('srv1', '10.9.1.1'), bm('other', '10.9.1.3')]; const rows = await listed();
  assert.deepEqual([twinOf(rows, 'vm:vc1:vm-1'), twinOf(rows, a), twinOf(rows, 'vm:vc1:vm-2'), twinOf(rows, b)], [a, 'vm:vc1:vm-1', '', '']);
  await fresh({ vc1: '', vcX: 'edge-1' }); const twice = (...ids) => snap(ids.map((v) => [v, 'vm-1', 'srv1', ['10.9.1.5'], 'I-1']), { vc1: 'U-1', vcX: 'U-1' }); twice('vc1', 'vcX'); const c = bm('srv1', '10.9.1.5', { vcenterId: 'vcX', agent: 'edge-1' }); assert.equal(twinOf(await listed(), 'vm:vc1:vm-1'), c);
  store.snapshot = { ...store.snapshot, vcenters: store.snapshot.vcenters.map((v) => ({ ...v, instanceUuid: `U-${v.id}` })) }; assert.equal(twinOf(await listed(), 'vm:vc1:vm-1'), '', '고유 번호가 다른 vCenter 는 다른 법인이다');
});

/* ═══ ③ 실제로 돌렸을 때 ═══ */

const A = '10.9.2.1'; const me = 'vm:vc1:vm-1';
/** 한 서버를 두 통로로 한 회차에 넣고 바꾼다 — SSH 가 접속을 연 뒤에 게스트를 놓아준다. after = 회차를 만든 뒤 VM 이 알려 온 주소들. @returns {Promise<{sv, seen, id, k}>} */
async function both(ips, { map, uuids, extraVms = [], moved = null, name = 'srv1', old = false, ...o } = {}) {
  await fresh(map); const list = (a) => snap([['vc1', 'vm-1', 'srv1', a, 'I-1'], ...extraVms], uuids); list(ips); const k = bm(name, A, o); const sv = { acc: { root: OLD }, log: [] }; const two = twoPaths(sv, !!o.agent);
  const id = await open([me, k]); if (old) db.run("UPDATE op_targets SET ref = json_remove(ref, '$.agent', '$.guess') WHERE op_id = ?", id);   // 앞 판이 만든 회차 — 짐작한 법인인지 적지 않았다
  const at = (p) => (o.agent ? Promise.all([p, B.edgeTurn(o.agent)]) : p);   // 엣지에서 도는 줄이면 그 엣지의 차례도 돌린다
  await at(precheck(id)); await plan(id); if (moved) list(moved); two.hold(); let done = false; const run = at(wave(id, { ackAttention: true })).finally(() => { done = true; });
  await Promise.race([two.held, run]); for (let i = 0; i < 60 && !done; i += 1) await new Promise((r) => { setTimeout(r, 5); }); two.go(); await run; return { sv, seen: two.seen, id, k };
}

test('③ 한 서버를 두 통로로 함께 바꾸지 않는다 — 변경 명령은 한 번이고, 바꿨다고 적은 줄의 원장 값이 서버의 실제 값이다', async () => {
  for (const [what, ips, o] of [
    ['주소를 안다(예전부터 막던 것)', [A], {}], ['VM 의 주소를 모른다', [], {}], ['대표 주소가 컨테이너 다리다', [BRIDGE, A], {}], ['대표 주소가 둘째 NIC 이다 · 이름은 다르다', ['192.168.50.1', A], { name: 'other-name' }],
    ['회차를 만든 뒤 등록 줄의 주소로 옮겼다', ['10.9.2.77'], { moved: [A], name: 'phys-1' }], ['같은 vCenter 의 다른 번호를 법인으로 적었다', [A], { map: { vc1: '', vcX: '' }, uuids: { vc1: 'U-1', vcX: 'U-1' }, extraVms: [['vcX', 'vm-1', 'srv1', [A], 'I-1']], vcenterId: 'vcX' }],
    ['등록 줄에 IP 대신 이름(DNS)을 적었다 · 줄 이름은 다르다', [A], { name: 'other-name', host: 'SRV1.corp.example' }], ['등록 줄에 법인을 적지 않아 엣지에서 다른 법인으로 짐작했다', [A], { map: { vc1: '', [FAR]: 'edge-1' }, vcenterId: '', agent: 'edge-1', name: 'phys-1' }],
    ['같은 줄 · 앞 판이 만든 회차라 짐작인지 적혀 있지 않다', [A], { map: { vc1: '', [FAR]: 'edge-1' }, vcenterId: '', agent: 'edge-1', name: 'phys-1', old: true }],
  ]) {
    const { sv, seen, id, k } = await both(ips, o); assert.equal(seen.length, 1, `${what}: 변경 명령 ${seen.join(' ')}`); const changed = [me, k].filter((x) => st(id, x)[0] === 'changed'); assert.equal(changed.length, 1, what);
    assert.equal(await val(changed[0], 'root'), sv.acc.root, `${what}: 원장의 값`); assert.notEqual(sv.acc.root, OLD); assert.equal(R._serverBusyForTest(), 0, `${what}: 잡은 서버를 모두 놓았다`);
  }
});

/* ═══ ④ 줄 서지 않는 것 ═══ */

test('④ 컨테이너를 돌리는 VM 들은 같은 172.17.0.1 을 가져도 함께 돈다 — 등록 줄 하나가 그 주소로 적혀 있으면 그 줄만 기다린다', async () => {
  await fresh(); const ids = Array.from({ length: 6 }, (_, i) => i + 1); snap(ids.map((i) => ['vc1', `vm-${i}`, `node${i}`, [`10.9.3.${i}`, BRIDGE]])); const odd = bm('bridge', BRIDGE); let now = 0; let peak = 0; let mixed = 0; let ssh = 0;
  for (const i of ids) B.servers.set(`10.9.3.${i}`, { acc: { root: OLD }, log: [] }); B.servers.set(BRIDGE, { acc: { root: OLD }, log: [] });
  const wrap = (kind) => { const base = B.chan(kind); return { ...base, async open(...a) { const r = await base.open(...a); if (!r.session) return r; if (kind === 'ssh') ssh += 1; else { now += 1; peak = Math.max(peak, now); } if (ssh && now) mixed += 1; const { close } = r.session; r.session.close = async () => { if (kind === 'ssh') ssh -= 1; else now -= 1; return close(); }; await new Promise((f) => { setTimeout(f, 10); }); return r; } }; };
  X._setChannelsForTest(() => ({ ssh: wrap('ssh'), guest: wrap('guest'), winrm: wrap('winrm'), idrac: wrap('idrac') })); const id = await open([...ids.map((i) => `vm:vc1:vm-${i}`), odd]); await precheck(id); assert.ok(peak >= 3, `동시에 연 게스트 접속 ${peak}`); assert.equal(mixed, 0, '그 줄이 어느 VM 의 것인지 모르므로 함께 돌지 않는다'); assert.equal(R._serverBusyForTest(), 0);
});

/* ═══ ⑤ 목록이 아직 없는 동안 ═══ */

test('⑤ 회차 뒤에 주소를 옮긴 VM — 같은 곳에서 도는 vCenter 의 목록이 아직 없으면 새 주소의 줄에도 적지 않고 말한다. 목록이 온 뒤 겹치지 않으면 재검증이 적고, 겹치면 까닭이 바뀐다', async () => {
  const Z = '10.9.4.2'; for (const [corp, other, ends] of [['vc1', '10.9.4.9', '적는다'], ['', Z, '적지 않는다']]) {
    await fresh({ vc1: '', vc2: '' }); snap([['vc1', 'vm-1', 'srv1', ['10.9.4.1']]]); const sv = { acc: { root: OLD }, log: [] }; for (const h of ['10.9.4.1', Z]) B.servers.set(h, sv); const id = await open([me]); await precheck(id); await plan(id);
    snap([['vc1', 'vm-1', 'srv1', [Z]]]); store.snapshot.vcenters.push({ id: 'vc2', status: 'pending' }); const key = bm('srv1', Z, { vcenterId: corp }); await wave(id, { ackAttention: true }); assert.deepEqual([st(id, me), stored(key)], [['changed', ''], OLD]); assert.match((await notes(id, me)).join(), /아직 확인하지 못해/);
    snap([['vc1', 'vm-1', 'srv1', [Z]], ['vc2', 'vm-9', 'clone', [other]]]); age(HOUR); await verify(id, { re: true }); assert.equal(stored(key), corp ? sv.acc.root : OLD, ends); const left = (await notes(id, me)).join(); if (corp) assert.equal(left, '', ends); else assert.match(left, /같은 서버인지 알 수 없어/, ends);
  }
});

test('⑤ 이 VM 의 지금 주소를 아직 모르면(그 vCenter 의 목록이 아직 없다 · 켜져 있는데 게스트가 주소를 알려 오지 않는다) 회차에 적힌 주소의 줄에도 적지 않는다 — 그 주소를 이어받은 다른 서버의 비밀번호다. 목록이 오면 재검증이 새 주소의 줄에 적는다', async () => {
  const [X1, Z] = ['10.9.5.1', '10.9.5.2']; const vms = (ips) => [['vc1', 'vm-1', 'srv1', ips], ['vc1', 'vm-9', 'etc', ['10.9.5.9']]];
  for (const [what, blind] of [['다시 켠 직후', () => { store.snapshot = { ...store.snapshot, initial: true, vms: [], vcenters: [{ id: 'vc1', status: 'pending' }] }; }], ['그 vCenter 만 아직', () => { store.snapshot = { ...store.snapshot, vms: [], vcenters: [{ id: 'vc1', status: 'pending' }] }; }], ['주소를 알려 오지 않는다', () => snap(vms([]))]]) for (const pw of [OLD, 'Other-Server-1!']) {
    await fresh(); snap(vms([X1])); const sv = { acc: { root: OLD }, log: [] }; B.servers.set(X1, sv); B.servers.set(Z, sv); const id = await open([me]); await precheck(id); await plan(id); const [heir, own] = [bm('phys-7', X1, { password: pw }), bm('srv1', Z)];
    blind(); await wave(id, { ackAttention: true }); assert.deepEqual([st(id, me), stored(heir), stored(own)], [['changed', ''], pw, OLD], what); assert.equal(await val(me, 'root'), sv.acc.root);
    if (pw === OLD) assert.match((await notes(id, me)).join(), what.startsWith('주소를') ? /지금 IP 주소를 알려 오지 않아 .*VMware Tools/ : /아직 확인하지 못해/, what); snap(vms([Z])); age(HOUR); await verify(id, { re: true }); assert.deepEqual([stored(heir), stored(own), await notes(id, me)], [pw, sv.acc.root, []], `${what} → 목록이 온 뒤`);
  }
});

test('⑤ 옮기지 않은 VM 은 예전과 같다 — 목록에 그 주소로 있거나, 꺼져 있거나, 목록에 없으면 회차에 적힌 주소의 줄에 적는다(기다릴 것이 없다) · 회차를 만들 때도 주소를 모르던 VM 은 찾을 자리가 없다', async () => {
  const at = '10.9.6.1'; const now = async () => (await T.movedVms())(me, at); await fresh(); const vm1 = (ips, o = {}) => { snap([['vc1', 'vm-1', 'srv1', ips], ['vc1', 'vm-9', 'etc', ['10.9.6.9']]]); Object.assign(store.snapshot.vms[0], o); };
  vm1([at]); assert.equal(await now(), null); vm1([BRIDGE, at]); assert.equal(await now(), null, '주소 가운데 하나다'); vm1([], { powerState: 'POWERED_OFF' }); assert.equal(await now(), null, '꺼져 있다'); snap([['vc1', 'vm-9', 'etc', ['10.9.6.9']]]); assert.equal(await now(), null, '목록에 없다');
  store.snapshot.vcenters.push({ id: 'vc2', status: 'pending' }); assert.equal(await now(), null, '다른 vCenter 를 기다리는 것은 이 VM 의 주소와 무관하다'); vm1([]); assert.deepEqual(await now(), { host: at, ips: [at], sameIp: '?', mute: true }); assert.equal((await T.movedVms())(me, ''), null, '적힌 주소가 없다');
  store.snapshot = { ...store.snapshot, vms: [], vcenters: [{ id: 'vc1', status: 'unreachable' }] }; assert.equal(await now(), null, '해 봤는데 닿지 않는 vCenter 는 기다리지 않는다');
  store.snapshot = { ...store.snapshot, vcenters: [{ id: 'vc1', status: 'pending' }] }; const up = process.uptime; process.uptime = () => 3_600; try { assert.equal(await now(), null, '기다림에도 끝이 있다'); } finally { process.uptime = up; }
});

/* ═══ ⑥ 같은 사설 주소를 쓰는 다른 법인 ═══ */

test('⑥ 법인 묶음이 다르게 적힌 등록 줄의 공통 비밀번호가 바꾸기 전의 값도 아니면 다른 서버다 — 시작을 막지 않고, 이 서버만의 비밀번호를 두지 않는다 · 값이 같으면(같은 서버일 수 있다) 줄만 두고 말한다', async () => {
  const DC = await import('../src/datacenter/store.js'); const KS = await import('../src/bmusage/onboard/keyStore.js'); for (const id of ['dca', 'dcb']) DC.ensureDatacenter({ id, name: id }); const raw = (key) => Reg.listBmServersRaw().find((s) => `bm:${s.id}` === key);
  const ready = async (now, o = {}) => {
    await fresh(); DC.setVcenterDatacenter('vc1', 'dca'); snap([['vc1', 'vm-1', 'srv1', [A]]]); const sv = { acc: { root: now }, log: [] }; B.servers.set(A, sv); const acc = KS.saveAccount({ name: `공통-${now.slice(5, 8)}-${o.splitShared ? 1 : 0}`, kind: 'os', corp: '', username: 'root', password: C[0] }, { by: 'a' }); assert.ok(acc.ok, acc.reason);
    const key = bm('pl-srv', A, { vcenterId: '', datacenterId: 'dcb', password: '' }); assert.equal(Reg.setBmServerCredRef(key.slice(3), acc.account.id).ok, true); const id = (await O.createOp({ campaign: '다른 법인', kind: 'os', method: 'random', candidates: C, pilotCount: 50, accounts: { root: true, linuxLogin: ['root'], loginSelf: true, extra: [] }, scope: { keys: [me] }, ...o }, { by: 'alice' })).id;
    await precheck(id); await plan(id); const told = await R.waveShared(await O.opRow(id), db.all('SELECT * FROM op_targets WHERE op_id = ?', id)); return { sv, key, id, acc: acc.account.id, told: [told.n, told.unsureN] };
  };
  for (const splitShared of [false, true]) {
    const { sv, key, id, acc, told } = await ready(C[1], { splitShared }); assert.deepEqual(told, [0, 0], '시작 전의 셈'); await wave(id, { ackAttention: true }); assert.deepEqual([st(id, me), raw(key).split ?? null, KS.accountById(acc).password, await notes(id, me)], [['changed', ''], null, C[0], []], `나누기 ${splitShared}`); assert.notEqual(sv.acc.root, C[1]);
  }
  { const { sv, id, told } = await ready(C[0]); assert.deepEqual(told, [1, 1]); await assert.rejects(R.startWave(id, { by: 'alice', ackAttention: true }), (e) => e.status === 409 && e.code === 'PW_SHARED'); assert.equal(sv.acc.root, C[0]); }
  { const { key, id } = await ready(C[0], { splitShared: true }); await wave(id, { ackAttention: true }); assert.deepEqual([st(id, me), raw(key).split?.password], [['changed', ''], C[0]]); assert.match((await notes(id, me)).join(), /같은 서버인지 알 수 없어/); }
});

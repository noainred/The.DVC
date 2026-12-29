import './_isolateConfig.js';
/**
 * pwrotateHunt3123t.test.js — v3.141: **원장의 값은 그 값이 확인된 서버에만 간다**(`records.js` 기록 번호).
 *   원장 · 시도 · 점검 기록의 열쇠는 등록 번호가 아니라 기록 번호다 — 등록 줄의 주소(물리 · iDRAC)나 vCenter(VM · ESXi)가 바뀌면 다른 서버이고, 되돌리면 앞 기록이 이어진다.
 *   번호가 다른 같은 서버(지웠다 다시 등록)는 합치지 않고 **읽기만** 한다: 값 후보 한 번 · 시도 횟수 합산 · 두 회차가 함께 잡지 않기 · '다른 등록에서 바뀜' 표지.
 * 등록부 · 대상 목록 · 수집기는 실제 코드를 돌리고, 서버만 가짜다(접속하지 않는다). 절대 시간 단언 없음. 무작위 순서는 `pwrotateIdModel3123.test.js`.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pwBox } from './_pwBox.js';
import { startFakeVcenter } from './_fakeVcenter.js';

const B = await pwBox('pwhunt3123t', { source: 'live' });
const { L, O, R, V, E, X, db, C, lin, put, reset, mk, st, pre, led, val, precheck, plan, wave } = B;
const T = await import('../src/pwrotate/targets.js');
const Rec = await import('../src/pwrotate/records.js');
const Cs = await import('../src/pwrotate/credsync.js');
const Reg = await import('../src/bmstor/registry.js');
const { store } = await import('../src/store.js');
const { sealAlways, openStrict } = await import('../src/pwrotate/vault.js');
const emptySnap = store.snapshot;
after(() => { X._setChannelsForTest(null); store.snapshot = emptySnap; try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });

/* ── 준비 ─────────────────────────────────────────────────────────────── */

const TABLES = db.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != 'meta'").map((r) => r.name);
const wr = (name, o) => fs.writeFileSync(path.join(B.tmp, name), JSON.stringify(o));
/** vCenter 등록부 — [번호, 주소] 의 목록(중앙이 직접 수집). */
const vcs = (...list) => wr('vcenters.json', { vcenters: list.map(([id, host]) => ({ id, name: id, host, collectMode: 'direct' })) });
const VM_ON = { guestOS: 'Rocky Linux 9 (64-bit)', powerState: 'POWERED_ON', toolsStatus: 'RUNNING', template: false };
/** 스냅샷 — list = [{ id: vCenter 번호, uuid?, from?(목록을 받아 온 주소), vms: [[moref, 이름, IP, 고유 번호?]] }] */
const snap = (...list) => {
  const next = { ...emptySnap, source: 'live', initial: false, generatedAt: new Date().toISOString(), hosts: [],
    vcenters: list.map((v) => ({ id: v.id, status: 'connected', ...(v.uuid ? { instanceUuid: v.uuid } : {}) })),
    vms: list.flatMap((v) => (v.vms || []).map(([moref, name, ip, iu]) => ({ ...VM_ON, id: `${v.id}:${moref}`, vcenterId: v.id, name, ipAddress: ip, ...(iu ? { instanceUuid: iu } : {}) }))) };
  Object.defineProperty(next, 'collectedFrom', { value: new Map(list.filter((v) => v.from).map((v) => [v.id, v.from])) });
  store.snapshot = next;
};
const HOME = 'https://10.1.0.1';
/** 처음으로 — 표 · 등록부 · 스냅샷 · 가짜 서버를 비우고, 실행 위치는 실제 규칙(`targets.execNow`)으로 정한다. */
async function fresh(settings = {}) {
  for (const t of TABLES) db.run(`DELETE FROM ${t}`);
  for (const b of Reg.listBmServers()) Reg.removeBmServer(b.id);
  await reset(settings); R._setExecNowForTest(); vcs(['vc1', HOME]); snap({ id: 'vc1', uuid: 'U-1' });
}
/** 등록부에 없는 줄(`lin` · `phys`)을 쓰는 시험의 처음 — 어디로 보낼지는 따지지 않는다(등록이 없는 서버에는 보내지 않는다 — 그 규칙은 `pwrotateRunner3124`). */
const loose = async (settings) => { await fresh(settings); R._setExecNowForTest(async () => () => null); };
const srv = (ip, acc, o = {}) => { const sv = { acc, log: [], ...o }; B.servers.set(ip, sv); return sv; };
/** 서버 등록부에 한 줄(번호를 주면 그 줄을 고친다). @returns {string} 등록 번호 */
const bm = (name, host, id = '', o = {}) => { const r = Reg.saveBmServer({ ...(id ? { id } : {}), name, host, os: 'linux', port: 22, username: 'root', password: 'pw', mounts: ['/'], ...o }); assert.ok(r.ok, r.reason); return Reg.listBmServers().find((b) => b.host === host && b.name === name).id; };
const extra = async (host, name, o = {}) => { await V.addExtra([{ host, name, kind: 'bm-linux', port: 22, ...o }]); return (await V.listExtra()).find((x) => x.host === host && x.name === name).id; };
const listed = async (kind = 'os') => (await T.loadTargets(kind)).rows;
const at = async (reg) => (await listed()).find((r) => r.reg === reg);
const seen = async (key) => (await V.targetsWithStatus('os')).rows.find((r) => r.key === key);
/** 한 회차로 그 줄들을 바꾸고 닫는다. @returns {Promise<string>} 회차 번호 */
async function change(rows, name = '작전', o = {}) {
  const { id } = await mk(name, rows, { pilotCount: 50, ...o }); await precheck(id); await plan(id); await wave(id, { ackAttention: true });
  for (const r of rows) assert.deepEqual(st(id, r.key), ['changed', ''], `${r.key} 준비`); await R.closeOp(id, {}); return id;
}
const recRow = (key) => db.get('SELECT * FROM recs WHERE key = ?', key);
/** 그 서버의 root 에 넣은 값의 차례(다른 계정의 시도는 뺀다). */
const roots = (sv) => sv.log.filter((l) => /:(?:su )?root\//.test(l));
const stale = (key, account = 'root') => db.get('SELECT why FROM ledger_stale WHERE key = ? AND account = ?', key, account)?.why ?? undefined;
const events = (key) => db.all('SELECT event FROM ledger_hist WHERE key = ? ORDER BY id', key).map((h) => h.event);
/** 원장 한 줄(현재 값 — 검증됨). */
const L1 = (key, account, cur, o = {}) => db.run('INSERT INTO ledger (key, account, name, ip, corp, kind, cur, plan, plan_op, phase, verified_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
  key, account, o.name || key, o.ip || '', o.corp || '', o.kind || 'bm-linux', cur ? sealAlways(cur) : null, o.plan ? sealAlways(o.plan) : null, o.plan ? o.planOp || 'op-x' : null, o.phase || (o.plan ? 'sent' : 'verified'), o.at ?? 1, o.at ?? 1);
const R1 = (key, reg, o = {}) => db.run('INSERT INTO recs (key, reg, host, vc_uuid, vc_addr, vm_uuid, spot, corp, place, name, port, at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
  key, reg, o.host || '', o.vcUuid || '', o.vcAddr || '', o.vmUuid || '', o.spot || '', o.corp || '', o.place || '', o.name || '', o.port || 0, o.at || 1);

/* ═══ 1. 규칙(순수) ═══ */

test('등록 번호가 같은 두 접속처 — 물리는 주소 · VM 은 vCenter 와 VM 의 고유 번호로 견주고, 모르는 칸으로는 다르다고 하지 않는다', () => {
  const both = (a, b, want, why) => { assert.equal(Rec.sameServer(a, b), want, why); assert.equal(Rec.sameServer(b, a), want, `${why}(거꾸로)`); };
  both({ host: '10.0.0.1' }, { host: '10.0.0.1' }, true, '주소가 같다'); both({ host: '10.0.0.1' }, { host: '10.0.0.2' }, false, '주소가 다르다'); both({ host: '10.0.0.1' }, { host: '' }, true, '주소를 모른다');
  // 등록 줄의 법인만 · 실행하는 곳만 고친 것은 같은 서버고, 둘 다 달라졌으면 다른 망의 같은 사설 주소다
  const H = { host: '10.0.0.1', corp: 'vcA', place: 'edge:a' }; both(H, { ...H, corp: 'vcB' }, true, '법인만 고쳤다'); both(H, { ...H, place: 'edge:b' }, true, '엣지를 교체했다'); both(H, { ...H, corp: 'vcB', place: 'edge:b' }, false, '법인과 실행하는 곳이 둘 다 다르다');
  both(H, { ...H, corp: 'vcB', place: '' }, true, '실행하는 곳을 모른다'); both(H, { ...H, corp: '', place: 'local' }, true, '법인을 모른다');
  const U = { vcUuid: 'u1', vcAddr: 'a:443', vmUuid: 'i1' };
  both(U, { ...U }, true, '다 같다'); both(U, { ...U, vcAddr: 'b:443' }, true, 'vCenter 의 주소를 옮겼다(고유 번호가 같다)'); both(U, { ...U, vcUuid: 'u2' }, false, '같은 주소의 다른 vCenter');
  both(U, { ...U, vmUuid: 'i2' }, false, '같은 vCenter 의 같은 번호가 다른 VM 이다'); both(U, { ...U, vmUuid: '' }, true, 'VM 의 고유 번호를 모른다');
  both({ ...U, vcUuid: '' }, U, true, '한쪽이 고유 번호를 모르면 주소로 — 같다'); both({ ...U, vcUuid: '', vcAddr: 'b:443' }, U, false, '주소로 — 다르다'); both({ vcUuid: '', vcAddr: '', vmUuid: 'i1' }, U, true, 'vCenter 를 모른다');
  assert.deepEqual([['local', 'local'], ['Edge:KR-1', 'edge:kr-1'], ['none', ''], ['', ''], [null, ''], ['push:x', '']].filter(([v, w]) => Rec.execKey(v) !== w), []);
  assert.deepEqual([['DB-1.corp.local', 'db-1'], [' db-1 ', 'db-1'], ['10.0.0.1', ''], ['fe80::1', ''], ['', ''], [null, ''], ['10', ''], ['3par-n1', '3par-n1']].filter(([v, w]) => Rec.nameKey(v) !== w), []);
  const at = (corp, place) => ({ corp, place }); const [L, A, Bz] = ['local', 'edge:a', 'edge:b'];
  assert.deepEqual([
    [at('a', L), at('b', L), true, '둘 다 중앙이 붙는다 — 법인 칸은 사람이 적은 글자다'], [at('a', A), at('b', A), false, '엣지 이름은 같아도 법인이 다르다'], [at('a', A), at('a', Bz), false, '한 법인의 두 엣지'], [at('a', L), at('a', A), true, '같은 법인 — 중앙과 엣지'],
    [at('', A), at('', A), true, '법인을 몰라도 같은 엣지'], [at('a', A), at('', A), true, '한쪽만 법인을 안다'], [at('', L), at('', A), false, '법인도 곳도 말하지 못한다'], [at('a', ''), at('a', ''), true, '같은 법인 — 곳을 모른다'], [at('a', ''), at('', ''), false, '아는 것이 없다'], [at('', ''), at('', ''), false, '둘 다 모른다'],
  ].filter(([a, b, w]) => Rec.samePlace(a, b) !== w || Rec.samePlace(b, a) !== w).map((x) => x[3]), []);
});

test('번호가 다른 두 기록이 같은 서버인가 — 통로 · 주소 · 포트와 이름이 같고 같은 법인이거나 같은 곳에서 실행할 때만(물리 · iDRAC) · VM 은 고유 번호와 vCenter', () => {
  const P = { spot: 'p\n10.0.0.1\n22', name: 'db-1.corp.local', corp: 'vc1', place: 'local' }; const V1 = { spot: 'v\ni1', vcUuid: 'u1', vcAddr: 'a:443', place: 'local' };
  const want = [
    [P, { ...P, name: 'DB-1' }, true, '이름의 표기만 다르다'], [P, { ...P, name: 'db-2' }, false, '주소를 물려받은 다른 서버'], [P, { ...P, name: '10.0.0.1' }, false, '한쪽만 이름을 안다'], [{ ...P, name: '10.0.0.1' }, { ...P, name: '' }, true, '둘 다 이름을 모른다'],
    [P, { ...P, spot: 'p\n10.0.0.1\n2222' }, false, '포트가 다르다'], [P, { ...P, spot: '' }, false, '자리를 모른다'], [{ ...P, spot: '' }, { ...P, spot: '' }, false, '둘 다 자리를 모른다'],
    [P, { ...P, corp: 'vc2', place: 'edge:e2' }, false, '다른 법인 · 다른 곳의 같은 사설 주소'], [P, { ...P, corp: '', place: 'edge:e2' }, false, '법인을 모르고 다른 곳에서 실행한다'], [P, { ...P, corp: 'vc2' }, true, '법인 칸은 다르지만 둘 다 중앙이 그 주소로 간다'], [{ ...P, place: 'edge:e2' }, { ...P, place: 'edge:e2', corp: 'vc2' }, false, '엣지 이름을 다른 법인으로 옮겨 썼다'], [{ ...P, place: 'edge:e2' }, { ...P, place: 'edge:e3' }, false, '한 법인의 두 엣지가 본 같은 사설 주소'],
    [V1, { ...V1, vcAddr: 'b:443', place: 'edge:e2' }, true, '같은 vCenter(고유 번호)의 같은 VM'], [V1, { ...V1, vcUuid: 'u2' }, false, '다른 vCenter 로 옮기거나 복제한 VM'],
    [V1, { ...V1, vcUuid: '' }, true, '고유 번호를 모르면 vCenter 주소와 실행 위치로'], [V1, { ...V1, vcUuid: '', place: 'edge:e2' }, false, '같은 주소라도 다른 곳에서 본 vCenter'], [V1, { ...V1, vcUuid: '', place: '' }, false, '실행한 곳을 모른다'], [{ ...V1, vcUuid: '', vcAddr: '' }, { ...V1, vcUuid: '', vcAddr: '' }, false, 'vCenter 를 모른다'],
  ];
  assert.deepEqual(want.filter(([a, b, w]) => Rec.isPeer(a, b) !== w || Rec.isPeer(b, a) !== w).map((x) => x[3]), []);
});

test('등록 번호 → 기록 번호 — 처음은 그대로 · 다른 서버가 되면 새 번호 · 되돌리면 앞 번호 · 여럿이면 가장 최근에 쓴 것 · 실제 등록이나 남의 기록과 겹치는 번호는 건너뛴다', () => {
  const recs = (...list) => { const byReg = new Map(); for (const r of list) byReg.set(r.reg, [...(byReg.get(r.reg) || []), r]); return { byReg, keys: new Set(list.map((r) => r.key)) }; };
  let asked = 0; const ask = (r, seat, regs = [], reg = 'bm:a') => { const { key, was } = Rec.recordIds(r, () => { asked += 1; return new Set(regs); })(reg, seat); return [key, was]; };
  const h = (key, host, o = {}) => ({ key, reg: 'bm:a', host, at: 1, ...o });
  assert.deepEqual(ask(recs(), { host: 'h1' }), ['bm:a', []]); assert.deepEqual(ask(recs(h('bm:a', 'h1')), { host: 'h1' }), ['bm:a', []]); assert.equal(asked, 0, '새 번호를 매기지 않을 때는 등록 목록을 묻지 않는다');
  assert.deepEqual(ask(recs(h('bm:a', 'h1')), { host: 'h2' }), ['bm:a~2', ['bm:a']]); assert.equal(asked, 1);
  const two = recs(h('bm:a', 'h1', { at: 9 }), h('bm:a~2', 'h2', { at: 2 }));
  assert.deepEqual([ask(two, { host: 'h1' }), ask(two, { host: 'h2' }), ask(two, { host: 'h3' })], [['bm:a', ['bm:a~2']], ['bm:a~2', ['bm:a']], ['bm:a~3', ['bm:a', 'bm:a~2']]]);
  assert.deepEqual(ask(recs(h('bm:a', 'h1')), { host: 'h2' }, ['bm:a', 'bm:a~2']), ['bm:a~3', ['bm:a']], '이름에 ~2 가 든 실제 등록이 있다');
  assert.deepEqual(ask(recs(h('bm:a', 'h1'), h('bm:a~2', 'h2')), { host: 'h9' }, ['bm:a~2'], 'bm:a~2'), ['bm:a~2~2', []], '그 번호가 이미 다른 등록의 기록이다');
  // 모르는 칸 때문에 둘 다 맞으면 — 마지막에 쓴 기록의 값이 최근 값이다
  const vm = (key, at, o = {}) => ({ key, reg: 'vm:v:1', vcUuid: '', vcAddr: 'a:443', vmUuid: '', at, ...o });
  const ids = (r, seat) => Rec.recordIds(r, () => new Set())('vm:v:1', seat);
  assert.deepEqual([ids(recs(vm('vm:v:1', 5), vm('vm:v:1~2', 7)), { vcUuid: '', vcAddr: 'a:443', vmUuid: '' }).key, ids(recs(vm('vm:v:1', 7), vm('vm:v:1~2', 5)), { vcUuid: '', vcAddr: 'a:443', vmUuid: '' }).key], ['vm:v:1~2', 'vm:v:1']);
  // 목록이 고유 번호를 모르면(REST 로만 받은 목록) 기록이 아는 것을 싣는다 — 접속한 자리에서 견주게. 받은 접속처는 바꾸지 않는다
  const seat = { vcUuid: '', vcAddr: 'a:443', vmUuid: '', spot: '' }; const known = ids(recs(vm('vm:v:1', 1, { vcUuid: 'u1', vmUuid: 'i1' })), seat);
  assert.deepEqual([known.seat.vcUuid, known.seat.vmUuid, seat.vcUuid], ['u1', 'i1', '']); const full = { vcUuid: 'u1', vcAddr: 'b:443', vmUuid: 'i1', spot: 'v\ni1' }; assert.equal(ids(recs(vm('vm:v:1', 1, { vcUuid: 'u1', vmUuid: 'i1' })), full).seat, full);
  assert.deepEqual(ids(recs(vm('vm:v:1', 1, { vmUuid: 'i1' })), { vcUuid: 'u1', vcAddr: 'a:443', vmUuid: '' }).seat, { vcUuid: 'u1', vcAddr: 'a:443', vmUuid: 'i1' }, '한 칸만 모른다'); assert.deepEqual(ids(recs(vm('vm:v:1', 1, { vcUuid: 'u1' })), { vcUuid: '', vcAddr: 'a:443', vmUuid: 'i1' }).seat, { vcUuid: 'u1', vcAddr: 'a:443', vmUuid: 'i1' }, '목록과 기록이 서로 다른 한 칸씩 안다');
});

test('접속처의 자리 — 물리는 주소와 SSH 포트(Windows 는 WinRM 포트가 설정값이라 보지 않는다) · iDRAC 은 주소와 https 포트 · 읽을 수 없는 주소는 자리가 없다', () => {
  const s = (key, host, o = {}) => T.seatOfReg(key, { host, ...o }); const L22 = { host: '10.0.0.1', spot: 'p\n10.0.0.1\n22' }; const W = { host: '10.0.0.1', spot: 'p\n10.0.0.1\n0' };
  assert.deepEqual([s('bm:a', '10.0.0.1', { family: 'linux' }), s('x:a', '10.0.0.1', { port: '22' }), s('bm:a', '10.0.0.1', { port: 5986, family: 'windows' }), s('bm:a', '10.0.0.1', { port: 22, family: 'windows' })], [L22, L22, W, W]); assert.notEqual(s('bm:a', '10.0.0.1', { port: 2222 }).spot, L22.spot);
  const I = { host: '10.0.0.1', spot: 'i\n10.0.0.1\n443' }; assert.deepEqual([s('idrac:a', '10.0.0.1'), s('idrac:a', 'https://10.0.0.1/'), s('idrac:a', 'https://10.0.0.1:8443').spot, s('idrac:a', ''), s('bm:a', '')], [I, I, 'i\n10.0.0.1\n8443', { host: '', spot: '' }, { host: '', spot: '' }]);
});

/** 등록 줄들로 대상 목록을 짠다(순수) — `moved` = 그 등록 번호가 전에는 다른 서버였다(기록이 있다). */
const compose = (kind, o, moved = {}) => { const byReg = new Map(Object.entries(moved).map(([reg, seat]) => [reg, [{ key: reg, reg, host: '', vcUuid: '', vcAddr: '', vmUuid: '', at: 1, ...seat }]])); return T.composeTargets({ kind, vcenters: [{ id: 'v', name: 'v', host: HOME }], recs: { byReg, keys: new Set(byReg.keys()) }, ...o }); };
const VM1 = (id, name, ip) => ({ ...VM_ON, id: `v:${id}`, vcenterId: 'v', name, ipAddress: ip });

test('새 기록 번호는 어느 등록부의 실제 번호와도 겹치지 않는다 — 이름에 ~2 가 든 등록이 있으면 건너뛴다', () => {
  const far = { host: '10.0.0.9', vcAddr: '10.9.9.9:443' }; const keys = (rows) => rows.map((r) => [r.reg, r.key]);
  assert.deepEqual(keys(compose('os', { vms: [VM1('vm-1', 'a', '10.0.1.1'), VM1('vm-1~2', 'b', '10.0.1.2')] }, { 'vm:v:vm-1': far })), [['vm:v:vm-1', 'vm:v:vm-1~3'], ['vm:v:vm-1~2', 'vm:v:vm-1~2']]);
  for (const [pre, k, field] of [['bm:', 'os', 'bm'], ['x:', 'os', 'extra'], ['idrac:', 'idrac', 'idrac']]) assert.deepEqual(keys(compose(k, { [field]: [{ id: 'a', name: 'a', host: '10.0.0.1', kind: 'bm-linux' }, { id: 'a~2', name: 'b', host: '10.0.0.2', kind: 'bm-linux' }] }, { [`${pre}a`]: far })), [[`${pre}a`, `${pre}a~3`], [`${pre}a~2`, `${pre}a~2`]], pre);
  assert.deepEqual(keys(compose('esxi', { hosts: [{ id: 'v:host-1', vcenterId: 'v', name: 'h1' }, { id: 'v:host-1~2', vcenterId: 'v', name: 'h2' }] }, { 'esxi:v:host-1': far })), [['esxi:v:host-1', 'esxi:v:host-1~3'], ['esxi:v:host-1~2', 'esxi:v:host-1~2']]);
});

test('사람이 한 종류 · LAPS 지정은 등록 줄에 붙는다 — 그 등록이 새 기록이 돼도 듣고, 겹쳐서 뺀 줄에 한 LAPS 지정도 남은 줄에 쓴다', () => {
  const old = { host: '10.0.0.9', vcAddr: '10.9.9.9:443' }; const marks = new Map([['vm:v:vm-1', { kind: 'windows', laps: 1 }], ['bm:a', { kind: 'windows', laps: 0 }], ['bm:c', { kind: null, laps: 1 }]]);
  const rows = compose('os', { vms: [VM1('vm-1', 'a', '10.0.1.1')], bm: [{ id: 'a', name: 'p', host: '10.0.0.1' }, { id: 'b', name: 'q', host: '10.0.0.2', vcenterId: 'v' }, { id: 'c', name: 'q', host: '10.0.0.2', vcenterId: 'v' }], marks }, { 'vm:v:vm-1': old, 'bm:a': old, 'bm:c': old });
  assert.deepEqual(rows.map((r) => [r.key, r.family, r.laps, r.dupOf || '']), [['vm:v:vm-1~2', 'windows', true, ''], ['bm:a~2', 'windows', false, ''], ['bm:b', 'linux', true, ''], ['bm:c~2', 'linux', true, 'bm:b']]);
});

/* ═══ 2. 기록의 저장 ═══ */

test('접속처를 적는다 — 고유 번호는 빈칸만 채우고 나머지는 지금 것 · 바뀌지 않은 줄은 쓰지 않는다 · 읽는 사이 다른 서버가 됐으면 409', async () => {
  await fresh(); const line = (o = {}) => ({ key: 'vm:v:1', reg: 'vm:v:1', name: 'a', corp: 'v', exec: 'edge:E1', port: 0, was: [], ...o, seat: { host: '', vcUuid: 'u1', vcAddr: 'a:443', vmUuid: 'i1', spot: 'v\ni1', ...o.seat } });
  const r = () => { const x = recRow('vm:v:1'); return [x.vc_uuid, x.vc_addr, x.vm_uuid, x.spot, x.corp, x.place, x.name]; };
  await Rec.saveRecs(db, [line({ seat: { vcUuid: '', vmUuid: '', spot: '' } })]); assert.deepEqual(r(), ['', 'a:443', '', '', 'v', 'edge:e1', 'a']);
  await Rec.saveRecs(db, [line()]); assert.deepEqual(r(), ['u1', 'a:443', 'i1', 'v\ni1', 'v', 'edge:e1', 'a'], '뒤에 알게 된 고유 번호를 채운다');
  await Rec.saveRecs(db, [line({ name: 'b', corp: 'w', exec: 'local', seat: { vcUuid: '', vmUuid: '', spot: '' } })]); assert.deepEqual(r(), ['u1', 'a:443', 'i1', 'v\ni1', 'w', 'local', 'b'], '이번에 못 읽은 고유 번호로 덮지 않는다');
  await Rec.saveRecs(db, [line({ seat: { vcAddr: 'b:443' } })]); assert.equal(recRow('vm:v:1').vc_addr, 'b:443', '고유 번호가 같으면 vCenter 가 주소를 옮긴 것이다');
  db.run("UPDATE recs SET at = 7 WHERE key = 'vm:v:1'"); await Rec.saveRecs(db, [line({ seat: { vcAddr: 'b:443' } })]); assert.equal(recRow('vm:v:1').at, 7, '같은 내용은 쓰지 않는다');
  await Rec.saveRecs(db, [line({ was: ['vm:v:1~2'], seat: { vcAddr: 'b:443' } })]); assert.ok(recRow('vm:v:1').at > 7, '같은 등록 번호의 기록이 여럿이면 쓸 때마다 시각을 적는다(가장 최근 것을 고르는 근거)');
  const before = db.all('SELECT * FROM recs ORDER BY key');
  for (const bad of [line({ seat: { vcUuid: 'u2' } }), line({ seat: { vmUuid: 'i2' } }), line({ reg: 'vm:v:9' })]) await assert.rejects(Rec.saveRecs(db, [bad]), (e) => e.status === 409 && e.code === 'targets-changed' && /대상 목록을 다시 읽은 뒤/.test(e.message));
  await Rec.saveRecs(db, [line({ key: 'vm:v:2', reg: 'vm:v:2', seat: { vcUuid: '', vcAddr: '', vmUuid: '', spot: '' } })]); assert.deepEqual(db.all('SELECT * FROM recs ORDER BY key'), before, '접속처를 모르는 줄은 적지 않는다');
});

test('기록 읽기 — 종류마다 제 것만 · 5,000줄이 넘어도 다 읽는다 / 같은 서버의 다른 번호 · 같은 등록 번호의 다른 기록을 색인으로 찾는다', async () => {
  await fresh(); db.tx(() => { for (let i = 0; i < 5003; i += 1) R1(`vm:v:${i}`, `vm:v:${i}`, { vmUuid: `i${i}`, vcUuid: 'u1', spot: `v\ni${i}`, place: 'local' }); });
  R1('bm:a', 'bm:a', { host: '10.0.0.1', spot: 'p\n10.0.0.1\n22', name: 'db-1', place: 'local' }); R1('bm:a~2', 'bm:a', { host: '10.0.0.2' }); R1('x:b', 'x:b', { host: '10.0.0.1', spot: 'p\n10.0.0.1\n22', name: 'db-1', place: 'local' }); R1('idrac:c', 'idrac:c', { host: '10.0.0.1' }); R1('esxi:v:h', 'esxi:v:h', { vcUuid: 'u1' });
  const all = await Rec.loadRecs(db, 'os'); assert.deepEqual([all.keys.size, all.byReg.get('bm:a').map((r) => r.key), all.byReg.get('vm:v:5002').length, all.keys.has('idrac:c'), all.keys.has('esxi:v:h')], [5006, ['bm:a', 'bm:a~2'], 1, false, false]);
  assert.deepEqual([[...(await Rec.loadRecs(db, 'esxi')).keys], [...(await Rec.loadRecs(db, 'idrac')).keys]], [['esxi:v:h'], ['idrac:c']]);
  assert.deepEqual([Rec.peersOf(db, 'bm:a'), Rec.peersOf(db, 'x:b'), Rec.peersOf(db, 'bm:a~2'), Rec.peersOf(db, 'vm:v:1'), Rec.peersOf(db, '없음')], [['x:b'], ['bm:a'], [], [], []]);
  assert.deepEqual([Rec.kinOf(db, 'bm:a').sort(), Rec.kinOf(db, 'bm:a~2'), Rec.kinOf(db, 'x:b'), Rec.kinOf(db, 'vm:v:1')], [['bm:a~2', 'x:b'], ['bm:a'], ['bm:a'], []]);
  assert.deepEqual([...Rec.kinIn(db, "SELECT key FROM recs WHERE key IN ('bm:a','x:b')")].map(([k, l]) => [k, l.sort()]).sort(), [['bm:a', ['bm:a~2', 'x:b']], ['x:b', ['bm:a']]]);
  assert.deepEqual([Rec.isServerOf(db, 'bm:a', { host: '10.0.0.1' }), Rec.isServerOf(db, 'bm:a', { host: '10.0.0.2' }), Rec.isServerOf(db, '없음', { host: '10.0.0.2' })], [true, false, true]);
  for (const by of ['spot', 'reg']) { const p = db.all(`EXPLAIN QUERY PLAN SELECT a.key AS a, b.key AS b FROM recs a JOIN recs b ON b.${by} = a.${by} AND b.${by} != '' AND b.key != a.key WHERE a.key IN (SELECT 'bm:a')`).map((x) => x.detail).join(' / '); assert.ok(/SEARCH a /.test(p) && /SEARCH b USING .*idx_recs_/.test(p), `${by}: ${p}`); }
});

/* ═══ 3. 등록부를 고치면 ═══ */

test('등록 줄을 다른 서버의 주소로 고치면 새 기록이다 — 앞 서버의 비밀번호가 가지 않고 ‘접속처가 바뀜’ 을 알린다 · 주소를 되돌리면 앞 기록이 이어진다', async () => {
  await fresh(); const a = srv('10.62.1.1', { root: C[0] }); const b = srv('10.62.1.2', { root: C[1] }); const id = bm('db-1', '10.62.1.1'); const key = `bm:${id}`;
  await change([await at(key)], '작전1'); const first = a.acc.root; assert.equal(await val(key, 'root'), first);
  bm('db-2', '10.62.1.2', id); const r = await at(key); assert.deepEqual([r.key, r.reg, r.was, r.ip], [`${key}~2`, key, [key], '10.62.1.2']);
  const v = await seen(`${key}~2`); assert.deepEqual([v.moved, v.ledger, v.last], [true, null, null]);
  const { id: o } = await mk('작전2', [r]); await precheck(o); assert.deepEqual([pre(o, r.key), roots(b)], [['pending', ''], ['ssh:root/1', 'ssh:root/2']], '사람이 넣은 후보만 차례로'); await plan(o); await wave(o); await R.closeOp(o, {});
  assert.deepEqual([await val(key, 'root'), await val(`${key}~2`, 'root'), (await seen(`${key}~2`)).moved], [first, b.acc.root, undefined], '두 서버의 기록이 따로 남고, 제 기록이 생기면 알림은 거둔다');
  bm('db-1', '10.62.1.1', id); a.log.length = 0; const back = await at(key); assert.deepEqual([back.key, back.was], [key, [`${key}~2`]]);
  await change([back], '작전3'); assert.deepEqual([a.log[0], led(key, 'root').phase], ['ssh:root/?', 'verified'], '앞 기록이 아는 값으로 곧바로 들어간다');
});

test('포트 · 이름 · 법인 · 엣지만 고친 줄은 같은 서버다 — 원장이 이어지고 아는 값으로 들어간다', async () => {
  await fresh(); vcs(['vc1', HOME], ['vc2', 'https://10.2.0.1']); const a = srv('10.62.2.1', { root: C[0] }); const id = bm('web-1', '10.62.2.1'); await change([await at(`bm:${id}`)]);
  bm('web-new', '10.62.2.1', id, { port: 2222, vcenterId: 'vc2' }); const r = await at(`bm:${id}`); assert.deepEqual([r.key, r.was, r.port], [`bm:${id}`, [], 2222]);
  a.log.length = 0; const { id: o } = await mk('작전2', [r]); await precheck(o); assert.deepEqual([pre(o, r.key), a.log], [['pending', ''], ['ssh:root/?']]);
});

test('지웠다 다시 등록한 서버(번호가 다르다) — 앞 기록의 값을 후보로 한 번 먼저 넣고, 바꾸면 앞 줄에 ‘다른 등록에서 바뀜’ 표지를 남긴다 · 이름이 다르면 주소를 물려받은 서버로 본다', async () => {
  await fresh(); const a = srv('10.62.3.1', { root: C[0] }); const x = await extra('10.62.3.1', 'api-1'); await change([await at(`x:${x}`)]); const first = a.acc.root;
  await V.removeExtra(x); const id = bm('api-1', '10.62.3.1'); const r = await at(`bm:${id}`); assert.deepEqual([r.key, r.was, (await seen(r.key)).ledger], [`bm:${id}`, [], null], '번호가 다르면 합치지 않는다 — 기록은 새로 시작한다');
  a.log.length = 0; const { id: o } = await mk('작전2', [r]); await precheck(o); assert.deepEqual([pre(o, r.key), a.log], [['pending', ''], ['ssh:root/?']], '앞 기록의 값이 맨 앞');
  await plan(o); await wave(o); assert.deepEqual([await val(`x:${x}`, 'root'), stale(`x:${x}`), events(`x:${x}`).at(-1), await val(r.key, 'root'), stale(r.key)], [first, 'elsewhere', 'cur-elsewhere', a.acc.root, undefined]);
  await R.closeOp(o, {}); Reg.removeBmServer(id); const y = bm('other', '10.62.3.1'); a.log.length = 0; const { id: p } = await mk('작전3', [await at(`bm:${y}`)]); await precheck(p); assert.ok(!a.log.some((l) => l.includes('?')), '이름이 다른 서버에는 앞 서버의 값을 넣지 않는다');
});

test('vCenter 등록을 다른 vCenter 로 고치면 같은 번호의 VM 은 다른 서버다 — 고유 번호로 · 모르면 목록을 받아 온 주소로(포트까지) · 되돌리면 앞 기록', async () => {
  await fresh(); const V1 = [['vm-1', 'a1', '10.62.4.1', 'I-1']]; const V2 = [['vm-1', 'b1', '10.62.4.2', 'I-2']]; const key = 'vm:vc1:vm-1'; const keyNow = async () => (await at(key)).key;
  const a = srv('10.62.4.1', { root: C[0] }); const b = srv('10.62.4.2', { root: C[1] });
  snap({ id: 'vc1', uuid: 'U-1', from: HOME, vms: V1 }); await change([await at(key)], '작전1'); assert.equal(await val(key, 'root'), a.acc.root);
  // 등록을 고친 직후 — 목록은 아직 앞 vCenter 의 것이다(다음 수집이 성공할 때까지)
  vcs(['vc1', 'https://10.9.0.1:8443']); assert.equal(await keyNow(), key, '목록에 있는 VM 은 앞 vCenter 의 그 VM 이다');
  const { id: o } = await mk('작전2', [await at(key)]); await precheck(o); assert.deepEqual(pre(o, key), ['unreachable', 'other-server'], '지금 접속하면 다른 vCenter 다 — 보내지 않는다'); assert.deepEqual([recRow(key).vc_uuid, recRow(key).vc_addr], ['u-1', '10.1.0.1:443'], '새 주소를 앞 vCenter 의 기록에 섞지 않는다'); await R.closeOp(o, {});
  // 새 vCenter 에서 받아 온 목록
  for (const [why, uuid, iu] of [['고유 번호를 안다', 'U-2', 'I-2'], ['고유 번호를 모른다(REST 목록)', '', '']]) { snap({ id: 'vc1', uuid, from: 'https://10.9.0.1:8443', vms: [['vm-1', 'b1', '10.62.4.2', iu]] }); assert.equal(await keyNow(), `${key}~2`, why); }
  snap({ id: 'vc1', uuid: 'U-2', from: 'https://10.9.0.1:8443', vms: V2 }); b.log.length = 0; const o3 = await mk('작전3', [await at(key)]); await precheck(o3.id); assert.deepEqual([pre(o3.id, `${key}~2`), roots(b)], [['pending', ''], ['guest:root/1', 'guest:root/2']], '앞 VM 의 비밀번호를 넣지 않는다'); await plan(o3.id); await wave(o3.id); await R.closeOp(o3.id, {});
  // 같은 중계 주소에 포트만 다른 또 하나의 vCenter — 고유 번호를 모르는 목록이어도 다른 서버다
  vcs(['vc1', 'https://10.9.0.1:9443']); snap({ id: 'vc1', from: 'https://10.9.0.1:9443', vms: [['vm-1', 'c1', '10.62.4.3', '']] }); assert.equal(await keyNow(), `${key}~3`);
  vcs(['vc1', HOME]); snap({ id: 'vc1', from: HOME, vms: [['vm-1', 'a1', '10.62.4.1', '']] }); const back = await at(key); assert.deepEqual([back.key, back.seat.vcUuid, back.seat.vmUuid], [key, 'u-1', 'i-1'], '되돌리면 앞 기록 — 목록이 모르는 고유 번호는 기록의 것을 싣는다');
});

test('vCenter 를 두 번호로 등록해 둔 곳에서 하나를 다른 vCenter 로 고쳐도 — 남의 원장을 가져가지 않는다(반증 YB-1 의 순서)', async () => {
  await fresh(); vcs(['vcA', HOME], ['vcB', HOME]); const vm = (n, ip, iu) => [['vm-1', n, ip, iu]];
  const a = srv('10.62.5.1', { root: C[0] }); srv('10.62.5.2', { root: C[3] });
  snap({ id: 'vcA', uuid: 'U-1', from: HOME, vms: vm('a1', '10.62.5.1', 'I-1') }, { id: 'vcB', uuid: 'U-1', from: HOME, vms: vm('a1', '10.62.5.1', 'I-1') });
  const rows = await listed(); assert.deepEqual(rows.map((r) => [r.key, r.noChannel]), [['vm:vcA:vm-1', ''], ['vm:vcB:vm-1', 'duplicate-address']]); await change([rows[0]]);
  vcs(['vcA', HOME], ['vcB', 'https://10.2.0.1']); snap({ id: 'vcA', uuid: 'U-1', from: HOME, vms: vm('a1', '10.62.5.1', 'I-1') }, { id: 'vcB', uuid: 'U-2', from: 'https://10.2.0.1', vms: vm('z1', '10.62.5.2', 'I-9') });
  const after1 = await V.targetsWithStatus('os'); const b = after1.rows.find((r) => r.corp === 'vcB'); assert.deepEqual([b.channel, b.ledger, after1.rows.find((r) => r.corp === 'vcA').ledger?.phase], ['guest', null, 'verified']);
  const z = B.servers.get('10.62.5.2'); z.log.length = 0; const { id } = await mk('작전2', [(await listed()).find((r) => r.corp === 'vcB')]); await precheck(id); assert.ok(!z.log.some((l) => l.includes('?')), a.acc.root);
});

test('두 vCenter 등록이 같은 vCenter 인가 — 목록을 **받아 온** 주소(포트까지)로 본다: 포트만 다르면 다른 vCenter · 등록 주소를 고친 직후에는 앞 vCenter 다', async () => {
  await fresh(); const vm = [['vm-1', 'a1', '10.62.45.1', '']]; const left = async (list) => { snap(...list.map(([id, from]) => ({ id, from, vms: vm }))); return (await listed()).map((r) => [r.corp, r.noChannel]); }; const both = [['vcA', ''], ['vcB', '']]; const one = [['vcA', ''], ['vcB', 'duplicate-address']];
  vcs(['vcA', 'https://10.9.0.1:8443'], ['vcB', 'https://10.9.0.1:9443']); assert.deepEqual(await left([['vcA', 'https://10.9.0.1:8443'], ['vcB', 'https://10.9.0.1:9443']]), both, '한 중계 주소 뒤의 두 vCenter');
  vcs(['vcA', HOME], ['vcB', HOME]); assert.deepEqual([await left([['vcA', HOME], ['vcB', HOME]]), await left([['vcA', HOME], ['vcB', 'https://10.2.0.1']])], [one, both], 'vcB 의 목록은 아직 다른 vCenter 의 것이다');
  vcs(['vcA', HOME], ['vcB', 'https://10.2.0.1']); assert.deepEqual(await left([['vcA', HOME], ['vcB', HOME]]), one, '등록은 고쳤지만 목록은 아직 같은 vCenter 의 것이다');
});

test('iDRAC 도 같다 — 등록의 주소를 다른 장비로 고치면 새 기록 · 표기(https · 기본 포트 · 대소문자)만 바뀐 것은 같은 장비', async () => {
  const I = await import('../src/idrac/registry.js'); await fresh(); const add = I.addServer({ id: 'ir-1', name: 'ir-1', host: 'https://10.62.6.1', username: 'root', password: 'pw', vcenterId: 'vc1' }); assert.ok(add.ok !== false, add.reason);
  const row = async () => (await listed('idrac')).find((r) => r.reg === 'idrac:ir-1'); const r = await row(); assert.equal(r.key, 'idrac:ir-1'); await Rec.saveRecs(db, [r]);
  for (const [host, want] of [['10.62.6.1', 'idrac:ir-1'], ['https://10.62.6.1:443/', 'idrac:ir-1'], ['https://10.62.6.1:8443', 'idrac:ir-1'], ['https://10.62.6.2', 'idrac:ir-1~2']]) { I.updateServer('ir-1', { host, password: 'pw' }); assert.equal((await row()).key, want, host); }
  // 회차가 묻는 '지금 담당' 도 등록 번호로 찾는다 — 기록 번호(~2)로 찾으면 등록부에 없는 번호라, 회차를 만들 때의 법인으로 보낸다
  vcs(['vc1', HOME], ['vcE', 'https://10.3.0.1']); (await import('../src/central/inventory.js')).setInventoryOwner?.('vcE', ''); wr('vcenters.json', { vcenters: [{ id: 'vc1', name: 'vc1', host: HOME, collectMode: 'direct' }, { id: 'vcE', name: 'vcE', host: 'https://10.3.0.1', collectMode: 'site' }] });
  I.updateServer('ir-1', { host: 'https://10.62.6.2', password: 'pw', vcenterId: 'vcE' }); const ask = (await T.execNow('idrac')); const ref = { reg: 'idrac:ir-1', host: 'https://10.62.6.2', agent: '', vcenterId: 'vc1' };
  assert.notEqual(ask({ key: 'idrac:ir-1~2', corp: 'vc1', ref }).exec, 'local', '지금 등록은 엣지가 수집하는 법인이다'); const gone = { key: 'idrac:ir-1~2', corp: 'vc1', exec: 'local', ref: { ...ref, reg: 'idrac:gone' } }; assert.deepEqual([ask(gone), ask(gone, 'settle').exec], [{ exec: 'none', reason: 'reg-gone' }, 'local'], '등록이 없으면 보내지 않고, 보낸 값의 결과를 확정할 때만 보낸 곳으로');
  I.removeServer('ir-1');
});

/* ═══ 4. 수집기가 기억하는 주소 ═══ */

test('수집기 — 지금 싣는 목록을 **받아 온 주소**를 안다: 등록 주소를 고친 뒤 새 주소에서 성공할 때까지 앞 주소다(실패 · 점검중에도) · 응답에는 실리지 않는다', async () => {
  const was = process.env.SSRF_ALLOW_LOOPBACK; process.env.SSRF_ALLOW_LOOPBACK = 'true'; await fresh(); const one = await startFakeVcenter({ tag: 'one' }); const two = await startFakeVcenter({ tag: 'two' });
  const set = (host, o = {}) => wr('vcenters.json', { vcenters: [{ id: 'vcS', name: 'vcS', host, username: 'u', password: 'p', collectMode: 'direct', ...o }] }); const poll = async () => { await store.refresh({ force: true, collectAll: true }); return [store.snapshot.collectedFrom.get('vcS'), store.snapshot.vms.map((v) => v.name).sort()[0]]; };
  try {
    set(one.host); assert.deepEqual(await poll(), [one.host, 'vm-one-1']);
    set('https://127.0.0.1:1'); assert.deepEqual(await poll(), [one.host, 'vm-one-1'], '새 주소로 수집하지 못했다 — 목록도 주소도 앞의 것'); assert.equal(store.snapshot.vcenters[0].status, 'unreachable');
    assert.deepEqual(await poll(), [one.host, 'vm-one-1'], '이어서 실패해도');
    set('https://127.0.0.1:1', { maintenance: true }); assert.deepEqual(await poll(), [one.host, 'vm-one-1'], '점검중으로 돌려도');
    assert.equal((await at('vm:vcS:vm-1')).seat.vcAddr, `127.0.0.1:${one.port}`, '대상 목록의 접속처');
    set(two.host); assert.deepEqual(await poll(), [two.host, 'vm-two-1']); assert.ok(!JSON.stringify(store.snapshot).includes(two.host), '주소는 응답 · 저장에 실리지 않는다');
  } finally { await one.close(); await two.close(); store.vcCache.clear(); store.vcLast.clear(); if (was === undefined) delete process.env.SSRF_ALLOW_LOOPBACK; else process.env.SSRF_ALLOW_LOOPBACK = was; }
});

/* ═══ 5. 회차 — 어느 서버인지 모르면 보내지 않는다 ═══ */

test('회차에 적힌 접속처가 그 기록의 서버가 아니면(앞 판의 회차) 점검 · 변경 · 검증 · 재검증 어디에서도 보내지 않는다', async () => {
  await loose(); const mkOne = async (n) => { const x = lin(n, { key: `bm:${n}`, reg: `bm:${n}`, kind: 'bm-linux', channel: 'ssh', port: 22 }); x.seat = T.seatOfReg(x.key, { host: x.ip, port: 22, family: 'linux' }); const sv = put(x, { acc: { root: C[0] }, log: [] }); const { id } = await mk(`작전-${n}`, [x]); return { x, sv, id, off: () => db.run("UPDATE recs SET host = '10.99.9.9' WHERE key = ?", x.key) }; };
  const a = await mkOne('t51'); a.off(); await precheck(a.id); assert.deepEqual([pre(a.id, a.x), a.sv.log], [['unreachable', 'other-server'], []]);
  const b = await mkOne('t52'); await precheck(b.id); await plan(b.id); b.off(); b.sv.log.length = 0; await wave(b.id); assert.deepEqual([st(b.id, b.x), b.sv.log, led(b.x, 'root').phase], [['unreachable', 'other-server'], [], 'planned']);
  const c = await mkOne('t53'); await precheck(c.id); await plan(c.id); c.sv.change = () => { c.sv.down = true; return 'lost'; }; await wave(c.id); assert.equal(st(c.id, c.x)[0], 'sent'); c.sv.down = false; c.off(); c.sv.log.length = 0; await B.verify(c.id); assert.deepEqual([st(c.id, c.x)[0], c.sv.log], ['sent', []]); assert.match((await O.opRow(c.id)).note, /등록이 다른 서버로 바뀐 서버는 확인하지 않았습니다/);
  const d = await mkOne('t54'); await precheck(d.id); await plan(d.id); await wave(d.id); d.off(); d.sv.log.length = 0; await B.verify(d.id, { re: true }); assert.deepEqual([st(d.id, d.x)[0], d.sv.log], ['changed', []]); assert.match(db.get('SELECT detail FROM op_targets WHERE op_id = ?', d.id).detail, /재검증하지 못함\(이 번호의 등록이 다른 서버로 바뀜\)/);
  assert.equal(R.verifiable ? (await R.verifiable(await O.opRow(c.id))).ready : 1, 1, '상태는 그대로다 — 사람이 정리한다');
});

test('회차를 만든 뒤 vCenter 등록을 다른 곳으로 고치면 그 VM 에는 어느 모드에서도 보내지 않는다 — 되돌리면 다시 된다 · 옛 회차(적힌 접속처 없음)는 기록이 아는 것으로', async () => {
  await fresh(); const key = 'vm:vc1:vm-7'; const a = srv('10.62.7.1', { root: C[0] }); const same = () => snap({ id: 'vc1', from: HOME, vms: [['vm-7', 'v7', '10.62.7.1', '']] }); same();   // 고유 번호를 모르는 목록 — 접속한 자리에서도 가려내지 못한다
  const { id } = await mk('작전', [await at(key)]); vcs(['vc1', 'https://10.9.0.1']); await precheck(id); assert.deepEqual([pre(id, key), a.log], [['unreachable', 'other-server'], []]); assert.match((await O.opRow(id)).note, /실행할 곳을 정할 수 없는 서버 1대에는 보내지 않았습니다\(이 회차를 만든 뒤 등록이 다른 서버를 가리키게 됨\)/);
  vcs(['vc1', HOME]); await precheck(id); assert.deepEqual(pre(id, key), ['pending', '']); await plan(id); vcs(['vc1', 'https://10.9.0.1']); a.log.length = 0; await assert.rejects(wave(id), (e) => e.code === 'no-exec'); assert.deepEqual(a.log, []);
  vcs(['vc1', HOME]); await R.retryTargets(id, [key]).catch(() => {}); await precheck(id).catch(() => {}); await wave(id); assert.deepEqual(st(id, key), ['changed', '']);
  vcs(['vc1', 'https://10.9.0.1']); a.log.length = 0; await B.verify(id, { re: true }); assert.deepEqual([st(id, key)[0], a.log], ['changed', []]);
  const now = await T.execNow('os'); const t = (ref) => now({ key, corp: 'vc1', ref }); assert.deepEqual([t({}), t({ vcAddr: '10.1.0.1:443' }), t({ vcAddr: '10.9.0.1:443' })].map((x) => x.reason), ['other-server', 'other-server', ''], '적힌 접속처가 없으면 원장의 기록이 아는 것으로 견준다');
  assert.equal(now({ key: 'vm:vc1:vm-99', corp: 'vc1', ref: {} }).reason, '', '기록도 모르면 예전 그대로다');
  assert.equal((await T.execNow('esxi'))({ key: 'esxi:', corp: 'vc1' }).exec, 'local', 'AD 찾기가 묻는 꼴(회차 없음)');
  // 고유 번호를 아는 vCenter — 주소를 옮겼을 뿐이면(새 주소에서 받아 온 목록의 고유 번호가 같다) 간다
  snap({ id: 'vc1', uuid: 'U-1', from: 'https://10.9.0.1' }); const known = await T.execNow('os'); assert.deepEqual([known({ key, corp: 'vc1', ref: { vcUuid: 'u-1', vcAddr: '10.1.0.1:443' } }).reason, known({ key, corp: 'vc1', ref: { vcUuid: 'u-9', vcAddr: '10.9.0.1:443' } }).reason], ['', 'other-server']);
  snap({ id: 'vc1', uuid: 'U-1', from: HOME }); assert.equal((await T.execNow('os'))({ key, corp: 'vc1', ref: { vcUuid: 'u-1', vcAddr: '10.1.0.1:443' } }).reason, 'other-server', '새 주소에서 받아 온 목록이 아직 없다 — 앞 vCenter 의 고유 번호로 맞다고 하지 않는다');
});

test('재검증 — 같은 서버의 다른 등록 · 통로에서 바뀐 것을 아는 줄에는 옛 값을 넣지 않는다: 거부를 쌓지 않고 ‘확인 필요’ 로 만들지도 않는다 · 되풀이하지 않는다', async () => {
  await loose({ reverifyHours: 1 }); const x = lin('t61', { key: 'bm:t61', kind: 'bm-linux', channel: 'ssh', port: 22 }); const sv = put(x, { acc: { root: C[0] }, log: [] }); const { id } = await mk('작전', [x]); await precheck(id); await plan(id); await wave(id);
  db.run("INSERT INTO ledger_stale (key, account, ts, why) VALUES (?,'root',1,'elsewhere')", x.key); sv.acc.root = 'Other#Path-1'; sv.log.length = 0;
  db.run("UPDATE ops SET cfg = json_set(cfg, '$.reverifyAt', 1) WHERE id = ?", id); const again = await B.verify(id, { re: true, auto: true }); assert.equal(again.started, 1); assert.deepEqual([st(id, x), sv.log, stale(x.key)], [['changed', ''], [], 'elsewhere']);
  const t = db.get('SELECT re_at, detail FROM op_targets WHERE op_id = ?', id); assert.ok(t.re_at > 0); assert.match(t.detail, /재검증하지 못함\(같은 서버의 다른 등록이나 통로에서 다른 비밀번호가 확인됨\)/);
  assert.match((await O.opRow(id)).note, /다른 등록이나 통로에서 다른 비밀번호가 확인된 서버는 재검증하지 않았습니다/); assert.ok((await O.opRow(id)).cfg.reverifiedAt > 0, '예약이 끝났다');
  db.run('UPDATE ledger_stale SET why = NULL'); await B.verify(id, { re: true }); assert.deepEqual([st(id, x), sv.log], [['check', 'verify-reject'], ['ssh:root/?']], '까닭이 거부인 표지(다른 등록에서 바뀐 것이 아니다)면 예전 그대로 넣어 본다');
});

/* ═══ 6. 같은 서버의 다른 번호 · 다른 통로 ═══ */

/** 물리 줄 하나 — 접속처까지 실제와 같은 꼴. */
const phys = (key, ip, o = {}) => { const x = lin(key.slice(key.indexOf(':') + 1), { key, reg: key, was: [], kind: 'bm-linux', channel: 'ssh', port: 22, ip, ...o }); return { ...x, seat: T.seatOfReg(key, { host: ip, port: x.port, family: 'linux' }) }; };

test('다른 번호의 값은 이 기록에 쓸 현재 값이 없거나 옛 값일 때만 — 검증된 것 가운데 가장 최근 하나 · 예정이 걸렸거나 표지가 있는 값은 아니다', async () => {
  await loose(); const ask = (o = {}) => L.peerValue('bm:me', o.account || 'root', o.family || 'linux', o.peers || ['x:1', 'x:2']); const none = () => db.run('DELETE FROM ledger');
  L1('x:1', 'root', 'OLD', { at: 5 }); L1('x:2', 'root', 'NEW', { at: 9 }); L1('x:2', 'Admin', 'ADM', { at: 9 }); assert.equal(await ask(), 'NEW'); assert.equal(await ask({ peers: [] }), null); assert.equal(await ask({ peers: ['x:1'] }), 'OLD');
  assert.deepEqual([await ask({ account: 'admin' }), await ask({ account: 'admin', family: 'windows' })], [null, 'ADM'], '이름의 대소문자는 Windows 만 가리지 않는다');
  L1('bm:me', 'root', 'MINE', { at: 1 }); assert.equal(await ask(), null, '제 현재 값이 있다'); db.run("INSERT INTO ledger_stale (key, account, ts) VALUES ('bm:me','root',1)"); assert.equal(await ask(), 'NEW', '제 값이 거부됐다');
  db.run("INSERT INTO ledger_stale (key, account, ts, why) VALUES ('x:2','root',1,'elsewhere')"); assert.equal(await ask(), 'OLD', '표지가 있는 값은 건너뛴다'); none(); db.run('DELETE FROM ledger_stale');
  L1('x:1', 'root', 'P', { plan: 'Q', at: 5 }); assert.equal(await ask(), null, '확정되지 않은 예정이 걸렸다'); none(); L1('x:1', 'root', 'P', { phase: 'none' }); assert.equal(await ask(), null, '검증된 적이 없다');
});

test('검증되면 같은 서버의 다른 줄은 옛 값이다 — 번호가 다른 줄과 다른 통로의 줄 · 같은 값이면 표지하지 않는다 · 그 값으로 다시 들어가지면 거둔다', async () => {
  await loose(); const a = phys('bm:t71', '10.62.71.1'); const p = phys('x:t71', '10.62.71.1', { name: a.name }); const g = lin('t71g', { name: 'zz-9', hostName: a.name }); a.twin = { key: g.key, name: g.name, hostName: g.hostName }; put(a, { acc: { root: C[0] }, log: [] });
  await Rec.saveRecs(db, [p]); L1(p.key, 'root', C[0], { at: 5 }); L1(g.key, 'root', C[0], { at: 5, kind: 'vm-linux' }); L1(g.key, 'admin', 'keep', { at: 5, kind: 'vm-linux' });
  const { id } = await mk('작전', [a]); await precheck(id); await plan(id); await wave(id); assert.deepEqual(st(id, a), ['changed', '']);
  assert.deepEqual([stale(p.key), stale(g.key), stale(g.key, 'admin'), stale(a.key)], ['elsewhere', 'elsewhere', undefined, undefined], '바꾼 계정의 줄만'); assert.deepEqual([events(p.key), events(g.key)], [['cur-elsewhere'], ['cur-elsewhere']]);
  assert.deepEqual([await val(p.key, 'root'), led(p.key, 'root').phase], [C[0], 'verified'], '값은 그대로 두고 표지만'); assert.deepEqual([(await L.listLedger({ q: p.key })).rows?.[0]?.staleWhy ?? (await L.listLedger({})).rows.find((r) => r.key === p.key).staleWhy], ['elsewhere']);
  assert.equal((await L.campaignVerifiedKeys('작전', [p.key])).size, 0, '끝난 서버로 세지 않는다'); await R.closeOp(id, {}); await change([a], '작전2'); assert.deepEqual([stale(p.key), events(p.key), stale(g.key), events(g.key)], ['elsewhere', ['cur-elsewhere'], 'elsewhere', ['cur-elsewhere']], '이미 표지가 있는 줄에는 이력을 거듭 남기지 않는다');
  await loose(); await Rec.saveRecs(db, [phys('x:t72', '10.62.72.1', { name: 't72' })]); L1('x:t72', 'root', 'Same#Value-0001', { at: 5 }); const b = phys('bm:t72', '10.62.72.1'); put(b, { acc: { root: C[0] }, log: [] });
  const o = await mk('단일', [b], { method: 'single', singleScope: 'all' }); await precheck(o.id); assert.equal((await plan(o.id, { single: { values: { '*': 'Same#Value-0001' } } })).ok, true); await wave(o.id); assert.deepEqual([st(o.id, b), stale('x:t72')], [['changed', ''], undefined], '같은 값으로 바뀌었다 — 낡지 않았다');
});

test('열린 회차가 잡은 서버의 다른 줄(번호나 주소가 바뀐 등록)은 새 회차에도 다시 대기로도 들어가지 않는다 — 까닭을 말한다', async () => {
  await loose(); const a = phys('bm:t81', '10.62.81.1'); const p = phys('x:t81', '10.62.81.1', { name: a.name }); const m = { ...phys('bm:t81~2', '10.62.81.2'), reg: 'bm:t81', was: ['bm:t81'] }; for (const x of [a, m]) put(x, { acc: { root: C[0] }, log: [] });
  const one = await mk('앞 회차', [a]); const z = phys('bm:t82', '10.62.82.1'); put(z, { acc: { root: C[0] } }); const two = await mk('뒤 회차', [p, m, z]);
  const got = db.all('SELECT key, state, reason, detail FROM op_targets WHERE op_id = ? ORDER BY key', two.id); assert.deepEqual(got.map((t) => [t.key, t.state, t.reason]), [['bm:t81~2', 'excluded', 'in-other-op'], ['bm:t82', 'pending', ''], ['x:t81', 'excluded', 'in-other-op']]);
  assert.match(got[2].detail, /열린 회차 ‘앞 회차’ 에 같은 서버일 수 있는 줄이 들어 있습니다\(다른 번호나 앞 주소로 등록됨\) — 그 회차를 닫은 뒤 새 회차를 만드세요/);
  await R.closeOp(one.id, {}); await R.closeOp(two.id, {});
  // 변경 단계에서 제외돼 놓아준 서버를 — 다른 번호의 줄로 다른 회차가 잡은 뒤에는 되찾지 않는다
  const c = phys('bm:t85', '10.62.85.1'); const d = phys('x:t85', '10.62.85.1', { name: c.name }); put(c, { acc: { root: C[0] }, log: [] }); const f = await mk('놓은 회차', [c]); await precheck(f.id); db.run("UPDATE op_targets SET state = 'excluded', reason = 'sudo-log' WHERE op_id = ?", f.id);
  const g = await mk('잡은 회차', [d]); assert.equal(db.get('SELECT state FROM op_targets WHERE op_id = ?', g.id).state, 'pending'); await assert.rejects(R.retryTargets(f.id, [c.key]), (e) => e.code === 'in-other-op' && /잡은 회차/.test(e.message)); assert.equal(st(f.id, c)[0], 'excluded');
  await R.closeOp(g.id, {}); assert.equal((await R.retryTargets(f.id, [c.key])).reset, 1);
});

test('다른 회차가 보낸 새 값이 확정되지 않은 서버는 다른 번호의 줄로도 점검하지 않는다 · 시도 횟수는 같은 서버의 줄들을 더해 센다', async () => {
  await loose({ perAccountTries: 2, perTargetTries: 3 }); const a = phys('bm:t83', '10.62.83.1'); const p = phys('x:t83', '10.62.83.1', { name: a.name }); const sv = put(a, { acc: { root: C[0] }, log: [] }); await Rec.saveRecs(db, [p]);
  const { id } = await mk('앞 회차', [a]); await precheck(id); await plan(id); sv.change = () => { sv.down = true; return 'lost'; }; await wave(id); assert.equal(st(id, a)[0], 'sent'); sv.down = false; await R.closeOp(id, { force: true });
  assert.deepEqual([[...O.heldByOther(db, 'x', p.key)], [...O.heldByOther(db, 'x')].map(([k]) => k).sort()], [[[p.key, '앞 회차']], [a.key, p.key].sort()]); sv.log.length = 0; const { id: o } = await mk('뒤 회차', [p]); await precheck(o); assert.deepEqual([pre(o, p), sv.log], [['excluded', 'in-other-op'], []]);
  await loose({ perAccountTries: 2, perTargetTries: 3 }); const b = phys('bm:t84', '10.62.84.1'); const q = phys('x:t84', '10.62.84.1', { name: b.name }); const s2 = put(b, { acc: { root: 'Unknown#Value-1' }, log: [] });
  const f = await mk('첫째', [b]); await precheck(f.id); await R.closeOp(f.id, {}); const g = await mk('둘째', [q]); await precheck(g.id); assert.deepEqual([roots(s2), pre(g.id, q)[0]], [['ssh:root/1', 'ssh:root/2'], 'mismatch'], '두 번호를 거쳐도 한 창에 두 번까지다');
});

test('같은 서버의 다른 통로로 보낸 결과를 모르면 이 통로로는 보내지 않는다 — 바꿀 계정이나 로그인 계정이 겹칠 때만 · 이름이 다른 짝은 관계없다', async () => {
  const pair = async (n, o = {}) => { await loose(); const g = lin(n, { name: n, hostName: n }); const s1 = phys(`bm:${n}`, g.ip, { name: o.name || n, hostName: o.name || n }); g.twin = { key: s1.key, name: s1.name, hostName: s1.name }; s1.twin = { key: g.key, name: g.name, hostName: g.name }; const sv = put(g, { acc: { root: C[0], admin: C[0] }, log: [] }); return { g, s1, sv }; };
  const { g, s1, sv } = await pair('t91'); const { id } = await mk('작전', [g, s1], { pilotCount: 2 }); await precheck(id); await plan(id); let n = 0; sv.change = () => { n += 1; if (n === 1) { sv.down = true; setImmediate(() => { sv.down = false; }); return 'lost'; } return 'ok'; };
  await R.startWave(id, { by: 'alice' }).then((r) => r.done); const states = [st(id, g), st(id, s1)]; assert.deepEqual([states[0][0], states[1], n], ['sent', ['unreachable', 'other-path-open'], 1], '뒤 통로에는 새 값을 보내지 않았다');
  assert.equal(led(s1.key, 'root').phase, 'planned', '예정 값은 남는다 — 앞 통로를 검증한 뒤 다시 대기로 돌리면 이어진다');
  const other = await pair('t92', { name: 'different' }); const o = await mk('작전', [other.g, other.s1], { pilotCount: 2 }); await precheck(o.id); await plan(o.id); let m = 0; other.sv.change = () => { m += 1; if (m === 1) { other.sv.down = true; setImmediate(() => { other.sv.down = false; }); return 'lost'; } return 'ok'; };
  await wave(o.id); assert.notEqual(st(o.id, other.s1)[1], 'other-path-open', '주소만 같은 다른 서버일 수 있다');
});

test('다른 번호의 값이 이 서버에서 거부됐으면 다시 넣지 않는다 — 이 기록에서 맞았던 값으로 치지 않는다', async () => {
  await loose({ tryWindowMin: 60 }); const a = phys('bm:t86', '10.62.86.1'); const p = phys('x:t86', '10.62.86.1', { name: a.name }); const sv = put(a, { acc: { root: C[0] }, log: [] }); await Rec.saveRecs(db, [p]); L1(p.key, 'root', 'Peer#Value-0001', { at: 5 });
  const one = await mk('첫째', [a]); await precheck(one.id); assert.deepEqual([pre(one.id, a), roots(sv)], [['pending', ''], ['ssh:root/?', 'ssh:root/1']], '한 번은 먼저 넣어 본다'); await R.closeOp(one.id, {}); B.age(B.HOUR); sv.log.length = 0;
  const two = await mk('둘째', [a]); await precheck(two.id); assert.deepEqual([pre(two.id, a), roots(sv)], [['pending', ''], ['ssh:root/1']]);
});

test('같은 서버의 다른 통로가 이미 바꾼 계정은 다시 바꾸지 않고 그 예정 값을 거둔다 · 다른 통로가 보낸 로그인 계정의 결과를 모르면 이 통로로도 들어가지 않는다', async () => {
  const via = { linuxLogin: ['admin'], root: true, loginSelf: false }; const pair = async (n) => { await loose(); const g = lin(n, { name: n, hostName: n }); const s1 = phys(`bm:${n}`, g.ip, { name: n, hostName: n }); g.twin = { key: s1.key, name: n, hostName: n }; s1.twin = { key: g.key, name: n, hostName: n }; const sv = put(g, { acc: { root: C[0], admin: C[0] }, log: [], sudo: true }); return { g, s1, sv }; };
  const x = await pair('t94'); const { id } = await mk('작전', [x.g, x.s1], { pilotCount: 2, accounts: via }); await precheck(id); await plan(id); assert.deepEqual([led(x.g.key, 'root').phase, led(x.s1.key, 'root').phase], ['planned', 'planned']); await wave(id);
  assert.deepEqual([st(id, x.g), st(id, x.s1), db.get('SELECT COUNT(*) AS n FROM ledger WHERE plan IS NOT NULL').n, x.sv.changed], [['changed', ''], ['skipped', ''], 0, ['root']], '한 번만 바꾸고, 쓰지 않을 예정 값을 남기지 않는다');
  const y = await pair('t95'); const o = await mk('작전', [y.s1], { accounts: via }); await precheck(o.id); await plan(o.id); L1(y.g.key, 'admin', C[0], { plan: 'New#Admin-0001', planOp: 'gone', kind: 'vm-linux' }); y.sv.log.length = 0; await wave(o.id); assert.deepEqual([st(o.id, y.s1), y.sv.log], [['unreachable', 'other-path-open'], []]);
});

/* ═══ 7. 저장 계정 · 엣지 ═══ */

test('저장 계정 갱신이 원장에 묻는 번호는 그 등록의 **지금 서버**의 기록이다 — 다른 서버가 된 등록은 검증된 적이 없다', async () => {
  await fresh(); const id = bm('s-1', '10.62.95.1'); srv('10.62.95.1', { root: C[0] }); await change([await at(`bm:${id}`)]);
  let find = await T.recordFinder(db, 'os'); assert.equal(find(`bm:${id}`, { host: '10.62.95.1' }), `bm:${id}`); assert.equal(find(`bm:${id}`, { host: '10.62.95.2' }), `bm:${id}~2`);
  snap({ id: 'vc1', uuid: 'U-1', from: HOME, vms: [['vm-1', 'a', '10.62.95.3', 'I-1']] }); srv('10.62.95.3', { root: C[0] }); await change([await at('vm:vc1:vm-1')], '작전2');
  find = await T.recordFinder(db, 'os'); assert.deepEqual([find('vm:vc1:vm-1', { vcenterId: 'vc1', instanceUuid: 'I-1' }), find('vm:vc1:vm-1', { vcenterId: 'vc1', instanceUuid: 'I-2' })], ['vm:vc1:vm-1', 'vm:vc1:vm-1~2']);
  assert.ok(Cs.syncSharedForOp);
});

test('v3.141 전의 엣지 — 번호가 갈린 VM 이 든 묶음은 저장 계정을 갱신하지 않게 내려보낸다(번호를 잘라 다른 VM 의 저장 값을 고치지 않게)', async () => {
  const run = async (key, reg, o) => {
    await fresh({ credSync: true }); vcs(['vcE', 'https://10.3.0.1']); R._setExecNowForTest(() => () => null); const x = { ...lin('e1', { key, exec: 'edge:edge-1', corp: 'vcE', vcenterId: 'vcE' }), reg, was: [], seat: { host: '', vcUuid: 'u', vcAddr: '10.3.0.1:443', vmUuid: 'i', spot: 'v\ni' } }; put(x, { acc: { root: C[0] }, log: [] });
    const { id } = await mk('작전', [x]); const a = R.startPrecheck(id); await B.edgeTurn('edge-1'); await (await a).done; await plan(id); let sent; const p = R.startWave(id, { by: 'alice' });
    for (let i = 0; i < 400 && !sent; i += 1) { [sent] = E.takeEdgeJobs('edge-1', { startAck: true, tls: true, enc: true, ...o }); if (!sent) await new Promise((r) => { setTimeout(r, 5); }); }
    E.startEdgeJob(sent.id, 'edge-1'); E.completeEdgeJob(sent.id, 'edge-1', { ok: true, results: [] }); await (await p).done.catch(() => {}); return sent.args.credSync;
  };
  assert.deepEqual([await run('vm:vcE:vm-1', 'vm:vcE:vm-1', {}), await run('vm:vcE:vm-1~2', 'vm:vcE:vm-1', {}), await run('vm:vcE:vm-1~2', 'vm:vcE:vm-1', { demo: false })], [true, false, true]);
});

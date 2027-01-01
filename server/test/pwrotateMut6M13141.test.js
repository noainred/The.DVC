import './_isolateConfig.js';
/**
 * pwrotateMut6M13141.test.js — v3.141(6차 변이 검증): 5차에서 넣은 고침 가운데 **되돌려도 시험이 알아차리지 못하던** 갈래를 붙든다.
 *   ① 시도의 보류 — 엣지 묶음은 모든 서버 · 이 노드는 한 대를 통째로(반쯤 적힌 채 남지 않게) · 재검증을 끝맺을 때의 근거  ② 같은 서버의 다른 줄이 바꾼 옛 값 — 짝 표가 모르는 회차 · Windows 의 이름 표기
 *   ③ 원장의 방식 표지  ④ 단일 비밀번호의 ‘이미 쓴 값’  ⑤ 등록부의 OS 칸이 빈 Windows 서버의 공통 계정 — 세는 자리와 나누는 자리 모두  ⑥ ESXi 의 관리 주소를 묻는 법  ⑦ 앞 판의 짝을 옮길 때 한 번에 잡는 양
 * 서버 · vCenter 는 가짜다(접속하지 않는다). 절대 시간 단언 없음.
 */
import { test, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pwBox } from './_pwBox.js';

const B = await pwBox('pwmut6m1', { source: 'live' });
const { O, R, V, X, L, db, C, HOUR, chan, lin, win, put, reset, mk, row, st, pre, val, age, precheck, plan, wave, verify, op, edgeTurn, servers } = B;
const P = await import('../src/pwrotate/policyView.js'); const S = await import('../src/pwrotate/splitShared.js'); const T = await import('../src/pwrotate/targets.js');
const Reg = await import('../src/bmstor/registry.js'); const KS = await import('../src/bmusage/onboard/keyStore.js'); const REFS = await import('../src/bmusage/onboard/refs.js'); const { addrKey } = await import('../src/bmusage/onboard/bindRule.js');
const { createEsxiChannel } = await import('../src/pwrotate/chEsxi.js'); const { store } = await import('../src/store.js'); const empty = store.snapshot;
after(() => { X._setChannelsForTest(null); store.snapshot = empty; try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });

const close = (id) => R.closeOp(id, {}, { user: { username: 'alice', role: 'super_admin' } });
const holds = (t) => db.all('SELECT account FROM attempt_holds WHERE key = ?', t.key).length;
const pause = () => new Promise((r) => { setTimeout(r, 5); });
/** 점검을 통과하고 새 값까지 만든 회차 — 준비가 어긋나면 여기서 멈춘다. */
const ready = async (name, rows, extra = {}) => { const o = await mk(name, rows, extra); await precheck(o.id); for (const t of rows) assert.deepEqual(pre(o.id, t.key), ['pending', ''], `전제 — 점검이 통했다(${t.key})`); const p = await plan(o.id); assert.equal(p.ok, true, JSON.stringify(p)); await pause(); return o.id; };

/* ── ① 보류 ── */
test('① 엣지가 도는 묶음 — 시작을 승인하는 순간 묶음의 **모든** 서버에 보류가 있고, 회신이 사라지면 서버마다 그대로 남는다(한 대만 적으면 나머지는 상한 없이 다시 넣는다)', async () => {
  await reset(); const rows = ['e1', 'e2', 'e3'].map((x) => lin(x, { exec: 'edge:edge-a' })); for (const t of rows) put(t, { acc: { root: C[0] } });
  const o = await mk('엣지 묶음', rows); let seen = null; const p = await R.startPrecheck(o.id);
  const turn = await edgeTurn('edge-a', () => { seen = rows.map(holds); return undefined; }, { lose: true }); await p.done; assert.equal(turn.targets.length, 3, '전제 — 한 묶음이다');
  assert.deepEqual(seen.map((n) => n > 0), [true, true, true], '승인하는 순간'); assert.deepEqual(rows.map(holds), seen, '회신이 사라진 뒤');
});

test('① 보류를 다 적지 못한 서버 — 적은 것까지 되돌린다: 접속하지 않은 서버에 ‘답을 받지 못한 시도’ 가 반쯤 남지 않는다 · 다음 서버는 그대로 돈다', async () => {
  await reset({ concurrency: 1 }); const [a, b] = [lin('t1'), lin('t2')]; for (const t of [a, b]) put(t, { acc: { root: C[0] }, log: [] }); const o = await mk('반쯤 적힘', [a, b]);
  db.run(`CREATE TRIGGER t_half BEFORE INSERT ON attempt_holds WHEN NEW.key = '${a.key}' AND EXISTS (SELECT 1 FROM attempt_holds WHERE key = NEW.key) BEGIN SELECT RAISE(ABORT, '둘째 줄을 적지 못함(시험)'); END`);
  const seen = []; X._setChannelsForTest(() => { const g = chan('guest'); return { guest: { ...g, open: (t, ...x) => { seen.push([t.host === b.ip ? 'b' : 'a', holds(a), holds(b) > 0]); return g.open(t, ...x); } } }; });
  try { await precheck(o.id); } finally { db.run('DROP TRIGGER t_half'); }
  assert.deepEqual(seen, [['b', 0, true]], '[접속한 서버, 그때 첫 서버의 보류 수, 자기 보류가 있는가]'); assert.deepEqual([pre(o.id, a), pre(o.id, b)], [['unreachable', 'internal'], ['pending', '']]);
});

const LOST = /^재검증하지 못함\(결과를 받지 못함\) \d{4}-\d\d-\d\dT\d\d:\d\dZ( · |$)/;
const cfg = async (id) => (await op(id)).cfg;
/** 예약의 시각이 된 것처럼 틱을 한 번 돌리고 끝까지 기다린다 → 재검증이 끝났는가. */
const tick = async (id) => { const at = Date.now() - 1000; db.run("UPDATE ops SET cfg = json_set(cfg, '$.reverifyAt', ?, '$.reverifyFrom', ?) WHERE id = ?", at, at, id); const n = (await cfg(id)).reverifyTries || 0; await R.tick(); for (let i = 0; i < 400; i += 1) { const c = await cfg(id); if (!R.isRunning(id) && (c.reverifiedAt || (c.reverifyTries || 0) > n)) return !!c.reverifiedAt; await pause(); } throw new Error('재검증이 끝나지 않는다'); };

test('① 재검증을 끝맺을 때 — 일부 계정만 바뀐 서버의 ‘재검증 통과(계정)’ 는 까닭이 아니다: 그 뒤의 재검증이 답을 받지 못했으면 그렇게 바꿔 적는다 · 예약하기 전에 회신이 사라진 검증의 보류는 이번 재검증이 보낸 것이 아니다(닿지 못한 서버를 끝난 것으로 적지 않는다)', async () => {
  await reset({ reverifyHours: 24 }); const part = lin('p1'); const old = lin('p2', { exec: 'edge:edge-b' }); const half = (how) => ({ acc: { app: C[0], root: C[1] }, sudo: 'ok', change: ({ account }) => (account === 'app' ? how : 'ok') });
  const ps = put(part, half('policy')); const sv = put(old, half('lost-same')); const { id } = await mk('끝맺기', [part, old], { accounts: { linuxLogin: ['app'], root: true, loginSelf: true } });
  const go = async (start, o = {}) => { const turn = edgeTurn('edge-b', null, o); const p = await start(); await turn; await p?.done; };   // old 는 엣지가 돈다
  await go(() => R.startPrecheck(id)); assert.deepEqual([pre(id, part), pre(id, old)], [['pending', ''], ['pending', '']], '전제 — 점검이 통했다'); assert.equal((await plan(id)).ok, true); await pause(); const pv = await R.previewWave(id);
  await go(() => R.startWave(id, { by: 'alice', confirm: pv.wave.confirm })); assert.deepEqual([st(id, part)[0], ps.acc.app === C[0], ps.acc.root === C[1], st(id, old)[0]], ['failed', true, false, 'check'], '전제 — 둘 다 root 만 바뀌었고, 한 대는 app 이 바뀌었는지 모른다');
  age(HOUR); await go(() => R.startVerify(id), { lose: true }); assert.ok(holds(old) > 0, '전제 — 사람이 누른 검증의 회신이 사라졌다'); await R.resolveUnchanged(id, old.key); assert.equal(st(id, old)[0], 'failed', '전제 — 사람이 app 은 바뀌지 않았다고 정리했다');
  age(HOUR); await verify(id, { re: true, keys: [part.key] }); assert.match(row(id, part).detail, /재검증 통과\(root\)/, '전제 — 통한 계정의 이름을 적었다'); age(HOUR); db.run('UPDATE op_targets SET re_at = re_at - ? WHERE op_id = ?', HOUR, id); assert.ok(holds(old) > 0, '전제 — 그 보류는 아직 있다');   // 예약한 때가 될 만큼 시간이 흘렀다
  db.run("INSERT INTO attempt_holds (ts, batch, op_id, key, account, fp, kind) VALUES (?, 'v.cut', ?, ?, 'root', 'fp', 'verify')", Date.now(), id, part.key);   // 예약한 재검증이 도는 중에 포탈이 꺼졌다 켜졌다 — 남는 것은 이 한 줄이다
  sv.down = true; let ended = null; await go(async () => { ended = tick(id); }); assert.equal(await ended, false, '닿지 못한 서버가 남았다'); const from = (await cfg(id)).reverifyFrom;
  assert.match(row(id, part).detail, LOST); assert.doesNotMatch(row(id, part).detail, /재검증 통과/, '통과라고 적힌 채 두지 않는다'); assert.ok(row(id, part).re_at >= from, '끝난 것으로 적었다');
  assert.ok(!(row(id, old).re_at >= from), '예약하기 전의 보류로 끝난 것이라 하지 않는다'); assert.doesNotMatch(row(id, old).detail || '', LOST);
});

test('① 재검증을 끝맺을 때 — 사람이 누른 재검증에서 **승격에 넣은 값의 몫**만 남은 서버는 결과를 받지 못한 서버가 아니다(답은 왔고, 확인할 값은 보내지 않았다): 다음 예약에서 닿지 못했으면 또 본다', async () => {
  await reset({ reverifyHours: 24 }); const t = lin('q1'); const sv = put(t, { acc: { app: C[0], root: C[1] }, sudo: 'ok', probe: { sudoAsk: 'app' } }); const id = await ready('승격의 몫', [t], { accounts: { linuxLogin: ['app'], root: true, loginSelf: false } });
  await wave(id); assert.equal(st(id, t)[0], 'changed', '전제'); age(HOUR); sv.down = true; assert.equal(await tick(id), false, '전제 — 첫 예약은 닿지 못했다');
  Object.assign(sv, { down: false, hash: 'unknown:3', su: () => 'pw-unasked' }); await verify(id, { re: true });   // 로그인은 통했다 · 해시 대조의 승격이 답 없이 끝났다 · su 는 비밀번호를 묻지 않았다
  assert.deepEqual([...new Set(db.all("SELECT kind FROM attempt_holds WHERE key = ? AND batch LIKE 'v.%'", t.key).map((r) => r.kind))], ['sudo'], '전제 — 남은 보류'); assert.equal(row(id, t).re_at, null, '전제 — 사람이 누른 것은 끝난 것이 아니다');
  sv.down = true; assert.equal(await tick(id), false, '아직 볼 서버가 있다'); assert.equal(row(id, t).re_at, null); assert.doesNotMatch(row(id, t).detail || '', /결과를 받지 못함/);
});

/* ── ② 같은 서버의 다른 줄이 바꾼 옛 값 ── */
let n = 0;
/** 한 서버의 두 줄(VM · 등록된 물리 서버) — sv = 그 서버. 회차 줄에 서로를 짝으로 적는다. */
function pair(sv, o = {}) {
  n += 1; const name = `mut${n}`; const ip = `10.93.6.${n}`; const seat = (x) => ({ host: ip, vcUuid: '', vcAddr: '', vmUuid: '', ...x }); const make = o.win ? win : lin; const os = o.win ? 'windows' : 'linux';
  const vm = make(name, { ip, reg: `vm:vc1:${name}`, seat: seat({ vcUuid: 'U-vc1', vcAddr: 'vc1.test', vmUuid: `I-${n}`, spot: `v\ni-${n}` }) });
  const bm = { ...make(name, { ip }), key: `bm:${name}`, reg: `bm:${name}`, kind: `bm-${os}`, channel: o.win ? 'winrm' : 'ssh', port: o.win ? 5986 : 22, seat: seat({ spot: `p\n${ip}\n${o.win ? 5986 : 22}` }) }; delete bm.moref;
  const twin = (r) => ({ key: r.key, name: r.name, hostName: r.hostName }); vm.twin = twin(bm); bm.twin = twin(vm); put(vm, sv); return { vm, bm };
}
const known = (key) => db.all("SELECT account FROM ledger WHERE key = ? AND cur IS NOT NULL", key).length + db.all("SELECT account FROM ledger_hist WHERE key = ? AND event IN ('known','cur-replaced')", key).length;

test('② 짝 표가 그 쌍을 모르는 회차(앞 판이 만든 회차 — 옛 자료를 채우기 전) — 회차 줄에 적힌 짝으로 찾아, 앞 줄이 이미 바꾼 옛 값을 뒤 줄의 원장에 남기지 않는다', async () => {
  await reset(); const sv = { acc: { app: C[0], root: C[0] }, log: [] }; const { vm, bm } = pair(sv); const VIA = { accounts: { linuxLogin: ['app'], root: true, loginSelf: true } };
  const id = await ready(`등록 줄 ${n}`, [bm], VIA); const first = await ready(`VM 줄 ${n}`, [vm], VIA); await wave(first); assert.deepEqual(st(first, vm.key), ['changed', ''], '전제'); await close(first); assert.notEqual(sv.acc.root, C[0], '전제 — 앞 줄이 바꿨다');
  db.run('DELETE FROM twins'); assert.ok(row(id, bm.key).ref.includes(vm.key), '전제 — 회차 줄에는 짝이 적혀 있다'); await wave(id);
  assert.notEqual(st(id, bm.key)[0], 'pending', '전제 — 뒤 줄의 차례가 왔다'); assert.equal(known(bm.key), 0, '점검 때 통한 값은 옛 값이다');
});

test('② Windows 의 두 줄이 계정 이름을 달리 적어도(Administrator · administrator) 같은 계정이다 — 앞 줄이 바꾼 옛 값을 뒤 줄의 원장에 남기지 않는다', async () => {
  await reset(); let pw = C[0]; const is = (k) => String(k).toLowerCase() === 'administrator';   // 가짜 서버 — 계정 이름의 대소문자를 가리지 않는다
  const sv = { acc: new Proxy({}, { get: (_o, k) => (is(k) ? pw : undefined), set: (_o, k, v) => { if (is(k)) pw = v; return true; } }), log: [] }; const { vm, bm } = pair(sv, { win: true }); const as = (name) => ({ accounts: { winLogin: [name], loginSelf: true, root: true } });
  const id = await ready(`등록 줄 ${n}`, [bm], as('administrator')); const first = await ready(`VM 줄 ${n}`, [vm], as('Administrator')); await wave(first); assert.deepEqual(st(first, vm.key), ['changed', ''], '전제'); await close(first); assert.notEqual(pw, C[0], '전제 — 앞 줄이 바꿨다');
  await wave(id); assert.notEqual(st(id, bm.key)[0], 'pending', '전제 — 뒤 줄의 차례가 왔다'); assert.equal(known(bm.key), 0, '점검 때 통한 값은 옛 값이다');
});

/* ── ③ 원장의 방식 표지 ── */
const see = async (t) => { const r = (await P.policyRows('os', { _loaded: { rows: [t], vcenters: [{ id: 'vc1', name: 'vc1' }], vcState: null } })).rows[0]; return [r.status, Object.fromEntries(r.accounts.map((a) => [a.account, [a.status, a.why || '', !!a.gone]]))]; };

test('③ 처음 바꾸는 서버에서 거절된 계정은 ‘로그인에만 쓴 계정’ 이 아니다 — 바꾸려 했으므로 세고, 서버는 ‘변경 기록 없음’ 이다 · 다음 회차가 예정만 해도 앞서 바꾼 방식의 표지는 남는다(현황이 이력을 다시 뒤지지 않게)', async () => {
  await reset(); const t = lin('how1'); const sv = put(t, { acc: { app: C[0], root: C[1] }, sudo: 'ok', change: 'policy' }); const BOTH = { accounts: { linuxLogin: ['app'], root: true, loginSelf: true } };
  const a = await ready('거절', [t], BOTH); await wave(a); assert.notEqual(st(a, t.key)[0], 'changed', '전제 — 바뀌지 않았다'); await close(a); assert.deepEqual(await see(t), ['none', { app: ['none', '', false], root: ['none', '', false] }]);
  delete sv.change; const b = await ready('바꿈', [t], BOTH); await wave(b); assert.deepEqual(st(b, t.key), ['changed', '']); await close(b); const how = () => db.all('SELECT account, how FROM ledger WHERE key = ? ORDER BY account', t.key).map((r) => [r.account, /^\d+\|random$/.test(r.how || '')]);
  assert.deepEqual(how(), [['app', true], ['root', true]]); await ready('다음 회차 — 예정만', [t], BOTH); assert.deepEqual(how(), [['app', true], ['root', true]], '예정은 지금 값의 방식을 지우지 않는다'); assert.deepEqual((await see(t))[0], 'ok');
});

/* ── ④ 단일 비밀번호 ── */
test('④ 단일 비밀번호 — ‘이 회차가 이미 쓴 값’ 은 만든 값이 있을 때만이다(모두 버린 회차의 앞선 지문으로 다른 회차가 쓰는 값을 받지 않는다) · 이미 쓴 값은 새 범위와 함께 넣어도 받는다', async () => {
  await reset(); const srv = (name, corp) => { const t = lin(name, { key: `vm:${corp}:${name}`, corp }); put(t, { acc: { root: C[0] }, log: [] }); return t; }; const W1 = 'Tr7!mzQp-Kd1vWx9'; const W2 = 'Hb4#wnRx-Zt2kQy8';
  const single = (rows) => mk('한 작전', rows, { method: 'single', singleScope: 'corp', pilotCount: 50 }); const give = (id, values) => plan(id, { single: { values } }); const fps = async (id, o) => { const c = await cfg(id); const f = { ...c.singleFps }; for (const [k, v] of Object.entries(o)) f[k] = await L.fingerprint(`${id}\n${k}\n${v}`); db.run("UPDATE ops SET cfg = json_set(cfg, '$.singleFps', json(?)) WHERE id = ?", JSON.stringify(f), id); };
  // 같은 작전의 다른 회차가 vc1 에 W1 을 쓰고 있다 — 이 회차에는 만든 값이 없고 앞서 적힌 지문만 남았다
  const a = srv('sg-a', 'vc1'); const x = (await single([a])).id; await precheck(x); assert.equal((await give(x, { vc1: W1 })).ok, true, '전제'); const b = srv('sg-b', 'vc2'); const y = (await single([b])).id; await precheck(y); await fps(y, { vc2: W1 });
  await assert.rejects(give(y, { vc2: W1 }), (e) => e.code === 'single-same', '다른 회차의 다른 범위에 살아 있는 값이다'); assert.equal((await give(y, { vc2: W2 })).ok, true);
  // 두 범위에 같은 값을 쓴 채 열려 있는 회차 — 남은 서버의 값을 새 범위의 것과 한 번에 만든다
  await reset(); for (const t of ['ops', 'op_targets', 'ledger', 'ledger_hist']) db.run(`DELETE FROM ${t}`); const rows = [srv('sg-1', 'vc1'), srv('sg-2', 'vc2'), srv('sg-3', 'vc3')]; const id = (await single(rows)).id; await precheck(id, { keys: [rows[0].key] }); assert.equal((await give(id, { vc1: W1 })).ok, true); await fps(id, { vc2: W1 });
  for (const t of rows.slice(1)) await precheck(id, { keys: [t.key] }); assert.equal((await give(id, { vc2: W1, vc3: W2 })).ok, true, '이미 쓴 범위의 같은 값 + 새 범위의 새 값'); await wave(id); assert.deepEqual([await val(rows[1], 'root'), await val(rows[2], 'root')], [W1, W2]);
});

/* ── ⑤ 공통 계정으로 붙는 서버 — 대상 줄의 OS ── */
const VC1 = () => { fs.writeFileSync(path.join(B.tmp, 'vcenters.json'), JSON.stringify({ vcenters: [{ id: 'vc1', name: 'vc1', host: 'https://10.1.0.1', collectMode: 'direct' }] })); store.snapshot = { ...empty, source: 'live', hosts: [], vms: [], vcenters: [{ id: 'vc1', status: 'connected', instanceUuid: 'U-vc1' }] }; };
const raw = (sid) => Reg.listBmServersRaw().find((x) => x.id === sid); const okay = (r) => { assert.equal(r.ok, true, JSON.stringify(r)); return r; };
const bmAdd = (name, host, o = {}) => okay(Reg.saveBmServer({ name, host, port: 22, username: 'root', password: '', mounts: ['/'], enabled: true, vcenterId: 'vc1', os: '', osAuth: 'password', ...o })).server.id;
const refer = (sid, acc) => okay(Reg.setBmServerCredRef(sid, acc.id, { expectAddr: addrKey(raw(sid).host, raw(sid).port, raw(sid).username) }));

test('⑤ 등록부의 OS 칸이 빈 Windows 서버 — 이름의 대소문자만 다른 공통 계정이어도, 비밀번호를 바꾸는 **순간에 이미** 이 서버만의 비밀번호가 있다(바꾼 뒤에 두면 그 사이 꺼졌을 때 옛 공통 비밀번호가 나가 공통 계정이 멈춘다)', async () => {
  await reset({ credSync: true }); R._setExecNowForTest(); VC1(); const acc = okay(KS.saveAccount({ name: 'win-common', kind: 'local', os: 'windows', username: 'administrator', password: C[0], osAuth: 'password' }, { by: 'a' })).account;
  const ip = '10.7.72.1'; const sid = bmAdd('win-a', ip); refer(sid, acc); await V.setMark(`bm:${sid}`, { kind: 'windows', by: 'alice' }); const t = (await T.loadTargets('os')).rows.find((r) => r.key === `bm:${sid}`); assert.deepEqual([t.family, raw(sid).os || ''], ['windows', ''], '전제');
  const during = []; servers.set(ip, { acc: { Administrator: C[0] }, log: [], change: () => { during.push([!!REFS.splitOfAccount(raw(sid), acc.id), raw(sid).split?.password === C[0]]); return 'ok'; } });
  const id = await ready('윈도 나누기', [t], { pilotCount: 50, accounts: { linuxLogin: ['root'], winLogin: ['Administrator'], root: true, loginSelf: true } }); await wave(id, { splitShared: true }); assert.equal(st(id, t.key)[0], 'changed');
  assert.deepEqual(during, [[true, true]], '바꾸는 순간 — [이 서버만의 줄이 있는가, 아직 쓰던 값 그대로인가]'); assert.equal(raw(sid).split.password, servers.get(ip).acc.Administrator);
});

test('⑤ 대상 줄의 OS 를 먼저 본다 — 전용 계정을 일부 기능에만 쓰는 서버의 물려받은 계정도 · 엣지가 바꾸는 서버와 같은 주소를 중앙이 직접 수집하는 항목을 셀 때도', async () => {
  await reset(); VC1(); const ST = await import('../src/sshaccess/state.js'); const acc = okay(KS.saveAccount({ name: 'all-common', kind: 'os', corp: 'vc1', os: 'linux', username: 'monitor', password: C[0], osAuth: 'password' }, { by: 'a' })).account; okay(ST.setAssign('vc1', 'all', { account: acc.id, auth: '' }, { by: 'a' }));
  const two = bmAdd('two-side', '10.7.72.2', { os: 'linux' }); okay(Reg.setBmServerInherit(two, { on: true, expectAddr: addrKey('10.7.72.2', 22, 'root'), by: 'a' })); okay(Reg.setBmServerOwn(two, { username: 'svc', password: 'Own#Side-1', features: ['server-cmd'] })); const D = await S.splitDeps(); const who = (names, family) => S.splitOf(raw(two), names, D, family)?.account ?? null;
  assert.ok(Array.isArray(raw(two).ownFeatures), '전제'); assert.deepEqual([who(['monitor'], 'linux'), who(['Monitor'], 'linux'), who(['Monitor'], 'windows'), who(['Monitor'])], ['monitor', null, 'Monitor', null], '물려받은 쪽 — 대상 줄이 Windows 라고 알면 대소문자를 가리지 않는다');
  const w = bmAdd('win-mark', '10.7.72.3', { os: 'windows' }); const wacc = okay(KS.saveAccount({ name: 'case-common', kind: 'local', os: 'windows', username: 'Monitor', password: C[0], osAuth: 'password' }, { by: 'a' })).account; refer(w, wacc);
  const far = { key: 'x:1', host: '10.7.72.3', port: 22, channel: 'ssh', family: 'linux', exec: 'edge:edge-a', vcenterId: 'vc1', corp: 'vc1' }; const n = async (names) => (await S.elsewhereUse([far], () => names)).hubSame; assert.deepEqual([await n(['Monitor']), await n(['monitor'])], [1, 0], 'Linux 로 아는 대상의 Monitor 와 monitor 는 다른 계정이다');
});

/* ── ⑥ ESXi — 관리 주소를 묻는 법 ── */
const [OLD_IP, NEW_IP] = ['10.9.6.1', '10.9.6.2']; const HOST = 'esxi:vc1:host-10'; const nic = (ip) => `<HostVirtualNic><device>vmk0</device><spec><ip><ipAddress>${ip}</ipAddress></ip></spec></HostVirtualNic>`;
const dec = (s) => s.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&apos;', "'").replaceAll('&amp;', '&');
/** 가짜 vCenter 와 호스트 둘 — vCenter 는 **물은 칸만** 답한다(실제가 그렇다). say = host-10 에 대해 아는 칸 · hang = 묻는 말에 답하지 않는다 · after = 비밀번호를 바꾼 직후에 일어나는 일. */
function esx() {
  const w = { mine: { root: 'Old#1-aaaa', log: [] }, other: { root: 'Other#1-bbbb', log: [] }, at: new Map(), say: { name: 'esx10', 'config.network.vnic': nic(OLD_IP) }, dead: false, hang: false, asked: 0, signals: [], given: [], went: [], after: null };
  const c = { sc: { instanceUuid: 'U-vc1' }, async retrieveObjectProps(_t, _m, props) { w.asked += 1; if (w.hang) return new Promise(() => {}); const all = { 'configManager.accountManager': 'ha-localacctmgr', 'runtime.connectionState': 'connected', effectiveRole: '<int>-1</int>', ...w.say }; return [{ props: Object.fromEntries(props.filter((p) => p in all).map((p) => [p, all[p]])) }]; }, async callRaw(x) { w.mine.root = dec(/<password>(.*?)<\/password>/.exec(x)[1]); w.after?.(); return ''; } };
  w.ch = createEsxiChannel({ clientFor: async (_id, sig) => { w.signals.push(sig); if (w.dead) throw new Error('connect ECONNREFUSED'); return { c }; }, directLogin: async (t, _a, password, given, onAsk) => { w.went.push(t.host); w.given.push(given); const h = w.at.get(t.host); if (!h) throw new Error('connect EHOSTUNREACH'); onAsk?.(); h.log.push(password === h.root ? '맞음' : '틀림'); if (h.root !== password) throw new Error('InvalidLogin'); } });
  w.at.set(OLD_IP, w.mine); return w;
}
const at1 = { key: HOST, moref: 'host-10', vcenterId: 'vc1', host: OLD_IP };
/** 회차를 만들어 새 값까지 — 목록은 옛 주소를 안다. */
async function esxReady() {
  await reset(); R._setExecNowForTest(); VC1(); const w = esx(); X._setChannelsForTest(() => ({ esxi: w.ch })); store.snapshot = { ...store.snapshot, initial: false, generatedAt: new Date().toISOString(), hosts: [{ id: 'vc1:host-10', moref: 'host-10', vcenterId: 'vc1', name: 'esx10', mgmtIp: OLD_IP, connectionState: 'CONNECTED' }] };
  const id = (await O.createOp({ campaign: `ESXi ${Math.random()}`, kind: 'esxi', method: 'random', candidates: [], pilotCount: 5, accounts: {}, scope: { keys: [HOST] } }, { by: 'alice' })).id; await precheck(id); assert.equal((await plan(id)).ok, true, '전제'); w.went.length = 0; return { w, id };
}

test('⑥ 바꾼 직후의 확인은 **바꿀 때 읽은 주소**로 간다 — 바꾸자마자 vCenter 가 답하지 않아도 옛 주소를 이어받은 호스트에 넣지 않는다 · vCenter 가 주소를 말하지 않으면 회차의 주소로 확인한다', async () => {
  const { w, id } = await esxReady(); w.at.set(NEW_IP, w.mine); w.at.set(OLD_IP, w.other); w.say = { name: 'esx10', 'config.network.vnic': nic(NEW_IP) }; w.after = () => { w.dead = true; }; await wave(id, { ackAttention: true });
  assert.deepEqual([st(id, HOST), w.went, w.mine.log, w.other.log], [['changed', ''], [NEW_IP], ['맞음'], []]); assert.equal(await val(HOST, 'root'), w.mine.root); await close(id);
  const two = await esxReady(); two.w.say = {}; await wave(two.id, { ackAttention: true }); assert.deepEqual([st(two.id, HOST), two.w.went], [['changed', ''], [OLD_IP]], '답에 주소 칸이 없다'); await close(two.id);
});

test('⑥ 검증 — 주소와 이름을 **함께** 묻고(랜카드의 주소를 답하지 않으면 회차에 적힌 주소로 간다 — 적힌 것도 이름일 때만 지금 이름이다) 그 대상의 시한을 넘겨준다 · 답하지 않는 vCenter 는 끝까지 기다리지 않고 회차의 주소로 확인한다 · 답이 오면 시계를 남기지 않는다', async () => {
  const timers = () => process.getActiveResourcesInfo().filter((x) => x === 'Timeout').length; const sig = new AbortController().signal;
  const w = esx(); w.at.set(NEW_IP, w.mine); w.say = { name: 'esx10', 'config.network.vnic': nic(NEW_IP) }; const before = timers(); let said = 0; const o = { signal: sig, onSecret: () => { said += 1; } }; assert.equal((await w.ch.validate(at1, 'root', w.mine.root, o)).login, 'ok'); assert.equal(timers(), before, '30초짜리 시계가 호스트마다 남지 않는다');
  assert.deepEqual([w.went, w.asked, w.signals, w.given, said], [[NEW_IP], 1, [sig], [sig], 1], '[간 곳, 물은 수, 묻는 말의 시한, 로그인의 시한, 값을 보냈다고 알린 수]');
  const { session } = await w.ch.open(at1, 'root', '', { signal: sig }); assert.equal((await session.validate('root', w.mine.root, o)).login, 'ok'); assert.deepEqual([w.went, w.asked, w.given, said], [[NEW_IP, NEW_IP], 2, [sig, sig], 2], '바꾼 직후의 확인도 같은 시한 · 같은 알림이다(다시 묻지 않는다)');
  const byName = esx(); byName.at.set('esx10b.corp.example', byName.mine); byName.say = { name: 'esx10b.corp.example' }; for (const host of [OLD_IP, 'esx10.corp.example']) await byName.ch.validate({ ...at1, host }, 'root', byName.mine.root, { signal: sig }); assert.deepEqual(byName.went, [OLD_IP, 'esx10b.corp.example']);
  const mute = esx(); mute.hang = true; const turns = async () => { for (let i = 0; i < 20; i += 1) await new Promise((r) => { setImmediate(r); }); }; mock.timers.enable({ apis: ['setTimeout'] });
  try { let done = null; mute.ch.validate(at1, 'root', mute.mine.root, { signal: sig }).then((r) => { done = r; }); await turns(); assert.deepEqual([done, mute.asked, mute.went], [null, 1, []], '묻고 기다린다'); mock.timers.tick(X.TARGET_MS.verify / 2); await turns(); assert.deepEqual([done?.login, mute.went], ['ok', [OLD_IP]], '대상의 시한이 끝나기 전에 회차의 주소로 확인한다'); } finally { mock.timers.reset(); }
});

/* ── ⑦ 판 올리기 ── */
test('⑦ 앞 판의 회차에 적힌 짝을 옮길 때 — 한 번에 잡는 것은 200쌍까지다(짝이 많은 저장소를 처음 열 때 트랜잭션 하나가 화면을 오래 붙들지 않게) · 빠뜨리지는 않는다', async () => {
  await reset(); for (const t of ['ops', 'op_targets', 'twins', 'recs']) db.run(`DELETE FROM ${t}`); const Old = await import('../src/pwrotate/oldRecs.js'); const N = 450;
  db.tx(() => {
    db.run("INSERT INTO ops (id, campaign, kind, scope, status, phase, wave, cfg, created_at, updated_at, filled) VALUES ('old-op', 'old-op', 'os', 'fleet', 'done', 'wave', 0, '{\"settings\":{}}', 1, 1, NULL)");
    const add = (key, name, ip, channel, twin) => db.run("INSERT INTO op_targets (op_id, key, seq, corp, exec, kind, channel, name, ip, ref, state, wave) VALUES ('old-op', ?, 0, 'vc1', 'local', ?, ?, ?, ?, ?, 'pending', 0)", key, channel === 'ssh' ? 'bm-linux' : 'vm-linux', channel, name, ip, JSON.stringify({ host: ip, port: channel === 'ssh' ? 22 : 0, family: 'linux', hostName: name, twin: { key: twin, name, hostName: name } }));
    for (let i = 0; i < N; i += 1) { const ip = `10.96.${Math.floor(i / 250)}.${(i % 250) + 1}`; add(`vm:vc1:u${i}`, `up${i}`, ip, 'guest', `bm:u${i}`); add(`bm:u${i}`, `up${i}`, ip, 'ssh', `vm:vc1:u${i}`); }
  });
  const count = () => db.get('SELECT COUNT(*) AS n FROM twins').n; let most = 0; const spy = { ...db, tx: (fn) => { const was = count(); const r = db.tx(fn); most = Math.max(most, count() - was); return r; } };
  await Old.fillOldRecs(spy); assert.deepEqual([count(), most > 0, most <= 400], [N * 2, true, true], `[짝의 두 방향, 옮겼는가, 한 번에 200쌍까지인가] ${most}`);
});
